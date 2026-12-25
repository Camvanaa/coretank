import { RARITIES, type Rarity } from "../../../shared/src";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { rarityTextColor } from "../ui/components/barrelCell";

export interface BountyTier {
    readonly from: number;
    readonly count: number;
    readonly rarities: Readonly<Record<number, number>>;
}

export interface BountyBarState {
    readonly tier: number;
    readonly color: string;
    readonly progress: number;
    readonly nextThreshold: number | null;
}

export function isColosseum(gamemode: string): boolean {
    return gamemode === "colosseum" || gamemode === "expedition/colosseum";
}

export function isSoloZone(zoneId: string): boolean {
    return EXPEDITION.solo.includes(zoneId);
}

/** 1-based bounty tier for a Colosseum score, or 0 below the first threshold. */
export function bountyTier(score: number, tiers: readonly BountyTier[] = EXPEDITION.colosseum.tiers): number {
    if (!Number.isFinite(score) || score < 0) return 0;
    let tier = 0;
    for (const def of tiers) {
        if (score >= def.from) tier++;
        else break;
    }
    return tier;
}

/** The most frequent rarity of a bounty tier, on a tie the higher one; none below the first threshold. */
function tierRarity(tier: number, tiers: readonly BountyTier[]): Rarity | undefined {
    const def = tier > 0 ? tiers[tier - 1] : undefined;
    if (!def) return undefined;
    let bestRarity = -1;
    let bestShare = -1;
    for (const [key, share] of Object.entries(def.rarities)) {
        const rarity = Number(key);
        if (share > bestShare || (share === bestShare && rarity > bestRarity)) {
            bestShare = share;
            bestRarity = rarity;
        }
    }
    return bestRarity as Rarity;
}

/** Colour of a bounty tier: that of its most frequent rarity, or white below the first threshold. */
export function bountyTierColor(tier: number, tiers: readonly BountyTier[] = EXPEDITION.colosseum.tiers): string {
    const rarity = tierRarity(tier, tiers);
    return rarity === undefined ? "#ffffff" : RARITIES[rarity].color;
}

/** The same for text on a dark panel, where deep colours would be hard to read. */
export function bountyTierTextColor(tier: number): string {
    const rarity = tierRarity(tier, EXPEDITION.colosseum.tiers);
    return rarity === undefined ? "#ffffff" : rarityTextColor(rarity);
}

/** Colour for a raw Colosseum score via its bounty tier. */
export function bountyScoreColor(score: number, tiers: readonly BountyTier[] = EXPEDITION.colosseum.tiers): string {
    return bountyTierColor(bountyTier(score, tiers), tiers);
}

/** Tier, colour, progress ratio [0, 1] towards the next threshold, and next threshold (or null at max tier). */
export function bountyBarState(score: number, tiers: readonly BountyTier[] = EXPEDITION.colosseum.tiers): BountyBarState {
    const safe = Number.isFinite(score) && score > 0 ? score : 0;
    const tier = bountyTier(safe, tiers);
    const color = bountyTierColor(tier, tiers);
    const next = tiers[tier];
    if (!next) return { tier, color, progress: 1, nextThreshold: null };
    const prev = tier > 0 ? tiers[tier - 1].from : 0;
    const span = next.from - prev;
    const progress = span > 0 ? Math.max(0, Math.min(1, (safe - prev) / span)) : 1;
    return { tier, color, progress, nextThreshold: next.from };
}

/** Sorted rarity shares for a tier's tooltip breakdown. */
export function bountyTierRarities(tier: number, tiers: readonly BountyTier[] = EXPEDITION.colosseum.tiers): { rarity: Rarity; share: number }[] {
    const def = tier > 0 ? tiers[tier - 1] : undefined;
    if (!def) return [];
    return Object.entries(def.rarities)
        .map(([k, share]) => ({ rarity: Number(k) as Rarity, share }))
        .sort((a, b) => a.rarity - b.rarity);
}

/** Text shown inside the Colosseum score bar. */
export function formatColosseumScoreBar(
    score: number,
    format: (key: "pit.scoreProgress" | "pit.scoreMax", params: Record<string, string>) => string,
    formatNum: (n: number) => string,
    tiers: readonly BountyTier[] = EXPEDITION.colosseum.tiers
): string {
    const shown = Number.isFinite(score) && score > 0 ? Math.floor(score) : 0;
    const { nextThreshold } = bountyBarState(shown, tiers);
    if (nextThreshold === null) return format("pit.scoreMax", { score: formatNum(shown) });
    return format("pit.scoreProgress", { score: formatNum(shown), next: formatNum(nextThreshold) });
}

/**
 * Finds the tier digit inside a localized `notify.bounty` toast using the active template,
 * returning the slices before/after so only the digit gets the tier's colour.
 */
export function splitBountyToast(
    text: string,
    template: string
): { before: string; tier: number; tierText: string; after: string } | null {
    const victimAt = template.indexOf("{victim}");
    const tierAt = template.indexOf("{tier}");
    const countAt = template.indexOf("{count}");
    if (victimAt < 0 || tierAt < victimAt || countAt < tierAt) return null;
    const midA = template.slice(victimAt + "{victim}".length, tierAt);
    const midB = template.slice(tierAt + "{tier}".length, countAt);
    const tail = template.slice(countAt + "{count}".length);
    if (!text.endsWith(tail)) return null;
    const body = text.slice(0, text.length - tail.length);
    const mCount = /^(.*?)(\d+)$/.exec(body);
    if (!mCount || !mCount[1].endsWith(midB)) return null;
    const beforeMidB = mCount[1].slice(0, mCount[1].length - midB.length);
    const mTier = /^(.*?)(\d+)$/.exec(beforeMidB);
    if (!mTier || !mTier[1].endsWith(midA)) return null;
    const tier = Number(mTier[2]);
    if (!(tier > 0)) return null;
    const start = mTier[1].length;
    return { before: text.slice(0, start), tier, tierText: mTier[2], after: text.slice(start + mTier[2].length) };
}

/** Locate the local player's own row on the scoreboard without server-side row IDs. */
export function findOwnScoreboardRow(
    names: readonly string[],
    tanks: ArrayLike<number>,
    scores: ArrayLike<number>,
    rows: number,
    selfName: string,
    selfTank: number,
    selfScore: number
): number {
    const rounded = Math.round(selfScore);
    let exact = -1;
    let best = -1;
    let bestDiff = Infinity;
    const inTop = rows < 10 || rounded >= scores[rows - 1];
    for (let i = 0; i < rows; i++) {
        if (names[i] !== selfName) continue;
        const score = scores[i];
        const sameTank = tanks[i] === selfTank;
        if (sameTank && score === rounded) return i;
        if (exact < 0 && score === rounded) exact = i;
        if (sameTank && inTop && score <= rounded) {
            const diff = rounded - score;
            if (diff < bestDiff) {
                bestDiff = diff;
                best = i;
            }
        }
    }
    return exact >= 0 ? exact : best;
}
