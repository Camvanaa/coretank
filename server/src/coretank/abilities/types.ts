import type {
    AbilityActivePhaseValue,
    AbilityPassiveStatusValue,
    ActiveSkillDef,
    CoreId,
    PassiveSkillDef,
    SkillTriggerKind,
    CooldownStartRule,
    TetherKindValue,
    VisualEventKindValue,
} from "../../../../shared/src";
import type TankBody from "../../Entity/Tank/TankBody";
import type LivingEntity from "../../Entity/Live";
import type { CombatActorRef, KillAttribution } from "../damage";

/** Edge-sampled ability input consumed once per server tick. */
export interface AbilityInputEdges {
    /** True if InputFlags.ability had a 0 -> 1 rising edge since last tick. */
    readonly pressed: boolean;
    /** True if InputFlags.ability had a 1 -> 0 falling edge since last tick. */
    readonly released: boolean;
    /** Instantaneous held state of InputFlags.ability at end of sample window. */
    readonly held: boolean;
    /** Latest aim world coordinates. */
    readonly aimX: number;
    readonly aimY: number;
}

/** One-shot world visual effect broadcast via S->C VisualEvent (0x10). */
export interface VisualEventData {
    readonly kind: VisualEventKindValue;
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    /** 24-bit RGB color (e.g. 0x3ee68a). */
    readonly color: number;
    readonly durationMs: number;
    /** The far end, for what goes from one point to another (`VISUAL_EVENTS_WITH_END`). */
    readonly to?: { readonly x: number; readonly y: number };
}

/** Persistent entity-to-entity beam tracked on GameServer and synced per viewer via S->C TetherState (0x11). */
export interface ActiveTether {
    readonly id: number;
    readonly kind: TetherKindValue;
    readonly source: LivingEntity;
    readonly target: LivingEntity;
    onTargetTravel?(): void;
    /** 24-bit RGB color (e.g. 0xc278ff for Leech Repulse). */
    readonly color: number;
}

/** Snapshot encoded into S->C AbilityState (0x0C). */
export interface AbilityWireState {
    readonly coreId: CoreId | null;
    readonly activePhase: AbilityActivePhaseValue;
    readonly activeFlags: number;
    readonly cooldownRemainingMs: number;
    readonly cooldownTotalMs: number;
    readonly charges: number;
    readonly maxCharges: number;
    readonly activeRemainingMs: number;
    readonly activeTotalMs: number;
    readonly holdProgressPermille: number;
    readonly holdMaxMs: number;
    readonly passiveStatus: AbilityPassiveStatusValue;
    readonly passiveFlags: number;
    readonly passiveCooldownRemainingMs: number;
    readonly passiveCooldownTotalMs: number;
    readonly passiveCharges: number;
    readonly passiveMaxCharges: number;
    readonly passiveTriggerCount: number;
}

/** Configuration driving AbilityController's trigger, hold, cooldown, and charge state machine. */
export interface ActiveSkillConfig {
    readonly trigger: SkillTriggerKind;
    readonly cooldownSec: number;
    readonly cooldownStarts: CooldownStartRule;
    /** Maximum hold time before automatic release (defaults to 1.5s = ABILITY_HOLD_MAX_SEC). */
    readonly holdMaxSec?: number;
    /** Number of charges for trigger="charges" (defaults to 2). */
    readonly maxCharges?: number;
    /** Number of recasts allowed per activation for *_recast triggers (defaults to 1). */
    readonly maxRecasts?: number;
}

/** Result returned from ActiveAbilityHandler.onActivate. */
export interface ActiveActivateResult {
    /** Return false if cast preconditions failed (no cooldown spent, spawn protection kept). */
    readonly started: boolean;
    /** Duration in ticks while active (0 = instant cast; null = indefinite until ctx.endActive()). */
    readonly durationTicks?: number | null;
    /** Optional override for whether recast is available during this activation. */
    readonly allowRecast?: boolean;
}

/** Result returned from ActiveAbilityHandler.onRecast. */
export interface ActiveRecastResult {
    /** Return false if recast preconditions failed (keeps recast available). */
    readonly consumed: boolean;
    /** If true, end the active phase immediately and start cooldown (if applicable). */
    readonly endActive?: boolean;
    /** Optional new remaining active ticks (e.g. Phantom keeps buffs for 1s after blink). */
    readonly remainingTicks?: number;
}

/** Context passed to ActiveAbilityHandler callbacks. */
export interface ActiveAbilityContext {
    readonly tank: TankBody;
    readonly tick: number;
    readonly aimX: number;
    readonly aimY: number;
    /** 0..1 hold progress when activated via hold / hold_recast (0 for press/toggle/charges). */
    readonly holdProgress: number;
    /** Exact server ticks held prior to release (0 for instant/non-hold casts; `holdTicks / 25` = exact seconds). */
    readonly holdTicks: number;
    /** Force-end the current active phase early (e.g. all Tick pods destroyed). */
    endActive(reason?: "manual" | "destroyed" | "recast"): void;
    /** Start or update the active phase countdown timer (e.g. Bagliore beacon 20s timer starts on landing). */
    setActiveTimer(remainingTicks: number, totalTicks?: number): void;
    /** Refund a fraction (0..1) of the active cooldown (e.g. Pathfinder failed lock). */
    refundCooldown(ratio: number): void;
    /** Emit a one-shot VisualEvent (0x10) to viewers in range. */
    emitVisual(event: VisualEventData): void;
}

/** Active skill damage-taken payload (fires while Active even under EMP). */
export interface ActiveDamagedEvent {
    /** Actual HP deducted from this tank (post-DP, post-Forcefield). */
    readonly amount: number;
    /** Damage after Steps 1–2 (attacker mult & target vulnerability), before Steps 3–4 (DP & Forcefield). */
    readonly preMitigationDamage: number;
    readonly source: LivingEntity | null;
    readonly sourceActor: CombatActorRef | null;
    readonly isPoison: boolean;
    readonly isSkill: boolean;
    readonly isReflected: boolean;
    readonly tick: number;
}

/** Per-core active ability implementation plugged into AbilityController. */
export interface ActiveAbilityHandler {
    readonly config: ActiveSkillConfig;
    onSetup?(tank: TankBody): void;
    onCleanup?(tank: TankBody): void;
    onHoldStart?(ctx: ActiveAbilityContext): void;
    onHoldTick?(ctx: ActiveAbilityContext, holdTicks: number, holdProgress: number): void;
    onHoldCancel?(ctx: ActiveAbilityContext): void;
    onActivate?(ctx: ActiveAbilityContext): ActiveActivateResult;
    onActiveTick?(ctx: ActiveAbilityContext, elapsedTicks: number): void;
    onActiveDamaged?(ctx: ActiveAbilityContext, event: ActiveDamagedEvent): void;
    /** Optional dynamic recast gate while Active (e.g. Bagliore beacon cannot be blinked to while still in flight). */
    canRecast?(): boolean;
    onRecast?(ctx: ActiveAbilityContext): ActiveRecastResult;
    onActiveEnd?(ctx: ActiveAbilityContext, reason: "expired" | "recast" | "destroyed" | "manual" | "death"): void;
    onToggle?(ctx: ActiveAbilityContext, nextToggled: boolean, forcedByEmp: boolean): boolean | void;
}

/** Passive damage taken event payload. */
export interface PassiveDamagedEvent {
    readonly amount: number;
    readonly source: LivingEntity | null;
    readonly sourceActor: CombatActorRef | null;
    readonly isPoison: boolean;
    readonly tick: number;
}

/** Passive damage dealt event payload. */
export interface PassiveDealDamageEvent {
    readonly victim: LivingEntity;
    /** Actual HP deducted from victim (capped at victim's pre-hit HP). */
    readonly amount: number;
    /** Direct damage-dealing entity (e.g. Bullet, Drone, TankBody, SkillProjectile, or null). */
    readonly source: LivingEntity | null;
    readonly isWeapon: boolean;
    readonly isSkill: boolean;
    readonly isPoison: boolean;
    readonly tick: number;
}

/** Passive kill event payload. */
export interface PassiveKillEvent {
    readonly victim: LivingEntity;
    readonly attribution: KillAttribution;
    readonly tick: number;
}

/** Passive death event payload. */
export interface PassiveDeathEvent {
    readonly killer: LivingEntity | null;
    readonly attribution: KillAttribution;
    readonly tick: number;
}

/** Mutable passive state channel exposed to PassiveAbilityHandler so AbilityState (0x0C) stays synced. */
export interface PassiveControllerView {
    readonly tank: TankBody;
    readonly tick: number;
    readonly empSuppressed: boolean;
    /** True while Sandbox `ct_nocd` is active on the owning tank. */
    readonly noCooldown: boolean;
    /** Current phase of the tank's active ability (e.g. Mars back turret fires only when Ready). */
    readonly activePhase: AbilityActivePhaseValue;
    setStatus(status: AbilityPassiveStatusValue): void;
    setTimer(remainingTicks: number, totalTicks: number): void;
    setCharges(charges: number, maxCharges: number): void;
    /** Increment trigger counter so the client's passive indicator flashes. */
    markTriggered(): void;
    emitVisual(event: VisualEventData): void;
}

/** Per-core passive ability implementation plugged into PassiveController. */
export interface PassiveAbilityHandler {
    onSetup?(view: PassiveControllerView): void;
    onCleanup?(tank: TankBody): void;
    onTick?(view: PassiveControllerView): void;
    /** Synchronous hook invoked from TankBody.onWeaponFired() (receives empSuppressed; runs before projectile spawns/hits). */
    onWeaponFired?(view: PassiveControllerView): void;
    onDamaged?(view: PassiveControllerView, event: PassiveDamagedEvent): void;
    onDealDamage?(view: PassiveControllerView, event: PassiveDealDamageEvent): void;
    onKill?(view: PassiveControllerView, event: PassiveKillEvent): void;
    onDeath?(view: PassiveControllerView, event: PassiveDeathEvent): void;
    /** Optional hook invoked when Sandbox `ct_nocd` is enabled to clear passive cooldowns/restore charges immediately. */
    onResetCooldown?(view: PassiveControllerView): void;
}

/** Optional per-core combat modifier callbacks attached to `TankBody.activeKitHooks` / `passiveKitHooks`. */
export interface KitCombatHooks {
    /** Fractional reload rate bonus (e.g. 0.18 = +18% reload rate). */
    reloadBonus?: (weaponIndex: number, tick: number) => number;
    /** Recoil scale multiplier (1 = normal, 0 = zero recoil, 0.4 = -60% recoil). */
    recoilScale?: (tick: number) => number;
    /** Bullet speed scale multiplier (1 = normal, 1.22 = +22% bullet speed). */
    bulletSpeedScale?: (tick: number) => number;
    /** Additive move speed scale delta (e.g. -0.60 in Siege Mode, +0.10 while mobile). */
    moveSpeedDelta?: (tick: number) => number;
    /** Whether Slow and Lockdown movement penalties are ignored while active (e.g. Shell T1, Condor active, Siren T4). */
    ignoreSlow?: (tick: number) => boolean;
    ignoreLockdown?: (tick: number) => boolean;
    /** Bonus elemental pierce fraction (e.g. +0.18). */
    elementalPierceBonus?: (tick: number) => number;
    /** Bonus physical crit chance against `target` (e.g. +0.15). */
    bonusCritChance?: (target: LivingEntity | undefined, tick: number) => number;
    /** Additive damage boost against `target` (for weapons or summons). */
    damageBonusAgainst?: (target: LivingEntity, source: LivingEntity, tick: number) => number;
    /** Independent extra vulnerability on `target` (multiplies `(1 + vuln) * (1 + extraVuln)`). */
    extraVulnAgainst?: (target: LivingEntity, source: LivingEntity, tick: number) => number;
    /** Fractional Defense Points ignored on `target` in [0, 0.9] for attacks. */
    armorIgnoreAgainst?: (target: LivingEntity, isWeapon: boolean, tick: number) => number;
    /** Fractional Mob Hardness ignored on `target` in [0, 0.9] for physical weapon attacks. */
    hardnessIgnoreAgainst?: (target: LivingEntity, isWeapon: boolean, tick: number) => number;
    /** Pre-hull damage interceptor (used by Mauler Delayed Meltdown & Siren Reflector). */
    beforeHullDamage?: (
        amount: number,
        source: LivingEntity | null,
        actor: CombatActorRef | null,
        isDotLike: boolean,
        executed: boolean,
        tick: number,
    ) => number;
    /** Notification whenever a real kill OR Body Count virtual kill triggers. */
    onKillOrBodyCount?: (tick: number) => void;
    /** Notification whenever this tank triggers an elemental reaction or lands an elemental hit. */
    onElementTriggered?: (target: LivingEntity, tick: number) => void;
}

/**
 * CoreKit bundles a core's active and passive implementations.
 * Each of the 19 cores registers one CoreKit factory in `kits/index.ts`.
 */
export interface CoreKit {
    readonly coreId: CoreId;
    createActive(def: ActiveSkillDef, tank?: TankBody): ActiveAbilityHandler;
    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler;
}
