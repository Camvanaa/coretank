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
