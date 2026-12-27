const PI = Math.PI;
const PI2 = PI * 2;

const WARN = "#ff3d47";
const WARN_LINE = "#570d12";
const WARN_HI = "#ffd9db";
const SAFE_DARK = "#092b16";
const SAFE_MID = "#3df574";
const SAFE_LIGHT = "#f0fff4";

const ACID_DARK = "#0a4240";
const ACID_MID = "#1cc4b4";
const ACID_HI = "#6af5e2";
const ACID_BUBBLE = "#dbfff9";

const PHERO_DARK = "#4a2704";
const PHERO_MID = "#ffd629";
const PHERO_LIGHT = "#fffbe0";

const HATCH_DARK = "#691412";
const HATCH_MID = "#ff5638";
const HATCH_GOLD = "#ffe66d";

const NEST_DARK = "#3b2010";
const NEST_MID = "#c97a36";
const NEST_LIGHT = "#f7d48b";

const HOLE_DARK = "#241309";
const HOLE_RIM = "#633c20";
const HOLE_VOID = "#170b06";

const TIDE_INK = "#240d0a";
const TIDE_CREST = "#ff786b";
const TIDE_HI = "#ffede8";

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

function drawChevron(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    dx: number,
    dy: number,
    wing: number,
    depth: number,
    outerColor: string,
    outerW: number,
    innerColor: string,
    innerW: number
): void {
    const nx = -dy, ny = dx;
    const tipX = cx + dx * depth, tipY = cy + dy * depth;
    const backX = cx - dx * (depth * 0.65), backY = cy - dy * (depth * 0.65);
    ctx.beginPath();
    ctx.moveTo(backX - nx * wing, backY - ny * wing);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(backX + nx * wing, backY + ny * wing);
    ctx.strokeStyle = outerColor;
    ctx.lineWidth = outerW;
    ctx.stroke();
    ctx.strokeStyle = innerColor;
    ctx.lineWidth = innerW;
    ctx.stroke();
}

/**
 * Draws all Anthill ground hazards, buff pulses, tide lanes, 60° gap waves, and high-contrast Anthill telegraphs.
 * Returns true if handled; leaves older zones & ForgeHeart (`wave:70`) completely untouched.
 * Flat florr-compatible style: crisp dark borders, zero gradients/shadows/glow, zero per-frame Path2D allocations.
 */
export function drawAnthillWarning(
    ctx: CanvasRenderingContext2D,
    name: string,
    length: number,
    age: number,
    now: number,
    calm: boolean,
    anthill: boolean
): boolean {
    const [, , kind, width, state] = name.split(":");
    const w = Number(width);

    if (kind === "circle" && width === "acid") {
        drawAcidPool(ctx, length, age, now, calm);
        return true;
    }
    if (kind === "circle" && width === "pheromone") {
        drawPheromoneBurst(ctx, length, age, calm);
        return true;
    }
    if (kind === "ring" && width === "pheromone") {
        drawPheromoneRing(ctx, length, age, now, calm);
        return true;
    }
    if (kind === "ring" && width === "hatch") {
        drawHatchRing(ctx, length, age, calm);
        return true;
    }
    if (kind === "ring" && width === "nest") {
        drawNestPulse(ctx, length, age, calm);
        return true;
    }
    if (kind === "circle" && width === "hole") {
        drawTideHole(ctx, length, age);
        return true;
    }
    if (kind === "lane" && state === "tide" && w > 0) {
        drawTideSweep(ctx, length, w, age, now, calm);
        return true;
    }
    if (kind === "wave" && w === 60) {
        drawQueenWave(ctx, length, age, state === "warn", state === "in");
        return true;
    }

    if (!anthill) return false;

    if (kind === "circle" && !width) {
        drawAnthillCircleWarn(ctx, length, age);
        return true;
    }
    if (kind === "dash" && !state && w > 0) {
        drawAnthillDashWarn(ctx, length, w, age);
        return true;
    }
    if (kind === "lane" && !state && w > 0) {
        drawAnthillLaneWarn(ctx, length, w, age, now, calm);
        return true;
    }

    return false;
}

const POOL_LOBES = [1.0, 0.91, 0.99, 0.92, 1.0, 0.93, 0.98, 0.9, 0.99, 0.93, 0.98, 0.92];
const POOL_BUBBLES: readonly (readonly [number, number, number])[] = [
    [-0.44, -0.32, 0.08],
    [0.36, -0.38, 0.07],
    [0.48, 0.24, 0.09],
    [-0.18, 0.44, 0.08],
    [-0.56, 0.16, 0.06],
    [0.06, -0.06, 0.09],
];

function drawAcidPool(ctx: CanvasRenderingContext2D, radius: number, age: number, now: number, calm: boolean): void {
    if (radius <= 1) return;
    const t = clamp01(age);
    const fade = t > 0.78 ? clamp01((1 - t) / 0.22) : 1;
    const shrink = t > 0.8 ? 1 - 0.18 * ((t - 0.8) / 0.2) : 1;
    const r = radius * shrink;
    const baseAlpha = ctx.globalAlpha;

    ctx.save();
    ctx.globalAlpha = baseAlpha * (0.2 + 0.8 * fade);

    // Smooth organic closed spline liquid puddle strictly inside exact hitbox radius
    const n = POOL_LOBES.length;
    const px = (i: number) => r * 0.95 * POOL_LOBES[(i + n) % n] * Math.cos(((i + n) % n) * PI2 / n);
    const py = (i: number) => r * 0.95 * POOL_LOBES[(i + n) % n] * Math.sin(((i + n) % n) * PI2 / n);
    ctx.beginPath();
    ctx.moveTo((px(n - 1) + px(0)) * 0.5, (py(n - 1) + py(0)) * 0.5);
    for (let i = 0; i < n; i++) {
        const cx = px(i), cy = py(i);
        const mx = (cx + px(i + 1)) * 0.5, my = (cy + py(i + 1)) * 0.5;
        ctx.quadraticCurveTo(cx, cy, mx, my);
    }
    ctx.closePath();
    ctx.fillStyle = "rgba(28, 196, 180, 0.74)";
    ctx.fill();
    ctx.strokeStyle = ACID_DARK;
    ctx.lineWidth = Math.max(5.5, radius * 0.058);
    ctx.lineJoin = "round";
    ctx.stroke();

    // Inner bright aqua splash patches
    ctx.fillStyle = ACID_HI;
    ctx.beginPath();
    ctx.ellipse(-r * 0.22, -r * 0.16, r * 0.34, r * 0.23, -0.35, 0, PI2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(r * 0.28, r * 0.22, r * 0.25, r * 0.17, 0.4, 0, PI2);
    ctx.fill();

    // Flat dark-outlined acid bubbles rising steadily
    ctx.lineWidth = Math.max(2.4, radius * 0.024);
    for (let i = 0; i < POOL_BUBBLES.length; i++) {
        const [bx, by, br] = POOL_BUBBLES[i];
        const cycle = calm ? 0.55 : (now * 0.0014 + i * 0.31) % 1;
        const rad = r * br * (0.45 + 0.75 * cycle);
        ctx.beginPath();
        ctx.arc(bx * r, by * r, rad, 0, PI2);
        ctx.fillStyle = cycle > 0.75 ? ACID_BUBBLE : ACID_MID;
        ctx.fill();
        ctx.strokeStyle = ACID_DARK;
        ctx.stroke();
    }

    // Crisp dashed exact hitbox rim so damage edge reads cleanly on all 5 grounds
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(2, radius - 2.5), 0, PI2);
    ctx.strokeStyle = ACID_DARK;
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.strokeStyle = ACID_HI;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
}

function drawPheromoneBurst(ctx: CanvasRenderingContext2D, radius: number, age: number, calm: boolean): void {
    const t = clamp01(age);
    const fade = clamp01(1 - t);
    if (radius <= 1 || fade <= 0.01) return;

    const k = Math.max(1, radius / 420);
    const waveR = radius * (calm ? 0.72 : 0.18 + 0.82 * t);
    const baseAlpha = ctx.globalAlpha;

    ctx.save();
    // Bold outer range dashed dark-bordered gold ring (clear even on golden royal ground!)
    ctx.globalAlpha = baseAlpha * 0.6 * fade;
    ctx.setLineDash([34 * k, 22 * k]);
    ctx.beginPath();
    ctx.arc(0, 0, radius - 8 * k, 0, PI2);
    ctx.strokeStyle = PHERO_DARK;
    ctx.lineWidth = 14 * k;
    ctx.stroke();
    ctx.strokeStyle = PHERO_MID;
    ctx.lineWidth = 7 * k;
    ctx.stroke();
    ctx.setLineDash([]);

    // Soft warm amber wash inside expanding scent wave
    ctx.globalAlpha = baseAlpha * 0.16 * fade;
    ctx.beginPath();
    ctx.arc(0, 0, waveR, 0, PI2);
    ctx.fillStyle = PHERO_MID;
    ctx.fill();

    // High-contrast expanding triple-stroked golden pheromone wavefront
    ctx.globalAlpha = baseAlpha * (0.4 + 0.6 * fade);
    ctx.beginPath();
    ctx.arc(0, 0, waveR, 0, PI2);
    ctx.strokeStyle = PHERO_DARK;
    ctx.lineWidth = 26 * k;
    ctx.stroke();
    ctx.strokeStyle = PHERO_MID;
    ctx.lineWidth = 15 * k;
    ctx.stroke();
    ctx.strokeStyle = PHERO_LIGHT;
    ctx.lineWidth = 5.5 * k;
    ctx.stroke();

    // Six bold outward speed-buff chevrons around the scent front
    if (waveR > 60) {
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (let i = 0; i < 6; i++) {
            const a = (i * PI2) / 6 + 0.25;
            const c = Math.cos(a), s = Math.sin(a);
            drawChevron(ctx, (waveR - 26 * k) * c, (waveR - 26 * k) * s, c, s, 26 * k, 22 * k, PHERO_DARK, 15 * k, PHERO_LIGHT, 6.5 * k);
        }
    }
    ctx.restore();
}

function drawPheromoneRing(ctx: CanvasRenderingContext2D, radius: number, age: number, now: number, calm: boolean): void {
    if (radius <= 1) return;
    const t = clamp01(age);
    const k = Math.max(1, radius / 420);
    const rimR = radius - 12 * k;

    ctx.save();
    // Crisp high-contrast dashed amber outer ring (no interior fill so inner 360 red blast pops)
    ctx.setLineDash([42 * k, 24 * k]);
    ctx.beginPath();
    ctx.arc(0, 0, rimR, 0, PI2);
    ctx.strokeStyle = PHERO_DARK;
    ctx.lineWidth = 22 * k;
    ctx.stroke();
    ctx.strokeStyle = PHERO_MID;
    ctx.lineWidth = 12 * k;
    ctx.stroke();
    ctx.setLineDash([]);

    // Solid bright cream-gold charge arc sweeping clockwise inside the rim
    if (t > 0.01) {
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(6, rimR - 18 * k), -PI / 2, -PI / 2 + t * PI2);
        ctx.strokeStyle = PHERO_DARK;
        ctx.lineWidth = 12 * k;
        ctx.stroke();
        ctx.strokeStyle = PHERO_LIGHT;
        ctx.lineWidth = 5.5 * k;
        ctx.stroke();
    }

    // Six bold outward amber buff-markers around rim
    const rot = calm ? 0 : (now * 0.0005) % PI2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 0; i < 6; i++) {
        const a = rot + (i * PI2) / 6;
        const c = Math.cos(a), s = Math.sin(a);
        drawChevron(ctx, (rimR - 42 * k) * c, (rimR - 42 * k) * s, c, s, 26 * k, 22 * k, PHERO_DARK, 15 * k, PHERO_LIGHT, 6.5 * k);
    }
    ctx.restore();
}

function drawHatchRing(ctx: CanvasRenderingContext2D, radius: number, age: number, calm: boolean): void {
    if (radius <= 1) return;
    const t = clamp01(age);
    const pulseR = radius * (calm ? 0.96 : 1 - 0.14 * t);

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, pulseR, 0, PI2);
    ctx.strokeStyle = HATCH_DARK;
    ctx.lineWidth = 11;
    ctx.stroke();
    ctx.strokeStyle = HATCH_MID;
    ctx.lineWidth = 5.5;
    ctx.stroke();

    if (t > 0.01) {
        ctx.beginPath();
        ctx.arc(0, 0, pulseR, -PI / 2, -PI / 2 + t * PI2);
        ctx.strokeStyle = HATCH_GOLD;
        ctx.lineWidth = 3.2;
        ctx.stroke();
    }

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const tickIn = Math.max(4, pulseR - 14);
    const tickOut = pulseR + 6;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
        const a = (i * PI) / 2;
        ctx.moveTo(tickIn * Math.cos(a), tickIn * Math.sin(a));
        ctx.lineTo(tickOut * Math.cos(a), tickOut * Math.sin(a));
    }
    ctx.strokeStyle = HATCH_DARK;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.strokeStyle = HATCH_GOLD;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.restore();
}

function drawNestPulse(ctx: CanvasRenderingContext2D, radius: number, age: number, calm: boolean): void {
    const t = clamp01(age);
    const fade = clamp01(1 - t);
    if (radius <= 1 || fade <= 0.01) return;

    const r = radius * (calm ? 0.84 : 0.54 + 0.46 * t);
    const baseAlpha = ctx.globalAlpha;

    ctx.save();
    ctx.globalAlpha = baseAlpha * (0.25 + 0.75 * fade);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, PI2);
    ctx.strokeStyle = NEST_DARK;
    ctx.lineWidth = 14;
    ctx.stroke();
    ctx.strokeStyle = NEST_MID;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.strokeStyle = NEST_LIGHT;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
        const a = (i * PI2) / 8 + 0.2;
        ctx.moveTo((r - 12) * Math.cos(a), (r - 12) * Math.sin(a));
        ctx.lineTo((r + 8) * Math.cos(a), (r + 8) * Math.sin(a));
    }
    ctx.strokeStyle = NEST_DARK;
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = NEST_LIGHT;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
}

function drawTideHole(ctx: CanvasRenderingContext2D, radius: number, age: number): void {
    if (radius <= 1) return;
    const t = clamp01(age);
    const fade = t > 0.85 ? clamp01((1 - t) / 0.15) : 1;

    ctx.save();
    ctx.globalAlpha *= 0.25 + 0.75 * fade;

    // Packed-earth burrow collar framing the danger lane mouth (oriented +x)
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = HOLE_RIM;
    ctx.fill();
    ctx.strokeStyle = HOLE_DARK;
    ctx.lineWidth = 7;
    ctx.stroke();

    // Small rear earth clods anchoring the burrow edge
    ctx.fillStyle = NEST_MID;
    for (const [a, rr] of [[-2.3, 0.18], [2.3, 0.18], [PI, 0.2]] as const) {
        ctx.beginPath();
        ctx.arc(radius * 0.76 * Math.cos(a), radius * 0.76 * Math.sin(a), radius * rr, 0, PI2);
        ctx.fill();
        ctx.strokeStyle = HOLE_DARK;
        ctx.lineWidth = 3.5;
        ctx.stroke();
    }

    // Deep pitch-dark tunnel mouth shifted toward +x
    ctx.beginPath();
    ctx.ellipse(radius * 0.14, 0, radius * 0.6, radius * 0.7, 0, 0, PI2);
    ctx.fillStyle = HOLE_VOID;
    ctx.fill();
    ctx.strokeStyle = HOLE_DARK;
    ctx.lineWidth = 5;
    ctx.stroke();

    // High-contrast crimson danger lip along the +x eruption mouth
    ctx.beginPath();
    ctx.arc(0, 0, radius - 4, -PI * 0.44, PI * 0.44);
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = 12;
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 6;
    ctx.stroke();

    // Bold compact forward chevron cleanly centered inside the dark mouth pointing right (+x)
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const shift = t > 0.35 ? radius * 0.12 * clamp01((t - 0.35) / 0.4) : 0;
    drawChevron(ctx, radius * 0.14 + shift, 0, 1, 0, radius * 0.24, radius * 0.2, WARN_LINE, 11, WARN_HI, 4.8);
    ctx.restore();
}

function drawTideSweep(ctx: CanvasRenderingContext2D, length: number, width: number, age: number, now: number, calm: boolean): void {
    if (length <= 1 || width <= 1) return;
    const t = clamp01(age);
    const half = width * 0.5;
    const headX = length * Math.min(1, t * 1.18);
    const tailX = t > 0.55 ? length * ((t - 0.55) / 0.45) * 0.85 : 0;
    const span = headX - tailX;
    if (span <= 2) return;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, -half, length, width);
    ctx.clip();

    // Solid dark-crimson stampede band strictly inside [tailX, headX] x [-half, +half]
    ctx.fillStyle = "rgba(110, 31, 25, 0.84)";
    ctx.fillRect(tailX, -half, span, width);
    ctx.fillStyle = "rgba(36, 13, 10, 0.42)";
    ctx.fillRect(tailX, -half * 0.72, span, width * 0.72);

    // Punchy flat rushing swarm-ant silhouettes in 3 bold staggered ranks along +x
    const stepX = 112;
    const shift = calm ? 0 : ((now * 0.6) % stepX);
    const startCol = Math.floor((tailX - shift) / stepX);
    const endCol = Math.ceil((headX - shift) / stepX);
    const lanes = [-0.54, 0, 0.54];
    for (let col = startCol; col <= endCol; col++) {
        const bx = col * stepX + shift;
        for (let r = 0; r < lanes.length; r++) {
            const ax = bx + (r === 1 ? 54 : 0);
            if (ax < tailX + 18 || ax > headX - 24) continue;
            const ay = lanes[r] * half;
            // Bold 3-segment ant silhouette + tiny forward pincers darting right (+x)
            ctx.fillStyle = TIDE_INK;
            ctx.beginPath();
            ctx.ellipse(ax - 22, ay, 17, 13, 0, 0, PI2);
            ctx.ellipse(ax, ay, 10, 8, 0, 0, PI2);
            ctx.ellipse(ax + 18, ay, 13, 11, 0, 0, PI2);
            ctx.fill();
            // Vivid crimson-amber dorsal highlight so individual rushing ants read at zoomed-out Boss FOV
            ctx.fillStyle = (col + r) % 2 === 0 ? WARN : TIDE_CREST;
            ctx.beginPath();
            ctx.ellipse(ax - 22, ay, 10, 7, 0, 0, PI2);
            ctx.ellipse(ax + 18, ay, 7.5, 6, 0, 0, PI2);
            ctx.fill();
        }
    }

    // Blazing leading stampede crest at `headX`
    const crestW = Math.min(34, span);
    ctx.fillStyle = WARN;
    ctx.fillRect(headX - crestW, -half, crestW, width);
    ctx.fillStyle = TIDE_CREST;
    ctx.fillRect(headX - crestW * 0.55, -half + 8, crestW * 0.55, width - 16);
    ctx.fillStyle = TIDE_HI;
    ctx.fillRect(headX - 8, -half + 12, 8, width - 24);

    // Exact top & bottom danger borders clipped strictly inside lane width 160
    ctx.fillStyle = WARN_LINE;
    ctx.fillRect(tailX, -half, span, 11);
    ctx.fillRect(tailX, half - 11, span, 11);
    ctx.fillStyle = WARN;
    ctx.fillRect(tailX, -half + 3.5, span, 4.5);
    ctx.fillRect(tailX, half - 8, span, 4.5);
    ctx.restore();
}

function drawQueenWave(ctx: CanvasRenderingContext2D, length: number, age: number, preview: boolean, inward: boolean): void {
    const half = (60 * PI) / 360; // ±30° = 60° opposite safe openings at 0 and π
    const t = clamp01(age);
    const k = Math.max(0.85, Math.min(1.45, length / 920));

    ctx.save();
    ctx.lineCap = "butt";

    if (preview) {
        const cur = length * t;
        const post = 52 * k;
        for (const a of [0, PI]) {
            if (cur > 2) {
                ctx.beginPath();
                ctx.arc(0, 0, cur, a + half, a + PI - half);
                ctx.strokeStyle = "rgba(255, 61, 71, 0.38)";
                ctx.lineWidth = 14 * k;
                ctx.stroke();
            }
            // Bold dark-outlined crimson danger arcs outside the two 60° openings
            ctx.beginPath();
            ctx.arc(0, 0, length, a + half, a + PI - half);
            ctx.strokeStyle = WARN_LINE;
            ctx.lineWidth = 36 * k;
            ctx.stroke();
            ctx.strokeStyle = WARN;
            ctx.lineWidth = 20 * k;
            ctx.stroke();

            // Ultra-clear 60° safe openings with thick dark forest framing (pops on green fungus AND golden royal!)
            ctx.beginPath();
            ctx.arc(0, 0, length, a - half, a + half);
            ctx.strokeStyle = SAFE_DARK;
            ctx.lineWidth = 52 * k;
            ctx.stroke();
            ctx.strokeStyle = SAFE_MID;
            ctx.lineWidth = 32 * k;
            ctx.stroke();
            ctx.strokeStyle = SAFE_LIGHT;
            ctx.lineWidth = 11 * k;
            ctx.stroke();

            // Chunky perpendicular gate posts marking the exact safe gap edges
            ctx.beginPath();
            for (const edge of [a - half, a + half]) {
                ctx.moveTo((length - post) * Math.cos(edge), (length - post) * Math.sin(edge));
                ctx.lineTo((length + post) * Math.cos(edge), (length + post) * Math.sin(edge));
            }
            ctx.strokeStyle = SAFE_DARK;
            ctx.lineWidth = 26 * k;
            ctx.stroke();
            ctx.strokeStyle = SAFE_MID;
            ctx.lineWidth = 13 * k;
            ctx.stroke();
        }
        ctx.restore();
        return;
    }

    const cur = length * (inward ? 1 - t : t);
    if (inward) {
        ctx.beginPath();
        ctx.arc(0, 0, length, 0, PI2);
        ctx.strokeStyle = "rgba(87, 13, 18, 0.62)";
        ctx.lineWidth = 12 * k;
        ctx.setLineDash([42 * k, 28 * k]);
        ctx.stroke();
        ctx.setLineDash([]);
    }
    if (cur > 2) {
        const dir = inward ? -1 : 1;
        const skirtW = Math.min(72 * k, cur * 0.42);
        const skirtR = inward ? Math.min(length, cur + skirtW * 0.5) : Math.max(1, cur - skirtW * 0.5);
        const post = 46 * k;
        for (const a of [0, PI]) {
            ctx.beginPath();
            ctx.arc(0, 0, skirtR, a + half, a + PI - half);
            ctx.strokeStyle = "rgba(232, 56, 69, 0.30)";
            ctx.lineWidth = skirtW;
            ctx.stroke();

            // Bold four-layer crimson wave wall (distinct from Forge orange & Frozen cyan)
            ctx.beginPath();
            ctx.arc(0, 0, cur, a + half, a + PI - half);
            ctx.strokeStyle = WARN_LINE;
            ctx.lineWidth = 54 * k;
            ctx.stroke();
            ctx.strokeStyle = "#e63542";
            ctx.lineWidth = 38 * k;
            ctx.stroke();
            ctx.strokeStyle = TIDE_CREST;
            ctx.lineWidth = 22 * k;
            ctx.stroke();
            ctx.strokeStyle = TIDE_HI;
            ctx.lineWidth = 8.5 * k;
            ctx.stroke();

            // Crisp dashed green safe-gap corridor + gate posts right at `r = cur`
            ctx.beginPath();
            ctx.arc(0, 0, cur, a - half, a + half);
            ctx.strokeStyle = SAFE_DARK;
            ctx.lineWidth = 24 * k;
            ctx.setLineDash([34 * k, 22 * k]);
            ctx.stroke();
            ctx.strokeStyle = SAFE_MID;
            ctx.lineWidth = 13 * k;
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.beginPath();
            for (const edge of [a - half, a + half]) {
                ctx.moveTo(Math.max(0, cur - post) * Math.cos(edge), Math.max(0, cur - post) * Math.sin(edge));
                ctx.lineTo((cur + post) * Math.cos(edge), (cur + post) * Math.sin(edge));
            }
            ctx.strokeStyle = SAFE_DARK;
            ctx.lineWidth = 24 * k;
            ctx.stroke();
            ctx.strokeStyle = SAFE_MID;
            ctx.lineWidth = 12 * k;
            ctx.stroke();

            // Bold outward / inward directional chevrons along each solid wall
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            for (const off of [-0.55, 0, 0.55]) {
                const ca = a + PI / 2 + off;
                const c = Math.cos(ca), s = Math.sin(ca);
                drawChevron(ctx, cur * c, cur * s, c * dir, s * dir, 32 * k, 30 * k, WARN_LINE, 18 * k, TIDE_HI, 8 * k);
            }
            ctx.lineCap = "butt";
        }
    }
    ctx.restore();
}

function drawAnthillCircleWarn(ctx: CanvasRenderingContext2D, radius: number, age: number): void {
    if (radius <= 1) return;
    const prog = clamp01(age);

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(255, 61, 71, 0.18)";
    ctx.fill();
    ctx.clip();

    if (prog > 0.01) {
        ctx.beginPath();
        ctx.arc(0, 0, radius * prog, 0, PI2);
        ctx.fillStyle = "rgba(255, 61, 71, 0.30)";
        ctx.fill();
        ctx.strokeStyle = WARN;
        ctx.lineWidth = 4;
        ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = 20;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.restore();
}

function drawAnthillDashWarn(ctx: CanvasRenderingContext2D, length: number, width: number, age: number): void {
    const half = width * 0.5;
    const prog = clamp01(age);
    const total = length + width;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-half, -half, total, width, half);
    ctx.fillStyle = "rgba(255, 61, 71, 0.16)";
    ctx.fill();
    ctx.clip();

    if (prog > 0.01) {
        ctx.fillStyle = "rgba(255, 61, 71, 0.30)";
        ctx.fillRect(-half, -half, total * prog, width);
    }

    ctx.beginPath();
    ctx.roundRect(-half, -half, total, width, half);
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = Math.min(16, width * 0.34);
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = Math.min(8, width * 0.17);
    ctx.stroke();
    ctx.restore();
}

function drawAnthillLaneWarn(ctx: CanvasRenderingContext2D, length: number, width: number, age: number, now: number, calm: boolean): void {
    if (length <= 0.5 || width <= 0.5) return;
    const half = width * 0.5;
    const prog = clamp01(age);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, -half, length, width);
    ctx.fillStyle = "rgba(255, 61, 71, 0.18)";
    ctx.fill();
    ctx.clip();

    const fillLen = length * prog;
    if (fillLen > 1) {
        ctx.fillStyle = "rgba(255, 61, 71, 0.30)";
        ctx.fillRect(0, -half, fillLen, width);
        ctx.fillStyle = WARN;
        ctx.fillRect(fillLen - 4, -half, 8, width);
    }

    if (length > 120) {
        const step = Math.max(130, width * 1.45);
        const offset = calm ? step * 0.5 : 40 + ((now * 0.18) % step);
        const wing = Math.min(30, half * 0.46);
        const depth = Math.min(24, wing * 0.9);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (let x = offset; x < length - 32; x += step) {
            drawChevron(ctx, x, 0, 1, 0, wing, depth, "rgba(87, 13, 18, 0.86)", Math.min(12, width * 0.16), "rgba(255, 224, 226, 0.94)", Math.min(5.5, width * 0.08));
        }
    }

    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = Math.min(22, width * 0.32);
    ctx.strokeRect(0, -half, length, width);
    ctx.strokeStyle = WARN;
    ctx.lineWidth = Math.min(11, width * 0.16);
    ctx.strokeRect(0, -half, length, width);
    ctx.restore();
}
