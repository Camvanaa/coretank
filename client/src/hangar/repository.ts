import {
    LOADOUT_SCHEMA_VERSION,
    migrateLoadout,
    type Loadout,
    type LoadoutWeapon,
    type ValidationError,
} from "../../../shared/src";
import { getClientMountPrefix } from "../mountBase";
import { cloneEtchedBarrel } from "../program/helpers";

export const LOADOUT_STORAGE_KEY = "coretank:loadouts:v1";
export const MAX_SAVED_LOADOUTS = 50;

export interface StorageLike {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

/**
 * Repository of the sandbox loadouts kept in this browser; owned loadouts come from the account (`store.ts`).
 */
export interface LoadoutRepository {
    list(): Promise<Loadout[]>;
    get(id: string): Promise<Loadout | null>;
    put(loadout: Loadout): Promise<void>;
    remove(id: string): Promise<void>;
    getSelected(): Promise<string | null>;
    setSelected(id: string): Promise<void>;
}

export class LoadoutLimitError extends Error {
    public readonly code = "LOADOUT_LIMIT_REACHED" as const;
    public readonly max: number;

    public constructor(max: number = MAX_SAVED_LOADOUTS) {
        super(`Loadout storage limit reached (max ${max})`);
        this.name = "LoadoutLimitError";
        this.max = max;
    }
}

export interface StoredLoadoutRecord {
    readonly loadout: Loadout;
    readonly needsAdjustment: boolean;
    readonly errors: readonly ValidationError[];
}

export interface RepositoryLoadStatus {
    readonly missingOrCorrupt: boolean;
    readonly droppedEntries: number;
    readonly migratedEntries: number;
}

interface PersistedEnvelope {
    selectedId: string | null;
    loadouts: Loadout[];
}

interface ParsedEnvelope {
    selectedId: string | null;
    records: StoredLoadoutRecord[];
    status: RepositoryLoadStatus;
}

function cloneWeapons(weapons: readonly LoadoutWeapon[]): LoadoutWeapon[] {
    return weapons.map((w) => {
        const copy: LoadoutWeapon = { kind: w.kind, rarity: w.rarity };
        if (w.mount !== undefined) copy.mount = w.mount;
        if (w.aim !== undefined) copy.aim = w.aim;
        if (w.delay) copy.delay = w.delay;
        if (w.instanceId) copy.instanceId = w.instanceId;
        if (w.wear !== undefined) copy.wear = w.wear;
        if (w.etched !== undefined) copy.etched = cloneEtchedBarrel(w.etched);
        return copy;
    });
}

export function cloneLoadout(loadout: Loadout): Loadout {
    return {
        schema: LOADOUT_SCHEMA_VERSION,
        id: loadout.id,
        name: loadout.name,
        core: loadout.core,
        weapons: cloneWeapons(loadout.weapons),
        talents: [...loadout.talents],
        createdAt: loadout.createdAt,
        updatedAt: loadout.updatedAt,
    };
}

/** Generate an RFC-4122 UUID v4 using Web Crypto (with safe fallback). */
export function createLoadoutId(): string {
    const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
    if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
        return cryptoObj.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
        cryptoObj.getRandomValues(bytes);
    } else {
        for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function defaultStorage(): StorageLike | null {
    try {
        if (typeof window !== "undefined" && window.localStorage) {
            return window.localStorage;
        }
    } catch {
        // Private browsing or blocked storage
    }
    return null;
}

export interface LocalLoadoutRepositoryOptions {
    storage?: StorageLike | null;
    storageKey?: string;
    maxLoadouts?: number;
    now?: () => number;
}

/**
 * localStorage-backed implementation of LoadoutRepository.
 * Persists `{ selectedId, loadouts }` under `coretank:loadouts:v1` (max 50 loadouts),
 * migrates every entry through shared `migrateLoadout`, and never throws on corrupt storage.
 */
export class LocalLoadoutRepository implements LoadoutRepository {
    private readonly storage: StorageLike | null;
    public readonly storageKey: string;
    public readonly maxLoadouts: number;
    private readonly now: () => number;
    private memoryFallback: string | null = null;
    private lastStatus: RepositoryLoadStatus = {
        missingOrCorrupt: false,
        droppedEntries: 0,
        migratedEntries: 0,
    };

    public constructor(options: LocalLoadoutRepositoryOptions = {}) {
        this.storage = options.storage !== undefined ? options.storage : defaultStorage();
        this.storageKey = options.storageKey ?? (LOADOUT_STORAGE_KEY + getClientMountPrefix());
        this.maxLoadouts = options.maxLoadouts ?? MAX_SAVED_LOADOUTS;
        this.now = options.now ?? (() => Date.now());
    }

    public getLastLoadStatus(): RepositoryLoadStatus {
        return this.lastStatus;
    }

    public async list(): Promise<Loadout[]> {
        const parsed = this.readEnvelope();
        return parsed.records.map((r) => cloneLoadout(r.loadout));
    }

    public async listRecords(): Promise<StoredLoadoutRecord[]> {
        const parsed = this.readEnvelope();
        return parsed.records.map((r) => ({
            loadout: cloneLoadout(r.loadout),
            needsAdjustment: r.needsAdjustment,
            errors: r.errors,
        }));
    }

    public async get(id: string): Promise<Loadout | null> {
        const parsed = this.readEnvelope();
        const found = parsed.records.find((r) => r.loadout.id === id);
        return found ? cloneLoadout(found.loadout) : null;
    }

    public async put(loadout: Loadout): Promise<void> {
        const parsed = this.readEnvelope();
        const list = parsed.records.map((r) => cloneLoadout(r.loadout));
        const ts = this.now();
        const existingIdx = list.findIndex((item) => item.id === loadout.id);

        if (existingIdx >= 0) {
            const existing = list[existingIdx];
            const updated = cloneLoadout({
                ...loadout,
                schema: LOADOUT_SCHEMA_VERSION,
                createdAt: existing.createdAt,
                updatedAt: ts,
            });
            list[existingIdx] = updated;
        } else {
            if (list.length >= this.maxLoadouts) {
                throw new LoadoutLimitError(this.maxLoadouts);
            }
            const created = cloneLoadout({
                ...loadout,
                schema: LOADOUT_SCHEMA_VERSION,
                createdAt: Number.isFinite(loadout.createdAt) && loadout.createdAt > 0 ? loadout.createdAt : ts,
                updatedAt: ts,
            });
            list.push(created);
        }

        const selectedId =
            parsed.selectedId && list.some((item) => item.id === parsed.selectedId)
                ? parsed.selectedId
                : list[0]?.id ?? null;

        this.writeEnvelope({ selectedId, loadouts: list });
    }

    public async remove(id: string): Promise<void> {
        const parsed = this.readEnvelope();
        const list = parsed.records.map((r) => cloneLoadout(r.loadout));
        const idx = list.findIndex((item) => item.id === id);
        if (idx === -1) return;

        list.splice(idx, 1);
        let selectedId = parsed.selectedId;
        if (selectedId === id || (selectedId !== null && !list.some((item) => item.id === selectedId))) {
            selectedId = list.length > 0 ? list[Math.min(idx, list.length - 1)].id : null;
        }

        this.writeEnvelope({ selectedId, loadouts: list });
    }

    public async getSelected(): Promise<string | null> {
        const parsed = this.readEnvelope();
        return parsed.selectedId;
    }

    public async setSelected(id: string): Promise<void> {
        const parsed = this.readEnvelope();
        const list = parsed.records.map((r) => cloneLoadout(r.loadout));
        if (!list.some((item) => item.id === id)) return;
        this.writeEnvelope({ selectedId: id, loadouts: list });
    }

    private readRaw(): string | null {
        if (this.storage) {
            try {
                return this.storage.getItem(this.storageKey);
            } catch {
                return this.memoryFallback;
            }
        }
        return this.memoryFallback;
    }

    private writeEnvelope(envelope: PersistedEnvelope): void {
        const serialized = JSON.stringify(envelope);
        this.memoryFallback = serialized;
        if (this.storage) {
            try {
                this.storage.setItem(this.storageKey, serialized);
            } catch {
                // Keep memoryFallback updated if localStorage quota or security blocks writes
            }
        }
        this.lastStatus = {
            missingOrCorrupt: false,
            droppedEntries: 0,
            migratedEntries: 0,
        };
    }

    private readEnvelope(): ParsedEnvelope {
        const raw = this.readRaw();
        if (raw === null) {
            const status: RepositoryLoadStatus = { missingOrCorrupt: true, droppedEntries: 0, migratedEntries: 0 };
            this.lastStatus = status;
            return { selectedId: null, records: [], status };
        }

        let parsed: unknown;
        try {
            parsed = JSON.parse(raw);
        } catch {
            const status: RepositoryLoadStatus = { missingOrCorrupt: true, droppedEntries: 0, migratedEntries: 0 };
            this.lastStatus = status;
            return { selectedId: null, records: [], status };
        }

        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            const status: RepositoryLoadStatus = { missingOrCorrupt: true, droppedEntries: 0, migratedEntries: 0 };
            this.lastStatus = status;
            return { selectedId: null, records: [], status };
        }

        const obj = parsed as Record<string, unknown>;
        if (!Array.isArray(obj.loadouts)) {
            const status: RepositoryLoadStatus = { missingOrCorrupt: true, droppedEntries: 0, migratedEntries: 0 };
            this.lastStatus = status;
            return { selectedId: null, records: [], status };
        }

        const records: StoredLoadoutRecord[] = [];
        const seenIds = new Set<string>();
        let droppedEntries = 0;
        let migratedEntries = 0;

        for (const item of obj.loadouts) {
            if (records.length >= this.maxLoadouts) {
                droppedEntries++;
                continue;
            }
            const res = migrateLoadout(item);
            if (!res.ok) {
                droppedEntries++;
                continue;
            }
            if (seenIds.has(res.loadout.id)) {
                droppedEntries++;
                continue;
            }
            seenIds.add(res.loadout.id);
            if (res.migrated) migratedEntries++;
            records.push({
                loadout: res.loadout,
                needsAdjustment: res.needsAdjustment,
                errors: res.errors,
            });
        }

        const rawSelected = typeof obj.selectedId === "string" ? obj.selectedId : null;
        const selectedId =
            rawSelected !== null && seenIds.has(rawSelected) ? rawSelected : records[0]?.loadout.id ?? null;

        const status: RepositoryLoadStatus = {
            missingOrCorrupt: false,
            droppedEntries,
            migratedEntries,
        };
        this.lastStatus = status;

        // Self-heal persisted JSON if any entry was migrated or corrupt items were cleaned
        if (migratedEntries > 0 || droppedEntries > 0) {
            this.writeEnvelope({
                selectedId,
                loadouts: records.map((r) => r.loadout),
            });
        }

        return { selectedId, records, status };
    }
}
