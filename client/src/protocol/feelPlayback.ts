/**
 * Adapted from florr_clone, cpp/client/{interpolation.h,ease.h,world_view.h,world_view.cpp}.
 * https://github.com/flowrix-io/florr_clone/tree/d97b5e9f4c27b2fbbe05f5ac07a390faf87ee503
 * AGPL-3.0. Copyright (c) 2026 sussybite8888
 */
import { PLAYBACK as P, TELEPORT_DISTANCE, TICK_MS, type Feel } from "../../../shared/src/feel";
import { ComponentBit } from "./constants";
import type { ClientEntity, WorldState } from "./state";

/** Fixed ring owned by the pooled entity. Even an omitted delta gets a sample. */
export class PoseHistory {
    private readonly ring = new Float64Array(P.capacity * 3);
    private count = 0;
    private head = 0;
    private switching = false;
    private offsetX = 0;
    private offsetY = 0;
    public active = false;
    public cut = false;
    public x = 0;
    public y = 0;
    public angle = 0;
    // Last local pose, including prediction, before barrel recoil and parent composition.
    public drawnX = 0;
    public drawnY = 0;
    public drawnAngle = 0;

    public reset(): void {
        this.count = this.head = this.offsetX = this.offsetY = 0;
        this.active = this.switching = this.cut = false;
    }

    public switchFromDrawn(): void {
        this.x = this.drawnX;
        this.y = this.drawnY;
        this.angle = this.drawnAngle;
        this.switching = true;
        this.active = true;
    }

    public append(e: ClientEntity, time: number): void {
        const r = this.ring;
        if (this.count && (time <= r[this.head] ||
            Math.hypot(e.x - r[this.head + 1], e.y - r[this.head + 2]) > TELEPORT_DISTANCE)) {
            this.reset();
            this.cut = true;
            e.snapPosition();
        }
        if (!this.count && !this.switching) {
            this.x = e.x;
            this.y = e.y;
            this.angle = e.angle;
        }
        this.head = (this.head + 3) % r.length;
        r[this.head] = time;
        r[this.head + 1] = e.x;
        r[this.head + 2] = e.y;
        if (this.count < P.capacity) this.count++;
        this.active = true;
    }

    public sample(e: ClientEntity, time: number, chase: number, ease: number): void {
        if (!this.count) return;
        const r = this.ring;
        let b = this.head, a = b;
        for (let i = 1; i < this.count && time < r[b]; i++) {
            a = (b + r.length - 3) % r.length;
            if (time >= r[a]) break;
            b = a;
        }
        const f = a === b ? 0 : (time - r[a]) / (r[b] - r[a]);
        const x = r[a + 1] + f * (r[b + 1] - r[a + 1]);
        const y = r[a + 2] + f * (r[b + 2] - r[a + 2]);
        if (this.switching) {
            // Bridge a change of clock from the actual last drawing, including non-tanks.
            this.offsetX = this.x - x;
            this.offsetY = this.y - y;
            this.switching = false;
        } else {
            this.offsetX *= 1 - ease;
            this.offsetY *= 1 - ease;
        }
        const dx = x + this.offsetX - this.x, dy = y + this.offsetY - this.y;
        const t = dx * dx + dy * dy < P.settle * P.settle ? 1 : chase;
        this.x += dx * t;
        this.y += dy * t;
        const turn = e.angle - this.angle;
        this.angle += Math.atan2(Math.sin(turn), Math.cos(turn)) * ease;
    }
}

/** One clock for snapshot arrivals, the camera, and every entity in the room. */
export class FeelPlayback {
    private offset = NaN;
    private peak = 0;
    private delay = P.minimum;
    private target = P.minimum;
    private period = 0;
    private drift = 0;
    private manyFrames = 0;
    private manyTotal = 0;

    public reset(): void {
        this.offset = NaN;
        this.peak = this.period = this.drift = this.manyFrames = this.manyTotal = 0;
        this.delay = this.target = P.minimum;
    }

    public change(state: WorldState, feel: Feel, now: number): void {
        const previous = state.sandboxState.feel;
        if (previous === feel) return;
        state.sandboxState.feel = feel;
        const self = state.getPlayer();
        if (previous === "diep" || feel === "diep") this.reset();
        for (let i = 0; i < state.entityList.length; i++) {
            const e = state.entityList[i], h = e.history;
            if (!h) continue;
            if (previous !== "diep" && feel !== "diep" && e !== self) continue;
            if (feel === "diep") {
                if (e.transformStamp >= 0 && !h.cut) {
                    e.ixPrev = h.drawnX;
                    e.iyPrev = h.drawnY;
                    e.iaPrev = h.drawnAngle;
                    e.ixMs = e.iyMs = e.iaMs = now;
                }
                h.reset();
            } else if (e.transformStamp >= 0 && !h.cut) {
                h.switchFromDrawn();
            }
        }
        if (previous === "diep" && state.entityList.length) this.snapshot(state, state.lastUpdateTime);
    }

    public snapshot(state: WorldState, now: number): void {
        const server = state.tick * TICK_MS, observed = server - now;
        const discontinuity = Number.isFinite(this.offset) && Math.abs(observed - this.offset) > P.reanchor;
        if (!Number.isFinite(this.offset) || discontinuity) {
            if (discontinuity) this.reset();
            this.offset = observed;
        } else {
            this.peak = Math.max(this.offset - observed, this.peak * P.memory);
            this.target = Math.min(P.maximum, TICK_MS + P.margin + this.peak);
            this.offset += (observed - this.offset) * P.offsetWeight;
        }
        for (let i = 0; i < state.entityList.length; i++) {
            const e = state.entityList[i];
            if (!(e.mask & ComponentBit.Position) || !e.history) continue;
            if (discontinuity) {
                e.history.reset();
                e.history.cut = true;
            }
            e.history.append(e, server - this.offset);
        }
    }

    /** Count missed refreshes as whole steps and repay timing error gradually (ease.h). */
    private frameStep(ms: number): number {
        const measured = Math.min(P.maxStep, Math.max(0, ms));
        if (!this.period) return this.period = measured || P.period;
        const period = this.period, frames = Math.max(1, Math.round(measured / period));
        const whole = frames * period;
        this.drift = Math.max(-period, Math.min(period, this.drift + measured - whole));
        const nudge = Math.max(-period * P.nudge, Math.min(period * P.nudge, this.drift * P.smoothing));
        this.drift -= nudge;
        this.manyTotal = frames > 1 ? this.manyTotal + measured : 0;
        this.manyFrames = frames > 1 ? this.manyFrames + 1 : 0;
        if (this.manyFrames >= P.relearn) {
            this.period = this.manyTotal / this.manyFrames;
            this.manyTotal = this.manyFrames = this.drift = 0;
        } else {
            this.period += (Math.max(period / 2, Math.min(period * 2, measured / frames)) - period) * P.smoothing;
        }
        return Math.min(P.maxStep, whole + nudge);
    }

    public frame(state: WorldState, now: number, dtMs: number): void {
        const step = this.frameStep(dtMs);
        this.delay += Math.max(-step * P.shrink, Math.min(step * P.grow, this.target - this.delay));
        const tankDelay = Math.min(this.delay, P.tankMaximum);
        const tau = Math.max(P.tau * P.easeFloor, P.tau + P.age - tankDelay);
        const chase = -Math.expm1(-step / tau), ease = -Math.expm1(-step / P.tau);
        const self = state.camera?.playerKey;
        for (let i = 0; i < state.entityList.length; i++) {
            const e = state.entityList[i];
            if (!e.history?.active) continue;
            const tank = e.key === self || (e.mask & ComponentBit.Score) !== 0;
            e.history.sample(e, now - (tank ? tankDelay : this.delay), tank ? chase : 1, ease);
        }
    }
}
