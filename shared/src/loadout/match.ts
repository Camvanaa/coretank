import type { BarrelStack } from "../account";
import { WEAPON_BY_ID, type Rarity, type WeaponId } from "../catalog/weapons";
import type { LoadoutWeapon } from "./schema";

export interface MissingWeaponCount {
    readonly kind: WeaponId;
    readonly count: number;
}

export interface MatchOwnedWeaponsResult {
    readonly weapons: LoadoutWeapon[];
    readonly exactCount: number;
    readonly downgradedCount: number;
    readonly missing: readonly MissingWeaponCount[];
    readonly unknownCount: number;
}

function cloneWeaponWithRarity(w: LoadoutWeapon, rarity: Rarity): LoadoutWeapon {
    const out: LoadoutWeapon = { kind: w.kind, rarity };
    if (w.mount !== undefined) out.mount = w.mount;
    if (w.aim !== undefined) out.aim = w.aim;
    return out;
}

/**
 * Match requested weapons against owned barrel stacks (same count rule as `validateOwned`):
 * 1. Exact (kind, rarity) matches consume stock first so downgrades never steal exact matches.
 * 2. Remaining weapons take the highest owned rarity strictly below the requested rarity.
 * 3. Unmatched weapons are omitted and tallied in `missing` (grouped by kind in first-seen order).
 * Preserves original weapon order (draw layers) for all placed items.
 */
export function matchOwnedWeapons(
    requested: readonly LoadoutWeapon[],
    barrels: readonly Pick<BarrelStack, "kind" | "rarity" | "count">[]
): MatchOwnedWeaponsResult {
    const stock = new Map<WeaponId, number[]>();
    const seenStack = new Set<string>();
    for (const b of barrels) {
        if (!Number.isInteger(b.rarity) || b.rarity < 0 || b.rarity > 7) continue;
        const key = `${b.kind}:${b.rarity}`;
        if (seenStack.has(key)) continue;
        seenStack.add(key);
        const count = Math.max(0, Math.floor(b.count));
        if (count <= 0) continue;
        let counts = stock.get(b.kind);
        if (!counts) {
            counts = [0, 0, 0, 0, 0, 0, 0, 0];
            stock.set(b.kind, counts);
        }
        counts[b.rarity] = count;
    }

    const slots: (LoadoutWeapon | undefined)[] = new Array(requested.length);
    const validIndices: number[] = [];
    let exactCount = 0;
    let downgradedCount = 0;
    let unknownCount = 0;

    // Pass 1: exact (kind, rarity) matches first so downgrades never steal exact inventory.
    for (let i = 0; i < requested.length; i++) {
        const w = requested[i];
        if (
            !Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, w.kind) ||
            !Number.isInteger(w.rarity) ||
            w.rarity < 0 ||
            w.rarity > 7
        ) {
            unknownCount++;
            continue;
        }
        validIndices.push(i);
        const counts = stock.get(w.kind);
        if (counts && counts[w.rarity] > 0) {
            counts[w.rarity]--;
            slots[i] = cloneWeaponWithRarity(w, w.rarity);
            exactCount++;
        }
    }

    // Pass 2: assign highest available lower rarity to remaining items.
    const missingMap = new Map<WeaponId, number>();
    for (const i of validIndices) {
        if (slots[i] !== undefined) continue;
        const w = requested[i];
        const counts = stock.get(w.kind);
        let matchedRarity = -1;
        if (counts) {
            for (let r = w.rarity - 1; r >= 0; r--) {
                if (counts[r] > 0) {
                    counts[r]--;
                    matchedRarity = r;
                    break;
                }
            }
        }
        if (matchedRarity >= 0) {
            slots[i] = cloneWeaponWithRarity(w, matchedRarity as Rarity);
            downgradedCount++;
        } else {
            missingMap.set(w.kind, (missingMap.get(w.kind) ?? 0) + 1);
        }
    }

    const weapons: LoadoutWeapon[] = [];
    for (const item of slots) {
        if (item !== undefined) weapons.push(item);
    }
    const missing: MissingWeaponCount[] = [];
    for (const [kind, count] of missingMap) {
        missing.push({ kind, count });
    }

    return { weapons, exactCount, downgradedCount, missing, unknownCount };
}
