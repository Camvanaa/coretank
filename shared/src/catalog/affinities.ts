/**
 * Elemental catalog, reaction definitions, and fixed affinities for all 65 weapons,
 * all expedition mobs/Bosses, and mob moves (docs/plan/35-elements.md).
 *
 * Pure literal definitions with zero imports so shared, server, and client can load
 * this module directly without circular dependencies.
 */

export type Element = "fire" | "water" | "ice" | "lightning" | "wind" | "earth" | "grass";

export type Affinity = {
    element: Element | null;
    units: number;
    group: string;
    ticks: number;
    hits: number;
    blunt?: boolean;
};

export type Reaction =
    | "vaporize"
    | "melt"
    | "overload"
    | "superconduct"
    | "charged"
    | "freeze"
    | "shatter"
    | "swirl"
    | "crystal"
    | "burn"
    | "quicken"
    | "aggravate"
    | "spread"
    | "bloom"
    | "hyperbloom"
    | "burgeon";

export const ELEMENT_IDS: readonly Element[] = Object.freeze([
    "fire",
    "water",
    "ice",
    "lightning",
    "wind",
    "earth",
    "grass",
] as const);

export const REACTION_IDS: readonly Reaction[] = Object.freeze([
    "vaporize",
    "melt",
    "overload",
    "superconduct",
    "charged",
    "freeze",
    "shatter",
    "swirl",
    "crystal",
    "burn",
    "quicken",
    "aggravate",
    "spread",
    "bloom",
    "hyperbloom",
    "burgeon",
] as const);

export const ELEMENTS: Record<Element, { name: { zh: string; en: string }; color: string }> = Object.freeze({
    fire: Object.freeze({ name: Object.freeze({ zh: "火", en: "Fire" }), color: "#e6553a" }),
    water: Object.freeze({ name: Object.freeze({ zh: "水", en: "Water" }), color: "#2574e0" }),
    ice: Object.freeze({ name: Object.freeze({ zh: "冰", en: "Ice" }), color: "#7be0f2" }),
    lightning: Object.freeze({ name: Object.freeze({ zh: "雷", en: "Lightning" }), color: "#9b5de5" }),
    wind: Object.freeze({ name: Object.freeze({ zh: "风", en: "Wind" }), color: "#48c9a9" }),
    earth: Object.freeze({ name: Object.freeze({ zh: "岩", en: "Earth" }), color: "#d9a438" }),
    grass: Object.freeze({ name: Object.freeze({ zh: "草", en: "Grass" }), color: "#6ab845" }),
});

export const REACTIONS: Record<
    Reaction,
    { name: { zh: string; en: string }; color: string; description: { zh: string; en: string } }
> = Object.freeze({
    vaporize: Object.freeze({
        name: Object.freeze({ zh: "蒸发", en: "Vaporize" }),
        color: "#f08c4b",
        description: Object.freeze({
            zh: "水击火使本次直击伤害翻倍（2×）；火击水使本次直击伤害提高至 1.5×。对怪物和训练假人额外附加反应伤害（每 0.5 秒最多 2 次）。",
            en: "Water on Fire doubles direct hit damage (2x); Fire on Water amplifies it to 1.5x. Against mobs and training dummies, also adds bonus reaction damage (up to 2 times per 0.5s).",
        }),
    }),
    melt: Object.freeze({
        name: Object.freeze({ zh: "融化", en: "Melt" }),
        color: "#f26d52",
        description: Object.freeze({
            zh: "火击冰或冻结使本次直击伤害翻倍（2×）；冰击火使本次直击伤害提高至 1.5×。对怪物和训练假人额外附加反应伤害（每 0.5 秒最多 2 次）。",
            en: "Fire on Ice or Frozen doubles direct hit damage (2x); Ice on Fire amplifies it to 1.5x. Against mobs and training dummies, also adds bonus reaction damage (up to 2 times per 0.5s).",
        }),
    }),
    overload: Object.freeze({
        name: Object.freeze({ zh: "超载", en: "Overload" }),
        color: "#e84878",
        description: Object.freeze({
            zh: "火与雷引发高额火属性范围爆炸并击退目标。",
            en: "Fire and Lightning trigger a high-damage Fire blast that knocks targets back.",
        }),
    }),
    superconduct: Object.freeze({
        name: Object.freeze({ zh: "超导", en: "Superconduct" }),
        color: "#8ca8f0",
        description: Object.freeze({
            zh: "冰与雷造成范围冰伤，并在 12 秒内使目标承受的物理伤害提高 40%。",
            en: "Ice and Lightning deal area Ice damage and increase physical damage taken by 40% for 12s.",
        }),
    }),
    charged: Object.freeze({
        name: Object.freeze({ zh: "感电", en: "Charged" }),
        color: "#7868f2",
        description: Object.freeze({
            zh: "水与雷共存，每秒造成一次雷伤并向附近带水目标传导。",
            en: "Water and Lightning coexist, dealing Lightning damage every second and arcing to nearby wet targets.",
        }),
    }),
    freeze: Object.freeze({
        name: Object.freeze({ zh: "冻结", en: "Freeze" }),
        color: "#6ad8f5",
        description: Object.freeze({
            zh: "水与冰使目标冻结定身；连续冻结会加速解冻，重击可触发碎冰。",
            en: "Water and Ice immobilize the target; repeated freezes decay faster, and heavy blows trigger Shatter.",
        }),
    }),
    shatter: Object.freeze({
        name: Object.freeze({ zh: "碎冰", en: "Shatter" }),
        color: "#d4e4f0",
        description: Object.freeze({
            zh: "重击打碎冻结状态，优先于同次攻击的元素反应，造成独立的高额反应伤害（不受超导物理易伤加成）。",
            en: "A heavy blow breaks Freeze before any elemental reaction on the same hit, dealing high independent reaction damage (not boosted by Superconduct).",
        }),
    }),
    swirl: Object.freeze({
        name: Object.freeze({ zh: "扩散", en: "Swirl" }),
        color: "#52d6b6",
        description: Object.freeze({
            zh: "风将火、水、雷或冰向周围扩散，附着对应元素并造成范围伤害（水扩散仅伤主目标）。",
            en: "Wind spreads Fire, Water, Lightning, or Ice around the target with area damage (Water spreads wet only).",
        }),
    }),
    crystal: Object.freeze({
        name: Object.freeze({ zh: "结晶", en: "Crystallize" }),
        color: "#e2b64c",
        description: Object.freeze({
            zh: "岩与火、水、雷或冰反应生成持续 15 秒的对应元素护盾，对同属性伤害吸收效率更高。",
            en: "Earth reacts with Fire, Water, Lightning, or Ice to form a 15s elemental shield stronger against its own element.",
        }),
    }),
    burn: Object.freeze({
        name: Object.freeze({ zh: "燃烧", en: "Burn" }),
        color: "#f06428",
        description: Object.freeze({
            zh: "火与草持续灼烧目标，每 0.25 秒造成一次范围火伤并消耗草元素，每 2 秒续挂火元素。",
            en: "Fire and Grass scorch targets every 0.25s while draining Grass and reapplying Fire every 2s.",
        }),
    }),
    quicken: Object.freeze({
        name: Object.freeze({ zh: "原激化", en: "Quicken" }),
        color: "#9ad448",
        description: Object.freeze({
            zh: "雷与草使目标进入激化状态，自身无伤害，可供后续雷或草攻击触发超激化与蔓激化。",
            en: "Lightning and Grass place the target in Quicken without damage, priming Aggravate and Spread.",
        }),
    }),
    aggravate: Object.freeze({
        name: Object.freeze({ zh: "超激化", en: "Aggravate" }),
        color: "#b874f5",
        description: Object.freeze({
            zh: "雷击中激化目标时附加额外雷伤，不消耗激化状态（对怪物和训练假人每 0.5 秒最多 2 次）。",
            en: "Lightning hitting a Quickened target adds bonus Lightning damage without consuming Quicken (up to 2 times per 0.5s against mobs and training dummies).",
        }),
    }),
    spread: Object.freeze({
        name: Object.freeze({ zh: "蔓激化", en: "Spread" }),
        color: "#7ad645",
        description: Object.freeze({
            zh: "草击中激化目标时附加额外草伤，不消耗激化状态（对怪物和训练假人每 0.5 秒最多 2 次）。",
            en: "Grass hitting a Quickened target adds bonus Grass damage without consuming Quicken (up to 2 times per 0.5s against mobs and training dummies).",
        }),
    }),
    bloom: Object.freeze({
        name: Object.freeze({ zh: "绽放", en: "Bloom" }),
        color: "#4cc978",
        description: Object.freeze({
            zh: "水与草生成草原核，6 秒后或超出上限时引爆造成范围草伤，也可被雷或火转化。",
            en: "Water and Grass spawn a core that bursts for area Grass damage after 6s or on overflow, or reacts with Lightning or Fire.",
        }),
    }),
    hyperbloom: Object.freeze({
        name: Object.freeze({ zh: "超绽放", en: "Hyperbloom" }),
        color: "#8a7bf2",
        description: Object.freeze({
            zh: "雷击中草原核将其转化为追踪弹，对附近敌人造成高额草伤。",
            en: "Lightning turns a Bloom core into a homing shot dealing high Grass damage.",
        }),
    }),
    burgeon: Object.freeze({
        name: Object.freeze({ zh: "烈绽放", en: "Burgeon" }),
        color: "#eb6c34",
        description: Object.freeze({
            zh: "火引爆草原核，立即造成更大威力的范围草伤。",
            en: "Fire detonates a Bloom core immediately for high-damage area Grass blast.",
        }),
    }),
});

/** Standard 2.5s / 3-hit application ICD at 25 TPS (ceil(2.5 * 25) = 63 ticks). */
const STD_TICKS = 63;
const STD_HITS = 3;

function aff(
    element: Element | null,
    units: number,
    group: string,
    ticks: number,
    hits: number,
    blunt?: boolean
): Affinity {
    return blunt
        ? Object.freeze({ element, units, group, ticks, hits, blunt: true })
        : Object.freeze({ element, units, group, ticks, hits });
}

export const PHYSICAL_AFFINITY: Affinity = aff(null, 0, "phys", 0, 1);
const PHYSICAL_BLUNT: Affinity = aff(null, 0, "phys", 0, 1, true);
const AUX_AFFINITY: Affinity = aff(null, 0, "aux", 0, 1);
const MOB_PHYSICAL: Affinity = aff(null, 0, "mob", 0, 1);
const MOB_PHYSICAL_BLUNT: Affinity = aff(null, 0, "mob", 0, 1, true);

/**
 * Fixed elemental affinities for all 65 weapons:
 * 31 Standard + 8 Colosseum + 7 Stormheights + 7 Frozen Sea + 7 First Forge + 5 Spiral exclusives.
 */
export const WEAPON_AFFINITIES: Readonly<Record<string, Affinity>> = Object.freeze({
    // --- Standard (31) ---
    cannon: PHYSICAL_AFFINITY,
    gunner: PHYSICAL_AFFINITY,
    sniper: PHYSICAL_AFFINITY,
    machinegun: PHYSICAL_AFFINITY,
    destroyer: PHYSICAL_BLUNT,
    hunter: PHYSICAL_AFFINITY,
    streamliner: aff("water", 1, "streamliner", STD_TICKS, STD_HITS),
    frost: aff("ice", 1, "frost", STD_TICKS, STD_HITS),
    venom: aff("grass", 1, "venom", STD_TICKS, STD_HITS),
    scattergun: PHYSICAL_AFFINITY,
    ricochet: aff("earth", 1, "ricochet", 50, 2),
    harpoon: aff("water", 2, "harpoon", 0, 1),
    mortar: aff("earth", 2, "mortar", 0, 1, true),
    boomerang: aff("wind", 1.5, "boomerang", 25, 1),
    snowcannon: aff("ice", 1.5, "snowcannon", 38, 2),
    gravityshell: aff("wind", 1.5, "gravityshell", 38, 2),
    laser: aff("fire", 2, "laser", 0, 1),
    flamethrower: aff("fire", 1, "flamethrower", STD_TICKS, STD_HITS),
    dronebay: aff("lightning", 1, "dronebay", 50, 2),
    autodrone: aff("lightning", 1, "autodrone", 50, 2),
    factory: PHYSICAL_AFFINITY,
    trapper: aff("grass", 1, "trapper", 50, 2),
    rocket: aff("fire", 1.5, "rocket", 38, 2, true),
    autoturret: PHYSICAL_AFFINITY,
    arccoil: aff("lightning", 1, "arccoil", 50, 2),
    repairbeam: AUX_AFFINITY,
    shieldplate: AUX_AFFINITY,
    thruster: AUX_AFFINITY,
    spikes: PHYSICAL_BLUNT,
    magnet: AUX_AFFINITY,
    nanobots: AUX_AFFINITY,

    // --- Colosseum (8) ---
    lance: PHYSICAL_AFFINITY,
    orbitblades: aff("wind", 1, "orbitblades", STD_TICKS, STD_HITS),
    netgun: aff("grass", 1.5, "netgun", 0, 1),
    arbalest: PHYSICAL_AFFINITY,
    beastcage: aff("grass", 1, "beastcage", 50, 2),
    wardrum: AUX_AFFINITY,
    crest: AUX_AFFINITY,
    fang: AUX_AFFINITY,

    // --- Stormheights (7) ---
    lightningrod: aff("lightning", 2, "lightningrod", 0, 1),
    sonichorn: aff("wind", 1.5, "sonichorn", 25, 1, true),
    windtunnel: aff("wind", 1, "windtunnel", 50, 2),
    capacitorgun: aff("lightning", 2, "capacitorgun", 0, 1, true),
    railgun: aff("lightning", 1.5, "railgun", 0, 1),
    wiregun: aff("lightning", 1, "wiregun", 38, 2),
    interceptor: AUX_AFFINITY,

    // --- Frozen Sea (7) ---
    torpedotube: aff("water", 2, "torpedotube", 0, 1, true),
    frostanchor: aff("ice", 1.5, "frostanchor", 25, 1, true),
    minelayer: aff("water", 1.5, "minelayer", 0, 1, true),
    burrower: aff("earth", 1.5, "burrower", 0, 1, true),
    skimmer: aff("ice", 1, "skimmer", 38, 2),
    sunder: aff("earth", 1, "sunder", 38, 2, true),
    fogcannon: aff("ice", 1, "fogcannon", 50, 2),

    // --- First Forge (7) ---
    cruciblecannon: aff("fire", 2, "cruciblecannon", 0, 1, true),
    splitcore: aff("fire", 1, "splitcore", 50, 2),
    slabcaster: aff("earth", 2, "slabcaster", 0, 1, true),
    slagpourer: aff("fire", 1, "slagpourer", STD_TICKS, STD_HITS),
    cindershot: aff("fire", 1, "cindershot", 50, 2),
    overheater: aff("fire", 1, "overheater", STD_TICKS, STD_HITS),
    recaster: aff("earth", 1.5, "recaster", 25, 1, true),

    // --- Deep Spiral Exclusives (5) ---
    tidelance: aff("water", 1.5, "tidelance", 38, 2),
    briarburst: aff("grass", 1.5, "briarburst", 38, 2),
    fulminator: aff("lightning", 1.5, "fulminator", 38, 2),
    rimewheel: aff("ice", 1.5, "rimewheel", 38, 2),
    sunflare: aff("fire", 1.5, "sunflare", 38, 2),

    // --- Ant Nest Exclusives (4) ---
    acidsprayer: aff("water", 1.5, "acidsprayer", 38, 2),
    leafblade: aff("grass", 1.5, "leafblade", 38, 2),
    pheromone: aff("wind", 1.5, "pheromone", 38, 2),
    broodcannon: PHYSICAL_AFFINITY,

    // --- Pyramid Exclusives (4) ---
    sundial: aff("fire", 1.5, "sundial", 38, 2),
    bandage: PHYSICAL_AFFINITY,
    scarabgun: aff("earth", 1.5, "scarabgun", 38, 2, true),
    hourglass: aff("wind", 1.5, "hourglass", 38, 2),

    // --- Weapon Case Exclusives (7) ---
    frostshard: aff("ice", 1.5, "frostshard", 38, 2),
    voltpulse: aff("lightning", 1, "voltpulse", 38, 2),
    pyrocore: aff("fire", 1.5, "pyrocore", 38, 2, true),
    hydrojet: aff("water", 1.5, "hydrojet", 25, 1),
    quakeround: aff("earth", 2, "quakeround", 0, 1, true),
    briarneedle: aff("grass", 1, "briarneedle", 38, 2),
    galereaver: aff("wind", 1.5, "galereaver", 25, 1),
});

/**
 * Fixed elemental affinities for all 98 expedition species (mobs, elites, Bosses, summons, shots).
 */
export const MOB_AFFINITIES: Readonly<Record<string, Affinity>> = Object.freeze({
    // --- Fields (14) ---
    square: MOB_PHYSICAL,
    triangle: MOB_PHYSICAL,
    pentagon: MOB_PHYSICAL_BLUNT,
    crasher: MOB_PHYSICAL,
    hive: aff("grass", 1, "mob:hive", STD_TICKS, STD_HITS),
    thicket: aff("grass", 1, "mob:thicket", 50, 2),
    marble: aff("earth", 1, "mob:marble", 50, 2, true),
    harvester: MOB_PHYSICAL_BLUNT,
    snarevine: aff("grass", 1, "mob:snarevine", 50, 2),
    gunboat: aff("water", 1, "mob:gunboat", 50, 2),
    boulder: aff("earth", 1.5, "mob:boulder", 25, 1, true),
    courier: MOB_PHYSICAL,
    drone: MOB_PHYSICAL,
    guardian: aff("wind", 1.5, "boss:guardian", 38, 2),

    // --- Wastes (15) ---
    crasherPack: MOB_PHYSICAL,
    charger: aff("earth", 1, "mob:charger", 38, 2, true),
    frostCrystal: aff("ice", 1, "mob:frostCrystal", 50, 2),
    venomStar: aff("grass", 1, "mob:venomStar", STD_TICKS, STD_HITS),
    venomShot: aff("grass", 1, "mob:venomShot", STD_TICKS, STD_HITS),
    sandWyrm: aff("earth", 1, "mob:sandWyrm", 50, 2, true),
    sandstorm: aff("wind", 1, "mob:sandstorm", 50, 2),
    antlion: aff("earth", 1.5, "mob:antlion", 25, 1, true),
    snowball: aff("ice", 1, "mob:snowball", 38, 2),
    icewright: aff("ice", 1, "mob:icewright", 38, 2),
    mudling: aff("water", 1, "mob:mudling", 50, 2),
    sporecap: aff("grass", 1.5, "mob:sporecap", 50, 2),
    summoner: aff("earth", 1.5, "boss:summoner", 38, 2, true),
    cube: aff("earth", 1, "mob:cube", 50, 2),
    ward: aff("earth", 1, "mob:ward", 50, 2),

    // --- Ruins (17) ---
    sentry: MOB_PHYSICAL,
    shieldBearer: MOB_PHYSICAL_BLUNT,
    rogueTank: MOB_PHYSICAL,
    rocketNest: aff("fire", 1, "mob:rocketNest", 50, 2, true),
    carrier: MOB_PHYSICAL,
    defender: MOB_PHYSICAL_BLUNT,
    mimic: MOB_PHYSICAL_BLUNT,
    pylon: aff("lightning", 1, "mob:pylon", 50, 2),
    barrel: aff("fire", 2, "mob:barrel", 0, 1, true),
    magnet: aff("lightning", 1, "mob:magnet", 50, 2),
    repairer: MOB_PHYSICAL,
    burrower: aff("earth", 1.5, "mob:burrower", 25, 1, true),
    sucker: aff("grass", 1, "mob:sucker", 50, 2),
    shell: MOB_PHYSICAL,
    missile: aff("fire", 1, "mob:missile", 38, 2, true),
    mine: MOB_PHYSICAL_BLUNT,
    minion: MOB_PHYSICAL,

    // --- Citadel (12) ---
    alphaPentagon: aff("earth", 1.5, "mob:alphaPentagon", 25, 1, true),
    fallenTank: MOB_PHYSICAL_BLUNT,
    mirror: aff("earth", 1, "mob:mirror", 50, 2),
    wraith: aff("ice", 1, "mob:wraith", 38, 2),
    catapult: aff("earth", 1.5, "mob:catapult", 25, 1, true),
    stone: aff("earth", 1.5, "mob:stone", 25, 1, true),
    cluster: aff("earth", 1, "mob:cluster", 50, 2),
    prism: aff("fire", 1.5, "mob:prism", 25, 1),
    ember: aff("fire", 1, "mob:ember", STD_TICKS, STD_HITS),
    tombstone: aff("earth", 1, "mob:tombstone", 50, 2),
    fallenOverlord: MOB_PHYSICAL,
    fallenBooster: aff("fire", 1.5, "boss:fallenBooster", 38, 2),

    // --- Colosseum (12) ---
    gladiator: MOB_PHYSICAL_BLUNT,
    retiarius: aff("grass", 1, "mob:retiarius", 50, 2),
    ballista: MOB_PHYSICAL,
    drummer: aff("wind", 1, "mob:drummer", 50, 2),
    chariot: MOB_PHYSICAL_BLUNT,
    beastmaster: aff("grass", 1, "mob:beastmaster", 50, 2),
    beast: aff("grass", 1, "mob:beast", 50, 2),
    champion: MOB_PHYSICAL_BLUNT,
    bolt: MOB_PHYSICAL,
    rod: aff("lightning", 1, "mob:rod", 50, 2),
    egg: aff("grass", 1, "mob:egg", 50, 2),
    blade: MOB_PHYSICAL,

    // --- Stormheights (9) ---
    rodder: aff("lightning", 1.5, "mob:rodder", 25, 1),
    windvane: aff("wind", 1, "mob:windvane", 50, 2),
    capacitor: aff("lightning", 2, "mob:capacitor", 0, 1, true),
    railgunner: aff("lightning", 1.5, "mob:railgunner", 0, 1),
    sparkmoth: aff("lightning", 1, "mob:sparkmoth", STD_TICKS, STD_HITS),
    thunderdrum: aff("wind", 1.5, "mob:thunderdrum", 38, 2, true),
    jammer: aff("lightning", 1, "mob:jammer", STD_TICKS, STD_HITS),
    herald: aff("lightning", 1.5, "boss:herald", 38, 2),
    relay: aff("lightning", 1, "mob:relay", 50, 2),

    // --- Frozen Sea (10) ---
    iciclespire: aff("ice", 1.5, "mob:iciclespire", 38, 2),
    seamine: aff("water", 2, "mob:seamine", 0, 1, true),
    icediver: aff("ice", 1.5, "mob:icediver", 25, 1, true),
    iceskiff: aff("ice", 1, "mob:iceskiff", 50, 2),
    hullcracker: aff("earth", 1.5, "mob:hullcracker", 25, 1, true),
    foghorn: aff("ice", 1, "mob:foghorn", 50, 2),
    torpedoboat: aff("water", 1.5, "mob:torpedoboat", 25, 1, true),
    icebreaker: aff("ice", 1.5, "boss:icebreaker", 38, 2, true),
    icePillar: aff("ice", 1, "mob:icePillar", 50, 2),
    torpedo: aff("water", 1.5, "mob:torpedo", 25, 1, true),

    // --- First Forge (9) ---
    moldpress: aff("earth", 1.5, "mob:moldpress", 25, 1, true),
    slagladle: aff("fire", 1, "mob:slagladle", STD_TICKS, STD_HITS),
    cindermite: aff("fire", 1, "mob:cindermite", 50, 2),
    forgehammer: aff("fire", 2, "mob:forgehammer", 0, 1, true),
    conduitvalve: aff("fire", 1, "mob:conduitvalve", STD_TICKS, STD_HITS),
    uncast: aff("fire", 1, "mob:uncast", 50, 2),
    heatsink: aff("fire", 1, "mob:heatsink", 50, 2),
    forgeheart: aff("fire", 1.5, "boss:forgeheart", 38, 2),
    vent: aff("fire", 1, "mob:vent", 50, 2),

    // --- Anthill (7) ---
    workerant: MOB_PHYSICAL,
    soldierant: MOB_PHYSICAL,
    antegg: MOB_PHYSICAL,
    acidant: aff("water", 1, "mob:acidant", STD_TICKS, STD_HITS),
    leafcutter: aff("grass", 1.5, "mob:leafcutter", 38, 2, true),
    nesthole: aff("earth", 1, "mob:nesthole", 50, 2),
    antqueen: aff("grass", 1.5, "boss:antqueen", 38, 2),

    // --- Pyramid (7) ---
    scarab: aff("earth", 1, "mob:scarab", 50, 2),
    mummy: MOB_PHYSICAL,
    sarcophagus: aff("earth", 1.5, "mob:sarcophagus", 25, 1, true),
    obelisk: aff("fire", 1.5, "mob:obelisk", 25, 1),
    jackal: aff("wind", 1.5, "mob:jackal", 25, 1),
    sandglass: aff("wind", 1, "mob:sandglass", 50, 2),
    pharaoh: aff("fire", 1.5, "boss:pharaoh", 38, 2),
});

/**
 * Move-specific, projectile-action, and ground-hazard overrides for `mobAffinity(kind)`.
 * Supports both `"species:move"` keys (e.g. `"catapult:fireStone"`, `"icebreaker:broadside"`)
 * and standalone ground/move keys (e.g. `"fire"`, `"cloud:acid"`, `"twister"`).
 */
export const MOB_MOVE_AFFINITIES: Readonly<Record<string, Affinity>> = Object.freeze({
    // Special mob & Boss moves that differ from the caster's base species
    "catapult:fireStone": aff("fire", 1.5, "move:fireStone", 25, 1, true),
    fireStone: aff("fire", 1.5, "move:fireStone", 25, 1, true),
    "repairer:sparks": aff("lightning", 1, "move:sparks", 50, 2),
    "defender:cannon": aff("fire", 2, "boss:defender:cannon", 0, 1, true),
    "guardian:quake": aff("wind", 1.5, "boss:guardian:quake", 25, 1, true),
    "summoner:rain": aff("earth", 1.5, "boss:summoner:rain", 25, 1, true),
    "summoner:blink": aff("earth", 1.5, "boss:summoner:blink", 25, 1, true),
    "champion:leap": MOB_PHYSICAL_BLUNT,
    "champion:quake": MOB_PHYSICAL_BLUNT,
    "champion:spear": MOB_PHYSICAL,
    "fallenBooster:fire": aff("fire", 1, "boss:fallenBooster:fire", STD_TICKS, STD_HITS),
    "fallenBooster:jets": aff("fire", 1, "boss:fallenBooster:jets", 50, 2),
    "fallenBooster:wave": aff("fire", 1.5, "boss:fallenBooster:wave", 25, 1, true),
    "herald:curtain": aff("lightning", 1.5, "boss:herald:curtain", 25, 1),
    "herald:link": aff("lightning", 1, "boss:herald:link", 50, 2),
    "herald:sweep": aff("lightning", 1.5, "boss:herald:sweep", 25, 1),
    "herald:rush": aff("lightning", 1.5, "boss:herald:rush", 25, 1, true),
    "herald:order": aff("lightning", 2, "boss:herald:order", 0, 1, true),
    "icebreaker:broadside": aff("water", 1.5, "boss:icebreaker:broadside", 25, 1, true),
    "icebreaker:wake": aff("water", 1.5, "boss:icebreaker:wake", 25, 1, true),
    "icebreaker:ram": aff("ice", 2, "boss:icebreaker:ram", 0, 1, true),
    "icebreaker:ridges": aff("ice", 1.5, "boss:icebreaker:ridges", 25, 1, true),
    "icebreaker:twin": aff("ice", 1.5, "boss:icebreaker:twin", 25, 1, true),
    "icebreaker:full": aff("ice", 2, "boss:icebreaker:full", 0, 1, true),
    "forgeheart:stamp": aff("earth", 2, "boss:forgeheart:stamp", 0, 1, true),
    "forgeheart:pour": aff("fire", 1, "boss:forgeheart:pour", STD_TICKS, STD_HITS),
    "forgeheart:sweep": aff("fire", 1.5, "boss:forgeheart:sweep", 25, 1),
    "forgeheart:sparks": aff("fire", 1, "boss:forgeheart:sparks", 50, 2),
    "forgeheart:overload": aff("fire", 2, "boss:forgeheart:overload", 0, 1, true),
    "forgehammer:moltenwave": aff("fire", 1.5, "move:moltenwave", 25, 1, true),
    moltenwave: aff("fire", 1.5, "move:moltenwave", 25, 1, true),
    "slagladle:droplet": aff("fire", 1.5, "move:droplet", 25, 1, true),
    droplet: aff("fire", 1.5, "move:droplet", 25, 1, true),
    "icewright:pillars": aff("ice", 1.5, "move:pillars", 25, 1, true),
    pillars: aff("ice", 1.5, "move:pillars", 25, 1, true),
    "alphaPentagon:alphaQuake": aff("earth", 1.5, "move:alphaQuake", 25, 1, true),
    alphaQuake: aff("earth", 1.5, "move:alphaQuake", 25, 1, true),
    "seamine:mine": aff("water", 2, "mob:seamine", 0, 1, true),
    "icePillar:slab": aff("earth", 1, "mob:moldpress:slab", 50, 2, true),
    quake: MOB_PHYSICAL_BLUNT,
    stillness: MOB_PHYSICAL_BLUNT,
    bash: MOB_PHYSICAL_BLUNT,
    shieldPush: MOB_PHYSICAL_BLUNT,
    rubble: aff("earth", 1, "move:rubble", 50, 2, true),
    shatter: aff("earth", 1, "move:shatter", 50, 2),

    // Shell / projectile action looks (docs/plan/30-regions.md)
    "shell:windblade": aff("wind", 1, "mob:windvane", 50, 2),
    "shell:railbolt": aff("lightning", 1.5, "mob:railgunner", 0, 1),
    "shell:signal": aff("lightning", 1, "boss:herald", 50, 2),
    "shell:icicle": aff("ice", 1, "mob:icicle", 50, 2),
    "shell:scrap": aff("earth", 1, "mob:hullcracker", 50, 2, true),
    "shell:droplet": aff("fire", 1.5, "mob:slagladle", 25, 1, true),
    "shell:molten": aff("fire", 1, "mob:uncast", 50, 2),
    "shell:slag": aff("fire", 1, "mob:uncast", 50, 2),
    "shell:spark": aff("fire", 1, "mob:spark", 50, 2),
    "shell:acidshot": aff("water", 1, "boss:antqueen:acid", 50, 2),
    "shell:acidglob": aff("water", 1.5, "mob:acidant:acid", 25, 1),
    "shell:leafshield": aff("grass", 1.5, "mob:leafcutter:leaf", 38, 2, true),
    "shell:leafshard": aff("grass", 1, "mob:leafcutter:shard", 50, 2),
    "shell:bandage": MOB_PHYSICAL,
    "shell:sundisk": aff("fire", 1, "boss:pharaoh:sundisk", 50, 2),

    // Anthill moves & Boss moves
    "acidant:acid": aff("water", 1.5, "mob:acidant:acid", 25, 1),
    "acidant:deluge": aff("water", 1.5, "mob:acidant:deluge", 25, 1),
    "leafcutter:leaf": aff("grass", 1.5, "mob:leafcutter:leaf", 38, 2, true),
    "leafcutter:shard": aff("grass", 1, "mob:leafcutter:shard", 50, 2),
    "nesthole:eruption": aff("earth", 1.5, "mob:nesthole:eruption", 25, 1, true),
    "antqueen:acid": aff("water", 1, "boss:antqueen:acid", 50, 2),
    "antqueen:rain": aff("water", 1.5, "boss:antqueen:rain", 25, 1),
    "antqueen:burrow": aff("earth", 1.5, "boss:antqueen:burrow", 25, 1, true),
    "antqueen:wings": aff("grass", 1.5, "boss:antqueen:wings", 25, 1),
    "antqueen:tide": aff("grass", 2, "boss:antqueen:tide", 0, 1, true),
    "antqueen:resonance": aff("grass", 2, "boss:antqueen:resonance", 0, 1, true),

    // Pyramid moves
    "sarcophagus:slam": aff("earth", 1.5, "mob:sarcophagus:slam", 25, 1, true),
    "obelisk:beam": aff("fire", 1.5, "mob:obelisk:beam", 25, 1),
    "jackal:lunge": aff("wind", 1.5, "mob:jackal:lunge", 25, 1),
    "sandglass:burst": aff("wind", 1.5, "mob:sandglass:burst", 25, 1, true),
    "pharaoh:wheel": aff("fire", 1.5, "boss:pharaoh:wheel", 25, 1),
    "pharaoh:quicksand": aff("earth", 1.5, "boss:pharaoh:quicksand", 25, 1, true),
    "pharaoh:coffins": aff("earth", 1.5, "boss:pharaoh:coffins", 25, 1, true),
    "pharaoh:blackout": aff("fire", 2, "boss:pharaoh:blackout", 0, 1, true),
    "pharaoh:dynasty": aff("fire", 1.5, "boss:pharaoh:dynasty", 25, 1, true),

    // Ground hazards (server/src/expedition/Ground.ts)
    fire: aff("fire", 1, "ground:fire", STD_TICKS, STD_HITS),
    burn: aff("fire", 1, "ground:burn", STD_TICKS, STD_HITS),
    ice: aff("ice", 1, "ground:ice", 50, 2),
    "mud:ice": aff("ice", 1, "ground:ice", 50, 2),
    mud: aff("water", 1, "ground:mud", 50, 2),
    "mud:oil": aff("fire", 1, "ground:oil", 50, 2),
    "mud:stubble": aff("grass", 1, "ground:thorns", 50, 2),
    "mud:caltrops": MOB_PHYSICAL,
    thorns: aff("grass", 1, "ground:thorns", 50, 2),
    cloud: aff("grass", 1, "ground:cloud", STD_TICKS, STD_HITS),
    "cloud:spore": aff("grass", 1, "ground:cloud", STD_TICKS, STD_HITS),
    "cloud:acid": aff("grass", 1, "ground:acid", STD_TICKS, STD_HITS),
    twister: aff("wind", 1, "ground:twister", 50, 2),
    smoke: aff("wind", 1, "ground:smoke", 50, 2),
    "pit:net": aff("grass", 1, "ground:net", 50, 2),
    "pit:circle:field:live": aff("lightning", 1, "ground:field", 50, 2),
    "pit:circle:acid": aff("water", 1, "ground:antacid", STD_TICKS, STD_HITS),
});

const hasOwn = Object.prototype.hasOwnProperty;
const WIRE_INFUSED_AFFINITY = aff("lightning", 1, "wiregun:shot", 38, 2);

/** Look up the fixed elemental affinity of a weapon by WeaponId (unknown ids default to physical). */
export function weaponAffinity(id: string): Affinity {
    if (id === "wiregun:shot") return WIRE_INFUSED_AFFINITY;
    return hasOwn.call(WEAPON_AFFINITIES, id) ? WEAPON_AFFINITIES[id] : PHYSICAL_AFFINITY;
}

/**
 * Look up the elemental affinity of a mob species, Boss, projectile, move (`"species:move"`),
 * or ground hazard. Unknown move suffixes fall back to the base species before defaulting to physical.
 */
export function mobAffinity(kind: string): Affinity {
    if (hasOwn.call(MOB_MOVE_AFFINITIES, kind)) return MOB_MOVE_AFFINITIES[kind];
    if (hasOwn.call(MOB_AFFINITIES, kind)) return MOB_AFFINITIES[kind];
    const colon = kind.indexOf(":");
    if (colon > 0) {
        const base = kind.slice(0, colon);
        if (hasOwn.call(MOB_AFFINITIES, base)) return MOB_AFFINITIES[base];
        // Support `"ground:<kind>"` names passed directly from Ground entities
        if (base === "ground") {
            const sub = kind.slice(colon + 1);
            if (hasOwn.call(MOB_MOVE_AFFINITIES, sub)) return MOB_MOVE_AFFINITIES[sub];
            const subColon = sub.indexOf(":");
            if (subColon > 0) {
                const subHead = sub.slice(0, subColon);
                if (hasOwn.call(MOB_MOVE_AFFINITIES, subHead)) return MOB_MOVE_AFFINITIES[subHead];
            }
        }
    }
    return MOB_PHYSICAL;
}

/** Base elemental resistance by mob/world training dummy rarity (Common..Super: 0..7). */
export const MOB_ELEMENT_RESISTANCE: readonly number[] = Object.freeze([
    0, 0.05, 0.10, 0.20, 0.35, 0.55, 0.80, 1.20,
]);

/** Boss-specific reaction resistances (all 11 expedition Bosses). */
export const BOSS_REACTION_RESISTANCE: Readonly<Record<string, readonly Reaction[]>> = Object.freeze({
    guardian: Object.freeze(["swirl"] as const),
    summoner: Object.freeze(["bloom", "hyperbloom", "burgeon"] as const),
    defender: Object.freeze(["superconduct"] as const),
    champion: Object.freeze(["overload"] as const),
    fallenBooster: Object.freeze(["burn", "burgeon"] as const),
    fallenOverlord: Object.freeze(["aggravate", "spread"] as const),
    herald: Object.freeze(["charged"] as const),
    icebreaker: Object.freeze(["superconduct"] as const),
    forgeheart: Object.freeze(["overload", "burgeon"] as const),
    antqueen: Object.freeze(["bloom", "hyperbloom", "burgeon"] as const),
    pharaoh: Object.freeze(["burn", "burgeon"] as const),
});

const EMPTY_REACTIONS: readonly Reaction[] = Object.freeze([]);

/** Base resistance is a stat, not a damage reduction percentage. */
export function mobBaseElementResistance(rarity: number): number {
    const idx = Math.floor(rarity);
    if (!Number.isFinite(idx) || idx <= 0) return MOB_ELEMENT_RESISTANCE[0];
    if (idx >= MOB_ELEMENT_RESISTANCE.length) return MOB_ELEMENT_RESISTANCE[MOB_ELEMENT_RESISTANCE.length - 1];
    return MOB_ELEMENT_RESISTANCE[idx];
}

/** Exclusive resisted element of a mob species (`mobAffinity(kind).element`), or null for physical/dummy targets. */
export function mobExclusiveElement(kind: string | null | undefined): Element | null {
    if (!kind) return null;
    return mobAffinity(kind).element;
}

/** Reactions specifically resisted by a Boss species (empty for non-Boss mobs or dummies). */
export function bossResistantReactions(kind: string | null | undefined): readonly Reaction[] {
    if (!kind || !hasOwn.call(BOSS_REACTION_RESISTANCE, kind)) return EMPTY_REACTIONS;
    return BOSS_REACTION_RESISTANCE[kind];
}

/** Element and Boss reaction matches grant the same bonus, at most once. */
export function hasExclusiveElementResistance(
    kind: string | null | undefined,
    damageElement: Element | null,
    reaction?: Reaction | null,
): boolean {
    if (!kind) return false;
    if (damageElement !== null && mobExclusiveElement(kind) === damageElement) return true;
    if (reaction && bossResistantReactions(kind).includes(reaction)) return true;
    return false;
}

/** Pierce affects only the base. A Super's matching bonus stays at 80 percentage points. */
export function effectiveElementResistance(rarity: number, exclusive: boolean, elementalPierce = 0): number {
    const base = mobBaseElementResistance(rarity);
    const pierce = Number.isFinite(elementalPierce) ? Math.max(0, Math.min(1, elementalPierce)) : 0;
    return base * (1 - pierce) + (exclusive ? 0.5 + base * 0.25 : 0);
}

/** Fraction of elemental damage retained. Above 75% resistance returns diminish, with no immunity. */
export function resistanceDamageMultiplier(resistance: number): number {
    if (resistance < 0) return 1 - resistance / 2;
    if (resistance < 0.75) return 1 - resistance;
    return 1 / (1 + 4 * resistance);
}

/** Player elemental damage against mobs and world training dummies. Physical hits bypass resistance. */
export function elementResistanceMultiplier(
    rarity: number,
    kind: string | null | undefined,
    damageElement: Element | null,
    elementalPierce = 0,
    reaction?: Reaction | null,
): number {
    const exclusive = hasExclusiveElementResistance(kind, damageElement, reaction);
    if (damageElement === null && !exclusive) return 1;
    return resistanceDamageMultiplier(effectiveElementResistance(rarity, exclusive, elementalPierce));
}
