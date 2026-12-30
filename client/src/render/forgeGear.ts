import { OVERHEAT_LOCK, RECAST_INHALING, WEAPON_BY_ID } from "../../../shared/src";
import { bakeSurface, canvasEpoch, releaseSurface, type CachedSurface } from "./canvasGuard";
import type { BodyColors } from "./mobParts";

const PI = Math.PI;
const PI2 = Math.PI * 2;

const FORGE_IRON = "#453d3a";
const FORGE_CHAR = "#5e4636";
const FORGE_COPPER = "#b8752f";
const FORGE_INK = "#241a16";
const FORGE_MOLTEN = "#d9602b";
const FORGE_ORANGE = "#ffa53a";
const FORGE_GOLD = "#ffe07a";
const FORGE_MOLTEN_LINE = "#6e2410";

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/** Reusable flat coordinate buffer for parsing multi-segment Slag Pourer trails without per-frame allocations. */
const slagScratch: number[] = [];

/** Growing molten sphere cradled at the Crucible Cannon muzzle while charging (`pct` in 0..1). */
export function drawCrucibleChargeEffect(
    ctx: CanvasRenderingContext2D,
    size: number,
    width: number,
    border: number,
    pct: number,
    now: number,
    calm: boolean
): void {
    if (pct <= 0) return;
    const { size: mult, minSec, chargeSec } = WEAPON_BY_ID.cruciblecannon.crucible!;
    const minPct = minSec / chargeSec;
    const baseR = (width * 0.5) * WEAPON_BY_ID.cruciblecannon.rarities[0].barrels[0].sizeRatio;
    const ready = pct >= minPct;
    const r = baseR * (ready
        ? 1 + (mult - 1) * Math.min(1, (pct - minPct) / Math.max(0.01, 1 - minPct))
        : 0.42 + 0.58 * (pct / Math.max(0.01, minPct)));
    const cx = size * 0.5 + r * 0.36;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Outer molten sphere matching exact launch radius
    ctx.beginPath();
    ctx.arc(cx, 0, r, 0, PI2);
    ctx.fillStyle = FORGE_MOLTEN;
    ctx.fill();
    ctx.strokeStyle = FORGE_MOLTEN_LINE;
    ctx.lineWidth = Math.max(border * 0.88, r * 0.14);
    ctx.stroke();

    // Inner flat molten orange & gold core
    ctx.beginPath();
    ctx.arc(cx, 0, r * 0.72, 0, PI2);
    ctx.fillStyle = FORGE_ORANGE;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, 0, r * (ready ? 0.42 : 0.3), 0, PI2);
    ctx.fillStyle = FORGE_GOLD;
    ctx.fill();

    // Orbiting flat slag crust arcs at high charge to cue imminent auto-release
    if (pct >= 0.55) {
        const spin = calm ? 0.4 : now * 0.0042;
        const count = pct >= 0.85 ? 3 : 2;
        const arcR = r * 0.84;
        ctx.strokeStyle = FORGE_GOLD;
        ctx.lineWidth = Math.max(2.2, r * 0.1);
        for (let i = 0; i < count; i++) {
            const a = spin + (i * PI2) / count;
            ctx.beginPath();
            ctx.arc(cx, 0, arcR, a, a + 0.62);
            ctx.stroke();
        }
    }
    ctx.restore();
}

/** Crucible Cannon ground molten patch (`radius = 100`, wall-clipped, team-rimmed to separate from mob lava). */
export function drawForgeMoltenPatch(
    ctx: CanvasRenderingContext2D,
    radius: number,
    remainingTicks: number,
    totalTicks: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean
): void {
    const life = clamp01(remainingTicks / Math.max(1, totalTicks));
    const fade = life < 0.16 ? life / 0.16 : 1;
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");
    const spin = calm ? 0.25 : now * 0.00055;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Exact 100-unit translucent team footprint
    ctx.globalAlpha = 0.16 * fade;
    ctx.fillStyle = teamFill;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fill();

    // Inner organic flat molten magma pool strictly inside the team rim
    const lobes = 8;
    const drawLobePool = (baseR: number, amp: number, rot: number) => {
        ctx.beginPath();
        for (let i = 0; i < lobes; i++) {
            const a0 = rot + (i * PI2) / lobes;
            const a1 = rot + ((i + 1) * PI2) / lobes;
            const amid = (a0 + a1) * 0.5;
            const r0 = baseR * (1 - amp * (i % 2 ? 0.55 : 0.95));
            const rc = baseR * (1 + amp * (i % 2 ? 0.9 : 0.45));
            const r1 = baseR * (1 - amp * ((i + 1) % 2 ? 0.55 : 0.95));
            if (i === 0) ctx.moveTo(r0 * Math.cos(a0), r0 * Math.sin(a0));
            ctx.quadraticCurveTo(rc * Math.cos(amid), rc * Math.sin(amid), r1 * Math.cos(a1), r1 * Math.sin(a1));
        }
        ctx.closePath();
    };

    ctx.globalAlpha = 0.88 * fade;
    drawLobePool(radius * 0.82, 0.09, spin);
    ctx.fillStyle = FORGE_MOLTEN;
    ctx.fill();
    ctx.strokeStyle = FORGE_MOLTEN_LINE;
    ctx.lineWidth = 5;
    ctx.stroke();

    ctx.globalAlpha = 0.92 * fade;
    drawLobePool(radius * 0.58, 0.11, -spin * 0.7 + 0.5);
    ctx.fillStyle = FORGE_ORANGE;
    ctx.fill();

    // Three flat hot yellow-gold slag cores (stationary under reduced motion)
    const wobble = calm ? 0 : Math.sin(now * 0.004) * 3.5;
    ctx.fillStyle = FORGE_GOLD;
    for (const [bx, by, br] of [
        [-radius * 0.22, -radius * 0.14 + wobble * 0.6, radius * 0.18],
        [radius * 0.25, radius * 0.1 - wobble * 0.5, radius * 0.15],
        [-radius * 0.04, radius * 0.26, radius * 0.11],
    ] as const) {
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, PI2);
        ctx.fill();
    }

    // Bold team-colored outer ring at exact collision radius so ally/enemy and mob lava never mix
    ctx.globalAlpha = 0.95 * fade;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 8.5;
    ctx.stroke();
    ctx.strokeStyle = teamFill;
    ctx.lineWidth = 4.2;
    ctx.stroke();

    // Remaining-duration arc just inside the team rim
    if (life > 0.01 && life < 0.99) {
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(10, radius - 8), -PI * 0.5, -PI * 0.5 + life * PI2);
        ctx.strokeStyle = FORGE_GOLD;
        ctx.lineWidth = 3.2;
        ctx.stroke();
    }
    ctx.restore();
}

/** Shared helper: trace four L-shaped corner brackets around a centered `length × width` rectangle. */
function traceCornerBrackets(ctx: CanvasRenderingContext2D, hl: number, hw: number, armL: number, armW: number): void {
    ctx.beginPath();
    // Top-left
    ctx.moveTo(-hl, -hw + armW); ctx.lineTo(-hl, -hw); ctx.lineTo(-hl + armL, -hw);
    // Top-right
    ctx.moveTo(hl - armL, -hw); ctx.lineTo(hl, -hw); ctx.lineTo(hl, -hw + armW);
    // Bottom-right
    ctx.moveTo(hl, hw - armW); ctx.lineTo(hl, hw); ctx.lineTo(hl - armL, hw);
    // Bottom-left
    ctx.moveTo(-hl + armL, hw); ctx.lineTo(-hl, hw); ctx.lineTo(-hl, hw - armW);
}

/** Local player aiming footprint for Slab Caster (exact `length × width` = 220 × 60). */
export function drawForgeSlabAim(
    ctx: CanvasRenderingContext2D,
    length: number,
    width: number,
    teamHex: number,
    colors: BodyColors
): void {
    const hl = length * 0.5, hw = width * 0.5;
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.fillStyle = teamFill;
    ctx.globalAlpha = 0.1;
    ctx.fillRect(-hl, -hw, length, width);

    // Subtle dashed exact footprint
    ctx.globalAlpha = 0.72;
    ctx.setLineDash([14, 10]);
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 6;
    ctx.strokeRect(-hl, -hw, length, width);
    ctx.strokeStyle = teamFill;
    ctx.lineWidth = 3;
    ctx.strokeRect(-hl, -hw, length, width);
    ctx.setLineDash([]);

    // Bold team corner brackets
    ctx.globalAlpha = 0.92;
    traceCornerBrackets(ctx, hl, hw, Math.min(34, hl * 0.34), Math.min(20, hw * 0.68));
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 9;
    ctx.stroke();
    ctx.strokeStyle = teamFill;
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.restore();
}

/** Slab Caster 0.5s drop warning (`ground:forge:slabWarn`, exact 220 × 60, team brackets + closing drop bar). */
export function drawForgeSlabWarning(
    ctx: CanvasRenderingContext2D,
    length: number,
    width: number,
    progress: number,
    teamHex: number,
    colors: BodyColors,
    calm: boolean
): void {
    const p = clamp01(progress);
    const hl = length * 0.5, hw = width * 0.5;
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Exact 220 x 60 footprint wash
    ctx.globalAlpha = calm ? 0.16 : 0.12 + 0.12 * p;
    ctx.fillStyle = teamFill;
    ctx.fillRect(-hl, -hw, length, width);

    // Dashed exact perimeter
    ctx.globalAlpha = 0.84;
    ctx.setLineDash([14, 10]);
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 6.5;
    ctx.strokeRect(-hl, -hw, length, width);
    ctx.strokeStyle = teamFill;
    ctx.lineWidth = 3.2;
    ctx.strokeRect(-hl, -hw, length, width);
    ctx.setLineDash([]);

    // Growing inner billet impact indicator reaching exact footprint at p = 1 (steady, zero strobe)
    const grow = 0.3 + 0.7 * p;
    const il = length * grow, iw = width * grow;
    ctx.globalAlpha = 0.42;
    ctx.fillStyle = FORGE_MOLTEN;
    ctx.fillRect(-il * 0.5, -iw * 0.5, il, iw);
    ctx.globalAlpha = 0.94;
    ctx.strokeStyle = FORGE_INK;
    ctx.lineWidth = 6;
    ctx.strokeRect(-il * 0.5, -iw * 0.5, il, iw);
    ctx.strokeStyle = FORGE_GOLD;
    ctx.lineWidth = 2.8;
    ctx.strokeRect(-il * 0.5, -iw * 0.5, il, iw);

    // Prominent team-colored L-corner brackets (separates cleanly from solid-red monster drop warnings)
    ctx.globalAlpha = 1;
    traceCornerBrackets(ctx, hl, hw, Math.min(38, hl * 0.36), Math.min(22, hw * 0.72));
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 10.5;
    ctx.stroke();
    ctx.strokeStyle = teamFill;
    ctx.lineWidth = 5.2;
    ctx.stroke();
    ctx.restore();
}

/** Landed Slab Caster steel billet (`ground:forge:slab`, exact 220 × 60 OBB, team rim + cooling core & cracks by HP). */
export function drawForgeSlabGround(
    ctx: CanvasRenderingContext2D,
    length: number,
    width: number,
    hpRatio: number,
    teamHex: number,
    colors: BodyColors
): void {
    const ratio = clamp01(hpRatio);
    const hl = length * 0.5, hw = width * 0.5;
    if (hl <= 0 || hw <= 0) return;

    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");
    const ironFill = colors.fill(0x453d3a);
    const charFill = colors.fill(0x5e4636);
    const copperFill = colors.fill(0xb8752f);
    const inkStroke = colors.fill(0x241a16);
    const moltenFill = colors.fill(0xd9602b);
    const orangeFill = colors.fill(0xffa53a);
    const goldFill = colors.fill(0xffe07a);
    const moltenLine = colors.fill(0x6e2410);

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Outer team-colored armored billet frame matching exact OBB bounds
    const rOuter = Math.min(8, hw * 0.28);
    ctx.beginPath();
    ctx.roundRect(-hl, -hw, length, width, rOuter);
    ctx.fillStyle = teamFill;
    ctx.fill();
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 6.5;
    ctx.stroke();

    // Inner forged dark-iron billet body
    const rim = Math.min(8.5, hw * 0.29);
    const il = Math.max(4, length - rim * 2), iw = Math.max(4, width - rim * 2);
    ctx.beginPath();
    ctx.roundRect(-il * 0.5, -iw * 0.5, il, iw, Math.max(2, rOuter - 3));
    ctx.fillStyle = ironFill;
    ctx.fill();
    ctx.strokeStyle = inkStroke;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Charred iron shoulder bevel + four copper corner rivets
    const shPad = 5;
    if (il > shPad * 2 + 8 && iw > shPad * 2 + 8) {
        ctx.fillStyle = charFill;
        ctx.beginPath();
        ctx.roundRect(-il * 0.5 + shPad, -iw * 0.5 + shPad, il - shPad * 2, iw - shPad * 2, 3);
        ctx.fill();
    }
    const rx = il * 0.5 - 11, ry = iw * 0.5 - 8.5;
    if (rx > 12 && ry > 4) {
        ctx.fillStyle = copperFill;
        ctx.strokeStyle = inkStroke;
        ctx.lineWidth = 2;
        for (const sx of [-1, 1]) {
            for (const sy of [-1, 1]) {
                ctx.beginPath();
                ctx.arc(sx * rx, sy * ry, 4, 0, PI2);
                ctx.fill();
                ctx.stroke();
            }
        }
    }

    // Central molten ingot durability core (cools from the outer ends inward as durability drops)
    const coreFullL = Math.max(12, il - 38);
    const coreH = Math.max(8, iw * 0.42);
    ctx.beginPath();
    ctx.roundRect(-coreFullL * 0.5, -coreH * 0.5, coreFullL, coreH, coreH * 0.35);
    ctx.fillStyle = "#2b221f";
    ctx.fill();
    ctx.strokeStyle = inkStroke;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    if (ratio > 0.02) {
        const intactL = Math.max(8, coreFullL * ratio);
        ctx.beginPath();
        ctx.roundRect(-intactL * 0.5, -coreH * 0.5, intactL, coreH, coreH * 0.35);
        ctx.fillStyle = moltenFill;
        ctx.fill();
        ctx.strokeStyle = moltenLine;
        ctx.lineWidth = 2;
        ctx.stroke();

        const midH = coreH * 0.62;
        ctx.beginPath();
        ctx.roundRect(-intactL * 0.46, -midH * 0.5, intactL * 0.92, midH, midH * 0.4);
        ctx.fillStyle = orangeFill;
        ctx.fill();

        if (ratio > 0.25) {
            const hotH = coreH * 0.28;
            ctx.beginPath();
            ctx.roundRect(-intactL * 0.4, -hotH * 0.5, intactL * 0.8, hotH, hotH * 0.5);
            ctx.fillStyle = goldFill;
            ctx.fill();
        }
    }

    // Structural fracture cracks appear on the steel body as durability drops below 72% and 40%
    if (ratio < 0.72) {
        ctx.strokeStyle = inkStroke;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        // Outer cracks
        ctx.moveTo(-hl * 0.58, -hw + 2);
        ctx.lineTo(-hl * 0.48, -hw * 0.15);
        ctx.lineTo(-hl * 0.54, hw * 0.52);
        ctx.moveTo(hl * 0.56, hw - 2);
        ctx.lineTo(hl * 0.45, hw * 0.12);
        ctx.lineTo(hl * 0.52, -hw * 0.48);
        if (ratio < 0.4) {
            // Deep central fracture cracks
            ctx.moveTo(-hl * 0.18, -hw + 2);
            ctx.lineTo(-hl * 0.06, -hw * 0.05);
            ctx.lineTo(-hl * 0.14, hw - 2);
            ctx.moveTo(hl * 0.2, hw - 2);
            ctx.lineTo(hl * 0.1, 0);
            ctx.lineTo(hl * 0.22, -hw + 2);
        }
        ctx.stroke();
    }
    ctx.restore();
}

/**
 * Slag Pourer segmented molten ribbon (`ground:forge:slag` or `ground:forge:slag:ax,ay,bx,by;...`).
 * Exact hitbox width `width` (70) with round capsule endcaps matching `livingOnLine`; bold team rim separates from mob slag.
 */
export function drawForgeSlagTrail(
    ctx: CanvasRenderingContext2D,
    name: string,
    worldX: number,
    worldY: number,
    worldAngle: number,
    halfLen: number,
    width: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean
): void {
    slagScratch.length = 0;
    if (name.length > 18) {
        let start = 18;
        while (start < name.length) {
            const sep = name.indexOf(";", start);
            const end = sep === -1 ? name.length : sep;
            const c1 = name.indexOf(",", start);
            const c2 = c1 === -1 || c1 >= end ? -1 : name.indexOf(",", c1 + 1);
            const c3 = c2 === -1 || c2 >= end ? -1 : name.indexOf(",", c2 + 1);
            if (c3 !== -1 && c3 < end) {
                const ax = Number(name.slice(start, c1));
                const ay = Number(name.slice(c1 + 1, c2));
                const bx = Number(name.slice(c2 + 1, c3));
                const by = Number(name.slice(c3 + 1, end));
                if (Number.isFinite(ax) && Number.isFinite(ay) && Number.isFinite(bx) && Number.isFinite(by)) {
                    slagScratch.push(ax, ay, bx, by);
                }
            }
            if (sep === -1) break;
            start = sep + 1;
        }
    }
    if (slagScratch.length === 0) {
        const dx = halfLen * Math.cos(worldAngle);
        const dy = halfLen * Math.sin(worldAngle);
        slagScratch.push(worldX - dx, worldY - dy, worldX + dx, worldY + dy);
    }

    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");

    const traceSegments = () => {
        ctx.beginPath();
        for (let i = 0; i < slagScratch.length; i += 4) {
            ctx.moveTo(slagScratch[i], slagScratch[i + 1]);
            ctx.lineTo(slagScratch[i + 2], slagScratch[i + 3]);
        }
    };

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Exact hitbox capsule: dark team-shade outer edge + bold team-colored rim
    traceSegments();
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = width;
    ctx.stroke();

    ctx.strokeStyle = teamFill;
    ctx.lineWidth = Math.max(8, width - 9);
    ctx.stroke();

    // Inner dark-molten channel separating team rim from molten slag core
    ctx.strokeStyle = FORGE_MOLTEN_LINE;
    ctx.lineWidth = width * 0.56;
    ctx.stroke();

    // Outer molten orange + inner bright orange stream
    ctx.strokeStyle = FORGE_MOLTEN;
    ctx.lineWidth = width * 0.44;
    ctx.stroke();

    ctx.strokeStyle = FORGE_ORANGE;
    ctx.lineWidth = width * 0.24;
    ctx.stroke();

    // Crisp molten gold slag beads along each segment (matching approved sketch)
    const phase = calm ? 0 : now * 0.003;
    ctx.fillStyle = FORGE_GOLD;
    for (let i = 0; i < slagScratch.length; i += 4) {
        const ax = slagScratch[i], ay = slagScratch[i + 1];
        const bx = slagScratch[i + 2], by = slagScratch[i + 3];
        const dx = bx - ax, dy = by - ay;
        const len = Math.hypot(dx, dy);
        if (len < 1) {
            ctx.beginPath();
            ctx.arc(ax, ay, width * 0.13, 0, PI2);
            ctx.fill();
            continue;
        }
        const ux = dx / len, uy = dy / len;
        const nx = -uy, ny = ux;
        const step = 52;
        const count = Math.max(1, Math.floor(len / step));
        for (let k = 0; k <= count; k++) {
            const dist = count === 0 ? len * 0.5 : (len * (k + 0.5)) / (count + 1);
            const sway = Math.sin(k * 2.1 + phase) * (width * 0.075);
            const r = width * (k % 2 === 0 ? 0.13 : 0.095);
            ctx.beginPath();
            ctx.arc(ax + ux * dist + nx * sway, ay + uy * dist + ny * sway, r, 0, PI2);
            ctx.fill();
        }
    }
    ctx.restore();
}

const EMBER_SPRITE_SIDE = 128;
const EMBER_SPRITE_RING_RATIO = 0.72;
let emberMarkSprite: CachedSurface | null = null;
let emberMarkEpoch = -1;

function getEmberMarkSprite(): CachedSurface | null {
    const ep = canvasEpoch();
    if (emberMarkSprite && emberMarkEpoch === ep) return emberMarkSprite;
    if (emberMarkSprite) {
        releaseSurface(emberMarkSprite);
        emberMarkSprite = null;
    }
    if (typeof document === "undefined") return null;
    emberMarkEpoch = ep;
    emberMarkSprite = bakeSurface(EMBER_SPRITE_SIDE, EMBER_SPRITE_SIDE, true, (c) => {
        const half = EMBER_SPRITE_SIDE * 0.5;
        const ringR = half * EMBER_SPRITE_RING_RATIO;
        c.lineCap = "round";
        c.lineJoin = "round";

        // Crisp flat dashed ember ring
        c.beginPath();
        c.arc(half, half, ringR, 0, PI2);
        c.setLineDash([12, 9.5]);
        c.strokeStyle = FORGE_MOLTEN_LINE;
        c.lineWidth = 6.2;
        c.stroke();
        c.strokeStyle = FORGE_ORANGE;
        c.lineWidth = 3.0;
        c.stroke();
        c.setLineDash([]);

        // Three flat ember-diamond sparks on the ring
        const dOut = 10.5;
        const dIn = dOut * 0.5;
        for (let i = 0; i < 3; i++) {
            const a = (i * PI2) / 3;
            const cx = half + ringR * Math.cos(a);
            const cy = half + ringR * Math.sin(a);
            c.beginPath();
            c.moveTo(cx, cy - dOut);
            c.lineTo(cx + dOut * 0.72, cy);
            c.lineTo(cx, cy + dOut);
            c.lineTo(cx - dOut * 0.72, cy);
            c.closePath();
            c.fillStyle = FORGE_MOLTEN;
            c.fill();
            c.strokeStyle = FORGE_MOLTEN_LINE;
            c.lineWidth = 2.8;
            c.stroke();

            c.beginPath();
            c.moveTo(cx, cy - dIn);
            c.lineTo(cx + dIn * 0.72, cy);
            c.lineTo(cx, cy + dIn);
            c.lineTo(cx - dIn * 0.72, cy);
            c.closePath();
            c.fillStyle = FORGE_GOLD;
            c.fill();
        }
    });
    return emberMarkSprite;
}

/** Flat on-body Ember mark rendered around any entity afflicted with Cinder Shot's `ember` debuff. */
export function drawEmberBodyMark(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    baseR: number,
    scale: number,
    seed: number,
    alpha: number,
    now: number,
    calm: boolean
): void {
    if (baseR <= 1 || alpha <= 0.01) return;
    const ringR = baseR * 1.18 + 3 * scale;
    const spin = calm ? (seed % 7) * 0.45 : now * 0.0018 + (seed & 31);
    const sprite = getEmberMarkSprite();
    if (sprite) {
        const halfDraw = ringR / EMBER_SPRITE_RING_RATIO;
        const cos = Math.cos(spin), sin = Math.sin(spin);
        const prevAlpha = ctx.globalAlpha;
        ctx.setTransform(cos, sin, -sin, cos, sx, sy);
        ctx.globalAlpha = alpha * 0.92;
        ctx.drawImage(sprite, -halfDraw, -halfDraw, halfDraw * 2, halfDraw * 2);
        ctx.globalAlpha = prevAlpha;
        return;
    }

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = alpha * 0.92;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.beginPath();
    ctx.arc(sx, sy, ringR, 0, PI2);
    ctx.setLineDash([Math.max(6, 14 * scale), Math.max(5, 11 * scale)]);
    ctx.lineDashOffset = calm ? 0 : -now * 0.025;
    ctx.strokeStyle = FORGE_MOLTEN_LINE;
    ctx.lineWidth = Math.max(3, 7 * scale);
    ctx.stroke();
    ctx.strokeStyle = FORGE_ORANGE;
    ctx.lineWidth = Math.max(1.5, 3.4 * scale);
    ctx.stroke();
    ctx.setLineDash([]);

    const dOut = Math.max(5.5, 10.5 * scale);
    const dIn = dOut * 0.5;
    for (let i = 0; i < 3; i++) {
        const a = spin + (i * PI2) / 3;
        const cx = sx + ringR * Math.cos(a);
        const cy = sy + ringR * Math.sin(a);
        ctx.beginPath();
        ctx.moveTo(cx, cy - dOut);
        ctx.lineTo(cx + dOut * 0.72, cy);
        ctx.lineTo(cx, cy + dOut);
        ctx.lineTo(cx - dOut * 0.72, cy);
        ctx.closePath();
        ctx.fillStyle = FORGE_MOLTEN;
        ctx.fill();
        ctx.strokeStyle = FORGE_MOLTEN_LINE;
        ctx.lineWidth = Math.max(1.5, 3 * scale);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(cx, cy - dIn);
        ctx.lineTo(cx + dIn * 0.72, cy);
        ctx.lineTo(cx, cy + dIn);
        ctx.lineTo(cx - dIn * 0.72, cy);
        ctx.closePath();
        ctx.fillStyle = FORGE_GOLD;
        ctx.fill();
    }
    ctx.restore();
}

/** Wall-clipped Cinder Shot ember chain detonation (`VisualEventKind.ShellBurst`, `radius = 200`, `color = 0xff6b2b`). */
export function drawEmberExplosion(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    calm: boolean,
    clipPolygon: (ctx: CanvasRenderingContext2D) => void
): void {
    const fade = Math.max(0, 1 - t);
    const easeOut = 1 - fade * fade;
    const curR = radius * scale * (calm ? 0.86 : 0.28 + 0.72 * easeOut);

    ctx.save();
    clipPolygon(ctx);
    ctx.clip();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Exact 200-unit blast & ember-spread perimeter
    ctx.globalAlpha = 0.22 * fade;
    ctx.fillStyle = FORGE_MOLTEN;
    ctx.beginPath();
    ctx.arc(sx, sy, radius * scale, 0, PI2);
    ctx.fill();

    ctx.globalAlpha = 0.8 * fade;
    ctx.beginPath();
    ctx.arc(sx, sy, radius * scale, 0, PI2);
    ctx.strokeStyle = FORGE_MOLTEN_LINE;
    ctx.lineWidth = Math.max(2.5, 6.5 * scale);
    ctx.stroke();
    ctx.strokeStyle = FORGE_MOLTEN;
    ctx.lineWidth = Math.max(1.5, 3.2 * scale);
    ctx.stroke();

    // Expanding jagged 8-point cinder starburst (outer molten, mid orange, core gold)
    const traceStar = (rOuter: number, rInner: number, rot: number) => {
        ctx.beginPath();
        for (let i = 0; i < 16; i++) {
            const a = rot + (i * PI2) / 16;
            const r = i % 2 === 0 ? rOuter : rInner;
            const x = sx + r * Math.cos(a), y = sy + r * Math.sin(a);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
    };

    ctx.globalAlpha = 0.96 * fade;
    traceStar(curR, curR * 0.56, 0.2);
    ctx.fillStyle = FORGE_MOLTEN;
    ctx.fill();
    ctx.strokeStyle = FORGE_MOLTEN_LINE;
    ctx.lineWidth = Math.max(3, 8 * scale);
    ctx.stroke();

    traceStar(curR * 0.68, curR * 0.36, 0.2);
    ctx.fillStyle = FORGE_ORANGE;
    ctx.fill();

    traceStar(curR * 0.38, curR * 0.2, 0.2);
    ctx.fillStyle = FORGE_GOLD;
    ctx.fill();

    // Six radiating cinder-spread spark pellets inside exact radius
    const sparkDist = curR * 0.88;
    const sr = Math.max(3.5, 9 * scale * (0.65 + 0.35 * fade));
    for (let i = 0; i < 6; i++) {
        const a = 0.52 + (i * PI2) / 6;
        const px = sx + sparkDist * Math.cos(a);
        const py = sy + sparkDist * Math.sin(a);
        ctx.beginPath();
        ctx.arc(px, py, sr, 0, PI2);
        ctx.fillStyle = FORGE_GOLD;
        ctx.fill();
        ctx.strokeStyle = FORGE_MOLTEN_LINE;
        ctx.lineWidth = Math.max(1.8, 3.8 * scale);
        ctx.stroke();
    }
    ctx.restore();
}

/** Flat wavy heat / lockout steam lines venting from Overheater radiator fins when hot or overheated. */
export function drawOverheaterSteam(
    ctx: CanvasRenderingContext2D,
    size: number,
    width: number,
    border: number,
    meter: number,
    now: number,
    calm: boolean
): void {
    const locked = (meter & OVERHEAT_LOCK) !== 0;
    const heat = (meter & (OVERHEAT_LOCK - 1)) / 100;
    if (!locked && heat < 0.65) return;

    const hs = size * 0.5, hw = width * 0.5;
    const drift = calm ? 0 : Math.sin(now * 0.012) * 3.5;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const drawWisp = (bx: number, side: number) => {
        const y0 = side * (hw * 1.18);
        const y1 = side * (hw * 1.48);
        const y2 = side * (hw * 1.76);
        const y3 = side * (hw * 2.02);
        ctx.beginPath();
        ctx.moveTo(bx, y0);
        ctx.lineTo(bx - 4 + drift * 0.4, y1);
        ctx.lineTo(bx + 4 - drift * 0.4, y2);
        ctx.lineTo(bx - 2 + drift * 0.5, y3);
        ctx.strokeStyle = locked ? FORGE_INK : FORGE_MOLTEN_LINE;
        ctx.lineWidth = Math.max(5.2, border * 0.88);
        ctx.stroke();
        ctx.strokeStyle = locked ? "#e8e0d8" : heat >= 0.86 ? FORGE_GOLD : FORGE_ORANGE;
        ctx.lineWidth = Math.max(2.8, border * 0.48);
        ctx.stroke();
    };

    drawWisp(hs - 16, -1);
    drawWisp(hs - 4, 1);
    ctx.restore();
}

/**
 * Recaster live barrel overlay:
 * - When inhaling (`RECAST_INHALING`): exact ±35 deg, 170-unit forward intake cone with inward suction cues & pulled pellets.
 * - Always when scrap > 0 or inhaling: 6 clearly countable molten scrap nuggets along the copper intake shoulders.
 */
export function drawRecasterBarrelOverlay(
    ctx: CanvasRenderingContext2D,
    size: number,
    width: number,
    border: number,
    scale: number,
    meter: number,
    now: number,
    calm: boolean
): void {
    const inhaling = (meter & RECAST_INHALING) !== 0;
    const { reach, halfArcDeg, limit } = WEAPON_BY_ID.recaster.recast!;
    const scrap = Math.min(limit, meter & (RECAST_INHALING - 1));
    if (!inhaling && scrap <= 0) return;

    const hs = size * 0.5, hw = width * 0.5;
    const jawX0 = Math.max(54 - hs, hs - 30);
    const tipX = hs + width * 0.32;
    const span = tipX - jawX0;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (inhaling) {
        const arc = (halfArcDeg * PI) / 180;
        const r = reach / Math.max(0.01, scale);
        const mx = hs;

        // Exact ±35 deg, reach 170 intake sector
        ctx.beginPath();
        ctx.moveTo(mx, 0);
        ctx.arc(mx, 0, r, -arc, arc);
        ctx.closePath();
        ctx.fillStyle = "rgba(224, 168, 90, 0.14)";
        ctx.fill();

        ctx.setLineDash([12, 9]);
        ctx.lineDashOffset = calm ? 0 : now * 0.06;
        ctx.strokeStyle = FORGE_MOLTEN_LINE;
        ctx.lineWidth = Math.max(3.6, border * 0.72);
        ctx.stroke();
        ctx.strokeStyle = FORGE_ORANGE;
        ctx.lineWidth = Math.max(1.8, border * 0.38);
        ctx.stroke();
        ctx.setLineDash([]);

        // Two flat inward suction waves moving from cone edge toward the smelter mouth
        const phase = calm ? 0.45 : (now * 0.0014) % 1;
        for (let w = 0; w < 2; w++) {
            const frac = 1 - ((phase + w * 0.5) % 1);
            const wr = Math.max(width * 0.46, r * (0.28 + 0.66 * frac));
            ctx.globalAlpha = 0.25 + 0.6 * (1 - Math.abs(frac - 0.5) * 1.4);
            ctx.beginPath();
            ctx.arc(mx, 0, wr, -arc * 0.84, arc * 0.84);
            ctx.strokeStyle = FORGE_MOLTEN_LINE;
            ctx.lineWidth = Math.max(3.5, border * 0.65);
            ctx.stroke();
            ctx.strokeStyle = FORGE_GOLD;
            ctx.lineWidth = Math.max(1.8, border * 0.32);
            ctx.stroke();
        }
        ctx.globalAlpha = 1;

        // Two incoming enemy pellets drawn along the intake rays with pull-lines (matching approved sketch)
        for (let k = 0; k < 2; k++) {
            const side = k === 0 ? -1 : 1;
            const pFrac = calm ? (k === 0 ? 0.56 : 0.78) : 1 - ((phase + k * 0.42) % 1);
            const dist = Math.max(width * 0.48, r * (0.28 + 0.6 * pFrac));
            const a = side * arc * 0.54;
            const ca = Math.cos(a), sa = Math.sin(a);
            const px = mx + dist * ca, py = dist * sa;
            // Short dashed suction line trailing behind each incoming pellet
            ctx.beginPath();
            ctx.moveTo(px + ca * 8, py + sa * 8);
            ctx.lineTo(mx + Math.min(r * 0.96, dist + 34) * ca, Math.min(r * 0.96, dist + 34) * sa);
            ctx.setLineDash([5, 5]);
            ctx.strokeStyle = FORGE_GOLD;
            ctx.lineWidth = 2.6;
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.beginPath();
            ctx.arc(px, py, 6.2, 0, PI2);
            ctx.fillStyle = "#b8c2cc";
            ctx.fill();
            ctx.strokeStyle = FORGE_INK;
            ctx.lineWidth = 3;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(px, py, 2.7, 0, PI2);
            ctx.fillStyle = FORGE_GOLD;
            ctx.fill();
        }

        // Brightened active throat lip showing the mouth is wide open
        const throatX = jawX0 + span * 0.34;
        ctx.beginPath();
        ctx.arc(throatX + hw * 0.14, 0, hw * 0.54, -1.05, 1.05);
        ctx.strokeStyle = FORGE_GOLD;
        ctx.lineWidth = Math.max(2.8, border * 0.48);
        ctx.stroke();
    }

    // Six countable scrap slots (3 along upper copper shoulder, 3 along lower copper shoulder)
    const perSide = Math.ceil(limit / 2);
    for (let s = 0; s < limit; s++) {
        const col = s % perSide;
        const side = s < perSide ? -1 : 1;
        const frac = perSide <= 1 ? 0.5 : col / (perSide - 1);
        const px = jawX0 + span * (0.24 + 0.62 * frac);
        const py = side * hw * (1.06 + 0.16 * frac);
        const filled = s < scrap;

        ctx.beginPath();
        ctx.arc(px, py, filled ? 5.5 : 3.4, 0, PI2);
        ctx.fillStyle = filled ? FORGE_ORANGE : "#2b221f";
        ctx.fill();
        ctx.strokeStyle = FORGE_INK;
        ctx.lineWidth = filled ? 3 : 2.2;
        ctx.stroke();

        if (filled) {
            ctx.beginPath();
            ctx.arc(px, py, 2.6, 0, PI2);
            ctx.fillStyle = FORGE_GOLD;
            ctx.fill();
        }
    }
    ctx.restore();
}
