import { EFFECT_BIT_BY_ID, RARITIES, type Rarity } from "../../../shared/src";
import { EXPEDITION, parentZone } from "../../../shared/src/catalog/expedition";
import {
    ENTRY_ROW as PYRAMID_ENTRY_ROW,
    HALL_MAX as PYRAMID_HALL_MAX,
    HALL_MIN as PYRAMID_HALL_MIN,
    ROOMS as PYRAMID_ROOMS,
    SIZE as PYRAMID_SIZE,
} from "../../../shared/src/catalog/pyramidMap";
import type { SquadUpdate } from "../../../shared/src/expedition";
import { BIOMES, type Biome, type WallMaterial, type ZoneId } from "../../../shared/src/layeredMap";
import { layoutOf, usualRarity, zoneMap } from "../../../shared/src/zoneMap";
import { localizeText, t, type MessageKey } from "../i18n";
import type { WorldState } from "../protocol/state";
import { drawMapBeaconMark } from "../render/beacon";
import { canvasEpoch, createTrackedCanvas, releaseCanvasBacking, watchDomCanvas } from "../render/canvasGuard";
import { BIOME_MAP_COLORS, DIFFICULTY_WALL_COLOR, outlinePath } from "../render/layeredGround";
import { PORTAL_COLOR } from "../render/portals";
import { CANVAS_FONT } from "../render/textCache";
import type { WorldMapViewMode } from "../render/worldMap";
import { ZONE_THEMES, drawSuperMarker, type ZoneMapView, type ZonePlaceLabel, type ZoneTheme } from "../render/zoneTheme";
import { el, toggleClass } from "../ui/arena/dom";
import { localToWorld } from "./worldMapMath";

const FONT_FAMILY = CANVAS_FONT;
const ENTRANCE_COLOR = "#00e16e";
const DRAG_THRESHOLD_PX = 6;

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

/**
 * Minimap renderer dedicated to inside-only dungeons (`anthill`, `pyramid`).
 * Uses no overworld `ORIGINS` coordinates; Pyramid minimap reveals only explored rooms & adjacent doorways.
 */
export function drawDungeonMinimap(
    ctx: CanvasRenderingContext2D,
    state: WorldState,
    zoneId: ZoneId,
    sizeCss: number,
    dpr: number,
    exploration: PyramidExploration = pyramidExploration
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
    const seed = layoutOf(zoneId);
    const player = state.getPlayer();
    if (isPyramid && player) {
        exploration.visitWorld(seed, player.worldX, player.worldY);
    }
    const explored = isPyramid ? exploration.exploredSet(seed) : undefined;

    const bg = renderDungeonMapCanvas(zoneId, "minimap", backingW, backingH, explored, isPyramid ? exploration.revision : undefined);
    ctx.drawImage(bg, 0, 0, width, height);

    const map = zoneMap(zoneId);
    const fit = Math.min(width / map.width, height / map.height);
    const toX = (wx: number) => width * 0.5 + wx * fit;
    const toY = (wy: number) => height * 0.5 + wy * fit;
    const dotR = Math.max(2.6, Math.min(width, height) * 0.036);

    // Entrance marker (green)
    const entrance = map.checkpoints[0];
    if (entrance) {
        const ex = toX(entrance.x);
        const ey = toY(entrance.y);
        ctx.beginPath();
        ctx.arc(ex, ey, dotR + 1.4, 0, Math.PI * 2);
        ctx.fillStyle = "#181d24";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(ex, ey, dotR, 0, Math.PI * 2);
        ctx.fillStyle = ENTRANCE_COLOR;
        ctx.fill();
    }

    // Return portal marker (purple)
    for (const { x, y } of map.portals) {
        const px = toX(x);
        const py = toY(y);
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
        drawSuperMarker(ctx, toX(x), toY(y), Math.max(6.5, dotR * 1.7));
    }

    // Squadmate diamond markers + Homecoming beacon
    const mateR = Math.max(3.4, Math.min(width, height) * 0.052);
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
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = "#161b22";
        ctx.stroke();
        if (mate.beacon?.ready !== undefined) {
            drawMapBeaconMark(ctx, mx + mateR * 1.65, my - mateR * 0.05, Math.max(9.5, mateR * 1.6), mate.beacon.ready === 0);
        }
    }

    // Player arrow
    if (player) {
        const px = Math.max(5, Math.min(width - 5, toX(player.worldX)));
        const py = Math.max(5, Math.min(height - 5, toY(player.worldY)));
        const unit = Math.max(4.4, Math.min(6.4, width * 0.054));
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
    readonly exploration?: PyramidExploration;
}

interface DungeonCamera {
    x: number;
    y: number;
    scale: number;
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

    private readonly pointers = new Map<number, { x: number; y: number }>();
    private primaryId: number | null = null;
    private primaryStart = { x: 0, y: 0 };
    private dragging = false;
    private pinchDist = 0;
    private pinchMid = { x: 0, y: 0 };
    private redraw = 0;

    public constructor() {
        this.canvas = el("canvas", "zm-canvas wm-canvas", { "aria-hidden": "true" });
        this.ctx = this.canvas.getContext("2d")!;
        this.root = el("div", "zm-frame wm-frame zm-dungeon-frame", {}, [this.canvas]);
        watchDomCanvas(this.canvas, () => {
            if (this.lastData) this.render(this.lastData, this.dpr);
        });
        this.bindPointerEvents();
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
                if (!this.zoneId || this.cssW <= 0 || this.cssH <= 0) return;
                e.preventDefault();
                const pt = localPt(e);
                const delta = Math.max(-240, Math.min(240, e.deltaY));
                this.zoomAt(pt.x, pt.y, Math.exp(-delta * 0.0014));
                this.redrawIfReady();
            },
            { passive: false }
        );
    }

    private redrawIfReady(): void {
        this.redraw ||= requestAnimationFrame(() => {
            this.redraw = 0;
            if (this.lastData && this.root.isConnected) this.render(this.lastData, this.dpr, this.cssW, this.cssH);
        });
    }

    public render(data: DungeonMapRenderData, dpr: number, widthOverride?: number, heightOverride?: number): void {
        this.lastData = data;
        this.dpr = dpr;
        const zoneId = data.zoneId;
        const cssW = Math.max(120, Math.floor(widthOverride ?? this.root.clientWidth));
        const cssH = Math.max(120, Math.floor(heightOverride ?? this.root.clientHeight));
        if (cssW <= 0 || cssH <= 0) return;

        const firstForZone = this.zoneId !== zoneId;
        this.cssW = cssW;
        this.cssH = cssH;
        if (firstForZone) this.fitMap(zoneId);
        else this.camera = this.clampCamera(this.camera, zoneId, cssW, cssH);

        const bw = Math.max(1, Math.round(cssW * dpr));
        const bh = Math.max(1, Math.round(cssH * dpr));
        if (this.canvas.width !== bw || this.canvas.height !== bh) {
            this.canvas.width = bw;
            this.canvas.height = bh;
        }
        const cssWStr = `${cssW}px`;
        const cssHStr = `${cssH}px`;
        if (this.canvas.style.width !== cssWStr) this.canvas.style.width = cssWStr;
        if (this.canvas.style.height !== cssHStr) this.canvas.style.height = cssHStr;

        const ctx = this.ctx;
        const map = zoneMap(zoneId);
        const theme = safeZoneTheme(zoneId);
        const isPyramid = zoneId === "pyramid";
        const seed = layoutOf(zoneId);
        const exploration = data.exploration ?? pyramidExploration;
        if (isPyramid && data.player) {
            exploration.visitWorld(seed, data.player.x, data.player.y);
        }
        const explored = isPyramid ? exploration.exploredSet(seed) : undefined;

        // 1. Background fill
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = isPyramid
            ? DUNGEON_UNEXPLORED_COLOR
            : this.view === "difficulty"
              ? DIFFICULTY_WALL_COLOR
              : theme.mapWall;
        ctx.fillRect(0, 0, bw, bh);

        if (data.blinded) return;

        // 2. Draw cached dungeon map atlas under camera transform
        const atlasPx = 768;
        const atlas = renderDungeonMapCanvas(zoneId, this.view, atlasPx, atlasPx, explored, isPyramid ? exploration.revision : undefined);
        const cam = this.camera;
        const toSX = (wx: number) => (cssW * 0.5 + (wx - cam.x) * cam.scale) * dpr;
        const toSY = (wy: number) => (cssH * 0.5 + (wy - cam.y) * cam.scale) * dpr;
        const left = toSX(-map.width * 0.5);
        const top = toSY(-map.height * 0.5);
        const drawW = map.width * cam.scale * dpr;
        const drawH = map.height * cam.scale * dpr;

        ctx.imageSmoothingEnabled = !isPyramid;
        ctx.drawImage(atlas, left, top, drawW, drawH);
        ctx.imageSmoothingEnabled = true;

        // Crisp border frame around the dungeon square bounds
        ctx.strokeStyle = isPyramid ? "#2d3540" : "#1c222a";
        ctx.lineWidth = 2 * dpr;
        ctx.strokeRect(left, top, drawW, drawH);

        const dotR = Math.max(5.5, Math.min(8, cam.scale * 420)) * dpr;
        const labelFont = Math.max(11.5, Math.min(13.5, Math.min(cssW, cssH) * 0.024)) * dpr;
        const smallFont = Math.max(11, labelFont * 0.9);
        const placed: { x: number; y: number; half: number; h: number }[] = [];

        const drawLabel = (text: string, sx: number, sy: number, fontPx: number, fill = "#ffffff"): void => {
            ctx.save();
            ctx.font = `700 ${fontPx}px ${FONT_FAMILY}`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            const halfW = ctx.measureText(text).width * 0.5 + 6 * dpr;
            const halfH = fontPx * 0.65 + 3 * dpr;
            if (sx + halfW < 0 || sx - halfW > bw || sy + halfH < 0 || sy - halfH > bh) {
                ctx.restore();
                return;
            }
            const lx = Math.max(halfW, Math.min(bw - halfW, sx));
            const line = fontPx + Math.max(4 * dpr, fontPx * 0.34) + 3 * dpr;
            const ly = [sy, sy - line, sy + line, sy - 2 * line, sy + 2 * line].find(
                (y) =>
                    y >= halfH &&
                    y <= bh - halfH &&
                    placed.every((o) => Math.abs(o.x - lx) >= o.half + halfW || Math.abs(o.y - y) >= (o.h + line) * 0.5)
            );
            if (ly === undefined) {
                ctx.restore();
                return;
            }
            placed.push({ x: lx, y: ly, half: halfW, h: line });
            ctx.lineJoin = "round";
            ctx.lineWidth = Math.max(3 * dpr, fontPx * 0.28);
            ctx.strokeStyle = "#14181e";
            ctx.fillStyle = fill;
            ctx.strokeText(text, lx, ly);
            ctx.fillText(text, lx, ly);
            ctx.restore();
        };

        // 3. Entrance marker + label
        const entrance = map.checkpoints[0];
        if (entrance) {
            const ex = toSX(entrance.x);
            const ey = toSY(entrance.y);
            for (const [r, color] of [
                [dotR + 2.6 * dpr, "#181d24"],
                [dotR + 1.5 * dpr, "#ffffff"],
                [dotR, ENTRANCE_COLOR],
            ] as const) {
                ctx.beginPath();
                ctx.arc(ex, ey, r, 0, Math.PI * 2);
                ctx.fillStyle = color;
                ctx.fill();
            }
            drawLabel(t("map.entrance"), ex, ey + dotR + smallFont * 0.95, smallFont, "#9cf5bf");
        }

        // 4. Return portal marker + label
        for (const portal of map.portals) {
            const px = toSX(portal.x);
            const py = toSY(portal.y);
            for (const [r, color] of [
                [dotR + 2.8 * dpr, "#181d24"],
                [dotR + 1.7 * dpr, "#ffffff"],
                [dotR + 0.4 * dpr, PORTAL_COLOR],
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

        // 5. Named places (all 16 in Anthill; Entry Vestibule / Pharaoh's Hall in Pyramid only once explored)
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

        // 6. Super markers
        if (data.superMarkers) {
            for (const { x, y } of data.superMarkers.values()) {
                if (isPyramid && !exploration.isWorldPointExplored(seed, x, y)) continue;
                drawSuperMarker(ctx, toSX(x), toSY(y), dotR * 1.8);
            }
        }

        // 7. Squad mates (always visible so teammates can regroup inside the dungeon)
        if (data.localMates && data.localMates.length > 0) {
            const r = Math.max(6, Math.min(8, cam.scale * 440)) * dpr;
            for (const mate of data.localMates) {
                const mx = toSX(mate.x);
                const my = toSY(mate.y);
                if (mx < -40 || my < -40 || mx > bw + 40 || my > bh + 40) continue;
                ctx.beginPath();
                ctx.moveTo(mx, my - r);
                ctx.lineTo(mx + r, my);
                ctx.lineTo(mx, my + r);
                ctx.lineTo(mx - r, my);
                ctx.closePath();
                ctx.fillStyle = "#ffe869";
                ctx.fill();
                ctx.strokeStyle = "#14181e";
                ctx.lineWidth = 2 * dpr;
                ctx.stroke();

                if (mate.beacon?.ready !== undefined) {
                    const bSize = Math.max(10 * dpr, r * 1.55);
                    drawMapBeaconMark(ctx, mx + r * 1.45, my - r * 0.08, bSize, mate.beacon.ready === 0);
                }
                if (mate.name) {
                    drawLabel(mate.name, mx, my - r - smallFont * 0.72, smallFont, "#ffe869");
                }
            }
        }

        // 8. Self arrow
        if (data.player) {
            const px = toSX(data.player.x);
            const py = toSY(data.player.y);
            if (px >= -24 && py >= -24 && px <= bw + 24 && py <= bh + 24) {
                const unit = Math.max(8, Math.min(11, cam.scale * 620)) * dpr;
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
                ctx.lineWidth = Math.max(2.6 * dpr, unit * 0.34);
                ctx.lineJoin = "round";
                ctx.stroke();
                ctx.fill();
                ctx.restore();
            }
        }
    }
}

/** Legend builder for in-dungeon M map view. */
export function buildDungeonMapLegend(legend: HTMLElement, zoneId: ZoneId, view: WorldMapViewMode): void {
    const items: HTMLElement[] = [];
    const addChip = (color: string, label: string, kind: "box" | "dot" | "boss" = "box") => {
        const swatch = el("i", `zm-swatch is-${kind}`);
        swatch.style.setProperty("--sw", color);
        items.push(el("span", "zm-item ol-thin", {}, [swatch, el("span", "", {}, [label])]));
    };

    const map = zoneMap(zoneId);
    if (view === "difficulty") {
        const seen = new Set<number>();
        for (const cell of map.cells) seen.add(usualRarity(cell));
        for (const r of [...seen].sort((a, b) => a - b) as Rarity[]) {
            addChip(RARITIES[r].color, localizeText(RARITIES[r].name));
        }
    } else {
        for (const b of map.layers.biomes) {
            addChip(safeBiomeMapColor(b), localizeText(BIOMES[b]));
        }
    }

    addChip(ENTRANCE_COLOR, t("map.entrance"), "dot");
    const parent = parentZone(zoneId);
    addChip(
        PORTAL_COLOR,
        parent ? `${t("map.portal")} → ${t(`mode.${parent}` as MessageKey)}` : t("map.portal"),
        "dot"
    );
    addChip("#f14e54", t("map.boss"), "boss");
    if (zoneId === "pyramid") {
        addChip(DUNGEON_UNEXPLORED_COLOR, t("map.unexplored"), "box");
    }

    legend.replaceChildren(...items);
}

/** Returns true if a zone belongs to EXPEDITION.zones and has no surface parent. */
export function isSurfaceZoneId(zoneId: ZoneId): boolean {
    return EXPEDITION.enabled.includes(zoneId) && !parentZone(zoneId);
}
