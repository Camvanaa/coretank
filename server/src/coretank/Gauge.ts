import {
    ELEMENT_IDS,
    type Affinity,
    type Element,
    type Reaction,
} from "../../../shared/src/catalog/affinities";

/** Server simulation tick rate used by Gauge timers and decay rates (25 TPS = 40 ms/tick). */
export const GAUGE_TPS = 25;

/** Initial aura gauge retention when establishing/refreshing a base aura (80%). Triggers use 100%. */
export const AURA_TAX = 0.8;

/** Frozen accelerated decay parameters: v(t) = 0.4 + 0.1*t U/s; recovery -0.2 U/s^2. */
export const FREEZE_BASE_DECAY = 0.4 / GAUGE_TPS;
export const FREEZE_ACCEL = 0.1 / (GAUGE_TPS * GAUGE_TPS);
export const FREEZE_RECOVER = 0.2 / (GAUGE_TPS * GAUGE_TPS);

/** Burning state parameters: 2U burn aura, 0.4 U/s grass drain, 0.25s tick cadence, 2s 1U fire reapply. */
export const BURN_AURA_UNITS = 2.0;
export const BURN_GRASS_DRAIN = 0.4 / GAUGE_TPS;
export const BURN_FIRE_INTERVAL_TICKS = 2 * GAUGE_TPS; // 50 ticks (2.0s)
export const BURN_FIRE_REAPPLY_UNITS = 1.0;

/** Electro-Charged parameters: 1.0s cadence, 0.4U deducted from both water and lightning per tick. */
export const CHARGED_INTERVAL_TICKS = GAUGE_TPS; // 25 ticks (1.0s)
export const CHARGED_CONSUME = 0.4;
export const CHARGED_TAIL_MIN_TICKS = 10; // 0.4s minimum dwell for tail tick

/** Superconduct physical amplification: +40% physical damage for 12s (300 ticks). */
export const SUPERCONDUCT_PHYS_MULTIPLIER = 1.4;
export const SUPERCONDUCT_DURATION_TICKS = 12 * GAUGE_TPS; // 300 ticks

/** Crystallize parameters: 1.0s global cooldown per target, 15s elemental shield duration. */
export const CRYSTAL_COOLDOWN_TICKS = GAUGE_TPS; // 25 ticks
export const CRYSTAL_SHIELD_TICKS = 15 * GAUGE_TPS; // 375 ticks

/** Bloom core lifecycle constants for combat (core entities & hyperbloom/burgeon live in combat). */
export const CORE_LIFETIME_TICKS = 6 * GAUGE_TPS; // 150 ticks (6.0s)
export const CORE_MAX_ACTIVE = 5;

/** Transformative damage window: max 2 hits per 0.5s (13 ticks) per key + reaction (+ element). */
export const TRANSFORMATIVE_WINDOW_TICKS = Math.ceil(0.5 * GAUGE_TPS); // 13 ticks
export const TRANSFORMATIVE_WINDOW_MAX = 2;

/**
 * Standard extra-damage reaction coefficients (5.2+ values from RESEARCH-elements.md).
 * Amplifying (vaporize/melt) and non-damaging state reactions (freeze/crystal/quicken) carry 0 here;
 * bloom emits factor 0 on spawn and combat uses REACTION_FACTORS.bloom / hyperbloom / burgeon on detonation.
 */
export const REACTION_FACTORS: Readonly<Record<Reaction, number>> = Object.freeze({
    vaporize: 0,
    melt: 0,
    overload: 2.75,
    superconduct: 1.5,
    charged: 2.0,
    freeze: 0,
    shatter: 3.0,
    swirl: 0.6,
    crystal: 0,
    burn: 0.25,
    quicken: 0,
    aggravate: 1.15,
    spread: 1.25,
    bloom: 2.0,
    hyperbloom: 3.0,
    burgeon: 3.0,
});

/** Amplifying reaction direct-hit multipliers (forward = 2:1 consumption, reverse = 0.5:1 consumption). */
export const AMPLIFYING_MULTIPLIERS: Readonly<{
    readonly vaporize: Readonly<{ readonly forward: number; readonly reverse: number }>;
    readonly melt: Readonly<{ readonly forward: number; readonly reverse: number }>;
}> = Object.freeze({
    vaporize: Object.freeze({ forward: 2.0, reverse: 1.5 }),
    melt: Object.freeze({ forward: 2.0, reverse: 1.5 }),
});

const EPS = 1e-6;
/** Exact 4-ticks-per-second pattern on a 25 TPS clock: 6 + 6 + 6 + 7 = 25 ticks (1.000s). */
const BURN_INTERVALS: readonly number[] = [6, 6, 6, 7];

export type GaugeEvent<T> = {
    reaction: Reaction;
    source: T;
    factor: number;
    element?: Element;
    duration?: number;
    periodic?: boolean;
};

export type GaugeResult<T> = {
    multiplier: number;
    events: GaugeEvent<T>[];
};

type BaseElement = "fire" | "water" | "ice" | "lightning" | "grass";

interface AuraSlot<T> {
    units: number;
    decay: number;
    source: T;
}

interface FrozenState<T> {
    units: number;
    source: T;
}

interface QuickenState<T> {
    units: number;
    decay: number;
    source: T;
}

interface BurningState<T> {
    units: number;
    source: T;
    nextTick: number;
    phase: number;
    nextFireTick: number;
}

interface ChargedState<T> {
    source: T;
    nextTick: number;
    lastEmitTick: number;
}

interface IcdEntry {
    resetTick: number;
    hits: number;
}

/** Base aura lifetime in server ticks for raw attack units u: t(u) = (2.5u + 7) * 25. */
export function gaugeDurationTicks(units: number): number {
    if (!Number.isFinite(units) || units <= 0) return 0;
    return (2.5 * units + 7) * GAUGE_TPS;
}

/** Linear decay rate per tick for a base aura established by raw attack units u. */
export function gaugeDecayPerTick(units: number): number {
    const dur = gaugeDurationTicks(units);
    return dur > 0 ? (AURA_TAX * units) / dur : 0;
}

/**
 * Secondary raw gauge units spread to nearby enemies by Swirl (KQM TCL formula).
 * Combat may pass this value as `profile.units` when propagating Swirl to neighboring targets.
 */
export function swirlSecondaryUnits(auraUnits: number, windUnits: number): number {
    if (!Number.isFinite(auraUnits) || !Number.isFinite(windUnits) || auraUnits <= 0 || windUnits <= 0) {
        return 0;
    }
    const ref = 0.5 * windUnits < auraUnits ? windUnits : auraUnits;
    return 1.25 * ref + 0.95;
}

/**
 * Pure per-target elemental aura and reaction engine with zero game-entity dependencies.
 * Generic parameter T carries combat's opaque damage-source reference.
 */
export class Gauge<T> {
    private fire: AuraSlot<T> | null = null;
    private water: AuraSlot<T> | null = null;
    private ice: AuraSlot<T> | null = null;
    private lightning: AuraSlot<T> | null = null;
    private grass: AuraSlot<T> | null = null;

    private frozen: FrozenState<T> | null = null;
    private freezeDecay: number = FREEZE_BASE_DECAY;
    private quicken: QuickenState<T> | null = null;
    private burning: BurningState<T> | null = null;
    private charged: ChargedState<T> | null = null;
    private readonly pendingPeriodic: GaugeEvent<T>[] = [];

    private superconductUntil = -Infinity;
    private crystalCdUntil = -Infinity;
    private lastTick: number | null = null;

    private readonly icd = new Map<string, IcdEntry>();
    private readonly dmgWindows = new Map<string, number[]>();

    /**
     * Process an incoming hit on this target at server `tick`.
     * `key` is supplied by combat and already encodes attacker identity + ICD group.
     */
    public hit(tick: number, source: T, key: string, profile: Affinity): GaugeResult<T> {
        const events: GaugeEvent<T>[] = [];
        if (!Number.isFinite(tick)) return { multiplier: 1, events };

        this.advanceBeforeAction(tick);

        let multiplier = 1;

        // 1. Physical Superconduct bonus applies to physical hits (element === null) regardless of ICD.
        if (profile.element === null && tick < this.superconductUntil) {
            multiplier *= SUPERCONDUCT_PHYS_MULTIPLIER;
        }

        // 2. Blunt hits shatter Frozen BEFORE any elemental reaction on the same hit, regardless of elemental ICD.
        if (profile.blunt && this.frozen !== null) {
            this.frozen = null;
            events.push({
                reaction: "shatter",
                source,
                factor: REACTION_FACTORS.shatter,
            });
        }

        // 3. Non-elemental or zero-unit hits end here.
        if (profile.element === null || !Number.isFinite(profile.units) || profile.units <= 0) {
            return { multiplier, events };
        }

        // 4. Dual-track application ICD (timer overrides counter; counter does not reset timer).
        const icdKey = key || profile.group;
        if (!this.passIcd(tick, icdKey, profile.ticks, profile.hits)) {
            return { multiplier, events };
        }

        // 5. Elemental reaction resolution following Simultaneous Reaction Priority (SRP).
        const mult = this.applyElement(tick, source, icdKey, profile.element, profile.units, events);
        multiplier *= mult;

        // Clean up coexistence flags if reactions stripped required base auras.
        this.syncCoexistence();

        return { multiplier, events };
    }

    /**
     * Advance gauges, decay, freeze acceleration/recovery, and periodic reactions (Burn, Charged) up to `tick`.
     */
    public step(tick: number): GaugeResult<T> {
        const events: GaugeEvent<T>[] = [];
        if (!Number.isFinite(tick)) return { multiplier: 1, events };

        if (this.lastTick === null) {
            this.lastTick = tick;
            this.pruneTimers(tick);
            return { multiplier: 1, events };
        }

        if (tick < this.lastTick) {
            return { multiplier: 1, events };
        }

        if (this.pendingPeriodic.length > 0) {
            for (let i = 0; i < this.pendingPeriodic.length; i++) {
                events.push(this.pendingPeriodic[i]);
            }
            this.pendingPeriodic.length = 0;
        }

        if (tick === this.lastTick) {
            // If hit(tick) or auras(tick) already advanced decay to `tick`, still emit periodic ticks due at `tick`.
            this.emitPeriodicAt(tick, events);
            this.pruneTimers(tick);
            return { multiplier: 1, events };
        }

        let t = this.lastTick;
        while (t < tick) {
            if (!this.hasContinuousState()) {
                t = tick;
                break;
            }
            t += 1;
            this.decayOneTick(t, events);
            this.emitPeriodicAt(t, events);
        }

        this.lastTick = tick;
        this.pruneTimers(tick);
        return { multiplier: 1, events };
    }

    /**
     * Currently active visible elemental auras at `tick`, in canonical ELEMENT_IDS order.
     * While Frozen is active, underlying hidden water/ice is concealed until Freeze ends.
     */
    public auras(tick: number): Element[] {
        if (Number.isFinite(tick)) {
            this.advanceBeforeAction(tick);
        }
        const out: Element[] = [];
        const hasFire = this.fire !== null || this.burning !== null;
        const hasWater = this.frozen === null && this.water !== null;
        const hasIce = this.frozen !== null || this.ice !== null;
        const hasLightning = this.lightning !== null;
        const hasGrass = this.grass !== null || this.quicken !== null;

        for (let i = 0; i < ELEMENT_IDS.length; i++) {
            const el = ELEMENT_IDS[i];
            if (
                (el === "fire" && hasFire) ||
                (el === "water" && hasWater) ||
                (el === "ice" && hasIce) ||
                (el === "lightning" && hasLightning) ||
                (el === "grass" && hasGrass)
            ) {
                out.push(el);
            }
        }
        return out;
    }

    /** True when no auras, derived states, decay recovery, or cooldown trackers remain active. */
    public get empty(): boolean {
        const ref = this.lastTick ?? -Infinity;
        return (
            this.fire === null &&
            this.water === null &&
            this.ice === null &&
            this.lightning === null &&
            this.grass === null &&
            this.frozen === null &&
            this.quicken === null &&
            this.burning === null &&
            this.charged === null &&
            this.pendingPeriodic.length === 0 &&
            this.superconductUntil <= ref &&
            this.crystalCdUntil <= ref &&
            this.freezeDecay <= FREEZE_BASE_DECAY + EPS &&
            this.icd.size === 0 &&
            this.dmgWindows.size === 0
        );
    }

    /** Whether the target is currently in the Frozen state (optionally advancing decay to `tick`). */
    public isFrozen(tick?: number): boolean {
        if (tick !== undefined && Number.isFinite(tick)) this.advanceBeforeAction(tick);
        return this.frozen !== null;
    }

    /** Whether Superconduct physical amplification is currently active. */
    public isSuperconducted(tick?: number): boolean {
        if (tick !== undefined && Number.isFinite(tick)) this.advanceBeforeAction(tick);
        const ref = tick ?? this.lastTick ?? -Infinity;
        return ref < this.superconductUntil;
    }

    /** Whether the target is currently Quickened. */
    public isQuickened(tick?: number): boolean {
        if (tick !== undefined && Number.isFinite(tick)) this.advanceBeforeAction(tick);
        return this.quicken !== null;
    }

    /** Whether the target is currently Burning. */
    public isBurning(tick?: number): boolean {
        if (tick !== undefined && Number.isFinite(tick)) this.advanceBeforeAction(tick);
        return this.burning !== null;
    }

    /** Inspect remaining gauge units of a base aura (or derived frozen/quicken/burning aura). */
    public auraUnits(element: Element, tick?: number): number {
        if (tick !== undefined && Number.isFinite(tick)) this.advanceBeforeAction(tick);
        switch (element) {
            case "fire":
                return Math.max(this.fire?.units ?? 0, this.burning?.units ?? 0);
            case "water":
                return this.water?.units ?? 0;
            case "ice":
                return Math.max(this.ice?.units ?? 0, this.frozen?.units ?? 0);
            case "lightning":
                return this.lightning?.units ?? 0;
            case "grass":
                return Math.max(this.grass?.units ?? 0, this.quicken?.units ?? 0);
            default:
                return 0;
        }
    }

    /**
     * Clear the Frozen state immediately (e.g., when combat applies Boss/Super freeze immunity
     * or control-immunity windows). Underlying hidden auras are preserved.
     */
    public clearFrozen(): void {
        this.frozen = null;
    }

    /** Reset all auras, states, and cooldown trackers (e.g., on death, respawn, or phase reset). */
    public clear(): void {
        this.fire = null;
        this.water = null;
        this.ice = null;
        this.lightning = null;
        this.grass = null;
        this.frozen = null;
        this.freezeDecay = FREEZE_BASE_DECAY;
        this.quicken = null;
        this.burning = null;
        this.charged = null;
        this.pendingPeriodic.length = 0;
        this.superconductUntil = -Infinity;
        this.crystalCdUntil = -Infinity;
        this.lastTick = null;
        this.icd.clear();
        this.dmgWindows.clear();
    }

    // -------------------------------------------------------------------------
    // Internal: ICD & transformative damage windows
    // -------------------------------------------------------------------------

    private passIcd(tick: number, key: string, ticks: number, hits: number): boolean {
        const hasTimer = Number.isFinite(ticks) && ticks > 0;
        const hitStep = Number.isFinite(hits) && hits > 1 ? Math.floor(hits) : 1;
        if (!hasTimer && hitStep <= 1) return true;

        const entry = this.icd.get(key);
        if (!entry || (hasTimer && tick >= entry.resetTick)) {
            this.icd.set(key, {
                resetTick: hasTimer ? tick + ticks : Infinity,
                hits: 1,
            });
            return true;
        }

        entry.hits += 1;
        if (hitStep > 1 && (entry.hits - 1) % hitStep === 0) {
            // Hit-counter proc does NOT reset the ICD timer.
            return true;
        }
        return false;
    }

    private allowTransformativeDamage(tick: number, key: string, reaction: Reaction, element?: Element): boolean {
        const wKey = element ? `${key}:${reaction}:${element}` : `${key}:${reaction}`;
        const cutoff = tick - TRANSFORMATIVE_WINDOW_TICKS;
        let list = this.dmgWindows.get(wKey);
        if (list) {
            let keep = 0;
            for (let i = 0; i < list.length; i++) {
                if (list[i] > cutoff) list[keep++] = list[i];
            }
            list.length = keep;
        } else {
            list = [];
            this.dmgWindows.set(wKey, list);
        }
        if (list.length >= TRANSFORMATIVE_WINDOW_MAX) {
            return false;
        }
        list.push(tick);
        return true;
    }

    private pruneTimers(tick: number): void {
        if (this.superconductUntil <= tick) this.superconductUntil = -Infinity;
        if (this.crystalCdUntil <= tick) this.crystalCdUntil = -Infinity;

        for (const [k, entry] of this.icd) {
            if (tick >= entry.resetTick) this.icd.delete(k);
        }
        const cutoff = tick - TRANSFORMATIVE_WINDOW_TICKS;
        for (const [k, list] of this.dmgWindows) {
            let keep = 0;
            for (let i = 0; i < list.length; i++) {
                if (list[i] > cutoff) list[keep++] = list[i];
            }
            if (keep === 0) {
                this.dmgWindows.delete(k);
            } else {
                list.length = keep;
            }
        }
    }

    // -------------------------------------------------------------------------
    // Internal: continuous decay & periodic reaction stepping
    // -------------------------------------------------------------------------

    private hasContinuousState(): boolean {
        return (
            this.fire !== null ||
            this.water !== null ||
            this.ice !== null ||
            this.lightning !== null ||
            this.grass !== null ||
            this.frozen !== null ||
            this.quicken !== null ||
            this.burning !== null ||
            this.charged !== null ||
            this.freezeDecay > FREEZE_BASE_DECAY + EPS
        );
    }

    /**
     * Advance continuous decay up to `tick` before a hit or inspection.
     * Any periodic reaction ticks on strictly earlier skipped ticks (`t < tick`) and any
     * Electro-Charged tail tick triggered by decay are queued into `pendingPeriodic` for
     * the next `step(tick)` call, while periodic ticks due at `t === tick` wait for `step(tick)`.
     */
    private advanceBeforeAction(tick: number): void {
        if (this.lastTick === null) {
            this.lastTick = tick;
            return;
        }
        if (tick <= this.lastTick) return;

        let t = this.lastTick;
        while (t < tick) {
            if (!this.hasContinuousState()) break;
            t += 1;
            this.decayOneTick(t, this.pendingPeriodic);
            if (t < tick) {
                this.emitPeriodicAt(t, this.pendingPeriodic);
            }
        }
        this.lastTick = tick;
        this.pruneTimers(tick);
    }

    private decayOneTick(tick: number, events: GaugeEvent<T>[]): void {
        const hadCharged = this.charged !== null && this.water !== null && this.lightning !== null;

        // 1. Base auras linear decay
        if (this.fire !== null) {
            this.fire.units -= this.fire.decay;
            if (this.fire.units <= EPS) this.fire = null;
        }
        if (this.water !== null) {
            this.water.units -= this.water.decay;
            if (this.water.units <= EPS) this.water = null;
        }
        if (this.ice !== null) {
            this.ice.units -= this.ice.decay;
            if (this.ice.units <= EPS) this.ice = null;
        }
        if (this.lightning !== null) {
            this.lightning.units -= this.lightning.decay;
            if (this.lightning.units <= EPS) this.lightning = null;
        }

        // 2. Grass & Quicken decay (accelerated to 0.4 U/s while Burning is active)
        if (this.burning !== null) {
            if (this.grass !== null) {
                this.grass.units -= Math.max(this.grass.decay, BURN_GRASS_DRAIN);
                if (this.grass.units <= EPS) this.grass = null;
            }
            if (this.quicken !== null) {
                this.quicken.units -= Math.max(this.quicken.decay, BURN_GRASS_DRAIN);
                if (this.quicken.units <= EPS) this.quicken = null;
            }
            if (this.grass === null && this.quicken === null) {
                this.burning = null;
            }
        } else {
            if (this.grass !== null) {
                this.grass.units -= this.grass.decay;
                if (this.grass.units <= EPS) this.grass = null;
            }
            if (this.quicken !== null) {
                this.quicken.units -= this.quicken.decay;
                if (this.quicken.units <= EPS) this.quicken = null;
            }
        }

        // 3. Frozen accelerated decay (0.4 + 0.1*t U/s) or recovery (-0.2 U/s^2)
        if (this.frozen !== null) {
            this.frozen.units -= this.freezeDecay;
            this.freezeDecay += FREEZE_ACCEL;
            if (this.frozen.units <= EPS) this.frozen = null;
        } else if (this.freezeDecay > FREEZE_BASE_DECAY + EPS) {
            this.freezeDecay = Math.max(FREEZE_BASE_DECAY, this.freezeDecay - FREEZE_RECOVER);
        }

        // 4. Electro-Charged expiry & >= 0.4s tail tick
        if (hadCharged && (this.water === null || this.lightning === null)) {
            const state = this.charged!;
            if (tick - state.lastEmitTick >= CHARGED_TAIL_MIN_TICKS) {
                events.push({
                    reaction: "charged",
                    source: state.source,
                    factor: REACTION_FACTORS.charged,
                    periodic: true,
                });
                if (this.water !== null) {
                    this.water.units -= CHARGED_CONSUME;
                    if (this.water.units <= EPS) this.water = null;
                }
                if (this.lightning !== null) {
                    this.lightning.units -= CHARGED_CONSUME;
                    if (this.lightning.units <= EPS) this.lightning = null;
                }
            }
            this.charged = null;
        }
    }

    private emitPeriodicAt(tick: number, events: GaugeEvent<T>[]): void {
        // Burning periodic damage (0.25s avg via [6, 6, 6, 7]) + 2s 1U fire reapplication
        if (this.burning !== null) {
            if (this.grass === null && this.quicken === null) {
                this.burning = null;
            } else if (tick >= this.burning.nextTick) {
                events.push({
                    reaction: "burn",
                    source: this.burning.source,
                    factor: REACTION_FACTORS.burn,
                    periodic: true,
                });
                const step = BURN_INTERVALS[this.burning.phase & 3];
                this.burning.phase = (this.burning.phase + 1) & 3;
                this.burning.nextTick = tick + step;

                if (tick >= this.burning.nextFireTick) {
                    this.attachBase("fire", BURN_FIRE_REAPPLY_UNITS, this.burning.source);
                    this.burning.nextFireTick = tick + BURN_FIRE_INTERVAL_TICKS;
                }
            }
        }

        // Electro-Charged periodic damage (1.0s = 25 ticks, consumes 0.4U from both water & lightning)
        if (this.charged !== null) {
            if (this.water === null || this.lightning === null) {
                this.charged = null;
            } else if (tick >= this.charged.nextTick) {
                events.push({
                    reaction: "charged",
                    source: this.charged.source,
                    factor: REACTION_FACTORS.charged,
                    periodic: true,
                });
                this.charged.lastEmitTick = tick;
                this.water.units -= CHARGED_CONSUME;
                this.lightning.units -= CHARGED_CONSUME;
                if (this.water.units <= EPS) this.water = null;
                if (this.lightning.units <= EPS) this.lightning = null;

                if (this.water === null || this.lightning === null) {
                    this.charged = null;
                } else {
                    this.charged.nextTick = tick + CHARGED_INTERVAL_TICKS;
                }
            }
        }
    }

    // -------------------------------------------------------------------------
    // Internal: base aura helpers & composite state transitions
    // -------------------------------------------------------------------------

    private getBase(el: BaseElement): AuraSlot<T> | null {
        switch (el) {
            case "fire": return this.fire;
            case "water": return this.water;
            case "ice": return this.ice;
            case "lightning": return this.lightning;
            case "grass": return this.grass;
        }
    }

    private setBase(el: BaseElement, slot: AuraSlot<T> | null): void {
        switch (el) {
            case "fire": this.fire = slot; break;
            case "water": this.water = slot; break;
            case "ice": this.ice = slot; break;
            case "lightning": this.lightning = slot; break;
            case "grass": this.grass = slot; break;
        }
    }

    /**
     * Attach or refresh a base aura with 0.8x initial aura tax.
     * Water/Ice/Lightning/Grass inherit decay rate; Fire (3.0+ rule) replaces decay rate on higher gauge.
     */
    private attachBase(el: BaseElement, rawUnits: number, source: T): void {
        if (rawUnits <= EPS) return;
        const nextUnits = AURA_TAX * rawUnits;
        const nextDecay = gaugeDecayPerTick(rawUnits);
        const cur = this.getBase(el);
        if (cur === null) {
            this.setBase(el, { units: nextUnits, decay: nextDecay, source });
            return;
        }
        if (nextUnits > cur.units) {
            cur.units = nextUnits;
            cur.source = source;
            if (el === "fire") {
                // 3.0+ rule: Fire does not inherit the previous decay rate when overwritten by a stronger Fire aura.
                cur.decay = nextDecay;
            }
        } else if (nextUnits >= cur.units - EPS) {
            cur.source = source;
        }
    }

    /** Consume up to `ratio * triggerUnits` from a base aura; returns trigger units spent. */
    private consumeBase(el: BaseElement, triggerUnits: number, ratio: number): number {
        const cur = this.getBase(el);
        if (cur === null || triggerUnits <= EPS) return 0;
        const auraCost = ratio * triggerUnits;
        if (cur.units > auraCost + EPS) {
            cur.units -= auraCost;
            return triggerUnits;
        }
        const spent = cur.units / ratio;
        this.setBase(el, null);
        return spent;
    }

    /**
     * Consume Fire and/or Burning aura simultaneously at `ratio`.
     * Extinguish Burning if its 2U gauge reaches 0. Returns trigger units spent.
     */
    private consumeFireAndBurn(triggerUnits: number, ratio: number): number {
        if (triggerUnits <= EPS) return 0;
        const burnU = this.burning?.units ?? 0;
        const fireU = this.fire?.units ?? 0;
        const effective = Math.max(burnU, fireU);
        if (effective <= EPS) return 0;

        const maxAuraCost = ratio * triggerUnits;
        const spent = effective > maxAuraCost + EPS ? triggerUnits : effective / ratio;
        const auraDrop = ratio * spent;

        if (this.burning !== null) {
            this.burning.units -= auraDrop;
            if (this.burning.units <= EPS) this.burning = null;
        }
        if (this.fire !== null) {
            this.fire.units -= auraDrop;
            if (this.fire.units <= EPS) this.fire = null;
        }
        return spent;
    }

    /** Consume Frozen first, then underlying Ice if trigger units remain. Returns trigger units spent. */
    private consumeFrozenAndIce(triggerUnits: number, ratio: number): number {
        let rem = triggerUnits;
        let totalSpent = 0;
        if (this.frozen !== null && rem > EPS) {
            const auraCost = ratio * rem;
            if (this.frozen.units > auraCost + EPS) {
                this.frozen.units -= auraCost;
                totalSpent += rem;
                rem = 0;
            } else {
                const spent = this.frozen.units / ratio;
                this.frozen = null;
                totalSpent += spent;
                rem = Math.max(0, rem - spent);
            }
        }
        if (this.ice !== null && rem > EPS) {
            const spent = this.consumeBase("ice", rem, ratio);
            totalSpent += spent;
        }
        return totalSpent;
    }

    private applyFreeze(minUnits: number, source: T, events: GaugeEvent<T>[]): void {
        const nextUnits = 2 * minUnits;
        if (this.frozen === null) {
            this.frozen = { units: nextUnits, source };
        } else {
            this.frozen.units = Math.max(this.frozen.units, nextUnits);
            this.frozen.source = source;
        }
        events.push({
            reaction: "freeze",
            source,
            factor: 0,
            duration: this.estimateFreezeTicks(),
        });
    }

    private estimateFreezeTicks(): number {
        if (!this.frozen || this.frozen.units <= EPS) return 0;
        const v = this.freezeDecay;
        const a = FREEZE_ACCEL;
        const b = v - 0.5 * a;
        const disc = b * b + 2 * a * this.frozen.units;
        return Math.max(1, Math.ceil((-b + Math.sqrt(disc)) / a));
    }

    private applyQuicken(qUnits: number, source: T, events: GaugeEvent<T>[]): void {
        const durTicks = (5 * qUnits + 6) * GAUGE_TPS;
        const decay = qUnits / durTicks;
        if (this.quicken === null) {
            this.quicken = { units: qUnits, decay, source };
        } else if (qUnits > this.quicken.units) {
            this.quicken.units = qUnits;
            this.quicken.decay = decay;
            this.quicken.source = source;
        } else {
            this.quicken.source = source;
        }
        const remTicks = Math.max(1, Math.ceil(this.quicken.units / this.quicken.decay));
        events.push({
            reaction: "quicken",
            source,
            factor: 0,
            duration: remTicks,
        });
    }

    private startOrRefreshBurn(tick: number, source: T, fireTriggerUnits: number, events: GaugeEvent<T>[]): void {
        if (fireTriggerUnits > EPS) {
            this.attachBase("fire", fireTriggerUnits, source);
        } else if (this.fire === null) {
            this.attachBase("fire", BURN_FIRE_REAPPLY_UNITS, source);
        }

        if (this.burning === null) {
            this.burning = {
                units: BURN_AURA_UNITS,
                source,
                nextTick: tick + BURN_INTERVALS[0],
                phase: 1,
                nextFireTick: tick + BURN_FIRE_INTERVAL_TICKS,
            };
            events.push({
                reaction: "burn",
                source,
                factor: REACTION_FACTORS.burn,
                periodic: false,
            });
        } else {
            this.burning.units = BURN_AURA_UNITS;
            this.burning.source = source;
        }
    }

    private startOrRefreshCharged(tick: number, source: T, events: GaugeEvent<T>[]): void {
        if (this.water === null || this.lightning === null) return;
        if (this.charged === null) {
            events.push({
                reaction: "charged",
                source,
                factor: REACTION_FACTORS.charged,
                periodic: false,
            });
            this.water.units -= CHARGED_CONSUME;
            this.lightning.units -= CHARGED_CONSUME;
            if (this.water.units <= EPS) this.water = null;
            if (this.lightning.units <= EPS) this.lightning = null;

            if (this.water !== null && this.lightning !== null) {
                this.charged = {
                    source,
                    nextTick: tick + CHARGED_INTERVAL_TICKS,
                    lastEmitTick: tick,
                };
            }
        } else {
            this.charged.source = source;
        }
    }

    private syncCoexistence(): void {
        if (this.charged !== null && (this.water === null || this.lightning === null)) {
            this.charged = null;
        }
        if (this.burning !== null && this.grass === null && this.quicken === null) {
            this.burning = null;
        }
    }

    // -------------------------------------------------------------------------
    // Internal: Simultaneous Reaction Priority (SRP) resolution
    // -------------------------------------------------------------------------

    private applyElement(
        tick: number,
        source: T,
        icdKey: string,
        el: Element,
        units: number,
        events: GaugeEvent<T>[]
    ): number {
        let rem = units;
        let reacted = false;
        let ampMultiplier = 1;

        switch (el) {
            case "fire": {
                // 1. Overload (consumes Lightning 1:1) — runs before Vaporize on Water+Lightning ("Overvape")
                if (rem > EPS && this.lightning !== null) {
                    const spent = this.consumeBase("lightning", rem, 1.0);
                    rem = Math.max(0, rem - spent);
                    reacted = true;
                    const factor = this.allowTransformativeDamage(tick, icdKey, "overload")
                        ? REACTION_FACTORS.overload
                        : 0;
                    events.push({ reaction: "overload", source, factor });
                }
                // 2. Forward Melt (2.0x, consumes Frozen/Ice at 2:1)
                if (rem > EPS && (this.frozen !== null || this.ice !== null)) {
                    const spent = this.consumeFrozenAndIce(rem, 2.0);
                    rem = Math.max(0, rem - spent);
                    reacted = true;
                    ampMultiplier = Math.max(ampMultiplier, AMPLIFYING_MULTIPLIERS.melt.forward);
                    events.push({ reaction: "melt", source, factor: 0 });
                }
                // 3. Reverse Vaporize (1.5x, consumes Water at 0.5:1)
                if (rem > EPS && this.water !== null) {
                    const spent = this.consumeBase("water", rem, 0.5);
                    rem = Math.max(0, rem - spent);
                    reacted = true;
                    ampMultiplier = Math.max(ampMultiplier, AMPLIFYING_MULTIPLIERS.vaporize.reverse);
                    events.push({ reaction: "vaporize", source, factor: 0 });
                }
                // 4. Burn (against Grass or Quicken)
                if (rem > EPS && (this.grass !== null || this.quicken !== null)) {
                    this.startOrRefreshBurn(tick, source, rem, events);
                    reacted = true;
                }
                // 5. No reaction -> establish/refresh Fire aura (no leftover on trigger after consumption)
                if (!reacted) {
                    this.attachBase("fire", units, source);
                }
                break;
            }

            case "water": {
                // 1. Forward Vaporize (2.0x, consumes Burning + Fire simultaneously at 2:1)
                if (rem > EPS && (this.burning !== null || this.fire !== null)) {
                    const spent = this.consumeFireAndBurn(rem, 2.0);
                    rem = Math.max(0, rem - spent);
                    reacted = true;
                    ampMultiplier = Math.max(ampMultiplier, AMPLIFYING_MULTIPLIERS.vaporize.forward);
                    events.push({ reaction: "vaporize", source, factor: 0 });
                }
                // 2. Freeze (1:1 against Ice — runs before Bloom on Ice+Grass "Fridge")
                if (rem > EPS && this.ice !== null) {
                    const minU = Math.min(this.ice.units, rem);
                    this.ice.units -= rem;
                    if (this.ice.units <= EPS) this.ice = null;
                    rem = Math.max(0, rem - minU);
                    reacted = true;
                    this.applyFreeze(minU, source, events);
                }
                // 3. Electro-Charged (coexists with Lightning; on Quicken+Lightning spends 0.4U then Blooms)
                if (rem > EPS && this.lightning !== null) {
                    if (this.grass !== null || this.quicken !== null) {
                        // Quickbloom: trigger one EC tick consuming 0.4U from Lightning & Water trigger, then Bloom.
                        events.push({
                            reaction: "charged",
                            source,
                            factor: REACTION_FACTORS.charged,
                            periodic: false,
                        });
                        const spent = Math.min(rem, CHARGED_CONSUME);
                        this.lightning.units -= CHARGED_CONSUME;
                        if (this.lightning.units <= EPS) this.lightning = null;
                        rem = Math.max(0, rem - spent);
                        reacted = true;
                    } else {
                        this.attachBase("water", rem, source);
                        this.startOrRefreshCharged(tick, source, events);
                        rem = 0;
                        reacted = true;
                    }
                }
                // 4. Bloom (Water on Grass/Quicken consumes at 0.5:1; emits core-spawn event only)
                if (rem > EPS && (this.grass !== null || this.quicken !== null)) {
                    let bloomed = false;
                    if (this.grass !== null && rem > EPS) {
                        const spent = this.consumeBase("grass", rem, 0.5);
                        rem = Math.max(0, rem - spent);
                        bloomed = true;
                    }
                    if (this.quicken !== null && rem > EPS) {
                        const auraCost = 0.5 * rem;
                        if (this.quicken.units > auraCost + EPS) {
                            this.quicken.units -= auraCost;
                            rem = 0;
                        } else {
                            rem = Math.max(0, rem - this.quicken.units / 0.5);
                            this.quicken = null;
                        }
                        bloomed = true;
                    }
                    if (bloomed) {
                        reacted = true;
                        events.push({
                            reaction: "bloom",
                            source,
                            factor: 0,
                            duration: CORE_LIFETIME_TICKS,
                        });
                    }
                }
                // 5. No reaction -> attach/refresh Water aura (including hidden Water under Frozen)
                if (!reacted) {
                    this.attachBase("water", units, source);
                }
                break;
            }

            case "ice": {
                // 1. Reverse Melt (1.5x, consumes Burning + Fire simultaneously at 0.5:1)
                if (rem > EPS && (this.burning !== null || this.fire !== null)) {
                    const spent = this.consumeFireAndBurn(rem, 0.5);
                    rem = Math.max(0, rem - spent);
                    reacted = true;
                    ampMultiplier = Math.max(ampMultiplier, AMPLIFYING_MULTIPLIERS.melt.reverse);
                    events.push({ reaction: "melt", source, factor: 0 });
                }
                // 2. Superconduct (1:1 against Lightning — runs before Freeze on Water+Lightning)
                if (rem > EPS && this.lightning !== null) {
                    const spent = this.consumeBase("lightning", rem, 1.0);
                    rem = Math.max(0, rem - spent);
                    reacted = true;
                    this.superconductUntil = Math.max(this.superconductUntil, tick + SUPERCONDUCT_DURATION_TICKS);
                    const factor = this.allowTransformativeDamage(tick, icdKey, "superconduct")
                        ? REACTION_FACTORS.superconduct
                        : 0;
                    events.push({
                        reaction: "superconduct",
                        source,
                        factor,
                        duration: SUPERCONDUCT_DURATION_TICKS,
                    });
                }
                // 3. Freeze (1:1 against Water; excess Water remains as hidden aura under Frozen)
                if (rem > EPS && this.water !== null) {
                    const minU = Math.min(this.water.units, rem);
                    this.water.units -= rem;
                    if (this.water.units <= EPS) this.water = null;
                    rem = Math.max(0, rem - minU);
                    reacted = true;
                    this.applyFreeze(minU, source, events);
                }
                // 4. No reaction -> attach/refresh Ice aura (coexists with Grass/Quicken or hidden under Frozen)
                if (!reacted) {
                    this.attachBase("ice", units, source);
                }
                break;
            }

            case "lightning": {
                // 1. Overload (1:1 against Burning + Fire)
                if (rem > EPS && (this.burning !== null || this.fire !== null)) {
                    const spent = this.consumeFireAndBurn(rem, 1.0);
                    rem = Math.max(0, rem - spent);
                    reacted = true;
                    const factor = this.allowTransformativeDamage(tick, icdKey, "overload")
                        ? REACTION_FACTORS.overload
                        : 0;
                    events.push({ reaction: "overload", source, factor });
                }
                // 2. Superconduct (1:1 against Frozen/Ice)
                if (rem > EPS && (this.frozen !== null || this.ice !== null)) {
                    const spent = this.consumeFrozenAndIce(rem, 1.0);
                    rem = Math.max(0, rem - spent);
                    reacted = true;
                    this.superconductUntil = Math.max(this.superconductUntil, tick + SUPERCONDUCT_DURATION_TICKS);
                    const factor = this.allowTransformativeDamage(tick, icdKey, "superconduct")
                        ? REACTION_FACTORS.superconduct
                        : 0;
                    events.push({
                        reaction: "superconduct",
                        source,
                        factor,
                        duration: SUPERCONDUCT_DURATION_TICKS,
                    });
                }
                // 3. Aggravate (does NOT consume Quicken or trigger gauge!)
                if (rem > EPS && this.quicken !== null) {
                    events.push({
                        reaction: "aggravate",
                        source,
                        factor: REACTION_FACTORS.aggravate,
                    });
                }
                // 4. Quicken (1:1 against Grass; excess Grass may coexist with Quicken)
                if (rem > EPS && this.grass !== null) {
                    const qUnits = Math.min(this.grass.units, rem);
                    this.grass.units -= rem;
                    if (this.grass.units <= EPS) this.grass = null;
                    rem = Math.max(0, rem - qUnits);
                    reacted = true;
                    this.applyQuicken(qUnits, source, events);
                }
                // 5. Electro-Charged (coexists with Water)
                if (rem > EPS && this.water !== null) {
                    this.attachBase("lightning", rem, source);
                    this.startOrRefreshCharged(tick, source, events);
                    rem = 0;
                    reacted = true;
                }
                // 6. No consuming reaction -> attach/refresh Lightning aura (coexists with Quicken after Aggravate)
                if (!reacted) {
                    this.attachBase("lightning", units, source);
                }
                break;
            }

            case "grass": {
                // 1. Burn (attaches Grass fuel and ignites/refreshes Burning against Fire)
                if (rem > EPS && (this.burning !== null || this.fire !== null)) {
                    this.attachBase("grass", rem, source);
                    this.startOrRefreshBurn(tick, source, 0, events);
                    rem = 0;
                    reacted = true;
                }
                // 2. Spread (does NOT consume Quicken or trigger gauge!)
                if (rem > EPS && this.quicken !== null) {
                    events.push({
                        reaction: "spread",
                        source,
                        factor: REACTION_FACTORS.spread,
                    });
                }
                // 3. Quicken (1:1 against Lightning — runs before Bloom on Water+Lightning)
                if (rem > EPS && this.lightning !== null) {
                    const qUnits = Math.min(this.lightning.units, rem);
                    this.lightning.units -= rem;
                    if (this.lightning.units <= EPS) this.lightning = null;
                    rem = Math.max(0, rem - qUnits);
                    reacted = true;
                    this.applyQuicken(qUnits, source, events);
                }
                // 4. Bloom (Grass on Water consumes Water at 2:1; emits core-spawn event only)
                if (rem > EPS && this.water !== null) {
                    const spent = this.consumeBase("water", rem, 2.0);
                    rem = Math.max(0, rem - spent);
                    reacted = true;
                    events.push({
                        reaction: "bloom",
                        source,
                        factor: 0,
                        duration: CORE_LIFETIME_TICKS,
                    });
                }
                // 5. No consuming reaction -> attach/refresh Grass aura (coexists with Ice/Quicken)
                if (!reacted) {
                    this.attachBase("grass", units, source);
                }
                break;
            }

            case "wind": {
                // Wind never attaches a base aura; swirls PHEC at 0.5:1.
                // Priority: Fire/Burning -> Lightning -> Water -> underlying Ice -> Frozen (as Ice).
                // On Frozen + hidden Water, Water swirls first then remaining Wind swirls Frozen ("Double Swirl").
                // On Water + Lightning, Lightning swirls first then remaining Wind swirls Water ("Double Swirl").
                if (rem > EPS && (this.burning !== null || this.fire !== null)) {
                    const spent = this.consumeFireAndBurn(rem, 0.5);
                    rem = Math.max(0, rem - spent);
                    const factor = this.allowTransformativeDamage(tick, icdKey, "swirl", "fire")
                        ? REACTION_FACTORS.swirl
                        : 0;
                    events.push({ reaction: "swirl", source, factor, element: "fire" });
                }
                if (rem > EPS && this.lightning !== null) {
                    const spent = this.consumeBase("lightning", rem, 0.5);
                    rem = Math.max(0, rem - spent);
                    const factor = this.allowTransformativeDamage(tick, icdKey, "swirl", "lightning")
                        ? REACTION_FACTORS.swirl
                        : 0;
                    events.push({ reaction: "swirl", source, factor, element: "lightning" });
                }
                if (rem > EPS && this.water !== null) {
                    const spent = this.consumeBase("water", rem, 0.5);
                    rem = Math.max(0, rem - spent);
                    const factor = this.allowTransformativeDamage(tick, icdKey, "swirl", "water")
                        ? REACTION_FACTORS.swirl
                        : 0;
                    events.push({ reaction: "swirl", source, factor, element: "water" });
                }
                let swirledIce = false;
                if (rem > EPS && this.ice !== null) {
                    const spent = this.consumeBase("ice", rem, 0.5);
                    rem = Math.max(0, rem - spent);
                    swirledIce = true;
                    const factor = this.allowTransformativeDamage(tick, icdKey, "swirl", "ice")
                        ? REACTION_FACTORS.swirl
                        : 0;
                    events.push({ reaction: "swirl", source, factor, element: "ice" });
                }
                if (rem > EPS && this.frozen !== null) {
                    const auraCost = 0.5 * rem;
                    if (this.frozen.units > auraCost + EPS) {
                        this.frozen.units -= auraCost;
                        rem = 0;
                    } else {
                        rem = Math.max(0, rem - this.frozen.units / 0.5);
                        this.frozen = null;
                    }
                    if (!swirledIce) {
                        const factor = this.allowTransformativeDamage(tick, icdKey, "swirl", "ice")
                            ? REACTION_FACTORS.swirl
                            : 0;
                        events.push({ reaction: "swirl", source, factor, element: "ice" });
                    }
                }
                break;
            }

            case "earth": {
                // Earth never attaches a base aura; triggers at most 1 Crystallize per 1.0s global CD per target.
                if (tick < this.crystalCdUntil) break;

                let crystalEl: Element | null = null;
                if (this.burning !== null || this.fire !== null) {
                    this.consumeFireAndBurn(rem, 0.5);
                    crystalEl = "fire";
                } else if (this.lightning !== null) {
                    this.consumeBase("lightning", rem, 0.5);
                    crystalEl = "lightning";
                } else if (this.water !== null) {
                    this.consumeBase("water", rem, 0.5);
                    crystalEl = "water";
                } else if (this.ice !== null) {
                    this.consumeBase("ice", rem, 0.5);
                    crystalEl = "ice";
                } else if (this.frozen !== null) {
                    const auraCost = 0.5 * rem;
                    if (this.frozen.units > auraCost + EPS) {
                        this.frozen.units -= auraCost;
                    } else {
                        this.frozen = null;
                    }
                    crystalEl = "ice";
                }

                if (crystalEl !== null) {
                    this.crystalCdUntil = tick + CRYSTAL_COOLDOWN_TICKS;
                    events.push({
                        reaction: "crystal",
                        source,
                        factor: 0,
                        element: crystalEl,
                        duration: CRYSTAL_SHIELD_TICKS,
                    });
                }
                break;
            }
        }

        return ampMultiplier;
    }
}
