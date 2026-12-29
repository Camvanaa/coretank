const PI = Math.PI;
const PI2 = PI * 2;
const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

// High-contrast flat warning palette designed for readability on BOTH pitch-dark shadow and warm sandstone.
const WARN_DARK = "#4a0d14";
const WARN = "#ff525c";
const WARN_PALE = "#ffd8da";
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
    pyramid: boolean
): boolean {
    const [, , kind, width, state] = name.split(":");
    const w = Number(width);
    const t = clamp01(age);

    // --- 1. Unconditional Pyramid-exclusive semantic tags (safe in every zone & unit tests) ---

    if (kind === "circle" && width === "dark") {
        drawBlackoutDark(ctx, length, t);
        return true;
    }
    if (kind === "circle" && width === "light") {
        drawBlackoutLight(ctx, length, t);
        return true;
    }
    if (kind === "circle" && width === "landing") {
        drawJackalLanding(ctx, length, t);
        return true;
    }
    if (kind === "circle" && width === "time") {
        if (state === "live") drawTimeLive(ctx, length, t, now, calm);
        else drawTimeWarn(ctx, length, t);
        return true;
    }
    if (kind === "ring" && width === "sand") {
        drawQuicksandRing(ctx, length, now, calm);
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
        drawCoffinCorridor(ctx, length, w, t, now, calm);
        return true;
    }
    if (kind === "dash" && !state && w > 0) {
        drawPyramidDashWarn(ctx, length, w, t);
        return true;
    }
    if (kind === "lane" && !state && w > 0) {
        drawPyramidLaneWarn(ctx, length, w, t);
        return true;
    }
    if (kind === "sector" && !state && w > 0) {
        drawPyramidSectorWarn(ctx, length, w, t);
        return true;
    }
    if (kind === "circle" && !width) {
        drawPyramidCircleWarn(ctx, length, t);
        return true;
    }
    if (kind === "ring" && !width) {
        drawPyramidPullRing(ctx, length, now, calm);
        return true;
    }
    if (kind === "band" && !state && w > 0) {
        drawPyramidBandWarn(ctx, length, w, t);
        return true;
    }

    return false;
}

/** Pharaoh Blackout danger zone (`circle:dark`, r = 1500): readable in pitch darkness without obscuring Boss/tanks. */
function drawBlackoutDark(ctx: CanvasRenderingContext2D, radius: number, t: number): void {
    if (radius <= 1) return;
    const k = Math.max(0.55, Math.min(1, radius / 1200));
    const rimW = 24 * k;
    const rimR = Math.max(4, radius - rimW * 0.5);

    ctx.save();
    // Single flat eclipse crimson wash across the entire blast hall
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(170, 22, 38, 0.22)";
    ctx.fill();

    // Expanding countdown detonation wave so players anywhere in the 1500-radius hall feel exact 30-tick timing
    const waveR = radius * t;
    if (waveR > 8) {
        ctx.beginPath();
        ctx.arc(0, 0, waveR, 0, PI2);
        ctx.fillStyle = "rgba(224, 42, 60, 0.12)";
        ctx.fill();
        ctx.strokeStyle = WARN_DARK;
        ctx.lineWidth = 14 * k;
        ctx.stroke();
        ctx.strokeStyle = WARN;
        ctx.lineWidth = 7 * k;
        ctx.stroke();
        ctx.strokeStyle = WARN_PALE;
        ctx.lineWidth = 2.4 * k;
        ctx.stroke();
    }

    // Subtle concentric eclipse hazard reference arcs inside the huge arena (visible even when zoomed in near center)
    ctx.setLineDash([42 * k, 34 * k]);
    for (const frac of [0.38, 0.72]) {
        ctx.beginPath();
        ctx.arc(0, 0, radius * frac, 0, PI2);
        ctx.strokeStyle = "rgba(255, 82, 92, 0.42)";
        ctx.lineWidth = 4 * k;
        ctx.stroke();
    }
    ctx.setLineDash([]);

    // Bold dark-anchored crimson outer perimeter strictly inside exact blast radius
    ctx.beginPath();
    ctx.arc(0, 0, rimR, 0, PI2);
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = rimW;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 12 * k;
    ctx.stroke();
    ctx.setLineDash([36 * k, 24 * k]);
    ctx.strokeStyle = WARN_PALE;
    ctx.lineWidth = 4 * k;
    ctx.stroke();
    ctx.setLineDash([]);

    // Eight inward perimeter warning ticks
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
        const a = (i * PI2) / 8;
        ctx.moveTo((radius - 52 * k) * Math.cos(a), (radius - 52 * k) * Math.sin(a));
        ctx.lineTo((radius - 14 * k) * Math.cos(a), (radius - 14 * k) * Math.sin(a));
    }
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = 14 * k;
    ctx.stroke();
    ctx.strokeStyle = WARN_PALE;
    ctx.lineWidth = 5 * k;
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
function drawJackalLanding(ctx: CanvasRenderingContext2D, radius: number, t: number): void {
    if (radius <= 1) return;
    const lw = Math.max(5, Math.min(12, radius * 0.11));

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(255, 78, 92, 0.20)";
    ctx.fill();

    // Shrinking ambush lock-on ring converging onto the exact spawn point as Jackal materializes
    const lockR = Math.max(radius * 0.26, radius * (1 - 0.56 * t));
    ctx.beginPath();
    ctx.arc(0, 0, lockR, 0, PI2);
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = lw * 0.95;
    ctx.stroke();
    ctx.strokeStyle = WARN_PALE;
    ctx.lineWidth = lw * 0.42;
    ctx.stroke();

    // Exact landing perimeter: dark anchor + dashed vivid coral-red
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(2, radius - lw * 0.5), 0, PI2);
    ctx.setLineDash([Math.max(12, radius * 0.28), Math.max(8, radius * 0.18)]);
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = lw + 3;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = lw * 0.65;
    ctx.stroke();
    ctx.setLineDash([]);

    // Stylized Jackal ear silhouette + bold lunge-direction arrowhead pointing along +x
    const s = radius * 0.68;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    // Pointed swept ears + snout wedge facing +x
    ctx.moveTo(s * 1.15, 0);
    ctx.lineTo(s * 0.2, -s * 0.44);
    ctx.lineTo(-s * 0.66, -s * 0.78);
    ctx.lineTo(-s * 0.28, -s * 0.18);
    ctx.lineTo(-s * 0.52, 0);
    ctx.lineTo(-s * 0.28, s * 0.18);
    ctx.lineTo(-s * 0.66, s * 0.78);
    ctx.lineTo(s * 0.2, s * 0.44);
    ctx.closePath();
    ctx.fillStyle = "rgba(125, 245, 232, 0.85)";
    ctx.fill();
    ctx.strokeStyle = SLASH_DARK;
    ctx.lineWidth = Math.max(3, lw * 0.52);
    ctx.stroke();

    // Forward lunge chevron right at +x edge
    drawChevron(
        ctx,
        radius * 0.82,
        0,
        1,
        0,
        radius * 0.28,
        radius * 0.2,
        WARN_DARK,
        Math.max(5, lw * 0.8),
        SAFE_GOLD,
        Math.max(2.5, lw * 0.36)
    );
    ctx.restore();
}

/** Sandglass slow-time circle warning (`circle:time`, r = 380 / 560). */
function drawTimeWarn(ctx: CanvasRenderingContext2D, radius: number, t: number): void {
    if (radius <= 1) return;
    const rimW = 12;
    const rimR = Math.max(4, radius - rimW * 0.5);

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(46, 196, 182, 0.13)";
    ctx.fill();

    if (t > 0.01) {
        ctx.beginPath();
        ctx.arc(0, 0, radius * t, 0, PI2);
        ctx.fillStyle = "rgba(125, 245, 232, 0.20)";
        ctx.fill();
        ctx.strokeStyle = TIME_BRIGHT;
        ctx.lineWidth = 3.5;
        ctx.stroke();
    }

    // 12 clock-face hour tick marks inset around the rim
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i < 12; i++) {
        const a = (i * PI2) / 12;
        const len = i % 3 === 0 ? 24 : 14;
        ctx.moveTo((radius - 10 - len) * Math.cos(a), (radius - 10 - len) * Math.sin(a));
        ctx.lineTo((radius - 10) * Math.cos(a), (radius - 10) * Math.sin(a));
    }
    ctx.strokeStyle = TIME_DARK;
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = TIME_BRIGHT;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Dashed dark-anchored chrono-cyan outer rim
    ctx.beginPath();
    ctx.arc(0, 0, rimR, 0, PI2);
    ctx.setLineDash([24, 14]);
    ctx.strokeStyle = TIME_DARK;
    ctx.lineWidth = rimW;
    ctx.stroke();
    ctx.strokeStyle = TIME_BRIGHT;
    ctx.lineWidth = 5.5;
    ctx.stroke();
    ctx.setLineDash([]);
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
    ctx.strokeStyle = urgent ? WARN_PALE : TIME_BRIGHT;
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
        ctx.strokeStyle = urgent ? WARN_DARK : SAFE_DARK;
        ctx.lineWidth = 17;
        ctx.stroke();
        ctx.strokeStyle = urgent ? WARN : SAFE_GOLD;
        ctx.lineWidth = 10;
        ctx.stroke();
        ctx.strokeStyle = urgent ? WARN_PALE : SAFE_CORE;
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

/** Pharaoh Quicksand Array outer pull ring (`ring:sand`, r = 320): keeps inner r = 175 red burst crystal clear. */
function drawQuicksandRing(ctx: CanvasRenderingContext2D, radius: number, now: number, calm: boolean): void {
    if (radius <= 1) return;
    const rimW = 11;
    const rimR = Math.max(4, radius - rimW * 0.5);

    ctx.save();
    // Subtle sand pull wash strictly inside outer perimeter
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(224, 174, 68, 0.13)";
    ctx.fill();

    // Two stepped broken desert-sand swirl arcs strictly in the outer pull band [0.68r..0.88r]
    ctx.lineCap = "round";
    for (const [share, speed, lw] of [[0.85, 0.001, 10], [0.69, 0.0015, 7]] as const) {
        const turn = calm ? share * 4 : share * 4 + now * speed;
        for (let i = 0; i < 4; i++) {
            const a0 = turn + (i * PI) / 2;
            ctx.beginPath();
            ctx.arc(0, 0, radius * share, a0, a0 + 0.85);
            ctx.strokeStyle = "rgba(69, 44, 12, 0.58)";
            ctx.lineWidth = lw + 4;
            ctx.stroke();
            ctx.strokeStyle = "rgba(240, 190, 66, 0.78)";
            ctx.lineWidth = lw * 0.75;
            ctx.stroke();
        }
    }

    // Eight bold inward-pointing quicksand traction chevrons
    const drift = calm ? 0 : ((now * 0.0011) % 1) * 26;
    ctx.lineJoin = "round";
    for (let i = 0; i < 8; i++) {
        const a = (i * PI2) / 8;
        const c = Math.cos(a), s = Math.sin(a);
        const r = radius - 26 - drift;
        drawChevron(ctx, r * c, r * s, -c, -s, 18, 16, SAND_DARK, 10.5, SAND_BRIGHT, 4.8);
    }

    // Dashed dark-umber & sand-gold exact pull perimeter
    ctx.lineCap = "butt";
    ctx.setLineDash([24, 14]);
    ctx.beginPath();
    ctx.arc(0, 0, rimR, 0, PI2);
    ctx.strokeStyle = SAND_DARK;
    ctx.lineWidth = rimW;
    ctx.stroke();
    ctx.strokeStyle = SAND_GOLD;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.setLineDash([]);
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
        for (const frac of [0.35, 0.7]) {
            drawChevron(ctx, length * frac, 0, 1, 0, half * 0.62, 22, SLASH_DARK, 8, SAFE_GOLD, 3.6);
        }
    }
    ctx.restore();
}

/** Pharaoh Coffin March & Second Dynasty sliding-coffin corridor (`dash:160`, exact capsule `[-80, length+80] × [-80, +80]`). */
function drawCoffinCorridor(ctx: CanvasRenderingContext2D, length: number, width: number, t: number, now: number, calm: boolean): void {
    if (length <= 0.5 || width <= 0.5) return;
    const half = width * 0.5;
    const total = length + width;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-half, -half, total, width, half);
    ctx.fillStyle = "rgba(255, 82, 92, 0.16)";
    ctx.fill();

    ctx.save();
    ctx.clip();
    // Forward progress surge across the coffin lane
    const fillX = total * t;
    if (fillX > 1) {
        ctx.fillStyle = "rgba(255, 82, 92, 0.28)";
        ctx.fillRect(-half, -half, fillX, width);
        ctx.fillStyle = WARN;
        ctx.fillRect(-half + fillX - 4, -half, 8, width);
    }

    // Twin inset golden tomb-track rails distinguishing Coffin March corridors from generic charges
    const railY = half - 22;
    ctx.setLineDash([34, 22]);
    ctx.beginPath();
    ctx.moveTo(-half + 24, -railY); ctx.lineTo(length + half - 24, -railY);
    ctx.moveTo(-half + 24, railY); ctx.lineTo(length + half - 24, railY);
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.strokeStyle = SAND_BRIGHT;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.setLineDash([]);

    // Forward coffin-slide chevrons marching along +x
    const step = 220;
    const shift = calm ? 110 : (now * 0.22) % step;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let x = shift; x < length - 20; x += step) {
        drawChevron(ctx, x, 0, 1, 0, half * 0.44, 26, WARN_DARK, 12, WARN_PALE, 5);
    }

    // Stylized coffin-prow marker at the launch origin (`x = 0`)
    ctx.beginPath();
    ctx.moveTo(42, 0);
    ctx.lineTo(14, -30);
    ctx.lineTo(-34, -18);
    ctx.lineTo(-34, 18);
    ctx.lineTo(14, 30);
    ctx.closePath();
    ctx.fillStyle = "rgba(240, 190, 66, 0.82)";
    ctx.fill();
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = 5;
    ctx.stroke();

    // Double-stroked dark-readable outer rim strictly clipped inside exact capsule
    ctx.beginPath();
    ctx.roundRect(-half, -half, total, width, half);
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = 22;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
}

/** Dark-readable Pyramid charge / shot capsule telegraph (`dash:<w>`, Scarab charge, Bandage/Sundisk flight path). */
function drawPyramidDashWarn(ctx: CanvasRenderingContext2D, length: number, width: number, t: number): void {
    if (length <= 0.5 || width <= 0.5) return;
    const half = width * 0.5;
    const total = length + width;
    const rim = Math.max(5, Math.min(16, width * 0.24));

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-half, -half, total, width, half);
    ctx.fillStyle = "rgba(255, 82, 92, 0.16)";
    ctx.fill();

    ctx.save();
    ctx.clip();
    if (t > 0.01) {
        ctx.fillStyle = "rgba(255, 82, 92, 0.30)";
        ctx.fillRect(-half, -half, total * t, width);
    }
    // High-contrast centerline dash so narrow projectile lanes read cleanly on dark shadow
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(length, 0);
    ctx.setLineDash([18, 14]);
    ctx.strokeStyle = WARN_PALE;
    ctx.lineWidth = Math.max(2, Math.min(4.5, width * 0.09));
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.roundRect(-half, -half, total, width, half);
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = rim;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = rim * 0.48;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
}

/** Dark-readable Pyramid beam start line (`40/46/48/50`) & Jackal lunge lane warning (`70/80`). */
function drawPyramidLaneWarn(ctx: CanvasRenderingContext2D, length: number, width: number, t: number): void {
    if (length <= 0.5 || width <= 0.5) return;
    const half = width * 0.5;
    const isLunge = width >= 65;
    const rim = Math.max(6, Math.min(18, width * 0.28));

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, -half, length, width);
    ctx.fillStyle = "rgba(255, 82, 92, 0.18)";
    ctx.fill();

    ctx.save();
    ctx.clip();
    if (t > 0.01) {
        ctx.fillStyle = "rgba(255, 82, 92, 0.30)";
        ctx.fillRect(0, -half, length * t, width);
        ctx.fillStyle = WARN;
        ctx.fillRect(length * t - 3, -half, 6, width);
    }

    if (isLunge) {
        // Jackal lunge lane: sharp turquoise-gold directional lunge chevrons
        const step = 120;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (let x = 58; x < length - 20; x += step) {
            drawChevron(ctx, x, 0, 1, 0, half * 0.54, 18, WARN_DARK, 8.5, TIME_BRIGHT, 3.8);
        }
    } else {
        // Solar beam start line: bright solar-gold axis guide inside red danger lane
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(length, 0);
        ctx.strokeStyle = SOLAR_MID;
        ctx.lineWidth = Math.max(3, width * 0.14);
        ctx.stroke();
    }

    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = rim;
    ctx.strokeRect(0, -half, length, width);
    ctx.strokeStyle = WARN;
    ctx.lineWidth = rim * 0.5;
    ctx.strokeRect(0, -half, length, width);
    ctx.restore();
    ctx.restore();
}

/** Dark-readable Pyramid sweep & slam sector warnings (`sector:15/25/30/35`). */
function drawPyramidSectorWarn(ctx: CanvasRenderingContext2D, length: number, halfDeg: number, t: number): void {
    if (length <= 1) return;
    const half = (halfDeg * PI) / 180;
    const isSweep = halfDeg <= 30 || length >= 800;
    const rim = length > 900 ? 22 : 16;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, length, -half, half);
    ctx.closePath();
    ctx.fillStyle = "rgba(255, 82, 92, 0.15)";
    ctx.fill();

    ctx.save();
    ctx.clip();
    if (t > 0.01) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, length * t, -half, half);
        ctx.closePath();
        ctx.fillStyle = "rgba(255, 82, 92, 0.26)";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(0, 0, length * t, -half, half);
        ctx.strokeStyle = WARN;
        ctx.lineWidth = 3;
        ctx.stroke();
    }

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (isSweep) {
        // Clockwise sweep-direction chevrons scaled cleanly for wide Boss sweeps
        const ar = length * 0.62;
        const k = Math.max(0.85, Math.min(1.65, length / 700));
        const angles = halfDeg <= 18 ? [0] : [-half * 0.42, 0, half * 0.42];
        for (const a of angles) {
            const c = Math.cos(a), s = Math.sin(a);
            drawChevron(ctx, ar * c, ar * s, -s, c, 24 * k, 22 * k, WARN_DARK, 12 * k, SOLAR_MID, 5.2 * k);
        }
    } else {
        // Sarcophagus lid-slam / pull sector: inward clamp arc ticks
        const ar = length * 0.68;
        ctx.beginPath();
        ctx.arc(0, 0, ar, -half * 0.78, half * 0.78);
        ctx.setLineDash([18, 12]);
        ctx.strokeStyle = WARN_PALE;
        ctx.lineWidth = 3.5;
        ctx.stroke();
        ctx.setLineDash([]);
    }

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, length, -half, half);
    ctx.closePath();
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = rim;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = rim * 0.5;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
}

/** Dark-readable Pyramid red burst circle (`circle`: Mummy/Sarcophagus/Sandglass/Pharaoh eruptions). */
function drawPyramidCircleWarn(ctx: CanvasRenderingContext2D, radius: number, t: number): void {
    if (radius <= 1) return;
    const rim = Math.max(10, Math.min(22, radius * 0.08));

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(255, 82, 92, 0.16)";
    ctx.fill();

    ctx.save();
    ctx.clip();
    if (t > 0.01) {
        ctx.beginPath();
        ctx.arc(0, 0, radius * t, 0, PI2);
        ctx.fillStyle = "rgba(255, 82, 92, 0.30)";
        ctx.fill();
        ctx.strokeStyle = WARN_PALE;
        ctx.lineWidth = 2.8;
        ctx.stroke();
    }

    // Four inward cardinal blast ticks
    const tick = Math.min(26, radius * 0.14);
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
        const a = (i * PI) / 2;
        ctx.moveTo((radius - tick - 6) * Math.cos(a), (radius - tick - 6) * Math.sin(a));
        ctx.lineTo((radius - 6) * Math.cos(a), (radius - 6) * Math.sin(a));
    }
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.strokeStyle = WARN_PALE;
    ctx.lineWidth = 3.2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = rim;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = rim * 0.5;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
}

/** Dark-readable Pyramid untagged pull ring (`ring`: Mummy Super 460, Sarcophagus Super 650). */
function drawPyramidPullRing(ctx: CanvasRenderingContext2D, radius: number, now: number, calm: boolean): void {
    if (radius <= 1) return;
    const rimW = 12;
    const rimR = Math.max(4, radius - rimW * 0.5);

    ctx.save();
    ctx.setLineDash([28, 16]);
    ctx.beginPath();
    ctx.arc(0, 0, rimR, 0, PI2);
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = rimW;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 5.5;
    ctx.stroke();
    ctx.setLineDash([]);

    const drift = calm ? 0 : ((now * 0.001) % 1) * 28;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 0; i < 8; i++) {
        const a = (i * PI2) / 8;
        const c = Math.cos(a), s = Math.sin(a);
        const r = radius - 26 - drift;
        drawChevron(ctx, r * c, r * s, -c, -s, 17, 16, WARN_DARK, 10, SAND_BRIGHT, 4.5);
    }
    ctx.restore();
}

/** Dark-readable Sandglass Super outer ring eruption (`band:50`, inner safe hole + outer danger ring). */
function drawPyramidBandWarn(ctx: CanvasRenderingContext2D, radius: number, pct: number, t: number): void {
    if (radius <= 1) return;
    const inner = (radius * pct) / 100;
    const rim = 14;

    ctx.save();
    // Base evenodd danger ring strictly between [inner, radius]
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    if (inner > 0) {
        ctx.moveTo(inner, 0);
        ctx.arc(0, 0, inner, 0, PI2, true);
    }
    ctx.fillStyle = "rgba(255, 82, 92, 0.18)";
    ctx.fill("evenodd");

    // Expanding radial danger fill from inner -> radius
    if (t > 0.01) {
        const cur = inner + (radius - inner) * t;
        ctx.beginPath();
        ctx.arc(0, 0, cur, 0, PI2);
        if (inner > 0) {
            ctx.moveTo(inner, 0);
            ctx.arc(0, 0, inner, 0, PI2, true);
        }
        ctx.fillStyle = "rgba(255, 82, 92, 0.30)";
        ctx.fill("evenodd");
    }

    // Dark-anchored crimson outer & inner danger rims
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(4, radius - rim * 0.5), 0, PI2);
    ctx.strokeStyle = WARN_DARK;
    ctx.lineWidth = rim;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = rim * 0.5;
    ctx.stroke();

    if (inner > 8) {
        // Safe-center cue rim along inner edge ("step back inside!")
        ctx.beginPath();
        ctx.arc(0, 0, inner + 4, 0, PI2);
        ctx.strokeStyle = WARN_DARK;
        ctx.lineWidth = 10;
        ctx.stroke();
        ctx.strokeStyle = WARN;
        ctx.lineWidth = 5;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, 0, inner - 4, 0, PI2);
        ctx.setLineDash([18, 12]);
        ctx.strokeStyle = TIME_DARK;
        ctx.lineWidth = 7;
        ctx.stroke();
        ctx.strokeStyle = SAFE_GOLD;
        ctx.lineWidth = 3.2;
        ctx.stroke();
        ctx.setLineDash([]);
    }
    ctx.restore();
}
