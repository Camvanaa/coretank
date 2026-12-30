import {
    AbilityPassiveStatus,
    TetherKind,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { Color, EntityTags, StyleFlags } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import ObjectEntity from "../../../Entity/Object";
import TankBody from "../../../Entity/Tank/TankBody";
import type { ActiveTether } from "../types";
import { Deployable, SkillBullet } from "../../deployables";
import { healTank } from "../../heal";
import { findSpatialAutoAimTarget } from "../../vision";
import { marsTargetTier } from "./mars";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
} from "../types";

const NUO_COLOR = 0xffd84d;
const NUO_SPEED_KEY = "nuo_harmony_speed";
const NUO_DMG_KEY = "nuo_harmony_dmg";
const NUO_DP_KEY = "nuo_harmony_dp";

class NuoCompanionDrone extends Deployable {
    private orbitAngle = 0;
    private nextFireTickFloat: number;
    private readonly baseIntervalTicks: number;
    private readonly beamDamageFactor: number;

    public constructor(ownerTank: TankBody, intervalSec: number, beamDamageFactor: number) {
        super({
            ownerTank,
            x: ownerTank.positionData.values.x,
            y: ownerTank.positionData.values.y,
            angleRad: ownerTank.positionData.values.angle,
            radius: 18,
            health: ownerTank.skillHealth,
            lifeTicks: null,
            sides: 4,
            color: Color.EmblemWhite,
            borderWidth: 4.5,
            collisionMode: "none",
            collisionDamage: 0,
            pushFactor: 0,
            absorbtionFactor: 0,
            targetableByAutoAim: false,
            autoAimPriority: 0,
            showHealthbar: false,
            countTowardCap: false,
        });
        this.damageReduction = 0;
        this.baseIntervalTicks = Math.max(3, intervalSec * SERVER_TPS);
        this.beamDamageFactor = beamDamageFactor;
        this.nextFireTickFloat = this.game.tick + 3;

        const core = new ObjectEntity(this.game);
        core.setParent(this);
        core.relationsData.values.owner = this;
        core.relationsData.values.team = this.relationsData.values.team;
        core.physicsData.values.sides = 1;
        core.physicsData.values.size = 8;
        core.styleData.values.color = Color.EmblemGold;
        core.styleData.values.borderWidth = 3.5;
        core.styleData.values.flags |= StyleFlags.showsAboveParent;
    }

    public override applyPhysics(): void {
        if (!this.deletionAnimation && !this.isEnded && Entity.exists(this.ownerTank)) {
            this.orbitAngle += 0.07;
            const r = this.ownerTank.physicsData.values.size + 46;
            this.positionData.x = this.ownerTank.positionData.values.x + Math.cos(this.orbitAngle) * r;
            this.positionData.y = this.ownerTank.positionData.values.y + Math.sin(this.orbitAngle) * r;
            this.velocity.set({ x: 0, y: 0 });
        }
        super.applyPhysics();
    }

    protected override onDeployableTick(tick: number): void {
        const owner = this.ownerTank;
        if (!Entity.exists(owner) || owner.deletionAnimation || owner.effects.summary.isPacified || owner.isPhased()) return;

        const origin = this.positionData.values;
        const target = findSpatialAutoAimTarget(owner, origin, 1050, {
            excludeShapes: true,
            isNewTarget: true,
            tierFn: marsTargetTier,
        });
        if (!target) {
            this.positionData.angle = owner.positionData.values.angle;
            return;
        }
        const aimAngle = Math.atan2(
            target.positionData.values.y - origin.y,
            target.positionData.values.x - origin.x,
        );
        this.positionData.angle = aimAngle;

        if (tick >= Math.round(this.nextFireTickFloat)) {
            const twin = owner.coreTemper >= 6;
            const offsets = twin ? [-0.07, 0.07] : [0];
            for (let i = 0; i < offsets.length; i++) {
                new SkillBullet({
                    ownerTank: owner,
                    sourceEntity: this,
                    x: origin.x + Math.cos(aimAngle + offsets[i]) * 20,
                    y: origin.y + Math.sin(aimAngle + offsets[i]) * 20,
                    angleRad: aimAngle + offsets[i],
                    width: 14,
                    sides: 4,
                    borderWidth: 4.5,
                    color: Color.EmblemGold,
                    speedFactor: 1.55,
                    damageFactor: this.beamDamageFactor,
                    penetrationFactor: 0.75,
                    lifeFactor: 0.8,
                    skillSlot: "active",
                });
            }
            const intervalScale = owner.coreTemper >= 2 ? 0.5 : 1;
            this.nextFireTickFloat = tick + Math.max(3, this.baseIntervalTicks * intervalScale);
        }
    }
}

/** Bridge allowing passive `onDealDamage` to build active Harmony stacks cleanly. */
const nuoHitBridge = new WeakMap<TankBody, (tick: number) => void>();
const nuoHarmonyBonusMap = new WeakMap<TankBody, number>();

export const NuoKit: CoreKit = {
    coreId: "nuo",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const p = def.params;
        const durationSec = p.durationSec ?? 9;
        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));
        const linkRange = p.linkRange ?? 1400;
        const breakRange = p.breakRange ?? 1800;
        const breakRangeSq = breakRange * breakRange;
        const droneIntervalSec = p.droneFireIntervalSec ?? 0.5;
        const droneDamageFactor = p.droneDamageFactor ?? 0.35;
        const speedBonus = p.speedBonus ?? 0.25;
        const baseHealRate = p.healPerSecRatio ?? 0.045;
        const baseMaxStacks = Math.max(1, Math.round(p.maxStacks ?? 10));
        const damagePerStack = p.damagePerStack ?? 0.035;
        const dpPerStack = p.dpPerStack ?? 6;

        let active = false;
        let activeEndsTick = 0;
        let linkedAlly: TankBody | null = null;
        let tetherLine: ActiveTether | null = null;
        let drone: NuoCompanionDrone | null = null;
        let harmonyStacks = 0;

        const maxStacksFor = (owner: TankBody) => (owner.coreTemper >= 6 ? 14 : baseMaxStacks);

        const dropLink = (owner: TankBody, nowTick: number) => {
            if (tetherLine) {
                owner.game.dropTether?.(tetherLine);
                tetherLine = null;
            }
            if (linkedAlly && Entity.exists(linkedAlly)) {
                linkedAlly.effects.removeSpeedBySourceKey(NUO_SPEED_KEY, nowTick);
                linkedAlly.effects.removeDamageBoostBySourceKey(NUO_DMG_KEY, nowTick);
                linkedAlly.effects.removeDefenseBySourceKey(NUO_DP_KEY, nowTick);
            }
            linkedAlly = null;
        };

        const dropDrone = () => {
            if (drone && !drone.isEnded) {
                drone.expire("manual", false);
            }
            drone = null;
        };

        const findNearestAlly = (owner: TankBody): TankBody | null => {
            const team = owner.relationsData.values.team;
            if (!team) return null;
            const ox = owner.positionData.values.x;
            const oy = owner.positionData.values.y;
            let best: TankBody | null = null;
            let bestDistSq = linkRange * linkRange;
            for (const client of owner.game.clients) {
                const mate = client.camera?.cameraData.values.player;
                if (!TankBody.isTank(mate) || mate === owner || mate.deletionAnimation) continue;
                if (mate.relationsData.values.team !== team || mate.healthData.values.health <= 0.0001) continue;
                if (owner.game.arena.domeGrid?.between(owner.positionData.values, mate.positionData.values)) continue;
                const dSq = (mate.positionData.values.x - ox) ** 2 + (mate.positionData.values.y - oy) ** 2;
                if (dSq <= bestDistSq) {
                    bestDistSq = dSq;
                    best = mate;
                }
            }
            return best;
        };

        const syncHarmonyBuffs = (owner: TankBody, remSec: number) => {
            const dmg = harmonyStacks * damagePerStack;
            const extraFullHpDp =
                owner.coreTemper >= 4 &&
                owner.healthData.values.health >= owner.healthData.values.maxHealth * 0.95
                    ? Math.round(owner.temperVal(0, 35, 4))
                    : 0;
            const dp = harmonyStacks * dpPerStack + extraFullHpDp;
            nuoHarmonyBonusMap.set(owner, dmg);

            const applyTo = (recipient: TankBody) => {
                recipient.applyEffect("speed", { durationSec: remSec, amount: speedBonus, sourceKey: NUO_SPEED_KEY });
                if (dmg > 0) {
                    recipient.applyEffect("damage_boost", { durationSec: remSec, amount: dmg, sourceKey: NUO_DMG_KEY });
                }
                if (dp > 0) {
                    recipient.applyEffect("defense", { durationSec: remSec, amount: dp, sourceKey: NUO_DP_KEY });
                }
            };
            applyTo(owner);
            if (linkedAlly && Entity.exists(linkedAlly) && !linkedAlly.deletionAnimation) {
                applyTo(linkedAlly);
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
                harmonyStacks = 0;
                nuoHarmonyBonusMap.set(owner, 0);
                nuoHitBridge.set(owner, (tick) => {
                    if (!active) return;
                    const cap = maxStacksFor(owner);
                    const remSec = Math.max(0.2, (activeEndsTick - tick) / SERVER_TPS);
                    if (harmonyStacks < cap) {
                        const prev = harmonyStacks;
                        harmonyStacks = Math.min(cap, harmonyStacks + 1);
                        syncHarmonyBuffs(owner, remSec);
                        if (prev < cap && harmonyStacks >= cap) {
                            owner.game.emitVisualEvent?.({
                                kind: VisualEventKind.HarmonyChord,
                                x: owner.positionData.values.x,
                                y: owner.positionData.values.y,
                                radius: Math.max(125, owner.physicsData.values.size * 2.7),
                                color: NUO_COLOR,
                                durationMs: 420,
                            });
                        }
                    }
                });
                owner.activeKitHooks = {
                    reloadBonus: () => {
                        if (!active || owner.coreTemper < 2) return 0;
                        return harmonyStacks >= maxStacksFor(owner) ? owner.temperVal(0, 0.16, 2) : 0;
                    },
                    elementalPierceBonus: () => {
                        if (!active || owner.coreTemper < 2) return 0;
                        return harmonyStacks >= maxStacksFor(owner) ? owner.temperVal(0, 0.15, 2) : 0;
                    },
                };
            },

            onActivate(ctx) {
                const self = ctx.tank;
                dropLink(self, ctx.tick);
                dropDrone();

                active = true;
                activeEndsTick = ctx.tick + durationTicks;
                harmonyStacks = self.coreTemper >= 1 ? Math.min(maxStacksFor(self), 4) : 0;

                const ally = findNearestAlly(self);
                if (ally) {
                    linkedAlly = ally;
                    tetherLine = self.game.addTether?.(self, ally, TetherKind.Repair, NUO_COLOR) ?? null;
                } else {
                    drone = new NuoCompanionDrone(self, droneIntervalSec, droneDamageFactor);
                }

                if (self.coreTemper >= 1) {
                    self.effects.cleanseDebuffs(ctx.tick, "movement");
                    linkedAlly?.effects.cleanseDebuffs(ctx.tick, "movement");
                }
                syncHarmonyBuffs(self, durationSec);

                ctx.emitVisual({
                    kind: VisualEventKind.HarmonyChord,
                    x: self.positionData.values.x,
                    y: self.positionData.values.y,
                    radius: Math.max(148, self.physicsData.values.size * 3.1),
                    color: NUO_COLOR,
                    durationMs: 440,
                });
                if (linkedAlly && Entity.exists(linkedAlly)) {
                    ctx.emitVisual({
                        kind: VisualEventKind.HarmonyChord,
                        x: linkedAlly.positionData.values.x,
                        y: linkedAlly.positionData.values.y,
                        radius: Math.max(120, linkedAlly.physicsData.values.size * 2.6),
                        color: NUO_COLOR,
                        durationMs: 420,
                    });
                }

                return { started: true, durationTicks };
            },

            onActiveTick(ctx, elapsed) {
                const self = ctx.tank;
                const remSec = Math.max(0.2, (durationTicks - elapsed) / SERVER_TPS);

                if (linkedAlly) {
                    const valid =
                        Entity.exists(linkedAlly) &&
                        !linkedAlly.deletionAnimation &&
                        linkedAlly.healthData.values.health > 0.0001 &&
                        !self.game.arena.domeGrid?.between(self.positionData.values, linkedAlly.positionData.values) &&
                        (linkedAlly.positionData.values.x - self.positionData.values.x) ** 2 +
                            (linkedAlly.positionData.values.y - self.positionData.values.y) ** 2 <=
                            breakRangeSq;
                    if (!valid) {
                        dropLink(self, ctx.tick);
                        if (!drone) {
                            drone = new NuoCompanionDrone(self, droneIntervalSec, droneDamageFactor);
                        }
                    }
                } else if (!drone || drone.isEnded) {
                    const ally = findNearestAlly(self);
                    if (ally) {
                        dropDrone();
                        linkedAlly = ally;
                        tetherLine = self.game.addTether?.(self, ally, TetherKind.Repair, NUO_COLOR) ?? null;
                    } else if (!drone || drone.isEnded) {
                        drone = new NuoCompanionDrone(self, droneIntervalSec, droneDamageFactor);
                    }
                }

                const healRate = self.temperVal(baseHealRate, 0.06, 4);
                healTank(self, (self.healthData.values.maxHealth * healRate) / SERVER_TPS);
                if (linkedAlly && Entity.exists(linkedAlly)) {
                    healTank(linkedAlly, (linkedAlly.healthData.values.maxHealth * healRate) / SERVER_TPS);
                }
                if (elapsed % 10 === 0) {
                    syncHarmonyBuffs(self, remSec);
                }
                if (elapsed % 25 === 0) {
                    ctx.emitVisual({
                        kind: VisualEventKind.HarmonyChord,
                        x: self.positionData.values.x,
                        y: self.positionData.values.y,
                        radius: Math.max(90, self.physicsData.values.size * 2.05),
                        color: NUO_COLOR,
                        durationMs: 420,
                    });
                }
            },

            onActiveEnd(ctx, reason) {
                const self = ctx.tank;
                const ally = linkedAlly;
                active = false;
                harmonyStacks = 0;
                nuoHarmonyBonusMap.set(self, 0);
                dropLink(self, ctx.tick);
                dropDrone();
                self.effects.removeSpeedBySourceKey(NUO_SPEED_KEY, ctx.tick);
                self.effects.removeDamageBoostBySourceKey(NUO_DMG_KEY, ctx.tick);
                self.effects.removeDefenseBySourceKey(NUO_DP_KEY, ctx.tick);
                if (reason === "expired") {
                    self.effects.cleanseDebuffs(ctx.tick, "all");
                    if (ally && Entity.exists(ally) && !ally.deletionAnimation) {
                        ally.effects.cleanseDebuffs(ctx.tick, "all");
                    }
                }
            },

            onCleanup(owner) {
                active = false;
                harmonyStacks = 0;
                nuoHarmonyBonusMap.delete(owner);
                nuoHitBridge.delete(owner);
                const now = owner.game.tick;
                dropLink(owner, now);
                dropDrone();
                owner.effects.removeSpeedBySourceKey(NUO_SPEED_KEY, now);
                owner.effects.removeDamageBoostBySourceKey(NUO_DMG_KEY, now);
                owner.effects.removeDefenseBySourceKey(NUO_DP_KEY, now);
                owner.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const p = def.params;
        const reloadBonus = p.reloadBonus ?? 0.08;
        const summonShare = p.summonHarmonyShare ?? 0.5;

        return {
            onSetup(view) {
                const owner = view.tank;
                owner.passiveKitHooks = {
                    reloadBonus: () => reloadBonus,
                    damageBonusAgainst: (_target, source) => {
                        if (!source.isSummonDamageSource()) return 0;
                        return (nuoHarmonyBonusMap.get(owner) ?? 0) * summonShare;
                    },
                };
                view.setStatus(AbilityPassiveStatus.Active);
                view.setTimer(0, 0);
            },

            onDealDamage(view, event) {
                if (event.amount <= 0 || event.isPoison) return;
                if ((event.victim.entityTags & (EntityTags.isTank | EntityTags.isMob)) === 0 && !event.victim.isDummy()) return;
                nuoHitBridge.get(view.tank)?.(event.tick);
            },

            onCleanup(owner) {
                owner.passiveKitHooks = null;
            },
        };
    },
};
