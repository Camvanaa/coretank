import { circuit, type CircuitShape } from "../catalog/circuits";
import { wearStatMultipliers } from "../catalog/weaponCases";
import { SERVER_TPS } from "../loadout/stats";
import { barrelCircuitShape, barrelCircuitStats, barrelDamageFactor } from "./barrelCircuit";
import { castProgram, createProgram, tickProgram } from "./evaluate";
import type {
    CastEnvironment,
    CastResult,
    EtchedBarrel,
    ProgramEntry,
    ProgramState,
    ShotGroup,
} from "./types";

const CANNON_BASE_POINTS = 33;
const CANNON_BASE_VALUE = 8;

/** Flight-only modifiers (docs/plan/45-programmable-barrel.md section 5): homing, path, bounce, drill, trail. */
const FLIGHT_ONLY_GROUPS: ReadonlySet<string> = new Set(["homing", "path"]);
const FLIGHT_ONLY_IDS: ReadonlySet<string> = new Set([
    "drilling-shot",
    "bounce",
    "remove-bounce",
    "explosive-bounce",
    "spark-bounce",
    "lightning-bounce",
    "four-way-light-bounce",
    "beam-bounce",
    "bubble-bounce",
    "clone-bounce",
    "fire-trail",
    "water-trail",
    "poison-trail",
    "acid-trail",
    "oil-trail",
    "gunpowder-trail",
    "rainbow-trail",
]);

const SPEED_MOD_IDS: ReadonlySet<string> = new Set([
    "speed-up",
    "accelerating-shot",
    "decelerating-shot",
]);

/** Representative base damage points for special projectile circuits (33 = one Cannon shot). */
const SPECIAL_BASE_DAMAGE: Readonly<Record<string, number>> = {
    "hook-bolt": 7.5,
    "deadly-heal": 30,
    "friendly-fly": 10,
    "fly-swarm": 17.5,
    "firebug-swarm": 15,
    "wasp-swarm": 42,
    "rock-spirit": 125,
    "hollow-egg": 5,
    "decoy-deer": 100,
    "blast-ducks": 390,
    "giant-worm": 75,
    "eldritch-portal": 25,
    "glittering-field": 10,
    "poison-cloud": 2,
    "acid-cloud": 2,
    "holy-bomb": 200,
    "giant-holy-bomb": 500,
    "earthquake": 75,
    "meteor-rain": 3258,
    "worm-rain": 540,
    "giant-black-hole": 37.5,
    "giant-white-hole": 37.5,
    "ultimate-black-hole": 87.5,
    "ultimate-white-hole": 87.5,
};

/** Whether a modifier circuit has an effect on a projectile of `shape`. */
export function isModifierEffective(circuitId: string, shape: CircuitShape): boolean {
    const def = circuit(circuitId);
    if (!def) return true;
    if (FLIGHT_ONLY_GROUPS.has(def.group) || FLIGHT_ONLY_IDS.has(circuitId)) {
        return shape === "flight";
    }
    if (SPEED_MOD_IDS.has(circuitId)) {
        return shape !== "instant";
    }
    if (circuitId === "wide-beam") {
        return shape === "instant";
    }
    return true;
}

export interface PreviewOptions {
    /** Tank reload speed multiplier (`15 / reloadTicks * bonuses`). Defaults to 1 (no reload talents). */
    readonly reloadMultiplier?: number;
    /** Base program clock multiplier D (default 1). */
    readonly clockFactor?: number;
    /** RNG used for shuffle barrels and random circuits. Defaults to a deterministic PRNG. */
    readonly random?: () => number;
    /** Number of rounds to average when the barrel is shuffled (default 20). */
    readonly samples?: number;
    /** Optional overrides for world queries in preview. */
    readonly env?: Partial<Omit<CastEnvironment, "random" | "every">>;
    /** Cap on casts per simulated round when a program never has to recharge. */
    readonly maxCasts?: number;
}

export interface IneffectiveModifier {
    readonly circuit: string;
    readonly group: ShotGroup;
    readonly reason: "shape" | "no-shots";
}

export interface PreviewCast {
    readonly index: number;
    readonly result: CastResult;
    readonly manaBefore: number;
    readonly manaAfter: number;
    readonly manaSpent: number;
    readonly delayFrames: number;
    readonly rechargeFrames: number;
    readonly waitFrames: number;
    readonly waitSec: number;
    readonly shots: number;
    readonly damagePoints: number;
    readonly ineffective: readonly IneffectiveModifier[];
}

export interface PreviewSummary {
    readonly framesPerSec: number;
    readonly castsPerRound: number;
    readonly roundFrames: number;
    readonly roundSec: number;
    readonly manaSpentPerRound: number;
    readonly manaSpentPerSec: number;
    readonly manaRegenPerSec: number;
    readonly manaNetPerSec: number;
    /** Seconds from full Mana until Mana runs out, or Infinity if regen covers consumption. */
    readonly sustainSec: number;
    readonly shotsPerRound: number;
    readonly shotsPerSec: number;
    readonly damagePointsPerRound: number;
    readonly damagePointsPerSec: number;
    readonly sampledRounds: number;
}

export interface ProgramPreview {
    readonly casts: readonly PreviewCast[];
    readonly skipped: readonly {
        readonly castIndex: number;
        readonly slot: number;
        readonly reason: "mana" | "uses" | "unavailable";
    }[];
    readonly summary: PreviewSummary;
}

/** Deterministic mulberry32 PRNG so hangar previews stay stable across renders. */
function defaultRng(seed = 0x51a7c0de): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function shotShape(entry: ProgramEntry): CircuitShape {
    if ("barrel" in entry) return barrelCircuitShape(entry.barrel);
    return circuit(entry.circuit)?.shape ?? "flight";
}

function countGroupShots(group: ShotGroup): number {
    let total = 0;
    for (const shot of group.shots) {
        total += shot.count;
        for (const trigger of shot.triggers) {
            total += shot.count * countGroupShots(trigger.payload);
        }
    }
    return total;
}

function estimateGroupDamage(group: ShotGroup): number {
    let elemPoints = 0;
    for (const v of Object.values(group.elements)) {
        if (typeof v === "number") elemPoints += v;
    }
    const extraPoints = Math.max(0, elemPoints) + Math.max(0, group.blastDamage);
    let total = 0;

    for (const shot of group.shots) {
        let perShot = 0;
        if ("barrel" in shot.entry) {
            const info = barrelCircuitStats(shot.entry.barrel, shot.entry.rarity, shot.entry.variant);
            const base = CANNON_BASE_POINTS * (info.value / CANNON_BASE_VALUE);
            const wearMul = shot.entry.wear !== undefined ? wearStatMultipliers(shot.entry.wear).dpsMul : 1;
            perShot = base * barrelDamageFactor(group.damage, info.value) * wearMul + extraPoints;
        } else {
            const id = shot.entry.circuit;
            const base = SPECIAL_BASE_DAMAGE[id] ?? 0;
            perShot = id === "eldritch-portal"
                ? base
                : Math.max(0, base + group.damage) + extraPoints;
        }
        total += shot.count * perShot;
        for (const trigger of shot.triggers) {
            total += shot.count * estimateGroupDamage(trigger.payload);
        }
    }
    return total;
}

function collectIneffective(
    group: ShotGroup,
    depth: number,
    extraRootMods: readonly string[],
    out: IneffectiveModifier[],
): void {
    const shapes = new Set<CircuitShape>();
    for (const shot of group.shots) shapes.add(shotShape(shot.entry));

    const checked = new Set<string>();
    const inspect = (id: string): void => {
        if (checked.has(id)) return;
        checked.add(id);
        if (shapes.size === 0) {
            out.push({ circuit: id, group, reason: "no-shots" });
            return;
        }
        let anyEffective = false;
        for (const shape of shapes) {
            if (isModifierEffective(id, shape)) {
                anyEffective = true;
                break;
            }
        }
        if (!anyEffective) {
            out.push({ circuit: id, group, reason: "shape" });
        }
    };

    for (const id of Object.keys(group.effects)) inspect(id);
    if (depth === 0) {
        for (const id of extraRootMods) inspect(id);
    }

    for (const shot of group.shots) {
        for (const trigger of shot.triggers) {
            collectIneffective(trigger.payload, depth + 1, [], out);
        }
    }
}

function makeEnv(random: () => number, overrides?: PreviewOptions["env"]): CastEnvironment {
    return {
        random,
        health: overrides?.health ?? (() => 1),
        enemiesNear: overrides?.enemiesNear ?? (() => 0),
        shotsNear: overrides?.shotsNear ?? (() => 0),
        merit: overrides?.merit ?? (() => 0),
        essence: overrides?.essence ?? (() => 0),
        available: overrides?.available ?? (() => true),
        neighbours: overrides?.neighbours ?? (() => []),
        every: { skip: false },
    };
}

interface SimulatedRound {
    readonly casts: PreviewCast[];
    readonly skipped: { castIndex: number; slot: number; reason: "mana" | "uses" | "unavailable" }[];
    readonly roundFrames: number;
    readonly manaSpent: number;
    readonly shots: number;
    readonly damagePoints: number;
    readonly anyFired: boolean;
    readonly anyManaSkip: boolean;
}

function stateCycleKey(state: ProgramState): string {
    return `${state.deck.join(",")}|${state.discard.join(",")}`;
}

function simulateOneRound(
    barrel: EtchedBarrel,
    framesPerSec: number,
    random: () => number,
    envOverrides: PreviewOptions["env"],
    maxCasts: number,
): SimulatedRound {
    const state = createProgram(barrel, random);
    const env = makeEnv(random, envOverrides);
    const casts: PreviewCast[] = [];
    const skipped: { castIndex: number; slot: number; reason: "mana" | "uses" | "unavailable" }[] = [];

    let roundFrames = 0;
    let manaSpent = 0;
    let shots = 0;
    let damagePoints = 0;
    let anyFired = false;
    let anyManaSkip = false;

    const seenStates = new Set<string>();

    for (let i = 0; i < maxCasts; i++) {
        if (state.deck.length === 0) break;
        const cycleKey = stateCycleKey(state);
        if (!barrel.stats.shuffle && seenStates.has(cycleKey)) break;
        seenStates.add(cycleKey);

        const manaBefore = Math.min(barrel.stats.manaMax, state.mana);
        const result = castProgram(barrel, state, env);
        if (!result) break;

        const manaAfter = state.mana;
        const spent = manaBefore - manaAfter;
        const delayFrames = state.delay;
        const rechargeFrames = result.recharging ? state.recharge : 0;
        const waitFrames = Math.max(delayFrames, rechargeFrames);
        const waitSec = framesPerSec > 0 ? waitFrames / framesPerSec : 0;
        const castShots = countGroupShots(result.group);
        const castDamage = estimateGroupDamage(result.group);

        if (castShots > 0 || result.acts.length > 0) anyFired = true;
        for (const s of result.skipped) {
            skipped.push({ castIndex: i, slot: s.slot, reason: s.reason });
            if (s.reason === "mana") anyManaSkip = true;
        }

        // Collect shape-restricted numeric-only modifiers that ran directly (e.g. bounce, speed-up)
        const extraRootMods: string[] = [];
        if (barrel.stats.always && (barrel.stats.always === "bounce" || SPEED_MOD_IDS.has(barrel.stats.always))) {
            extraRootMods.push(barrel.stats.always);
        }
        for (const slot of result.ran) {
            const entry = barrel.program[slot];
            if ("circuit" in entry && (entry.circuit === "bounce" || SPEED_MOD_IDS.has(entry.circuit))) {
                extraRootMods.push(entry.circuit);
            }
        }
        const ineffective: IneffectiveModifier[] = [];
        collectIneffective(result.group, 0, extraRootMods, ineffective);

        casts.push({
            index: i,
            result,
            manaBefore,
            manaAfter,
            manaSpent: spent,
            delayFrames,
            rechargeFrames,
            waitFrames,
            waitSec,
            shots: castShots,
            damagePoints: castDamage,
            ineffective,
        });

        roundFrames += waitFrames;
        manaSpent += spent;
        shots += castShots;
        damagePoints += castDamage;

        if (result.recharging) break;

        // Advance program frames between casts so Mana recovers realistically
        for (let t = 0; t < waitFrames; t++) {
            tickProgram(barrel, state, random);
        }
    }

    return { casts, skipped, roundFrames, manaSpent, shots, damagePoints, anyFired, anyManaSkip };
}

/**
 * Simulate one full round of a programmable barrel for the hangar preview
 * (docs/plan/45-programmable-barrel.md section 8, docs/plan/47-program-build.md).
 * Shuffled barrels average summary metrics across `samples` rounds.
 */
export function previewProgram(barrel: EtchedBarrel, options: PreviewOptions = {}): ProgramPreview {
    const reloadMultiplier = Math.max(0.01, options.reloadMultiplier ?? 1);
    const clockFactor = Math.max(0.01, options.clockFactor ?? 1);
    const framesPerSec = SERVER_TPS * clockFactor * reloadMultiplier;
    const manaRegenPerSec = barrel.stats.manaRegen * framesPerSec;

    if (barrel.program.length === 0) {
        return {
            casts: [],
            skipped: [],
            summary: {
                framesPerSec,
                castsPerRound: 0,
                roundFrames: 0,
                roundSec: 0,
                manaSpentPerRound: 0,
                manaSpentPerSec: 0,
                manaRegenPerSec,
                manaNetPerSec: manaRegenPerSec,
                sustainSec: Infinity,
                shotsPerRound: 0,
                shotsPerSec: 0,
                damagePointsPerRound: 0,
                damagePointsPerSec: 0,
                sampledRounds: 1,
            },
        };
    }

    const random = options.random ?? defaultRng();
    const maxCasts = options.maxCasts ?? Math.max(32, barrel.program.length * 4 + 16);
    const sampledRounds = barrel.stats.shuffle ? Math.max(1, Math.trunc(options.samples ?? 20)) : 1;

    let firstRound: SimulatedRound | null = null;
    let sumCasts = 0;
    let sumFrames = 0;
    let sumMana = 0;
    let sumShots = 0;
    let sumDamage = 0;
    let anyFired = false;
    let anyManaSkip = false;

    for (let s = 0; s < sampledRounds; s++) {
        const round = simulateOneRound(barrel, framesPerSec, random, options.env, maxCasts);
        if (!firstRound) firstRound = round;
        sumCasts += round.casts.length;
        sumFrames += round.roundFrames;
        sumMana += round.manaSpent;
        sumShots += round.shots;
        sumDamage += round.damagePoints;
        if (round.anyFired) anyFired = true;
        if (round.anyManaSkip) anyManaSkip = true;
    }

    const castsPerRound = sumCasts / sampledRounds;
    const roundFrames = sumFrames / sampledRounds;
    const roundSec = roundFrames / framesPerSec;
    const manaSpentPerRound = sumMana / sampledRounds;
    const manaSpentPerSec = roundSec > 0 ? manaSpentPerRound / roundSec : 0;
    const manaNetPerSec = manaRegenPerSec - manaSpentPerSec;
    const shotsPerRound = sumShots / sampledRounds;
    const shotsPerSec = roundSec > 0 ? shotsPerRound / roundSec : 0;
    const damagePointsPerRound = sumDamage / sampledRounds;
    const damagePointsPerSec = roundSec > 0 ? damagePointsPerRound / roundSec : 0;

    let sustainSec: number;
    if (!anyFired && anyManaSkip) {
        sustainSec = 0;
    } else if (manaNetPerSec >= -1e-9) {
        sustainSec = Infinity;
    } else {
        sustainSec = barrel.stats.manaMax / (manaSpentPerSec - manaRegenPerSec);
    }

    return {
        casts: firstRound!.casts,
        skipped: firstRound!.skipped,
        summary: {
            framesPerSec,
            castsPerRound,
            roundFrames,
            roundSec,
            manaSpentPerRound,
            manaSpentPerSec,
            manaRegenPerSec,
            manaNetPerSec,
            sustainSec,
            shotsPerRound,
            shotsPerSec,
            damagePointsPerRound,
            damagePointsPerSec,
            sampledRounds,
        },
    };
}
