import { CORE_BY_ID, type CoreId, type CoreStatTuple } from "../catalog/cores";
import type { LocalizedText } from "../catalog/i18n";
import { STAT_COUNT, STAT_POINTS_TOTAL, type StatTuple } from "./schema";

export type StatPresetId = "bullet" | "balanced" | "tank" | "rammer";

export interface StatPresetDef {
    readonly id: StatPresetId;
    readonly name: LocalizedText;
    /** Base 33-point allocation in key 1-8 order (docs/plan/06-ui.md). */
    readonly stats: CoreStatTuple;
    /**
     * Deterministic stat priority order (permutation of indices 0..7) used to redistribute
     * overflow points whenever a core's stat cap is lower than the preset's base value.
     */
    readonly redistributionOrder: readonly [number, number, number, number, number, number, number, number];
}

/**
 * The four standard Hangar stat presets from docs/plan/06-ui.md:
 * - Bullet:   0/2/0/5/7/7/7/5
 * - Balanced: 2/4/2/4/6/6/6/3
 * - Heavy:    5/7/5/2/4/4/4/2
 * - Rammer:   6/9/10/0/0/0/1/7
 *
 * Overflow redistribution rule (`fitStatsToCaps`):
 * 1. Clamp every stat `i` to `min(base[i], caps[i])` and accumulate `overflow = sum(base[i] - clamped[i])`.
 * 2. Walk `redistributionOrder` in its fixed order (a permutation of 0..7 tailored to the preset's role),
 *    pouring `min(overflow, caps[idx] - out[idx])` into each stat with remaining cap headroom until `overflow === 0`.
 * 3. If a custom input ever sums to less than 33, the same order fills the deficit; if it sums to more than 33
 *    even after clamping, excess points are trimmed in reverse `redistributionOrder`.
 */
export const STAT_PRESETS: readonly StatPresetDef[] = [
    {
        id: "bullet",
        name: { zh: "子弹流", en: "Bullet" },
        stats: [0, 2, 0, 5, 7, 7, 7, 5],
        // Damage -> Reload -> Pen -> Speed -> MoveSpeed -> MaxHP -> Regen -> BodyDmg
        redistributionOrder: [5, 6, 4, 3, 7, 1, 0, 2],
    },
    {
        id: "balanced",
        name: { zh: "均衡", en: "Balanced" },
        stats: [2, 4, 2, 4, 6, 6, 6, 3],
        // Damage -> Reload -> Pen -> Speed -> MaxHP -> MoveSpeed -> Regen -> BodyDmg
        redistributionOrder: [5, 6, 4, 3, 1, 7, 0, 2],
    },
    {
        id: "tank",
        name: { zh: "重装", en: "Heavy" },
        stats: [5, 7, 5, 2, 4, 4, 4, 2],
        // MaxHP -> Regen -> BodyDmg -> Damage -> Pen -> Reload -> MoveSpeed -> Speed
        redistributionOrder: [1, 0, 2, 5, 4, 6, 7, 3],
    },
    {
        id: "rammer",
        name: { zh: "撞击", en: "Rammer" },
        stats: [6, 9, 10, 0, 0, 0, 1, 7],
        // Regen -> MaxHP -> BodyDmg -> MoveSpeed -> Reload -> Speed -> Pen -> Damage
        redistributionOrder: [0, 1, 2, 7, 6, 3, 4, 5],
    },
] as const;

export const STAT_PRESET_BY_ID: Readonly<Record<StatPresetId, StatPresetDef>> = Object.fromEntries(
    STAT_PRESETS.map((p) => [p.id, p])
) as Readonly<Record<StatPresetId, StatPresetDef>>;

const DEFAULT_REDISTRIBUTION_ORDER: readonly [number, number, number, number, number, number, number, number] = [
    5, 6, 4, 3, 1, 7, 0, 2,
];

/**
 * Clamp an 8-stat allocation to `caps` and deterministically redistribute any overflow
 * along `order` so the result sums to `STAT_POINTS_TOTAL` (33) with every entry in `[0, caps[i]]`.
 */
export function fitStatsToCaps(
    baseStats: CoreStatTuple,
    caps: CoreStatTuple,
    order: readonly number[] = DEFAULT_REDISTRIBUTION_ORDER
): StatTuple {
    const out: number[] = new Array(STAT_COUNT).fill(0);
    let sum = 0;
    let maxPossible = 0;

    for (let i = 0; i < STAT_COUNT; i++) {
        const cap = Math.max(0, Math.floor(caps[i] ?? 0));
        maxPossible += cap;
        const clamped = Math.max(0, Math.min(cap, Math.floor(baseStats[i] ?? 0)));
        out[i] = clamped;
        sum += clamped;
    }

    const targetTotal = Math.min(STAT_POINTS_TOTAL, maxPossible);
    let remaining = targetTotal - sum;

    if (remaining > 0) {
        for (const idx of order) {
            if (remaining <= 0) break;
            if (idx < 0 || idx >= STAT_COUNT) continue;
            const headroom = Math.max(0, Math.floor(caps[idx] ?? 0) - out[idx]);
            if (headroom <= 0) continue;
            const add = Math.min(remaining, headroom);
            out[idx] += add;
            remaining -= add;
        }
    } else if (remaining < 0) {
        let excess = -remaining;
        for (let k = order.length - 1; k >= 0 && excess > 0; k--) {
            const idx = order[k];
            if (idx < 0 || idx >= STAT_COUNT || out[idx] <= 0) continue;
            const sub = Math.min(excess, out[idx]);
            out[idx] -= sub;
            excess -= sub;
        }
    }

    return out as StatTuple;
}

/** Apply one of the 4 standard stat presets to a core ID or explicit cap tuple. */
export function applyStatPreset(presetId: StatPresetId, coreOrCaps: CoreId | CoreStatTuple): StatTuple {
    const preset = STAT_PRESET_BY_ID[presetId];
    if (!preset) {
        throw new Error(`Unknown stat preset: ${String(presetId)}`);
    }
    const caps: CoreStatTuple =
        typeof coreOrCaps === "string"
            ? (() => {
                  const core = CORE_BY_ID[coreOrCaps];
                  if (!core) throw new Error(`Unknown core id: ${String(coreOrCaps)}`);
                  return core.statCaps;
              })()
            : coreOrCaps;
    return fitStatsToCaps(preset.stats, caps, preset.redistributionOrder);
}
