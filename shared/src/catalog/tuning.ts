import type { LocalizedText } from "./i18n";
import { damageRarity, expedition } from "./multipliers";
import type { Rarity } from "./rarity";
import type { BarrelLayerDef, BulletEntityKind, WeaponDef, WeaponId, WeaponRarityDef } from "./weapons";

/** Factors on the values written in weapons.ts, by weapon and by the key of the value (FIELDS). What is not listed stays as it is. */
export type Tuning = { readonly [K in WeaponId]?: Readonly<Record<string, number>> };

/** One step in the record of changes: every value that it changed, with its factor before and after. */
export interface TuneChange {
    readonly at: number;
    readonly by: string;
    readonly values: readonly { readonly kind: WeaponId; readonly key: string; readonly from: number; readonly to: number }[];
}

/** What the server sends to everybody in a Sandbox room, on arrival and after every change (ClientBound.Tuning). */
export interface TuningState {
    readonly tuning: Tuning;
    /** When the values were last written to the disk, or null while they are those of the release. */
    readonly savedAt: number | null;
    /** The latest changes, the newest first. */
    readonly log: readonly TuneChange[];
}

export const TUNE_LOG = 50;
export const TUNE_FACTOR = { min: .05, max: 20 } as const;

export type TuneGroup = "shot" | "gun" | "special";
export type TuneUnit = "" | "s" | "/s" | "°" | "%";

export interface TuneField {
    readonly key: string;
    readonly group: TuneGroup;
    readonly name: LocalizedText;
    readonly unit: TuneUnit;
    /** Only whole numbers: a count. */
    readonly whole?: true;
    /** Limits of the value as weapons.ts has it. */
    readonly min: number;
    readonly max: number;
    /** What one unit of the value in weapons.ts is worth on the screen, for a level 45 tank without talents. */
    readonly shown: number | ((def: WeaponDef, rarity: Rarity) => number);
    readonly read: (def: WeaponDef, rarity: Rarity) => number | undefined;
    readonly write: (def: WeaponDef, change: (value: number) => number) => WeaponDef;
}

/** These strike at once: they have a reach of their own instead of a speed, a life and a size. */
const INSTANT: ReadonlySet<BulletEntityKind> = new Set<BulletEntityKind>(["arc", "beam", "laser", "flames", "lance", "blade"]);
const flies = (def: WeaponDef) => def.kind !== "drone" && !INSTANT.has(def.bulletType!);

type Layer = keyof BarrelLayerDef;
const DAMAGE = 28, PENETRATION = 7.8, RELOAD = .6, SPEED = 500, LIFE = 3, TICK = 1 / 25;
const damage = (def: WeaponDef, rarity: Rarity) => DAMAGE * expedition.damage[damageRarity(def.id, rarity)];
const penetration = (def: WeaponDef, rarity: Rarity) => PENETRATION * expedition.penetration[damageRarity(def.id, rarity)];

const perRarity = (def: WeaponDef, change: (r: WeaponRarityDef) => WeaponRarityDef): WeaponDef => ({ ...def, rarities: def.rarities.map(change) });
const perLayer = (def: WeaponDef, change: (l: BarrelLayerDef) => BarrelLayerDef) => perRarity(def, r => ({ ...r, barrels: r.barrels.map(change) }));

/** A value of the shot, which a drone has too. Without `drones` only what a barrel fires has it. */
function shot(key: Layer, name: LocalizedText, unit: TuneUnit, min: number, max: number, shown: TuneField["shown"],
              { drones = false, has = () => true }: { drones?: boolean; has?: (def: WeaponDef) => boolean } = {}): TuneField {
    return {
        key, group: "shot", name, unit, min, max, shown,
        read: (def, rarity) => {
            const { drone, barrels } = def.rarities[rarity];
            if (!has(def)) return undefined;
            if (drone) return drones ? drone[key as "dmg" | "hp" | "reload"] : undefined;
            return barrels[0]?.[key];
        },
        write: (def, change) => perRarity(def, r => r.drone ? { ...r, drone: { ...r.drone, [key]: change(r.drone[key as "dmg"]) } }
            // The knock of a shot goes by its damage unless it is given: it must not change along with it
            : { ...r, barrels: r.barrels.map(l => ({ ...l, ...(key === "dmg" && { push: l.push ?? l.dmg }), [key]: change(l[key]!) })) }),
    };
}

/** A number that every rarity has for itself, in one of its groups or directly. */
function ofRarity(key: string, name: LocalizedText, unit: TuneUnit, min: number, max: number, shown: TuneField["shown"] = 1, whole?: true): TuneField {
    const [a, b] = key.split(".") as [keyof WeaponRarityDef, string | undefined];
    type Bag = Record<string, number>;
    return {
        key, group: "special", name, unit, min, max, shown, whole,
        read: (def, rarity) => {
            const value = def.rarities[rarity][a];
            return b ? (value as Bag | undefined)?.[b] : value as number | undefined;
        },
        write: (def, change) => perRarity(def, r => ({ ...r, [a]: b ? { ...(r[a] as Bag), [b]: change((r[a] as Bag)[b]) } : change(r[a] as number) })),
    };
}

/** A number in the rules of the weapon itself, one for all rarities or a list with one for each. */
function ofWeapon(key: string, name: LocalizedText, unit: TuneUnit, min: number, max: number, shown: TuneField["shown"] = 1, whole?: true): TuneField {
    const [a, b] = key.split(".") as [keyof WeaponDef, string | undefined];
    type Bag = Record<string, number | readonly number[]>;
    return {
        key, group: "special", name, unit, min, max, shown, whole,
        read: (def, rarity) => {
            const value = b ? (def[a] as Bag | undefined)?.[b] : def[a] as number | undefined;
            return typeof value === "object" ? value[rarity] : value;
        },
        write: (def, change) => {
            const value = b ? (def[a] as Bag)[b] : def[a] as number;
            const next = typeof value === "object" ? value.map(change) : change(value);
            return { ...def, [a]: b ? { ...(def[a] as Bag), [b]: next } : next };
        },
    };
}

const gun = (key: string, name: LocalizedText, unit: TuneUnit, min: number, max: number, shown: TuneField["shown"]): TuneField =>
    ({ ...ofWeapon(`gun.${key}`, name, unit, min, max, shown), group: "gun" });
/** The gun of a minion or a rocket has the damage below times a factor for each rarity. */
const gunDamage: TuneField["shown"] = (def, rarity) => damage(def, rarity) * (def.rarities[rarity].drone?.gunScale ?? def.rarities[rarity].rearDamage ?? 1);

/** Everything that can be tuned, in the order in which it is shown. A weapon has those for which `read` finds a value. */
export const FIELDS: readonly TuneField[] = [
    shot("dmg", { zh: "伤害", en: "Damage" }, "", 0, 50, damage, { drones: true }),
    shot("hp", { zh: "穿透", en: "Penetration" }, "", .01, 50, penetration, { drones: true }),
    shot("reload", { zh: "装填", en: "Reload" }, "s", .2, 60, RELOAD, { drones: true, has: def => def.id !== "orbitblades" }),
    shot("speed", { zh: "弹速", en: "Shot speed" }, "/s", .25, 5, SPEED, { has: flies }),
    { ...ofWeapon("droneSpeed", { zh: "移动速度", en: "Speed" }, "/s", .05, 4, SPEED), group: "shot" },
    shot("life", { zh: "飞行时间", en: "Flight time" }, "s", .02, 2, LIFE, { has: def => flies(def) && !def.net }),
    shot("scatter", { zh: "散布", en: "Spread" }, "°", 0, 20, 10, { has: flies }),
    shot("sizeRatio", { zh: "弹体大小", en: "Shot size" }, "%", .1, 2, 100, { has: def => flies(def) && !def.net }),
    shot("recoil", { zh: "后坐力", en: "Recoil" }, "", 0, 60, 1),
    { ...shot("push", { zh: "击退", en: "Knockback" }, "", 0, 50, 1, { has: flies }),
        read: (def, rarity) => { const l = def.rarities[rarity].barrels[0]; return l && flies(def) && !def.lob ? l.push ?? l.dmg : undefined; },
        write: (def, change) => perLayer(def, l => ({ ...l, push: change(l.push ?? l.dmg) })) },
    { ...ofRarity("drone.count", { zh: "数量", en: "Count" }, "", 1, 12, 1, true), group: "shot" },
    ofWeapon("volley.count", { zh: "每次弹丸数", en: "Pellets" }, "", 1, 10, 1, true),
    ofWeapon("volley.spreadDeg", { zh: "弹丸张角", en: "Spread of the pellets" }, "°", 0, 180),

    gun("dmg", { zh: "副炮伤害", en: "Gun damage" }, "", 0, 50, gunDamage),
    gun("hp", { zh: "副炮穿透", en: "Gun penetration" }, "", .01, 50, penetration),
    gun("reload", { zh: "副炮装填", en: "Gun reload" }, "s", .15, 20, RELOAD),
    gun("speed", { zh: "副炮弹速", en: "Gun shot speed" }, "/s", .05, 5, SPEED),
    gun("life", { zh: "副炮飞行时间", en: "Gun flight time" }, "s", .02, 1, LIFE),
    gun("scatter", { zh: "副炮散布", en: "Gun spread" }, "°", 0, 20, 10),

    ofRarity("special.freezePerHit", { zh: "每次命中冰冻值", en: "Freeze per hit" }, "", 0, 100),
    ofRarity("special.poisonDamageRatio", { zh: "中毒总伤害占直伤", en: "Poison, share of the damage" }, "%", 0, 20, 100),
    ofRarity("special.poisonDurationSec", { zh: "中毒时间", en: "Poison time" }, "s", .2, 20),
    ofWeapon("bounce.times", { zh: "反弹次数", en: "Bounces" }, "", 1, 12, 1, true),
    ofWeapon("bounce.damage", { zh: "每次反弹增伤", en: "Damage per bounce" }, "%", 0, .5, 100),
    ofWeapon("hook.hold", { zh: "钩住时间", en: "Hold" }, "s", 1, 250, TICK, true),
    ofWeapon("hook.other", { zh: "对怪物的拉力", en: "Pull on mobs" }, "", 0, 20),
    ofWeapon("hook.self", { zh: "对自己的拉力", en: "Pull on yourself" }, "", 0, 10),
    ofWeapon("lob.radius", { zh: "爆炸半径", en: "Blast radius" }, "", 20, 1000),
    ofWeapon("lob.falloff", { zh: "边缘减伤", en: "Loss at the edge" }, "%", 0, 1, 100),
    ofWeapon("lob.minRange", { zh: "最近射程", en: "Minimum range" }, "", 0, 1500),
    ofWeapon("growth.size", { zh: "满射程体积倍数", en: "Size at full range" }, "", 1, 4),
    ofWeapon("growth.damage", { zh: "满射程伤害倍数", en: "Damage at full range" }, "", 1, 20),
    ofWeapon("growth.slow", { zh: "减速", en: "Slow" }, "%", 0, .9, 100),
    ofWeapon("growth.slowSec", { zh: "减速时间", en: "Slow time" }, "s", .1, 20),
    ofWeapon("field.radius", { zh: "引力场半径", en: "Field radius" }, "", 20, 600),
    ofWeapon("field.ticks", { zh: "引力场时间", en: "Field time" }, "s", 1, 100, TICK, true),
    ofWeapon("field.pull", { zh: "引力", en: "Pull" }, "", 0, 20),
    ofWeapon("field.slow", { zh: "对坦克减速", en: "Slow on tanks" }, "%", 0, .9, 100),
    ofWeapon("arc.jumps", { zh: "跳跃次数", en: "Jumps" }, "", 1, 6, 1, true),
    ofWeapon("arc.reach", { zh: "跳跃距离", en: "Jump range" }, "", 20, 1500),
    ofWeapon("arc.loss", { zh: "每次跳跃减伤", en: "Loss per jump" }, "%", 0, 1, 100),
    ofWeapon("beam.share", { zh: "每拍治疗", en: "Healing per beat" }, "%", 0, 1, 100),
    ofWeapon("beam.cap", { zh: "每秒治疗上限", en: "Healing cap per second" }, "%", 0, 1, 100),
    ofWeapon("laser.charge", { zh: "蓄力时间", en: "Charge" }, "s", 1, 125, TICK, true),
    ofWeapon("laser.slow", { zh: "蓄力时减速", en: "Slow while charging" }, "%", 0, .95, 100),
    ofWeapon("laser.reach", { zh: "射程", en: "Range" }, "", 50, 4000),
    ofWeapon("laser.width", { zh: "光束宽度", en: "Beam width" }, "", 2, 300),
    ofWeapon("laser.loss", { zh: "每个目标减伤", en: "Loss per target" }, "%", 0, 1, 100),
    ofWeapon("flame.reach", { zh: "射程", en: "Range" }, "", 50, 1500),
    ofWeapon("flame.halfArcDeg", { zh: "扇形半角", en: "Half angle" }, "°", 1, 90),
    ofWeapon("flame.burn", { zh: "点燃占火焰伤害", en: "Fire, share of the flames" }, "%", 0, 10, 100),
    ofWeapon("flame.burnSec", { zh: "点燃时间", en: "Fire time" }, "s", .1, 20),
    ofWeapon("strip.reach", { zh: "射程", en: "Range" }, "", 50, 1500),
    ofWeapon("strip.width", { zh: "宽度", en: "Width" }, "", 2, 400),
    ofWeapon("draw.ticks", { zh: "蓄满时间", en: "Full draw" }, "s", 4, 250, TICK, true),
    ofWeapon("draw.damage", { zh: "蓄满伤害倍数", en: "Damage at full draw" }, "", 1, 20),
    ofWeapon("draw.speed", { zh: "蓄满弹速倍数", en: "Speed at full draw" }, "", 1, 5),
    ofWeapon("draw.pierce", { zh: "最多命中目标", en: "Most targets" }, "", 1, 20, 1, true),
    ofWeapon("net.range", { zh: "射程", en: "Range" }, "", 50, 1800),
    ofWeapon("net.radius", { zh: "网的半径", en: "Net radius" }, "", 20, 600),
    ofWeapon("net.slow", { zh: "减速", en: "Slow" }, "%", 0, .9, 100),
    ofWeapon("net.slowSec", { zh: "减速时间", en: "Slow time" }, "s", .1, 20),
    ofWeapon("blades.count", { zh: "刀刃数量", en: "Blades" }, "", 1, 8, 1, true),
    ofWeapon("blades.radius", { zh: "刀刃半径", en: "Blade radius" }, "", 5, 100),
    ofWeapon("blades.outer", { zh: "展开半径（车身倍数）", en: "Open ring, in hull radii" }, "", 1.5, 12),
    ofWeapon("blades.spin", { zh: "转速", en: "Turns" }, "°", .01, .8, 180 / Math.PI * 25),
    ofWeapon("blades.every", { zh: "命中间隔", en: "Time between hits" }, "s", 2, 100, TICK, true),
    ofWeapon("blades.rest", { zh: "损毁后恢复", en: "Back after breaking" }, "s", 5, 500, TICK, true),
    ofWeapon("beast.speed", { zh: "移动速度", en: "Speed" }, "/s", 1, 60, 25),
    ofWeapon("beast.sight", { zh: "索敌范围", en: "Sight" }, "", 50, 1500),
    ofWeapon("beast.leash", { zh: "离坦克最远", en: "Farthest from the tank" }, "", 220, 2000),
    ofWeapon("beast.bite", { zh: "撕咬间隔", en: "Time between bites" }, "s", 16, 250, TICK, true),
    ofWeapon("beast.hide", { zh: "生命（穿透的倍数）", en: "Health, times the penetration" }, "", .1, 100),
    ofWeapon("plate.halfArcDeg", { zh: "钢板半角", en: "Half arc" }, "°", 5, 90),
    ofRarity("health", { zh: "耐久", en: "Health" }, "", 1, 20000, (_, rarity) => expedition.plate[rarity]),
    ofWeapon("plate.restSec", { zh: "损毁后停用", en: "Gone after breaking" }, "s", .1, 60),
    ofWeapon("plate.delaySec", { zh: "未受击多久后恢复", en: "Recovers after" }, "s", 0, 60),
    ofWeapon("plate.regen", { zh: "每秒恢复", en: "Recovery per second" }, "%", 0, 1, 100),
    ofWeapon("autoTargetRange", { zh: "索敌范围", en: "Targeting range" }, "", 50, 3000),
    ofRarity("bodyDamage", { zh: "撞击伤害", en: "Ramming damage" }, "", 0, 100, (_, rarity) => expedition.damage[rarity]),
    ofRarity("pickupRange", { zh: "拾取距离", en: "Pickup range" }, "", 0, 5000),
    ofRarity("healPercent", { zh: "每秒恢复生命", en: "Health per second" }, "%", 0, 20),
    ofRarity("drumPercent", { zh: "每层装填速度", en: "Reload per stack" }, "%", 0, 10),
    ofRarity("duelPercent", { zh: "增伤和减伤", en: "More and less damage" }, "%", 0, 80),
    ofRarity("fangPercent", { zh: "吸血", en: "Healing from damage" }, "%", 0, 50),
];

const FIELD_BY_KEY = new Map(FIELDS.map(f => [f.key, f]));
export const tuneField = (key: string) => FIELD_BY_KEY.get(key);
/** What this weapon has to tune. A value of 0 cannot be scaled, so it is left out. */
export const tuneFields = (def: WeaponDef) => FIELDS.filter(f => f.read(def, 7));

const shownUnit = ({ shown }: TuneField, def: WeaponDef, rarity: Rarity) => typeof shown === "number" ? shown : shown(def, rarity);
/** The value as a player knows it: damage of a shot, seconds, units per second. */
export const shownValue = (field: TuneField, def: WeaponDef, rarity: Rarity) => (field.read(def, rarity) ?? 0) * shownUnit(field, def, rarity);

const limited = ({ min, max, whole }: TuneField, value: number, factor: number) => {
    const next = Math.min(Math.max(max, value), Math.max(Math.min(min, value), value * factor));
    // Few digits, so that every JS engine gets the same hash
    return whole ? Math.round(next) : Math.round(next * 100000) / 100000;
};

/** The weapon with these factors on its values. */
export function tuned(def: WeaponDef, factors: Readonly<Record<string, number>> = {}): WeaponDef {
    let next: WeaponDef = { ...def };
    for (const [key, factor] of Object.entries(factors)) {
        const field = FIELD_BY_KEY.get(key);
        if (field && factor !== 1 && field.read(def, 7)) next = field.write(next, value => limited(field, value, factor));
    }
    return next;
}

/** What of a file or a message can be used: known weapons and values, with factors within their limits. */
export function cleanTuning(input: unknown, weapon: (id: WeaponId) => WeaponDef | undefined): Tuning {
    const clean: Partial<Record<WeaponId, Record<string, number>>> = {};
    if (!input || typeof input !== "object") return clean;
    for (const [id, factors] of Object.entries(input)) {
        const def = weapon(id as WeaponId);
        if (!def || !factors || typeof factors !== "object") continue;
        for (const [key, factor] of Object.entries(factors as Record<string, unknown>)) {
            if (typeof factor !== "number" || !Number.isFinite(factor) || factor === 1 || !FIELD_BY_KEY.get(key)?.read(def, 7)) continue;
            const rounded = Math.round(Math.max(TUNE_FACTOR.min, Math.min(TUNE_FACTOR.max, factor)) * 10000) / 10000;
            if (rounded !== 1) (clean[def.id] ??= {})[key] = rounded;
        }
    }
    return clean;
}
