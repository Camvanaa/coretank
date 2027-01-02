import type { BarrelStack, OwnedEtchedBarrel, WeaponInstance } from "../account";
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

function cloneWeaponWithRarity(w: LoadoutWeapon, rarity: Rarity, inst?: Pick<WeaponInstance, "id" | "wear">): LoadoutWeapon {
    const out: LoadoutWeapon = { kind: w.kind, rarity };
    if (w.mount !== undefined) out.mount = w.mount;
    if (w.aim !== undefined) out.aim = w.aim;
    if (w.delay) out.delay = w.delay;
    if (inst) {
        out.instanceId = inst.id;
        out.wear = inst.wear;
    }
    return out;
}

type Stock = readonly Pick<BarrelStack, "kind" | "rarity" | "count">[];

function barrelCounts(barrels: Stock) {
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
    return stock;
}

/** Reserve exact matches in both inventories before upgrading newly displaced weapons. */
export function refillWeapons(weapons: LoadoutWeapon[], before: Stock, after: Stock): LoadoutWeapon[] {
    const previous = barrelCounts(before);
    const available = barrelCounts(after);
    const gaps: number[] = [];
    weapons.forEach(({ kind, rarity }, i) => {
        if (kind === "etched") return;
        const old = previous.get(kind);
        const left = available.get(kind);
        const had = old && old[rarity] > 0;
        if (had) old[rarity]--;
        if (left && left[rarity] > 0) left[rarity]--;
        else if (had) gaps.push(i);
    });

    gaps.sort((a, b) => weapons[b].rarity - weapons[a].rarity);
    let result = weapons;
    for (const i of gaps) {
        const w = weapons[i];
        const left = available.get(w.kind);
        if (!left) continue;
        const next = left.findIndex((count, r) => r > w.rarity && count > 0);
        if (next < 0) continue;
        left[next]--;
        if (result === weapons) result = weapons.slice();
        result[i] = { ...w, rarity: next as Rarity };
    }
    return result;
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
    barrels: Stock,
    instances: readonly WeaponInstance[] = [],
    etched: readonly OwnedEtchedBarrel[] = [],
): MatchOwnedWeaponsResult {
    const stock = barrelCounts(barrels);
    const availableByKind = new Map<WeaponId, WeaponInstance[]>();
    for (const inst of [...instances].sort((a, b) => a.wear - b.wear)) {
        const list = availableByKind.get(inst.kind);
        if (list) list.push(inst);
        else availableByKind.set(inst.kind, [inst]);
    }
    const availableEtched = new Map<string, OwnedEtchedBarrel>();
    for (const barrel of etched) availableEtched.set(barrel.id, barrel);

    const slots: (LoadoutWeapon | undefined)[] = new Array(requested.length);
    const validIndices: number[] = [];
    let exactCount = 0;
    let downgradedCount = 0;
    let unknownCount = 0;

    // Pass 1: exact (kind, rarity), case-instance, or etched-instance matches first so downgrades never steal exact inventory.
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
        if (w.kind === "etched") {
            const owned = w.instanceId ? availableEtched.get(w.instanceId) : undefined;
            if (owned) {
                availableEtched.delete(owned.id);
                const out: LoadoutWeapon = {
                    kind: "etched",
                    rarity: 0,
                    instanceId: owned.id,
                    etched: { quality: owned.quality, stats: owned.stats, program: owned.program },
                };
                if (w.mount !== undefined) out.mount = w.mount;
                if (w.aim !== undefined) out.aim = w.aim;
                slots[i] = out;
                exactCount++;
            }
            continue;
        }
        if (WEAPON_BY_ID[w.kind]?.exclusive === "case") {
            const list = availableByKind.get(w.kind);
            if (list && list.length > 0) {
                const exactIdx = w.instanceId ? list.findIndex((x) => x.id === w.instanceId) : 0;
                const pickIdx = exactIdx >= 0 ? exactIdx : 0;
                const [picked] = list.splice(pickIdx, 1);
                slots[i] = cloneWeaponWithRarity(w, picked.rarity, picked);
                exactCount++;
            }
            continue;
        }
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
        const counts = w.kind === "etched" ? undefined : stock.get(w.kind);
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
