import {
    parsePitMark,
    SCRATCH_MARK,
    WARN_CHARGE_STROKE,
    WARN_CONTROL_STROKE,
    WARN_SKILL,
    WARN_SKILL_STROKE,
    warnStrokeWidth,
} from "./attackWarnings";

const PI = Math.PI;
const PI2 = PI * 2;
const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

// Unified quiet warning strokes + existing live Pyramid effect colors.
const WARN = WARN_SKILL;
const WARN_STROKE = WARN_SKILL_STROKE;
const CHARGE_STROKE = WARN_CHARGE_STROKE;
const CONTROL_STROKE = WARN_CONTROL_STROKE;
const URGENT_DARK = "#5e1c1f";
const URGENT_PALE = "#ffb3b6";
const SOLAR_DARK = "#592506";
const SOLAR_OUT = "#ff8c1a";
const SOLAR_MID = "#ffda44";
const SOLAR_CORE = "#fffbe0";
const SAFE_DARK = "#4a2d05";
const SAFE_GOLD = "#ffda47";
const SAFE_CORE = "#fffbe0";
const TIME_DARK = "#0e3038";
const TIME_TEAL = "#2ec4b6";
const TIME_BRIGHT = "#7df5e8";
const SAND_DARK = "#452c0c";
const SAND_GOLD = "#f0be42";
const SAND_BRIGHT = "#ffe68a";
const SLASH_DARK = "#10323a";
const SLASH_MID = "#3ee0d4";
const SLASH_CORE = "#fff9d6";
const SLASH_FRACS = [0.35, 0.7] as const;

/** Flat two-tone directional chevron at `(cx, cy)` pointing along unit `(dx, dy)`. */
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
 * Draws Pyramid mob & Boss Pharaoh telegraphs, live attacks, blackout danger/safe circles,
 * sandglass time fields, quicksand pull rings, coffin corridors, and jackal landing markers.
 * Returns true if handled; leaves all other zones untouched.
 * Zero per-frame Path2D allocations, zero gradients, zero shadowBlur, exact server hitbox bounds.
 */
export function drawPyramidWarning(
    ctx: CanvasRenderingContext2D,
    name: string,
    length: number,
    age: number,
    now: number,
    calm: boolean,
    pyramid: boolean,
    scale = 0.38
): boolean {
    if (!parsePitMark(name, SCRATCH_MARK)) return false;
    const kind = SCRATCH_MARK.kind, width = SCRATCH_MARK.p3, state = SCRATCH_MARK.p4, w = SCRATCH_MARK.w;
    const t = clamp01(age);

    // --- 1. Unconditional Pyramid-exclusive semantic tags (safe in every zone & unit tests) ---

    if (kind === "circle" && width === "dark") {
        drawBlackoutDark(ctx, length, t, scale);
        return true;
    }
    if (kind === "circle" && width === "light") {
        drawBlackoutLight(ctx, length, t);
        return true;
    }
    if (kind === "circle" && width === "landing") {
        drawJackalLanding(ctx, length, t, scale);
        return true;
    }
    if (kind === "circle" && width === "time") {
        if (state === "live") drawTimeLive(ctx, length, t, now, calm);
        else drawTimeWarn(ctx, length, t, scale);
        return true;
    }
    if (kind === "ring" && width === "sand") {
        drawQuicksandRing(ctx, length, scale);
        return true;
    }

    // --- 2. Pyramid-zone dark-readable ground effects & telegraphs ---
    if (!pyramid) return false;

    if (kind === "sector" && state === "live" && w > 0) {
        drawCoffinPullSector(ctx, length, w, now, calm);
        return true;
    }
    if (kind === "lane" && state === "live" && w > 0) {
        if (w >= 65) drawJackalLungeSlash(ctx, length, w, t);
        else drawSunBeam(ctx, length, w, now, calm);
        return true;
    }
    if (kind === "dash" && state === "coffin" && w > 0) {
        drawCoffinCorridor(ctx, length, w, t, scale);
        return true;
    }

    return false;
}

/** Pharaoh Blackout danger zone (`circle:dark`, r = 1500): flat Skill-red fill + single border. */
function drawBlackoutDark(ctx: CanvasRenderingContext2D, radius: number, t: number, scale: number): void {
    if (radius <= 1) return;
    const sw = warnStrokeWidth(scale);

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(230, 88, 93, 0.18)";
    ctx.fill();

    // Expanding detonation progress disc (no stroke on progress front)
    const waveR = radius * t;
    if (waveR > 8) {
        ctx.beginPath();
        ctx.arc(0, 0, waveR, 0, PI2);
        ctx.fillStyle = "rgba(230, 88, 93, 0.24)";
        ctx.fill();
    }

    // Single same-hue outer perimeter on exact blast radius
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.strokeStyle = WARN_STROKE;
    ctx.lineWidth = Math.max(sw, 6.5);
    ctx.stroke();
    ctx.restore();
}

/** Pharaoh Blackout safe light circle (`circle:light`, r = 170): unmistakable golden sanctuary beacon over dark red. */
function drawBlackoutLight(ctx: CanvasRenderingContext2D, radius: number, t: number): void {
    if (radius <= 1) return;
    const rimW = 16;
    const rimR = Math.max(4, radius - rimW * 0.5);

    ctx.save();
    // Bright golden-ivory sanctuary pool punching cleanly out of both dark blackout & warm sandstone
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(255, 244, 178, 0.56)";
    ctx.fill();

    // Inner bright solar sanctuary core
    const innerR = radius * 0.54;
    ctx.beginPath();
    ctx.arc(0, 0, innerR, 0, PI2);
    ctx.fillStyle = "rgba(255, 253, 232, 0.52)";
    ctx.fill();
    ctx.strokeStyle = SAFE_DARK;
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.strokeStyle = SAFE_CORE;
    ctx.lineWidth = 2.8;
    ctx.stroke();

    // Crisp flat 8-point Egyptian Sun-Star sanctuary emblem at center
    const starOut = Math.min(46, radius * 0.3);
    const starIn = starOut * 0.45;
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
        const a = (i * PI2) / 16;
        const r = i % 2 ? starIn : starOut;
        if (i) ctx.lineTo(r * Math.cos(a), r * Math.sin(a));
        else ctx.moveTo(r * Math.cos(a), r * Math.sin(a));
    }
    ctx.closePath();
    ctx.fillStyle = SAFE_CORE;
    ctx.fill();
    ctx.strokeStyle = SAFE_DARK;
    ctx.lineWidth = 4;
    ctx.stroke();

    // Four inward sanctuary chevrons inside the safe rim ("STEP HERE")
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 0; i < 4; i++) {
        const a = (i * PI) / 2;
        const c = Math.cos(a), s = Math.sin(a);
        const r = radius - 30;
        drawChevron(ctx, r * c, r * s, -c, -s, 14, 12, SAFE_DARK, 9, SAFE_CORE, 4);
    }

    // Exact triple-band safe sanctuary rim strictly inside r = radius
    ctx.lineCap = "butt";
    ctx.beginPath();
    ctx.arc(0, 0, rimR, 0, PI2);
    ctx.strokeStyle = SAFE_DARK;
    ctx.lineWidth = rimW;
    ctx.stroke();
    ctx.strokeStyle = SAFE_GOLD;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = SAFE_CORE;
    ctx.lineWidth = 3.2;
    ctx.stroke();

    // Remaining-duration countdown arc inside the rim before the safe circle shifts
    if (t > 0.01 && t < 0.99) {
        const rem = 1 - t;
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(4, radius - 18), -PI / 2, -PI / 2 + rem * PI2);
        ctx.strokeStyle = SAFE_DARK;
        ctx.lineWidth = 8;
        ctx.stroke();
        ctx.strokeStyle = SAFE_CORE;
        ctx.lineWidth = 4;
        ctx.stroke();
    }
    ctx.restore();
}

/** Jackal Guard ambush landing marker (`circle:landing`, r = Jackal body radius, +x = lunge direction). */
function drawJackalLanding(ctx: CanvasRenderingContext2D, radius: number, t: number, scale: number): void {
    if (radius <= 1) return;
    const sw = warnStrokeWidth(scale);
    const minPx = 1.5 / Math.max(0.12, scale);
    const baseA = ctx.globalAlpha;

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(230, 88, 93, 0.18)";
    ctx.fill();

    // Stylized Jackal ear silhouette facing +x (identifies ambush direction without arrows)
    const s = radius * 0.64;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(s * 1.12, 0);
    ctx.lineTo(s * 0.2, -s * 0.42);
    ctx.lineTo(-s * 0.64, -s * 0.74);
    ctx.lineTo(-s * 0.26, -s * 0.18);
    ctx.lineTo(-s * 0.48, 0);
    ctx.lineTo(-s * 0.26, s * 0.18);
    ctx.lineTo(-s * 0.64, s * 0.74);
    ctx.lineTo(s * 0.2, s * 0.42);
    ctx.closePath();
    ctx.fillStyle = "rgba(230, 88, 93, 0.30)";
    ctx.fill();
    ctx.strokeStyle = WARN_STROKE;
    ctx.globalAlpha = baseA * 0.82;
    ctx.lineWidth = Math.max(minPx, sw * 0.72);
    ctx.stroke();

    // Single same-hue closing ring (matches Drop style)
    const lockR = radius * (1 - 0.85 * t);
    if (lockR > 2) {
        ctx.globalAlpha = baseA * 0.90;
        ctx.lineWidth = Math.max(minPx, sw * 0.82);
        ctx.beginPath();
        ctx.arc(0, 0, lockR, 0, PI2);
        ctx.stroke();
    }

    // Exact landing perimeter (single same-hue stroke, no dashes)
    ctx.globalAlpha = baseA;
    ctx.lineWidth = sw;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.stroke();
    ctx.restore();
}

/** Sandglass slow-time circle warning (`circle:time`, r = 380 / 560): Control double ring + clock ticks. */
function drawTimeWarn(ctx: CanvasRenderingContext2D, radius: number, t: number, scale: number): void {
    if (radius <= 1) return;
    const sw = warnStrokeWidth(scale);
    const minPx = 1.5 / Math.max(0.12, scale);
    const inset = Math.min(Math.max(sw * 2.8, 16), radius * 0.24);
    const baseA = ctx.globalAlpha;

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(82, 176, 224, 0.17)";
    ctx.fill();

    if (t > 0.01) {
        ctx.beginPath();
        ctx.arc(0, 0, radius * t, 0, PI2);
        ctx.fillStyle = "rgba(82, 176, 224, 0.22)";
        ctx.fill();
    }

    // Outer exact hitbox ring
    ctx.strokeStyle = CONTROL_STROKE;
    ctx.globalAlpha = baseA;
    ctx.lineWidth = sw;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.stroke();

    // Inset inner ring + 12 subtle clock-face hour ticks (no dashes, no black outline)
    const innerR = radius - inset;
    if (innerR >= 8) {
        ctx.globalAlpha = baseA * 0.78;
        ctx.lineWidth = Math.max(minPx, sw * 0.72);
        ctx.beginPath();
        ctx.arc(0, 0, innerR, 0, PI2);
        ctx.stroke();

        ctx.lineCap = "round";
        ctx.beginPath();
        for (let i = 0; i < 12; i++) {
            const a = (i * PI2) / 12;
            const len = i % 3 === 0 ? 20 : 11;
            ctx.moveTo((innerR - len) * Math.cos(a), (innerR - len) * Math.sin(a));
            ctx.lineTo(innerR * Math.cos(a), innerR * Math.sin(a));
        }
        ctx.stroke();
    }
    ctx.restore();
}

/** Sandglass active slow-time field (`circle:time:live`, r = 380 / 560): bold clock-face remaining-time countdown. */
function drawTimeLive(ctx: CanvasRenderingContext2D, radius: number, t: number, now: number, calm: boolean): void {
    if (radius <= 1) return;
    const rem = 1 - t;
    const urgent = t >= 0.8;
    const rimW = 16;
    const rimR = Math.max(4, radius - rimW * 0.5);

    ctx.save();
    // Clean low-density flat chrono tint so projectiles & final burst circle stay crystal clear
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = urgent ? "rgba(255, 118, 72, 0.14)" : "rgba(36, 178, 188, 0.15)";
    ctx.fill();

    // Subtle inner half-radius chrono ring (also aligns cleanly with Super Sandglass innerRadius = 0.5r)
    const midR = radius * 0.5;
    ctx.beginPath();
    ctx.arc(0, 0, midR, 0, PI2);
    ctx.setLineDash([18, 16]);
    ctx.strokeStyle = urgent ? "rgba(255, 110, 96, 0.45)" : "rgba(125, 245, 232, 0.42)";
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.setLineDash([]);

    // Four reverse-drifting slow-time ticks on the inner ring
    const spin = calm ? 0 : (-now * 0.0007) % PI2;
    ctx.lineCap = "round";
    for (let i = 0; i < 4; i++) {
        const a = spin + (i * PI) / 2;
        const c = Math.cos(a), s = Math.sin(a);
        drawChevron(ctx, midR * c, midR * s, s, -c, 11, 10, TIME_DARK, 7, TIME_BRIGHT, 3);
    }

    // 12 clock-face dial ticks inset cleanly from perimeter
    ctx.beginPath();
    for (let i = 0; i < 12; i++) {
        const a = (i * PI2) / 12;
        const len = i % 3 === 0 ? 28 : 15;
        ctx.moveTo((radius - 14 - len) * Math.cos(a), (radius - 14 - len) * Math.sin(a));
        ctx.lineTo((radius - 14) * Math.cos(a), (radius - 14) * Math.sin(a));
    }
    ctx.strokeStyle = TIME_DARK;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.strokeStyle = urgent ? URGENT_PALE : TIME_BRIGHT;
    ctx.lineWidth = 3.2;
    ctx.stroke();

    // Base dark-anchored perimeter ring
    ctx.lineCap = "butt";
    ctx.beginPath();
    ctx.arc(0, 0, rimR, 0, PI2);
    ctx.strokeStyle = TIME_DARK;
    ctx.lineWidth = rimW;
    ctx.stroke();
    ctx.strokeStyle = TIME_TEAL;
    ctx.lineWidth = 6.5;
    ctx.stroke();

    // Bold REMAINING-TIME countdown arc sweeping `(1 - t) * PI2` clockwise from 12 o'clock
    if (rem > 0.01) {
        const start = -PI / 2;
        const end = start + rem * PI2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(0, 0, rimR, start, end);
        ctx.strokeStyle = urgent ? URGENT_DARK : SAFE_DARK;
        ctx.lineWidth = 17;
        ctx.stroke();
        ctx.strokeStyle = urgent ? WARN : SAFE_GOLD;
        ctx.lineWidth = 10;
        ctx.stroke();
        ctx.strokeStyle = urgent ? URGENT_PALE : SAFE_CORE;
        ctx.lineWidth = 3.2;
        ctx.stroke();

        // Crisp clock-hand pointer marking the exact remaining-time angle
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo((radius - 20) * Math.cos(end), (radius - 20) * Math.sin(end));
        ctx.strokeStyle = "rgba(14, 48, 56, 0.55)";
        ctx.lineWidth = 7;
        ctx.stroke();
        ctx.strokeStyle = urgent ? "rgba(255, 110, 110, 0.85)" : "rgba(255, 224, 92, 0.78)";
        ctx.lineWidth = 3;
        ctx.stroke();
    }
    ctx.restore();
}

/** Pharaoh Quicksand Array outer pull ring (`ring:sand`, r = 320): Control double solid ring. */
function drawQuicksandRing(ctx: CanvasRenderingContext2D, radius: number, scale: number): void {
    if (radius <= 1) return;
    const sw = warnStrokeWidth(scale);
    const minPx = 1.5 / Math.max(0.12, scale);
    const inset = Math.min(Math.max(sw * 2.8, 16), radius * 0.24);
    const baseA = ctx.globalAlpha;

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(82, 176, 224, 0.15)";
    ctx.fill();

    ctx.strokeStyle = CONTROL_STROKE;
    ctx.globalAlpha = baseA;
    ctx.lineWidth = sw;
    ctx.stroke();

    if (radius - inset >= 6) {
        ctx.globalAlpha = baseA * 0.78;
        ctx.lineWidth = Math.max(minPx, sw * 0.72);
        ctx.beginPath();
        ctx.arc(0, 0, radius - inset, 0, PI2);
        ctx.stroke();
    }
    ctx.restore();
}

/** Sarcophagus active tomb traction fan (`sector:35:live`, r = 420 scaled): inward golden pull arcs & chevrons. */
function drawCoffinPullSector(ctx: CanvasRenderingContext2D, length: number, halfDeg: number, now: number, calm: boolean): void {
    if (length <= 1) return;
    const half = (halfDeg * PI) / 180;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, length, -half, half);
    ctx.closePath();
    ctx.fillStyle = "rgba(224, 166, 60, 0.22)";
    ctx.fill();

    ctx.save();
    ctx.clip();
    // Inward-scrolling golden traction bands pulling TOWARD the Sarcophagus mouth at (0, 0)
    const step = 110;
    const offset = calm ? 72 : step - ((now * 0.22) % step);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let r = offset; r < length - 10; r += step) {
        if (r < 28) continue;
        const span = half * 0.78;
        ctx.beginPath();
        ctx.arc(0, 0, r, -span, span);
        ctx.strokeStyle = SAND_DARK;
        ctx.lineWidth = 10;
        ctx.stroke();
        ctx.strokeStyle = SAND_BRIGHT;
        ctx.lineWidth = 4.5;
        ctx.stroke();
        // Inward chevron pointing back to (0, 0)
        drawChevron(ctx, r, 0, -1, 0, 16, 14, SAND_DARK, 8.5, SAFE_CORE, 3.8);
    }
    // Exact sector perimeter clipped strictly inside hitbox
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, length, -half, half);
    ctx.closePath();
    ctx.strokeStyle = SAND_DARK;
    ctx.lineWidth = 16;
    ctx.stroke();
    ctx.strokeStyle = SAND_GOLD;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
}

/** Obelisk & Pharaoh blazing flat Egyptian Solar Beam (`lane:40/46/48/50:live`, exact `[0, length] × [-w/2, +w/2]`). */
function drawSunBeam(ctx: CanvasRenderingContext2D, length: number, width: number, now: number, calm: boolean): void {
    if (length <= 0.5 || width <= 0.5) return;
    const half = width * 0.5;
    const rim = Math.min(4.5, half * 0.22);
    const mid = Math.min(9, half * 0.44);
    const coreH = Math.max(3.5, half * 0.34);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, -half, length, width);
    ctx.clip();

    // Crisp 4-tier flat solar beam bands (no gradients, razor-sharp on dark shadow & bright sandstone)
    ctx.fillStyle = SOLAR_DARK;
    ctx.fillRect(0, -half, length, width);
    ctx.fillStyle = SOLAR_OUT;
    ctx.fillRect(0, -half + rim, length, Math.max(2, width - rim * 2));
    ctx.fillStyle = SOLAR_MID;
    ctx.fillRect(0, -half + mid, length, Math.max(2, width - mid * 2));
    ctx.fillStyle = SOLAR_CORE;
    ctx.fillRect(0, -coreH, length, coreH * 2);

    // Outward-surging solar lance chevrons along the beam
    if (length > 64) {
        const step = 128;
        const offset = calm ? 64 : (now * 0.42) % step;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (let x = offset; x < length - 12; x += step) {
            drawChevron(ctx, x, 0, 1, 0, half * 0.56, 16, SOLAR_OUT, 6.5, SOLAR_CORE, 2.8);
        }
    }

    // Emitter solar flare cap at x = 0 and wall-impact flare at x = length
    ctx.fillStyle = SOLAR_CORE;
    ctx.fillRect(0, -half + rim, Math.min(14, length * 0.2), Math.max(2, width - rim * 2));
    if (length > 20) {
        ctx.fillRect(length - 10, -half + rim, 10, Math.max(2, width - rim * 2));
    }
    ctx.restore();
}

/** Jackal Guard active ambush lunge slash (`lane:70/80:live`, 6-tick swift turquoise-gold blade flash). */
function drawJackalLungeSlash(ctx: CanvasRenderingContext2D, length: number, width: number, t: number): void {
    if (length <= 0.5 || width <= 0.5) return;
    const half = width * 0.5;
    const alpha = Math.max(0.25, 1 - 0.58 * t);

    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.beginPath();
    ctx.rect(0, -half, length, width);
    ctx.clip();

    // Outer dark obsidian-teal slash frame + vivid turquoise wind-blade body
    ctx.fillStyle = SLASH_DARK;
    ctx.fillRect(0, -half, length, width);
    ctx.fillStyle = SLASH_MID;
    ctx.fillRect(4, -half + 4, Math.max(2, length - 8), Math.max(2, width - 8));

    // Tapered razor-sharp white-gold khopesh blade streak down the exact lunge axis
    ctx.beginPath();
    ctx.moveTo(0, -half * 0.42);
    ctx.lineTo(length * 0.82, -half * 0.24);
    ctx.lineTo(length, 0);
    ctx.lineTo(length * 0.82, half * 0.24);
    ctx.lineTo(0, half * 0.42);
    ctx.closePath();
    ctx.fillStyle = SLASH_CORE;
    ctx.fill();

    // Twin wind-slash chevrons emphasizing speed
    if (length > 90) {
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (let idx = 0; idx < SLASH_FRACS.length; idx++) {
            drawChevron(ctx, length * SLASH_FRACS[idx], 0, 1, 0, half * 0.62, 22, SLASH_DARK, 8, SAFE_GOLD, 3.6);
        }
    }
    ctx.restore();
}

/** Pharaoh Coffin March & Second Dynasty sliding-coffin corridor (`dash:160:coffin`): Charge orange + coffin prow. */
function drawCoffinCorridor(ctx: CanvasRenderingContext2D, length: number, width: number, t: number, scale: number): void {
    if (length <= 0.5 || width <= 0.5) return;
    const half = width * 0.5;
    const total = length + width;
    const sw = warnStrokeWidth(scale);
    const minPx = 1.5 / Math.max(0.12, scale);
    const baseA = ctx.globalAlpha;

    ctx.save();
    // Base rounded capsule fill
    ctx.beginPath();
    ctx.roundRect(-half, -half, total, width, half);
    ctx.fillStyle = "rgba(235, 147, 66, 0.22)";
    ctx.fill();

    // Sliding body-shadow progress with full body-width semicircular front (no chevrons)
    if (t > 0.01) {
        ctx.beginPath();
        ctx.roundRect(-half, -half, width + length * t, width, half);
        ctx.fillStyle = "rgba(235, 147, 66, 0.30)";
        ctx.fill();
    }

    // Subtle solid inset tomb rails distinguishing Coffin March from generic dashes (no dashes, no black stroke)
    const railY = half - Math.max(16, width * 0.14);
    if (railY > 8 && length > 30) {
        ctx.globalAlpha = baseA * 0.52;
        ctx.strokeStyle = CHARGE_STROKE;
        ctx.lineWidth = Math.max(minPx, sw * 0.65);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(0, -railY); ctx.lineTo(length, -railY);
        ctx.moveTo(0, railY); ctx.lineTo(length, railY);
        ctx.stroke();
    }

    // Stylized coffin-prow silhouette at launch origin (`x = 0`, single same-hue border)
    ctx.globalAlpha = baseA;
    ctx.beginPath();
    ctx.moveTo(42, 0);
    ctx.lineTo(14, -30);
    ctx.lineTo(-34, -18);
    ctx.lineTo(-34, 18);
    ctx.lineTo(14, 30);
    ctx.closePath();
    ctx.fillStyle = "rgba(235, 147, 66, 0.52)";
    ctx.fill();
    ctx.strokeStyle = CHARGE_STROKE;
    ctx.lineWidth = sw;
    ctx.lineJoin = "round";
    ctx.stroke();

    // Single same-hue Charge-orange outer capsule rim
    ctx.globalAlpha = baseA;
    ctx.beginPath();
    ctx.roundRect(-half, -half, total, width, half);
    ctx.strokeStyle = CHARGE_STROKE;
    ctx.lineWidth = sw;
    ctx.stroke();
    ctx.restore();
}
