import {
    SHELL_PLATE_LENGTH_RATIO,
    SHELL_PLATE_RADIAL_OFFSET_RATIO,
    SHELL_PLATE_THICKNESS_RATIO,
} from "../../../../shared/src";
import { Color } from "../../Const/Enums";
import LivingEntity from "../../Entity/Live";
import type ObjectEntity from "../../Entity/Object";
import type TankBody from "../../Entity/Tank/TankBody";
import type { VectorAbstract } from "../../Physics/Vector";
import { DEFAULT_ARC_SHIELD_THICKNESS } from "./ArcShield";
import { doesProjectileBypassShield } from "./absorption";
import { shortestAngleDiffRad } from "./geometry";
import { ShieldEntity, ShieldGroupController, type ShieldAbsorbEvent } from "./ShieldBase";

/**
 * Proportional physical shield plate geometry for Shell's 8-plate octagonal ring.
 * All dimensions scale linearly with hull radius R (Lv1 R=57.5 -> Lv45 R=89.09):
 * - center radius r_c  = 1.22 R (radialOffsetRatio = 0.22)
 * - thickness t        = 0.16 R (half-thickness 0.08 R)
 * - inner apothem r_in = 1.14 R (clean air gap outside hull outer stroke at both Lv1 and Lv45)
 * - exact miter length L = 2 * r_in * tan(22.5 deg) = 2 * 1.14 * (sqrt(2) - 1) * R ~= 0.9444 R
 * Adjacent OBBs meet at the single shared inner corner vertex (r_in, L/2) with zero interior
 * overlap and a closed inner regular octagon enclosing the hull (watertight from all 360 deg).
 */
export const DEFAULT_PLATE_RADIAL_OFFSET = 17;
export const DEFAULT_PLATE_RADIAL_OFFSET_RATIO = SHELL_PLATE_RADIAL_OFFSET_RATIO;
export const DEFAULT_PLATE_LENGTH_RATIO = SHELL_PLATE_LENGTH_RATIO;
export const DEFAULT_PLATE_THICKNESS = 18;
export const DEFAULT_PLATE_THICKNESS_RATIO = SHELL_PLATE_THICKNESS_RATIO;

export interface PhysicalShieldPlateConfig {
    readonly ownerTank: TankBody;
    readonly slotIndex: number;
    readonly angleOffsetRad: number;
    readonly maxHealth: number;
    readonly set?: PhysicalShieldSet;
    readonly radialOffset?: number;
    readonly radialOffsetRatio?: number;
    readonly length?: number;
    readonly lengthRatio?: number;
    readonly thickness?: number;
    readonly thicknessRatio?: number;
    /** Optional curved circular-arc geometry (e.g. Condor 4-quadrant acoustic arcs) instead of flat OBB plate. */
    readonly arc?: {
        readonly radiusMultiplier: number;
        readonly halfArcRad: number;
        readonly thickness?: number;
    };
    readonly solid?: boolean;
    readonly blockOverflowOnBreak?: boolean;
    readonly color?: Color;
    readonly onAbsorb?: (event: ShieldAbsorbEvent) => void;
    readonly onBreak?: (plate: PhysicalShieldPlate, tick: number) => void;
}

/**
 * Single physical shield plate entity (`物理护盾板`, used by Shell #16).
 */
export class PhysicalShieldPlate extends ShieldEntity {
    public readonly slotIndex: number;
    public readonly set: PhysicalShieldSet | null;

    public constructor(config: PhysicalShieldPlateConfig) {
        const useFixedOffset = config.radialOffset !== undefined && config.radialOffsetRatio === undefined;
        const useFixedThickness = config.thickness !== undefined && config.thicknessRatio === undefined;
        const radialOffset = config.radialOffset ?? DEFAULT_PLATE_RADIAL_OFFSET;
        const thickness = config.thickness ?? DEFAULT_PLATE_THICKNESS;

        super({
            ownerTank: config.ownerTank,
            shieldKind: "physical",
            solid: config.solid ?? true,
            blockOverflowOnBreak: config.blockOverflowOnBreak,
            geometry: config.arc
                ? {
                      kind: "arc",
                      angleOffsetRad: config.angleOffsetRad,
                      radiusMultiplier: config.arc.radiusMultiplier,
                      halfArcRad: config.arc.halfArcRad,
                      thickness: config.arc.thickness ?? DEFAULT_ARC_SHIELD_THICKNESS,
                  }
                : {
                      kind: "plate",
                      angleOffsetRad: config.angleOffsetRad,
                      radialOffset,
                      ...(useFixedOffset ? {} : { radialOffsetRatio: config.radialOffsetRatio ?? DEFAULT_PLATE_RADIAL_OFFSET_RATIO }),
                      length: config.length ?? 0,
                      lengthRatio: config.lengthRatio ?? DEFAULT_PLATE_LENGTH_RATIO,
                      thickness,
                      ...(useFixedThickness ? {} : { thicknessRatio: config.thicknessRatio ?? DEFAULT_PLATE_THICKNESS_RATIO }),
                  },
            maxHealth: config.maxHealth,
            color: config.color ?? config.ownerTank.styleData.values.color,
            borderWidth: config.arc ? 5 : 5.5,
            showHealthbar: true,
            onAbsorb: config.onAbsorb,
            onBreak: (shield, tick) => config.onBreak?.(shield as PhysicalShieldPlate, tick),
        });

        this.slotIndex = config.slotIndex;
        this.set = config.set ?? null;
    }

    public override shouldCollideWith(other: ObjectEntity): boolean {
        if (
            this.set &&
            other.isProjectile() &&
            LivingEntity.isLive(other) &&
            this.set.hasRecentlyStruck(other, this.game.tick)
        ) {
            return false;
        }
        return super.shouldCollideWith(other);
    }

    public override tryCustomImpact(other: LivingEntity): boolean {
        if (!other.isProjectile()) return true;
        if (this.set) {
            this.set.resolveProjectileImpact(other, this.game.tick);
        } else {
            this.absorbProjectile(other, this.game.tick);
        }
        return true;
    }

    /** Restore plate back to full HP (used when Atom rebuilds partially damaged intact plates). */
    public restoreFullHealth(): void {
        if (this.isBroken) return;
        this.healthData.health = this.healthData.values.maxHealth;
        this.syncVisualDamageState();
    }
}

export interface PhysicalShieldSlotState {
    readonly index: number;
    readonly angleOffsetRad: number;
    entity: PhysicalShieldPlate | null;
    brokenAtTick: number | null;
    rebuildAtTick: number | null;
}

export interface PhysicalShieldSetConfig {
    readonly ownerTank: TankBody;
    /** Angles (radians) for each independent plate around the hull (e.g. k * PI/4 for Shell's 8-plate ring). */
    readonly plateAngleOffsetsRad: readonly number[];
    readonly plateHealth: number;
    /** Ticks before a destroyed plate rebuilds (5s = 125 ticks for Shell). */
    readonly rebuildTicks: number;
    readonly radialOffset?: number;
    readonly radialOffsetRatio?: number;
    readonly plateLength?: number;
    readonly plateLengthRatio?: number;
    readonly plateThickness?: number;
    readonly plateThicknessRatio?: number;
    readonly arc?: {
        readonly radiusMultiplier: number;
        readonly halfArcRad: number;
        readonly thickness?: number;
    };
    readonly solid?: boolean;
    readonly blockOverflowOnBreak?: boolean;
    readonly onAbsorb?: (event: ShieldAbsorbEvent) => void;
    readonly onPlateBreak?: (plate: PhysicalShieldPlate, tick: number) => void;
    readonly onStateChanged?: (nowTick: number) => void;
}

/**
 * Multi-plate Physical Shield controller (Shell passive #16):
 * - Spawns N independent plates around the hull (8-plate watertight octagonal ring for Shell).
 * - Routes every projectile impact, blast (`pastShields`), and solid contact to at most ONE
 *   facing plate so seam/corner hits never double-drain adjacent plates.
 * - Each destroyed plate starts its own independent `rebuildTicks` timer.
 * - EMP rule (docs/plan/04-cores.md): intact plates remain up during EMP, while any destroyed plate
 *   whose rebuild deadline arrives during EMP is deferred until EMP ends.
 * - `rebuildAllImmediately()` (called by Atom detonation) immediately restores all broken and
 *   damaged plates to full `plateHealth`.
 */
export class PhysicalShieldSet extends ShieldGroupController {
    private static readonly BREACH_DEDUP_TICKS = 8;

    public plateHealth: number;
    public readonly rebuildTicks: number;
    public readonly slots: readonly PhysicalShieldSlotState[];

    private readonly radialOffset?: number;
    private readonly radialOffsetRatio?: number;
    private readonly plateLength?: number;
    private readonly plateLengthRatio?: number;
    private readonly plateThickness?: number;
    private readonly plateThicknessRatio?: number;
    private readonly arc?: {
        readonly radiusMultiplier: number;
        readonly halfArcRad: number;
        readonly thickness?: number;
    };
    private readonly solid?: boolean;
    private readonly blockOverflowOnBreak?: boolean;
    private readonly onAbsorb?: (event: ShieldAbsorbEvent) => void;
    private readonly onPlateBreak?: (plate: PhysicalShieldPlate, tick: number) => void;
    private readonly onStateChanged?: (nowTick: number) => void;
    /** Tracks the last tick each projectile struck a plate in this ring so one pass never hits 2 plates. */
    private readonly struckProjectiles = new WeakMap<LivingEntity, number>();

    public constructor(config: PhysicalShieldSetConfig) {
        super(config.ownerTank);

        this.plateHealth = Math.max(1, config.plateHealth);
        this.rebuildTicks = Math.max(1, Math.round(config.rebuildTicks));
        this.radialOffset = config.radialOffset;
        this.radialOffsetRatio = config.radialOffsetRatio;
        this.plateLength = config.plateLength;
        this.plateLengthRatio = config.plateLengthRatio;
        this.plateThickness = config.plateThickness;
        this.plateThicknessRatio = config.plateThicknessRatio;
        this.arc = config.arc;
        this.solid = config.solid;
        this.blockOverflowOnBreak = config.blockOverflowOnBreak;
        this.onAbsorb = config.onAbsorb;
        this.onPlateBreak = config.onPlateBreak;
        this.onStateChanged = config.onStateChanged;

        const slots: PhysicalShieldSlotState[] = [];
        for (let i = 0; i < config.plateAngleOffsetsRad.length; i++) {
            const slot: PhysicalShieldSlotState = {
                index: i,
                angleOffsetRad: config.plateAngleOffsetsRad[i],
                entity: null,
                brokenAtTick: null,
                rebuildAtTick: null,
            };
            slots.push(slot);
        }
        this.slots = slots;

        for (let i = 0; i < this.slots.length; i++) {
            this.spawnPlate(this.slots[i]);
        }
    }

    public scaleHealth(ratio: number) {
        this.plateHealth *= ratio;
        for (const plate of this.getActiveShields()) {
            plate.healthData.maxHealth = this.plateHealth;
            plate.healthData.health *= ratio;
        }
    }

    public get totalPlateCount(): number {
        return this.slots.length;
    }

    public get activePlateCount(): number {
        let count = 0;
        for (let i = 0; i < this.slots.length; i++) {
            const ent = this.slots[i].entity;
            if (ent && ent.isActive) count++;
        }
        return count;
    }

    /** Remaining ticks until the soonest broken plate rebuilds (0 if none are broken). */
    public getNextRebuildRemainingTicks(nowTick: number): number {
        let minRem = Infinity;
        for (let i = 0; i < this.slots.length; i++) {
            const slot = this.slots[i];
            if (slot.entity && slot.entity.isActive) continue;
            if (slot.rebuildAtTick !== null) {
                const rem = Math.max(0, slot.rebuildAtTick - nowTick);
                if (rem < minRem) minRem = rem;
            }
        }
        return Number.isFinite(minRem) ? minRem : 0;
    }

    public hasRecentlyStruck(projectile: LivingEntity, nowTick: number): boolean {
        const prevTick = this.struckProjectiles.get(projectile);
        if (prevTick === undefined) return false;
        if (projectile.isDrone()) return prevTick === nowTick;
        return nowTick - prevTick < PhysicalShieldSet.BREACH_DEDUP_TICKS;
    }

    private pickBestPlateByAngle(
        candidates: readonly PhysicalShieldPlate[],
        targetX: number,
        targetY: number
    ): PhysicalShieldPlate {
        if (candidates.length === 1) return candidates[0];
        const ox = this.ownerTank.positionData.values.x;
        const oy = this.ownerTank.positionData.values.y;
        const oAngle = this.ownerTank.positionData.values.angle;
        const incomingAngle = Math.atan2(targetY - oy, targetX - ox);
        let best = candidates[0];
        let bestDiff = Infinity;
        for (let i = 0; i < candidates.length; i++) {
            const p = candidates[i];
            const plateDir = oAngle + p.geometry.angleOffsetRad;
            const diff = Math.abs(shortestAngleDiffRad(plateDir, incomingAngle));
            if (diff < bestDiff - 1e-9 || (Math.abs(diff - bestDiff) <= 1e-9 && p.slotIndex < best.slotIndex)) {
                best = p;
                bestDiff = diff;
            }
        }
        return best;
    }

    /**
     * Resolve an incoming projectile against at most ONE colliding plate of this ring.
     * Prevents wide or seam-aligned shots from damaging two adjacent plates on the same pass.
     */
    public resolveProjectileImpact(projectile: LivingEntity, nowTick: number, start?: VectorAbstract): boolean {
        if (this.destroyed || !projectile.isProjectile()) return false;
        if (projectile.hash === 0 || projectile.deletionAnimation || projectile.healthData.values.health <= 0.0001) {
            return false;
        }
        if (projectile.relationsData.values.team === this.ownerTank.relationsData.values.team) return false;
        if (doesProjectileBypassShield(projectile)) return false;
        if (this.hasRecentlyStruck(projectile, nowTick)) return false;

        const colliding: PhysicalShieldPlate[] = [];
        for (let i = 0; i < this.slots.length; i++) {
            const plate = this.slots[i].entity;
            if (!plate || !plate.isActive) continue;
            if (!plate.shouldCollideWith(projectile)) continue;
            if (plate.intercepts(projectile, start)) {
                colliding.push(plate);
            }
        }
        if (colliding.length === 0) return false;

        const ox = this.ownerTank.positionData.values.x;
        const oy = this.ownerTank.positionData.values.y;
        const px = projectile.positionData.values.x;
        const py = projectile.positionData.values.y;
        const prevX = start?.x ?? px - projectile.velocity.x;
        const prevY = start?.y ?? py - projectile.velocity.y;
        const usePrev = Math.hypot(prevX - ox, prevY - oy) > 1e-4;
        const best = this.pickBestPlateByAngle(colliding, usePrev ? prevX : px, usePrev ? prevY : py);

        this.struckProjectiles.set(projectile, nowTick);
        return best.absorbProjectile(projectile, nowTick);
    }

    public override tryInterceptBeforeHull(projectile: LivingEntity, nowTick: number, start?: VectorAbstract): boolean {
        return this.resolveProjectileImpact(projectile, nowTick, start);
    }

    public override absorbBlast(
        blast: LivingEntity,
        threat: number,
        nowTick: number,
        origin?: { x: number; y: number }
    ): number {
        if (this.destroyed || threat <= 0 || doesProjectileBypassShield(blast)) return 1;
        const { x, y } = origin ?? blast.positionData.values;
        const covering: PhysicalShieldPlate[] = [];
        for (let i = 0; i < this.slots.length; i++) {
            const plate = this.slots[i].entity;
            if (plate && plate.isActive && plate.covers(x, y)) {
                covering.push(plate);
            }
        }
        if (covering.length === 0) return 1;
        const best = this.pickBestPlateByAngle(covering, x, y);
        return best.absorbBlast(blast, threat, nowTick);
    }

    public override solidAgainst(body: LivingEntity, point?: VectorAbstract): ShieldEntity | undefined {
        const { x, y } = point ?? body.positionData.values;
        const radius = body.physicsData.values.size;
        const touching: PhysicalShieldPlate[] = [];
        for (let i = 0; i < this.slots.length; i++) {
            const plate = this.slots[i].entity;
            if (plate && plate.solid && plate.isActive && plate.shouldCollideWith(body) && plate.contact(x, y, radius)) {
                touching.push(plate);
            }
        }
        if (touching.length === 0) return undefined;
        return this.pickBestPlateByAngle(touching, x, y);
    }

    public override getActiveShields(): readonly ShieldEntity[] {
        const list: ShieldEntity[] = [];
        for (let i = 0; i < this.slots.length; i++) {
            const ent = this.slots[i].entity;
            if (ent && ent.isActive) list.push(ent);
        }
        return list;
    }

    private spawnPlate(slot: PhysicalShieldSlotState): PhysicalShieldPlate {
        const plate = new PhysicalShieldPlate({
            ownerTank: this.ownerTank,
            slotIndex: slot.index,
            angleOffsetRad: slot.angleOffsetRad,
            maxHealth: this.plateHealth,
            set: this,
            radialOffset: this.radialOffset,
            radialOffsetRatio: this.radialOffsetRatio,
            length: this.plateLength,
            lengthRatio: this.plateLengthRatio,
            thickness: this.plateThickness,
            thicknessRatio: this.plateThicknessRatio,
            arc: this.arc,
            solid: this.solid,
            blockOverflowOnBreak: this.blockOverflowOnBreak,
            onAbsorb: this.onAbsorb,
            onBreak: (_brokenPlate, tick) => {
                if (this.destroyed) return;
                if (slot.entity === _brokenPlate) {
                    slot.entity = null;
                    slot.brokenAtTick = tick;
                    slot.rebuildAtTick = tick + this.rebuildTicks;
                    this.onPlateBreak?.(_brokenPlate, tick);
                    this.onStateChanged?.(tick);
                }
            },
        });
        slot.entity = plate;
        slot.brokenAtTick = null;
        slot.rebuildAtTick = null;
        return plate;
    }

    /** Immediately rebuild the oldest broken plate, or restore the lowest-HP intact plate to full (Condor T6). */
    public repairOnePlate(nowTick: number): boolean {
        if (this.destroyed) return false;
        let oldestBroken: PhysicalShieldSlotState | null = null;
        for (let i = 0; i < this.slots.length; i++) {
            const slot = this.slots[i];
            if (!slot.entity || !slot.entity.isActive) {
                if (!oldestBroken || (slot.brokenAtTick ?? Infinity) < (oldestBroken.brokenAtTick ?? Infinity)) {
                    oldestBroken = slot;
                }
            }
        }
        if (oldestBroken) {
            if (oldestBroken.entity) {
                oldestBroken.entity.removeImmediately();
                oldestBroken.entity = null;
            }
            this.spawnPlate(oldestBroken);
            this.onStateChanged?.(nowTick);
            return true;
        }
        let lowestPlate: PhysicalShieldPlate | null = null;
        let lowestHp = this.plateHealth;
        for (let i = 0; i < this.slots.length; i++) {
            const ent = this.slots[i].entity;
            if (ent && ent.isActive && ent.healthData.values.health < lowestHp - 1e-4) {
                lowestHp = ent.healthData.values.health;
                lowestPlate = ent;
            }
        }
        if (lowestPlate) {
            lowestPlate.restoreFullHealth();
            this.onStateChanged?.(nowTick);
            return true;
        }
        return false;
    }

    /**
     * Advance rebuild timers each server tick.
     * While EMP is active, intact plates stay up, and any destroyed plate whose 10s rebuild deadline
     * has arrived is deferred until the first tick after EMP ends.
     */
    public override tick(nowTick: number, empActive: boolean): void {
        if (this.destroyed) return;

        let changed = false;
        for (let i = 0; i < this.slots.length; i++) {
            const slot = this.slots[i];
            if (slot.entity && slot.entity.isActive) continue;

            // Safety cleanup if entity vanished unexpectedly
            if (slot.entity && !slot.entity.isActive) {
                slot.entity = null;
                if (slot.rebuildAtTick === null) {
                    slot.brokenAtTick = nowTick;
                    slot.rebuildAtTick = nowTick + this.rebuildTicks;
                    changed = true;
                }
            }

            if (!empActive && slot.rebuildAtTick !== null && nowTick >= slot.rebuildAtTick) {
                this.spawnPlate(slot);
                changed = true;
            }
        }

        if (changed) {
            this.onStateChanged?.(nowTick);
        }
    }

    /** Immediately rebuild every broken plate and restore all intact plates to full HP (Atom detonation). */
    public rebuildAllImmediately(nowTick: number): boolean {
        if (this.destroyed) return false;
        let rebuiltOrHealed = false;
        for (let i = 0; i < this.slots.length; i++) {
            const slot = this.slots[i];
            if (!slot.entity || !slot.entity.isActive) {
                if (slot.entity) {
                    slot.entity.removeImmediately();
                    slot.entity = null;
                }
                this.spawnPlate(slot);
                rebuiltOrHealed = true;
            } else if (slot.entity.healthData.values.health < this.plateHealth) {
                slot.entity.restoreFullHealth();
                rebuiltOrHealed = true;
            }
        }
        if (rebuiltOrHealed) {
            this.onStateChanged?.(nowTick);
        }
        return rebuiltOrHealed;
    }

    protected override onControllerDestroyed(): void {
        for (let i = 0; i < this.slots.length; i++) {
            this.slots[i].entity = null;
            this.slots[i].brokenAtTick = null;
            this.slots[i].rebuildAtTick = null;
        }
    }
}
