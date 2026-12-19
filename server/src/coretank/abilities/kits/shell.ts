import {
    AbilityPassiveStatus,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { EntityTags, Stat } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import LivingEntity from "../../../Entity/Live";
import ObjectEntity from "../../../Entity/Object";
import Drone from "../../../Entity/Tank/Projectile/Drone";
import type TankBody from "../../../Entity/Tank/TankBody";
import { computeSettledDamage } from "../../damage";
import { PhysicalShieldSet } from "../../shields";
import { isEntityInCircleArea } from "../area";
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
 *   - Press F -> 1s (`25` ticks) +70% speed surge, then detonates around Shell:
 *   - Radius `280`, raw damage `35 + 4 * BodyDamageStatPoints` (35 at 0 pts, 75 at 10 pts),
 *     settled through CoreTank's 4-stage pipeline (bypasses enemy shields since Atom is non-projectile).
 *   - Affects ONLY enemy TankBodies, enemy Drones/Minions/Swarm/NecromancerSquares, and vulnerable
 *     enemy Deployables (skips arena shapes, allies, self, shields, and invulnerable beacons).
 *   - Knocks surviving affected targets outward at `45/tick`.
 *   - Immediately rebuilds all physical shield plates (and restores damaged plates to full 45 HP).
 *   - Cooldown `7s` (`175` ticks) starts at detonation (`on_end`).
 * - Passive · Physical Shields (`物理护盾`):
 *   - 2 independent `45 HP` physical shield plates at `±35°` hugging Shell's hull outer edge.
 *   - Each destroyed plate rebuilds independently after `10s` (`250` ticks).
 *   - During EMP: intact plates stay up, and any due rebuild is deferred until EMP ends.
 */
export const ShellKit: CoreKit = {
    coreId: "shell",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const p = def.params;
        const chargeDurationSec = p.chargeDurationSec ?? 1;
        const chargeTicks = Math.max(1, Math.round(chargeDurationSec * SERVER_TPS));
        const speedBonus = p.speedBonus ?? 0.7;
        const blastRadius = p.blastRadius ?? 280;
        const blastBaseDamage = p.blastBaseDamage ?? 35;
        const blastBodyDamagePerPoint = p.blastBodyDamagePerPoint ?? 4;
        const blastKnockbackPerTick = p.blastKnockbackPerTick ?? 45;
        const rebuildsShields = (p.rebuildsPhysicalShields ?? 1) > 0;

        const clearSpeedBuff = (tank: TankBody, nowTick: number) => {
            tank.effects.removeSpeedBySourceKey(SHELL_ATOM_SOURCE_KEY, nowTick);
        };

        const detonateAtom = (ctx: ActiveAbilityContext) => {
            const self = ctx.tank;
            const game = self.game;
            const ox = self.positionData.values.x;
            const oy = self.positionData.values.y;
            const myTeam = self.relationsData.values.team;

            ctx.emitVisual({
                kind: VisualEventKind.BlastRing,
                x: ox,
                y: oy,
                radius: blastRadius,
                color: SHELL_ATOM_BLAST_COLOR,
                durationMs: SHELL_ATOM_BLAST_VISUAL_MS,
            });

            // Atom raw damage formula (docs/plan/04-cores.md): 35 + 4 * BodyDamage stat points
            const statLevels = self.cameraEntity.cameraData?.values.statLevels.values;
            const bodyDamagePoints = statLevels ? statLevels[Stat.BodyDamage] : 0;
            const rawBaseDamage = blastBaseDamage + blastBodyDamagePerPoint * bodyDamagePoints;

            // Spatial query for affected targets (fallback to active entity list only if called outside tick/HashGrid)
            const targets: LivingEntity[] = [];
            const consider = (ent: Entity | null | undefined) => {
                if (!Entity.exists(ent) || ent === self || !LivingEntity.isLive(ent)) return;
                if (ent.isChild || ent.deletionAnimation || ent.healthData.values.health <= 0.0001) return;
                if (myTeam !== null && ent.relationsData.values.team === myTeam) return;
                if ((ent.entityTags & EntityTags.isShape) !== 0) return;
                if (ent.isShield()) return; // Non-projectile AoE bypasses shields

                // Atom affects ONLY enemy tanks/dummies, drones/minions, and vulnerable deployables
                const isTank = ent.isTankLikeTarget();
                const isDrone = ent instanceof Drone;
                const isDeployable = ent.isDeployable() && ent.damageReduction > 0;
                if (!isTank && !isDrone && !isDeployable) return;

                if (!isEntityInCircleArea(ox, oy, blastRadius, ent)) return;

                targets.push(ent);
            };

            let queriedViaHash = false;
            try {
                const nearby = game.entities.collisionManager.retrieve(ox, oy, blastRadius, blastRadius);
                queriedViaHash = true;
                const maxWord = Math.min(nearby.maxWord, game.entities.lastId >>> 5);
                for (let i = 0; i <= maxWord; i++) {
                    let chunk = nearby.data[i];
                    while (chunk) {
                        const bit = chunk & -chunk;
                        const bitIdx = 31 - Math.clz32(bit);
                        chunk ^= bit;
                        const id = (i << 5) + bitIdx;
                        consider(game.entities.inner[id]);
                    }
                }
            } catch {
                // HashGrid is locked only in direct unit-test calls outside preTick/postTick
                queriedViaHash = false;
            }

            if (!queriedViaHash) {
                for (let id = 0; id <= game.entities.lastId; id++) {
                    const ent = game.entities.inner[id];
                    if (ObjectEntity.isObject(ent) && ent.isPhysical) {
                        consider(ent);
                    }
                }
            }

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

                const rawDamage = rawBaseDamage * target.damageReduction;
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
                    });
                }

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
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onActivate(ctx) {
                ctx.tank.applyEffect("speed", {
                    durationSec: chargeDurationSec,
                    amount: speedBonus,
                    sourceKey: SHELL_ATOM_SOURCE_KEY,
                });
                return { started: true, durationTicks: chargeTicks };
            },

            onActiveEnd(ctx, reason) {
                clearSpeedBuff(ctx.tank, ctx.tick);
                if (reason === "expired") {
                    detonateAtom(ctx);
                }
            },

            onCleanup(tank) {
                clearSpeedBuff(tank, tank.game.tick);
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const p = def.params;
        const plateCount = Math.max(1, Math.round(p.plateCount ?? 2));
        const angleOffsetDeg = p.plateAngleOffsetDeg ?? 35;
        const plateHealth = p.plateHealth ?? 45;
        const plateRebuildSec = p.plateRebuildSec ?? 10;
        const rebuildTicks = Math.max(1, Math.round(plateRebuildSec * SERVER_TPS));

        // Symmetric ±angleOffsetDeg angles (for default 2 plates: +35 deg, -35 deg)
        const angleOffsetRad = (angleOffsetDeg * Math.PI) / 180;
        const plateAngles: number[] =
            plateCount === 2
                ? [angleOffsetRad, -angleOffsetRad]
                : Array.from({ length: plateCount }, (_, idx) => {
                      if (plateCount === 1) return 0;
                      const t = idx / (plateCount - 1);
                      return -angleOffsetRad + t * 2 * angleOffsetRad;
                  });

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
                    plateHealth,
                    rebuildTicks,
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
