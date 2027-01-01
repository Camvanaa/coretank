import { FIELDS_MAP } from "../../../shared/src/catalog/fieldsMap";
import { CHAPTERS } from "../../../shared/src/catalog/story";
import type { StorySteps } from "../../../shared/src/story";
import { originOf } from "../../../shared/src/world";

const WORLD_CELL = 500;
const FIELDS_SIZE_CELLS = FIELDS_MAP.size;
const [FIELDS_OX, FIELDS_OY] = originOf("fields")!;

/** Number of Chapter 1 (Fields) steps required to unlock Deep Spiral. */
export const SPIRAL_REQUIRED_STEPS = CHAPTERS.fields?.steps.length ?? 5;

export function spiralChapterProgress(steps?: StorySteps): number {
    return Math.max(0, Math.min(SPIRAL_REQUIRED_STEPS, steps?.fields ?? 0));
}

export function isSpiralUnlocked(steps?: StorySteps): boolean {
    return spiralChapterProgress(steps) >= SPIRAL_REQUIRED_STEPS;
}

export interface SpiralMapPoint {
    /** Cell column inside Fields (0..FIELDS_SIZE_CELLS). */
    readonly col: number;
    /** Cell row inside Fields (0..FIELDS_SIZE_CELLS). */
    readonly row: number;
    /** Shared world-plane X coordinate (units). */
    readonly wx: number;
    /** Shared world-plane Y coordinate (units). */
    readonly wy: number;
}

function fieldsCell(col: number, row: number): SpiralMapPoint {
    return {
        col,
        row,
        wx: (FIELDS_OX + col) * WORLD_CELL,
        wy: (FIELDS_OY + row) * WORLD_CELL,
    };
}

/**
 * Single source of truth for the Fields southeastern pier, curved sea route, and offshore Spiral Island.
 * Positioned in the open southeast sea corner of Fields so it fits cleanly inside both the Fields minimap
 * and the unified world map with zero collision against Fields land, checkpoints, or Wastes.
 */
export const SPIRAL_MAP = {
    dockRoot: fieldsCell(FIELDS_SIZE_CELLS - 28.5, FIELDS_SIZE_CELLS - 10.2),
    dockHead: fieldsCell(FIELDS_SIZE_CELLS - 23.0, FIELDS_SIZE_CELLS - 5.2),
    routeControl: fieldsCell(FIELDS_SIZE_CELLS - 18.0, FIELDS_SIZE_CELLS - 2.6),
    islandJetty: fieldsCell(FIELDS_SIZE_CELLS - 13.7, FIELDS_SIZE_CELLS - 5.4),
    islandCenter: fieldsCell(FIELDS_SIZE_CELLS - 7.0, FIELDS_SIZE_CELLS - 7.0),
    /** Island landmass radius in cells (~2900 world units, true to the 6000x6000 Spiral battleground). */
    islandRadiusCells: 5.8,
    islandRadiusUnits: 5.8 * WORLD_CELL,
} as const;

const SEA_MID = "#375978";
const SEA_SHALLOW = "#466e91";
const COAST_STROKE = "#1b242c";
const PIER_DECK = "#b98a50";
const PIER_EDGE = "#593b1d";
const ROUTE_LINE = "#dceeff";
const ROUTE_CASING = "#1b242c";
const ISLAND_BASE_BIOME = "#8ea0b2";
const ISLAND_TERRACE_BIOME = "#b4c3d1";
const ISLAND_BASE_DIFF = "#58687a";
const ISLAND_TERRACE_DIFF = "#75879b";
const SPIRAL_ACCENT = "#3ea8db";
const SPIRAL_CORE = "#1e5678";

/** Organic faceted island contour around `(cx, cy)` with gentle rocky variation (deterministic, flat). */
function islandContourPath(cx: number, cy: number, radius: number, points = 24): Path2D {
    const path = new Path2D();
    for (let i = 0; i < points; i++) {
        const a = (i / points) * Math.PI * 2;
        const wobble = 1 + Math.sin(a * 3 + 0.5) * 0.055 + Math.cos(a * 5 - 0.8) * 0.032;
        const r = radius * wobble;
        const px = cx + Math.cos(a) * r;
        const py = cy + Math.sin(a) * r;
        if (i === 0) path.moveTo(px, py);
        else path.lineTo(px, py);
    }
    path.closePath();
    return path;
}

/** Draws a crisp flat Archimedean spiral mark centered at `(cx, cy)`. */
function strokeSpiralGlyph(ctx: CanvasRenderingContext2D, cx: number, cy: number, maxR: number, lineWidth: number, color: string): void {
    ctx.beginPath();
    const turns = 1.75;
    const steps = 42;
    for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const a = f * turns * Math.PI * 2 - Math.PI * 0.65;
        const r = maxR * (0.14 + 0.86 * f);
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
}

/** Draws a flat wooden pier segment between `(x0, y0)` and `(x1, y1)` with planks and crisp border. */
function drawPier(
    ctx: CanvasRenderingContext2D,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    halfWidth: number,
    strokeW: number,
    planks = 5
): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x0 + nx * halfWidth, y0 + ny * halfWidth);
    ctx.lineTo(x1 + nx * halfWidth, y1 + ny * halfWidth);
    ctx.lineTo(x1 - nx * halfWidth, y1 - ny * halfWidth);
    ctx.lineTo(x0 - nx * halfWidth, y0 - ny * halfWidth);
    ctx.closePath();
    ctx.fillStyle = PIER_DECK;
    ctx.fill();

    // Subtle timber cross-planks (no dark heavy stroke so it stays clean)
    ctx.beginPath();
    for (let i = 1; i < planks; i++) {
        const f = i / planks;
        const px = x0 + dx * f;
        const py = y0 + dy * f;
        ctx.moveTo(px + nx * (halfWidth * 0.85), py + ny * (halfWidth * 0.85));
        ctx.lineTo(px - nx * (halfWidth * 0.85), py - ny * (halfWidth * 0.85));
    }
    ctx.strokeStyle = "#916738";
    ctx.lineWidth = strokeW * 0.55;
    ctx.stroke();

    // Outer pier border & bollard end-cap
    ctx.beginPath();
    ctx.moveTo(x0 + nx * halfWidth, y0 + ny * halfWidth);
    ctx.lineTo(x1 + nx * halfWidth, y1 + ny * halfWidth);
    ctx.lineTo(x1 - nx * halfWidth, y1 - ny * halfWidth);
    ctx.lineTo(x0 - nx * halfWidth, y0 - ny * halfWidth);
    ctx.closePath();
    ctx.strokeStyle = PIER_EDGE;
    ctx.lineWidth = strokeW;
    ctx.lineJoin = "round";
    ctx.stroke();

    // Pier head cross-deck (T-dock silhouette)
    const headLen = halfWidth * 1.65;
    const headBack = halfWidth * 0.8;
    const hx = x1 - ux * headBack * 0.5;
    const hy = y1 - uy * headBack * 0.5;
    ctx.beginPath();
    ctx.moveTo(hx - ux * headBack + nx * headLen, hy - uy * headBack + ny * headLen);
    ctx.lineTo(hx + ux * headBack + nx * headLen, hy + uy * headBack + ny * headLen);
    ctx.lineTo(hx + ux * headBack - nx * headLen, hy + uy * headBack - ny * headLen);
    ctx.lineTo(hx - ux * headBack - nx * headLen, hy - uy * headBack - ny * headLen);
    ctx.closePath();
    ctx.fillStyle = PIER_DECK;
    ctx.fill();
    ctx.strokeStyle = PIER_EDGE;
    ctx.lineWidth = strokeW;
    ctx.stroke();
    ctx.restore();
}

/**
 * Draws the Deep Spiral offshore island, its coastal shelves, the Fields eastern dock pier,
 * and the curved nautical sea route in world-plane coordinates (called from `drawWorldLandmass`).
 */
export function drawSpiralWorldFeature(
    ctx: CanvasRenderingContext2D,
    view: "biome" | "difficulty",
    dpr: number,
    devScale: number
): void {
    const { dockRoot, dockHead, routeControl, islandJetty, islandCenter, islandRadiusUnits } = SPIRAL_MAP;
    const inv = dpr / Math.max(1e-6, devScale);

    ctx.save();

    // 1. Coastal sea shelves around the offshore island (matches world.png ocean bands)
    ctx.fillStyle = SEA_MID;
    ctx.fill(islandContourPath(islandCenter.wx, islandCenter.wy, islandRadiusUnits * 1.52, 28));
    ctx.fillStyle = SEA_SHALLOW;
    ctx.fill(islandContourPath(islandCenter.wx, islandCenter.wy, islandRadiusUnits * 1.28, 28));

    // 2. Curved dashed sea route between Fields Dock and Spiral Island jetty
    ctx.save();
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(dockHead.wx, dockHead.wy);
    ctx.quadraticCurveTo(routeControl.wx, routeControl.wy, islandJetty.wx, islandJetty.wy);
    ctx.strokeStyle = ROUTE_CASING;
    ctx.lineWidth = 4.6 * inv;
    ctx.setLineDash([7 * inv, 7 * inv]);
    ctx.stroke();

    ctx.strokeStyle = ROUTE_LINE;
    ctx.lineWidth = 2.4 * inv;
    ctx.stroke();
    ctx.setLineDash([]);

    // Mid-route nautical chevron pointing toward the island
    const t = 0.52;
    const mt = 1 - t;
    const mx = mt * mt * dockHead.wx + 2 * mt * t * routeControl.wx + t * t * islandJetty.wx;
    const my = mt * mt * dockHead.wy + 2 * mt * t * routeControl.wy + t * t * islandJetty.wy;
    const tx = 2 * mt * (routeControl.wx - dockHead.wx) + 2 * t * (islandJetty.wx - routeControl.wx);
    const ty = 2 * mt * (routeControl.wy - dockHead.wy) + 2 * t * (islandJetty.wy - routeControl.wy);
    const ang = Math.atan2(ty, tx);
    const arrow = Math.max(4.5 * inv, 420);
    ctx.translate(mx, my);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(arrow, 0);
    ctx.lineTo(-arrow * 0.65, arrow * 0.68);
    ctx.lineTo(-arrow * 0.3, 0);
    ctx.lineTo(-arrow * 0.65, -arrow * 0.68);
    ctx.closePath();
    ctx.fillStyle = ROUTE_LINE;
    ctx.strokeStyle = ROUTE_CASING;
    ctx.lineWidth = 1.6 * inv;
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.fill();
    ctx.restore();

    // 3. Fields eastern dock pier & island landing jetty
    drawPier(ctx, dockRoot.wx, dockRoot.wy, dockHead.wx, dockHead.wy, 560, 1.8 * inv, 5);
    const jettyEndX = islandCenter.wx + (islandJetty.wx - islandCenter.wx) * 0.72;
    const jettyEndY = islandCenter.wy + (islandJetty.wy - islandCenter.wy) * 0.72;
    drawPier(ctx, jettyEndX, jettyEndY, islandJetty.wx, islandJetty.wy, 380, 1.5 * inv, 3);

    // 4. Offshore Spiral Island landmass & terraced spiral arena motif
    const landPath = islandContourPath(islandCenter.wx, islandCenter.wy, islandRadiusUnits, 24);
    ctx.fillStyle = view === "difficulty" ? ISLAND_BASE_DIFF : ISLAND_BASE_BIOME;
    ctx.fill(landPath);

    // Inner circular stone court (represents the 6000x6000 open battleground)
    ctx.beginPath();
    ctx.arc(islandCenter.wx, islandCenter.wy, islandRadiusUnits * 0.74, 0, Math.PI * 2);
    ctx.fillStyle = view === "difficulty" ? ISLAND_TERRACE_DIFF : ISLAND_TERRACE_BIOME;
    ctx.fill();

    // Inner stone ring (no heavy stroke, flat concentric cue)
    ctx.beginPath();
    ctx.arc(islandCenter.wx, islandCenter.wy, islandRadiusUnits * 0.48, 0, Math.PI * 2);
    ctx.fillStyle = view === "difficulty" ? "#637487" : "#9fb1c2";
    ctx.fill();

    // Crisp spiral emblem in the center of the island
    strokeSpiralGlyph(ctx, islandCenter.wx, islandCenter.wy, islandRadiusUnits * 0.44, Math.max(2.2 * inv, 280), SPIRAL_CORE);
    strokeSpiralGlyph(ctx, islandCenter.wx, islandCenter.wy, islandRadiusUnits * 0.44, Math.max(1.2 * inv, 145), SPIRAL_ACCENT);

    // Coastline outline matching the continent's crisp flat border
    ctx.strokeStyle = COAST_STROKE;
    ctx.lineWidth = 2.4 * inv;
    ctx.lineJoin = "round";
    ctx.stroke(landPath);

    ctx.restore();
}

/**
 * Draws the Fields SE coastal sea corner, dock pier, dashed sea route, and offshore Spiral Island
 * on the Fields minimap (strictly within the unused SE wall margin, leaving all playable areas untouched).
 */
export function drawSpiralMinimapFeature(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    unlocked: boolean
): void {
    const S = FIELDS_SIZE_CELLS;
    const sx = (col: number) => (col / S) * width;
    const sy = (row: number) => (row / S) * height;
    const { dockRoot, dockHead, routeControl, islandJetty, islandCenter, islandRadiusCells } = SPIRAL_MAP;

    ctx.save();

    // 1. SE coastal sea cove strictly outside Fields' walkable landmass
    ctx.beginPath();
    ctx.moveTo(sx(S), sy(S - 28));
    ctx.quadraticCurveTo(sx(S - 8.5), sy(S - 20.5), sx(S - 13.5), sy(S - 14.5));
    ctx.quadraticCurveTo(sx(S - 18.5), sy(S - 9.5), sx(S - 26.5), sy(S - 8));
    ctx.quadraticCurveTo(sx(S - 35), sy(S - 6.5), sx(S - 44), sy(S));
    ctx.lineTo(sx(S), sy(S));
    ctx.closePath();
    ctx.fillStyle = SEA_SHALLOW;
    ctx.fill();

    // Outer deeper sea band in the far SE corner
    ctx.beginPath();
    ctx.moveTo(sx(S), sy(S - 20));
    ctx.quadraticCurveTo(sx(S - 9), sy(S - 14.5), sx(S - 14.5), sy(S - 9.5));
    ctx.quadraticCurveTo(sx(S - 20), sy(S - 4.5), sx(S - 30), sy(S));
    ctx.lineTo(sx(S), sy(S));
    ctx.closePath();
    ctx.fillStyle = SEA_MID;
    ctx.fill();

    // Crisp coastline separating Fields land from the SE sea cove
    ctx.beginPath();
    ctx.moveTo(sx(S), sy(S - 28));
    ctx.quadraticCurveTo(sx(S - 8.5), sy(S - 20.5), sx(S - 13.5), sy(S - 14.5));
    ctx.quadraticCurveTo(sx(S - 18.5), sy(S - 9.5), sx(S - 26.5), sy(S - 8));
    ctx.quadraticCurveTo(sx(S - 35), sy(S - 6.5), sx(S - 44), sy(S));
    ctx.strokeStyle = COAST_STROKE;
    ctx.lineWidth = Math.max(1.4, width * 0.011);
    ctx.stroke();

    // 2. Sea route dashed line
    ctx.beginPath();
    ctx.moveTo(sx(dockHead.col), sy(dockHead.row));
    ctx.quadraticCurveTo(sx(routeControl.col), sy(routeControl.row), sx(islandJetty.col), sy(islandJetty.row));
    ctx.strokeStyle = ROUTE_LINE;
    ctx.lineWidth = Math.max(1.3, width * 0.01);
    ctx.setLineDash([Math.max(2.2, width * 0.018), Math.max(2, width * 0.015)]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 3. Fields dock pier + bright dock node
    ctx.beginPath();
    ctx.moveTo(sx(dockRoot.col), sy(dockRoot.row));
    ctx.lineTo(sx(dockHead.col), sy(dockHead.row));
    ctx.strokeStyle = PIER_EDGE;
    ctx.lineWidth = Math.max(3.6, width * 0.028);
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.strokeStyle = PIER_DECK;
    ctx.lineWidth = Math.max(2, width * 0.016);
    ctx.stroke();

    const dockR = Math.max(2.4, width * 0.022);
    ctx.beginPath();
    ctx.arc(sx(dockHead.col), sy(dockHead.row), dockR + 1.1, 0, Math.PI * 2);
    ctx.fillStyle = COAST_STROKE;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(sx(dockHead.col), sy(dockHead.row), dockR, 0, Math.PI * 2);
    ctx.fillStyle = unlocked ? SPIRAL_ACCENT : "#8b929c";
    ctx.fill();

    // 4. Miniature offshore Spiral Island
    const ir = (islandRadiusCells / FIELDS_SIZE_CELLS) * Math.min(width, height);
    const ix = sx(islandCenter.col);
    const iy = sy(islandCenter.row);
    ctx.beginPath();
    ctx.arc(ix, iy, ir, 0, Math.PI * 2);
    ctx.fillStyle = ISLAND_TERRACE_BIOME;
    ctx.fill();
    ctx.strokeStyle = COAST_STROKE;
    ctx.lineWidth = Math.max(1.3, width * 0.01);
    ctx.stroke();

    // Tiny spiral core accent
    ctx.beginPath();
    ctx.arc(ix, iy, Math.max(1.8, ir * 0.46), 0, Math.PI * 2);
    ctx.fillStyle = unlocked ? SPIRAL_ACCENT : "#6b7480";
    ctx.fill();

    ctx.restore();
}
