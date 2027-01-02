import {
    CORE_BY_ID,
    CORES,
    LOADOUT_NAME_MAX_LENGTH,
    LOADOUT_NAME_MIN_LENGTH,
    LOADOUT_SCHEMA_VERSION,
    canonicalizeBuildWeapons,
    powerRating,
    templateToCompactLoadout,
    templateToLoadout,
    templateTalents,
    validateLoadout,
    validateOwned,
    type Account,
    type BuildInfoRecord,
    type CompactLoadout,
    type CoreDef,
    type CoreId,
    type Loadout,
    type LoadoutWeapon,
    type ValidationError,
    type WireLoadoutError,
} from "../../../shared/src";
import { getCatalogLocale, t } from "../i18n";
import { account, updateAccount } from "../account";
import { cloneEtchedBarrel } from "../program/helpers";
import {
    LocalLoadoutRepository,
    LoadoutLimitError,
    MAX_SAVED_LOADOUTS,
    cloneLoadout,
    createLoadoutId,
    type LoadoutRepository,
    type StoredLoadoutRecord,
} from "./repository";

export interface ImportLoadoutResult {
    readonly loadout: Loadout;
    readonly needsAdjustment: boolean;
    readonly errors: readonly ValidationError[];
}

export type SelectLoadoutResult =
    | { readonly ok: true; readonly loadout: Loadout }
    | { readonly ok: false; readonly error: ValidationError | WireLoadoutError };

export interface RecommendedTemplateItem {
    readonly templateId: string;
    readonly core: CoreDef;
    readonly loadout: CompactLoadout;
}

/** Build a valid default loadout for "+ 新建": Tick core + 1x Basic Cannon II (10/22 FP) and the talents of its template. */
export function createDefaultNewLoadout(name: string, now: number = Date.now()): Loadout {
    return {
        schema: LOADOUT_SCHEMA_VERSION,
        id: createLoadoutId(),
        name,
        core: "tick",
        weapons: [{ kind: "cannon", rarity: 2, mount: 0, aim: 0 }],
        talents: templateTalents("tick"),
        createdAt: now,
        updatedAt: now,
    };
}

/** Convert any CompactLoadout or Loadout into a synthetic BuildInfoRecord for TankSpriteCache / TankCanvas preview. */
export function loadoutToPreviewBuild(loadout: Pick<CompactLoadout, "core" | "weapons">, buildId = -100): BuildInfoRecord {
    return {
        buildId,
        core: loadout.core,
        weapons: canonicalizeBuildWeapons(loadout.weapons),
    };
}

/** Trim and enforce 1..24 characters; returns null if empty after trimming. */
export function normalizeLoadoutName(raw: string): string | null {
    const trimmed = raw.trim();
    if (trimmed.length < LOADOUT_NAME_MIN_LENGTH || trimmed.length > LOADOUT_NAME_MAX_LENGTH) {
        return null;
    }
    return trimmed;
}

function makeUniqueName(baseName: string, existingNames: ReadonlySet<string>): string {
    const cleanBase = baseName.trim().slice(0, LOADOUT_NAME_MAX_LENGTH) || t("hangar.defaultNewName");
    if (!existingNames.has(cleanBase)) return cleanBase;

    for (let n = 2; n <= 999; n++) {
        const suffix = ` ${n}`;
        const head = cleanBase.slice(0, LOADOUT_NAME_MAX_LENGTH - suffix.length).trimEnd();
        const candidate = `${head}${suffix}`;
        if (!existingNames.has(candidate)) return candidate;
    }
    return cleanBase.slice(0, LOADOUT_NAME_MAX_LENGTH);
}

/**
 * Reactive client store managing saved loadouts, active selection, and read-only recommended templates.
 * Sandbox loadouts come from a LoadoutRepository, owned ones from the account.
 */
export class LoadoutStore {
    public readonly repo: LoadoutRepository;
    public readonly maxLoadouts: number;

    private records: StoredLoadoutRecord[] = [];
    private selectedId: string | null = null;
    private trials?: { records: StoredLoadoutRecord[]; selectedId: string | null };
    private snapshot?: Account;
    private ownedSelection: string | null = null;

    get owned(): boolean { return !!this.trials; }

    /** Project the account onto editor records; local trials never leave their repository. */
    syncMode(owned: boolean): void {
        if (owned && account) {
            if (this.snapshot === account) return;
            this.trials ??= { records: this.records, selectedId: this.selectedId };
            this.snapshot = account;
            this.records = account.loadouts.map(({ errors, ...draft }) => ({
                loadout: { ...draft, talents: draft.talents ?? account!.cores.find(u => u.id === draft.unit)?.talents ?? [],
                    schema: LOADOUT_SCHEMA_VERSION, createdAt: 0, updatedAt: 0 },
                needsAdjustment: errors.length > 0, errors,
            }));
            const chosen = this.ownedSelection ?? account.activeLoadout;
            this.selectedId = (this.records.find(r => r.loadout.id === chosen && !r.needsAdjustment)
                ?? this.records.find(r => !r.needsAdjustment) ?? this.records[0])?.loadout.id ?? null;
        } else if (this.trials) {
            this.records = this.trials.records;
            this.selectedId = this.trials.selectedId;
            this.trials = this.snapshot = undefined;
        } else return;
        this.emit();
    }

    validate(loadout: CompactLoadout, unit?: string | null) {
        return this.owned && account ? validateOwned({ ...loadout, unit: unit ?? null }, account) : validateLoadout(loadout);
    }

    /** Power rating with the core unit's present level. Sandbox trials have no level, so they have none. */
    power(weapons: readonly LoadoutWeapon[], unit?: string | null): number | null {
        const level = this.ownedLevel(unit);
        return level === null ? null : powerRating(level, weapons);
    }

    private ownedLevel(unit?: string | null): number | null {
        return (this.owned && account?.cores.find(u => u.id === unit)?.level) || null;
    }

    cap(loadout: Loadout): number {
        return this.validate(loadout, loadout.unit).fpCap;
    }

    async saveOwned({ name, core, weapons, talents }: CompactLoadout, unit: string | null, id?: string) {
        if (!id && account!.loadouts.length >= this.maxLoadouts) throw new LoadoutLimitError(this.maxLoadouts);
        // Strip client-only wear on instanced Case weapons and client-hydrated etched payloads (server hydrates both by instanceId).
        const compactWeapons = weapons.map((w) => {
            if (w.kind === "etched") {
                const copy: LoadoutWeapon = { kind: "etched", rarity: 0 };
                if (w.mount !== undefined) copy.mount = w.mount;
                if (w.aim !== undefined) copy.aim = w.aim;
                if (w.instanceId) copy.instanceId = w.instanceId;
                return copy;
            }
            if (!w.instanceId || w.wear === undefined) return w;
            const copy = { ...w };
            delete copy.wear;
            return copy;
        });
        const next = await updateAccount("save-loadout", { name, core, weapons: compactWeapons, talents, unit, id });
        const saved = id ? next.loadouts.find(l => l.id === id)! : next.loadouts[next.loadouts.length - 1];
        if (!saved.errors.length && !id) this.ownedSelection = saved.id;
        this.syncMode(this.owned);
        return saved;
    }
    private readonly listeners = new Set<() => void>();
    private cachedTemplateLocale: string | null = null;
    private cachedTemplates: readonly RecommendedTemplateItem[] = [];

    public constructor(repo: LoadoutRepository = new LocalLoadoutRepository(), maxLoadouts = MAX_SAVED_LOADOUTS) {
        this.repo = repo;
        this.maxLoadouts = maxLoadouts;
    }

    public get templates(): readonly RecommendedTemplateItem[] {
        const loc = getCatalogLocale();
        if (this.cachedTemplateLocale !== loc) {
            this.cachedTemplateLocale = loc;
            this.cachedTemplates = CORES.map((core) => ({
                templateId: `template:${core.id}`,
                core,
                loadout: templateToCompactLoadout(core, loc),
            }));
        }
        return this.cachedTemplates;
    }

    public subscribe(fn: () => void): () => void {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    private emit(): void {
        for (const fn of this.listeners) fn();
    }

    public getRecords(): readonly StoredLoadoutRecord[] {
        return this.records;
    }

    public getSelectedId(): string | null {
        return this.selectedId;
    }

    public getSelectedRecord(): StoredLoadoutRecord | null {
        if (!this.selectedId) return null;
        return this.records.find((r) => r.loadout.id === this.selectedId) ?? null;
    }

    public getSelectedLoadout(): Loadout | null {
        return this.getSelectedRecord()?.loadout ?? null;
    }

    public getRecordById(id: string): StoredLoadoutRecord | null {
        return this.records.find((r) => r.loadout.id === id) ?? null;
    }

    public getTemplateById(templateId: string): RecommendedTemplateItem | null {
        return this.templates.find((item) => item.templateId === templateId) ?? null;
    }

    /** Loadout sent on Spawn: currently selected saved loadout, or Tick template fallback if list is empty. */
    public getSpawnLoadout(): CompactLoadout {
        const selected = this.getSelectedLoadout();
        if (selected) return selected;
        return templateToCompactLoadout(CORE_BY_ID.tick, getCatalogLocale());
    }

    public async init(): Promise<void> {
        await this.reloadFromRepo();
        const shouldSeed =
            this.records.length === 0 &&
            (!(this.repo instanceof LocalLoadoutRepository) || this.repo.getLastLoadStatus().missingOrCorrupt);

        if (shouldSeed) {
            const firstTick = templateToLoadout(CORE_BY_ID.tick, createLoadoutId(), Date.now(), getCatalogLocale());
            await this.repo.put(firstTick);
            await this.repo.setSelected(firstTick.id);
            await this.reloadFromRepo();
        }

        this.emit();
    }

    public async reloadFromRepo(): Promise<void> {
        if (this.repo instanceof LocalLoadoutRepository) {
            this.records = await this.repo.listRecords();
        } else {
            const list = await this.repo.list();
            this.records = list.map((loadout) => {
                const v = validateLoadout(loadout);
                return { loadout, needsAdjustment: !v.valid, errors: v.errors };
            });
        }
        const selected = await this.repo.getSelected();
        this.selectedId =
            selected && this.records.some((r) => r.loadout.id === selected)
                ? selected
                : (this.records.find((r) => !r.needsAdjustment) ?? this.records[0])?.loadout.id ?? null;
    }

    public async selectById(id: string): Promise<SelectLoadoutResult> {
        const rec = this.getRecordById(id);
        if (!rec) {
            return { ok: false, error: { code: "INVALID_LOADOUT_SHAPE", params: {} } };
        }
        if (rec.needsAdjustment) {
            return {
                ok: false,
                error: rec.errors[0] ?? { code: "INVALID_LOADOUT_SHAPE", params: {} },
            };
        }
        if (this.owned) this.ownedSelection = id;
        else await this.repo.setSelected(id);
        this.selectedId = id;
        this.emit();
        return { ok: true, loadout: rec.loadout };
    }

    public async cycleSelected(delta: -1 | 1): Promise<Loadout | null> {
        const count = this.records.length;
        if (count <= 1) return this.getSelectedLoadout();
        const curIdx = this.records.findIndex((r) => r.loadout.id === this.selectedId);
        const start = curIdx < 0 ? 0 : curIdx;
        for (let step = 1; step <= count; step++) {
            const candidate = this.records[(start + delta * step + count * step) % count];
            if (candidate && !candidate.needsAdjustment) {
                if (candidate.loadout.id !== this.selectedId) {
                    await this.selectById(candidate.loadout.id);
                }
                return this.getSelectedLoadout();
            }
        }
        return this.getSelectedLoadout();
    }

    public async createNew(): Promise<Loadout> {
        const existingNames = new Set(this.records.map((r) => r.loadout.name));
        const name = makeUniqueName(t("hangar.defaultNewName"), existingNames);
        const loadout = createDefaultNewLoadout(name);
        if (this.owned) {
            const unit = account!.cores[0];
            if (!unit) throw new Error("choose");
            loadout.core = unit.core;
            loadout.talents = [...unit.talents];
            loadout.weapons = account!.barrels.some(b => b.kind === "cannon" && b.rarity === 0) ?
                [{ kind: "cannon", rarity: 0, aim: 0, mount: 0 }] : [];
            const saved = await this.saveOwned(loadout, unit.id);
            return this.getRecordById(saved.id)!.loadout;
        }
        await this.repo.put(loadout);
        await this.repo.setSelected(loadout.id);
        await this.reloadFromRepo();
        this.emit();
        return this.getRecordById(loadout.id)?.loadout ?? loadout;
    }

    public async duplicate(source: CompactLoadout | Loadout, unit?: string | null): Promise<Loadout> {
        const existingNames = new Set(this.records.map((r) => r.loadout.name));
        const name = makeUniqueName(source.name, existingNames);
        if (this.owned) {
            const saved = await this.saveOwned({ ...source, name }, unit ?? null);
            return this.getRecordById(saved.id)!.loadout;
        }
        const now = Date.now();
        const copy: Loadout = {
            schema: LOADOUT_SCHEMA_VERSION,
            id: createLoadoutId(),
            name,
            core: source.core,
            weapons: source.weapons.map((w) => {
                const item = { kind: w.kind, rarity: w.rarity } as Loadout["weapons"][number];
                if (w.mount !== undefined) item.mount = w.mount;
                if (w.aim !== undefined) item.aim = w.aim;
                if (w.delay && w.kind !== "etched") item.delay = w.delay;
                if (w.kind === "etched") {
                    // Sandbox loadouts must carry full `etched` without `instanceId` so codec sends the payload.
                    if (w.etched !== undefined) item.etched = cloneEtchedBarrel(w.etched);
                } else {
                    if (w.instanceId) item.instanceId = w.instanceId;
                    if (w.wear !== undefined) item.wear = w.wear;
                }
                return item;
            }),
            talents: [...source.talents],
            createdAt: now,
            updatedAt: now,
        };
        await this.repo.put(copy);
        if (validateLoadout(copy).valid) {
            await this.repo.setSelected(copy.id);
        }
        await this.reloadFromRepo();
        this.emit();
        return this.getRecordById(copy.id)?.loadout ?? copy;
    }

    /**
     * Save a decoded loadout as a new entry in the repository (enforcing the 50-loadout cap).
     * Invalid-but-decodable loadouts (e.g. FP cap exceeded) are preserved intact with
     * `needsAdjustment: true` and are NOT promoted to active spawn loadout until fixed.
     */
    public async importLoadout(source: CompactLoadout): Promise<ImportLoadoutResult> {
        const existingNames = new Set(this.records.map((r) => r.loadout.name));
        const normalizedName = normalizeLoadoutName(source.name);
        const name = normalizedName ? makeUniqueName(normalizedName, existingNames) : source.name;
        const now = Date.now();
        const imported: Loadout = {
            schema: LOADOUT_SCHEMA_VERSION,
            id: createLoadoutId(),
            name,
            core: source.core,
            weapons: source.weapons.map((w) => {
                const item: LoadoutWeapon = { kind: w.kind, rarity: w.rarity };
                if (w.mount !== undefined) item.mount = w.mount;
                if (w.aim !== undefined) item.aim = w.aim;
                if (w.delay && w.kind !== "etched") item.delay = w.delay;
                if (w.kind === "etched") {
                    if (w.etched !== undefined) item.etched = cloneEtchedBarrel(w.etched);
                } else {
                    if (w.instanceId) item.instanceId = w.instanceId;
                    if (w.wear !== undefined) item.wear = w.wear;
                }
                return item;
            }),
            talents: [...source.talents],
            createdAt: now,
            updatedAt: now,
        };

        const validation = validateLoadout(imported);
        const needsAdjustment = !validation.valid;

        await this.repo.put(imported);
        if (!needsAdjustment) {
            await this.repo.setSelected(imported.id);
        }
        await this.reloadFromRepo();
        this.emit();

        const stored = this.getRecordById(imported.id);
        return {
            loadout: stored?.loadout ?? imported,
            needsAdjustment: stored?.needsAdjustment ?? needsAdjustment,
            errors: stored?.errors ?? validation.errors,
        };
    }

    public async saveLoadout(
        id: string,
        patch: { name?: string; core?: CoreId; weapons?: readonly LoadoutWeapon[]; unit?: string | null; talents?: string[] }
    ): Promise<{ ok: true; loadout: Loadout } | { ok: false; error: ValidationError | WireLoadoutError }> {
        const record = this.getRecordById(id);
        if (!record) {
            return { ok: false, error: { code: "INVALID_LOADOUT_SHAPE", params: {} } };
        }
        const nextName = patch.name !== undefined ? patch.name.trim() : record.loadout.name;
        const nextCore = patch.core ?? record.loadout.core;
        const nextWeapons = patch.weapons
            ? patch.weapons.map((w) => {
                  const item: LoadoutWeapon = { kind: w.kind, rarity: w.rarity };
                  if (w.mount !== undefined) item.mount = w.mount;
                  if (w.aim !== undefined) item.aim = w.aim;
                  if (w.delay && w.kind !== "etched") item.delay = w.delay;
                  if (w.kind === "etched") {
                      if (this.owned) {
                          if (w.instanceId) item.instanceId = w.instanceId;
                          if (w.etched !== undefined) item.etched = cloneEtchedBarrel(w.etched);
                      } else if (w.etched !== undefined) {
                          item.etched = cloneEtchedBarrel(w.etched);
                      }
                  } else {
                      if (w.instanceId) item.instanceId = w.instanceId;
                      if (w.wear !== undefined) item.wear = w.wear;
                  }
                  return item;
              })
            : record.loadout.weapons;

        const nextUnit = patch.unit !== undefined ? patch.unit : (record.loadout.unit ?? null);
        const candidate = cloneLoadout({
            ...record.loadout,
            unit: nextUnit ?? undefined,
            name: nextName,
            core: nextCore,
            weapons: nextWeapons,
            talents: patch.talents ?? record.loadout.talents,
        });
        const validation = this.validate(candidate, nextUnit);
        if (!validation.valid) {
            return { ok: false, error: validation.errors[0] };
        }

        if (this.owned) {
            await this.saveOwned(candidate, nextUnit, id);
            return { ok: true, loadout: this.getRecordById(id)!.loadout };
        }
        await this.repo.put(candidate);
        await this.reloadFromRepo();
        this.emit();
        return { ok: true, loadout: this.getRecordById(id)?.loadout ?? candidate };
    }

    public async remove(id: string): Promise<void> {
        if (this.owned) {
            await updateAccount("remove-loadout", { id });
            this.syncMode(true);
            return;
        }
        await this.repo.remove(id);
        await this.reloadFromRepo();
        this.emit();
    }
}
