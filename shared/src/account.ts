import type { CoreId } from "./catalog/cores";
import type { Species, pool } from "./catalog/expedition";
import type { WarpAccountState } from "./catalog/warp";
import type { WeaponCaseId } from "./catalog/weaponCases";
import type { Rarity, WeaponId } from "./catalog/weapons";
import type { LoadoutWeapon } from "./loadout/schema";
import type { ValidationError } from "./loadout/validate";
import type { CircuitVariant, EtchQuality, EtchedStats, ProgramEntry } from "./program/types";
import type { SquadZone } from "./squad";
import type { StoryProgress } from "./story";
import type { ZoneId } from "./layeredMap";

export interface OwnedDraft {
    core: CoreId;
    unit: string | null;
    name: string;
    weapons: LoadoutWeapon[];
    /** Per-loadout talent tree node ids. Falls back to the bound CoreUnit's talents when omitted on legacy drafts. */
    talents?: string[];
}

export interface OwnedLoadout extends OwnedDraft {
    talents: string[];
    power: number;
    id: string;
    errors: readonly ValidationError[];
}

export interface CoreUnit {
    id: string;
    core: CoreId;
    /** Effective progression: personal below 45, the account's shared progress from 45 on. */
    level: number;
    xp: number;
    /** Active/lit Core Tempering tier (`0..6`, drives combat & stats). Defaults to `0` when newly unlocked. */
    temper?: number;
    /** Obtained/unlocked Core Tempering tier (`0..6`, `temper <= temperUnlocked`) awaiting manual lighting. */
    temperUnlocked?: number;
    /** Ids of talent tree nodes. The points follow from the level and the story (`talentPointsAtLevel`). */
    talents: string[];
    /** Talent points of the account from the story, for each of its units alike. Absent without any. */
    storyPoints?: number;
}

export interface BarrelStack {
    kind: WeaponId;
    rarity: Rarity;
    count: number;
    pity: number;
}

/** Unique unboxed CS-style limited weapon instance with exact float wear and optional StatTrak™ kill counter. */
export interface WeaponInstance {
    id: string;
    kind: WeaponId;
    caseId: WeaponCaseId;
    rarity: Rarity;
    wear: number;
    statTrak: boolean;
    kills: number;
    locked: boolean;
    createdAt: number;
}

/** Owned programmable barrel stored in the account. */
export interface OwnedEtchedBarrel {
    id: string;
    quality: EtchQuality;
    stats: EtchedStats;
    program: ProgramEntry[];
    locked: boolean;
    createdAt: number;
    /** Pending reforge stat candidates awaiting `etch-reforge-pick` (1 or 10 entries). Omitted when none. */
    pendingStats?: EtchedStats[];
}

/** Unmounted stackable inscribed barrel circuits. */
export interface CircuitStack {
    kind: WeaponId;
    rarity: Rarity;
    variant?: CircuitVariant;
    count: number;
}

/** Inscribed Weapon Case circuit instance retaining wear and StatTrak kills. */
export interface CircuitInstance {
    id: string;
    kind: WeaponId;
    variant?: CircuitVariant;
    wear: number;
    statTrak: boolean;
    kills: number;
    /** Id of the etched barrel mounting this circuit, or null when unmounted. */
    barrel: string | null;
    createdAt: number;
}

export interface InscribeResultItem {
    kind: WeaponId;
    rarity: Rarity;
    limited: boolean;
    success: boolean;
    lost: boolean;
    variant?: CircuitVariant;
    /** Created circuit instance id; present only when a limited inscription succeeds. */
    circuitId?: string;
    wear?: number;
    statTrak?: boolean;
    kills?: number;
}

export interface EtchBatchSkipCounts {
    locked: number;
    inUse: number;
    pendingReforge: number;
    maxQuality?: number;
    remainder?: number;
}

export interface InscribeSummary {
    attempted: number;
    succeeded: number;
    lost: number;
    kept: number;
    /** Aggregated variant counts across successful rolls (used in compact batch responses). */
    variants?: Partial<Record<CircuitVariant, number>>;
}

export interface EtchHistoryEntry {
    action: string;
    detail: Record<string, unknown>;
    time: number;
}

export interface CraftTotal {
    kind: WeaponId;
    rarity: Rarity;
    successes: number;
    lost: number;
}

export interface CraftSummary {
    successes: number;
    lost: number;
    /** Net increases after all tiers settle; only returned by craft-all. */
    gained?: Omit<BarrelStack, "pity">[];
    refilled?: string[];
    unfit?: string[];
}

export interface SquadMember {
    id: string;
    name: string;
    /** Last reported co-op zone, null at home or when the report has expired. */
    inZone: SquadZone | null;
    /** The member's active loadout. Absent until one is chosen and while it cannot be deployed. */
    loadout?: { core: CoreId; level: number; weapons: LoadoutWeapon[] };
}

export interface Squad {
    code: string;
    /** In joining order; the first member is the leader. */
    members: SquadMember[];
}

export interface BestiaryEntry {
    kind: Species;
    total: number;
    counts: number[];
    drops?: NonNullable<ReturnType<typeof pool>>;
}

export interface PvpReward {
    amount: number;
    pvpAlloy: number;
    pvpCap: number;
}

export interface Account {
    pvpAlloy: number;
    pvpCap: number;
    bestiary?: BestiaryEntry[];
    id: string;
    alloy: number;
    /** Residual sub-Alloy units (`0..ALLOY_SUB_SCALE - 1`) accumulated from fractional barrel absorption. */
    alloySub?: number;
    /** Super-exclusive resource obtained only by converting Super barrels (`1 Super = ECONOMY.superConvert`). */
    essence?: number;
    /** Limited Warp Vouchers (`1 Essence = WARP_VOUCHERS_PER_ESSENCE`). */
    warpVouchers?: number;
    /** Pity, 50/50 guarantee, and 300-pull selector progress across Standard & Limited Warp banners. */
    warp?: WarpAccountState;
    started: boolean;
    cores: CoreUnit[];
    barrels: BarrelStack[];
    /** Unique unboxed Weapon Case instances (limited barrels carrying float wear & StatTrak™ counters). */
    weaponInstances?: WeaponInstance[];
    /** Owned programmable barrels. Omitted when empty. */
    etched?: OwnedEtchedBarrel[];
    /** Consecutive etch pulls below quality IV (`0..9`). Omitted when 0. */
    etchPity?: number;
    /** Unmounted stackable inscribed barrel circuits. Omitted when empty. */
    circuits?: CircuitStack[];
    /** Inscribed Weapon Case circuit instances (mounted and unmounted). Omitted when empty. */
    circuitInstances?: CircuitInstance[];
    loadouts: OwnedLoadout[];
    /** Id of the loadout last reported with `active-loadout`. */
    activeLoadout: string | null;
    nextCheckIn: number | null;
    username: string | null;
    /**
     * By co-op zone: the activated checkpoints, and the one where a visit begins if the core unit has the level for it. Like the
     * bestiary, only a read and `start-checkpoint` bring it along. Before a required first visit, `open` is empty here;
     * the entrance remains available on the travel map.
     */
    starts?: Partial<Record<ZoneId, { open: number[]; last: number }>>;
    /** Only a read brings it along. */
    story?: StoryProgress;
    /** Cumulative crafting successes and lost barrels by kind and source rarity (returned on read and craft actions). */
    craftTotals?: CraftTotal[];
}

export interface Session {
    account: Account;
    key: string;
}
