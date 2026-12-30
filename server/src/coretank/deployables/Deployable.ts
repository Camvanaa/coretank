import { expedition } from "../../../../shared/src/catalog/multipliers";
import type { CameraEntity } from "../../Native/Camera";
import { Entity } from "../../Native/Entity";
import { Color, HealthFlags, PhysicsFlags, StyleFlags } from "../../Const/Enums";
import LivingEntity from "../../Entity/Live";
import ObjectEntity from "../../Entity/Object";
import type TankBody from "../../Entity/Tank/TankBody";
import type { TankDeployableHandle } from "../../Entity/Tank/TankBody";

/** Maximum simultaneous player-owned deployables (docs/plan/02-combat.md). */
export const MAX_DEPLOYABLES_PER_PLAYER = 4;

/** Default projectile soak damage so enemy bullets lose normal diep penetration when hitting 0-collision-dmg deployables. */
export const DEFAULT_DEPLOYABLE_PROJECTILE_SOAK = 5;

export type DeployableCollisionMode = "projectiles_only" | "solid" | "none";

export type DeployableEndReason = "killed" | "expired" | "owner_died" | "cap_evicted" | "manual";

export interface DeployableConfig {
    readonly ownerTank: TankBody;
    readonly x: number;
    readonly y: number;
    readonly angleRad?: number;
    /** World collision/render radius (fixed, NOT scaled by owner level or core sizeMul). */
    readonly radius: number;
    /** Fixed max health (ignores owner MaxHealth stat points per docs/plan/02-combat.md). */
    readonly health: number;
    /**
     * Lifetime in server ticks starting at spawn; pass `null` if a subclass starts its lifetime
     * later (e.g. Tick Pods start their 10s hover lifetime upon arrival) or manages expiry manually.
     */
    readonly lifeTicks: number | null;
    /** Polygon side count (1 = circle, 6 = hexagon, etc.). */
    readonly sides?: number;
    readonly isStar?: boolean;
    readonly color?: Color;
    readonly borderWidth?: number;
    /**
     * Physical collision filter:
     * - "projectiles_only": only collides with enemy projectiles (tanks & shapes pass through cleanly).
     * - "solid": collides with tanks, shapes, and projectiles.
     * - "none": intangible (e.g. non-colliding beacon).
     */
    readonly collisionMode?: DeployableCollisionMode;
    /** Collision damage dealt to non-projectile entities (default 0). */
    readonly collisionDamage?: number;
    /** Penetration soak damage dealt back to colliding enemy projectiles (default 5). */
    readonly projectileSoakDamage?: number;
    /** Knockback push factor (default 0 for hovering/anchored deployables). */
    readonly pushFactor?: number;
    /** Knockback absorption factor (default 0 so enemy shots don't shove anchored deployables). */
    readonly absorbtionFactor?: number;
    /** Passive health regeneration per tick (default 0). */
    readonly regenPerTick?: number;
    /** Whether enemy auto-aim (turrets, drones, deployables) can lock onto this deployable (default true). */
    readonly targetableByAutoAim?: boolean;
    /** Higher priority wins enemy auto-aim selection (e.g. #15 Phantom Decoy sets 1). */
    readonly autoAimPriority?: number;
    /** Whether to display a healthbar when damaged (default true). */
    readonly showHealthbar?: boolean;
    /** Whether this deployable counts against the per-player cap of 4 (default true; false for Sandbox dummies). */
    readonly countTowardCap?: boolean;
    /** Callback fired exactly once when the deployable ends (killed, expired, owner died, cap evicted, or manual). */
    readonly onDestroyed?: (deployable: Deployable, reason: DeployableEndReason) => void;
}

/**
 * Base class for all CoreTank deployable entities (docs/plan/01-architecture.md & 02-combat.md):
 * - Tick Laser Pods (#14)
 * - Phantom Blink Beacon & Afterimage Decoy (#15)
 * - Mars Thrown Rocket Turret (#18)
 * - Sandbox Target Dummy (#28)
 *
 * Enforces fixed HP (no owner HP stat scaling), owner/team attribution, kill forwarding,
 * auto-aim targetability + decoy priority hook, per-player cap of 4 (evicting oldest first),
 * and <= 0.5s cleanup on owner death or disconnect.
 */
export class Deployable extends LivingEntity implements TankDeployableHandle {
    public readonly ownerTank: TankBody;
    public readonly ownerCamera: CameraEntity;
    public readonly spawnTick: number;
    public readonly collisionMode: DeployableCollisionMode;
    public readonly projectileSoakDamage: number;
    public readonly countTowardCap: boolean;
    public targetableByAutoAim: boolean;
    public autoAimPriority: number;

    protected expiresAtTick: number | null = null;
    private readonly onDestroyedCallback?: (deployable: Deployable, reason: DeployableEndReason) => void;
    private ended = false;

    public constructor(config: DeployableConfig) {
        super(config.ownerTank.game);

        this.hasCustomCollision = true;
        this.ownerTank = config.ownerTank;
        this.combatScale = { health: this.ownerTank.skillHealth };
        this.ownerCamera = config.ownerTank.cameraEntity;
        this.spawnTick = this.game.tick;
        this.collisionMode = config.collisionMode ?? "projectiles_only";
        this.projectileSoakDamage = config.projectileSoakDamage ?? DEFAULT_DEPLOYABLE_PROJECTILE_SOAK;
        this.countTowardCap = config.countTowardCap !== false || this.game.arena?.multipliers === expedition;
        this.targetableByAutoAim = config.targetableByAutoAim !== false;
        this.autoAimPriority = config.autoAimPriority ?? 0;
        this.onDestroyedCallback = config.onDestroyed;

        this.relationsData.values.owner = this.ownerTank;
        this.relationsData.values.team = this.ownerTank.relationsData.values.team;

        this.positionData.values.x = config.x;
        this.positionData.values.y = config.y;
        this.positionData.values.angle = config.angleRad ?? 0;

        this.physicsData.values.sides = config.sides ?? 6;
        this.physicsData.values.size = config.radius;
        this.physicsData.values.pushFactor = config.pushFactor ?? 0;
        this.physicsData.values.absorbtionFactor = config.absorbtionFactor ?? 0;
        this.physicsData.values.flags |= PhysicsFlags.noOwnTeamCollision;

        this.styleData.values.color = config.color ?? this.ownerTank.styleData.values.color;
        this.styleData.values.borderWidth = config.borderWidth ?? 7.5;
        this.styleData.values.flags |= StyleFlags.isDeployable;
        if (config.isStar) {
            this.styleData.values.flags |= StyleFlags.isStar;
        }

        const fixedHp = Math.max(1, config.health);
        this.healthData.values.maxHealth = fixedHp;
        this.healthData.values.health = fixedHp;
        if (config.showHealthbar === false) {
            this.healthData.values.flags |= HealthFlags.hiddenHealthbar;
        }

        this.damagePerTick = config.collisionDamage ?? 0;
        this.regenPerTick = config.regenPerTick ?? 0;
        this.scoreReward = 0;
        this.minDamageMultiplier = 1;
        this.maxDamageMultiplier = 1;

        if (config.lifeTicks !== null && config.lifeTicks > 0) {
            this.expiresAtTick = this.spawnTick + Math.round(config.lifeTicks);
        }

        this.registerOnOwner();
    }

    public get isEnded(): boolean {
        return this.ended;
    }

    public get remainingLifeTicks(): number | null {
        if (this.expiresAtTick === null) return null;
        return Math.max(0, this.expiresAtTick - this.game.tick);
    }

    /** Start or reset the deployable's finite lifetime countdown from the current server tick. */
    public startLifetime(lifeTicks: number): void {
        this.expiresAtTick = this.game.tick + Math.max(1, Math.round(lifeTicks));
    }

    private registerOnOwner(): void {
        const list = this.ownerTank.activeDeployables;
        // Prune stale ended entries first
        for (let i = list.length - 1; i >= 0; i--) {
            if (list[i].isEnded) list.splice(i, 1);
        }
        if (this.countTowardCap) {
            const cap =
                this.ownerTank.coreId === "tick" && this.ownerTank.coreTemper >= 2
                    ? Math.max(5, MAX_DEPLOYABLES_PER_PLAYER)
                    : MAX_DEPLOYABLES_PER_PLAYER;
            while (list.length >= cap) {
                const oldest = list.shift();
                if (oldest && !oldest.isEnded) {
                    if (oldest instanceof Deployable) oldest.expire("cap_evicted");
                    else oldest.onOwnerGone();
                }
            }
            list.push(this);
        }
    }

    private unregisterFromOwner(): void {
        const list = this.ownerTank.activeDeployables;
        const idx = list.indexOf(this);
        // Preserve chronological FIFO order so cap overflow always evicts the oldest remaining deployable
        if (idx !== -1) list.splice(idx, 1);
    }

    private finalize(reason: DeployableEndReason): void {
        if (this.ended) return;
        this.ended = true;
        this.unregisterFromOwner();
        this.onDeployableEnd(reason);
        this.onDestroyedCallback?.(this, reason);
    }

    /** Subclass hook fired once before the deployable fades/deletes. */
    protected onDeployableEnd(_reason: DeployableEndReason): void {}

    /** Cleanly expire/remove this deployable with diep's 5-tick (0.2s) fade animation. */
    public expire(reason: DeployableEndReason = "expired", animate = true): void {
        if (this.ended) return;
        this.finalize(reason);
        super.destroy(animate);
    }

    /** Invoked on owner death or disconnect: fades out in 5 ticks (0.2s <= 0.5s requirement). */
    public onOwnerGone(): void {
        this.expire("owner_died", true);
    }

    public override isDeployable(): boolean {
        return true;
    }

    public override isSkillDamageSource(): boolean {
        return true;
    }

    public override isDamageMeterUnit(): boolean {
        return true;
    }

    public override getMeterSkillSlot(): "active" | "passive" | null {
        return "active";
    }

    public override countsAsKill(): boolean {
        return false;
    }

    public override isAutoAimTargetable(): boolean {
        return !this.ended && this.targetableByAutoAim;
    }

    public override getAutoAimPriority(): number {
        return this.autoAimPriority;
    }

    public override shouldCollideWith(other: ObjectEntity): boolean {
        if (this.ended || this.collisionMode === "none") return false;
        if (this.collisionMode === "projectiles_only") {
            return other.isProjectile();
        }
        return true;
    }

    public override collidesWithOutline(): boolean {
        return !this.ended && this.collisionMode === "solid";
    }

    public override getCollisionDamageAgainst(other: LivingEntity): number {
        if (other.isProjectile()) {
            return Math.max(this.damagePerTick, this.projectileSoakDamage);
        }
        return this.damagePerTick;
    }

    /** Forward kill credit/score/notifications to the owning tank. */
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
            this.finalize(this.healthData.values.health <= 0.0001 ? "killed" : "manual");
        }
        super.destroy(animate);
    }

    /** Override in subclasses for per-tick behavior (movement, targeting, aura ticks). */
    protected onDeployableTick(_tick: number): void {}

    public override tick(tick: number): void {
        super.tick(tick);
        if (this.deletionAnimation || this.ended) return;

        // Owner death, disconnect, or room leave -> vanish within 5 ticks (0.2s <= 0.5s)
        const ownerDisconnected =
            !Entity.exists(this.ownerTank) ||
            this.ownerTank.deletionAnimation !== null ||
            this.ownerTank.inputs.deleted ||
            !Entity.exists(this.ownerCamera) ||
            this.ownerCamera.getClient()?.terminated === true;

        if (ownerDisconnected) {
            this.onOwnerGone();
            return;
        }

        // Keep team synchronized if owner changes team
        this.relationsData.values.team = this.ownerTank.relationsData.values.team;

        if (this.expiresAtTick !== null && tick >= this.expiresAtTick) {
            this.expire("expired", true);
            return;
        }

        const { x, y } = this.positionData.values;
        if (this.collisionMode === 'solid') this.game.arena.updateShelter?.(this, tick);
        if (this.game.arena.domeGrid?.at(x,y)?.kind !== 'gate') this.onDeployableTick(tick);
    }
}
