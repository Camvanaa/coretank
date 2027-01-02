import { pyramidLamps } from "../../../shared/src/catalog/pyramidMap";
import { PYRAMID_MOVES } from "../../../shared/src/catalog/pyramidMobs";
import { PROGRAM_LIGHTS } from "../../../shared/src/program/looks";
import { layoutOf, zoneMap } from "../../../shared/src/zoneMap";
import type { SquadUpdate } from "../../../shared/src/expedition";
import type { ClientEntity } from "../protocol/state";
import { resolveMateBeaconPos, type EntityPose } from "./beacon";
import { canvasEpoch, createTrackedCanvas, releaseCanvasBacking } from "./canvasGuard";
import { mobTag } from "./mobLabels";

const PI2 = Math.PI * 2;

/** Light radii in world units — kept in exact 1:1 parity with `server/src/expedition/Light.ts`. */
export const PYRAMID_LIGHT_RADIUS = {
    player: 900,
    beacon: 1200,
    lamp: 650,
    obelisk: PYRAMID_MOVES.obelisk.lightRadius,
} as const;

/** Flat darkness palette: cool deep tomb shadow so warm sandstone & walls stay legible in darkness. */
export const DARKNESS_COLOR = "#0c0a14";
/** Outer shadow opacity (deep darkness): leaves ~34% floor/wall visibility so even dark Sanctum stays navigable on mobile. */
export const DARKNESS_DEEP_ALPHA = 0.66;
/** Mid-step penumbra opacity (hard step 1 -> step 2), exact 50% of outer shadow (100% -> 67% -> 34% luminance). */
export const DARKNESS_MID_ALPHA = 0.33;
/** Inner bright core fraction of each normal circle's radius; outer hard edge sits at exact radius 1.00. */
export const DARKNESS_INNER_RATIO = 0.84;
/** Outer penumbra band (world units) around the lit Boss Hall rectangle when lights are on. */
export const HALL_PENUMBRA_BAND = 90;
/** Extra twilight rim (world units) around Pharaoh Blackout safe circles so their inner bright core matches exact safe radius. */
export const SAFE_LIGHT_PENUMBRA = 48;

const OUTER_PUNCH_ALPHA = 1 - DARKNESS_MID_ALPHA / DARKNESS_DEEP_ALPHA;
/** Caps offscreen mask canvas dimension (at 1x CSS pixels) so low-end/mobile devices stay fast. */
const MAX_MASK_DIM = 1280;

export interface LightSourceCircle {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly kind: "player" | "mate" | "lamp" | "obelisk" | "safe";
}

export interface WorldBox {
    readonly minX: number;
    readonly minY: number;
    readonly maxX: number;
    readonly maxY: number;
}

export interface DarknessView {
    readonly camX: number;
    readonly camY: number;
    readonly scale: number;
    readonly viewW: number;
    readonly viewH: number;
}

export interface DarknessEntityPose extends EntityPose {
    readonly nameFlags: number;
    readonly renderSize: number;
    readonly ownerKey?: number;
    readonly teamKey?: number;
}

export interface DarknessStateInput {
    getPlayer(): DarknessEntityPose | null;
    readonly squad?: Pick<SquadUpdate, "beacon" | "markers"> | null;
    readonly zone?: { readonly unit: { readonly talents: readonly string[] } } | null;
}

export interface PyramidLightFrame {
    readonly lights: readonly LightSourceCircle[];
    readonly safeLights: readonly LightSourceCircle[];
    readonly hallRect: WorldBox;
    readonly hallVisible: boolean;
    readonly blackout: boolean;
}

interface CachedSeedLayout {
    readonly seed: number;
    readonly hallRect: WorldBox;
    readonly mazeLamps: readonly { readonly x: number; readonly y: number }[];
}

export interface MaskCanvasLike {
    width: number;
    height: number;
    getContext(id: "2d"): CanvasRenderingContext2D | null;
}

let cachedLayout: CachedSeedLayout | null = null;

function pointInBox(x: number, y: number, b: WorldBox): boolean {
    return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
}

function circleIntersectsRect(
    x: number,
    y: number,
    r: number,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number
): boolean {
    return x + r >= minX && x - r <= maxX && y + r >= minY && y - r <= maxY;
}

/** Resolves and caches the Boss Hall bounds and non-hall permanent lamps for `seed`. */
export function getPyramidLightLayout(seed: number = layoutOf("pyramid")): CachedSeedLayout {
    if (cachedLayout && cachedLayout.seed === seed) return cachedLayout;
    const map = zoneMap("pyramid");
    const { tiles, size, width, height } = map;
    const halfW = width * 0.5;
    const halfH = height * 0.5;

    let minCol = Infinity;
    let maxCol = -Infinity;
    let minRow = Infinity;
    let maxRow = -Infinity;
    for (let r = 0; r < tiles.length; r++) {
        const line = tiles[r];
        for (let c = 0; c < line.length; c++) {
            if (line[c] === "B") {
                if (c < minCol) minCol = c;
                if (c > maxCol) maxCol = c;
                if (r < minRow) minRow = r;
                if (r > maxRow) maxRow = r;
            }
        }
    }

    const hallRect: WorldBox =
        minCol <= maxCol
            ? {
                  minX: minCol * size - halfW,
                  minY: minRow * size - halfH,
                  maxX: (maxCol + 1) * size - halfW,
                  maxY: (maxRow + 1) * size - halfH,
              }
            : { minX: -2750, minY: -2750, maxX: 2750, maxY: 2750 };

    const allLamps = pyramidLamps(seed);
    const mazeLamps: { x: number; y: number }[] = [];
    for (let i = 0; i < allLamps.length; i++) {
        const p = allLamps[i];
        if (!pointInBox(p.x, p.y, hallRect)) mazeLamps.push(p);
    }

    cachedLayout = { seed, hallRect, mazeLamps };
    return cachedLayout;
}

/**
 * Returns true for entities drawn ABOVE the Pyramid darkness veil:
 * - Boss (Pharaoh)
 * - Self tank, squad mates / allied players, and own / allied projectiles, drones, deployables, and shields.
 * Regular mobs, mob projectiles, and Obelisks stay below the veil so the outer twilight step tints them cleanly.
 */
export function isAbovePyramidDarkness(
    e: Pick<ClientEntity, "key" | "ownerKey" | "teamKey" | "name" | "nameFlags">,
    selfPlayerKey: number,
    selfTeamKey: number
): boolean {
    if (selfPlayerKey !== 0 && (e.key === selfPlayerKey || e.ownerKey === selfPlayerKey)) {
        return true;
    }
    const tag = mobTag(e as ClientEntity);
    if (tag) return tag.isBoss;
    return selfTeamKey !== 0 && e.teamKey === selfTeamKey;
}

/**
 * Collects only on-screen Pyramid light sources from client-known entities and `pyramidLamps(seed)`.
 * Matches server radii exactly: player/mate 900, Beacon holder 1200, lamp 650, Obelisk 500,
 * Boss Hall full light normally, or ONLY `ground:pit:circle:light` safe circles during Pharaoh Blackout.
 */
export function collectPyramidLights(
    state: DarknessStateInput,
    roots: readonly DarknessEntityPose[],
    view: DarknessView,
    seed: number = layoutOf("pyramid")
): PyramidLightFrame {
    const layout = getPyramidLightLayout(seed);
    const { hallRect, mazeLamps } = layout;

    const halfW = (view.viewW * 0.5) / view.scale;
    const halfH = (view.viewH * 0.5) / view.scale;
    const visMinX = view.camX - halfW;
    const visMaxX = view.camX + halfW;
    const visMinY = view.camY - halfH;
    const visMaxY = view.camY + halfH;

    const safeLights: LightSourceCircle[] = [];
    const dynamic: LightSourceCircle[] = [];
    let hasAnySafeLight = false;
    let pharaohBlackout = false;

    for (let i = 0; i < roots.length; i++) {
        const e = roots[i];
        if (e.renderOpacity <= 0.02) continue;
        const lamp = e.nameFlags & PROGRAM_LIGHTS.torch.flag ? PROGRAM_LIGHTS.torch :
            e.nameFlags & PROGRAM_LIGHTS.light.flag ? PROGRAM_LIGHTS.light : undefined;
        if (lamp && circleIntersectsRect(e.worldX, e.worldY, lamp.radius, visMinX, visMinY, visMaxX, visMaxY)) {
            dynamic.push({ x: e.worldX, y: e.worldY, radius: lamp.radius, kind: "lamp" });
        }
        if (e.name === "ground:pit:circle:light" && (e.nameFlags & 1) !== 0 && e.renderSize > 0) {
            hasAnySafeLight = true;
            if (circleIntersectsRect(e.worldX, e.worldY, e.renderSize, visMinX, visMinY, visMaxX, visMaxY)) {
                safeLights.push({
                    x: e.worldX,
                    y: e.worldY,
                    radius: e.renderSize,
                    kind: "safe",
                });
            }
            continue;
        }
        if (e.name === "ground:pit:circle:dark" && (e.nameFlags & 1) !== 0) {
            pharaohBlackout = true;
            continue;
        }
        const tag = mobTag(e as ClientEntity);
        if (!tag) continue;
        if (tag.kind === "pharaoh" && tag.action === "blackout") {
            pharaohBlackout = true;
        } else if (tag.kind === "obelisk") {
            const r = PYRAMID_LIGHT_RADIUS.obelisk;
            if (circleIntersectsRect(e.worldX, e.worldY, r, visMinX, visMinY, visMaxX, visMaxY)) {
                dynamic.push({ x: e.worldX, y: e.worldY, radius: r, kind: "obelisk" });
            }
        }
    }

    const blackout = hasAnySafeLight || pharaohBlackout;
    const lights: LightSourceCircle[] = [];

    // 1. Self player (900, or 1200 if holding Beacon talent — works both solo and in squad).
    const self = state.getPlayer();
    const selfKey = self?.key ?? 0;
    if (self && self.renderOpacity > 0.02) {
        const hasBeacon = Boolean(state.squad?.beacon || state.zone?.unit.talents.includes("beacon"));
        const r = hasBeacon ? PYRAMID_LIGHT_RADIUS.beacon : PYRAMID_LIGHT_RADIUS.player;
        if (!(blackout && pointInBox(self.worldX, self.worldY, hallRect))) {
            if (circleIntersectsRect(self.worldX, self.worldY, r, visMinX, visMinY, visMaxX, visMaxY)) {
                lights.push({ x: self.worldX, y: self.worldY, radius: r, kind: "player" });
            }
        }
    }

    // 2. Same-map squad members (900, or 1200 if mate holds Beacon talent).
    const markers = state.squad?.markers;
    if (markers && markers.length > 0) {
        const tmp = { x: 0, y: 0 };
        for (let i = 0; i < markers.length; i++) {
            const mate = markers[i];
            const pos = resolveMateBeaconPos(mate, roots, selfKey, tmp);
            const r = mate.beacon ? PYRAMID_LIGHT_RADIUS.beacon : PYRAMID_LIGHT_RADIUS.player;
            if (blackout && pointInBox(pos.x, pos.y, hallRect)) continue;
            if (circleIntersectsRect(pos.x, pos.y, r, visMinX, visMinY, visMaxX, visMaxY)) {
                lights.push({ x: pos.x, y: pos.y, radius: r, kind: "mate" });
            }
        }
    }

    // 3. Dynamic lights, suppressed inside the Boss Hall during Blackout.
    for (let i = 0; i < dynamic.length; i++) {
        const ob = dynamic[i];
        if (blackout && pointInBox(ob.x, ob.y, hallRect)) continue;
        lights.push(ob);
    }

    // 4. Permanent maze lamps (650 radius, culled strictly to viewport).
    const lampR = PYRAMID_LIGHT_RADIUS.lamp;
    for (let i = 0; i < mazeLamps.length; i++) {
        const lamp = mazeLamps[i];
        if (circleIntersectsRect(lamp.x, lamp.y, lampR, visMinX, visMinY, visMaxX, visMaxY)) {
            lights.push({ x: lamp.x, y: lamp.y, radius: lampR, kind: "lamp" });
        }
    }

    const hallPad = blackout ? 0 : HALL_PENUMBRA_BAND;
    const hallVisible =
        hallRect.maxX + hallPad >= visMinX &&
        hallRect.minX - hallPad <= visMaxX &&
        hallRect.maxY + hallPad >= visMinY &&
        hallRect.minY - hallPad <= visMaxY;

    return { lights, safeLights, hallRect, hallVisible, blackout };
}

/**
 * Renders the flat two-step hard-edge darkness mask onto `maskCtx` (size `maskW x maskH`).
 * Uses purely flat fills + `destination-out` nonzero union (zero gradients, zero blur, zero glow),
 * so overlapping teammate/lamp/obelisk/Hall lights merge into crisp seamless two-tier shapes.
 */
export function renderDarknessMask(
    maskCtx: CanvasRenderingContext2D,
    frame: PyramidLightFrame,
    view: DarknessView,
    maskW: number,
    maskH: number
): void {
    const ratio = maskW / view.viewW;
    const scalePx = view.scale * ratio;
    const ox = maskW * 0.5 - view.camX * scalePx;
    const oy = maskH * 0.5 - view.camY * scalePx;

    const { lights, safeLights, hallRect, hallVisible, blackout } = frame;
    const hx0 = hallRect.minX * scalePx + ox;
    const hy0 = hallRect.minY * scalePx + oy;
    const hw = (hallRect.maxX - hallRect.minX) * scalePx;
    const hh = (hallRect.maxY - hallRect.minY) * scalePx;
    const hallBandPx = HALL_PENUMBRA_BAND * scalePx;

    // 1. Solid opaque base fill (composited later at DARKNESS_DEEP_ALPHA).
    maskCtx.globalCompositeOperation = "source-over";
    maskCtx.globalAlpha = 1;
    maskCtx.fillStyle = DARKNESS_COLOR;
    maskCtx.fillRect(0, 0, maskW, maskH);

    // 2. Cut out outer penumbra union (1.0 -> 0.5 alpha, producing flat step 1).
    const punchHallNormal = hallVisible && !blackout;
    if (lights.length > 0 || punchHallNormal) {
        maskCtx.globalCompositeOperation = "destination-out";
        maskCtx.globalAlpha = OUTER_PUNCH_ALPHA;
        maskCtx.beginPath();
        for (let i = 0; i < lights.length; i++) {
            const L = lights[i];
            const sx = L.x * scalePx + ox;
            const sy = L.y * scalePx + oy;
            const r = L.radius * scalePx;
            maskCtx.moveTo(sx + r, sy);
            maskCtx.arc(sx, sy, r, 0, PI2);
        }
        if (punchHallNormal) {
            maskCtx.rect(hx0 - hallBandPx, hy0 - hallBandPx, hw + hallBandPx * 2, hh + hallBandPx * 2);
        }
        maskCtx.fill("nonzero");

        // 3. Cut out inner bright core union (alpha -> 0.0, producing flat step 2).
        maskCtx.globalAlpha = 1;
        maskCtx.beginPath();
        for (let i = 0; i < lights.length; i++) {
            const L = lights[i];
            const sx = L.x * scalePx + ox;
            const sy = L.y * scalePx + oy;
            const r = L.radius * DARKNESS_INNER_RATIO * scalePx;
            maskCtx.moveTo(sx + r, sy);
            maskCtx.arc(sx, sy, r, 0, PI2);
        }
        if (punchHallNormal) {
            maskCtx.rect(hx0, hy0, hw, hh);
        }
        maskCtx.fill("nonzero");
    }

    // 4. Pharaoh Blackout: re-darken the Boss Hall rectangle and punch ONLY the 3 safe light circles.
    if (blackout && hallVisible) {
        maskCtx.globalCompositeOperation = "source-over";
        maskCtx.globalAlpha = 1;
        maskCtx.fillStyle = DARKNESS_COLOR;
        maskCtx.fillRect(hx0, hy0, hw, hh);

        if (safeLights.length > 0) {
            maskCtx.globalCompositeOperation = "destination-out";
            maskCtx.globalAlpha = OUTER_PUNCH_ALPHA;
            maskCtx.beginPath();
            for (let i = 0; i < safeLights.length; i++) {
                const L = safeLights[i];
                const sx = L.x * scalePx + ox;
                const sy = L.y * scalePx + oy;
                const r = (L.radius + SAFE_LIGHT_PENUMBRA) * scalePx;
                maskCtx.moveTo(sx + r, sy);
                maskCtx.arc(sx, sy, r, 0, PI2);
            }
            maskCtx.fill("nonzero");

            maskCtx.globalAlpha = 1;
            maskCtx.beginPath();
            for (let i = 0; i < safeLights.length; i++) {
                const L = safeLights[i];
                const sx = L.x * scalePx + ox;
                const sy = L.y * scalePx + oy;
                const r = L.radius * scalePx;
                maskCtx.moveTo(sx + r, sy);
                maskCtx.arc(sx, sy, r, 0, PI2);
            }
            maskCtx.fill("nonzero");
        }
    }

    maskCtx.globalCompositeOperation = "source-over";
    maskCtx.globalAlpha = 1;
}

/**
 * Reusable screen-space flat darkness layer for the Pyramid zone.
 * Allocates a single offscreen canvas (capped to 1x CSS pixels and MAX_MASK_DIM) once per resize
 * and composites onto the main world canvas in a single `drawImage` call.
 */
export class PyramidDarkness {
    private canvas: MaskCanvasLike | null = null;
    private maskCtx: CanvasRenderingContext2D | null = null;
    private epoch = -1;

    public constructor(
        private readonly createCanvas?: (w: number, h: number) => MaskCanvasLike
    ) {}

    private ensureSurface(viewW: number, viewH: number): { canvas: MaskCanvasLike; ctx: CanvasRenderingContext2D } | null {
        const ep = canvasEpoch();
        if (this.epoch !== ep) {
            if (this.canvas && !this.createCanvas) releaseCanvasBacking(this.canvas as unknown as HTMLCanvasElement);
            this.canvas = null;
            this.maskCtx = null;
            this.epoch = ep;
        }
        const cap = Math.min(1, MAX_MASK_DIM / Math.max(1, viewW, viewH));
        const w = Math.max(1, Math.round(viewW * cap));
        const h = Math.max(1, Math.round(viewH * cap));
        if (!this.canvas) {
            if (this.createCanvas) {
                this.canvas = this.createCanvas(w, h);
            } else if (typeof document !== "undefined") {
                this.canvas = createTrackedCanvas(w, h);
            } else {
                return null;
            }
            this.maskCtx = this.canvas.getContext("2d");
        } else if (this.canvas.width !== w || this.canvas.height !== h) {
            this.canvas.width = w;
            this.canvas.height = h;
            this.maskCtx = this.canvas.getContext("2d");
        }
        if (!this.maskCtx) return null;
        return { canvas: this.canvas, ctx: this.maskCtx };
    }

    public draw(
        ctx: CanvasRenderingContext2D,
        state: DarknessStateInput,
        roots: readonly DarknessEntityPose[],
        view: DarknessView,
        dpr: number,
        seed: number = layoutOf("pyramid")
    ): PyramidLightFrame | null {
        if (view.viewW <= 0 || view.viewH <= 0 || view.scale <= 0) return null;
        const surface = this.ensureSurface(view.viewW, view.viewH);
        const frame = collectPyramidLights(state, roots, view, seed);
        if (!surface) return frame;

        renderDarknessMask(surface.ctx, frame, view, surface.canvas.width, surface.canvas.height);

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = DARKNESS_DEEP_ALPHA;
        ctx.drawImage(surface.canvas as unknown as CanvasImageSource, 0, 0, view.viewW, view.viewH);
        ctx.restore();
        return frame;
    }
}
