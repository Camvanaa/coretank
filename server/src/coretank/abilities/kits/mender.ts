import {
    AbilityPassiveStatus,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { Entity } from "../../../Native/Entity";
import TankBody from "../../../Entity/Tank/TankBody";
import type { ReviveProvider } from "../../damage";
import { isEntityInCircleArea } from "../area";
import type {
    ActiveAbilityContext,
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const MENDER_PULSE_COLOR = 0x3ee68a;
const MENDER_PULSE_VISUAL_MS = 650;
const MENDER_REVIVE_VISUAL_COLOR = 0x55ffd0;
const MENDER_REVIVE_VISUAL_RADIUS = 220;
const MENDER_REVIVE_VISUAL_MS = 500;

function healTankByRatio(target: TankBody, ratio: number): number {
    if (target.deletionAnimation || target.healthData.values.health <= 0.0001) return 0;
    const maxHp = target.healthData.values.maxHealth;
    if (maxHp <= 0 || ratio <= 0) return 0;
    const regenMul = target.effects.summary.regenMul;
    const amount = maxHp * ratio * regenMul;
    if (amount <= 0) return 0;
    const before = target.healthData.values.health;
    const after = Math.min(maxHp, before + amount);
    target.healthData.health = after;
    return after - before;
}

/**
 * Mender (`修理工`) CoreKit:
 * - Active · Support (`支援`): 7 pulses over 8s (every 1.15s) healing self & allies within 650 units
 *   for 5% max HP per pulse (35% total), while granting self +100 DP and +20% speed; 15s cooldown on end.
 * - Passive · Revive (`复苏`): once per life, prevents lethal damage (unless executed or EMP'd),
 *   restoring 40% max HP and granting 1.5s flashing invulnerability.
 */
export const MenderKit: CoreKit = {
    coreId: "mender",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const durationSec = def.params.durationSec ?? 8;
        const pulseIntervalSec = def.params.pulseIntervalSec ?? 1.15;
        const pulseCount = Math.max(1, Math.round(def.params.pulseCount ?? 7));
        const pulseRadius = def.params.pulseRadius ?? 650;
        const healRatioPerPulse = def.params.healRatioPerPulse ?? 0.05;
        const defensePoints = def.params.defensePoints ?? 100;
        const speedBonus = def.params.speedBonus ?? 0.2;

        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));
        // Precompute exact pulse schedule within [0, durationTicks): pulse 0 at elapsed=0, pulses 1..N-1 at round(k * interval * tps)
        const pulseOffsets: number[] = [];
        for (let k = 0; k < pulseCount; k++) {
            pulseOffsets.push(Math.round(k * pulseIntervalSec * SERVER_TPS));
        }

        let nextPulseIndex = 0;

        const emitPulse = (ctx: ActiveAbilityContext) => {
            const self = ctx.tank;
            const selfX = self.positionData.values.x;
            const selfY = self.positionData.values.y;
            const selfTeam = self.relationsData.values.team;

            // Always heal self
            healTankByRatio(self, healRatioPerPulse);

            // Heal living allied TankBodies touching pulseRadius (centerDist <= 650 + allyRadius)
            if (selfTeam !== null) {
                const game = self.game;
                for (let id = 0; id <= game.entities.lastId; ++id) {
                    const ent = game.entities.inner[id];
                    if (!Entity.exists(ent) || ent === self || !TankBody.isTank(ent)) continue;
                    if (ent.isChild || ent.deletionAnimation) continue;
                    if (ent.relationsData.values.team !== selfTeam) continue;
                    if (!isEntityInCircleArea(selfX, selfY, pulseRadius, ent)) continue;
                    healTankByRatio(ent, healRatioPerPulse);
                }
            }

            ctx.emitVisual({
                kind: VisualEventKind.HealPulse,
                x: selfX,
                y: selfY,
                radius: pulseRadius,
                color: MENDER_PULSE_COLOR,
                durationMs: MENDER_PULSE_VISUAL_MS,
            });
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },
            onActivate(ctx) {
                nextPulseIndex = 0;
                ctx.tank.applyEffect("defense", { durationSec, amount: defensePoints });
                ctx.tank.applyEffect("speed", { durationSec, amount: speedBonus });
                // Fire Pulse #1 immediately on activation (elapsed = 0)
                if (pulseOffsets.length > 0 && pulseOffsets[0] === 0) {
                    emitPulse(ctx);
                    nextPulseIndex = 1;
                }
                return { started: true, durationTicks };
            },
            onActiveTick(ctx, elapsedTicks) {
                while (nextPulseIndex < pulseOffsets.length && elapsedTicks >= pulseOffsets[nextPulseIndex]) {
                    emitPulse(ctx);
                    nextPulseIndex++;
                }
            },
            onActiveEnd() {
                nextPulseIndex = pulseOffsets.length;
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const maxUses = Math.max(1, Math.round(def.params.usesPerLife ?? 1));
        const reviveHealthRatio = def.params.reviveHealthRatio ?? 0.4;
        const invulnSec = def.params.invulnerabilitySec ?? 1.5;
        const invulnTicks = Math.max(1, Math.round(invulnSec * SERVER_TPS));

        let usesRemaining = maxUses;
        let invulnEndsTick = 0;
        let provider: ReviveProvider | null = null;

        return {
            onSetup(view: PassiveControllerView) {
                usesRemaining = maxUses;
                invulnEndsTick = 0;
                view.setStatus(AbilityPassiveStatus.Ready);
                view.setTimer(0, 0);

                const tank = view.tank;
                provider = {
                    tryPreventDeath(target, _lethalDamage, isExecute, nowTick) {
                        if (target !== tank) return false;
                        // Execute bypasses Revive; EMP blocks conditional passive trigger; once per life
                        if (isExecute || usesRemaining <= 0) return false;
                        if (!tank.effects.summary.canTriggerPassives) return false;

                        usesRemaining -= 1;
                        const maxHp = tank.healthData.values.maxHealth;
                        tank.healthData.health = Math.max(1, maxHp * reviveHealthRatio);
                        tank.grantTempInvulnerability(invulnTicks);
                        invulnEndsTick = nowTick + invulnTicks;

                        const liveView = tank.passiveController.createView(nowTick);
                        liveView.setStatus(AbilityPassiveStatus.Active);
                        liveView.setTimer(invulnTicks, invulnTicks);
                        liveView.markTriggered();
                        liveView.emitVisual({
                            kind: VisualEventKind.HealPulse,
                            x: tank.positionData.values.x,
                            y: tank.positionData.values.y,
                            radius: MENDER_REVIVE_VISUAL_RADIUS,
                            color: MENDER_REVIVE_VISUAL_COLOR,
                            durationMs: MENDER_REVIVE_VISUAL_MS,
                        });
                        return true;
                    },
                };
                tank.reviveProvider = provider;
            },
            onTick(view: PassiveControllerView) {
                if (invulnEndsTick > 0 && view.tick >= invulnEndsTick) {
                    invulnEndsTick = 0;
                    view.setTimer(0, 0);
                    view.setStatus(usesRemaining > 0 ? AbilityPassiveStatus.Ready : AbilityPassiveStatus.Exhausted);
                }
            },
            onCleanup(tank: TankBody) {
                if (provider && tank.reviveProvider === provider) {
                    tank.reviveProvider = null;
                }
                provider = null;
            },
        };
    },
};
