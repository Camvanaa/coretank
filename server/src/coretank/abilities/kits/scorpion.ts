import {
    AbilityPassiveStatus,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import type { Affinity } from "../../../../../shared/src/catalog/affinities";
import { tps as SERVER_TPS } from "../../../config";
import { Color, EntityTags, StyleFlags } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import type LivingEntity from "../../../Entity/Live";
import ObjectEntity from "../../../Entity/Object";
import type TankBody from "../../../Entity/Tank/TankBody";
import { computeSettledDamage } from "../../damage";
import { Deployable, type DeployableEndReason } from "../../deployables";
import { computeHitReactionSplits, evaluateElementHit, settleElementEvents } from "../../elementCombat";
import { healTank } from "../../heal";
import { findSpatialAutoAimTarget } from "../../vision";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
} from "../types";

const SCORPION_COLOR = 0x3ee68a;
const SCORPION_BUFF_KEY = "scorpion_backstab_buff";
const SCORPION_DEATHMARK_KEY = "scorpion_deathmark";
const SCORPION_RUST_KEY = "scorpion_rust";

const STINGER_AFFINITY: Affinity = Object.freeze({
    element: "grass",
    units: 1,
    group: "skill:scorpion_stinger",
    ticks: 25,
    hits: 2,
    blunt: false,
});

/** Per-tank T6 omnidirectional Expose Weakness deadline tick. */
const scorpionOmniUntilMap = new WeakMap<TankBody, number>();

function shortestAngleDiff(a: number, b: number): number {
    let diff = (b - a) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    else if (diff < -Math.PI) diff += Math.PI * 2;
    return Math.abs(diff);
}

class ScorpionBeacon extends Deployable {
    public constructor(
        ownerTank: TankBody,
        x: number,
        y: number,
        onDestroyed?: (deployable: Deployable, reason: DeployableEndReason) => void,
    ) {
        super({
            ownerTank,
            x,
            y,
            angleRad: 0,
            radius: 24,
            health: ownerTank.skillHealth,
            lifeTicks: null,
            sides: 4,
            color: ownerTank.styleData.values.color,
            borderWidth: 5.5,
            collisionMode: "none",
            collisionDamage: 0,
            pushFactor: 0,
            absorbtionFactor: 0,
            targetableByAutoAim: false,
            autoAimPriority: 0,
            showHealthbar: false,
            countTowardCap: true,
            onDestroyed,
        });
        this.damageReduction = 0;

        const core = new ObjectEntity(this.game);
        core.setParent(this);
        core.relationsData.values.owner = this;
        core.relationsData.values.team = this.relationsData.values.team;
        core.physicsData.values.sides = 4;
        core.physicsData.values.size = 13;
        core.styleData.values.color = Color.EmblemMint;
        core.styleData.values.borderWidth = 4;
        core.styleData.values.flags |= StyleFlags.isStar | StyleFlags.showsAboveParent;
    }

    protected override onDeployableTick(): void {
        this.positionData.angle += 0.08;
    }
}

export const ScorpionKit: CoreKit = {
    coreId: "scorpion",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const p = def.params;
        const baseDurationSec = p.durationSec ?? 7;
        const acquireRange = p.acquireRange ?? 1350;
        const blinkBehindDist = p.blinkBehindDist ?? 220;
        const deathmarkSec = p.deathmarkSec ?? 5;
        const baseDeathmarkVuln = p.deathmarkVuln ?? 0.25;
        const rustAmount = p.rustAmount ?? 0.3;
        const speedBonus = p.speedBonus ?? 0.35;
        const defensePoints = p.defensePoints ?? 60;
        const stingerIntervalTicks = Math.max(1, Math.round((p.stingerIntervalSec ?? 0.4) * SERVER_TPS));
        const stingerRange = p.stingerRange ?? 420;
        const stingerDamage = p.stingerDamage ?? 18;
        const mobDamageFactor = Math.max(1, p.mobDamageFactor ?? 8);

        let beacon: ScorpionBeacon | null = null;
        let markedTarget: LivingEntity | null = null;
        let markExpiresTick = 0;
        let nextStingerTick = 0;
        let refundedThisCast = false;

        const expireBeacon = (reason: DeployableEndReason) => {
            const cur = beacon;
            beacon = null;
            if (cur && !cur.isEnded) cur.expire(reason, true);
        };

        const clearBuffs = (tank: TankBody, nowTick: number) => {
            tank.effects.removeSpeedBySourceKey(SCORPION_BUFF_KEY, nowTick);
            tank.effects.removeDefenseBySourceKey(SCORPION_BUFF_KEY, nowTick);
        };

        const fireStinger = (tank: TankBody, tick: number) => {
            if (!Entity.exists(tank) || tank.deletionAnimation || tank.healthData.values.health <= 0.0001) return;
            if (tank.effects.summary.isPacified || tank.isPhased()) return;

            const origin = tank.positionData.values;
            let victim: LivingEntity | null = null;
            if (
                markedTarget &&
                Entity.exists(markedTarget) &&
                !markedTarget.deletionAnimation &&
                markedTarget.healthData.values.health > 0.0001 &&
                Math.hypot(
                    markedTarget.positionData.values.x - origin.x,
                    markedTarget.positionData.values.y - origin.y,
                ) <= stingerRange + markedTarget.physicsData.values.size
            ) {
                victim = markedTarget;
            } else {
                victim = findSpatialAutoAimTarget(tank, origin, stingerRange, {
                    tanksOnly: true,
                    excludeShapes: true,
                    isNewTarget: true,
                });
            }
            if (!victim) return;

            const sourceActor = tank.toCombatActorRef();
            const atk = tank.effects.summary;
            const mobMul = (victim.entityTags & EntityTags.isMob) !== 0 ? mobDamageFactor : 1;
            let rawDamage = stingerDamage * tank.skillDamage * mobMul * tank.damageFactor(victim, "skill") * victim.damageReduction;

            const elemHit = rawDamage > 0 && victim.canReceiveElements()
                ? evaluateElementHit(tank, victim, tick, {
                    isSkill: true,
                    isWeapon: false,
                    skillSlot: "active",
                    sourceActor,
                    affinityOverride: STINGER_AFFINITY,
                })
                : null;
            if (elemHit && elemHit.multiplier !== 1) rawDamage *= elemHit.multiplier;

            const settled = computeSettledDamage({
                rawDamage,
                attackerDamageBoost: atk.damageBoost,
                attackerSuppression: atk.suppression,
                attackerPhased: atk.isPhased,
                attackerShieldbreaker: atk.hasShieldbreaker,
                targetVulnerability: victim.effects.summary.vulnerability,
                extraVulnerability: victim.getFieldExtraVuln(tick),
                targetDefensePoints: victim.getEffectiveDefensePoints(),
                targetForcefieldReduction: victim.getForcefieldReduction(),
                targetPhased: victim.effects.summary.isPhased,
            });

            if (settled.forcefieldAbsorbed > 0 && victim.forcefieldProvider?.onAbsorb) {
                victim.forcefieldProvider.onAbsorb(settled.forcefieldAbsorbed, tick);
            }
            if (settled.finalDamage > 0) {
                victim.receiveDamage(tank, settled.finalDamage, {
                    isSkill: true,
                    isWeapon: false,
                    skillSlot: "active",
                    preMitigationDamage: settled.preMitigationDamage,
                    sourceActor,
                    damageElement: "grass",
                    dpMul: settled.dpMul,
                    reactionSplits: computeHitReactionSplits(elemHit, settled.finalDamage, 0),
                });
            }
            if (elemHit) settleElementEvents(tank.game, victim, elemHit, tick);

            if (tank.coreTemper >= 4 && Entity.exists(victim) && !victim.deletionAnimation && victim.healthData.values.health > 0.0001) {
                victim.applyEffect("cracked", {
                    durationSec: 4,
                    crackTarget: victim.isPveDefenseTarget() ? "mob" : undefined,
                    sourceActor,
                    isSkill: true,
                });
            }

            tank.game.emitVisualEvent?.({
                kind: VisualEventKind.ScorpionSting,
                x: origin.x,
                y: origin.y,
                to: { x: victim.positionData.values.x, y: victim.positionData.values.y },
                radius: Math.max(20, victim.physicsData.values.size * 0.55),
                color: SCORPION_COLOR,
                durationMs: 210,
            });
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
                maxRecasts: 1,
            },

            onSetup(owner) {
                markedTarget = null;
                markExpiresTick = 0;
                refundedThisCast = false;
                scorpionOmniUntilMap.set(owner, 0);
                owner.activeKitHooks = {
                    armorIgnoreAgainst: (_target, isWeapon, tick) => {
                        if (!isWeapon || owner.coreTemper < 6) return 0;
                        const until = scorpionOmniUntilMap.get(owner) ?? 0;
                        return tick < until ? owner.temperVal(0, 0.2, 6) : 0;
                    },
                    onKillOrBodyCount: (tick) => {
                        if (owner.coreTemper < 2 || refundedThisCast || !markedTarget || tick > markExpiresTick) return;
                        const markKey = `${SCORPION_DEATHMARK_KEY}:${owner.id}`;
                        const targetDeadOrMarked =
                            !Entity.exists(markedTarget) ||
                            markedTarget.deletionAnimation ||
                            markedTarget.healthData.values.health <= 0.0001 ||
                            markedTarget.effects.deathmarkUntil(markKey) >= tick;
                        if (!targetDeadOrMarked) return;
                        refundedThisCast = true;
                        markedTarget = null;
                        markExpiresTick = 0;
                        const refundRatio = owner.temperVal(0, 0.5, 2);
                        const trimTicks = Math.round(def.cooldownSec * refundRatio * SERVER_TPS);
                        owner.abilityController.trimCooldown(tick, trimTicks, true);
                    },
                };
            },

            canRecast() {
                return beacon !== null && !beacon.isEnded;
            },

            onActivate(ctx) {
                const self = ctx.tank;
                const target = findSpatialAutoAimTarget(self, self.positionData.values, acquireRange, {
                    tanksOnly: true,
                    sortOrigin: { x: ctx.aimX, y: ctx.aimY },
                    isNewTarget: true,
                });
                if (!target) {
                    return { started: false };
                }

                expireBeacon("manual");
                const departX = self.positionData.values.x;
                const departY = self.positionData.values.y;
                beacon = new ScorpionBeacon(self, departX, departY, (dead) => {
                    if (beacon === dead) beacon = null;
                });

                const targetFacing = target.positionData.values.angle;
                const behindAngle = targetFacing + Math.PI;
                const tx = target.positionData.values.x;
                const ty = target.positionData.values.y;
                const landX = tx + Math.cos(behindAngle) * blinkBehindDist;
                const landY = ty + Math.sin(behindAngle) * blinkBehindDist;
                const dest = self.safeBlinkTo(landX, landY, tx, ty);

                const durationSec = self.coreTemper >= 1 ? self.temperVal(baseDurationSec, 9, 1) : baseDurationSec;
                const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));
                const vuln = self.temperVal(baseDeathmarkVuln, 0.35, 2);
                const sourceActor = self.toCombatActorRef();
                const markKey = `${SCORPION_DEATHMARK_KEY}:${self.id}`;

                markedTarget = target;
                markExpiresTick = ctx.tick + Math.round(deathmarkSec * SERVER_TPS) + 5;
                refundedThisCast = false;
                target.applyEffect("deathmark", {
                    durationSec: deathmarkSec,
                    amount: vuln,
                    sourceKey: markKey,
                    sourceActor,
                    isSkill: true,
                });
                target.applyEffect("rust", {
                    durationSec: deathmarkSec,
                    amount: rustAmount,
                    sourceKey: SCORPION_RUST_KEY,
                    sourceActor,
                    isSkill: true,
                });

                self.applyEffect("speed", {
                    durationSec,
                    amount: speedBonus,
                    sourceKey: SCORPION_BUFF_KEY,
                });
                self.applyEffect("defense", {
                    durationSec,
                    amount: defensePoints,
                    sourceKey: SCORPION_BUFF_KEY,
                });
                if (self.coreTemper >= 1) {
                    self.applyEffect("invisibility", { durationSec: self.temperVal(0, 1.2, 1) });
                }
                if (self.coreTemper >= 6) {
                    scorpionOmniUntilMap.set(self, ctx.tick + Math.round(4 * SERVER_TPS));
                }

                nextStingerTick = ctx.tick + 2;

                ctx.emitVisual({
                    kind: VisualEventKind.Dash,
                    x: departX,
                    y: departY,
                    to: { x: dest.x, y: dest.y },
                    radius: self.physicsData.values.size * 0.9,
                    color: SCORPION_COLOR,
                    durationMs: 260,
                });
                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: tx,
                    y: ty,
                    radius: Math.max(85, target.physicsData.values.size * 2.1),
                    color: SCORPION_COLOR,
                    durationMs: 320,
                });

                return { started: true, durationTicks, allowRecast: true };
            },

            onActiveTick(ctx) {
                if (ctx.tick >= nextStingerTick) {
                    fireStinger(ctx.tank, ctx.tick);
                    nextStingerTick = ctx.tick + stingerIntervalTicks;
                }
            },

            onRecast(ctx) {
                if (!beacon || beacon.isEnded) return { consumed: false };
                const self = ctx.tank;
                const departX = self.positionData.values.x;
                const departY = self.positionData.values.y;
                const { x, y } = beacon.positionData.values;
                expireBeacon("manual");
                const dest = self.safeBlinkTo(x, y, x, y);

                self.effects.cleanseDebuffs(ctx.tick, "movement");
                if (self.coreTemper >= 4) {
                    const ratio = self.temperVal(0, 0.15, 4);
                    if (ratio > 0) {
                        healTank(self, self.healthData.values.maxHealth * ratio);
                    }
                }
                clearBuffs(self, ctx.tick);

                ctx.emitVisual({
                    kind: VisualEventKind.Dash,
                    x: departX,
                    y: departY,
                    to: { x: dest.x, y: dest.y },
                    radius: self.physicsData.values.size * 0.9,
                    color: SCORPION_COLOR,
                    durationMs: 260,
                });
                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: dest.x,
                    y: dest.y,
                    radius: 105,
                    color: SCORPION_COLOR,
                    durationMs: 280,
                });

                return { consumed: true, endActive: true };
            },

            onActiveEnd(ctx, reason) {
                expireBeacon(reason === "death" ? "owner_died" : "expired");
                clearBuffs(ctx.tank, ctx.tick);
                if (reason === "death") {
                    markedTarget = null;
                    markExpiresTick = 0;
                }
            },

            onCleanup(owner) {
                expireBeacon("manual");
                clearBuffs(owner, owner.game.tick);
                markedTarget = null;
                markExpiresTick = 0;
                scorpionOmniUntilMap.delete(owner);
                owner.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const p = def.params;
        const backAngleRad = ((p.backAngleDeg ?? 100) * Math.PI) / 180;
        const exposeDamageBonus = p.exposeDamageBonus ?? 0.2;
        const exposeCritChance = p.exposeCritChance ?? 0.1;

        const isExposed = (owner: TankBody, target: LivingEntity | undefined, tick: number): boolean => {
            if (!target || target === owner || target.isShield() || target.isProjectile()) return false;
            const omniUntil = scorpionOmniUntilMap.get(owner) ?? 0;
            if (owner.coreTemper >= 6 && tick < omniUntil) return true;
            const eff = target._effects;
            if (eff && (eff.getRemainingTicks("deathmark", tick) > 0 || eff.getRemainingTicks("cracked", tick) > 0)) {
                return true;
            }
            const angleToScorpion = Math.atan2(
                owner.positionData.values.y - target.positionData.values.y,
                owner.positionData.values.x - target.positionData.values.x,
            );
            return shortestAngleDiff(target.positionData.values.angle, angleToScorpion) > backAngleRad;
        };

        return {
            onSetup(view) {
                const owner = view.tank;
                owner.passiveKitHooks = {
                    damageBonusAgainst: (target, source, tick) => {
                        if (source.isSkillDamageSource()) return 0;
                        return isExposed(owner, target, tick) ? exposeDamageBonus : 0;
                    },
                    bonusCritChance: (target, tick) => {
                        if (!isExposed(owner, target, tick)) return 0;
                        const omniUntil = scorpionOmniUntilMap.get(owner) ?? 0;
                        const extra = owner.coreTemper >= 6 && tick < omniUntil ? owner.temperVal(0, 0.2, 6) : 0;
                        return exposeCritChance + extra;
                    },
                };
                view.setStatus(AbilityPassiveStatus.Active);
                view.setTimer(0, 0);
            },

            onCleanup(owner) {
                owner.passiveKitHooks = null;
            },
        };
    },
};
