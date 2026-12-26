import { Color } from "../../Const/Enums";
import type TankBody from "../../Entity/Tank/TankBody";
import { ShieldEntity, ShieldGroupController, type ShieldAbsorbEvent } from "./ShieldBase";

/**
 * Default physical shield plate geometry hugging Shell's hull outer edge.
 * At Lv45 Shell (hull radius ~89.1):
 * - radialOffset = 13 -> plate center radius ~102.1 (clear armor gap outside hull edge)
 * - length = 114, thickness = 18 -> twin angled frontal plates at ±35° cover ±62° cleanly
 *   while leaving a crisp visual V-seam right at the 0° nose barrel (inner gap ~12 units,
 *   narrower than every weapon projectile diameter).
 */
export const DEFAULT_PLATE_RADIAL_OFFSET = 17;
export const DEFAULT_PLATE_LENGTH_RATIO = 1.32;
export const DEFAULT_PLATE_THICKNESS = 18;

export interface PhysicalShieldPlateConfig {
    readonly ownerTank: TankBody;
    readonly slotIndex: number;
    readonly angleOffsetRad: number;
    readonly maxHealth: number;
    readonly radialOffset?: number;
    readonly length?: number;
    readonly thickness?: number;
    readonly color?: Color;
    readonly onAbsorb?: (event: ShieldAbsorbEvent) => void;
    readonly onBreak?: (plate: PhysicalShieldPlate, tick: number) => void;
}

/**
 * Single physical shield plate entity (`物理护盾板`, used by Shell #16).
 */
export class PhysicalShieldPlate extends ShieldEntity {
    public readonly slotIndex: number;

    public constructor(config: PhysicalShieldPlateConfig) {
        const thickness = config.thickness ?? DEFAULT_PLATE_THICKNESS;
        const radialOffset = config.radialOffset ?? DEFAULT_PLATE_RADIAL_OFFSET;

        super({
            ownerTank: config.ownerTank,
            shieldKind: "physical",
            solid: true,
            geometry: {
                kind: "plate",
                angleOffsetRad: config.angleOffsetRad,
                radialOffset,
                length: config.length ?? 0,
                lengthRatio: DEFAULT_PLATE_LENGTH_RATIO,
                thickness,
            },
            maxHealth: config.maxHealth,
            color: config.color ?? config.ownerTank.styleData.values.color,
            borderWidth: 6.5,
            showHealthbar: true,
            onAbsorb: config.onAbsorb,
            onBreak: (shield, tick) => config.onBreak?.(shield as PhysicalShieldPlate, tick),
        });

        this.slotIndex = config.slotIndex;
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
    /** Angles (radians) for each independent plate (e.g. [+35 deg, -35 deg]). */
    readonly plateAngleOffsetsRad: readonly number[];
    readonly plateHealth: number;
    /** Ticks before a destroyed plate rebuilds (10s = 250 ticks for Shell). */
    readonly rebuildTicks: number;
    readonly radialOffset?: number;
    readonly plateLength?: number;
    readonly plateThickness?: number;
    readonly onAbsorb?: (event: ShieldAbsorbEvent) => void;
    readonly onStateChanged?: (nowTick: number) => void;
}

/**
 * Multi-plate Physical Shield controller (Shell passive #16):
 * - Spawns N independent plates at configured angles around the nose.
 * - Each destroyed plate starts its own `rebuildTicks` (10s) timer.
 * - EMP rule (docs/plan/04-cores.md): intact plates remain up during EMP, while any destroyed plate
 *   whose rebuild deadline arrives during EMP is deferred until EMP ends.
 * - `rebuildAllImmediately()` (called by Atom detonation) immediately restores all broken and
 *   damaged plates to full `plateHealth`.
 */
export class PhysicalShieldSet extends ShieldGroupController {
    public plateHealth: number;
    public readonly rebuildTicks: number;
    public readonly slots: readonly PhysicalShieldSlotState[];

    private readonly radialOffset?: number;
    private readonly plateLength?: number;
    private readonly plateThickness?: number;
    private readonly onAbsorb?: (event: ShieldAbsorbEvent) => void;
    private readonly onStateChanged?: (nowTick: number) => void;

    public constructor(config: PhysicalShieldSetConfig) {
        super(config.ownerTank);

        this.plateHealth = Math.max(1, config.plateHealth);
        this.rebuildTicks = Math.max(1, Math.round(config.rebuildTicks));
        this.radialOffset = config.radialOffset;
        this.plateLength = config.plateLength;
        this.plateThickness = config.plateThickness;
        this.onAbsorb = config.onAbsorb;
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
            radialOffset: this.radialOffset,
            length: this.plateLength,
            thickness: this.plateThickness,
            onAbsorb: this.onAbsorb,
            onBreak: (_brokenPlate, tick) => {
                if (this.destroyed) return;
                if (slot.entity === _brokenPlate) {
                    slot.entity = null;
                    slot.brokenAtTick = tick;
                    slot.rebuildAtTick = tick + this.rebuildTicks;
                    this.onStateChanged?.(tick);
                }
            },
        });
        slot.entity = plate;
        slot.brokenAtTick = null;
        slot.rebuildAtTick = null;
        return plate;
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
