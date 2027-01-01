import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { raceLane, type TrackSection } from "../../../shared/src/raceTrack";
import { zoneMap } from "../../../shared/src/zoneMap";

const PI = Math.PI;
const PI2 = PI * 2;
const HALF_PI = PI * 0.5;

// Quiet diep-style flat palette: lower saturation/brightness than entities, same-hue x0.81 stroke.
export const WARN_SHOT_FILL = "#e8ebee";
export const WARN_SHOT_STROKE = "#727272";
export const WARN_NEUTRAL_LINE = "#868d96";
export const WARN_CHARGE = "#eb9342";
export const WARN_CHARGE_STROKE = "#be7735";
export const WARN_SKILL = "#e6585d";
export const WARN_SKILL_STROKE = "#ba474b";
export const WARN_CONTROL = "#52b0e0";
export const WARN_CONTROL_STROKE = "#428fb5";

const FILL_CONTROL_BASE = "rgba(82, 176, 224, 0.17)";
const FILL_CONTROL_PROG = "rgba(82, 176, 224, 0.22)";
const FILL_SPAWN_BASE = "rgba(232, 235, 238, 0.36)";
const FILL_SKILL_BASE = "rgba(230, 88, 93, 0.18)";
const FILL_SKILL_PROG = "rgba(230, 88, 93, 0.26)";
const FILL_CHARGE_BASE = "rgba(235, 147, 66, 0.22)";
const FILL_CHARGE_PROG = "rgba(235, 147, 66, 0.30)";

const FILL_SHOT_STUB_BASE = "rgba(232, 235, 238, 0.30)";
const FILL_SHOT_STUB_PROG = "rgba(232, 235, 238, 0.38)";
const FILL_SHOT_SECTOR = "rgba(232, 235, 238, 0.14)";
const SHOT_FULL_BASE_FILLS: readonly string[] = [
    "rgba(232, 235, 238, 0.24)",
    "rgba(232, 235, 238, 0.16)",
    "rgba(232, 235, 238, 0.10)",
    "rgba(232, 235, 238, 0.05)",
];
const SHOT_FULL_PROG_FILLS: readonly string[] = [
    "rgba(232, 235, 238, 0.30)",
    "rgba(232, 235, 238, 0.20)",
    "rgba(232, 235, 238, 0.12)",
    "rgba(232, 235, 238, 0.06)",
];
const SHOT_FULL_STROKE_ALPHAS: readonly number[] = [0.64, 0.44, 0.28, 0.16];
const AIM_LINE_ALPHAS: readonly number[] = [0.85, 0.56, 0.34, 0.18];

/** Dimmed opacity for warnings that do not intersect the player's hull (+40 margin). */
export const WARN_DIM_ALPHA = 0.45;
/** Margin added to the player's hull radius when testing warning threat overlap. */
export const WARN_THREAT_MARGIN = 40;
/** Distance from shot start before full-path barrage strips step down in opacity. */
const SHOT_FULL_DIST = 500;
/** Minimum visual length of a short muzzle shot stub in world units. */
const SHOT_STUB_MIN_LEN = 140;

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
export const WARN_SUB_SHOT_FULL = 7;
export const WARN_SUB_AIM = 8;

const CIRCLE_CLIP_STEPS = 96;
const SECTOR_CLIP_STEPS = 48;
const CIRCLE_COS = new Float32Array(CIRCLE_CLIP_STEPS);
const CIRCLE_SIN = new Float32Array(CIRCLE_CLIP_STEPS);
for (let i = 0; i < CIRCLE_CLIP_STEPS; i++) {
    const a = (i * PI2) / CIRCLE_CLIP_STEPS;
    CIRCLE_COS[i] = Math.cos(a);
    CIRCLE_SIN[i] = Math.sin(a);
}

const curveCache = new Map<string, TrackSection[]>();

function clamp01(v: number): number {
    return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/** Single-stroke warning width in world units (~5 world units, never thinner than 1.8 CSS px). */
export function warnStrokeWidth(scale: number): number {
    const minWorld = 1.8 / Math.max(0.12, scale);
    return minWorld > 5 ? minWorld : 5;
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
    // 5a. Barrage / Shot (`shot:<w>` short stub, `shot:<w>:full` full path, `aim`, `follow`)
    if (kind === "shot" || kind === "aim" || kind === "follow") {
        out.category = WARN_CAT_SHOT;
        out.shape = WARN_SHAPE_SHOT;
        out.sub =
            kind === "follow" ? WARN_SUB_FOLLOW :
            kind === "aim" ? WARN_SUB_AIM :
            p4 === "full" ? WARN_SUB_SHOT_FULL :
            WARN_SUB_PLAIN;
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

    // 5g. Neutral untagged ring / target-lock call (neutral light-gray thin circle)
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
    ccw: boolean,
    rayInset = 0
): void {
    if (ccw) {
        const last = steps - 1;
        const r0 = rayBuf[offset + last] - rayInset;
        const d0 = r0 < maxR ? (r0 > 1 ? r0 : 1) : maxR;
        ctx.moveTo(cx + d0 * CIRCLE_COS[last], cy + d0 * CIRCLE_SIN[last]);
        for (let i = last - 1; i >= 0; i--) {
            const ri = rayBuf[offset + i] - rayInset;
            const d = ri < maxR ? (ri > 1 ? ri : 1) : maxR;
            ctx.lineTo(cx + d * CIRCLE_COS[i], cy + d * CIRCLE_SIN[i]);
        }
    } else {
        const r0 = rayBuf[offset] - rayInset;
        const d0 = r0 < maxR ? (r0 > 1 ? r0 : 1) : maxR;
        ctx.moveTo(cx + d0 * CIRCLE_COS[0], cy + d0 * CIRCLE_SIN[0]);
        for (let i = 1; i < steps; i++) {
            const ri = rayBuf[offset + i] - rayInset;
            const d = ri < maxR ? (ri > 1 ? ri : 1) : maxR;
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
    maxR: number
): void {
    const start = angle - half;
    const step = (half * 2) / steps;
    ctx.moveTo(cx, cy);
    for (let i = 0; i <= steps; i++) {
        const a = start + step * i;
        const d = rayBuf[offset + i] < maxR ? rayBuf[offset + i] : maxR;
        ctx.lineTo(cx + d * Math.cos(a), cy + d * Math.sin(a));
    }
    ctx.closePath();
}

function traceInsetClippedSector(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    angle: number,
    half: number,
    rayBuf: Float32Array,
    offset: number,
    steps: number,
    rIn: number,
    apexDist: number,
    delta: number,
    inset: number
): void {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const start = angle - half;
    const step = (half * 2) / steps;
    const aMin = angle - delta;
    const aMax = angle + delta;
    ctx.moveTo(cx + cos * apexDist, cy + sin * apexDist);
    for (let i = 0; i <= steps; i++) {
        const a = start + step * i;
        if (a < aMin - 1e-4 || a > aMax + 1e-4) continue;
        const ri = rayBuf[offset + i] - inset;
        const d = ri < rIn ? (ri > apexDist ? ri : apexDist) : rIn;
        ctx.lineTo(cx + d * Math.cos(a), cy + d * Math.sin(a));
    }
    ctx.closePath();
}

function traceRectWorld(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    angle: number,
    length: number,
    halfW: number,
    startDist = 0
): void {
    if (length <= 0.5 || halfW <= 0.5) return;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const nx = -sin * halfW, ny = cos * halfW;
    const sx = cx + cos * startDist, sy = cy + sin * startDist;
    const ex = sx + cos * length, ey = sy + sin * length;
    ctx.moveTo(sx - nx, sy - ny);
    ctx.lineTo(ex - nx, ey - ny);
    ctx.lineTo(ex + nx, ey + ny);
    ctx.lineTo(sx + nx, sy + ny);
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
    if (segEnd <= segStart + 0.25) {
        ctx.moveTo(sx + halfW, sy);
        ctx.arc(sx, sy, halfW, 0, PI2, false);
        return;
    }
    const ex = cx + cos * segEnd, ey = cy + sin * segEnd;
    ctx.moveTo(ex + halfW * Math.cos(angle - HALF_PI), ey + halfW * Math.sin(angle - HALF_PI));
    ctx.arc(ex, ey, halfW, angle - HALF_PI, angle + HALF_PI, false);
    ctx.arc(sx, sy, halfW, angle + HALF_PI, angle + PI + HALF_PI, false);
    ctx.closePath();
}

/** CW slice `[s0..s1]` of a capsule with optional rounded ends for seam-free stepped fading. */
function traceBandSlice(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    angle: number,
    halfW: number,
    s0: number,
    s1: number,
    capLeft: boolean,
    capRight: boolean
): void {
    if (halfW <= 0.5) return;
    if (capLeft && capRight) {
        traceCapsuleWorld(ctx, cx, cy, angle, s0, s1, halfW);
        return;
    }
    if (s1 <= s0 + 0.25 && !capLeft && !capRight) return;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const nx = -sin * halfW, ny = cos * halfW;
    const ax = cx + cos * s0, ay = cy + sin * s0;
    const bx = cx + cos * s1, by = cy + sin * s1;
    // Top edge (-n) from s0 to s1, right end, bottom edge (+n) from s1 to s0, left end (all CW in Y-down)
    ctx.moveTo(ax - nx, ay - ny);
    ctx.lineTo(bx - nx, by - ny);
    if (capRight) ctx.arc(bx, by, halfW, angle - HALF_PI, angle + HALF_PI, false);
    else ctx.lineTo(bx + nx, by + ny);
    ctx.lineTo(ax + nx, ay + ny);
    if (capLeft) ctx.arc(ax, ay, halfW, angle + HALF_PI, angle + PI + HALF_PI, false);
    ctx.closePath();
}

/** Outer silhouette edges only (omits interior cut joints so stepped bands never show crossbars). */
function strokeBandSliceOutline(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    angle: number,
    halfW: number,
    s0: number,
    s1: number,
    capLeft: boolean,
    capRight: boolean
): void {
    if (halfW <= 0.5) return;
    ctx.beginPath();
    if (capLeft && capRight) {
        traceCapsuleWorld(ctx, cx, cy, angle, s0, s1, halfW);
        ctx.stroke();
        return;
    }
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const nx = -sin * halfW, ny = cos * halfW;
    const ax = cx + cos * s0, ay = cy + sin * s0;
    const bx = cx + cos * s1, by = cy + sin * s1;
    if (capLeft) {
        ctx.moveTo(bx + nx, by + ny);
        ctx.lineTo(ax + nx, ay + ny);
        ctx.arc(ax, ay, halfW, angle + HALF_PI, angle + PI + HALF_PI, false);
        ctx.lineTo(bx - nx, by - ny);
    } else if (capRight) {
        ctx.moveTo(ax - nx, ay - ny);
        ctx.lineTo(bx - nx, by - ny);
        ctx.arc(bx, by, halfW, angle - HALF_PI, angle + HALF_PI, false);
        ctx.lineTo(ax + nx, ay + ny);
    } else {
        ctx.moveTo(ax - nx, ay - ny);
        ctx.lineTo(bx - nx, by - ny);
        ctx.moveTo(ax + nx, ay + ny);
        ctx.lineTo(bx + nx, by + ny);
    }
    ctx.stroke();
}

/** CW curved track with full body-width semicircular caps at start and at fractional end `endFrac`. */
function traceCurveCapsuleWorld(
    ctx: CanvasRenderingContext2D,
    path: TrackSection[],
    endFrac: number,
    offX: number,
    offY: number
): void {
    if (path.length < 2) return;
    const maxIdx = path.length - 1;
    const f = clamp01(endFrac) * maxIdx;
    const i0 = Math.floor(f);
    const i1 = i0 < maxIdx ? i0 + 1 : maxIdx;
    const u = f - i0;

    const p0 = path[0], p1 = path[1];
    // Consistent CW winding in Y-down space for nonzero union fills.
    const innerTop =
        (p1.inner.x - p0.inner.x) * (p0.outer.y - p0.inner.y) -
        (p1.inner.y - p0.inner.y) * (p0.outer.x - p0.inner.x) >= 0;

    const top0x = (innerTop ? p0.inner.x : p0.outer.x) + offX;
    const top0y = (innerTop ? p0.inner.y : p0.outer.y) + offY;
    const bot0x = (innerTop ? p0.outer.x : p0.inner.x) + offX;
    const bot0y = (innerTop ? p0.outer.y : p0.inner.y) + offY;
    const m0x = (top0x + bot0x) * 0.5;
    const m0y = (top0y + bot0y) * 0.5;
    const r0 = Math.hypot(top0x - m0x, top0y - m0y);

    const a = path[i0], b = path[i1];
    const endInX = a.inner.x + (b.inner.x - a.inner.x) * u + offX;
    const endInY = a.inner.y + (b.inner.y - a.inner.y) * u + offY;
    const endOutX = a.outer.x + (b.outer.x - a.outer.x) * u + offX;
    const endOutY = a.outer.y + (b.outer.y - a.outer.y) * u + offY;
    const topEx = innerTop ? endInX : endOutX;
    const topEy = innerTop ? endInY : endOutY;
    const botEx = innerTop ? endOutX : endInX;
    const botEy = innerTop ? endOutY : endInY;
    const mEx = (topEx + botEx) * 0.5;
    const mEy = (topEy + botEy) * 0.5;
    const rE = Math.hypot(topEx - mEx, topEy - mEy);

    if (f <= 1e-4) {
        if (r0 > 0.5) {
            ctx.moveTo(m0x + r0, m0y);
            ctx.arc(m0x, m0y, r0, 0, PI2, false);
        }
        return;
    }

    ctx.moveTo(top0x, top0y);
    for (let i = 1; i <= i0; i++) {
        const pt = innerTop ? path[i].inner : path[i].outer;
        ctx.lineTo(pt.x + offX, pt.y + offY);
    }
    if (u > 1e-4) ctx.lineTo(topEx, topEy);

    // Forward semicircular leading edge bulging in travel direction (CW in Y-down)
    const aEnd = Math.atan2(topEy - mEy, topEx - mEx);
    ctx.arc(mEx, mEy, rE, aEnd, aEnd + PI, false);

    for (let i = i0; i >= 0; i--) {
        const pt = innerTop ? path[i].outer : path[i].inner;
        ctx.lineTo(pt.x + offX, pt.y + offY);
    }

    // Rear semicircular cap bulging backward (CW in Y-down)
    const aStart = Math.atan2(bot0y - m0y, bot0x - m0x);
    ctx.arc(m0x, m0y, r0, aStart, aStart + PI, false);
    ctx.closePath();
}

/** Shortened center-to-center capsule length for ordinary muzzle shots (never exceeds wall-clipped length). */
function shotStubEnd(w: BatchedWarning): number {
    const maxVis = Math.max(SHOT_STUB_MIN_LEN, 3 * w.width);
    const maxSeg = maxVis > w.width ? maxVis - w.width : 0;
    return w.length < maxSeg ? w.length : maxSeg;
}

/** Current growing disc radius for `circle:spawn`. */
function spawnRadius(w: BatchedWarning): number {
    const t = w.hasProgress ? clamp01(w.age) : 0.7;
    const minR = w.length < 6 ? w.length : 6;
    const cur = w.length * t;
    return cur > minR ? cur : minR;
}

/** Appends the full base footprint of `w` into the current path (CW outer, CCW inner holes). */
function addBaseFillPath(ctx: CanvasRenderingContext2D, w: BatchedWarning, rayBuf: Float32Array): void {
    if (w.category === WARN_CAT_SHOT) return;
    if (w.category === WARN_CAT_SPAWN) {
        if (w.sub !== WARN_SUB_SPAWN || w.length <= 0.5) return;
        const cur = spawnRadius(w);
        if (w.clipOffset >= 0) {
            traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, cur, false);
        } else {
            ctx.moveTo(w.x + cur, w.y);
            ctx.arc(w.x, w.y, cur, 0, PI2, false);
        }
        return;
    }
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
            traceClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, w.length);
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
        traceCurveCapsuleWorld(ctx, w.curvePath, 1, w.x - w.curveOriginX, w.y - w.curveOriginY);
    }
}

/** Appends the progress footprint of `w` into the current path (skipped for Drop, Spawn, Shot, Ring). */
function addProgressFillPath(ctx: CanvasRenderingContext2D, w: BatchedWarning, rayBuf: Float32Array): void {
    if (w.category === WARN_CAT_SHOT || w.category === WARN_CAT_SPAWN) return;
    if (w.sub === WARN_SUB_DROP || w.shape === WARN_SHAPE_RING) return;
    // Sudden mob actions (snap/bite/burst) fill full footprint once inside the union.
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
            traceClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, cur);
        } else {
            ctx.moveTo(w.x, w.y);
            ctx.arc(w.x, w.y, cur, w.angle - w.halfAngle, w.angle + w.halfAngle, false);
            ctx.closePath();
        }
    } else if (w.shape === WARN_SHAPE_LANE) {
        traceRectWorld(ctx, w.x, w.y, w.angle, w.length * t, w.width * 0.5);
    } else if (w.shape === WARN_SHAPE_DASH) {
        // Semicircular front as wide as the body, sliding from start to end.
        const curEnd = w.segStart + (w.segEnd - w.segStart) * t;
        traceCapsuleWorld(ctx, w.x, w.y, w.angle, w.segStart, curEnd, w.width * 0.5);
    } else if (w.shape === WARN_SHAPE_CURVE && w.curvePath) {
        traceCurveCapsuleWorld(ctx, w.curvePath, t, w.x - w.curveOriginX, w.y - w.curveOriginY);
    }
}

// --- Per-category outline & shape-distinguishing detail drawers (single same-hue stroke, zero black outline) ---

function renderShotTier(
    ctx: CanvasRenderingContext2D,
    items: readonly BatchedWarning[],
    rayBuf: Float32Array,
    sw: number,
    minPx: number,
    baseAlpha: number
): void {
    let hasSector = false;
    let hasStub = false;
    let hasStubProg = false;
    let hasFull = false;
    let hasFullTail = false;

    for (let i = 0; i < items.length; i++) {
        const w = items[i];
        if (w.sub === WARN_SUB_SECTOR_OUTLINE) hasSector = true;
        else if (w.sub === WARN_SUB_PLAIN) {
            hasStub = true;
            if (w.hasProgress && w.age > 0.01) hasStubProg = true;
        } else if (w.sub === WARN_SUB_SHOT_FULL) {
            hasFull = true;
            if (w.length > SHOT_FULL_DIST + 1) hasFullTail = true;
        }
    }

    ctx.globalAlpha = baseAlpha;

    // 1. Merged non-stacking fills: Defender sector, full-path stepped bands, then short muzzle stubs.
    if (hasSector) {
        ctx.beginPath();
        for (let i = 0; i < items.length; i++) {
            const w = items[i];
            if (w.sub !== WARN_SUB_SECTOR_OUTLINE || w.length <= 0.5) continue;
            if (w.clipOffset >= 0) {
                traceClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, w.length);
            } else {
                ctx.moveTo(w.x, w.y);
                ctx.arc(w.x, w.y, w.length, w.angle - w.halfAngle, w.angle + w.halfAngle, false);
                ctx.closePath();
            }
        }
        ctx.fillStyle = FILL_SHOT_SECTOR;
        ctx.fill("nonzero");
    }

    if (hasFull) {
        const bandCount = hasFullTail ? 4 : 1;
        for (let b = 0; b < bandCount; b++) {
            let drewBase = false;
            ctx.beginPath();
            for (let i = 0; i < items.length; i++) {
                const w = items[i];
                if (w.sub !== WARN_SUB_SHOT_FULL || w.length <= 0.5) continue;
                const halfW = w.width * 0.5;
                if (b === 0) {
                    const fullEnd = w.length < SHOT_FULL_DIST ? w.length : SHOT_FULL_DIST;
                    traceBandSlice(ctx, w.x, w.y, w.angle, halfW, 0, fullEnd, true, w.length <= SHOT_FULL_DIST);
                    drewBase = true;
                } else {
                    const tail = w.length - SHOT_FULL_DIST;
                    if (tail <= 1) continue;
                    const s0 = SHOT_FULL_DIST + tail * ((b - 1) / 3);
                    const s1 = SHOT_FULL_DIST + tail * (b / 3);
                    traceBandSlice(ctx, w.x, w.y, w.angle, halfW, s0, s1, false, b === 3);
                    drewBase = true;
                }
            }
            if (drewBase) {
                ctx.fillStyle = SHOT_FULL_BASE_FILLS[b];
                ctx.fill("nonzero");
            }

            let drewProg = false;
            ctx.beginPath();
            for (let i = 0; i < items.length; i++) {
                const w = items[i];
                if (w.sub !== WARN_SUB_SHOT_FULL || !w.hasProgress || w.age <= 0.01 || w.length <= 0.5) continue;
                const curEnd = w.length * clamp01(w.age);
                const halfW = w.width * 0.5;
                if (b === 0) {
                    const fullEnd = w.length < SHOT_FULL_DIST ? w.length : SHOT_FULL_DIST;
                    if (curEnd < fullEnd) {
                        traceBandSlice(ctx, w.x, w.y, w.angle, halfW, 0, curEnd, true, true);
                    } else {
                        traceBandSlice(ctx, w.x, w.y, w.angle, halfW, 0, fullEnd, true, w.length <= SHOT_FULL_DIST);
                    }
                    drewProg = true;
                } else {
                    const tail = w.length - SHOT_FULL_DIST;
                    if (tail <= 1) continue;
                    const s0 = SHOT_FULL_DIST + tail * ((b - 1) / 3);
                    if (curEnd <= s0) continue;
                    const s1 = SHOT_FULL_DIST + tail * (b / 3);
                    const end = curEnd < s1 ? curEnd : s1;
                    traceBandSlice(ctx, w.x, w.y, w.angle, halfW, s0, end, false, curEnd < s1 || b === 3);
                    drewProg = true;
                }
            }
            if (drewProg) {
                ctx.fillStyle = SHOT_FULL_PROG_FILLS[b];
                ctx.fill("nonzero");
            }
        }
    }

    if (hasStub) {
        ctx.beginPath();
        for (let i = 0; i < items.length; i++) {
            const w = items[i];
            if (w.sub !== WARN_SUB_PLAIN || w.length <= 0.5) continue;
            traceCapsuleWorld(ctx, w.x, w.y, w.angle, 0, shotStubEnd(w), w.width * 0.5);
        }
        ctx.fillStyle = FILL_SHOT_STUB_BASE;
        ctx.fill("nonzero");

        if (hasStubProg) {
            ctx.beginPath();
            for (let i = 0; i < items.length; i++) {
                const w = items[i];
                if (w.sub !== WARN_SUB_PLAIN || !w.hasProgress || w.age <= 0.01 || w.length <= 0.5) continue;
                traceCapsuleWorld(ctx, w.x, w.y, w.angle, 0, shotStubEnd(w) * clamp01(w.age), w.width * 0.5);
            }
            ctx.fillStyle = FILL_SHOT_STUB_PROG;
            ctx.fill("nonzero");
        }
    }

    // 2. Single neutral-gray outlines & thin aim/follow lines (zero arrows, zero black strokes).
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 0; i < items.length; i++) {
        const w = items[i];
        if (w.length <= 0.5) continue;
        if (w.sub === WARN_SUB_SECTOR_OUTLINE) {
            ctx.strokeStyle = WARN_SHOT_STROKE;
            ctx.globalAlpha = baseAlpha * 0.64;
            ctx.lineWidth = sw;
            ctx.beginPath();
            if (w.clipOffset >= 0) {
                traceClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, w.length);
            } else {
                ctx.moveTo(w.x, w.y);
                ctx.arc(w.x, w.y, w.length, w.angle - w.halfAngle, w.angle + w.halfAngle, false);
                ctx.closePath();
            }
            ctx.stroke();
        } else if (w.sub === WARN_SUB_PLAIN) {
            ctx.strokeStyle = WARN_SHOT_STROKE;
            ctx.globalAlpha = baseAlpha * 0.58;
            ctx.lineWidth = Math.min(sw, Math.max(minPx, w.width * 0.28));
            ctx.beginPath();
            traceCapsuleWorld(ctx, w.x, w.y, w.angle, 0, shotStubEnd(w), w.width * 0.5);
            ctx.stroke();
        } else if (w.sub === WARN_SUB_SHOT_FULL) {
            const halfW = w.width * 0.5;
            const lw = Math.min(sw, Math.max(minPx, w.width * 0.28));
            ctx.strokeStyle = WARN_SHOT_STROKE;
            ctx.lineWidth = lw;
            ctx.lineCap = "butt";
            const fullEnd = w.length < SHOT_FULL_DIST ? w.length : SHOT_FULL_DIST;
            ctx.globalAlpha = baseAlpha * SHOT_FULL_STROKE_ALPHAS[0];
            strokeBandSliceOutline(ctx, w.x, w.y, w.angle, halfW, 0, fullEnd, true, w.length <= SHOT_FULL_DIST);
            const tail = w.length - SHOT_FULL_DIST;
            if (tail > 1) {
                for (let seg = 0; seg < 3; seg++) {
                    const s0 = SHOT_FULL_DIST + tail * (seg / 3);
                    const s1 = SHOT_FULL_DIST + tail * ((seg + 1) / 3);
                    ctx.globalAlpha = baseAlpha * SHOT_FULL_STROKE_ALPHAS[seg + 1];
                    strokeBandSliceOutline(ctx, w.x, w.y, w.angle, halfW, s0, s1, false, seg === 2);
                }
            }
            ctx.lineCap = "round";
        } else {
            // `aim` and `follow`: single thin neutral-gray line (`follow` noticeably fainter).
            const cos = Math.cos(w.angle), sin = Math.sin(w.angle);
            const mul = w.sub === WARN_SUB_FOLLOW ? 0.56 : 1;
            const fullEnd = w.length < SHOT_FULL_DIST ? w.length : SHOT_FULL_DIST;
            ctx.strokeStyle = WARN_NEUTRAL_LINE;
            ctx.lineWidth = Math.max(minPx, sw * 0.8);
            ctx.lineCap = "butt";
            ctx.globalAlpha = baseAlpha * AIM_LINE_ALPHAS[0] * mul;
            ctx.beginPath();
            ctx.moveTo(w.x, w.y);
            ctx.lineTo(w.x + cos * fullEnd, w.y + sin * fullEnd);
            ctx.stroke();
            const tail = w.length - SHOT_FULL_DIST;
            if (tail > 1) {
                for (let seg = 0; seg < 3; seg++) {
                    const s0 = SHOT_FULL_DIST + tail * (seg / 3);
                    const s1 = SHOT_FULL_DIST + tail * ((seg + 1) / 3);
                    ctx.globalAlpha = baseAlpha * AIM_LINE_ALPHAS[seg + 1] * mul;
                    ctx.beginPath();
                    ctx.moveTo(w.x + cos * s0, w.y + sin * s0);
                    ctx.lineTo(w.x + cos * s1, w.y + sin * s1);
                    ctx.stroke();
                }
            }
            ctx.lineCap = "round";
        }
    }
    ctx.globalAlpha = baseAlpha;
}

/** Draws Spawn growing circle border, or neutral `ring` / `call` thin circle. */
function drawSpawnOrNeutralDetail(
    ctx: CanvasRenderingContext2D,
    w: BatchedWarning,
    rayBuf: Float32Array,
    sw: number,
    baseAlpha: number
): void {
    if (w.length <= 1) return;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const isRing = w.sub === WARN_SUB_RING_NEUTRAL;
    ctx.strokeStyle = isRing ? WARN_NEUTRAL_LINE : WARN_SHOT_STROKE;
    ctx.lineWidth = sw;
    const r = isRing ? w.length : spawnRadius(w);
    ctx.globalAlpha = baseAlpha * (isRing ? 0.78 : 0.62);
    ctx.beginPath();
    if (w.clipOffset >= 0) {
        traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, r, false);
    } else {
        ctx.arc(w.x, w.y, r, 0, PI2, false);
    }
    ctx.stroke();
    ctx.globalAlpha = baseAlpha;
}

/** Draws Control outer hitbox stroke + parallel inset inner thin stroke (no dashes). */
function drawControlDetail(
    ctx: CanvasRenderingContext2D,
    w: BatchedWarning,
    rayBuf: Float32Array,
    sw: number,
    minPx: number,
    baseAlpha: number
): void {
    const outerW = w.width > 0 ? Math.min(sw, Math.max(minPx, w.width * 0.28)) : sw;
    const innerW = Math.max(minPx, outerW * 0.72);
    const baseInset = Math.max(outerW * 2.8, 14);

    ctx.strokeStyle = WARN_CONTROL_STROKE;
    ctx.lineCap = "round";
    ctx.lineJoin = w.shape === WARN_SHAPE_LANE ? "miter" : "round";

    // 1. Exact hitbox outer stroke
    ctx.globalAlpha = baseAlpha;
    ctx.lineWidth = outerW;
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
        if (w.clipOffset >= 0) traceClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, w.length);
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
    ctx.stroke();

    // 2. Inset inner contour distinguishing Control from Skill Area without dashes
    ctx.globalAlpha = baseAlpha * 0.78;
    ctx.lineWidth = innerW;
    if (w.shape === WARN_SHAPE_CIRCLE || w.shape === WARN_SHAPE_RING) {
        const d = Math.min(baseInset, w.length * 0.28);
        const rIn = w.length - d;
        if (rIn >= 4 && d >= outerW * 1.4) {
            ctx.beginPath();
            if (w.clipOffset >= 0) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, rIn, false, d);
            else ctx.arc(w.x, w.y, rIn, 0, PI2, false);
            ctx.stroke();
        }
    } else if (w.shape === WARN_SHAPE_BAND) {
        const inner = w.length * w.innerRatio;
        const thick = w.length - inner;
        if (thick > baseInset * 2.6) {
            ctx.beginPath();
            if (w.clipOffset >= 0) {
                traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, w.length - baseInset, false, baseInset);
                traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, inner + baseInset, true);
            } else {
                ctx.arc(w.x, w.y, w.length - baseInset, 0, PI2, false);
                ctx.moveTo(w.x + inner + baseInset, w.y);
                ctx.arc(w.x, w.y, inner + baseInset, 0, PI2, true);
            }
            ctx.stroke();
        } else if (thick > outerW * 2.8) {
            const mid = (w.length + inner) * 0.5;
            ctx.beginPath();
            if (w.clipOffset >= 0) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, mid, false, thick * 0.5);
            else ctx.arc(w.x, w.y, mid, 0, PI2, false);
            ctx.stroke();
        }
    } else if (w.shape === WARN_SHAPE_SECTOR) {
        const d = Math.min(baseInset, w.length * 0.22);
        const rIn = w.length - d;
        const sinH = Math.sin(Math.min(w.halfAngle, HALF_PI));
        const apexDist = sinH > 0.15 ? d / sinH : w.length;
        if (rIn > apexDist + 4 && d < rIn && d >= outerW * 1.4) {
            const delta = w.halfAngle - Math.asin(d / rIn);
            if (delta > 0.02) {
                ctx.beginPath();
                if (w.clipOffset >= 0) {
                    traceInsetClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, rIn, apexDist, delta, d);
                } else {
                    const cos = Math.cos(w.angle), sin = Math.sin(w.angle);
                    ctx.moveTo(w.x + cos * apexDist, w.y + sin * apexDist);
                    ctx.arc(w.x, w.y, rIn, w.angle - delta, w.angle + delta, false);
                    ctx.closePath();
                }
                ctx.stroke();
            }
        }
    } else if (w.shape === WARN_SHAPE_LANE) {
        const halfW = w.width * 0.5;
        const d = Math.min(baseInset, halfW * 0.45, w.length * 0.22);
        if (halfW - d >= 2 && w.length - 2 * d >= 4 && d >= outerW * 1.2) {
            ctx.beginPath();
            traceRectWorld(ctx, w.x, w.y, w.angle, w.length - 2 * d, halfW - d, d);
            ctx.stroke();
        }
    } else if (w.shape === WARN_SHAPE_DASH) {
        const halfW = w.width * 0.5;
        const d = Math.min(baseInset, halfW * 0.45);
        if (halfW - d >= 2 && d >= outerW * 1.2) {
            ctx.beginPath();
            traceCapsuleWorld(ctx, w.x, w.y, w.angle, w.segStart, w.segEnd, halfW - d);
            ctx.stroke();
        }
    }
    ctx.globalAlpha = baseAlpha;
}

/** Draws Skill Area single border (no progress-edge stroke, no centerline) OR Drop LandingMark-style closing ring. */
function drawSkillDetail(
    ctx: CanvasRenderingContext2D,
    w: BatchedWarning,
    rayBuf: Float32Array,
    sw: number,
    minPx: number,
    baseAlpha: number
): void {
    const outerW = w.width > 0 ? Math.min(sw, Math.max(minPx, w.width * 0.28)) : sw;
    ctx.strokeStyle = WARN_SKILL_STROKE;
    ctx.lineCap = "round";
    ctx.lineJoin = w.shape === WARN_SHAPE_LANE ? "miter" : "round";

    if (w.sub === WARN_SUB_DROP) {
        const r = w.length;
        if (r <= 1) return;
        const t = w.hasProgress ? clamp01(w.age) : 0;

        // Outer border on exact hitbox (matches LandingMark clarity)
        ctx.globalAlpha = baseAlpha;
        ctx.lineWidth = Math.max(outerW, 5.5);
        ctx.beginPath();
        if (w.clipOffset >= 0) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, r, false);
        else ctx.arc(w.x, w.y, r, 0, PI2, false);
        ctx.stroke();

        // Single same-hue thin ring closing toward center (matches LandingMark)
        const curR = r * (1 - 0.92 * t);
        if (curR > 1.5) {
            ctx.globalAlpha = baseAlpha * 0.90;
            ctx.lineWidth = Math.max(minPx, outerW * 0.82);
            ctx.beginPath();
            if (w.clipOffset >= 0) traceClippedCircle(ctx, w.x, w.y, rayBuf, w.clipOffset, w.clipSteps, curR, false);
            else ctx.arc(w.x, w.y, curR, 0, PI2, false);
            ctx.stroke();
        }
        ctx.globalAlpha = baseAlpha;
        return;
    }

    ctx.globalAlpha = baseAlpha;
    ctx.lineWidth = outerW;
    ctx.beginPath();
    if (w.shape === WARN_SHAPE_CIRCLE) {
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
        if (w.clipOffset >= 0) traceClippedSector(ctx, w.x, w.y, w.angle, w.halfAngle, rayBuf, w.clipOffset, w.clipSteps, w.length);
        else {
            ctx.moveTo(w.x, w.y);
            ctx.arc(w.x, w.y, w.length, w.angle - w.halfAngle, w.angle + w.halfAngle, false);
            ctx.closePath();
        }
    } else if (w.shape === WARN_SHAPE_LANE) {
        traceRectWorld(ctx, w.x, w.y, w.angle, w.length, w.width * 0.5);
    }
    ctx.stroke();
    ctx.globalAlpha = baseAlpha;
}

/** Draws Charge single same-hue darkened border on the rounded corridor (zero arrows). */
function drawChargeDetail(
    ctx: CanvasRenderingContext2D,
    w: BatchedWarning,
    sw: number,
    minPx: number,
    baseAlpha: number
): void {
    const outerW = w.width > 0 ? Math.min(sw, Math.max(minPx, w.width * 0.28)) : sw;
    ctx.strokeStyle = WARN_CHARGE_STROKE;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalAlpha = baseAlpha;
    ctx.lineWidth = outerW;
    ctx.beginPath();
    if (w.shape === WARN_SHAPE_CURVE && w.curvePath) {
        traceCurveCapsuleWorld(ctx, w.curvePath, 1, w.x - w.curveOriginX, w.y - w.curveOriginY);
    } else {
        traceCapsuleWorld(ctx, w.x, w.y, w.angle, w.segStart, w.segEnd, w.width * 0.5);
    }
    ctx.stroke();
    ctx.globalAlpha = baseAlpha;
}

function drawItemDetail(
    ctx: CanvasRenderingContext2D,
    w: BatchedWarning,
    rayBuf: Float32Array,
    sw: number,
    minPx: number,
    baseAlpha: number
): void {
    if (w.category === WARN_CAT_SPAWN) {
        drawSpawnOrNeutralDetail(ctx, w, rayBuf, sw, baseAlpha);
    } else if (w.category === WARN_CAT_CONTROL) {
        drawControlDetail(ctx, w, rayBuf, sw, minPx, baseAlpha);
    } else if (w.category === WARN_CAT_SKILL) {
        drawSkillDetail(ctx, w, rayBuf, sw, minPx, baseAlpha);
    } else if (w.category === WARN_CAT_CHARGE) {
        drawChargeDetail(ctx, w, sw, minPx, baseAlpha);
    }
}

const BASE_FILL_STYLES: readonly string[] = [FILL_CONTROL_BASE, FILL_SPAWN_BASE, FILL_SKILL_BASE, FILL_CHARGE_BASE, ""];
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
            // Threat check always tests the full flight trajectory even when rendered as a short muzzle stub.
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
        rayClip: RayClipFn | null,
        age = -1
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
        if (!(age >= 0)) {
            w.age = 0;
            w.hasProgress = false;
        } else {
            w.age = clamp01(age);
            w.hasProgress = true;
        }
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
        drawSpecial: (entry: SpecialEntry<TSpecial>, alpha: number) => void
    ): void {
        if (this.used === 0 && this.specialUsed === 0) return;

        // 1. Underlay live fields (100% opacity, beneath upcoming attack warnings)
        for (let i = 0; i < this.underlay.length; i++) {
            drawSpecial(this.underlay[i], 1);
        }

        const worldScale = scale * dpr;
        const sw = warnStrokeWidth(scale);
        const minPx = 1.5 / Math.max(0.12, scale);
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

                    if (cat === WARN_CAT_SHOT) {
                        renderShotTier(ctx, items, rayBuf, sw, minPx, alpha);
                    } else {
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

                        // Single same-hue darkened borders
                        for (let i = 0; i < items.length; i++) {
                            drawItemDetail(ctx, items[i], rayBuf, sw, minPx, alpha);
                        }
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
const SINGLE_ARRAY: readonly BatchedWarning[] = [SINGLE_ITEM];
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
    const sw = warnStrokeWidth(scale);
    const minPx = 1.5 / Math.max(0.12, scale);

    ctx.save();
    if (w.category === WARN_CAT_SHOT) {
        renderShotTier(ctx, SINGLE_ARRAY, EMPTY_RAYS, sw, minPx, baseAlpha);
    } else {
        const baseStyle = BASE_FILL_STYLES[w.category];
        const progStyle = PROG_FILL_STYLES[w.category];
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
        drawItemDetail(ctx, w, EMPTY_RAYS, sw, minPx, baseAlpha);
    }
    ctx.restore();
    return true;
}
