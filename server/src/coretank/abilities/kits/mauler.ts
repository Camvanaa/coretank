import {
    AbilityPassiveStatus,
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
import { canHitInArea, isShot, livingInCircle } from "../area";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const MAULER_COLOR = 0xc278ff;
const MAULER_GOLD_COLOR = 0xffd84d;
const MAULER_SLOW_KEY = "mauler_darklight_slow";
const MAULER_RUST_KEY = "mauler_darklight_rust";

const maulerPurgeBridge = new WeakMap<TankBody, (tick: number) => void>();
const maulerFieldEndMap = new WeakMap<TankBody, number>();

function isBossOrSuper(unit: LivingEntity): boolean {
    return unit.isExpeditionBoss() || unit.isSuperMob() || (unit.entityTags & EntityTags.isBoss) !== 0;
}

export const MaulerKit: CoreKit = {
    coreId: "mauler",

    createActive(def: ActiveSkillDef, tank?: TankBody): ActiveAbilityHandler {
        const p = def.params;
        const temper = tank?.coreTemper ?? 0;
        const maxCharges = temper >= 6 ? 3 : Math.max(1, Math.round(p.maxCharges ?? 2));
        const baseDashDist = p.dashDistance ?? 480;
        const dashDurationTicks = Math.max(2, Math.round((p.dashDurationSec ?? 0.28) * SERVER_TPS));
        const fieldRadius = p.fieldRadius ?? 520;
        const fieldDurationSec = p.fieldDurationSec ?? 6;
        const fieldDurationTicks = Math.max(1, Math.round(fieldDurationSec * SERVER_TPS));
        const enemyProjSlow = Math.max(0, Math.min(0.8, p.enemyProjSlow ?? 0.3));
        const enemyMoveSlow = p.enemyMoveSlow ?? 0.3;
        const rustAmount = p.rustAmount ?? 0.35;
        const baseFieldVuln = p.fieldVuln ?? 0.28;
        const baseElemShred = p.elemResShred ?? 0.15;

        let dashDirX = 1;
        let dashDirY = 0;
        let dashStepPerTick = 0;

        return {
            config: {
                trigger: "charges",
                maxCharges,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onSetup(owner) {
                maulerFieldEndMap.set(owner, 0);
                owner.activeKitHooks = {
                    ignoreSlow: () => owner.abilityController.activePhase === 3,
                    ignoreLockdown: () => owner.abilityController.activePhase === 3,
                    armorIgnoreAgainst: (target, isWeapon, tick) => {
                        if (!isWeapon || owner.coreTemper < 6) return 0;
                        const fieldEnd = maulerFieldEndMap.get(owner) ?? 0;
                        if (tick >= fieldEnd) return 0;
                        const d = Math.hypot(
                            target.positionData.values.x - owner.positionData.values.x,
                            target.positionData.values.y - owner.positionData.values.y,
                        );
                        return d <= fieldRadius + target.physicsData.values.size ? owner.temperVal(0, 0.3, 6) : 0;
                    },
                };
            },

            onActivate(ctx) {
                const self = ctx.tank;
                maulerPurgeBridge.get(self)?.(ctx.tick);
                self.effects.cleanseDebuffs(ctx.tick, "movement");

                const ox = self.positionData.values.x;
                const oy = self.positionData.values.y;
                if (self.inputs.movement.magnitude > 0.05) {
                    const m = self.inputs.movement.magnitude;
                    dashDirX = self.inputs.movement.x / m;
                    dashDirY = self.inputs.movement.y / m;
                } else {
                    const dx = ctx.aimX - ox;
                    const dy = ctx.aimY - oy;
                    const len = Math.hypot(dx, dy);
                    const angle = len > 1e-4 ? Math.atan2(dy, dx) : self.positionData.values.angle;
                    dashDirX = Math.cos(angle);
                    dashDirY = Math.sin(angle);
                }

                const dist = self.coreTemper >= 1 ? self.temperVal(baseDashDist, 560, 1) : baseDashDist;
                dashStepPerTick = dist / dashDurationTicks;
                maulerFieldEndMap.set(self, ctx.tick + fieldDurationTicks);

                ctx.emitVisual({
                    kind: VisualEventKind.Dash,
                    x: ox,
                    y: oy,
                    to: { x: ox + dashDirX * dist, y: oy + dashDirY * dist },
                    radius: self.physicsData.values.size,
                    color: MAULER_COLOR,
                    durationMs: 280,
                });

                return { started: true, durationTicks: dashDurationTicks };
            },

            onActiveTick(ctx) {
                const self = ctx.tank;
                if (self.effects.summary.isPacified) return;
                self.game.arena.push(self, { x: dashDirX * dashStepPerTick, y: dashDirY * dashStepPerTick });
            },

            onActiveEnd(ctx, reason) {
                const self = ctx.tank;
                if (reason === "expired" && Entity.exists(self) && !self.deletionAnimation) {
                    const ox = self.positionData.values.x;
                    const oy = self.positionData.values.y;
                    ctx.emitVisual({
                        kind: VisualEventKind.GravityField,
                        x: ox,
                        y: oy,
                        radius: fieldRadius,
                        color: MAULER_COLOR,
                        durationMs: 420,
                    });

                    if (self.coreTemper >= 1) {
                        const pullDist = self.temperVal(0, 110, 1) * 0.16;
                        const myTeam = self.relationsData.values.team;
                        const enemies = livingInCircle(self.game, ox, oy, fieldRadius, (ent) => {
                            if (ent === self) return false;
                            if (myTeam !== null && ent.relationsData.values.team === myTeam) return false;
                            if ((ent.entityTags & EntityTags.isShape) !== 0) return false;
                            if (ent.isShield() || ent.isPhased() || isShot(ent)) return false;
                            return canHitInArea(self, ent) && ent.isTankLikeTarget();
                        });
                        for (let i = 0; i < enemies.length; i++) {
                            const u = enemies[i];
                            const dx = ox - u.positionData.values.x;
                            const dy = oy - u.positionData.values.y;
                            const d = Math.hypot(dx, dy);
                            if (d > 1e-4) {
                                u.applyExternalKnockback((dx / d) * pullDist, (dy / d) * pullDist);
                            }
                        }
                    }
                } else if (reason === "death") {
                    maulerFieldEndMap.set(self, 0);
                }

                // Store field parameters on tank via passive tick driver below so field runs full 6-7s
                void enemyProjSlow;
                void enemyMoveSlow;
                void rustAmount;
                void baseFieldVuln;
                void baseElemShred;
            },

            onCleanup(owner) {
                maulerFieldEndMap.delete(owner);
                owner.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const p = def.params;
        const delayShare = Math.max(0, Math.min(0.78, p.delayShare ?? 0.6));
        const baseBleedSec = p.bleedSec ?? 5;
        const eraseThresholdRatio = p.eraseThresholdRatio ?? 1.5;
        const eraseRatio = Math.max(0, Math.min(0.95, p.eraseRatio ?? 0.45));

        // Read active Dark-Light Field params from catalog defaults (kept in sync with active skill)
        const fieldRadius = 520;
        const enemyProjSlow = 0.3;
        const enemyMoveSlow = 0.3;
        const rustAmount = 0.35;
        const baseFieldVuln = 0.28;
        const baseElemShred = 0.15;

        let delayedPool = 0;
        let lastDeferTick = 0;
        let playerScaledDamageAccum = 0;
        let fieldRecordedDamage = 0;
        let fieldWasOpen = false;
        let currentView: PassiveControllerView | null = null;

        const purgePool = (owner: TankBody, tick: number) => {
            if (delayedPool <= 0.01) return;
            const purged = delayedPool * eraseRatio;
            delayedPool = Math.max(0, delayedPool - purged);
            if (owner.coreTemper >= 2 && purged > 0) {
                const healShare = owner.temperVal(0, 0.25, 2);
                if (healShare > 0) {
                    healTank(owner, purged * healShare);
                }
            }
            currentView?.markTriggered();
            owner.game.emitVisualEvent?.({
                kind: VisualEventKind.BlinkFlash,
                x: owner.positionData.values.x,
                y: owner.positionData.values.y,
                radius: 90,
                color: MAULER_GOLD_COLOR,
                durationMs: 220,
            });
            void tick;
        };

        const detonateSingularity = (owner: TankBody, recorded: number, tick: number) => {
            if (recorded <= 0 || !Entity.exists(owner) || owner.deletionAnimation || owner.effects.summary.isPacified) return;
            const share = owner.temperVal(0, 0.12, 6);
            if (share <= 0) return;

            const ox = owner.positionData.values.x;
            const oy = owner.positionData.values.y;
            owner.game.emitVisualEvent?.({
                kind: VisualEventKind.BlastRing,
                x: ox,
                y: oy,
                radius: fieldRadius,
                color: MAULER_GOLD_COLOR,
                durationMs: 480,
            });

            const myTeam = owner.relationsData.values.team;
            const targets = livingInCircle(owner.game, ox, oy, fieldRadius, (ent) => {
                if (ent === owner) return false;
                if (myTeam !== null && ent.relationsData.values.team === myTeam) return false;
                if ((ent.entityTags & EntityTags.isShape) !== 0) return false;
                if (ent.isShield() || ent.isPhased() || ent.damageReduction <= 0) return false;
                return canHitInArea(owner, ent) && (ent.isTankLikeTarget() || ent.isDrone());
            });

            const sourceActor = owner.toCombatActorRef();
            const rawBurst = recorded * share;
            for (let i = 0; i < targets.length; i++) {
                const target = targets[i];
                if (!Entity.exists(target) || target.deletionAnimation || target.healthData.values.health <= 0.0001) continue;
                const settled = computeSettledDamage({
                    rawDamage: rawBurst * target.damageReduction,
                    attackerDamageBoost: 0,
                    attackerSuppression: owner.effects.summary.suppression,
                    attackerPhased: owner.isPhased(),
                    attackerShieldbreaker: false,
                    targetVulnerability: target.effects.summary.vulnerability,
                    extraVulnerability: target.getFieldExtraVuln(tick),
                    targetDefensePoints: target.getEffectiveDefensePoints(),
                    targetForcefieldReduction: target.getForcefieldReduction(),
                    targetPhased: target.isPhased(),
                });
                let finalDmg = settled.finalDamage;
                if (isBossOrSuper(target)) {
                    const cap = target.healthData.values.maxHealth * 0.08;
                    if (cap > 0 && finalDmg > cap) finalDmg = cap;
                }
                if (finalDmg > 0) {
                    target.receiveDamage(owner, finalDmg, {
                        isSkill: true,
                        isWeapon: false,
                        skillSlot: "active",
                        preMitigationDamage: settled.preMitigationDamage,
                        sourceActor,
                        damageElement: null,
                        dpMul: settled.dpMul,
                    });
                }
            }
        };

        return {
            onSetup(view) {
                currentView = view;
                delayedPool = 0;
                lastDeferTick = 0;
                playerScaledDamageAccum = 0;
                fieldRecordedDamage = 0;
                fieldWasOpen = false;

                const owner = view.tank;
                maulerPurgeBridge.set(owner, (tick) => purgePool(owner, tick));
                owner.passiveKitHooks = {
                    beforeHullDamage: (amount, _source, _actor, isDotLike, executed, tick) => {
                        if (isDotLike || executed || amount <= 0 || !owner.effects.summary.canTriggerPassives) {
                            return amount;
                        }
                        const deferred = amount * delayShare;
                        delayedPool += deferred;
                        lastDeferTick = tick;
                        return Math.max(0, amount - deferred);
                    },
                };
                view.setStatus(AbilityPassiveStatus.Ready);
                view.setTimer(0, 0);
            },

            onTick(view) {
                currentView = view;
                const owner = view.tank;
                const tick = view.tick;

                // 1. Maintain following Dark-Light Field while open
                const fieldEnd = maulerFieldEndMap.get(owner) ?? 0;
                const fieldOpen = tick < fieldEnd && !owner.effects.summary.isPacified;
                if (fieldOpen) {
                    fieldWasOpen = true;
                    const ox = owner.positionData.values.x;
                    const oy = owner.positionData.values.y;
                    const myTeam = owner.relationsData.values.team;
                    const pulseDebuffs = (fieldEnd - tick) % 10 === 0;
                    const vuln = owner.temperVal(baseFieldVuln, 0.38, 2);
                    const shred = owner.temperVal(baseElemShred, 0.25, 2);
                    const sourceActor = owner.toCombatActorRef();

                    if ((fieldEnd - tick) % 18 === 0) {
                        owner.game.emitVisualEvent?.({
                            kind: VisualEventKind.GravityField,
                            x: ox,
                            y: oy,
                            radius: fieldRadius,
                            color: MAULER_COLOR,
                            durationMs: 360,
                        });
                    }

                    const units = livingInCircle(owner.game, ox, oy, fieldRadius, (ent) => {
                        if (ent === owner) return false;
                        if (myTeam !== null && ent.relationsData.values.team === myTeam) return false;
                        if ((ent.entityTags & EntityTags.isShape) !== 0) return false;
                        if ((ent.physicsData.values.flags & (PhysicsFlags.isBase | PhysicsFlags.isSolidWall)) !== 0) return false;
                        return true;
                    });

                    for (let i = 0; i < units.length; i++) {
                        const u = units[i];
                        if (!Entity.exists(u) || u.deletionAnimation) continue;
                        if (isShot(u) && !u.isDrone() && !u.isDeployable()) {
                            u.slowShot(enemyProjSlow);
                            continue;
                        }
                        if (!pulseDebuffs || u.isShield() || u.isPhased() || u.damageReduction <= 0) continue;
                        if (!canHitInArea(owner, u)) continue;
                        u.applyFieldExtraVuln(vuln, 16, tick);
                        u.applyElementalResistanceShred(shred, 16, tick);
                        if (u.isTankLikeTarget()) {
                            u.applyEffect("slow", {
                                durationSec: 0.8,
                                amount: enemyMoveSlow,
                                sourceKey: MAULER_SLOW_KEY,
                                sourceActor,
                                isSkill: true,
                            });
                            u.applyEffect("rust", {
                                durationSec: 0.8,
                                amount: rustAmount,
                                sourceKey: MAULER_RUST_KEY,
                                sourceActor,
                                isSkill: true,
                            });
                        }
                    }
                } else if (fieldWasOpen) {
                    fieldWasOpen = false;
                    if (owner.coreTemper >= 6 && fieldRecordedDamage > 0) {
                        detonateSingularity(owner, fieldRecordedDamage, tick);
                    }
                    fieldRecordedDamage = 0;
                }

                // 2. Settle Delayed Meltdown bleed down to 1 HP floor
                if (delayedPool > 0.05) {
                    if (!owner.isPhased() && !owner.isTempInvulnerable() && !owner.isSpawnProtected() && !owner.sandboxGodMode) {
                        const bleedSec = owner.temperVal(baseBleedSec, 6.5, 4);
                        const bleedTicks = Math.max(25, Math.round(bleedSec * SERVER_TPS));
                        const remWindow = Math.max(1, lastDeferTick + bleedTicks - tick);
                        const drain = Math.min(delayedPool, delayedPool / remWindow);
                        delayedPool = Math.max(0, delayedPool - drain);
                        const curHp = owner.healthData.values.health;
                        if (curHp > 1 && drain > 0) {
                            owner.healthData.health = Math.max(1, curHp - drain);
                        }
                    }
                    const pct = Math.min(100, Math.ceil((delayedPool / Math.max(1, owner.healthData.values.maxHealth)) * 100));
                    view.setCharges(pct, 100);
                    view.setStatus(AbilityPassiveStatus.Active);
                } else {
                    delayedPool = 0;
                    view.setCharges(0, 0);
                    view.setStatus(AbilityPassiveStatus.Ready);
                }
            },

            onDealDamage(view, event) {
                if (event.amount <= 0 || event.victim.isDummy() && !view.tank.sandboxNoCooldown) {
                    if (event.amount <= 0) return;
                }
                if (event.victim.isShield() || (event.victim.isProjectile() && !event.victim.isDrone())) return;

                const owner = view.tank;
                const mode = owner.game.arena?.multipliers ?? pvp;
                const pvpHit = Boolean(owner.game.arena?.playerDamage && event.victim.relationsData.values.team?.cameraData);
                const rarity = owner.skillRarity;
                const eqScale = pvpHit
                    ? 1 / (owner.hullScale || 1)
                    : (pvp.damage[rarity] / mode.damage[rarity]) * owner.hullScale;
                const playerEqDamage = event.amount * eqScale;

                const fieldEnd = maulerFieldEndMap.get(owner) ?? 0;
                if (event.tick < fieldEnd) {
                    fieldRecordedDamage += event.amount;
                    if (owner.coreTemper >= 4 && !event.victim.isDummy()) {
                        const vamp = owner.temperVal(0, 0.1, 4);
                        if (vamp > 0) {
                            healTank(owner, Math.min(owner.healthData.values.maxHealth * 0.04, playerEqDamage * vamp));
                        }
                    }
                }

                const threshold = owner.healthData.values.maxHealth * eraseThresholdRatio;
                if (threshold > 0) {
                    playerScaledDamageAccum += playerEqDamage;
                    if (playerScaledDamageAccum >= threshold) {
                        playerScaledDamageAccum %= threshold;
                        purgePool(owner, event.tick);
                    }
                }
            },

            onCleanup(owner) {
                maulerPurgeBridge.delete(owner);
                maulerFieldEndMap.delete(owner);
                currentView = null;
                delayedPool = 0;
                playerScaledDamageAccum = 0;
                fieldRecordedDamage = 0;
                fieldWasOpen = false;
                owner.passiveKitHooks = null;
            },
        };
    },
};
