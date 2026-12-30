import {
    AbilityPassiveStatus,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { Entity } from "../../../Native/Entity";
import type TankBody from "../../../Entity/Tank/TankBody";
import { healTank } from "../../heal";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const BEHEMOTH_SIEGE_DP_KEY = "behemoth_siege_dp";
const BEHEMOTH_SIEGE_ENTRY_DP_KEY = "behemoth_siege_entry_dp";
const BEHEMOTH_SIEGE_DMG_KEY = "behemoth_siege_dmg";
const BEHEMOTH_COLOR = 0xffd84d;
const BEHEMOTH_RELEASE_COLOR = 0x8ea4bd;

/** Shared per-tank Siege stance flag so passive Brake & Calibration know whether Siege is active. */
const siegeActiveMap = new WeakMap<TankBody, boolean>();

export const BehemothKit: CoreKit = {
    coreId: "behemoth",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const p = def.params;
        const baseMovePenalty = p.movePenalty ?? 0.6;
        const siegeDp = p.siegeDefensePoints ?? 55;
        const damageBonus = p.damageBonus ?? 0.32;
        const bulletSpeedBonus = p.bulletSpeedBonus ?? 0.22;
        const baseHardnessIgnore = p.hardnessIgnore ?? 0.25;

        let toggled = false;

        const applySiegeState = (tank: TankBody, next: boolean, nowTick: number) => {
            toggled = next;
            siegeActiveMap.set(tank, next);
            if (next) {
                tank.physicsData.absorbtionFactor = 0;
                tank.applyEffect("defense", {
                    durationSec: 3600,
                    amount: siegeDp,
                    sourceKey: BEHEMOTH_SIEGE_DP_KEY,
                });
                tank.applyEffect("damage_boost", {
                    durationSec: 3600,
                    amount: damageBonus,
                    sourceKey: BEHEMOTH_SIEGE_DMG_KEY,
                });
                if (tank.coreTemper >= 1) {
                    const entryDp = Math.round(tank.temperVal(0, 80, 1));
                    if (entryDp > 0) {
                        tank.applyEffect("defense", {
                            durationSec: 2.5,
                            amount: entryDp,
                            sourceKey: BEHEMOTH_SIEGE_ENTRY_DP_KEY,
                        });
                    }
                }
            } else {
                tank.physicsData.absorbtionFactor = tank.isInvulnerable ? 0 : tank.definition.absorbtionFactor;
                tank.effects.removeDefenseBySourceKey(BEHEMOTH_SIEGE_DP_KEY, nowTick);
                tank.effects.removeDefenseBySourceKey(BEHEMOTH_SIEGE_ENTRY_DP_KEY, nowTick);
                tank.effects.removeDamageBoostBySourceKey(BEHEMOTH_SIEGE_DMG_KEY, nowTick);
            }
            tank.calculateStatData();
        };

        return {
            config: {
                trigger: "toggle",
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onSetup(owner) {
                toggled = false;
                siegeActiveMap.set(owner, false);
                owner.activeKitHooks = {
                    recoilScale: () => (toggled ? 0 : 1),
                    bulletSpeedScale: () => (toggled ? 1 + bulletSpeedBonus : 1),
                    moveSpeedDelta: () => {
                        if (toggled) {
                            return -owner.temperVal(baseMovePenalty, 0.25, 6);
                        }
                        return owner.coreTemper >= 4 ? owner.temperVal(0, 0.1, 4) : 0;
                    },
                    reloadBonus: () => {
                        if (!toggled || owner.coreTemper < 6) return 0;
                        return owner.temperVal(0, 0.18, 6);
                    },
                    hardnessIgnoreAgainst: (_target, isWeapon) => {
                        if (!toggled || !isWeapon) return 0;
                        return owner.temperVal(baseHardnessIgnore, 0.5, 2);
                    },
                    armorIgnoreAgainst: (_target, isWeapon) => {
                        if (!toggled || !isWeapon || owner.coreTemper < 2) return 0;
                        return owner.temperVal(0, 0.2, 2);
                    },
                };
            },

            onToggle(ctx, nextToggled) {
                const self = ctx.tank;
                applySiegeState(self, nextToggled, ctx.tick);
                ctx.emitVisual({
                    kind: VisualEventKind.SiegeStance,
                    x: self.positionData.values.x,
                    y: self.positionData.values.y,
                    radius: Math.max(nextToggled ? 145 : 112, self.physicsData.values.size * (nextToggled ? 2.55 : 2.0)),
                    color: nextToggled ? BEHEMOTH_COLOR : BEHEMOTH_RELEASE_COLOR,
                    durationMs: 420,
                });
                return true;
            },

            onCleanup(owner) {
                if (Entity.exists(owner)) {
                    applySiegeState(owner, false, owner.game.tick);
                }
                toggled = false;
                siegeActiveMap.delete(owner);
                owner.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const p = def.params;
        const mobileRecoilReduction = Math.max(0, Math.min(0.95, p.mobileRecoilReduction ?? 0.6));
        const hitsToMax = Math.max(1, Math.round(p.hitsToMax ?? 6));
        const maxStackBonus = p.maxStackBonus ?? 0.12;
        const stackDurationTicks = Math.round(4 * SERVER_TPS);

        let stacks = 0;
        let expiresTick = 0;

        const syncHud = (view: PassiveControllerView) => {
            view.setCharges(stacks, hitsToMax);
            if (stacks > 0 && view.tick < expiresTick) {
                view.setStatus(AbilityPassiveStatus.Active);
                view.setTimer(expiresTick - view.tick, stackDurationTicks);
            } else {
                view.setStatus(AbilityPassiveStatus.Ready);
                view.setTimer(0, 0);
            }
        };

        return {
            onSetup(view) {
                stacks = 0;
                expiresTick = 0;
                const owner = view.tank;
                const calibShare = (tick: number) =>
                    stacks > 0 && tick < expiresTick ? (stacks / hitsToMax) * maxStackBonus : 0;
                owner.passiveKitHooks = {
                    recoilScale: () => (siegeActiveMap.get(owner) ? 1 : Math.max(0, 1 - mobileRecoilReduction)),
                    damageBonusAgainst: (_target, _source, tick) => calibShare(tick),
                    armorIgnoreAgainst: (_target, isWeapon, tick) => (isWeapon ? calibShare(tick) : 0),
                    hardnessIgnoreAgainst: (_target, isWeapon, tick) => (isWeapon ? calibShare(tick) : 0),
                };
                syncHud(view);
            },

            onTick(view) {
                const owner = view.tank;
                const inSiege = Boolean(siegeActiveMap.get(owner));
                if (stacks > 0 && view.tick >= expiresTick) {
                    stacks = 0;
                    expiresTick = 0;
                }
                if (inSiege) {
                    if (view.tick % 12 === 0 && !owner.isPhased() && owner.styleData.values.opacity > 0.1) {
                        owner.game.emitVisualEvent?.({
                            kind: VisualEventKind.SiegeStance,
                            x: owner.positionData.values.x,
                            y: owner.positionData.values.y,
                            radius: Math.max(76, owner.physicsData.values.size * 1.65),
                            color: BEHEMOTH_COLOR,
                            durationMs: 560,
                        });
                    }
                    if (!view.empSuppressed && owner.coreTemper >= 4) {
                        const rate = owner.temperVal(0, 0.015, 4);
                        if (rate > 0) {
                            healTank(owner, (owner.healthData.values.maxHealth * rate) / SERVER_TPS);
                        }
                    }
                }
                syncHud(view);
            },

            onDealDamage(view, event) {
                if (!event.isWeapon || event.isPoison || event.amount <= 0) return;
                if (!siegeActiveMap.get(view.tank)) return;
                if (event.victim.isShield() || event.victim.isProjectile()) return;
                stacks = Math.min(hitsToMax, (view.tick < expiresTick ? stacks : 0) + 1);
                expiresTick = view.tick + stackDurationTicks;
                view.markTriggered();
                syncHud(view);
            },

            onCleanup(owner) {
                stacks = 0;
                expiresTick = 0;
                owner.passiveKitHooks = null;
            },
        };
    },
};
