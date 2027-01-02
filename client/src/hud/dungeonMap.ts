import { EFFECT_BIT_BY_ID, RARITIES } from "../../../shared/src";
import { EXPEDITION, parentZone } from "../../../shared/src/catalog/expedition";
import {
    ENTRY_ROW as PYRAMID_ENTRY_ROW,
    HALL_MAX as PYRAMID_HALL_MAX,
    HALL_MIN as PYRAMID_HALL_MIN,
    ROOMS as PYRAMID_ROOMS,
    SIZE as PYRAMID_SIZE,
} from "../../../shared/src/catalog/pyramidMap";
import type { SquadUpdate } from "../../../shared/src/expedition";
import { type Biome, type WallMaterial, type ZoneId } from "../../../shared/src/layeredMap";
import { layoutOf, usualRarity, zoneMap } from "../../../shared/src/zoneMap";
import { getLocale, isZhLocaleReady, localizeText, t, type MessageKey } from "../i18n";
import type { WorldState } from "../protocol/state";
import { drawMapBeaconMark } from "../render/beacon";
import { canvasEpoch, createTrackedCanvas, releaseCanvasBacking, watchDomCanvas } from "../render/canvasGuard";
import { BIOME_MAP_COLORS, DIFFICULTY_WALL_COLOR, outlinePath } from "../render/layeredGround";
import { PORTAL_COLOR } from "../render/portals";
import { CANVAS_FONT, TextCache } from "../render/textCache";
import type { WorldMapViewMode } from "../render/worldMap";
import { ZONE_THEMES, drawEyeMarker, drawSuperMarker, type ZoneMapView, type ZonePlaceLabel, type ZoneTheme } from "../render/zoneTheme";
import { el, setStyle, toggleClass } from "../ui/arena/dom";
import { localToWorld } from "./worldMapMath";

const FONT_FAMILY = CANVAS_FONT;
const ENTRANCE_COLOR = "#00e16e";
const DRAG_THRESHOLD_PX = 6;

const mapTextCache = new TextCache(256);
let mapTextZhReady = false;
let mapTextEpoch = -1;
const warmLabelKeys = new Set<string>();
let labelRasterBudget = Infinity;

/** Advances map outlined-label sprite cache frame and sets an optional cold-morph rasterization budget. */
export function beginMapLabelFrame(maxNewSprites = Infinity): void {
    const ep = canvasEpoch();
    const zhReady = isZhLocaleReady();
    if (ep !== mapTextEpoch || zhReady !== mapTextZhReady) {
        mapTextEpoch = ep;
        mapTextZhReady = zhReady;
        mapTextCache.clear();
        warmLabelKeys.clear();
    }
    labelRasterBudget = maxNewSprites;
    mapTextCache.beginFrame();
}

/** Cached outlined bitmap for a map label (returns null only if cold-morph raster budget is spent for this frame). */
export function getMapLabelSprite(text: string, fontPx: number, fill: string, dpr: number) {
    const sz = Math.max(10, Math.round(fontPx));
    const ratio = Math.max(0.28, (3 * dpr) / sz);
    const key = `${sz}|${fill}|${ratio.toFixed(3)}|${text}`;
    if (!warmLabelKeys.has(key)) {
        if (labelRasterBudget <= 0) return null;
        labelRasterBudget--;
        if (warmLabelKeys.size >= 256) warmLabelKeys.clear();
        warmLabelKeys.add(key);
    }
    return mapTextCache.getOutlined(text, sz, fill, "#14181e", ratio, FONT_FAMILY);
}

/**
 * Clips drawing to the axis-aligned active sub-viewport `(0..viewBW, 0..viewBH)` inside a fixed morph canvas.
 * Uses an integer scissor rect (O(1) in software Skia); outer rounded corners are clipped by CSS `clip-path`.
 */
export function clipMapViewport(
    ctx: CanvasRenderingContext2D,
    viewBW: number,
    viewBH: number,
    backingBW: number,
    backingBH: number,
    _radiusDev: number
): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.save();
    if (viewBW < backingBW - 0.5 || viewBH < backingBH - 0.5) {
        ctx.beginPath();
        ctx.rect(0, 0, Math.ceil(viewBW), Math.ceil(viewBH));
        ctx.clip();
    }
}

/** Draws a uniform rounded dark border directly on the canvas so frame & terrain stay sub-pixel locked. */
export function strokeMapBorder(
    ctx: CanvasRenderingContext2D,
    viewBW: number,
    viewBH: number,
    borderDev: number,
    radiusDev: number,
    borderAlpha: number
): void {
    if (borderDev <= 0.1 || borderAlpha <= 0.01) return;
    const half = borderDev * 0.5;
    const innerR = Math.max(0, radiusDev - half);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    if (innerR > 0.5) {
        ctx.roundRect(half, half, Math.max(0, viewBW - borderDev), Math.max(0, viewBH - borderDev), innerR);
    } else {
        ctx.rect(half, half, Math.max(0, viewBW - borderDev), Math.max(0, viewBH - borderDev));
    }
    ctx.strokeStyle = borderAlpha >= 0.995 ? "#14181e" : `rgba(20, 24, 30, ${borderAlpha.toFixed(3)})`;
    ctx.lineWidth = borderDev;
    ctx.stroke();
    ctx.restore();
}

export const DUNGEON_UNEXPLORED_COLOR = "#161b22";
export { PYRAMID_ROOMS, PYRAMID_SIZE };
export const PYRAMID_CELL = 500;
export const PYRAMID_HALF = (PYRAMID_SIZE * PYRAMID_CELL) / 2;
const PYRAMID_CENTER = (PYRAMID_ROOMS - 1) / 2;

export const PYRAMID_EXPLORE_STORAGE_KEY = "coretank:pyramidExplored:v2";

/** Fallback biome map colours matching docs/plan/38-dungeon-maps.md (used before land entries are merged). */
export const DUNGEON_BIOME_COLORS: Readonly<Partial<Record<Biome, string>>> = {
    nestsoil: "#c4956a",
    fungus: "#7aa184",
    royal: "#d1a854",
    tombway: "#c7ad7c",
    sanctum: "#8f7a63",
};

/** Fallback wall map colours matching docs/plan/38-dungeon-maps.md. */
export const DUNGEON_WALL_COLORS: Readonly<Partial<Record<WallMaterial, string>>> = {
    nestwall: "#6b4528",
    fungalwall: "#395443",
    royalwall: "#6e4b1c",
    tombstonewall: "#6e5838",
    sanctumwall: "#45372a",
};

/** Fallback zone themes for inside-only dungeons so UI never crashes before land registers ZONE_THEMES entries. */
export const DUNGEON_ZONE_THEMES: Readonly<Partial<Record<ZoneId, ZoneTheme>>> = {
    anthill: {
        id: "anthill",
        ground: "#c4956a",
        accent: "#c7854b",
        accentDark: "#8c5729",
        mapWall: "#6b4528",
    },
    pyramid: {
        id: "pyramid",
        ground: "#c7ad7c",
        accent: "#d4aa52",
        accentDark: "#96742d",
        mapWall: "#6e5838",
    },
};

export interface DungeonEntranceMeta {
    readonly zone: ZoneId;
    readonly parent: ZoneId;
    readonly color: string;
    readonly border: string;
    readonly nameKey: MessageKey;
    readonly descKey: MessageKey;
}

export const DUNGEON_ENTRANCES: readonly DungeonEntranceMeta[] = [
    {
        zone: "anthill",
        parent: "fields",
        color: "#c7854b",
        border: "#7a471f",
        nameKey: "map.anthillEntryName",
        descKey: "map.anthillEntryDesc",
    },
    {
        zone: "pyramid",
        parent: "wastes",
        color: "#d4aa52",
        border: "#856320",
        nameKey: "map.pyramidEntryName",
        descKey: "map.pyramidEntryDesc",
    },
];

export function isInsideOnlyZone(zoneId: ZoneId | null | undefined): zoneId is ZoneId {
    return Boolean(zoneId && parentZone(zoneId));
}

export function safeZoneTheme(zoneId: ZoneId): ZoneTheme {
    return ZONE_THEMES[zoneId] ?? DUNGEON_ZONE_THEMES[zoneId] ?? ZONE_THEMES.fields;
}

export function safeBiomeMapColor(biome: Biome): string {
    return BIOME_MAP_COLORS[biome] ?? DUNGEON_BIOME_COLORS[biome] ?? "#888888";
}

export function safeWallMapColor(wall: WallMaterial, fallback: string): string {
    return DUNGEON_WALL_COLORS[wall] ?? fallback;
}

/** World-plane coordinate of a dungeon's entrance portal on its parent surface map. */
export function dungeonEntranceWorldPos(zone: ZoneId): { readonly wx: number; readonly wy: number } | null {
    const parent = parentZone(zone);
    if (!parent) return null;
    const portal = zoneMap(parent).portals.find((p) => p.to === zone);
    if (!portal) return null;
    return localToWorld(parent, portal.x, portal.y);
}

/** Local coordinate of a dungeon's entrance portal on its parent surface map. */
export function dungeonEntranceLocalPos(zone: ZoneId): { readonly x: number; readonly y: number } | null {
    const parent = parentZone(zone);
    if (!parent) return null;
    const portal = zoneMap(parent).portals.find((p) => p.to === zone);
    return portal ? { x: portal.x, y: portal.y } : null;
}

export function pyramidRoomId(rx: number, ry: number): number {
    return ry * PYRAMID_ROOMS + rx;
}

export function isPyramidHallRoom(rx: number, ry: number): boolean {
    return rx >= PYRAMID_HALL_MIN && rx <= PYRAMID_HALL_MAX && ry >= PYRAMID_HALL_MIN && ry <= PYRAMID_HALL_MAX;
}

export function isPyramidEntryRoom(rx: number, ry: number): boolean {
    return ry === PYRAMID_ENTRY_ROW && rx >= PYRAMID_HALL_MIN && rx <= PYRAMID_HALL_MAX;
}

/** Resolves a Pyramid world coordinate to a room coordinate (rx, ry), or null if outside rooms. */
export function pyramidRoomAtWorld(x: number, y: number): { readonly rx: number; readonly ry: number } | null {
    const tx = (x + PYRAMID_HALF) / PYRAMID_CELL;
    const ty = (y + PYRAMID_HALF) / PYRAMID_CELL;
    const col = Math.floor(tx);
    const row = Math.floor(ty);
    if (col < 2 || col > PYRAMID_SIZE - 3 || row < 2 || row > PYRAMID_SIZE - 3) return null;
    const ox = col - 2;
    const oy = row - 2;
    const modX = ox % 4;
    const modY = oy % 4;
    const rx = (ox / 4) | 0;
    const ry = (oy / 4) | 0;

    if (modX < 3 && modY < 3) return { rx, ry };
    // Merged Pharaoh's Hall internal pillar crossing
    if (modX === 3 && modY === 3 && rx >= PYRAMID_HALL_MIN && rx < PYRAMID_HALL_MAX && ry >= PYRAMID_HALL_MIN && ry < PYRAMID_HALL_MAX) {
        return { rx, ry };
    }
    // Doorway tile between horizontally adjacent rooms
    if (modX === 3 && modY < 3 && rx < PYRAMID_ROOMS - 1) {
        if ((isPyramidHallRoom(rx, ry) && isPyramidHallRoom(rx + 1, ry)) || (isPyramidEntryRoom(rx, ry) && isPyramidEntryRoom(rx + 1, ry))) {
            return { rx, ry };
        }
        return tx - col < 0.5 ? { rx, ry } : { rx: rx + 1, ry };
    }
    // Doorway tile between vertically adjacent rooms
    if (modY === 3 && modX < 3 && ry < PYRAMID_ROOMS - 1) {
        if (isPyramidHallRoom(rx, ry) && isPyramidHallRoom(rx, ry + 1)) {
            return { rx, ry };
        }
        return ty - row < 0.5 ? { rx, ry } : { rx, ry: ry + 1 };
    }
    return null;
}

export interface StorageLike {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
    try {
        return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
    } catch {
        return null;
    }
}

/**
 * Local-only Pyramid room exploration memory keyed by hourly maze seed.
 * Switching to a new seed clears previous rooms and persists only the new seed's explored rooms on this device.
 */
export class PyramidExploration {
    private seed: number | null = null;
    private readonly rooms = new Set<number>();
    private rev = 0;

    public constructor(private readonly storage: StorageLike | null = defaultStorage()) {}

    public get currentSeed(): number | null {
        return this.seed;
    }

    public get revision(): number {
        return this.rev;
    }

    public get count(): number {
        return this.rooms.size;
    }

    public exploredSet(seed: number): ReadonlySet<number> {
        this.syncSeed(seed);
        return this.rooms;
    }

    public syncSeed(seed: number): void {
        const clean = Number.isFinite(seed) ? Math.trunc(seed) : 0;
        if (this.seed === clean) return;
        this.seed = clean;
        this.rooms.clear();
        this.rev++;
        const loaded = this.readStored(clean);
        if (loaded) {
            for (const id of loaded) this.rooms.add(id);
        } else {
            this.persist();
        }
    }

    public hasRoom(seed: number, rx: number, ry: number): boolean {
        this.syncSeed(seed);
        return this.rooms.has(pyramidRoomId(rx, ry));
    }

    public isHallExplored(seed: number): boolean {
        return this.hasRoom(seed, PYRAMID_CENTER, PYRAMID_CENTER);
    }

    public isEntryExplored(seed: number): boolean {
        return this.hasRoom(seed, PYRAMID_CENTER, PYRAMID_ENTRY_ROW);
    }

    public isWorldPointExplored(seed: number, x: number, y: number): boolean {
        this.syncSeed(seed);
        const room = pyramidRoomAtWorld(x, y);
        return room ? this.rooms.has(pyramidRoomId(room.rx, room.ry)) : false;
    }

    /** Marks the room (or merged Entry Vestibule / Pharaoh's Hall) containing `(rx, ry)` explored. */
    public markRoom(seed: number, rx: number, ry: number): boolean {
        this.syncSeed(seed);
        if (rx < 0 || rx >= PYRAMID_ROOMS || ry < 0 || ry >= PYRAMID_ROOMS) return false;
        let changed = false;
        const add = (cx: number, cy: number) => {
            const id = pyramidRoomId(cx, cy);
            if (!this.rooms.has(id)) {
                this.rooms.add(id);
                changed = true;
            }
        };
        if (isPyramidHallRoom(rx, ry)) {
            for (let y = PYRAMID_HALL_MIN; y <= PYRAMID_HALL_MAX; y++) {
                for (let x = PYRAMID_HALL_MIN; x <= PYRAMID_HALL_MAX; x++) add(x, y);
            }
        } else if (isPyramidEntryRoom(rx, ry)) {
            for (let x = PYRAMID_HALL_MIN; x <= PYRAMID_HALL_MAX; x++) add(x, PYRAMID_ENTRY_ROW);
        } else {
            add(rx, ry);
        }
        if (changed) {
            this.rev++;
            this.persist();
        }
        return changed;
    }

    /** Marks the Pyramid room containing world coordinates `(x, y)` explored. */
    public visitWorld(seed: number, x: number, y: number): boolean {
        this.syncSeed(seed);
        const room = pyramidRoomAtWorld(x, y);
        if (!room) return false;
        return this.markRoom(seed, room.rx, room.ry);
    }

    public clear(): void {
        this.rooms.clear();
        this.rev++;
        if (this.seed !== null) this.persist();
    }

    private readStored(seed: number): number[] | null {
        if (!this.storage) return null;
        try {
            const raw = this.storage.getItem(PYRAMID_EXPLORE_STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw) as { s?: unknown; r?: unknown };
            if (!parsed || parsed.s !== seed || !Array.isArray(parsed.r)) return null;
            const maxId = PYRAMID_ROOMS * PYRAMID_ROOMS;
            const out: number[] = [];
            for (const v of parsed.r) {
                if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < maxId) out.push(v);
            }
            return out;
        } catch {
            return null;
        }
    }

    private persist(): void {
        if (!this.storage || this.seed === null) return;
        try {
            this.storage.setItem(
                PYRAMID_EXPLORE_STORAGE_KEY,
                JSON.stringify({ s: this.seed, r: [...this.rooms].sort((a, b) => a - b) })
            );
        } catch {}
    }
}

export const pyramidExploration = new PyramidExploration();

/** Computes the visible tile mask (explored rooms + their 1-tile wall perimeter & open doorways). */
export function buildPyramidVisibilityMask(explored: ReadonlySet<number>): Uint8Array {
    const mask = new Uint8Array(PYRAMID_SIZE * PYRAMID_SIZE);
    for (const id of explored) {
        const rx = id % PYRAMID_ROOMS;
        const ry = (id / PYRAMID_ROOMS) | 0;
        const c0 = 1 + rx * 4;
        const r0 = 1 + ry * 4;
        for (let row = r0; row <= r0 + 4; row++) {
            const base = row * PYRAMID_SIZE;
            for (let col = c0; col <= c0 + 4; col++) {
                mask[base + col] = 1;
            }
        }
    }
    return mask;
}

const dungeonCanvasCache = new Map<string, HTMLCanvasElement>();
let dungeonCanvasEpoch = -1;

function clearDungeonCanvasCache(): void {
    for (const c of dungeonCanvasCache.values()) releaseCanvasBacking(c);
    dungeonCanvasCache.clear();
}

/** Diagnostic snapshot of cached dungeon map canvas allocations. */
export function getDungeonCanvasCacheStats(): { readonly count: number; readonly bytes: number } {
    let bytes = 0;
    for (const c of dungeonCanvasCache.values()) bytes += c.width * c.height * 4;
    return { count: dungeonCanvasCache.size, bytes };
}
const dungeonLabelsCache = new Map<string, readonly ZonePlaceLabel[]>();

/** Cached named place labels for a dungeon map, keyed by `(zoneId, layoutOf(zoneId))`. */
export function getDungeonPlaceLabels(zoneId: ZoneId): readonly ZonePlaceLabel[] {
    const seed = layoutOf(zoneId);
    const key = `${zoneId}:${seed}`;
    const cached = dungeonLabelsCache.get(key);
    if (cached) return cached;

    const map = zoneMap(zoneId);
    const lmap = map.map;
    const labels: ZonePlaceLabel[] = [];
    const bossArea = lmap.areas[lmap.boss.area];
    const [ec, er] = lmap.entrance;
    const entranceArea = map.layers.area(ec, er);
    const sums = new Map<typeof bossArea, { sx: number; sy: number; n: number }>();

    for (let row = 0; row < map.tiles.length; row++) {
        const line = map.tiles[row];
        for (let col = 0; col < line.length; col++) {
            if (line[col] === "#" || line[col] === "=") continue;
            const area = map.layers.area(col, row);
            if (!area.name) continue;
            let acc = sums.get(area);
            if (!acc) sums.set(area, (acc = { sx: 0, sy: 0, n: 0 }));
            acc.sx += (col + 0.5) * map.size - map.width / 2;
            acc.sy += (row + 0.5) * map.size - map.height / 2;
            acc.n++;
        }
    }

    for (const area of lmap.areas) {
        if (!area.name) continue;
        if (area === bossArea) {
            labels.push({ name: area.name, x: map.boss.x, y: map.boss.y });
            continue;
        }
        if (area === entranceArea && map.checkpoints[0]) {
            const cp = map.checkpoints[0];
            const offset = zoneId === "pyramid" ? map.size * 2.25 : map.size * 2.4;
            labels.push({ name: area.name, x: cp.x, y: cp.y - offset });
            continue;
        }
        const acc = sums.get(area);
        if (acc && acc.n > 0) {
            labels.push({ name: area.name, x: acc.sx / acc.n, y: acc.sy / acc.n });
        }
    }

    if (dungeonLabelsCache.size >= 16) dungeonLabelsCache.clear();
    dungeonLabelsCache.set(key, labels);
    return labels;
}

function exploredSignature(explored: ReadonlySet<number> | undefined, rev?: number): string {
    if (!explored) return "all";
    if (rev !== undefined) return `r${rev}:${explored.size}`;
    let hash = 2166136261;
    for (const id of explored) {
        hash ^= id + 1;
        hash = Math.imul(hash, 16777619) >>> 0;
    }
    return `h${explored.size}:${hash.toString(16)}`;
}

/**
 * Renders and caches a flat dungeon map canvas (Anthill full map; Pyramid fog-of-war explored rooms + doorways).
 * Does not touch `land`-owned modules and automatically invalidates on `layoutOf(zoneId)` or exploration updates.
 */
export function renderDungeonMapCanvas(
    zoneId: ZoneId,
    view: ZoneMapView,
    widthPx: number,
    heightPx: number,
    explored?: ReadonlySet<number>,
    exploredRev?: number
): HTMLCanvasElement {
    const seed = layoutOf(zoneId);
    const ep = canvasEpoch();
    if (dungeonCanvasEpoch !== ep) {
        clearDungeonCanvasCache();
        dungeonCanvasEpoch = ep;
    }
    const isPyramid = zoneId === "pyramid";
    const w = Math.max(1, Math.round(widthPx));
    const h = Math.max(1, Math.round(heightPx));
    const sig = isPyramid ? exploredSignature(explored, exploredRev) : "full";
    const key = `${zoneId}:${seed}:${view}:${w}x${h}:${sig}`;
    const cached = dungeonCanvasCache.get(key);
    if (cached) return cached;

    const canvas = createTrackedCanvas(w, h);
    const ctx = canvas.getContext("2d")!;

    const map = zoneMap(zoneId);
    const theme = safeZoneTheme(zoneId);
    const fit = Math.min(w / map.width, h / map.height);
    const ox = (w - map.width * fit) * 0.5;
    const oy = (h - map.height * fit) * 0.5;

    if (isPyramid) {
        paintPyramidCanvas(ctx, map, theme, view, w, h, ox, oy, fit, explored ?? new Set<number>());
    } else {
        paintAnthillCanvas(ctx, map, theme, view, w, h, ox, oy, fit);
    }

    if (dungeonCanvasCache.size >= 48) clearDungeonCanvasCache();
    dungeonCanvasCache.set(key, canvas);
    return canvas;
}

function paintAnthillCanvas(
    ctx: CanvasRenderingContext2D,
    map: ReturnType<typeof zoneMap>,
    theme: ZoneTheme,
    view: ZoneMapView,
    w: number,
    h: number,
    ox: number,
    oy: number,
    fit: number
): void {
    const baseWall = view === "difficulty" ? DIFFICULTY_WALL_COLOR : theme.mapWall;
    ctx.fillStyle = baseWall;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(ox, oy);
    ctx.beginPath();
    ctx.rect(0, 0, map.width * fit, map.height * fit);
    ctx.clip();
    ctx.scale(fit, fit);
    ctx.translate(map.width * 0.5, map.height * 0.5);

    const { tiles, layers, size, width, height, boss, walls } = map;
    const n = tiles.length;
    const pad = 2 / fit;

    // 1. Flat ground cells (biome or difficulty)
    for (let row = 0; row < n; row++) {
        for (let col = 0; col < n; col++) {
            const area = layers.area(col, row);
            ctx.fillStyle =
                view === "difficulty"
                    ? (RARITIES[usualRarity({ area })]?.color ?? RARITIES[0].color)
                    : safeBiomeMapColor(area.biome);
            ctx.fillRect(col * size - width * 0.5 - pad, row * size - height * 0.5 - pad, size + pad * 2, size + pad * 2);
        }
    }

    // 2. Boss arena dashed red ring over ground
    ctx.save();
    ctx.fillStyle = view === "difficulty" ? "rgba(241, 78, 84, 0.14)" : "rgba(241, 78, 84, 0.2)";
    ctx.beginPath();
    ctx.arc(boss.x, boss.y, boss.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#f14e54";
    ctx.lineWidth = Math.max(1.6, 2) / fit;
    ctx.setLineDash([6 / fit, 4.5 / fit]);
    ctx.stroke();
    ctx.restore();

    // 3. Organic wavy walls clipped by exact WallOutline
    const wallPath = outlinePath(walls, width, height);
    ctx.save();
    ctx.clip(wallPath);
    ctx.fillStyle = baseWall;
    ctx.fillRect(-width * 0.5, -height * 0.5, width, height);
    if (view !== "difficulty") {
        for (let row = 0; row < n; row++) {
            for (let col = 0; col < n; col++) {
                const mat = layers.wall(col, row);
                const wallColor = safeWallMapColor(mat, baseWall);
                if (wallColor === baseWall) continue;
                ctx.fillStyle = wallColor;
                ctx.fillRect(
                    col * size - width * 0.5 - pad,
                    row * size - height * 0.5 - pad,
                    size + pad * 2,
                    size + pad * 2
                );
            }
        }
    }
    ctx.restore();

    // 4. Crisp flat wall outline along every corridor and chamber
    ctx.strokeStyle = view === "difficulty" ? "#1c2128" : "#232930";
    ctx.lineWidth = Math.max(1.1, 1.45) / fit;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (const loop of walls.loops) {
        if (loop.length < 2) continue;
        ctx.moveTo(loop[0].x, loop[0].y);
        for (let i = 1; i < loop.length; i++) ctx.lineTo(loop[i].x, loop[i].y);
        ctx.closePath();
    }
    ctx.stroke();

    ctx.restore();
}

function paintPyramidCanvas(
    ctx: CanvasRenderingContext2D,
    map: ReturnType<typeof zoneMap>,
    theme: ZoneTheme,
    view: ZoneMapView,
    w: number,
    h: number,
    ox: number,
    oy: number,
    fit: number,
    explored: ReadonlySet<number>
): void {
    // Unexplored blank void
    ctx.fillStyle = DUNGEON_UNEXPLORED_COLOR;
    ctx.fillRect(0, 0, w, h);
    if (explored.size === 0) return;

    const { tiles, layers, size, width, height, boss } = map;
    const n = tiles.length;
    const mask = buildPyramidVisibilityMask(explored);
    const cellPx = size * fit;
    const pad = Math.max(0.35, cellPx * 0.03);
    const baseWall = view === "difficulty" ? DIFFICULTY_WALL_COLOR : theme.mapWall;

    ctx.save();
    ctx.translate(ox, oy);

    // 1. Paint visible walkable floor tiles (explored rooms + open adjacent doorways)
    const floorClip = new Path2D();
    for (let row = 0; row < n; row++) {
        const line = tiles[row];
        const rowOff = row * n;
        for (let col = 0; col < n; col++) {
            if (!mask[rowOff + col] || line[col] === "#") continue;
            const area = layers.area(col, row);
            const x = col * cellPx;
            const y = row * cellPx;
            ctx.fillStyle =
                view === "difficulty"
                    ? (RARITIES[usualRarity({ area })]?.color ?? RARITIES[0].color)
                    : safeBiomeMapColor(area.biome);
            ctx.fillRect(x - pad, y - pad, cellPx + pad * 2, cellPx + pad * 2);
            floorClip.rect(x - pad, y - pad, cellPx + pad * 2, cellPx + pad * 2);
        }
    }

    // 2. Boss arena dashed red ring only after Pharaoh's Hall has been discovered
    if (explored.has(pyramidRoomId(PYRAMID_CENTER, PYRAMID_CENTER))) {
        ctx.save();
        ctx.clip(floorClip);
        const bx = (boss.x + width * 0.5) * fit;
        const by = (boss.y + height * 0.5) * fit;
        const br = boss.radius * fit;
        ctx.fillStyle = view === "difficulty" ? "rgba(241, 78, 84, 0.14)" : "rgba(241, 78, 84, 0.22)";
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#f14e54";
        ctx.lineWidth = Math.max(1.5, 2);
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.restore();
    }

    // 3. Paint visible wall tiles framing explored rooms
    for (let row = 0; row < n; row++) {
        const line = tiles[row];
        const rowOff = row * n;
        for (let col = 0; col < n; col++) {
            if (!mask[rowOff + col] || line[col] !== "#") continue;
            ctx.fillStyle =
                view === "difficulty"
                    ? DIFFICULTY_WALL_COLOR
                    : safeWallMapColor(layers.wall(col, row), baseWall);
            ctx.fillRect(col * cellPx - pad, row * cellPx - pad, cellPx + pad * 2, cellPx + pad * 2);
        }
    }

    // 4. Highlight open doorways leading into unexplored blank space + crisp wall-to-floor edges
    const edgeW = Math.max(1, Math.min(2.2, cellPx * 0.2));
    ctx.strokeStyle = "#1c2128";
    ctx.lineWidth = edgeW;
    ctx.lineCap = "square";
    ctx.beginPath();

    const doorwayTicks: { x0: number; y0: number; x1: number; y1: number }[] = [];
    for (let row = 0; row < n; row++) {
        const line = tiles[row];
        const rowOff = row * n;
        for (let col = 0; col < n; col++) {
            if (!mask[rowOff + col] || line[col] === "#") continue;
            const x = col * cellPx;
            const y = row * cellPx;

            // North edge
            if (row === 0 || tiles[row - 1][col] === "#") {
                ctx.moveTo(x, y);
                ctx.lineTo(x + cellPx, y);
            } else if (!mask[(row - 1) * n + col]) {
                doorwayTicks.push({ x0: x, y0: y, x1: x + cellPx, y1: y });
            }
            // South edge
            if (row === n - 1 || tiles[row + 1][col] === "#") {
                ctx.moveTo(x, y + cellPx);
                ctx.lineTo(x + cellPx, y + cellPx);
            } else if (!mask[(row + 1) * n + col]) {
                doorwayTicks.push({ x0: x, y0: y + cellPx, x1: x + cellPx, y1: y + cellPx });
            }
            // West edge
            if (col === 0 || tiles[row][col - 1] === "#") {
                ctx.moveTo(x, y);
                ctx.lineTo(x, y + cellPx);
            } else if (!mask[rowOff + col - 1]) {
                doorwayTicks.push({ x0: x, y0: y, x1: x, y1: y + cellPx });
            }
            // East edge
            if (col === n - 1 || tiles[row][col + 1] === "#") {
                ctx.moveTo(x + cellPx, y);
                ctx.lineTo(x + cellPx, y + cellPx);
            } else if (!mask[rowOff + col + 1]) {
                doorwayTicks.push({ x0: x + cellPx, y0: y, x1: x + cellPx, y1: y + cellPx });
            }
        }
    }
    ctx.stroke();

    // Subtle crisp bright threshold tick at open doorways leading to unexplored rooms
    if (doorwayTicks.length > 0) {
        ctx.strokeStyle = "#f2dca4";
        ctx.lineWidth = Math.max(1.2, Math.min(2.4, cellPx * 0.24));
        ctx.beginPath();
        for (const t of doorwayTicks) {
            ctx.moveTo(t.x0, t.y0);
            ctx.lineTo(t.x1, t.y1);
        }
        ctx.stroke();
    }

    ctx.restore();
}

function drawDungeonEdgeArrow(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    angle: number,
    color: string
): void {
    const size = Math.max(5.2, Math.min(7.0, Math.min(width, height) * 0.068));
    const pad = size + 2.5;
    const rx = Math.max(1, width * 0.5 - pad);
    const ry = Math.max(1, height * 0.5 - pad);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const tx = Math.abs(cos) > 1e-6 ? rx / Math.abs(cos) : Infinity;
    const ty = Math.abs(sin) > 1e-6 ? ry / Math.abs(sin) : Infinity;
    const dist = Math.min(tx, ty);
    const ax = width * 0.5 + cos * dist;
    const ay = height * 0.5 + sin * dist;

    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(size * 0.95, 0);
    ctx.lineTo(-size * 0.72, -size * 0.74);
    ctx.lineTo(-size * 0.36, 0);
    ctx.lineTo(-size * 0.72, size * 0.74);
    ctx.closePath();
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = "#161b22";
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
}

/**
 * Minimap renderer dedicated to inside-only dungeons (`anthill`, `pyramid`).
 * Supports both Small (centered crop around player) and Medium (whole dungeon) tiers plus Alt difficulty preview.
 */
export function drawDungeonMinimap(
    ctx: CanvasRenderingContext2D,
    state: WorldState,
    zoneId: ZoneId,
    sizeCss: number,
    dpr: number,
    exploration: PyramidExploration = pyramidExploration,
    options?: { readonly tier?: "small" | "medium"; readonly view?: WorldMapViewMode }
): void {
    const width = Math.max(1, Math.round(sizeCss));
    const height = width;
    const backingW = Math.max(1, Math.round(width * dpr));
    const backingH = Math.max(1, Math.round(height * dpr));
    if (ctx.canvas.width !== backingW) ctx.canvas.width = backingW;
    if (ctx.canvas.height !== backingH) ctx.canvas.height = backingH;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;

    if ((state.selfEffectMask & EFFECT_BIT_BY_ID.blind) !== 0) {
        ctx.fillStyle = "rgba(14, 17, 22, 0.92)";
        ctx.fillRect(0, 0, width, height);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        return;
    }

    const isPyramid = zoneId === "pyramid";
    const tier = options?.tier ?? "medium";
    const view: WorldMapViewMode = options?.view ?? "biome";
    const isSmall = tier === "small";
    const seed = layoutOf(zoneId);
    const player = state.getPlayer();
    if (isPyramid && player) {
        exploration.visitWorld(seed, player.worldX, player.worldY);
    }
    const explored = isPyramid ? exploration.exploredSet(seed) : undefined;

    const map = zoneMap(zoneId);
    const theme = safeZoneTheme(zoneId);
    const cachePx = 512;
    const bgView: ZoneMapView = view === "difficulty" ? "difficulty" : "minimap";
    const bg = renderDungeonMapCanvas(zoneId, bgView, cachePx, cachePx, explored, isPyramid ? exploration.revision : undefined);

    const span = isSmall ? (isPyramid ? 9500 : 30000) : Math.max(map.width, map.height);
    const camX = isSmall && player ? player.worldX : 0;
    const camY = isSmall && player ? player.worldY : 0;
    const fit = Math.min(width, height) / span;
    const toX = (wx: number) => width * 0.5 + (wx - camX) * fit;
    const toY = (wy: number) => height * 0.5 + (wy - camY) * fit;

    ctx.fillStyle = isPyramid
        ? DUNGEON_UNEXPLORED_COLOR
        : view === "difficulty"
          ? DIFFICULTY_WALL_COLOR
          : theme.mapWall;
    ctx.fillRect(0, 0, width, height);

    ctx.imageSmoothingEnabled = !isPyramid;
    const mapLeft = toX(-map.width * 0.5);
    const mapTop = toY(-map.height * 0.5);
    ctx.drawImage(bg, mapLeft, mapTop, map.width * fit, map.height * fit);
    ctx.imageSmoothingEnabled = true;

    const inFrame = (x: number, y: number, pad = 4) => x >= -pad && x <= width + pad && y >= -pad && y <= height + pad;
    const inStrict = (x: number, y: number) => x >= 4 && x <= width - 4 && y >= 4 && y <= height - 4;
    const dotR = isSmall
        ? Math.max(2.6, Math.min(3.5, width * 0.034))
        : Math.max(2.8, Math.min(4.2, width * 0.02));

    // Entrance marker (green)
    const entrance = map.checkpoints[0];
    if (entrance) {
        const ex = toX(entrance.x);
        const ey = toY(entrance.y);
        if (inFrame(ex, ey, dotR + 3)) {
            ctx.beginPath();
            ctx.arc(ex, ey, dotR + 1.4, 0, Math.PI * 2);
            ctx.fillStyle = "#181d24";
            ctx.fill();
            ctx.beginPath();
            ctx.arc(ex, ey, dotR, 0, Math.PI * 2);
            ctx.fillStyle = ENTRANCE_COLOR;
            ctx.fill();
        }
    }

    // Return portal marker (purple)
    for (const { x, y } of map.portals) {
        const px = toX(x);
        const py = toY(y);
        if (!inFrame(px, py, dotR + 3)) continue;
        for (const [r, color] of [
            [dotR + 1.8, "#181d24"],
            [dotR + 1.1, "#ffffff"],
            [dotR, PORTAL_COLOR],
        ] as const) {
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.fill();
        }
    }

    // Super markers (in Pyramid, reveal only if inside an explored room)
    for (const { x, y } of state.superMarkers.values()) {
        if (isPyramid && !exploration.isWorldPointExplored(seed, x, y)) continue;
        const sx = toX(x), sy = toY(y);
        if (inStrict(sx, sy)) {
            drawSuperMarker(ctx, sx, sy, Math.max(6.5, dotR * 1.7));
        } else if (isSmall) {
            drawDungeonEdgeArrow(ctx, width, height, Math.atan2(y - camY, x - camX), RARITIES[7].color);
        }
    }

    for (const { x, y } of state.eyeMarkers) {
        const ex = toX(x), ey = toY(y);
        if (inFrame(ex, ey, 4)) drawEyeMarker(ctx, ex, ey);
    }

    // Squadmate diamond markers + off-screen edge arrows
    const mateR = isSmall
        ? Math.max(3.4, Math.min(4.8, width * 0.048))
        : Math.max(3.8, Math.min(5.6, width * 0.025));
    for (const mate of state.squad?.markers ?? []) {
        const mx = toX(mate.x);
        const my = toY(mate.y);
        if (inStrict(mx, my)) {
            ctx.beginPath();
            ctx.moveTo(mx, my - mateR);
            ctx.lineTo(mx + mateR, my);
            ctx.lineTo(mx, my + mateR);
            ctx.lineTo(mx - mateR, my);
            ctx.closePath();
            ctx.fillStyle = "#ffe869";
            ctx.fill();
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = "#161b22";
            ctx.stroke();
            if (mate.beacon?.ready !== undefined) {
                drawMapBeaconMark(ctx, mx + mateR * 1.65, my - mateR * 0.05, Math.max(9.5, mateR * 1.6), mate.beacon.ready === 0);
            }
        } else {
            drawDungeonEdgeArrow(ctx, width, height, Math.atan2(mate.y - camY, mate.x - camX), "#ffe869");
        }
    }

    // Player arrow
    if (player) {
        const px = isSmall ? width * 0.5 : Math.max(5, Math.min(width - 5, toX(player.worldX)));
        const py = isSmall ? height * 0.5 : Math.max(5, Math.min(height - 5, toY(player.worldY)));
        const unit = isSmall
            ? Math.max(4.4, Math.min(5.8, width * 0.056))
            : Math.max(5.0, Math.min(6.8, width * 0.032));
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(player.worldAngle);
        ctx.beginPath();
        ctx.moveTo(unit * 1.15, 0);
        ctx.lineTo(-unit * 0.78, unit * 0.76);
        ctx.lineTo(-unit * 0.34, 0);
        ctx.lineTo(-unit * 0.78, -unit * 0.76);
        ctx.closePath();
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#11151a";
        ctx.lineWidth = Math.max(1.8, unit * 0.36);
        ctx.lineJoin = "round";
        ctx.stroke();
        ctx.fill();
        ctx.restore();
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
}

export interface DungeonMapRenderData {
    readonly zoneId: ZoneId;
    readonly blinded?: boolean;
    readonly player?: { readonly x: number; readonly y: number; readonly angle: number } | null;
    readonly localMates?: readonly SquadUpdate["markers"][number][];
    readonly superMarkers?: ReadonlyMap<string, { readonly x: number; readonly y: number }>;
    readonly eyeMarkers?: readonly { readonly x: number; readonly y: number }[];
    readonly exploration?: PyramidExploration;
}

export interface DungeonCamera {
    readonly x: number;
    readonly y: number;
    readonly scale: number;
}

export interface DungeonMapRenderOptions {
    readonly largeBlend?: number;
    readonly mediumBlend?: number;
    readonly animating?: boolean;
    readonly interactive?: boolean;
    readonly externalCamera?: DungeonCamera;
    /** Fixed CSS backing canvas size kept constant during morphs to avoid per-frame reallocations. */
    readonly backingW?: number;
    readonly backingH?: number;
    /** Canvas-drawn outer border width/radius/alpha (CSS px) and smooth canvas opacity. */
    readonly borderPx?: number;
    readonly borderRadiusPx?: number;
    readonly borderAlpha?: number;
    readonly canvasOpacity?: number;
}

/**
 * Interactive pan/zoom canvas for in-dungeon M map (`anthill` full map, `pyramid` explored-only map).
 * Shows self, teammates, entrance, return portal to parent zone, and discovered named chambers.
 */
export class DungeonMapView {
    public readonly root: HTMLElement;
    private readonly canvas: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D;

    private view: WorldMapViewMode = "biome";
    private zoneId: ZoneId | null = null;
    private camera: DungeonCamera = { x: 0, y: 0, scale: 0.015 };
    private cssW = 0;
    private cssH = 0;
    private dpr = 1;
    private lastData: DungeonMapRenderData | null = null;

    private interactive = true;
    private readonly pointers = new Map<number, { x: number; y: number }>();
    private primaryId: number | null = null;
    private primaryStart = { x: 0, y: 0 };
    private dragging = false;
    private pinchDist = 0;
    private pinchMid = { x: 0, y: 0 };
    private redraw = 0;
    private lastRenderHardKey = "";
    private lastRenderSoftKey = "";
    private lastRenderAt = -Infinity;
    private lastWheelAt = -Infinity;
    private lastRenderOptions?: DungeonMapRenderOptions;

    public constructor(private readonly onCameraChange?: () => void) {
        this.canvas = el("canvas", "zm-canvas wm-canvas", { "aria-hidden": "true" });
        this.canvas.width = 0;
        this.canvas.height = 0;
        this.ctx = this.canvas.getContext("2d")!;
        this.root = el("div", "zm-frame wm-frame zm-dungeon-frame is-interactive", {}, [this.canvas]);
        watchDomCanvas(this.canvas, () => {
            this.invalidateRenderCache();
            if (this.lastData) this.render(this.lastData, this.dpr, this.cssW || undefined, this.cssH || undefined, this.lastRenderOptions);
        });
        this.bindPointerEvents();
    }

    public invalidateRenderCache(): void {
        this.lastRenderHardKey = "";
        this.lastRenderSoftKey = "";
        this.lastRenderAt = -Infinity;
    }

    public releaseCanvas(): void {
        this.canvas.width = 0;
        this.canvas.height = 0;
        this.invalidateRenderCache();
    }

    public getCanvasBytes(): number {
        return this.canvas.width * this.canvas.height * 4;
    }

    public getCamera(): DungeonCamera {
        return this.camera;
    }

    public setCamera(cam: DungeonCamera): void {
        this.camera = cam;
    }

    public get isInteracting(): boolean {
        return this.dragging || performance.now() - this.lastWheelAt < 140;
    }

    public get viewMode(): WorldMapViewMode {
        return this.view;
    }

    public setViewMode(mode: WorldMapViewMode): void {
        this.view = mode;
    }

    public fitMap(zoneId: ZoneId): void {
        this.zoneId = zoneId;
        const map = zoneMap(zoneId);
        const w = this.cssW || this.root.clientWidth || 560;
        const h = this.cssH || this.root.clientHeight || 560;
        const scale = Math.min(w / map.width, h / map.height) * 0.86;
        this.camera = this.clampCamera({ x: 0, y: 0, scale }, zoneId, w, h);
    }

    public centerOn(zoneId: ZoneId, x: number, y: number): void {
        this.zoneId = zoneId;
        const map = zoneMap(zoneId);
        const w = this.cssW || this.root.clientWidth || 560;
        const h = this.cssH || this.root.clientHeight || 560;
        const fitScale = Math.min(w / map.width, h / map.height) * 0.86;
        const targetScale = Math.max(this.camera.scale, fitScale * 1.45);
        this.camera = this.clampCamera({ x, y, scale: targetScale }, zoneId, w, h);
    }

    private clampCamera(cam: DungeonCamera, zoneId: ZoneId, w: number, h: number): DungeonCamera {
        const map = zoneMap(zoneId);
        const minS = Math.min(w / map.width, h / map.height) * 0.82;
        const maxS = Math.max(minS * 4.5, Math.min(w, h) / 7500);
        const scale = Math.max(minS, Math.min(maxS, cam.scale));
        const halfW = map.width * 0.5;
        const halfH = map.height * 0.5;
        const visHalfW = (w * 0.5) / scale;
        const visHalfH = (h * 0.5) / scale;
        const x = visHalfW >= halfW ? 0 : Math.max(-halfW + visHalfW * 0.45, Math.min(halfW - visHalfW * 0.45, cam.x));
        const y = visHalfH >= halfH ? 0 : Math.max(-halfH + visHalfH * 0.45, Math.min(halfH - visHalfH * 0.45, cam.y));
        return { x, y, scale };
    }

    private zoomAt(sx: number, sy: number, factor: number): void {
        if (!this.zoneId || this.cssW <= 0 || this.cssH <= 0) return;
        const wx = this.camera.x + (sx - this.cssW * 0.5) / this.camera.scale;
        const wy = this.camera.y + (sy - this.cssH * 0.5) / this.camera.scale;
        const next = this.clampCamera({ ...this.camera, scale: this.camera.scale * factor }, this.zoneId, this.cssW, this.cssH);
        const nx = wx - (sx - this.cssW * 0.5) / next.scale;
        const ny = wy - (sy - this.cssH * 0.5) / next.scale;
        this.camera = this.clampCamera({ x: nx, y: ny, scale: next.scale }, this.zoneId, this.cssW, this.cssH);
    }

    private bindPointerEvents(): void {
        const localPt = (e: PointerEvent | WheelEvent) => {
            const rect = this.root.getBoundingClientRect();
            return { x: e.clientX - rect.left, y: e.clientY - rect.top };
        };

        this.root.addEventListener("pointerdown", (e) => {
            if (!this.interactive) return;
            if (e.pointerType === "mouse" && e.button !== 0) return;
            const pt = localPt(e);
            this.pointers.set(e.pointerId, pt);
            if (this.pointers.size === 1) {
                this.primaryId = e.pointerId;
                this.primaryStart = pt;
                this.dragging = false;
            } else if (this.pointers.size === 2) {
                this.dragging = true;
                try { this.root.setPointerCapture(e.pointerId); } catch {}
                const [a, b] = [...this.pointers.values()];
                this.pinchDist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
                this.pinchMid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
            }
        });

        this.root.addEventListener("pointermove", (e) => {
            if (!this.interactive) return;
            const prev = this.pointers.get(e.pointerId);
            if (!prev || !this.zoneId || this.cssW <= 0 || this.cssH <= 0) return;
            const pt = localPt(e);
            this.pointers.set(e.pointerId, pt);

            if (this.pointers.size === 2) {
                const [a, b] = [...this.pointers.values()];
                const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
                const dist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
                const dx = mid.x - this.pinchMid.x;
                const dy = mid.y - this.pinchMid.y;
                this.camera = this.clampCamera(
                    { x: this.camera.x - dx / this.camera.scale, y: this.camera.y - dy / this.camera.scale, scale: this.camera.scale },
                    this.zoneId,
                    this.cssW,
                    this.cssH
                );
                this.zoomAt(mid.x, mid.y, dist / this.pinchDist);
                this.pinchDist = dist;
                this.pinchMid = mid;
                this.onCameraChange?.();
                this.redrawIfReady();
                return;
            }

            if (this.pointers.size === 1 && this.primaryId === e.pointerId) {
                if (!this.dragging) {
                    if (Math.hypot(pt.x - this.primaryStart.x, pt.y - this.primaryStart.y) < DRAG_THRESHOLD_PX) return;
                    this.dragging = true;
                    toggleClass(this.root, "is-dragging", true);
                    try { this.root.setPointerCapture(e.pointerId); } catch {}
                }
                const dx = pt.x - prev.x;
                const dy = pt.y - prev.y;
                this.camera = this.clampCamera(
                    { x: this.camera.x - dx / this.camera.scale, y: this.camera.y - dy / this.camera.scale, scale: this.camera.scale },
                    this.zoneId,
                    this.cssW,
                    this.cssH
                );
                this.onCameraChange?.();
                this.redrawIfReady();
            }
        });

        const release = (e: PointerEvent) => {
            if (!this.pointers.has(e.pointerId)) return;
            this.pointers.delete(e.pointerId);
            if (this.root.hasPointerCapture(e.pointerId)) {
                try { this.root.releasePointerCapture(e.pointerId); } catch {}
            }
            if (this.pointers.size === 0) {
                this.dragging = false;
                this.primaryId = null;
                toggleClass(this.root, "is-dragging", false);
            } else if (this.pointers.size === 1) {
                const [id, pt] = [...this.pointers.entries()][0];
                this.primaryId = id;
                this.primaryStart = pt;
            }
        };
        this.root.addEventListener("pointerup", release);
        this.root.addEventListener("pointercancel", release);
        window.addEventListener("pointerup", release);

        this.root.addEventListener(
            "wheel",
            (e) => {
                if (!this.interactive || !this.zoneId || this.cssW <= 0 || this.cssH <= 0) return;
                e.preventDefault();
                const pt = localPt(e);
                const delta = Math.max(-240, Math.min(240, e.deltaY));
                this.zoomAt(pt.x, pt.y, Math.exp(-delta * 0.0014));
                this.lastWheelAt = performance.now();
                this.onCameraChange?.();
                this.redrawIfReady();
            },
            { passive: false }
        );
    }

    private redrawIfReady(): void {
        this.redraw ||= requestAnimationFrame(() => {
            this.redraw = 0;
            if (this.lastData && this.root.isConnected && this.interactive) {
                const opts = this.lastRenderOptions
                    ? { ...this.lastRenderOptions, externalCamera: undefined }
                    : undefined;
                this.render(this.lastData, this.dpr, this.cssW, this.cssH, opts);
            }
        });
    }

    public render(
        data: DungeonMapRenderData,
        dpr: number,
        widthOverride?: number,
        heightOverride?: number,
        options?: DungeonMapRenderOptions
    ): void {
        this.lastData = data;
        this.dpr = dpr;
        this.lastRenderOptions = options;
        const largeBlend = options?.largeBlend ?? 1;
        const mediumBlend = options?.mediumBlend ?? 1;
        const animating = Boolean(options?.animating);
        const interactive = options?.interactive ?? true;
        if (this.interactive !== interactive) {
            this.interactive = interactive;
            if (!interactive) {
                this.pointers.clear();
                this.dragging = false;
                this.primaryId = null;
                toggleClass(this.root, "is-dragging", false);
            }
            toggleClass(this.root, "is-interactive", interactive);
        }

        const zoneId = data.zoneId;
        const cssW = Math.max(40, widthOverride ?? this.root.clientWidth);
        const cssH = Math.max(40, heightOverride ?? this.root.clientHeight);
        if (cssW <= 0 || cssH <= 0) return;

        const backingCssW = Math.max(Math.ceil(cssW), Math.round(options?.backingW ?? cssW));
        const backingCssH = Math.max(Math.ceil(cssH), Math.round(options?.backingH ?? cssH));
        const borderPx = options?.borderPx ?? 0;
        const borderRadiusPx = options?.borderRadiusPx ?? 0;
        const borderAlpha = options?.borderAlpha ?? 0.88;
        const canvasOpacity = options?.canvasOpacity ?? 1;
        setStyle(this.canvas, "opacity", canvasOpacity >= 0.995 ? "" : canvasOpacity.toFixed(3));

        const firstForZone = this.zoneId !== zoneId;
        this.zoneId = zoneId;
        this.cssW = cssW;
        this.cssH = cssH;
        if (options?.externalCamera) {
            this.camera = options.externalCamera;
        } else if (firstForZone) {
            this.fitMap(zoneId);
        } else {
            this.camera = this.clampCamera(this.camera, zoneId, cssW, cssH);
        }

        const isPyramid = zoneId === "pyramid";
        const seed = layoutOf(zoneId);
        const exploration = data.exploration ?? pyramidExploration;
        if (isPyramid && data.player) {
            exploration.visitWorld(seed, data.player.x, data.player.y);
        }

        const backingBW = Math.max(1, Math.round(backingCssW * dpr));
        const backingBH = Math.max(1, Math.round(backingCssH * dpr));
        const bw = Math.max(1, cssW * dpr);
        const bh = Math.max(1, cssH * dpr);
        const now = performance.now();
        const interacting = this.dragging || now - this.lastWheelAt < 140;
        const cam = this.camera;
        const expRev = isPyramid ? exploration.revision : 0;
        const hardKey = `${zoneId}:${seed}:${expRev}:${this.view}:${cam.x.toFixed(1)},${cam.y.toFixed(1)},${cam.scale.toFixed(6)}:${cssW.toFixed(2)}x${cssH.toFixed(2)}:${backingBW}x${backingBH}:${borderPx.toFixed(1)}:${dpr}:${canvasEpoch()}:${data.blinded ? 1 : 0}:${largeBlend.toFixed(2)}:${mediumBlend.toFixed(2)}:${getLocale()}:${isZhLocaleReady() ? 1 : 0}`;
        const hardChanged = hardKey !== this.lastRenderHardKey;
        if (!hardChanged && !interacting && !animating && now - this.lastRenderAt < 40) return;

        const p = data.player;
        let mateSig = "";
        if (data.localMates?.length) {
            for (let i = 0; i < data.localMates.length; i++) {
                const m = data.localMates[i];
                mateSig += `${m.id}:${Math.round(m.x * cam.scale * 2)},${Math.round(m.y * cam.scale * 2)},${m.beacon?.ready ?? -1};`;
            }
        }
        let superSig = "";
        if (data.superMarkers?.size) {
            for (const [k, v] of data.superMarkers) superSig += `${k}:${Math.round(v.x * 0.1)},${Math.round(v.y * 0.1)};`;
        }
        let eyeSig = "";
        if (data.eyeMarkers?.length) {
            for (let i = 0; i < data.eyeMarkers.length; i++) {
                eyeSig += `${Math.round(data.eyeMarkers[i].x * 0.1)},${Math.round(data.eyeMarkers[i].y * 0.1)};`;
            }
        }
        const softKey = `${p ? Math.round(p.x * cam.scale * 4) : -1},${p ? Math.round(p.y * cam.scale * 4) : -1},${p ? Math.round(p.angle * 45) : 0}|${mateSig}|${superSig}|${eyeSig}`;
        if (!hardChanged && !animating && softKey === this.lastRenderSoftKey) {
            this.lastRenderAt = now;
            return;
        }
        this.lastRenderHardKey = hardKey;
        this.lastRenderSoftKey = softKey;
        this.lastRenderAt = now;

        if (this.canvas.width !== backingBW || this.canvas.height !== backingBH) {
            this.canvas.width = backingBW;
            this.canvas.height = backingBH;
        }
        const cssWStr = `${backingCssW}px`;
        const cssHStr = `${backingCssH}px`;
        if (this.canvas.style.width !== cssWStr) this.canvas.style.width = cssWStr;
        if (this.canvas.style.height !== cssHStr) this.canvas.style.height = cssHStr;

        const ctx = this.ctx;
        const map = zoneMap(zoneId);
        const theme = safeZoneTheme(zoneId);
        const explored = isPyramid ? exploration.exploredSet(seed) : undefined;
        const radiusDev = borderRadiusPx * dpr;
        const borderDev = borderPx * dpr;

        clipMapViewport(ctx, bw, bh, backingBW, backingBH, radiusDev);

        // 1. Background fill
        if (data.blinded) {
            ctx.fillStyle = "rgba(14, 17, 22, 0.92)";
            ctx.fillRect(0, 0, bw, bh);
            ctx.restore();
            strokeMapBorder(ctx, bw, bh, borderDev, radiusDev, borderAlpha);
            return;
        }
        ctx.fillStyle = isPyramid
            ? DUNGEON_UNEXPLORED_COLOR
            : this.view === "difficulty"
              ? DIFFICULTY_WALL_COLOR
              : theme.mapWall;
        ctx.fillRect(0, 0, bw, bh);

        // 2. Draw cached dungeon map atlas under camera transform
        const atlasPx = 768;
        const atlas = renderDungeonMapCanvas(zoneId, this.view, atlasPx, atlasPx, explored, isPyramid ? exploration.revision : undefined);
        const toSX = (wx: number) => (cssW * 0.5 + (wx - cam.x) * cam.scale) * dpr;
        const toSY = (wy: number) => (cssH * 0.5 + (wy - cam.y) * cam.scale) * dpr;
        const left = toSX(-map.width * 0.5);
        const top = toSY(-map.height * 0.5);
        const drawW = map.width * cam.scale * dpr;
        const drawH = map.height * cam.scale * dpr;

        ctx.imageSmoothingEnabled = !isPyramid;
        ctx.drawImage(atlas, left, top, drawW, drawH);
        ctx.imageSmoothingEnabled = true;

        // Crisp border frame around the dungeon square bounds when zoomed out
        if (largeBlend > 0.25) {
            ctx.save();
            ctx.globalAlpha = Math.min(1, (largeBlend - 0.25) / 0.5);
            ctx.strokeStyle = isPyramid ? "#2d3540" : "#1c222a";
            ctx.lineWidth = 2 * dpr;
            ctx.strokeRect(left, top, drawW, drawH);
            ctx.restore();
        }

        const cornerDotR =
            (mediumBlend < 0.5
                ? Math.max(2.6, Math.min(3.6, Math.min(cssW, cssH) * 0.034))
                : Math.max(2.8, Math.min(4.2, Math.min(cssW, cssH) * 0.02))) * dpr;
        const largeDotR = Math.max(5.5, Math.min(8, cam.scale * 420)) * dpr;
        const dotR = cornerDotR + (largeDotR - cornerDotR) * largeBlend;
        // Anchor label font size to the settled backing dimension so morph frames share cached bitmaps with 0 churn.
        const labelRefDim = Math.min(backingCssW, backingCssH);
        const labelFont = Math.round(Math.max(11.5, Math.min(13.5, labelRefDim * 0.024)) * dpr);
        const smallFont = Math.round(Math.max(11, labelFont * 0.9));
        const labelAlpha = largeBlend >= 0.35 ? Math.min(1, (largeBlend - 0.35) / 0.5) : 0;
        const snapLabels = !animating && !interacting;
        if (labelAlpha > 0.02) beginMapLabelFrame(animating ? 4 : Infinity);
        const edgeMargin = 4 * dpr;
        const inStrict = (x: number, y: number) =>
            x >= edgeMargin && x <= bw - edgeMargin && y >= edgeMargin && y <= bh - edgeMargin;
        const showEdgeArrows = largeBlend < 0.6;
        const placed: { x: number; y: number; half: number; h: number }[] = [];

        const drawLabel = (text: string, sx: number, sy: number, fontPx: number, fill = "#ffffff"): void => {
            if (labelAlpha <= 0.02 || !text) return;
            if (sx + 160 * dpr < 0 || sx - 160 * dpr > bw || sy + 36 * dpr < 0 || sy - 36 * dpr > bh) return;
            const sprite = getMapLabelSprite(text, fontPx, fill, dpr);
            if (!sprite) return;
            const halfW = (sprite.width - sprite.pad * 2) * 0.5 + 6 * dpr;
            const halfH = fontPx * 0.65 + 3 * dpr;
            if (sx + halfW < 0 || sx - halfW > bw || sy + halfH < 0 || sy - halfH > bh) return;
            const lx = Math.max(halfW, Math.min(bw - halfW, sx));
            const line = fontPx + Math.max(4 * dpr, fontPx * 0.34) + 3 * dpr;
            const ly = [sy, sy - line, sy + line, sy - 2 * line, sy + 2 * line].find(
                (y) =>
                    y >= halfH &&
                    y <= bh - halfH &&
                    placed.every((o) => Math.abs(o.x - lx) >= o.half + halfW || Math.abs(o.y - y) >= (o.h + line) * 0.5)
            );
            if (ly === undefined) return;
            placed.push({ x: lx, y: ly, half: halfW, h: line });
            const drawX = lx - sprite.width * 0.5;
            const drawY = ly - sprite.baselineY;
            if (labelAlpha < 0.995) {
                ctx.save();
                ctx.globalAlpha = labelAlpha;
                ctx.drawImage(sprite.canvas, snapLabels ? Math.round(drawX) : drawX, snapLabels ? Math.round(drawY) : drawY);
                ctx.restore();
            } else {
                ctx.drawImage(sprite.canvas, snapLabels ? Math.round(drawX) : drawX, snapLabels ? Math.round(drawY) : drawY);
            }
        };

        // 3. Entrance marker + label
        const entrance = map.checkpoints[0];
        if (entrance) {
            const ex = toSX(entrance.x);
            const ey = toSY(entrance.y);
            if (ex >= -dotR * 3 && ex <= bw + dotR * 3 && ey >= -dotR * 3 && ey <= bh + dotR * 3) {
                for (const [r, color] of [
                    [dotR + 2.2 * dpr, "#181d24"],
                    [dotR + 1.2 * dpr, "#ffffff"],
                    [dotR, ENTRANCE_COLOR],
                ] as const) {
                    ctx.beginPath();
                    ctx.arc(ex, ey, r, 0, Math.PI * 2);
                    ctx.fillStyle = color;
                    ctx.fill();
                }
                drawLabel(t("map.entrance"), ex, ey + dotR + smallFont * 0.95, smallFont, "#9cf5bf");
            }
        }

        // 4. Return portal marker + label
        for (const portal of map.portals) {
            const px = toSX(portal.x);
            const py = toSY(portal.y);
            if (px < -dotR * 3 || px > bw + dotR * 3 || py < -dotR * 3 || py > bh + dotR * 3) continue;
            for (const [r, color] of [
                [dotR + 2.4 * dpr, "#181d24"],
                [dotR + 1.4 * dpr, "#ffffff"],
                [dotR + 0.3 * dpr, PORTAL_COLOR],
            ] as const) {
                ctx.beginPath();
                ctx.arc(px, py, r, 0, Math.PI * 2);
                ctx.fillStyle = color;
                ctx.fill();
            }
            const portalLabel = `→ ${t(`mode.${portal.to}` as MessageKey)}`;
            if (zoneId === "anthill") {
                drawLabel(portalLabel, px - dotR * 3.1, py + smallFont * 0.15, smallFont, "#e3ccff");
            } else {
                drawLabel(portalLabel, px, py - dotR - smallFont * 0.95, smallFont, "#e3ccff");
            }
        }

        // 5. Named places (fade in for Large)
        if (labelAlpha > 0.02) {
            const places = getDungeonPlaceLabels(zoneId);
            const bossArea = map.map.areas[map.map.boss.area];
            for (const place of places) {
                if (isPyramid) {
                    const isBossPlace = bossArea?.name && place.name.en === bossArea.name.en;
                    if (isBossPlace) {
                        if (!exploration.isHallExplored(seed)) continue;
                    } else if (!exploration.isEntryExplored(seed)) {
                        continue;
                    }
                }
                const isBossLabel = bossArea?.name && place.name.en === bossArea.name.en;
                drawLabel(localizeText(place.name), toSX(place.x), toSY(place.y), isBossLabel ? labelFont * 1.06 : labelFont, isBossLabel ? "#ffb3b6" : "#ffffff");
            }
        }

        // 6. Super markers + edge arrows in Small
        if (data.superMarkers) {
            for (const { x, y } of data.superMarkers.values()) {
                if (isPyramid && !exploration.isWorldPointExplored(seed, x, y)) continue;
                const sx = toSX(x), sy = toSY(y);
                if (inStrict(sx, sy)) {
                    drawSuperMarker(ctx, sx, sy, Math.max(6.5 * dpr, dotR * 1.75));
                } else if (mediumBlend < 0.5 && largeBlend < 0.5) {
                    ctx.save();
                    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                    drawDungeonEdgeArrow(ctx, cssW, cssH, Math.atan2(y - cam.y, x - cam.x), RARITIES[7].color);
                    ctx.restore();
                }
            }
        }

        // 6b. Eye markers
        if (data.eyeMarkers?.length) {
            for (let i = 0; i < data.eyeMarkers.length; i++) {
                const em = data.eyeMarkers[i];
                const ex = toSX(em.x), ey = toSY(em.y);
                if (ex >= -8 && ey >= -8 && ex <= bw + 8 && ey <= bh + 8) drawEyeMarker(ctx, ex, ey);
            }
        }

        // 7. Squad mates (with off-screen edge arrows in Small/Medium)
        if (data.localMates && data.localMates.length > 0) {
            const smallR = Math.max(3.4, Math.min(5.0, cssW * 0.046)) * dpr;
            const largeR = Math.max(6, Math.min(8, cam.scale * 440)) * dpr;
            const r = smallR + (largeR - smallR) * largeBlend;
            for (const mate of data.localMates) {
                const mx = toSX(mate.x);
                const my = toSY(mate.y);
                if (inStrict(mx, my)) {
                    ctx.beginPath();
                    ctx.moveTo(mx, my - r);
                    ctx.lineTo(mx + r, my);
                    ctx.lineTo(mx, my + r);
                    ctx.lineTo(mx - r, my);
                    ctx.closePath();
                    ctx.fillStyle = "#ffe869";
                    ctx.fill();
                    ctx.strokeStyle = "#14181e";
                    ctx.lineWidth = Math.max(1.6, 2 * dpr);
                    ctx.stroke();

                    if (mate.beacon?.ready !== undefined) {
                        const bSize = Math.max(9.5 * dpr, r * 1.55);
                        drawMapBeaconMark(ctx, mx + r * 1.45, my - r * 0.08, bSize, mate.beacon.ready === 0);
                    }
                    if (mate.name) {
                        drawLabel(mate.name, mx, my - r - smallFont * 0.72, smallFont, "#ffe869");
                    }
                } else if (showEdgeArrows) {
                    ctx.save();
                    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                    drawDungeonEdgeArrow(ctx, cssW, cssH, Math.atan2(mate.y - cam.y, mate.x - cam.x), "#ffe869");
                    ctx.restore();
                }
            }
        }

        // 8. Self arrow
        if (data.player) {
            const px = toSX(data.player.x);
            const py = toSY(data.player.y);
            if (px >= -24 * dpr && py >= -24 * dpr && px <= bw + 24 * dpr && py <= bh + 24 * dpr) {
                const cornerUnit =
                    (mediumBlend < 0.5
                        ? Math.max(4.4, Math.min(5.8, Math.min(cssW, cssH) * 0.056))
                        : Math.max(5.0, Math.min(6.8, Math.min(cssW, cssH) * 0.032))) * dpr;
                const largeUnit = Math.max(8, Math.min(11, cam.scale * 620)) * dpr;
                const unit = cornerUnit + (largeUnit - cornerUnit) * largeBlend;
                ctx.save();
                ctx.translate(px, py);
                ctx.rotate(data.player.angle);
                ctx.beginPath();
                ctx.moveTo(unit * 1.15, 0);
                ctx.lineTo(-unit * 0.78, unit * 0.78);
                ctx.lineTo(-unit * 0.36, 0);
                ctx.lineTo(-unit * 0.78, -unit * 0.78);
                ctx.closePath();
                ctx.fillStyle = "#ffffff";
                ctx.strokeStyle = "#11151a";
                ctx.lineWidth = Math.max(2.0 * dpr, unit * 0.34);
                ctx.lineJoin = "round";
                ctx.stroke();
                ctx.fill();
                ctx.restore();
            }
        }

        ctx.restore();
        strokeMapBorder(ctx, bw, bh, borderDev, radiusDev, borderAlpha);
    }
}

/** Returns true if a zone belongs to EXPEDITION.zones and has no surface parent. */
export function isSurfaceZoneId(zoneId: ZoneId): boolean {
    return EXPEDITION.enabled.includes(zoneId) && !parentZone(zoneId);
}
