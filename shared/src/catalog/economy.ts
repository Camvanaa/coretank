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
