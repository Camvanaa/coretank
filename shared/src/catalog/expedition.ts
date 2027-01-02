import { FIELDS_MAP } from "./fieldsMap";
import { WASTES_MAP } from "./wastesMap";
import { RUINS_MAP } from "./ruinsMap";
import { CITADEL_MAP } from "./citadelMap";
import { COLOSSEUM_MAP } from "./colosseumMap";
import { STORMHEIGHTS_MAP } from "./stormheightsMap";
import { FROZENSEA_MAP } from "./frozenseaMap";
import { FIRSTFORGE_MAP } from "./firstforgeMap";
import { ANTHILL_MAP } from "./anthillMap";
import { PYRAMID_MAP } from "./pyramidMap";
import { ANTHILL_BOSSES, ANTHILL_MOVES, ANTHILL_SPECIES } from "./anthillMobs";
import { PYRAMID_BOSSES, PYRAMID_MOVES, PYRAMID_SPECIES } from "./pyramidMobs";
import type { ZoneId } from "../layeredMap";
import type { EffectId } from "./effects";
import { STANDARD_WEAPONS, type WeaponId } from "./weapons";

// Main drops come first, followed by side drops.
function mob(id: string, weapons: WeaponId[], elite = false, mainDrops = 1, exclusive?: WeaponId[]) {
    return { id, weapons, elite, mainDrops, ...(exclusive && { exclusive }) };
}

export type Trait = "hard" | "extraHard" | "heavy" | "charge" | "immuneFreeze" | "immunePoison" | "swarm" | "spawner" | "barrage" | "segmented" | "frontShield" | "reflect" | "cloaked" | "rooted";
export type Species = keyof typeof EXPEDITION.species;
export type BossKind = keyof typeof EXPEDITION.bosses;
export const EXPEDITION = {
    cellSize: 500,
    revealDropsAt: 10,
    species: {
        rodder: { hp: 64, damage: 2, radius: 50, sides: 1, traits: ["rooted"], drift: 0, material: "alloy" },
        windvane: { hp: 56, damage: 2, radius: 56, sides: 1, traits: [], drift: 4.6, material: "standard" },
        capacitor: { hp: 115, damage: 2, radius: 64, sides: 1, traits: ["heavy"], drift: 3.4, material: "alloy" },
        railgunner: { hp: 195, damage: 3, radius: 72, sides: 1, traits: ["hard"], drift: 5.6, material: "alloy" },
        sparkmoth: { hp: 20, damage: 2, radius: 28, sides: 1, traits: ["swarm"], drift: 9.6, material: "soft" },
        thunderdrum: { hp: 105, damage: 2, radius: 68, sides: 1, traits: ["heavy"], drift: 3.8, material: "alloy" },
        jammer: { hp: 68, damage: 0, radius: 52, sides: 1, traits: ["rooted"], drift: 0, material: "alloy" },
        herald: { hp: 440, damage: 5, radius: 125, sides: 1, traits: ["heavy"], drift: 0, material: "alloy" },
        relay: { hp: 16, damage: 0, radius: 32, sides: 1, traits: ["rooted"], drift: 0, material: "alloy" },
        gladiator: { hp: 90, damage: 4, radius: 64, sides: 1, traits: ["frontShield"], drift: 2, material: "alloy" },
        retiarius: { hp: 60, damage: 4, radius: 54, sides: 1, traits: [], drift: 2, material: "standard" },
        ballista: { hp: 85, damage: 4, radius: 66, sides: 1, traits: ["hard","rooted"], drift: 0, material: "alloy" },
        drummer: { hp: 55, damage: 1, radius: 52, sides: 1, traits: [], drift: 2, material: "standard" },
        chariot: { hp: 190, damage: 4, radius: 88, sides: 1, traits: ["heavy"], drift: 0, material: "alloy" },
        beastmaster: { hp: 170, damage: 3, radius: 62, sides: 1, traits: ["spawner"], drift: 2, material: "standard" },
        beast: { hp: 26, damage: 3, radius: 34, sides: 1, traits: [], drift: 2, material: "standard" },
        champion: { hp: 420, damage: 5, radius: 120, sides: 1, traits: ["heavy","frontShield"], drift: 0, material: "alloy" },
        bolt: { hp: 2, damage: 4, radius: 18, sides: 1, traits: [], drift: 0, material: "none" },
        rod: { hp: 40, damage: 0, radius: 52, sides: 1, traits: ["rooted"], drift: 0, material: "alloy" },
        egg: { hp: 14, damage: 0, radius: 40, sides: 1, traits: ["rooted"], drift: 0, material: "soft" },
        blade: { hp: 1, damage: 0, radius: 42, sides: 1, traits: [], drift: 0, material: "alloy" },
        mirror: { hp: 66, damage: 3, radius: 62, sides: 4, traits: ["reflect"], drift: 1, material: "stone" },
        wraith: { hp: 32, damage: 4, radius: 36, sides: 3, traits: ["cloaked"], drift: 2, material: "soft" },
        alphaPentagon: { hp: 320, damage: 5, radius: 148, sides: 5, traits: ["extraHard","heavy"], drift: 0.7, material: "stone" },
        fallenTank: { hp: 220, damage: 4, radius: 82, sides: 1, traits: [], drift: 2, material: "alloy" },
        catapult: { hp: 75, damage: 2, radius: 72, sides: 1, traits: [], drift: 0.8, material: "stone" },
        stone: { hp: 4, damage: 2, radius: 27, sides: 1, traits: [], drift: 0, material: "none" },
        cluster: { hp: 90, damage: 0, radius: 62, sides: 1, traits: ["rooted","immunePoison"], drift: 0, material: "stone" },
        prism: { hp: 58, damage: 2, radius: 56, sides: 1, traits: [], drift: 1, material: "stone" },
        ember: { hp: 34, damage: 2, radius: 42, sides: 1, traits: ["immunePoison"], drift: 3, material: "soft" },
        tombstone: { hp: 70, damage: 0, radius: 56, sides: 1, traits: ["rooted","immunePoison"], drift: 0, material: "stone" },
        fallenBooster: { hp: 240, damage: 4, radius: 105, sides: 1, traits: ["heavy"], drift: 0, material: "alloy" },
        fallenOverlord: { hp: 240, damage: 4, radius: 105, sides: 1, traits: ["heavy"], drift: 0, material: "alloy" },
        sentry: { hp: 60, damage: 3, radius: 64, sides: 1, traits: ["hard","barrage"], drift: 0, material: "alloy" },
        shieldBearer: { hp: 65, damage: 4, radius: 65, sides: 5, traits: ["frontShield"], drift: 1, material: "alloy" },
        rogueTank: { hp: 200, damage: 3, radius: 62, sides: 1, traits: [], drift: 2, material: "alloy" },
        rocketNest: { hp: 60, damage: 3, radius: 68, sides: 6, traits: ["hard"], drift: 0, material: "alloy" },
        carrier: { hp: 230, damage: 3, radius: 95, sides: 6, traits: ["spawner"], drift: 1, material: "alloy" },
        defender: { hp: 460, damage: 5, radius: 130, sides: 3, traits: ["heavy"], drift: 0, material: "alloy" },
        shell: { hp: 2, damage: 2, radius: 14, sides: 1, traits: [], drift: 0, material: "none" },
        missile: { hp: 6, damage: 4, radius: 24, sides: 3, traits: [], drift: 0, material: "none" },
        mine: { hp: 4, damage: 3, radius: 30, sides: 3, traits: [], drift: 0, material: "none" },
        minion: { hp: 10, damage: 1, radius: 32, sides: 4, traits: [], drift: 0, material: "none" },
        crasherPack: { hp: 17, damage: 2, radius: 32, sides: 3, traits: ["swarm"], drift: 3, material: "soft" },
        charger: { hp: 47, damage: 5, radius: 60, sides: 3, traits: ["charge"], drift: 2, material: "standard" },
        frostCrystal: { hp: 60, damage: 2, radius: 60, sides: 6, traits: ["immuneFreeze"], drift: 1, material: "stone" },
        venomStar: { hp: 42, damage: 2, radius: 57, sides: 5, traits: ["immunePoison","barrage"], drift: 1.4, material: "standard" },
        venomShot: { hp: 2, damage: 3, radius: 16, sides: 1, traits: [], drift: 0, material: "none" },
        sandWyrm: { hp: 32, damage: 2, radius: 43, sides: 5, traits: ["segmented"], drift: 2, material: "stone" },
        sandstorm: { hp: 45, damage: 2, radius: 46, sides: 1, traits: ["immunePoison"], drift: 4, material: "soft" },
        antlion: { hp: 62, damage: 6, radius: 62, sides: 1, traits: ["rooted"], drift: 0, material: "stone" },
        snowball: { hp: 34, damage: 3, radius: 44, sides: 1, traits: ["immuneFreeze"], drift: 0, material: "standard" },
        icewright: { hp: 45, damage: 2, radius: 54, sides: 1, traits: ["immuneFreeze"], drift: 1.6, material: "stone" },
        mudling: { hp: 50, damage: 3, radius: 62, sides: 1, traits: [], drift: 1.2, material: "soft" },
        sporecap: { hp: 30, damage: 2, radius: 48, sides: 1, traits: ["rooted","immunePoison"], drift: 0, material: "soft" },
        mimic: { hp: 60, damage: 4, radius: 46, sides: 1, traits: [], drift: 0, material: "standard" },
        pylon: { hp: 62, damage: 3, radius: 52, sides: 1, traits: ["rooted"], drift: 0, material: "alloy" },
        barrel: { hp: 30, damage: 6, radius: 48, sides: 1, traits: ["rooted"], drift: 0, material: "standard" },
        magnet: { hp: 120, damage: 4, radius: 68, sides: 1, traits: ["heavy"], drift: 0, material: "alloy" },
        repairer: { hp: 36, damage: 1, radius: 44, sides: 1, traits: [], drift: 1.6, material: "standard" },
        burrower: { hp: 56, damage: 4, radius: 56, sides: 1, traits: [], drift: 1.2, material: "stone" },
        sucker: { hp: 20, damage: 2, radius: 30, sides: 1, traits: [], drift: 2, material: "soft" },
        summoner: { hp: 500, damage: 6, radius: 125, sides: 4, traits: ["heavy"], drift: 0, material: "alloy" },
        cube: { hp: 9, damage: 2, radius: 29, sides: 4, traits: [], drift: 0, material: "none" },
        ward: { hp: 14, damage: 1, radius: 42, sides: 4, traits: [], drift: 0, material: "stone" },
        square: { hp: 10, damage: 2, radius: 39, sides: 4, traits: [], drift: 1.4, material: "standard" },
        triangle: { hp: 32, damage: 5, radius: 48, sides: 3, traits: ["charge"], drift: 1.6, material: "standard" },
        pentagon: { hp: 95, damage: 4, radius: 72, sides: 5, traits: ["heavy"], drift: 0.8, material: "stone" },
        crasher: { hp: 14, damage: 2, radius: 31, sides: 3, traits: ["swarm"], drift: 3, material: "soft" },
        hive: { hp: 80, damage: 3, radius: 75, sides: 6, traits: ["spawner"], drift: 0, material: "standard" },
        thicket: { hp: 66, damage: 2, radius: 72, sides: 1, traits: [], drift: 0, material: "soft" },
        marble: { hp: 8, damage: 1, radius: 31, sides: 1, traits: [], drift: 2, material: "stone" },
        harvester: { hp: 150, damage: 2, radius: 85, sides: 1, traits: ["frontShield"], drift: 0, material: "alloy" },
        snarevine: { hp: 55, damage: 2, radius: 50, sides: 1, traits: [], drift: 0, material: "soft" },
        gunboat: { hp: 60, damage: 2, radius: 60, sides: 1, traits: ["barrage"], drift: 0, material: "standard" },
        boulder: { hp: 110, damage: 4, radius: 66, sides: 1, traits: [], drift: 0, material: "stone" },
        courier: { hp: 90, damage: 0, radius: 62, sides: 1, traits: [], drift: 4, material: "standard" },
        drone: { hp: 6, damage: 1, radius: 21, sides: 3, traits: [], drift: 0, material: "none" },
        guardian: { hp: 360, damage: 6, radius: 135 * Math.SQRT1_2, sides: 3, traits: ["heavy"], drift: 0, material: "alloy" },
        // Frozen Sea
        iciclespire: { hp: 66, damage: 2, radius: 50, sides: 6, traits: ["rooted","immuneFreeze"], drift: 0, material: "stone" },
        seamine: { hp: 48, damage: 2, radius: 46, sides: 1, traits: ["heavy"], drift: 2.6, material: "alloy" },
        icediver: { hp: 62, damage: 3, radius: 54, sides: 5, traits: ["immuneFreeze"], drift: 5.2, material: "stone" },
        iceskiff: { hp: 46, damage: 3, radius: 48, sides: 3, traits: ["charge"], drift: 17.6, material: "standard" },
        hullcracker: { hp: 210, damage: 4, radius: 78, sides: 4, traits: ["heavy"], drift: 5.8, material: "alloy" },
        foghorn: { hp: 74, damage: 1, radius: 56, sides: 6, traits: ["rooted","immuneFreeze"], drift: 0, material: "stone" },
        torpedoboat: { hp: 72, damage: 2, radius: 62, sides: 3, traits: ["barrage"], drift: 5.6, material: "standard" },
        icebreaker: { hp: 480, damage: 6, radius: 135, sides: 5, traits: ["heavy","immuneFreeze"], drift: 0, material: "alloy" },
        icePillar: { hp: 11, damage: 2, radius: 55, sides: 6, traits: ["rooted","immuneFreeze"], drift: 0, material: "stone" },
        torpedo: { hp: 4, damage: 2, radius: 18, sides: 3, traits: [], drift: 0, material: "none" },
        // First Forge
        moldpress: { hp: 110, damage: 3, radius: 68, sides: 1, traits: ["heavy","hard"], drift: 3.6, material: "alloy" },
        slagladle: { hp: 74, damage: 2, radius: 58, sides: 1, traits: ["immunePoison"], drift: 4.6, material: "alloy" },
        cindermite: { hp: 24, damage: 2, radius: 29, sides: 1, traits: ["swarm","immunePoison"], drift: 11, material: "soft" },
        forgehammer: { hp: 235, damage: 4, radius: 86, sides: 1, traits: ["heavy"], drift: 6.2, material: "alloy" },
        conduitvalve: { hp: 86, damage: 0, radius: 58, sides: 1, traits: ["rooted","immunePoison"], drift: 0, material: "alloy" },
        uncast: { hp: 92, damage: 3, radius: 60, sides: 1, traits: ["hard"], drift: 5.8, material: "alloy" },
        heatsink: { hp: 125, damage: 2, radius: 68, sides: 1, traits: ["heavy","immunePoison"], drift: 2.8, material: "alloy" },
        forgeheart: { hp: 620, damage: 6, radius: 150, sides: 1, traits: ["heavy","immunePoison"], drift: 0, material: "alloy" },
        vent: { hp: 14, damage: 0, radius: 40, sides: 1, traits: ["rooted"], drift: 0, material: "alloy" },
        ...ANTHILL_SPECIES,
        ...PYRAMID_SPECIES,
    },
    // A Boss of the highest usual rarity, Ultra, may be Super instead. Whoever is within `margin` of its arena sees its health
    // and keeps it from starting afresh
    arena: { resetMs: 30000, margin: 650, minMs: 300000, maxMs: 600000, superChance: .1, firstforgeSuperChance: .2, leash: 1500 },
    // tools/super-rate.mjs: a replacement rolls at full odds, a new block or Courier at one hundredth.
    supers: { chance: [.00063,.000945,.00126,.001575,.001764,.00189,.01], quietMs: 7200000, firstforgeMul: 2.5, firstforgeQuietMs: 3600000, stayMs: 1800000, restMs: 300000, escortMs: 60000 },
    // Ticks, units/tick and multiples of damage[rarity]. Fractional deadlines round up on the shared clock.
    superSkills: {
        range: 1300, retaliation: 2200, memory: 250, first: 30, haste: .7, recovery: 50, vulnerable: .25,
        rarity: 5, safe: 200, waveGap: 50 * Math.PI / 180,
        passive: ["square", "pentagon", "marble", "thicket", "boulder", "alphaPentagon", "sporecap", "barrel", "cluster",
            "tombstone", "triangle", "harvester", "shieldBearer", "mirror", "frostCrystal", "courier"],
        sporecap: { every: 50, warn: 20, loss: .02, limit: 6, speed: 6, lasts: 200, radius: 120, grow: 320, death: 520, hit: 5 },
        square: { every: 200, warn: 25, length: 900, width: 180, count: 4, hit: 10, push: 30 },
        triangle: { every: 225, warn: 20, count: 3, gap: 12.5, down: 62.5 },
        pentagon: { every: 250, warn: 50, reach: 750, pull: .6, radius: 420, hit: 14 },
        crasher: { every: 300, warn: 30, form: 20, count: 5, radius: 480, gap: 70 * Math.PI / 180, speed: 24, through: 120, hit: 6, attempts: 24 },
        hive: { every: 250, warn: 20, count: 8, multiplier: 1.6, lasts: 100, launch: 240, attempts: 48 },
        thicket: { every: 125, warn: 20, count: 8, radius: 95, spacing: 190, lasts: 150, interval: 20, hit: 6, slow: .35 },
        marble: { every: 225, warn: 20, pushRadius: 400, speed: 24, path: 3600, bounces: 5, hit: 10, down: 50 },
        harvester: { every: 200, warn: 20, length: 1000, width: 240, flight: 25, hit: 10 },
        snarevine: { every: 200, warn: 22.5, count: 3, radius: 140, hit: 6, root: 25 },
        gunboat: { every: 200, warn: 0, count: 6, spacing: 190, interval: 6.25, flight: 30, radius: 150, hit: 10 },
        boulder: { every: 225, warn: 25, speed: 24, path: 2400, hit: 10, count: 6, spread: 450, flight: 25, radius: 110, stoneHit: 8, down: 50 },
        courier: { every: 200, warn: 0, smoke: 320, lasts: 125, count: 3, radius: 120, hit: 8, arm: 20, behind: 500, spacing: 250, refresh: 2 },
        sandstorm: { every: 225, warn: 20, lasts: 150, radius: 110, count: 3, interval: 25, hit: 8, speed: 6, turn: 2*Math.PI/150, push: 30 },
        antlion: { every: 0, warn: 0, range: 1600, count: 3, interval: 20, flight: 20, radius: 160, hit: 8, slow: .4, lasts: 50 },
        sandWyrm: { every: 200, warn: 20, interval: 3 },
        frostCrystal: { every: 200, warn: 25, radius: 900, lasts: 40, hit: 10, slow: .5, slowTicks: 50 },
        crasherPack: { every: 250, warn: 30, form: 20, count: 5, length: 1100, width: 520, step: 100, speed: 25, hit: 10 },
        charger: { every: 0, warn: 25, width: 140, lasts: 100, interval: 10, hit: 4, slow: .3, down: 62.5 },
        snowball: { every: 0, warn: 0, count: 5, down: 60, spread: 280, attempts: 40 },
        icewright: { every: 250, warn: 35, cage: 330, perArc: 5, exit: 260, radius: 250, hit: 14 },
        venomStar: { every: 225, warn: 20, lasts: 75, streams: 5, volleys: 8, turn: 2*Math.PI },
        mudling: { every: 175, warn: 22.5, range: 900, hit: 8 },
        sentry: { every: 225, warn: 20, lasts: 75, streams: 2, volleys: 15, turn: 2*Math.PI, overheat: 62.5 },
        shieldBearer: { every: 175, warn: 22.5, half: 55*Math.PI/180, length: 620, hit: 10, push: 30, lowered: 62.5 },
        rogueTank: { every: 225, warn: 25, distance: 450, speed: 30, missiles: 6, mines: 3, minions: 2, spread: .18 },
        pylon: { every: 225, warn: 22.5, lasts: 150, offset: 250, attempts: 16, color: 0x6ad1ff },
        rocketNest: { every: 200, warn: 25, lasts: 37.5, count: 10, spread: .14 },
        carrier: { every: 250, warn: 0, count: 4, spacing: 200, length: 1400, speed: 20, bombs: 9, flight: 25, radius: 110, hit: 8 },
        barrel: { every: 200, warn: 20, count: 3, flight: 25, fuse: 40, radius: 230, hit: 14, spacing: 300, size: .5 },
        magnet: { every: 250, warn: 100, limit: 24, orbit: 240, turn: .08 },
        repairer: { every: 250, warn: 37.5, loss: .01, limit: 3, distance: 300, attempts: 20 },
        burrower: { every: 0, warn: 20, count: 6, length: 520, width: 90, hit: 10 },
        sucker: { every: 250, warn: 0, count: 4, spread: 350, hatch: 62.5, crack: 15, limit: 6, attempts: 40 },
        mimic: { every: 350, warn: 0, count: 4, spread: 450, trigger: 110, radius: 150, hit: 8, lasts: 200, slit: 6, period: 50, arm: 20, attempts: 40 },
        fallenTank: { every: 225, warn: 30, radius: 300, hit: 14, push: 30, shells: 12, mines: 8, down: 50 },
        alphaPentagon: { every: 350, warn: 175, count: 5, orbit: 470, turns: 1.5, aim: 25, length: 1100, speed: 44, hit: 10 },
        mirror: { every: 150, warn: 30, blocks: 12, length: 1400, width: 130, hit: 14 },
        wraith: { every: 0, warn: 25, shadows: 2, gap: 8.75, turn: Math.PI/3, hit: 10 },
        catapult: { every: 225, warn: 0, targets: 3, count: 5, gap: 11.25, near: 400, radius: 190, hit: 8 },
        cluster: { every: 200, warn: 25, count: 6, length: 900, width: 60, gap: 20, turn: Math.PI/6, hit: 10 },
        prism: { every: 0, warn: 25, spread: 26*Math.PI/180, reverse: 20 },
        ember: { every: 225, warn: 25, width: 1000, gap: 260, count: 10, beforeGap: 3, radius: 50, speed: 6, lasts: 125 },
        tombstone: { every: 250, warn: 40, count: 3, spread: 500, blocked: 90, health: .5, limit: 6, attempts: 36 },
        guardian: { every: 250, warn: 25, radius: 1500, gap: 30, turn: Math.PI/2, lasts: 40, hit: 14 },
        summoner: { every: 250, warn: 25, count: 14, width: 2000, gap: 420, speed: 10, distance: 1800 },
        defender: { every: 0, warn: 25, radius: 170, hit: 10 },
        fallenOverlord: { every: 300, warn: 25, count: 16, radius: 520, inner: 120, close: 62.5, gap: 70*Math.PI/180 },
        fallenBooster: { every: 0, warn: 25, lasts: 100, width: 150 },
        gladiator: { every: 200, warn: 25, inner: 200, outer: 480, hit: 10, push: 30, open: 62.5 },
        retiarius: { every: 250, warn: 25, count: 5, spread: 420, radius: 170, slow: .5, lasts: 40, targets: 3, aim: 20, hit: 10, down: 62.5 },
        ballista: { every: 225, warn: 25, count: 5, length: 1900, width: 36, step: Math.PI/15, turn: Math.PI/30, gap: 25, hit: 10, empty: 75 },
        drummer: { every: 250, warn: 22.5, beats: 3, gap: 25, radii: [0,260,520,780], hit: 8 },
        chariot: { every: 250, warn: 30, length: 1800, width: 420, speed: 36, hit: 14, push: 30, down: 62.5 },
        beastmaster: { every: 300, warn: 20, count: 6, radius: 420, gap: 10, hit: 8, attempts: 12 },
        champion: { every: 300, warn: 30, rounds: 3, count: 5, targets: 3, gap: 20, radius: 150, hit: 10, lasts: 150, stake: 24, down: 62.5, attempts: 60 },
        rodder: { every: 225, warn: 25, count: 9, gap: 6, spacing: 260, radius: 130, hit: 10 },
        windvane: { every: 250, warn: 25, count: 4, lasts: 60, turn: 90, half: 20, length: 900, force: .6, interval: 15, hit: 6 },
        capacitor: { every: 250, warn: 50, radii: [360,620,880], width: 220, gap: 18, hit: 10, down: 60 },
        railgunner: { every: 200, warn: 25, offsets: [-260,260,0], gap: 10, hit: 12 },
        sparkmoth: { every: 300, warn: 25, form: 20, count: 4, radius: 420, lasts: 75, hit: 5, attempts: 16 },
        thunderdrum: { every: 225, warn: 25, count: 4, gap: 20, turn: 45, hit: 9 },
        jammer: { every: 250, warn: 25, radius: 900, width: 60, lasts: 100, hit: 8 },
        herald: { every: 300, warn: 25, count: 5, rounds: 3, width: 180, length: 1400, turn: 36, gap: 2, hit: 8 },
        iciclespire: { every: 200, warn: 25, length: 900, count: 5, angle: 50, gap: 2, lasts: 125, hit: 10 },
        seamine: { every: 225, warn: 25, count: 6, spread: 340, gap: 8, radius: 170, hit: 10 },
        icediver: { every: 225, warn: 22, count: 3, radius: 150, hit: 10, down: 60 },
        iceskiff: { every: 250, warn: 25, radius: 480, arc: 270, width: 90, lasts: 100, slow: .4, interval: 10, burn: 5, dash: 20, speed: 36, hit: 10, limit: 600 },
        hullcracker: { every: 225, warn: 22, again: 20, half: 55, length: 560, hit: 12, down: 60 },
        foghorn: { every: 250, warn: 25, radius: 1000, lasts: 45, hit: 9 },
        torpedoboat: { every: 200, warn: 22, count: 7, spread: .17, hit: 4, peak: 9 },
        icebreaker: { every: 300, warn: 25, spacing: 520, length: 2800, speed: 140, lasts: 150 },
        moldpress: { every: 225, warn: 25, again: 22, side: 260, hit: 12 },
        slagladle: { every: 250, warn: 25, half: 60, radius: 700, sweep: 40, hit: 10, burn: 3, cool: 60 },
        cindermite: { every: 250, form: 25, warn: 20, count: 6, radius: 380, attempts: 12, gap: 12, speed: 38, hit: 9, fuse: 30, blast: 130 },
        forgehammer: { every: 250, warn: 25, radius: 560, width: 150, lasts: 100, turns: 2, hit: 12, interval: 25, speed: 3, down: 60 },
        conduitvalve: { every: 225, warn: 25, nextWarn: 20, rounds: 3, count: 4, length: 1000, width: 150, spray: 15, hit: 9 },
        uncast: { every: 225, warn: 22, rounds: 3, count: 3, spread: .22, hit: 8, overheat: 90 },
        heatsink: { every: 250, warn: 25, lasts: 60, reach: 900, pull: .6, markAt: 35, radius: 420, hit: 12, down: 60 },
        forgeheart: { every: 300, warn: 25, rounds: 3, lasts: 40, radius: 1500, gap: 70, turn: 30, hit: 9 },
        ...ANTHILL_MOVES.antSuper,
        ...PYRAMID_MOVES.superSkills,
    },
    firstFill: .01,
    bosses: {
        champion: { rarity: 6, thresholds: [60,30], weapons: ["lance","orbitblades","netgun","arbalest","beastcage","wardrum","crest","fang",
            "shieldplate","destroyer","harpoon","sniper"] as WeaponId[] },
        fallenBooster: { rarity: 6, thresholds: [60,30], weapons: STANDARD_WEAPONS.map(w => w.id) },
        fallenOverlord: { rarity: 6, thresholds: [60,30], weapons: STANDARD_WEAPONS.map(w => w.id) },
        defender: { rarity: 6, thresholds: [60,30], weapons: ["autoturret","rocket","factory","autodrone","trapper","arccoil","shieldplate","repairbeam","gravityshell"] as WeaponId[] },
        summoner: { rarity: 6, thresholds: [60,30], weapons: ["frost","venom","hunter","streamliner","destroyer","boomerang","snowcannon"] as WeaponId[] },
        guardian: { rarity: 6, thresholds: [50,20], weapons: ["dronebay","trapper","machinegun","autoturret","harpoon","mortar"] as WeaponId[] },
        herald: { rarity: 6, thresholds: [60,30], fixed: 2,
            weapons: ["lightningrod", "sonichorn", "windtunnel", "capacitorgun", "railgun", "wiregun", "interceptor"] as WeaponId[] },
        icebreaker: { rarity: 6, thresholds: [60,30], fixed: 2,
            weapons: ["torpedotube", "frostanchor", "minelayer", "burrower", "skimmer", "sunder", "fogcannon"] as WeaponId[] },
        forgeheart: { rarity: 6, thresholds: [60,30], fixed: 2,
            weapons: ["cruciblecannon", "splitcore", "slabcaster", "slagpourer", "cindershot", "overheater", "recaster"] as WeaponId[] },
        ...ANTHILL_BOSSES,
        ...PYRAMID_BOSSES,
    },
    // Stay where they are, whatever pulls at them, as does whatever has the trait of that name.
    rooted: ["hive", "thicket", "snarevine", "sentry", "rocketNest", "ward"],
    // Status effects that never take hold on a Boss, on top of its traits.
    bossImmune: ["lockdown", "levitate"] as EffectId[],
    // Notice every `look` ticks; give up at `lose` times the range. Speeds are in units per tick.
    aggression: {
        fieldsFrom: 2, range: 1000, look: 5, lose: 1.5, triangle: 700, harvester: 1200, frostCrystal: 400, mirror: 900,
        speed: { square: 5, pentagon: 3.5, marble: 7, alphaPentagon: 2.5, mirror: 2.5, thunderdrum: 3.8, capacitor: 3.4 },
        boulder: { range: 600, speed: 8, rest: 50 },
        alert: { range: 700, ticks: 250, interval: 25 },
        pace: [1, 1, 1, 1, 1, .75, .64, .64], leadFrom: 5, lead: 20, strafe: [40, 80], retry: 10,
        far: { from: 2, span: 4, power: 1.5, ultra: 2500, cap: 3000, stop: 1200, shotSpeed: 1.35, shotSpeedCap: 1.4, charge: 1.5 },
    },
    swarm: { min: 3, max: 5, range: 920, speed: 8, droneSpeed: 10, lifetime: 200, interval: 65, limit: 4 },
    // Ordinary attacks: ticks, units/tick, radians and multiples of damage[rarity]. Only intervals follow pace.
    mobMoves: {
        epic: 3, life: 70, refresh: 2, dodgeSpeed: 13.2,
        square: { interval: 70, warn: 8, count: 4, speed: 20, life: 36, hit: 3, again: 8 },
        triangle: { count: 3, half: .5235987755982988, speed: 17, life: 54, hit: 3, wait: 10, warn: 16 },
        pentagon: { interval: 110, warn: 20, count: 5, length: 420, width: 80, hit: 6, again: 15, outer: 560 },
        crasher: { side: 1.0471975511965976, near: 260, boost: 1.4, lasts: 25, limit: 225 },
        hive: { loss: .15, warn: 8, count: 8, half: .35, speed: 18, life: 33, hit: 2, again: 10 },
        thicket: { interval: 90, warn: 9, range: 520, count: 3, extra: 5, half: .16, wide: .28, speed: 21, life: 53, hit: 4 },
        marble: { count: 6, speed: 14, life: 55, hit: 3, interval: 100, warn: 16, length: 600, roll: 24 },
        harvester: { interval: 125, warn: 20, length: 800, width: 150, speed: 20, hit: 8, step: 75, lasts: 100, slow: .25 },
        snarevine: { interval: 12, speed: 20, life: 53, hit: 2.5, short: 420, width: 80, color: 0x8ad468 },
        gunboat: { interval: 140, warn: 25, count: 3, spacing: 220, radius: 90, hit: 5, lasts: 125 },
        boulder: { speed: 14 },
        courier: { step: 200, radius: 90, lasts: 125, slow: .35, linger: 25 },
        crasherPack: { interval: 80, warn: 13, range: 520, length: 700, speed: 26, hit: 5 },
        charger: { warn: 13, count: 2, extra: 3 },
        frostCrystal: { interval: 90, warn: 10, count: 5, half: .22, speed: 18, life: 40, hit: 3, again: 10, radius: 80, lasts: 75, slow: .3 },
        venomStar: { warn: 8, count: 5, half: .2, speed: 21, life: 53, hit: 4 },
        sandWyrm: { interval: 75, warn: 7, speed: 20, life: 53, hit: 5 },
        coil: { interval: 200, warn: 20, radius: 420, speed: 9, every: 10, hit: 2, limit: 900, gap: 1.2217304763960306, catchUp: 1.5 },
        sandstorm: { interval: 40, count: 2, speed: 18, life: 47, hit: 3 },
        antlion: { interval: 250, dive: 20, warn: 32, near: 500, far: 700, leash: 1200, attempts: 24 },
        snowball: { interval: 45, count: 2, large: 4, speed: 13, life: 35, hit: 2, half: .15 },
        icewright: { warn: 8, count: 2, half: .1, speed: 18, life: 54, hit: 2.5 },
        pillars: { interval: 200, warn: 22, count: 4, spacing: 200, gap: 6, radius: 110, hit: 6 },
        mudling: { interval: 90, warn: 25, count: 3, spacing: 200, radius: 130, hit: 4 },
        sporecap: { interval: 110, speed: 4, hp: 1, life: 200, radius: 120, lasts: 50 },
        sentry: { count: 5, gap: 3, speed: 26, life: 57, hit: 2.5 },
        heavy: { follow: 7, fixed: 12, radius: 32, speed: 35, life: 60, hit: 6 },
        shieldBearer: { interval: 125, range: 800, warn: 15, length: 650, width: 130, speed: 26, hit: 5 },
        bash: { warn: 16, length: 500, speed: 24, hit: 5 },
        rogueTank: { reverse: 25 },
        machinegun: { count: 8, gap: 2, half: 8*Math.PI/180, speed: 26, life: 57, hit: 2 },
        hunter: { count: 2, gap: 3, speed: 26, hit: 3.5 },
        destroyer: { warn: 12, radius: 40, speed: 18, life: 62, hit: 6 },
        mortar: { count: 1, warn: 25, radius: 130, hit: 5 },
        frost: { count: 3, half: 10*Math.PI/180, speed: 26, life: 57, hit: 2, slow: .25, seconds: 1 },
        rocketNest: { every: 3, speed: 12, life: 53, hp: 3, split: 40, count: 4, half: Math.PI/6, hit: 4 },
        vertical: { interval: 175, warn: 28, count: 3, spacing: 200, radius: 130, hit: 5 },
        carrier: { warn: 12, gap: 12, orbit: 220, turn: .04, every: 25, speed: 20, life: 53, hit: 2, length: 700, dive: 30, ram: 4 },
        mimic: { interval: 60, warn: 7, count: 3, half: Math.PI/18, speed: 23, life: 55, hit: 4 },
        landing: { every: 3, count: 6, speed: 16, life: 53, hit: 2 },
        pylon: { warn: 18, range: 900, radius: 110, count: 3, gap: 8, hit: 5 },
        barrel: { warn: 10, range: 350, roll: 9, ticks: 40, count: 8, speed: 18, life: 54, hit: 2 },
        magnet: { interval: 150, warn: 40, reach: 520, pull: .45, radius: 360, hit: 6 },
        scrap: { count: 8, speed: 17, life: 54, hit: 2 },
        repairer: { interval: 150, range: 600, count: 3, extra: 5, share: .08, strong: .12, lasts: 75 },
        sparks: { interval: 40, range: 300, warn: 9, half: 25*Math.PI/180, length: 260, lasts: 15, every: 5, hit: 1.5 },
        rubble: { count: 8, speed: 17, life: 31, hit: 3 },
        sucker: { interval: 90, near: 420, far: 900, warn: 22, count: 3, spacing: 200, radius: 90, hit: 3, lasts: 60, every: 10, burn: 1 },
        colosseumSecondFrom: 5,
        fallenTank: { interval: 125 },
        ac: { warn: 11, count: 7, gap: 2, spacing: 110, speed: 21, life: 53, hit: 4, again: 26 },
        spike: { warn: 18, count: 2, extra: 3, length: 600, speed: 34, hit: 6 },
        megaTrapper: { warn: 22, count: 3, extra: 5, spread: 200, radius: 130, hit: 4, lasts: 150, scale: 2 },
        alphaPentagon: { interval: 175, warn: 9, lasts: 64, every: 8, count: 5, turn: .35, speed: 12, life: 68, hit: 2 },
        alphaQuake: { interval: 150, warn: 22, count: 5, length: 600, width: 110, hit: 8 },
        mirror: { interval: 75, warn: 7, count: 3, half: Math.PI/12, speed: 18, life: 54, hit: 4 },
        shatter: { count: 8, half: Math.PI/3, speed: 17, life: 54, hit: 2 },
        wraith: { wait: 10, warn: 13, hit: 5, shadows: 3, delay: 15, radius: 100, blast: 3 },
        catapult: { warn: 38, count: 5, spread: 170, radius: 90, hit: 3, again: 10 },
        fireStone: { warn: 38, count: 1, radius: 130, hit: 3, fire: 110, lasts: 75, burn: 1.5 },
        cluster: { interval: 75, range: 900, warn: 15, width: 30, half: Math.PI/9, hit: 4 },
        prism: { speeds: [13,18,23], life: 54, sides: 3, angle: Math.PI/10, hit: 2.5 },
        ember: { interval: 100, warn: 13, length: 340, width: 90, hit: 4, lasts: 50 },
        tombstone: { interval: 125, range: 900, warn: 20, radius: 110, hit: 3, seconds: 1, count: 3, gap: 6, spacing: 220 },
        gladiator: { interval: 125, near: 500, far: 1000, warn: 8, speed: 40, hit: 5, rearm: 50, chase: 14 },
        shieldPush: { warn: 13, half: Math.PI/4, radius: 170, hit: 3, push: 25 },
        retiarius: { interval: 60, range: 260, warn: 10, length: 300, width: 70, gap: 10, hit: 3, retreat: 350, leapTicks: 8 },
        ballista: { interval: 60, range: 450, warn: 8, count: 5, half: Math.PI/6, speed: 26, length: 700, hit: 4 },
        triple: { every: 3, warn: 8, gap: 8, count: 3, hit: 4 },
        drummer: { interval: 125, range: 300, warn: 22, radius: 380, hit: 2, push: 30 },
        notes: { count: 10, speed: 12, life: 53, hit: 2 },
        chariot: { step: 150, radius: 60, lasts: 100, hit: 2, slow: .2, seconds: 1, limit: 8 },
        archer: { interval: 40, range: 800, half: Math.PI/3, speed: 26, life: 59, hit: 2.5, spread: 8*Math.PI/180 },
        beastmaster: { interval: 75, warn: 14, half: 40*Math.PI/180, range: 380, hit: 4 },
        pack: { warn: 20, count: 3, radius: 300, attempts: 12 },
        rodder: { interval: 60, range: 850, charge: 30, warn: 20, radius: 120, hit: 8, chain: 360, width: 24, gap: 12 },
        windvane: { interval: 113, warn: 11, length: 620, half: 32, lasts: 45, force: .55, bend: .07, blades: 3, speed: 22, hit: 5, radius: 16 },
        capacitor: { loss: .35, wait: 75, warn: 23, radius: 360, hit: 9, lasts: 50, every: 10, residual: 1.5 },
        railgunner: { speed: 16.8, length: 750, minimum: 300, warn: 20, radius: 16, shot: 42, range: 1680, gap: 12, hit: 15 },
        sparkmoth: { count: 4, interval: 100, warn: 18, lasts: 63, orbit: 300, speed: 18.4, limit: 700, width: 30, every: 10, hit: 4, slow: .3 },
        thunderdrum: { interval: 105, warn: 20, radius: 680, lasts: 40, gap: 20, turn: 90, opening: 60, hit: 7, force: .4 },
        jammer: { interval: 100, warn: 15, radius: 500, lasts: 65, width: 40, hit: 1.5, every: 10, speed: .6 },
        iciclespire: { interval: 113, warn: 19, length: 720, width: 110, count: 4, angle: 35, gap: 4, hit: 7, freeze: 25, lasts: 63 },
        seamine: { range: 380, speed: 6, warn: 28, fuse: 75, radius: 220, hit: 9, mobs: 6, reload: 100, count: 6, shard: 2, flight: 16, life: 33 },
        icediver: { speed: 12, near: 36, chase: 100, warn: 18, radius: 135, hit: 12, rest: 45, count: 4, shard: 2, flight: 17, life: 31 },
        iceskiff: { interval: 75, warn: 18, length: 1100, radius: 400, stop: 25, hit: 3, spread: .16, speed: 17, dart: 6, life: 34, lasts: 75, width: 90, slow: .3 },
        hullcracker: { interval: 60, range: 340, warn: 23, half: 40, length: 430, hit: 18, wear: 2, push: .75, speed: 23, life: 55, plate: 4 },
        foghorn: { interval: 130, warn: 23, radius: 550, lasts: 30, hit: 2.5, blind: 2, freeze: 25, grace: 10 },
        torpedoboat: { interval: 75, range: 1150, warn: 12, count: 2, extra: 3, spread: .19, hit: 2, peak: 4.5 },
        torpedo: { speed: 7, top: 22, length: 1700, ramp: 1150 },
        moldpress: { interval: 60, range: 420, warn: 21, length: 260, width: 150, gap: 12, turn: 45, hit: 13.5, lasts: 75, limit: 4 },
        slagladle: { interval: 60, range: 560, warn: 20, length: 540, width: 110, hit: 6, lasts: 75, every: 10, burn: 2, cool: 55 },
        droplet: { count: 1, range: 900, warn: 25, radius: 110, hit: 6 },
        cindermite: { count: 4, interval: 65, range: 240, warn: 13, length: 200, fuse: 38, blast: 110, hit: 6 },
        forgehammer: { interval: 60, range: 420, warn: 23, half: 70, radius: 380, hit: 20, push: 30, recover: 40 },
        moltenwave: { interval: 90, near: 380, far: 900, warn: 22, length: 800, width: 110, hit: 8, trail: 12 },
        conduitvalve: { interval: 60, range: 900, warn: 20, length: 900, width: 44, lasts: 45, every: 10, hit: 2.5, sparkWarn: 9, sparkSpeed: 12, sparkLife: 53, sparkHit: 4 },
        uncast: { interval: 65, near: 450, far: 550, warn: 12, count: 3, gap: 10, radius: 26, speed: 14, life: 60, hit: 7, slag: 3, overheat: 38 },
        heatsink: { interval: 100, radius: 480, pull: .45, warn: 9, count: 4, speed: 12, life: 53, hit: 4, quenchRadius: 420, quench: 20 },
    },
    // Boss moves: ticks, units/tick, radians and multiples of damage[rarity]. Cooldowns start at the warning.
    bossMoves: {
        near: 380, far: 1400, keep: 500, speed: 9, gap: [12,8,4], heavy: [3,4], rest: 45, vulnerable: .25,
        superShare: .7,
        fire: {
            herald: { interval: [45,38,30], count: 3, spread: .1, speed: 25, life: 75, hit: 4, warn: 13 },
            guardian: { interval: [45,38,30], count: [3,3,5], spread: .1, speed: 25, life: 75, hit: 4 },
            summoner: { interval: [45,38,30], count: [3,4,5], gap: 3, speed: 25, life: 75, hit: 3 },
            defender: { interval: [45,38,32], count: [2,3,3], gap: 5, speed: 28, life: 79, hit: 4 },
            fallenOverlord: { interval: [40,34,28], superInterval: [40,36,32,28], count: 3, spread: .1, speed: 23, life: 74, hit: 4 },
            fallenBooster: { interval: [45,38,30], count: 3, spread: .1, speed: 28, life: 73, hit: 4 },
            icebreaker: { interval: [45,38,32], count: [2,2,3], gap: 5, speed: 28, life: 73, hit: 4, warn: 12, twin: 30 },
            forgeheart: { interval: [45,38,32], count: 3, spread: .1, speed: 25, life: 75, hit: 4, warn: 12 },
        },
        stillness: { distance: 160, wait: 75, repeat: 50, warn: 18, radius: 230, hit: 6 },
        seek: { speed: 14, lifetime: 140, health: 2.5, droneHit: 3, cubeHit: 3 },
        muzzle: 45, dashSpeed: 48, dodgeSpeed: 13.2, recallSpeed: 1.6, recallMargin: 20, wyrmSpacing: 2.2,
        quake: { cooldown: 65, warn: 16, reach: 200, hit: 6, push: 25 },
        forgeheart: {
            rest: 60,
            sparks: { cooldown: 70, warn: 16, count: 14, speed: 11, life: 110, hit: 2.5, gap: 10 },
            pour: { cooldown: 110, warn: 26, width: 180, length: 1500, hit: 7, lasts: 100, every: 10, burn: 2 },
            stamp: { cooldown: 105, warn: 24, count: 3, gap: 10, radius: 165, hit: 7, lead: 16 },
            cast: { cooldown: 230, warn: 22, count: 2, limit: 3, rarity: 5, gap: 36 },
            intake: { cooldown: 145, warn: 24, lasts: 75, pull: .65, rings: [15,50], preview: 15, count: 18, speed: 11, life: 110, hit: 2.5, gap: 65, turn: 60, scorch: 240, burn: 2 },
            sweep: { cooldown: 130, warn: 25, arms: 4, width: 46, length: 1500, lasts: 50, turn: 60, hit: 6 },
            overload: { cooldown: 195, pullTicks: 45, pull: .6, warn: 24, radius: 1500, hit: 8, cells: 4, cellDistance: 620, cellRadius: 170, cellOffset: 45 },
        },
        herald: {
            rest: 60,
            relays: { count: 3, radius: 610, cooldown: .75, attempts: 12 },
            signal: { cooldown: 65, warn: 18, angles: [-45,-40,-5,0,5,40,45], speed: 19, hit: 3 },
            curtain: { cooldown: 105, warn: 24, radius: 135, spacing: 300, depth: 115, count: 6, gap: 6, hit: 6 },
            link: { cooldown: 125, warn: 24, spacing: 650, width: 48, lasts: 50, turn: 90, hit: 6, silence: 20 },
            sweep: { cooldown: 145, warn: 28, width: 46, length: 1800, lasts: 35, turn: 110, hit: 7 },
            rush: { cooldown: 110, warn: 22, speed: 34, length: 1050, spacing: 150, radius: 85, lasts: 50, residual: 2 },
            order: { cooldown: 195, warn: 24, rounds: 3, last: 4, interval: 16, length: 1800, width: 180, spacing: 420, hit: 8 },
        },
        icebreaker: {
            broadside: { cooldown: 70, warn: 18, hit: 2.5, peak: 4, length: 2400, spread: .13, offset: 90 },
            ram: { cooldown: 105, warn: 24, length: 1232, speed: 35.2, pairs: 3, shard: 2.5, flight: 16, life: 48 },
            wake: { cooldown: 110, warn: 30, count: 3, gap: 10, speed: 9, radius: 200, hit: 6 },
            ridges: { cooldown: 145, warn: 24, length: 1232, offset: 260, lasts: 200, flight: 26, radius: 160, splash: 6, blocks: [.1,.2,.8,.9], bombs: [.3,.7] },
            twin: { cooldown: 85, warn: 24, targets: 2, offset: 120, radius: 150, hit: 6, freeze: 25 },
            full: { cooldown: 195, warn: 22, length: 1232, count: 2, shells: 6, spread: .16, rest: 60 },
            ice: { limit: 24, warn: 20, speed: 14, life: 44, hit: 2.5, blocks: [.08,.12,.16,.46,.5,.54,.84,.88] },
        },
        guardian: {
            drones: { cooldown: 65, targets: 2, count: 3, spread: .35 },
            barrage: { cooldown: 113, warn: 22, count: 13, gap: 3, spacing: 150, speed: 20, life: 110, hit: 4 },
            returnDash: { cooldown: 97, count: 2, warn: 22, pause: 6, again: 16, length: 1150 },
            surround: { cooldown: 146, warn: 28, count: 10, radius: 480, gap: 1.2217304763960306, speed: 18, hit: 4 },
            burst: { cooldown: 78, count: 16, speed: 16, hit: 2.5 },
            chain: { cooldown: 195, warn: 16, count: 3, last: 4, length: 1150, shells: 14, speed: 16, shellHit: 2.5 },
        },
        summoner: {
            cubes: { cooldown: 97, count: 8 },
            rain: { cooldown: 130, warn: 26, again: 20, cells: 5, size: 260, hit: 6 },
            pincer: { cooldown: 146, warn: 26, count: 9, gap: 2, spacing: 150, offset: 750, speed: 13, length: 1400, hit: 5 },
            cross: { cooldown: 113, count: 4, lasts: 60, interval: 4, turn: .02, speed: 18, hit: 2.5 },
            blink: { cooldown: 162, fade: 12, warn: 26, beyond: 700, radius: 340, hit: 7 },
            wyrm: { cooldown: 240, warn: 25, count: 2, limit: 4, attempts: 24 },
            rotation: { cooldown: 300, warn: 30, lasts: 100, interval: 3, turn: .12, arms: 2, length: 900, width: 60, speed: 24, life: 60, hit: 2.5 },
        },
        defender: {
            rest: 60,
            sweep: { cooldown: 113, warn: 25, lasts: 30, interval: [3,2,1,1], traps: 6, throw: 38, hit: 2.5 },
            reverse: { cooldown: 162, warn: 26, lasts: 40, interval: 3, hit: 2.5 },
            traps: { cooldown: 113, warn: 22, count: 8, min: 150, max: 450, radius: 100, hit: 4, lasts: 200, limit: 24 },
            cannon: { cooldown: 70, follow: 18, warn: 14, targets: 2, interval: 14, radius: 40, speed: 40, hit: 9, blast: 160, splash: 5 },
            rings: { count: 22, interval: 10, speed: 14, hit: 2.5 },
        },
        fallenOverlord: {
            tide: { cooldown: 162, count: [6,12,18,24] },
            spiral: { cooldown: 113, count: 20, interval: 2, turn: .5, speed: 18, life: 90, hit: 3 },
            skewer: { cooldown: 130, count: 8, spacing: 130, interval: 8, warn: 14, speed: 32, length: 1100, hit: 5 },
            escort: { cooldown: 195, count: 8, radius: 320, lasts: 150, spin: .035, interval: 7, speed: 18, hit: 2 },
            copies: { cooldown: 325, count: 2, drones: 6, hp: .01, share: .5, lasts: 200, fade: .5, spacing: 650, attempts: 16 },
        },
        fallenBooster: {
            zigzag: { cooldown: 65, warn: 25, length: 1152, interval: 50, turn: .65 },
            zDash: { cooldown: 195, warn: 28, count: 4, length: 900, turn: 1.7453292519943295 },
            jets: { cooldown: 113, warn: 15, lasts: 40, interval: 5, count: 5, half: .6108652381980153, speed: 18, hit: 2.5, retreat: 8 },
            fire: { spacing: 95, radius: 75, lasts: 75, interval: 10, hit: 2 },
            wave: { radius: 650, lasts: 30, hit: 6, stop: 40 },
        },
        champion: {
            quake: { cooldown: 80, hit: 5 },
            spear: { cooldown: 160, warn: 18, speed: 55, length: 1500, hit: 6, pause: 10, land: 20, radius: 260, impact: 4 },
            leap: { cooldown: 140, warn: 26, radius: 300, hit: 6, push: 25, count: 4, length: 500, width: 80, crack: 12, split: 4 },
            reflect: { cooldown: 240, lasts: 75, half: 1.3089969389957472 },
            carts: { cooldown: 400, warn: 32, width: 200, speed: 36, hit: 6 },
        },
    },
    enabled: ["fields","wastes","ruins","citadel","colosseum","stormheights","frozensea","firstforge","anthill","pyramid"],
    // Maps reachable only through a portal inside their parent map.
    inside: { anthill: "fields", pyramid: "wastes" },
    // These entrances accept travel from the start, but appear as home starts only after the first visit.
    visitFirst: ["stormheights", "frozensea", "firstforge"] as readonly string[],
    solo: ["colosseum"] as readonly string[],
    colosseum: {
        score: [0, 0, 1, 3, 12, 60, 900, 5000], elite: 3, boss: 10,
        tiers: [
            { from: 150, count: 2, rarities: { 3: .7, 4: .3 } },
            { from: 600, count: 3, rarities: { 3: .2, 4: .8 } },
            { from: 3000, count: 4, rarities: { 4: .92, 5: .08 } },
            { from: 15000, count: 5, rarities: { 4: .48, 5: .52 } },
            { from: 75000, count: 6, rarities: { 5: .98, 6: .02 } },
        ],
    },
    // Harm by rarity
    gladiator: { range: 1100, speed: 9, turn: .05, near: 330, length: 420, width: 60, warn: 13, open: 35, rest: 25,
        harm: [4,4,4,4,4,4,3.7,1.85], retract: 5 },
    retiarius: { range: 1100, keep: [450,750], speed: 8, radius: 170, lead: 10, ahead: 200, warn: 20, lasts: 40, spread: 4,
        slow: .5, length: 700, aim: 13, dash: 36, harm: [3,3,3,3,3,3,3,1.85], empty: 50, cooldown: 125 },
    ballista: { range: 1700, turn: .06, follow: 18, aim: 13, speed: 60, length: 1900, harm: [4,4,4,4,4,4,3.7,1.85], reload: 80, ready: 20 },
    drummer: { range: 1700, ally: 900, behind: 250, flee: 480, speed: 9, interval: 125, beat: 10, ring: 12, radius: 650,
        lasts: 100, movement: 1.25, wait: .75, taken: .8 },
    chariot: { speed: 12, fast: 16, range: 900, half: 50*Math.PI/180, turn: .06, reach: 200, harm: [3,3,3,3,3,3,3,1.85],
        push: 30, every: 25, loss: .2, window: 75, down: 63, taken: 1.25, safe: 125 },
    beastmaster: { most: 3, keep: 600, speed: 7, interval: 150, range: 1100, call: 10, replace: 100 },
    beast: { circle: [150,260], speed: 9, range: 350, short: 200, length: 420, leap: 30, harm: [3,3,3,3,3,3,3,2.45],
        rage: 125, faster: 1.4, interval: 25 },
    champion: { superThresholds: [60,45,30], speed: 7, turn: .035, count: 3, length: 520, width: 80, warn: 15, gap: 10, rest: 50,
        harm: [4,4,4,4,4,4,2.95,1.475], nets: 3, extra: 4, radius: 200, offset: 260, dash: 40, distance: 800,
        squeeze: 8, blades: 4, spin: .08, inner: 150, outer: 420, interval: 75, sweep: 50,
        bladeHarm: [2,2,2,2,2,2,2,1.475], every: 20, summons: 2, recall: 500 },
    citadel: { superThresholds: [75,50,25],
        variants: ["ac","spike","megaTrapper"], wave: 5, recall: 68 },
    ruins: { range: 1300, turn: .035, halfArc: Math.PI/3, salvo: 60, missileSpeed: 12, missileLife: 64, mineSpeed: 38, speed: 21, life: 85,
        shellSpeed: 26, shellLife: 69,
        weapons: ["trapper","factory","rocket","machinegun","hunter","destroyer","mortar","frost"], reload: 24, recall: 55, drones: 4, carrierCycle: 155, strafe: 5 },
    defender: { reduction: .8, halfArc: Math.PI/3 },
    // Speed per tick of what a breaking Marble throws back, before its knockback factor; friction makes ten times that way
    marble: { radius: 350, push: 30 },
    // Speeds per tick and times in ticks from here on. `turn` is in radians per tick.
    // `range`: how far from its place it drives, which is wider than its meadow in most directions
    harvester: { speed: 8, pause: 35, turn: .12, range: 2500 },
    // `pull` is a share of what the tank itself can drive with
    snarevine: { range: 560, length: 750, warn: 15, hold: 50, rest: 75, pull: .65 },
    // `shore`: how far off the shore it cruises; `guns`: where they stand along the hull, in radii
    gunboat: { range: 900, speed: 5, turn: .035, warn: 20, reload: 75, life: 44, shore: 150, guns: [-.55, 0, .55] },
    // Shots add `push` up to `speed`. From `fast` on it hurts, mobs `mobs` times as much as tanks
    boulder: { push: 4.5, speed: 16, friction: .985, fast: 5, bounce: .8, mobs: 3 },
    // One for the whole zone at a time. `pace`: its speed as a share of that of the tank behind it, but at least `speed`;
    // `wear`: what it does to shots, as its touch does no damage
    courier: { interval: [4500, 7500], distance: [1400, 2300], sight: 1000, speed: 11.6, pace: .88, lose: 2000, leave: 300, wear: 4 },
    // The storm bends shots towards its own way round, up to `turn` radians a tick, and moves tanks with shares of their own
    // drive: `push` around its centre and `pull` towards it
    sandstorm: { radius: 330, turn: .1, push: .55, pull: .2, course: [60, 160] },
    // `pull`: a share of a tank's own drive. The jaws open for `open` ticks while somebody is in the funnel and shut for
    // `closed`; whoever comes within `bite` gets `warn` ticks, then `harm` times its damage. After a bite they rest
    antlion: { radius: 420, pull: .6, bite: 130, warn: 20, harm: 4, open: 75, closed: 35, rest: 60 },
    // `speed`: fresh and fully grown; `way`: how far it rolls until then, with `size` and `hp` times what it had. From `large`
    // of the way on it bursts at a wall. The pieces neither grow nor split, and melt after `life`
    snowball: { range: 1100, speed: [10, 5], turn: .05, way: 2600, size: 2, hp: 2.5, large: .5, pieces: 3,
        piece: { size: .55, hp: .3, speed: 9, turn: .09 }, life: 750 },
    // `keep`: how near and how far it wants a tank. A row of `count` blocks, each `block` wide, stands for `melt` ticks and
    // leaves `gap` free on all sides, more than the widest tank
    icewright: { range: 1100, keep: [550, 800], speed: 6, warn: 15, melt: 150, rest: 260, count: 4, block: 112, gap: 215,
        reload: 65, life: 40 },
    // It leaves mud every `step` units, for `lasts` ticks. By generation: `sizes`, `hp`; the last leaves no mud
    mudling: { range: 900, speed: 3, radius: 85, step: 95, lasts: 125, slow: .35, slowSec: 3, pieces: 2,
        sizes: [1, .72, .52], hp: [1, .45, .2], life: 750 },
    // `poison` is the damage per second to a tank, before rarity; mobs get `mobs` times as much. A Sporecap in the cloud
    // bursts after `fuse` ticks
    sporecap: { radius: 260, lasts: 125, poison: 5, mobs: 7, fuse: 12 },
    // Lies there as a drop until a tank comes within `near` of it. `warn` ticks later it bites everybody within `bite`, for
    // `harm` times its damage, and holds them. Then it hops after tanks, `hop` ticks in the air and on the ground. After
    // `calm` ticks without a tank within `range` it goes home and lies down again. It keeps `clearance` from checkpoints
    // and `drops` from real drops
    mimic: { near: 150, warn: 8, bite: 190, harm: 3, holdSec: 1, range: 1200, hop: [10, 10], speed: 16, calm: 150, clearance: 900, drops: 400 },
    // Always two, `apart` from each other. Of every `cycle` ticks the arc between them rests `rest`, the last `warn` of which
    // it shows where it will be. It hits every `every` ticks for `harm` times the damage of a Pylon and stops active skills
    pylon: { apart: [500, 900], cycle: 100, rest: 25, warn: 15, width: 24, every: 10, harm: 3, silenceSec: 1.5 },
    // `fuse` ticks after it was destroyed it hurts tanks for `harm` times its damage and mobs `mobs` times as much
    barrel: { radius: 270, fuse: 20, harm: 4, mobs: 3 },
    // It turns the shots of players within `radius` towards itself, up to `turn` radians a tick
    magnet: { radius: 520, turn: .09, range: 1300, speed: 2.4 },
    // Heals a share `heal` of the health of a mob within `reach` every second, from `behind` it as seen by the nearest tank.
    // It runs from tanks within `flee`. `speed`: on its way and running
    repairer: { reach: 700, heal: .04, range: 1700, behind: 150, flee: 480, speed: [5, 8.5] },
    // Below the ground it follows a tank for `chase` ticks, at least and at most, until it is within `near` of it. There it
    // stops for `stop` ticks and bursts out: everybody within `radius` takes `harm` times its damage. Then it lies still
    burrower: { range: 1000, dive: 12, speed: 12.5, chase: [40, 130], near: 60, stop: 15, radius: 140, harm: 4, lie: 38 },
    // Leaps from within `leap`, after `warn` ticks, for up to `fly` ticks. At most `most` cling to one tank. Each bites every
    // `bite` ticks and slows it. A change of the tank's velocity by `turn` of its top speed within 10 ticks throws it off,
    // and then it lies for `dizzy` ticks
    sucker: { range: 1000, crawl: 7, leap: 420, warn: 12, speed: 24, fly: 20, rest: 40, most: 3, bite: 25, harm: 1.5, slow: .15, turn: .85, dizzy: 45 },
    // Throws at a tank between `range[0]` and `range[1]` away, whatever is in between. The stone comes down `flight` ticks later
    // where the tank was, for `harm` times the damage of the Catapult, `falloff` less at the edge. It backs away from whoever
    // is within `back`
    catapult: { range: [400, 1500], flight: 38, radius: 190, falloff: 1/3, harm: 3, reload: 110, back: 700, speed: 2 },
    // Glass covers `half` radians on each side, with a share `glass` of maximum health. No shot takes more than a share `bite`
    // of it, so that strong ones come back too. It turns towards the last attacker for `forget` ticks. Shards leave at least
    // `gap` ticks apart, except for a Laser's fan, up to `most` in flight
    mirror: { half: Math.PI / 3, glass: .25, bite: 1/8, cracked: .5, brokenTicks: 150, turn: .012, forget: 250, gap: 1, most: 8, speed: 14, life: 75, fan: .25 },
    // A shadow until a tank is `near`, it attacks or it takes damage. At most `most` warn or dash at one tank;
    // `cooldown` runs from the start of the warning. A dash hits each tank once for `harm` times its damage
    wraith: { sight: 600, near: 350, shade: .28, shownTicks: 100, warn: 25, dash: 20, speed: 36, rest: 50, cooldown: 150, harm: 5 },
    // A shot that passes becomes three, `angle` radians apart, each with a `share` of its damage. The cluster takes a share `wear`
    // of that damage itself. Of what it broke up at most `most` shots are in the air at a time; more pass through whole
    cluster: { angle: .2, share: .4, wear: .3, most: 36 },
    // Shows for `warn` ticks where its beam begins, then turns it over twice `half` radians in `sweep` ticks. It hits each tank
    // once for `harm` times its damage. From a Crystal Cluster it goes on for up to `bend` units. Then it rests
    prism: { range: 1200, reach: 1300, warn: 25, sweep: 26, rest: 80, half: .42, width: 26, harm: 3, bend: 1000, near: 550, speed: 2.2 },
    // Runs on a `ring` around a tank and leaves a fire of `radius` every `step` units, which burns from `kindle` to `lasts` ticks.
    // Fires hurt a tank every `every` ticks, however many it stands in. No Ember lays any within `gap` radians of one side of
    // the ring, the same for all of them, and none has more than `most`
    ember: { range: 1000, ring: 340, speed: 15, radius: 75, step: 95, kindle: 8, lasts: 100, every: 10, gap: .62, most: 16 },
    // What dies within `radius` rises `due` ticks later with a share `health` of its health, once, unless the stone is gone
    tombstone: { radius: 700, due: 38, health: .5 },
    // How hard mobs without damage are on the shots that hit them, before rarity
    wear: 2,
    // Default body absorption, restitution, relative opening speed, per-tick knockback retention, warning margin and damage share for passable bodies.
    contact: { give: .3, restitution: .25, kick: 14, decay: .63, gap: 2, hazardShare: .25 },
    // Round radius multiplier for contact mass, restitution and extra push.
    roundContact: { mass: 4, restitution: 1, kick: 14 },
    // Whatever moves a tank from outside never adds up to more than this share of its own drive
    maxPush: .75,
    ice: { radius: 450, duration: 50, slow: .4, cooldown: 100 },
    venom: { interval: 50, count: 5, speed: 20, life: 56, poison: 3 },
    wyrm: { min: 6, max: 12, speed: 6 },
    summoner: { shieldCount: 8, radius: 325 },
    charge: { warn: 25, ticks: 20, speed: 36, cooldown: 100, spacing: 15 },
    spawn: {
        block: 6, maxDensity: 12, base: 9.5, perPlayer: 1, cap: 6, cost: { normal: 1, swarm: 2, elite: 4 },
        enter: [2600, 1500], exit: [3300, 2200], retire: 300, safe: 1400, clearance: 600,
        chase: 2500, turnBack: 2000, home: 600, homeSpeed: 6, homeTicks: 1000, wallClearTicks: 25,
        refill: [7,25], respawn: [50,150], scatter: [250,400], attempts: 32,
        // Shared quota pools built from blocks: size limits, max difficulty gap for folding small ones,
        // minimum cells for a standalone Ultra pool, idle ticks before full reset, and per-tick spawn cap.
        region: { maxBlocks: 16, minBlocks: 4, maxDiff: 1, pureMinCells: 150, reset: 1500, perTick: 4 },
        // An Ultra dead end holds one group per `cells` ground cells, refills faster and nearer to players,
        // and splits on the block grid above `whole` cells, folding fragments under `scrap` into neighbours.
        pure: { cells: 6, whole: 72, scrap: 12, refill: [3, 8], respawn: [5, 15], safe: 800 },
        walk: [25,100], pause: [13,75], spin: [.005,.03], offsets: [20,70,8,2], ultraChance: .03,
        // On a map with spawn areas: ground cells from which a block gets its whole budget, and steps over open ground
        // to where the common mobs are looked up, which mixes two biomes where they meet
        fullBlock: 18, mixing: 4,
    },
    // How often each mob appears is up to the maps
    zones: [
        { id: "fields", map: FIELDS_MAP, levels: [1, 15], rarities: [0, 6], bosses: ["guardian"], mobs: [
            mob("square", ["gunner", "cannon"]), mob("triangle", ["thruster", "sniper"]),
            mob("pentagon", ["destroyer", "spikes"]), mob("crasher", ["machinegun", "trapper", "scattergun"]),
            mob("hive", ["dronebay", "autoturret", "nanobots"]), mob("thicket", ["trapper", "spikes"]), mob("marble", ["gunner", "thruster", "ricochet", "magnet"]),
            mob("harvester", ["destroyer", "machinegun", "scattergun"], true), mob("snarevine", ["trapper", "thruster", "harpoon"]),
            mob("gunboat", ["cannon", "autoturret", "mortar"]), mob("boulder", ["ricochet", "spikes", "destroyer"]),
        ] },
        { id: "wastes", map: WASTES_MAP, levels: [10, 30], rarities: [0, 6], bosses: ["summoner"], mobs: [
            mob("crasherPack", ["machinegun", "streamliner"]), mob("charger", ["hunter", "thruster"]),
            mob("sandstorm", ["boomerang", "thruster", "arccoil", "magnet"]), mob("antlion", ["harpoon", "spikes"]),
            mob("sandWyrm", ["streamliner", "destroyer", "boomerang"], true),
            mob("frostCrystal", ["frost", "sniper", "snowcannon"]), mob("snowball", ["snowcannon", "cannon"]),
            mob("icewright", ["frost", "trapper", "shieldplate"]), mob("venomStar", ["venom", "gunner"]),
            mob("mudling", ["scattergun", "machinegun", "nanobots"]), mob("sporecap", ["venom", "mortar"]),
        ] },
        { id: "ruins", map: RUINS_MAP, levels: [25, 45], rarities: [0, 6], bosses: ["defender"], mobs: [
            mob("sentry", ["autoturret", "sniper"]), mob("shieldBearer", ["shieldplate", "destroyer", "rocket"]),
            mob("rogueTank", ["factory", "trapper", "autodrone"], true),
            mob("mimic", ["trapper", "harpoon"]), mob("pylon", ["arccoil", "autoturret"]),
            mob("rocketNest", ["rocket", "machinegun"]), mob("carrier", ["autodrone", "dronebay"], true),
            mob("barrel", ["mortar", "destroyer", "flamethrower"]), mob("magnet", ["gravityshell", "magnet", "factory"], false, 2),
            mob("repairer", ["repairbeam", "nanobots", "dronebay"], false, 2),
            mob("burrower", ["spikes", "streamliner"]), mob("sucker", ["venom", "machinegun"]),
        ] },
        { id: "citadel", map: CITADEL_MAP, levels: [40, 45], rarities: [0, 6], bosses: ["fallenOverlord", "fallenBooster"], mobs: [
            mob("fallenTank", ["streamliner", "spikes", "trapper"], true),
            mob("alphaPentagon", ["destroyer", "spikes", "cannon"], true),
            mob("mirror", ["sniper", "hunter", "laser"]), mob("wraith", ["venom", "frost"]),
            mob("catapult", ["mortar", "cannon", "magnet"]), mob("cluster", ["scattergun", "ricochet"]), mob("prism", ["laser", "sniper"]),
            mob("ember", ["flamethrower", "thruster"]), mob("tombstone", ["repairbeam", "gravityshell", "nanobots"]),
        ] },
        { id: "colosseum", map: COLOSSEUM_MAP, levels: [30, 45], rarities: [0, 6], bosses: ["champion"], mobs: [
            mob("gladiator", ["shieldplate", "destroyer", "hunter"], false, 1, ["lance", "crest"]),
            mob("retiarius", ["harpoon", "trapper", "frost"], false, 1, ["netgun"]),
            mob("ballista", ["sniper", "cannon", "laser"], false, 1, ["arbalest"]),
            mob("drummer", ["repairbeam", "arccoil", "mortar"], false, 1, ["wardrum"]),
            mob("chariot", ["thruster", "machinegun", "streamliner"], true, 1, ["orbitblades"]),
            mob("beastmaster", ["dronebay", "factory", "autodrone"], true, 1, ["beastcage", "fang"]),
        ] },
        { id: "stormheights", map: STORMHEIGHTS_MAP, levels: [25, 45], rarities: [0, 6], bosses: ["herald"], mobs: [
            mob("rodder", ["lightningrod", "arccoil", "sniper"]), mob("windvane", ["windtunnel", "thruster", "boomerang"]),
            mob("capacitor", ["capacitorgun", "arccoil", "shieldplate"]), mob("railgunner", ["railgun", "sniper", "hunter"], true),
            mob("sparkmoth", ["wiregun", "machinegun", "dronebay"]), mob("thunderdrum", ["sonichorn", "mortar", "destroyer"]),
            mob("jammer", ["interceptor", "arccoil", "autoturret"]),
        ] },
        { id: "frozensea", map: FROZENSEA_MAP, levels: [25, 45], rarities: [0, 6], bosses: ["icebreaker"], mobs: [
            mob("iciclespire", ["frostanchor", "frost", "trapper"]), mob("seamine", ["minelayer", "mortar", "destroyer"]),
            mob("icediver", ["burrower", "snowcannon", "frost"]), mob("iceskiff", ["skimmer", "thruster", "streamliner"]),
            mob("hullcracker", ["sunder", "destroyer", "shieldplate"], true), mob("foghorn", ["fogcannon", "frost", "sniper"]),
            mob("torpedoboat", ["torpedotube", "rocket", "cannon"]),
        ] },
        { id: "firstforge", map: FIRSTFORGE_MAP, levels: [45, 45], rarities: [5, 6], bosses: ["forgeheart"], mobs: [
            mob("moldpress", ["slabcaster", "destroyer", "trapper"]), mob("slagladle", ["slagpourer", "flamethrower", "mortar"]),
            mob("cindermite", ["cindershot", "scattergun", "machinegun"]), mob("forgehammer", ["cruciblecannon", "destroyer", "spikes"], true),
            mob("conduitvalve", ["splitcore", "laser", "flamethrower"]), mob("uncast", ["overheater", "cannon", "streamliner"]),
            mob("heatsink", ["recaster", "gravityshell", "nanobots"]),
        ] },
        { id: "anthill", map: ANTHILL_MAP, levels: [1, 45], rarities: [0, 6], bosses: ["antqueen"], mobs: [
            mob("workerant", ["pheromone", "nanobots", "gunner"]), mob("soldierant", ["spikes", "machinegun", "thruster"]),
            mob("antegg", ["broodcannon", "dronebay", "repairbeam"]), mob("acidant", ["acidsprayer", "venom", "flamethrower"]),
            mob("leafcutter", ["leafblade", "scattergun", "shieldplate"], true), mob("nesthole", ["factory", "broodcannon", "dronebay"]),
        ] },
        { id: "pyramid", map: PYRAMID_MAP, levels: [1, 45], rarities: [0, 6], bosses: ["pharaoh"], mobs: [
            mob("scarab", ["scarabgun", "machinegun", "ricochet"]), mob("mummy", ["bandage", "harpoon", "shieldplate"]),
            mob("sarcophagus", ["mortar", "bandage", "trapper"]), mob("obelisk", ["sundial", "laser", "sniper"]),
            mob("jackal", ["boomerang", "thruster", "scarabgun"], true), mob("sandglass", ["hourglass", "gravityshell", "arccoil"]),
        ] },
    ],
    xp: [2, 5, 13, 45, 200, 1000, 16000, 450000],
    // Body health scale by rarity; Ultra (x3) and Super (x2) are scaled up outside Deep Spiral (reverted via highRarityHp).
    highRarityHp: { 6: 3, 7: 2 },
    hp: [1, 1.32, 3, 9.6, 45, 330, 16200, 480000].map(n => n * 2.8),
    shotHp: [1, 2.5, 6.2, 16, 39, 98, 244, 610].map(n => n * 2.8),
    // Flying rounds double the base floor (4.345 * 5^r); mines and summons keep 2.1725 * 5^r.
    roundHp: [4.345, 21.725, 108.625, 543.125, 2715.625, 13578.125, 67890.625, 339453.125],
    unitRoundHp: [2.1725, 10.8625, 54.3125, 271.5625, 1357.8125, 6789.0625, 33945.3125, 169726.5625],
    roundBulk: 5,
    roundHarm: .6,
    // Full-health interception per plate at Common, before rarity and passive tempering.
    plateDamage: { shieldplate: 540, shell: 420, condor: 180 },
    // Default look name for untagged `shell` rounds, by firing species.
    shellLooks: {
        square: "tile",
        triangle: "dart",
        hive: "stinger",
        gunboat: "naval",
        sandWyrm: "sand",
        icewright: "snow",
        sentry: "tracer",
        carrier: "pellet",
        fallenTank: "slug",
        alphaPentagon: "facet",
        minion: "pellet",
        guardian: "kiteshield",
        summoner: "glyph",
        defender: "rivet",
        fallenBooster: "flare",
        fallenOverlord: "seal",
        champion: "splinter",
        icebreaker: "breaker",
        forgeheart: "ingot",
    },
    damage: [1, 3, 9, 27, 81, 243, 729, 2187],
    size: [1, 1.15, 1.35, 1.65, 2.3, 3.3, 4.8, 7],
    bossSize: [1, 1.1, 1.2, 1.35, 1.6, 1.95, 2.4, 3],
    shotSize: [1, 1.1, 1.2, 1.3, 1.45, 1.65, 1.9, 2.3],
    wallRadiusCap: 100,
    defensePoints: [0, 1, 2, 3, 4, 5, 6, 7].map(q => 100 * (q / 7) ** 2),
    /** Of the trait `hard`; `extraHard` comes next, and every other mob goes by its material. */
    hardness: [0.2, 0.5, 1.5, 5, 15, 50, 150, 360],
    extraHardness: [0.35, 0.8, 2.5, 8, 25, 80, 250, 600],
    materialHardness: {
        none: [0, 0, 0, 0, 0, 0, 0, 0],
        soft: [0.01, 0.03, 0.1, 0.3, 1, 3, 10, 25],
        standard: [0.03, 0.1, 0.25, 0.8, 2.5, 8, 25, 60],
        stone: [0.07, 0.2, 0.5, 1.7, 5, 17, 50, 120],
        alloy: [0.13, 0.35, 1, 3.3, 10, 33, 100, 240],
    },
    normal: { rolls: 1, xpMultiplier: 1, damageShare: 0.1 },
    elite: { rolls: 2, xpMultiplier: 3, damageShare: 0.1 },
    boss: { rolls: 1, xpMultiplier: 20, damageShare: 0.02, draw: 6, guaranteed: 2 },
    drop: {
        main: .25, side: .1, courierDraw: 3,
        exponents: [5, 20, 200, 3000, 6e4, 3e6, 4.5e8, 1.2e11],
        // Store 1 - T directly: subtracting from 1 here loses precision at high rarities.
        tails: [1, .1410440183523076, .0036110612886768, .0001752373620861, .0000034461657565, 1.03418301e-8, 3.43583e-11],
    },
    // Per player: most drops on the ground, radius of the circle on which those of one mob lie, ticks between saves of
    // what was picked up, and how far from a mob a tank that hit it still gets its share.
    loot: { groundLimit: 60, spread: 75, collectTicks: 5, near: 4000 },
} as const;

/** Includes summoned units which collide as projectiles. Wards and Wyrm segments are ordinary bodies. */
const shots = new Set<Species>(["shell", "bolt", "missile", "mine", "stone", "venomShot", "drone", "cube", "minion", "torpedo"]);
const flyingRounds = new Set<Species>(["shell", "bolt", "stone", "venomShot", "torpedo", "missile"]);
const fixedSize = new Set<Species>(["bolt", "blade", "egg", "rod", "icePillar"]);
const compactUnits = new Set<Species>(["ward", "relay", "vent"]);
/** Naturally huge or multi-segment elites use Boss-tier size scaling so they don't fill the screen. */
const bossScaled = new Set<Species>(["alphaPentagon", "sandWyrm"]);

export function mobSizeScale(kind: Species, rarity: number): number {
    if (fixedSize.has(kind)) return 1;
    if (shots.has(kind) || compactUnits.has(kind)) return EXPEDITION.shotSize[rarity];
    if (kind in EXPEDITION.bosses || bossScaled.has(kind)) return EXPEDITION.bossSize[rarity];
    return EXPEDITION.size[rarity];
}

export function mobRadius(kind: Species, rarity: number): number {
    return EXPEDITION.species[kind].radius * mobSizeScale(kind, rarity);
}

/** Cap mob wall-collision radius (florr-style) so giant high-rarity mobs traverse corridors cleanly. */
export function mobWallRadius(radius: number): number {
    return Math.min(radius, EXPEDITION.wallRadiusCap);
}

/** Extra body radius protruding beyond Common (rarity 0); clamped >= 0 for shrunk split pieces. */
export function mobSizeDelta(kind: Species, curSize: number): number {
    return Math.max(0, curSize - EXPEDITION.species[kind].radius);
}

/** Edge-protrusion compensation: keeps attack/aura/trigger reach outside the hull constant across rarities. */
export function mobReach(kind: Species, curSize: number, baseRange: number): number {
    return baseRange + mobSizeDelta(kind, curSize);
}

function farProgress(rarity: number): number {
    const { from, span, power } = EXPEDITION.aggression.far;
    const t = Math.max(0, (rarity - from) / span);
    return t > 0 ? t ** power : 0;
}

/** High-rarity sight and ranged attack distance curve: 2500 at Ultra, 3000 at Super, never below `base`. */
export function mobFarRange(base: number, rarity: number): number {
    const { from, span, ultra, cap } = EXPEDITION.aggression.far;
    if (rarity > from + span) return Math.max(base, cap);
    return base < ultra ? base + (ultra - base) * farProgress(rarity) : base;
}

/** Stand-off distance curve for ranged kiting mobs: advances up to 1200 at Ultra/Super, never below `base`. */
export function mobStopRange(base: number, rarity: number): number {
    const { stop } = EXPEDITION.aggression.far;
    const f = farProgress(rarity);
    return f > 0 ? Math.max(base, Math.min(stop, base + (stop - base) * Math.min(1, f))) : base;
}

/** Projectile speed multiplier for extended-range attacks: up to 1.35 at Ultra, 1.4 at Super. */
export function mobShotSpeedScale(rarity: number): number {
    const { shotSpeed, shotSpeedCap } = EXPEDITION.aggression.far;
    const f = farProgress(rarity);
    return f > 0 ? Math.min(shotSpeedCap, 1 + (shotSpeed - 1) * f) : 1;
}

/** Charge and leap distance multiplier: smoothly approaches 1.5 at Ultra/Super. */
export function mobChargeScale(rarity: number): number {
    const { charge } = EXPEDITION.aggression.far;
    const f = farProgress(rarity);
    return f > 0 ? 1 + (charge - 1) * Math.min(1, f) : 1;
}

export type MobAuraKind = "sandstorm" | "antlion" | "magnet" | "magnetStorm" | "heatsink";

/** Edge-compensated aura radius shared by server physics, client prediction, and client rendering. */
export function mobAuraRadius(kind: MobAuraKind, curSize: number): number {
    switch (kind) {
        case "sandstorm": return mobReach("sandstorm", curSize, EXPEDITION.sandstorm.radius);
        case "antlion": return mobReach("antlion", curSize, EXPEDITION.antlion.radius);
        case "magnet": return mobReach("magnet", curSize, EXPEDITION.magnet.radius);
        case "magnetStorm": return mobReach("magnet", curSize, EXPEDITION.mobMoves.magnet.reach);
        case "heatsink": return mobReach("heatsink", curSize, EXPEDITION.mobMoves.heatsink.radius);
    }
}

/** Default look name for a `shell` fired by `kind`, or `"plain"` when unmapped. */
export function shellLook(kind: Species): string {
    return (EXPEDITION.shellLooks as Partial<Record<Species, string>>)[kind] ?? "plain";
}

/** Minimum health floor for a projectile, mine, or summoned unit at `rarity`. */
export function roundFloor(kind: Species, rarity: number): number {
    return (flyingRounds.has(kind) ? EXPEDITION.roundHp : EXPEDITION.unitRoundHp)[rarity];
}

/** Whether `kind` is a mob projectile, mine, or summoned unit using shot health and harm rules. */
export function isRoundSpecies(kind: Species): boolean {
    return shots.has(kind);
}

/** How many times the health its shape gives it a mob's shot, mine or drone really has. */
export function roundThickness(kind: Species, rarity: number): number {
    if (!shots.has(kind)) return 1;
    return EXPEDITION.roundBulk * Math.max(1, roundFloor(kind, rarity) / (EXPEDITION.species[kind].hp * EXPEDITION.shotHp[rarity]));
}

export function mobHealth(kind: Species, rarity: number): number {
    return EXPEDITION.species[kind].hp * (shots.has(kind) ? EXPEDITION.shotHp : EXPEDITION.hp)[rarity] * roundThickness(kind, rarity);
}

function rarityIndex(rarity: number): number {
    if (!Number.isFinite(rarity)) return 0;
    const idx = Math.floor(rarity);
    return idx <= 0 ? 0 : idx >= EXPEDITION.hardness.length ? EXPEDITION.hardness.length - 1 : idx;
}

/** Fixed base defense points by mob rarity (q = 0..7): 100 * (q / 7)^2, unrounded. */
export function mobDefensePoints(rarity: number): number {
    return EXPEDITION.defensePoints[rarityIndex(rarity)];
}

/** Flat damage reduction (hardness) by mob species and rarity; 0 for projectile/drone species. */
export function mobHardness(kind: Species, rarity: number, traits: readonly Trait[] = EXPEDITION.species[kind].traits): number {
    if (shots.has(kind)) return 0;
    const row = traits.includes("extraHard")
        ? EXPEDITION.extraHardness
        : traits.includes("hard")
            ? EXPEDITION.hardness
            : EXPEDITION.materialHardness[EXPEDITION.species[kind].material];
    return row[rarityIndex(rarity)];
}

export function parentZone(zone: ZoneId): ZoneId | undefined {
    return (EXPEDITION.inside as Partial<Record<ZoneId, ZoneId>>)[zone];
}

/** A Courier draws from the regular drop lists in its zone, including regional primaries. */
export function pool(kind: Species, zoneId?: string) {
    if (kind in EXPEDITION.bosses) {
        const { weapons, fixed }: { weapons: readonly WeaponId[]; fixed?: number } = EXPEDITION.bosses[kind as BossKind];
        return {rule: fixed ? { ...EXPEDITION.boss, fixed } : EXPEDITION.boss, weapons};
    }
    if (kind === "courier") {
        const mobs = EXPEDITION.zones.filter(zone => !zoneId || zone.id === zoneId).flatMap(zone => zone.mobs);
        return {rule: { ...EXPEDITION.elite, draw: EXPEDITION.drop.courierDraw }, weapons: [...new Set(mobs.flatMap(m => m.weapons))]};
    }
    for (const zone of EXPEDITION.zones) {
        const entry = zone.mobs.find(m => m.id === kind);
        if (entry) {
            const rule = entry.elite ? EXPEDITION.elite : EXPEDITION.normal;
            return {rule: entry.mainDrops > 1 ? { ...rule, mainDrops: entry.mainDrops } : rule, weapons: entry.weapons, exclusive: entry.exclusive};
        }
    }
    return null;
}

type Pool = NonNullable<ReturnType<typeof pool>>;
interface DropRule { rolls: number; xpMultiplier: number; damageShare: number; draw?: number; guaranteed?: number; mainDrops?: number;
    /** So many from the head of the list come with every draw. */
    fixed?: number }

export function exclusiveWeight(score: number) {
    return (5 + EXPEDITION.colosseum.tiers.filter(t => score >= t.from).length) / 100;
}

/** A Super gives barrels as a Boss does. Its experience stays that of its species. */
export function dropRule(rule: Pool["rule"], mob: number): DropRule {
    return mob === 7 && !("guaranteed" in rule) ? { ...EXPEDITION.boss, xpMultiplier: rule.xpMultiplier } : rule;
}

/** Draw without replacement, even when the whole list fits: position determines the weight. */
export function drawWeapons(rule: DropRule, weapons: readonly WeaponId[], roll: () => number) {
    if (!rule.draw) return weapons;
    const fixed = rule.fixed ?? 0, deck = weapons.slice(fixed);
    const drawn = weapons.slice(0, fixed);
    while (drawn.length < rule.draw && deck.length) drawn.push(deck.splice(Math.floor(roll() * deck.length), 1)[0]);
    return drawn;
}

export function dropWeight(rule: DropRule, index: number): number {
    const { main, side } = EXPEDITION.drop;
    if (rule.guaranteed) return index < rule.guaranteed ? 1 : main;
    return index < (rule.mainDrops ?? 1) ? main : side;
}

/** Probability of less than each rarity, including a miss. The whole upper tail belongs to the last permitted tier. */
function thresholds(p: number, mob: number): number[] {
    const { tails, exponents } = EXPEDITION.drop;
    const top = Math.min(6, Math.max(1, mob));
    return tails.slice(0, top + 1).map(tail => Math.exp(exponents[mob] * Math.log1p(-p * tail)));
}

// Outside the catalogue: these powers are derived at runtime and are never hashed or sent on the wire.
const commonWeights = new Map([1, EXPEDITION.drop.main, EXPEDITION.drop.side].map(p =>
    [p, EXPEDITION.drop.exponents.map((_, m) => thresholds(p, m))]));
const distribution = (p: number, mob: number) => commonWeights.get(p)?.[mob] ?? thresholds(p, mob);

/** One independent draw for one weapon. -1 means no barrel. */
export function rollDrop(p: number, mob: number, random: number): number {
    const cdf = distribution(p, mob);
    let rarity = -1;
    while (rarity + 1 < cdf.length && random >= cdf[rarity + 1]) rarity++;
    return rarity;
}

export function dropProbability(p: number, mob: number, rarity: number): number {
    const cdf = distribution(p, mob);
    return (cdf[rarity + 1] ?? 1) - (cdf[rarity] ?? 1);
}

/** At least one barrel of this rarity per kill, for a given weapon or for any of them. */
export function dropChance({ rule: base, weapons, exclusive }: Pool, mob: number, rarity: number, weapon?: WeaponId, score = 0): number {
    if (weapon !== undefined && !weapons.includes(weapon)) {
        return exclusive?.includes(weapon) ? dropProbability(exclusiveWeight(score), mob, rarity) : 0;
    }
    const rule = dropRule(base, mob), count = Math.min(rule.draw ?? Infinity, weapons.length);
    const fixed = rule.fixed ?? 0, reserved = weapon !== undefined && weapons.indexOf(weapon) < fixed;
    let missed = 1, specific = 0;
    for (let i = 0; i < count; i++) {
        const miss = (1 - dropProbability(dropWeight(rule, i), mob, rarity)) ** rule.rolls;
        missed *= miss;
        // Draws are without replacement, so the possible positions of one weapon are mutually exclusive.
        if (rule.draw && i >= fixed && !reserved) specific += (1 - miss) / (weapons.length - fixed);
        else if (weapons[i] === weapon) specific = 1 - miss;
    }
    if (exclusive?.length) {
        const chance = dropProbability(exclusiveWeight(score), mob, rarity);
        missed *= (1 - chance) ** exclusive.length;
    }
    return weapon === undefined ? 1 - missed : specific;
}
