import { RARITIES } from "../../../shared/src";
import type { Biome, WallMaterial, ZoneId } from "../../../shared/src/layeredMap";
import { noise } from "../../../shared/src/wavyOutline";
import { originOf, SEAMS, type Seam } from "../../../shared/src/world";
import { layoutOf, usualRarity, zoneOverview } from "../../../shared/src/zoneMap";
import { safeBiomeMapColor, safeZoneTheme } from "../hud/dungeonMap";
import { WORLD_CELL, WORLD_ZONES, worldBounds, zoneWorldRect } from "../hud/worldMapMath";
import { isTouch } from "../ui/arena/dom";
import { canvasEpoch, createTrackedCanvas, releaseCanvasBacking } from "./canvasGuard";
import { DIFFICULTY_WALL_COLOR, paintWorldZoneMap } from "./layeredGround";
import { knowsShortcut } from "./shortcutMemory";
import { drawSpiralWorldFeature } from "./spiralMap";
import { WALL } from "./wallLooks";
import { drawReliefPiece, placeRelief, type ReliefPiece, type Rgb } from "./worldRelief";

export type WorldMapViewMode = "biome" | "difficulty";

/**
 * Fixed per-region cached canvas sizes for the unified world map:
 * - Desktop co-op regions at 768×768 px for sharp 176×176 grids (~15.75 MiB across 7 regions)
 * - Touch co-op regions stay at 512×512 px (~7.00 MiB across 7 regions)
 * - Solo 76×76 region (Colosseum) at 256×256 px (0.25 MiB)
 * Switching biome/difficulty drops the previous view's canvases.
 */
export const WORLD_REGION_CANVAS_PX = { coop: 768, coopTouch: 512, solo: 256 } as const;

const SEA_DEEP = "#2d4a66";
const SEA_MID = "#375978";
const SEA_SHALLOW = "#466e91";
const SEA_WAVE = "#3b5f80";
const COAST_STROKE = "#1b242c";
const LAND_BASE_DIFF = DIFFICULTY_WALL_COLOR;

interface WorldLandData {
    readonly midSea: Path2D;
    readonly shallowSea: Path2D;
    readonly land: Path2D;
    /** Tight organic enclosure around Colosseum so its walled boundary stays unmistakable. */
    readonly colosseumLand: Path2D;
    /** Deterministic flat wave dashes scattered in open sea (world coordinates). */
    readonly waves: readonly { readonly x: number; readonly y: number; readonly len: number }[];
}

/** Rock and relief. Worked out apart from the land, which the minimap waits for. */
interface WorldRock {
    /** The rock of every cell of the plane near land, as places in `palette`, and the corner and size of that grid. */
    readonly rocks: Uint8Array;
    readonly palette: readonly { readonly wall: WallMaterial; readonly color: Rgb }[];
    /** 1 for the cells where some of it can be seen. */
    readonly bare: Uint8Array;
    readonly originCol: number;
    readonly originRow: number;
    readonly cols: number;
    readonly rows: number;
    /** What stands on the rock, from the back to the front, and of that what no region holds completely. */
    readonly relief: readonly ReliefPiece[];
    readonly between: readonly ReliefPiece[];
}

let cachedLand: WorldLandData | null = null;
let cachedRock: WorldRock | null = null;
let workOutRock: (() => WorldRock) | null = null;
function getWorldRock(): WorldRock {
    getWorldLandData();
    return cachedRock ??= workOutRock!();
}
let cachedRegionEpoch = -1;
const regionCanvasCache = new Map<string, { readonly key: string; readonly canvas: HTMLCanvasElement; /** Its rock is open until that of the continent is known. */ open: boolean }>();
const minimapSkirtCache = new Map<
    string,
    {
        readonly key: string;
        readonly canvas: HTMLCanvasElement;
        readonly left: number;
        readonly top: number;
        readonly span: number;
    }
>();

const MAX_REGION_CACHE_DESKTOP = 14;
const MAX_REGION_CACHE_TOUCH = 8;
const MAX_SKIRT_CACHE_DESKTOP = 4;
const MAX_SKIRT_CACHE_TOUCH = 2;
const MAX_WORLD_SHEET_DESKTOP = 2;
const MAX_WORLD_SHEET_TOUCH = 1;
export const MINIMAP_SKIRT_PX = { desktop: 512, touch: 384 } as const;
export const MINIMAP_SKIRT_PAD_CELLS = 32;
export const WORLD_SHEET_PX_PER_CELL = { desktop: 2.5, touch: 2.0 } as const;
const WORLD_SHEET_MARGIN_CELLS = 28;

export interface WorldSheet {
    readonly key: string;
    readonly canvas: HTMLCanvasElement;
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
    readonly pxPerCell: number;
}

const worldSheetCache = new Map<WorldMapViewMode, WorldSheet>();
let worldSheetBuild: {
    readonly view: WorldMapViewMode;
    readonly key: string;
    readonly canvas: HTMLCanvasElement;
    readonly ctx: CanvasRenderingContext2D;
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
    readonly pxPerCell: number;
    pass: number;
} | null = null;
let worldCacheRev = 0;

function bumpWorldCacheRev(): void {
    worldCacheRev++;
}

const warmOverviews = new Set<ZoneId>();

function warmZoneOverview(zoneId: ZoneId) {
    const ov = zoneOverview(zoneId);
    warmOverviews.add(zoneId);
    return ov;
}

/** True once the land of `zoneId` can be drawn from a cache: its names and marks come with it, never before it. */
export function isZoneDrawable(zoneId: ZoneId): boolean {
    return warmOverviews.has(zoneId) && (worldSheetCache.size > 0 || regionCanvasCache.has(`${zoneId}:biome`) || regionCanvasCache.has(`${zoneId}:difficulty`));
}

/** Monotonic counter bumped whenever an idle-warmed region, skirt, or continent sheet becomes ready. */
export function worldCacheVersion(): number {
    return worldCacheRev;
}

function clearWorldSheetBuild(): void {
    if (worldSheetBuild) {
        releaseCanvasBacking(worldSheetBuild.canvas);
        worldSheetBuild = null;
    }
}

function clearRegionCanvasCache(): void {
    for (const entry of regionCanvasCache.values()) releaseCanvasBacking(entry.canvas);
    regionCanvasCache.clear();
    for (const entry of minimapSkirtCache.values()) releaseCanvasBacking(entry.canvas);
    minimapSkirtCache.clear();
    for (const entry of worldSheetCache.values()) releaseCanvasBacking(entry.canvas);
    worldSheetCache.clear();
    clearWorldSheetBuild();
    if (rockSheetBuild) {
        releaseCanvasBacking(rockSheetBuild.canvas);
        rockSheetBuild = null;
    }
    releaseCanvasBacking(rockSheet?.canvas);
    rockSheet = null;
    bumpWorldCacheRev();
}

/** Diagnostic snapshot of world-map region, minimap-skirt, and continent-sheet canvas allocations. */
export function getWorldRegionCacheStats(): {
    readonly regionCount: number;
    readonly regionKeys: readonly string[];
    readonly regionBytes: number;
    readonly skirtCount: number;
    readonly skirtKeys: readonly string[];
    readonly skirtBytes: number;
    readonly worldSheetCount: number;
    readonly worldSheetBytes: number;
    readonly rockSheetBytes: number;
} {
    let regionBytes = 0;
    const regionKeys: string[] = [];
    for (const [id, entry] of regionCanvasCache) {
        regionKeys.push(id);
        regionBytes += entry.canvas.width * entry.canvas.height * 4;
    }
    let skirtBytes = 0;
    const skirtKeys: string[] = [];
    for (const [id, entry] of minimapSkirtCache) {
        skirtKeys.push(id);
        skirtBytes += entry.canvas.width * entry.canvas.height * 4;
    }
    let worldSheetBytes = 0;
    for (const entry of worldSheetCache.values()) {
        worldSheetBytes += entry.canvas.width * entry.canvas.height * 4;
    }
    const rockSheetBytes = rockSheet ? rockSheet.canvas.width * rockSheet.canvas.height * 4 : 0;
    return {
        regionCount: regionKeys.length,
        regionKeys,
        regionBytes,
        skirtCount: skirtKeys.length,
        skirtKeys,
        skirtBytes,
        worldSheetCount: worldSheetCache.size,
        worldSheetBytes,
        rockSheetBytes,
    };
}

/** Deterministic smooth value noise in [-1, 1] for organic coastline wobble (never boxy squares). */
function coastNoise(x: number, y: number): number {
    return Math.sin(x * 0.17 + y * 0.11) * 0.55 + Math.cos(x * 0.08 - y * 0.21) * 0.45;
}

/** Two-pass 8-neighbor Chamfer distance transform (10 orthogonal, 14 diagonal, in tenths of a cell). */
function chamferTransform(dist: Int32Array, owner: Int8Array | null, cols: number, rows: number): void {
    for (let r = 1; r < rows - 1; r++) {
        const off = r * cols;
        for (let c = 1; c < cols - 1; c++) {
            const i = off + c;
            let best = dist[i];
            let bo = owner ? owner[i] : -1;
            let v = dist[i - 1] + 10;
            if (v < best) { best = v; if (owner) bo = owner[i - 1]; }
            v = dist[i - cols] + 10;
            if (v < best) { best = v; if (owner) bo = owner[i - cols]; }
            v = dist[i - cols - 1] + 14;
            if (v < best) { best = v; if (owner) bo = owner[i - cols - 1]; }
            v = dist[i - cols + 1] + 14;
            if (v < best) { best = v; if (owner) bo = owner[i - cols + 1]; }
            dist[i] = best;
            if (owner) owner[i] = bo;
        }
    }
    for (let r = rows - 2; r >= 1; r--) {
        const off = r * cols;
        for (let c = cols - 2; c >= 1; c--) {
            const i = off + c;
            let best = dist[i];
            let bo = owner ? owner[i] : -1;
            let v = dist[i + 1] + 10;
            if (v < best) { best = v; if (owner) bo = owner[i + 1]; }
            v = dist[i + cols] + 10;
            if (v < best) { best = v; if (owner) bo = owner[i + cols]; }
            v = dist[i + cols - 1] + 14;
            if (v < best) { best = v; if (owner) bo = owner[i + cols - 1]; }
            v = dist[i + cols + 1] + 14;
            if (v < best) { best = v; if (owner) bo = owner[i + cols + 1]; }
            dist[i] = best;
            if (owner) owner[i] = bo;
        }
    }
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

// ---- Rock: one sheet for the whole continent ----

/** Every kind of wall in its own colour, then the one each region has most of in the colour of that region. */
const rockKinds = (): { readonly wall: WallMaterial; readonly color: Rgb }[] => [
    ...(Object.keys(WALL) as WallMaterial[]).map((wall) => ({ wall, color: rgbOf(WALL[wall].map) })),
    ...WORLD_ZONES.map((id) => ({ wall: mainWall(id), color: rgbOf(safeZoneTheme(id).mapWall) })),
];
const NO_ROCK = 255;
/** How many places around it decide the colour of a spot, each moved its own way: two rocks meet in as many flat steps, along outlines that no border follows. */
const STEPS = 4;
const SHIFT_GRID = 4;

function mainWall(zoneId: ZoneId): WallMaterial {
    const { tiles, layers } = zoneOverview(zoneId), used = new Map<WallMaterial, number>();
    tiles.forEach((line, r) => {
        for (let c = 0; c < line.length; c++) {
            const wall = layers.wall(c, r);
            if (!WALL[wall].plants) used.set(wall, (used.get(wall) ?? 0) + 1);
        }
    });
    return [...used].sort((a, b) => b[1] - a[1])[0][0];
}

function rgbOf(hex: string): Rgb {
    const n = parseInt(hex.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
}

const mixed = (a: Rgb, b: Rgb, t: number): string => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(" ")})`;

/** Where the `step`th place for a spot lies, in cells from it along one axis. */
const shift = (x: number, y: number, step: number, axis: 0 | 1): number =>
    noise(x, y, 27, 300 + step * 4 + axis) * 9 + noise(x, y, 8, 302 + step * 4 + axis) * 1.8;

function rockAt(land: Pick<WorldRock, "rocks" | "originCol" | "originRow" | "cols" | "rows">, x: number, y: number, step: number): number {
    const c = Math.floor(x + shift(x, y, step, 0)) - land.originCol, r = Math.floor(y + shift(x, y, step, 1)) - land.originRow;
    return c < 0 || r < 0 || c >= land.cols || r >= land.rows ? NO_ROCK : land.rocks[r * land.cols + c];
}

interface RockSheet {
    readonly canvas: HTMLCanvasElement;
    /** Its corner in cells of the plane, and its pixels to a cell. */
    readonly left: number;
    readonly top: number;
    readonly fine: number;
}
let rockSheet: RockSheet | null = null;
let rockSheetBuild: {
    readonly land: WorldRock;
    readonly fine: number;
    readonly w: number;
    readonly h: number;
    readonly nc: number;
    readonly shifts: readonly Float32Array[];
    readonly line: readonly Float32Array[];
    readonly canvas: HTMLCanvasElement;
    readonly ctx: CanvasRenderingContext2D;
    readonly image: ImageData;
    nextRow: number;
} | null = null;

/** Advances rock-sheet rasterization by at most `maxRows` rows so idle warming stays smooth (< ~12 ms/slice). */
function stepRockSheet(land: WorldRock, maxRows: number): boolean {
    if (rockSheet) return true;
    if (!rockSheetBuild || rockSheetBuild.land !== land) {
        if (rockSheetBuild) releaseCanvasBacking(rockSheetBuild.canvas);
        const fine = isTouch() ? 1 : 2, { cols, rows, originCol, originRow } = land;
        const w = cols * fine, h = rows * fine;
        const nc = Math.ceil(cols / SHIFT_GRID) + 2, nr = Math.ceil(rows / SHIFT_GRID) + 2;
        const shifts = Array.from({ length: STEPS * 2 }, (_, k) => {
            const field = new Float32Array(nc * nr);
            for (let j = 0; j < nr; j++) for (let i = 0; i < nc; i++) field[j * nc + i] = shift(originCol + i * SHIFT_GRID, originRow + j * SHIFT_GRID, k >> 1, (k & 1) as 0 | 1);
            return field;
        });
        const canvas = createTrackedCanvas(w, h), ctx = canvas.getContext("2d")!;
        const image = ctx.createImageData(w, h);
        const line = shifts.map(() => new Float32Array(nc));
        rockSheetBuild = { land, fine, w, h, nc, shifts, line, canvas, ctx, image, nextRow: 0 };
    }
    const b = rockSheetBuild;
    const { fine, w, h, nc, shifts, line, canvas, ctx, image } = b;
    const { cols, rows, rocks, bare, palette, originCol, originRow } = land;
    const data = image.data;
    const endRow = Math.min(h, b.nextRow + maxRows);
    for (let py = b.nextRow; py < endRow; py++) {
        const y = (py + .5) / fine, gy = y / SHIFT_GRID, j = Math.floor(gy), v = gy - j;
        for (let k = 0; k < shifts.length; k++) {
            const values = line[k], s = shifts[k];
            const row0 = j * nc, row1 = (j + 1) * nc;
            for (let i = 0; i < nc; i++) values[i] = s[row0 + i] * (1 - v) + s[row1 + i] * v;
        }
        const cellRowOff = Math.floor(y) * cols;
        for (let px = 0; px < w; px++) {
            const x = (px + .5) / fine;
            if (!bare[cellRowOff + Math.floor(x)]) continue;
            const gx = x / SHIFT_GRID, i = Math.floor(gx), u = gx - i;
            let red = 0, green = 0, blue = 0, count = 0;
            for (let k = 0; k < STEPS * 2; k += 2) {
                const fx = line[k], fy = line[k + 1];
                const sc = Math.floor(x + fx[i] + (fx[i + 1] - fx[i]) * u), sr = Math.floor(y + fy[i] + (fy[i + 1] - fy[i]) * u);
                if (sc < 0 || sr < 0 || sc >= cols || sr >= rows) continue;
                const rock = rocks[sr * cols + sc];
                if (rock === NO_ROCK) continue;
                const color = palette[rock].color;
                red += color[0]; green += color[1]; blue += color[2]; count++;
            }
            const o = (py * w + px) * 4, n = count || 1;
            data[o] = red / n; data[o + 1] = green / n; data[o + 2] = blue / n; data[o + 3] = count ? 255 : 0;
        }
    }
    b.nextRow = endRow;
    if (b.nextRow < h) return false;
    ctx.putImageData(image, 0, 0);
    rockSheet = { canvas, left: originCol, top: originRow, fine };
    rockSheetBuild = null;
    bumpWorldCacheRev();
    return true;
}

function getRockSheet(land: WorldRock): RockSheet {
    if (rockSheet) return rockSheet;
    while (!stepRockSheet(land, 10000)) { /* finish synchronously */ }
    return rockSheet!;
}

function drawRock(ctx: CanvasRenderingContext2D, land: WorldRock): void {
    const { canvas, left, top, fine } = getRockSheet(land);
    ctx.drawImage(canvas, left * WORLD_CELL, top * WORLD_CELL, canvas.width / fine * WORLD_CELL, canvas.height / fine * WORLD_CELL);
}

/** Draws pieces with `ctx` in units of the plane. */
function drawRelief(ctx: CanvasRenderingContext2D, pieces: readonly ReliefPiece[], left: number, top: number, right: number, bottom: number): void {
    ctx.save();
    ctx.scale(WORLD_CELL, WORLD_CELL);
    for (const piece of pieces) {
        const { x, y, r } = piece, reach = r * 1.3;
        if (x + reach < left / WORLD_CELL || x - reach > right / WORLD_CELL || y + reach < top / WORLD_CELL || y - reach > bottom / WORLD_CELL) continue;
        drawReliefPiece(ctx, piece);
    }
    ctx.restore();
}

// ---- Openings: the last ground of one map runs into the first of the next ----

/** The end of a map at an opening: each map starts with a strip of the other's ground and rock, which a map of both would show twice. */
interface SeamEnd {
    /** The ground behind the strip, and how many cells that is from the line. */
    readonly biome: Biome;
    readonly depth: number;
    /** The cells of the road up to there, and next to it. */
    readonly road: readonly { readonly c: number; readonly r: number; readonly d: number }[];
    /** Cells of the strip, as row * size + col: the ones to take for those behind it. */
    readonly strip: ReadonlySet<number>;
    readonly inward: readonly [dc: number, dr: number];
}
const SEAM_REACH = 16;
const seamEnds = new Map<string, SeamEnd>();

function seamEnd(seam: Seam, zoneId: ZoneId): SeamEnd {
    const id = `${seam.id}:${zoneId}:${layoutOf(zoneId)}`, known = seamEnds.get(id);
    if (known) return known;
    const { tiles, layers } = zoneOverview(zoneId), n = tiles.length, [ox, oy] = originOf(zoneId)!;
    const first = seam.between[0] === zoneId, across = seam.axis === "h";
    const inward: [number, number] = across ? [0, first ? -1 : 1] : [first ? -1 : 1, 0];
    const depthOf = (c: number, r: number) => { const at = across ? r : c; return first ? n - 1 - at : at; };
    const mouth: [number, number][] = [];
    for (let at = seam.from; at <= seam.to; at++) mouth.push(across ? [at - ox, first ? n - 1 : 0] : [first ? n - 1 : 0, at - oy]);
    const [mc, mr] = mouth[mouth.length >> 1], strange = layers.biome(mc, mr), rock = layers.wall(mc, mr);
    const spread = (holds: (c: number, r: number) => boolean, edge?: (c: number, r: number) => void): Set<number> => {
        const seen = new Set<number>(), queue = mouth.filter(([c, r]) => holds(c, r));
        for (const [c, r] of queue) seen.add(r * n + c);
        for (let i = 0; i < queue.length; i++) for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const c = queue[i][0] + dc, r = queue[i][1] + dr;
            if (c < 0 || r < 0 || c >= n || r >= n || seen.has(r * n + c)) continue;
            if (depthOf(c, r) < SEAM_REACH && holds(c, r)) { seen.add(r * n + c); queue.push([c, r]); }
            else edge?.(c, r);
        }
        return seen;
    };
    const behind = new Map<Biome, number>();
    let goesOn = false;
    const road = spread((c, r) => tiles[r][c] !== "#" && layers.biome(c, r) === strange, (c, r) => {
        const biome = layers.biome(c, r);
        if (tiles[r][c] === "#") return;
        if (biome === strange) goesOn = true;
        else behind.set(biome, (behind.get(biome) ?? 0) + 1);
    });
    const biome = goesOn ? strange : [...behind].sort((a, b) => b[1] - a[1])[0]?.[0] ?? strange;
    const strip = biome === strange ? new Set<number>() : spread((c, r) => layers.biome(c, r) === strange && layers.wall(c, r) === rock);
    const wide = new Set<number>();
    let depth = 1;
    for (const cell of road) {
        const c = cell % n, r = (cell - c) / n;
        depth = Math.max(depth, depthOf(c, r) + 1);
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (c + dc >= 0 && r + dr >= 0 && c + dc < n && r + dr < n) wide.add((r + dr) * n + c + dc);
    }
    const end: SeamEnd = { biome, depth, strip, inward, road: [...wide].map((cell) => ({ c: cell % n, r: Math.floor(cell / n), d: depthOf(cell % n, Math.floor(cell / n)) })) };
    seamEnds.set(id, end);
    return end;
}

/** The ground and rock of a map without the strips of its neighbours. */
function ownLayers(zoneId: ZoneId): { biome(c: number, r: number): Biome; wall(c: number, r: number): WallMaterial } {
    const { layers, tiles } = zoneOverview(zoneId), n = tiles.length;
    const ends = SEAMS.filter((seam) => seam.between.includes(zoneId)).map((seam) => seamEnd(seam, zoneId)).filter(({ strip }) => strip.size);
    return {
        biome: (c, r) => ends.find(({ strip }) => strip.has(r * n + c))?.biome ?? layers.biome(c, r),
        wall: (c, r) => {
            const end = ends.find(({ strip }) => strip.has(r * n + c));
            if (end) while (end.strip.has(r * n + c)) { c += end.inward[0]; r += end.inward[1]; }
            return layers.wall(c, r);
        },
    };
}

/** The road at an opening from the ground of this side to half of the other's. */
function seamRoad(seam: Seam, zoneId: ZoneId): { c: number; r: number; color: string }[] {
    const here = seamEnd(seam, zoneId), there = seamEnd(seam, seam.between[seam.between[0] === zoneId ? 1 : 0]);
    const from = rgbOf(safeBiomeMapColor(here.biome)), to = rgbOf(safeBiomeMapColor(there.biome));
    return here.road.map(({ c, r, d }) => {
        const share = .5 * (1 - (d + .5) / here.depth) + noise(c, r, 4, 411) * .04;
        return { c, r, color: mixed(from, to, Math.max(0, Math.min(.5, Math.round(share * 12) / 12))) };
    });
}

/**
 * Computes the organic solid continent coastline, shallow/mid sea shelves, Colosseum enclosure, the rock of every
 * cell and what stands on it ONCE from the cells of the existing regions (0 bytes of GPU canvas memory).
 */
function getWorldLandData(): WorldLandData {
    if (cachedLand) return cachedLand;
    const b = worldBounds(36);
    const originCol = Math.floor(b.left / WORLD_CELL);
    const originRow = Math.floor(b.top / WORLD_CELL);
    const cols = Math.ceil(b.width / WORLD_CELL) + 2;
    const rows = Math.ceil(b.height / WORLD_CELL) + 2;
    const total = cols * rows;

    const coopDist = new Int32Array(total).fill(1_000_000);
    const voronoiOwner = new Int8Array(total).fill(-1);
    const colDist = new Int32Array(total).fill(1_000_000);
    /** Distance to what no piece of relief may cover. A way that maps keep to themselves does not count: a gap would show it. */
    const room = new Int32Array(total).fill(1_000_000);

    // Seed distance 0 on every walkable/water/shortcut cell of existing regions
    for (let zi = 0; zi < WORLD_ZONES.length; zi++) {
        const id = WORLD_ZONES[zi];
        const origin = originOf(id);
        if (!origin) continue;
        const [ox, oy] = origin;
        const map = warmZoneOverview(id);
        const n = map.tiles.length;
        const isCol = id === "colosseum";
        for (let r = 0; r < n; r++) {
            const gy = oy + r - originRow;
            if (gy < 1 || gy >= rows - 1) continue;
            const rowOff = gy * cols;
            const line = map.tiles[r];
            for (let c = 0; c < n; c++) {
                const gx = ox + c - originCol;
                if (gx < 1 || gx >= cols - 1) continue;
                if (line[c] === "#") continue;
                const idx = rowOff + gx;
                if (line[c] !== "=") room[idx] = 0;
                if (isCol) {
                    colDist[idx] = 0;
                } else {
                    coopDist[idx] = 0;
                    voronoiOwner[idx] = zi;
                }
            }
        }
    }

    // Round Chamfer distance transforms (tenths of a cell): co-op continent & Colosseum enclosure separately
    chamferTransform(coopDist, voronoiOwner, cols, rows);
    chamferTransform(colDist, null, cols, rows);

    // Subsample at step=2 cells for smooth organic coastlines matching the world art style
    const step = 2;
    const sCols = Math.floor(cols / step);
    const sRows = Math.floor(rows / step);
    const sTotal = sCols * sRows;
    const wobble = (sc: number, sr: number) => coastNoise(originCol + sc * step, originRow + sr * step);

    // Morphological closing at radius 15 cells (150 tenths) bridges all inter-zone rock gaps
    // while keeping convex outer coasts (including Fields SE Spiral cove) at their natural curved shape.
    const CLOSE_TENTHS = 150;
    const COAST_TENTHS = 52;
    const dilated = new Uint8Array(sTotal);
    for (let r = 0; r < sRows; r++) {
        const gRow = r * step * cols;
        const sRow = r * sCols;
        for (let c = 0; c < sCols; c++) {
            const gIdx = gRow + c * step;
            if (Math.min(coopDist[gIdx], colDist[gIdx]) <= CLOSE_TENTHS) dilated[sRow + c] = 1;
        }
    }

    // Flood-fill outer ocean strictly from grid borders on the dilated mask (fills all enclosed interior cavities)
    const outerSea = new Uint8Array(sTotal);
    const seaDist = new Int32Array(sTotal).fill(1_000_000);
    const queue = new Int32Array(sTotal);
    let qh = 0, qt = 0;
    const pushSea = (i: number) => {
        if (outerSea[i] || dilated[i]) return;
        outerSea[i] = 1;
        seaDist[i] = 0;
        queue[qt++] = i;
    };
    for (let c = 0; c < sCols; c++) {
        pushSea(c);
        pushSea((sRows - 1) * sCols + c);
    }
    for (let r = 0; r < sRows; r++) {
        pushSea(r * sCols);
        pushSea(r * sCols + sCols - 1);
    }
    while (qh < qt) {
        const cur = queue[qh++];
        const cx = cur % sCols;
        const cy = (cur - cx) / sCols;
        if (cx > 0) pushSea(cur - 1);
        if (cx < sCols - 1) pushSea(cur + 1);
        if (cy > 0) pushSea(cur - sCols);
        if (cy < sRows - 1) pushSea(cur + sCols);
    }

    // Chamfer distance inward from outer sea (each subsample step = 2 cells -> 10 units = 20 tenths of a cell)
    chamferTransform(seaDist, null, sCols, sRows);

    // Erode outer sea inward by (CLOSE - COAST) cells so outer coastline stays naturally hugged to walkable land
    const erodeTenths = CLOSE_TENTHS - COAST_TENTHS;
    const landMask = new Uint8Array(sTotal);
    const colMask = new Uint8Array(sTotal);
    for (let r = 0; r < sRows; r++) {
        const gRow = r * step * cols;
        const sRow = r * sCols;
        for (let c = 0; c < sCols; c++) {
            const si = sRow + c;
            const gi = gRow + c * step;
            const w = wobble(c, r);
            const rawMin = Math.min(coopDist[gi], colDist[gi]);
            const seaTenths = seaDist[si] * step;
            if (rawMin + w * 11 <= COAST_TENTHS || seaTenths + w * 11 > erodeTenths) {
                landMask[si] = 1;
            }
            if (colDist[gi] + w * 6 <= 46) {
                colMask[si] = 1;
            }
        }
    }

    // Distance outward from final solid landmass for smooth outer sea shelf bands & open-sea wave ticks
    const fromLand = new Int32Array(sTotal).fill(1_000_000);
    for (let i = 0; i < sTotal; i++) {
        if (landMask[i]) fromLand[i] = 0;
    }
    chamferTransform(fromLand, null, sCols, sRows);

    const midSea = contourPath(sCols, sRows, originCol, originRow, step, (c, r) => fromLand[r * sCols + c] * step + wobble(c, r) * 16 <= 145);
    const shallowSea = contourPath(sCols, sRows, originCol, originRow, step, (c, r) => fromLand[r * sCols + c] * step + wobble(c, r) * 12 <= 64);
    const land = contourPath(sCols, sRows, originCol, originRow, step, (c, r) => landMask[r * sCols + c] === 1);
    const colosseumLand = contourPath(sCols, sRows, originCol, originRow, step, (c, r) => colMask[r * sCols + c] === 1);

    // Calm flat wave dashes scattered in open sea (strictly beyond midSea)
    const waves: { x: number; y: number; len: number }[] = [];
    // Past the grid too: a wide page shows more sea than that
    const turn = (v: number, n: number) => ((v % n) + n) % n;
    for (let r = 20 - 22 * 14; r < rows + 22 * 14; r += 22) {
        for (let c = 20 - 30 * 20; c < cols + 30 * 20; c += 30) {
            const gx = c + turn(r * 7 + c * 3, 13) - 6, gy = r + turn(r * 5 + c * 11, 9) - 4;
            const sc = Math.floor(gx / step), sr = Math.floor(gy / step);
            if (sc >= 0 && sr >= 0 && sc < sCols && sr < sRows && fromLand[sr * sCols + sc] * step < 168) continue;
            waves.push({
                x: (originCol + gx) * WORLD_CELL,
                y: (originRow + gy) * WORLD_CELL,
                len: 4200 + turn(gx * 13 + gy * 17, 3) * 1400,
            });
        }
    }

    workOutRock = () => {
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
            const si = Math.min(sRows - 1, Math.floor(r / step)) * sCols + Math.min(sCols - 1, Math.floor(c / step));
            if (!landMask[si] || colMask[si]) room[r * cols + c] = 0;
        }
        chamferTransform(room, null, cols, rows);
        const toRock = room.map((d) => d ? 0 : 1_000_000);
        chamferTransform(toRock, null, cols, rows);
        const bare = Uint8Array.from(toRock, (d) => d <= 25 ? 1 : 0);

        const rocks = new Uint8Array(total).fill(NO_ROCK);
        const maps = WORLD_ZONES.map((id) => ({ origin: originOf(id)!, size: zoneOverview(id).tiles.length, own: ownLayers(id) }));
        const palette = rockKinds(), kinds = palette.length - WORLD_ZONES.length, places = new Map(palette.slice(0, kinds).map(({ wall }, k) => [wall, k]));
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
            const i = r * cols + c, owner = voronoiOwner[i];
            if (owner < 0 || coopDist[i] > 340) continue;
            const { origin: [ox, oy], size, own } = maps[owner];
            const clamped = (v: number) => Math.max(0, Math.min(size - 1, v));
            const wall = own.wall(clamped(c + originCol - ox), clamped(r + originRow - oy));
            rocks[i] = WALL[wall].plants || wall === palette[kinds + owner].wall ? kinds + owner : places.get(wall)!;
        }

        const grid = { rocks, bare, palette, originCol, originRow, cols, rows };
        const relief = placeRelief({
            left: originCol, top: originRow, right: originCol + cols, bottom: originRow + rows,
            room: (x, y) => room[(Math.floor(y) - originRow) * cols + Math.floor(x) - originCol] / 10,
            material: (x, y) => palette[rockAt(grid, x, y, 0)]?.wall ?? null,
            color: (x, y) => {
                const near = Array.from({ length: STEPS }, (_, k) => palette[rockAt(grid, x, y, k)]?.color).filter(Boolean);
                return [0, 1, 2].map((k) => near.reduce((sum, color) => sum + color[k], 0) / (near.length || 1)) as unknown as Rgb;
            },
        });
        const between = relief.filter(({ x, y, r }) => !WORLD_ZONES.some((id) => {
            if (id === "colosseum") return false;
            const rect = zoneWorldRect(id), reach = r * 1.3;
            return (x - reach) * WORLD_CELL >= rect.left && (x + reach) * WORLD_CELL <= rect.right && (y - reach) * WORLD_CELL >= rect.top && (y + reach) * WORLD_CELL <= rect.bottom;
        }));
        return { ...grid, relief, between };
    };
    cachedLand = { midSea, shallowSea, land, colosseumLand, waves };
    return cachedLand;
}

/**
 * Returns the cached fixed-resolution offscreen canvas for one region in `view` mode.
 * Built lazily on demand and shared between the world map and corner minimaps; keeps a bounded LRU
 * across biome and difficulty views so Alt difficulty peeks switch back instantaneously.
 */
export function getWorldRegionCanvas(zoneId: ZoneId, view: WorldMapViewMode): HTMLCanvasElement {
    const ep = canvasEpoch();
    if (cachedRegionEpoch !== ep) {
        clearRegionCanvasCache();
        cachedRegionEpoch = ep;
    }
    const px = zoneId === "colosseum"
        ? WORLD_REGION_CANVAS_PX.solo
        : isTouch() ? WORLD_REGION_CANVAS_PX.coopTouch : WORLD_REGION_CANVAS_PX.coop;
    const slotKey = `${zoneId}:${view}`;
    const key = `${view}:${knowsShortcut(zoneId) ? 1 : 0}:${px}`;
    const existing = regionCanvasCache.get(slotKey);
    if (existing && existing.key === key) {
        // Refresh LRU order
        regionCanvasCache.delete(slotKey);
        regionCanvasCache.set(slotKey, existing);
        if (existing.open && cachedRock && rockSheet) {
            layRock(existing.canvas, zoneId, cachedRock);
            existing.open = false;
        }
        return existing.canvas;
    }
    if (existing) {
        releaseCanvasBacking(existing.canvas);
        regionCanvasCache.delete(slotKey);
    }

    const maxEntries = isTouch() ? MAX_REGION_CACHE_TOUCH : MAX_REGION_CACHE_DESKTOP;
    while (regionCanvasCache.size >= maxEntries) {
        const oldest = regionCanvasCache.keys().next().value;
        if (!oldest) break;
        const entry = regionCanvasCache.get(oldest)!;
        releaseCanvasBacking(entry.canvas);
        regionCanvasCache.delete(oldest);
    }

    const canvas = createTrackedCanvas(px, px);
    const ctx = canvas.getContext("2d")!;

    const map = warmZoneOverview(zoneId);
    const fit = px / map.width, half = map.width / 2;
    const roads = view === "biome" ? SEAMS.filter((seam) => seam.between.includes(zoneId)).flatMap((seam) => seamRoad(seam, zoneId)) : [];
    const roadColor = new Map(roads.map(({ c, r, color }) => [r * map.tiles.length + c, color]));
    paintWorldZoneMap(ctx, zoneId, fit, view, view === "biome" ? ownLayers(zoneId).biome : undefined, () => {
        for (const { c, r, color } of roads) {
            ctx.fillStyle = color;
            ctx.fillRect(c * WORLD_CELL - half - 10, r * WORLD_CELL - half - 10, WORLD_CELL + 20, WORLD_CELL + 20);
        }
    });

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
                        : roadColor.get(r * n + c) ?? safeBiomeMapColor(area.biome);
                    ctx.fillRect(c * WORLD_CELL * fit - 0.5, r * WORLD_CELL * fit - 0.5, WORLD_CELL * fit + 1, WORLD_CELL * fit + 1);
                }
            }
        }
    }

    const open = view === "biome";
    if (open && cachedRock && rockSheet) {
        layRock(canvas, zoneId, cachedRock);
    }
    regionCanvasCache.set(slotKey, { key, canvas, open: open && !(cachedRock && rockSheet) });
    return canvas;
}

function getWorldRegionIfReady(zoneId: ZoneId, view: WorldMapViewMode): HTMLCanvasElement | null {
    if (cachedRegionEpoch !== canvasEpoch()) return null;
    const px = zoneId === "colosseum"
        ? WORLD_REGION_CANVAS_PX.solo
        : isTouch() ? WORLD_REGION_CANVAS_PX.coopTouch : WORLD_REGION_CANVAS_PX.coop;
    const key = `${view}:${knowsShortcut(zoneId) ? 1 : 0}:${px}`;
    const existing = regionCanvasCache.get(`${zoneId}:${view}`);
    if (!existing || existing.key !== key) return null;
    return existing.canvas;
}

/** Puts the rock of the continent, and what stands on it, below the roads of a region. */
function layRock(canvas: HTMLCanvasElement, zoneId: ZoneId, land: WorldRock): void {
    const ctx = canvas.getContext("2d")!, rect = zoneWorldRect(zoneId), px = canvas.width;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "destination-over";
    if (zoneId === "colosseum") {
        ctx.fillStyle = safeZoneTheme(zoneId).mapWall;
        ctx.fillRect(0, 0, px, px);
    } else {
        const below = createTrackedCanvas(px, px), b = below.getContext("2d")!, fit = px / rect.width;
        b.setTransform(fit, 0, 0, fit, -rect.left * fit, -rect.top * fit);
        drawRock(b, land);
        drawRelief(b, land.relief, rect.left, rect.top, rect.right, rect.bottom);
        ctx.drawImage(below, 0, 0);
        releaseCanvasBacking(below);
    }
    ctx.restore();
}

function skirtBounds(zoneId: ZoneId): { readonly left: number; readonly top: number; readonly span: number } {
    const rect = zoneWorldRect(zoneId);
    const pad = MINIMAP_SKIRT_PAD_CELLS * WORLD_CELL;
    return { left: rect.left - pad, top: rect.top - pad, span: rect.width + pad * 2 };
}

function skirtKey(zoneId: ZoneId, view: WorldMapViewMode): string {
    const px = isTouch() ? MINIMAP_SKIRT_PX.touch : MINIMAP_SKIRT_PX.desktop;
    let shortcutSig = knowsShortcut(zoneId) ? "1" : "0";
    for (const seam of SEAMS) {
        if (!seam.between.includes(zoneId)) continue;
        const other = seam.between[0] === zoneId ? seam.between[1] : seam.between[0];
        shortcutSig += knowsShortcut(other) ? "1" : "0";
    }
    return `${view}:${px}:${shortcutSig}`;
}

function worldSheetKey(view: WorldMapViewMode): string {
    const pxPerCell = isTouch() ? WORLD_SHEET_PX_PER_CELL.touch : WORLD_SHEET_PX_PER_CELL.desktop;
    let shortcutMask = 0;
    for (let i = 0; i < WORLD_ZONES.length; i++) {
        if (knowsShortcut(WORLD_ZONES[i])) shortcutMask |= 1 << i;
    }
    return `${view}:${pxPerCell}:${shortcutMask}`;
}

function syncRegionEpoch(): void {
    const ep = canvasEpoch();
    if (cachedRegionEpoch !== ep) {
        clearRegionCanvasCache();
        cachedRegionEpoch = ep;
    }
}

/** Advances whole-continent static sheet build in 2 small passes (base sea/rock/relief, then regions/coast/spiral). */
function stepWorldSheetBuild(view: WorldMapViewMode): boolean {
    syncRegionEpoch();
    const key = worldSheetKey(view);
    const existing = worldSheetCache.get(view);
    if (existing && existing.key === key) return true;

    if (!worldSheetBuild || worldSheetBuild.view !== view || worldSheetBuild.key !== key) {
        clearWorldSheetBuild();
        const pxPerCell = isTouch() ? WORLD_SHEET_PX_PER_CELL.touch : WORLD_SHEET_PX_PER_CELL.desktop;
        const b = worldBounds(WORLD_SHEET_MARGIN_CELLS);
        const w = Math.max(1, Math.round((b.width / WORLD_CELL) * pxPerCell));
        const h = Math.max(1, Math.round((b.height / WORLD_CELL) * pxPerCell));
        const canvas = createTrackedCanvas(w, h);
        const ctx = canvas.getContext("2d")!;
        worldSheetBuild = {
            view,
            key,
            canvas,
            ctx,
            left: b.left,
            top: b.top,
            width: b.width,
            height: b.height,
            pxPerCell,
            pass: 0,
        };
    }

    const sb = worldSheetBuild;
    const { ctx, canvas, left, top, width, height } = sb;
    const bw = canvas.width;
    const bh = canvas.height;
    const devScale = bw / width;
    const landData = getWorldLandData();

    if (sb.pass === 0) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = SEA_DEEP;
        ctx.fillRect(0, 0, bw, bh);

        ctx.save();
        ctx.setTransform(devScale, 0, 0, devScale, -left * devScale, -top * devScale);
        const visLeft = left - 4 * WORLD_CELL;
        const visRight = left + width + 4 * WORLD_CELL;
        const visTop = top - 4 * WORLD_CELL;
        const visBottom = top + height + 4 * WORLD_CELL;

        ctx.strokeStyle = SEA_WAVE;
        ctx.lineWidth = 1.6 / devScale;
        ctx.lineCap = "round";
        ctx.beginPath();
        for (let i = 0; i < landData.waves.length; i++) {
            const w = landData.waves[i];
            if (w.x + w.len < visLeft || w.x - w.len > visRight || w.y < visTop || w.y > visBottom) continue;
            ctx.moveTo(w.x - w.len * 0.5, w.y);
            ctx.lineTo(w.x + w.len * 0.5, w.y);
        }
        ctx.stroke();

        ctx.fillStyle = SEA_MID;
        ctx.fill(landData.midSea);
        ctx.fillStyle = SEA_SHALLOW;
        ctx.fill(landData.shallowSea);

        ctx.save();
        ctx.clip(landData.land);
        ctx.imageSmoothingEnabled = true;
        if (view === "difficulty") {
            const b = worldBounds(36);
            ctx.fillStyle = LAND_BASE_DIFF;
            ctx.fillRect(b.left, b.top, b.width, b.height);
        } else {
            const rock = getWorldRock();
            drawRock(ctx, rock);
            drawRelief(ctx, rock.between, visLeft, visTop, visRight, visBottom);
        }
        ctx.restore();
        ctx.restore();
        sb.pass = 1;
        return false;
    }

    // Pass 1: composite all regions, Colosseum enclosure, coastline, and Deep Spiral
    ctx.save();
    ctx.setTransform(devScale, 0, 0, devScale, -left * devScale, -top * devScale);
    ctx.save();
    ctx.clip(landData.land);
    ctx.imageSmoothingEnabled = true;
    for (const id of WORLD_ZONES) {
        if (id === "colosseum") continue;
        const rect = zoneWorldRect(id);
        ctx.drawImage(getWorldRegionCanvas(id, view), rect.left, rect.top, rect.width, rect.height);
    }

    const colRect = zoneWorldRect("colosseum");
    ctx.save();
    ctx.clip(landData.colosseumLand);
    ctx.fillStyle = view === "difficulty" ? DIFFICULTY_WALL_COLOR : safeZoneTheme("colosseum").mapWall;
    ctx.fillRect(colRect.left - 3000, colRect.top - 3000, colRect.width + 6000, colRect.height + 6000);
    ctx.drawImage(getWorldRegionCanvas("colosseum", view), colRect.left, colRect.top, colRect.width, colRect.height);
    ctx.restore();

    ctx.strokeStyle = "#181f27";
    ctx.lineWidth = 4.2 / devScale;
    ctx.lineJoin = "round";
    ctx.stroke(landData.colosseumLand);
    ctx.strokeStyle = view === "difficulty" ? "#5f6978" : "#9c8a72";
    ctx.lineWidth = 1.6 / devScale;
    ctx.stroke(landData.colosseumLand);
    ctx.restore();

    ctx.strokeStyle = COAST_STROKE;
    ctx.lineWidth = 2.4 / devScale;
    ctx.lineJoin = "round";
    ctx.stroke(landData.land);

    drawSpiralWorldFeature(ctx, view, 1, devScale);
    ctx.restore();

    const maxSheets = isTouch() ? MAX_WORLD_SHEET_TOUCH : MAX_WORLD_SHEET_DESKTOP;
    const prev = worldSheetCache.get(view);
    if (prev) {
        releaseCanvasBacking(prev.canvas);
        worldSheetCache.delete(view);
    }
    while (worldSheetCache.size >= maxSheets) {
        const oldest = worldSheetCache.keys().next().value;
        if (!oldest) break;
        releaseCanvasBacking(worldSheetCache.get(oldest)!.canvas);
        worldSheetCache.delete(oldest);
    }

    worldSheetCache.set(view, {
        key: sb.key,
        canvas: sb.canvas,
        left: sb.left,
        top: sb.top,
        width: sb.width,
        height: sb.height,
        pxPerCell: sb.pxPerCell,
    });
    worldSheetBuild = null;
    bumpWorldCacheRev();
    return true;
}

let warmJob: { readonly view: WorldMapViewMode; readonly focusZone: ZoneId | null; readonly steps: (() => void)[] } | null = null;
let warmDeferredUntil = 0;
let warmWanted = false;

/** Tells whether the map is large enough on screen for its gaps to show; until then building waits for idle moments. */
export function wantWorldMap(wanted: boolean): void {
    warmWanted = wanted;
}

/**
 * Defers heavy idle cache builds while a map morph or pan/zoom gesture is active so background work never
 * stalls an interactive animation frame.
 */
export function deferWorldMapWarm(ms = 160): void {
    const until = performance.now() + ms;
    if (until > warmDeferredUntil) warmDeferredUntil = until;
}

function scheduleWarm(focusZone: ZoneId | null, view: WorldMapViewMode): void {
    syncRegionEpoch();
    const sheetReady = worldSheetCache.get(view)?.key === worldSheetKey(view);
    const skirtReady = !focusZone || minimapSkirtCache.get(`${focusZone}:${view}`)?.key === skirtKey(focusZone, view);
    if (sheetReady && skirtReady) return;
    if (warmJob && warmJob.view === view && (warmJob.focusZone === focusZone || !focusZone)) return;

    const focusRect = focusZone ? zoneWorldRect(focusZone) : null;
    const orderedZones = [...WORLD_ZONES].sort((a, b) => {
        if (!focusRect) return 0;
        if (a === focusZone) return -1;
        if (b === focusZone) return 1;
        const ra = zoneWorldRect(a), rb = zoneWorldRect(b);
        return Math.hypot(ra.cx - focusRect.cx, ra.cy - focusRect.cy) - Math.hypot(rb.cx - focusRect.cx, rb.cy - focusRect.cy);
    });

    const nearSet = new Set<ZoneId>();
    if (focusZone) {
        const { left, top, span } = skirtBounds(focusZone);
        const reach = 20 * WORLD_CELL;
        for (const id of orderedZones) {
            const rect = zoneWorldRect(id);
            if (rect.right + reach >= left && rect.left - reach <= left + span && rect.bottom + reach >= top && rect.top - reach <= top + span) {
                nearSet.add(id);
            }
        }
    }

    const steps: (() => void)[] = [];
    for (const id of orderedZones) {
        if (!warmOverviews.has(id)) {
            steps.push(() => {
                warmZoneOverview(id);
                bumpWorldCacheRev();
            });
        }
    }
    if (!cachedLand) {
        steps.push(() => {
            getWorldLandData();
            bumpWorldCacheRev();
        });
    }
    if (view === "biome") {
        if (!cachedRock) {
            steps.push(() => {
                getWorldRock();
                bumpWorldCacheRev();
            });
        }
        if (!rockSheet) {
            const sliceRock = (): void => {
                if (rockSheet) return;
                const done = stepRockSheet(getWorldRock(), 128);
                if (!done) steps.unshift(sliceRock);
            };
            steps.push(sliceRock);
        }
    }

    const nearZones = orderedZones.filter((id) => nearSet.has(id));
    const farZones = orderedZones.filter((id) => !nearSet.has(id));
    for (const id of nearZones) {
        if (!getWorldRegionIfReady(id, view) || (view === "biome" && regionCanvasCache.get(`${id}:${view}`)?.open)) {
            steps.push(() => {
                getWorldRegionCanvas(id, view);
                bumpWorldCacheRev();
            });
        }
    }
    if (focusZone && !skirtReady) {
        steps.push(() => {
            getZoneMinimapSkirt(focusZone, view);
            bumpWorldCacheRev();
        });
    }
    for (const id of farZones) {
        if (!getWorldRegionIfReady(id, view) || (view === "biome" && regionCanvasCache.get(`${id}:${view}`)?.open)) {
            steps.push(() => {
                getWorldRegionCanvas(id, view);
                bumpWorldCacheRev();
            });
        }
    }
    if (!sheetReady) {
        steps.push(() => void stepWorldSheetBuild(view));
        steps.push(() => void stepWorldSheetBuild(view));
    }

    const job = { view, focusZone, steps };
    warmJob = job;

    const whenIdle = (run: () => void): void => {
        if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(run, { timeout: warmWanted ? 140 : 2000 });
        else window.setTimeout(run, warmWanted ? 32 : 120);
    };
    const next = (): void => {
        if (warmJob !== job) return;
        const waitMs = warmDeferredUntil - performance.now();
        if (waitMs > 4) {
            window.setTimeout(() => {
                if (warmJob === job) whenIdle(next);
            }, Math.ceil(waitMs) + 16);
            return;
        }
        try {
            const tStart = performance.now();
            // Run at least one step; batch fast already-cached steps within a 6 ms slice so warming completes promptly.
            while (job.steps.length > 0) {
                const fn = job.steps.shift();
                if (fn) fn();
                if (performance.now() - tStart >= 6) break;
            }
        } catch {
            job.steps.length = 0;
        }
        if (warmJob === job && job.steps.length > 0) whenIdle(next);
        else if (warmJob === job) warmJob = null;
    };
    whenIdle(next);
}

/**
 * Returns the cached whole-continent static surface if ready, or `null` while incremental idle warming runs.
 * Never blocks an animation or drag frame.
 */
export function worldSheetIfReady(view: WorldMapViewMode, focusZone: ZoneId | null = null): WorldSheet | null {
    syncRegionEpoch();
    const existing = worldSheetCache.get(view);
    if (existing && existing.key === worldSheetKey(view)) {
        worldSheetCache.delete(view);
        worldSheetCache.set(view, existing);
        return existing;
    }
    scheduleWarm(focusZone, view);
    return null;
}

/** Synchronously ensures the whole-continent sheet is ready (used by lobby StartMapPicker). */
export function getWorldSheet(view: WorldMapViewMode): WorldSheet {
    syncRegionEpoch();
    const existing = worldSheetCache.get(view);
    if (existing && existing.key === worldSheetKey(view)) {
        worldSheetCache.delete(view);
        worldSheetCache.set(view, existing);
        return existing;
    }
    while (!stepWorldSheetBuild(view)) { /* build synchronously */ }
    return worldSheetCache.get(view)!;
}

/** True when every asset needed to draw a full-resolution viewport crop via `drawWorldLandmass` is already cached. */
export function areVisibleRegionsReady(
    view: WorldMapViewMode,
    camX: number,
    camY: number,
    scale: number,
    bw: number,
    bh: number,
    dpr: number
): boolean {
    if (cachedRegionEpoch !== canvasEpoch() || !cachedLand) return false;
    if (view === "biome" && (!cachedRock || !rockSheet)) return false;
    const devScale = scale * dpr;
    const visHalfW = (bw * 0.5) / devScale + 4 * WORLD_CELL;
    const visHalfH = (bh * 0.5) / devScale + 4 * WORLD_CELL;
    const visLeft = camX - visHalfW, visRight = camX + visHalfW;
    const visTop = camY - visHalfH, visBottom = camY + visHalfH;
    for (const id of WORLD_ZONES) {
        const rect = zoneWorldRect(id);
        if (rect.right < visLeft || rect.left > visRight || rect.bottom < visTop || rect.top > visBottom) continue;
        const entry = regionCanvasCache.get(`${id}:${view}`);
        if (!entry || !getWorldRegionIfReady(id, view) || (view === "biome" && entry.open)) return false;
    }
    return true;
}

/**
 * Blits the cached whole-continent sheet in one `drawImage` call, plus outer sea wave dashes if the viewport
 * extends past the sheet margin (e.g. widescreen home picker).
 */
export function drawWorldSheet(
    ctx: CanvasRenderingContext2D,
    sheet: WorldSheet,
    camX: number,
    camY: number,
    scale: number,
    bw: number,
    bh: number,
    dpr: number
): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = SEA_DEEP;
    ctx.fillRect(0, 0, bw, bh);

    const devScale = scale * dpr;
    const dx = bw * 0.5 + (sheet.left - camX) * devScale;
    const dy = bh * 0.5 + (sheet.top - camY) * devScale;
    const dw = sheet.width * devScale;
    const dh = sheet.height * devScale;

    // Crop strictly to the visible viewport intersection so software Skia doesn't walk off-screen pixels.
    const dstLeft = Math.max(0, dx);
    const dstTop = Math.max(0, dy);
    const dstRight = Math.min(bw, dx + dw);
    const dstBottom = Math.min(bh, dy + dh);
    if (dstRight > dstLeft && dstBottom > dstTop) {
        const srcScaleX = sheet.canvas.width / dw;
        const srcScaleY = sheet.canvas.height / dh;
        const sx = (dstLeft - dx) * srcScaleX;
        const sy = (dstTop - dy) * srcScaleY;
        const sw = (dstRight - dstLeft) * srcScaleX;
        const sh = (dstBottom - dstTop) * srcScaleY;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(sheet.canvas, sx, sy, sw, sh, dstLeft, dstTop, dstRight - dstLeft, dstBottom - dstTop);
    }

    if (cachedLand && (dx > 1 || dy > 1 || dx + dw < bw - 1 || dy + dh < bh - 1)) {
        const visHalfW = (bw * 0.5) / devScale + 4 * WORLD_CELL;
        const visHalfH = (bh * 0.5) / devScale + 4 * WORLD_CELL;
        const visLeft = camX - visHalfW, visRight = camX + visHalfW;
        const visTop = camY - visHalfH, visBottom = camY + visHalfH;
        const sLeft = sheet.left, sRight = sheet.left + sheet.width;
        const sTop = sheet.top, sBottom = sheet.top + sheet.height;

        ctx.save();
        ctx.setTransform(devScale, 0, 0, devScale, bw * 0.5 - camX * devScale, bh * 0.5 - camY * devScale);
        ctx.strokeStyle = SEA_WAVE;
        ctx.lineWidth = 1.6 * dpr / devScale;
        ctx.lineCap = "round";
        ctx.beginPath();
        for (let i = 0; i < cachedLand.waves.length; i++) {
            const w = cachedLand.waves[i];
            if (w.x + w.len < visLeft || w.x - w.len > visRight || w.y < visTop || w.y > visBottom) continue;
            if (w.x - w.len * 0.5 >= sLeft && w.x + w.len * 0.5 <= sRight && w.y >= sTop && w.y <= sBottom) continue;
            ctx.moveTo(w.x - w.len * 0.5, w.y);
            ctx.lineTo(w.x + w.len * 0.5, w.y);
        }
        ctx.stroke();
        ctx.restore();
    }
}

/**
 * Non-blocking cold-start renderer: draws strictly whatever terrain surfaces are already cached (skirt,
 * coastline/rock if ready, and already-built regions) without ever triggering synchronous builds, while
 * scheduling incremental idle completion.
 */
export function drawWorldCachedFallback(
    ctx: CanvasRenderingContext2D,
    view: WorldMapViewMode,
    focusZone: ZoneId | null,
    camX: number,
    camY: number,
    scale: number,
    bw: number,
    bh: number,
    dpr: number
): void {
    syncRegionEpoch();
    scheduleWarm(focusZone, view);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const devScale = scale * dpr;
    const visHalfW = (bw * 0.5) / devScale + 4 * WORLD_CELL;
    const visHalfH = (bh * 0.5) / devScale + 4 * WORLD_CELL;
    const visLeft = camX - visHalfW, visRight = camX + visHalfW;
    const visTop = camY - visHalfH, visBottom = camY + visHalfH;

    const skirt = focusZone ? minimapSkirtCache.get(`${focusZone}:${view}`) : undefined;
    const hasSkirt = Boolean(skirt && skirt.key === skirtKey(focusZone!, view));
    const focusWall = focusZone
        ? (view === "difficulty" ? DIFFICULTY_WALL_COLOR : safeZoneTheme(focusZone).mapWall)
        : SEA_DEEP;
    ctx.fillStyle = hasSkirt ? SEA_DEEP : focusWall;
    ctx.fillRect(0, 0, bw, bh);

    ctx.save();
    ctx.setTransform(devScale, 0, 0, devScale, bw * 0.5 - camX * devScale, bh * 0.5 - camY * devScale);
    ctx.imageSmoothingEnabled = true;

    if (hasSkirt && skirt) {
        // Draw any already-cached distant regions first, then the focus skirt (which already bakes coastline, rock & relief)
        for (const id of WORLD_ZONES) {
            if (id === focusZone) continue;
            const rect = zoneWorldRect(id);
            if (rect.right < visLeft || rect.left > visRight || rect.bottom < visTop || rect.top > visBottom) continue;
            const atlas = getWorldRegionIfReady(id, view);
            if (atlas) ctx.drawImage(atlas, rect.left, rect.top, rect.width, rect.height);
        }
        ctx.drawImage(skirt.canvas, skirt.left, skirt.top, skirt.span, skirt.span);
    } else {
        for (const id of WORLD_ZONES) {
            const rect = zoneWorldRect(id);
            if (rect.right < visLeft || rect.left > visRight || rect.bottom < visTop || rect.top > visBottom) continue;
            const atlas = getWorldRegionIfReady(id, view) ?? (id === focusZone ? getWorldRegionCanvas(id, view) : null);
            if (atlas) ctx.drawImage(atlas, rect.left, rect.top, rect.width, rect.height);
        }
    }

    ctx.restore();
}

/**
 * The skirt if it is there, otherwise null while it is being built. It takes several regions, long enough to be felt
 * in a fight when done at once, so each waits for an idle moment.
 */
export function zoneMinimapSkirtIfReady(zoneId: ZoneId, view: WorldMapViewMode): ReturnType<typeof getZoneMinimapSkirt> | null {
    syncRegionEpoch();
    if (minimapSkirtCache.get(`${zoneId}:${view}`)?.key === skirtKey(zoneId, view)) {
        return getZoneMinimapSkirt(zoneId, view);
    }
    scheduleWarm(zoneId, view);
    return null;
}

/**
 * Returns a cached static minimap terrain surface covering `zoneId` plus a neighbor skirt on all four sides.
 * Both Small (near seams/coast) and Medium corner minimaps crop from this single surface with one drawImage call.
 */
export function getZoneMinimapSkirt(zoneId: ZoneId, view: WorldMapViewMode): {
    readonly canvas: HTMLCanvasElement;
    readonly left: number;
    readonly top: number;
    readonly span: number;
} {
    const ep = canvasEpoch();
    if (cachedRegionEpoch !== ep) {
        clearRegionCanvasCache();
        cachedRegionEpoch = ep;
    }
    const px = isTouch() ? MINIMAP_SKIRT_PX.touch : MINIMAP_SKIRT_PX.desktop;
    const slotKey = `${zoneId}:${view}`;
    const key = skirtKey(zoneId, view);
    const existing = minimapSkirtCache.get(slotKey);
    if (existing && existing.key === key) {
        minimapSkirtCache.delete(slotKey);
        minimapSkirtCache.set(slotKey, existing);
        return existing;
    }
    if (existing) {
        releaseCanvasBacking(existing.canvas);
        minimapSkirtCache.delete(slotKey);
    }

    const maxSkirts = isTouch() ? MAX_SKIRT_CACHE_TOUCH : MAX_SKIRT_CACHE_DESKTOP;
    while (minimapSkirtCache.size >= maxSkirts) {
        const oldest = minimapSkirtCache.keys().next().value;
        if (!oldest) break;
        const entry = minimapSkirtCache.get(oldest)!;
        releaseCanvasBacking(entry.canvas);
        minimapSkirtCache.delete(oldest);
    }

    const rect = zoneWorldRect(zoneId);
    const { left, top, span } = skirtBounds(zoneId);
    const canvas = createTrackedCanvas(px, px);
    const ctx = canvas.getContext("2d")!;
    drawWorldLandmass(ctx, view, rect.cx, rect.cy, px / span, px, px, 1, {
        showSpiral: true,
    });

    const created = { key, canvas, left, top, span };
    minimapSkirtCache.set(slotKey, created);
    return created;
}

/**
 * Draws the entire connected world (sea, coastal shelves, solid continent landmass, visible regions only,
 * and Colosseum's walled enclosure) onto `ctx`. Regions run into each other: no line marks a border.
 */
export function drawWorldLandmass(
    ctx: CanvasRenderingContext2D,
    view: WorldMapViewMode,
    camX: number,
    camY: number,
    scale: number,
    bw: number,
    bh: number,
    dpr: number,
    options?: { readonly showSpiral?: boolean }
): void {
    const landData = getWorldLandData();
    const showSpiral = options?.showSpiral ?? true;

    // 1. Deep ocean background
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = SEA_DEEP;
    ctx.fillRect(0, 0, bw, bh);

    // Enter world-plane coordinates (device pixels)
    const devScale = scale * dpr;
    const visHalfW = (bw * 0.5) / devScale + 4 * WORLD_CELL;
    const visHalfH = (bh * 0.5) / devScale + 4 * WORLD_CELL;
    const visLeft = camX - visHalfW;
    const visRight = camX + visHalfW;
    const visTop = camY - visHalfH;
    const visBottom = camY + visHalfH;

    ctx.save();
    ctx.setTransform(devScale, 0, 0, devScale, bw * 0.5 - camX * devScale, bh * 0.5 - camY * devScale);

    // 2. Calm open-sea wave ticks
    ctx.strokeStyle = SEA_WAVE;
    ctx.lineWidth = 1.6 * dpr / devScale;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i < landData.waves.length; i++) {
        const w = landData.waves[i];
        if (w.x + w.len < visLeft || w.x - w.len > visRight || w.y < visTop || w.y > visBottom) continue;
        ctx.moveTo(w.x - w.len * 0.5, w.y);
        ctx.lineTo(w.x + w.len * 0.5, w.y);
    }
    ctx.stroke();

    // 3. Flat coastal shelf bands
    ctx.fillStyle = SEA_MID;
    ctx.fill(landData.midSea);
    ctx.fillStyle = SEA_SHALLOW;
    ctx.fill(landData.shallowSea);

    // 4. Solid continent: one sheet of rock, and on it the regions
    ctx.save();
    ctx.clip(landData.land);
    ctx.imageSmoothingEnabled = true;
    if (view === "difficulty") {
        const b = worldBounds(36);
        ctx.fillStyle = LAND_BASE_DIFF;
        ctx.fillRect(b.left, b.top, b.width, b.height);
    } else {
        const rock = getWorldRock();
        drawRock(ctx, rock);
        drawRelief(ctx, rock.between, visLeft, visTop, visRight, visBottom);
    }
    for (const id of WORLD_ZONES) {
        if (id === "colosseum") continue;
        const rect = zoneWorldRect(id);
        // Lazy region canvas build: skip regions outside the current viewport
        if (rect.right < visLeft || rect.left > visRight || rect.bottom < visTop || rect.top > visBottom) continue;
        ctx.drawImage(getWorldRegionCanvas(id, view), rect.left, rect.top, rect.width, rect.height);
    }

    // Colosseum: standalone walled arena embedded in the continent (closed perimeter, zero passages)
    const colRect = zoneWorldRect("colosseum");
    if (colRect.right >= visLeft && colRect.left <= visRight && colRect.bottom >= visTop && colRect.top <= visBottom) {
        ctx.save();
        ctx.clip(landData.colosseumLand);
        ctx.fillStyle = view === "difficulty" ? DIFFICULTY_WALL_COLOR : safeZoneTheme("colosseum").mapWall;
        ctx.fillRect(colRect.left - 3000, colRect.top - 3000, colRect.width + 6000, colRect.height + 6000);
        const colAtlas = getWorldRegionCanvas("colosseum", view);
        ctx.drawImage(colAtlas, colRect.left, colRect.top, colRect.width, colRect.height);
        ctx.restore();

        // Unmistakable closed stone wall framing Colosseum on all sides
        ctx.strokeStyle = "#181f27";
        ctx.lineWidth = 4.2 * dpr / devScale;
        ctx.lineJoin = "round";
        ctx.stroke(landData.colosseumLand);
        ctx.strokeStyle = view === "difficulty" ? "#5f6978" : "#9c8a72";
        ctx.lineWidth = 1.6 * dpr / devScale;
        ctx.stroke(landData.colosseumLand);
    }

    ctx.restore();

    // 5. Crisp flat coastline outline around the solid continent
    ctx.strokeStyle = COAST_STROKE;
    ctx.lineWidth = 2.4 * dpr / devScale;
    ctx.lineJoin = "round";
    ctx.stroke(landData.land);

    // 6. Offshore Deep Spiral island, Fields eastern dock pier, and curved sea route
    if (showSpiral) {
        drawSpiralWorldFeature(ctx, view, dpr, devScale);
    }

    ctx.restore();
}
