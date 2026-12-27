import type { WeaponId } from "./weapons";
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
    craft: { cost: 5, rates: [64, 32, 20, 12, 8, 6, 4], pity: 0, minLoss: 1, maxLoss: 4 },
    absorb: [1, 2, 4, 10, 40, 200, 1000, 5000],
    xpPerAlloy: 25,
    // Alloy levels core units only while the account owns one of this level (#93).
    alloyUpgradeLevel: DEFAULT_TANK_LEVEL,
    dailyAlloy: 100,
    corePrice: 150,
    barrelPrice: 5,
    maxUnits: 3,
    starterAlloy: 200,
    starterBarrels: { cannon: 2, gunner: 4, sniper: 1, dronebay: 1, autoturret: 1 } satisfies Partial<Record<WeaponId, number>>,
} as const;

/** Whether an account with these core units may spend Alloy on XP. */
export function alloyUpgradesUnlocked(cores: readonly { readonly level: number }[]): boolean {
    return cores.some(({ level }) => level >= ECONOMY.alloyUpgradeLevel);
}

export function craftRate(rarity: number, failures: number): number {
    const { rates, pity } = ECONOMY.craft;
    return Math.min(100, rates[rarity] + failures * pity);
}

/** Settle a single source stack. Only failed rounds contribute to lost. */
export function craftBarrels(rarity: number, count: number, pity: number, all: boolean, roll: () => number) {
    const { cost, minLoss, maxLoss } = ECONOMY.craft;
    let successes = 0, lost = 0;
    while (count >= cost) {
        if (roll() < craftRate(rarity, pity) / 100) {
            count -= cost;
            successes++;
            pity = 0;
        } else {
            const loss = minLoss + Math.floor(roll() * (maxLoss - minLoss + 1));
            count -= loss;
            lost += loss;
            pity++;
        }
        if (!all) break;
    }
    return { count, pity, successes, lost };
}
