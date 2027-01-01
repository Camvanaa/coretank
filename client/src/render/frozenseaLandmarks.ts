import { textPlaces } from "../../../shared/src/story";
import type { Point } from "../../../shared/src/wallOutline";
import { hash } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { dressing, seedOf, type Prop } from "./dressing";
import { addCurve, addEllipse, addLine, addLoop, addPolygon, addSplinter, Region, type WorldRect } from "./groundShapes";
import { along, bent, CELL, closed, frame, inBoxes, inDiscs, nearTo, onGround, parts, PI2, Plan, type At, type Box, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";
import { LINE_WIDTH } from "./wallLooks";

// Frozen Sea landmarks: convoy tracks, ice bridges, drydocks, frozen ship ribs, crevasse duckboards and icebreaker basin.
// All ground marks stay flat and low-contrast so combat warnings and entities remain clear above them.

const ICE = { pale: "#dfeef6", light: "#d0e3ee", mid: "#adc8d9", dark: "#88aac0", deep: "#5d7e95" };
const ABYSS = { pale: "#88a7bf", light: "#7796b0", mid: "#59758d", dark: "#49637a", deep: "#344a5e" };
const HULL = { pale: "#9eb0ba", light: "#7d909b", mid: "#667883", dark: "#4e5f6a", deep: "#37454f" };
const WOOD = { light: "#a88d6e", mid: "#92775a", dark: "#6f5943" };
const RUST = "#8d7263";

const quad = (own: (u: number, v: number) => Spot, l: number, t: number, r: number, b: number) =>
    closed([own(l, t), own(r, t), own(r, b), own(l, b)]);

const wallRegions = new WeakMap<ZoneMap["walls"], Region>();

/** Clips wall-top details strictly inside the dark wall outline, skipping cells outside `topDiscs`. */
function onWalls({ walls }: ZoneMap, topDiscs: readonly Disc[]): (ctx: CanvasRenderingContext2D, area: WorldRect, paint: () => void) => void {
    let region = wallRegions.get(walls);
    if (!region) wallRegions.set(walls, region = new Region(walls, LINE_WIDTH));
    return (ctx, area, paint) => {
        if (!topDiscs.some((d) => d.x + d.r >= area.l && d.x - d.r <= area.r && d.y + d.r >= area.t && d.y - d.r <= area.b)) return;
        const part = region.innerPart(area);
        if (!part) return;
        ctx.save();
        if (!part.full) ctx.clip(part.path);
        paint();
        ctx.restore();
    };
}

/** Keeps landmark props clear of all Frozen Sea story text points. */
function textGuard(map: ZoneMap): (spot: Spot, pad?: number) => boolean {
    const pts = textPlaces("frozensea", map.width);
    return ([x, y], pad = 250) => pts.every((p) => (p.x - x) ** 2 + (p.y - y) ** 2 >= pad * pad);
}

/** Keeps landmark props clear of checkpoints, portals and the entrance. */
function clearOfMarks(map: ZoneMap): (spot: Spot, pad?: number) => boolean {
    const pts = [...map.checkpoints, ...map.portals];
    return ([x, y], pad = 420) => pts.every((p) => (p.x - x) ** 2 + (p.y - y) ** 2 >= pad * pad);
}

/** Center and outer radius of the lake nearest to `(x, y)`. */
function nearestLake(x: number, y: number, { lakes }: ZoneMap): { x: number; y: number; radius: number } {
    let best = { x, y, radius: 1400 }, closest = Infinity;
    for (const { cells } of lakes) {
        if (!cells.length) continue;
        const mx = cells.reduce((sum, c) => sum + c.x, 0) / cells.length;
        const my = cells.reduce((sum, c) => sum + c.y, 0) / cells.length;
        const dist = Math.hypot(mx - x, my - y);
        if (dist >= closest) continue;
        closest = dist;
        const radius = Math.max(...cells.map((c) => Math.hypot(c.x - mx, c.y - my)), 900);
        best = { x: mx, y: my, radius };
    }
    return best;
}

/** Free-standing wall islands near `(x, y)` up to `reach` away. */
function freeWalls(x: number, y: number, reach: number, { walls }: ZoneMap, maxR = 4.5 * CELL): Disc[] {
    return walls.loops.flatMap((loop) => {
        const xs = loop.map((p) => p.x), ys = loop.map((p) => p.y);
        const l = Math.min(...xs), t = Math.min(...ys), w = Math.max(...xs) - l, h = Math.max(...ys) - t;
        const disc = { x: l + w / 2, y: t + h / 2, r: Math.max(w, h) / 2 };
        return disc.r < maxR && Math.hypot(disc.x - x, disc.y - y) < reach ? [disc] : [];
    });
}

/** Snaps a point to the nearest cell grid line so relative offsets stay symmetric. */
const snapCell = ([x, y]: Spot): Spot => [Math.round(x / CELL) * CELL, Math.round(y / CELL) * CELL];

/** A flat timber plank walkway or duckboard section between two points. */
function duckboard(plan: Plan, spot: Spot, angle: number, halfLen: number, halfW: number, seed: number): void {
    const own = frame(spot, angle), reach = Math.hypot(halfLen, halfW) + 40;
    // Two longitudinal stringers
    for (const v of [-halfW * .66, halfW * .66]) {
        plan.add(WOOD.dark, spot, reach, quad(own, -halfLen, v - 14, halfLen, v + 14));
    }
    // Cross planks with small gaps
    const step = 48, n = Math.max(3, Math.floor((2 * halfLen) / step));
    for (let k = 0; k < n; k++) {
        if (hash(seed, k, 2001) < .07) continue;
        const u = -halfLen + (k + .5) * (2 * halfLen) / n;
        const jitter = (hash(seed, k, 2002) - .5) * 10;
        plan.add(k % 2 ? WOOD.light : WOOD.mid, own(u, 0), halfW + 40, quad(own, u - 18, -halfW + jitter, u + 18, halfW + jitter));
        plan.add(HULL.deep, own(u, 0), halfW + 30, (path) => {
            for (const v of [-halfW * .66, halfW * .66]) addEllipse(path, ...own(u, v), 5, 5);
        });
    }
}

/** A heavy cast-iron dock mooring bollard / cleat plate flat on the apron. */
function bollard(plan: Plan, spot: Spot, r = 56): void {
    plan.add(HULL.deep, spot, r + 12, (path) => addPolygon(path, spot[0], spot[1], 8, Math.PI / 8, r));
    plan.add(HULL.mid, spot, r, (path) => addPolygon(path, spot[0], spot[1], 8, Math.PI / 8, r * .82));
    plan.add(HULL.pale, spot, r, (path) => addEllipse(path, spot[0], spot[1], r * .46, r * .46));
    plan.add(HULL.deep, spot, r, (path) => addEllipse(path, spot[0], spot[1], r * .22, r * .22));
}

/** A flat curved ship-skeleton keel and ribcage buried in ice or frost-iron; checks each rib against walls/water. */
function shipRibs(plan: Plan, middle: Spot, angle: number, length: number, width: number, seed: number, free: (s: Spot, r: number) => boolean): void {
    const own = frame(middle, angle), reach = Math.hypot(length, width) + 120;
    const spine: Spot[] = [];
    const steps = Math.max(6, Math.round(length / 130));
    for (let i = 0; i <= steps; i++) {
        const pt = own((i / steps - .5) * length, 0);
        if (free(pt, 60)) spine.push(pt);
    }
    if (spine.length < 3) return;
    plan.add(HULL.deep, middle, reach, (path) => addLine(path, spine), 44);
    plan.add(HULL.mid, middle, reach, (path) => addLine(path, spine), 22);
    // Pointed bow stem when clear
    const bow = own(length * .54, 0);
    if (free(bow, 75)) plan.add(HULL.deep, bow, 180, closed([own(length * .4, -46), bow, own(length * .4, 46)]));
    // Curved structural ribs on both sides, clipped to open ground
    const count = Math.max(5, Math.round(length / 150));
    for (let k = 0; k < count; k++) {
        const f = (k + .5) / count, u = (f - .5) * length * .88;
        const beam = width * Math.sin(Math.PI * (.15 + .75 * f)) ** .75;
        if (!free(own(u, 0), 55)) continue;
        for (const side of [-1, 1]) {
            const cut = hash(seed, k * 2 + (side > 0 ? 1 : 0), 2011) < .2 ? .55 : 1;
            const tip = beam * cut;
            const midPt = own(u + 24, side * tip * .56), endPt = own(u - 14, side * tip);
            if (!free(midPt, 45)) continue;
            const drawEnd = free(endPt, 45) ? endPt : midPt;
            plan.add(HULL.deep, own(u, side * tip * .5), tip + 60, (path) => addCurve(path, [own(u, side * 16), midPt, drawEnd]), 30);
            plan.add(k % 3 === 0 ? RUST : HULL.light, own(u, side * tip * .5), tip + 60, (path) => addCurve(path, [own(u, side * 20), midPt, drawEnd]), 13);
        }
    }
}

/** Paired heavy-tank convoy track ruts along a smoothed path. */
function convoyRuts(plan: Plan, pts: readonly Point[], sep: number, color: string, width: number): void {
    if (pts.length < 3) return;
    const coords: Spot[] = pts.map((p) => [p.x, p.y]);
    const mid = coords[coords.length >> 1];
    const reach = Math.max(...coords.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + 120;
    for (const side of [-sep, sep]) {
        const shifted: Spot[] = coords.map((p, i) => {
            const a = coords[Math.max(0, i - 1)], b = coords[Math.min(coords.length - 1, i + 1)];
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            return [p[0] + (b[1] - a[1]) / len * side, p[1] - (b[0] - a[0]) / len * side];
        });
        plan.add(color, mid, reach, (path) => addCurve(path, shifted), width);
    }
}

/** Entrance shelf: timber ice-landing staging pad, mooring plates and hull-refit bays (clear of text [25, 159]). */
function iceLanding(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), topDiscs: Disc[] = [];
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    const entrance = map.checkpoints[0];
    const center: Spot = [entrance.x, entrance.y], [cx, cy] = center;
    const rel = (dc: number, dr: number): Spot => [cx + dc * CELL, cy + dr * CELL];

    // Octagonal frost-rimmed staging apron around the entrance lamp
    plan.add(ICE.deep, center, 860, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 840));
    plan.add(ICE.dark, center, 810, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 790));
    plan.add(ICE.light, center, 720, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 700));
    // Framed recessed timber rigging deck bays flanking the entrance lamp
    const own = frame(center, -.32);
    for (const side of [-1, 1]) {
        const cxBay = side * 410;
        plan.add(WOOD.dark, own(cxBay, 0), 420, quad(own, cxBay - 145, -335, cxBay + 145, 335));
        for (let k = -2; k <= 2; k++) {
            const u = cxBay + k * 54;
            plan.add(k % 2 ? WOOD.light : WOOD.mid, own(u, 0), 360, quad(own, u - 22, -318, u + 22, 318));
        }
        for (const v of [-240, 240]) plan.add(HULL.dark, own(cxBay, v), 180, quad(own, cxBay - 135, v - 12, cxBay + 135, v + 12));
    }
    plan.add(ICE.deep, center, 760, (path) => {
        for (let k = 0; k < 8; k++) addEllipse(path, cx + 650 * Math.cos(k * PI2 / 8 + Math.PI / 8), cy + 650 * Math.sin(k * PI2 / 8 + Math.PI / 8), 18, 18);
    });
    discs.push({ x: cx, y: cy, r: 880 });

    // Flat timber ice-shelter decking pads flanking the apron (clear of text [25, 159] and the NW floe island)
    for (const [dc, dr, angle, seed] of [
        [-5.2, 1.4, .24, 1],
        [4.2, -2.6, -.42, 2],
        [-.4, 4.2, .12, 3],
        [8.4, -.8, -.28, 4],
    ] as const) {
        const spot = rel(dc, dr);
        if (!free(spot, 260) || !noText(spot, 340)) continue;
        duckboard(plan, spot, angle, 250, 125, seed);
        const post = frame(spot, angle)(285, 0);
        if (free(post, 80)) bollard(plan, post, 44);
        discs.push({ x: spot[0], y: spot[1], r: 340 });
    }

    // Lookout mooring cap on the nearby free-standing floe island (NW of entrance)
    for (const isl of freeWalls(cx, cy, 4200, map)) {
        const spot: Spot = [isl.x, isl.y], r = Math.min(isl.r * .65, 520);
        top.add(ICE.deep, spot, r + 40, (path) => addPolygon(path, isl.x, isl.y, 8, Math.PI / 8, r));
        top.add(ICE.pale, spot, r, (path) => addPolygon(path, isl.x, isl.y, 8, Math.PI / 8, r * .78));
        top.add(WOOD.mid, spot, r * .6, (path) => addEllipse(path, isl.x, isl.y, r * .42, r * .42));
        top.add(HULL.deep, spot, r * .3, (path) => addEllipse(path, isl.x, isl.y, r * .18, r * .18));
        topDiscs.push({ x: isl.x, y: isl.y, r: r + 60 });
    }
    const wall = onWalls(map, topDiscs);

    return {
        x: cx, y: cy, reach: 5400,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Old Lane: heavy northbound convoy ruts and channel buoy footings from the southern Wastes blizzard seam. */
function oldLane(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), clear = clearOfMarks(map), discs: Disc[] = [];
    const base = snapCell(middle), [cx, cy] = base;
    const rel = (dc: number, dr: number): Spot => [cx + dc * CELL, cy + dr * CELL];

    // West branch: three parallel heavy convoy ruts climbing north from the Wastes seam (col 104..109) past text [109, 163]
    for (const off of [-1.0, 0, 1.0]) {
        const west = bent(along([rel(-4.5 + off, 16), rel(-4.5 + off, 10), rel(-5.2 + off, 3), rel(-5.2 + off, -4), rel(-5.2 + off, -11)], 90), 8)
            .filter((p) => free([p.x, p.y], 110) && noText([p.x, p.y], 280) && clear([p.x, p.y], 380));
        convoyRuts(plan, west, 32, ICE.dark, 12);
    }
    // East branch: twin convoy ruts splitting around the southern tip of the ice lead toward the east bay
    for (const off of [-.7, .7]) {
        const east = bent(along([rel(-3.5 + off, 8), rel(1.5 + off, 4.5), rel(5.5 + off, 1.5), rel(5.8 + off, -5), rel(5.2 + off, -10)], 90), 8)
            .filter((p) => free([p.x, p.y], 110) && noText([p.x, p.y], 280) && clear([p.x, p.y], 380));
        convoyRuts(plan, east, 32, ICE.dark, 12);
    }

    // Flat channel buoy / marker beacon footings flanking both branches (clear of text [109, 163])
    for (const [dc, dr, angle] of [
        [-6.6, 9.2, .12],
        [-3.2, 11.4, -.18],
        [-7.2, 2.2, .24],
        [-3.2, -3.5, -.1],
        [-7.0, -9.2, .2],
        [3.6, 4.8, -.22],
        [7.6, -.6, .16],
        [3.6, -7.8, -.14],
    ] as const) {
        const spot = rel(dc, dr);
        if (!free(spot, 165) || !noText(spot, 300) || !clear(spot, 380)) continue;
        plan.add(ICE.deep, spot, 130, (path) => addPolygon(path, spot[0], spot[1], 6, angle, 118));
        plan.add(ICE.pale, spot, 105, (path) => addPolygon(path, spot[0], spot[1], 6, angle, 96));
        plan.add(HULL.dark, spot, 70, (path) => addEllipse(path, spot[0], spot[1], 56, 56));
        plan.add(WOOD.light, spot, 40, (path) => addEllipse(path, spot[0], spot[1], 28, 28));
        discs.push({ x: spot[0], y: spot[1], r: 160 });
    }

    return { x: cx, y: cy, reach: 9200, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** Ice Bridges: dispatch plaza framing text [88, 126] and timber bridge decks along the outer R=88 ice-bridge arc. */
function iceBridges(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at);
    const free = onGround(map), noText = textGuard(map), clear = clearOfMarks(map), discs: Disc[] = [];
    const base = snapCell(middle), [bx, by] = base;
    const rel = (dc: number, dr: number): Spot => [bx + dc * CELL, by + dr * CELL];

    // Open dispatch courtyard cleanly framing the sailing-schedule stone at [88, 126] -> (88.5, 126.5)
    const sched = rel(16.5, 13.5), [sx, sy] = sched;
    plan.add(ICE.deep, sched, 580, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 560));
    plan.add(ICE.mid, sched, 520, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 500));
    plan.add(ICE.pale, sched, 360, (path) => addEllipse(path, sx, sy, 330, 330));
    plan.add(ICE.light, sched, 290, (path) => addEllipse(path, sx, sy, 270, 270));
    discs.push({ x: sx, y: sy, r: 600 });

    // Timber bridge decks spaced along the outer ice-bridge arc (clear of checkpoints [61, 108] / [108, 134] and water)
    for (const [dc, dr, angle, len, w, seed] of [
        [-26.5, -24.5, 1.22, 420, 160, 11],
        [-18.5, -13.5, .92, 400, 155, 12],
        [-4.5, 2.5, .68, 420, 160, 13],
        [7.5, 11.5, .34, 420, 160, 14],
        [24.5, 13.8, .18, 420, 160, 15],
        [31.5, 18.5, .38, 380, 150, 16],
    ] as const) {
        const spot = rel(dc, dr);
        if (!free(spot, 190) || !noText(spot, 320) || !clear(spot, 450)) continue;
        duckboard(plan, spot, angle, len, w, seed);
        for (const end of [-len - 38, len + 38]) {
            const p = frame(spot, angle)(end, 0);
            if (free(p, 80) && clear(p, 380)) bollard(plan, p, 40);
        }
        discs.push({ x: spot[0], y: spot[1], r: len + 80 });
    }

    return {
        x: bx, y: by, reach: 24000,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Ice Causeway: timber-reinforced dike road from the western Stormheights seam past checkpoint [22, 64] and Colosseum portal [28, 64]. */
function iceCauseway(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), clear = clearOfMarks(map), used: Box[] = [];
    const base = snapCell(middle), [bx, by] = base;
    const [bCol, bRow] = map.toPlan(bx, by);
    const ROW = bRow + .2; // row 61.2: centers cleanly in Stormheights seam (row 60..65) and clears [22, 64] / [28, 64]

    const cStart = bCol - 20, cEnd = bCol + 17;
    for (let col = cStart; col < cEnd; col += 2) {
        const end = Math.min(cEnd, col + 2);
        const spot = at(col + 1, ROW);
        if (!free(spot, 170)) continue;
        plan.boxes(ICE.dark, [col, ROW - 1.08, end, ROW + 1.08]);
        plan.boxes(ICE.light, [col, ROW - .96, end, ROW + .96]);
        // Transverse timber sleepers bolted across the dike
        for (let k = 0; k < 4; k++) {
            const l = col + k * .5;
            if (hash(Math.round(l * 2), 1, 2031) > .08) {
                plan.boxes(k % 2 ? ICE.mid : ICE.pale, [l + .05, ROW - .88, l + .45, ROW + .88]);
            }
        }
        // Subtle twin convoy tread lines down the causeway
        for (const v of [-.32, .32]) plan.boxes(ICE.dark, [col, ROW + v - .04, end, ROW + v + .04]);
        // Inset flat timber fender curbs along north/south dike rim (open opposite checkpoint [22, 64] and portal [28, 64])
        for (const side of [-1.16, 1.16]) {
            const midCol = col + 1;
            const nearFork = side > 0 && ((midCol >= bCol - 4 && midCol <= bCol) || (midCol >= bCol + 2 && midCol <= bCol + 7));
            if (nearFork) continue;
            const post = at(midCol, ROW + side);
            if (!free(post, 95) || !noText(post, 280) || !clear(post, 450)) continue;
            plan.boxes(WOOD.dark, [col + .1, ROW + side - .08, end - .1, ROW + side + .08]);
            plan.boxes(HULL.dark, [col + .86, ROW + side - .13, col + 1.14, ROW + side + .13]);
        }
    }
    used.push([cStart, ROW - 1.32, cEnd, ROW + 1.32]);

    // South fork chevron pointing north toward the Colosseum portal [28, 64] (between portal and text [28, 69])
    const portal = map.portals[0];
    if (portal) {
        const junc: Spot = [portal.x, portal.y + 2.2 * CELL];
        if (free(junc, 180) && noText(junc, 300) && clear(junc, 450)) {
            const own = frame(junc, -Math.PI / 2);
            plan.add(HULL.dark, junc, 260, (path) => {
                for (const u of [-110, 20]) closed([own(u - 60, -135), own(u, -135), own(u + 75, 0), own(u, 135), own(u - 60, 135), own(u + 15, 0)])(path);
            });
            const [pc, pr] = map.toPlan(junc[0], junc[1]);
            used.push([pc - 1, pr - 1, pc + 1, pr + 1]);
        }
    }

    return {
        x: bx, y: by, reach: 11200,
        covers: inBoxes(at, used),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Frozen Dock: slipway rails, harbor crane arm, dock bollards and floating timber booms around the dock lake. */
function frozenDock(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at);
    const free = onGround(map), noText = textGuard(map), clear = clearOfMarks(map), discs: Disc[] = [];
    const lake = nearestLake(middle[0], middle[1], map);
    const rel = (dc: number, dr: number): Spot => [lake.x + dc * CELL, lake.y + dr * CELL];

    // Slipway steel rails & timber keel blocks on the south and east harbor aprons (clear of text [36, 82])
    for (const [dc, dr, angle, len] of [
        [-3.5, 11.4, -1.52, 720],
        [3.0, 11.8, -1.58, 720],
        [9.4, 9.8, -1.96, 660],
        [10.8, -4.6, 3.04, 600],
    ] as const) {
        const spot = rel(dc, dr);
        if (!free(spot, 210) || !noText(spot, 320) || !clear(spot, 420)) continue;
        const own = frame(spot, angle);
        plan.add(HULL.dark, spot, len + 80, quad(own, -len, -205, len, 205));
        plan.add(HULL.mid, spot, len + 60, quad(own, -len + 18, -186, len - 18, 186));
        for (let u = -len + 70; u <= len - 70; u += 120) {
            plan.add(WOOD.mid, own(u, 0), 200, quad(own, u - 24, -158, u + 24, 158));
        }
        for (const v of [-115, 115]) {
            plan.add(HULL.deep, spot, len + 60, quad(own, -len + 24, v - 16, len - 24, v + 16));
            plan.add(HULL.pale, spot, len + 60, quad(own, -len + 24, v - 6, len - 24, v + 6));
        }
        discs.push({ x: spot[0], y: spot[1], r: len + 80 });
    }

    // Flat top-down harbor crane turntable & lattice boom arm on the SE apron reaching toward the basin
    const crane = rel(10.4, 5.6);
    if (free(crane, 220) && noText(crane, 340) && clear(crane, 420)) {
        const own = frame(crane, -2.55);
        plan.add(HULL.deep, crane, 260, (path) => addPolygon(path, crane[0], crane[1], 8, Math.PI / 8, 225));
        plan.add(HULL.light, crane, 210, (path) => addEllipse(path, crane[0], crane[1], 175, 175));
        plan.add(HULL.deep, own(420, 0), 520, (path) => {
            addLine(path, [own(105, -52), own(860, -22)]);
            addLine(path, [own(105, 52), own(860, 22)]);
            for (let k = 0; k < 6; k++) {
                const u0 = 130 + k * 120, u1 = u0 + 120, h0 = 49 - k * 4.5, h1 = 49 - (k + 1) * 4.5;
                addLine(path, [own(u0, -h0), own(u1, h1)]);
                addLine(path, [own(u0, h0), own(u1, -h1)]);
            }
        }, 15);
        plan.add(WOOD.light, crane, 120, (path) => addEllipse(path, crane[0], crane[1], 86, 86));
        plan.add(HULL.deep, crane, 55, (path) => addEllipse(path, crane[0], crane[1], 36, 36));
        discs.push({ x: crane[0], y: crane[1], r: 420 });
    }

    // Dock mooring bollards spaced cleanly around the basin perimeter
    for (const [dc, dr] of [
        [-9.2, -2.8], [-9.2, 3.2], [-6.2, 9.6], [0, 10.0],
        [6.4, 9.2], [10.0, 3.2], [10.6, -1.6], [8.2, -7.8],
    ] as const) {
        const spot = rel(dc, dr);
        if (!free(spot, 110) || !noText(spot, 300) || !clear(spot, 380)) continue;
        bollard(plan, spot, 54);
        discs.push({ x: spot[0], y: spot[1], r: 110 });
    }

    // Floating timber boom beams inside the Frozen Dock water basin
    const pool: Spot = [lake.x, lake.y];
    for (const [du, dv, ang, halfLen] of [[0, -340, .22, 1150], [180, 420, -.32, 960]] as const) {
        const center: Spot = [pool[0] + du, pool[1] + dv], ownW = frame(center, ang);
        over.add(WOOD.dark, center, halfLen + 140, quad(ownW, -halfLen, -26, halfLen, 26));
        over.add(WOOD.mid, center, halfLen + 120, quad(ownW, -halfLen + 16, -14, halfLen - 16, 14));
        over.add(HULL.pale, center, halfLen, (path) => {
            for (let u = -halfLen + 180; u <= halfLen - 180; u += 360) quad(ownW, u - 14, -28, u + 14, 28)(path);
        });
    }

    return {
        x: lake.x, y: lake.y, reach: 9600,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintOver: (ctx, area) => over.paint(ctx, area),
    };
}

/** North Beacon: circular lighthouse tower cap on the north cliff wall above text [68, 22] and flat calibration sweep rings on the shelf. */
function northBeacon(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), topDiscs: Disc[] = [];
    const free = onGround(map), noText = textGuard(map), clear = clearOfMarks(map), discs: Disc[] = [];
    const base = snapCell(middle), [bx, by] = base;
    const rel = (dc: number, dr: number): Spot => [bx + dc * CELL, by + dr * CELL];

    // Flat pale sea-ice light-sweep calibration rings & quiet sweep sectors on the open southern shelf (clear of checkpoint [48, 25])
    const sweepOrigin = rel(-1.5, 5.5), [sx, sy] = sweepOrigin;
    plan.add(ABYSS.light, sweepOrigin, 1650, (path) => {
        for (const r of [620, 1060, 1500]) {
            for (const [a, b] of parts(6, .18, -.2)) {
                path.moveTo(sx + r * Math.cos(a), sy + r * Math.sin(a));
                path.arc(sx, sy, r, a, b);
            }
        }
    }, 16);
    // Two flat opposite calm pale-ice sweep wedges (strictly flat solid fill, no gradient or glow)
    for (const baseAngle of [.28, Math.PI + .28]) {
        plan.add("#7191ab", sweepOrigin, 1550, (path) => {
            path.moveTo(sx + 280 * Math.cos(baseAngle - .2), sy + 280 * Math.sin(baseAngle - .2));
            path.arc(sx, sy, 1460, baseAngle - .2, baseAngle + .2);
            path.arc(sx, sy, 280, baseAngle + .2, baseAngle - .2, true);
            path.closePath();
        });
    }
    plan.add(ABYSS.deep, sweepOrigin, 310, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 290));
    plan.add(ABYSS.mid, sweepOrigin, 250, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 240));
    plan.add(ABYSS.pale, sweepOrigin, 150, (path) => addEllipse(path, sx, sy, 120, 120), 16);
    discs.push({ x: sx, y: sy, r: 1580 });

    // Secondary range dial on the eastern bridgehead shelf
    const eastDial = rel(14.5, 3.5), [ex, ey] = eastDial;
    if (free(eastDial, 240) && clear(eastDial, 420)) {
        plan.add(ABYSS.light, eastDial, 920, (path) => {
            for (const r of [440, 820]) {
                for (const [a, b] of parts(6, .16, .4)) {
                    path.moveTo(ex + r * Math.cos(a), ey + r * Math.sin(a));
                    path.arc(ex, ey, r, a, b);
                }
            }
        }, 14);
        plan.add(ABYSS.deep, eastDial, 220, (path) => addPolygon(path, ex, ey, 8, Math.PI / 8, 200));
        plan.add(ABYSS.mid, eastDial, 160, (path) => addPolygon(path, ex, ey, 8, Math.PI / 8, 145));
        discs.push({ x: ex, y: ey, r: 900 });
    }

    // Mooring & battery housing slabs across the north and south shelves (clear of text [68, 22])
    for (const [dc, dr] of [[-5.5, -4.5], [11.5, 1.5], [2.5, 7.5], [-8.5, 4.5]] as const) {
        const spot = rel(dc, dr);
        if (!free(spot, 160) || !noText(spot, 300) || !clear(spot, 420)) continue;
        bollard(plan, spot, 64);
        discs.push({ x: spot[0], y: spot[1], r: 130 });
    }

    // Lighthouse lantern gallery cap perched on the north cliff wall directly behind text [68, 22]
    const tower = rel(6.5, -7.5), [tx, ty] = tower;
    top.add(HULL.deep, tower, 470, (path) => addPolygon(path, tx, ty, 12, 0, 440));
    top.add(ABYSS.mid, tower, 400, (path) => addEllipse(path, tx, ty, 370, 370));
    top.add(HULL.pale, tower, 310, (path) => addEllipse(path, tx, ty, 275, 275));
    top.add(ICE.pale, tower, 230, (path) => addEllipse(path, tx, ty, 200, 200));
    top.add(HULL.deep, tower, 230, (path) => {
        for (let k = 0; k < 4; k++) {
            const a = k * Math.PI / 2 + Math.PI / 4;
            addLine(path, [[tx + 75 * Math.cos(a), ty + 75 * Math.sin(a)], [tx + 265 * Math.cos(a), ty + 265 * Math.sin(a)]]);
        }
    }, 18);
    top.add(HULL.dark, tower, 95, (path) => addEllipse(path, tx, ty, 78, 78));
    topDiscs.push({ x: tx, y: ty, r: 500 });
    const wall = onWalls(map, topDiscs);

    return {
        x: bx, y: by, reach: 11500,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Flume: shattered drift-ice slabs and flanking sluice guide rails channeling NE into Boss Arena (clear of checkpoint [139, 34]). */
function flume(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), clear = clearOfMarks(map), discs: Disc[] = [];
    const base = snapCell(middle), [cx, cy] = base;
    const rel = (dc: number, dr: number): Spot => [cx + dc * CELL, cy + dr * CELL];
    const spine = bent(along([rel(7.5, -5.5), rel(3.5, -2.8), rel(-1.5, -.8), rel(-6.5, 2.2)], 160), 8);

    // Subtle dark melt-chute current lines flowing SW into Boss Arena
    const openSpine = spine.filter((p) => free([p.x, p.y], 120) && clear([p.x, p.y], 420));
    if (openSpine.length >= 3) {
        const coords: Spot[] = openSpine.map((p) => [p.x, p.y]);
        plan.add(ABYSS.dark, base, 4800, (path) => addCurve(path, coords), 185);
        plan.add(ABYSS.mid, base, 4800, (path) => addCurve(path, coords), 88);
    }

    // Irregular angular shattered sea-ice slabs wedged organically along the flume
    for (let i = 1; i < spine.length - 1; i++) {
        if (hash(i, 9, 2050) < .16) continue;
        const p = spine[i], prev = spine[i - 1], next = spine[i + 1];
        const a = Math.atan2(next.y - prev.y, next.x - prev.x);
        const side = (hash(i, 1, 2051) - .5) * 900;
        const spot = frame([p.x, p.y], a)(0, side);
        if (!free(spot, 165) || !clear(spot, 480)) continue;
        const r = 105 + 120 * hash(i, 2, 2052), turn = a + (hash(i, 3, 2053) - .5) * 1.4;
        plan.add(ABYSS.dark, spot, r + 24, (path) => addPolygon(path, spot[0], spot[1], 5 + (i % 3), turn, (k) => (r + 12) * (.58 + .62 * hash(i, k, 2054))));
        plan.add(i % 3 === 0 ? ABYSS.pale : ABYSS.light, spot, r + 10, (path) => addPolygon(path, spot[0], spot[1], 5 + (i % 3), turn, (k) => r * (.58 + .62 * hash(i, k, 2054))));
        discs.push({ x: spot[0], y: spot[1], r: r + 40 });
    }

    // Twin iron sluice guide rails bolted along the flanks of the chute
    for (const [dc, dr, angle] of [[5.5, -4.2, 2.52], [1.2, -1.8, 2.66], [-3.2, .6, 2.58], [-5.8, 2.2, 2.48]] as const) {
        const spot = rel(dc, dr);
        for (const side of [-380, 380]) {
            const p = frame(spot, angle)(0, side);
            if (!free(p, 145) || !clear(p, 480)) continue;
            const own = frame(p, angle);
            plan.add(HULL.deep, p, 240, quad(own, -195, -28, 195, 28));
            plan.add(HULL.light, p, 220, quad(own, -178, -14, 178, 14));
            discs.push({ x: p[0], y: p[1], r: 210 });
        }
    }

    return { x: cx, y: cy, reach: 6400, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** Flagship Bridge: Ultra dead-end armored bridge deck with helm ring, compass rose, viewport frames and cabin-island caps. */
function flagshipBridge(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), topDiscs: Disc[] = [];
    const free = onGround(map), discs: Disc[] = [];
    const base = snapCell(middle), [bx, by] = base;
    const rel = (dc: number, dr: number): Spot => [bx + dc * CELL, by + dr * CELL];

    // Main armored hexagonal bridge deck in the wide northern clear span above the two cabin islands
    const deck = rel(-5, -5), [cx, cy] = deck;
    const own = frame(deck, 0);
    plan.add(HULL.deep, deck, 1750, closed([own(-1480, -680), own(1480, -680), own(1720, 0), own(1480, 680), own(-1480, 680), own(-1720, 0)]));
    plan.add(HULL.dark, deck, 1680, closed([own(-1420, -630), own(1420, -630), own(1650, 0), own(1420, 630), own(-1420, 630), own(-1650, 0)]));
    // Deck plating seams
    plan.add(HULL.mid, deck, 1600, (path) => {
        for (let u = -1200; u <= 1200; u += 240) addLine(path, [own(u, -600), own(u, 600)]);
        for (const v of [-280, 280]) addLine(path, [own(-1380, v), own(1380, v)]);
    }, 10);
    // North-facing armored bridge viewport sills (cracked frost glass panes)
    for (const u of [-900, -540, -180, 180, 540, 900]) {
        plan.add(HULL.deep, own(u, -510), 180, quad(own, u - 140, -585, u + 140, -445));
        plan.add(ICE.mid, own(u, -510), 160, quad(own, u - 120, -565, u + 120, -465));
        plan.add(ICE.deep, own(u, -510), 140, (path) => addLine(path, [own(u - 80, -555), own(u + 15, -510), own(u + 90, -475)]), 8);
    }
    // Central helm compass & engine telegraph dial
    plan.add(HULL.deep, deck, 420, (path) => addEllipse(path, cx, cy, 400, 400));
    plan.add(HULL.light, deck, 380, (path) => addEllipse(path, cx, cy, 355, 355));
    plan.add(HULL.dark, deck, 320, (path) => addEllipse(path, cx, cy, 300, 300));
    for (let k = 0; k < 8; k++) {
        const a = k * PI2 / 8;
        plan.add(k % 2 ? HULL.pale : RUST, deck, 310, (path) => addLine(path, [[cx + 85 * Math.cos(a), cy + 85 * Math.sin(a)], [cx + 285 * Math.cos(a), cy + 285 * Math.sin(a)]]), 18);
    }
    plan.add(WOOD.light, deck, 120, (path) => addEllipse(path, cx, cy, 102, 102));
    plan.add(HULL.deep, deck, 60, (path) => addEllipse(path, cx, cy, 46, 46));
    discs.push({ x: cx, y: cy, r: 1780 });

    // Secondary aft engine-grate deck south of the cabin islands
    const aft = rel(-5.5, 5), [ax, ay] = aft;
    if (free(aft, 420)) {
        const aOwn = frame(aft, 0);
        plan.add(HULL.deep, aft, 1300, quad(aOwn, -1180, -440, 1180, 440));
        plan.add(HULL.dark, aft, 1240, quad(aOwn, -1120, -390, 1120, 390));
        plan.add(HULL.mid, aft, 1180, (path) => {
            for (let u = -960; u <= 960; u += 192) addLine(path, [aOwn(u, -365), aOwn(u, 365)]);
            addLine(path, [aOwn(-1080, 0), aOwn(1080, 0)]);
        }, 12);
        plan.add(RUST, aft, 460, quad(aOwn, -360, -210, 360, 210));
        for (const u of [-1320, 1320]) {
            const p = aOwn(u, 0);
            if (free(p, 90)) bollard(plan, p, 52);
        }
        discs.push({ x: ax, y: ay, r: 1420 });
    }

    // Armored cabin superstructure roofs on the two free-standing rectangular hull islands
    for (const isl of freeWalls(bx, by, 9000, map)) {
        const spot: Spot = [isl.x, isl.y], cOwn = frame(spot, 0);
        const hl = Math.min(isl.r * .74, 1120), hw = Math.min(isl.r * .48, 680);
        top.add(HULL.deep, spot, hl + 120, quad(cOwn, -hl, -hw, hl, hw));
        top.add(HULL.mid, spot, hl + 60, quad(cOwn, -hl * .92, -hw * .86, hl * .92, hw * .86));
        top.add(HULL.light, spot, hl, (path) => {
            for (let u = -hl * .72; u <= hl * .72; u += 260) addLine(path, [cOwn(u, -hw * .8), cOwn(u, hw * .8)]);
        }, 18);
        top.add(HULL.deep, spot, 260, (path) => addEllipse(path, isl.x, isl.y, 220, 220));
        top.add(RUST, spot, 180, (path) => addEllipse(path, isl.x, isl.y, 150, 150));
        topDiscs.push({ x: isl.x, y: isl.y, r: hl + 140 });
    }
    const wall = onWalls(map, topDiscs);

    return {
        x: bx, y: by, reach: 9200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Fleet Grave: sweeping frozen ship ribcages around the wreckbay lake and wrecked deck tops on the flanking hull islands. */
function fleetGrave(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at), top = new Plan(at), topDiscs: Disc[] = [];
    const free = onGround(map), noText = textGuard(map), clear = clearOfMarks(map), discs: Disc[] = [];
    const lake = nearestLake(middle[0], middle[1], map);
    const rel = (dc: number, dr: number): Spot => [lake.x + dc * CELL, lake.y + dr * CELL];

    // Half-buried ship skeletons along the open frost-iron beaches around the basin (clear of water, text [48, 111], checkpoint [61, 108])
    for (const [dc, dr, angle, len, w, seed] of [
        [-8.2, -10.8, -.78, 1280, 300, 21],
        [6.8, -8.2, .68, 1120, 280, 22],
        [-11.4, 4.4, 1.18, 1180, 285, 23],
        [-3.4, 9.6, .14, 1240, 295, 24],
        [10.2, -1.6, -1.42, 1160, 280, 25],
        [4.8, 7.6, -.66, 1100, 270, 26],
    ] as const) {
        const spot = rel(dc, dr);
        if (!noText(spot, 360) || !clear(spot, 450)) continue;
        shipRibs(plan, spot, angle, len, w, seed, (p, r) => free(p, r) && noText(p, 280) && clear(p, 420));
        discs.push({ x: spot[0], y: spot[1], r: len * .55 });
    }

    // Submerged dark-iron ship ribs visible inside the Fleet Grave water basin
    const wCenter: Spot = [lake.x, lake.y], ownW = frame(wCenter, -.78);
    over.add("#183347", wCenter, 1360, quad(ownW, -1120, -28, 1120, 28));
    for (let k = -4; k <= 4; k++) {
        const u = k * 220;
        over.add("#2c4c63", ownW(u, 0), 420, (path) => {
            addCurve(path, [ownW(u, -320), ownW(u + 42, 0), ownW(u, 320)]);
        }, 28);
    }

    // Wrecked ship hull superstructure tops on the flanking free-standing hull islands
    for (const [idx, isl] of freeWalls(lake.x, lake.y, 12500, map).entries()) {
        const spot: Spot = [isl.x, isl.y], a = -.78 + (idx % 2 ? .08 : -.08);
        const ownH = frame(spot, a), hl = Math.min(isl.r * .78, 860), hw = Math.min(isl.r * .38, 340);
        top.add(HULL.deep, spot, hl + 120, quad(ownH, -hl, -hw, hl, hw));
        top.add(HULL.mid, spot, hl + 60, quad(ownH, -hl * .92, -hw * .82, hl * .92, hw * .82));
        top.add(HULL.light, spot, hl + 40, (path) => {
            for (let u = -hl * .75; u <= hl * .75; u += 180) addLine(path, [ownH(u, -hw * .78), ownH(u, hw * .78)]);
        }, 18);
        top.add(RUST, spot, hl * .5, quad(ownH, -hl * .28, -hw * .5, hl * .24, hw * .5));
        if (idx % 2 === 0) top.add(HULL.deep, spot, 150, (path) => addEllipse(path, ...ownH(hl * .48, 0), 95, 95));
        topDiscs.push({ x: isl.x, y: isl.y, r: hl + 140 });
    }
    const wall = onWalls(map, topDiscs);

    return {
        x: lake.x, y: lake.y, reach: 12000,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintOver: (ctx, area) => over.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Rift Belt: sealed deep-ice crevasse fissures spanned by lashed wooden duckboard catwalks and iceberg ridge island tops. */
function riftBelt(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), topDiscs: Disc[] = [];
    const free = onGround(map), clear = clearOfMarks(map), discs: Disc[] = [];
    const base = snapCell(middle), [cx, cy] = base;
    const rel = (dc: number, dr: number): Spot => [cx + dc * CELL, cy + dr * CELL];

    // Sealed crevasse fissures across the inner R=52 ice-bridge ring (clear of checkpoints [80, 76], [116, 98], [143, 76])
    const rifts: readonly (readonly [Spot, Spot, number])[] = [
        [rel(-26, -36), rel(-21, -32), 1],
        [rel(-16, -39), rel(-11, -34), 2],
        [rel(-26, -30), rel(-20, -28), 3],
        [rel(-28, -20), rel(-22, -21), 4],
        [rel(-15, -21), rel(-9, -19), 5],
        [rel(-25, -11), rel(-19, -9), 6],
        [rel(-14, 0), rel(-9, 4), 7],
        [rel(-3, 4), rel(2, 7), 8],
        [rel(1, 16), rel(8, 17), 9],
        [rel(22, 16), rel(28, 18), 10],
        [rel(32, 17), rel(38, 15), 11],
    ];
    for (const [a, b, seed] of rifts) {
        const pts = along([a, b], 110).map((p, i): Spot => [
            p.x + (hash(seed, i, 2071) - .5) * 75,
            p.y + (hash(seed, i, 2072) - .5) * 75,
        ]).filter((p) => free(p, 65) && clear(p, 480));
        if (pts.length < 3) continue;
        const mid = pts[pts.length >> 1], reach = Math.max(...pts.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + 160;
        plan.add(ICE.dark, mid, reach, (path) => addSplinter(path, pts, (t) => 52 * Math.sin(Math.PI * (.08 + .84 * t)) + 10));
        plan.add(ICE.deep, mid, reach, (path) => addSplinter(path, pts, (t) => 28 * Math.sin(Math.PI * (.1 + .8 * t)) + 4));
        plan.add(ABYSS.deep, mid, reach, (path) => addSplinter(path, pts, (t) => 11 * Math.sin(Math.PI * (.15 + .7 * t))));
        // Lash a perpendicular wooden duckboard bridge right across the middle of the crevasse
        const p0 = pts[Math.max(0, (pts.length >> 1) - 1)], p1 = pts[Math.min(pts.length - 1, (pts.length >> 1) + 1)];
        const crossAngle = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) + Math.PI / 2;
        if (free(mid, 155) && clear(mid, 500)) duckboard(plan, mid, crossAngle, 220, 120, 30 + seed);
        discs.push({ x: mid[0], y: mid[1], r: reach * .75 });
    }

    // Iceberg ridge & wedged cargo planks on the five free-standing circular floe islands along the inner ring
    for (const [idx, isl] of freeWalls(cx, cy, 24000, map, 3 * CELL).entries()) {
        const spot: Spot = [isl.x, isl.y], r = Math.min(isl.r * .62, 460);
        const own = frame(spot, .4 + idx * .55);
        top.add(ICE.deep, spot, r + 60, (path) => addPolygon(path, isl.x, isl.y, 7, .3 + idx * .4, r));
        top.add(ICE.pale, spot, r, (path) => addPolygon(path, isl.x, isl.y, 7, .3 + idx * .4, r * .74));
        top.add(WOOD.mid, spot, r * .8, quad(own, -r * .68, -46, r * .68, 46));
        topDiscs.push({ x: isl.x, y: isl.y, r: r + 80 });
    }
    const wall = onWalls(map, topDiscs);

    return {
        x: cx, y: cy, reach: 24500,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Deep Shelf: submerged bathymetric sounding arcs and bolted deep-ice survey hatches. */
function deepShelf(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), clear = clearOfMarks(map), discs: Disc[] = [];
    const base = snapCell(middle), [bx, by] = base;
    const rel = (dc: number, dr: number): Spot => [bx + dc * CELL, by + dr * CELL];

    // Curved flat depth-contour shelves sweeping across the wide abyssal shelf east of the rift
    const anchor = rel(5.5, 4.5), [ax, ay] = anchor;
    for (const [r, color] of [[2550, ABYSS.mid], [1980, ABYSS.dark], [1420, ABYSS.light], [900, ABYSS.mid]] as const) {
        plan.add(color, anchor, r + 40, (path) => {
            for (const [a, b] of parts(6, .16, .3)) {
                path.moveTo(ax + r * Math.cos(a), ay + r * Math.sin(a));
                path.arc(ax, ay, r, a, b);
            }
        }, 20);
    }

    // Bolted bathymetric sounding-well hatches in the deep ice
    for (const [dc, dr, angle] of [
        [5.5, 4.5, .2],
        [2.5, 10.5, -.35],
        [8.5, 8.5, .12],
        [3.5, -2.5, -.24],
        [-1.5, -9.5, .3],
    ] as const) {
        const spot = rel(dc, dr);
        if (!free(spot, 195) || !clear(spot, 450)) continue;
        plan.add(ABYSS.deep, spot, 175, (path) => addPolygon(path, spot[0], spot[1], 8, angle, 160));
        plan.add(HULL.mid, spot, 145, (path) => addEllipse(path, spot[0], spot[1], 130, 130));
        plan.add(ABYSS.dark, spot, 110, (path) => addEllipse(path, spot[0], spot[1], 95, 95));
        plan.add(HULL.pale, spot, 110, (path) => {
            for (let k = 0; k < 4; k++) {
                const a = angle + k * Math.PI / 2;
                addLine(path, [[spot[0] + 30 * Math.cos(a), spot[1] + 30 * Math.sin(a)], [spot[0] + 92 * Math.cos(a), spot[1] + 92 * Math.sin(a)]]);
            }
        }, 12);
        discs.push({ x: spot[0], y: spot[1], r: 210 });
    }

    return { x: bx, y: by, reach: 10800, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** Ice Vault: Ultra dead-end deep-ice vault chamber with terraced hex seals, frozen cargo hatches and floe-pillar caps. */
function iceVault(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), topDiscs: Disc[] = [];
    const free = onGround(map), discs: Disc[] = [];
    const base = snapCell(middle), [bx, by] = base;
    const rel = (dc: number, dr: number): Spot => [bx + dc * CELL, by + dr * CELL];

    const addVaultSeal = (center: Spot, scale: number): void => {
        const [cx, cy] = center;
        if (!free(center, 360 * scale)) return;
        plan.add(ABYSS.deep, center, 1020 * scale, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 1000 * scale));
        plan.add(ABYSS.dark, center, 900 * scale, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 880 * scale));
        plan.add(ABYSS.mid, center, 720 * scale, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 700 * scale));
        for (let k = 0; k < 6; k++) {
            const a = k * PI2 / 6 + Math.PI / 6, own = frame(center, a);
            plan.add(ABYSS.pale, center, 900 * scale, quad(own, 320 * scale, -22 * scale, 850 * scale, 22 * scale));
        }
        plan.add(HULL.deep, center, 390 * scale, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 370 * scale));
        plan.add(HULL.mid, center, 325 * scale, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 305 * scale));
        plan.add(ABYSS.pale, center, 275 * scale, (path) => addEllipse(path, cx, cy, 235 * scale, 235 * scale), 15);
        plan.add(HULL.deep, center, 195 * scale, (path) => {
            for (let k = 0; k < 6; k++) {
                const a = k * PI2 / 6;
                addLine(path, [[cx, cy], [cx + 175 * scale * Math.cos(a), cy + 175 * scale * Math.sin(a)]]);
            }
        }, 18);
        plan.add(ICE.light, center, 80 * scale, (path) => addEllipse(path, cx, cy, 64 * scale, 64 * scale));
        discs.push({ x: cx, y: cy, r: 1080 * scale });
    };

    // Main vault seal in the open chamber between the two floe pillars, plus a southern sister hatch
    addVaultSeal(rel(1.0, -7.5), 1.18);
    addVaultSeal(rel(.5, 11.5), .96);

    // Deep-ice cap seals on the two free-standing floe pillars
    for (const isl of freeWalls(bx, by, 12000, map, 3 * CELL)) {
        const spot: Spot = [isl.x, isl.y], r = Math.min(isl.r * .64, 480);
        top.add(ABYSS.deep, spot, r + 40, (path) => addPolygon(path, isl.x, isl.y, 6, Math.PI / 6, r));
        top.add(ABYSS.pale, spot, r, (path) => addPolygon(path, isl.x, isl.y, 6, Math.PI / 6, r * .76));
        top.add(HULL.dark, spot, r * .5, (path) => addEllipse(path, isl.x, isl.y, r * .36, r * .36));
        topDiscs.push({ x: isl.x, y: isl.y, r: r + 60 });
    }
    const wall = onWalls(map, topDiscs);

    return {
        x: bx, y: by, reach: 12000,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Sea's End: Ultra dead-end northern coastal lookout platform with a compass needle locked NE (clear of text [136, 9]). */
function seasEnd(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), topDiscs: Disc[] = [];
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    const base = snapCell(middle), [bx, by] = base;
    const rel = (dc: number, dr: number): Spot => [bx + dc * CELL, by + dr * CELL];

    // Primary coastal lookout observation dial on the eastern terrace (SW of scout wreck [136, 9], dist ~4.2 cells)
    const center = rel(12.5, 1.5), [cx, cy] = center;
    const [pc, pr] = map.toPlan(cx, cy);
    plan.add(ABYSS.deep, center, 1060, (path) => addPolygon(path, cx, cy, 12, 0, 1040));
    plan.add(ABYSS.dark, center, 980, (path) => addPolygon(path, cx, cy, 12, 0, 960));
    plan.add(ABYSS.mid, center, 780, (path) => addEllipse(path, cx, cy, 760, 760));
    plan.arch(ABYSS.pale, [pc, pr], 790, 930, parts(24, .03));
    // Compass ticks and a single bright pale-ice sightline locked strictly NE (-PI/4) toward the far-shore light
    plan.add(ABYSS.deep, center, 760, (path) => {
        for (let k = 0; k < 16; k++) {
            const a = k * PI2 / 16, r0 = k % 4 === 0 ? 520 : 630;
            addLine(path, [[cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)], [cx + 740 * Math.cos(a), cy + 740 * Math.sin(a)]]);
        }
    }, 12);
    const ne = frame(center, -Math.PI / 4);
    plan.add(HULL.deep, center, 860, closed([ne(-360, -44), ne(590, -44), ne(770, 0), ne(590, 44), ne(-360, 44)]));
    plan.add(ICE.pale, center, 780, closed([ne(-300, -24), ne(560, -24), ne(710, 0), ne(560, 24), ne(-300, 24)]));
    plan.add(HULL.dark, center, 130, (path) => addEllipse(path, cx, cy, 105, 105));
    plan.add(ICE.pale, center, 65, (path) => addEllipse(path, cx, cy, 46, 46));
    discs.push({ x: cx, y: cy, r: 1120 });

    // Western auxiliary bearing ring along the long northern cape
    const westDial = rel(-12.5, -3.5), [wx, wy] = westDial;
    if (free(westDial, 320) && noText(westDial, 360)) {
        plan.add(ABYSS.deep, westDial, 660, (path) => addPolygon(path, wx, wy, 12, 0, 640));
        plan.add(ABYSS.mid, westDial, 540, (path) => addEllipse(path, wx, wy, 520, 520));
        const wne = frame(westDial, -Math.PI / 4);
        plan.add(ICE.pale, westDial, 500, closed([wne(-180, -16), wne(360, -16), wne(460, 0), wne(360, 16), wne(-180, 16)]));
        plan.add(HULL.dark, westDial, 80, (path) => addEllipse(path, wx, wy, 64, 64));
        discs.push({ x: wx, y: wy, r: 700 });
    }

    // Coastal lookout beacon caps on the three aligned floe pillars
    for (const isl of freeWalls(bx, by, 14000, map, 3 * CELL)) {
        const spot: Spot = [isl.x, isl.y], r = Math.min(isl.r * .62, 460);
        top.add(ABYSS.deep, spot, r + 40, (path) => addPolygon(path, isl.x, isl.y, 12, 0, r));
        top.add(HULL.mid, spot, r, (path) => addEllipse(path, isl.x, isl.y, r * .72, r * .72));
        top.add(ICE.pale, spot, r * .45, (path) => addEllipse(path, isl.x, isl.y, r * .34, r * .34));
        topDiscs.push({ x: isl.x, y: isl.y, r: r + 60 });
    }
    const wall = onWalls(map, topDiscs);

    return {
        x: bx, y: by, reach: 13200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Boss Arena: icebreaker shipping-lane drydock ice floor with keel-score tracks and flanking steel dock piers. */
function icebreakerDock(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at);
    const { x, y, radius: R } = map.boss, middle = map.toPlan(x, y);
    const own = frame([x, y], -.18);

    // Broad octagonal drydock ice basin
    plan.add(ABYSS.deep, [x, y], R * 1.03, (path) => addPolygon(path, x, y, 8, Math.PI / 8, R * 1.01));
    plan.add(ABYSS.dark, [x, y], R * .97, (path) => addPolygon(path, x, y, 8, Math.PI / 8, R * .95));
    plan.add(ABYSS.mid, [x, y], R * .9, (path) => addPolygon(path, x, y, 8, Math.PI / 8, R * .88));

    // Heavy steel drydock bumper kerbs along port and starboard edges
    for (const side of [-1, 1]) {
        plan.add(HULL.deep, own(0, side * R * .62), R * .76, quad(own, -R * .54, side * R * .62 - 52, R * .54, side * R * .62 + 52));
        plan.add(HULL.mid, own(0, side * R * .62), R * .72, quad(own, -R * .51, side * R * .62 - 32, R * .51, side * R * .62 + 32));
        for (let k = -3; k <= 3; k++) bollard(plan, own(k * R * .15, side * R * .62), 44);
    }

    // Scored icebreaker shipping lane down the center (parallel hull grooves & broken-ice chevrons)
    for (const v of [-520, -280, 280, 520]) {
        plan.add(ABYSS.light, [x, y], R * .88, (path) => addLine(path, [own(-R * .74, v), own(R * .74, v)]), 16);
    }
    for (const u of [-1350, -820, 820, 1350]) {
        plan.add(ABYSS.pale, own(u, 0), 560, (path) => addLine(path, [own(u - 160, -340), own(u + 160, 0), own(u - 160, 340)]), 18);
    }

    // Central flat wedge-bow Icebreaker emblem (low contrast so red charge lanes and Boss remain ultra-clear)
    plan.ring(HULL.mid, middle, R * .34, 24);
    plan.add(ABYSS.dark, [x, y], R * .33, (path) => addEllipse(path, x, y, R * .31, R * .31));
    plan.add(HULL.light, [x, y], R * .28, closed([own(-R * .22, -R * .16), own(R * .06, -R * .16), own(R * .24, 0), own(R * .06, R * .16), own(-R * .22, R * .16), own(-R * .14, 0)]));
    plan.add(ABYSS.pale, [x, y], R * .22, closed([own(-R * .04, -R * .07), own(R * .18, 0), own(-R * .04, R * .07)]));

    return {
        x, y, reach: R * 1.35,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < R * 1.03 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Historic convoy track ruts and ice-route marker stakes linking Frozen Sea routes. */
export function frozenseaWays(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), clear = clearOfMarks(map), tracks: Point[] = [];
    const routes: readonly (readonly Spot[])[] = [
        // Southern outer coast: Ice Landing -> Old Lane
        [at(28, 157), at(40, 160), at(54, 160), at(66, 156), at(78, 158), at(92, 162), at(104, 158)],
        // Western coast: Ice Landing -> Frozen Dock -> Ice Causeway
        [at(16, 146), at(12, 135), at(11, 122), at(16, 112), at(26, 105), at(26, 95), at(36, 88), at(38, 76), at(36, 66)],
        // Outer R=88 ice-bridge arc: Old Lane -> Ice Bridges -> Frozen Dock
        [at(105, 148), at(105, 138), at(98, 131), at(86, 127), at(76, 125), at(67, 115), at(56, 100), at(46, 88), at(40, 74)],
        // Northwest route: Ice Causeway -> North Beacon -> Flume approach
        [at(36, 56), at(38, 48), at(36, 38), at(38, 30), at(48, 27), at(58, 28), at(76, 27), at(84, 27), at(96, 30)],
        // Southeast bay: Old Lane -> eastern bay
        [at(118, 155), at(132, 154), at(146, 149), at(156, 140), at(162, 126), at(163, 114)],
        // Inner R=52 Rift Belt arc: west Rift Belt -> south Rift Belt -> Deep Shelf
        [at(74, 48), at(74, 58), at(78, 68), at(86, 78), at(98, 88), at(114, 94), at(130, 94), at(142, 84)],
    ];

    const flushRuts = (pts: Point[]) => {
        if (pts.length < 3) return;
        const biome = map.at(pts[0].x, pts[0].y)?.area.biome;
        const color = biome === "wreckbay" ? "#778b96" : biome === "abyssshelf" ? "#557188" : "#a3c0d3";
        convoyRuts(plan, pts, 36, color, 9);
    };

    for (const [rIdx, route] of routes.entries()) {
        const line = bent(along(route, 115), 10);
        const openPts: Point[] = [];
        for (let i = 0; i < line.length; i++) {
            const p = line[i];
            const jx = (hash(rIdx, i, 2091) - .5) * 26, jy = (hash(rIdx, i, 2092) - .5) * 26;
            const pt: Point = { x: p.x + jx, y: p.y + jy }, spot: Spot = [pt.x, pt.y];
            // Break ruts naturally across blown snowdrifts so they read as weathered tracks, not train rails
            const weatheredBreak = (i % 13) >= 10;
            if (!weatheredBreak && free(spot, 120) && noText(spot, 280) && clear(spot, 420)) {
                openPts.push(pt);
                tracks.push(pt);
                if (i % 11 === 5 && i > 0 && i < line.length - 1) {
                    const a = Math.atan2(line[i + 1].y - line[i - 1].y, line[i + 1].x - line[i - 1].x);
                    const side = rIdx % 2 ? 150 : -150;
                    const mark = frame(spot, a)(0, side);
                    if (free(mark, 80) && noText(mark, 280) && clear(mark, 420)) {
                        plan.add(HULL.deep, mark, 45, (path) => addPolygon(path, mark[0], mark[1], 4, a, 32));
                        plan.add(WOOD.light, mark, 30, (path) => addEllipse(path, mark[0], mark[1], 16, 16));
                    }
                }
            } else {
                flushRuts(openPts);
                openPts.length = 0;
            }
        }
        flushRuts(openPts);
    }

    const near = nearTo(tracks);
    return {
        x: 0, y: 0, reach: map.width,
        covers: (x, y, reach) => near(x, y, Math.min(CELL, 110 + reach)),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** By the English names of Frozen Sea spawn areas. */
export const FROZENSEA_LANDMARKS: LandmarkMakers = {
    "Ice Landing": (_, at, map) => iceLanding(at, map),
    "Old Lane": (middle, at, map) => oldLane(middle, at, map),
    "Ice Bridges": (middle, at, map) => iceBridges(middle, at, map),
    "Ice Causeway": (middle, at, map) => iceCauseway(middle, at, map),
    "Frozen Dock": (middle, at, map) => frozenDock(middle, at, map),
    "North Beacon": (middle, at, map) => northBeacon(middle, at, map),
    "Flume": (middle, at, map) => flume(middle, at, map),
    "Flagship Bridge": (middle, at, map) => flagshipBridge(middle, at, map),
    "Fleet Grave": (middle, at, map) => fleetGrave(middle, at, map),
    "Rift Belt": (middle, at, map) => riftBelt(middle, at, map),
    "Deep Shelf": (middle, at, map) => deepShelf(middle, at, map),
    "Ice Vault": (middle, at, map) => iceVault(middle, at, map),
    "Sea's End": (middle, at, map) => seasEnd(middle, at, map),
    "Boss Arena": (_, at, map) => icebreakerDock(at, map),
};

// What the convoys and the ice left between the places

const anywhere = (): boolean => true;

/** A crack in the pack ice that froze shut again, with a duckboard across it. */
const crevasse: Prop = {
    w: 1050, h: 230,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), long = 760 + 240 * random(0);
        const pts = Array.from({ length: 13 }, (_, i): Spot => own(-long + long * i / 6, 110 * (random(10 + i) - .5) + 60 * Math.sin(i * .7 + 6 * random(1))));
        plan.add(ICE.dark, spot, long + 60, (path) => addSplinter(path, pts, (t) => 50 * Math.sin(Math.PI * (.06 + .88 * t)) + 8));
        plan.add(ICE.deep, spot, long + 60, (path) => addSplinter(path, pts, (t) => 27 * Math.sin(Math.PI * (.08 + .84 * t)) + 4));
        plan.add(ABYSS.deep, spot, long + 60, (path) => addSplinter(path, pts, (t) => 11 * Math.sin(Math.PI * (.12 + .76 * t))));
        if (random(2) < .7) duckboard(plan, pts[random(3) < .5 ? 5 : 8], angle + Math.PI / 2 + .3 * (random(4) - .5), 205, 110, seedOf(random));
    },
};
/** Slabs that the pressure of the sea has pushed up below a wall of ice. */
export const pressureRidge = (pale: string, light: string, edge: string): Prop => ({
    w: 720, h: 170, wall: true, often: 1.2,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), n = 7;
        for (let k = 0; k < n; k++) {
            const u = -610 + 1220 * (k + .2 + .6 * random(k)) / n, r = 62 + 70 * random(10 + k) * Math.sin(Math.PI * (k + 1) / (n + 1)), at0 = own(u, 110 * (random(20 + k) - .6));
            const slab = (size: number, lift: number) => (path: Path2D): void => addPolygon(path, at0[0], at0[1] + lift, 5, angle + random(30 + k) * PI2, (i) => size * (.72 + .5 * random(40 + 5 * k + i)));
            plan.add(edge, at0, r * 1.4, slab(r * 1.12, 8));
            plan.add(k % 3 ? light : pale, at0, r * 1.3, slab(r, 0));
        }
    },
});
/** Ruts of a lorry that left the lane and came back to it. */
const strayRuts = (color: string): Prop => ({
    w: 900, h: 190, often: .9,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 150 * (random(0) < .5 ? -1 : 1);
        convoyRuts(plan, Array.from({ length: 17 }, (_, i) => {
            const [x, y] = own(-880 + 110 * i, bend * Math.cos(i / 16 * Math.PI * (1.2 + random(1))));
            return { x, y };
        }), 36, color, 9);
    },
});
/** A length of duckboard that led somewhere once. */
const lostBoards: Prop = {
    w: 300, h: 130,
    draw(plan, spot, angle, random) {
        duckboard(plan, spot, angle, 190 + 60 * random(0), 92, seedOf(random));
        if (random(1) < .6) bollard(plan, frame(spot, angle)(278, 70), 32);
    },
};
/** The floor of a shelter: two timber frames, and the marks where its tarpaulin was tied down. */
const shelterFloor: Prop = {
    w: 400, h: 200, wall: true, often: .4,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (const u of [-180, 180]) {
            plan.add(WOOD.dark, own(u, 0), 260, quad(own, u - 158, -122, u + 158, 122));
            for (let k = 0; k < 6; k++) if (random(k + u) > .16) plan.add(k % 2 ? WOOD.light : WOOD.mid, own(u, 0), 260, quad(own, u - 146 + 49 * k, -110, u - 104 + 49 * k, 110));
        }
        plan.add(HULL.dark, spot, 440, (path) => {
            for (const u of [-1, 1]) for (const v of [-1, 1]) {
                addLine(path, [own(u * 345, v * 118), own(u * 385, v * 168)]);
                addEllipse(path, ...own(u * 385, v * 168), 7, 7);
            }
        }, 8);
    },
};
/** Planks of a cargo, frozen in where they fell. */
const frozenPlanks: Prop = {
    w: 200, h: 120, often: .5,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 2 + 3 * random(30); k++) {
            const mid = frame(spot, angle)(60 * (random(k) - .5), -72 + 48 * k), own = frame(mid, angle + .5 * (random(10 + k) - .5)), half = 90 + 70 * random(20 + k);
            plan.add(WOOD.dark, mid, 180, quad(own, -half - 5, -19, half + 5, 19));
            plan.add(k % 2 ? WOOD.light : WOOD.mid, mid, 180, quad(own, -half, -14, half, 14));
        }
    },
};
/** Snow blown up into a drift, with the lines of the wind on it. */
export const snowDrift: Prop = {
    w: 330, h: 150, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), flip = random(0) < .5 ? -1 : 1;
        const loop = (k: number): Spot[] => [own(-320 * k * flip, 40 * k), own(-120 * k * flip, -96 * k), own(120 * k * flip, -110 * k), own(300 * k * flip, -10 * k), own(110 * k * flip, 60 * k), own(-110 * k * flip, 104 * k)];
        plan.add(ICE.mid, spot, 360, (path) => addLoop(path, loop(1).map(([x, y]) => ({ x, y: y + 9 }))));
        plan.add("#e6f2f8", spot, 360, (path) => addLoop(path, loop(1).map(([x, y]) => ({ x, y }))));
        plan.add(ICE.mid, spot, 300, (path) => {
            for (const v of [-52, -14, 26]) addCurve(path, [own((-190 + v) * flip, v + 26), own(-40 * flip, v - 14), own((150 + v) * flip, v + 4)]);
        }, 8);
    },
};
/** Ice that came down from the wall: large pieces next to it, small ones further out. */
const fallenIce: Prop = {
    w: 300, h: 150, wall: true, often: 1.1,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 9; k++) {
            const far = random(k), middle = frame(spot, angle)(-240 + 60 * k, -90 + 200 * far ** 1.5), r = (52 - 30 * far) * (.8 + .4 * random(k + 10)), turn = random(k + 20) * PI2;
            const piece = (share: number) => (path: Path2D): void => addPolygon(path, ...middle, 5, turn, (i) => r * share * (.75 + .4 * random(5 * k + i + 30)));
            plan.add(ICE.dark, middle, 80, piece(1.14));
            plan.add(k % 3 ? "#e3f0f7" : ICE.light, middle, 80, piece(1));
        }
    },
};
/** Ice that the wind along a wall has scoured bare. */
const windScour: Prop = {
    w: 340, h: 120, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        plan.add("#b4cfde", spot, 380, (path) => addLoop(path, ([[-330, 0], [-170, -70], [60, -96], [300, -40], [330, 10], [120, 66], [-140, 74]] as const).map(([u, v]) => {
            const [x, y] = own(u, v * (.8 + .3 * random(1)));
            return { x, y };
        })));
        plan.add("#9dbdcf", spot, 340, (path) => {
            for (let k = 0; k < 5; k++) {
                const from = -250 + 130 * random(k + 2), v = -56 + 26 * k;
                addCurve(path, [own(from, v), own(from + 130, v - 10), own(from + 230 + 120 * random(k + 8), v + 4)]);
            }
        }, 7);
    },
};
/** A stake with a strip of cloth that marked the safe ice. */
const iceStakes: Prop = {
    w: 300, h: 60, often: .8,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (let k = -1; k <= 1; k++) {
            if (random(k + 5) < .2) continue;
            const foot = own(250 * k, 40 * (random(k + 9) - .5));
            plan.add(HULL.deep, foot, 40, (path) => addPolygon(path, ...foot, 4, angle, 30));
            plan.add(WOOD.light, foot, 30, (path) => addEllipse(path, ...foot, 14, 14));
        }
        plan.add(HULL.light, spot, 280, (path) => addCurve(path, [own(-250, 0), own(-120, 34), own(0, 0), own(130, 40), own(210, 22)]), 6);
    },
};

/** A hole in the ice that froze over, its rim of slush still around it. */
export const frozenHole = (rim: string, ice: string, deep: string): Prop => ({
    w: 190, h: 150,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), loop = (r: number) => (path: Path2D): void => addLoop(path, Array.from({ length: 9 }, (_, i) => {
            const a = i * PI2 / 9, d = r * (.86 + .28 * random(i)), [x, y] = own(1.2 * d * Math.cos(a), .9 * d * Math.sin(a));
            return { x, y };
        }));
        plan.add(rim, spot, 230, loop(140));
        plan.add(ice, spot, 200, loop(112));
        plan.add(deep, spot, 160, (path) => {
            addLine(path, [own(-70, -20), own(-10, 12), own(24, -30), own(80, -8)]);
            addLine(path, [own(-10, 12), own(2, 62)]);
        }, 8);
    },
});
/** Splinters of ice where a tank broke through a ridge. */
export const iceSplinters = (pale: string, edge: string): Prop => ({
    w: 210, h: 130, often: 1.2,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (let k = 0; k < 7; k++) {
            const at0 = own(340 * (random(k) - .5), 200 * (random(10 + k) - .5)), a = random(20 + k) * PI2, r = 18 + 38 * random(30 + k) ** 2;
            plan.add(edge, at0, 80, (path) => addPolygon(path, at0[0], at0[1] + 5, 4, a, (i) => r * (i % 2 ? 1.25 : .7)));
            plan.add(pale, at0, 80, (path) => addPolygon(path, ...at0, 4, a, (i) => r * (i % 2 ? 1.12 : .6)));
        }
    },
});
/** Frost that grew into stars. */
export const frostFlowers = (color: string): Prop => ({
    w: 170, h: 130,
    draw(plan, spot, angle, random) {
        plan.add(color, spot, 210, (path) => {
            for (let k = 0; k < 4; k++) {
                const middle = frame(spot, angle)(-110 + 74 * k, 130 * (random(k) - .5)), r = 22 + 26 * random(k + 5);
                for (let i = 0; i < 6; i++) {
                    const own = frame(middle, i * PI2 / 6 + random(k + 10));
                    addLine(path, [own(0, 0), own(r, 0)]);
                    addLine(path, [own(r * .9, -r * .3), own(r * .58, 0), own(r * .9, r * .3)]);
                }
            }
        }, 6);
    },
});
/** Air that was caught in the ice. */
export const caughtAir = (color: string): Prop => ({
    w: 150, h: 120,
    draw(plan, spot, angle, random) {
        plan.add(color, spot, 190, (path) => {
            for (let k = 0; k < 10; k++) {
                const [x, y] = frame(spot, angle)(230 * (random(k) - .5), 180 * (random(k + 11) - .5)), r = 6 + 18 * random(k + 22) ** 2;
                path.moveTo(x + r, y);
                path.arc(x, y, r, 0, PI2);
            }
        }, 6);
    },
});
/** Ice that gave a little, once. */
export const hairCracks = (color: string): Prop => ({
    w: 200, h: 110,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), line = [-180, -70, 40, 170].map((u, k): Spot => own(u, 60 * (random(k) - .5)));
        plan.add(color, spot, 220, (path) => {
            addSplinter(path, line, (t) => 6 * (1 - .7 * t) + 1);
            addSplinter(path, [line[1], own(-30, 50), own(-40, 96)], (t) => 4 * (1 - t) + 1);
            addSplinter(path, [line[2], own(90, -48), own(76, -96)], (t) => 4 * (1 - t) + 1);
        });
    },
});
/** Rust and paint that came off a hull. */
const rustFlakes: Prop = {
    w: 180, h: 120,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 8; k++) {
            const middle = frame(spot, angle)(300 * (random(k) - .5), 180 * (random(k + 9) - .5));
            plan.add(k % 3 ? RUST : HULL.dark, middle, 40, (path) => addPolygon(path, ...middle, 4 + k % 2, random(k + 18) * 6, 10 + 16 * random(k + 27)));
        }
    },
};
/** Marks of a track that turned on the spot. */
const turnMarks = (color: string): Prop => ({
    w: 220, h: 220, often: .9,
    draw(plan, spot, angle, random) {
        const [x, y] = spot;
        plan.add(color, spot, 230, (path) => {
            for (const [r, side] of [[170, 0], [170, 1], [95, 0], [95, 1]]) for (let k = 0; k < 9; k++) {
                if (random(k + r + 20 * side) < .2) continue;
                const a = angle + side * Math.PI + k * .17;
                addLine(path, [[x + (r - 20) * Math.cos(a), y + (r - 20) * Math.sin(a)], [x + (r + 20) * Math.cos(a), y + (r + 20) * Math.sin(a)]]);
            }
        }, 9);
    },
});

/** The ribs of a ship that sank into the iron shore. */
const shoreRibs: Prop = {
    w: 620, h: 300,
    draw(plan, spot, angle, random) {
        shipRibs(plan, spot, angle, 900 + 180 * random(0), 190 + 60 * random(1), seedOf(random), anywhere);
    },
};
/** Plates of a hull, one row of rivets along each edge. */
const hullPlates: Prop = {
    w: 330, h: 190, wall: true, often: 1.3,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 3; k++) {
            const mid = frame(spot, angle)([-160, 130, 20][k], [30, -40, 50][k]), own = frame(mid, angle + .6 * (random(k) - .5)), w = 155 - 22 * k, h = 92 - 8 * k;
            plan.add(HULL.deep, mid, 200, quad(own, -w - 7, -h - 7, w + 7, h + 7));
            plan.add(k === 1 && random(5) < .7 ? RUST : k ? HULL.light : HULL.mid, mid, 190, quad(own, -w, -h, w, h));
            plan.add(HULL.dark, mid, 190, (path) => {
                addLine(path, [own(-w, h * .1), own(w, h * .1)]);
                for (let i = 0; i < 6; i++) for (const v of [-h + 16, h - 16]) addEllipse(path, ...own(-w + 22 + i * (2 * w - 44) / 5, v), 3, 3);
            }, 7);
        }
    },
};
/** An anchor at the end of its chain. */
const shipAnchor: Prop = {
    w: 620, h: 200, often: .8,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 110 * (random(0) - .5);
        for (let k = 0; k < 11; k++) {
            const u = -40 + 58 * k, link = own(u, bend * Math.sin(k * .55));
            plan.add(k % 2 ? HULL.light : HULL.dark, link, 50, (path) => addEllipse(path, ...link, 31, k % 2 ? 6 : 17, angle + .4 * Math.cos(k * .55) * bend / 110), 11);
        }
        const iron = (path: Path2D): void => {
            addLine(path, [own(-90, 0), own(-500, 0)]);
            addLine(path, [own(-170, -105), own(-170, 105)]);
            addCurve(path, [own(-380, -172), own(-500, -150), own(-520, 0), own(-500, 150), own(-380, 172)]);
        };
        plan.add(HULL.deep, spot, 640, iron, 46);
        plan.add(HULL.mid, spot, 640, iron, 24);
        plan.add(HULL.deep, spot, 640, (path) => {
            for (const v of [-1, 1]) closed([own(-420, v * 130), own(-330, v * 178), own(-430, v * 205)])(path);
        });
    },
};
/** Rails of a slipway on their sleepers, bent at one end. */
const slipRails: Prop = {
    w: 880, h: 150, wall: true, often: .8,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), off = 90 + 60 * random(0);
        for (let k = 0; k < 7; k++) if (random(k) > .14) plan.add(k % 3 ? WOOD.dark : WOOD.mid, own(-720 + 215 * k, 0), 150, quad(frame(own(-720 + 215 * k, 0), angle + .16 * (random(10 + k) - .5)), -30, -128, 30, 128));
        for (const v of [-70, 70]) {
            plan.add(HULL.deep, spot, 900, (path) => addCurve(path, [own(-860, v), own(300, v), own(600, v), own(840, v - off)]), 26);
            plan.add(HULL.pale, spot, 900, (path) => addCurve(path, [own(-860, v), own(300, v), own(600, v), own(840, v - off)]), 9);
        }
    },
};
/** Bollards along a quay that is gone. */
const quayRow: Prop = {
    w: 330, h: 70, wall: true, often: .8,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        plan.add(HULL.light, spot, 330, (path) => addCurve(path, [own(-250, 0), own(-120, 52), own(0, 40 * random(0)), own(140, 58), own(250, 0)]), 12);
        for (const u of [-250, 250]) if (u < 0 || random(1) > .3) bollard(plan, own(u, 0), 50);
    },
};

/** Lines of the same depth, engraved by those who sounded the shelf, and a few of their numbers as strokes. */
const depthLines: Prop = {
    w: 820, h: 420,
    draw(plan, spot, angle, random) {
        const [x, y] = frame(spot, angle)(0, 820), a = angle - Math.PI / 2;
        for (let k = 0; k < 4; k++) {
            const r = 560 + 190 * k, wide = .62 + .22 * random(k), turn = a + .3 * (random(5 + k) - .5);
            plan.add(k % 2 ? ABYSS.dark : ABYSS.light, spot, 950, (path) => {
                for (const [from, to] of [[-wide, -.07], [.07, wide]]) {
                    path.moveTo(x + r * Math.cos(turn + from), y + r * Math.sin(turn + from));
                    path.arc(x, y, r, turn + from, turn + to);
                }
            }, 18);
            plan.add(ABYSS.pale, spot, 950, (path) => {
                for (let i = -1; i <= k % 3 - 1; i++) addLine(path, [[x + (r - 24) * Math.cos(turn + i * .03), y + (r - 24) * Math.sin(turn + i * .03)], [x + (r + 24) * Math.cos(turn + i * .03), y + (r + 24) * Math.sin(turn + i * .03)]]);
            }, 8);
        }
    },
};
/** A hole for the sounding lead, bolted shut. */
const soundingHatch: Prop = {
    w: 185, h: 185, often: .8,
    draw(plan, spot, angle) {
        const [x, y] = spot;
        plan.add(ABYSS.deep, spot, 175, (path) => addPolygon(path, x, y, 8, angle, 160));
        plan.add(HULL.mid, spot, 145, (path) => addEllipse(path, x, y, 128, 128));
        plan.add(ABYSS.dark, spot, 110, (path) => addEllipse(path, x, y, 95, 95));
        plan.add(HULL.light, spot, 110, (path) => {
            for (let k = 0; k < 4; k++) addLine(path, [[x + 30 * Math.cos(angle + k * PI2 / 4), y + 30 * Math.sin(angle + k * PI2 / 4)], [x + 90 * Math.cos(angle + k * PI2 / 4), y + 90 * Math.sin(angle + k * PI2 / 4)]]);
        }, 12);
    },
};
/** Where something heavy came down on the deep ice. */
const iceStar: Prop = {
    w: 470, h: 470, often: .9,
    draw(plan, spot, angle, random) {
        const [x, y] = spot;
        plan.add(ABYSS.dark, spot, 260, (path) => addPolygon(path, x, y, 9, angle, (i) => 130 + 70 * random(i)));
        for (let k = 0; k < 8; k++) {
            const a = angle + (k + .5 * random(20 + k)) * PI2 / 8, far = 250 + 210 * random(30 + k);
            plan.add(k % 3 ? ABYSS.light : ABYSS.pale, spot, far + 20, (path) => addSplinter(path, [
                [x + 46 * Math.cos(a), y + 46 * Math.sin(a)], [x + far * .55 * Math.cos(a + .16), y + far * .55 * Math.sin(a + .16)], [x + far * Math.cos(a - .05), y + far * Math.sin(a - .05)],
            ], (t) => 15 * (1 - .9 * t)));
        }
    },
};
/** A crate of batteries for the lamps along the coast. */
const batteryCase: Prop = {
    w: 360, h: 110, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), flip = random(0) < .5 ? -1 : 1;
        plan.add(ABYSS.deep, spot, 370, (path) => addCurve(path, [own(0, 30), own(160 * flip, 60), own(270 * flip, 20), own(350 * flip, 40 * random(1))]), 13);
        plan.add(HULL.deep, own(-100 * flip, 0), 230, quad(own, -100 * flip - 190, -92, -100 * flip + 190, 92));
        plan.add(HULL.mid, own(-100 * flip, 0), 220, quad(own, -100 * flip - 174, -76, -100 * flip + 174, 76));
        for (let k = 0; k < 4; k++) plan.add(random(5 + k) < .2 ? RUST : ABYSS.mid, own(-100 * flip, 0), 220, quad(own, -100 * flip - 158 + 82 * k, -58, -100 * flip - 88 + 82 * k, 58));
    },
};

const DEEP = [depthLines, iceStar, pressureRidge(ABYSS.pale, ABYSS.light, ABYSS.deep), soundingHatch, batteryCase, iceStakes, hullPlates,
    frozenHole(ABYSS.light, ABYSS.dark, ABYSS.deep), iceSplinters(ABYSS.pale, ABYSS.deep), turnMarks(ABYSS.mid), frostFlowers(ABYSS.pale), caughtAir(ABYSS.pale), hairCracks(ABYSS.deep)];
/** What lies about between the places, by the ground. */
export const frozenseaDress = dressing("frozensea", {
    packice: [crevasse, strayRuts("#a3c0d3"), pressureRidge(ICE.pale, ICE.light, ICE.dark), lostBoards, shelterFloor, snowDrift, fallenIce, windScour, iceStakes, frozenPlanks,
        frozenHole("#e6f2f8", ICE.mid, ICE.dark), iceSplinters("#eaf5fa", ICE.dark), turnMarks("#a9c5d6"), frostFlowers("#eef7fb"), caughtAir("#a3c0d3"), hairCracks("#8fb0c6")],
    wreckbay: [shoreRibs, shipAnchor, slipRails, hullPlates, quayRow, frozenPlanks, turnMarks("#778b96"), iceSplinters(HULL.light, HULL.deep), rustFlakes],
    abyssshelf: DEEP,
    "Boss Arena": DEEP,
}, { abyssshelf: 1.35, "Boss Arena": 1.2 });
