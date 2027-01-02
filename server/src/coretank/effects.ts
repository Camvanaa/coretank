import {
    EFFECTS,
    EFFECT_BIT_BY_ID,
    EFFECT_BY_ID,
    EFFECT_DETAIL_FLAG_FROZEN,
    EFFECT_DETAIL_FLAG_PERMANENT,
    FRENZY,
    WEAPON_BY_ID,
    type EffectId,
    type Rarity,
} from "../../../shared/src";
import type { Element } from "../../../shared/src/catalog/affinities";
import type { TalentRules } from "../../../shared/src/catalog/talentTree";
import { tps as SERVER_TPS } from "../config";
import type { CameraEntity } from "../Native/Camera";
import type { Entity } from "../Native/Entity";
import { defenseMultiplier, type CombatActorRef } from "./damage";
import type LivingEntity from "../Entity/Live";

export const EFFECT_TICKS_PER_SEC = SERVER_TPS;
export const SLOW_REDUCTION_MAX = 0.6;
export const RUST_REDUCTION_MAX = 1.0;
export const HUNTER_MAX_STACKS = 6;
export const HUNTER_DAMAGE_PER_STACK = 0.05;
export const HUNTER_SPEED_PER_STACK = 0.03;

export const FREEZE_MAX_POINTS = 100;
export const FREEZE_SLOW_PER_POINT = 0.003;
export const FREEZE_FROZEN_TICKS = 3 * EFFECT_TICKS_PER_SEC;
export const FREEZE_FROZEN_SLOW = 0.4;
export const FREEZE_FROZEN_VULNERABILITY = 0.2;
export const FREEZE_IMMUNITY_TICKS = 3 * EFFECT_TICKS_PER_SEC;
export const FREEZE_DECAY_DELAY_TICKS = 1 * EFFECT_TICKS_PER_SEC;
export const FREEZE_DECAY_PER_TICK = 20 / EFFECT_TICKS_PER_SEC;

export const BLIND_MAX_TICKS = 4 * EFFECT_TICKS_PER_SEC;
export const BLIND_IMMUNITY_TICKS = 2 * EFFECT_TICKS_PER_SEC;
export const LEVITATE_MAX_TICKS = 1.5 * EFFECT_TICKS_PER_SEC;
export const LEVITATE_IMMUNITY_TICKS = 4 * EFFECT_TICKS_PER_SEC;
export const LOCKDOWN_MAX_TICKS = 3 * EFFECT_TICKS_PER_SEC;
export const LOCKDOWN_IMMUNITY_TICKS = 2 * EFFECT_TICKS_PER_SEC;

export interface EmberMark {
    readonly ownerKey: number;
    readonly actor: CombatActorRef;
    readonly team: Entity | null;
    readonly rarity: Rarity;
    readonly weaponIndex: number;
    readonly meterShotId: number;
    readonly baseDamage: number;
    readonly baseHealth: number;
    readonly damageMult: number;
    readonly radius: number;
    readonly durationSec: number;
    readonly limit: number;
    readonly talents: Readonly<Partial<TalentRules>> | null;
    readonly elementalPierce: number;
    readonly elementalDamageBonus: number;
    untilTick: number;
}

export interface ApplyEffectOptions {
    readonly crackTarget?: "mob" | "resistant";
    readonly crack?: { readonly dp: number; readonly tankDp: number; readonly hardness: number };
    readonly ember?: Omit<EmberMark, "untilTick">;
    /** Duration in seconds (optional; falls back to catalog defaultDurationSec or sensible fallback). */
    readonly durationSec?: number;
    /** Magnitude: fractional bonus/penalty (0.3 = 30%), DP points, freeze points, total poison dmg, or hunter stacks. */
    readonly amount?: number;
    /** Optional deduplication key for `max` / `add` sources so re-applying from the same aura refreshes cleanly. */
    readonly sourceKey?: string;
    /** Optional per-source stack cap for additive debuffs like Slow (e.g. Ammit: 2 stacks × 15% = 30%, refreshing timer). */
    readonly maxStacks?: number;
    /** Combat owner responsible for this effect (used by Poison for kill & assist credit even if source dies). */
    readonly sourceActor?: CombatActorRef | null;
    /** True when applied by a mounted weapon (e.g. Venom Gun poison counts toward Leech Drain). */
    readonly isWeapon?: boolean;
    /** True when applied by a core skill (does NOT count toward Leech Drain). */
    readonly isSkill?: boolean;
    /** Optional per-bullet key so a penetrating Venom bullet merges multi-tick contact into 1 stack with exact summed total. */
    readonly mergeKey?: string;
    /** With a merge key: the stack of that key starts its time again, at the stronger of both rates, instead of adding up. */
    readonly renews?: boolean;
    /** Optional loadout weapon index for Sandbox DamageMeter poison attribution. */
    readonly weaponIndex?: number;
    /** Optional skill slot ("active" | "passive") for Sandbox DamageMeter skill poison attribution. */
    readonly skillSlot?: "active" | "passive" | null;
    /** Elemental type of DoT damage (e.g. Venom Grass poison, Flamethrower Fire burn) for mob elemental resistance. */
    readonly damageElement?: Element | null;
    /** Snapshot of attacker's Elemental Pierce ratio (0..0.42) at application time. */
    readonly elementalPierce?: number;
    /** Snapshot of attacker's Elemental Damage bonus (0..0.28) at application time. */
    readonly elementalDamageBonus?: number;
}

export type ApplyEffectBlockReason = "spawn_protection" | "god_mode" | "immune" | "already_active" | "invalid";

export interface ApplyEffectResult {
    readonly applied: boolean;
    readonly effectId: EffectId;
    readonly reason?: ApplyEffectBlockReason;
}

export interface PoisonTickEvent {
    readonly rawDamage: number;
    readonly sourceActor: CombatActorRef | null;
    readonly isWeapon: boolean;
    readonly isSkill: boolean;
    readonly weaponIndex: number;
    readonly skillSlot: "active" | "passive" | null;
    readonly damageElement: Element | null;
    readonly elementalPierce: number;
    readonly elementalDamageBonus: number;
    readonly isPlayerSource: boolean;
}

export interface ImmuneBlockedEvent {
    readonly tick: number;
    readonly effectId: EffectId;
}

export interface SelfEffectWireDetail {
    readonly effectIndex: number;
    readonly effectId: EffectId;
    readonly remainingMs: number;
    readonly stacks: number;
    readonly detailFlags: number;
}

export interface EffectSummary {
    readonly activeMask: number;
    readonly speedBonus: number;
    readonly slowPenalty: number;
    readonly speedMul: number;
    readonly damageBoost: number;
    readonly suppression: number;
    readonly bonusDefensePoints: number;
    readonly defensePointReduction: number;
    readonly hardnessReduction: number;
    readonly vulnerability: number;
    readonly elementalVulnerability: number;
    readonly cannotImmuneFreeze: boolean;
    readonly rustPenalty: number;
    readonly regenMul: number;
    readonly canMove: boolean;
    readonly canFire: boolean;
    readonly canUseActiveSkill: boolean;
    /** In a shortcut: no weapons, no skills, and drones stay with their tank (#105). */
    readonly isPacified: boolean;
    readonly canTriggerPassives: boolean;
    readonly canRegenShieldOrForcefield: boolean;
    readonly forceCancelToggleSkill: boolean;
    readonly isPhased: boolean;
    readonly hasShieldbreaker: boolean;
    readonly isStealthed: boolean;
    readonly isOpticallyInvisible: boolean;
    readonly isBlinded: boolean;
    readonly isLevitating: boolean;
    readonly isLockedDown: boolean;
    readonly isFrozen: boolean;
    readonly freezePoints: number;
    readonly hunterStacks: number;
    readonly frenzyStacks: number;
    readonly poisonStacks: number;
}

interface MagnitudeEntry {
    sourceKey?: string;
    amount: number;
    untilTick: number;
}

interface PoisonStackEntry {
    mergeKey?: string;
    damagePerTick: number;
    ticksRemaining: number;
    sourceActor: CombatActorRef | null;
    isWeapon: boolean;
    isSkill: boolean;
    weaponIndex: number;
    skillSlot: "active" | "passive" | null;
    damageElement: Element | null;
    elementalPierce: number;
    elementalDamageBonus: number;
    isPlayerSource: boolean;
}

export interface EffectSetHooks {
    /** Called when EMP is applied (hook for #12 AbilityController to force toggle skills back to default). */
    onEmpApplied?: (nowTick: number) => void;
    /** Called when Phase cleanses active debuffs. */
    onPhaseEntered?: (nowTick: number) => void;
}

const DEFAULT_AMOUNTS: Partial<Record<EffectId, number>> = {
    speed: 0.3,
    damage_boost: 0.3,
    defense: 100,
    hunter: 1,
    suppression: 0.4,
    slow: 0.3,
    freeze: 40,
    rust: 0.5,
    poison: 60,
    track: 0.25,
    deathmark: 0.3,
    elem_vuln: 0.3,
};

function createEmptySummary(): EffectSummary {
    return {
        activeMask: 0,
        speedBonus: 0,
        slowPenalty: 0,
        speedMul: 1,
        damageBoost: 0,
        suppression: 0,
        bonusDefensePoints: 0,
        defensePointReduction: 0,
        hardnessReduction: 0,
        vulnerability: 0,
        elementalVulnerability: 0,
        cannotImmuneFreeze: false,
        rustPenalty: 0,
        regenMul: 1,
        canMove: true,
        canFire: true,
        canUseActiveSkill: true,
        isPacified: false,
        canTriggerPassives: true,
        canRegenShieldOrForcefield: true,
        forceCancelToggleSkill: false,
        isPhased: false,
        hasShieldbreaker: false,
        isStealthed: false,
        isOpticallyInvisible: false,
        isBlinded: false,
        isLevitating: false,
        isLockedDown: false,
        isFrozen: false,
        freezePoints: 0,
        hunterStacks: 0,
        frenzyStacks: 0,
        poisonStacks: 0,
    };
}

const EMPTY_EFFECT_SUMMARY: EffectSummary = Object.freeze(createEmptySummary());
const EMPTY_POISON_EVENTS: PoisonTickEvent[] = [];

/**
 * Per-living-entity status effect container
 * (stacking rules, caps, immunity windows, poison ticking, freeze accumulation/decay, and wire sync state).
 */
export class EffectSet {
    constructor(private target?: Pick<LivingEntity, "isPveDefenseTarget" | "getEffectiveDefensePoints">) {}

    public transferTo(body: LivingEntity) { this.target = body; }

    private stealthUntil = 0;
    private stealthPermanent = false;
    private invisibilityUntil = 0;
    private phaseUntil = 0;
    private phasedOutUntil = 0;
    public phasedOut(tick: number) { return this.phasedOutUntil > tick; }
    private shieldbreakerUntil = 0;
    private empUntil = 0;

    private blindUntil = 0;
    private levitateUntil = 0;
    private lockdownUntil = 0;
    private frostbiteUntil = 0;

    private hunterStacks = 0;
    public hunterMaxOverride = 0;
    public rustResistance = 0;
    private frenzyStacks = 0;
    private frenzyUntil = 0;
    public cracks?: {
        stacks: number; until: number;
        dp: number; tankDp: number; hardness: number;
        dpReduction: number; hardnessReduction: number;
    };
    private permanentDefensePoints = 0;
    private permanentSpeedBonus = 0;
    private offBalanceUntil = 0;
    private offBalance = 0;

    /** Separate from Track and Deathmark; adds into total vulnerability. */
    public stagger(now: number, ticks: number, amount: number) {
        this.offBalanceUntil = Math.max(this.offBalanceUntil, now + ticks);
        this.offBalance = Number.isFinite(amount) ? Math.max(0, amount) : 0;
        this.recomputeSummary(now);
    }

    public clearStagger(now: number) {
        this.offBalanceUntil = this.offBalance = 0;
        this.recomputeSummary(now);
    }

    private freezePoints = 0;
    private lastFreezeHitTick = -1000;
    private frozenUntil = 0;

    private readonly speedEntries: MagnitudeEntry[] = [];
    private readonly damageBoostEntries: MagnitudeEntry[] = [];
    private readonly defenseEntries: MagnitudeEntry[] = [];
    private readonly suppressionEntries: MagnitudeEntry[] = [];
    private readonly slowEntries: MagnitudeEntry[] = [];
    private readonly rustEntries: MagnitudeEntry[] = [];
    private jammedEntries?: MagnitudeEntry[];
    private silenceEntries?: MagnitudeEntry[];
    private emberEntries?: EmberMark[];
    public get jammed() { return !!this.jammedEntries?.length; }
    private readonly trackEntries: MagnitudeEntry[] = [];
    private readonly deathmarkEntries: MagnitudeEntry[] = [];
    private readonly elemVulnEntries: MagnitudeEntry[] = [];
    private readonly poisonStacks: PoisonStackEntry[] = [];
    private poisonByMergeKey: Map<string, PoisonStackEntry> | null = null;

    private readonly immunityUntil: Partial<Record<EffectId, number>> = {};
    /** Optional visual-only effect bits (e.g. Phantom Decoy mirroring owner's overhead buff icons without altering stats). */
    private cosmeticMask = 0;
    private cosmeticMaskUntil = 0;

    /** True whenever at least one timed effect, magnitude entry, freeze state, poison stack, or cosmetic mask is active. */
    public hasTimedOrDynamicState = false;
    /** Cached rounded tenths of pending poison damage (updated on poison/vulnerability changes instead of per-viewer). */
    public pendingPoisonTenths = 0;

    /** Monotonic revision bumped whenever self-visible state changes (add/refresh/stack/expire/freeze-int). */
    public detailVersion = 0;
    /** Immunity-blocked events emitted during the current tick (drained by ClientCamera 0x0D sync). */
    public readonly tickImmuneEvents: ImmuneBlockedEvent[] = [];
    /** Cached summary recomputed on apply/tick/clear. */
    public summary: EffectSummary = EMPTY_EFFECT_SUMMARY;
    /** Optional lifecycle hooks for #12 AbilityController. */
    public hooks: EffectSetHooks = {};

    private lastReportedFreezeInt = 0;

    public isImmuneTo(effectId: EffectId, nowTick: number): boolean {
        const def = EFFECT_BY_ID[effectId];
        if (!def) return false;
        if (def.kind === "debuff" && this.phaseUntil > nowTick) return true;
        if (effectId === "freeze" && this.frostbiteUntil > nowTick) return false;
        const until = this.immunityUntil[effectId] ?? 0;
        return until > nowTick;
    }

    /** Contacts run before the normal effect tick. Talent refunds may also shorten the interval. */
    public expirePhase(nowTick: number, limit = Infinity) {
        if (!this.phaseUntil) return;
        const end = Math.max(this.phasedOutUntil, Math.min(this.phaseUntil, limit));
        if (end === this.phaseUntil && nowTick < end) return;
        this.phaseUntil = end > nowTick ? end : 0;
        this.detailVersion++;
        this.recomputeSummary(nowTick);
    }

    public getRemainingTicks(effectId: EffectId, nowTick: number): number {
        switch (effectId) {
            case "stealth":
                return Math.max(0, this.stealthUntil - nowTick);
            case "invisibility":
                return Math.max(0, this.invisibilityUntil - nowTick);
            case "phase":
                return Math.max(0, this.phaseUntil - nowTick);
            case "shieldbreaker":
                return Math.max(0, this.shieldbreakerUntil - nowTick);
            case "emp":
                return Math.max(0, this.empUntil - nowTick);
            case "blind":
                return Math.max(0, this.blindUntil - nowTick);
            case "levitate":
                return Math.max(0, this.levitateUntil - nowTick);
            case "lockdown":
                return Math.max(0, this.lockdownUntil - nowTick);
            case "hunter":
                return 0;
            case "frenzy":
                return Math.max(0, this.frenzyUntil - nowTick);
            case "cracked":
                return Math.max(0, (this.cracks?.until ?? 0) - nowTick);
            case "ember": {
                if (!this.emberEntries?.length) return 0;
                let max = 0;
                for (let i = 0; i < this.emberEntries.length; i++) {
                    const r = this.emberEntries[i].untilTick - nowTick;
                    if (r > max) max = r;
                }
                return max;
            }
            case "freeze":
                if (this.frozenUntil > nowTick) return Math.max(0, this.frozenUntil - nowTick);
                return this.freezePoints > 0 ? 0 : 0;
            case "speed":
                return this.maxEntryRemaining(this.speedEntries, nowTick);
            case "damage_boost":
                return this.maxEntryRemaining(this.damageBoostEntries, nowTick);
            case "defense":
                return this.maxEntryRemaining(this.defenseEntries, nowTick);
            case "suppression":
                return this.maxEntryRemaining(this.suppressionEntries, nowTick);
            case "slow":
                return this.maxEntryRemaining(this.slowEntries, nowTick);
            case "rust":
                return this.maxEntryRemaining(this.rustEntries, nowTick);
            case "jammed":
                return this.jammedEntries ? this.maxEntryRemaining(this.jammedEntries, nowTick) : 0;
            case "silence":
                return this.silenceEntries ? this.maxEntryRemaining(this.silenceEntries, nowTick) : 0;
            case "track":
                return this.maxEntryRemaining(this.trackEntries, nowTick);
            case "deathmark":
                return this.maxEntryRemaining(this.deathmarkEntries, nowTick);
            case "elem_vuln":
                return this.maxEntryRemaining(this.elemVulnEntries, nowTick);
            case "frostbite":
                return Math.max(0, this.frostbiteUntil - nowTick);
            case "poison": {
                let maxTicks = 0;
                for (let i = 0; i < this.poisonStacks.length; i++) {
                    if (this.poisonStacks[i].ticksRemaining > maxTicks) {
                        maxTicks = this.poisonStacks[i].ticksRemaining;
                    }
                }
                return maxTicks;
            }
        }
    }

    /**
     * Apply a status effect at `nowTick`.
     * Pass `isSpawnProtected = true` (or `"god_mode"`) when the target currently blocks all debuffs.
     */
    public apply(
        effectId: EffectId,
        nowTick: number,
        options: ApplyEffectOptions = {},
        blocksDebuffs: boolean | "spawn_protection" | "god_mode" = false
    ): ApplyEffectResult {
        const def = EFFECT_BY_ID[effectId];
        if (!def) {
            return { applied: false, effectId, reason: "invalid" };
        }

        // 1. Spawn protection / Sandbox god mode blocks all debuffs (no immunity window triggered, no effect applied)
        if (def.kind === "debuff" && blocksDebuffs) {
            const reason: ApplyEffectBlockReason = blocksDebuffs === "god_mode" ? "god_mode" : "spawn_protection";
            return { applied: false, effectId, reason };
        }

        // 2. Phase immunity or post-CC immunity window blocks debuffs and notifies client ("免疫")
        if (def.kind === "debuff") {
            const phaseBlocked = this.phaseUntil > nowTick;
            const windowBlocked =
                (this.immunityUntil[effectId] ?? 0) > nowTick &&
                !(effectId === "freeze" && this.frostbiteUntil > nowTick);
            if (phaseBlocked || windowBlocked) {
                this.tickImmuneEvents.push({ tick: nowTick, effectId });
                return { applied: false, effectId, reason: "immune" };
            }
        }

        const rawDurationSec = options.durationSec ?? def.defaultDurationSec ?? 4;
        if (effectId !== "hunter" && effectId !== "freeze" && (!Number.isFinite(rawDurationSec) || rawDurationSec <= 0)) {
            return { applied: false, effectId, reason: "invalid" };
        }

        const amount = options.amount ?? DEFAULT_AMOUNTS[effectId] ?? 0;

        switch (effectId) {
            case "cracked": {
                const rules = WEAPON_BY_ID.sunder.breaker!, hit = options.crack ?? rules;
                const hitDp = Number.isFinite(hit.dp) ? Math.max(0, hit.dp) : 0;
                const hitTankDp = Number.isFinite(hit.tankDp) ? Math.max(0, hit.tankDp) : 0;
                const hitHardness = Number.isFinite(hit.hardness) ? Math.max(0, hit.hardness) : 0;
                const old = this.cracks && this.cracks.until > nowTick ? this.cracks : undefined;
                const stacks = Math.min(rules.stacks, 1 + (old?.stacks ?? 0));
                const dp = Math.max(old?.dp ?? 0, hitDp);
                const tankDp = Math.max(old?.tankDp ?? 0, hitTankDp);
                const hardness = Math.max(old?.hardness ?? 0, hitHardness);
                const strength = stacks * (options.crackTarget === "resistant" ? rules.resist : 1);
                const perStack = options.crackTarget ? dp : tankDp;
                const dpReduction = Math.min(1, Math.max(0, strength * perStack));
                this.cracks = {
                    stacks,
                    dp,
                    tankDp,
                    hardness,
                    until: nowTick + Math.ceil((options.durationSec ?? rules.duration) * EFFECT_TICKS_PER_SEC),
                    dpReduction,
                    hardnessReduction: options.crackTarget ? Math.min(1, strength * hardness) : 0,
                };
                break;
            }
            case "ember": {
                const mark = options.ember;
                if (!mark) return { applied: false, effectId, reason: "invalid" };
                const list = this.emberEntries ??= [];
                const untilTick = nowTick + Math.ceil((options.durationSec ?? mark.durationSec) * EFFECT_TICKS_PER_SEC);
                const idx = list.findIndex(e => e.ownerKey === mark.ownerKey);
                if (idx >= 0) {
                    const prev = list[idx], nextUntil = Math.max(prev.untilTick, untilTick);
                    if (mark.baseDamage * mark.baseHealth * mark.damageMult >= prev.baseDamage * prev.baseHealth * prev.damageMult) {
                        list[idx] = { ...mark, untilTick: nextUntil };
                    } else {
                        prev.untilTick = nextUntil;
                    }
                } else {
                    list.push({ ...mark, untilTick });
                }
                break;
            }
            case "jammed":
            case "silence": {
                const list = effectId === "jammed" ? this.jammedEntries ??= [] : this.silenceEntries ??= [];
                const key = options.sourceKey ?? effectId, end = nowTick + Math.ceil(rawDurationSec * EFFECT_TICKS_PER_SEC);
                if (list.some(entry => entry.sourceKey === key && entry.untilTick >= end)) return { applied: true, effectId };
                this.upsertMagnitudeEntry(list, 1, end, key);
                break;
            }
            case "stealth": {
                const durTicks = rawDurationSec * EFFECT_TICKS_PER_SEC;
                this.stealthUntil = Math.max(this.stealthUntil, nowTick + durTicks);
                break;
            }
            case "invisibility": {
                const durTicks = rawDurationSec * EFFECT_TICKS_PER_SEC;
                this.invisibilityUntil = Math.max(this.invisibilityUntil, nowTick + durTicks);
                break;
            }
            case "phase": {
                const durTicks = rawDurationSec * EFFECT_TICKS_PER_SEC;
                if (options.sourceKey === "phase-out") this.phasedOutUntil = nowTick + durTicks;
                this.phaseUntil = Math.max(this.phaseUntil, nowTick + durTicks);
                this.clearDebuffsInternal();
                this.hooks.onPhaseEntered?.(nowTick);
                break;
            }
            case "shieldbreaker": {
                const durTicks = rawDurationSec * EFFECT_TICKS_PER_SEC;
                this.shieldbreakerUntil = Math.max(this.shieldbreakerUntil, nowTick + durTicks);
                break;
            }
            case "emp": {
                const durTicks = rawDurationSec * EFFECT_TICKS_PER_SEC;
                this.empUntil = Math.max(this.empUntil, nowTick + durTicks);
                this.hooks.onEmpApplied?.(nowTick);
                break;
            }
            case "blind": {
                const durTicks = Math.min(BLIND_MAX_TICKS, rawDurationSec * EFFECT_TICKS_PER_SEC);
                this.blindUntil = Math.max(this.blindUntil, nowTick + durTicks);
                break;
            }
            case "levitate": {
                if (this.levitateUntil > nowTick) {
                    return { applied: false, effectId, reason: "already_active" };
                }
                const durTicks = Math.min(LEVITATE_MAX_TICKS, rawDurationSec * EFFECT_TICKS_PER_SEC);
                this.levitateUntil = nowTick + durTicks;
                break;
            }
            case "lockdown": {
                const durTicks = rawDurationSec * EFFECT_TICKS_PER_SEC;
                const baseUntil = this.lockdownUntil > nowTick ? this.lockdownUntil : nowTick;
                this.lockdownUntil = Math.min(nowTick + LOCKDOWN_MAX_TICKS, baseUntil + durTicks);
                break;
            }
            case "hunter": {
                const addStacks = Math.max(1, Math.round(amount || 1));
                const cap = Math.max(HUNTER_MAX_STACKS, this.hunterMaxOverride);
                this.hunterStacks = Math.min(cap, this.hunterStacks + addStacks);
                break;
            }
            case "frenzy": {
                const active = nowTick < this.frenzyUntil ? this.frenzyStacks : 0;
                this.frenzyStacks = Math.min(FRENZY.stacks, active + 1);
                this.frenzyUntil = nowTick + FRENZY.duration * EFFECT_TICKS_PER_SEC;
                break;
            }
            case "speed": {
                if (!Number.isFinite(amount) || amount <= 0) return { applied: false, effectId, reason: "invalid" };
                this.upsertMagnitudeEntry(this.speedEntries, amount, nowTick + rawDurationSec * EFFECT_TICKS_PER_SEC, options.sourceKey);
                break;
            }
            case "damage_boost": {
                if (!Number.isFinite(amount) || amount <= 0) return { applied: false, effectId, reason: "invalid" };
                this.upsertMagnitudeEntry(this.damageBoostEntries, amount, nowTick + rawDurationSec * EFFECT_TICKS_PER_SEC, options.sourceKey);
                break;
            }
            case "defense": {
                if (!Number.isFinite(amount) || amount <= 0) return { applied: false, effectId, reason: "invalid" };
                this.upsertMagnitudeEntry(this.defenseEntries, amount, nowTick + rawDurationSec * EFFECT_TICKS_PER_SEC, options.sourceKey);
                break;
            }
            case "suppression": {
                if (!Number.isFinite(amount) || amount <= 0) return { applied: false, effectId, reason: "invalid" };
                this.upsertMagnitudeEntry(this.suppressionEntries, amount, nowTick + rawDurationSec * EFFECT_TICKS_PER_SEC, options.sourceKey);
                break;
            }
            case "slow": {
                if (!Number.isFinite(amount) || amount <= 0) return { applied: false, effectId, reason: "invalid" };
                const untilTick = nowTick + rawDurationSec * EFFECT_TICKS_PER_SEC;
                if (options.sourceKey && options.maxStacks && options.maxStacks > 1) {
                    const capAmount = amount * options.maxStacks;
                    let existing: MagnitudeEntry | undefined;
                    for (let i = 0; i < this.slowEntries.length; i++) {
                        if (this.slowEntries[i].sourceKey === options.sourceKey) {
                            existing = this.slowEntries[i];
                            break;
                        }
                    }
                    if (existing) {
                        existing.amount = Math.min(capAmount, existing.amount + amount);
                        existing.untilTick = Math.max(existing.untilTick, untilTick);
                    } else {
                        this.slowEntries.push({
                            sourceKey: options.sourceKey,
                            amount: Math.min(capAmount, amount),
                            untilTick,
                        });
                    }
                } else {
                    this.upsertMagnitudeEntry(this.slowEntries, amount, untilTick, options.sourceKey);
                }
                break;
            }
            case "rust": {
                if (!Number.isFinite(amount) || amount <= 0) return { applied: false, effectId, reason: "invalid" };
                this.upsertMagnitudeEntry(this.rustEntries, amount, nowTick + rawDurationSec * EFFECT_TICKS_PER_SEC, options.sourceKey);
                break;
            }
            case "track": {
                if (!Number.isFinite(amount) || amount <= 0) return { applied: false, effectId, reason: "invalid" };
                this.upsertMagnitudeEntry(this.trackEntries, amount, nowTick + rawDurationSec * EFFECT_TICKS_PER_SEC, options.sourceKey);
                break;
            }
            case "deathmark": {
                if (!Number.isFinite(amount) || amount <= 0) return { applied: false, effectId, reason: "invalid" };
                this.upsertMagnitudeEntry(this.deathmarkEntries, amount, nowTick + rawDurationSec * EFFECT_TICKS_PER_SEC, options.sourceKey);
                break;
            }
            case "elem_vuln": {
                if (!Number.isFinite(amount) || amount <= 0) return { applied: false, effectId, reason: "invalid" };
                this.upsertMagnitudeEntry(this.elemVulnEntries, amount, nowTick + rawDurationSec * EFFECT_TICKS_PER_SEC, options.sourceKey);
                break;
            }
            case "frostbite": {
                const durTicks = Math.ceil(rawDurationSec * EFFECT_TICKS_PER_SEC);
                this.frostbiteUntil = Math.max(this.frostbiteUntil, nowTick + durTicks);
                this.immunityUntil.freeze = 0;
                break;
            }
            case "freeze": {
                if (this.frozenUntil > nowTick) {
                    return { applied: false, effectId, reason: "already_active" };
                }
                const pts = amount;
                if (!Number.isFinite(pts) || pts <= 0) return { applied: false, effectId, reason: "invalid" };
                this.freezePoints = Math.min(FREEZE_MAX_POINTS, this.freezePoints + pts);
                this.lastFreezeHitTick = nowTick;
                if (this.freezePoints >= FREEZE_MAX_POINTS) {
                    this.freezePoints = FREEZE_MAX_POINTS;
                    this.frozenUntil = nowTick + FREEZE_FROZEN_TICKS;
                }
                break;
            }
            case "poison": {
                const totalDamage = amount;
                if (!Number.isFinite(totalDamage) || totalDamage <= 0) {
                    return { applied: false, effectId, reason: "invalid" };
                }
                const ticks = Math.max(1, Math.round(rawDurationSec * EFFECT_TICKS_PER_SEC));
                const isSkill = Boolean(options.isSkill ?? options.sourceActor?.sourceEntity?.isSkillDamageSource());
                const isWeapon =
                    options.isWeapon !== undefined
                        ? options.isWeapon
                        : !isSkill && Boolean(options.sourceActor?.sourceEntity?.isWeaponProjectile());
                const damageElement = options.damageElement ?? null;
                const elementalPierce = options.elementalPierce ?? 0;
                const elementalDamageBonus = options.elementalDamageBonus ?? 0;
                const isPlayerSource = Boolean(options.sourceActor?.ownerTank || options.sourceActor?.ownerCamera);
                if (options.mergeKey) {
                    const existing = this.poisonByMergeKey?.get(options.mergeKey);
                    if (existing && existing.ticksRemaining > 0) {
                        if (options.renews) {
                            existing.damagePerTick = Math.max(existing.damagePerTick, totalDamage / ticks);
                            existing.ticksRemaining = Math.max(existing.ticksRemaining, ticks);
                        } else existing.damagePerTick += totalDamage / existing.ticksRemaining;
                        if (damageElement !== null) existing.damageElement = damageElement;
                        if (options.elementalPierce !== undefined) existing.elementalPierce = elementalPierce;
                        if (options.elementalDamageBonus !== undefined) existing.elementalDamageBonus = elementalDamageBonus;
                        break;
                    }
                }
                const entry: PoisonStackEntry = {
                    mergeKey: options.mergeKey,
                    damagePerTick: totalDamage / ticks,
                    ticksRemaining: ticks,
                    sourceActor: options.sourceActor ?? null,
                    isWeapon,
                    isSkill,
                    weaponIndex: options.weaponIndex ?? options.sourceActor?.sourceEntity?.getMeterWeaponIndex() ?? -1,
                    skillSlot: options.skillSlot ?? options.sourceActor?.sourceEntity?.getMeterSkillSlot() ?? null,
                    damageElement,
                    elementalPierce,
                    elementalDamageBonus,
                    isPlayerSource,
                };
                this.poisonStacks.push(entry);
                if (options.mergeKey) {
                    if (!this.poisonByMergeKey) this.poisonByMergeKey = new Map();
                    this.poisonByMergeKey.set(options.mergeKey, entry);
                }
                break;
            }
        }

        this.detailVersion++;
        this.recomputeSummary(nowTick);
        return { applied: true, effectId };
    }

    /**
     * Advance all timers, immunity transitions, freeze decay, and poison ticks for `nowTick`.
     * Returns any poison ticks to apply to the owner entity this tick.
     */
    public tick(nowTick: number): PoisonTickEvent[] {
        if (!this.hasTimedOrDynamicState) {
            return EMPTY_POISON_EVENTS;
        }

        let changed = false;
        let summaryDirty = false;
        if (this.offBalanceUntil && nowTick >= this.offBalanceUntil) {
            this.offBalanceUntil = 0;
            changed = true;
        }

        if (this.cracks && nowTick >= this.cracks.until) {
            this.cracks = undefined;
            changed = true;
        }
        if (this.frenzyStacks && nowTick >= this.frenzyUntil) {
            this.frenzyStacks = this.frenzyUntil = 0;
            changed = true;
        }

        if (this.stealthUntil > 0 && nowTick >= this.stealthUntil) {
            this.stealthUntil = 0;
            changed = true;
        }
        if (this.cosmeticMask !== 0 && nowTick >= this.cosmeticMaskUntil) {
            this.cosmeticMask = 0;
            this.cosmeticMaskUntil = 0;
            changed = true;
        }
        if (this.invisibilityUntil > 0 && nowTick >= this.invisibilityUntil) {
            this.invisibilityUntil = 0;
            changed = true;
        }
        if (this.phasedOutUntil > 0 && nowTick >= this.phasedOutUntil) {
            this.phasedOutUntil = 0;
            changed = true;
        }
        if (this.phaseUntil > 0 && nowTick >= this.phaseUntil) {
            this.phaseUntil = 0;
            changed = true;
        }
        if (this.shieldbreakerUntil > 0 && nowTick >= this.shieldbreakerUntil) {
            this.shieldbreakerUntil = 0;
            changed = true;
        }
        if (this.empUntil > 0 && nowTick >= this.empUntil) {
            this.empUntil = 0;
            changed = true;
        }

        // Control debuffs with post-expiry immunity windows
        if (this.blindUntil > 0 && nowTick >= this.blindUntil) {
            this.blindUntil = 0;
            this.immunityUntil.blind = nowTick + BLIND_IMMUNITY_TICKS;
            changed = true;
        }
        if (this.levitateUntil > 0 && nowTick >= this.levitateUntil) {
            this.levitateUntil = 0;
            this.immunityUntil.levitate = nowTick + LEVITATE_IMMUNITY_TICKS;
            changed = true;
        }
        if (this.lockdownUntil > 0 && nowTick >= this.lockdownUntil) {
            this.lockdownUntil = 0;
            this.immunityUntil.lockdown = nowTick + LOCKDOWN_IMMUNITY_TICKS;
            changed = true;
        }
        if (this.frostbiteUntil > 0 && nowTick >= this.frostbiteUntil) {
            this.frostbiteUntil = 0;
            changed = true;
        }

        // Freeze: frozen expiry -> clear to 0 + 3s immunity (unless Frostbitten); otherwise decay 20/s after 1s without hit
        if (this.frozenUntil > 0 && nowTick >= this.frozenUntil) {
            this.frozenUntil = 0;
            this.freezePoints = 0;
            if (this.frostbiteUntil <= nowTick) {
                this.immunityUntil.freeze = nowTick + FREEZE_IMMUNITY_TICKS;
            }
            changed = true;
        } else if (this.frozenUntil === 0 && this.freezePoints > 0 && nowTick - this.lastFreezeHitTick >= FREEZE_DECAY_DELAY_TICKS) {
            this.freezePoints = Math.max(0, this.freezePoints - FREEZE_DECAY_PER_TICK);
            summaryDirty = true;
            const freezeInt = Math.ceil(this.freezePoints);
            if (freezeInt !== this.lastReportedFreezeInt || this.freezePoints === 0) {
                changed = true;
            }
        }

        if (this.speedEntries.length > 0 && this.pruneEntries(this.speedEntries, nowTick)) changed = true;
        if (this.damageBoostEntries.length > 0 && this.pruneEntries(this.damageBoostEntries, nowTick)) changed = true;
        if (this.defenseEntries.length > 0 && this.pruneEntries(this.defenseEntries, nowTick)) changed = true;
        if (this.suppressionEntries.length > 0 && this.pruneEntries(this.suppressionEntries, nowTick)) changed = true;
        if (this.slowEntries.length > 0 && this.pruneEntries(this.slowEntries, nowTick)) changed = true;
        if (this.rustEntries.length > 0 && this.pruneEntries(this.rustEntries, nowTick)) changed = true;
        if (this.jammedEntries && this.pruneEntries(this.jammedEntries, nowTick)) changed = true;
        if (this.silenceEntries && this.pruneEntries(this.silenceEntries, nowTick)) changed = true;
        if (this.emberEntries && this.emberEntries.length > 0) {
            for (let i = this.emberEntries.length - 1; i >= 0; i--) {
                if (nowTick >= this.emberEntries[i].untilTick) {
                    this.emberEntries.splice(i, 1);
                    changed = true;
                }
            }
        }
        if (this.trackEntries.length > 0 && this.pruneEntries(this.trackEntries, nowTick)) changed = true;
        if (this.deathmarkEntries.length > 0 && this.pruneEntries(this.deathmarkEntries, nowTick)) changed = true;
        if (this.elemVulnEntries.length > 0 && this.pruneEntries(this.elemVulnEntries, nowTick)) changed = true;

        // Tick independent poison stacks (caller resolves vulnerability & applies damage)
        let poisonEvents: PoisonTickEvent[] = EMPTY_POISON_EVENTS;
        const poisonCount = this.poisonStacks.length;
        if (poisonCount > 0) {
            poisonEvents = [];
            for (let i = poisonCount - 1; i >= 0; i--) {
                const stack = this.poisonStacks[i];
                poisonEvents.push({
                    rawDamage: stack.damagePerTick,
                    sourceActor: stack.sourceActor,
                    isWeapon: stack.isWeapon,
                    isSkill: stack.isSkill,
                    weaponIndex: stack.weaponIndex,
                    skillSlot: stack.skillSlot,
                    damageElement: stack.damageElement,
                    elementalPierce: stack.elementalPierce,
                    elementalDamageBonus: stack.elementalDamageBonus,
                    isPlayerSource: stack.isPlayerSource,
                });
                stack.ticksRemaining -= 1;
                if (stack.ticksRemaining <= 0) {
                    if (stack.mergeKey && this.poisonByMergeKey?.get(stack.mergeKey) === stack) {
                        this.poisonByMergeKey.delete(stack.mergeKey);
                    }
                    this.poisonStacks.splice(i, 1);
                    changed = true;
                }
            }
        }

        if (changed) {
            this.detailVersion++;
            this.recomputeSummary(nowTick);
        } else if (summaryDirty) {
            this.recomputeSummary(nowTick);
        } else if (poisonCount > 0) {
            this.updatePendingPoisonTenths();
        }
        return poisonEvents;
    }

    /** Drop a dummy's ongoing damage and its source references when a run ends. */
    public clearPoison(nowTick: number, camera?: CameraEntity) {
        const stacks = this.poisonStacks, before = stacks.length;
        let kept = 0;
        for (const stack of stacks) {
            if (camera && stack.sourceActor?.ownerCamera !== camera) stacks[kept++] = stack;
            else if (stack.mergeKey) this.poisonByMergeKey?.delete(stack.mergeKey);
        }
        if (kept === before) return;
        stacks.length = kept;
        this.detailVersion++;
        this.recomputeSummary(nowTick);
    }

    public clearFrenzy(nowTick: number): void {
        if (!this.frenzyStacks) return;
        this.frenzyStacks = this.frenzyUntil = 0;
        this.detailVersion++;
        this.recomputeSummary(nowTick);
    }

    /** Whether indefinite Stealth (Crisis Prowl) is currently active. */
    public get isStealthPermanent(): boolean {
        return this.stealthPermanent;
    }

    /** Toggle indefinite Stealth (used by Crisis Prowl passive without per-tick 0x0D packet spam). */
    public setPermanentStealth(active: boolean, nowTick: number): void {
        if (this.stealthPermanent === active) return;
        this.stealthPermanent = active;
        this.detailVersion++;
        this.recomputeSummary(nowTick);
    }

    /** Clear active timed Stealth immediately (e.g. Lynx Ferocity 0.6s post-fire reveal or early end). */
    public clearTimedStealth(nowTick: number): void {
        if (this.stealthUntil <= nowTick) return;
        this.stealthUntil = 0;
        this.detailVersion++;
        this.recomputeSummary(nowTick);
    }

    /** Clear active Optical Invisibility immediately (e.g. Tick Emergency Cloak fire-cancel). */
    public clearInvisibility(nowTick: number): void {
        if (this.invisibilityUntil <= nowTick) return;
        this.invisibilityUntil = 0;
        this.detailVersion++;
        this.recomputeSummary(nowTick);
    }

    /** Remove a tagged Speed buff entry without disturbing unrelated speed auras. */
    public removeSpeedBySourceKey(sourceKey: string, nowTick: number): void {
        let removed = false;
        for (let i = this.speedEntries.length - 1; i >= 0; i--) {
            if (this.speedEntries[i].sourceKey === sourceKey) {
                this.speedEntries.splice(i, 1);
                removed = true;
            }
        }
        if (removed) {
            this.detailVersion++;
            this.recomputeSummary(nowTick);
        }
    }

    /** Remove a tagged Slow debuff entry without disturbing unrelated slow sources. */
    public removeSlowBySourceKey(sourceKey: string, nowTick: number): void {
        let removed = false;
        for (let i = this.slowEntries.length - 1; i >= 0; i--) {
            if (this.slowEntries[i].sourceKey === sourceKey) {
                this.slowEntries.splice(i, 1);
                removed = true;
            }
        }
        if (removed) {
            this.detailVersion++;
            this.recomputeSummary(nowTick);
        }
    }

    /** Current permanent bonus defense points (e.g. Ammit Defense Absorber, 0..100, persists until death). */
    public get bonusPermanentDefensePoints(): number {
        return this.permanentDefensePoints;
    }

    /** Set permanent bonus defense points (clears on death/reset; adds into total DP without a global cap). */
    public setPermanentDefensePoints(points: number, nowTick: number): void {
        const clamped = Number.isFinite(points) ? Math.max(0, points) : 0;
        if (Math.abs(this.permanentDefensePoints - clamped) <= 1e-6) return;
        this.permanentDefensePoints = clamped;
        this.detailVersion++;
        this.recomputeSummary(nowTick);
    }

    /** Current permanent bonus speed ratio (e.g. Crisis Prowl passive while stealth is active). */
    public get bonusPermanentSpeed(): number {
        return this.permanentSpeedBonus;
    }

    /** Set permanent bonus speed ratio without per-tick 0x0D packet spam (participates in max speed stacking). */
    public setPermanentSpeedBonus(amount: number, nowTick: number): void {
        const clamped = Number.isFinite(amount) ? Math.max(0, amount) : 0;
        if (Math.abs(this.permanentSpeedBonus - clamped) <= 1e-6) return;
        this.permanentSpeedBonus = clamped;
        this.detailVersion++;
        this.recomputeSummary(nowTick);
    }

    /** Remove a tagged Damage Boost buff entry without disturbing unrelated damage boosts. */
    public removeDamageBoostBySourceKey(sourceKey: string, nowTick: number): void {
        let removed = false;
        for (let i = this.damageBoostEntries.length - 1; i >= 0; i--) {
            if (this.damageBoostEntries[i].sourceKey === sourceKey) {
                this.damageBoostEntries.splice(i, 1);
                removed = true;
            }
        }
        if (removed) {
            this.detailVersion++;
            this.recomputeSummary(nowTick);
        }
    }

    /** Remove a tagged Defense buff entry without disturbing unrelated defense auras. */
    public removeDefenseBySourceKey(sourceKey: string, nowTick: number): void {
        let removed = false;
        for (let i = this.defenseEntries.length - 1; i >= 0; i--) {
            if (this.defenseEntries[i].sourceKey === sourceKey) {
                this.defenseEntries.splice(i, 1);
                removed = true;
            }
        }
        if (removed) {
            this.detailVersion++;
            this.recomputeSummary(nowTick);
        }
    }

    /**
     * Mirror purely visual overhead effect bits for `durationTicks` without altering speed/defense/damage
     * math (used by #15 Phantom Decoy so enemies cannot spot the real Phantom via overhead Blink buff icons).
     */
    public setCosmeticMask(mask: number, durationTicks: number, nowTick: number): void {
        if (mask === 0 || durationTicks <= 0) {
            if (this.cosmeticMask !== 0) {
                this.cosmeticMask = 0;
                this.cosmeticMaskUntil = 0;
                this.recomputeSummary(nowTick);
            }
            return;
        }
        this.cosmeticMask = mask;
        this.cosmeticMaskUntil = nowTick + durationTicks;
        this.recomputeSummary(nowTick);
    }

    /**
     * Clear all buffs and debuffs listed in docs/plan/02-combat.md's status effect table (used by Sandbox `ct_clear`),
     * while preserving passive accumulators such as Ammit's accumulated `permanentDefensePoints`.
     */
    public clearStatusEffectsOnly(nowTick: number, keepFrenzy = false): void {
        this.stealthUntil = 0;
        this.stealthPermanent = false;
        this.permanentSpeedBonus = 0;
        this.cosmeticMask = 0;
        this.cosmeticMaskUntil = 0;
        this.invisibilityUntil = 0;
        this.phaseUntil = this.phasedOutUntil = 0;
        this.shieldbreakerUntil = 0;
        this.hunterStacks = 0;
        if (!keepFrenzy) this.frenzyStacks = this.frenzyUntil = 0;
        this.speedEntries.length = 0;
        this.damageBoostEntries.length = 0;
        this.defenseEntries.length = 0;
        this.clearDebuffsInternal();
        for (const key of Object.keys(this.immunityUntil) as EffectId[]) {
            delete this.immunityUntil[key];
        }
        this.detailVersion++;
        this.recomputeSummary(nowTick);
    }

    /** Clear all effects, passive permanent defense points, and immunity windows (used on hot-swap / full reset). */
    public clearAll(nowTick: number, keepFrenzy = false): void {
        this.permanentDefensePoints = 0;
        this.hunterMaxOverride = 0;
        this.rustResistance = 0;
        this.clearStatusEffectsOnly(nowTick, keepFrenzy);
    }

    /** Cleanse all debuffs, movement debuffs (`slow`, `freeze`, `lockdown`), or `slow`+`freeze` only. */
    public cleanseDebuffs(nowTick: number, mode: "all" | "movement" | "slow" = "all"): boolean {
        let changed = false;
        if (mode === "all") {
            changed = this.clearDebuffsInternal();
            this.hooks.onPhaseEntered?.(nowTick);
        } else {
            if (this.slowEntries.length > 0 || this.frozenUntil > 0 || this.freezePoints > 0) {
                this.slowEntries.length = 0;
                this.frozenUntil = 0;
                this.freezePoints = 0;
                changed = true;
            }
            if (mode === "movement" && this.lockdownUntil > 0) {
                this.lockdownUntil = 0;
                changed = true;
            }
        }
        if (changed) {
            this.detailVersion++;
            this.recomputeSummary(nowTick);
        }
        return changed;
    }

    /** Drain per-tick immunity events (called once per tick after cameras broadcast 0x0D). */
    public clearTickImmuneEvents(): void {
        this.tickImmuneEvents.length = 0;
    }

    /** Build detailed self-effect list for Effects (0x0D) packet. */
    public getSelfWireDetails(nowTick: number): SelfEffectWireDetail[] {
        const list: SelfEffectWireDetail[] = [];
        const mask = this.summary.activeMask;
        if (mask === 0) return list;

        for (let i = 0; i < EFFECTS.length; i++) {
            const id = EFFECTS[i].id;
            if ((mask & (1 << i)) === 0) continue;

            if (id === "stealth" && this.stealthPermanent) {
                list.push({
                    effectIndex: i,
                    effectId: id,
                    remainingMs: 0,
                    stacks: 1,
                    detailFlags: EFFECT_DETAIL_FLAG_PERMANENT,
                });
                continue;
            }

            if (id === "speed" && this.permanentSpeedBonus > 0 && this.speedEntries.length === 0) {
                list.push({
                    effectIndex: i,
                    effectId: id,
                    remainingMs: 0,
                    stacks: 1,
                    detailFlags: EFFECT_DETAIL_FLAG_PERMANENT,
                });
                continue;
            }

            if (id === "hunter") {
                list.push({
                    effectIndex: i,
                    effectId: id,
                    remainingMs: 0,
                    stacks: this.hunterStacks,
                    detailFlags: EFFECT_DETAIL_FLAG_PERMANENT,
                });
                continue;
            }

            if (id === "defense" && this.permanentDefensePoints > 0) {
                const remTicks = this.getRemainingTicks("defense", nowTick);
                const permStacks = Math.min(255, Math.max(1, Math.round(this.permanentDefensePoints)));
                const isPermanentOnly = this.defenseEntries.length === 0;
                list.push({
                    effectIndex: i,
                    effectId: id,
                    remainingMs: isPermanentOnly ? 0 : Math.max(0, Math.ceil(remTicks * (1000 / EFFECT_TICKS_PER_SEC))),
                    stacks: permStacks,
                    detailFlags: isPermanentOnly ? EFFECT_DETAIL_FLAG_PERMANENT : 0,
                });
                continue;
            }

            if (id === "freeze") {
                const isFrozen = this.frozenUntil > nowTick;
                const remainingMs = isFrozen ? Math.max(0, Math.ceil((this.frozenUntil - nowTick) * (1000 / EFFECT_TICKS_PER_SEC))) : 0;
                const stacks = isFrozen ? FREEZE_MAX_POINTS : Math.min(FREEZE_MAX_POINTS, Math.max(1, Math.ceil(this.freezePoints)));
                list.push({
                    effectIndex: i,
                    effectId: id,
                    remainingMs,
                    stacks,
                    detailFlags: isFrozen ? EFFECT_DETAIL_FLAG_FROZEN : 0,
                });
                continue;
            }

            if (id === "poison") {
                const remTicks = this.getRemainingTicks("poison", nowTick);
                list.push({
                    effectIndex: i,
                    effectId: id,
                    remainingMs: Math.max(0, Math.ceil(remTicks * (1000 / EFFECT_TICKS_PER_SEC))),
                    stacks: Math.min(255, this.poisonStacks.length),
                    detailFlags: 0,
                });
                continue;
            }

            const remTicks = this.getRemainingTicks(id, nowTick);
            list.push({
                effectIndex: i,
                effectId: id,
                remainingMs: Math.max(0, Math.ceil(remTicks * (1000 / EFFECT_TICKS_PER_SEC))),
                stacks: id === "frenzy" ? this.frenzyStacks : id === "cracked" ? this.cracks?.stacks ?? 1 : 1,
                detailFlags: 0,
            });
        }
        return list;
    }

    /** Estimate remaining poison using current vulnerability and armor, before elemental resistance. */
    public getPendingPoisonDamage(): number {
        if (this.poisonStacks.length === 0) return 0;
        const playerScale = this.target?.isPveDefenseTarget() ? defenseMultiplier(this.target.getEffectiveDefensePoints()) : 1;
        let raw = 0;
        for (let i = 0; i < this.poisonStacks.length; i++) {
            const s = this.poisonStacks[i];
            if (s.ticksRemaining > 0 && s.damagePerTick > 0) {
                raw += s.damagePerTick * s.ticksRemaining * (s.isPlayerSource ? playerScale : 1);
            }
        }
        if (raw <= 0) return 0;
        const vuln = Number.isFinite(this.summary.vulnerability) ? Math.max(0, this.summary.vulnerability) : 0;
        const vulnMul = 1 + vuln;
        return raw * vulnMul;
    }

    /** Effective total defense points: (base + active defense buffs) × max(0, 1 - crack reduction), uncapped. */
    public getTotalDefensePoints(baseDefensePoints: number): number {
        const base = Number.isFinite(baseDefensePoints) ? Math.max(0, baseDefensePoints) : 0;
        const bonus = Number.isFinite(this.summary.bonusDefensePoints) ? Math.max(0, this.summary.bonusDefensePoints) : 0;
        const total = base + bonus;
        const reduction = Number.isFinite(this.summary.defensePointReduction) ? Math.max(0, this.summary.defensePointReduction) : 0;
        const effective = total * Math.max(0, 1 - reduction);
        return Number.isFinite(effective) ? effective : 0;
    }

    /** Remove and return active ember marks when the host entity is killed. */
    public consumeEmbers(nowTick: number): EmberMark[] | null {
        const list = this.emberEntries;
        if (!list?.length) return null;
        this.emberEntries = undefined;
        const active = list.filter(e => e.untilTick > nowTick);
        this.detailVersion++;
        this.recomputeSummary(nowTick);
        return active.length ? active : null;
    }

    /** Removing a field must not clear a second tower's effect or a relay's silence. */
    public leaveField(id: "jammed" | "silence", sourceKey: string, nowTick: number) {
        const list = id === "jammed" ? this.jammedEntries : this.silenceEntries;
        if (!list) return;
        const i = list.findIndex(e => e.sourceKey === sourceKey);
        if (i < 0) return;
        list.splice(i, 1);
        this.detailVersion++;
        this.recomputeSummary(nowTick);
    }

    private clearDebuffsInternal(): boolean {
        const hadAny =
            !!this.cracks ||
            !!this.emberEntries?.length ||
            this.jammed || !!this.silenceEntries?.length ||
            this.empUntil > 0 ||
            this.blindUntil > 0 ||
            this.levitateUntil > 0 ||
            this.lockdownUntil > 0 ||
            this.frostbiteUntil > 0 ||
            this.frozenUntil > 0 ||
            this.freezePoints > 0 ||
            this.suppressionEntries.length > 0 ||
            this.slowEntries.length > 0 ||
            this.rustEntries.length > 0 ||
            this.trackEntries.length > 0 ||
            this.deathmarkEntries.length > 0 ||
            this.elemVulnEntries.length > 0 ||
            this.poisonStacks.length > 0;

        this.empUntil = 0;
        this.blindUntil = 0;
        this.levitateUntil = 0;
        this.lockdownUntil = 0;
        this.frostbiteUntil = 0;
        this.frozenUntil = 0;
        this.freezePoints = 0;
        this.suppressionEntries.length = 0;
        this.slowEntries.length = 0;
        this.rustEntries.length = 0;
        this.jammedEntries = this.silenceEntries = undefined;
        this.cracks = undefined;
        this.emberEntries = undefined;
        this.trackEntries.length = 0;
        this.deathmarkEntries.length = 0;
        this.elemVulnEntries.length = 0;
        this.poisonStacks.length = 0;
        this.poisonByMergeKey?.clear();
        this.pendingPoisonTenths = 0;
        return hadAny;
    }

    public deathmarkUntil(sourceKey: string): number {
        return this.deathmarkEntries.find(entry => entry.sourceKey === sourceKey)?.untilTick ?? 0;
    }

    private upsertMagnitudeEntry(list: MagnitudeEntry[], amount: number, untilTick: number, sourceKey?: string): void {
        if (sourceKey) {
            const existing = list.find((e) => e.sourceKey === sourceKey);
            if (existing) {
                existing.amount = amount;
                existing.untilTick = Math.max(existing.untilTick, untilTick);
                return;
            }
        }
        list.push({ sourceKey, amount, untilTick });
    }

    private pruneEntries(list: MagnitudeEntry[], nowTick: number): boolean {
        let removed = false;
        for (let i = list.length - 1; i >= 0; i--) {
            if (nowTick >= list[i].untilTick) {
                list.splice(i, 1);
                removed = true;
            }
        }
        return removed;
    }

    private maxEntryAmount(list: readonly MagnitudeEntry[]): number {
        let m = 0;
        for (let i = 0; i < list.length; i++) {
            if (list[i].amount > m) m = list[i].amount;
        }
        return m;
    }

    private sumEntryAmount(list: readonly MagnitudeEntry[]): number {
        let s = 0;
        for (let i = 0; i < list.length; i++) {
            s += list[i].amount;
        }
        return s;
    }

    private maxEntryRemaining(list: readonly MagnitudeEntry[], nowTick: number): number {
        let m = 0;
        for (let i = 0; i < list.length; i++) {
            const r = list[i].untilTick - nowTick;
            if (r > m) m = r;
        }
        return m;
    }

    private updatePendingPoisonTenths(): void {
        if (this.poisonStacks.length === 0) {
            this.pendingPoisonTenths = 0;
            return;
        }
        this.pendingPoisonTenths = Math.max(0, Math.round(this.getPendingPoisonDamage() * 10));
    }

    private fellowship = 0;
    public setFellowship(share: number, tick: number) {
        const safeShare = Number.isFinite(share) ? Math.max(0, share) : 0;
        if (this.fellowship === safeShare) return;
        this.fellowship = safeShare;
        this.recomputeSummary(tick);
    }

    private polymorphed = false;
    public setPolymorphed(on: boolean, nowTick: number) {
        this.polymorphed = on;
        this.recomputeSummary(nowTick);
    }

    private pacified = false;
    public setPacified(on: boolean, nowTick: number): void {
        if (on === this.pacified) return;
        this.pacified = on;
        this.recomputeSummary(nowTick);
    }

    private recomputeSummary(nowTick: number): void {
        const isStealthed = this.stealthPermanent || this.stealthUntil > nowTick;
        const isOpticallyInvisible = this.invisibilityUntil > nowTick;
        const isPhased = this.phaseUntil > nowTick;
        const hasShieldbreaker = this.shieldbreakerUntil > nowTick;
        const isEmp = this.empUntil > nowTick;
        const isBlinded = this.blindUntil > nowTick;
        const isLevitating = this.levitateUntil > nowTick;
        const isLockedDown = this.lockdownUntil > nowTick;
        const cannotImmuneFreeze = this.frostbiteUntil > nowTick;
        const isFrozen = this.frozenUntil > nowTick;
        const hasFreeze = isFrozen || this.freezePoints > 0;

        const maxSpeed = Math.max(this.maxEntryAmount(this.speedEntries), this.permanentSpeedBonus);
        const speedBonus = maxSpeed + this.hunterStacks * HUNTER_SPEED_PER_STACK;

        const freezeSlow = isFrozen ? FREEZE_FROZEN_SLOW : this.freezePoints * FREEZE_SLOW_PER_POINT;
        const net = this.slowEntries.find(e => e.sourceKey === "net")?.amount ?? 0;
        const slowPenalty = Math.min(SLOW_REDUCTION_MAX, Math.max(net, this.sumEntryAmount(this.slowEntries) - net + freezeSlow));
        const speedMul = (1 + speedBonus) * (1 - slowPenalty);

        const rawDamageBoost = this.sumEntryAmount(this.damageBoostEntries) + this.hunterStacks * HUNTER_DAMAGE_PER_STACK + this.fellowship;
        const damageBoost = Number.isFinite(rawDamageBoost) ? Math.max(0, rawDamageBoost) : 0;
        const suppression = this.maxEntryAmount(this.suppressionEntries);
        const rawBonusDp = this.sumEntryAmount(this.defenseEntries) + this.permanentDefensePoints;
        const bonusDefensePoints = Number.isFinite(rawBonusDp) ? Math.max(0, rawBonusDp) : 0;
        const activeCracks = this.cracks && this.cracks.until > nowTick ? this.cracks : undefined;
        const defensePointReduction = activeCracks?.dpReduction ?? 0;

        const rawVuln =
            (nowTick < this.offBalanceUntil ? this.offBalance : 0) +
            this.maxEntryAmount(this.trackEntries) +
            this.maxEntryAmount(this.deathmarkEntries) +
            (isFrozen ? FREEZE_FROZEN_VULNERABILITY : 0);
        const vulnerability = Number.isFinite(rawVuln) ? Math.max(0, rawVuln) : 0;
        const rawElemVuln = this.maxEntryAmount(this.elemVulnEntries);
        const elementalVulnerability = Number.isFinite(rawElemVuln) ? Math.max(0, rawElemVuln) : 0;

        const rustPenalty = Math.min(
            RUST_REDUCTION_MAX,
            this.sumEntryAmount(this.rustEntries) * Math.max(0, 1 - this.rustResistance),
        );
        const regenMul = Math.max(0, 1 - rustPenalty);

        let activeMask = 0;
        if (isStealthed) activeMask |= EFFECT_BIT_BY_ID.stealth;
        if (isOpticallyInvisible) activeMask |= EFFECT_BIT_BY_ID.invisibility;
        if (this.speedEntries.length > 0 || this.permanentSpeedBonus > 0) activeMask |= EFFECT_BIT_BY_ID.speed;
        if (this.damageBoostEntries.length > 0) activeMask |= EFFECT_BIT_BY_ID.damage_boost;
        if (this.defenseEntries.length > 0 || this.permanentDefensePoints > 0) activeMask |= EFFECT_BIT_BY_ID.defense;
        if (isPhased) activeMask |= EFFECT_BIT_BY_ID.phase;
        if (hasShieldbreaker) activeMask |= EFFECT_BIT_BY_ID.shieldbreaker;
        if (this.hunterStacks > 0) activeMask |= EFFECT_BIT_BY_ID.hunter;
        if (this.frenzyStacks > 0) activeMask |= EFFECT_BIT_BY_ID.frenzy;
        if (isBlinded) activeMask |= EFFECT_BIT_BY_ID.blind;
        if (isLevitating) activeMask |= EFFECT_BIT_BY_ID.levitate;
        if (isLockedDown) activeMask |= EFFECT_BIT_BY_ID.lockdown;
        if (this.suppressionEntries.length > 0) activeMask |= EFFECT_BIT_BY_ID.suppression;
        if (isEmp) activeMask |= EFFECT_BIT_BY_ID.emp;
        if (this.jammed) activeMask |= EFFECT_BIT_BY_ID.jammed;
        if (activeCracks) activeMask |= EFFECT_BIT_BY_ID.cracked;
        if (this.emberEntries?.length) activeMask |= EFFECT_BIT_BY_ID.ember;
        if (this.silenceEntries?.length) activeMask |= EFFECT_BIT_BY_ID.silence;
        if (this.slowEntries.length > 0) activeMask |= EFFECT_BIT_BY_ID.slow;
        if (hasFreeze) activeMask |= EFFECT_BIT_BY_ID.freeze;
        if (this.rustEntries.length > 0) activeMask |= EFFECT_BIT_BY_ID.rust;
        if (this.poisonStacks.length > 0) activeMask |= EFFECT_BIT_BY_ID.poison;
        if (this.trackEntries.length > 0) activeMask |= EFFECT_BIT_BY_ID.track;
        if (this.deathmarkEntries.length > 0) activeMask |= EFFECT_BIT_BY_ID.deathmark;
        if (this.elemVulnEntries.length > 0) activeMask |= EFFECT_BIT_BY_ID.elem_vuln;
        if (cannotImmuneFreeze) activeMask |= EFFECT_BIT_BY_ID.frostbite;
        if (this.cosmeticMask !== 0 && this.cosmeticMaskUntil > nowTick) {
            activeMask |= this.cosmeticMask;
        }

        this.lastReportedFreezeInt = Math.ceil(this.freezePoints);

        this.summary = {
            activeMask,
            speedBonus,
            slowPenalty,
            speedMul,
            damageBoost,
            suppression,
            bonusDefensePoints,
            defensePointReduction,
            hardnessReduction: activeCracks?.hardnessReduction ?? 0,
            vulnerability,
            elementalVulnerability,
            cannotImmuneFreeze,
            rustPenalty,
            regenMul,
            canMove: !isLockedDown && !isLevitating,
            canFire: !isLevitating && !this.pacified && !this.phasedOut(nowTick) && !this.polymorphed,
            canUseActiveSkill: !isLevitating && !isEmp && !this.pacified && !this.silenceEntries?.length,
            isPacified: this.pacified,
            canTriggerPassives: !isEmp,
            canRegenShieldOrForcefield: !isEmp,
            forceCancelToggleSkill: isEmp,
            isPhased,
            hasShieldbreaker,
            isStealthed,
            isOpticallyInvisible,
            isBlinded,
            isLevitating,
            isLockedDown,
            isFrozen,
            freezePoints: this.freezePoints,
            hunterStacks: this.hunterStacks,
            frenzyStacks: this.frenzyStacks,
            poisonStacks: this.poisonStacks.length,
        };

        this.hasTimedOrDynamicState =
            !!this.cracks ||
            !!this.emberEntries?.length ||
            this.jammed || !!this.silenceEntries?.length ||
            this.offBalanceUntil > 0 ||
            this.frenzyUntil > 0 ||
            this.stealthUntil > 0 ||
            this.cosmeticMask !== 0 ||
            this.invisibilityUntil > 0 ||
            this.phaseUntil > 0 ||
            this.shieldbreakerUntil > 0 ||
            this.empUntil > 0 ||
            this.blindUntil > 0 ||
            this.levitateUntil > 0 ||
            this.lockdownUntil > 0 ||
            this.frostbiteUntil > 0 ||
            this.frozenUntil > 0 ||
            this.freezePoints > 0 ||
            this.speedEntries.length > 0 ||
            this.damageBoostEntries.length > 0 ||
            this.defenseEntries.length > 0 ||
            this.suppressionEntries.length > 0 ||
            this.slowEntries.length > 0 ||
            this.rustEntries.length > 0 ||
            this.trackEntries.length > 0 ||
            this.deathmarkEntries.length > 0 ||
            this.elemVulnEntries.length > 0 ||
            this.poisonStacks.length > 0;

        this.updatePendingPoisonTenths();
    }
}
