import { EXPEDITION, mobRadius, mobReach } from "../../../shared/src/catalog/expedition";

const PI2 = Math.PI * 2;
const WARN = "#f14e54";
const WARN_LINE = "#8a1e22";
const MOLTEN_OUT = "#d9602b";
const MOLTEN_MID = "#ffa53a";
const MOLTEN_CORE = "#ffe07a";
const MOLTEN_HOT = "#fff5cc";
const MOLTEN_LINE = "#6e2410";
const IRON = "#453d3a";
const IRON_MID = "#5c534f";
const COPPER = "#b8752f";
const INK = "#241a16";
const QUENCH_DARK = "#184769";
const QUENCH_MID = "#5bc6f2";
const QUENCH_LIGHT = "#eefbff";

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/**
 * Draws First Forge regular & Super mob telegraphs and live effects.
 * Returns true if handled; leaves old-zone marks and Heart of the Forge Boss marks untouched.
 * Every stroke is clipped or inset strictly inside the exact server hitbox footprint.
 * Zero per-frame Path2D allocations and zero shadowBlur.
 */
export function drawForgeWarning(
    ctx: CanvasRenderingContext2D,
    kind: string,
    width: string | undefined,
    state: string | undefined,
    length: number,
    age: number,
    now: number,
    calm: boolean,
    forge: boolean
): boolean {
    const w = Number(width);

    // 1. Slag Ladle Super ReturnPour: sector:60:pour (warn), sector:60:sweep (live stream), sector:60:slag (burnt fan)
    if (kind === "sector" && (state === "pour" || state === "sweep" || state === "slag")) {
        drawReturnPour(ctx, w, state, length, age, now, calm);
        return true;
    }

    // 2. Conduit Valve narrow flame jet (lane:44:flame) & Super WheelJet (lane:150:flame)
    if (kind === "lane" && state === "flame") {
        drawFlameJet(ctx, length, w, now, calm);
        return true;
    }

    // 3. Heat Sink death Quench Pulse (circle:quench, r = 420, cold cyan helpful pulse)
    if (kind === "circle" && width === "quench") {
        drawQuenchPulse(ctx, length, age, calm);
        return true;
    }

    // 4. Cinder Mite explosive Husk (circle:husk, r = 110 regular / 130 Super)
    if (kind === "circle" && width === "husk") {
        drawCinderHusk(ctx, length, age);
        return true;
    }

    // 4b. Forge-exclusive semantic ring tags: WhirlHammer spin ring (ring:whirl) & Reheat suction ring (ring:reheat)
    if (kind === "ring" && width === "whirl") {
        drawWhirlRing(ctx, length, now, calm);
        return true;
    }
    if (kind === "ring" && width === "reheat") {
        drawReheatRing(ctx, length, now, calm);
        return true;
    }

    if (!forge) return false;

    // 5. Forge Hammer Super WhirlHammer live rotating hammer arm (lane:150:live; leaves Heart QuadSweep lane:46:live untouched)
    if (kind === "lane" && state === "live" && w === EXPEDITION.superSkills.forgehammer.width) {
        drawWhirlArm(ctx, length, w);
        return true;
    }

    // 6. Forge Hammer HammerSweep sector warning (sector:70; leaves Heart QuadSweep sector:30 untouched)
    if (kind === "sector" && !state && w === EXPEDITION.mobMoves.forgehammer.half) {
        drawHammerSector(ctx, length, w, age);
        return true;
    }

    // 7. Untagged WhirlHammer outer spin ring & Heat Sink Super Reheat suction ring; leaves Heart r = 1500 untouched
    if (kind === "ring" && !width) {
        const whirlR = mobReach("forgehammer", mobRadius("forgehammer", 7), EXPEDITION.superSkills.forgehammer.radius);
        const reheatR = mobReach("heatsink", mobRadius("heatsink", 7), EXPEDITION.superSkills.heatsink.reach);
        if (Math.abs(length - whirlR) < 2 || Math.abs(length - EXPEDITION.superSkills.forgehammer.radius) < 2) {
            drawWhirlRing(ctx, length, now, calm);
            return true;
        }
        if (Math.abs(length - reheatR) < 2 || Math.abs(length - EXPEDITION.superSkills.heatsink.reach) < 2) {
            drawReheatRing(ctx, length, now, calm);
            return true;
        }
    }

    // 8. Warning lanes of the mobs: Mold Press Stamp (150x260) / CloseMold (260x260), Slag Ladle / MoltenWave (110), Conduit Valve (44 / 150), WhirlHammer start (150)
    // Leaves Heart PourCross (180) and old Ember (90) untouched.
    if (kind === "lane" && !state && (w === 44 || w === 110 || w === 150 || w === 260)) {
        const isStamp = (w === EXPEDITION.mobMoves.moldpress.width || w === EXPEDITION.superSkills.moldpress.side)
            && Math.abs(length - EXPEDITION.mobMoves.moldpress.length) < 2;
        if (isStamp) drawMoldStampBox(ctx, length, w, age);
        else drawForgeLaneWarn(ctx, length, w, age);
        return true;
    }

    // 9. Every red warning circle of the zone. The Overload blast of the Heart is drawn in `forgeHeart.ts`.
    if (kind === "circle" && !width) {
        drawForgeCircleWarn(ctx, length, age);
        return true;
    }

    // 10. First Forge projectile / hop capsule warnings with crisp dark crimson outline on warm grounds & near molten pools
    if (kind === "dash" && !state && w > 0) {
        drawForgeDashWarn(ctx, length, w, age);
        return true;
    }

    return false;
}

function drawReturnPour(
    ctx: CanvasRenderingContext2D,
    halfDeg: number,
    state: "pour" | "sweep" | "slag",
    length: number,
    age: number,
    now: number,
    calm: boolean
): void {
    const span = EXPEDITION.mobMoves.slagladle.width;
    const half = state === "slag" ? Math.min(Math.PI, Math.max(0, age) * 0.5) : (halfDeg * Math.PI) / 180;
    if (length <= 1 || half <= 0.002) return;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, length, -half, half);
    ctx.closePath();

    if (state === "slag") {
        // Residual burnt molten slag sector: strictly clipped inside exact [-half, +half] & r = length
        ctx.fillStyle = "rgba(217, 96, 43, 0.52)";
        ctx.fill();
        ctx.save();
        ctx.clip();
        // Flat concentric molten slag flow ribbons strictly inside the swept fan
        const drift = calm ? 0 : Math.sin(now * 0.004) * 8;
        ctx.lineCap = "butt";
        for (const [frac, color, lw] of [
            [0.34, MOLTEN_MID, 22],
            [0.62, MOLTEN_MID, 26],
            [0.62, MOLTEN_CORE, 10],
            [0.86, MOLTEN_OUT, 18],
        ] as const) {
            const rr = Math.max(12, length * frac + drift * (frac > 0.5 ? 1 : -0.6));
            ctx.beginPath();
            ctx.arc(0, 0, rr, -half, half);
            ctx.strokeStyle = color;
            ctx.lineWidth = lw;
            ctx.stroke();
        }
        // Subtle cooled dark slag flecks near outer rim
        const flecks = Math.max(2, Math.floor((half * 2 * length) / 170));
        ctx.fillStyle = MOLTEN_LINE;
        for (let i = 1; i <= flecks; i++) {
            const a = -half + (half * 2 * i) / (flecks + 1);
            const rr = length * (i % 2 ? 0.89 : 0.48);
            ctx.beginPath();
            ctx.arc(rr * Math.cos(a), rr * Math.sin(a), 8, 0, PI2);
            ctx.fill();
        }
        // Inset dark burnt outline + bright orange lip along exact sector perimeter
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, length, -half, half);
        ctx.closePath();
        ctx.strokeStyle = MOLTEN_LINE;
        ctx.lineWidth = 18;
        ctx.stroke();
        ctx.strokeStyle = MOLTEN_MID;
        ctx.lineWidth = 7;
        ctx.stroke();
        ctx.restore();
        ctx.restore();
        return;
    }

    // Warning (`pour`) or Live Sweep (`sweep`)
    const prog = clamp01(age);
    ctx.fillStyle = state === "pour" ? "rgba(241, 78, 84, 0.16)" : "rgba(241, 78, 84, 0.10)";
    ctx.fill();

    ctx.save();
    ctx.clip();

    if (state === "pour") {
        // Radial warning charge wash
        if (prog > 0.01) {
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, length * prog, -half, half);
            ctx.closePath();
            ctx.fillStyle = "rgba(241, 78, 84, 0.18)";
            ctx.fill();
        }
        // Highlighted starting edge (-half) where the 110-wide stream begins sweeping clockwise
        ctx.save();
        ctx.rotate(-half);
        ctx.fillStyle = "rgba(241, 78, 84, 0.34)";
        ctx.fillRect(0, -span * 0.5, length, span);
        ctx.fillStyle = "rgba(255, 165, 58, 0.45)";
        ctx.fillRect(0, -span * 0.5, length * prog, span);
        ctx.fillStyle = MOLTEN_MID;
        ctx.fillRect(0, 0, length, 10);
        ctx.fillStyle = MOLTEN_LINE;
        ctx.fillRect(0, 10, length, 3);
        ctx.restore();

        // Three clockwise sweep-direction arrows inside the fan
        const arrowR = length * 0.62;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (const frac of [-0.46, 0, 0.46]) {
            const a = half * frac;
            const cx = arrowR * Math.cos(a), cy = arrowR * Math.sin(a);
            const tx = -Math.sin(a), ty = Math.cos(a);
            const rx = Math.cos(a), ry = Math.sin(a);
            ctx.beginPath();
            ctx.moveTo(cx - tx * 24 - rx * 20, cy - ty * 24 - ry * 20);
            ctx.lineTo(cx + tx * 22, cy + ty * 22);
            ctx.lineTo(cx - tx * 24 + rx * 20, cy - ty * 24 + ry * 20);
            ctx.strokeStyle = WARN_LINE;
            ctx.lineWidth = 13;
            ctx.stroke();
            ctx.strokeStyle = "#ffd6d8";
            ctx.lineWidth = 5.5;
            ctx.stroke();
        }
    } else {
        // Live molten iron pour sweeping clockwise across the exact sector
        const { sweep } = EXPEDITION.superSkills.slagladle;
        const streamAngle = Math.max(-half, Math.min(half, ((2 * age * sweep) / (sweep - 1) - 1) * half));
        // Subtle remaining-danger tint ahead of the stream
        if (streamAngle < half - 0.01) {
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, length, streamAngle, half);
            ctx.closePath();
            ctx.fillStyle = "rgba(241, 78, 84, 0.14)";
            ctx.fill();
        }
        ctx.save();
        ctx.rotate(streamAngle);
        const hs = span * 0.5;
        ctx.fillStyle = MOLTEN_LINE;
        ctx.fillRect(0, -hs, length, span);
        ctx.fillStyle = MOLTEN_OUT;
        ctx.fillRect(0, -hs + 5, length, span - 10);
        ctx.fillStyle = MOLTEN_MID;
        ctx.fillRect(0, -hs * 0.68, length, span * 0.68);
        ctx.fillStyle = MOLTEN_CORE;
        ctx.fillRect(0, -hs * 0.34, length, span * 0.34);
        // Flat surging iron chevrons moving outward along the pouring stream
        const step = 92;
        const shift = calm ? 36 : (now * 0.38) % step;
        ctx.strokeStyle = MOLTEN_HOT;
        ctx.lineWidth = 5;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (let x = shift; x < length - 20; x += step) {
            ctx.moveTo(x - 16, -hs * 0.36);
            ctx.lineTo(x + 12, 0);
            ctx.lineTo(x - 16, hs * 0.36);
        }
        ctx.stroke();
        ctx.restore();
    }

    // Crisp double-stroked exact sector border (clipped strictly inside the hitbox)
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, length, -half, half);
    ctx.closePath();
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = 22;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 11;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
}

function drawFlameJet(ctx: CanvasRenderingContext2D, length: number, width: number, now: number, calm: boolean): void {
    if (length <= 0.5 || width <= 0.5) return;
    const half = width * 0.5;
    const rim = Math.min(5, Math.max(2.5, half * 0.18));

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, -half, length, width);
    ctx.clip();

    // Dark burnt outer border -> fiery orange -> bright golden core strictly inside [0, length] x [-half, half]
    ctx.fillStyle = MOLTEN_LINE;
    ctx.fillRect(0, -half, length, width);
    ctx.fillStyle = MOLTEN_OUT;
    ctx.fillRect(rim, -half + rim, Math.max(0, length - rim * 2), Math.max(2, width - rim * 2));
    ctx.fillStyle = MOLTEN_MID;
    ctx.fillRect(rim, -half * 0.64, Math.max(0, length - rim * 2), width * 0.64);

    // Crisp flat streaming flame-tongue chevrons marching down the jet (static under reduced motion)
    const step = Math.max(54, width * 0.78);
    const shift = calm ? step * 0.4 : (now * 0.44) % step;
    const amp = half * 0.54;
    const nose = Math.min(26, step * 0.36);
    ctx.fillStyle = MOLTEN_OUT;
    for (let x = shift - step; x < length + step; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, -half + rim);
        ctx.lineTo(x + nose * 0.8, -amp);
        ctx.lineTo(x + nose * 1.6, -half + rim);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x + step * 0.5, half - rim);
        ctx.lineTo(x + step * 0.5 + nose * 0.8, amp);
        ctx.lineTo(x + step * 0.5 + nose * 1.6, half - rim);
        ctx.closePath();
        ctx.fill();
    }

    // Blazing core beam + bright nozzle throat & flat barrier-impact cap at `length`
    ctx.fillStyle = MOLTEN_CORE;
    ctx.fillRect(rim, -half * 0.3, Math.max(0, length - rim * 2), width * 0.3);
    ctx.fillStyle = MOLTEN_HOT;
    ctx.fillRect(0, -half * 0.48, Math.min(16, length * 0.25), width * 0.48);
    if (length > 18) {
        ctx.fillStyle = MOLTEN_CORE;
        ctx.fillRect(length - rim - 7, -half + rim + 2, 7, Math.max(2, width - rim * 2 - 4));
    }
    ctx.restore();
}

function drawQuenchPulse(ctx: CanvasRenderingContext2D, radius: number, age: number, calm: boolean): void {
    const frac = clamp01(age);
    const alpha = clamp01(1 - frac);
    if (radius <= 1 || alpha <= 0.01) return;

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = `rgba(91, 198, 242, ${(0.22 * alpha).toFixed(3)})`;
    ctx.fill();
    ctx.clip();

    // Expanding cold chill shockwave inside exact radius (steady in calm mode)
    const waveR = radius * (calm ? 0.72 : 0.24 + 0.76 * frac);
    if (waveR > 8) {
        ctx.beginPath();
        ctx.arc(0, 0, waveR, 0, PI2);
        ctx.strokeStyle = QUENCH_DARK;
        ctx.globalAlpha = 0.82 * alpha;
        ctx.lineWidth = 15;
        ctx.stroke();
        ctx.strokeStyle = QUENCH_MID;
        ctx.globalAlpha = 0.94 * alpha;
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.strokeStyle = QUENCH_LIGHT;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 3;
        ctx.stroke();
    }

    // Eight radial frost-crystal chevron ticks inside exact radius (marks helpful cold crowd-control)
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
        const a = (i * PI2) / 8;
        const c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
        const tipR = radius - 16, backR = radius - 42;
        ctx.moveTo(backR * c - nx * 16, backR * s - ny * 16);
        ctx.lineTo(tipR * c, tipR * s);
        ctx.lineTo(backR * c + nx * 16, backR * s + ny * 16);
    }
    ctx.strokeStyle = QUENCH_DARK;
    ctx.globalAlpha = 0.88 * alpha;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = QUENCH_LIGHT;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 4.5;
    ctx.stroke();

    // Exact outer range ring clipped inside
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.strokeStyle = QUENCH_DARK;
    ctx.globalAlpha = 0.92 * alpha;
    ctx.lineWidth = 20;
    ctx.stroke();
    ctx.strokeStyle = QUENCH_MID;
    ctx.globalAlpha = 0.96 * alpha;
    ctx.lineWidth = 11;
    ctx.stroke();
    ctx.strokeStyle = QUENCH_LIGHT;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();
}

function drawCinderHusk(ctx: CanvasRenderingContext2D, radius: number, age: number): void {
    if (radius <= 1) return;
    const prog = clamp01(age);

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(241, 78, 84, 0.16)";
    ctx.fill();

    ctx.save();
    ctx.clip();
    // Expanding detonation progress disc
    if (prog > 0.01) {
        ctx.beginPath();
        ctx.arc(0, 0, radius * prog, 0, PI2);
        ctx.fillStyle = "rgba(241, 78, 84, 0.28)";
        ctx.fill();
        ctx.strokeStyle = WARN;
        ctx.lineWidth = 2.5;
        ctx.stroke();
    }
    // Crisp cardinal blast-edge ticks inside exact radius
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.moveTo((radius - 16) * Math.cos(a), (radius - 16) * Math.sin(a));
        ctx.lineTo((radius - 4) * Math.cos(a), (radius - 4) * Math.sin(a));
    }
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Double-stroked exact blast perimeter clipped inside
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = 20;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.restore();

    // Glowing cracked Cinder Mite husk shell in the center (brightens steadily with fuse progress; no flicker)
    const huskR = 23 + 6 * prog;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
        const a = (i * PI2) / 6 + 0.25;
        const r = i % 2 ? huskR * 0.86 : huskR;
        if (i) ctx.lineTo(r * Math.cos(a), r * Math.sin(a));
        else ctx.moveTo(r * Math.cos(a), r * Math.sin(a));
    }
    ctx.closePath();
    ctx.fillStyle = IRON;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    ctx.stroke();

    // Growing molten blast heart inside the husk
    ctx.beginPath();
    ctx.arc(0, 0, huskR * (0.48 + 0.34 * prog), 0, PI2);
    ctx.fillStyle = MOLTEN_OUT;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, huskR * (0.3 + 0.32 * prog), 0, PI2);
    ctx.fillStyle = MOLTEN_MID;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, huskR * (0.14 + 0.24 * prog), 0, PI2);
    ctx.fillStyle = prog > 0.7 ? MOLTEN_HOT : MOLTEN_CORE;
    ctx.fill();

    // Radiating glowing fissure cracks across the husk shell
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + 0.42;
        ctx.moveTo(0, 0);
        ctx.lineTo(huskR * 0.9 * Math.cos(a), huskR * 0.9 * Math.sin(a));
    }
    ctx.strokeStyle = MOLTEN_CORE;
    ctx.lineWidth = 2.4 + 1.8 * prog;
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.restore();
}

function drawWhirlArm(ctx: CanvasRenderingContext2D, length: number, width: number): void {
    if (length <= 1 || width <= 1) return;
    const half = width * 0.5;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, -half, length, width);
    ctx.clip();

    // Full exact-hitbox molten sweep wake (clockwise rotation -> +y is the hot leading edge!)
    ctx.fillStyle = "rgba(217, 96, 43, 0.52)";
    ctx.fillRect(0, -half, length, width);
    ctx.fillStyle = MOLTEN_MID;
    ctx.fillRect(0, half * 0.16, length, half * 0.84);
    ctx.fillStyle = MOLTEN_CORE;
    ctx.fillRect(0, half * 0.54, length, half * 0.46);

    // Heavy forged iron rotating arm shaft down the middle
    const headW = Math.min(86, length * 0.45);
    const headX = Math.max(0, length - headW);
    if (headX > 6) {
        ctx.fillStyle = IRON;
        ctx.fillRect(0, -24, headX + 8, 48);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 5;
        ctx.strokeRect(0, -24, headX + 8, 48);
        ctx.fillStyle = IRON_MID;
        ctx.fillRect(6, -10, Math.max(0, headX - 8), 20);
    }

    // Massive transverse anvil hammerhead at the outer tip, strictly inside [0, length] x [-half, +half]
    if (headW > 12) {
        ctx.fillStyle = IRON;
        ctx.fillRect(headX, -half + 5, headW - 4, width - 10);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 5;
        ctx.strokeRect(headX, -half + 5, headW - 4, width - 10);
        ctx.fillStyle = COPPER;
        ctx.fillRect(headX + 5, -34, Math.min(18, headW * 0.3), 68);
        // Blazing leading striking face on the +y (clockwise) side of the head
        ctx.fillStyle = MOLTEN_OUT;
        ctx.fillRect(headX + 4, half - 26, Math.max(4, headW - 12), 20);
        ctx.fillStyle = MOLTEN_CORE;
        ctx.fillRect(headX + 8, half - 16, Math.max(2, headW - 20), 9);
    }

    // Crisp exact-hitbox outer border clipped inside
    ctx.strokeStyle = MOLTEN_LINE;
    ctx.lineWidth = 10;
    ctx.strokeRect(0, -half, length, width);
    ctx.restore();
}

function drawHammerSector(ctx: CanvasRenderingContext2D, length: number, halfDeg: number, age: number): void {
    if (length <= 1) return;
    const half = (halfDeg * Math.PI) / 180;
    const prog = clamp01(age);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, length, -half, half);
    ctx.closePath();
    ctx.fillStyle = "rgba(241, 78, 84, 0.16)";
    ctx.fill();

    ctx.save();
    ctx.clip();
    // Radial fill expanding toward exact hammer reach
    if (prog > 0.01) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, length * prog, -half, half);
        ctx.closePath();
        ctx.fillStyle = "rgba(241, 78, 84, 0.28)";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(0, 0, length * prog, -half, half);
        ctx.strokeStyle = WARN;
        ctx.lineWidth = 3;
        ctx.stroke();
    }
    // Subtle concentric sweep-arc guides showing horizontal heavy hammer cleave
    ctx.setLineDash([18, 14]);
    ctx.strokeStyle = "rgba(138, 30, 34, 0.5)";
    ctx.lineWidth = 3;
    for (const frac of [0.58, 0.84]) {
        ctx.beginPath();
        ctx.arc(0, 0, length * frac, -half, half);
        ctx.stroke();
    }
    ctx.setLineDash([]);

    // Exact sector perimeter double-stroke clipped inside
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, length, -half, half);
    ctx.closePath();
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = 22;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 11;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
}

function drawWhirlRing(ctx: CanvasRenderingContext2D, radius: number, now: number, calm: boolean): void {
    const insetR = radius - 6;
    ctx.save();
    ctx.setLineDash([34, 18]);
    ctx.beginPath();
    ctx.arc(0, 0, insetR, 0, PI2);
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.setLineDash([]);

    // Four clockwise curved arrows strictly inside the exact spin radius
    const spin = calm ? 0.35 : (now * 0.0022) % PI2;
    const ar = insetR - 30;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 0; i < 4; i++) {
        const a0 = spin + (i * Math.PI) / 2;
        const a1 = a0 + 0.38;
        const c = Math.cos(a1), s = Math.sin(a1), tx = -s, ty = c;
        ctx.beginPath();
        ctx.arc(0, 0, ar, a0, a1);
        ctx.moveTo(ar * c - tx * 20 - c * 14, ar * s - ty * 20 - s * 14);
        ctx.lineTo(ar * c, ar * s);
        ctx.lineTo(ar * c - tx * 20 + c * 14, ar * s - ty * 20 + s * 14);
        ctx.strokeStyle = WARN_LINE;
        ctx.lineWidth = 11;
        ctx.stroke();
        ctx.strokeStyle = WARN;
        ctx.lineWidth = 5;
        ctx.stroke();
    }
    ctx.restore();
}

function drawReheatRing(ctx: CanvasRenderingContext2D, radius: number, now: number, calm: boolean): void {
    const insetR = radius - 6;
    ctx.save();
    // Dashed crimson-iron outer pull boundary strictly inside exact r = 900 (no opaque fill over the inner 420 blast circle)
    ctx.setLineDash([36, 20]);
    ctx.beginPath();
    ctx.arc(0, 0, insetR, 0, PI2);
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.setLineDash([]);

    // Subtle inward-moving suction pulse ring (static in calm mode)
    const phase = calm ? 0.35 : (now * 0.00085) % 1;
    const innerR = insetR * (1 - 0.28 * phase);
    ctx.beginPath();
    ctx.arc(0, 0, innerR, 0, PI2);
    ctx.strokeStyle = `rgba(241, 78, 84, ${(calm ? 0.38 : 0.44 * Math.min(1, 3 * phase, 2.5 * (1 - phase))).toFixed(3)})`;
    ctx.lineWidth = 5;
    ctx.setLineDash([26, 22]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Eight bold inward-pointing suction chevrons tucked inside r = 900
    const shift = calm ? 0 : 14 * phase;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
        const a = (i * PI2) / 8;
        const c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
        const backR = insetR - 18 - shift;
        const tipR = backR - 32;
        ctx.moveTo(backR * c - nx * 20, backR * s - ny * 20);
        ctx.lineTo(tipR * c, tipR * s);
        ctx.lineTo(backR * c + nx * 20, backR * s + ny * 20);
    }
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.strokeStyle = "#ffb088";
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.restore();
}

function drawMoldStampBox(ctx: CanvasRenderingContext2D, length: number, width: number, age: number): void {
    const half = width * 0.5;
    const prog = clamp01(age);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, -half, length, width);
    ctx.fillStyle = "rgba(241, 78, 84, 0.18)";
    ctx.fill();
    ctx.clip();

    // Heavy die closing from center outward to exact footprint
    const scale = 0.22 + 0.78 * prog;
    const pw = length * scale, ph = width * scale;
    ctx.fillStyle = "rgba(241, 78, 84, 0.30)";
    ctx.fillRect((length - pw) * 0.5, -ph * 0.5, pw, ph);
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 3.5;
    ctx.strokeRect((length - pw) * 0.5, -ph * 0.5, pw, ph);

    // Mold corner registration L-brackets inside the 4 corners
    const pad = 16, arm = Math.min(34, width * 0.24);
    ctx.lineCap = "square";
    ctx.beginPath();
    ctx.moveTo(pad, -half + pad + arm); ctx.lineTo(pad, -half + pad); ctx.lineTo(pad + arm, -half + pad);
    ctx.moveTo(length - pad - arm, -half + pad); ctx.lineTo(length - pad, -half + pad); ctx.lineTo(length - pad, -half + pad + arm);
    ctx.moveTo(pad, half - pad - arm); ctx.lineTo(pad, half - pad); ctx.lineTo(pad + arm, half - pad);
    ctx.moveTo(length - pad - arm, half - pad); ctx.lineTo(length - pad, half - pad); ctx.lineTo(length - pad, half - pad - arm);
    // Subtle center press mark
    ctx.moveTo(length * 0.5 - 12, 0); ctx.lineTo(length * 0.5 + 12, 0);
    ctx.moveTo(length * 0.5, -12); ctx.lineTo(length * 0.5, 12);
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = "#ffc8ca";
    ctx.lineWidth = 4.5;
    ctx.stroke();

    // Heavy exact-footprint frame clipped inside
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = 22;
    ctx.strokeRect(0, -half, length, width);
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 11;
    ctx.strokeRect(0, -half, length, width);
    ctx.restore();
}

function drawForgeLaneWarn(ctx: CanvasRenderingContext2D, length: number, width: number, age: number): void {
    if (length <= 0.5 || width <= 0.5) return;
    const half = width * 0.5;
    const prog = clamp01(age);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, -half, length, width);
    ctx.fillStyle = "rgba(241, 78, 84, 0.18)";
    ctx.fill();
    ctx.clip();

    // Forward progress fill strictly inside exact lane
    const fillLen = length * prog;
    if (fillLen > 1) {
        ctx.fillStyle = "rgba(241, 78, 84, 0.30)";
        ctx.fillRect(0, -half, fillLen, width);
        ctx.fillStyle = WARN;
        ctx.fillRect(fillLen - 3, -half, 6, width);
    }

    // Subtle forward flow chevrons scaled cleanly to fit narrow (44) & wide (110/150) lanes
    const step = Math.max(115, width * 1.35);
    const chevH = Math.min(24, half * 0.52);
    const chevW = Math.min(22, chevH * 1.15);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let x = step * 0.5; x < length - 24; x += step) {
        ctx.moveTo(x - chevW, -chevH);
        ctx.lineTo(x + chevW * 0.4, 0);
        ctx.lineTo(x - chevW, chevH);
    }
    ctx.strokeStyle = "rgba(138, 30, 34, 0.78)";
    ctx.lineWidth = Math.min(9, width * 0.18);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 220, 222, 0.88)";
    ctx.lineWidth = Math.min(4, width * 0.08);
    ctx.stroke();

    // Double-stroked exact border clipped inside
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = Math.min(20, width * 0.34);
    ctx.strokeRect(0, -half, length, width);
    ctx.strokeStyle = WARN;
    ctx.lineWidth = Math.min(10, width * 0.17);
    ctx.strokeRect(0, -half, length, width);
    ctx.restore();
}

function drawForgeCircleWarn(ctx: CanvasRenderingContext2D, radius: number, age: number): void {
    if (radius <= 1) return;
    const prog = clamp01(age);

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fillStyle = "rgba(241, 78, 84, 0.18)";
    ctx.fill();
    ctx.clip();

    if (prog > 0.01) {
        ctx.beginPath();
        ctx.arc(0, 0, radius * prog, 0, PI2);
        ctx.fillStyle = "rgba(241, 78, 84, 0.30)";
        ctx.fill();
        ctx.strokeStyle = WARN;
        ctx.lineWidth = 4;
        ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.strokeStyle = WARN_LINE;
    ctx.lineWidth = 22;
    ctx.stroke();
    ctx.strokeStyle = WARN;
    ctx.lineWidth = 11;
    ctx.stroke();
    ctx.restore();
}

function drawForgeDashWarn(ctx: CanvasRenderingContext2D, length: number, width: number, age: number): void {
    const half = width * 0.5;
    const prog = clamp01(age);
    const total = length + width;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-half, -half, total, width, half);
    ctx.fillStyle = "rgba(241, 78, 84, 0.16)";
    ctx.fill();
    ctx.clip();

    if (prog > 0.01) {
        ctx.fillStyle = "rgba(241, 78, 84, 0.30)";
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
