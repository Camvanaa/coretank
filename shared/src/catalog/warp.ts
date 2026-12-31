import {
    BASIC_CORE_IDS,
    CORE_BY_ID,
    LIMITED_5_CORE_IDS,
    STANDARD_5_CORE_IDS,
    type CoreId,
} from "./cores";
import type { LocalizedText } from "./i18n";
import { MAX_CORE_TEMPER, clampCoreTemper } from "./temper";
import { STANDARD_WEAPONS, type Rarity, type WeaponId } from "./weapons";

export const WARP_STANDARD_ALLOY_COST = 5_000;
export const WARP_VOUCHERS_PER_ESSENCE = 10;

export const WARP_5_BASE_RATE = 0.006;
export const WARP_5_SOFT_PITY_START = 74;
export const WARP_5_SOFT_PITY_STEP = 0.06;
export const WARP_5_HARD_PITY = 90;

export const WARP_4_BASE_RATE = 0.051;
export const WARP_4_HARD_PITY = 10;

export const WARP_STANDARD_SELECTOR_THRESHOLD = 300;

export const WARP_BARREL_RARITY_3: Rarity = 5; // Mythic (M)
export const WARP_BARREL_RARITY_4: Rarity = 6; // Ultra (U)

export const WARP_OVERFLOW_4_ALLOY = 2_500;
export const WARP_OVERFLOW_STD5_ALLOY = 25_000;
export const WARP_OVERFLOW_LIM5_ESSENCE = 1;

export type WarpBannerId = "standard" | "condor" | "mauler";
export type WarpBannerKind = "standard" | "limited";
export type WarpPullCount = 1 | 10;

export interface WarpBannerDef {
    readonly id: WarpBannerId;
    readonly kind: WarpBannerKind;
    readonly name: LocalizedText;
    readonly currency: "alloy" | "voucher";
    readonly featured5: CoreId | null;
    readonly featured4: readonly CoreId[];
}

export const WARP_BANNERS: readonly WarpBannerDef[] = [
    {
        id: "standard",
        kind: "standard",
        name: { zh: "常驻核心熔炼", en: "Standard Core Smelting" },
        currency: "alloy",
        featured5: null,
        featured4: [],
    },
    {
        id: "condor",
        kind: "limited",
        name: { zh: "天穹振鸣 · 神鹰", en: "Celestialflight · Condor" },
        currency: "voucher",
        featured5: "condor",
        featured4: ["crisis", "leech", "bagliore"],
    },
    {
        id: "mauler",
        kind: "limited",
        name: { zh: "黑光奇点 · 魔槌", en: "Dark Singularity · Mauler" },
        currency: "voucher",
        featured5: "mauler",
        featured4: ["shell", "lynx", "mender"],
    },
] as const;

export const WARP_BANNER_BY_ID: Readonly<Record<WarpBannerId, WarpBannerDef>> = Object.fromEntries(
    WARP_BANNERS.map((b) => [b.id, b]),
) as Readonly<Record<WarpBannerId, WarpBannerDef>>;

export interface WarpAccountState {
    stdPity5: number;
    stdPity4: number;
    stdTotal: number;
    stdSelectorUsed: boolean;
    limPity5: number;
    limGuaranteed5: boolean;
    limPity4: number;
    limGuaranteed4: boolean;
    limTotal: number;
    casePity?: number;
    caseGuaranteed?: boolean;
    caseTotal?: number;
}

export function createInitialWarpState(): WarpAccountState {
    return {
        stdPity5: 0,
        stdPity4: 0,
        stdTotal: 0,
        stdSelectorUsed: false,
        limPity5: 0,
        limGuaranteed5: false,
        limPity4: 0,
        limGuaranteed4: false,
        limTotal: 0,
        casePity: 0,
        caseGuaranteed: false,
        caseTotal: 0,
    };
}

export type WarpPullOutcomeKind = "unlock" | "temper" | "overflow" | "barrel";

export interface WarpPullResultItem {
    readonly banner: WarpBannerId;
    readonly stars: 3 | 4 | 5;
    readonly itemType: "core" | "barrel";
    readonly core?: CoreId;
    readonly weapon?: WeaponId;
    readonly rarity?: Rarity;
    readonly outcome: WarpPullOutcomeKind;
    /** Resulting temper after pull (0 on unlock, 1..6 on temper/overflow) for core drops. */
    readonly temperAfter?: number;
    readonly refundAlloy?: number;
    readonly refundEssence?: number;
    readonly pity5After: number;
    readonly pity4After: number;
}

export interface WarpHistoryEntry extends WarpPullResultItem {
    readonly time: number;
}

/** Exact HSR 5★ probability on pull number `pullIndex` (`1..90`, where `pullIndex = pity5 + 1`). */
export function warp5StarProbability(pity5Before: number): number {
    const pull = Math.max(1, Math.trunc(pity5Before) + 1);
    if (pull >= WARP_5_HARD_PITY) return 1;
    if (pull >= WARP_5_SOFT_PITY_START) {
        return Math.min(1, WARP_5_BASE_RATE + (pull - WARP_5_SOFT_PITY_START + 1) * WARP_5_SOFT_PITY_STEP);
    }
    return WARP_5_BASE_RATE;
}

function pickUniform<T>(items: readonly T[], roll: () => number): T {
    if (!items.length) throw new Error("Cannot pick from empty warp pool");
    const raw = roll();
    const clamped = raw >= 1 ? 0.999999999999 : raw < 0 ? 0 : raw;
    return items[Math.floor(clamped * items.length)];
}

/** Settle how a pulled `CoreId` applies against `ownedTemperByCore` (mutating `ownedTemperByCore` in place). */
export function settlePulledCore(
    core: CoreId,
    ownedTemperByCore: Map<CoreId, number>,
): {
    readonly outcome: "unlock" | "temper" | "overflow";
    readonly temperAfter: number;
    readonly refundAlloy: number;
    readonly refundEssence: number;
} {
    const def = CORE_BY_ID[core];
    const current = ownedTemperByCore.get(core);
    if (current === undefined) {
        ownedTemperByCore.set(core, 0);
        return { outcome: "unlock", temperAfter: 0, refundAlloy: 0, refundEssence: 0 };
    }
    const clamped = clampCoreTemper(current);
    if (clamped < MAX_CORE_TEMPER) {
        const next = clamped + 1;
        ownedTemperByCore.set(core, next);
        return { outcome: "temper", temperAfter: next, refundAlloy: 0, refundEssence: 0 };
    }
    if (def.pool === "limited") {
        return { outcome: "overflow", temperAfter: MAX_CORE_TEMPER, refundAlloy: 0, refundEssence: WARP_OVERFLOW_LIM5_ESSENCE };
    }
    const refundAlloy = def.tier === 5 ? WARP_OVERFLOW_STD5_ALLOY : WARP_OVERFLOW_4_ALLOY;
    return { outcome: "overflow", temperAfter: MAX_CORE_TEMPER, refundAlloy, refundEssence: 0 };
}

/**
 * Pure deterministic settlement for `count` (`1` or `10`) pulls on `bannerId`,
 * advancing `state` and `ownedTemperByCore` in place using an injected CSPRNG `roll()` in `[0, 1)`.
 */
export function settleWarpBatch(
    bannerId: WarpBannerId,
    count: WarpPullCount,
    state: WarpAccountState,
    ownedTemperByCore: Map<CoreId, number>,
    roll: () => number,
    weaponPool: readonly WeaponId[] = STANDARD_WEAPONS.map((w) => w.id),
): WarpPullResultItem[] {
    const banner = WARP_BANNER_BY_ID[bannerId];
    if (!banner) throw new Error(`Unknown warp banner: ${String(bannerId)}`);
    const results: WarpPullResultItem[] = [];
    const isLimited = banner.kind === "limited";
    const offBanner4Cores = isLimited
        ? BASIC_CORE_IDS.filter((id) => !banner.featured4.includes(id))
        : BASIC_CORE_IDS;

    for (let i = 0; i < count; i++) {
        const pity5Before = isLimited ? state.limPity5 : state.stdPity5;
        const pity4Before = isLimited ? state.limPity4 : state.stdPity4;
        const rate5 = warp5StarProbability(pity5Before);
        const tierRoll = roll();

        if (tierRoll < rate5) {
            // 5-Star drop! Pity5 resets to 0; Pity4 still increments per HSR rules so 4-star guarantee carries to next non-5-star pull.
            const nextPity4 = pity4Before + 1;
            let chosenCore: CoreId;
            if (isLimited && banner.featured5) {
                if (state.limGuaranteed5 || roll() < 0.5) {
                    chosenCore = banner.featured5;
                    state.limGuaranteed5 = false;
                } else {
                    chosenCore = pickUniform(STANDARD_5_CORE_IDS, roll);
                    state.limGuaranteed5 = true;
                }
                state.limPity5 = 0;
                state.limPity4 = nextPity4;
                state.limTotal += 1;
            } else {
                chosenCore = pickUniform(STANDARD_5_CORE_IDS, roll);
                state.stdPity5 = 0;
                state.stdPity4 = nextPity4;
                state.stdTotal += 1;
            }
            const settled = settlePulledCore(chosenCore, ownedTemperByCore);
            results.push({
                banner: bannerId,
                stars: 5,
                itemType: "core",
                core: chosenCore,
                outcome: settled.outcome,
                temperAfter: settled.temperAfter,
                ...(settled.refundAlloy ? { refundAlloy: settled.refundAlloy } : {}),
                ...(settled.refundEssence ? { refundEssence: settled.refundEssence } : {}),
                pity5After: 0,
                pity4After: nextPity4,
            });
            continue;
        }

        const nextPity5 = pity5Before + 1;
        const hit4Star = pity4Before + 1 >= WARP_4_HARD_PITY || tierRoll < rate5 + WARP_4_BASE_RATE;
        if (hit4Star) {
            if (isLimited) {
                state.limPity5 = nextPity5;
                state.limPity4 = 0;
                state.limTotal += 1;

                if (state.limGuaranteed4 || roll() < 0.5) {
                    // Featured UP 4★ Core win
                    state.limGuaranteed4 = false;
                    const chosenCore = pickUniform(banner.featured4, roll);
                    const settled = settlePulledCore(chosenCore, ownedTemperByCore);
                    results.push({
                        banner: bannerId,
                        stars: 4,
                        itemType: "core",
                        core: chosenCore,
                        outcome: settled.outcome,
                        temperAfter: settled.temperAfter,
                        ...(settled.refundAlloy ? { refundAlloy: settled.refundAlloy } : {}),
                        pity5After: nextPity5,
                        pity4After: 0,
                    });
                } else {
                    // Off-banner 4★: sets guaranteed4 = true; splits between U Barrel (75%) and off-banner 4★ Core (25%)
                    // so overall unguaranteed 4★ pulls favor U Barrels alongside featured 4★ cores.
                    state.limGuaranteed4 = true;
                    if (offBanner4Cores.length > 0 && roll() < 0.25) {
                        const chosenCore = pickUniform(offBanner4Cores, roll);
                        const settled = settlePulledCore(chosenCore, ownedTemperByCore);
                        results.push({
                            banner: bannerId,
                            stars: 4,
                            itemType: "core",
                            core: chosenCore,
                            outcome: settled.outcome,
                            temperAfter: settled.temperAfter,
                            ...(settled.refundAlloy ? { refundAlloy: settled.refundAlloy } : {}),
                            pity5After: nextPity5,
                            pity4After: 0,
                        });
                    } else {
                        const weapon = pickUniform(weaponPool, roll);
                        results.push({
                            banner: bannerId,
                            stars: 4,
                            itemType: "barrel",
                            weapon,
                            rarity: WARP_BARREL_RARITY_4,
                            outcome: "barrel",
                            pity5After: nextPity5,
                            pity4After: 0,
                        });
                    }
                }
            } else {
                state.stdPity5 = nextPity5;
                state.stdPity4 = 0;
                state.stdTotal += 1;
                // Standard 4★ splits 50% 4★ Basic Core / 50% Ultra (U) Barrel
                if (roll() < 0.5) {
                    const chosenCore = pickUniform(BASIC_CORE_IDS, roll);
                    const settled = settlePulledCore(chosenCore, ownedTemperByCore);
                    results.push({
                        banner: bannerId,
                        stars: 4,
                        itemType: "core",
                        core: chosenCore,
                        outcome: settled.outcome,
                        temperAfter: settled.temperAfter,
                        ...(settled.refundAlloy ? { refundAlloy: settled.refundAlloy } : {}),
                        pity5After: nextPity5,
                        pity4After: 0,
                    });
                } else {
                    const weapon = pickUniform(weaponPool, roll);
                    results.push({
                        banner: bannerId,
                        stars: 4,
                        itemType: "barrel",
                        weapon,
                        rarity: WARP_BARREL_RARITY_4,
                        outcome: "barrel",
                        pity5After: nextPity5,
                        pity4After: 0,
                    });
                }
            }
            continue;
        }

        // 3-Star drop: Mythic (M) Barrel
        const nextPity4 = pity4Before + 1;
        if (isLimited) {
            state.limPity5 = nextPity5;
            state.limPity4 = nextPity4;
            state.limTotal += 1;
        } else {
            state.stdPity5 = nextPity5;
            state.stdPity4 = nextPity4;
            state.stdTotal += 1;
        }
        const weapon = pickUniform(weaponPool, roll);
        results.push({
            banner: bannerId,
            stars: 3,
            itemType: "barrel",
            weapon,
            rarity: WARP_BARREL_RARITY_3,
            outcome: "barrel",
            pity5After: nextPity5,
            pity4After: nextPity4,
        });
    }

    return results;
}

export function isLimited5CoreId(core: CoreId): boolean {
    return (LIMITED_5_CORE_IDS as readonly string[]).includes(core);
}

export function isStandard5CoreId(core: CoreId): boolean {
    return (STANDARD_5_CORE_IDS as readonly string[]).includes(core);
}
