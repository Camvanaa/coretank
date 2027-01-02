import type { Element } from "../catalog/affinities";
import { CIRCUITS, circuit, type CircuitClass, type CircuitDef, type CircuitShape } from "../catalog/circuits";
import {
    barrelCircuitClass,
    barrelCircuitShape,
    barrelCircuitStats,
    INSCRIBABLE_BARRELS,
    variantTriggerSpec,
} from "./barrelCircuit";
import { baseRarity } from "./cost";
import type {
    CastCosts,
    CastEnvironment,
    CastResult,
    EtchedBarrel,
    ProgramEntry,
    ProgramShot,
    ProgramState,
    ShotGroup,
    ShotTrigger,
    TriggerKind,
} from "./types";

/* --------------------------------------------------------------------------
 * Circuit classification table (docs/plan/45-programmable-barrel.md, 46-circuits.md)
 *
 * 1. NUMERIC_MODS: circuits that directly change ShotGroup numbers, recoil, or cast costs.
 *    `effect: true` means the circuit also increments `ShotGroup.effects[id]` for the server.
 * 2. EFFECT_ONLY: modifiers whose entire behavior (beyond catalog mana/delay/recharge)
 *    is forwarded to the server in `ShotGroup.effects`.
 * 3. TANK_ACTS: circuits acting on the tank itself rather than emitting a projectile (`CastResult.acts`).
 * 4. PASSIVE_DRAW: passive circuits active while mounted; when drawn they only pay mana and draw 1.
 * 5. FLOW / DYNAMIC / PROJECTILE: handled explicitly in `executeCircuit`.
 * -------------------------------------------------------------------------- */

interface NumericMod {
    readonly spread?: number;
    readonly speedMul?: number;
    readonly speedSub?: number;
    readonly lifetime?: number;
    readonly setLifetime?: number;
    readonly damage?: number;
    readonly element?: readonly [Element, number];
    readonly crit?: number;
    readonly blastDamage?: number;
    readonly blastRadius?: number;
    readonly bounces?: number;
    readonly recoil?: number;
    readonly exposed?: number;
    readonly maxHealth?: number;
    readonly nullShot?: true;
    readonly removeBounce?: true;
    /** Also record in ShotGroup.effects for server-side projectile behavior. */
    readonly effect?: true;
}

export const NUMERIC_MODS: Readonly<Record<string, NumericMod>> = {
    // Damage & crit modifiers
    "damage-plus": { damage: 10 },
    "heavy-shot": { damage: 43.75, speedMul: 0.3, recoil: 0.5 },
    "light-shot": { damage: -25, speedMul: 7.5, spread: -6, blastRadius: -70 },
    "bloodlust": { damage: 32.5, spread: 6, recoil: 0.3, exposed: 75 },
    "critical-plus": { crit: 15 },
    "null-shot": { lifetime: 280, nullShot: true, effect: true },

    // Flight & spread modifiers
    "speed-up": { speedMul: 2.5 },
    "accelerating-shot": { speedMul: 0.32, effect: true },
    "decelerating-shot": { speedMul: 1.68, effect: true },
    "increase-lifetime": { lifetime: 75 },
    "reduce-lifetime": { lifetime: -42 },
    "instant-expiry": { setLifetime: 3 },
    "reduce-spread": { spread: -60 },
    "heavy-spread": { spread: 720 },

    // Tempo modifiers with numeric side effects
    "fixed-recharge": { recoil: -0.8 },
    "recoil": { recoil: 2 },
    "recoil-damper": { recoil: -2 },
    "blood-to-mana": { maxHealth: 0.01 },

    // Homing with speed factor
    "target-blink": { speedMul: 0.75, effect: true },

    // Path modifiers with speed / damage / lifetime
    "slithering-path": { speedMul: 2, effect: true },
    "chaotic-path": { speedMul: 2, effect: true },
    "ping-pong-path": { lifetime: 25, effect: true },
    "spiral-arc": { damage: 2.5, lifetime: 50, effect: true },
    "orbiting-arc": { damage: 2.5, lifetime: 25, effect: true },
    "hull-orbit": { damage: 2.5, lifetime: 80, effect: true },
    "phasing-arc": { speedMul: 0.33, lifetime: 80, effect: true },
    "eight-way-path": { damage: 5, effect: true },
    "horizontal-path": { damage: 7.5, effect: true },
    "fly-upwards": { speedMul: 1.2, effect: true },
    "fly-downwards": { speedMul: 1.2, effect: true },

    // Pierce & bounce
    "piercing-shot": { damage: -15, effect: true },
    "bounce": { bounces: 10 },
    "remove-bounce": { removeBounce: true, effect: true },
    "explosive-bounce": { bounces: 1, effect: true },
    "spark-bounce": { bounces: 1, effect: true },
    "lightning-bounce": { bounces: 1, effect: true },
    "four-way-light-bounce": { bounces: 1, effect: true },
    "beam-bounce": { bounces: 1, effect: true },
    "bubble-bounce": { bounces: 1, effect: true },
    "clone-bounce": { bounces: 1, effect: true },

    // Copies & fizzle
    "chain-shot": { spread: 10, effect: true },
    "fizzle": { speedMul: 1.2, effect: true },

    // Explosion & shield modifiers
    "cluster-bombs": { blastDamage: 5, blastRadius: 28, effect: true },
    "explosive-shot": { blastDamage: 5, blastRadius: 105, speedMul: 0.75, recoil: 0.3, effect: true },
    "focused-blast": { blastDamage: 20, effect: true },
    "projectile-shield": { speedMul: 0.4, effect: true },

    // Elemental charge modifiers
    "lightning-charge": { element: ["lightning", 2.5], effect: true },
    "ice-charge": { element: ["ice", 5], effect: true },
    "fire-charge": { element: ["fire", 2.5], effect: true },

    // Placement circuits with spread (also emit a projectile)
    "warp-cast": { spread: -6 },
    "teleporting-cast": { spread: 24 },

    // Special projectiles with spread or speed adjustment
    "teleport-bolt": { spread: -2 },
    "short-teleport-bolt": { spread: -2 },
    "recall-bolt": { spread: -2 },
    "swap-bolt": { spread: -2 },
    "return": { spread: -2 },
    "healing-bolt": { spread: 2 },
    "friendly-fly": { spread: 24 },
    "fly-swarm": { spread: 6 },
    "firebug-swarm": { spread: 12 },
    "wasp-swarm": { spread: 24 },
    "glittering-field": { speedSub: 2 },
};

/** Modifiers that only record their count in `ShotGroup.effects` (plus catalog mana/delay/recharge). */
export const EFFECT_ONLY_MODS: ReadonlySet<string> = new Set([
    "center-cast",
    "damage-field",
    "shots-to-power",
    "knockback",
    // Homing (all except target-blink, which is in NUMERIC_MODS)
    "homing",
    "short-range-homing",
    "turn-to-foes",
    "accelerative-homing",
    "auto-aim",
    "aiming-arc",
    "boomerang",
    "anti-homing",
    // Path (wall-avoidance has no numeric mod)
    "wall-avoidance",
    // Drilling
    "drilling-shot",
    // Copies
    "random-clones",
    "clone-trail",
    "upward-clones",
    "downward-clones",
    "expiry-clones",
    "orbiting-clones",
    "triple-split",
    // Orbits, throwers, curses, bundles & explosion removal
    "sawblade-orbit",
    "fireball-orbit",
    "beam-orbit",
    "nuke-orbit",
    "fireball-thrower",
    "sideways-fireballs",
    "lightning-thrower",
    "tentacle-thrower",
    "beam-thrower",
    "fireball-curse",
    "lightning-curse",
    "tentacle-curse",
    "eight-way-bombs",
    "five-bomb-volley",
    "firecrackers",
    "chaos-burst",
    "remove-explosion",
    // Status, arcs, conditional crits & detonations
    "lightning-arc",
    "fire-arc",
    "poison-arc",
    "blast-arc",
    "venom-curse",
    "weaken-direct",
    "weaken-explosives",
    "weaken-lightning",
    "weaken-ramming",
    "crit-on-fire",
    "crit-on-water",
    "crit-on-poison",
    "crit-on-cracked",
    "blast-on-frost",
    "mega-blast-on-frost",
    "blast-on-lightning",
    "mega-blast-on-lightning",
    "execute",
    "charm",
    "necromancy",
    "gravity-curse",
    // Trails, glimmers & beam enhancer
    "fire-trail",
    "water-trail",
    "poison-trail",
    "acid-trail",
    "oil-trail",
    "gunpowder-trail",
    "rainbow-trail",
    "red-glimmer",
    "orange-glimmer",
    "yellow-glimmer",
    "green-glimmer",
    "blue-glimmer",
    "purple-glimmer",
    "rainbow-glimmer",
    "faded-shot",
    "light",
    "wide-beam",
]);

/** Tank-level acts added to `CastResult.acts` instead of emitting a projectile. */
export const TANK_ACTS: ReadonlySet<string> = new Set([
    "cross-wall",
    "parallel-wall",
    "radar-scan",
    "phase-out",
    "shots-to-rockets",
    "shots-to-sawblades",
    "shots-to-cross-blasts",
    "shots-to-black-holes",
    "shots-to-nukes",
    "shots-to-acid",
]);

/** Passive circuits that stay active while mounted and just draw 1 when drawn. */
export const PASSIVE_DRAW: ReadonlySet<string> = new Set([
    "ring-shield",
    "sector-shield",
    "wingman-drone",
    "torch",
    "arc-lamp",
]);

/* --------------------------------------------------------------------------
 * Flow circuit lookup tables
 * -------------------------------------------------------------------------- */

interface MulticastSpec {
    readonly draws: number;
    readonly spread?: number;
    readonly pattern?: number;
}

const MULTICASTS: Readonly<Record<string, MulticastSpec>> = {
    "double-cast": { draws: 2 },
    "triple-cast": { draws: 3 },
    "quadruple-cast": { draws: 4 },
    "octuple-cast": { draws: 8 },
    "double-scatter": { draws: 2, spread: 10 },
    "triple-scatter": { draws: 3, spread: 20 },
    "quadruple-scatter": { draws: 4, spread: 40 },
    "front-back-formation": { draws: 2, spread: -5, pattern: 180 },
    "bifurcated-formation": { draws: 2, spread: -8, pattern: 45 },
    "three-way-formation": { draws: 3, spread: -8, pattern: 90 },
    "trifurcated-formation": { draws: 3, spread: -5, pattern: 20 },
    "pentagon-formation": { draws: 5, spread: -12, pattern: 180 },
    "hexagon-formation": { draws: 6, spread: -15, pattern: 180 },
};

interface DivideSpec {
    readonly count: number;
    readonly limit: number;
    readonly damage: number;
    readonly blastRadius: number;
}

const DIVIDES: Readonly<Record<string, DivideSpec>> = {
    "divide-by-2": { count: 2, limit: 5, damage: -5, blastRadius: -35 },
    "divide-by-3": { count: 3, limit: 4, damage: -10, blastRadius: -70 },
    "divide-by-4": { count: 4, limit: 4, damage: -15, blastRadius: -140 },
    "divide-by-10": { count: 10, limit: 3, damage: -37.5, blastRadius: -280 },
};

interface VolleySpec {
    readonly extra: number;
    readonly pattern: number;
}

const VOLLEYS: Readonly<Record<string, VolleySpec>> = {
    "front-back-volley": { extra: 1, pattern: 180 },
    "bifurcated-volley": { extra: 1, pattern: 45 },
    "three-way-volley": { extra: 2, pattern: 90 },
    "trifurcated-volley": { extra: 2, pattern: 20 },
    "four-way-volley": { extra: 3, pattern: 180 },
    "five-way-volley": { extra: 4, pattern: 180 },
    "six-way-volley": { extra: 5, pattern: 180 },
};

interface AddTriggerSpec {
    readonly kind: TriggerKind;
    readonly ticks?: number;
}

const ADD_TRIGGERS: Readonly<Record<string, AddTriggerSpec>> = {
    "add-hit-trigger": { kind: "hit" },
    "add-timer-trigger": { kind: "timer", ticks: 20 },
    "add-expiration-trigger": { kind: "expire" },
};

const CONDITION_STARTS: ReadonlySet<string> = new Set([
    "condition-low-health",
    "condition-enemies",
    "condition-projectiles",
    "condition-every-other",
]);

export const PLACEMENT_PROJECTILES: ReadonlySet<string> = new Set([
    "long-distance-cast",
    "warp-cast",
    "teleporting-cast",
]);

/** 24-slot distribution for random-damage (mean +5). */
const RANDOM_DAMAGE_TABLE: readonly number[] = [
    -60, -40, -30, -20, -20, -10,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    10, 20, 20, 30, 40, 40, 60, 80,
];

/** Circuits that prevent result caching because they depend on randomness or world state. */
const UNCACHEABLE_CIRCUITS: ReadonlySet<string> = new Set([
    "random-circuit",
    "random-projectile",
    "random-deployed",
    "random-modifier",
    "copy-random",
    "copy-random-thrice",
    "copy-three-random",
    "copy-neighbor",
    "random-damage",
    "condition-low-health",
    "condition-enemies",
    "condition-projectiles",
    "condition-every-other",
    "foes-to-power",
    "merit-to-power",
    "blood-to-power",
    "mana-to-damage",
]);

/* --------------------------------------------------------------------------
 * Random circuit pools
 * -------------------------------------------------------------------------- */

const PROJECTILE_BARRELS = INSCRIBABLE_BARRELS.filter(k => barrelCircuitShape(k) !== "deploy");
const DEPLOY_BARRELS = INSCRIBABLE_BARRELS.filter(k => barrelCircuitShape(k) === "deploy");
const SPECIAL_NON_DEPLOY = CIRCUITS.filter(c => c.shape !== undefined && c.shape !== "deploy").map(c => c.id);
const SPECIAL_DEPLOY = CIRCUITS.filter(c => c.shape === "deploy").map(c => c.id);
const MODIFIER_IDS = CIRCUITS.filter(c => c.class === "modifier").map(c => c.id);

/* --------------------------------------------------------------------------
 * Entry metadata helpers
 * -------------------------------------------------------------------------- */

const hasOwn = Object.prototype.hasOwnProperty;

function entryClass(entry: ProgramEntry): CircuitClass | undefined {
    if ("barrel" in entry) return barrelCircuitClass(entry.barrel);
    return circuit(entry.circuit)?.class;
}

function entryShape(entry: ProgramEntry): CircuitShape | undefined {
    if ("barrel" in entry) return barrelCircuitShape(entry.barrel);
    return circuit(entry.circuit)?.shape;
}

function entryMana(entry: ProgramEntry): number {
    if ("barrel" in entry) return barrelCircuitStats(entry.barrel, entry.rarity, entry.variant).mana;
    return circuit(entry.circuit)?.mana ?? 0;
}

function entryInitialUses(entry: ProgramEntry): number | null {
    if ("barrel" in entry) return null;
    return circuit(entry.circuit)?.uses ?? null;
}

function entryIsRecursive(entry: ProgramEntry): boolean {
    if ("barrel" in entry) return false;
    return circuit(entry.circuit)?.recursive === true;
}

/** Whether an entry emits a projectile that can hold a trigger (used by added triggers, volleys, availability). */
function entryHasProjectile(entry: ProgramEntry): boolean {
    if ("barrel" in entry) return true;
    const def = circuit(entry.circuit);
    if (!def) return false;
    return def.shape !== undefined || def.id === "delayed-cast" || PLACEMENT_PROJECTILES.has(def.id);
}

/** Whether Add Trigger treats this non-projectile target as "no payload found" instead of stopping cleanly. */
function isAddTriggerFallbackTarget(entry: ProgramEntry): boolean {
    if ("barrel" in entry) return false;
    return TANK_ACTS.has(entry.circuit) || entry.circuit === "zero-delay";
}

function clampRoll(random: () => number): number {
    const r = random();
    if (!Number.isFinite(r) || r < 0) return 0;
    return r >= 1 ? 0.999999999999 : r;
}

function shuffleInPlace(arr: number[], random: () => number): void {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(clampRoll(random) * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
    }
}

function buildOrderedDeck(length: number, shuffle: boolean, random: () => number): number[] {
    const deck = new Array<number>(length);
    for (let i = 0; i < length; i++) deck[i] = i;
    if (shuffle && length > 1) shuffleInPlace(deck, random);
    return deck;
}

/* --------------------------------------------------------------------------
 * Per-barrel WeakMap cache (docs/plan/45-programmable-barrel.md)
 * -------------------------------------------------------------------------- */

const MAX_CACHE_ENTRIES = 256;

interface CachedCast {
    readonly minManaRequired: number;
    readonly manaDelta: number;
    readonly rechargeDelta: number;
    readonly nextDeck: readonly number[];
    readonly nextDiscard: readonly number[];
    readonly nextUses: readonly (number | null)[];
    readonly delay: number;
    readonly checkedAvailable: readonly number[];
    readonly result: CastResult;
}

interface BarrelCache {
    readonly cacheable: boolean;
    readonly hasLimitedUses: boolean;
    readonly hasSetRecharge: boolean;
    readonly entries: Map<string, CachedCast>;
}

const barrelCaches = new WeakMap<EtchedBarrel, BarrelCache>();

function getBarrelCache(barrel: EtchedBarrel): BarrelCache {
    let cache = barrelCaches.get(barrel);
    if (cache) return cache;

    let cacheable = !barrel.stats.shuffle;
    let hasLimitedUses = false;
    let hasSetRecharge = false;

    if (barrel.stats.always) {
        if (UNCACHEABLE_CIRCUITS.has(barrel.stats.always)) cacheable = false;
        if (barrel.stats.always === "fixed-recharge") hasSetRecharge = true;
    }
    for (const entry of barrel.program) {
        if ("circuit" in entry) {
            if (UNCACHEABLE_CIRCUITS.has(entry.circuit)) cacheable = false;
            if (entry.circuit === "fixed-recharge") hasSetRecharge = true;
            if (circuit(entry.circuit)?.uses !== undefined) hasLimitedUses = true;
        }
    }

    cache = { cacheable, hasLimitedUses, hasSetRecharge, entries: new Map() };
    barrelCaches.set(barrel, cache);
    return cache;
}

function makeCacheKey(state: ProgramState, hasLimitedUses: boolean, hasSetRecharge: boolean): string {
    let key = `${state.deck.join(",")}|${state.discard.join(",")}`;
    if (hasLimitedUses) key += `|${state.uses.map(u => (u === null ? "" : String(u))).join(",")}`;
    if (hasSetRecharge) key += `|${state.roundRecharge}`;
    return key;
}

/* --------------------------------------------------------------------------
 * Group helpers & cast context
 * -------------------------------------------------------------------------- */

interface WorkingGroup {
    group: ShotGroup;
    hasNullShot: boolean;
    hasRemoveBounce: boolean;
}

function createWorkingGroup(barrel: EtchedBarrel, isRoot: boolean): WorkingGroup {
    return {
        group: {
            shots: [],
            delay: isRoot ? barrel.stats.delay : 0,
            spread: barrel.stats.spread,
            speed: barrel.stats.speed,
            lifetime: 0,
            setLifetime: null,
            damage: 0,
            elements: {},
            crit: 0,
            blastDamage: 0,
            blastRadius: 0,
            bounces: 0,
            pattern: null,
            effects: {},
        },
        hasNullShot: false,
        hasRemoveBounce: false,
    };
}

function finalizeGroup(wg: WorkingGroup): ShotGroup {
    const g = wg.group;
    g.spread = Math.max(0, g.spread);
    g.speed = Math.max(0, Math.min(20, g.speed));
    if (wg.hasRemoveBounce) g.bounces = 0;
    if (wg.hasNullShot) {
        g.damage = 0;
        g.elements = {};
        g.blastDamage = 0;
        g.crit = 0;
    }
    return g;
}

function addEffect(group: ShotGroup, id: string, mult: number): void {
    group.effects[id] = (group.effects[id] ?? 0) + mult;
}

function recordGravityUse(group: ShotGroup, entry: ProgramEntry, slot: number): void {
    if ("circuit" in entry && entry.circuit === "gravity-curse") (group.gravitySlots ??= []).push(slot);
}

function applyNumericMod(wg: WorkingGroup, mod: NumericMod, id: string, mult: number, ctx: CastContext): void {
    const g = wg.group;
    if (mod.spread !== undefined) g.spread += mod.spread * mult;
    if (mod.speedMul !== undefined && g.speed > 0) {
        g.speed *= mult === 1 ? mod.speedMul : Math.pow(mod.speedMul, mult);
    }
    if (mod.speedSub !== undefined) g.speed = Math.max(0, g.speed - mod.speedSub * mult);
    if (mod.lifetime !== undefined) g.lifetime += mod.lifetime * mult;
    if (mod.setLifetime !== undefined) g.setLifetime = mod.setLifetime;
    if (mod.damage !== undefined) g.damage += mod.damage * mult;
    if (mod.element !== undefined) {
        const [el, pts] = mod.element;
        g.elements[el] = (g.elements[el] ?? 0) + pts * mult;
    }
    if (mod.crit !== undefined) g.crit += mod.crit * mult;
    if (mod.blastDamage !== undefined) g.blastDamage += mod.blastDamage * mult;
    if (mod.blastRadius !== undefined) g.blastRadius += mod.blastRadius * mult;
    if (mod.bounces !== undefined) g.bounces += mod.bounces * mult;
    if (mod.recoil !== undefined) ctx.recoil += mod.recoil * mult;
    if (mod.exposed !== undefined && mod.exposed > ctx.costs.exposed) ctx.costs.exposed = mod.exposed;
    if (mod.maxHealth !== undefined) ctx.costs.maxHealth += mod.maxHealth * mult;
    if (mod.nullShot) wg.hasNullShot = true;
    if (mod.removeBounce) wg.hasRemoveBounce = true;
    if (mod.effect) addEffect(g, id, mult);
}

interface CastContext {
    readonly barrel: EtchedBarrel;
    readonly state: ProgramState;
    readonly env: CastEnvironment;
    readonly hand: number[];
    readonly ran: number[];
    readonly skipped: { slot: number; reason: "mana" | "uses" | "unavailable" }[];
    readonly acts: string[];
    actSlots?: number[];
    readonly costs: CastCosts;
    recoil: number;
    dontDraw: boolean;
    noWrap: boolean;
    refreshed: boolean;
    deckEmptied: boolean;
    forceRecharge: boolean;
    /** A projectile has been in the hand, even if a refresh took it out again. */
    drewProjectile: boolean;
    // Per-cast caches for shared rolls & world queries
    randomDamageRoll: number | null;
    zetaResolved: boolean;
    zetaPick: ProgramEntry | null;
    essenceCache: number | null;
    meritLeft: number | null;
    healthShare: number | null;
    // Result cache tracking
    canStoreCache: boolean;
    manaDelta: number;
    minManaRequired: number;
    checkedAvailable: Set<number>;
}

function checkAvailable(ctx: CastContext, entry: ProgramEntry, slot: number): boolean {
    if (!entryHasProjectile(entry)) return true;
    const ok = ctx.env.available(entry, slot);
    if (ok) {
        if (slot >= 0) ctx.checkedAvailable.add(slot);
    } else {
        ctx.canStoreCache = false;
    }
    return ok;
}

function recordManaCost(ctx: CastContext, cost: number): void {
    const needed = cost - ctx.manaDelta;
    if (needed > ctx.minManaRequired) ctx.minManaRequired = needed;
    ctx.manaDelta -= cost;
    ctx.state.mana -= cost;
}

function wrapDeck(ctx: CastContext): boolean {
    if (ctx.noWrap || ctx.state.discard.length === 0) return false;
    ctx.deckEmptied = true;
    const next = ctx.state.discard.slice();
    ctx.state.discard.length = 0;
    if (ctx.barrel.stats.shuffle) {
        shuffleInPlace(next, ctx.env.random);
    } else {
        next.sort((a, b) => a - b);
    }
    ctx.state.deck.push(...next);
    return true;
}

function drawActions(ctx: CastContext, wg: WorkingGroup, count: number, canWrap: boolean): void {
    if (ctx.dontDraw || count <= 0) return;
    for (let i = 0; i < count; i++) {
        if (ctx.dontDraw) break;
        if (!drawOne(ctx, wg, canWrap)) break;
    }
}

function drawOne(ctx: CastContext, wg: WorkingGroup, canWrap: boolean): boolean {
    let allowWrap = canWrap;
    while (true) {
        if (ctx.state.deck.length === 0) {
            if (!allowWrap || !wrapDeck(ctx)) return false;
        }
        const slot = ctx.state.deck.shift()!;
        const entry = ctx.barrel.program[slot];

        if (ctx.state.uses[slot] === 0) {
            ctx.skipped.push({ slot, reason: "uses" });
            ctx.state.discard.push(slot);
            allowWrap = false;
            continue;
        }
        if (!checkAvailable(ctx, entry, slot)) {
            ctx.skipped.push({ slot, reason: "unavailable" });
            ctx.state.discard.push(slot);
            allowWrap = false;
            continue;
        }
        const cost = entryMana(entry);
        if (ctx.state.mana < cost) {
            ctx.skipped.push({ slot, reason: "mana" });
            ctx.state.discard.push(slot);
            ctx.canStoreCache = false;
            allowWrap = false;
            continue;
        }

        recordManaCost(ctx, cost);
        ctx.hand.push(slot);
        ctx.ran.push(slot);
        const cls = entryClass(entry);
        if (cls === "projectile" || cls === "static") ctx.drewProjectile = true;
        executeEntry(ctx, wg, entry, slot, 0, 1, 1);
        recordGravityUse(wg.group, entry, slot);
        return true;
    }
}

function emitShot(
    ctx: CastContext,
    wg: WorkingGroup,
    entry: ProgramEntry,
    slot: number,
    count: number,
    triggerSpec?: { readonly kind: TriggerKind; readonly ticks?: number; readonly draws: number },
): void {
    const triggers: ShotTrigger[] = [];
    if (triggerSpec && !ctx.dontDraw) {
        const child = createWorkingGroup(ctx.barrel, false);
        drawActions(ctx, child, triggerSpec.draws, true);
        const payload = finalizeGroup(child);
        if (payload.shots.length > 0) {
            triggers.push({
                kind: triggerSpec.kind,
                ...(triggerSpec.ticks !== undefined ? { ticks: triggerSpec.ticks } : {}),
                payload,
            });
        }
    }
    const shots = wg.group.shots;
    if (triggers.length === 0 && shots.length > 0) {
        const prev = shots[shots.length - 1];
        if (prev.slot === slot && prev.entry === entry && prev.triggers.length === 0) {
            prev.count += count;
            return;
        }
    }
    shots.push({ entry, slot, count, triggers });
}

/* --------------------------------------------------------------------------
 * Divide-by repeat folding analysis
 *
 * When a divide chain has a pure, non-drawing, non-random leaf (and no limited-use
 * intermediate targets below iteration 1), multiplying the execution count gives
 * the exact same ShotGroup, costs, recoil and deck state without looping 800 times.
 * -------------------------------------------------------------------------- */

function isPureFoldableLeaf(entry: ProgramEntry, allowDrawingModifier: boolean, blastRadius: number): boolean {
    if ("barrel" in entry) {
        return entry.variant === undefined;
    }
    const id = entry.circuit;
    const def = circuit(id);
    if (!def) return false;

    // Special projectiles without built-in triggers
    if (def.shape !== undefined) {
        return id !== "hollow-egg";
    }
    if (id === "zero-delay") return true;

    // Modifiers and blood-to-mana only avoid drawing when the leaf divide runs at its limit (dontDraw = true)
    if (!allowDrawingModifier) return false;
    if (EFFECT_ONLY_MODS.has(id)) return true;
    if (hasOwn.call(NUMERIC_MODS, id)) {
        const mod = NUMERIC_MODS[id];
        // Avoid folding blastRadius modifiers if current blastRadius is negative (non-linear with clamp at 0)
        if (mod.blastRadius !== undefined && blastRadius < 0) return false;
        return true;
    }
    if (id === "add-mana" || id === "reduce-recharge" || id === "foes-to-power") return true;
    return false;
}

/**
 * Checks whether a divide chain starting at `iter` can be evaluated with repeat multiplication.
 * Returns false if any sub-target at depth >= 2 has limited uses or if the leaf can draw/randomize.
 */
function canFoldDivideChain(ctx: CastContext, wg: WorkingGroup, iter: number, rec: number): boolean {
    let curIter = iter;
    let curRec = rec;
    const deck = ctx.state.deck;

    while (true) {
        if (curIter - 1 >= deck.length) return false;
        const slot = deck[curIter - 1];
        const entry = ctx.barrel.program[slot];
        if (ctx.state.uses[slot] === 0) return false;
        if (entryIsRecursive(entry) && curRec >= 2) return false;
        // Sub-targets below iteration 1 get their uses deducted per parent iteration, so don't fold limited ones
        if (curIter > 1 && ctx.state.uses[slot] !== null) return false;
        if (!checkAvailable(ctx, entry, slot)) return false;

        const nextRec = entryIsRecursive(entry) ? curRec + 1 : curRec;
        if ("circuit" in entry && hasOwn.call(DIVIDES, entry.circuit)) {
            const spec = DIVIDES[entry.circuit];
            if (curIter + 1 >= spec.limit) {
                // Next divide hits its limit: it copies its target once with dontDraw = true
                const leafIdx = curIter; // (curIter + 1) - 1
                if (leafIdx >= deck.length) return true;
                const leafSlot = deck[leafIdx];
                const leafEntry = ctx.barrel.program[leafSlot];
                if (ctx.state.uses[leafSlot] !== null) return false;
                if (entryIsRecursive(leafEntry) && nextRec >= 2) return true;
                if (!checkAvailable(ctx, leafEntry, leafSlot)) return false;
                return isPureFoldableLeaf(leafEntry, true, wg.group.blastRadius);
            }
            curIter++;
            curRec = nextRec;
            continue;
        }
        return isPureFoldableLeaf(entry, false, wg.group.blastRadius);
    }
}

/* --------------------------------------------------------------------------
 * Circuit execution
 * -------------------------------------------------------------------------- */

function executeCopySlot(
    ctx: CastContext,
    wg: WorkingGroup,
    slot: number,
    rec: number,
    divideIter: number,
    mult: number,
): number | undefined {
    const entry = ctx.barrel.program[slot];
    if (entryIsRecursive(entry)) {
        if (rec >= 2) return undefined;
        return executeEntry(ctx, wg, entry, slot, rec + 1, divideIter, mult);
    }
    return executeEntry(ctx, wg, entry, slot, rec, divideIter, mult);
}

function executeCopyEntry(
    ctx: CastContext,
    wg: WorkingGroup,
    entry: ProgramEntry,
    rec: number,
): void {
    if (entryIsRecursive(entry)) {
        if (rec >= 2) return;
        executeEntry(ctx, wg, entry, -1, rec + 1, 1, 1);
        return;
    }
    executeEntry(ctx, wg, entry, -1, rec, 1, 1);
}

function executeEntry(
    ctx: CastContext,
    wg: WorkingGroup,
    entry: ProgramEntry,
    slot: number,
    rec: number,
    divideIter: number,
    mult: number,
): number | undefined {
    // 1. Inscribed barrel circuit
    if ("barrel" in entry) {
        const stats = barrelCircuitStats(entry.barrel, entry.rarity, entry.variant);
        wg.group.delay += stats.delay * mult;
        const trigger = entry.variant ? variantTriggerSpec(entry.variant) : undefined;
        emitShot(ctx, wg, entry, slot, mult, trigger);
        return undefined;
    }

    const id = entry.circuit;
    const def = circuit(id);
    if (!def) return undefined;

    // 2. Divide-by circuits (handle own delay/recharge save & restore)
    if (hasOwn.call(DIVIDES, id)) {
        return executeDivide(ctx, wg, def, DIVIDES[id], rec, divideIter, mult);
    }

    // 3. Copy circuits that save/restore delay/recharge/mana (Phi, Sigma, Mu)
    if (id === "copy-projectiles" || id === "copy-deployed" || id === "copy-modifiers") {
        executeScanCopy(ctx, wg, id, rec);
        return undefined;
    }

    // Apply catalog delay / recharge for all other circuits
    if (def.delay !== undefined) wg.group.delay += def.delay * mult;
    if (def.setDelay !== undefined) wg.group.delay = def.setDelay;
    if (def.recharge !== undefined) ctx.state.roundRecharge += def.recharge * mult;
    if (def.setRecharge !== undefined) ctx.state.roundRecharge = def.setRecharge;

    // 4. Special projectiles (52 catalog circuits with shape)
    if (def.shape !== undefined) {
        if (hasOwn.call(NUMERIC_MODS, id)) {
            applyNumericMod(wg, NUMERIC_MODS[id], id, mult, ctx);
        }
        const trigger = id === "hollow-egg" ? { kind: "expire" as const, draws: 1 } : undefined;
        emitShot(ctx, wg, entry, slot, mult, trigger);
        return undefined;
    }

    // 5. Trigger-bearing flow projectiles
    if (id === "delayed-cast") {
        emitShot(ctx, wg, entry, slot, mult, { kind: "timer", ticks: 100, draws: 3 });
        return undefined;
    }
    if (PLACEMENT_PROJECTILES.has(id)) {
        if (hasOwn.call(NUMERIC_MODS, id)) {
            applyNumericMod(wg, NUMERIC_MODS[id], id, mult, ctx);
        }
        emitShot(ctx, wg, entry, slot, mult, { kind: "expire", draws: 1 });
        return undefined;
    }

    // 6. Zero delay
    if (id === "zero-delay") {
        return undefined;
    }

    // 7. Tank acts
    if (TANK_ACTS.has(id)) {
        for (let i = 0; i < mult; i++) {
            ctx.acts.push(id);
            (ctx.actSlots ??= []).push(slot);
        }
        return undefined;
    }

    // 8. Passives (just draw 1)
    if (PASSIVE_DRAW.has(id)) {
        drawActions(ctx, wg, 1, true);
        return undefined;
    }

    // 9. Multicast & formations
    if (hasOwn.call(MULTICASTS, id)) {
        const spec = MULTICASTS[id];
        if (spec.spread !== undefined) wg.group.spread += spec.spread * mult;
        drawActions(ctx, wg, spec.draws, true);
        if (spec.pattern !== undefined) wg.group.pattern = spec.pattern;
        return undefined;
    }
    if (id === "all-out-cast") {
        const remaining = ctx.state.deck.length;
        if (remaining > 0) drawActions(ctx, wg, remaining, false);
        return undefined;
    }

    // 10. Copy circuits
    if (id === "copy-first") {
        const target = ctx.state.discard[0] ?? ctx.hand[0] ?? ctx.state.deck[0];
        if (target !== undefined) executeCopySlot(ctx, wg, target, rec, 1, 1);
        return undefined;
    }
    if (id === "copy-last") {
        const d = ctx.state.deck;
        const h = ctx.hand;
        const target = d.length > 0 ? d[d.length - 1] : h.length > 0 ? h[h.length - 1] : undefined;
        if (target !== undefined) executeCopySlot(ctx, wg, target, rec, 1, 1);
        return undefined;
    }
    if (id === "copy-next-two") {
        const first = ctx.state.deck[0];
        const second = ctx.state.deck[1];
        if (first !== undefined) executeCopySlot(ctx, wg, first, rec, 1, 1);
        if (second !== undefined) executeCopySlot(ctx, wg, second, rec, 1, 1);
        return undefined;
    }
    if (id === "copy-all") {
        const prevDontDraw = ctx.dontDraw;
        ctx.dontDraw = true;
        const discardSnap = ctx.state.discard.slice();
        const handSnap = ctx.hand.slice();
        const deckSnap = ctx.state.deck.slice();
        for (const s of discardSnap) {
            const e = ctx.barrel.program[s];
            if ("circuit" in e && e.circuit === "refresh") continue;
            executeCopySlot(ctx, wg, s, rec, 1, 1);
        }
        for (const s of handSnap) {
            const e = ctx.barrel.program[s];
            if ("circuit" in e && e.circuit === "refresh") continue;
            if (entryIsRecursive(e)) continue;
            executeCopySlot(ctx, wg, s, rec, 1, 1);
        }
        for (const s of deckSnap) {
            const e = ctx.barrel.program[s];
            if ("circuit" in e && e.circuit === "refresh") continue;
            executeCopySlot(ctx, wg, s, rec, 1, 1);
        }
        ctx.dontDraw = prevDontDraw;
        return undefined;
    }
    if (id === "copy-neighbor") {
        if (!ctx.zetaResolved) {
            ctx.zetaResolved = true;
            const neighbours = ctx.env.neighbours().filter(p => p.length > 0);
            if (neighbours.length > 0) {
                const prog = neighbours[Math.floor(clampRoll(ctx.env.random) * neighbours.length)];
                ctx.zetaPick = prog[Math.floor(clampRoll(ctx.env.random) * prog.length)];
            }
        }
        if (ctx.zetaPick) executeCopyEntry(ctx, wg, ctx.zetaPick, rec);
        drawActions(ctx, wg, 1, true);
        return undefined;
    }
    if (id === "copy-active") {
        const handSnap = ctx.hand.slice();
        for (const s of handSnap) {
            const e = ctx.barrel.program[s];
            if ("circuit" in e && e.circuit === "copy-active") continue;
            executeCopySlot(ctx, wg, s, rec, 1, 1);
        }
        drawActions(ctx, wg, 1, true);
        return undefined;
    }
    if (id === "copy-random" || id === "copy-random-thrice" || id === "copy-three-random") {
        executeCopyRandom(ctx, wg, id, rec);
        return undefined;
    }

    // 11. Add Trigger / Add Timer / Add Expiration Trigger
    if (hasOwn.call(ADD_TRIGGERS, id)) {
        executeAddTrigger(ctx, wg, ADD_TRIGGERS[id], rec);
        return undefined;
    }

    // 12. Conditions
    if (CONDITION_STARTS.has(id)) {
        executeCondition(ctx, wg, id);
        return undefined;
    }
    if (id === "condition-otherwise" || id === "condition-endpoint") {
        drawActions(ctx, wg, 1, true);
        return undefined;
    }

    // 13. Volleys
    if (hasOwn.call(VOLLEYS, id)) {
        executeVolley(ctx, wg, VOLLEYS[id]);
        return undefined;
    }

    // 14. Refresh
    if (id === "refresh") {
        executeWandRefresh(ctx);
        return undefined;
    }

    // 15. Random circuits
    if (id === "random-circuit" || id === "random-projectile" || id === "random-deployed" || id === "random-modifier") {
        executeRandomCircuit(ctx, wg, id, rec);
        return undefined;
    }

    // 16. Dynamic damage & cost modifiers (all draw 1)
    if (id === "mana-to-damage") {
        if (ctx.state.mana > 50) {
            const spent = ctx.state.mana - 50;
            ctx.state.mana = 50;
            wg.group.damage += spent * 0.625;
        }
        drawActions(ctx, wg, 1, true);
        return undefined;
    }
    if (id === "random-damage") {
        if (ctx.randomDamageRoll === null) {
            ctx.randomDamageRoll = RANDOM_DAMAGE_TABLE[Math.floor(clampRoll(ctx.env.random) * RANDOM_DAMAGE_TABLE.length)];
        }
        wg.group.damage += ctx.randomDamageRoll * mult;
        drawActions(ctx, wg, 1, true);
        return undefined;
    }
    if (id === "foes-to-power") {
        if (ctx.essenceCache === null) ctx.essenceCache = ctx.env.essence();
        wg.group.damage += ctx.essenceCache * mult;
        drawActions(ctx, wg, 1, true);
        return undefined;
    }
    if (id === "merit-to-power") {
        if (ctx.meritLeft === null) ctx.meritLeft = Math.max(0, ctx.env.merit());
        const g = Math.min(ctx.meritLeft * 0.05, 24000);
        ctx.meritLeft -= g;
        ctx.costs.merit += g;
        const bonus = g < 120 ? g : g < 300 ? g * 5 / 7 : g < 500 ? g * 5 / 9 : g * 5 / 11;
        wg.group.damage += bonus;
        drawActions(ctx, wg, 1, true);
        return undefined;
    }
    if (id === "blood-to-power") {
        if (ctx.healthShare === null) ctx.healthShare = Math.max(0, ctx.env.health());
        ctx.costs.health.push(0.05);
        wg.group.damage += 30 * ctx.healthShare;
        ctx.healthShare *= 0.95;
        drawActions(ctx, wg, 1, true);
        return undefined;
    }

    // 17. Standard numeric & effect-only modifiers (all draw 1)
    if (hasOwn.call(NUMERIC_MODS, id)) {
        applyNumericMod(wg, NUMERIC_MODS[id], id, mult, ctx);
        drawActions(ctx, wg, 1, true);
        return undefined;
    }
    if (EFFECT_ONLY_MODS.has(id)) {
        addEffect(wg.group, id, mult);
        drawActions(ctx, wg, 1, true);
        return undefined;
    }
    if (id === "add-mana" || id === "reduce-recharge") {
        drawActions(ctx, wg, 1, true);
        return undefined;
    }

    return undefined;
}

function executeDivide(
    ctx: CastContext,
    wg: WorkingGroup,
    def: CircuitDef,
    spec: DivideSpec,
    rec: number,
    iter: number,
    mult: number,
): number {
    // Step 1: apply own delay & recharge, then save them
    if (def.delay !== undefined) wg.group.delay += def.delay * mult;
    if (def.recharge !== undefined) ctx.state.roundRecharge += def.recharge * mult;
    const savedDelay = wg.group.delay;
    const savedRecharge = ctx.state.roundRecharge;

    let lastMax = iter;
    const targetIdx = iter - 1;
    const deck = ctx.state.deck;

    // Step 2: check target eligibility
    if (targetIdx < deck.length) {
        const targetSlot = deck[targetIdx];
        const targetEntry = ctx.barrel.program[targetSlot];
        const recBlocked = entryIsRecursive(targetEntry) && rec >= 2;

        if (!recBlocked && ctx.state.uses[targetSlot] !== 0 && checkAvailable(ctx, targetEntry, targetSlot)) {
            const copies = iter >= spec.limit ? 1 : spec.count;

            // Step 3: copy target N times (or fold via multiplier when pure and non-drawing)
            if (mult > 1 || (copies > 1 && iter === 1 && canFoldDivideChain(ctx, wg, iter, rec))) {
                const subMult = mult * copies;
                ctx.dontDraw = true;
                const subMax = executeCopySlot(ctx, wg, targetSlot, rec, iter + 1, subMult);
                ctx.dontDraw = false;
                if (subMax !== undefined) lastMax = subMax;
            } else {
                for (let i = 0; i < copies; i++) {
                    if (i === 0) ctx.dontDraw = true;
                    const subMax = executeCopySlot(ctx, wg, targetSlot, rec, iter + 1, 1);
                    if (i === 0) ctx.dontDraw = false;
                    if (subMax !== undefined) lastMax = subMax;
                }
            }

            // Step 4: deduct target uses
            const u = ctx.state.uses[targetSlot];
            if (u !== null && u > 0) {
                ctx.state.uses[targetSlot] = u - 1;
                recordGravityUse(wg.group, targetEntry, targetSlot);
            }

            // Step 5: at iteration 1, restore delay & recharge and discard `lastMax` cards from top of deck
            if (iter === 1) {
                wg.group.delay = savedDelay;
                ctx.state.roundRecharge = savedRecharge;
                const discardCount = Math.min(lastMax, ctx.state.deck.length);
                for (let i = 0; i < discardCount; i++) {
                    ctx.state.discard.push(ctx.state.deck.shift()!);
                }
            }
        }
    }

    // Step 6: apply divide penalties and set pattern angle to 5 deg
    wg.group.damage += spec.damage * mult;
    wg.group.blastRadius = Math.max(0, wg.group.blastRadius + spec.blastRadius * mult);
    wg.group.pattern = 5;

    // Step 7: report max iteration back to caller
    return lastMax;
}

function executeScanCopy(ctx: CastContext, wg: WorkingGroup, id: "copy-projectiles" | "copy-deployed" | "copy-modifiers", rec: number): void {
    const savedDelay = wg.group.delay;
    const savedRecharge = ctx.state.roundRecharge;
    const savedMana = ctx.state.mana;
    const prevDontDraw = ctx.dontDraw;
    ctx.dontDraw = true;

    const matches = (entry: ProgramEntry): boolean => {
        const cls = entryClass(entry);
        if (id === "copy-projectiles") return cls === "projectile";
        if (id === "copy-modifiers") return cls === "modifier";
        // Sigma: static projectiles plus lobbed & deployed projectile circuits (docs/plan/46-circuits.md)
        const shape = entryShape(entry);
        return cls === "static" || shape === "lob" || shape === "deploy";
    };

    const lists = [ctx.state.discard.slice(), ctx.hand.slice(), ctx.state.deck.slice()];
    for (const list of lists) {
        for (const s of list) {
            const e = ctx.barrel.program[s];
            if (matches(e)) executeCopySlot(ctx, wg, s, rec, 1, 1);
        }
    }

    wg.group.delay = savedDelay + (id === "copy-deployed" ? 30 : 50);
    ctx.state.roundRecharge = savedRecharge;
    ctx.state.mana = savedMana;

    if (id === "copy-projectiles") {
        ctx.dontDraw = prevDontDraw;
    } else {
        // Sigma and Mu clear dontDraw before their final draw
        ctx.dontDraw = false;
        drawActions(ctx, wg, 1, true);
    }
}

function executeCopyRandom(
    ctx: CastContext,
    wg: WorkingGroup,
    id: "copy-random" | "copy-random-thrice" | "copy-three-random",
    rec: number,
): void {
    const pickEligible = (): number | undefined => {
        const pool: number[] = [];
        for (const s of ctx.state.discard) if (ctx.state.uses[s] !== 0) pool.push(s);
        for (const s of ctx.state.deck) if (ctx.state.uses[s] !== 0) pool.push(s);
        if (pool.length === 0) return undefined;
        return pool[Math.floor(clampRoll(ctx.env.random) * pool.length)];
    };

    const deductUse = (slot: number): void => {
        const u = ctx.state.uses[slot];
        if (u !== null && u > 0) {
            ctx.state.uses[slot] = u - 1;
            recordGravityUse(wg.group, ctx.barrel.program[slot], slot);
        }
    };

    if (id === "copy-random") {
        const slot = pickEligible();
        if (slot !== undefined) {
            executeCopySlot(ctx, wg, slot, rec, 1, 1);
            deductUse(slot);
        }
    } else if (id === "copy-random-thrice") {
        const slot = pickEligible();
        if (slot !== undefined) {
            for (let i = 0; i < 3; i++) executeCopySlot(ctx, wg, slot, rec, 1, 1);
            deductUse(slot);
        }
    } else {
        for (let i = 0; i < 3; i++) {
            const slot = pickEligible();
            if (slot === undefined) break;
            executeCopySlot(ctx, wg, slot, rec, 1, 1);
            deductUse(slot);
        }
    }
}

function executeAddTrigger(ctx: CastContext, wg: WorkingGroup, spec: AddTriggerSpec, rec: number): void {
    const deck = ctx.state.deck;
    let targetIdx = -1;

    // Step 1: scan deck for first projectile / static / utility; run modifiers along the way for free
    for (let i = 0; i < deck.length; i++) {
        const slot = deck[i];
        const entry = ctx.barrel.program[slot];
        const cls = entryClass(entry);
        if (cls === "modifier") {
            if (ctx.state.uses[slot] !== 0) {
                ctx.dontDraw = true;
                executeCopySlot(ctx, wg, slot, rec, 1, 1);
                ctx.dontDraw = false;
            }
        } else if (cls === "projectile" || cls === "static" || cls === "utility") {
            targetIdx = i;
            break;
        }
    }

    // Step 2: no valid target -> stop without discarding
    if (targetIdx === -1) return;
    const targetSlot = deck[targetIdx];
    const targetEntry = ctx.barrel.program[targetSlot];
    if (ctx.state.uses[targetSlot] === 0 || !checkAvailable(ctx, targetEntry, targetSlot)) return;

    const hasProj = entryHasProjectile(targetEntry);
    const fallbackTarget = !hasProj && isAddTriggerFallbackTarget(targetEntry);
    if (!hasProj && !fallbackTarget) return;

    // Step 3: look after target for another projectile / static / utility as payload proof
    let hasPayload = false;
    if (hasProj) {
        for (let j = targetIdx + 1; j < deck.length; j++) {
            const cls = entryClass(ctx.barrel.program[deck[j]]);
            if (cls === "projectile" || cls === "static" || cls === "utility") {
                hasPayload = true;
                break;
            }
        }
    }

    // Discard deck[0..targetIdx] in order
    const discarded = deck.splice(0, targetIdx + 1);
    ctx.state.discard.push(...discarded);

    if (hasPayload) {
        // Step 4: deduct target use and emit projectile with trigger (skip target's own delay/spread/etc.)
        const u = ctx.state.uses[targetSlot];
        if (u !== null && u > 0) ctx.state.uses[targetSlot] = u - 1;
        emitShot(ctx, wg, targetEntry, targetSlot, 1, {
            kind: spec.kind,
            ticks: spec.ticks,
            draws: 1,
        });
    } else {
        // Step 5: execute target without drawing and without adding a trigger, then restore drawing
        ctx.dontDraw = true;
        executeCopySlot(ctx, wg, targetSlot, rec, 1, 1);
        ctx.dontDraw = false;
    }
}

function executeCondition(ctx: CastContext, wg: WorkingGroup, id: string): void {
    let skip = false;
    if (id === "condition-low-health") skip = ctx.env.health() > 0.25;
    else if (id === "condition-enemies") skip = ctx.env.enemiesNear() < 15;
    else if (id === "condition-projectiles") skip = ctx.env.shotsNear() < 20;
    else if (id === "condition-every-other") {
        skip = ctx.env.every.skip;
        ctx.env.every.skip = !skip;
    }

    const deck = ctx.state.deck;
    let lastOtherwise = -1;
    let stopKind: "endpoint" | "condition" | "end" = "end";
    let stopIdx = deck.length;

    for (let i = 0; i < deck.length; i++) {
        const entry = ctx.barrel.program[deck[i]];
        if (!("circuit" in entry)) continue;
        const cid = entry.circuit;
        if (cid === "condition-otherwise") {
            lastOtherwise = i;
        } else if (cid === "condition-endpoint") {
            stopKind = "endpoint";
            stopIdx = i;
            break;
        } else if (CONDITION_STARTS.has(cid)) {
            stopKind = "condition";
            stopIdx = i;
            break;
        }
    }

    if (lastOtherwise === -1) {
        if (skip) {
            if (stopKind === "endpoint") {
                ctx.state.discard.push(...deck.splice(0, stopIdx + 1));
            } else if (deck.length > 0) {
                ctx.state.discard.push(deck.shift()!);
            }
        }
    } else {
        if (skip) {
            ctx.state.discard.push(...deck.splice(0, lastOtherwise + 1));
        } else if (stopKind === "endpoint") {
            ctx.state.discard.push(...deck.splice(lastOtherwise, stopIdx - lastOtherwise + 1));
        } else if (stopKind === "condition") {
            ctx.state.discard.push(...deck.splice(lastOtherwise));
        } else {
            ctx.state.discard.push(...deck.splice(lastOtherwise, 1));
        }
    }

    drawActions(ctx, wg, 1, true);
}

function executeVolley(ctx: CastContext, wg: WorkingGroup, spec: VolleySpec): void {
    const topSlot = ctx.state.deck[0];
    if (topSlot !== undefined) {
        const topEntry = ctx.barrel.program[topSlot];
        const cls = entryClass(topEntry);
        if (
            (cls === "projectile" || cls === "static")
            && entryHasProjectile(topEntry)
            && ctx.state.uses[topSlot] !== 0
            && checkAvailable(ctx, topEntry, topSlot)
        ) {
            const cost = entryMana(topEntry);
            let spawned = 0;
            for (let i = 0; i < spec.extra; i++) {
                if (ctx.state.mana < cost) {
                    ctx.canStoreCache = false;
                    break;
                }
                recordManaCost(ctx, cost);
                spawned++;
            }
            if (spawned > 0) emitShot(ctx, wg, topEntry, topSlot, spawned);
        }
    }
    wg.group.pattern = spec.pattern;
    drawActions(ctx, wg, 1, true);
}

function executeWandRefresh(ctx: CastContext): void {
    // Discard hand and deck without deducting uses
    ctx.state.discard.push(...ctx.hand, ...ctx.state.deck);
    ctx.hand.length = 0;
    ctx.state.deck.length = 0;

    if (!ctx.refreshed) {
        ctx.refreshed = true;
        ctx.noWrap = true;
        ctx.deckEmptied = false;
        const next = ctx.state.discard.slice();
        ctx.state.discard.length = 0;
        if (ctx.barrel.stats.shuffle) {
            shuffleInPlace(next, ctx.env.random);
        } else {
            next.sort((a, b) => a - b);
        }
        ctx.state.deck.push(...next);
    } else {
        ctx.forceRecharge = true;
    }
}

function executeRandomCircuit(
    ctx: CastContext,
    wg: WorkingGroup,
    id: "random-circuit" | "random-projectile" | "random-deployed" | "random-modifier",
    rec: number,
): void {
    const pick = <T>(arr: readonly T[]): T => arr[Math.floor(clampRoll(ctx.env.random) * arr.length)];
    let chosen: ProgramEntry;

    if (id === "random-modifier") {
        chosen = { circuit: pick(MODIFIER_IDS) };
    } else if (id === "random-projectile") {
        const total = PROJECTILE_BARRELS.length + SPECIAL_NON_DEPLOY.length;
        const idx = Math.floor(clampRoll(ctx.env.random) * total);
        chosen = idx < PROJECTILE_BARRELS.length
            ? { barrel: PROJECTILE_BARRELS[idx], rarity: baseRarity(ctx.barrel.program) }
            : { circuit: SPECIAL_NON_DEPLOY[idx - PROJECTILE_BARRELS.length] };
    } else if (id === "random-deployed") {
        const total = DEPLOY_BARRELS.length + SPECIAL_DEPLOY.length;
        const idx = Math.floor(clampRoll(ctx.env.random) * total);
        chosen = idx < DEPLOY_BARRELS.length
            ? { barrel: DEPLOY_BARRELS[idx], rarity: baseRarity(ctx.barrel.program) }
            : { circuit: SPECIAL_DEPLOY[idx - DEPLOY_BARRELS.length] };
    } else {
        const total = INSCRIBABLE_BARRELS.length + CIRCUITS.length;
        const idx = Math.floor(clampRoll(ctx.env.random) * total);
        chosen = idx < INSCRIBABLE_BARRELS.length
            ? { barrel: INSCRIBABLE_BARRELS[idx], rarity: baseRarity(ctx.barrel.program) }
            : { circuit: CIRCUITS[idx - INSCRIBABLE_BARRELS.length].id };
    }

    executeCopyEntry(ctx, wg, chosen, rec);
}

/* --------------------------------------------------------------------------
 * Public API (signatures fixed by shared/src/program/evaluate.ts)
 * -------------------------------------------------------------------------- */

/** A full deck, in order or shuffled, with all uses and all Mana. */
export function createProgram(barrel: EtchedBarrel, random: () => number): ProgramState {
    const uses = barrel.program.map(entryInitialUses);
    return {
        deck: buildOrderedDeck(barrel.program.length, barrel.stats.shuffle, random),
        discard: [],
        uses,
        mana: barrel.stats.manaMax,
        delay: 0,
        recharge: 0,
        roundRecharge: barrel.stats.recharge,
    };
}

/** One program frame of a barrel: Mana comes back and the waits run down. Puts the deck in order when a recharge ends. */
export function tickProgram(barrel: EtchedBarrel, state: ProgramState, random: () => number): void {
    state.mana = Math.min(barrel.stats.manaMax, state.mana + barrel.stats.manaRegen);
    if (state.delay > 0) state.delay = Math.max(0, state.delay - 1);
    if (state.recharge > 0) {
        state.recharge = Math.max(0, state.recharge - 1);
        if (state.recharge === 0) {
            state.deck = buildOrderedDeck(barrel.program.length, barrel.stats.shuffle, random);
            state.discard = [];
            state.roundRecharge = barrel.stats.recharge;
        }
    }
}

/** Whether neither the cast delay nor the recharge holds the barrel back. */
export const canCast = (state: ProgramState): boolean => state.delay <= 0 && state.recharge <= 0;

/** Casts once and changes `state`. Null if nothing could be drawn at all. */
export function castProgram(barrel: EtchedBarrel, state: ProgramState, env: CastEnvironment): CastResult | null {
    if (barrel.program.length === 0 || state.deck.length === 0) return null;

    // Step 1: cap Mana to manaMax at start of cast (may rise above manaMax mid-cast)
    if (state.mana > barrel.stats.manaMax) state.mana = barrel.stats.manaMax;

    // Fast path: reuse cached result when program is deterministic and conditions match
    const cache = getBarrelCache(barrel);
    let cacheKey: string | null = null;
    if (cache.cacheable) {
        cacheKey = makeCacheKey(state, cache.hasLimitedUses, cache.hasSetRecharge);
        const hit = cache.entries.get(cacheKey);
        if (hit && state.mana >= hit.minManaRequired) {
            let availableOk = true;
            for (const slot of hit.checkedAvailable) {
                if (!env.available(barrel.program[slot], slot)) {
                    availableOk = false;
                    break;
                }
            }
            if (availableOk) {
                state.deck = hit.nextDeck.slice();
                state.discard = hit.nextDiscard.slice();
                state.uses = hit.nextUses.slice();
                state.mana += hit.manaDelta;
                state.delay = hit.delay;
                state.roundRecharge += hit.rechargeDelta;
                if (hit.result.recharging) {
                    state.recharge = Math.max(1, state.roundRecharge);
                }
                return hit.result;
            }
        }
    }

    const startRoundRecharge = state.roundRecharge;

    // Step 2: create root ShotGroup and context
    const root = createWorkingGroup(barrel, true);
    const ctx: CastContext = {
        barrel,
        state,
        env,
        hand: [],
        ran: [],
        skipped: [],
        acts: [],
        costs: { maxHealth: 0, health: [], merit: 0, exposed: 0 },
        recoil: 0,
        dontDraw: false,
        noWrap: false,
        refreshed: false,
        deckEmptied: false,
        forceRecharge: false,
        drewProjectile: false,
        randomDamageRoll: null,
        zetaResolved: false,
        zetaPick: null,
        essenceCache: null,
        meritLeft: null,
        healthShare: null,
        canStoreCache: cache.cacheable,
        manaDelta: 0,
        minManaRequired: 0,
        checkedAvailable: new Set(),
    };

    // Step 3: execute free always-cast circuit without drawing
    if (barrel.stats.always) {
        ctx.dontDraw = true;
        executeEntry(ctx, root, { circuit: barrel.stats.always }, -1, 0, 1, 1);
        ctx.dontDraw = false;
    }

    // Step 4: draw `casts` times from the deck (barrel draws do not wrap)
    const casts = Math.max(1, Math.trunc(barrel.stats.casts));
    drawActions(ctx, root, casts, false);

    // Step 5: finalize root ShotGroup
    const group = finalizeGroup(root);

    // Step 6: discard hand and deduct uses per section 8 rules
    if (ctx.hand.length > 0) {
        for (const slot of ctx.hand) {
            const u = state.uses[slot];
            if (u !== null && u > 0) {
                const cls = entryClass(barrel.program[slot]);
                if (cls === "utility" || cls === "other" || ctx.drewProjectile) {
                    state.uses[slot] = u - 1;
                }
            }
            state.discard.push(slot);
        }
        ctx.hand.length = 0;
    }

    // Step 7: compute waits (cast delay only applies when a shot or tank act fired; min 1 frame)
    const fired = group.shots.length > 0 || ctx.acts.length > 0;
    const delay = fired ? Math.max(1, group.delay) : 1;
    const recharging = ctx.forceRecharge || ctx.deckEmptied || state.deck.length === 0;
    state.delay = delay;
    if (recharging) {
        state.recharge = Math.max(1, state.roundRecharge);
    }

    const result: CastResult = {
        group,
        recoil: ctx.recoil,
        costs: ctx.costs,
        acts: ctx.acts,
        ...(ctx.actSlots && { actSlots: ctx.actSlots }),
        ran: ctx.ran,
        skipped: ctx.skipped,
        recharging,
    };

    if (ctx.canStoreCache && cacheKey !== null) {
        if (cache.entries.size >= MAX_CACHE_ENTRIES) cache.entries.clear();
        cache.entries.set(cacheKey, {
            minManaRequired: ctx.minManaRequired,
            manaDelta: ctx.manaDelta,
            rechargeDelta: state.roundRecharge - startRoundRecharge,
            nextDeck: state.deck.slice(),
            nextDiscard: state.discard.slice(),
            nextUses: state.uses.slice(),
            delay,
            checkedAvailable: Array.from(ctx.checkedAvailable),
            result,
        });
    }

    return result;
}

/** Puts the whole deck back in order, as after three seconds without a cast or a change of zone. Mana and uses stay. */
export function resetDeck(barrel: EtchedBarrel, state: ProgramState, random: () => number): void {
    state.deck = buildOrderedDeck(barrel.program.length, barrel.stats.shuffle, random);
    state.discard = [];
    state.roundRecharge = barrel.stats.recharge;
}

export function restoreUses(barrel: EtchedBarrel, state: ProgramState): void {
    state.uses = barrel.program.map(entryInitialUses);
}
