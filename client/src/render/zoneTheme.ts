import { RARITIES } from "../../../shared/src";
import { EXPEDITION, type Species } from "../../../shared/src/catalog/expedition";
import { zoneMap } from "../../../shared/src/zoneMap";
import { shade } from "../ui/arena/dom";
import type { ColorPalette } from "./colors";

export type ZoneId = "fields" | "wastes" | "ruins" | "citadel";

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
        ground: "#8cbf6e",
        gridColor: "#355924",
        gridAlpha: 0.08,
        border: "#253d18",
        wallFill: "#4d7839",
        wallStroke: "#2f5020",
        accent: "#53c95a",
        accentDark: "#338c38",
        bossFloor: "rgba(215, 52, 60, 0.06)",
        mapGround: "#84b866",
        mapWall: "#3f652e",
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

interface Pt {
    readonly x: number;
    readonly y: number;
}

// Directions: 0=East(+1,0), 1=South(0,+1), 2=West(-1,0), 3=North(0,-1)
const DX = [1, 0, -1, 0] as const;
const DY = [0, 1, 0, -1] as const;

interface GridEdge {
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
    readonly dir: number;
    used: boolean;
}

const wallPathCache = new Map<ZoneId, Path2D>();
const WALL_CORNER_RADIUS = 68; // World units (~13.6% of 500-unit cell)

/**
 * Trace the union of all `#` wall cells in `zoneId` into seamless closed contour loops
 * (zero internal seam lines between adjacent merged rectangles) and round every interior
 * 90-degree corner visually while collision stays exact on the server.
 */
export function getZoneWallPath(zoneId: ZoneId): Path2D {
    const cached = wallPathCache.get(zoneId);
    if (cached) return cached;

    const zone = EXPEDITION.zones.find((z) => z.id === zoneId)!;
    const tiles = zone.tiles;
    const rows = tiles.length;
    const cols = tiles[0].length;
    const cellSize = EXPEDITION.cellSize;
    const halfW = (cols * cellSize) / 2;
    const halfH = (rows * cellSize) / 2;

    const isWall = (c: number, r: number): boolean =>
        r >= 0 && r < rows && c >= 0 && c < cols && tiles[r][c] === "#";

    // Emit directed boundary edges with solid `#` strictly on the RIGHT of each edge.
    const edges: GridEdge[] = [];
    const byStart = new Map<number, GridEdge[]>();
    const stride = cols + 1;
    const keyOf = (x: number, y: number) => y * stride + x;
    const addEdge = (x0: number, y0: number, x1: number, y1: number, dir: number) => {
        const edge: GridEdge = { x0, y0, x1, y1, dir, used: false };
        edges.push(edge);
        const k = keyOf(x0, y0);
        let bucket = byStart.get(k);
        if (!bucket) byStart.set(k, (bucket = []));
        bucket.push(edge);
    };

    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            if (!isWall(c, r)) continue;
            if (!isWall(c, r - 1)) addEdge(c, r, c + 1, r, 0); // East
            if (!isWall(c + 1, r)) addEdge(c + 1, r, c + 1, r + 1, 1); // South
            if (!isWall(c, r + 1)) addEdge(c + 1, r + 1, c, r + 1, 2); // West
            if (!isWall(c - 1, r)) addEdge(c, r + 1, c, r, 3); // North
        }
    }

    // Stitch directed edges into closed loops; at checkerboard corners turn RIGHT (CW around solid).
    const loops: Pt[][] = [];
    for (const startEdge of edges) {
        if (startEdge.used) continue;
        const raw: Pt[] = [];
        let cur: GridEdge | undefined = startEdge;
        while (cur && !cur.used) {
            cur.used = true;
            raw.push({ x: cur.x0, y: cur.y0 });
            const candidates = byStart.get(keyOf(cur.x1, cur.y1));
            if (!candidates) break;
            // Priority from incoming dir: right turn (+1), straight (0), left turn (+3)
            const order = [(cur.dir + 1) & 3, cur.dir, (cur.dir + 3) & 3];
            let next: GridEdge | undefined;
            for (const wantDir of order) {
                next = candidates.find((e) => !e.used && e.dir === wantDir);
                if (next) break;
            }
            cur = next;
        }
        if (raw.length < 4) continue;

        // Simplify collinear consecutive vertices
        const simplified: Pt[] = [];
        const n = raw.length;
        for (let i = 0; i < n; i++) {
            const prev = raw[(i - 1 + n) % n];
            const curr = raw[i];
            const next = raw[(i + 1) % n];
            const dx1 = curr.x - prev.x;
            const dy1 = curr.y - prev.y;
            const dx2 = next.x - curr.x;
            const dy2 = next.y - curr.y;
            if (dx1 * dy2 - dy1 * dx2 !== 0) {
                simplified.push({
                    x: curr.x * cellSize - halfW,
                    y: curr.y * cellSize - halfH,
                });
            }
        }
        if (simplified.length >= 3) loops.push(simplified);
    }

    // Build one Path2D with smooth arcTo corners on every interior corner (flush at outer arena rim)
    const path = new Path2D();
    const eps = 1;
    const onArenaEdge = (p: Pt) =>
        Math.abs(p.x + halfW) < eps ||
        Math.abs(p.x - halfW) < eps ||
        Math.abs(p.y + halfH) < eps ||
        Math.abs(p.y - halfH) < eps;

    for (const poly of loops) {
        const len = poly.length;
        // Start halfway along the closing segment (poly[len - 1] -> poly[0]) so poly[0] rounds cleanly too
        const last = poly[len - 1];
        const first = poly[0];
        path.moveTo((last.x + first.x) * 0.5, (last.y + first.y) * 0.5);
        for (let i = 0; i < len; i++) {
            const prev = poly[(i - 1 + len) % len];
            const curr = poly[i];
            const next = poly[(i + 1) % len];
            if (onArenaEdge(curr)) {
                path.lineTo(curr.x, curr.y);
            } else {
                const seg1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
                const seg2 = Math.hypot(next.x - curr.x, next.y - curr.y);
                const r = Math.min(WALL_CORNER_RADIUS, seg1 * 0.45, seg2 * 0.45);
                path.arcTo(curr.x, curr.y, next.x, next.y, r);
            }
        }
        path.closePath();
    }

    // Keep reference to DX/DY for typecheck hygiene
    void DX;
    void DY;

    wallPathCache.set(zoneId, path);
    return path;
}

const minimapAtlasCache = new Map<string, HTMLCanvasElement>();

/**
 * Cached static zone minimap background (biome ground, seamless dark walls, Boss hall shading).
 * Reused by both the in-game Expedition minimap and the Zone Picker card thumbnails.
 */
export function getZoneMapCanvas(
    zoneId: ZoneId,
    widthPx: number,
    heightPx: number,
    options?: { showCheckpoints?: boolean; activeCheckpoint?: number; showGrid?: boolean }
): HTMLCanvasElement {
    const showCp = options?.showCheckpoints ?? false;
    const activeCp = options?.activeCheckpoint ?? -1;
    const showGrid = options?.showGrid ?? false;
    const key = `${zoneId}:${widthPx}x${heightPx}:${showCp ? activeCp : "n"}:${showGrid ? 1 : 0}`;
    const cached = minimapAtlasCache.get(key);
    if (cached) return cached;

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, widthPx);
    canvas.height = Math.max(1, heightPx);
    const ctx = canvas.getContext("2d")!;

    const theme = ZONE_THEMES[zoneId];
    const map = zoneMap(zoneId);
    const sx = canvas.width / map.width;
    const sy = canvas.height / map.height;

    // 1. Biome ground
    ctx.fillStyle = theme.mapGround;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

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

    // 2. Boss hall floor tint + crimson outline
    const hx = (map.hall.x - map.hall.w + map.width / 2) * sx;
    const hy = (map.hall.y - map.hall.h + map.height / 2) * sy;
    const hw = map.hall.w * 2 * sx;
    const hh = map.hall.h * 2 * sy;
    ctx.fillStyle = "rgba(241, 78, 84, 0.34)";
    ctx.fillRect(hx, hy, hw, hh);
    ctx.strokeStyle = "rgba(241, 78, 84, 0.85)";
    ctx.lineWidth = Math.max(1.5, Math.min(widthPx, heightPx) * 0.018);
    ctx.strokeRect(hx, hy, hw, hh);

    // 3. Seamless connected wall shapes in zone's dark wall tone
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

    // 4. Optional checkpoint markers (for zone picker thumbnails)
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

/**
 * Draw a mob on a flat cell in its rarity colour, like florr's gallery; undiscovered mobs are a black shape on a grey cell.
 */
export function drawMobPortrait(
    canvas: HTMLCanvasElement,
    kind: Species,
    rarity: number,
    silhouette: boolean,
    palette?: ColorPalette
): void {
    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, w, h);

    const spec = EXPEDITION.species[kind];
    if (!spec) return;
    const { sides } = spec;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const baseR = Math.min(w, h) * 0.31;

    const resolveFill = (): string => {
        if (silhouette) return "#1b2028";
        if (kind === "frostCrystal") return "#4cc9f0";
        if (kind === "venomStar" || kind === "venomShot") return "#5ce06b";
        if (kind === "mirror") return "#d6dee8";
        if (kind === "wraith") return "#a398c4";
        if (kind === "fallenTank" || kind === "fallenOverlord" || kind === "fallenBooster" ||
            kind === "sentry" || kind === "rogueTank" || kind === "rocketNest" || kind === "carrier") {
            return "#b8b8c0";
        }
        if (kind === "defender" || kind === "triangle" || kind === "charger") return "#fc7677";
        if (kind === "crasher" || kind === "crasherPack" || kind === "guardian") return "#f177dd";
        if (kind === "pentagon" || kind === "alphaPentagon" || kind === "shieldBearer" || kind === "sandWyrm") {
            return "#768dfc";
        }
        if (kind === "square" || kind === "hive" || kind === "summoner" || kind === "cube" || kind === "ward") {
            return "#ffe869";
        }
        return palette ? palette.get(14).fill : "#999999";
    };

    // Flat florr gallery cell: rarity face, even darker border
    const face = silhouette ? "#59616b" : (RARITIES[rarity]?.color ?? RARITIES[0].color);
    const border = w * 0.075;
    ctx.beginPath();
    ctx.roundRect(border * 0.5, border * 0.5, w - border, h - border, w * 0.095);
    ctx.fillStyle = face;
    ctx.fill();
    ctx.strokeStyle = shade(face);
    ctx.lineWidth = border;
    ctx.stroke();

    const fill = resolveFill();
    const stroke = silhouette ? "#0c0f14" : "#3a4048";

    ctx.save();
    ctx.translate(cx, cy);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Turret / boss barrels underneath body
    const hasBarrels =
        kind === "sentry" ||
        kind === "rogueTank" ||
        kind === "defender" ||
        kind === "guardian" ||
        kind === "summoner" ||
        kind === "fallenTank" ||
        kind === "fallenOverlord" ||
        kind === "fallenBooster" ||
        kind === "rocketNest" ||
        kind === "carrier";

    if (hasBarrels) {
        const count =
            kind === "defender"
                ? 3
                : kind === "fallenBooster"
                  ? 5
                  : kind === "summoner" || kind === "fallenOverlord" || kind === "carrier"
                    ? 4
                    : kind === "rocketNest"
                      ? 3
                      : 1;
        ctx.save();
        ctx.rotate(-Math.PI / 6);
        ctx.fillStyle = silhouette ? "#1b2028" : "#999999";
        ctx.strokeStyle = stroke;
        ctx.lineWidth = Math.max(2.2, w * 0.035);
        const bw = baseR * (kind === "fallenBooster" ? 0.34 : 0.48);
        const bl = baseR * 1.15;
        for (let i = 0; i < count; i++) {
            ctx.beginPath();
            ctx.rect(baseR * 0.35, -bw * 0.5, bl * 0.82, bw);
            ctx.fill();
            ctx.stroke();
            ctx.rotate((Math.PI * 2) / count);
        }
        ctx.restore();
    }

    // Segmented tail hint for Sand Wyrm, with the whole chain centred
    if (kind === "sandWyrm") {
        ctx.translate(baseR * 0.38, -baseR * 0.2);
        ctx.fillStyle = silhouette ? "#1b2028" : "#5e74e0";
        ctx.strokeStyle = stroke;
        ctx.lineWidth = Math.max(2, w * 0.032);
        for (const offset of [2, 1]) {
            const tx = -offset * baseR * 0.55;
            const ty = offset * baseR * 0.25;
            const tr = baseR * (0.72 - offset * 0.1);
            ctx.beginPath();
            for (let i = 0; i < 5; i++) {
                const a = ((2 * i + 1) * Math.PI) / 5;
                if (i === 0) ctx.moveTo(tx + tr * Math.cos(a), ty + tr * Math.sin(a));
                else ctx.lineTo(tx + tr * Math.cos(a), ty + tr * Math.sin(a));
            }
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        }
    }

    // Main body polygon or circle
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(2.6, w * 0.042);
    ctx.beginPath();
    if (sides === 1) {
        ctx.arc(0, 0, baseR, 0, Math.PI * 2);
    } else {
        const polyR = baseR * 1.12;
        const offset = sides === 4 ? Math.PI / 4 : -Math.PI / 2;
        for (let i = 0; i < sides; i++) {
            const a = offset + (i * Math.PI * 2) / sides;
            const px = polyR * Math.cos(a);
            const py = polyR * Math.sin(a);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();

    // Directional shield or reflective mirror arc
    if (kind === "mirror" || kind === "shieldBearer") {
        const halfArc = kind === "mirror" ? Math.PI / 2.2 : Math.PI / 3;
        ctx.beginPath();
        ctx.arc(0, 0, baseR * 1.24, -halfArc, halfArc);
        ctx.strokeStyle = silhouette ? "#0c0f14" : "#61dfff";
        ctx.lineWidth = Math.max(3, w * 0.055);
        ctx.stroke();
    }

    // Cloaked subtle dashed outline for Wraith
    if (kind === "wraith" && !silhouette) {
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, baseR * 1.18, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(210, 185, 255, 0.78)";
        ctx.lineWidth = Math.max(1.8, w * 0.025);
        ctx.stroke();
        ctx.setLineDash([]);
    }

    // Question mark overlay for undiscovered silhouette
    if (silhouette) {
        ctx.font = `700 ${Math.round(w * 0.34)}px Ubuntu, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "rgba(255, 255, 255, 0.42)";
        ctx.fillText("?", 0, 2);
    }

    ctx.restore();
}
