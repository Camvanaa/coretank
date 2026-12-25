import {
    AbilityPassiveStatus,
    TetherKind,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { Entity } from "../../../Native/Entity";
import type LivingEntity from "../../../Entity/Live";
import type TankBody from "../../../Entity/Tank/TankBody";
import { computeSettledDamage } from "../../damage";
import { findSpatialAutoAimTarget } from "../../vision";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
} from "../types";

const LEECH_REPULSE_SOURCE_KEY = "leech_repulse";
/** Violet beam color matching Leech's core emblem (`EmblemViolet = 0xC278FF`). */
const LEECH_TETHER_COLOR = 0xc278ff;

/**
 * Leech (`水蛭`) CoreKit (docs/plan/04-cores.md):
 *
 * - Active · Repulse (`排斥`, press, 7s active, 14s CD from end):
 *   - Grants +300 Defense Points (75% DR; total DP capped at 400).
 *   - Automatically tethers the enemy tank (or Phantom Decoy) within `1400` units of Leech (center-to-center)
 *     that is closest to Leech's mouse cursor, respecting `canAutoAimTarget` (stealthed targets require <= 150u,
 *     blinded Leech cannot acquire a new tether).
 *   - While tethered: Leech still takes normal DP-mitigated damage, AND additionally deals `35%` of each
 *     non-poison hit's pre-mitigation damage (after Steps 1–2, before Steps 3–4) to the tethered target as a
 *     skill hit credited to Leech (`isSkill: true, isWeapon: false, isReflected: true`), settled through the full
 *     4-stage pipeline (target DP & Forcefield apply; shields do NOT block). Reflected damage never re-reflects
 *     (preventing infinite Leech-vs-Leech recursion). Continues working during EMP (ongoing active skill).
 *   - Breaks if target moves > `1800` units away, dies, or vanishes, and immediately searches for the next
 *     eligible target under the same rules; keeps seeking every tick when no target is linked.
 *
 * - Passive · Drain (`汲取`):
 *   - Heals Leech for `8%` of actual HP deducted from real enemy player tanks (`EntityTags.isTank`) by Leech's
 *     mounted weapons (bullets, drones, minions, swarm, traps, rockets, auto-turret bullets, and weapon-applied
 *     poison). Excludes ramming, skills (including Repulse reflection), decoys, deployables, and shapes.
 *   - Respects Rust (`regenMul`) and is suppressed during EMP via PassiveController.
 */
export const LeechKit: CoreKit = {
    coreId: "leech",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const p = def.params;
        const durationSec = p.durationSec ?? 7;
        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));
        const defensePoints = p.defensePoints ?? 300;
        const acquireRange = p.tetherAcquireRange ?? 1400;
        const breakRange = p.tetherBreakRange ?? 1800;
        const breakRangeSq = breakRange * breakRange;
        const redirectRatio = p.redirectRatio ?? 0.35;

        let tetherTarget: LivingEntity | null = null;

        const isTetherTargetStillValid = (tank: TankBody, target: LivingEntity | null): target is LivingEntity => {
            if (!target) return false;
            if (tank.effects.summary.isPacified || tank.game.arena.domeGrid?.between(tank.positionData.values, target.positionData.values)) return false;
            if (!Entity.exists(target) || target.hash === 0 || target.deletionAnimation) return false;
            if (target.healthData.values.health <= 0.0001) return false;
            if (!target.isPhysical || target.physicsData.values.sides === 0) return false;
            const leechTeam = tank.relationsData.values.team;
            if (leechTeam !== null && target.relationsData.values.team === leechTeam) return false;

            const dx = target.positionData.values.x - tank.positionData.values.x;
            const dy = target.positionData.values.y - tank.positionData.values.y;
            if (dx * dx + dy * dy > breakRangeSq) return false;

            return true;
        };

        const acquireTarget = (tank: TankBody, aimX: number, aimY: number): LivingEntity | null => {
            if (tank.effects.summary.isPacified) return null;
            return findSpatialAutoAimTarget(tank, tank.positionData.values, acquireRange, {
                tanksOnly: true,
                sortOrigin: { x: aimX, y: aimY },
                isNewTarget: true,
            });
        };

        const clearTether = (tank: TankBody) => {
            tetherTarget = null;
            tank.game.removeTether?.(tank, TetherKind.LeechRepulse);
        };

        const syncTether = (tank: TankBody, aimX: number, aimY: number) => {
            if (tetherTarget !== null && !isTetherTargetStillValid(tank, tetherTarget)) {
                clearTether(tank);
            }
            if (tetherTarget === null) {
                const next = acquireTarget(tank, aimX, aimY);
                if (next) {
                    tetherTarget = next;
                    tank.game.setTether?.(tank, next, TetherKind.LeechRepulse, LEECH_TETHER_COLOR);
                }
            }
        };

        const endRepulse = (tank: TankBody, nowTick: number) => {
            tank.effects.removeDefenseBySourceKey(LEECH_REPULSE_SOURCE_KEY, nowTick);
            clearTether(tank);
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onActivate(ctx) {
                const tank = ctx.tank;
                tank.applyEffect("defense", {
                    durationSec,
                    amount: defensePoints,
                    sourceKey: LEECH_REPULSE_SOURCE_KEY,
                });

                tetherTarget = null;
                syncTether(tank, ctx.aimX, ctx.aimY);

                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: tank.positionData.values.x,
                    y: tank.positionData.values.y,
                    radius: 105,
                    color: LEECH_TETHER_COLOR,
                    durationMs: 280,
                });

                return { started: true, durationTicks };
            },

            onActiveTick(ctx) {
                syncTether(ctx.tank, ctx.aimX, ctx.aimY);
            },

            onActiveDamaged(ctx, event) {
                // Poison DoT never reflects; reflected hits never recursively reflect (Leech vs Leech safety)
                if (event.isPoison || event.isReflected) return;
                if (event.preMitigationDamage <= 0 || !Number.isFinite(event.preMitigationDamage)) return;

                const tank = ctx.tank;
                // Validate or drop broken/dead tether before reflecting
                if (!isTetherTargetStillValid(tank, tetherTarget)) {
                    syncTether(tank, ctx.aimX, ctx.aimY);
                }
                const target = tetherTarget;
                if (!target) return;

                const reflectedRaw = event.preMitigationDamage * tank.damageFactor(target, "reflect") * redirectRatio * target.damageReduction;
                if (reflectedRaw <= 0) return;

                const atk = tank.effects.summary;
                const settled = computeSettledDamage({
                    rawDamage: reflectedRaw,
                    attackerDamageBoost: atk.damageBoost,
                    attackerSuppression: atk.suppression,
                    attackerPhased: atk.isPhased,
                    attackerShieldbreaker: atk.hasShieldbreaker,
                    targetVulnerability: target.effects.summary.vulnerability,
                    targetDefensePoints: target.getEffectiveDefensePoints(),
                    targetForcefieldReduction: target.getForcefieldReduction(),
                    targetPhased: target.effects.summary.isPhased,
                });

                if (settled.forcefieldAbsorbed > 0 && target.forcefieldProvider?.onAbsorb) {
                    target.forcefieldProvider.onAbsorb(settled.forcefieldAbsorbed, ctx.tick);
                }

                if (settled.finalDamage > 0) {
                    target.receiveDamage(tank, settled.finalDamage, {
                        isSkill: true,
                        isWeapon: false,
                        skillSlot: "active",
                        isReflected: true,
                        preMitigationDamage: settled.preMitigationDamage,
                        sourceActor: tank.toCombatActorRef(),
                    });
                }

                // If reflection killed the target, immediately detach and search for the next valid target
                if (!isTetherTargetStillValid(tank, target)) {
                    clearTether(tank);
                    syncTether(tank, ctx.aimX, ctx.aimY);
                }
            },

            onActiveEnd(ctx) {
                endRepulse(ctx.tank, ctx.tick);
            },

            onCleanup(tank) {
                endRepulse(tank, tank.game.tick);
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const lifestealRatio = def.params.lifestealRatio ?? 0.08;

        return {
            onSetup(view) {
                view.setStatus(AbilityPassiveStatus.Ready);
            },

            onDealDamage(view, event) {
                // Only mounted weapons (and weapon-applied poison) heal; exclude skills and body ramming
                if (!event.isWeapon || event.isSkill) return;
                // Only real player tanks & Sandbox TargetDummies count (exclude Phantom Decoys, deployables, shapes, projectiles)
                if (!event.victim.isTankLikeTarget()) return;

                const tank = view.tank;
                if (event.victim === tank) return;
                if (tank.deletionAnimation || tank.healthData.values.health <= 0.0001) return;

                const maxHp = tank.healthData.values.maxHealth;
                if (maxHp <= 0 || event.amount <= 0) return;

                const regenMul = tank.effects.summary.regenMul;
                const healAmount = event.amount * event.victim.damageFactor(tank, "reflect") * lifestealRatio * regenMul;
                if (healAmount <= 0) return;

                const before = tank.healthData.values.health;
                const after = Math.min(maxHp, before + healAmount);
                tank.healthData.health = after;
                if (after - before > 0.001) {
                    view.markTriggered();
                }
            },
        };
    },
};
