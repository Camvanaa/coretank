import { textPlaces } from "../../../shared/src/story";
import type { Point } from "../../../shared/src/wallOutline";
import { hash, noise } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { dressing, seedOf, type Prop } from "./dressing";
import { addCurve, addEllipse, addLine, addLoop, addPolygon, addSplinter, Region, type WorldRect } from "./groundShapes";
import { along, bent, blob, CELL, closed, frame, inBoxes, inDiscs, lane, nearTo, onGround, parts, PI2, Plan, type At, type Box, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";
import { floorGrate, looseBlocks, looseNuts } from "./ruinsLandmarks";
import { LINE_WIDTH } from "./wallLooks";
import { missingSlab } from "./wastesLandmarks";

// First Forge landmarks: pouring gate, cooled mold racks, gantry rails, twelve master molds, pouring bridge,
// slag carts, ignition troughs, overflow sump, crucible petals, broken ring and cracked Boss furnace core.
// Every ground mark uses muted flat kiln/iron/bronze tones so red warnings, orange slag trails and yellow locks pop.

const KILN = { pale: "#938880", light: "#877c74", mid: "#70665f", dark: "#5c534d", deep: "#453d38" };
const IRON = { pale: "#7c726c", light: "#665d58", mid: "#514945", dark: "#3e3734", deep: "#2e2826" };
const SLAG = { light: "#7a5646", mid: "#664638", dark: "#51372c", deep: "#3c2820" };
const CORE = { pale: "#b79b73", light: "#9f845e", mid: "#886f4d", dark: "#6c573b", deep: "#4e3e29" };

const quad = (own: (u: number, v: number) => Spot, l: number, t: number, r: number, b: number) =>
    closed([own(l, t), own(r, t), own(r, b), own(l, b)]);

/** Clips wall-top structures strictly inside the dark wall outline. */
function onWalls({ walls }: ZoneMap): (ctx: CanvasRenderingContext2D, area: WorldRect, paint: () => void) => void {
    const region = new Region(walls, LINE_WIDTH);
    return (ctx, area, paint) => {
        const part = region.innerPart(area);
        if (!part) return;
        ctx.save();
        if (!part.full) ctx.clip(part.path);
        paint();
        ctx.restore();
    };
}

const NEW_TEXTS: readonly Spot[] = [
    [48.5, 87.5], [16.5, 65.5], [58.5, 63.5], [39.5, 81.5],
    [24.5, 26.5], [82.5, 66.5], [66.5, 26.5], [12.5, 7.5],
];

/** Keeps landmark details clear of all eight First Forge story text points (both current and reworked). */
function textGuard(map: ZoneMap): (spot: Spot, pad?: number) => boolean {
    const pts: Spot[] = [
        ...textPlaces("firstforge", map.width).map((p): Spot => [p.x, p.y]),
        ...NEW_TEXTS.map(([c, r]) => map.fromPlan(c, r)),
    ];
    return ([x, y], pad = 260) => pts.every(([px, py]) => (px - x) ** 2 + (py - y) ** 2 >= pad * pad);
}

/** Keeps landmark details clear of all checkpoints and the entrance lamp. */
function checkpointGuard(map: ZoneMap): (spot: Spot, pad?: number) => boolean {
    return ([x, y], pad = 390) => map.checkpoints.every((cp) => (cp.x - x) ** 2 + (cp.y - y) ** 2 >= pad * pad);
}

/** Isolated wall islands (molds or boulders) standing free within `reach` of `(x, y)`. */
function freeWalls(x: number, y: number, reach: number, { walls }: ZoneMap): { x: number; y: number; hw: number; hh: number; r: number }[] {
    return walls.loops.flatMap((loop) => {
        const xs = loop.map((p) => p.x), ys = loop.map((p) => p.y);
        const l = Math.min(...xs), t = Math.min(...ys), hw = (Math.max(...xs) - l) / 2, hh = (Math.max(...ys) - t) / 2;
        const cx = l + hw, cy = t + hh, r = Math.max(hw, hh);
        return r < 3.6 * CELL && Math.hypot(cx - x, cy - y) < reach ? [{ x: cx, y: cy, hw, hh, r }] : [];
    });
}

/** Center and radius of the molten pool nearest to `(x, y)`, derived from non-wall shore loops. */
function nearestPool(x: number, y: number, { walls, shores }: ZoneMap): { x: number; y: number; r: number } | null {
    let best: { x: number; y: number; r: number } | null = null, closest = Infinity;
    for (const loop of shores.loops) {
        if (!loop.length || walls.near(loop[0].x, loop[0].y, 2)) continue;
        const xs = loop.map((p) => p.x), ys = loop.map((p) => p.y);
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
        const d = Math.hypot(cx - x, cy - y);
        if (d >= closest) continue;
        closest = d;
        best = { x: cx, y: cy, r: Math.max(...loop.map((p) => Math.hypot(p.x - cx, p.y - cy))) };
    }
    return best;
}

/** A flat half-finished dark-iron tank hull resting on the foundry floor. */
function halfHull(plan: Plan, spot: Spot, angle: number, r: number, kind: number): void {
    const own = frame(spot, angle), reach = r * 1.45;
    // Recessed casting pallet beneath the half-shell
    plan.add(KILN.dark, spot, reach, quad(own, -r * 1.15, -r * .95, r * 1.15, r * .95));
    plan.add(KILN.mid, spot, reach, quad(own, -r * 1.02, -r * .82, r * 1.02, r * .82));
    // Half-cast iron ring / turret shell split along the casting seam
    const [x, y] = spot;
    plan.add(IRON.deep, spot, reach, (path) => {
        path.arc(x, y, r * .76, angle - 1.35, angle + 1.35);
        path.arc(x, y, r * .44, angle + 1.35, angle - 1.35, true);
        path.closePath();
    });
    plan.add(IRON.light, spot, reach, (path) => {
        path.arc(x, y, r * .68, angle - 1.24, angle + 1.24);
        path.arc(x, y, r * .5, angle + 1.24, angle - 1.24, true);
        path.closePath();
    });
    // Stub barrel blank protruding from the outer shell rim
    if (kind % 2 === 0) {
        plan.add(IRON.deep, own(r * .78, 0), r * .6, quad(own, r * .52, -r * .22, r * 1.08, r * .22));
        plan.add(IRON.pale, own(r * .78, 0), r * .5, quad(own, r * .58, -r * .13, r * .98, r * .13));
    } else {
        plan.add(IRON.mid, spot, r, (path) => addPolygon(path, x, y, 6, angle, r * .34));
    }
}

/** A flat rectangular iron casting mold flask inlaid into the floor, showing a recessed part cavity. */
function moldFlask(plan: Plan, spot: Spot, angle: number, hw: number, hh: number, cavity: number): void {
    const own = frame(spot, angle), reach = Math.hypot(hw, hh) + 35;
    plan.add(IRON.deep, spot, reach, quad(own, -hw, -hh, hw, hh));
    plan.add(IRON.mid, spot, reach, quad(own, -hw + 14, -hh + 14, hw - 14, hh - 14));
    plan.add(KILN.deep, spot, reach, quad(own, -hw + 34, -hh + 30, hw - 34, hh - 30));
    // Recessed mold cavity silhouette (tank core, twin barrel or octagonal turret)
    if (cavity % 3 === 0) {
        plan.add(KILN.dark, spot, reach, (path) => addEllipse(path, ...own(-hw * .15, 0), hh * .5, hh * .5));
        plan.add(KILN.dark, spot, reach, quad(own, hw * .1, -hh * .2, hw * .62, hh * .2));
    } else if (cavity % 3 === 1) {
        plan.add(KILN.dark, spot, reach, (path) => addPolygon(path, ...spot, 6, angle, hh * .54));
        plan.add(IRON.mid, spot, reach, (path) => addEllipse(path, ...spot, hh * .22, hh * .22));
    } else {
        for (const v of [-hh * .26, hh * .26]) plan.add(KILN.dark, spot, reach, quad(own, -hw * .54, v - 14, hw * .54, v + 14));
    }
    // Corner alignment lugs & pin bolts
    plan.add(IRON.pale, spot, reach, (path) => {
        for (const u of [-hw + 20, hw - 20]) for (const v of [-hh + 20, hh - 20]) addEllipse(path, ...own(u, v), 8, 8);
    });
}

/** A heavy flat foundry casting bench with recessed pouring drain channels. */
function castingTable(plan: Plan, spot: Spot, angle: number, hw: number, hh: number): void {
    const own = frame(spot, angle), reach = Math.hypot(hw, hh) + 40;
    plan.add(IRON.deep, spot, reach, quad(own, -hw, -hh, hw, hh));
    plan.add(SLAG.dark, spot, reach, quad(own, -hw + 16, -hh + 16, hw - 16, hh - 16));
    plan.add(IRON.mid, spot, reach, quad(own, -hw + 30, -hh + 28, hw - 30, hh - 28));
    // Recessed T-slots & clamp brackets along the casting bed
    plan.add(IRON.deep, spot, reach, (path) => {
        for (const v of [-hh * .42, 0, hh * .42]) addLine(path, [own(-hw + 52, v), own(hw - 52, v)]);
        for (const u of [-hw * .55, hw * .55]) addLine(path, [own(u, -hh + 44), own(u, hh - 44)]);
    }, 12);
    plan.add(IRON.pale, spot, reach, (path) => {
        for (const u of [-hw + 24, hw - 24]) for (const v of [-hh + 24, hh - 24]) addEllipse(path, ...own(u, v), 9, 9);
    });
}

/** Paired flat iron gantry or slag-cart rails along a smooth path with regular cross-sleepers. */
function ironTrack(plan: Plan, pts: readonly Point[], sep: number, railW: number, tieSpan: number, tieStep: number, tieColor: string): void {
    if (pts.length < 3) return;
    const coords: Spot[] = pts.map((p) => [p.x, p.y]);
    const mid = coords[coords.length >> 1];
    const reach = Math.max(...coords.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + sep + 140;
    // Cross sleepers
    plan.add(tieColor, mid, reach, (path) => {
        for (let i = 1; i < coords.length - 1; i += tieStep) {
            const a = coords[i - 1], b = coords[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            const nx = (b[1] - a[1]) / len, ny = (a[0] - b[0]) / len;
            addLine(path, [[coords[i][0] - nx * tieSpan, coords[i][1] - ny * tieSpan], [coords[i][0] + nx * tieSpan, coords[i][1] + ny * tieSpan]]);
        }
    }, Math.max(14, railW * 1.1));
    // Twin rails (dark base + lighter iron crown)
    for (const side of [-sep, sep]) {
        const shifted: Spot[] = coords.map((p, i) => {
            const a = coords[Math.max(0, i - 1)], b = coords[Math.min(coords.length - 1, i + 1)];
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            return [p[0] + (b[1] - a[1]) / len * side, p[1] - (b[0] - a[0]) / len * side];
        });
        plan.add(IRON.deep, mid, reach, (path) => addCurve(path, shifted), railW + 10);
        plan.add(IRON.pale, mid, reach, (path) => addCurve(path, shifted), Math.max(6, railW - 6));
    }
}

/** A cast-iron channel laid in sections on ground it has scorched, with an uneven crust of cold slag in it. Some sections have sunk in. */
function trough(plan: Plan, line: readonly Point[], seed: number): void {
    const spots = line.map(({ x, y }): Spot => [x, y]), mid = spots[spots.length >> 1], last = line.length - 1;
    const reach = Math.max(...spots.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + 260;
    const uneven = (half: number, by: number, n: number) => (path: Path2D): void =>
        addLoop(path, lane(line, (p, i) => half * Math.min(1, (Math.min(i, last - i) + 1) / 5) * (1 + by * noise(p.x, p.y, 460, seed + n))));
    plan.add(SLAG.mid, mid, reach, uneven(150, .45, 0));
    const sections: Spot[][] = [];
    for (let from = 0, k = 0; from < last; from += 8, k++) {
        const section = spots.slice(from, from + 9);
        if (section.length > 2 && (!k || last < 16 || hash(k, seed, 2122) > .16)) sections.push(section);
    }
    for (const [color, width] of [[SLAG.dark, 132], [IRON.light, 112], [SLAG.dark, 72]] as const) {
        for (const section of sections) plan.add(color, section[section.length >> 1], 640, (path) => addCurve(path, section), width);
    }
    plan.add(SLAG.deep, mid, reach, uneven(21, .8, 1));
    for (const section of sections) {
        // Grate bars over the middle of a section, a flange where it meets the next
        const bar = (i: number, half: number) => (path: Path2D): void => {
            const a = section[Math.max(0, i - 1)], b = section[Math.min(section.length - 1, i + 1)], own = frame(section[i], Math.atan2(b[1] - a[1], b[0] - a[0]));
            addLine(path, [own(0, -half), own(0, half)]);
        };
        plan.add(IRON.light, section[section.length >> 1], 400, (path) => { for (let i = 3; i < Math.min(6, section.length); i++) bar(i, 38)(path); }, 15);
        plan.add(IRON.mid, section[0], 90, bar(0, 64), 24);
    }
}

/** Slag tipped out and gone cold, in three layers. */
function slagHeap(plan: Plan, spot: Spot, r: number, seed: number, [low, middle, high]: readonly [string, string, string]): void {
    const turn = hash(seed, 1, 2111) * PI2;
    plan.add(low, spot, r + 20, (path) => addPolygon(path, spot[0], spot[1], 9, turn, (i) => r * (.76 + .32 * hash(seed, i, 2112))));
    plan.add(middle, spot, r, (path) => addPolygon(path, spot[0] - r * .08, spot[1] - r * .05, 8, turn + .4, (i) => r * .72 * (.76 + .34 * hash(seed, i + 12, 2113))));
    plan.add(high, spot, r * .6, (path) => addPolygon(path, spot[0] - r * .16, spot[1] - r * .1, 6, turn + 1, (i) => r * .4 * (.74 + .36 * hash(seed, i + 24, 2114))));
}

/** A riveted slag cart from above, filled with cooled dark clinker. */
function slagCart(plan: Plan, spot: Spot, angle: number): void {
    const own = frame(spot, angle);
    for (const u of [-102, 102]) plan.add(IRON.deep, own(u, 0), 120, quad(own, u - 26, -104, u + 26, 104));
    plan.add(IRON.deep, spot, 220, quad(own, -162, -94, 162, 94));
    plan.add(IRON.mid, spot, 200, quad(own, -146, -80, 146, 80));
    plan.add(SLAG.deep, spot, 175, quad(own, -124, -62, 124, 62));
    plan.add(SLAG.dark, spot, 140, (path) => {
        addPolygon(path, ...own(-42, -6), 6, angle + .3, 52);
        addPolygon(path, ...own(46, 8), 5, angle - .4, 48);
    });
    plan.add(KILN.mid, spot, 90, (path) => addPolygon(path, ...own(6, -12), 5, angle, 32));
}

/** Forge Gate: pouring sluice gate sill across the 6-cell Citadel approach, staging pad and half-cast tank hulls. */
function forgeGate(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const discs: Disc[] = [], used: Box[] = [];
    const [eCol, eRow] = map.map.entrance, ec = eCol + .5, er = eRow + .5;
    const throatCol = 48.0;

    // 6-cell south entry causeway curbs (cols 45..51, rows 89.2..95.4) leading cleanly into the Citadel ash seam
    for (let row = 89.2; row < 95.3; row += 1.2) {
        const end = Math.min(95.4, row + 1.2);
        const mid = at(throatCol, (row + end) * .5);
        if (!free(mid, 140)) continue;
        for (const col of [throatCol - 2.55, throatCol + 2.55]) {
            plan.boxes(IRON.dark, [col - .12, row, col + .12, end]);
            plan.boxes(KILN.light, [col - .05, row + .04, col + .05, end - .04]);
        }
        plan.boxes(KILN.dark, [throatCol - .14, row + .15, throatCol + .14, end - .15]);
    }
    used.push([throatCol - 2.8, 89.0, throatCol + 2.8, 95.6]);

    // Heavy flat pouring sluice-gate sill spanning the 6-cell throat at row 90.0 (south of text [48, 87])
    const sillRow = 90.0;
    const sill = at(throatCol, sillRow);
    if (free(sill, 180) && noText(sill, 320)) {
        plan.boxes(IRON.deep, [throatCol - 2.65, sillRow - .38, throatCol + 2.65, sillRow + .38]);
        plan.boxes(IRON.mid, [throatCol - 2.55, sillRow - .28, throatCol + 2.55, sillRow + .28]);
        for (let dc = -2.25; dc <= 2.25; dc += .5) {
            const col = throatCol + dc;
            plan.boxes(IRON.deep, [col - .12, sillRow - .18, col + .12, sillRow + .18]);
            plan.boxes(CORE.dark, [col - .05, sillRow - .13, col + .05, sillRow + .13]);
        }
        for (const r of [sillRow - .26, sillRow + .26]) plan.boxes(IRON.pale, [throatCol - 2.5, r - .03, throatCol + 2.5, r + .03]);
    }

    // Octagonal gatehouse staging apron framing the entrance lamp
    const entry = at(ec, er), [ex, ey] = entry;
    plan.add(IRON.dark, entry, 780, (path) => addPolygon(path, ex, ey, 8, Math.PI / 8, 760));
    plan.add(KILN.mid, entry, 720, (path) => addPolygon(path, ex, ey, 8, Math.PI / 8, 705));
    plan.add(KILN.light, entry, 590, (path) => addEllipse(path, ex, ey, 570, 570));
    plan.add(IRON.dark, entry, 620, (path) => {
        for (let k = 0; k < 8; k++) {
            const a = k * PI2 / 8;
            addLine(path, [[ex + 430 * Math.cos(a), ey + 430 * Math.sin(a)], [ex + 660 * Math.cos(a), ey + 660 * Math.sin(a)]]);
        }
    }, 14);
    discs.push({ x: ex, y: ey, r: 800 });

    // Half-cast iron tank hulls arranged on staging pallets inside the gate courtyard
    const hulls: readonly [number, number, number, number, number][] = [
        [-4.2, -3.6, .35, 118, 0],
        [-4.8, 2.2, -.42, 116, 1],
        [-2.5, 3.8, 2.15, 114, 2],
        [3.6, -2.8, -1.15, 118, 3],
        [3.4, 1.8, 2.25, 114, 4],
        [0.8, -5.2, .95, 114, 5],
        [-1.8, -5.6, -.65, 112, 0],
        [5.8, -5.0, -.5, 114, 1],
    ];
    for (const [dc, dr, angle, r, kind] of hulls) {
        const spot = at(ec + dc, er + dr);
        if (!free(spot, r + 60) || !noText(spot, 360) || !clearCp(spot, 430)) continue;
        halfHull(plan, spot, angle, r, kind);
        discs.push({ x: spot[0], y: spot[1], r: r + 70 });
    }

    // Twin gate winch-tower housings on the flanking wall shoulders beside the 6-cell throat
    for (const [col, row] of [[throatCol - 5.4, 91.8], [throatCol + 5.4, 91.8]] as const) {
        const spot = at(col, row), own = frame(spot, 0);
        top.add(IRON.deep, spot, 420, quad(own, -320, -280, 320, 280));
        top.add(IRON.mid, spot, 360, quad(own, -270, -230, 270, 230));
        top.add(CORE.dark, spot, 220, (path) => addEllipse(path, ...spot, 165, 165));
        top.add(IRON.deep, spot, 120, (path) => addEllipse(path, ...spot, 78, 78));
    }

    const inBox = inBoxes(at, used), onDiscs = inDiscs(discs);
    const [cx, cy] = at(throatCol, er + 3.0);
    return {
        x: cx, y: cy, reach: 6800,
        covers: (px, py, reach) => inBox(px, py, reach) || onDiscs(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Mold Yard: ordered rows of cooled cast-iron mold flasks around the 6x4 casting block and the Foundry Stone plaza at [16, 65]. */
function moldYard(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const discs: Disc[] = [];

    const block = freeWalls(middle[0], middle[1], 16 * CELL, map)[0];
    const [ic, ir] = block ? map.toPlan(block.x, block.y) : [16.0, 61.0];

    // Open octagonal monument plinth framing the Foundry Stone story stele at [16, 65] -> (16.5, 65.5)
    const stele = at(ic + .5, ir + 4.5), [sx, sy] = stele;
    plan.add(IRON.dark, stele, 540, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 520));
    plan.add(KILN.mid, stele, 480, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 465));
    plan.add(KILN.pale, stele, 360, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 345));
    plan.add(KILN.light, stele, 280, (path) => addEllipse(path, sx, sy, 260, 260));
    discs.push({ x: sx, y: sy, r: 560 });

    // Orderly rows of cooled rectangular casting mold flasks around the central casting block & Foundry Stone plaza
    const flasks: readonly [number, number, number, number][] = [
        [-4.4, -4.4, .02, 0], [-2.2, -4.4, -.03, 1], [0.0, -4.4, .02, 2], [2.2, -4.4, -.02, 3], [4.4, -4.4, .03, 4],
        [-5.2, -1.2, -.02, 5], [-5.2, 1.2, .03, 6],
        [4.8, -1.2, -.02, 7], [7.0, -1.0, .02, 8], [4.8, 1.2, .02, 9], [7.0, 1.4, -.03, 10], [9.4, 1.6, .02, 11],
        [-4.2, 4.2, -.02, 12], [-2.0, 4.4, .03, 13], [3.2, 4.4, -.02, 14], [5.4, 4.4, .02, 15], [7.6, 4.4, -.02, 16], [10.0, 4.4, .03, 17],
        [4.4, 6.4, -.02, 18], [6.6, 6.4, .04, 19], [9.0, 6.2, -.03, 20], [11.4, 5.6, .05, 21],
    ];
    for (const [dc, dr, angle, kind] of flasks) {
        const spot = at(ic + dc, ir + dr);
        if (!free(spot, 190) || !noText(spot, 420) || !clearCp(spot, 440)) continue;
        moldFlask(plan, spot, angle, 150, 98, kind);
        discs.push({ x: spot[0], y: spot[1], r: 210 });
    }

    // Subtle cooling-trench lines running horizontally north and south of the central casting block
    for (const [dr, from, to] of [[-3.1, -4.4, 5.4], [2.9, -4.6, 11.4]] as const) {
        const seg: Spot[] = [];
        const flush = (): void => {
            if (seg.length >= 4) {
                const coords = [...seg], mid = coords[coords.length >> 1];
                const reach = Math.max(...coords.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + 120;
                plan.add(KILN.dark, mid, reach, (path) => addLine(path, coords), 22);
                plan.add(IRON.mid, mid, reach, (path) => addLine(path, coords), 8);
            }
            seg.length = 0;
        };
        for (const p of along([at(ic + from, ir + dr), at(ic + to, ir + dr)], 110)) {
            if (free([p.x, p.y], 130) && noText([p.x, p.y], 380) && clearCp([p.x, p.y], 420)) seg.push([p.x, p.y]);
            else flush();
        }
        flush();
    }

    // Master mold-press cap crowning the 6x4 casting block
    const island = at(ic, ir), own = frame(island, 0);
    const hw = block ? Math.max(400, block.hw - 190) : 1150;
    const hh = block ? Math.max(300, block.hh - 190) : 680;
    const topR = Math.hypot(hw, hh) + 80;
    top.add(IRON.deep, island, topR, quad(own, -hw, -hh, hw, hh));
    top.add(IRON.mid, island, topR, quad(own, -hw + 90, -hh + 80, hw - 90, hh - 80));
    top.add(KILN.dark, island, topR, quad(own, -hw * .58, -hh * .52, hw * .58, hh * .52));
    top.add(IRON.pale, island, topR, (path) => {
        for (const u of [-hw + 140, hw - 140]) for (const v of [-hh + 130, hh - 130]) addEllipse(path, ...own(u, v), 26, 26);
    });

    const [cx, cy] = at(ic + 2.5, ir + 1.0);
    return {
        x: cx, y: cy, reach: 7600,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Cast Hall: slotted pouring tables, sweeping overhead gantry crane tracks and rotary ladle-crane pier. */
function castHall(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const discs: Disc[] = [];

    const pool = nearestPool(middle[0], middle[1], map);
    const [pc, pr] = pool ? map.toPlan(pool.x, pool.y) : [19.0, 26.0];

    // Main curved overhead gantry crane rail path sweeping along the south blade around the molten pool toward North Gate
    const mainTrack = bent(along([
        at(pc + 9.5, pr + 23.0), at(pc + 5.2, pr + 19.2), at(pc + 1.0, pr + 14.2),
        at(pc - 1.6, pr + 8.8), at(pc - 4.4, pr + 3.2), at(pc - 4.6, pr - 2.6),
        at(pc - 0.5, pr - 5.4), at(pc + 5.4, pr - 3.8), at(pc + 11.2, pr - 3.2),
    ], 110), 10);
    const openRun: Point[] = [];
    const flushTrack = (): void => {
        if (openRun.length >= 3) {
            ironTrack(plan, openRun, 92, 16, 132, 3, SLAG.deep);
            for (let i = 0; i < openRun.length; i += 3) discs.push({ x: openRun[i].x, y: openRun[i].y, r: 175 });
        }
        openRun.length = 0;
    };
    for (const p of mainTrack) {
        if (free([p.x, p.y], 140) && noText([p.x, p.y], 320) && clearCp([p.x, p.y], 400)) openRun.push(p);
        else flushTrack();
    }
    flushTrack();

    // Transverse gantry crane carriage cross-bars spanning open floor north & south of the molten pool
    for (const [a, b] of [
        [at(pc - 4.4, pr - 5.2), at(pc + 4.8, pr - 5.2)],
        [at(pc - 4.0, pr + 4.8), at(pc + 5.0, pr + 4.8)],
    ] as const) {
        const seg: Point[] = [];
        const flushBar = (): void => {
            if (seg.length >= 4) {
                ironTrack(plan, seg, 58, 13, 86, 3, SLAG.deep);
                for (let i = 0; i < seg.length; i += 3) discs.push({ x: seg[i].x, y: seg[i].y, r: 140 });
            }
            seg.length = 0;
        };
        for (const p of along([a, b], 100)) {
            if (free([p.x, p.y], 120) && noText([p.x, p.y], 320) && clearCp([p.x, p.y], 400)) seg.push(p);
            else flushBar();
        }
        flushBar();
    }

    // Flat overhead gantry bridge carriage silhouette straddling the northern rail north of the pool
    const carriage = at(pc, pr - 5.2);
    if (free(carriage, 160) && noText(carriage, 320) && clearCp(carriage, 400)) {
        const own = frame(carriage, 0);
        plan.add(IRON.deep, carriage, 240, quad(own, -170, -108, 170, 108));
        plan.add(IRON.mid, carriage, 220, quad(own, -152, -90, 152, 90));
        plan.add(SLAG.dark, carriage, 180, (path) => {
            addLine(path, [own(-138, -76), own(138, 76)]);
            addLine(path, [own(138, -76), own(-138, 76)]);
        }, 16);
        plan.add(CORE.dark, carriage, 90, (path) => addEllipse(path, ...carriage, 58, 58));
        plan.add(IRON.deep, carriage, 50, (path) => addEllipse(path, ...carriage, 24, 24));
        discs.push({ x: carriage[0], y: carriage[1], r: 220 });
    }

    // Slotted heavy iron casting tables flanking the gantry line and molten pool
    const tables: readonly [number, number, number, number, number][] = [
        [6.4, -3.6, -.22, 195, 118],
        [10.8, -2.6, -.08, 195, 116],
        [-5.4, 0.2, 1.52, 172, 106],
        [-4.0, 4.6, .18, 185, 112],
        [5.2, 4.8, -.12, 185, 112],
        [-1.6, 11.4, .28, 188, 114],
        [2.6, 14.2, .45, 192, 116],
        [4.8, 18.8, .55, 190, 114],
        [9.2, 22.4, .42, 182, 110],
    ];
    for (const [dc, dr, angle, hw, hh] of tables) {
        const spot = at(pc + dc, pr + dr);
        if (!free(spot, Math.max(hw, hh) + 45) || !noText(spot, 360) || !clearCp(spot, 440)) continue;
        castingTable(plan, spot, angle, hw, hh);
        discs.push({ x: spot[0], y: spot[1], r: Math.max(hw, hh) + 55 });
    }

    // Cooled iron slag-skimmer beam spanning the interior of the Cast Hall molten pool
    const poolSpot: Spot = pool ? [pool.x, pool.y] : at(pc, pr), ownP = frame(poolSpot, -.32);
    const span = pool ? Math.max(420, pool.r * .62) : 860;
    over.add(IRON.deep, poolSpot, span + 120, quad(ownP, -span, -26, span, 26));
    over.add(IRON.mid, poolSpot, span + 100, quad(ownP, -span + 18, -13, span - 18, 13));
    over.add(IRON.pale, poolSpot, span, (path) => {
        for (const f of [-.64, 0, .64]) quad(ownP, span * f - 15, -28, span * f + 15, 28)(path);
    });

    // Rotary ladle-crane pivot house mounted on the ironcrust blade shoulder southeast of the pool
    const pier = at(pc + 10.0, pr + 8.5), ownI = frame(pier, .45);
    top.add(IRON.deep, pier, 460, (path) => addPolygon(path, pier[0], pier[1], 8, Math.PI / 8, 420));
    top.add(IRON.mid, pier, 400, (path) => addEllipse(path, pier[0], pier[1], 345, 345));
    top.add(SLAG.light, pier, 380, quad(ownI, -290, -38, 310, 38));
    top.add(CORE.dark, pier, 180, (path) => addEllipse(path, pier[0], pier[1], 132, 132));
    top.add(IRON.deep, pier, 90, (path) => addEllipse(path, pier[0], pier[1], 58, 58));

    const [cx, cy] = at(pc + 2.5, pr + 9.5);
    return {
        x: cx, y: cy, reach: 10500,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintOver: (ctx, area) => over.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Prototype Vault: Ultra dead-end archive holding the twelve numbered master core-chassis molds around the central boulder. */
function prototypeVault(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];

    const stone = freeWalls(middle[0], middle[1], 8 * CELL, map)[0];
    const [ic, ir] = stone ? map.toPlan(stone.x, stone.y) : [12.0, 11.0];
    const center = at(ic, ir), [cx, cy] = center;

    // Recessed foundry vault ring floor framing the central boulder (clear of outer walls)
    plan.add(IRON.dark, center, 2750, (path) => addPolygon(path, cx, cy, 12, Math.PI / 12, 2680));
    plan.add(KILN.mid, center, 2640, (path) => addPolygon(path, cx, cy, 12, Math.PI / 12, 2560));
    plan.add(KILN.dark, center, 2260, (path) => addEllipse(path, cx, cy, 2200, 2200), 14);
    plan.add(IRON.dark, center, 1520, (path) => addEllipse(path, cx, cy, 1460, 1460), 12);

    // Twelve distinct master core-chassis mold racks arranged in an open ring around the central boulder
    const sidesOf = [0, 3, 4, 5, 6, 8, 0, 4, 3, 6, 5, 8];
    const startA = 1.48, spanA = PI2 - .92;
    for (let idx = 0; idx < 12; idx++) {
        const a = startA + (idx + .5) / 12 * spanA;
        const r = 4.55;
        const spot = at(ic + r * Math.cos(a), ir + r * Math.sin(a));
        if (!free(spot, 130) || !noText(spot, 360)) continue;
        const own = frame(spot, a + Math.PI / 2), hw = 112, hh = 82;
        plan.add(IRON.deep, spot, 170, quad(own, -hw, -hh, hw, hh));
        plan.add(IRON.mid, spot, 155, quad(own, -hw + 12, -hh + 12, hw - 12, hh - 12));
        plan.add(KILN.deep, spot, 140, quad(own, -hw + 24, -hh + 22, hw - 24, hh - 22));
        const sides = sidesOf[idx], rot = idx * .42;
        plan.add(CORE.mid, spot, 100, (path) => {
            if (sides === 0) addEllipse(path, ...spot, 42, 42);
            else addPolygon(path, ...spot, sides, rot, 46);
        });
        plan.add(IRON.deep, spot, 55, (path) => addEllipse(path, ...spot, 16, 16));
        discs.push({ x: spot[0], y: spot[1], r: 170 });
    }

    // Feeder walkway rails through the southeast vault throat toward Cast Hall
    const neck: Point[] = [];
    for (const p of bent(along([at(ic + 2.6, ir + 4.4), at(ic + 4.4, ir + 6.8), at(ic + 6.2, ir + 9.0)], 110), 6)) {
        if (free([p.x, p.y], 110) && noText([p.x, p.y], 320)) neck.push(p);
    }
    if (neck.length >= 3) ironTrack(plan, neck, 68, 12, 96, 2, IRON.dark);

    // Master index cap on top of the central boulder
    top.add(IRON.deep, center, 680, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 620));
    top.add(IRON.mid, center, 560, (path) => addEllipse(path, cx, cy, 500, 500));
    top.add(CORE.dark, center, 340, (path) => addPolygon(path, cx, cy, 6, 0, 290));
    top.add(IRON.deep, center, 140, (path) => addEllipse(path, cx, cy, 110, 110));

    discs.push({ x: cx, y: cy, r: 2720 });
    return {
        x: cx, y: cy, reach: 5800,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** North Gate: monumental bronze pouring bridge causeway into Boss Arena and twin gate-valve wheels atop the 6x4 mold block. */
function northGate(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), clearCp = checkpointGuard(map), discs: Disc[] = [];

    const block = freeWalls(middle[0], middle[1], 18 * CELL, map)[0];
    const [ic, ir] = block ? map.toPlan(block.x, block.y) : [51.0, 11.0];

    // Monumental twelve-sided bronze threshold deck framing the 6x4 mold block (clear of checkpoint [51, 16])
    const plaza = at(ic, ir), [px, py] = plaza;
    plan.add(CORE.deep, plaza, 2460, (path) => addPolygon(path, px, py, 12, Math.PI / 12, 2420));
    plan.add(CORE.dark, plaza, 2360, (path) => addPolygon(path, px, py, 12, Math.PI / 12, 2320));
    plan.add(CORE.mid, plaza, 2140, (path) => addEllipse(path, px, py, 2080, 2080));
    plan.arch(CORE.light, [ic, ir], 1680, 2040, parts(16, .03).filter((_, k) => k % 2 === 0));
    plan.add(IRON.dark, plaza, 1680, (path) => addEllipse(path, px, py, 1640, 1640), 22);
    discs.push({ x: px, y: py, r: 2480 });

    // Curved Grand Pouring Bridge (浇桥) sweeping down the northwest blade from North Gate into Boss Arena
    const bridgePts = bent(along([
        at(ic - 4.8, ir + 5.6), at(ic - 11.0, ir + 8.6), at(ic - 14.6, ir + 13.6),
        at(ic - 16.0, ir + 19.6), at(ic - 13.8, ir + 25.0),
    ], 420), 6);
    for (let i = 0; i < bridgePts.length - 1; i++) {
        const a = bridgePts[i], b = bridgePts[i + 1];
        const mx = (a.x + b.x) * .5, my = (a.y + b.y) * .5, segLen = Math.hypot(b.x - a.x, b.y - a.y);
        if (segLen < 60 || !free([mx, my], 210) || !clearCp([mx, my], 460)) continue;
        const ang = Math.atan2(b.y - a.y, b.x - a.x), own = frame([mx, my], ang), hl = segLen * .54, reach = Math.hypot(hl, 1080) + 40;
        plan.add(CORE.deep, [mx, my], reach, quad(own, -hl, -1020, hl, 1020));
        plan.add(CORE.dark, [mx, my], reach, quad(own, -hl, -940, hl, 940));
        for (const side of [-1, 1]) {
            const v = side * 760;
            plan.add(CORE.deep, [mx, my], reach, quad(own, -hl + 15, v - 82, hl - 15, v + 82));
            plan.add("#564132", [mx, my], reach, quad(own, -hl + 25, v - 46, hl - 25, v + 46));
        }
        plan.add(CORE.mid, [mx, my], reach, quad(own, -hl + 12, -560, hl - 12, 560));
        plan.add(CORE.light, [mx, my], reach, quad(own, -hl + 40, -500, hl - 40, 500));
        plan.add(CORE.deep, [mx, my], reach, quad(own, -hl - 18, -560, -hl + 22, 560));
        for (const v of [-380, 380]) plan.add(CORE.deep, own(0, v), 40, (path) => addEllipse(path, ...own(0, v), 16, 16));
        discs.push({ x: mx, y: my, r: 1080 });
    }
    // Bridgehead abutment anchor plates at north and south ends of the pouring bridge
    for (const [p, q] of [[bridgePts[0], bridgePts[1]], [bridgePts[bridgePts.length - 1], bridgePts[bridgePts.length - 2]]] as const) {
        if (!p || !q || !free([p.x, p.y], 180)) continue;
        const own = frame([p.x, p.y], Math.atan2(q.y - p.y, q.x - p.x));
        plan.add(IRON.deep, [p.x, p.y], 1180, quad(own, -150, -1120, 150, 1120));
        plan.add(CORE.mid, [p.x, p.y], 1120, quad(own, -95, -1040, 95, 1040));
    }

    // Twin cast-bronze sluice-valve wheel housings crowning the 6x4 mold block
    for (const dc of [-1.35, 1.35]) {
        const spot = at(ic + dc, ir);
        top.add(CORE.deep, spot, 440, (path) => addPolygon(path, spot[0], spot[1], 8, Math.PI / 8, 410));
        top.add(CORE.mid, spot, 360, (path) => addEllipse(path, spot[0], spot[1], 325, 325));
        top.add(IRON.dark, spot, 290, (path) => {
            for (let k = 0; k < 6; k++) {
                const a = k * PI2 / 6;
                addLine(path, [[spot[0], spot[1]], [spot[0] + 255 * Math.cos(a), spot[1] + 255 * Math.sin(a)]]);
            }
        }, 26);
        top.add(CORE.pale, spot, 125, (path) => addEllipse(path, spot[0], spot[1], 96, 96));
        top.add(IRON.deep, spot, 65, (path) => addEllipse(path, spot[0], spot[1], 44, 44));
    }

    const [cx, cy] = at(ic - 7.0, ir + 11.0);
    return {
        x: cx, y: cy, reach: 9600,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Slag Run: narrow-gauge slag-cart rail line, riveted slag carts, cooled clinker heaps, dry slag basin and chute pier. */
function slagRun(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const discs: Disc[] = [];
    const [mc, mr] = map.toPlan(middle[0], middle[1]);

    // Narrow-gauge slag haul rail running from Forge Gate through Slag Run toward Ember Duct
    const railPts = bent(along([
        at(mc - 8.6, mr + 9.4), at(mc - 4.2, mr + 5.6), at(mc - 1.6, mr + 3.4),
        at(mc + 3.6, mr + .4), at(mc + 7.8, mr + 2.8),
    ], 110), 10);
    const seg: Point[] = [];
    const flush = (): void => {
        if (seg.length >= 3) {
            ironTrack(plan, seg, 64, 13, 98, 2, KILN.deep);
            for (let i = 0; i < seg.length; i += 3) discs.push({ x: seg[i].x, y: seg[i].y, r: 140 });
        }
        seg.length = 0;
    };
    for (const p of railPts) {
        if (free([p.x, p.y], 125) && noText([p.x, p.y], 340) && clearCp([p.x, p.y], 420)) seg.push(p);
        else flush();
    }
    flush();

    // Flat cooled sunken slag basin beside text [58, 63] (walkable matte crust, never glowing liquid)
    const basin = at(mc + 1.5, mr - 3.6);
    if (free(basin, 610) && noText(basin, 760) && clearCp(basin, 780)) {
        const [bx, by] = basin, ownB = frame(basin, -.18);
        plan.add(IRON.deep, basin, 590, (path) => addPolygon(path, bx, by, 8, Math.PI / 8, 575));
        plan.add(IRON.mid, basin, 535, (path) => addPolygon(path, bx, by, 8, Math.PI / 8, 515));
        plan.add(SLAG.deep, basin, 455, (path) => addEllipse(path, bx, by, 440, 440));
        plan.add(SLAG.dark, basin, 360, (path) => addPolygon(path, bx, by, 9, .3, (i) => 310 + 36 * hash(i, 3, 2118)));
        // Cooled iron slag-rake bar spanning the sunken basin
        plan.add(IRON.deep, basin, 440, quad(ownB, -390, -20, 390, 20));
        plan.add(IRON.mid, basin, 420, quad(ownB, -370, -10, 370, 10));
        for (const u of [-220, 0, 220]) plan.add(IRON.pale, ownB(u, 0), 50, quad(ownB, u - 12, -22, u + 12, 22));
        discs.push({ x: bx, y: by, r: 620 });
    }

    // Flat top-down riveted slag carts (渣车) on and beside the rails, filled with cooled dark clinker
    const carts: readonly [number, number, number][] = [
        [-5.6, 6.8, -.68],
        [-2.4, 3.8, -.55],
        [0.4, -1.2, -.42],
        [5.2, 1.5, .48],
        [0.4, -8.4, -1.48],
    ];
    for (const [dc, dr, angle] of carts) {
        const spot = at(mc + dc, mr + dr);
        if (!free(spot, 185) || !noText(spot, 360) || !clearCp(spot, 440)) continue;
        slagCart(plan, spot, angle);
        discs.push({ x: spot[0], y: spot[1], r: 215 });
    }

    // Cooled tiered slag heaps (渣堆) piled along the broad bays
    const heaps: readonly [number, number, number, number][] = [
        [-6.4, 5.2, 210, 1], [-2.0, 6.8, 205, 2], [5.4, 4.6, 195, 3],
        [-2.4, -5.8, 205, 4], [2.6, -7.4, 195, 5], [-3.6, 0.8, 185, 6],
    ];
    for (const [dc, dr, r, seed] of heaps) {
        const spot = at(mc + dc, mr + dr);
        if (!free(spot, r + 50) || !noText(spot, r + 280) || !clearCp(spot, r + 320)) continue;
        slagHeap(plan, spot, r, seed, [KILN.deep, SLAG.dark, KILN.mid]);
        discs.push({ x: spot[0], y: spot[1], r: r + 50 });
    }

    // Slag-chute hopper tower cap mounted on the kilnbrick blade wall west of Slag Run
    const pier = at(mc - 8.8, mr + .2), ownI = frame(pier, .25);
    top.add(IRON.deep, pier, 420, quad(ownI, -300, -260, 300, 260));
    top.add(IRON.mid, pier, 370, quad(ownI, -255, -215, 255, 215));
    top.add(SLAG.deep, pier, 230, quad(ownI, -145, -125, 145, 125));
    top.add(IRON.pale, pier, 250, (path) => {
        addLine(path, [ownI(-250, -210), ownI(-145, -125)]);
        addLine(path, [ownI(250, -210), ownI(145, -125)]);
        addLine(path, [ownI(250, 210), ownI(145, 125)]);
        addLine(path, [ownI(-250, 210), ownI(-145, 125)]);
    }, 16);

    return {
        x: middle[0], y: middle[1], reach: 8200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Ember Duct: iron-lined recessed ignition/flue troughs, intake damper valves and bellows pier. */
function emberDuct(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const discs: Disc[] = [];

    const pool = nearestPool(middle[0], middle[1], map);
    const [pc, pr] = pool ? map.toPlan(pool.x, pool.y) : [77.0, 66.0];

    // A recessed cast-iron ignition conduit trough (导火槽), swaying a little between the places it is led through
    const laid: Point[] = [];
    const addTrough = (raw: readonly Spot[], seed: number): void => {
        const run: Point[] = [];
        const emit = (): void => {
            if (run.length >= 3) {
                trough(plan, [...run], seed);
                for (let i = 0; i < run.length; i += 3) discs.push({ x: run[i].x, y: run[i].y, r: 190 });
                laid.push(...run);
            }
            run.length = 0;
        };
        for (const { x, y } of bent(along(raw, 105), 14)) {
            const p: Spot = [x + 210 * noise(x, y, 1500, 2123), y + 120 * noise(x, y, 1500, 2124)];
            if (free(p, 150) && noText(p, 320) && clearCp(p, 400)) run.push({ x: p[0], y: p[1] });
            else emit();
        }
        emit();
    };

    // Flue troughs sweeping west of the molten pool up the northeast blade toward Boss Arena, plus southern cross-duct
    addTrough([at(pc - 6.0, pr + 3.0), at(pc - 5.2, pr - 1.5), at(pc - 4.2, pr - 7.5), at(pc - 3.6, pr - 14.5), at(pc - 6.5, pr - 21.5), at(pc - 11.8, pr - 25.5)], 2125);
    addTrough([at(pc - 2.8, pr - 4.4), at(pc - 2.4, pr - 10.6), at(pc - 2.0, pr - 14.6)], 2126);
    addTrough([at(pc - 5.5, pr + 4.4), at(pc + 0.0, pr + 4.4), at(pc + 4.2, pr + 3.8)], 2127);

    // Circular flue intake damper rings at key intersections (clear of checkpoint [77, 58] and text [82, 66])
    for (const [dc, dr] of [[-4.2, -7.5], [-5.2, -1.5], [0.0, 4.4], [-3.6, -14.5], [-6.5, -21.5]] as const) {
        const [wx, wy] = at(pc + dc, pr + dr);
        const on = laid.reduce((best, p) => (Math.hypot(p.x - wx, p.y - wy) < Math.hypot(best.x - wx, best.y - wy) ? p : best), { x: wx + CELL, y: wy });
        const spot: Spot = [on.x, on.y];
        if (!free(spot, 165) || !noText(spot, 340) || !clearCp(spot, 420)) continue;
        plan.add(IRON.dark, spot, 150, (path) => addPolygon(path, spot[0], spot[1], 8, Math.PI / 8, 138));
        plan.add(IRON.mid, spot, 125, (path) => addEllipse(path, spot[0], spot[1], 112, 112));
        plan.add(SLAG.deep, spot, 90, (path) => addEllipse(path, spot[0], spot[1], 76, 76));
        plan.add(IRON.pale, spot, 90, (path) => {
            for (let k = 0; k < 4; k++) {
                const a = k * Math.PI / 2 + Math.PI / 4;
                addLine(path, [[spot[0] + 24 * Math.cos(a), spot[1] + 24 * Math.sin(a)], [spot[0] + 74 * Math.cos(a), spot[1] + 74 * Math.sin(a)]]);
            }
        }, 12);
        discs.push({ x: spot[0], y: spot[1], r: 175 });
    }

    // Submerged iron weir baffle inside the Ember Duct molten pool
    const poolSpot: Spot = pool ? [pool.x, pool.y] : at(pc, pr), ownP = frame(poolSpot, .22);
    const span = pool ? Math.max(400, pool.r * .6) : 840;
    over.add(IRON.deep, poolSpot, span + 120, quad(ownP, -span, -26, span, 26));
    over.add(IRON.mid, poolSpot, span + 100, quad(ownP, -span + 18, -13, span - 18, 13));

    // Flue-damper bellows cap mounted on the ironcrust blade wall west of Ember Duct
    const pier = at(pc - 10.5, pr - 10.5);
    top.add(IRON.deep, pier, 450, (path) => addPolygon(path, pier[0], pier[1], 8, Math.PI / 8, 400));
    top.add(SLAG.light, pier, 360, (path) => addEllipse(path, pier[0], pier[1], 305, 305));
    top.add(IRON.dark, pier, 230, (path) => addPolygon(path, pier[0], pier[1], 6, 0, 195));
    top.add(IRON.pale, pier, 100, (path) => addEllipse(path, pier[0], pier[1], 72, 72));

    const [cx, cy] = at(pc - 3.5, pr - 9.0);
    return {
        x: cx, y: cy, reach: 11200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintOver: (ctx, area) => over.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Overflow Pit: Ultra dead-end stepped cast-iron cooled-slag sump basin around the central boulder with radial overflow weirs. */
function overflowPit(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map), free = onGround(map);
    const stone = freeWalls(middle[0], middle[1], 8 * CELL, map)[0];
    const [ic, ir] = stone ? map.toPlan(stone.x, stone.y) : [85.0, 84.0];
    const center = at(ic, ir), [cx, cy] = center;

    // Stepped octagonal cast-iron containment basin surrounding the central boulder (walkable cooled matte floor)
    plan.add(IRON.deep, center, 2720, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 2680));
    plan.add(IRON.mid, center, 2580, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 2540));
    plan.add(SLAG.deep, center, 2380, (path) => addEllipse(path, cx, cy, 2340, 2340));
    plan.add(SLAG.dark, center, 2020, (path) => addPolygon(path, cx, cy, 12, .2, (i) => 1920 + 82 * hash(i, 1, 2131)));
    plan.add(SLAG.mid, center, 1680, (path) => addPolygon(path, cx, cy, 10, .6, (i) => 1560 + 68 * hash(i, 2, 2132)));
    // Radial iron overflow weir ribs around the basin rim (outside the central boulder)
    for (let k = 0; k < 8; k++) {
        const own = frame(center, k * PI2 / 8);
        plan.add(IRON.dark, center, 2560, quad(own, 1420, -34, 2480, 34));
        plan.add(IRON.pale, center, 2520, quad(own, 1460, -12, 2430, 12));
    }

    // Central bolted sump drain grate crowning the central boulder
    top.add(IRON.deep, center, 620, (path) => addEllipse(path, cx, cy, 560, 560));
    top.add(IRON.mid, center, 520, (path) => addEllipse(path, cx, cy, 480, 480));
    top.add(IRON.deep, center, 460, (path) => {
        for (const u of [-240, -80, 80, 240]) addLine(path, [[cx + u, cy - 330], [cx + u, cy + 330]]);
        addLine(path, [[cx - 360, cy], [cx + 360, cy]]);
    }, 24);

    // Overflow inlet channel coming down the northwest throat from Ember Duct
    const neck = bent(along([at(ic - 6.6, ir - 8.2), at(ic - 4.8, ir - 6.0), at(ic - 3.2, ir - 4.0)], 95), 6).filter((p) => free([p.x, p.y], 95));
    if (neck.length >= 3) trough(plan, neck, 2133);

    return {
        x: cx, y: cy, reach: 5800,
        covers: (px, py, reach) => Math.hypot(px - cx, py - cy) < 2740 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Crucible Ring: giant curved bronze furnace-petal casing shells around the 6x4 mold block and east bridge approach. */
function crucibleRing(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const discs: Disc[] = [];

    const block = freeWalls(middle[0], middle[1], 18 * CELL, map)[0];
    const [ic, ir] = block ? map.toPlan(block.x, block.y) : [80.0, 31.0];

    // Curved flat bronze furnace-petal casing arcs (炉瓣外壳) resting across the hall floor
    const addPetal = (center: Spot, rIn: number, rOut: number, a0: number, a1: number): void => {
        const [ox, oy] = center, midA = (a0 + a1) * .5, midR = (rIn + rOut) * .5;
        const anchor: Spot = [ox + midR * Math.cos(midA), oy + midR * Math.sin(midA)];
        const reach = (rOut - rIn) * .5 + rOut * Math.abs(a1 - a0) * .55 + 60;
        const sector = (r0: number, r1: number, f0: number, f1: number) => (path: Path2D): void => {
            path.moveTo(ox + r1 * Math.cos(f0), oy + r1 * Math.sin(f0));
            path.arc(ox, oy, r1, f0, f1);
            path.arc(ox, oy, r0, f1, f0, true);
            path.closePath();
        };
        plan.add(CORE.deep, anchor, reach, sector(rIn, rOut, a0, a1));
        plan.add(CORE.dark, anchor, reach, sector(rIn + 22, rOut - 22, a0 + .02, a1 - .02));
        plan.add(CORE.mid, anchor, reach, sector(rIn + 52, rOut - 52, a0 + .04, a1 - .04));
        plan.add(CORE.deep, anchor, reach, (path) => {
            for (let k = 1; k <= 3; k++) {
                const a = a0 + (a1 - a0) * k / 4;
                addLine(path, [[ox + (rIn + 20) * Math.cos(a), oy + (rIn + 20) * Math.sin(a)], [ox + (rOut - 20) * Math.cos(a), oy + (rOut - 20) * Math.sin(a)]]);
            }
        }, 20);
        plan.add(CORE.pale, anchor, reach, (path) => {
            for (let k = 0; k < 4; k++) {
                const a = a0 + (a1 - a0) * (k + .5) / 4;
                addEllipse(path, ox + (rIn + 36) * Math.cos(a), oy + (rIn + 36) * Math.sin(a), 14, 14);
                addEllipse(path, ox + (rOut - 36) * Math.cos(a), oy + (rOut - 36) * Math.sin(a), 14, 14);
            }
        });
        for (let k = 0; k <= 3; k++) {
            const a = a0 + (a1 - a0) * k / 3;
            discs.push({ x: ox + midR * Math.cos(a), y: oy + midR * Math.sin(a), r: (rOut - rIn) * .65 });
        }
    };

    // Four monumental shed bronze furnace-petal shells framing the 6x4 mold block (clear of checkpoint [74, 31] & text [66, 26])
    const petalSpecs: readonly [Spot, number, number, number, number][] = [
        [at(ic, ir), 1820, 2340, -2.18, -.92],        // North arc across rows 26..27
        [at(ic, ir), 1740, 2240, .92, 2.18],          // South arc across rows 34..35
        [at(ic, ir), 1920, 2360, -.46, .46],          // East arc beside cols 83..85
        [at(ic - 3.0, ir - .8), 1860, 2360, -2.85, -2.02], // Northwest arc leading toward the bridge
    ];
    for (const [c, rIn, rOut, a0, a1] of petalSpecs) {
        const midR = (rIn + rOut) * .5;
        const testPts: Spot[] = [0.15, 0.5, 0.85].map((t) => [c[0] + midR * Math.cos(a0 + (a1 - a0) * t), c[1] + midR * Math.sin(a0 + (a1 - a0) * t)]);
        if (testPts.every((p) => free(p, 165) && noText(p, 340) && clearCp(p, 380))) addPetal(c, rIn, rOut, a0, a1);
    }

    // Open stone landing framing the East Bridge notice stele at [66, 26] -> (66.5, 26.5)
    const stele = at(ic - 13.5, ir - 4.5);
    plan.add(CORE.deep, stele, 410, (path) => addPolygon(path, stele[0], stele[1], 8, Math.PI / 8, 390));
    plan.add(CORE.mid, stele, 360, (path) => addPolygon(path, stele[0], stele[1], 8, Math.PI / 8, 345));
    plan.add(CORE.light, stele, 260, (path) => addEllipse(path, stele[0], stele[1], 245, 245));
    discs.push({ x: stele[0], y: stele[1], r: 430 });

    // East Bridge approach causeway sweeping west along the northeast blade into Boss Arena
    const bridgePts = bent(along([at(ic - 16.5, ir - 4.6), at(ic - 22.0, ir - 3.6), at(ic - 26.2, ir - .4), at(ic - 28.5, ir + 3.2)], 150), 6);
    for (let i = 0; i < bridgePts.length - 1; i++) {
        const a = bridgePts[i], b = bridgePts[i + 1];
        const mid: Spot = [(a.x + b.x) * .5, (a.y + b.y) * .5];
        if (!free(mid, 180) || !noText(mid, 340) || !clearCp(mid, 400)) continue;
        const ang = Math.atan2(b.y - a.y, b.x - a.x), halfL = Math.hypot(b.x - a.x, b.y - a.y) * .54;
        const own = frame(mid, ang);
        plan.add(CORE.deep, mid, 440, quad(own, -halfL, -310, halfL, 310));
        plan.add(CORE.mid, mid, 420, quad(own, -halfL + 10, -270, halfL - 10, 270));
        plan.add(CORE.light, mid, 380, quad(own, -halfL + 18, -190, halfL - 18, 190));
        discs.push({ x: mid[0], y: mid[1], r: 340 });
    }

    // Twin bronze petal-hinge mounts crowning the 6x4 mold block
    for (const dc of [-1.2, 1.2]) {
        const spot = at(ic + dc, ir), ownI = frame(spot, -.25);
        top.add(CORE.deep, spot, 440, (path) => addPolygon(path, spot[0], spot[1], 8, Math.PI / 8, 390));
        top.add(CORE.mid, spot, 360, (path) => addEllipse(path, spot[0], spot[1], 315, 315));
        top.add(IRON.dark, spot, 270, quad(ownI, -240, -58, 240, 58));
        top.add(CORE.pale, spot, 170, (path) => {
            for (const u of [-150, 150]) addEllipse(path, ...ownI(u, 0), 46, 46);
        });
    }

    const [cx, cy] = at(ic - 10.0, ir - 1.0);
    return {
        x: cx, y: cy, reach: 10800,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Cracked Rim: Ultra dead-end colossal cast-bronze calibration ring sheared into two offset halves around the central boulder. */
function crackedRim(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map), free = onGround(map);
    const stone = freeWalls(middle[0], middle[1], 8 * CELL, map)[0];
    const [ic, ir] = stone ? map.toPlan(stone.x, stone.y) : [85.0, 11.0];
    const center = at(ic, ir), [cx, cy] = center;

    // Two offset halves of a broken bronze ring surrounding the central boulder along a diagonal NW-SE fault (-0.65 rad)
    const faultAngle = -.65, shift = 95;
    const drawHalf = (dx: number, dy: number, a0: number, a1: number): void => {
        const ox = cx + dx, oy = cy + dy, mid: Spot = [ox, oy];
        const arcRing = (r0: number, r1: number, f0: number, f1: number) => (path: Path2D): void => {
            path.moveTo(ox + r1 * Math.cos(f0), oy + r1 * Math.sin(f0));
            path.arc(ox, oy, r1, f0, f1);
            path.arc(ox, oy, r0, f1, f0, true);
            path.closePath();
        };
        plan.add(CORE.deep, mid, 2560, arcRing(1720, 2450, a0, a1));
        plan.add(CORE.dark, mid, 2500, arcRing(1765, 2405, a0 + .015, a1 - .015));
        plan.add(CORE.light, mid, 2420, arcRing(1845, 2325, a0 + .03, a1 - .03));
        plan.add(CORE.deep, mid, 2420, (path) => {
            for (let k = 1; k < 10; k++) {
                const a = a0 + (a1 - a0) * k / 10;
                addLine(path, [[ox + 1785 * Math.cos(a), oy + 1785 * Math.sin(a)], [ox + 2385 * Math.cos(a), oy + 2385 * Math.sin(a)]]);
            }
        }, 16);
        plan.add(IRON.deep, mid, 2460, (path) => {
            for (const end of [a0 + .05, a1 - .05]) {
                for (const rr of [1940, 2220]) addEllipse(path, ox + rr * Math.cos(end), oy + rr * Math.sin(end), 22, 22);
            }
        });
    };
    const nx = -Math.sin(faultAngle) * shift, ny = Math.cos(faultAngle) * shift;
    drawHalf(-nx, -ny, faultAngle + Math.PI + .08, faultAngle + PI2 - .08);
    drawHalf(nx, ny, faultAngle + .08, faultAngle + Math.PI - .08);

    // Jagged matte structural fault cracks cutting diagonally outward on both sides of the boulder
    const ownF = frame(center, faultAngle);
    for (const sign of [-1, 1]) {
        const crackPts: Spot[] = Array.from({ length: 7 }, (_, i) => {
            const u = sign * (1080 + i * 265), v = (hash(i, sign + 2, 2151) - .5) * 140;
            return ownF(u, v);
        });
        plan.add(IRON.deep, ownF(sign * 1850, 0), 1100, (path) => addSplinter(path, crackPts, (t) => 34 * (1 - .55 * t) + 12));
        plan.add(CORE.deep, ownF(sign * 1850, 0), 1080, (path) => addSplinter(path, crackPts, (t) => 16 * (1 - .55 * t) + 6));
    }

    // Broken bronze ring shards settled near the sheared ends
    for (const [k, [u, v, r]] of ([[1560, -240, 74], [-1540, 240, 70], [2160, 290, 62], [-2120, -280, 64]] as const).entries()) {
        const p = ownF(u, v);
        if (!free(p, 95)) continue;
        plan.add(CORE.deep, p, r + 14, (path) => addPolygon(path, p[0], p[1], 5, k * 1.1, r + 8));
        plan.add(CORE.mid, p, r + 6, (path) => addPolygon(path, p[0], p[1], 5, k * 1.1, r - 6));
    }

    // Sheared bronze hub cap crowning the central boulder along the same fault line
    top.add(CORE.deep, center, 640, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 590));
    top.add(CORE.mid, center, 540, (path) => addEllipse(path, cx, cy, 480, 480));
    top.add(IRON.deep, center, 580, (path) => addLine(path, [ownF(-520, 0), ownF(520, 0)]), 34);

    return {
        x: cx, y: cy, reach: 3800,
        covers: (px, py, reach) => Math.hypot(px - cx, py - cy) < 2620 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Boss Arena: cracked four-petal furnace core pedestal, four cardinal pouring channels and corner quench pads. */
function bossFurnaceCore(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const { x, y, radius: R } = map.boss, middle = map.toPlan(x, y);

    // Outer 12-sided refractory foundation & calm low-contrast combat deck
    plan.add(CORE.deep, [x, y], R * 1.03, (path) => addPolygon(path, x, y, 12, Math.PI / 12, R * 1.015));
    plan.add(CORE.dark, [x, y], R * .98, (path) => addPolygon(path, x, y, 12, Math.PI / 12, R * .965));
    plan.add("#967c58", [x, y], R * .92, (path) => addEllipse(path, x, y, R * .91, R * .91));
    // Subtle alternating matte floor sectors (very low contrast behind red warnings & molten cross-pours)
    plan.arch("#8e7552", middle, R * .48, R * .88, parts(16, .008, Math.PI / 16).filter((_, k) => k % 2 === 0));
    plan.ring(CORE.dark, middle, R * .89, 26);
    plan.ring(CORE.mid, middle, R * .89, 10);

    // Four subtle diagonal corner cooling-vent pads (echoing Heart of the Forge's four corner quench zones)
    for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + k * Math.PI / 2;
        const pad: Spot = [x + R * .67 * Math.cos(a), y + R * .67 * Math.sin(a)];
        plan.add(IRON.dark, pad, 240, (path) => addPolygon(path, pad[0], pad[1], 8, Math.PI / 8, 215));
        plan.add(CORE.dark, pad, 200, (path) => addPolygon(path, pad[0], pad[1], 8, Math.PI / 8, 185));
        plan.add(IRON.mid, pad, 145, (path) => addEllipse(path, pad[0], pad[1], 128, 128));
        plan.add(IRON.deep, pad, 130, (path) => {
            for (const u of [-64, 0, 64]) addLine(path, [[pad[0] + u, pad[1] - 88], [pad[0] + u, pad[1] + 88]]);
        }, 12);
    }

    // Four Cardinal Pouring Channels (四条浇道): N, E, S, W runners radiating from the central furnace seat
    for (let k = 0; k < 4; k++) {
        const own = frame([x, y], k * Math.PI / 2);
        plan.add(CORE.deep, [x, y], R * .98, quad(own, R * .34, -182, R * .96, 182));
        plan.add(CORE.dark, [x, y], R * .96, quad(own, R * .35, -150, R * .95, 150));
        plan.add("#665139", [x, y], R * .95, quad(own, R * .36, -110, R * .94, 110));
        // Expansion cross-ribs and bolt rails inside each runner
        plan.add(CORE.deep, [x, y], R * .95, (path) => {
            for (let u = R * .44; u <= R * .88; u += 260) addLine(path, [own(u, -106), own(u, 106)]);
        }, 14);
        plan.add(CORE.mid, [x, y], R * .95, (path) => {
            for (const v of [-130, 130]) addLine(path, [own(R * .38, v), own(R * .92, v)]);
        }, 10);
    }

    // Cracked Four-Petal Furnace Core Pedestal (裂开的炉芯底座) at the center
    plan.add(IRON.deep, [x, y], R * .47, (path) => addEllipse(path, x, y, R * .455, R * .455));
    plan.add(CORE.deep, [x, y], R * .44, (path) => addEllipse(path, x, y, R * .43, R * .43));
    // Four separated bronze core-casing petals (aligned with the cardinal axes, split on the 4 diagonals!)
    for (let k = 0; k < 4; k++) {
        const a0 = k * Math.PI / 2 - Math.PI / 4 + .09, a1 = k * Math.PI / 2 + Math.PI / 4 - .09;
        const arcPetal = (r0: number, r1: number, padA = 0) => (path: Path2D) => {
            path.moveTo(x + r1 * Math.cos(a0 + padA), y + r1 * Math.sin(a0 + padA));
            path.arc(x, y, r1, a0 + padA, a1 - padA);
            path.arc(x, y, r0, a1 - padA, a0 + padA, true);
            path.closePath();
        };
        plan.add(CORE.dark, [x, y], R * .44, arcPetal(R * .21, R * .41));
        plan.add(CORE.mid, [x, y], R * .41, arcPetal(R * .24, R * .38, .03));
        plan.add(CORE.pale, [x, y], R * .38, arcPetal(R * .28, R * .33, .08));
    }
    // Four jagged dark fracture cracks splitting the furnace core pedestal diagonally
    for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + k * Math.PI / 2;
        const pts: Spot[] = [0.16, 0.25, 0.35, 0.44, 0.54].map((f, i) => {
            const dev = (hash(k, i, 2171) - .5) * .1;
            return [x + R * f * Math.cos(a + dev), y + R * f * Math.sin(a + dev)];
        });
        plan.add(IRON.deep, [x, y], R * .58, (path) => addSplinter(path, pts, (t) => 26 * (1 - .75 * t) + 5));
    }
    // Sunken central dark-iron hearth socket (calm matte charcoal-bronze behind the Boss)
    plan.add(IRON.deep, [x, y], R * .21, (path) => addEllipse(path, x, y, R * .195, R * .195));
    plan.add(IRON.mid, [x, y], R * .16, (path) => addPolygon(path, x, y, 8, Math.PI / 8, R * .145));
    plan.add(CORE.dark, [x, y], R * .09, (path) => addEllipse(path, x, y, R * .075, R * .075));

    // Six cast-bronze buttress housings crowning the six aperture blade tips ringing the Boss Arena
    for (let k = 0; k < 6; k++) {
        const a = (58 + 60 * k) * Math.PI / 180;
        const dist = 15.2 * CELL;
        const spot: Spot = [x + dist * Math.cos(a), y + dist * Math.sin(a)];
        top.add(CORE.deep, spot, 460, (path) => addPolygon(path, spot[0], spot[1], 8, Math.PI / 8, 410));
        top.add(CORE.mid, spot, 360, (path) => addEllipse(path, spot[0], spot[1], 310, 310));
        top.add(IRON.dark, spot, 240, (path) => addPolygon(path, spot[0], spot[1], 6, a, 190));
        top.add(CORE.pale, spot, 110, (path) => addEllipse(path, spot[0], spot[1], 74, 74));
    }

    return {
        x, y, reach: 8800,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < R * 1.04 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Weathered foundry haul-plates connecting the outer aperture throats and inner blade corridors between districts. */
export function firstforgeWays(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const [bc, br] = map.toPlan(map.boss.x, map.boss.y);
    const rel = (dc: number, dr: number): Spot => at(bc + dc, br + dr);
    const tracks: Point[] = [];
    const routes: readonly (readonly Spot[])[] = [
        // Forge Gate -> Mold Yard outer throat
        [rel(-4.5, 30.5), rel(-12.0, 24.0), rel(-19.5, 19.5)],
        // Mold Yard -> Cast Hall western throat
        [rel(-31.0, 6.0), rel(-29.5, 2.0), rel(-26.5, -3.5)],
        // Cast Hall -> North Gate northwest throat
        [rel(-22.0, -23.0), rel(-16.5, -23.5), rel(-11.0, -25.5)],
        // North Gate -> Crucible Ring northeast throat
        [rel(7.5, -28.5), rel(12.0, -24.5), rel(17.0, -22.2)],
        // Crucible Ring -> Ember Duct eastern throat
        [rel(29.0, -7.5), rel(27.5, -1.5), rel(26.5, 5.0)],
        // Forge Gate -> Slag Run southeast throat
        [rel(4.0, 29.0), rel(7.5, 25.5), rel(10.5, 23.0)],
        // Mold Yard & Slag Run inner blade approaches toward Boss Arena
        [rel(-14.0, 18.5), rel(-10.0, 15.5), rel(-6.0, 12.0)],
        [rel(13.0, 13.5), rel(11.5, 10.0), rel(9.5, 7.0)],
        // Crucible Ring -> Cracked Rim throat
        [rel(33.0, -24.0), rel(34.0, -27.5), rel(35.0, -30.5)],
    ];

    for (const [rIdx, route] of routes.entries()) {
        const line = bent(along(route, 155), 8);
        for (let i = 1; i < line.length - 1; i++) {
            if (i % 3 === 0) continue;
            const p = line[i], prev = line[i - 1], next = line[i + 1];
            const spot: Spot = [p.x, p.y];
            if (!free(spot, 165) || !noText(spot, 360) || !clearCp(spot, 440)) continue;
            const biome = map.at(p.x, p.y)?.area.biome;
            const a = Math.atan2(next.y - prev.y, next.x - prev.x);
            const own = frame(spot, a);
            const plateColor = biome === "slagway" ? SLAG.dark : biome === "corering" ? CORE.dark : KILN.dark;
            const rimColor = biome === "slagway" ? SLAG.deep : biome === "corering" ? CORE.deep : KILN.deep;
            const hw = 46 + 12 * hash(rIdx, i, 2191), hh = 74;
            plan.add(rimColor, spot, 120, quad(own, -hw - 7, -hh - 7, hw + 7, hh + 7));
            plan.add(plateColor, spot, 110, quad(own, -hw, -hh, hw, hh));
            tracks.push(p);
        }
    }

    const near = nearTo(tracks);
    return {
        x: 0, y: 0, reach: map.width,
        covers: (x, y, reach) => near(x, y, Math.min(CELL, 120 + reach)),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** By the English names of First Forge's spawn areas (`firstforgeMap.ts`). */
export const FIRSTFORGE_LANDMARKS: LandmarkMakers = {
    "Forge Gate": (_, at, map) => forgeGate(at, map),
    "Mold Yard": (middle, at, map) => moldYard(middle, at, map),
    "Cast Hall": (middle, at, map) => castHall(middle, at, map),
    "Prototype Vault": (middle, at, map) => prototypeVault(middle, at, map),
    "North Gate": (middle, at, map) => northGate(middle, at, map),
    "Slag Run": (middle, at, map) => slagRun(middle, at, map),
    "Ember Duct": (middle, at, map) => emberDuct(middle, at, map),
    "Overflow Pit": (middle, at, map) => overflowPit(middle, at, map),
    "Crucible Ring": (middle, at, map) => crucibleRing(middle, at, map),
    "Cracked Rim": (middle, at, map) => crackedRim(middle, at, map),
    "Boss Arena": (_, at, map) => bossFurnaceCore(at, map),
};

// What lies about in the blades between the halls

/** Slag or bronze that ran out over the floor and went cold: a flat cake, paler where it is thick. */
const coldSpill = (rim: string, crust: string, top: string): Prop => ({
    w: 480, h: 300,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), seed = seedOf(random), pools = [[-210, 40 * random(1), 150], [20, -30, 205], [235, 70 * (random(2) - .5), 125]] as const;
        const cake = (share: number, from = 0) => (path: Path2D): void => { for (const [u, v, r] of pools.slice(from)) addLoop(path, blob(...own(u, v), r * share, seed)); };
        plan.add(rim, spot, 560, cake(1));
        plan.add(crust, spot, 540, cake(.88));
        plan.add(top, own(60, -20), 420, cake(.5, 1));
        plan.add(rim, spot, 520, (path) => {
            addSplinter(path, [own(-300, 30), own(-170, -10), own(-60, 46), own(60, 10), own(150, 60)], (t) => 9 * Math.sin(Math.PI * (.1 + .9 * t)) + 2);
            addSplinter(path, [own(-60, 46), own(-20, 110), own(40, 140)], (t) => 7 * (1 - t) + 2);
            addSplinter(path, [own(60, 10), own(96, -70), own(80, -150)], (t) => 7 * (1 - t) + 2);
        });
        // Drops that flew further
        for (let k = 0; k < 5; k++) plan.add(crust, spot, 560, (path) => addEllipse(path, ...own(-380 + 190 * k, (k % 2 ? 1 : -1) * (190 + 60 * random(k + 5))), 12 + 14 * random(k + 11), 10 + 10 * random(k + 11), angle));
    },
});
/** The end of a track that somebody began to take up. */
const railEnd: Prop = {
    w: 790, h: 210, often: .8,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 90 * (random(0) - .5), rails = Array.from({ length: 14 }, (_, i): Point => {
            const [x, y] = own(-700 + 108 * i, bend * Math.cos(i / 4));
            return { x, y };
        });
        ironTrack(plan, rails.slice(0, 9 + Math.floor(3 * random(1))), 64, 13, 98, 2, KILN.deep);
        // The sleepers are still there
        for (let i = 11; i < 14; i++) if (random(i) > .25) {
            const sleeper = frame([rails[i].x, rails[i].y], angle + .5 * (random(i + 20) - .5));
            plan.add(KILN.deep, [rails[i].x, rails[i].y], 110, quad(sleeper, -9, -98, 9, 98));
        }
    },
};
/** Three lengths of a channel, never led anywhere. */
const spareTrough: Prop = {
    w: 860, h: 250,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 150 * (random(0) - .5);
        trough(plan, Array.from({ length: 16 }, (_, i): Point => {
            const [x, y] = own(-750 + 100 * i, bend * Math.sin(i / 5));
            return { x, y };
        }), seedOf(random));
    },
};
/** A cart that was tipped over its load. */
const tippedCart: Prop = {
    w: 400, h: 230, often: .8,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        slagHeap(plan, own(215, 50), 165, seedOf(random), [SLAG.deep, SLAG.dark, SLAG.mid]);
        slagCart(plan, own(-150, -20), angle + .7 * (random(0) - .5));
    },
};
const heap = (...tones: readonly [string, string, string]): Prop => ({
    w: 230, h: 200,
    draw: (plan, spot, _, random) => slagHeap(plan, spot, 120 + 70 * random(0), seedOf(random), tones),
});
/** Flasks that were set down by the wall and forgotten. */
const strayFlasks: Prop = {
    w: 430, h: 190, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        moldFlask(plan, own(-210, 20 * random(0)), angle + .3 * (random(1) - .5), 150, 98, Math.floor(3 * random(2)));
        moldFlask(plan, own(185, -10), angle + .7 * (random(3) - .5), 140, 92, Math.floor(3 * random(4)));
    },
};
/** Bars of iron, stacked and half taken away. */
const pigIron: Prop = {
    w: 270, h: 160, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (let k = 0; k < 6; k++) {
            if (random(k) < .2) continue;
            const v = -120 + 47 * k, off = 46 * (random(k + 9) - .5), bar = frame(own(off, v), angle + .1 * (random(k + 19) - .5));
            plan.add(IRON.dark, own(0, v), 260, quad(bar, -206, -19, 206, 19));
            plan.add(k % 3 ? IRON.light : IRON.pale, own(0, v), 260, quad(bar, -196, -12, 196, 8));
        }
    },
};
/** Long tongs for the molds. */
const tongs: Prop = {
    w: 370, h: 80, often: .7,
    draw(plan, spot, angle) {
        const own = frame(spot, angle);
        plan.add(IRON.dark, spot, 390, (path) => {
            for (const side of [-1, 1]) addCurve(path, [own(-350, side * 44), own(-120, side * 20), own(60, -side * 8), own(190, -side * 52), own(300, -side * 12)]);
        }, 20);
        plan.add(IRON.pale, own(30, 0), 30, (path) => addEllipse(path, ...own(30, 0), 17, 17));
    },
};
/** Ash that was raked together and never fetched. */
const rakedAsh: Prop = {
    w: 430, h: 190,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 70 + 60 * random(0);
        plan.add(KILN.mid, spot, 480, (path) => {
            for (let k = 0; k < 7; k++) addCurve(path, [0, 1, 2, 3, 4].map((i): Spot => own(-380 + 90 * random(k + 1) + 170 * i, -150 + 44 * k + bend * Math.sin(i / 4 * Math.PI) - 50)));
        }, 13);
    },
};
/** The ground burst where it cooled too fast. */
const heatCracks = (color: string): Prop => ({
    w: 480, h: 250,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), line = Array.from({ length: 7 }, (_, i): Spot => own(-430 + 143 * i, 90 * (random(i) - .5)));
        plan.add(color, spot, 500, (path) => {
            addSplinter(path, line, (t) => 13 * Math.sin(Math.PI * (.12 + .88 * t)) + 2);
            for (let k = 1; k < 6; k++) {
                const side = k % 2 ? 1 : -1, [u, v] = [-430 + 143 * k, 90 * (random(k) - .5)], far = 90 + 90 * random(k + 10);
                addSplinter(path, [line[k], own(u + 50, v + side * far * .5), own(u + 50 + 70 * (random(k + 20) - .3), v + side * far)], (t) => 9 * (1 - t) + 2);
            }
        });
    },
});

/** A strip of bronze let into the floor, lifted in places. */
const floorInlay: Prop = {
    w: 800, h: 90,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (let k = 0; k < 5; k++) {
            if (random(k) < .2) continue;
            const u = -624 + 312 * k, piece = frame(own(u, 0), angle + (random(k + 9) < .2 ? .09 : 0));
            plan.add(CORE.dark, own(u, 0), 180, quad(piece, -150, -62, 150, 62));
            plan.add(CORE.light, own(u, 0), 180, quad(piece, -138, -48, 138, 48));
            plan.add(CORE.mid, own(u, 0), 180, quad(piece, -138, -12, 138, 12));
            plan.add(CORE.deep, own(u, 0), 180, (path) => { for (const du of [-116, 116]) for (const dv of [-31, 31]) addEllipse(path, ...piece(du, dv), 9, 9); });
        }
    },
};
/** Arcs and marks scribed into the floor to fit the petals of the furnace. */
const scribedArcs: Prop = {
    w: 760, h: 250,
    draw(plan, spot, angle, random) {
        const [cx, cy] = frame(spot, angle)(0, 1500), from = angle - Math.PI / 2 - .46, n = 24 + Math.floor(8 * random(0)), step = .92 / 32;
        for (const [r, width] of [[1640, 20], [1560, 11], [1380, 11]] as const) plan.add("#8b7250", spot, 800, (path) => {
            path.moveTo(cx + r * Math.cos(from), cy + r * Math.sin(from));
            path.arc(cx, cy, r, from, from + n * step);
        }, width);
        plan.add("#8b7250", spot, 800, (path) => {
            for (let k = 0; k <= n; k++) {
                const a = from + k * step, r = k % 4 ? 1510 : 1440;
                addLine(path, [[cx + 1560 * Math.cos(a), cy + 1560 * Math.sin(a)], [cx + r * Math.cos(a), cy + r * Math.sin(a)]]);
            }
        }, 11);
    },
};
/** A piece of the casing that the furnace shed. */
const shedCasing: Prop = {
    w: 430, h: 190, often: .9,
    draw(plan, spot, angle, random) {
        const [cx, cy] = frame(spot, angle)(0, 850), half = .3 + .12 * random(0), middle = angle - Math.PI / 2;
        const sector = (r0: number, r1: number, pad: number) => (path: Path2D): void => {
            path.moveTo(cx + r1 * Math.cos(middle - half + pad), cy + r1 * Math.sin(middle - half + pad));
            path.arc(cx, cy, r1, middle - half + pad, middle + half - pad * 2);
            path.arc(cx, cy, r0, middle + half - pad, middle - half + pad, true);
            path.closePath();
        };
        plan.add(CORE.deep, spot, 460, sector(730, 980, 0));
        plan.add(CORE.dark, spot, 460, sector(748, 962, .018));
        plan.add(CORE.mid, spot, 460, sector(786, 924, .036));
        plan.add(CORE.deep, spot, 460, (path) => {
            for (const t of [-.4, .3]) addLine(path, [750, 960].map((r): Spot => [cx + r * Math.cos(middle + half * t), cy + r * Math.sin(middle + half * t)]));
        }, 15);
        plan.add(CORE.pale, spot, 460, (path) => {
            for (const t of [-.7, -.05, .62]) for (const r of [767, 943]) addEllipse(path, cx + r * Math.cos(middle + half * t), cy + r * Math.sin(middle + half * t), 11, 11);
        });
    },
};
/** A casting as it came out of the mold, all its parts still on the stem. */
const sprueTree: Prop = {
    w: 330, h: 170, often: .7,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), arms = [-180, -60, 60, 180].flatMap((u, k) => [-1, 1].filter((side) => random(3 * k + side + 1) > .2).map((side) => ({ u, side })));
        for (const [color, more] of [[CORE.deep, 16], [CORE.mid, 0]] as const) {
            plan.add(color, spot, 360, (path) => {
                addLine(path, [own(-290, 0), own(250, 0)]);
                for (const { u, side } of arms) addLine(path, [own(u, 0), own(u + 34, side * 88)]);
            }, 22 + more);
            plan.add(color, spot, 360, (path) => { for (const { u, side } of arms) quad(own, u - 8 - more / 2, side * 110 - 27 - more / 2, u + 78 + more / 2, side * 110 + 27 + more / 2)(path); });
        }
    },
};
/** A hole in the floor where slabs are gone, one of them next to it. */
const liftedSlabs: Prop = {
    w: 320, h: 220, often: 1.1,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (let k = 0; k < 4; k++) {
            if (k && random(k) < .35) continue;
            const u = (k % 2 - .5) * 236, v = (k >> 1) * 124 - 62;
            plan.add("#8b7250", own(u, v), 150, quad(own, u - 117, v - 61, u + 117, v + 61));
            plan.add(CORE.dark, own(u, v), 150, quad(own, u - 117, v - 61, u + 117, v - 46));
            plan.add(CORE.light, own(u, v), 130, (path) => { for (let i = 0; i < 4; i++) addEllipse(path, ...own(u + 170 * (random(5 * k + i + 10) - .5), v + 66 * (random(5 * k + i + 30) - .3)), 9, 7); });
        }
        const middle = own(random(5) < .5 ? 190 : -190, 108), slab = frame(middle, angle + .35 + random(6));
        plan.add(CORE.dark, middle, 130, quad(slab, -106, -54, 112, 62));
        plan.add("#b29970", middle, 130, quad(slab, -106, -56, 104, 54));
    },
};

/** Where something hot was set down. */
const scorch = (color: string, core: string): Prop => ({
    w: 170, h: 140,
    draw(plan, spot, _, random) {
        const seed = seedOf(random), r = 90 + 34 * random(0);
        plan.add(color, spot, 170, (path) => addLoop(path, blob(...spot, r, seed)));
        plan.add(core, spot, 130, (path) => addLoop(path, blob(spot[0] + 14, spot[1] - 8, r * .5, seed + 1)));
    },
});

const STRAY = [railEnd, pigIron, tongs, looseNuts(IRON.deep, IRON.pale)];
/** What lies about between the places, by the ground. */
export const firstforgeDress = dressing("firstforge", {
    ashkiln: [...STRAY, coldSpill(KILN.dark, SLAG.dark, SLAG.mid), strayFlasks, heap(KILN.deep, SLAG.dark, KILN.mid), rakedAsh, heatCracks(KILN.dark), scorch("#6c635d", "#5f5650"),
        looseBlocks(KILN.deep, KILN.pale, KILN.light)],
    slagway: [...STRAY, spareTrough, tippedCart, coldSpill(SLAG.deep, SLAG.dark, SLAG.mid), heap(SLAG.deep, SLAG.dark, SLAG.light), heatCracks(SLAG.dark), scorch("#6b4939", "#5b3e31"),
        looseBlocks(SLAG.deep, "#8f6a58", SLAG.light)],
    corering: [floorInlay, scribedArcs, coldSpill(CORE.dark, CORE.mid, CORE.light), shedCasing, sprueTree, liftedSlabs, floorGrate(CORE.dark, CORE.deep, CORE.mid), looseNuts(CORE.deep, CORE.pale),
        missingSlab("#8b7250", CORE.dark), scorch("#8f7652", "#7d6645"),
        looseBlocks(CORE.deep, CORE.pale, CORE.light)],
});
