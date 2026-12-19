import {
    AbilityPassiveFlags,
    AbilityPassiveStatus,
    type AbilityPassiveStatusValue,
} from "../../../../shared/src";
import { tps as SERVER_TPS } from "../../config";
import type TankBody from "../../Entity/Tank/TankBody";
import type {
    PassiveAbilityHandler,
    PassiveControllerView,
    PassiveDamagedEvent,
    PassiveDealDamageEvent,
    PassiveDeathEvent,
    PassiveKillEvent,
    VisualEventData,
} from "./types";

const MS_PER_TICK = 1000 / SERVER_TPS;

/**
 * Passive skill event dispatcher for CoreTank cores.
 *
 * Exposes all 5 lifecycle/combat hooks specified in docs/plan/01-architecture.md:
 * - onTick (runs every tick while alive; receives empSuppressed so persistent passives can freeze regen)
 * - onDamaged (gated by !empSuppressed)
 * - onDealDamage (gated by !empSuppressed)
 * - onKill (gated by !empSuppressed)
 * - onDeath (gated by !empSuppressed)
 */
export class PassiveController {
    private tank: TankBody;
    private handler: PassiveAbilityHandler | null = null;

    private status: AbilityPassiveStatusValue = AbilityPassiveStatus.Unavailable;
    private timerEndsTick = 0;
    private timerTotalTicks = 0;
    private charges = 0;
    private maxCharges = 0;
    private triggerCount = 0;
    private lastEmpSuppressed = false;
    private destroyed = false;

    /** Monotonic version incremented whenever wire-visible passive state changes. */
    public stateVersion = 1;

    public constructor(tank: TankBody) {
        this.tank = tank;
    }

    public get passiveStatus(): AbilityPassiveStatusValue {
        return this.status;
    }

    public get passiveTriggerCount(): number {
        return this.triggerCount;
    }

    public get isImplemented(): boolean {
        return this.handler !== null;
    }

    public attach(handler: PassiveAbilityHandler | null): void {
        this.detach();
        this.handler = handler;
        this.destroyed = false;
        this.timerEndsTick = 0;
        this.timerTotalTicks = 0;
        this.charges = 0;
        this.maxCharges = 0;
        this.triggerCount = 0;
        this.lastEmpSuppressed = !this.tank.effects.summary.canTriggerPassives;

        if (!handler) {
            this.status = AbilityPassiveStatus.Unavailable;
        } else {
            this.status = AbilityPassiveStatus.Ready;
            handler.onSetup?.(this.makeView(this.tank.game.tick));
        }
        this.bumpVersion();
    }

    public detach(): void {
        if (this.handler) {
            this.handler.onCleanup?.(this.tank);
            this.handler = null;
        }
        this.status = AbilityPassiveStatus.Unavailable;
    }

    public onTick(nowTick: number): void {
        if (!this.handler || this.destroyed) return;
        this.syncEmpFlag();
        this.handler.onTick?.(this.makeView(nowTick));
    }

    /** Synchronous firing hook called directly by TankBody.onWeaponFired() before projectile spawns/collides. */
    public onWeaponFired(nowTick: number): void {
        if (!this.handler || this.destroyed) return;
        this.handler.onWeaponFired?.(this.makeView(nowTick));
    }

    public onDamaged(event: PassiveDamagedEvent): void {
        if (!this.handler || this.destroyed) return;
        if (!this.tank.effects.summary.canTriggerPassives) return;
        this.handler.onDamaged?.(this.makeView(event.tick), event);
    }

    public onDealDamage(event: PassiveDealDamageEvent): void {
        if (!this.handler || this.destroyed) return;
        if (!this.tank.effects.summary.canTriggerPassives) return;
        this.handler.onDealDamage?.(this.makeView(event.tick), event);
    }

    public onKill(event: PassiveKillEvent): void {
        if (!this.handler || this.destroyed) return;
        if (!this.tank.effects.summary.canTriggerPassives) return;
        this.handler.onKill?.(this.makeView(event.tick), event);
    }

    public onDeath(event: PassiveDeathEvent): void {
        if (!this.handler || this.destroyed) return;
        if (this.tank.effects.summary.canTriggerPassives) {
            this.handler.onDeath?.(this.makeView(event.tick), event);
        }
        this.destroyed = true;
    }

    public onOwnerDestroy(): void {
        this.destroyed = true;
        this.detach();
    }

    /** Immediately clear passive cooldowns & restore passive charges (used by Sandbox `ct_nocd`). */
    public resetCooldowns(nowTick: number): void {
        if (!this.handler || this.destroyed) return;
        this.handler.onResetCooldown?.(this.makeView(nowTick));
    }

    /** Create a view for direct passive callbacks (e.g. ReviveProvider invoked during receiveDamage). */
    public createView(nowTick: number): PassiveControllerView {
        return this.makeView(nowTick);
    }

    private makeView(nowTick: number): PassiveControllerView {
        return {
            tank: this.tank,
            tick: nowTick,
            empSuppressed: !this.tank.effects.summary.canTriggerPassives,
            noCooldown: this.tank.sandboxNoCooldown,
            activePhase: this.tank.abilityController.activePhase,
            setStatus: (next) => {
                if (this.status !== next) {
                    this.status = next;
                    this.bumpVersion();
                }
            },
            setTimer: (remainingTicks, totalTicks) => {
                const rem = Math.max(0, Math.round(remainingTicks));
                const tot = Math.max(0, Math.round(totalTicks));
                const nextEnd = rem > 0 ? nowTick + rem : 0;
                if (this.timerEndsTick !== nextEnd || this.timerTotalTicks !== tot) {
                    this.timerEndsTick = nextEnd;
                    this.timerTotalTicks = tot;
                    this.bumpVersion();
                }
            },
            setCharges: (charges, maxCharges) => {
                const c = Math.max(0, Math.min(255, Math.floor(charges)));
                const m = Math.max(0, Math.min(255, Math.floor(maxCharges)));
                if (this.charges !== c || this.maxCharges !== m) {
                    this.charges = c;
                    this.maxCharges = m;
                    this.bumpVersion();
                }
            },
            markTriggered: () => {
                this.triggerCount = (this.triggerCount + 1) & 0xff;
                this.bumpVersion();
            },
            emitVisual: (event: VisualEventData) => this.tank.game.emitVisualEvent?.(event),
        };
    }

    private syncEmpFlag(): void {
        const emp = !this.tank.effects.summary.canTriggerPassives;
        if (emp !== this.lastEmpSuppressed) {
            this.lastEmpSuppressed = emp;
            this.bumpVersion();
        }
    }

    private bumpVersion(): void {
        this.stateVersion = (this.stateVersion + 1) | 0;
    }

    public getWireFields(nowTick: number) {
        const implemented = this.handler !== null;
        const empSuppressed = !this.tank.effects.summary.canTriggerPassives;
        let passiveFlags = 0;
        if (empSuppressed) passiveFlags |= AbilityPassiveFlags.EmpSuppressed;
        if (implemented) passiveFlags |= AbilityPassiveFlags.Implemented;

        const remTicks = this.timerEndsTick > nowTick ? this.timerEndsTick - nowTick : 0;
        return {
            passiveStatus: this.status,
            passiveFlags,
            passiveCooldownRemainingMs: Math.round(remTicks * MS_PER_TICK),
            passiveCooldownTotalMs: Math.round(this.timerTotalTicks * MS_PER_TICK),
            passiveCharges: this.charges,
            passiveMaxCharges: this.maxCharges,
            passiveTriggerCount: this.triggerCount,
        };
    }
}
