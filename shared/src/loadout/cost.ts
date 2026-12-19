import {
    type BarrelLayerDef,
    WEAPON_BY_ID,
    WEAPONS,
    type WeaponDef,
    type WeaponId,
    type WeaponTier,
    type WeaponTierDef,
} from "../catalog/weapons";
import type { LoadoutWeapon } from "./schema";

export const KIND_FACTOR = {
    bullet: 1,
    trap: 0.55,
    rocket: 1.15,
    turret: 0.9,
    thruster: 1,
} as const;

export const MAX_FORMULA_ROUNDING_DIFF = 0.5;
export const MAX_MANUAL_OVERRIDE_REL_DIFF = 0.15;

/** Firepower Value (FV) of a single muzzle relative to diep's Basic barrel (FV 1 = 10 FP). */
export function muzzleFV(b: BarrelLayerDef): number {
    const potency = b.dmg * b.hp;
    const rate = 1 / b.reload;
    const r = (b.width / 42) * b.sizeRatio;
    const S = 1 + 0.5 * (r - 1);
    const V = 1 + 0.3 * (b.speed - 1);
    const L = 0.7 + 0.3 * Math.min(b.life, 1.5);
    const A = 1 - 0.04 * Math.max(0, b.scatter - 1);
    return potency * rate * S * V * L * A;
}

/** Unrounded Firepower Value (FV) of one weapon tier. */
export function tierFV(weapon: WeaponDef, tier: WeaponTierDef): number {
    switch (weapon.kind) {
        case "drone": {
            const drone = tier.drone;
            const pricing = weapon.dronePricing;
            if (!drone || !pricing) return 0;
            // Factory minions keep firing their own gun and screen their owner.
            if (pricing.minionGun !== undefined) return drone.count * pricing.minionGun * (pricing.screen ?? 1);
            // A rammed drone dies, so a bay refills like a barrel firing every `reload`; the stock is one burst.
            return drone.dmg * drone.hp * (1 / drone.reload + (pricing.burstPerUnit ?? 0) * drone.count);
        }
        case "body":
            return 0.35 * (tier.bodyDamage ?? 0);
        case "thruster": {
            const b = tier.barrels[0];
            if (!b) return 0;
            return muzzleFV(b) + 0.2 * b.recoil;
        }
        default: {
            let fv = tier.barrels.reduce((sum, b) => sum + muzzleFV(b), 0) * KIND_FACTOR[weapon.kind];
            if (tier.scope < 1) fv += 1.5 * (1 - tier.scope);
            if (weapon.effectValue) fv *= 1 + weapon.effectValue;
            return fv;
        }
    }
}

/** Formula firepower points: max(2, round(10 * FV)). */
export function formulaFP(fv: number): number {
    return Math.max(2, Math.round(fv * 10));
}

export function getWeaponTierDef(kind: WeaponId, tier: WeaponTier): WeaponTierDef | undefined {
    const def = WEAPON_BY_ID[kind];
    if (!def) return undefined;
    return def.tiers[tier - 1];
}

/** Catalog firepower points for one weapon tier. */
export function weaponTierFP(kind: WeaponId, tier: WeaponTier): number {
    const tierDef = getWeaponTierDef(kind, tier);
    return tierDef ? tierDef.fp : 0;
}

/** Total catalog firepower points for a list of loadout weapons. */
export function loadoutFP(weapons: readonly LoadoutWeapon[]): number {
    let total = 0;
    for (const w of weapons) {
        total += weaponTierFP(w.kind, w.tier);
    }
    return total;
}

export interface TierPricingAudit {
    readonly weaponId: WeaponId;
    readonly tier: WeaponTier;
    readonly fv: number;
    readonly rawFp: number;
    readonly formulaFp: number;
    readonly catalogFp: number;
    readonly absDiff: number;
    readonly relDiff: number;
    readonly overridden: boolean;
    readonly ok: boolean;
    readonly reason?: string;
}

export function auditTierPricing(weapon: WeaponDef, tier: WeaponTierDef): TierPricingAudit {
    const fv = tierFV(weapon, tier);
    const rawFp = fv * 10;
    const expectedFp = formulaFP(fv);
    const absDiff = Math.abs(tier.fp - rawFp);
    const relDiff = rawFp > 0 ? absDiff / rawFp : 0;
    const hasReason = !!(tier.fpOverrideReason?.zh.trim() && tier.fpOverrideReason?.en.trim());
    const overridden = tier.fp !== expectedFp;

    let ok = true;
    let reason: string | undefined;
    if (overridden) {
        if (!hasReason) {
            ok = false;
            reason = "missing_override_reason";
        } else if (relDiff > MAX_MANUAL_OVERRIDE_REL_DIFF + 1e-9) {
            ok = false;
            reason = "override_exceeds_15pct";
        }
    } else if (absDiff > MAX_FORMULA_ROUNDING_DIFF + 1e-9) {
        ok = false;
        reason = "formula_diff_exceeds_half_fp";
    }

    return {
        weaponId: weapon.id,
        tier: tier.tier,
        fv,
        rawFp,
        formulaFp: expectedFp,
        catalogFp: tier.fp,
        absDiff,
        relDiff,
        overridden,
        ok,
        reason,
    };
}

export function auditCatalogPricing(weapons: readonly WeaponDef[] = WEAPONS): TierPricingAudit[] {
    const results: TierPricingAudit[] = [];
    for (const weapon of weapons) {
        for (const tier of weapon.tiers) {
            results.push(auditTierPricing(weapon, tier));
        }
    }
    return results;
}
