import type { BarrelLayerDef, WeaponDef, WeaponProfile, WeaponParams } from "./weapons";

export const KIND_FACTOR = {
    bullet: 1,
    trap: 0.55,
    rocket: 1.15,
    turret: 0.9,
    thruster: 1,
    // It hits everything around the target, but late: whoever moves is often gone
    lob: 0.86,
} as const;

/** The health of a Shield Plate worth 1 FV: what a weapon worth as much does in two seconds (docs/plan/08-balance.md). */
export const PLATE_HEALTH = 2 * 217;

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

/** Unrounded Firepower Value (FV) of one weapon params. */
export function weaponFV(weapon: WeaponProfile | WeaponDef, params: WeaponParams): number {
    // Use one hit probability and utility allowance per kind. Wider muzzles, scope and thrust vary with
    // appearance, but must not discount the damage of a Super shot relative to a Common one.
    if ("rarities" in weapon && params.barrels?.length) {
        const common = weapon.rarities[0];
        const rate = (p: WeaponParams) => p.barrels.reduce((sum, b) => sum + b.dmg * b.hp / b.reload, 0);
        const factor = rate(params) / rate(common);
        params = { ...common, barrels: common.barrels.map(b => ({ ...b, dmg: b.dmg * factor })) };
    }
    switch (weapon.kind) {
        case "drone": {
            const drone = params.drone;
            if (drone && weapon.beast) return drone.count * drone.dmg * drone.hp * 8 / weapon.beast.bite * (1 + weapon.effectValue!);
            const pricing = weapon.dronePricing;
            if (!drone || !pricing) return 0;
            // Factory minions keep firing their own gun and screen their owner.
            if (pricing.minionGun !== undefined) return (drone.gunScale ?? 1) * drone.count * pricing.minionGun * (pricing.screen ?? 1);
            // A rammed drone dies, so a bay refills like a barrel firing every `reload`; the stock is one burst.
            return drone.dmg * drone.hp * (1 / drone.reload + (pricing.burstPerUnit ?? 0) * drone.count);
        }
        case "body":
            return 0.35 * (params.bodyDamage ?? 0);
        case "shield":
            return (params.health ?? 0) / PLATE_HEALTH;
        case "thruster": {
            const b = params.barrels[0];
            if (!b) return 0;
            return muzzleFV(b) + 0.2 * b.recoil;
        }
        default: {
            const { draw } = weapon;
            if (draw) {
                const b = params.barrels[0];
                return muzzleFV({ ...b, dmg: draw.damage * b.dmg, speed: draw.speed * b.speed, reload: b.reload + draw.ticks / 8 }) * (1 + weapon.effectValue!);
            }
            let fv = params.barrels.reduce((sum, b) => sum + muzzleFV(b), 0) * (weapon.volley?.count ?? 1) * KIND_FACTOR[weapon.kind];
            if (weapon.returns) fv *= 2;
            if (params.scope < 1) fv += 1.5 * (1 - params.scope);
            if (weapon.effectValue) fv *= 1 + weapon.effectValue;
            return fv;
        }
    }
}
