import type { ProgramShot } from "../../../../../shared/src";
import type Bullet from "../../../Entity/Tank/Projectile/Bullet";
import { AcidShell, BroodEgg } from "../../../Entity/Tank/Projectile/AnthillShots";
import { FogCanister } from "../../../Entity/Tank/Projectile/FrozenGround";
import MortarShell from "../../../Entity/Tank/Projectile/MortarShell";
import { Flash } from "../../../Entity/Tank/Projectile/Ray";
import { Sonic } from "../../../Entity/Tank/Projectile/StormDefense";
import { settleBriefOrbit } from "../secondary";
import type { FlyingShot, Origin, SecondaryKind, ShotEffect } from "../types";
import { registerEffect } from "./index";

const COPY_INTERVAL = 10;
const TRAIL_INTERVAL = 5;
const TRAIL_SPEED = 0.15;
/** Each kind has a ring of its own, or they would cover each other round one carrier. */
const ORBIT_GAPS: Partial<Record<SecondaryKind | "copy", number>> = { copy: 70, saw: 115, fireball: 155, nuke: 195 };
const SPIN = 2 * Math.PI / 40;
/** Repeats of a shot fired from the middle of the tank still come out where that shot is. */
const IN_PLACE = { "center-cast": 0 };

export function shotOrigin({ bullet }: FlyingShot): Origin {
    const { x, y } = bullet.positionData.values;
    return { x, y, angle: bullet.getMovementAngle() };
}

export function expiry(shot: FlyingShot): Origin {
    return shot.bullet.program?.endOrigin() ?? shotOrigin(shot);
}

/** Lobbed and instantaneous carriers give a continuous effect a single pulse. */
export function periodic(shot: FlyingShot, interval: number, emit: () => void, limit?: number): ShotEffect {
    if (shot.shape === "lob") return { land: emit };
    if (shot.shape === "instant") return { start: emit };
    const { bullet } = shot, born = bullet.game.tick;
    return {
        start() {
            if (limit !== undefined) bullet.setLifeLength(Math.min(limit, bullet.getLifeLength()));
        },
        tick(_, tick) {
            const age = tick - born;
            if (age > 0 && age % interval === 0) emit();
            // Grounded shots can run their program without ticking Bullet's lifetime.
            if (limit !== undefined && age >= limit) bullet.destroy();
        },
    };
}

for (const [id, direction] of [
    ["random-clones", () => Math.random() * 2 * Math.PI],
    ["upward-clones", () => -Math.PI / 2],
    ["downward-clones", () => Math.PI / 2],
] as const) {
    registerEffect(id, (count, shot) => periodic(shot, COPY_INTERVAL, () => {
        const { x, y } = shot.bullet.positionData.values;
        for (let i = 0; i < count; i++) shot.caster.copy(shot, { x, y, angle: direction() });
    }, 300));
}

registerEffect("clone-trail", (count, shot) => periodic(shot, TRAIL_INTERVAL, () => {
    for (let i = 0; i < count; i++) shot.caster.copy(shot, shotOrigin(shot), TRAIL_SPEED);
}, 200));

registerEffect("expiry-clones", (count, shot) => {
    const burst = () => {
        if (shot.bullet.domeStopped) return;
        const { x, y, angle } = expiry(shot);
        for (let i = 0; i < count; i++) {
            for (let k = 0; k < 8; k++) shot.caster.copy(shot, { x, y, angle: angle + k * Math.PI / 4 });
        }
    };
    return shot.shape === "lob" ? { land: burst } : { end: burst };
});

interface Satellite {
    bullet: Bullet;
    phase: number;
}

/** Copies keep aging in orbit. Secondaries instead last with the carrier, unless hit first. */
export function orbit(shot: FlyingShot, count: number, kind?: SecondaryKind): ShotEffect {
    const { caster, rarity, bullet: host } = shot;
    let born = host.game.tick;
    const satellites: Satellite[] = [];
    const point = (angle: number): Origin => {
        const { x, y } = host.positionData.values;
        if (kind === "beam") return { x, y, angle };
        const radius = host.physicsData.values.size + (ORBIT_GAPS[kind ?? "copy"] ?? 70);
        return { x: x + radius * Math.cos(angle), y: y + radius * Math.sin(angle), angle: angle + Math.PI / 2 };
    };
    const start = () => {
        born = host.game.tick;
        for (let i = 0; i < 4 * count; i++) {
            const phase = host.getMovementAngle() + i * 2 * Math.PI / (4 * count);
            const origin = point(phase);
            if (host.game.arena.domeGrid?.between(host.positionData.values, origin)) continue;
            const bullet = kind ? caster.secondary(kind, origin, rarity) : caster.copy(shot, origin)?.bullet;
            if (!bullet?.hash || bullet.deletionAnimation) continue;
            satellites.push({ bullet, phase });
            bullet.orbiting = kind ? "secondary" : "copy";
            bullet.setVelocity(0, 0);
        }
    };
    const move = (tick: number) => {
        for (const { bullet, phase } of satellites) {
            if (!bullet.hash || bullet.deletionAnimation) continue;
            const next = point(phase + (tick - born) * SPIN);
            const domes = host.game.arena.domeGrid;
            if (domes && (domes.between(host.positionData.values, next) || domes.between(bullet.positionData.values, next))) {
                bullet.domeStopped = true;
                bullet.destroy(false);
                continue;
            }
            bullet.setVelocity(0, 0);
            bullet.positionData.x = next.x;
            bullet.positionData.y = next.y;
            bullet.setMovementAngle(next.angle);
        }
    };
    const release = (silent: boolean) => {
        if (!silent && shot.shape !== "lob") move(host.game.tick);
        for (const { bullet } of satellites) {
            if (!bullet.hash || bullet.deletionAnimation) continue;
            if (kind) {
                if (silent) {
                    bullet.delete();
                    continue;
                }
                if (host.domeStopped) bullet.domeStopped = true;
                else if (host.game.tick === born || shot.shape === "instant") settleBriefOrbit(bullet);
                bullet.destroy(false);
            } else {
                bullet.leaveOrbit();
            }
        }
        satellites.length = 0;
    };
    if (shot.shape === "lob") return { land() { start(); release(false); } };
    return { start, end: () => release(false), cancel: () => release(true), tick: (_, tick) => move(tick) };
}

registerEffect("orbiting-clones", (count, shot) => orbit(shot, count));

interface Link {
    members: Bullet[];
    forming: boolean;
    expired: boolean;
}

/** Only fresh, single-shot releases carry this state. Never write to the evaluator's cached group. */
interface Repeat extends ProgramShot {
    generation?: number;
    link?: Link;
    landHere?: boolean;
}

registerEffect("chain-shot", (count, shot) => {
    const { entry, slot, generation = 0 }: Repeat = shot.shot;
    if (generation >= 5) return null;
    const repeat = () => {
        if (shot.bullet.domeStopped) return;
        const { group, caster } = shot;
        // Each occurrence starts its own chain. Its descendants continue that chain once per generation.
        const next: Repeat = { entry, slot, count: generation === 0 ? count : 1, triggers: [], generation: generation + 1 };
        caster.release({
            ...group, shots: [next], pattern: null, effects: { ...group.effects, ...IN_PLACE },
            damage: group.damage - 5, spread: group.spread + 10, lifetime: group.lifetime - 30,
            setLifetime: group.setLifetime === null ? null : group.setLifetime - 30,
        }, expiry(shot), shot, shot.bullet.program?.layer);
    };
    return shot.shape === "lob" ? { land: repeat } : { end: repeat };
});

function expireTogether(link: Link, source?: Bullet): void {
    link.expired = true;
    if (link.forming) return;
    const members = link.members;
    link.members = [];
    for (const bullet of members) {
        if (bullet !== source && bullet.hash && !bullet.deletionAnimation) bullet.destroy(false);
    }
}

registerEffect("triple-split", (count, shot) => {
    const original: Repeat = shot.shot;
    const link: Link = original.link ?? { members: [], forming: false, expired: false };
    link.members.push(shot.bullet);
    const end = () => expireTogether(link, shot.bullet);
    if (original.link) return { end };
    const split = () => {
        const { bullet } = shot;
        const landHere = bullet instanceof MortarShell || bullet instanceof AcidShell || bullet instanceof FogCanister || bullet instanceof BroodEgg;
        const twins: Repeat = { ...original, count: 2 * count, link, landHere };
        link.forming = true;
        shot.caster.release({ ...shot.group, shots: [twins], pattern: 6, effects: { ...shot.group.effects, ...IN_PLACE } }, shotOrigin(shot), shot, shot.bullet.program?.layer);
        // Resolve a simultaneous flash or landing before propagating its synchronous expiry.
        for (const other of link.members) {
            if (other === bullet || !other.hash || other.deletionAnimation) continue;
            if (other instanceof Flash) other.tick();
            if (other instanceof MortarShell || other instanceof AcidShell) other.detonateInPlace();
            else if (other instanceof FogCanister || other instanceof BroodEgg) other.impact();
        }
        link.forming = false;
        if (link.expired && !(bullet instanceof Flash || bullet instanceof Sonic || bullet instanceof MortarShell)) expireTogether(link);
    };
    return shot.shape === "lob" ? { land: split, end } : { start: split, end };
});

registerEffect("fizzle", (count, shot) => {
    const shatter = () => {
        for (let i = 0; i < count; i++) {
            if (Math.random() >= 0.1) continue;
            const { x, y } = shot.bullet.positionData.values;
            for (let k = 0; k < 3; k++) shot.caster.secondary("light", { x, y, angle: Math.random() * 2 * Math.PI }, shot.rarity);
            shot.bullet.destroy(false);
            return;
        }
    };
    return shot.shape === "lob" ? { land: shatter } : { start: shatter };
});
