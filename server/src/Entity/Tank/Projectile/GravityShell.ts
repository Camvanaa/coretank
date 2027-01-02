import { VisualEventKind, linePull } from "../../../../../shared/src";
import { livingInCircle } from "../../../coretank/abilities/area";
import { eventColor } from "../../../coretank/eventColor";
import type { TankDefinition } from "../../../Const/TankDefinitions";
import type GameServer from "../../../Game";
import type { Entity } from "../../../Native/Entity";
import type LivingEntity from "../../Live";
import type Barrel from "../Barrel";
import TankBody, { type BarrelBase } from "../TankBody";
import type { Origin } from "../../../coretank/program/types";
import Bullet from "./Bullet";
import Trap from "./Trap";

const fields = new WeakMap<GameServer, { open: Set<GravityShell>; lastTick: number }>();
type ShotPulls = Map<LivingEntity, { x: number; y: number }>;
type Field = NonNullable<Barrel["definition"]["bullet"]["field"]>;

/** Native shells sum the turns of overlapping fields. A single moving field can turn shots directly. */
export function applyGravity(unit: LivingEntity, tank: LivingEntity, x: number, y: number, tick: number,
    rules: Field, push: boolean, shots?: ShotPulls): boolean {
    const hull = TankBody.isTank(unit) || unit.isDummy();
    if (hull && !push) {
        if (tick % 5 !== 0) return false;
        unit.applyEffect("slow", { amount: rules.slow, durationSec: .3, sourceKey: "gravity" });
        return true;
    }
    const { x: ux, y: uy } = unit.positionData.values, away = Math.hypot(x - ux, y - uy);
    if (!away) return false;
    const sign = push ? -1 : 1;
    const nx = sign * (x - ux) / away, ny = sign * (y - uy) / away;
    if (unit.isProjectileFlag) {
        if (shots) {
            const sum = shots.get(unit);
            if (sum) { sum.x += nx; sum.y += ny; }
            else shots.set(unit, { x: nx, y: ny });
        } else unit.bendTowards(nx, ny, rules.turn);
        return true;
    }
    const share = hull ? 1 : unit.fieldPull(tank, rules.heavy);
    if (!share) return false;
    const strength = push ? rules.pull * share : linePull(away, unit.velocity.x * nx + unit.velocity.y * ny, rules.pull * share);
    unit.drag(strength * nx, strength * ny);
    return strength !== 0;
}

/**
 * Opens a field where it hits a unit, meets a wall, is shot down or ends its flight.
 * The field draws mobs and enemy shots to its middle and slows enemy tanks.
 */
export default class GravityShell extends Bullet {
    private readonly rules: Field;
    /** Ticks of its flight, with the talents of the tank. */
    private flight = 0;
    private closes = 0;

    protected override extendFlight(range: number, speed: number) {
        if (!this.flight) return super.extendFlight(range, speed);
        const elapsed = this.game.tick - this.spawnTick - 1;
        this.flight = elapsed + (this.flight - elapsed) * range / speed;
    }

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number, origin?: Origin) {
        super(barrel, tank, tankDefinition, shootAngle, origin);
        this.rules = barrel.definition.bullet.field!;
    }

    /** All its damage goes to the first unit it hits. */
    public override tryCustomImpact(other: LivingEntity) {
        if (this.closes) return true;
        if (other.isShield() || other.isProjectile() && !other.isDrone()) return false;
        this.strike(other);
        this.open();
        return true;
    }

    public override onSolidWallContact(_team?: Entity | null, nx = 0, ny = 0) {
        if (this.tryProgramBounce(nx, ny)) return;
        this.open();
    }

    public override onPassiveDeath() { this.open(); }

    private open() {
        if (this.closes) return;
        const { x, y } = this.positionData.values, { radius, ticks } = this.rules;
        this.closes = this.game.tick + ticks;
        let group = fields.get(this.game);
        if (!group) fields.set(this.game, group = { open: new Set(), lastTick: -1 });
        group.open.add(this);
        this.setVelocity(0, 0);
        // What there is to see from here on is the field
        this.isPhysical = false;
        const { color, foes } = eventColor(this);
        this.game.emitVisualEvent({ kind: VisualEventKind.GravityField, x, y, radius, color, durationMs: ticks * 40 }, foes);
    }

    public override delete() {
        if (this.closes) fields.get(this.game)?.open.delete(this);
        super.delete();
    }

    public override applyPhysics() { if (!this.closes) super.applyPhysics(); }

    public override tick(tick: number) {
        if (this.closes) {
            if (this.hasProgramTick && this.program) {
                this.program.onTick(tick);
                if (!this.hash || this.deletionAnimation) return;
            }
            return this.pullFields(tick);
        }
        if (!this.flight) {
            this.flight = Math.max(4, this.lifeLength);
            this.lifeLength = Infinity;
        }
        super.tick(tick);
        if (!this.deletionAnimation && this.hash !== 0 && tick - this.spawnTick >= this.flight) this.open();
    }

    /** Sample every field before another entity moves, then turn each shot once. */
    private pullFields(tick: number) {
        if (tick >= this.closes) return this.destroy(false);
        const group = fields.get(this.game)!;
        if (group.lastTick === tick) return;
        group.lastTick = tick;
        const shots: ShotPulls = new Map();
        for (const field of group.open) {
            if (!field.hash) group.open.delete(field);
            else if (tick < field.closes) field.pull(tick, shots);
        }
        for (const [shot, { x, y }] of shots) {
            const strength = Math.hypot(x, y);
            if (strength >= .001) shot.bendTowards(x, y, this.rules.turn * strength);
        }
    }

    private pull(tick: number, shots: ShotPulls) {
        const { x, y } = this.positionData.values, { radius } = this.rules, { team } = this.relationsData.values;
        const tank = this.tank.rootParent as LivingEntity;
        const caught = livingInCircle(this.game, x, y, radius, unit => {
            if (unit.relationsData.values.team === team && (team !== null || unit.isProjectileFlag)) return false;
            if (unit.isShield() || unit.isDeployable() || unit.isDrone() || unit.isPhased()) return false;
            return !unit.isProjectileFlag || !(unit instanceof Trap) && !unit.isSkillDamageSource() &&
                (unit.velocity.x !== 0 || unit.velocity.y !== 0);
        });
        for (const unit of caught) applyGravity(unit, tank, x, y, tick, this.rules, false, shots);
    }
}
