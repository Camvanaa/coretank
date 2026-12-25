import { VisualEventKind } from "../../../../../shared/src";
import { NameFlags } from "../../../Const/Enums";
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
        const draw = this.barrelEntity.draw / 38;
        this.damagePerTick *= 1 + 2 * draw;
        this.baseSpeed = this.baseAccel *= 1 + .5 * draw;
        this.physicsData.values.absorbtionFactor = 0;
    }

    public override tryCustomImpact(other: LivingEntity) {
        if (other.isShield() || isShot(other)) return false;
        if (this.struck.has(other) || this.deletionAnimation) return true;
        this.struck.add(other);
        this.strike(other);
        this.healthData.health = Math.max(0, this.healthData.health - this.healthData.maxHealth / 5);
        if (this.struck.size === 5 || this.healthData.health <= .0001) this.destroy();
        return true;
    }
}

export class Net extends Bullet {
    private distance = 900;
    private opened = false;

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

    public override onSolidWallContact() { this.open(); }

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
        const units = livingInCircle(this.game, x, y, 120, u => !isShot(u) && canHitInArea(this, u) &&
            !wallsBetween(this.game, x, y, u.positionData.x, u.positionData.y));
        const threat = this.getShieldThreatBase() * computeProjectileAttackMultiplier(this);
        for (const unit of units) {
            if (unit.blocksHit(this, { isWeapon: true })) continue;
            if (this.strike(unit, pastShields(unit, this, threat))) {
                unit.applyEffect("slow", { amount: .35, durationSec: 38 / 25, sourceKey: "net" });
            }
        }
        this.game.emitVisualEvent({ kind: VisualEventKind.Net, x, y, radius: 120, color: 0xf3ead2, durationMs: 480 });
        this.destroy();
    }
}
