import { expedition, pvp } from "../../../shared/src/catalog/multipliers";
import { tankRamDamage } from "../../../shared/src/loadout/stats";
import { EntityTags, Stat } from "../Const/Enums";
import type LivingEntity from "../Entity/Live";
import type { DamageKind } from "../Entity/Live";
import type TankBody from "../Entity/Tank/TankBody";

/** Convert a raw hit once, before mitigation, penetration and remaining-HP caps. */
export function playerDamage(source: LivingEntity, target: LivingEntity, kind: DamageKind): number {
    const hull = (unit: LivingEntity): unit is TankBody => !!(unit.entityTags & EntityTags.isTank);
    const health = (unit: LivingEntity) => {
        const scale = unit.combatScale;
        if (scale && "weapon" in scale) return expedition.penetration[scale.weapon] / pvp.penetration[scale.weapon];
        if (scale && "plate" in scale) return expedition.plate[scale.plate] / pvp.plate[scale.plate];
        if (scale) return scale.health;
        if (hull(unit)) return unit.hullScale;
        // Core shields track their owner's level, even while recharging.
        const owner = unit.relationsData.values.owner as TankBody | null;
        return owner?.skillHealth ?? 1;
    };
    const attack = (unit: LivingEntity, opponent: LivingEntity) => {
        const scale = unit.combatScale;
        if (scale && "weapon" in scale) return pvp.damage[scale.weapon] / expedition.damage[scale.weapon];
        if (scale && "skill" in scale && scale.skill !== undefined) {
            // A fixed-impact rocket's interception damage is a constant, independent of its payload.
            if (scale.fixed && (unit !== source || kind === "contact")) return 1;
            return pvp.skillDamage[scale.skill] / expedition.skillDamage[scale.skill];
        }
        if (!hull(unit)) return 1;
        if (unit === source && kind === "skill") return pvp.skillDamage[unit.skillRarity] / expedition.skillDamage[unit.skillRarity];
        const actual = unit.getCollisionDamageAgainst(opponent);
        if (actual <= 0) return 1;
        const level = unit.cameraEntity.cameraData.values.level;
        const ramming = unit.cameraEntity.cameraData.statLevels[Stat.BodyDamage];
        const pvpDamage = unit.loadout
            ? tankRamDamage(level, ramming, unit.loadout.weapons, pvp).total
            : (ramming + 5) * pvp.body(level) + (unit.definition.bodyDamage ?? 0);
        return pvpDamage / actual;
    };
    const hp = health(target);
    if (kind === "reflect") return hp / health(source);
    let factor = attack(source, target) * hp;
    // Total shot damage includes remaining penetration; a fixed-impact skill only consumes its payload.
    if (kind === "shield" || kind === "strike") {
        const scale = source.combatScale;
        if (!scale || !("fixed" in scale) || !scale.fixed) factor /= health(source);
        if (kind === "strike") {
            const wear = target.getCollisionDamageAgainst(source);
            factor *= Math.max(5, wear) / Math.max(5, wear * attack(target, source));
        }
    }
    return factor;
}
