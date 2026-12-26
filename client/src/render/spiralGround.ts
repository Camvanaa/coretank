import { hash } from "../../../shared/src/wavyOutline";
import type { ClientEntity, WorldState } from "../protocol/state";
import { CellLayer, type CellView } from "./cellLayer";
import { mobTag } from "./mobLabels";

const PI2 = Math.PI * 2;
const CELL_SIZE = 500;

/** Deep Spiral battleground dimensions: 6000x6000 centered at (0, 0). */
export const SPIRAL_ARENA_SIZE = 6000;
export const SPIRAL_ARENA_HALF = SPIRAL_ARENA_SIZE / 2;

// Calm cool coastal stone palette so blue/red tanks, bullets, elemental icons, and red Boss telegraphs pop clearly.
const STONE_BASE = "#b8c3cc";
const STONE_RING_LIGHT = "#c3cdd6";
const STONE_RING_SOFT = "#aebac4";
const STONE_JOINT = "#a4b1bc";
const STONE_SPIRAL = "#9fb0be";
const STONE_CENTER = "#c7d1da";
const STONE_PARAPET = "#7d8b99";
const STONE_PARAPET_TOP = "#96a4b2";
const STONE_PARAPET_EDGE = "#434f5c";
const COAST_FOAM = "#6b96b8";
const SEA_SHALLOW = "#466e91";
const SEA_MID = "#375978";
const SEA_DEEP = "#2d4a66";
const SEA_WAVE = "#3e6487";

/**
 * Paints one tile of the 6000x6000 Deep Spiral island ground and surrounding ocean cliffs.
 * Strictly flat solid colours, zero dark outlines on floor decor (preserving projectile/mob readability).
 */
function paintSpiralCell(
    ctx: CanvasRenderingContext2D,
    col: number,
    row: number,
    l: number,
    t: number,
    r: number,
    b: number,
    half: number
): void {
    const pad = 24;
    const w = r - l + pad * 2;
    const h = b - t + pad * 2;

    const fullyInside = l >= -half + 160 && r <= half - 160 && t >= -half + 160 && b <= half - 160;
    const fullyOutside = r < -half - 280 || l > half + 280 || b < -half - 280 || t > half + 280;

    // 1. Ocean exterior
    if (!fullyInside) {
        ctx.fillStyle = SEA_DEEP;
        ctx.fillRect(l - pad, t - pad, w, h);

        // Flat coastal water bands around the island square
        const drawSeaBand = (margin: number, corner: number, color: string) => {
            const x0 = -half - margin;
            const span = (half + margin) * 2;
            ctx.beginPath();
            ctx.roundRect(x0, x0, span, span, corner);
            ctx.fillStyle = color;
            ctx.fill();
        };
        drawSeaBand(680, 260, SEA_MID);
        drawSeaBand(310, 170, SEA_SHALLOW);
        drawSeaBand(92, 110, COAST_FOAM);

        // Subtle flat wave dashes in open ocean cells
        const waveSeed = hash(col, row, 41);
        if (fullyOutside && waveSeed > 0.42) {
            const wx = l + 110 + hash(col, row, 42) * 280;
            const wy = t + 110 + hash(col, row, 43) * 280;
            const wlen = 90 + hash(col, row, 44) * 120;
            ctx.strokeStyle = SEA_WAVE;
            ctx.lineWidth = 10;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(wx - wlen * 0.5, wy);
            ctx.lineTo(wx + wlen * 0.5, wy);
            ctx.stroke();
        }
    }

    if (fullyOutside) return;

    // 2. Island stone platform (exact 6000x6000 playable court with chamfered outer parapet)
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-half - 58, -half - 58, (half + 58) * 2, (half + 58) * 2, 86);
    ctx.fillStyle = STONE_PARAPET_EDGE;
    ctx.fill();

    ctx.beginPath();
    ctx.roundRect(-half - 40, -half - 40, (half + 40) * 2, (half + 40) * 2, 72);
    ctx.fillStyle = STONE_PARAPET;
    ctx.fill();

    ctx.beginPath();
    ctx.roundRect(-half - 16, -half - 16, (half + 16) * 2, (half + 16) * 2, 54);
    ctx.fillStyle = STONE_PARAPET_TOP;
    ctx.fill();

    // Inner playable 6000x6000 floor clip
    ctx.beginPath();
    ctx.roundRect(-half, -half, half * 2, half * 2, 40);
    ctx.fillStyle = STONE_BASE;
    ctx.fill();
    ctx.clip();

    // Subtle concentric arena rings for instant distance-to-center / distance-to-edge spatial orientation
    const rings: readonly [number, string][] = [
        [2740, STONE_RING_SOFT],
        [2580, STONE_BASE],
        [1920, STONE_RING_LIGHT],
        [1780, STONE_BASE],
        [1140, STONE_RING_SOFT],
        [1020, STONE_BASE],
        [520, STONE_RING_LIGHT],
        [320, STONE_CENTER],
    ];
    for (const [radius, color] of rings) {
        if (l > radius + 10 || r < -radius - 10 || t > radius + 10 || b < -radius - 10) continue;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.fillStyle = color;
        ctx.fill();
    }

    // Subtle inlaid stone spiral arms radiating gently from (0, 0) (low contrast, never distracts from combat)
    if (l < 2450 && r > -2450 && t < 2450 && b > -2450) {
        ctx.strokeStyle = STONE_SPIRAL;
        ctx.lineWidth = 34;
        ctx.lineCap = "round";
        for (let arm = 0; arm < 2; arm++) {
            const offset = arm * Math.PI;
            ctx.beginPath();
            const steps = 60;
            for (let i = 0; i <= steps; i++) {
                const f = i / steps;
                const a = offset + f * Math.PI * 2.1;
                const rad = 180 + f * 2240;
                const px = Math.cos(a) * rad;
                const py = Math.sin(a) * rad;
                if (i === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            }
            ctx.stroke();
        }
    }

    // Soft 8-way radial stone joints (muted flat lines, no dark stroke)
    ctx.strokeStyle = STONE_JOINT;
    ctx.lineWidth = 6;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.moveTo(Math.cos(a) * 320, Math.sin(a) * 320);
        ctx.lineTo(Math.cos(a) * 2980, Math.sin(a) * 2980);
    }
    ctx.stroke();

    // Subtle square stone slab grid lines every 500 units (inset cleanly so tile seams stay crisp)
    ctx.strokeStyle = "rgba(74, 90, 106, 0.09)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(l, t + 2);
    ctx.lineTo(r, t + 2);
    ctx.moveTo(l + 2, t);
    ctx.lineTo(l + 2, b);
    ctx.stroke();

    // Central compass/spiral medallion at (0, 0)
    if (l < 220 && r > -220 && t < 220 && b > -220) {
        ctx.beginPath();
        ctx.arc(0, 0, 140, 0, PI2);
        ctx.fillStyle = STONE_RING_SOFT;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(0, 0, 74, 0, PI2);
        ctx.fillStyle = STONE_CENTER;
        ctx.fill();

        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
            const a = (i * Math.PI) / 4;
            const d = i % 2 === 0 ? 115 : 54;
            const px = Math.cos(a) * d;
            const py = Math.sin(a) * d;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = STONE_SPIRAL;
        ctx.fill();
    }

    // Subtle weathered stone flagstones scattered deterministically per tile
    const s1 = hash(col, row, 17);
    if (s1 > 0.35) {
        const sx = l + 90 + hash(col, row, 18) * 300;
        const sy = t + 90 + hash(col, row, 19) * 300;
        const sw = 48 + hash(col, row, 20) * 64;
        const sh = 36 + hash(col, row, 21) * 48;
        ctx.fillStyle = s1 > 0.68 ? STONE_RING_LIGHT : STONE_RING_SOFT;
        ctx.beginPath();
        ctx.roundRect(sx - sw * 0.5, sy - sh * 0.5, sw, sh, 8);
        ctx.fill();
    }

    ctx.restore();

    // 3. Crisp inner boundary curb along the exact +-3000 playable edge
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-half, -half, half * 2, half * 2, 40);
    ctx.strokeStyle = STONE_PARAPET_EDGE;
    ctx.lineWidth = 14;
    ctx.stroke();

    // Parapet block notches spaced evenly around the sea wall
    const step = 250;
    ctx.strokeStyle = STONE_PARAPET_EDGE;
    ctx.lineWidth = 8;
    ctx.beginPath();
    for (let p = -half + step; p < half; p += step) {
        if (t <= -half + 10 && b >= -half - 60 && p >= l - 10 && p <= r + 10) {
            ctx.moveTo(p, -half - 40);
            ctx.lineTo(p, -half);
        }
        if (b >= half - 10 && t <= half + 60 && p >= l - 10 && p <= r + 10) {
            ctx.moveTo(p, half);
            ctx.lineTo(p, half + 40);
        }
        if (l <= -half + 10 && r >= -half - 60 && p >= t - 10 && p <= b + 10) {
            ctx.moveTo(-half - 40, p);
            ctx.lineTo(-half, p);
        }
        if (r >= half - 10 && l <= half + 60 && p >= t - 10 && p <= b + 10) {
            ctx.moveTo(half, p);
            ctx.lineTo(half + 40, p);
        }
    }
    ctx.stroke();
    ctx.restore();
}

/**
 * Cached CellLayer ground for the 6000x6000 Deep Spiral island arena.
 * Zero Fields map tiles, zero internal walls/shores/checkpoints.
 */
export class SpiralGroundLayer {
    private readonly cells = new CellLayer(false);
    private lastHalf = SPIRAL_ARENA_HALF;

    public draw(ctx: CanvasRenderingContext2D, view: CellView, halfSize = SPIRAL_ARENA_HALF): void {
        const half = Math.max(500, Math.round(halfSize));
        if (half !== this.lastHalf) {
            this.cells.clear();
            this.lastHalf = half;
        }
        this.cells.draw(ctx, view, {
            cellSize: CELL_SIZE,
            halfW: half,
            halfH: half,
            state: () => 0,
            paint: (cellCtx, { col, row, area, scale, x0, y0 }) => {
                cellCtx.setTransform(scale, 0, 0, scale, -x0, -y0);
                paintSpiralCell(cellCtx, col, row, area.l, area.t, area.r, area.b, half);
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
