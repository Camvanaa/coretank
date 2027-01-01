import type { Point } from "../../../shared/src/wallOutline";
import { hash } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { dressing, seedOf, type Prop } from "./dressing";
import { addCrown, addCurve, addEllipse, addLine, addLoop, addPolygon, addSplinter, addStrip, Region, type WorldRect } from "./groundShapes";
import { along, bent, blob, CELL, closed, frame, inBoxes, inCells, inDiscs, nearTo, onGround, parts, PI2, Plan, trodden, type At, type Box, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";
import { jointGrass, looseBlocks, pavingStar, ruinColumn } from "./ruinsLandmarks";
import { addTower, LINE_WIDTH, paintTowers, towerPaths } from "./wallLooks";
import { missingSlab } from "./wastesLandmarks";

// The Citadel (#104): what is left of a siege. The fort is laid out around the throne and drawn with straight lines and
// circles like the Ruins; the caves and the underworld around it have grown. Places are given in cells, sizes in units.

const STONE = { pale: "#a39cb5", light: "#958ea7", mid: "#8780a0", dark: "#6a637b", deep: "#585169" };
const GOLD = "#b59a63", BRASS = "#9c855a", WINE = "#7c475b", FOLD = "#6b3c4e", DUSK = "#50528a";
const IRON = { light: "#79718a", mid: "#5c556b", dark: "#443e51" }, WOOD = ["#8b6d52", "#96785c", "#80634a"] as const, GAP = "#4f3d33";

const middleOf = ([l, t, r, b]: Box): Spot => [(l + r) / 2, (t + b) / 2];
const quad = (own: (u: number, v: number) => Spot, l: number, t: number, r: number, b: number) => closed([own(l, t), own(r, t), own(r, b), own(l, b)]);

/** The walls that stand free around `(x, y)`, up to `reach` away: the middle and half the width of each. */
function freeWalls(x: number, y: number, reach: number, { walls }: ZoneMap): Disc[] {
    return walls.loops.flatMap((loop) => {
        const xs = loop.map((p) => p.x), ys = loop.map((p) => p.y), l = Math.min(...xs), t = Math.min(...ys), w = Math.max(...xs) - l, h = Math.max(...ys) - t;
        const disc = { x: l + w / 2, y: t + h / 2, r: Math.max(w, h) / 2 };
        return disc.r < 4.5 * CELL && Math.hypot(disc.x - x, disc.y - y) < reach ? [disc] : [];
    });
}

/** Center of water tiles (`~`) within `radius` cells of `middle`. */
function waterCenter(middle: Spot, radius: number, map: ZoneMap): Spot {
    const [mc, mr] = map.toPlan(...middle), { tiles } = map;
    let sx = 0, sy = 0, n = 0;
    for (let r = Math.max(0, Math.floor(mr - radius)); r <= Math.min(tiles.length - 1, Math.ceil(mr + radius)); r++) {
        for (let c = Math.max(0, Math.floor(mc - radius)); c <= Math.min(tiles[r].length - 1, Math.ceil(mc + radius)); c++) {
            if (tiles[r][c] === "~" && Math.hypot(c + .5 - mc, r + .5 - mr) <= radius) { sx += c + .5; sy += r + .5; n++; }
        }
    }
    return n ? map.fromPlan(sx / n, sy / n) : middle;
}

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
    const plan = new Plan(at), towers = towerPaths(), top = new Plan(at), wall = onWalls(map);
    const [X, Y] = map.map.entrance, middle: Spot = [X, Y - 8.5], [x, y] = at(...middle);
    // The ditch between its two kerbs, tucked under the curving south walls
    const ditchT = Y + 2.4, ditchB = Y + 5.2;
    plan.boxes("#6b5f67", [X - 9.5, ditchT, X + 9.5, ditchB]);
    for (let k = 0; k < 64; k++) {
        const spot = at(X - 8.5 + 17 * hash(k, 1, 1701), ditchT + .3 + 2.2 * hash(k, 2, 1701)), r = 10 + 26 * hash(k, 3, 1701) ** 2;
        plan.add(k % 3 ? "#5e535b" : "#7d7079", spot, 60, (path) => addPolygon(path, ...spot, 5, hash(k, 4, 1701) * PI2, (i) => r * (.75 + .5 * hash(k, 5 + i, 1701))));
    }
    for (const [t, b] of [[ditchT - .28, ditchT + .04], [ditchB - .04, ditchB + .28]]) {
        plan.boxes(STONE.dark, [X - 9.5, t - .03, X + 9.5, b + .03]);
        for (let l = X - 9.5, k = 0; l < X + 9.4; k++) {
            const w = .5 + .35 * hash(k, t * 10, 1702);
            if (hash(k, t * 10, 1703) > .06) plan.boxes(hash(k, t * 10, 1704) < .4 ? STONE.light : STONE.pale, [l + .02, t, l + w - .02, b]);
            l += w;
        }
    }
    // Two roads of pale stone, to the left and to the right, and the walk south between the gate piers
    for (const side of [-1, 1]) for (let k = 0; k < 13; k++) for (const row of [-1, 0, 1]) {
        const from = 2.15 + k * .56 + (row ? .28 : 0), l = X + side * from, r = X + side * (from + .53);
        if (from + .53 > 9.4 || hash(k, row * 2 + side, 1705) < .03 * k) continue;
        plan.boxes(hash(k, row * 3 + side, 1706) < .5 ? STONE.light : STONE.pale, [Math.min(l, r), middle[1] + row * .5 - .235, Math.max(l, r), middle[1] + row * .5 + .235]);
    }
    for (let k = 0; k < 10; k++) for (const col of [-1, 0, 1]) {
        const t = middle[1] + 2.15 + k * .56 + (col ? .28 : 0);
        if (t + .53 > Y - .9 || hash(k, col * 2 + 9, 1705) < .03 * k) continue;
        plan.boxes(hash(k, col * 3 + 9, 1706) < .5 ? STONE.light : STONE.pale, [X + col * .5 - .235, t, X + col * .5 + .235, t + .53]);
    }
    // Half of it is crystal, half of it is ash
    const S = 1.22;
    plan.disc(STONE.dark, middle, 860 * S);
    plan.arch(STONE.pale, middle, 716 * S, 846 * S, parts(28, .02).filter((_, k) => k % 2 === 0));
    plan.arch(STONE.light, middle, 716 * S, 846 * S, parts(28, .02).filter((_, k) => k % 2 === 1 && k !== 9));
    for (const [color, side] of [["#5d5595", 1], ["#5e4e56", -1]] as const) plan.add(color, [x, y], 700 * S, (path) => {
        path.arc(x, y, 696 * S, Math.PI / 2, -Math.PI / 2, side < 0);
        path.closePath();
    });
    for (const [n, [turn, long]] of ([[0, 470], [-.5, 380], [.5, 380], [-.98, 300], [.98, 300]] as const).entries()) {
        const own = frame([x - 200 * S, y], Math.PI + turn), half = (62 - 6 * n) * S;
        plan.add("#8376c6", [x, y], 720 * S, closed([own(20 * S, -half * .5), own((long - 90) * S, -half), own(long * S, 0), own(20 * S, 0)]));
        plan.add("#a79de0", [x, y], 720 * S, closed([own(20 * S, half * .5), own((long - 90) * S, half), own(long * S, 0), own(20 * S, 0)]));
    }
    for (const [color, s] of [["#b5502f", 1], ["#e08a3e", .62]] as const) plan.add(color, [x, y], 720 * S, (path) => {
        // A flame
        const own = (u: number, v: number): Spot => [x + (415 + u * s) * S, y + (60 + v * s + (1 - s) * 120) * S];
        path.moveTo(...own(0, 230));
        path.bezierCurveTo(...own(-250, 220), ...own(-230, -20), ...own(-90, -130));
        path.bezierCurveTo(...own(-90, -60), ...own(-50, -40), ...own(-30, -50));
        path.bezierCurveTo(...own(-70, -190), ...own(10, -300), ...own(70, -360));
        path.bezierCurveTo(...own(60, -210), ...own(230, -110), ...own(210, 70));
        path.bezierCurveTo(...own(200, 190), ...own(110, 230), ...own(0, 230));
        path.closePath();
    });
    plan.boxes(GOLD, [X - .05, middle[1] - 1.7, X + .05, middle[1] + 1.7]);
    plan.disc(GOLD, middle, 330 * S).disc(STONE.deep, middle, 296 * S);
    // The bridge
    const [l, r] = [X - 2.35, X + 2.35], end = Y + 1.8, south = Y + 8.8;
    plan.boxes(GAP, [l, end, r, south]);
    for (let t = end + .2, k = 0; t < south; k++) {
        const h = .3 + .1 * hash(k, 1, 1707), short = hash(k, 2, 1707) < .18 ? .12 + .3 * hash(k, 3, 1707) : 0, left = hash(k, 4, 1707) < .5;
        plan.boxes(WOOD[Math.floor(hash(k, 5, 1707) * 3)], [l + (left ? short : 0), t, r - (left ? 0 : short), t + h - .035]);
        t += h;
    }
    for (const side of [-1, 1]) {
        const c = X + side * 1.68;
        plan.boxes(IRON.mid, [c - .13, end, c + .13, south]);
        for (let t = end + .5; t < south; t += .7) plan.disc(IRON.light, [c, t], 24);
    }
    plan.boxes(IRON.dark, [l - .06, end - .04, r + .06, end + .24]);
    for (let k = 0; k < 11; k++) plan.disc(IRON.light, [l + .2 + k * (r - l - .4) / 10, end + .1], 19);
    for (const side of [-1, 1]) {
        const from = at(X + side * 2.12, end + .52), to = at(X + side * 5.2, Y + 7.4);
        plan.disc(IRON.dark, [X + side * 2.12, end + .52], 74);
        chain(plan, bent(along([from, [from[0] + side * 420, from[1] + 900], [to[0] - side * 260, to[1] - 900], to], 60), 40), 104);
    }
    // Its house, the portcullis drawn up into it, and the towers on the piers and the flanking walls
    const house = Y + 8.0;
    top.boxes(IRON.dark, [X - 3.0, house + .02, X + 3.0, house + 2.5]).boxes("#5b546c", [X - 2.85, house + .62, X + 2.85, house + 2.5]).boxes(GAP, [X - 2.35, house, X + 2.35, house + .5]);
    for (let k = 0; k < 9; k++) top.boxes(IRON.light, [X - 2.14 + k * .52 - .055, house, X - 2.14 + k * .52 + .055, house + .42]);
    for (let k = 0; k < 7; k++) top.boxes("#847d97", [X - 2.8 + k * .86, house + .68, X - 2.8 + k * .86 + .5, house + .98]);
    const drums = ([[X - 4.3, house + .2, 650], [X + 4.3, house + .2, 650], [X - 6, Y - 4, 860], [X + 6, Y - 4, 860], [X - 7.5, Y - 15.2, 620], [X + 7.5, Y - 15.2, 620]] as const).map(([col, row, size]) => {
        const [tx, ty] = at(col, row);
        addTower(tx, ty, size, .1, towers);
        return { x: tx, y: ty, r: size };
    });
    const boxes = inBoxes(at, [[X - 9.5, ditchT - .4, X + 9.5, ditchB + .4], [l, end, r, south], [X - 9.5, middle[1] - .8, X + 9.5, middle[1] + .8], [X - .8, middle[1] + 2, X + .8, Y - .8]]);
    return {
        x: at(X, Y - 1.5)[0], y: at(X, Y - 1.5)[1], reach: 8800,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < 880 * S + reach || boxes(px, py, reach),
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
function crystalGrove(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const [mc, mr] = map.toPlan(...middle), cx = Math.round(mc), cy = Math.round(mr);
    const nests = [
        [-6.8, -5.2, 1.15, .3, 0], [6.4, -5.5, 1.1, 1.9, 1], [-7.8, .4, 1.25, .9, 2], [7.2, -.4, 1.05, 2.2, 0],
        [-7.0, 5.8, 1.0, 1.4, 1], [6.8, 5.4, 1.05, .5, 2], [.2, -8.2, .95, 2.7, 0], [-3.4, -7.8, .75, .6, 2],
        [3.6, -7.6, .8, 1.7, 1], [-.2, .2, 1.05, .8, 1], [-4.2, 7.6, .8, 2.3, 0], [4.2, 7.5, .8, .4, 2],
    ] as const, SETS = [VIOLET, ROSE, AZURE];
    for (const [n, [dc, dr, size, turn, set]] of nests.entries()) {
        const spotMiddle = at(cx + dc, cy + dr), random = (k: number): number => hash(n, k, 1731), count = size > .9 ? 7 : 5;
        plan.add("#4e4687", spotMiddle, 900 * size, (path) => addLoop(path, blob(...spotMiddle, 590 * size, 1732 + n)));
        plan.add("#554c8e", spotMiddle, 900 * size, (path) => {
            for (let k = 0; k < 16; k++) {
                const a = random(k) * PI2, d = (300 + 420 * random(20 + k)) * size, spot: Spot = [spotMiddle[0] + d * Math.cos(a), spotMiddle[1] + d * Math.sin(a)];
                addPolygon(path, ...spot, 5, a, (i) => (40 + 60 * random(40 + k)) * (.7 + .6 * random(60 + i + k)));
            }
        });
        for (let k = 0; k < count; k++) {
            const a = turn + k * 2.4 + .5 * (random(80 + k) - .5), off = (90 + 330 * random(90 + k)) * size, long = (1450 - 130 * k + 260 * random(100 + k)) * size, half = (118 - 9 * k) * size;
            const spot: Spot = [spotMiddle[0] + off * Math.cos(a + 1.4), spotMiddle[1] + off * Math.sin(a + 1.4)], own = frame(spot, a);
            prism(plan, spot, a, long, half, SETS[k % 3 === 2 ? (set + 1) % 3 : set], random(110 + k) < .3);
            for (const u of [-.35, 0, .35]) discs.push({ x: own(u * long, 0)[0], y: own(u * long, 0)[1], r: long * .2 });
        }
    }
    const druses = [
        [-4.8, -2.0, 220], [4.8, -2.2, 210], [-8.8, -2.6, 190], [8.5, 2.4, 180], [-1.8, -6.2, 200], [2.4, -6.0, 190],
        [-7.6, 3.2, 210], [7.8, -3.2, 180], [-6.2, 8.2, 190], [6.0, 8.0, 200], [-2.0, 5.2, 160], [2.2, 5.0, 160],
        [-4.6, -8.8, 170], [4.8, -8.6, 170],
    ] as const;
    for (const [n, [dc, dr, size]] of druses.entries()) {
        const spot = at(cx + dc, cy + dr);
        if (!free(spot, 150)) continue;
        druse(plan, spot, size, SETS[n % 3], n * 1.7);
        discs.push({ x: spot[0], y: spot[1], r: size * 1.25 });
    }
    const [x, y] = at(cx, cy);
    return { x, y, reach: 7500, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

const SPECTRUM = ["#a85c74", "#ba7f63", "#bba86d", "#70a07d", "#5b9ab0", "#5673b8", "#7d60b8"];
/** A prism of glass that takes a beam of light apart, centred on the crystal pillar of the round hall. */
function prismHall(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map), free = onGround(map);
    const pillar = freeWalls(...middle, 6 * CELL, map)[0];
    const [x, y]: Spot = pillar ? [pillar.x, pillar.y] : middle, hall = map.toPlan(x, y), R = 5450;
    // Rings of inlay with marks like those of an instrument
    plan.disc("#554d8c", hall, R);
    plan.arch("#6f67ac", hall, R - 210, R - 30, parts(96, .01).filter((_, k) => k % 2 === 0));
    plan.arch("#5f579c", hall, R - 210, R - 30, parts(96, .01).filter((_, k) => k % 2 === 1));
    plan.ring("#8f86cf", hall, R - 248, 16).ring("#8f86cf", hall, R + 4, 16);
    plan.add("#645ba2", [x, y], R, (path) => {
        for (let k = 0; k < 24; k++) addLine(path, [[x + 2400 * Math.cos(k * PI2 / 24), y + 2400 * Math.sin(k * PI2 / 24)], [x + (R - 275) * Math.cos(k * PI2 / 24), y + (R - 275) * Math.sin(k * PI2 / 24)]]);
    }, 10);
    plan.ring("#645ba2", hall, 2400, 22).ring("#645ba2", hall, 3500, 12);
    for (let k = 0; k < 144; k++) {
        const a = k * PI2 / 144, long = k % 6 ? 65 : 140;
        plan.add("#8f86cf", [x + (R - 290) * Math.cos(a), y + (R - 290) * Math.sin(a)], 150, (path) => addLine(path, [[x + (R - 265) * Math.cos(a), y + (R - 265) * Math.sin(a)], [x + (R - 265 - long) * Math.cos(a), y + (R - 265 - long) * Math.sin(a)]]), 9);
    }
    // White beam arriving from the Crystal Heart passage (NE) into the diamond pillar, fanning out to the west
    const beam = frame([x, y], -.82);
    plan.add("#d9d6fa", beam(2800, 0), 3000, closed([beam(900, -64), beam(R - 260, -64), beam(R - 260, 64), beam(900, 64)]));
    const fanFrom = 2.05, fanSpan = 1.25;
    for (const [k, color] of SPECTRUM.entries()) {
        const a0 = fanFrom + fanSpan * k / 7, a1 = fanFrom + fanSpan * (k + 1) / 7, am = (a0 + a1) / 2;
        const inner = 1100, outer = R - 262;
        const p0: Spot = [x + inner * Math.cos(a0), y + inner * Math.sin(a0)], p1: Spot = [x + outer * Math.cos(a0), y + outer * Math.sin(a0)];
        const p2: Spot = [x + outer * Math.cos(a1), y + outer * Math.sin(a1)], p3: Spot = [x + inner * Math.cos(a1), y + inner * Math.sin(a1)];
        plan.add(color, [x + (inner + outer) / 2 * Math.cos(am), y + (inner + outer) / 2 * Math.sin(am)], outer / 2 + 400, closed([p0, p1, p2, p3]));
        plan.arch(color, hall, R - 210, R - 30, [[a0 + .005, a1 - .005]]);
    }
    // Faceted glass cap on the central crystal pillar
    const cap = 1650, corner = (k: number, share = 1): Spot => [x + cap * share * Math.cos(k * Math.PI / 2), y + cap * share * Math.sin(k * Math.PI / 2)];
    for (const [k, color] of ["#b7b2e6", "#a19ad8", "#c5c1ee", "#d3d0f6"].entries()) {
        top.add(color, [x, y], cap, closed([corner(k), corner((k + 1) % 4), corner((k + 1) % 4, .56), corner(k, .56)]));
    }
    top.add("#d9d6fa", [x, y], cap, closed([corner(0, .56), corner(1, .56), corner(2, .56), corner(3, .56)]));
    top.add("#e6e4fc", [x, y], cap, closed([corner(0, .56), corner(3, .56), corner(2, .22), corner(0, .22)]));
    // Splinters of glass around the hall that split light on a small scale
    const discs: Disc[] = [];
    const splinters = [
        [-6.6, -5.0, 160, .4], [6.8, -4.6, 150, 2.1], [-7.4, 2.0, 140, 1.1],
        [7.2, 3.0, 150, 3.4], [-5.2, 6.4, 145, 5.4], [5.8, 5.6, 140, 4.1],
    ] as const;
    for (const [n, [dc, dr, r, turn]] of splinters.entries()) {
        const spot: Spot = [x + dc * CELL, y + dr * CELL];
        if (!free(spot, 240)) continue;
        const own = frame(spot, turn), tip = (k: number, s = 1): Spot => own(r * s * Math.cos(k * PI2 / 3), r * s * Math.sin(k * PI2 / 3));
        SPECTRUM.forEach((color, k) => plan.add(color, spot, 780, closed([own(r * .2, (k - 3.5) * r * .1), own(r * .2, (k - 2.5) * r * .1), own(640 + 40 * (n % 2), (k - 2.5) * 62), own(640 + 40 * (n % 2), (k - 3.5) * 62)])));
        plan.add("#b7b2e6", spot, r, closed([tip(0), tip(1), tip(2)]));
        plan.add("#e6e4fc", spot, r, closed([tip(0, .5), tip(1, .5), tip(2, .5)]));
        discs.push({ x: own(300, 0)[0], y: own(300, 0)[1], r: 420 });
    }
    const onGlass = inDiscs(discs);
    return {
        x, y, reach: R + 550,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < R + reach || onGlass(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** The deepest crystal chamber: veined octagonal floor around the central diamond and druses in its alcoves. */
function crystalHeart(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map), free = onGround(map);
    const pillar = freeWalls(...middle, 7 * CELL, map)[0];
    const [x, y]: Spot = pillar ? [pillar.x, pillar.y] : middle, heart = map.toPlan(x, y), discs: Disc[] = [];
    // Recessed octagonal resonance floor and radial crystal veins
    const oct = (r: number): Spot[] => Array.from({ length: 8 }, (_, k) => [x + r * Math.cos(k * PI2 / 8 + Math.PI / 8), y + r * Math.sin(k * PI2 / 8 + Math.PI / 8)]);
    plan.add("#4e4687", [x, y], 3700, closed(oct(3600)));
    plan.disc("#554d8c", heart, 3150);
    plan.add("#645ba2", [x, y], 3700, closed(oct(3450)), 22);
    plan.ring("#8f86cf", heart, 2550, 16);
    for (let k = 0; k < 8; k++) {
        const a = k * PI2 / 8, far = k % 2 ? 4300 : 3950;
        plan.add(k % 2 ? "#8f86cf" : "#b5a9e6", [x + far / 2 * Math.cos(a), y + far / 2 * Math.sin(a)], far / 2 + 100,
            (path) => addLine(path, [[x + 1450 * Math.cos(a), y + 1450 * Math.sin(a)], [x + far * Math.cos(a), y + far * Math.sin(a)]]), k % 2 ? 14 : 20);
    }
    // Faceted violet crown on the central diamond pillar
    const cap = 1650, corner = (k: number, share = 1): Spot => [x + cap * share * Math.cos(k * Math.PI / 2), y + cap * share * Math.sin(k * Math.PI / 2)];
    for (const [k, color] of [VIOLET[0], VIOLET[1], VIOLET[2], VIOLET[3]].entries()) {
        top.add(color, [x, y], cap, closed([corner(k), corner((k + 1) % 4), corner((k + 1) % 4, .5), corner(k, .5)]));
    }
    top.add("#e6e4fc", [x, y], cap, closed([corner(0, .5), corner(1, .5), corner(2, .5), corner(3, .5)]));
    // Druses and fallen prisms around the outer ring, leaving the northern reading stone clear
    const SETS = [VIOLET, ROSE, AZURE];
    for (let k = 0; k < 8; k++) {
        const a = .35 + k * PI2 / 8;
        if (Math.abs(Math.atan2(Math.sin(a + Math.PI / 2), Math.cos(a + Math.PI / 2))) < .45) continue;
        const d = (7.4 + .9 * hash(k, 1, 1741)) * CELL, spot: Spot = [x + d * Math.cos(a), y + d * Math.sin(a)];
        if (!free(spot, 200)) continue;
        druse(plan, spot, 220 + 60 * hash(k, 2, 1741), SETS[k % 3], k * 2.1 + .5);
        prism(plan, [spot[0] + 240 * Math.cos(a + 1.2), spot[1] + 240 * Math.sin(a + 1.2)], a + 1.6, 1100, 95, SETS[(k + 1) % 3], true);
        discs.push({ x: spot[0], y: spot[1], r: 620 });
    }
    const onDruses = inDiscs(discs);
    return {
        x, y, reach: 5600,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < 3650 + reach || onDruses(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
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
function graveyard(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), used: Box[] = [], discs: Disc[] = [];
    const stones = freeWalls(...middle, 12 * CELL, map);
    const [cx, cy]: Spot = stones.length
        ? [Math.round(map.toPlan(stones.reduce((s, d) => s + d.x, 0) / stones.length, 0)[0]), Math.round(map.toPlan(0, stones.reduce((s, d) => s + d.y, 0) / stones.length)[1])]
        : [Math.round(map.toPlan(...middle)[0]), Math.round(map.toPlan(...middle)[1]) + 3];
    const rel = (dc: number, dr: number): Spot => [cx + dc, cy + dr];
    const path = (...points: Spot[]) => bent(along(points.map(([dc, dr]) => at(cx + dc, cy + dr)), 90), 14);
    const lanes = trodden([
        path([-11.5, -1.5], [-6.5, -1.5], [0, -1.5], [5.5, -2.5], [6.5, -8], [6.5, -13.5], [8.5, -13.5]),
        path([6.5, -8], [3, -11], [.5, -16], [0, -21]),
        path([-6.5, -1.5], [-8.2, 2.5], [-6.6, 6.4], [-4.8, 6.4]),
    ], [], 95, { base: "#75666b", dark: "#67585e", light: "#877880" });
    // The chapel: its floor, and the lowest stones of its walls, in the southern yard below the three tombstones
    const [l, t, r, b] = [cx - 4.6, cy + 4.4, cx + 1.6, cy + 8.6], mid = (t + b) / 2, apse = at(r, mid), R = (b - t) / 2 * CELL;
    plan.boxes("#695a61", [l, t, r, b]);
    plan.add("#695a61", apse, R + 10, (p) => {
        p.arc(...apse, R, -Math.PI / 2, Math.PI / 2);
        p.closePath();
    });
    for (let row = 0; row < 7; row++) for (let col = 0; col < 10; col++) {
        const size = .6, tl = l + .12 + col * size, tt = t + .1 + row * size;
        if (tt + size > b - .05) continue;
        if (hash(col, row, 1761) > .2) plan.boxes((row + col) % 2 ? "#796a70" : "#8a7b7f", [tl + .015, tt + .015, tl + size - .015, tt + size - .015]);
    }
    plan.arch("#796a70", [r, mid], 400, R - 90, parts(12, .03, -Math.PI / 2).slice(0, 6));
    plan.arch("#8a7b7f", [r, mid], 120, 390, parts(8, .05, -Math.PI / 2).slice(0, 4).filter((_, k) => k !== 2));
    // A carpet from the door to the altar
    plan.add(WINE, at((l + r) / 2, mid), 1700, closed([at(l + .1, mid - .48), at(r - .2, mid - .48), at(r - .2, mid + .48), at(l + .5, mid + .48), at(l + .2, mid + .2), at(l + .42, mid - .05)]));
    for (const side of [-1, 1]) plan.boxes(GOLD, [l + .5, mid + side * .38 - .03, r - .2, mid + side * .38 + .03]);
    const wallStone = (box: Box, n: number): void => { if (hash(n, 1, 1762) > .16) plan.boxes(hash(n, 2, 1762) < .45 ? SLAB.light : SLAB.pale, box); };
    for (let k = 0; k < 10; k++) for (const [n, row] of [t, b].entries()) {
        const from = l - .16 + k * .634;
        wallStone([from + .02, row - .17, from + .614, row + .17], k * 2 + n);
        if (k % 3 === 1) wallStone([from + .1, row + (n ? .19 : -.45), from + .5, row + (n ? .45 : -.19)], 40 + k * 2 + n);
    }
    for (let k = 0; k < 7; k++) if (k !== 3) wallStone([l - .17, t + .14 + k * .56, l + .17, t + .68 + k * .56], 70 + k);
    plan.arch(SLAB.pale, [r, mid], R - 85, R + 85, parts(18, .025, -Math.PI / 2).slice(0, 9).filter((_, k) => k !== 6));
    // Benches, pushed over, and the altar
    for (const [n, [dc, dr, a]] of ([[1.6, 1.0, 0], [2.7, 1.05, .06], [3.8, .95, -.05], [4.85, 1.15, .5], [1.7, 3.2, -.04], [2.75, 3.1, .3], [3.9, 3.2, 0]] as const).entries()) {
        const own = frame(at(l + dc, t + dr), Math.PI / 2 + a);
        plan.add("#5a463e", at(l + dc, t + dr), 330, quad(own, -250, -56, 250, 56));
        plan.add(n % 2 ? "#7b6253" : "#866c5b", at(l + dc, t + dr), 330, (p) => {
            quad(own, -238, -44, 238, 8)(p);
            quad(own, -238, 18, 238, 44)(p);
        });
    }
    plan.boxes(SLAB.dark, [r + .12, mid - .62, r + .62, mid + .62]).boxes("#aa9c9b", [r + .16, mid - .58, r + .58, mid + .58]);
    plan.boxes(SLAB.mid, [r + .2, mid - .035, r + .54, mid + .035], [r + .27, mid - .17, r + .33, mid + .17]);
    // The rose of its window, fallen between the two lower tombstones in front of the chapel
    const rose = rel(0, 2.2), [rx, ry] = at(...rose), GLASS = ["#6d74b0", "#a5617a", "#b59a63", "#5f9a8d"];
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
    used.push([l - .3, t - .5, r + 2.3, b + .5], [rose[0] - 1, rose[1] - 1, rose[0] + 1, rose[1] + 1]);
    // Rows of graves across the yard and northern terrace, staying clear of the reading stone at (cx - 3, cy - 11)
    const rows: [number, number, number][] = [
        ...[-3.2, -2.0, -.8, .4, 1.6].map((dc): [number, number, number] => [dc, -16.8, Math.PI / 2]),
        ...[-3.4, -2.2, -1.0].map((dc): [number, number, number] => [dc, -14.8, Math.PI / 2]),
        ...[2.2, 3.4, 4.6].map((dc): [number, number, number] => [dc, -14.8, Math.PI / 2]),
        ...[-5.4, -4.2, 2.8, 4.0, 5.2].map((dc): [number, number, number] => [dc, -8.5, Math.PI / 2]),
        ...[-6.2, -5.0, -3.8].map((dc): [number, number, number] => [dc, -5.4, Math.PI / 2]),
        ...[3.8, 5.0, 6.2].map((dc): [number, number, number] => [dc, -5.4, Math.PI / 2]),
        ...[-8.5, -7.3].map((dc): [number, number, number] => [dc, -3.8, Math.PI / 2]),
        ...[-7.6, -6.4].map((dc): [number, number, number] => [dc, 4.8, 0]),
        ...[6.2, 6.2, 6.2].map((dc, k): [number, number, number] => [dc, 5.0 + k * 1.15, 0]),
        ...[-2.8, -1.6, -.4, .8, 2.0, 3.2].map((dc): [number, number, number] => [dc, 10.2, Math.PI / 2]),
    ];
    const textSpot = at(cx - 3, cy - 11);
    for (const [n, [dc, dr, a]] of rows.entries()) {
        const spot = at(cx + dc + .14 * (hash(n, 1, 1764) - .5), cy + dr + .16 * (hash(n, 2, 1764) - .5));
        if (!free(spot, 230) || lanes.covers(...spot, 60) || Math.hypot(spot[0] - textSpot[0], spot[1] - textSpot[1]) < 950) continue;
        grave(plan, spot, a + .12 * (hash(n, 3, 1764) - .5), n);
        discs.push({ x: spot[0], y: spot[1], r: 300 });
    }
    const fences = [
        [-7.2, -6.8, .35, 13], [6.6, -6.2, -.25, 14], [-8.8, 1.8, 1.45, 12], [7.2, 2.6, 1.55, 13],
        [-5.2, 9.4, -.2, 13], [5.4, 9.2, .25, 12], [-4.8, -17.4, 1.35, 12], [4.8, -16.8, -1.25, 12],
    ] as const;
    for (const [n, [dc, dr, a, bars]] of fences.entries()) {
        const spot = at(cx + dc, cy + dr), own = frame(spot, a);
        if (!free(spot, 110) || Math.hypot(spot[0] - textSpot[0], spot[1] - textSpot[1]) < 950) continue;
        fence(plan, rel(dc, dr), a, bars, n);
        for (const u of [-.7, 0, .7]) discs.push({ x: own(u * bars * 31, 0)[0], y: own(u * bars * 31, 0)[1], r: 260 });
    }
    const inBox = inBoxes(at, used), onDiscs = inDiscs(discs), [x, y] = at(cx, cy);
    return {
        x, y, reach: 9600,
        covers: (px, py, reach) => inBox(px, py, reach) || onDiscs(px, py, reach) || lanes.covers(px, py, reach),
        paint(ctx, area) {
            lanes.paint(ctx, area);
            plan.paint(ctx, area);
        },
    };
}

/** Cracks full of fire that spread from the central lava pool, and the chains anchored around it. */
function emberChasm(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at), lines: { points: Spot[]; half: number }[] = [], free = onGround(map);
    const pool = waterCenter(middle, 10, map), [pc, pr] = map.toPlan(...pool);
    /** A crack that grows thinner, turns and forks. */
    const split = (start: Spot, angle: number, steps: number, half: number, seed: number): void => {
        const points: Spot[] = [start];
        let a = angle;
        for (let i = 0; i < steps; i++) {
            const step = 160 + 135 * hash(seed, i, 1771), [px, py] = points[i];
            a += (hash(seed, i, 1772) - .5) * 1.2 + .35 * Math.sin(angle - a);
            points.push([px + step * Math.cos(a), py + step * Math.sin(a)]);
            const left = 1 - (i + 1) / steps;
            if (half * left > 9 && hash(seed, i, 1773) < .62) split(points[i + 1], a + (hash(seed, i, 1774) < .5 ? -1 : 1) * (.6 + .6 * hash(seed, i, 1775)), Math.max(2, Math.round(steps * left * .7)), half * left * .62, seed * 7 + i + 1);
        }
        lines.push({ points, half });
    };
    const from = ([x, y]: Spot, d: number, a: number): Spot => [x + d * Math.cos(a), y + d * Math.sin(a)];
    const rays = [
        [-2.7, 13, 42], [-1.95, 11, 36], [-1.15, 10, 34], [-.35, 10, 32],
        [.55, 12, 40], [1.35, 14, 44], [2.15, 12, 38], [2.95, 11, 36],
    ] as const;
    for (const [n, [a, steps, half]] of rays.entries()) split(from(pool, 1550, a), a, steps, half, 11 + n);
    const all = lines.map(({ points, half }) => ({ points, wide: (t: number) => half * (1 - .92 * t) }));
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
    const hot = ([x, y]: Spot) => (px: number, py: number): boolean => Math.hypot(px - x, py - y) < 1750, discs: Disc[] = [];
    for (const [dc, dr, endA, size] of [
        [-7.5, -5.0, -2.55, 150], [6.8, -5.4, -.65, 150], [-7.2, 4.8, 2.55, 138], [6.2, 5.4, .7, 138],
    ] as const) {
        const spot: Spot = [pc + dc, pr + dr], start = at(...spot);
        if (!free(start, 180)) continue;
        const end = from(pool, 650, endA), [mx, my] = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
        const line = bent(along([start, [mx + (end[1] - start[1]) * .1, my - (end[0] - start[0]) * .1], end], 70), 30);
        anchor(plan, spot, 125);
        chain(plan, line, size);
        chain(over, line.filter((p) => Math.hypot(p.x - pool[0], p.y - pool[1]) < 2100 && !free([p.x, p.y], 0)), size, hot(pool));
        discs.push({ x: start[0], y: start[1], r: 180 }, ...line.filter((_, i) => i % 3 === 0).map(({ x, y }) => ({ x, y, r: 90 })));
    }
    const onChains = inDiscs(discs);
    return {
        x: pool[0], y: pool[1], reach: 6400, covers: (x, y, reach) => onChains(x, y, reach) || near(x, y, Math.min(CELL, 60 + reach)),
        paint: (ctx, area) => plan.paint(ctx, area), paintOver: (ctx, area) => over.paint(ctx, area),
    };
}

/** A stone-rimmed casting well of lava with drainage channels, chains and weathered graves around its rim. */
function soulWell(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at), free = onGround(map), discs: Disc[] = [];
    const well = waterCenter(middle, 10, map), [wx, wy] = well, center = map.toPlan(wx, wy);
    // Masonry curb around the lava well and outer stone gutter ring
    plan.disc(SLAB.dark, center, 2720);
    plan.arch(SLAB.mid, center, 2120, 2660, parts(36, .016).filter((_, k) => k % 2 === 0 && k !== 10));
    plan.arch(SLAB.light, center, 2120, 2660, parts(36, .016).filter((_, k) => k % 2 === 1 && k !== 23));
    plan.ring(SOOT, center, 2730, 26).ring(SLAB.dark, center, 4280, 120).ring(SLAB.mid, center, 4280, 72);
    // Eight radial ember channels joining the well curb to the outer ring
    for (let k = 0; k < 8; k++) {
        const a = k * PI2 / 8 + Math.PI / 8, [dx, dy] = [Math.cos(a), Math.sin(a)];
        const p0: Spot = [wx + 2580 * dx, wy + 2580 * dy], p1: Spot = [wx + 4220 * dx, wy + 4220 * dy];
        const mid: Spot = [wx + 3400 * dx, wy + 3400 * dy];
        plan.add(SOOT, mid, 920, (path) => addLine(path, [p0, p1]), 54);
        plan.add("#9f4530", mid, 920, (path) => addLine(path, [p0, p1]), 22);
        plan.add("#d9702f", mid, 920, (path) => addLine(path, [p0, [wx + 3350 * dx, wy + 3350 * dy]]), 9);
    }
    // Four anchored chains descending into the glowing well
    const hot = (px: number, py: number): boolean => Math.hypot(px - wx, py - wy) < 2050;
    for (const a of [-2.35, -.78, .78, 2.35]) {
        const start: Spot = [wx + 3750 * Math.cos(a), wy + 3750 * Math.sin(a)];
        if (!free(start, 180)) continue;
        const end: Spot = [wx + 950 * Math.cos(a), wy + 950 * Math.sin(a)], [mx, my] = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
        const line = bent(along([start, [mx + (end[1] - start[1]) * .08, my - (end[0] - start[0]) * .08], end], 70), 24);
        anchor(plan, map.toPlan(...start), 120);
        chain(plan, line, 138);
        chain(over, line.filter((p) => Math.hypot(p.x - wx, p.y - wy) < 2350 && !free([p.x, p.y], 0)), 138, hot);
        discs.push({ x: start[0], y: start[1], r: 190 });
    }
    // Weathered graves along the outer rim
    for (let k = 0; k < 8; k++) {
        const a = .15 + k * PI2 / 8, spot: Spot = [wx + 4850 * Math.cos(a), wy + 4850 * Math.sin(a)];
        if (!free(spot, 240)) continue;
        grave(plan, spot, a + Math.PI / 2, 40 + k);
        discs.push({ x: spot[0], y: spot[1], r: 300 });
    }
    const onParts = inDiscs(discs);
    return {
        x: wx, y: wy, reach: 6000,
        covers: (px, py, reach) => {
            const d = Math.hypot(px - wx, py - wy);
            return d < 2800 + reach || Math.abs(d - 4280) < 120 + reach || onParts(px, py, reach);
        },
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

/** The hall before the throne: a star in the floor where the ring opens, and the carpet that leads across the north bridge to the Boss. */
function forecourt(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), [X, Y] = map.toPlan(map.boss.x, map.boss.y);
    const star: Spot = [X, Y - 45], [x, y] = at(...star), R = 1750, used: Box[] = [];
    // Steps below the Crown Tower corridor
    for (const [k, half] of [4.2, 3.6, 3.0].entries()) plan.boxes(k % 2 ? STONE.light : STONE.pale, [X - half, Y - 50.8, X + half, Y - 48.4 - k * .34]).boxes(STONE.dark, [X - half, Y - 48.4 - k * .34, X + half, Y - 48.36 - k * .34]);
    plan.disc(STONE.dark, star, R);
    plan.arch(STONE.pale, star, R - 210, R - 20, parts(44, .013).filter((_, k) => k % 2 === 0));
    plan.arch(STONE.light, star, R - 210, R - 20, parts(44, .013).filter((_, k) => k % 2 === 1 && k !== 13));
    plan.disc("#756e88", star, R - 236);
    const tip = (a: number, d: number): Spot => [x + d * Math.cos(a), y + d * Math.sin(a)];
    for (const [turn, long, wide, colors] of [[PI2 / 16, .62, .2, ["#5f5a8e", "#6e69a0"]], [0, .8, .22, ["#8d5a6b", "#a06d7c"]]] as const) for (let k = 0; k < 8; k++) for (const side of [0, 1]) {
        const a = turn + k * PI2 / 8;
        plan.add(colors[side], [x, y], R, closed([[x, y], tip(a, R * long), tip(a + (side ? 1 : -1) * PI2 / 16, R * wide * 1.6)]));
    }
    plan.ring(GOLD, star, R - 250, 20);
    carpet(plan, X, Y - 50.0, Y - 14.5, 1.16);
    for (const [n, row] of [Y - 32.0, Y - 29.0, Y - 26.0].entries()) for (const [k, col] of [X - 3.6, X + 3.6].entries()) used.push(pedestal(plan, [col, row], (n + k) % 3));
    for (const [n, col] of [X - 5.2, X + 5.2].entries()) used.push(pedestal(plan, [col, Y - 47.6], n));
    // The sword of one of them, in three pieces, on the inner court floor
    const sword = frame(at(X - 6.8, Y - 29.6), .32), steel = "#a9a3ba";
    for (const [own, points] of [
        [sword, [[-560, -34], [-330, -34], [-330, -130], [-268, -130], [-268, 130], [-330, 130], [-330, 34], [-560, 34], [-610, 0]]],
        [frame(at(X - 6.0, Y - 29.35), .4), [[-150, -58], [270, -58], [300, -10], [262, 20], [280, 58], [-170, 58], [-140, 10]]],
        [frame(at(X - 5.1, Y - 28.75), .22), [[-190, -56], [150, -46], [330, 0], [150, 46], [-170, 56], [-200, 8]]],
    ] as readonly [(u: number, v: number) => Spot, readonly Spot[]][]) {
        plan.add(steel, own(0, 0), 640, closed(points.map(([u, v]) => own(u, v))));
        plan.add(STONE.mid, own(0, 0), 640, quad(own, -130, -7, 120, 7));
    }
    const inBox = inBoxes(at, [...used, [X - 1.25, Y - 50.2, X + 1.25, Y - 14.3], [X - 4.4, Y - 51.0, X + 4.4, Y - 48.2], [X - 8.2, Y - 30.8, X - 4.0, Y - 27.6]]);
    const anchorPos = at(X, Y - 33);
    return {
        x: anchorPos[0], y: anchorPos[1], reach: 9800,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < R + reach || inBox(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** The northern watchtower over the First Forge: a drum tower on the central pier, brass sight-lines and banners. */
function crownTower(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), towers = towerPaths(), wall = onWalls(map);
    const pillar = freeWalls(...middle, 8 * CELL, map)[0];
    const [x, y]: Spot = pillar ? [pillar.x, pillar.y] : middle, center = map.toPlan(x, y), [cx, cy] = center;
    // Masonry collar around the central tower pier and outer observation ring
    plan.disc(STONE.dark, center, 2480);
    plan.arch(STONE.pale, center, 1680, 2410, parts(32, .016).filter((_, k) => k % 2 === 0));
    plan.arch(STONE.light, center, 1680, 2410, parts(32, .016).filter((_, k) => k % 2 === 1 && k !== 11));
    plan.ring(BRASS, center, 2450, 22).ring(STONE.dark, center, 5050, 120).ring(STONE.mid, center, 5050, 70).ring(BRASS, center, 4980, 14);
    // Sight-lines across the observation floor (leaving the northern reading mast at [88, 12] unobstructed)
    for (let k = 0; k < 8; k++) {
        const a = k * PI2 / 8;
        if (k === 6) continue;
        const far = k === 2 ? 2900 : 4940;
        plan.add(k % 2 ? STONE.mid : BRASS, [x + (2460 + far) / 2 * Math.cos(a), y + (2460 + far) / 2 * Math.sin(a)], (far - 2460) / 2 + 60,
            (path) => addLine(path, [[x + 2460 * Math.cos(a), y + 2460 * Math.sin(a)], [x + far * Math.cos(a), y + far * Math.sin(a)]]), k % 2 ? 14 : 18);
    }
    // Four royal banners on the diagonal approaches
    const banners: Disc[] = [];
    for (const [n, deg] of ([45, 135, 225, 315] as const).entries()) {
        const own = frame([x, y], deg * Math.PI / 180), cloth = n % 2 ? DUSK : WINE, h = 160, from = 4450, to = 2850, m = (from + to) / 2;
        plan.add(GOLD, own(m, 0), 900, closed([own(from, -h), own(from, h), own(to - 34, h), own(to + 108, 0), own(to - 34, -h)]));
        plan.add(cloth, own(m, 0), 900, closed([own(from, -h + 20), own(from, h - 20), own(to + 6, h - 20), own(to + 134, 0), own(to + 6, -h + 20)]));
        plan.add(GOLD, own(m, 0), 900, (path) => addCrown(path, (u, v) => own(m + 60 - v, u), 0, 0, 88));
        for (const u of [to + 200, m, from - 200]) banners.push({ x: own(u, 0)[0], y: own(u, 0)[1], r: 240 });
    }
    // Carpet from the central pier down the south corridor to the Forecourt steps
    carpet(plan, cx, cy + 5.1, cy + 19.2, 1.12);
    addTower(x, y, 1380, 0, towers);
    const onBanners = inDiscs(banners), onCarpet = inBoxes(at, [[cx - 1.25, cy + 5.0, cx + 1.25, cy + 19.3]]);
    return {
        x, y, reach: 10200,
        covers: (px, py, reach) => {
            const d = Math.hypot(px - x, py - y);
            return d < 2520 + reach || Math.abs(d - 5050) < 120 + reach || onBanners(px, py, reach) || onCarpet(px, py, reach);
        },
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => {
            if (x - 1400 < area.r && x + 1400 > area.l && y - 1400 < area.b && y + 1400 > area.t) paintTowers(ctx, towers);
        }),
    };
}

/** The throne room: a round island inside the lava moat with the broken crown of the Fallen, banners along its rim, and runners across both bridges. */
function throneRoom(at: At, map: ZoneMap): Landmark {
    const { boss } = map, plan = new Plan(at), middle = map.toPlan(boss.x, boss.y), [X, Y] = middle, { x, y, radius: R } = boss;
    const FLOOR = { rim: "#8a83a0", rimDark: "#7f7894", dark: "#645d77", light: "#6b647f", heart: "#5b546d", line: "#554e66" };
    // Outer island parapet ring around the wide moat island (leaving north and south bridge heads open)
    for (const [k, [a, b]] of parts(64, .008).entries()) {
        const deg = (((a + b) / 2) * 180 / Math.PI + 360) % 360;
        if (Math.abs(deg - 90) < 12 || Math.abs(deg - 270) < 12) continue;
        plan.arch(STONE.deep, middle, 5580, 6460, [[a - .004, b + .004]]);
        plan.arch(k % 2 ? FLOOR.rimDark : FLOOR.rim, middle, 5660, 6390, [[a, b]]);
    }
    plan.ring(BRASS, middle, 5560, 16);
    // Central Boss floor medallion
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
    // Banners laid along the moat shore around the island
    const HANG = [0, 32, 62, 118, 148, 180, 212, 242, 298, 328], strips: Disc[] = [];
    for (const [n, degrees] of HANG.entries()) {
        const a = degrees * Math.PI / 180, own = frame([x, y], a);
        let far = R * 1.5;
        while (far < 8000 && !map.shores.isWall(...own(far, 0))) far += 20;
        const from = far - 160, to = Math.max(R * 1.2, from - 1100), h = 170, cloth = n % 2 ? DUSK : WINE, m = (from + to) / 2, reach = 900;
        plan.add(GOLD, own(m, 0), reach, closed([own(from, -h), own(from, h), own(to - 34, h), own(to + 108, 0), own(to - 34, -h)]));
        plan.add(cloth, own(m, 0), reach, closed([own(from, -h + 20), own(from, h - 20), own(to + 6, h - 20), own(to + 134, 0), own(to + 6, -h + 20)]));
        plan.add(GOLD, own(m, 0), reach, (path) => addCrown(path, (u, v) => own(m + 60 - v, u), 0, 0, 92));
        for (const u of [from - 200, m, to + 160]) strips.push({ x: own(u, 0)[0], y: own(u, 0)[1], r: 260 });
    }
    // Stepped landing dais at the south bridgehead and runners meeting both bridges across the moat
    const southFoot = at(X, Y + 12.2), northFoot = at(X, Y - 12.2);
    for (const [k, r] of [1240, 1040, 840].entries()) {
        plan.disc(STONE.dark, [X, Y + 12.2], r).disc(k % 2 ? STONE.light : STONE.pale, [X, Y + 12.2], r - 20);
        plan.disc(STONE.dark, [X, Y - 12.2], r).disc(k % 2 ? STONE.light : STONE.pale, [X, Y - 12.2], r - 20);
    }
    carpet(plan, X, Y + 11.2, Y + 21.5, 1.12);
    plan.boxes(WINE, [X - 1.16, Y - 14.6, X + 1.16, Y - 10.6]).boxes(GOLD, [X - 1.04, Y - 14.6, X - .96, Y - 10.6], [X + .96, Y - 14.6, X + 1.04, Y - 10.6]);
    const onStrips = inDiscs(strips), onCarpets = inBoxes(at, [[X - 1.25, Y + 11.0, X + 1.25, Y + 21.6], [X - 1.25, Y - 14.7, X + 1.25, Y - 10.5]]);
    return {
        x, y, reach: 11200,
        covers: (px, py, reach) => {
            const d = Math.hypot(px - x, py - y);
            return d < R * 1.05 + reach || Math.abs(d - 6020) < 460 + reach || Math.hypot(px - southFoot[0], py - southFoot[1]) < 1260 + reach || Math.hypot(px - northFoot[0], py - northFoot[1]) < 1260 + reach || onStrips(px, py, reach) || onCarpets(px, py, reach);
        },
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** All around the inner and middle rings: the guards' walks, radial gate sills, artillery bays, weapon racks, and drum towers. */
export function citadelWays(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), towers = towerPaths(), wall = onWalls(map);
    const { x, y } = map.boss, throne = map.toPlan(x, y), [X, Y] = throne, discs: Disc[] = [], free = onGround(map);
    const R_IN = 23 * CELL, R_MID = 46 * CELL, HALF = 380;
    const polar = (degrees: number, r: number): Spot => [x + r * CELL * Math.cos(degrees * Math.PI / 180), y + r * CELL * Math.sin(degrees * Math.PI / 180)];
    const isFort = (px: number, py: number): boolean => map.at(px, py)?.area.biome === "fort";
    // Guard walks along the inner ring (around the moat) and the middle ring
    const paintRing = (radius: number, count: number, skip: (deg: number) => boolean): void => {
        for (const [k, [a, b]] of parts(count, .0036).entries()) {
            const m = (a + b) / 2, px = x + radius * Math.cos(m), py = y + radius * Math.sin(m), degrees = ((m * 180 / Math.PI) + 360) % 360;
            if (!isFort(px, py) || skip(degrees)) continue;
            plan.arch(STONE.dark, throne, radius - HALF - 112, radius + HALF + 112, [[a - .003, b + .003]]);
            for (const [from, to] of [[-HALF - 100, -HALF - 14], [HALF + 14, HALF + 100]]) plan.arch(k % 2 ? STONE.light : STONE.pale, throne, radius + from, radius + to, [[a, b]]);
            const joint = k % 2 ? 110 : -110;
            for (const [n, [from, to]] of [[-HALF, joint - 5], [joint + 5, HALF]].entries()) {
                const roll = hash(k, n, 1791);
                if (roll > .04) plan.arch(roll < .3 ? "#8a839c" : roll > .82 ? "#9a93ac" : "#918aa4", throne, radius + from, radius + to, [[a, b]]);
            }
        }
    };
    paintRing(R_IN, 144, (d) => Math.abs(d - 90) < 11 || Math.abs(d - 270) < 11);
    paintRing(R_MID, 256, (d) => Math.abs(d - 270) < 10);
    const onWalk = (px: number, py: number, reach: number): boolean => {
        const d = Math.hypot(px - x, py - y);
        return Math.abs(d - R_IN) < HALF + 130 + reach || Math.abs(d - R_MID) < HALF + 130 + reach;
    };
    // Drains in both walks
    const drainAt = (degrees: number, r: number): void => {
        const spot = polar(degrees, r), own = frame(spot, degrees * Math.PI / 180);
        if (!free(spot, 160) || !isFort(...spot)) return;
        plan.add(STONE.deep, spot, 170, (path) => addEllipse(path, ...spot, 150, 150));
        plan.add("#3f394b", spot, 150, (path) => addEllipse(path, ...spot, 122, 122));
        plan.add(STONE.deep, spot, 150, (path) => { for (const u of [-72, -24, 24, 72]) addLine(path, [own(u, -Math.sqrt(118 ** 2 - u * u)), own(u, Math.sqrt(118 ** 2 - u * u))]); }, 19);
    };
    for (const deg of [10, 40, 68, 112, 140, 170, 190, 220, 248, 292, 320, 350]) drainAt(deg, 23);
    for (const deg of [34, 60, 120, 146, 214, 240, 300, 326]) drainAt(deg, 46);
    // Sills under the west and east radial gates into the inner ring, each with its fallen portcullis inside
    for (const [l, side] of [[X - 35.5, 1], [X + 34.5, -1]] as const) {
        plan.boxes(STONE.deep, [l, Y - 4.2, l + 1, Y + 4.2]);
        for (let row = Y - 4.2; row < Y + 4.2; row += .8) plan.boxes(hash(Math.round(row * 10), l, 1792) < .4 ? STONE.light : STONE.pale, [l + .03, row + .02, l + .97, row + .78]);
        for (let row = Y - 3.8; row < Y + 4.2; row += .8) plan.boxes("#3f394b", [l + .4, row - .09, l + .6, row + .09]);
        const c = l + .5 + side * 2.6;
        portcullis(plan, [c, Y], -side * Math.PI / 2 + .12 * side, 1650, 900);
        discs.push(...[-2, -.8, .4, 1.6].map((dr) => ({ x: at(c, Y + dr)[0], y: at(c, Y + dr)[1], r: 560 })), ...[-3.2, -1.6, 0, 1.6, 3.2].map((dr) => ({ x: at(l + .5, Y + dr)[0], y: at(l + .5, Y + dr)[1], r: 480 })));
    }
    // Where cannons stood along the inner ring outer wall bays between the eight towers
    for (const [n, degrees] of [10, 45, 76, 108, 135, 170, 190, 225, 250, 290, 315, 350].entries()) {
        const own = frame(polar(degrees, 30.2), degrees * Math.PI / 180), spot = own(0, 0);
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
    // Weapon racks tucked into the inner ring bays
    for (const [n, degrees] of [34, 56, 124, 146, 214, 236, 304, 326].entries()) {
        const own = frame(polar(degrees, 29.6), degrees * Math.PI / 180 + Math.PI / 2), spot = own(0, 0);
        if (!free(spot, 210) || !isFort(...spot)) continue;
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
    // Roofs on the eight inner-ring towers and the two outer bastion piers
    const drums: Disc[] = ([
        ...Array.from({ length: 8 }, (_, k) => [polar(22.5 + k * 45, 27), 860]),
        [polar(45, 88), 1380], [polar(135, 88), 1380],
    ] as [Spot, number][]).map(([[tx, ty], size], k) => {
        addTower(tx, ty, size, k * .4, towers);
        return { x: tx, y: ty, r: size };
    });
    const onDiscs = inDiscs(discs);
    return {
        x: 0, y: 0, reach: map.width,
        covers: (px, py, reach) => onDiscs(px, py, reach) || isFort(px, py) && onWalk(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => {
            if (drums.some((d) => d.x - d.r < area.r && d.x + d.r > area.l && d.y - d.r < area.b && d.y + d.r > area.t)) paintTowers(ctx, towers);
        }),
    };
}

/** By the names of the spawn areas. */
export const CITADEL_LANDMARKS: LandmarkMakers = {
    "Gate": (_, at, map) => gate(at, map),
    "Crystal Grove": (middle, at, map) => crystalGrove(middle, at, map),
    "Prism Hall": (middle, at, map) => prismHall(middle, at, map),
    "Crystal Heart": (middle, at, map) => crystalHeart(middle, at, map),
    "Graveyard": (middle, at, map) => graveyard(middle, at, map),
    "Ember Chasm": (middle, at, map) => emberChasm(middle, at, map),
    "Soul Well": (middle, at, map) => soulWell(middle, at, map),
    "Forecourt": (_, at, map) => forecourt(at, map),
    "Crown Tower": (middle, at, map) => crownTower(middle, at, map),
    "Boss Arena": (_, at, map) => throneRoom(at, map),
};

// What the siege left between the places

const oneOf = <T>(list: readonly T[], at: number): T => list[Math.floor(at * list.length)];

/** Two or three long crystals that fell across one another. */
const fallenPrisms: Prop = {
    w: 620, h: 330,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), sets = [VIOLET, ROSE, AZURE];
        plan.add("#4e4687", spot, 640, (path) => addLoop(path, blob(...spot, 330, 1801)));
        for (let k = 0; k < 2 + 2 * random(0); k++) {
            const middle = own(260 * (random(k + 1) - .5), 190 * (k - 1) * .8);
            prism(plan, middle, angle + .7 * (random(k + 5) - .5), 900 - 190 * k + 160 * random(k + 9), 86 - 12 * k, oneOf(sets, random(k + 13)), random(k + 17) < .35);
        }
    },
};
/** A druse with a few splinters around it. */
const looseDruse: Prop = {
    w: 230, h: 230,
    draw(plan, spot, angle, random) {
        const faces = oneOf([VIOLET, ROSE, AZURE], random(0)), size = 125 + 65 * random(1);
        druse(plan, spot, size, faces, 1 + Math.floor(40 * random(2)));
        for (let k = 0; k < 4; k++) {
            const a = angle + k * 1.7 + random(5 + k), foot: Spot = [spot[0] + (size * 1.2 + 30) * Math.cos(a), spot[1] + (size * 1.2 + 30) * Math.sin(a)];
            prism(plan, foot, a + 1.2 * random(9 + k), 62 + 40 * random(13 + k), 10, faces);
        }
    },
};
/** Crystals that grew out from below a wall, all leaning into the room. */
const wallCrystals: Prop = {
    w: 430, h: 150, root: true, often: 1.3,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), faces = oneOf([VIOLET, ROSE, AZURE], random(0));
        plan.add("#4b4482", own(0, -90), 440, (path) => addEllipse(path, ...own(0, -126), 390, 90, angle));
        for (let k = 0; k < 7; k++) {
            const u = -330 + 110 * k, long = (270 + 150 * random(k + 1)) * (1 - .1 * Math.abs(k - 3));
            prism(plan, own(u, -250 + long * .5), angle + Math.PI / 2 + .24 * (3 - k) * .4 + .3 * (random(k + 9) - .5), long, 21 + 9 * random(k + 17), faces);
        }
    },
};
/** A seam of light in the floor that branches once. */
const lightSeam: Prop = {
    w: 680, h: 190,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), points = Array.from({ length: 9 }, (_, i): Spot => own(-660 + 165 * i, 150 * (random(i) - .5)));
        const fork = [points[4], own(190, 90), own(370, 160)];
        for (const [color, share] of [["#4b4482", 1], ["#9183d0", .55], ["#c9c0ee", .2]] as const) {
            plan.add(color, spot, 700, (path) => addSplinter(path, points, (t) => 28 * share * Math.sin(Math.PI * (.05 + .9 * t))));
            plan.add(color, spot, 700, (path) => addSplinter(path, fork, (t) => 20 * share * (1 - .9 * t)));
        }
    },
};
/** A splinter of the prism and the colours it throws on the floor. */
const colourGlint: Prop = {
    w: 330, h: 110, often: .6,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), r = 62 + 16 * random(0), from = own(-250, 0), tip = (k: number, s: number): Spot => own(-250 + r * s * Math.cos(k * PI2 / 3), r * s * Math.sin(k * PI2 / 3));
        SPECTRUM.forEach((color, k) => plan.add(color, spot, 340, closed([own(-240, (k - 3.5) * r * .09), own(-240, (k - 2.5) * r * .09), own(300, (k - 2.5) * 30), own(300, (k - 3.5) * 30)])));
        plan.add("#b7b2e6", from, r + 4, closed([tip(0, 1), tip(1, 1), tip(2, 1)]));
        plan.add("#e6e4fc", from, r, closed([tip(0, .5), tip(1, .5), tip(2, .5)]));
    },
};

/** A few graves outside the churchyard, dug in a hurry. */
const fieldGraves: Prop = {
    w: 830, h: 210, often: 1.2,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), n = random(0) < .5 ? 2 : 3;
        for (let k = 0; k < n; k++) grave(plan, own((k - (n - 1) / 2) * 590, 60 * (random(k + 1) - .5)), angle + .2 * (random(k + 4) - .5) + (k % 2 ? Math.PI : 0), seedOf(random) + k);
    },
};
/** A single grave. */
const loneGrave: Prop = {
    w: 260, h: 150, wall: true, often: .8,
    draw: (plan, spot, angle, random) => grave(plan, spot, angle, seedOf(random)),
};
/** A panel of the churchyard fence. */
const fencePanel: Prop = {
    w: 420, h: 170, wall: true,
    draw: (plan, spot, angle, random) => fence(plan, inCells(plan, spot), angle + .1 * (random(0) - .5), 8 + Math.floor(4 * random(1)), seedOf(random)),
};
/** A chain with the ring that held it. Nothing is left at its other end. */
const brokenChain: Prop = {
    w: 730, h: 170, often: .9,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 150 * (random(0) - .5);
        anchor(plan, inCells(plan, own(-600, 0)), 92);
        chain(plan, bent(along([own(-590, 0), own(-200, bend), own(200, -bend), own(640, bend * .6)], 60), 12), 104);
    },
};
/** The ground torn open, still glowing at the bottom. */
const emberRent: Prop = {
    w: 560, h: 220,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), points = Array.from({ length: 8 }, (_, i): Spot => own(-520 + 148 * i, 170 * (random(i) - .5)));
        const fork = [points[3], own(20, 120), own(150, 190)];
        for (const [color, more, share] of [[SOOT, 26, 1], ["#9f4530", 4, 1], ["#d9702f", 0, .6], ["#f0a849", 0, .22]] as const) {
            plan.add(color, spot, 600, (path) => addSplinter(path, points, (t) => (26 * share + more) * Math.sin(Math.PI * (.06 + .88 * t))));
            plan.add(color, spot, 600, (path) => addSplinter(path, fork, (t) => (17 * share + more * .7) * (1 - .92 * t)));
        }
    },
};
/** Stones of a kerb, with the cross of a slab among them. */
const kerbStones: Prop = {
    w: 200, h: 130,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 5; k++) {
            const at0 = frame(spot, angle)(330 * (random(k) - .5), 200 * (random(k + 9) - .5)), own = frame(at0, angle + 1.4 * (random(k + 18) - .5)), half = 40 + 26 * random(k + 27);
            plan.add(SLAB.dark, at0, 90, quad(own, -half - 6, -24, half + 6, 26));
            plan.add(k % 2 ? SLAB.light : SLAB.mid, at0, 90, quad(own, -half, -19, half, 19));
        }
    },
};

/** A gate grating that the siege brought down. */
const fallenGrating: Prop = {
    w: 480, h: 280,
    draw: (plan, spot, angle, random) => portcullis(plan, inCells(plan, spot), angle, 760 + 90 * random(0), 420),
};
/** What came down from a battlement: merlons, and the dust they made. */
const merlons: Prop = {
    w: 330, h: 140, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        plan.add("#716a82", spot, 340, (path) => addLoop(path, [own(-300, -60), own(-80, -120), own(180, -100), own(310, 0), own(160, 90), own(-120, 110), own(-290, 50)].map(([x, y]) => ({ x, y }))));
        for (let k = 0; k < 6; k++) {
            const at0 = own(-230 + 92 * k, 130 * (random(k) - .5)), block = frame(at0, angle + 1.2 * (random(k + 7) - .5)), w = 30 + 30 * random(k + 14), h = 26 + 14 * random(k + 21);
            plan.add(STONE.deep, at0, 90, quad(block, -w - 6, -h - 6, w + 6, h + 7));
            plan.add(k % 3 ? STONE.light : STONE.pale, at0, 90, quad(block, -w, -h, w, h));
        }
    },
};
/** The foot of a statue beside the way. */
const lostStatue: Prop = {
    w: 400, h: 400, often: .2,
    draw(plan, spot, _, random) {
        pedestal(plan, inCells(plan, spot), Math.floor(3 * random(0)));
    },
};

/** Ashes of a camp fire between its stones, with boards to sit on. */
const campFire: Prop = {
    w: 380, h: 270,
    draw(plan, spot, angle, random) {
        const [x, y] = spot, own = frame(spot, angle);
        plan.add("#3f7a4c", spot, 260, (path) => addPolygon(path, x, y, 11, angle, (i) => 200 + 50 * random(i)));
        plan.add("#4f5a4d", spot, 150, (path) => addPolygon(path, x, y, 9, angle, (i) => 108 + 26 * random(20 + i)));
        plan.add("#35353a", spot, 90, (path) => addPolygon(path, x, y, 8, angle, (i) => 52 + 20 * random(30 + i)));
        for (let k = 0; k < 9; k++) {
            if (random(40 + k) < .12) continue;
            const a = angle + k * PI2 / 9, stone: Spot = [x + 128 * Math.cos(a), y + 128 * Math.sin(a)];
            plan.add(k % 2 ? STONE.mid : STONE.light, stone, 40, (path) => addPolygon(path, ...stone, 6, a, (i) => 24 + 10 * random(50 + k + i)));
        }
        for (const side of [-1, 1]) plan.add(WOOD[side < 0 ? 0 : 1], own(0, side * 215), 190, quad(frame(own(30 * side, side * 215), angle + .2 * side), -150, -22, 150, 22));
        plan.add(WOOD[2], spot, 90, (path) => {
            addLine(path, [own(-62, -30), own(54, 34)]);
            addLine(path, [own(-46, 42), own(60, -28)]);
        }, 20);
    },
};
/** A tent of the besiegers that lies flat, pegs and all. */
const fallenTent: Prop = {
    w: 400, h: 260, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), [cloth, fold] = oneOf([[WINE, FOLD], [DUSK, "#434573"], ["#8c8269", "#786f58"]] as const, random(0));
        const edge: Spot[] = [own(-290, -150), own(-90, -182), own(140, -160), own(300, -110), own(270, 60), own(310, 160), own(60, 186), own(-180, 150), own(-310, 170), own(-270, 10)];
        plan.add("#3f7a4c", spot, 400, (path) => edge.forEach(([x, y]) => addLine(path, [[x, y], [spot[0] + (x - spot[0]) * 1.22, spot[1] + (y - spot[1]) * 1.22]])), 8);
        plan.add(fold, spot, 360, closed(edge.map(([x, y]): Spot => [x, y + 9])));
        plan.add(cloth, spot, 360, closed(edge));
        plan.add(fold, spot, 360, (path) => {
            addCurve(path, [own(-250, -60), own(-60, -10), own(120, -50), own(260, 20)]);
            addCurve(path, [own(-200, 90), own(0, 50), own(200, 110)]);
        }, 12);
        plan.add(WOOD[1], spot, 340, (path) => addLine(path, [own(-230, 30), own(240, -18)]), 18);
    },
};
/** Ruts of the carts that brought the stones for the siege, and a plank laid over the soft spot. */
const cartRuts: Prop = {
    w: 880, h: 160,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 90 * (random(0) - .5);
        for (const side of [-1, 1]) plan.add("#3a8250", spot, 900, (path) => addCurve(path, [own(-860, 74 * side), own(-400, 74 * side + bend), own(100, 74 * side - bend), own(520, 74 * side), own(850, 74 * side + bend)]), 30);
        for (let k = 0; k < 4; k++) plan.add(WOOD[k % 3], own(-90 + 64 * k, 0), 150, quad(frame(own(-90 + 64 * k, 0), angle + .14 * (random(k + 1) - .5)), -25, -138, 25, 138));
    },
};
/** Stakes of a palisade, pulled out and dropped. */
const stakes: Prop = {
    w: 220, h: 130, often: 1.2,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 4; k++) {
            const at0 = frame(spot, angle)(50 * (random(k) - .5), -90 + 60 * k), own = frame(at0, angle + .5 * (random(k + 4) - .5)), half = 120 + 50 * random(k + 8);
            plan.add(GAP, at0, 210, closed([own(-half, -21), own(half - 44, -21), own(half + 8, 0), own(half - 44, 21), own(-half, 21)]));
            plan.add(WOOD[k % 3], at0, 200, closed([own(-half + 5, -14), own(half - 44, -14), own(half - 4, 0), own(half - 44, 14), own(-half + 5, 14)]));
        }
    },
};

/** Arrows that hit nothing. */
const spentArrows: Prop = {
    w: 180, h: 130, often: .8,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 3; k++) {
            const middle = frame(spot, angle)(120 * (random(k) - .5), -80 + 78 * k), own = frame(middle, angle + .7 * (random(k + 4) - .5)), long = random(k + 8) < .3 ? 10 : 76;
            plan.add(WOOD[1], middle, 120, (path) => addLine(path, [own(-76, 0), own(long, 0)]), 8);
            plan.add(STONE.pale, middle, 120, (path) => { for (const u of [-74, -58]) addLine(path, [own(u - 12, -13), own(u, 0), own(u - 12, 13)]); }, 6);
            if (long > 10) plan.add(IRON.dark, middle, 120, closed([own(70, -12), own(102, 0), own(70, 12)]));
        }
    },
};

/** What lies about between the places, by the ground. The fort has its own litter of banners, ladders and barrels. */
export const citadelDress = dressing("citadel", {
    crystal: [fallenPrisms, lightSeam, wallCrystals, looseDruse, colourGlint],
    under: [fieldGraves, brokenChain, emberRent, fencePanel, loneGrave, kerbStones],
    fort: [brokenChain, fallenGrating, merlons, lostStatue, spentArrows, missingSlab(STONE.dark, STONE.deep)],
    grove: [cartRuts, campFire, fallenTent, stakes, spentArrows],
    relic: [ruinColumn, pavingStar, looseBlocks("#a19370", "#dfd5ba", "#d6caab"), jointGrass, missingSlab("#aba07c", "#9a8f6c")],
}, { crystal: 1.15, under: 1.1, fort: .85, grove: 1.3, relic: 1.5 });
