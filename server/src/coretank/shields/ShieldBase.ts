import { Entity } from "../../Native/Entity";
import { Color, EntityTags, HealthFlags, PhysicsFlags, PositionFlags, StyleFlags } from "../../Const/Enums";
import LivingEntity, { type ReceiveDamageOptions } from "../../Entity/Live";
import ObjectEntity, { type ContactSweep } from "../../Entity/Object";
import { plateInterceptDamage } from "../../../../shared/src/loadout/stats";
import type TankBody from "../../Entity/Tank/TankBody";
import type { VectorAbstract } from "../../Physics/Vector";
import type { ShieldProvider } from "../damage";
import {
    computeProjectileShieldThreat,
    computeTouchAttackMultiplier,
    doesProjectileBypassShield,
    settleBarrierProjectile,
    soakBarrierDamage,
} from "./absorption";
import { arcImpact, flatImpact, crossesShieldArc, shortestAngleDiffRad, sweptCircleIntersectsArc, sweptCircleIntersectsOBB } from "./geometry";

export type ShieldKind = "physical" | "energy" | "absorber";

export interface PlateShieldGeometry {
    readonly kind: "plate";
    /** Center angle offset from owner tank's aim/nose angle (radians). */
    readonly angleOffsetRad: number;
    /** Extra radial clearance outside owner hull radius (used when `radialOffsetRatio` is unset). */
    readonly radialOffset: number;
    /** Optional ratio of owner hull radius for radial clearance (`centerDist = hullRadius * (1 + radialOffsetRatio)`). */
    readonly radialOffsetRatio?: number;
    /** Fixed tangent length of the armor plate in world units (takes precedence over `lengthRatio` when > 0). */
    readonly length: number;
    /** Optional ratio of owner hull radius used when `length <= 0` (scales automatically from Lv1 to Lv45). */
    readonly lengthRatio?: number;
    /** Radial thickness of the armor plate in world units (used when `thicknessRatio` is unset). */
    readonly thickness: number;
    /** Optional ratio of owner hull radius for radial thickness (scales proportionally from Lv1 to Lv45). */
    readonly thicknessRatio?: number;
}

export interface ArcShieldGeometry {
    readonly kind: "arc";
    /** Center angle offset from owner tank's aim angle (radians; 0 = frontal). */
    readonly angleOffsetRad: number;
    /** Arc radius as a multiple of owner hull radius (e.g. 1.35 for Typhon, 1.4 for Ammit). */
    readonly radiusMultiplier: number;
    /** Half angular span in radians (e.g. 40 deg for Typhon, 60 deg for Ammit). */
    readonly halfArcRad: number;
    /** Radial thickness of the arc collision band in world units. */
    readonly thickness: number;
}

export type ShieldGeometrySpec = PlateShieldGeometry | ArcShieldGeometry;

export interface ShieldAbsorbEvent {
    readonly shield: ShieldEntity;
    readonly projectile: LivingEntity;
    /** Damage absorbed by this shield (in bodyDamage=5 equivalent units). */
    readonly absorbed: number;
    /** Full projectile threat before absorption. */
    readonly threat: number;
    /** True if this hit depleted the shield to 0 and broke it. */
    readonly brokeShield: boolean;
    readonly tick: number;
}

export interface ShieldEntityConfig {
    readonly ownerTank: TankBody;
    readonly shieldKind: ShieldKind;
    readonly geometry: ShieldGeometrySpec;
    /** Max shield health (ignored when `infiniteHealth: true`). */
    readonly maxHealth: number;
    /** Optional initial health (defaults to `maxHealth`). */
    readonly initialHealth?: number;
    /** Infinite HP (Absorber shield — never breaks from projectile hits). */
    readonly infiniteHealth?: boolean;
    /** Steel instead of energy: it keeps enemy tanks and mobs out, pushes them, and takes the damage of their touch. */
    readonly solid?: boolean;
    /** When true, shattering the shield blocks 100% of that hit's overflow damage (Condor acoustic plates). */
    readonly blockOverflowOnBreak?: boolean;
    readonly color?: Color;
    readonly borderWidth?: number;
    readonly showHealthbar?: boolean;
    readonly onAbsorb?: (event: ShieldAbsorbEvent) => void;
    readonly onBreak?: (shield: ShieldEntity, tick: number) => void;
}

/**
 * Reusable directional / segmented Shield entity base class (docs/plan/02-combat.md & 01-architecture.md).
 *
 * Shared invariants across Physical (Shell), Energy (Typhon), and Absorber (Ammit) shields:
 * - Faction-aware: stops enemy projectiles (`Bullet`, `Drone`, `Minion`, `Trap`, `Rocket`, `SkillBullet`,
 *   `SkillProjectile`), never shapes, deployables, or allied shots. A `solid` one (Shell, Shield Plate) also stops the
 *   bodies of enemy tanks and mobs; energy shields let them through.
 * - Solid plates trade durability with mob rounds. Other projectiles use the absorption formula:
 *   deduct total damage the projectile would deal to a `bodyDamage = 5` tank
 *   with Stage-1 attacker multipliers only (no target vulnerability/DP/forcefield).
 * - For absorption, when shield HP < threat, absorbs remaining HP, breaks, and proportionally
 *   weakens the projectile so it continues flying with exact leftover damage.
 * - Shieldbreaker (`破盾`) projectiles pass straight through untouched.
 * - Other damage (Atom blast, Poison) never affects shields, and ramming only solid ones.
 * - Not targetable by enemy auto-aim (`isAutoAimTargetable() === false`) and never counts as a kill.
 */
export abstract class ShieldEntity extends LivingEntity {
    public readonly ownerTank: TankBody;
    public readonly shieldKind: ShieldKind;
    public readonly geometry: ShieldGeometrySpec;
    public readonly infiniteHealth: boolean;
    public readonly solid: boolean;
    public readonly blockOverflowOnBreak: boolean;

    public lastHitTick = -1;
    protected shieldBroken = false;
    private readonly onAbsorbCallback?: (event: ShieldAbsorbEvent) => void;
    private readonly onBreakCallback?: (shield: ShieldEntity, tick: number) => void;

    public constructor(config: ShieldEntityConfig) {
        super(config.ownerTank.game);

        this.hasCustomCollision = true;
        this.hasCustomNarrowPhase = true;
        this.broadphasePadding = config.geometry.kind === "arc" ? config.geometry.thickness * 0.5 : 0;
        this.ownerTank = config.ownerTank;
        this.shieldKind = config.shieldKind;
        this.geometry = config.geometry;
        this.infiniteHealth = Boolean(config.infiniteHealth);
        this.solid = Boolean(config.solid);
        this.blockOverflowOnBreak = Boolean(config.blockOverflowOnBreak);
        this.onAbsorbCallback = config.onAbsorb;
        this.onBreakCallback = config.onBreak;

        this.relationsData.values.owner = this.ownerTank;
        this.relationsData.values.team = this.ownerTank.relationsData.values.team;

        // The shield moves with its owner. Round impacts use the actual face normal, not the generic push.
        this.physicsData.values.pushFactor = 0;
        this.physicsData.values.absorbtionFactor = 0;
        this.physicsData.values.flags |= PhysicsFlags.noOwnTeamCollision | PhysicsFlags.canEscapeArena;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;

        this.styleData.values.color = config.color ?? this.ownerTank.styleData.values.color;
        this.styleData.values.borderWidth = config.borderWidth ?? 6;
        this.styleData.values.flags |= StyleFlags.isShield;

        if (config.geometry.kind === "plate") {
            this.physicsData.values.sides = 2;
            this.physicsData.values.size = this.computePlateLength();
            this.physicsData.values.width = this.computePlateThickness();
        } else {
            // Arc shield wire encoding: sides=1 + StyleFlags.isShield -> size=arcRadius, width=halfArcRad
            this.physicsData.values.sides = 1;
            this.physicsData.values.size = this.computeArcRadius();
            this.physicsData.values.width = config.geometry.halfArcRad;
        }

        const cap = this.infiniteHealth ? 1000 : Math.max(1, config.maxHealth);
        const startHp = this.infiniteHealth
            ? cap
            : Math.max(0.01, Math.min(cap, config.initialHealth ?? cap));
        this.healthData.values.maxHealth = cap;
        this.healthData.values.health = startHp;

        if (this.infiniteHealth || config.showHealthbar === false) {
            this.healthData.values.flags |= HealthFlags.hiddenHealthbar;
        }

        this.damagePerTick = 0;
        this.regenPerTick = 0;
        this.scoreReward = 0;
        this.minDamageMultiplier = 1;
        this.maxDamageMultiplier = 1;

        this.syncTransformToOwner();
        this.syncVisualDamageState();
    }

    public get isBroken(): boolean {
        return this.shieldBroken || this.deletionAnimation !== null || this.hash === 0;
    }

    /** Out of the way for a while, without being broken. */
    private lowered = false;

    public setLowered(lowered: boolean): void {
        if (this.lowered === lowered) return;
        this.lowered = lowered;
        this.isPhysical = !lowered;
    }

    public get isActive(): boolean {
        return !this.isBroken && !this.lowered && Entity.exists(this.ownerTank) && !this.ownerTank.deletionAnimation;
    }

    public get currentHealth(): number {
        return this.infiniteHealth ? Infinity : this.healthData.values.health;
    }

    /** Independent of the plate's max HP. Remounting a gun can change the tier of an intact core plate. */
    public get interceptDamage(): number {
        const tank = this.ownerTank, scale = this.combatScale;
        const full = scale && "plate" in scale ? plateInterceptDamage("shieldplate", scale.plate)
            : plateInterceptDamage(tank.coreId === "condor" ? "condor" : "shell", tank.plateRarity, tank.coreTemper);
        return full * this.healthData.values.health / this.healthData.values.maxHealth;
    }

    protected computePlateRadialOffset(): number {
        if (this.geometry.kind !== "plate") return 0;
        if (this.geometry.radialOffsetRatio !== undefined && this.geometry.radialOffsetRatio > 0) {
            return this.ownerTank.physicsData.values.size * this.geometry.radialOffsetRatio;
        }
        return this.geometry.radialOffset;
    }

    protected computePlateThickness(): number {
        if (this.geometry.kind !== "plate") return 0;
        if (this.geometry.thicknessRatio !== undefined && this.geometry.thicknessRatio > 0) {
            return this.ownerTank.physicsData.values.size * this.geometry.thicknessRatio;
        }
        return this.geometry.thickness;
    }

    protected computePlateLength(): number {
        if (this.geometry.kind !== "plate") return 0;
        if (this.geometry.length > 0) return this.geometry.length;
        return this.ownerTank.physicsData.values.size * (this.geometry.lengthRatio ?? 1.28);
    }

    protected computeArcRadius(): number {
        if (this.geometry.kind !== "arc") return 0;
        return this.ownerTank.physicsData.values.size * this.geometry.radiusMultiplier;
    }

    /** Snap shield world position & orientation to hug its owning tank. */
    public syncTransformToOwner(): void {
        if (this.hash === 0 || !Entity.exists(this.ownerTank)) return;
        const ox = this.ownerTank.positionData.values.x;
        const oy = this.ownerTank.positionData.values.y;
        const oAngle = this.ownerTank.positionData.values.angle;
        const hullRadius = this.ownerTank.physicsData.values.size;

        if (this.geometry.kind === "plate") {
            const worldDir = oAngle + this.geometry.angleOffsetRad;
            const centerDist = hullRadius + this.computePlateRadialOffset();
            this.positionData.x = ox + Math.cos(worldDir) * centerDist;
            this.positionData.y = oy + Math.sin(worldDir) * centerDist;
            // Tangent orientation: local +X along tangent, local -Y facing outward away from tank center
            this.positionData.angle = worldDir + Math.PI * 0.5;
            this.physicsData.size = this.computePlateLength();
            this.physicsData.width = this.computePlateThickness();
        } else {
            this.positionData.x = ox;
            this.positionData.y = oy;
            this.positionData.angle = oAngle + this.geometry.angleOffsetRad;
            this.physicsData.size = hullRadius * this.geometry.radiusMultiplier;
            this.physicsData.width = this.geometry.halfArcRad;
        }
        this.relationsData.values.team = this.ownerTank.relationsData.values.team;
        // The plate is rigidly mounted. Sweep the displacement of the owner in the current orientation.
        this.contactStartX = this.positionData.x + ((this.ownerTank.contactStartX ?? ox) - ox);
        this.contactStartY = this.positionData.y + ((this.ownerTank.contactStartY ?? oy) - oy);
    }

    /** Update diep visual feedback (opacity/color cues) to reflect damaged state for enemies. */
    protected syncVisualDamageState(): void {
        if (this.infiniteHealth) {
            this.styleData.opacity = 0.92;
            return;
        }
        const maxHp = this.healthData.values.maxHealth;
        const ratio = maxHp > 0 ? Math.max(0, Math.min(1, this.healthData.values.health / maxHp)) : 0;
        // Stay clearly legible while subtly thinning opacity as armor wears down;
        // client also renders an internal integrity gauge and compact cyan shield bar.
        this.styleData.opacity = 0.72 + 0.28 * ratio;
    }

    public override isShield(): boolean {
        return true;
    }

    public override getBroadphasePadding(): number {
        return this.geometry.kind === "arc" ? this.geometry.thickness * 0.5 : 0;
    }

    public override isAutoAimTargetable(): boolean {
        return false;
    }

    public override countsAsKill(): boolean {
        return false;
    }

    /** Whether this body cannot pass: an enemy tank, a mob or a training dummy, but no storm and nobody during a dash. */
    private stops(other: ObjectEntity): boolean {
        return this.solid && (!!(other.entityTags & (EntityTags.isTank | EntityTags.isMob)) || other.isDummy()) &&
            other.physicsData.values.pushFactor !== 0 && !other.isPhased() && !this.ownerTank.dash?.running && !this.ownerTank.isKitDashing() &&
            !(other.entityTags & EntityTags.isTank && ((other as TankBody).dash?.running || (other as TankBody).isKitDashing()));
    }

    /** How deep a circle is in it, and the way out, away from its owner. */
    public contact(x: number, y: number, radius: number): { nx: number; ny: number; depth: number } | null {
        const { geometry } = this;
        const thickness = geometry.kind === "plate" ? this.computePlateThickness() : geometry.thickness;
        const reach = thickness * 0.5 + radius;
        let ex: number, ey: number;
        if (geometry.kind === "plate") {
            const { x: ox, y: oy, angle: oAngle } = this.ownerTank.positionData.values;
            const dir = oAngle + geometry.angleOffsetRad, ux = Math.cos(dir), uy = Math.sin(dir);
            const dist = this.ownerTank.physicsData.values.size + this.computePlateRadialOffset();
            const px = ox + ux * dist, py = oy + uy * dist;
            const dx = x - px, dy = y - py, along = dy * ux - dx * uy, out = dx * ux + dy * uy, half = this.computePlateLength() * 0.5;
            if (Math.abs(along) <= half) return Math.abs(out) < reach ? { nx: ux, ny: uy, depth: reach - out } : null;
            const end = Math.sign(along) * half;
            ex = px - end * uy;
            ey = py + end * ux;
        } else {
            const { x: ox, y: oy, angle } = this.ownerTank.positionData.values, dx = x - ox, dy = y - oy, away = Math.hypot(dx, dy) || 1;
            const middle = angle + geometry.angleOffsetRad, arc = this.computeArcRadius(), off = shortestAngleDiffRad(middle, Math.atan2(dy, dx));
            if (Math.abs(off) <= geometry.halfArcRad) return Math.abs(away - arc) < reach ? { nx: dx / away, ny: dy / away, depth: arc + reach - away } : null;
            const end = middle + Math.sign(off) * geometry.halfArcRad;
            ex = ox + arc * Math.cos(end);
            ey = oy + arc * Math.sin(end);
        }
        const dx = x - ex, dy = y - ey, away = Math.hypot(dx, dy) || 1;
        return away < reach ? { nx: dx / away, ny: dy / away, depth: reach - away } : null;
    }

    /** Takes the touch of a body for its owner and returns the share that gets past it. `damage` is that to a bare tank. */
    public takeTouch(body: LivingEntity, damage: number, nowTick: number, preScaled = false): number {
        if (!this.isActive || damage <= 0) return 1;
        const scaled = preScaled ? damage : damage * computeTouchAttackMultiplier(body);
        if (scaled <= 0) return 1;
        const passed = this.soak(body, scaled, nowTick, "contact");
        if (this.healthData.values.health <= 1e-4) this.breakShield(nowTick);
        return passed;
    }

    /** Gate collision to hostile non-shieldbreaker projectiles and, for steel, to hostile bodies. */
    public override shouldCollideWith(other: ObjectEntity): boolean {
        if (!this.isActive || this.ownerTank.isPhased()) return false;
        if (!other.isProjectile() && !this.stops(other)) return false;
        if (other.relationsData.values.team === this.ownerTank.relationsData.values.team) return false;
        if (this.game.arena.domeGrid?.between(this.ownerTank.positionData.values, other.positionData.values)) return false;
        if (LivingEntity.isLive(other) && doesProjectileBypassShield(other)) return false;
        return true;
    }

    /** Exact swept narrow-phase collision for rotated OBB plates and circular frontal arcs. */
    public override customIsCollidingWith(other: ObjectEntity, sweep?: ContactSweep): boolean | null {
        if (!this.isActive) return false;

        const curX = other.positionData.values.x;
        const curY = other.positionData.values.y;
        if (!other.isProjectile()) return this.solid && this.contact(curX, curY, other.physicsData.values.size) !== null;
        if (other.entityTags & EntityTags.isMob) {
            const hit = this.roundImpact(other);
            if (sweep) sweep.shieldHit = hit;
            return !!hit;
        }
        return this.intersectsPath(other, curX - other.velocity.x, curY - other.velocity.y);
    }

    /** A path-driven bolt supplies its own start after movement. Grid pairs share the tank's reference frame. */
    public roundImpact(round: ObjectEntity, from?: VectorAbstract) {
        const p = this.positionData.values, q = round.positionData.values;
        const x = from ? from.x - p.x : (round.contactStartX ?? q.x) - (this.contactStartX ?? p.x);
        const y = from ? from.y - p.y : (round.contactStartY ?? q.y) - (this.contactStartY ?? p.y);
        const dx = q.x - p.x - x, dy = q.y - p.y - y, r = round.physicsData.values.size;
        const g = this.geometry;
        return g.kind === "plate"
            ? flatImpact(x, y, dx, dy, r, p.angle, this.computePlateLength()/2, this.computePlateThickness()/2)
            : arcImpact(x, y, dx, dy, r + g.thickness/2, p.angle, g.halfArcRad, this.computeArcRadius());
    }

    /** A moving hull or a slowed shot can cross a shield outside the velocity estimate. */
    public intercepts(projectile: LivingEntity, start?: VectorAbstract): boolean {
        if (this.customIsCollidingWith(projectile)) return true;
        if (!start) return false;
        if (this.geometry.kind === "plate") return this.intersectsPath(projectile, start.x, start.y);
        const owner = this.ownerTank.positionData.values, end = projectile.positionData.values;
        return crossesShieldArc(start.x - owner.x, start.y - owner.y, end.x - owner.x, end.y - owner.y,
            owner.angle + this.geometry.angleOffsetRad, this.geometry.halfArcRad, this.computeArcRadius(),
            Math.max(1, projectile.physicsData.values.size) + this.geometry.thickness * 0.5);
    }

    private intersectsPath(other: ObjectEntity, prevX: number, prevY: number): boolean {
        const { x: curX, y: curY } = other.positionData.values;
        const projRadius = Math.max(1, other.physicsData.values.size);

        if (this.geometry.kind === "plate") {
            return sweptCircleIntersectsOBB(
                curX,
                curY,
                prevX,
                prevY,
                projRadius,
                this.positionData.values.x,
                this.positionData.values.y,
                this.positionData.values.angle,
                this.computePlateLength() * 0.5,
                this.computePlateThickness() * 0.5
            );
        }

        const arcRadius = this.computeArcRadius();
        return sweptCircleIntersectsArc(
            curX,
            curY,
            prevX,
            prevY,
            projRadius,
            this.ownerTank.positionData.values.x,
            this.ownerTank.positionData.values.y,
            this.ownerTank.positionData.values.angle + this.geometry.angleOffsetRad,
            this.geometry.halfArcRad,
            arcRadius,
            this.geometry.thickness * 0.5
        );
    }

    /** Intercept enemy projectile hits cleanly before DiepCustom's mutual HP collision runs. */
    public override tryCustomImpact(other: LivingEntity): boolean {
        if (!other.isProjectile()) return true;
        this.absorbProjectile(other, this.game.tick);
        return true;
    }

    /**
     * Shields are damaged by projectiles through `absorbProjectile` and, if solid, by bodies through `takeTouch`.
     * Other damage (Atom blast, Poison) never hurts shields.
     */
    public override receiveDamage(_source: LivingEntity | null, _amount: number, _options?: ReceiveDamageOptions): void {
        // Intentionally ignored: shields bypass non-projectile damage channels
    }

    /**
     * Resolve projectile impact against this shield.
     * Returns `true` if the projectile was completely blocked & destroyed,
     * or `false` if it bypassed (Shieldbreaker/allied) or broke through partially weakened.
     */
    public absorbProjectile(projectile: LivingEntity, nowTick: number): boolean {
        if (!this.isActive || this.ownerTank.isPhased()) return false;
        if (projectile.hash === 0 || projectile.deletionAnimation || projectile.healthData.values.health <= 0.0001) {
            return false;
        }
        if (projectile.relationsData.values.team === this.ownerTank.relationsData.values.team) {
            return false;
        }
        if (doesProjectileBypassShield(projectile)) {
            return false;
        }

        const plate = this.geometry.kind === "plate" || this.combatScale && "plate" in this.combatScale;
        const threat = computeProjectileShieldThreat(projectile) * (plate ? projectile.plateDamageFactor : 1);
        if (threat <= 0) return false;

        const passed = this.soak(projectile, threat, nowTick);
        const blocked = settleBarrierProjectile(projectile, passed);
        if (this.healthData.values.health <= 1e-4) this.breakShield(nowTick);
        return blocked;
    }

    /** Whether it stands between a point and the middle of its owner. */
    public covers(x: number, y: number): boolean {
        const { x: ox, y: oy } = this.ownerTank.positionData.values;
        if (this.geometry.kind === "plate") {
            const { x: px, y: py, angle } = this.positionData.values;
            return sweptCircleIntersectsOBB(ox, oy, x, y, 1, px, py, angle, this.computePlateLength() * 0.5, this.computePlateThickness() * 0.5);
        }
        // The test takes steps along the way. From far away they would be longer than the arc is thick, so it starts just outside
        const radius = this.computeArcRadius(), { thickness } = this.geometry, away = Math.hypot(x - ox, y - oy);
        const near = Math.min(1, (radius + 2 * thickness) / (away || 1));
        return sweptCircleIntersectsArc(ox, oy, ox + near * (x - ox), oy + near * (y - oy), 1, ox, oy,
            this.ownerTank.positionData.values.angle + this.geometry.angleOffsetRad, this.geometry.halfArcRad, radius, thickness * 0.5);
    }

    /** Takes what it can of an explosion and returns the share that gets past it. */
    public absorbBlast(blast: LivingEntity, threat: number, nowTick: number): number {
        if (this.ownerTank.isPhased() || threat <= 0) return 1;
        const passed = this.soak(blast, threat, nowTick);
        if (this.healthData.values.health <= 1e-4) this.breakShield(nowTick);
        return passed;
    }

    /** Wear this plate without consuming the projectile. A seam hit must finish every exchange first. */
    public wearFromRound(round: LivingEntity, threat: number): void {
        if (threat <= 0) return;
        const tick = this.game.tick;
        this.soak(round, threat * round.plateDamageFactor, tick);
        if (this.healthData.values.health <= 1e-4) this.breakShield(tick);
    }

    /** Takes the damage of a hit up to its own health, and returns the share that is left. */
    private soak(projectile: LivingEntity, rawThreat: number, nowTick: number, kind: "shield" | "contact" = "shield"): number {
        this.lastHitTick = nowTick;

        // Play diep white hit-flash on the shield entity so enemies see each absorbed impact
        if (this.lastDamageAnimationTick !== nowTick) {
            this.styleData.flags ^= StyleFlags.hasBeenDamaged;
            this.lastDamageAnimationTick = nowTick;
        }

        const { threat, absorbed, passed, broke } = soakBarrierDamage(this, projectile, rawThreat, this.infiniteHealth, kind);
        if (!this.infiniteHealth) this.syncVisualDamageState();
        this.onAbsorbed(projectile, absorbed, threat, broke, nowTick);
        this.onAbsorbCallback?.({ shield: this, projectile, absorbed, threat, brokeShield: broke, tick: nowTick });
        return broke && this.blockOverflowOnBreak ? 0 : passed;
    }

    /** Subclass hook invoked whenever a projectile is fully or partially absorbed. */
    protected onAbsorbed(
        _projectile: LivingEntity,
        _absorbed: number,
        _threat: number,
        _brokeShield: boolean,
        _nowTick: number
    ): void {}

    /** Transition shield into broken state and start its diep fade animation. */
    public breakShield(nowTick: number): void {
        if (this.shieldBroken) return;
        this.shieldBroken = true;
        this.healthData.health = 0;
        this.onBreakCallback?.(this, nowTick);
        if (!this.deletionAnimation && this.hash !== 0) {
            super.destroy(true);
        }
    }

    /** Immediately remove shield (e.g. owner died or replaced loadout). */
    public removeImmediately(): void {
        this.shieldBroken = true;
        if (this.hash !== 0) {
            super.destroy(false);
        }
    }

    public override applyPhysics(): void {
        // Shield position is driven exclusively by owner TankBody, not free velocity/friction.
        // Keep status effect ticks clean without moving away from owner.
        if (this.deletionAnimation) {
            super.applyPhysics();
        }
    }

    public override tick(tick: number): void {
        super.tick(tick);
        if (this.deletionAnimation) return;
        if (!Entity.exists(this.ownerTank) || this.ownerTank.deletionAnimation) {
            this.removeImmediately();
            return;
        }
        this.syncTransformToOwner();
    }
}

/**
 * Abstract controller attached to `TankBody.shieldProvider` managing 1..N active `ShieldEntity`
 * instances (Shell's 8 plates, Condor's 4 plates, Typhon's energy arc, Ammit's absorber arc).
 */
export abstract class ShieldGroupController implements ShieldProvider {
    public readonly ownerTank: TankBody;
    protected destroyed = false;

    public constructor(ownerTank: TankBody) {
        this.ownerTank = ownerTank;
    }

    /** Return all currently active, unbroken ShieldEntity instances in this group. */
    public abstract getActiveShields(): readonly ShieldEntity[];

    /** Advance shield timers (rebuild, regen, broken recovery) respecting EMP suppression. */
    public abstract tick(nowTick: number, empActive: boolean): void;

    public canBlockProjectile(hasShieldbreaker: boolean, isPoison: boolean): boolean {
        if (hasShieldbreaker || isPoison || this.destroyed) return false;
        return this.getActiveShields().length > 0;
    }

    /**
     * Resolve shield interception BEFORE hull collision when an enemy projectile overlaps both
     * the shield and the owner's tank body on the same tick (since TankBody has a lower entity ID
     * in HashGrid than its shields).
     *
     * Tests active shields sorted closest-first to the projectile:
     * - Returns true as soon as the projectile is completely absorbed and destroyed.
     * - Returns false if bypassed or if the projectile breaks through weakened (so hull takes exact remainder).
     */
    public tryInterceptBeforeHull(projectile: LivingEntity, nowTick: number, start?: VectorAbstract): boolean {
        if (this.destroyed || !projectile.isProjectile()) return false;
        if (projectile.relationsData.values.team === this.ownerTank.relationsData.values.team) return false;
        if (doesProjectileBypassShield(projectile)) return false;

        const active = this.getActiveShields();
        if (active.length === 0) return false;

        // Collect all active shields currently intersecting this projectile
        const hits: { shield: ShieldEntity; distSq: number }[] = [];
        const px = projectile.positionData.values.x;
        const py = projectile.positionData.values.y;
        for (let i = 0; i < active.length; i++) {
            const s = active[i];
            if (!s.isActive) continue;
            if (!s.shouldCollideWith(projectile)) continue;
            if (s.intercepts(projectile, start)) {
                const dx = s.positionData.values.x - px;
                const dy = s.positionData.values.y - py;
                hits.push({ shield: s, distSq: dx * dx + dy * dy });
            }
        }
        if (hits.length === 0) return false;
        if (hits.length > 1) {
            hits.sort((a, b) => a.distSq - b.distSq);
        }

        for (let i = 0; i < hits.length; i++) {
            if (hits[i].shield.absorbProjectile(projectile, nowTick)) {
                return true;
            }
        }
        return false;
    }

    public absorbBlast(blast: LivingEntity, threat: number, nowTick: number, origin?: { x: number; y: number }): number {
        if (this.destroyed || doesProjectileBypassShield(blast)) return 1;
        const { x, y } = origin ?? blast.positionData.values;
        let passed = 1;
        for (const shield of this.getActiveShields().slice()) {
            if (passed > 0 && threat > 0 && shield.isActive && shield.covers(x, y)) passed *= shield.absorbBlast(blast, threat * passed, nowTick);
        }
        return passed;
    }

    /** The steel that stands between its owner and a body that touches both. */
    public solidAgainst(body: LivingEntity, point?: VectorAbstract): ShieldEntity | undefined {
        const { x, y } = point ?? body.positionData.values;
        return this.getActiveShields().find(shield => shield.solid && shield.shouldCollideWith(body) && shield.contact(x, y, body.physicsData.values.size));
    }

    public syncPositions(): void {
        if (this.destroyed) return;
        const active = this.getActiveShields();
        for (let i = 0; i < active.length; i++) {
            active[i].syncTransformToOwner();
        }
    }

    public onOwnerDestroyed(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        const active = this.getActiveShields().slice();
        for (let i = 0; i < active.length; i++) {
            active[i].removeImmediately();
        }
        this.onControllerDestroyed();
    }

    protected onControllerDestroyed(): void {}
}
