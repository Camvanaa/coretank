import type { WeaponId } from "./weapons";

// Each entry in a mob's pool carries one unit of weight.
function mob(id: string, weapons: WeaponId[], elite = false) {
    return { id, weapons, elite };
}

export type Trait = "hard" | "extraHard" | "heavy" | "charge" | "immuneFreeze" | "immunePoison";
export type Species = "square" | "triangle" | "pentagon";
export const EXPEDITION = {
    species: {
        square: { hp: 10, damage: 2, radius: 39, sides: 4, traits: [], drift: .35 },
        triangle: { hp: 32, damage: 5, radius: 48, sides: 3, traits: ["charge"], drift: 0 },
        pentagon: { hp: 95, damage: 4, radius: 72, sides: 5, traits: ["heavy"], drift: 0 },
    },
    charge: { warn: 25, ticks: 16, speed: 36, cooldown: 100 },
    spawn: { enter: 2500, exit: 3500, retire: 500, leash: 1200, refill: 200 },
    zones: [
        { id: "fields", levels: [1, 15], rarities: [0, 2], mobs: [
            mob("square", ["gunner", "cannon"]), mob("triangle", ["thruster", "sniper"]),
            mob("pentagon", ["destroyer", "spikes"]), mob("crasher", ["machinegun", "trapper"]),
            mob("hive", ["dronebay", "autoturret"]),
        ] },
        { id: "wastes", levels: [10, 30], rarities: [1, 3], mobs: [
            mob("crasherPack", ["machinegun", "streamliner"]), mob("charger", ["thruster", "hunter"]),
            mob("frostCrystal", ["frost", "sniper"]), mob("venomStar", ["venom", "gunner"]),
            mob("sandWyrm", ["streamliner", "destroyer"], true),
        ] },
        { id: "ruins", levels: [25, 45], rarities: [2, 4], mobs: [
            mob("sentry", ["autoturret", "sniper"]), mob("shieldBearer", ["destroyer", "rocket"]),
            mob("rogueTank", ["trapper", "factory", "autodrone"], true), mob("rocketNest", ["rocket", "machinegun"]),
            mob("carrier", ["dronebay", "autodrone"], true),
        ] },
        { id: "citadel", levels: [40, 45], rarities: [3, 6], mobs: [
            mob("fallenTank", ["streamliner", "autoturret", "spikes", "trapper"], true),
            mob("alphaPentagon", ["destroyer", "spikes", "cannon"], true),
            mob("mirror", ["sniper", "hunter"]), mob("wraith", ["venom", "frost"]),
        ] },
    ],
    xp: [2, 12, 50, 90, 120, 190, 480, 1200],
    hp: [1, 1.8, 3.2, 5.8, 10.5, 60, 900, 18000],
    damage: [1, 1.5, 2.2, 3.3, 5, 10, 25, 60],
    size: [1, 1.1, 1.2, 1.3, 1.45, 1.65, 1.9, 2.3],
    hardness: [0, 0, 1, 2, 4, 9, 18, 30],
    extraHardMultiplier: 2,
    normal: { rolls: 1, chance: [3.5, 3.5, 3.5, 3.5, 28, 28, 28], xpMultiplier: 1, damageShare: 0.1 },
    elite: { rolls: 2, chance: 40, xpMultiplier: 3, damageShare: 0.1 },
    boss: { rolls: 3, chance: 60, xpMultiplier: 40, damageShare: 0.02, guaranteed: 1, maxRarityLoss: 1 },
    // Conditional percentages for Common through Ultra barrels. Super is craft-only.
    drops: [
        [78, 22, 0, 0, 0, 0, 0],
        [49, 51, 0, 0, 0, 0, 0],
        [0, 83, 17, 0, 0, 0, 0],
        [0, 7, 81, 12, 0, 0, 0],
        [0, 0, 7, 88, 5, 0, 0],
        [0, 0, 0, 7.5, 91.7, 0.8, 0],
        [0, 0, 0, 0, 21, 78.5, 0.5],
        [0, 0, 0, 0, 0, 36, 64],
    ],
} as const;
