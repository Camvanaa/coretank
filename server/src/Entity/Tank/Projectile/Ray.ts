import { TetherKind, VisualEventKind } from "../../../../../shared/src";
import { livingInCircle } from "../../../coretank/abilities/area";
import { healTank } from "../../../coretank/heal";
import { computeProjectileAttackMultiplier, pastShields } from "../../../coretank/shields/absorption";
import { AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ, isSeekerBlinded, isTargetTargetableByAutoAim } from "../../../coretank/vision";
import type { TankDefinition } from "../../../Const/TankDefinitions";
import { wallsBetween } from "../../../Physics/SolidWalls";
import type LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type AutoTurret from "../AutoTurret";
import type Barrel from "../Barrel";
import TankBody, { type BarrelBase } from "../TankBody";
import Bullet from "./Bullet";

const LIGHTNING = 0x6ad1ff;
const HEALING = 0x86e08a;
const WEAK = 0xffd34d;
/** How far from the way a turret points it still reaches somebody, while it follows the cursor. */
const CONE = Math.PI / 6;

const apart = (a: ObjectEntity, b: ObjectEntity) => Math.hypot(a.positionData.values.x - b.positionData.values.x, a.positionData.values.y - b.positionData.values.y);
const seen = (from: { x: number; y: number }, to: LivingEntity) => !wallsBetween(to.game, from.x, from.y, to.positionData.values.x, to.positionData.values.y);

/** The nearest unit within `reach` of another that this side may hit and that no wall hides. */
function nearestFoe(from: ObjectEntity, reach: number, team: unknown, accept: (unit: LivingEntity) => boolean): LivingEntity | null {
    const { x, y } = from.positionData.values;
    const near = livingInCircle(from.game, x, y, reach, unit => unit !== from && (team === null || unit.relationsData.values.team !== team) &&
        !unit.isProjectileFlag && !unit.isShield() && !unit.isPhased() && unit.damageReduction > 0 && apart(from, unit) <= reach && accept(unit));
    return near.sort((a, b) => apart(from, a) - apart(from, b)).find(unit => seen({ x, y }, unit)) ?? null;
}

/**
 * Whom a turret without shots reaches now: for a Repair Beam first the nearest wounded squad mate, then the nearest enemy.
 * By itself it looks through its whole sector. While the player fires it points at the cursor, and reaches only what is there.
 */
export function seek(turret: AutoTurret, range: number, heals: boolean): LivingEntity | null {
    const tank = turret.rootParent;
    if (!TankBody.isTank(tank)) return null;
    const { x, y } = tank.positionData.values, { team } = tank.relationsData.values, { followsCursor } = turret, angle = turret.positionData.values.angle;
    const points = ({ positionData: { values: to } }: LivingEntity) => followsCursor
        ? Math.cos(Math.atan2(to.y - y, to.x - x) - angle) >= Math.cos(CONE) : turret.ai.targetFilter(to);
    if (heals) {
        const wounded = tank.game.arena.matesOf(tank).filter(mate => {
            const { health, maxHealth } = mate.healthData.values;
            return health > .0001 && health < maxHealth - .01 && !mate.deletionAnimation && !mate.isPhased() && apart(tank, mate) <= range && points(mate);
        });
        const mate = wounded.sort((a, b) => apart(tank, a) - apart(tank, b)).find(m => seen({ x, y }, m));
        if (mate) return mate;
    }
    if (isSeekerBlinded(turret)) return null;
    return nearestFoe(tank, range, team, unit => points(unit) && (isTargetTargetableByAutoAim(unit, x, y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ) ||
        followsCursor && !unit.isAutoAimTargetable()));
}

/** A shot that is there and gone at once. As a bullet it carries the strength and the talents of its barrel; nobody ever sees it. */
abstract class Ray extends Bullet {
    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number, protected readonly prey: LivingEntity) {
        super(barrel, tank, tankDefinition, shootAngle);
        this.isPhysical = false;
        this.reflectsOffMirror = false;
        this.baseSpeed = this.baseAccel = 0;
    }

    public override tick() {
        if (this.prey.hash !== 0 && !this.prey.deletionAnimation && this.prey.healthData.values.health > .0001) this.act();
        this.destroy(false);
    }

    protected abstract act(): void;

    /** Hits a unit from where this is now. */
    protected hit(target: LivingEntity, share: number) {
        const threat = share * this.getShieldThreatBase() * computeProjectileAttackMultiplier(this);
        this.strike(target, share * pastShields(target, this, threat));
    }
}

/** The flash of an Arc Coil, which jumps on to the units around the one it hits. */
export class Arc extends Ray {
    protected act() {
        const { jumps, reach, loss } = this.barrelEntity.definition.bullet.arc!, { team } = this.relationsData.values, struck = new Set<LivingEntity>();
        let next: LivingEntity | null = this.prey, share = 1;
        for (let i = 0; next && i <= jumps; i++, share *= 1 - loss) {
            const target: LivingEntity = next, { x, y } = this.positionData.values, to = { x: target.positionData.values.x, y: target.positionData.values.y };
            struck.add(target);
            this.game.emitVisualEvent({ kind: VisualEventKind.Arc, x, y, to, radius: Math.hypot(to.x - x, to.y - y), color: LIGHTNING, durationMs: 200 });
            this.hit(target, share);
            // The next one is hit from here
            this.positionData.values.x = to.x;
            this.positionData.values.y = to.y;
            next = nearestFoe(target, reach, team, unit => !struck.has(unit) && isTargetTargetableByAutoAim(unit, to.x, to.y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ));
        }
    }
}

/** One moment of a Repair Beam. The barrel draws the beam from one to the next. */
export class Beam extends Ray {
    protected act() {
        const { prey } = this, { team } = this.relationsData.values, heals = team !== null && prey.relationsData.values.team === team;
        this.barrelEntity.holdBeam(prey, heals ? TetherKind.Repair : TetherKind.WeakBeam, heals ? HEALING : WEAK);
        if (heals) healTank(prey as TankBody, this.barrelEntity.definition.bullet.beam!.heal * this.getShieldThreatBase());
        else this.hit(prey, 1);
    }
}
