import type { PlateParams, Rarity } from "../../../../shared/src";
import type { Color } from "../../Const/Enums";
import type TankBody from "../../Entity/Tank/TankBody";
import { EnergyArcShield } from "./ArcShield";
import { ShieldGroupController, type ShieldEntity } from "./ShieldBase";

/** One Shield Plate of a loadout. */
export interface PlateSpec {
    /** The same for the same barrel in the same place, before and after a change of the loadout. */
    readonly key: string;
    readonly rarity: Rarity;
    readonly angleRad: number;
    readonly halfArcRad: number;
    readonly health: number;
    readonly rules: PlateParams;
    readonly color: Color;
}

const TPS = 25;

/**
 * The Shield Plates among the weapons of a tank, beside whatever shield its core has. Each is an arc of its own, and none
 * covers what another covers already (`computePlateSectors`). They go down with the other weapons when those are stowed.
 */
export class PlateShields extends ShieldGroupController {
    private readonly plates: readonly { readonly key: string; readonly arc: EnergyArcShield }[];

    /**
     * With `remounted` the loadout of a living tank changes: what it had `before` stays as it is, and a plate that is new to
     * it has to unfold first.
     */
    public constructor(ownerTank: TankBody, specs: readonly PlateSpec[], remounted = false, before: PlateShields | null = null) {
        super(ownerTank);
        const now = ownerTank.game.tick;
        this.plates = specs.map(({ key, rarity, angleRad, halfArcRad, health, rules, color }) => {
            const rest = rules.restSec * TPS, old = before?.plates.find((p) => p.key === key)?.arc;
            const arc = new EnergyArcShield({
                ownerTank, plateRarity: rarity, angleOffsetRad: angleRad, radiusMultiplier: rules.radius, halfArcRad, maxHealth: health, color,
                regenDelayTicks: rules.delaySec * TPS, regenPerTick: health * rules.regen / TPS,
                brokenRecoverTicks: rest, brokenRecoverRatio: 1,
                initialHealth: old?.entity?.healthData.values.health,
                recoverAtTick: old ? old.recoverAtTick : remounted ? now + rest : null,
            });
            if (arc.entity && old?.entity) arc.entity.lastHitTick = old.entity.lastHitTick;
            return { key, arc };
        });
        before?.onOwnerDestroyed();
    }

    public override getActiveShields(): readonly ShieldEntity[] {
        return this.plates.flatMap(({ arc }) => arc.getActiveShields());
    }

    public override tick(nowTick: number, empActive: boolean): void {
        for (const { arc } of this.plates) {
            arc.tick(nowTick, empActive);
            arc.entity?.setLowered(!this.ownerTank.weaponsEnabled);
        }
    }

    public override syncPositions(): void {
        for (const { arc } of this.plates) arc.entity?.syncTransformToOwner();
    }

    public override onOwnerDestroyed(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        for (const { arc } of this.plates) {
            arc.entity?.setLowered(false);
            arc.onOwnerDestroyed();
        }
    }
}
