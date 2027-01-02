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
import { healTank } from "../../heal";
import { isEntityInCircleArea } from "../area";
import type {
    ActiveAbilityContext,
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const MENDER_SUPPORT_SELF_SOURCE_KEY = "mender_support_self";
const MENDER_SUPPORT_PULSE_SOURCE_KEY = "mender_support_pulse";
const MENDER_PULSE_COLOR = 0x3ee68a;
const MENDER_PULSE_VISUAL_MS = 650;
const MENDER_REVIVE_VISUAL_COLOR = 0x55ffd0;
const MENDER_REVIVE_VISUAL_RADIUS = 220;
const MENDER_REVIVE_VISUAL_MS = 500;

function healTankByRatio(target: TankBody, ratio: number): number {
    return healTank(target, target.healthData.values.maxHealth * ratio);
}

/**
 * Mender (`修理工`) CoreKit (docs/plan/04-cores.md):
 * - Active · Support (`支援`): 7 pulses over 8s (every 1.15s) healing self & allies within 900 units
 *   for 8% max HP per pulse (56% total) and granting +25% damage boost & +40 DP until 1s after the
 *   next pulse (2.15s, single-source refresh without stacking; works solo too), while granting self
 *   +100 DP and +20% speed for the 8s active window; 13s cooldown on end.
 * - Passive · Revive (`复苏`): prevents lethal damage (unless executed, EMP'd, invulnerable, or on
 *   cooldown), restoring 70% max HP and granting 2.5s flashing invulnerability; recovers on a 75s
 *   cooldown (HUD shows remaining cooldown time).
 */
export const MenderKit: CoreKit = {
    coreId: "mender",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const durationSec = def.params.durationSec ?? 8;
        const pulseIntervalSec = def.params.pulseIntervalSec ?? 1.15;
        const pulseCount = Math.max(1, Math.round(def.params.pulseCount ?? 7));
        const pulseRadius = def.params.pulseRadius ?? 900;
        const healRatioPerPulse = def.params.healRatioPerPulse ?? 0.08;
        const defensePoints = def.params.defensePoints ?? 100;
        const speedBonus = def.params.speedBonus ?? 0.2;
        const pulseDamageBonus = def.params.pulseDamageBonus ?? 0.25;
        const pulseDefensePoints = def.params.pulseDefensePoints ?? 40;
        const pulseBuffExtraSec = def.params.pulseBuffExtraSec ?? 1;
        const pulseBuffDurationSec = pulseIntervalSec + pulseBuffExtraSec;

        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));
        // Precompute exact pulse schedule within [0, durationTicks): pulse 0 at elapsed=0, pulses 1..N-1 at round(k * interval * tps)
        const pulseOffsets: number[] = [];
        for (let k = 0; k < pulseCount; k++) {
            pulseOffsets.push(Math.round(k * pulseIntervalSec * SERVER_TPS));
        }

        let nextPulseIndex = 0;
        let pulseReloadUntilTick = 0;

        const clearSelfBuffs = (tank: TankBody, nowTick: number) => {
            tank.effects.removeDefenseBySourceKey(MENDER_SUPPORT_SELF_SOURCE_KEY, nowTick);
            tank.effects.removeSpeedBySourceKey(MENDER_SUPPORT_SELF_SOURCE_KEY, nowTick);
        };

        const applyPulseToRecipient = (self: TankBody, recipient: TankBody, nowTick: number) => {
            const wasFull = recipient.healthData.values.health >= recipient.healthData.values.maxHealth * 0.99;
            healTankByRatio(recipient, healRatioPerPulse);
            if (self.coreTemper >= 1) {
                recipient.effects.cleanseDebuffs(nowTick, "movement");
            }
            const dmgBonus = self.temperVal(pulseDamageBonus, 0.35, 2);
            if (dmgBonus > 0) {
                recipient.applyEffect("damage_boost", {
                    durationSec: pulseBuffDurationSec,
                    amount: dmgBonus,
                    sourceKey: MENDER_SUPPORT_PULSE_SOURCE_KEY,
                });
            }
            const overhealDp = self.coreTemper >= 6 && wasFull ? Math.round(self.temperVal(0, 40, 6)) : 0;
            const totalPulseDp = pulseDefensePoints + overhealDp;
            if (totalPulseDp > 0) {
                recipient.applyEffect("defense", {
                    durationSec: pulseBuffDurationSec,
                    amount: totalPulseDp,
                    sourceKey: MENDER_SUPPORT_PULSE_SOURCE_KEY,
                });
            }
        };

        const emitPulse = (ctx: ActiveAbilityContext) => {
            const self = ctx.tank;
            if (self.effects.summary.isPacified) return;
            const selfX = self.positionData.values.x;
            const selfY = self.positionData.values.y;
            const selfTeam = self.relationsData.values.team;

            if (self.coreTemper >= 2) {
                pulseReloadUntilTick = ctx.tick + Math.round(pulseBuffDurationSec * SERVER_TPS);
            }

            // Always heal and buff self (works solo as well as with allies)
            applyPulseToRecipient(self, self, ctx.tick);

            // Heal and buff living allied TankBodies touching pulseRadius (centerDist <= pulseRadius + allyRadius)
            if (selfTeam !== null) {
                const game = self.game;
                for (let id = 0; id <= game.entities.lastId; ++id) {
                    const ent = game.entities.inner[id];
                    if (!Entity.exists(ent) || ent === self || !TankBody.isTank(ent)) continue;
                    if (ent.isChild || ent.deletionAnimation) continue;
                    if (ent.relationsData.values.team !== selfTeam) continue;
                    if (!isEntityInCircleArea(selfX, selfY, pulseRadius, ent)) continue;
                    if (game.arena.domeGrid?.between(self.positionData.values, ent.positionData.values)) continue;
                    applyPulseToRecipient(self, ent, ctx.tick);
                }
            }

            // T6: Shock up to 3 enemies in pulseRadius for +15% vulnerability (3s)
            if (self.coreTemper >= 6) {
                const game = self.game;
                const sourceActor = self.toCombatActorRef();
                const shockVuln = self.temperVal(0, 0.15, 6);
                let shocked = 0;
                for (let id = 0; id <= game.entities.lastId && shocked < 3; ++id) {
                    const ent = game.entities.inner[id];
                    if (!Entity.exists(ent) || ent === self || !("healthData" in ent)) continue;
                    const live = ent as import("../../../Entity/Live").default;
                    if (live.isChild || live.deletionAnimation) continue;
                    if (selfTeam !== null && live.relationsData.values.team === selfTeam) continue;
                    if (!live.isTankLikeTarget() || live.isPhased() || live.damageReduction <= 0) continue;
                    if (!isEntityInCircleArea(selfX, selfY, pulseRadius, live)) continue;
                    if (game.arena.domeGrid?.between(self.positionData.values, live.positionData.values)) continue;
                    shocked++;
                    const raw = 24 * self.skillDamage * (live.isPveDefenseTarget() ? 6 : 1) * self.damageFactor(live, "skill");
                    live.receiveDamage(self, raw * 0.5 * (1 + (live.programCurses?.bonus("indirect", "lightning") ?? 0)), {
                        isSkill: true,
                        isWeapon: false,
                        skillSlot: "active",
                        sourceActor,
                        damageElement: "lightning",
                    });
                    if (shockVuln > 0 && Entity.exists(live) && !live.deletionAnimation) {
                        live.applyEffect("track", {
                            durationSec: 3,
                            amount: shockVuln,
                            sourceKey: "mender_t6_shock",
                            sourceActor,
                            isSkill: true,
                        });
                    }
                    ctx.emitVisual({
                        kind: VisualEventKind.Arc,
                        x: selfX,
                        y: selfY,
                        to: { x: live.positionData.values.x, y: live.positionData.values.y },
                        radius: 14,
                        color: MENDER_PULSE_COLOR,
                        durationMs: 220,
                    });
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
            onSetup(owner) {
                pulseReloadUntilTick = 0;
                owner.activeKitHooks = {
                    reloadBonus: (_idx, tick) =>
                        owner.coreTemper >= 2 && tick < pulseReloadUntilTick ? owner.temperVal(0, 0.12, 2) : 0,
                };
            },
            onActivate(ctx) {
                nextPulseIndex = 0;
                ctx.tank.applyEffect("defense", {
                    durationSec,
                    amount: defensePoints,
                    sourceKey: MENDER_SUPPORT_SELF_SOURCE_KEY,
                });
                ctx.tank.applyEffect("speed", {
                    durationSec,
                    amount: speedBonus,
                    sourceKey: MENDER_SUPPORT_SELF_SOURCE_KEY,
                });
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
            onActiveEnd(ctx) {
                nextPulseIndex = pulseOffsets.length;
                clearSelfBuffs(ctx.tank, ctx.tick);
            },
            onCleanup(tank) {
                nextPulseIndex = pulseOffsets.length;
                pulseReloadUntilTick = 0;
                clearSelfBuffs(tank, tank.game.tick);
                tank.effects.removeDamageBoostBySourceKey(MENDER_SUPPORT_PULSE_SOURCE_KEY, tank.game.tick);
                tank.effects.removeDefenseBySourceKey(MENDER_SUPPORT_PULSE_SOURCE_KEY, tank.game.tick);
                tank.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler {
        const reviveHealthRatio = def.params.reviveHealthRatio ?? 0.7;
        const invulnSec = def.params.invulnerabilitySec ?? 2.5;
        const invulnTicks = Math.max(1, Math.round(invulnSec * SERVER_TPS));
        const baseCooldownSec = def.cooldownSec ?? def.params.cooldownSec ?? 75;
        const cooldownSec = tank && tank.coreTemper >= 4 ? tank.temperVal(baseCooldownSec, 55, 4) : baseCooldownSec;
        const cooldownTicks = Math.max(invulnTicks, Math.round(cooldownSec * SERVER_TPS));

        let invulnEndsTick = 0;
        let cooldownEndsTick = 0;
        let provider: ReviveProvider | null = null;

        return {
            onSetup(view: PassiveControllerView) {
                invulnEndsTick = 0;
                cooldownEndsTick = 0;
                view.setStatus(AbilityPassiveStatus.Ready);
                view.setTimer(0, 0);

                const tank = view.tank;
                provider = {
                    tryPreventDeath(target, _lethalDamage, isExecute, nowTick) {
                        if (target !== tank) return false;
                        // Execute bypasses Revive; cannot chain-trigger during invuln or cooldown; EMP blocks trigger
                        if (isExecute) return false;
                        if (nowTick < invulnEndsTick || nowTick < cooldownEndsTick) return false;
                        if (!tank.effects.summary.canTriggerPassives) return false;

                        // Lock cooldown & temporary invulnerability immediately so multiple lethal hits
                        // in the same tick can never chain-trigger Revive.
                        invulnEndsTick = nowTick + invulnTicks;
                        cooldownEndsTick = tank.sandboxNoCooldown ? invulnEndsTick : nowTick + cooldownTicks;
                        const maxHp = tank.healthData.values.maxHealth;
                        tank.healthData.health = Math.max(1, maxHp * reviveHealthRatio);
                        tank.grantTempInvulnerability(invulnTicks);
                        if (tank.coreTemper >= 4) {
                            tank.abilityController.resetCooldowns(nowTick);
                        }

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
                if (invulnEndsTick > 0) {
                    if (view.tick >= invulnEndsTick) {
                        invulnEndsTick = 0;
                        if (view.noCooldown || cooldownEndsTick <= view.tick) {
                            cooldownEndsTick = 0;
                            view.setTimer(0, 0);
                            view.setStatus(AbilityPassiveStatus.Ready);
                        } else {
                            view.setStatus(AbilityPassiveStatus.Cooldown);
                            view.setTimer(cooldownEndsTick - view.tick, cooldownTicks);
                        }
                    }
                    return;
                }
                if (cooldownEndsTick > 0 && (view.noCooldown || view.tick >= cooldownEndsTick)) {
                    cooldownEndsTick = 0;
                    view.setTimer(0, 0);
                    view.setStatus(AbilityPassiveStatus.Ready);
                }
            },
            onResetCooldown(view: PassiveControllerView) {
                if (invulnEndsTick > view.tick) {
                    cooldownEndsTick = invulnEndsTick;
                } else if (cooldownEndsTick > 0) {
                    cooldownEndsTick = 0;
                    view.setTimer(0, 0);
                    view.setStatus(AbilityPassiveStatus.Ready);
                }
            },
            onCleanup(tank: TankBody) {
                invulnEndsTick = 0;
                cooldownEndsTick = 0;
                if (provider && tank.reviveProvider === provider) {
                    tank.reviveProvider = null;
                }
                provider = null;
            },
        };
    },
};
