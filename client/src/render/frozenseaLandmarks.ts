import { textPlaces } from "../../../shared/src/story";
import type { Point } from "../../../shared/src/wallOutline";
import { hash } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { addCurve, addEllipse, addLine, addPolygon, addSplinter, Region, type WorldRect } from "./groundShapes";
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

/** Clips wall-top details strictly inside the dark wall outline. */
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

/** Keeps landmark props clear of all Frozen Sea story text points. */
function textGuard(map: ZoneMap): (spot: Spot, pad?: number) => boolean {
    const pts = textPlaces("frozensea", map.width);
    return ([x, y], pad = 250) => pts.every((p) => (p.x - x) ** 2 + (p.y - y) ** 2 >= pad * pad);
}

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

/** Entrance shelf: timber ice-landing staging pad, mooring plates and hull-refit bays (clear of text [79, 91]). */
function iceLanding(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    const center = at(84.5, 88.5), [cx, cy] = center;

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

    // Two flat timber ice-shelter decking pads flanking the apron (keeping [79.5, 91.5] wide open)
    for (const [col, row, angle, seed] of [[86.6, 85.2, -.45, 1], [82.2, 85.6, .22, 2], [87.4, 90.4, .55, 3]] as const) {
        const spot = at(col, row);
        if (!free(spot, 260) || !noText(spot, 320)) continue;
        duckboard(plan, spot, angle, 240, 120, seed);
        bollard(plan, frame(spot, angle)(270, 0), 42);
        discs.push({ x: spot[0], y: spot[1], r: 300 });
    }

    return { x: cx, y: cy, reach: 5200, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** Old Lane: heavy northbound convoy ruts and channel buoy footings from the blizzard seam. */
function oldLane(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    const cp = map.checkpoints[0];
    const clearOfCp = ([x, y]: Spot): boolean => Math.hypot(x - cp.x, y - cp.y) > 360;

    // Three parallel sets of heavy convoy track ruts climbing NW from the southern blizzard mouth
    for (const offCol of [-1.0, 0, 1.0]) {
        const pts = bent(along([at(106.5 + offCol, 105.5), at(105.8 + offCol, 100.5), at(103.5 + offCol, 96.5), at(98.5 + offCol, 94.2)], 90), 8)
            .filter((p) => free([p.x, p.y], 95) && noText([p.x, p.y], 260) && clearOfCp([p.x, p.y]));
        convoyRuts(plan, pts, 32, ICE.dark, 12);
    }

    // Flat channel buoy / marker beacon footings flanking the lane
    for (const [col, row, angle] of [[104.2, 102.2, .1], [107.6, 100.4, -.15], [105.2, 96.6, .25], [100.2, 93.4, -.2]] as const) {
        const spot = at(col, row);
        if (!free(spot, 160) || !noText(spot, 280) || !clearOfCp(spot)) continue;
        plan.add(ICE.deep, spot, 130, (path) => addPolygon(path, spot[0], spot[1], 6, angle, 118));
        plan.add(ICE.pale, spot, 105, (path) => addPolygon(path, spot[0], spot[1], 6, angle, 96));
        plan.add(HULL.dark, spot, 70, (path) => addEllipse(path, spot[0], spot[1], 56, 56));
        plan.add(WOOD.light, spot, 40, (path) => addEllipse(path, spot[0], spot[1], 28, 28));
        discs.push({ x: spot[0], y: spot[1], r: 160 });
    }

    const [cx, cy] = at(105, 100);
    return { x: cx, y: cy, reach: 5600, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** Ice Bridges: timber bridge decks around the ice pool, dispatch plaza framing text [48, 63] and semaphore island top. */
function iceBridges(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];

    // Open dispatch courtyard cleanly framing the sailing-schedule stone at [48, 63] -> (48.5, 63.5)
    const sched = at(48.5, 63.5), [sx, sy] = sched;
    plan.add(ICE.deep, sched, 560, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 540));
    plan.add(ICE.mid, sched, 500, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 485));
    plan.add(ICE.pale, sched, 340, (path) => addEllipse(path, sx, sy, 320, 320));
    plan.add(ICE.light, sched, 280, (path) => addEllipse(path, sx, sy, 265, 265));
    discs.push({ x: sx, y: sy, r: 580 });

    // Timber bridge approaches radiating NW, SW and E on open ice (never overlapping water [52, 62] or text)
    for (const [col, row, angle, len, w, seed] of [
        [45.8, 61.6, -.36, 360, 145, 11],
        [48.2, 59.4, -1.42, 340, 145, 12],
        [43.4, 64.8, .12, 360, 145, 13],
        [52.6, 66.8, .42, 340, 140, 14],
    ] as const) {
        const spot = at(col, row);
        if (!free(spot, 180) || !noText(spot, 280)) continue;
        duckboard(plan, spot, angle, len, w, seed);
        for (const end of [-len - 36, len + 36]) {
            const p = frame(spot, angle)(end, 0);
            if (free(p, 70)) bollard(plan, p, 38);
        }
        discs.push({ x: spot[0], y: spot[1], r: len + 60 });
    }

    // Dispatch semaphore cap on iceberg island [48, 65]
    const island = at(48, 65);
    top.add(HULL.deep, island, 410, (path) => addPolygon(path, island[0], island[1], 8, Math.PI / 8, 370));
    top.add(HULL.mid, island, 340, (path) => addPolygon(path, island[0], island[1], 8, Math.PI / 8, 305));
    top.add(WOOD.light, island, 240, (path) => addEllipse(path, island[0], island[1], 190, 190));
    top.add(HULL.deep, island, 120, (path) => addEllipse(path, island[0], island[1], 76, 76));

    return {
        x: at(48, 64)[0], y: at(48, 64)[1], reach: 6600,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Ice Causeway: timber-reinforced dike road along row 65.5 with inset guard timbers and Colosseum fork chevron. */
function iceCauseway(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), used: Box[] = [];
    const ROW = 65.5;

    for (let col = 6; col < 40; col += 2) {
        const end = Math.min(40, col + 2);
        const spot = at(col + 1, ROW);
        if (!free(spot, 160)) continue;
        plan.boxes(ICE.dark, [col, ROW - 1.16, end, ROW + 1.16]);
        plan.boxes(ICE.light, [col, ROW - 1.04, end, ROW + 1.04]);
        // Transverse timber sleepers bolted across the dike
        for (let k = 0; k < 4; k++) {
            const l = col + k * .5;
            if (hash(Math.round(l * 2), 1, 2031) > .08) {
                plan.boxes(k % 2 ? ICE.mid : ICE.pale, [l + .05, ROW - .96, l + .45, ROW + .96]);
            }
        }
        // Subtle twin convoy tread lines down the causeway
        for (const v of [-.34, .34]) plan.boxes(ICE.dark, [col, ROW + v - .04, end, ROW + v + .04]);
        // Inset flat timber fender curbs along north/south dike rim (clear of Colosseum north fork at col 28..33 and text [31, 60])
        for (const side of [-1.24, 1.24]) {
            if (side < 0 && col >= 27 && col <= 33) continue;
            const post = at(col + 1, ROW + side);
            if (!free(post, 85) || !noText(post, 260)) continue;
            plan.boxes(WOOD.dark, [col + .1, ROW + side - .08, end - .1, ROW + side + .08]);
            plan.boxes(HULL.dark, [col + .86, ROW + side - .13, col + 1.14, ROW + side + .13]);
        }
    }
    used.push([6, ROW - 1.38, 40, ROW + 1.38]);

    // North spur to Colosseum east gate [30, 57] (stopping clear of portal and text [31, 60])
    for (let row = 58.8; row < 64.3; row += 1) {
        const end = Math.min(64.3, row + 1);
        if (!free(at(30.5, row + .5), 140) || !noText(at(30.5, row + .5), 250)) continue;
        plan.boxes(ICE.dark, [29.45, row, 31.55, end]);
        plan.boxes(ICE.pale, [29.55, row + .05, 31.45, end - .05]);
    }
    const junc = at(30.5, 63.1), own = frame(junc, -Math.PI / 2);
    plan.add(HULL.dark, junc, 240, (path) => {
        for (const u of [-110, 20]) closed([own(u - 60, -135), own(u, -135), own(u + 75, 0), own(u, 135), own(u - 60, 135), own(u + 15, 0)])(path);
    });
    used.push([29.3, 58.7, 31.7, 64.5]);

    return {
        x: at(23, 65)[0], y: at(23, 65)[1], reach: 12000,
        covers: inBoxes(at, used),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Frozen Dock: slipway rails, harbor crane arm, dock bollards and frozen hull islands around water [45, 44]. */
function frozenDock(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];

    // Slipway steel rails & timber keel blocks on the harbor aprons
    for (const [col, row, angle, len] of [[50.6, 45.8, -.28, 680], [45.8, 49.4, -1.52, 620], [40.8, 44.6, .08, 420], [42.6, 36.2, 1.38, 560]] as const) {
        const spot = at(col, row);
        if (!free(spot, 210) || !noText(spot, 300)) continue;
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
        discs.push({ x: spot[0], y: spot[1], r: len + 60 });
    }

    // Flat top-down harbor crane turntable & lattice boom arm beside the east dock basin ([50.4, 42.6])
    const crane = at(50.4, 42.6);
    if (free(crane, 220) && noText(crane, 320)) {
        const own = frame(crane, 2.75);
        plan.add(HULL.deep, crane, 260, (path) => addPolygon(path, crane[0], crane[1], 8, Math.PI / 8, 225));
        plan.add(HULL.light, crane, 210, (path) => addEllipse(path, crane[0], crane[1], 175, 175));
        plan.add(HULL.deep, own(380, 0), 480, (path) => {
            addLine(path, [own(105, -52), own(780, -22)]);
            addLine(path, [own(105, 52), own(780, 22)]);
            for (let k = 0; k < 5; k++) {
                const u0 = 130 + k * 126, u1 = u0 + 126, h0 = 49 - k * 5, h1 = 49 - (k + 1) * 5;
                addLine(path, [own(u0, -h0), own(u1, h1)]);
                addLine(path, [own(u0, h0), own(u1, -h1)]);
            }
        }, 15);
        plan.add(WOOD.light, crane, 120, (path) => addEllipse(path, crane[0], crane[1], 86, 86));
        plan.add(HULL.deep, crane, 55, (path) => addEllipse(path, crane[0], crane[1], 36, 36));
        discs.push({ x: crane[0], y: crane[1], r: 380 });
    }

    // Dock mooring bollards spaced cleanly around the basin perimeter
    for (const [col, row] of [[41.2, 41.8], [41.6, 46.8], [49.4, 48.2], [49.8, 43.2], [46.8, 36.8]] as const) {
        const spot = at(col, row);
        if (!free(spot, 110) || !noText(spot, 280)) continue;
        bollard(plan, spot, 54);
        discs.push({ x: spot[0], y: spot[1], r: 110 });
    }

    // Floating timber boom beams inside Frozen Dock water basin [45, 44]
    const pool = at(45.5, 44.5), ownW = frame(pool, .25);
    over.add(WOOD.dark, pool, 620, quad(ownW, -460, -24, 460, 24));
    over.add(WOOD.mid, pool, 600, quad(ownW, -446, -13, 446, 13));
    over.add(HULL.pale, pool, 460, (path) => {
        for (const u of [-320, 0, 320]) quad(ownW, u - 14, -26, u + 14, 26)(path);
    });

    // Frozen ship-hull decks on islands [44, 38] and [50, 40]
    for (const [col, row, a] of [[44, 38, -.3], [50, 40, .4]] as const) {
        const spot = at(col, row), own = frame(spot, a);
        top.add(HULL.deep, spot, 420, quad(own, -360, -210, 360, 210));
        top.add(HULL.mid, spot, 380, quad(own, -330, -180, 330, 180));
        top.add(HULL.light, spot, 340, (path) => {
            for (let u = -240; u <= 240; u += 120) addLine(path, [own(u, -170), own(u, 170)]);
        }, 18);
        top.add(RUST, spot, 200, quad(own, -110, -85, 110, 85));
    }

    return {
        x: at(46, 43)[0], y: at(46, 43)[1], reach: 7400,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintOver: (ctx, area) => over.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** North Beacon: circular lighthouse tower cap on island [63, 11] and flat calibration sweep rings on the shelf. */
function northBeacon(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    const tower = at(63.5, 11.5), [tx, ty] = tower;

    // Flat pale sea-ice light-sweep calibration rings & quiet sweep sectors on the shelf SE of the tower (clear of [63.5, 12.5])
    const sweepOrigin = at(66.5, 15.5), [sx, sy] = sweepOrigin;
    plan.add(ABYSS.light, sweepOrigin, 1550, (path) => {
        for (const r of [560, 960, 1360]) {
            for (const [a, b] of parts(6, .18, -.2)) {
                path.moveTo(sx + r * Math.cos(a), sy + r * Math.sin(a));
                path.arc(sx, sy, r, a, b);
            }
        }
    }, 16);
    // Two flat opposite calm pale-ice sweep wedges (strictly flat solid fill, no gradient or glow)
    for (const baseAngle of [.28, Math.PI + .28]) {
        plan.add("#7191ab", sweepOrigin, 1450, (path) => {
            path.moveTo(sx + 280 * Math.cos(baseAngle - .2), sy + 280 * Math.sin(baseAngle - .2));
            path.arc(sx, sy, 1340, baseAngle - .2, baseAngle + .2);
            path.arc(sx, sy, 280, baseAngle + .2, baseAngle - .2, true);
            path.closePath();
        });
    }
    plan.add(ABYSS.deep, sweepOrigin, 310, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 290));
    plan.add(ABYSS.mid, sweepOrigin, 250, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 240));
    plan.add(ABYSS.pale, sweepOrigin, 150, (path) => addEllipse(path, sx, sy, 120, 120), 16);
    discs.push({ x: sx, y: sy, r: 1450 });

    // Mooring & battery housing slabs east of the beacon
    for (const [col, row] of [[70.8, 14.8], [74.2, 16.2]] as const) {
        const spot = at(col, row);
        if (!free(spot, 160) || !noText(spot, 280)) continue;
        bollard(plan, spot, 64);
        discs.push({ x: spot[0], y: spot[1], r: 130 });
    }

    // Lighthouse lantern gallery cap on deepice island [63, 11]
    top.add(HULL.deep, tower, 450, (path) => addPolygon(path, tx, ty, 12, 0, 420));
    top.add(ABYSS.mid, tower, 380, (path) => addEllipse(path, tx, ty, 355, 355));
    top.add(HULL.pale, tower, 290, (path) => addEllipse(path, tx, ty, 265, 265));
    top.add(ICE.pale, tower, 220, (path) => addEllipse(path, tx, ty, 195, 195));
    top.add(HULL.deep, tower, 220, (path) => {
        for (let k = 0; k < 4; k++) {
            const a = k * Math.PI / 2 + Math.PI / 4;
            addLine(path, [[tx + 75 * Math.cos(a), ty + 75 * Math.sin(a)], [tx + 255 * Math.cos(a), ty + 255 * Math.sin(a)]]);
        }
    }, 18);
    top.add(HULL.dark, tower, 95, (path) => addEllipse(path, tx, ty, 78, 78));

    return {
        x: at(65, 15)[0], y: at(65, 15)[1], reach: 6800,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Flume: shattered drift-ice slabs and flanking sluice guide rails channeling into Boss Arena. */
function flume(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const spine = bent(along([at(78.5, 16.8), at(82.4, 18.4), at(85.2, 22.0), at(86.2, 25.0)], 160), 8);

    // Subtle dark melt-chute current lines flowing down the middle
    const openSpine = spine.filter((p) => free([p.x, p.y], 120));
    if (openSpine.length >= 3) {
        const coords: Spot[] = openSpine.map((p) => [p.x, p.y]);
        plan.add(ABYSS.dark, at(83.5, 20.5), 3200, (path) => addCurve(path, coords), 180);
        plan.add(ABYSS.mid, at(83.5, 20.5), 3200, (path) => addCurve(path, coords), 85);
    }

    // Irregular angular shattered sea-ice slabs wedged organically along the flume
    for (let i = 1; i < spine.length - 1; i++) {
        if (hash(i, 9, 2050) < .18) continue;
        const p = spine[i], prev = spine[i - 1], next = spine[i + 1];
        const a = Math.atan2(next.y - prev.y, next.x - prev.x);
        const side = (hash(i, 1, 2051) - .5) * 720;
        const spot = frame([p.x, p.y], a)(0, side);
        if (!free(spot, 165)) continue;
        const r = 105 + 115 * hash(i, 2, 2052), turn = a + (hash(i, 3, 2053) - .5) * 1.4;
        plan.add(ABYSS.dark, spot, r + 24, (path) => addPolygon(path, spot[0], spot[1], 5 + (i % 3), turn, (k) => (r + 12) * (.58 + .62 * hash(i, k, 2054))));
        plan.add(i % 3 === 0 ? ABYSS.pale : ABYSS.light, spot, r + 10, (path) => addPolygon(path, spot[0], spot[1], 5 + (i % 3), turn, (k) => r * (.58 + .62 * hash(i, k, 2054))));
        discs.push({ x: spot[0], y: spot[1], r: r + 40 });
    }

    // Twin iron sluice guide rails bolted along the flanks of the chute
    for (const [col, row, angle] of [[80.4, 17.6, .42], [83.6, 20.2, .92], [85.8, 23.4, 1.32]] as const) {
        const spot = at(col, row);
        for (const side of [-340, 340]) {
            const p = frame(spot, angle)(0, side);
            if (!free(p, 140)) continue;
            const own = frame(p, angle);
            plan.add(HULL.deep, p, 240, quad(own, -195, -28, 195, 28));
            plan.add(HULL.light, p, 220, quad(own, -178, -14, 178, 14));
            discs.push({ x: p[0], y: p[1], r: 200 });
        }
    }

    const [cx, cy] = at(83.5, 20.5);
    return { x: cx, y: cy, reach: 5400, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** Flagship Bridge: Ultra dead-end armored bridge deck with helm ring, compass rose and broken viewport frames. */
function flagshipBridge(at: At): Landmark {
    const plan = new Plan(at), center = at(38.5, 9.5), [cx, cy] = center;
    const own = frame(center, 0);

    // Armored hexagonal bridge deck
    plan.add(HULL.deep, center, 920, closed([own(-760, -480), own(760, -480), own(900, 0), own(760, 480), own(-760, 480), own(-900, 0)]));
    plan.add(HULL.dark, center, 860, closed([own(-720, -440), own(720, -440), own(850, 0), own(720, 440), own(-720, 440), own(-850, 0)]));
    // Deck plating seams
    plan.add(HULL.mid, center, 800, (path) => {
        for (let u = -600; u <= 600; u += 200) addLine(path, [own(u, -420), own(u, 420)]);
        for (const v of [-210, 210]) addLine(path, [own(-700, v), own(700, v)]);
    }, 10);
    // North-facing armored bridge viewport sills (cracked frost glass panes)
    for (const u of [-420, -140, 140, 420]) {
        plan.add(HULL.deep, own(u, -365), 140, quad(own, u - 115, -425, u + 115, -315));
        plan.add(ICE.mid, own(u, -365), 120, quad(own, u - 98, -408, u + 98, -332));
        plan.add(ICE.deep, own(u, -365), 100, (path) => addLine(path, [own(u - 65, -400), own(u + 15, -360), own(u + 75, -336)]), 8);
    }
    // Central helm compass & engine telegraph dial
    plan.add(HULL.deep, center, 340, (path) => addEllipse(path, cx, cy, 320, 320));
    plan.add(HULL.light, center, 300, (path) => addEllipse(path, cx, cy, 285, 285));
    plan.add(HULL.dark, center, 250, (path) => addEllipse(path, cx, cy, 240, 240));
    for (let k = 0; k < 8; k++) {
        const a = k * PI2 / 8;
        plan.add(k % 2 ? HULL.pale : RUST, center, 250, (path) => addLine(path, [[cx + 70 * Math.cos(a), cy + 70 * Math.sin(a)], [cx + 230 * Math.cos(a), cy + 230 * Math.sin(a)]]), 16);
    }
    plan.add(WOOD.light, center, 100, (path) => addEllipse(path, cx, cy, 84, 84));
    plan.add(HULL.deep, center, 50, (path) => addEllipse(path, cx, cy, 38, 38));

    return {
        x: cx, y: cy, reach: 3800,
        covers: (px, py, reach) => Math.hypot(px - cx, py - cy) < 980 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Fleet Grave: sweeping frozen ship ribcages around the wreckbay channel and wrecked deck tops on the hull islands. */
function fleetGrave(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    const cp = map.checkpoints[2];
    const clearOfCp = ([x, y]: Spot): boolean => Math.hypot(x - cp.x, y - cp.y) > 420;

    // Half-buried ship skeletons along the open frost-iron beaches around the channel (clear of water, text [79, 53], checkpoint [80, 64])
    for (const [col, row, angle, len, w, seed] of [
        [76.8, 60.2, 1.24, 1140, 285, 21],
        [76.0, 56.4, 1.66, 980, 265, 22],
        [90.2, 59.6, -1.35, 1120, 280, 23],
        [82.2, 62.6, .08, 980, 260, 24],
    ] as const) {
        const spot = at(col, row);
        if (!noText(spot, 340) || !clearOfCp(spot)) continue;
        shipRibs(plan, spot, angle, len, w, seed, (p, r) => free(p, r) && noText(p, 260) && clearOfCp(p));
        discs.push({ x: spot[0], y: spot[1], r: len * .52 });
    }

    // Submerged dark-iron ship ribs visible inside the Fleet Grave water channel [83, 57.5]
    const wCenter = at(83.5, 57.8), ownW = frame(wCenter, -.18);
    over.add("#183347", wCenter, 960, quad(ownW, -760, -24, 760, 24));
    for (let k = -3; k <= 3; k++) {
        const u = k * 195;
        over.add("#2c4c63", ownW(u, 0), 340, (path) => {
            addCurve(path, [ownW(u, -240), ownW(u + 34, 0), ownW(u, 240)]);
        }, 26);
    }

    // Wrecked ship hull superstructure tops on islands [78, 52]..[83, 50] and [86, 64]
    const hullMid = at(80.5, 51.0), ownH = frame(hullMid, -.38);
    top.add(HULL.deep, hullMid, 1200, quad(ownH, -1020, -260, 1020, 260));
    top.add(HULL.mid, hullMid, 1100, quad(ownH, -960, -215, 960, 215));
    top.add(HULL.light, hullMid, 1060, (path) => {
        for (let u = -820; u <= 820; u += 164) addLine(path, [ownH(u, -205), ownH(u, 205)]);
    }, 20);
    top.add(RUST, hullMid, 420, quad(ownH, -280, -135, 220, 135));
    top.add(HULL.deep, hullMid, 140, (path) => addEllipse(path, ...ownH(460, 0), 105, 105));

    const southIsl = at(86, 64), ownS = frame(southIsl, .5);
    top.add(HULL.deep, southIsl, 420, quad(ownS, -340, -190, 340, 190));
    top.add(HULL.light, southIsl, 360, quad(ownS, -300, -155, 300, 155));
    top.add(HULL.deep, southIsl, 300, (path) => {
        for (const u of [-180, 0, 180]) addLine(path, [ownS(u, -150), ownS(u, 150)]);
    }, 18);

    return {
        x: at(82.5, 58)[0], y: at(82.5, 58)[1], reach: 8000,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintOver: (ctx, area) => over.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Rift Belt: sealed deep-ice crevasse fissures spanned by lashed wooden duckboard catwalks. */
function riftBelt(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), discs: Disc[] = [];

    // Sealed crevasse fissures across the open pack ice flanking water lead [97, 45]
    const rifts: readonly (readonly [Spot, Spot, number])[] = [
        [at(92.4, 42.8), at(94.6, 45.2), 1],
        [at(91.6, 48.2), at(95.4, 49.6), 2],
        [at(96.4, 48.8), at(100.4, 48.0), 3],
        [at(94.8, 41.2), at(99.2, 40.4), 4],
        [at(99.8, 43.2), at(101.6, 46.8), 5],
    ];
    for (const [a, b, seed] of rifts) {
        const pts = along([a, b], 110).map((p, i): Spot => [
            p.x + (hash(seed, i, 2071) - .5) * 75,
            p.y + (hash(seed, i, 2072) - .5) * 75,
        ]).filter((p) => free(p, 55));
        if (pts.length < 3) continue;
        const mid = pts[pts.length >> 1], reach = Math.max(...pts.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + 160;
        plan.add(ICE.dark, mid, reach, (path) => addSplinter(path, pts, (t) => 52 * Math.sin(Math.PI * (.08 + .84 * t)) + 10));
        plan.add(ICE.deep, mid, reach, (path) => addSplinter(path, pts, (t) => 28 * Math.sin(Math.PI * (.1 + .8 * t)) + 4));
        plan.add(ABYSS.deep, mid, reach, (path) => addSplinter(path, pts, (t) => 11 * Math.sin(Math.PI * (.15 + .7 * t))));
        // Lash a perpendicular wooden duckboard bridge right across the middle of the crevasse
        const p0 = pts[Math.max(0, (pts.length >> 1) - 1)], p1 = pts[Math.min(pts.length - 1, (pts.length >> 1) + 1)];
        const crossAngle = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) + Math.PI / 2;
        if (free(mid, 145)) duckboard(plan, mid, crossAngle, 210, 118, 30 + seed);
        discs.push({ x: mid[0], y: mid[1], r: reach * .7 });
    }

    // Iceberg ridge & wedged cargo planks on island [91, 46]
    const island = at(91, 46), own = frame(island, .45);
    top.add(ICE.deep, island, 380, (path) => addPolygon(path, island[0], island[1], 7, .3, 330));
    top.add(ICE.pale, island, 310, (path) => addPolygon(path, island[0], island[1], 7, .3, 250));
    top.add(WOOD.mid, island, 240, quad(own, -210, -44, 210, 44));

    const [cx, cy] = at(96, 45.5);
    return {
        x: cx, y: cy, reach: 7200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Deep Shelf: submerged bathymetric sounding arcs and bolted deep-ice survey hatches. */
function deepShelf(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];

    // Curved flat depth-contour shelves sweeping across the eastern approach to Boss Arena
    const anchor = at(98.5, 31.0), [ax, ay] = anchor;
    for (const [r, color] of [[1550, ABYSS.mid], [1120, ABYSS.dark], [720, ABYSS.light]] as const) {
        plan.add(color, anchor, r + 40, (path) => {
            for (const [a, b] of parts(6, .16, .3)) {
                path.moveTo(ax + r * Math.cos(a), ay + r * Math.sin(a));
                path.arc(ax, ay, r, a, b);
            }
        }, 20);
    }

    // Bolted bathymetric sounding-well hatches in the deep ice
    for (const [col, row, angle] of [[97.8, 31.8, .2], [95.0, 29.2, -.35], [102.2, 29.8, .1]] as const) {
        const spot = at(col, row);
        if (!free(spot, 190)) continue;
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

    return { x: ax, y: ay, reach: 5400, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** Ice Vault: Ultra dead-end deep-ice vault chamber with terraced ice rings and a frozen cargo hatch. */
function iceVault(at: At): Landmark {
    const plan = new Plan(at), center = at(106.5, 20.5), [cx, cy] = center;

    // Stepped hexagonal abyssal ice vault
    plan.add(ABYSS.deep, center, 880, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 860));
    plan.add(ABYSS.dark, center, 780, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 760));
    plan.add(ABYSS.mid, center, 620, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 600));
    // Faceted ice buttress ribs
    for (let k = 0; k < 6; k++) {
        const a = k * PI2 / 6 + Math.PI / 6, own = frame(center, a);
        plan.add(ABYSS.pale, center, 780, quad(own, 280, -20, 740, 20));
    }
    // Frozen armored cargo-vault hatch locked under clear ice at the center
    plan.add(HULL.deep, center, 340, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 320));
    plan.add(HULL.mid, center, 280, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 265));
    plan.add(ABYSS.pale, center, 240, (path) => addEllipse(path, cx, cy, 205, 205), 14);
    plan.add(HULL.deep, center, 170, (path) => {
        for (let k = 0; k < 6; k++) {
            const a = k * PI2 / 6;
            addLine(path, [[cx, cy], [cx + 150 * Math.cos(a), cy + 150 * Math.sin(a)]]);
        }
    }, 18);
    plan.add(ICE.light, center, 70, (path) => addEllipse(path, cx, cy, 56, 56));

    return {
        x: cx, y: cy, reach: 3400,
        covers: (px, py, reach) => Math.hypot(px - cx, py - cy) < 940 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Sea's End: Ultra dead-end northern coastal lookout platform with a compass needle locked NE (clear of text [97, 8]). */
function seasEnd(at: At): Landmark {
    const plan = new Plan(at), center = at(95.6, 5.8), [cx, cy] = center;

    // Coastal lookout observation dial (positioned cleanly NW of story wreck [97.5, 8.5], dist ~1660)
    plan.add(ABYSS.deep, center, 760, (path) => addPolygon(path, cx, cy, 12, 0, 740));
    plan.add(ABYSS.dark, center, 700, (path) => addPolygon(path, cx, cy, 12, 0, 680));
    plan.add(ABYSS.mid, center, 560, (path) => addEllipse(path, cx, cy, 540, 540));
    plan.arch(ABYSS.pale, [95.6, 5.8], 560, 660, parts(24, .03));
    // Compass ticks and a single bright pale-ice sightline locked strictly NE (-PI/4) toward the far-shore light
    plan.add(ABYSS.deep, center, 540, (path) => {
        for (let k = 0; k < 16; k++) {
            const a = k * PI2 / 16, r0 = k % 4 === 0 ? 370 : 450;
            addLine(path, [[cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)], [cx + 530 * Math.cos(a), cy + 530 * Math.sin(a)]]);
        }
    }, 10);
    const ne = frame(center, -Math.PI / 4);
    plan.add(HULL.deep, center, 620, closed([ne(-260, -34), ne(430, -34), ne(560, 0), ne(430, 34), ne(-260, 34)]));
    plan.add(ICE.pale, center, 560, closed([ne(-220, -18), ne(410, -18), ne(520, 0), ne(410, 18), ne(-220, 18)]));
    plan.add(HULL.dark, center, 100, (path) => addEllipse(path, cx, cy, 78, 78));
    plan.add(ICE.pale, center, 50, (path) => addEllipse(path, cx, cy, 34, 34));

    return {
        x: cx, y: cy, reach: 3400,
        covers: (px, py, reach) => Math.hypot(px - cx, py - cy) < 820 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Boss Arena: icebreaker shipping-lane drydock ice floor with keel-score tracks and flanking steel dock piers. */
function icebreakerDock(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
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

    // Twin steel ice-dock piers on islands [78, 28] and [90, 32]
    for (const [col, row] of [[78, 28], [90, 32]] as const) {
        const spot = at(col, row), pOwn = frame(spot, -.18);
        top.add(HULL.deep, spot, 420, quad(pOwn, -310, -240, 310, 240));
        top.add(HULL.mid, spot, 370, quad(pOwn, -270, -200, 270, 200));
        top.add(HULL.light, spot, 300, (path) => {
            for (const u of [-140, 140]) addEllipse(path, ...pOwn(u, 0), 76, 76);
        });
        top.add(HULL.deep, spot, 260, (path) => {
            for (const u of [-140, 140]) addEllipse(path, ...pOwn(u, 0), 36, 36);
        });
    }

    return {
        x, y, reach: R * 1.35,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < R * 1.03 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Historic convoy track ruts and ice-route marker stakes linking Frozen Sea routes. */
export function frozenseaWays(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), tracks: Point[] = [];
    const routes: readonly (readonly Spot[])[] = [
        // South-east Old Lane -> Ice Landing -> West to Ice Bridges
        [at(98, 94), at(90, 90), at(84, 83), at(78, 74), at(68, 71), at(58, 68), at(51, 66)],
        // West route: Ice Bridges -> Frozen Dock -> North Beacon
        [at(47.5, 56), at(47, 49), at(46, 33), at(48, 24), at(54, 18), at(59, 16)],
        // East route: Ice Landing -> Fleet Grave -> Rift Belt -> Deep Shelf
        [at(87, 79), at(92, 74), at(95, 65), at(91, 60), at(93, 51), at(98, 41), at(99.5, 34)],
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
            if (!weatheredBreak && free(spot, 120) && noText(spot, 270)) {
                openPts.push(pt);
                tracks.push(pt);
                if (i % 11 === 5 && i > 0 && i < line.length - 1) {
                    const a = Math.atan2(line[i + 1].y - line[i - 1].y, line[i + 1].x - line[i - 1].x);
                    const side = rIdx % 2 ? 150 : -150;
                    const mark = frame(spot, a)(0, side);
                    if (free(mark, 75) && noText(mark, 260)) {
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
    "Old Lane": (_, at, map) => oldLane(at, map),
    "Ice Bridges": (_, at, map) => iceBridges(at, map),
    "Ice Causeway": (_, at, map) => iceCauseway(at, map),
    "Frozen Dock": (_, at, map) => frozenDock(at, map),
    "North Beacon": (_, at, map) => northBeacon(at, map),
    "Flume": (_, at, map) => flume(at, map),
    "Flagship Bridge": (_, at) => flagshipBridge(at),
    "Fleet Grave": (_, at, map) => fleetGrave(at, map),
    "Rift Belt": (_, at, map) => riftBelt(at, map),
    "Deep Shelf": (_, at, map) => deepShelf(at, map),
    "Ice Vault": (_, at) => iceVault(at),
    "Sea's End": (_, at) => seasEnd(at),
    "Boss Arena": (_, at, map) => icebreakerDock(at, map),
};
