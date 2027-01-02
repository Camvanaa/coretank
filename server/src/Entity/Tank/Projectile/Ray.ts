import { BEAM_BEAT, SERVER_TPS, TetherKind, VisualEventKind } from "../../../../../shared/src";
import { alongLine, canHitInArea, isShot, livingInCircle, livingOnLine } from "../../../coretank/abilities/area";
import {
    findTriggerableDendroCoreEntity,
    triggerDendroCoreEntity,
    triggerDendroCoresInSector,
    triggerDendroCoresOnSegment,
} from "../../../coretank/elementCombat";
import { eventColor } from "../../../coretank/eventColor";
import { healTank } from "../../../coretank/heal";
import { computeProjectileAttackMultiplier, pastShields } from "../../../coretank/shields/absorption";
import { AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ, isSeekerBlinded, isTargetTargetableByAutoAim } from "../../../coretank/vision";
import type { TankDefinition } from "../../../Const/TankDefinitions";
import { freeWay, wallsBetween } from "../../../Physics/SolidWalls";
import type { VectorAbstract } from "../../../Physics/Vector";
import LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type AutoTurret from "../AutoTurret";
import type Barrel from "../Barrel";
import TankBody, { type BarrelBase } from "../TankBody";
import type { Origin } from "../../../coretank/program/types";
import Bullet from "./Bullet";
import { pastSlabs, type Slab } from "./ForgeGround";
import type { ShieldEntity } from "../../../coretank/shields/ShieldBase";

const HEALING = 0x86e08a;
const WEAK = 0xffd34d;
const FIRE = 0xf2752e;
/** How far from the way a turret points it still reaches somebody, while it follows the cursor. */
const CONE = Math.PI / 6;

const apart = (a: ObjectEntity, b: ObjectEntity) => Math.hypot(a.positionData.values.x - b.positionData.values.x, a.positionData.values.y - b.positionData.values.y);
const seen = (from: { x: number; y: number }, to: LivingEntity) => !wallsBetween(to.game, from.x, from.y, to.positionData.values.x, to.positionData.values.y);

/** The nearest unit within `reach` of another that this side may hit and that no wall hides. */
function nearestFoe(from: ObjectEntity, reach: number, team: unknown, accept: (unit: LivingEntity) => boolean, prioritize?: (unit: LivingEntity) => boolean): LivingEntity | null {
    const { x, y } = from.positionData.values;
    const near = livingInCircle(from.game, x, y, reach, unit => unit !== from && (team === null || unit.relationsData.values.team !== team) &&
        !unit.isProjectileFlag && !unit.isShield() && !unit.isPhased() && unit.damageReduction > 0 && apart(from, unit) <= reach && accept(unit));
    return near.sort((a, b) => Number(!!prioritize?.(b)) - Number(!!prioritize?.(a)) || Number(a.isDummy()) - Number(b.isDummy()) || apart(from, a) - apart(from, b))
        .find(unit => seen({ x, y }, unit)) ?? null;
}

/** The nearest wounded squad mate in the whole sector of a Repair Beam, wherever the player aims. */
export function woundedMate(turret: AutoTurret, range: number): LivingEntity | null {
    const tank = turret.rootParent;
    if (!TankBody.isTank(tank) || tank.effects.jammed) return null;
    const wounded = tank.game.arena.matesOf(tank).filter(mate => {
        const { health, maxHealth } = mate.healthData.values;
        return health > .0001 && health < maxHealth - .01 && !mate.deletionAnimation && !mate.isPhased() && apart(tank, mate) <= range &&
            turret.ai.targetFilter(mate.positionData.values);
    });
    return wounded.sort((a, b) => apart(tank, a) - apart(tank, b)).find(m => seen(tank.positionData.values, m)) ?? null;
}

/**
 * Whom a turret without shots reaches now: for a Repair Beam first a wounded squad mate, then the nearest enemy.
 * By itself it looks through its whole sector. While the player fires it points at the cursor, and hits only enemies there.
 */
export function seek(turret: AutoTurret, range: number, heals: boolean): ObjectEntity | null {
    const tank = turret.rootParent;
    if (!TankBody.isTank(tank)) return null;
    const { x, y } = tank.positionData.values, { team } = tank.relationsData.values, { followsCursor } = turret, angle = turret.positionData.values.angle;
    if (tank.effects.jammed && !followsCursor) return null;
    const pointsAt = (tx: number, ty: number) => followsCursor
        ? Math.cos(Math.atan2(ty - y, tx - x) - angle) >= Math.cos(CONE) : turret.ai.targetFilter({ x: tx, y: ty });
    const points = ({ positionData: { values: to } }: LivingEntity) => pointsAt(to.x, to.y);
    const mate = heals && woundedMate(turret, range);
    if (mate) return mate;
    if (tank.effects.summary.isPacified || isSeekerBlinded(turret)) return null;
    const anthill = LivingEntity.anthillHooks;
    const prioritize = !followsCursor && anthill?.hasMarks(tank, tank.game.tick)
        ? (unit: LivingEntity) => anthill.isMarkedBy(tank, unit, tank.game.tick)
        : undefined;
    const foe = nearestFoe(tank, range, team, unit => points(unit) && (isTargetTargetableByAutoAim(unit, x, y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ) ||
        followsCursor && !unit.isAutoAimTargetable()), prioritize);
    if (foe || heals || tank.isPhased()) return foe;
    return findTriggerableDendroCoreEntity(tank.game, tank, x, y, range, tank.game.tick, pointsAt, { element: "lightning" });
}

/** A shot that is there and gone at once. As a bullet it carries the strength and the talents of its barrel; nobody ever sees it. */
export abstract class Flash extends Bullet {
    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number, origin?: Origin) {
        super(barrel, tank, tankDefinition, shootAngle, origin);
        this.isPhysical = false;
        this.reflectsOffMirror = false;
        this.baseSpeed = this.baseAccel = 0;
    }

    public override tick() {
        this.act();
        this.destroy(false);
    }

    protected abstract act(): void;

    /** Beside a wall the muzzle is in it or beyond it: then nothing comes out. */
    public get isBlocked() {
        if (this.customOrigin) return false;
        const { x, y } = this.tank.getWorldPosition(), { x: mx, y: my } = this.positionData.values;
        return wallsBetween(this.game, x, y, mx, my);
    }

    /** Hits a unit from where this is now. */
    protected hit(target: LivingEntity, share: number) {
        const threat = share * this.getShieldThreatBase() * computeProjectileAttackMultiplier(this);
        const past = pastSlabs(this, target, threat);
        if (past <= 0) return null;
        return this.strike(target, share * past * pastShields(target, this, threat * past));
    }
}

/** One that has somebody to hit before it is there. */
abstract class Ray extends Flash {
    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number, protected readonly prey: ObjectEntity, origin?: Origin) {
        super(barrel, tank, tankDefinition, shootAngle, origin);
    }

    public override tick() {
        const alivePrey = this.prey.hash !== 0 && !this.prey.deletionAnimation &&
            (!this.prey.healthData || this.prey.healthData.values.health > .0001);
        if (alivePrey && !this.game.arena.domeGrid?.between(this.positionData.values, this.prey.positionData.values)) return super.tick();
        this.destroy(false);
    }
}

/** The flash of an Arc Coil, which jumps on to the units around the one it hits. */
export class Arc extends Ray {
    protected act() {
        const { jumps, reach, loss, width = 28 } = this.barrelEntity.definition.bullet.arc!, { team } = this.relationsData.values, struck = new Set<LivingEntity>();
        const { color, foes } = eventColor(this);
        if (!this.prey.healthData) {
            if (this.resolveCombatOwnerLiving()?.isPhased()) return;
            const { x, y } = this.positionData.values, to = { x: this.prey.positionData.values.x, y: this.prey.positionData.values.y };
            if (wallsBetween(this.game, x, y, to.x, to.y)) return;
            this.game.emitVisualEvent({ kind: VisualEventKind.Arc, x, y, to, radius: Math.hypot(to.x - x, to.y - y), color, durationMs: 200 }, foes, undefined, undefined, this.prey);
            triggerDendroCoreEntity(this.game, this, this.prey, this.game.tick, { element: "lightning" });
            triggerDendroCoresOnSegment(this.game, this, x, y, to.x, to.y, width / 2, this.game.tick, { element: "lightning" });
            this.program?.setInstantEndpoint(to.x, to.y);
            return;
        }
        let next: LivingEntity | null = this.prey as LivingEntity, share = 1;
        for (let i = 0; next && i <= jumps; i++, share *= 1 - loss) {
            const target: LivingEntity = next, { x, y } = this.positionData.values, to = { x: target.positionData.values.x, y: target.positionData.values.y };
            struck.add(target);
            this.game.emitVisualEvent({ kind: VisualEventKind.Arc, x, y, to, radius: Math.hypot(to.x - x, to.y - y), color, durationMs: 200 }, foes, undefined, undefined, target);
            this.hit(target, share);
            triggerDendroCoresOnSegment(this.game, this, x, y, to.x, to.y, width / 2, this.game.tick, { element: "lightning" });
            // The next one is hit from here
            this.positionData.values.x = to.x;
            this.positionData.values.y = to.y;
            next = nearestFoe(target, reach, team, unit => !struck.has(unit) && isTargetTargetableByAutoAim(unit, to.x, to.y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ));
        }
        this.program?.setInstantEndpoint(this.positionData.values.x, this.positionData.values.y);
    }
}

/** One moment of a Repair Beam. The barrel draws the beam from one to the next. */
export class Beam extends Ray {
    protected act() {
        const prey = this.prey as LivingEntity, { team } = this.relationsData.values, heals = team !== null && prey.relationsData.values.team === team;
        this.barrelEntity.holdBeam(prey, heals ? TetherKind.Repair : TetherKind.WeakBeam, heals ? HEALING : WEAK);
        if (!heals) return void this.hit(prey, 1);
        const mode = this.game.arena.multipliers, { heal, share, cap } = this.barrelEntity.definition.bullet.beam!;
        if (!mode.healing) return (prey as TankBody).mend(share[this.rarity] * BEAM_BEAT / SERVER_TPS, cap);
        const base = this.getShieldThreatBase() / (mode.damage[this.rarity] * mode.penetration[this.rarity]);
        healTank(prey as TankBody, heal * base * mode.healing[this.rarity]);
    }
}

/** Sweep a beam head of `radius` along `(x, y) + d*(dx, dy)` against barrier entities, stopping at the nearest contact. */
function sweepBarriers(
    beam: LivingEntity,
    x: number,
    y: number,
    dx: number,
    dy: number,
    length: number,
    radius: number,
    barriers: readonly LivingEntity[],
): { length: number; stop: ShieldEntity | Slab | null } {
    let stop: ShieldEntity | Slab | null = null;
    beam.physicsData.values.size = radius;
    for (const shield of barriers) {
        const touches = (d: number) => {
            beam.positionData.values.x = x + d * dx;
            beam.positionData.values.y = y + d * dy;
            beam.velocity.set({ x: d * dx, y: d * dy });
            return shield.customIsCollidingWith(beam);
        };
        if (!touches(length)) continue;
        let lo = 0;
        while (length - lo > .5) {
            const mid = (length + lo) / 2;
            if (touches(mid)) length = mid;
            else lo = mid;
        }
        stop = shield as ShieldEntity | Slab;
    }
    beam.positionData.values.x = x;
    beam.positionData.values.y = y;
    beam.velocity.set({ x: 0, y: 0 });
    return { length, stop };
}

export class Lance extends Flash {
    protected act() {
        if (this.isBlocked) { this.program?.suppress(); return; }
        const { x, y } = this.positionData.values, a = this.movementAngle, dx = Math.cos(a), dy = Math.sin(a);
        const { reach, width } = this.barrelEntity.definition.bullet.strip!, radius = width / 2;
        let length = reach * freeWay(this.game, x, y, x + reach * dx, y + reach * dy);
        const units = livingOnLine(this.game, x, y, x + length * dx, y + length * dy, radius, u =>
            u.isShield() ? u.shouldCollideWith(this) : !isShot(u) && canHitInArea(this, u) && seen({ x, y }, u));
        let stop: ShieldEntity | Slab | null = null;
        // Sweep the head to the first plate, arc, or steel slab, including shields whose owner's hull the strip misses.
        ({ length, stop } = sweepBarriers(this, x, y, dx, dy, length, radius, units.filter(u => u.isShield())));
        const hits = units.filter(u => !u.isShield()).map(unit => {
            const vx = unit.positionData.x - x, vy = unit.positionData.y - y, r = unit.physicsData.size;
            const off = Math.max(0, Math.abs(vx * dy - vy * dx) - radius), along = vx * dx + vy * dy;
            const half = Math.sqrt(Math.max(0, r * r - off * off));
            return { unit, start: along + half < 0 ? Infinity : Math.max(0, along - half) };
        }).sort((a, b) => a.start - b.start);
        for (const { unit, start } of hits) {
            if (start > length) break;
            if (unit.blocksHit(this, { isWeapon: true })) { length = start; stop = null; break; }
            this.strike(unit);
        }
        stop?.absorbBlast(this, this.getShieldThreatBase() * computeProjectileAttackMultiplier(this), this.game.tick);
        const ex = x + length * dx, ey = y + length * dy;
        this.program?.setInstantEndpoint(ex, ey);
        this.game.emitVisualEvent({ kind: VisualEventKind.Lance, x, y, to: { x: ex, y: ey },
            radius: length, color: 0xffffff, durationMs: 280 });
    }
}

/** The beam of a Laser. It goes through everybody on its line, up to the first wall, steel slab, or the mirrored side of a Mirror. */
export class LaserBeam extends Flash {
    protected act() {
        if (this.isBlocked) { this.program?.suppress(); return; }
        const { reach, width, loss } = this.barrelEntity.definition.bullet.laser!, { x, y } = this.positionData.values, angle = this.movementAngle;
        const dx = Math.cos(angle), dy = Math.sin(angle);
        const at = (d: number) => ({ x: x + d * dx, y: y + d * dy }), far = at(reach);
        let length = reach * freeWay(this.game, x, y, far.x, far.y);
        const end = at(length);
        const units = livingOnLine(this.game, x, y, end.x, end.y, width / 2, unit =>
            unit.isShield() && unit.isCover() ? unit.shouldCollideWith(this) : canHitInArea(this, unit));
        let stop: ShieldEntity | Slab | null = null;
        const slabs = units.filter(u => u.isShield() && u.isCover());
        if (slabs.length) ({ length, stop } = sweepBarriers(this, x, y, dx, dy, length, width / 2, slabs));
        let share = 1, tip = at(length);
        for (const unit of units) {
            if (unit.isShield()) continue;
            if (stop) {
                const vx = unit.positionData.values.x - x, vy = unit.positionData.values.y - y, r = unit.physicsData.values.size;
                const off = Math.max(0, Math.abs(vx * dy - vy * dx) - width / 2), along = vx * dx + vy * dy;
                if (along - Math.sqrt(Math.max(0, r * r - off * off)) > length) continue;
            }
            if (isShot(unit)) {
                this.strike(unit, share);
                continue;
            }
            if (unit.shieldProvider?.stopLaser) {
                const { along, away } = alongLine(x, y, tip.x, tip.y, unit.positionData.values.x, unit.positionData.values.y);
                const hit = at(Math.max(0, along - Math.sqrt(Math.max(0, unit.physicsData.values.size ** 2 - away ** 2))));
                if (unit.shieldProvider.stopLaser(this, hit, angle, share * this.getShieldThreatBase() * computeProjectileAttackMultiplier(this))) {
                    tip = hit;
                    stop = null;
                    break;
                }
                // The edge missed the glass. Do not check again from the muzzle as for a blast.
                this.strike(unit, share);
            } else {
                const threat = share * this.getShieldThreatBase() * computeProjectileAttackMultiplier(this);
                this.strike(unit, share * pastShields(unit, this, threat));
            }
            share *= 1 - loss;
        }
        stop?.absorbBlast(this, share * this.getShieldThreatBase() * computeProjectileAttackMultiplier(this), this.game.tick);
        triggerDendroCoresOnSegment(this.game, this, x, y, tip.x, tip.y, width * 0.5, this.game.tick, { element: "fire" });
        this.program?.setInstantEndpoint(tip.x, tip.y);
        this.show({ x, y }, tip);
    }

    private show(from: VectorAbstract, to: VectorAbstract) {
        const { color, foes } = eventColor(this);
        this.game.emitVisualEvent({ kind: VisualEventKind.LaserBeam, ...from, to, radius: Math.hypot(to.x - from.x, to.y - from.y), color, durationMs: 280 }, foes);
    }
}

/** One moment of the flames of a Flamethrower. The barrel shows them from one to the next. */
export class Flames extends Flash {
    protected act() {
        const { barrelEntity, tank, game } = this, { reach, halfArcDeg, burn, burnSec } = barrelEntity.definition.bullet.flame!;
        const root = tank.rootParent as LivingEntity, { x, y } = this.positionData.values, half = halfArcDeg * Math.PI / 180;
        barrelEntity.holdBeam(root, TetherKind.Flame, FIRE);
        if (this.isBlocked) { this.program?.suppress(); return; }
        const fdx = Math.cos(this.movementAngle), fdy = Math.sin(this.movementAngle);
        const flen = reach * freeWay(game, x, y, x + reach * fdx, y + reach * fdy);
        this.program?.setInstantEndpoint(x + flen * fdx, y + flen * fdy);
        triggerDendroCoresInSector(game, this, x, y, this.movementAngle, half, reach, game.tick, { element: "fire" });
        const found = livingInCircle(game, x, y, reach, unit => {
            if (!canHitInArea(this, unit)) return false;
            const { x: ux, y: uy } = unit.positionData.values, off = Math.atan2(uy - y, ux - x) - this.movementAngle;
            // It touches the cone when a part of it does
            const edge = Math.asin(Math.min(1, unit.physicsData.values.size / (Math.hypot(ux - x, uy - y) || 1)));
            return Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) <= half + edge && !wallsBetween(game, x, y, ux, uy);
        });
        for (const unit of found) {
            if (isShot(unit)) {
                this.strike(unit, 1);
                continue;
            }
            const damage = this.hit(unit, 1)?.postAttackDamage ?? 0;
            if (!damage || !unit.isTankLikeTarget() || unit.healthData.values.health <= .0001) continue;
            unit.applyEffect("poison", {
                amount: damage / barrelEntity.currentReloadTime() * burnSec * 25 * burn, durationSec: burnSec, sourceActor: this.toCombatActorRef(),
                isWeapon: true, isSkill: false, weaponIndex: this.weaponIndex, mergeKey: `flames:${barrelEntity.id}:${barrelEntity.hash}`, renews: true,
                damageElement: "fire", elementalPierce: this.getElementalPierce(), elementalDamageBonus: this.getElementalDamageBonus(),
            });
        }
    }
}
