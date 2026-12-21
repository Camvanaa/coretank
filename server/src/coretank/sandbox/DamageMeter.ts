import {
    DamageMeterRowKind,
    WEAPON_BY_ID,
    normalizeUnsignedAngleDeg,
    type CompactLoadout,
    type DamageMeterRow,
    type DamageMeterRowKindValue,
    type DamageMeterSnapshot,
} from "../../../../shared/src";
import { tps as SERVER_TPS } from "../../config";

const MAX_TRACKED_SHOT_IDS_PER_ROW = 2048;

interface MutableMeterRow {
    readonly rowKind: DamageMeterRowKindValue;
    readonly weaponIndex: number;
    readonly refId: string;
    readonly rarity: number;
    readonly mountDeg: number;
    readonly hasHitRate: boolean;
    damage: number;
    shotsFired: number;
    shotsHit: number;
    /** FIFO ring/set of shot IDs already credited as a hit on this row (dedups penetrating bullets & multi-hit drones). */
    readonly hitShotIds: Set<number>;
    readonly hitShotQueue: number[];
    /** Fired shot IDs emitted AFTER this meter started/reset, so pre-meter in-flight bullets never push hitRate > 100%. */
    readonly firedShotIds: Set<number>;
    readonly firedShotQueue: number[];
}

export interface DamageMeterDamageInput {
    readonly amount: number;
    readonly isWeapon: boolean;
    readonly isSkill: boolean;
    readonly isPoison: boolean;
    readonly weaponIndex: number;
    readonly meterShotId: number;
    readonly skillSlot: "active" | "passive" | null;
}

/**
 * Per-player Sandbox Damage Meter (docs/plan/05-modes.md "伤害统计"):
 * - Activated by `ct_meter on` (resets counters & timer to 0), stopped by `ct_meter off`
 * - Tracks one row per weapon in the player's loadout (with mount angle), plus Active & Passive skill rows
 * - Records post-settlement damage against enemy units (tanks, dummies, deployables, drones/minions; excludes shapes)
 * - Attributes Venom poison to the weapon that applied it, and drone/minion/auto-turret damage to its weapon
 * - Tracks hit rate = (emitted projectiles/drones/minions that hit >= 1 enemy unit) / (emitted count);
 *   body modules (spikes), skills, and DoT do not compute hit rate (`hasHitRate: false`, displayed as "—")
 */
export class DamageMeter {
    public active = false;
    public startTick = 0;
    public dirty = false;
    private loadoutKey = "";
    private rows: MutableMeterRow[] = [];
    private weaponRowByIndex = new Map<number, MutableMeterRow>();
    private activeRow: MutableMeterRow | null = null;
    private passiveRow: MutableMeterRow | null = null;

    private static computeLoadoutKey(loadout: CompactLoadout | null): string {
        if (!loadout) return "";
        return `${loadout.core}|${loadout.weapons
            .map((w) => `${w.kind}:${w.rarity}:${w.mount ?? -1}:${w.aim ?? -1}`)
            .join(",")}`;
    }

    /** Turn the meter ON and reset all counters & elapsed timer to 0 for `loadout`. */
    public start(loadout: CompactLoadout | null, nowTick: number): void {
        this.active = true;
        this.startTick = nowTick;
        this.rebuildRows(loadout);
        this.dirty = true;
    }

    /** Turn the meter OFF and clear tracked state. */
    public stop(): void {
        if (!this.active) return;
        this.active = false;
        this.rows = [];
        this.weaponRowByIndex.clear();
        this.activeRow = null;
        this.passiveRow = null;
        this.loadoutKey = "";
        this.dirty = true;
    }

    /** Reset rows & timer cleanly when a player hot-swaps or respawns with a different loadout while active. */
    public syncLoadout(loadout: CompactLoadout | null, nowTick: number, forceReset = false): void {
        if (!this.active) return;
        const nextKey = DamageMeter.computeLoadoutKey(loadout);
        if (forceReset || nextKey !== this.loadoutKey) {
            this.startTick = nowTick;
            this.rebuildRows(loadout);
            this.dirty = true;
        }
    }

    private rebuildRows(loadout: CompactLoadout | null): void {
        this.rows = [];
        this.weaponRowByIndex.clear();
        this.activeRow = null;
        this.passiveRow = null;
        this.loadoutKey = DamageMeter.computeLoadoutKey(loadout);
        if (!loadout) return;

        for (let i = 0; i < loadout.weapons.length; i++) {
            const w = loadout.weapons[i];
            const def = WEAPON_BY_ID[w.kind];
            const isBody = def?.mountType === "body";
            const mountDeg = w.mount !== undefined ? normalizeUnsignedAngleDeg(w.mount) : -1;
            const row: MutableMeterRow = {
                rowKind: DamageMeterRowKind.Weapon,
                weaponIndex: i,
                refId: w.kind,
                rarity: w.rarity,
                mountDeg,
                hasHitRate: !isBody,
                damage: 0,
                shotsFired: 0,
                shotsHit: 0,
                hitShotIds: new Set(),
                hitShotQueue: [],
                firedShotIds: new Set(),
                firedShotQueue: [],
            };
            this.rows.push(row);
            this.weaponRowByIndex.set(i, row);
        }

        this.activeRow = {
            rowKind: DamageMeterRowKind.Active,
            weaponIndex: 255,
            refId: loadout.core,
            rarity: 0,
            mountDeg: -1,
            hasHitRate: false,
            damage: 0,
            shotsFired: 0,
            shotsHit: 0,
            hitShotIds: new Set(),
            hitShotQueue: [],
            firedShotIds: new Set(),
            firedShotQueue: [],
        };
        this.passiveRow = {
            rowKind: DamageMeterRowKind.Passive,
            weaponIndex: 255,
            refId: loadout.core,
            rarity: 0,
            mountDeg: -1,
            hasHitRate: false,
            damage: 0,
            shotsFired: 0,
            shotsHit: 0,
            hitShotIds: new Set(),
            hitShotQueue: [],
            firedShotIds: new Set(),
            firedShotQueue: [],
        };
        this.rows.push(this.activeRow, this.passiveRow);
    }

    private trackId(set: Set<number>, queue: number[], id: number): boolean {
        if (set.has(id)) return false;
        set.add(id);
        queue.push(id);
        if (queue.length > MAX_TRACKED_SHOT_IDS_PER_ROW) {
            const evicted = queue.shift()!;
            set.delete(evicted);
        }
        return true;
    }

    /** Record one emitted weapon projectile / drone / minion / auto-turret bullet for hit-rate denominator. */
    public recordProjectileFired(weaponIndex: number, shotId: number): void {
        if (!this.active || weaponIndex < 0 || shotId <= 0) return;
        const row = this.weaponRowByIndex.get(weaponIndex);
        if (!row || !row.hasHitRate) return;
        if (this.trackId(row.firedShotIds, row.firedShotQueue, shotId)) {
            row.shotsFired += 1;
            this.dirty = true;
        }
    }

    /** Record post-settlement damage dealt to a valid enemy unit (non-shape, opposing team). */
    public recordDamage(input: DamageMeterDamageInput): void {
        if (!this.active || input.amount <= 0 || !Number.isFinite(input.amount)) return;

        let targetRow: MutableMeterRow | null = null;
        if (input.isSkill) {
            targetRow = input.skillSlot === "passive" ? this.passiveRow : this.activeRow;
        } else if (input.weaponIndex >= 0) {
            targetRow = this.weaponRowByIndex.get(input.weaponIndex) ?? null;
        }
        if (!targetRow) return;

        targetRow.damage += input.amount;

        // Credit at most 1 hit per emitted projectile/drone/minion (never on DoT/poison or body/skill rows).
        // If a pre-meter in-flight projectile hits right after `ct_meter on`, also count it in firedShotIds so
        // shotsHit never exceeds shotsFired (keeping hit rate strictly in [0, 1]).
        if (targetRow.hasHitRate && !input.isPoison && input.meterShotId > 0) {
            if (!targetRow.firedShotIds.has(input.meterShotId)) {
                this.trackId(targetRow.firedShotIds, targetRow.firedShotQueue, input.meterShotId);
                targetRow.shotsFired += 1;
            }
            if (this.trackId(targetRow.hitShotIds, targetRow.hitShotQueue, input.meterShotId)) {
                targetRow.shotsHit += 1;
            }
        }

        this.dirty = true;
    }

    public getTotalDamage(): number {
        let total = 0;
        for (let i = 0; i < this.rows.length; i++) {
            total += this.rows[i].damage;
        }
        return total;
    }

    public getElapsedSec(nowTick: number): number {
        return Math.max(0, nowTick - this.startTick) / SERVER_TPS;
    }

    public buildSnapshot(nowTick: number): DamageMeterSnapshot {
        if (!this.active) {
            return { active: false, elapsedMs: 0, rows: [] };
        }
        const elapsedMs = Math.max(0, Math.round(((nowTick - this.startTick) / SERVER_TPS) * 1000));
        const rows: DamageMeterRow[] = this.rows.map((r) => ({
            rowKind: r.rowKind,
            weaponIndex: r.weaponIndex,
            refId: r.refId,
            rarity: r.rarity,
            mountDeg: r.mountDeg,
            damage: r.damage,
            shotsFired: r.shotsFired,
            shotsHit: r.shotsHit,
            hasHitRate: r.hasHitRate,
        }));
        return {
            active: true,
            elapsedMs,
            rows,
        };
    }
}
