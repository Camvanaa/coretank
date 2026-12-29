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
    readonly delay?: number;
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
            zh: "高机动轻型位移与突袭核心，放下信标后加速增防并随时瞬移撤回获得增伤，原地留下到期或被毁时会爆炸的残影诱饵。",
            en: "High-mobility light flanker that drops a translocation beacon for speed and Defense, then blinks back for a damage boost while leaving an explosive decoy behind.",
        },
        counterTip: {
            zh: "盯住信标的位置，它会回到那里；也别贴着残影打爆它。",
            en: "Watch its beacon position — it will blink back there — and keep distance from its exploding decoy.",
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
        hpMul: 1.0,
        sizeMul: 0.88,
        speedMul: 1.15,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 34,
        activeSkill: {
            id: "phantom_blink",
            name: { zh: "闪烁", en: "Blink" },
            description: {
                zh: "在原地放下位移信标，{durationSec} 秒内加速 {speedBonus%} 并获得 +{defensePoints} 防御点；期间再按 {key} 立即瞬移回信标，加速与防御 {postTeleportBuffSec} 秒后结束，并获得 {postTeleportDamageSec} 秒 +{postTeleportDamageBonus%} 增伤。",
                en: "Drops a teleport beacon and gains +{speedBonus%} speed and +{defensePoints} DP for {durationSec}s; press {key} again to blink back, ending speed/DP {postTeleportBuffSec}s later and gaining +{postTeleportDamageBonus%} damage for {postTeleportDamageSec}s.",
            },
            trigger: "press_recast",
            cooldownSec: 9,
            cooldownStarts: "on_end",
            effects: ["speed", "defense", "damage_boost"],
            params: {
                durationSec: 10,
                speedBonus: 0.45,
                defensePoints: 100,
                postTeleportBuffSec: 1,
                postTeleportDamageBonus: 0.5,
                postTeleportDamageSec: 4,
            },
        },
        passiveSkill: {
            id: "phantom_afterimage",
            name: { zh: "残影", en: "Afterimage" },
            description: {
                zh: "每次瞬移在出发点留下外观相同的诱饵，沿最后方向滑行 {decoyDurationSec} 秒，生命为最大血量的 {decoyHealthRatio%}，优先吸引敌方自动瞄准；到期或被击毁时在半径 {decoyBlastRadius} 内爆炸，造成 {decoyBlastDamage} 伤害（对怪物 {mobDamageFactor} 倍）。",
                en: "Each teleport leaves a gliding decoy for {decoyDurationSec}s with {decoyHealthRatio%} of your max HP that draws enemy auto-aim priority; on expiry or destruction it blasts a {decoyBlastRadius}-unit radius for {decoyBlastDamage} dmg ({mobDamageFactor}x vs mobs).",
            },
            effects: [],
            params: {
                decoyDurationSec: 6,
                decoyHealthRatio: 0.8,
                decoyPriorityTarget: 1,
                decoyBlastRadius: 300,
                decoyBlastDamage: 50,
                mobDamageFactor: 8,
            },
        },
        template: {
            name: { zh: "闪烁幻影", en: "Blink Phantom" },
            core: "phantom",
            weapons: [
                { kind: "machinegun", rarity: 7, mount: 0, aim: 0 },
                { kind: "scattergun", rarity: 7, mount: 22, aim: 0 },
                { kind: "scattergun", rarity: 7, mount: 338, aim: 0 },
                { kind: "venom", rarity: 7, mount: 44, aim: 0 },
                { kind: "venom", rarity: 7, mount: 316, aim: 0 },
                { kind: "thruster", rarity: 7, mount: 155, aim: 180 },
                { kind: "thruster", rarity: 7, mount: 205, aim: 180 },
            ],
        },
    },
    {
        id: "lynx",
        name: { zh: "猞猁", en: "Lynx" },
        description: {
            zh: "高速轻型刺客，靠力场吸收爆发伤害，开技能隐身加速增伤并让内置处决炮与常规武器同时开火，斩杀或击杀敌人时刷新力场并缩减冷却。",
            en: "Fast light assassin protected by a decaying Forcefield, entering Stealth with speed and damage boosts while firing its built-in Execute cannon alongside regular weapons and refunding cooldown and Forcefield on kills.",
        },
        counterTip: {
            zh: "先用持续火力打掉力场，再集火本体；残血时避开它的处决炮，别给它连续击杀刷技能。",
            en: "Chip down its Forcefield with sustained fire before committing; avoid its Execute window when low and deny chain kills.",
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
        hpMul: 0.95,
        sizeMul: 0.88,
        speedMul: 1.18,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 34,
        activeSkill: {
            id: "lynx_ferocity",
            name: { zh: "凶猛", en: "Ferocity" },
            description: {
                zh: "{durationSec} 秒内加速 {speedBonus%}、增伤 {damageBonus%} 并隐身，常规武器照常开火的同时每 {executeFireIntervalSec} 秒同步发射内置处决炮（{executeDamage} 伤，对怪物 {mobDamageFactor} 倍；目标血量低于 {executeThresholdRatio%} 直接斩杀，Boss 与超级怪为 {executeBossThresholdRatio%}）；开火后 {fireStealthBreakSec} 秒显形。击杀或处决敌人缩短本技能冷却 {killCooldownTrimSec} 秒（每轮最多 {maxCycleCooldownTrimSec} 秒）并回复 {killForcefieldRatio%} 力场值（间隔 {killRewardIcdSec} 秒）。",
                en: "Gains +{speedBonus%} speed, +{damageBonus%} damage, and Stealth for {durationSec}s while firing a built-in Execute cannon alongside regular weapons ({executeFireIntervalSec}s reload, {executeDamage} dmg, {mobDamageFactor}x vs mobs; executes below {executeThresholdRatio%} HP, Bosses/Super mobs below {executeBossThresholdRatio%}; firing breaks Stealth for {fireStealthBreakSec}s). Kills trim cooldown by {killCooldownTrimSec}s (max {maxCycleCooldownTrimSec}s/cycle) and restore {killForcefieldRatio%} Forcefield ({killRewardIcdSec}s ICD).",
            },
            trigger: "press",
            cooldownSec: 12,
            cooldownStarts: "on_end",
            effects: ["speed", "damage_boost", "stealth"],
            params: {
                durationSec: 6,
                speedBonus: 0.4,
                damageBonus: 0.4,
                executeFireIntervalSec: 1,
                executeBulletSpeedFactor: 2.0,
                executeDamage: 30,
                mobDamageFactor: 8,
                executeThresholdRatio: 0.25,
                executeBossThresholdRatio: 0.12,
                fireStealthBreakSec: 0.6,
                killCooldownTrimSec: 3,
                killForcefieldRatio: 0.25,
                killRewardIcdSec: 1,
                maxCycleCooldownTrimSec: 6,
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
                maxForcefield: 120,
                minReduction: 0.5,
                bonusReduction: 0.4,
                rechargeDelaySec: 2.5,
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
                { kind: "venom", rarity: 7, mount: 316, aim: 0 },
                { kind: "thruster", rarity: 7, mount: 180, aim: 180 },
            ],
        },
    },
    {
        id: "crisis",
        name: { zh: "危机", en: "Crisis" },
        description: {
            zh: "高火力上限的轻型玻璃大炮，停火 2 秒后自动隐身并加速，破隐开火获得伏击增伤，主动开启超载大幅增伤并破盾。",
            en: "High-firepower light glass cannon that enters Stealth with extra speed between engagements, gains an Ambush damage boost on firing out of stealth, and activates Overpower for +70% damage and Shieldbreaker.",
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
        hpMul: 0.9,
        sizeMul: 0.92,
        speedMul: 1.1,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 38,
        activeSkill: {
            id: "crisis_overpower",
            name: { zh: "超载", en: "Overpower" },
            description: {
                zh: "{durationSec} 秒内造成的伤害 +{damageBonus%}（可与其他增伤相加），并使所有弹体获得破盾效果。",
                en: "Increases damage dealt by +{damageBonus%} (stacks additively with other damage boosts) and grants Shieldbreaker to all projectiles for {durationSec}s.",
            },
            trigger: "press",
            cooldownSec: 7,
            cooldownStarts: "on_end",
            effects: ["damage_boost", "shieldbreaker"],
            params: {
                durationSec: 6,
                damageBonus: 0.7,
            },
        },
        passiveSkill: {
            id: "crisis_prowl",
            name: { zh: "潜伏", en: "Prowl" },
            description: {
                zh: "连续 {stealthDelaySec} 秒不开火、不放技能后进入隐身并加速 {prowlSpeedBonus%}；开火或放技能立刻退出并重新计时，受伤不打断。隐身生效后开火获得 {ambushDurationSec} 秒 +{ambushDamageBonus%} 伏击增伤（内置冷却 {ambushCooldownSec} 秒，可与超载等增伤相加）。",
                en: "Enters Stealth with +{prowlSpeedBonus%} speed after {stealthDelaySec}s without firing or using skills; firing or using skills breaks it immediately, while taking damage does not. Firing from active stealth grants +{ambushDamageBonus%} Ambush damage for {ambushDurationSec}s ({ambushCooldownSec}s ICD; stacks additively with Overpower and other damage boosts).",
            },
            effects: ["stealth", "speed", "damage_boost"],
            params: {
                stealthDelaySec: 2,
                prowlSpeedBonus: 0.2,
                ambushDamageBonus: 0.35,
                ambushDurationSec: 2.5,
                ambushCooldownSec: 4,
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
                { kind: "laser", rarity: 7, mount: 318, aim: 0 },
                { kind: "sniper", rarity: 7, mount: 180, aim: 180 },
            ],
        },
    },
    {
        id: "tick",
        name: { zh: "蜱虫", en: "Tick" },
        description: {
            zh: "中型工程与控制核心，部署 4 个激光机舱压制区域，追加发射追踪抬升火箭控制敌方坦克，濒危时自动光学隐身并回血撤离。",
            en: "Medium engineer/control core deploying 4 laser pods, recasting a homing Levitate/Blind rocket, and triggering emergency optical Invisibility with a heal when burst down.",
        },
        counterTip: {
            zh: "优先清理机舱以断掉持续激光火力，火箭有生命值可用子弹拦截；冷却结束后它能直接重布新机舱。",
            en: "Focus down the laser pods to cut sustained fire, and shoot down the homing rocket; once cooldown ends it can redeploy fresh pods.",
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
        hpMul: 1.1,
        sizeMul: 1.0,
        speedMul: 1.0,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 36,
        activeSkill: {
            id: "tick_swarm",
            name: { zh: "蜂群", en: "Swarm" },
            description: {
                zh: "按住 {key} 选择 {minDeployRange}–{maxDeployRange} 距离部署 {podCount} 个激光机舱（每个 {podHealth} 血，射程 {laserRange}，持续 {podDurationSec} 秒，部署时开始 {cooldownSec} 秒冷却）；机舱在场期间点按 {key} 发射追踪抬升火箭（{rocketDamage} 伤，对怪物 {mobDamageFactor} 倍，施加 {levitateSec} 秒悬浮与 {blindSec} 秒致盲），冷却结束后按住 {key} 可重新部署并移除旧机舱。",
                en: "Hold {key} to deploy {podCount} laser pods ({podHealth} HP each, {laserRange} range, {podDurationSec}s duration, {cooldownSec}s CD starting on deploy) at {minDeployRange}–{maxDeployRange} range; tap {key} while pods are active to launch a homing rocket ({rocketDamage} dmg, {mobDamageFactor}x vs mobs, {levitateSec}s Levitate and {blindSec}s Blind), or hold {key} once cooldown ends to redeploy and replace existing pods.",
            },
            trigger: "hold_recast",
            cooldownSec: 18,
            cooldownStarts: "on_deploy",
            effects: ["levitate", "blind"],
            params: {
                maxHoldSec: 1.5,
                chargeSec: 1,
                minDeployRange: 300,
                maxDeployRange: 1000,
                podCount: 4,
                podFlightSpeedPerTick: 45,
                podTriangleSpacing: 110,
                podDurationSec: 14,
                podRadius: 22,
                podHealth: 100,
                laserRange: 750,
                laserIntervalSec: 0.24,
                laserWidth: 14,
                laserSpeedFactor: 1.7,
                laserDamageFactor: 0.26,
                laserPenetrationFactor: 0.5,
                laserLifeFactor: 0.6,
                rocketSpeedPerTick: 32,
                rocketDurationSec: 2,
                rocketTurnDegPerTick: 5,
                rocketLockHalfAngleDeg: 30,
                rocketHealth: 15,
                rocketDamage: 30,
                mobDamageFactor: 8,
                levitateSec: 1.2,
                blindSec: 3,
            },
        },
        passiveSkill: {
            id: "tick_emergency_cloak",
            name: { zh: "紧急隐形", en: "Emergency Cloak" },
            description: {
                zh: "{burstWindowSec} 秒内损失 ≥ {burstLossRatio%} 最大血量或血量跌破 {lowHpThresholdRatio%} 时，立刻回复 {healRatio%} 最大生命并获得 {invisibilitySec} 秒光学隐身和 {speedBonus%} 加速（冷却 {cooldownSec} 秒）；开火 {fireCancelDelaySec} 秒后解除隐身。",
                en: "Losing >={burstLossRatio%} max HP in {burstWindowSec}s or dropping below {lowHpThresholdRatio%} HP restores {healRatio%} max HP and grants {invisibilitySec}s Invisibility and +{speedBonus%} speed ({cooldownSec}s CD); firing cancels invisibility after {fireCancelDelaySec}s.",
            },
            cooldownSec: 12,
            effects: ["invisibility", "speed"],
            params: {
                burstWindowSec: 1.5,
                burstLossRatio: 0.25,
                lowHpThresholdRatio: 0.3,
                invisibilitySec: 3.5,
                speedBonus: 0.35,
                healRatio: 0.2,
                fireCancelDelaySec: 0.3,
            },
        },
        template: {
            name: { zh: "突击蜱虫", en: "Assault Tick" },
            core: "tick",
            weapons: [
                { kind: "cannon", rarity: 7, mount: 0, aim: 0 },
                { kind: "streamliner", rarity: 7, mount: 35, aim: 0 },
                { kind: "streamliner", rarity: 7, mount: 325, aim: 0 },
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
            zh: "中型换血核心，开启排斥大幅减伤并将大部分所受伤害反射给连线目标并溅射附近敌人，被动提供武器吸血且在排斥期间翻倍。",
            en: "Medium brawler that gains +150 DP while redirecting 60% of pre-mitigation incoming damage to a tethered enemy and splashing nearby foes, backed by weapon lifesteal doubled during Repulse.",
        },
        counterTip: {
            zh: "排斥持续 8 秒，切勿强行对射或挤在被连线队友附近；拉断距离或用中毒（无视防御点）与锈蚀压制其回复。",
            en: "Repulse lasts 8s — do not trade into it or cluster near the tethered target; break tether range or use Poison (bypasses DP) and Rust to curb its healing.",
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
        hpMul: 1.15,
        sizeMul: 1.0,
        speedMul: 1.05,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 36,
        activeSkill: {
            id: "leech_repulse",
            name: { zh: "排斥", en: "Repulse" },
            description: {
                zh: "{durationSec} 秒内获得 +{defensePoints} 防御点（{defenseReduction%} 减伤），连接 {tetherAcquireRange} 单位内敌方目标并将减伤前有效承伤的 {redirectRatio%} 转给对方（超过 {tetherBreakRange} 断开并切换目标），同时以 {splashDamageRatio%} 比例溅射目标周围 {splashRadius} 单位内最多 {splashMaxTargets} 个敌方目标（对 Boss 与超级怪单次反伤上限为目标最大生命的 {bossReflectMaxHpRatio%}）。",
                en: "Gains +{defensePoints} DP ({defenseReduction%} DR) for {durationSec}s and tethers an enemy within {tetherAcquireRange} units (breaks at {tetherBreakRange}), redirecting {redirectRatio%} of non-overflow pre-mitigation damage taken and splashing {splashDamageRatio%} to up to {splashMaxTargets} nearby enemies within {splashRadius} units (single reflect capped at {bossReflectMaxHpRatio%} max HP vs Bosses and Super mobs).",
            },
            trigger: "press",
            cooldownSec: 12,
            cooldownStarts: "on_end",
            effects: ["defense"],
            params: {
                durationSec: 8,
                defensePoints: 150,
                tetherAcquireRange: 1400,
                tetherBreakRange: 1800,
                redirectRatio: 0.6,
                splashRadius: 300,
                splashDamageRatio: 0.5,
                splashMaxTargets: 3,
                bossReflectMaxHpRatio: 0.05,
            },
        },
        passiveSkill: {
            id: "leech_siphon",
            name: { zh: "汲取", en: "Siphon" },
            description: {
                zh: "你的武器（不含技能与反射伤害）对敌人造成伤害的 {lifestealRatio%} 用来治疗自己（每秒上限 {maxHealPerSecRatio%} 最大生命）；排斥期间吸血效果变为 {repulseLifestealMultiplier} 倍（每秒上限提升至 {repulseMaxHealPerSecRatio%} 最大生命）。",
                en: "Heals yourself for {lifestealRatio%} of weapon damage (excluding skills and reflected damage) dealt to enemies (capped at {maxHealPerSecRatio%} max HP/s); during Repulse, lifesteal is {repulseLifestealMultiplier}x (cap raised to {repulseMaxHealPerSecRatio%} max HP/s).",
            },
            effects: [],
            params: {
                lifestealRatio: 0.14,
                repulseLifestealMultiplier: 2,
                maxHealPerSecRatio: 0.12,
                repulseMaxHealPerSecRatio: 0.2,
            },
        },
        template: {
            name: { zh: "四管水蛭", en: "Quad Leech" },
            core: "leech",
            weapons: [
                { kind: "harpoon", rarity: 7, mount: 0, aim: 0 },
                { kind: "machinegun", rarity: 7, mount: 15, aim: 0 },
                { kind: "machinegun", rarity: 7, mount: 345, aim: 0 },
                { kind: "destroyer", rarity: 7, mount: 40, aim: 0 },
                { kind: "flamethrower", rarity: 7, mount: 325, aim: 0 },
                { kind: "spikes", rarity: 7 },
            ],
        },
    },
    {
        id: "mars",
        name: { zh: "火星", en: "Mars" },
        description: {
            zh: "中型炮台核心，背载火箭炮台全程常驻开火，主动抛出高射速远程炮台形成双炮台交叉火力并获得移速加成。",
            en: "Medium turret core whose mounted rocket turret fires continuously alongside a throwable rapid-fire remote turret that also grants a speed boost.",
        },
        counterTip: {
            zh: "远程炮台有 220 生命，先集火拆掉能断掉它的加速和交叉火力；但本体背载炮台仍会持续开火。",
            en: "Focus down the 220-HP remote turret to end its speed boost and crossfire, while watching out for its always-active mounted turret.",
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
        hpMul: 1.1,
        sizeMul: 1.0,
        speedMul: 1.0,
        fieldFactor: 0.95,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 36,
        activeSkill: {
            id: "mars_remote_assault",
            name: { zh: "远程突击", en: "Remote Assault" },
            description: {
                zh: "按住 {key} 选择 {minDeployRange}–{maxDeployRange} 距离抛出火箭炮台（{throwFlightSec} 秒落地，{turretHealth} 血，持续 {turretDurationSec} 秒），每 {turretFireIntervalSec} 秒向 {turretRange} 单位内发射追踪小火箭；在场期间自身加速 {speedBonus%}。",
                en: "Hold {key} to throw a {turretHealth}-HP rocket turret {minDeployRange}–{maxDeployRange} units ({throwFlightSec}s flight, {turretDurationSec}s duration, fires homing rockets every {turretFireIntervalSec}s within {turretRange} units) while granting +{speedBonus%} speed.",
            },
            trigger: "hold",
            cooldownSec: 15,
            cooldownStarts: "on_deploy",
            effects: ["speed"],
            params: {
                maxHoldSec: 1.5,
                chargeSec: 1,
                minDeployRange: 200,
                maxDeployRange: 1100,
                throwFlightSec: 0.5,
                turretRadius: 35,
                turretHealth: 220,
                turretDurationSec: 14,
                turretFireIntervalSec: 0.32,
                turretRange: 1200,
                rocketDamageFactor: 0.65,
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
                zh: "背载火箭炮台常驻开火（不受远程炮台部署与冷却影响），每 {fireIntervalSec} 秒向 {range} 单位内最近敌人发射一枚追踪小火箭。",
                en: "Your mounted rocket turret stays active at all times (even while Remote Assault is deployed or on cooldown), firing a homing rocket every {fireIntervalSec}s at the nearest enemy within {range} units.",
            },
            effects: [],
            params: {
                fireIntervalSec: 0.8,
                range: 1000,
                rocketDamageFactor: 0.65,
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
                { kind: "arccoil", rarity: 7, mount: 90 },
                { kind: "autoturret", rarity: 7, mount: 180 },
            ],
        },
    },
    {
        id: "typhon",
        name: { zh: "提丰", en: "Typhon" },
        description: {
            zh: "中型控制与爆发核心，自带正面宽弧能量护盾，主动发射 5 枚追踪能量球施加电磁脉冲、压制与定身，并触发过载风暴强化输出与机动。",
            en: "Medium controller protected by a wide frontal Energy Shield, firing 5 homing blackout orbs that inflict EMP, Suppression, and Lockdown while triggering Overload Storm.",
        },
        counterTip: {
            zh: "护盾挡正面 ±75°，绕后或打侧后方；能量球可用子弹拦截，断电后注意避开它的过载风暴爆发期。",
            en: "Flank behind its ±75° frontal shield, shoot down blackout orbs, and respect its Overload Storm burst window.",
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
        hpMul: 1.15,
        sizeMul: 1.0,
        speedMul: 1.0,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 36,
        activeSkill: {
            id: "typhon_blackout",
            name: { zh: "断电", en: "Blackout" },
            description: {
                zh: "每隔 {orbIntervalSec} 秒发射一枚追踪能量球（共 {orbCount} 枚，射程 {orbRange}）；每枚造成 {orbDamage} 伤（对怪物 {mobDamageFactor} 倍）并施加 {empSec} 秒电磁脉冲、{suppressionRatio%} 压制（{suppressionSec} 秒）与 {lockdownSecPerHit} 秒定身（可累加至 {maxLockdownSec} 秒）。最后一枚射出后进入过载风暴：{overdriveBaseSec} 秒内伤害 +{overdriveDamageBonus%}、移速 +{overdriveSpeedBonus%}，每命中一枚延长 {overdriveExtendPerHitSec} 秒（上限 {overdriveMaxSec} 秒）。",
                en: "Fires {orbCount} homing orbs every {orbIntervalSec}s ({orbRange} range); each deals {orbDamage} dmg ({mobDamageFactor}x vs mobs) and applies {empSec}s EMP, {suppressionRatio%} Suppression ({suppressionSec}s), and {lockdownSecPerHit}s Lockdown (up to {maxLockdownSec}s). After the final orb launches, enters Overload Storm for {overdriveBaseSec}s (+{overdriveDamageBonus%} damage, +{overdriveSpeedBonus%} speed; +{overdriveExtendPerHitSec}s per orb hit, up to {overdriveMaxSec}s).",
            },
            trigger: "press",
            cooldownSec: 12,
            cooldownStarts: "on_end",
            effects: ["emp", "suppression", "lockdown", "damage_boost", "speed"],
            params: {
                orbCount: 5,
                orbIntervalSec: 0.15,
                orbSpeedPerTick: 35,
                orbRange: 1500,
                orbTurnDegPerTick: 3,
                orbLockHalfAngleDeg: 20,
                orbHealth: 10,
                orbDamage: 16,
                mobDamageFactor: 8,
                empSec: 4,
                suppressionRatio: 0.4,
                suppressionSec: 4,
                lockdownSecPerHit: 1,
                maxLockdownSec: 3,
                overdriveBaseSec: 6,
                overdriveExtendPerHitSec: 1,
                overdriveMaxSec: 10,
                overdriveDamageBonus: 0.5,
                overdriveSpeedBonus: 0.3,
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
                arcHalfAngleDeg: 75,
                radiusMultiplier: 1.35,
                maxShield: 140,
                regenDelaySec: 2,
                regenPerSec: 15,
                brokenRebuildSec: 4,
                rebuildRatio: 0.5,
            },
        },
        template: {
            name: { zh: "控场提丰", en: "Blackout Typhon" },
            core: "typhon",
            weapons: [
                { kind: "cannon", rarity: 7, mount: 12, aim: 0 },
                { kind: "cannon", rarity: 7, mount: 348, aim: 0 },
                { kind: "frost", rarity: 7, mount: 32, aim: 0 },
                { kind: "frost", rarity: 7, mount: 328, aim: 0 },
                { kind: "hunter", rarity: 7, mount: 54, aim: 12 },
                { kind: "gravityshell", rarity: 7, mount: 306, aim: 348 },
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
            zh: "中型团队治疗与攻防支援核心，主动释放大范围脉冲持续回血并提供增伤与防御，被动定期恢复一次致命伤复苏。",
            en: "Medium healer pulsing wide-area regeneration alongside damage and Defense buffs, backed by a recharging fatal-damage Revive.",
        },
        counterTip: {
            zh: "尽量打断它的持续站场并用高爆发集火；复苏每 75 秒恢复一次，留好斩杀或二段伤害收尾。",
            en: "Burst it down before Support out-heals you; Revive recharges every 75s, so save a follow-up burst or Execute.",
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
        hpMul: 1.15,
        sizeMul: 1.0,
        speedMul: 1.05,
        fieldFactor: 1.0,
        knockbackFactor: 1.0,
        baseDefensePoints: 0,
        fpCap: 32,
        activeSkill: {
            id: "mender_support",
            name: { zh: "支援", en: "Support" },
            description: {
                zh: "{durationSec} 秒内每 {pulseIntervalSec} 秒发出一次脉冲（共 {pulseCount} 次），为自己与 {pulseRadius} 单位内友军各回复 {healRatioPerPulse%} 最大血量（合计 {totalHealRatio%}），并附带 +{pulseDamageBonus%} 伤害与 +{pulseDefensePoints} 防御点（持续至下次脉冲后 {pulseBuffExtraSec} 秒，不叠层）；期间自身额外 +{defensePoints} 防御点、加速 {speedBonus%}。",
                en: "Emits {pulseCount} pulses over {durationSec}s (every {pulseIntervalSec}s), healing yourself and allies within {pulseRadius} units for {healRatioPerPulse%} max HP each ({totalHealRatio%} total) while granting +{pulseDamageBonus%} damage and +{pulseDefensePoints} DP until {pulseBuffExtraSec}s after the next pulse (refreshes without stacking); also grants yourself +{defensePoints} DP and +{speedBonus%} speed.",
            },
            trigger: "press",
            cooldownSec: 13,
            cooldownStarts: "on_end",
            effects: ["defense", "speed", "damage_boost"],
            params: {
                durationSec: 8,
                pulseIntervalSec: 1.15,
                pulseCount: 7,
                pulseRadius: 900,
                healRatioPerPulse: 0.08,
                defensePoints: 100,
                speedBonus: 0.2,
                pulseDamageBonus: 0.25,
                pulseDefensePoints: 40,
                pulseBuffExtraSec: 1,
            },
        },
        passiveSkill: {
            id: "mender_revive",
            name: { zh: "复苏", en: "Revive" },
            description: {
                zh: "受到致命伤时改为回复到 {reviveHealthRatio%} 血量并获 {invulnerabilitySec} 秒无敌（斩杀无视复苏）；触发后每 {cooldownSec} 秒恢复一次。",
                en: "Lethal damage instead restores you to {reviveHealthRatio%} HP with {invulnerabilitySec}s invulnerability (bypassed by Execute); recharges every {cooldownSec}s.",
            },
            cooldownSec: 75,
            effects: [],
            params: {
                reviveHealthRatio: 0.7,
                invulnerabilitySec: 2.5,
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
                { kind: "gravityshell", rarity: 7, mount: 180, aim: 180 },
                { kind: "repairbeam", rarity: 7, mount: 90 },
                { kind: "repairbeam", rarity: 7, mount: 270 },
            ],
        },
    },
    {
        id: "shell",
        name: { zh: "贝壳", en: "Shell" },
        description: {
            zh: "重型近战冲撞核心，车身周围 8 块首尾相接的物理护盾全向挡弹，主动减伤加速冲锋并引爆强力原子冲击波同时重建全部护盾。",
            en: "Heavy brawler ringed by 8 interlocking physical shield plates, surging forward with damage reduction to detonate a high-impact Atom blast and rebuild every plate.",
        },
        counterTip: {
            zh: "看到它加速就拉开 400 以上距离，并先打碎几块护盾削弱原子引爆增伤；用穿透范围或破盾火力压制。",
            en: "Back outside the 400-unit blast radius as soon as it surges, and break plates beforehand to cut Atom's intact-plate bonus.",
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
        hpMul: 1.45,
        sizeMul: 1.15,
        speedMul: 0.96,
        fieldFactor: 1.05,
        knockbackFactor: 0.6,
        baseDefensePoints: 15,
        fpCap: 36,
        activeSkill: {
            id: "shell_atom",
            name: { zh: "原子", en: "Atom" },
            description: {
                zh: "{chargeDurationSec} 秒内加速 {speedBonus%} 且所受直接伤害 −{chargeDamageReduction%}，结束时在 {blastRadius} 半径内引爆，造成 {blastBaseDamage} + {blastBodyDamagePerPoint}×车身伤害点 伤害（每块完好物理护盾额外 +{blastIntactPlateBonus%}，对怪物 {mobDamageFactor} 倍）并向外强力击退，随后立即重建全部物理护盾板。",
                en: "Gains +{speedBonus%} speed and −{chargeDamageReduction%} direct damage taken for {chargeDurationSec}s, then blasts a {blastRadius}-unit radius for {blastBaseDamage} + {blastBodyDamagePerPoint} * body-damage points (+{blastIntactPlateBonus%} per intact plate, {mobDamageFactor}x vs mobs) with heavy knockback before rebuilding all physical shield plates.",
            },
            trigger: "press",
            cooldownSec: 5,
            cooldownStarts: "on_end",
            effects: ["speed"],
            params: {
                chargeDurationSec: 1,
                speedBonus: 0.9,
                chargeDamageReduction: 0.4,
                blastRadius: 400,
                blastBaseDamage: 60,
                blastBodyDamagePerPoint: 6,
                blastIntactPlateBonus: 0.08,
                mobDamageFactor: 8,
                blastKnockbackPerTick: 45,
                rebuildsPhysicalShields: 1,
            },
        },
        passiveSkill: {
            id: "shell_physical_shields",
            name: { zh: "物理护盾", en: "Physical Shields" },
            description: {
                zh: "车身周围 {plateCount} 块首尾相接的物理护盾板（每块 {plateHealth} 生命）抵挡各方向敌方弹体；每块被毁后独立 {plateRebuildSec} 秒重建，原子爆炸可立即重建全部。",
                en: "{plateCount} interlocking physical shield plates ({plateHealth} HP each) ring your hull to block incoming projectiles from every direction; each destroyed plate rebuilds independently after {plateRebuildSec}s or immediately on Atom blast.",
            },
            effects: [],
            params: {
                plateCount: 8,
                plateHealth: 60,
                plateRebuildSec: 5,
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
                { kind: "gunner", rarity: 7, mount: 60, aim: 20 },
                { kind: "gunner", rarity: 7, mount: 300, aim: 340 },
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
