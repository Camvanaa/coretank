import {
    DYNAMIC_BUILD_ID_START,
    buildAppearanceKey,
    canonicalizeBuildWeapons,
    type BuildInfoRecord,
    type CoreId,
    type LoadoutWeapon,
} from "../../../shared/src";
import Writer from "../Coder/Writer";
import { ClientBound } from "../Const/Enums";
import type GameServer from "../Game";
import { Entity } from "../Native/Entity";

export const DEFAULT_BUILD_ID_RANGE = 4096;
export const DEFAULT_MAX_RETAINED_BUILDS = 256;
/** Grace period (ticks) before an unused dynamic build ID is swept under normal load (5s at 25 TPS). */
export const DEFAULT_UNUSED_GRACE_TICKS = 125;

export interface BuildRegistryOptions {
    baseId?: number;
    idRange?: number;
    maxRetained?: number;
    graceTicks?: number;
}

interface BuildEntry {
    readonly key: string;
    readonly record: BuildInfoRecord;
    lastUsedTick: number;
}

export interface RegisterBuildResult {
    readonly record: BuildInfoRecord;
    readonly isNew: boolean;
}

/**
 * Per-room registry assigning dynamic build IDs (>= DYNAMIC_BUILD_ID_START)
 * deduplicated strictly by (core, canonical weapons), ignoring loadout name and stats.
 *
 * Uses a monotonic ring cursor over [baseId, baseId + idRange - 1] and sweeps inactive
 * entries once they are no longer referenced by any live tank, client camera, or scoreboard slot.
 */
export class BuildRegistry {
    public readonly baseId: number;
    public readonly idRange: number;
    public readonly maxRetained: number;
    public readonly graceTicks: number;

    private readonly byKey = new Map<string, BuildEntry>();
    private readonly byId = new Map<number, BuildEntry>();
    private nextOffset = 0;

    public constructor(options: BuildRegistryOptions = {}) {
        this.baseId = options.baseId ?? DYNAMIC_BUILD_ID_START;
        this.idRange = options.idRange ?? DEFAULT_BUILD_ID_RANGE;
        this.maxRetained = options.maxRetained ?? DEFAULT_MAX_RETAINED_BUILDS;
        this.graceTicks = options.graceTicks ?? DEFAULT_UNUSED_GRACE_TICKS;
    }

    public get size(): number {
        return this.byId.size;
    }

    public get(buildId: number): BuildInfoRecord | undefined {
        return this.byId.get(buildId)?.record;
    }

    public values(): BuildInfoRecord[] {
        const out: BuildInfoRecord[] = [];
        for (const entry of this.byId.values()) out.push(entry.record);
        return out;
    }

    public clear(): void {
        this.byKey.clear();
        this.byId.clear();
        this.nextOffset = 0;
    }

    /**
     * Sweep entries not in `activeIds`. Entries older than `graceTicks` are evicted;
     * if total retained count still exceeds `targetCap`, oldest inactive entries are evicted immediately.
     */
    public sweepUnused(
        activeIds: ReadonlySet<number>,
        currentTick: number,
        targetCap: number = this.maxRetained
    ): number {
        let evicted = 0;

        // First refresh lastUsedTick for all currently active builds
        for (const id of activeIds) {
            const active = this.byId.get(id);
            if (active) active.lastUsedTick = currentTick;
        }

        // Evict inactive entries whose grace period has elapsed
        const inactive: BuildEntry[] = [];
        for (const entry of this.byId.values()) {
            if (activeIds.has(entry.record.buildId)) continue;
            if (currentTick - entry.lastUsedTick >= this.graceTicks) {
                this.byId.delete(entry.record.buildId);
                this.byKey.delete(entry.key);
                evicted++;
            } else {
                inactive.push(entry);
            }
        }

        // If still over cap, evict oldest inactive entries first (never evict activeIds)
        if (this.byId.size > targetCap && inactive.length > 0) {
            inactive.sort((a, b) => a.lastUsedTick - b.lastUsedTick);
            for (const entry of inactive) {
                if (this.byId.size <= targetCap) break;
                this.byId.delete(entry.record.buildId);
                this.byKey.delete(entry.key);
                evicted++;
            }
        }

        return evicted;
    }

    /**
     * Return existing dynamic build ID for `(core, weapons)`, or allocate a new one.
     */
    public register(
        core: CoreId,
        weapons: readonly LoadoutWeapon[],
        activeIds: ReadonlySet<number>,
        currentTick: number
    ): RegisterBuildResult {
        const key = buildAppearanceKey(core, weapons);
        const existing = this.byKey.get(key);
        if (existing) {
            existing.lastUsedTick = currentTick;
            return { record: existing.record, isNew: false };
        }

        if (this.byId.size >= this.maxRetained) {
            this.sweepUnused(activeIds, currentTick, Math.max(0, this.maxRetained - 1));
        }

        const buildId = this.allocateId(activeIds, currentTick);
        const record: BuildInfoRecord = {
            buildId,
            core,
            weapons: canonicalizeBuildWeapons(weapons),
        };
        const entry: BuildEntry = { key, record, lastUsedTick: currentTick };
        this.byKey.set(key, entry);
        this.byId.set(buildId, entry);
        return { record, isNew: true };
    }

    private allocateId(activeIds: ReadonlySet<number>, currentTick: number): number {
        const free = this.scanNextFreeId();
        if (free !== -1) return free;

        // Ring is completely full: aggressively sweep all inactive builds and retry
        this.sweepUnused(activeIds, currentTick, 0);
        const retry = this.scanNextFreeId();
        if (retry !== -1) return retry;

        throw new Error(`BuildRegistry exhausted all ${this.idRange} dynamic build IDs`);
    }

    private scanNextFreeId(): number {
        for (let step = 0; step < this.idRange; step++) {
            const offset = (this.nextOffset + step) % this.idRange;
            const candidate = this.baseId + offset;
            if (!this.byId.has(candidate)) {
                this.nextOffset = (offset + 1) % this.idRange;
                return candidate;
            }
        }
        return -1;
    }
}

/** Collect every dynamic build ID currently referenced in the room (alive tanks, cameras, scoreboard). */
export function collectActiveBuildIds(game: GameServer): Set<number> {
    const active = new Set<number>();
    const minId = game.buildRegistry.baseId;

    for (const tank of game.arena.getAlivePlayers()) {
        if (tank.currentTank >= minId) active.add(tank.currentTank);
    }

    for (const client of game.clients) {
        const cam = client.camera;
        if (!Entity.exists(cam)) continue;
        const camTank = cam.cameraData.values.tank;
        if (camTank >= minId) active.add(camTank);
    }

    const arenaData = game.arena.arenaData.values;
    const sbCount = Math.min(arenaData.scoreboardAmount, 10);
    for (let i = 0; i < sbCount; i++) {
        const sbTank = arenaData.scoreboardTanks.values[i];
        if (sbTank >= minId) active.add(sbTank);
    }

    return active;
}

/**
 * Encode a S->C BuildInfo (0x0E) packet carrying a catalog-referenced build record.
 * Format:
 *   u8       0x0E
 *   vi       buildId
 *   stringNT core
 *   vu       weaponCount
 *   repeat weaponCount:
 *     stringNT kind
 *     u8       rarity
 *     u8       flags  (bit 0 = hasMount, bit 1 = hasAim, bits 2..7 = etchCode)
 *     [vi mount if bit 0]
 *     [vi aim   if bit 1]
 */
export function encodeBuildInfoPacket(record: BuildInfoRecord): Uint8Array {
    const w = new Writer();
    w.u8(ClientBound.BuildInfo);
    w.vi(record.buildId);
    w.stringNT(record.core);
    w.vu(record.weapons.length);
    for (const weapon of record.weapons) {
        w.stringNT(weapon.kind);
        w.u8(weapon.rarity);
        const flags = (weapon.mount !== undefined ? 1 : 0) | (weapon.aim !== undefined ? 2 : 0);
        w.u8(flags | ((weapon.etchCode ?? 0) << 2));
        if (weapon.mount !== undefined) w.vi(weapon.mount);
        if (weapon.aim !== undefined) w.vi(weapon.aim);
    }
    return w.write();
}
