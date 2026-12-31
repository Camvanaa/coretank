import { REACTIONS } from "./affinities";
import type { LocalizedText } from "./i18n";

export type KeywordId =
    | "freeze"
    | "poison"
    | "slow"
    | "emp"
    | "shieldbreaker"
    | "phase"
    | "invisibility"
    | "stealth"
    | "levitate"
    | "blind"
    | "lockdown"
    | "suppression"
    | "rust"
    | "frenzy"
    | "hunter"
    | "track"
    | "deathmark"
    | "elem_vuln"
    | "frostbite"
    | "cracked"
    | "ember"
    | "jammed"
    | "silence"
    | "forcefield"
    | "dp"
    | "hardness"
    | "vuln"
    | "shield"
    | "blunt"
    | "elem_pierce"
    | "unstoppable"
    | "wear"
    | "rx_vaporize"
    | "rx_melt"
    | "rx_overload"
    | "rx_superconduct"
    | "rx_charged"
    | "rx_freeze"
    | "rx_shatter"
    | "rx_swirl"
    | "rx_crystal"
    | "rx_burn"
    | "rx_quicken"
    | "rx_aggravate"
    | "rx_spread"
    | "rx_bloom"
    | "rx_hyperbloom"
    | "rx_burgeon"
    | "bloom_core";

export interface KeywordDef {
    readonly id: KeywordId;
    readonly name: LocalizedText;
    readonly color: string;
    readonly description: LocalizedText;
    readonly zhAliases: readonly string[];
    readonly enAliases: readonly string[];
    /** Optional contextual guard returning false to reject compound false positives. */
    readonly zhGuard?: (text: string, start: number, end: number) => boolean;
    readonly enGuard?: (text: string, start: number, end: number) => boolean;
}

const isWordChar = (ch: string | undefined): boolean => !!ch && /[A-Za-z0-9_]/.test(ch);

export const KEYWORDS: readonly KeywordDef[] = [
    // --- Status Effects ---
    {
        id: "freeze",
        name: { zh: "冰冻", en: "Freeze" },
        color: "#62e2ff",
        description: {
            zh: "累积 0–100，每点减速 0.3%；满 100 强冻 3 秒（减速 40%、易伤 +20%），随后清零并免疫 3 秒；1 秒未受击每秒衰减 20。",
            en: "Builds 0–100 (−0.3% speed/pt). At 100, freezes 3s (40% Slow, +20% Vulnerability), then 3s immunity. Decays 20/s after 1s.",
        },
        zhAliases: ["冰冻值", "冰冻"],
        enAliases: ["Freeze"],
    },
    {
        id: "poison",
        name: { zh: "中毒", en: "Poison" },
        color: "#d9a3f2",
        description: {
            zh: "每层独立造成持续伤害，无视坦克防御点、护盾与力场，受易伤影响（对怪物与假人受有效防御点减免）。",
            en: "Each stack deals damage over time, ignoring tank Defense Points, Shield, and Forcefield (scaled by Vulnerability; mobs/dummies apply DP).",
        },
        zhAliases: ["中毒"],
        enAliases: ["Poison"],
    },
    {
        id: "slow",
        name: { zh: "减速", en: "Slow" },
        color: "#89c4ff",
        description: {
            zh: "按比例降低移动速度，多个来源相加，总计上限 −60%。",
            en: "Reduces movement speed by a percentage; multiple sources stack additively up to −60%.",
        },
        zhAliases: ["减速"],
        enAliases: ["Slowdown", "Slow"],
        enGuard: (text, start, end) => {
            const word = text.slice(start, end);
            const after = text.slice(end, end + 16).toLowerCase();
            if (/^ (?:reload|shell|shot|blade|turn|fire|projectile|orb|bolt|rate|leaf|serrated|heavy|move)/.test(after)) {
                return false;
            }
            if (word === "Slowdown" || word === "Slow") return true;
            return /^(?:s\b|ed\b| by| for| them| target| enem| \d|[,.)])/.test(after);
        },
    },
    {
        id: "emp",
        name: { zh: "电磁脉冲", en: "EMP" },
        color: "#b47aff",
        description: {
            zh: "无法释放主动技能，切换类技能强制切回默认形态，条件被动不触发，常驻护盾与力场暂停回复。",
            en: "Blocks active skills, resets toggle skills, disables triggered passives, and pauses Shield and Forcefield regen.",
        },
        zhAliases: ["电磁脉冲"],
        enAliases: ["EMP"],
    },
    {
        id: "shieldbreaker",
        name: { zh: "破盾", en: "Shieldbreaker" },
        color: "#ffb84d",
        description: {
            zh: "弹体穿透敌方护盾并无视力场减伤。",
            en: "Projectiles pierce enemy Shields and ignore Forcefield damage reduction.",
        },
        zhAliases: ["破盾"],
        enAliases: ["Shieldbreaker"],
    },
    {
        id: "phase",
        name: { zh: "相位", en: "Phase" },
        color: "#94b8ff",
        description: {
            zh: "不受伤害，进入时清除减益并在期间免疫；敌方弹体穿身而过，自身也无法造成伤害。",
            en: "Immune to damage and debuffs (cleanses debuffs on entry); enemy projectiles pass through, and you cannot deal damage.",
        },
        zhAliases: ["相位"],
        enAliases: ["Phase"],
    },
    {
        id: "invisibility",
        name: { zh: "光学隐身", en: "Invisibility" },
        color: "#7ce0ff",
        description: {
            zh: "与敌人相距超过 350 单位时完全不可见（弹体照常可见）；350 单位内同隐身（20% 不透明度）。",
            en: "Completely unseen beyond 350 units (shots stay visible); within 350 units behaves like Stealth at 20% opacity.",
        },
        zhAliases: ["光学隐身"],
        enAliases: ["Invisibility"],
    },
    {
        id: "stealth",
        name: { zh: "隐身", en: "Stealth" },
        color: "#9daeff",
        description: {
            zh: "敌人仅见 15% 不透明度轮廓，不出现在小地图和领先箭头上；自动瞄准须在 150 单位内才能锁定。",
            en: "Visible only at 15% opacity and hidden from minimap/leader arrow; auto-aim locks only within 150 units.",
        },
        zhAliases: ["隐身"],
        enAliases: ["Stealth"],
    },
    {
        id: "levitate",
        name: { zh: "悬浮", en: "Levitate" },
        color: "#d694ff",
        description: {
            zh: "不能移动、开火或释放技能，车身显示放大 1.15 倍；不叠加，最长 1.5 秒，结束后免疫 4 秒。",
            en: "Disables movement, firing, and skills (1.15× scale). Non-stacking; max 1.5s, then 4s immunity.",
        },
        zhAliases: ["悬浮"],
        enAliases: ["Levitate"],
    },
    {
        id: "blind",
        name: { zh: "致盲", en: "Blind" },
        color: "#c5a8ff",
        description: {
            zh: "视野缩至 450，隐藏他人名字/血条与小地图，自动瞄准无法锁定新目标；最长 4 秒，结束后免疫 2 秒。",
            en: "Shrinks vision to 450, hides names/HP bars/minimap, and blocks new auto-aim locks; max 4s, then 2s immunity.",
        },
        zhAliases: ["致盲"],
        enAliases: ["Blind"],
    },
    {
        id: "lockdown",
        name: { zh: "定身", en: "Lockdown" },
        color: "#ff9e5e",
        description: {
            zh: "移动输入无效，但仍可转向和开火；时长可累加至最多 3 秒，结束后免疫 2 秒。",
            en: "Blocks movement while still allowing aiming and firing; extends up to 3s max, then 2s immunity.",
        },
        zhAliases: ["定身"],
        enAliases: ["Lockdown"],
    },
    {
        id: "suppression",
        name: { zh: "压制", en: "Suppression" },
        color: "#ff7c7c",
        description: {
            zh: "按比例降低造成的伤害，多个来源取最大值。",
            en: "Reduces outgoing damage by a percentage; multiple sources take the strongest penalty.",
        },
        zhAliases: ["压制"],
        enAliases: ["Suppression"],
        zhGuard: (text, _start, end) => !text.slice(end, end + 2).startsWith("区域"),
    },
    {
        id: "rust",
        name: { zh: "锈蚀", en: "Rust" },
        color: "#e08a56",
        description: {
            zh: "按比例降低生命回复速度，多个来源相加，上限 −100%。",
            en: "Reduces health regeneration by a percentage; multiple sources stack additively up to −100%.",
        },
        zhAliases: ["锈蚀"],
        enAliases: ["Rust"],
    },
    {
        id: "frenzy",
        name: { zh: "狂热", en: "Frenzy" },
        color: "#ff7252",
        description: {
            zh: "每层装填速度 +4%、移速 +2%。叠满 5 层失控：停止自然回复，每秒流失 1% 最大生命（最低 10%）。",
            en: "+4% reload rate and +2% speed per stack. At 5 stacks: stops natural regen and drains 1% max HP/s down to 10%.",
        },
        zhAliases: ["狂热"],
        enAliases: ["Frenzy"],
    },
    {
        id: "hunter",
        name: { zh: "猎手", en: "Hunter" },
        color: "#ffd066",
        description: {
            zh: "每层提供 +5% 伤害和 +3% 移速，最多叠 6 层，持续到阵亡。",
            en: "+5% damage and +3% movement speed per stack, up to 6 stacks, lasting until death.",
        },
        zhAliases: ["猎手"],
        enAliases: ["Hunter"],
        zhGuard: (text, _start, end) => !text.slice(end, end + 2).startsWith("叠管"),
    },
    {
        id: "track",
        name: { zh: "追踪", en: "Track" },
        color: "#ff85a1",
        description: {
            zh: "施加易伤，同来源取最大值，与其他易伤相加。",
            en: "Applies Vulnerability to the target; takes the highest among Track sources and adds with other Vulnerability.",
        },
        zhAliases: ["追踪标记", "追踪"],
        enAliases: ["Track"],
        zhGuard: (text, _start, end) => !/^(?:弹|微弹|火箭|小火箭|抬升|能量球)/.test(text.slice(end)),
    },
    {
        id: "deathmark",
        name: { zh: "死亡标记", en: "Deathmark" },
        color: "#ff5c7a",
        description: {
            zh: "施加高额易伤，同来源取最大值，与其他易伤相加。",
            en: "Applies Vulnerability to the target; takes the highest among Deathmark sources and adds with other Vulnerability.",
        },
        zhAliases: ["死亡标记", "死亡印记"],
        enAliases: ["Deathmark"],
    },
    {
        id: "elem_vuln",
        name: { zh: "元素易伤", en: "Elemental Vulnerability" },
        color: "#4ec2ff",
        description: {
            zh: "提高目标受到的所有元素直伤与元素反应伤害（不对物理伤害生效），同效果取最高值。",
            en: "Increases all elemental hit and elemental reaction damage taken (non-physical only); takes the highest active value.",
        },
        zhAliases: ["全元素易伤", "元素易伤"],
        enAliases: ["Elemental Vulnerability"],
    },
    {
        id: "frostbite",
        name: { zh: "彻骨", en: "Frostbite" },
        color: "#7ae8ff",
        description: {
            zh: "剥夺目标的一切冰冻免疫，使原生免冻单位、首领/超级怪与解冻后处于免疫期的目标均可被冰冻。",
            en: "Strips all Freeze immunity, allowing innate freeze-immune mobs, Bosses/Super mobs, and targets in post-freeze immunity windows to be frozen.",
        },
        zhAliases: ["彻骨"],
        enAliases: ["Frostbite"],
    },
    {
        id: "cracked",
        name: { zh: "裂纹", en: "Cracked" },
        color: "#e6b43c",
        description: {
            zh: "按百分比降低目标的有效防御点和怪物硬度，命中叠加层数并刷新时长。",
            en: "Reduces effective Defense Points and mob Hardness by a percentage; hits add stacks and refresh duration.",
        },
        zhAliases: ["裂纹", "碎裂"],
        enAliases: ["Cracked"],
        zhGuard: (text, start, end) => {
            if (text.slice(start, end) === "裂纹") return true;
            // Only match "碎裂" when referring to the Cracked debuff ("层碎裂" / "碎裂状态"), not shields shattering ("碎裂后")
            return text[start - 1] === "层" || text.slice(end, end + 2) === "状态";
        },
    },
    {
        id: "ember",
        name: { zh: "余烬", en: "Embers" },
        color: "#ff7c3a",
        description: {
            zh: "目标被击毁时爆炸，伤害周围敌人并向其传递余烬。",
            en: "Explodes when the host dies, damaging nearby enemies and spreading Embers.",
        },
        zhAliases: ["余烬"],
        enAliases: ["Embers"],
    },
    {
        id: "jammed",
        name: { zh: "干扰", en: "Jammed" },
        color: "#c4a6ff",
        description: {
            zh: "自动武器无法锁定，无人机与自动炮塔减速 40%，仍可手动开火。",
            en: "Automatic weapons lose lock and drones/auto-turrets slow by 40%; manual fire still works.",
        },
        zhAliases: ["干扰"],
        enAliases: ["Jammed"],
    },
    {
        id: "silence",
        name: { zh: "静默", en: "Silenced" },
        color: "#a8b6cc",
        description: {
            zh: "无法使用主动技能和冲刺，武器和被动技能照常生效。",
            en: "Disables active skills and dashes; weapons and passives continue working.",
        },
        zhAliases: ["静默"],
        enAliases: ["Silenced"],
    },

    // --- Combat Mechanics ---
    {
        id: "forcefield",
        name: { zh: "力场", en: "Forcefield" },
        color: "#4de0ff",
        description: {
            zh: "未耗尽时按剩余比例减伤并由力场值吸收被减免伤害，脱战自动充满。",
            en: "Reduces damage based on remaining charge and absorbs mitigated damage; recharges out of combat.",
        },
        zhAliases: ["力场值", "力场"],
        enAliases: ["Forcefield"],
        zhGuard: (text, start) => {
            const prev2 = text.slice(Math.max(0, start - 2), start);
            return !prev2.endsWith("引") && !prev2.endsWith("重") && !prev2.endsWith("黑光");
        },
    },
    {
        id: "dp",
        name: { zh: "防御点", en: "Defense Points" },
        color: "#78b4ff",
        description: {
            zh: "多来源相加，按 防御点 / (100 + 防御点) 减伤（100 点减伤 50%）。",
            en: "Stacks additively; reduces incoming damage by DP / (100 + DP) (100 DP = 50%).",
        },
        zhAliases: ["有效防御点", "基础防御点", "防御点数", "防御点"],
        enAliases: ["Defense Points", "DP"],
    },
    {
        id: "hardness",
        name: { zh: "硬度", en: "Hardness" },
        color: "#cfa266",
        description: {
            zh: "怪物固定减伤，每次物理命中扣除固定值（元素反应无视）；穿硬效果可削弱。",
            en: "Mob flat damage reduction per physical hit (elemental reactions bypass it).",
        },
        zhAliases: ["怪物硬度", "硬度"],
        enAliases: ["Hardness"],
    },
    {
        id: "vuln",
        name: { zh: "易伤", en: "Vulnerability" },
        color: "#ff7a90",
        description: {
            zh: "按比例提高承受的伤害，不同来源相加。",
            en: "Increases incoming damage taken; stacks additively across sources.",
        },
        zhAliases: ["易伤"],
        enAliases: ["Vulnerability"],
    },
    {
        id: "shield",
        name: { zh: "护盾", en: "Shield" },
        color: "#6ce0c6",
        description: {
            zh: "实体或能量防护板，优先阻挡敌弹与直伤；可被穿盾攻击绕过。",
            en: "Barrier plates blocking enemy shots and direct hits; bypassed by shield-piercing effects.",
        },
        zhAliases: ["物理护盾板", "物理护盾", "能量护盾", "正面护盾", "声学护盾", "护盾"],
        enAliases: ["Energy Shield", "Physical Shield", "Shields", "Shield"],
        enGuard: (text, start) => !text.slice(Math.max(0, start - 7), start).toLowerCase().endsWith("breaker"),
    },
    {
        id: "blunt",
        name: { zh: "重击", en: "Heavy Blow" },
        color: "#f2b35e",
        description: {
            zh: "强冲击攻击，命中冻结目标时优先触发碎冰，造成独立的高额反应伤害。",
            en: "Heavy kinetic impact that shatters Frozen targets first, triggering high independent Shatter reaction damage.",
        },
        zhAliases: ["重击"],
        enAliases: ["Heavy Blow", "Blunt"],
    },
    {
        id: "elem_pierce",
        name: { zh: "元素穿透", en: "Elemental Pierce" },
        color: "#3de0d0",
        description: {
            zh: "按比例抵消怪物的基础元素抗性，提高直接元素与元素反应伤害（仅对怪物与沙盒木桩生效）。",
            en: "Reduces mob base elemental resistance to boost direct elemental and reaction damage (mobs and Sandbox dummies only).",
        },
        zhAliases: ["元素穿透"],
        enAliases: ["Elemental Pierce"],
    },
    {
        id: "unstoppable",
        name: { zh: "霸体", en: "Unstoppable" },
        color: "#ffc857",
        description: {
            zh: "动作期间免疫击退、定身与减速等位移控制效果。",
            en: "Immune to knockback, Lockdown, and Slow crowd control while active.",
        },
        zhAliases: ["霸体"],
        enAliases: ["Unstoppable"],
    },
    {
        id: "wear",
        name: { zh: "磨损度", en: "Wear Float" },
        color: "#ffd84d",
        description: {
            zh: "军火箱武器成色（0.000001–0.999999）：磨损越低，伤害、穿透与射速加成越高（最高约 1.40× DPS）。",
            en: "Case weapon float (0.000001–0.999999): lower wear boosts damage, penetration, and fire rate (up to ~1.40× DPS).",
        },
        zhAliases: ["磨损度"],
        enAliases: ["Wear Float", "wear float"],
    },

    // --- Elemental Reactions & Bloom Core ---
    {
        id: "rx_vaporize",
        name: REACTIONS.vaporize.name,
        color: REACTIONS.vaporize.color,
        description: REACTIONS.vaporize.description,
        zhAliases: ["蒸发"],
        enAliases: ["Vaporize"],
    },
    {
        id: "rx_melt",
        name: REACTIONS.melt.name,
        color: REACTIONS.melt.color,
        description: REACTIONS.melt.description,
        zhAliases: ["融化"],
        enAliases: ["Melt"],
    },
    {
        id: "rx_overload",
        name: REACTIONS.overload.name,
        color: REACTIONS.overload.color,
        description: REACTIONS.overload.description,
        zhAliases: ["超载"],
        enAliases: ["Overload"],
        zhGuard: (text, start, end) => {
            const before = text.slice(Math.max(0, start - 2), start);
            const after = text.slice(end, end + 2);
            return !/(?:开启|与)$/.test(before) && !/^(?:等|大幅|危机)/.test(after);
        },
        enGuard: (text, _start, end) => !/^ storm/i.test(text.slice(end, end + 6)),
    },
    {
        id: "rx_superconduct",
        name: REACTIONS.superconduct.name,
        color: REACTIONS.superconduct.color,
        description: REACTIONS.superconduct.description,
        zhAliases: ["超导"],
        enAliases: ["Superconduct"],
    },
    {
        id: "rx_charged",
        name: REACTIONS.charged.name,
        color: REACTIONS.charged.color,
        description: REACTIONS.charged.description,
        zhAliases: ["感电"],
        enAliases: ["Electro-Charged", "Charged"],
        enGuard: (text, start) => {
            // Avoid matching generic "charged" (e.g. "fully charged") unless capitalized as reaction name
            return text[start] === "C" || text[start] === "E";
        },
    },
    {
        id: "rx_freeze",
        name: REACTIONS.freeze.name,
        color: REACTIONS.freeze.color,
        description: REACTIONS.freeze.description,
        zhAliases: ["冻结"],
        enAliases: ["Frozen"],
    },
    {
        id: "rx_shatter",
        name: REACTIONS.shatter.name,
        color: REACTIONS.shatter.color,
        description: REACTIONS.shatter.description,
        zhAliases: ["碎冰"],
        enAliases: ["Shatter"],
    },
    {
        id: "rx_swirl",
        name: REACTIONS.swirl.name,
        color: REACTIONS.swirl.color,
        description: REACTIONS.swirl.description,
        zhAliases: ["扩散"],
        enAliases: ["Swirl", "Swirls"],
    },
    {
        id: "rx_crystal",
        name: REACTIONS.crystal.name,
        color: REACTIONS.crystal.color,
        description: REACTIONS.crystal.description,
        zhAliases: ["结晶"],
        enAliases: ["Crystallize"],
    },
    {
        id: "rx_burn",
        name: REACTIONS.burn.name,
        color: REACTIONS.burn.color,
        description: REACTIONS.burn.description,
        zhAliases: ["燃烧"],
        enAliases: ["Burn"],
        zhGuard: (text, start) => start === 0 || text[start - 1] !== "续",
        enGuard: (text, start) => text[start] === "B",
    },
    {
        id: "rx_quicken",
        name: REACTIONS.quicken.name,
        color: REACTIONS.quicken.color,
        description: REACTIONS.quicken.description,
        zhAliases: ["原激化"],
        enAliases: ["Quicken", "Quickened"],
    },
    {
        id: "rx_aggravate",
        name: REACTIONS.aggravate.name,
        color: REACTIONS.aggravate.color,
        description: REACTIONS.aggravate.description,
        zhAliases: ["超激化"],
        enAliases: ["Aggravate"],
    },
    {
        id: "rx_spread",
        name: REACTIONS.spread.name,
        color: REACTIONS.spread.color,
        description: REACTIONS.spread.description,
        zhAliases: ["蔓激化"],
        enAliases: ["Spread"],
        enGuard: (text, start) => text[start] === "S",
    },
    {
        id: "rx_bloom",
        name: REACTIONS.bloom.name,
        color: REACTIONS.bloom.color,
        description: REACTIONS.bloom.description,
        zhAliases: ["绽放"],
        enAliases: ["Bloom"],
        zhGuard: (text, start, end) => {
            const before = text[start - 1];
            const after = text.slice(end, end + 2);
            return before !== "超" && before !== "烈" && before !== "生" && !after.startsWith("半径");
        },
        enGuard: (text, _start, end) => !/^ core/i.test(text.slice(end, end + 5)),
    },
    {
        id: "rx_hyperbloom",
        name: REACTIONS.hyperbloom.name,
        color: REACTIONS.hyperbloom.color,
        description: REACTIONS.hyperbloom.description,
        zhAliases: ["超绽放"],
        enAliases: ["Hyperbloom"],
    },
    {
        id: "rx_burgeon",
        name: REACTIONS.burgeon.name,
        color: REACTIONS.burgeon.color,
        description: REACTIONS.burgeon.description,
        zhAliases: ["烈绽放"],
        enAliases: ["Burgeon"],
    },
    {
        id: "bloom_core",
        name: { zh: "草原核", en: "Bloom Core" },
        color: "#56de6b",
        description: {
            zh: "由水与草绽放生成的草元素核心，6 秒后或超出上限时引爆造成范围草伤；被雷击中触发超绽放，被火击中触发烈绽放。",
            en: "Grass core spawned by Bloom that detonates for area Grass damage after 6s or on overflow; Lightning triggers Hyperbloom and Fire triggers Burgeon.",
        },
        zhAliases: ["草原核"],
        enAliases: ["Bloom Core", "Bloom core"],
    },
] as const;

export const KEYWORD_BY_ID: Readonly<Record<KeywordId, KeywordDef>> = Object.fromEntries(
    KEYWORDS.map((k) => [k.id, k])
) as Readonly<Record<KeywordId, KeywordDef>>;

export type KeywordToken =
    | { readonly type: "text"; readonly text: string }
    | { readonly type: "keyword"; readonly id: KeywordId; readonly text: string; readonly color: string };

interface AliasEntry {
    readonly id: KeywordId;
    readonly alias: string;
    readonly lower: string;
    readonly def: KeywordDef;
}

function buildAliasTable(locale: "zh" | "en"): readonly AliasEntry[] {
    const entries: AliasEntry[] = [];
    for (const def of KEYWORDS) {
        const list = locale === "zh" ? def.zhAliases : def.enAliases;
        for (const alias of list) {
            entries.push({ id: def.id, alias, lower: alias.toLowerCase(), def });
        }
    }
    // Longest alias first so multi-char / compound phrases win over shorter substrings
    entries.sort((a, b) => b.alias.length - a.alias.length);
    return entries;
}

const ALIAS_TABLES: Readonly<Record<"zh" | "en", readonly AliasEntry[]>> = {
    zh: buildAliasTable("zh"),
    en: buildAliasTable("en"),
};

/**
 * Split plain localized game copy into plain-text and colored keyword runs.
 * Longest-match priority + contextual guards prevent compound false positives, and
 * `excludeSelf` prevents a glossary card from self-linking its own headword.
 */
export function tokenizeKeywords(text: string, locale: "zh" | "en", excludeSelf?: KeywordId): KeywordToken[] {
    if (!text) return [];
    const table = ALIAS_TABLES[locale];
    const lowerText = locale === "en" ? text.toLowerCase() : text;
    const tokens: KeywordToken[] = [];
    let cursor = 0;
    let plainStart = 0;

    while (cursor < text.length) {
        let matched: AliasEntry | null = null;
        for (let i = 0; i < table.length; i++) {
            const entry = table[i];
            if (entry.id === excludeSelf) continue;
            const len = entry.alias.length;
            if (cursor + len > text.length) continue;

            if (locale === "zh") {
                if (text.startsWith(entry.alias, cursor)) {
                    if (entry.def.zhGuard && !entry.def.zhGuard(text, cursor, cursor + len)) continue;
                    matched = entry;
                    break;
                }
            } else {
                if (lowerText.startsWith(entry.lower, cursor)) {
                    if (isWordChar(text[cursor - 1]) || isWordChar(text[cursor + len])) continue;
                    if (entry.def.enGuard && !entry.def.enGuard(text, cursor, cursor + len)) continue;
                    matched = entry;
                    break;
                }
            }
        }

        if (matched) {
            if (cursor > plainStart) {
                tokens.push({ type: "text", text: text.slice(plainStart, cursor) });
            }
            const end = cursor + matched.alias.length;
            tokens.push({
                type: "keyword",
                id: matched.id,
                text: text.slice(cursor, end),
                color: matched.def.color,
            });
            cursor = end;
            plainStart = end;
        } else {
            cursor++;
        }
    }

    if (plainStart < text.length) {
        tokens.push({ type: "text", text: text.slice(plainStart) });
    }
    return tokens;
}

/** Extract unique direct keyword IDs appearing in a text in reading order. */
export function extractKeywordIds(text: string, locale: "zh" | "en", excludeSelf?: KeywordId): KeywordId[] {
    const ids: KeywordId[] = [];
    const seen = new Set<KeywordId>();
    for (const tok of tokenizeKeywords(text, locale, excludeSelf)) {
        if (tok.type === "keyword" && !seen.has(tok.id)) {
            seen.add(tok.id);
            ids.push(tok.id);
        }
    }
    return ids;
}

export interface ResolvedKeywordCard {
    readonly def: KeywordDef;
    /** 0 = directly referenced by the main tooltip/panel, 1+ = nested inside another keyword card. */
    readonly depth: number;
    readonly parentId: KeywordId | null;
}

/**
 * Resolve direct keywords plus any nested keywords referenced inside their glossary descriptions
 * using cycle-safe BFS (preserving reading order, deduplicated, capped for clean viewport fit).
 */
export function resolveNestedKeywords(
    directIds: readonly KeywordId[],
    locale: "zh" | "en",
    options: { readonly maxDepth?: number; readonly maxCards?: number } = {},
): ResolvedKeywordCard[] {
    const maxDepth = options.maxDepth ?? 3;
    const maxCards = options.maxCards ?? 7;
    const result: ResolvedKeywordCard[] = [];
    const seen = new Set<KeywordId>();
    const queue: { id: KeywordId; depth: number; parentId: KeywordId | null }[] = [];

    for (const id of directIds) {
        if (!KEYWORD_BY_ID[id] || seen.has(id)) continue;
        seen.add(id);
        queue.push({ id, depth: 0, parentId: null });
    }

    while (queue.length > 0) {
        const cur = queue.shift()!;
        const def = KEYWORD_BY_ID[cur.id];
        if (!def) continue;
        // Always include depth-0 direct keywords; cap nested expansions to keep the sidecar crisp
        if (cur.depth > 0 && result.length >= maxCards) continue;
        result.push({ def, depth: cur.depth, parentId: cur.parentId });

        if (cur.depth < maxDepth) {
            const desc = def.description[locale];
            for (const childId of extractKeywordIds(desc, locale, def.id)) {
                if (!seen.has(childId)) {
                    seen.add(childId);
                    queue.push({ id: childId, depth: cur.depth + 1, parentId: def.id });
                }
            }
        }
    }

    return result;
}
