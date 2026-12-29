import { Entity } from "../../Native/Entity";
import { Color, EntityTags, HealthFlags, PhysicsFlags, StyleFlags } from "../../Const/Enums";
import Vector from "../../Physics/Vector";
import LivingEntity from "../../Entity/Live";
import ObjectEntity from "../../Entity/Object";
import type TankBody from "../../Entity/Tank/TankBody";
import { computeSettledDamage } from "../damage";
import { computeHitReactionSplits, evaluateElementHit, getPhysicalBluntSkillAffinity, settleElementEvents } from "../elementCombat";
import { canAutoAimTarget, findSpatialAutoAimTarget } from "../vision";

/** Default soak damage dealt back to enemy bullets attempting to intercept a SkillProjectile. */
export const DEFAULT_PROJECTILE_INTERCEPT_SOAK = 5;

export type SkillProjectileEndReason = "hit" | "killed" | "expired";

export interface SkillProjectileHitContext {
    readonly projectile: SkillProjectile;
    readonly target: LivingEntity;
    readonly ownerTank: TankBody;
    readonly settledDamage: number;
    readonly tick: number;
}

export interface SkillProjectileHomingConfig {
    /** Maximum angular steering speed in radians per server tick (e.g. 5 deg = 5 * PI / 180). */
    readonly maxTurnRadPerTick: number;
    /** Forward cone half-angle in radians (e.g. 30 deg = 30 * PI / 180). */
    readonly coneHalfAngleRad: number;
    /** Maximum spatial lock range in world units. */
    readonly range: number;
    /** If true, only locks onto enemy TankBodies (and priority decoys). */
    readonly tanksOnly?: boolean;
    /** If true, ignores neutral Arena shapes (default true). */
    readonly excludeShapes?: boolean;
}

export interface SkillProjectileConfig {
    readonly ownerTank: TankBody;
    /** Optional launching entity (e.g. Mars turret); defaults to ownerTank. */
    readonly sourceEntity?: ObjectEntity;
    readonly x: number;
    readonly y: number;
    readonly angleRad: number;
    /** Constant flight speed in world units per server tick (fixed unless caller pre-scaled). */
    readonly speedPerTick: number;
    /** Total lifetime in server ticks before expiring. */
    readonly lifeTicks: number;
    /** Optional exact maximum flight distance in world units (clamps final step and expires after one collision pass). */
    readonly maxRange?: number;
    /** Projectile HP; enemy projectiles can intercept and shoot this projectile down. */
    readonly health: number;
    /** Collision/render radius in world units. */
    readonly radius: number;
    readonly sides?: number;
    readonly isStar?: boolean;
    readonly color?: Color;
    readonly borderWidth?: number;
    /** Optional fixed raw damage applied once via CoreTank 4-stage pipeline on hitting a valid target. */
    readonly hitDamage?: number;
    /** Optional multiplier on fixed hitDamage against mobs (EntityTags.isMob); defaults to 1. Execute thresholds unaffected. */
    readonly mobDamageFactor?: number;
    /** Optional execute HP ratio threshold (e.g. #17 Lynx 0.25). */
    readonly executeThreshold?: number;
    /** Threshold against Expedition Bosses and Super mobs; defaults to `executeThreshold`. */
    readonly executeBossThreshold?: number;
    /** If true, executeThreshold applies only to enemy TankBodies (normal hitDamage still applies to other targets). */
    readonly executeTanksOnly?: boolean;
    /** Penetration soak dealt back when an enemy projectile collides to intercept this projectile (default 5). */
    readonly interceptSoakDamage?: number;
    /** Whether this projectile passes cleanly through neutral Arena shapes (default true). */
    readonly passThroughShapes?: boolean;
    /** If true, only triggers impact against enemy TankBodies / priority decoys (still interceptable by enemy projectiles). */
    readonly hitTanksOnly?: boolean;
    /** Optional homing configuration; omit for straight-flying skill projectiles (e.g. Lynx Execute shell). */
    readonly homing?: SkillProjectileHomingConfig;
    /** Optional skill slot ("active" | "passive") for Sandbox DamageMeter attribution (default "active"). */
    readonly skillSlot?: "active" | "passive";
    /** Optional hit callback (apply status effects like Levitate/Blind/EMP, emit VisualEvent, etc.). */
    readonly onHit?: (ctx: SkillProjectileHitContext) => void;
    /** Optional callback fired when this projectile executes a target via executeThreshold. */
    readonly onExecute?: (ctx: SkillProjectileHitContext) => void;
    /** Optional lifecycle callback fired once on hit, interception kill, or lifetime expiry. */
    readonly onEnd?: (projectile: SkillProjectile, reason: SkillProjectileEndReason) => void;
}

function shortestAngleDiffRad(from: number, to: number): number {
    let diff = (to - from) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    else if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
}

/**
 * Reusable CoreTank skill projectile base class (docs/plan/01-architecture.md):
 * - Tick Lift Rocket (#14): homing 5 deg/tick, +-30 deg cone, tanksOnly, 15 HP, 20 fixed dmg + Levitate + Blind
 * - Typhon Energy Orb (#16): homing 3 deg/tick, +-20 deg cone, tanksOnly, 10 HP, 12 fixed dmg + EMP/Suppression/Lockdown
 * - Mars Small Rocket (#18): homing 4 deg/tick, stat-scaled speed/dmg/HP
 * - Lynx Execute Shell (#17): straight flight, stat-scaled speed 2.0, 30 fixed dmg (8x vs mobs) + 25% execute (12% on Bosses/Super)
 */
export class SkillProjectile extends LivingEntity {
    public readonly ownerTank: TankBody;
    public readonly spawnTick: number;
    public readonly speedPerTick: number;
    public lifeTicks: number;
    public maxRange: number | null;
    public readonly hitDamage: number;
    /** Remaining one-shot hit damage (may be reduced proportionally on partial shield penetration). */
    public remainingHitDamage: number;
    /** Fixed hitDamage multiplier against targets tagged EntityTags.isMob (default 1; execute unaffected). */
    public readonly mobDamageFactor: number;
    public readonly executeThreshold: number;
    public readonly executeBossThreshold: number;
    public readonly executeTanksOnly: boolean;
    public readonly interceptSoakDamage: number;
    public readonly passThroughShapes: boolean;
    public readonly hitTanksOnly: boolean;
    public readonly homing: SkillProjectileHomingConfig | null;
    public readonly skillSlot: "active" | "passive";

    public flightAngle: number;
    public lockedTarget: LivingEntity | null = null;
    public distanceTraveled = 0;

    private readonly onHitCallback?: (ctx: SkillProjectileHitContext) => void;
    private readonly onExecuteCallback?: (ctx: SkillProjectileHitContext) => void;
    private readonly onEndCallback?: (projectile: SkillProjectile, reason: SkillProjectileEndReason) => void;
    private readonly spawnPierce: number;
    private readonly spawnElementalDamageBonus: number;
    private ended = false;
    private impacted = false;
    private expireAtMaxRangeNextTick = false;

    public constructor(config: SkillProjectileConfig) {
        super(config.ownerTank.game);

        this.hasCustomCollision = true;
        this.isProjectileFlag = true;
        this.ownerTank = config.ownerTank;
        this.combatScale = { health: this.ownerTank.skillHealth, skill: this.ownerTank.skillRarity, fixed: true };
        this.countProjectile(this.ownerTank.cameraEntity);
        this.spawnTick = this.game.tick;
        this.flightAngle = config.angleRad;
        this.speedPerTick = config.speedPerTick;
        this.lifeTicks = Math.max(1, Math.round(config.lifeTicks));
        this.maxRange = config.maxRange !== undefined && config.maxRange > 0 ? config.maxRange : null;
        this.hitDamage = (config.hitDamage ?? 0) * config.ownerTank.skillDamage;
        this.remainingHitDamage = this.hitDamage;
        const mobFactor = config.mobDamageFactor ?? 1;
        this.mobDamageFactor = Number.isFinite(mobFactor) && mobFactor > 0 ? mobFactor : 1;
        this.executeThreshold = config.executeThreshold ?? 0;
        this.executeBossThreshold = config.executeBossThreshold ?? this.executeThreshold;
        this.executeTanksOnly = Boolean(config.executeTanksOnly);
        this.interceptSoakDamage = config.interceptSoakDamage ?? DEFAULT_PROJECTILE_INTERCEPT_SOAK;
        this.passThroughShapes = config.passThroughShapes !== false;
        this.hitTanksOnly = Boolean(config.hitTanksOnly);
        this.homing = config.homing ?? null;
        this.skillSlot = config.skillSlot ?? "active";
        this.onHitCallback = config.onHit;
        this.onExecuteCallback = config.onExecute;
        this.onEndCallback = config.onEnd;
        this.spawnPierce = config.ownerTank.getElementalPierce();
        this.spawnElementalDamageBonus = config.ownerTank.getElementalDamageBonus();

        this.relationsData.values.owner = config.sourceEntity ?? config.ownerTank;
        this.relationsData.values.team = config.ownerTank.relationsData.values.team;

        this.positionData.values.x = config.x;
        this.positionData.values.y = config.y;
        this.positionData.values.angle = config.angleRad;

        this.physicsData.values.sides = config.sides ?? 3;
        this.physicsData.values.size = config.radius;
        this.physicsData.values.pushFactor = 0;
        this.physicsData.values.absorbtionFactor = 0;
        this.physicsData.values.flags |= PhysicsFlags.noOwnTeamCollision | PhysicsFlags.canEscapeArena;

        this.styleData.values.color = config.color ?? config.ownerTank.styleData.values.color;
        this.styleData.values.borderWidth = config.borderWidth ?? 6;
        this.styleData.values.flags |= StyleFlags.hasNoDmgIndicator;
        if (config.isStar) {
            this.styleData.values.flags |= StyleFlags.isStar;
        }

        const fixedHp = Math.max(1, config.health * config.ownerTank.skillHealth);
        this.healthData.values.maxHealth = fixedHp;
        this.healthData.values.health = fixedHp;
        this.healthData.values.flags |= HealthFlags.hiddenHealthbar;

        this.damagePerTick = this.interceptSoakDamage;
        this.minDamageMultiplier = 1;
        this.maxDamageMultiplier = 1;
        this.deathAccelFactor = 0.6;
        const from = (config.sourceEntity ?? config.ownerTank).positionData.values;
        if (this.game.arena.domeGrid && this.game.arena.domeGrid.freeWay(from.x,from.y,config.x,config.y,config.radius) < 1) this.destroy(false);
    }

    public get isEnded(): boolean {
        return this.ended;
    }

    public override isProjectile(): boolean {
        return true;
    }

    public override deflect(angle: number) {
        super.bend(angle);
        this.flightAngle += angle;
        this.positionData.angle += angle;
    }

    protected override extendFlight(range: number, speed: number) {
        const age = this.game.tick - this.spawnTick - 1;
        this.lifeTicks = age + (this.lifeTicks - age) * range / speed;
        if (this.maxRange !== null) this.maxRange += (this.maxRange - this.distanceTraveled) * (range - 1);
    }

    public override isSkillDamageSource(): boolean {
        return true;
    }

    public override getMeterSkillSlot(): "active" | "passive" | null {
        return this.skillSlot;
    }

    public override shouldCollideWith(other: ObjectEntity): boolean {
        if (this.ended || this.impacted) return false;
        if (other.relationsData.values.team === this.relationsData.values.team) return false;
        if ((other.physicsData.values.flags & PhysicsFlags.isSolidWall) !== 0) return true;
        if (this.passThroughShapes && (other.entityTags & EntityTags.isShape) !== 0) return false;
        if (other.isProjectile()) return true; // Enemy bullets/drones/rockets can always intercept!
        if (other.isShield()) return true; // Enemy shields can intercept (unless Shieldbreaker, gated by ShieldEntity)
        if (this.hitTanksOnly && !other.isTankLikeTarget() && other.getAutoAimPriority() <= 0) {
            return false;
        }
        return true;
    }

    public override collidesWithOutline(): boolean {
        return !this.ended && !this.impacted;
    }

    public override getShieldThreatBase(): number {
        return Math.max(0, this.remainingHitDamage);
    }

    public override applyShieldPartialWeaken(remainingRatio: number): void {
        const clamped = Math.max(0, Math.min(1, remainingRatio));
        this.remainingHitDamage = Math.max(0, this.remainingHitDamage * clamped);
        this.healthData.health = Math.max(0.001, this.healthData.values.health * clamped);
    }

    public override get cutsRounds(): boolean { return true; }

    public override getCollisionDamageAgainst(other: LivingEntity): number {
        return other.isProjectile() ? this.interceptSoakDamage : 0;
    }

    public override getElementRarity(): number {
        return this.ownerTank.skillRarity;
    }

    public override getElementalPierce(): number {
        return this.ownerTank.hash !== 0 ? this.ownerTank.getElementalPierce() : this.spawnPierce;
    }

    public override getElementalDamageBonus(): number {
        return this.ownerTank.hash !== 0 ? this.ownerTank.getElementalDamageBonus() : this.spawnElementalDamageBonus;
    }

    /**
     * One-shot target impact: deals fixed `remainingHitDamage` settled through CoreTank's 4-stage pipeline,
     * runs `onHit` callback (status effects / visual bursts), and destroys the projectile.
     * Returns false for projectile-vs-projectile and projectile-vs-shield collisions so interception/shield runs.
     */
    public override tryCustomImpact(other: LivingEntity): boolean {
        if (other.isProjectile() || other.isShield()) return false;
        if (this.ended || this.impacted || this.deletionAnimation) return true;
        if (this.hitTanksOnly && !other.isTankLikeTarget() && other.getAutoAimPriority() <= 0) {
            return true;
        }

        this.impacted = true;

        const ownerLiving = this.resolveCombatOwnerLiving();
        const atkSummary = ownerLiving?.effects.summary;
        const mobFactor = (other.entityTags & EntityTags.isMob) !== 0 ? this.mobDamageFactor : 1;
        let rawDamage = this.remainingHitDamage * mobFactor * this.damageFactor(other, "skill") * other.damageReduction;
        const elemHit = rawDamage > 0 && other.canReceiveElements()
            ? evaluateElementHit(this, other, this.game.tick, {
                isSkill: true,
                isWeapon: false,
                skillSlot: this.skillSlot,
                affinityOverride: getPhysicalBluntSkillAffinity(),
            })
            : null;
        if (elemHit && elemHit.multiplier !== 1) rawDamage *= elemHit.multiplier;

        const settled = computeSettledDamage({
            rawDamage,
            attackerDamageBoost: atkSummary?.damageBoost ?? 0,
            attackerSuppression: atkSummary?.suppression ?? 0,
            attackerPhased: atkSummary?.isPhased ?? false,
            attackerShieldbreaker: atkSummary?.hasShieldbreaker ?? false,
            targetVulnerability: other.effects.summary.vulnerability,
            targetDefensePoints: other.getEffectiveDefensePoints(),
            targetForcefieldReduction: other.getForcefieldReduction(),
            targetPhased: other.effects.summary.isPhased,
        });

        if (settled.forcefieldAbsorbed > 0 && other.forcefieldProvider?.onAbsorb) {
            other.forcefieldProvider.onAbsorb(settled.forcefieldAbsorbed, this.game.tick);
        }

        const isBossOrSuper =
            other.isExpeditionBoss() ||
            other.isSuperMob() ||
            (other.entityTags & EntityTags.isBoss) !== 0;
        const executeThreshold = isBossOrSuper ? this.executeBossThreshold : this.executeThreshold;
        const canExecute =
            executeThreshold > 0 &&
            (!this.executeTanksOnly || other.isTankLikeTarget());
        const maxHp = other.healthData.values.maxHealth;
        const hpBefore = other.healthData.values.health;
        const willExecute =
            canExecute &&
            settled.finalDamage > 0 &&
            maxHp > 0 &&
            (hpBefore - settled.finalDamage) / maxHp < executeThreshold;

        if (settled.finalDamage > 0) {
            other.receiveDamage(this, settled.finalDamage, {
                isSkill: true,
                isWeapon: false,
                skillSlot: this.skillSlot,
                preMitigationDamage: settled.preMitigationDamage,
                sourceActor: this.toCombatActorRef(),
                executeThreshold: canExecute ? executeThreshold : undefined,
                damageElement: null,
                dpMul: settled.dpMul,
                reactionSplits: computeHitReactionSplits(elemHit, settled.finalDamage, 0),
            });
        }
        if (elemHit) settleElementEvents(this.game, other, elemHit, this.game.tick);

        if (willExecute && (other.healthData.values.health <= 0.0001 || other.isUnkillable())) {
            this.onExecuteCallback?.({
                projectile: this,
                target: other,
                ownerTank: this.ownerTank,
                settledDamage: settled.finalDamage,
                tick: this.game.tick,
            });
        }

        // Apply hit callback (e.g. Levitate + Blind) if target is still alive
        if (Entity.exists(other) && !other.deletionAnimation && other.healthData.values.health > 0.0001) {
            this.onHitCallback?.({
                projectile: this,
                target: other,
                ownerTank: this.ownerTank,
                settledDamage: settled.finalDamage,
                tick: this.game.tick,
            });
        }

        this.finalize("hit");
        super.destroy(true);
        return true;
    }

    public override onKill(entity: LivingEntity, weapon: LivingEntity): void {
        if (Entity.exists(this.ownerTank)) {
            this.ownerTank.onKill(entity, weapon);
        }
    }

    public override onPassiveDeath(): void {
        if (!this.ended) {
            this.finalize("killed");
        }
        if (!this.deletionAnimation && this.hash !== 0) {
            super.destroy(true);
        }
    }

    public override onDeath(_killer: LivingEntity): void {
        if (!this.ended) {
            this.finalize("killed");
        }
        if (!this.deletionAnimation && this.hash !== 0) {
            super.destroy(true);
        }
    }

    public override destroy(animate = true): void {
        if (!this.ended) {
            this.finalize(this.impacted ? "hit" : this.healthData.values.health <= 0.0001 ? "killed" : "expired");
        }
        super.destroy(animate);
    }

    private finalize(reason: SkillProjectileEndReason): void {
        if (this.ended) return;
        this.ended = true;
        this.onEndCallback?.(this, reason);
    }

    /** Constant-speed flight without friction drift (exact `speedPerTick` units per tick, clamped to `maxRange`). */
    public override applyPhysics(): void {
        if (!this.deletionAnimation && !this.ended) {
            if (this.maxRange !== null) {
                const remaining = this.maxRange - this.distanceTraveled;
                if (remaining <= 1e-6) {
                    this.velocity.set({ x: 0, y: 0 });
                    this.expireAtMaxRangeNextTick = true;
                } else {
                    const step = Math.min(this.speedPerTick, remaining / this.windSpeed);
                    this.velocity.set(Vector.fromPolar(this.flightAngle, step));
                    this.distanceTraveled += step * this.windSpeed;
                }
            } else {
                this.velocity.set(Vector.fromPolar(this.flightAngle, this.speedPerTick));
            }
        }
        super.applyPhysics();
    }

    public override tick(tick: number): void {
        super.tick(tick);
        if (this.deletionAnimation || this.ended) return;

        if (this.expireAtMaxRangeNextTick || tick - this.spawnTick >= this.lifeTicks) {
            this.finalize("expired");
            super.destroy(true);
            return;
        }

        if (this.homing && this.homing.maxTurnRadPerTick > 0) {
            const origin = this.positionData.values;
            let target: LivingEntity | null = null;

            // Keep an existing valid target locked even if owner becomes blinded mid-flight;
            // only new target acquisition is blocked while owner is blinded.
            if (this.lockedTarget && Entity.exists(this.lockedTarget) && !this.lockedTarget.deletionAnimation) {
                const dx = this.lockedTarget.positionData.values.x - origin.x;
                const dy = this.lockedTarget.positionData.values.y - origin.y;
                const dist = Math.hypot(dx, dy);
                const angleDiff = Math.abs(shortestAngleDiffRad(this.flightAngle, Math.atan2(dy, dx)));
                if (
                    dist <= this.homing.range &&
                    angleDiff <= this.homing.coneHalfAngleRad &&
                    canAutoAimTarget(this, this.lockedTarget, origin, { isNewTarget: false })
                ) {
                    target = this.lockedTarget;
                }
            }

            const anthill = LivingEntity.anthillHooks;
            const preferMarked = Boolean(
                target && anthill && anthill.hasMarks(this.ownerTank, tick) && !anthill.isMarkedBy(this.ownerTank, target, tick)
            );
            if (!target || preferMarked) {
                const candidate = findSpatialAutoAimTarget(this, origin, this.homing.range, {
                    coneAngleRad: this.flightAngle,
                    coneHalfAngleRad: this.homing.coneHalfAngleRad,
                    tanksOnly: this.homing.tanksOnly,
                    excludeShapes: this.homing.excludeShapes !== false,
                    isNewTarget: true,
                });
                if (!target || (candidate && anthill?.isMarkedBy(this.ownerTank, candidate, tick))) {
                    target = candidate;
                }
            }

            this.lockedTarget = target;
            if (target) {
                const desiredAngle = Math.atan2(
                    target.positionData.values.y - origin.y,
                    target.positionData.values.x - origin.x
                );
                const diff = shortestAngleDiffRad(this.flightAngle, desiredAngle);
                const maxTurn = this.homing.maxTurnRadPerTick;
                const turn = Math.max(-maxTurn, Math.min(maxTurn, diff));
                this.flightAngle += turn;
                this.positionData.angle = this.flightAngle;
            }
        }
    }
}
