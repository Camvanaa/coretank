import { ECONOMY, levelCap } from "../catalog/economy";
import type { CoreDef } from "../catalog/cores";
import { temperFpBonus } from "../catalog/temper";
import { talentEffects } from "../catalog/talentTree";
import { combatLevel, isFunctionPiece, pvp } from "../catalog/multipliers";
import { WEAPON_BY_ID, type WeaponId, type Rarity, type WeaponRarityDef } from "../catalog/weapons";
import { highestInscribed, programFP } from "../program/cost";
import type { LoadoutWeapon } from "./schema";
export * from "../catalog/firepower";

export function getWeaponRarityDef(kind: WeaponId, rarity: Rarity): WeaponRarityDef | undefined {
    return WEAPON_BY_ID[kind]?.rarities?.[rarity];
}

export function weaponRarityFP(kind: WeaponId, rarity: Rarity): number {
    return getWeaponRarityDef(kind, rarity)?.fp ?? 0;
}

export function weaponFP({ kind, rarity, etched }: LoadoutWeapon): number {
    return etched ? programFP(etched.program) : weaponRarityFP(kind, rarity);
}

export function loadoutFP(weapons: readonly LoadoutWeapon[]): number {
    return weapons.reduce((sum, w) => sum + weaponFP(w), 0);
}

/** Only the points actually used above the ordinary cap lock health, regardless of the rank purchased. */
export function firePoints(
    core: CoreDef | undefined,
    level: number,
    talents: readonly string[],
    used: number,
    temper = 0,
    isPvp = false,
) {
    const baseFpCap = (core?.fpCap ?? 0) + temperFpBonus(core, temper, isPvp);
    const fpCap = levelCap(baseFpCap, level);
    const extra = talentEffects(talents).rules.overload?.extra ?? 0;
    const fpLimit = Math.floor(fpCap * (100 + extra) / 100);
    const lockedHealth = fpCap && used > fpCap ? Math.min(1, (used - fpCap) / fpCap) : 0;
    return { fpCap, fpLimit, lockedHealth };
}

export function powerRating(level: number, weapons: readonly LoadoutWeapon[]): number {
    const { level: weight, functionPiece, calibration } = ECONOMY.power;
    let barrels = 0, pieces = 0;
    for (const weapon of weapons) {
        if (isFunctionPiece(weapon.kind)) pieces++;
        else barrels += weaponFP(weapon) * pvp.damage[weapon.etched ? highestInscribed(weapon.etched.program) ?? 0 : weapon.rarity];
    }
    const [[common], [low, a], [high, b]] = calibration;
    const min = low * pvp.damage[7], max = high * pvp.damage[7];
    const rated = barrels <= common ? barrels : barrels <= min
        ? common + (barrels - common) * (a - common) / (min - common)
        : a + (barrels - min) * (b - a) / (max - min);
    return Math.round(combatLevel(level) * weight + pieces * functionPiece + rated);
}
