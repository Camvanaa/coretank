import { WEAPON_BY_ID } from "../../../shared/src/catalog/weapons";
import type { BodyColors } from "./mobParts";
import { capacitorMeterRect } from "./weaponLooks";

const PI2 = Math.PI * 2;
const ARC_BLUE = 0x6ad1ff;
const ARC_DARK = 0x226896;
const HEAL_GREEN = 0x3fbf5f;
const HEAL_LIGHT = 0x86e08a;
const HEAL_DARK = 0x247a3b;
const HEAL_CORE = 0xe6ffe8;
const BEAM_WEAK = 0xffd34d;
const VIOLET = 0x7a4fc9;
const VIOLET_DARK = 0x3b2369;
const VIOLET_LIGHT = 0xc8a8ff;
const WHITE = 0xffffff;

function strokeSegment(ctx: CanvasRenderingContext2D, from: number, to: number, color: string, width: number): void {
    ctx.beginPath();
    ctx.moveTo(from, 0);
    ctx.lineTo(to, 0);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
}

/** Charging laser sight-line and pulsing focal crystal at the muzzle, along +x. */
export function drawLaserChargeEffect(
    ctx: CanvasRenderingContext2D,
    length: number,
    now: number,
    colors: BodyColors,
    team: number,
    calm = false
): void {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash([26, 16]);
    ctx.lineDashOffset = calm ? 0 : -now * 0.11;
    strokeSegment(ctx, 10, length, colors.outline(team, "shade"), 8);
    strokeSegment(ctx, 10, length, colors.fill(team), 4);
    ctx.setLineDash([]);

    const r = calm ? 12 : 11 + 3.5 * Math.sin(now * 0.028);
    ctx.beginPath();
    ctx.moveTo(4 + r * 1.25, 0);
    ctx.lineTo(4, -r * 0.85);
    ctx.lineTo(4 - r * 0.85, 0);
    ctx.lineTo(4, r * 0.85);
    ctx.closePath();
    ctx.fillStyle = colors.fill(WHITE);
    ctx.fill();
    ctx.strokeStyle = colors.fill(team);
    ctx.lineWidth = 5;
    ctx.stroke();
}

/** Instant firing laser beam along +x; `t` runs from 0 to 1 as it fades. */
export function drawLaserBeamEffect(
    ctx: CanvasRenderingContext2D,
    length: number,
    t: number,
    colors: BodyColors,
    team: number
): void {
    const wide = Math.max(0, 1 - t * t);
    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = prevAlpha * Math.min(1, 2.4 * (1 - t));
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const width = WEAPON_BY_ID.laser.laser!.width * wide;
    strokeSegment(ctx, 0, length, colors.outline(team, "shade"), 8 + width);
    strokeSegment(ctx, 0, length, colors.fill(team), 3 + width * (19 / 26));
    strokeSegment(ctx, 0, length, colors.fill(WHITE), width * (9 / 26));

    const r = 10 + 12 * wide;
    ctx.beginPath();
    ctx.moveTo(r * 1.4, 0);
    ctx.lineTo(0, -r * 0.8);
    ctx.lineTo(-r * 0.6, 0);
    ctx.lineTo(0, r * 0.8);
    ctx.closePath();
    ctx.fillStyle = colors.fill(WHITE);
    ctx.fill();
    ctx.strokeStyle = colors.outline(team, "shade");
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.globalAlpha = prevAlpha;
}

/** Flat jagged lightning bolt along +x from 0 to `length`. */
export function drawArcEffect(
    ctx: CanvasRenderingContext2D,
    length: number,
    seed: number,
    now: number,
    colors: BodyColors,
    team: number,
    calm = false
): void {
    if (length < 1) return;
    const stepSeed = calm ? seed : seed + Math.floor(now / 80);
    const steps = Math.max(3, Math.round(length / 58));
    const bolt = new Path2D();
    bolt.moveTo(0, 0);
    let forkX = 0, forkY = 0, forkSide = 1;
    const forkStep = Math.floor(steps * 0.5);
    for (let i = 1; i < steps; i++) {
        const noise = Math.sin(stepSeed * 78.233 + i * 12.9898) * 43758.5453;
        const frac = noise - Math.floor(noise);
        const side = i % 2 ? 1 : -1;
        const x = (length * i) / steps;
        const y = side * (8 + 16 * frac);
        bolt.lineTo(x, y);
        if (i === forkStep) {
            forkX = x;
            forkY = y;
            forkSide = side;
        }
    }
    bolt.lineTo(length, 0);

    if (steps >= 4) {
        bolt.moveTo(forkX, forkY);
        bolt.lineTo(forkX + Math.min(44, length * 0.16), forkY + forkSide * 22);
    }

    const goldBolt = team === 0xffdb53;
    const tealBolt = team === 0x22ebd4;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const layers = tealBolt
        ? ([
              [colors.outline(0x0b2126, "shade"), 15],
              [colors.fill(0x0ea89d), 11.5],
              [colors.fill(0x26f5dc), 7.5],
              [colors.fill(0xeafffc), 3.4],
          ] as const)
        : ([
              [colors.outline(team, "shade"), 18],
              [colors.fill(goldBolt ? 0xb56e12 : ARC_DARK), 14],
              [colors.fill(goldBolt ? 0xffe055 : ARC_BLUE), 10],
              [colors.fill(WHITE), 4.5],
          ] as const);
    for (const [stroke, width] of layers) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.stroke(bolt);
    }
}

/** Flat repair beam along +x, with gliding crosses when healing or a slim amber ray when damaging. */
export function drawRepairBeamEffect(
    ctx: CanvasRenderingContext2D,
    length: number,
    heals: boolean,
    now: number,
    colors: BodyColors,
    team: number,
    calm = false
): void {
    if (length < 1) return;
    const pulse = calm ? 1 : 1 + 0.1 * Math.sin(now * 0.018);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (heals) {
        strokeSegment(ctx, 0, length, colors.fill(HEAL_DARK), 22);
        strokeSegment(ctx, 0, length, colors.fill(HEAL_LIGHT), 14 * pulse);
        strokeSegment(ctx, 0, length, colors.fill(HEAL_CORE), 5);

        const signs = new Path2D();
        const start = calm ? 45 : (now * 0.22) % 90;
        for (let d = start; d < length - 12; d += 90) {
            signs.rect(d - 4, -12, 8, 24);
            signs.rect(d - 12, -4, 24, 8);
        }
        ctx.strokeStyle = colors.fill(WHITE);
        ctx.lineWidth = 6.5;
        ctx.stroke(signs);
        ctx.fillStyle = colors.fill(HEAL_GREEN);
        ctx.fill(signs);
    } else {
        strokeSegment(ctx, 0, length, colors.outline(team, "shade"), 14);
        strokeSegment(ctx, 0, length, colors.fill(BEAM_WEAK), 7.5 * pulse);
        strokeSegment(ctx, 0, length, colors.fill(WHITE), 3);
    }
}

/** Harpoon tow line along +x: slack wave while flying, taut cable with clamps while holding. */
export function drawHarpoonLineEffect(
    ctx: CanvasRenderingContext2D,
    length: number,
    holds: boolean,
    now: number,
    colors: BodyColors,
    team: number,
    calm = false
): void {
    if (length < 1) return;
    const rope = new Path2D();
    rope.moveTo(0, 0);
    if (holds || calm) {
        rope.lineTo(length, 0);
    } else {
        for (let d = 20; d <= length; d += 20) {
            rope.lineTo(d, Math.sin(d * 0.02 - now * 0.02) * 9 * Math.sin((d / length) * Math.PI));
        }
        rope.lineTo(length, 0);
    }

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = colors.fill(0x4c4c4c);
    ctx.lineWidth = 13;
    ctx.stroke(rope);
    ctx.strokeStyle = colors.fill(0xc8c8c8);
    ctx.lineWidth = 5.5;
    ctx.stroke(rope);

    ctx.fillStyle = colors.fill(team);
    ctx.strokeStyle = colors.outline(team, "shade");
    ctx.lineWidth = 3.5;
    for (let d = 64; d < length - 28; d += 76) {
        const y = holds || calm ? 0 : Math.sin(d * 0.02 - now * 0.02) * 9 * Math.sin((d / length) * Math.PI);
        ctx.beginPath();
        ctx.arc(d, y, 5.5, 0, PI2);
        ctx.fill();
        ctx.stroke();
    }
}

/** Flat concentric gravity field centered at (0, 0) with three inward-winding spiral arms and team rim. */
export function drawGravityFieldEffect(
    ctx: CanvasRenderingContext2D,
    radius: number,
    t: number,
    now: number,
    colors: BodyColors,
    team: number,
    calm = false
): void {
    const shown = Math.min(1, 10 * t, 6 * (1 - t));
    if (shown <= 0.01) return;
    const prevAlpha = ctx.globalAlpha;

    // Stepped flat well discs
    for (const [share, alpha, hex] of [
        [1, 0.16, VIOLET],
        [0.64, 0.22, VIOLET],
        [0.34, 0.34, VIOLET_DARK],
    ] as const) {
        ctx.globalAlpha = prevAlpha * alpha * shown;
        ctx.fillStyle = colors.fill(hex);
        ctx.beginPath();
        ctx.arc(0, 0, radius * share, 0, PI2);
        ctx.fill();
    }

    // Three curved spiral arms winding inward in light violet
    const spin = calm ? 0 : now * 0.0014;
    ctx.lineCap = "round";
    ctx.strokeStyle = colors.fill(VIOLET_LIGHT);
    ctx.lineWidth = Math.max(5, radius * 0.032);
    ctx.globalAlpha = prevAlpha * 0.72 * shown;
    for (let i = 0; i < 3; i++) {
        const a0 = spin + (i * PI2) / 3;
        ctx.beginPath();
        for (let step = 0; step <= 10; step++) {
            const u = step / 10;
            const r = radius * (0.84 - 0.68 * u);
            const a = a0 + u * 1.45;
            const x = r * Math.cos(a), y = r * Math.sin(a);
            if (step === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
    }

    // Center hub
    ctx.globalAlpha = prevAlpha * 0.85 * shown;
    ctx.fillStyle = colors.fill(VIOLET_DARK);
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(9, radius * 0.11), 0, PI2);
    ctx.fill();

    // Outer boundary rim in team color
    ctx.globalAlpha = prevAlpha * 0.85 * shown;
    ctx.strokeStyle = colors.fill(team);
    ctx.lineWidth = Math.max(5, radius * 0.03);
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.stroke();

    ctx.globalAlpha = prevAlpha;
}

/** Live 10-cell 2×5 charge indicator painted strictly inside the Capacitor Gun's visible front bay. */
export function drawCapacitorCells(
    ctx: CanvasRenderingContext2D,
    size: number,
    width: number,
    cells: number,
    charged: number
): void {
    const { x0, x1, halfH } = capacitorMeterRect(size, width);
    const padX = 2.2, padY = 2.0, gapX = 1.6, gapY = 2.2;
    const cols = Math.max(1, Math.ceil(cells / 2));
    const cw = (x1 - x0 - padX * 2 - gapX * (cols - 1)) / cols;
    const ch = (halfH * 2 - padY * 2 - gapY) / 2;
    const full = charged >= cells;

    ctx.fillStyle = "#252c38";
    ctx.beginPath();
    ctx.roundRect(x0, -halfH, x1 - x0, halfH * 2, width * 0.06);
    ctx.fill();

    for (let i = 0; i < cells; i++) {
        const col = i >> 1, row = i & 1;
        const cx = x0 + padX + col * (cw + gapX);
        const cy = -halfH + padY + row * (ch + gapY);
        const lit = i < charged;
        ctx.fillStyle = lit ? (full ? "#ffe85c" : "#66e2ff") : "#374254";
        ctx.fillRect(cx, cy, cw, ch);
        if (lit && full) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(cx + cw * 0.25, cy + ch * 0.25, cw * 0.5, ch * 0.5);
        }
    }
}

/** Planted Lightning Rod copper pin and exact strike-radius countdown ring (in world units around `(0, 0)`). */
export function drawStormPinGround(
    ctx: CanvasRenderingContext2D,
    radius: number,
    remainingTicks: number,
    totalTicks: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean
): void {
    const progress = Math.max(0, Math.min(1, 1 - remainingTicks / Math.max(1, totalTicks)));
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");

    ctx.save();
    // Exact strike-radius ground circle
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = teamFill;
    ctx.globalAlpha = 0.14;
    ctx.fill();

    ctx.globalAlpha = 0.88;
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = teamFill;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Closing countdown ring & clockwise progress arc (calm-safe, no strobe)
    const closingR = Math.max(14, radius * (1 - progress * 0.84));
    ctx.beginPath();
    ctx.arc(0, 0, closingR, 0, PI2);
    ctx.strokeStyle = "#8a560e";
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = "#ffe047";
    ctx.lineWidth = 2.6;
    ctx.stroke();

    if (progress > 0.01) {
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(8, radius - 6), -Math.PI / 2, -Math.PI / 2 + progress * PI2);
        ctx.strokeStyle = "#ffe047";
        ctx.lineWidth = 4.5;
        ctx.stroke();
    }

    // Planted upright copper conductor pin at center
    ctx.globalAlpha = 1;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(0, 0, 15, 0, PI2);
    ctx.fillStyle = teamFill;
    ctx.fill();
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 4.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-6, 3);
    ctx.lineTo(-2.5, -30);
    ctx.lineTo(2.5, -30);
    ctx.lineTo(6, 3);
    ctx.closePath();
    ctx.fillStyle = "#df8233";
    ctx.fill();
    ctx.strokeStyle = "#753c12";
    ctx.lineWidth = 3.5;
    ctx.stroke();

    ctx.fillStyle = "#455261";
    ctx.fillRect(-7.5, -13, 15, 5);

    const orbR = calm ? 7 : 6.5 + 1.2 * Math.sin(now * 0.018);
    ctx.beginPath();
    ctx.arc(0, -32, orbR, 0, PI2);
    ctx.fillStyle = "#ffe45e";
    ctx.fill();
    ctx.strokeStyle = "#8a5d14";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
}

/** Exact length × width Wind Tunnel ground lane with team-colored rails and directional `>>>` chevrons. */
export function drawWindTunnelGround(
    ctx: CanvasRenderingContext2D,
    length: number,
    width: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean
): void {
    const half = width * 0.5;
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");

    ctx.save();
    ctx.fillStyle = teamFill;
    ctx.globalAlpha = 0.16;
    ctx.fillRect(0, -half, length, width);

    // Directional `>>>` chevrons strictly inside the tunnel
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, -half, length, width);
    ctx.clip();
    const step = 88;
    const offset = calm ? 46 : ((now * 0.22) % step);
    const arm = Math.min(24, half * 0.44);
    ctx.globalAlpha = 0.92;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let x = offset; x < length + arm; x += step) {
        if (x < 18) continue;
        ctx.beginPath();
        ctx.moveTo(x - arm, -arm);
        ctx.lineTo(x, 0);
        ctx.lineTo(x - arm, arm);
        ctx.strokeStyle = teamStroke;
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.strokeStyle = teamFill;
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.stroke();
    }
    ctx.restore();

    // Parallel top & bottom guide rails inset cleanly so edges equal exact ±width/2
    const railY = half - 3.5;
    ctx.globalAlpha = 0.94;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(0, -railY);
    ctx.lineTo(length, -railY);
    ctx.moveTo(0, railY);
    ctx.lineTo(length, railY);
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = teamFill;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Start-edge emitter node
    ctx.beginPath();
    ctx.arc(0, 0, Math.min(18, half * 0.3), 0, PI2);
    ctx.fillStyle = teamFill;
    ctx.fill();
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.restore();
}

/** Lightning Rod vertical bolt and wall-clipped strike ring (drawn in device pixels around `(sx, sy)`). */
export function drawThunderboltEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    colorHex: number,
    colors: BodyColors,
    clipPolygon: (ctx: CanvasRenderingContext2D) => void,
    reducedMotion = false
): void {
    const fade = Math.max(0, 1 - t);
    const easeOut = 1 - fade * fade;
    const fill = colors.fill(colorHex);
    const stroke = colors.outline(colorHex, "shade");

    // 1. Wall-clipped ground impact area matching exact radius
    ctx.save();
    clipPolygon(ctx);
    ctx.clip();
    ctx.globalAlpha = (reducedMotion ? 0.16 : 0.34) * fade;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(sx, sy, radius * scale, 0, PI2);
    ctx.fill();

    if (!reducedMotion) {
        ctx.globalAlpha = 0.92 * fade;
        ctx.beginPath();
        ctx.arc(sx, sy, radius * scale * (0.35 + 0.65 * easeOut), 0, PI2);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = Math.max(3, 12 * scale * fade);
        ctx.stroke();
        ctx.strokeStyle = fill;
        ctx.lineWidth = Math.max(2, 6.5 * scale * fade);
        ctx.stroke();
    }

    ctx.globalAlpha = (reducedMotion ? 0.55 : 0.7) * fade;
    ctx.beginPath();
    ctx.arc(sx, sy, radius * scale, 0, PI2);
    ctx.strokeStyle = fill;
    ctx.lineWidth = Math.max(1.5, 4 * scale);
    ctx.stroke();
    ctx.restore();

    // 2. Vertical jagged sky lightning bolt descending directly onto `(sx, sy)`
    const boltAlpha = Math.min(1, (reducedMotion ? 1.1 : 2.2) * fade);
    const boltW = 0.5 + 0.5 * fade;
    ctx.save();
    ctx.globalAlpha = boltAlpha;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(sx + 26 * scale, sy - 230 * scale);
    ctx.lineTo(sx - 18 * scale, sy - 148 * scale);
    ctx.lineTo(sx + 20 * scale, sy - 92 * scale);
    ctx.lineTo(sx - 12 * scale, sy - 38 * scale);
    ctx.lineTo(sx, sy);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(4, (reducedMotion ? 13 : 20) * scale * boltW);
    ctx.stroke();
    ctx.strokeStyle = fill;
    ctx.lineWidth = Math.max(2.5, (reducedMotion ? 7 : 12) * scale * boltW);
    ctx.stroke();
    if (!reducedMotion) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = Math.max(1.2, 4.5 * scale * boltW);
        ctx.stroke();

        // Impact ring at bolt touchdown
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(5, 22 * scale * (0.6 + 0.6 * easeOut)), 0, PI2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = Math.max(2, 6 * scale);
        ctx.stroke();
    }
    ctx.restore();
}

/** Sonic Horn wall-clipped ±halfArc sector with twin nested expanding flat crescent shockwaves. */
export function drawSonicWaveEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    angle: number,
    halfArc: number,
    radius: number,
    scale: number,
    t: number,
    colorHex: number,
    colors: BodyColors,
    calm: boolean,
    clipPolygon: (ctx: CanvasRenderingContext2D) => void
): void {
    const fade = Math.max(0, 1 - t);
    const easeOut = 1 - fade * fade;
    const fill = colors.fill(colorHex);
    const stroke = colors.outline(colorHex, "shade");

    ctx.save();
    clipPolygon(ctx);
    ctx.clip();

    // Subtle sector footprint + exact reach boundary
    ctx.globalAlpha = 0.16 * fade;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.arc(sx, sy, radius * scale, angle - halfArc, angle + halfArc);
    ctx.closePath();
    ctx.fill();

    ctx.globalAlpha = 0.65 * fade;
    ctx.strokeStyle = fill;
    ctx.lineWidth = Math.max(1.5, 3.5 * scale);
    ctx.stroke();

    // Twin expanding flat crescent wave arcs
    const rOuter = radius * scale * (calm ? 0.84 : 0.24 + 0.76 * easeOut);
    const rInner = rOuter * 0.7;
    ctx.lineCap = "round";
    for (const [r, wScale, alpha] of [[rOuter, 1, 0.95], [rInner, 0.64, 0.78]] as const) {
        if (r < 4) continue;
        ctx.globalAlpha = alpha * fade;
        ctx.beginPath();
        ctx.arc(sx, sy, r, angle - halfArc * 0.94, angle + halfArc * 0.94);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = Math.max(4, 18 * scale * wScale);
        ctx.stroke();
        ctx.strokeStyle = fill;
        ctx.lineWidth = Math.max(2.5, 11 * scale * wScale);
        ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = Math.max(1.2, 4 * scale * wScale);
        ctx.stroke();
    }
    ctx.restore();
}

/** Capacitor Gun wall-clipped concentric electric ring burst with flat radial spark spokes. */
export function drawDischargeEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    colorHex: number,
    colors: BodyColors,
    calm: boolean,
    clipPolygon: (ctx: CanvasRenderingContext2D) => void
): void {
    const fade = Math.max(0, 1 - t);
    const easeOut = 1 - fade * fade;
    const fill = colors.fill(colorHex);
    const stroke = colors.outline(colorHex, "shade");
    const curR = radius * scale * (calm ? 0.88 : 0.24 + 0.76 * easeOut);

    ctx.save();
    clipPolygon(ctx);
    ctx.clip();

    ctx.globalAlpha = 0.22 * fade;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(sx, sy, radius * scale, 0, PI2);
    ctx.fill();

    // Exact outer damage perimeter
    ctx.globalAlpha = 0.72 * fade;
    ctx.beginPath();
    ctx.arc(sx, sy, radius * scale, 0, PI2);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(2.5, 6 * scale);
    ctx.stroke();
    ctx.strokeStyle = fill;
    ctx.lineWidth = Math.max(1.5, 3 * scale);
    ctx.stroke();

    // Expanding main electric shock ring
    ctx.globalAlpha = 0.96 * fade;
    ctx.beginPath();
    ctx.arc(sx, sy, curR, 0, PI2);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(4, 16 * scale * (0.55 + 0.45 * fade));
    ctx.stroke();
    ctx.strokeStyle = fill;
    ctx.lineWidth = Math.max(2.5, 9.5 * scale * (0.55 + 0.45 * fade));
    ctx.stroke();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1.2, 3.5 * scale * (0.55 + 0.45 * fade));
    ctx.stroke();

    // 6 crisp flat radial jagged discharge bolts strictly inside curR
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
        const a = (i * PI2) / 6 + 0.25;
        const c = Math.cos(a), s = Math.sin(a);
        const nx = -s, ny = c;
        const jog = 12 * scale * (i % 2 ? 1 : -1);
        ctx.moveTo(sx + c * curR * 0.18, sy + s * curR * 0.18);
        ctx.lineTo(sx + c * curR * 0.52 + nx * jog, sy + s * curR * 0.52 + ny * jog);
        ctx.lineTo(sx + c * curR * 0.76 - nx * jog * 0.7, sy + s * curR * 0.76 - ny * jog * 0.7);
        ctx.lineTo(sx + c * curR * 0.96, sy + s * curR * 0.96);
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(3, 9 * scale);
    ctx.stroke();
    ctx.strokeStyle = "#ffe866";
    ctx.lineWidth = Math.max(1.5, 4.5 * scale);
    ctx.stroke();
    ctx.restore();
}

/** Wire Gun live electric tether between two flying copper slugs (zero Path2D allocation, calm-safe). */
export function drawWireTetherEffect(
    ctx: CanvasRenderingContext2D,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    scale: number,
    seed: number,
    now: number,
    teamHex: number,
    colors: BodyColors,
    calm: boolean
): void {
    const length = Math.hypot(bx - ax, by - ay);
    if (length < 1) return;
    const steps = Math.max(3, Math.round(length / (46 * scale)));
    const nx = -(by - ay) / length, ny = (bx - ax) / length;
    const stepSeed = calm ? seed : seed + Math.floor(now / 80);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Subtle straight centerline showing exact hit segment
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = colors.fill(teamHex);
    ctx.globalAlpha = 0.42;
    ctx.lineWidth = Math.max(2, 6 * scale);
    ctx.stroke();

    // Jagged live electric wire
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    for (let i = 1; i < steps; i++) {
        const noise = Math.sin(stepSeed * 78.233 + i * 12.9898) * 43758.5453;
        const frac = noise - Math.floor(noise);
        const off = (i % 2 ? 1 : -1) * (5 + 11 * frac) * scale;
        ctx.lineTo(ax + ((bx - ax) * i) / steps + nx * off, ay + ((by - ay) * i) / steps + ny * off);
    }
    ctx.lineTo(bx, by);

    ctx.strokeStyle = colors.outline(teamHex, "shade");
    ctx.lineWidth = Math.max(3.5, 16 * scale);
    ctx.stroke();
    ctx.strokeStyle = colors.fill(teamHex);
    ctx.lineWidth = Math.max(2.2, 10 * scale);
    ctx.stroke();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1.2, 4 * scale);
    ctx.stroke();
    ctx.restore();
}

/** Planted Frost Anchor mooring stake (circular steel collar + team-colored diamond crystal core). */
export function drawFrozenAnchorGround(
    ctx: CanvasRenderingContext2D,
    radius: number,
    teamHex: number,
    colors: BodyColors
): void {
    const r = Math.max(14, radius);
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");

    ctx.save();
    ctx.lineJoin = "round";
    // Outer metallic frost-anchor mooring ring
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.18, 0, PI2);
    ctx.fillStyle = "#d4e3ee";
    ctx.fill();
    ctx.strokeStyle = "#2b465e";
    ctx.lineWidth = Math.max(3.5, r * 0.24);
    ctx.stroke();

    // Inner dark socket
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.78, 0, PI2);
    ctx.fillStyle = "#3c5468";
    ctx.fill();

    // Bold team-colored diamond crystal core (matching weapons-frozen-sea.png)
    const d = r * 0.72;
    ctx.beginPath();
    ctx.moveTo(0, -d);
    ctx.lineTo(d, 0);
    ctx.lineTo(0, d);
    ctx.lineTo(-d, 0);
    ctx.closePath();
    ctx.fillStyle = teamFill;
    ctx.fill();
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = Math.max(2.5, r * 0.16);
    ctx.stroke();

    // Pale ice center facet
    const inner = d * 0.38;
    ctx.beginPath();
    ctx.moveTo(0, -inner);
    ctx.lineTo(inner, 0);
    ctx.lineTo(0, inner);
    ctx.lineTo(-inner, 0);
    ctx.closePath();
    ctx.fillStyle = "#eefbff";
    ctx.fill();
    ctx.restore();
}

/** Solid charge-stopping ice cable between two Frost Anchors (`-halfLen` to `+halfLen` along local x, 6-unit core). */
export function drawFrozenCableGround(
    ctx: CanvasRenderingContext2D,
    halfLen: number,
    teamHex: number,
    colors: BodyColors
): void {
    if (halfLen < 1) return;
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // Crisp dark border framing the 6-unit solid ice beam (legible on pale packice)
    ctx.beginPath();
    ctx.moveTo(-halfLen, 0);
    ctx.lineTo(halfLen, 0);
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 11;
    ctx.stroke();
    ctx.strokeStyle = "#d9f6ff";
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = teamFill;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Crystalline ice-clasp nodes along the taut barrier so it reads as solid, not a tether line
    const count = Math.max(1, Math.floor(halfLen / 55));
    for (let i = -count; i <= count; i++) {
        if (Math.abs(i) === count && count > 1) continue;
        const x = (halfLen * i) / (count + 0.5);
        ctx.beginPath();
        ctx.moveTo(x, -6.5);
        ctx.lineTo(x + 6.5, 0);
        ctx.lineTo(x, 6.5);
        ctx.lineTo(x - 6.5, 0);
        ctx.closePath();
        ctx.fillStyle = "#eefbff";
        ctx.fill();
        ctx.strokeStyle = teamStroke;
        ctx.lineWidth = 2.5;
        ctx.stroke();
    }
    ctx.restore();
}

/** Triggered Proximity Mine blast-radius warning (`radius = 190`, wall-clipped; steady under reduced motion). */
export function drawFrozenMineWarning(
    ctx: CanvasRenderingContext2D,
    radius: number,
    remainingTicks: number,
    totalTicks: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean
): void {
    const progress = Math.max(0, Math.min(1, 1 - remainingTicks / Math.max(1, totalTicks)));
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");
    const pulseAlpha = calm ? 0.2 : 0.14 + 0.12 * (0.5 + 0.5 * Math.sin(now * 0.025));

    ctx.save();
    // Exact 190-unit blast fill + bold outer ring
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = teamFill;
    ctx.globalAlpha = pulseAlpha;
    ctx.fill();

    ctx.globalAlpha = 0.92;
    ctx.strokeStyle = "#8a1e22";
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.strokeStyle = "#ff5b47";
    ctx.lineWidth = 3.2;
    ctx.stroke();

    // Inner team-colored identification dashed ring so players tell ally vs enemy minefields apart
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(10, radius - 9), 0, PI2);
    ctx.strokeStyle = teamFill;
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 12]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Closing fuse countdown ring (steady in calm mode, zero flashing)
    const closingR = Math.max(22, radius * (1 - progress * 0.82));
    ctx.beginPath();
    ctx.arc(0, 0, closingR, 0, PI2);
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = "#ffe266";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();
}

/** Underground Burrow Cannon moving crack trail along local +x (visible to both sides on all grounds). */
export function drawFrozenDrillGround(
    ctx: CanvasRenderingContext2D,
    radius: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean
): void {
    const r = Math.max(10, radius);
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");
    const flip = calm ? 1 : (Math.floor(now / 95) & 1) ? 1 : -1;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // Jagged surface ice fissure trailing behind the underground drill
    ctx.beginPath();
    ctx.moveTo(-78, 6 * flip);
    ctx.lineTo(-56, -10 * flip);
    ctx.lineTo(-34, 9 * flip);
    ctx.lineTo(-12, -7 * flip);
    ctx.lineTo(r * 1.15, 0);
    ctx.strokeStyle = "#eefbff";
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = "#1a3c57";
    ctx.lineWidth = 5;
    ctx.stroke();

    // Small lateral fracture branches & ice chips
    ctx.beginPath();
    ctx.moveTo(-56, -10 * flip);
    ctx.lineTo(-66, -22 * flip);
    ctx.moveTo(-34, 9 * flip);
    ctx.lineTo(-42, 22 * flip);
    ctx.strokeStyle = "#1a3c57";
    ctx.lineWidth = 3.5;
    ctx.stroke();

    for (const [cx, cy, cs] of [[-22, -16 * flip, 6], [-46, 16 * flip, 5]] as const) {
        ctx.beginPath();
        ctx.moveTo(cx, cy - cs);
        ctx.lineTo(cx + cs, cy);
        ctx.lineTo(cx, cy + cs);
        ctx.lineTo(cx - cs, cy);
        ctx.closePath();
        ctx.fillStyle = "#c8f2ff";
        ctx.fill();
        ctx.strokeStyle = "#1a4c70";
        ctx.lineWidth = 2.5;
        ctx.stroke();
    }

    // Leading team-colored burrowing drill nose crest & rubble chips
    ctx.beginPath();
    ctx.moveTo(r * 1.5, 0);
    ctx.lineTo(-r * 0.6, -r * 0.92);
    ctx.lineTo(-r * 0.15, 0);
    ctx.lineTo(-r * 0.6, r * 0.92);
    ctx.closePath();
    ctx.fillStyle = teamFill;
    ctx.fill();
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(r * 0.25, 0, r * 0.28, 0, PI2);
    ctx.fillStyle = "#eefbff";
    ctx.fill();
    ctx.restore();
}

/** Burrow Cannon surfacing eruption warning (`radius = 110`, wall-clipped, counts down 7 → 0 ticks). */
export function drawFrozenEruptionGround(
    ctx: CanvasRenderingContext2D,
    radius: number,
    remainingTicks: number,
    totalTicks: number,
    teamHex: number,
    colors: BodyColors
): void {
    const progress = Math.max(0, Math.min(1, 1 - remainingTicks / Math.max(1, totalTicks)));
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");

    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    // Exact 110-unit blast area
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = teamFill;
    ctx.globalAlpha = 0.2;
    ctx.fill();

    ctx.globalAlpha = 0.94;
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.strokeStyle = teamFill;
    ctx.lineWidth = 3.2;
    ctx.stroke();

    // Expanding ground-split fracture ring
    const curR = Math.max(16, radius * (0.28 + 0.72 * progress));
    ctx.beginPath();
    ctx.arc(0, 0, curR, 0, PI2);
    ctx.strokeStyle = "#1a3c57";
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = "#eefbff";
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // 5 radial ground cracks shooting out from center
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
        const a = (i * PI2) / 5 + 0.3;
        const c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
        ctx.moveTo(c * 14, s * 14);
        ctx.lineTo(c * radius * 0.52 + nx * 7, s * radius * 0.52 + ny * 7);
        ctx.lineTo(c * radius * 0.88, s * radius * 0.88);
    }
    ctx.strokeStyle = "#1a3c57";
    ctx.lineWidth = 4;
    ctx.stroke();

    // Central breaching drill tip rising out of fractured ice collar
    const tipR = 14 + 14 * progress;
    ctx.beginPath();
    ctx.arc(0, 0, tipR * 1.15, 0, PI2);
    ctx.fillStyle = "#cdeef9";
    ctx.fill();
    ctx.strokeStyle = "#1a4c70";
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, -tipR * 1.1);
    ctx.lineTo(tipR * 0.82, tipR * 0.72);
    ctx.lineTo(-tipR * 0.82, tipR * 0.72);
    ctx.closePath();
    ctx.fillStyle = teamFill;
    ctx.fill();
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.restore();
}

/** Fog Cannon drifting cold-mist cloud (`radius = 240`, wall-clipped, ally cyan vs enemy frost-rose, zero Path2D alloc). */
export function drawFrozenFogGround(
    ctx: CanvasRenderingContext2D,
    radius: number,
    remainingTicks: number,
    totalTicks: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean
): void {
    const life = Math.max(0, Math.min(1, remainingTicks / Math.max(1, totalTicks)));
    const fade = life < 0.12 ? life / 0.12 : 1;
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");
    const spin = calm ? 0 : now * 0.00025;

    ctx.save();
    ctx.globalAlpha = fade;

    // Exact 240-unit circular cold-fog area fill + crisp dark-rimmed boundary (legible on pale packice)
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = teamFill;
    ctx.globalAlpha = 0.24 * fade;
    ctx.fill();

    // Smooth billowing puffy cloud silhouette strictly inside `radius` (zero jagged corners, zero blur)
    const lobes = 10;
    const valleyR = radius * 0.87;
    const crestR = radius * 1.045;
    ctx.beginPath();
    for (let i = 0; i < lobes; i++) {
        const a0 = spin + (i * PI2) / lobes;
        const a1 = spin + ((i + 1) * PI2) / lobes;
        const amid = (a0 + a1) * 0.5;
        if (i === 0) ctx.moveTo(valleyR * Math.cos(a0), valleyR * Math.sin(a0));
        ctx.quadraticCurveTo(crestR * Math.cos(amid), crestR * Math.sin(amid), valleyR * Math.cos(a1), valleyR * Math.sin(a1));
    }
    ctx.closePath();
    ctx.fillStyle = "#eefbff";
    ctx.globalAlpha = 0.28 * fade;
    ctx.fill();
    ctx.globalAlpha = 0.88 * fade;
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = teamFill;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Exact outer radius dashed circle + remaining-duration arc
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.globalAlpha = 0.52 * fade;
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 14]);
    ctx.stroke();
    ctx.setLineDash([]);

    if (life > 0.01 && life < 0.99) {
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(10, radius - 10), -Math.PI / 2, -Math.PI / 2 + life * PI2);
        ctx.globalAlpha = 0.72 * fade;
        ctx.strokeStyle = "#eefbff";
        ctx.lineWidth = 3.5;
        ctx.stroke();
    }

    // Three flat 6-spoke frost snowflakes inside the cloud (matching weapons-frozen-sea.png)
    const flakeSpin = calm ? 0 : now * 0.0005;
    ctx.lineCap = "round";
    for (const [fx, fy, fr] of [
        [-radius * 0.34, -radius * 0.16, 26],
        [radius * 0.28, radius * 0.2, 22],
        [radius * 0.24, -radius * 0.34, 17],
    ] as const) {
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(flakeSpin);
        ctx.beginPath();
        for (let k = 0; k < 3; k++) {
            const a = (k * Math.PI) / 3;
            ctx.moveTo(-fr * Math.cos(a), -fr * Math.sin(a));
            ctx.lineTo(fr * Math.cos(a), fr * Math.sin(a));
        }
        ctx.globalAlpha = 0.9 * fade;
        ctx.strokeStyle = teamStroke;
        ctx.lineWidth = 7.5;
        ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 3.2;
        ctx.stroke();
        ctx.restore();
    }
    ctx.restore();
}

/** Frozen Sea wall-clipped icy crystal shatter burst (`VisualEventKind.FrozenBurst`, calm-safe). */
export function drawFrozenBurstEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    colorHex: number,
    colors: BodyColors,
    calm: boolean,
    clipPolygon: (ctx: CanvasRenderingContext2D) => void
): void {
    const fade = Math.max(0, 1 - t);
    const easeOut = 1 - fade * fade;
    const fill = colors.fill(colorHex);
    const curR = radius * scale * (calm ? 0.88 : 0.28 + 0.72 * easeOut);

    ctx.save();
    clipPolygon(ctx);
    ctx.clip();

    // Wall-clipped exact-radius frost flash disc
    ctx.globalAlpha = 0.26 * fade;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(sx, sy, radius * scale, 0, PI2);
    ctx.fill();

    // Exact outer blast perimeter ring
    ctx.globalAlpha = 0.78 * fade;
    ctx.beginPath();
    ctx.arc(sx, sy, radius * scale, 0, PI2);
    ctx.strokeStyle = "#1b4e73";
    ctx.lineWidth = Math.max(2.5, 6 * scale);
    ctx.stroke();
    ctx.strokeStyle = fill;
    ctx.lineWidth = Math.max(1.5, 3 * scale);
    ctx.stroke();

    // Expanding faceted 8-point frost-crystal star shockwave
    ctx.globalAlpha = 0.96 * fade;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
        const a = (i * PI2) / 16 + 0.2;
        const r = curR * (i % 2 ? 0.74 : 0.98);
        const x = sx + r * Math.cos(a), y = sy + r * Math.sin(a);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = "#1b4e73";
    ctx.lineWidth = Math.max(3.5, 13 * scale * (0.55 + 0.45 * fade));
    ctx.stroke();
    ctx.strokeStyle = fill;
    ctx.lineWidth = Math.max(2, 7.5 * scale * (0.55 + 0.45 * fade));
    ctx.stroke();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1.2, 3 * scale * (0.55 + 0.45 * fade));
    ctx.stroke();

    // 6 crisp diamond ice shards radiating strictly inside `curR`
    for (let i = 0; i < 6; i++) {
        const a = (i * PI2) / 6 + 0.52;
        const c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
        const d0 = curR * 0.42, d1 = curR * 0.9, w = Math.max(3, 10 * scale);
        ctx.beginPath();
        ctx.moveTo(sx + c * d1, sy + s * d1);
        ctx.lineTo(sx + c * ((d0 + d1) * 0.5) + nx * w, sy + s * ((d0 + d1) * 0.5) + ny * w);
        ctx.lineTo(sx + c * d0, sy + s * d0);
        ctx.lineTo(sx + c * ((d0 + d1) * 0.5) - nx * w, sy + s * ((d0 + d1) * 0.5) - ny * w);
        ctx.closePath();
        ctx.fillStyle = "#eefbff";
        ctx.fill();
        ctx.strokeStyle = "#1b4e73";
        ctx.lineWidth = Math.max(1.5, 3.5 * scale);
        ctx.stroke();
    }
    ctx.restore();
}
