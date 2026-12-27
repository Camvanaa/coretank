import { basePenetration } from "../../../../shared/src/loadout/stats";
import { Entity } from "../../Native/Entity";
import { Color, HealthFlags, PhysicsFlags, Stat, StyleFlags } from "../../Const/Enums";
import Vector from "../../Physics/Vector";
import LivingEntity from "../../Entity/Live";
import ObjectEntity from "../../Entity/Object";
import type TankBody from "../../Entity/Tank/TankBody";
import { canAutoAimTarget, findSpatialAutoAimTarget } from "../vision";

function shortestAngleDiffRad(from: number, to: number): number {
    let diff = (to - from) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    else if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
}

export interface SkillBulletHomingConfig {
    /** Maximum angular steering per tick in radians (e.g. 4 deg = 4 * Math.PI / 180). */
    readonly maxTurnRadPerTick: number;
    /** Maximum lock & re-acquisition range while in flight. */
    readonly lockRange: number;
    /** Optional initial target locked at firing time. */
    readonly initialTarget?: LivingEntity | null;
    /** Optional forward cone half-angle in radians (omitted = 360°). */
    readonly coneHalfAngleRad?: number;
    /** Optional target priority tier callback (higher wins; negative excludes). */
    readonly tierFn?: (candidate: LivingEntity) => number;
    /** Exclude arena shapes when acquiring targets (default true). */
    readonly excludeShapes?: boolean;
}

export interface BulletScaleFactors {
    readonly speedFactor: number;
    readonly damageFactor: number;
    readonly penetrationFactor: number;
    readonly lifeFactor: number;
}

export interface ComputedBulletParams {
    readonly baseAccel: number;
    readonly baseSpeed: number;
    readonly maxHealth: number;
    readonly damagePerTick: number;
    readonly lifeTicks: number;
}

/**
 * Exact DiepCustom Lv45 bullet stat scaling helper (docs/plan/02-combat.md & 04-cores.md):
 * used by deployable bullets and coefficient-based skill projectiles (Tick pod laser,
 * Mars turret small rockets, Lynx execute shell speed) so their scaling matches weapons 1:1.
 */
export function computeStatScaledBulletParams(
    ownerTank: TankBody,
    factors: BulletScaleFactors,
    scatterRate = 0
): ComputedBulletParams {
    const statLevels = ownerTank.cameraEntity.cameraData?.values.statLevels.values;
    const bulletDamage = statLevels ? statLevels[Stat.BulletDamage] : 0;
    const bulletPenetration = statLevels ? statLevels[Stat.BulletPenetration] : 0;
    const bulletSpeed = statLevels ? statLevels[Stat.BulletSpeed] : 0;

    const baseAccel = (20 + bulletSpeed * 3) * factors.speedFactor;
    const baseSpeed = baseAccel + 30 - (scatterRate > 0 ? Math.random() * scatterRate : 0);
    const maxHealth = basePenetration(bulletPenetration) * factors.penetrationFactor * ownerTank.skillHealth;
    const damagePerTick = (7 + 3 * bulletDamage) * factors.damageFactor * ownerTank.skillDamage;
    const lifeTicks = 75 * factors.lifeFactor;

    return { baseAccel, baseSpeed, maxHealth, damagePerTick, lifeTicks };
}

export interface SkillBulletConfig extends BulletScaleFactors {
    readonly ownerTank: TankBody;
    /** Deployable or entity firing this bullet (owner chain walks back to ownerTank for attribution). */
    readonly sourceEntity: ObjectEntity;
    readonly x: number;
    readonly y: number;
    readonly angleRad: number;
    /** Bullet diameter / width in world units (radius = width / 2). */
    readonly width: number;
    /** Optional polygon side count (default 1 = circle; 3 = triangular rocket dart). */
    readonly sides?: number;
    /** Optional outline border width (default DiepCustom standard). */
    readonly borderWidth?: number;
    readonly color?: Color;
    readonly scatterRate?: number;
    readonly absorbtionFactor?: number;
    /** Optional homing configuration (e.g. Mars turret small rockets: 4 deg/tick). */
    readonly homing?: SkillBulletHomingConfig;
    /** Optional skill slot ("active" | "passive") for Sandbox DamageMeter attribution (default "active"). */
    readonly skillSlot?: "active" | "passive";
    /** Optional per-victim one-shot hit callback invoked the first time this bullet damages a target. */
    readonly onHit?: (victim: LivingEntity, damageDealt: number) => void;
}

/**
 * Stat-scaled bullet/rocket fired by a Deployable or Core passive (e.g. Tick Laser Pod,
 * Mars Remote Assault & Mounted Turret) without a TankBody weapon Barrel.
 * Mirrors DiepCustom Bullet physics & penetration math, credits kills/assists to `ownerTank`,
 * and NEVER triggers `ownerTank.onWeaponFired()` on its own (callers that count as tank fire
 * call `ownerTank.onWeaponFired()` explicitly).
 */
export class SkillBullet extends LivingEntity {
    public readonly ownerTank: TankBody;
    public readonly spawnTick: number;
    public movementAngle: number;
    public readonly baseAccel: number;
    public readonly baseSpeed: number;
    public lifeTicks: number;
    public override deathAccelFactor = 0.5;
    public readonly homing: SkillBulletHomingConfig | null;
    public readonly skillSlot: "active" | "passive";
    public lockedTarget: LivingEntity | null;
    private readonly onHitCallback?: (victim: LivingEntity, damageDealt: number) => void;
    private hitVictimIds: Set<number> | null = null;

    public constructor(config: SkillBulletConfig) {
        super(config.ownerTank.game);

        this.isProjectileFlag = true;
        this.ownerTank = config.ownerTank;
        this.combatScale = { health: this.ownerTank.skillHealth, skill: this.ownerTank.skillRarity };
        this.spawnTick = this.game.tick;
        this.movementAngle = config.angleRad;
        this.homing = config.homing ?? null;
        this.skillSlot = config.skillSlot ?? "active";
        this.lockedTarget = config.homing?.initialTarget ?? null;
        this.onHitCallback = config.onHit;

        this.relationsData.values.owner = config.sourceEntity;
        this.relationsData.values.team = config.ownerTank.relationsData.values.team;

        const stats = computeStatScaledBulletParams(config.ownerTank, config, config.scatterRate ?? 0);
        this.baseAccel = stats.baseAccel;
        this.baseSpeed = stats.baseSpeed;
        this.lifeTicks = stats.lifeTicks;

        this.positionData.values.x = config.x;
        this.positionData.values.y = config.y;
        this.positionData.values.angle = config.angleRad;

        this.physicsData.values.sides = config.sides ?? 1;
        this.physicsData.values.size = config.width * 0.5;
        this.physicsData.values.flags |= PhysicsFlags.noOwnTeamCollision | PhysicsFlags.canEscapeArena;

        const statLevels = config.ownerTank.cameraEntity.cameraData?.values.statLevels.values;
        const bulletDamage = statLevels ? statLevels[Stat.BulletDamage] : 0;
        const absFactor = config.absorbtionFactor ?? 1;
        this.physicsData.values.absorbtionFactor = absFactor;
        this.physicsData.values.pushFactor = (7 / 3 + bulletDamage) * config.damageFactor * absFactor;

        this.styleData.values.color = config.color ?? config.ownerTank.styleData.values.color;
        if (config.borderWidth !== undefined) {
            this.styleData.values.borderWidth = config.borderWidth;
        }
        this.styleData.values.flags |= StyleFlags.hasNoDmgIndicator;
        this.healthData.values.flags = HealthFlags.hiddenHealthbar;

        this.healthData.values.maxHealth = stats.maxHealth;
        this.healthData.values.health = stats.maxHealth;
        this.damagePerTick = stats.damagePerTick;
        this.minDamageMultiplier = 0.25;
        this.maxDamageMultiplier = 1;
        const from = config.sourceEntity.positionData.values;
        if (this.game.arena.domeGrid && this.game.arena.domeGrid.freeWay(from.x,from.y,config.x,config.y,this.physicsData.size) < 1) this.destroy(false);
    }

    public override isProjectile(): boolean {
        return true;
    }

    public override deflect(angle: number) {
        super.bend(angle);
        this.movementAngle += angle;
        this.positionData.angle += angle;
    }

    protected override extendFlight(range: number, speed: number) {
        const age = this.game.tick - this.spawnTick - 1;
        this.lifeTicks = age + (this.lifeTicks - age) * range / speed;
    }

    public override isSkillDamageSource(): boolean {
        return true;
    }

    public override getMeterSkillSlot(): "active" | "passive" | null {
        return this.skillSlot;
    }

    public override onCollisionHit(victim: LivingEntity, damageDealt: number): void {
        if (!this.onHitCallback) return;
        if (!this.hitVictimIds) this.hitVictimIds = new Set();
        if (this.hitVictimIds.has(victim.id)) return;
        this.hitVictimIds.add(victim.id);
        this.onHitCallback(victim, damageDealt);
    }

    public override onKill(entity: LivingEntity, weapon: LivingEntity): void {
        if (Entity.exists(this.ownerTank)) {
            this.ownerTank.onKill(entity, weapon);
        }
    }

    private stepHoming(): void {
        const homing = this.homing;
        if (!homing || homing.maxTurnRadPerTick <= 0) return;

        const origin = this.positionData.values;
        let target: LivingEntity | null = null;

        // Keep an existing valid target locked even if owner becomes blinded mid-flight;
        // losing stealth reveal (> 150) or exiting lockRange drops lock cleanly.
        if (
            this.lockedTarget &&
            Entity.exists(this.lockedTarget) &&
            !this.lockedTarget.deletionAnimation &&
            this.lockedTarget.healthData.values.health > 0.0001
        ) {
            const dx = this.lockedTarget.positionData.values.x - origin.x;
            const dy = this.lockedTarget.positionData.values.y - origin.y;
            const dist = Math.hypot(dx, dy);
            const coneOk =
                homing.coneHalfAngleRad === undefined ||
                Math.abs(shortestAngleDiffRad(this.movementAngle, Math.atan2(dy, dx))) <= homing.coneHalfAngleRad + 1e-6;
            if (dist <= homing.lockRange && coneOk && canAutoAimTarget(this, this.lockedTarget, origin, { isNewTarget: false })) {
                target = this.lockedTarget;
            }
        }

        const anthill = LivingEntity.anthillHooks;
        const preferMarked = Boolean(
            target && anthill && anthill.hasMarks(this.ownerTank, this.game.tick) && !anthill.isMarkedBy(this.ownerTank, target, this.game.tick)
        );
        if (!target || preferMarked) {
            const candidate = findSpatialAutoAimTarget(this, origin, homing.lockRange, {
                coneAngleRad: homing.coneHalfAngleRad !== undefined ? this.movementAngle : undefined,
                coneHalfAngleRad: homing.coneHalfAngleRad,
                excludeShapes: homing.excludeShapes !== false,
                tierFn: homing.tierFn,
                isNewTarget: true,
            });
            if (!target || (candidate && anthill?.isMarkedBy(this.ownerTank, candidate, this.game.tick))) {
                target = candidate;
            }
        }

        this.lockedTarget = target;
        if (!target) return;

        const desired = Math.atan2(
            target.positionData.values.y - origin.y,
            target.positionData.values.x - origin.x
        );
        const diff = shortestAngleDiffRad(this.movementAngle, desired);
        const maxTurn = homing.maxTurnRadPerTick;
        const turn = Math.max(-maxTurn, Math.min(maxTurn, diff));
        this.movementAngle += turn;
        this.positionData.angle = this.movementAngle;
    }

    public override tick(tick: number): void {
        super.tick(tick);
        if (this.deletionAnimation) return;

        if (this.homing) {
            this.stepHoming();
        }

        if (tick === this.spawnTick + 1) {
            this.addVelocity(this.movementAngle, this.baseSpeed);
        } else {
            if (this.homing && this.velocity.magnitude > 0.01) {
                // Rotate current speed vector to match steered rocket heading without losing diep speed curve
                this.velocity.set(Vector.fromPolar(this.movementAngle, this.velocity.magnitude));
            }
            this.maintainVelocity(this.movementAngle, this.baseAccel);
        }

        if (tick - this.spawnTick >= this.lifeTicks) {
            this.destroy(true);
        }
    }
}
