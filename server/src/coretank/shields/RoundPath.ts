import type LivingEntity from "../../Entity/Live";
import type TankBody from "../../Entity/Tank/TankBody";
import type { Mob } from "../../expedition/Mob";
import type { VectorAbstract } from "../../Physics/Vector";
import { computeProjectileShieldThreat } from "./absorption";
import { circleEntry, type RoundImpact } from "./geometry";
import type { ShieldEntity } from "./ShieldBase";

type PlateHit = { time: number; shield: ShieldEntity; hit: RoundImpact };
type HullHit = { time: number; target: LivingEntity; swept: boolean };
export type RoundRebound = { tank: TankBody; round: Mob; nx: number; ny: number; separation: number };

/** One movement segment of a mob round. Grid pairs may arrive in any order. */
export class RoundPath {
    private readonly contacts: (PlateHit | HullHit)[] = [];

    public constructor(private readonly round: Mob) {}

    public addShield(shield: ShieldEntity, hit: RoundImpact) {
        this.contacts.push({ time: hit.time, shield, hit });
    }

    public addHull(target: LivingEntity, swept: boolean, from?: VectorAbstract, radius = target.physicsData.values.size) {
        const q = this.round.positionData.values, p = target.positionData.values;
        const x = from ? from.x - p.x : (this.round.contactStartX ?? q.x) - (target.contactStartX ?? p.x);
        const y = from ? from.y - p.y : (this.round.contactStartY ?? q.y) - (target.contactStartY ?? p.y);
        const time = circleEntry(x, y, q.x - p.x - x, q.y - p.y - y, radius + this.round.physicsData.values.size);
        this.contacts.push({ time: Math.min(1, time), target, swept });
    }

    /** Piercing bolts run their own flight pass, outside the grid's tank contacts. */
    public addShields(target: LivingEntity, from: VectorAbstract) {
        for (const provider of [target.plates, target.shieldProvider]) {
            const shields = provider?.getActiveShields?.();
            if (!shields) continue;
            for (const shield of shields) {
                if (!shield.shouldCollideWith(this.round)) continue;
                const hit = shield.roundImpact(this.round, from);
                if (hit) this.addShield(shield, hit);
            }
        }
    }

    public settle(hitHull: (target: LivingEntity, round: Mob, swept: boolean) => void): RoundRebound | undefined {
        const { round, contacts } = this;
        if (!contacts.length || !round.hash || round.deletionAnimation || round.healthData.values.health <= 0 || round.isPhased()) return;
        contacts.sort((a, b) => a.time - b.time);
        for (let i = 0; i < contacts.length;) {
            let end = i + 1;
            // Equal entry times at a join can differ by floating point roundoff.
            while (end < contacts.length && contacts[end].time - contacts[i].time <= 1e-9) end++;
            const rebound = this.exchange(i, end);
            if (rebound || !round.hash || round.deletionAnimation || round.healthData.values.health <= 0) return rebound;
            for (let j = i; j < end; j++) {
                const contact = contacts[j];
                if ("shield" in contact) {
                    const shield = contact.shield;
                    if (!shield.solid && shield.absorbProjectile(round, round.game.tick)) return;
                }
            }
            for (let j = i; j < end; j++) {
                const contact = contacts[j];
                if (!("target" in contact)) continue;
                const target = contact.target;
                if (!target.hash || target.deletionAnimation || target.healthData.values.health <= 0 || target.isPhased()) continue;
                hitHull(target, round, contact.swept);
                if (!round.hash || round.deletionAnimation || round.healthData.values.health <= 0) return;
            }
            i = end;
        }
    }

    /** Simultaneous plates all see the same incoming HP, including the hit that destroys the round. */
    private exchange(start: number, end: number): RoundRebound | undefined {
        const { round, contacts } = this;
        let damage = 0, shatter = false;
        let wear: number | undefined;
        let face: PlateHit | undefined;
        for (let i = start; i < end; i++) {
            const contact = contacts[i];
            if (!("shield" in contact)) continue;
            const { shield, hit } = contact;
            if (!shield.solid || !shield.isActive || shield.ownerTank.isPhased()) continue;
            wear ??= computeProjectileShieldThreat(round) * round.healthData.values.health / round.healthData.values.maxHealth;
            damage += shield.interceptDamage;
            shield.wearFromRound(round, wear);
            if (shield.isBroken) {
                if (shield.blockOverflowOnBreak) shatter = true;
            } else if (!face || hit.depth > face.hit.depth) face = contact;
        }
        if (wear === undefined) return;
        round.takePlateDamage(damage, shatter);
        if (!face || !round.hash || round.deletionAnimation || round.healthData.values.health <= 0) return;
        // One impulse at a seam. Project the displacement onto each intact face so both clear.
        const tank = face.shield.ownerTank;
        let { nx, ny, depth } = face.hit;
        if (end > start + 1) {
            const faces: RoundImpact[] = [];
            for (let i = start; i < end; i++) {
                const c = contacts[i];
                if ("shield" in c && c.shield.solid && c.shield.isActive && c.shield.ownerTank === tank) faces.push(c.hit);
            }
            let sx = 0, sy = 0;
            for (const hit of faces) { sx += hit.nx; sy += hit.ny; }
            const length = Math.hypot(sx, sy);
            if (faces.length > 1 && length && faces.every(h => h.nx*sx + h.ny*sy > 0)) {
                nx = sx/length;
                ny = sy/length;
                for (const h of faces) depth = Math.max(depth, h.depth / (h.nx*nx + h.ny*ny));
            }
        }
        // Another contact can already have moved the owner by the time impulses run.
        const p = tank.positionData.values, q = round.positionData.values;
        return { tank, round, nx, ny, separation: depth + (q.x-p.x)*nx + (q.y-p.y)*ny };
    }
}
