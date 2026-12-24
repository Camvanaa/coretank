import type { TankDefinition } from "../../../Const/TankDefinitions";
import { Color } from "../../../Const/Enums";
import type LivingEntity from "../../Live";
import type Barrel from "../Barrel";
import type { BarrelBase } from "../TankBody";
import Bullet from "./Bullet";

const SNOW = 34 as Color;

/** Grows on its way, in size and in damage, and slows whom it hits. */
export default class Snowball extends Bullet {
    private readonly rules: NonNullable<Barrel["definition"]["bullet"]["growth"]>;
    private fresh: { readonly size: number; readonly damage: number };

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number) {
        super(barrel, tank, tankDefinition, shootAngle);
        this.rules = barrel.definition.bullet.growth!;
        this.fresh = { size: this.physicsData.values.size, damage: this.damagePerTick };
        this.styleData.values.color = SNOW;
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
