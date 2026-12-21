import { ECONOMY } from "../catalog/economy";
import { WEAPON_BY_ID, type WeaponId, type Rarity, type WeaponRarityDef } from "../catalog/weapons";
import type { LoadoutWeapon } from "./schema";
export * from "../catalog/firepower";

export function getWeaponRarityDef(kind: WeaponId, rarity: Rarity): WeaponRarityDef | undefined {
    return WEAPON_BY_ID[kind]?.rarities?.[rarity];
}

export function weaponRarityFP(kind: WeaponId, rarity: Rarity): number {
    return getWeaponRarityDef(kind, rarity)?.fp ?? 0;
}

export function loadoutFP(weapons: readonly LoadoutWeapon[]): number {
    return weapons.reduce((sum, w) => sum + weaponRarityFP(w.kind, w.rarity), 0);
}

export function powerRating(level: number, weapons: readonly LoadoutWeapon[]): number {
    const { level: weight, factor } = ECONOMY.power;
    return Math.round(weapons.reduce((sum,w) => sum + weaponRarityFP(w.kind,w.rarity) * factor ** w.rarity, level * weight));
}

export function noviceEligible(level: number, weapons: readonly LoadoutWeapon[]): boolean {
    return level <= ECONOMY.power.noviceLevel && weapons.every(w => w.rarity <= ECONOMY.power.noviceRarity);
}
