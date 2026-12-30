import type { BarrelStack } from "../account";
import type { Rarity, WeaponId } from "./weapons";
import { EXPEDITION } from "./expedition";
import { combatLevel, DEFAULT_TANK_LEVEL } from "./multipliers";
import { talentEffects } from "./talentTree";

const curve = { factor: .078, growth: 1.05 };

export function xpToNext(level: number): number {
    const n = 2 * level;
    const sum = Math.floor(n * curve.growth ** (n - 1)) + Math.floor((n + 1) * curve.growth ** n);
    return Math.round(Number((20 * curve.factor * sum).toPrecision(2)));
}

export function xpToLevel(level: number): number {
    let xp = 0;
    for (let l = 1; l < level; l++) xp += xpToNext(l);
    return xp;
}

type Progress = { level: number; xp: number };

/** A unit arriving at 45 joins the account with its surplus. */
export function advanceXp(unit: Progress, amount: number, shared?: Progress): Progress {
    let level = unit.level;
    let xp = unit.xp + amount;
    for (;;) {
        const need = xpToNext(level);
        if (xp < need) return { level, xp };
        xp -= need;
        if (++level === DEFAULT_TANK_LEVEL && shared) {
            level = shared.level;
            xp += shared.xp;
        }
    }
}

export function alloyToNext({ level, xp }: Progress): number {
    // A unit from before the curve changed can already have the required XP.
    return Math.max(0, Math.ceil((xpToNext(level) - xp) / ECONOMY.xpPerAlloy));
}

export function levelCap(max: number, level: number): number {
    return Math.round(max * (0.32 + 0.68 * (combatLevel(level) - 1) / (DEFAULT_TANK_LEVEL - 1)));
}

export function functionPlaces(level: number, talents?: Iterable<string>): number {
    const base = level >= 30 ? 3 : level >= 15 ? 2 : 1;
    if (!talents || typeof talents === "string" || typeof (talents as Iterable<string>)[Symbol.iterator] !== "function") return base;
    return base + (talentEffects(talents).rules.expansion?.extra ?? 0);
}

/**
 * Exact rational denominator for sub-Alloy accumulation (`1 Alloy = 47,355,000 sub-units`),
 * chosen so every rarity `0..7` along the craft expectation curve anchored at `Legendary (4) = 1 Alloy`
 * is an exact integer number of sub-units with zero floating-point drift.
 */
export const ALLOY_SUB_SCALE = 47_355_000;

/** Rarity index of Super barrels (the only rarity eligible for Essence conversion). */
export const SUPER_CONVERT_RARITY: Rarity = 7;

const ABSORB_SUB_UNITS = [
    2_048,             // Common (0):    1 / 23,122.55859375 Alloy
    13_120,            // Unusual (1):   1 / 3,609.375 Alloy       (×6.40625, 64%)
    135_300,           // Rare (2):      1 / 350 Alloy             (×10.3125, 32%)
    2_029_500,         // Epic (3):      3 / 70 Alloy              (×15,      20%)
    47_355_000,        // Legendary (4): 1 Alloy (baseline)        (×70/3,    12%)
    1_598_231_250,     // Mythic (5):    33.75 Alloy               (×33.75,   8%)
    70_588_546_875,    // Ultra (6):     1,490.625 Alloy           (×265/6,   6%)
    4_588_255_546_875, // Super (7):     96,890.625 Alloy          (×65,      4%)
] as const;

export const ECONOMY = {
    curve,
    targetHours: { level45: [4, 6], perSuper: [80, 120] },
    pace: { travel: 8, minLevel: [1, 5, 10, 20, 30, 45, 45] },
    expedition: EXPEDITION,
    power: {
        level: 0.4, functionPiece: 3,
        // Rated barrel points at the largest Common and the smallest/largest Super budgets.
        // Leave room for 0–3 function pieces within 5% of the old full-build scores.
        calibration: [[40, 40], [26, 81.5], [40, 148]],
    },
    pvp: { kill: 10, minFactor: 0.5, maxFactor: 2, dailyCap: 300, repeatMinutes: 10 },
    craft: {
        cost: 5, rates: [64, 32, 20, 12, 8, 6, 4], pity: 0, minLoss: 1, maxLoss: 4,
        keep: 10, // One loadout can mount up to ten pieces.
    },
    absorbSub: ABSORB_SUB_UNITS,
    absorb: [
        ABSORB_SUB_UNITS[0] / ALLOY_SUB_SCALE,
        ABSORB_SUB_UNITS[1] / ALLOY_SUB_SCALE,
        ABSORB_SUB_UNITS[2] / ALLOY_SUB_SCALE,
        ABSORB_SUB_UNITS[3] / ALLOY_SUB_SCALE,
        1,
        33.75,
        1490.625,
        96890.625,
    ],
    /** Essence yielded per converted Super barrel (`rarity === 7` only). */
    superConvert: 1,
    xpPerAlloy: 25,
    // Alloy levels core units only while the account owns one of this level (#93).
    alloyUpgradeLevel: DEFAULT_TANK_LEVEL,
    dailyAlloy: 100,
    corePrice: 150,
    barrelPrice: 5,
    maxUnits: 1,
    starterAlloy: 200,
    starterBarrels: { cannon: 2, gunner: 4, sniper: 1, dronebay: 1, autoturret: 1 } satisfies Partial<Record<WeaponId, number>>,
} as const;

/** Exact sub-Alloy units yielded by absorbing `stacks`. */
export function absorbSubUnits(stacks: readonly { readonly rarity: number; readonly count: number }[]): bigint {
    let total = 0n;
    for (const { rarity, count } of stacks) {
        if (rarity >= 0 && rarity < ABSORB_SUB_UNITS.length && count > 0) {
            total += BigInt(count) * BigInt(ABSORB_SUB_UNITS[rarity]);
        }
    }
    return total;
}

/** Settles fractional sub-Alloy carry against `stacks`, returning credited whole Alloy and new sub-Alloy carry. */
export function settleAbsorbAlloy(
    currentSub: number,
    stacks: readonly { readonly rarity: number; readonly count: number }[]
): { readonly wholeAlloy: number; readonly nextSub: number; readonly exactGain: number } {
    const scale = BigInt(ALLOY_SUB_SCALE);
    const base = BigInt(Math.max(0, Math.trunc(currentSub || 0)));
    const gained = absorbSubUnits(stacks);
    const combined = base + gained;
    const wholeAlloy = Number(combined / scale);
    const nextSub = Number(combined % scale);
    const exactGain = Number(gained / scale) + Number(gained % scale) / ALLOY_SUB_SCALE;
    return { wholeAlloy, nextSub, exactGain };
}

function groupDigits(intText: string): string {
    return intText.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Formats an Alloy quantity across sub-1 fractions (`0.0000432`..`0.0429`) and large tiers (`1`..`96,890.625`). */
export function formatAlloyAmount(value: number): string {
    if (!Number.isFinite(value) || value === 0) return "0";
    const sign = value < 0 ? "-" : "";
    const abs = Math.abs(value);
    if (abs < 1) {
        const digits = Math.min(10, Math.max(3, Math.ceil(-Math.log10(abs)) + 2));
        return sign + abs.toFixed(digits).replace(/\.?0+$/, "");
    }
    const scaled = Math.round(abs * 1000);
    const whole = Math.floor(scaled / 1000);
    const frac = scaled % 1000;
    const head = groupDigits(String(whole));
    return frac ? `${sign}${head}.${String(frac).padStart(3, "0").replace(/0+$/, "")}` : `${sign}${head}`;
}

/** Formats an account's integer Alloy plus any accumulated sub-Alloy carry for the Absorb panel. */
export function formatAccountAlloy(alloy: number, alloySub = 0): string {
    const whole = Math.max(0, Math.trunc(alloy || 0));
    const sub = Math.max(0, Math.trunc(alloySub || 0));
    if (!sub) return groupDigits(String(whole));
    const rem = (sub % ALLOY_SUB_SCALE) / ALLOY_SUB_SCALE;
    if (rem <= 0) return groupDigits(String(whole));
    const remText = formatAlloyAmount(rem);
    const dot = remText.indexOf(".");
    return dot >= 0 ? `${groupDigits(String(whole))}${remText.slice(dot)}` : groupDigits(String(whole));
}

/** Whether an account with these core units may spend Alloy on XP. */
export function alloyUpgradesUnlocked(cores: readonly { readonly level: number }[]): boolean {
    return cores.some(({ level }) => level >= ECONOMY.alloyUpgradeLevel);
}

export function craftRate(rarity: number, failures: number): number {
    const { rates, pity } = ECONOMY.craft;
    return Math.min(100, rates[rarity] + failures * pity);
}

type CraftState = { count: number; pity: number; successes: number; lost: number };

function craftRound(rarity: number, state: CraftState, roll: () => number): void {
    const { cost, minLoss, maxLoss } = ECONOMY.craft;
    if (roll() < craftRate(rarity, state.pity) / 100) {
        state.count -= cost;
        state.successes++;
        state.pity = 0;
    } else {
        const loss = minLoss + Math.floor(roll() * (maxLoss - minLoss + 1));
        state.count -= loss;
        state.lost += loss;
        state.pity++;
    }
}

/** Settle a single source stack. Only failed rounds contribute to lost. */
export function craftBarrels(rarity: number, count: number, pity: number, all: boolean, roll: () => number) {
    const state = { count, pity, successes: 0, lost: 0 };
    while (state.count >= ECONOMY.craft.cost) {
        craftRound(rarity, state, roll);
        if (!all) break;
    }
    return state;
}

export function canAutoCraft(rarity: number, count: number, higher: number): boolean {
    const { rates, cost, maxLoss, keep } = ECONOMY.craft;
    return rarity < rates.length && count >= cost && count + higher - Math.max(maxLoss, cost - 1) >= keep;
}

function* craftLevels(barrels: readonly BarrelStack[]) {
    const groups = new Map<WeaponId, BarrelStack[]>();
    for (const stack of barrels) {
        let levels = groups.get(stack.kind);
        if (!levels) groups.set(stack.kind, levels = []);
        levels[stack.rarity] = stack;
    }
    for (const [kind, levels] of groups) {
        let higher = levels.reduce((sum, stack) => sum + stack.count, 0);
        // Empty tiers can receive barrels too, including the final, uncraftable tier.
        for (let r = 0; r <= ECONOMY.craft.rates.length; r++) {
            const { count = 0, pity = 0 } = levels[r] ?? {};
            higher -= count;
            yield { kind, rarity: r as Rarity, count, pity, higher };
        }
    }
}

export function canCraftAll(barrels: readonly BarrelStack[]): boolean {
    for (const { rarity, count, higher } of craftLevels(barrels)) {
        if (canAutoCraft(rarity, count, higher)) return true;
    }
    return false;
}

export function craftAllBarrels(barrels: readonly BarrelStack[], roll: () => number) {
    const changes = [];
    let incoming = 0;
    for (const { kind, rarity, count, pity, higher } of craftLevels(barrels)) {
        const state = { count: count + incoming, pity, successes: 0, lost: 0 };
        while (canAutoCraft(rarity, state.count, higher + state.successes)) {
            craftRound(rarity, state, roll);
        }
        if (incoming || state.successes || state.lost) {
            changes.push({ kind, rarity, ...state, delta: state.count - count });
        }
        incoming = state.successes;
    }
    return changes;
}
