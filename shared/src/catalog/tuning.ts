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
const INSTANT: ReadonlySet<BulletEntityKind> = new Set<BulletEntityKind>(["arc", "beam", "laser", "flames", "lance", "blade", "sonic", "wind"]);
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
    shot("life", { zh: "飞行时间", en: "Flight time" }, "s", .02, 2, LIFE, { has: def => flies(def) && !def.net && !def.pin && !def.capacitor && !def.rail && !def.wire && def.exclusive !== "frozensea" && def.exclusive !== "firstforge" && def.exclusive !== "spiral" && def.exclusive !== "anthill" && def.exclusive !== "pyramid" }),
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
    ofWeapon("mobHit.damage", { zh: "打怪伤害倍数", en: "Damage to mobs" }, "", .1, 50),
    ofWeapon("mobHit.targets", { zh: "打怪最多贯穿目标", en: "Most mobs hit" }, "", 1, 20, 1, true),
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
    ofWeapon("pin.range", { zh: "射程", en: "Range" }, "", 50, 2400),
    ofWeapon("pin.delaySec", { zh: "落雷延迟", en: "Strike delay" }, "s", .2, 4),
    ofWeapon("pin.direct", { zh: "标针直伤占比", en: "Pin damage share" }, "%", .01, .95, 100),
    ofWeapon("pin.radius", { zh: "落雷半径", en: "Strike radius" }, "", 20, 500),
    ofWeapon("pin.link", { zh: "电弧距离", en: "Arc reach" }, "", 50, 1000),
    ofWeapon("pin.arc", { zh: "电弧占落雷伤害", en: "Arc share of strike" }, "%", 0, 2, 100),
    ofWeapon("sonic.reach", { zh: "射程", en: "Range" }, "", 50, 1200),
    ofWeapon("sonic.halfArcDeg", { zh: "扇形半角", en: "Half angle" }, "°", 1, 90),
    ofWeapon("sonic.push", { zh: "震退力度", en: "Knockback" }, "", 0, 60),
    ofWeapon("sonic.minTurn", { zh: "最小偏转", en: "Minimum turn" }, "°", 0, 90),
    ofWeapon("sonic.maxTurn", { zh: "最大偏转", en: "Maximum turn" }, "°", 90, 180),
    ofWeapon("wind.reach", { zh: "风道长度", en: "Tunnel length" }, "", 50, 1600),
    ofWeapon("wind.width", { zh: "风道宽度", en: "Tunnel width" }, "", 10, 400),
    ofWeapon("wind.ticks", { zh: "风道时间", en: "Tunnel duration" }, "s", 5, 250, TICK, true),
    ofWeapon("wind.speed", { zh: "友方弹速加成", en: "Friendly shot speed bonus" }, "%", .01, 1, 100),
    ofWeapon("wind.range", { zh: "剩余射程加成", en: "Remaining range bonus" }, "%", .01, 1, 100),
    ofWeapon("wind.slow", { zh: "敌弹减速", en: "Enemy shot slow" }, "%", 0, .9, 100),
    ofWeapon("wind.push", { zh: "顺风推力", en: "Wind force" }, "%", 0, .4, 100),
    ofWeapon("capacitor.range", { zh: "射程", en: "Range" }, "", 50, 2400),
    ofWeapon("capacitor.radius", { zh: "放电半径", en: "Discharge radius" }, "", 20, 600),
    ofWeapon("capacitor.cells", { zh: "充能格数", en: "Charge cells" }, "", 1, 20, 1, true),
    ofWeapon("capacitor.interval", { zh: "命中充能间隔", en: "Hit charge interval" }, "s", 1, 50, TICK),
    ofWeapon("capacitor.selfSec", { zh: "自充间隔", en: "Self-charge interval" }, "s", .1, 10),
    ofWeapon("capacitor.restSec", { zh: "脱战保留时间", en: "Idle retention" }, "s", 1, 60),
    ofWeapon("rail.range", { zh: "射程", en: "Range" }, "", 50, 3000),
    ofWeapon("rail.idle", { zh: "静止倍率", en: "At rest" }, "", .1, 1),
    ofWeapon("rail.cruise", { zh: "满速倍率", en: "At full speed" }, "", 1, 1.5),
    ofWeapon("rail.dash", { zh: "冲刺倍率", en: "Dashing" }, "", 1.5, 3),
    ofWeapon("wire.range", { zh: "射程", en: "Range" }, "", 50, 2400),
    ofWeapon("wire.gap", { zh: "初始间距", en: "Initial gap" }, "", 10, 100),
    ofWeapon("wire.spread", { zh: "最大间距", en: "Maximum gap" }, "", 100, 800),
    ofWeapon("wire.open", { zh: "完全张开距离", en: "Distance to full spread" }, "", 100, 1500),
    ofWeapon("wire.share", { zh: "电线伤害占比", en: "Wire damage share" }, "%", .01, .99, 100),
    ofWeapon("intercept.ticks", { zh: "预判时间", en: "Lookahead" }, "s", 1, 50, TICK, true),
    ofWeapon("plate.halfArcDeg", { zh: "钢板半角", en: "Half arc" }, "°", 5, 90),
    ofRarity("health", { zh: "耐久", en: "Health" }, "", 1, 20000, (_, rarity) => expedition.plate[rarity]),
    ofWeapon("plate.restSec", { zh: "损毁后停用", en: "Gone after breaking" }, "s", .1, 60),
    ofWeapon("plate.delaySec", { zh: "未受击多久后恢复", en: "Recovers after" }, "s", 0, 60),
    ofWeapon("plate.regen", { zh: "每秒恢复", en: "Recovery per second" }, "%", 0, 1, 100),
    ofWeapon("autoTargetRange", { zh: "索敌范围", en: "Targeting range" }, "", 50, 3000),
    ofRarity("bodyDamage", { zh: "撞击伤害", en: "Ramming damage" }, "", 0, 100, (_, rarity) => expedition.damage[rarity] * (expedition.ram?.spikes ?? 1)),
    ofRarity("pickupRange", { zh: "拾取距离", en: "Pickup range" }, "", 0, 5000),
    ofRarity("healPercent", { zh: "每秒恢复生命", en: "Health per second" }, "%", 0, 20),
    ofRarity("drumPercent", { zh: "每层装填速度", en: "Reload per stack" }, "%", 0, 10),
    ofRarity("duelPercent", { zh: "增伤和减伤", en: "More and less damage" }, "%", 0, 80),
    ofRarity("fangPercent", { zh: "吸血", en: "Healing from damage" }, "%", 0, 50),
    ofWeapon("torpedo.range", { zh: "射程", en: "Range" }, "", 50, 3000),
    ofWeapon("torpedo.ignitionSec", { zh: "点火延迟", en: "Ignition delay" }, "s", .04, 2),
    ofWeapon("torpedo.start", { zh: "初始倍率", en: "Initial multiplier" }, "", .1, 1),
    ofWeapon("torpedo.full", { zh: "全速距离", en: "Distance to full speed" }, "", 200, 2400),
    ofWeapon("torpedo.speed", { zh: "最高弹速倍率", en: "Top speed multiplier" }, "", 1, 3),
    ofWeapon("torpedo.power", { zh: "最高伤害与穿透倍率", en: "Peak damage and penetration multiplier" }, "", 1, 4),
    ofWeapon("torpedo.radius", { zh: "爆裂半径", en: "Blast radius" }, "", 20, 500),
    ofWeapon("torpedo.splash", { zh: "爆裂伤害", en: "Splash damage" }, "%", .01, 1, 100),
    ofWeapon("anchor.range", { zh: "射程", en: "Range" }, "", 50, 1600),
    ofWeapon("anchor.duration", { zh: "锚桩持续时间", en: "Anchor lifetime" }, "s", 1, 12),
    ofWeapon("anchor.radius", { zh: "落锚半径", en: "Landing radius" }, "", 20, 300),
    ofWeapon("anchor.slow", { zh: "落锚减速", en: "Landing slow" }, "%", .01, .6, 100),
    ofWeapon("anchor.min", { zh: "最短冰索", en: "Minimum span" }, "", 50, 250),
    ofWeapon("anchor.max", { zh: "最长冰索", en: "Maximum span" }, "", 250, 800),
    ofWeapon("anchor.wireSlow", { zh: "冰索减速", en: "Cable slow" }, "%", .01, .6, 100),
    ofWeapon("anchor.slowSec", { zh: "减速时间", en: "Slow duration" }, "s", .1, 5),
    ofWeapon("anchor.durability", { zh: "冰索耐久倍率", en: "Cable health multiplier" }, "", .1, 10),
    ofWeapon("mine.range", { zh: "抛出距离", en: "Throw distance" }, "", 50, 500),
    ofWeapon("mine.arm", { zh: "启动时间", en: "Arming time" }, "s", .1, 5),
    ofWeapon("mine.duration", { zh: "地雷持续时间", en: "Mine lifetime" }, "s", 1, 60),
    ofWeapon("mine.limit", { zh: "每件地雷上限", en: "Mines per mount" }, "", 1, 12, 1, true),
    ofWeapon("mine.sense", { zh: "感应半径", en: "Trigger radius" }, "", 20, 400),
    ofWeapon("mine.delay", { zh: "引爆延迟", en: "Fuse" }, "s", .1, 2),
    ofWeapon("mine.radius", { zh: "爆炸半径", en: "Blast radius" }, "", 20, 600),
    ofWeapon("mine.chain", { zh: "连锁距离", en: "Chain distance" }, "", 50, 700),
    ofWeapon("mine.interval", { zh: "连锁间隔", en: "Chain interval" }, "s", 1, 25, TICK, true),
    ofWeapon("mine.bonus", { zh: "连锁增伤", en: "Chain bonus" }, "%", .01, 1, 100),
    ofWeapon("mine.cap", { zh: "连锁增伤上限", en: "Maximum chain bonus" }, "%", .01, 2, 100),
    ofWeapon("drill.range", { zh: "射程", en: "Range" }, "", 50, 2400),
    ofWeapon("drill.delaySec", { zh: "破土延迟", en: "Eruption delay" }, "s", .1, 2),
    ofWeapon("drill.radius", { zh: "爆炸半径", en: "Blast radius" }, "", 20, 600),
    ofWeapon("disc.range", { zh: "总行程", en: "Travel distance" }, "", 50, 3000),
    ofWeapon("disc.boost", { zh: "贴墙加速", en: "Wall speed bonus" }, "%", .01, 1, 100),
    ofWeapon("disc.intervalSec", { zh: "同目标命中间隔", en: "Repeat hit interval" }, "s", .04, 2),
    ofWeapon("breaker.range", { zh: "射程", en: "Range" }, "", 50, 2400),
    ofWeapon("breaker.stacks", { zh: "裂纹上限", en: "Maximum cracks" }, "", 1, 10, 1, true),
    ofWeapon("breaker.duration", { zh: "裂纹时间", en: "Crack duration" }, "s", .1, 10),
    ofWeapon("breaker.dp", { zh: "每层怪物减防", en: "Mob DP reduction per stack" }, "%", .001, .25, 100),
    ofWeapon("breaker.tankDp", { zh: "每层坦克减防", en: "Tank DP reduction per stack" }, "%", .001, .2, 100),
    ofWeapon("breaker.hardness", { zh: "每层怪物削硬", en: "Mob hardness reduction per stack" }, "%", .001, .2, 100),
    ofWeapon("breaker.shield", { zh: "对盾伤害倍率", en: "Shield damage multiplier" }, "", 1, 4),
    ofWeapon("breaker.resist", { zh: "对 Boss 和超级怪物的效果", en: "Effect on bosses and Supers" }, "%", .01, 1, 100),
    ofWeapon("fog.radius", { zh: "冷雾半径", en: "Fog radius" }, "", 20, 600),
    ofWeapon("fog.ticks", { zh: "冷雾时间", en: "Fog duration" }, "s", 10, 300, TICK, true),
    ofWeapon("fog.interval", { zh: "伤害间隔", en: "Damage interval" }, "s", 1, 50, TICK, true),
    ofWeapon("fog.freeze", { zh: "每次冰冻值", en: "Freeze per pulse" }, "", 1, 100),
    ofWeapon("fog.drift", { zh: "漂移速度", en: "Drift speed" }, "/s", 1, 200),
    ofWeapon("fog.sight", { zh: "怪物索敌上限", en: "Mob sight limit" }, "", 50, 800),
    ofWeapon("crucible.range", { zh: "满蓄射程", en: "Full range" }, "", 650, 2400),
    ofWeapon("crucible.minRange", { zh: "起始射程", en: "Initial range" }, "", 100, 650),
    ofWeapon("crucible.chargeSec", { zh: "蓄满时间", en: "Time to full charge" }, "s", .5, 8),
    ofWeapon("crucible.minSec", { zh: "最短蓄力时间", en: "Minimum charge time" }, "s", .04, .5),
    ofWeapon("crucible.size", { zh: "满蓄半径倍率", en: "Full radius multiplier" }, "", 1, 4),
    ofWeapon("crucible.power", { zh: "满蓄伤害与穿透倍率", en: "Full damage and penetration multiplier" }, "", 1, 6),
    ofWeapon("crucible.radius", { zh: "熔斑半径", en: "Patch radius" }, "", 20, 400),
    ofWeapon("crucible.duration", { zh: "熔斑时间", en: "Patch duration" }, "s", 1, 10),
    ofWeapon("crucible.intervalSec", { zh: "灼烧间隔", en: "Burn interval" }, "s", .04, 1),
    ofWeapon("crucible.burn", { zh: "灼烧总伤害", en: "Total burn damage" }, "%", .01, 2, 100),
    ofWeapon("split.range", { zh: "最远裂开距离", en: "Maximum split distance" }, "", 300, 2400),
    ofWeapon("split.minRange", { zh: "最近裂开距离", en: "Minimum split distance" }, "", 50, 300),
    ofWeapon("split.blunt", { zh: "钝击伤害", en: "Blunt damage" }, "%", .01, 1, 100),
    ofWeapon("split.frontDeg", { zh: "前向熔片夹角", en: "Forward shard angle" }, "°", 1, 89),
    ofWeapon("split.rearDeg", { zh: "后向熔片夹角", en: "Rear shard angle" }, "°", 91, 179),
    ofWeapon("split.travel", { zh: "熔片射程", en: "Shard range" }, "", 50, 1000),
    ofWeapon("split.speed", { zh: "熔片弹速倍率", en: "Shard speed multiplier" }, "", .5, 4),
    ofWeapon("split.size", { zh: "熔片半径倍率", en: "Shard radius multiplier" }, "", .1, 1),
    ofWeapon("split.limit", { zh: "同目标熔片上限", en: "Shards per target" }, "", 1, 4, 1, true),
    ofWeapon("slab.range", { zh: "投放距离", en: "Drop range" }, "", 100, 1200),
    ofWeapon("slab.delaySec", { zh: "落下延迟", en: "Drop delay" }, "s", .1, 2),
    ofWeapon("slab.length", { zh: "钢坯长度", en: "Slab length" }, "", 50, 500),
    ofWeapon("slab.width", { zh: "钢坯宽度", en: "Slab width" }, "", 10, 150),
    ofWeapon("slab.duration", { zh: "钢坯时间", en: "Slab duration" }, "s", 1, 15),
    ofWeapon("slab.health", { zh: "盾牌耐久占比", en: "Share of plate health" }, "%", .1, 2, 100),
    ofWeapon("slab.limit", { zh: "全车钢坯上限", en: "Slabs per tank" }, "", 1, 4, 1, true),
    ofWeapon("slag.range", { zh: "射程", en: "Range" }, "", 100, 2400),
    ofWeapon("slag.width", { zh: "熔渣带宽度", en: "Trail width" }, "", 10, 250),
    ofWeapon("slag.duration", { zh: "熔渣时间", en: "Trail duration" }, "s", 1, 10),
    ofWeapon("slag.intervalSec", { zh: "伤害间隔", en: "Damage interval" }, "s", .04, 1),
    ofWeapon("slag.damage", { zh: "熔渣总伤害倍率", en: "Total trail damage multiplier" }, "", .1, 5),
    ofWeapon("cinder.range", { zh: "射程", en: "Range" }, "", 100, 2400),
    ofWeapon("cinder.duration", { zh: "余烬时间", en: "Ember duration" }, "s", .1, 10),
    ofWeapon("cinder.radius", { zh: "爆炸半径", en: "Blast radius" }, "", 20, 600),
    ofWeapon("cinder.damage", { zh: "爆炸伤害倍率", en: "Blast damage multiplier" }, "", .1, 6),
    ofWeapon("cinder.limit", { zh: "连锁上限", en: "Chain limit" }, "", 1, 12, 1, true),
    ofWeapon("heat.range", { zh: "射程", en: "Range" }, "", 100, 2400),
    ofWeapon("heat.start", { zh: "起始射速倍率", en: "Starting rate multiplier" }, "", .1, 1),
    ofWeapon("heat.peak", { zh: "最高射速倍率", en: "Peak rate multiplier" }, "", 1, 4),
    ofWeapon("heat.rampSec", { zh: "加速时间", en: "Ramp time" }, "s", .1, 10),
    ofWeapon("heat.fireSec", { zh: "过热时间", en: "Time to overheat" }, "s", .1, 15),
    ofWeapon("heat.lockSec", { zh: "过热停火时间", en: "Overheat lockout" }, "s", .1, 10),
    ofWeapon("heat.coolSec", { zh: "松手冷却时间", en: "Idle cooldown" }, "s", .1, 10),
    ofWeapon("recast.range", { zh: "射程", en: "Range" }, "", 100, 2400),
    ofWeapon("recast.delaySec", { zh: "吸入延迟", en: "Intake delay" }, "s", .04, 3),
    ofWeapon("recast.halfArcDeg", { zh: "吸入半角", en: "Intake half-angle" }, "°", 5, 90),
    ofWeapon("recast.reach", { zh: "吸入距离", en: "Intake range" }, "", 50, 500),
    ofWeapon("recast.limit", { zh: "余料上限", en: "Scrap limit" }, "", 1, 12, 1, true),
    ofWeapon("recast.power", { zh: "吸收穿透倍率", en: "Absorption multiplier" }, "", .1, 6),
    ofWeapon("recast.bonus", { zh: "每颗余料增伤", en: "Damage per scrap" }, "%", .01, 1, 100),
    ofWeapon("recast.size", { zh: "每颗余料增大半径", en: "Radius per scrap" }, "%", .01, .5, 100),
    ofWeapon("recast.lockSec", { zh: "开火后禁吸时间", en: "Intake lockout after firing" }, "s", .1, 6),
    ofWeapon("tide.range", { zh: "最远浪峰距离", en: "Maximum crest range" }, "", 300, 2400),
    ofWeapon("tide.minRange", { zh: "最近浪峰距离", en: "Minimum crest range" }, "", 100, 800),
    ofWeapon("tide.radius", { zh: "回涌半径", en: "Undertow radius" }, "", 40, 500),
    ofWeapon("tide.surge", { zh: "回涌伤害占比", en: "Undertow damage share" }, "%", .1, 3, 100),
    ofWeapon("tide.pull", { zh: "回涌拉力", en: "Undertow pull" }, "", 0, 45),
    ofWeapon("tide.heavy", { zh: "重型目标拉动比例", en: "Heavy target pull share" }, "%", 0, 1, 100),
    ofWeapon("tide.slow", { zh: "减速", en: "Slow" }, "%", 0, .8, 100),
    ofWeapon("tide.slowSec", { zh: "减速时间", en: "Slow duration" }, "s", .1, 6),
    ofWeapon("briar.range", { zh: "射程", en: "Range" }, "", 100, 2000),
    ofWeapon("briar.direct", { zh: "种弹直伤占比", en: "Seed impact share" }, "%", .05, 1.5, 100),
    ofWeapon("briar.radius", { zh: "棘囊半径", en: "Pod radius" }, "", 40, 400),
    ofWeapon("briar.duration", { zh: "棘囊时间", en: "Pod duration" }, "s", .5, 12),
    ofWeapon("briar.intervalSec", { zh: "脉冲间隔", en: "Pulse interval" }, "s", .1, 3),
    ofWeapon("briar.pulse", { zh: "脉冲总伤害占比", en: "Total pulse share" }, "%", .05, 2, 100),
    ofWeapon("briar.burst", { zh: "爆裂范围伤害占比", en: "Burst area share" }, "%", .05, 2, 100),
    ofWeapon("briar.thorns", { zh: "飞棘数量", en: "Thorn count" }, "", 2, 12, 1, true),
    ofWeapon("briar.thornRange", { zh: "飞棘射程", en: "Thorn range" }, "", 60, 800),
    ofWeapon("briar.thornSpeed", { zh: "飞棘弹速倍率", en: "Thorn speed multiplier" }, "", .5, 4),
    ofWeapon("briar.thornShare", { zh: "单棘伤害占比", en: "Damage per thorn" }, "%", .05, 1.5, 100),
    ofWeapon("briar.thornLimit", { zh: "同目标飞棘上限", en: "Thorns per target" }, "", 1, 6, 1, true),
    ofWeapon("briar.limit", { zh: "每件棘囊上限", en: "Pods per mount" }, "", 1, 6, 1, true),
    ofWeapon("fulmin.range", { zh: "射程", en: "Range" }, "", 100, 2400),
    ofWeapon("fulmin.charges", { zh: "强化所需层数", en: "Resonance stacks" }, "", 1, 8, 1, true),
    ofWeapon("fulmin.decaySec", { zh: "蓄霆保留时间", en: "Stack retention" }, "s", 1, 20),
    ofWeapon("fulmin.jumps", { zh: "常态链电跳数", en: "Base chain jumps" }, "", 1, 6, 1, true),
    ofWeapon("fulmin.arcReach", { zh: "常态链电距离", en: "Base chain reach" }, "", 60, 700),
    ofWeapon("fulmin.arcShare", { zh: "常态链电伤害占比", en: "Base chain damage" }, "%", .05, 1.5, 100),
    ofWeapon("fulmin.overcharge", { zh: "强化直伤倍率", en: "Overcharge multiplier" }, "", 1, 4),
    ofWeapon("fulmin.overJumps", { zh: "强化链电跳数", en: "Overcharge jumps" }, "", 1, 8, 1, true),
    ofWeapon("fulmin.overReach", { zh: "强化链电距离", en: "Overcharge chain reach" }, "", 80, 900),
    ofWeapon("fulmin.overArc", { zh: "强化链电伤害占比", en: "Overcharge chain damage" }, "%", .05, 2, 100),
    ofWeapon("fulmin.blastRadius", { zh: "雷震半径", en: "Shockwave radius" }, "", 40, 450),
    ofWeapon("fulmin.blastShare", { zh: "雷震伤害占比", en: "Shockwave damage" }, "%", .05, 2, 100),
    ofWeapon("rime.range", { zh: "最远悬停距离", en: "Maximum apex range" }, "", 200, 1600),
    ofWeapon("rime.minRange", { zh: "最近悬停距离", en: "Minimum apex range" }, "", 80, 600),
    ofWeapon("rime.hoverSec", { zh: "悬停时间", en: "Hover duration" }, "s", .2, 5),
    ofWeapon("rime.tickSec", { zh: "切割间隔", en: "Grind interval" }, "s", .08, 1),
    ofWeapon("rime.grindRadius", { zh: "切割半径", en: "Grind radius" }, "", 40, 320),
    ofWeapon("rime.outShare", { zh: "去程伤害占比", en: "Outbound damage" }, "%", .1, 2, 100),
    ofWeapon("rime.grindShare", { zh: "每次切割伤害占比", en: "Grind tick damage" }, "%", .05, 1.5, 100),
    ofWeapon("rime.returnShare", { zh: "返程伤害占比", en: "Return damage" }, "%", .1, 2, 100),
    ofWeapon("rime.returnSpeed", { zh: "返程弹速倍率", en: "Return speed multiplier" }, "", .8, 3.5),
    ofWeapon("rime.freeze", { zh: "每次切割冰冻值", en: "Freeze per tick" }, "", 1, 60),
    ofWeapon("rime.slow", { zh: "减速", en: "Slow" }, "%", 0, .8, 100),
    ofWeapon("rime.slowSec", { zh: "减速时间", en: "Slow duration" }, "s", .1, 6),
    ofWeapon("flare.range", { zh: "射程", en: "Range" }, "", 200, 2400),
    ofWeapon("flare.auraRadius", { zh: "飞行灼环半径", en: "Aura radius" }, "", 40, 320),
    ofWeapon("flare.auraIntervalSec", { zh: "灼环间隔", en: "Aura interval" }, "s", .08, 1),
    ofWeapon("flare.auraShare", { zh: "灼环伤害占比", en: "Aura tick damage" }, "%", .05, 1, 100),
    ofWeapon("flare.delaySec", { zh: "日冕爆发延迟", en: "Corona eruption delay" }, "s", .1, 2),
    ofWeapon("flare.innerRadius", { zh: "内环半径", en: "Inner band radius" }, "", 40, 320),
    ofWeapon("flare.outerRadius", { zh: "外环爆发半径", en: "Corona blast radius" }, "", 80, 600),
    ofWeapon("flare.novaShare", { zh: "爆发伤害占比", en: "Corona blast damage" }, "%", .1, 3, 100),
    ofWeapon("flare.ringBonus", { zh: "外环带额外增伤", en: "Outer band bonus" }, "%", 0, 1.5, 100),
    ofWeapon("flare.limit", { zh: "每件日冕上限", en: "Coronas per mount" }, "", 1, 4, 1, true),
    ofWeapon("acid.range", { zh: "最远抛射距离", en: "Maximum lob range" }, "", 200, 2000),
    ofWeapon("acid.minRange", { zh: "最近抛射距离", en: "Minimum lob range" }, "", 60, 600),
    ofWeapon("acid.radius", { zh: "酸洼半径", en: "Acid pool radius" }, "", 40, 360),
    ofWeapon("acid.direct", { zh: "落点溅射占比", en: "Splash damage share" }, "%", .05, 1.5, 100),
    ofWeapon("acid.duration", { zh: "酸洼持续时间", en: "Pool duration" }, "s", .5, 10),
    ofWeapon("acid.intervalSec", { zh: "腐蚀间隔", en: "Acid tick interval" }, "s", .1, 2),
    ofWeapon("acid.pool", { zh: "酸洼总伤害占比", en: "Total pool damage share" }, "%", .1, 3, 100),
    ofWeapon("acid.vuln", { zh: "洼内易伤", en: "Pool vulnerability" }, "%", .02, .45, 100),
    ofWeapon("acid.limit", { zh: "每件酸洼上限", en: "Pools per mount" }, "", 1, 3, 1, true),
    ofWeapon("leaf.range", { zh: "射程", en: "Range" }, "", 200, 1800),
    ofWeapon("leaf.span", { zh: "叶片宽度", en: "Leaf span" }, "", 40, 220),
    ofWeapon("leaf.thickness", { zh: "叶片厚度", en: "Leaf thickness" }, "", 16, 100),
    ofWeapon("leaf.sliceIntervalSec", { zh: "切割间隔", en: "Slice interval" }, "s", .1, 1.5),
    ofWeapon("leaf.sliceShare", { zh: "单次切割伤害占比", en: "Damage per slice" }, "%", .1, 2, 100),
    ofWeapon("leaf.maxSlices", { zh: "同目标切割上限", en: "Max slices per target" }, "", 1, 6, 1, true),
    ofWeapon("leaf.guard", { zh: "叶片挡弹耐久", en: "Guard durability" }, "%", .05, 1.5, 100),
    ofWeapon("pheromone.range", { zh: "射程", en: "Range" }, "", 200, 2000),
    ofWeapon("pheromone.duration", { zh: "标记持续时间", en: "Mark duration" }, "s", 1, 15),
    ofWeapon("pheromone.limit", { zh: "全车标记上限", en: "Marked target cap" }, "", 1, 3, 1, true),
    ofWeapon("pheromone.vuln", { zh: "对召唤物易伤", en: "Summon vulnerability" }, "%", .05, .8, 100),
    ofWeapon("pheromone.tankVuln", { zh: "对玩家坦克召唤物易伤", en: "Summon vulnerability (tanks)" }, "%", .05, .5, 100),
    ofWeapon("brood.range", { zh: "最远孵化距离", en: "Maximum egg range" }, "", 200, 1800),
    ofWeapon("brood.minRange", { zh: "最近孵化距离", en: "Minimum egg range" }, "", 60, 600),
    ofWeapon("brood.direct", { zh: "虫卵直击伤害占比", en: "Egg direct damage" }, "%", .05, 1, 100),
    ofWeapon("brood.hatchSec", { zh: "孵化延迟", en: "Hatch delay" }, "s", .08, 2),
    ofWeapon("brood.spawn", { zh: "单卵孵出数量", en: "Ants per egg" }, "", 1, 4, 1, true),
    ofWeapon("brood.limit", { zh: "全车小蚁上限", en: "Max ants per tank" }, "", 1, 8, 1, true),
    ofWeapon("brood.antLifeSec", { zh: "小蚁存活时间", en: "Ant lifetime" }, "s", 1, 6),
    ofWeapon("brood.antSpeed", { zh: "小蚁追击速度", en: "Ant chase speed" }, "/s", 4, 30, 25),
    ofWeapon("brood.sight", { zh: "小蚁索敌范围", en: "Ant chase range" }, "", 200, 1400),
    ofWeapon("brood.biteSec", { zh: "撕咬间隔", en: "Bite interval" }, "s", .1, 2),
    ofWeapon("brood.biteShare", { zh: "单次撕咬伤害占比", en: "Damage per bite" }, "%", .05, 1, 100),
    ofWeapon("brood.maxBites", { zh: "单蚁撕咬上限", en: "Max bites per ant" }, "", 1, 6, 1, true),
    ofWeapon("brood.antHide", { zh: "小蚁耐久倍率", en: "Ant health multiplier" }, "", .5, 8),
    ofWeapon("sundial.range", { zh: "最远放置距离", en: "Maximum placement range" }, "", 300, 2200),
    ofWeapon("sundial.minRange", { zh: "最近放置距离", en: "Minimum placement range" }, "", 80, 700),
    ofWeapon("sundial.direct", { zh: "直击伤害占比", en: "Direct impact share" }, "%", .05, 1.5, 100),
    ofWeapon("sundial.radius", { zh: "光针长度", en: "Light needle radius" }, "", 80, 500),
    ofWeapon("sundial.beamWidth", { zh: "光针宽度", en: "Light needle width" }, "", 10, 80),
    ofWeapon("sundial.sweepSec", { zh: "光针一周时间", en: "Sweep duration" }, "s", .4, 6),
    ofWeapon("sundial.sweep", { zh: "光针伤害占比", en: "Needle sweep share" }, "%", .1, 3, 100),
    ofWeapon("sundial.limit", { zh: "每件日晷上限", en: "Sundials per mount" }, "", 1, 4, 1, true),
    ofWeapon("bandage.range", { zh: "射程", en: "Range" }, "", 150, 2000),
    ofWeapon("bandage.linkRadius", { zh: "缠绕半径", en: "Bind radius" }, "", 80, 600),
    ofWeapon("bandage.breakRange", { zh: "断开距离", en: "Break distance" }, "", 150, 1200),
    ofWeapon("bandage.duration", { zh: "缠绕时间", en: "Bind duration" }, "s", 1, 12),
    ofWeapon("bandage.share", { zh: "分摊比例", en: "Shared damage ratio" }, "%", .05, 1, 100),
    ofWeapon("bandage.maxTargets", { zh: "最多连接目标", en: "Max linked targets" }, "", 2, 4, 1, true),
    ofWeapon("scarab.range", { zh: "射程", en: "Range" }, "", 150, 2000),
    ofWeapon("scarab.direct", { zh: "附着直伤占比", en: "Latch impact share" }, "%", .05, 1.5, 100),
    ofWeapon("scarab.fuseSec", { zh: "爆开延迟", en: "Detonation delay" }, "s", .15, 3),
    ofWeapon("scarab.blastRadius", { zh: "爆开半径", en: "Burst radius" }, "", 40, 320),
    ofWeapon("scarab.burst", { zh: "爆开伤害占比", en: "Burst damage share" }, "%", .1, 2, 100),
    ofWeapon("scarab.hops", { zh: "最多跳转次数", en: "Max hops" }, "", 1, 5, 1, true),
    ofWeapon("scarab.hopRange", { zh: "跳转距离", en: "Hop range" }, "", 80, 700),
    ofWeapon("scarab.hopShare", { zh: "跳转伤害比例", en: "Hop damage ratio" }, "%", .1, 1.5, 100),
    ofWeapon("scarab.hopSpeed", { zh: "跳转弹速倍率", en: "Hop speed multiplier" }, "", .6, 3.5),
    ofWeapon("scarab.limit", { zh: "每件圣甲虫上限", en: "Scarabs per mount" }, "", 1, 8, 1, true),
    ofWeapon("hourglass.range", { zh: "射程", en: "Range" }, "", 150, 2000),
    ofWeapon("hourglass.windowSec", { zh: "记录时间", en: "Record window" }, "s", .5, 6),
    ofWeapon("hourglass.replay", { zh: "重放比例", en: "Replay share" }, "%", .05, 1, 100),
    ofWeapon("hourglass.cap", { zh: "重放封顶倍率", en: "Replay cap multiplier" }, "", .4, 5),
    ofWeapon("hourglass.limit", { zh: "每车同时标记上限", en: "Max marked targets" }, "", 1, 4, 1, true),
    ofWeapon("frostshard.range", { zh: "射程", en: "Range" }, "", 200, 2200),
    ofWeapon("frostshard.shards", { zh: "迸裂冰片数", en: "Shatter shards" }, "", 1, 7, 1, true),
    ofWeapon("frostshard.spreadDeg", { zh: "冰片半角", en: "Shard half-angle" }, "°", 5, 60),
    ofWeapon("frostshard.shardRange", { zh: "冰片射程", en: "Shard range" }, "", 80, 800),
    ofWeapon("frostshard.shardSpeed", { zh: "冰片弹速倍率", en: "Shard speed multiplier" }, "", .6, 3),
    ofWeapon("frostshard.shardShare", { zh: "单枚冰片伤害占比", en: "Shard damage share" }, "%", .05, 1, 100),
    ofWeapon("frostshard.subShards", { zh: "次级迸裂冰片数", en: "Sub-shatter shards" }, "", 1, 6, 1, true),
    ofWeapon("frostshard.subSpreadDeg", { zh: "次级冰片半角", en: "Sub-shard half-angle" }, "°", 5, 60),
    ofWeapon("frostshard.subRange", { zh: "次级冰片射程", en: "Sub-shard range" }, "", 60, 600),
    ofWeapon("frostshard.subShare", { zh: "次级冰片伤害占比", en: "Sub-shard damage share" }, "%", .04, .8, 100),
    ofWeapon("frostshard.slow", { zh: "减速", en: "Slow" }, "%", 0, .7, 100),
    ofWeapon("frostshard.slowSec", { zh: "减速时间", en: "Slow duration" }, "s", .2, 6),
    ofWeapon("frostshard.freeze", { zh: "冰冻值", en: "Freeze" }, "", 2, 60),
    ofWeapon("frostshard.frostbiteSec", { zh: "彻骨持续时间", en: "Frostbite duration" }, "s", 1, 15),
    ofWeapon("voltpulse.range", { zh: "射程", en: "Range" }, "", 200, 2200),
    ofWeapon("voltpulse.zapRadius", { zh: "电击半径", en: "Zap radius" }, "", 60, 460),
    ofWeapon("voltpulse.zapIntervalSec", { zh: "电击间隔", en: "Zap interval" }, "s", .08, 1.5),
    ofWeapon("voltpulse.zapShare", { zh: "电击伤害占比", en: "Zap damage share" }, "%", .05, 1.2, 100),
    ofWeapon("voltpulse.maxTargets", { zh: "单次电击目标数", en: "Max zap targets" }, "", 1, 10, 1, true),
    ofWeapon("pyrocore.range", { zh: "射程", en: "Range" }, "", 200, 2200),
    ofWeapon("pyrocore.startRadius", { zh: "初始核爆半径", en: "Initial blast radius" }, "", 40, 320),
    ofWeapon("pyrocore.maxRadius", { zh: "最大扩散半径", en: "Max expansion radius" }, "", 100, 620),
    ofWeapon("pyrocore.durationSec", { zh: "核爆持续时间", en: "Zone duration" }, "s", 1, 20),
    ofWeapon("pyrocore.intervalSec", { zh: "伤害间隔", en: "Pulse interval" }, "s", .04, 2),
    ofWeapon("pyrocore.directShare", { zh: "引爆伤害占比", en: "Detonation share" }, "%", .1, 2, 100),
    ofWeapon("pyrocore.tickShare", { zh: "单跳持续伤害", en: "Base pulse share" }, "%", .01, 1, 100),
    ofWeapon("pyrocore.rampPerTick", { zh: "每跳递增倍率", en: "Ramp per pulse" }, "%", .01, 1, 100),
    ofWeapon("pyrocore.maxRamp", { zh: "最高递增上限", en: "Max ramp bonus" }, "%", .2, 6, 100),
    ofWeapon("hydrojet.range", { zh: "射程", en: "Range" }, "", 200, 2400),
    ofWeapon("hydrojet.pierce", { zh: "贯穿目标数", en: "Max pierce" }, "", 1, 5, 1, true),
    ofWeapon("hydrojet.splashRadius", { zh: "激溅半径", en: "Splash radius" }, "", 40, 320),
    ofWeapon("hydrojet.splashShare", { zh: "激溅伤害占比", en: "Splash damage share" }, "%", .1, 1.5, 100),
    ofWeapon("hydrojet.trailWidth", { zh: "水带宽度", en: "Water trail width" }, "", 30, 180),
    ofWeapon("hydrojet.trailDurationSec", { zh: "水带持续时间", en: "Water trail duration" }, "s", .5, 8),
    ofWeapon("hydrojet.trailIntervalSec", { zh: "水带伤害间隔", en: "Water trail interval" }, "s", .12, 1.5),
    ofWeapon("hydrojet.trailDamage", { zh: "水带全程伤害", en: "Water trail total share" }, "%", .2, 3, 100),
    ofWeapon("hydrojet.elemVuln", { zh: "全元素易伤", en: "Elemental vulnerability" }, "%", .05, .8, 100),
    ofWeapon("hydrojet.elemVulnSec", { zh: "元素易伤时长", en: "Elemental vuln duration" }, "s", 1, 12),
    ofWeapon("quakeround.range", { zh: "射程", en: "Range" }, "", 200, 2200),
    ofWeapon("quakeround.shieldBonus", { zh: "对护盾额外增伤", en: "Bonus shield damage" }, "%", .05, 1.5, 100),
    ofWeapon("briarneedle.range", { zh: "射程", en: "Range" }, "", 200, 2200),
    ofWeapon("briarneedle.attackRadius", { zh: "藤蔓攻击半径", en: "Vine attack radius" }, "", 80, 520),
    ofWeapon("briarneedle.durationSec", { zh: "藤蔓持续时间", en: "Vine duration" }, "s", 1, 15),
    ofWeapon("briarneedle.intervalSec", { zh: "藤蔓攻击间隔", en: "Vine attack interval" }, "s", .12, 2),
    ofWeapon("briarneedle.directShare", { zh: "命中直伤占比", en: "Direct hit share" }, "%", .1, 1.5, 100),
    ofWeapon("briarneedle.lashShare", { zh: "单次抽击伤害", en: "Vine lash share" }, "%", .08, 1.2, 100),
    ofWeapon("briarneedle.maxTargets", { zh: "同时抽击目标数", en: "Max lash targets" }, "", 1, 8, 1, true),
    ofWeapon("galereaver.range", { zh: "射程", en: "Range" }, "", 200, 2200),
    ofWeapon("galereaver.pullRadius", { zh: "尾流牵引半径", en: "Wake pull radius" }, "", 40, 360),
    ofWeapon("galereaver.pull", { zh: "尾流牵引力", en: "Wake pull" }, "", 2, 40),
    ofWeapon("galereaver.heavy", { zh: "重型目标拉动比例", en: "Heavy pull share" }, "%", 0, 1, 100),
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
