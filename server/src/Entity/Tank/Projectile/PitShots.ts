import { VisualEventKind } from "../../../../../shared/src";
import { NameFlags } from "../../../Const/Enums";
import type { Entity } from "../../../Native/Entity";
import { NameGroup } from "../../../Native/FieldGroups";
import { wallsBetween } from "../../../Physics/SolidWalls";
import { canHitInArea, isShot, livingInCircle } from "../../../coretank/abilities/area";
import { computeProjectileAttackMultiplier, pastShields } from "../../../coretank/shields/absorption";
import type LivingEntity from "../../Live";
import Bullet from "./Bullet";

export function pitShot(shot: Bullet, kind: string) {
    shot.nameData = new NameGroup(shot);
    shot.nameData.values.name = `pit:${kind}`;
    shot.nameData.values.flags = NameFlags.hiddenName;
}

export class Bolt extends Bullet {
    private readonly struck = new Set<LivingEntity>();

    public constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        pitShot(this, "bolt");
        const { ticks, damage, speed } = this.barrelEntity.definition.bullet.draw!, progress = this.barrelEntity.draw / ticks;
        this.damagePerTick *= 1 + (damage - 1) * progress;
        this.baseSpeed = this.baseAccel *= 1 + (speed - 1) * progress;
        this.physicsData.values.absorbtionFactor = 0;
    }

    public override tryCustomImpact(other: LivingEntity) {
        if (other.isShield() || isShot(other)) return false;
        if (this.struck.has(other) || this.deletionAnimation) return true;
        this.struck.add(other);
        this.strike(other);
        const { pierce } = this.barrelEntity.definition.bullet.draw!;
        this.healthData.health = Math.max(0, this.healthData.health - this.healthData.maxHealth / pierce);
        if (this.struck.size >= pierce || this.healthData.health <= .0001) this.destroy();
        return true;
    }
}

export class Net extends Bullet {
    private distance = this.barrelEntity.definition.bullet.net!.range;
    private opened = false;

    protected override extendFlight(range: number) {
        this.distance += (this.distance + this.velocity.magnitude) * (range - 1);
    }

    public override applyProgramLifetime(addTicks: number, setTicks: number | null): void {
        if (this.baseAccel > 0) {
            if (setTicks !== null) this.distance = Math.max(1, setTicks) * this.baseAccel;
            else if (addTicks !== 0) this.distance = Math.max(this.baseAccel, this.distance + addTicks * this.baseAccel);
        } else if (setTicks !== null) {
            this.lifeLength = Math.max(1, setTicks);
        } else if (addTicks !== 0) {
            this.lifeLength = Math.max(1, addTicks);
        }
    }

    public override applyPhysics() {
        if (this.windSpeed !== 1) {
            const step = this.velocity.magnitude;
            const actual = Math.min(this.distance + step, step * this.windSpeed);
            this.distance += step - actual;
            this.setVelocity(this.movementAngle, actual / this.windSpeed);
        }
        super.applyPhysics();
    }

    public constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        pitShot(this, "bundle");
        this.physicsData.values.size = 20;
        this.lifeLength = Infinity;
        this.baseSpeed = this.baseAccel;
    }

    public override tryCustomImpact(other: LivingEntity) {
        if (other.isShield() || isShot(other)) return false;
        this.open();
        return true;
    }

    public override onSolidWallContact(_team?: Entity | null, nx = 0, ny = 0) {
        if (this.tryProgramBounce(nx, ny)) return;
        this.open();
    }

    public override tick(tick: number) {
        super.tick(tick);
        if (this.deletionAnimation || !this.hash) return;
        if (this.distance <= 0) return this.open();
        const step = Math.min(this.baseAccel, this.distance);
        this.setVelocity(this.movementAngle, step);
        this.distance -= step;
    }

    private open() {
        if (this.opened || this.deletionAnimation || !this.hash) return;
        this.opened = true;
        const { x, y } = this.positionData.values;
        const { radius, slow, slowSec } = this.barrelEntity.definition.bullet.net!;
        const units = livingInCircle(this.game, x, y, radius, u => !isShot(u) && canHitInArea(this, u) &&
            !wallsBetween(this.game, x, y, u.positionData.x, u.positionData.y));
        const threat = this.getShieldThreatBase() * computeProjectileAttackMultiplier(this);
        for (const unit of units) {
            if (unit.blocksHit(this, { isWeapon: true })) continue;
            if (this.strike(unit, pastShields(unit, this, threat))) {
                unit.applyEffect("slow", { amount: slow, durationSec: slowSec, sourceKey: "net" });
            }
        }
        this.game.emitVisualEvent({ kind: VisualEventKind.Net, x, y, radius, color: 0xf3ead2, durationMs: 480 });
        this.destroy();
    }
}
