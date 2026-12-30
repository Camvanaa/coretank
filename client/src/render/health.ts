import { ColorId } from "../protocol/constants";
import type { ClientEntity, HealthRemainder, WorldState } from "../protocol/state";
import { FRENZY } from "../../../shared/src/catalog/effects";
import { EDGE_RED, ownFrenzy } from "./frenzy";

export const POISON_HEALTH = "#ffe869";
export const LOST_HEALTH = "#ed2f31";
export const LOCKED_HEALTH = "#3a1f2b";

/** Right edges of the coloured parts, as shares of the whole bar. */
export interface HealthParts {
    health: number;
    safe: number;
    remainder: number;
    /** What Overload has locked, at the right end. */
    locked: number;
    /** Out of control: the frame turns red. */
    wild: boolean;
}

export const fullHealth = (): HealthParts => ({ health: 0, safe: 0, remainder: 0, locked: 0, wild: false });

function segment(ctx: CanvasRenderingContext2D, color: string | CanvasGradient, width: number, x0: number, x1: number, y: number): void {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
}

/** The current health covers the left cap of the red stroke. Poison has a hard edge inside the fill. */
export function drawHealthBar(ctx: CanvasRenderingContext2D, { health, safe, remainder, locked, wild }: HealthParts,
    x0: number, x1: number, y: number, bgWidth: number, fgWidth: number, bg: string, fg: string): void {
    segment(ctx, wild ? EDGE_RED : bg, bgWidth, x0, x1, y);
    if (wild) segment(ctx, bg, fgWidth, x0, x1, y);
    const end = x0 + (x1 - x0) * health;
    if (remainder > health) segment(ctx, LOST_HEALTH, fgWidth, end, x0 + (x1 - x0) * remainder, y);
    if (health > 0) drawFill(ctx, health, safe, x0, end, y, fgWidth, fg);
    if (locked <= 0) return;
    const from = x1 - (x1 - x0) * locked;
    drawLocked(ctx, from, x1, y, fgWidth);
    drawDivider(ctx, from, y, bgWidth);
}

function drawFill(ctx: CanvasRenderingContext2D, health: number, safe: number, x0: number, end: number, y: number, width: number, fg: string): void {
    if (safe === 0) {
        segment(ctx, POISON_HEALTH, width, x0, end, y);
        return;
    }
    if (safe < health && end > x0) {
        const mid = x0 + (end - x0) * (safe / health);
        const r = width * 0.5;
        ctx.beginPath();
        ctx.arc(x0, y, r, Math.PI * 0.5, Math.PI * 1.5);
        ctx.lineTo(mid, y - r);
        ctx.lineTo(mid, y + r);
        ctx.closePath();
        ctx.fillStyle = fg;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(end, y, r, -Math.PI * 0.5, Math.PI * 0.5);
        ctx.lineTo(mid, y + r);
        ctx.lineTo(mid, y - r);
        ctx.closePath();
        ctx.fillStyle = POISON_HEALTH;
        ctx.fill();
        return;
    }
    segment(ctx, fg, width, x0, end, y);
}

/** Red and dark stripes up to the round end of the bar. */
function drawLocked(ctx: CanvasRenderingContext2D, x0: number, x1: number, y: number, width: number): void {
    const r = width / 2, end = x1 + r;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x0, y - r, end - x0, width, [0, r, r, 0]);
    ctx.clip();
    ctx.fillStyle = LOCKED_HEALTH;
    ctx.fillRect(x0, y - r, end - x0, width);
    ctx.lineCap = "butt";
    ctx.strokeStyle = EDGE_RED;
    ctx.lineWidth = width * 0.42;
    ctx.beginPath();
    for (let x = x0 - width; x < end; x += width * 1.05) {
        ctx.moveTo(x - r, y + width);
        ctx.lineTo(x + width + r, y - width);
    }
    ctx.stroke();
    ctx.restore();
}

/** Parts what can be healed from what is locked, a little taller than the bar. */
function drawDivider(ctx: CanvasRenderingContext2D, x: number, y: number, bgWidth: number): void {
    const w = Math.max(1.5, bgWidth * 0.14), h = bgWidth * 1.3;
    ctx.fillStyle = "#222222";
    ctx.fillRect(x - w * 1.3, y - h / 2 - w * 0.8, w * 2.6, h + w * 1.6);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x - w / 2, y - h / 2, w, h);
}

function remainingPoison(entity: ClientEntity, state: WorldState): number {
    const synced = state.entityPendingPoison.get(entity.key);
    if (synced !== undefined && synced > 0 && Number.isFinite(synced)) return synced;
    for (const child of entity.childrenBelow) {
        if (child.color === ColorId.PoisonGlow && child.pushFactor < 0 && Number.isFinite(child.pushFactor)) return -child.pushFactor;
    }
    return 0;
}

/** Squad markers and the Boss banner carry no poison forecast. */
export function shareParts(share: number, remainder: HealthRemainder | undefined, now: number,
    out: HealthParts = fullHealth()): HealthParts {
    out.locked = 0;
    out.wild = false;
    out.safe = out.health = Math.max(0, Math.min(1, share));
    out.remainder = remainder?.at(out.health, now) ?? out.health;
    return out;
}

/** The card and the world sample the same tween at the same frame time. */
export function healthParts(entity: ClientEntity, state: WorldState, now: number, out?: HealthParts): HealthParts {
    const cap = entity.evalMaxHealth(now);
    const parts = shareParts(cap > 0 ? Math.fround(entity.renderHealth / cap) : 0, entity.healthRemainder, now, out);
    const poison = parts.health > 0 && entity.health > 0 ? remainingPoison(entity, state) : 0;
    // Subtract from the same snapshot as the poison budget so each tick leaves the green boundary in place.
    if (poison > 0) parts.safe = Math.min(parts.health, Math.max(0, Math.fround((entity.health - poison) / cap)));
    if (state.lockedHealth > 0 && entity === state.getPlayer()) {
        const open = 1 - state.lockedHealth;
        parts.health *= open;
        parts.safe *= open;
        parts.remainder *= open;
        parts.locked = state.lockedHealth;
        parts.wild = ownFrenzy(state, now)?.stacks === FRENZY.stacks;
    }
    return parts;
}
