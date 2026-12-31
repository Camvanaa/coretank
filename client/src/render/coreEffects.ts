import type { BodyColors } from "./mobBodies";

const PI2 = Math.PI * 2;
const NUO_GOLD = 0xffd84d;

export const NUO_HARMONY_TETHER_COLOR = 0xffd84d;

function strokeDual(ctx: CanvasRenderingContext2D, dark: string, light: string, wDark: number, wLight: number): void {
    ctx.strokeStyle = dark;
    ctx.lineWidth = wDark;
    ctx.stroke();
    ctx.strokeStyle = light;
    ctx.lineWidth = wLight;
    ctx.stroke();
}

function tracePoly(ctx: CanvasRenderingContext2D, r: number, sides: number, rot: number): void {
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
        const a = rot + (i * PI2) / sides;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    }
    ctx.closePath();
}

function traceStar(ctx: CanvasRenderingContext2D, rOuter: number, rInner: number, points: number, rot: number): void {
    ctx.beginPath();
    const total = points * 2;
    for (let i = 0; i < total; i++) {
        const a = rot + (i * Math.PI) / points;
        const r = i % 2 === 0 ? rOuter : rInner;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    }
    ctx.closePath();
}

/**
 * Mauler Dark-Light Field (`VisualEventKind.DarkLightField`):
 * - Standard field (`color !== 0xffd84d`): deep obsidian-violet eclipsed event horizon with
 *   counter-rotating dark-light horizon segments, 8 inward collapse wedges, and crisp gilded violet rim.
 *   Completely distinct from Gravity Cannon's simple spiral well.
 * - T6 Terminal Singularity (`color === 0xffd84d`): obsidian-gold inverted 8-point star eclipse shockwave.
 */
export function drawDarkLightFieldEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    now: number,
    colorHex: number,
    colors: BodyColors,
    calm: boolean
): void {
    const r = Math.max(12, radius * scale);
    const fade = Math.max(0, 1 - t);
    const easeOut = 1 - fade * fade;
    const isSingularity = colorHex === NUO_GOLD;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    if (isSingularity) {
        // T6 Terminal Singularity detonation: obsidian core + expanding gilded 8-point star eclipse
        const curR = r * (calm ? 0.88 : 0.22 + 0.78 * easeOut);
        ctx.globalAlpha = (calm ? 0.2 : 0.34) * fade;
        ctx.fillStyle = "#181024";
        ctx.beginPath();
        ctx.arc(0, 0, curR, 0, PI2);
        ctx.fill();

        const rot = calm ? 0 : t * 0.7;
        traceStar(ctx, curR, curR * 0.62, 8, rot);
        ctx.globalAlpha = (calm ? 0.42 : 0.78) * fade;
        strokeDual(ctx, "#3a1b54", "#ffd84d", Math.max(3.5, 16 * scale * (0.4 + 0.6 * fade)), Math.max(2, 8.5 * scale * (0.4 + 0.6 * fade)));

        // Outer exact detonation boundary
        ctx.globalAlpha = (calm ? 0.42 : 0.68) * fade;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, PI2);
        ctx.strokeStyle = "#c278ff";
        ctx.lineWidth = Math.max(1.8, 5 * scale);
        ctx.stroke();
        ctx.restore();
        return;
    }

    // Smooth bell envelope so overlapping 480ms pulses form a continuous eclipse field
    const shown = Math.min(1, 6 * t, 4.2 * (1 - t));
    if (shown <= 0.01) {
        ctx.restore();
        return;
    }
    const accent = colors.fill(colorHex);
    const darkInk = "#201330";
    const midVoid = "#361e52";
    const spin = calm ? 0 : now * 0.00085;
    const revSpin = calm ? 0 : -now * 0.0013;

    // 1. Stepped obsidian-violet abyssal floor + inner eclipse disc
    ctx.globalAlpha = (calm ? 0.14 : 0.2) * shown;
    ctx.fillStyle = darkInk;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, PI2);
    ctx.fill();

    ctx.globalAlpha = (calm ? 0.16 : 0.24) * shown;
    ctx.fillStyle = midVoid;
    tracePoly(ctx, r * 0.68, 8, spin * 0.5);
    ctx.fill();

    ctx.globalAlpha = (calm ? 0.18 : 0.3) * shown;
    ctx.fillStyle = "#160d24";
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.34, 0, PI2);
    ctx.fill();

    // 2. Crisp dark-ink + violet outer event-horizon boundary with 8 cardinal notch ticks
    ctx.globalAlpha = (calm ? 0.58 : 0.84) * shown;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, PI2);
    strokeDual(ctx, "#48266d", accent, Math.max(3.2, 11 * scale), Math.max(1.8, 5.5 * scale));

    // 3. Counter-rotating segmented eclipse arcs (horizon ring + inner dark-light band)
    const arcSpecs: readonly [number, number, number, string, number][] = [
        [r * 0.86, 4, spin, "#d9a6ff", 0.72],
        [r * 0.52, 4, revSpin, "#ffd84d", 0.62],
    ];
    for (const [arcR, count, baseAng, strokeCol, aMul] of arcSpecs) {
        ctx.globalAlpha = (calm ? aMul * 0.6 : aMul) * shown;
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = Math.max(1.8, 5.2 * scale);
        const step = PI2 / count;
        for (let i = 0; i < count; i++) {
            const a0 = baseAng + i * step;
            ctx.beginPath();
            ctx.arc(0, 0, arcR, a0, a0 + step * 0.44);
            ctx.stroke();
        }
    }

    // 4. Eight inward-pointing gravitational collapse chevrons (subtle pull cues)
    if (!calm) {
        const pullWave = (now * 0.0014) % 1;
        const chevR = r * (0.9 - pullWave * 0.44);
        const chevAlpha = Math.sin(pullWave * Math.PI) * 0.74 * shown;
        if (chevAlpha > 0.02) {
            const wing = Math.max(6, 20 * scale);
            ctx.globalAlpha = chevAlpha;
            ctx.strokeStyle = "#e6c4ff";
            ctx.lineWidth = Math.max(1.8, 4.5 * scale);
            for (let i = 0; i < 8; i++) {
                const a = spin * 0.35 + (i * PI2) / 8;
                const ca = Math.cos(a), sa = Math.sin(a);
                const px = -sa, py = ca;
                const tipX = ca * (chevR - wing * 0.75);
                const tipY = sa * (chevR - wing * 0.75);
                const baseX = ca * (chevR + wing * 0.35);
                const baseY = sa * (chevR + wing * 0.35);
                ctx.beginPath();
                ctx.moveTo(baseX + px * wing * 0.65, baseY + py * wing * 0.65);
                ctx.lineTo(tipX, tipY);
                ctx.lineTo(baseX - px * wing * 0.65, baseY - py * wing * 0.65);
                ctx.stroke();
            }
        }
    }

    // 5. Inner golden-violet 8-point singularity emblem ring around Mauler
    ctx.globalAlpha = (calm ? 0.42 : 0.72) * shown;
    traceStar(ctx, r * 0.24, r * 0.14, 8, revSpin);
    ctx.strokeStyle = "#ffd84d";
    ctx.lineWidth = Math.max(1.6, 4.2 * scale);
    ctx.stroke();

    ctx.restore();
}

/**
 * Mauler Delayed Meltdown / Ravana Indomitable furnace purge flare (`VisualEventKind.FurnacePurge`):
 * Expanding flat hexagonal slag-gold crucible ring venting 6 clean radial ember bars.
 */
export function drawFurnacePurgeEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    colorHex: number,
    colors: BodyColors,
    calm: boolean
): void {
    const fade = Math.max(0, 1 - t);
    if (fade <= 0.01) return;
    const easeOut = 1 - fade * fade;
    const maxR = Math.max(16, radius * scale);
    const curR = maxR * (calm ? 0.85 : 0.38 + 0.62 * easeOut);
    const fill = colors.fill(colorHex);
    const stroke = colors.outline(colorHex, "shade");

    ctx.save();
    ctx.translate(sx, sy);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Crisp hexagonal furnace purge ring
    tracePoly(ctx, curR, 6, Math.PI / 6);
    ctx.globalAlpha = (calm ? 0.14 : 0.22) * fade;
    ctx.fillStyle = fill;
    ctx.fill();

    ctx.globalAlpha = (calm ? 0.56 : 0.9) * fade;
    strokeDual(ctx, stroke, fill, Math.max(3, 10 * scale * (0.45 + 0.55 * fade)), Math.max(1.8, 5.5 * scale * (0.45 + 0.55 * fade)));

    // 6 radial molten vent bars
    if (!calm) {
        const inner = curR * 0.72;
        const outer = curR * 1.14;
        ctx.globalAlpha = 0.85 * fade;
        for (let i = 0; i < 6; i++) {
            const a = (i * PI2) / 6;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
            ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
            strokeDual(ctx, stroke, "#fff4cc", Math.max(2.6, 8 * scale * fade), Math.max(1.3, 3.8 * scale * fade));
        }
    }
    ctx.restore();
}

/**
 * Condor Celestialflight piercing acoustic crescent wave (`VisualEventKind.CondorArc`):
 * Flies down the full `(sx, sy) -> (ex, ey)` corridor (up to 1050u, wall-clamped) at exact `halfWidth = radius`,
 * displaying subtle sonic corridor rails and a sharp aerodynamic crescent blade with trailing harmonic chevrons.
 */
export function drawCondorArcEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    ex: number,
    ey: number,
    halfWidth: number,
    scale: number,
    t: number,
    colorHex: number,
    colors: BodyColors,
    calm: boolean
): void {
    const dx = ex - sx;
    const dy = ey - sy;
    const len = Math.hypot(dx, dy);
    if (len < 4) return;

    const fade = Math.max(0, 1 - t);
    const hw = Math.max(10, halfWidth * scale);
    const angle = Math.atan2(dy, dx);
    const isGolden = colorHex === 0xffe875;
    const fill = isGolden ? "#ffca28" : "#22d4ff";
    const stroke = isGolden ? "#7d5307" : "#0e5c78";
    const edgeAccent = isGolden ? "#fff6bf" : "#d8fbff";
    void colors;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(angle);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // 1. Exact-width sonic corridor footprint so player & foes read full piercing path
    const headFrac = calm ? 1 : Math.min(1, t * 1.45);
    const headX = len * headFrac;
    const railFade = fade * (calm ? 0.52 : 0.82);
    ctx.globalAlpha = 0.14 * railFade;
    ctx.fillStyle = fill;
    ctx.fillRect(0, -hw, headX, hw * 2);

    ctx.globalAlpha = 0.62 * railFade;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(1.6, 3.6 * scale);
    ctx.beginPath();
    ctx.moveTo(0, -hw);
    ctx.lineTo(headX, -hw);
    ctx.moveTo(0, hw);
    ctx.lineTo(headX, hw);
    ctx.stroke();

    // 2. Aerodynamic swept crescent sonic blade racing down the corridor
    const drawCrescent = (cx: number, span: number, depth: number, alpha: number, coreCol: string) => {
        if (cx < 4 || alpha <= 0.02) return;
        const backX = Math.max(0, cx - depth);
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(backX, -span);
        ctx.quadraticCurveTo(cx + depth * 0.52, 0, backX, span);
        ctx.quadraticCurveTo(cx - depth * 0.15, 0, backX, -span);
        ctx.closePath();
        ctx.fillStyle = coreCol;
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = Math.max(2.2, 6 * scale);
        ctx.stroke();
    };

    const bladeDepth = Math.min(len * 0.25, Math.max(18, hw * 0.78));
    if (calm) {
        drawCrescent(len * 0.72, hw * 1.02, bladeDepth * 0.82, Math.min(0.75, fade * 1.3), fill);
    } else {
        drawCrescent(headX, hw * 1.06, bladeDepth, Math.min(1, fade * 1.75), fill);
        drawCrescent(headX - bladeDepth * 0.16, hw * 0.76, bladeDepth * 0.54, Math.min(1, fade * 1.55), edgeAccent);
        const wakeX = headX - bladeDepth * (isGolden ? 1.15 : 1.35);
        if (wakeX > bladeDepth * 0.4) {
            drawCrescent(wakeX, hw * (isGolden ? 0.94 : 0.76), bladeDepth * 0.56, Math.min(0.92, fade * (isGolden ? 1.3 : 0.95)), isGolden ? "#ff9f1c" : "#ffd84d");
        }
    }

    ctx.restore();
}

/**
 * Siren Snowstorm Blink (`VisualEventKind.BlizzardZone`):
 * - Large radius (`radius >= 160`): persistent hexagonal Cryo Blizzard storm zone with 6-point rotating snow sigil
 *   and orbiting geometric diamond ice shards.
 * - Hull radius (`radius < 160`): Reflector Prism hexagonal mirror shield framing Siren's hull in cyan + violet facets.
 */
export function drawBlizzardZoneEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    now: number,
    colorHex: number,
    colors: BodyColors,
    calm: boolean
): void {
    const shown = Math.min(1, 5.5 * t, 4.2 * (1 - t));
    if (shown <= 0.01) return;
    const r = Math.max(12, radius * scale);
    const isReflector = radius < 160;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    if (isReflector) {
        // Siren Reflector Prism Shield: alternating cyan & violet hexagonal mirror facets around hull
        const rot = calm ? Math.PI / 6 : Math.PI / 6 + now * 0.0009;
        ctx.globalAlpha = (calm ? 0.1 : 0.15) * shown;
        tracePoly(ctx, r, 6, rot);
        ctx.fillStyle = "#c278ff";
        ctx.fill();

        const step = PI2 / 6;
        for (let i = 0; i < 6; i++) {
            const a0 = rot + i * step + 0.06;
            const a1 = rot + (i + 1) * step - 0.06;
            const x0 = Math.cos(a0) * r, y0 = Math.sin(a0) * r;
            const x1 = Math.cos(a1) * r, y1 = Math.sin(a1) * r;
            const isViolet = i % 2 === 0;
            ctx.globalAlpha = (calm ? 0.65 : 0.9) * shown;
            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1, y1);
            strokeDual(ctx, isViolet ? "#4e2278" : "#1f5f73", isViolet ? "#d196ff" : "#8cf0ff", Math.max(3.5, 11 * scale), Math.max(2, 5.8 * scale));
        }
        ctx.restore();
        return;
    }

    // Large Cryo Blizzard Zone
    const fill = colors.fill(colorHex);
    const stroke = colors.outline(colorHex, "shade");
    const spin = calm ? 0 : now * 0.00095;

    // 1. Frost field footprint + crisp outer circle & inscribed hex frost barrier
    ctx.globalAlpha = (calm ? 0.12 : 0.18) * shown;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, PI2);
    ctx.fill();

    ctx.globalAlpha = (calm ? 0.56 : 0.82) * shown;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, PI2);
    strokeDual(ctx, stroke, fill, Math.max(3, 10 * scale), Math.max(1.8, 5 * scale));

    // Inscribed rotating frost hexagon
    ctx.globalAlpha = (calm ? 0.36 : 0.6) * shown;
    tracePoly(ctx, r * 0.88, 6, spin * 0.5);
    ctx.strokeStyle = "#dffaff";
    ctx.lineWidth = Math.max(1.4, 3.8 * scale);
    ctx.stroke();

    // 2. Center 6-point cryo crystal sigil
    ctx.globalAlpha = (calm ? 0.38 : 0.68) * shown;
    traceStar(ctx, r * 0.24, r * 0.1, 6, -spin);
    ctx.fillStyle = "#e6fbff";
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(1.4, 3.5 * scale);
    ctx.stroke();

    // 3. Six orbiting flat diamond ice-shards drifting inside the blizzard
    if (!calm) {
        const shardSize = Math.max(5, 16 * scale);
        ctx.globalAlpha = 0.78 * shown;
        for (let i = 0; i < 6; i++) {
            const orbitR = r * (i % 2 === 0 ? 0.58 : 0.74);
            const a = spin * (i % 2 === 0 ? 1.25 : -0.95) + (i * PI2) / 6;
            const px = Math.cos(a) * orbitR;
            const py = Math.sin(a) * orbitR;
            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(a + Math.PI * 0.5);
            ctx.beginPath();
            ctx.moveTo(shardSize, 0);
            ctx.lineTo(0, shardSize * 0.45);
            ctx.lineTo(-shardSize * 0.7, 0);
            ctx.lineTo(0, -shardSize * 0.45);
            ctx.closePath();
            ctx.fillStyle = i % 2 === 0 ? "#c8f6ff" : "#d8a8ff";
            ctx.fill();
            ctx.strokeStyle = stroke;
            ctx.lineWidth = Math.max(1.2, 2.8 * scale);
            ctx.stroke();
            ctx.restore();
        }
    }

    ctx.restore();
}

/**
 * Scorpion Backstab built-in venom tail lash (`VisualEventKind.ScorpionSting`):
 * Curved emerald segmented tail whip snapping from `(sx, sy)` to `(ex, ey)`,
 * tipped with a sharp barbed diamond stinger and toxic 4-point impact splash.
 */
export function drawScorpionStingEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    ex: number,
    ey: number,
    impactR: number,
    scale: number,
    t: number,
    colorHex: number,
    colors: BodyColors,
    calm: boolean
): void {
    const dx = ex - sx;
    const dy = ey - sy;
    const len = Math.hypot(dx, dy);
    if (len < 2) return;

    const fade = Math.max(0, 1 - t);
    const snap = calm ? 1 : Math.min(1, t * 4.5);
    const isVine = colorHex === 0x56de6b;
    const fill = isVine ? "#49d463" : colors.fill(colorHex);
    const stroke = isVine ? "#122915" : colors.outline(colorHex, "shade");
    const angle = Math.atan2(dy, dx);
    const side = dy >= 0 ? 1 : -1;
    const bow = calm ? 0 : Math.min(54 * scale, len * (isVine ? 0.26 : 0.22)) * side * (1 - t * 0.35);

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(angle);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    const reach = len * snap;
    const midX = reach * 0.52;
    const midY = bow;

    // 1. Curved whip stroke (lush thorny vine or emerald venom tail)
    ctx.globalAlpha = Math.min(1, fade * 1.45);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    if (isVine) {
        ctx.bezierCurveTo(reach * 0.32, bow, reach * 0.68, -bow * 0.65, reach, 0);
    } else {
        ctx.quadraticCurveTo(midX, midY, reach, 0);
    }
    strokeDual(ctx, stroke, fill, Math.max(4, 14 * scale * (0.4 + 0.6 * fade)), Math.max(2.4, 8.2 * scale * (0.4 + 0.6 * fade)));

    if (!calm) {
        ctx.strokeStyle = isVine ? "#c9ff6b" : "#d9ffe9";
        ctx.lineWidth = Math.max(1.2, 3 * scale * fade);
        ctx.stroke();
    }

    // 1b. Crisp alternating thorn-leaf barbs along the vine stalk
    if (isVine && reach > 32 * scale) {
        const thornLen = Math.max(5, 13 * scale * (0.5 + 0.5 * fade));
        for (const [u, sgn] of [[0.28, -1], [0.54, 1], [0.78, -1]] as const) {
            const iu = 1 - u;
            const bx = 3 * iu * iu * u * (reach * 0.32) + 3 * iu * u * u * (reach * 0.68) + u * u * u * reach;
            const by = 3 * iu * iu * u * bow + 3 * iu * u * u * (-bow * 0.65);
            ctx.beginPath();
            ctx.moveTo(bx - thornLen * 0.2, by);
            ctx.lineTo(bx + thornLen * 0.55, by + sgn * thornLen * 0.85);
            ctx.lineTo(bx + thornLen * 0.35, by);
            ctx.closePath();
            ctx.fillStyle = "#c9ff6b";
            ctx.fill();
            ctx.strokeStyle = stroke;
            ctx.lineWidth = Math.max(1.2, 2.4 * scale);
            ctx.stroke();
        }
    }

    // 2. Barbed tip diamond right at target impact
    const barb = Math.max(7, 22 * scale * (0.55 + 0.45 * fade));
    ctx.beginPath();
    ctx.moveTo(reach + barb * 0.55, 0);
    ctx.lineTo(reach - barb * 0.55, -barb * 0.48);
    ctx.lineTo(reach - barb * 0.28, 0);
    ctx.lineTo(reach - barb * 0.55, barb * 0.48);
    ctx.closePath();
    ctx.fillStyle = isVine ? "#c9ff6b" : "#c4ffde";
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(1.6, 3.8 * scale);
    ctx.stroke();

    // 3. Toxic 4-point slash burst on the struck enemy
    if (snap >= 0.85) {
        const hitR = Math.max(10, impactR * scale) * (calm ? 0.9 : 0.45 + 0.75 * (1 - fade * fade));
        ctx.translate(reach, 0);
        traceStar(ctx, hitR, hitR * 0.34, 4, Math.PI / 4);
        ctx.globalAlpha = (calm ? 0.55 : 0.85) * fade;
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = Math.max(1.5, 3.8 * scale);
        ctx.stroke();
    }

    ctx.restore();
}

/**
 * Behemoth Siege Mode hydraulic lock & stance anchor (`VisualEventKind.SiegeStance`):
 * Heavy octagonal steel-gold base ring with 4 articulated 45° hydraulic stabilizer clamp-feet
 * locked around Behemoth's hull (bold expanding lock wave on toggle, crisp steady anchor while deployed).
 */
export function drawSiegeStanceEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    colorHex: number,
    colors: BodyColors,
    calm: boolean
): void {
    const isBurst = radius >= 100;
    const shown = isBurst ? Math.max(0, 1 - t) : Math.min(1, 5.5 * t, 4.2 * (1 - t));
    if (shown <= 0.01) return;

    const easeOut = 1 - (1 - t) * (1 - t);
    const r = Math.max(16, radius * scale) * (isBurst ? (calm ? 0.92 : 0.62 + 0.38 * easeOut) : 1);
    const fill = colors.fill(colorHex);
    const stroke = colors.outline(colorHex, "shade");

    ctx.save();
    ctx.translate(sx, sy);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // 1. Octagonal heavy siege base ring
    tracePoly(ctx, r, 8, Math.PI / 8);
    ctx.globalAlpha = (isBurst ? 0.16 : 0.1) * shown;
    ctx.fillStyle = "#3a424d";
    ctx.fill();

    ctx.globalAlpha = (isBurst ? 0.85 : 0.72) * (calm ? 0.75 : 1) * shown;
    strokeDual(ctx, "#2b323b", fill, Math.max(3.2, (isBurst ? 11 : 8.5) * scale), Math.max(1.8, (isBurst ? 5.8 : 4.2) * scale));

    // 2. Four 45° hydraulic stabilizer clamp-feet locked outside the octagon
    const padLen = Math.max(7, r * 0.24);
    const padW = Math.max(4, r * 0.14);
    ctx.globalAlpha = (isBurst ? 0.92 : 0.82) * shown;
    for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * PI2) / 4;
        ctx.save();
        ctx.rotate(a);
        ctx.translate(r * 0.96, 0);
        ctx.fillStyle = "#485260";
        ctx.strokeStyle = stroke;
        ctx.lineWidth = Math.max(1.6, 3.6 * scale);
        ctx.beginPath();
        ctx.rect(-padLen * 0.35, -padW, padLen, padW * 2);
        ctx.fill();
        ctx.stroke();
        // Gold hydraulic lock bolt
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.rect(padLen * 0.05, -padW * 0.5, padLen * 0.42, padW);
        ctx.fill();
        ctx.restore();
    }

    ctx.restore();
}

/**
 * Ravana Transcendence tri-blade Asura vortex / exit Purging Wave (`VisualEventKind.AsuraWave`):
 * Three swept solar-amber scimitar blades spinning outward around Ravana on Phase entry & exit wave.
 */
export function drawAsuraWaveEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    colorHex: number,
    colors: BodyColors,
    calm: boolean
): void {
    const fade = Math.max(0, 1 - t);
    if (fade <= 0.01) return;
    const easeOut = 1 - fade * fade;
    const maxR = Math.max(18, radius * scale);
    const curR = maxR * (calm ? 0.88 : 0.25 + 0.75 * easeOut);
    const fill = "#ff9626";
    const stroke = "#7a2c0c";
    const rot = calm ? 0 : t * 1.65;
    void colorHex;
    void colors;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Warm wave fill + exact outer shockwave boundary
    ctx.globalAlpha = (calm ? 0.12 : 0.2) * fade;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(0, 0, curR, 0, PI2);
    ctx.fill();

    ctx.globalAlpha = (calm ? 0.55 : 0.76) * fade;
    ctx.beginPath();
    ctx.arc(0, 0, maxR, 0, PI2);
    strokeDual(ctx, stroke, "#ffd84d", Math.max(2.4, 6.2 * scale), Math.max(1.3, 3.2 * scale));

    // Three swept Asura crescent blades (echoing Ravana's 3-fold star crest)
    for (let i = 0; i < 3; i++) {
        const a0 = rot + (i * PI2) / 3;
        const span = 1.18;
        ctx.globalAlpha = Math.min(1, (calm ? 0.75 : 1.15) * fade);
        ctx.beginPath();
        ctx.arc(0, 0, curR, a0, a0 + span);
        strokeDual(ctx, stroke, fill, Math.max(4.5, 17 * scale * (0.45 + 0.55 * fade)), Math.max(2.6, 10 * scale * (0.45 + 0.55 * fade)));
        if (!calm) {
            ctx.strokeStyle = "#ffe875";
            ctx.lineWidth = Math.max(1.3, 4 * scale * fade);
            ctx.stroke();
        }
    }

    // Inner counter-rotating triad ring
    if (!calm) {
        ctx.globalAlpha = Math.min(0.9, 1.05 * fade);
        traceStar(ctx, curR * 0.58, curR * 0.34, 3, -rot * 1.2);
        strokeDual(ctx, stroke, "#ffd84d", Math.max(3, 8.5 * scale * fade), Math.max(1.6, 4.5 * scale * fade));
    }

    ctx.restore();
}

/**
 * Nuo Harmonic Link & Condor Celestialflight golden wing-chevron resonance ring (`VisualEventKind.HarmonyChord`):
 * Twin symmetric swept golden-white wing arcs + cardinal harmonic diamond pips.
 */
export function drawHarmonyChordEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    colorHex: number,
    colors: BodyColors,
    calm: boolean
): void {
    const fade = Math.max(0, 1 - t);
    if (fade <= 0.01) return;
    const easeOut = 1 - fade * fade;
    const maxR = Math.max(18, radius * scale);
    const curR = maxR * (calm ? 0.88 : 0.44 + 0.56 * easeOut);
    const fill = colors.fill(colorHex);
    const stroke = colors.outline(colorHex, "shade");

    ctx.save();
    ctx.translate(sx, sy);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Outer translucent resonance halo
    ctx.globalAlpha = (calm ? 0.1 : 0.16) * fade;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(0, 0, curR, 0, PI2);
    ctx.fill();

    // Twin symmetric wing-arc harmonics (left & right chords)
    for (const [startA, endA] of [[-0.95, 0.95], [Math.PI - 0.95, Math.PI + 0.95]] as const) {
        ctx.globalAlpha = (calm ? 0.62 : 0.92) * fade;
        ctx.beginPath();
        ctx.arc(0, 0, curR, startA, endA);
        strokeDual(ctx, stroke, fill, Math.max(3.4, 12 * scale * (0.45 + 0.55 * fade)), Math.max(2, 6.8 * scale * (0.45 + 0.55 * fade)));
        if (!calm) {
            ctx.strokeStyle = "#fffbe0";
            ctx.lineWidth = Math.max(1.1, 2.8 * scale * fade);
            ctx.stroke();
        }
    }

    // Four harmonic diamond pips at top/bottom/left/right
    const pip = Math.max(4.5, 13 * scale * (0.6 + 0.4 * fade));
    ctx.globalAlpha = (calm ? 0.58 : 0.9) * fade;
    for (let i = 0; i < 4; i++) {
        const a = (i * PI2) / 4;
        const px = Math.cos(a) * curR;
        const py = Math.sin(a) * curR;
        ctx.beginPath();
        ctx.moveTo(px, py - pip);
        ctx.lineTo(px + pip * 0.72, py);
        ctx.lineTo(px, py + pip);
        ctx.lineTo(px - pip * 0.72, py);
        ctx.closePath();
        ctx.fillStyle = "#fffbe0";
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = Math.max(1.4, 3.2 * scale);
        ctx.stroke();
    }

    ctx.restore();
}

/**
 * Nuo Harmonic Link persistent ally tether (`TetherKind.Repair` with `NUO_HARMONY_TETHER_COLOR`):
 * Dual counter-phased golden-white harmonic sine ribbons with gliding chord diamonds.
 */
export function drawHarmonicTetherEffect(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    dx: number,
    dy: number,
    scale: number,
    now: number,
    calm: boolean
): void {
    const vx = dx - sx;
    const vy = dy - sy;
    const dist = Math.hypot(vx, vy);
    if (dist < 4) return;
    const angle = Math.atan2(vy, vx);

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(angle);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Center golden core line with crisp dark-gold ink border
    ctx.globalAlpha = calm ? 0.62 : 0.78;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(dist, 0);
    strokeDual(ctx, "#8f6d10", "#ffd84d", Math.max(4, 12 * scale), Math.max(2.2, 6.2 * scale));

    // Twin harmonic sine ribbons + gliding chord diamonds
    if (!calm) {
        const steps = Math.max(10, Math.min(44, Math.round(dist / (28 * scale))));
        const amp = Math.max(4, 13 * scale);
        const phase = now * 0.009;
        for (const [sign, col] of [[1, "#fff8cc"], [-1, "#ffcf40"]] as const) {
            ctx.globalAlpha = 0.84;
            ctx.beginPath();
            for (let i = 0; i <= steps; i++) {
                const u = i / steps;
                const env = Math.sin(u * Math.PI);
                const x = u * dist;
                const y = Math.sin(u * Math.PI * 4 - phase) * amp * env * sign;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = col;
            ctx.lineWidth = Math.max(1.5, 3.8 * scale);
            ctx.stroke();
        }

        // Gliding harmonic diamond nodes along link
        const spacing = Math.max(48, 150 * scale);
        const offset = ((now * 0.14 * scale) % spacing);
        const pip = Math.max(4, 10 * scale);
        ctx.globalAlpha = 0.92;
        for (let x = offset; x < dist - 16 * scale; x += spacing) {
            if (x < 16 * scale) continue;
            ctx.beginPath();
            ctx.moveTo(x + pip, 0);
            ctx.lineTo(x, -pip * 0.68);
            ctx.lineTo(x - pip, 0);
            ctx.lineTo(x, pip * 0.68);
            ctx.closePath();
            ctx.fillStyle = "#fffbe0";
            ctx.fill();
            ctx.strokeStyle = "#8f6d10";
            ctx.lineWidth = Math.max(1.4, 3 * scale);
            ctx.stroke();
        }
    }

    ctx.restore();
}

/** Condor Sonic Resonance hull ring rendered on resonant enemies (`TetherKind.Duel` + `CONDOR_RESONANCE_MARK_COLOR`). */
export function drawCondorResonanceMark(
    ctx: CanvasRenderingContext2D,
    wx: number,
    wy: number,
    targetRadius: number,
    now: number,
    calm: boolean,
): void {
    const r = targetRadius + 15;
    const rot = calm ? 0 : now * 0.0026;
    ctx.save();
    ctx.translate(wx, wy);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (let i = 0; i < 2; i++) {
        const a0 = rot + i * Math.PI - 0.85;
        ctx.beginPath();
        ctx.arc(0, 0, r, a0, a0 + 1.7);
        strokeDual(ctx, "#0e5c78", "#22d4ff", 6.5, 3.2);
    }
    for (let i = 0; i < 2; i++) {
        const a = rot + Math.PI * 0.5 + i * Math.PI;
        const cx = Math.cos(a) * (r + 8), cy = Math.sin(a) * (r + 8);
        const ix = -Math.cos(a), iy = -Math.sin(a), px = -iy, py = ix;
        ctx.beginPath();
        ctx.moveTo(cx - ix * 7 + px * 6, cy - iy * 7 + py * 6);
        ctx.lineTo(cx + ix * 5, cy + iy * 5);
        ctx.lineTo(cx - ix * 7 - px * 6, cy - iy * 7 - py * 6);
        strokeDual(ctx, "#664204", "#ffd84d", 5.5, 2.6);
    }
    ctx.restore();
}

/** Crisp geometric overhead badge for enemies marked with Condor's Sonic Resonance (armor & hardness ignore). */
export function drawCondorResonanceBadge(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
): void {
    const r = size * 0.48;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.beginPath();
    ctx.arc(0, 0, r, 0, PI2);
    ctx.fillStyle = "#0e4d66";
    ctx.fill();
    ctx.lineWidth = Math.max(1.8, size * 0.11);
    ctx.strokeStyle = "#18242e";
    ctx.stroke();

    // Twin cyan sonic arcs flanking a golden armor-crack chevron
    ctx.strokeStyle = "#48e5ff";
    ctx.lineWidth = Math.max(1.5, size * 0.085);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.64, -0.75, 0.75);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.64, Math.PI - 0.75, Math.PI + 0.75);
    ctx.stroke();

    ctx.strokeStyle = "#ffd84d";
    ctx.lineWidth = Math.max(1.6, size * 0.095);
    ctx.beginPath();
    ctx.moveTo(-r * 0.24, -r * 0.34);
    ctx.lineTo(r * 0.12, -r * 0.02);
    ctx.lineTo(-r * 0.12, r * 0.06);
    ctx.lineTo(r * 0.24, r * 0.36);
    ctx.stroke();

    ctx.restore();
}
