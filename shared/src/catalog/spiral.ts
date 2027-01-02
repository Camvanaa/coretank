export interface SpiralLocalizedText {
    readonly zh: string;
    readonly en: string;
}

export interface SpiralPerkDef {
    readonly name: SpiralLocalizedText;
    readonly description: SpiralLocalizedText;
}

export interface SpiralGunStage {
    readonly kind: string;
    readonly wave: number;
}

/** Every 5th wave is a Boss wave ending a 5-wave section. */
export const SPIRAL_BOSS_INTERVAL = 5;

/** Share of overworld mob XP granted per counted Deep Spiral planned-mob kill. */
export const SPIRAL_XP_RATE = 0.3;

/**
 * Preset quick-jump checkpoints shown alongside `maxStart` in the dock wave selector.
 * Players can still pick any integer starting wave in `1..maxStartWave(best)`.
 */
export const SPIRAL_START_CHECKPOINTS: readonly number[] = Object.freeze([
    1, 6, 11, 16, 21, 26, 31, 36, 41, 46, 51, 61, 71, 81, 91, 101,
]);

/**
 * Cumulative waves cleared that award one personal 3-choice perk pick.
 * Early waves build momentum quickly (every 3 waves), mid-to-late waves widen spacing
 * (4 -> 5 -> 6 waves), and picks cap at 8 total (at Wave 36) so skipping to high waves
 * never forces tedious 10+ pick chains and every run keeps distinct build identity.
 */
export const SPIRAL_PICK_MILESTONES: readonly number[] = Object.freeze([
    3, 6, 10, 14, 19, 24, 30, 36,
]);

export const SPIRAL_MAX_PICKS = SPIRAL_PICK_MILESTONES.length;

/**
 * Deep Spiral exclusive weapons in fixed order, phased into Boss wave drop tables
 * (Waves 5, 10, 15, 20, 25). Never sold in shops, Colosseum bounties, or other zones.
 */
export const SPIRAL_GUNS: readonly { kind: string; wave: number }[] = Object.freeze([
    { kind: "tidelance", wave: 5 },
    { kind: "briarburst", wave: 10 },
    { kind: "fulminator", wave: 15 },
    { kind: "rimewheel", wave: 20 },
    { kind: "sunflare", wave: 25 },
]);

const PERK_CATALOG = {
    // --- Ballistics & Offense (6) ---
    twin_fan: {
        name: { zh: "扇翼齐射", en: "Fan Volley" },
        description: {
            zh: "每发射 4 次武器，额外朝瞄准方向 ±18° 射出 2 枚侧翼微弹（冷却 0.48 秒）。",
            en: "Every 4th weapon launch fires 2 extra flanking bolts at ±18° around your aim (0.48s cooldown).",
        },
    },
    seeker_pod: {
        name: { zh: "寻踪微弹", en: "Seeker Salvo" },
        description: {
            zh: "持续开火时每 2.4 秒发射 1 枚追踪微弹，自动锁定 1000 范围内最近的敌人。",
            en: "While firing, launches a homing seeker dart every 2.4s that locks onto the nearest enemy within 1000 units.",
        },
    },
    rail_velocity: {
        name: { zh: "磁轨加速", en: "Rail Accelerator" },
        description: {
            zh: "武器弹体速度 +28%、射程 +22%、非无人机穿透 +20%；静止超过 1 秒时装填速度 +12%。",
            en: "Weapon projectiles gain +28% speed, +22% range, and +20% non-drone penetration; holding still for 1s grants +12% reload speed.",
        },
    },
    shatter_blast: {
        name: { zh: "裂片爆破", en: "Shatter Detonation" },
        description: {
            zh: "击毁敌人时在其位置引爆半径 240 的冲击波，伤害并使周围敌人减速 25%（1.5 秒，冷却 0.4 秒）。",
            en: "Killing an enemy detonates a 240-radius blast that damages nearby foes and slows them by 25% for 1.5s (0.4s cooldown).",
        },
    },
    execution_mark: {
        name: { zh: "猎首印记", en: "Finisher's Mark" },
        description: {
            zh: "命中生命低于 40% 的敌人时施加死亡印记（易伤 +22%，3 秒）；击毁敌人后装填速度 +18%（2.5 秒）。",
            en: "Hitting enemies below 40% HP applies Deathmark (+22% vulnerability for 3s); kills grant +18% reload speed for 2.5s.",
        },
    },
    pierce_tempo: {
        name: { zh: "破盾节奏", en: "Breacher Cadence" },
        description: {
            zh: "释放主动技能后获得 3.5 秒破盾与 +25% 装填；连续开火最多叠加 5 层装填提速（每层 +3%）。",
            en: "Using your active skill grants Shieldbreaker and +25% reload for 3.5s; sustained firing builds up to 5 stacks of +3% reload.",
        },
    },

    // --- Survival & Tempo (6) ---
    aegis_shell: {
        name: { zh: "应激护幕", en: "Emergency Aegis" },
        description: {
            zh: "受非中毒伤害跌破 45% 生命时，获得 0.7 秒相位、4 秒 +120 防御、回复 14% 生命并震退周围敌人（冷却 18 秒）。",
            en: "Dropping below 45% HP from direct damage triggers 0.7s Phase, +120 Defense for 4s, 14% HP heal, and a knockback pulse (18s cooldown).",
        },
    },
    kinetic_siphon: {
        name: { zh: "击破汲能", en: "Kinetic Siphon" },
        description: {
            zh: "击毁敌人回复 6% 最大生命并缩短主动技能冷却 1.2 秒（冷却 0.8 秒）。",
            en: "Killing an enemy restores 6% max HP and trims 1.2s from your active skill cooldown (0.8s cooldown).",
        },
    },
    bastion_plating: {
        name: { zh: "堡垒装甲", en: "Bastion Plating" },
        description: {
            zh: "最大生命 +20%、基础防御 +45、自然回血 +25%；静止超过 0.8 秒时额外获得 +35 防御。",
            en: "+20% max HP, +45 base Defense Points, and +25% natural regen; standing still for 0.8s grants +35 extra Defense Points.",
        },
    },
    slipstream: {
        name: { zh: "滑流机动", en: "Slipstream Drive" },
        description: {
            zh: "移动速度 +12%；受到直接伤害后 1.8 秒内移速再 +24%，且 1.5 秒内减伤 18%（冷却 4 秒）。",
            en: "+12% movement speed; taking direct damage triggers +24% speed for 1.8s and 18% damage reduction for 1.5s (4s cooldown).",
        },
    },
    shock_repulse: {
        name: { zh: "脉冲反震", en: "Repulse Pulse" },
        description: {
            zh: "受直接伤害或释放主动技能时释放半径 300 的震荡波，击退并压制附近敌人 30% 伤害（2.5 秒，冷却 5 秒）。",
            en: "Taking direct damage or using your active skill emits a 300-radius shockwave that knocks back and suppresses foes by 30% for 2.5s (5s cooldown).",
        },
    },
    medic_pulse: {
        name: { zh: "战地共振", en: "Field Resonance" },
        description: {
            zh: "每 6 秒在交战中释放半径 420 的修复脉冲，为自身与范围内队友回复 5% 生命并赋予 2.5 秒 +30 防御。",
            en: "Every 6s in combat, emits a 420-radius repair pulse healing you and nearby allies for 5% max HP and granting +30 Defense for 2.5s.",
        },
    },

    // --- Elemental & Reaction Mastery (6) ---
    elemental_catalyst: {
        name: { zh: "元素催化", en: "Elemental Catalyst" },
        description: {
            zh: "元素反应伤害 +35%；每 3.5 秒武器命中时向 320 范围内至多 2 名敌人传导共鸣电弧并附加 12% 易伤（2.5 秒）。",
            en: "Elemental reaction damage +35%; every 3.5s, weapon hits arc to up to 2 foes within 320 units, applying +12% vulnerability for 2.5s.",
        },
    },
    frost_shatter: {
        name: { zh: "寒潮碎裂", en: "Frost Shatter" },
        description: {
            zh: "元素反应伤害 +20%；每 3.2 秒武器命中触发半径 220 霜爆（35 冰冻值与减速），命中已减速或冻结目标造成额外碎冰伤害。",
            en: "Elemental reaction damage +20%; every 3.2s, weapon hits trigger a 220-radius frost burst (35 freeze + slow), and hitting slowed or frozen foes deals bonus shatter damage.",
        },
    },
    voltaic_chain: {
        name: { zh: "雷链传导", en: "Voltaic Conduit" },
        description: {
            zh: "元素反应伤害 +20%；每 2.5 秒武器命中在 340 范围内跳跃至多 3 次雷链并减速目标，每命中 1 名敌人缩短主动冷却 0.2 秒。",
            en: "Elemental reaction damage +20%; every 2.5s, weapon hits chain lightning across up to 3 foes within 340 units, slowing them and trimming 0.2s active cooldown per hit.",
        },
    },
    ember_trail: {
        name: { zh: "炽燃余波", en: "Scorching Wake" },
        description: {
            zh: "元素反应伤害 +20%；武器命中点燃目标造成 3 秒持续灼烧（冷却 1.4 秒），并使自身获得 3 秒 +10% 增伤。",
            en: "Elemental reaction damage +20%; weapon hits ignite targets for 3s DoT (1.4s cooldown) and grant you +10% damage boost for 3s.",
        },
    },
    verdant_bloom: {
        name: { zh: "蔓生绽放", en: "Verdant Bloom" },
        description: {
            zh: "元素反应伤害 +25%；每 4.5 秒武器命中在目标处绽放半径 250 孢子冲击，伤害敌人并为 320 内自身与队友回复 4% 生命。",
            en: "Elemental reaction damage +25%; every 4.5s, weapon hits bloom a 250-radius spore burst damaging foes and healing you and allies within 320 units for 4% max HP.",
        },
    },
    prismatic_surge: {
        name: { zh: "棱光共鸣", en: "Prismatic Surge" },
        description: {
            zh: "元素反应伤害 +15%；释放主动技能后 5 秒内反应伤害再 +45%、移速 +15%，并向四方齐射 4 枚棱光弹。",
            en: "Elemental reaction damage +15%; using your active skill adds +45% reaction damage and +15% speed for 5s and fires 4 prismatic bolts.",
        },
    },
} as const;

export type SpiralPerkId = keyof typeof PERK_CATALOG;

export const SPIRAL_PERK_IDS: readonly SpiralPerkId[] = Object.freeze(
    Object.keys(PERK_CATALOG) as SpiralPerkId[]
);

export const PERKS: Readonly<Record<string, { name: { zh: string; en: string }; description: { zh: string; en: string } }>> =
    Object.freeze(PERK_CATALOG);

/**
 * Highest selectable starting wave for a player's (or party minimum's) highest cleared wave `best`.
 * Returns `max(1, floor(best * 2 / 3))`, keeping the starting wave below the cleared record once past Wave 1.
 */
export function maxStartWave(best: number): number {
    if (!Number.isFinite(best) || best <= 0) return 1;
    return Math.max(1, Math.floor((Math.floor(best) * 2) / 3));
}

/**
 * Quick-select starting wave presets up to `maxStart`: checkpoints `<= maxStart` plus `maxStart`
 * itself (deduplicated, strictly increasing, always starting at 1 and ending at `maxStart`).
 */
export function startOptions(maxStart: number): number[] {
    const limit = Number.isFinite(maxStart) ? Math.max(1, Math.floor(maxStart)) : 1;
    const out: number[] = [];
    for (let i = 0; i < SPIRAL_START_CHECKPOINTS.length; i++) {
        const w = SPIRAL_START_CHECKPOINTS[i];
        if (w <= limit) out.push(w);
        else break;
    }
    if (out.length === 0) out.push(1);
    if (out[out.length - 1] < limit) out.push(limit);
    return out;
}

/**
 * Quick-select starting waves for a player's (or party minimum's) highest cleared wave `best`.
 * Its last item is `maxStartWave(best)`; any integer wave in `1..maxStart` is selectable.
 * Guaranteed invariant: `startOptions(startWaves(best).at(-1)!)` deep-equals `startWaves(best)`.
 */
export function startWaves(best: number): number[] {
    return startOptions(maxStartWave(best));
}

/**
 * Cumulative number of personal 3-choice perk picks earned after clearing `cleared` waves.
 * Used both during live progression and for skip-wave catch-up picks (`pickCount(startWave - 1)`).
 */
export function pickCount(cleared: number): number {
    if (!Number.isFinite(cleared) || cleared <= 0) return 0;
    const n = Math.floor(cleared);
    let count = 0;
    for (let i = 0; i < SPIRAL_PICK_MILESTONES.length; i++) {
        if (SPIRAL_PICK_MILESTONES[i] <= n) count++;
        else break;
    }
    return count;
}

export function isSpiralBossWave(wave: number): boolean {
    if (!Number.isFinite(wave) || wave < SPIRAL_BOSS_INTERVAL) return false;
    const n = Math.floor(wave);
    return n >= SPIRAL_BOSS_INTERVAL && n % SPIRAL_BOSS_INTERVAL === 0;
}

export function unlockedSpiralGuns(wave: number): readonly { kind: string; wave: number }[] {
    if (!Number.isFinite(wave) || wave < 1) return [];
    const n = Math.floor(wave);
    return SPIRAL_GUNS.filter((gun) => gun.wave <= n);
}
