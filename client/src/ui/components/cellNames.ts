import {
    CORE_BY_ID,
    WEAPON_BY_ID,
    type CircuitDef,
    type CoreId,
    type WeaponId,
} from "../../../../shared/src";
import { getCatalogLocale, localizeText } from "../../i18n";

export interface CellNameOverride {
    readonly zh?: string;
    readonly en?: string;
}

/**
 * Compact names used strictly inside square item cells (`.ct-cell-lbl`).
 * Tooltips, details, search, aria-label, copy/paste text, and shared catalogs keep full names.
 */
export const WEAPON_CELL_NAMES: Readonly<Partial<Record<WeaponId, CellNameOverride>>> = {
    autodrone: { zh: "自律机舱", en: "Auto Drones" },
    trapper: { zh: "陷阱炮", en: "Trapper" },
    rocket: { zh: "火箭炮", en: "Rocket" },
    nanobots: { zh: "纳米机", en: "Nano Bots" },
    frostshard: { zh: "凛晶炮" },
    hydrojet: { zh: "急流炮" },
    quakeround: { zh: "重锤炮" },
    destroyer: { en: "Heavy Cannon" },
    streamliner: { en: "Stream Liner" },
    boomerang: { en: "Return Blade" },
    snowcannon: { en: "Snow Cannon" },
    flamethrower: { en: "Flame Thrower" },
    lightningrod: { en: "Shock Rod" },
    capacitorgun: { en: "Charge Gun" },
    interceptor: { en: "Guard Turret" },
    minelayer: { en: "Mine Layer" },
    splitcore: { en: "Split Core" },
    overheater: { en: "Over Heat" },
    tidelance: { en: "Tide Lance" },
    briarburst: { en: "Briar Burst" },
    fulminator: { en: "Storm Bolt" },
    rimewheel: { en: "Rime Wheel" },
    leafblade: { en: "Leaf Blade" },
    pheromone: { en: "Scent Gun" },
    hourglass: { en: "Hour Glass" },
};

export const CORE_CELL_NAMES: Readonly<Partial<Record<CoreId, CellNameOverride>>> = {
    pathfinder: { en: "Path Finder" },
};

export const CIRCUIT_CELL_NAMES: Readonly<Record<string, CellNameOverride>> = {
    // travel
    "short-teleport-bolt": { en: "Short Blink" },
    "displacement-field": { en: "Shift Field" },

    // polymorph
    "random-morph-field": { en: "Wild Morph" },

    // field
    "shielding-field": { en: "Shield Field" },
    "stillness-field": { en: "Still Field" },
    "buoyancy-field": { en: "Float Field" },
    "shot-gravity-field": { en: "Shot Pull" },
    "lightning-shift-field": { en: "Shock Shift" },
    "transmutation-field": { en: "Shape Field" },
    "glittering-field": { en: "Glint Field" },

    // weather
    thundercloud: { en: "Thunder Cloud" },

    // large
    "giant-holy-bomb": { zh: "巨型圣弹", en: "Giant Holy" },
    earthquake: { en: "Quake" },
    destruction: { en: "Destroy" },
    detonator: { en: "Igniter" },
    "giant-black-hole": { en: "Giant Black" },
    "giant-white-hole": { en: "Giant White" },
    "ultimate-black-hole": { en: "Ultra Black" },
    "ultimate-white-hole": { en: "Ultra White" },

    // multicast
    "quadruple-cast": { en: "Quad Cast" },
    "quadruple-scatter": { en: "Quad Scatter" },
    "front-back-formation": { en: "Front & Back" },
    "bifurcated-formation": { en: "Fork Form" },
    "three-way-formation": { en: "3-Way Form" },
    "trifurcated-formation": { en: "3-Fork Form" },
    "pentagon-formation": { en: "5-Way Form" },
    "hexagon-formation": { en: "6-Way Form" },

    // copy
    "copy-next-two": { en: "Copy Next 2" },
    "copy-modifiers": { en: "Copy Mods" },
    "copy-projectiles": { en: "Copy Shots" },
    "copy-deployed": { en: "Copy Deploy" },
    "copy-neighbor": { en: "Copy Other" },
    "copy-random-thrice": { zh: "随复三次", en: "Copy 1 ×3" },
    "copy-three-random": { zh: "随复三项", en: "Copy 3 Any" },

    // trigger
    "add-hit-trigger": { zh: "命中触发", en: "Hit Trigger" },
    "add-timer-trigger": { zh: "定时触发", en: "Timer Trigger" },
    "add-expiration-trigger": { zh: "消亡触发", en: "Expire Trigger" },

    // condition
    "condition-low-health": { zh: "低生命", en: "If Low HP" },
    "condition-enemies": { zh: "敌人数", en: "If Foes" },
    "condition-projectiles": { zh: "弹体数", en: "If Shots" },
    "condition-every-other": { zh: "隔次", en: "Every Other" },
    "condition-otherwise": { zh: "否则", en: "Else" },
    "condition-endpoint": { zh: "终点", en: "End If" },

    // volley
    "front-back-volley": { en: "Line Volley" },
    "bifurcated-volley": { en: "Fork Volley" },
    "three-way-volley": { en: "3-Way Volley" },
    "trifurcated-volley": { en: "3-Fork Volley" },
    "four-way-volley": { en: "4-Way Volley" },
    "five-way-volley": { en: "5-Way Volley" },
    "six-way-volley": { en: "6-Way Volley" },

    // tempo
    "reduce-recharge": { en: "Fast Reload" },
    "fixed-recharge": { en: "Fixed Reload" },
    "mana-to-damage": { zh: "魔换伤害" },

    // random & placement
    "random-projectile": { en: "Random Shot" },
    "random-deployed": { en: "Random Deploy" },
    "long-distance-cast": { en: "Far Cast" },
    "teleporting-cast": { en: "Blink Cast" },

    // damage & flight
    bloodlust: { en: "Blood Lust" },
    "merit-to-power": { zh: "战功增伤" },
    "accelerating-shot": { en: "Faster Shot" },
    "decelerating-shot": { en: "Slower Shot" },
    knockback: { en: "Knock Back" },

    // homing & path
    "short-range-homing": { en: "Near Homing" },
    "accelerative-homing": { en: "Pause Homing" },
    "auto-aim": { en: "Auto Aim" },
    boomerang: { en: "Return Shot" },
    "anti-homing": { en: "Anti Homing" },
    "slithering-path": { en: "Snake Path" },
    "ping-pong-path": { en: "Ping Pong" },
    "eight-way-path": { en: "8-Way Path" },
    "horizontal-path": { en: "Flat Path" },
    "fly-upwards": { en: "Fly Up" },
    "fly-downwards": { en: "Fly Down" },
    "wall-avoidance": { en: "Avoid Wall" },

    // bounce & copies
    "explosive-bounce": { en: "Blast Bounce" },
    "lightning-bounce": { en: "Shock Bounce" },
    "four-way-light-bounce": { zh: "反弹四光", en: "4-Way Bounce" },
    "upward-clones": { en: "Up Clones" },
    "downward-clones": { en: "Down Clones" },

    // secondary
    "sawblade-orbit": { en: "Saw Orbit" },
    "sideways-fireballs": { en: "Side Fireball" },
    "lightning-thrower": { en: "Shock Thrower" },
    "lightning-curse": { en: "Shock Curse" },
    "eight-way-bombs": { en: "8-Way Bombs" },
    "five-bomb-volley": { en: "5-Bomb Volley" },
    firecrackers: { en: "Fire Cracker" },
    "explosive-shot": { en: "Blast Shot" },
    "remove-explosion": { en: "No Blast" },
    "projectile-shield": { en: "Shot Shield" },

    // convert
    "shots-to-rockets": { zh: "变火箭", en: "To Rockets" },
    "shots-to-sawblades": { zh: "变圆锯", en: "To Saws" },
    "shots-to-cross-blasts": { zh: "变十字爆", en: "To Cross" },
    "shots-to-black-holes": { zh: "变黑洞", en: "To Black Hole" },
    "shots-to-nukes": { zh: "变核弹", en: "To Nukes" },
    "shots-to-acid": { zh: "变酸洼", en: "To Acid" },

    // status
    "lightning-charge": { en: "Shock Charge" },
    "lightning-arc": { en: "Shock Arc" },
    "weaken-direct": { zh: "弱直击", en: "Weak Direct" },
    "weaken-explosives": { zh: "弱爆炸", en: "Weak Blast" },
    "weaken-lightning": { zh: "弱雷电", en: "Weak Shock" },
    "weaken-ramming": { zh: "弱撞击", en: "Weak Ram" },
    "blast-on-lightning": { en: "Shock Blast" },
    "mega-blast-on-frost": { zh: "冰冻巨爆", en: "Mega Frost" },
    "mega-blast-on-lightning": { zh: "雷电巨爆", en: "Mega Shock" },

    // trail & misc
    "gunpowder-trail": { en: "Powder Trail" },
    light: { en: "Shot Light" },
    "wingman-drone": { en: "Wing Drone" },
};

export function weaponCellName(kind: WeaponId): string {
    const locale = getCatalogLocale();
    const short = WEAPON_CELL_NAMES[kind]?.[locale];
    if (short) return short;
    const def = WEAPON_BY_ID[kind];
    return def ? localizeText(def.name) : kind;
}

export function circuitCellName(def: CircuitDef): string {
    const locale = getCatalogLocale();
    return CIRCUIT_CELL_NAMES[def.id]?.[locale] ?? localizeText(def.name);
}

export function coreCellName(id: CoreId): string {
    const locale = getCatalogLocale();
    const short = CORE_CELL_NAMES[id]?.[locale];
    if (short) return short;
    const def = CORE_BY_ID[id];
    return def ? localizeText(def.name) : id;
}
