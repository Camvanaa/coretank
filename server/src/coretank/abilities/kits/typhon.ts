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
import { SkillProjectile } from "../../deployables";
import { EnergyArcShield } from "../../shields";
import type {
    ActiveAbilityContext,
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const TYPHON_BLACKOUT_SOURCE_KEY = "typhon_blackout";
const TYPHON_ORB_COLOR = 0xc278ff;
const TYPHON_ORB_RADIUS = 15;
const TYPHON_ORB_CORE_RADIUS = 6.5;

/**
 * Typhon (`提丰`) CoreKit (docs/plan/04-cores.md):
 *
 * - Active · Blackout (`断电`, press; 14s cooldown starting on_end when the 3rd orb launches):
 *   - Fires 3 homing energy orbs at 0.15s intervals (tick offsets 0, 4, 8 at 25 TPS), each aimed
 *     along the cursor direction at its moment of launch.
 *   - Orb stats: fixed 35 u/tick speed, 1500 exact travel range, 10 HP (interceptable by bullets,
 *     blocked by enemy shields), max turn 3 deg/tick locking onto the nearest enemy tank (including
 *     Phantom Decoy) within +-20 deg of current flight direction.
 *   - Each hit deals fixed 12 damage (does not scale with bullet stats) and applies EMP (4s),
 *     Suppression 40% (4s), and Lockdown 1s (extends up to 3s max, followed by 2s immunity).
 *   - Mid-volley EMP does not cancel remaining orbs; launching orbs does NOT count as weapon fire.
 *
 * - Passive · Energy Shield (`能量护盾`):
 *   - Frontal +-40 deg circular arc at 1.35x hull radius, 70 shield HP, tracking tank aim direction.
 *   - Blocks enemy projectiles & drones while allied/own projectiles pass through cleanly.
 *   - Regenerates 7 HP/s after 3s without the shield itself absorbing an enemy projectile (side
 *     body hits do not reset shield regen); when broken, recovers at 50% (35 HP) after 6s.
 *   - During EMP: intact shield stays active and blocks shots, but stops regenerating; broken
 *     recovery that comes due during EMP is deferred until EMP ends.
 */
export const TyphonKit: CoreKit = {
    coreId: "typhon",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const p = def.params;
        const orbCount = Math.max(1, Math.round(p.orbCount ?? 3));
        const orbIntervalSec = p.orbIntervalSec ?? 0.15;
        const orbSpeedPerTick = p.orbSpeedPerTick ?? 35;
        const orbRange = p.orbRange ?? 1500;
        const orbTurnRadPerTick = ((p.orbTurnDegPerTick ?? 3) * Math.PI) / 180;
        const orbLockHalfAngleRad = ((p.orbLockHalfAngleDeg ?? 20) * Math.PI) / 180;
        const orbHealth = p.orbHealth ?? 10;
        const orbDamage = p.orbDamage ?? 12;
        const empSec = p.empSec ?? 4;
        const suppressionRatio = p.suppressionRatio ?? 0.4;
        const suppressionSec = p.suppressionSec ?? 4;
        const lockdownSecPerHit = p.lockdownSecPerHit ?? 1;

        // Deterministic launch offsets in server ticks: [0, 4, 8] for 3 orbs @ 0.15s (25 TPS)
        const launchOffsets: number[] = [];
        for (let i = 0; i < orbCount; i++) {
            launchOffsets.push(Math.round(i * orbIntervalSec * SERVER_TPS));
        }
        const burstDurationTicks = launchOffsets[launchOffsets.length - 1] ?? 0;
        const orbSafetyLifeTicks = Math.ceil(orbRange / Math.max(1, orbSpeedPerTick)) + 4;

        let nextOrbIndex = orbCount;

        const fireOrb = (ctx: ActiveAbilityContext) => {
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

            const orb = new SkillProjectile({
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
                    tank.game.emitVisualEvent?.({
                        kind: VisualEventKind.BlinkFlash,
                        x: target.positionData.values.x,
                        y: target.positionData.values.y,
                        radius: 90,
                        color: TYPHON_ORB_COLOR,
                        durationMs: 240,
                    });
                },
            });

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

            onActivate(ctx) {
                nextOrbIndex = 0;
                fireOrb(ctx);
                nextOrbIndex = 1;
                return { started: true, durationTicks: burstDurationTicks };
            },

            onActiveTick(ctx, elapsedTicks) {
                while (nextOrbIndex < orbCount && elapsedTicks >= launchOffsets[nextOrbIndex]) {
                    fireOrb(ctx);
                    nextOrbIndex += 1;
                }
            },

            onActiveEnd(ctx, reason) {
                // Launch the final orb right as the burst completes so cooldown (on_end) begins on the 3rd orb.
                // Do not launch remaining orbs if interrupted by owner death.
                if (reason === "expired") {
                    while (nextOrbIndex < orbCount) {
                        fireOrb(ctx);
                        nextOrbIndex += 1;
                    }
                }
                nextOrbIndex = orbCount;
            },

            onCleanup() {
                nextOrbIndex = orbCount;
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const p = def.params;
        const arcHalfAngleDeg = p.arcHalfAngleDeg ?? 40;
        const halfArcRad = (arcHalfAngleDeg * Math.PI) / 180;
        const radiusMultiplier = p.radiusMultiplier ?? 1.35;
        const maxShield = p.maxShield ?? 70;
        const regenDelayTicks = Math.max(1, Math.round((p.regenDelaySec ?? 3) * SERVER_TPS));
        const regenPerTick = (p.regenPerSec ?? 7) / SERVER_TPS;
        const brokenRecoverTicks = Math.max(1, Math.round((p.brokenRebuildSec ?? 6) * SERVER_TPS));
        const brokenRecoverRatio = p.rebuildRatio ?? 0.5;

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
