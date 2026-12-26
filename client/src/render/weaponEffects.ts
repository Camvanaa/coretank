import { WEAPON_BY_ID } from "../../../shared/src/catalog/weapons";
import type { BodyColors } from "./mobParts";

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

    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const [stroke, width] of [
        [colors.outline(team, "shade"), 18],
        [colors.fill(ARC_DARK), 14],
        [colors.fill(ARC_BLUE), 10],
        [colors.fill(WHITE), 4.5],
    ] as const) {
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
