import {
    AbilityPassiveStatus,
    SHELL_PLATE_INNER_RADIUS_RATIO,
    SHELL_PLATE_LENGTH_RATIO,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { EntityTags, Stat } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import type TankBody from "../../../Entity/Tank/TankBody";
import { computeSettledDamage } from "../../damage";
import { computeHitReactionSplits, evaluateElementHit, getPhysicalBluntSkillAffinity, settleElementEvents } from "../../elementCombat";
import { PhysicalShieldSet } from "../../shields";
import { livingInCircle } from "../area";
import type {
    ActiveAbilityContext,
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const SHELL_ATOM_SOURCE_KEY = "shell_atom";
const SHELL_ATOM_BLAST_COLOR = 0xff8c24;
const SHELL_ATOM_BLAST_VISUAL_MS = 520;

/** Per-tank bridge allowing Atom detonation to trigger immediate physical shield rebuild cleanly. */
const shieldRebuildBridge = new WeakMap<TankBody, (nowTick: number) => void>();

/**
 * Shell (`贝壳`) CoreKit (docs/plan/04-cores.md):
 * - Active · Atom (`原子`):
 *   - Press F -> 1s (`25` ticks) +90% speed surge and -40% direct damage taken (skips DoT), then detonates:
 *   - Radius `400`, raw damage `(60 + 6 * BodyDamageStatPoints) * (1 + 0.08 * intactPlates)`
 *     (evaluated BEFORE rebuilding plates; 0..8 intact plates -> +0%..+64%), multiplied by `8x`
 *     against Expedition mobs (`EntityTags.isMob`), settled through CoreTank's 4-stage pipeline
 *     (bypasses enemy shields since Atom is non-projectile).
 *   - Affects ONLY enemy TankBodies/Mobs/Dummies, enemy Drones/Minions/Swarm/NecromancerSquares,
 *     and vulnerable enemy Deployables (skips arena shapes, allies, self, shields, and invulnerable beacons).
 *   - Knocks surviving affected targets outward at `45/tick`.
 *   - Immediately rebuilds all physical shield plates (and restores damaged plates to full 60 HP).
 *   - Cooldown `5s` (`125` ticks) starts at detonation (`on_end`).
 * - Passive · Physical Shields (`物理护盾`):
 *   - 8 independent `60 HP` physical shield plates forming a watertight octagonal ring at `k * 45°`.
 *   - Each destroyed plate rebuilds independently after `5s` (`125` ticks).
 *   - During EMP: intact plates stay up, and any due rebuild is deferred until EMP ends.
 */
export const ShellKit: CoreKit = {
    coreId: "shell",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const p = def.params;
        const chargeDurationSec = p.chargeDurationSec ?? 1;
        const chargeTicks = Math.max(1, Math.round(chargeDurationSec * SERVER_TPS));
        const speedBonus = p.speedBonus ?? 0.9;
        const chargeDamageReduction = Math.max(0, Math.min(0.95, p.chargeDamageReduction ?? 0.4));
        const blastRadius = p.blastRadius ?? 400;
        const blastBaseDamage = p.blastBaseDamage ?? 60;
        const blastBodyDamagePerPoint = p.blastBodyDamagePerPoint ?? 6;
        const blastIntactPlateBonus = Math.max(0, p.blastIntactPlateBonus ?? 0.08);
        const mobDamageFactor = Math.max(1, p.mobDamageFactor ?? 8);
        const blastKnockbackPerTick = p.blastKnockbackPerTick ?? 45;
        const rebuildsShields = (p.rebuildsPhysicalShields ?? 1) > 0;

        let charging = false;

        const clearChargeBuffs = (tank: TankBody, nowTick: number) => {
            charging = false;
            tank.effects.removeSpeedBySourceKey(SHELL_ATOM_SOURCE_KEY, nowTick);
            tank.activeDirectDamageReduction = 0;
        };

        const detonateAtom = (ctx: ActiveAbilityContext) => {
            const self = ctx.tank;
            const game = self.game;
            if (self.effects.summary.isPacified) return;
            const ox = self.positionData.values.x;
            const oy = self.positionData.values.y;
            const myTeam = self.relationsData.values.team;
            const radius = self.coreTemper >= 1 ? self.temperVal(blastRadius, 440, 1) : blastRadius;

            ctx.emitVisual({
                kind: VisualEventKind.BlastRing,
                x: ox,
                y: oy,
                radius,
                color: SHELL_ATOM_BLAST_COLOR,
                durationMs: SHELL_ATOM_BLAST_VISUAL_MS,
            });

            // Evaluate intact standing shield plates BEFORE Atom rebuilds them (+8% per intact plate, T6 +12%)
            const intactPlates = self.shieldProvider instanceof PhysicalShieldSet
                ? self.shieldProvider.activePlateCount
                : 0;
            const plateBonus = self.temperVal(blastIntactPlateBonus, 0.12, 6);
            const intactPlateMul = 1 + intactPlates * plateBonus;

            // Atom raw damage formula (docs/plan/04-cores.md): (60 + 6 * BodyDamage stat points) * (1 + 8% * intactPlates)
            const statLevels = self.cameraEntity.cameraData?.values.statLevels.values;
            const bodyDamagePoints = statLevels ? statLevels[Stat.BodyDamage] : 0;
            const rawBaseDamage =
                (blastBaseDamage + blastBodyDamagePerPoint * bodyDamagePoints) * intactPlateMul * self.skillDamage;

            const targets = livingInCircle(game, ox, oy, radius, (ent) => {
                if (ent === self || (myTeam !== null && ent.relationsData.values.team === myTeam)) return false;
                if ((ent.entityTags & EntityTags.isShape) !== 0) return false;
                if (ent.isShield()) return false; // Non-projectile AoE bypasses shields

                // Atom affects ONLY enemy tanks/mobs/dummies, drones/minions, and vulnerable deployables
                return ent.isTankLikeTarget() || ent.isDrone() || (ent.isDeployable() && ent.damageReduction > 0);
            });

            const atk = self.effects.summary;
            const sourceActor = self.toCombatActorRef();

            for (let i = 0; i < targets.length; i++) {
                const target = targets[i];
                if (!Entity.exists(target) || target.deletionAnimation || target.healthData.values.health <= 0.0001) {
                    continue;
                }

                const dx = target.positionData.values.x - ox;
                const dy = target.positionData.values.y - oy;
                const dist = Math.hypot(dx, dy);

                const targetMobMul = (target.entityTags & EntityTags.isMob) !== 0 ? mobDamageFactor : 1;
                let rawDamage = rawBaseDamage * targetMobMul * self.damageFactor(target, "skill") * target.damageReduction;
                const elemHit = rawDamage > 0 && target.canReceiveElements()
                    ? evaluateElementHit(self, target, ctx.tick, {
                        isSkill: true,
                        isWeapon: false,
                        skillSlot: "active",
                        sourceActor,
                        affinityOverride: getPhysicalBluntSkillAffinity(),
                    })
                    : null;
                if (elemHit && elemHit.multiplier !== 1) rawDamage *= elemHit.multiplier;
                const settled = computeSettledDamage({
                    rawDamage,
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
                    target.receiveDamage(self, settled.finalDamage, {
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
                if (elemHit) settleElementEvents(game, target, elemHit, ctx.tick);

                // Apply outward knockback (45/tick) to surviving non-phased, non-invulnerable targets
                if (
                    blastKnockbackPerTick > 0 &&
                    Entity.exists(target) &&
                    !target.deletionAnimation &&
                    target.healthData.values.health > 0.0001 &&
                    target.damageReduction > 0 &&
                    !target.effects.summary.isPhased &&
                    !atk.isPhased
                ) {
                    const ux = dist > 1e-6 ? dx / dist : Math.cos(self.positionData.values.angle);
                    const uy = dist > 1e-6 ? dy / dist : Math.sin(self.positionData.values.angle);
                    target.applyExternalKnockback(ux * blastKnockbackPerTick, uy * blastKnockbackPerTick);
                }
            }

            if (rebuildsShields) {
                shieldRebuildBridge.get(self)?.(ctx.tick);
            }
            if (self.coreTemper >= 6) {
                const postDmg = self.temperVal(0, 0.3, 6);
                if (postDmg > 0) {
                    self.applyEffect("damage_boost", {
                        durationSec: 3.5,
                        amount: postDmg,
                        sourceKey: "shell_t6_post_blast",
                    });
                }
            }
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onSetup(owner) {
                charging = false;
                owner.activeKitHooks = {
                    ignoreSlow: () => charging && owner.coreTemper >= 1,
                    ignoreLockdown: () => charging && owner.coreTemper >= 1,
                };
            },

            onActivate(ctx) {
                charging = true;
                if (ctx.tank.coreTemper >= 1) {
                    ctx.tank.effects.cleanseDebuffs(ctx.tick, "movement");
                }
                ctx.tank.applyEffect("speed", {
                    durationSec: chargeDurationSec,
                    amount: speedBonus,
                    sourceKey: SHELL_ATOM_SOURCE_KEY,
                });
                ctx.tank.activeDirectDamageReduction = chargeDamageReduction;
                return { started: true, durationTicks: chargeTicks };
            },

            onActiveEnd(ctx, reason) {
                clearChargeBuffs(ctx.tank, ctx.tick);
                if (reason === "expired") {
                    detonateAtom(ctx);
                }
            },

            onCleanup(tank) {
                clearChargeBuffs(tank, tank.game.tick);
                tank.effects.removeDamageBoostBySourceKey("shell_t6_post_blast", tank.game.tick);
                tank.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler {
        const p = def.params;
        const plateCount = Math.max(1, Math.round(p.plateCount ?? 8));
        const basePlateHealth = p.plateHealth ?? 60;
        const baseRebuildSec = p.plateRebuildSec ?? 5;
        const plateHealth = basePlateHealth * (tank && tank.coreTemper >= 4 ? tank.temperVal(1, 1.25, 4) : 1);
        const plateRebuildSec = tank && tank.coreTemper >= 4 ? tank.temperVal(baseRebuildSec, 3.8, 4) : baseRebuildSec;
        const rebuildTicks = Math.max(1, Math.round(plateRebuildSec * SERVER_TPS));

        // Full 360 deg regular-polygon ring (default 8 plates at k * 45 deg: 0, 45, 90, 135, 180, 225, 270, 315 deg).
        // Preserve explicit frontal ±angleOffsetDeg only if a custom 2-plate override passes plateAngleOffsetDeg.
        const isFrontalPair = plateCount === 2 && p.plateAngleOffsetDeg !== undefined;
        const plateAngles: number[] = isFrontalPair
            ? [(p.plateAngleOffsetDeg * Math.PI) / 180, -(p.plateAngleOffsetDeg * Math.PI) / 180]
            : Array.from({ length: plateCount }, (_, idx) => (idx * Math.PI * 2) / plateCount);
        const plateLengthRatio = isFrontalPair
            ? 1.32
            : plateCount === 8
              ? SHELL_PLATE_LENGTH_RATIO
              : plateCount >= 3
                ? 2 * SHELL_PLATE_INNER_RADIUS_RATIO * Math.tan(Math.PI / plateCount)
                : SHELL_PLATE_LENGTH_RATIO;

        let shieldSet: PhysicalShieldSet | null = null;
        let ownerTank: TankBody | null = null;

        const syncHud = (view: PassiveControllerView) => {
            if (!shieldSet) return;
            const active = shieldSet.activePlateCount;
            const total = shieldSet.totalPlateCount;
            view.setCharges(active, total);

            if (active >= total) {
                view.setStatus(AbilityPassiveStatus.Active);
                view.setTimer(0, rebuildTicks);
            } else {
                const nextRem = shieldSet.getNextRebuildRemainingTicks(view.tick);
                view.setStatus(AbilityPassiveStatus.Cooldown);
                view.setTimer(nextRem, rebuildTicks);
            }
        };

        return {
            onSetup(view) {
                ownerTank = view.tank;
                shieldSet = new PhysicalShieldSet({
                    ownerTank: view.tank,
                    plateAngleOffsetsRad: plateAngles,
                    plateHealth: plateHealth * view.tank.skillHealth,
                    rebuildTicks,
                    plateLengthRatio,
                    onPlateBreak: (_plate, nowTick) => {
                        const self = ownerTank;
                        if (!self || self.coreTemper < 2 || !Entity.exists(self) || self.deletionAnimation) return;
                        if (!self.effects.summary.canTriggerPassives || self.effects.summary.isPacified) return;
                        const ox = self.positionData.values.x;
                        const oy = self.positionData.values.y;
                        const myTeam = self.relationsData.values.team;
                        const shrapnelRadius = 260;
                        const rawBase = 60 * self.temperVal(0, 0.35, 2) * self.skillDamage;
                        if (rawBase <= 0) return;
                        self.game.emitVisualEvent?.({
                            kind: VisualEventKind.BlastRing,
                            x: ox,
                            y: oy,
                            radius: shrapnelRadius,
                            color: SHELL_ATOM_BLAST_COLOR,
                            durationMs: 260,
                        });
                        const sourceActor = self.toCombatActorRef();
                        const hitTargets = livingInCircle(self.game, ox, oy, shrapnelRadius, (ent) => {
                            if (ent === self || (myTeam !== null && ent.relationsData.values.team === myTeam)) return false;
                            if ((ent.entityTags & EntityTags.isShape) !== 0 || ent.isShield() || ent.isPhased() || ent.damageReduction <= 0) return false;
                            return ent.isTankLikeTarget() || ent.isDrone();
                        });
                        for (let i = 0; i < hitTargets.length; i++) {
                            const tgt = hitTargets[i];
                            const mobMul = (tgt.entityTags & EntityTags.isMob) !== 0 ? 8 : 1;
                            const settled = computeSettledDamage({
                                rawDamage: rawBase * mobMul * self.damageFactor(tgt, "skill") * tgt.damageReduction,
                                attackerDamageBoost: self.effects.summary.damageBoost,
                                attackerSuppression: self.effects.summary.suppression,
                                attackerPhased: self.isPhased(),
                                attackerShieldbreaker: self.effects.summary.hasShieldbreaker,
                                targetVulnerability: tgt.effects.summary.vulnerability,
                                targetDefensePoints: tgt.getEffectiveDefensePoints(),
                                targetForcefieldReduction: tgt.getForcefieldReduction(),
                                targetPhased: tgt.isPhased(),
                            });
                            if (settled.finalDamage > 0) {
                                tgt.receiveDamage(self, settled.finalDamage, {
                                    isSkill: true,
                                    isWeapon: false,
                                    skillSlot: "passive",
                                    preMitigationDamage: settled.preMitigationDamage,
                                    sourceActor,
                                    dpMul: settled.dpMul,
                                });
                            }
                            if (Entity.exists(tgt) && !tgt.deletionAnimation && tgt.healthData.values.health > 0.0001) {
                                tgt.applyEffect("cracked", {
                                    durationSec: 4,
                                    crackTarget: tgt.isPveDefenseTarget() ? "mob" : undefined,
                                    sourceActor,
                                    isSkill: true,
                                });
                            }
                        }
                        void nowTick;
                    },
                    onStateChanged: (nowTick) => {
                        if (!ownerTank) return;
                        const curView = ownerTank.passiveController.createView(nowTick);
                        syncHud(curView);
                    },
                });
                view.tank.shieldProvider = shieldSet;

                shieldRebuildBridge.set(view.tank, (nowTick: number) => {
                    if (!shieldSet || !ownerTank) return;
                    const changed = shieldSet.rebuildAllImmediately(nowTick);
                    const curView = ownerTank.passiveController.createView(nowTick);
                    if (changed) {
                        curView.markTriggered();
                    }
                    syncHud(curView);
                });

                syncHud(view);
            },

            onTick(view) {
                if (!shieldSet) return;
                shieldSet.tick(view.tick, view.empSuppressed);
                shieldSet.syncPositions();
                syncHud(view);
            },

            onCleanup(tank) {
                shieldRebuildBridge.delete(tank);
                if (shieldSet) {
                    if (tank.shieldProvider === shieldSet) {
                        tank.shieldProvider = null;
                    }
                    shieldSet.onOwnerDestroyed();
                    shieldSet = null;
                }
                ownerTank = null;
            },
        };
    },
};
