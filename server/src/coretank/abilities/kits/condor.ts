import {
    AbilityPassiveStatus,
    SHELL_PLATE_INNER_RADIUS_RATIO,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { EntityTags } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import type LivingEntity from "../../../Entity/Live";
import type TankBody from "../../../Entity/Tank/TankBody";
import { wallsBetween } from "../../../Physics/SolidWalls";
import { computeSettledDamage } from "../../damage";
import { computeHitReactionSplits, evaluateElementHit, getPhysicalBluntSkillAffinity, settleElementEvents } from "../../elementCombat";
import { healTank } from "../../heal";
import { PhysicalShieldSet } from "../../shields";
import { livingInCircle } from "../area";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const CONDOR_COLOR = 0xffd84d;
const CONDOR_GOLD_COLOR = 0xffe875;
const CONDOR_ACTIVE_KEY = "condor_celestial";
const CONDOR_BREAK_SPEED_KEY = "condor_plate_speed";
const CONDOR_BREAK_DP_KEY = "condor_plate_dp";

interface CondorShieldBridge {
    rebuildAll(tick: number): void;
    repairOne(tick: number): void;
}

const condorShieldBridge = new WeakMap<TankBody, CondorShieldBridge>();
const condorReloadBoostUntil = new WeakMap<TankBody, number>();

function distancePointToSegment(
    px: number,
    py: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
): number {
    const abx = bx - ax;
    const aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    if (lenSq <= 1e-6) return Math.hypot(px - ax, py - ay);
    const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
    return Math.hypot(px - (ax + t * abx), py - (ay + t * aby));
}

export const CondorKit: CoreKit = {
    coreId: "condor",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const p = def.params;
        const durationSec = p.durationSec ?? 8;
        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));
        const speedBonus = p.speedBonus ?? 0.38;
        const damageBonus = p.damageBonus ?? 0.45;
        const arcIntervalTicks = Math.max(1, Math.round((p.arcIntervalSec ?? 0.45) * SERVER_TPS));
        const arcWidth = p.arcWidth ?? 110;
        const arcRange = p.arcRange ?? 1050;
        const arcDamage = p.arcDamage ?? 26;
        const mobDamageFactor = Math.max(1, p.mobDamageFactor ?? 8);
        const resonanceTicks = Math.max(1, Math.round((p.resonanceSec ?? 4) * SERVER_TPS));
        const baseResonanceIgnore = p.resonanceArmorIgnore ?? 0.3;

        let active = false;
        let nextArcTick = 0;
        let nextGoldenTick = 0;
        const resonantUntil = new WeakMap<LivingEntity, number>();

        const isResonant = (target: LivingEntity, tick: number): boolean => {
            const until = resonantUntil.get(target);
            return until !== undefined && tick < until;
        };

        const totalResonanceIgnore = (owner: TankBody): number => {
            const base = owner.temperVal(baseResonanceIgnore, 0.45, 2);
            const bore = (owner.talents?.resonantBore?.armorIgnore ?? 0) / 100;
            return Math.min(0.85, base + bore);
        };

        const fireSonicArc = (owner: TankBody, angleRad: number, tick: number, damageMul = 1, color = CONDOR_COLOR) => {
            if (!Entity.exists(owner) || owner.deletionAnimation || owner.healthData.values.health <= 0.0001) return;
            if (owner.effects.summary.isPacified || owner.isPhased()) return;

            const ox = owner.positionData.values.x;
            const oy = owner.positionData.values.y;
            const ex = ox + Math.cos(angleRad) * arcRange;
            const ey = oy + Math.sin(angleRad) * arcRange;
            const halfWidth = arcWidth * 0.5;

            owner.game.emitVisualEvent?.({
                kind: VisualEventKind.Sonic,
                x: ox,
                y: oy,
                to: { x: ex, y: ey },
                radius: halfWidth,
                color,
                durationMs: 240,
            });

            const midX = (ox + ex) * 0.5;
            const midY = (oy + ey) * 0.5;
            const searchRadius = arcRange * 0.5 + halfWidth + 120;
            const myTeam = owner.relationsData.values.team;
            const candidates = livingInCircle(owner.game, midX, midY, searchRadius, (ent) => {
                if (ent === owner) return false;
                if (myTeam !== null && ent.relationsData.values.team === myTeam) return false;
                if ((ent.entityTags & EntityTags.isShape) !== 0) return false;
                if (ent.isShield() || ent.isPhased() || ent.damageReduction <= 0) return false;
                const d = distancePointToSegment(
                    ent.positionData.values.x,
                    ent.positionData.values.y,
                    ox,
                    oy,
                    ex,
                    ey,
                );
                if (d > halfWidth + ent.physicsData.values.size) return false;
                return !wallsBetween(owner.game, ox, oy, ent.positionData.values.x, ent.positionData.values.y) &&
                    (ent.isTankLikeTarget() || ent.isDrone() || (ent.isDeployable() && ent.damageReduction > 0));
            });

            const atk = owner.effects.summary;
            const sourceActor = owner.toCombatActorRef();
            const rawBase = arcDamage * damageMul * owner.skillDamage;

            for (let i = 0; i < candidates.length; i++) {
                const target = candidates[i];
                if (!Entity.exists(target) || target.deletionAnimation || target.healthData.values.health <= 0.0001) continue;

                resonantUntil.set(target, tick + resonanceTicks);

                const mobMul = (target.entityTags & EntityTags.isMob) !== 0 ? mobDamageFactor : 1;
                let rawDamage = rawBase * mobMul * owner.damageFactor(target, "skill") * target.damageReduction;
                const elemHit = rawDamage > 0 && target.canReceiveElements()
                    ? evaluateElementHit(owner, target, tick, {
                        isSkill: true,
                        isWeapon: false,
                        skillSlot: "active",
                        sourceActor,
                        affinityOverride: getPhysicalBluntSkillAffinity(),
                    })
                    : null;
                if (elemHit && elemHit.multiplier !== 1) rawDamage *= elemHit.multiplier;

                const ig = totalResonanceIgnore(owner);
                const settled = computeSettledDamage({
                    rawDamage,
                    attackerDamageBoost: atk.damageBoost,
                    attackerSuppression: atk.suppression,
                    attackerPhased: atk.isPhased,
                    attackerShieldbreaker: atk.hasShieldbreaker,
                    targetVulnerability: target.effects.summary.vulnerability,
                    extraVulnerability:
                        target.getFieldExtraVuln(tick) +
                        (owner.coreTemper >= 6 ? owner.temperVal(0, 0.2, 6) : 0),
                    targetDefensePoints: target.getEffectiveDefensePoints() * Math.max(0, 1 - ig),
                    targetForcefieldReduction: target.getForcefieldReduction(),
                    targetPhased: target.effects.summary.isPhased,
                });

                if (settled.forcefieldAbsorbed > 0 && target.forcefieldProvider?.onAbsorb) {
                    target.forcefieldProvider.onAbsorb(settled.forcefieldAbsorbed, tick);
                }
                if (settled.finalDamage > 0) {
                    target.receiveDamage(owner, settled.finalDamage, {
                        isSkill: true,
                        isWeapon: false,
                        skillSlot: "active",
                        preMitigationDamage: settled.preMitigationDamage,
                        sourceActor,
                        damageElement: null,
                        dpMul: settled.dpMul,
                        reactionSplits: computeHitReactionSplits(elemHit, settled.finalDamage, 0),
                    });
                }
                if (elemHit) settleElementEvents(owner.game, target, elemHit, tick);
            }
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onSetup(owner) {
                active = false;
                condorReloadBoostUntil.set(owner, 0);
                owner.activeKitHooks = {
                    ignoreSlow: () => active,
                    recoilScale: () => (active && owner.coreTemper >= 1 ? 1 - owner.temperVal(0, 0.5, 1) : 1),
                    bulletSpeedScale: () => (active && owner.coreTemper >= 1 ? 1 + owner.temperVal(0, 0.2, 1) : 1),
                    reloadBonus: (_idx, tick) => {
                        if (owner.coreTemper < 2) return 0;
                        const until = condorReloadBoostUntil.get(owner) ?? 0;
                        return tick < until ? owner.temperVal(0, 0.18, 2) : 0;
                    },
                    armorIgnoreAgainst: (target, isWeapon, tick) => {
                        if (!isWeapon || !isResonant(target, tick)) return 0;
                        return totalResonanceIgnore(owner);
                    },
                    hardnessIgnoreAgainst: (target, isWeapon, tick) => {
                        if (!isWeapon || !isResonant(target, tick)) return 0;
                        return totalResonanceIgnore(owner);
                    },
                    extraVulnAgainst: (target, _source, tick) => {
                        if (!active || owner.coreTemper < 6 || !isResonant(target, tick)) return 0;
                        return owner.temperVal(0, 0.2, 6);
                    },
                    onKillOrBodyCount: (tick) => {
                        if (owner.coreTemper >= 6) {
                            condorShieldBridge.get(owner)?.repairOne(tick);
                        }
                    },
                };
            },

            onActivate(ctx) {
                const self = ctx.tank;
                active = true;
                condorShieldBridge.get(self)?.rebuildAll(ctx.tick);
                self.effects.cleanseDebuffs(ctx.tick, "slow");

                self.applyEffect("speed", {
                    durationSec,
                    amount: speedBonus,
                    sourceKey: CONDOR_ACTIVE_KEY,
                });
                self.applyEffect("damage_boost", {
                    durationSec,
                    amount: damageBonus,
                    sourceKey: CONDOR_ACTIVE_KEY,
                });
                if (self.coreTemper >= 1) {
                    self.calculateStatData();
                }
                if (self.coreTemper >= 2) {
                    condorReloadBoostUntil.set(self, ctx.tick + Math.round(4 * SERVER_TPS));
                }

                const aimAngle = Math.atan2(
                    ctx.aimY - self.positionData.values.y,
                    ctx.aimX - self.positionData.values.x,
                );
                if (self.coreTemper >= 1) {
                    const spread = (14 * Math.PI) / 180;
                    fireSonicArc(self, aimAngle - spread, ctx.tick);
                    fireSonicArc(self, aimAngle, ctx.tick);
                    fireSonicArc(self, aimAngle + spread, ctx.tick);
                } else {
                    fireSonicArc(self, aimAngle, ctx.tick);
                }

                nextArcTick = ctx.tick + arcIntervalTicks;
                nextGoldenTick = ctx.tick + Math.round(1.2 * SERVER_TPS);

                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: self.positionData.values.x,
                    y: self.positionData.values.y,
                    radius: 120,
                    color: CONDOR_COLOR,
                    durationMs: 320,
                });

                return { started: true, durationTicks };
            },

            onActiveTick(ctx) {
                const self = ctx.tank;
                const aimAngle = Math.atan2(
                    ctx.aimY - self.positionData.values.y,
                    ctx.aimX - self.positionData.values.x,
                );
                if (ctx.tick >= nextArcTick) {
                    fireSonicArc(self, aimAngle, ctx.tick);
                    nextArcTick = ctx.tick + arcIntervalTicks;
                }
                if (self.coreTemper >= 6 && ctx.tick >= nextGoldenTick) {
                    if (ctx.tick - self.lastWeaponFireTick <= 15) {
                        fireSonicArc(self, aimAngle, ctx.tick, self.temperVal(1, 1.8, 6), CONDOR_GOLD_COLOR);
                        nextGoldenTick = ctx.tick + Math.round(1.2 * SERVER_TPS);
                    }
                }
            },

            onActiveEnd(ctx) {
                active = false;
                ctx.tank.effects.removeSpeedBySourceKey(CONDOR_ACTIVE_KEY, ctx.tick);
                ctx.tank.effects.removeDamageBoostBySourceKey(CONDOR_ACTIVE_KEY, ctx.tick);
                if (ctx.tank.coreTemper >= 1) {
                    ctx.tank.calculateStatData();
                }
            },

            onCleanup(owner) {
                active = false;
                condorReloadBoostUntil.delete(owner);
                const now = owner.game.tick;
                owner.effects.removeSpeedBySourceKey(CONDOR_ACTIVE_KEY, now);
                owner.effects.removeDamageBoostBySourceKey(CONDOR_ACTIVE_KEY, now);
                owner.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler {
        const p = def.params;
        const plateCount = Math.max(3, Math.round(p.plateCount ?? 4));
        const basePlateHealth = p.plateHealth ?? 85;
        const temper = tank?.coreTemper ?? 0;
        const hpMul = temper >= 4 && tank ? tank.temperVal(1, 1.25, 4) : 1;
        const plateHealth = basePlateHealth * hpMul;
        const rebuildTicks = Math.max(1, Math.round((p.plateRebuildSec ?? 6) * SERVER_TPS));
        const breakHealRatio = p.breakHealRatio ?? 0.12;
        const breakSpeedBonus = p.breakSpeedBonus ?? 0.15;
        const breakSpeedSec = p.breakSpeedSec ?? 2;

        const plateAngles = Array.from({ length: plateCount }, (_, idx) => (idx * Math.PI * 2) / plateCount);
        const plateLengthRatio = Math.min(2.1, 2 * SHELL_PLATE_INNER_RADIUS_RATIO * Math.tan(Math.PI / plateCount) * 0.88);

        let shieldSet: PhysicalShieldSet | null = null;
        let currentView: PassiveControllerView | null = null;

        const syncHud = (view: PassiveControllerView) => {
            if (!shieldSet) return;
            const active = shieldSet.activePlateCount;
            const total = shieldSet.totalPlateCount;
            view.setCharges(active, total);
            if (active >= total) {
                view.setStatus(AbilityPassiveStatus.Active);
                view.setTimer(0, rebuildTicks);
            } else {
                const rem = shieldSet.getNextRebuildRemainingTicks(view.tick);
                view.setStatus(AbilityPassiveStatus.Cooldown);
                view.setTimer(rem, rebuildTicks);
            }
        };

        return {
            onSetup(view) {
                currentView = view;
                const owner = view.tank;
                shieldSet = new PhysicalShieldSet({
                    ownerTank: owner,
                    plateAngleOffsetsRad: plateAngles,
                    plateHealth: plateHealth * owner.skillHealth,
                    rebuildTicks,
                    plateLengthRatio,
                    blockOverflowOnBreak: true,
                    onPlateBreak: (_plate, tick) => {
                        if (!Entity.exists(owner) || owner.deletionAnimation || owner.healthData.values.health <= 0.0001) return;
                        if (owner.effects.summary.canTriggerPassives) {
                            healTank(owner, owner.healthData.values.maxHealth * breakHealRatio);
                            owner.applyEffect("speed", {
                                durationSec: breakSpeedSec,
                                amount: breakSpeedBonus,
                                sourceKey: CONDOR_BREAK_SPEED_KEY,
                            });
                            if (owner.coreTemper >= 2) {
                                condorReloadBoostUntil.set(owner, tick + Math.round(4 * SERVER_TPS));
                            }
                            if (owner.coreTemper >= 4) {
                                owner.effects.cleanseDebuffs(tick, "movement");
                                const dp = Math.round(owner.temperVal(0, 40, 4));
                                if (dp > 0) {
                                    owner.applyEffect("defense", {
                                        durationSec: 3,
                                        amount: dp,
                                        sourceKey: CONDOR_BREAK_DP_KEY,
                                    });
                                }
                            }
                            currentView?.markTriggered();
                        }
                    },
                    onStateChanged: () => {
                        if (currentView) syncHud(currentView);
                    },
                });
                owner.shieldProvider = shieldSet;
                condorShieldBridge.set(owner, {
                    rebuildAll: (tick) => {
                        shieldSet?.rebuildAllImmediately(tick);
                        if (currentView) syncHud(currentView);
                    },
                    repairOne: (tick) => {
                        shieldSet?.repairOnePlate(tick);
                        if (currentView) syncHud(currentView);
                    },
                });
                syncHud(view);
            },

            onTick(view) {
                currentView = view;
                shieldSet?.tick(view.tick, view.empSuppressed);
                if (view.noCooldown && shieldSet && shieldSet.activePlateCount < shieldSet.totalPlateCount) {
                    shieldSet.rebuildAllImmediately(view.tick);
                }
                syncHud(view);
            },

            onResetCooldown(view) {
                shieldSet?.rebuildAllImmediately(view.tick);
                syncHud(view);
            },

            onCleanup(owner) {
                condorShieldBridge.delete(owner);
                currentView = null;
                if (shieldSet) {
                    const cur = shieldSet;
                    shieldSet = null;
                    cur.onOwnerDestroyed();
                    if (owner.shieldProvider === cur) owner.shieldProvider = null;
                }
                const now = owner.game.tick;
                owner.effects.removeSpeedBySourceKey(CONDOR_BREAK_SPEED_KEY, now);
                owner.effects.removeDefenseBySourceKey(CONDOR_BREAK_DP_KEY, now);
            },
        };
    },
};
