import {
    AbilityPassiveStatus,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { Color } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import type TankBody from "../../../Entity/Tank/TankBody";
import { SkillBullet } from "../../deployables";
import { AbsorberArcShield } from "../../shields";
import { findSpatialAutoAimTarget } from "../../vision";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
} from "../types";

const AMMIT_ABSORBER_COLOR = 0xc278ff;
const AMMIT_SLOW_BULLET_WIDTH = 14;
const AMMIT_SLOW_BULLET_PEN_FACTOR = 0.6;
const AMMIT_SLOW_BULLET_LIFE_FACTOR = 0.6;

/**
 * Ammit (`鳄鱼`) CoreKit (docs/plan/04-cores.md):
 *
 * - Active · Defense Absorber (`防御吸收`, press, 6s active, 15s cooldown from shield end):
 *   - Raises a frontal ±60° infinite-HP circular Absorber shield at 1.4× hull radius tracking aim.
 *   - Blocks all enemy projectiles & drones (allied/own projectiles & Shieldbreaker pass through).
 *   - Every 10 absorbed damage (bodyDamage=5 equivalent, carrying remainder across casts) grants
 *     +1 permanent Defense Point up to +100 until death/loadout change; total DP (base 25 +
 *     accumulated + timed buffs) sums additively with no global cap.
 *   - Continues running and absorbing normally if EMP'd while active.
 *
 * - Passive · Slowing Sight (`减速视线`):
 *   - Built-in hull machine gun firing every 0.5s (`12.5`-tick fractional cadence) at the nearest
 *     enemy tank (or Phantom Decoy) within ±30° of nose aim and 800 center-to-center distance
 *     (respecting `canAutoAimTarget`; silent if no target is in sector).
 *   - Stat-scaled bullets (`damage 0.15`, `speed 1.5`, `pen 0.6`, `life 0.6`), blocked by enemy shields.
 *   - Counts as tank firing (`onWeaponFired()`), ignores R (`autoTurretOff`), and is suppressed
 *     during EMP, Levitate, and spawn protection.
 *   - On hitting an enemy tank/decoy, adds +1 Slow stack (+15%, capped at 2 stacks = 30% per Ammit)
 *     and refreshes its duration to 2s (total Slow across all sources capped at 60%; blocked by spawn protection).
 */
export const AmmitKit: CoreKit = {
    coreId: "ammit",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const p = def.params;
        const durationSec = p.durationSec ?? 6;
        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));
        const halfArcRad = ((p.arcHalfAngleDeg ?? 60) * Math.PI) / 180;
        const radiusMultiplier = p.radiusMultiplier ?? 1.4;
        const damagePerDefensePoint = Math.max(1, p.damagePerDefensePoint ?? 10);
        const maxBonusDefensePoints = Math.max(0, Math.round(p.maxBonusDefensePoints ?? 100));

        let shield: AbsorberArcShield | null = null;
        let accumulatedAbsorbed = 0;
        let grantedDefensePoints = 0;

        const deactivateShield = (tank: TankBody) => {
            if (!shield) return;
            const cur = shield;
            shield = null;
            cur.deactivate();
            if (tank.shieldProvider === cur) {
                tank.shieldProvider = null;
            }
            if (Entity.exists(tank)) {
                tank.physicsData.absorbtionFactor = tank.isInvulnerable ? 0 : tank.definition.absorbtionFactor;
            }
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onSetup(tank) {
                deactivateShield(tank);
                accumulatedAbsorbed = 0;
                grantedDefensePoints = 0;
                tank.effects.setPermanentDefensePoints(0, tank.game.tick);
                tank.activeKitHooks = {
                    damageBonusAgainst: (_target, source) => {
                        if (tank.coreTemper < 2 || source.isSkillDamageSource()) return 0;
                        return Math.floor(grantedDefensePoints / 10) * tank.temperVal(0, 0.035, 2);
                    },
                };
            },

            onActivate(ctx) {
                const tank = ctx.tank;
                deactivateShield(tank);
                if (tank.coreTemper >= 6) {
                    tank.physicsData.absorbtionFactor = 0;
                }
                const costPerDp = damagePerDefensePoint * (tank.coreTemper >= 1 ? tank.temperVal(1, 0.75, 1) : 1);
                const capDp = tank.coreTemper >= 6 ? Math.round(tank.temperVal(maxBonusDefensePoints, 150, 6)) : maxBonusDefensePoints;

                shield = new AbsorberArcShield({
                    ownerTank: tank,
                    radiusMultiplier,
                    halfArcRad,
                    color: Color.EmblemViolet,
                    onAbsorb: (ev) => {
                        if (ev.absorbed <= 0 || !Number.isFinite(ev.absorbed)) return;
                        accumulatedAbsorbed += ev.absorbed / tank.skillHealth;
                        const nextDp = Math.min(
                            capDp,
                            Math.floor((accumulatedAbsorbed + 1e-6) / Math.max(0.5, costPerDp))
                        );
                        if (nextDp > grantedDefensePoints) {
                            grantedDefensePoints = nextDp;
                            tank.effects.setPermanentDefensePoints(grantedDefensePoints, ev.tick);
                        }
                    },
                });
                tank.shieldProvider = shield;

                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: tank.positionData.values.x,
                    y: tank.positionData.values.y,
                    radius: 120,
                    color: AMMIT_ABSORBER_COLOR,
                    durationMs: 260,
                });

                return { started: true, durationTicks };
            },

            onActiveTick() {
                shield?.syncPositions();
            },

            onActiveEnd(ctx) {
                deactivateShield(ctx.tank);
            },

            onCleanup(tank) {
                deactivateShield(tank);
                accumulatedAbsorbed = 0;
                grantedDefensePoints = 0;
                tank.effects.setPermanentDefensePoints(0, tank.game.tick);
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const p = def.params;
        const fireIntervalSec = p.fireIntervalSec ?? 0.5;
        const fireIntervalTicksFloat = Math.max(1, fireIntervalSec * SERVER_TPS);
        const coneHalfAngleRad = ((p.coneHalfAngleDeg ?? 30) * Math.PI) / 180;
        const range = p.range ?? 800;
        const bulletDamageFactor = p.bulletDamageFactor ?? 0.15;
        const bulletSpeedFactor = p.bulletSpeedFactor ?? 1.5;
        const slowPerStack = p.slowPerStack ?? 0.15;
        const slowDurationSec = p.slowDurationSec ?? 2;
        const maxSlowStacks = Math.max(1, Math.round(p.maxSlowStacks ?? 2));

        let nextFireTickFloat = 0;

        return {
            onSetup(view) {
                nextFireTickFloat = view.tick;
                view.setStatus(AbilityPassiveStatus.Ready);
                view.setTimer(0, Math.round(fireIntervalTicksFloat));
            },

            onTick(view) {
                const tank = view.tank;
                const intervalInt = Math.round(fireIntervalTicksFloat);
                const remTicks = nextFireTickFloat > view.tick ? Math.ceil(nextFireTickFloat - view.tick) : 0;

                // Suppressed by EMP, Levitate (`!canFire`), and spawn protection; intentionally ignores R (`autoTurretOff`)
                if (view.empSuppressed || !tank.effects.summary.canFire || tank.isSpawnProtected()) {
                    view.setStatus(AbilityPassiveStatus.Active);
                    view.setTimer(remTicks, intervalInt);
                    return;
                }

                const origin = tank.positionData.values;
                const target = findSpatialAutoAimTarget(tank, origin, range, {
                    tanksOnly: true,
                    coneAngleRad: origin.angle,
                    coneHalfAngleRad,
                    excludeShapes: true,
                    isNewTarget: true,
                });

                if (!target) {
                    view.setStatus(AbilityPassiveStatus.Ready);
                    view.setTimer(remTicks, intervalInt);
                    return;
                }

                view.setStatus(AbilityPassiveStatus.Active);

                if (view.tick >= Math.round(nextFireTickFloat)) {
                    const aimAngle = Math.atan2(
                        target.positionData.values.y - origin.y,
                        target.positionData.values.x - origin.x
                    );
                    const muzzleDist = tank.physicsData.values.size + 8;
                    const slowSourceKey = `ammit_slow:${tank.toCombatActorRef().actorKey}`;
                    const offsets = tank.coreTemper >= 4 ? [-0.035, 0.035] : [0];

                    for (let k = 0; k < offsets.length; k++) {
                        new SkillBullet({
                            ownerTank: tank,
                            sourceEntity: tank,
                            x: origin.x + Math.cos(aimAngle + offsets[k]) * muzzleDist,
                            y: origin.y + Math.sin(aimAngle + offsets[k]) * muzzleDist,
                            angleRad: aimAngle + offsets[k],
                            width: AMMIT_SLOW_BULLET_WIDTH,
                            sides: 1,
                            borderWidth: 5,
                            color: Color.EmblemAmber,
                            speedFactor: bulletSpeedFactor,
                            damageFactor: bulletDamageFactor,
                            penetrationFactor: AMMIT_SLOW_BULLET_PEN_FACTOR,
                            lifeFactor: AMMIT_SLOW_BULLET_LIFE_FACTOR,
                            skillSlot: "passive",
                            onHit: (victim) => {
                                if (!Entity.exists(victim) || victim.deletionAnimation || victim.healthData.values.health <= 0.0001) {
                                    return;
                                }
                                if (!victim.isTankLikeTarget() && victim.getAutoAimPriority() <= 0) {
                                    return;
                                }
                                const hadSlow = victim.effects.getRemainingTicks("slow", tank.game.tick) > 0;
                                victim.applyEffect("slow", {
                                    durationSec: slowDurationSec,
                                    amount: slowPerStack,
                                    maxStacks: maxSlowStacks,
                                    sourceKey: slowSourceKey,
                                    sourceActor: tank.toCombatActorRef(),
                                    isSkill: true,
                                });
                                if (tank.coreTemper >= 4 && hadSlow) {
                                    victim.applyEffect("suppression", {
                                        durationSec: slowDurationSec,
                                        amount: tank.temperVal(0, 0.2, 4),
                                        sourceKey: "ammit_t4_supp",
                                        sourceActor: tank.toCombatActorRef(),
                                        isSkill: true,
                                    });
                                    victim.applyEffect("cracked", {
                                        durationSec: 4,
                                        crackTarget: victim.isPveDefenseTarget() ? "mob" : undefined,
                                        sourceActor: tank.toCombatActorRef(),
                                        isSkill: true,
                                    });
                                }
                            },
                        });
                    }

                    // Built-in hull emitter counts as firing
                    tank.onWeaponFired();
                    const base = view.tick > Math.round(nextFireTickFloat) ? view.tick : nextFireTickFloat;
                    nextFireTickFloat = base + fireIntervalTicksFloat;
                    view.markTriggered();
                }

                const nextRem = nextFireTickFloat > view.tick ? Math.ceil(nextFireTickFloat - view.tick) : 0;
                view.setTimer(nextRem, intervalInt);
            },

            onCleanup() {
                nextFireTickFloat = 0;
            },
        };
    },
};
