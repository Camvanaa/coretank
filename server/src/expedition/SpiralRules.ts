import {
    EXPEDITION,
    rollDrop,
    type BossKind,
    type Species,
} from "../../../shared/src/catalog/expedition";
import {
    PERKS,
    SPIRAL_PERK_IDS,
    isSpiralBossWave,
    unlockedSpiralGuns,
    type SpiralPerkId,
} from "../../../shared/src/catalog/spiral";
import { WEAPON_BY_ID, type WeaponId } from "../../../shared/src/catalog/weapons";
import { SERVER_TPS, VisualEventKind } from "../../../shared/src";
import { EntityTags, InputFlags } from "../Const/Enums";
import { Entity } from "../Native/Entity";
import type LivingEntity from "../Entity/Live";
import type Barrel from "../Entity/Tank/Barrel";
import type Bullet from "../Entity/Tank/Projectile/Bullet";
import type TankBody from "../Entity/Tank/TankBody";
import { canHitInArea, livingInCircle } from "../coretank/abilities/area";
import { computeSettledDamage, type CombatActorRef, type KillAttribution } from "../coretank/damage";
import { SkillBullet } from "../coretank/deployables/SkillBullet";
import { eventColor } from "../coretank/eventColor";
import { healTank } from "../coretank/heal";
import type { Fields } from "./Fields";
import type { Mob } from "./Mob";
import { SPIRAL_MAX_REACTION_BONUS, type SpiralTankHooks } from "./SpiralHooks";

export { spiralReactionBonus } from "./SpiralHooks";

// Keep type-only references to Fields and Mob explicit per parallel contract.
export type SpiralArenaRef = Fields;
export type SpiralMobRef = Mob;

export interface WaveSpawnEntry {
    readonly kind: Species;
    readonly rarity: number;
    readonly hp: number;
    readonly delay: number;
    readonly loot?: number;
}

/**
 * Boss species verified to operate cleanly on the open 6000x6000 Spiral island
 * without Colosseum track/court geometry or water shores.
 */
export const SPIRAL_COMPATIBLE_BOSSES: readonly BossKind[] = Object.freeze([
    "guardian",
    "summoner",
    "defender",
    "icebreaker",
    "forgeheart",
    "herald",
    "fallenOverlord",
    "fallenBooster",
]);

interface WaveTheme {
    readonly vanguard: readonly Species[];
    readonly core: readonly Species[];
    readonly elites: readonly Species[];
}

/**
 * Open-island compatible mob themes mapped from the 7 non-Colosseum regions.
 * Excludes Colosseum species, shore-dependent boats (gunboat/torpedoboat),
 * gamemode-dependent mimics, fleeing couriers, paired pylons, segmented wyrms,
 * reviving tombstones, and buried antlions.
 */
const WAVE_THEMES: readonly WaveTheme[] = [
    // 0: Fields
    {
        vanguard: ["square", "triangle", "crasher", "marble"],
        core: ["pentagon", "boulder", "thicket", "snarevine"],
        elites: ["harvester", "hive"],
    },
    // 1: Wastes
    {
        vanguard: ["crasherPack", "charger", "snowball", "mudling"],
        core: ["sandstorm", "frostCrystal", "venomStar", "sporecap"],
        elites: ["icewright", "charger"],
    },
    // 2: Ruins
    {
        vanguard: ["sentry", "burrower", "sucker", "barrel"],
        core: ["shieldBearer", "rocketNest", "magnet", "repairer"],
        elites: ["rogueTank", "carrier"],
    },
    // 3: Stormheights
    {
        vanguard: ["sparkmoth", "windvane", "rodder"],
        core: ["capacitor", "thunderdrum", "jammer"],
        elites: ["railgunner", "capacitor"],
    },
    // 4: Frozen Sea
    {
        vanguard: ["iceskiff", "seamine", "icediver"],
        core: ["iciclespire", "foghorn", "seamine"],
        elites: ["hullcracker", "icediver"],
    },
    // 5: First Forge
    {
        vanguard: ["cindermite", "slagladle", "uncast"],
        core: ["moldpress", "conduitvalve", "heatsink"],
        elites: ["forgehammer", "heatsink"],
    },
    // 6: Citadel
    {
        vanguard: ["wraith", "ember", "mirror"],
        core: ["catapult", "cluster", "prism"],
        elites: ["fallenTank", "alphaPentagon"],
    },
];

const SQUAD_COUNT_FACTOR: readonly number[] = [1, 1.35, 1.65, 1.9];
const SQUAD_MOB_HP_STEP = 0.25;
const MAX_REGULAR_WAVE_UNITS = 52;
const MAX_LATE_REGULAR_WAVE_UNITS = 80;
const MAX_BOSS_ESCORT_UNITS = 26;
const LATE_BATCH_SIZE = 5;
const MIN_LATE_BATCH_INTERVAL = 5;
const SUPER_FIRST_WAVE = 46;
const SUPER_FULL_WAVE = 70;
const SUPER_RATIO_SPAN = SUPER_FULL_WAVE - (SUPER_FIRST_WAVE - 1);
const SUPER_BOSS_FIRST_WAVE = 60;
const SUPER_HP_BASE = 0.04;
const SUPER_BOSS_HP_BASE = 0.04;
const SUPER_HP_GROWTH = 1.06;
const POST_CAP_SCALE_STEP = 0.05;
export const REGULAR_BATCH_DELAYS: readonly number[] = Object.freeze([0, 150, 325, 525]);
const BOSS_ESCORT_DELAYS: readonly number[] = [100, 275];
const WAVE_DEADLINE_BASE_SEC = 40;
const WAVE_DEADLINE_MAX_ADD_SEC = 50;
const WAVE_POST_LAST_BATCH_SEC = 25;
const WAVE_ADVANCE_MAX_REMAINING = 4;

/**
 * Species excluded from Super (rarity 7) selection on the open 6000x6000 Spiral island.
 * Blocks species whose Super skills rely on interior walls (snowball, boulder), non-offensive
 * support healing (repairer), shared-group Formation recruitment/reinforcement (crasher,
 * crasherPack, sparkmoth, cindermite), or already-excluded zone mechanics.
 */
export const SPIRAL_SUPER_EXCLUDED_SPECIES: ReadonlySet<Species> = new Set<Species>([
    "snowball",
    "boulder",
    "repairer",
    "crasher",
    "crasherPack",
    "sparkmoth",
    "cindermite",
    "tombstone",
    "mimic",
    "courier",
    "antlion",
    "pylon",
    "sandWyrm",
    "gunboat",
    "torpedoboat",
    "gladiator",
    "retiarius",
    "ballista",
    "drummer",
    "chariot",
    "beastmaster",
    "beast",
    "champion",
]);

export const COLOSSEUM_EXCLUSIVE_IDS: ReadonlySet<string> = new Set(
    Object.values(WEAPON_BY_ID)
        .filter((w) => w.exclusive === "colosseum")
        .map((w) => w.id)
);

const PERK_CATEGORIES: Readonly<Record<"offense" | "survival" | "elemental", readonly SpiralPerkId[]>> = {
    offense: ["twin_fan", "seeker_pod", "rail_velocity", "shatter_blast", "execution_mark", "pierce_tempo"],
    survival: ["aegis_shell", "kinetic_siphon", "bastion_plating", "slipstream", "shock_repulse", "medic_pulse"],
    elemental: [
        "elemental_catalyst",
        "frost_shatter",
        "voltaic_chain",
        "ember_trail",
        "verdant_bloom",
        "prismatic_surge",
    ],
};

const MAX_SPIRAL_RELOAD_MULTIPLIER = 1.65;
const HOLDING_FIRE_MASK = InputFlags.leftclick | InputFlags.autoFire;
const isHoldingFire = (tank: TankBody): boolean =>
    tank.canFireWeapons() &&
    !tank.isSpawnProtected() &&
    !tank.effects.summary.isPacified &&
    (tank.inputs.flags & HOLDING_FIRE_MASK) !== 0;

const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const round4 = (n: number): number => Math.round(n * 10000) / 10000;

interface LateWaveBand {
    readonly soloCount: number;
    readonly interval: number;
}

function lateWaveBand(wave: number): LateWaveBand {
    if (wave <= 40) return { soloCount: 28, interval: 125 };
    if (wave <= 45) return { soloCount: 31, interval: 100 };
    if (wave <= 50) return { soloCount: 34, interval: 88 };
    if (wave <= 60) return { soloCount: 37, interval: 75 };
    if (wave <= 70) return { soloCount: 40, interval: 63 };
    if (wave <= 80) return { soloCount: 44, interval: 50 };
    if (wave <= 100) return { soloCount: 48, interval: 38 };
    return { soloCount: 52, interval: 38 };
}

function squadMobHpFactor(players: number): number {
    return 1 + SQUAD_MOB_HP_STEP * (players - 1);
}

function rawSuperRatio(wave: number): number {
    if (wave < SUPER_FIRST_WAVE) return 0;
    return Math.min(1, Math.max(0, (wave - (SUPER_FIRST_WAVE - 1)) / SUPER_RATIO_SPAN));
}

function rawSuperShare(wave: number): number {
    if (wave < SUPER_FIRST_WAVE) return 0;
    if (wave <= SUPER_FULL_WAVE) return SUPER_HP_BASE;
    return Math.min(1, SUPER_HP_BASE * Math.pow(SUPER_HP_GROWTH, wave - SUPER_FULL_WAVE));
}

function rawSuperBossShare(wave: number): number {
    if (wave < SUPER_BOSS_FIRST_WAVE) return 0;
    return Math.min(1, SUPER_BOSS_HP_BASE * Math.pow(SUPER_HP_GROWTH, wave - SUPER_FIRST_WAVE));
}

function splitBatchSizes(count: number, targetSize: number): number[] {
    if (count <= 0) return [];
    const batchCount = Math.max(1, Math.ceil(count / targetSize));
    const base = Math.floor(count / batchCount);
    const extra = count % batchCount;
    const sizes: number[] = [];
    for (let i = 0; i < batchCount; i++) {
        sizes.push(i < extra ? base + 1 : base);
    }
    return sizes;
}

/** Super (rarity 7) mob HP and Super-loot share for wave `w >= 46`: 0.04 on Waves 46..70, then min(1, 0.04 * 1.06^(w - 70)). */
export function superHpShare(wave: number): number {
    const w = clampWave(wave);
    if (w < SUPER_FIRST_WAVE) return 0;
    return round4(rawSuperShare(w));
}

/** Super (rarity 7) Boss body HP and Super-loot share for wave `w >= 60`: min(1, 0.04 * 1.06^(w - 46)). */
export function superBossHpShare(wave: number): number {
    const w = clampWave(wave);
    if (w < SUPER_BOSS_FIRST_WAVE) return 0;
    return round4(rawSuperBossShare(w));
}

/** First wave where `min(1, rawSuperShare(w) * squadHp)` reaches 1 for `players` (1..4). */
export function superHpCapWave(players: number): number {
    const p = clampPlayers(players);
    const squadHp = squadMobHpFactor(p);
    let w = SUPER_FIRST_WAVE;
    while (Math.min(1, rawSuperShare(w) * squadHp) < 1) {
        w++;
    }
    return w;
}

function postCapScale(wave: number, players: number): number {
    const over = wave - superHpCapWave(players);
    return over > 0 ? 1 + POST_CAP_SCALE_STEP * over : 1;
}

/** Batch interval in ticks for Wave 36+ (and retry delay for deferred safe-spot placements). */
export function waveBatchInterval(wave: number): number {
    const w = clampWave(wave);
    if (w <= 35) return 150;
    return lateWaveBand(w).interval;
}

/** Living-mob threshold (including carried-over residuals) at which a fully spawned regular wave advances early. */
export function waveAdvanceThreshold(totalPlanned: number): number {
    if (!Number.isFinite(totalPlanned) || totalPlanned <= 0) return 0;
    return Math.min(WAVE_ADVANCE_MAX_REMAINING, Math.floor(Math.floor(totalPlanned) / 5));
}

/**
 * Duration in ticks from wave start until a regular (non-full-clear) wave advances automatically:
 * `max(40 + min(50, wave) seconds, lastSpawnDelay + 25 seconds)`.
 */
export function waveDeadlineTicks(wave: number, lastSpawnDelayTicks: number): number {
    const w = clampWave(wave);
    const lastDelay =
        Number.isFinite(lastSpawnDelayTicks) && lastSpawnDelayTicks > 0 ? Math.floor(lastSpawnDelayTicks) : 0;
    return Math.max(
        (WAVE_DEADLINE_BASE_SEC + Math.min(WAVE_DEADLINE_MAX_ADD_SEC, w)) * SERVER_TPS,
        lastDelay + WAVE_POST_LAST_BATCH_SEC * SERVER_TPS
    );
}

function clampWave(wave: number): number {
    return Number.isFinite(wave) ? Math.max(1, Math.floor(wave)) : 1;
}

function clampPlayers(players: number): number {
    return Number.isFinite(players) ? Math.max(1, Math.min(4, Math.floor(players))) : 1;
}

function safeRandom(random: () => number): number {
    const v = random();
    if (!Number.isFinite(v) || v <= 0) return 0;
    return v >= 1 ? 1 - 1e-12 : v;
}

function sectionThemes(section: number, offsetInSection: number): readonly [WaveTheme, WaveTheme] {
    switch (section) {
        case 1:
            return [WAVE_THEMES[0], WAVE_THEMES[0]];
        case 2:
            return [WAVE_THEMES[1], WAVE_THEMES[1]];
        case 3:
            return [WAVE_THEMES[2], WAVE_THEMES[2]];
        case 4:
            return offsetInSection % 2 === 1
                ? [WAVE_THEMES[3], WAVE_THEMES[4]]
                : [WAVE_THEMES[4], WAVE_THEMES[3]];
        case 5:
            return offsetInSection % 2 === 1
                ? [WAVE_THEMES[5], WAVE_THEMES[6]]
                : [WAVE_THEMES[6], WAVE_THEMES[5]];
        case 6:
            return [WAVE_THEMES[3], WAVE_THEMES[6]];
        case 7:
            return [WAVE_THEMES[6], WAVE_THEMES[5]];
        case 8:
            return [WAVE_THEMES[3 + (offsetInSection % 4)], WAVE_THEMES[3 + ((offsetInSection + 2) % 4)]];
        default: {
            const primary = (section - 1) % WAVE_THEMES.length;
            const secondary = (primary + 2 + (offsetInSection % 3)) % WAVE_THEMES.length;
            return [WAVE_THEMES[primary], WAVE_THEMES[secondary]];
        }
    }
}

interface RegularProfile {
    readonly baseRarity: number;
    readonly peakRarity: number;
    readonly baseHp: number;
    readonly peakHp: number;
    readonly soloCount: number;
    readonly interval?: number;
}

function regularWaveProfile(wave: number): RegularProfile {
    const earlySoloCount = 10 + Math.floor(wave / 2);
    if (wave <= 4) {
        const table: readonly RegularProfile[] = [
            { baseRarity: 0, peakRarity: 1, baseHp: 0.85, peakHp: 0.9, soloCount: earlySoloCount },
            { baseRarity: 0, peakRarity: 1, baseHp: 1.0, peakHp: 1.0, soloCount: earlySoloCount },
            { baseRarity: 1, peakRarity: 1, baseHp: 0.95, peakHp: 1.05, soloCount: earlySoloCount },
            { baseRarity: 1, peakRarity: 2, baseHp: 1.05, peakHp: 0.95, soloCount: earlySoloCount },
        ];
        return table[wave - 1];
    }
    if (wave <= 9) {
        const idx = wave - 6;
        return {
            baseRarity: 2,
            peakRarity: idx >= 2 ? 3 : 2,
            baseHp: idx % 2 === 0 ? 0.92 : 1.05,
            peakHp: idx >= 2 ? 0.9 : 1.05,
            soloCount: earlySoloCount,
        };
    }
    if (wave <= 14) {
        const idx = wave - 11;
        return {
            baseRarity: 3,
            peakRarity: idx >= 2 ? 4 : 3,
            baseHp: idx % 2 === 0 ? 0.92 : 1.05,
            peakHp: idx >= 2 ? 0.9 : 1.05,
            soloCount: earlySoloCount,
        };
    }
    if (wave <= 19) {
        const idx = wave - 16;
        return {
            baseRarity: 4,
            peakRarity: idx >= 2 ? 5 : 4,
            baseHp: idx % 2 === 0 ? 0.92 : 1.04,
            peakHp: idx >= 2 ? 0.85 : 1.04,
            soloCount: earlySoloCount,
        };
    }
    if (wave <= 24) {
        const idx = wave - 21;
        return {
            baseRarity: 5,
            peakRarity: 5,
            baseHp: 0.9 + idx * 0.11,
            peakHp: 1.0 + idx * 0.11,
            soloCount: earlySoloCount,
        };
    }
    if (wave <= 29) {
        const idx = wave - 26;
        return {
            baseRarity: 5,
            peakRarity: 6,
            baseHp: 1.05 + idx * 0.08,
            peakHp: 0.55 + idx * 0.05,
            soloCount: earlySoloCount,
        };
    }
    if (wave <= 34) {
        const idx = wave - 31;
        return {
            baseRarity: 5,
            peakRarity: 6,
            baseHp: 1.15 + idx * 0.08,
            peakHp: 0.72 + idx * 0.06,
            soloCount: earlySoloCount,
        };
    }
    const band = lateWaveBand(wave);
    if (wave <= 39) {
        const idx = wave - 36;
        return {
            baseRarity: 6,
            peakRarity: 6,
            baseHp: 0.55 + idx * 0.1,
            peakHp: 0.65 + idx * 0.1,
            soloCount: band.soloCount,
            interval: band.interval,
        };
    }
    return {
        baseRarity: 6,
        peakRarity: 6,
        baseHp: 0.9,
        peakHp: 1.0,
        soloCount: band.soloCount,
        interval: band.interval,
    };
}

interface BossProfile {
    readonly bossRarity: number;
    readonly bossHp: number;
    readonly escortRarity: number;
    readonly escortHp: number;
    readonly soloEscorts?: number;
    readonly escortInterval?: number;
    readonly bossLoot?: number;
}

function bossWaveProfile(wave: number): BossProfile {
    switch (wave) {
        case 5:
            return { bossRarity: 2, bossHp: 0.75, escortRarity: 1, escortHp: 0.95 };
        case 10:
            return { bossRarity: 3, bossHp: 0.75, escortRarity: 2, escortHp: 0.95 };
        case 15:
            return { bossRarity: 4, bossHp: 0.75, escortRarity: 3, escortHp: 0.95 };
        case 20:
            return { bossRarity: 5, bossHp: 0.7, escortRarity: 4, escortHp: 0.95 };
        case 25:
            return { bossRarity: 6, bossHp: 0.45, escortRarity: 5, escortHp: 0.95 };
        case 30:
            return { bossRarity: 6, bossHp: 0.65, escortRarity: 5, escortHp: 1.05 };
        case 35:
            return { bossRarity: 6, bossHp: 0.85, escortRarity: 5, escortHp: 1.15 };
        case 40:
            return { bossRarity: 6, bossHp: 1.0, escortRarity: 6, escortHp: 0.55 };
        default: {
            const band = lateWaveBand(wave);
            const soloEscorts = Math.min(13, 5 + 2 * Math.floor((wave - 45) / 10)) + 2;
            if (wave === 45) {
                return { bossRarity: 6, bossHp: 1.0, escortRarity: 6, escortHp: 0.6, soloEscorts, escortInterval: band.interval };
            }
            if (wave === 50) {
                return { bossRarity: 6, bossHp: 1.25, escortRarity: 6, escortHp: 0.6, soloEscorts, escortInterval: band.interval };
            }
            if (wave === 55) {
                return { bossRarity: 6, bossHp: 1.5, escortRarity: 6, escortHp: 0.6, soloEscorts, escortInterval: band.interval };
            }
            const share = rawSuperBossShare(wave);
            return {
                bossRarity: wave >= SUPER_BOSS_FIRST_WAVE ? 7 : 6,
                bossHp: share,
                escortRarity: 6,
                escortHp: 0.6,
                soloEscorts,
                escortInterval: band.interval,
                bossLoot: round4(share),
            };
        }
    }
}

/**
 * Deterministic spawn plan for Deep Spiral wave `wave` and squad size `players` (1..4).
 * Waves 1..35 regular waves spawn in 4 staggered batches (0 / 150 / 325 / 525 ticks).
 * Wave 36+ scales via higher unit density, faster continuous ~5-mob batches, and phased
 * Super (rarity 7) mobs from Wave 46+ (Super Bosses from Wave 60+) with share-based HP/loot.
 */
export function planWave(
    wave: number,
    players: number
): { kind: Species; rarity: number; hp: number; delay: number; loot?: number }[] {
    const w = clampWave(wave);
    const p = clampPlayers(players);
    const section = Math.ceil(w / 5);
    const offset = ((w - 1) % 5) + 1;
    const [primary, secondary] = sectionThemes(section, offset);

    const pickSuperKind = (list: readonly Species[], idx: number, theme: WaveTheme): Species => {
        for (let step = 0; step < list.length; step++) {
            const candidate = list[(idx + step) % list.length];
            if (!SPIRAL_SUPER_EXCLUDED_SPECIES.has(candidate)) return candidate;
        }
        for (const candidate of theme.elites) {
            if (!SPIRAL_SUPER_EXCLUDED_SPECIES.has(candidate)) return candidate;
        }
        return primary.elites.find((k) => !SPIRAL_SUPER_EXCLUDED_SPECIES.has(k)) ?? primary.elites[0];
    };

    if (isSpiralBossWave(w)) {
        const bossKind = SPIRAL_COMPATIBLE_BOSSES[(section - 1) % SPIRAL_COMPATIBLE_BOSSES.length];
        const bp = bossWaveProfile(w);
        const bossSquadHp = 1 + 0.55 * (p - 1);
        const escortSquadHp = squadMobHpFactor(p);
        const escortPool: readonly Species[] = [...primary.vanguard, ...primary.core.filter((k) => k !== "repairer")];

        if (w <= 40) {
            const out: { kind: Species; rarity: number; hp: number; delay: number; loot?: number }[] = [
                {
                    kind: bossKind,
                    rarity: bp.bossRarity,
                    hp: Math.max(0.1, round3(bp.bossHp * bossSquadHp)),
                    delay: 0,
                },
            ];
            const soloEscorts = 4 + Math.floor(w / 10);
            const escortCount = Math.min(
                MAX_BOSS_ESCORT_UNITS,
                Math.max(1, Math.round(soloEscorts * SQUAD_COUNT_FACTOR[p - 1]))
            );
            for (let i = 0; i < escortCount; i++) {
                const kind = escortPool[(w * 3 + i * 2) % escortPool.length];
                const delay = BOSS_ESCORT_DELAYS[i < Math.ceil(escortCount / 2) ? 0 : 1];
                out.push({
                    kind,
                    rarity: bp.escortRarity,
                    hp: Math.max(0.1, round3(bp.escortHp * escortSquadHp)),
                    delay,
                });
            }
            return out;
        }

        const isSuperBoss = bp.bossRarity === 7;
        const bossEntry: { kind: Species; rarity: number; hp: number; delay: number; loot?: number } = isSuperBoss
            ? {
                  kind: bossKind,
                  rarity: 7,
                  hp: Math.min(1, round4(bp.bossHp * bossSquadHp)),
                  delay: 0,
                  loot: bp.bossLoot,
              }
            : {
                  kind: bossKind,
                  rarity: bp.bossRarity,
                  hp: Math.max(0.1, round3(bp.bossHp * bossSquadHp)),
                  delay: 0,
              };
        const out: { kind: Species; rarity: number; hp: number; delay: number; loot?: number }[] = [bossEntry];
        const g = postCapScale(w, p);
        const baseEscortCount = Math.min(
            MAX_BOSS_ESCORT_UNITS,
            Math.max(1, Math.round((bp.soloEscorts ?? 5) * SQUAD_COUNT_FACTOR[p - 1]))
        );
        const escortCount = Math.round(baseEscortCount * g);
        const superEscorts =
            w >= SUPER_FIRST_WAVE
                ? Math.min(escortCount, Math.max(0, Math.round(escortCount * rawSuperRatio(w))))
                : 0;
        const regularEscorts = escortCount - superEscorts;
        const escortSuperShare = superEscorts > 0 ? rawSuperShare(w) : 0;
        const escortSuperHp = superEscorts > 0 ? Math.min(1, round4(escortSuperShare * escortSquadHp)) : 0;
        const escortSuperLoot = superEscorts > 0 ? round4(escortSuperShare) : 0;
        const baseEscortInterval = bp.escortInterval ?? lateWaveBand(w).interval;
        const escortInterval =
            g > 1 ? Math.max(MIN_LATE_BATCH_INTERVAL, Math.round(baseEscortInterval / g)) : baseEscortInterval;
        const escortBatches = splitBatchSizes(escortCount, LATE_BATCH_SIZE);
        let escortIndex = 0;
        for (let b = 0; b < escortBatches.length; b++) {
            const delay = (b + 1) * escortInterval;
            for (let j = 0; j < escortBatches[b]; j++) {
                const isSuper = escortIndex >= regularEscorts;
                if (isSuper) {
                    const kind = pickSuperKind(escortPool, w * 3 + escortIndex * 2, primary);
                    out.push({
                        kind,
                        rarity: 7,
                        hp: escortSuperHp,
                        delay,
                        loot: escortSuperLoot,
                    });
                } else {
                    const kind = escortPool[(w * 3 + escortIndex * 2) % escortPool.length];
                    out.push({
                        kind,
                        rarity: bp.escortRarity,
                        hp: Math.max(0.1, round3(bp.escortHp * escortSquadHp)),
                        delay,
                    });
                }
                escortIndex++;
            }
        }
        return out;
    }

    const prof = regularWaveProfile(w);
    const squadHp = squadMobHpFactor(p);

    if (w >= 36) {
        const band = lateWaveBand(w);
        const g = postCapScale(w, p);
        const baseTotal = Math.min(
            MAX_LATE_REGULAR_WAVE_UNITS,
            Math.max(4, Math.round(prof.soloCount * SQUAD_COUNT_FACTOR[p - 1]))
        );
        const total = Math.round(baseTotal * g);
        const superCount =
            w >= SUPER_FIRST_WAVE
                ? Math.min(total, Math.max(1, Math.round(total * rawSuperRatio(w))))
                : 0;
        const batches = splitBatchSizes(total, LATE_BATCH_SIZE);
        const interval = g > 1 ? Math.max(MIN_LATE_BATCH_INTERVAL, Math.round(band.interval / g)) : band.interval;

        const delays: number[] = [];
        for (let b = 0; b < batches.length; b++) {
            const d = b * interval;
            for (let j = 0; j < batches[b]; j++) {
                delays.push(d);
            }
        }

        const out: { kind: Species; rarity: number; hp: number; delay: number; loot?: number }[] = [];
        let repairers = 0;
        const pickSafe = (list: readonly Species[], idx: number): Species => {
            const candidate = list[idx % list.length];
            if (candidate === "repairer") {
                if (repairers >= 1) return list[(idx + 1) % list.length];
                repairers++;
            }
            return candidate;
        };

        const baseMobHp = Math.max(0.1, round3(prof.baseHp * squadHp));
        const eliteMobHp = Math.max(0.1, round3(prof.peakHp * squadHp));
        const share = superCount > 0 ? rawSuperShare(w) : 0;
        const superHp = superCount > 0 ? Math.min(1, round4(share * squadHp)) : 0;
        const superLoot = superCount > 0 ? round4(share) : 0;

        if (offset === 4) {
            // Pre-Boss Surge Waves (Waves 39, 44, 49, 54, ...): preserve dual-species theme.
            const eliteCount = Math.max(1, Math.floor(total / 5));
            const rushAndCore = total - eliteCount;
            const midAnchorIdx = Math.max(0, Math.floor(total * 0.55));
            const hasMidAnchor = midAnchorIdx < rushAndCore;
            const anchorCount = eliteCount + (hasMidAnchor ? 1 : 0);
            const anchorKind =
                superCount > 0
                    ? pickSuperKind(primary.elites, section, primary)
                    : primary.elites[section % primary.elites.length];
            const rushKind =
                superCount > anchorCount
                    ? pickSuperKind(primary.vanguard, section, primary)
                    : primary.vanguard[section % primary.vanguard.length];

            // Promote anchor slots first (trailing elites from end, then mid-wave anchor), then rush slots from end.
            const superSlots = new Set<number>();
            for (let i = total - 1; i >= rushAndCore && superSlots.size < superCount; i--) {
                superSlots.add(i);
            }
            if (hasMidAnchor && superSlots.size < superCount) {
                superSlots.add(midAnchorIdx);
            }
            for (let i = rushAndCore - 1; i >= 0 && superSlots.size < superCount; i--) {
                if (!superSlots.has(i)) superSlots.add(i);
            }

            for (let i = 0; i < total; i++) {
                const isElite = i >= rushAndCore;
                const isAnchor = isElite || (hasMidAnchor && i === midAnchorIdx);
                const kind = isAnchor ? anchorKind : rushKind;
                if (superSlots.has(i)) {
                    out.push({
                        kind,
                        rarity: 7,
                        hp: superHp,
                        delay: delays[i],
                        loot: superLoot,
                    });
                } else {
                    out.push({
                        kind,
                        rarity: prof.baseRarity,
                        hp: isElite ? eliteMobHp : baseMobHp,
                        delay: delays[i],
                    });
                }
            }
        } else {
            const eliteCount = Math.max(1, Math.floor(total / 5));
            const nonElites = total - eliteCount;
            const vanguardCount = Math.min(nonElites, Math.ceil(total * 0.4));
            const coreCount = nonElites - vanguardCount;
            const superStart = total - superCount;

            for (let i = 0; i < total; i++) {
                const isSuper = i >= superStart;
                let list: readonly Species[];
                let idx: number;
                let theme: WaveTheme;
                let regularHp: number;
                if (i < vanguardCount) {
                    theme = i % 3 === 2 ? secondary : primary;
                    list = theme.vanguard;
                    idx = w + i;
                    regularHp = baseMobHp;
                } else if (i < vanguardCount + coreCount) {
                    const ci = i - vanguardCount;
                    theme = ci % 3 === 1 ? secondary : primary;
                    list = theme.core;
                    idx = w * 2 + ci;
                    regularHp = baseMobHp;
                } else {
                    const ei = i - (vanguardCount + coreCount);
                    theme = ei % 2 === 1 ? secondary : primary;
                    list = theme.elites;
                    idx = w + ei;
                    regularHp = eliteMobHp;
                }

                if (isSuper) {
                    out.push({
                        kind: pickSuperKind(list, idx, theme),
                        rarity: 7,
                        hp: superHp,
                        delay: delays[i],
                        loot: superLoot,
                    });
                } else {
                    out.push({
                        kind: pickSafe(list, idx),
                        rarity: prof.baseRarity,
                        hp: regularHp,
                        delay: delays[i],
                    });
                }
            }
        }

        return out;
    }

    const total = Math.min(
        MAX_REGULAR_WAVE_UNITS,
        Math.max(4, Math.round(prof.soloCount * SQUAD_COUNT_FACTOR[p - 1]))
    );

    // Split units into 4 staggered batches at 0 / 150 / 325 / 525 ticks: floor(n/6), floor(n/4), floor(n/4), rest.
    const batch0 = Math.floor(total / 6);
    const batch1 = Math.floor(total / 4);
    const batch2 = Math.floor(total / 4);
    const batch3 = total - batch0 - batch1 - batch2;
    const eliteSlots = Math.min(batch3, Math.max(1, Math.floor(total / 5)));

    const out: { kind: Species; rarity: number; hp: number; delay: number; loot?: number }[] = [];
    let repairers = 0;
    const baseMobHp = Math.max(0.1, round3(prof.baseHp * squadHp));
    const peakMobHp = Math.max(0.1, round3(prof.peakHp * squadHp));

    // Pre-Boss Surge Waves (Waves 9, 14, 19, 24, ...): deterministic adaptation of classic
    // special waves focusing on 2 thematic species (vanguard rush + elite anchor).
    if (w >= 9 && offset === 4) {
        const rushKind = primary.vanguard[section % primary.vanguard.length];
        const anchorKind = primary.elites[section % primary.elites.length];
        for (let i = 0; i < batch0; i++) {
            out.push({
                kind: rushKind,
                rarity: prof.baseRarity,
                hp: baseMobHp,
                delay: REGULAR_BATCH_DELAYS[0],
            });
        }
        for (let i = 0; i < batch1; i++) {
            out.push({
                kind: rushKind,
                rarity: prof.baseRarity,
                hp: baseMobHp,
                delay: REGULAR_BATCH_DELAYS[1],
            });
        }
        for (let i = 0; i < batch2; i++) {
            const isAnchor = i === batch2 - 1;
            out.push({
                kind: isAnchor ? anchorKind : rushKind,
                rarity: prof.baseRarity,
                hp: baseMobHp,
                delay: REGULAR_BATCH_DELAYS[2],
            });
        }
        for (let i = 0; i < batch3; i++) {
            const isPeak = i < eliteSlots;
            out.push({
                kind: isPeak ? anchorKind : rushKind,
                rarity: isPeak ? prof.peakRarity : prof.baseRarity,
                hp: isPeak ? peakMobHp : baseMobHp,
                delay: REGULAR_BATCH_DELAYS[3],
            });
        }
        return out;
    }

    const pickSafe = (list: readonly Species[], idx: number): Species => {
        const candidate = list[idx % list.length];
        if (candidate === "repairer") {
            if (repairers >= 1) return list[(idx + 1) % list.length];
            repairers++;
        }
        return candidate;
    };

    // Batch 0 (delay 0): opening vanguard skirmishers
    for (let i = 0; i < batch0; i++) {
        const theme = i % 3 === 2 ? secondary : primary;
        const kind = pickSafe(theme.vanguard, w + i);
        out.push({
            kind,
            rarity: prof.baseRarity,
            hp: baseMobHp,
            delay: REGULAR_BATCH_DELAYS[0],
        });
    }

    // Batch 1 (delay 150 ticks = 6s): vanguard follow-up wave
    for (let i = 0; i < batch1; i++) {
        const vi = batch0 + i;
        const theme = vi % 3 === 2 ? secondary : primary;
        const kind = pickSafe(theme.vanguard, w + vi);
        out.push({
            kind,
            rarity: prof.baseRarity,
            hp: baseMobHp,
            delay: REGULAR_BATCH_DELAYS[1],
        });
    }

    // Batch 2 (delay 325 ticks = 13s): core tactical lineup
    for (let i = 0; i < batch2; i++) {
        const theme = i % 3 === 1 ? secondary : primary;
        const kind = pickSafe(theme.core, w * 2 + i);
        out.push({
            kind,
            rarity: prof.baseRarity,
            hp: baseMobHp,
            delay: REGULAR_BATCH_DELAYS[2],
        });
    }

    // Batch 3 (delay 525 ticks = 21s): elite finishers & peak rarity threats + core support
    for (let i = 0; i < batch3; i++) {
        const isPeak = i < eliteSlots;
        const theme = i % 2 === 1 ? secondary : primary;
        const kind = isPeak ? pickSafe(theme.elites, w + i) : pickSafe(theme.core, w * 2 + batch2 + (i - eliteSlots));
        const rarity = isPeak ? prof.peakRarity : prof.baseRarity;
        out.push({
            kind,
            rarity,
            hp: isPeak ? peakMobHp : baseMobHp,
            delay: REGULAR_BATCH_DELAYS[3],
        });
    }

    return out;
}

/**
 * Roll phased Deep Spiral exclusive weapons for one player upon destroying the Boss body
 * on a Boss wave (`isSpiralBossWave(wave)`). Preserves unlock waves (5/10/15/20/25),
 * primary main-drop weight (0.25 with 50% debut bias), Wave 25+ distinct secondary
 * side-drop weight (0.10), and never returns Super (rarity 7) or Colosseum exclusives.
 */
export function rollSpiralBossGuns(
    wave: number,
    bossRarity: number,
    random: () => number
): { kind: WeaponId; rarity: number }[] {
    if (!Number.isFinite(wave) || !isSpiralBossWave(wave)) return [];
    const w = Math.floor(wave);
    const unlocked = unlockedSpiralGuns(w);
    if (unlocked.length === 0) return [];

    const rarityCap = Number.isFinite(bossRarity) ? Math.max(0, Math.min(6, Math.floor(bossRarity))) : 0;
    const rand = () => safeRandom(random);
    const out: { kind: WeaponId; rarity: number }[] = [];

    const push = (kind: string, rarity: number) => {
        if (rarity < 0 || rarity > 6) return;
        if (COLOSSEUM_EXCLUSIVE_IDS.has(kind) || WEAPON_BY_ID[kind as WeaponId]?.exclusive === "anthill" || WEAPON_BY_ID[kind as WeaponId]?.exclusive === "pyramid") return;
        out.push({ kind: kind as WeaponId, rarity });
    };

    const debut = unlocked.find((g) => g.wave === w);
    const primary =
        debut && (unlocked.length === 1 || rand() < 0.5)
            ? debut
            : unlocked[Math.floor(rand() * unlocked.length)];
    push(primary.kind, rollDrop(EXPEDITION.drop.main, rarityCap, rand()));

    if (w >= 25 && unlocked.length >= 2) {
        const others = unlocked.filter((g) => g.kind !== primary.kind);
        const secondary = others[Math.floor(rand() * others.length)];
        push(secondary.kind, rollDrop(EXPEDITION.drop.side, rarityCap, rand()));
    }

    return out;
}

/**
 * Offer up to 3 distinct unowned Deep Spiral perks for a personal choice turn.
 * Prefers one card per category (offense / survival / elemental) while all categories
 * remain available, then shuffles the presentation order.
 */
export function offer(picks: readonly string[], random: () => number): string[] {
    const owned = new Set<string>(picks);
    const available = SPIRAL_PERK_IDS.filter((id) => !owned.has(id));
    if (available.length === 0) return [];

    const rand = () => safeRandom(random);
    const shuffle = <T>(items: T[]): T[] => {
        for (let i = items.length - 1; i > 0; i--) {
            const j = Math.floor(rand() * (i + 1));
            const tmp = items[i];
            items[i] = items[j];
            items[j] = tmp;
        }
        return items;
    };

    if (available.length <= 3) {
        return shuffle([...available]);
    }

    const chosen: SpiralPerkId[] = [];
    const chosenSet = new Set<SpiralPerkId>();
    const categories = [PERK_CATEGORIES.offense, PERK_CATEGORIES.survival, PERK_CATEGORIES.elemental];

    for (let c = 0; c < categories.length && chosen.length < 3; c++) {
        const poolInCat = categories[c].filter((id) => !owned.has(id) && !chosenSet.has(id));
        if (poolInCat.length > 0) {
            const pick = poolInCat[Math.floor(rand() * poolInCat.length)];
            chosen.push(pick);
            chosenSet.add(pick);
        }
    }

    if (chosen.length < 3) {
        const rest = available.filter((id) => !chosenSet.has(id));
        shuffle(rest);
        while (chosen.length < 3 && rest.length > 0) {
            chosen.push(rest.pop()!);
        }
    }

    return shuffle(chosen);
}

// ============================================================================
// Runtime Perk Execution (ephemeral per-run state, zero main-world mutation)
// ============================================================================

const SOURCE_KEYS = {
    aegis: "spiral_aegis",
    slipstream: "spiral_slipstream",
    medic: "spiral_medic",
    ember: "spiral_ember",
    shatter: "spiral_shatter",
    mark: "spiral_mark",
    repulse: "spiral_repulse",
    catalyst: "spiral_catalyst",
    frost: "spiral_frost",
    voltaic: "spiral_voltaic",
} as const;

interface SpiralTankState {
    readonly perks: ReadonlySet<SpiralPerkId>;
    readonly list: readonly SpiralPerkId[];
    inTrigger: boolean;
    shotCounter: number;
    fanCooldownUntil: number;
    seekerNextTick: number;
    shatterCooldownUntil: number;
    markCooldownUntil: number;
    markReloadUntil: number;
    pierceBuffUntil: number;
    cadenceStacks: number;
    cadenceDecayTick: number;
    aegisCooldownUntil: number;
    siphonCooldownUntil: number;
    slipstreamCooldownUntil: number;
    slipstreamDrUntil: number;
    repulseCooldownUntil: number;
    medicNextTick: number;
    catalystCooldownUntil: number;
    frostPulseCooldownUntil: number;
    frostShatterCooldownUntil: number;
    voltaicCooldownUntil: number;
    emberCooldownUntil: number;
    bloomCooldownUntil: number;
    prismaticUntil: number;
}

const tankStates = new WeakMap<TankBody, SpiralTankState>();

function isLiving(entity: LivingEntity | null | undefined): entity is LivingEntity {
    return Boolean(
        entity &&
            Entity.exists(entity) &&
            !entity.deletionAnimation &&
            entity.healthData.values.health > 0.0001
    );
}

function isEnemyTarget(tank: TankBody, unit: LivingEntity): boolean {
    if (unit === tank || !isLiving(unit)) return false;
    const team = tank.relationsData.values.team;
    if (team !== null && unit.relationsData.values.team === team) return false;
    if (!canHitInArea(tank, unit)) return false;
    if ((unit.entityTags & EntityTags.isShape) !== 0) return false;
    return unit.isTankLikeTarget() || unit.isDrone() || (unit.isDeployable() && unit.damageReduction > 0);
}

function withGuard(state: SpiralTankState, fn: () => void): void {
    if (state.inTrigger) return;
    state.inTrigger = true;
    try {
        fn();
    } finally {
        state.inTrigger = false;
    }
}

function aimAngle(tank: TankBody): number {
    const { x, y, angle } = tank.positionData.values;
    const dx = tank.inputs.mouse.x - x;
    const dy = tank.inputs.mouse.y - y;
    return dx * dx + dy * dy > 1 ? Math.atan2(dy, dx) : angle;
}

function dealPerkSkillDamage(
    tank: TankBody,
    target: LivingEntity,
    rawBaseDamage: number,
    tick: number,
    kind: "indirect" | "explosion" = "indirect",
): number {
    if (!isLiving(target) || rawBaseDamage <= 0) return 0;
    const atk = tank.effects.summary;
    const rawDamage = rawBaseDamage * tank.damageFactor(target, "skill") * target.damageReduction;
    const settled = computeSettledDamage({
        rawDamage,
        attackerDamageBoost: atk.damageBoost,
        attackerSuppression: atk.suppression,
        attackerPhased: atk.isPhased,
        attackerShieldbreaker: atk.hasShieldbreaker,
        targetVulnerability: target.effects.summary.vulnerability,
        extraVulnerability: target.programCurses?.bonus(kind),
        targetDefensePoints: target.getEffectiveDefensePoints(),
        targetForcefieldReduction: target.getForcefieldReduction(),
        targetPhased: target.effects.summary.isPhased,
    });
    if (settled.forcefieldAbsorbed > 0 && target.forcefieldProvider?.onAbsorb) {
        target.forcefieldProvider.onAbsorb(settled.forcefieldAbsorbed, tick);
    }
    if (settled.finalDamage <= 0) return 0;
    target.receiveDamage(tank, settled.finalDamage, {
        isSkill: true,
        isWeapon: false,
        skillSlot: "passive",
        separateContact: true,
        preMitigationDamage: settled.preMitigationDamage,
        sourceActor: tank.toCombatActorRef(),
        damageElement: null,
        dpMul: settled.dpMul,
    });
    return settled.finalDamage;
}

function knockbackOutward(
    originX: number,
    originY: number,
    fallbackAngle: number,
    target: LivingEntity,
    force: number
): void {
    if (!isLiving(target) || target.damageReduction <= 0 || target.effects.summary.isPhased) return;
    const dx = target.positionData.values.x - originX;
    const dy = target.positionData.values.y - originY;
    const dist = Math.hypot(dx, dy);
    const ux = dist > 1e-6 ? dx / dist : Math.cos(fallbackAngle);
    const uy = dist > 1e-6 ? dy / dist : Math.sin(fallbackAngle);
    target.applyExternalKnockback(ux * force, uy * force);
}

function healTankAndMates(
    tank: TankBody,
    originX: number,
    originY: number,
    radius: number,
    share: number,
    defensePoints: number,
    defenseDurationSec: number
): void {
    const allies = new Set<TankBody>([tank, ...tank.game.arena.matesOf(tank)]);
    for (const ally of allies) {
        if (!isLiving(ally)) continue;
        const dx = ally.positionData.values.x - originX;
        const dy = ally.positionData.values.y - originY;
        const reach = radius + ally.physicsData.values.size;
        if (dx * dx + dy * dy > reach * reach) continue;
        healTank(ally, share * ally.healthData.values.maxHealth);
        if (defensePoints > 0 && defenseDurationSec > 0) {
            ally.applyEffect("defense", {
                amount: defensePoints,
                durationSec: defenseDurationSec,
                sourceKey: SOURCE_KEYS.medic,
            });
        }
    }
    tank.game.emitVisualEvent({
        kind: VisualEventKind.HealPulse,
        x: originX,
        y: originY,
        radius,
        color: 0x72e890,
        durationMs: 420,
    });
}

function chainArcFromVictim(
    tank: TankBody,
    state: SpiralTankState,
    firstVictim: LivingEntity,
    maxJumps: number,
    reach: number,
    rawBaseDamage: number,
    color: number,
    tick: number,
    onEachHit: (target: LivingEntity) => void
): number {
    const visited = new Set<LivingEntity>([firstVictim]);
    let originX = firstVictim.positionData.values.x;
    let originY = firstVictim.positionData.values.y;
    let hits = 0;
    const { foes } = eventColor(tank);

    withGuard(state, () => {
        // Apply effect to primary victim first if still alive.
        if (isLiving(firstVictim)) {
            dealPerkSkillDamage(tank, firstVictim, rawBaseDamage, tick);
            if (isLiving(firstVictim)) onEachHit(firstVictim);
            hits++;
        }

        for (let jump = 1; jump < maxJumps; jump++) {
            const candidates = livingInCircle(tank.game, originX, originY, reach, (u) => {
                if (visited.has(u) || !isEnemyTarget(tank, u)) return false;
                const dx = u.positionData.values.x - originX;
                const dy = u.positionData.values.y - originY;
                return dx * dx + dy * dy <= reach * reach;
            });
            if (candidates.length === 0) break;

            candidates.sort((a, b) => {
                const da = (a.positionData.values.x - originX) ** 2 + (a.positionData.values.y - originY) ** 2;
                const db = (b.positionData.values.x - originX) ** 2 + (b.positionData.values.y - originY) ** 2;
                return da - db;
            });

            const next = candidates[0];
            visited.add(next);
            const nx = next.positionData.values.x;
            const ny = next.positionData.values.y;
            tank.game.emitVisualEvent(
                {
                    kind: VisualEventKind.Arc,
                    x: originX,
                    y: originY,
                    to: { x: nx, y: ny },
                    radius: Math.hypot(nx - originX, ny - originY),
                    color,
                    durationMs: 220,
                },
                foes
            );

            dealPerkSkillDamage(tank, next, rawBaseDamage, tick);
            if (isLiving(next)) onEachHit(next);
            hits++;
            originX = nx;
            originY = ny;
        }
    });

    return hits;
}

function triggerRepulsePulse(tank: TankBody, state: SpiralTankState, tick: number): void {
    if (tick < state.repulseCooldownUntil || !isLiving(tank) || tank.effects.summary.isPacified) return;
    state.repulseCooldownUntil = tick + 125; // 5s cooldown
    const { x, y, angle } = tank.positionData.values;
    const radius = 300;
    tank.game.emitVisualEvent({
        kind: VisualEventKind.BlastRing,
        x,
        y,
        radius,
        color: 0xffb347,
        durationMs: 440,
    });
    const targets = livingInCircle(tank.game, x, y, radius, (u) => isEnemyTarget(tank, u));
    withGuard(state, () => {
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i];
            dealPerkSkillDamage(tank, target, 20 * tank.skillDamage, tick, "explosion");
            if (isLiving(target)) {
                knockbackOutward(x, y, angle, target, 30);
                target.applyEffect("suppression", {
                    amount: 0.3,
                    durationSec: 2.5,
                    sourceKey: SOURCE_KEYS.repulse,
                });
            }
        }
    });
}

function clearSpiralEffects(tank: TankBody, tick: number, keep?: ReadonlySet<SpiralPerkId>): void {
    if (!tank._effects) return;
    if (!keep?.has("aegis_shell")) tank._effects.removeDefenseBySourceKey(SOURCE_KEYS.aegis, tick);
    if (!keep?.has("medic_pulse")) tank._effects.removeDefenseBySourceKey(SOURCE_KEYS.medic, tick);
    if (!keep?.has("slipstream")) tank._effects.removeSpeedBySourceKey(SOURCE_KEYS.slipstream, tick);
    if (!keep?.has("ember_trail")) tank._effects.removeDamageBoostBySourceKey(SOURCE_KEYS.ember, tick);
}

function samePerkSet(a: ReadonlySet<SpiralPerkId>, b: ReadonlySet<SpiralPerkId>): boolean {
    if (a.size !== b.size) return false;
    for (const id of a) if (!b.has(id)) return false;
    return true;
}

function createHooks(tank: TankBody, state: SpiralTankState): SpiralTankHooks {
    const has = (id: SpiralPerkId): boolean => state.perks.has(id);

    return {
        perkIds: state.list,

        maxHealthFactor(): number {
            return has("bastion_plating") ? 1.2 : 1;
        },

        defensePoints(tick: number): number {
            if (!has("bastion_plating")) return 0;
            return 45 + (tick - tank.stillSince >= 20 ? 35 : 0);
        },

        incomingFactor(tick: number): number {
            if (has("slipstream") && tick < state.slipstreamDrUntil) return 0.82;
            return 1;
        },

        regenFactor(): number {
            return has("bastion_plating") ? 1.25 : 1;
        },

        speedFactor(tick: number): number {
            let mul = 1;
            if (has("slipstream")) mul *= 1.12;
            if (has("prismatic_surge") && tick < state.prismaticUntil) mul *= 1.15;
            return mul;
        },

        reloadRate(_weaponIndex: number, tick: number): number {
            let mul = 1;
            if (has("rail_velocity") && tick - tank.stillSince >= SERVER_TPS) mul *= 1.12;
            if (has("execution_mark") && tick < state.markReloadUntil) mul *= 1.18;
            if (has("pierce_tempo")) {
                if (state.cadenceStacks > 0 && !isHoldingFire(tank) && tick > state.cadenceDecayTick) {
                    state.cadenceStacks = 0;
                }
                if (tick < state.pierceBuffUntil) mul *= 1.25;
                if (state.cadenceStacks > 0) mul *= 1 + 0.03 * state.cadenceStacks;
            }
            return Math.min(MAX_SPIRAL_RELOAD_MULTIPLIER, mul);
        },

        reactionBonus(tick: number): number {
            let bonus = 0;
            if (has("elemental_catalyst")) bonus += 0.35;
            if (has("frost_shatter")) bonus += 0.2;
            if (has("voltaic_chain")) bonus += 0.2;
            if (has("ember_trail")) bonus += 0.2;
            if (has("verdant_bloom")) bonus += 0.25;
            if (has("prismatic_surge")) {
                bonus += 0.15;
                if (tick < state.prismaticUntil) bonus += 0.45;
            }
            return Math.min(SPIRAL_MAX_REACTION_BONUS, bonus);
        },

        onShot(tick: number): void {
            if (has("pierce_tempo")) {
                const keep = tick <= state.cadenceDecayTick || (state.cadenceStacks > 0 && isHoldingFire(tank));
                state.cadenceStacks = keep ? Math.min(5, state.cadenceStacks + 1) : 1;
                state.cadenceDecayTick = tick + 30;
            }

            if (has("twin_fan")) {
                state.shotCounter += 1;
                if (
                    state.shotCounter >= 4 &&
                    tick >= state.fanCooldownUntil &&
                    isLiving(tank) &&
                    tank.canFireWeapons() &&
                    !tank.isSpawnProtected() &&
                    !tank.effects.summary.isPacified
                ) {
                    state.shotCounter = 0;
                    state.fanCooldownUntil = tick + 12;
                    const baseAngle = aimAngle(tank);
                    const { x, y } = tank.positionData.values;
                    const offsetDist = tank.physicsData.values.size + 10;
                    const spread = (18 * Math.PI) / 180;
                    for (const delta of [-spread, spread]) {
                        const a = baseAngle + delta;
                        new SkillBullet({
                            ownerTank: tank,
                            sourceEntity: tank,
                            x: x + Math.cos(a) * offsetDist,
                            y: y + Math.sin(a) * offsetDist,
                            angleRad: a,
                            width: 20,
                            sides: 3,
                            speedFactor: 1.35,
                            damageFactor: 0.38,
                            penetrationFactor: 0.65,
                            lifeFactor: 0.7,
                            skillSlot: "passive",
                        });
                    }
                }
            }
        },

        onProjectileLaunched(barrel: Barrel, projectile: Bullet, _tick: number): void {
            if (!has("rail_velocity") || !projectile.isPhysical || projectile.isShield() || projectile.isCover()) return;
            const kind = barrel.definition.bullet.type;
            if (
                kind === "wind" ||
                kind === "sonic" ||
                kind === "slab" ||
                kind === "fog" ||
                kind === "anchor" ||
                kind === "mine" ||
                kind === "intercept" ||
                kind === "trap"
            ) {
                return;
            }
            projectile.boostShot(0.28, 0.22);
            if (!projectile.isDrone()) {
                projectile.healthData.values.maxHealth *= 1.2;
                projectile.healthData.values.health *= 1.2;
            }
        },

        onSkillUsed(tick: number): void {
            if (has("pierce_tempo")) {
                state.pierceBuffUntil = tick + 88;
                tank.applyEffect("shieldbreaker", { durationSec: 3.5 });
            }

            if (has("shock_repulse")) {
                triggerRepulsePulse(tank, state, tick);
            }

            if (has("prismatic_surge")) {
                state.prismaticUntil = tick + 125;
                if (isLiving(tank) && !tank.effects.summary.isPacified) {
                    const baseAngle = aimAngle(tank);
                    const { x, y } = tank.positionData.values;
                    const offsetDist = tank.physicsData.values.size + 12;
                    for (let i = 0; i < 4; i++) {
                        const a = baseAngle + (i * Math.PI) / 2;
                        new SkillBullet({
                            ownerTank: tank,
                            sourceEntity: tank,
                            x: x + Math.cos(a) * offsetDist,
                            y: y + Math.sin(a) * offsetDist,
                            angleRad: a,
                            width: 22,
                            sides: 4,
                            speedFactor: 1.3,
                            damageFactor: 0.45,
                            penetrationFactor: 0.75,
                            lifeFactor: 0.85,
                            skillSlot: "passive",
                        });
                    }
                }
            }
        },

        onDealDamage(
            victim: LivingEntity,
            amount: number,
            _source: LivingEntity | null,
            isWeapon: boolean,
            isSkill: boolean,
            isPoison: boolean,
            tick: number
        ): void {
            if (state.inTrigger || amount <= 0 || !isWeapon || isSkill || isPoison || !isEnemyTarget(tank, victim)) return;

            if (has("execution_mark") && tick >= state.markCooldownUntil) {
                const { health, maxHealth } = victim.healthData.values;
                if (maxHealth > 0 && health / maxHealth < 0.4) {
                    state.markCooldownUntil = tick + 12;
                    victim.applyEffect("deathmark", {
                        amount: 0.22,
                        durationSec: 3,
                        sourceKey: SOURCE_KEYS.mark,
                    });
                }
            }

            if (has("elemental_catalyst") && tick >= state.catalystCooldownUntil) {
                state.catalystCooldownUntil = tick + 88;
                chainArcFromVictim(tank, state, victim, 2, 320, 18 * tank.skillDamage, 0x7ef3ff, tick, (target) => {
                    target.applyEffect("track", {
                        amount: 0.12,
                        durationSec: 2.5,
                        sourceKey: SOURCE_KEYS.catalyst,
                    });
                });
            }

            if (has("frost_shatter") && isLiving(victim)) {
                const eff = victim.effects.summary;
                if ((eff.isFrozen || eff.slowPenalty > 0) && tick >= state.frostShatterCooldownUntil) {
                    state.frostShatterCooldownUntil = tick + 40;
                    withGuard(state, () => {
                        dealPerkSkillDamage(tank, victim, 22 * tank.skillDamage, tick);
                    });
                }
                if (tick >= state.frostPulseCooldownUntil && isLiving(victim)) {
                    state.frostPulseCooldownUntil = tick + 80;
                    const vx = victim.positionData.values.x;
                    const vy = victim.positionData.values.y;
                    tank.game.emitVisualEvent({
                        kind: VisualEventKind.FrozenBurst,
                        x: vx,
                        y: vy,
                        radius: 220,
                        color: 0x8ed6ea,
                        durationMs: 360,
                    });
                    const chilled = livingInCircle(tank.game, vx, vy, 220, (u) => isEnemyTarget(tank, u));
                    for (let i = 0; i < chilled.length; i++) {
                        if (chilled[i].isTankLikeTarget()) chilled[i].applyEffect("freeze", { amount: 35 });
                        chilled[i].applyEffect("slow", {
                            amount: 0.25,
                            durationSec: 1.8,
                            sourceKey: SOURCE_KEYS.frost,
                        });
                    }
                }
            }

            if (has("voltaic_chain") && tick >= state.voltaicCooldownUntil && isLiving(victim)) {
                state.voltaicCooldownUntil = tick + 63;
                const hits = chainArcFromVictim(
                    tank,
                    state,
                    victim,
                    3,
                    340,
                    16 * tank.skillDamage,
                    0xc292ff,
                    tick,
                    (target) => {
                        target.applyEffect("slow", {
                            amount: 0.2,
                            durationSec: 1.2,
                            sourceKey: SOURCE_KEYS.voltaic,
                        });
                    }
                );
                if (hits > 0) {
                    tank.abilityController.trimCooldown(tick, Math.min(15, hits * 5));
                }
            }

            if (has("ember_trail") && tick >= state.emberCooldownUntil && isLiving(victim)) {
                state.emberCooldownUntil = tick + 35;
                victim.applyEffect("poison", {
                    amount: 26 * tank.skillDamage * tank.damageFactor(victim, "skill"),
                    durationSec: 3,
                    sourceActor: tank.toCombatActorRef(),
                    isWeapon: false,
                    isSkill: true,
                    skillSlot: "passive",
                    mergeKey: `${SOURCE_KEYS.ember}:${tank.id}:${tank.hash}`,
                    renews: true,
                });
                tank.applyEffect("damage_boost", {
                    amount: 0.1,
                    durationSec: 3,
                    sourceKey: SOURCE_KEYS.ember,
                });
            }

            if (has("verdant_bloom") && tick >= state.bloomCooldownUntil && isLiving(victim)) {
                state.bloomCooldownUntil = tick + 113;
                const vx = victim.positionData.values.x;
                const vy = victim.positionData.values.y;
                tank.game.emitVisualEvent({
                    kind: VisualEventKind.BlastRing,
                    x: vx,
                    y: vy,
                    radius: 250,
                    color: 0x6ce37a,
                    durationMs: 420,
                });
                const victims = livingInCircle(tank.game, vx, vy, 250, (u) => isEnemyTarget(tank, u));
                withGuard(state, () => {
                    for (let i = 0; i < victims.length; i++) {
                        dealPerkSkillDamage(tank, victims[i], 24 * tank.skillDamage, tick, "explosion");
                    }
                });
                healTankAndMates(tank, vx, vy, 320, 0.04, 0, 0);
            }
        },

        onDamaged(
            amount: number,
            _source: LivingEntity | null,
            _sourceActor: CombatActorRef | null,
            isPoison: boolean,
            tick: number
        ): void {
            if (amount <= 0 || isPoison || !isLiving(tank)) return;

            if (has("aegis_shell") && tick >= state.aegisCooldownUntil) {
                const { health, maxHealth } = tank.healthData.values;
                if (maxHealth > 0 && health / maxHealth < 0.45) {
                    state.aegisCooldownUntil = tick + 450; // 18s cooldown
                    tank.applyEffect("phase", { durationSec: 0.7 });
                    tank.applyEffect("defense", {
                        amount: 120,
                        durationSec: 4,
                        sourceKey: SOURCE_KEYS.aegis,
                    });
                    healTank(tank, 0.14 * maxHealth);
                    const { x, y, angle } = tank.positionData.values;
                    tank.game.emitVisualEvent({
                        kind: VisualEventKind.BlastRing,
                        x,
                        y,
                        radius: 260,
                        color: 0x62d4ff,
                        durationMs: 420,
                    });
                    const nearby = livingInCircle(tank.game, x, y, 260, (u) => isEnemyTarget(tank, u));
                    for (let i = 0; i < nearby.length; i++) {
                        knockbackOutward(x, y, angle, nearby[i], 28);
                    }
                }
            }

            if (has("slipstream") && tick >= state.slipstreamCooldownUntil) {
                state.slipstreamCooldownUntil = tick + 100; // 4s cooldown
                state.slipstreamDrUntil = tick + 38; // 1.5s DR
                tank.applyEffect("speed", {
                    amount: 0.24,
                    durationSec: 1.8,
                    sourceKey: SOURCE_KEYS.slipstream,
                });
            }

            if (has("shock_repulse")) {
                triggerRepulsePulse(tank, state, tick);
            }
        },

        onKill(victim: LivingEntity, _attribution: KillAttribution, tick: number): void {
            if (!victim.countsAsKill() || !isLiving(tank)) return;

            if (has("execution_mark")) {
                state.markReloadUntil = tick + 63; // 2.5s
            }

            if (has("kinetic_siphon") && tick >= state.siphonCooldownUntil) {
                state.siphonCooldownUntil = tick + 20; // 0.8s ICD
                healTank(tank, 0.06 * tank.healthData.values.maxHealth);
                tank.abilityController.trimCooldown(tick, 30); // 1.2s
            }

            if (has("shatter_blast") && tick >= state.shatterCooldownUntil) {
                state.shatterCooldownUntil = tick + 10; // 0.4s ICD
                const vx = victim.positionData.values.x;
                const vy = victim.positionData.values.y;
                tank.game.emitVisualEvent({
                    kind: VisualEventKind.ShellBurst,
                    x: vx,
                    y: vy,
                    radius: 240,
                    color: 0xffa63d,
                    durationMs: 360,
                });
                const targets = livingInCircle(
                    tank.game,
                    vx,
                    vy,
                    240,
                    (u) => u !== victim && isEnemyTarget(tank, u)
                );
                withGuard(state, () => {
                    for (let i = 0; i < targets.length; i++) {
                        const target = targets[i];
                        dealPerkSkillDamage(tank, target, 28 * tank.skillDamage, tick, "explosion");
                        if (isLiving(target)) {
                            target.applyEffect("slow", {
                                amount: 0.25,
                                durationSec: 1.5,
                                sourceKey: SOURCE_KEYS.shatter,
                            });
                        }
                    }
                });
            }
        },

        onTick(tick: number): void {
            if (!isLiving(tank)) return;

            if (has("pierce_tempo") && state.cadenceStacks > 0) {
                if (isHoldingFire(tank)) {
                    state.cadenceDecayTick = Math.max(state.cadenceDecayTick, tick + 30);
                } else if (tick > state.cadenceDecayTick) {
                    state.cadenceStacks = 0;
                }
            }

            if (
                has("seeker_pod") &&
                tick >= state.seekerNextTick &&
                tank.canFireWeapons() &&
                !tank.isSpawnProtected() &&
                !tank.effects.summary.isPacified &&
                tank.lastWeaponFireTick >= 0 &&
                tick - tank.lastWeaponFireTick <= 15
            ) {
                const { x, y } = tank.positionData.values;
                const candidates = livingInCircle(tank.game, x, y, 1000, (u) => isEnemyTarget(tank, u));
                if (candidates.length > 0) {
                    candidates.sort((a, b) => {
                        const da = (a.positionData.values.x - x) ** 2 + (a.positionData.values.y - y) ** 2;
                        const db = (b.positionData.values.x - x) ** 2 + (b.positionData.values.y - y) ** 2;
                        return da - db;
                    });
                    const target = candidates[0];
                    const dir = Math.atan2(target.positionData.values.y - y, target.positionData.values.x - x);
                    const offsetDist = tank.physicsData.values.size + 10;
                    state.seekerNextTick = tick + 60; // 2.4s
                    new SkillBullet({
                        ownerTank: tank,
                        sourceEntity: tank,
                        x: x + Math.cos(dir) * offsetDist,
                        y: y + Math.sin(dir) * offsetDist,
                        angleRad: dir,
                        width: 22,
                        sides: 3,
                        speedFactor: 1.2,
                        damageFactor: 0.55,
                        penetrationFactor: 0.8,
                        lifeFactor: 1.0,
                        skillSlot: "passive",
                        homing: {
                            maxTurnRadPerTick: (6 * Math.PI) / 180,
                            lockRange: 1000,
                            initialTarget: target,
                            excludeShapes: true,
                        },
                    });
                }
            }

            if (has("medic_pulse") && tick >= state.medicNextTick && !tank.effects.summary.isPacified) {
                const inCombat =
                    (tank.lastCombatTick >= 0 && tick - tank.lastCombatTick <= 150) ||
                    (tank.lastWeaponFireTick >= 0 && tick - tank.lastWeaponFireTick <= 150);
                if (inCombat) {
                    state.medicNextTick = tick + 150; // 6s
                    const { x, y } = tank.positionData.values;
                    healTankAndMates(tank, x, y, 420, 0.05, 30, 2.5);
                }
            }
        },

        onDestroy(tick: number): void {
            clearSpiralEffects(tank, tick);
            tankStates.delete(tank);
        },
    };
}

/**
 * Idempotently attach or update a player's Deep Spiral run perks on `tank`.
 * Safe to invoke repeatedly on the same TankBody (after each pick) and fresh on every wave respawn.
 * Never mutates persistent loadout, talents, or account data.
 */
export function applyPicks(tank: TankBody, picks: readonly string[]): void {
    const valid: SpiralPerkId[] = [];
    const nextSet = new Set<SpiralPerkId>();
    for (let i = 0; i < picks.length; i++) {
        const id = picks[i];
        if (Object.prototype.hasOwnProperty.call(PERKS, id) && !nextSet.has(id as SpiralPerkId)) {
            const perkId = id as SpiralPerkId;
            nextSet.add(perkId);
            valid.push(perkId);
        }
    }

    const tick = tank.game.tick;
    if (valid.length === 0) {
        const had = tank.spiral !== null || tankStates.has(tank);
        clearSpiralEffects(tank, tick);
        tankStates.delete(tank);
        tank.spiral = null;
        if (had && tank.hash !== 0 && !tank.deletionAnimation) {
            tank.calculateStatData();
        }
        return;
    }

    const prev = tankStates.get(tank);
    if (prev && samePerkSet(prev.perks, nextSet)) {
        if (!tank.spiral) {
            tank.spiral = createHooks(tank, prev);
            if (tank.hash !== 0 && !tank.deletionAnimation) tank.calculateStatData();
        }
        return;
    }

    const state: SpiralTankState = prev
        ? {
              ...prev,
              perks: nextSet,
              list: Object.freeze(valid),
              inTrigger: false,
          }
        : {
              perks: nextSet,
              list: Object.freeze(valid),
              inTrigger: false,
              shotCounter: 0,
              fanCooldownUntil: 0,
              seekerNextTick: 0,
              shatterCooldownUntil: 0,
              markCooldownUntil: 0,
              markReloadUntil: 0,
              pierceBuffUntil: 0,
              cadenceStacks: 0,
              cadenceDecayTick: 0,
              aegisCooldownUntil: 0,
              siphonCooldownUntil: 0,
              slipstreamCooldownUntil: 0,
              slipstreamDrUntil: 0,
              repulseCooldownUntil: 0,
              medicNextTick: 0,
              catalystCooldownUntil: 0,
              frostPulseCooldownUntil: 0,
              frostShatterCooldownUntil: 0,
              voltaicCooldownUntil: 0,
              emberCooldownUntil: 0,
              bloomCooldownUntil: 0,
              prismaticUntil: 0,
          };

    clearSpiralEffects(tank, tick, nextSet);
    tankStates.set(tank, state);
    tank.spiral = createHooks(tank, state);
    if (tank.hash !== 0 && !tank.deletionAnimation) {
        tank.calculateStatData();
    }
}

/** Called once per server tick by the Spiral room for each living tank. */
export function tickPicks(tank: TankBody, tick: number): void {
    tank.spiral?.onTick?.(tick);
}
