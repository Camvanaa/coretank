import { EXPEDITION, pool } from "../../../../../shared/src/catalog/expedition";
import { MobChange, present } from "../../../expedition/allegiance";
import { Mob } from "../../../expedition/Mob";
import { registerEffect } from "./index";

registerEffect("charm", () => ({
    hit({ caster }, target) {
        if (!(target instanceof Mob) || target.isProjectile() || target.isBoss || target.isSuperMob() ||
            !target.hash || target.deletionAnimation || target.healthData.health <= 0 || !present(caster.tank)) return;
        if (target._effects && target._effects.getPendingPoisonDamage() > 0 &&
            pool(target.rewardBody.kind)?.rule.xpMultiplier === EXPEDITION.normal.xpMultiplier) {
            (target.change ?? new MobChange(target)).charm(caster.tank);
        }
    },
}));
