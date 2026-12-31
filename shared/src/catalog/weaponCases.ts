import type { LocalizedText } from "./i18n";
import { STANDARD_WEAPONS, type Rarity, type WeaponId } from "./weapons";

/** Limited weapon IDs exclusive to CS-style Weapon Cases (Primal Arsenal Case I). */
export const CASE_1_WEAPON_IDS = [
    "frostshard",
    "voltpulse",
    "pyrocore",
    "hydrojet",
    "quakeround",
    "briarneedle",
    "galereaver",
] as const satisfies readonly WeaponId[];

export type CaseWeaponId = (typeof CASE_1_WEAPON_IDS)[number];
export type WeaponCaseId = "primal_arsenal_1";
export type CaseOpenCount = 1 | 10;

export const CASE_OPEN_VOUCHER_COST = 5;
export const CASE_GOLD_BASE_RATE = 0.08;
export const CASE_GOLD_SOFT_PITY_RATES: Readonly<Record<number, number>> = {
    8: 0.25,
    9: 0.55,
    10: 1,
};
export const CASE_GOLD_HARD_PITY = 10;
export const CASE_GOLD_UP_RATE = 0.75;

/** Non-gold outcome distribution (conditional weights summing to 0.92 of raw roll). */
export const CASE_RED_STD_SUPER_RATE = 0.07;
export const CASE_PURPLE_STD_ULTRA_RATE = 0.20;
export const CASE_BLUE_STD_MYTHIC_RATE = 0.65;
export const CASE_BLUE_MYTHIC_QTY = 3;

export const CASE_STATTRAK_RATE = 0.10;
export const CASE_TRADEUP_INPUT_COUNT = 3;
export const CASE_DISMANTLE_ALLOY = 30_000;

export const CASE_SUPER_RARITY: Rarity = 7;
export const CASE_ULTRA_RARITY: Rarity = 6;
export const CASE_MYTHIC_RARITY: Rarity = 5;

export type WearTierId = "fn" | "mw" | "ft" | "ww" | "bs";

export interface WearTierDef {
    readonly id: WearTierId;
    /** 1..5 visual code packed into StyleFlags (0 = no wear / standard weapon). */
    readonly code: 1 | 2 | 3 | 4 | 5;
    readonly name: LocalizedText;
    readonly shortName: LocalizedText;
    readonly min: number;
    readonly max: number;
    readonly weight: number;
    readonly color: string;
}

export const WEAR_TIERS: readonly WearTierDef[] = [
    {
        id: "fn",
        code: 1,
        name: { zh: "崭新出厂", en: "Factory New" },
        shortName: { zh: "崭新", en: "FN" },
        min: 0.00,
        max: 0.07,
        weight: 0.08,
        color: "#ffd84d",
    },
    {
        id: "mw",
        code: 2,
        name: { zh: "略有磨损", en: "Minimal Wear" },
        shortName: { zh: "略磨", en: "MW" },
        min: 0.07,
        max: 0.15,
        weight: 0.17,
        color: "#4ce89f",
    },
    {
        id: "ft",
        code: 3,
        name: { zh: "久经沙场", en: "Field-Tested" },
        shortName: { zh: "久经", en: "FT" },
        min: 0.15,
        max: 0.38,
        weight: 0.40,
        color: "#4cc9ff",
    },
    {
        id: "ww",
        code: 4,
        name: { zh: "破损不堪", en: "Well-Worn" },
        shortName: { zh: "破损", en: "WW" },
        min: 0.38,
        max: 0.45,
        weight: 0.15,
        color: "#c28bff",
    },
    {
        id: "bs",
        code: 5,
        name: { zh: "战痕累累", en: "Battle-Scarred" },
        shortName: { zh: "战痕", en: "BS" },
        min: 0.45,
        max: 1.00,
        weight: 0.20,
        color: "#9aa6b5",
    },
] as const;

export const WEAR_TIER_BY_ID: Readonly<Record<WearTierId, WearTierDef>> = Object.fromEntries(
    WEAR_TIERS.map((tier) => [tier.id, tier]),
) as Readonly<Record<WearTierId, WearTierDef>>;

export const WEAR_TIER_BY_CODE: Readonly<Record<1 | 2 | 3 | 4 | 5, WearTierDef>> = Object.fromEntries(
    WEAR_TIERS.map((tier) => [tier.code, tier]),
) as Readonly<Record<1 | 2 | 3 | 4 | 5, WearTierDef>>;

export interface WeaponCaseDef {
    readonly id: WeaponCaseId;
    readonly name: LocalizedText;
    readonly subtitle: LocalizedText;
    readonly lore: LocalizedText;
    readonly voucherCost: number;
    readonly featuredWeapons: readonly CaseWeaponId[];
}

export const WEAPON_CASES: readonly WeaponCaseDef[] = [
    {
        id: "primal_arsenal_1",
        name: { zh: "原初军火箱 · Ⅰ号", en: "Primal Arsenal Case I" },
        subtitle: { zh: "原炉外廊 · 封存军械", en: "First Forge · Sealed Ordnance" },
        lore: {
            zh: "原炉停火前由试射廊封存的七元素制式炮管。启封之日，每门炮管的淬火成色与战绩铭文就此落定，随原炉余火重归战列。",
            en: "Seven elemental service barrels sealed in the First Forge proof hall before the cold shutdown. Upon unsealing, each barrel's temper finish and service mark are set for the front.",
        },
        voucherCost: CASE_OPEN_VOUCHER_COST,
        featuredWeapons: CASE_1_WEAPON_IDS,
    },
] as const;

export const WEAPON_CASE_BY_ID: Readonly<Record<WeaponCaseId, WeaponCaseDef>> = Object.fromEntries(
    WEAPON_CASES.map((c) => [c.id, c]),
) as Readonly<Record<WeaponCaseId, WeaponCaseDef>>;

export function isCaseWeaponId(kind: string): kind is CaseWeaponId {
    return (CASE_1_WEAPON_IDS as readonly string[]).includes(kind);
}

/** Clamp float wear into `[0.000001, 0.999999]` rounded to 6 decimal places. */
export function clampWear(wear: number): number {
    if (!Number.isFinite(wear)) return 0.25;
    const clamped = Math.max(0.000001, Math.min(0.999999, wear));
    return Math.round(clamped * 1_000_000) / 1_000_000;
}

export function formatWearFloat(wear: number): string {
    return clampWear(wear).toFixed(6);
}

export function wearTierOf(wear: number): WearTierDef {
    const w = clampWear(wear);
    for (const tier of WEAR_TIERS) {
        if (w < tier.max) return tier;
    }
    return WEAR_TIERS[WEAR_TIERS.length - 1];
}

export function wearVisualCode(wear?: number): 0 | 1 | 2 | 3 | 4 | 5 {
    if (typeof wear !== "number" || !Number.isFinite(wear)) return 0;
    return wearTierOf(wear).code;
}

/**
 * Piecewise continuous quality curve `q in [0, 1]` matching CS wear tiers:
 * - BS (0.45..1.00): 1.05x .. 1.106x combined DPS
 * - WW (0.38..0.45): 1.106x .. 1.161x
 * - FT (0.15..0.38): 1.161x .. 1.244x
 * - MW (0.07..0.15): 1.244x .. 1.312x
 * - FN (0.00..0.07): 1.312x .. 1.404x
 */
const WEAR_CURVE_KNOTS: readonly (readonly [wear: number, q: number])[] = [
    [0.00, 1.000],
    [0.07, 0.750],
    [0.15, 0.560],
    [0.38, 0.325],
    [0.45, 0.165],
    [1.00, 0.000],
];

export function wearQuality(wear: number): number {
    const w = clampWear(wear);
    for (let i = 0; i < WEAR_CURVE_KNOTS.length - 1; i++) {
        const [w0, q0] = WEAR_CURVE_KNOTS[i];
        const [w1, q1] = WEAR_CURVE_KNOTS[i + 1];
        if (w <= w1) {
            const t = (w - w0) / Math.max(1e-9, w1 - w0);
            return q0 + (q1 - q0) * t;
        }
    }
    return 0;
}

export interface WearStatMultipliers {
    /** Applied to both weapon damage and penetration (1.04x .. 1.30x). */
    readonly damageMul: number;
    /** Fire-rate multiplier (`reload /= reloadRateMul`, 1.01x .. 1.08x). */
    readonly reloadRateMul: number;
    /** Combined effective DPS multiplier (`damageMul * reloadRateMul`, 1.05x .. 1.404x). */
    readonly dpsMul: number;
}

export function wearStatMultipliers(wear?: number): WearStatMultipliers {
    if (typeof wear !== "number" || !Number.isFinite(wear)) {
        return { damageMul: 1, reloadRateMul: 1, dpsMul: 1 };
    }
    const q = wearQuality(wear);
    const damageMul = Math.round((1.04 + 0.26 * q) * 10000) / 10000;
    const reloadRateMul = Math.round((1.01 + 0.07 * q) * 10000) / 10000;
    const dpsMul = Math.round(damageMul * reloadRateMul * 10000) / 10000;
    return { damageMul, reloadRateMul, dpsMul };
}

function clampRoll(roll: () => number): number {
    const r = roll();
    if (!Number.isFinite(r) || r < 0) return 0;
    return r >= 1 ? 0.999999999999 : r;
}

function pickUniform<T>(items: readonly T[], roll: () => number): T {
    if (!items.length) throw new Error("Cannot pick from empty pool");
    return items[Math.floor(clampRoll(roll) * items.length)];
}

/** Roll a CS wear float using weighted tier probabilities (8% FN / 17% MW / 40% FT / 15% WW / 20% BS). */
export function rollCaseWear(roll: () => number): number {
    const r = clampRoll(roll);
    let acc = 0;
    let chosen = WEAR_TIERS[WEAR_TIERS.length - 1];
    for (const tier of WEAR_TIERS) {
        acc += tier.weight;
        if (r < acc) {
            chosen = tier;
            break;
        }
    }
    const span = chosen.max - chosen.min;
    return clampWear(chosen.min + clampRoll(roll) * span);
}

/** Gold drop probability on case index `1..10` (`casePityBefore + 1`). */
export function caseGoldProbability(casePityBefore: number): number {
    const idx = Math.max(1, Math.trunc(casePityBefore) + 1);
    if (idx >= CASE_GOLD_HARD_PITY) return 1;
    return CASE_GOLD_SOFT_PITY_RATES[idx] ?? CASE_GOLD_BASE_RATE;
}

/** Predict and compute CS Trade-Up output wear from 3 input floats (`avg * 0.80 ± 0.008`). */
export function previewTradeUpWear(wears: readonly number[]): { readonly minWear: number; readonly maxWear: number; readonly avgWear: number } {
    const avg = wears.length ? wears.reduce((s, w) => s + clampWear(w), 0) / wears.length : 0.25;
    const base = avg * 0.80;
    return {
        avgWear: clampWear(avg),
        minWear: clampWear(base - 0.008),
        maxWear: clampWear(base + 0.008),
    };
}

export function previewTradeUpStatTrakChance(statTrakFlags: readonly boolean[]): number {
    if (!statTrakFlags.length) return CASE_STATTRAK_RATE;
    const stCount = statTrakFlags.filter(Boolean).length;
    if (stCount >= statTrakFlags.length) return 1;
    return Math.max(CASE_STATTRAK_RATE, Math.round((stCount / statTrakFlags.length) * 100) / 100);
}

export function rollTradeUpWear(wears: readonly number[], roll: () => number): number {
    const { minWear, maxWear } = previewTradeUpWear(wears);
    return clampWear(minWear + clampRoll(roll) * (maxWear - minWear));
}

export type CaseDropTier = "gold" | "red" | "purple" | "blue";

export interface CaseOpenResultItem {
    readonly caseId: WeaponCaseId;
    readonly tier: CaseDropTier;
    /** `true` when this Gold drop is one of the 7 Case Limited weapons (vs off-banner regular Super). */
    readonly isLimited: boolean;
    readonly weapon: WeaponId;
    readonly rarity: Rarity;
    readonly qty: number;
    /** Assigned server-side when persisted to `weapon_instances`. */
    readonly instanceId?: string;
    readonly wear?: number;
    readonly statTrak?: boolean;
    readonly pityAfter: number;
    readonly guaranteedAfter: boolean;
}

export interface CaseHistoryEntry extends CaseOpenResultItem {
    readonly source: "open" | "tradeup";
    readonly time: number;
}

export interface CasePityState {
    casePity: number;
    caseGuaranteed: boolean;
    caseTotal: number;
}

/**
 * Pure deterministic CS Case settlement for `count` (`1` or `10`) cases.
 * Advances `state` in place using injected CSPRNG `roll()` in `[0, 1)`.
 */
export function settleCaseBatch(
    caseId: WeaponCaseId,
    count: CaseOpenCount,
    state: CasePityState,
    roll: () => number,
    standardPool: readonly WeaponId[] = STANDARD_WEAPONS.map((w) => w.id),
): CaseOpenResultItem[] {
    const def = WEAPON_CASE_BY_ID[caseId];
    if (!def) throw new Error(`Unknown weapon case: ${String(caseId)}`);
    const results: CaseOpenResultItem[] = [];

    for (let i = 0; i < count; i++) {
        const goldRate = caseGoldProbability(state.casePity);
        const tierRoll = clampRoll(roll);
        state.caseTotal += 1;

        if (tierRoll < goldRate) {
            state.casePity = 0;
            const winUp = state.caseGuaranteed || clampRoll(roll) < CASE_GOLD_UP_RATE;
            if (winUp) {
                state.caseGuaranteed = false;
                const weapon = pickUniform(def.featuredWeapons, roll);
                const wear = rollCaseWear(roll);
                const statTrak = clampRoll(roll) < CASE_STATTRAK_RATE;
                results.push({
                    caseId,
                    tier: "gold",
                    isLimited: true,
                    weapon,
                    rarity: CASE_SUPER_RARITY,
                    qty: 1,
                    wear,
                    statTrak,
                    pityAfter: 0,
                    guaranteedAfter: false,
                });
            } else {
                state.caseGuaranteed = true;
                const weapon = pickUniform(standardPool, roll);
                results.push({
                    caseId,
                    tier: "gold",
                    isLimited: false,
                    weapon,
                    rarity: CASE_SUPER_RARITY,
                    qty: 1,
                    pityAfter: 0,
                    guaranteedAfter: true,
                });
            }
            continue;
        }

        state.casePity += 1;
        // Scale remaining [goldRate, 1) uniformly across Red (7) / Purple (20) / Blue (65) = 92 total non-gold weight.
        const rem = Math.max(1e-9, 1 - goldRate);
        const norm = (tierRoll - goldRate) / rem;
        const nonGoldTotal = CASE_RED_STD_SUPER_RATE + CASE_PURPLE_STD_ULTRA_RATE + CASE_BLUE_STD_MYTHIC_RATE;
        const redCut = CASE_RED_STD_SUPER_RATE / nonGoldTotal;
        const purpleCut = (CASE_RED_STD_SUPER_RATE + CASE_PURPLE_STD_ULTRA_RATE) / nonGoldTotal;

        const weapon = pickUniform(standardPool, roll);
        if (norm < redCut) {
            results.push({
                caseId,
                tier: "red",
                isLimited: false,
                weapon,
                rarity: CASE_SUPER_RARITY,
                qty: 1,
                pityAfter: state.casePity,
                guaranteedAfter: state.caseGuaranteed,
            });
        } else if (norm < purpleCut) {
            results.push({
                caseId,
                tier: "purple",
                isLimited: false,
                weapon,
                rarity: CASE_ULTRA_RARITY,
                qty: 1,
                pityAfter: state.casePity,
                guaranteedAfter: state.caseGuaranteed,
            });
        } else {
            results.push({
                caseId,
                tier: "blue",
                isLimited: false,
                weapon,
                rarity: CASE_MYTHIC_RARITY,
                qty: CASE_BLUE_MYTHIC_QTY,
                pityAfter: state.casePity,
                guaranteedAfter: state.caseGuaranteed,
            });
        }
    }

    return results;
}

export function settleCaseTradeUp(
    caseId: WeaponCaseId,
    inputs: readonly { readonly wear: number; readonly statTrak: boolean }[],
    roll: () => number,
): { readonly weapon: CaseWeaponId; readonly wear: number; readonly statTrak: boolean } {
    const def = WEAPON_CASE_BY_ID[caseId];
    if (!def) throw new Error(`Unknown weapon case: ${String(caseId)}`);
    if (inputs.length !== CASE_TRADEUP_INPUT_COUNT) {
        throw new Error(`Trade-up requires exactly ${CASE_TRADEUP_INPUT_COUNT} inputs`);
    }
    const weapon = pickUniform(def.featuredWeapons, roll);
    const wear = rollTradeUpWear(inputs.map((x) => x.wear), roll);
    const stChance = previewTradeUpStatTrakChance(inputs.map((x) => x.statTrak));
    const statTrak = stChance >= 1 ? true : clampRoll(roll) < stChance;
    return { weapon, wear, statTrak };
}
