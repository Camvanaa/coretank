import {
    AbilityPassiveStatus,
    TetherKind,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { CameraFlags, EntityTags } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import type LivingEntity from "../../../Entity/Live";
import type TankBody from "../../../Entity/Tank/TankBody";
import { findSpatialAutoAimTarget } from "../../vision";
import type {
    ActiveAbilityContext,
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const PATHFINDER_TRACK_SOURCE_KEY = "pathfinder_track";
const PATHFINDER_WEAKEN_SOURCE_KEY = "pathfinder_weaken";
/** Golden crosshair / bullseye tint matching Pathfinder's core emblem (`EmblemGold = 0xFFD84D`). */
const PATHFINDER_LOCK_COLOR = 0xffd84d;
const PATHFINDER_REWARD_COLOR = 0x3ee68a;

const pathfinderBountyBridge = new WeakMap<
    TankBody,
    (victim: LivingEntity, appliedTick: number, trackDurationTicks: number) => void
>();

/**
 * Checks whether `target` falls within `tank`'s current 1920x1080 reference screen rectangle
 * (using the tank's camera FOV and center, matching Client.ts & Camera.ts).
 */
export function isTargetInTankScreen(tank: TankBody, target: LivingEntity): boolean {
    const camValues = tank.cameraEntity?.cameraData?.values;
    const fov = camValues && camValues.FOV > 0 ? camValues.FOV : 0.442;
    const usesCamCoords = camValues && (camValues.flags & CameraFlags.usesCameraCoords) !== 0;
    const camX = usesCamCoords ? camValues.cameraX : tank.positionData.values.x;
    const camY = usesCamCoords ? camValues.cameraY : tank.positionData.values.y;

    const halfW = 960 / fov;
    const halfH = 540 / fov;
    const targetRadius = Math.max(0, target.physicsData.values.size);
    const dx = Math.abs(target.positionData.values.x - camX);
    const dy = Math.abs(target.positionData.values.y - camY);
    return dx <= halfW + targetRadius && dy <= halfH + targetRadius;
}

function healTankByRatio(tank: TankBody, ratio: number): number {
    if (!Entity.exists(tank) || tank.deletionAnimation || tank.healthData.values.health <= 0.0001) {
        return 0;
    }
    const maxHp = tank.healthData.values.maxHealth;
    if (maxHp <= 0 || ratio <= 0) return 0;
    const regenMul = tank.effects.summary.regenMul;
    const amount = maxHp * ratio * regenMul;
    if (amount <= 0) return 0;
    const before = tank.healthData.values.health;
    const after = Math.min(maxHp, before + amount);
    tank.healthData.health = after;
    return after - before;
}

/**
 * Pathfinder (`探路者`) CoreKit (docs/plan/04-cores.md):
 *
 * - Active · Track (`追踪`, press; 14s cooldown from end of 0.5s lock-on):
 *   - Selects the enemy tank (or Phantom Decoy) within `1600` center-to-center distance that is
 *     closest to the mouse cursor, passes `canAutoAimTarget` (stealth <= 150, blinded cannot lock),
 *     AND is inside Pathfinder's current viewport rectangle. If none exists, returns `started: false`
 *     (no cooldown, spawn protection preserved).
 *   - Channels a `0.5s` (`13` ticks) lock-on telegraph via `TetherKind.PathfinderLock` (target sees
 *     lock-on warning even if Pathfinder is off-screen/stealthed, without revealing hidden Pathfinder).
 *   - If target moves > `2000` units away or dies/vanishes during the `0.5s` delay: lock fails and
 *     refunds `50%` of the 14s cooldown (`7s` remaining).
 *   - On lock completion: applies `2s` Lockdown and `6s` Track (`+30%` vulnerability). If the real
 *     enemy tank dies within `6s` (Phantom Decoys excluded), Pathfinder and every living ally who
 *     damaged it within `6s` heal `25%` max HP (respecting Rust) and gain `+1` Hunter stack
 *     (`+5%` dmg, `+3%` speed, max 6 stacks, persists until death).
 *
 * - Passive · Weaken (`衰弱`):
 *   - `3` charges, each recovering every `7s` (`175` ticks) even while EMP'd.
 *   - Taking non-poison damage from an enemy whose owning tank is strictly beyond `900` units away
 *     (center-to-center) consumes 1 charge and applies `30%` Suppression (`4s`) to that attacker.
 *   - Triggering is suppressed during EMP via `PassiveController.onDamaged`, while charge recharge continues.
 */
export const PathfinderKit: CoreKit = {
    coreId: "pathfinder",

    createActive(def: ActiveSkillDef, tank?: TankBody): ActiveAbilityHandler {
        const p = def.params;
        const acquireRange = p.acquireRange ?? 1600;
        const baseLockDelay = p.lockDelaySec ?? 0.5;
        const lockDelaySec = tank && tank.coreTemper >= 1 ? tank.temperVal(baseLockDelay, 0.3, 1) : baseLockDelay;
        const lockDelayTicks = Math.max(1, Math.round(lockDelaySec * SERVER_TPS));
        const breakRange = p.breakRange ?? 2000;
        const breakRangeSq = breakRange * breakRange;
        const failCooldownRefundRatio = p.failCooldownRefundRatio ?? 0.5;
        const lockdownSec = p.lockdownSec ?? 2;
        const trackSec = p.trackSec ?? 6;
        const baseVuln = p.vulnerabilityBonus ?? 0.3;
        const vulnerabilityBonus = tank && tank.coreTemper >= 6 ? tank.temperVal(baseVuln, 0.42, 6) : baseVuln;
        const killAssistWindowTicks = Math.max(1, Math.round((p.killAssistWindowSec ?? 6) * SERVER_TPS));
        const killHealRatio = p.killHealRatio ?? 0.25;
        const hunterStacksOnKill = Math.max(1, Math.round(p.hunterStacksOnKill ?? 1));

        let lockedTarget: LivingEntity | null = null;

        const isLockTargetStillValid = (tank: TankBody, target: LivingEntity | null): target is LivingEntity => {
            if (!target) return false;
            if (tank.effects.summary.isPacified || tank.game.arena.domeGrid?.between(tank.positionData.values, target.positionData.values)) return false;
            if (!Entity.exists(target) || target.hash === 0 || target.deletionAnimation) return false;
            if (target.healthData.values.health <= 0.0001) return false;
            if (!target.isPhysical || target.physicsData.values.sides === 0) return false;
            const myTeam = tank.relationsData.values.team;
            if (myTeam !== null && target.relationsData.values.team === myTeam) return false;

            const dx = target.positionData.values.x - tank.positionData.values.x;
            const dy = target.positionData.values.y - tank.positionData.values.y;
            if (dx * dx + dy * dy > breakRangeSq) return false;
            return true;
        };

        const clearLockTether = (tank: TankBody) => {
            lockedTarget = null;
            tank.game.removeTether?.(tank, TetherKind.PathfinderLock);
        };

        const attachTrackKillBounty = (pathfinder: TankBody, victim: LivingEntity, appliedTick: number) => {
            // Player tanks and Expedition mobs grant the bounty (Phantom Decoys do NOT count as tank death)
            if (!victim.isTankLikeTarget() || !victim.countsAsKill()) return;

            const pathfinderTeam = pathfinder.relationsData.values.team;
            const watcherKey = `${PATHFINDER_TRACK_SOURCE_KEY}:${pathfinder.toCombatActorRef().actorKey}`;
            const expiresTick = appliedTick + killAssistWindowTicks;

            victim.setKillWatcher(watcherKey, (deadVictim, attribution, killTick) => {
                if (killTick > expiresTick) return;

                const rewardedIds = new Set<number>();
                const rewardRecipient = (recipient: TankBody | null | undefined) => {
                    if (!recipient || !Entity.exists(recipient) || recipient.deletionAnimation) return;
                    if (recipient.healthData.values.health <= 0.0001) return;
                    if (rewardedIds.has(recipient.id)) return;
                    rewardedIds.add(recipient.id);

                    healTankByRatio(recipient, killHealRatio);
                    recipient.applyEffect("hunter", {
                        amount: hunterStacksOnKill,
                        sourceActor: pathfinder.toCombatActorRef(),
                        isSkill: true,
                    });
                    recipient.game.emitVisualEvent?.({
                        kind: VisualEventKind.BlinkFlash,
                        x: recipient.positionData.values.x,
                        y: recipient.positionData.values.y,
                        radius: 85,
                        color: PATHFINDER_REWARD_COLOR,
                        durationMs: 280,
                    }, undefined, undefined, undefined, recipient);
                };

                // 1. Pathfinder itself always receives the reward if alive
                rewardRecipient(pathfinder);

                // 2. Every living ally on Pathfinder's team who damaged the tracked victim within 6s
                if (pathfinderTeam !== null) {
                    const recent = deadVictim.damageHistory.getRecentAttackers(
                        deadVictim.toCombatActorRef().actorKey,
                        deadVictim.relationsData.values.team,
                        killTick,
                        killAssistWindowTicks
                    );
                    for (let i = 0; i < recent.length; i++) {
                        const ally = recent[i].ownerTank;
                        if (ally && ally.relationsData.values.team === pathfinderTeam) {
                            rewardRecipient(ally);
                        }
                    }
                    const killerTank = attribution.killer?.ownerTank;
                    if (killerTank && killerTank.relationsData.values.team === pathfinderTeam) {
                        rewardRecipient(killerTank);
                    }
                }
            });
        };

        const completeLock = (ctx: ActiveAbilityContext, target: LivingEntity) => {
            const tank = ctx.tank;
            const sourceActor = tank.toCombatActorRef();
            target.applyEffect("lockdown", {
                durationSec: lockdownSec,
                sourceActor,
                isSkill: true,
            });
            const tracked = target.applyEffect("track", {
                durationSec: trackSec,
                amount: vulnerabilityBonus,
                sourceKey: PATHFINDER_TRACK_SOURCE_KEY,
                sourceActor,
                isSkill: true,
            });
            if (tracked.applied) {
                attachTrackKillBounty(tank, target, ctx.tick);
                if (tank.coreTemper >= 2) {
                    pathfinderBountyBridge.get(tank)?.(
                        target,
                        ctx.tick,
                        Math.max(1, Math.round(trackSec * SERVER_TPS)),
                    );
                }
            }

            ctx.emitVisual({
                kind: VisualEventKind.BlinkFlash,
                x: target.positionData.values.x,
                y: target.positionData.values.y,
                radius: 105,
                color: PATHFINDER_LOCK_COLOR,
                durationMs: 280,
            });
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onSetup(owner) {
                owner.effects.hunterMaxOverride = owner.coreTemper >= 6 ? 8 : 0;
                if (owner.coreTemper >= 1 && owner.effects.summary.hunterStacks === 0) {
                    owner.applyEffect("hunter", {
                        amount: 1,
                        sourceActor: owner.toCombatActorRef(),
                        isSkill: true,
                    });
                }
            },

            onActivate(ctx) {
                const tank = ctx.tank;
                const candidate = findSpatialAutoAimTarget(tank, tank.positionData.values, acquireRange, {
                    tanksOnly: true,
                    sortOrigin: { x: ctx.aimX, y: ctx.aimY },
                    isNewTarget: true,
                    extraFilter: (cand) => isTargetInTankScreen(tank, cand),
                });
                if (!candidate) {
                    // No lockable enemy in 1600 & screen -> do not cast or spend cooldown
                    return { started: false };
                }

                lockedTarget = candidate;
                tank.game.setTether?.(tank, candidate, TetherKind.PathfinderLock, PATHFINDER_LOCK_COLOR);

                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: tank.positionData.values.x,
                    y: tank.positionData.values.y,
                    radius: 80,
                    color: PATHFINDER_LOCK_COLOR,
                    durationMs: 200,
                });

                return { started: true, durationTicks: lockDelayTicks };
            },

            onActiveTick(ctx) {
                if (!isLockTargetStillValid(ctx.tank, lockedTarget)) {
                    clearLockTether(ctx.tank);
                    ctx.refundCooldown(failCooldownRefundRatio);
                    ctx.endActive("manual");
                }
            },

            onActiveEnd(ctx, reason) {
                const target = lockedTarget;
                clearLockTether(ctx.tank);
                if (reason !== "expired") return;

                if (!Entity.exists(ctx.tank) || ctx.tank.deletionAnimation || ctx.tank.healthData.values.health <= 0.0001) {
                    return;
                }
                if (!isLockTargetStillValid(ctx.tank, target)) {
                    ctx.refundCooldown(failCooldownRefundRatio);
                    return;
                }
                completeLock(ctx, target);
            },

            onCleanup(tank) {
                clearLockTether(tank);
            },
        };
    },

    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler {
        const p = def.params;
        const maxCharges = Math.max(1, Math.round(def.charges ?? 3));
        const baseRecoverSec = def.chargeRecoverSec ?? 7;
        const chargeRecoverSec =
            tank && tank.coreTemper >= 4 ? tank.temperVal(baseRecoverSec, 5.5, 4) : baseRecoverSec;
        const chargeRecoverTicks = Math.max(1, Math.round(chargeRecoverSec * SERVER_TPS));
        const baseMinRange = p.minAttackerRange ?? 900;
        const minAttackerRange =
            tank && tank.coreTemper >= 4 ? tank.temperVal(baseMinRange, 650, 4) : baseMinRange;
        const minAttackerRangeSq = minAttackerRange * minAttackerRange;
        const baseSupp = p.suppressionRatio ?? 0.3;
        const suppressionRatio =
            tank && tank.coreTemper >= 4
                ? Math.min(0.75, tank.temperVal(baseSupp, baseSupp * (0.4 / 0.3), 4))
                : baseSupp;
        const suppressionSec = p.suppressionSec ?? 4;

        let charges = maxCharges;
        let nextChargeTick = 0;
        /** Entities (bullets, drones, minions, traps, skill projectiles, etc.) that have already triggered Weaken once. */
        const triggeredSources = new Set<LivingEntity>();
        interface EarlyBountyWatch {
            readonly target: LivingEntity;
            readonly startHp: number;
            readonly stepHp: number;
            granted: number;
            readonly expiresTick: number;
        }
        const earlyBounties = new Map<number, EarlyBountyWatch>();

        const pruneTriggeredSources = () => {
            if (triggeredSources.size === 0) return;
            for (const src of triggeredSources) {
                if (!Entity.exists(src)) {
                    triggeredSources.delete(src);
                }
            }
        };

        const tickEarlyBounties = (owner: TankBody, nowTick: number) => {
            if (earlyBounties.size === 0 || owner.coreTemper < 2) return;
            for (const [id, entry] of earlyBounties) {
                if (
                    nowTick > entry.expiresTick ||
                    entry.granted >= 2 ||
                    !Entity.exists(entry.target) ||
                    entry.target.deletionAnimation ||
                    entry.target.healthData.values.health <= 0.0001
                ) {
                    earlyBounties.delete(id);
                    continue;
                }
                const curHp = entry.target.healthData.values.health;
                while (entry.granted < 2 && curHp <= entry.startHp - (entry.granted + 1) * entry.stepHp + 1e-4) {
                    entry.granted += 1;
                    owner.applyEffect("hunter", {
                        amount: 1,
                        sourceActor: owner.toCombatActorRef(),
                        isSkill: true,
                    });
                }
                if (entry.granted >= 2) {
                    earlyBounties.delete(id);
                }
            }
        };

        const syncHud = (view: PassiveControllerView) => {
            view.setCharges(charges, maxCharges);
            if (charges >= maxCharges) {
                view.setStatus(AbilityPassiveStatus.Ready);
                view.setTimer(0, chargeRecoverTicks);
            } else {
                const rem = nextChargeTick > view.tick ? nextChargeTick - view.tick : 0;
                view.setStatus(charges > 0 ? AbilityPassiveStatus.Active : AbilityPassiveStatus.Cooldown);
                view.setTimer(rem, chargeRecoverTicks);
            }
        };

        return {
            onSetup(view) {
                charges = maxCharges;
                nextChargeTick = 0;
                triggeredSources.clear();
                earlyBounties.clear();
                const owner = view.tank;
                owner.effects.hunterMaxOverride = owner.coreTemper >= 6 ? 8 : 0;
                owner.passiveKitHooks = {
                    reloadBonus: () =>
                        owner.coreTemper >= 6 && owner.effects.summary.hunterStacks >= 8
                            ? owner.temperVal(0, 0.18, 6)
                            : 0,
                };
                pathfinderBountyBridge.set(owner, (victim, appliedTick, trackDurationTicks) => {
                    if (owner.coreTemper < 2 || !victim.isTankLikeTarget() || victim.isDummy() || !victim.countsAsKill()) {
                        return;
                    }
                    const maxHp = victim.healthData.values.maxHealth;
                    if (maxHp <= 0) return;
                    const isBoss =
                        victim.isExpeditionBoss() ||
                        victim.isSuperMob() ||
                        (victim.entityTags & EntityTags.isBoss) !== 0;
                    const stepRatio = isBoss ? 0.06 : owner.temperVal(0.35, 0.2, 2);
                    const stepHp = Math.max(1, maxHp * stepRatio);
                    earlyBounties.set(victim.id, {
                        target: victim,
                        startHp: victim.healthData.values.health,
                        stepHp,
                        granted: 0,
                        expiresTick: appliedTick + trackDurationTicks,
                    });
                });
                syncHud(view);
            },

            onTick(view) {
                pruneTriggeredSources();
                tickEarlyBounties(view.tank, view.tick);
                if (view.noCooldown && (charges < maxCharges || nextChargeTick > 0)) {
                    charges = maxCharges;
                    nextChargeTick = 0;
                    syncHud(view);
                    return;
                }
                // Recharge continues normally even while EMP'd (04-cores.md: 电磁脉冲期间不触发，但充能照常恢复)
                if (charges < maxCharges && nextChargeTick > 0 && view.tick >= nextChargeTick) {
                    while (charges < maxCharges && nextChargeTick > 0 && view.tick >= nextChargeTick) {
                        charges += 1;
                        if (charges < maxCharges) {
                            nextChargeTick += chargeRecoverTicks;
                        } else {
                            nextChargeTick = 0;
                        }
                    }
                }
                syncHud(view);
            },

            onResetCooldown(view) {
                if (charges < maxCharges || nextChargeTick > 0) {
                    charges = maxCharges;
                    nextChargeTick = 0;
                    syncHud(view);
                }
            },

            onDamaged(view, event) {
                // Poison never triggers Weaken; EMP suppression is already enforced by PassiveController.onDamaged
                if (event.isPoison || event.amount <= 0 || charges <= 0) return;

                // Each projectile or unit triggers Weaken at most once across its lifetime (docs/plan/04-cores.md)
                const source = event.source;
                if (source && triggeredSources.has(source)) return;

                const tank = view.tank;
                // Resolve the owning attacker (bullets, drones, deployables all resolve to their owner tank or mob)
                let attackerTank: LivingEntity | null = event.sourceActor?.ownerTank ?? null;
                if (!attackerTank && source) {
                    const resolved = source.resolveCombatOwnerLiving() ?? source;
                    if (resolved.isTankLikeTarget()) attackerTank = resolved;
                }
                if (!attackerTank || attackerTank === tank) return;
                if (tank.game.arena.domeGrid?.between(tank.positionData.values, attackerTank.positionData.values)) return;
                if (!Entity.exists(attackerTank) || attackerTank.deletionAnimation || attackerTank.healthData.values.health <= 0.0001) {
                    return;
                }
                const myTeam = tank.relationsData.values.team;
                if (myTeam !== null && attackerTank.relationsData.values.team === myTeam) return;

                // Strictly beyond minAttackerRange center-to-center distance (`900 以外` / T4 `650 以外`)
                const dx = attackerTank.positionData.values.x - tank.positionData.values.x;
                const dy = attackerTank.positionData.values.y - tank.positionData.values.y;
                if (dx * dx + dy * dy <= minAttackerRangeSq) return;

                const res = attackerTank.applyEffect("suppression", {
                    durationSec: suppressionSec,
                    amount: suppressionRatio,
                    sourceKey: PATHFINDER_WEAKEN_SOURCE_KEY,
                    sourceActor: tank.toCombatActorRef(),
                    isSkill: true,
                });
                if (!res.applied) return;

                if (source && Entity.exists(source)) {
                    triggeredSources.add(source);
                }

                if (view.noCooldown) {
                    charges = maxCharges;
                    nextChargeTick = 0;
                } else {
                    charges = Math.max(0, charges - 1);
                    if (nextChargeTick === 0) {
                        nextChargeTick = event.tick + chargeRecoverTicks;
                    }
                }
                view.markTriggered();
                syncHud(view);
            },

            onCleanup(owner) {
                charges = maxCharges;
                nextChargeTick = 0;
                triggeredSources.clear();
                earlyBounties.clear();
                pathfinderBountyBridge.delete(owner);
                owner.passiveKitHooks = null;
                owner.effects.hunterMaxOverride = 0;
            },
        };
    },
};
