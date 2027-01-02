import { RARITIES, type LocalizedText } from "../../../shared/src";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { layoutOf, zoneMap } from "../../../shared/src/zoneMap";
import { shade } from "../ui/arena/dom";
import { bakeSurface, canvasEpoch, releaseSurface, type CachedSurface } from "./canvasGuard";
import { DIFFICULTY_WALL_COLOR, outlinePath, paintLayeredMap } from "./layeredGround";
import { knowsShortcut } from "./shortcutMemory";

export type { ZoneId };
export type ZoneMapView = "biome" | "difficulty" | "minimap";

export function drawEyeMarker(ctx: CanvasRenderingContext2D, x: number, y: number) {
    ctx.beginPath();
    ctx.arc(x, y, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = "#ff8588";
    ctx.fill();
    ctx.strokeStyle = "#161b22";
    ctx.lineWidth = 1.1;
    ctx.stroke();
}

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
    colosseum: {
        id: "colosseum",
        ground: "#dbc08c",
        accent: "#d9583f",
        accentDark: "#96321f",
        mapWall: "#6d5c46",
    },
    stormheights: {
        id: "stormheights",
        ground: "#8c9fb3",
        accent: "#59a896",
        accentDark: "#366e62",
        mapWall: "#414e5d",
    },
    frozensea: {
        id: "frozensea",
        ground: "#c7dce8",
        accent: "#72bce0",
        accentDark: "#3f7491",
        mapWall: "#446278",
    },
    firstforge: {
        id: "firstforge",
        ground: "#7c736d",
        accent: "#b58d58",
        accentDark: "#7a5836",
        mapWall: "#443934",
    },
    anthill: {
        id: "anthill",
        ground: "#c4956a",
        accent: "#c98b49",
        accentDark: "#875724",
        mapWall: "#633f24",
    },
    pyramid: {
        id: "pyramid",
        ground: "#c7ad7c",
        accent: "#d6ab52",
        accentDark: "#8f6b24",
        mapWall: "#665133",
    },
};

export function resolveZoneId(gamemode: string): ZoneId | null {
    const raw = gamemode.replace(/^expedition\//, "");
    return EXPEDITION.enabled.find(id => id === raw) ?? null;
}

export function getZoneTheme(gamemode: string): ZoneTheme | null {
    const id = resolveZoneId(gamemode);
    return id ? ZONE_THEMES[id] : null;
}

const minimapAtlasCache = new Map<string, CachedSurface>();
const placeLabelCache = new Map<string, readonly ZonePlaceLabel[]>();
let minimapAtlasEpoch = -1;

function clearMinimapAtlasCache(): void {
    for (const c of minimapAtlasCache.values()) releaseSurface(c);
    minimapAtlasCache.clear();
}

/** Cached world coordinates of every named place in a zone (computed from its cells once per layout). */
export function getZonePlaceLabels(zoneId: ZoneId): readonly ZonePlaceLabel[] {
    const cacheKey = `${zoneId}:${layoutOf(zoneId)}`;
    const cached = placeLabelCache.get(cacheKey);
    if (cached) return cached;
    const map = zoneMap(zoneId);
    const lmap = map.map;
    const labels: ZonePlaceLabel[] = [];
    const bossArea = lmap.areas[lmap.boss.area];
    const [ec, er] = lmap.entrance;
    const entranceArea = map.layers.area(ec, er);
    const sums = new Map<typeof bossArea, { sx: number; sy: number; n: number; cells: { x: number; y: number }[] }>();
    for (let row = 0; row < map.tiles.length; row++) {
        const line = map.tiles[row];
        for (let col = 0; col < line.length; col++) {
            if (line[col] === "#" || line[col] === "=") continue;
            const area = map.layers.area(col, row);
            if (!area.name) continue;
            let acc = sums.get(area);
            if (!acc) sums.set(area, (acc = { sx: 0, sy: 0, n: 0, cells: [] }));
            const x = (col + 0.5) * map.size - map.width / 2;
            const y = (row + 0.5) * map.size - map.height / 2;
            acc.sx += x;
            acc.sy += y;
            acc.n++;
            acc.cells.push({ x, y });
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
            const cx = acc.sx / acc.n;
            const cy = acc.sy / acc.n;
            const cCol = Math.floor((cx + map.width / 2) / map.size);
            const cRow = Math.floor((cy + map.height / 2) / map.size);
            if (map.layers.area(cCol, cRow) === area) {
                labels.push({ name: area.name, x: cx, y: cy });
            } else {
                // Hollow ring around another area (e.g. Colosseum Race Track): centre on its northern stretch
                const band = acc.cells.filter((c) => Math.abs(c.x - cx) <= map.size * 1.5 && c.y < cy);
                const pick = band.length > 0 ? band : acc.cells;
                labels.push({
                    name: area.name,
                    x: pick.reduce((s, c) => s + c.x, 0) / pick.length,
                    y: pick.reduce((s, c) => s + c.y, 0) / pick.length,
                });
            }
        }
    }
    if (placeLabelCache.size >= 32) placeLabelCache.clear();
    placeLabelCache.set(cacheKey, labels);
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
): CachedSurface {
    const ep = canvasEpoch();
    if (minimapAtlasEpoch !== ep) {
        clearMinimapAtlasCache();
        minimapAtlasEpoch = ep;
    }
    const showCp = options?.showCheckpoints ?? false;
    const activeCp = options?.activeCheckpoint ?? -1;
    const view: ZoneMapView = options?.view ?? "biome";
    const key = `${zoneId}:${layoutOf(zoneId)}:${knowsShortcut(zoneId) ? 1 : 0}:${view}:${widthPx}x${heightPx}:${showCp ? activeCp : "n"}`;
    const cached = minimapAtlasCache.get(key);
    if (cached) return cached;

    const w = Math.max(1, widthPx);
    const h = Math.max(1, heightPx);
    const theme = ZONE_THEMES[zoneId];
    const map = zoneMap(zoneId);
    const fit = Math.min(w / map.width, h / map.height);
    const canvas = bakeSurface(w, h, false, (ctx) => {
        ctx.fillStyle = view === "difficulty" ? DIFFICULTY_WALL_COLOR : theme.mapWall;
        ctx.fillRect(0, 0, w, h);
        ctx.translate((w - map.width * fit) / 2, (h - map.height * fit) / 2);
        paintLayeredMap(ctx, zoneId, fit, theme.mapWall, view);

        if (showCp) {
            const solo = EXPEDITION.solo.includes(zoneId);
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
                ctx.fillStyle = solo || isActive || isStart ? "#00e16e" : "#00b2e1";
                ctx.fill();
            });
        }
    });

    if (minimapAtlasCache.size >= 48) clearMinimapAtlasCache();
    minimapAtlasCache.set(key, canvas);
    return canvas;
}
