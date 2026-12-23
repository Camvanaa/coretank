import type { Point } from "../../../shared/src/wallOutline";
import { hash } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { addCrown, addCurve, addEllipse, addLine, addLoop, addPolygon, addSplinter, addStrip, Region, type WorldRect } from "./groundShapes";
import { along, bent, blob, CELL, closed, frame, inBoxes, inDiscs, nearTo, onGround, parts, PI2, Plan, trodden, type At, type Box, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";
import { addTower, LINE_WIDTH, paintTowers, towerPaths } from "./wallLooks";

// The Citadel (#104): what is left of a siege. The fort is laid out around the throne and drawn with straight lines and
// circles like the Ruins; the caves and the underworld around it have grown. Places are given in cells, sizes in units.

const STONE = { pale: "#a39cb5", light: "#958ea7", mid: "#8780a0", dark: "#6a637b", deep: "#585169" };
const GOLD = "#b59a63", BRASS = "#9c855a", WINE = "#7c475b", FOLD = "#6b3c4e", DUSK = "#50528a";
const IRON = { light: "#79718a", mid: "#5c556b", dark: "#443e51" }, WOOD = ["#8b6d52", "#96785c", "#80634a"] as const, GAP = "#4f3d33";

const middleOf = ([l, t, r, b]: Box): Spot => [(l + r) / 2, (t + b) / 2];
/** Turns a place on the map in units back into cells. */
const cellsOf = (map: ZoneMap, x: number, y: number): Spot => [(x + map.width / 2) / CELL, (y + map.height / 2) / CELL];
const quad = (own: (u: number, v: number) => Spot, l: number, t: number, r: number, b: number) => closed([own(l, t), own(r, t), own(r, b), own(l, b)]);

/** Paints on the walls only. */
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

/** A chain along a line: links that lie flat and links on their edge in turn. Those for which `hot` holds glow. */
function chain(plan: Plan, line: readonly Point[], size: number, hot?: (x: number, y: number) => boolean): void {
    const step = size * .78;
    let left = 0, n = 0;
    for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i], length = Math.hypot(b.x - a.x, b.y - a.y), angle = Math.atan2(b.y - a.y, b.x - a.x);
        for (; left < length; left += step, n++) {
            const x = a.x + (b.x - a.x) * left / length, y = a.y + (b.y - a.y) * left / length, flat = n % 2 === 0;
            plan.add(hot?.(x, y) ? flat ? "#b5502f" : "#c96a37" : flat ? IRON.light : "#8f879f", [x, y], size, (path) => addEllipse(path, x, y, size * .52, size * (flat ? .27 : .08), angle), size * .16);
        }
        left -= length;
    }
}
/** The ring in the floor that a chain is fixed to. */
function anchor(plan: Plan, middle: Spot, r: number): void {
    plan.add(IRON.dark, plan.at(...middle), r * 2, (path) => addPolygon(path, ...plan.at(...middle), 8, Math.PI / 8, r * 1.25));
    plan.add(IRON.mid, plan.at(...middle), r * 2, (path) => addPolygon(path, ...plan.at(...middle), 8, Math.PI / 8, r * 1.02));
    plan.ring(IRON.light, middle, r * .55, r * .24);
}
/** Crosswise bars with points at one end: what closed a gate, now on the floor. */
function portcullis(plan: Plan, middle: Spot, angle: number, wide: number, high: number): void {
    const own = frame(plan.at(...middle), angle), n = Math.round(wide / 105), reach = Math.hypot(wide, high) / 2 + 70;
    plan.add(IRON.dark, own(0, 0), reach, (path) => {
        for (let k = 0; k <= n; k++) addLine(path, [own(-wide / 2 + k * wide / n, -high / 2), own(-wide / 2 + k * wide / n, high / 2)]);
        for (let k = 0; k < 4; k++) addLine(path, [own(-wide / 2 - 26, -high / 2 + 24 + k * (high - 60) / 3), own(wide / 2 + 26, -high / 2 + 24 + k * (high - 60) / 3)]);
    }, 27);
    plan.add(IRON.dark, own(0, 0), reach, (path) => {
        for (let k = 0; k <= n; k++) closed([own(-wide / 2 + k * wide / n - 24, high / 2), own(-wide / 2 + k * wide / n + 24, high / 2), own(-wide / 2 + k * wide / n, high / 2 + 58)])(path);
    });
}

/** The end of the way in: a drawbridge over the dry ditch, chains to two towers, and a round floor that shows where the two ways lead. */
function gate(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), towers = towerPaths(), top = new Plan(at), wall = onWalls(map), X = 48.5, middle: Spot = [X, 86.5], [x, y] = at(...middle);
    // The ditch between its two kerbs
    plan.boxes("#6b5f67", [41.5, 89.1, 55.5, 91.9]);
    for (let k = 0; k < 46; k++) {
        const spot = at(42.5 + 12 * hash(k, 1, 1701), 89.4 + 2.2 * hash(k, 2, 1701)), r = 10 + 26 * hash(k, 3, 1701) ** 2;
        plan.add(k % 3 ? "#5e535b" : "#7d7079", spot, 60, (path) => addPolygon(path, ...spot, 5, hash(k, 4, 1701) * PI2, (i) => r * (.75 + .5 * hash(k, 5 + i, 1701))));
    }
    for (const [t, b] of [[88.82, 89.14], [91.86, 92.18]]) {
        plan.boxes(STONE.dark, [41.5, t - .03, 55.5, b + .03]);
        for (let l = 41.5, k = 0; l < 55.4; k++) {
            const w = .5 + .35 * hash(k, t * 10, 1702);
            if (hash(k, t * 10, 1703) > .06) plan.boxes(hash(k, t * 10, 1704) < .4 ? STONE.light : STONE.pale, [l + .02, t, l + w - .02, b]);
            l += w;
        }
    }
    // Two roads of pale stone, to the left and to the right
    for (const side of [-1, 1]) for (let k = 0; k < 7; k++) for (const row of [-1, 0, 1]) {
        const from = 1.72 + k * .56 + (row ? .28 : 0), l = X + side * from, r = X + side * (from + .53);
        if (from + .53 > 4.6 || hash(k, row * 2 + side, 1705) < .05 * k) continue;
        plan.boxes(hash(k, row * 3 + side, 1706) < .5 ? STONE.light : STONE.pale, [Math.min(l, r), 86.5 + row * .5 - .235, Math.max(l, r), 86.5 + row * .5 + .235]);
    }
    // Half of it is crystal, half of it is ash
    plan.disc(STONE.dark, middle, 860);
    plan.arch(STONE.pale, middle, 716, 846, parts(28, .02).filter((_, k) => k % 2 === 0));
    plan.arch(STONE.light, middle, 716, 846, parts(28, .02).filter((_, k) => k % 2 === 1 && k !== 9));
    for (const [color, side] of [["#5d5595", 1], ["#5e4e56", -1]] as const) plan.add(color, [x, y], 700, (path) => {
        path.arc(x, y, 696, Math.PI / 2, -Math.PI / 2, side < 0);
        path.closePath();
    });
    for (const [n, [turn, long]] of ([[0, 470], [-.5, 380], [.5, 380], [-.98, 300], [.98, 300]] as const).entries()) {
        const own = frame([x - 200, y], Math.PI + turn), half = 62 - 6 * n;
        plan.add("#8376c6", [x, y], 720, closed([own(20, -half * .5), own(long - 90, -half), own(long, 0), own(20, 0)]));
        plan.add("#a79de0", [x, y], 720, closed([own(20, half * .5), own(long - 90, half), own(long, 0), own(20, 0)]));
    }
    for (const [color, s] of [["#b5502f", 1], ["#e08a3e", .62]] as const) plan.add(color, [x, y], 720, (path) => {
        // A flame
        const own = (u: number, v: number): Spot => [x + 415 + u * s, y + 60 + v * s + (1 - s) * 120];
        path.moveTo(...own(0, 230));
        path.bezierCurveTo(...own(-250, 220), ...own(-230, -20), ...own(-90, -130));
        path.bezierCurveTo(...own(-90, -60), ...own(-50, -40), ...own(-30, -50));
        path.bezierCurveTo(...own(-70, -190), ...own(10, -300), ...own(70, -360));
        path.bezierCurveTo(...own(60, -210), ...own(230, -110), ...own(210, 70));
        path.bezierCurveTo(...own(200, 190), ...own(110, 230), ...own(0, 230));
        path.closePath();
    });
    plan.boxes(GOLD, [X - .045, 85.1, X + .045, 87.9]);
    plan.disc(GOLD, middle, 330).disc(STONE.deep, middle, 296);
    // The bridge
    const [l, r] = [X - 2.25, X + 2.25], end = 88.12;
    plan.boxes(GAP, [l, end, r, 95]);
    for (let t = end + .2, k = 0; t < 95; k++) {
        const h = .3 + .1 * hash(k, 1, 1707), short = hash(k, 2, 1707) < .18 ? .12 + .3 * hash(k, 3, 1707) : 0, left = hash(k, 4, 1707) < .5;
        plan.boxes(WOOD[Math.floor(hash(k, 5, 1707) * 3)], [l + (left ? short : 0), t, r - (left ? 0 : short), t + h - .035]);
        t += h;
    }
    for (const side of [-1, 1]) {
        const c = X + side * 1.62;
        plan.boxes(IRON.mid, [c - .13, end, c + .13, 95]);
        for (let t = end + .5; t < 95; t += .7) plan.disc(IRON.light, [c, t], 24);
    }
    plan.boxes(IRON.dark, [l - .06, end - .04, r + .06, end + .24]);
    for (let k = 0; k < 11; k++) plan.disc(IRON.light, [l + .2 + k * (r - l - .4) / 10, end + .1], 19);
    for (const side of [-1, 1]) {
        const from = at(X + side * 2.02, end + .52), to = at(X + side * 5.1, 93.6);
        plan.disc(IRON.dark, [X + side * 2.02, end + .52], 74);
        chain(plan, bent(along([from, [from[0] + side * 420, from[1] + 900], [to[0] - side * 260, to[1] - 900], to], 60), 40), 104);
    }
    // Its house, the portcullis drawn up into it, and the towers. Two more stand where the way divides
    top.boxes(IRON.dark, [X - 2.9, 94.02, X + 2.9, 96.5]).boxes("#5b546c", [X - 2.75, 94.62, X + 2.75, 96.5]).boxes(GAP, [X - 2.25, 94, X + 2.25, 94.5]);
    for (let k = 0; k < 9; k++) top.boxes(IRON.light, [X - 2.06 + k * .5 - .055, 94, X - 2.06 + k * .5 + .055, 94.42]);
    for (let k = 0; k < 7; k++) top.boxes("#847d97", [X - 2.7 + k * .83, 94.68, X - 2.7 + k * .83 + .5, 94.98]);
    const drums = ([[X - 3.75, 94.75, 520], [X + 3.75, 94.75, 520], [42.1, 79.9, 470], [54, 80, 470]] as const).map(([col, row, size]) => {
        const [tx, ty] = at(col, row);
        addTower(tx, ty, size, .1, towers);
        return { x: tx, y: ty, r: size };
    });
    const boxes = inBoxes(at, [[41.5, 88.7, 55.5, 92.3], [l, end, r, 95], [X - 4.7, 85.7, X + 4.7, 87.3]]);
    return {
        x: at(48.5, 87.5)[0], y: at(48.5, 87.5)[1], reach: 5200,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < 880 + reach || boxes(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop(ctx, area) {
            wall(ctx, area, () => {
                top.paint(ctx, area);
                if (drums.some((d) => d.x - d.r < area.r && d.x + d.r > area.l && d.y - d.r < area.b && d.y + d.r > area.t)) paintTowers(ctx, towers);
            });
        },
    };
}

// The crystal caves

/** The faces of a crystal: left, middle, right, and the light one at its point. */
type Faces = readonly [string, string, string, string];
const VIOLET: Faces = ["#6f5fb4", "#9183d0", "#7f70c3", "#b5a9e6"], ROSE: Faces = ["#8a569f", "#b27cc0", "#9d68b0", "#d2a8dc"], AZURE: Faces = ["#4a6fb2", "#7099d3", "#5c85c4", "#a5c8ea"];

/** A prism of crystal from above, pointed at both ends or broken off at one of them. */
function prism(plan: Plan, middle: Spot, angle: number, long: number, half: number, [left, face, right, tip]: Faces, broken = false): void {
    const own = frame(middle, angle), L = long / 2, t = half * 2, reach = L + half;
    const foot = broken ? L - half * .3 : L - t, a = -half * .32, b = half * .42;
    plan.add(left, middle, reach, closed([own(-foot, -half), own(L - t, -half), own(L - t * .5, a), own(broken ? -L - half * .1 : -L + t * .5, a)]));
    plan.add(right, middle, reach, closed([own(-foot, half), own(L - t, half), own(L - t * .5, b), own(broken ? -L + half * .4 : -L + t * .5, b)]));
    plan.add(face, middle, reach, closed([own(broken ? -L - half * .1 : -L + t * .5, a), own(L - t * .5, a), own(L, 0), own(L - t * .5, b), own(broken ? -L + half * .4 : -L + t * .5, b), ...(broken ? [] : [own(-L, 0)])]));
    plan.add(tip, middle, reach, closed([own(L - t, -half), own(L, 0), own(L - t * .5, a)]));
    plan.add(left, middle, reach, closed([own(L - t, half), own(L, 0), own(L - t * .5, b)]));
    if (!broken) plan.add(tip, middle, reach, closed([own(-L + t, half), own(-L, 0), own(-L + t * .5, b)]));
    // A long reflection
    plan.add(tip, middle, reach, closed([own(-L * .55, a * .5), own(L * .35, a * .5), own(L * .3, a * .5 + half * .14), own(-L * .5, a * .5 + half * .14)]));
}
/** Crystals that point away from one spot on all sides. */
function druse(plan: Plan, middle: Spot, size: number, faces: Faces, seed: number): void {
    const [x, y] = middle, n = 9 + Math.floor(4 * hash(seed, 0, 1721));
    plan.add("#4b4482", middle, size * 1.3, (path) => addPolygon(path, x, y, 9, seed, (i) => size * (.62 + .3 * hash(seed, i, 1722))));
    for (const [from, share] of [[0, 1], [.5, .62]]) for (let k = 0; k < n; k++) {
        const a = seed + (k + from + .4 * hash(seed, k, 1723)) * PI2 / n, long = size * share * (.72 + .5 * hash(seed, k + 20, 1724)), half = size * .115 * (.8 + .5 * hash(seed, k, 1725)), own = frame(middle, a);
        plan.add(faces[0], middle, size * 1.3, closed([own(size * .08, 0), own(size * .14, -half * .8), own(long * .72, -half), own(long, 0)]));
        plan.add(from ? faces[3] : faces[1], middle, size * 1.3, closed([own(size * .08, 0), own(size * .14, half * .8), own(long * .72, half), own(long, 0)]));
    }
}

/** Crystals as long as a street that have fallen across one another and sunk into the floor. */
function crystalGrove(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const nests = [
        [7.6, 52.4, 1.2, .3, 0], [13.3, 50.6, 1.3, 1.5, 1], [9.8, 57, .95, 2.4, 2], [17.4, 48.9, .8, .7, 0], [7.2, 46, .85, 2, 1], [13.9, 44.6, .9, .2, 2], [16.6, 58.2, .7, 1.1, 0], [5.2, 49.2, .55, .9, 2],
    ] as const, SETS = [VIOLET, ROSE, AZURE];
    for (const [n, [col, row, size, turn, set]] of nests.entries()) {
        const middle = at(col, row), random = (k: number): number => hash(n, k, 1731), count = size > .9 ? 7 : 5;
        plan.add("#4e4687", middle, 900 * size, (path) => addLoop(path, blob(...middle, 590 * size, 1732 + n)));
        plan.add("#554c8e", middle, 900 * size, (path) => {
            for (let k = 0; k < 16; k++) {
                const a = random(k) * PI2, d = (300 + 420 * random(20 + k)) * size, spot: Spot = [middle[0] + d * Math.cos(a), middle[1] + d * Math.sin(a)];
                addPolygon(path, ...spot, 5, a, (i) => (40 + 60 * random(40 + k)) * (.7 + .6 * random(60 + i + k)));
            }
        });
        for (let k = 0; k < count; k++) {
            const a = turn + k * 2.4 + .5 * (random(80 + k) - .5), off = (90 + 330 * random(90 + k)) * size, long = (1450 - 130 * k + 260 * random(100 + k)) * size, half = (118 - 9 * k) * size;
            const spot: Spot = [middle[0] + off * Math.cos(a + 1.4), middle[1] + off * Math.sin(a + 1.4)], own = frame(spot, a);
            prism(plan, spot, a, long, half, SETS[k % 3 === 2 ? (set + 1) % 3 : set], random(110 + k) < .3);
            for (const u of [-.35, 0, .35]) discs.push({ x: own(u * long, 0)[0], y: own(u * long, 0)[1], r: long * .2 });
        }
    }
    for (const [n, [col, row, size]] of ([[10.6, 53.6, 210], [4.8, 53.9, 190], [16.5, 51.6, 170], [12.2, 47.6, 200], [8.9, 43.9, 180], [13.2, 57.9, 230], [18.9, 55.4, 190], [9.6, 49.7, 150], [6.8, 55.6, 140], [15.6, 46.8, 150]] as const).entries()) {
        const spot = at(col, row);
        if (!free(spot, 120)) continue;
        druse(plan, spot, size, SETS[n % 3], n * 1.7);
        discs.push({ x: spot[0], y: spot[1], r: size * 1.25 });
    }
    return { x: at(12, 51)[0], y: at(12, 51)[1], reach: 5600, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** A prism of glass that takes a beam of light apart, in the middle of a round floor. */
function prismHall(at: At): Landmark {
    const plan = new Plan(at), hall: Spot = [22.2, 17.4], [x, y] = at(...hall), R = 3750;
    const SPECTRUM = ["#a85c74", "#ba7f63", "#bba86d", "#70a07d", "#5b9ab0", "#5673b8", "#7d60b8"];
    // Rings of inlay with marks like those of an instrument
    plan.disc("#554d8c", hall, R);
    plan.arch("#6f67ac", hall, R - 190, R - 30, parts(72, .012).filter((_, k) => k % 2 === 0));
    plan.arch("#5f579c", hall, R - 190, R - 30, parts(72, .012).filter((_, k) => k % 2 === 1));
    plan.ring("#8f86cf", hall, R - 226, 16).ring("#8f86cf", hall, R + 4, 16);
    plan.add("#645ba2", [x, y], R, (path) => {
        for (let k = 0; k < 24; k++) addLine(path, [[x + 1500 * Math.cos(k * PI2 / 24), y + 1500 * Math.sin(k * PI2 / 24)], [x + (R - 260) * Math.cos(k * PI2 / 24), y + (R - 260) * Math.sin(k * PI2 / 24)]]);
    }, 10);
    plan.ring("#645ba2", hall, 1500, 22).ring("#645ba2", hall, 2500, 12);
    for (let k = 0; k < 120; k++) {
        const a = k * PI2 / 120, long = k % 5 ? 60 : 130;
        plan.add("#8f86cf", [x + (R - 270) * Math.cos(a), y + (R - 270) * Math.sin(a)], 140, (path) => addLine(path, [[x + (R - 250) * Math.cos(a), y + (R - 250) * Math.sin(a)], [x + (R - 250 - long) * Math.cos(a), y + (R - 250 - long) * Math.sin(a)]]), 9);
    }
    // Where the light comes in, and what becomes of it
    const glass: Spot = [24.4, 15.7], [gx, gy] = at(...glass), size = 900, corner = (k: number, share = 1): Spot => [gx + size * share * Math.cos(-Math.PI / 2 + k * PI2 / 3), gy + size * share * Math.sin(-Math.PI / 2 + k * PI2 / 3)];
    const mix = ([ax, ay]: Spot, [bx, by]: Spot, t: number): Spot => [ax + (bx - ax) * t, ay + (by - ay) * t];
    const entry = mix(corner(0), corner(1), .46), beam = frame(entry, .21);
    plan.add("#d9d6fa", beam(2200, 0), 2300, closed([beam(-40, -52), beam(4400, -52), beam(4400, 52), beam(-40, 52)]));
    /** From the left side of the glass to the ring of the hall. */
    const ray = (t: number): [Spot, Spot] => {
        const from = mix(corner(0), corner(2), .3 + .36 * t), a = Math.PI - .36 - .66 * t, [dx, dy] = [Math.cos(a), Math.sin(a)], [ox, oy] = [from[0] - x, from[1] - y];
        const p = ox * dx + oy * dy, reach = -p + Math.sqrt(p * p - ox * ox - oy * oy + (R - 262) ** 2);
        return [from, [from[0] + reach * dx, from[1] + reach * dy]];
    };
    for (const [k, color] of SPECTRUM.entries()) {
        const [a, b] = ray(k / 7), [c, d] = ray((k + 1) / 7), middle = mix(mix(a, d, .5), mix(b, c, .5), .5);
        plan.add(color, middle, 3300, closed([a, b, d, c]));
        // The ring takes on its colour where it arrives
        const from = Math.atan2(d[1] - y, d[0] - x), to = Math.atan2(b[1] - y, b[0] - x);
        plan.arch(color, hall, R - 190, R - 30, [[from + .006, (to < from ? to + PI2 : to) - .006]]);
    }
    // The glass: a rim of three faces, each with another light, around the clear middle
    for (const [k, color] of ["#b7b2e6", "#a19ad8", "#d3d0f6"].entries()) plan.add(color, [gx, gy], size, closed([corner(k), corner(k + 1), corner(k + 1, .6), corner(k, .6)]));
    plan.add("#c5c1ee", [gx, gy], size, closed([corner(0, .6), corner(1, .6), corner(2, .6)]));
    plan.add("#e6e4fc", [gx, gy], size, closed([mix(corner(0, .6), corner(1, .6), .4), mix(corner(0, .6), corner(1, .6), .58), mix(corner(0, .6), corner(2, .6), .8), mix(corner(0, .6), corner(2, .6), .2)]));
    // Splinters of it that do the same on a small scale
    const discs: Disc[] = [{ x: gx, y: gy, r: size }];
    for (const [n, [col, row, r, turn]] of ([[17.4, 13.2, 150, .4], [26.9, 18.4, 130, 2.1], [19.4, 11, 120, 1.2], [24.8, 11.4, 140, 3.4]] as const).entries()) {
        const spot = at(col, row), own = frame(spot, turn), tip = (k: number, s = 1): Spot => own(r * s * Math.cos(k * PI2 / 3), r * s * Math.sin(k * PI2 / 3));
        SPECTRUM.forEach((color, k) => plan.add(color, spot, 760, closed([own(r * .2, (k - 3.5) * r * .1), own(r * .2, (k - 2.5) * r * .1), own(620 + 40 * (n % 2), (k - 2.5) * 62), own(620 + 40 * (n % 2), (k - 3.5) * 62)])));
        plan.add("#b7b2e6", spot, r, closed([tip(0), tip(1), tip(2)]));
        plan.add("#e6e4fc", spot, r, closed([tip(0, .5), tip(1, .5), tip(2, .5)]));
        discs.push({ x: own(300, 0)[0], y: own(300, 0)[1], r: 420 });
    }
    const onGlass = inDiscs(discs);
    return { x, y, reach: 4800, covers: (px, py, reach) => Math.hypot(px - x, py - y) < R + reach || onGlass(px, py, reach), paint: (ctx, area) => plan.paint(ctx, area) };
}

// The underworld

const BONE = "#b3a698", SOOT = "#44343a", SLAB = { pale: "#9b8d8e", light: "#8c7e80", mid: "#7b6d70", dark: "#5a4a50" };

/** One grave: a kerb around earth, and on most of them a flat slab with a cross. */
function grave(plan: Plan, spot: Spot, angle: number, seed: number): void {
    const own = frame(spot, angle), kind = hash(seed, 1, 1741), reach = 420;
    const cross = (color: string, u: number, v: number, turn: number): void => {
        const place = frame(own(u, v), angle + turn);
        plan.add(color, spot, reach, (path) => {
            quad(place, -104, -13, 88, 13)(path);
            quad(place, -62, -56, -36, 56)(path);
        });
    };
    plan.add(SLAB.dark, spot, reach, quad(own, -252, -142, 252, 142));
    plan.add(SLAB.light, spot, reach, (path) => {
        for (const v of [-124, 124]) for (let k = 0; k < 4; k++) if (hash(seed, k + v, 1742) > .12) quad(own, -240 + k * 120 + 5, v - 17, -240 + k * 120 + 115, v + 17)(path);
        for (const u of [-224, 224]) for (const v of [-52, 52]) if (hash(seed, u + v, 1743) > .1) quad(own, u - 17, v - 48, u + 17, v + 48)(path);
    });
    plan.add("#4a3a41", spot, reach, quad(own, -198, -98, 198, 98));
    if (kind < .5) {
        plan.add(SLAB.pale, spot, reach, quad(own, -180, -82, 180, 82));
        cross(SLAB.mid, 0, 0, 0);
    } else if (kind < .72) {
        // The slab broke, and one half was pushed aside
        const moved = frame(own(112, 26), angle + .32);
        plan.add(SLAB.pale, spot, reach, closed([own(-180, -82), own(-14, -82), own(-34, -20), own(4, 24), own(-20, 82), own(-180, 82)]));
        plan.add(SLAB.pale, spot, reach, closed([moved(-70, -82), moved(96, -82), moved(96, 82), moved(-78, 82), moved(-48, 24), moved(-88, -20)]));
        plan.add(SLAB.mid, spot, reach, quad(own, -128, -13, -30, 13));
        plan.add(SLAB.mid, spot, reach, quad(own, -92, -52, -66, 52));
    } else {
        // Only earth, in a mound, with a wooden cross that fell over
        plan.add("#574850", spot, reach, (path) => addLoop(path, Array.from({ length: 14 }, (_, i) => {
            const a = i * PI2 / 14, [px, py] = own(176 * Math.cos(a) * (.94 + .1 * hash(seed, i, 1744)), 82 * Math.sin(a) * (.94 + .1 * hash(seed, i, 1745)));
            return { x: px, y: py };
        })));
        plan.add("#62525a", spot, reach, (path) => { for (let k = 0; k < 6; k++) addEllipse(path, ...own(-130 + 260 * hash(seed, k, 1746), -50 + 100 * hash(seed, k, 1747)), 15, 11, angle); });
        cross("#7d6656", 20, 10, .5 * (hash(seed, 2, 1741) - .5));
    }
}
/** A piece of a wrought iron fence that somebody pushed over. */
function fence(plan: Plan, middle: Spot, angle: number, bars: number, seed: number): void {
    const own = frame(plan.at(...middle), angle), half = bars * 31, reach = half + 180;
    plan.add("#3a2d34", own(0, 0), reach, (path) => {
        for (const v of [-74, 78]) addLine(path, [own(-half - 20, v), own(half + 20, v)]);
        for (let k = 0; k < bars; k++) {
            const u = -half + 31 + k * 62;
            if (hash(seed, k, 1751) < .1) continue;
            addLine(path, [own(u, -118), own(u + (hash(seed, k, 1752) < .12 ? 26 : 0), 112)]);
        }
    }, 14);
    plan.add("#3a2d34", own(0, 0), reach, (path) => {
        for (let k = 0; k < bars; k++) if (hash(seed, k, 1751) >= .1) {
            const u = -half + 31 + k * 62;
            closed([own(u - 17, -124), own(u, -108), own(u + 17, -124), own(u, -172)])(path);
        }
        for (const u of [-half - 20, half + 20]) quad(own, u - 17, -140, u + 17, 128)(path);
    });
}

/** Graves around what is left of a chapel. */
function graveyard(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), used: Box[] = [], discs: Disc[] = [];
    const path = (...points: Spot[]) => bent(along(points.map((p) => at(...p)), 90), 14);
    const lanes = trodden([path([77.4, 47.6], [79.6, 49.4], [83.4, 50], [86.2, 50.6], [88.8, 50.2]), path([83.6, 50], [85.4, 47], [84.8, 43], [84.4, 40]), path([86.4, 50.6], [86.1, 57], [84, 60.2], [82.6, 62.6])], [], 95, { base: "#75666b", dark: "#67585e", light: "#877880" });
    // The chapel: its floor, and the lowest stones of its walls
    const [l, t, r, b] = [77.9, 51.9, 84.1, 56.5], mid = (t + b) / 2, apse = at(r, mid), R = (b - t) / 2 * CELL;
    plan.boxes("#695a61", [l, t, r, b]);
    plan.add("#695a61", apse, R + 10, (p) => {
        p.arc(...apse, R, -Math.PI / 2, Math.PI / 2);
        p.closePath();
    });
    for (let row = 0; row < 7; row++) for (let col = 0; col < 10; col++) {
        const size = .6, tl = l + .12 + col * size, tt = t + .2 + row * size;
        if (hash(col, row, 1761) > .2) plan.boxes((row + col) % 2 ? "#796a70" : "#8a7b7f", [tl + .015, tt + .015, tl + size - .015, tt + size - .015]);
    }
    plan.arch("#796a70", [r, mid], 420, R - 90, parts(12, .03, -Math.PI / 2).slice(0, 6));
    plan.arch("#8a7b7f", [r, mid], 130, 410, parts(8, .05, -Math.PI / 2).slice(0, 4).filter((_, k) => k !== 2));
    // A carpet from the door to the altar
    plan.add(WINE, at(80.9, mid), 1700, closed([at(l + .1, mid - .5), at(r - .2, mid - .5), at(r - .2, mid + .5), at(l + .5, mid + .5), at(l + .2, mid + .22), at(l + .42, mid - .05)]));
    for (const side of [-1, 1]) plan.boxes(GOLD, [l + .5, mid + side * .4 - .03, r - .2, mid + side * .4 + .03]);
    const wallStone = (box: Box, n: number): void => { if (hash(n, 1, 1762) > .16) plan.boxes(hash(n, 2, 1762) < .45 ? SLAB.light : SLAB.pale, box); };
    for (let k = 0; k < 10; k++) for (const [n, row] of [t, b].entries()) {
        const from = l - .16 + k * .634;
        wallStone([from + .02, row - .17, from + .614, row + .17], k * 2 + n);
        if (k % 3 === 1) wallStone([from + .1, row + (n ? .19 : -.45), from + .5, row + (n ? .45 : -.19)], 40 + k * 2 + n);
    }
    for (let k = 0; k < 7; k++) if (k !== 3) wallStone([l - .17, t + .19 + k * .605, l + .17, t + .775 + k * .605], 70 + k);
    plan.arch(SLAB.pale, [r, mid], R - 85, R + 85, parts(18, .025, -Math.PI / 2).slice(0, 9).filter((_, k) => k !== 6));
    // Benches, pushed over, and the altar
    for (const [n, [col, row, a]] of ([[79.5, 52.95, 0], [80.6, 53, .06], [81.7, 52.9, -.05], [82.75, 53.1, .5], [79.6, 55.5, -.04], [80.65, 55.4, .3], [81.8, 55.5, 0]] as const).entries()) {
        const own = frame(at(col, row), Math.PI / 2 + a);
        plan.add("#5a463e", at(col, row), 330, quad(own, -270, -58, 270, 58));
        plan.add(n % 2 ? "#7b6253" : "#866c5b", at(col, row), 330, (p) => {
            quad(own, -258, -46, 258, 8)(p);
            quad(own, -258, 18, 258, 46)(p);
        });
    }
    plan.boxes(SLAB.dark, [r + .12, mid - .62, r + .62, mid + .62]).boxes("#aa9c9b", [r + .16, mid - .58, r + .58, mid + .58]);
    plan.boxes(SLAB.mid, [r + .2, mid - .035, r + .54, mid + .035], [r + .27, mid - .17, r + .33, mid + .17]);
    // The rose of its window, fallen out in front of the wall
    const rose: Spot = [80.3, 50.55], [rx, ry] = at(...rose), GLASS = ["#6d74b0", "#a5617a", "#b59a63", "#5f9a8d"];
    plan.disc(SLAB.dark, rose, 392).disc("#8c7e80", rose, 372).disc("#4a3b42", rose, 318);
    for (let k = 0; k < 8; k++) {
        const a = k * PI2 / 8 + .2, own = frame([rx, ry], a);
        if (k === 5) continue;
        plan.add(GLASS[k % 4], [rx, ry], 330, (p) => {
            p.moveTo(...own(95, 0));
            p.quadraticCurveTo(...own(190, -112), ...own(262, -46));
            p.quadraticCurveTo(...own(310, 0), ...own(262, 46));
            p.quadraticCurveTo(...own(190, 112), ...own(95, 0));
            p.closePath();
        });
    }
    plan.disc("#8c7e80", rose, 84).disc(GLASS[2], rose, 52);
    for (let k = 0; k < 9; k++) {
        const a = 1.4 + 2.4 * hash(k, 1, 1763), d = 420 + 260 * hash(k, 2, 1763), spot: Spot = [rx + d * Math.cos(a), ry + .75 * d * Math.sin(a)];
        plan.add(GLASS[k % 4], spot, 50, (p) => addPolygon(p, ...spot, 3 + k % 2, hash(k, 3, 1763) * PI2, 16 + 18 * hash(k, 4, 1763)));
    }
    used.push([l - .3, t - .5, r + 1.9 + .5, b + .5], [79.4, 49.6, 81.3, 51.5]);
    // Rows of graves
    const rows: [number, number, number][] = [
        ...[79.3, 80.5, 81.7, 82.9, 84.1].map((col): [number, number, number] => [col, 58.7, Math.PI / 2]), ...[87.4, 88.6, 89.8].map((col): [number, number, number] => [col, 57.2, Math.PI / 2]),
        ...[87.4, 88.6, 89.8].map((col): [number, number, number] => [col, 59, Math.PI / 2]),
        ...[48.3, 49.3, 51.6, 52.6, 53.6, 54.6].flatMap((row): [number, number, number][] => [[90.1, row, 0], [91.7, row, 0]]),
        ...[81, 82.3, 83.4].map((col): [number, number, number] => [col, 44.5, Math.PI / 2]), [85.9, 52.2, Math.PI / 2], [80.6, 42.6, Math.PI / 2], [81.9, 42.4, Math.PI / 2],
    ];
    for (const [n, [col, row, a]] of rows.entries()) {
        const spot = at(col + .14 * (hash(n, 1, 1764) - .5), row + .16 * (hash(n, 2, 1764) - .5));
        if (!free(spot, 230) || lanes.covers(...spot, 40)) continue;
        grave(plan, spot, a + .12 * (hash(n, 3, 1764) - .5), n);
        discs.push({ x: spot[0], y: spot[1], r: 300 });
    }
    for (const [n, [col, row, a, bars]] of ([[78.4, 49.9, .75, 13], [86.9, 48.1, .15, 15], [83, 60.6, -.35, 13], [87.6, 55.9, .1, 11], [86.6, 42.6, 1.35, 14], [79.6, 46.2, 1.7, 12]] as const).entries()) {
        const spot = at(col, row), own = frame(spot, a);
        if (!free(spot, 90)) continue;
        fence(plan, [col, row], a, bars, n);
        for (const u of [-.7, 0, .7]) discs.push({ x: own(u * bars * 31, 0)[0], y: own(u * bars * 31, 0)[1], r: 260 });
    }
    const inBox = inBoxes(at, used), onDiscs = inDiscs(discs);
    return {
        x: at(84.5, 51)[0], y: at(84.5, 51)[1], reach: 7400,
        covers: (px, py, reach) => inBox(px, py, reach) || onDiscs(px, py, reach) || lanes.covers(px, py, reach),
        paint(ctx, area) {
            lanes.paint(ctx, area);
            plan.paint(ctx, area);
        },
    };
}

/** Cracks full of fire that run from one lake of lava to the other, and the chains of something that lies in the larger one. */
function emberChasm(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at), lines: { points: Spot[]; half: number }[] = [], free = onGround(map);
    /** A crack that grows thinner, turns and forks. */
    const split = (start: Spot, angle: number, steps: number, half: number, seed: number): void => {
        const points: Spot[] = [start];
        let a = angle;
        for (let i = 0; i < steps; i++) {
            const step = 150 + 130 * hash(seed, i, 1771), [px, py] = points[i];
            a += (hash(seed, i, 1772) - .5) * 1.25 + .35 * Math.sin(angle - a);
            points.push([px + step * Math.cos(a), py + step * Math.sin(a)]);
            const left = 1 - (i + 1) / steps;
            if (half * left > 9 && hash(seed, i, 1773) < .62) split(points[i + 1], a + (hash(seed, i, 1774) < .5 ? -1 : 1) * (.6 + .6 * hash(seed, i, 1775)), Math.max(2, Math.round(steps * left * .7)), half * left * .62, seed * 7 + i + 1);
        }
        lines.push({ points, half });
    };
    const [north, south] = [at(77.5, 14), at(71, 20)];
    const from = ([x, y]: Spot, d: number, a: number): Spot => [x + d * Math.cos(a), y + d * Math.sin(a)];
    for (const [n, [a, steps, half]] of ([[-2.6, 11, 40], [-1.2, 6, 26], [.5, 7, 32], [1.25, 14, 44], [2.95, 9, 36]] as const).entries()) split(from(north, 900, a), a, steps, half, 11 + n);
    for (const [n, [a, steps, half]] of ([[-1.9, 9, 36], [.65, 10, 38], [3, 5, 24]] as const).entries()) split(from(south, 650, a), a, steps, half, 31 + n);
    // From one to the other
    const between = bent(along([from(north, 850, 2.2), at(74.6, 16.4), at(74, 18), from(south, 640, -.5)], 210), 1).map((p, i): Spot => [p.x + 130 * (hash(i, 1, 1776) - .5), p.y + 130 * (hash(i, 2, 1776) - .5)]);
    const all = [...lines.map(({ points, half }) => ({ points, wide: (t: number) => half * (1 - .92 * t) })), { points: between, wide: (t: number) => 34 + 26 * Math.sin(Math.PI * t) }];
    const tracks: Point[] = [];
    for (const [color, more, share] of [[SOOT, 30, 1], ["#9f4530", 5, 1], ["#d9702f", 0, .66], ["#f0a849", 0, .26]] as const) for (const { points, wide } of all) {
        const [mx, my] = points[points.length >> 1], reach = Math.max(...points.map(([x, y]) => Math.hypot(x - mx, y - my))) + 100;
        plan.add(color, [mx, my], reach, (path) => addSplinter(path, points, (t) => wide(t) * share + more * (1 - .7 * t)));
    }
    for (const { points } of all) tracks.push(...along(points, 120));
    const near = nearTo(tracks);
    // Embers that settled around them
    for (const [color, seed] of [["#c9602f", 0], ["#eba04a", 1]] as const) for (let n = seed; n < tracks.length; n += 2) {
        const a = hash(n, 1, 1777) * PI2, d = 90 + 260 * hash(n, 2, 1777) ** 1.4, spot: Spot = [tracks[n].x + d * Math.cos(a), tracks[n].y + d * Math.sin(a)];
        if (hash(n, 3, 1777) < .55 || !free(spot, 60)) continue;
        plan.add(color, spot, 20, (path) => addPolygon(path, ...spot, 4, 0, 6 + 8 * hash(n, 4, 1777)));
    }
    const hot = ([x, y]: Spot) => (px: number, py: number): boolean => Math.hypot(px - x, py - y) < 620, discs: Disc[] = [];
    for (const [spot, lake, end, size] of [
        [[68.2, 12.4], north, from(north, 420, 2.9), 150], [[81, 18.9], north, from(north, 380, .9), 150], [[73.1, 10.1], north, from(north, 450, -2.3), 132], [[75.2, 22.6], south, from(south, 330, .7), 132],
    ] as const) {
        const start = at(spot[0], spot[1]), [mx, my] = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2], line = bent(along([start, [mx + (end[1] - start[1]) * .1, my - (end[0] - start[0]) * .1], end], 70), 30);
        anchor(plan, spot, 125);
        chain(plan, line, size);
        chain(over, line.filter((p) => Math.hypot(p.x - lake[0], p.y - lake[1]) < 1500 && !free([p.x, p.y], 0)), size, hot(lake));
        discs.push({ x: start[0], y: start[1], r: 180 }, ...line.filter((_, i) => i % 3 === 0).map(({ x, y }) => ({ x, y, r: 90 })));
    }
    const onChains = inDiscs(discs);
    return {
        x: at(74, 18)[0], y: at(74, 18)[1], reach: 7600, covers: (x, y, reach) => onChains(x, y, reach) || near(x, y, Math.min(CELL, 60 + reach)),
        paint: (ctx, area) => plan.paint(ctx, area), paintOver: (ctx, area) => over.paint(ctx, area),
    };
}

// The fort

/** A carpet along a straight line with two golden hems and a crown every now and then. */
function carpet(plan: Plan, col: number, from: number, to: number, half: number): void {
    const [x] = plan.at(col, from);
    for (let row = from; row < to; row += 2) {
        const end = Math.min(to, row + 2.02);
        plan.boxes(WINE, [col - half, row, col + half, end]);
        for (const side of [-1, 1]) plan.boxes(GOLD, [col + side * (half - .15) - .05, row, col + side * (half - .15) + .05, end], [col + side * (half - .3) - .018, row, col + side * (half - .3) + .018, end]);
    }
    for (let row = from + 1.3, k = 0; row < to - .9; row += 1.45, k++) {
        const [, y] = plan.at(col, row);
        if (k % 2) plan.add(GOLD, [x, y], 260, (path) => addCrown(path, (u, v) => [x + u, y + v], 0, 0, 190));
        else {
            plan.add(FOLD, [x, y], 330, closed([[x - 290, y], [x, y - 230], [x + 290, y], [x, y + 230]]));
            plan.add(GOLD, [x, y], 330, closed([[x - 92, y], [x, y - 72], [x + 92, y], [x, y + 72]]), 13);
        }
    }
}

/** The base of a statue, and what is left of it: its feet, those of its horse, or the point of a sword. */
function pedestal(plan: Plan, [col, row]: Spot, kind: number): Box {
    const box = (half: number): Box => [col - half, row - half, col + half, row + half], [x, y] = plan.at(col, row);
    plan.boxes(STONE.deep, box(.74)).boxes(STONE.pale, box(.7)).boxes(STONE.mid, box(.55)).boxes("#b3adc3", box(.5));
    if (kind === 0) for (const side of [-1, 1]) plan.add(STONE.dark, [x, y], 240, (path) => {
        const own = frame([x + side * 88, y], side * .2);
        path.moveTo(...own(-46, 90));
        path.bezierCurveTo(...own(-52, 150), ...own(52, 150), ...own(46, 90));
        path.bezierCurveTo(...own(38, 20), ...own(66, -50), ...own(50, -112));
        path.bezierCurveTo(...own(34, -165), ...own(-44, -165), ...own(-54, -104));
        path.bezierCurveTo(...own(-62, -44), ...own(-38, 20), ...own(-46, 90));
    });
    else if (kind === 1) plan.add(STONE.dark, [x, y], 240, (path) => {
        for (const u of [-1, 1]) for (const v of [-1, 1]) {
            path.moveTo(x + u * 100 - 44, y + v * 105 + 46);
            path.bezierCurveTo(x + u * 100 - 60, y + v * 105 - 70, x + u * 100 + 60, y + v * 105 - 70, x + u * 100 + 44, y + v * 105 + 46);
            path.quadraticCurveTo(x + u * 100, y + v * 105 + 6, x + u * 100 - 44, y + v * 105 + 46);
        }
    });
    else plan.add(STONE.dark, [x, y], 240, (path) => {
        closed([[x - 34, y - 200], [x + 34, y - 190], [x + 34, y + 120], [x, y + 190], [x - 34, y + 120]])(path);
    });
    return box(.8);
}

/** The hall before the throne: a star in the floor where the ring opens, and the carpet that leads to the Boss. */
function forecourt(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), star: Spot = [48, 27.4], [x, y] = at(...star), R = 1560, used: Box[] = [];
    // Steps below the outer wall
    for (const [k, half] of [3.6, 3.1, 2.6].entries()) plan.boxes(k % 2 ? STONE.light : STONE.pale, [48 - half, 21, 48 + half, 23.4 - k * .34]).boxes(STONE.dark, [48 - half, 23.4 - k * .34, 48 + half, 23.44 - k * .34]);
    plan.disc(STONE.dark, star, R);
    plan.arch(STONE.pale, star, R - 200, R - 18, parts(40, .014).filter((_, k) => k % 2 === 0));
    plan.arch(STONE.light, star, R - 200, R - 18, parts(40, .014).filter((_, k) => k % 2 === 1 && k !== 13));
    plan.disc("#756e88", star, R - 222);
    const tip = (a: number, d: number): Spot => [x + d * Math.cos(a), y + d * Math.sin(a)];
    for (const [turn, long, wide, colors] of [[PI2 / 16, .62, .2, ["#5f5a8e", "#6e69a0"]], [0, .8, .22, ["#8d5a6b", "#a06d7c"]]] as const) for (let k = 0; k < 8; k++) for (const side of [0, 1]) {
        const a = turn + k * PI2 / 8;
        plan.add(colors[side], [x, y], R, closed([[x, y], tip(a, R * long), tip(a + (side ? 1 : -1) * PI2 / 16, R * wide * 1.6)]));
    }
    plan.ring(GOLD, star, R - 236, 20);
    carpet(plan, 48, 21.9, 42.7, 1.12);
    for (const [n, row] of [31.2, 33.6, 36].entries()) for (const [k, col] of [45.35, 50.65].entries()) used.push(pedestal(plan, [col, row], (n + k) % 3));
    for (const [n, col] of [43.2, 52.8].entries()) used.push(pedestal(plan, [col, 23.9], n));
    // The sword of one of them, in three pieces
    const sword = frame(at(41.9, 32.1), .32), steel = "#a9a3ba";
    for (const [own, points] of [
        [sword, [[-560, -34], [-330, -34], [-330, -130], [-268, -130], [-268, 130], [-330, 130], [-330, 34], [-560, 34], [-610, 0]]],
        [frame(at(42.7, 32.35), .4), [[-150, -58], [270, -58], [300, -10], [262, 20], [280, 58], [-170, 58], [-140, 10]]],
        [frame(at(43.6, 32.95), .22), [[-190, -56], [150, -46], [330, 0], [150, 46], [-170, 56], [-200, 8]]],
    ] as readonly [(u: number, v: number) => Spot, readonly Spot[]][]) {
        plan.add(steel, own(0, 0), 640, closed(points.map(([u, v]) => own(u, v))));
        plan.add(STONE.mid, own(0, 0), 640, quad(own, -130, -7, 120, 7));
    }
    const inBox = inBoxes(at, [...used, [46.8, 21, 49.2, 43], [44.3, 21, 51.7, 23.6], [40.4, 31, 44.6, 34]]);
    return {
        x: at(48, 31)[0], y: at(48, 31)[1], reach: 6400,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < R + reach || inBox(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** The throne room: a round floor with the broken crown of the Fallen, banners along its wall, and the empty throne. */
function throneRoom(at: At, map: ZoneMap): Landmark {
    const { boss } = map, plan = new Plan(at), top = new Plan(at), wall = onWalls(map), middle = cellsOf(map, boss.x, boss.y), { x, y, radius: R } = boss;
    const FLOOR = { rim: "#8a83a0", rimDark: "#7f7894", dark: "#645d77", light: "#6b647f", heart: "#5b546d", line: "#554e66" };
    plan.disc(STONE.deep, middle, R * 1.045);
    plan.arch(FLOOR.rim, middle, R * .925, R * 1.035, parts(48, .009).filter((_, k) => k % 2 === 0));
    plan.arch(FLOOR.rimDark, middle, R * .925, R * 1.035, parts(48, .009).filter((_, k) => k % 2 === 1));
    plan.disc(FLOOR.dark, middle, R * .915);
    // Long stones that run together in the middle
    for (const [from, to, count, turn] of [[.62, .9, 32, 0], [.5, .62, 32, PI2 / 64]] as const) plan.arch(FLOOR.light, middle, R * from, R * to, parts(count, .004, turn).filter((_, k) => k % 2 === 0));
    plan.ring(BRASS, middle, R * .905, 20).ring(BRASS, middle, R * .62, 14);
    plan.disc(FLOOR.line, middle, R * .505).disc(FLOOR.heart, middle, R * .49);
    // Swords between the two rings point at whoever stands in the middle
    for (let k = 0; k < 8; k++) {
        const own = frame([x, y], (k + .5) * PI2 / 8), u = R * .76;
        plan.add("#7a738d", own(u, 0), 380, (path) => {
            closed([own(u - 300, 0), own(u - 220, -30), own(u + 150, -30), own(u + 150, 30), own(u - 220, 30)])(path);
            quad(own, u + 150, -104, u + 186, 104)(path);
            quad(own, u + 186, -18, u + 290, 18)(path);
            addEllipse(path, ...own(u + 306, 0), 32, 32);
        });
    }
    // The crown, split, with one of its points broken off
    const S = R * .36, spot = (a: number, b: number): Spot => [x + a * S, y + b * S];
    const CROWN = "#9a8558", DARK = "#7f6d4c";
    plan.add(CROWN, [x, y], S * 1.4, closed([spot(-.84, .5), spot(-1.05, -.42), spot(-.52, .06), spot(-.02, -.78), spot(.1, -.5), spot(.02, -.24), spot(.16, .02), spot(.08, .24), spot(.18, .5)]));
    plan.add(CROWN, [x, y], S * 1.4, closed([spot(.27, .5), spot(.17, .25), spot(.25, .03), spot(.12, -.2), spot(.2, -.36), spot(.52, .06), spot(.72, -.12), spot(.86, -.02), spot(.95, .02), spot(.84, .5)]));
    plan.add(CROWN, [x, y], S * 1.5, closed([spot(.86, -.3), spot(1.12, -.62), spot(1.04, -.18), spot(.96, -.26)]));
    plan.add(CROWN, [x, y], S * 1.4, (path) => {
        closed([spot(-.84, .6), spot(.2, .6), spot(.14, .84), spot(-.84, .84)])(path);
        closed([spot(.3, .6), spot(.84, .6), spot(.84, .84), spot(.24, .84)])(path);
    });
    for (const [a, b] of [[-1.05, -.6], [-.02, -.98], [1.2, -.8]]) plan.add(CROWN, [x, y], S * 1.7, (path) => addEllipse(path, ...spot(a, b), S * .1, S * .1));
    plan.add(DARK, [x, y], S * 1.4, (path) => {
        for (const a of [-.62, -.3, .02, .5, .7]) closed([spot(a - .07, .72), spot(a, .65), spot(a + .07, .72), spot(a, .79)])(path);
        for (const [a, b] of [[-.6, .32], [-.1, .28], [.56, .32]]) closed([spot(a - .09, b), spot(a, b - .13), spot(a + .09, b), spot(a, b + .13)])(path);
    });
    // Banners that hang from the wall lie on the floor before it
    const HANG = [32, 62, 118, 148, 180, 212, 238, 302, 328, 0], strips: Disc[] = [];
    for (const [n, degrees] of HANG.entries()) {
        const a = degrees * Math.PI / 180, own = frame([x, y], a);
        let far = R * 1.2;
        while (far < 6000 && !map.walls.isWall(...own(far, 0))) far += 20;
        const from = far + 60, to = Math.max(R * 1.12, far - 1080), h = 170, cloth = n % 2 ? DUSK : WINE, m = (from + to) / 2, reach = 900;
        plan.add(GOLD, own(m, 0), reach, closed([own(from, -h), own(from, h), own(to - 34, h), own(to + 108, 0), own(to - 34, -h)]));
        plan.add(cloth, own(m, 0), reach, closed([own(from, -h + 20), own(from, h - 20), own(to + 6, h - 20), own(to + 134, 0), own(to + 6, -h + 20)]));
        plan.add(GOLD, own(m, 0), reach, (path) => addCrown(path, (u, v) => own(m + 60 - v, u), 0, 0, 92));
        for (const u of [from - 200, m, to + 160]) strips.push({ x: own(u, 0)[0], y: own(u, 0)[1], r: 260 });
    }
    // The steps to the throne, which stands against the wall
    const foot = at(48, 57.4), base = 57.4;
    for (const [k, r] of [1420, 1210, 1000].entries()) plan.disc(STONE.dark, [48, base], r).disc(k % 2 ? STONE.light : STONE.pale, [48, base], r - 20);
    plan.boxes(WINE, [47.3, 55.3, 48.7, 57.6]).boxes(GOLD, [47.4, 55.3, 47.47, 57.6], [48.53, 55.3, 48.6, 57.6]);
    top.boxes(IRON.dark, [46.6, 56.9, 49.4, 59.3]).boxes(BRASS, [46.7, 57, 49.3, 59.2]).boxes(IRON.dark, [46.95, 57, 49.05, 58.6]).boxes(WINE, [47.05, 57, 48.95, 58.5]);
    top.boxes(GOLD, [46.7, 57, 46.95, 58.7], [49.05, 57, 49.3, 58.7]);
    for (const col of [46.825, 49.175]) top.disc("#cdb47a", [col, 57.2], 74);
    const back = at(48, 58.95);
    top.add("#cdb47a", back, 700, (path) => { for (const u of [-1, -.5, 0, .5, 1]) closed([[back[0] + u * 560 - 70, back[1] + 60], [back[0] + u * 560 + 70, back[1] + 60], [back[0] + u * 560, back[1] + 330 - 90 * Math.abs(u)]])(path); });
    top.add("#cdb47a", back, 300, (path) => addCrown(path, (u, v) => [back[0] + u, back[1] + v], 0, 0, 105));
    const onStrips = inDiscs(strips), onCarpet = inBoxes(at, [[46.8, 38, 49.2, 43]]);
    return {
        x, y, reach: 6200,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < R * 1.05 + reach || Math.hypot(px - foot[0], py - foot[1]) < 1440 + reach || onStrips(px, py, reach) || onCarpet(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area), paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** All around the inner ring: the walk of its guards, sills where it opens, and what they left behind. */
export function citadelWays(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), throne: Spot = [48, 48], [x, y] = at(...throne), R = 21 * CELL, discs: Disc[] = [], free = onGround(map);
    const polar = (degrees: number, r: number): Spot => [x + r * CELL * Math.cos(degrees * Math.PI / 180), y + r * CELL * Math.sin(degrees * Math.PI / 180)];
    const isFort = (px: number, py: number): boolean => map.at(px, py)?.area.biome === "fort";
    // The walk
    const COUNT = 128, HALF = 380;
    for (const [k, [a, b]] of parts(COUNT, .0036).entries()) {
        const m = (a + b) / 2, px = x + R * Math.cos(m), py = y + R * Math.sin(m), degrees = ((m * 180 / Math.PI) + 360) % 360;
        if (!isFort(px, py) || degrees > 261 && degrees < 279) continue;
        plan.arch(STONE.dark, throne, R - HALF - 112, R + HALF + 112, [[a - .003, b + .003]]);
        for (const [from, to] of [[-HALF - 100, -HALF - 14], [HALF + 14, HALF + 100]]) plan.arch(k % 2 ? STONE.light : STONE.pale, throne, R + from, R + to, [[a, b]]);
        // Two stones side by side, their joint not always in the same place
        const joint = k % 2 ? 110 : -110;
        for (const [n, [from, to]] of [[-HALF, joint - 5], [joint + 5, HALF]].entries()) {
            const roll = hash(k, n, 1791);
            if (roll > .04) plan.arch(roll < .3 ? "#8a839c" : roll > .82 ? "#9a93ac" : "#918aa4", throne, R + from, R + to, [[a, b]]);
        }
    }
    const onWalk = (px: number, py: number, reach: number): boolean => Math.abs(Math.hypot(px - x, py - y) - R) < HALF + 130 + reach;
    // Drains in it
    for (const degrees of [8, 38, 66, 97, 126, 157, 193, 223, 317, 347]) {
        const spot = polar(degrees, 21), own = frame(spot, degrees * Math.PI / 180);
        if (!free(spot, 160)) continue;
        plan.add(STONE.deep, spot, 170, (path) => addEllipse(path, ...spot, 150, 150));
        plan.add("#3f394b", spot, 150, (path) => addEllipse(path, ...spot, 122, 122));
        plan.add(STONE.deep, spot, 150, (path) => { for (const u of [-72, -24, 24, 72]) addLine(path, [own(u, -Math.sqrt(118 ** 2 - u * u)), own(u, Math.sqrt(118 ** 2 - u * u))]); }, 19);
    }
    // Sills under the two gates to the caves and the underworld, each with its portcullis on the floor behind it
    for (const [l, side] of [[21.3, 1], [74.2, -1]] as const) {
        plan.boxes(STONE.deep, [l, 42, l + 1, 53]);
        for (let row = 42; row < 53; row += .8) plan.boxes(hash(Math.round(row * 10), l, 1792) < .4 ? STONE.light : STONE.pale, [l + .03, row + .02, l + .97, row + .78]);
        for (let row = 42.4; row < 53; row += .8) plan.boxes("#3f394b", [l + .4, row - .09, l + .6, row + .09]);
        const c = l + .5 + side * 2.15;
        portcullis(plan, [c, 48.2], -side * Math.PI / 2 + .12 * side, 1650, 900);
        discs.push(...[46.4, 47.6, 48.8, 50].map((row) => ({ x: at(c, row)[0], y: at(c, row)[1], r: 560 })), ...[44, 46, 48, 50, 52].map((row) => ({ x: at(l + .5, row)[0], y: at(l + .5, row)[1], r: 480 })));
    }
    // Where cannons stood along the outer wall: a platform of planks, the pivot, and the rail on which they turned
    for (const [n, degrees] of [18, 40, 58, 112, 140, 160, 200, 214, 330, 344].entries()) {
        const own = frame(polar(degrees, 23.9), degrees * Math.PI / 180), spot = own(0, 0);
        if (!free(own(60, 0), 260) || !isFort(...spot)) continue;
        plan.add(GAP, spot, 700, closed([own(-320, -330), own(330, -210), own(330, 210), own(-320, 330)]));
        for (let k = 0; k < 7; k++) {
            const u = -312 + k * 92, wide = (at0: number): number => 330 - 120 * (at0 + 320) / 650;
            if (hash(n, k, 1793) > .08) plan.add(WOOD[Math.floor(hash(n, k, 1794) * 3)], spot, 700, closed([own(u, -wide(u) + 8), own(u + 84, -wide(u + 84) + 8), own(u + 84, wide(u + 84) - 8), own(u, wide(u) - 8)]));
        }
        const pivot = own(240, 0), a = degrees * Math.PI / 180 + Math.PI;
        for (const [r, color, line] of [[470, IRON.dark, 40], [470, IRON.light, 16]] as const) plan.add(color, spot, 700, (path) => {
            path.moveTo(pivot[0] + r * Math.cos(a - .62), pivot[1] + r * Math.sin(a - .62));
            path.arc(...pivot, r, a - .62, a + .62);
        }, line);
        plan.add(IRON.mid, pivot, 90, (path) => addPolygon(path, ...pivot, 8, a, 74));
        plan.add(IRON.dark, pivot, 90, (path) => addEllipse(path, ...pivot, 34, 34));
        discs.push({ x: spot[0], y: spot[1], r: 460 });
    }
    // Racks along the inner wall, with what nobody took to the last fight
    for (const [n, degrees] of [28, 74, 102, 150, 172, 208, 232, 308, 336].entries()) {
        const own = frame(polar(degrees, 18.6), degrees * Math.PI / 180 + Math.PI / 2), spot = own(0, 0);
        if (!free(spot, 210)) continue;
        plan.add(GAP, spot, 480, (path) => {
            quad(own, -420, -92, 420, -48)(path);
            quad(own, -420, 58, 420, 102)(path);
        });
        plan.add(WOOD[1], spot, 480, (path) => {
            quad(own, -412, -84, 412, -56)(path);
            quad(own, -412, 66, 412, 94)(path);
        });
        for (let k = 0; k < 6; k++) {
            const u = -335 + k * 134, roll = hash(n, k, 1795), lean = 30 * (hash(n, k, 1796) - .5);
            if (roll < .2) continue;
            if (roll < .5) {
                // A spear
                plan.add(WOOD[2], spot, 480, (path) => addLine(path, [own(u, 195), own(u + lean, -150)]), 15);
                plan.add("#aaa4bb", spot, 480, closed([own(u + lean - 21, -150), own(u + lean, -245), own(u + lean + 21, -150), own(u + lean, -128)]));
            } else if (roll < .76) {
                // A sword
                plan.add("#aaa4bb", spot, 480, closed([own(u - 17, 90), own(u + lean - 14, -150), own(u + lean, -195), own(u + lean + 14, -150), own(u + 17, 90)]));
                plan.add(BRASS, spot, 480, (path) => {
                    quad(own, u - 48, 90, u + 48, 108)(path);
                    quad(own, u - 9, 108, u + 9, 172)(path);
                });
            } else {
                // An axe
                plan.add(WOOD[2], spot, 480, (path) => addLine(path, [own(u, 190), own(u + lean, -190)]), 16);
                plan.add("#aaa4bb", spot, 480, (path) => {
                    path.moveTo(...own(u + lean - 6, -176));
                    path.quadraticCurveTo(...own(u + lean + 60, -200), ...own(u + lean + 78, -128));
                    path.quadraticCurveTo(...own(u + lean + 44, -110), ...own(u + lean - 6, -118));
                    path.closePath();
                });
            }
        }
        for (const u of [-300, 0, 300]) discs.push({ x: own(u, 0)[0], y: own(u, 0)[1], r: 260 });
    }
    const onDiscs = inDiscs(discs);
    return { x: 0, y: 0, reach: map.width, covers: (px, py, reach) => onDiscs(px, py, reach) || isFort(px, py) && onWalk(px, py, reach), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** By the names of the spawn areas. */
export const CITADEL_LANDMARKS: LandmarkMakers = {
    "Gate": (_, at, map) => gate(at, map),
    "Crystal Grove": (_, at, map) => crystalGrove(at, map),
    "Prism Hall": (_, at) => prismHall(at),
    "Graveyard": (_, at, map) => graveyard(at, map),
    "Ember Chasm": (_, at, map) => emberChasm(at, map),
    "Forecourt": (_, at, map) => forecourt(at, map),
    "Boss Arena": (_, at, map) => throneRoom(at, map),
};
