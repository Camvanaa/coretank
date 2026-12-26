import { dashPace, dashVelocity, SERVER_TPS, VisualEventKind } from "../../../shared/src";
import type TankBody from "../Entity/Tank/TankBody";
import { dashEndpoint } from "../Physics/SolidWalls";
import { eventColor } from "./eventColor";

export interface DashCharges {
    charges: number;
    next: number;
}

export interface DashRest extends DashCharges {
    age: number;
    velocity: { x: number; y: number };
    phase: number;
}

export class Dash {
    public charges: number;
    public next = 0;
    /** The mean over the whole dash. */
    public velocity = { x: 0, y: 0 };
    private start = -Infinity;

    public constructor(private readonly tank: TankBody, previous?: DashCharges) {
        this.charges = previous?.charges ?? this.max;
        this.next = previous?.next ?? 0;
    }

    private get rules() { return this.tank.talents!; }
    public get ticks() { return Math.round(this.rules.dash!.duration * SERVER_TPS); }
    public get max() { return this.rules.twin?.charges ?? 1; }
    private get cooldown() { return this.rules.dash!.cooldown * SERVER_TPS; }
    public get running() { return this.tank.game.tick < this.start + this.ticks; }
    public stop() {
        if (!this.running) return;
        this.start = this.tank.game.tick - this.ticks;
        this.tank.setVelocity(0, 0);
        this.tank.dashVersion++;
    }
    /** What this tick covers. */
    public get stride() {
        const pace = dashPace(this.tank.game.tick - this.start, this.ticks);
        return { x: this.velocity.x * pace, y: this.velocity.y * pace };
    }
    public get lastStep() { return this.tank.game.tick === this.start + this.ticks - 1; }
    public get phaseEnd() { return this.start + (this.rules.phase?.duration ?? 0) * SERVER_TPS; }
    public get damageFactor() {
        const { evasion } = this.rules;
        return evasion && this.tank.game.tick < this.start + this.ticks + evasion.after * SERVER_TPS ? 1 - evasion.reduction / 100 : 1;
    }

    public resize(tick: number) {
        this.charges = Math.min(this.max, this.charges);
        if (this.charges === this.max) this.next = 0;
        else if (!this.next) this.next = tick + this.cooldown;
        this.recharge(tick);
    }

    public trimPhase(tick: number, duration: number) {
        const remaining = this.tank.effects.getRemainingTicks("phase", tick);
        if (remaining && tick + remaining === this.phaseEnd) {
            this.tank.effects.expirePhase(tick, this.start + duration * SERVER_TPS);
        }
    }

    public refill() {
        if (this.charges === this.max) return;
        this.charges = this.max;
        this.next = 0;
        this.tank.dashVersion++;
    }

    private recharge(tick: number) {
        while (this.charges < this.max && tick >= this.next) {
            this.next = ++this.charges < this.max ? this.next + this.cooldown : 0;
            this.tank.dashVersion++;
        }
    }

    public onKill(tick: number) {
        const { momentum } = this.rules;
        if (!momentum || tick >= this.start + momentum.window * SERVER_TPS || this.charges === this.max) return;
        this.next -= this.cooldown * momentum.refund / 100;
        this.recharge(tick);
        this.tank.dashVersion++;
    }

    /** Before collision pairs: the very first contact must already see Evasion and Phase. */
    public tick(tick: number, press?: { x: number; y: number; move?: number }) {
        const tank = this.tank;
        this.recharge(tick);
        if (!press || this.running || !this.charges || tank.inputs.deleted || tank.deletionAnimation || tank.healthData.health <= .0001) return;
        const effects = tank.effects;
        if (effects.getRemainingTicks("lockdown", tick) || effects.getRemainingTicks("levitate", tick) || effects.getRemainingTicks("emp", tick) || effects.getRemainingTicks("silence", tick)) return;

        const { x, y } = tank.positionData.values, { dash, pursuit, phase } = this.rules;
        this.start = tick;
        this.velocity = dashVelocity(dash!.distance, this.ticks, !!pursuit, Math.atan2(press.y - y, press.x - x), press.move);
        if (!tank.sandboxNoCooldown) {
            if (this.charges === this.max) this.next = tick + this.cooldown;
            this.charges--;
        }
        tank.dashVersion++;
        if (phase) tank.applyEffect("phase", { durationSec: phase.duration });
        if (effects.summary.isStealthed || effects.summary.isOpticallyInvisible || !tank.styleData.values.opacity) return;
        const { color, foes } = eventColor(tank);
        tank.game.emitVisualEvent({ kind: VisualEventKind.Dash, x, y, to: dashEndpoint(tank, this.velocity, this.ticks),
            radius: tank.physicsData.values.size, color, durationMs: 360 }, foes, tank);
    }

    /** Portal destinations run on a different tick clock. */
    public rest(tick: number): DashRest {
        return { charges: this.charges, next: Math.max(0, this.next - tick), age: Math.min(tick - this.start, this.cooldown),
            velocity: this.velocity, phase: this.tank.effects.getRemainingTicks("phase", tick) };
    }

    public resume(saved: DashRest, awayMs: number, tick: number) {
        const away = Math.max(0, Math.floor(awayMs * SERVER_TPS / 1000));
        this.charges = Math.min(saved.charges, this.max);
        this.next = this.charges === this.max ? 0 : tick + saved.next - away;
        this.start = tick - saved.age - away;
        this.velocity = saved.velocity;
        if (saved.phase > away) this.tank.applyEffect("phase", { durationSec: (saved.phase - away) / SERVER_TPS });
        this.recharge(tick);
        this.tank.dashVersion++;
    }
}
