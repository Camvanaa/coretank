import type { ClientEntity, WorldState } from "../protocol/state";
import { CellLayer, type CellView } from "./cellLayer";
import { mobTag } from "./mobLabels";
import { drawEyeMarker } from "./zoneTheme";

const PI2 = Math.PI * 2;
const CELL_SIZE = 500;

/** Deep Spiral battleground dimensions: 6000x6000 centered at (0, 0). */
export const SPIRAL_ARENA_SIZE = 6000;
export const SPIRAL_ARENA_HALF = SPIRAL_ARENA_SIZE / 2;

const STONE_BASE = "#b8c3cc";
const STONE_JOINT = "#a4b1bc";
const STONE_PARAPET_EDGE = "#434f5c";
const SEA_SHALLOW = "#466e91";
const SEA_DEEP = "#2d4a66";

export type SpiralCellPainter = (
    ctx: CanvasRenderingContext2D,
    col: number,
    row: number,
    l: number,
    t: number,
    r: number,
    b: number,
    half: number
) => void;

let richCellPainter: SpiralCellPainter | null = null;
let spiralArtRev = 0;

/** Registers the full Spiral island tile painter once `zones.<hash>.js` has loaded. */
export function registerSpiralGroundPainter(painter: SpiralCellPainter): void {
    richCellPainter = painter;
    spiralArtRev++;
}

/** Clears the registered Spiral tile painter (for isolated unit tests). */
export function clearSpiralGroundPainterForTest(): void {
    if (richCellPainter === null) return;
    richCellPainter = null;
    spiralArtRev++;
}

/** Flat playable fallback used only during the brief window before `zones.<hash>.js` arrives. */
function paintSpiralFallbackCell(
    ctx: CanvasRenderingContext2D,
    l: number,
    t: number,
    r: number,
    b: number,
    half: number
): void {
    const pad = 24;
    ctx.fillStyle = SEA_DEEP;
    ctx.fillRect(l - pad, t - pad, r - l + pad * 2, b - t + pad * 2);
    if (r < -half - 60 || l > half + 60 || b < -half - 60 || t > half + 60) return;
    ctx.beginPath();
    ctx.roundRect(-half, -half, half * 2, half * 2, 40);
    ctx.fillStyle = STONE_BASE;
    ctx.fill();
    ctx.strokeStyle = STONE_PARAPET_EDGE;
    ctx.lineWidth = 14;
    ctx.stroke();
}

/** Paints the Spiral sea and island flat base colors underneath the cached cells so the ground is never black. */
export function paintSpiralGroundFallback(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    camX: number,
    camY: number,
    scale: number,
    half = SPIRAL_ARENA_HALF
): void {
    ctx.globalAlpha = 1;
    ctx.fillStyle = SEA_DEEP;
    ctx.fillRect(0, 0, viewW, viewH);
    const ix = (-half - camX) * scale + viewW * 0.5;
    const iy = (-half - camY) * scale + viewH * 0.5;
    const iw = half * 2 * scale;
    const ih = half * 2 * scale;
    const x0 = Math.max(0, ix);
    const y0 = Math.max(0, iy);
    const x1 = Math.min(viewW, ix + iw);
    const y1 = Math.min(viewH, iy + ih);
    if (x1 > x0 && y1 > y0) {
        ctx.fillStyle = STONE_BASE;
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
}

/**
 * Cached CellLayer ground for the 6000x6000 Deep Spiral island arena.
 * Zero Fields map tiles, zero internal walls/shores/checkpoints.
 */
export class SpiralGroundLayer {
    private readonly cells = new CellLayer(false);
    private lastHalf = SPIRAL_ARENA_HALF;
    private lastArtRev = -1;

    public get isRecovering(): boolean {
        return this.cells.isRecovering;
    }

    public draw(ctx: CanvasRenderingContext2D, view: CellView, halfSize = SPIRAL_ARENA_HALF): void {
        const half = Math.max(500, Math.round(halfSize));
        if (half !== this.lastHalf || this.lastArtRev !== spiralArtRev) {
            this.cells.clear();
            this.lastHalf = half;
            this.lastArtRev = spiralArtRev;
        }
        const painter = richCellPainter;
        this.cells.draw(ctx, view, {
            cellSize: CELL_SIZE,
            halfW: half,
            halfH: half,
            state: () => 0,
            paint: (cellCtx, { col, row, area, scale, x0, y0 }) => {
                cellCtx.setTransform(scale, 0, 0, scale, -x0, -y0);
                if (painter) painter(cellCtx, col, row, area.l, area.t, area.r, area.b, half);
                else paintSpiralFallbackCell(cellCtx, area.l, area.t, area.r, area.b, half);
            },
        });
    }

    public clear(): void {
        this.cells.clear();
    }
}

/**
 * Draws the dedicated square minimap for the 6000x6000 Deep Spiral island arena.
 * Shows the island platform, sea edge, concentric court rings, known mobs, squadmates, and player arrow.
 */
export function drawSpiralArenaMinimap(
    ctx: CanvasRenderingContext2D,
    state: WorldState,
    width: number,
    height: number
): void {
    const arena = state.arena;
    const leftX = arena ? arena.leftX : -SPIRAL_ARENA_HALF;
    const topY = arena ? arena.topY : -SPIRAL_ARENA_HALF;
    const aw = Math.max(1, arena ? arena.rightX - arena.leftX : SPIRAL_ARENA_SIZE);
    const ah = Math.max(1, arena ? arena.bottomY - arena.topY : SPIRAL_ARENA_SIZE);

    // Sea backdrop + centered square island court with subtle margin
    ctx.fillStyle = SEA_DEEP;
    ctx.fillRect(0, 0, width, height);

    const pad = Math.max(4, Math.round(Math.min(width, height) * 0.06));
    const iw = width - pad * 2;
    const ih = height - pad * 2;
    const toX = (wx: number) => pad + Math.max(0, Math.min(1, (wx - leftX) / aw)) * iw;
    const toY = (wy: number) => pad + Math.max(0, Math.min(1, (wy - topY) / ah)) * ih;

    ctx.beginPath();
    ctx.roundRect(pad - 2, pad - 2, iw + 4, ih + 4, 5);
    ctx.fillStyle = SEA_SHALLOW;
    ctx.fill();

    ctx.beginPath();
    ctx.roundRect(pad, pad, iw, ih, 4);
    ctx.fillStyle = STONE_BASE;
    ctx.fill();
    ctx.strokeStyle = STONE_PARAPET_EDGE;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Subtle center ring and cross on minimap
    const cx = pad + iw * 0.5;
    const cy = pad + ih * 0.5;
    ctx.strokeStyle = STONE_JOINT;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.min(iw, ih) * 0.32, 0, PI2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, Math.min(iw, ih) * 0.12, 0, PI2);
    ctx.stroke();

    // Visible mob markers (helps track remaining targets in the 6000x6000 island)
    const entities: readonly ClientEntity[] = state.entityList;
    const visibleMobs: { x: number; y: number }[] = [];
    for (let i = 0; i < entities.length; i++) {
        const e = entities[i];
        if (e.parentKey !== 0 || e.renderOpacity <= 0.05) continue;
        const tag = mobTag(e);
        if (!tag || tag.isMinor) continue;
        visibleMobs.push({ x: e.worldX, y: e.worldY });
        const mx = toX(e.worldX);
        const my = toY(e.worldY);
        const isBig = tag.isBoss || e.renderSize >= 72 || tag.rarity >= 6;
        const r = isBig ? Math.max(3.6, iw * 0.032) : Math.max(2.1, iw * 0.018);
        ctx.beginPath();
        ctx.arc(mx, my, r, 0, PI2);
        ctx.fillStyle = isBig ? "#f14e54" : "#ff8588";
        ctx.fill();
        if (isBig) {
            ctx.strokeStyle = "#161b22";
            ctx.lineWidth = 1.2;
            ctx.stroke();
        }
    }

    // Low-frequency server radar marks for the last few planned stragglers outside viewport
    const radarMarks = state.spiral?.phase === "wave" ? state.spiral.marks : undefined;
    if (radarMarks && radarMarks.length > 0) {
        for (let i = 0; i < radarMarks.length; i++) {
            const mark = radarMarks[i];
            let dup = false;
            for (let j = 0; j < visibleMobs.length; j++) {
                const dx = visibleMobs[j].x - mark.x;
                const dy = visibleMobs[j].y - mark.y;
                if (dx * dx + dy * dy <= 220 * 220) { dup = true; break; }
            }
            if (dup) continue;
            const mx = toX(mark.x);
            const my = toY(mark.y);
            const isBig = Boolean(mark.boss);
            const r = isBig ? Math.max(3.6, iw * 0.032) : Math.max(2.6, iw * 0.022);
            ctx.beginPath();
            ctx.arc(mx, my, r, 0, PI2);
            ctx.fillStyle = isBig ? "#f14e54" : "#ff8588";
            ctx.fill();
            ctx.strokeStyle = "#161b22";
            ctx.lineWidth = isBig ? 1.2 : 1.1;
            ctx.stroke();
        }
    }

    for (const { x, y } of state.eyeMarkers) drawEyeMarker(ctx, toX(x), toY(y));

    // Squadmate golden diamonds
    const mateR = Math.max(3.4, Math.min(iw, ih) * 0.052);
    for (const mate of state.squad?.markers ?? []) {
        const mx = toX(mate.x);
        const my = toY(mate.y);
        ctx.beginPath();
        ctx.moveTo(mx, my - mateR);
        ctx.lineTo(mx + mateR, my);
        ctx.lineTo(mx, my + mateR);
        ctx.lineTo(mx - mateR, my);
        ctx.closePath();
        ctx.fillStyle = "#ffe869";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#161b22";
        ctx.stroke();
    }

    // Own player arrow (white with dark outline, or camera center dot when spectating)
    const player = state.getPlayer();
    if (player) {
        const unit = Math.max(5.0, Math.min(iw, ih) * 0.052);
        const halfBase = unit * Math.sqrt(3) * 0.5;
        ctx.save();
        ctx.translate(toX(player.worldX), toY(player.worldY));
        ctx.rotate(player.worldAngle);
        ctx.beginPath();
        ctx.moveTo(-0.75 * unit, halfBase);
        ctx.lineTo(-0.75 * unit, -halfBase);
        ctx.lineTo(1.5 * unit, 0);
        ctx.closePath();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = "#11151a";
        ctx.lineJoin = "round";
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.restore();
    } else if (state.camera) {
        ctx.beginPath();
        ctx.arc(toX(state.camera.cameraX), toY(state.camera.cameraY), 3.4, 0, PI2);
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#11151a";
        ctx.lineWidth = 1.6;
        ctx.fill();
        ctx.stroke();
    }
}
