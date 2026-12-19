import {
    AbilityPassiveStatus,
    VisualEventKind,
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

const OVERPOWER_FLASH_COLOR = 0xffd84d;
const OVERPOWER_FLASH_RADIUS = 115;
const OVERPOWER_FLASH_MS = 360;

/**
 * Crisis (`危机`) CoreKit:
 * - Active · Overpower (`超载`): +45% damage and Shieldbreaker for 4s; 8s cooldown on end.
 * - Passive · Prowl (`潜伏`): enters Stealth after 3s without firing or using skills
 *   (movement and aiming do not reset the timer); firing or using a skill exits Stealth
 *   immediately and restarts the 3s timer; taking damage does not interrupt Stealth.
 */
export const CrisisKit: CoreKit = {
    coreId: "crisis",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const durationSec = def.params.durationSec ?? 4;
        const damageBonus = def.params.damageBonus ?? 0.45;
        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },
            onActivate(ctx) {
                ctx.tank.applyEffect("damage_boost", {
                    durationSec,
                    amount: damageBonus,
                    sourceKey: "crisis_overpower",
                });
                ctx.tank.applyEffect("shieldbreaker", { durationSec });
                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: ctx.tank.positionData.values.x,
                    y: ctx.tank.positionData.values.y,
                    radius: OVERPOWER_FLASH_RADIUS,
                    color: OVERPOWER_FLASH_COLOR,
                    durationMs: OVERPOWER_FLASH_MS,
                });
                return { started: true, durationTicks };
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const stealthDelaySec = def.params.stealthDelaySec ?? 3;
        const stealthDelayTicks = Math.max(1, Math.round(stealthDelaySec * SERVER_TPS));

        let lastBreakTick = 0;
        let isProwling = false;

        return {
            onSetup(view: PassiveControllerView) {
                lastBreakTick = view.tick;
                isProwling = false;
                view.tank.effects.setPermanentStealth(false, view.tick);
                view.setStatus(AbilityPassiveStatus.Cooldown);
                view.setTimer(stealthDelayTicks, stealthDelayTicks);
            },
            onTick(view: PassiveControllerView) {
                const tank = view.tank;
                const latestActionTick = Math.max(tank.lastWeaponFireTick, tank.lastSkillUseTick);

                // Firing or casting a skill immediately exits Prowl stealth and restarts the 3s countdown.
                // Also resync cleanly if permanent stealth was cleared externally (e.g. sandbox_effect clear).
                if (latestActionTick > lastBreakTick || (isProwling && !tank.effects.isStealthPermanent)) {
                    lastBreakTick = Math.max(latestActionTick, view.tick);
                    if (isProwling) {
                        isProwling = false;
                        tank.effects.setPermanentStealth(false, view.tick);
                    }
                    view.setStatus(AbilityPassiveStatus.Cooldown);
                    view.setTimer(stealthDelayTicks, stealthDelayTicks);
                    return;
                }

                if (!isProwling) {
                    const elapsed = view.tick - lastBreakTick;
                    if (elapsed >= stealthDelayTicks) {
                        if (!view.empSuppressed) {
                            isProwling = true;
                            tank.effects.setPermanentStealth(true, view.tick);
                            view.setTimer(0, 0);
                            view.setStatus(AbilityPassiveStatus.Active);
                            view.markTriggered();
                        } else {
                            // Timer finished while EMP'd: wait cleanly until EMP ends
                            view.setTimer(0, 0);
                            view.setStatus(AbilityPassiveStatus.Ready);
                        }
                    }
                }
            },
            onCleanup(tank: TankBody) {
                isProwling = false;
                tank.effects.setPermanentStealth(false, tank.game.tick);
            },
        };
    },
};
