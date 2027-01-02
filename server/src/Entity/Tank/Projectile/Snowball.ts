import type { TankDefinition } from "../../../Const/TankDefinitions";
import type LivingEntity from "../../Live";
import type Barrel from "../Barrel";
import type { BarrelBase } from "../TankBody";
import type { Origin } from "../../../coretank/program/types";
import Bullet from "./Bullet";


/** Grows on its way, in size and in damage, and slows whom it hits. */
export default class Snowball extends Bullet {
    private readonly rules: NonNullable<Barrel["definition"]["bullet"]["growth"]>;
    private fresh: { readonly size: number; readonly damage: number };

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number, origin?: Origin) {
        super(barrel, tank, tankDefinition, shootAngle, origin);
        this.rules = barrel.definition.bullet.growth!;
        this.fresh = { size: this.physicsData.values.size, damage: this.damagePerTick };
        this.reflectsOffMirror = true;
    }

    protected override weaken(share: number) {
        super.weaken(share);
        this.fresh = { ...this.fresh, damage: this.fresh.damage * share };
    }

    protected override inherit(from: this) {
        super.inherit(from);
        this.fresh = from.fresh;
    }

    public override absorbDamage(threat: number) {
        const previous = this.damagePerTick;
        super.absorbDamage(threat);
        const growth = previous && this.fresh.damage ? previous / this.fresh.damage : 1;
        this.fresh = { ...this.fresh, damage: this.fresh.damage + (this.damagePerTick - previous) / growth };
    }

    public override tick(tick: number) {
        super.tick(tick);
        if (this.deletionAnimation || this.hash === 0) return;
        const flown = Math.min(1, (tick - this.spawnTick) / this.lifeLength);
        this.physicsData.size = this.fresh.size * (1 + (this.rules.size - 1) * flown);
        this.damagePerTick = this.fresh.damage * (1 + (this.rules.damage - 1) * flown);
    }

    public override onCollisionHit(victim: LivingEntity, dealt: number, postAttack: number) {
        super.onCollisionHit(victim, dealt, postAttack);
        if (!victim.isTankLikeTarget() || victim.healthData.values.health <= 0.0001) return;
        victim.applyEffect("slow", { amount: this.rules.slow, durationSec: this.rules.slowSec, sourceKey: "snow" });
    }
}
