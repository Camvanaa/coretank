import { RARITIES } from "../../../shared/src";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { originOf, SEAMS } from "../../../shared/src/world";
import { usualRarity, zoneOverview } from "../../../shared/src/zoneMap";
import { safeBiomeMapColor, safeZoneTheme } from "../hud/dungeonMap";
import { WORLD_CELL, WORLD_ZONES, worldBounds, zoneWorldRect } from "../hud/worldMapMath";
import { isTouch } from "../ui/arena/dom";
import { canvasEpoch, createTrackedCanvas, releaseCanvasBacking } from "./canvasGuard";
import { DIFFICULTY_WALL_COLOR, paintWorldZoneMap } from "./layeredGround";
import { SEAM_WEATHER_STYLES } from "./seamWeather";
import { knowsShortcut } from "./shortcutMemory";
import { drawSpiralWorldFeature } from "./spiralMap";

export type WorldMapViewMode = "biome" | "difficulty";

/**
 * Fixed per-region cached canvas sizes for the unified world map:
 * - Desktop co-op regions at 768×768 px for sharp 176×176 grids (~15.75 MiB across 7 regions)
 * - Touch co-op regions stay at 512×512 px (~7.00 MiB across 7 regions)
 * - Solo 68×68 region (Colosseum) at 256×256 px (0.25 MiB)
 * Switching biome/difficulty drops the previous view's canvases.
 */
export const WORLD_REGION_CANVAS_PX = { coop: 768, coopTouch: 512, solo: 256 } as const;

const SEA_DEEP = "#2d4a66";
const SEA_MID = "#375978";
const SEA_SHALLOW = "#466e91";
const SEA_WAVE = "#3b5f80";
const COAST_STROKE = "#1b242c";
const LAND_BASE_BIOME = "#46423e";
const LAND_BASE_DIFF = DIFFICULTY_WALL_COLOR;

interface WorldLandData {
    readonly midSea: Path2D;
    readonly shallowSea: Path2D;
    readonly land: Path2D;
    /** Deterministic flat wave dashes scattered in open sea (world coordinates). */
    readonly waves: readonly { readonly x: number; readonly y: number; readonly len: number }[];
    /** Per-zone owned cell indices (`r * n + c`) so bounding-box walls never overwrite a neighbouring region. */
    readonly ownedCells: ReadonlyMap<ZoneId, Uint32Array>;
}

let cachedLand: WorldLandData | null = null;
let cachedView: WorldMapViewMode | null = null;
let cachedRegionEpoch = -1;
const regionCanvasCache = new Map<ZoneId, { readonly key: string; readonly canvas: HTMLCanvasElement }>();

function clearRegionCanvasCache(): void {
    for (const entry of regionCanvasCache.values()) releaseCanvasBacking(entry.canvas);
    regionCanvasCache.clear();
}

/** Deterministic smooth value noise in [-1, 1] for organic coastline wobble (never boxy squares). */
function coastNoise(x: number, y: number): number {
    return Math.sin(x * 0.17 + y * 0.11) * 0.55 + Math.cos(x * 0.08 - y * 0.21) * 0.45;
}

/**
 * Traces marching-squares contour loops of a binary grid `inside(col, row)` into a smooth closed `Path2D`
 * in world-plane units. Each grid sample sits at `(originCol + col * step, originRow + row * step) * WORLD_CELL`.
 */
function contourPath(
    cols: number,
    rows: number,
    originCol: number,
    originRow: number,
    step: number,
    inside: (c: number, r: number) => boolean
): Path2D {
    const next = new Map<number, number[]>();
    const stride = cols * 2 + 3;
    const key = (hx: number, hy: number) => hy * stride + hx;
    const addEdge = (x0: number, y0: number, x1: number, y1: number) => {
        const k = key(x0, y0);
        const list = next.get(k);
        if (list) list.push(key(x1, y1));
        else next.set(k, [key(x1, y1)]);
    };

    for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
            const tl = inside(c, r) ? 1 : 0;
            const tr = inside(c + 1, r) ? 2 : 0;
            const br = inside(c + 1, r + 1) ? 4 : 0;
            const bl = inside(c, r + 1) ? 8 : 0;
            const mask = tl | tr | br | bl;
            if (mask === 0 || mask === 15) continue;
            const tx = c * 2 + 1, ty = r * 2;
            const rx = c * 2 + 2, ry = r * 2 + 1;
            const bx = c * 2 + 1, by = r * 2 + 2;
            const lx = c * 2, ly = r * 2 + 1;
            switch (mask) {
                case 1: addEdge(tx, ty, lx, ly); break;
                case 2: addEdge(rx, ry, tx, ty); break;
                case 3: addEdge(rx, ry, lx, ly); break;
                case 4: addEdge(bx, by, rx, ry); break;
                case 5: addEdge(tx, ty, lx, ly); addEdge(bx, by, rx, ry); break;
                case 6: addEdge(bx, by, tx, ty); break;
                case 7: addEdge(bx, by, lx, ly); break;
                case 8: addEdge(lx, ly, bx, by); break;
                case 9: addEdge(tx, ty, bx, by); break;
                case 10: addEdge(rx, ry, tx, ty); addEdge(lx, ly, bx, by); break;
                case 11: addEdge(rx, ry, bx, by); break;
                case 12: addEdge(lx, ly, rx, ry); break;
                case 13: addEdge(tx, ty, rx, ry); break;
                case 14: addEdge(lx, ly, tx, ty); break;
            }
        }
    }

    const path = new Path2D();
    const cellToWorldX = (hx: number) => (originCol + hx * 0.5 * step) * WORLD_CELL;
    const cellToWorldY = (hy: number) => (originRow + hy * 0.5 * step) * WORLD_CELL;

    for (const start of next.keys()) {
        for (;;) {
            const firstList = next.get(start);
            if (!firstList || firstList.length === 0) break;
            const loop: [number, number][] = [];
            let cur = start;
            for (let guard = 0; guard < 64000; guard++) {
                const hx = cur % stride;
                const hy = (cur - hx) / stride;
                loop.push([cellToWorldX(hx), cellToWorldY(hy)]);
                const edges = next.get(cur);
                if (!edges || edges.length === 0) break;
                cur = edges.pop()!;
                if (cur === start) break;
            }
            if (loop.length < 3) continue;
            const n = loop.length;
            const last = loop[n - 1];
            const first = loop[0];
            path.moveTo((last[0] + first[0]) * 0.5, (last[1] + first[1]) * 0.5);
            for (let i = 0; i < n; i++) {
                const p = loop[i];
                const q = loop[(i + 1) % n];
                path.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) * 0.5, (p[1] + q[1]) * 0.5);
            }
            path.closePath();
        }
    }
    return path;
}

/**
 * Computes the organic continent & Colosseum-island coastline, shallow/mid sea shelves, and exact
 * Voronoi land-ownership masks ONCE from the walkable cells of the existing regions (0 bytes of GPU canvas memory).
 */
function getWorldLandData(): WorldLandData {
    if (cachedLand) return cachedLand;
    const b = worldBounds(24);
    const originCol = Math.floor(b.left / WORLD_CELL);
    const originRow = Math.floor(b.top / WORLD_CELL);
    const cols = Math.ceil(b.width / WORLD_CELL) + 2;
    const rows = Math.ceil(b.height / WORLD_CELL) + 2;
    const total = cols * rows;

    const dist = new Int16Array(total).fill(999);
    const owner = new Int8Array(total).fill(-1);
    const queue = new Int32Array(total);
    let qh = 0, qt = 0;

    // Seed distance 0 on every walkable/water/shortcut cell of existing regions
    for (let zi = 0; zi < WORLD_ZONES.length; zi++) {
        const id = WORLD_ZONES[zi];
        const origin = originOf(id);
        if (!origin) continue;
        const [ox, oy] = origin;
        const map = zoneOverview(id);
        const n = map.tiles.length;
        for (let r = 0; r < n; r++) {
            const line = map.tiles[r];
            for (let c = 0; c < n; c++) {
                if (line[c] === "#") continue;
                const gx = ox + c - originCol;
                const gy = oy + r - originRow;
                if (gx < 1 || gy < 1 || gx >= cols - 1 || gy >= rows - 1) continue;
                const idx = gy * cols + gx;
                if (dist[idx] === 0) continue;
                dist[idx] = 0;
                owner[idx] = zi;
                queue[qt++] = idx;
            }
        }
    }

    // Multi-source BFS up to 24 cells outward (covers outer sea shelves + exact Voronoi ownership)
    while (qh < qt) {
        const cur = queue[qh++];
        const nd = dist[cur] + 1;
        if (nd > 24) continue;
        const own = owner[cur];
        const cx = cur % cols;
        const cy = (cur - cx) / cols;
        if (cx > 1 && dist[cur - 1] > nd) { dist[cur - 1] = nd; owner[cur - 1] = own; queue[qt++] = cur - 1; }
        if (cx < cols - 2 && dist[cur + 1] > nd) { dist[cur + 1] = nd; owner[cur + 1] = own; queue[qt++] = cur + 1; }
        if (cy > 1 && dist[cur - cols] > nd) { dist[cur - cols] = nd; owner[cur - cols] = own; queue[qt++] = cur - cols; }
        if (cy < rows - 2 && dist[cur + cols] > nd) { dist[cur + cols] = nd; owner[cur + cols] = own; queue[qt++] = cur + cols; }
    }

    // Subsample at step=2 cells for smooth marching-squares organic contours matching world.png
    const step = 2;
    const sCols = Math.floor(cols / step);
    const sRows = Math.floor(rows / step);
    const sampleDist = (sc: number, sr: number) => dist[sr * step * cols + sc * step];
    const wobble = (sc: number, sr: number) => coastNoise(originCol + sc * step, originRow + sr * step);

    // Rock too wide for the coast to reach across is land as well, not a lake: gaps that lie within a single region are filled
    const isLand = (c: number, r: number): boolean => sampleDist(c, r) + wobble(c, r) * 1.1 <= 5.2;
    const filled = new Uint8Array(sCols * sRows), seen = new Uint8Array(sCols * sRows);
    for (let start = 0; start < seen.length; start++) {
        if (seen[start] || isLand(start % sCols, Math.floor(start / sCols))) continue;
        const gap = [start], zi = owner[Math.floor(start / sCols) * step * cols + (start % sCols) * step];
        const [ox, oy] = zi < 0 ? [0, 0] : originOf(WORLD_ZONES[zi])!, n = zi < 0 ? 0 : zoneOverview(WORLD_ZONES[zi]).tiles.length;
        let inside = true;
        seen[start] = 1;
        for (const at of gap) {
            const c = at % sCols, r = (at - c) / sCols, col = originCol + c * step - ox, row = originRow + r * step - oy;
            if (col < 0 || row < 0 || col >= n || row >= n) inside = false;
            for (const [nc, nr] of [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]]) {
                const next = nr * sCols + nc;
                if (nc < 0 || nr < 0 || nc >= sCols || nr >= sRows || seen[next] || isLand(nc, nr)) continue;
                seen[next] = 1;
                gap.push(next);
            }
        }
        if (inside) for (const at of gap) filled[at] = 1;
    }

    // Collect Voronoi-owned cells for each zone (within 8 cells of walkable land, comfortably beyond the coast, and in filled gaps)
    const ownedCells = new Map<ZoneId, Uint32Array>();
    for (let zi = 0; zi < WORLD_ZONES.length; zi++) {
        const id = WORLD_ZONES[zi];
        const origin = originOf(id);
        if (!origin) continue;
        const [ox, oy] = origin;
        const n = zoneOverview(id).tiles.length;
        const list: number[] = [];
        for (let r = 0; r < n; r++) {
            const gy = oy + r - originRow;
            const rowOff = gy * cols;
            for (let c = 0; c < n; c++) {
                const idx = rowOff + (ox + c - originCol);
                if (owner[idx] !== zi) continue;
                const sample = Math.floor(gy / step) * sCols + Math.floor((ox + c - originCol) / step);
                if (dist[idx] <= 8 || filled[sample]) list.push(r * n + c);
            }
        }
        ownedCells.set(id, Uint32Array.from(list));
    }

    const midSea = contourPath(sCols, sRows, originCol, originRow, step, (c, r) => sampleDist(c, r) + wobble(c, r) * 1.7 <= 20.0);
    const shallowSea = contourPath(sCols, sRows, originCol, originRow, step, (c, r) => sampleDist(c, r) + wobble(c, r) * 1.4 <= 11.5);
    const land = contourPath(sCols, sRows, originCol, originRow, step, (c, r) => isLand(c, r) || filled[r * sCols + c] === 1);

    // Calm flat wave dashes scattered in open sea (strictly beyond midSea)
    const waves: { x: number; y: number; len: number }[] = [];
    for (let r = 16; r < rows - 16; r += 22) {
        for (let c = 16; c < cols - 16; c += 30) {
            const jx = ((r * 7 + c * 3) % 13) - 6;
            const jy = ((r * 5 + c * 11) % 9) - 4;
            const gx = c + jx, gy = r + jy;
            if (gx < 4 || gy < 4 || gx >= cols - 4 || gy >= rows - 4) continue;
            if (dist[gy * cols + gx] < 22) continue;
            waves.push({
                x: (originCol + gx) * WORLD_CELL,
                y: (originRow + gy) * WORLD_CELL,
                len: 4200 + ((gx * 13 + gy * 17) % 3) * 1400,
            });
        }
    }

    cachedLand = { midSea, shallowSea, land, waves, ownedCells };
    return cachedLand;
}

/**
 * Returns the cached fixed-resolution offscreen canvas for one region in `view` mode.
 * Keeps at most one view cached to stay light on phones.
 */
export function getWorldRegionCanvas(zoneId: ZoneId, view: WorldMapViewMode): HTMLCanvasElement {
    const ep = canvasEpoch();
    if (cachedView !== view || cachedRegionEpoch !== ep) {
        clearRegionCanvasCache();
        cachedView = view;
        cachedRegionEpoch = ep;
    }
    const px = zoneId === "colosseum"
        ? WORLD_REGION_CANVAS_PX.solo
        : isTouch() ? WORLD_REGION_CANVAS_PX.coopTouch : WORLD_REGION_CANVAS_PX.coop;
    const key = `${view}:${knowsShortcut(zoneId) ? 1 : 0}:${px}`;
    const existing = regionCanvasCache.get(zoneId);
    if (existing && existing.key === key) return existing.canvas;
    if (existing) releaseCanvasBacking(existing.canvas);

    const landData = getWorldLandData();
    const canvas = createTrackedCanvas(px, px);
    const ctx = canvas.getContext("2d")!;

    const map = zoneOverview(zoneId);
    const theme = safeZoneTheme(zoneId);
    const fit = px / map.width;
    ctx.fillStyle = view === "difficulty" ? DIFFICULTY_WALL_COLOR : theme.mapWall;
    ctx.fillRect(0, 0, px, px);
    paintWorldZoneMap(ctx, zoneId, fit, theme.mapWall, view);

    // Clear the thin outer rectangle stroke across connected seam openings so roads merge seamlessly.
    const origin = originOf(zoneId);
    const n = map.tiles.length;
    if (origin) {
        const [ox, oy] = origin;
        for (const seam of SEAMS) {
            if (!seam.between.includes(zoneId)) continue;
            const first = seam.between[0] === zoneId;
            const startC = seam.axis === "h" ? seam.from - ox : first ? n - 2 : 0;
            const endC = seam.axis === "h" ? seam.to - ox : first ? n - 1 : 1;
            const startR = seam.axis === "v" ? seam.from - oy : first ? n - 2 : 0;
            const endR = seam.axis === "v" ? seam.to - oy : first ? n - 1 : 1;
            for (let r = Math.max(0, startR); r <= Math.min(n - 1, endR); r++) {
                for (let c = Math.max(0, startC); c <= Math.min(n - 1, endC); c++) {
                    if (map.tiles[r][c] === "#") continue;
                    const area = map.layers.area(c, r);
                    ctx.fillStyle = view === "difficulty"
                        ? RARITIES[usualRarity({ area })]?.color ?? "#4d52e3"
                        : safeBiomeMapColor(area.biome);
                    ctx.fillRect(c * WORLD_CELL * fit - 0.5, r * WORLD_CELL * fit - 0.5, WORLD_CELL * fit + 1, WORLD_CELL * fit + 1);
                }
            }
        }
    }

    // Mask to this region's exact Voronoi-owned land cells so outer # wall corners never paint over neighbouring regions.
    const owned = landData.ownedCells.get(zoneId);
    if (owned) {
        const mask = new Path2D();
        const cellPx = WORLD_CELL * fit;
        const pad = 0.35;
        for (let i = 0; i < owned.length; i++) {
            const code = owned[i];
            const c = code % n;
            const r = (code - c) / n;
            mask.rect(c * cellPx - pad, r * cellPx - pad, cellPx + pad * 2, cellPx + pad * 2);
        }
        ctx.save();
        ctx.globalCompositeOperation = "destination-in";
        ctx.fillStyle = "#ffffff";
        ctx.fill(mask);
        ctx.restore();
    }

    regionCanvasCache.set(zoneId, { key, canvas });
    return canvas;
}

/**
 * Draws the entire connected world (sea, coastal shelves, organic landmass coastline, all existing regions,
 * and subtle seam throat markers) onto `ctx` using the current world-plane camera transform.
 */
export function drawWorldLandmass(
    ctx: CanvasRenderingContext2D,
    view: WorldMapViewMode,
    camX: number,
    camY: number,
    scale: number,
    bw: number,
    bh: number,
    dpr: number
): void {
    const landData = getWorldLandData();

    // 1. Deep ocean background
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = SEA_DEEP;
    ctx.fillRect(0, 0, bw, bh);

    // Enter world-plane coordinates (device pixels)
    const devScale = scale * dpr;
    ctx.save();
    ctx.setTransform(devScale, 0, 0, devScale, bw * 0.5 - camX * devScale, bh * 0.5 - camY * devScale);

    // 2. Calm open-sea wave ticks
    ctx.strokeStyle = SEA_WAVE;
    ctx.lineWidth = 1.6 * dpr / devScale;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i < landData.waves.length; i++) {
        const w = landData.waves[i];
        ctx.moveTo(w.x - w.len * 0.5, w.y);
        ctx.lineTo(w.x + w.len * 0.5, w.y);
    }
    ctx.stroke();

    // 3. Flat coastal shelf bands (matching world.png)
    ctx.fillStyle = SEA_MID;
    ctx.fill(landData.midSea);
    ctx.fillStyle = SEA_SHALLOW;
    ctx.fill(landData.shallowSea);

    // 4. Organic landmass clipped interior + Voronoi-masked cached per-region canvases
    ctx.save();
    ctx.clip(landData.land);
    ctx.fillStyle = view === "difficulty" ? LAND_BASE_DIFF : LAND_BASE_BIOME;
    const b = worldBounds(24);
    ctx.fillRect(b.left, b.top, b.width, b.height);

    ctx.imageSmoothingEnabled = true;
    for (const id of WORLD_ZONES) {
        const rect = zoneWorldRect(id);
        const atlas = getWorldRegionCanvas(id, view);
        ctx.drawImage(atlas, rect.left, rect.top, rect.width, rect.height);
    }

    // Subtle crisp border-weather stitch line right across each connected seam throat
    ctx.lineCap = "round";
    ctx.lineWidth = 2.2 * dpr / devScale;
    ctx.setLineDash([5 * dpr / devScale, 4 * dpr / devScale]);
    for (const seam of SEAMS) {
        const style = SEAM_WEATHER_STYLES[seam.weather];
        ctx.strokeStyle = style.bands[1]?.color ?? style.base;
        ctx.beginPath();
        if (seam.axis === "h") {
            const y = seam.line * WORLD_CELL;
            ctx.moveTo(seam.from * WORLD_CELL, y);
            ctx.lineTo((seam.to + 1) * WORLD_CELL, y);
        } else {
            const x = seam.line * WORLD_CELL;
            ctx.moveTo(x, seam.from * WORLD_CELL);
            ctx.lineTo(x, (seam.to + 1) * WORLD_CELL);
        }
        ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();

    // 5. Crisp flat coastline outline around the continent and Colosseum island
    ctx.strokeStyle = COAST_STROKE;
    ctx.lineWidth = 2.4 * dpr / devScale;
    ctx.lineJoin = "round";
    ctx.stroke(landData.land);

    // 6. Offshore Deep Spiral island, Fields eastern dock pier, and curved sea route
    drawSpiralWorldFeature(ctx, view, dpr, devScale);

    ctx.restore();
}
