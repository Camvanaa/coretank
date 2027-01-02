/**
 * Unique 24x24 flat geometric SVG icons for all 255 catalog circuits.
 * Pure solid white silhouettes (with minimal flat hue cores on color glimmers),
 * stroke-width >= 2.2, zero gradients/shadows/opacity, legible at 22px.
 */

const W = "#fff";
const wrap = (body: string): string =>
    `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`;

/** Solid white path (optional fill color / evenodd). */
const pf = (d: string, fill = W, eo = false): string =>
    `<path fill="${fill}"${eo ? ' fill-rule="evenodd"' : ""} d="${d}"/>`;

/** Stroked path with rounded caps/joins (stroke-width >= 2.2). */
const ps = (d: string, sw = 2.4, stroke = W): string =>
    `<path fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>`;

/** Dashed stroked path (stroke-width >= 2.2). */
const pd = (d: string, da: string, sw = 2.2): string =>
    `<path fill="none" stroke="${W}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${da}" d="${d}"/>`;

/** Solid circle. */
const cf = (x: number, y: number, r: number, fill = W): string =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;

/** Stroked circle. */
const cs = (x: number, y: number, r: number, sw = 2.4, da?: string): string =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${W}" stroke-width="${sw}"${da ? ` stroke-dasharray="${da}"` : ""}/>`;

/** Solid rectangle. */
const rf = (x: number, y: number, w: number, h: number, rx = 0, fill = W): string =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}"${rx ? ` rx="${rx}"` : ""} fill="${fill}"/>`;

/** Stroked rectangle. */
const rs = (x: number, y: number, w: number, h: number, rx = 0, sw = 2.3): string =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}"${rx ? ` rx="${rx}"` : ""} fill="none" stroke="${W}" stroke-width="${sw}"/>`;

/** Regular star or polygon path around (cx, cy). */
function starD(cx: number, cy: number, n: number, r1: number, r2: number, a0 = -Math.PI / 2): string {
    const pts: string[] = [];
    for (let i = 0; i < n * 2; i++) {
        const a = a0 + (i * Math.PI) / n;
        const r = i % 2 === 0 ? r1 : r2;
        pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
    }
    return `M${pts[0]}L${pts.slice(1).join("L")}Z`;
}

/** Regular polygon path. */
function polyD(cx: number, cy: number, n: number, r: number, a0 = -Math.PI / 2): string {
    const pts: string[] = [];
    for (let i = 0; i < n; i++) {
        const a = a0 + (i * 2 * Math.PI) / n;
        pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
    }
    return `M${pts[0]}L${pts.slice(1).join("L")}Z`;
}

/** Radial formation rays (multicast formations): thin arrows from center. */
function fanArrows(anglesDeg: readonly number[], len = 8.5, originX = 12, originY = 12): string {
    let out = cf(originX, originY, 2.2);
    for (const deg of anglesDeg) {
        const a = (deg * Math.PI) / 180;
        const c = Math.cos(a), s = Math.sin(a);
        const ex = originX + c * len, ey = originY + s * len;
        const hx = originX + c * (len - 2.8), hy = originY + s * (len - 2.8);
        const px = -s * 2.2, py = c * 2.2;
        out += ps(`M${originX} ${originY}L${ex.toFixed(1)} ${ey.toFixed(1)}`, 2.2);
        out += pf(`M${ex.toFixed(1)} ${ey.toFixed(1)}L${(hx + px).toFixed(1)} ${(hy + py).toFixed(1)}L${(hx - px).toFixed(1)} ${(hy - py).toFixed(1)}Z`);
    }
    return out;
}

/** Radial volley wedges (solid ring hub + bold triangular bolts). */
function volleyBolts(anglesDeg: readonly number[]): string {
    let out = cs(12, 12, 3.2, 2.2);
    for (const deg of anglesDeg) {
        const a = (deg * Math.PI) / 180;
        const c = Math.cos(a), s = Math.sin(a);
        const tx = 12 + c * 10.6, ty = 12 + s * 10.6;
        const bx = 12 + c * 5.2, by = 12 + s * 5.2;
        const px = -s * 2.3, py = c * 2.3;
        out += pf(`M${tx.toFixed(1)} ${ty.toFixed(1)}L${(bx + px).toFixed(1)} ${(by + py).toFixed(1)}L${(bx - px).toFixed(1)} ${(by - py).toFixed(1)}Z`);
    }
    return out;
}

/** Reusable motif builders. */
const FIELD = cs(12, 12, 9, 2.4);
const CLOUD = pf("M6.8 13.5a3.7 3.7 0 0 1-.4-7.3A5 5 0 0 1 16.2 7a3.4 3.4 0 0 1 .6 6.5Z");
const COPY_FRAME = rs(7.5, 7.5, 13, 13, 2, 2.3) + ps("M5.5 16.5H4.5a1.8 1.8 0 0 1-1.8-1.8V4.5a1.8 1.8 0 0 1 1.8-1.8h10.2a1.8 1.8 0 0 1 1.8 1.8v1", 2.3);
const COND_FRAME = ps("M12 2.4 21.6 12 12 21.6 2.4 12Z", 2.4);
const DIE_FRAME = rs(3.5, 3.5, 17, 17, 3, 2.3);
const WALL_BOUNCE = rf(3, 19.2, 18, 2.6, 1) + ps("M4.2 6.5 12 17.6 19.2 7", 2.4) + pf("M16.4 5.2 21.2 4.6 20.5 9.4Z");
const CONVERT_ARROW = cf(5.2, 5.2, 2.5) + ps("M8.8 5.4c3.6 0 5.4 1.6 5.4 4.8", 2.2) + pf("M11.6 9.4 14.2 12.6 16.8 9.4Z");
const TRAIL_HEAD = cf(18.5, 5.5, 3.1);

const BOLT = (x: number, y: number, s = 1): string =>
    pf(`M${(x + 1 * s).toFixed(1)} ${(y - 4.5 * s).toFixed(1)}L${(x - 3 * s).toFixed(1)} ${(y + 0.5 * s).toFixed(1)}H${(x + 0.2 * s).toFixed(1)}L${(x - 1 * s).toFixed(1)} ${(y + 4.5 * s).toFixed(1)}L${(x + 3 * s).toFixed(1)} ${(y - 0.5 * s).toFixed(1)}H${(x - 0.2 * s).toFixed(1)}Z`);

const FLAME = (x: number, y: number, s = 1): string =>
    pf(`M${x} ${(y - 4.6 * s).toFixed(1)}C${(x + 3.2 * s).toFixed(1)} ${(y - 1.5 * s).toFixed(1)} ${(x + 3.6 * s).toFixed(1)} ${(y + 1.4 * s).toFixed(1)} ${(x + 2.8 * s).toFixed(1)} ${(y + 3 * s).toFixed(1)}A${(3.2 * s).toFixed(1)} ${(3.2 * s).toFixed(1)} 0 0 1 ${(x - 2.8 * s).toFixed(1)} ${(y + 3 * s).toFixed(1)}C${(x - 3.6 * s).toFixed(1)} ${(y + 1.4 * s).toFixed(1)} ${(x - 3 * s).toFixed(1)} ${(y - 1.2 * s).toFixed(1)} ${x} ${(y - 4.6 * s).toFixed(1)}Z`);

const FLAKE = (x: number, y: number, r = 4.5, sw = 2.2): string => {
    const dx = r * 0.866, dy = r * 0.5;
    return ps(`M${x} ${y - r}V${y + r}M${(x - dx).toFixed(1)} ${(y - dy).toFixed(1)}L${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)}M${(x - dx).toFixed(1)} ${(y + dy).toFixed(1)}L${(x + dx).toFixed(1)} ${(y - dy).toFixed(1)}`, sw);
};

const DROP = (x: number, y: number, s = 1): string =>
    pf(`M${x} ${(y - 4.5 * s).toFixed(1)}C${(x + 3.4 * s).toFixed(1)} ${(y - 0.2 * s).toFixed(1)} ${(x + 3.4 * s).toFixed(1)} ${(y + 3.8 * s).toFixed(1)} ${x} ${(y + 4.2 * s).toFixed(1)}C${(x - 3.4 * s).toFixed(1)} ${(y + 3.8 * s).toFixed(1)} ${(x - 3.4 * s).toFixed(1)} ${(y - 0.2 * s).toFixed(1)} ${x} ${(y - 4.5 * s).toFixed(1)}Z`);

const PLUS = (x: number, y: number, r = 4, t = 1.4): string =>
    rf(x - r, y - t, r * 2, t * 2, 0.7) + rf(x - t, y - r, t * 2, r * 2, 0.7);

const CROSSHAIR = (x: number, y: number, r = 4.5): string =>
    cs(x, y, r, 2.2) + cf(x, y, 1.5) + ps(`M${x} ${y - r - 2.2}V${y - r + 0.5}M${x} ${y + r - 0.5}V${y + r + 2.2}M${x - r - 2.2} ${y}H${x - r + 0.5}M${x + r - 0.5} ${y}H${x + r + 2.2}`, 2.2);

const HOURGLASS = (cx: number): string =>
    ps(`M${cx - 4.2} 4.2H${cx + 4.2}M${cx - 4.2} 19.8H${cx + 4.2}`, 2.4) +
    pf(`M${cx - 3.6} 5.4H${cx + 3.6}L${cx} 11.4ZM${cx} 12.6L${cx + 3.6} 18.6H${cx - 3.6}Z`);

const WEAKEN_ARROW = ps("M5.5 4.5V16.5", 2.4) + pf("M2.6 14.5 5.5 19.5 8.4 14.5Z");
const CURSE_RING = cs(12, 12, 4.6, 2.3) + ps("M9.8 9.8 14.2 14.2M14.2 9.8 9.8 14.2", 2.2);

/** Spiral hole helper (black=hollow center inward, white=solid core outward). */
function spiralHole(white: boolean, arms: number, doubleRing: boolean): string {
    let out = white ? cf(12, 12, 3.8) : cs(12, 12, 4.2, 2.4);
    if (doubleRing) out += cs(12, 12, 8.6, 2.2);
    for (let i = 0; i < arms; i++) {
        const a = (i * 2 * Math.PI) / arms;
        const d = white ? 1 : -1;
        const x1 = 12 + Math.cos(a) * 5.2, y1 = 12 + Math.sin(a) * 5.2;
        const cx = 12 + Math.cos(a + d * 0.55) * 9.8, cy = 12 + Math.sin(a + d * 0.55) * 9.8;
        const x2 = 12 + Math.cos(a + d * 1.15) * 9.4, y2 = 12 + Math.sin(a + d * 1.15) * 9.4;
        out += ps(`M${x1.toFixed(1)} ${y1.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`, 2.3);
    }
    return out;
}

/** 255 unique circuit icons keyed by `CircuitDef.id`. */
export const CIRCUIT_ICONS: Readonly<Record<string, string>> = {
    // ── travel (7) ───────────────────────────────────────────────────────────
    "teleport-bolt": wrap(ps("M3.5 7 9.5 12 3.5 17M10 7 16 12 10 17", 2.6) + cf(20, 12, 2.4)),
    "short-teleport-bolt": wrap(ps("M4.5 7 11.5 12 4.5 17", 2.6) + rf(15.5, 5, 3, 14, 1.2)),
    "recall-bolt": wrap(pf("M3 12 8.5 6.5V9.5H12.5V14.5H8.5V17.5Z") + pf("M13.5 10.5 17.8 6.8 22 10.5V17.5H13.5Z")),
    "swap-bolt": wrap(ps("M4.5 8.2H17.5M19.5 15.8H6.5", 2.5) + pf("M15.8 4.8 21.2 8.2 15.8 11.6ZM8.2 12.4 2.8 15.8 8.2 19.2Z")),
    "return": wrap(cf(6, 7.5, 2.8) + ps("M9.8 7.5H15.5A4.8 4.8 0 0 1 15.5 17.1H8.2", 2.5) + pf("M9.6 13.8 4.2 17.1 9.6 20.4Z")),
    "displacement-field": wrap(cs(12, 12, 8.6, 2.4, "5 4") + ps("M7.5 16.5 16.2 7.8", 2.4) + pf("M12 6.8 17.4 6.6 17.2 12Z") + cf(7.5, 16.5, 2)),
    "hook-bolt": wrap(ps("M4 18 14.5 7.5A3.6 3.6 0 1 1 19.6 12.6L17.4 14.8", 2.5) + cf(4.5, 17.8, 2.4) + pf("M15.2 12.6 15.8 17.2 20 15.4Z")),

    // ── heal (3) ─────────────────────────────────────────────────────────────
    "healing-bolt": wrap(PLUS(14.5, 12, 6, 2.2) + ps("M3.5 9.5 6.5 12 3.5 14.5", 2.4)),
    "deadly-heal": wrap(PLUS(12, 12, 5.2, 2) + ps("M4.2 4.2 7.2 7.2M19.8 4.2 16.8 7.2M4.2 19.8 7.2 16.8M19.8 19.8 16.8 16.8", 2.4)),
    "vitality-field": wrap(FIELD + PLUS(12, 12, 4.8, 1.8)),

    // ── summon (12) ──────────────────────────────────────────────────────────
    "friendly-fly": wrap(pf("M12 10.5C7 3 2.5 5 5.2 11.2ZM12 10.5C17 3 21.5 5 18.8 11.2Z") + pf("M12 8.2a3.5 5.8 0 1 1 0 11.6a3.5 5.8 0 1 1 0-11.6Z")),
    "fly-swarm": wrap(cf(12, 6, 2.2) + cf(6.5, 11.5, 2) + cf(17.5, 11.5, 2) + cf(9, 17.5, 2) + cf(15, 17.5, 2)),
    "firebug-swarm": wrap(FLAME(12, 6.2, 0.9) + cf(7.5, 15.5, 2.8) + cf(16.5, 15.5, 2.8) + cf(12, 19.2, 2.4)),
    "wasp-swarm": wrap(pf("M12 4.5 15.5 9 12 14.5 8.5 9ZM12 14.5 13.6 20.5 10.4 20.5Z") + ps("M9.2 8.5 4 6.5M14.8 8.5 20 6.5", 2.3)),
    "rock-spirit": wrap(pf(`${polyD(12, 12, 6, 9, 0)} M8.2 9.6a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3ZM15.8 9.6a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3Z`, W, true)),
    "mob-egg": wrap(pf("M12 3.2C7.4 3.2 5 9.2 5 14a7 6.8 0 0 0 14 0c0-4.8-2.4-10.8-7-10.8ZM7.8 13.2 10.4 10.8 12.4 13.4 14.8 11 16.4 13.2 14.8 15 12.2 12.8 10.2 15.2Z", W, true)),
    "hollow-egg": wrap(ps("M12 3.6C7.8 3.6 5.4 9.2 5.4 13.8a6.6 6.4 0 0 0 13.2 0c0-4.6-2.4-10.2-6.6-10.2Z", 2.5) + cf(12, 14, 2.4)),
    "decoy-deer": wrap(cf(12, 15.2, 4.4) + ps("M9.2 11.8 6.5 6.8 4 5M6.8 8.5 9.4 5.2M14.8 11.8 17.5 6.8 20 5M17.2 8.5 14.6 5.2", 2.2)),
    "blast-ducks": wrap(pf("M4.2 14.4C5.4 13.4 7.4 13.2 9.4 13.4H14.8C16.8 13.4 17.8 14.8 17.4 16.8C16.9 19 14.6 20 11.2 20C7.4 20 4.6 18.6 3.6 15.6C3.4 15 3.7 14.7 4.2 14.4Z") + cf(14.2, 9.6, 3.6) + rf(17.2, 8.6, 4.6, 2.6, 1.2) + pf(starD(6.2, 6.2, 4, 3.8, 1.4))),
    "summon-fish": wrap(pf("M4.2 12C6.8 7 12.2 6.8 16.2 12 12.2 17.2 6.8 17 4.2 12ZM8.4 10.6a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4Z", W, true) + pf("M15.4 12 20.6 7.4V16.6Z")),
    "giant-worm": wrap(ps("M4.5 17.5C6.5 12 11 16 12.5 11.5 14 7 17 7.5 19.5 6.5", 4) + pf("M17.5 3.6 22 5.6 18.8 9.2Z")),
    "eldritch-portal": wrap(ps("M12 3.5a5 8.5 0 1 1 0 17a5 8.5 0 1 1 0-17Z", 2.4) + ps("M12 10C16 9 18 6 21 5.5M12 13C17 14 19 16 21 18.5M12 12C7.5 12.5 5 10.5 3 8.5", 2.2)),

    // ── polymorph (3) ────────────────────────────────────────────────────────
    "morph-field": wrap(FIELD + rf(8.4, 8.4, 7.2, 7.2, 1.2)),
    "random-morph-field": wrap(FIELD + pf(polyD(12, 7.4, 3, 2.7)) + rf(6.4, 12.4, 4.4, 4.4, 0.8) + pf(polyD(15.6, 14.6, 4, 2.8, 0))),
    "mass-morph": wrap(cs(12, 12, 9.2, 2.2, "4 3") + rf(9.6, 5.2, 4.8, 4.8, 0.8) + rf(5.6, 12.8, 4.8, 4.8, 0.8) + rf(13.6, 12.8, 4.8, 4.8, 0.8)),

    // ── field (10) ───────────────────────────────────────────────────────────
    "fury-field": wrap(FIELD + ps("M8.2 15.8 15.8 8.2M8.2 8.2 15.8 15.8", 2.4) + pf("M13 7.4 16.8 7.2 16.6 11ZM7.4 11 7.2 7.2 11 7.4Z")),
    "shielding-field": wrap(FIELD + ps("M12 6.4A5.6 5.6 0 0 1 17.6 12A5.6 5.6 0 0 1 12 17.6", 2.8) + ps("M7.2 12H12", 2.2)),
    "stillness-field": wrap(FIELD + FLAKE(12, 12, 4.8, 2.2)),
    "thunder-field": wrap(FIELD + BOLT(12, 12, 1.05)),
    "buoyancy-field": wrap(FIELD + ps("M7.5 8.5 11.2 12 7.5 15.5M12.5 8.5 16.2 12 12.5 15.5", 2.3)),
    "shot-gravity-field": wrap(FIELD + cf(12, 12, 2.4) + ps("M12 6V8.5M12 18V15.5M6 12H8.5M18 12H15.5", 2.2)),
    "lightning-shift-field": wrap(FIELD + cf(7.6, 12, 2) + BOLT(14.5, 12, 0.85)),
    "transmutation-field": wrap(FIELD + cf(8, 12, 2.3) + rf(13, 9.6, 4.6, 4.6, 0.8)),
    "vacuum-field": wrap(FIELD + ps("M16.5 12A4.5 4.5 0 1 1 12 7.5A2.4 2.4 0 1 1 9.8 11", 2.2) + cf(12, 12, 1.8)),
    "glittering-field": wrap(FIELD + pf(starD(9, 9.5, 4, 2.8, 1.1)) + pf(starD(15.2, 10.5, 4, 2.4, 1)) + pf(starD(11.8, 15.4, 4, 2.8, 1.1))),

    // ── weather (5) ──────────────────────────────────────────────────────────
    "rain-cloud": wrap(CLOUD + ps("M7.8 16.2 6.8 20.5M12.4 16.2 11.4 20.5M17 16.2 16 20.5", 2.3)),
    "oil-cloud": wrap(CLOUD + cf(8.5, 17.4, 2) + cf(15.5, 17.4, 2) + rf(5, 19.6, 14, 2.4, 1.2)),
    "poison-cloud": wrap(CLOUD + cs(8.2, 17.8, 2.2, 2.2) + cf(13.2, 16.8, 1.8) + cf(16.6, 19.5, 2)),
    "acid-cloud": wrap(CLOUD + pf("M7.5 15.2 9.4 20.8 5.6 20.8ZM12 15.8 13.8 21.2 10.2 21.2ZM16.5 15.2 18.4 20.8 14.6 20.8Z")),
    "thundercloud": wrap(CLOUD + BOLT(12, 17.6, 0.92)),

    // ── large (12) ───────────────────────────────────────────────────────────
    "holy-bomb": wrap(rf(10.2, 2.5, 3.6, 3.4, 0.8) + pf("M12 6.2a7.6 7.6 0 1 0 0 15.2a7.6 7.6 0 1 0 0-15.2ZM10.7 9.4H13.3V12.5H16.4V15.1H13.3V18.2H10.7V15.1H7.6V12.5H10.7Z", W, true)),
    "giant-holy-bomb": wrap(pf(`${starD(12, 12, 8, 10.8, 7.6)} M10.6 7.2H13.4V10.6H16.8V13.4H13.4V16.8H10.6V13.4H7.2V10.6H10.6Z`, W, true)),
    "earthquake": wrap(rf(2.5, 17.5, 19, 3, 1) + ps("M4.5 15.2 8.5 9.5 12 14 15.5 7.5 19.5 15.2", 2.5)),
    "destruction": wrap(ps("M4.5 4.5 19.5 19.5M19.5 4.5 4.5 19.5", 3) + pf(starD(12, 12, 4, 6.2, 2.6))),
    "detonator": wrap(ps("M7.5 4.2H16.5M12 4.2V10.2", 2.6) + rf(5.5, 10.5, 13, 9.5, 2) + ps("M3.2 8 5.2 9.4M20.8 8 18.8 9.4", 2.2)),
    "meteor-rain": wrap(ps("M4 8.5 9 3.5M8.5 16.5 15.5 9.5M14 10 19.5 4.5", 2.3) + cf(4.5, 8.2, 2.5) + cf(8.5, 16.8, 3.2) + cf(14.5, 10, 2.4)),
    "worm-rain": wrap(ps("M6 4.5C4.5 8 7.5 9.5 6 13M12 7.5C10.5 11 13.5 12.5 12 16M18 4.5C16.5 8 19.5 9.5 18 13", 2.6) + cf(6, 15.2, 1.8) + cf(12, 18.4, 2) + cf(18, 15.2, 1.8)),
    "white-hole": wrap(cf(12, 12, 4.6) + ps("M12 3V5.8M12 18.2V21M3 12H5.8M18.2 12H21", 2.4)),
    "giant-black-hole": wrap(spiralHole(false, 2, false)),
    "giant-white-hole": wrap(spiralHole(true, 2, false)),
    "ultimate-black-hole": wrap(spiralHole(false, 4, true)),
    "ultimate-white-hole": wrap(spiralHole(true, 4, true)),

    // ── multicast (14) ───────────────────────────────────────────────────────
    "double-cast": wrap(cf(7.5, 12, 3.4) + cf(16.5, 12, 3.4)),
    "triple-cast": wrap(cf(12, 6.8, 3) + cf(6.8, 16.2, 3) + cf(17.2, 16.2, 3)),
    "quadruple-cast": wrap(cf(7.4, 7.4, 2.9) + cf(16.6, 7.4, 2.9) + cf(7.4, 16.6, 2.9) + cf(16.6, 16.6, 2.9)),
    "octuple-cast": wrap(Array.from({ length: 8 }, (_, i) => {
        const a = (i * Math.PI) / 4;
        return cf(Number((12 + Math.cos(a) * 7.6).toFixed(1)), Number((12 + Math.sin(a) * 7.6).toFixed(1)), 2.1);
    }).join("")),
    "all-out-cast": wrap(pf("M3 8.5 9.5 12 3 15.5Z") + cf(13.5, 7, 2.2) + cf(13.5, 12, 2.2) + cf(13.5, 17, 2.2) + cf(18.8, 5.2, 2) + cf(19.5, 9.8, 2) + cf(19.5, 14.2, 2) + cf(18.8, 18.8, 2)),
    "double-scatter": wrap(ps("M4.5 12 15.5 6.8M4.5 12 15.5 17.2", 2.3) + cf(18, 5.8, 2.6) + cf(18, 18.2, 2.6)),
    "triple-scatter": wrap(ps("M4 12 16 5.5M4 12 17.5 12M4 12 16 18.5", 2.2) + cf(18.4, 4.8, 2.3) + cf(19.6, 12, 2.3) + cf(18.4, 19.2, 2.3)),
    "quadruple-scatter": wrap(ps("M4 12 15.5 4.8M4 12 17 9.4M4 12 17 14.6M4 12 15.5 19.2", 2.2) + cf(18, 4.2, 2) + cf(19.5, 9.2, 2) + cf(19.5, 14.8, 2) + cf(18, 19.8, 2)),
    "front-back-formation": wrap(fanArrows([0, 180], 9)),
    "bifurcated-formation": wrap(fanArrows([-45, 45], 9.5, 6.5, 12)),
    "three-way-formation": wrap(fanArrows([-90, 0, 90], 8.6)),
    "trifurcated-formation": wrap(fanArrows([-28, 0, 28], 10.2, 5.5, 12)),
    "pentagon-formation": wrap(fanArrows([-90, -18, 54, 126, 198], 8.8)),
    "hexagon-formation": wrap(fanArrows([0, 60, 120, 180, 240, 300], 8.8)),

    // ── copy (12) ────────────────────────────────────────────────────────────
    "copy-first": wrap(COPY_FRAME + rf(10.2, 10.4, 2.2, 7.2, 0.8) + cf(15.6, 14, 2.3)),
    "copy-last": wrap(COPY_FRAME + cf(12.2, 14, 2.3) + rf(15.6, 10.4, 2.2, 7.2, 0.8)),
    "copy-next-two": wrap(COPY_FRAME + cf(11.6, 14, 2) + cf(16.4, 14, 2)),
    "copy-all": wrap(COPY_FRAME + cf(11.8, 11.8, 1.7) + cf(16.2, 11.8, 1.7) + cf(11.8, 16.2, 1.7) + cf(16.2, 16.2, 1.7)),
    "copy-modifiers": wrap(COPY_FRAME + pf(starD(14, 14, 4, 4, 1.6))),
    "copy-projectiles": wrap(COPY_FRAME + pf("M10.5 11.2 17.8 14 10.5 16.8 12.2 14Z")),
    "copy-deployed": wrap(COPY_FRAME + cs(14, 14, 3.6, 2.2)),
    "copy-neighbor": wrap(rs(2.8, 6.5, 7.2, 11, 1.6, 2.2) + rs(14, 6.5, 7.2, 11, 1.6, 2.2) + ps("M10.2 12H13.8", 2.2)),
    "copy-active": wrap(rs(4.5, 8.5, 7.5, 11, 1.6, 2.2) + rs(8.2, 6, 7.5, 11, 1.6, 2.2) + rf(12, 4, 7.5, 11, 1.6)),
    "copy-random": wrap(COPY_FRAME + cf(14, 14, 2.4)),
    "copy-random-thrice": wrap(COPY_FRAME + cf(11.2, 16.6, 1.7) + cf(14, 14, 1.7) + cf(16.8, 11.4, 1.7)),
    "copy-three-random": wrap(rs(3.2, 11.5, 7.6, 7.6, 1.6, 2.2) + cf(7, 15.3, 1.4) + rs(8.2, 4.2, 7.6, 7.6, 1.6, 2.2) + cf(12, 8, 1.4) + rs(13.2, 11.5, 7.6, 7.6, 1.6, 2.2) + cf(17, 15.3, 1.4)),

    // ── divide (4) ───────────────────────────────────────────────────────────
    "divide-by-2": wrap(cf(12, 5.5, 2.6) + rf(3.5, 10.6, 17, 2.8, 1.2) + cf(8.2, 17.8, 2.6) + cf(15.8, 17.8, 2.6)),
    "divide-by-3": wrap(cf(12, 5.5, 2.6) + rf(3.5, 10.6, 17, 2.8, 1.2) + cf(6, 17.8, 2.3) + cf(12, 17.8, 2.3) + cf(18, 17.8, 2.3)),
    "divide-by-4": wrap(cf(12, 5.5, 2.6) + rf(3.5, 10.6, 17, 2.8, 1.2) + cf(4.8, 17.8, 2) + cf(9.6, 17.8, 2) + cf(14.4, 17.8, 2) + cf(19.2, 17.8, 2)),
    "divide-by-10": wrap(cf(12, 4.4, 2.3) + rf(3.5, 8.6, 17, 2.6, 1.2) +
        cf(4.4, 14.6, 1.4) + cf(8.2, 14.6, 1.4) + cf(12, 14.6, 1.4) + cf(15.8, 14.6, 1.4) + cf(19.6, 14.6, 1.4) +
        cf(4.4, 19, 1.4) + cf(8.2, 19, 1.4) + cf(12, 19, 1.4) + cf(15.8, 19, 1.4) + cf(19.6, 19, 1.4)),

    // ── trigger (4) ──────────────────────────────────────────────────────────
    "add-hit-trigger": wrap(pf(starD(7.5, 12, 4, 5.2, 2.1)) + ps("M13.5 12H19.5", 2.4) + pf("M17.5 8.8 22 12 17.5 15.2Z")),
    "add-timer-trigger": wrap(cs(7.8, 12, 4.8, 2.3) + ps("M7.8 9.4V12L9.8 13.4M14 12H19.5", 2.2) + pf("M17.5 8.8 22 12 17.5 15.2Z")),
    "add-expiration-trigger": wrap(cs(7.8, 12, 4.8, 2.3, "3.5 3") + ps("M14 12H19.5", 2.3) + pf("M17.5 8.8 22 12 17.5 15.2Z")),
    "delayed-cast": wrap(ps("M12 4.5 18 10.5 12 16.5 6 10.5Z", 2.4) + cf(12, 10.5, 2) + cf(7.5, 19.8, 1.8) + cf(12, 20.6, 1.8) + cf(16.5, 19.8, 1.8)),

    // ── condition (6) ────────────────────────────────────────────────────────
    "condition-low-health": wrap(COND_FRAME + pf("M8.6 13.2H15.4L12 16.8Z") + ps("M9.4 10.4H14.6", 2.2)),
    "condition-enemies": wrap(COND_FRAME + cf(12, 9.2, 1.8) + cf(9.4, 14, 1.8) + cf(14.6, 14, 1.8)),
    "condition-projectiles": wrap(COND_FRAME + ps("M8.8 9.5H15.2M7.8 12H16.2M8.8 14.5H15.2", 2.2)),
    "condition-every-other": wrap(COND_FRAME + pf("M12 4.2 19.8 12 12 19.8Z")),
    "condition-otherwise": wrap(ps("M9.5 4.2 16.5 12 9.5 19.8 2.5 12Z", 2.4) + ps("M16.5 12H20.8", 2.4) + pf("M19 9.2 22.4 12 19 14.8Z")),
    "condition-endpoint": wrap(ps("M9.5 4.2 16.5 12 9.5 19.8 2.5 12Z", 2.4) + rf(18.8, 5, 2.8, 14, 1)),

    // ── volley (7) ───────────────────────────────────────────────────────────
    "front-back-volley": wrap(volleyBolts([0, 180])),
    "bifurcated-volley": wrap(volleyBolts([-45, 45])),
    "three-way-volley": wrap(volleyBolts([-90, 0, 90])),
    "trifurcated-volley": wrap(volleyBolts([-26, 0, 26])),
    "four-way-volley": wrap(volleyBolts([0, 90, 180, 270])),
    "five-way-volley": wrap(volleyBolts([-90, -18, 54, 126, 198])),
    "six-way-volley": wrap(volleyBolts([0, 60, 120, 180, 240, 300])),

    // ── tempo (10) ───────────────────────────────────────────────────────────
    "refresh": wrap(ps("M18.6 9.5A7.4 7.4 0 1 0 19 14.5", 2.6) + pf("M15.2 9.5 21 10.6 19.8 4.8Z")),
    "zero-delay": wrap(cs(12, 12.5, 7, 2.4) + ps("M9.5 3.2H14.5M5 19.5 19 5.5", 2.4)),
    "add-mana": wrap(pf("M12 2.8C16.8 8.2 18.8 11.4 18.8 14.6a6.8 6.8 0 1 1-13.6 0c0-3.2 2-6.4 6.8-11.8ZM10.8 10.6H13.2V13.4H16V15.8H13.2V18.6H10.8V15.8H8V13.4H10.8Z", W, true)),
    "blood-to-mana": wrap(DROP(7.2, 12, 1.1) + ps("M11 12H14", 2.2) + PLUS(17.5, 12, 3.8, 1.4)),
    "reduce-recharge": wrap(cs(10, 12.5, 6.4, 2.3) + ps("M10 9.4V12.5L12 13.8M20.5 9.5 17.2 12.5 20.5 15.5", 2.2)),
    "fixed-recharge": wrap(cs(12, 10, 5.8, 2.3) + ps("M12 7.2V10L14 11.2M6 19H18", 2.4)),
    "heavy-spread": wrap(cf(12, 12, 2.6) + ps("M12 3.2V7M12 17V20.8M3.2 12H7M17 12H20.8M5.8 5.8 8.4 8.4M18.2 18.2 15.6 15.6M18.2 5.8 15.6 8.4M5.8 18.2 8.4 15.6", 2.2)),
    "mana-to-damage": wrap(DROP(6.6, 12, 1.05) + ps("M10.4 12H13", 2.2) + pf(starD(17.4, 12, 4, 4.8, 1.9))),
    "recoil": wrap(rf(17.4, 5, 3, 14, 1) + ps("M14.5 7.5 9.5 12 14.5 16.5M9.5 7.5 4.5 12 9.5 16.5", 2.4)),
    "recoil-damper": wrap(rf(4, 5, 3, 14, 1) + ps("M19 12H9.5", 2.5) + pf("M11.2 8.6 6.8 12 11.2 15.4Z")),

    // ── random (4) ───────────────────────────────────────────────────────────
    "random-circuit": wrap(DIE_FRAME + cf(8.4, 8.4, 1.7) + cf(15.6, 8.4, 1.7) + cf(12, 12, 1.7) + cf(8.4, 15.6, 1.7) + cf(15.6, 15.6, 1.7)),
    "random-projectile": wrap(DIE_FRAME + pf("M8.2 8.5 16.8 12 8.2 15.5 10.2 12Z")),
    "random-deployed": wrap(DIE_FRAME + cs(12, 12, 4.2, 2.3) + cf(12, 12, 1.5)),
    "random-modifier": wrap(DIE_FRAME + pf(starD(12, 12, 4, 4.8, 1.9))),

    // ── placement (4) ────────────────────────────────────────────────────────
    "long-distance-cast": wrap(cf(4.5, 12, 2.4) + pd("M8.2 12H13.6", "2.4 2.4", 2.3) + CROSSHAIR(18, 12, 3.2)),
    "warp-cast": wrap(cf(4.2, 15.5, 2.2) + rf(10.8, 9.5, 2.6, 11, 1) + ps("M5.2 12.2C7.2 4.5 16.8 4.5 18.8 12", 2.3) + cf(19.2, 15.5, 2.4)),
    "teleporting-cast": wrap(CROSSHAIR(12, 12, 6.2) + pf(polyD(12, 12.5, 3, 3.6))),
    "center-cast": wrap(cs(12, 12, 8.4, 2.3) + cf(12, 12, 3.4) + ps("M12 4.2V7.2M12 16.8V19.8M4.2 12H7.2M16.8 12H19.8", 2.2)),

    // ── damage (12) ──────────────────────────────────────────────────────────
    "damage-plus": wrap(pf(starD(10.5, 12.5, 5, 7.6, 3.5)) + PLUS(18.5, 6, 3.2, 1.2)),
    "heavy-shot": wrap(cf(12, 11, 6.8) + ps("M7.5 19.6 12 21.8 16.5 19.6", 2.4)),
    "light-shot": wrap(cf(17.5, 12, 3.4) + ps("M3.5 8.5H11.5M2.5 12H11.5M3.5 15.5H11.5", 2.3)),
    "bloodlust": wrap(DROP(8.5, 13, 1.25) + ps("M16.5 18V7.2", 2.5) + pf("M13.2 9 16.5 4 19.8 9Z")),
    "random-damage": wrap(pf(starD(12, 12, 6, 7.2, 3.8)) + ps("M4.2 5.2H8.4M6.3 3.1V7.3M15.8 19.2H20", 2.2)),
    "critical-plus": wrap(cs(12, 12, 8.8, 2.3) + pf(starD(12, 12, 4, 6.8, 2.3))),
    "damage-field": wrap(cf(12, 12, 3.6) + ps(starD(12, 12, 8, 9.6, 7.2), 2.2)),
    "foes-to-power": wrap(cf(5, 6.5, 2.2) + cf(5, 12, 2.2) + cf(5, 17.5, 2.2) + ps("M8.2 8.5 12 11M8.2 15.5 12 13", 2.2) + pf(starD(17, 12, 5, 5.2, 2.3))),
    "shots-to-power": wrap(cf(5.2, 7.2, 2) + cf(5.2, 16.8, 2) + ps("M7.8 8.4 11.4 10.6M7.8 15.6 11.4 13.4", 2.2) + cf(16.6, 12, 4.8)),
    "merit-to-power": wrap(pf("M5 14 7 6.5 12 10.5 17 6.5 19 14Z") + rf(5.5, 16.2, 13, 2.8, 1)),
    "blood-to-power": wrap(pf("M12 19.8C6 15.8 3.6 12.2 3.6 8.8a4.2 4.2 0 0 1 8.4-1a4.2 4.2 0 0 1 8.4 1c0 3.4-2.4 7-8.4 11ZM12 7.8 13.8 11.8 17.4 12.2 14.5 14.4 15.2 17.4 12 15.6 8.8 17.4 9.5 14.4 6.6 12.2 10.2 11.8Z", W, true)),
    "null-shot": wrap(cs(12, 12, 7.8, 2.6) + ps("M6.5 17.5 17.5 6.5", 2.6)),

    // ── flight (8) ───────────────────────────────────────────────────────────
    "speed-up": wrap(ps("M4.5 6.5 11.5 12 4.5 17.5M12.5 6.5 19.5 12 12.5 17.5", 2.8)),
    "accelerating-shot": wrap(ps("M3.5 9.5 6.8 12 3.5 14.5M9.2 7.8 13.6 12 9.2 16.2M15.4 5.5 21 12 15.4 18.5", 2.4)),
    "decelerating-shot": wrap(ps("M4.2 7.2 11.8 12 4.2 16.8", 2.7) + rf(15.2, 5.2, 3, 13.6, 1.2) + rf(19.6, 7.5, 2.2, 9, 1)),
    "increase-lifetime": wrap(HOURGLASS(8.6) + PLUS(18.2, 12, 3.4, 1.3)),
    "reduce-lifetime": wrap(HOURGLASS(8.6) + rf(14.8, 10.6, 6.8, 2.8, 1)),
    "instant-expiry": wrap(HOURGLASS(12) + ps("M4.2 18.8 19.8 5.2", 2.6)),
    "reduce-spread": wrap(ps("M4 5.5 12.5 12 4 18.5M12.5 12H19.5", 2.4) + pf("M17.2 8.8 21.8 12 17.2 15.2Z")),
    "knockback": wrap(ps("M4.5 6.8A6.5 6.5 0 0 1 4.5 17.2M9 8.2A4.8 4.8 0 0 1 9 15.8", 2.4) + cf(17, 12, 4.4)),

    // ── homing (9) ───────────────────────────────────────────────────────────
    "homing": wrap(CROSSHAIR(16.5, 8.5, 3.8) + ps("M4 18.5C4.5 10.5 8 8.5 11.6 8.5", 2.5)),
    "short-range-homing": wrap(cs(14.5, 11.5, 6.5, 2.2, "3.5 3") + cf(14.5, 11.5, 2.4) + ps("M4 16.5C5.5 13 8 11.8 10.8 11.6", 2.4)),
    "turn-to-foes": wrap(ps("M4.5 18.5V9H14.5", 2.6) + pf("M13 5.8 18 9 13 12.2Z") + cf(19.6, 9, 2.2)),
    "accelerative-homing": wrap(cf(4.8, 17, 2.4) + ps("M8.8 15 11.8 12.6M13 11.5 17 8.2", 2.5) + pf("M14.4 6.6 19.6 6.2 18.6 11.2Z")),
    "auto-aim": wrap(pd("M4.5 18.5 14 9.5", "2.6 2.6", 2.3) + CROSSHAIR(16.8, 7.2, 3.2)),
    "aiming-arc": wrap(ps("M4.5 18.5C5.5 10.5 10 8.5 14 8.5", 2.4) + pf("M15.2 4.2 21.4 10 17.6 10.6 16.2 14.2Z")),
    "boomerang": wrap(cf(5.8, 17.5, 2.6) + ps("M5.8 8.2H15.5A4.6 4.6 0 0 1 15.5 17.4H10.5", 2.5) + pf("M11.8 14.2 7.2 17.4 11.8 20.6Z")),
    "target-blink": wrap(cs(5.5, 12, 2.8, 2.2, "2.2 2") + ps("M9.8 12H12.5", 2.2) + pf(starD(17.5, 12, 4, 4.8, 1.8))),
    "anti-homing": wrap(cf(17.5, 12, 3) + ps("M4 12H10.5C12.2 12 12.5 8.5 11.5 5.5", 2.4) + pf("M8.6 6.8 11.4 2.8 14.2 6.8Z")),

    // ── path (12) ────────────────────────────────────────────────────────────
    "slithering-path": wrap(ps("M3.5 12C6.5 4.5 9.5 4.5 12 12S17.5 19.5 20.5 12", 2.6)),
    "chaotic-path": wrap(ps("M3.5 17.5 7.8 6.5 12.2 15.5 16.2 5.5 20.2 14", 2.5) + cf(20.2, 14, 2)),
    "ping-pong-path": wrap(ps("M4.5 6.8H18.5C20.5 6.8 20.5 12 18.5 12H6C4 12 4 17.2 6 17.2H18.5", 2.4) + pf("M16.5 14.6 20.8 17.2 16.5 19.8Z")),
    "spiral-arc": wrap(ps("M12 12A1.8 1.8 0 0 1 13.8 13.8A3.6 3.6 0 0 1 8.6 13.8A5.8 5.8 0 0 1 14.4 6.4A8.2 8.2 0 0 1 20 14.5", 2.4)),
    "orbiting-arc": wrap(cs(12, 12, 7.6, 2.3) + PLUS(12, 12, 2.6, 1) + cf(19.6, 12, 2.4)),
    "hull-orbit": wrap(cs(12, 12, 8.2, 2.2, "4.5 3") + cf(12, 12, 3.8) + rf(14, 10.6, 4.2, 2.8, 0.8) + cf(6.2, 6.2, 2.2)),
    "phasing-arc": wrap(ps("M3.2 12H6.5M10.2 12H13.5M17.2 12H20.5", 2.6) + cf(8.4, 7, 1.5) + cf(15.4, 17, 1.5)),
    "eight-way-path": wrap(ps("M12 3.5V20.5M3.5 12H20.5M6 6 18 18M18 6 6 18", 2.3)),
    "horizontal-path": wrap(ps("M5.5 12H18.5", 2.8) + pf("M6.8 8.2 2.2 12 6.8 15.8ZM17.2 8.2 21.8 12 17.2 15.8Z")),
    "fly-upwards": wrap(ps("M4.2 17.5H12.2C14.8 17.5 15.5 15.8 15.5 13.2V6.8", 2.6) + pf("M12.2 8.2 15.5 3.2 18.8 8.2Z")),
    "fly-downwards": wrap(ps("M4.2 6.5H12.2C14.8 6.5 15.5 8.2 15.5 10.8V17.2", 2.6) + pf("M12.2 15.8 15.5 20.8 18.8 15.8Z")),
    "wall-avoidance": wrap(rf(17.8, 3.5, 3, 17, 1) + ps("M4.2 12H9.5C13 12 13.8 9.2 13.8 5.2", 2.5) + pf("M10.8 6.6 13.8 2.6 16.8 6.6Z")),

    // ── bounce (11) ──────────────────────────────────────────────────────────
    "piercing-shot": wrap(cs(12, 12, 5.2, 2.4) + ps("M3.2 12H19.5", 2.5) + pf("M17.2 8.6 22 12 17.2 15.4Z")),
    "drilling-shot": wrap(rf(10.5, 3.5, 3.4, 17, 1) + ps("M3 12H19", 2.4) + pf("M17.2 8.4 22 12 17.2 15.6Z") + ps("M5.5 9.2 7.5 14.8", 2.2)),
    "bounce": wrap(WALL_BOUNCE),
    "remove-bounce": wrap(WALL_BOUNCE + ps("M8 6.5 16 14.5M16 6.5 8 14.5", 2.5)),
    "explosive-bounce": wrap(WALL_BOUNCE + pf(starD(12, 14.6, 8, 5, 2.6))),
    "spark-bounce": wrap(WALL_BOUNCE + pf(starD(8.8, 10.6, 4, 2.6, 0.9)) + pf(starD(12.2, 6.6, 4, 2.8, 1)) + pf(starD(15.6, 11, 4, 2.4, 0.9))),
    "lightning-bounce": wrap(WALL_BOUNCE + BOLT(12, 9.6, 0.92)),
    "four-way-light-bounce": wrap(WALL_BOUNCE + ps("M12 3.2V15.4M5.8 9.3H18.2", 2.4) + cf(12, 9.3, 2.1)),
    "beam-bounce": wrap(WALL_BOUNCE + ps("M12 16.8V4.2", 2.6)),
    "bubble-bounce": wrap(WALL_BOUNCE + cs(11, 10.5, 2.6, 2.2) + cs(15.2, 7.2, 1.8, 2.2)),
    "clone-bounce": wrap(WALL_BOUNCE + cf(8.5, 11.5, 2) + cf(12, 8.5, 2) + cf(15.5, 11.5, 2)),

    // ── copies (9) ───────────────────────────────────────────────────────────
    "random-clones": wrap(cf(12, 12, 3.6) + cf(6, 6.5, 2.2) + cf(18.5, 8.2, 2.2) + cf(8.5, 18.8, 2.2)),
    "clone-trail": wrap(cf(18.5, 5.5, 3) + cf(14.2, 9.8, 2.5) + cf(10, 14, 2.2) + cf(5.8, 18.2, 1.9)),
    "upward-clones": wrap(cf(12, 17.8, 3.2) + cf(6.5, 6.5, 2.2) + cf(12, 5.5, 2.2) + cf(17.5, 6.5, 2.2) + ps("M12 14V9.5", 2.2)),
    "downward-clones": wrap(cf(12, 6.2, 3.2) + cf(6.5, 17.5, 2.2) + cf(12, 18.5, 2.2) + cf(17.5, 17.5, 2.2) + ps("M12 10V14.5", 2.2)),
    "expiry-clones": wrap(cs(12, 12, 3.2, 2.2, "2.6 2") + Array.from({ length: 8 }, (_, i) => {
        const a = (i * Math.PI) / 4;
        return cf(Number((12 + Math.cos(a) * 8).toFixed(1)), Number((12 + Math.sin(a) * 8).toFixed(1)), 1.9);
    }).join("")),
    "orbiting-clones": wrap(cf(12, 12, 3.2) + cs(12, 12, 7.6, 2.2) + cf(12, 4.4, 2.1) + cf(19.6, 12, 2.1) + cf(12, 19.6, 2.1) + cf(4.4, 12, 2.1)),
    "chain-shot": wrap(cf(5.2, 12, 2.5) + cf(12, 12, 2.5) + cf(18.8, 12, 2.5) + ps("M6.2 8.2C8.5 5.8 10 5.8 11.2 8.2M13 8.2C15.2 5.8 16.8 5.8 18 8.2", 2.2)),
    "triple-split": wrap(ps("M12 6.8 6.5 16.8H17.5Z", 2.2) + cf(12, 6.8, 2.8) + cf(6.5, 16.8, 2.8) + cf(17.5, 16.8, 2.8)),
    "fizzle": wrap(ps("M5 12 9 7.5 12 12.5 16 6 19.5 10.5M9.5 15 13 18.8 18 15.5", 2.3) + cf(5.5, 17, 1.8)),

    // ── secondary (21) ───────────────────────────────────────────────────────
    "sawblade-orbit": wrap(cf(12, 12, 2.4) + pf(`${starD(12, 12, 8, 9.8, 6.8)} M12 6.8a5.2 5.2 0 1 0 0 10.4a5.2 5.2 0 1 0 0-10.4Z`, W, true)),
    "fireball-orbit": wrap(cf(12, 12, 2.6) + cs(12, 12, 7.6, 2.2) + FLAME(12, 4.8, 0.72) + FLAME(12, 19.2, 0.72)),
    "beam-orbit": wrap(cf(12, 12, 3) + ps("M12 3.2V7.8M12 16.2V20.8M3.2 12H7.8M16.2 12H20.8", 2.8)),
    "nuke-orbit": wrap(cf(12, 12, 2.4) + cs(12, 12, 8, 2.2) + cf(12, 4.4, 2.4) + cf(5.4, 16.2, 2.4) + cf(18.6, 16.2, 2.4)),
    "fireball-thrower": wrap(cf(7, 16.5, 3) + FLAME(15.5, 6.5, 0.9) + FLAME(18.5, 15.5, 0.85)),
    "sideways-fireballs": wrap(cf(12, 12, 2.8) + FLAME(5.5, 12, 0.85) + FLAME(18.5, 12, 0.85)),
    "lightning-thrower": wrap(cf(7.5, 16.5, 3) + BOLT(16.5, 7.5, 0.95) + BOLT(17.5, 16.5, 0.75)),
    "tentacle-thrower": wrap(cf(12, 12, 3.2) + ps("M12 8.8C13 5.5 16.5 5 19 4M12 15.2C11 18.5 7.5 19 5 20M8.8 12C5.5 11 5 7.5 4 5", 2.4)),
    "beam-thrower": wrap(cf(7.2, 16.5, 3.2) + ps("M10.2 13.5 19.5 4.5M10.8 16.5H20.5M7.2 12.8V3.5", 2.4)),
    "fireball-curse": wrap(CURSE_RING + FLAME(12, 4.2, 0.7) + FLAME(19.5, 15.5, 0.7) + FLAME(4.5, 15.5, 0.7)),
    "lightning-curse": wrap(CURSE_RING + BOLT(18.5, 6.2, 0.78) + BOLT(5.5, 17.8, 0.78)),
    "tentacle-curse": wrap(CURSE_RING + ps("M15.8 8.8C18.5 7 19.5 4.5 21 4M8.2 15.2C5.5 17 4.5 19.5 3 20M15.8 15.2C18.5 17 19.5 19.5 21 20", 2.3)),
    "eight-way-bombs": wrap(cf(12, 12, 3) + ps("M12 6.5V8.5M12 15.5V17.5M6.5 12H8.5M15.5 12H17.5", 2.2) + Array.from({ length: 8 }, (_, i) => {
        const a = (i * Math.PI) / 4;
        return cf(Number((12 + Math.cos(a) * 8.6).toFixed(1)), Number((12 + Math.sin(a) * 8.6).toFixed(1)), 1.9);
    }).join("")),
    "five-bomb-volley": wrap(cf(5.2, 12, 2.6) + cf(12.2, 8.2, 2.2) + cf(12.2, 15.8, 2.2) + cf(18.6, 5.8, 2.2) + cf(19.2, 12, 2.2) + cf(18.6, 18.2, 2.2)),
    "cluster-bombs": wrap(cf(12, 6.8, 3.8) + cf(6.5, 14.2, 2.2) + cf(12, 14.2, 2.2) + cf(17.5, 14.2, 2.2) + cf(9.2, 19, 2.2) + cf(14.8, 19, 2.2)),
    "firecrackers": wrap(pf(starD(12, 4.8, 4, 3, 1.1)) + pf(starD(18.5, 9.2, 4, 3, 1.1)) + pf(starD(16.2, 17.5, 4, 3, 1.1)) + pf(starD(7.8, 17.5, 4, 3, 1.1)) + pf(starD(5.5, 9.2, 4, 3, 1.1))),
    "chaos-burst": wrap(pf(starD(8.5, 8.5, 5, 4.6, 2)) + BOLT(17.5, 8, 0.78) + cf(16.8, 17.2, 2.8) + rf(5, 15.2, 4.8, 4.8, 1)),
    "explosive-shot": wrap(pf(starD(12, 12, 8, 10.4, 5.2))),
    "focused-blast": wrap(cf(12, 12, 4.4) + ps("M4.2 4.2 7.8 7.8M19.8 4.2 16.2 7.8M4.2 19.8 7.8 16.2M19.8 19.8 16.2 16.2", 2.4)),
    "remove-explosion": wrap(ps(starD(12, 12, 8, 9.2, 5.4), 2.2) + ps("M4.5 19.5 19.5 4.5", 2.8)),
    "projectile-shield": wrap(cf(12, 12.2, 3.2) + ps("M12 3.8 19 6.6V12.5C19 16.8 15.8 19.4 12 20.6C8.2 19.4 5 16.8 5 12.5V6.6Z", 2.4)),

    // ── convert (6) ──────────────────────────────────────────────────────────
    "shots-to-rockets": wrap(CONVERT_ARROW + pf("M12.5 17 19.8 11.2 18.2 19.8 15.2 18.2 12.8 20.5Z")),
    "shots-to-sawblades": wrap(CONVERT_ARROW + pf(starD(15.6, 16.4, 7, 5.4, 3.4))),
    "shots-to-cross-blasts": wrap(CONVERT_ARROW + PLUS(15.8, 16.4, 4.8, 1.8)),
    "shots-to-black-holes": wrap(CONVERT_ARROW + cs(15.6, 16.4, 4.4, 2.5)),
    "shots-to-nukes": wrap(CONVERT_ARROW + cf(15.6, 16.4, 2.1) + cs(15.6, 16.4, 5, 2.2, "3.2 2.4")),
    "shots-to-acid": wrap(CONVERT_ARROW + pf("M10 18.5C10 15.8 12.4 14.5 15.8 14.5 19.2 14.5 21.5 16 21.5 18.5 21.5 20.5 19 21 15.8 21 12.5 21 10 20.5 10 18.5Z")),

    // ── status (24) ──────────────────────────────────────────────────────────
    "lightning-charge": wrap(BOLT(12, 12, 1.9)),
    "ice-charge": wrap(FLAKE(12, 12, 8.6, 2.5) + cf(12, 12, 2.4)),
    "fire-charge": wrap(pf("M12 2.6C17.2 7.8 19.4 11.4 18.6 15.4a6.8 6.8 0 0 1-13.2 0C4.6 11.4 7 7.8 12 2.6ZM12 10.6c-2.2 2.2-2.6 4.4-1.6 6a2.2 2.2 0 0 0 3.2 0c1-1.6.6-3.8-1.6-6Z", W, true)),
    "lightning-arc": wrap(cf(4.8, 12, 2.8) + cf(19.2, 12, 2.8) + ps("M7.6 12 10.5 7.5 13.5 16.5 16.4 12", 2.4)),
    "fire-arc": wrap(cf(4.8, 15.5, 2.6) + cf(19.2, 15.5, 2.6) + ps("M6.8 14C8.5 7.5 15.5 7.5 17.2 14", 2.4) + FLAME(12, 7.6, 0.72)),
    "poison-arc": wrap(cf(4.8, 12, 2.6) + cf(19.2, 12, 2.6) + cf(9.5, 9.6, 2) + cf(12, 14.4, 2) + cf(14.5, 9.6, 2)),
    "blast-arc": wrap(cf(4.6, 12, 2.5) + cf(19.4, 12, 2.5) + ps("M7.2 12H16.8", 2.2) + pf(starD(12, 12, 6, 4.8, 2.2))),
    "venom-curse": wrap(DROP(12, 8.2, 1.1) + ps("M6.8 15.2 12 18 17.2 15.2M6.8 18.8 12 21.4 17.2 18.8", 2.2)),
    "weaken-direct": wrap(WEAKEN_ARROW + pf("M11 8.5 21 12 11 15.5 13.5 12Z")),
    "weaken-explosives": wrap(WEAKEN_ARROW + pf(starD(15.8, 12, 7, 5.8, 3))),
    "weaken-lightning": wrap(WEAKEN_ARROW + BOLT(16, 12, 1.35)),
    "weaken-ramming": wrap(WEAKEN_ARROW + rf(12, 7.5, 8.6, 9, 2) + ps("M10.8 12H13", 2.2)),
    "crit-on-fire": wrap(pf("M8 8.8C11.2 12.2 12.4 14.6 11.8 17.4a4.4 4.4 0 0 1-8.4 0C2.8 14.6 4.4 12.2 8 8.8ZM8 14.2c-1.4 1.4-1.6 2.8-.9 3.8a1.4 1.4 0 0 0 1.8 0c.7-1 .5-2.4-.9-3.8Z", W, true) + pf(starD(17, 7.2, 4, 5.2, 1.8))),
    "crit-on-water": wrap(DROP(5.6, 13.8, 0.72) + DROP(10.2, 16.4, 0.68) + ps("M3.4 20.4C5.4 19.2 7.4 21.2 9.6 20S12.6 20.8 14.2 19.8", 2.2) + pf(starD(17, 7.2, 4, 5.2, 1.8))),
    "crit-on-poison": wrap(cs(7.6, 15.2, 3.8, 2.3) + cf(7.6, 15.2, 1.5) + pf(starD(16.8, 7.5, 4, 5.2, 1.8))),
    "crit-on-cracked": wrap(ps("M4.5 19.5 8.5 14.5 6.5 12 11 8.5", 2.5) + pf(starD(16.8, 7.5, 4, 5.2, 1.8))),
    "blast-on-frost": wrap(FLAKE(7.5, 14.5, 4.4, 2.2) + pf(starD(16.4, 8.2, 6, 5, 2.4))),
    "mega-blast-on-frost": wrap(pf(starD(13.4, 10.6, 8, 9.6, 5.1)) + FLAKE(5.6, 18.2, 3.4, 2.2)),
    "blast-on-lightning": wrap(BOLT(7.2, 14.5, 1.15) + pf(starD(16.4, 8.2, 6, 5, 2.4))),
    "mega-blast-on-lightning": wrap(pf(starD(13.4, 10.6, 8, 9.6, 5.1)) + BOLT(5.6, 18, 0.88)),
    "execute": wrap(pf("M10.2 3.8A8.2 8.2 0 0 0 3.8 16.4L10.2 11.4L8.6 8.2Z") + pf("M13.8 20.2A8.2 8.2 0 0 0 20.2 7.6L13.8 12.6L15.4 15.8Z")),
    "charm": wrap(pf("M12 19.8C6 15.6 3.5 12 3.5 8.6a4.3 4.3 0 0 1 8.5-1a4.3 4.3 0 0 1 8.5 1c0 3.4-2.5 7-8.5 11.2Z")),
    "necromancy": wrap(rf(5.5, 17.5, 13, 2.8, 1) + ps("M12 17.5V12", 2.3) + pf("M12 8.2C8.5 3.5 5 5 7 9.2ZM12 8.2C15.5 3.5 19 5 17 9.2Z") + cf(12, 8.8, 2.4)),
    "gravity-curse": wrap(cf(12, 12, 3.2) + ps("M4.2 4.2 8.5 8.5M19.8 4.2 15.5 8.5M4.2 19.8 8.5 15.5M19.8 19.8 15.5 15.5", 2.4) + cs(12, 12, 8.6, 2.2, "4 4")),

    // ── trail (17) ───────────────────────────────────────────────────────────
    "fire-trail": wrap(TRAIL_HEAD + FLAME(12.2, 12.2, 0.9) + FLAME(6.2, 17.2, 0.78)),
    "water-trail": wrap(TRAIL_HEAD + ps("M4 17.5C6.5 14 9 14 11 16.2S14.5 14 16 11.5M4.5 12.5C6.8 9.8 9 9.8 10.8 11.6", 2.3)),
    "poison-trail": wrap(TRAIL_HEAD + cs(12.8, 11.2, 2.4, 2.2) + cf(8.4, 15.4, 2.1) + cs(5.2, 18.8, 1.8, 2.2)),
    "acid-trail": wrap(TRAIL_HEAD + pf("M12.5 9.5 14.8 14.5 10.2 14.5ZM7.5 14.5 9.8 19.8 5.2 19.8Z")),
    "oil-trail": wrap(TRAIL_HEAD + ps("M5 18.8C7.5 16.2 10.2 15.5 13.5 11", 3.6) + cf(5.2, 18.8, 2.4)),
    "gunpowder-trail": wrap(TRAIL_HEAD + pd("M8.8 15.2 14.8 9.2", "2.4 2.4", 2.4) + pf(starD(6.2, 17.8, 6, 4, 1.8))),
    "rainbow-trail": wrap(TRAIL_HEAD + ps("M3.8 15.2 13 6", 2.4, "#ff6b6b") + ps("M5.8 17.8 15 8.6", 2.4, "#ffe869") + ps("M8.4 19.8 17.6 10.6", 2.4, "#5ce1ff")),
    "red-glimmer": wrap(pf(starD(12, 12, 4, 10, 4)) + pf(polyD(12, 12, 4, 3.6, 0), "#ff5a5a")),
    "orange-glimmer": wrap(pf(starD(12, 12, 5, 9.8, 4.6)) + cf(12, 12, 3.4, "#ff9a3c")),
    "yellow-glimmer": wrap(pf(starD(12, 12, 6, 9.8, 5)) + cf(12, 12, 3.5, "#ffe869")),
    "green-glimmer": wrap(pf(polyD(12, 12, 4, 9.8, 0)) + rf(9, 9, 6, 6, 1, "#5ce67a")),
    "blue-glimmer": wrap(pf(starD(12, 12, 8, 9.8, 5.6)) + cf(12, 12, 3.8, "#4db8ff")),
    "purple-glimmer": wrap(pf(starD(10.5, 12.5, 4, 8.6, 3.6)) + pf(starD(17.8, 6.2, 4, 3.4, 1.4)) + pf(polyD(10.5, 12.5, 4, 3.2, 0), "#c77dff")),
    "rainbow-glimmer": wrap(pf(starD(12, 12, 4, 9.8, 4.4)) + cf(12, 8.6, 2, "#ff5a5a") + cf(9.4, 13.8, 2, "#ffe869") + cf(14.6, 13.8, 2, "#5ce1ff")),
    "faded-shot": wrap(cs(12, 12, 7.6, 2.5, "3.8 3.2") + cs(12, 12, 3.2, 2.2, "2.6 2.4")),
    "light": wrap(cf(12, 12, 4.2) + ps("M12 3V5.5M12 18.5V21M3 12H5.5M18.5 12H21M5.6 5.6 7.4 7.4M16.6 16.6 18.4 18.4M18.4 5.6 16.6 7.4M7.4 16.6 5.6 18.4", 2.3)),
    "wide-beam": wrap(rf(3, 8.6, 18, 6.8, 2) + ps("M12 3.2V6.4M12 17.6V20.8M9.4 5.4 12 2.8 14.6 5.4M9.4 18.6 12 21.2 14.6 18.6", 2.2)),

    // ── misc (9) ─────────────────────────────────────────────────────────────
    "ring-shield": wrap(cs(12, 12, 8.6, 2.8) + cf(12, 12, 3.4)),
    "sector-shield": wrap(cf(8, 12, 3.4) + ps("M14.5 5.2A9.2 9.2 0 0 1 14.5 18.8", 3)),
    "wingman-drone": wrap(cf(8, 14.5, 4) + pf("M16.5 4.2 21.2 11.4 13.2 10.6Z")),
    "torch": wrap(FLAME(12, 7.2, 1.05) + rf(10, 12.2, 4, 8.6, 1.2) + ps("M5.5 7H3.5M20.5 7H18.5", 2.2)),
    "arc-lamp": wrap(cf(12, 12, 3.8) + ps("M12 3.2 10.5 6.4 13.5 7.4M12 20.8 13.5 17.6 10.5 16.6M3.2 12 6.4 10.5 7.4 13.5M20.8 12 17.6 13.5 16.6 10.5", 2.2)),
    "cross-wall": wrap(ps("M3.5 12H12", 2.5) + pf("M10.2 8.8 14.8 12 10.2 15.2Z") + rf(17, 4, 3.2, 16, 1.2)),
    "parallel-wall": wrap(ps("M4.2 8.5H16.5", 2.5) + pf("M14.8 5.4 19.6 8.5 14.8 11.6Z") + rf(4, 15, 16, 3.2, 1.2)),
    "radar-scan": wrap(cs(12, 12, 8.6, 2.3) + pf("M12 12 12 4.6A7.4 7.4 0 0 1 19.4 12Z") + cf(8.5, 15.5, 1.8) + cf(15.5, 15.2, 1.6)),
    "phase-out": wrap(cs(8.8, 12, 5.2, 2.4) + cs(15.2, 12, 5.2, 2.4, "3.2 2.8")),
};

export function circuitIconSvg(id: string): string | undefined {
    return Object.prototype.hasOwnProperty.call(CIRCUIT_ICONS, id) ? CIRCUIT_ICONS[id] : undefined;
}
