import { RARITIES, type LocalizedText } from "../../../shared/src";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { usualRarity, zoneMap } from "../../../shared/src/zoneMap";
import { shade } from "../ui/arena/dom";
import { DIFFICULTY_WALL_COLOR, outlinePath, paintLayeredMap } from "./layeredGround";
import { knowsShortcut } from "./shortcutMemory";
import { getZoneLayoutGrid } from "./zoneTiles";

export type ZoneId = "fields" | "wastes" | "ruins" | "citadel";
export type ZoneMapView = "biome" | "difficulty";

export interface ZonePlaceLabel {
    readonly name: LocalizedText;
    readonly x: number;
    readonly y: number;
}

export interface ZoneTheme {
    readonly id: ZoneId;
    /** Main walkable floor color (distinct biome color even with no walls in view). */
    readonly ground: string;
    /** Secondary floor pattern grid line color. */
    readonly gridColor: string;
    /** Grid opacity at 1x backing scale. */
    readonly gridAlpha: number;
    /** Dimmed out-of-arena border color. */
    readonly border: string;
    /** Seamless connected wall body fill. */
    readonly wallFill: string;
    /** Seamless connected wall outer stroke. */
    readonly wallStroke: string;
    /** Subtle top-edge highlight inside walls or UI cards. */
    readonly accent: string;
    /** Darker UI border tone matching accent. */
    readonly accentDark: string;
    /** Boss hall floor tint (subtle contrast inside hall bounds). */
    readonly bossFloor: string;
    /** Minimap background ground color. */
    readonly mapGround: string;
    /** Minimap wall color. */
    readonly mapWall: string;
}

export const ZONE_THEMES: Readonly<Record<ZoneId, ZoneTheme>> = {
    fields: {
        id: "fields",
        ground: "#7ec460",
        gridColor: "#355924",
        gridAlpha: 0.08,
        border: "#253d18",
        wallFill: "#4d7839",
        wallStroke: "#2f5020",
        accent: "#53c95a",
        accentDark: "#338c38",
        bossFloor: "rgba(215, 52, 60, 0.06)",
        mapGround: "#7ec460",
        mapWall: "#664733",
    },
    wastes: {
        id: "wastes",
        ground: "#dec07c",
        gridColor: "#75581e",
        gridAlpha: 0.085,
        border: "#4d3812",
        wallFill: "#96733b",
        wallStroke: "#63471c",
        accent: "#e3a73b",
        accentDark: "#a67217",
        bossFloor: "rgba(215, 52, 60, 0.06)",
        mapGround: "#d9bc7a",
        mapWall: "#7d5e2d",
    },
    ruins: {
        id: "ruins",
        ground: "#b5bbc2",
        gridColor: "#464f59",
        gridAlpha: 0.09,
        border: "#272d34",
        wallFill: "#5f6873",
        wallStroke: "#3a414a",
        accent: "#5fa7db",
        accentDark: "#38749e",
        bossFloor: "rgba(215, 52, 60, 0.06)",
        mapGround: "#aab1b9",
        mapWall: "#4b525c",
    },
    citadel: {
        id: "citadel",
        ground: "#736b82",
        gridColor: "#241d30",
        gridAlpha: 0.11,
        border: "#150f1e",
        wallFill: "#433c54",
        wallStroke: "#272233",
        accent: "#a96df5",
        accentDark: "#6e3cb3",
        bossFloor: "rgba(235, 64, 72, 0.08)",
        mapGround: "#6c647b",
        mapWall: "#332c42",
    },
};

export function resolveZoneId(gamemode: string): ZoneId | null {
    const raw = gamemode.replace(/^expedition\//, "");
    if (raw === "fields" || raw === "wastes" || raw === "ruins" || raw === "citadel") return raw;
    return null;
}

export function getZoneTheme(gamemode: string): ZoneTheme | null {
    const id = resolveZoneId(gamemode);
    return id ? ZONE_THEMES[id] : null;
}

/** The walls the server collides with (shared/src/wallOutline.ts), filled up to the map's border. */
export function getZoneWallPath(zoneId: ZoneId): Path2D {
    const { walls, width, height } = zoneMap(zoneId);
    return outlinePath(walls, width, height);
}

const minimapAtlasCache = new Map<string, HTMLCanvasElement>();
const placeLabelCache = new Map<ZoneId, readonly ZonePlaceLabel[]>();

/** Cached world coordinates of every named place in a zone (computed from its cells once). */
export function getZonePlaceLabels(zoneId: ZoneId): readonly ZonePlaceLabel[] {
    const cached = placeLabelCache.get(zoneId);
    if (cached) return cached;
    const zoneDef = EXPEDITION.zones.find((z) => z.id === zoneId);
    const map = zoneMap(zoneId);
    const labels: ZonePlaceLabel[] = [];
    if (zoneDef && "map" in zoneDef && map.layers) {
        const lmap = zoneDef.map;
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
            if (area === entranceArea) {
                const cp = map.checkpoints[0];
                labels.push({ name: area.name, x: cp.x, y: cp.y - map.size * 3.6 });
                continue;
            }
            const acc = sums.get(area);
            if (acc && acc.n > 0) {
                labels.push({ name: area.name, x: acc.sx / acc.n, y: acc.sy / acc.n });
            }
        }
    }
    placeLabelCache.set(zoneId, labels);
    return labels;
}

/** Difficulty view for legacy character-grid zones (Wastes, Ruins, Citadel) using `usualRarity`. */
function paintFactoryDifficultyMap(ctx: CanvasRenderingContext2D, zoneId: ZoneId, sx: number, sy: number): void {
    const { canvas } = ctx;
    const zoneDef = EXPEDITION.zones.find((z) => z.id === zoneId)!;
    const map = zoneMap(zoneId);
    const { hall } = getZoneLayoutGrid(zoneId);

    ctx.fillStyle = DIFFICULTY_WALL_COLOR;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const byRarity = new Map<number, Path2D>();
    const padX = 1.2 / sx;
    const padY = 1.2 / sy;
    for (const cell of map.cells) {
        const r = usualRarity(zoneDef, cell);
        let bucket = byRarity.get(r);
        if (!bucket) byRarity.set(r, (bucket = new Path2D()));
        bucket.rect(
            (cell.col * map.size - padX) * sx,
            (cell.row * map.size - padY) * sy,
            (map.size + padX * 2) * sx,
            (map.size + padY * 2) * sy
        );
    }
    for (const [r, path] of byRarity) {
        ctx.fillStyle = RARITIES[r]?.color ?? RARITIES[0].color;
        ctx.fill(path);
    }

    // Boss hall dashed crimson border
    const hx = (hall.x - hall.w + map.width / 2) * sx;
    const hy = (hall.y - hall.h + map.height / 2) * sy;
    const hw = hall.w * 2 * sx;
    const hh = hall.h * 2 * sy;
    ctx.save();
    ctx.fillStyle = "rgba(241, 78, 84, 0.16)";
    ctx.fillRect(hx, hy, hw, hh);
    ctx.strokeStyle = "#f14e54";
    ctx.lineWidth = Math.max(1.8, Math.min(canvas.width, canvas.height) * 0.014);
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(hx, hy, hw, hh);
    ctx.restore();

    // Uniform dark walls on top
    ctx.save();
    ctx.translate(canvas.width * 0.5, canvas.height * 0.5);
    ctx.scale(sx, sy);
    const wallPath = getZoneWallPath(zoneId);
    ctx.fillStyle = DIFFICULTY_WALL_COLOR;
    ctx.fill(wallPath);
    ctx.strokeStyle = "#1c2128";
    ctx.lineWidth = 55;
    ctx.lineJoin = "round";
    ctx.stroke(wallPath);
    ctx.restore();
}

/** Boss hall, walls and an optional faint grid of a map that is drawn with Factory tiles, over its ground. */
function paintFactoryMap(ctx: CanvasRenderingContext2D, zoneId: ZoneId, sx: number, sy: number, showGrid: boolean): void {
    const { canvas } = ctx;
    const theme = ZONE_THEMES[zoneId];
    const map = zoneMap(zoneId);
    const { hall } = getZoneLayoutGrid(zoneId);

    // Optional subtle grid lines for zone picker thumbnails
    if (showGrid) {
        ctx.strokeStyle = theme.gridColor;
        ctx.globalAlpha = 0.16;
        ctx.lineWidth = 1;
        const stepX = map.size * 4 * sx;
        const stepY = map.size * 4 * sy;
        ctx.beginPath();
        for (let gx = stepX; gx < canvas.width; gx += stepX) {
            ctx.moveTo(Math.round(gx) + 0.5, 0);
            ctx.lineTo(Math.round(gx) + 0.5, canvas.height);
        }
        for (let gy = stepY; gy < canvas.height; gy += stepY) {
            ctx.moveTo(0, Math.round(gy) + 0.5);
            ctx.lineTo(canvas.width, Math.round(gy) + 0.5);
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
    }

    // Boss hall floor tint + crimson outline
    const hx = (hall.x - hall.w + map.width / 2) * sx;
    const hy = (hall.y - hall.h + map.height / 2) * sy;
    const hw = hall.w * 2 * sx;
    const hh = hall.h * 2 * sy;
    ctx.fillStyle = "rgba(241, 78, 84, 0.34)";
    ctx.fillRect(hx, hy, hw, hh);
    ctx.strokeStyle = "rgba(241, 78, 84, 0.85)";
    ctx.lineWidth = Math.max(1.5, Math.min(canvas.width, canvas.height) * 0.018);
    ctx.strokeRect(hx, hy, hw, hh);

    // Seamless connected wall shapes in zone's dark wall tone
    ctx.save();
    ctx.translate(canvas.width * 0.5, canvas.height * 0.5);
    ctx.scale(sx, sy);
    const wallPath = getZoneWallPath(zoneId);
    ctx.fillStyle = theme.mapWall;
    ctx.fill(wallPath);
    ctx.strokeStyle = theme.wallStroke;
    ctx.lineWidth = 55;
    ctx.lineJoin = "round";
    ctx.stroke(wallPath);
    ctx.restore();
}

/**
 * Cached static zone map background (biome or difficulty view, seamless walls, Boss arena).
 * Reused by the minimap, the large map overlay, and zone thumbnails without repainting every frame.
 */
export function getZoneMapCanvas(
    zoneId: ZoneId,
    widthPx: number,
    heightPx: number,
    options?: { showCheckpoints?: boolean; activeCheckpoint?: number; showGrid?: boolean; view?: ZoneMapView }
): HTMLCanvasElement {
    const showCp = options?.showCheckpoints ?? false;
    const activeCp = options?.activeCheckpoint ?? -1;
    const showGrid = options?.showGrid ?? false;
    const view: ZoneMapView = options?.view ?? "biome";
    const key = `${zoneId}:${knowsShortcut(zoneId) ? 1 : 0}:${view}:${widthPx}x${heightPx}:${showCp ? activeCp : "n"}:${showGrid ? 1 : 0}`;
    const cached = minimapAtlasCache.get(key);
    if (cached) return cached;

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, widthPx);
    canvas.height = Math.max(1, heightPx);
    const ctx = canvas.getContext("2d")!;

    const theme = ZONE_THEMES[zoneId];
    const map = zoneMap(zoneId);
    // A layered map keeps its shape in the middle of the canvas, with wall around it; the others fill the canvas
    const fit = map.layers ? Math.min(canvas.width / map.width, canvas.height / map.height) : 0;
    const sx = fit || canvas.width / map.width;
    const sy = fit || canvas.height / map.height;
    const ox = (canvas.width - map.width * sx) / 2;
    const oy = (canvas.height - map.height * sy) / 2;

    // 1. Ground & walls
    const outerWall = view === "difficulty" ? DIFFICULTY_WALL_COLOR : theme.mapWall;
    ctx.fillStyle = map.layers ? outerWall : theme.mapGround;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(ox, oy);
    if (map.layers) paintLayeredMap(ctx, zoneId, fit, theme.mapWall, view);
    else if (view === "difficulty") paintFactoryDifficultyMap(ctx, zoneId, sx, sy);
    else paintFactoryMap(ctx, zoneId, sx, sy, showGrid);

    // 2. Optional checkpoint markers (for zone picker thumbnails)
    if (showCp) {
        const dotR = Math.max(3.2, Math.min(widthPx, heightPx) * 0.038);
        map.checkpoints.forEach((cp, idx) => {
            const cx = (cp.x + map.width / 2) * sx;
            const cy = (cp.y + map.height / 2) * sy;
            const isStart = idx === 0;
            const isActive = idx === activeCp;
            ctx.beginPath();
            ctx.arc(cx, cy, dotR + 1.5, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(20, 24, 30, 0.78)";
            ctx.fill();
            ctx.beginPath();
            ctx.arc(cx, cy, dotR, 0, Math.PI * 2);
            ctx.fillStyle = isActive || isStart ? "#00e16e" : "#00b2e1";
            ctx.fill();
        });
    }

    if (minimapAtlasCache.size >= 48) minimapAtlasCache.clear();
    minimapAtlasCache.set(key, canvas);
    return canvas;
}
