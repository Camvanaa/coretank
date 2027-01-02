import type { ProgramGround } from "../../../../../shared/src";
import { EXPEDITION, pool } from "../../../../../shared/src/catalog/expedition";
import { PositionFlags } from "../../../Const/Enums";
import LivingEntity from "../../../Entity/Live";
import Bullet from "../../../Entity/Tank/Projectile/Bullet";
import { fly, TOP } from "../../../Entity/Tank/Projectile/lob";
import { StormShot } from "../../../Entity/Tank/Projectile/StormShots";
import type TankBody from "../../../Entity/Tank/TankBody";
import { Mob } from "../../../expedition/Mob";
import { solidContact } from "../../../Physics/SolidWalls";
import { canHitInArea, isEntityInCircleArea, isShot, livingInCircle } from "../../abilities/area";
import { findClosestAutoAimTarget } from "../../vision";
import { CONCENTRATED_BLAST_RADIUS } from "../damage";
import { buildShotEffects } from "../effects";
import type { FlyingShotRuntime } from "../flying";
import { FlyingHole, HOLE_FIELD, holeField, looseShot, makeShotBarrel } from "../secondary";
import type { Origin, SpecialFactory } from "../types";
import { registerSpecial } from "./index";
import { launchSpecial, specialAngle, specialBarrel, specialPoints } from "./launch";

type Omega = "omegablackhole" | "omegawhitehole";
const active = new WeakMap<TankBody, Record<Omega, number>>();

/** One ground, one set of triggers and one occupied use, even for a rain of many bodies. */
class LargeField extends StormShot {
    private omega?: Omega;
    public readonly childrenInRain = new Set<RainBody>();
    public update?: (age: number, duration: number) => void;

    // A carried cast can still arrive after the tank has died.
    protected override get allowed() { return !this.owner.inTransit; }

    public open(kind: ProgramGround, radius: number) {
        if (!this.place(kind, radius, 0, "program")) return false;
        this.refraction = "never";
        this.baseSpeed = this.baseAccel = 0;
        if (kind === "omegablackhole" || kind === "omegawhitehole") {
            let counts = active.get(this.owner);
            if (!counts) active.set(this.owner, counts = { omegablackhole: 0, omegawhitehole: 0 });
            this.omega = kind;
            counts[kind]++;
        }
        return true;
    }

    public override tick(tick: number) {
        const age = tick - this.spawnTick;
        if (!this.hash || age <= 0) return;
        if (this.hasProgramTick) this.program?.onTick(tick);
        if (!this.hash) return;
        const duration = Math.ceil(this.lifeLength);
        this.update?.(age, duration);
        if (age >= duration) this.destroy(false);
    }

    public override delete() {
        if (!this.hash) return;
        if (this.omega) active.get(this.owner)![this.omega]--;
        if (this.program) this.program.caster.vacate(this.program.shot.slot);
        for (const child of this.childrenInRain) child.destroy(false);
        super.delete();
    }
}

type OpenField = (field: LargeField, runtime: FlyingShotRuntime, radius: number) => void;

function deploy(kind: ProgramGround, radius: number, life: number, open: OpenField, explosive = false): SpecialFactory {
    return (caster, shot, group, origin, siblings) => {
        const { tank } = caster;
        if ((kind === "omegablackhole" || kind === "omegawhitehole") && active.get(tank)?.[kind] === 3) return [];
        const reach = !explosive ? radius : group.effects["remove-explosion"] ? 0 :
            group.effects["focused-blast"] ? CONCENTRATED_BLAST_RADIUS : radius + group.blastRadius;
        const barrel = makeShotBarrel(tank, caster.weaponIndex, caster.rarity, 0, null, 0, 0, life);
        const field = new LargeField(barrel, tank, tank.definition, specialAngle(group, origin.angle), origin);
        if (!field.open(kind, reach > 0 ? reach : 0)) {
            field.destroy(false);
            return [];
        }
        caster.occupy(shot.slot);
        const runtime = launchSpecial(caster, shot, group, siblings, field, "deploy");
        runtime.markDeployed(tank.game.tick);
        if (explosive) runtime.useNativeBlast();
        open(field, runtime, reach);
        return [runtime];
    };
}

function bomb(kind: "holybomb" | "gigaholybomb", radius: number, life: number, points: number): SpecialFactory {
    return deploy(kind, radius, life, (field, runtime, reach) => {
        const { caster, rarity } = runtime;
        const damage = specialPoints(runtime.group, points + runtime.group.blastDamage);
        field.update = (age, duration) => {
            if (age < duration) return;
            const { x, y } = field.positionData.values;
            caster.blast(x, y, reach, damage, null, rarity, runtime);
        };
    }, true);
}

registerSpecial("holy-bomb", bomb("holybomb", 1260, 170, 200));
registerSpecial("giant-holy-bomb", bomb("gigaholybomb", 2240, 260, 500));
registerSpecial("earthquake", deploy("earthquake", 1750, 30, (field, runtime, radius) => {
    field.update = (age, duration) => {
        if (age < duration) return;
        const { x, y } = field.positionData.values;
        runtime.caster.blast(x, y, radius, specialPoints(runtime.group, 75), "earth", runtime.rarity, {
            bonusCritPct: target => runtime.bonusCritPct(target),
            onHit(target, damage) {
                target.applyEffect("lockdown", { durationSec: 1 });
                runtime.onHit(target, damage);
            },
        });
    };
}));

function instant(act: (runtime: FlyingShotRuntime, origin: Origin) => void): SpecialFactory {
    return (caster, shot, group, origin, siblings) => {
        const { tank } = caster;
        const barrel = makeShotBarrel(tank, caster.weaponIndex, caster.rarity, 0, null, 0, 0, 1);
        const bullet = new Bullet(barrel, tank, tank.definition, specialAngle(group, origin.angle), origin);
        bullet.isPhysical = false;
        const runtime = launchSpecial(caster, shot, group, siblings, bullet, "instant");
        runtime.setInstantEndpoint(origin.x, origin.y);
        runtime.initEffects(buildShotEffects(runtime));
        act(runtime, origin);
        bullet.destroy(false);
        return [runtime];
    };
}

registerSpecial("destruction", instant((runtime, { x, y }) => {
    const { tank } = runtime.caster, { game } = tank, { arena } = game;
    if ("isSpiral" in arena && arena.isSpiral) return;
    const remaining = tank.healthData.values.health * .925;
    if (remaining > .0001) tank.healthData.health = remaining;
    const mobs = livingInCircle(game, x, y, 1700, unit => unit instanceof Mob && !unit.isBoss && !unit.isSuperMob() &&
        !unit.isProjectile() && unit.countsAsKill() && unit.relationsData.values.team !== tank.relationsData.values.team &&
        pool(unit.rewardBody.kind)?.rule.xpMultiplier === EXPEDITION.normal.xpMultiplier);
    for (const mob of mobs) {
        if (!(mob instanceof Mob) || !mob.hash) continue;
        if (mob.hits.size > (mob.hits.has(tank) ? 1 : 0)) continue;
        // Removing it directly skips the death rewards, drops and resurrection hooks.
        mob.destroy(false);
        runtime.onHit(mob, 0);
    }
}));

const detonating = new WeakSet<LivingEntity>();
registerSpecial("detonator", instant((runtime, { x, y }) => {
    const { tank } = runtime.caster, { team } = tank.relationsData.values;
    const shots = livingInCircle(tank.game, x, y, 210, unit => looseShot(unit) &&
        (team === null || unit.relationsData.values.team !== team || unit.duelOwner === tank));
    for (const unit of shots) {
        if (!unit.hash || unit.deletionAnimation || detonating.has(unit)) continue;
        const enemy = unit.duelOwner !== tank;
        detonating.add(unit);
        unit.detonateInPlace();
        // Some explosions leave the same entity behind as a pool on the ground.
        if (unit.hash && looseShot(unit)) unit.destroy(false);
        if (enemy) runtime.onHit(unit, 0);
    }
}));

/** Movement and lifetime are driven by the ground, so every body gets the last tick before cleanup. */
abstract class RainBody extends Bullet {
    constructor(protected readonly field: LargeField, protected readonly cast: FlyingShotRuntime, from: Origin,
        size: number, look: "meteor" | "bigworm") {
        const { tank, weaponIndex, rarity } = cast.caster;
        const barrel = makeShotBarrel(tank, weaponIndex, rarity, 0, null, size, 0, Infinity, look);
        super(barrel, tank, tank.definition, from.angle, from);
        this.baseSpeed = 0;
        this.refraction = "never";
        this.hasCustomCollision = true;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.physicsData.values.absorbtionFactor = this.physicsData.values.pushFactor = 0;
        this.game.entities.markProgramShot(this);
        field.childrenInRain.add(this);
    }

    public override shouldCollideWith() { return false; }
    public override collidesWithOutline() { return false; }
    public override applyPhysics() {}
    public override delete() {
        this.field.childrenInRain.delete(this);
        super.delete();
    }
}

class Meteor extends RainBody {
    constructor(field: LargeField, cast: FlyingShotRuntime, private readonly from: Origin, private readonly radius: number) {
        super(field, cast, from, 26, "meteor");
        this.styleData.values.zIndex = TOP;
    }

    public approach(t: number) {
        fly(this, this.from, this.field.positionData.values, t, 26);
        if (t === 1) this.detonateInPlace();
    }

    public override detonateInPlace() {
        if (!this.hash) return;
        detonating.add(this);
        const { caster, rarity, group } = this.cast, { x, y } = this.positionData.values;
        caster.blast(x, y, this.radius, specialPoints(group, 125 + group.blastDamage), null, rarity, this.cast);
        caster.blast(x, y, this.radius, 56, "fire", rarity);
        this.destroy(false);
    }
}

registerSpecial("meteor-rain", deploy("meteor", 315, 100, (field, runtime, radius) => {
    field.setLifeLength(Math.min(600, field.getLifeLength()));
    const { x, y } = field.positionData.values;
    field.update = (age, duration) => {
        const wave = Math.floor((age - 1) * 3 / 100);
        const start = Math.ceil(wave * 100 / 3), end = Math.min(duration, Math.ceil((wave + 1) * 100 / 3));
        if (age === start + 1) {
            const offset = field.getMovementAngle() + wave * Math.PI / 6;
            for (let i = 0; i < 6; i++) {
                if (!field.game.entities.canSpawnProgramShot()) break;
                const angle = offset + i * Math.PI / 3;
                const distance = (end - start) * 30 * runtime.group.speed;
                const from = { x: x - Math.cos(angle) * distance, y: y - Math.sin(angle) * distance, angle };
                new Meteor(field, runtime, from, radius);
            }
        }
        for (const meteor of field.childrenInRain) if (meteor instanceof Meteor) meteor.approach((age - start) / (end - start));
    };
}, true));

class BigWorm extends RainBody {
    private prey?: LivingEntity;

    constructor(field: LargeField, cast: FlyingShotRuntime, from: Origin) { super(field, cast, from, 32, "bigworm"); }
    public override isDrone() { return true; }

    public hunt(age: number) {
        const { caster, group, rarity } = this.cast, p = this.positionData.values;
        if (age % 5 === 1) {
            this.prey = caster.enemies(p.x, p.y, 1800)[0];
            if (!this.prey) {
                const far = findClosestAutoAimTarget(this, distantTargets(this.game), p, Infinity, unit =>
                    !this.game.arena.domeGrid?.between(p, unit.positionData.values));
                if (LivingEntity.isLive(far)) this.prey = far;
            }
        }
        if (this.prey?.hash && !this.prey.deletionAnimation && !this.prey.isPhased()) {
            const q = this.prey.positionData.values;
            const angle = Math.atan2(q.y - p.y, q.x - p.x);
            this.setMovementAngle(angle);
            const distance = Math.min(18 * group.speed, Math.hypot(q.x - p.x, q.y - p.y));
            const dx = Math.cos(angle) * distance, dy = Math.sin(angle) * distance;
            const free = this.game.arena.domeGrid?.freeWay(p.x, p.y, p.x + dx, p.y + dy) ?? 1;
            this.positionData.moveBy(dx * free, dy * free);
        }
        for (const unit of livingInCircle(this.game, p.x, p.y, this.physicsData.size,
            u => u !== caster.tank && !isShot(u) && canHitInArea(this, u))) {
            caster.hurt(unit, specialPoints(group, 6), null, rarity, "projectile", p, this.cast);
        }
    }
}

// When the local grid is empty, share one fallback search across all rains in the arena this tick.
type World = TankBody["game"];
const distant = new WeakMap<World, { tick: number; units: LivingEntity[] }>();
function distantTargets(game: World): LivingEntity[] {
    const cached = distant.get(game);
    if (cached?.tick === game.tick) return cached.units;
    const units: LivingEntity[] = [], { entities } = game;
    for (let id = 0; id <= entities.lastId; id++) {
        const unit = entities.inner[id];
        if (LivingEntity.isLive(unit) && !unit.isChild && !unit.isProjectile() && !unit.isCover() && !unit.isShield() &&
            !unit.isPhased() && unit.damageReduction > 0 && unit.healthData.values.health > 0) units.push(unit);
    }
    distant.set(game, { tick: game.tick, units });
    return units;
}

function wormOrigin(field: LargeField, radius: number, angle: number): Origin | null {
    const { game } = field, { arena } = game, p = field.positionData.values;
    const { leftX, rightX, topY, bottomY } = arena.arenaData.values;
    const distance = radius * Math.sqrt(Math.random());
    for (let d = distance; ; d = Math.max(0, d - 32)) {
        const x = p.x + Math.cos(angle) * d, y = p.y + Math.sin(angle) * d;
        if (x >= leftX && x <= rightX && y >= topY && y <= bottomY && !arena.walls?.isWall(x, y) &&
            !solidContact(game, x, y, 0) && !arena.shortcutAt(x, y) && !arena.domeGrid?.at(x, y) &&
            !arena.domeGrid?.between(p, { x, y })) return { x, y, angle };
        if (!d) return null;
    }
}

registerSpecial("worm-rain", deploy("worms", 1800, 400, (field, runtime, radius) => {
    const { entities } = field.game;
    for (let i = 0; i < 9; i++) {
        if (!entities.canSpawnProgramShot()) break;
        const from = wormOrigin(field, radius, field.getMovementAngle() + (i + Math.random()) * 2 * Math.PI / 9);
        if (from) new BigWorm(field, runtime, from);
    }
    field.update = age => {
        for (const worm of field.childrenInRain) if (worm instanceof BigWorm) worm.hunt(age);
    };
}));

class WhiteHole extends FlyingHole {
    public override destroy() { super.destroy(false); }

    public override delete() {
        if (this.hash && this.program) this.program.caster.vacate(this.program.shot.slot);
        super.delete();
    }
}

registerSpecial("white-hole", (caster, shot, group, origin, siblings) => {
    const barrel = specialBarrel(caster, group, { points: 0, element: "wind", size: 20, speed: 6, life: HOLE_FIELD.ticks, look: "whitehole" });
    const hole = new WhiteHole(barrel, caster.tank, specialAngle(group, origin.angle), origin, true);
    caster.occupy(shot.slot);
    return [launchSpecial(caster, shot, group, siblings, hole, "flight")];
});

function hole(kind: Omega | "gigablackhole" | "gigawhitehole", push: boolean, grow: boolean,
    ticks: number, radius: number, core: number, points: number): SpecialFactory {
    const rules = { ...HOLE_FIELD, ticks, radius };
    return deploy(kind, radius, ticks, (field, runtime) => {
        const { caster, rarity } = runtime, p = field.positionData.values;
        const damage = specialPoints(runtime.group, points);
        if (grow) field.physicsData.size = 0;
        field.update = (age, duration) => {
            if (grow) field.physicsData.size = radius * age / duration;
            holeField(field, caster.tank, field.game.tick, rules, push, false, (unit, moved) => {
                if (!unit.isProjectile() && isEntityInCircleArea(p.x, p.y, core, unit)) {
                    caster.hurt(unit, damage, null, rarity, "indirect", p, runtime);
                } else if (moved) runtime.onHit(unit, 0);
            });
        };
    });
}

registerSpecial("giant-black-hole", hole("gigablackhole", false, true, 500, 700, 280, 1.5));
registerSpecial("giant-white-hole", hole("gigawhitehole", true, true, 500, 700, 280, 1.5));
registerSpecial("ultimate-black-hole", hole("omegablackhole", false, false, 1000, 1000, 560, 3.5));
registerSpecial("ultimate-white-hole", hole("omegawhitehole", true, false, 1000, 1000, 560, 3.5));
