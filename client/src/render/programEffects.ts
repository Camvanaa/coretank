import { VisualEventKind, programGlow, type ProgramGlow } from "../../../shared/src";
import type { VisualEventItem } from "../protocol/state";
import { createTrackedCanvas } from "./canvasGuard";
import type { EntityDrawTarget } from "./entitySurfaces";
import { discs, part, type BodyColors, type MobBody } from "./mobParts";

const GLOWS: Partial<Record<ProgramGlow, number>> = {
    red: 0xff4944, orange: 0xff9634, yellow: 0xffeb59, green: 0x63e665, blue: 0x429cff, purple: 0xb576ff, lamp: 0xfff5ab,
};
const glowColors = new Map(Object.entries(GLOWS).map(([name, color]) => [programGlow(name as ProgramGlow), color]));
const rainbow = [0xff4944, 0xff9634, 0xffeb59, 0x63e665, 0x42e5cc, 0x429cff, 0xb576ff, 0xff67be];
const rings = new Map<number, MobBody & { key: string }>();

export function programRing(name: string, now: number, calm: boolean): MobBody & { key: string } {
    const color = name === "glow:rainbow" ? (calm ? -1 : rainbow[Math.floor(now / 360) % rainbow.length]) : glowColors.get(name) ?? 0xfffdf0;
    let ring = rings.get(color);
    if (!ring) {
        const parts = color === -1 ? rainbow.map((hex, i) => part(hex, p => {
            const step = 2 * Math.PI / rainbow.length;
            p.arc(0, 0, 1, i * step, (i + 1) * step);
        }, { isLine: true })) : [part(color, discs([0, 0, 1]), { isLine: true })];
        rings.set(color, ring = { key: `glow:${color}`, reach: 1, parts });
    }
    return ring;
}

const LEVELS = 6;
const TRAIL_ALPHA = .36;
const ARC = -1;

class LineBatch {
    color = 0;
    width = 0;
    next?: LineBatch;
    readonly bands = Array.from({ length: LEVELS }, (): VisualEventItem[] => []);

    appendBand(ctx: CanvasRenderingContext2D, level: number): void {
        const band = this.bands[level];
        let lastX = NaN, lastY = NaN;
        for (let j = 0; j < band.length; j++) {
            const ev = band[j];
            if (ev.x !== lastX || ev.y !== lastY) ctx.moveTo(ev.x, ev.y);
            const to = ev.to!;
            ctx.lineTo(to.x, to.y);
            lastX = to.x;
            lastY = to.y;
        }
        band.length = 0;
    }

    draw(ctx: CanvasRenderingContext2D, colors: BodyColors, time: number, calm: boolean): void {
        ctx.strokeStyle = colors.fill(this.color);
        ctx.beginPath();
        if (this.width === ARC) {
            const arcs = this.bands[0];
            for (let i = 0; i < arcs.length; i++) {
                const { x, y, to } = arcs[i];
                const dx = to!.x - x, dy = to!.y - y;
                const bend = calm ? .045 : .045 + .014 * Math.sin(time + x + y);
                ctx.moveTo(x, y);
                ctx.lineTo(x + dx * .32 + dy * bend, y + dy * .32 - dx * bend);
                ctx.lineTo(x + dx * .61 - dy * bend, y + dy * .61 + dx * bend);
                ctx.lineTo(to!.x, to!.y);
            }
            ctx.globalAlpha = .84;
            ctx.lineWidth = 7;
            ctx.stroke();
            ctx.strokeStyle = "#fffdf0";
            ctx.lineWidth = 2;
            ctx.stroke();
            arcs.length = 0;
            return;
        }

        // Grow one path from fresh to fading. Each stroke covers the union, including round joins;
        // compensate for subsequent strokes so overlaps take the stronger alpha, never their sum.
        ctx.lineWidth = this.width;
        let alpha = 0;
        for (let i = LEVELS - 1; i >= 0; i--) {
            if (!this.bands[i].length) continue;
            const next = TRAIL_ALPHA * (i + 1) / LEVELS;
            if (alpha) {
                ctx.globalAlpha = (alpha - next) / (1 - next);
                ctx.stroke();
            }
            alpha = next;
            this.appendBand(ctx, i);
        }
        ctx.globalAlpha = alpha;
        ctx.stroke();
    }
}

/** Reuse storage at the high-water mark, including when the trail colour changes each tick. */
export class ProgramLines {
    private readonly pool: LineBatch[] = [];
    private readonly byColor = new Map<number, LineBatch>();
    private readonly lvlMinX = new Float64Array(LEVELS);
    private readonly lvlMinY = new Float64Array(LEVELS);
    private readonly lvlMaxX = new Float64Array(LEVELS);
    private readonly lvlMaxY = new Float64Array(LEVELS);
    private readonly lvlPad = new Float64Array(LEVELS);
    private layer?: CanvasRenderingContext2D;
    private dirtyX = 0;
    private dirtyY = 0;
    private dirtyW = 0;
    private dirtyH = 0;

    // Different colours or widths cannot share a stroke. Paint opaque joins on one reusable layer,
    // fading older bands before each fresher band so even a rainbow trail has no dark seams.
    private drawMixedTrails({ ctx, scale, originX, originY }: EntityDrawTarget, colors: BodyColors, used: number): void {
        const { width, height } = ctx.canvas;
        let x0 = width, y0 = height, x1 = 0, y1 = 0;
        for (let i = 0; i < LEVELS; i++) {
            if (this.lvlMinX[i] > this.lvlMaxX[i]) continue;
            const pad = this.lvlPad[i] * scale + 2;
            const lx0 = Math.max(0, Math.floor(this.lvlMinX[i] * scale + originX - pad));
            const ly0 = Math.max(0, Math.floor(this.lvlMinY[i] * scale + originY - pad));
            const lx1 = Math.min(width, Math.ceil(this.lvlMaxX[i] * scale + originX + pad));
            const ly1 = Math.min(height, Math.ceil(this.lvlMaxY[i] * scale + originY + pad));
            if (lx0 < x0) x0 = lx0;
            if (ly0 < y0) y0 = ly0;
            if (lx1 > x1) x1 = lx1;
            if (ly1 > y1) y1 = ly1;
        }
        const bw = x1 - x0, bh = y1 - y0;
        if (bw <= 0 || bh <= 0) {
            for (let j = 0; j < used; j++) {
                const batch = this.pool[j];
                if (batch.width === ARC) continue;
                for (let i = 0; i < LEVELS; i++) batch.bands[i].length = 0;
            }
            return;
        }

        const pen = this.layer ??= createTrackedCanvas(width, height).getContext("2d")!;
        if (pen.canvas.width !== width || pen.canvas.height !== height) {
            if (pen.canvas.width !== width) pen.canvas.width = width;
            if (pen.canvas.height !== height) pen.canvas.height = height;
            this.dirtyW = this.dirtyH = 0;
        } else if (this.dirtyW > 0 && this.dirtyH > 0) {
            pen.setTransform(1, 0, 0, 1, 0, 0);
            pen.clearRect(this.dirtyX, this.dirtyY, this.dirtyW, this.dirtyH);
            this.dirtyW = this.dirtyH = 0;
        }

        pen.save();
        pen.setTransform(1, 0, 0, 1, 0, 0);
        pen.beginPath();
        pen.rect(x0, y0, bw, bh);
        pen.clip();
        pen.setTransform(scale, 0, 0, scale, originX, originY);
        pen.lineCap = pen.lineJoin = "round";
        pen.fillStyle = "#000000";

        let strength = 0;
        let dx0 = width, dy0 = height, dx1 = 0, dy1 = 0;
        for (let i = 0; i < LEVELS; i++) {
            let levelPainted = false;
            for (let j = 0; j < used; j++) {
                const batch = this.pool[j];
                if (batch.width === ARC || !batch.bands[i].length) continue;
                if (strength && strength !== i + 1) {
                    const dw = dx1 - dx0, dh = dy1 - dy0;
                    if (dw > 0 && dh > 0) {
                        // Bounded destination-out multiplies existing alpha by strength/(i+1)
                        // only inside the already-painted sub-rect (avoiding full-canvas passes).
                        pen.setTransform(1, 0, 0, 1, 0, 0);
                        pen.globalCompositeOperation = "destination-out";
                        pen.globalAlpha = 1 - strength / (i + 1);
                        pen.fillRect(dx0, dy0, dw, dh);
                        pen.globalAlpha = 1;
                        pen.globalCompositeOperation = "source-over";
                        pen.setTransform(scale, 0, 0, scale, originX, originY);
                    }
                }
                strength = i + 1;
                levelPainted = true;
                pen.beginPath();
                batch.appendBand(pen, i);
                pen.lineWidth = batch.width;
                pen.strokeStyle = colors.fill(batch.color);
                pen.stroke();
            }
            if (levelPainted && this.lvlMinX[i] <= this.lvlMaxX[i]) {
                const pad = this.lvlPad[i] * scale + 2;
                const lx0 = Math.max(x0, Math.floor(this.lvlMinX[i] * scale + originX - pad));
                const ly0 = Math.max(y0, Math.floor(this.lvlMinY[i] * scale + originY - pad));
                const lx1 = Math.min(x1, Math.ceil(this.lvlMaxX[i] * scale + originX + pad));
                const ly1 = Math.min(y1, Math.ceil(this.lvlMaxY[i] * scale + originY + pad));
                if (lx0 < dx0) dx0 = lx0;
                if (ly0 < dy0) dy0 = ly0;
                if (lx1 > dx1) dx1 = lx1;
                if (ly1 > dy1) dy1 = ly1;
            }
        }
        pen.restore();
        this.dirtyX = x0;
        this.dirtyY = y0;
        this.dirtyW = bw;
        this.dirtyH = bh;

        if (strength > 0) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = TRAIL_ALPHA * strength / LEVELS;
            ctx.drawImage(pen.canvas, x0, y0, bw, bh, x0, y0, bw, bh);
        }
    }

    draw(target: EntityDrawTarget, events: readonly VisualEventItem[], colors: BodyColors, now: number, calm: boolean): void {
        const { ctx, scale, originX, originY } = target;
        const cw = ctx.canvas ? ctx.canvas.width : 0;
        const ch = ctx.canvas ? ctx.canvas.height : 0;
        const canCull = cw > 0 && ch > 0 && scale > 0;
        const viewMinX = canCull ? -originX / scale : -Infinity;
        const viewMaxX = canCull ? (cw - originX) / scale : Infinity;
        const viewMinY = canCull ? -originY / scale : -Infinity;
        const viewMaxY = canCull ? (ch - originY) / scale : Infinity;
        const aaPad = canCull ? 2 / scale : 0;

        for (let i = 0; i < LEVELS; i++) {
            this.lvlMinX[i] = Infinity;
            this.lvlMinY[i] = Infinity;
            this.lvlMaxX[i] = -Infinity;
            this.lvlMaxY[i] = -Infinity;
            this.lvlPad[i] = 0;
        }

        let used = 0, trails = 0;
        for (let i = 0; i < events.length; i++) {
            const ev = events[i];
            const to = ev.to;
            if (!to) continue;
            const isArc = ev.kind === VisualEventKind.ProgramArc;
            const x1 = ev.x, y1 = ev.y, x2 = to.x, y2 = to.y;
            const segMinX = x1 < x2 ? x1 : x2, segMaxX = x1 > x2 ? x1 : x2;
            const segMinY = y1 < y2 ? y1 : y2, segMaxY = y1 > y2 ? y1 : y2;
            if (canCull) {
                const pad = isArc
                    ? Math.max(segMaxX - segMinX, segMaxY - segMinY) * 0.08 + 6
                    : ev.radius + aaPad;
                if (segMaxX + pad < viewMinX || segMinX - pad > viewMaxX || segMaxY + pad < viewMinY || segMinY - pad > viewMaxY) {
                    continue;
                }
            }
            const width = isArc ? ARC : 2 * ev.radius;
            let batch = this.byColor.get(ev.color);
            while (batch && batch.width !== width) batch = batch.next;
            if (!batch) {
                if (!isArc) trails++;
                batch = this.pool[used++] ??= new LineBatch();
                batch.color = ev.color;
                batch.width = width;
                batch.next = this.byColor.get(ev.color);
                this.byColor.set(ev.color, batch);
            }
            const left = (ev.expiresAt - now) / ev.durationMs;
            const level = isArc ? 0 : left >= .2 ? LEVELS - 1 : Math.max(0, Math.ceil(left * 5 * LEVELS) - 1);
            batch.bands[level].push(ev);
            if (!isArc) {
                if (segMinX < this.lvlMinX[level]) this.lvlMinX[level] = segMinX;
                if (segMinY < this.lvlMinY[level]) this.lvlMinY[level] = segMinY;
                if (segMaxX > this.lvlMaxX[level]) this.lvlMaxX[level] = segMaxX;
                if (segMaxY > this.lvlMaxY[level]) this.lvlMaxY[level] = segMaxY;
                if (ev.radius > this.lvlPad[level]) this.lvlPad[level] = ev.radius;
            }
        }
        this.byColor.clear();
        if (used === 0) return;

        ctx.save();
        if (trails > 1) this.drawMixedTrails(target, colors, used);
        ctx.setTransform(scale, 0, 0, scale, originX, originY);
        ctx.lineCap = ctx.lineJoin = "round";
        for (let i = 0; i < used; i++) {
            const batch = this.pool[i];
            if (trails <= 1 || batch.width === ARC) batch.draw(ctx, colors, now * .009, calm);
        }
        ctx.restore();
    }
}
