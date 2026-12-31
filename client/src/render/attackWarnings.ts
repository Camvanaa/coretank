import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { raceLane, type TrackSection } from "../../../shared/src/raceTrack";
import { zoneMap } from "../../../shared/src/zoneMap";

const PI = Math.PI;
const PI2 = PI * 2;
const HALF_PI = PI * 0.5;

// Unified flat warning palette (zero gradients, zero shadows, dark outline #161b22 for all 5 grounds + Pyramid dark)
export const WARN_INK = "#161b22";
export const WARN_SHOT = "#ffffff";
export const WARN_CHARGE = "#ff8f1f";
export const WARN_CHARGE_HI = "#ffd08a";
export const WARN_SKILL = "#f14e54";
export const WARN_SKILL_HI = "#ffb3b6";
export const WARN_DROP_HI = "#ff7c80";
export const WARN_CONTROL = "#4cc9f0";
export const WARN_NEUTRAL = "#e6edf3";

const FILL_CONTROL_BASE = "rgba(76, 201, 240, 0.14)";
const FILL_CONTROL_PROG = "rgba(76, 201, 240, 0.15)";
const FILL_SKILL_BASE = "rgba(241, 78, 84, 0.16)";
const FILL_SKILL_PROG = "rgba(241, 78, 84, 0.24)";
const FILL_CHARGE_BASE = "rgba(255, 143, 31, 0.18)";
const FILL_CHARGE_PROG = "rgba(255, 143, 31, 0.24)";

/** Dimmed opacity for warnings that do not intersect the player's hull (+40 margin). */
export const WARN_DIM_ALPHA = 0.45;
/** Margin added to the player's hull radius when testing warning threat overlap. */
export const WARN_THREAT_MARGIN = 40;
/** Distance from shot start before thin barrage lines begin stepping down in opacity. */
const SHOT_FULL_DIST = 500;

// Z-order layers bottom to top: Control -> Spawn/Ring -> Skill/Drop -> Charge -> Shot.
export const WARN_CAT_CONTROL = 0;
export const WARN_CAT_SPAWN = 1;
export const WARN_CAT_SKILL = 2;
export const WARN_CAT_CHARGE = 3;
export const WARN_CAT_SHOT = 4;
export const WARN_CAT_COUNT = 5;

export type WarningCategory = 0 | 1 | 2 | 3 | 4;

// Unified geometry shapes handled directly by the batched renderer.
export const WARN_SHAPE_CIRCLE = 0;
export const WARN_SHAPE_RING = 1;
export const WARN_SHAPE_BAND = 2;
export const WARN_SHAPE_SECTOR = 3;
export const WARN_SHAPE_LANE = 4;
export const WARN_SHAPE_DASH = 5;
export const WARN_SHAPE_CURVE = 6;
export const WARN_SHAPE_SHOT = 7;

// Sub-style flags to keep per-item variants zero-allocation.
export const WARN_SUB_PLAIN = 0;
export const WARN_SUB_DROP = 1;
export const WARN_SUB_SPAWN = 2;
export const WARN_SUB_RING_NEUTRAL = 3;
export const WARN_SUB_SECTOR_OUTLINE = 4;
export const WARN_SUB_FOLLOW = 5;
export const WARN_SUB_SUDDEN = 6;

const CIRCLE_CLIP_STEPS = 96;
const SECTOR_CLIP_STEPS = 48;
const CIRCLE_COS = new Float32Array(CIRCLE_CLIP_STEPS);
const CIRCLE_SIN = new Float32Array(CIRCLE_CLIP_STEPS);
for (let i = 0; i < CIRCLE_CLIP_STEPS; i++) {
    const a = (i * PI2) / CIRCLE_CLIP_STEPS;
    CIRCLE_COS[i] = Math.cos(a);
    CIRCLE_SIN[i] = Math.sin(a);
}

const DASH_ARRAY_2: [number, number] = [0, 0];
const DASH_EMPTY: number[] = [];

const curveCache = new Map<string, TrackSection[]>();

function clamp01(v: number): number {
    return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/** Screen-consistent world unit (~1 CSS px at scale, clamped for extreme zoom). */
export function warnUnit(scale: number): number {
    const inv = 1 / Math.max(0.12, scale);
    return inv < 1.8 ? 1.8 : inv > 4.6 ? 4.6 : inv;
}

/** Zero-allocation parsed representation of a `ground:pit:*` entity name. */
export interface ParsedPitMark {
    kind: string;
    p3: string;
    p4: string;
    p5: string;
    w: number;
}

export const SCRATCH_MARK: ParsedPitMark = { kind: "", p3: "", p4: "", p5: "", w: NaN };

/** Parses `ground:pit:<kind>[:<p3>[:<p4>[:<p5>]]]` into `out` without allocating an array. */
export function parsePitMark(name: string, out: ParsedPitMark): boolean {
    if (!name.startsWith("ground:pit:")) return false;
    const len = name.length;
    const s2 = 11;
    const c2 = name.indexOf(":", s2);
    if (c2 < 0) {
        out.kind = name.slice(s2);
        out.p3 = "";
        out.p4 = "";
        out.p5 = "";
        out.w = NaN;
        return true;
    }
    out.kind = name.slice(s2, c2);
    const s3 = c2 + 1;
    const c3 = name.indexOf(":", s3);
    if (c3 < 0) {
        out.p3 = s3 < len ? name.slice(s3) : "";
        out.p4 = "";
        out.p5 = "";
        out.w = out.p3.length > 0 ? Number(out.p3) : NaN;
        return true;
    }
    out.p3 = name.slice(s3, c3);
    out.w = out.p3.length > 0 ? Number(out.p3) : NaN;
    const s4 = c3 + 1;
    const c4 = name.indexOf(":", s4);
    if (c4 < 0) {
        out.p4 = s4 < len ? name.slice(s4) : "";
        out.p5 = "";
        return true;
    }
    out.p4 = name.slice(s4, c4);
    out.p5 = c4 + 1 < len ? name.slice(c4 + 1) : "";
    return true;
}

/** Classification of any `ground:pit:*` mark for unified batching vs specialized/live delegation. */
export interface PitClassification {
    /** 0 = unified 6-category primitive, 1 = specialized warning (delegated), 2 = underlay live field, 3 = overlay safe/live attack. */
    mode: 0 | 1 | 2 | 3;
    category: WarningCategory;
    shape: number;
    sub: number;
    width: number;
    halfAngle: number;
    innerRatio: number;
    /** Whether `ground:pit:*` needs `ctx.rotate(worldAngle)` when delegated. */
    rotated: boolean;
    /** Whether `ground:pit:*` needs wall-clip rays. */
    wallClip: boolean;
    /** Whether `mode === 1` specialized warning should participate in self-threat dimming. */
    dimmable: boolean;
}

export const SCRATCH_CLASS: PitClassification = {
    mode: 0,
    category: WARN_CAT_SKILL,
    shape: WARN_SHAPE_CIRCLE,
    sub: WARN_SUB_PLAIN,
    width: 0,
    halfAngle: 0,
    innerRatio: 0,
    rotated: false,
    wallClip: false,
    dimmable: true,
};

function getCurvePath(name: string, x: number, y: number, cw: number): TrackSection[] | null {
    if (!Number.isFinite(x + y)) return null;
    let path = curveCache.get(name);
    if (!path) {
        const map = zoneMap("colosseum");
        if (!map) return null;
        path = raceLane(map, { x, y }, cw);
        if (curveCache.size >= 32) curveCache.clear();
        curveCache.set(name, path);
    }
    return path.length > 0 ? path : null;
}

/** Classifies a parsed `ground:pit:*` mark into `out` with zero allocations. */
export function classifyPitMark(m: ParsedPitMark, out: PitClassification): boolean {
    const { kind, p3, p4, w } = m;
    out.mode = 0;
    out.category = WARN_CAT_SKILL;
    out.shape = WARN_SHAPE_CIRCLE;
    out.sub = WARN_SUB_PLAIN;
    out.width = 0;
    out.halfAngle = 0;
    out.innerRatio = 0;
    out.rotated = false;
    out.wallClip = false;
    out.dimmable = true;

    // 1. Safe sanctuaries & active lethal attacks -> overlay (mode 3, always 100% opacity)
    if (
        (kind === "circle" && (p3 === "cool" || p3 === "light")) ||
        (kind === "lane" && (p4 === "live" || p4 === "flame" || p4 === "tide")) ||
        (kind === "sector" && (p4 === "live" || p4 === "sweep")) ||
        (kind === "band" && p4 === "live") ||
        kind === "blade" || kind === "shadow" || kind === "spear"
    ) {
        out.mode = 3;
        out.rotated = kind !== "circle" && kind !== "band";
        out.wallClip = kind === "circle" || kind === "band" || kind === "sector";
        out.dimmable = false;
        return true;
    }

    // 2. Active ground fields / lingering pools / non-warning buff pulses -> underlay (mode 2, always 100% opacity)
    if (
        (kind === "circle" && (p3 === "acid" || p3 === "pheromone" || p3 === "quench" || (p3 === "time" && p4 === "live") || (p3 === "pulse" && p4 === "live") || (p3 === "field" && p4 === "live"))) ||
        (kind === "sector" && p4 === "slag") ||
        (kind === "ring" && (p3 === "pheromone" || p3 === "hatch" || p3 === "nest")) ||
        kind === "net" || kind === "beat"
    ) {
        out.mode = 2;
        out.rotated = kind === "sector";
        out.wallClip = kind === "circle" || kind === "sector" || kind === "ring" || kind === "net" || kind === "beat";
        out.dimmable = false;
        return true;
    }

    // 3. Wave marks: warnings (`:warn`, `course`) are specialized warnings in Skill layer; live waves are overlay
    if (kind === "wave") {
        const isWarn = p3 === "warn" || p4 === "warn" || p3 === "course";
        out.mode = isWarn ? 1 : 3;
        out.category = WARN_CAT_SKILL;
        out.shape = WARN_SHAPE_CIRCLE;
        out.rotated = true;
        out.wallClip = true;
        out.dimmable = isWarn;
        return true;
    }

    // 4. Specialized warning states (delegated to zone/pit drawers, sorted by category and dimmed when off-target)
    if (kind === "circle" && (p3 === "dark" || p3 === "hole" || p3 === "landing" || p3 === "husk")) {
        out.mode = 1;
        out.category = WARN_CAT_SKILL;
        out.shape = WARN_SHAPE_CIRCLE;
        out.rotated = p3 === "hole" || p3 === "landing";
        out.wallClip = true;
        out.dimmable = true;
        return true;
    }
    if (kind === "circle" && (p3 === "time" || p3 === "pulse")) {
        out.mode = 1;
        out.category = WARN_CAT_CONTROL;
        out.shape = WARN_SHAPE_CIRCLE;
        out.rotated = false;
        out.wallClip = true;
        out.dimmable = true;
        return true;
    }
    if (kind === "ring" && (p3 === "sand" || p3 === "reheat")) {
        out.mode = 1;
        out.category = WARN_CAT_CONTROL;
        out.shape = WARN_SHAPE_RING;
        out.rotated = false;
        out.wallClip = true;
        out.dimmable = true;
        return true;
    }
    if (kind === "ring" && p3 === "whirl") {
        out.mode = 1;
        out.category = WARN_CAT_SKILL;
        out.shape = WARN_SHAPE_RING;
        out.rotated = false;
        out.wallClip = true;
        out.dimmable = true;
        return true;
    }
    if (kind === "sector" && p4 === "pour" && w > 0) {
        out.mode = 1;
        out.category = WARN_CAT_SKILL;
        out.shape = WARN_SHAPE_SECTOR;
        out.halfAngle = (w * PI) / 180;
        out.rotated = true;
        out.wallClip = true;
        out.dimmable = true;
        return true;
    }
    if (kind === "lane" && p4 === "wire" && w > 0) {
        out.mode = 1;
        out.category = WARN_CAT_SKILL;
        out.shape = WARN_SHAPE_LANE;
        out.width = w;
        out.rotated = true;
        out.wallClip = false;
        out.dimmable = true;
        return true;
    }
    if (kind === "dash" && p4 === "coffin" && w > 0) {
        out.mode = 1;
        out.category = WARN_CAT_CHARGE;
        out.shape = WARN_SHAPE_DASH;
        out.width = w;
        out.rotated = true;
        out.wallClip = false;
        out.dimmable = true;
        return true;
    }

    // 5. Unified 6-category attack warnings (mode 0)
    // 5a. Barrage / Shot
    if (kind === "shot" || kind === "aim" || kind === "follow") {
        out.category = WARN_CAT_SHOT;
        out.shape = WARN_SHAPE_SHOT;
        out.sub = kind === "follow" ? WARN_SUB_FOLLOW : WARN_SUB_PLAIN;
        out.width = w > 0 ? w : 36;
        out.rotated = true;
        return true;
    }

    // 5b. Spawn (`circle:spawn`)
    if (kind === "circle" && p3 === "spawn") {
        out.category = WARN_CAT_SPAWN;
        out.shape = WARN_SHAPE_CIRCLE;
        out.sub = WARN_SUB_SPAWN;
        out.wallClip = true;
        return true;
    }

    // 5c. Drop (`circle:drop`)
    if (kind === "circle" && p3 === "drop") {
        out.category = WARN_CAT_SKILL;
        out.shape = WARN_SHAPE_CIRCLE;
        out.sub = WARN_SUB_DROP;
        out.wallClip = true;
        return true;
    }

    // 5d. Control (`hold` state on any shape)
    const isHold = p4 === "hold" || ((kind === "circle" || kind === "ring") && p3 === "hold");
    if (isHold) {
        out.category = WARN_CAT_CONTROL;
        if (kind === "circle") {
            out.shape = WARN_SHAPE_CIRCLE;
            out.wallClip = true;
            return true;
        }
        if (kind === "ring") {
            out.shape = WARN_SHAPE_RING;
            out.wallClip = true;
            return true;
        }
        if (kind === "lane" && w > 0) {
            out.shape = WARN_SHAPE_LANE;
            out.width = w;
            out.rotated = true;
            return true;
        }
        if (kind === "dash" && w > 0) {
            out.shape = WARN_SHAPE_DASH;
            out.width = w;
            out.rotated = true;
            return true;
        }
        if (kind === "sector" && w > 0) {
            out.shape = WARN_SHAPE_SECTOR;
            out.halfAngle = (w * PI) / 180;
            out.rotated = true;
            out.wallClip = true;
            return true;
        }
        if (kind === "band" && w > 0) {
            out.shape = WARN_SHAPE_BAND;
            out.innerRatio = w / 100;
            out.wallClip = true;
            return true;
        }
        return false;
    }

    // 5e. Charge (`dash`, `curve`)
    if (kind === "dash" && !p4 && w > 0) {
        out.category = WARN_CAT_CHARGE;
        out.shape = WARN_SHAPE_DASH;
        out.width = w;
        out.rotated = true;
        return true;
    }
    if (kind === "curve") {
        out.category = WARN_CAT_CHARGE;
        out.shape = WARN_SHAPE_CURVE;
        out.width = Number(m.p5) || EXPEDITION.superSkills.chariot.width;
        return true;
    }

    // 5f. Skill Area (`circle`, `circle:echo`, `band`, `sector`, `bash`, `lane`)
    if (kind === "circle" && (!p3 || p3 === "echo")) {
        out.category = WARN_CAT_SKILL;
        out.shape = WARN_SHAPE_CIRCLE;
        out.wallClip = true;
        return true;
    }
    if (kind === "band" && !p4 && w > 0) {
        out.category = WARN_CAT_SKILL;
        out.shape = WARN_SHAPE_BAND;
        out.innerRatio = w / 100;
        out.wallClip = true;
        return true;
    }
    if ((kind === "sector" && !p4 && w > 0) || kind === "bash") {
        out.category = WARN_CAT_SKILL;
        out.shape = WARN_SHAPE_SECTOR;
        out.halfAngle = kind === "sector" ? (w * PI) / 180 : EXPEDITION.superSkills.shieldBearer.half;
        out.rotated = true;
        out.wallClip = true;
        return true;
    }
    if (kind === "lane" && !p4 && w > 0) {
        out.category = WARN_CAT_SKILL;
        out.shape = WARN_SHAPE_LANE;
        out.width = w;
        out.rotated = true;
        return true;
    }

    // 5g. Neutral untagged ring / target-lock call (light gray-white thin circle, not red)
    if ((kind === "ring" && !p3) || kind === "call") {
        out.category = WARN_CAT_SPAWN;
        out.shape = WARN_SHAPE_RING;
        out.sub = WARN_SUB_RING_NEUTRAL;
        out.wallClip = true;
        return true;
    }

    return false;
}

/** Raycast callback used by the batcher to build wall-clipped contours without `ctx.clip()`. */
export type RayClipFn = (x: number, y: number, angle: number, reach: number) => number;

interface BatchedWarning {
    category: WarningCategory;
    shape: number;
    sub: number;
    x: number;
    y: number;
    angle: number;
    length: number;
    width: number;
    halfAngle: number;
    innerRatio: number;
    segStart: number;
    segEnd: number;
    age: number;
    hasProgress: boolean;
    threat: boolean;
    clipOffset: number;
    clipSteps: number;
    curvePath: TrackSection[] | null;
    curveOriginX: number;
    curveOriginY: number;
}

export interface SpecialEntry<T> {
    item: T;
    category: WarningCategory;
    threat: boolean;
    rotated: boolean;
    wallClip: boolean;
    clipRadius: number;
}

// --- Exact self-threat intersection helpers (hull radius + 40 margin) ---

function distSqToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
    const abx = bx - ax, aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    if (lenSq <= 1e-6) {
        const dx = px - ax, dy = py - ay;
        return dx * dx + dy * dy;
    }
    let t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const qx = ax + abx * t, qy = ay + aby * t;
    const dx = px - qx, dy = py - qy;
    return dx * dx + dy * dy;
}

export function intersectsCircle(px: number, py: number, padR: number, cx: number, cy: number, r: number): boolean {
    const dx = px - cx, dy = py - cy;
    const sum = r + padR;
    return dx * dx + dy * dy <= sum * sum;
}

export function intersectsBand(px: number, py: number, padR: number, cx: number, cy: number, inner: number, outer: number): boolean {
    const d = Math.hypot(px - cx, py - cy);
    return d <= outer + padR && d >= inner - padR;
}

export function intersectsSector(px: number, py: number, padR: number, cx: number, cy: number, angle: number, length: number, half: number): boolean {
    const dx = px - cx, dy = py - cy;
    const maxR = length + padR;
    if (dx * dx + dy * dy > maxR * maxR) return false;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const lx = dx * cos + dy * sin;
    const ay = Math.abs(-dx * sin + dy * cos);
    if (Math.atan2(ay, lx) <= half) return true;
    return distSqToSegment(lx, ay, 0, 0, length * Math.cos(half), length * Math.sin(half)) <= padR * padR;
}

export function intersectsLane(px: number, py: number, padR: number, cx: number, cy: number, angle: number, length: number, halfW: number): boolean {
    const dx = px - cx, dy = py - cy;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    const qx = lx < 0 ? 0 : lx > length ? length : lx;
    const qy = ly < -halfW ? -halfW : ly > halfW ? halfW : ly;
    const ex = lx - qx, ey = ly - qy;
    return ex * ex + ey * ey <= padR * padR;
}

export function intersectsCapsule(
    px: number,
    py: number,
    padR: number,
    cx: number,
    cy: number,
    angle: number,
    segStart: number,
    segEnd: number,
    halfW: number
): boolean {
    const dx = px - cx, dy = py - cy;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    const qx = lx < segStart ? segStart : lx > segEnd ? segEnd : lx;
    const ex = lx - qx;
    const reach = halfW + padR;
    return ex * ex + ly * ly <= reach * reach;
}

function intersectsCurve(px: number, py: number, padR: number, path: TrackSection[], halfW: number, offX: number, offY: number): boolean {
    const reachSq = (halfW + padR) * (halfW + padR);
    const tx = px - offX, ty = py - offY;
    let prevX = (path[0].inner.x + path[0].outer.x) * 0.5;
    let prevY = (path[0].inner.y + path[0].outer.y) * 0.5;
    for (let i = 1; i < path.length; i++) {
        const curX = (path[i].inner.x + path[i].outer.x) * 0.5;
        const curY = (path[i].inner.y + path[i].outer.y) * 0.5;
        if (distSqToSegment(tx, ty, prevX, prevY, curX, curY) <= reachSq) return true;
        prevX = curX;
        prevY = curY;
    }
    return false;
}

// --- World-space clockwise path builders (compatible with nonzero union fills, zero ctx.clip) ---

function traceClippedCircle(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rayBuf: Float32Array,
    offset: number,
    steps: number,
    maxR: number,
    ccw: boolean
): void {
    if (ccw) {
        const last = steps - 1;
        const d0 = rayBuf[offset + last] < maxR ? rayBuf[offset + last] : maxR;
        ctx.moveTo(cx + d0 * CIRCLE_COS[last], cy + d0 * CIRCLE_SIN[last]);
        for (let i = last - 1; i >= 0; i--) {
            const d = rayBuf[offset + i] < maxR ? rayBuf[offset + i] : maxR;
            ctx.lineTo(cx + d * CIRCLE_COS[i], cy + d * CIRCLE_SIN[i]);
        }
    } else {
        const d0 = rayBuf[offset] < maxR ? rayBuf[offset] : maxR;
        ctx.moveTo(cx + d0 * CIRCLE_COS[0], cy + d0 * CIRCLE_SIN[0]);
        for (let i = 1; i < steps; i++) {
            const d = rayBuf[offset + i] < maxR ? rayBuf[offset + i] : maxR;
            ctx.lineTo(cx + d * CIRCLE_COS[i], cy + d * CIRCLE_SIN[i]);
        }
    }
    ctx.closePath();
}

function traceClippedSector(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    angle: number,
    half: number,
    rayBuf: Float32Array,
    offset: number,
    steps: number,
    maxR: number,
    arcOnly: boolean
): void {
    const start = angle - half;
    const step = (half * 2) / steps;
    if (!arcOnly) ctx.moveTo(cx, cy);
    for (let i = 0; i <= steps; i++) {
        const a = start + step * i;
        const d = rayBuf[offset + i] < maxR ? rayBuf[offset + i] : maxR;
        const px = cx + d * Math.cos(a);
        const py = cy + d * Math.sin(a);
        if (arcOnly && i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
    }
    if (!arcOnly) ctx.closePath();
}

function traceRectWorld(ctx: CanvasRenderingContext2D, cx: number, cy: number, angle: number, length: number, halfW: number): void {
    if (length <= 0.5 || halfW <= 0.5) return;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const nx = -sin * halfW, ny = cos * halfW;
    const ex = cx + cos * length, ey = cy + sin * length;
    ctx.moveTo(cx - nx, cy - ny);
    ctx.lineTo(ex - nx, ey - ny);
    ctx.lineTo(ex + nx, ey + ny);
    ctx.lineTo(cx + nx, cy + ny);
    ctx.closePath();
}

function traceCapsuleWorld(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    angle: number,
    segStart: number,
    segEnd: number,
    halfW: number
): void {
    if (halfW <= 0.5) return;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const sx = cx + cos * segStart, sy = cy + sin * segStart;
    const ex = cx + cos * segEnd, ey = cy + sin * segEnd;
    ctx.moveTo(ex + halfW * Math.cos(angle - HALF_PI), ey + halfW * Math.sin(angle - HALF_PI));
    ctx.arc(ex, ey, halfW, angle - HALF_PI, angle + HALF_PI, false);
    ctx.arc(sx, sy, halfW, angle + HALF_PI, angle + PI + HALF_PI, false);
    ctx.closePath();
}

/** Exact CW capsule progress cut without `ctx.clip()`, safe inside a shared `nonzero` union path. */
function traceCapsuleProgressWorld(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    angle: number,
    segStart: number,
    segEnd: number,
    halfW: number,
    xCut: number
): void {
    const leftEdge = segStart - halfW;
    if (halfW <= 0.5 || xCut <= leftEdge + 0.5) return;
    const rightEdge = segEnd + halfW;
    if (xCut >= rightEdge - 0.5) {
        traceCapsuleWorld(ctx, cx, cy, angle, segStart, segEnd, halfW);
        return;
    }
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const sx = cx + cos * segStart, sy = cy + sin * segStart;
    if (xCut < segStart) {
        const frac = clamp01((segStart - xCut) / halfW);
        const alpha = Math.acos(frac);
        const a0 = angle + PI - alpha;
        const a1 = angle + PI + alpha;
        ctx.moveTo(sx + halfW * Math.cos(a0), sy + halfW * Math.sin(a0));
        ctx.arc(sx, sy, halfW, a0, a1, false);
        ctx.closePath();
        return;
    }
    if (xCut <= segEnd) {
        const nx = -sin * halfW, ny = cos * halfW;
        const px = cx + cos * xCut, py = cy + sin * xCut;
        ctx.moveTo(sx + nx, sy + ny);
        ctx.arc(sx, sy, halfW, angle + HALF_PI, angle + PI + HALF_PI, false);
        ctx.lineTo(px - nx, py - ny);
        ctx.lineTo(px + nx, py + ny);
        ctx.closePath();
        return;
    }
    const ex = cx + cos * segEnd, ey = cy + sin * segEnd;
    const frac = clamp01((xCut - segEnd) / halfW);
    const beta = Math.acos(frac);
    ctx.moveTo(sx - sin * halfW, sy + cos * halfW);
    ctx.arc(sx, sy, halfW, angle + HALF_PI, angle + PI + HALF_PI, false);
    ctx.arc(ex, ey, halfW, angle - HALF_PI, angle - beta, false);
    ctx.arc(ex, ey, halfW, angle + beta, angle + HALF_PI, false);
    ctx.closePath();
}

function traceCurveWorld(
    ctx: CanvasRenderingContext2D,
    path: TrackSection[],
    last: number,
    offX: number,
    offY: number
): void {
    if (last <= 0 || path.length < 2) return;
    const p0 = path[0], p1 = path[1];
    // Ensure consistent CW winding in screen Y-down space for nonzero union fills.
    const cross =
        (p1.inner.x - p0.inner.x) * (p0.outer.y - p0.inner.y) -
        (p1.inner.y - p0.inner.y) * (p0.outer.x - p0.inner.x);
    if (cross >= 0) {
        ctx.moveTo(p0.inner.x + offX, p0.inner.y + offY);
        for (let i = 1; i <= last; i++) ctx.lineTo(path[i].inner.x + offX, path[i].inner.y + offY);
        for (let i = last; i >= 0; i--) ctx.lineTo(path[i].outer.x + offX, path[i].outer.y + offY);
    } else {
        ctx.moveTo(p0.outer.x + offX, p0.outer.y + offY);
        for (let i = 1; i <= last; i++) ctx.lineTo(path[i].outer.x + offX, path[i].outer.y + offY);
        for (let i = last; i >= 0; i--) ctx.lineTo(path[i].inner.x + offX, path[i].inner.y + offY);
    }
    ctx.closePath();
}

/** Appends the full base footprint of `w` into the current path (CW outer, CCW inner holes). */
function addBaseFillPath(ctx: CanvasRenderingContext2D, w: BatchedWarning, rayBuf: Float32Array): void {
    if (w.category === WARN_CAT_SHOT || w.category === WARN_CAT_SPAWN) return;
    if (w.shape === WARN_SHAPE_CIRCLE || w.shape === WARN_SHAPE_RING) {
        if (w.length <= 0.5) return;
        if (w.clipOffset >= 0) {
            traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, w.length, false);
        } else {
            ctx.moveTo(w.x + w.length, w.y);
            ctx.arc(w.x, w.y, w.length, 0, PI2, false);
        }
    } else if (w.shape === WARN_SHAPE_BAND) {
        if (w.length <= 0.5) return;
        const inner = w.length * w.innerRatio;
        if (w.clipOffset >= 0) {
            traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, w.length, false);
            if (inner > 0.5) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, inner, true);
        } else {
            ctx.moveTo(w.x + w.length, w.y);
            ctx.arc(w.x, w.y, w.length, 0, PI2, false);
            if (inner > 0.5) {
                ctx.moveTo(w.x + inner, w.y);
                ctx.arc(w.x, w.y, inner, 0, PI2, true);
            }
        }
    } else if (w.shape === WARN_SHAPE_SECTOR) {
        if (w.length <= 0.5) return;
        if (w.clipOffset >= 0) {
            traceClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, w.length, false);
        } else {
            ctx.moveTo(w.x, w.y);
            ctx.arc(w.x, w.y, w.length, w.angle - w.halfAngle, w.angle + w.halfAngle, false);
            ctx.closePath();
        }
    } else if (w.shape === WARN_SHAPE_LANE) {
        traceRectWorld(ctx, w.x, w.y, w.angle, w.length, w.width * 0.5);
    } else if (w.shape === WARN_SHAPE_DASH) {
        traceCapsuleWorld(ctx, w.x, w.y, w.angle, w.segStart, w.segEnd, w.width * 0.5);
    } else if (w.shape === WARN_SHAPE_CURVE && w.curvePath) {
        traceCurveWorld(ctx, w.curvePath, w.curvePath.length - 1, w.x - w.curveOriginX, w.y - w.curveOriginY);
    }
}

/** Appends the progress footprint of `w` into the current path (skipped for Drop, Spawn, Shot, Ring). */
function addProgressFillPath(ctx: CanvasRenderingContext2D, w: BatchedWarning, rayBuf: Float32Array): void {
    if (w.category === WARN_CAT_SHOT || w.category === WARN_CAT_SPAWN) return;
    if (w.sub === WARN_SUB_DROP || w.shape === WARN_SHAPE_RING) return;
    // Sudden mob actions (snap/bite/burst) fill full footprint once inside the union so they stay bold without pulsing.
    if (w.sub === WARN_SUB_SUDDEN) {
        addBaseFillPath(ctx, w, rayBuf);
        return;
    }
    if (!w.hasProgress || w.age <= 0.01) return;
    const t = clamp01(w.age);
    if (w.shape === WARN_SHAPE_CIRCLE) {
        const cur = w.length * t;
        if (cur <= 0.5) return;
        if (w.clipOffset >= 0) {
            traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, cur, false);
        } else {
            ctx.moveTo(w.x + cur, w.y);
            ctx.arc(w.x, w.y, cur, 0, PI2, false);
        }
    } else if (w.shape === WARN_SHAPE_BAND) {
        const inner = w.length * w.innerRatio;
        const cur = inner + (w.length - inner) * t;
        if (cur <= inner + 0.5) return;
        if (w.clipOffset >= 0) {
            traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, cur, false);
            if (inner > 0.5) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, inner, true);
        } else {
            ctx.moveTo(w.x + cur, w.y);
            ctx.arc(w.x, w.y, cur, 0, PI2, false);
            if (inner > 0.5) {
                ctx.moveTo(w.x + inner, w.y);
                ctx.arc(w.x, w.y, inner, 0, PI2, true);
            }
        }
    } else if (w.shape === WARN_SHAPE_SECTOR) {
        const cur = w.length * t;
        if (cur <= 0.5) return;
        if (w.clipOffset >= 0) {
            traceClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, cur, false);
        } else {
            ctx.moveTo(w.x, w.y);
            ctx.arc(w.x, w.y, cur, w.angle - w.halfAngle, w.angle + w.halfAngle, false);
            ctx.closePath();
        }
    } else if (w.shape === WARN_SHAPE_LANE) {
        traceRectWorld(ctx, w.x, w.y, w.angle, w.length * t, w.width * 0.5);
    } else if (w.shape === WARN_SHAPE_DASH) {
        const halfW = w.width * 0.5;
        const total = (w.segEnd + halfW) - (w.segStart - halfW);
        traceCapsuleProgressWorld(ctx, w.x, w.y, w.angle, w.segStart, w.segEnd, halfW, (w.segStart - halfW) + total * t);
    } else if (w.shape === WARN_SHAPE_CURVE && w.curvePath) {
        const last = Math.round((w.curvePath.length - 1) * t);
        if (last >= 1) traceCurveWorld(ctx, w.curvePath, last, w.x - w.curveOriginX, w.y - w.curveOriginY);
    }
}

// --- Per-item outline & shape-distinguishing detail drawers ---

function drawChevronWorld(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    dx: number,
    dy: number,
    wing: number,
    depth: number,
    darkW: number,
    innerColor: string,
    innerW: number
): void {
    const nx = -dy, ny = dx;
    const tipX = cx + dx * depth * 0.55;
    const tipY = cy + dy * depth * 0.55;
    const backX = cx - dx * depth * 0.45;
    const backY = cy - dy * depth * 0.45;
    ctx.beginPath();
    ctx.moveTo(backX - nx * wing, backY - ny * wing);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(backX + nx * wing, backY + ny * wing);
    ctx.strokeStyle = WARN_INK;
    ctx.lineWidth = darkW;
    ctx.stroke();
    ctx.strokeStyle = innerColor;
    ctx.lineWidth = innerW;
    ctx.stroke();
}

function strokeDouble(ctx: CanvasRenderingContext2D, darkW: number, color: string, colorW: number): void {
    ctx.strokeStyle = WARN_INK;
    ctx.lineWidth = darkW;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = colorW;
    ctx.stroke();
}

/** Draws a thin fixed-width white barrage line + arrows, fading cleanly after 500 world units without gradients. */
function drawShotDetail(ctx: CanvasRenderingContext2D, w: BatchedWarning, u: number, now: number, calm: boolean, baseAlpha: number): void {
    const len = w.length;
    if (len <= 1) return;
    const cos = Math.cos(w.angle), sin = Math.sin(w.angle);
    const followMul = w.sub === WARN_SUB_FOLLOW ? 0.72 : 1;
    const darkW = 5.4 * u;
    const coreW = 2.4 * u;
    const arrowWing = 7.5 * u;
    const arrowDepth = 11 * u;

    // Flat piecewise segments: [0..500] at 1.0, then 3 stepped fade bands (zero gradients)
    ctx.lineCap = "butt";
    ctx.lineJoin = "round";
    const fullEnd = len < SHOT_FULL_DIST ? len : SHOT_FULL_DIST;

    ctx.globalAlpha = baseAlpha * followMul;
    ctx.beginPath();
    ctx.moveTo(w.x, w.y);
    ctx.lineTo(w.x + cos * fullEnd, w.y + sin * fullEnd);
    strokeDouble(ctx, darkW, WARN_SHOT, coreW);

    const tail = len - SHOT_FULL_DIST;
    if (tail > 1) {
        for (let seg = 0; seg < 3; seg++) {
            const s0 = SHOT_FULL_DIST + tail * (seg / 3);
            const s1 = SHOT_FULL_DIST + tail * ((seg + 1) / 3);
            const segAlpha = seg === 0 ? 0.62 : seg === 1 ? 0.36 : 0.18;
            ctx.globalAlpha = baseAlpha * followMul * segAlpha;
            ctx.beginPath();
            ctx.moveTo(w.x + cos * s0, w.y + sin * s0);
            ctx.lineTo(w.x + cos * s1, w.y + sin * s1);
            strokeDouble(ctx, darkW, WARN_SHOT, coreW);
        }
    }

    // Crisp directional arrowheads spaced along the trajectory (static under reduced motion)
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const step = 210;
    const minMargin = 14 * u;
    if (len < step * 0.75) {
        const at = Math.max(minMargin, len * 0.62);
        ctx.globalAlpha = baseAlpha * followMul;
        drawChevronWorld(ctx, w.x + cos * at, w.y + sin * at, cos, sin, arrowWing, arrowDepth, darkW, WARN_SHOT, coreW);
    } else {
        const shift = calm ? step * 0.55 : ((now * 0.24) % step);
        for (let d = shift; d < len - minMargin; d += step) {
            if (d < minMargin) continue;
            let segAlpha = 1;
            if (d > SHOT_FULL_DIST && tail > 1) {
                const frac = (d - SHOT_FULL_DIST) / tail;
                segAlpha = frac < 1 / 3 ? 0.62 : frac < 2 / 3 ? 0.36 : 0.18;
            }
            ctx.globalAlpha = baseAlpha * followMul * segAlpha;
            drawChevronWorld(ctx, w.x + cos * d, w.y + sin * d, cos, sin, arrowWing, arrowDepth, darkW, WARN_SHOT, coreW);
        }
    }
    ctx.globalAlpha = baseAlpha;
}

/** Draws Defender white unfilled sweep sector outline. */
function drawSectorOutlineDetail(ctx: CanvasRenderingContext2D, w: BatchedWarning, rayBuf: Float32Array, u: number): void {
    if (w.length <= 1) return;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    if (w.clipOffset >= 0) {
        traceClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, w.length, false);
    } else {
        ctx.moveTo(w.x, w.y);
        ctx.arc(w.x, w.y, w.length, w.angle - w.halfAngle, w.angle + w.halfAngle, false);
        ctx.closePath();
    }
    strokeDouble(ctx, 6.2 * u, WARN_SHOT, 2.8 * u);
}

/** Draws Spawn dashed circle + centered plus sign (`+`), or neutral light gray-white thin ring. */
function drawSpawnOrNeutralDetail(ctx: CanvasRenderingContext2D, w: BatchedWarning, rayBuf: Float32Array, u: number, baseAlpha: number): void {
    if (w.length <= 1) return;
    if (w.sub === WARN_SUB_RING_NEUTRAL) {
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.globalAlpha = baseAlpha * 0.85;
        ctx.beginPath();
        if (w.clipOffset >= 0) {
            traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, w.length, false);
        } else {
            ctx.arc(w.x, w.y, w.length, 0, PI2, false);
        }
        strokeDouble(ctx, 4.2 * u, WARN_NEUTRAL, 1.8 * u);
        ctx.globalAlpha = baseAlpha;
        return;
    }

    // Spawn (`circle:spawn`): light gray-white dashed circle + centered `+`, no fill.
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    DASH_ARRAY_2[0] = 8 * u;
    DASH_ARRAY_2[1] = 10 * u;
    ctx.setLineDash(DASH_ARRAY_2);
    ctx.beginPath();
    if (w.clipOffset >= 0) {
        traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, w.length, false);
    } else {
        ctx.arc(w.x, w.y, w.length, 0, PI2, false);
    }
    strokeDouble(ctx, 6.0 * u, WARN_NEUTRAL, 2.8 * u);
    ctx.setLineDash(DASH_EMPTY);

    const arm = Math.max(8 * u, Math.min(w.length * 0.44, 24 * u));
    ctx.beginPath();
    ctx.moveTo(w.x - arm, w.y);
    ctx.lineTo(w.x + arm, w.y);
    ctx.moveTo(w.x, w.y - arm);
    ctx.lineTo(w.x, w.y + arm);
    strokeDouble(ctx, 6.4 * u, WARN_NEUTRAL, 3.0 * u);
}

/** Draws Control dashed blue `#4cc9f0` outline with `#161b22` backing around each dash. */
function drawControlDetail(ctx: CanvasRenderingContext2D, w: BatchedWarning, rayBuf: Float32Array, u: number): void {
    const darkW = w.width > 0 ? Math.min(w.width * 0.34, 6.6 * u) : 6.6 * u;
    const coreW = darkW * 0.48;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    DASH_ARRAY_2[0] = 11 * u;
    DASH_ARRAY_2[1] = 11.5 * u;
    ctx.setLineDash(DASH_ARRAY_2);

    ctx.beginPath();
    if (w.shape === WARN_SHAPE_CIRCLE || w.shape === WARN_SHAPE_RING) {
        if (w.clipOffset >= 0) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, w.length, false);
        else ctx.arc(w.x, w.y, w.length, 0, PI2, false);
    } else if (w.shape === WARN_SHAPE_BAND) {
        const inner = w.length * w.innerRatio;
        if (w.clipOffset >= 0) {
            traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, w.length, false);
            if (inner > 0.5) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, inner, true);
        } else {
            ctx.arc(w.x, w.y, w.length, 0, PI2, false);
            if (inner > 0.5) {
                ctx.moveTo(w.x + inner, w.y);
                ctx.arc(w.x, w.y, inner, 0, PI2, true);
            }
        }
    } else if (w.shape === WARN_SHAPE_SECTOR) {
        if (w.clipOffset >= 0) traceClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, w.length, false);
        else {
            ctx.moveTo(w.x, w.y);
            ctx.arc(w.x, w.y, w.length, w.angle - w.halfAngle, w.angle + w.halfAngle, false);
            ctx.closePath();
        }
    } else if (w.shape === WARN_SHAPE_LANE) {
        traceRectWorld(ctx, w.x, w.y, w.angle, w.length, w.width * 0.5);
    } else if (w.shape === WARN_SHAPE_DASH) {
        traceCapsuleWorld(ctx, w.x, w.y, w.angle, w.segStart, w.segEnd, w.width * 0.5);
    }
    strokeDouble(ctx, darkW, WARN_CONTROL, coreW);
    ctx.setLineDash(DASH_EMPTY);
}

/** Draws Skill Area solid red `#f14e54` outline + progress front + linear bright centerline OR Drop crosshair + shrinking ring. */
function drawSkillDetail(ctx: CanvasRenderingContext2D, w: BatchedWarning, rayBuf: Float32Array, u: number): void {
    const darkW = w.width > 0 ? Math.min(w.width * 0.34, 6.4 * u) : 6.4 * u;
    const coreW = darkW * 0.48;
    const t = w.hasProgress ? clamp01(w.age) : 0;

    if (w.sub === WARN_SUB_DROP) {
        const r = w.length;
        if (r <= 1) return;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        // Outer cardinal reticle ticks (0.58r..0.95r) + compact center crosshair `+` (keeps interior clean under white shot lines)
        const tickIn = r * 0.58;
        const tickOut = r * 0.95;
        const crossArm = Math.min(r * 0.24, Math.max(8 * u, r * 0.18));
        ctx.beginPath();
        for (let q = 0; q < 4; q++) {
            const idx = q * (CIRCLE_CLIP_STEPS / 4);
            const c = CIRCLE_COS[idx], s = CIRCLE_SIN[idx];
            const clipLim = w.clipOffset >= 0 ? Math.min(tickOut, rayBuf[w.clipOffset + idx] - 2) : tickOut;
            if (clipLim > tickIn + 2) {
                ctx.moveTo(w.x + c * tickIn, w.y + s * tickIn);
                ctx.lineTo(w.x + c * clipLim, w.y + s * clipLim);
            }
        }
        ctx.moveTo(w.x - crossArm, w.y);
        ctx.lineTo(w.x + crossArm, w.y);
        ctx.moveTo(w.x, w.y - crossArm);
        ctx.lineTo(w.x, w.y + crossArm);
        strokeDouble(ctx, 5.2 * u, WARN_DROP_HI, 2.4 * u);

        // Shrinking target ring converging from outer rim to center (`r -> center`)
        const curR = Math.max(crossArm * 0.55, r * (1 - t));
        if (curR < r - 1.5 * u) {
            ctx.beginPath();
            if (w.clipOffset >= 0) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, curR, false);
            else ctx.arc(w.x, w.y, curR, 0, PI2, false);
            strokeDouble(ctx, 5.0 * u, WARN_DROP_HI, 2.4 * u);
        }

        // Solid red outer hitbox boundary
        ctx.beginPath();
        if (w.clipOffset >= 0) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, r, false);
        else ctx.arc(w.x, w.y, r, 0, PI2, false);
        strokeDouble(ctx, darkW, WARN_SKILL, coreW);
        return;
    }

    ctx.lineCap = "round";
    ctx.lineJoin = w.shape === WARN_SHAPE_LANE ? "miter" : "round";

    if (w.shape === WARN_SHAPE_CIRCLE) {
        if (t > 0.02 && t < 0.99) {
            const cur = w.length * t;
            ctx.beginPath();
            if (w.clipOffset >= 0) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, cur, false);
            else ctx.arc(w.x, w.y, cur, 0, PI2, false);
            ctx.strokeStyle = WARN_SKILL;
            ctx.lineWidth = 2.0 * u;
            ctx.stroke();
        }
        ctx.beginPath();
        if (w.clipOffset >= 0) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, w.length, false);
        else ctx.arc(w.x, w.y, w.length, 0, PI2, false);
        strokeDouble(ctx, darkW, WARN_SKILL, coreW);
    } else if (w.shape === WARN_SHAPE_BAND) {
        const inner = w.length * w.innerRatio;
        if (t > 0.02 && t < 0.99) {
            const cur = inner + (w.length - inner) * t;
            ctx.beginPath();
            if (w.clipOffset >= 0) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, cur, false);
            else ctx.arc(w.x, w.y, cur, 0, PI2, false);
            ctx.strokeStyle = WARN_SKILL;
            ctx.lineWidth = 2.0 * u;
            ctx.stroke();
        }
        ctx.beginPath();
        if (w.clipOffset >= 0) {
            traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, w.length, false);
            if (inner > 0.5) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, inner, true);
        } else {
            ctx.arc(w.x, w.y, w.length, 0, PI2, false);
            if (inner > 0.5) {
                ctx.moveTo(w.x + inner, w.y);
                ctx.arc(w.x, w.y, inner, 0, PI2, true);
            }
        }
        strokeDouble(ctx, darkW, WARN_SKILL, coreW);
    } else if (w.shape === WARN_SHAPE_SECTOR) {
        if (t > 0.02 && t < 0.99) {
            const cur = w.length * t;
            ctx.beginPath();
            if (w.clipOffset >= 0) traceClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, cur, true);
            else ctx.arc(w.x, w.y, cur, w.angle - w.halfAngle, w.angle + w.halfAngle, false);
            ctx.strokeStyle = WARN_SKILL;
            ctx.lineWidth = 2.0 * u;
            ctx.stroke();
        }
        ctx.beginPath();
        if (w.clipOffset >= 0) traceClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, w.length, false);
        else {
            ctx.moveTo(w.x, w.y);
            ctx.arc(w.x, w.y, w.length, w.angle - w.halfAngle, w.angle + w.halfAngle, false);
            ctx.closePath();
        }
        strokeDouble(ctx, darkW, WARN_SKILL, coreW);
    } else if (w.shape === WARN_SHAPE_LANE) {
        const halfW = w.width * 0.5;
        const cos = Math.cos(w.angle), sin = Math.sin(w.angle);
        const nx = -sin, ny = cos;

        // Bright centerline distinguishing linear skills (laser, lance, flame jet) from arrowed charges; NO arrows.
        const lineDarkW = Math.min(w.width * 0.22, 5.0 * u);
        const lineCoreW = lineDarkW * 0.48;
        ctx.lineCap = "butt";
        ctx.beginPath();
        ctx.moveTo(w.x, w.y);
        ctx.lineTo(w.x + cos * w.length, w.y + sin * w.length);
        strokeDouble(ctx, lineDarkW, WARN_SKILL_HI, lineCoreW);

        // Progress bar across lane width
        if (t > 0.02 && t < 0.99) {
            const fx = w.x + cos * (w.length * t);
            const fy = w.y + sin * (w.length * t);
            ctx.beginPath();
            ctx.moveTo(fx - nx * halfW, fy - ny * halfW);
            ctx.lineTo(fx + nx * halfW, fy + ny * halfW);
            ctx.strokeStyle = WARN_SKILL;
            ctx.lineWidth = 2.2 * u;
            ctx.stroke();
        }

        // Sharp rectangular solid red border
        ctx.beginPath();
        traceRectWorld(ctx, w.x, w.y, w.angle, w.length, halfW);
        strokeDouble(ctx, darkW, WARN_SKILL, coreW);
    }
}

/** Draws Charge orange `#ff8f1f` solid border + bold forward chevrons + progress front. */
function drawChargeDetail(ctx: CanvasRenderingContext2D, w: BatchedWarning, u: number, now: number, calm: boolean): void {
    const darkW = w.width > 0 ? Math.min(w.width * 0.34, 6.6 * u) : 6.6 * u;
    const coreW = darkW * 0.48;
    const t = w.hasProgress ? clamp01(w.age) : 0;

    if (w.shape === WARN_SHAPE_CURVE && w.curvePath) {
        const path = w.curvePath;
        const offX = w.x - w.curveOriginX;
        const offY = w.y - w.curveOriginY;
        const halfW = w.width * 0.5;

        // Bold forward chevrons following the curved track centerline
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        const wing = Math.min(halfW * 0.52, 24 * u);
        const depth = wing * 0.85;
        const chevDarkW = Math.min(w.width * 0.2, 8.2 * u);
        const chevCoreW = chevDarkW * 0.48;
        const step = Math.max(4, Math.floor(path.length / 8));
        const phase = calm ? Math.floor(step * 0.5) : Math.floor((now * 0.008) % step);
        for (let i = Math.max(1, phase); i < path.length - 1; i += step) {
            const pA = path[i - 1], pB = path[i + 1];
            const mx = (path[i].inner.x + path[i].outer.x) * 0.5 + offX;
            const my = (path[i].inner.y + path[i].outer.y) * 0.5 + offY;
            const tx = ((pB.inner.x + pB.outer.x) - (pA.inner.x + pA.outer.x)) * 0.5;
            const ty = ((pB.inner.y + pB.outer.y) - (pA.inner.y + pA.outer.y)) * 0.5;
            const len = Math.hypot(tx, ty);
            if (len > 1e-4) {
                drawChevronWorld(ctx, mx, my, tx / len, ty / len, wing, depth, chevDarkW, WARN_CHARGE_HI, chevCoreW);
            }
        }

        // Solid orange outer curve border
        ctx.beginPath();
        traceCurveWorld(ctx, path, path.length - 1, offX, offY);
        strokeDouble(ctx, darkW, WARN_CHARGE, coreW);
        return;
    }

    const halfW = w.width * 0.5;
    const cos = Math.cos(w.angle), sin = Math.sin(w.angle);
    const nx = -sin, ny = cos;

    // Progress front chord strictly inside capsule width
    if (t > 0.02 && t < 0.99) {
        const leftEdge = w.segStart - halfW;
        const total = (w.segEnd + halfW) - leftEdge;
        const xCut = leftEdge + total * t;
        let chordHalf = halfW;
        if (xCut < w.segStart) {
            const dx = w.segStart - xCut;
            chordHalf = dx < halfW ? Math.sqrt(halfW * halfW - dx * dx) : 0;
        } else if (xCut > w.segEnd) {
            const dx = xCut - w.segEnd;
            chordHalf = dx < halfW ? Math.sqrt(halfW * halfW - dx * dx) : 0;
        }
        if (chordHalf > 2) {
            const fx = w.x + cos * xCut, fy = w.y + sin * xCut;
            ctx.lineCap = "butt";
            ctx.beginPath();
            ctx.moveTo(fx - nx * chordHalf, fy - ny * chordHalf);
            ctx.lineTo(fx + nx * chordHalf, fy + ny * chordHalf);
            ctx.strokeStyle = WARN_CHARGE;
            ctx.lineWidth = 2.4 * u;
            ctx.stroke();
        }
    }

    // Bold forward chevrons (`>>>`) along the charge corridor (static under reduced motion)
    const span = w.segEnd - w.segStart;
    if (span > 16) {
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        const wing = Math.max(4 * u, Math.min(halfW - darkW * 0.75, halfW * 0.54, 24 * u));
        const depth = Math.min(wing * 0.92, span * 0.45);
        const chevDarkW = Math.min(w.width * 0.22, 8.4 * u);
        const chevCoreW = chevDarkW * 0.5;
        const step = Math.max(85, Math.min(185, w.width * 1.25));
        const margin = Math.max(depth * 0.65, 16);
        if (span < step * 1.15) {
            const mid = (w.segStart + w.segEnd) * 0.5;
            drawChevronWorld(ctx, w.x + cos * mid, w.y + sin * mid, cos, sin, wing, depth, chevDarkW, WARN_CHARGE_HI, chevCoreW);
        } else {
            const shift = calm ? step * 0.5 : (now * 0.22) % step;
            for (let d = w.segStart + shift; d <= w.segEnd - margin * 0.3; d += step) {
                if (d < w.segStart + margin * 0.3) continue;
                drawChevronWorld(ctx, w.x + cos * d, w.y + sin * d, cos, sin, wing, depth, chevDarkW, WARN_CHARGE_HI, chevCoreW);
            }
        }
    }

    // Solid orange rounded capsule outer boundary
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    traceCapsuleWorld(ctx, w.x, w.y, w.angle, w.segStart, w.segEnd, halfW);
    strokeDouble(ctx, darkW, WARN_CHARGE, coreW);
}

function drawItemDetail(
    ctx: CanvasRenderingContext2D,
    w: BatchedWarning,
    rayBuf: Float32Array,
    u: number,
    now: number,
    calm: boolean,
    baseAlpha: number
): void {
    if (w.category === WARN_CAT_SHOT) {
        if (w.sub === WARN_SUB_SECTOR_OUTLINE) drawSectorOutlineDetail(ctx, w, rayBuf, u);
        else drawShotDetail(ctx, w, u, now, calm, baseAlpha);
    } else if (w.category === WARN_CAT_SPAWN) {
        drawSpawnOrNeutralDetail(ctx, w, rayBuf, u, baseAlpha);
    } else if (w.category === WARN_CAT_CONTROL) {
        drawControlDetail(ctx, w, rayBuf, u);
    } else if (w.category === WARN_CAT_SKILL) {
        drawSkillDetail(ctx, w, rayBuf, u);
    } else {
        drawChargeDetail(ctx, w, u, now, calm);
    }
}

const BASE_FILL_STYLES: readonly string[] = [FILL_CONTROL_BASE, "", FILL_SKILL_BASE, FILL_CHARGE_BASE, ""];
const PROG_FILL_STYLES: readonly string[] = [FILL_CONTROL_PROG, "", FILL_SKILL_PROG, FILL_CHARGE_PROG, ""];

/**
 * Reusable zero-GC warning batcher.
 * Collects all unified 6-category warnings and delegated specialized/live marks for a frame,
 * renders non-stacking merged fills per (category, threatTier), and preserves strict bottom-to-top layering:
 * underlay live fields -> Control -> Spawn/Ring -> Skill/Drop -> Charge -> Shot -> overlay safe zones & live attacks.
 */
export class WarningBatch<TSpecial = unknown> {
    private readonly pool: BatchedWarning[] = [];
    private used = 0;
    private readonly buckets: BatchedWarning[][] = Array.from({ length: WARN_CAT_COUNT * 2 }, () => []);

    private readonly specialPool: SpecialEntry<TSpecial>[] = [];
    private specialUsed = 0;
    public readonly underlay: SpecialEntry<TSpecial>[] = [];
    public readonly overlay: SpecialEntry<TSpecial>[] = [];
    private readonly specialBuckets: SpecialEntry<TSpecial>[][] = Array.from({ length: WARN_CAT_COUNT * 2 }, () => []);

    private rayBuf = new Float32Array(CIRCLE_CLIP_STEPS * 16);
    private rayUsed = 0;

    // Self-player threat test state for the active frame
    private hasSelf = false;
    private selfX = 0;
    private selfY = 0;
    private padR = 0;

    public begin(hasSelf: boolean, selfX: number, selfY: number, selfRadius: number): void {
        this.used = 0;
        this.specialUsed = 0;
        this.rayUsed = 0;
        this.hasSelf = hasSelf;
        this.selfX = selfX;
        this.selfY = selfY;
        this.padR = selfRadius + WARN_THREAT_MARGIN;
        this.underlay.length = 0;
        this.overlay.length = 0;
        for (let i = 0; i < this.buckets.length; i++) {
            this.buckets[i].length = 0;
            this.specialBuckets[i].length = 0;
        }
    }

    private allocItem(): BatchedWarning {
        if (this.used < this.pool.length) return this.pool[this.used++];
        const item: BatchedWarning = {
            category: WARN_CAT_SKILL,
            shape: WARN_SHAPE_CIRCLE,
            sub: WARN_SUB_PLAIN,
            x: 0,
            y: 0,
            angle: 0,
            length: 0,
            width: 0,
            halfAngle: 0,
            innerRatio: 0,
            segStart: 0,
            segEnd: 0,
            age: 0,
            hasProgress: false,
            threat: true,
            clipOffset: -1,
            clipSteps: 0,
            curvePath: null,
            curveOriginX: 0,
            curveOriginY: 0,
        };
        this.pool.push(item);
        this.used++;
        return item;
    }

    private allocSpecial(item: TSpecial): SpecialEntry<TSpecial> {
        if (this.specialUsed < this.specialPool.length) {
            const entry = this.specialPool[this.specialUsed++];
            entry.item = item;
            return entry;
        }
        const entry: SpecialEntry<TSpecial> = {
            item,
            category: WARN_CAT_SKILL,
            threat: true,
            rotated: false,
            wallClip: false,
            clipRadius: 0,
        };
        this.specialPool.push(entry);
        this.specialUsed++;
        return entry;
    }

    private allocRays(count: number): number {
        const needed = this.rayUsed + count;
        if (needed > this.rayBuf.length) {
            let nextLen = this.rayBuf.length * 2;
            while (nextLen < needed) nextLen *= 2;
            const grown = new Float32Array(nextLen);
            grown.set(this.rayBuf);
            this.rayBuf = grown;
        }
        const off = this.rayUsed;
        this.rayUsed = needed;
        return off;
    }

    private recordCircleClip(x: number, y: number, radius: number, rayClip: RayClipFn): number {
        const off = this.allocRays(CIRCLE_CLIP_STEPS);
        const buf = this.rayBuf;
        for (let i = 0; i < CIRCLE_CLIP_STEPS; i++) {
            buf[off + i] = rayClip(x, y, (i * PI2) / CIRCLE_CLIP_STEPS, radius);
        }
        return off;
    }

    private recordSectorClip(x: number, y: number, angle: number, half: number, radius: number, rayClip: RayClipFn): number {
        const off = this.allocRays(SECTOR_CLIP_STEPS + 1);
        const buf = this.rayBuf;
        const start = angle - half;
        const step = (half * 2) / SECTOR_CLIP_STEPS;
        for (let i = 0; i <= SECTOR_CLIP_STEPS; i++) {
            buf[off + i] = rayClip(x, y, start + step * i, radius);
        }
        return off;
    }

    private testThreat(w: BatchedWarning): boolean {
        if (!this.hasSelf) return true;
        const px = this.selfX, py = this.selfY, padR = this.padR;
        if (w.shape === WARN_SHAPE_CIRCLE || w.shape === WARN_SHAPE_RING) {
            return intersectsCircle(px, py, padR, w.x, w.y, w.length);
        }
        if (w.shape === WARN_SHAPE_BAND) {
            return intersectsBand(px, py, padR, w.x, w.y, w.length * w.innerRatio, w.length);
        }
        if (w.shape === WARN_SHAPE_SECTOR) {
            return intersectsSector(px, py, padR, w.x, w.y, w.angle, w.length, w.halfAngle);
        }
        if (w.shape === WARN_SHAPE_LANE) {
            return intersectsLane(px, py, padR, w.x, w.y, w.angle, w.length, w.width * 0.5);
        }
        if (w.shape === WARN_SHAPE_DASH) {
            return intersectsCapsule(px, py, padR, w.x, w.y, w.angle, w.segStart, w.segEnd, w.width * 0.5);
        }
        if (w.shape === WARN_SHAPE_SHOT) {
            return intersectsCapsule(px, py, padR, w.x, w.y, w.angle, 0, w.length, w.width * 0.5);
        }
        if (w.shape === WARN_SHAPE_CURVE && w.curvePath) {
            return intersectsCurve(px, py, padR, w.curvePath, w.width * 0.5, w.x - w.curveOriginX, w.y - w.curveOriginY);
        }
        return true;
    }

    private testSpecialThreat(
        c: PitClassification,
        x: number,
        y: number,
        angle: number,
        length: number
    ): boolean {
        if (!this.hasSelf || !c.dimmable) return true;
        const px = this.selfX, py = this.selfY, padR = this.padR;
        if (c.shape === WARN_SHAPE_SECTOR) return intersectsSector(px, py, padR, x, y, angle, length, c.halfAngle);
        if (c.shape === WARN_SHAPE_LANE) return intersectsLane(px, py, padR, x, y, angle, length, c.width * 0.5);
        if (c.shape === WARN_SHAPE_DASH) return intersectsCapsule(px, py, padR, x, y, angle, 0, length, c.width * 0.5);
        return intersectsCircle(px, py, padR, x, y, length);
    }

    /** Enqueues a `ground:pit:*` entity into either the unified batch or delegated special buckets. */
    public addPitMark(
        item: TSpecial,
        name: string,
        x: number,
        y: number,
        angle: number,
        length: number,
        age: number,
        needWallClip: boolean,
        rayClip: RayClipFn | null,
        specialClipRadius: number
    ): boolean {
        if (!parsePitMark(name, SCRATCH_MARK)) return false;
        if (!classifyPitMark(SCRATCH_MARK, SCRATCH_CLASS)) return false;
        const c = SCRATCH_CLASS;

        if (c.mode === 2) {
            const entry = this.allocSpecial(item);
            entry.category = c.category;
            entry.threat = true;
            entry.rotated = c.rotated;
            entry.wallClip = c.wallClip && needWallClip;
            entry.clipRadius = specialClipRadius;
            this.underlay.push(entry);
            return true;
        }
        if (c.mode === 3) {
            const entry = this.allocSpecial(item);
            entry.category = c.category;
            entry.threat = true;
            entry.rotated = c.rotated;
            entry.wallClip = c.wallClip && needWallClip;
            entry.clipRadius = specialClipRadius;
            this.overlay.push(entry);
            return true;
        }
        if (c.mode === 1) {
            const entry = this.allocSpecial(item);
            entry.category = c.category;
            entry.threat = this.testSpecialThreat(c, x, y, angle, length);
            entry.rotated = c.rotated;
            entry.wallClip = c.wallClip && needWallClip;
            entry.clipRadius = specialClipRadius;
            this.specialBuckets[c.category * 2 + (entry.threat ? 1 : 0)].push(entry);
            return true;
        }

        // Unified 6-category primitive (mode 0)
        const w = this.allocItem();
        w.category = c.category;
        w.shape = c.shape;
        w.sub = c.sub;
        w.x = x;
        w.y = y;
        w.angle = angle;
        w.length = length;
        w.width = c.width;
        w.halfAngle = c.halfAngle;
        w.innerRatio = c.innerRatio;
        w.segStart = 0;
        w.segEnd = length;
        w.age = age;
        w.hasProgress = true;
        w.clipOffset = -1;
        w.clipSteps = 0;
        w.curvePath = null;
        w.curveOriginX = 0;
        w.curveOriginY = 0;

        if (c.shape === WARN_SHAPE_CURVE) {
            const cx = SCRATCH_MARK.w;
            const cy = Number(SCRATCH_MARK.p4);
            const path = getCurvePath(name, cx, cy, c.width);
            if (!path) {
                this.used--;
                return true;
            }
            w.curvePath = path;
            w.curveOriginX = cx;
            w.curveOriginY = cy;
        } else if (c.wallClip && needWallClip && rayClip && length > 1) {
            if (c.shape === WARN_SHAPE_SECTOR) {
                w.clipOffset = this.recordSectorClip(x, y, angle, c.halfAngle, length, rayClip);
                w.clipSteps = SECTOR_CLIP_STEPS;
            } else {
                w.clipOffset = this.recordCircleClip(x, y, length, rayClip);
                w.clipSteps = CIRCLE_CLIP_STEPS;
            }
        }

        w.threat = this.testThreat(w);
        this.buckets[w.category * 2 + (w.threat ? 1 : 0)].push(w);
        return true;
    }

    /** Enqueues a unified warning generated from a mob action (`charge`, `leap`, `port`, `starboard`, `sector`, `snare`, `ice`, `snap`, `bite`, `burst`, `fuse`). */
    public addActionWarning(
        category: WarningCategory,
        shape: number,
        sub: number,
        x: number,
        y: number,
        angle: number,
        length: number,
        width: number,
        halfAngle: number,
        segStart: number,
        segEnd: number,
        needWallClip: boolean,
        rayClip: RayClipFn | null
    ): void {
        const w = this.allocItem();
        w.category = category;
        w.shape = shape;
        w.sub = sub;
        w.x = x;
        w.y = y;
        w.angle = angle;
        w.length = length;
        w.width = width;
        w.halfAngle = halfAngle;
        w.innerRatio = 0;
        w.segStart = segStart;
        w.segEnd = segEnd;
        w.age = 0;
        w.hasProgress = false;
        w.clipOffset = -1;
        w.clipSteps = 0;
        w.curvePath = null;
        w.curveOriginX = 0;
        w.curveOriginY = 0;

        if (needWallClip && rayClip && length > 1) {
            if (shape === WARN_SHAPE_SECTOR) {
                w.clipOffset = this.recordSectorClip(x, y, angle, halfAngle, length, rayClip);
                w.clipSteps = SECTOR_CLIP_STEPS;
            } else if (shape === WARN_SHAPE_CIRCLE) {
                w.clipOffset = this.recordCircleClip(x, y, length, rayClip);
                w.clipSteps = CIRCLE_CLIP_STEPS;
            }
        }

        w.threat = this.testThreat(w);
        this.buckets[w.category * 2 + (w.threat ? 1 : 0)].push(w);
    }

    public get hasAny(): boolean {
        return this.used > 0 || this.specialUsed > 0;
    }

    /**
     * Renders all queued warnings in strict bottom-to-top layer order with non-stacking merged fills.
     * `ctx` is set to world space `(scale, originX, originY)` for unified primitives; `drawSpecial` handles delegated marks.
     */
    public render(
        ctx: CanvasRenderingContext2D,
        scale: number,
        originX: number,
        originY: number,
        dpr: number,
        now: number,
        calm: boolean,
        drawSpecial: (entry: SpecialEntry<TSpecial>, alpha: number) => void
    ): void {
        if (this.used === 0 && this.specialUsed === 0) return;

        // 1. Underlay live fields (100% opacity, beneath upcoming attack warnings)
        for (let i = 0; i < this.underlay.length; i++) {
            drawSpecial(this.underlay[i], 1);
        }

        const worldScale = scale * dpr;
        const u = warnUnit(scale);
        const rayBuf = this.rayBuf;

        // 2. Five warning categories bottom-to-top; within each category, dimmed (45%) below threatening (100%)
        for (let cat = 0; cat < WARN_CAT_COUNT; cat++) {
            const baseStyle = BASE_FILL_STYLES[cat];
            const progStyle = PROG_FILL_STYLES[cat];
            for (let tier = 0; tier < 2; tier++) {
                const idx = cat * 2 + tier;
                const items = this.buckets[idx];
                const specials = this.specialBuckets[idx];
                if (items.length === 0 && specials.length === 0) continue;

                const alpha = tier === 0 ? WARN_DIM_ALPHA : 1;

                if (items.length > 0) {
                    ctx.save();
                    ctx.setTransform(worldScale, 0, 0, worldScale, originX, originY);
                    ctx.globalAlpha = alpha;

                    // Merged non-stacking base fill (single nonzero fill call for the whole tier)
                    if (baseStyle.length > 0) {
                        ctx.beginPath();
                        for (let i = 0; i < items.length; i++) addBaseFillPath(ctx, items[i], rayBuf);
                        ctx.fillStyle = baseStyle;
                        ctx.fill("nonzero");
                    }

                    // Merged non-stacking progress fill (single nonzero fill call for the whole tier)
                    if (progStyle.length > 0) {
                        ctx.beginPath();
                        for (let i = 0; i < items.length; i++) addProgressFillPath(ctx, items[i], rayBuf);
                        ctx.fillStyle = progStyle;
                        ctx.fill("nonzero");
                    }

                    // Individual borders & shape-distinguishing interior cues
                    for (let i = 0; i < items.length; i++) {
                        drawItemDetail(ctx, items[i], rayBuf, u, now, calm, alpha);
                    }
                    ctx.restore();
                }

                // Specialized warnings belonging to this category & threat tier
                for (let i = 0; i < specials.length; i++) {
                    drawSpecial(specials[i], alpha);
                }
            }
        }

        // 3. Overlay safe sanctuaries (`circle:cool`, `circle:light`) & live lethal attacks (100% opacity)
        for (let i = 0; i < this.overlay.length; i++) {
            drawSpecial(this.overlay[i], 1);
        }
    }
}

// Reusable scratch item for single-mark `drawPitWarning` fallback (zero per-call allocation)
const SINGLE_ITEM: BatchedWarning = {
    category: WARN_CAT_SKILL,
    shape: WARN_SHAPE_CIRCLE,
    sub: WARN_SUB_PLAIN,
    x: 0,
    y: 0,
    angle: 0,
    length: 0,
    width: 0,
    halfAngle: 0,
    innerRatio: 0,
    segStart: 0,
    segEnd: 0,
    age: 0,
    hasProgress: true,
    threat: true,
    clipOffset: -1,
    clipSteps: 0,
    curvePath: null,
    curveOriginX: 0,
    curveOriginY: 0,
};
const EMPTY_RAYS = new Float32Array(0);

/**
 * Draws a single unified 6-category warning in local coordinates (origin 0,0 facing +x).
 * Used when `drawPitWarning` is called directly outside `WorldRenderer`'s batched pipeline.
 */
export function drawSingleAttackWarning(
    ctx: CanvasRenderingContext2D,
    name: string,
    length: number,
    age: number,
    now = 0,
    calm = false,
    scale = 0.38
): boolean {
    if (!parsePitMark(name, SCRATCH_MARK)) return false;
    if (!classifyPitMark(SCRATCH_MARK, SCRATCH_CLASS)) return false;
    const c = SCRATCH_CLASS;
    if (c.mode !== 0) return false;

    const w = SINGLE_ITEM;
    w.category = c.category;
    w.shape = c.shape;
    w.sub = c.sub;
    w.x = 0;
    w.y = 0;
    w.angle = 0;
    w.length = length;
    w.width = c.width;
    w.halfAngle = c.halfAngle;
    w.innerRatio = c.innerRatio;
    w.segStart = 0;
    w.segEnd = length;
    w.age = age;
    w.hasProgress = true;
    w.clipOffset = -1;
    w.clipSteps = 0;
    w.curvePath = null;
    w.curveOriginX = 0;
    w.curveOriginY = 0;

    if (c.shape === WARN_SHAPE_CURVE) {
        const cx = SCRATCH_MARK.w;
        const cy = Number(SCRATCH_MARK.p4);
        const path = getCurvePath(name, cx, cy, c.width);
        if (!path) return true;
        w.curvePath = path;
        w.curveOriginX = cx;
        w.curveOriginY = cy;
    }

    const baseAlpha = ctx.globalAlpha;
    const u = warnUnit(scale);
    const baseStyle = BASE_FILL_STYLES[w.category];
    const progStyle = PROG_FILL_STYLES[w.category];

    ctx.save();
    if (baseStyle.length > 0) {
        ctx.beginPath();
        addBaseFillPath(ctx, w, EMPTY_RAYS);
        ctx.fillStyle = baseStyle;
        ctx.fill("nonzero");
    }
    if (progStyle.length > 0) {
        ctx.beginPath();
        addProgressFillPath(ctx, w, EMPTY_RAYS);
        ctx.fillStyle = progStyle;
        ctx.fill("nonzero");
    }
    drawItemDetail(ctx, w, EMPTY_RAYS, u, now, calm, baseAlpha);
    ctx.restore();
    return true;
}
