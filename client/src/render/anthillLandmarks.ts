import { hash } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { addCurve, addEllipse, addLine, addLobes, addPebble, addPolygon, circle } from "./groundShapes";
import { closed, frame, inDiscs, onGround, PI2, Plan, type At, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";

// Anthill landmarks: 16 distinct subterranean ant-colony chambers painted flat on the floor with uniform dark outlines,
// zero shadows/gradients/glows, and full corridor clearance so nothing obstructs sightlines or implies fake collision.

const SOIL = {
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
        ...map.checkpoints.map((cp) => ({ x: cp.x, y: cp.y, r: 460 })),
        ...map.portals.map((p) => ({ x: p.x, y: p.y, r: 290 })),
    ];
    return ([x, y], pad = 0) => keep.every((k) => (k.x - x) ** 2 + (k.y - y) ** 2 >= (k.r + pad) ** 2);
}

/** A flat round packed-earth ball with a uniform dark outline and crisp highlight crescent. */
function soilBall(plan: Plan, spot: Spot, r: number, shade: number): void {
    const [x, y] = spot;
    const fill = shade === 0 ? SOIL.mid : shade === 1 ? SOIL.light : SOIL.dark;
    const hi = shade === 2 ? SOIL.mid : SOIL.pale;
    plan.add(SOIL.line, spot, r + 14, (path) => addEllipse(path, x, y, r + 10, r + 10));
    plan.add(fill, spot, r + 4, (path) => addEllipse(path, x, y, r, r));
    plan.add(hi, spot, r, (path) => addEllipse(path, x - r * .22, y - r * .22, r * .34, r * .24, -.55));
}

/** A plump golden seed/grain kernel with uniform dark outline and central crease. */
function grainKernel(plan: Plan, spot: Spot, angle: number, rx: number, ry: number, tone: number): void {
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

/** 0: Entry Mound — tamped earth plaza, subtle directional tracks to the three branches and sculpted soil-ball rims. */
function entryMound(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), clear = keepClear(map), discs: Disc[] = [];
    const center = at(39, 9.5);
    // Broad flat tamped-clay arrival circle (subtle, low-contrast)
    plan.add("#ba8b60", center, 920, (path) => addEllipse(path, center[0], center[1], 880, 740));
    plan.add("#c99b70", center, 740, (path) => addEllipse(path, center[0], center[1], 710, 580));
    // Directional floor chevrons guiding toward West, South and East tunnels
    for (const [col, row, a] of [[34.6, 9.5, Math.PI], [39.0, 11.7, Math.PI / 2], [43.2, 9.5, 0]] as const) {
        const spot = at(col, row);
        if (free(spot, 110) && clear(spot, 70)) floorChevron(plan, spot, a, 76, SOIL.dark, SOIL.line);
    }
    // Neat arcs of rolled clay balls framing the north & south curves (visible in one screen, clear of dome & portal)
    const rimBalls: readonly [number, number, number, number][] = [
        [37.9, 7.6, 52, 0], [38.7, 7.4, 62, 1], [39.5, 7.5, 56, 2], [40.2, 7.8, 48, 0],
        [38.0, 11.1, 48, 2], [39.9, 11.1, 52, 1],
    ];
    for (const [col, row, r, shade] of rimBalls) {
        const spot = at(col, row);
        if (!free(spot, r + 40) || !clear(spot, r + 40)) continue;
        soilBall(plan, spot, r, shade);
        discs.push({ x: spot[0], y: spot[1], r: r + 35 });
    }
    return { x: center[0], y: center[1], reach: 3200, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 1: Refuse Pit — sunken midden hollow heaped with rolled packed-earth balls and discarded husks. */
function refusePit(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const pit = at(11.6, 10.0), [px, py] = pit;
    // Sunken midden basin centered neatly inside the Refuse Pit dead end (east entry clear)
    plan.add(SOIL.line, pit, 740, (path) => addLobes(path, circle(px, py, 690, .4), 175));
    plan.add(SOIL.deep, pit, 700, (path) => addLobes(path, circle(px, py, 665, .4), 175));
    plan.add(SOIL.dark, pit, 540, (path) => addLobes(path, circle(px, py, 515, 1.1), 150));
    discs.push({ x: px, y: py, r: 780 });
    // Clustered rolled packed-earth balls (土球)
    const balls: readonly [number, number, number, number][] = [
        [-250, -180, 88, 0], [-95, -255, 74, 1], [110, -210, 82, 2], [-300, 45, 84, 1],
        [-125, -45, 104, 0], [85, -35, 96, 1], [-200, 200, 76, 2], [25, 175, 86, 0],
        [225, 85, 68, 1], [-55, 75, 64, 2], [200, -95, 58, 0], [-20, -150, 56, 1],
    ];
    for (const [dx, dy, r, shade] of balls) {
        const spot: Spot = [px + dx, py + dy];
        if (free(spot, r + 35)) soilBall(plan, spot, r, shade);
    }
    // Stray earth pellets near the east lip
    for (let k = 0; k < 5; k++) {
        const a = -.9 + k * .48;
        const spot: Spot = [px + (650 + 170 * hash(k, 2, 2211)) * Math.cos(a), py + (600 + 150 * hash(k, 3, 2211)) * Math.sin(a)];
        if (!free(spot, 70)) continue;
        soilBall(plan, spot, 36 + 16 * hash(k, 4, 2211), k % 3);
        discs.push({ x: spot[0], y: spot[1], r: 65 });
    }
    return { x: at(12, 10)[0], y: at(12, 10)[1], reach: 2600, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 2: Guard Gallery — circular muster emblem with three branch chevrons and wall-side clay sentry stacks. */
function guardGallery(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = at(38, 24), [cx, cy] = center;
    // Recessed circular sentry ring in muted clay
    plan.add(SOIL.dark, center, 620, (path) => addEllipse(path, cx, cy, 580, 580), 18);
    plan.add("#ba8b60", center, 560, (path) => addEllipse(path, cx, cy, 550, 550));
    plan.add(SOIL.mid, center, 340, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 320));
    plan.add("#c4956a", center, 270, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 250));
    // Branch chevrons pointing N, W, SE
    for (const a of [-Math.PI / 2, Math.PI, .92]) {
        floorChevron(plan, [cx + 425 * Math.cos(a), cy + 425 * Math.sin(a)], a, 62, SOIL.deep, SOIL.line);
    }
    discs.push({ x: cx, y: cy, r: 640 });
    // Two sentry barricade earth-pellet stacks flanking the NE and SW sides of the ring
    for (const [col, row, a] of [[39.8, 22.7, -.65], [36.3, 25.3, 2.35]] as const) {
        const spot = at(col, row);
        if (!free(spot, 160)) continue;
        const own = frame(spot, a);
        for (const [u, v, r, s] of [[-70, -24, 52, 0], [18, -42, 46, 2], [86, 12, 50, 1], [-12, 46, 42, 0]] as const) {
            soilBall(plan, own(u, v), r, s);
        }
        discs.push({ x: spot[0], y: spot[1], r: 190 });
    }
    return { x: cx, y: cy, reach: 2800, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 3: Granary — three brimming golden grain/seed storage bins clustered inside the chamber. */
function granary(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const bins: readonly [number, number, number, number, number, number][] = [
        [14.5, 24.1, -.32, 330, 245, 2231],
        [17.0, 23.8, .26, 310, 230, 2237],
        [14.8, 26.2, .42, 305, 225, 2243],
    ];
    for (const [col, row, angle, rx, ry, seed] of bins) {
        const spot = at(col, row);
        if (!free(spot, Math.max(rx, ry) + 25)) continue;
        const own = frame(spot, angle), reach = Math.max(rx, ry) + 45;
        // Shallow oval clay storage crib
        plan.add(SOIL.line, spot, reach, (path) => addEllipse(path, spot[0], spot[1], rx + 14, ry + 14, angle));
        plan.add(SOIL.dark, spot, reach, (path) => addEllipse(path, spot[0], spot[1], rx, ry, angle));
        plan.add(GRAIN.dark, spot, reach, (path) => addEllipse(path, spot[0], spot[1], rx - 24, ry - 22, angle));
        // Layered golden seed grains filling the crib
        for (let k = 0; k < 18; k++) {
            const a = hash(k, 1, seed) * PI2;
            const d = Math.sqrt(hash(k, 2, seed)) * .74;
            const u = d * (rx - 60) * Math.cos(a), v = d * (ry - 52) * Math.sin(a);
            const gA = angle + (hash(k, 3, seed) - .5) * PI2;
            grainKernel(plan, own(u, v), gA, 40 + 14 * hash(k, 4, seed), 23 + 7 * hash(k, 5, seed), k % 3);
        }
        discs.push({ x: spot[0], y: spot[1], r: Math.max(rx, ry) + 50 });
    }
    // Scattered spilled grain kernels near the chamber center (clear of E/S tunnel mouths)
    const mid = at(16.2, 25.4);
    for (let k = 0; k < 8; k++) {
        const a = k * PI2 / 8 + .25, d = 140 + 165 * hash(k, 6, 2249);
        const spot: Spot = [mid[0] + d * Math.cos(a), mid[1] + d * Math.sin(a)];
        if (free(spot, 60)) grainKernel(plan, spot, hash(k, 7, 2249) * PI2, 32, 18, k % 3);
    }
    return { x: mid[0], y: mid[1], reach: 2900, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 4: Nursery — warm clay brood-cradle egg racks flanking the west and east sides (N-S path open). */
function nursery(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = at(11, 40);
    plan.add("#ba8b60", center, 440, (path) => addEllipse(path, center[0], center[1], 360, 460));
    const racks: readonly [number, number, number, number][] = [
        [9.7, 40.0, Math.PI / 2, 2261],
        [12.3, 40.0, Math.PI / 2, 2267],
    ];
    for (const [col, row, angle, seed] of racks) {
        const spot = at(col, row);
        if (!free(spot, 195)) continue;
        eggRack(plan, spot, angle, 240, 130, 2, 4, seed, false);
        discs.push({ x: spot[0], y: spot[1], r: 280 });
    }
    return { x: center[0], y: center[1], reach: 2400, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 5: Brood Tunnel — tiered hatchery egg racks framing the hub with partially cracked incubation eggs. */
function broodTunnel(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = at(46, 36.5);
    plan.add("#ba8b60", center, 620, (path) => addEllipse(path, center[0], center[1], 560, 480));
    const racks: readonly [number, number, number, number, number, number][] = [
        [46.8, 35.1, .28, 275, 145, 2271],
        [45.6, 37.9, -.22, 265, 140, 2279],
        [47.7, 37.3, .95, 185, 115, 2285],
    ];
    for (const [col, row, angle, hw, hh, seed] of racks) {
        const spot = at(col, row);
        if (!free(spot, Math.max(hw, hh) * .78)) continue;
        eggRack(plan, spot, angle, hw, hh, 2, hw > 220 ? 5 : 3, seed, true);
        discs.push({ x: spot[0], y: spot[1], r: Math.hypot(hw, hh) + 45 });
    }
    return { x: center[0], y: center[1], reach: 2800, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 6: Soil Depot — sorted excavation earth-ball terraces stacked cleanly inside the northeast chamber. */
function soilDepot(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = at(66, 16);
    plan.add("#b9895e", center, 660, (path) => addEllipse(path, center[0], center[1], 620, 540));
    const mounds: readonly [number, number, number, number][] = [
        [66.9, 14.9, 320, 2291],
        [67.2, 16.9, 300, 2297],
        [64.9, 15.2, 240, 2303],
    ];
    for (const [col, row, r, seed] of mounds) {
        const spot = at(col, row);
        if (!free(spot, r * .88)) continue;
        plan.add(SOIL.line, spot, r + 24, (path) => addLobes(path, circle(spot[0], spot[1], r, seed), 105));
        plan.add(SOIL.dark, spot, r + 14, (path) => addLobes(path, circle(spot[0], spot[1], r - 12, seed), 105));
        const count = r > 260 ? 7 : 5;
        for (let k = 0; k < count; k++) {
            const a = k * PI2 / (count - 1) + .3, d = k === count - 1 ? 0 : r * .48;
            const br = (k === count - 1 ? r * .27 : r * (.2 + .05 * hash(k, 1, seed)));
            soilBall(plan, [spot[0] + d * Math.cos(a), spot[1] + d * Math.sin(a)], br, k % 3);
        }
        discs.push({ x: spot[0], y: spot[1], r: r + 45 });
    }
    return { x: center[0], y: center[1], reach: 2900, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 7: West Fungus Bed — cultivated spongy mycelium beds tucked along the western side. */
function westFungusBed(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    for (const [col, row, sc, seed] of [[10.4, 53.9, .92, 2311], [11.4, 55.6, .84, 2317]] as const) {
        const spot = at(col, row);
        if (!free(spot, 230 * sc)) continue;
        fungusCluster(plan, spot, sc, seed);
        discs.push({ x: spot[0], y: spot[1], r: 270 * sc });
    }
    return { x: at(11.5, 54.5)[0], y: at(11.5, 54.5)[1], reach: 2400, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 8: Great Fungus Garden — grand central mycelium carpet framed by four tiered fungus-cap rosettes in full view. */
function greatFungusGarden(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = at(31, 49.5), [cx, cy] = center;
    // Broad restrained mycelium carpet spanning the chamber core (flat & low-contrast for clear combat)
    plan.add("#6f987a", center, 1340, (path) => addLobes(path, circle(cx, cy, 1260, .2), 230));
    plan.add("#83ab8d", center, 860, (path) => addLobes(path, circle(cx, cy, 800, .8), 175));
    plan.add("#97be9f", center, 1280, (path) => {
        for (let k = 0; k < 8; k++) {
            const a = k * PI2 / 8 + .2;
            addCurve(path, [[cx + 200 * Math.cos(a), cy + 200 * Math.sin(a)], [cx + 640 * Math.cos(a + .14), cy + 640 * Math.sin(a + .14)], [cx + 1080 * Math.cos(a), cy + 1080 * Math.sin(a)]]);
        }
    }, 10);
    // Four grand sculpted fungus clusters framing the chamber clearly inside normal camera view (W / NE / E mouths open)
    const beds: readonly [number, number, number, number][] = [
        [29.5, 48.2, 1.04, 2331],
        [32.4, 48.1, .98, 2337],
        [29.4, 50.9, 1.0, 2343],
        [32.5, 50.8, 1.04, 2349],
    ];
    for (const [col, row, sc, seed] of beds) {
        const spot = at(col, row);
        if (!free(spot, 260 * sc)) continue;
        fungusCluster(plan, spot, sc, seed);
        discs.push({ x: spot[0], y: spot[1], r: 290 * sc });
    }
    // Small flat central spore ring medallion
    plan.add(FUNG.line, center, 145, (path) => addEllipse(path, cx, cy, 130, 130));
    plan.add(FUNG.mid, center, 130, (path) => addEllipse(path, cx, cy, 118, 118));
    plan.add(FUNG.pale, center, 90, (path) => addEllipse(path, cx, cy, 74, 74));
    plan.add(FUNG.dark, center, 44, (path) => addEllipse(path, cx, cy, 34, 34));
    discs.push({ x: cx, y: cy, r: 210 });
    return { x: cx, y: cy, reach: 3400, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 9: Mycelium Chamber — woven ivory mycelium thread-web anchoring three spore-knots inside the chamber. */
function myceliumChamber(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const nodes: readonly [number, number, number][] = [
        [68.9, 36.4, 118],
        [69.1, 38.6, 108],
        [67.0, 36.8, 98],
    ];
    const pts = nodes.map(([c, r, rad]) => ({ spot: at(c, r), rad })).filter(({ spot, rad }) => free(spot, rad + 35));
    if (pts.length >= 2) {
        const anchor = pts[0].spot;
        for (let i = 0; i < pts.length; i++) {
            const a = pts[i].spot, b = pts[(i + 1) % pts.length].spot;
            const mid: Spot = [(a[0] + b[0]) * .5 + 55, (a[1] + b[1]) * .5 - 40];
            plan.add(FUNG.line, anchor, 1600, (path) => addCurve(path, [a, mid, b]), 26);
            plan.add(FUNG.pale, anchor, 1600, (path) => addCurve(path, [a, mid, b]), 12);
        }
    }
    for (let i = 0; i < pts.length; i++) {
        const { spot, rad } = pts[i];
        plan.add(FUNG.line, spot, rad + 22, (path) => addLobes(path, circle(spot[0], spot[1], rad + 10, i), rad * .6));
        plan.add(FUNG.pale, spot, rad + 12, (path) => addLobes(path, circle(spot[0], spot[1], rad, i), rad * .6));
        plan.add(FUNG.light, spot, rad * .65, (path) => addEllipse(path, spot[0], spot[1], rad * .58, rad * .58));
        plan.add(FUNG.dark, spot, rad * .3, (path) => addEllipse(path, spot[0], spot[1], rad * .24, rad * .24));
        discs.push({ x: spot[0], y: spot[1], r: rad + 55 });
    }
    return { x: at(68, 37.5)[0], y: at(68, 37.5)[1], reach: 2900, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 10: Leafcutting Gallery — layered piles of fresh broad cut leaves framing the central chopping mat. */
function leafcuttingGallery(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const piles: readonly [number, number, number, number][] = [
        [22.1, 66.6, .22, 2371],
        [20.2, 69.2, -.35, 2379],
        [22.8, 69.1, .55, 2387],
    ];
    for (const [col, row, baseA, seed] of piles) {
        const spot = at(col, row);
        if (!free(spot, 240)) continue;
        // Subtle mulch base under the leaf stack
        plan.add(FUNG.dark, spot, 270, (path) => addPebble(path, spot[0], spot[1], 235, (i) => hash(i, 1, seed)));
        for (let k = 0; k < 6; k++) {
            const a = baseA + k * 1.05 + (hash(k, 2, seed) - .5) * .4;
            const d = k === 5 ? 0 : 75 + 48 * hash(k, 3, seed);
            const p: Spot = [spot[0] + d * Math.cos(a), spot[1] + d * Math.sin(a)];
            cutLeaf(plan, p, a + .55, 165 + 45 * hash(k, 4, seed), 78 + 20 * hash(k, 5, seed), k % 3, k % 2 === 0);
        }
        discs.push({ x: spot[0], y: spot[1], r: 290 });
    }
    // Flat trimmed-leaf chopping mat in the chamber center with small clipped leaf crescents
    const mid = at(21.5, 68.0);
    plan.add("#6f9678", mid, 360, (path) => addEllipse(path, mid[0], mid[1], 310, 260, .15));
    for (let k = 0; k < 4; k++) {
        const a = k * 1.55 + .4;
        const p: Spot = [mid[0] + 135 * Math.cos(a), mid[1] + 115 * Math.sin(a)];
        if (free(p, 75)) cutLeaf(plan, p, a + .9, 98, 46, k % 3, true);
    }
    discs.push({ x: mid[0], y: mid[1], r: 330 });
    return { x: mid[0], y: mid[1], reach: 2900, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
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

/** 11: Royal Antechamber — hexagonal amber procession medallion pointing south to Queen's Hall + wax urns. */
function royalAntechamber(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = at(50, 51), [cx, cy] = center;
    plan.add(ROYAL.line, center, 620, (path) => addPolygon(path, cx, cy, 6, 0, 580), 14);
    plan.add(ROYAL.mid, center, 580, (path) => addPolygon(path, cx, cy, 6, 0, 566));
    plan.add(ROYAL.light, center, 440, (path) => addPolygon(path, cx, cy, 6, 0, 420));
    floorChevron(plan, [cx - 35, cy + 250], 1.82, 78, ROYAL.wax, ROYAL.line);
    floorChevron(plan, [cx - 95, cy + 430], 1.82, 64, ROYAL.dark, ROYAL.line);
    discs.push({ x: cx, y: cy, r: 620 });
    for (const [col, row, r] of [[51.8, 51.8, 84], [51.9, 50.3, 68], [48.5, 49.9, 76]] as const) {
        const spot = at(col, row);
        if (!free(spot, r + 40)) continue;
        amberUrn(plan, spot, r);
        discs.push({ x: spot[0], y: spot[1], r: r + 50 });
    }
    return { x: cx, y: cy, reach: 2800, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 12: Royal Guardhouse — hexagonal muster pad pointing SW to Queen's Hall + flanking chitin shield racks. */
function royalGuardhouse(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center = at(64.5, 60), [cx, cy] = center;
    plan.add(ROYAL.dark, center, 620, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 560), 14);
    plan.add(ROYAL.mid, center, 550, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 546));
    plan.add(ROYAL.light, center, 360, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 340));
    floorChevron(plan, [cx - 260, cy + 160], 2.55, 76, ROYAL.wax, ROYAL.line);
    discs.push({ x: cx, y: cy, r: 600 });
    // Chitin shield plates racked neatly along the NW and E edges
    for (const [col, row, a] of [[63.0, 58.8, -.65], [63.8, 58.3, -.45], [66.1, 59.6, 1.5], [65.9, 60.8, 1.7]] as const) {
        const spot = at(col, row);
        if (!free(spot, 100)) continue;
        const own = frame(spot, a);
        plan.add(ROYAL.line, spot, 105, quad(own, -76, -42, 76, 42));
        plan.add(ROYAL.wax, spot, 95, quad(own, -64, -30, 64, 30));
        plan.add(ROYAL.amber, spot, 60, (path) => addPolygon(path, spot[0], spot[1], 4, a, 24));
        discs.push({ x: spot[0], y: spot[1], r: 120 });
    }
    return { x: cx, y: cy, reach: 2800, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 13: Spore Vault (Ultra dead end) — giant deep-jade golden-spotted spore bulbs against the west curve. */
function sporeVault(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const back = at(6.3, 70.5);
    // Concentric dusted spore rings on the vault floor
    plan.add("#6d9678", back, 760, (path) => addEllipse(path, back[0] + 120, back[1], 640, 540));
    plan.add("#8bb393", back, 560, (path) => addEllipse(path, back[0] + 90, back[1], 450, 390));
    const bulbs: readonly [number, number, number][] = [
        [6.1, 70.5, 165],
        [6.8, 69.2, 115],
        [6.9, 71.8, 120],
    ];
    for (let i = 0; i < bulbs.length; i++) {
        const [c, r, rad] = bulbs[i], spot = at(c, r);
        if (!free(spot, rad + 35)) continue;
        plan.add(FUNG.line, spot, rad + 20, (path) => addLobes(path, circle(spot[0], spot[1], rad + 12, i), rad * .58));
        plan.add(i === 0 ? FUNG.deep : FUNG.dark, spot, rad + 10, (path) => addLobes(path, circle(spot[0], spot[1], rad, i), rad * .58));
        plan.add(FUNG.mid, spot, rad * .72, (path) => addEllipse(path, spot[0], spot[1], rad * .66, rad * .66));
        plan.add(FUNG.spore, spot, rad * .6, (path) => {
            addEllipse(path, spot[0], spot[1], rad * .24, rad * .24);
            for (let k = 0; k < 5; k++) {
                const a = i + k * PI2 / 5;
                addEllipse(path, spot[0] + rad * .48 * Math.cos(a), spot[1] + rad * .48 * Math.sin(a), rad * .13, rad * .13);
            }
        });
        discs.push({ x: spot[0], y: spot[1], r: rad + 60 });
    }
    return { x: at(7.5, 70.5)[0], y: at(7.5, 70.5)[1], reach: 2000, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 14: Amber Cell (Ultra dead end) — faceted crystallized royal amber-honey cluster in the SE pocket. */
function amberCell(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const spot = at(72.6, 73.1), [cx, cy] = spot;
    plan.add(ROYAL.mid, spot, 660, (path) => addPolygon(path, cx - 80, cy - 80, 6, .2, 600));
    plan.add(ROYAL.dark, spot, 490, (path) => addPolygon(path, cx - 30, cy - 30, 6, .2, 440));
    const shards: readonly [number, number, number, number][] = [
        [72.6, 73.1, 165, .2],
        [71.6, 73.5, 108, .7],
        [73.1, 72.1, 112, -.3],
        [71.8, 72.3, 86, 1.1],
    ];
    for (const [c, r, rad, a] of shards) {
        const p = at(c, r);
        if (!free(p, rad + 30)) continue;
        plan.add(ROYAL.line, p, rad + 18, (path) => addPolygon(path, p[0], p[1], 6, a, rad + 12));
        plan.add(ROYAL.amberDeep, p, rad + 6, (path) => addPolygon(path, p[0], p[1], 6, a, rad));
        plan.add(ROYAL.amber, p, rad * .8, (path) => addPolygon(path, p[0] - rad * .08, p[1] - rad * .08, 6, a, rad * .72));
        plan.add(ROYAL.pale, p, rad * .42, (path) => addPolygon(path, p[0] - rad * .18, p[1] - rad * .18, 6, a, rad * .32));
        discs.push({ x: p[0], y: p[1], r: rad + 55 });
    }
    return { x: at(72, 72.5)[0], y: at(72, 72.5)[1], reach: 2000, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** 15: Queen's Hall — grand hexagonal Royal Dais centered on the Boss, ringed by perimeter royal brood alcoves. */
function queensHall(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const center: Spot = [map.boss.x, map.boss.y], [cx, cy] = center;

    // Stepped hexagonal Royal Dais (kept restrained & flat so red Queen warnings always stand out sharply)
    plan.add(ROYAL.line, center, 1180, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 1140), 16);
    plan.add(ROYAL.mid, center, 1140, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 1132));
    plan.add(ROYAL.dark, center, 860, (path) => addPolygon(path, cx, cy, 6, 0, 825), 14);
    plan.add(ROYAL.light, center, 830, (path) => addPolygon(path, cx, cy, 6, 0, 818));

    // Six radial wax ribs & corner royal-cell hex medallions around the dais terrace
    plan.add(ROYAL.wax, center, 1100, (path) => {
        for (let k = 0; k < 6; k++) {
            const a = k * PI2 / 6 + Math.PI / 6;
            addLine(path, [[cx + 460 * Math.cos(a), cy + 460 * Math.sin(a)], [cx + 1050 * Math.cos(a), cy + 1050 * Math.sin(a)]]);
        }
    }, 14);
    for (let k = 0; k < 6; k++) {
        const a = k * PI2 / 6;
        const m: Spot = [cx + 680 * Math.cos(a), cy + 680 * Math.sin(a)];
        plan.add(ROYAL.line, m, 130, (path) => addPolygon(path, m[0], m[1], 6, a, 114));
        plan.add(ROYAL.amberDeep, m, 115, (path) => addPolygon(path, m[0], m[1], 6, a, 102));
        plan.add(ROYAL.amber, m, 85, (path) => addPolygon(path, m[0], m[1], 6, a, 70));
    }

    // Inner Royal Throne Pad & stylized original ant-crown crest
    plan.add(ROYAL.line, center, 490, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 465));
    plan.add(ROYAL.wax, center, 465, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 452));
    plan.add(ROYAL.mid, center, 420, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 405));
    plan.add(ROYAL.pale, center, 260, (path) => {
        // Stylized three-prong royal crest with antennae arcs (flat & original)
        const own = frame(center, 0);
        closed([own(-165, 95), own(-195, -55), own(-85, 18), own(0, -130), own(85, 18), own(195, -55), own(165, 95)])(path);
        quad(own, -165, 118, 165, 155)(path);
        for (const s of [-1, 1]) addEllipse(path, ...own(s * 195, -92), 26, 26);
        addEllipse(path, ...own(0, -170), 30, 30);
    });
    plan.add(ROYAL.line, center, 270, (path) => {
        const own = frame(center, 0);
        closed([own(-165, 95), own(-195, -55), own(-85, 18), own(0, -130), own(85, 18), own(195, -55), own(165, 95)])(path);
        quad(own, -165, 118, 165, 155)(path);
    }, 10);
    discs.push({ x: cx, y: cy, r: 1220 });

    // Subtle outer arena perimeter ring + royal egg-cradle alcoves tucked along the far wall (skipping W / N / E doors)
    plan.add(ROYAL.mid, center, 2740, (path) => addEllipse(path, cx, cy, 2700, 2700), 16);
    const doorAngles = [Math.PI, -1.25, 0];
    for (let k = 0; k < 12; k++) {
        const a = k * PI2 / 12 + .26;
        if (doorAngles.some((da) => Math.abs(Math.atan2(Math.sin(a - da), Math.cos(a - da))) < .36)) continue;
        const spot: Spot = [cx + 3080 * Math.cos(a), cy + 3080 * Math.sin(a)];
        if (!free(spot, 210)) continue;
        eggRack(plan, spot, a + Math.PI / 2, 185, 102, 1, 3, 2401 + k * 7, false);
        discs.push({ x: spot[0], y: spot[1], r: 240 });
    }
    // Flanking amber urns framing each of the three hall doorway mouths (clear of corridor centerlines)
    for (const [col, row, a] of [[36.0, 68.5, 0], [44.2, 62.6, Math.PI / 2], [48.0, 68.5, Math.PI]] as const) {
        const own = frame(at(col, row), a);
        for (const side of [-1, 1]) {
            const p = own(140, side * 480);
            if (!free(p, 110)) continue;
            amberUrn(plan, p, 72);
            discs.push({ x: p[0], y: p[1], r: 115 });
        }
    }
    return { x: cx, y: cy, reach: 4400, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

export const ANTHILL_LANDMARKS: LandmarkMakers = {
    "Entry Mound": (_m, at, map) => entryMound(at, map),
    "Refuse Pit": (_m, at, map) => refusePit(at, map),
    "Guard Gallery": (_m, at, map) => guardGallery(at, map),
    "Granary": (_m, at, map) => granary(at, map),
    "Nursery": (_m, at, map) => nursery(at, map),
    "Brood Tunnel": (_m, at, map) => broodTunnel(at, map),
    "Soil Depot": (_m, at, map) => soilDepot(at, map),
    "West Fungus Bed": (_m, at, map) => westFungusBed(at, map),
    "Great Fungus Garden": (_m, at, map) => greatFungusGarden(at, map),
    "Mycelium Chamber": (_m, at, map) => myceliumChamber(at, map),
    "Leafcutting Gallery": (_m, at, map) => leafcuttingGallery(at, map),
    "Royal Antechamber": (_m, at, map) => royalAntechamber(at, map),
    "Royal Guardhouse": (_m, at, map) => royalGuardhouse(at, map),
    "Spore Vault": (_m, at, map) => sporeVault(at, map),
    "Amber Cell": (_m, at, map) => amberCell(at, map),
    "Queen's Hall": (_m, at, map) => queensHall(at, map),
};
