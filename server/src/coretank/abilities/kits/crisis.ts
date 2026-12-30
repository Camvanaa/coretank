import {
    AbilityPassiveStatus,
    VisualEventKind,
    temperPassiveScale,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import type TankBody from "../../../Entity/Tank/TankBody";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const OVERPOWER_SOURCE_KEY = "crisis_overpower";
const PROWL_AMBUSH_SOURCE_KEY = "crisis_prowl_ambush";
const OVERPOWER_FLASH_COLOR = 0xffd84d;
const OVERPOWER_FLASH_RADIUS = 115;
const OVERPOWER_FLASH_MS = 360;

/**
 * Crisis (`危机`) CoreKit:
 * - Active · Overpower (`超载`): +70% damage and Shieldbreaker for 6s; 7s cooldown on end.
 * - Passive · Prowl (`潜伏`): enters Stealth after 2s without firing or using skills
 *   (movement and aiming do not reset the timer), gaining +20% movement speed while stealth
 *   is actually active. Firing out of active stealth breaks stealth immediately and grants
 *   +35% Ambush damage for 2.5s (4s internal cooldown; stacks additively with Overpower and
 *   other damage boosts with no total cap). Using an active skill also breaks stealth without
 *   granting Ambush. Taking damage does not interrupt Prowl.
 */
export const CrisisKit: CoreKit = {
    coreId: "crisis",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const durationSec = def.params.durationSec ?? 6;
        const baseDamageBonus = def.params.damageBonus ?? 0.7;
        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));

        let active = false;
        let activeEndsAt = 0;
        let extendedTicksThisCast = 0;
        let activeCtxRef: { setActiveTimer(rem: number, tot?: number): void } | null = null;

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },
            onSetup(owner) {
                active = false;
                activeEndsAt = 0;
                extendedTicksThisCast = 0;
                owner.activeKitHooks = {
                    recoilScale: () => (active && owner.coreTemper >= 4 ? 1 - owner.temperVal(0, 0.4, 4) : 1),
                    bulletSpeedScale: () => (active && owner.coreTemper >= 4 ? 1 + owner.temperVal(0, 0.2, 4) : 1),
                    armorIgnoreAgainst: (target, isWeapon) => {
                        if (!active || !isWeapon || owner.coreTemper < 6) return 0;
                        if (target.getForcefieldReduction() > 0 || target.shieldProvider) return 0;
                        return owner.temperVal(0, 0.25, 6);
                    },
                    onKillOrBodyCount: (tick) => {
                        if (!active || owner.coreTemper < 4 || tick >= activeEndsAt) return;
                        const maxExt = Math.round(owner.temperVal(0, 2.4, 4) * SERVER_TPS);
                        const step = Math.round(owner.temperVal(0, 0.8, 4) * SERVER_TPS);
                        const grant = Math.max(0, Math.min(step, maxExt - extendedTicksThisCast));
                        if (grant <= 0) return;
                        extendedTicksThisCast += grant;
                        activeEndsAt += grant;
                        const remTicks = Math.max(1, activeEndsAt - tick);
                        const remSec = remTicks / SERVER_TPS;
                        owner.applyEffect("damage_boost", {
                            durationSec: remSec,
                            amount: owner.temperVal(baseDamageBonus, 0.9, 6),
                            sourceKey: OVERPOWER_SOURCE_KEY,
                        });
                        owner.applyEffect("shieldbreaker", { durationSec: remSec });
                        activeCtxRef?.setActiveTimer(remTicks, durationTicks + extendedTicksThisCast);
                    },
                };
            },
            onActivate(ctx) {
                const self = ctx.tank;
                active = true;
                extendedTicksThisCast = 0;
                activeEndsAt = ctx.tick + durationTicks;
                activeCtxRef = ctx;

                const damageBonus = self.temperVal(baseDamageBonus, 0.9, 6);
                self.applyEffect("damage_boost", {
                    durationSec,
                    amount: damageBonus,
                    sourceKey: OVERPOWER_SOURCE_KEY,
                });
                self.applyEffect("shieldbreaker", { durationSec });
                if (self.coreTemper >= 2) {
                    const ambushSec = self.temperVal(2.5, 3.5, 1);
                    const ambushBonus = 0.35 * temperPassiveScale(self.coreTemper, self.isPvpMode());
                    self.applyEffect("damage_boost", {
                        durationSec: ambushSec,
                        amount: ambushBonus,
                        sourceKey: PROWL_AMBUSH_SOURCE_KEY,
                    });
                }
                if (self.coreTemper >= 4) {
                    self.calculateStatData();
                }
                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: self.positionData.values.x,
                    y: self.positionData.values.y,
                    radius: OVERPOWER_FLASH_RADIUS,
                    color: OVERPOWER_FLASH_COLOR,
                    durationMs: OVERPOWER_FLASH_MS,
                });
                return { started: true, durationTicks };
            },
            onActiveEnd(ctx, reason) {
                active = false;
                activeCtxRef = null;
                if (ctx.tank.coreTemper >= 4) {
                    ctx.tank.calculateStatData();
                }
                if (reason === "death") {
                    ctx.tank.effects.removeDamageBoostBySourceKey(OVERPOWER_SOURCE_KEY, ctx.tick);
                }
            },
            onCleanup(tank: TankBody) {
                active = false;
                activeCtxRef = null;
                tank.effects.removeDamageBoostBySourceKey(OVERPOWER_SOURCE_KEY, tank.game.tick);
                tank.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler {
        const p = def.params;
        const stealthDelaySec = p.stealthDelaySec ?? 2;
        const stealthDelayTicks = Math.max(1, Math.round(stealthDelaySec * SERVER_TPS));
        const prowlSpeedBonus = p.prowlSpeedBonus ?? 0.2;
        const ambushDamageBonus = p.ambushDamageBonus ?? 0.35;
        const baseAmbushDur = p.ambushDurationSec ?? 2.5;
        const baseAmbushCd = p.ambushCooldownSec ?? 4;
        const ambushDurationSec = tank && tank.coreTemper >= 1 ? tank.temperVal(baseAmbushDur, 3.5, 1) : baseAmbushDur;
        const ambushCooldownSec = tank && tank.coreTemper >= 1 ? tank.temperVal(baseAmbushCd, 3, 1) : baseAmbushCd;
        const ambushCooldownTicks = Math.max(1, Math.round(ambushCooldownSec * SERVER_TPS));

        let lastBreakTick = 0;
        let isProwling = false;
        let ambushReadyTick = 0;

        const exitProwl = (tank: TankBody, nowTick: number) => {
            isProwling = false;
            tank.effects.setPermanentStealth(false, nowTick);
            tank.effects.setPermanentSpeedBonus(0, nowTick);
        };

        return {
            onSetup(view: PassiveControllerView) {
                lastBreakTick = view.tick;
                ambushReadyTick = 0;
                exitProwl(view.tank, view.tick);
                view.setStatus(AbilityPassiveStatus.Cooldown);
                view.setTimer(stealthDelayTicks, stealthDelayTicks);
            },
            onWeaponFired(view: PassiveControllerView) {
                const tank = view.tank;
                const wasTrulyStealthed = isProwling && tank.effects.isStealthPermanent;
                lastBreakTick = Math.max(lastBreakTick, view.tick);

                if (isProwling || tank.effects.isStealthPermanent || tank.effects.bonusPermanentSpeed > 0) {
                    exitProwl(tank, view.tick);
                }
                view.setStatus(AbilityPassiveStatus.Cooldown);
                view.setTimer(stealthDelayTicks, stealthDelayTicks);

                if (
                    wasTrulyStealthed &&
                    !view.empSuppressed &&
                    ambushDamageBonus > 0 &&
                    ambushDurationSec > 0 &&
                    (view.noCooldown || view.tick >= ambushReadyTick)
                ) {
                    ambushReadyTick = view.tick + ambushCooldownTicks;
                    tank.applyEffect("damage_boost", {
                        durationSec: ambushDurationSec,
                        amount: ambushDamageBonus,
                        sourceKey: PROWL_AMBUSH_SOURCE_KEY,
                    });
                    view.markTriggered();
                }
            },
            onTick(view: PassiveControllerView) {
                const tank = view.tank;
                const latestActionTick = Math.max(tank.lastWeaponFireTick, tank.lastSkillUseTick);

                // Firing or casting a skill immediately exits Prowl stealth & speed and restarts the countdown.
                // Also resync cleanly if permanent stealth was cleared externally (e.g. sandbox_effect clear).
                if (latestActionTick > lastBreakTick || (isProwling && !tank.effects.isStealthPermanent)) {
                    lastBreakTick = Math.max(latestActionTick, view.tick);
                    if (isProwling || tank.effects.isStealthPermanent || tank.effects.bonusPermanentSpeed > 0) {
                        exitProwl(tank, view.tick);
                    }
                    view.setStatus(AbilityPassiveStatus.Cooldown);
                    view.setTimer(stealthDelayTicks, stealthDelayTicks);
                    return;
                }

                if (!isProwling) {
                    if (tank.effects.bonusPermanentSpeed > 0) {
                        tank.effects.setPermanentSpeedBonus(0, view.tick);
                    }
                    const elapsed = view.tick - lastBreakTick;
                    if (elapsed >= stealthDelayTicks) {
                        if (!view.empSuppressed) {
                            isProwling = true;
                            tank.effects.setPermanentStealth(true, view.tick);
                            if (prowlSpeedBonus > 0) {
                                tank.effects.setPermanentSpeedBonus(prowlSpeedBonus, view.tick);
                            }
                            view.setTimer(0, 0);
                            view.setStatus(AbilityPassiveStatus.Active);
                            view.markTriggered();
                        } else {
                            // Timer finished while EMP'd: wait cleanly until EMP ends (no speed bonus yet)
                            view.setTimer(0, 0);
                            view.setStatus(AbilityPassiveStatus.Ready);
                        }
                    }
                } else if (prowlSpeedBonus > 0 && Math.abs(tank.effects.bonusPermanentSpeed - prowlSpeedBonus) > 1e-6) {
                    // Resync if permanent speed was cleared independently while permanent stealth stayed on
                    tank.effects.setPermanentSpeedBonus(prowlSpeedBonus, view.tick);
                }
            },
            onResetCooldown() {
                ambushReadyTick = 0;
            },
            onCleanup(tank: TankBody) {
                const nowTick = tank.game.tick;
                exitProwl(tank, nowTick);
                tank.effects.removeDamageBoostBySourceKey(PROWL_AMBUSH_SOURCE_KEY, nowTick);
            },
        };
    },
};
