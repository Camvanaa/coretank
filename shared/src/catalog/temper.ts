import { CORE_BY_ID, type CoreDef, type CoreId, type PassiveSkillDef } from "./cores";
import type { LocalizedText } from "./i18n";

export const MAX_CORE_TEMPER = 6;
export type CoreTemperLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type ActiveTemperTier = 1 | 2 | 3 | 4 | 5 | 6;

export function clampCoreTemper(temper: unknown): CoreTemperLevel {
    if (typeof temper !== "number" || !Number.isFinite(temper)) return 0;
    return Math.max(0, Math.min(MAX_CORE_TEMPER, Math.trunc(temper))) as CoreTemperLevel;
}

/** Tempering numeric multipliers apply at full 100% strength in all modes (PvE and Colosseum PvP). */
export function temperCombatScale(_isPvp = false): number {
    return 1;
}

/** Interpolate a numeric stat between `base` and `upgraded` when `enabled` (100% in all modes). */
export function temperBonus(base: number, upgraded: number, enabled: boolean, isPvp = false): number {
    if (!enabled) return base;
    return base + (upgraded - base) * temperCombatScale(isPvp);
}

/** Universal Tempering 3 full-level FP cap bonus (+1 FP for 4★, +2 FP for 5★ in all modes including Colosseum PvP). */
export function temperFpBonus(core: Pick<CoreDef, "tier"> | undefined, temper = 0, _isPvp = false): number {
    if (!core || clampCoreTemper(temper) < 3) return 0;
    return core.tier === 5 ? 2 : 1;
}

/** Universal Tempering 3 active cooldown multiplier (−8% for 4★, −10% for 5★ in all modes). */
export function temperCooldownScale(core: Pick<CoreDef, "tier">, temper = 0, isPvp = false): number {
    if (clampCoreTemper(temper) < 3) return 1;
    const reduction = (core.tier === 5 ? 0.1 : 0.08) * temperCombatScale(isPvp);
    return Math.max(0.5, 1 - reduction);
}

/** Universal Tempering 5 core `hpMul` multiplier (×1.08 in all modes). */
export function temperHpScale(temper = 0, isPvp = false): number {
    if (clampCoreTemper(temper) < 5) return 1;
    return 1 + 0.08 * temperCombatScale(isPvp);
}

/** Universal Tempering 5 permanent base DP bonus (+10 DP for 4★, +15 DP for 5★ in all modes). */
export function temperBaseDpBonus(core: Pick<CoreDef, "tier">, temper = 0, isPvp = false): number {
    if (clampCoreTemper(temper) < 5) return 0;
    return Math.round((core.tier === 5 ? 15 : 10) * temperCombatScale(isPvp));
}

/** Universal Tempering 5 passive core numeric multiplier (×1.15 in all modes). */
export function temperPassiveScale(temper = 0, isPvp = false): number {
    if (clampCoreTemper(temper) < 5) return 1;
    return 1 + 0.15 * temperCombatScale(isPvp);
}

/** The hangar and the live kit both apply plate upgrades after talents, before level scaling. */
export function temperPlateSkill(core: CoreId, skill: PassiveSkillDef, temper: number, isPvp = false): PassiveSkillDef {
    if (temper < 4 || (core !== "shell" && core !== "condor")) return skill;
    const params = { ...skill.params }, scale = temperPassiveScale(temper, isPvp);
    const upgrade = CORE_TEMPER_BY_ID[core][3].params;
    params.plateHealth *= scale * temperBonus(1, upgrade.plateHpMul, true, isPvp);
    if (core === "shell") params.plateRebuildSec = temperBonus(params.plateRebuildSec, upgrade.plateRebuildSec, true, isPvp);
    else if (scale !== 1) params.breakHealRatio = Math.min(0.5, params.breakHealRatio * scale);
    return { ...skill, params };
}

export interface CoreTemperNodeDef {
    readonly tier: ActiveTemperTier;
    readonly name: LocalizedText;
    readonly description: LocalizedText;
    readonly params: Readonly<Record<string, number>>;
}

export type CoreTemperTuple = readonly [
    CoreTemperNodeDef,
    CoreTemperNodeDef,
    CoreTemperNodeDef,
    CoreTemperNodeDef,
    CoreTemperNodeDef,
    CoreTemperNodeDef,
];

const text = (zh: string, en: string): LocalizedText => ({ zh, en });

function universalT3(tier: 4 | 5): CoreTemperNodeDef {
    const fp = tier === 5 ? 2 : 1;
    const cd = tier === 5 ? 10 : 8;
    return {
        tier: 3,
        name: text("超频回路", "Overclocked Bus"),
        description: text(
            `满级基础火力点上限 +${fp}；主动技能冷却时间 −${cd}%。`,
            `Full-level base FP cap +${fp}; active skill cooldown −${cd}%.`,
        ),
        params: { fpBonus: fp, cooldownReduction: cd / 100 },
    };
}

function universalT5(tier: 4 | 5): CoreTemperNodeDef {
    const dp = tier === 5 ? 15 : 10;
    return {
        tier: 5,
        name: text("源质重铸", "Essence Reforge"),
        description: text(
            `核心生命倍率 ×1.08（+8%），常驻基础防御点 +${dp}，核心被动技能核心数值 +15%。`,
            `Core HP multiplier ×1.08 (+8%), permanent base Defense Points +${dp}, and core passive numeric values +15%.`,
        ),
        params: { hpBonus: 0.08, baseDpBonus: dp, passiveBonus: 0.15 },
    };
}

function makeChain(
    tier: 4 | 5,
    t1: Omit<CoreTemperNodeDef, "tier">,
    t2: Omit<CoreTemperNodeDef, "tier">,
    t4: Omit<CoreTemperNodeDef, "tier">,
    t6: Omit<CoreTemperNodeDef, "tier">,
): CoreTemperTuple {
    return [
        { tier: 1, ...t1 },
        { tier: 2, ...t2 },
        universalT3(tier),
        { tier: 4, ...t4 },
        universalT5(tier),
        { tier: 6, ...t6 },
    ];
}

export const CORE_TEMPER_BY_ID: Readonly<Record<CoreId, CoreTemperTuple>> = {
    phantom: makeChain(
        4,
        {
            name: text("折光校准", "Refraction Sync"),
            description: text("闪烁信标激活期间装填速度 +12%；瞬移返回时清除减速与定身。", "Blink beacon grants +12% reload rate while active; blinking back cleanses Slow and Lockdown."),
            params: { reloadBonus: 0.12 },
        },
        {
            name: text("相位突刺", "Phase Lunge"),
            description: text("瞬移返回后的 +50% 增伤延长至 5.5 秒，期间炮管无视目标 15% 防御点。", "Post-blink +50% damage boost lasts 5.5s and your weapons ignore 15% target Defense Points."),
            params: { postDamageSec: 5.5, armorIgnore: 0.15 },
        },
        {
            name: text("共振诱饵", "Resonant Decoy"),
            description: text("残影诱饵爆炸半径提升至 380，并对命中目标施加 3 秒 +18% 易伤。", "Decoy blast radius increases to 380 and inflicts +18% vulnerability for 3s."),
            params: { blastRadius: 380, vuln: 0.18, vulnSec: 3 },
        },
        {
            name: text("双生幻影", "Twin Mirage"),
            description: text("常驻造成的伤害 +12%，残影爆炸伤害翻倍；瞬移回信标后 3 秒内可再按一次传回残影位置。", "Permanent +12% damage dealt, 2× decoy blast damage, and a 3s free return-to-decoy recast after blinking back."),
            params: { permDamage: 0.12, blastMul: 2, returnWindowSec: 3 },
        },
    ),
    lynx: makeChain(
        4,
        {
            name: text("快充力场", "Rapid Forcefield"),
            description: text("力场充能延迟缩短至 1.8 秒；开启凶猛立即回复 40% 力场值。", "Forcefield recharge delay drops to 1.8s; casting Ferocity immediately restores 40% Forcefield."),
            params: { rechargeDelaySec: 1.8, castRestoreRatio: 0.4 },
        },
        {
            name: text("追命利爪", "Executioner Fang"),
            description: text("凶猛内置处决炮开火间隔缩短至 0.75 秒，斩杀线提升至普通 28% / Boss 与超级怪 14%。", "Execute cannon fires every 0.75s with execute thresholds raised to 28% (14% vs Bosses & Super mobs)."),
            params: { fireIntervalSec: 0.75, thresholdRatio: 0.28, bossThresholdRatio: 0.14 },
        },
        {
            name: text("幽影连斩", "Shadow Chain"),
            description: text("凶猛期间开火破隐时长增至 0.9 秒以换取每轮击杀缩减冷却上限提升至 8 秒，击杀额外回复 8% 生命。", "Ferocity kill cooldown trim cap rises to 8s/cycle and kills restore 8% max HP (stealth break 0.9s)."),
            params: { fireStealthBreakSec: 0.9, maxCycleTrimSec: 8, killHealRatio: 0.08 },
        },
        {
            name: text("掠食巅峰", "Apex Predator"),
            description: text("力场未耗尽时常驻移速 +10%；凶猛期间物理暴击率 +15% 且无视怪物 25% 硬度。", "+10% move speed while Forcefield holds; during Ferocity gain +15% crit chance and ignore 25% mob hardness."),
            params: { fieldSpeedBonus: 0.1, critChance: 0.15, hardnessIgnore: 0.25 },
        },
    ),
    crisis: makeChain(
        4,
        {
            name: text("余温潜伏", "Lingering Ambush"),
            description: text("潜伏破隐伏击增伤延长至 3.5 秒，内置冷却缩短至 3 秒。", "Prowl Ambush damage boost lasts 3.5s and its internal cooldown drops to 3s."),
            params: { ambushDurationSec: 3.5, ambushCooldownSec: 3 },
        },
        {
            name: text("瞬发超载", "Instant Overpower"),
            description: text("开启超载时立即同步获得满额潜伏伏击增伤（无需先进入隐身）。", "Activating Overpower immediately grants the full Prowl Ambush damage boost."),
            params: { grantAmbushOnCast: 1 },
        },
        {
            name: text("高压导轨", "High-Voltage Rails"),
            description: text("超载期间后坐力 −40%、弹速 +20%；击杀或触发累计战果延长超载 0.8 秒（每轮最多 +2.4 秒）。", "During Overpower: −40% recoil, +20% bullet speed, and kills/Body Count extend duration by 0.8s (up to +2.4s)."),
            params: { recoilReduction: 0.4, bulletSpeedBonus: 0.2, killExtendSec: 0.8, maxExtendSec: 2.4 },
        },
        {
            name: text("绝对零界", "Critical Horizon"),
            description: text("超载增伤提升至 +90%，且对无护盾/力场耗尽目标无视 25% 防御点。", "Overpower damage boost rises to +90% and ignores 25% Defense Points against unshielded targets."),
            params: { damageBonus: 0.9, armorIgnore: 0.25 },
        },
    ),
    tick: makeChain(
        4,
        {
            name: text("迅捷投送", "Swift Pods"),
            description: text("激光机舱飞行速度 +30%，落地后立即完成首轮充能。", "Laser pods fly 30% faster and fire immediately upon landing."),
            params: { flightSpeedMul: 1.3 },
        },
        {
            name: text("五联蜂巢", "Five-Pod Swarm"),
            description: text("蜂群部署机舱数提升至 5 个，机舱激光射程提升至 850。", "Swarm deploys 5 laser pods and increases pod laser range to 850."),
            params: { podCount: 5, laserRange: 850 },
        },
        {
            name: text("应急净化", "Emergency Purge"),
            description: text("紧急隐形触发时回复量提升至 30% 最大生命，并清除减速与定身。", "Emergency Cloak heals 30% max HP and cleanses Slow and Lockdown."),
            params: { healRatio: 0.3 },
        },
        {
            name: text("统御母巢", "Hive Overlord"),
            description: text("任一机舱存活时本体获得 +40 防御点与 +18% 武器增伤；追加指令改为每台存活机舱齐射追踪控制弹。", "While any pod lives, gain +40 DP and +18% weapon damage; recast fires an extra homing rocket."),
            params: { activePodDp: 40, activePodDamage: 0.18, extraRockets: 1 },
        },
    ),
    leech: makeChain(
        4,
        {
            name: text("深层吸附", "Deep Latch"),
            description: text("排斥连线获取距离提升至 1550（断裂距离 2000），开启时清除自身减速。", "Repulse tether range increases to 1550 (breaks at 2000) and cleanses Slow on activation."),
            params: { acquireRange: 1550, breakRange: 2000 },
        },
        {
            name: text("虹吸压迫", "Siphon Pressure"),
            description: text("排斥期间自身武器伤害 +20%，被连线主目标移速 −20%。", "During Repulse gain +20% weapon damage while slowing the tethered target by 20%."),
            params: { damageBonus: 0.2, targetSlow: 0.2 },
        },
        {
            name: text("抗蚀血脉", "Rustproof Veins"),
            description: text("汲取每秒治疗上限提升至 15%（排斥期间 26%），排斥期间受到的锈蚀效果 −30%。", "Siphon healing cap rises to 15%/s (26%/s during Repulse) with 30% Rust resistance while Repulse is active."),
            params: { maxHealRatio: 0.15, repulseMaxHealRatio: 0.26, rustResist: 0.3 },
        },
        {
            name: text("双生血契", "Twin Bloodbond"),
            description: text("排斥同时连线最多 2 个目标（副目标承受 35% 导伤）并削减被连线目标 18% 防御点。", "Repulse tethers up to 2 targets (secondary takes 35% redirect) and shreds 18% Defense Points on tethered enemies."),
            params: { secondaryRedirect: 0.35, armorShred: 0.18 },
        },
    ),
    mars: makeChain(
        4,
        {
            name: text("协同供弹", "Crossfire Feed"),
            description: text("远程炮台在场期间，本体装填速度额外 +14%。", "While the remote turret is active, gain +14% reload rate."),
            params: { reloadBonus: 0.14 },
        },
        {
            name: text("赤焰炮塔", "Pyro Mount"),
            description: text("背载炮台射击间隔缩短至 0.6 秒，每第 3 发火箭附带火元素附着。", "Mounted turret fires every 0.6s and every 3rd rocket applies Pyro."),
            params: { fireIntervalSec: 0.6, pyroEvery: 3 },
        },
        {
            name: text("重装堡垒", "Bastion Turret"),
            description: text("远程炮台持续时间延长至 17 秒并自带 35 防御点。", "Remote turret lasts 17s and gains 35 Defense Points."),
            params: { turretDurationSec: 17, turretDp: 35 },
        },
        {
            name: text("双联火网", "Twin Volley"),
            description: text("远程炮台改为双发连射（第二发 60% 伤害）；双炮台集火同一目标时赋予 3 秒 +18% 易伤。", "Remote turret fires a twin rocket (60% 2nd shot) and dual-focused targets take +18% vulnerability for 3s."),
            params: { secondShotScale: 0.6, crossfireVuln: 0.18 },
        },
    ),
    typhon: makeChain(
        4,
        {
            name: text("高速电弧", "High-Velocity Orbs"),
            description: text("断电能量球飞行速度提升至 42/tick，追踪转向提升至 4.5°/tick。", "Blackout orbs fly at 42/tick with 4.5°/tick homing turn rate."),
            params: { orbSpeed: 42, orbTurnDeg: 4.5 },
        },
        {
            name: text("瞬充神盾", "Aegis Surge"),
            description: text("能量护盾击破重建缩短至 2.8 秒并以 75% 耐久恢复；进入过载风暴立即回复 50% 护盾。", "Broken shield rebuilds in 2.8s at 75% HP; entering Overload Storm restores 50% shield immediately."),
            params: { brokenRebuildSec: 2.8, rebuildRatio: 0.75, stormShieldRestore: 0.5 },
        },
        {
            name: text("绝缘击穿", "Dielectric Breach"),
            description: text("断电能量球命中目标时施加 5 秒 −18% 全元素抗性削减。", "Blackout orbs shred 18% elemental resistance on hit targets for 5s."),
            params: { elemResShred: 0.18, shredSec: 5 },
        },
        {
            name: text("六重雷暴", "Hexa Blackout"),
            description: text("断电能量球增至 6 枚，能量护盾弧度扩展至 ±95°，过载风暴期间额外获得 +20% 装填速度。", "Blackout fires 6 orbs, Energy Shield widens to ±95°, and Overload Storm grants +20% reload rate."),
            params: { orbCount: 6, arcHalfAngleDeg: 95, stormReloadBonus: 0.2 },
        },
    ),
    pathfinder: makeChain(
        4,
        {
            name: text("瞬锁先机", "Snap Lock"),
            description: text("追踪锁定延迟缩短至 0.3 秒；出生时自带 1 层猎手。", "Track lock delay drops to 0.3s and you spawn with 1 Hunter stack."),
            params: { lockDelaySec: 0.3, spawnHunterStacks: 1 },
        },
        {
            name: text("悬赏追猎", "Bounty Hunt"),
            description: text("被追踪目标每损失 6% Boss 血量（普通怪 20%）立即提前为你叠加 1 层猎手（每次追踪最多 2 层）。", "Tracked targets grant 1 Hunter stack early per 6% Boss HP (20% mob HP) lost, up to 2 per Track."),
            params: { bossStepRatio: 0.06, mobStepRatio: 0.2, maxEarlyStacks: 2 },
        },
        {
            name: text("近距威慑", "Close Deterrence"),
            description: text("衰弱触发距离下调至 650 单位外，压制强度提升至 40%，充能恢复缩短至 5.5 秒。", "Weaken triggers beyond 650 units, inflicts 40% Suppression, and recharges in 5.5s."),
            params: { minAttackerRange: 650, suppressionRatio: 0.4, chargeRecoverSec: 5.5 },
        },
        {
            name: text("传奇猎首", "Master Hunter"),
            description: text("追踪易伤提升至 +42%；猎手上限提升至 8 层，叠满时额外获得 +18% 装填与穿透加成。", "Track vulnerability rises to +42%; Hunter caps at 8 stacks and grants +18% reload rate at full stacks."),
            params: { vulnerabilityBonus: 0.42, maxHunterStacks: 8, fullStackReload: 0.18 },
        },
    ),
    mender: makeChain(
        4,
        {
            name: text("急救广播", "Triage Broadcast"),
            description: text("开启支援立即发出第 1 次脉冲，并为范围内友军清除 1 项减速或定身。", "Activating Support triggers the first pulse immediately and cleanses Slow/Lockdown on allies in range."),
            params: { instantFirstPulse: 1 },
        },
        {
            name: text("战术振奋", "Tactical Boost"),
            description: text("支援脉冲附带增伤提升至 +35%，并同步赋予 +12% 装填速度。", "Support pulses grant +35% damage boost and +12% reload rate."),
            params: { pulseDamageBonus: 0.35, pulseReloadBonus: 0.12 },
        },
        {
            name: text("二次起搏", "Second Heartbeat"),
            description: text("复苏冷却缩短至 55 秒，触发复苏时立即重置主动技能支援的冷却。", "Revive cooldown drops to 55s and triggering Revive immediately resets Support's cooldown."),
            params: { reviveCooldownSec: 55, resetActiveOnRevive: 1 },
        },
        {
            name: text("生命力场", "Vital Aegis"),
            description: text("支援脉冲对 900 内最多 3 名敌人造成电击脉冲并施加 3 秒 +15% 易伤；溢出治疗额外提供 +40 防御点。", "Support pulses shock up to 3 enemies within 900 units for +15% vulnerability (3s), and overheal grants +40 extra DP."),
            params: { shockTargets: 3, shockDamage: 24, shockVuln: 0.15, overhealDp: 40 },
        },
    ),
    shell: makeChain(
        4,
        {
            name: text("聚变推进", "Fusion Thrusters"),
            description: text("原子冲锋期间免疫减速与定身，引爆半径提升至 440。", "Immune to Slow and Lockdown during Atom charge; blast radius increases to 440."),
            params: { blastRadius: 440 },
        },
        {
            name: text("破片飞溅", "Shrapnel Burst"),
            description: text("任意物理护盾板被击碎时向正面 260 范围迸发破片（35% 原子基础伤并施加 1 层碎裂）。", "Each broken physical shield plate sprays shrapnel within 260 units for 35% Atom base damage and 1 Cracked stack."),
            params: { shrapnelRadius: 260, shrapnelRatio: 0.35 },
        },
        {
            name: text("合金插板", "Alloy Plating"),
            description: text("物理护盾板单块重建时间缩短至 3.8 秒，单块生命额外 +25%。", "Physical shield plates rebuild in 3.8s with +25% extra plate health."),
            params: { plateRebuildSec: 3.8, plateHpMul: 1.25 },
        },
        {
            name: text("超临界炉", "Supercritical Core"),
            description: text("完好护盾对原子引爆加成提升至 12%/块（满盾 +96%），引爆后 3.5 秒内增伤 +30%。", "Intact-plate Atom bonus rises to +12%/plate (up to +96%) and detonation grants +30% damage for 3.5s."),
            params: { intactPlateBonus: 0.12, postBlastDamage: 0.3, postBlastSec: 3.5 },
        },
    ),
    ammit: makeChain(
        4,
        {
            name: text("高效转化", "Efficient Conversion"),
            description: text("防御吸收每获得 1 点永久防御点所需吸收伤害 −25%。", "Defense Absorber requires 25% less absorbed damage per permanent Defense Point."),
            params: { costScale: 0.75 },
        },
        {
            name: text("反戈蓄力", "Retaliatory Mass"),
            description: text("每通过防御吸收累积 10 点永久防御点，常驻武器伤害 +3.5%。", "Every 10 absorbed permanent Defense Points grants +3.5% weapon damage."),
            params: { damagePerTenDp: 0.035 },
        },
        {
            name: text("沉重凝视", "Heavy Gaze"),
            description: text("减速视线改为双发齐射，叠满 2 层减速时额外施加 20% 压制与 1 层碎裂。", "Slowing Sight fires twin rounds; targets at 2 Slow stacks also suffer 20% Suppression and 1 Cracked stack."),
            params: { twinShot: 1, suppression: 0.2 },
        },
        {
            name: text("不灭巨颚", "Undying Maw"),
            description: text("吸收防御点上限提升至 +150（满层 +52.5% 武器增伤）；护盾展开期间免疫击退并反弹 30% 吸收伤害。", "Max absorbed DP rises to +150 (+52.5% weapon damage); immune to knockback during Absorber."),
            params: { maxBonusDp: 150, knockbackImmune: 1 },
        },
    ),
    bagliore: makeChain(
        4,
        {
            name: text("余韵追射", "Sustained Volley"),
            description: text("蓄势增伤生效期间，击杀或触发累计战果延长增伤 0.8 秒（每轮最多 +2.4 秒）。", "Kills or Body Count extend active Primed Shot damage boost by 0.8s (up to +2.4s per cycle)."),
            params: { extendSec: 0.8, maxExtendSec: 2.4 },
        },
        {
            name: text("灯塔火控", "Beacon Telemetry"),
            description: text("位于灯塔 450 内或瞬移后 4 秒内装填速度 +15%、暴击率 +15%；瞬移时立即获得 6 层蓄势。", "+15% reload rate and +15% crit chance within 450u of your beacon or for 4s after blinking; blinking grants 6 Primed stacks."),
            params: { auraRadius: 450, postBlinkSec: 4, reloadBonus: 0.15, critChance: 0.15, blinkStacks: 6 },
        },
        {
            name: text("隐匿信标", "Cloaked Pylon"),
            description: text("传送灯塔生命值翻倍，且闪光遁走冷却时间 −2 秒。", "Teleport beacon health doubles and Groundwork cooldown drops by 2s."),
            params: { beaconHpMul: 2, cooldownTrimSec: 2 },
        },
        {
            name: text("天光破甲", "Zenith Barrage"),
            description: text("蓄势上限提升至 15 层、每层 +3.5%（满层 +52.5%），满层开火期内武器无视目标 35% 防御点。", "Primed Shot caps at 15 stacks × +3.5% (+52.5% max) and max-stack volleys ignore 35% target Defense Points."),
            params: { maxStacks: 15, bonusPerStack: 0.035, armorIgnore: 0.35 },
        },
    ),
    ravana: makeChain(
        5,
        {
            name: text("净界冲击", "Purging Wave"),
            description: text("超越出相震波半径扩大至 400 并直接清除范围内敌方普通飞行弹体。", "Transcendence exit pulse expands to 400 radius and destroys plain enemy projectiles."),
            params: { pulseRadius: 400, clearProjectiles: 1 },
        },
        {
            name: text("破相神威", "Transcendent Might"),
            description: text("出相爆发增伤提升至 +42%，且持续期间武器无视目标 25% 防御点。", "Post-phase damage boost rises to +42% and weapons ignore 25% target Defense Points."),
            params: { postDamageBonus: 0.42, armorIgnore: 0.25 },
        },
        {
            name: text("涅槃炉芯", "Nirvana Core"),
            description: text("相位期间每秒回复 6% 最大生命；坚毅炉芯触发内置冷却缩短至 5.5 秒。", "Restore 6% max HP/s while Phased; Indomitable internal cooldown drops to 5.5s."),
            params: { phaseHealPerSec: 0.06, icdSec: 5.5 },
        },
        {
            name: text("三相阿修罗", "Threefold Asura"),
            description: text("超越最大充能数提升至 3 层；出相后 1.5 秒内暴击率 +25%、装填速度额外 +35%。", "Transcendence stores 3 charges; exiting Phase grants +25% crit chance and +35% extra reload rate for 1.5s."),
            params: { maxCharges: 3, burstSec: 1.5, critChance: 0.25, extraReload: 0.35 },
        },
    ),
    behemoth: makeChain(
        5,
        {
            name: text("瞬架液压", "Snap Hydraulics"),
            description: text("进入攻城模式时获得 2.5 秒 +80 额外防御点与反冲清零稳定场。", "Entering Siege Mode grants +80 extra Defense Points for 2.5s."),
            params: { entryDp: 80, entrySec: 2.5 },
        },
        {
            name: text("重锤破城", "Siegebreaker Bore"),
            description: text("攻城模式下无视怪物硬度提升至 50%，并额外无视 20% 目标防御点。", "Siege Mode ignores 50% mob hardness and 20% target Defense Points."),
            params: { hardnessIgnore: 0.5, armorIgnore: 0.2 },
        },
        {
            name: text("战地整备", "Field Overhaul"),
            description: text("移动形态移速 +10%；攻城形态每秒额外回复 1.5% 最大生命。", "+10% move speed while mobile; Siege Mode regenerates 1.5% max HP/s."),
            params: { mobileSpeedBonus: 0.1, siegeHealPerSec: 0.015 },
        },
        {
            name: text("移动要塞", "Walking Fortress"),
            description: text("攻城模式移速惩罚由 −60% 减轻至 −25%，且攻城形态额外获得 +18% 装填速度。", "Siege Mode move penalty softens from −60% to −25% and grants +18% reload rate."),
            params: { movePenalty: 0.25, siegeReloadBonus: 0.18 },
        },
    ),
    siren: makeChain(
        5,
        {
            name: text("永冻风暴", "Permafrost Gale"),
            description: text("暴风雪区域延长至 6.5 秒并在落点瞬间立即触发首跳冰霜伤害。", "Blizzard field lasts 6.5s and triggers its first frost tick immediately on cast."),
            params: { stormDurationSec: 6.5, instantFirstTick: 1 },
        },
        {
            name: text("四重冰华", "Quad Cryo Prism"),
            description: text("霜镜共鸣上限提升至 4 层，释放凛冬折跃立即获得 2 层。", "Cryo Resonance caps at 4 stacks and casting Snowstorm Blink immediately grants 2 stacks."),
            params: { maxStacks: 4, castStacks: 2 },
        },
        {
            name: text("镜面严寒", "Mirror Frost"),
            description: text("折光护盾激活期间免疫减速，且反射伤害对攻击者附带冰霜减速。", "Immune to Slow while reflector shield is up, and reflected hits apply Slow."),
            params: { slowImmune: 1, reflectSlow: 0.2 },
        },
        {
            name: text("极光碎冰", "Aurora Shatter"),
            description: text("暴风雪内敌人受到 +28% 独立全易伤，折返或结束时在区域中心引爆极寒冰棱。", "Enemies inside the Blizzard take +28% vulnerability, and ending/recasting triggers a frost burst."),
            params: { stormVuln: 0.28, finaleDamageMul: 2.2 },
        },
    ),
    scorpion: makeChain(
        5,
        {
            name: text("幽影潜袭", "Phantom Sting"),
            description: text("瞬移至敌后时获得 1.2 秒光学隐身，折返信标有效期延长至 9 秒。", "Blinking behind an enemy grants 1.2s Invisibility and extends the return window to 9s."),
            params: { invisSec: 1.2, durationSec: 9 },
        },
        {
            name: text("剧毒死印", "Venomous Mark"),
            description: text("背刺死亡印记易伤提升至 +35%；印记目标阵亡或触发累计战果立即返还 50% 冷却。", "Backstab Deathmark vulnerability rises to +35% and marked kills/Body Count refund 50% cooldown."),
            params: { deathmarkVuln: 0.35, cdRefundRatio: 0.5 },
        },
        {
            name: text("蚀甲毒尾", "Corrosive Tail"),
            description: text("尾刺命中叠加碎裂（削减防御与硬度）；折返信标时回复 15% 最大生命。", "Tail stinger hits apply Cracked, and recasting back heals 15% max HP."),
            params: { recastHealRatio: 0.15 },
        },
        {
            name: text("死神之吻", "Reaper's Kiss"),
            description: text("突袭后 4 秒内弱点洞悉对全角度生效，且额外获得 +20% 暴击率与 +20% 穿甲。", "For 4s after blinking, Expose Weakness applies from all angles with +20% crit chance and +20% DP ignore."),
            params: { omniSec: 4, bonusCrit: 0.2, armorIgnore: 0.2 },
        },
    ),
    nuo: makeChain(
        5,
        {
            name: text("起调和弦", "Opening Chord"),
            description: text("开启协律链接立即获得 4 层协律，并清除自身与链接友军的控制与减速。", "Activating Harmonic Link starts at 4 Harmony stacks and cleanses control/Slow on both linked units."),
            params: { startStacks: 4 },
        },
        {
            name: text("高频协奏", "Allegro Resonance"),
            description: text("满层协律额外提供 +16% 装填速度与 +15% 元素穿透；伴飞无人机射速翻倍。", "Full Harmony stacks grant +16% reload rate and +15% Elemental Pierce; companion drone fire rate doubles."),
            params: { fullReloadBonus: 0.16, fullElemPierce: 0.15, droneIntervalScale: 0.5 },
        },
        {
            name: text("盈溢圣歌", "Overflowing Hymn"),
            description: text("协律链接每秒回复提升至 6% 最大生命，满血时额外提供 +35 防御点。", "Harmonic Link heals 6% max HP/s and grants +35 extra Defense Points while above 95% HP."),
            params: { healPerSecRatio: 0.06, fullHpDp: 35 },
        },
        {
            name: text("双翼交响", "Twin-Wing Symphony"),
            description: text("协律层数上限提升至 14 层（满层 +49% 增伤 / +84 防御点），单人伴飞无人机双发齐射。", "Harmony caps at 14 stacks (+49% damage / +84 DP) and solo companion drone fires twin beams."),
            params: { maxStacks: 14, twinDrone: 1 },
        },
    ),
    condor: makeChain(
        5,
        {
            name: text("破空三振", "Triple Sonic Fan"),
            description: text("开启天穹振鸣瞬间呈扇形齐射 3 道音弧；激活期间武器后坐力 −50%、弹速 +20%。", "Casting Celestialflight immediately fans out 3 sonic arcs and grants −50% recoil and +20% bullet speed."),
            params: { openFanCount: 3, recoilReduction: 0.5, bulletSpeedBonus: 0.2 },
        },
        {
            name: text("深层谐振", "Deep Harmonics"),
            description: text("音波共鸣无视防御点与硬度提升至 45%；主动开启或甲片破碎时获得 4 秒 +18% 装填速度。", "Sonic Resonance ignores 45% DP and hardness; casting or breaking a plate grants +18% reload rate for 4s."),
            params: { resonanceArmorIgnore: 0.45, reloadBonus: 0.18, reloadSec: 4 },
        },
        {
            name: text("相位声障", "Acoustic Barrier"),
            description: text("分段相位甲片耐久 +25%，破碎时净化 1 项减益并赋予 3 秒 +40 防御点。", "Acoustic plate health +25%; breaking a plate cleanses debuffs and grants +40 DP for 3s."),
            params: { plateHpMul: 1.25, breakDp: 40, breakDpSec: 3 },
        },
        {
            name: text("黄金天穹", "Golden Firmament"),
            description: text("天穹振鸣期间对共鸣目标造成的伤害额外 ×1.20，每 1.2 秒加射一道强化金弧，击杀或累计战果修复 1 块甲片。", "Celestialflight deals ×1.20 damage to Resonant targets, fires a golden arc every 1.2s, and repairs 1 plate on kill/Body Count."),
            params: { resonantExtraVuln: 0.2, goldenIntervalSec: 1.2, goldenDamageMul: 1.8 },
        },
    ),
    mauler: makeChain(
        5,
        {
            name: text("坍缩牵引", "Gravitational Collapse"),
            description: text("黑光冲袭距离提升至 560，展开黑光力场瞬间将范围内敌人向中心拉拽 110 单位。", "Dark Light Hook dashes 560 units and pulls enemies 110 units inward when the field opens."),
            params: { dashDistance: 560, pullDist: 110 },
        },
        {
            name: text("黑洞视界", "Event Horizon"),
            description: text("黑光力场独立易伤提升至 +38%、全元素减抗 −25%；每次消解时滞池回复消解量 25% 的生命。", "Dark-Light Field vulnerability rises to +38% and −25% elemental resistance; purging delayed bleed heals 25% of purged damage."),
            params: { fieldVuln: 0.38, elemResShred: 0.25, purgeHealShare: 0.25 },
        },
        {
            name: text("噬光熔炉", "Light-Eater Furnace"),
            description: text("处于黑光力场内获得 10% 全能吸血，时滞熔炉缓伤结算时间延长至 6.5 秒。", "Gain 10% omnivamp inside Dark-Light Field and extend Delayed Meltdown bleed window to 6.5s."),
            params: { omnivamp: 0.1, bleedSec: 6.5 },
        },
        {
            name: text("终焉奇点", "Terminal Singularity"),
            description: text("黑光冲袭最大充能数提升至 3 层，力场内攻击无视 30% 防御点，力场结束时引爆期间累计承伤 12% 的奇点冲击（Boss 上限 8% 最大生命）。", "Dark Light Hook stores 3 charges, ignores 30% DP inside the field, and detonates 12% of damage dealt in-field on end (8% Boss HP cap)."),
            params: { maxCharges: 3, armorIgnore: 0.3, finaleRecordShare: 0.12, bossFinaleCap: 0.08 },
        },
    ),
};

export function getCoreTemperNodes(coreId: CoreId): CoreTemperTuple {
    return CORE_TEMPER_BY_ID[coreId];
}

export function isValidCoreTemperId(coreId: string): coreId is CoreId {
    return Object.prototype.hasOwnProperty.call(CORE_BY_ID, coreId);
}
