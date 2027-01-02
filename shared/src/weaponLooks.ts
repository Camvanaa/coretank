import type { WeaponId } from "./catalog/weapons";
import { ELEMENT_IDS, weaponAffinity, type Element } from "./catalog/affinities";
import type { EtchedBarrel, EtchQuality } from "./program/types";
import { wearVisualCode } from "./catalog/weaponCases";

/** Weapons whose barrel and shots have pictures of their own, in the order by which the style flags of an entity number them. */
export const WEAPON_LOOKS = [
    "cannon", "gunner", "sniper", "machinegun", "destroyer", "hunter", "streamliner", "frost", "venom", "scattergun",
    "ricochet", "harpoon", "mortar", "boomerang", "snowcannon", "gravityshell", "laser", "flamethrower", "dronebay", "autodrone",
    "factory", "trapper", "rocket", "autoturret", "arccoil", "repairbeam", "shieldplate", "thruster",
    "lightningrod", "sonichorn", "windtunnel", "capacitorgun", "railgun", "wiregun", "interceptor",
    "torpedotube", "frostanchor", "minelayer", "burrower", "skimmer", "sunder", "fogcannon",
    "cruciblecannon", "splitcore", "slabcaster", "slagpourer", "cindershot", "overheater", "recaster",
    "tidelance", "briarburst", "fulminator", "rimewheel", "sunflare",
    "acidsprayer", "leafblade", "pheromone", "broodcannon",
    "sundial", "bandage", "scarabgun", "hourglass",
    "frostshard", "voltpulse", "pyrocore", "hydrojet", "quakeround", "briarneedle", "galereaver",
    "etched",
] as const satisfies readonly WeaponId[];

export type LookId = (typeof WEAPON_LOOKS)[number];

/** Above the recoil bit, an Overheater sends temperature in percent and a separate lock bit. */
export const OVERHEAT_LOCK = 128;
/** Above the recoil bit, a Recaster sends stored scrap and an active-intake flag. */
export const RECAST_INHALING = 128;

/** Six bits above recoil: quality, then the first inscribed projectile's element (0 for physical or empty). */
export function etchedLookCode(etched?: EtchedBarrel): number {
    if (!etched) return 0;
    const first = etched.program.find(entry => "barrel" in entry);
    const element = first && weaponAffinity(first.barrel).element;
    return etched.quality | ((element ? ELEMENT_IDS.indexOf(element) + 1 : 0) << 3);
}

export function etchedQualityOf(code: number): EtchQuality {
    return (code & 7) as EtchQuality;
}

export function etchedElementOf(code: number): Element | undefined {
    return ELEMENT_IDS[(code >>> 3) - 1];
}

/**
 * StyleFlags bit allocation for weapon visuals (zero overlap with StyleFlags bits 0..11 and 18..20):
 * - Bits 12..17 (6 low bits) + Bits 21..22 (2 high bits): weapon look (`1..127`, `0` = none, `128..255` = program shots).
 * - Bits 23..25 (3 bits): CS wear visual finish code (`0` = none/standard, `1`=FN, `2`=MW, `3`=FT, `4`=WW, `5`=BS).
 */
const LOW_SHIFT = 12;
const LOW_MASK = 63;
const HIGH_SHIFT = 21;
const HIGH_MASK = 3;
const WEAR_SHIFT = 23;
const WEAR_MASK = 7;

export const hasLook = (kind: WeaponId): kind is LookId => (WEAPON_LOOKS as readonly WeaponId[]).includes(kind);

export function lookFlags(kind: WeaponId): number {
    const idx = (WEAPON_LOOKS as readonly WeaponId[]).indexOf(kind) + 1;
    if (idx <= 0) return 0;
    return ((idx & LOW_MASK) << LOW_SHIFT) | (((idx >>> 6) & HIGH_MASK) << HIGH_SHIFT);
}

export function lookOf(styleFlags: number): LookId | undefined {
    const low = (styleFlags >>> LOW_SHIFT) & LOW_MASK;
    const high = (styleFlags >>> HIGH_SHIFT) & HIGH_MASK;
    const idx = low | (high << 6);
    return idx > 0 ? WEAPON_LOOKS[idx - 1] : undefined;
}

export function wearFlags(wear?: number): number {
    const code = wearVisualCode(wear);
    return code ? (code & WEAR_MASK) << WEAR_SHIFT : 0;
}

export function wearCodeOfFlags(styleFlags: number): 0 | 1 | 2 | 3 | 4 | 5 {
    const code = (styleFlags >>> WEAR_SHIFT) & WEAR_MASK;
    return code >= 1 && code <= 5 ? (code as 1 | 2 | 3 | 4 | 5) : 0;
}
