import {
    ABILITY_HOLD_MAX_MS,
    ABILITY_HOLD_MAX_SEC,
    AbilityActiveFlags,
    AbilityActivePhase,
    type AbilityActivePhaseValue,
    type CoreId,
} from "../../../../shared/src";
import { tps as SERVER_TPS } from "../../config";
import type TankBody from "../../Entity/Tank/TankBody";
import type {
    AbilityInputEdges,
    ActiveAbilityContext,
    ActiveAbilityHandler,
    ActiveDamagedEvent,
    VisualEventData,
} from "./types";

const MS_PER_TICK = 1000 / SERVER_TPS;
/** Hold threshold separating quick Recast tap from Redeploy hold when an on_deploy hold_recast cooldown finishes early. */
const ACTIVE_REDEPLOY_HOLD_TICKS = Math.max(1, Math.round(0.24 * SERVER_TPS));

function secToTicks(sec: number): number {
    if (!Number.isFinite(sec) || sec <= 0) return 0;
    return Math.round(sec * SERVER_TPS);
}

/**
 * Active skill state machine shared by all CoreTank cores.
 *
 * Supports every trigger type defined in docs/plan/04-cores.md:
 * - press
 * - hold (auto-releases at 1.5s / holdMaxSec)
 * - press_recast
 * - hold_recast
 * - toggle (forced back to default form on EMP)
 * - charges (independent sequential charge recharge)
 *
 * Also enforces:
 * - EMP / Levitate / Dead gating (active effects already running finish normally,
 *   while new activations, holds, recasts, and toggles are blocked)
 * - Cooldown start semantics (on_end, on_deploy, on_all_destroyed, on_recast_or_expire)
 * - Spawn protection termination on successful skill cast
 * - Discrete stateVersion tracking for change-only S->C AbilityState (0x0C) sync
 */
/** What is left of a cooldown, in milliseconds, and the charges that are there. */
export interface AbilityRest {
    readonly core: CoreId | null;
    readonly ms: number;
    readonly charges: number;
}

export class AbilityController {
    private tank: TankBody;
    private coreId: CoreId | null = null;
    private handler: ActiveAbilityHandler | null = null;

    private phase: AbilityActivePhaseValue = AbilityActivePhase.Unavailable;
    private isToggled = false;
    private holdStartTick = 0;
    private holdMaxTicks = Math.ceil(ABILITY_HOLD_MAX_MS / MS_PER_TICK);
    private holdingFromActive = false;
    private pendingActiveHold = false;
    private pendingActivePressTick = 0;
    private activeStartTick = 0;
    private activeEndsTick: number | null = null; // null => indefinite until handler calls endActive()
    private activeTotalTicks = 0;
    private recastsRemaining = 0;

    private cooldownEndsTick = 0;
    private cooldownTotalTicks = 0;

    private charges = 0;
    private maxCharges = 0;
    private nextChargeTick = 0;

    private lastBlocked = false;
    private lastCanRecast = false;
    private lastCanRedeploy = false;
    private pendingCooldownRefundRatio = 0;
    private pendingCooldownTrimTicks = 0;
    private lastAimX = 0;
    private lastAimY = 0;
    private destroyed = false;

    /** Monotonic version incremented whenever wire-visible state transitions occur. */
    public stateVersion = 1;

    /** Successful activations since the core was attached (match log); recasts and toggling off are not uses. */
    public useCount = 0;

    public constructor(tank: TankBody) {
        this.tank = tank;
    }

    public get activePhase(): AbilityActivePhaseValue {
        return this.phase;
    }

    public get toggled(): boolean {
        return this.isToggled;
    }

    public get isImplemented(): boolean {
        return this.handler !== null;
    }

    /** Attach a core's active ability handler (or null for an unimplemented core). */
    public attach(coreId: CoreId | null, handler: ActiveAbilityHandler | null): void {
        this.detach();
        this.coreId = coreId;
        this.handler = handler;
        this.destroyed = false;
        this.useCount = 0;
        this.isToggled = false;
        this.holdStartTick = 0;
        this.holdingFromActive = false;
        this.pendingActiveHold = false;
        this.pendingActivePressTick = 0;
        this.activeStartTick = 0;
        this.activeEndsTick = null;
        this.activeTotalTicks = 0;
        this.recastsRemaining = 0;
        this.cooldownEndsTick = 0;
        this.cooldownTotalTicks = 0;
        this.nextChargeTick = 0;
        this.pendingCooldownRefundRatio = 0;
        this.pendingCooldownTrimTicks = 0;

        if (!handler) {
            this.phase = AbilityActivePhase.Unavailable;
            this.charges = 0;
            this.maxCharges = 0;
            this.holdMaxTicks = Math.ceil(ABILITY_HOLD_MAX_MS / MS_PER_TICK);
        } else {
            const cfg = handler.config;
            const holdSec = cfg.holdMaxSec ?? ABILITY_HOLD_MAX_SEC;
            this.holdMaxTicks = Math.max(1, Math.ceil((holdSec * 1000) / MS_PER_TICK));
            if (cfg.trigger === "charges") {
                this.maxCharges = Math.max(1, Math.floor(cfg.maxCharges ?? 2));
                this.charges = this.maxCharges;
            } else {
                this.maxCharges = 0;
                this.charges = 0;
            }
            this.phase = AbilityActivePhase.Ready;
            handler.onSetup?.(this.tank);
        }

        this.lastBlocked = !this.canUseActive();
        this.lastCanRecast = false;
        this.lastCanRedeploy = false;
        this.bumpVersion();
    }

    /** The same skill with other values. It takes over when the skill is ready, so nothing that runs is lost. */
    public replace(handler: ActiveAbilityHandler): void {
        this.next = handler;
    }

    private next: ActiveAbilityHandler | null = null;

    /** Clean up handler state when replacing loadout or destroying tank. */
    public detach(): void {
        this.next = null;
        if (this.handler) {
            this.handler.onCleanup?.(this.tank);
            this.handler = null;
        }
        this.phase = AbilityActivePhase.Unavailable;
    }

    /**
     * Immediately clear active cooldowns and refill charges (used by Sandbox `ct_nocd`),
     * leaving any currently running active duration (`activeEndsTick`) untouched.
     */
    public resetCooldowns(nowTick: number): void {
        if (!this.handler || this.destroyed) return;
        let changed = false;
        if (this.cooldownEndsTick > 0 || this.cooldownTotalTicks > 0 || this.pendingCooldownTrimTicks > 0) {
            this.cooldownEndsTick = 0;
            this.cooldownTotalTicks = 0;
            this.pendingCooldownTrimTicks = 0;
            changed = true;
        }
        if (this.handler.config.trigger === "charges") {
            if (this.charges < this.maxCharges || this.nextChargeTick > 0) {
                this.charges = this.maxCharges;
                this.nextChargeTick = 0;
                changed = true;
            }
        }
        if (this.phase === AbilityActivePhase.Cooldown) {
            this.phase = this.isToggled ? AbilityActivePhase.Toggled : AbilityActivePhase.Ready;
            changed = true;
        }
        if (changed) {
            this.bumpVersion();
        }
        void nowTick;
    }

    /**
     * Trim remaining active skill cooldown (or next charge recharge timer) by `ticks` server ticks.
     * Pass `deferDuringActive = true` only for self-capped kit refunds (e.g. Lynx Ferocity kills)
     * that intentionally bank cooldown trim while an `on_end` active phase is still running; global
     * cooldown-trim perks (such as Deep Spiral's Kinetic Siphon / Voltaic Chain) leave it `false`
     * so they trim only running cooldowns and cannot bank unbounded 0s-CD loops during active phases.
     */
    public trimCooldown(nowTick: number, ticks: number, deferDuringActive = false): void {
        const delta = Math.max(0, Math.round(ticks));
        if (!this.handler || this.destroyed || delta <= 0) return;
        if (this.cooldownEndsTick <= nowTick) {
            if (
                deferDuringActive &&
                this.phase === AbilityActivePhase.Active &&
                this.handler.config.trigger !== "charges" &&
                this.handler.config.cooldownStarts !== "on_deploy"
            ) {
                this.pendingCooldownTrimTicks += delta;
            }
            return;
        }
        const nextRem = Math.max(0, this.cooldownEndsTick - nowTick - delta);
        if (this.handler.config.trigger === "charges") {
            const targetTick = Math.max(1, nowTick + nextRem);
            this.cooldownEndsTick = targetTick;
            if (this.nextChargeTick > 0) this.nextChargeTick = targetTick;
        } else {
            this.cooldownEndsTick = nextRem > 0 ? nowTick + nextRem : 0;
            if (nextRem === 0 && this.phase === AbilityActivePhase.Cooldown) {
                this.cooldownTotalTicks = 0;
                this.phase = this.isToggled ? AbilityActivePhase.Toggled : AbilityActivePhase.Ready;
            }
        }
        this.bumpVersion();
    }

    /** What a skill still has to recover, for a tank that goes on in another zone. One that is running counts as just used. */
    public rest(nowTick: number): AbilityRest {
        const cfg = this.handler?.config;
        const running = this.phase === AbilityActivePhase.Active || this.phase === AbilityActivePhase.Toggled;
        const left = Math.max(this.cooldownEndsTick - nowTick, running && cfg && cfg.trigger !== "charges" ? secToTicks(cfg.cooldownSec) : 0, 0);
        return { core: this.coreId, ms: Math.round(left * MS_PER_TICK), charges: this.charges };
    }

    /** Goes on with `rest` after `awayMs`. Another core's skill has nothing to go on with. */
    public resume({ core, ms, charges }: AbilityRest, awayMs: number, nowTick: number): void {
        const cfg = this.handler?.config;
        if (!cfg || core !== this.coreId) return;
        const full = secToTicks(cfg.cooldownSec), left = Math.ceil((ms - awayMs) / MS_PER_TICK);
        if (cfg.trigger === "charges") {
            if (charges >= this.maxCharges) return;
            // `tick` hands out the charges that have come back meanwhile
            this.charges = Math.max(0, Math.min(this.maxCharges, charges));
            this.nextChargeTick = this.cooldownEndsTick = Math.max(1, nowTick + left);
            this.cooldownTotalTicks = full;
            if (!this.charges) this.phase = AbilityActivePhase.Cooldown;
        } else {
            if (left <= 0) return;
            this.cooldownEndsTick = nowTick + left;
            this.cooldownTotalTicks = Math.max(full, left);
            this.phase = AbilityActivePhase.Cooldown;
        }
        this.bumpVersion();
    }

    /** Called when the owning tank dies so ongoing effects and holds stop immediately. */
    public onOwnerDeath(nowTick: number): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.pendingActiveHold = false;
        if (!this.handler) return;

        if (this.phase === AbilityActivePhase.Holding) {
            const wasActive = this.holdingFromActive;
            this.holdingFromActive = false;
            this.handler.onHoldCancel?.(this.makeContext(nowTick, this.lastAimX, this.lastAimY, 0));
            if (wasActive) {
                this.handler.onActiveEnd?.(this.makeContext(nowTick, this.lastAimX, this.lastAimY, 0), "death");
            }
        } else if (this.phase === AbilityActivePhase.Active) {
            this.handler.onActiveEnd?.(this.makeContext(nowTick, this.lastAimX, this.lastAimY, 0), "death");
        } else if (this.phase === AbilityActivePhase.Toggled && this.isToggled) {
            this.isToggled = false;
            this.handler.onToggle?.(this.makeContext(nowTick, this.lastAimX, this.lastAimY, 0), false, false);
        }

        this.phase = AbilityActivePhase.Unavailable;
        this.activeEndsTick = null;
        this.activeTotalTicks = 0;
        this.recastsRemaining = 0;
        this.pendingCooldownRefundRatio = 0;
        this.pendingCooldownTrimTicks = 0;
        this.bumpVersion();
    }

    /** Hook invoked when the owning tank takes damage while an active skill is running (NOT suppressed by EMP). */
    public onDamaged(event: ActiveDamagedEvent): void {
        if (!this.handler || this.destroyed) return;
        if (this.phase !== AbilityActivePhase.Active && !(this.phase === AbilityActivePhase.Holding && this.holdingFromActive)) {
            return;
        }
        this.handler.onActiveDamaged?.(this.makeContext(event.tick, this.lastAimX, this.lastAimY, 0), event);
    }

    private cancelHold(nowTick: number) {
        this.pendingActiveHold = false;
        if (this.phase !== AbilityActivePhase.Holding) return;
        const wasActive = this.holdingFromActive;
        this.holdingFromActive = false;
        this.phase = wasActive
            ? AbilityActivePhase.Active
            : nowTick < this.cooldownEndsTick
              ? AbilityActivePhase.Cooldown
              : AbilityActivePhase.Ready;
        this.handler?.onHoldCancel?.(this.makeContext(nowTick, this.lastAimX, this.lastAimY, 0));
        this.bumpVersion();
    }

    public onTravel(nowTick: number) {
        this.cancelHold(nowTick);
        if (this.phase !== AbilityActivePhase.Active) return;
        if (this.coreId === "shell") this.finishActive(nowTick, "manual");
        // The beacon and its buffs keep their normal lifetime. Only the return is lost.
        if (this.recastsRemaining && (this.coreId === "phantom" || this.coreId === "bagliore" || this.coreId === "siren" || this.coreId === "scorpion")) {
            this.recastsRemaining = 0;
            this.bumpVersion();
        }
    }

    /** Hook invoked immediately from EffectSet.hooks.onEmpApplied. */
    public onEmpApplied(nowTick: number): void {
        if (!this.handler || this.destroyed) return;
        this.cancelHold(nowTick);

        // Toggle abilities are forced back to default form on EMP (02-combat.md & 04-cores.md)
        if (this.handler.config.trigger === "toggle" && this.isToggled) {
            this.isToggled = false;
            this.handler.onToggle?.(this.makeContext(nowTick, this.lastAimX, this.lastAimY, 0), false, true);
            this.phase = nowTick < this.cooldownEndsTick ? AbilityActivePhase.Cooldown : AbilityActivePhase.Ready;
            this.bumpVersion();
        }

        this.syncBlockedFlag();
    }

    /** Advance state machine by one server tick with edge-sampled ability input. */
    public tick(nowTick: number, input: AbilityInputEdges): void {
        this.lastAimX = input.aimX;
        this.lastAimY = input.aimY;

        if (!this.handler || this.destroyed) {
            return;
        }

        if (this.next && this.phase === AbilityActivePhase.Ready) {
            this.handler.onCleanup?.(this.tank);
            this.handler = this.next;
            this.next = null;
            this.handler.onSetup?.(this.tank);
        }

        const cfg = this.handler.config;
        const canUse = this.canUseActive();

        // Sandbox ct_nocd keeps active cooldowns cleared and charges topped up (active duration unchanged)
        if (this.tank.sandboxNoCooldown) {
            this.resetCooldowns(nowTick);
        }

        // 1. Advance charge recovery timer (independent of active/ready state)
        if (cfg.trigger === "charges" && this.nextChargeTick > 0 && nowTick >= this.nextChargeTick) {
            const cdTicks = Math.max(1, secToTicks(cfg.cooldownSec));
            while (this.charges < this.maxCharges && this.nextChargeTick > 0 && nowTick >= this.nextChargeTick) {
                this.charges++;
                if (this.charges < this.maxCharges) {
                    this.nextChargeTick += cdTicks;
                } else {
                    this.nextChargeTick = 0;
                    this.cooldownEndsTick = 0;
                    this.cooldownTotalTicks = 0;
                }
            }
            if (this.charges < this.maxCharges && this.nextChargeTick > 0) {
                this.cooldownEndsTick = this.nextChargeTick;
                this.cooldownTotalTicks = cdTicks;
            }
            if (this.phase === AbilityActivePhase.Cooldown && this.charges > 0) {
                this.phase = AbilityActivePhase.Ready;
            }
            this.bumpVersion();
        }

        // 2. Advance non-charge cooldown expiry
        if (cfg.trigger !== "charges" && this.cooldownEndsTick > 0 && nowTick >= this.cooldownEndsTick) {
            this.cooldownEndsTick = 0;
            this.cooldownTotalTicks = 0;
            if (this.phase === AbilityActivePhase.Cooldown) {
                this.phase = this.isToggled ? AbilityActivePhase.Toggled : AbilityActivePhase.Ready;
            }
            this.bumpVersion();
        }

        // 3. Advance active phase (ticks & expiry; running active continues even during EMP or redeploy hold)
        if (this.phase === AbilityActivePhase.Active || (this.phase === AbilityActivePhase.Holding && this.holdingFromActive)) {
            if (this.activeEndsTick !== null && nowTick >= this.activeEndsTick) {
                this.finishActive(nowTick, "expired");
            } else {
                const elapsed = Math.max(1, nowTick - this.activeStartTick);
                this.handler.onActiveTick?.(this.makeContext(nowTick, input.aimX, input.aimY, 0), elapsed);
                // Re-check in case onActiveTick called ctx.endActive()
            }
        }

        // 4. Advance hold phase (if still holding)
        if (this.phase === AbilityActivePhase.Holding) {
            if (!canUse) {
                this.cancelHold(nowTick);
            } else {
                const holdTicks = nowTick - this.holdStartTick;
                const progress = Math.min(1, holdTicks / this.holdMaxTicks);
                const shouldRelease = input.released || !input.held || holdTicks >= this.holdMaxTicks;
                if (shouldRelease) {
                    this.tryActivate(nowTick, input.aimX, input.aimY, progress, holdTicks);
                } else {
                    this.handler.onHoldTick?.(this.makeContext(nowTick, input.aimX, input.aimY, progress, holdTicks), holdTicks, progress);
                }
            }
            this.syncBlockedFlag();
            return;
        }

        // 4b. Disambiguate short tap (Recast) vs sustained hold (Redeploy) while Active with cooldown finished
        if (this.pendingActiveHold) {
            if (!canUse || this.phase !== AbilityActivePhase.Active) {
                this.pendingActiveHold = false;
            } else if (input.released || !input.held) {
                this.pendingActiveHold = false;
                this.executeRecast(nowTick, input);
                this.syncBlockedFlag();
                return;
            } else if (nowTick - this.pendingActivePressTick >= ACTIVE_REDEPLOY_HOLD_TICKS) {
                this.pendingActiveHold = false;
                if (this.canRedeployWhileActive(nowTick)) {
                    this.beginHold(nowTick, input, true);
                }
                this.syncBlockedFlag();
                return;
            }
        }

        // 5. Handle new press edge (activation, hold start, recast, or toggle)
        if (input.pressed && canUse) {
            this.handlePress(nowTick, input);
        }

        this.syncBlockedFlag();
    }

    private beginHold(nowTick: number, input: AbilityInputEdges, fromActive: boolean): void {
        if (!this.handler) return;
        this.holdingFromActive = fromActive;
        this.holdStartTick = nowTick;
        this.phase = AbilityActivePhase.Holding;
        this.handler.onHoldStart?.(this.makeContext(nowTick, input.aimX, input.aimY, 0));
        this.bumpVersion();

        // Short tap (press + release inside the exact same tick): release immediately at progress 0!
        if (input.released || !input.held) {
            this.tryActivate(nowTick, input.aimX, input.aimY, 0, 0);
        }
    }

    private executeRecast(nowTick: number, input: AbilityInputEdges): void {
        if (!this.handler || this.phase !== AbilityActivePhase.Active) return;
        const cfg = this.handler.config;
        if (
            (cfg.trigger !== "press_recast" && cfg.trigger !== "hold_recast") ||
            this.recastsRemaining <= 0 ||
            !this.isHandlerRecastAllowed()
        ) {
            return;
        }
        const ctx = this.makeContext(nowTick, input.aimX, input.aimY, 0);
        const res = this.handler.onRecast?.(ctx);
        if (res?.consumed) {
            this.recastsRemaining = Math.max(0, this.recastsRemaining - 1);
            if (res.endActive) {
                this.finishActive(nowTick, "recast");
            } else if (res.remainingTicks !== undefined) {
                const rem = Math.max(0, Math.round(res.remainingTicks));
                if (rem === 0) {
                    this.finishActive(nowTick, "recast");
                } else {
                    this.activeStartTick = nowTick;
                    this.activeEndsTick = nowTick + rem;
                    this.activeTotalTicks = rem;
                    this.bumpVersion();
                }
            } else {
                this.bumpVersion();
            }
        }
    }

    private handlePress(nowTick: number, input: AbilityInputEdges): void {
        if (!this.handler) return;
        const cfg = this.handler.config;

        // Recast or on_deploy Redeploy while Active
        if (this.phase === AbilityActivePhase.Active) {
            const canRecast =
                (cfg.trigger === "press_recast" || cfg.trigger === "hold_recast") &&
                this.recastsRemaining > 0 &&
                this.isHandlerRecastAllowed();
            const canRedeploy = this.canRedeployWhileActive(nowTick);

            if (canRecast && canRedeploy) {
                // Quick tap fires Recast; holding past threshold enters Redeploy hold.
                if (input.released || !input.held) {
                    this.executeRecast(nowTick, input);
                } else {
                    this.pendingActiveHold = true;
                    this.pendingActivePressTick = nowTick;
                }
                return;
            }
            if (canRecast) {
                this.executeRecast(nowTick, input);
                return;
            }
            if (canRedeploy) {
                this.beginHold(nowTick, input, true);
            }
            return;
        }

        // Toggle trigger
        if (cfg.trigger === "toggle") {
            if (nowTick < this.cooldownEndsTick) return;
            const nextToggled = !this.isToggled;
            const ctx = this.makeContext(nowTick, input.aimX, input.aimY, 0);
            const ok = this.handler.onToggle?.(ctx, nextToggled, false);
            if (ok === false) return;

            this.tank.onSkillUsed();
            if (nextToggled) this.useCount += 1;
            this.isToggled = nextToggled;
            const cdTicks = this.tank.sandboxNoCooldown ? 0 : secToTicks(cfg.cooldownSec);
            if (cdTicks > 0) {
                this.cooldownTotalTicks = cdTicks;
                this.cooldownEndsTick = nowTick + cdTicks;
            }
            this.phase = this.isToggled
                ? AbilityActivePhase.Toggled
                : cdTicks > 0
                  ? AbilityActivePhase.Cooldown
                  : AbilityActivePhase.Ready;
            this.bumpVersion();
            return;
        }

        // Hold / Hold+Recast trigger
        if (cfg.trigger === "hold" || cfg.trigger === "hold_recast") {
            if (this.phase !== AbilityActivePhase.Ready) return;
            this.beginHold(nowTick, input, false);
            return;
        }

        // Charges trigger
        if (cfg.trigger === "charges") {
            if (this.phase !== AbilityActivePhase.Ready || this.charges <= 0) return;
            this.tryActivate(nowTick, input.aimX, input.aimY, 0, 0);
            return;
        }

        // Press / Press+Recast trigger
        if (this.phase !== AbilityActivePhase.Ready) return;
        this.tryActivate(nowTick, input.aimX, input.aimY, 0, 0);
    }

    private tryActivate(nowTick: number, aimX: number, aimY: number, holdProgress: number, holdTicks = 0): void {
        if (!this.handler) return;
        this.pendingCooldownRefundRatio = 0;
        this.pendingCooldownTrimTicks = 0;
        const cfg = this.handler.config;
        const ctx = this.makeContext(nowTick, aimX, aimY, holdProgress, holdTicks);
        const res = this.handler.onActivate?.(ctx);

        if (!res || !res.started) {
            if (this.phase === AbilityActivePhase.Holding) {
                const wasActive = this.holdingFromActive;
                this.holdingFromActive = false;
                this.phase = wasActive
                    ? AbilityActivePhase.Active
                    : nowTick < this.cooldownEndsTick
                      ? AbilityActivePhase.Cooldown
                      : AbilityActivePhase.Ready;
                this.bumpVersion();
            }
            return;
        }

        this.holdingFromActive = false;
        this.pendingActiveHold = false;

        // Successful activation ends spawn protection
        this.tank.onSkillUsed();
        this.useCount += 1;

        const durationTicks = res.durationTicks === undefined ? 0 : res.durationTicks;
        const noCd = this.tank.sandboxNoCooldown;
        const cdTicks = noCd ? 0 : secToTicks(cfg.cooldownSec);

        if (cfg.trigger === "charges") {
            if (noCd) {
                this.charges = this.maxCharges;
                this.nextChargeTick = 0;
            } else {
                this.charges = Math.max(0, this.charges - 1);
                if (this.charges < this.maxCharges && this.nextChargeTick === 0 && cfg.cooldownStarts === "on_deploy") {
                    this.startChargeTimer(nowTick, cdTicks);
                }
            }
        } else if (cfg.cooldownStarts === "on_deploy" && cdTicks > 0) {
            this.cooldownTotalTicks = cdTicks;
            this.cooldownEndsTick = nowTick + cdTicks;
        }

        if (durationTicks === null || durationTicks > 0) {
            this.phase = AbilityActivePhase.Active;
            this.activeStartTick = nowTick;
            this.activeEndsTick = durationTicks === null ? null : nowTick + Math.round(durationTicks);
            this.activeTotalTicks = durationTicks === null ? 0 : Math.round(durationTicks);
            const hasRecast = cfg.trigger === "press_recast" || cfg.trigger === "hold_recast";
            this.recastsRemaining = hasRecast && res.allowRecast !== false ? Math.max(1, cfg.maxRecasts ?? 1) : 0;
            this.bumpVersion();
        } else {
            // Instant cast (durationTicks === 0)
            this.activeEndsTick = null;
            this.activeTotalTicks = 0;
            this.recastsRemaining = 0;
            if (cfg.trigger === "charges") {
                if (this.charges < this.maxCharges && this.nextChargeTick === 0 && cdTicks > 0) {
                    this.startChargeTimer(nowTick, cdTicks);
                }
                this.phase = this.charges > 0 ? AbilityActivePhase.Ready : AbilityActivePhase.Cooldown;
            } else {
                if (cdTicks > 0) {
                    this.cooldownTotalTicks = cdTicks;
                    this.cooldownEndsTick = nowTick + cdTicks;
                    this.phase = AbilityActivePhase.Cooldown;
                } else {
                    this.phase = AbilityActivePhase.Ready;
                }
            }
            this.bumpVersion();
        }
    }

    private finishActive(nowTick: number, reason: "expired" | "recast" | "destroyed" | "manual"): void {
        if (!this.handler) return;
        this.pendingActiveHold = false;
        if (this.phase === AbilityActivePhase.Holding && this.holdingFromActive) {
            this.holdingFromActive = false;
            this.activeEndsTick = null;
            this.activeTotalTicks = 0;
            this.recastsRemaining = 0;
            this.handler.onActiveEnd?.(this.makeContext(nowTick, this.lastAimX, this.lastAimY, 0), reason);
            this.bumpVersion();
            return;
        }
        if (this.phase !== AbilityActivePhase.Active) return;
        const cfg = this.handler.config;
        const ctx = this.makeContext(nowTick, this.lastAimX, this.lastAimY, 0);

        this.activeEndsTick = null;
        this.activeTotalTicks = 0;
        this.recastsRemaining = 0;

        this.handler.onActiveEnd?.(ctx, reason);

        const noCd = this.tank.sandboxNoCooldown;
        const cdTicks = noCd ? 0 : secToTicks(cfg.cooldownSec);
        const pendingRefund = this.pendingCooldownRefundRatio;
        const pendingTrim = this.pendingCooldownTrimTicks;
        this.pendingCooldownRefundRatio = 0;
        this.pendingCooldownTrimTicks = 0;
        if (cfg.trigger === "charges") {
            if (noCd) {
                this.charges = this.maxCharges;
                this.nextChargeTick = 0;
            } else if (this.charges < this.maxCharges && this.nextChargeTick === 0 && cdTicks > 0) {
                this.startChargeTimer(nowTick, cdTicks);
            }
            this.phase = this.charges > 0 ? AbilityActivePhase.Ready : AbilityActivePhase.Cooldown;
        } else {
            if (noCd) {
                this.cooldownEndsTick = 0;
                this.cooldownTotalTicks = 0;
            } else if (cfg.cooldownStarts !== "on_deploy" && cdTicks > 0) {
                this.cooldownTotalTicks = cdTicks;
                this.cooldownEndsTick = nowTick + cdTicks;
            }
            this.phase = nowTick < this.cooldownEndsTick ? AbilityActivePhase.Cooldown : AbilityActivePhase.Ready;
        }
        if (pendingTrim > 0 && this.cooldownEndsTick > nowTick) {
            this.trimCooldown(nowTick, pendingTrim);
        }
        if (pendingRefund > 0) {
            this.refundCooldown(nowTick, pendingRefund);
        }
        this.bumpVersion();
    }

    private startChargeTimer(nowTick: number, cdTicks: number): void {
        if (cdTicks <= 0) return;
        this.nextChargeTick = nowTick + cdTicks;
        this.cooldownEndsTick = this.nextChargeTick;
        this.cooldownTotalTicks = cdTicks;
    }

    private refundCooldown(nowTick: number, ratio: number): void {
        const clamped = Math.max(0, Math.min(1, ratio));
        if (clamped <= 0) return;
        if (this.cooldownEndsTick > nowTick) {
            const rem = this.cooldownEndsTick - nowTick;
            const nextRem = Math.max(0, Math.round(rem * (1 - clamped)));
            this.cooldownEndsTick = nextRem > 0 ? nowTick + nextRem : 0;
            if (this.nextChargeTick > 0) this.nextChargeTick = this.cooldownEndsTick;
            if (nextRem === 0 && this.phase === AbilityActivePhase.Cooldown) {
                this.cooldownTotalTicks = 0;
                this.phase = this.isToggled ? AbilityActivePhase.Toggled : AbilityActivePhase.Ready;
            }
            this.bumpVersion();
        } else if (this.phase === AbilityActivePhase.Active) {
            // Defer refund until finishActive() starts the on_end cooldown
            this.pendingCooldownRefundRatio = Math.max(this.pendingCooldownRefundRatio, clamped);
        }
    }

    private setActiveTimer(nowTick: number, remainingTicks: number, totalTicks?: number): void {
        if (this.phase !== AbilityActivePhase.Active) return;
        const rem = Math.max(1, Math.round(remainingTicks));
        const tot = totalTicks !== undefined ? Math.max(rem, Math.round(totalTicks)) : rem;
        this.activeStartTick = nowTick;
        this.activeEndsTick = nowTick + rem;
        this.activeTotalTicks = tot;
        this.bumpVersion();
    }

    private isHandlerRecastAllowed(): boolean {
        if (!this.handler?.canRecast) return true;
        return this.handler.canRecast() !== false;
    }

    private makeContext(nowTick: number, aimX: number, aimY: number, holdProgress: number, holdTicks = 0): ActiveAbilityContext {
        return {
            tank: this.tank,
            tick: nowTick,
            aimX,
            aimY,
            holdProgress,
            holdTicks,
            endActive: (reason = "manual") => this.finishActive(this.tank.game.tick, reason),
            setActiveTimer: (remainingTicks, totalTicks) =>
                this.setActiveTimer(this.tank.game.tick, remainingTicks, totalTicks),
            refundCooldown: (ratio) => this.refundCooldown(this.tank.game.tick, ratio),
            emitVisual: (event: VisualEventData) => this.tank.game.emitVisualEvent?.(event),
        };
    }

    private canUseActive(): boolean {
        if (this.destroyed || this.tank.deletionAnimation || this.tank.healthData.values.health <= 0.0001) {
            return false;
        }
        const effects = this.tank.effects.summary;
        if (effects.canUseActiveSkill) return true;
        // A return to a beacon placed before entering is movement. EMP, levitation
        // and shortcuts still prevent it, and no new cast can start in a gate.
        if (!effects.isPacified || effects.isLevitating || !effects.canTriggerPassives || this.tank.effects.getRemainingTicks("silence", this.tank.game.tick) ||
            this.phase !== AbilityActivePhase.Active || !this.recastsRemaining ||
            (this.coreId !== 'phantom' && this.coreId !== 'bagliore')) return false;
        const {x,y} = this.tank.positionData.values, {arena} = this.tank.game;
        return !arena.shortcutAt(x,y) && arena.domeGrid?.at(x,y)?.kind === 'gate' && this.isHandlerRecastAllowed();
    }

    private canRedeployWhileActive(nowTick: number): boolean {
        if (!this.handler || this.destroyed) return false;
        const cfg = this.handler.config;
        if (this.phase !== AbilityActivePhase.Active) return false;
        if (cfg.trigger !== "hold" && cfg.trigger !== "hold_recast") return false;
        if (cfg.cooldownStarts !== "on_deploy") return false;
        if (nowTick < this.cooldownEndsTick) return false;
        return this.canUseActive();
    }

    private syncBlockedFlag(): void {
        const nowTick = this.tank.game.tick;
        const blocked = !this.canUseActive();
        const canRecast =
            this.phase === AbilityActivePhase.Active &&
            this.recastsRemaining > 0 &&
            !blocked &&
            this.isHandlerRecastAllowed();
        const canRedeploy = !blocked && this.canRedeployWhileActive(nowTick);
        if (blocked !== this.lastBlocked || canRecast !== this.lastCanRecast || canRedeploy !== this.lastCanRedeploy) {
            this.lastBlocked = blocked;
            this.lastCanRecast = canRecast;
            this.lastCanRedeploy = canRedeploy;
            this.bumpVersion();
        }
    }

    private bumpVersion(): void {
        this.stateVersion = (this.stateVersion + 1) | 0;
    }

    /** Snapshot active fields for S->C AbilityState (0x0C). */
    public getWireFields(nowTick: number) {
        const implemented = this.handler !== null;
        const blocked = !this.canUseActive();
        const canRecast =
            this.phase === AbilityActivePhase.Active &&
            this.recastsRemaining > 0 &&
            !blocked &&
            this.isHandlerRecastAllowed();
        const canRedeploy = !blocked && this.canRedeployWhileActive(nowTick);
        let activeFlags = 0;
        if (blocked) activeFlags |= AbilityActiveFlags.Blocked;
        if (canRecast) activeFlags |= AbilityActiveFlags.CanRecast;
        if (implemented) activeFlags |= AbilityActiveFlags.Implemented;
        if (canRedeploy) activeFlags |= AbilityActiveFlags.CanRedeploy;

        const cdRemTicks = this.cooldownEndsTick > nowTick ? this.cooldownEndsTick - nowTick : 0;
        const actRemTicks =
            this.phase === AbilityActivePhase.Active && this.activeEndsTick !== null && this.activeEndsTick > nowTick
                ? this.activeEndsTick - nowTick
                : 0;
        const holdProgress =
            this.phase === AbilityActivePhase.Holding
                ? Math.min(1, Math.max(0, (nowTick - this.holdStartTick) / this.holdMaxTicks))
                : 0;

        return {
            coreId: this.coreId,
            activePhase: this.phase,
            activeFlags,
            cooldownRemainingMs: Math.round(cdRemTicks * MS_PER_TICK),
            cooldownTotalMs: Math.round(this.cooldownTotalTicks * MS_PER_TICK),
            charges: this.charges,
            maxCharges: this.maxCharges,
            activeRemainingMs: Math.round(actRemTicks * MS_PER_TICK),
            activeTotalMs: Math.round(this.activeTotalTicks * MS_PER_TICK),
            holdProgressPermille: Math.round(holdProgress * 1000),
            holdMaxMs: Math.round(this.holdMaxTicks * MS_PER_TICK),
        };
    }
}
