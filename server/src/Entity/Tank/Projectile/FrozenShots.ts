import { SERVER_TPS, torpedoRamp, VisualEventKind } from "../../../../../shared/src";
import type { Entity } from "../../../Native/Entity";
import { solidContact } from "../../../Physics/SolidWalls";
import { isShot, livingInCircle } from "../../../coretank/abilities/area";
import type LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type Bullet from "./Bullet";
import { Ranged } from "./StormShots";

export abstract class FrozenShot extends Ranged {
    protected burst(radius: number, share = 1, direct?: LivingEntity) {
        if (this.owner.isPhased()) return;
        const { x, y } = this.positionData.values;
        for (const unit of livingInCircle(this.game, x, y, radius, u => u !== direct && this.target(u))) this.hit(unit, share, "explosion");
        this.game.emitVisualEvent({ kind: VisualEventKind.FrozenBurst, x, y, radius, color: 0x96edff, durationMs: 280 });
    }
}

export class Torpedo extends FrozenShot {
    private readonly rules = this.barrelEntity.definition.bullet.torpedo!;
    private readonly cruise = this.baseAccel;
    private ignition = Infinity;
    private power = 1;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.setThrust(0);
        this.baseSpeed = this.baseAccel;
    }

    private setThrust(ramp: number) {
        const { start, speed, power } = this.rules;
        const next = start + (power - start) * ramp, factor = next / this.power;
        this.baseAccel = this.cruise * (start + (speed - start) * ramp);
        this.damagePerTick *= factor;
        // Keep the fraction spent against shots and shields, including before ignition.
        this.healthData.maxHealth *= factor;
        this.healthData.health *= factor;
        this.power = next;
    }

    protected override step(distance: number) {
        super.step(distance);
        const left = this.rules.ignitionSec * SERVER_TPS - (this.game.tick - this.spawnTick - 1);
        if (left >= 1) return;
        if (this.ignition === Infinity) this.ignition = this.flown + distance * Math.max(0, left);
        this.setThrust(torpedoRamp(this.rules, this.flown + distance, this.ignition));
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (!this.target(unit) || this.owner.isPhased()) return true;
        this.hit(unit, 1);
        this.detonate(unit);
        return true;
    }

    protected override end() { this.detonate(); }
    public override detonateInPlace() { this.detonate(); }

    private detonate(direct?: LivingEntity) {
        if (!this.hash || this.deletionAnimation || this.healthData.health <= 0) return;
        this.burst(this.rules.radius, this.rules.splash, direct);
        this.destroy();
    }
}

export class SunderRound extends FrozenShot {
    public override get plateDamageFactor() { return this.barrelEntity.definition.bullet.breaker!.shield; }

    public override onCollisionHit(victim: LivingEntity, dealt: number, postAttack: number) {
        super.onCollisionHit(victim, dealt, postAttack);
        if (victim.isTankLikeTarget() && victim.healthData.health > 0 && !victim.deletionAnimation) {
            const { dp, tankDp, hardness } = this.barrelEntity.definition.bullet.breaker!;
            victim.applyEffect("cracked", { crack: { dp, tankDp, hardness } });
        }
    }
}

export class IceDisc extends FrozenShot {
    private readonly rules = this.barrelEntity.definition.bullet.disc!;
    private readonly next = new WeakMap<ObjectEntity, number>();
    private readonly cruise = this.baseAccel;
    private nx = 0;
    private ny = 0;
    private touched = false;
    private fromX = 0;
    private fromY = 0;
    private rangeBeforeStep = 0;
    private stalls = 0;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.hasCustomCollision = true;
    }

    public override shouldCollideWith(other: ObjectEntity) { return this.game.tick >= (this.next.get(other) ?? 0); }

    public override tryCustomImpact(other: LivingEntity) {
        if (!this.shouldCollideWith(other)) return true;
        this.next.set(other, this.game.tick + Math.ceil(this.rules.intervalSec * SERVER_TPS));
        return false;
    }

    public override applyPhysics() {
        this.fromX = this.positionData.x;
        this.fromY = this.positionData.y;
        this.rangeBeforeStep = this.remaining;
        this.touched = false;
        super.applyPhysics();
    }

    // SolidWalls supplies the swept WallOutline contact, including radial normals at endpoints.
    public override onSolidWallContact(_team?: Entity | null, nx = 0, ny = 0) {
        if (this.tryProgramBounce(nx, ny)) return;
        const c = Math.cos(this.movementAngle), s = Math.sin(this.movementAngle);
        this.touched = true;
        if (c * nx + s * ny >= -1e-7) return;
        let sign = Math.sign(s * nx - c * ny) || 1;
        // At an inside corner the nearer tangent can lead straight back into the previous face.
        if (sign * (nx * this.ny - ny * this.nx) < -1e-7) sign = -sign;
        this.deflect(Math.atan2(nx * sign, -ny * sign) - this.movementAngle);
        this.nx = nx;
        this.ny = ny;
    }

    public override tick(tick: number) {
        if (this.touched && !this.deletionAnimation && tick > this.spawnTick) {
            const { x, y } = this.positionData.values, r = this.physicsData.size;
            const distance = Math.hypot(x - this.fromX, y - this.fromY);
            const contact = this.game.arena.walls?.contact(x, y, r) ?? solidContact(this.game, x, y, r);
            if (contact && contact.depth > 1e-5 || (distance < .001 && ++this.stalls >= 2)) return this.destroy(false);
            if (distance >= .001) this.stalls = 0;
            this.remaining = Math.max(0, this.rangeBeforeStep - distance);
            this.baseAccel = this.cruise * (contact ? 1 + this.rules.boost : 1);
            if (contact) { this.nx = contact.nx; this.ny = contact.ny; }
            else this.nx = this.ny = 0;
        } else {
            this.baseAccel = this.cruise;
            this.nx = this.ny = this.stalls = 0;
        }
        super.tick(tick);
    }
}
