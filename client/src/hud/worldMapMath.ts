import { EXPEDITION, parentZone } from "../../../shared/src/catalog/expedition";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { originOf } from "../../../shared/src/world";
import { checkpointsOf } from "../../../shared/src/zoneMap";
import { isSoloZone } from "./colosseum";

export const WORLD_CELL = 500;
/** Existing surface regions only; inside-only dungeons and future regions are never shown in the world mosaic. */
export const WORLD_ZONES: readonly ZoneId[] = EXPEDITION.enabled.filter((z) => !parentZone(z));
export const WORLD_COOP_ZONES: readonly ZoneId[] = WORLD_ZONES.filter((z) => !isSoloZone(z));

export interface WorldRect {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly width: number;
    readonly height: number;
    readonly cx: number;
    readonly cy: number;
}

export interface WorldCamera {
    /** World-plane coordinate at the centre of the viewport. */
    readonly x: number;
    readonly y: number;
    /** CSS pixels per world unit. */
    readonly scale: number;
}

const rectCache = new Map<ZoneId, WorldRect>();

/** Bounding rectangle of `zoneId` in shared world-plane units (x right, y down). Does not work out the map itself. */
export function zoneWorldRect(zoneId: ZoneId): WorldRect {
    let rect = rectCache.get(zoneId);
    if (rect) return rect;
    const origin = originOf(zoneId);
    if (!origin) {
        const parent = parentZone(zoneId);
        if (parent) return zoneWorldRect(parent);
        throw new Error(`Zone ${zoneId} has no world origin`);
    }
    const [col, row] = origin;
    const size = EXPEDITION.zones.find((zone) => zone.id === zoneId)!.map.size * WORLD_CELL;
    const left = col * WORLD_CELL;
    const top = row * WORLD_CELL;
    rect = {
        left,
        top,
        right: left + size,
        bottom: top + size,
        width: size,
        height: size,
        cx: left + size * 0.5,
        cy: top + size * 0.5,
    };
    rectCache.set(zoneId, rect);
    return rect;
}

/** Converts map-local coordinates (centered at [0, 0]) to shared world-plane coordinates. */
export function localToWorld(zoneId: ZoneId, x: number, y: number): { wx: number; wy: number } {
    const r = zoneWorldRect(zoneId);
    return { wx: r.cx + x, wy: r.cy + y };
}

/** Converts shared world-plane coordinates to map-local coordinates of `zoneId`. */
export function worldToLocal(zoneId: ZoneId, wx: number, wy: number): { x: number; y: number } {
    const r = zoneWorldRect(zoneId);
    return { x: wx - r.cx, y: wy - r.cy };
}

let boundsCache: WorldRect | null = null;

/** Overall bounding box of all existing regions plus generous sea padding (world units). */
export function worldBounds(seaMarginCells = 18): WorldRect {
    if (seaMarginCells === 18 && boundsCache) return boundsCache;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const id of WORLD_ZONES) {
        const r = zoneWorldRect(id);
        if (r.left < left) left = r.left;
        if (r.top < top) top = r.top;
        if (r.right > right) right = r.right;
        if (r.bottom > bottom) bottom = r.bottom;
    }
    const pad = seaMarginCells * WORLD_CELL;
    left -= pad;
    top -= pad;
    right += pad;
    bottom += pad;
    const rect: WorldRect = {
        left,
        top,
        right,
        bottom,
        width: right - left,
        height: bottom - top,
        cx: (left + right) * 0.5,
        cy: (top + bottom) * 0.5,
    };
    if (seaMarginCells === 18) boundsCache = rect;
    return rect;
}

export function minWorldScale(viewW: number, viewH: number): number {
    const b = worldBounds();
    return Math.min(viewW / b.width, viewH / b.height);
}

export function maxWorldScale(viewW: number, viewH: number): number {
    return Math.max(minWorldScale(viewW, viewH) * 5.2, Math.min(viewW, viewH) / 22000);
}

/** Camera fitting the whole world cleanly in the viewport. */
export function fitWorldCamera(viewW: number, viewH: number): WorldCamera {
    const b = worldBounds();
    const scale = Math.min(viewW / b.width, viewH / b.height) * 0.98;
    return { x: b.cx, y: b.cy, scale };
}

/**
 * Camera focused on a single region, large enough to use comfortably while letting neighboring regions peek
 * in at the edges. Optional `localPoint` centres on the player tank or chosen checkpoint.
 */
export function focusZoneCamera(
    zoneId: ZoneId,
    viewW: number,
    viewH: number,
    localPoint?: { readonly x: number; readonly y: number }
): WorldCamera {
    const parent = parentZone(zoneId);
    const targetZone = parent ?? zoneId;
    const targetPoint = parent ? undefined : localPoint;
    const r = zoneWorldRect(targetZone);
    // Show ~1.32x the region span so neighbours visibly frame the edges (for smaller Colosseum keep at least 62k).
    const span = Math.max(r.width, r.height, 44000) * 1.32;
    const scale = Math.min(viewW, viewH) / span;
    const cx = targetPoint ? r.cx + targetPoint.x * 0.35 : r.cx;
    const cy = targetPoint ? r.cy + targetPoint.y * 0.35 : r.cy;
    return clampWorldCamera({ x: cx, y: cy, scale }, viewW, viewH);
}

/** Clamps zoom and keeps the world inside reach so dragging never loses the continent. */
export function clampWorldCamera(cam: WorldCamera, viewW: number, viewH: number): WorldCamera {
    const minS = minWorldScale(viewW, viewH) * 0.94;
    const maxS = maxWorldScale(viewW, viewH);
    const scale = Math.max(minS, Math.min(maxS, cam.scale));
    const b = worldBounds(12);
    const halfW = viewW * 0.5 / scale;
    const halfH = viewH * 0.5 / scale;
    const padX = Math.min(halfW * 0.3, b.width * 0.28);
    const padY = Math.min(halfH * 0.3, b.height * 0.28);
    const x = halfW * 1.95 >= b.width && halfH * 1.95 >= b.height
        ? b.cx
        : Math.max(b.left + padX, Math.min(b.right - padX, cam.x));
    const y = halfW * 1.95 >= b.width && halfH * 1.95 >= b.height
        ? b.cy
        : Math.max(b.top + padY, Math.min(b.bottom - padY, cam.y));
    return { x, y, scale };
}

/** Zooms `cam` by `factor` while keeping the world point under `(sx, sy)` stationary on screen. */
export function zoomCameraAt(
    cam: WorldCamera,
    viewW: number,
    viewH: number,
    sx: number,
    sy: number,
    factor: number
): WorldCamera {
    const worldX = cam.x + (sx - viewW * 0.5) / cam.scale;
    const worldY = cam.y + (sy - viewH * 0.5) / cam.scale;
    const minS = minWorldScale(viewW, viewH) * 0.94;
    const maxS = maxWorldScale(viewW, viewH);
    const nextScale = Math.max(minS, Math.min(maxS, cam.scale * factor));
    const nextX = worldX - (sx - viewW * 0.5) / nextScale;
    const nextY = worldY - (sy - viewH * 0.5) / nextScale;
    return clampWorldCamera({ x: nextX, y: nextY, scale: nextScale }, viewW, viewH);
}

export function worldToScreen(cam: WorldCamera, viewW: number, viewH: number, wx: number, wy: number): { sx: number; sy: number } {
    return {
        sx: viewW * 0.5 + (wx - cam.x) * cam.scale,
        sy: viewH * 0.5 + (wy - cam.y) * cam.scale,
    };
}

export function screenToWorld(cam: WorldCamera, viewW: number, viewH: number, sx: number, sy: number): { wx: number; wy: number } {
    return {
        wx: cam.x + (sx - viewW * 0.5) / cam.scale,
        wy: cam.y + (sy - viewH * 0.5) / cam.scale,
    };
}

/** True when zoomed out wide enough to show region names instead of dense place names. */
export function isWideWorldView(cam: WorldCamera, viewW: number, viewH: number): boolean {
    const minSpan = Math.min(viewW, viewH) / cam.scale;
    return minSpan > 140000;
}

/** Nearest region to world coordinate `(wx, wy)` (used for focused legend biomes when zoomed near). */
export function nearestZoneTo(wx: number, wy: number): ZoneId {
    let best: ZoneId = WORLD_ZONES[0];
    let bestDist = Infinity;
    for (const id of WORLD_ZONES) {
        const r = zoneWorldRect(id);
        const dx = wx < r.left ? r.left - wx : wx > r.right ? wx - r.right : 0;
        const dy = wy < r.top ? r.top - wy : wy > r.bottom ? wy - r.bottom : 0;
        const d = Math.hypot(dx, dy);
        if (d < bestDist || (d === bestDist && Math.hypot(wx - r.cx, wy - r.cy) < Math.hypot(wx - zoneWorldRect(best).cx, wy - zoneWorldRect(best).cy))) {
            best = id;
            bestDist = d;
        }
    }
    return best;
}

/**
 * Minimum core unit level required to start from checkpoint `index` of `zoneId` on the home page.
 * Mirrors `server/src/expedition/Fields.ts` `firstCheckpoint`: Rare asks for level 10, each rarity after for +10.
 */
export function requiredCheckpointLevel(zoneId: ZoneId, index: number): number {
    if (index <= 0) return 1;
    const diff = checkpointsOf(zoneId)[index]?.area.difficulty;
    if (diff === undefined || diff <= 1) return 1;
    return Math.ceil(10 * (diff - 1));
}

/**
 * Effective starting checkpoint for a core unit of `unitLevel` given saved `last` and activated `open` list.
 * Falls back to entrance (0) whenever the saved checkpoint asks for a higher level than the unit has.
 */
export function effectiveStartCheckpoint(
    zoneId: ZoneId,
    open: readonly number[] | undefined,
    savedLast: number | undefined,
    unitLevel: number
): number {
    const idx = savedLast ?? 0;
    if (idx <= 0) return 0;
    if (open && !open.includes(idx)) return 0;
    return unitLevel >= requiredCheckpointLevel(zoneId, idx) ? idx : 0;
}
