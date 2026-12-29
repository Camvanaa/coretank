import {
    DamageMeterRowKind,
    WEAPON_BY_ID,
    normalizeUnsignedAngleDeg,
    type CompactLoadout,
    type DamageMeterRow,
    type DamageMeterRowKindValue,
    type DamageMeterSnapshot,
} from "../../../../shared/src";
import type { Reaction } from "../../../../shared/src/catalog/affinities";
import { tps as SERVER_TPS } from "../../config";
import type { DamageReactionSplit } from "../elementCombat";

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
    readonly isReaction?: boolean;
    readonly reactionKind?: Reaction | null;
    readonly reactionSplits?: readonly DamageReactionSplit[];
    readonly weaponIndex: number;
    readonly meterShotId: number;
    readonly skillSlot: "active" | "passive" | null;
}

export interface DamageMeterSnapshotOptions {
    /** Tick to measure elapsed time against (defaults to `nowTick`, or `lastHitTick` when frozen). */
    readonly elapsedTick?: number;
    /** Bound dummy rarity (0..7) in Expedition, or -1 in Sandbox / unbound. */
    readonly targetRarity?: number;
    /** True when Expedition timer is frozen after 2s without hits. */
    readonly frozen?: boolean;
}

function makeEmptyRow(
    rowKind: DamageMeterRowKindValue,
    weaponIndex: number,
    refId: string,
    rarity: number,
    mountDeg: number,
    hasHitRate: boolean
): MutableMeterRow {
    return {
        rowKind,
        weaponIndex,
        refId,
        rarity,
        mountDeg,
        hasHitRate,
        damage: 0,
        shotsFired: 0,
        shotsHit: 0,
        hitShotIds: new Set(),
        hitShotQueue: [],
        firedShotIds: new Set(),
        firedShotQueue: [],
    };
}

/**
 * Per-player Damage Meter shared by Sandbox (`ct_meter`) and Fields training dummies:
 * - Tracks one row per weapon in the player's loadout (with mount angle), Active & Passive skill rows,
 *   plus lazy per-Reaction rows and an Other fallback row so total row damage always equals settled damage.
 * - Splits amplifying (Vaporize, Melt, Superconduct) and additive (Aggravate, Spread) reaction bonus
 *   proportionally onto the corresponding Reaction row, and attributes transformative reactions directly.
 * - Hit rate tracking is enabled in Sandbox (`trackHitRate = true`) and disabled in Expedition (`false`).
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
    private reactionRowById = new Map<Reaction, MutableMeterRow>();
    private otherRow: MutableMeterRow | null = null;

    public constructor(public readonly trackHitRate: boolean = true) {}

    private static computeLoadoutKey(loadout: CompactLoadout | null): string {
        if (!loadout) return "";
        const weapons = loadout.weapons
            .map((w) => `${w.kind}:${w.rarity}:${w.mount ?? -1}:${w.aim ?? -1}`)
            .join(",");
        const talents = loadout.talents?.length ? [...loadout.talents].sort().join(",") : "";
        return `${loadout.core}|${weapons}|${talents}`;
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
        this.reactionRowById.clear();
        this.otherRow = null;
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
        this.reactionRowById.clear();
        this.otherRow = null;
        this.loadoutKey = DamageMeter.computeLoadoutKey(loadout);
        if (!loadout) return;

        for (let i = 0; i < loadout.weapons.length; i++) {
            const w = loadout.weapons[i];
            const def = WEAPON_BY_ID[w.kind];
            const isBody = def?.mountType === "body";
            const mountDeg = w.mount !== undefined ? normalizeUnsignedAngleDeg(w.mount) : -1;
            const row = makeEmptyRow(
                DamageMeterRowKind.Weapon,
                i,
                w.kind,
                w.rarity,
                mountDeg,
                this.trackHitRate && !isBody
            );
            this.rows.push(row);
            this.weaponRowByIndex.set(i, row);
        }

        this.activeRow = makeEmptyRow(DamageMeterRowKind.Active, 255, loadout.core, 0, -1, false);
        this.passiveRow = makeEmptyRow(DamageMeterRowKind.Passive, 255, loadout.core, 0, -1, false);
        this.rows.push(this.activeRow, this.passiveRow);
    }

    private getOrCreateReactionRow(reaction: Reaction): MutableMeterRow {
        let row = this.reactionRowById.get(reaction);
        if (!row) {
            row = makeEmptyRow(DamageMeterRowKind.Reaction, 255, reaction, 0, -1, false);
            this.reactionRowById.set(reaction, row);
            this.rows.push(row);
        }
        return row;
    }

    private getOrCreateOtherRow(): MutableMeterRow {
        if (!this.otherRow) {
            this.otherRow = makeEmptyRow(DamageMeterRowKind.Other, 255, "", 0, -1, false);
            this.rows.push(this.otherRow);
        }
        return this.otherRow;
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
        if (!this.active || !this.trackHitRate || weaponIndex < 0 || shotId <= 0) return;
        const row = this.weaponRowByIndex.get(weaponIndex);
        if (!row || !row.hasHitRate) return;
        if (this.trackId(row.firedShotIds, row.firedShotQueue, shotId)) {
            row.shotsFired += 1;
            this.dirty = true;
        }
    }

    /** Record post-settlement damage dealt to a valid target, preserving exact total conservation across all rows. */
    public recordDamage(input: DamageMeterDamageInput): void {
        if (!this.active || input.amount <= 0 || !Number.isFinite(input.amount)) return;

        // 1. Independent transformative reaction -> credit 100% to that reaction row (or Other if unknown).
        if (input.isReaction) {
            if (input.reactionKind) {
                this.getOrCreateReactionRow(input.reactionKind).damage += input.amount;
            } else {
                this.getOrCreateOtherRow().damage += input.amount;
            }
            this.dirty = true;
            return;
        }

        // 2. Direct / skill / DoT / other hit -> split any amplifying/additive reaction shares proportionally.
        let reactionTotal = 0;
        const splits = input.reactionSplits;
        if (splits && splits.length > 0) {
            for (let i = 0; i < splits.length; i++) {
                const s = splits[i];
                if (s.share <= 0 || !Number.isFinite(s.share)) continue;
                const clamped = s.share > 1 ? 1 : s.share;
                const remaining = input.amount - reactionTotal;
                const part = Math.min(remaining, input.amount * clamped);
                if (part > 0) {
                    this.getOrCreateReactionRow(s.reaction).damage += part;
                    reactionTotal += part;
                }
            }
        }

        const primaryAmount = input.amount - reactionTotal;
        let primaryRow: MutableMeterRow | null = null;
        if (input.isSkill) {
            primaryRow = input.skillSlot === "passive" ? this.passiveRow : this.activeRow;
        } else if (input.weaponIndex >= 0) {
            primaryRow = this.weaponRowByIndex.get(input.weaponIndex) ?? null;
        }
        if (!primaryRow) {
            primaryRow = this.getOrCreateOtherRow();
        }

        if (primaryAmount > 0) {
            primaryRow.damage += primaryAmount;
        }

        // Credit at most 1 hit per emitted projectile/drone/minion (Sandbox only; never on DoT/poison or body/skill/other rows).
        if (this.trackHitRate && primaryRow.hasHitRate && !input.isPoison && input.meterShotId > 0) {
            if (!primaryRow.firedShotIds.has(input.meterShotId)) {
                this.trackId(primaryRow.firedShotIds, primaryRow.firedShotQueue, input.meterShotId);
                primaryRow.shotsFired += 1;
            }
            if (this.trackId(primaryRow.hitShotIds, primaryRow.hitShotQueue, input.meterShotId)) {
                primaryRow.shotsHit += 1;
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

    public buildSnapshot(nowTick: number, opts?: DamageMeterSnapshotOptions): DamageMeterSnapshot {
        if (!this.active) {
            return {
                active: false,
                elapsedMs: 0,
                rows: [],
                targetRarity: -1,
                frozen: false,
                showHitRate: this.trackHitRate,
            };
        }
        const endTick = opts?.elapsedTick ?? nowTick;
        const elapsedMs = Math.max(0, Math.round(((endTick - this.startTick) / SERVER_TPS) * 1000));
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
            targetRarity: opts?.targetRarity ?? -1,
            frozen: Boolean(opts?.frozen),
            showHitRate: this.trackHitRate,
        };
    }
}
