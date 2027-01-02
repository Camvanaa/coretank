import {
    AbilityPassiveStatus,
    EFFECT_HIDDEN_ON_ENEMIES_MASK,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { Color, EntityTags, StyleFlags } from "../../../Const/Enums";
import ObjectEntity from "../../../Entity/Object";
import type TankBody from "../../../Entity/Tank/TankBody";
import { Entity } from "../../../Native/Entity";
import { NameGroup, ScoreGroup } from "../../../Native/FieldGroups";
import { wallsBetween } from "../../../Physics/SolidWalls";
import { computeSettledDamage } from "../../damage";
import { Deployable, type DeployableEndReason } from "../../deployables";
import { computeHitReactionSplits, evaluateElementHit, getPhysicalBluntSkillAffinity, settleElementEvents } from "../../elementCombat";
import { attachDecorativeLoadoutAppearance, type DecorativeGuardSpin } from "../../loadout";
import { livingInCircle } from "../area";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const PHANTOM_BLINK_SOURCE_KEY = "phantom_blink";
const PHANTOM_BLINK_DAMAGE_SOURCE_KEY = "phantom_blink_damage";
const PHANTOM_BEACON_COLOR = 0x35d4ff;
const PHANTOM_BLINK_DEPART_COLOR = 0x7a6cff;
const PHANTOM_BLINK_ARRIVE_COLOR = 0x35d4ff;
const PHANTOM_DECOY_BLAST_COLOR = 0x7a6cff;
const PHANTOM_DECOY_BLAST_VISUAL_MS = 460;

export interface PhantomTeleportPayload {
    readonly departX: number;
    readonly departY: number;
    readonly departAngle: number;
    readonly glideDirX: number;
    readonly glideDirY: number;
    readonly glideAccelPerTick: number;
    readonly mirrorEffectMask: number;
    readonly mirrorEffectTicks: number;
}

/** Per-tank bridge allowing Blink active recast to trigger Phantom's Afterimage passive cleanly. */
const afterimageBridge = new WeakMap<TankBody, (payload: PhantomTeleportPayload) => PhantomDecoy | null>();

/**
 * Phantom's Translocation Beacon (`位移信标`, #15):
 * - Visible to all players (blue to owner/allies, red to enemies so opponents can camp the return point).
 * - Invulnerable, non-colliding (`collisionMode: "none"`), untargetable (`targetableByAutoAim: false`),
 *   no healthbar, counts toward the 4-deployable cap, vanishes within <= 0.5s if owner dies/disconnects.
 */
export class PhantomBeacon extends Deployable {
    public constructor(
        ownerTank: TankBody,
        x: number,
        y: number,
        onDestroyed?: (deployable: Deployable, reason: DeployableEndReason) => void
    ) {
        super({
            ownerTank,
            x,
            y,
            angleRad: 0,
            radius: 26,
            health: ownerTank.skillHealth,
            lifeTicks: null, // Managed by Blink's 10s duration, recast consumption, or owner death
            sides: 8,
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

        // Immune to all direct/area damage as well
        this.damageReduction = 0;
        this.attachVisualParts();
    }

    private attachVisualParts(): void {
        // Dark outer diamond framing the core
        const outer = new ObjectEntity(this.game);
        outer.setParent(this);
        outer.relationsData.values.owner = this;
        outer.relationsData.values.team = this.relationsData.values.team;
        outer.physicsData.values.sides = 4;
        outer.physicsData.values.size = 16;
        outer.positionData.values.angle = Math.PI / 4;
        outer.styleData.values.color = Color.EmblemDark;
        outer.styleData.values.borderWidth = 4.5;
        outer.styleData.values.flags |= StyleFlags.showsAboveParent;

        // Crisp white inner diamond core
        const inner = new ObjectEntity(this.game);
        inner.setParent(this);
        inner.relationsData.values.owner = this;
        inner.relationsData.values.team = this.relationsData.values.team;
        inner.physicsData.values.sides = 4;
        inner.physicsData.values.size = 9;
        inner.positionData.values.angle = 0;
        inner.styleData.values.color = Color.EmblemWhite;
        inner.styleData.values.borderWidth = 4;
        inner.styleData.values.flags |= StyleFlags.showsAboveParent;
    }

    protected override onDeployableTick(): void {
        // Slow spin so both owner and enemies recognize the translocation beacon at a glance
        this.positionData.angle += 0.06;
    }
}

export interface PhantomDecoyOptions {
    readonly ownerTank: TankBody;
    readonly x: number;
    readonly y: number;
    readonly angleRad: number;
    readonly glideDirX: number;
    readonly glideDirY: number;
    /** Tank acceleration per tick (`baseMovementSpeed * speedMul`); steady-state speed = `10 * glideAccelPerTick`. */
    readonly glideAccelPerTick: number;
    readonly durationTicks: number;
    readonly health: number;
    readonly autoAimPriority: number;
    /** Explosion radius on natural expiry or enemy kill (0 disables blast for bare synthetic decoys). */
    readonly blastRadius?: number;
    /** Base explosion damage scaled by owner's skillDamage (0 disables blast). */
    readonly blastDamage?: number;
    /** Damage multiplier against mobs (EntityTags.isMob), default 1. */
    readonly mobDamageFactor?: number;
    readonly onDestroyed?: (deployable: Deployable, reason: DeployableEndReason) => void;
}

/**
 * Phantom's Afterimage Decoy (`残影诱饵`, #15):
 * - Visually indistinguishable from the real Phantom to enemies: exact hull radius, color,
 *   BuildInfo loadout visuals (barrels/turrets/launchers/spikes + core emblem), player name, and score.
 * - Barrels never fire; glides smoothly at Phantom's exact movement speed along the last movement
 *   direction for 6 seconds; max HP = 80% of owner's max HP; taking damage never affects owner.
 * - Breaks <= 1-unit auto-aim distance ties (`autoAimPriority = 1`) and is targetable by tank-only
 *   homing projectiles (since it looks like a tank).
 * - Detonates on natural expiry ("expired") or enemy kill ("killed") in a wall-clipped circle
 *   attributed to the owner (passive skill slot; allies/owner/shapes/shields excluded; mobDamageFactor
 *   applied to EntityTags.isMob). Silent cleanups (owner death, disconnect, hot-swap, zone clear,
 *   cap eviction, safe gate/shortcut) never detonate.
 * - Destroying the decoy does NOT count as a kill (Deployable default: 0 score, no kill toast,
 *   no `onKillAttributed`, no killer passive kill triggers).
 */
export class PhantomDecoy extends Deployable {
    public readonly isPhantomDecoy = true;
    public nameData: NameGroup = new NameGroup(this);
    public scoreData: ScoreGroup = new ScoreGroup(this);

    public readonly glideDirX: number;
    public readonly glideDirY: number;
    public readonly glideAccelPerTick: number;
    /** Exact steady-state cruising speed in world units per server tick (`10 * glideAccelPerTick`). */
    public readonly glideSpeedPerTick: number;
    public readonly blastRadius: number;
    public readonly blastDamage: number;
    public readonly mobDamageFactor: number;
    private readonly initialAngle: number;
    private readonly guards: DecorativeGuardSpin[];

    public constructor(opts: PhantomDecoyOptions) {
        const owner = opts.ownerTank;
        super({
            ownerTank: owner,
            x: opts.x,
            y: opts.y,
            angleRad: opts.angleRad,
            radius: owner.physicsData.values.size,
            health: opts.health,
            lifeTicks: opts.durationTicks,
            sides: owner.physicsData.values.sides,
            color: owner.styleData.values.color,
            borderWidth: owner.styleData.values.borderWidth,
            collisionMode: "solid",
            collisionDamage: 0,
            pushFactor: 0,
            absorbtionFactor: 0,
            targetableByAutoAim: true,
            autoAimPriority: opts.autoAimPriority,
            showHealthbar: true,
            countTowardCap: true,
            onDestroyed: opts.onDestroyed,
        });

        this.scaleFactor = owner.scaleFactor;
        this.nameData.values.name = owner.nameData.values.name;
        this.nameData.values.flags = owner.nameData.values.flags;
        this.scoreData.values.score = owner.scoreData.values.score;

        const mag = Math.hypot(opts.glideDirX, opts.glideDirY);
        this.glideDirX = mag > 1e-6 ? opts.glideDirX / mag : Math.cos(opts.angleRad);
        this.glideDirY = mag > 1e-6 ? opts.glideDirY / mag : Math.sin(opts.angleRad);
        this.glideAccelPerTick = Math.max(0, opts.glideAccelPerTick);
        this.glideSpeedPerTick = this.glideAccelPerTick * 10;
        this.blastRadius = opts.blastRadius !== undefined && opts.blastRadius > 0 ? opts.blastRadius : 0;
        this.blastDamage = opts.blastDamage !== undefined && opts.blastDamage > 0 ? opts.blastDamage : 0;
        const mf = opts.mobDamageFactor ?? 1;
        this.mobDamageFactor = Number.isFinite(mf) && mf > 0 ? mf : 1;
        this.initialAngle = opts.angleRad;

        // Seed exact steady-state velocity so tick 1 immediately moves at Phantom's full cruising speed
        this.velocity.set({
            x: this.glideDirX * this.glideSpeedPerTick,
            y: this.glideDirY * this.glideSpeedPerTick,
        });

        this.guards = owner.loadout ? attachDecorativeLoadoutAppearance(this, owner.loadout) : [];
    }

    public override getMeterSkillSlot(): "active" | "passive" | null {
        return "passive";
    }

    public override getElementRarity(): number {
        return this.ownerTank.skillRarity;
    }

    /** Hard silent removals (`destroy(false)`, e.g. arena clear / disconnect) never trigger detonation. */
    public override destroy(animate = true): void {
        if (!animate && !this.isEnded) {
            this.expire("manual", false);
            return;
        }
        super.destroy(animate);
    }

    /** Collide with enemy projectiles and enemy tanks, while gliding cleanly past arena shapes. */
    public override shouldCollideWith(other: ObjectEntity): boolean {
        if ((other.entityTags & EntityTags.isShape) !== 0) return false;
        return super.shouldCollideWith(other);
    }

    protected override onDeployableEnd(reason: DeployableEndReason): void {
        if (reason === "killed" || reason === "expired") {
            this.detonate();
        }
    }

    private detonate(): void {
        if (this.blastDamage <= 0 || this.blastRadius <= 0) return;
        const owner = this.ownerTank;
        if (
            !Entity.exists(owner) ||
            owner.deletionAnimation ||
            owner.inputs.deleted ||
            owner.healthData.values.health <= 0.0001 ||
            owner.inTransit ||
            owner.effects.summary.isPacified ||
            !Entity.exists(this.ownerCamera) ||
            this.ownerCamera.getClient()?.terminated === true
        ) {
            return;
        }

        const game = this.game;
        const ox = this.positionData.values.x;
        const oy = this.positionData.values.y;
        if (game.arena?.shortcutAt?.(ox, oy) || game.arena?.domeGrid?.at(ox, oy)?.kind === "gate") {
            return;
        }

        game.emitVisualEvent?.({
            kind: VisualEventKind.BlastRing,
            x: ox,
            y: oy,
            radius: this.blastRadius,
            color: PHANTOM_DECOY_BLAST_COLOR,
            durationMs: PHANTOM_DECOY_BLAST_VISUAL_MS,
        });

        const myTeam = owner.relationsData.values.team;
        const targets = livingInCircle(game, ox, oy, this.blastRadius, (ent) => {
            if (ent === this || ent === owner) return false;
            if (myTeam !== null && ent.relationsData.values.team === myTeam) return false;
            if (ent.relationsData.values.owner === owner) return false;
            if ((ent.entityTags & EntityTags.isShape) !== 0) return false;
            if (ent.isShield() || ent.isPhased() || ent.damageReduction <= 0) return false;
            const tx = ent.positionData.values.x;
            const ty = ent.positionData.values.y;
            if (game.arena?.shortcutAt?.(tx, ty)) return false;
            if (wallsBetween(game, ox, oy, tx, ty)) return false;
            return ent.isTankLikeTarget() || ent.isDrone() || (ent.isDeployable() && ent.damageReduction > 0);
        });

        const rawBase = this.blastDamage * owner.skillDamage;
        const atk = owner.effects.summary;
        const sourceActor = this.toCombatActorRef();
        const nowTick = game.tick;

        for (let i = 0; i < targets.length; i++) {
            const target = targets[i];
            if (!Entity.exists(target) || target.deletionAnimation || target.healthData.values.health <= 0.0001) {
                continue;
            }
            const mobFactor = target.takesMobDamage() ? this.mobDamageFactor : 1;
            let rawDamage = rawBase * mobFactor * owner.damageFactor(target, "skill") * target.damageReduction;
            const elemHit =
                rawDamage > 0 && target.canReceiveElements()
                    ? evaluateElementHit(this, target, nowTick, {
                          isSkill: true,
                          isWeapon: false,
                          skillSlot: "passive",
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
                extraVulnerability: target.programCurses?.bonus("explosion"),
                targetDefensePoints: target.getEffectiveDefensePoints(),
                targetForcefieldReduction: target.getForcefieldReduction(),
                targetPhased: target.effects.summary.isPhased,
            });

            if (settled.forcefieldAbsorbed > 0 && target.forcefieldProvider?.onAbsorb) {
                target.forcefieldProvider.onAbsorb(settled.forcefieldAbsorbed, nowTick);
            }

                    if (settled.finalDamage > 0) {
                        target.receiveDamage(this, settled.finalDamage, {
                            isSkill: true,
                            isWeapon: false,
                            skillSlot: "passive",
                            preMitigationDamage: settled.preMitigationDamage,
                            sourceActor,
                            damageElement: null,
                            dpMul: settled.dpMul,
                            reactionSplits: computeHitReactionSplits(elemHit, settled.finalDamage, 0),
                        });
                        if (owner.coreTemper >= 4 && Entity.exists(target) && !target.deletionAnimation && target.healthData.values.health > 0.0001) {
                            target.applyEffect("track", {
                                durationSec: 3,
                                amount: owner.temperVal(0, 0.18, 4),
                                sourceKey: "phantom_decoy_vuln",
                                sourceActor,
                                isSkill: true,
                            });
                        }
                    }
            if (elemHit) settleElementEvents(game, target, elemHit, nowTick);
        }
    }

    protected override onDeployableTick(): void {
        // Mirror TankBody's friction-balanced drive (`pos += 10*S, vel *= 0.9, vel += S` -> steady 10*S/tick)
        if (this.effects.summary.canMove) {
            this.velocity.add({
                x: this.glideDirX * this.glideAccelPerTick,
                y: this.glideDirY * this.glideAccelPerTick,
            });
        }
        this.positionData.angle = this.initialAngle;

        for (let i = 0; i < this.guards.length; i++) {
            const g = this.guards[i];
            if (g.radiansPerTick !== 0) {
                g.entity.positionData.angle += g.radiansPerTick;
            }
        }
    }
}

function resolveGlideDirection(tank: TankBody, fallbackAngleRad: number): { dx: number; dy: number } {
    if (tank.dash?.running) return { dx: tank.lastMoveDirX, dy: tank.lastMoveDirY };
    if (tank.inputs.movement.magnitude > 0.01) {
        const m = tank.inputs.movement.magnitude;
        return { dx: tank.inputs.movement.x / m, dy: tank.inputs.movement.y / m };
    }
    if (tank.velocity.magnitude > 0.5) {
        const v = tank.velocity.magnitude;
        return { dx: tank.velocity.x / v, dy: tank.velocity.y / v };
    }
    if (tank.hasMovedSinceSpawn) {
        return { dx: tank.lastMoveDirX, dy: tank.lastMoveDirY };
    }
    return { dx: Math.cos(fallbackAngleRad), dy: Math.sin(fallbackAngleRad) };
}

export const PhantomKit: CoreKit = {
    coreId: "phantom",

    createActive(def: ActiveSkillDef, tank?: TankBody): ActiveAbilityHandler {
        const p = def.params;
        const durationSec = p.durationSec ?? 10;
        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));
        const speedBonus = p.speedBonus ?? 0.45;
        const defensePoints = p.defensePoints ?? 100;
        const postTeleportBuffSec = p.postTeleportBuffSec ?? 1;
        const postTeleportTicks = Math.max(1, Math.round(postTeleportBuffSec * SERVER_TPS));
        const postTeleportDamageBonus = p.postTeleportDamageBonus ?? 0.5;
        const basePostDamageSec = p.postTeleportDamageSec ?? 4;

        let activeBeacon: PhantomBeacon | null = null;
        let lastSpawnedDecoy: PhantomDecoy | null = null;
        let returnToDecoyAvailable = false;
        let postArmorIgnoreUntilTick = 0;

        const clearBlinkBuffs = (tank: TankBody, nowTick: number) => {
            tank.effects.removeSpeedBySourceKey(PHANTOM_BLINK_SOURCE_KEY, nowTick);
            tank.effects.removeDefenseBySourceKey(PHANTOM_BLINK_SOURCE_KEY, nowTick);
        };

        const clearPostTeleportDamage = (tank: TankBody, nowTick: number) => {
            tank.effects.removeDamageBoostBySourceKey(PHANTOM_BLINK_DAMAGE_SOURCE_KEY, nowTick);
            postArmorIgnoreUntilTick = 0;
        };

        const expireBeacon = (reason: DeployableEndReason) => {
            const b = activeBeacon;
            activeBeacon = null;
            if (b && !b.isEnded) {
                b.expire(reason, true);
            }
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts, // "on_end" -> 9s cooldown starts when speed/DP buffs end
                maxRecasts: (tank?.coreTemper ?? 0) >= 6 ? 2 : 1,
            },
            onSetup(owner) {
                activeBeacon = null;
                lastSpawnedDecoy = null;
                returnToDecoyAvailable = false;
                postArmorIgnoreUntilTick = 0;
                owner.activeKitHooks = {
                    reloadBonus: () =>
                        owner.coreTemper >= 1 && activeBeacon !== null && !activeBeacon.isEnded
                            ? owner.temperVal(0, 0.12, 1)
                            : 0,
                    armorIgnoreAgainst: (_target, isWeapon, tick) =>
                        isWeapon && owner.coreTemper >= 2 && tick < postArmorIgnoreUntilTick
                            ? owner.temperVal(0, 0.15, 2)
                            : 0,
                };
            },
            canRecast() {
                if (activeBeacon !== null && !activeBeacon.isEnded) return true;
                return returnToDecoyAvailable && lastSpawnedDecoy !== null && !lastSpawnedDecoy.isEnded;
            },
            onActivate(ctx) {
                const tank = ctx.tank;
                expireBeacon("manual");
                lastSpawnedDecoy = null;
                returnToDecoyAvailable = false;

                const bx = tank.positionData.values.x;
                const by = tank.positionData.values.y;
                activeBeacon = new PhantomBeacon(tank, bx, by, (destroyed) => {
                    if (activeBeacon === destroyed) {
                        activeBeacon = null;
                    }
                });

                clearBlinkBuffs(tank, ctx.tick);
                tank.applyEffect("speed", {
                    durationSec,
                    amount: speedBonus,
                    sourceKey: PHANTOM_BLINK_SOURCE_KEY,
                });
                tank.applyEffect("defense", {
                    durationSec,
                    amount: defensePoints,
                    sourceKey: PHANTOM_BLINK_SOURCE_KEY,
                });

                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: bx,
                    y: by,
                    radius: 95,
                    color: PHANTOM_BEACON_COLOR,
                    durationMs: 300,
                });

                return {
                    started: true,
                    durationTicks,
                    allowRecast: true,
                };
            },
            onRecast(ctx) {
                const tank = ctx.tank;
                const beacon = activeBeacon;
                if (!beacon || beacon.isEnded) {
                    if (tank.coreTemper >= 6 && returnToDecoyAvailable && lastSpawnedDecoy && !lastSpawnedDecoy.isEnded) {
                        returnToDecoyAvailable = false;
                        const departX = tank.positionData.values.x;
                        const departY = tank.positionData.values.y;
                        const { x: dx, y: dy } = lastSpawnedDecoy.positionData.values;
                        lastSpawnedDecoy.expire("manual", false);
                        lastSpawnedDecoy = null;
                        const dest = tank.blinkTo(dx, dy);
                        ctx.emitVisual({
                            kind: VisualEventKind.BlinkFlash,
                            x: departX,
                            y: departY,
                            radius: 110,
                            color: PHANTOM_BLINK_DEPART_COLOR,
                            durationMs: 300,
                        });
                        ctx.emitVisual({
                            kind: VisualEventKind.BlinkFlash,
                            x: dest.x,
                            y: dest.y,
                            radius: 125,
                            color: PHANTOM_BLINK_ARRIVE_COLOR,
                            durationMs: 320,
                        });
                        return { consumed: true, endActive: true };
                    }
                    return { consumed: false };
                }

                const departX = tank.positionData.values.x;
                const departY = tank.positionData.values.y;
                const departAngle = tank.positionData.values.angle;
                const { dx: glideDirX, dy: glideDirY } = resolveGlideDirection(tank, departAngle);
                const glideAccelPerTick = tank.baseMovementSpeed * tank.effects.summary.speedMul;

                const { x, y } = beacon.positionData.values;
                expireBeacon("manual");

                // Teleport Phantom immediately back to the beacon
                const { x: destX, y: destY } = tank.blinkTo(x, y);
                if (tank.coreTemper >= 1) {
                    tank.effects.cleanseDebuffs(ctx.tick, "movement");
                }

                // Shorten speed +45% and defense +100 buffs so they end in exact 1s (or 3s return window at T6)
                clearBlinkBuffs(tank, ctx.tick);
                tank.applyEffect("speed", {
                    durationSec: postTeleportBuffSec,
                    amount: speedBonus,
                    sourceKey: PHANTOM_BLINK_SOURCE_KEY,
                });
                tank.applyEffect("defense", {
                    durationSec: postTeleportBuffSec,
                    amount: defensePoints,
                    sourceKey: PHANTOM_BLINK_SOURCE_KEY,
                });

                const postTeleportDamageSec = tank.temperVal(basePostDamageSec, 5.5, 2);
                if (postTeleportDamageBonus > 0 && postTeleportDamageSec > 0) {
                    tank.applyEffect("damage_boost", {
                        durationSec: postTeleportDamageSec,
                        amount: postTeleportDamageBonus,
                        sourceKey: PHANTOM_BLINK_DAMAGE_SOURCE_KEY,
                    });
                    if (tank.coreTemper >= 2) {
                        postArmorIgnoreUntilTick = ctx.tick + Math.round(postTeleportDamageSec * SERVER_TPS);
                    }
                }

                // Emit BlinkFlash at both departure point and beacon arrival point
                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: departX,
                    y: departY,
                    radius: 120,
                    color: PHANTOM_BLINK_DEPART_COLOR,
                    durationMs: 360,
                });
                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: destX,
                    y: destY,
                    radius: 130,
                    color: PHANTOM_BLINK_ARRIVE_COLOR,
                    durationMs: 380,
                });

                // Spawn Afterimage decoy at the departure point via Phantom's passive handler
                lastSpawnedDecoy = afterimageBridge.get(tank)?.({
                    departX,
                    departY,
                    departAngle,
                    glideDirX,
                    glideDirY,
                    glideAccelPerTick,
                    mirrorEffectMask: tank.effects.summary.activeMask & ~EFFECT_HIDDEN_ON_ENEMIES_MASK,
                    mirrorEffectTicks: postTeleportTicks,
                }) ?? null;

                if (tank.coreTemper >= 6 && lastSpawnedDecoy) {
                    returnToDecoyAvailable = true;
                    return {
                        consumed: true,
                        remainingTicks: Math.round(3 * SERVER_TPS),
                    };
                }

                return {
                    consumed: true,
                    remainingTicks: postTeleportTicks,
                };
            },
            onActiveEnd(ctx, reason) {
                returnToDecoyAvailable = false;
                lastSpawnedDecoy = null;
                expireBeacon(reason === "death" ? "owner_died" : "expired");
                clearBlinkBuffs(ctx.tank, ctx.tick);
                if (reason === "death") {
                    clearPostTeleportDamage(ctx.tank, ctx.tick);
                }
            },
            onCleanup(tank) {
                const nowTick = tank.game.tick;
                returnToDecoyAvailable = false;
                lastSpawnedDecoy = null;
                expireBeacon("manual");
                clearBlinkBuffs(tank, nowTick);
                clearPostTeleportDamage(tank, nowTick);
                tank.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler {
        const p = def.params;
        const decoyDurationTicks = Math.max(1, Math.round((p.decoyDurationSec ?? 6) * SERVER_TPS));
        const decoyHealthRatio = p.decoyHealthRatio ?? 0.8;
        const decoyPriority = p.decoyPriorityTarget ?? 1;
        const baseBlastRadius = p.decoyBlastRadius ?? 300;
        const baseBlastDamage = p.decoyBlastDamage ?? 50;
        const decoyBlastRadius = tank && tank.coreTemper >= 4 ? tank.temperVal(baseBlastRadius, 380, 4) : baseBlastRadius;
        const decoyBlastDamage = baseBlastDamage * (tank && tank.coreTemper >= 6 ? tank.temperVal(1, 2, 6) : 1);
        const mobDamageFactor = p.mobDamageFactor ?? 8;

        let activeDecoy: PhantomDecoy | null = null;
        const liveDecoys = new Set<PhantomDecoy>();
        let currentView: PassiveControllerView | null = null;

        return {
            onSetup(view: PassiveControllerView) {
                currentView = view;
                activeDecoy = null;
                liveDecoys.clear();
                view.setStatus(AbilityPassiveStatus.Ready);
                view.setTimer(0, 0);
                view.tank.passiveKitHooks = {
                    damageBonusAgainst: () =>
                        view.tank.coreTemper >= 6 ? view.tank.temperVal(0, 0.12, 6) : 0,
                };

                afterimageBridge.set(view.tank, (payload: PhantomTeleportPayload) => {
                    const v = currentView;
                    if (!v || v.empSuppressed) return null;

                    const owner = v.tank;
                    const decoyHp = Math.max(1, owner.healthData.values.maxHealth * decoyHealthRatio);
                    const decoy = new PhantomDecoy({
                        ownerTank: owner,
                        x: payload.departX,
                        y: payload.departY,
                        angleRad: payload.departAngle,
                        glideDirX: payload.glideDirX,
                        glideDirY: payload.glideDirY,
                        glideAccelPerTick: payload.glideAccelPerTick,
                        durationTicks: decoyDurationTicks,
                        health: decoyHp,
                        autoAimPriority: decoyPriority,
                        blastRadius: decoyBlastRadius,
                        blastDamage: decoyBlastDamage,
                        mobDamageFactor,
                        onDestroyed: (ended) => {
                            liveDecoys.delete(ended as PhantomDecoy);
                            if (activeDecoy === ended) {
                                activeDecoy = null;
                                if (currentView) {
                                    currentView.setStatus(AbilityPassiveStatus.Ready);
                                    currentView.setTimer(0, 0);
                                }
                            }
                        },
                    });
                    if (payload.mirrorEffectMask !== 0 && payload.mirrorEffectTicks > 0) {
                        decoy.effects.setCosmeticMask(
                            payload.mirrorEffectMask,
                            payload.mirrorEffectTicks,
                            owner.game.tick
                        );
                    }
                    decoy.combatScale = { health: owner.hullScale };
                    liveDecoys.add(decoy);
                    activeDecoy = decoy;
                    v.setStatus(AbilityPassiveStatus.Active);
                    v.setTimer(decoyDurationTicks, decoyDurationTicks);
                    v.markTriggered();
                    return decoy;
                });
            },
            onTick(view: PassiveControllerView) {
                currentView = view;
                if (activeDecoy && activeDecoy.isEnded) {
                    activeDecoy = null;
                    view.setStatus(AbilityPassiveStatus.Ready);
                    view.setTimer(0, 0);
                }
            },
            onCleanup(tank: TankBody) {
                afterimageBridge.delete(tank);
                tank.passiveKitHooks = null;
                currentView = null;
                const snapshot = Array.from(liveDecoys);
                liveDecoys.clear();
                activeDecoy = null;
                for (let i = 0; i < snapshot.length; i++) {
                    const decoy = snapshot[i];
                    if (!decoy.isEnded) {
                        decoy.expire("manual", true);
                    }
                }
            },
        };
    },
};
