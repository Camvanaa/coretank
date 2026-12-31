import { CORES, type CoreDef, type CoreId } from "./cores";
import { FRENZY } from "./effects";
import { formatStatValue, type LocalizedText } from "./i18n";
import { RARITIES, type Rarity } from "./rarity";
import { highestBarrel, scaleSkill, type Multipliers } from "./multipliers";
import type { WeaponId } from "./weapons";

// Ten stat lines, their side nodes, the independent Dash, Beacon and Overload branches and one small branch per core.

export type TalentLineId =
    | "reload"
    | "penetration"
    | "bulletSpeed"
    | "health"
    | "regeneration"
    | "ramming"
    | "movement"
    | "critical"
    | "elementalPierce"
    | "elementalDamage"
    | "vision";

export const CRITICAL_CHANCE_PER_LEVEL = 0.07;
export const CRITICAL_DAMAGE_PER_LEVEL = 0.16;
export const ELEMENTAL_DAMAGE_PER_LEVEL = 0.08;
export const VISION_PER_LEVEL = 0.03;
const ELEMENTAL_PIERCE = [0, 0.03, 0.07, 0.12, 0.18, 0.25, 0.33, 0.42] as const;

/** Share of a mob's base elemental resistance ignored at `level` of Elemental Pierce. */
export function elementalPierceAt(level: number): number {
    return ELEMENTAL_PIERCE[Math.max(0, Math.min(ELEMENTAL_PIERCE.length - 1, Math.floor(level) || 0))];
}

export const EXPANSION_SLOT = { extra: 1 } as const;
export const BODY_COUNT = { units: 3000, cooldown: 2 } as const;

/** Parameters of the special rules. Percentages are in display units, durations in seconds. */
export interface TalentRules {
    overload: { extra: number };
    expansion: { extra: number };
    edgerunner: typeof FRENZY;
    bodycount: { units: number; cooldown: number };
    dash: { distance: number; duration: number; cooldown: number };
    evasion: { reduction: number; after: number };
    phase: { duration: number };
    pursuit: { angle: number; distance: number };
    momentum: { window: number; refund: number };
    twin: { charges: number };
    beacon: { range: number; regen: number };
    farlight: { range: number };
    vigil: { reduction: number };
    fellowship: { damage: number; mates: number };
    homecoming: { every: number };
    everlight: { every: number };
    hot: { duration: number; reload: number };
    hive: { reload: number };
    hard: { resistance: number };
    gimbal: { recoil: number; aimDeg: number };
    drill: { hardness: number };
    breaker: { damage: number };
    range: { lifetime: number };
    eagle: { vision: number };
    armor: { dp: number };
    stable: { resistance: number };
    lastStand: { below: number; duration: number; dp: number };
    aid: { delay: number };
    recycle: { heal: number };
    cushion: { reduction: number };
    thorns: { reflect: number };
    pickup: { range: number };
    winter: { resistance: number };
    lunge: { duration: number; speed: number };
    agile: { acceleration: number };
    sprint: { delay: number; speed: number };
    dodge: { duration: number; speed: number };
    burst: { delay: number; shots: number; reload: number };
    hold: { delay: number; dp: number };
    mount: { delay: number; reload: number };
    repair: { range: number; regen: number };
    brace: { recoil: number };
    phaseStride: { speed: number };
    resonantBore: { armorIgnore: number };
    maulerOverdrive: { damage: number };
}

export type TalentEffect =
    /** Levels of a line. A line node gives one; a core's speciality can go beyond the seventh. */
    | { readonly kind: "line"; readonly levels: Readonly<Partial<Record<TalentLineId, number>>> }
    | { readonly kind: "rule"; readonly rule: keyof TalentRules; readonly params: Readonly<Record<string, number>> }
    /** Added to the values of one of the core's skills: its `params`, or `cooldownSec`. */
    | { readonly kind: "skill"; readonly skill: "active" | "passive"; readonly add: Readonly<Record<string, number>> };

export interface TalentTreeNode {
    readonly id: string;
    readonly kind: "line" | "side" | "core" | "overload" | "dash" | "beacon";
    /** The line it belongs to or hangs from; null in an independent branch. */
    readonly line: TalentLineId | null;
    /** 1–7 in a line; the level a side node hangs from; position in an independent branch. */
    readonly level: number;
    readonly cost: number;
    /** Only its colour. */
    readonly rarity: Rarity;
    /** Ids of the nodes that must be owned first. */
    readonly requires: readonly string[];
    /** The only core that can buy it; null for shared nodes. */
    readonly core: CoreId | null;
    readonly name: LocalizedText;
    readonly description: LocalizedText;
    readonly effects: readonly TalentEffect[];
}

export interface TalentLineDef {
    readonly id: TalentLineId;
    readonly name: LocalizedText;
    readonly costs: readonly number[];
    readonly label: LocalizedText;
    /** What `levels` levels give together. */
    readonly gain: (levels: number) => string;
    /** Optional custom per-level node description (used when a line has scope rules or paired stats). */
    readonly describe?: (level: number) => LocalizedText;
}

const percent = (ratio: number) => `${formatStatValue(ratio * 100)}%`;
const whole = (ratio: number) => `${Math.round(ratio * 100)}%`;

const STEEP = [1, 2, 3, 4, 5, 6, 7];
const FLAT = [1, 1, 2, 2, 3, 3, 4];
const MEDIUM = [1, 2, 2, 3, 4, 5, 6];
export const HEALTH_GROWTH = 1.11;

export const TALENT_LINES: readonly TalentLineDef[] = [
    {
        id: "reload", name: { zh: "装填", en: "Reload" }, costs: STEEP,
        label: { zh: "装填时间", en: "Reload time" }, gain: n => `−${whole(1 - 0.914 ** n)}`,
    },
    {
        id: "penetration", name: { zh: "穿透", en: "Penetration" }, costs: STEEP,
        label: { zh: "子弹穿透", en: "Bullet penetration" }, gain: n => `+${whole(0.67 * n / 7.8)}`,
    },
    {
        id: "bulletSpeed", name: { zh: "弹速", en: "Bullet Speed" }, costs: FLAT,
        label: { zh: "子弹速度", en: "Bullet speed" }, gain: n => `+${whole(3 * n / 20)}`,
    },
    {
        id: "health", name: { zh: "生命", en: "Health" }, costs: MEDIUM,
        label: { zh: "最大生命", en: "Max health" }, gain: n => `+${whole(HEALTH_GROWTH ** n - 1)}`,
    },
    {
        id: "regeneration", name: { zh: "回复", en: "Regeneration" }, costs: FLAT,
        label: { zh: "每秒多回复最大生命的", en: "Extra max health restored per second:" }, gain: n => percent(0.004 * n),
    },
    {
        id: "ramming", name: { zh: "撞击", en: "Ramming" }, costs: FLAT,
        label: { zh: "基础撞击伤害", en: "Base ramming damage" }, gain: n => `+${whole(n / 5)}`,
    },
    {
        id: "movement", name: { zh: "移速", en: "Movement" }, costs: FLAT,
        label: { zh: "移动速度", en: "Movement speed" }, gain: n => `+${whole(1.07 ** n - 1)}`,
    },
    {
        id: "critical", name: { zh: "暴击", en: "Critical" }, costs: STEEP,
        label: { zh: "物理直击暴击", en: "Physical hit crit" },
        gain: n => `${whole(CRITICAL_CHANCE_PER_LEVEL * n)} / +${whole(CRITICAL_DAMAGE_PER_LEVEL * n)}`,
        describe: level => ({
            zh: `暴击率 +7%、暴击伤害 +16%${level > 1 ? `（累计 ${whole(CRITICAL_CHANCE_PER_LEVEL * level)}、+${whole(CRITICAL_DAMAGE_PER_LEVEL * level)}）` : ""}。仅对怪物和训练假人（含沙盒木桩）的无元素炮管、自动炮塔、物理召唤物直接命中生效，不对玩家坦克、技能、撞击、尖刺、持续伤害、反应生效。`,
            en: `Crit chance +7%, crit damage +16%${level > 1 ? ` (total ${whole(CRITICAL_CHANCE_PER_LEVEL * level)}, +${whole(CRITICAL_DAMAGE_PER_LEVEL * level)})` : ""}. Applies only to direct hits from physical barrels, auto turrets, and physical summons against mobs and training dummies (including Sandbox); not player tanks, skills, ramming, spikes, DoT, or reactions.`,
        }),
    },
    {
        id: "elementalPierce", name: { zh: "元素穿透", en: "Elemental Pierce" }, costs: STEEP,
        label: { zh: "无视怪物基础元素抗性", en: "Ignore mob base elemental resistance" },
        gain: n => whole(elementalPierceAt(n)),
        describe: level => ({
            zh: `无视怪物基础元素抗性 ${whole(elementalPierceAt(level) - elementalPierceAt(level - 1))}${level > 1 ? `（累计 ${whole(elementalPierceAt(level))}）` : ""}。不影响专属抗性；元素反应按触发者计算。仅对怪物和训练假人（含沙盒木桩）生效，不对玩家坦克生效。`,
            en: `Ignores ${whole(elementalPierceAt(level) - elementalPierceAt(level - 1))} of mob base elemental resistance${level > 1 ? ` (total ${whole(elementalPierceAt(level))})` : ""}. Does not affect exclusive resistance; reactions use the triggerer's level. Applies only to mobs and training dummies (including Sandbox), not player tanks.`,
        }),
    },
    {
        id: "elementalDamage", name: { zh: "元素增伤", en: "Elemental Damage" }, costs: MEDIUM,
        label: { zh: "元素伤害", en: "Elemental damage" },
        gain: n => `+${whole(ELEMENTAL_DAMAGE_PER_LEVEL * n)}`,
        describe: level => ({
            zh: `元素伤害 +${whole(ELEMENTAL_DAMAGE_PER_LEVEL)}${level > 1 ? `（累计 +${whole(ELEMENTAL_DAMAGE_PER_LEVEL * level)}）` : ""}。对元素直击、元素持续伤害和你触发的元素反应生效，不影响物理伤害和超导的物理增伤。仅对怪物和训练假人（含沙盒木桩）生效，不对玩家坦克生效。`,
            en: `Elemental damage +${whole(ELEMENTAL_DAMAGE_PER_LEVEL)}${level > 1 ? ` (total +${whole(ELEMENTAL_DAMAGE_PER_LEVEL * level)})` : ""}. Covers elemental hits, elemental damage over time and reactions you trigger, not physical damage or Superconduct's physical bonus. Applies only to mobs and training dummies (including Sandbox), not player tanks.`,
        }),
    },
    {
        id: "vision", name: { zh: "视野", en: "Vision" }, costs: FLAT,
        label: { zh: "视野", en: "Field of view" }, gain: n => `+${whole(VISION_PER_LEVEL * n)}`,
    },
];

/** Fills `{key}`, or `{key%}` for a ratio. */
function fill(text: LocalizedText, values: Readonly<Record<string, number>>): LocalizedText {
    const one = (template: string) => template.replace(/\{(\w+)(%?)\}/g, (_, key: string, ratio: string) =>
        ratio ? percent(values[key]) : key === "duration" ? String(values[key]) : formatStatValue(values[key]));
    return { zh: one(text.zh), en: one(text.en) };
}

const lineNodes = TALENT_LINES.flatMap(({ id, name, costs, label, gain, describe }) => costs.map((cost, i): TalentTreeNode => {
    const level = i + 1;
    const total = level > 1;
    return {
        id: `${id}.${level}`, kind: "line", line: id, level, cost, rarity: i as Rarity, core: null,
        requires: i ? [`${id}.${i}`] : [],
        name: { zh: `${name.zh} ${level} 级`, en: `${name.en} ${level}` },
        description: describe ? describe(level) : {
            zh: `${label.zh} ${gain(1)}${total ? `（累计 ${gain(level)}）` : ""}`,
            en: `${label.en} ${gain(1)}${total ? ` (total ${gain(level)})` : ""}`,
        },
        effects: [{ kind: "line", levels: { [id]: 1 } }],
    };
}));

function side<K extends keyof TalentRules>(
    line: TalentLineId, level: 3 | 5 | 7, cost: number, id: K, name: LocalizedText,
    params: TalentRules[K], description: LocalizedText,
): TalentTreeNode {
    return {
        id, kind: "side", line, level, cost, rarity: (level - 1) as Rarity, core: null, requires: [`${line}.${level}`],
        name, description: fill(description, params), effects: [{ kind: "rule", rule: id, params }],
    };
}

const sideNodes = [
    side("reload", 5, 5, "hot", { zh: "热手", en: "Hot Hands" }, { duration: 3, reload: 15 }, {
        zh: "击杀后 {duration} 秒内装填速度 +{reload}%",
        en: "Reload rate +{reload}% for {duration} s after a kill",
    }),
    side("reload", 7, 6, "hive", { zh: "蜂巢", en: "Hive" }, { reload: 15 }, {
        zh: "无人机舱、自律无人机舱、兽笼和兵工厂的产出速度 +{reload}%",
        en: "Drone Bays, Auto Drone Bays, Beast Cages and Factories produce {reload}% faster",
    }),
    side("penetration", 3, 4, "hard", { zh: "硬弹", en: "Hardened Rounds" }, { resistance: 15 }, {
        zh: "和敌方子弹对撞时，穿透损耗 −{resistance}%",
        en: "Your bullets lose {resistance}% less penetration when they hit enemy bullets",
    }),
    side("penetration", 3, 5, "gimbal", { zh: "炮架", en: "Gimbal" }, { recoil: 50, aimDeg: 15 }, {
        zh: "后坐力 −{recoil}%（对推进器无效），炮管旋转最大角度 +{aimDeg}°（±45° → ±60°）",
        en: "Recoil −{recoil}% (does not affect Thrusters); max barrel rotation +{aimDeg}° (±45° → ±60°)",
    }),
    side("penetration", 5, 5, "drill", { zh: "钻头", en: "Drill" }, { hardness: 25 }, {
        zh: "怪物的硬度对你的子弹减少 {hardness}%",
        en: "Mob hardness counts {hardness}% less against your bullets",
    }),
    side("penetration", 7, 6, "breaker", { zh: "破盾", en: "Shield Breaker" }, { damage: 20 }, {
        zh: "对护盾和力场的伤害 +{damage}%",
        en: "Damage to shields and force fields +{damage}%",
    }),
    side("bulletSpeed", 3, 3, "range", { zh: "远射", en: "Long Shot" }, { lifetime: 10 }, {
        zh: "子弹存在时间 +{lifetime}%",
        en: "Bullets last {lifetime}% longer",
    }),
    side("bulletSpeed", 5, 5, "eagle", { zh: "鹰眼", en: "Eagle Eye" }, { vision: 10 }, {
        zh: "视野 +{vision}%",
        en: "Field of view +{vision}%",
    }),
    side("health", 3, 4, "armor", { zh: "厚甲", en: "Thick Armor" }, { dp: 8 }, {
        zh: "防御点数 +{dp}",
        en: "Defense Points +{dp}",
    }),
    side("health", 5, 5, "stable", { zh: "稳固", en: "Steady" }, { resistance: 25 }, {
        zh: "受到的击退 −{resistance}%",
        en: "Knockback taken −{resistance}%",
    }),
    side("health", 7, 8, "lastStand", { zh: "最后防线", en: "Last Stand" }, { below: 25, duration: 2, dp: 150 }, {
        zh: "每条命一次：生命低于 {below}% 时，{duration} 秒内防御点数 +{dp}",
        en: "Once per life, below {below}% health: Defense Points +{dp} for {duration} s",
    }),
    side("regeneration", 3, 4, "aid", { zh: "急救", en: "First Aid" }, { delay: 22 }, {
        zh: "脱战后的高速回复提前到 {delay} 秒开始（原为 30 秒）",
        en: "Fast regeneration starts {delay} s after the last hit instead of 30 s",
    }),
    side("regeneration", 5, 5, "recycle", { zh: "回收", en: "Salvage" }, { heal: 4 }, {
        zh: "击杀后回复 {heal}% 最大生命",
        en: "A kill restores {heal}% of your max health",
    }),
    side("ramming", 3, 4, "cushion", { zh: "缓冲", en: "Cushion" }, { reduction: 15 }, {
        zh: "撞击时自己受到的伤害 −{reduction}%",
        en: "Damage you take from ramming −{reduction}%",
    }),
    side("ramming", 7, 7, "thorns", { zh: "反刺", en: "Thorns" }, { reflect: 20 }, {
        zh: "被撞击时，反弹 {reflect}% 的撞击伤害",
        en: "Returns {reflect}% of the ramming damage you take",
    }),
    side("movement", 3, 3, "pickup", { zh: "拾荒", en: "Scavenger" }, { range: 50 }, {
        zh: "远征中的拾取距离 +{range}%（150 → 225）",
        en: "Pickup range in the Expedition +{range}% (150 → 225)",
    }),
    side("movement", 5, 5, "winter", { zh: "抗寒", en: "Winterproof" }, { resistance: 20 }, {
        zh: "受到的减速和冰冻效果 −{resistance}%",
        en: "Slowing and freezing effects on you −{resistance}%",
    }),
    side("movement", 7, 6, "lunge", { zh: "突进", en: "Lunge" }, { duration: 2, speed: 20 }, {
        zh: "释放主动技能后 {duration} 秒内移动速度 +{speed}%",
        en: "Movement speed +{speed}% for {duration} s after using your active skill",
    }),
];

const text = (zh: string, en: string): LocalizedText => ({ zh, en });

export function bodyCountThreshold(
    weapons: readonly { kind: WeaponId; rarity: Rarity }[],
    mode: Pick<Multipliers, "damage">,
    units = BODY_COUNT.units,
): number {
    return units * mode.damage[highestBarrel(weapons)];
}

function formatThreshold(n: number): LocalizedText {
    const zh = n >= 10000 ? `${Number((n / 10000).toPrecision(3))} 万` : String(Math.round(n));
    const en = n >= 1e6 ? `${Number((n / 1e6).toPrecision(3))}M` : n >= 1e3 ? `${Number((n / 1e3).toPrecision(3))}k` : String(Math.round(n));
    return { zh, en };
}

const BODY_COUNT_PREFIX = fill(text(
    "对坦克、怪物或训练假人造成累计实际伤害达到门槛时算一次击杀（触发边缘行者、战鼓、回收、热手、乘胜），至少间隔 {cooldown} 秒，冷却中最多存一次。门槛随最高炮管稀有度变化",
    "Dealing cumulative actual damage to tanks, mobs or training dummies counts as a kill (triggers Edgerunner, War Drum, Salvage, Hot Hands, Momentum), at most once every {cooldown} s (stores up to 1 while cooling). Threshold scales with highest gun rarity",
), BODY_COUNT);

const overloadRank = (extra: number, i: number): TalentTreeNode => ({
    id: `overload.${i + 1}`, kind: "overload", line: null, core: null, level: i + 1,
    cost: 3 + i, rarity: (2 + i) as Rarity, requires: i ? [`overload.${i}`] : [],
    name: text(`超限 ${i + 1} 级`, `Overload ${i + 1}`),
    description: text(`火力点最多可超出上限 ${extra}%（向下取整）。每超出 1%，最大生命 −1%。`,
        `Use up to ${extra}% more fire points (rounded down). Each 1% over the cap costs 1% max health.`),
    effects: [{ kind: "rule", rule: "overload", params: { extra } }],
});

export const OVERLOAD_NODES: readonly TalentTreeNode[] = [
    overloadRank(15, 0),
    overloadRank(30, 1),
    {
        id: "expansion", kind: "overload", line: null, core: null, level: 2,
        cost: 7, rarity: 4, requires: ["overload.2"], name: text("扩展槽", "Expansion Slot"),
        description: fill(text(
            "功能件位置 +{extra}（无需实际超限；1、15、30 级为 2、3、4 个）。每种功能件的件数上限不变。",
            "Utility slots +{extra} (no overload needed: 2 / 3 / 4 at Lv 1 / 15 / 30). Per-kind limits are unchanged.",
        ), EXPANSION_SLOT),
        effects: [{ kind: "rule", rule: "expansion", params: EXPANSION_SLOT }],
    },
    overloadRank(50, 2),
    {
        id: "edgerunner", kind: "overload", line: null, core: null, level: 4,
        cost: 8, rarity: 5, requires: ["overload.3"], name: text("边缘行者", "Edgerunner"),
        description: fill(text(
            "超限时每次击杀加 1 层狂热，刷新至 {duration} 秒。每层装填 +{reload}%、移速 +{speed}%。满 {stacks} 层失控：停止自然回复，每秒流失最大生命的 {loss}%，最低至 {floor}%。",
            "Over cap: kills add 1 Frenzy stack and refresh all for {duration}s. Each: +{reload}% reload, +{speed}% speed. At {stacks}: no regen; lose {loss}% max HP/s down to {floor}%.",
        ), FRENZY),
        effects: [{ kind: "rule", rule: "edgerunner", params: FRENZY }],
    },
    {
        id: "bodycount", kind: "overload", line: null, core: null, level: 5,
        cost: 10, rarity: 6, requires: ["edgerunner"], name: text("累计战果", "Body Count"),
        description: {
            zh: `${BODY_COUNT_PREFIX.zh}（远征神话 72.9 万 / 究极 219 万 / 超级 656 万）。`,
            en: `${BODY_COUNT_PREFIX.en} (Expedition Mythic 729k / Ultra 2.19M / Super 6.56M).`,
        },
        effects: [{ kind: "rule", rule: "bodycount", params: BODY_COUNT }],
    },
];

type ColumnRow = readonly [id: keyof TalentRules | "lasting", level: number, cost: number, rarity: number, before: string, name: LocalizedText,
    params: Readonly<Record<string, number>>, description: LocalizedText];

/** An independent column. `level` is the row; a side node hangs from the one it requires in the same row. */
function column(kind: "dash" | "beacon", rows: readonly ColumnRow[]): readonly TalentTreeNode[] {
    return rows.map(([id, level, cost, rarity, before, name, params, description]) => ({
        id, kind, line: null, core: null, level, cost, rarity: rarity as Rarity, requires: before ? [before] : [], name,
        description: fill(description, params), effects: [{ kind: "rule", rule: id === "lasting" ? "phase" : id, params }],
    }));
}

export const DASH_NODES = column("dash", [
    ["dash", 1, 3, 2, "", text("冲刺", "Dash"), { distance: 300, duration: .24, cooldown: 6 }, text(
        "按 Shift 朝移动方向冲刺 {distance}，用时 {duration} 秒，冷却 {cooldown} 秒。没有移动时朝准星冲刺。",
        "Shift dashes {distance} the way you are moving, in {duration} s. Cooldown {cooldown} s. Standing still, you dash towards the cursor.")],
    ["pursuit", 1, 3, 2, "dash", text("追击", "Pursuit"), { angle: 45, distance: 50 }, text(
        "冲刺方向与准星相差不超过 {angle}° 时，冲刺距离 +{distance}%",
        "Dashing within {angle}° of your aim goes {distance}% further")],
    ["evasion", 2, 5, 3, "dash", text("闪避", "Evasion"), { reduction: 50, after: .3 }, text(
        "冲刺期间和结束后 {after} 秒内，受到的伤害 −{reduction}%",
        "Damage taken −{reduction}% while dashing and for {after} s after")],
    ["momentum", 2, 4, 3, "evasion", text("乘胜", "Momentum"), { window: 2, refund: 40 }, text(
        "冲刺后 {window} 秒内每次击杀，冲刺的冷却缩短 {refund}%",
        "Each kill within {window} s of a dash takes {refund}% off its cooldown")],
    ["phase", 3, 7, 4, "evasion", text("相位闪避", "Phase Dash"), { duration: .24 }, text(
        "冲刺开始后 {duration} 秒内处于相位：不受伤害，子弹穿身而过，并清除减益；期间不能造成伤害",
        "Phased for {duration} s from the start of a dash: no damage, bullets pass through and debuffs are cleared; you deal no damage either")],
    ["twin", 3, 6, 4, "phase", text("双重冲刺", "Double Dash"), { charges: 2 }, text(
        "最多储存 {charges} 次冲刺，逐次恢复",
        "Stores up to {charges} dashes, which recharge one after the other")],
    ["lasting", 4, 9, 5, "phase", text("相位延续", "Lasting Phase"), { duration: .48 }, text(
        "冲刺的相位延长到 {duration} 秒，冲刺结束后仍会持续一小段时间",
        "The phase of a dash lasts {duration} s and outlives the dash itself")],
]);

/** Three nodes in a column, with one side node each. Everything in it concerns the squad in the Expedition. */
export const BEACON_NODES = column("beacon", [
    ["beacon", 1, 8, 3, "", text("灯塔", "Beacon"), { range: 600, regen: 1 }, text(
        "小队队友在你周围 {range} 以内时，每秒多回复最大生命的 {regen}%",
        "Squad mates within {range} of you regenerate another {regen}% of their max health per second")],
    ["farlight", 1, 6, 3, "beacon", text("远照", "Far Light"), { range: 900 }, text(
        "灯塔的范围扩大到 {range}",
        "The Beacon reaches {range}")],
    ["vigil", 2, 14, 5, "beacon", text("守望", "Vigil"), { reduction: 12 }, text(
        "灯塔范围内的队友受到的伤害 −{reduction}%",
        "Mates within the Beacon take {reduction}% less damage")],
    ["fellowship", 2, 8, 4, "vigil", text("同行", "Fellowship"), { damage: 4, mates: 3 }, text(
        "灯塔范围内每有一名队友，你造成的伤害 +{damage}%，最多计 {mates} 名",
        "You deal {damage}% more damage for each mate within the Beacon, up to {mates}")],
    ["homecoming", 3, 28, 7, "vigil", text("归航", "Homecoming"), { every: 60 }, text(
        "阵亡的队友可以选择在你身边复活，每 {every} 秒一次",
        "Fallen mates can choose to respawn beside you, once every {every} s")],
    ["everlight", 3, 12, 6, "homecoming", text("长明", "Everlight"), { every: 30 }, text(
        "归航的间隔缩短到 {every} 秒",
        "Homecoming is ready again after {every} s")],
]);

interface SkillBoost {
    readonly name: LocalizedText;
    readonly key: string;
    readonly add: number;
    /** After the skill's name; `{from}` and `{to}` are its value without and with the node. */
    readonly text: LocalizedText;
}

type SpecialRule = {
    [K in keyof TalentRules]: { readonly id: K; readonly params: TalentRules[K]; readonly text: LocalizedText };
}[keyof TalentRules];

interface Speciality {
    readonly name: LocalizedText;
    readonly levels?: Readonly<Partial<Record<TalentLineId, number>>>;
    readonly rule?: SpecialRule;
}

interface CoreBranch {
    readonly active: SkillBoost;
    readonly passive: SkillBoost;
    readonly special: Speciality;
}

const BRANCHES: Readonly<Record<CoreId, CoreBranch>> = {
    phantom: {
        active: {
            name: text("连闪", "Quick Blink"), key: "cooldownSec", add: -2,
            text: text("冷却 {from} → {to} 秒", "cooldown {from} → {to} s"),
        },
        passive: {
            name: text("留影", "Lingering Image"), key: "decoyDurationSec", add: 1,
            text: text("诱饵存在 {from} → {to} 秒", "decoy lasts {from} → {to} s"),
        },
        special: {
            name: text("轻影", "Featherlight"), levels: { movement: 1 },
            rule: { id: "agile", params: { acceleration: 15 }, text: text("加速度 +{acceleration}%", "acceleration +{acceleration}%") },
        },
    },
    lynx: {
        active: {
            name: text("久猎", "Long Hunt"), key: "durationSec", add: 1,
            text: text("持续 {from} → {to} 秒", "lasts {from} → {to} s"),
        },
        passive: {
            name: text("强场", "Stronger Field"), key: "maxForcefield", add: 12,
            text: text("上限 {from} → {to}", "strength {from} → {to}"),
        },
        special: {
            name: text("猎步", "Stalking Pace"), levels: { movement: 1 },
            rule: {
                id: "sprint", params: { delay: 2, speed: 6 },
                text: text("{delay} 秒没开火后再 +{speed}%", "another +{speed}% after {delay} s without firing"),
            },
        },
    },
    crisis: {
        active: {
            name: text("冷却液", "Coolant"), key: "cooldownSec", add: -1,
            text: text("冷却 {from} → {to} 秒", "cooldown {from} → {to} s"),
        },
        passive: {
            name: text("速隐", "Quick Fade"), key: "stealthDelaySec", add: -0.5,
            text: text("进入隐身所需时间 {from} → {to} 秒", "stealth starts after {from} → {to} s"),
        },
        special: { name: text("极限", "Redline"), levels: { reload: 1, penetration: 1 } },
    },
    tick: {
        active: {
            name: text("坚壳", "Hard Pods"), key: "podHealth", add: 10,
            text: text("每个机舱的生命 {from} → {to}", "health of each pod {from} → {to}"),
        },
        passive: {
            name: text("久隐", "Long Cloak"), key: "invisibilitySec", add: 0.5,
            text: text("隐身 {from} → {to} 秒", "invisible for {from} → {to} s"),
        },
        special: {
            name: text("应激", "Adrenaline"),
            rule: {
                id: "dodge", params: { duration: 1.5, speed: 20 },
                text: text("受伤后 {duration} 秒内移动速度 +{speed}%", "Movement speed +{speed}% for {duration} s after taking damage"),
            },
        },
    },
    leech: {
        active: {
            name: text("持久", "Endurance"), key: "durationSec", add: 0.5,
            text: text("持续 {from} → {to} 秒", "lasts {from} → {to} s"),
        },
        passive: {
            name: text("深汲", "Deep Siphon"), key: "lifestealRatio", add: 0.01,
            text: text("治疗量占武器伤害的 {from%} → {to%}", "heals {from%} → {to%} of your weapon damage"),
        },
        special: { name: text("厚血", "Thick Blood"), levels: { health: 2 } },
    },
    mars: {
        active: {
            name: text("加固", "Reinforced Turret"), key: "turretHealth", add: 20,
            text: text("炮台生命 {from} → {to}", "turret health {from} → {to}"),
        },
        passive: {
            name: text("远望", "Long Watch"), key: "range", add: 150,
            text: text("射程 {from} → {to}", "range {from} → {to}"),
        },
        special: {
            name: text("爆发", "Burst"),
            rule: {
                id: "burst", params: { delay: 2, shots: 3, reload: 40 },
                text: text("停火 {delay} 秒后，前 {shots} 发的装填速度 +{reload}%", "Reload rate +{reload}% for the first {shots} shots after {delay} s without firing"),
            },
        },
    },
    typhon: {
        active: {
            name: text("余波", "Aftershock"), key: "empSec", add: 0.5,
            text: text("电磁脉冲 {from} → {to} 秒", "EMP lasts {from} → {to} s"),
        },
        passive: {
            name: text("厚盾", "Thicker Shield"), key: "maxShield", add: 10,
            text: text("耐久 {from} → {to}", "strength {from} → {to}"),
        },
        special: {
            name: text("坚守", "Hold Fast"),
            rule: {
                id: "hold", params: { delay: 1, dp: 25 },
                text: text("{delay} 秒没移动后防御点数 +{dp}，移动后失效", "Defense Points +{dp} after {delay} s without moving, until you move"),
            },
        },
    },
    pathfinder: {
        active: {
            name: text("紧盯", "Fixed Gaze"), key: "trackSec", add: 1,
            text: text("效果持续 {from} → {to} 秒", "tracks for {from} → {to} s"),
        },
        passive: {
            name: text("警觉", "Alert"), key: "minAttackerRange", add: -100,
            text: text("触发距离 {from} → {to}", "triggers beyond {from} → {to}"),
        },
        special: {
            name: text("架炮", "Set Up"),
            rule: {
                id: "mount", params: { delay: 1, reload: 12 },
                text: text("{delay} 秒没移动后装填速度 +{reload}%", "Reload rate +{reload}% after {delay} s without moving"),
            },
        },
    },
    mender: {
        active: {
            name: text("扩散", "Wide Pulse"), key: "pulseRadius", add: 100,
            text: text("治疗半径 {from} → {to}", "healing radius {from} → {to}"),
        },
        passive: {
            name: text("强心", "Strong Heart"), key: "reviveHealthRatio", add: 0.1,
            text: text("复活时的生命 {from%} → {to%}", "revives you with {from%} → {to%} health"),
        },
        special: {
            name: text("战地维修", "Field Repair"), levels: { regeneration: 1 },
            rule: {
                id: "repair", params: { range: 600, regen: 20 },
                text: text("{range} 以内有队友时，双方基础回复 +{regen}%", "with a teammate within {range}, both of you regenerate {regen}% faster"),
            },
        },
    },
    shell: {
        active: {
            name: text("重爆", "Bigger Blast"), key: "blastRadius", add: 40,
            text: text("爆炸半径 {from} → {to}", "blast radius {from} → {to}"),
        },
        passive: {
            name: text("厚板", "Thick Plates"), key: "plateHealth", add: 10,
            text: text("每块护盾板的生命 {from} → {to}", "health of each plate {from} → {to}"),
        },
        special: { name: text("攻城锤", "Battering Ram"), levels: { health: 2, ramming: 3, regeneration: 1 } },
    },
    ammit: {
        active: {
            name: text("贪食", "Voracious"), key: "durationSec", add: 1,
            text: text("持续 {from} → {to} 秒", "lasts {from} → {to} s"),
        },
        passive: {
            name: text("远视", "Far Sight"), key: "range", add: 100,
            text: text("射程 {from} → {to}", "range {from} → {to}"),
        },
        special: { name: text("巨兽", "Behemoth"), levels: { health: 2, ramming: 1, regeneration: 1 } },
    },
    bagliore: {
        active: {
            name: text("远投", "Long Throw"), key: "maxDeployRange", add: 200,
            text: text("最远抛出距离 {from} → {to}", "maximum throw {from} → {to}"),
        },
        passive: {
            name: text("速蓄", "Quick Charge"), key: "chargeIntervalSec", add: -0.1,
            text: text("每层所需时间 {from} → {to} 秒", "a stack takes {from} → {to} s"),
        },
        special: {
            name: text("弹道", "Ballistics"), levels: { bulletSpeed: 1 },
            rule: { id: "brace", params: { recoil: -25 }, text: text("后坐力 {recoil}%", "recoil {recoil}%") },
        },
    },
    ravana: {
        active: {
            name: text("双相", "Dual Phase"), key: "cooldownSec", add: -1,
            text: text("冷却 {from} → {to} 秒", "cooldown {from} → {to} s"),
        },
        passive: {
            name: text("坚炉", "Iron Core"), key: "cooldownTrimSec", add: 0.8,
            text: text("缩短充能 {from} → {to} 秒", "trims {from} → {to} s"),
        },
        special: {
            name: text("流步", "Phase Stride"), levels: { movement: 1 },
            rule: { id: "phaseStride", params: { speed: 15 }, text: text("相位期间额外加速 +{speed}%", "+{speed}% extra speed while Phased") },
        },
    },
    behemoth: {
        active: {
            name: text("快架", "Quick Siege"), key: "cooldownSec", add: -1,
            text: text("冷却 {from} → {to} 秒", "cooldown {from} → {to} s"),
        },
        passive: {
            name: text("重甲座", "Armored Mount"), key: "mobileRecoilReduction", add: 0.15,
            text: text("移动形态后坐力减免 {from%} → {to%}", "mobile recoil reduction {from%} → {to%}"),
        },
        special: { name: text("重校准", "Heavy Calibration"), levels: { penetration: 1, bulletSpeed: 1 } },
    },
    siren: {
        active: {
            name: text("扩域", "Wide Blizzard"), key: "stormRadius", add: 50,
            text: text("暴风雪半径 {from} → {to}", "blizzard radius {from} → {to}"),
        },
        passive: {
            name: text("霜华", "Frost Prism"), key: "damagePerStack", add: 0.02,
            text: text("每层增伤 {from%} → {to%}", "damage per stack {from%} → {to%}"),
        },
        special: { name: text("极寒", "Absolute Zero"), levels: { elementalDamage: 2, reload: 1 } },
    },
    scorpion: {
        active: {
            name: text("远袭", "Far Ambush"), key: "acquireRange", add: 200,
            text: text("突袭索敌距离 {from} → {to}", "ambush range {from} → {to}"),
        },
        passive: {
            name: text("深蚀", "Deep Venom"), key: "exposeDamageBonus", add: 0.06,
            text: text("弱点增伤 {from%} → {to%}", "weakness damage {from%} → {to%}"),
        },
        special: { name: text("影牙", "Shadow Fang"), levels: { movement: 1, critical: 1 } },
    },
    nuo: {
        active: {
            name: text("长链", "Long Link"), key: "durationSec", add: 1.5,
            text: text("持续 {from} → {to} 秒", "lasts {from} → {to} s"),
        },
        passive: {
            name: text("满弦", "Full Chord"), key: "reloadBonus", add: 0.04,
            text: text("常驻装填加成 {from%} → {to%}", "reload bonus {from%} → {to%}"),
        },
        special: { name: text("迅捷火控", "Swift FCS"), levels: { reload: 1, movement: 1 } },
    },
    condor: {
        active: {
            name: text("天籁", "Celestial Echo"), key: "durationSec", add: 1,
            text: text("持续 {from} → {to} 秒", "lasts {from} → {to} s"),
        },
        passive: {
            name: text("回响甲", "Echo Plates"), key: "breakHealRatio", add: 0.03,
            text: text("破甲回复 {from%} → {to%}", "plate-break heal {from%} → {to%}"),
        },
        special: {
            name: text("谐振穿甲", "Resonant Bore"), levels: { reload: 1, penetration: 1 },
            rule: { id: "resonantBore", params: { armorIgnore: 8 }, text: text("音波共鸣额外无视 {armorIgnore}% 防御与硬度", "Sonic Resonance ignores +{armorIgnore}% extra DP & hardness") },
        },
    },
    mauler: {
        active: {
            name: text("深渊引力", "Abyssal Pull"), key: "fieldDurationSec", add: 1,
            text: text("黑光力场持续 {from} → {to} 秒", "Dark-Light Field lasts {from} → {to} s"),
        },
        passive: {
            name: text("淬火消解", "Quenched Purge"), key: "eraseRatio", add: 0.15,
            text: text("时滞池消解比例 {from%} → {to%}", "purges {from%} → {to%} of delayed pool"),
        },
        special: {
            name: text("重锤超限", "Mauler Overdrive"), levels: { health: 2, ramming: 2 },
            rule: { id: "maulerOverdrive", params: { damage: 10 }, text: text("造成的伤害 +{damage}%", "damage dealt +{damage}%") },
        },
    },
};

/** `cooldownSec` stands beside a skill's `params`; the nodes treat them alike. */
function skillValue(skill: CoreDef["activeSkill"] | CoreDef["passiveSkill"], key: string): number {
    const value = key === "cooldownSec" ? skill.cooldownSec : skill.params[key];
    if (value === undefined) throw new Error(`${skill.id} has no ${key}`);
    return value;
}

function boost(core: CoreDef, skill: "active" | "passive", mode?: Multipliers, level = 1): TalentTreeNode {
    const def = BRANCHES[core.id][skill];
    const base = skill === "active" ? core.activeSkill : core.passiveSkill;
    const from = skillValue(base, def.key);
    const scale = (value: number) => mode ? scaleSkill({ params: { [def.key]: value } }, mode, level, 0).params[def.key] : value;
    const words = fill(def.text, { from: scale(from), to: scale(from + def.add) });
    const active = skill === "active";
    return {
        id: `${core.id}.${skill}`, kind: "core", line: null, level: active ? 1 : 2, cost: active ? 3 : 4,
        rarity: active ? 3 : 5, core: core.id, requires: active ? [] : [`${core.id}.active`],
        name: def.name, description: { zh: `「${base.name.zh}」${words.zh}`, en: `${base.name.en}: ${words.en}` },
        effects: [{ kind: "skill", skill, add: { [def.key]: def.add } }],
    };
}

export function talentDescription(
    node: TalentTreeNode,
    core: CoreDef,
    level: number,
    mode: Multipliers,
    weapons?: readonly { kind: WeaponId; rarity: Rarity }[],
): LocalizedText {
    if (node.id === "bodycount" && weapons !== undefined) {
        const rarity = highestBarrel(weapons);
        const amount = formatThreshold(bodyCountThreshold(weapons, mode));
        const tier = RARITIES[rarity].name;
        return {
            zh: `${BODY_COUNT_PREFIX.zh}；当前配装（${tier.zh}）需 ${amount.zh} 伤害。`,
            en: `${BODY_COUNT_PREFIX.en}; current loadout (${tier.en}): ${amount.en} damage.`,
        };
    }
    const skill = node.effects.find(effect => effect.kind === "skill");
    return skill ? boost(core, skill.skill, mode, level).description : node.description;
}

function speciality(core: CoreDef): TalentTreeNode {
    const { name, levels, rule } = BRANCHES[core.id].special;
    const parts = TALENT_LINES.flatMap(({ id, label, gain }) => {
        const n = levels?.[id];
        if (!n) return [];
        const value = gain(n);
        return [{ zh: `${label.zh} ${value}`, en: `${label.en} ${value}` }];
    });
    if (rule) parts.push(fill(rule.text, rule.params));
    return {
        id: `${core.id}.special`, kind: "core", line: null, level: 3, cost: 8, rarity: 7, core: core.id,
        requires: [`${core.id}.active`], name,
        description: { zh: parts.map(p => p.zh).join("；"), en: parts.map(p => p.en).join("; ") },
        effects: [
            ...(levels ? [{ kind: "line" as const, levels }] : []),
            ...(rule ? [{ kind: "rule" as const, rule: rule.id, params: rule.params }] : []),
        ],
    };
}

/** Every node comes after the nodes it requires. */
export const TALENT_TREE: readonly TalentTreeNode[] = [
    ...lineNodes,
    ...sideNodes,
    ...DASH_NODES,
    ...BEACON_NODES,
    ...OVERLOAD_NODES,
    ...CORES.flatMap(core => [boost(core, "active"), boost(core, "passive"), speciality(core)]),
];

const BY_ID: ReadonlyMap<string, TalentTreeNode> = new Map(TALENT_TREE.map(node => [node.id, node]));

export function talentTreeNode(id: string): TalentTreeNode | undefined {
    return BY_ID.get(id);
}

/** Shared nodes and the core's own branch. */
export function talentTreeFor(core: CoreId): TalentTreeNode[] {
    return TALENT_TREE.filter(node => node.core === null || node.core === core);
}

/** `story` is what the chapters have added (`CoreUnit.storyPoints`). */
export function talentPointsAtLevel(level: number, story = 0): number {
    return 2 * level + story;
}

export function talentCost(ids: Iterable<string>): number {
    let cost = 0;
    for (const id of ids) cost += BY_ID.get(id)?.cost ?? 0;
    return cost;
}

export type TalentSetError = "UNKNOWN" | "DUPLICATE" | "WRONG_CORE" | "MISSING_REQUIREMENT" | "TOO_EXPENSIVE";

/** What is wrong with a set of owned nodes, or null. */
export function checkTalentSet(ids: readonly string[], core: CoreId, level: number, story = 0): TalentSetError | null {
    const owned = new Set(ids);
    if (owned.size !== ids.length) return "DUPLICATE";
    for (const id of ids) {
        const node = BY_ID.get(id);
        if (!node) return "UNKNOWN";
        if (node.core !== null && node.core !== core) return "WRONG_CORE";
        if (!node.requires.every(r => owned.has(r))) return "MISSING_REQUIREMENT";
    }
    return talentCost(ids) > talentPointsAtLevel(level, story) ? "TOO_EXPENSIVE" : null;
}

/** The nodes still missing up to and including `id`, in the order to buy them. */
export function talentPath(owned: readonly string[], id: string): string[] {
    const path: string[] = [];
    const visit = (next: string) => {
        if (owned.includes(next) || path.includes(next)) return;
        BY_ID.get(next)?.requires.forEach(visit);
        path.push(next);
    };
    visit(id);
    return path;
}

/** `id` and every owned node that depends on it: what removing it takes away. */
export function talentDependants(owned: readonly string[], id: string): string[] {
    if (!owned.includes(id)) return [];
    const gone = new Set([id]);
    for (const node of TALENT_TREE) {
        if (owned.includes(node.id) && node.requires.some(r => gone.has(r))) gone.add(node.id);
    }
    return [...gone];
}

/** The set after buying `id` with everything it requires; null when the core or its points do not allow it. */
export function buyTalent(owned: readonly string[], id: string, core: CoreId, level: number, story = 0): string[] | null {
    const next = [...owned, ...talentPath(owned, id)];
    return checkTalentSet(next, core, level, story) ? null : next;
}

/** The set after removing `id` and everything that depends on it. */
export function removeTalent(owned: readonly string[], id: string): string[] {
    const gone = talentDependants(owned, id);
    return owned.filter(o => !gone.includes(o));
}

export interface TalentEffects {
    /** Levels in each line, specialities included. */
    readonly lines: Readonly<Record<TalentLineId, number>>;
    readonly rules: Readonly<Partial<TalentRules>>;
    /** To add to the values of the core's skills. */
    readonly active: Readonly<Record<string, number>>;
    readonly passive: Readonly<Record<string, number>>;
}

export function talentEffects(ids: Iterable<string>): TalentEffects {
    const lines: Record<TalentLineId, number> = {
        reload: 0, penetration: 0, bulletSpeed: 0, health: 0, regeneration: 0, ramming: 0, movement: 0,
        critical: 0, elementalPierce: 0, elementalDamage: 0, vision: 0,
    };
    const rules: Partial<Record<keyof TalentRules, Readonly<Record<string, number>>>> = {};
    const skills: Record<"active" | "passive", Record<string, number>> = { active: {}, passive: {} };
    for (const id of ids) {
        for (const effect of BY_ID.get(id)?.effects ?? []) {
            if (effect.kind === "line") {
                for (const { id: line } of TALENT_LINES) lines[line] += effect.levels[line] ?? 0;
            } else if (effect.kind === "rule") {
                if (effect.rule === "overload" && (rules.overload?.extra ?? 0) >= effect.params.extra) continue;
                if (effect.rule === "phase" && (rules.phase?.duration ?? 0) >= effect.params.duration) continue;
                rules[effect.rule] = effect.params;
            } else {
                Object.assign(skills[effect.skill], effect.add);
            }
        }
    }
    return { lines, rules: rules as Partial<TalentRules>, ...skills };
}

/** A skill with what `TalentEffects.active` or `.passive` adds to its values. */
export function boostSkill<T extends { readonly cooldownSec?: number; readonly params: Readonly<Record<string, number>> }>(
    skill: T, add: Readonly<Record<string, number>>,
): T {
    const params = { ...skill.params };
    let { cooldownSec } = skill;
    for (const [key, by] of Object.entries(add)) {
        if (key === "cooldownSec") cooldownSec = (cooldownSec ?? 0) + by;
        else params[key] += by;
    }
    return { ...skill, params, cooldownSec };
}

const list = (ids: string) => ids.trim().split(/\s+/);

// The talents of the templates, in an order a growing core could buy them. Each list costs exactly the 90 points of
// level 45; line breaks are roughly levels 10, 20, 30 and 40. `core.` stands for the core's own branch.
const BULLET = list(`
    reload.1 penetration.1 health.1 movement.1 reload.2 penetration.2 bulletSpeed.1 reload.3 penetration.3 health.2 bulletSpeed.2 movement.2
    reload.4 penetration.4 core.active movement.3 bulletSpeed.3 reload.5
    penetration.5 reload.6 penetration.6 bulletSpeed.4
    movement.4 core.passive reload.7 penetration.7
    bulletSpeed.5 movement.5 regeneration.1
`);

const BALANCED = list(`
    reload.1 penetration.1 health.1 movement.1 regeneration.1 reload.2 penetration.2 health.2 reload.3 penetration.3 bulletSpeed.1 ramming.1
    health.3 reload.4 penetration.4 core.active movement.2 bulletSpeed.2 regeneration.2 health.4 ramming.2
    armor reload.5 penetration.5 bulletSpeed.3 movement.3
    core.passive core.special regeneration.3 reload.6
    penetration.6 bulletSpeed.4
`);

const RAMMER = list(`
    ramming.1 health.1 reload.1 movement.1 penetration.1 health.2 ramming.2 movement.2 ramming.3 health.3 cushion
    movement.3 core.active health.4 ramming.4 movement.4 regeneration.1 regeneration.2
    health.5 core.special ramming.5 movement.5
    regeneration.3 health.6 ramming.6 movement.6 health.7
    ramming.7 movement.7 regeneration.4 regeneration.5 regeneration.6 bulletSpeed.1 stable
`);

const TEMPLATE_TALENTS: Readonly<Record<CoreId, readonly string[]>> = {
    phantom: [...BULLET, "hot"],
    lynx: [...BULLET, "hot"],
    crisis: list(`
        reload.1 penetration.1 health.1 movement.1 reload.2 penetration.2 bulletSpeed.1 reload.3 penetration.3 core.active
        health.2 bulletSpeed.2 movement.2 reload.4 penetration.4 bulletSpeed.3
        core.special reload.5 penetration.5 movement.3 bulletSpeed.4 health.3
        reload.6 penetration.6 reload.7
        penetration.7 bulletSpeed.5 eagle
    `),
    tick: [...BALANCED, "hot"],
    leech: [...BALANCED, "hot"],
    mars: [...BALANCED, "drill"],
    typhon: [...BALANCED, "range", "movement.4"],
    pathfinder: [...BULLET, "eagle"],
    mender: [...BALANCED, "regeneration.4", "regeneration.5"],
    shell: RAMMER,
    ammit: [...BALANCED, "range", "ramming.3"],
    bagliore: list(`
        reload.1 penetration.1 health.1 bulletSpeed.1 reload.2 penetration.2 movement.1 reload.3 penetration.3 health.2 bulletSpeed.2 movement.2
        core.active reload.4 penetration.4 bulletSpeed.3 core.passive movement.3
        reload.5 penetration.5 bulletSpeed.4 reload.6
        penetration.6 movement.4 bulletSpeed.5 reload.7
        penetration.7 bulletSpeed.6 regeneration.1 eagle
    `),
    ravana: [...BALANCED, "hot"],
    behemoth: [...BALANCED, "drill"],
    siren: [...BALANCED, "hot"],
    scorpion: [...BULLET, "hot"],
    nuo: [...BALANCED, "hot"],
    condor: [...BULLET, "hot"],
    mauler: RAMMER,
};

/** The talents of a core's template (`CoreDef.template`). */
export function templateTalents(core: CoreId): string[] {
    return TEMPLATE_TALENTS[core].map(id => id.replace(/^core\./, `${core}.`));
}

const STAT_LINES: readonly (TalentLineId | null)[] = [
    "regeneration", "health", "ramming", "bulletSpeed", "penetration", null, "reload", "movement",
];

/**
 * Nodes for a build from before the tree: its eight stats and its talents. What does not fit in the points of `level`
 * is dropped, the dearest levels first.
 */
export function talentsFromStats(core: CoreId, stats: readonly number[], talents: readonly string[] = [], level = 45): string[] {
    const budget = talentPointsAtLevel(level);
    let owned = STAT_LINES.flatMap((line, i) =>
        lineNodes.filter(n => n.line === line && n.level <= stats[i]).map(n => n.id));
    while (talentCost(owned) > budget) {
        const last = owned.filter(id => talentDependants(owned, id).length === 1)
            .reduce((a, b) => talentCost([b]) > talentCost([a]) ? b : a);
        owned = owned.filter(id => id !== last);
    }
    const special = `${core}.special`, beyond = talentEffects([special]).lines;
    const extra = STAT_LINES.some((line, i) => line && stats[i] > 7 && beyond[line]) ? [special, ...talents] : talents;
    for (const id of extra) if (BY_ID.has(id)) owned = buyTalent(owned, id, core, level) ?? owned;
    return owned;
}
