import type { WeaponId } from "./catalog/weapons";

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
] as const satisfies readonly WeaponId[];

export type LookId = (typeof WEAPON_LOOKS)[number];

/** Above the recoil bit, an Overheater sends temperature in percent and a separate lock bit. */
export const OVERHEAT_LOCK = 128;
/** Above the recoil bit, a Recaster sends stored scrap and an active-intake flag. */
export const RECAST_INHALING = 128;

/** Bits 12 to 17 of the style flags hold the number, from 1; 0 is an entity without such a picture. */
const SHIFT = 12, MASK = 63;

export const hasLook = (kind: WeaponId): kind is LookId => (WEAPON_LOOKS as readonly WeaponId[]).includes(kind);
export const lookFlags = (kind: WeaponId): number => (WEAPON_LOOKS as readonly WeaponId[]).indexOf(kind) + 1 << SHIFT;
export const lookOf = (styleFlags: number): LookId | undefined => WEAPON_LOOKS[(styleFlags >>> SHIFT & MASK) - 1];
