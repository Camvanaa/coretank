import { RARITIES, type LocalizedText } from "../../../shared/src";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { usualRarity, zoneMap } from "../../../shared/src/zoneMap";
import { shade } from "../ui/arena/dom";
import { DIFFICULTY_WALL_COLOR, outlinePath, paintLayeredMap } from "./layeredGround";
import { knowsShortcut } from "./shortcutMemory";

export type ZoneId = "fields" | "wastes" | "ruins" | "citadel";
export type ZoneMapView = "biome" | "difficulty";

export function drawSuperMarker(ctx: CanvasRenderingContext2D, x:number, y:number, r:number) {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i=0; i<10; i++) {
        const a = i*Math.PI/5-Math.PI/2, d = i%2 ? r*.51 : r;
        ctx.lineTo(x+d*Math.cos(a),y+d*Math.sin(a));
    }
    ctx.closePath();
    ctx.strokeStyle = '#161b22'; ctx.lineWidth = .48*r; ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = .22*r; ctx.stroke();
    ctx.fillStyle = RARITIES[7].color; ctx.fill();
    ctx.restore();
}

export interface ZonePlaceLabel {
    readonly name: LocalizedText;
    readonly x: number;
    readonly y: number;
}

export interface ZoneTheme {
    readonly id: ZoneId;
    /** Main walkable floor color (distinct biome color even with no walls in view). */
    readonly ground: string;
    /** Subtle top-edge highlight inside walls or UI cards. */
    readonly accent: string;
    /** Darker UI border tone matching accent. */
    readonly accentDark: string;
    /** Minimap wall color. */
    readonly mapWall: string;
}

export const ZONE_THEMES: Readonly<Record<ZoneId, ZoneTheme>> = {
    fields: {
        id: "fields",
        ground: "#7ec460",
        accent: "#53c95a",
        accentDark: "#338c38",
        mapWall: "#664733",
    },
    wastes: {
        id: "wastes",
        ground: "#dec07c",
        accent: "#e3a73b",
        accentDark: "#a67217",
        mapWall: "#7d5e2d",
    },
    ruins: {
        id: "ruins",
        ground: "#b5bbc2",
        accent: "#5fa7db",
        accentDark: "#38749e",
        mapWall: "#4b525c",
    },
    citadel: {
        id: "citadel",
        ground: "#736b82",
        accent: "#a96df5",
        accentDark: "#6e3cb3",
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

const minimapAtlasCache = new Map<string, HTMLCanvasElement>();
const placeLabelCache = new Map<ZoneId, readonly ZonePlaceLabel[]>();

/** Cached world coordinates of every named place in a zone (computed from its cells once). */
export function getZonePlaceLabels(zoneId: ZoneId): readonly ZonePlaceLabel[] {
    const cached = placeLabelCache.get(zoneId);
    if (cached) return cached;
    const lmap = EXPEDITION.zones.find((z) => z.id === zoneId)!.map;
    const map = zoneMap(zoneId);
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
    placeLabelCache.set(zoneId, labels);
    return labels;
}

/**
 * Cached static zone map background (biome or difficulty view).
 * Reused by the minimap, the large map overlay, and zone thumbnails without repainting every frame.
 */
export function getZoneMapCanvas(
    zoneId: ZoneId,
    widthPx: number,
    heightPx: number,
    options?: { showCheckpoints?: boolean; activeCheckpoint?: number; view?: ZoneMapView }
): HTMLCanvasElement {
    const showCp = options?.showCheckpoints ?? false;
    const activeCp = options?.activeCheckpoint ?? -1;
    const view: ZoneMapView = options?.view ?? "biome";
    const key = `${zoneId}:${knowsShortcut(zoneId) ? 1 : 0}:${view}:${widthPx}x${heightPx}:${showCp ? activeCp : "n"}`;
    const cached = minimapAtlasCache.get(key);
    if (cached) return cached;

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, widthPx);
    canvas.height = Math.max(1, heightPx);
    const ctx = canvas.getContext("2d")!;

    const theme = ZONE_THEMES[zoneId];
    const map = zoneMap(zoneId);
    // The map keeps its shape in the middle of the canvas, with wall around it
    const fit = Math.min(canvas.width / map.width, canvas.height / map.height);

    // 1. Ground & walls
    ctx.fillStyle = view === "difficulty" ? DIFFICULTY_WALL_COLOR : theme.mapWall;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate((canvas.width - map.width * fit) / 2, (canvas.height - map.height * fit) / 2);
    paintLayeredMap(ctx, zoneId, fit, theme.mapWall, view);

    // 2. Optional checkpoint markers (for zone picker thumbnails)
    if (showCp) {
        const dotR = Math.max(3.2, Math.min(widthPx, heightPx) * 0.038);
        map.checkpoints.forEach((cp, idx) => {
            const cx = (cp.x + map.width / 2) * fit;
            const cy = (cp.y + map.height / 2) * fit;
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
