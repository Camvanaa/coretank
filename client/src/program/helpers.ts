import {
    CIRCUITS,
    INSCRIBABLE_BARRELS,
    RARITIES,
    SERVER_TPS,
    WEAPON_BY_ID,
    circuit,
    computeTankReloadTicks,
    isInscribableBarrel,
    talentEffects,
    type Account,
    type CircuitDef,
    type CircuitGroup,
    type CircuitShape,
    type CircuitVariant,
    type EtchQuality,
    type EtchedBarrel,
    type EtchedStats,
    type OwnedEtchedBarrel,
    type ProgramEntry,
    type Rarity,
    type WeaponId,
} from "../../../shared/src";
import { getCatalogLocale, localizeText, t, type MessageKey } from "../i18n";

export const ETCH_QUALITY_ROMAN: Readonly<Record<EtchQuality, string>> = {
    1: "Ⅰ",
    2: "Ⅱ",
    3: "Ⅲ",
    4: "Ⅳ",
    5: "Ⅴ",
    6: "Ⅵ",
};

/** Pure flat colours for etching qualities Ⅰ–Ⅵ (borders derived with shade(hex, 0.81)). */
export const ETCH_QUALITY_COLOR: Readonly<Record<EtchQuality, string>> = {
    1: "#8f9aa6",
    2: "#58b88a",
    3: "#4c9ee6",
    4: "#9c62e0",
    5: "#e69a2e",
    6: "#f24872",
};

/** High-contrast dark-surface text colours for etching qualities Ⅰ–Ⅵ. */
export const ETCH_QUALITY_TEXT: Readonly<Record<EtchQuality, string>> = {
    1: "#c5cfd9",
    2: "#7fe0b2",
    3: "#7ec8ff",
    4: "#cfa3ff",
    5: "#ffbe5c",
    6: "#ff7fa0",
};

export function etchQualityLabel(quality: EtchQuality): string {
    return `${t("etch.title")} ${ETCH_QUALITY_ROMAN[quality] ?? quality}`;
}

export function cloneProgramEntry(entry: ProgramEntry): ProgramEntry {
    if ("circuit" in entry) return { circuit: entry.circuit };
    return {
        barrel: entry.barrel,
        rarity: entry.rarity,
        ...(entry.variant !== undefined ? { variant: entry.variant } : {}),
        ...(entry.instance !== undefined ? { instance: entry.instance } : {}),
        ...(entry.wear !== undefined ? { wear: entry.wear } : {}),
    };
}

export function cloneEtchedStats(s: EtchedStats): EtchedStats {
    return {
        capacity: s.capacity,
        shuffle: s.shuffle,
        casts: s.casts,
        delay: s.delay,
        recharge: s.recharge,
        manaMax: s.manaMax,
        manaRegen: s.manaRegen,
        spread: s.spread,
        speed: s.speed,
        ...(s.always !== undefined ? { always: s.always } : {}),
    };
}

export function cloneEtchedBarrel(b: EtchedBarrel): EtchedBarrel {
    return {
        quality: b.quality,
        stats: cloneEtchedStats(b.stats),
        program: b.program.map(cloneProgramEntry),
    };
}

export function programEntriesEqual(a: readonly ProgramEntry[], b: readonly ProgramEntry[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        const ea = a[i];
        const eb = b[i];
        if ("circuit" in ea) {
            if (!("circuit" in eb) || ea.circuit !== eb.circuit) return false;
        } else {
            if (
                "circuit" in eb ||
                ea.barrel !== eb.barrel ||
                ea.rarity !== eb.rarity ||
                ea.variant !== eb.variant ||
                ea.instance !== eb.instance ||
                ea.wear !== eb.wear
            ) {
                return false;
            }
        }
    }
    return true;
}

export function etchedStatsEqual(a: EtchedStats, b: EtchedStats): boolean {
    return (
        a.capacity === b.capacity &&
        a.shuffle === b.shuffle &&
        a.casts === b.casts &&
        a.delay === b.delay &&
        a.recharge === b.recharge &&
        a.manaMax === b.manaMax &&
        a.manaRegen === b.manaRegen &&
        a.spread === b.spread &&
        a.speed === b.speed &&
        a.always === b.always
    );
}

export function etchedBarrelsEqual(a: EtchedBarrel | undefined, b: EtchedBarrel | undefined): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.quality === b.quality && etchedStatsEqual(a.stats, b.stats) && programEntriesEqual(a.program, b.program);
}

export function defaultSandboxEtched(): EtchedBarrel {
    return {
        quality: 3,
        stats: {
            capacity: 16,
            shuffle: false,
            casts: 1,
            delay: 4,
            recharge: 18,
            manaMax: 350,
            manaRegen: 2.8,
            spread: 0,
            speed: 1,
        },
        program: [],
    };
}

/** Reload multiplier (`15 / tankReloadTicks`) for converting program frames to real seconds. */
export function reloadMultiplierForTalents(talents?: readonly string[]): number {
    if (!talents || talents.length === 0) return 1;
    const { reload } = talentEffects(talents).lines;
    const ticks = computeTankReloadTicks(reload);
    return ticks > 0 ? 15 / ticks : 1;
}

/** Program frames -> real seconds (`frames / (25 * reloadMultiplier)`). */
export function programFramesToSec(frames: number, reloadMultiplier = 1): number {
    const denom = SERVER_TPS * Math.max(0.01, reloadMultiplier);
    return frames / denom;
}

export function formatSecNumber(sec: number): string {
    const rounded = Math.round(sec * 100) / 100;
    const safe = Object.is(rounded, -0) ? 0 : rounded;
    return safe.toFixed(2);
}

export function formatSignedSec(sec: number): string {
    const n = formatSecNumber(sec);
    return sec > 0 ? `+${n}` : n;
}

export function formatProgramSec(frames: number, reloadMultiplier = 1, signed = false): string {
    const sec = programFramesToSec(frames, reloadMultiplier);
    const val = signed ? formatSignedSec(sec) : formatSecNumber(sec);
    return t("etch.sec", { val });
}

export function formatServerSec(ticks: number, signed = false): string {
    const sec = ticks / SERVER_TPS;
    const val = signed ? formatSignedSec(sec) : formatSecNumber(sec);
    return t("etch.sec", { val });
}

export function formatManaRegenPerSec(manaRegenPerFrame: number, reloadMultiplier = 1): string {
    const perSec = manaRegenPerFrame * SERVER_TPS * Math.max(0.01, reloadMultiplier);
    const val = perSec >= 100 ? String(Math.round(perSec)) : perSec.toFixed(1).replace(/\.0$/, "");
    return t("etch.perSec", { val });
}

export type CatalogCircuitTab = "special" | "flow" | "modifier";

const FLOW_GROUPS: ReadonlySet<CircuitGroup> = new Set([
    "multicast",
    "copy",
    "divide",
    "trigger",
    "condition",
    "volley",
    "tempo",
    "random",
    "placement",
]);

export function circuitCategory(def: CircuitDef): CatalogCircuitTab {
    if (def.shape !== undefined) return "special";
    if (FLOW_GROUPS.has(def.group)) return "flow";
    return "modifier";
}

export const CATALOG_CATEGORY_COLORS: Readonly<Record<CatalogCircuitTab, string>> = {
    special: "#3b98cc",
    flow: "#d68a2e",
    modifier: "#8b60c9",
};

export const GROUP_LABEL_KEY: Readonly<Record<CircuitGroup, MessageKey>> = {
    travel: "prog.grpTravel",
    heal: "prog.grpHeal",
    summon: "prog.grpSummon",
    polymorph: "prog.grpPolymorph",
    field: "prog.grpField",
    weather: "prog.grpWeather",
    large: "prog.grpLarge",
    multicast: "prog.grpMulticast",
    copy: "prog.grpCopy",
    divide: "prog.grpDivide",
    trigger: "prog.grpTrigger",
    condition: "prog.grpCondition",
    volley: "prog.grpVolley",
    tempo: "prog.grpTempo",
    random: "prog.grpRandom",
    placement: "prog.grpPlacement",
    damage: "prog.grpDamage",
    flight: "prog.grpFlight",
    homing: "prog.grpHoming",
    path: "prog.grpPath",
    bounce: "prog.grpBounce",
    copies: "prog.grpCopies",
    secondary: "prog.grpSecondary",
    convert: "prog.grpConvert",
    status: "prog.grpStatus",
    trail: "prog.grpTrail",
    misc: "prog.grpMisc",
};

export function variantLabel(variant: CircuitVariant): string {
    switch (variant) {
        case "hit": return t("prog.variantHit");
        case "timer": return t("prog.variantTimer");
        case "expire": return t("prog.variantExpire");
        case "double": return t("prog.variantDouble");
    }
}

export function variantShortLabel(variant: CircuitVariant): string {
    switch (variant) {
        case "hit": return t("prog.variantShortHit");
        case "timer": return t("prog.variantShortTimer");
        case "expire": return t("prog.variantShortExpire");
        case "double": return t("prog.variantShortDouble");
    }
}

export function variantDescription(variant: CircuitVariant): string {
    switch (variant) {
        case "hit": return t("prog.variantDescHit");
        case "timer": return t("prog.variantDescTimer");
        case "expire": return t("prog.variantDescExpire");
        case "double": return t("prog.variantDescDouble");
    }
}

export function shapeLabel(shape: CircuitShape): string {
    switch (shape) {
        case "flight": return t("prog.shapeFlight");
        case "lob": return t("prog.shapeLob");
        case "instant": return t("prog.shapeInstant");
        case "deploy": return t("prog.shapeDeploy");
        case "summon": return t("prog.shapeSummon");
    }
}

export function circuitEntryName(entry: ProgramEntry): string {
    if ("circuit" in entry) {
        const def = circuit(entry.circuit);
        return def ? localizeText(def.name) : entry.circuit;
    }
    const wDef = WEAPON_BY_ID[entry.barrel];
    const base = wDef ? localizeText(wDef.name) : entry.barrel;
    const v = entry.variant ? `·${variantShortLabel(entry.variant)}` : "";
    return `${base}${v}`;
}

export function circuitEntryFullLabel(entry: ProgramEntry): string {
    if ("circuit" in entry) {
        const def = circuit(entry.circuit);
        return def ? localizeText(def.name) : entry.circuit;
    }
    const wDef = WEAPON_BY_ID[entry.barrel];
    const wName = wDef ? localizeText(wDef.name) : entry.barrel;
    const rName = RARITIES[entry.rarity] ? localizeText(RARITIES[entry.rarity].name) : String(entry.rarity);
    const zh = getCatalogLocale() === "zh";
    const barrelName = zh ? `${rName}${wName}` : `${rName} ${wName}`;
    return entry.variant ? `${barrelName} (${variantShortLabel(entry.variant)})` : barrelName;
}

export function formatProgramSummary(program: readonly ProgramEntry[], maxItems = 4): string {
    if (!program.length) return t("etch.emptyProgram");
    const names = program.slice(0, maxItems).map(circuitEntryName);
    const sep = getCatalogLocale() === "zh" ? " · " : " · ";
    return program.length > maxItems
        ? `${names.join(sep)} +${program.length - maxItems}`
        : names.join(sep);
}

/** Set of programmable barrel ids mounted in any saved loadout of the account. */
export function usedEtchedIds(acct: Account): Set<string> {
    const out = new Set<string>();
    for (const loadout of acct.loadouts) {
        for (const w of loadout.weapons) {
            if (w.kind === "etched" && w.instanceId) out.add(w.instanceId);
        }
    }
    return out;
}

/** Set of limited Weapon Case instance ids mounted in any saved loadout of the account. */
export function usedCaseInstanceIds(acct: Account): Set<string> {
    const out = new Set<string>();
    for (const loadout of acct.loadouts) {
        for (const w of loadout.weapons) {
            if (w.kind !== "etched" && w.instanceId) out.add(w.instanceId);
        }
    }
    return out;
}

export function barrelStackCircuitKey(kind: WeaponId, rarity: Rarity, variant?: CircuitVariant): string {
    return `${kind}:${rarity}:${variant ?? ""}`;
}

/** Serialize a program sequence to human-readable text in the active locale. */
export function programToText(program: readonly ProgramEntry[]): string {
    const zh = getCatalogLocale() === "zh";
    return program
        .map((entry) => {
            if ("circuit" in entry) {
                const def = circuit(entry.circuit);
                return def ? localizeText(def.name) : entry.circuit;
            }
            const wDef = WEAPON_BY_ID[entry.barrel];
            const wName = wDef ? localizeText(wDef.name) : entry.barrel;
            const rName = RARITIES[entry.rarity] ? localizeText(RARITIES[entry.rarity].name) : String(entry.rarity);
            const parts: string[] = [rName];
            if (entry.variant) parts.push(variantLabel(entry.variant));
            if (entry.wear !== undefined) parts.push(entry.wear.toFixed(2));
            return zh ? `${wName}[${parts.join("/")}]` : `${wName} [${parts.join("/")}]`;
        })
        .join(zh ? "、" : ", ");
}

export interface ParsedProgramSlot {
    readonly raw: string;
    readonly entry?: ProgramEntry;
    readonly missing?: boolean;
    readonly reason?: string;
}

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, " ");

let circuitNameIndex: Map<string, CircuitDef> | null = null;
function getCircuitNameIndex(): Map<string, CircuitDef> {
    if (circuitNameIndex) return circuitNameIndex;
    const map = new Map<string, CircuitDef>();
    for (const def of CIRCUITS) {
        map.set(norm(def.id), def);
        map.set(norm(def.name.zh), def);
        map.set(norm(def.name.en), def);
    }
    circuitNameIndex = map;
    return map;
}

let barrelNameIndex: Map<string, WeaponId> | null = null;
function getBarrelNameIndex(): Map<string, WeaponId> {
    if (barrelNameIndex) return barrelNameIndex;
    const map = new Map<string, WeaponId>();
    for (const id of INSCRIBABLE_BARRELS) {
        const def = WEAPON_BY_ID[id];
        map.set(norm(id), id);
        map.set(norm(def.name.zh), id);
        map.set(norm(def.name.en), id);
    }
    barrelNameIndex = map;
    return map;
}

function parseRarityToken(tok: string): Rarity | null {
    const n = norm(tok);
    if (/^[0-7]$/.test(n)) return Number(n) as Rarity;
    for (const r of RARITIES) {
        if (norm(r.name.zh) === n || norm(r.name.en) === n) return r.id;
    }
    return null;
}

function parseVariantToken(tok: string): CircuitVariant | null {
    const n = norm(tok);
    if (n === "hit" || n === "hit trigger" || n === "命中" || n === "命中触发") return "hit";
    if (n === "timer" || n === "timer trigger" || n === "定时" || n === "定时触发") return "timer";
    if (n === "expire" || n === "expire trigger" || n === "消亡" || n === "消亡触发") return "expire";
    if (n === "double" || n === "double trigger" || n === "双重" || n === "双重触发") return "double";
    return null;
}

export interface ParseProgramStock {
    /** Available stackable counts by `kind:rarity:variant`. */
    readonly stacks: Map<string, number>;
    /** Available limited circuit instances (unmounted + currently mounted in this barrel). */
    readonly instances: { id: string; kind: WeaponId; variant?: CircuitVariant; wear: number }[];
}

/**
 * Parse human-readable program text into slots.
 * Unknown or unowned circuits are preserved as `{ missing: true }` without blocking the rest of the sequence.
 */
export function parseProgramText(raw: string, ownedStock?: ParseProgramStock): ParsedProgramSlot[] {
    const tokens = raw
        .split(/[\n\r,，、;；|]+|\s*(?:->|→)\s*/u)
        .map((s) => s.trim())
        .filter(Boolean);
    if (!tokens.length) return [];

    const cIdx = getCircuitNameIndex();
    const bIdx = getBarrelNameIndex();
    const stacks = ownedStock ? new Map(ownedStock.stacks) : null;
    const instances = ownedStock ? [...ownedStock.instances] : null;

    const out: ParsedProgramSlot[] = [];
    for (const token of tokens) {
        // 1. Direct catalog circuit match
        const cat = cIdx.get(norm(token));
        if (cat) {
            out.push({ raw: token, entry: { circuit: cat.id } });
            continue;
        }

        // 2. Barrel circuit: "Name [Rarity/Variant/Wear]" or "Name (Rarity, Variant)" or bare "Rarity Name"
        const bracketMatch = /^([^[\](（）]+?)\s*(?:\[([^\]]+)\]|[（(]([^)）]+)[)）])$/u.exec(token);
        let barrelId: WeaponId | undefined;
        let rarity: Rarity | null = null;
        let variant: CircuitVariant | undefined;
        let wearHint: number | undefined;

        if (bracketMatch) {
            const head = bracketMatch[1].trim();
            const meta = (bracketMatch[2] ?? bracketMatch[3] ?? "").trim();
            barrelId = bIdx.get(norm(head));
            const parts = meta.split(/[/·,，\s]+/u).map((s) => s.trim()).filter(Boolean);
            for (const p of parts) {
                const r = parseRarityToken(p);
                if (r !== null) {
                    rarity = r;
                    continue;
                }
                const v = parseVariantToken(p);
                if (v !== null) {
                    variant = v;
                    continue;
                }
                const num = Number(p);
                if (Number.isFinite(num) && num >= 0 && num <= 1) {
                    wearHint = num;
                }
            }
        } else {
            // Try bare barrel name or "<rarity> <barrel>"
            barrelId = bIdx.get(norm(token));
            if (!barrelId) {
                const lower = norm(token);
                for (const r of RARITIES) {
                    for (const rn of [norm(r.name.zh), norm(r.name.en)]) {
                        if (lower.startsWith(rn)) {
                            const rest = lower.slice(rn.length).trim();
                            const found = bIdx.get(rest);
                            if (found) {
                                barrelId = found;
                                rarity = r.id;
                                break;
                            }
                        }
                    }
                    if (barrelId) break;
                }
            }
        }

        if (!barrelId || !isInscribableBarrel(barrelId)) {
            out.push({ raw: token, missing: true, reason: token });
            continue;
        }

        const isCase = WEAPON_BY_ID[barrelId].exclusive === "case";
        const effectiveRarity: Rarity = isCase ? 7 : (rarity ?? 0);

        if (!ownedStock) {
            // Sandbox mode: unlimited
            const entry: ProgramEntry = {
                barrel: barrelId,
                rarity: effectiveRarity,
                ...(variant ? { variant } : {}),
                ...(isCase && wearHint !== undefined ? { wear: wearHint } : {}),
            };
            out.push({ raw: token, entry });
            continue;
        }

        // Owned mode: match against available stock/instances
        if (isCase) {
            let pickIdx = -1;
            let bestDiff = Infinity;
            for (let i = 0; i < instances!.length; i++) {
                const inst = instances![i];
                if (inst.kind !== barrelId || inst.variant !== variant) continue;
                const diff = wearHint !== undefined ? Math.abs(inst.wear - wearHint) : inst.wear;
                if (diff < bestDiff) {
                    bestDiff = diff;
                    pickIdx = i;
                }
            }
            if (pickIdx >= 0) {
                const [picked] = instances!.splice(pickIdx, 1);
                out.push({
                    raw: token,
                    entry: {
                        barrel: barrelId,
                        rarity: 7,
                        ...(picked.variant ? { variant: picked.variant } : {}),
                        instance: picked.id,
                        wear: picked.wear,
                    },
                });
            } else {
                out.push({
                    raw: token,
                    entry: {
                        barrel: barrelId,
                        rarity: 7,
                        ...(variant ? { variant } : {}),
                        ...(wearHint !== undefined ? { wear: wearHint } : {}),
                    },
                    missing: true,
                    reason: token,
                });
            }
        } else {
            // If rarity was unspecified, pick highest owned rarity matching kind+variant
            let chosenRarity: Rarity | null = rarity;
            if (chosenRarity === null) {
                for (let r = 7; r >= 0; r--) {
                    const k = barrelStackCircuitKey(barrelId, r as Rarity, variant);
                    if ((stacks!.get(k) ?? 0) > 0) {
                        chosenRarity = r as Rarity;
                        break;
                    }
                }
            }
            const tryRarity = chosenRarity ?? 0;
            const k = barrelStackCircuitKey(barrelId, tryRarity, variant);
            const left = stacks!.get(k) ?? 0;
            if (left > 0) {
                stacks!.set(k, left - 1);
                out.push({
                    raw: token,
                    entry: {
                        barrel: barrelId,
                        rarity: tryRarity,
                        ...(variant ? { variant } : {}),
                    },
                });
            } else {
                out.push({
                    raw: token,
                    entry: {
                        barrel: barrelId,
                        rarity: tryRarity,
                        ...(variant ? { variant } : {}),
                    },
                    missing: true,
                    reason: token,
                });
            }
        }
    }

    return out;
}

/** Build a sorted list of all owned barrels matching the requested barrel sort key. */
export type BarrelSortKey = "qualityDesc" | "qualityAsc" | "capacityDesc" | "newest";

export function sortEtchedBarrels(
    list: readonly OwnedEtchedBarrel[],
    sort: BarrelSortKey,
): OwnedEtchedBarrel[] {
    const out = [...list];
    out.sort((a, b) => {
        switch (sort) {
            case "qualityAsc":
                return a.quality - b.quality || b.stats.capacity - a.stats.capacity || b.createdAt - a.createdAt;
            case "capacityDesc":
                return b.stats.capacity - a.stats.capacity || b.quality - a.quality || b.createdAt - a.createdAt;
            case "newest":
                return b.createdAt - a.createdAt || b.quality - a.quality;
            case "qualityDesc":
            default:
                return b.quality - a.quality || b.stats.capacity - a.stats.capacity || b.createdAt - a.createdAt;
        }
    });
    return out;
}
