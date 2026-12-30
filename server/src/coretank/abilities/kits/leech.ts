import {
    AbilityActivePhase,
    AbilityPassiveStatus,
    TetherKind,
    VisualEventKind,
    pvp,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { EntityTags, PhysicsFlags } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import type LivingEntity from "../../../Entity/Live";
import type TankBody from "../../../Entity/Tank/TankBody";
import { computeSettledDamage } from "../../damage";
import { healTank } from "../../heal";
import { findSpatialAutoAimTarget } from "../../vision";
import { canHitInArea, isShot, livingInCircle } from "../area";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
} from "../types";

const LEECH_REPULSE_SOURCE_KEY = "leech_repulse";
/** Violet beam color matching Leech's core emblem (`EmblemViolet = 0xC278FF`). */
const LEECH_TETHER_COLOR = 0xc278ff;
/** Minimum tick interval between splash ring visuals to keep rapid-fire hits crisp. */
const LEECH_SPLASH_VISUAL_COOLDOWN_TICKS = 5;

function isBossOrSuperTarget(unit: LivingEntity): boolean {
    return unit.isExpeditionBoss() || unit.isSuperMob() || (unit.entityTags & EntityTags.isBoss) !== 0;
}

/**
 * Leech (`水蛭`) CoreKit (docs/plan/04-cores.md):
 *
 * - Active · Repulse (`排斥`, press, 8s active, 12s CD from end):
 *   - Grants +300 Defense Points (75% standalone DR; sums additively with other DP sources).
 *   - Automatically tethers the enemy tank/mob (or Phantom Decoy) within `1400` units of Leech (center-to-center)
 *     that is closest to Leech's mouse cursor, respecting `canAutoAimTarget` (stealthed targets require <= 150u,
 *     blinded Leech cannot acquire a new tether).
 *   - While tethered: Leech still takes normal DP-mitigated damage, AND additionally deals `60%` of each
 *     non-poison, non-overflow hit's pre-mitigation damage (after Steps 1–2, before Steps 3–4) to the tethered
 *     target AND splashes `50%` of that reflected damage to up to `3` nearest enemy targets within `300` units of
 *     the tethered target (excluding primary target, self, allies, shapes, bases, walls, and plain projectiles).
 *   - All reflected & splashed hits are credited as reflected skills (`isSkill: true, isWeapon: false, isReflected: true`),
 *     so they never trigger Leech Drain, never re-reflect (Leech-vs-Leech safe), and never hit allies.
 *   - Single-hit reflected damage against Bosses and Super mobs is capped at `5%` of target max HP (`2.5%` for splash)
 *     so high-damage boss moves cannot one-shot a Boss. Continues working during EMP (ongoing active skill).
 *   - Breaks if target moves > `1800` units away, dies, or vanishes, and immediately searches for the next
 *     eligible target under the same rules; keeps seeking every tick when no target is linked.
 *
 * - Passive · Drain (`汲取`):
 *   - Heals Leech for `14%` of actual HP deducted from enemy tanks/mobs (`isTankLikeTarget() && !isDummy()`) by
 *     Leech's mounted weapons (excluding skills, reflected hits, and ramming), converted from Expedition mob scale
 *     to player HP scale (`pvp.damage[rarity] / mode.damage[rarity] * hullScale`) just like Fang.
 *   - Doubled (`2x` = `28%`) while Repulse is active; capped per rolling 1-second window at `12%` max HP/s
 *     normally and `20%` max HP/s during Repulse (both scaled by Rust `regenMul`). Suppressed during EMP.
 */
export const LeechKit: CoreKit = {
    coreId: "leech",

    createActive(def: ActiveSkillDef, tank?: TankBody): ActiveAbilityHandler {
        const p = def.params;
        const durationSec = p.durationSec ?? 8;
        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));
        const defensePoints = p.defensePoints ?? 300;
        const baseAcquireRange = p.tetherAcquireRange ?? 1400;
        const baseBreakRange = p.tetherBreakRange ?? 1800;
        const acquireRange = tank && tank.coreTemper >= 1 ? tank.temperVal(baseAcquireRange, 1550, 1) : baseAcquireRange;
        const breakRange = tank && tank.coreTemper >= 1 ? tank.temperVal(baseBreakRange, 2000, 1) : baseBreakRange;
        const breakRangeSq = breakRange * breakRange;
        const redirectRatio = p.redirectRatio ?? 0.6;
        const splashRadius = p.splashRadius ?? 300;
        const splashDamageRatio = p.splashDamageRatio ?? 0.5;
        const splashMaxTargets = Math.max(0, Math.round(p.splashMaxTargets ?? 3));
        const bossReflectMaxHpRatio = p.bossReflectMaxHpRatio ?? 0.05;

        let tetherTarget: LivingEntity | null = null;
        let secondaryTarget: LivingEntity | null = null;
        let repulseActive = false;
        let lastSplashVisualTick = -LEECH_SPLASH_VISUAL_COOLDOWN_TICKS;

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
            secondaryTarget = null;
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
            if (tank.coreTemper >= 6 && tetherTarget !== null) {
                if (secondaryTarget === tetherTarget || !isTetherTargetStillValid(tank, secondaryTarget)) {
                    secondaryTarget = findSpatialAutoAimTarget(tank, tank.positionData.values, acquireRange, {
                        tanksOnly: true,
                        sortOrigin: { x: aimX, y: aimY },
                        isNewTarget: true,
                        extraFilter: (cand) => cand !== tetherTarget,
                    });
                }
            } else {
                secondaryTarget = null;
            }

            if (tank.coreTemper >= 2 && tetherTarget && Entity.exists(tetherTarget) && !tetherTarget.deletionAnimation) {
                tetherTarget.applyEffect("slow", {
                    durationSec: 0.4,
                    amount: tank.temperVal(0, 0.2, 2),
                    sourceKey: "leech_t2_slow",
                    sourceActor: tank.toCombatActorRef(),
                    isSkill: true,
                });
            }
        };

        const endRepulse = (tank: TankBody, nowTick: number) => {
            repulseActive = false;
            tank.effects.rustResistance = 0;
            tank.effects.removeDefenseBySourceKey(LEECH_REPULSE_SOURCE_KEY, nowTick);
            clearTether(tank);
        };

        const applyReflectedHit = (
            tank: TankBody,
            victim: LivingEntity,
            rawDamage: number,
            bossMaxHpCapRatio: number,
            tick: number
        ): boolean => {
            if (rawDamage <= 0 || !Number.isFinite(rawDamage)) return false;
            const atk = tank.effects.summary;
            const settled = computeSettledDamage({
                rawDamage,
                attackerDamageBoost: atk.damageBoost,
                attackerSuppression: atk.suppression,
                attackerPhased: atk.isPhased,
                attackerShieldbreaker: atk.hasShieldbreaker,
                targetVulnerability: victim.effects.summary.vulnerability,
                targetDefensePoints: victim.getEffectiveDefensePoints(),
                targetForcefieldReduction: victim.getForcefieldReduction(),
                targetPhased: victim.effects.summary.isPhased,
            });

            if (settled.forcefieldAbsorbed > 0 && victim.forcefieldProvider?.onAbsorb) {
                victim.forcefieldProvider.onAbsorb(settled.forcefieldAbsorbed, tick);
            }

            let finalDamage = settled.finalDamage;
            if (bossMaxHpCapRatio > 0 && isBossOrSuperTarget(victim)) {
                const cap = victim.healthData.values.maxHealth * bossMaxHpCapRatio;
                if (cap > 0 && finalDamage > cap) {
                    finalDamage = cap;
                }
            }

            if (finalDamage <= 0) return false;
            victim.receiveDamage(tank, finalDamage, {
                isSkill: true,
                isWeapon: false,
                skillSlot: "active",
                isReflected: true,
                preMitigationDamage: settled.preMitigationDamage,
                sourceActor: tank.toCombatActorRef(),
                damageElement: null,
                dpMul: settled.dpMul,
            });
            return true;
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onSetup(owner) {
                repulseActive = false;
                owner.activeKitHooks = {
                    damageBonusAgainst: (_target, source) =>
                        repulseActive && owner.coreTemper >= 2 && !source.isSkillDamageSource()
                            ? owner.temperVal(0, 0.2, 2)
                            : 0,
                    armorIgnoreAgainst: (target) =>
                        repulseActive && owner.coreTemper >= 6 && (target === tetherTarget || target === secondaryTarget)
                            ? owner.temperVal(0, 0.18, 6)
                            : 0,
                };
            },

            onActivate(ctx) {
                const tank = ctx.tank;
                repulseActive = true;
                if (tank.coreTemper >= 1) {
                    tank.effects.cleanseDebuffs(ctx.tick, "slow");
                }
                if (tank.coreTemper >= 4) {
                    tank.effects.rustResistance = tank.temperVal(0, 0.3, 4);
                }
                tank.applyEffect("defense", {
                    durationSec,
                    amount: defensePoints,
                    sourceKey: LEECH_REPULSE_SOURCE_KEY,
                });

                tetherTarget = null;
                secondaryTarget = null;
                lastSplashVisualTick = ctx.tick - LEECH_SPLASH_VISUAL_COOLDOWN_TICKS;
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

                // Capture primary target position before primary damage in case the hit kills the target
                const targetX = target.positionData.values.x;
                const targetY = target.positionData.values.y;

                const primaryRaw =
                    event.preMitigationDamage * tank.damageFactor(target, "reflect") * redirectRatio * target.damageReduction;
                applyReflectedHit(tank, target, primaryRaw, bossReflectMaxHpRatio, ctx.tick);

                if (tank.coreTemper >= 6 && secondaryTarget && isTetherTargetStillValid(tank, secondaryTarget)) {
                    const secRatio = tank.temperVal(0, 0.35, 6);
                    const secRaw =
                        event.preMitigationDamage * tank.damageFactor(secondaryTarget, "reflect") * secRatio * secondaryTarget.damageReduction;
                    applyReflectedHit(tank, secondaryTarget, secRaw, bossReflectMaxHpRatio * 0.6, ctx.tick);
                }

                // Splash 50% of redirected damage to up to 3 nearest enemies within 300u of tethered target
                if (splashRadius > 0 && splashDamageRatio > 0 && splashMaxTargets > 0) {
                    const leechTeam = tank.relationsData.values.team;
                    const candidates = livingInCircle(tank.game, targetX, targetY, splashRadius, (unit) => {
                        if (unit === target || unit === tank) return false;
                        if (leechTeam !== null && unit.relationsData.values.team === leechTeam) return false;
                        if (!canHitInArea(tank, unit)) return false;
                        if ((unit.entityTags & EntityTags.isShape) !== 0) return false;
                        if ((unit.physicsData.values.flags & (PhysicsFlags.isBase | PhysicsFlags.isSolidWall)) !== 0) return false;
                        if (isShot(unit)) return false;
                        if (unit.physicsData.values.sides <= 0) return false;
                        return unit.isTankLikeTarget() || unit.isDrone() || unit.isDeployable();
                    });

                    if (candidates.length > 1) {
                        candidates.sort((a, b) => {
                            const da = (a.positionData.values.x - targetX) ** 2 + (a.positionData.values.y - targetY) ** 2;
                            const db = (b.positionData.values.x - targetX) ** 2 + (b.positionData.values.y - targetY) ** 2;
                            return da !== db ? da - db : a.id - b.id;
                        });
                    }

                    const splashCount = Math.min(splashMaxTargets, candidates.length);
                    let hitAnySplash = false;
                    for (let i = 0; i < splashCount; i++) {
                        const splashVictim = candidates[i];
                        const splashRaw =
                            event.preMitigationDamage *
                            tank.damageFactor(splashVictim, "reflect") *
                            redirectRatio *
                            splashDamageRatio *
                            splashVictim.damageReduction;
                        if (applyReflectedHit(tank, splashVictim, splashRaw, bossReflectMaxHpRatio * splashDamageRatio, ctx.tick)) {
                            hitAnySplash = true;
                        }
                    }

                    if (hitAnySplash && ctx.tick - lastSplashVisualTick >= LEECH_SPLASH_VISUAL_COOLDOWN_TICKS) {
                        lastSplashVisualTick = ctx.tick;
                        ctx.emitVisual({
                            kind: VisualEventKind.BlastRing,
                            x: targetX,
                            y: targetY,
                            radius: splashRadius,
                            color: LEECH_TETHER_COLOR,
                            durationMs: 260,
                        });
                    }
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
                tank.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler {
        const p = def.params;
        const lifestealRatio = p.lifestealRatio ?? 0.14;
        const repulseMultiplier = p.repulseLifestealMultiplier ?? 2;
        const baseMaxHeal = p.maxHealPerSecRatio ?? 0.12;
        const baseRepulseMaxHeal = p.repulseMaxHealPerSecRatio ?? 0.2;
        const maxHealPerSecRatio =
            tank && tank.coreTemper >= 4 ? tank.temperVal(baseMaxHeal, baseMaxHeal * (0.15 / 0.12), 4) : baseMaxHeal;
        const repulseMaxHealPerSecRatio =
            tank && tank.coreTemper >= 4
                ? tank.temperVal(baseRepulseMaxHeal, baseRepulseMaxHeal * (0.26 / 0.2), 4)
                : baseRepulseMaxHeal;

        const healWindow: Array<{ tick: number; share: number }> = [];

        return {
            onSetup(view) {
                healWindow.length = 0;
                view.setStatus(AbilityPassiveStatus.Ready);
            },

            onDealDamage(view, event) {
                // Only mounted weapons (and weapon-applied poison) heal; exclude skills, reflected hits, and body ramming
                if (!event.isWeapon || event.isSkill) return;
                if (!event.victim.isTankLikeTarget() || event.victim.isDummy()) return;

                const tank = view.tank;
                if (event.victim === tank) return;
                if (tank.deletionAnimation || tank.healthData.values.health <= 0.0001) return;

                const maxHp = tank.healthData.values.maxHealth;
                if (maxHp <= 0 || event.amount <= 0) return;

                // Convert Expedition mob damage back to player HP scale (matching TankBody.healFang)
                let scale: number;
                if ((event.victim.entityTags & EntityTags.isMob) !== 0) {
                    const rarity = event.source?.weaponRarity ?? tank.skillRarity;
                    const mode = tank.game.arena?.multipliers ?? pvp;
                    scale = (pvp.damage[rarity] / mode.damage[rarity]) * tank.hullScale;
                } else {
                    scale = event.victim.damageFactor(tank, "reflect");
                }
                if (scale <= 0 || !Number.isFinite(scale)) return;

                const repulseActive = view.activePhase === AbilityActivePhase.Active;
                const effectiveRatio = repulseActive ? lifestealRatio * repulseMultiplier : lifestealRatio;
                const capRatio = repulseActive ? repulseMaxHealPerSecRatio : maxHealPerSecRatio;

                while (healWindow.length > 0 && healWindow[0].tick <= event.tick - SERVER_TPS) {
                    healWindow.shift();
                }
                let usedShare = 0;
                for (let i = 0; i < healWindow.length; i++) {
                    usedShare += healWindow[i].share;
                }
                const leftShare = capRatio - usedShare;
                if (leftShare <= 1e-7) return;

                const rawShare = (event.amount * scale * effectiveRatio) / maxHp;
                const grantShare = Math.min(leftShare, rawShare);
                if (grantShare <= 0) return;

                const regenMul = tank.effects.summary.regenMul;
                if (regenMul <= 0) return;

                const healed = healTank(tank, grantShare * maxHp);
                if (healed > 0.001) {
                    const recordedShare = healed / (maxHp * regenMul);
                    const last = healWindow[healWindow.length - 1];
                    if (last && last.tick === event.tick) {
                        last.share += recordedShare;
                    } else {
                        healWindow.push({ tick: event.tick, share: recordedShare });
                    }
                    view.markTriggered();
                }
            },

            onCleanup() {
                healWindow.length = 0;
            },
        };
    },
};
