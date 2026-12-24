import { VisualEventKind, linePull } from "../../../../../shared/src";
import { livingInCircle } from "../../../coretank/abilities/area";
import { Color } from "../../../Const/Enums";
import type { TankDefinition } from "../../../Const/TankDefinitions";
import type LivingEntity from "../../Live";
import type Barrel from "../Barrel";
import TankBody, { type BarrelBase } from "../TankBody";
import Bullet from "./Bullet";

const VIOLET = 38 as Color;
const FIELD = 0x7a4fc9;

/**
 * Opens a field where it hits a unit, meets a wall, is shot down or ends its flight.
 * The field draws mobs to its middle and slows enemy tanks.
 */
export default class GravityShell extends Bullet {
    private readonly rules: NonNullable<Barrel["definition"]["bullet"]["field"]>;
    /** Ticks of its flight, with the talents of the tank. */
    private flight = 0;
    private opened = 0;

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number) {
        super(barrel, tank, tankDefinition, shootAngle);
        this.rules = barrel.definition.bullet.field!;
        this.styleData.values.color = VIOLET;
    }

    /** All its damage goes to the first unit it hits. */
    public override tryCustomImpact(other: LivingEntity) {
        if (this.opened) return true;
        if (other.isShield() || other.isProjectile() && !other.isDrone()) return false;
        this.strike(other);
        this.open();
        return true;
    }

    public override onSolidWallContact() { this.open(); }

    public override onPassiveDeath() { this.open(); }

    private open() {
        if (this.opened) return;
        const { x, y } = this.positionData.values, { radius, ticks } = this.rules;
        this.opened = this.game.tick;
        this.setVelocity(0, 0);
        // What there is to see from here on is the field
        this.isPhysical = false;
        this.game.emitVisualEvent({ kind: VisualEventKind.GravityField, x, y, radius, color: FIELD, durationMs: ticks * 40 });
    }

    public override applyPhysics() { if (!this.opened) super.applyPhysics(); }

    public override tick(tick: number) {
        if (!this.flight) {
            this.flight = Math.max(4, this.lifeLength);
            this.lifeLength = Infinity;
        }
        if (this.opened) return this.pull(tick);
        super.tick(tick);
        if (!this.deletionAnimation && this.hash !== 0 && tick - this.spawnTick >= this.flight) this.open();
    }

    private pull(tick: number) {
        const { x, y } = this.positionData.values, { radius, ticks, pull, slow } = this.rules, { team } = this.relationsData.values;
        if (tick - this.opened >= ticks) return this.destroy(false);
        const tank = this.tank.rootParent as LivingEntity;
        const caught = livingInCircle(this.game, x, y, radius, unit => (team === null || unit.relationsData.values.team !== team) &&
            !unit.isShield() && !unit.isProjectile() && !unit.isDeployable() && !unit.isPhased());
        for (const unit of caught) {
            if (TankBody.isTank(unit) || unit.isDummy()) {
                if (tick % 5 === 0) unit.applyEffect("slow", { amount: slow, durationSec: .3, sourceKey: "gravity" });
                continue;
            }
            if (unit.outweighs(tank)) continue;
            const { x: ux, y: uy } = unit.positionData.values, away = Math.hypot(x - ux, y - uy) || 1, nx = (x - ux) / away, ny = (y - uy) / away;
            const strength = linePull(away, unit.velocity.x * nx + unit.velocity.y * ny, pull);
            unit.drag(strength * nx, strength * ny);
        }
    }
}
