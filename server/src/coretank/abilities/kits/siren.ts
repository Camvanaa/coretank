import {
    AbilityPassiveStatus,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import type { Affinity } from "../../../../../shared/src/catalog/affinities";
import { weaponAffinity } from "../../../../../shared/src/catalog/affinities";
import { tps as SERVER_TPS } from "../../../config";
import { Color, EntityTags, StyleFlags } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import type LivingEntity from "../../../Entity/Live";
import ObjectEntity from "../../../Entity/Object";
import type TankBody from "../../../Entity/Tank/TankBody";
import { computeSettledDamage } from "../../damage";
import { Deployable, type DeployableEndReason } from "../../deployables";
import { computeHitReactionSplits, elementalVulnerabilityFactor, evaluateElementHit, settleElementEvents } from "../../elementCombat";
import { wallsBetween } from "../../../Physics/SolidWalls";
import { livingInCircle } from "../area";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const SIREN_COLOR = 0x7be0f2;
const SIREN_PRISM_COLOR = 0xc278ff;
const SIREN_SLOW_KEY = "siren_blizzard_slow";
const SIREN_REFLECT_SLOW_KEY = "siren_reflect_slow";
const SIREN_RESONANCE_DMG_KEY = "siren_cryo_resonance";

const CRYO_SKILL_AFFINITY: Affinity = Object.freeze({
    element: "ice",
    units: 1,
    group: "skill:siren_blizzard",
    ticks: 25,
    hits: 2,
    blunt: false,
});

/** Bridge allowing Snowstorm Blink cast (T2) to grant Cryo Resonance stacks directly. */
const sirenResonanceBridge = new WeakMap<TankBody, (addStacks: number, tick: number) => void>();

class SirenCryoAnchor extends Deployable {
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
            radius: 26,
            health: ownerTank.skillHealth,
            lifeTicks: null,
            sides: 6,
            color: ownerTank.styleData.values.color,
            borderWidth: 6,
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

        const star = new ObjectEntity(this.game);
        star.setParent(this);
        star.relationsData.values.owner = this;
        star.relationsData.values.team = this.relationsData.values.team;
        star.physicsData.values.sides = 6;
        star.physicsData.values.size = 17;
        star.styleData.values.color = Color.EmblemWhite;
        star.styleData.values.borderWidth = 4.5;
        star.styleData.values.flags |= StyleFlags.isStar | StyleFlags.showsAboveParent;
    }

    protected override onDeployableTick(): void {
        this.positionData.angle += 0.07;
    }
}

function isBossOrSuper(unit: LivingEntity): boolean {
    return unit.isExpeditionBoss() || unit.isSuperMob() || (unit.entityTags & EntityTags.isBoss) !== 0;
}

export const SirenKit: CoreKit = {
    coreId: "siren",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const p = def.params;
        const durationSec = p.durationSec ?? 7;
        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));
        const blinkDistance = p.blinkDistance ?? 320;
        const reflectReduction = Math.max(0, Math.min(0.85, p.reflectReduction ?? 0.55));
        const reflectRatio = p.reflectRatio ?? 0.4;
        const bossReflectCap = p.bossReflectCap ?? 0.05;
        const maxCastRange = p.maxCastRange ?? 1300;
        const stormRadius = p.stormRadius ?? 360;
        const baseStormSec = p.stormDurationSec ?? 5;
        const tickIntervalTicks = Math.max(1, Math.round((p.tickIntervalSec ?? 0.5) * SERVER_TPS));
        const stormDamage = p.stormDamage ?? 22;
        const mobDamageFactor = Math.max(1, p.mobDamageFactor ?? 8);
        const stormSlow = p.stormSlow ?? 0.25;
        const freezePerTick = p.freezePerTick ?? 18;

        let anchor: SirenCryoAnchor | null = null;
        let shieldActive = false;
        let stormActive = false;
        let stormX = 0;
        let stormY = 0;
        let stormEndsTick = 0;
        let nextStormTick = 0;
        let finalePending = false;

        const expireAnchor = (reason: DeployableEndReason) => {
            const cur = anchor;
            anchor = null;
            if (cur && !cur.isEnded) cur.expire(reason, true);
        };

        const pulseBlizzard = (tank: TankBody, tick: number, damageMul = 1, radiusScale = 1) => {
            if (!Entity.exists(tank) || tank.deletionAnimation || tank.healthData.values.health <= 0.0001) return;
            if (tank.effects.summary.isPacified) return;

            const game = tank.game;
            const radius = stormRadius * radiusScale;
            game.emitVisualEvent?.({
                kind: damageMul > 1.2 ? VisualEventKind.FrozenBurst : VisualEventKind.BlizzardZone,
                x: stormX,
                y: stormY,
                radius,
                color: damageMul > 1.2 ? SIREN_PRISM_COLOR : SIREN_COLOR,
                durationMs: damageMul > 1.2 ? 480 : Math.round(tickIntervalTicks * 40) + 120,
            });

            const myTeam = tank.relationsData.values.team;
            const targets = livingInCircle(game, stormX, stormY, radius, (ent) => {
                if (ent === tank) return false;
                if (myTeam !== null && ent.relationsData.values.team === myTeam) return false;
                if ((ent.entityTags & EntityTags.isShape) !== 0) return false;
                if (ent.isShield() || ent.isPhased() || ent.damageReduction <= 0) return false;
                if (wallsBetween(game, stormX, stormY, ent.positionData.values.x, ent.positionData.values.y)) return false;
                return ent.isTankLikeTarget() || ent.isDrone() || (ent.isDeployable() && ent.damageReduction > 0);
            });

            const atk = tank.effects.summary;
            const sourceActor = tank.toCombatActorRef();
            const baseRaw = stormDamage * damageMul * tank.skillDamage;
            const t6Vuln = tank.coreTemper >= 6 ? tank.temperVal(0, 0.28, 6) : 0;

            for (let i = 0; i < targets.length; i++) {
                const target = targets[i];
                if (!Entity.exists(target) || target.deletionAnimation || target.healthData.values.health <= 0.0001) continue;

                if (t6Vuln > 0) {
                    target.applyFieldExtraVuln(t6Vuln, tickIntervalTicks + 6, tick);
                }

                const mobMul = (target.entityTags & EntityTags.isMob) !== 0 ? mobDamageFactor : 1;
                let rawDamage = baseRaw * mobMul * tank.damageFactor(target, "skill") * target.damageReduction;
                const elemHit = rawDamage > 0 && target.canReceiveElements()
                    ? evaluateElementHit(tank, target, tick, {
                        isSkill: true,
                        isWeapon: false,
                        skillSlot: "active",
                        sourceActor,
                        affinityOverride: CRYO_SKILL_AFFINITY,
                    })
                    : null;
                if (elemHit && elemHit.multiplier !== 1) rawDamage *= elemHit.multiplier;
                rawDamage *= elementalVulnerabilityFactor(target, "ice");

                const settled = computeSettledDamage({
                    rawDamage,
                    attackerDamageBoost: atk.damageBoost,
                    attackerSuppression: atk.suppression,
                    attackerPhased: atk.isPhased,
                    attackerShieldbreaker: atk.hasShieldbreaker,
                    targetVulnerability: target.effects.summary.vulnerability,
                    extraVulnerability: target.getFieldExtraVuln(tick),
                    targetDefensePoints: target.getEffectiveDefensePoints(),
                    targetForcefieldReduction: target.getForcefieldReduction(),
                    targetPhased: target.effects.summary.isPhased,
                });

                if (settled.forcefieldAbsorbed > 0 && target.forcefieldProvider?.onAbsorb) {
                    target.forcefieldProvider.onAbsorb(settled.forcefieldAbsorbed, tick);
                }
                if (settled.finalDamage > 0) {
                    target.receiveDamage(tank, settled.finalDamage, {
                        isSkill: true,
                        isWeapon: false,
                        skillSlot: "active",
                        preMitigationDamage: settled.preMitigationDamage,
                        sourceActor,
                        damageElement: "ice",
                        dpMul: settled.dpMul,
                        reactionSplits: computeHitReactionSplits(elemHit, settled.finalDamage, 0),
                    });
                    sirenResonanceBridge.get(tank)?.(1, tick);
                }
                if (elemHit) settleElementEvents(game, target, elemHit, tick);

                if (Entity.exists(target) && !target.deletionAnimation && target.healthData.values.health > 0.0001) {
                    target.applyEffect("slow", {
                        durationSec: 1.2,
                        amount: stormSlow,
                        sourceKey: SIREN_SLOW_KEY,
                        sourceActor,
                        isSkill: true,
                    });
                    target.applyEffect("freeze", {
                        amount: freezePerTick,
                        sourceActor,
                        isSkill: true,
                    });
                }
            }
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
                maxRecasts: 1,
            },

            onSetup(owner) {
                shieldActive = false;
                stormActive = false;
                finalePending = false;
                owner.activeKitHooks = {
                    ignoreSlow: () => shieldActive && owner.coreTemper >= 4,
                };
            },

            canRecast() {
                return anchor !== null && !anchor.isEnded;
            },

            onActivate(ctx) {
                const self = ctx.tank;
                expireAnchor("manual");

                const ox = self.positionData.values.x;
                const oy = self.positionData.values.y;
                const dx = ctx.aimX - ox;
                const dy = ctx.aimY - oy;
                const aimDist = Math.hypot(dx, dy);
                const dirAngle = aimDist > 1e-4 ? Math.atan2(dy, dx) : self.positionData.values.angle;

                anchor = new SirenCryoAnchor(self, ox, oy, (dead) => {
                    if (anchor === dead) anchor = null;
                });

                const destX = ox + Math.cos(dirAngle) * blinkDistance;
                const destY = oy + Math.sin(dirAngle) * blinkDistance;
                const dest = self.safeBlinkTo(destX, destY, ox, oy);

                const castDist = Math.min(maxCastRange, Math.max(120, aimDist));
                stormX = ox + Math.cos(dirAngle) * castDist;
                stormY = oy + Math.sin(dirAngle) * castDist;
                const stormSec = self.coreTemper >= 1 ? self.temperVal(baseStormSec, 6.5, 1) : baseStormSec;
                stormEndsTick = ctx.tick + Math.max(1, Math.round(stormSec * SERVER_TPS));
                stormActive = true;
                finalePending = self.coreTemper >= 6;
                shieldActive = true;
                self.activeDirectDamageReduction = reflectReduction;

                if (self.coreTemper >= 4) {
                    self.effects.cleanseDebuffs(ctx.tick, "slow");
                }
                if (self.coreTemper >= 2) {
                    sirenResonanceBridge.get(self)?.(2, ctx.tick);
                }

                ctx.emitVisual({
                    kind: VisualEventKind.Dash,
                    x: ox,
                    y: oy,
                    to: { x: dest.x, y: dest.y },
                    radius: self.physicsData.values.size * 0.95,
                    color: SIREN_COLOR,
                    durationMs: 280,
                });
                ctx.emitVisual({
                    kind: VisualEventKind.BlizzardZone,
                    x: dest.x,
                    y: dest.y,
                    radius: Math.max(76, self.physicsData.values.size * 1.85),
                    color: SIREN_PRISM_COLOR,
                    durationMs: 520,
                });

                if (self.coreTemper >= 1) {
                    pulseBlizzard(self, ctx.tick);
                } else {
                    ctx.emitVisual({
                        kind: VisualEventKind.BlizzardZone,
                        x: stormX,
                        y: stormY,
                        radius: stormRadius,
                        color: SIREN_COLOR,
                        durationMs: Math.round(tickIntervalTicks * 40) + 120,
                    });
                }
                nextStormTick = ctx.tick + tickIntervalTicks;

                return { started: true, durationTicks, allowRecast: true };
            },

            onActiveTick(ctx, elapsed) {
                const self = ctx.tank;
                if (shieldActive && elapsed % 8 === 0) {
                    ctx.emitVisual({
                        kind: VisualEventKind.BlizzardZone,
                        x: self.positionData.values.x,
                        y: self.positionData.values.y,
                        radius: Math.max(76, self.physicsData.values.size * 1.85),
                        color: SIREN_PRISM_COLOR,
                        durationMs: 380,
                    });
                }
                if (!stormActive) return;
                if (ctx.tick >= stormEndsTick) {
                    stormActive = false;
                    if (finalePending) {
                        finalePending = false;
                        pulseBlizzard(self, ctx.tick, self.temperVal(1, 2.2, 6));
                    }
                    return;
                }
                if (ctx.tick >= nextStormTick) {
                    pulseBlizzard(self, ctx.tick);
                    nextStormTick += tickIntervalTicks;
                }
            },

            onActiveDamaged(ctx, event) {
                if (!shieldActive || event.isPoison || event.isReflected || event.preMitigationDamage <= 0) return;
                const self = ctx.tank;
                let attacker: LivingEntity | null = event.sourceActor?.ownerTank ?? null;
                if (!attacker && event.source) {
                    const resolved = event.source.resolveCombatOwnerLiving() ?? event.source;
                    if (resolved.isTankLikeTarget()) attacker = resolved;
                }
                if (!attacker || attacker === self || !Entity.exists(attacker) || attacker.deletionAnimation) return;
                const myTeam = self.relationsData.values.team;
                if (myTeam !== null && attacker.relationsData.values.team === myTeam) return;

                const mitigated = event.preMitigationDamage * reflectReduction;
                const rawReflect = mitigated * reflectRatio * self.damageFactor(attacker, "reflect") * attacker.damageReduction;
                if (rawReflect <= 0) return;

                const atk = self.effects.summary;
                const settled = computeSettledDamage({
                    rawDamage: rawReflect,
                    attackerDamageBoost: atk.damageBoost,
                    attackerSuppression: atk.suppression,
                    attackerPhased: atk.isPhased,
                    attackerShieldbreaker: atk.hasShieldbreaker,
                    targetVulnerability: attacker.effects.summary.vulnerability,
                    targetDefensePoints: attacker.getEffectiveDefensePoints(),
                    targetForcefieldReduction: attacker.getForcefieldReduction(),
                    targetPhased: attacker.effects.summary.isPhased,
                });

                let finalDmg = settled.finalDamage;
                if (bossReflectCap > 0 && isBossOrSuper(attacker)) {
                    const cap = attacker.healthData.values.maxHealth * bossReflectCap;
                    if (cap > 0 && finalDmg > cap) finalDmg = cap;
                }
                if (finalDmg > 0) {
                    attacker.receiveDamage(self, finalDmg, {
                        isSkill: true,
                        isWeapon: false,
                        skillSlot: "active",
                        isReflected: true,
                        preMitigationDamage: settled.preMitigationDamage,
                        sourceActor: self.toCombatActorRef(),
                        damageElement: self.coreTemper >= 4 ? "ice" : null,
                        dpMul: settled.dpMul,
                    });
                    if (self.coreTemper >= 4 && Entity.exists(attacker) && !attacker.deletionAnimation) {
                        attacker.applyEffect("slow", {
                            durationSec: 2,
                            amount: self.temperVal(0, 0.2, 4),
                            sourceKey: SIREN_REFLECT_SLOW_KEY,
                            sourceActor: self.toCombatActorRef(),
                            isSkill: true,
                        });
                    }
                    self.game.emitVisualEvent?.({
                        kind: VisualEventKind.Arc,
                        x: self.positionData.values.x,
                        y: self.positionData.values.y,
                        to: { x: attacker.positionData.values.x, y: attacker.positionData.values.y },
                        radius: 26,
                        color: SIREN_PRISM_COLOR,
                        durationMs: 180,
                    });
                }
            },

            onRecast(ctx) {
                if (!anchor || anchor.isEnded) return { consumed: false };
                const self = ctx.tank;
                const departX = self.positionData.values.x;
                const departY = self.positionData.values.y;
                const { x, y } = anchor.positionData.values;
                expireAnchor("manual");
                const dest = self.safeBlinkTo(x, y, x, y);

                if (finalePending) {
                    finalePending = false;
                    pulseBlizzard(self, ctx.tick, self.temperVal(1, 2.2, 6));
                }
                stormActive = false;

                ctx.emitVisual({
                    kind: VisualEventKind.Dash,
                    x: departX,
                    y: departY,
                    to: { x: dest.x, y: dest.y },
                    radius: self.physicsData.values.size * 0.95,
                    color: SIREN_PRISM_COLOR,
                    durationMs: 280,
                });
                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: dest.x,
                    y: dest.y,
                    radius: 105,
                    color: SIREN_COLOR,
                    durationMs: 280,
                });

                return { consumed: true, endActive: true };
            },

            onActiveEnd(ctx, reason) {
                if (finalePending && reason === "expired") {
                    finalePending = false;
                    pulseBlizzard(ctx.tank, ctx.tick, ctx.tank.temperVal(1, 2.2, 6));
                }
                finalePending = false;
                stormActive = false;
                shieldActive = false;
                ctx.tank.activeDirectDamageReduction = 0;
                expireAnchor(reason === "death" ? "owner_died" : "expired");
            },

            onCleanup(owner) {
                finalePending = false;
                stormActive = false;
                shieldActive = false;
                owner.activeDirectDamageReduction = 0;
                expireAnchor("manual");
                owner.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const p = def.params;
        const stackDurationSec = p.stackDurationSec ?? 4;
        const stackDurationTicks = Math.max(1, Math.round(stackDurationSec * SERVER_TPS));
        const damagePerStack = p.damagePerStack ?? 0.08;
        const elemPiercePerStack = p.elemPiercePerStack ?? 0.06;
        const baseMaxStacks = Math.max(1, Math.round(p.maxStacks ?? 3));

        let stacks = 0;
        let expiresTick = 0;
        let currentView: PassiveControllerView | null = null;

        const maxFor = (owner: TankBody) => (owner.coreTemper >= 2 ? 4 : baseMaxStacks);

        const grantStacks = (owner: TankBody, add: number, tick: number) => {
            if (!owner.effects.summary.canTriggerPassives || add <= 0) return;
            const cap = maxFor(owner);
            const cur = tick < expiresTick ? stacks : 0;
            stacks = Math.min(cap, cur + add);
            expiresTick = tick + stackDurationTicks;
            owner.applyEffect("damage_boost", {
                durationSec: stackDurationSec,
                amount: stacks * damagePerStack,
                sourceKey: SIREN_RESONANCE_DMG_KEY,
            });
            if (currentView) {
                currentView.setCharges(stacks, cap);
                currentView.setStatus(AbilityPassiveStatus.Active);
                currentView.setTimer(stackDurationTicks, stackDurationTicks);
                currentView.markTriggered();
            }
        };

        return {
            onSetup(view) {
                currentView = view;
                stacks = 0;
                expiresTick = 0;
                const owner = view.tank;
                sirenResonanceBridge.set(owner, (n, tick) => grantStacks(owner, n, tick));
                owner.passiveKitHooks = {
                    elementalPierceBonus: (tick) => (stacks > 0 && tick < expiresTick ? stacks * elemPiercePerStack : 0),
                    onElementTriggered: (_target, tick) => grantStacks(owner, 1, tick),
                };
                view.setCharges(0, maxFor(owner));
                view.setStatus(AbilityPassiveStatus.Ready);
                view.setTimer(0, 0);
            },

            onTick(view) {
                currentView = view;
                const cap = maxFor(view.tank);
                if (stacks > 0 && view.tick >= expiresTick) {
                    stacks = 0;
                    expiresTick = 0;
                    view.tank.effects.removeDamageBoostBySourceKey(SIREN_RESONANCE_DMG_KEY, view.tick);
                }
                view.setCharges(stacks, cap);
                if (stacks > 0 && view.tick < expiresTick) {
                    view.setStatus(AbilityPassiveStatus.Active);
                    view.setTimer(expiresTick - view.tick, stackDurationTicks);
                } else {
                    view.setStatus(AbilityPassiveStatus.Ready);
                    view.setTimer(0, 0);
                }
            },

            onDealDamage(view, event) {
                if (event.amount <= 0 || event.victim.isShield() || event.victim.isProjectile()) return;
                const wid = event.source?.getElementWeaponId();
                if (wid && weaponAffinity(wid).element !== null) {
                    grantStacks(view.tank, 1, event.tick);
                }
            },

            onCleanup(owner) {
                sirenResonanceBridge.delete(owner);
                currentView = null;
                stacks = 0;
                expiresTick = 0;
                owner.effects.removeDamageBoostBySourceKey(SIREN_RESONANCE_DMG_KEY, owner.game.tick);
                owner.passiveKitHooks = null;
            },
        };
    },
};
