import type { EffectId } from "./effects";
import { formatStatValue, type LocalizedText } from "./i18n";
import type { WeaponId, Rarity } from "./weapons";

export type CoreId =
    | "phantom"
    | "lynx"
    | "crisis"
    | "tick"
    | "leech"
    | "mars"
    | "typhon"
    | "pathfinder"
    | "mender"
    | "shell"
    | "ammit"
    | "bagliore";

export type WeightClass = "light" | "medium" | "heavy";

export type SkillTriggerKind =
    | "press"
    | "hold"
    | "press_recast"
    | "hold_recast"
    | "toggle"
    | "charges";

export type CooldownStartRule =
    | "on_end"
    | "on_deploy"
    | "on_all_destroyed"
    | "on_recast_or_expire";

/** 8 stat allocations/caps in diep key order 1-8: regen, maxHp, bodyDmg, bulletSpeed, pen, dmg, reload, moveSpeed. */

export interface TemplateWeaponSpec {
    readonly kind: WeaponId;
    readonly rarity: Rarity;
    readonly mount?: number;
    readonly aim?: number;
}

export interface CoreTemplateDef {
    readonly name: LocalizedText;
    readonly core: CoreId;
    readonly weapons: readonly TemplateWeaponSpec[];
}

export interface ActiveSkillDef {
    readonly id: string;
    readonly name: LocalizedText;
    readonly description: LocalizedText;
    readonly trigger: SkillTriggerKind;
    readonly cooldownSec: number;
    readonly cooldownStarts: CooldownStartRule;
    readonly effects: readonly EffectId[];
    readonly params: Readonly<Record<string, number>>;
}

export interface PassiveSkillDef {
    readonly id: string;
    readonly name: LocalizedText;
    readonly description: LocalizedText;
    readonly cooldownSec?: number;
    readonly charges?: number;
    readonly chargeRecoverSec?: number;
    readonly effects: readonly EffectId[];
    readonly params: Readonly<Record<string, number>>;
}

export interface CoreSourceInfo {
    readonly game: "War Robots";
    /** Original War Robots mech name (e.g. "Dedopali" for Tick). */
    readonly name: string;
    readonly faction: string;
    readonly role: LocalizedText;
}

export const EMBLEM_COLOR_PALETTE = {
    21: 0xf4f6f8,
    22: 0x2f343a,
    23: 0xffd84d,
    24: 0x3ee68a,
    25: 0xff9f38,
    26: 0xc278ff,
} as const;

export type EmblemColorId = keyof typeof EMBLEM_COLOR_PALETTE;

export interface EmblemShapeDef {
    /** Diep entity sides: 1=circle, 2=rect/trapezoid, >=3=regular polygon or star. */
    readonly sides: number;
    /** Size relative to core base hull radius R0 (= 50 * core.sizeMul). */
    readonly size: number;
    /** Width relative to R0 (only used when sides === 2). */
    readonly width?: number;
    /** Local X offset relative to R0 (positive = forward along 0 deg). */
    readonly x?: number;
    /** Local Y offset relative to R0 (positive = clockwise 90 deg). */
    readonly y?: number;
    /** Local rotation in degrees relative to tank aim direction. */
    readonly angleDeg?: number;
    readonly isStar?: boolean;
    readonly isTrapezoid?: boolean;
    readonly colorId: EmblemColorId;
    /** Stroke width in base units (default 5). */
    readonly borderWidth?: number;
}

export interface CoreEmblemDef {
    readonly summary: LocalizedText;
    /** Ordered geometric layers rendered centered on the hull above the tank body. */
    readonly shapes: readonly EmblemShapeDef[];
}

export interface CoreDef {
    readonly id: CoreId;
    readonly name: LocalizedText;
    readonly description: LocalizedText;
    readonly counterTip: LocalizedText;
    readonly source: CoreSourceInfo;
    readonly weightClass: WeightClass;
    /** Hull center emblem rendered as non-colliding child shapes above the tank body. */
    readonly emblem: CoreEmblemDef;
    readonly hpMul: number;
    readonly sizeMul: number;
    readonly speedMul: number;
    readonly fieldFactor: number;
    /** Knockback received factor (diep absorbtionFactor). */
    readonly knockbackFactor: number;
    readonly baseDefensePoints: number;
    readonly fpCap: number;
    readonly activeSkill: ActiveSkillDef;
    readonly passiveSkill: PassiveSkillDef;
    readonly template: CoreTemplateDef;
}

export const WEIGHT_CLASS_LABELS: Readonly<Record<WeightClass, LocalizedText>> = {
    light: { zh: "轻", en: "Light" },
    medium: { zh: "中", en: "Medium" },
    heavy: { zh: "重", en: "Heavy" },
};

export const SKILL_TRIGGER_LABELS: Readonly<Record<SkillTriggerKind, LocalizedText>> = {
    press: { zh: "按下", en: "Press" },
    hold: { zh: "按住", en: "Hold" },
    press_recast: { zh: "按下 + 追加", en: "Press + Recast" },
    hold_recast: { zh: "按住 + 追加", en: "Hold + Recast" },
    toggle: { zh: "切换", en: "Toggle" },
    charges: { zh: "充能", en: "Charges" },
};


export const CORES: readonly CoreDef[] = [
    {
        id: "phantom",
        name: { zh: "幻影", en: "Phantom" },
        description: {
            zh: "高机动轻型位移与骚扰核心，放下信标后加速突进并随时瞬移撤回，原地留下残影诱饵。",
            en: "High-mobility light flanker that drops a translocation beacon for speed and Defense, then blinks back while leaving a decoy behind.",
        },
        counterTip: {
            zh: "盯住信标的位置，它会回到那里。",
            en: "Watch its beacon position — it will blink back there.",
        },
        source: { game: "War Robots", name: "Phantom", faction: "ICARUS", role: { zh: "位移/骚扰", en: "Flanker / Mobility" } },
        weightClass: "light",
        emblem: {
            summary: { zh: "双层前指菱形残影", en: "Twin forward-shifting afterimage diamonds" },
            shapes: [
                { sides: 4, size: 0.34, x: -0.18, angleDeg: 45, colorId: 22, borderWidth: 5 },
                { sides: 4, size: 0.34, x: 0.16, angleDeg: 45, colorId: 21, borderWidth: 5 },
            ],
        },
        hpMul: 0.85,
        sizeMul: 0.88,
        speedMul: 1.15,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 28,
        activeSkill: {
            id: "phantom_blink",
            name: { zh: "闪烁", en: "Blink" },
            description: {
                zh: "在原地放下位移信标，{durationSec} 秒内加速 {speedBonus%} 并获得 +{defensePoints} 防御点；期间再按 {key} 立即瞬移回信标，增益 {postTeleportBuffSec} 秒后结束。",
                en: "Drops a teleport beacon and gains +{speedBonus%} speed and +{defensePoints} DP for {durationSec}s; press {key} again to blink back, ending the buffs {postTeleportBuffSec}s later.",
            },
            trigger: "press_recast",
            cooldownSec: 14,
            cooldownStarts: "on_end",
            effects: ["speed", "defense"],
            params: {
                durationSec: 10,
                speedBonus: 0.3,
                defensePoints: 50,
                postTeleportBuffSec: 1,
            },
        },
        passiveSkill: {
            id: "phantom_afterimage",
            name: { zh: "残影", en: "Afterimage" },
            description: {
                zh: "每次瞬移在出发点留下外观相同的诱饵，沿最后方向滑行 {decoyDurationSec} 秒，生命为最大血量的 {decoyHealthRatio%}，优先吸引敌方自动瞄准。",
                en: "Each teleport leaves a gliding decoy for {decoyDurationSec}s with {decoyHealthRatio%} of your max HP that draws enemy auto-aim priority without harming you.",
            },
            effects: [],
            params: {
                decoyDurationSec: 3,
                decoyHealthRatio: 0.3,
                decoyPriorityTarget: 1,
            },
        },
        template: {
            name: { zh: "闪烁幻影", en: "Blink Phantom" },
            core: "phantom",
            weapons: [
                { kind: "machinegun", rarity: 7, mount: 0, aim: 0 },
                { kind: "scattergun", rarity: 7, mount: 22, aim: 0 },
                { kind: "scattergun", rarity: 7, mount: 338, aim: 0 },
                { kind: "venom", rarity: 7, mount: 180, aim: 180 },
                { kind: "thruster", rarity: 7, mount: 155, aim: 180 },
                { kind: "thruster", rarity: 7, mount: 205, aim: 180 },
            ],
        },
    },
    {
        id: "lynx",
        name: { zh: "猞猁", en: "Lynx" },
        description: {
            zh: "高速轻型刺客，靠力场吸收爆发伤害，开技能隐身高速切入并用内置处决炮斩杀残血目标。",
            en: "Fast light assassin protected by a decaying Forcefield, entering Stealth to hunt and execute low-HP targets with its built-in cannon.",
        },
        counterTip: {
            zh: "先用持续火力打掉力场，再集火本体；它残血时最危险。",
            en: "Chip down its Forcefield with sustained fire before committing; beware its execute when you are low.",
        },
        source: { game: "War Robots", name: "Lynx", faction: "YAN-DI", role: { zh: "刺杀", en: "Assassin" } },
        weightClass: "light",
        emblem: {
            summary: { zh: "暗色锐三角与金色獠牙尖刺", en: "Dark predator triangle with golden inner fang" },
            shapes: [
                { sides: 3, size: 0.44, x: 0.04, angleDeg: 0, colorId: 22, borderWidth: 5 },
                { sides: 3, size: 0.25, x: 0.1, angleDeg: 0, colorId: 23, borderWidth: 4.5 },
            ],
        },
        hpMul: 0.8,
        sizeMul: 0.88,
        speedMul: 1.18,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 28,
        activeSkill: {
            id: "lynx_ferocity",
            name: { zh: "凶猛", en: "Ferocity" },
            description: {
                zh: "{durationSec} 秒内加速 {speedBonus%} 并隐身，收起常规武器改为每 {executeFireIntervalSec} 秒发射内置处决炮（{executeDamage} 伤，目标血量低于 {executeThresholdRatio%} 直接斩杀，远征 Boss 为 {executeBossThresholdRatio%}）；开火后 {fireStealthBreakSec} 秒显形。",
                en: "Gains +{speedBonus%} speed and Stealth for {durationSec}s, stowing weapons for a built-in Execute cannon ({executeFireIntervalSec}s reload, {executeDamage} dmg, executes below {executeThresholdRatio%} HP, Expedition Bosses below {executeBossThresholdRatio%}; firing breaks Stealth for {fireStealthBreakSec}s).",
            },
            trigger: "press",
            cooldownSec: 12,
            cooldownStarts: "on_end",
            effects: ["speed", "stealth"],
            params: {
                durationSec: 5,
                speedBonus: 0.4,
                hidesWeapons: 1,
                executeFireIntervalSec: 1.5,
                executeBulletSpeedFactor: 2.0,
                executeDamage: 30,
                executeThresholdRatio: 0.18,
                executeBossThresholdRatio: 0.08,
                fireStealthBreakSec: 0.6,
            },
        },
        passiveSkill: {
            id: "lynx_forcefield",
            name: { zh: "力场", en: "Forcefield" },
            description: {
                zh: "力场值 {maxForcefield}，未耗尽时提供 {minReduction%} + {bonusReduction%}×剩余比例（满值 {maxReduction%}）减伤并扣除被减免伤害；{rechargeDelaySec} 秒未受伤后充满。",
                en: "{maxForcefield}-point Forcefield reducing incoming damage by {minReduction%} + {bonusReduction%} * remaining ratio (up to {maxReduction%}); recharges to full after {rechargeDelaySec}s without damage.",
            },
            effects: [],
            params: {
                maxForcefield: 60,
                minReduction: 0.5,
                bonusReduction: 0.4,
                rechargeDelaySec: 4,
            },
        },
        template: {
            name: { zh: "猎杀猞猁", en: "Stalker Lynx" },
            core: "lynx",
            weapons: [
                { kind: "destroyer", rarity: 7, mount: 0, aim: 0 },
                { kind: "scattergun", rarity: 7, mount: 26, aim: 0 },
                { kind: "scattergun", rarity: 7, mount: 334, aim: 0 },
                { kind: "frost", rarity: 7, mount: 44, aim: 0 },
                { kind: "thruster", rarity: 7, mount: 180, aim: 180 },
            ],
        },
    },
    {
        id: "crisis",
        name: { zh: "危机", en: "Crisis" },
        description: {
            zh: "高火力上限的轻型玻璃大炮，停火 3 秒后自动进入隐身（移动和转向不打断），主动开启超载增伤并破盾。",
            en: "High-firepower light glass cannon that enters Stealth between engagements and activates Overpower for +35% damage and Shieldbreaker.",
        },
        counterTip: {
            zh: "血量全场最低；用范围技能和自动瞄准逼它现身。",
            en: "Lowest HP pool in the arena; flush it out with AoE skills and pressure.",
        },
        source: { game: "War Robots", name: "Crisis", faction: "ICARUS", role: { zh: "玻璃大炮", en: "Glass Cannon" } },
        weightClass: "light",
        emblem: {
            summary: { zh: "暗色菱形护目与金色竖瞳超载之眼", en: "Dark diamond visor with golden slit-pupil overpower eye" },
            shapes: [
                { sides: 4, size: 0.42, angleDeg: 45, colorId: 22, borderWidth: 5 },
                { sides: 1, size: 0.24, colorId: 23, borderWidth: 4 },
                { sides: 2, size: 0.11, width: 0.34, angleDeg: 0, colorId: 22, borderWidth: 0 },
            ],
        },
        hpMul: 0.8,
        sizeMul: 0.92,
        speedMul: 1.05,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 32,
        activeSkill: {
            id: "crisis_overpower",
            name: { zh: "超载", en: "Overpower" },
            description: {
                zh: "{durationSec} 秒内造成的伤害 +{damageBonus%}，并使所有弹体获得破盾效果。",
                en: "Increases damage dealt by +{damageBonus%} and grants Shieldbreaker to all projectiles for {durationSec}s.",
            },
            trigger: "press",
            cooldownSec: 8,
            cooldownStarts: "on_end",
            effects: ["damage_boost", "shieldbreaker"],
            params: {
                durationSec: 4,
                damageBonus: 0.35,
            },
        },
        passiveSkill: {
            id: "crisis_prowl",
            name: { zh: "潜伏", en: "Prowl" },
            description: {
                zh: "连续 {stealthDelaySec} 秒不开火、不放技能后进入隐身；开火或放技能立刻退出并重新计时，受伤不打断。",
                en: "Enters Stealth after {stealthDelaySec}s without firing or using skills; firing or activating skills breaks it immediately, while taking damage does not.",
            },
            effects: ["stealth"],
            params: {
                stealthDelaySec: 3,
            },
        },
        template: {
            name: { zh: "超载危机", en: "Overpower Crisis" },
            core: "crisis",
            weapons: [
                { kind: "destroyer", rarity: 7, mount: 0, aim: 0 },
                { kind: "sniper", rarity: 7, mount: 24, aim: 0 },
                { kind: "sniper", rarity: 7, mount: 336, aim: 0 },
                { kind: "laser", rarity: 7, mount: 42, aim: 0 },
                { kind: "venom", rarity: 7, mount: 318, aim: 0 },
            ],
        },
    },
    {
        id: "tick",
        name: { zh: "蜱虫", en: "Tick" },
        description: {
            zh: "中型工程与控制核心，部署 3 个激光机舱压制区域，追加发射追踪抬升火箭控制敌方坦克，濒危时自动光学隐身撤离。",
            en: "Medium engineer/control core deploying 3 laser pods, recasting a homing Levitate/Blind rocket, and triggering emergency optical Invisibility when burst down.",
        },
        counterTip: {
            zh: "先打掉机舱；火箭有生命值，可以用子弹拦截。",
            en: "Destroy its pods first; the levitation rocket has HP and can be shot down.",
        },
        source: { game: "War Robots", name: "Dedopali", faction: "ICARUS", role: { zh: "工程/控制", en: "Engineer / Control" } },
        weightClass: "medium",
        emblem: {
            summary: { zh: "暗色三角底盘与三枚亮白六边形机舱", en: "Dark triangle frame with three white hexagonal swarm pods" },
            shapes: [
                { sides: 3, size: 0.32, angleDeg: 0, colorId: 22, borderWidth: 4.5 },
                { sides: 6, size: 0.15, x: 0.34, y: 0, colorId: 21, borderWidth: 4 },
                { sides: 6, size: 0.15, x: -0.22, y: 0.29, colorId: 21, borderWidth: 4 },
                { sides: 6, size: 0.15, x: -0.22, y: -0.29, colorId: 21, borderWidth: 4 },
            ],
        },
        hpMul: 1.0,
        sizeMul: 1.0,
        speedMul: 1.0,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 30,
        activeSkill: {
            id: "tick_swarm",
            name: { zh: "蜂群", en: "Swarm" },
            description: {
                zh: "按住 {key} 选择 {minDeployRange}–{maxDeployRange} 距离部署 {podCount} 个激光机舱（持续 {podDurationSec} 秒）；存在期间再按 {key} 发射抬升火箭，命中造成 {rocketDamage} 伤害并施加 {levitateSec} 秒悬浮与 {blindSec} 秒致盲。",
                en: "Hold {key} to deploy {podCount} laser pods at {minDeployRange}–{maxDeployRange} range for {podDurationSec}s; press {key} again to launch a homing rocket dealing {rocketDamage} dmg with {levitateSec}s Levitate and {blindSec}s Blind.",
            },
            trigger: "hold_recast",
            cooldownSec: 18,
            cooldownStarts: "on_all_destroyed",
            effects: ["levitate", "blind"],
            params: {
                maxHoldSec: 1.5,
                chargeSec: 1,
                minDeployRange: 300,
                maxDeployRange: 1000,
                podCount: 3,
                podFlightSpeedPerTick: 45,
                podTriangleSpacing: 110,
                podDurationSec: 10,
                podRadius: 22,
                podHealth: 40,
                laserRange: 600,
                laserIntervalSec: 0.24,
                laserWidth: 14,
                laserSpeedFactor: 1.7,
                laserDamageFactor: 0.22,
                laserPenetrationFactor: 0.5,
                laserLifeFactor: 0.6,
                rocketSpeedPerTick: 32,
                rocketDurationSec: 2,
                rocketTurnDegPerTick: 5,
                rocketLockHalfAngleDeg: 30,
                rocketHealth: 15,
                rocketDamage: 20,
                levitateSec: 1.2,
                blindSec: 3,
            },
        },
        passiveSkill: {
            id: "tick_emergency_cloak",
            name: { zh: "紧急隐形", en: "Emergency Cloak" },
            description: {
                zh: "{burstWindowSec} 秒内损失 ≥ {burstLossRatio%} 最大血量或血量跌破 {lowHpThresholdRatio%} 时，获得 {invisibilitySec} 秒光学隐身和 {speedBonus%} 加速（冷却 {cooldownSec} 秒）；开火 {fireCancelDelaySec} 秒后解除。",
                en: "Losing >={burstLossRatio%} max HP in {burstWindowSec}s or dropping below {lowHpThresholdRatio%} HP grants {invisibilitySec}s Invisibility and +{speedBonus%} speed ({cooldownSec}s CD); firing cancels it after {fireCancelDelaySec}s.",
            },
            cooldownSec: 20,
            effects: ["invisibility", "speed"],
            params: {
                burstWindowSec: 1.5,
                burstLossRatio: 0.25,
                lowHpThresholdRatio: 0.3,
                invisibilitySec: 2.5,
                speedBonus: 0.2,
                fireCancelDelaySec: 0.3,
            },
        },
        template: {
            name: { zh: "突击蜱虫", en: "Assault Tick" },
            core: "tick",
            weapons: [
                { kind: "cannon", rarity: 7, mount: 0, aim: 0 },
                { kind: "gunner", rarity: 7, mount: 35, aim: 0 },
                { kind: "gunner", rarity: 7, mount: 325, aim: 0 },
                { kind: "gravityshell", rarity: 7, mount: 18, aim: 0 },
                { kind: "venom", rarity: 7, mount: 342, aim: 0 },
                { kind: "trapper", rarity: 7, mount: 180, aim: 180 },
                { kind: "autoturret", rarity: 7, mount: 90 },
                { kind: "autoturret", rarity: 7, mount: 270 },
            ],
        },
    },
    {
        id: "leech",
        name: { zh: "水蛭", en: "Leech" },
        description: {
            zh: "中型换血核心，开启排斥大幅减伤并将部分所受伤害反射给连线目标，被动提供武器吸血。",
            en: "Medium brawler that gains +150 DP while redirecting 35% of pre-mitigation incoming damage to a tethered enemy, backed by weapon lifesteal.",
        },
        counterTip: {
            zh: "技能期间别和它对射，拉开距离等 7 秒结束；中毒不吃它的防御加成。",
            en: "Do not trade into Repulse — kite out the 7s window or apply Poison, which bypasses its DP.",
        },
        source: { game: "War Robots", name: "Leech", faction: "EVOLIFE", role: { zh: "换血", en: "Damage Redirect" } },
        weightClass: "medium",
        emblem: {
            summary: { zh: "暗色八角底与亮紫四角汲取星", en: "Dark octagon backing with violet 4-point siphon star" },
            shapes: [
                { sides: 8, size: 0.38, angleDeg: 22.5, colorId: 22, borderWidth: 5 },
                { sides: 4, isStar: true, size: 0.36, angleDeg: 45, colorId: 26, borderWidth: 4.5 },
            ],
        },
        hpMul: 1.0,
        sizeMul: 1.0,
        speedMul: 1.05,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 32,
        activeSkill: {
            id: "leech_repulse",
            name: { zh: "排斥", en: "Repulse" },
            description: {
                zh: "{durationSec} 秒内获得 +{defensePoints} 防御点（{defenseReduction%} 减伤），连接 {tetherAcquireRange} 单位内敌方坦克并将减伤前承伤的 {redirectRatio%} 转给对方；超过 {tetherBreakRange} 断开并切换目标。",
                en: "Gains +{defensePoints} DP ({defenseReduction%} DR) for {durationSec}s and tethers an enemy within {tetherAcquireRange} units (breaks at {tetherBreakRange}), redirecting {redirectRatio%} of pre-mitigation damage taken to them.",
            },
            trigger: "press",
            cooldownSec: 14,
            cooldownStarts: "on_end",
            effects: ["defense"],
            params: {
                durationSec: 5,
                defensePoints: 150,
                tetherAcquireRange: 1400,
                tetherBreakRange: 1800,
                redirectRatio: 0.35,
            },
        },
        passiveSkill: {
            id: "leech_siphon",
            name: { zh: "汲取", en: "Siphon" },
            description: {
                zh: "你的武器（不含技能）对敌方坦克造成伤害的 {lifestealRatio%} 用来治疗自己。",
                en: "Heals yourself for {lifestealRatio%} of weapon damage (excluding skills) dealt to enemy tanks.",
            },
            effects: [],
            params: {
                lifestealRatio: 0.08,
            },
        },
        template: {
            name: { zh: "四管水蛭", en: "Quad Leech" },
            core: "leech",
            weapons: [
                { kind: "machinegun", rarity: 7, mount: 12, aim: 0 },
                { kind: "machinegun", rarity: 7, mount: 348, aim: 0 },
                { kind: "destroyer", rarity: 7, mount: 38, aim: 0 },
                { kind: "flamethrower", rarity: 7, mount: 322, aim: 0 },
                { kind: "spikes", rarity: 7 },
            ],
        },
    },
    {
        id: "mars",
        name: { zh: "火星", en: "Mars" },
        description: {
            zh: "中型炮台核心，平常背载自动火箭炮台骚扰，主动抛出高射速远程炮台并获得移速加成。",
            en: "Medium turret core carrying a shoulder rocket turret that can be thrown 200–1100 units away for rapid homing fire and a speed boost.",
        },
        counterTip: {
            zh: "炮台只有 90 生命，先拆炮台；它放完技能有 17 秒空窗。",
            en: "Focus down the 90-HP turret first; it has a 17s cooldown window after deployment.",
        },
        source: { game: "War Robots", name: "Mars", faction: "DSC", role: { zh: "炮台", en: "Turret Deployer" } },
        weightClass: "medium",
        emblem: {
            summary: { zh: "暖橙五边形炮台座与微型暗色炮塔", en: "Amber pentagon mount with miniature dark turret" },
            shapes: [
                { sides: 5, size: 0.4, angleDeg: 0, colorId: 25, borderWidth: 5 },
                { sides: 2, size: 0.36, width: 0.18, x: 0.22, angleDeg: 0, colorId: 22, borderWidth: 4.5 },
                { sides: 1, size: 0.21, colorId: 22, borderWidth: 4.5 },
            ],
        },
        hpMul: 1.0,
        sizeMul: 1.0,
        speedMul: 1.0,
        fieldFactor: 0.95,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 30,
        activeSkill: {
            id: "mars_remote_assault",
            name: { zh: "远程突击", en: "Remote Assault" },
            description: {
                zh: "按住 {key} 选择 {minDeployRange}–{maxDeployRange} 距离抛出火箭炮台（{throwFlightSec} 秒落地，{turretHealth} 血，持续 {turretDurationSec} 秒），每 {turretFireIntervalSec} 秒向 {turretRange} 单位内发射追踪小火箭；在场期间自身加速 {speedBonus%}。",
                en: "Hold {key} to throw a {turretHealth}-HP rocket turret {minDeployRange}–{maxDeployRange} units ({throwFlightSec}s flight, {turretDurationSec}s duration, fires homing rockets every {turretFireIntervalSec}s within {turretRange} units) while granting +{speedBonus%} speed.",
            },
            trigger: "hold",
            cooldownSec: 17,
            cooldownStarts: "on_deploy",
            effects: ["speed"],
            params: {
                maxHoldSec: 1.5,
                chargeSec: 1,
                minDeployRange: 200,
                maxDeployRange: 1100,
                throwFlightSec: 0.5,
                turretRadius: 35,
                turretHealth: 90,
                turretDurationSec: 9,
                turretFireIntervalSec: 0.5,
                turretRange: 1000,
                rocketDamageFactor: 0.5,
                rocketPenetrationFactor: 1.5,
                rocketSpeedFactor: 1.3,
                rocketTurnDegPerTick: 4,
                speedBonus: 0.25,
            },
        },
        passiveSkill: {
            id: "mars_mounted_turret",
            name: { zh: "背载炮台", en: "Mounted Turret" },
            description: {
                zh: "技能就绪时炮台背在身上，每 {fireIntervalSec} 秒向 {range} 单位内最近敌人发射一枚追踪小火箭。",
                en: "While the active skill is ready, the mounted turret fires a homing rocket every {fireIntervalSec}s at the nearest enemy within {range} units.",
            },
            effects: [],
            params: {
                fireIntervalSec: 2,
                range: 800,
                rocketDamageFactor: 0.5,
                rocketPenetrationFactor: 1.5,
                rocketSpeedFactor: 1.3,
                rocketTurnDegPerTick: 4,
            },
        },
        template: {
            name: { zh: "炮台火星", en: "Turret Mars" },
            core: "mars",
            weapons: [
                { kind: "rocket", rarity: 7, mount: 0, aim: 0 },
                { kind: "streamliner", rarity: 7, mount: 20, aim: 0 },
                { kind: "streamliner", rarity: 7, mount: 340, aim: 0 },
                { kind: "cannon", rarity: 7, mount: 40, aim: 0 },
                { kind: "frost", rarity: 7, mount: 320, aim: 0 },
                { kind: "autoturret", rarity: 7, mount: 180 },
            ],
        },
    },
    {
        id: "typhon",
        name: { zh: "提丰", en: "Typhon" },
        description: {
            zh: "中型控制核心，自带正面弧形能量护盾，主动发射 3 枚追踪能量球同时施加电磁脉冲、压制与定身。",
            en: "Medium controller protected by a frontal Energy Shield, firing 3 homing blackout orbs that inflict EMP, Suppression, and Lockdown.",
        },
        counterTip: {
            zh: "护盾只挡正面，从侧面打；能量球可以用子弹拦截。",
            en: "Flank around its frontal shield, and shoot down incoming blackout orbs.",
        },
        source: { game: "War Robots", name: "Typhon", faction: "EVOLIFE", role: { zh: "控制", en: "Control" } },
        weightClass: "medium",
        emblem: {
            summary: { zh: "暗色正方封锁框与亮紫斜交叉断电纹", en: "Dark lockdown square with violet diagonal EMP cross and white core" },
            shapes: [
                { sides: 4, size: 0.41, angleDeg: 0, colorId: 22, borderWidth: 5 },
                { sides: 2, size: 0.62, width: 0.17, angleDeg: 45, colorId: 26, borderWidth: 3.5 },
                { sides: 2, size: 0.62, width: 0.17, angleDeg: -45, colorId: 26, borderWidth: 3.5 },
                { sides: 1, size: 0.12, colorId: 21, borderWidth: 3 },
            ],
        },
        hpMul: 1.0,
        sizeMul: 1.0,
        speedMul: 0.98,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 28,
        activeSkill: {
            id: "typhon_blackout",
            name: { zh: "断电", en: "Blackout" },
            description: {
                zh: "每隔 {orbIntervalSec} 秒发射一枚追踪能量球（共 {orbCount} 枚，射程 {orbRange}）；每枚造成 {orbDamage} 伤并施加 {empSec} 秒电磁脉冲、{suppressionRatio%} 压制（{suppressionSec} 秒）与 {lockdownSecPerHit} 秒定身（可累加至 {maxLockdownSec} 秒）。",
                en: "Fires {orbCount} homing orbs every {orbIntervalSec}s ({orbRange} range); each deals {orbDamage} dmg and applies {empSec}s EMP, {suppressionRatio%} Suppression ({suppressionSec}s), and {lockdownSecPerHit}s Lockdown (extends up to {maxLockdownSec}s).",
            },
            trigger: "press",
            cooldownSec: 14,
            cooldownStarts: "on_end",
            effects: ["emp", "suppression", "lockdown"],
            params: {
                orbCount: 3,
                orbIntervalSec: 0.15,
                orbSpeedPerTick: 35,
                orbRange: 1500,
                orbTurnDegPerTick: 3,
                orbLockHalfAngleDeg: 20,
                orbHealth: 10,
                orbDamage: 12,
                empSec: 4,
                suppressionRatio: 0.4,
                suppressionSec: 4,
                lockdownSecPerHit: 1,
                maxLockdownSec: 3,
            },
        },
        passiveSkill: {
            id: "typhon_energy_shield",
            name: { zh: "能量护盾", en: "Energy Shield" },
            description: {
                zh: "车头 ±{arcHalfAngleDeg}° 弧形能量护盾（{radiusMultiplier} 倍车身半径，{maxShield} 耐久），{regenDelaySec} 秒未受击后每秒回复 {regenPerSec}，击破后 {brokenRebuildSec} 秒以 {rebuildRatio%} 恢复。",
                en: "Frontal ±{arcHalfAngleDeg}° Energy Shield ({radiusMultiplier}x body radius, {maxShield} HP) regenerating {regenPerSec}/s after {regenDelaySec}s out of fire, or rebuilding at {rebuildRatio%} {brokenRebuildSec}s after breaking.",
            },
            effects: [],
            params: {
                arcHalfAngleDeg: 40,
                radiusMultiplier: 1.35,
                maxShield: 70,
                regenDelaySec: 3,
                regenPerSec: 7,
                brokenRebuildSec: 6,
                rebuildRatio: 0.5,
            },
        },
        template: {
            name: { zh: "控场提丰", en: "Blackout Typhon" },
            core: "typhon",
            weapons: [
                { kind: "cannon", rarity: 7, mount: 0, aim: 0 },
                { kind: "frost", rarity: 7, mount: 20, aim: 0 },
                { kind: "frost", rarity: 7, mount: 340, aim: 0 },
                { kind: "hunter", rarity: 7, mount: 42, aim: 0 },
                { kind: "gravityshell", rarity: 7, mount: 318, aim: 0 },
                { kind: "autoturret", rarity: 7, mount: 180 },
            ],
        },
    },
    {
        id: "pathfinder",
        name: { zh: "探路者", en: "Pathfinder" },
        description: {
            zh: "中型远程集火指挥核心，远距离锁定敌方施加定身与追踪易伤，协助击杀时为己方回血并叠猎手增益。",
            en: "Medium long-range fire-director that locks and Tracks enemies for Lockdown and vulnerability, healing allies and stacking Hunter on takedowns.",
        },
        counterTip: {
            zh: "被锁定后的 0.5 秒是唯一的躲避窗口，拉开距离或躲到形状后面。",
            en: "The 0.5s lock-on delay is your only escape window — break past 2000 range or take cover.",
        },
        source: { game: "War Robots", name: "Pathfinder", faction: "EVOLIFE", role: { zh: "集火指挥", en: "Support / Mark" } },
        weightClass: "medium",
        emblem: {
            summary: { zh: "白环暗镜瞄准准星与金色锁定靶心", en: "White scope ring and crosshair over dark lens with golden bullseye" },
            shapes: [
                { sides: 1, size: 0.44, colorId: 21, borderWidth: 5 },
                { sides: 1, size: 0.27, colorId: 22, borderWidth: 4 },
                { sides: 2, size: 0.94, width: 0.12, angleDeg: 0, colorId: 21, borderWidth: 3.5 },
                { sides: 2, size: 0.94, width: 0.12, angleDeg: 90, colorId: 21, borderWidth: 3.5 },
                { sides: 1, size: 0.16, colorId: 23, borderWidth: 3.5 },
            ],
        },
        hpMul: 1.0,
        sizeMul: 1.0,
        speedMul: 0.95,
        fieldFactor: 0.92,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 32,
        activeSkill: {
            id: "pathfinder_track",
            name: { zh: "追踪", en: "Track" },
            description: {
                zh: "锁定 {acquireRange} 单位内视野中敌方坦克（{lockDelaySec} 秒延迟，超过 {breakRange} 断开并返还 {failCooldownRefundRatio%} 冷却），施加 {lockdownSec} 秒定身与 {trackSec} 秒追踪（受伤 +{vulnerabilityBonus%}）；目标 {killAssistWindowSec} 秒内阵亡时你和助攻友军回复 {killHealRatio%} 最大血量并获 {hunterStacksOnKill} 层猎手。",
                en: "Locks a visible enemy within {acquireRange} units ({lockDelaySec}s delay, breaks past {breakRange} for {failCooldownRefundRatio%} CD refund), applying {lockdownSec}s Lockdown and {trackSec}s Track (+{vulnerabilityBonus%} damage taken); kills within {killAssistWindowSec}s heal contributors {killHealRatio%} max HP and grant {hunterStacksOnKill} Hunter stack.",
            },
            trigger: "press",
            cooldownSec: 14,
            cooldownStarts: "on_end",
            effects: ["lockdown", "track", "hunter"],
            params: {
                acquireRange: 1600,
                lockDelaySec: 0.5,
                breakRange: 2000,
                failCooldownRefundRatio: 0.5,
                lockdownSec: 2,
                trackSec: 6,
                vulnerabilityBonus: 0.3,
                killAssistWindowSec: 6,
                killHealRatio: 0.25,
                hunterStacksOnKill: 1,
            },
        },
        passiveSkill: {
            id: "pathfinder_weaken",
            name: { zh: "衰弱", en: "Weaken" },
            description: {
                zh: "{charges} 次充能（每 {chargeRecoverSec} 秒恢复一次）；被 {minAttackerRange} 单位外敌人伤害时消耗一层对其施加 {suppressionRatio%} 压制（{suppressionSec} 秒）。",
                en: "{charges} charges ({chargeRecoverSec}s recharge each); taking damage from beyond {minAttackerRange} units spends a charge to inflict {suppressionRatio%} Suppression for {suppressionSec}s on the attacker.",
            },
            charges: 3,
            chargeRecoverSec: 7,
            effects: ["suppression"],
            params: {
                minAttackerRange: 900,
                suppressionRatio: 0.3,
                suppressionSec: 4,
            },
        },
        template: {
            name: { zh: "狙击探路者", en: "Marksman Pathfinder" },
            core: "pathfinder",
            weapons: [
                { kind: "sniper", rarity: 7, mount: 0, aim: 0 },
                { kind: "sniper", rarity: 7, mount: 18, aim: 0 },
                { kind: "laser", rarity: 7, mount: 342, aim: 0 },
                { kind: "mortar", rarity: 7, mount: 40, aim: 0 },
                { kind: "cannon", rarity: 7, mount: 320, aim: 0 },
                { kind: "repairbeam", rarity: 7, mount: 180 },
            ],
        },
    },
    {
        id: "mender",
        name: { zh: "修理工", en: "Mender" },
        description: {
            zh: "中型持续治疗与续航核心，主动释放多段治疗脉冲并获减伤加速，被动每条命提供一次致命伤复苏。",
            en: "Medium healer pulsing team regeneration with bonus DP and speed, backed by a once-per-life fatal-damage Revive.",
        },
        counterTip: {
            zh: "它火力最低；第一次击杀会被复苏挡下，留好第二轮伤害，或者用斩杀。",
            en: "It has low firepower; save a second burst for after Revive or finish it with Execute.",
        },
        source: { game: "War Robots", name: "Mender", faction: "EVOLIFE", role: { zh: "治疗", en: "Healer" } },
        weightClass: "medium",
        emblem: {
            summary: { zh: "暗色圆章与翠绿医疗十字", en: "Dark circular badge with mint-green medic cross" },
            shapes: [
                { sides: 1, size: 0.48, colorId: 22, borderWidth: 5 },
                { sides: 2, size: 0.6, width: 0.2, angleDeg: 0, colorId: 24, borderWidth: 4 },
                { sides: 2, size: 0.6, width: 0.2, angleDeg: 90, colorId: 24, borderWidth: 4 },
            ],
        },
        hpMul: 1.05,
        sizeMul: 1.0,
        speedMul: 1.05,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 26,
        activeSkill: {
            id: "mender_support",
            name: { zh: "支援", en: "Support" },
            description: {
                zh: "{durationSec} 秒内每 {pulseIntervalSec} 秒发出一次脉冲（共 {pulseCount} 次），为自己与 {pulseRadius} 单位内友军各回复 {healRatioPerPulse%} 最大血量（合计 {totalHealRatio%}），期间自身 +{defensePoints} 防御点、加速 {speedBonus%}。",
                en: "Emits {pulseCount} pulses over {durationSec}s (every {pulseIntervalSec}s) healing yourself and allies within {pulseRadius} units for {healRatioPerPulse%} max HP each ({totalHealRatio%} total), while granting +{defensePoints} DP and +{speedBonus%} speed.",
            },
            trigger: "press",
            cooldownSec: 15,
            cooldownStarts: "on_end",
            effects: ["defense", "speed"],
            params: {
                durationSec: 8,
                pulseIntervalSec: 1.15,
                pulseCount: 7,
                pulseRadius: 650,
                healRatioPerPulse: 0.05,
                defensePoints: 100,
                speedBonus: 0.2,
            },
        },
        passiveSkill: {
            id: "mender_revive",
            name: { zh: "复苏", en: "Revive" },
            description: {
                zh: "每条命限触发 {usesPerLife} 次：受到致命伤时改为回复到 {reviveHealthRatio%} 血量并获 {invulnerabilitySec} 秒无敌（斩杀无视复苏）。",
                en: "{usesPerLife} time per life, lethal damage instead restores you to {reviveHealthRatio%} HP with {invulnerabilitySec}s invulnerability (bypassed by Execute).",
            },
            effects: [],
            params: {
                usesPerLife: 1,
                reviveHealthRatio: 0.4,
                invulnerabilitySec: 1.5,
            },
        },
        template: {
            name: { zh: "支援修理工", en: "Support Mender" },
            core: "mender",
            weapons: [
                { kind: "cannon", rarity: 7, mount: 0, aim: 0 },
                { kind: "frost", rarity: 7, mount: 20, aim: 0 },
                { kind: "frost", rarity: 7, mount: 340, aim: 0 },
                { kind: "hunter", rarity: 7, mount: 42, aim: 0 },
                { kind: "hunter", rarity: 7, mount: 318, aim: 0 },
                { kind: "repairbeam", rarity: 7, mount: 90 },
                { kind: "repairbeam", rarity: 7, mount: 270 },
            ],
        },
    },
    {
        id: "shell",
        name: { zh: "贝壳", en: "Shell" },
        description: {
            zh: "重型近战冲撞核心，正面双块物理护盾挡弹，主动冲刺并引发近身爆炸击退同时重建护盾。",
            en: "Heavy brawler guarded by two frontal physical shield plates, surging forward to detonate an Atom blast that knocks enemies back and rebuilds shields.",
        },
        counterTip: {
            zh: "看到它加速就后撤，280 是爆炸半径；它的远程火力很弱。",
            en: "Back away outside the 280-unit blast radius as soon as it accelerates; its long-range firepower is weak.",
        },
        source: { game: "War Robots", name: "Shell", faction: "DSC", role: { zh: "格斗/冲撞", en: "Brawler / Rammer" } },
        weightClass: "heavy",
        emblem: {
            summary: { zh: "暗色重装六边形与橙色八芒原子爆裂星", en: "Dark heavy hex plate with amber 8-point Atom blast star" },
            shapes: [
                { sides: 6, size: 0.42, angleDeg: 30, colorId: 22, borderWidth: 5 },
                { sides: 8, isStar: true, size: 0.36, angleDeg: 0, colorId: 25, borderWidth: 4.5 },
            ],
        },
        hpMul: 1.25,
        sizeMul: 1.15,
        speedMul: 0.9,
        fieldFactor: 1.05,
        knockbackFactor: 0.6,
        baseDefensePoints: 15,
        fpCap: 32,
        activeSkill: {
            id: "shell_atom",
            name: { zh: "原子", en: "Atom" },
            description: {
                zh: "{chargeDurationSec} 秒内加速 {speedBonus%}，结束时在 {blastRadius} 半径内引爆，造成 {blastBaseDamage} + {blastBodyDamagePerPoint}×车身伤害点 伤害并向外强力击退，同时立即重建全部物理护盾板。",
                en: "Gains +{speedBonus%} speed for {chargeDurationSec}s, then blasts a {blastRadius}-unit radius for {blastBaseDamage} + {blastBodyDamagePerPoint} * body-damage points with heavy knockback while rebuilding all physical shield plates.",
            },
            trigger: "press",
            cooldownSec: 7,
            cooldownStarts: "on_end",
            effects: ["speed"],
            params: {
                chargeDurationSec: 1,
                speedBonus: 0.7,
                blastRadius: 280,
                blastBaseDamage: 35,
                blastBodyDamagePerPoint: 4,
                blastKnockbackPerTick: 45,
                rebuildsPhysicalShields: 1,
            },
        },
        passiveSkill: {
            id: "shell_physical_shields",
            name: { zh: "物理护盾", en: "Physical Shields" },
            description: {
                zh: "车头 ±{plateAngleOffsetDeg}° 共 {plateCount} 块 {plateHealth} 生命的物理护盾板抵挡敌方弹体；被毁后 {plateRebuildSec} 秒重建，原子爆炸可立即重建。",
                en: "{plateCount} physical shield plates ({plateHealth} HP each) at ±{plateAngleOffsetDeg}° block enemy projectiles; destroyed plates rebuild after {plateRebuildSec}s or immediately on Atom blast.",
            },
            effects: [],
            params: {
                plateCount: 2,
                plateAngleOffsetDeg: 35,
                plateHealth: 45,
                plateRebuildSec: 10,
            },
        },
        template: {
            name: { zh: "冲撞贝壳", en: "Rammer Shell" },
            core: "shell",
            weapons: [
                { kind: "spikes", rarity: 7 },
                { kind: "harpoon", rarity: 7, mount: 0, aim: 0 },
                { kind: "flamethrower", rarity: 7, mount: 20, aim: 0 },
                { kind: "flamethrower", rarity: 7, mount: 340, aim: 0 },
                { kind: "machinegun", rarity: 7, mount: 40, aim: 0 },
                { kind: "arccoil", rarity: 7, mount: 320 },
                { kind: "thruster", rarity: 7, mount: 160, aim: 180 },
                { kind: "thruster", rarity: 7, mount: 200, aim: 180 },
            ],
        },
    },
    {
        id: "ammit",
        name: { zh: "鳄鱼", en: "Ammit" },
        description: {
            zh: "重型前排承伤核心，展开吸收护盾把抵挡的伤害转化为常驻防御点，内置减速机枪黏住面前敌人。",
            en: "Heavy frontline tank raising an Absorber shield that converts blocked damage into permanent Defense Points, backed by an internal slowing gun.",
        },
        counterTip: {
            zh: "别往吸收护盾上打，它会越打越硬；从侧面、背面打，或者等护盾结束。",
            en: "Stop shooting into its Absorber shield — flank its sides/rear or wait out the 6s shield.",
        },
        source: { game: "War Robots", name: "Ammit", faction: "YAN-DI", role: { zh: "前排/坦克", en: "Frontline Tank" } },
        weightClass: "heavy",
        emblem: {
            summary: { zh: "亮白重型五边形盾徽与反向暗色内五边形", en: "White bastion pentagon with inverted dark inner pentagon" },
            shapes: [
                { sides: 5, size: 0.42, angleDeg: 0, colorId: 21, borderWidth: 5 },
                { sides: 5, size: 0.24, angleDeg: 180, colorId: 22, borderWidth: 4.5 },
            ],
        },
        hpMul: 1.35,
        sizeMul: 1.2,
        speedMul: 0.82,
        fieldFactor: 1.0,
        knockbackFactor: 0.5,
        baseDefensePoints: 25,
        fpCap: 30,
        activeSkill: {
            id: "ammit_defense_absorber",
            name: { zh: "防御吸收", en: "Defense Absorber" },
            description: {
                zh: "{durationSec} 秒内车头 ±{arcHalfAngleDeg}° 展开吸收护盾（{radiusMultiplier} 倍半径）抵挡全部敌方弹体与无人机；每吸收 {damagePerDefensePoint} 伤害获得一点永久防御点（上限 +{maxBonusDefensePoints}，持续到阵亡）。",
                en: "Raises a frontal ±{arcHalfAngleDeg}° Absorber shield ({radiusMultiplier}x radius) for {durationSec}s blocking all enemy projectiles/drones; every {damagePerDefensePoint} damage absorbed grants a permanent DP (up to +{maxBonusDefensePoints} until death).",
            },
            trigger: "press",
            cooldownSec: 15,
            cooldownStarts: "on_end",
            effects: ["defense"],
            params: {
                durationSec: 6,
                arcHalfAngleDeg: 60,
                radiusMultiplier: 1.4,
                damagePerDefensePoint: 10,
                maxBonusDefensePoints: 100,
            },
        },
        passiveSkill: {
            id: "ammit_slowing_sight",
            name: { zh: "减速视线", en: "Slowing Sight" },
            description: {
                zh: "内置机枪每 {fireIntervalSec} 秒自动射击车头 ±{coneHalfAngleDeg}°、{range} 单位内最近敌方坦克，命中施加 {slowPerStack%} 减速（{slowDurationSec} 秒，最多 {maxSlowStacks} 层）。",
                en: "Built-in gun fires every {fireIntervalSec}s at the nearest enemy tank within ±{coneHalfAngleDeg}° and {range} units, applying {slowPerStack%} Slowdown for {slowDurationSec}s (up to {maxSlowStacks} stacks).",
            },
            effects: ["slow"],
            params: {
                fireIntervalSec: 0.5,
                coneHalfAngleDeg: 30,
                range: 800,
                bulletDamageFactor: 0.15,
                bulletSpeedFactor: 1.5,
                slowPerStack: 0.15,
                slowDurationSec: 2,
                maxSlowStacks: 2,
            },
        },
        template: {
            name: { zh: "重装鳄鱼", en: "Bulwark Ammit" },
            core: "ammit",
            weapons: [
                { kind: "harpoon", rarity: 7, mount: 0, aim: 0 },
                { kind: "machinegun", rarity: 7, mount: 20, aim: 0 },
                { kind: "machinegun", rarity: 7, mount: 340, aim: 0 },
                { kind: "frost", rarity: 7, mount: 40, aim: 0 },
                { kind: "frost", rarity: 7, mount: 320, aim: 0 },
                { kind: "autoturret", rarity: 7, mount: 180 },
                { kind: "spikes", rarity: 7 },
            ],
        },
    },
    {
        id: "bagliore",
        name: { zh: "闪光", en: "Bagliore" },
        description: {
            zh: "全场最高火力上限与视野的重型狙击堡垒，可抛出远程传送灯塔调整阵位，停火蓄势强化下一波爆发。",
            en: "Heavy sniper fortress with the highest FP cap and longest vision, throwing a teleport beacon to reposition while charging Primed Shot between volleys.",
        },
        counterTip: {
            zh: "它很慢；贴近打，并先破坏灯塔所在的退路。",
            en: "It is slow — close the distance and pressure or destroy its beacon escape route.",
        },
        source: { game: "War Robots", name: "Bagliore", faction: "YAN-DI", role: { zh: "重型狙击", en: "Heavy Sniper" } },
        weightClass: "heavy",
        emblem: {
            summary: { zh: "金色四角长芒闪光星与亮白菱形灯塔核", en: "Golden 4-point beacon flare with white inner diamond" },
            shapes: [
                { sides: 4, isStar: true, size: 0.48, angleDeg: 0, colorId: 23, borderWidth: 5 },
                { sides: 4, size: 0.2, angleDeg: 45, colorId: 21, borderWidth: 4.5 },
            ],
        },
        hpMul: 1.2,
        sizeMul: 1.12,
        speedMul: 0.78,
        fieldFactor: 0.85,
        knockbackFactor: 0.7,
        baseDefensePoints: 10,
        fpCap: 40,
        activeSkill: {
            id: "bagliore_groundwork",
            name: { zh: "闪光遁走", en: "Groundwork" },
            description: {
                zh: "按住 {key} 抛出 {minDeployRange}–{maxDeployRange} 距离传送灯塔（{throwFlightSec} 秒落地，存在 {beaconDurationSec} 秒，期间自身加速 {speedBonus%}）；期间再按 {key} 立即瞬移至灯塔。",
                en: "Hold {key} to throw a teleport beacon {minDeployRange}–{maxDeployRange} units ({throwFlightSec}s flight, lasts {beaconDurationSec}s with +{speedBonus%} speed); press {key} again to blink to the beacon.",
            },
            trigger: "hold_recast",
            cooldownSec: 15,
            cooldownStarts: "on_recast_or_expire",
            effects: ["speed"],
            params: {
                maxHoldSec: 1.5,
                chargeSec: 1.2,
                minDeployRange: 300,
                maxDeployRange: 1400,
                throwFlightSec: 0.4,
                beaconHealth: 40,
                beaconDurationSec: 20,
                speedBonus: 0.15,
            },
        },
        passiveSkill: {
            id: "bagliore_primed_shot",
            name: { zh: "蓄势", en: "Primed Shot" },
            description: {
                zh: "不开火时每 {chargeIntervalSec} 秒积一层（最多 {maxStacks} 层，每层 +{damageBonusPerStack%} 伤害）；开火时将当前层数转为 {buffDurationSec} 秒增伤，结束后清零重新积。",
                en: "While not firing, builds a stack every {chargeIntervalSec}s (max {maxStacks} stacks, +{damageBonusPerStack%} damage each); firing converts stacks into a {buffDurationSec}s damage boost before resetting.",
            },
            effects: ["damage_boost"],
            params: {
                chargeIntervalSec: 0.5,
                maxStacks: 12,
                damageBonusPerStack: 0.03,
                buffDurationSec: 4,
            },
        },
        template: {
            name: { zh: "重狙闪光", en: "Artillery Bagliore" },
            core: "bagliore",
            weapons: [
                { kind: "sniper", rarity: 7, mount: 0, aim: 0 },
                { kind: "sniper", rarity: 7, mount: 16, aim: 0 },
                { kind: "sniper", rarity: 7, mount: 344, aim: 0 },
                { kind: "destroyer", rarity: 7, mount: 40, aim: 0 },
                { kind: "destroyer", rarity: 7, mount: 320, aim: 0 },
                { kind: "laser", rarity: 7, mount: 180, aim: 180 },
            ],
        },
    },
] as const;

export const CORE_BY_ID: Readonly<Record<CoreId, CoreDef>> = Object.fromEntries(
    CORES.map((c) => [c.id, c])
) as Readonly<Record<CoreId, CoreDef>>;

const SKILL_PLACEHOLDER_RE = /\{([a-zA-Z0-9_]+)(%?)\}/g;

/**
 * Resolve all numeric values available for skill description templates:
 * - all `skill.params` entries
 * - top-level numeric metadata (`cooldownSec`, `charges`, `chargeRecoverSec`)
 * - pure derived values computed from `skill.params` (`maxReduction`, `defenseReduction`, `totalHealRatio`)
 */
export function resolveSkillTemplateValues(skill: ActiveSkillDef | PassiveSkillDef): Record<string, number> {
    const values: Record<string, number> = { ...skill.params };
    if (typeof skill.cooldownSec === "number") values.cooldownSec = skill.cooldownSec;
    if ("charges" in skill && typeof skill.charges === "number") values.charges = skill.charges;
    if ("chargeRecoverSec" in skill && typeof skill.chargeRecoverSec === "number") {
        values.chargeRecoverSec = skill.chargeRecoverSec;
    }

    if (typeof skill.params.minReduction === "number" && typeof skill.params.bonusReduction === "number") {
        values.maxReduction = skill.params.minReduction + skill.params.bonusReduction;
    }
    if (typeof skill.params.defensePoints === "number") {
        values.defenseReduction = skill.params.defensePoints / (100 + skill.params.defensePoints);
    }
    if (typeof skill.params.pulseCount === "number" && typeof skill.params.healRatioPerPulse === "number") {
        values.totalHealRatio = skill.params.pulseCount * skill.params.healRatioPerPulse;
    }

    return values;
}

/** Extract all `{name}` / `{name%}` numbers from a skill description template; `{key}` is the bound key, not a number. */
export function extractSkillTemplatePlaceholders(template: string): Array<{ key: string; percent: boolean }> {
    const out: Array<{ key: string; percent: boolean }> = [];
    for (const m of template.matchAll(SKILL_PLACEHOLDER_RE)) {
        if (m[1] !== "key") out.push({ key: m[1], percent: m[2] === "%" });
    }
    return out;
}

/**
 * Render a skill's description template using its catalog `params` and metadata fields.
 * Throws if any placeholder cannot be resolved, preventing stale or typoed templates.
 */
export function formatSkillDescription(
    skill: ActiveSkillDef | PassiveSkillDef,
    locale: keyof LocalizedText = "zh",
    /** What `{key}` shows: the key the player has bound to the active skill. */
    boundKey = "F"
): string {
    const template = skill.description[locale];
    const values = resolveSkillTemplateValues(skill);
    return template.replace(SKILL_PLACEHOLDER_RE, (_full, key: string, pct: string) => {
        if (key === "key") return boundKey;
        const raw = values[key];
        if (typeof raw !== "number" || !Number.isFinite(raw)) {
            throw new Error(`Unresolved skill template placeholder "{${key}${pct}}" on skill "${skill.id}"`);
        }
        if (pct === "%") {
            return `${formatStatValue(raw * 100)}%`;
        }
        return formatStatValue(raw);
    });
}
