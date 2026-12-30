import {
    AbilityPassiveStatus,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { EntityTags, PhysicsFlags } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import type TankBody from "../../../Entity/Tank/TankBody";
import { healTank } from "../../heal";
import { canHitInArea, isShot, livingInCircle } from "../area";
import type {
    ActiveAbilityContext,
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const RAVANA_PHASE_SPEED_SOURCE = "ravana_phase_speed";
const RAVANA_POST_DAMAGE_SOURCE = "ravana_post_damage";
const RAVANA_COLOR = 0xff9f38;
const RAVANA_WAVE_COLOR = 0xffd84d;

export const RavanaKit: CoreKit = {
    coreId: "ravana",

    createActive(def: ActiveSkillDef, tank?: TankBody): ActiveAbilityHandler {
        const p = def.params;
        const temper = tank?.coreTemper ?? 0;
        const maxCharges = temper >= 6 ? 3 : Math.max(1, Math.round(p.maxCharges ?? 2));
        const phaseSec = p.phaseSec ?? 2;
        const phaseTicks = Math.max(1, Math.round(phaseSec * SERVER_TPS));
        const baseSpeedBonus = p.speedBonus ?? 0.55;
        const pulsePush = p.pulsePush ?? 32;
        const postPhaseSec = p.postPhaseSec ?? 3;
        const postPhaseTicks = Math.max(1, Math.round(postPhaseSec * SERVER_TPS));
        const basePostDamage = p.postDamageBonus ?? 0.32;
        const postReloadBonus = p.postReloadBonus ?? 0.18;

        let postPhaseUntilTick = 0;
        let t6BurstUntilTick = 0;

        const emitExitWave = (ctx: ActiveAbilityContext) => {
            const self = ctx.tank;
            if (!Entity.exists(self) || self.deletionAnimation || self.healthData.values.health <= 0.0001) return;
            if (self.effects.summary.isPacified) return;

            const t = self.coreTemper;
            const radius = t >= 1 ? self.temperVal(p.pulseRadius ?? 320, 400, 1) : (p.pulseRadius ?? 320);
            const ox = self.positionData.values.x;
            const oy = self.positionData.values.y;
            const myTeam = self.relationsData.values.team;

            ctx.emitVisual({
                kind: VisualEventKind.AsuraWave,
                x: ox,
                y: oy,
                radius,
                color: RAVANA_WAVE_COLOR,
                durationMs: 460,
            });

            const units = livingInCircle(self.game, ox, oy, radius, (ent) => {
                if (ent === self) return false;
                if (myTeam !== null && ent.relationsData.values.team === myTeam) return false;
                if ((ent.entityTags & EntityTags.isShape) !== 0) return false;
                if ((ent.physicsData.values.flags & (PhysicsFlags.isBase | PhysicsFlags.isSolidWall)) !== 0) return false;
                return canHitInArea(self, ent);
            });

            for (let i = 0; i < units.length; i++) {
                const u = units[i];
                if (!Entity.exists(u) || u.deletionAnimation) continue;
                if (t >= 1 && isShot(u) && !u.isDrone() && !u.isDeployable()) {
                    u.destroy(true);
                    continue;
                }
                if (u.isShield() || u.isPhased() || u.damageReduction <= 0) continue;
                const dx = u.positionData.values.x - ox;
                const dy = u.positionData.values.y - oy;
                const dist = Math.hypot(dx, dy);
                const ux = dist > 1e-6 ? dx / dist : Math.cos(self.positionData.values.angle);
                const uy = dist > 1e-6 ? dy / dist : Math.sin(self.positionData.values.angle);
                u.applyExternalKnockback(ux * pulsePush, uy * pulsePush);
            }

            const dmgBonus = self.temperVal(basePostDamage, 0.42, 2);
            self.applyEffect("damage_boost", {
                durationSec: postPhaseSec,
                amount: dmgBonus,
                sourceKey: RAVANA_POST_DAMAGE_SOURCE,
            });
            postPhaseUntilTick = ctx.tick + postPhaseTicks;
            if (t >= 6) {
                t6BurstUntilTick = ctx.tick + Math.round(1.5 * SERVER_TPS);
            }
        };

        return {
            config: {
                trigger: "charges",
                maxCharges,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onSetup(owner) {
                postPhaseUntilTick = 0;
                t6BurstUntilTick = 0;
                owner.activeKitHooks = {
                    reloadBonus: (_idx, tick) => {
                        let bonus = tick < postPhaseUntilTick ? postReloadBonus : 0;
                        if (owner.coreTemper >= 6 && tick < t6BurstUntilTick) {
                            bonus += owner.temperVal(0, 0.35, 6);
                        }
                        return bonus;
                    },
                    armorIgnoreAgainst: (_target, isWeapon, tick) => {
                        if (!isWeapon || owner.coreTemper < 2 || tick >= postPhaseUntilTick) return 0;
                        return owner.temperVal(0, 0.25, 2);
                    },
                    bonusCritChance: (_target, tick) => {
                        if (owner.coreTemper < 6 || tick >= t6BurstUntilTick) return 0;
                        return owner.temperVal(0, 0.25, 6);
                    },
                };
            },

            onActivate(ctx) {
                const self = ctx.tank;
                const strideBonus = (self.talents?.phaseStride?.speed ?? 0) / 100;
                self.effects.cleanseDebuffs(ctx.tick, "all");
                self.applyEffect("phase", { durationSec: phaseSec });
                self.applyEffect("speed", {
                    durationSec: phaseSec,
                    amount: baseSpeedBonus + strideBonus,
                    sourceKey: RAVANA_PHASE_SPEED_SOURCE,
                });

                ctx.emitVisual({
                    kind: VisualEventKind.AsuraWave,
                    x: self.positionData.values.x,
                    y: self.positionData.values.y,
                    radius: Math.max(115, self.physicsData.values.size * 2.5),
                    color: RAVANA_COLOR,
                    durationMs: 360,
                });

                return { started: true, durationTicks: phaseTicks };
            },

            onActiveTick(ctx) {
                const self = ctx.tank;
                if (self.coreTemper >= 4) {
                    const rate = self.temperVal(0, 0.06, 4);
                    if (rate > 0) {
                        healTank(self, (self.healthData.values.maxHealth * rate) / SERVER_TPS);
                    }
                }
            },

            onActiveEnd(ctx, reason) {
                ctx.tank.effects.removeSpeedBySourceKey(RAVANA_PHASE_SPEED_SOURCE, ctx.tick);
                if (reason === "expired") {
                    emitExitWave(ctx);
                } else if (reason === "death") {
                    postPhaseUntilTick = 0;
                    t6BurstUntilTick = 0;
                    ctx.tank.effects.removeDamageBoostBySourceKey(RAVANA_POST_DAMAGE_SOURCE, ctx.tick);
                }
            },

            onCleanup(owner) {
                postPhaseUntilTick = 0;
                t6BurstUntilTick = 0;
                const now = owner.game.tick;
                owner.effects.removeSpeedBySourceKey(RAVANA_PHASE_SPEED_SOURCE, now);
                owner.effects.removeDamageBoostBySourceKey(RAVANA_POST_DAMAGE_SOURCE, now);
                owner.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const p = def.params;
        const windowTicks = Math.max(1, Math.round((p.windowSec ?? 1.5) * SERVER_TPS));
        const hpLossRatio = p.hpLossRatio ?? 0.3;
        const cooldownTrimTicks = Math.max(1, Math.round((p.cooldownTrimSec ?? 3.5) * SERVER_TPS));
        const baseIcdSec = p.icdSec ?? def.cooldownSec ?? 8;

        const losses: { tick: number; amount: number }[] = [];
        let readyTick = 0;
        let lastIcdTotalTicks = Math.max(1, Math.round(baseIcdSec * SERVER_TPS));

        return {
            onSetup(view: PassiveControllerView) {
                losses.length = 0;
                readyTick = 0;
                view.setStatus(AbilityPassiveStatus.Ready);
                view.setTimer(0, 0);
            },

            onTick(view: PassiveControllerView) {
                while (losses.length && losses[0].tick <= view.tick - windowTicks) {
                    losses.shift();
                }
                if (readyTick > 0) {
                    if (view.noCooldown || view.tick >= readyTick) {
                        readyTick = 0;
                        view.setStatus(AbilityPassiveStatus.Ready);
                        view.setTimer(0, 0);
                    } else {
                        view.setStatus(AbilityPassiveStatus.Cooldown);
                        view.setTimer(readyTick - view.tick, lastIcdTotalTicks);
                    }
                }
            },

            onDamaged(view, event) {
                if (event.amount <= 0) return;
                const owner = view.tank;
                const maxHp = owner.healthData.values.maxHealth;
                if (maxHp <= 0) return;

                while (losses.length && losses[0].tick <= view.tick - windowTicks) {
                    losses.shift();
                }
                losses.push({ tick: view.tick, amount: event.amount });

                if (!view.noCooldown && view.tick < readyTick) return;
                let sum = 0;
                for (let i = 0; i < losses.length; i++) sum += losses[i].amount;
                if (sum < maxHp * hpLossRatio) return;

                losses.length = 0;
                const icdSec = owner.temperVal(baseIcdSec, 5.5, 4);
                lastIcdTotalTicks = Math.max(1, Math.round(icdSec * SERVER_TPS));
                readyTick = view.noCooldown ? 0 : view.tick + lastIcdTotalTicks;
                owner.abilityController.trimCooldown(view.tick, cooldownTrimTicks);
                view.markTriggered();
                view.emitVisual({
                    kind: VisualEventKind.FurnacePurge,
                    x: owner.positionData.values.x,
                    y: owner.positionData.values.y,
                    radius: Math.max(98, owner.physicsData.values.size * 2.3),
                    color: RAVANA_COLOR,
                    durationMs: 340,
                });
                if (readyTick > view.tick) {
                    view.setStatus(AbilityPassiveStatus.Cooldown);
                    view.setTimer(lastIcdTotalTicks, lastIcdTotalTicks);
                }
            },

            onResetCooldown(view) {
                readyTick = 0;
                view.setStatus(AbilityPassiveStatus.Ready);
                view.setTimer(0, 0);
            },

            onCleanup() {
                losses.length = 0;
                readyTick = 0;
            },
        };
    },
};
