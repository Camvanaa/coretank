import { Color } from "../../Const/Enums";
import { lookFlags, type Rarity } from "../../../../shared/src";
import type TankBody from "../../Entity/Tank/TankBody";
import { ShieldEntity, ShieldGroupController, type ShieldAbsorbEvent } from "./ShieldBase";

export const DEFAULT_ARC_SHIELD_THICKNESS = 18;

export interface ArcShieldEntityConfig {
    readonly ownerTank: TankBody;
    readonly shieldKind: "energy" | "absorber";
    readonly angleOffsetRad?: number;
    readonly radiusMultiplier: number;
    readonly halfArcRad: number;
    readonly thickness?: number;
    readonly maxHealth: number;
    readonly initialHealth?: number;
    readonly infiniteHealth?: boolean;
    readonly solid?: boolean;
    readonly color?: Color;
    readonly onAbsorb?: (event: ShieldAbsorbEvent) => void;
    readonly onBreak?: (shield: ArcShieldEntity, tick: number) => void;
}

/**
 * Single frontal circular-arc shield entity shared by:
 * - Typhon Energy Shield: ±40°, 1.35x radius, 70 HP
 * - Ammit Absorber Shield: ±60°, 1.4x radius, infinite HP for 6s
 */
export class ArcShieldEntity extends ShieldEntity {
    public constructor(config: ArcShieldEntityConfig) {
        super({
            ownerTank: config.ownerTank,
            shieldKind: config.shieldKind,
            geometry: {
                kind: "arc",
                angleOffsetRad: config.angleOffsetRad ?? 0,
                radiusMultiplier: config.radiusMultiplier,
                halfArcRad: config.halfArcRad,
                thickness: config.thickness ?? DEFAULT_ARC_SHIELD_THICKNESS,
            },
            maxHealth: config.maxHealth,
            initialHealth: config.initialHealth,
            infiniteHealth: config.infiniteHealth,
            solid: config.solid,
            color: config.color ?? config.ownerTank.styleData.values.color,
            borderWidth: 5,
            showHealthbar: !config.infiniteHealth,
            onAbsorb: config.onAbsorb,
            onBreak: (shield, tick) => config.onBreak?.(shield as ArcShieldEntity, tick),
        });
    }

    /** Regenerate shield HP in-place while active. */
    public regenerate(amount: number): void {
        if (this.isBroken || this.infiniteHealth || amount <= 0) return;
        const maxHp = this.healthData.values.maxHealth;
        const cur = this.healthData.values.health;
        if (cur >= maxHp) return;
        this.healthData.health = Math.min(maxHp, cur + amount);
        this.syncVisualDamageState();
    }
}

export interface EnergyArcShieldConfig {
    /** Given for a Shield Plate, which is steel. */
    readonly plateRarity?: Rarity;
    readonly ownerTank: TankBody;
    readonly angleOffsetRad?: number;
    /** Arc radius / owner hull radius (1.35 for Typhon). */
    readonly radiusMultiplier: number;
    /** Half angular span in radians (40 deg for Typhon). */
    readonly halfArcRad: number;
    readonly thickness?: number;
    /** Max shield HP (70 for Typhon). */
    readonly maxHealth: number;
    /** Out-of-hit delay in ticks before passive regen starts (3s = 75 ticks for Typhon). */
    readonly regenDelayTicks: number;
    /** Shield HP regenerated per server tick (7 / 25 = 0.28 for Typhon). */
    readonly regenPerTick: number;
    /** Delay in ticks after shield breaks before recovering (6s = 150 ticks for Typhon). */
    readonly brokenRecoverTicks: number;
    /** Fraction of maxHealth restored when recovering from break (0.5 for Typhon). */
    readonly brokenRecoverRatio: number;
    readonly color?: Color;
    /** What is left of it at the start, all by default, or the tick until which it is still broken. */
    readonly initialHealth?: number;
    readonly recoverAtTick?: number | null;
    readonly onAbsorb?: (event: ShieldAbsorbEvent) => void;
    readonly onStateChanged?: (nowTick: number) => void;
}

/**
 * Energy Arc Shield controller designed for Typhon's passive (docs/plan/02-combat.md & 04-cores.md):
 * - Frontal arc following owner aim direction.
 * - Starts regenerating `regenPerTick` after `regenDelayTicks` without being hit.
 * - When broken, restores at `maxHealth * brokenRecoverRatio` after `brokenRecoverTicks`.
 * - During EMP: intact arc remains up but stops regenerating; broken recovery is deferred until EMP ends.
 */
export class EnergyArcShield extends ShieldGroupController {
    public config: EnergyArcShieldConfig;
    public entity: ArcShieldEntity | null = null;
    public recoverAtTick: number | null = null;

    public constructor(config: EnergyArcShieldConfig) {
        super(config.ownerTank);
        this.config = config;
        if (config.recoverAtTick) this.recoverAtTick = config.recoverAtTick;
        else this.spawnArc(config.initialHealth ?? config.maxHealth);
    }

    public scaleHealth(ratio: number) {
        const { maxHealth, regenPerTick } = this.config;
        this.config = { ...this.config, maxHealth: maxHealth * ratio, regenPerTick: regenPerTick * ratio };
        if (this.entity) {
            this.entity.healthData.maxHealth = this.config.maxHealth;
            this.entity.healthData.health *= ratio;
        }
    }

    /** Immediately restore `ratio` of `maxHealth` (rebuilding the arc if currently broken). */
    public restoreRatio(ratio: number, nowTick: number): void {
        if (this.destroyed || !Number.isFinite(ratio) || ratio <= 0) return;
        const amount = this.config.maxHealth * ratio;
        if (this.entity && this.entity.isActive) {
            this.entity.regenerate(amount);
            this.config.onStateChanged?.(nowTick);
            return;
        }
        this.spawnArc(Math.max(1, Math.min(this.config.maxHealth, amount)));
        this.config.onStateChanged?.(nowTick);
    }

    public get currentHealth(): number {
        return this.entity && this.entity.isActive ? this.entity.healthData.values.health : 0;
    }

    public get isFull(): boolean {
        return this.entity !== null && this.entity.isActive && this.entity.healthData.values.health >= this.config.maxHealth - 1e-6;
    }

    public get isBrokenState(): boolean {
        return !(this.entity && this.entity.isActive);
    }

    /** Remaining ticks until a broken shield recovers at 50% (0 when intact or ready once EMP ends). */
    public getRecoverRemainingTicks(nowTick: number): number {
        if (!this.isBrokenState || this.recoverAtTick === null) return 0;
        return Math.max(0, this.recoverAtTick - nowTick);
    }

    /** Remaining ticks until a damaged intact shield starts regenerating (0 when full, broken, or regenerating). */
    public getRegenDelayRemainingTicks(nowTick: number): number {
        if (!this.entity || !this.entity.isActive) return 0;
        if (this.entity.healthData.values.health >= this.config.maxHealth - 1e-6) return 0;
        if (this.entity.lastHitTick < 0) return 0;
        return Math.max(0, this.entity.lastHitTick + this.config.regenDelayTicks - nowTick);
    }

    public override getActiveShields(): readonly ShieldEntity[] {
        return this.entity && this.entity.isActive ? [this.entity] : [];
    }

    private spawnArc(initialHealth: number): void {
        this.entity = new ArcShieldEntity({
            ownerTank: this.ownerTank,
            shieldKind: "energy",
            angleOffsetRad: this.config.angleOffsetRad,
            radiusMultiplier: this.config.radiusMultiplier,
            halfArcRad: this.config.halfArcRad,
            thickness: this.config.thickness,
            maxHealth: this.config.maxHealth,
            initialHealth,
            infiniteHealth: false,
            solid: this.config.plateRarity !== undefined,
            color: this.config.color,
            onAbsorb: (ev) => {
                this.config.onAbsorb?.(ev);
                if (!ev.brokeShield) {
                    this.config.onStateChanged?.(ev.tick);
                }
            },
            onBreak: (_broken, tick) => {
                if (this.destroyed) return;
                this.entity = null;
                this.recoverAtTick = tick + Math.max(1, Math.round(this.config.brokenRecoverTicks));
                this.config.onStateChanged?.(tick);
            },
        });
        if (this.config.plateRarity !== undefined) {
            this.entity.combatScale = { plate: this.config.plateRarity };
            this.entity.styleData.flags |= lookFlags("shieldplate");
        }
        this.recoverAtTick = null;
    }

    public override tick(nowTick: number, empActive: boolean): void {
        if (this.destroyed || empActive) return;

        if (this.entity && this.entity.isActive) {
            if (
                this.entity.healthData.values.health < this.config.maxHealth &&
                (this.entity.lastHitTick < 0 || nowTick - this.entity.lastHitTick >= this.config.regenDelayTicks)
            ) {
                const beforeCeil = Math.ceil(this.entity.healthData.values.health);
                this.entity.regenerate(this.config.regenPerTick);
                const afterCeil = Math.ceil(this.entity.healthData.values.health);
                if (afterCeil !== beforeCeil) {
                    this.config.onStateChanged?.(nowTick);
                }
            }
            return;
        }

        if (this.recoverAtTick !== null && nowTick >= this.recoverAtTick) {
            const restoredHp = Math.max(1, this.config.maxHealth * this.config.brokenRecoverRatio);
            this.spawnArc(restoredHp);
            this.config.onStateChanged?.(nowTick);
        }
    }

    protected override onControllerDestroyed(): void {
        this.entity = null;
        this.recoverAtTick = null;
    }
}

export interface AbsorberArcShieldConfig {
    readonly ownerTank: TankBody;
    readonly angleOffsetRad?: number;
    /** Arc radius / owner hull radius (1.4 for Ammit). */
    readonly radiusMultiplier: number;
    /** Half angular span in radians (60 deg for Ammit). */
    readonly halfArcRad: number;
    readonly thickness?: number;
    readonly color?: Color;
    /** Invoked on every absorbed enemy projectile with exact `bodyDamage = 5` equivalent damage. */
    readonly onAbsorb?: (event: ShieldAbsorbEvent) => void;
}

/**
 * Infinite-HP Absorber Arc Shield controller designed for Ammit's active (docs/plan/02-combat.md & 04-cores.md):
 * - Frontal arc with infinite shield HP for the duration of the active skill.
 * - Accumulates `totalAbsorbed` and fires `onAbsorb` so Ammit can convert every 10 absorbed damage
 *   into +1 permanent Defense Point (up to +100).
 */
export class AbsorberArcShield extends ShieldGroupController {
    public entity: ArcShieldEntity | null = null;
    public totalAbsorbed = 0;

    public constructor(config: AbsorberArcShieldConfig) {
        super(config.ownerTank);
        this.entity = new ArcShieldEntity({
            ownerTank: config.ownerTank,
            shieldKind: "absorber",
            angleOffsetRad: config.angleOffsetRad,
            radiusMultiplier: config.radiusMultiplier,
            halfArcRad: config.halfArcRad,
            thickness: config.thickness,
            maxHealth: 1000,
            infiniteHealth: true,
            color: config.color ?? Color.EmblemViolet,
            onAbsorb: (ev) => {
                this.totalAbsorbed += ev.absorbed;
                config.onAbsorb?.(ev);
            },
        });
    }

    public override getActiveShields(): readonly ShieldEntity[] {
        return this.entity && this.entity.isActive ? [this.entity] : [];
    }

    public override tick(_nowTick: number, _empActive: boolean): void {
        // Duration is managed by AbilityController active lifecycle; caller invokes deactivate().
    }

    /** End the absorber shield cleanly when the active skill finishes. */
    public deactivate(): void {
        this.onOwnerDestroyed();
    }

    protected override onControllerDestroyed(): void {
        this.entity = null;
    }
}
