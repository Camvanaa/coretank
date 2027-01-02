import { CIRCUITS } from "../catalog/circuits";
import type { Rarity } from "../catalog/rarity";
import type { CircuitVariant, EtchedStats, EtchQuality } from "./types";

export const ETCH_ESSENCE_COST = 1;
export const ETCH_REFORGE_ESSENCE_COST = 1;
export const ETCH_REFORGE_BATCH_COUNT = 10;
export const ETCH_MERGE_COUNT = 3;
export const ETCH_DISMANTLE_ALLOY = 30_000;
/** Nine non-IV+ rolls in a row guarantee IV, V, or VI on the tenth. */
export const ETCH_PITY_THRESHOLD = 10;
export const ETCH_PITY_MIN_QUALITY: EtchQuality = 4;

type Range = readonly [min: number, max: number];

export interface EtchTierDef {
    readonly quality: EtchQuality;
    readonly weight: number;
    readonly capacity: Range;
    readonly delay: Range;
    readonly recharge: Range;
    readonly manaMax: Range;
    readonly manaRegen: Range;
    readonly shuffleRate: number;
    readonly alwaysRate: number;
}

export const ETCH_TIERS: readonly EtchTierDef[] = Object.freeze([
    { quality: 1, weight: 0.30, capacity: [8, 11], delay: [4, 14], recharge: [20, 50], manaMax: [100, 220], manaRegen: [1.3, 2.1], shuffleRate: 0.50, alwaysRate: 0.04 },
    { quality: 2, weight: 0.27, capacity: [10, 14], delay: [3, 12], recharge: [16, 44], manaMax: [160, 320], manaRegen: [1.7, 2.7], shuffleRate: 0.45, alwaysRate: 0.04 },
    { quality: 3, weight: 0.20, capacity: [12, 17], delay: [2, 11], recharge: [12, 38], manaMax: [220, 440], manaRegen: [2.1, 3.3], shuffleRate: 0.35, alwaysRate: 0.04 },
    { quality: 4, weight: 0.13, capacity: [15, 21], delay: [1, 9], recharge: [8, 32], manaMax: [300, 600], manaRegen: [2.6, 4.1], shuffleRate: 0.25, alwaysRate: 0.06 },
    { quality: 5, weight: 0.07, capacity: [19, 26], delay: [-2, 8], recharge: [5, 26], manaMax: [400, 800], manaRegen: [3.2, 5.0], shuffleRate: 0.15, alwaysRate: 0.08 },
    { quality: 6, weight: 0.03, capacity: [24, 32], delay: [-6, 6], recharge: [2, 20], manaMax: [550, 1050], manaRegen: [4.0, 6.2], shuffleRate: 0.08, alwaysRate: 0.12 },
]);

const ETCH_PITY_TIERS: readonly EtchTierDef[] = Object.freeze(
    ETCH_TIERS.filter(t => t.quality >= ETCH_PITY_MIN_QUALITY),
);
const ETCH_PITY_WEIGHT_SUM = ETCH_PITY_TIERS.reduce((sum, t) => sum + t.weight, 0);

/** Better half of tier VI ranges used for shuffle compensation. */
const TIER_6_SHUFFLE_COMP = {
    delay: [-6, 0] as Range,
    recharge: [2, 11] as Range,
    manaMax: [800, 1050] as Range,
    manaRegen: [5.1, 6.2] as Range,
} as const;

/** Modifier circuits eligible for the free always-cast slot (Add Mana excluded). */
export const ALWAYS_CAST_POOL: readonly string[] = Object.freeze(
    CIRCUITS.filter(c => c.class === "modifier" && c.id !== "add-mana").map(c => c.id),
);

/** Inscription success rate by rarity (Common 95% down to Super 25%; fail rate = 5% * 15^(r/7) rounded). */
export const INSCRIBE_RATES: readonly number[] = Object.freeze([0.95, 0.93, 0.89, 0.84, 0.76, 0.65, 0.49, 0.25]);
export const INSCRIBE_FAIL_LOSE_RATE = 0.50;
export const INSCRIBE_VARIANT_RATES: Readonly<Record<CircuitVariant, number>> = Object.freeze({
    hit: 0.08,
    timer: 0.06,
    expire: 0.04,
    double: 0.02,
});
const INSCRIBE_VARIANT_ORDER: readonly CircuitVariant[] = Object.freeze(["hit", "timer", "expire", "double"]);
export const INSCRIBE_VARIANT_TOTAL_RATE =
    Math.round(INSCRIBE_VARIANT_ORDER.reduce((sum, key) => sum + INSCRIBE_VARIANT_RATES[key], 0) * 100) / 100;

function clampRoll(random: () => number): number {
    const r = random();
    if (!Number.isFinite(r) || r < 0) return 0;
    return r >= 1 ? 0.999999999999 : r;
}

/** Symmetric triangular sample in [0, 1), peaking at 0.5. */
const tri01 = (random: () => number): number => (clampRoll(random) + clampRoll(random)) * 0.5;

function rollTriInt([min, max]: Range, random: () => number): number {
    const v = Math.floor(min + (max - min + 1) * tri01(random));
    return v === 0 ? 0 : Math.min(max, Math.max(min, v));
}

function rollTriFloat([min, max]: Range, random: () => number): number {
    return Math.round((min + (max - min) * tri01(random)) * 100) / 100;
}

/** Asymmetric triangular sample on [min, max] with mode at `mode`. */
function rollSkewedTri(min: number, mode: number, max: number, random: () => number): number {
    const u = clampRoll(random);
    const span = max - min;
    const fc = (mode - min) / span;
    return u < fc
        ? min + Math.sqrt(u * span * (mode - min))
        : max - Math.sqrt((1 - u) * span * (max - mode));
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Roll an etch quality (1..6), guaranteeing IV or above after 9 consecutive misses. */
export function rollEtchQuality(pityBefore: number, random: () => number): EtchQuality {
    const pity = Math.max(0, Math.trunc(pityBefore));
    if (pity >= ETCH_PITY_THRESHOLD - 1) {
        // Preserve natural weight ratio among tiers IV+ (13:7:3 from ETCH_TIERS).
        const r = clampRoll(random) * ETCH_PITY_WEIGHT_SUM;
        let acc = 0;
        for (const tier of ETCH_PITY_TIERS) {
            acc += tier.weight;
            if (r < acc) return tier.quality;
        }
        return ETCH_PITY_TIERS[ETCH_PITY_TIERS.length - 1]?.quality ?? 6;
    }
    const r = clampRoll(random);
    let acc = 0;
    for (const tier of ETCH_TIERS) {
        acc += tier.weight;
        if (r < acc) return tier.quality;
    }
    return 6;
}

export const nextEtchPity = (pityBefore: number, quality: EtchQuality): number =>
    quality >= ETCH_PITY_MIN_QUALITY ? 0 : Math.max(0, Math.trunc(pityBefore)) + 1;

export function rollAlwaysCast(random: () => number): string {
    return ALWAYS_CAST_POOL[Math.floor(clampRoll(random) * ALWAYS_CAST_POOL.length)];
}

/** Roll all barrel attributes for a given quality per docs/plan/45-programmable-barrel.md section 2. */
export function rollEtchedStats(quality: EtchQuality, random: () => number): EtchedStats {
    const tier = ETCH_TIERS[quality - 1];
    const capacity = rollTriInt(tier.capacity, random);
    const shuffle = clampRoll(random) < tier.shuffleRate;

    // Shuffle barrels compensate by rolling delay, recharge and mana one tier higher (or better half at VI).
    const compTier = shuffle && quality < 6 ? ETCH_TIERS[quality] : tier;
    const delayRange = shuffle && quality === 6 ? TIER_6_SHUFFLE_COMP.delay : compTier.delay;
    const rechargeRange = shuffle && quality === 6 ? TIER_6_SHUFFLE_COMP.recharge : compTier.recharge;
    const manaMaxRange = shuffle && quality === 6 ? TIER_6_SHUFFLE_COMP.manaMax : compTier.manaMax;
    const manaRegenRange = shuffle && quality === 6 ? TIER_6_SHUFFLE_COMP.manaRegen : compTier.manaRegen;

    const delay = rollTriInt(delayRange, random);
    const recharge = rollTriInt(rechargeRange, random);
    let manaMax = rollTriInt(manaMaxRange, random);
    let manaRegen = rollTriFloat(manaRegenRange, random);

    // Mana profile: 80% normal, 10% fast-charge (/3 max, *1.6 regen), 10% slow-charge (*3 max, /2 regen).
    const manaRoll = clampRoll(random);
    if (manaRoll < 0.10) {
        manaMax = Math.max(1, Math.round(manaMax / 3));
        manaRegen = round2(manaRegen * 1.6);
    } else if (manaRoll < 0.20) {
        manaMax = Math.round(manaMax * 3);
        manaRegen = round2(manaRegen / 2);
    }

    // Casts per round: 1 (65%), 2 (20%), 3 (10%), 4 (5%).
    const castsRoll = clampRoll(random);
    const casts = castsRoll < 0.65 ? 1 : castsRoll < 0.85 ? 2 : castsRoll < 0.95 ? 3 : 4;

    // Spread: -5 to 10 deg, concentrated around 0 deg.
    const spreadRaw = Math.round(rollSkewedTri(-5, 0, 10, random));
    const spread = spreadRaw === 0 ? 0 : Math.min(10, Math.max(-5, spreadRaw));

    // Speed multiplier: 96% in [0.8, 1.2], 2% in [1, 2], 2% in [0.5, 1].
    const speedRoll = clampRoll(random);
    const speed = speedRoll < 0.96
        ? rollTriFloat([0.8, 1.2], random)
        : speedRoll < 0.98
            ? rollTriFloat([1, 2], random)
            : rollTriFloat([0.5, 1], random);

    const hasAlways = clampRoll(random) < tier.alwaysRate;
    const always = hasAlways ? rollAlwaysCast(random) : undefined;

    return {
        capacity,
        shuffle,
        casts,
        delay,
        recharge,
        manaMax,
        manaRegen,
        spread,
        speed,
        ...(always !== undefined ? { always } : {}),
    };
}

/** Convenience helper for one etch roll with pity update. */
export function etchBarrel(
    pityBefore: number,
    random: () => number,
): { readonly quality: EtchQuality; readonly stats: EtchedStats; readonly pityAfter: number } {
    const quality = rollEtchQuality(pityBefore, random);
    return {
        quality,
        stats: rollEtchedStats(quality, random),
        pityAfter: nextEtchPity(pityBefore, quality),
    };
}

/** Reforge keeps quality and rerolls all attributes. */
export const reforgeEtchedStats = (quality: EtchQuality, random: () => number): EtchedStats =>
    rollEtchedStats(quality, random);

export const canMergeQuality = (quality: EtchQuality): boolean => quality < 6;

/** Merge 3 barrels of the same quality into 1 barrel one tier higher with freshly rolled stats. */
export function mergeEtchedBarrel(
    quality: EtchQuality,
    random: () => number,
): { readonly quality: EtchQuality; readonly stats: EtchedStats } | null {
    if (quality >= 6) return null;
    const next = (quality + 1) as EtchQuality;
    return { quality: next, stats: rollEtchedStats(next, random) };
}

/** Normalize stored `pending_stats` (legacy single object or new array) into a non-empty list, or undefined. */
export function normalizePendingEtchStats(raw: unknown): EtchedStats[] | undefined {
    if (raw === null || raw === undefined) return undefined;
    if (Array.isArray(raw)) return raw.length > 0 ? (raw as EtchedStats[]) : undefined;
    if (typeof raw === "object") return [raw as EtchedStats];
    return undefined;
}

/** Relative within-tier stat score used to keep stronger barrels as remainders in batch merge and rank reforge picks. */
export function etchedStatsScore(quality: EtchQuality, stats: EtchedStats): number {
    const tier = ETCH_TIERS[quality - 1];
    const norm = (val: number, [min, max]: Range, lowerIsBetter = false): number => {
        // Slow and fast charging barrels leave the ranges of their tier: a tripled maximum must not outweigh all the rest.
        const t = Math.min(1, Math.max(0, (val - min) / (max - min)));
        return lowerIsBetter ? 1 - t : t;
    };
    const cap = norm(stats.capacity, tier.capacity);
    const delay = norm(stats.delay, tier.delay, true);
    const recharge = norm(stats.recharge, tier.recharge, true);
    const manaMax = norm(stats.manaMax, tier.manaMax);
    const manaRegen = norm(stats.manaRegen, tier.manaRegen);
    const spread = norm(stats.spread, [-5, 10], true);
    const speed = norm(stats.speed, [0.5, 2.0]);
    const casts = (stats.casts - 1) / 3;
    const orderBonus = stats.shuffle ? 0 : 0.85;
    const alwaysBonus = stats.always ? 0.9 : 0;
    return cap * 2.2 + manaRegen * 1.8 + delay * 1.4 + recharge * 1.4 + manaMax * 1.0
        + casts * 0.4 + spread * 0.3 + speed * 0.2 + orderBonus + alwaysBonus;
}

export interface EtchBatchMergeGroup<T extends { readonly id: string; readonly quality: EtchQuality; readonly stats: EtchedStats }> {
    readonly fromQuality: EtchQuality;
    readonly toQuality: EtchQuality;
    readonly consume: readonly T[];
    readonly mergeCount: number;
}

export interface EtchBatchMergePlan<T extends { readonly id: string; readonly quality: EtchQuality; readonly stats: EtchedStats }> {
    readonly groups: readonly EtchBatchMergeGroup<T>[];
    readonly remainder: readonly T[];
    readonly totalConsumed: number;
    readonly totalCreated: number;
}

/**
 * Group eligible `< 6` barrels by quality into complete triples.
 * Within each quality, lower-scoring barrels are consumed first so stronger remainders stay intact.
 */
export function planEtchBatchMerge<T extends { readonly id: string; readonly quality: EtchQuality; readonly stats: EtchedStats }>(
    eligible: readonly T[],
): EtchBatchMergePlan<T> {
    const byQuality = new Map<EtchQuality, T[]>();
    for (const item of eligible) {
        if (!canMergeQuality(item.quality)) continue;
        let bucket = byQuality.get(item.quality);
        if (!bucket) {
            bucket = [];
            byQuality.set(item.quality, bucket);
        }
        bucket.push(item);
    }

    const groups: EtchBatchMergeGroup<T>[] = [];
    const remainder: T[] = [];
    let totalConsumed = 0;
    let totalCreated = 0;

    for (let q = 1 as EtchQuality; q <= 5; q = (q + 1) as EtchQuality) {
        const list = byQuality.get(q);
        if (!list?.length) continue;
        list.sort((a, b) => {
            const diff = etchedStatsScore(q, a.stats) - etchedStatsScore(q, b.stats);
            if (Math.abs(diff) > 1e-9) return diff;
            return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
        const mergeCount = Math.floor(list.length / ETCH_MERGE_COUNT);
        const consumeCount = mergeCount * ETCH_MERGE_COUNT;
        if (mergeCount > 0) {
            groups.push({
                fromQuality: q,
                toQuality: (q + 1) as EtchQuality,
                consume: list.slice(0, consumeCount),
                mergeCount,
            });
            totalConsumed += consumeCount;
            totalCreated += mergeCount;
        }
        for (let i = consumeCount; i < list.length; i++) remainder.push(list[i]);
    }

    return { groups, remainder, totalConsumed, totalCreated };
}

/** Success rate of inscribing a barrel by rarity (Common 95% down to Super 25%). */
export function inscribeRate(rarity: Rarity): number {
    return INSCRIBE_RATES[rarity] ?? 0.25;
}

/** Roll inscription outcome for a barrel (including Weapon Case limited barrels). */
export function rollInscription(
    rarity: Rarity,
    random: () => number,
): { success: boolean; lost: boolean; variant?: CircuitVariant } {
    if (clampRoll(random) >= inscribeRate(rarity)) {
        const lost = clampRoll(random) < INSCRIBE_FAIL_LOSE_RATE;
        return { success: false, lost };
    }
    const v = clampRoll(random);
    let acc = 0;
    let variant: CircuitVariant | undefined;
    for (const key of INSCRIBE_VARIANT_ORDER) {
        acc = round2(acc + INSCRIBE_VARIANT_RATES[key]);
        if (v < acc) {
            variant = key;
            break;
        }
    }
    return variant ? { success: true, lost: false, variant } : { success: true, lost: false };
}
