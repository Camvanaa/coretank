import { hash } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { dressing, type Prop } from "./dressing";
import { addCurve, addEllipse, addLine, addLobes, addPebble, addPolygon, addSplinter, circle } from "./groundShapes";
import { CELL, closed, frame, inDiscs, onGround, PI2, Plan, type At, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";

// Anthill landmarks: 16 distinct subterranean ant-colony chambers painted flat on the floor with uniform dark outlines,
// zero shadows/gradients/glows, and full corridor clearance so nothing obstructs sightlines or implies fake collision.

export const SOIL = {
    pale: "#d8ae82",
    light: "#cca074",
    mid: "#b68356",
    dark: "#96653c",
    deep: "#734b2a",
    line: "#4a2d18",
};
const GRAIN = {
    pale: "#ecd38d",
    light: "#dfbe68",
    mid: "#caa24b",
    dark: "#a67e32",
    line: "#5e4318",
};
const EGG = {
    pale: "#f5efe0",
    mid: "#e5dac0",
    shade: "#d3c4a2",
    tray: "#a5754a",
    trayDark: "#875b36",
    line: "#5a3d22",
};
const FUNG = {
    pale: "#dce8d2",
    light: "#8eb99b",
    mid: "#639675",
    dark: "#487659",
    deep: "#345943",
    spot: "#bfd6b8",
    spore: "#d7b65b",
    line: "#233c2d",
};
const LEAF = {
    pale: "#8bc275",
    light: "#6fb060",
    mid: "#54944e",
    dark: "#40783f",
    vein: "#9fd18a",
    line: "#244625",
};
const ROYAL = {
    pale: "#e5c36d",
    light: "#d4aa4f",
    mid: "#c1943e",
    dark: "#a47829",
    amber: "#e3b648",
    amberDeep: "#b98022",
    wax: "#8b601e",
    line: "#52350f",
};

const quad = (own: (u: number, v: number) => Spot, l: number, t: number, r: number, b: number) =>
    closed([own(l, t), own(r, t), own(r, b), own(l, b)]);

/** Keeps Anthill floor props away from the entrance dome and the Fields return portal. */
function keepClear(map: ZoneMap): (spot: Spot, pad?: number) => boolean {
    const keep: { x: number; y: number; r: number }[] = [
        ...map.checkpoints.map((cp) => ({ x: cp.x, y: cp.y, r: 520 })),
        ...map.portals.map((p) => ({ x: p.x, y: p.y, r: 460 })),
    ];
    return ([x, y], pad = 0) => keep.every((k) => (k.x - x) ** 2 + (k.y - y) ** 2 >= (k.r + pad) ** 2);
}

/** Free-standing rock islands inside a chamber: center and outer half-span of each. */
function freeWalls(x: number, y: number, reach: number, { walls }: ZoneMap): Disc[] {
    return walls.loops.flatMap((loop) => {
        const xs = loop.map((p) => p.x), ys = loop.map((p) => p.y), l = Math.min(...xs), t = Math.min(...ys), w = Math.max(...xs) - l, h = Math.max(...ys) - t;
        const disc = { x: l + w / 2, y: t + h / 2, r: Math.max(w, h) / 2 };
        return disc.r < 6 * CELL && Math.hypot(disc.x - x, disc.y - y) < reach ? [disc] : [];
    });
}

/** Average position of a set of discs, falling back to `fallback` when none are found. */
function meanOf(discs: readonly Disc[], fallback: Spot): Spot {
    if (!discs.length) return fallback;
    return [discs.reduce((s, d) => s + d.x, 0) / discs.length, discs.reduce((s, d) => s + d.y, 0) / discs.length];
}

/** Offset helper measured in cells from a chamber center. */
const relOf = ([x, y]: Spot) => (dc: number, dr: number): Spot => [x + dc * CELL, y + dr * CELL];

/** A flat round packed-earth ball with a uniform dark outline and crisp highlight crescent. */
export function soilBall(plan: Plan, spot: Spot, r: number, shade: number): void {
    const [x, y] = spot;
    const fill = shade === 0 ? SOIL.mid : shade === 1 ? SOIL.light : SOIL.dark;
    const hi = shade === 2 ? SOIL.mid : SOIL.pale;
    plan.add(SOIL.line, spot, r + 14, (path) => addEllipse(path, x, y, r + 10, r + 10));
    plan.add(fill, spot, r + 4, (path) => addEllipse(path, x, y, r, r));
    plan.add(hi, spot, r, (path) => addEllipse(path, x - r * .22, y - r * .22, r * .34, r * .24, -.55));
}

/** A plump golden seed/grain kernel with uniform dark outline and central crease. */
export function grainKernel(plan: Plan, spot: Spot, angle: number, rx: number, ry: number, tone: number): void {
    const own = frame(spot, angle), reach = rx + 16;
    const fill = tone === 0 ? GRAIN.light : tone === 1 ? GRAIN.mid : GRAIN.pale;
    plan.add(GRAIN.line, spot, reach, (path) => addEllipse(path, spot[0], spot[1], rx + 8, ry + 8, angle));
    plan.add(fill, spot, reach, (path) => addEllipse(path, spot[0], spot[1], rx, ry, angle));
    plan.add(GRAIN.dark, spot, reach, (path) => addLine(path, [own(-rx * .62, 0), own(rx * .62, 0)]), 6);
}

/** A smooth flat-shaded pearl-ivory ant egg capsule, optionally showing fine hatch cracks. */
function antEgg(plan: Plan, spot: Spot, angle: number, rx: number, ry: number, cracked = false): void {
    const own = frame(spot, angle), reach = rx + 14;
    plan.add(EGG.line, spot, reach, (path) => addEllipse(path, spot[0], spot[1], rx + 8, ry + 8, angle));
    plan.add(EGG.mid, spot, reach, (path) => addEllipse(path, spot[0], spot[1], rx, ry, angle));
    plan.add(EGG.pale, spot, reach, (path) => addEllipse(path, ...own(-rx * .2, -ry * .2), rx * .46, ry * .34, angle));
    if (cracked) {
        plan.add(EGG.line, spot, reach, (path) => addLine(path, [own(-rx * .2, -ry * .65), own(rx * .05, -ry * .12), own(-rx * .1, ry * .22), own(rx * .22, ry * .62)]), 5);
    }
}

/** A flat curved clay cradle-rack holding a neat cluster of brood eggs. */
function eggRack(plan: Plan, spot: Spot, angle: number, hw: number, hh: number, rows: number, cols: number, seed: number, cracked = false): void {
    const own = frame(spot, angle), reach = Math.hypot(hw, hh) + 40;
    const rounded = (u: number, v: number, c: number) =>
        closed([own(-u + c, -v), own(u - c, -v), own(u, -v + c), own(u, v - c), own(u - c, v), own(-u + c, v), own(-u, v - c), own(-u, -v + c)]);
    plan.add(EGG.line, spot, reach, rounded(hw + 12, hh + 12, 54));
    plan.add(EGG.tray, spot, reach, rounded(hw, hh, 46));
    plan.add(EGG.trayDark, spot, reach, rounded(hw - 26, hh - 24, 34));
    // Clay divider ribs between incubation slots
    plan.add(EGG.tray, spot, reach, (path) => {
        for (let c = 1; c < cols; c++) {
            const u = -hw + 26 + (c / cols) * (2 * hw - 52);
            addLine(path, [own(u, -hh + 24), own(u, hh - 24)]);
        }
    }, 10);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const u = -hw + 38 + ((c + .5) / cols) * (2 * hw - 76);
        const v = -hh + 34 + ((r + .5) / rows) * (2 * hh - 68);
        const tilt = angle + (hash(c, r, seed) - .5) * .65;
        const crack = cracked && hash(c, r, seed + 17) < .42;
        antEgg(plan, own(u, v), tilt, 34, 22, crack);
    }
}

/** A sculptural flat-shaded fungus cap rosette (florr-style uniform dark outline, scalloped cap, spots). */
function fungusCluster(plan: Plan, spot: Spot, scale: number, seed: number): void {
    const [cx, cy] = spot, reach = 290 * scale;
    // Soft pale mycelium pad beneath the cluster
    plan.add("#8bb396", spot, reach, (path) => addLobes(path, circle(cx, cy, 225 * scale, seed), 70 * scale));
    // Radiating pale hyphae strands
    plan.add(FUNG.pale, spot, reach + 60, (path) => {
        for (let k = 0; k < 6; k++) {
            const a = seed + k * PI2 / 6 + (hash(k, 1, seed) - .5) * .35;
            const len = (240 + 70 * hash(k, 2, seed)) * scale;
            addCurve(path, [[cx + 95 * scale * Math.cos(a), cy + 95 * scale * Math.sin(a)], [cx + len * .6 * Math.cos(a + .18), cy + len * .6 * Math.sin(a + .18)], [cx + len * Math.cos(a), cy + len * Math.sin(a)]]);
        }
    }, 8);
    // 1 large central cap + 3 surrounding satellite caps
    const caps: readonly [number, number, number, string, string][] = [
        [-115 * scale, -72 * scale, 72 * scale, FUNG.dark, FUNG.light],
        [118 * scale, -48 * scale, 64 * scale, FUNG.mid, FUNG.pale],
        [-28 * scale, 118 * scale, 68 * scale, FUNG.mid, FUNG.spot],
        [0, 0, 112 * scale, FUNG.light, FUNG.pale],
    ];
    for (let i = 0; i < caps.length; i++) {
        const [ox, oy, r, body, spotColor] = caps[i];
        const a = seed + i * 1.1;
        const px = cx + ox * Math.cos(seed) - oy * Math.sin(seed);
        const py = cy + ox * Math.sin(seed) + oy * Math.cos(seed);
        const p: Spot = [px, py];
        plan.add(FUNG.line, p, r + 24, (path) => addLobes(path, circle(px, py, r + 10, a), r * .62));
        plan.add(body, p, r + 12, (path) => addLobes(path, circle(px, py, r, a), r * .62));
        plan.add(FUNG.deep, p, r, (path) => addEllipse(path, px, py, r * .24, r * .24));
        plan.add(spotColor, p, r, (path) => {
            for (let k = 0; k < 5; k++) {
                const sa = a + k * PI2 / 5 + .3;
                const d = r * (.5 + .14 * hash(k, i, seed + 5));
                const sr = r * (.11 + .06 * hash(k, i, seed + 11));
                addEllipse(path, px + d * Math.cos(sa), py + d * Math.sin(sa), sr, sr * .82, sa);
            }
        });
    }
}

/** A freshly sliced broad leaf with a uniform dark outline, central midrib and ant-bite notch. */
function cutLeaf(plan: Plan, spot: Spot, angle: number, len: number, wide: number, tone: number, notched = true): void {
    const own = frame(spot, angle), reach = len + 26;
    const fill = tone === 0 ? LEAF.mid : tone === 1 ? LEAF.light : LEAF.dark;
    const leafPath = (pad: number) => (path: Path2D): void => {
        const l = len + pad, w = wide + pad;
        path.moveTo(...own(-l * .55, 0));
        path.quadraticCurveTo(...own(-l * .1, -w), ...own(l * .55, 0));
        if (notched) {
            path.quadraticCurveTo(...own(l * .2, w * .85), ...own(l * .08, w * .68));
            path.quadraticCurveTo(...own(-l * .04, w * .22), ...own(-l * .16, w * .68));
            path.quadraticCurveTo(...own(-l * .38, w * .72), ...own(-l * .55, 0));
        } else {
            path.quadraticCurveTo(...own(-l * .1, w), ...own(-l * .55, 0));
        }
        path.closePath();
    };
    plan.add(LEAF.line, spot, reach, leafPath(10));
    plan.add(fill, spot, reach, leafPath(0));
    plan.add(LEAF.vein, spot, reach, (path) => {
        addLine(path, [own(-len * .46, 0), own(len * .42, 0)]);
        for (const [u, span] of [[-.22, .28], [-.02, .32], [.16, .22]] as const) {
            addLine(path, [own(len * u, 0), own(len * (u + .11), -wide * span)]);
            if (!notched || u > .1) addLine(path, [own(len * u, 0), own(len * (u + .11), wide * (span * .88))]);
        }
    }, 5);
}

/** A subtle directional clay chevron inlaid flat into the chamber floor pointing down a tunnel. */
function floorChevron(plan: Plan, spot: Spot, angle: number, size: number, color: string, lineColor: string): void {
    const own = frame(spot, angle), reach = size * 1.4;
    const pts = closed([own(-size * .45, -size * .65), own(size * .75, 0), own(-size * .45, size * .65), own(-size * .1, 0)]);
    plan.add(lineColor, spot, reach, pts, 14);
    plan.add(color, spot, reach, pts);
}

/** 0: Entry Mound — tamped earth plaza, subtle directional tracks to the branches and sculpted soil-ball rims. */
function entryMound(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), clear = keepClear(map), discs: Disc[] = [];
    const center: Spot = map.checkpoints[0] ? [map.checkpoints[0].x, map.checkpoints[0].y] : middle;
    const rel = relOf(center), plaza = rel(-1.5, 0);
    // Broad flat tamped-clay arrival circle embracing entrance and return portal
    plan.add("#ba8b60", plaza, 4250, (path) => addEllipse(path, plaza[0], plaza[1], 4200, 2600));
    plan.add("#c99b70", plaza, 3400, (path) => addEllipse(path, plaza[0], plaza[1], 3350, 2000));
    // Directional floor chevrons guiding toward West (Refuse Pit) and South (main shaft) tunnels
    const chevrons: readonly [number, number, number][] = [
        [-6.5, 7.2, 2.55], [-9.5, 9.5, Math.PI],
        [-1.0, 6.8, Math.PI / 2], [-1.0, 10.2, Math.PI / 2],
    ];
    for (const [dc, dr, a] of chevrons) {
        const spot = rel(dc, dr);
        if (free(spot, 140) && clear(spot, 100)) floorChevron(plan, spot, a, 102, SOIL.dark, SOIL.line);
    }
    // Neat arcs of rolled clay balls framing the north, east and west-rim curves
    const rimBalls: readonly [number, number, number, number][] = [
        [-7.2, -5.0, 58, 0], [-5.6, -5.8, 70, 1], [-3.8, -6.2, 64, 2], [-1.8, -6.4, 74, 0],
        [0.4, -6.3, 66, 1], [2.4, -6.0, 60, 2], [4.3, -5.3, 68, 0], [6.0, -4.3, 56, 1],
        [7.6, -2.5, 62, 2], [8.3, -0.5, 72, 0], [8.0, 1.6, 64, 1], [6.8, 3.4, 58, 2],
        [4.2, 4.8, 60, 0], [2.4, 5.4, 54, 1],
        [-9.6, -3.4, 56, 2], [-10.4, -1.6, 64, 0], [-9.8, 2.8, 58, 1],
    ];
    for (const [dc, dr, r, shade] of rimBalls) {
        const spot = rel(dc, dr);
        if (!free(spot, r + 40) || !clear(spot, r + 40)) continue;
        soilBall(plan, spot, r, shade);
        discs.push({ x: spot[0], y: spot[1], r: r + 35 });
    }
    return { x: center[0], y: center[1], reach: 7400, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 1: Refuse Pit — twin sunken midden hollows heaped with rolled packed-earth balls around the twin rock pillars. */
function refusePit(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = meanOf(freeWalls(middle[0], middle[1], 11 * CELL, map), middle);
    const rel = relOf(center);
    // Twin sunken midden basins in the spacious south and north bays around the two rock islands
    const basins: readonly [Spot, number, number, number][] = [
        [rel(0.5, 4.0), 920, 0.4, 2211],
        [rel(-2.0, -4.5), 800, 1.3, 2237],
    ];
    for (const [pit, rad, phase, seed] of basins) {
        const [px, py] = pit;
        plan.add(SOIL.line, pit, rad + 60, (path) => addLobes(path, circle(px, py, rad + 25, phase), rad * .25));
        plan.add(SOIL.deep, pit, rad + 30, (path) => addLobes(path, circle(px, py, rad, phase), rad * .25));
        plan.add(SOIL.dark, pit, rad * .8, (path) => addLobes(path, circle(px, py, rad * .76, phase + .7), rad * .22));
        discs.push({ x: px, y: py, r: rad + 90 });
        const count = rad > 850 ? 18 : 13;
        for (let k = 0; k < count; k++) {
            const a = k * 2.39996 + seed, dist = rad * (.14 + .62 * Math.sqrt((k + .5) / count));
            const r = 64 + 44 * hash(k, 1, seed);
            const spot: Spot = [px + dist * Math.cos(a), py + dist * Math.sin(a)];
            if (free(spot, r + 35)) soilBall(plan, spot, r, k % 3);
        }
        // Stray earth pellets scattered outside the basin rim
        for (let k = 0; k < 7; k++) {
            const a = seed + k * PI2 / 7 + (hash(k, 5, seed) - .5) * .4;
            const dist = rad + 130 + 260 * hash(k, 2, seed);
            const r = 38 + 20 * hash(k, 4, seed);
            const spot: Spot = [px + dist * Math.cos(a), py + dist * Math.sin(a)];
            if (!free(spot, r + 45)) continue;
            soilBall(plan, spot, r, (k + 1) % 3);
            discs.push({ x: spot[0], y: spot[1], r: r + 30 });
        }
    }
    return { x: center[0], y: center[1], reach: 4800, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 2: Guard Gallery — circular muster emblem with shaft chevrons and four wall-side clay sentry stacks. */
function guardGallery(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = middle, [cx, cy] = center, rel = relOf(center);
    // Recessed circular sentry ring in muted clay
    plan.add(SOIL.dark, center, 1440, (path) => addEllipse(path, cx, cy, 1380, 1380), 26);
    plan.add("#ba8b60", center, 1360, (path) => addEllipse(path, cx, cy, 1340, 1340));
    plan.add(SOIL.mid, center, 810, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 780));
    plan.add("#c4956a", center, 650, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 620));
    // Shaft chevrons on the ring and near the north/south approaches
    for (const a of [-Math.PI / 2, Math.PI / 2]) {
        floorChevron(plan, [cx + 1020 * Math.cos(a), cy + 1020 * Math.sin(a)], a, 96, SOIL.deep, SOIL.line);
    }
    for (const [dc, dr, a] of [[0, -4.6, -Math.PI / 2], [-1.0, 4.6, 1.75]] as const) {
        const spot = rel(dc, dr);
        if (free(spot, 150)) floorChevron(plan, spot, a, 102, SOIL.dark, SOIL.line);
    }
    discs.push({ x: cx, y: cy, r: 1460 });
    // Four sentry barricade earth-pellet stacks flanking the chamber curves
    const stacks: readonly [number, number, number][] = [
        [5.6, -2.5, -.55], [-5.6, -2.5, -2.55], [5.6, 2.5, .55], [-5.6, 2.5, 2.55],
    ];
    for (const [dc, dr, a] of stacks) {
        const spot = rel(dc, dr);
        if (!free(spot, 240)) continue;
        const own = frame(spot, a);
        for (const [u, v, r, s] of [[-95, -32, 68, 0], [24, -56, 60, 2], [116, 16, 64, 1], [-18, 62, 56, 0], [52, 72, 48, 2]] as const) {
            soilBall(plan, own(u, v), r, s);
        }
        discs.push({ x: spot[0], y: spot[1], r: 260 });
    }
    return { x: cx, y: cy, reach: 4200, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 3: Granary — brimming golden grain/seed storage bins arranged across the chamber below the pillar arc. */
function granary(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const rel = relOf(middle);
    const bins: readonly [number, number, number, number, number, number][] = [
        [-5.6, 1.5, -.28, 620, 460, 2231],
        [0.4, 0.3, .12, 680, 500, 2237],
        [6.2, 1.4, .32, 620, 450, 2243],
        [-2.8, 4.8, .38, 580, 430, 2251],
        [3.6, 4.5, -.34, 590, 440, 2267],
        [0.9, -8.8, .08, 520, 360, 2273],
    ];
    for (const [dc, dr, angle, rx, ry, seed] of bins) {
        const spot = rel(dc, dr);
        if (!free(spot, Math.max(rx, ry) + 40)) continue;
        const own = frame(spot, angle), reach = Math.max(rx, ry) + 55;
        // Shallow oval clay storage crib
        plan.add(SOIL.line, spot, reach, (path) => addEllipse(path, spot[0], spot[1], rx + 18, ry + 18, angle));
        plan.add(SOIL.dark, spot, reach, (path) => addEllipse(path, spot[0], spot[1], rx, ry, angle));
        plan.add(GRAIN.dark, spot, reach, (path) => addEllipse(path, spot[0], spot[1], rx - 30, ry - 26, angle));
        // Layered golden seed grains filling the crib
        const count = Math.round(rx * ry / 4400);
        for (let k = 0; k < count; k++) {
            const a = k * 2.39996 + seed;
            const d = Math.sqrt((k + .5) / count) * .78;
            const u = d * (rx - 68) * Math.cos(a), v = d * (ry - 58) * Math.sin(a);
            const gA = angle + (hash(k, 3, seed) - .5) * PI2;
            grainKernel(plan, own(u, v), gA, 46 + 16 * hash(k, 4, seed), 26 + 8 * hash(k, 5, seed), k % 3);
        }
        discs.push({ x: spot[0], y: spot[1], r: Math.max(rx, ry) + 60 });
    }
    // Scattered spilled grain kernels between the bins and across the floor
    const spillCenter = rel(0.4, 2.2);
    for (let k = 0; k < 26; k++) {
        const a = k * 2.39996 + .25, d = 420 + 2100 * Math.sqrt((k + .5) / 26);
        const spot: Spot = [spillCenter[0] + d * Math.cos(a) * 1.25, spillCenter[1] + d * Math.sin(a) * .85];
        if (free(spot, 70)) grainKernel(plan, spot, hash(k, 7, 2249) * PI2, 36, 20, k % 3);
    }
    return { x: middle[0], y: middle[1], reach: 5600, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 4: Nursery — warm clay brood-cradle egg racks arranged in the north and south galleries around the pillar row. */
function nursery(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = meanOf(freeWalls(middle[0], middle[1], 11 * CELL, map), middle);
    const rel = relOf(center);
    for (const [dc, dr, rx, ry] of [[0, -5.0, 2600, 820], [0, 4.8, 2850, 880]] as const) {
        const pad = rel(dc, dr);
        plan.add("#ba8b60", pad, rx + 40, (path) => addEllipse(path, pad[0], pad[1], rx, ry));
    }
    const racks: readonly [number, number, number, number, number, number][] = [
        [-4.8, -4.6, -.16, 360, 165, 2261],
        [4.8, -4.6, .16, 360, 165, 2267],
        [-5.6, 4.6, .16, 360, 165, 2271],
        [0, 5.0, 0, 400, 175, 2273],
        [5.6, 4.4, -.22, 340, 160, 2279],
    ];
    for (const [dc, dr, angle, hw, hh, seed] of racks) {
        const spot = rel(dc, dr), rad = Math.hypot(hw, hh);
        if (!free(spot, rad + 40)) continue;
        eggRack(plan, spot, angle, hw, hh, 2, hw >= 390 ? 6 : 5, seed, false);
        discs.push({ x: spot[0], y: spot[1], r: rad + 55 });
    }
    return { x: center[0], y: center[1], reach: 4800, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 5: Brood Tunnel — tiered hatchery egg racks orbiting the central pillar with hatching eggs. */
function broodTunnel(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = meanOf(freeWalls(middle[0], middle[1], 11 * CELL, map), middle);
    const [cx, cy] = center, rel = relOf(center);
    plan.add("#ba8b60", center, 3450, (path) => addEllipse(path, cx, cy, 3400, 3050));
    const racks: readonly [number, number, number, number, number, number][] = [
        [-0.5, -6.2, 0.04, 370, 165, 2271],
        [6.2, -4.0, .58, 350, 160, 2279],
        [7.4, 1.5, 1.45, 340, 160, 2285],
        [4.5, 6.0, -.62, 330, 155, 2291],
        [-3.6, 5.2, .48, 350, 160, 2297],
        [-6.8, -4.2, -.52, 340, 160, 2309],
    ];
    for (const [dc, dr, angle, hw, hh, seed] of racks) {
        const spot = rel(dc, dr), rad = Math.hypot(hw, hh);
        if (!free(spot, rad + 40)) continue;
        eggRack(plan, spot, angle, hw, hh, 2, hw >= 350 ? 5 : 4, seed, true);
        discs.push({ x: spot[0], y: spot[1], r: rad + 55 });
    }
    for (let k = 0; k < 12; k++) {
        const a = k * PI2 / 12 + .24, d = 1950 + 550 * hash(k, 1, 2311);
        const spot: Spot = [cx + d * Math.cos(a), cy + d * Math.sin(a)];
        if (free(spot, 65)) antEgg(plan, spot, a + .5, 34, 22, k % 3 === 0);
    }
    return { x: cx, y: cy, reach: 4800, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 6: Soil Depot — sorted excavation earth-ball terraces stacked cleanly around the twin pillars. */
function soilDepot(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = meanOf(freeWalls(middle[0], middle[1], 11 * CELL, map), middle);
    const rel = relOf(center);
    for (const [dc, dr, rx, ry] of [[-0.5, -5.0, 2350, 820], [1.0, 4.4, 2150, 740]] as const) {
        const pad = rel(dc, dr);
        plan.add("#b9895e", pad, rx + 40, (path) => addEllipse(path, pad[0], pad[1], rx, ry));
    }
    const mounds: readonly [number, number, number, number][] = [
        [-4.2, -5.2, 500, 2291],
        [2.2, -5.2, 560, 2297],
        [8.5, -2.5, 460, 2303],
        [-2.8, 4.2, 460, 2309],
        [4.2, 4.8, 440, 2317],
    ];
    for (const [dc, dr, r, seed] of mounds) {
        const spot = rel(dc, dr);
        if (!free(spot, r + 40)) continue;
        plan.add(SOIL.line, spot, r + 28, (path) => addLobes(path, circle(spot[0], spot[1], r, seed), r * .3));
        plan.add(SOIL.dark, spot, r + 16, (path) => addLobes(path, circle(spot[0], spot[1], r - 14, seed), r * .3));
        const ring = r > 500 ? 8 : 6;
        for (let k = 0; k <= ring; k++) {
            const a = k * PI2 / ring + .3, d = k === ring ? 0 : r * .52;
            const br = k === ring ? r * .24 : r * (.18 + .05 * hash(k, 1, seed));
            soilBall(plan, [spot[0] + d * Math.cos(a), spot[1] + d * Math.sin(a)], br, k % 3);
        }
        discs.push({ x: spot[0], y: spot[1], r: r + 55 });
    }
    return { x: center[0], y: center[1], reach: 5400, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 7: West Fungus Bed — cultivated spongy mycelium beds tucked into the pockets around the three rock pillars. */
function westFungusBed(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = meanOf(freeWalls(middle[0], middle[1], 11 * CELL, map), middle);
    const [cx, cy] = center, rel = relOf(center);
    // Soft cultivated mycelium bed at the heart of the three-pillar clearing
    plan.add("#6f987a", center, 1520, (path) => addLobes(path, circle(cx, cy, 1440, .5), 250));
    plan.add("#83ab8d", center, 1020, (path) => addLobes(path, circle(cx, cy, 940, 1.2), 190));
    const beds: readonly [number, number, number, number][] = [
        [0, -0.3, 1.45, 2311],
        [-8.2, -2.5, 1.28, 2317],
        [8.2, -3.2, 1.22, 2323],
        [0.2, 7.2, 1.32, 2329],
        [-5.2, -8.0, 1.18, 2333],
    ];
    for (const [dc, dr, sc, seed] of beds) {
        const spot = rel(dc, dr);
        if (!free(spot, 310 * sc)) continue;
        fungusCluster(plan, spot, sc, seed);
        discs.push({ x: spot[0], y: spot[1], r: 340 * sc });
    }
    return { x: cx, y: cy, reach: 5400, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 8: Great Fungus Garden — twin grand mycelium carpets and eight tiered fungus-cap rosettes flanking the three pillars. */
function greatFungusGarden(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = meanOf(freeWalls(middle[0], middle[1], 14 * CELL, map), middle);
    const [cx, cy] = center, rel = relOf(center);
    // Broad restrained mycelium carpets across the spacious north and south garden terraces
    for (const [dr, seed] of [[-6.5, .2], [6.5, 1.1]] as const) {
        const tc = rel(0, dr), [tx, ty] = tc;
        plan.add("#6f987a", tc, 4450, (path) => addEllipse(path, tx, ty, 4350, 1320));
        plan.add("#83ab8d", tc, 3150, (path) => addEllipse(path, tx, ty, 3050, 880));
        plan.add("#97be9f", tc, 4200, (path) => {
            for (let k = 0; k < 10; k++) {
                const a = k * PI2 / 10 + seed;
                addCurve(path, [
                    [tx + 380 * Math.cos(a), ty + 180 * Math.sin(a)],
                    [tx + 2100 * Math.cos(a + .12), ty + 680 * Math.sin(a + .12)],
                    [tx + 3800 * Math.cos(a), ty + 1120 * Math.sin(a)],
                ]);
            }
        }, 12);
        // Flat spore ring medallion at each terrace heart
        plan.add(FUNG.line, tc, 225, (path) => addEllipse(path, tx, ty, 205, 205));
        plan.add(FUNG.mid, tc, 200, (path) => addEllipse(path, tx, ty, 186, 186));
        plan.add(FUNG.pale, tc, 130, (path) => addEllipse(path, tx, ty, 118, 118));
        plan.add(FUNG.dark, tc, 65, (path) => addEllipse(path, tx, ty, 54, 54));
        discs.push({ x: tx, y: ty, r: 290 });
    }
    // Eight grand sculpted fungus clusters framing the north and south terraces
    const beds: readonly [number, number, number, number][] = [
        [-10.2, -5.5, 1.32, 2331], [-4.8, -6.8, 1.45, 2337], [4.8, -6.8, 1.42, 2343], [10.5, -5.5, 1.32, 2349],
        [-10.2, 5.5, 1.30, 2351], [-4.8, 6.8, 1.46, 2357], [4.8, 6.8, 1.42, 2363], [10.0, 5.5, 1.30, 2371],
    ];
    for (const [dc, dr, sc, seed] of beds) {
        const spot = rel(dc, dr);
        if (!free(spot, 310 * sc)) continue;
        fungusCluster(plan, spot, sc, seed);
        discs.push({ x: spot[0], y: spot[1], r: 340 * sc });
    }
    return { x: cx, y: cy, reach: 7000, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 9: Mycelium Chamber — woven ivory mycelium thread-web threading between the five pillars and anchoring spore-knots. */
function myceliumChamber(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = meanOf(freeWalls(middle[0], middle[1], 14 * CELL, map), middle);
    const [cx, cy] = center, rel = relOf(center);
    // Four primary diagonal spore-knots plus outer satellite knots around the 5-pillar cross
    const raw: readonly [number, number, number][] = [
        [-5.4, -5.4, 220], [5.4, -5.4, 220], [5.4, 5.4, 220], [-5.4, 5.4, 220],
        [-10.2, -5.2, 150], [10.2, -5.2, 150], [9.0, 6.2, 150], [-9.0, 6.2, 150], [0, -11.2, 155],
    ];
    const pts = raw.map(([dc, dr, rad]) => ({ spot: rel(dc, dr), rad, ok: free(rel(dc, dr), rad + 35) }));
    const strand = (a: Spot, mid: Spot, b: Spot, bold: boolean): void => {
        const span = Math.max(Math.hypot(a[0] - mid[0], a[1] - mid[1]), Math.hypot(b[0] - mid[0], b[1] - mid[1])) + 60;
        plan.add(FUNG.line, mid, span, (path) => addCurve(path, [a, mid, b]), bold ? 32 : 22);
        plan.add(FUNG.pale, mid, span, (path) => addCurve(path, [a, mid, b]), bold ? 15 : 10);
    };
    // Inner square web threading cleanly through the 4 gaps between center and cardinal pillars
    const innerMids: readonly Spot[] = [rel(0, -5.0), rel(4.5, 0), rel(0, 5.0), rel(-4.5, 0)];
    for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        if (pts[i].ok && pts[j].ok) strand(pts[i].spot, innerMids[i], pts[j].spot, true);
    }
    // Outer branching hyphae linking satellite spore-knots to the core web
    const branches: readonly [number, number, number, number][] = [
        [0, 4, -7.8, -5.8], [1, 5, 7.8, -5.8], [2, 6, 7.4, 6.2], [3, 7, -7.4, 6.2],
        [0, 8, -3.2, -9.2], [1, 8, 3.2, -9.2],
    ];
    for (const [i, j, mc, mr] of branches) {
        if (pts[i].ok && pts[j].ok) strand(pts[i].spot, rel(mc, mr), pts[j].spot, false);
    }
    for (let i = 0; i < pts.length; i++) {
        if (!pts[i].ok) continue;
        const { spot, rad } = pts[i];
        plan.add(FUNG.line, spot, rad + 26, (path) => addLobes(path, circle(spot[0], spot[1], rad + 12, i), rad * .6));
        plan.add(FUNG.pale, spot, rad + 14, (path) => addLobes(path, circle(spot[0], spot[1], rad, i), rad * .6));
        plan.add(FUNG.light, spot, rad * .68, (path) => addEllipse(path, spot[0], spot[1], rad * .58, rad * .58));
        plan.add(FUNG.dark, spot, rad * .32, (path) => addEllipse(path, spot[0], spot[1], rad * .24, rad * .24));
        discs.push({ x: spot[0], y: spot[1], r: rad + 60 });
    }
    return { x: cx, y: cy, reach: 6600, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 10: Leafcutting Gallery — layered piles of fresh broad cut leaves framing twin chopping mats around the pillars. */
function leafcuttingGallery(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = meanOf(freeWalls(middle[0], middle[1], 12 * CELL, map), middle);
    const [cx, cy] = center, rel = relOf(center);
    // Flat trimmed-leaf chopping mats in the north and south bays with clipped leaf crescents
    for (const [dc, dr, rx, ry, rot, seed] of [[0, -5.8, 1150, 740, .12, 2361], [-1.0, 5.8, 1240, 800, -.14, 2369]] as const) {
        const mat = rel(dc, dr);
        plan.add("#6f9678", mat, rx + 50, (path) => addEllipse(path, mat[0], mat[1], rx, ry, rot));
        for (let k = 0; k < 8; k++) {
            const a = k * PI2 / 8 + .35;
            const d = .42 + .34 * hash(k, 1, seed);
            const p: Spot = [mat[0] + rx * d * Math.cos(a), mat[1] + ry * d * Math.sin(a)];
            if (free(p, 85)) cutLeaf(plan, p, a + .9, 108, 50, k % 3, true);
        }
        discs.push({ x: mat[0], y: mat[1], r: Math.max(rx, ry) + 40 });
    }
    // Layered piles of fresh broad cut leaves around the chamber and between the twin pillars
    const piles: readonly [number, number, number, number][] = [
        [-6.5, -5.8, .22, 2371], [6.2, -5.6, -.28, 2379], [0, 0, .48, 2383],
        [-8.5, 5.5, -.35, 2387], [4.8, 6.2, .55, 2393], [11.5, -3.2, .12, 2399],
    ];
    for (const [dc, dr, baseA, seed] of piles) {
        const spot = rel(dc, dr);
        if (!free(spot, 360)) continue;
        plan.add(FUNG.dark, spot, 370, (path) => addPebble(path, spot[0], spot[1], 320, (i) => hash(i, 1, seed)));
        for (let k = 0; k < 8; k++) {
            const a = baseA + k * .82 + (hash(k, 2, seed) - .5) * .35;
            const d = k === 7 ? 0 : 105 + 65 * hash(k, 3, seed);
            const p: Spot = [spot[0] + d * Math.cos(a), spot[1] + d * Math.sin(a)];
            cutLeaf(plan, p, a + .55, 195 + 55 * hash(k, 4, seed), 90 + 24 * hash(k, 5, seed), k % 3, k % 2 === 0);
        }
        discs.push({ x: spot[0], y: spot[1], r: 380 });
    }
    return { x: cx, y: cy, reach: 6800, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** A flat top-down wax-sealed royal amber vessel with uniform dark outline. */
function amberUrn(plan: Plan, spot: Spot, r: number): void {
    const [x, y] = spot;
    plan.add(ROYAL.line, spot, r + 14, (path) => addPolygon(path, x, y, 8, Math.PI / 8, r + 10));
    plan.add(ROYAL.wax, spot, r + 4, (path) => addPolygon(path, x, y, 8, Math.PI / 8, r));
    plan.add(ROYAL.amberDeep, spot, r * .76, (path) => addEllipse(path, x, y, r * .72, r * .72));
    plan.add(ROYAL.amber, spot, r * .54, (path) => addEllipse(path, x, y, r * .48, r * .48));
    plan.add(ROYAL.pale, spot, r * .28, (path) => addEllipse(path, x - r * .12, y - r * .12, r * .18, r * .14, -.5));
}

/** 11: Royal Antechamber — hexagonal amber procession medallion pointing south to Queen's Hall + flanking wax urns. */
function royalAntechamber(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = middle, [cx, cy] = center, rel = relOf(center);
    plan.add(ROYAL.line, center, 1480, (path) => addPolygon(path, cx, cy, 6, 0, 1420), 22);
    plan.add(ROYAL.mid, center, 1410, (path) => addPolygon(path, cx, cy, 6, 0, 1390));
    plan.add(ROYAL.light, center, 1060, (path) => addPolygon(path, cx, cy, 6, 0, 1040));
    plan.add(ROYAL.dark, center, 660, (path) => addPolygon(path, cx, cy, 6, 0, 620), 14);
    floorChevron(plan, [cx, cy + 560], Math.PI / 2, 120, ROYAL.wax, ROYAL.line);
    floorChevron(plan, [cx, cy + 1020], Math.PI / 2, 98, ROYAL.dark, ROYAL.line);
    const southMark = rel(0, 4.4);
    if (free(southMark, 150)) floorChevron(plan, southMark, Math.PI / 2, 108, ROYAL.wax, ROYAL.line);
    discs.push({ x: cx, y: cy, r: 1480 });
    const urns: readonly [number, number, number][] = [
        [-6.2, -3.0, 96], [-7.0, 0, 114], [-5.6, 3.0, 96],
        [6.2, -3.0, 96], [7.0, 0, 114], [5.6, 3.0, 96],
    ];
    for (const [dc, dr, r] of urns) {
        const spot = rel(dc, dr);
        if (!free(spot, r + 45)) continue;
        amberUrn(plan, spot, r);
        discs.push({ x: spot[0], y: spot[1], r: r + 55 });
    }
    return { x: cx, y: cy, reach: 4400, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 12: Royal Guardhouse — hexagonal muster pad between the twin pillars pointing SW to Queen's Hall + chitin shield racks. */
function royalGuardhouse(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = meanOf(freeWalls(middle[0], middle[1], 12 * CELL, map), middle);
    const [cx, cy] = center, rel = relOf(center);
    plan.add(ROYAL.dark, center, 1140, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 1080), 22);
    plan.add(ROYAL.mid, center, 1070, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 1050));
    plan.add(ROYAL.light, center, 700, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 680));
    floorChevron(plan, [cx - 340, cy + 460], 2.15, 102, ROYAL.wax, ROYAL.line);
    const southLead = rel(-2.8, 7.6);
    if (free(southLead, 150)) floorChevron(plan, southLead, 2.15, 108, ROYAL.wax, ROYAL.line);
    discs.push({ x: cx, y: cy, r: 1140 });
    // Chitin shield plates racked neatly along the north and south flanks
    const shields: readonly [number, number, number][] = [
        [-5.2, -5.8, -.28], [-1.8, -6.5, -.08], [1.8, -6.5, .08], [5.2, -5.8, .28],
        [-7.0, 5.2, .55], [-5.4, 7.0, .42], [4.2, 6.6, -.35], [7.6, 5.2, -.55],
    ];
    for (const [dc, dr, a] of shields) {
        const spot = rel(dc, dr);
        if (!free(spot, 140)) continue;
        const own = frame(spot, a);
        plan.add(ROYAL.line, spot, 130, quad(own, -96, -52, 96, 52));
        plan.add(ROYAL.wax, spot, 118, quad(own, -82, -38, 82, 38));
        plan.add(ROYAL.amber, spot, 72, (path) => addPolygon(path, spot[0], spot[1], 4, a, 32));
        discs.push({ x: spot[0], y: spot[1], r: 145 });
    }
    return { x: cx, y: cy, reach: 5200, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 13: Spore Vault (Ultra) — concentric dusted spore sanctuary at the 4-pillar cross + giant jade spore bulbs in each bay. */
function sporeVault(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = meanOf(freeWalls(middle[0], middle[1], 14 * CELL, map), middle);
    const [cx, cy] = center, rel = relOf(center);
    // Concentric dusted spore rings in the central sanctuary between the four rock pillars
    plan.add("#6d9678", center, 2150, (path) => addEllipse(path, cx, cy, 2050, 1950));
    plan.add("#8bb393", center, 1480, (path) => addEllipse(path, cx, cy, 1400, 1320));
    // Secondary spore dust halos in the four outer cardinal bays
    const bays: readonly [number, number][] = [[-9.2, 0], [9.2, 0], [0, -9.8], [0, 9.2]];
    for (const [dc, dr] of bays) {
        const bay = rel(dc, dr);
        if (free(bay, 680)) plan.add("#6d9678", bay, 720, (path) => addEllipse(path, bay[0], bay[1], 680, 620));
    }
    const drawBulb = (spot: Spot, rad: number, i: number, deep: boolean): void => {
        if (!free(spot, rad + 40)) return;
        plan.add(FUNG.line, spot, rad + 26, (path) => addLobes(path, circle(spot[0], spot[1], rad + 14, i), rad * .58));
        plan.add(deep ? FUNG.deep : FUNG.dark, spot, rad + 14, (path) => addLobes(path, circle(spot[0], spot[1], rad, i), rad * .58));
        plan.add(FUNG.mid, spot, rad * .72, (path) => addEllipse(path, spot[0], spot[1], rad * .66, rad * .66));
        plan.add(FUNG.spore, spot, rad * .6, (path) => {
            addEllipse(path, spot[0], spot[1], rad * .24, rad * .24);
            for (let k = 0; k < 5; k++) {
                const a = i + k * PI2 / 5;
                addEllipse(path, spot[0] + rad * .48 * Math.cos(a), spot[1] + rad * .48 * Math.sin(a), rad * .13, rad * .13);
            }
        });
        discs.push({ x: spot[0], y: spot[1], r: rad + 65 });
    };
    // Mother bulb + four cardinal satellites in the central sanctuary
    drawBulb(center, 340, 0, true);
    const inner: readonly [number, number, number][] = [
        [0, -2.5, 185], [2.5, 0, 175], [0, 2.5, 185], [-2.5, 0, 175],
    ];
    inner.forEach(([dc, dr, rad], i) => drawBulb(rel(dc, dr), rad, i + 1, false));
    // Outer bay spore bulb pairs
    bays.forEach(([dc, dr], i) => {
        drawBulb(rel(dc, dr), 215, i + 5, i % 2 === 0);
        const s = i < 2 ? [0, 1.3] : [1.3, 0];
        drawBulb(rel(dc + s[0] * (i % 2 ? -1 : 1), dr + s[1] * (i % 2 ? -1 : 1)), 135, i + 9, false);
    });
    // Dusted golden spore grains scattered around the central ring
    for (let k = 0; k < 16; k++) {
        const a = k * PI2 / 16 + .2, d = 1520 + 380 * hash(k, 1, 2411);
        const p: Spot = [cx + d * Math.cos(a), cy + d * Math.sin(a)];
        if (free(p, 55)) plan.add(FUNG.spore, p, 45, (path) => addEllipse(path, p[0], p[1], 24 + 12 * hash(k, 2, 2411), 22 + 10 * hash(k, 3, 2411)));
    }
    return { x: cx, y: cy, reach: 6400, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 14: Amber Cell (Ultra) — concentric faceted amber dais framing the diamond monolith + crystallized shard clusters. */
function amberCell(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = meanOf(freeWalls(middle[0], middle[1], 12 * CELL, map), middle);
    const [cx, cy] = center, rel = relOf(center);
    // Concentric diamond royal-amber floor plinth echoing the central diamond monolith
    plan.add(ROYAL.line, center, 4560, (path) => addPolygon(path, cx, cy, 4, 0, 4520), 20);
    plan.add(ROYAL.mid, center, 4520, (path) => addPolygon(path, cx, cy, 4, 0, 4490));
    plan.add(ROYAL.dark, center, 3700, (path) => addPolygon(path, cx, cy, 4, 0, 3650));
    const drawShard = (p: Spot, rad: number, a: number): void => {
        if (!free(p, rad + 35)) return;
        plan.add(ROYAL.line, p, rad + 22, (path) => addPolygon(path, p[0], p[1], 6, a, rad + 14));
        plan.add(ROYAL.amberDeep, p, rad + 8, (path) => addPolygon(path, p[0], p[1], 6, a, rad));
        plan.add(ROYAL.amber, p, rad * .8, (path) => addPolygon(path, p[0] - rad * .08, p[1] - rad * .08, 6, a, rad * .72));
        plan.add(ROYAL.pale, p, rad * .42, (path) => addPolygon(path, p[0] - rad * .18, p[1] - rad * .18, 6, a, rad * .32));
        discs.push({ x: p[0], y: p[1], r: rad + 60 });
    };
    // Four crystal clusters facing the flat diagonal faces of the diamond monolith
    const clusters: readonly [number, number, number][] = [
        [-6.2, -6.2, .2], [6.2, -6.0, .7], [6.2, 6.2, -.3], [-6.2, 6.0, 1.1],
    ];
    for (const [dc, dr, a] of clusters) {
        drawShard(rel(dc, dr), 235, a);
        drawShard(rel(dc + (dc > 0 ? 1.3 : -1.3), dr - (dr > 0 ? .8 : -.8)), 145, a + .55);
        drawShard(rel(dc - (dc > 0 ? .9 : -.9), dr + (dr > 0 ? 1.3 : -1.3)), 130, a - .45);
    }
    // Four cardinal crystal accents beyond the diamond plinth tips
    for (const [dc, dr, a] of [[0, -9.2, .15], [9.5, 0, .65], [0, 9.2, -.25], [-9.5, 0, .95]] as const) {
        drawShard(rel(dc, dr), 165, a);
    }
    return { x: cx, y: cy, reach: 5600, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 15: Queen's Hall — grand hexagonal Royal Dais centered on the Boss, ringed by perimeter royal brood alcoves. */
function queensHall(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center: Spot = [map.boss.x, map.boss.y], [cx, cy] = center, rel = relOf(center);

    // Stepped hexagonal Royal Dais (kept restrained & flat so red Queen warnings always stand out sharply)
    plan.add(ROYAL.line, center, 2160, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 2100), 24);
    plan.add(ROYAL.mid, center, 2100, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 2086));
    plan.add(ROYAL.dark, center, 1560, (path) => addPolygon(path, cx, cy, 6, 0, 1520), 18);
    plan.add(ROYAL.light, center, 1520, (path) => addPolygon(path, cx, cy, 6, 0, 1508));

    // Six radial wax ribs & corner royal-cell hex medallions around the dais terrace
    plan.add(ROYAL.wax, center, 2020, (path) => {
        for (let k = 0; k < 6; k++) {
            const a = k * PI2 / 6 + Math.PI / 6;
            addLine(path, [[cx + 840 * Math.cos(a), cy + 840 * Math.sin(a)], [cx + 1940 * Math.cos(a), cy + 1940 * Math.sin(a)]]);
        }
    }, 20);
    for (let k = 0; k < 6; k++) {
        const a = k * PI2 / 6;
        const m: Spot = [cx + 1260 * Math.cos(a), cy + 1260 * Math.sin(a)];
        plan.add(ROYAL.line, m, 205, (path) => addPolygon(path, m[0], m[1], 6, a, 182));
        plan.add(ROYAL.amberDeep, m, 185, (path) => addPolygon(path, m[0], m[1], 6, a, 164));
        plan.add(ROYAL.amber, m, 130, (path) => addPolygon(path, m[0], m[1], 6, a, 114));
    }

    // Inner Royal Throne Pad & stylized original ant-crown crest
    plan.add(ROYAL.line, center, 880, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 840));
    plan.add(ROYAL.wax, center, 840, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 820));
    plan.add(ROYAL.mid, center, 760, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 740));
    plan.add(ROYAL.pale, center, 460, (path) => {
        // Stylized three-prong royal crest with antennae arcs (flat & original)
        const own = frame(center, 0);
        closed([own(-290, 166), own(-340, -96), own(-148, 32), own(0, -228), own(148, 32), own(340, -96), own(290, 166)])(path);
        quad(own, -290, 206, 290, 270)(path);
        for (const s of [-1, 1]) addEllipse(path, ...own(s * 340, -162), 44, 44);
        addEllipse(path, ...own(0, -296), 52, 52);
    });
    plan.add(ROYAL.line, center, 470, (path) => {
        const own = frame(center, 0);
        closed([own(-290, 166), own(-340, -96), own(-148, 32), own(0, -228), own(148, 32), own(340, -96), own(290, 166)])(path);
        quad(own, -290, 206, 290, 270)(path);
    }, 14);
    discs.push({ x: cx, y: cy, r: 2180 });

    // Boss arena radius ring + wider elliptical court ring & perimeter royal brood alcoves (skipping WNW / N / E doors)
    plan.add(ROYAL.mid, center, map.boss.radius + 50, (path) => addEllipse(path, cx, cy, map.boss.radius, map.boss.radius), 22);
    plan.add(ROYAL.mid, center, 6460, (path) => addEllipse(path, cx, cy, 6400, 4550), 18);
    const doorAngles = [-2.85, -Math.PI / 2, -0.05];
    for (let k = 0; k < 14; k++) {
        const a = k * PI2 / 14 + .22;
        if (doorAngles.some((da) => Math.abs(Math.atan2(Math.sin(a - da), Math.cos(a - da))) < .38)) continue;
        const spot: Spot = [cx + 7550 * Math.cos(a), cy + 5050 * Math.sin(a)];
        if (!free(spot, 310)) continue;
        const tangent = Math.atan2(5050 * Math.cos(a), -7550 * Math.sin(a));
        eggRack(plan, spot, tangent, 260, 125, 1, 4, 2401 + k * 7, false);
        discs.push({ x: spot[0], y: spot[1], r: 320 });
    }
    // Flanking royal amber urns framing each of the three hall doorway approaches (clear of corridor centerlines)
    const doors: readonly [number, number, number, number][] = [
        [1.0, -11.5, Math.PI / 2, 1750],
        [-16.5, -3.8, 0, 1050],
        [16.5, -0.8, Math.PI, 1150],
    ];
    for (const [dc, dr, a, spread] of doors) {
        const own = frame(rel(dc, dr), a);
        for (const side of [-1, 1]) {
            const p = own(0, side * spread);
            if (!free(p, 130)) continue;
            amberUrn(plan, p, 96);
            discs.push({ x: p[0], y: p[1], r: 145 });
        }
    }
    return { x: cx, y: cy, reach: 9200, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

export const ANTHILL_LANDMARKS: LandmarkMakers = {
    "Entry Mound": (m, at, map) => entryMound(m, at, map),
    "Refuse Pit": (m, at, map) => refusePit(m, at, map),
    "Guard Gallery": (m, at, map) => guardGallery(m, at, map),
    "Granary": (m, at, map) => granary(m, at, map),
    "Nursery": (m, at, map) => nursery(m, at, map),
    "Brood Tunnel": (m, at, map) => broodTunnel(m, at, map),
    "Soil Depot": (m, at, map) => soilDepot(m, at, map),
    "West Fungus Bed": (m, at, map) => westFungusBed(m, at, map),
    "Great Fungus Garden": (m, at, map) => greatFungusGarden(m, at, map),
    "Mycelium Chamber": (m, at, map) => myceliumChamber(m, at, map),
    "Leafcutting Gallery": (m, at, map) => leafcuttingGallery(m, at, map),
    "Royal Antechamber": (m, at, map) => royalAntechamber(m, at, map),
    "Royal Guardhouse": (m, at, map) => royalGuardhouse(m, at, map),
    "Spore Vault": (m, at, map) => sporeVault(m, at, map),
    "Amber Cell": (m, at, map) => amberCell(m, at, map),
    "Queen's Hall": (_m, at, map) => queensHall(at, map),
};

// What the workers left in the tunnels between the chambers

const seedOf = (random: (n: number) => number): number => 2420 + Math.floor(900 * random(99));

/** The way the workers take: crumbs that fell beside it on both sides. */
export const workerTrail: Prop = {
    w: 1020, h: 210,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 130 * (random(0) - .5), way = (u: number): number => bend * Math.sin(u / 330);
        plan.add(SOIL.light, spot, 1040, (path) => addCurve(path, Array.from({ length: 9 }, (_, i): Spot => own(-980 + 245 * i, way(-980 + 245 * i)))), 96);
        for (const [n, color] of [SOIL.mid, SOIL.dark].entries()) plan.add(color, spot, 1040, (path) => {
            for (let k = n; k < 46; k += 2) {
                const u = -980 + 43 * k, side = random(k + 1) < .5 ? -1 : 1, [x, y] = own(u, way(u) + side * (66 + 90 * random(k + 50) ** 2));
                addEllipse(path, x, y, 9 + 13 * random(k + 100), 8 + 8 * random(k + 150), angle + random(k));
            }
        });
    },
};
/** Balls of earth that were rolled this far and no further. */
export const soilHeap: Prop = {
    w: 260, h: 220, wall: true, often: 1.2,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        plan.add(SOIL.mid, spot, 280, (path) => addLobes(path, circle(...own(0, -10), 196, angle), 66));
        for (const [k, [u, v, r]] of ([[-106, -44, 52], [96, -58, 46], [-20, 84, 44], [0, -24, 66], [168, 62, 30], [-186, 74, 26]] as const).entries()) {
            if (k > 1 && random(k) < .25) continue;
            soilBall(plan, own(u + 30 * (random(k + 9) - .5), v), r * (.86 + .28 * random(k + 18)), Math.floor(3 * random(k + 27)));
        }
    },
};
/** Seeds that dropped from a load. */
export const spilledGrain: Prop = {
    w: 220, h: 130, often: .8,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 4 + 4 * random(0); k++) {
            const d = 190 * random(k + 1) ** .8, a = random(k + 20) * PI2;
            grainKernel(plan, frame(spot, angle)(d * Math.cos(a), .55 * d * Math.sin(a)), random(k + 40) * PI2, 26 + 8 * random(k + 60), 13, k % 3);
        }
    },
};
/** Roots of the plants above that came through the wall. */
const rootlets: Prop = {
    w: 420, h: 160, root: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (let k = 0; k < 5; k++) {
            const u = -330 + 165 * k + 60 * (random(k) - .5), far = 220 + 150 * random(k + 9), lean = 130 * (random(k + 18) - .5);
            const line = [own(u, -230), own(u + lean * .3, -230 + far * .4), own(u + lean, -230 + far * .7), own(u + lean * 1.1, -230 + far)];
            plan.add(SOIL.dark, spot, 480, (path) => addSplinter(path, line, (t) => 19 * (1 - .85 * t)));
            plan.add(SOIL.mid, spot, 480, (path) => addSplinter(path, line, (t) => 8 * (1 - .9 * t)));
        }
    },
};
/** A hollow somebody began to dig, with the marks of the jaws in it. */
const dugHollow: Prop = {
    w: 330, h: 240, often: .9,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), [x, y] = spot;
        plan.add("#b4855a", spot, 340, (path) => addEllipse(path, x, y, 310, 205, angle));
        plan.add("#a5774c", spot, 250, (path) => addEllipse(path, ...own(18, 10), 222, 138, angle));
        plan.add(SOIL.deep, spot, 250, (path) => {
            for (let k = 0; k < 7; k++) {
                const at0 = own(-140 + 48 * k, 70 * (random(k) - .5));
                addCurve(path, [at0, frame(at0, angle + .9)(26, -9), frame(at0, angle + .9)(52, 0)]);
            }
        }, 8);
    },
};
/** Crumbs of earth, trodden flat. */
const flatCrumbs: Prop = {
    w: 200, h: 130,
    draw(plan, spot, angle, random) {
        for (const [n, color] of [SOIL.mid, "#a5774c"].entries()) plan.add(color, spot, 240, (path) => {
            for (let k = n; k < 12; k += 2) addPebble(path, ...frame(spot, angle)(340 * (random(k) - .5), 210 * (random(k + 20) - .5)), 11 + 22 * random(k + 40) ** 2, (i) => random(60 + 8 * k + i));
        });
    },
};

/** A carpet of mycelium with its threads. */
const myceliumCarpet: Prop = {
    w: 720, h: 470,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), seed = seedOf(random);
        for (const [u, v, r] of [[-260, 30, 330], [230, -50, 380]] as const) plan.add("#6f987a", own(u, v), r + 90, (path) => addLobes(path, circle(...own(u, v), r, seed), 120));
        plan.add("#83ab8d", own(200, -40), 330, (path) => addLobes(path, circle(...own(200, -40), 240, seed + 1), 96));
        plan.add(FUNG.spot, spot, 720, (path) => {
            for (let k = 0; k < 9; k++) {
                const a = k * PI2 / 9 + .5 * random(k), far = 330 + 260 * random(k + 10), from = own(60 * Math.cos(a), 40 * Math.sin(a));
                addCurve(path, [from, own(far * .55 * Math.cos(a + .25), .7 * far * .55 * Math.sin(a + .25)), own(far * Math.cos(a), .7 * far * Math.sin(a))]);
            }
        }, 8);
    },
};
/** Caps that took root outside the beds. */
const strayCaps: Prop = {
    w: 250, h: 250, often: 1.2,
    draw: (plan, spot, _, random) => fungusCluster(plan, spot, .62 + .28 * random(0), seedOf(random)),
};
/** Threads that spread from a wall. */
const wallThreads: Prop = {
    w: 430, h: 190, root: true, often: 1.2,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (const [n, color] of [FUNG.mid, FUNG.spot].entries()) plan.add(color, spot, 500, (path) => {
            for (let k = 0; k < 6; k++) {
                const u = -350 + 130 * k + 50 * (random(k + 9 * n) - .5), far = 260 + 180 * random(k + 20 + 9 * n), lean = 190 * (random(k + 40 + 9 * n) - .5);
                addCurve(path, [own(u, -270), own(u + lean * .2, -270 + far * .5), own(u + lean, -270 + far)]);
                if (k % 2) addCurve(path, [own(u + lean * .2, -270 + far * .5), own(u - lean * .3, -270 + far * .7), own(u - lean * .6, -270 + far * .86)]);
            }
        }, n ? 7 : 11);
        for (let k = 0; k < 3; k++) {
            const cap = own(-240 + 240 * k, -120 + 90 * random(k + 60)), r = 24 + 18 * random(k + 70);
            plan.add(FUNG.line, cap, r + 12, (path) => addEllipse(path, ...cap, r + 7, r + 7));
            plan.add(FUNG.dark, cap, r, (path) => addEllipse(path, ...cap, r, r));
            plan.add(FUNG.light, cap, r, (path) => addEllipse(path, ...cap, r * .36, r * .36));
        }
    },
};
/** Caps that have only just come up. */
const buttonCaps: Prop = {
    w: 140, h: 110,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 4; k++) {
            const [x, y] = frame(spot, angle)(-96 + 62 * k, 110 * (random(k) - .5)), r = 15 + 15 * random(k + 5);
            plan.add(FUNG.dark, [x, y], 50, (path) => addEllipse(path, x, y, r + 5, r + 5));
            plan.add(k % 2 ? FUNG.light : FUNG.spot, [x, y], 50, (path) => addEllipse(path, x, y, r, r));
            plan.add(FUNG.mid, [x, y], 30, (path) => addEllipse(path, x, y, r * .35, r * .35));
        }
    },
};
/** A thread that looks for something to grow on. */
const loneThread: Prop = {
    w: 210, h: 110, often: 1.1,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), line = [-190, -80, 30, 130].map((u, k): Spot => own(u, 80 * (random(k) - .5)));
        plan.add(FUNG.spot, spot, 230, (path) => {
            addSplinter(path, line, (t) => 6 * (1 - .6 * t) + 1);
            for (const [k, side] of [[1, 1], [2, -1], [2, 1]] as const) addSplinter(path, [line[k], own(-80 + 110 * (k - 1) + 46, side * 50), own(-80 + 110 * (k - 1) + 70, side * 98)], (t) => 4 * (1 - t) + 1);
        });
    },
};
/** Cut leaves dropped on the way to the gardens. */
const droppedLeaves: Prop = {
    w: 200, h: 130, often: .8,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 2 + 2 * random(0); k++) cutLeaf(plan, frame(spot, angle)(-110 + 105 * k, 100 * (random(k + 1) - .5)), random(k + 5) * PI2, 82 + 40 * random(k + 9), 40 + 14 * random(k + 13), k % 3, k % 2 === 0);
    },
};
/** A heap of leaves that is turning to soil. */
const leafHeap: Prop = {
    w: 340, h: 300, often: .8,
    draw(plan, spot, angle, random) {
        const [x, y] = spot;
        plan.add(FUNG.dark, spot, 340, (path) => addPebble(path, x, y, 235, (i) => random(i)));
        for (let k = 0; k < 7; k++) {
            const a = angle + k * .92 + .4 * random(k + 10), d = k === 6 ? 0 : 84 + 46 * random(k + 20);
            cutLeaf(plan, [x + d * Math.cos(a), y + d * Math.sin(a)], a + .55, 140 + 40 * random(k + 30), 66 + 18 * random(k + 40), k % 3, k % 2 === 0);
        }
    },
};
/** Spores that settled where the air stands still. */
const sporeDust: Prop = {
    w: 320, h: 240,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        plan.add("#6d9678", spot, 330, (path) => addEllipse(path, ...spot, 310, 214, angle));
        plan.add("#8bb393", spot, 240, (path) => addEllipse(path, ...own(-20, 8), 206, 132, angle));
        plan.add("#b9ab5f", spot, 330, (path) => {
            for (let k = 0; k < 15; k++) {
                const a = random(k) * PI2, d = 270 * random(k + 20) ** .7;
                addEllipse(path, ...own(d * Math.cos(a), .66 * d * Math.sin(a)), 6 + 7 * random(k + 40), 6 + 6 * random(k + 60));
            }
        });
    },
};

/** Cells of wax along the floor, some of them opened. */
const waxCells: Prop = {
    w: 420, h: 260, often: 1.1,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), r = 74, cells: Spot[] = [];
        for (let j = -1; j <= 1; j++) for (let i = -2; i <= 2; i++) if (random(5 * j + i + 7) < .74 - .13 * Math.abs(i)) cells.push(own((i + (j ? .5 : 0)) * r * Math.sqrt(3), j * r * 1.5));
        plan.add(ROYAL.wax, spot, 440, (path) => { for (const [x, y] of cells) addPolygon(path, x, y, 6, angle + Math.PI / 6, r + 5); });
        for (const [n, color] of [ROYAL.mid, ROYAL.light, ROYAL.dark].entries()) plan.add(color, spot, 440, (path) => cells.forEach(([x, y], k) => {
            if (Math.floor(3 * random(k + 30)) === n) addPolygon(path, x, y, 6, angle + Math.PI / 6, r - 9);
        }));
    },
};
/** A rib of wax set into the floor, with a seal at both ends. */
const waxRib: Prop = {
    w: 860, h: 170,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 120 * (random(0) < .5 ? -1 : 1);
        const line = Array.from({ length: 9 }, (_, i): Spot => own(-760 + 190 * i, bend * (Math.cos((i - 4) / 4 * 1.4) - .6)));
        plan.add(ROYAL.wax, spot, 840, (path) => addCurve(path, line), 30);
        plan.add(ROYAL.mid, spot, 840, (path) => addCurve(path, line), 14);
        for (const [x, y] of [line[0], line[4], line[8]]) {
            plan.add(ROYAL.wax, [x, y], 84, (path) => addPolygon(path, x, y, 6, angle, 74));
            plan.add(ROYAL.mid, [x, y], 70, (path) => addPolygon(path, x, y, 6, angle, 58));
            plan.add(ROYAL.dark, [x, y], 50, (path) => addPolygon(path, x, y, 6, angle, 30));
        }
    },
};
/** Shields of the guards, leaning in a row. */
const shieldRow: Prop = {
    w: 350, h: 100, wall: true,
    draw(plan, spot, angle, random) {
        for (let k = -1; k <= 1; k++) {
            if (random(k + 2) < .2) continue;
            const at0 = frame(spot, angle)(226 * k, 20 * (random(k + 6) - .5)), own = frame(at0, angle + .34 * (random(k + 10) - .5));
            plan.add(ROYAL.line, at0, 130, quad(own, -92, -50, 92, 50));
            plan.add(ROYAL.wax, at0, 120, quad(own, -79, -37, 79, 37));
            plan.add(ROYAL.dark, at0, 120, (path) => { for (const u of [-46, 46]) addLine(path, [own(u, -37), own(u, 37)]); }, 9);
            plan.add(ROYAL.amberDeep, at0, 60, (path) => addPolygon(path, ...at0, 4, angle, 27));
        }
    },
};
/** A cradle of the royal brood. */
const broodCradle: Prop = {
    w: 260, h: 130, wall: true,
    draw: (plan, spot, angle, random) => eggRack(plan, spot, angle, 205, 96, 1, 3, seedOf(random), random(0) < .5),
};
/** Crumbs of wax where a cell broke. */
const waxCrumbs: Prop = {
    w: 190, h: 120, often: 1.1,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 6; k++) {
            const at0 = frame(spot, angle)(320 * (random(k) - .5), 190 * (random(k + 9) - .5)), r = 20 + 26 * random(k + 18), a = random(k + 27) * PI2;
            plan.add(ROYAL.wax, at0, 70, (path) => addPolygon(path, ...at0, 3 + k % 3, a, r + 7));
            plan.add(k % 2 ? ROYAL.mid : ROYAL.dark, at0, 60, (path) => addPolygon(path, ...at0, 3 + k % 3, a, r - 2));
        }
    },
};

/** What lies about between the chambers, by the ground. */
export const anthillDress = dressing("anthill", {
    nestsoil: [workerTrail, soilHeap, rootlets, dugHollow, spilledGrain, flatCrumbs],
    fungus: [myceliumCarpet, strayCaps, wallThreads, leafHeap, sporeDust, droppedLeaves, buttonCaps, loneThread],
    royal: [waxRib, waxCells, shieldRow, broodCradle, waxCrumbs],
}, { nestsoil: 1.1, royal: 1.15 });
