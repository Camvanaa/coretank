import type { WeaponId } from "./weapons";
import { EXPEDITION } from "./expedition";

const curve = { base: 52, growth: 1.13, ease: [0.2, 0.35, 0.5, 0.65, 0.8] };

export const LEVELS = Array.from({ length: 45 }, (_, i) => {
    const level = i + 1;
    const ease = curve.ease[i] ?? 1;
    return {
        level,
        xp: level === 45 ? 0 : Number((curve.base * curve.growth ** i * ease).toPrecision(2)),
        points: level <= 28 ? i : 18 + Math.floor(level / 3),
        fpRatio: 0.4 + 0.6 * i / 44,
    };
});

export function levelCap(max: number, level: number): number {
    return Math.round(max * LEVELS[level - 1].fpRatio);
}

export const ECONOMY = {
    curve,
    targetHours: { level45: [4, 6], perSuper: [80, 120] },
    // What the economy simulation assumes of a solo player, by mob rarity up to Mythic: seconds per kill with travel
    // and pickup, and the core unit level needed. Mythic is measured in the zone server (docs/plan/13-economy.md).
    pace: { killSeconds: [10, 10, 10, 10, 10, 70], minLevel: [1, 5, 10, 20, 30, 45] },
    expedition: EXPEDITION,
    power: { level: 2, factor: 1.08, noviceLevel: 30, noviceRarity: 4 },
    pvp: { ffaKill: 10, minFactor: 0.5, maxFactor: 2, teamWin: 50, dailyCap: 300, repeatMinutes: 10, minMatchShare: 0.5 },
    levels: LEVELS,
    craft: { cost: 5, rates: [64, 38, 28, 22, 17, 14, 11], pity: 0, minLoss: 1, maxLoss: 4 },
    absorb: [1, 2, 4, 10, 40, 200, 1000, 5000],
    xpPerAlloy: 25,
    // Alloy levels core units only while the account owns one of this level (#93).
    alloyUpgradeLevel: 45,
    talentChange: 50,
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
