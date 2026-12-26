import type { ZoneId } from "../../../shared/src/layeredMap";
import { CROSSING, ORIGINS, seamsOf, type Seam, type SeamSide, type SeamWeather } from "../../../shared/src/world";
import { zoneMap } from "../../../shared/src/zoneMap";

const CELL = 500;
/**
 * Exact perpendicular repeat period of the world-plane weather lattice: leave (250) + arrive (400) = 650.
 * Crossing the line shifts the camera by exactly one period across the seam while keeping the coordinate
 * along the seam unchanged, so the frame at leave=250 and the frame at arrive=400 match identically.
 */
export const WEATHER_PERIOD = CROSSING.leave + CROSSING.arrive;
/** Distance at or below which the entire view is opaquely covered (whatever window size and zoom). */
export const WEATHER_FULL_COVER = CROSSING.arrive;
/** Distance at which the full-viewport veil starts ramping in behind the tank. */
const FULL_VEIL_START = 1550;
/** Distance from the seam line where weather starts appearing in the world ahead of the tank. */
export const WEATHER_REACH = 3650;
/** Solid opaque shield distance in front of the seam line so walls/emptiness beyond the line never show. */
const SEAM_OPAQUE_FRONT = 340;

export interface WeatherBandLayer {
    /** Flat fill color (hex). */
    readonly color: string;
    /** Subtle darker flat outline color, or "" for pure flat slab. */
    readonly outline: string;
    /** Repeat spacing along the seam line (world units). */
    readonly alongPeriod: number;
    /** Capsule length along the seam (world units). */
    readonly length: number;
    /** Capsule thickness across the seam (world units). */
    readonly thickness: number;
    /** Offset within [0, WEATHER_PERIOD) across the seam (world units). */
    readonly acrossPhase: number;
    /** Offset within [0, alongPeriod) along the seam (world units). */
    readonly alongPhase: number;
    /** Sideways drift velocity along the seam (world units per second). */
    readonly speed: number;
    /** Slight wind tilt in radians relative to the seam axis. */
    readonly tilt: number;
    /** Base opacity when fully inside the weather (0..1). */
    readonly alpha: number;
}

export interface WeatherStyle {
    /** Flat opaque base color covering the seam and full-view close zone. */
    readonly base: string;
    /** 3–4 flat band layers drawn in the plane of the world. */
    readonly bands: readonly WeatherBandLayer[];
}

/**
 * Pure flat florr-style palettes and band shapes for each border weather.
 * Adding a new weather (blizzard, sleet, thundercloud, ashfog) requires only one entry here.
 */
export const SEAM_WEATHER_STYLES: Readonly<Record<SeamWeather, WeatherStyle>> = {
    sandstorm: {
        base: "#d4ad63",
        bands: [
            { color: "#c29647", outline: "", alongPeriod: 4200, length: 3450, thickness: 360, acrossPhase: 65, alongPhase: 240, speed: 220, tilt: -0.075, alpha: 0.72 },
            { color: "#e3c382", outline: "", alongPeriod: 3650, length: 2950, thickness: 310, acrossPhase: 230, alongPhase: 1380, speed: 285, tilt: -0.09, alpha: 0.68 },
            { color: "#b98d3f", outline: "", alongPeriod: 4650, length: 3800, thickness: 335, acrossPhase: 400, alongPhase: 780, speed: 175, tilt: -0.065, alpha: 0.66 },
            { color: "#eed9a8", outline: "", alongPeriod: 3150, length: 2250, thickness: 195, acrossPhase: 555, alongPhase: 1960, speed: 340, tilt: -0.1, alpha: 0.58 },
        ],
    },
    dust: {
        base: "#9f96aa",
        bands: [
            { color: "#887f94", outline: "", alongPeriod: 4100, length: 3400, thickness: 390, acrossPhase: 55, alongPhase: 360, speed: 120, tilt: -0.04, alpha: 0.72 },
            { color: "#b9b1c4", outline: "", alongPeriod: 3600, length: 2900, thickness: 340, acrossPhase: 225, alongPhase: 1490, speed: 155, tilt: -0.05, alpha: 0.68 },
            { color: "#91879d", outline: "", alongPeriod: 4550, length: 3750, thickness: 365, acrossPhase: 395, alongPhase: 920, speed: 95, tilt: -0.035, alpha: 0.64 },
            { color: "#ccc5d6", outline: "", alongPeriod: 3100, length: 2350, thickness: 230, acrossPhase: 550, alongPhase: 2050, speed: 180, tilt: -0.055, alpha: 0.56 },
        ],
    },
    gloom: {
        base: "#63856c",
        bands: [
            { color: "#4e6e57", outline: "", alongPeriod: 4300, length: 3600, thickness: 385, acrossPhase: 75, alongPhase: 290, speed: 90, tilt: 0.045, alpha: 0.72 },
            { color: "#7ca185", outline: "", alongPeriod: 3700, length: 3050, thickness: 325, acrossPhase: 245, alongPhase: 1560, speed: 125, tilt: 0.055, alpha: 0.66 },
            { color: "#577860", outline: "", alongPeriod: 4750, length: 3900, thickness: 350, acrossPhase: 415, alongPhase: 840, speed: 75, tilt: 0.035, alpha: 0.64 },
            { color: "#93b79c", outline: "", alongPeriod: 3250, length: 2450, thickness: 215, acrossPhase: 570, alongPhase: 2140, speed: 145, tilt: 0.06, alpha: 0.54 },
        ],
    },
};

export interface NearestSeam {
    readonly side: SeamSide;
    /** Signed distance from the tank to the seam line (> 0 on own side; <= 0 past the line). */
    readonly distance: number;
    /** Euclidean distance from the tank to the seam opening segment. */
    readonly edgeDistance: number;
}

/** Converts a map-local point into the shared world plane (in world units, x right, y down). */
export function localToWorldPlane(zone: ZoneId, mapWidth: number, x: number, y: number): { wx: number; wy: number } {
    const [col, row] = ORIGINS[zone];
    return { wx: x + mapWidth * 0.5 + col * CELL, wy: y + mapWidth * 0.5 + row * CELL };
}

/** Smooth cubic step in [0, 1]. */
function smooth01(t: number): number {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return t * t * (3 - 2 * t);
}

/**
 * Full-viewport opaque veil share for a tank at `distance` from a border line.
 * 1.0 at <= 400 units (covers the entire view at any zoom/window size), ramping smoothly down to 0 by 1450 units.
 */
export function weatherFullVeilAlpha(distance: number): number {
    if (distance <= WEATHER_FULL_COVER) return 1;
    if (distance >= FULL_VEIL_START) return 0;
    return smooth01((FULL_VEIL_START - distance) / (FULL_VEIL_START - WEATHER_FULL_COVER));
}

/**
 * Local thickness factor (0..1) of a drifting weather band whose centre lies at `gap` units on our side of the seam line.
 * Negative `gap` is past the seam line (always 1.0).
 */
export function weatherBandStrength(gap: number): number {
    if (gap <= 900) return 1;
    if (gap >= WEATHER_REACH) return 0;
    const t = (WEATHER_REACH - gap) / (WEATHER_REACH - 900);
    // Noticeable outer drifts by ~3000, heavy layered curtain by ~1200
    return smooth01(t) * (0.24 + 0.76 * t);
}

const zoneSeamsCache = new Map<string, readonly SeamSide[]>();

export function cachedSeamsOf(zone: ZoneId, mapWidth: number): readonly SeamSide[] {
    const key = `${zone}:${mapWidth}`;
    let sides = zoneSeamsCache.get(key);
    if (!sides) zoneSeamsCache.set(key, sides = seamsOf(zone, mapWidth));
    return sides;
}

/**
 * Finds the nearest border opening of `zone` whose weather can be in view from `(x, y)` (in map-local units), `sight` being
 * half the longer side of the view. Returns null immediately otherwise, so normal gameplay pays zero weather cost.
 */
export function findNearestSeam(zone: ZoneId, mapWidth: number, x: number, y: number, sight = 0): NearestSeam | null {
    const sides = cachedSeamsOf(zone, mapWidth);
    let best: NearestSeam | null = null;
    for (let i = 0; i < sides.length; i++) {
        const side = sides[i];
        const horizontal = side.seam.axis === "h";
        const across = horizontal ? y : x;
        const along = horizontal ? x : y;
        const dist = (side.line - across) * side.beyond;
        const alongOff = along < side.from ? side.from - along : along > side.until ? along - side.until : 0;
        const edgeDist = Math.hypot(Math.max(0, dist), alongOff);
        if (edgeDist > WEATHER_REACH + sight) continue;
        if (!best || edgeDist < best.edgeDistance) {
            best = { side, distance: dist, edgeDistance: edgeDist };
        }
    }
    return best;
}

/** So many cells of the road to a border have its weather around the tank: as far as the weather can be in view. */
const ROAD_CELLS = 15;
const roads = new Map<SeamSide, ReadonlySet<number>>();

/** The cells from which a tank can drive to the border within `ROAD_CELLS`, and the walls right beside them. */
function roadTo(zone: ZoneId, side: SeamSide): ReadonlySet<number> {
    let road = roads.get(side);
    if (road) return road;
    const { tiles, width } = zoneMap(zone), n = tiles.length, horizontal = side.seam.axis === "h";
    const cell = (v: number) => Math.floor((v + width / 2) / CELL);
    const open = new Set<number>(), beside = new Set<number>();
    const across = cell(side.line - side.beyond * CELL / 2);
    let front: number[] = [];
    for (let along = cell(side.from + 1); along <= cell(side.until - 1); along++) front.push(horizontal ? across * n + along : along * n + across);
    for (const i of front) open.add(i);
    for (let step = 0; step < ROAD_CELLS && front.length; step++) {
        const next: number[] = [];
        for (const i of front) {
            const row = Math.floor(i / n), col = i % n;
            for (const [r, c] of [[row - 1, col], [row + 1, col], [row, col - 1], [row, col + 1]]) {
                const tile = tiles[r]?.[c], j = r * n + c;
                if (tile === undefined || open.has(j)) continue;
                if (tile === "#" || tile === "~") { beside.add(j); continue; }
                open.add(j);
                next.push(j);
            }
        }
        front = next;
    }
    for (const i of beside) open.add(i);
    roads.set(side, road = open);
    return road;
}

/** Whether a tank there is on the way to the border, and not in a room beside it. */
export function onSeamRoad(zone: ZoneId, side: SeamSide, x: number, y: number): boolean {
    const { tiles, width } = zoneMap(zone);
    return roadTo(zone, side).has(Math.floor((y + width / 2) / CELL) * tiles.length + Math.floor((x + width / 2) / CELL));
}

/** Positive modulo `((a % m) + m) % m`. */
function posMod(a: number, m: number): number {
    const r = a % m;
    return r < 0 ? r + m : r;
}

/** How far in front of the line, and beside the opening, the weather shows to a tank that is not on the road. */
const MOUTH_FRONT = 1100, MOUTH_SIDE = 150;

/**
 * The weather of a border. All of it surrounds a tank on the road there (`presence` 1). To one in a room beside the road
 * (`presence` 0) only a bank of it shows, in the mouth of the road itself.
 */
export function drawSeamWeather(ctx: CanvasRenderingContext2D, zone: ZoneId, mapWidth: number, side: SeamSide, tankDistance: number, camX: number, camY: number,
    scale: number, viewW: number, viewH: number, dpr: number, nowMs: number, reducedMotion: boolean, presence = 1): void {
    if (presence < 0.999) {
        const devScale = scale * dpr, near = side.line - side.beyond * MOUTH_FRONT, far = side.line + side.beyond * 6000;
        const start = Math.min(near, far), along = side.from - MOUTH_SIDE, length = side.until - side.from + 2 * MOUTH_SIDE;
        ctx.save();
        ctx.setTransform(devScale, 0, 0, devScale, viewW * dpr * 0.5 - camX * devScale, viewH * dpr * 0.5 - camY * devScale);
        ctx.beginPath();
        if (side.seam.axis === "h") ctx.roundRect(along, start, length, Math.abs(far - near), 300);
        else ctx.roundRect(start, along, Math.abs(far - near), length, 300);
        ctx.clip();
        paintWeather(ctx, zone, mapWidth, side, Infinity, camX, camY, scale, viewW, viewH, dpr, nowMs, reducedMotion, 1);
        ctx.restore();
    }
    if (presence > 0.001) paintWeather(ctx, zone, mapWidth, side, tankDistance, camX, camY, scale, viewW, viewH, dpr, nowMs, reducedMotion, presence);
}

/**
 * Draws the border weather in the world plane (flat shapes, no gradients, no filters, zero per-frame allocations).
 * `ctx` is assumed to be in device pixels (`dpr` applied via transform or `scale = worldScale * dpr`).
 */
function paintWeather(
    ctx: CanvasRenderingContext2D,
    zone: ZoneId,
    mapWidth: number,
    side: SeamSide,
    tankDistance: number,
    camX: number,
    camY: number,
    scale: number,
    viewW: number,
    viewH: number,
    dpr: number,
    nowMs: number,
    reducedMotion: boolean,
    opacity: number
): void {
    const style = SEAM_WEATHER_STYLES[side.seam.weather];
    const [originCol, originRow] = ORIGINS[zone];
    const halfMap = mapWidth * 0.5;
    const worldOffsetX = halfMap + originCol * CELL;
    const worldOffsetY = halfMap + originRow * CELL;

    const horizontal = side.seam.axis === "h";
    const fullVeil = weatherFullVeilAlpha(tankDistance);
    const devScale = scale * dpr;
    const devW = viewW * dpr;
    const devH = viewH * dpr;
    const halfWorldW = viewW * 0.5 / scale;
    const halfWorldH = viewH * 0.5 / scale;

    const visMinX = camX - halfWorldW;
    const visMaxX = camX + halfWorldW;
    const visMinY = camY - halfWorldH;
    const visMaxY = camY + halfWorldH;

    // Visible bounds in shared world-plane coordinates (identical from both sides of the seam!)
    const wCamX = camX + worldOffsetX;
    const wCamY = camY + worldOffsetY;
    const seamWorldLine = side.seam.line * CELL;
    const timeSec = reducedMotion ? 0 : nowMs * 0.001;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // 1. Full-viewport base cover when close to the seam (100% opaque at <= 400 units, whatever zoom/window size)
    if (fullVeil > 0.001) {
        ctx.globalAlpha = fullVeil * opacity;
        ctx.fillStyle = style.base;
        ctx.fillRect(0, 0, devW, devH);
        ctx.globalAlpha = 1;
    }

    // 2. When not yet at 100% full-viewport cover, draw the solid opaque seam shield covering everything
    //    behind the border line (plus SEAM_OPAQUE_FRONT buffer) around the opening so nothing past the
    //    border can ever show, even at 3355 × 1887 max zoom-out.
    if (fullVeil < 0.999) {
        ctx.setTransform(devScale, 0, 0, devScale, devW * 0.5 - camX * devScale, devH * 0.5 - camY * devScale);
        const shieldEdge = side.line - side.beyond * SEAM_OPAQUE_FRONT;
        const alongPad = 4200;
        const spanStart = side.from - alongPad;
        const spanEnd = side.until + alongPad;
        ctx.fillStyle = style.base;
        ctx.globalAlpha = opacity;
        if (horizontal) {
            const x0 = Math.max(visMinX - 200, spanStart);
            const x1 = Math.min(visMaxX + 200, spanEnd);
            if (x1 > x0) {
                if (side.beyond > 0) {
                    if (visMaxY > shieldEdge) ctx.fillRect(x0, shieldEdge, x1 - x0, visMaxY - shieldEdge + 200);
                } else {
                    if (visMinY < shieldEdge) ctx.fillRect(x0, visMinY - 200, x1 - x0, shieldEdge - visMinY + 200);
                }
            }
        } else {
            const y0 = Math.max(visMinY - 200, spanStart);
            const y1 = Math.min(visMaxY + 200, spanEnd);
            if (y1 > y0) {
                if (side.beyond > 0) {
                    if (visMaxX > shieldEdge) ctx.fillRect(shieldEdge, y0, visMaxX - shieldEdge + 200, y1 - y0);
                } else {
                    if (visMinX < shieldEdge) ctx.fillRect(visMinX - 200, y0, shieldEdge - visMinX + 200, y1 - y0);
                }
            }
        }

        // Organic overlapping opaque front-edge slabs along shieldEdge so the wall never looks like a ruled straight line
        const alongMin = Math.max((horizontal ? visMinX : visMinY) - 1200, spanStart) + (horizontal ? worldOffsetX : worldOffsetY);
        const alongMax = Math.min((horizontal ? visMaxX : visMaxY) + 1200, spanEnd) + (horizontal ? worldOffsetX : worldOffsetY);
        const edgePeriod = 1550;
        const edgeDrift = timeSec * (style.bands[0]?.speed ?? 150) * 0.7;
        const k0 = Math.floor((alongMin - edgeDrift) / edgePeriod);
        const k1 = Math.ceil((alongMax - edgeDrift) / edgePeriod);
        const frontAcross = side.line - side.beyond * (SEAM_OPAQUE_FRONT + 210);
        const edgeTilt = style.bands[0]?.tilt ?? -0.08;
        ctx.fillStyle = style.base;
        for (let k = k0; k <= k1; k++) {
            const wAlong = k * edgePeriod + edgeDrift;
            const lAlong = wAlong - (horizontal ? worldOffsetX : worldOffsetY);
            const stagger = (((k * 37) & 3) - 1.5) * 75;
            const la = frontAcross - side.beyond * stagger;
            ctx.save();
            if (horizontal) {
                ctx.translate(lAlong, la);
                ctx.rotate(edgeTilt);
            } else {
                ctx.translate(la, lAlong);
                ctx.rotate(Math.PI * 0.5 + edgeTilt);
            }
            ctx.beginPath();
            ctx.roundRect(-920, -240, 1840, 480, 230);
            ctx.fill();
            ctx.restore();
        }
    }

    // 3. World-plane periodic drifting flat shapes (exact WEATHER_PERIOD = 650 spacing across the seam!).
    //    Because leaving at 250 and arriving at 400 shifts world-across by exactly ±650 while keeping world-along
    //    and clock `nowMs` identical, at fullVeil === 1 both sides draw the exact same bands at the exact same pixels.
    ctx.setTransform(devScale, 0, 0, devScale, devW * 0.5 - wCamX * devScale, devH * 0.5 - wCamY * devScale);
    const wVisMinAlong = (horizontal ? wCamX - halfWorldW : wCamY - halfWorldH) - 2400;
    const wVisMaxAlong = (horizontal ? wCamX + halfWorldW : wCamY + halfWorldH) + 2400;
    const wVisMinAcross = (horizontal ? wCamY - halfWorldH : wCamX - halfWorldW) - 650;
    const wVisMaxAcross = (horizontal ? wCamY + halfWorldH : wCamX + halfWorldW) + 650;

    const bands = style.bands;
    for (let b = 0; b < bands.length; b++) {
        const band = bands[b];
        const drift = timeSec * band.speed;
        const rMin = Math.floor((wVisMinAcross - band.acrossPhase) / WEATHER_PERIOD);
        const rMax = Math.ceil((wVisMaxAcross - band.acrossPhase) / WEATHER_PERIOD);
        const cMin = Math.floor((wVisMinAlong - band.alongPhase - drift) / band.alongPeriod);
        const cMax = Math.ceil((wVisMaxAlong - band.alongPhase - drift) / band.alongPeriod);
        const halfL = band.length * 0.5;
        const halfT = band.thickness * 0.5;
        const rad = halfT * 0.85;
        const lobeW = band.length * 0.58;
        const lobeShiftX = (b % 2 === 0 ? 1 : -1) * band.length * 0.14;
        const lobeShiftY = (b % 2 === 0 ? -1 : 1) * halfT * 0.28;

        ctx.fillStyle = band.color;
        if (band.outline) {
            ctx.strokeStyle = band.outline;
            ctx.lineWidth = 8;
        }

        for (let r = rMin; r <= rMax; r++) {
            const wAcross = r * WEATHER_PERIOD + band.acrossPhase;
            // Distance from the seam line on our side (negative = beyond the line)
            const gap = (seamWorldLine - wAcross) * side.beyond;
            const localStrength = fullVeil >= 0.999 ? 1 : Math.max(fullVeil, weatherBandStrength(gap));
            if (localStrength <= 0.02) continue;

            // Row-independent along stagger (must be invariant under r -> r ± 1 so ±650 step is identical!)
            const alpha = band.alpha * localStrength * opacity;
            const thickMul = fullVeil >= 0.999 ? 1 : 0.52 + 0.48 * localStrength;
            const curHalfT = halfT * thickMul;
            const curRad = rad * thickMul;
            const lobeHalfT = curHalfT * 0.72;

            ctx.globalAlpha = alpha;
            for (let c = cMin; c <= cMax; c++) {
                const wAlong = c * band.alongPeriod + band.alongPhase + drift;
                ctx.save();
                if (horizontal) {
                    ctx.translate(wAlong, wAcross);
                    ctx.rotate(band.tilt);
                } else {
                    ctx.translate(wAcross, wAlong);
                    ctx.rotate(Math.PI * 0.5 + band.tilt);
                }
                // Broad interlocking flat bank + offset flat shoulder (single path = uniform flat alpha, no pill seams!)
                ctx.beginPath();
                ctx.roundRect(-halfL, -curHalfT, band.length, curHalfT * 2, curRad);
                ctx.roundRect(lobeShiftX - lobeW * 0.5, lobeShiftY - lobeHalfT, lobeW, lobeHalfT * 2, lobeHalfT * 0.9);
                ctx.fill();
                if (band.outline) ctx.stroke();
                ctx.restore();
            }
        }
    }

    ctx.restore();
}

/**
 * Pure helper for verifying exact periodicity across the border crossing jump:
 * computes the normalized screen-relative offset of band `b` at world coordinates `(wAlong, wAcross)` and time `nowMs`.
 */
export function weatherBandPhase(weather: SeamWeather, bandIndex: number, wAcross: number, wAlong: number, nowMs: number, reducedMotion = false): { acrossMod: number; alongMod: number } {
    const band = SEAM_WEATHER_STYLES[weather].bands[bandIndex];
    const drift = reducedMotion ? 0 : nowMs * 0.001 * band.speed;
    return {
        acrossMod: posMod(wAcross - band.acrossPhase, WEATHER_PERIOD),
        alongMod: posMod(wAlong - band.alongPhase - drift, band.alongPeriod),
    };
}

/** Which way a road leads out through a seam, for the names of the neighbours on the maps. */
export function seamArrow({ axis }: Pick<Seam, "axis">, beyond: number): string {
    return axis === "h" ? (beyond > 0 ? "↓" : "↑") : beyond > 0 ? "→" : "←";
}
