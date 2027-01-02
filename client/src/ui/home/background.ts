import { WEAPONS, type BarrelStack } from "../../../../shared/src";
import { zoneMap, type Cell } from "../../../../shared/src/zoneMap";
import { account } from "../../account";
import { canvasEpoch, releaseCanvasBacking, trackCanvas } from "../../render/canvasGuard";
import { landmarksRevision } from "../../render/landmarks";
import type { WorldRenderer } from "../../render/world";
import type { ZoneId } from "../../render/zoneTheme";
import { isReducedMotion } from "../components/alloyFly";
import { renderBarrelTileSprite } from "../components/barrelCell";

/** The drift is slow enough for this; a phone paints less often still, so that it stays cool. */
const FRAME_MS = 32;
const FRAME_TOUCH_MS = 48;
const FADE_MS = 320;
/** Screen pixels per world unit at 1920 × 1080. */
const ZOOM = 0.54;

/** Where the player's barrels start, as shares of the window, and how they drift in pixels per second. */
const FLOATERS = [
    { x: 0.11, y: 0.18, dx: 11, dy: 4, tilt: -0.14, size: 46 },
    { x: 0.85, y: 0.22, dx: -10, dy: 5, tilt: 0.12, size: 48 },
    { x: 0.2, y: 0.72, dx: 9, dy: -5, tilt: -0.1, size: 44 },
    { x: 0.82, y: 0.74, dx: -12, dy: -4, tilt: 0.15, size: 50 },
    { x: 0.34, y: 0.12, dx: 8, dy: 6, tilt: 0.08, size: 42 },
    { x: 0.67, y: 0.86, dx: -9, dy: -6, tilt: -0.11, size: 42 },
    { x: 0.9, y: 0.5, dx: -11, dy: 3, tilt: 0.09, size: 44 },
    { x: 0.08, y: 0.52, dx: 10, dy: -3, tilt: -0.09, size: 42 },
] as const;

const coarse = window.matchMedia("(pointer: coarse)");
const spots = new Map<ZoneId, { readonly x: number; readonly y: number }>();
/** Places in cells for zones whose most open ground is not their quietest: in the Ruins that is a crossing with a star in its paving. */
const CHOSEN: Readonly<Partial<Record<ZoneId, readonly [number, number]>>> = { ruins: [40, 46] };

/** An open place on the ground the zone begins with, away from checkpoints and the Boss, so that little else is seen. */
function quietSpot(zone: ZoneId): { readonly x: number; readonly y: number } {
    let spot = spots.get(zone);
    if (!spot) {
        const map = zoneMap(zone);
        const chosen = CHOSEN[zone];
        if (chosen) {
            const [x, y] = map.fromPlan(...chosen);
            spot = { x, y };
            spots.set(zone, spot);
            return spot;
        }
        const ground = map.checkpoints[0].area.biome;
        const open = (c: Cell) => {
            let count = 0;
            for (let dx = -4; dx <= 4; dx++) {
                for (let dy = -2; dy <= 2; dy++) {
                    const cell = map.at(c.x + dx * map.size, c.y + dy * map.size);
                    if (cell?.area.biome === ground) count++;
                }
            }
            return count;
        };
        let best = 0;
        spot = map.cells[0];
        for (const c of map.cells) {
            if (c.tile === "B" || c.tile === "=" || c.depth >= 0.85 || map.checkpoints.some((p) => Math.hypot(p.x - c.x, p.y - c.y) <= 3400)) continue;
            const count = open(c);
            if (count > best) [best, spot] = [count, c];
        }
        spots.set(zone, spot);
    }
    return spot;
}

/** Behind the home page: the ground of the chosen zone with a few of the player's barrels, or the plain grid. */
export class HomeBackground {
    private scene = "";
    private paintedAt = -Infinity;
    private painted = "";
    private fadeFrom = -Infinity;
    private lastEpoch = -1;
    private readonly old = trackCanvas(document.createElement("canvas"));

    public constructor(private readonly renderer: WorldRenderer) {}

    /** The canvas showed something else meanwhile. */
    public reset(): void {
        this.scene = this.painted = "";
        this.fadeFrom = -Infinity;
    }

    /** `still` while something covers the page; `hideBarrels` omits drifting barrels for scene-based editors. */
    public paint(ctx: CanvasRenderingContext2D, zone: ZoneId | null, w: number, h: number, dpr: number, now: number, still: boolean, hideBarrels = false): boolean {
        const { canvas } = ctx;
        const ep = canvasEpoch();
        if (this.lastEpoch !== ep) {
            this.lastEpoch = ep;
            this.painted = "";
            this.fadeFrom = -Infinity;
            releaseCanvasBacking(this.old);
        }
        const scene = zone ?? "grid";
        const calm = isReducedMotion();
        if (scene !== this.scene) {
            if (this.scene && !calm) {
                this.old.width = canvas.width;
                this.old.height = canvas.height;
                this.old.getContext("2d")!.drawImage(canvas, 0, 0);
                this.fadeFrom = now;
            }
            this.scene = scene;
        }
        const fade = 1 - (now - this.fadeFrom) / FADE_MS;
        // Resizing clears the canvas; loading zones invalidates landmarks once
        const picture = `${scene}|${canvas.width}x${canvas.height}|${landmarksRevision()}|${ep}|${hideBarrels ? 0 : 1}`;
        const due = now - this.paintedAt >= (coarse.matches ? FRAME_TOUCH_MS : FRAME_MS);
        const recovering = this.renderer.isGroundRecovering;
        if (!recovering && picture === this.painted && fade <= 0 && (still || calm || !due)) return false;
        this.paintedAt = now;

        const time = calm || hideBarrels ? 0 : now;
        if (zone) {
            const { x, y } = quietSpot(zone);
            const scale = ZOOM * Math.max(w / 1920, h / 1080);
            this.renderer.drawBackdrop(ctx, zone, x + Math.cos(time / 18_000) * 420, y + Math.sin(time / 23_000) * 260, dpr, scale);
            if (!hideBarrels) this.drawBarrels(ctx, w, h, dpr, time / 1000);
        } else this.drawGrid(ctx, w, h, dpr, time);
        this.painted = fade > 0 || this.renderer.isGroundRecovering ? "" : picture;

        if (fade > 0) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = fade * fade;
            ctx.drawImage(this.old, 0, 0, canvas.width, canvas.height);
            ctx.globalAlpha = 1;
        }
        return true;
    }

    private drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number, time: number): void {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = this.renderer.palette.background;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "rgba(0, 0, 0, .08)";
        const step = 27 * Math.max(w / 1920, h / 1080);
        const shift = (time / 90) % step;
        for (let x = -shift; x < w; x += step) ctx.fillRect(x, 0, 1, h);
        for (let y = -shift; y < h; y += step) ctx.fillRect(0, y, w, 1);
    }

    private shown: { from: readonly BarrelStack[]; best: BarrelStack[] } | null = null;

    /** The rarest ones, each weapon once as long as there are enough. */
    private barrels(): BarrelStack[] {
        const from = account?.barrels ?? [];
        if (this.shown?.from === from) return this.shown.best;
        const orderOf = (kind: string) => {
            const idx = WEAPONS.findIndex((x) => x.id === kind);
            return idx >= 0 ? idx : WEAPONS.length;
        };
        const sorted = [...from].filter((b) => b.count > 0).sort((a, b) => b.rarity - a.rarity
            || orderOf(a.kind) - orderOf(b.kind));
        const first = sorted.filter((b, i) => sorted.findIndex((x) => x.kind === b.kind) === i);
        const best = [...first, ...sorted.filter((b) => !first.includes(b))].slice(0, FLOATERS.length);
        this.shown = { from, best };
        return best;
    }

    private drawBarrels(ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number, sec: number): void {
        const margin = 72;
        const wrap = (at: number, span: number) => ((((at + margin) % span) + span) % span) - margin;
        for (const [i, { kind, rarity }] of this.barrels().entries()) {
            const f = FLOATERS[i];
            const size = Math.round(f.size * (w < 640 ? 0.78 : 1));
            const bob = 1 + 0.03 * Math.sin(sec * 1.7 + i);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.translate(wrap(f.x * w + sec * f.dx, w + margin * 2), wrap(f.y * h + sec * f.dy, h + margin * 2));
            ctx.rotate(f.tilt + Math.sin(sec * 0.9 + i) * 0.08);
            ctx.scale(bob, bob);
            ctx.globalAlpha = 0.88;
            ctx.drawImage(renderBarrelTileSprite(kind, rarity, this.renderer.palette, size, dpr), -size / 2, -size / 2, size, size);
        }
        ctx.globalAlpha = 1;
    }
}
