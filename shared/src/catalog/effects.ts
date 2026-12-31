import type { LocalizedText } from "./i18n";

export type EffectKind = "buff" | "debuff";

export type EffectStackingRule =
    | "refresh"
    | "max"
    | "add"
    | "stack"
    | "none"
    | "extend"
    | "accumulate"
    | "independent";

export type EffectId =
    | "stealth"
    | "invisibility"
    | "speed"
    | "damage_boost"
    | "defense"
    | "phase"
    | "shieldbreaker"
    | "hunter"
    | "blind"
    | "levitate"
    | "lockdown"
    | "suppression"
    | "emp"
    | "slow"
    | "freeze"
    | "rust"
    | "poison"
    | "track"
    | "deathmark"
    | "frenzy"
    | "jammed"
    | "silence"
    | "cracked"
    | "ember"
    | "elem_vuln"
    | "frostbite";

export const FRENZY = { stacks: 5, duration: 10, reload: 4, speed: 2, loss: 1, floor: 10 } as const;

export interface EffectDef {
    readonly id: EffectId;
    readonly kind: EffectKind;
    readonly stacking: EffectStackingRule;
    /** Default duration in seconds, or null when duration is always supplied by the source / until death. */
    readonly defaultDurationSec: number | null;
    readonly maxDurationSec?: number;
    readonly immunitySec?: number;
    readonly maxStacks?: number;
    readonly iconKey: string;
    readonly name: LocalizedText;
    readonly description: LocalizedText;
    readonly params?: Readonly<Record<string, number>>;
}

export const EFFECTS: readonly EffectDef[] = [
    {
        id: "stealth",
        kind: "buff",
        stacking: "refresh",
        defaultDurationSec: null,
        iconKey: "effect_stealth",
        name: { zh: "隐身", en: "Stealth" },
        description: {
            zh: "敌人只能看到 15% 不透明度轮廓；不出现在小地图和领先箭头上；自动瞄准需在 150 单位内才能锁定。",
            en: "Enemies see only a 15% opacity outline; hidden from minimap and leader arrow; auto-aim can only lock within 150 units.",
        },
        params: { opacity: 0.15, autoAimRevealRange: 150 },
    },
    {
        id: "invisibility",
        kind: "buff",
        stacking: "refresh",
        defaultDurationSec: null,
        iconKey: "effect_invisibility",
        name: { zh: "光学隐身", en: "Invisibility" },
        description: {
            zh: "与敌人相距超过 350 单位时完全不可见（弹体照常可见）；350 单位以内同隐身且不透明度为 20%。",
            en: "Completely hidden from enemies beyond 350 units (projectiles remain visible); within 350 units behaves like Stealth at 20% opacity.",
        },
        params: { hideRange: 350, nearOpacity: 0.2, autoAimRevealRange: 150 },
    },
    {
        id: "speed",
        kind: "buff",
        stacking: "max",
        defaultDurationSec: null,
        iconKey: "effect_speed",
        name: { zh: "加速", en: "Speed Boost" },
        description: {
            zh: "按比例提高移动速度，多个来源取最大值。",
            en: "Increases movement speed by a percentage; multiple sources take the highest bonus.",
        },
    },
    {
        id: "damage_boost",
        kind: "buff",
        stacking: "add",
        defaultDurationSec: null,
        iconKey: "effect_damage_boost",
        name: { zh: "增伤", en: "Damage Boost" },
        description: {
            zh: "按比例提高造成的伤害，多个来源相加。",
            en: "Increases outgoing damage by a percentage; multiple sources stack additively.",
        },
    },
    {
        id: "defense",
        kind: "buff",
        stacking: "add",
        defaultDurationSec: null,
        iconKey: "effect_defense",
        name: { zh: "防御", en: "Defense" },
        description: {
            zh: "增加防御点数，多个来源相加，减伤按 防御点 / (100 + 防御点) 计算。",
            en: "Adds Defense Points stacking additively across sources; damage reduction is DP / (100 + DP).",
        },
    },
    {
        id: "phase",
        kind: "buff",
        stacking: "refresh",
        defaultDurationSec: null,
        iconKey: "effect_phase",
        name: { zh: "相位", en: "Phase" },
        description: {
            zh: "不受伤害，获得时清除减益并在期间免疫；敌方弹体穿身而过；自己也不能造成伤害。",
            en: "Immune to damage and debuffs (cleanses existing debuffs on entry); enemy projectiles pass through, and you cannot deal damage.",
        },
        params: { cleansesDebuffs: 1, immuneDebuffs: 1 },
    },
    {
        id: "shieldbreaker",
        kind: "buff",
        stacking: "refresh",
        defaultDurationSec: null,
        iconKey: "effect_shieldbreaker",
        name: { zh: "破盾", en: "Shieldbreaker" },
        description: {
            zh: "你的弹体穿透敌方护盾并无视力场减伤。",
            en: "Your projectiles pierce enemy shields and ignore Forcefield damage reduction.",
        },
    },
    {
        id: "hunter",
        kind: "buff",
        stacking: "stack",
        defaultDurationSec: null,
        maxStacks: 6,
        iconKey: "effect_hunter",
        name: { zh: "猎手", en: "Hunter" },
        description: {
            zh: "每层提供 +5% 伤害和 +3% 移速，最多叠 6 层，持续到阵亡。",
            en: "Grants +5% damage and +3% movement speed per stack, up to 6 stacks, lasting until death.",
        },
        params: { damagePerStack: 0.05, speedPerStack: 0.03, untilDeath: 1 },
    },
    {
        id: "blind",
        kind: "debuff",
        stacking: "refresh",
        defaultDurationSec: 3,
        maxDurationSec: 4,
        immunitySec: 2,
        iconKey: "effect_blind",
        name: { zh: "致盲", en: "Blind" },
        description: {
            zh: "视野半径缩到 450 单位，看不到他人的名字和血条，小地图清空，自动瞄准无法锁定新目标。单次最长 4 秒，结束后免疫 2 秒。",
            en: "Shrinks vision radius to 450 units, hides names/health bars and minimap, and stops auto-aim from locking new targets. Max 4s, then 2s immunity.",
        },
        params: { visionRadius: 450 },
    },
    {
        id: "levitate",
        kind: "debuff",
        stacking: "none",
        defaultDurationSec: 1.2,
        maxDurationSec: 1.5,
        immunitySec: 4,
        iconKey: "effect_levitate",
        name: { zh: "悬浮", en: "Levitate" },
        description: {
            zh: "不能移动、开火或释放技能，车身显示放大 1.15 倍。不叠加，最长 1.5 秒，结束后免疫 4 秒。",
            en: "Disables movement, firing, and skills while scaling body display to 1.15x. Does not stack; max 1.5s, then 4s immunity.",
        },
        params: { visualScale: 1.15 },
    },
    {
        id: "lockdown",
        kind: "debuff",
        stacking: "extend",
        defaultDurationSec: 1,
        maxDurationSec: 3,
        immunitySec: 2,
        iconKey: "effect_lockdown",
        name: { zh: "定身", en: "Lockdown" },
        description: {
            zh: "移动输入无效，但仍可转向和开火。时长可累加至最多 3 秒，结束后免疫 2 秒。",
            en: "Prevents movement while still allowing aiming and firing. Duration extends up to 3s max, then 2s immunity.",
        },
    },
    {
        id: "suppression",
        kind: "debuff",
        stacking: "max",
        defaultDurationSec: 4,
        iconKey: "effect_suppression",
        name: { zh: "压制", en: "Suppression" },
        description: {
            zh: "按比例降低造成的伤害，多个来源取最大值。",
            en: "Reduces outgoing damage by a percentage; multiple sources take the strongest penalty.",
        },
    },
    {
        id: "emp",
        kind: "debuff",
        stacking: "refresh",
        defaultDurationSec: 4,
        iconKey: "effect_emp",
        name: { zh: "电磁脉冲", en: "EMP" },
        description: {
            zh: "无法释放主动技能，切换类技能强制切回默认形态，条件被动不触发，常驻护盾与力场暂停回复。",
            en: "Blocks active skills, forces toggle skills back to default mode, disables triggered passives, and pauses passive shield/forcefield regen.",
        },
    },
    {
        id: "slow",
        kind: "debuff",
        stacking: "add",
        defaultDurationSec: 2,
        iconKey: "effect_slow",
        name: { zh: "减速", en: "Slowdown" },
        description: {
            zh: "按比例降低移动速度，多个来源相加，总计上限 −60%。",
            en: "Reduces movement speed by a percentage; stacks additively up to -60%.",
        },
        params: { maxReduction: 0.6 },
    },
    {
        id: "freeze",
        kind: "debuff",
        stacking: "accumulate",
        defaultDurationSec: 3,
        immunitySec: 3,
        iconKey: "effect_freeze",
        name: { zh: "冰冻", en: "Freeze" },
        description: {
            zh: "冰冻值 0–100，每点减速 0.3%；满 100 后冻结 3 秒（移速 −40%、受伤 +20%），随后清零并免疫 3 秒；1 秒未受击后每秒衰减 20。",
            en: "Accumulates 0–100 frost (-0.3% speed per point). At 100, freezes for 3s (-40% speed, +20% damage taken), then clears with 3s immunity. Decays 20/s after 1s out of frost hits.",
        },
        params: {
            maxPoints: 100,
            slowPerPoint: 0.003,
            frozenDurationSec: 3,
            frozenSlow: 0.4,
            frozenVulnerability: 0.2,
            decayDelaySec: 1,
            decayPerSec: 20,
        },
    },
    {
        id: "rust",
        kind: "debuff",
        stacking: "add",
        defaultDurationSec: 3,
        iconKey: "effect_rust",
        name: { zh: "锈蚀", en: "Rust" },
        description: {
            zh: "按比例降低生命回复速度，多个来源相加，上限 −100%。",
            en: "Reduces health regeneration by a percentage; stacks additively up to -100%.",
        },
        params: { maxReduction: 1.0 },
    },
    {
        id: "poison",
        kind: "debuff",
        stacking: "independent",
        defaultDurationSec: 3,
        iconKey: "effect_poison",
        name: { zh: "中毒", en: "Poison" },
        description: {
            zh: "每层独立在 3 秒内平均造成固定总伤害，无视坦克防御点数、护盾和力场，受易伤影响；玩家对怪物与大世界训练假人造成的中毒受其有效防御点数减免。",
            en: "Each stack independently deals fixed damage evenly over 3s, ignoring tank Defense Points, shields, and Forcefield (affected by vulnerability); player poison against mobs and world training dummies is mitigated by their effective Defense Points.",
        },
        params: { ignoresDefense: 1, ignoresShields: 1, ignoresForcefield: 1 },
    },
    {
        id: "track",
        kind: "debuff",
        stacking: "max",
        defaultDurationSec: 6,
        iconKey: "effect_track",
        name: { zh: "追踪", en: "Track" },
        description: {
            zh: "提高目标受到的伤害，同来源取最大值，与其他易伤相加。",
            en: "Increases damage taken by the target; takes max among Track sources and adds with other vulnerability sources.",
        },
    },
    {
        id: "deathmark",
        kind: "debuff",
        stacking: "max",
        defaultDurationSec: 5,
        iconKey: "effect_deathmark",
        name: { zh: "死亡标记", en: "Deathmark" },
        description: {
            zh: "提高目标受到的伤害，同来源取最大值，与其他易伤相加。",
            en: "Increases damage taken by the target; takes max among Deathmark sources and adds with other vulnerability sources.",
        },
    },
    {
        id: "frenzy",
        kind: "buff",
        stacking: "stack",
        defaultDurationSec: FRENZY.duration,
        maxStacks: FRENZY.stacks,
        iconKey: "effect_frenzy",
        name: { zh: "狂热", en: "Frenzy" },
        description: {
            zh: "每层装填速度 +4%、移速 +2%。5 层时失控，停止自然回复，每秒流失最大生命的 1%，最低降至 10%。",
            en: "Each stack grants +4% reload rate and +2% speed. At 5 stacks you lose control: no regeneration, and 1% max health lost per second down to 10%.",
        },
        params: FRENZY,
    },
    {
        id: "jammed", kind: "debuff", stacking: "refresh", defaultDurationSec: null, iconKey: "effect_jammed",
        name: { zh: "干扰", en: "Jammed" },
        description: { zh: "自动武器无法锁定，无人机和自动炮塔减速 40%。可手动开火。",
            en: "Automatic weapons lose lock. Drones and auto turrets slow by 40%. You can still fire manually." },
    },
    {
        id: "silence", kind: "debuff", stacking: "refresh", defaultDurationSec: null, iconKey: "effect_silence",
        name: { zh: "静默", en: "Silenced" },
        description: { zh: "无法使用主动技能和冲刺，武器和被动技能照常生效。",
            en: "Active skills and dashes are disabled. Weapons and passives still work." },
    },
    {
        id: "cracked", kind: "debuff", stacking: "stack", defaultDurationSec: null, iconKey: "effect_cracked",
        name: { zh: "裂纹", en: "Cracked" },
        description: { zh: "按百分比降低有效防御点数和怪物的硬度。破甲炮命中会叠加层数并刷新时间。",
            en: "Reduces effective Defense Points and mob hardness by a percentage. Sunder hits add stacks and refresh the duration." },
    },
    {
        id: "ember", kind: "debuff", stacking: "refresh", defaultDurationSec: null, iconKey: "effect_ember",
        name: { zh: "余烬", en: "Embers" },
        description: { zh: "被击毁时爆炸，伤害周围敌人并传递余烬。",
            en: "Explodes on death, damaging nearby enemies and spreading embers." },
    },
    {
        id: "elem_vuln", kind: "debuff", stacking: "max", defaultDurationSec: 4, iconKey: "effect_elem_vuln",
        name: { zh: "元素易伤", en: "Elemental Vulnerability" },
        description: {
            zh: "提高目标受到的所有元素伤害与元素反应伤害（不对物理伤害生效），同效果取最高值。",
            en: "Increases all elemental and elemental reaction damage taken (non-physical only); takes the highest active value.",
        },
    },
    {
        id: "frostbite", kind: "debuff", stacking: "refresh", defaultDurationSec: 6, iconKey: "effect_frostbite",
        name: { zh: "彻骨", en: "Frostbite" },
        description: {
            zh: "剥夺目标的一切冰冻免疫，无视原生免冻特性、首领/超级怪免控与解冻后的免疫窗口。",
            en: "Strips all Freeze immunity from the target, bypassing innate freeze immunity, Boss/Super resistance, and post-freeze immunity windows.",
        },
    },
] as const;

export const EFFECT_BY_ID: Readonly<Record<EffectId, EffectDef>> = Object.fromEntries(
    EFFECTS.map((e) => [e.id, e])
) as Readonly<Record<EffectId, EffectDef>>;
