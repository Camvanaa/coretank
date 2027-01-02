import type { Rarity } from "./rarity";
import type { WeaponId } from "./weapons";
import { highestInscribed } from "../program/cost";
import type { EtchedBarrel } from "../program/types";

type Curve = readonly [number, number, number, number, number, number, number, number];

/** The sandbox level and the last level that changes the tank itself. */
export const DEFAULT_TANK_LEVEL = 45;
export const combatLevel = (level: number) => Math.min(level, DEFAULT_TANK_LEVEL);

export interface Multipliers {
    readonly damage: Curve;
    readonly penetration: Curve;
    readonly plate: Curve;
    /** For Repair Beams. Without it they restore a share of the maximum health. */
    readonly healing?: Curve;
    readonly skillDamage: Curve;
    readonly health: (level: number) => number;
    /** On top of `health` for the tank itself, not for what its skills put up. */
    readonly hull: number;
    readonly body: (level: number) => number;
    /** Expedition hull and Spiked Armor scaling for non-projectile ramming; omitted in PvP. */
    readonly ram?: { readonly hull: number; readonly spikes: number };
}

const double = [1, 2, 4, 8, 16, 32, 64, 128] as const;
const between = [1, 2.5, 6.25, 15.625, 39.0625, 97.65625, 244.140625, 610.3515625] as const;
const triple = [1, 3, 9, 27, 81, 243, 729, 2187] as const;
const rift = [1, 1.3, 1.8, 2.3, 2.9, 3.6, 4.4, 5.4] as const;
const flat = [1, 1, 1, 1, 1, 1, 1, 1] as const;
const growth = (level: number) => 12 ** ((combatLevel(level) - 1) / 44);

export const expedition: Multipliers = {
    damage: triple,
    penetration: between,
    plate: double,
    skillDamage: triple,
    // Rises faster than body damage at first: up to level 30 the ground asks for a higher rarity every few levels
    health: level => {
        const gained = combatLevel(level) - 1;
        return 2.5 * 30 ** ((gained / 44) ** 0.7) * 50 / (50 + 2 * gained);
    },
    hull: 3,
    body: growth,
    ram: { hull: 0.1, spikes: 8 },
};

export const pvp: Multipliers = {
    damage: rift,
    penetration: flat,
    plate: rift,
    healing: rift,
    skillDamage: flat,
    health: () => 1,
    hull: 1,
    body: () => 1,
};

export const FIRE_POINTS: Readonly<Record<WeaponId, number>> = {
    cannon: 8, gunner: 2, sniper: 5, machinegun: 8, destroyer: 9, hunter: 4, streamliner: 5,
    frost: 5, venom: 6, scattergun: 7, ricochet: 7, harpoon: 4, mortar: 7, boomerang: 7,
    snowcannon: 7, gravityshell: 6, laser: 7, flamethrower: 7, dronebay: 3, autodrone: 1,
    factory: 4, trapper: 6, rocket: 7, arccoil: 6,
    lance: 6, orbitblades: 6, netgun: 4, arbalest: 7, beastcage: 4, wardrum: 0, crest: 0, fang: 0,
    thruster: 0, shieldplate: 0, repairbeam: 0, autoturret: 0, spikes: 0, magnet: 0, nanobots: 0,
    lightningrod: 6, sonichorn: 5, windtunnel: 5, capacitorgun: 6, railgun: 7, wiregun: 6, interceptor: 0,
    torpedotube: 7, frostanchor: 5, minelayer: 6, burrower: 7, skimmer: 6, sunder: 5, fogcannon: 5,
    cruciblecannon: 8, splitcore: 7, slabcaster: 6, slagpourer: 7, cindershot: 6, overheater: 8, recaster: 6,
    tidelance: 8, briarburst: 7, fulminator: 8, rimewheel: 7, sunflare: 9,
    acidsprayer: 7, leafblade: 7, pheromone: 6, broodcannon: 8,
    sundial: 8, bandage: 7, scarabgun: 7, hourglass: 9,
    frostshard: 7, voltpulse: 7, pyrocore: 8, hydrojet: 7, quakeround: 8, briarneedle: 6, galereaver: 7,
    /** Those of its program count instead (shared/src/program/cost.ts). */
    etched: 0,
};

/** The rarity that counts for the damage of a weapon. That of a Thruster goes into its thrust alone. */
export const damageRarity = (kind: WeaponId, rarity: Rarity): Rarity => kind === "thruster" ? 0 : rarity;

export const isFunctionPiece = (kind: WeaponId) => kind !== "etched" && FIRE_POINTS[kind] === 0;

export function highestBarrel(weapons: readonly { kind: WeaponId; rarity: Rarity; etched?: EtchedBarrel }[]): Rarity {
    let highest: Rarity = 0;
    for (const w of weapons) {
        const rarity = w.etched ? highestInscribed(w.etched.program) ?? 0 : w.rarity;
        if (!isFunctionPiece(w.kind) && rarity > highest) highest = rarity;
    }
    return highest;
}

const healthParams = new Set(["maxForcefield", "podHealth", "rocketHealth", "laserPenetrationFactor", "turretHealth",
    "rocketPenetrationFactor", "orbHealth", "maxShield", "regenPerSec", "plateHealth", "damagePerDefensePoint", "beaconHealth"]);
const damageParams = new Set(["executeDamage", "decoyBlastDamage", "laserDamageFactor", "rocketDamage", "rocketDamageFactor", "orbDamage",
    "blastBaseDamage", "blastBodyDamagePerPoint", "bulletDamageFactor", "stormDamage", "stingerDamage", "droneDamageFactor", "arcDamage"]);

/** Preview a talent-adjusted skill. In battle the owner may level up or change weapons during the skill. */
export function scaleSkill<T extends { params: Readonly<Record<string, number>> }>(skill: T, mode: Multipliers, level: number, rarity: Rarity): T {
    const params = { ...skill.params };
    for (const key in params) {
        if (healthParams.has(key)) params[key] = Math.round(params[key] * mode.health(level) * 100) / 100;
        if (damageParams.has(key)) params[key] *= mode.skillDamage[rarity];
    }
    return { ...skill, params };
}
