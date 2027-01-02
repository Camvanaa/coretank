import { expedition, SERVER_TPS } from "../../../../../shared/src";
import type LivingEntity from "../../../Entity/Live";
import { isPveCombatTarget } from "../../elementCombat";
import { computeProjectileAttackMultiplier } from "../../shields/absorption";
import { fixedBody, ProgramField, registerField } from "./fields";
import { specialPoints } from "./launch";

class Cloud extends ProgramField {
    public override applyProgramLifetime() {} // Weather always has a fixed duration.

    protected step(age: number) {
        if (age % SERVER_TPS === 0) {
            for (const unit of this.enemies()) {
                const before = unit.healthData.health;
                let applied = false;
                switch (this.kind) {
                    case "rain":
                    case "storm":
                        applied = this.attachElement(unit, "water");
                        break;
                    case "oil":
                        if (!fixedBody(unit)) applied = unit.applyEffect("slow", {
                            amount: .2, durationSec: 1, sourceKey: `oil-cloud:${this.id}:${this.hash}`,
                        }).applied;
                        applied = unit.applyEffect("cracked").applied || applied;
                        break;
                    case "poison":
                        applied = this.poison(unit);
                        break;
                    case "acid":
                        this.caster.hurt(unit, specialPoints(this.group, 2), null, this.rarity, "indirect", this.positionData.values, this.program ?? undefined);
                        // Damage has already told the program.
                        if (unit.applyEffect("cracked").applied && unit.healthData.health === before) this.program?.onHit(unit, 0);
                        continue;
                }
                const damage = before - unit.healthData.health;
                if (applied || damage > 0) this.program?.onHit(unit, damage);
            }
        }
        if (this.kind === "storm" && age % 60 === 0) this.lightning(this.positionData.values);
    }

    private poison(unit: LivingEntity) {
        // Use the same pre-defence Cannon hit as a direct strike, paid entirely as poison.
        const raw = this.game.arena.multipliers === expedition && isPveCombatTarget(unit)
            ? this.getCollisionDamageAgainst(unit) * this.damageFactor(unit) * unit.damageReduction
            : this.strikeDamage(unit, 1, this.healthData.maxHealth);
        return unit.applyEffect("poison", {
            amount: raw * computeProjectileAttackMultiplier(this), sourceActor: this.toCombatActorRef(),
            isWeapon: true, weaponIndex: this.weaponIndex,
        }).applied;
    }
}

registerField("rain-cloud", "rain", Cloud, 300, 600);
registerField("oil-cloud", "oil", Cloud, 300, 600);
registerField("poison-cloud", "poison", Cloud, 300, 600);
registerField("acid-cloud", "acid", Cloud, 300, 400);
registerField("thundercloud", "storm", Cloud, 300, 600);
