import {
    AbilityPassiveStatus,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { Color, StyleFlags } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import ObjectEntity from "../../../Entity/Object";
import type TankBody from "../../../Entity/Tank/TankBody";
import { SkillProjectile, type SkillProjectileConfig } from "../../deployables";
import { EnergyArcShield } from "../../shields";
import type {
    ActiveAbilityContext,
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const TYPHON_BLACKOUT_SOURCE_KEY = "typhon_blackout";
const TYPHON_OVERDRIVE_SOURCE_KEY = "typhon_overdrive";
const TYPHON_ORB_COLOR = 0xc278ff;
const TYPHON_ORB_RADIUS = 15;
const TYPHON_ORB_CORE_RADIUS = 6.5;

/**
 * Typhon (`提丰`) CoreKit (docs/plan/04-cores.md):
 *
 * - Active · Blackout (`断电`, press; 12s cooldown starting on_end when the 5th orb launches):
 *   - Fires 5 homing energy orbs at 0.15s intervals (tick offsets 0, 4, 8, 11, 15 at 25 TPS), each aimed
 *     along the cursor direction at its moment of launch.
 *   - Orb stats: fixed 35 u/tick speed, 1500 exact travel range, 10 HP (interceptable by bullets,
 *     blocked by enemy shields), max turn 3 deg/tick locking onto the nearest enemy tank/mob (including
 *     Phantom Decoy) within +-20 deg of current flight direction.
 *   - Each hit deals fixed 16 damage (8x vs Expedition mobs via SkillProjectile `mobDamageFactor`;
 *     does not scale with bullet stats) and applies EMP (4s), Suppression 40% (4s), and Lockdown 1s
 *     (extends up to 3s max, followed by 2s immunity).
 *   - Overload Storm (`过载风暴`): begins when the final orb launches (even if 0 orbs hit), granting
 *     6s of +50% `damage_boost` and +30% `speed`. Each orb hit extends the remaining duration by +1s
 *     up to a 10s maximum measured from storm start (hits during the 0.6s burst are folded in on launch;
 *     hits arriving after the buff has already expired do NOT restart or extend it).
 *   - Mid-volley CC (EMP / Levitate) does NOT cancel remaining orbs or Overload Storm; owner death or
 *     Pacified state mid-volley stops remaining launches and does NOT grant Overload Storm.
 *   - Launching orbs does NOT count as weapon fire.
 *
 * - Passive · Energy Shield (`能量护盾`):
 *   - Frontal +-75 deg circular arc at 1.35x hull radius, 140 shield HP, tracking tank aim direction.
 *   - Blocks enemy projectiles & drones while allied/own projectiles pass through cleanly.
 *   - Regenerates 15 HP/s after 2s without the shield itself absorbing an enemy projectile (side
 *     body hits do not reset shield regen); when broken, recovers at 50% (70 HP) after 4s.
 *   - During EMP: intact shield stays active and blocks shots, but stops regenerating; broken
 *     recovery that comes due during EMP is deferred until EMP ends.
 */
export const TyphonKit: CoreKit = {
    coreId: "typhon",

    createActive(def: ActiveSkillDef, tank?: TankBody): ActiveAbilityHandler {
        const p = def.params;
        const baseOrbCount = Math.max(1, Math.round(p.orbCount ?? 5));
        const orbCount = (tank?.coreTemper ?? 0) >= 6 ? 6 : baseOrbCount;
        const orbIntervalSec = p.orbIntervalSec ?? 0.15;
        const baseOrbSpeed = p.orbSpeedPerTick ?? 35;
        const orbSpeedPerTick = tank && tank.coreTemper >= 1 ? tank.temperVal(baseOrbSpeed, 42, 1) : baseOrbSpeed;
        const orbRange = p.orbRange ?? 1500;
        const baseTurnDeg = p.orbTurnDegPerTick ?? 3;
        const turnDeg = tank && tank.coreTemper >= 1 ? tank.temperVal(baseTurnDeg, 4.5, 1) : baseTurnDeg;
        const orbTurnRadPerTick = (turnDeg * Math.PI) / 180;
        const orbLockHalfAngleRad = ((p.orbLockHalfAngleDeg ?? 20) * Math.PI) / 180;
        const orbHealth = p.orbHealth ?? 10;
        const orbDamage = p.orbDamage ?? 16;
        const mobDamageFactor = Math.max(1, p.mobDamageFactor ?? 8);
        const empSec = p.empSec ?? 4;
        const suppressionRatio = p.suppressionRatio ?? 0.4;
        const suppressionSec = p.suppressionSec ?? 4;
        const lockdownSecPerHit = p.lockdownSecPerHit ?? 1;
        const overdriveBaseSec = p.overdriveBaseSec ?? 6;
        const overdriveExtendPerHitSec = p.overdriveExtendPerHitSec ?? 1;
        const overdriveMaxSec = p.overdriveMaxSec ?? 10;
        const overdriveDamageBonus = p.overdriveDamageBonus ?? 0.5;
        const overdriveSpeedBonus = p.overdriveSpeedBonus ?? 0.3;

        const overdriveBaseTicks = Math.max(1, Math.round(overdriveBaseSec * SERVER_TPS));
        const overdriveExtendTicks = Math.max(0, Math.round(overdriveExtendPerHitSec * SERVER_TPS));
        const overdriveMaxTicks = Math.max(overdriveBaseTicks, Math.round(overdriveMaxSec * SERVER_TPS));

        // Deterministic launch offsets in server ticks: [0, 4, 8, 11, 15] for 5 orbs @ 0.15s (25 TPS)
        const launchOffsets: number[] = [];
        for (let i = 0; i < orbCount; i++) {
            launchOffsets.push(Math.round(i * orbIntervalSec * SERVER_TPS));
        }
        const burstDurationTicks = launchOffsets[launchOffsets.length - 1] ?? 0;
        const orbSafetyLifeTicks = Math.ceil(orbRange / Math.max(1, orbSpeedPerTick)) + 4;

        let nextOrbIndex = orbCount;
        let castGeneration = 0;
        let activeCastGen = 0;
        let activeBurstOrbsLaunched = 0;
        let stormActive = false;
        let stormEndTick = 0;
        let stormCapTick = 0;
        let pendingPreStormHits = 0;

        const applyOverdriveEffects = (tank: TankBody, remainingTicks: number) => {
            if (remainingTicks <= 0) return;
            const durationSec = remainingTicks / SERVER_TPS;
            if (overdriveDamageBonus > 0) {
                tank.applyEffect("damage_boost", {
                    durationSec,
                    amount: overdriveDamageBonus,
                    sourceKey: TYPHON_OVERDRIVE_SOURCE_KEY,
                });
            }
            if (overdriveSpeedBonus > 0) {
                tank.applyEffect("speed", {
                    durationSec,
                    amount: overdriveSpeedBonus,
                    sourceKey: TYPHON_OVERDRIVE_SOURCE_KEY,
                });
            }
        };

        const clearOverdrive = (tank: TankBody, nowTick: number) => {
            castGeneration += 1;
            activeCastGen = 0;
            activeBurstOrbsLaunched = 0;
            stormActive = false;
            stormEndTick = 0;
            stormCapTick = 0;
            pendingPreStormHits = 0;
            tank.effects.removeDamageBoostBySourceKey(TYPHON_OVERDRIVE_SOURCE_KEY, nowTick);
            tank.effects.removeSpeedBySourceKey(TYPHON_OVERDRIVE_SOURCE_KEY, nowTick);
        };

        const startOverdrive = (tank: TankBody, nowTick: number) => {
            if (
                activeBurstOrbsLaunched <= 0 ||
                !Entity.exists(tank) ||
                tank.deletionAnimation ||
                tank.healthData.values.health <= 0.0001 ||
                tank.effects.summary.isPacified
            ) {
                pendingPreStormHits = 0;
                return;
            }
            const initialTicks = Math.min(
                overdriveMaxTicks,
                overdriveBaseTicks + pendingPreStormHits * overdriveExtendTicks
            );
            pendingPreStormHits = 0;
            stormActive = true;
            stormCapTick = nowTick + overdriveMaxTicks;
            stormEndTick = nowTick + initialTicks;
            applyOverdriveEffects(tank, initialTicks);
            if (tank.coreTemper >= 2 && tank.shieldProvider instanceof EnergyArcShield) {
                tank.shieldProvider.restoreRatio(tank.temperVal(0, 0.5, 2), nowTick);
            }
        };

        const handleOrbLanded = (orbCastGen: number, tank: TankBody, hitTick: number) => {
            if (orbCastGen !== activeCastGen) return;
            if (!Entity.exists(tank) || tank.deletionAnimation || tank.healthData.values.health <= 0.0001) {
                return;
            }
            if (!stormActive) {
                // Point-blank hit landed before the final orb fired; fold into storm duration on launch.
                pendingPreStormHits += 1;
                return;
            }
            // If Overload Storm already expired (or was stripped), a late orb hit must NOT extend or restart it.
            if (hitTick >= stormEndTick) {
                stormActive = false;
                return;
            }
            if (
                tank.effects.getRemainingTicks("damage_boost", hitTick) <= 0 &&
                tank.effects.getRemainingTicks("speed", hitTick) <= 0
            ) {
                stormActive = false;
                return;
            }
            if (overdriveExtendTicks <= 0 || stormEndTick >= stormCapTick) return;

            stormEndTick = Math.min(stormCapTick, stormEndTick + overdriveExtendTicks);
            applyOverdriveEffects(tank, stormEndTick - hitTick);
        };

        const fireOrb = (ctx: ActiveAbilityContext, orbCastGen: number) => {
            const tank = ctx.tank;
            if (tank.effects.summary.isPacified) return;
            if (!Entity.exists(tank) || tank.deletionAnimation || tank.healthData.values.health <= 0.0001) {
                return;
            }
            const tx = tank.positionData.values.x;
            const ty = tank.positionData.values.y;
            const dx = ctx.aimX - tx;
            const dy = ctx.aimY - ty;
            const launchAngle = Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : tank.positionData.values.angle;
            const spawnDist = tank.physicsData.values.size + 12;
            const sx = tx + Math.cos(launchAngle) * spawnDist;
            const sy = ty + Math.sin(launchAngle) * spawnDist;

            const orbConfig: SkillProjectileConfig = {
                ownerTank: tank,
                x: sx,
                y: sy,
                angleRad: launchAngle,
                speedPerTick: orbSpeedPerTick,
                lifeTicks: orbSafetyLifeTicks,
                maxRange: orbRange,
                health: orbHealth,
                radius: TYPHON_ORB_RADIUS,
                sides: 1,
                color: Color.EmblemViolet,
                borderWidth: 5.5,
                hitDamage: orbDamage,
                mobDamageFactor,
                passThroughShapes: true,
                hitTanksOnly: true,
                homing: {
                    maxTurnRadPerTick: orbTurnRadPerTick,
                    coneHalfAngleRad: orbLockHalfAngleRad,
                    range: orbRange,
                    tanksOnly: true,
                    excludeShapes: true,
                },
                onHit: ({ target, projectile }) => {
                    const sourceActor = projectile.toCombatActorRef();
                    target.applyEffect("emp", {
                        durationSec: empSec,
                        sourceActor,
                        isSkill: true,
                    });
                    target.applyEffect("suppression", {
                        durationSec: suppressionSec,
                        amount: suppressionRatio,
                        sourceKey: TYPHON_BLACKOUT_SOURCE_KEY,
                        sourceActor,
                        isSkill: true,
                    });
                    target.applyEffect("lockdown", {
                        durationSec: lockdownSecPerHit,
                        sourceActor,
                        isSkill: true,
                    });
                    if (tank.coreTemper >= 4) {
                        target.applyElementalResistanceShred(
                            tank.temperVal(0, 0.18, 4),
                            Math.round(5 * SERVER_TPS),
                            tank.game.tick,
                        );
                    }
                    tank.game.emitVisualEvent?.({
                        kind: VisualEventKind.BlinkFlash,
                        x: target.positionData.values.x,
                        y: target.positionData.values.y,
                        radius: 90,
                        color: TYPHON_ORB_COLOR,
                        durationMs: 240,
                    });
                },
                onEnd: (_projectile, reason) => {
                    if (reason === "hit") {
                        handleOrbLanded(orbCastGen, tank, tank.game.tick);
                    }
                },
            };
            const orb = new SkillProjectile(orbConfig);
            activeBurstOrbsLaunched += 1;

            // Crisp bright-white inner energy core above the violet sphere
            const core = new ObjectEntity(tank.game);
            core.setParent(orb);
            core.relationsData.values.owner = orb;
            core.relationsData.values.team = orb.relationsData.values.team;
            core.physicsData.values.sides = 1;
            core.physicsData.values.size = TYPHON_ORB_CORE_RADIUS;
            core.positionData.values.x = 0;
            core.positionData.values.y = 0;
            core.styleData.values.color = Color.EmblemWhite;
            core.styleData.values.borderWidth = 3;
            core.styleData.values.flags |= StyleFlags.showsAboveParent | StyleFlags.isVisible;

            ctx.emitVisual({
                kind: VisualEventKind.BlinkFlash,
                x: sx,
                y: sy,
                radius: 65,
                color: TYPHON_ORB_COLOR,
                durationMs: 180,
            });
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onSetup(owner) {
                owner.activeKitHooks = {
                    reloadBonus: (_idx, tick) => {
                        if (!stormActive || owner.coreTemper < 6) return 0;
                        if (tick >= stormEndTick) {
                            stormActive = false;
                            return 0;
                        }
                        return owner.temperVal(0, 0.2, 6);
                    },
                };
            },

            onActivate(ctx) {
                clearOverdrive(ctx.tank, ctx.tick);
                castGeneration += 1;
                activeCastGen = castGeneration;
                nextOrbIndex = 0;
                fireOrb(ctx, activeCastGen);
                nextOrbIndex = 1;
                if (burstDurationTicks === 0 && nextOrbIndex >= orbCount) {
                    startOverdrive(ctx.tank, ctx.tick);
                }
                return { started: true, durationTicks: burstDurationTicks };
            },

            onActiveTick(ctx, elapsedTicks) {
                while (nextOrbIndex < orbCount && elapsedTicks >= launchOffsets[nextOrbIndex]) {
                    fireOrb(ctx, activeCastGen);
                    nextOrbIndex += 1;
                }
            },

            onActiveEnd(ctx, reason) {
                // Launch the final orb right as the burst completes so cooldown (on_end) and Overload Storm
                // begin together on the last orb. Mid-burst death or manual abort stops launches and skips the buff.
                if (reason === "expired") {
                    while (nextOrbIndex < orbCount) {
                        fireOrb(ctx, activeCastGen);
                        nextOrbIndex += 1;
                    }
                    startOverdrive(ctx.tank, ctx.tick);
                } else {
                    clearOverdrive(ctx.tank, ctx.tick);
                }
                nextOrbIndex = orbCount;
            },

            onCleanup(tank) {
                nextOrbIndex = orbCount;
                clearOverdrive(tank, tank.game.tick);
                tank.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler {
        const p = def.params;
        const baseArcDeg = p.arcHalfAngleDeg ?? 75;
        const arcHalfAngleDeg =
            tank && tank.coreTemper >= 6 ? tank.temperVal(baseArcDeg, 95, 6) : baseArcDeg;
        const halfArcRad = (arcHalfAngleDeg * Math.PI) / 180;
        const radiusMultiplier = p.radiusMultiplier ?? 1.35;
        const maxShield = p.maxShield ?? 140;
        const regenDelayTicks = Math.max(1, Math.round((p.regenDelaySec ?? 2) * SERVER_TPS));
        const regenPerTick = (p.regenPerSec ?? 15) / SERVER_TPS;
        const baseBrokenSec = p.brokenRebuildSec ?? 4;
        const brokenRebuildSec =
            tank && tank.coreTemper >= 2 ? tank.temperVal(baseBrokenSec, 2.8, 2) : baseBrokenSec;
        const brokenRecoverTicks = Math.max(1, Math.round(brokenRebuildSec * SERVER_TPS));
        const baseRebuildRatio = p.rebuildRatio ?? 0.5;
        const brokenRecoverRatio =
            tank && tank.coreTemper >= 2 ? tank.temperVal(baseRebuildRatio, 0.75, 2) : baseRebuildRatio;

        let shield: EnergyArcShield | null = null;
        let ownerTank: TankBody | null = null;

        const syncHud = (view: PassiveControllerView) => {
            if (!shield) return;
            const cur = shield.currentHealth;
            const maxShieldInt = Math.max(1, Math.round(shield.config.maxHealth));
            // Guard IEEE-754 accumulation (e.g. 40 + 25 * 0.28 = 47.000000000000014 -> 47, not 48)
            const displayCharges = cur <= 1e-6 ? 0 : Math.min(maxShieldInt, Math.ceil(cur - 1e-6));
            view.setCharges(displayCharges, maxShieldInt);

            if (shield.isBrokenState) {
                view.setStatus(AbilityPassiveStatus.Cooldown);
                view.setTimer(shield.getRecoverRemainingTicks(view.tick), brokenRecoverTicks);
            } else if (shield.isFull) {
                view.setStatus(AbilityPassiveStatus.Active);
                view.setTimer(0, regenDelayTicks);
            } else {
                const delayRem = shield.getRegenDelayRemainingTicks(view.tick);
                view.setStatus(AbilityPassiveStatus.Active);
                view.setTimer(delayRem, regenDelayTicks);
            }
        };

        return {
            onSetup(view) {
                ownerTank = view.tank;
                shield = new EnergyArcShield({
                    ownerTank: view.tank,
                    radiusMultiplier,
                    halfArcRad,
                    maxHealth: maxShield * view.tank.skillHealth,
                    regenDelayTicks,
                    regenPerTick: regenPerTick * view.tank.skillHealth,
                    brokenRecoverTicks,
                    brokenRecoverRatio,
                    onStateChanged: (nowTick) => {
                        if (!ownerTank) return;
                        syncHud(ownerTank.passiveController.createView(nowTick));
                    },
                });
                view.tank.shieldProvider = shield;
                syncHud(view);
            },

            onTick(view) {
                if (!shield) return;
                const wasBroken = shield.isBrokenState;
                shield.tick(view.tick, view.empSuppressed);
                shield.syncPositions();
                if (wasBroken && !shield.isBrokenState) {
                    view.markTriggered();
                }
                syncHud(view);
            },

            onCleanup(tank) {
                if (shield) {
                    shield.onOwnerDestroyed();
                    if (tank.shieldProvider === shield) {
                        tank.shieldProvider = null;
                    }
                    shield = null;
                }
                ownerTank = null;
            },
        };
    },
};
