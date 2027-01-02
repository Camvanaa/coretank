import { SERVER_TPS, type Rarity } from "../../../../../shared/src";
import type GameServer from "../../../Game";
import LivingEntity from "../../../Entity/Live";
import { canHitInArea, isShot, livingInCircle } from "../../abilities/area";
import { doesProjectileBypassShield } from "../../shields/absorption";
import type { Caster, FlyingShot, Origin, SecondaryKind } from "../types";
import { wallOrigin } from "./bounces";
import { expiry, orbit, periodic, shotOrigin } from "./copies";
import { registerEffect } from "./index";

const THROW_INTERVAL = 10;
const CURSE_DURATION = 83 * SERVER_TPS;
/** World units per tick. Native thrust keeps most rounds well above this until a modifier slows them. */
const SLOW_SPEED = 8;
const VOLLEY_DELAY = 10;
const SHIELD_GAP = 20;
const SECONDARIES: readonly SecondaryKind[] = [
    "fireball", "lightning", "tentacle", "beam", "light", "bubble", "saw", "bolt", "rocket", "cross", "nuke", "blackhole",
];

for (const [id, kind] of [
    ["sawblade-orbit", "saw"],
    ["fireball-orbit", "fireball"],
    ["beam-orbit", "beam"],
    ["nuke-orbit", "nuke"],
] as const) {
    registerEffect(id, (count, shot) => orbit(shot, count, kind));
}

for (const [id, kind] of [
    ["fireball-thrower", "fireball"],
    ["sideways-fireballs", "fireball"],
    ["lightning-thrower", "lightning"],
    ["tentacle-thrower", "tentacle"],
    ["beam-thrower", "beam"],
] as const) {
    registerEffect(id, (count, shot) => periodic(shot, THROW_INTERVAL, () => {
        const { x, y, angle } = shotOrigin(shot);
        for (let i = 0; i < count; i++) {
            if (id === "sideways-fireballs") {
                shot.caster.secondary(kind, { x, y, angle: angle - Math.PI / 2 }, shot.rarity);
                shot.caster.secondary(kind, { x, y, angle: angle + Math.PI / 2 }, shot.rarity);
            } else {
                shot.caster.secondary(kind, { x, y, angle: Math.random() * 2 * Math.PI }, shot.rarity);
            }
        }
    }));
}

interface Curse {
    caster: Caster;
    rarity: Rarity;
    next: number;
    until: number;
}

const curses = new WeakMap<GameServer, Curses>();

class Curses {
    private readonly targets = new Map<LivingEntity, Map<SecondaryKind, Curse>>();

    constructor(private readonly game: GameServer) {}

    public apply(target: LivingEntity, kind: SecondaryKind, { caster, rarity }: FlyingShot): void {
        const { tick } = this.game;
        let active = this.targets.get(target);
        if (!active) this.targets.set(target, active = new Map());
        const next = active.get(kind)?.next ?? tick + THROW_INTERVAL;
        active.set(kind, { caster, rarity, next, until: tick + CURSE_DURATION });
        this.game.entities.weaponAreas.add(this);
    }

    public beforeContacts(tick: number): void {
        for (const [target, active] of this.targets) {
            if (!target.hash || target.deletionAnimation || target.healthData.health <= 0) {
                this.targets.delete(target);
                continue;
            }
            for (const [kind, curse] of active) {
                const { caster, rarity } = curse;
                // The camera stays in this area across the caster's death and respawn.
                if (tick >= curse.until || caster.tank.inTransit || !caster.tank.cameraEntity.hash || caster.tank.cameraEntity.game !== this.game) {
                    active.delete(kind);
                    continue;
                }
                if (tick < curse.next) continue;
                curse.next += THROW_INTERVAL;
                const { x, y } = target.positionData.values;
                caster.secondary(kind, { x, y, angle: Math.random() * 2 * Math.PI }, rarity, target);
            }
            if (!active.size) this.targets.delete(target);
        }
        if (!this.targets.size) this.game.entities.weaponAreas.delete(this);
    }
}

for (const [id, kind] of [
    ["fireball-curse", "fireball"],
    ["lightning-curse", "lightning"],
    ["tentacle-curse", "tentacle"],
] as const) {
    registerEffect(id, () => ({
        hit(shot, target) {
            const { game } = target;
            let queue = curses.get(game);
            if (!queue) curses.set(game, queue = new Curses(game));
            queue.apply(target, kind, shot);
        },
    }));
}

function bolts(shot: FlyingShot, count: number, { x, y, angle }: Origin, forward = false): void {
    for (let i = 0; i < count; i++) {
        for (let k = 0; k < (forward ? 5 : 8); k++) {
            const offset = forward ? (k - 2) * Math.PI / 24 : k * Math.PI / 4;
            shot.caster.secondary("bolt", { x, y, angle: angle + offset }, shot.rarity);
        }
    }
}

for (const id of ["eight-way-bombs", "five-bomb-volley"]) {
    registerEffect(id, (count, shot) => {
        const { bullet } = shot, born = bullet.game.tick, forward = id === "five-bomb-volley";
        const split = () => {
            bolts(shot, count, shotOrigin(shot), forward);
            bullet.destroy(false);
        };
        if (shot.shape === "lob") return { land: split };
        if (shot.shape === "instant") return { start: split };
        return {
            tick(_, tick) {
                // Bullet applies its launch speed after the first program tick.
                const speed = tick <= born + 1 ? bullet.getBaseSpeed() : bullet.velocity.magnitude * bullet.windSpeed;
                if (forward ? tick - born < VOLLEY_DELAY : speed > SLOW_SPEED) return;
                split();
            },
        };
    });
}

registerEffect("cluster-bombs", (count, shot) => {
    const { bullet } = shot;
    const burst = () => bolts(shot, count, expiry(shot));
    if (shot.shape === "lob") return { land: burst };
    if (shot.shape === "instant") return { end: burst };
    let lastWall = -1;
    const wall = (_: FlyingShot, nx: number, ny: number) => {
        lastWall = bullet.game.tick;
        const origin = wallOrigin(shot, nx, ny);
        if (origin) bolts(shot, count, origin);
    };
    return {
        bounce: wall, wall,
        end() {
            if (!bullet.domeStopped && lastWall !== bullet.game.tick && bullet.velocity.magnitude * bullet.windSpeed <= SLOW_SPEED) burst();
        },
    };
});

registerEffect("firecrackers", (count, shot) => {
    const burst = () => {
        if (shot.bullet.domeStopped) return;
        const origin = expiry(shot);
        for (let i = 0; i < count; i++) {
            for (let k = 0; k < 8; k++) {
                const a = origin.angle + k * Math.PI / 4;
                const x = origin.x + 35 * Math.cos(a), y = origin.y + 35 * Math.sin(a);
                if (!shot.bullet.game.arena.domeGrid?.between(origin, { x, y })) {
                    shot.caster.blast(x, y, 35, 15 / 8, null, shot.rarity);
                }
            }
        }
    };
    return shot.shape === "lob" ? { land: burst } : { end: burst };
});

registerEffect("chaos-burst", (_, shot) => {
    let fired = false;
    const fire = (origin: Origin) => {
        if (fired || shot.bullet.domeStopped) return;
        fired = true;
        const kind = SECONDARIES[Math.floor(Math.random() * SECONDARIES.length)];
        shot.caster.secondary(kind, origin, shot.rarity);
    };
    if (shot.shape === "lob") return { land: () => fire(shotOrigin(shot)) };
    const wall = (_: FlyingShot, nx: number, ny: number) => {
        const origin = wallOrigin(shot, nx, ny);
        if (origin) fire(origin);
    };
    return {
        wall, bounce: wall,
        hit(_, target) {
            const origin = shotOrigin(shot);
            if (shot.shape === "instant") {
                origin.x = target.positionData.x;
                origin.y = target.positionData.y;
            }
            fire(origin);
        },
        end: () => fire(expiry(shot)),
    };
});

const shields = new WeakMap<LivingEntity, { health: number }>();

registerEffect("projectile-shield", (count, { bullet, shape }) => {
    const { game } = bullet;
    const shield = {
        health: 0,
        beforeContacts() {
            if (!bullet.hash || bullet.deletionAnimation || shield.health <= 0) return end();
            const { x, y } = bullet.positionData.values;
            const rounds = livingInCircle(game, x, y, bullet.physicsData.size + SHIELD_GAP, u =>
                u !== bullet && isShot(u) && !!u.physicsData.sides && canHitInArea(bullet, u) && !doesProjectileBypassShield(u));
            for (const round of rounds) {
                const other = doesProjectileBypassShield(bullet) ? undefined : shields.get(round);
                LivingEntity.handleCollision(bullet, round, false, undefined, shield, other && other.health > 0 ? other : undefined);
                if (shield.health <= 0) return end();
            }
        },
    };
    const end = () => {
        shields.delete(bullet);
        game.entities.weaponAreas.delete(shield);
    };
    const start = () => {
        shield.health = bullet.healthData.maxHealth * count;
        if (shape === "instant" || shape === "lob") {
            shield.beforeContacts();
        } else {
            shields.set(bullet, shield);
            game.entities.weaponAreas.add(shield);
        }
    };
    return shape === "lob" ? { land: start } : { start, end, cancel: end };
});
