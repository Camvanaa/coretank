import { hash } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { dressing, seedOf, type Prop } from "./dressing";
import { addBlade, addCurve, addEllipse, addLine, addLoop, addPolygon, type WorldRect } from "./groundShapes";
import { blob, CELL, closed, frame, inBoxes, inCells, onGround, parts, PI2, Plan, type At, type Box, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";
import { lostCart, missingSlab, potsherds, SANDSTONE, smallDunes } from "./wastesLandmarks";

/** The walls that stand free around `(x, y)`, up to `reach` away: the middle and half the width of each. */
function freeWalls(x: number, y: number, reach: number, { walls }: ZoneMap, maxHalf = 4 * CELL): Disc[] {
    return walls.loops.flatMap((loop) => {
        const xs = loop.map((p) => p.x), ys = loop.map((p) => p.y), l = Math.min(...xs), t = Math.min(...ys), w = Math.max(...xs) - l, h = Math.max(...ys) - t;
        const disc = { x: l + w / 2, y: t + h / 2, r: Math.max(w, h) / 2 };
        return disc.r < maxHalf && Math.hypot(disc.x - x, disc.y - y) < reach ? [disc] : [];
    });
}

// The Ruins (#103) are built, not grown: their places are drawn with straight lines and circles on the grid of the map.
// Places are given in cells, sizes in units. What a column or a machine looks like is painted on top of its wall, so that
// everything one can run into keeps the dark line of a wall, and nothing else has one.

// Relics

const STONE = { pale: "#dfd5ba", light: "#d6caab", mid: "#c5b894", dark: "#b3a580", deep: "#a19370" };
const CLAY = "#bd8a68", SLATE = "#8c9d9b", OCHRE = "#cda45c";

/** A column from above: a drum with its flutes, a little smaller than the wall below it. */
function columnTop(top: Plan, middle: Spot, broken: boolean, scale = 1): void {
    const spot = top.at(...middle), [x, y] = spot, s = scale;
    top.add("#a8946f", spot, 430 * s, (path) => {
        for (let k = 0; k < 48; k++) {
            const a = k * PI2 / 48, r = (k % 2 ? 428 : 396) * s;
            if (k) path.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
            else path.moveTo(x + r, y);
        }
        path.closePath();
    });
    top.disc("#b8a57f", middle, 330 * s);
    if (broken) {
        // Only its core is still standing
        const n = Math.round(x + y);
        top.add("#957f5d", spot, 330 * s, (path) => addPolygon(path, x, y, 9, hash(n, 1, 1001) * PI2, (i) => (190 + 90 * hash(n, i, 1002)) * s));
        top.add("#7f6a4b", spot, 330 * s, (path) => {
            for (let k = 0; k < 3; k++) {
                const a = hash(n, k, 1003) * PI2;
                addLine(path, [[x + 130 * s * Math.cos(a), y + 130 * s * Math.sin(a)], [x + 230 * s * Math.cos(a + .3), y + 230 * s * Math.sin(a + .3)], [x + 325 * s * Math.cos(a + .1), y + 325 * s * Math.sin(a + .1)]]);
            }
        }, 11 * s);
    } else {
        top.ring("#a8946f", middle, 235 * s, 16 * s);
        top.boxes("#957f5d", [middle[0] - .12 * s, middle[1] - .12 * s, middle[0] + .12 * s, middle[1] + .12 * s]);
    }
}
/** The square foot of a column. */
function plinth(plan: Plan, [col, row]: Spot, half = 1.36): void {
    plan.boxes(STONE.mid, [col - half, row - half, col + half, row + half]);
    plan.boxes(STONE.pale, [col - half + .07, row - half + .07, col + half - .07, row + half - .07]);
}

/** A column that fell over and broke into its drums. The last of them have rolled away. */
function fallenColumn(plan: Plan, foot: Spot, angle: number, drums: number, seed: number, half = 82): void {
    const place = frame(plan.at(...foot), angle), long = 188;
    for (let k = 0; k < drums; k++) {
        const loose = k >= drums - 2 ? (k - drums + 3) * .5 : 0, side = hash(seed, 1, 1010) < .5 ? -1 : 1;
        const middle = place(k * (long + 12) + loose * 70, side * loose * 75), own = frame(middle, angle + side * loose * (.35 + .4 * hash(seed, k, 1011)) + .05 * (hash(seed, k, 1012) - .5));
        plan.add(STONE.pale, middle, long, closed([own(-long / 2, -half), own(long / 2, -half), own(long / 2 - 14 * hash(seed, k, 1013), 0), own(long / 2, half), own(-long / 2, half), own(-long / 2 + 12 * hash(seed, k, 1014), 0)]));
        plan.add(STONE.mid, middle, long, (path) => { for (const v of [-.6, -.2, .2, .6]) addLine(path, [own(-long / 2 + 16, v * half), own(long / 2 - 18, v * half)]); }, 9);
    }
    // Its foot, still in place, and the capital at the other end
    const base = frame(place(-long * .8, 0), angle), head = frame(place(drums * (long + 12) + 120, (hash(seed, 1, 1010) < .5 ? -1 : 1) * 150), angle + 1.1 * (hash(seed, 2, 1015) - .3));
    plan.add(STONE.light, base(0, 0), 200, closed([base(-34, -half - 26), base(34, -half - 26), base(34, half + 26), base(-34, half + 26)]));
    plan.add(STONE.light, head(0, 0), 200, closed([head(-52, -half), head(30, -half - 34), head(66, -half - 34), head(66, half + 34), head(30, half + 34), head(-52, half)]));
    plan.add(STONE.dark, head(0, 0), 200, (path) => { for (const v of [-half - 8, half + 8]) addEllipse(path, ...head(34, v), 20, 20); });
}

/** Bricks that lie around, thickest near the middle. */
function brickHeap(plan: Plan, map: ZoneMap, middle: Spot, reach: number, count: number, seed: number): void {
    const [x, y] = plan.at(...middle), free = onGround(map);
    const spots = Array.from({ length: count }, (_, k) => {
        const a = hash(seed, k, 1020) * PI2, d = reach * hash(seed, k, 1021) ** .8;
        return { k, spot: [x + d * Math.cos(a), y + d * Math.sin(a)] as Spot };
    }).filter(({ spot }) => free(spot, 70));
    for (const [n, color] of ["#a98f6b", "#9b815e", "#b59c78"].entries()) plan.add(color, [x, y], reach + 60, (path) => {
        for (const { k, spot } of spots) if (k % 3 === n) {
            const own = frame(spot, hash(seed, k, 1022) * PI2), half = hash(seed, k, 1023) < .3 ? 24 : 46;
            closed([own(-half, -23), own(half, -23), own(half, 23), own(-half, 23)])(path);
        }
    });
}

/** A star of stone in the paving, some of it gone. */
function rose(plan: Plan, middle: Spot, r: number, seed: number): void {
    const spot = plan.at(...middle), [x, y] = spot, tip = (a: number, d: number): Spot => [x + d * Math.cos(a), y + d * Math.sin(a)];
    plan.disc(STONE.mid, middle, r);
    plan.arch(STONE.pale, middle, r * .82, r * .97, parts(28, .03).filter((_, k) => hash(seed, k, 1030) > .14));
    plan.disc(STONE.light, middle, r * .78);
    // Each ray has a lighter and a darker half
    for (const [turn, long, wide, colors] of [[Math.PI / 4, .6, .15, [SLATE, "#a3b1ad"]], [0, .75, .17, [CLAY, "#cda383"]]] as const) for (let k = 0; k < 4; k++) for (const side of [0, 1]) {
        const a = turn + k * Math.PI / 2;
        if (hash(seed + k, side + turn, 1031) < .1) continue;
        plan.add(colors[side], spot, r, closed([[x, y], tip(a, r * long), tip(a + (side ? 1 : -1) * Math.PI / 4, r * wide)]));
    }
    plan.disc(OCHRE, middle, r * .1);
}

/** The stand of a lamp, or with `fallen` also what fell off it. Returns the ground they cover. */
function lamp(plan: Plan, [col, row]: Spot, seed: number, fallen: boolean): Box {
    plan.boxes(STONE.dark, [col - .19, row - .19, col + .19, row + .19]);
    plan.boxes(STONE.pale, [col - .15, row - .15, col + .15, row + .15]);
    plan.disc(STONE.deep, [col, row], 34);
    if (!fallen) return [col - .2, row - .2, col + .2, row + .2];
    const angle = hash(seed, 1, 1040) * PI2, own = frame(plan.at(col, row), angle), [endCol, endRow] = [col + 1.1 * Math.cos(angle), row + 1.1 * Math.sin(angle)];
    plan.add("#8b866c", own(260, 0), 260, (path) => {
        addLine(path, [own(100, 0), own(415, 0)]);
        addLine(path, [own(415, -38), own(415, 38)]);
    }, 20);
    plan.add("#8b866c", own(480, 0), 90, closed([own(418, -30), own(500, -54), own(545, 0), own(500, 54), own(418, 30)]));
    plan.add("#e9dca4", own(480, 0), 70, closed([own(434, -17), own(494, -34), own(522, 0), own(494, 34), own(434, 17)]));
    return [Math.min(col, endCol) - .2, Math.min(row, endRow) - .2, Math.max(col, endCol) + .2, Math.max(row, endRow) + .2];
}

/** The square in front of the entrance: a dry fountain with the checkpoint in it, and what is left of a statue. */
function plaza(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at);
    const start = map.checkpoints[0], [x, y] = [start.x, start.y], middle = map.toPlan(x, y), [mc, mr] = middle;
    const rel = (dc: number, dr: number): Spot => [mc + dc, mr + dr];
    const pillars = freeWalls(x, y, 13 * CELL, map).map((d) => ({ spot: map.toPlan(d.x, d.y), r: d.r / CELL }));
    for (const [n, { spot, r }] of pillars.entries()) {
        plinth(plan, spot, r + .46);
        columnTop(top, spot, n === 1 || n === 2, r * .92);
    }
    // Rings of paving around the fountain
    const S = 1.35;
    plan.disc(STONE.dark, middle, 1130 * S);
    plan.arch(STONE.pale, middle, 985 * S, 1118 * S, parts(44, .016).filter((_, k) => hash(k, 1, 1050) > .1 && k % 2 === 0));
    plan.arch(STONE.light, middle, 985 * S, 1118 * S, parts(44, .016).filter((_, k) => hash(k, 1, 1050) > .1 && k % 2 === 1));
    plan.disc(STONE.light, middle, 970 * S);
    for (const [color, odd] of [[CLAY, 0], [SLATE, 1]] as const) for (let k = odd; k < 48; k += 2) {
        if (hash(k, 2, 1050) < .16) continue;
        const a = k * PI2 / 48, d = PI2 / 48, tip = (b: number, r: number): Spot => [x + r * Math.cos(b), y + r * Math.sin(b)];
        plan.add(color, tip(a, 860 * S), 140 * S, closed(odd ? [tip(a - d * .9, 940 * S), tip(a + d * .9, 940 * S), tip(a, 800 * S)] : [tip(a - d * .9, 800 * S), tip(a + d * .9, 800 * S), tip(a, 940 * S)]));
    }
    // The basin has eight sides, each of two stones. Three of them lie outside
    const corner = (k: number, r: number): Spot => [x + r * Math.cos((k + .5) * PI2 / 8), y + r * Math.sin((k + .5) * PI2 / 8)];
    const between = (p: Spot, q: Spot, t: number): Spot => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    const octagon = (r: number): Spot[] => Array.from({ length: 8 }, (_, k) => corner(k, r));
    plan.add(STONE.dark, [x, y], 690 * S, closed(octagon(690 * S)));
    plan.add("#a3b8b0", [x, y], 560 * S, closed(octagon(545 * S)));
    // Waves in its mosaic
    for (const [r, color] of [[470 * S, "#b6c8bf"], [370 * S, "#8fa8a3"], [270 * S, "#b6c8bf"]] as const) plan.add(color, [x, y], r + 50, (path) => {
        for (let k = 0; k < 28; k++) {
            const a = k * PI2 / 28, b = a + PI2 / 28, m = (a + b) / 2;
            if (hash(k, r, 1051) < .2) continue;
            path.moveTo(x + r * Math.cos(a), y + r * Math.sin(a));
            path.quadraticCurveTo(x + (r + 54) * Math.cos(m), y + (r + 54) * Math.sin(m), x + r * Math.cos(b), y + r * Math.sin(b));
        }
    }, 17);
    const lost = new Set([2, 9, 10]);
    for (let n = 0; n < 16; n++) {
        const k = n >> 1, half = n & 1, inner = [corner(k, 560 * S), corner(k + 1, 560 * S)] as const, outer = [corner(k, 674 * S), corner(k + 1, 674 * S)] as const, from = half ? .508 : .012, to = half ? .988 : .492;
        if (!lost.has(n)) plan.add(n % 3 ? STONE.pale : "#e8dfc8", between(outer[0], outer[1], (from + to) / 2), 340, closed([between(outer[0], outer[1], from), between(outer[0], outer[1], to), between(inner[0], inner[1], to), between(inner[0], inner[1], from)]));
    }
    for (const [dc, dr, angle] of [[-3.3, 2.8, .5], [-1.9, 3.6, 2.2], [-1.1, -3.7, .15]] as const) {
        const spot = at(...rel(dc, dr)), own = frame(spot, angle);
        plan.add(STONE.pale, spot, 190, closed([own(-148, -64), own(148, -68), own(120, 64), own(-130, 68)]));
    }
    // The statue on the way to the avenue: its feet are all that stands
    const base = rel(-.5, 8.7), [bc, br] = base, stone = frame(at(...base), 0);
    plan.boxes(STONE.dark, [bc - 1.15, br - 1.15, bc + 1.15, br + 1.15]);
    plan.boxes(STONE.light, [bc - 1.05, br - 1.05, bc + 1.05, br + 1.05]);
    plan.boxes(STONE.mid, [bc - .75, br - .75, bc + .75, br + .75]);
    plan.boxes("#e8dfc8", [bc - .68, br - .68, bc + .68, br + .68]);
    for (const side of [-1, 1]) plan.add(STONE.deep, at(...base), 310, (path) => {
        const place = frame(stone(side * 130, 12), side * .2);
        path.moveTo(...place(-65, 125));
        path.bezierCurveTo(...place(-75, 212), ...place(75, 212), ...place(65, 125));
        path.bezierCurveTo(...place(55, 25), ...place(95, -75), ...place(72, -162));
        path.bezierCurveTo(...place(50, -238), ...place(-62, -238), ...place(-78, -150));
        path.bezierCurveTo(...place(-90, -62), ...place(-55, 25), ...place(-65, 125));
    });
    fallenColumn(plan, rel(-13.5, -10), .28, 6, 4);
    fallenColumn(plan, rel(11.7, 10.3), -2.85, 5, 7);
    fallenColumn(plan, rel(-12.7, 10.1), -.22, 5, 9);
    brickHeap(plan, map, rel(13, -11), 620, 22, 1);
    brickHeap(plan, map, rel(-15, 10.7), 580, 20, 2);
    brickHeap(plan, map, rel(13.7, 10.7), 580, 20, 3);
    brickHeap(plan, map, rel(-14.3, -11), 540, 18, 4);
    const lampSpots = [[-4.5, -10], [2, -10], [-5, 11], [4, 11], [-15, -5.3], [-15, 2.3], [14, -5.3], [14, 2.3]] as const;
    const lamps = lampSpots.map(([dc, dr], n) => lamp(plan, rel(dc, dr), 60 + n, n === 1 || n === 5));
    const inBox = inBoxes(at, [
        ...lamps, ...pillars.map(({ spot: [c, r], r: hr }): Box => [c - hr - .5, r - hr - .5, c + hr + .5, r + hr + .5]),
        [bc - 1.25, br - 1.25, bc + 1.25, br + 1.25],
        [mc - 14.3, mr - 10.8, mc - 10.2, mr - 8.6], [mc + 8.6, mr + 9.2, mc + 12.6, mr + 11.2], [mc - 13.5, mr + 9, mc - 9.8, mr + 11],
    ]);
    return {
        x, y, reach: 11500,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < 1550 + reach || inBox(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area), paintTop: (ctx, area) => top.paint(ctx, area),
    };
}

/** A round arena: a central basin ringed by sand, a gated inner wall, and tiers of seats around it. */
function arena(center: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), [rawC, rawR] = map.toPlan(...center), middle: Spot = [Math.round(rawC), Math.round(rawR)], [mc, mr] = middle, [x, y] = at(...middle);
    const SANDY = "#dccc9c", RAKED = "#cdbc8a", INNER = 4650, SEAT_FROM = 6150, OUTER = 9450;
    const angle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
    /** How far a direction is from the nearer of the four gates, sideways, at a distance from the middle. */
    const beside = (a: number, r: number): number => Math.min(...[0, Math.PI / 2, Math.PI, -Math.PI / 2].map((gate) => (Math.abs(angle(a - gate)) < 1.2 ? r * Math.abs(Math.sin(a - gate)) : Infinity)));
    plan.disc("#b9ab87", middle, OUTER);
    // Six rows of seats in the outer ring, cut by stairs and the four gate aisles
    const STAIRS = 16, turn = Math.PI / 16;
    for (let row = 0; row < 6; row++) {
        const from = SEAT_FROM + row * 475, to = from + 435, seats = 76 + row * 6;
        for (const [n, [a, b]] of parts(seats, .006, turn).entries()) {
            const m = (a + b) / 2, stair = Math.abs(((m - turn) / PI2 * STAIRS + .5) % 1 - .5) * PI2 / STAIRS * from;
            if (beside(m, from) < 1680 || stair < 200 || hash(row, n, 1060) < .055) continue;
            plan.arch(row % 2 ? hash(row, n, 1061) < .3 ? "#cdc09c" : "#d3c7a5" : hash(row, n, 1061) < .3 ? "#d9ceb0" : "#dfd5ba", middle, from, to, [[a, b]]);
        }
    }
    for (let k = 0; k < STAIRS; k++) {
        const a = turn + k * PI2 / STAIRS;
        if (beside(a, SEAT_FROM) < 1680) continue;
        for (let step = 0; step < 18; step++) {
            const r = SEAT_FROM + 40 + step * 155;
            plan.arch(step % 2 ? STONE.light : STONE.mid, middle, r, r + 130, [[a - 170 / r, a + 170 / r]]);
        }
    }
    // Sand inside the ring wall and through the four gates
    plan.disc(SANDY, middle, INNER);
    plan.boxes(SANDY, [mc - 18.8, mr - 3.1, mc + 18.8, mr + 3.1], [mc - 3.1, mr - 18.8, mc + 3.1, mr + 18.8]);
    // Low curb along the outside of the ring wall, broken in a few places
    plan.arch("#a6986f", middle, SEAT_FROM - 180, SEAT_FROM - 40, parts(84, .008).filter(([a, b], k) => beside((a + b) / 2, SEAT_FROM) > 1620 && ![14, 33, 52, 71].includes(k)));
    for (const [n, [dc, dr, r]] of ([[-10.5, -6.5, 580], [-11, 7.2, 520], [8.5, -10.5, 560]] as const).entries()) {
        const spot = at(mc + dc, mr + dr);
        plan.add(SANDY, spot, r * 1.3, (path) => addLoop(path, blob(...spot, r, 1064 + n)));
    }
    // Raked in circles around the central pool
    for (let k = 0; k < 64; k++) {
        const r = 2480 + 215 * (k % 8) + 60 * hash(k, 1, 1062), a = hash(k, 2, 1062) * PI2, wide = .14 + .28 * hash(k, 3, 1062);
        for (let i = 0; i < 3; i++) plan.add(RAKED, [x + r * Math.cos(a), y + r * Math.sin(a)], r * wide + 140, (path) => {
            const d = r + i * 44, from = a - wide * (1 - .15 * i), to = a + wide * (1 - .1 * ((i + k) % 3));
            path.moveTo(x + d * Math.cos(from), y + d * Math.sin(from));
            path.arc(x, y, d, from, to);
        }, 11);
    }
    // Where two of them used to begin
    for (const side of [-1, 1]) {
        plan.boxes(STONE.pale, [mc + side * 6.4 - .55, mr - 1.05, mc + side * 6.4 + .55, mr + 1.05]);
        plan.boxes(CLAY, [mc + side * 6.4 - .45, mr - .95, mc + side * 6.4 + .45, mr + .95]);
        plan.boxes(SANDY, [mc + side * 6.4 - .32, mr - .82, mc + side * 6.4 + .32, mr + .82]);
    }
    // Gratings that closed the gates lie in the east and south passages
    for (const [dc, dr, a] of [[14.5, 1.4, .34], [-1.4, 14.5, 1.9]] as const) {
        const spot = at(mc + dc, mr + dr), own = frame(spot, a);
        plan.add("#8f866d", spot, 660, (path) => {
            for (let k = -3; k <= 3; k++) addLine(path, [own(-450, k * 98), own(k % 2 ? 490 : 520, k * 98)]);
            for (let k = -2; k <= 2; k++) addLine(path, [own(k * 190, -320), own(k * 190, 320)]);
        }, 26);
    }
    // Stone rim around the central basin and four chains that end in the sand
    plan.add(STONE.mid, [x, y], 2260, (path) => addPolygon(path, x, y, 8, Math.PI / 8, 2240));
    plan.add(STONE.pale, [x, y], 2200, (path) => addPolygon(path, x, y, 8, Math.PI / 8, 2180));
    plan.add(STONE.light, [x, y], 2060, (path) => addPolygon(path, x, y, 8, Math.PI / 8, 2040));
    for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + k * Math.PI / 2 + .22 * (hash(k, 1, 1063) - .5);
        for (let i = 0; i < 16; i++) {
            const r = 2120 + i * 82, bend = a + .1 * Math.sin(i * .4 + k * 2), next = a + .1 * Math.sin((i + 1) * .4 + k * 2), spot: Spot = [x + r * Math.cos(bend), y + r * Math.sin(bend)];
            const along = Math.atan2((r + 82) * Math.sin(next) - r * Math.sin(bend), (r + 82) * Math.cos(next) - r * Math.cos(bend));
            if (i === 15) plan.add("#7f775f", spot, 90, (path) => addEllipse(path, spot[0], spot[1], 68, 68), 24);
            else plan.add(i % 2 ? "#8f866d" : "#7f775f", spot, 60, (path) => addEllipse(path, spot[0], spot[1], 52, i % 2 ? 10 : 28, along), 16);
        }
    }
    return {
        x, y, reach: 9800, covers: (px, py, reach) => Math.hypot(px - x, py - y) < OUTER + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Eight columns on a three-by-three grid with one fallen, a sun in the east sanctuary, and an altar in the west. */
function temple(center: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at);
    const pillars = freeWalls(center[0], center[1], 18 * CELL, map, 3 * CELL).map((d) => ({ spot: map.toPlan(d.x, d.y), r: d.r / CELL }));
    const cols = pillars.map((p) => p.spot[0]), rows = pillars.map((p) => p.spot[1]);
    const [mc, mr] = pillars.length ? [(Math.min(...cols) + Math.max(...cols)) / 2, (Math.min(...rows) + Math.max(...rows)) / 2] : map.toPlan(...center).map(Math.round);
    const rel = (dc: number, dr: number): Spot => [mc + dc, mr + dr];
    // The steps on which the north and south rows of columns stand
    for (const dr of [-9, 9]) {
        plan.boxes(STONE.mid, [mc - 15.5, mr + dr - 2.65, mc + 15.5, mr + dr + 2.65]);
        plan.boxes(STONE.light, [mc - 15.35, mr + dr - 2.52, mc + 15.35, mr + dr + 2.52]);
        for (let dc = -15.35; dc < 14; dc += 2) plan.boxes(STONE.mid, [mc + dc + 2, mr + dr - 2.52, mc + dc + 2.03, mr + dr + 2.52]);
    }
    // The nave: square tiles in two tones between the north and south steps
    plan.boxes("#cfc3a4", [mc - 15.35, mr - 6.35, mc + 15.35, mr + 6.35]);
    for (let r = 0; r < 12; r++) for (let c = 0; c < 30; c++) {
        const l = mc - 15 + c, t = mr - 6 + r;
        if ((r + c) % 2 && c > 2 && hash(c, r, 1070) > .06) plan.boxes("#dcd2b6", [l, t, l + 1, t + 1]);
    }
    // A band with hooks along both sides
    for (const [dr, side] of [[-6.15, 1], [6.15, -1]] as const) {
        const r0 = mr + dr;
        plan.boxes(STONE.pale, [mc - 15.35, Math.min(r0 - side * .2, r0 + side * .8), mc + 15.35, Math.max(r0 - side * .2, r0 + side * .8)]);
        for (let k = 0; k < 50; k++) {
            if (hash(k, side, 1071) < .12) continue;
            const l = mc - 15.2 + k * .61, hook = ([u, v]: Spot): Spot => [l + u * .61, r0 + side * (.54 - .48 * v)];
            plan.line(CLAY, 24, ...([[0, 0], [0, 1], [.76, 1], [.76, .36], [.38, .36], [.38, .62]] as const).map(hook));
            plan.line(CLAY, 24, hook([0, 0]), hook([1, 0]));
        }
    }
    // The sun in the open east sanctuary where the ninth column fell
    const sun = rel(10.5, 0), [sx, sy] = at(...sun), ray = (a: number, r: number): Spot => [sx + r * Math.cos(a), sy + r * Math.sin(a)];
    plan.disc(STONE.mid, sun, 1180);
    plan.arch(SLATE, sun, 1010, 1155, parts(56, .03).filter((_, k) => hash(k, 1, 1072) > .13));
    plan.disc("#e6dcc3", sun, 985);
    for (let k = 0; k < 16; k++) {
        const a = k * PI2 / 16, long = k % 2 ? 710 : 920;
        if (hash(k, 2, 1072) < .1) continue;
        plan.add(k % 2 ? CLAY : OCHRE, [sx, sy], 930, closed([ray(a - .15, 480), ray(a, long), ray(a + .15, 480)]));
    }
    plan.arch(OCHRE, sun, 305, 440, parts(16, .05).filter((_, k) => k !== 5));
    plan.disc(CLAY, sun, 265);
    plan.disc(OCHRE, sun, 150);
    // The altar on three steps at the west end, with a bowl in which something still glows
    for (const [n, color] of ["#c2b591", "#d2c7a7", "#e6dcc3"].entries()) plan.boxes(color, [mc - 17.6 + .35 * n, mr - 2.1 + .35 * n, mc - 13.8 - .35 * n, mr + 2.1 - .35 * n]);
    plan.boxes(STONE.deep, [mc - 16.05, mr - .62, mc - 15.35, mr + .62]);
    plan.boxes("#c2b591", [mc - 15.98, mr - .55, mc - 15.42, mr + .55]);
    const bowlPos = rel(-15.7, 0), bowl = at(...bowlPos);
    plan.disc("#8b7e5e", bowlPos, 92);
    plan.disc("#6f6449", bowlPos, 70);
    plan.add("#d9924e", bowl, 70, (path) => addPolygon(path, ...bowl, 10, .3, (i) => (i % 2 ? 24 : 56)));
    plan.add("#f0c97a", bowl, 70, (path) => addPolygon(path, ...bowl, 8, 0, (i) => (i % 2 ? 11 : 26)));
    for (const dr of [-1.45, 1.45]) {
        plan.disc(STONE.dark, rel(-16.9, dr), 50);
        plan.disc("#e9dca4", rel(-16.9, dr), 28);
    }
    for (const [n, { spot, r }] of pillars.entries()) {
        plinth(plan, spot, r + .45);
        columnTop(top, spot, n === 2 || n === 5, r * .92);
    }
    fallenColumn(plan, rel(12.5, -4.6), .42, 6, 12);
    fallenColumn(plan, rel(-6.8, 13.6), .18, 6, 15);
    // Steps at the three doors: north, east, south
    plan.boxes(STONE.mid, [mc - 4.9, mr - 17.9, mc + 4.9, mr - 16.95], [mc + 18.0, mr - 3.9, mc + 18.95, mr + 3.9], [mc - 3.9, mr + 16.95, mc + 3.9, mr + 17.9]);
    for (let k = 0; k < 3; k++) {
        const color = k % 2 ? STONE.light : STONE.pale;
        plan.boxes(
            color,
            [mc - 4.9, mr - 17.9 + .32 * k, mc + 4.9, mr - 17.62 + .32 * k],
            [mc + 18.67 - .32 * k, mr - 3.9, mc + 18.95 - .32 * k, mr + 3.9],
            [mc - 3.9, mr + 17.62 - .32 * k, mc + 3.9, mr + 17.9 - .32 * k],
        );
    }
    for (const [n, [dc, dr]] of ([[-15.5, -14.5], [15.5, -14.5], [-15.5, 14.5], [15.5, 14.5]] as const).entries()) brickHeap(plan, map, rel(dc, dr), 620, 22, 21 + n);
    const [x, y] = at(mc, mr);
    return {
        x, y, reach: 13200,
        covers: inBoxes(at, [
            [mc - 17.6, mr - 11.7, mc + 15.6, mr + 11.7], [mc - 5, mr - 18, mc + 5, mr - 16.9],
            [mc + 17.9, mr - 4, mc + 19, mr + 4], [mc - 4, mr + 16.9, mc + 4, mr + 18],
            [mc + 11.5, mr - 5.4, mc + 16.2, mr - 2.4], [mc - 7.5, mr + 12.8, mc - 2.5, mr + 15.2],
        ]),
        paint: (ctx, area) => plan.paint(ctx, area), paintTop: (ctx, area) => top.paint(ctx, area),
    };
}

/** The inner chamber beyond the temple: four massive columns around a stone rose and a quiet south shrine. */
function sanctum(center: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at);
    const pillars = freeWalls(center[0], center[1], 18 * CELL, map, 4 * CELL).map((d) => ({ spot: map.toPlan(d.x, d.y), r: d.r / CELL }));
    const cols = pillars.map((p) => p.spot[0]), rows = pillars.map((p) => p.spot[1]);
    const [mc, mr] = pillars.length ? [(Math.min(...cols) + Math.max(...cols)) / 2, (Math.min(...rows) + Math.max(...rows)) / 2] : map.toPlan(...center).map(Math.round);
    const rel = (dc: number, dr: number): Spot => [mc + dc, mr + dr];
    // Processional stone runner from the north door to the south shrine
    plan.boxes(STONE.mid, [mc - 3.3, mr - 14.3, mc + 3.3, mr + 12.2]);
    plan.boxes(STONE.light, [mc - 3.1, mr - 14.1, mc + 3.1, mr + 12]);
    plan.boxes(CLAY, [mc - 2.75, mr - 14, mc - 2.52, mr + 11.8], [mc + 2.52, mr - 14, mc + 2.75, mr + 11.8]);
    // Central chamber floor between the four massive columns
    plan.boxes(STONE.mid, [mc - 8.2, mr - 6.2, mc + 8.2, mr + 6.2]);
    plan.boxes("#d2c6a6", [mc - 7.9, mr - 5.9, mc + 7.9, mr + 5.9]);
    for (let r = 0; r < 10; r++) for (let c = 0; c < 14; c++) {
        if ((r + c) % 2 && hash(c, r, 1075) > .08) plan.boxes("#ded4b8", [mc - 7 + c, mr - 5 + r, mc - 6 + c, mr - 4 + r]);
    }
    rose(plan, [mc, mr], 1420, 7);
    // South shrine on three steps with two glowing bowls
    for (const [n, color] of ["#c2b591", "#d2c7a7", "#e6dcc3"].entries()) plan.boxes(color, [mc - 4.4 + .35 * n, mr + 9.2 + .32 * n, mc + 4.4 - .35 * n, mr + 12.8 - .32 * n]);
    plan.boxes(STONE.deep, [mc - 1.6, mr + 10.6, mc + 1.6, mr + 11.45]);
    plan.boxes("#c2b591", [mc - 1.5, mr + 10.7, mc + 1.5, mr + 11.35]);
    for (const dc of [-2.4, 2.4]) {
        const pos = rel(dc, 11), p = at(...pos);
        plan.disc("#8b7e5e", pos, 84).disc("#6f6449", pos, 62);
        plan.add("#d9924e", p, 62, (path) => addPolygon(path, ...p, 10, .2, (i) => (i % 2 ? 22 : 50)));
        plan.add("#f0c97a", p, 62, (path) => addPolygon(path, ...p, 8, 0, (i) => (i % 2 ? 10 : 24)));
    }
    // Steps at the north entrance
    plan.boxes(STONE.mid, [mc - 3.9, mr - 14.9, mc + 3.9, mr - 13.95]);
    for (let k = 0; k < 3; k++) plan.boxes(k % 2 ? STONE.light : STONE.pale, [mc - 3.9, mr - 14.9 + .32 * k, mc + 3.9, mr - 14.62 + .32 * k]);
    for (const [n, { spot, r }] of pillars.entries()) {
        plinth(plan, spot, r + .52);
        columnTop(top, spot, n === 1, r * .9);
    }
    const lamps = [[-4.2, -2.5], [4.2, -2.5], [-4.2, 2.5], [4.2, 2.5]].map(([dc, dr], n) => lamp(plan, rel(dc, dr), 90 + n, n === 2));
    for (const [n, [dc, dr]] of ([[-15, -11], [15, -11], [-15, 11], [15, 11]] as const).entries()) brickHeap(plan, map, rel(dc, dr), 620, 22, 50 + n);
    const [x, y] = at(mc, mr);
    return {
        x, y, reach: 12000,
        covers: inBoxes(at, [
            ...lamps, [mc - 8.4, mr - 6.4, mc + 8.4, mr + 6.4], [mc - 3.4, mr - 15, mc + 3.4, mr + 13],
            ...pillars.map(({ spot: [c, r], r: hr }): Box => [c - hr - .55, r - hr - .55, c + hr + .55, r + hr + .55]),
        ]),
        paint: (ctx, area) => plan.paint(ctx, area), paintTop: (ctx, area) => top.paint(ctx, area),
    };
}

// The factory

const PAINT = "#d2ba6c", CHALK = "#c3ccd4", IRON = { light: "#b9c4ce", mid: "#8a97a6", dark: "#7a8796", deep: "#6d7987" }, ORANGE = "#d39b58";
/** Metal on top of a machine, darker than all of the floor. */
const HULL = { light: "#8996a4", mid: "#7b8794", dark: "#5b6672", deep: "#4a545f", lamp: "#d2ba6c" };

/** Stripes for places where one should look out: a yellow box with dark slanted bars in it. */
function hazard(plan: Plan, box: Box, dark: string = IRON.dark): void {
    const [l, t, r, b] = box, wide = r - l > b - t, long = wide ? r - l : b - t, thick = wide ? b - t : r - l, step = .36, bar = .18;
    const point = (u: number, v: number): Spot => (wide ? plan.at(l + u, t + v) : plan.at(l + v, t + u));
    // In pieces, as only those in view are drawn
    const pieces = Array.from({ length: Math.ceil(long / 8 / step) }, (_, n) => [n * 8 * step, Math.min(long, (n + 1) * 8 * step)] as const);
    for (const [from, to] of pieces) plan.boxes(PAINT, wide ? [l + from, t, l + to, b] : [l, t + from, r, t + to]);
    for (const [from, to] of pieces) {
        plan.add(dark, point((from + to) / 2, thick / 2), 900, (path) => {
            // The bars at both ends of the box are cut off
            for (let a = from ? from : -step; a < to - 1e-6; a += step) {
                const points: Spot[] = [], add = (u: number, v: number): void => { points.push(point(u, v)); };
                if (a >= 0) add(a, 0);
                else {
                    add(0, Math.min(thick, -a));
                    add(0, Math.max(0, -a - bar));
                }
                if (a + bar > 0) add(Math.min(long, a + bar), 0);
                if (a + bar + thick <= long) add(a + bar + thick, thick);
                else {
                    add(long, Math.max(0, long - a - bar));
                    if (a + thick < long) add(long, thick);
                }
                add(Math.min(long, a + thick), Math.min(thick, long - a));
                closed(points)(path);
            }
        });
    }
}
/** A frame of such stripes around a machine. */
function hazardFrame(plan: Plan, [l, t, r, b]: Box, thick = .2): void {
    hazard(plan, [l, t, r, t + thick]);
    hazard(plan, [l, b - thick, r, b]);
    hazard(plan, [l, t + thick, l + thick, b - thick]);
    hazard(plan, [r - thick, t + thick, r, b - thick]);
}

/** Painted lines along a street, worn off here and there and wherever something stands on them. */
function painted(plan: Plan, map: ZoneMap, color: string, width: number, from: Spot, to: Spot, dash: number, gap: number, seed: number): void {
    const free = onGround(map), length = Math.hypot(to[0] - from[0], to[1] - from[1]), n = Math.round(length / (dash + gap)), du = (to[0] - from[0]) / length, dv = (to[1] - from[1]) / length;
    for (let k = 0; k < n; k++) {
        const a = k * length / n + gap / 2, b = (k + 1) * length / n - gap / 2, spots = [a, (a + b) / 2, b].map((d): Spot => [from[0] + du * d, from[1] + dv * d]);
        if (hash(k, seed, 1080) < .12 || !spots.every(([col, row]) => free(plan.at(col, row), 60))) continue;
        const [x, y] = plan.at(...spots[1]), half = (b - a) / 2 * CELL, own = frame([x, y], Math.atan2(dv, du));
        plan.add(color, [x, y], half + width, closed([own(-half, -width / 2), own(half, -width / 2), own(half, width / 2), own(-half, width / 2)]));
    }
}
/** A painted arrow; it points along the angle. */
function arrow(plan: Plan, middle: Spot, angle: number, size: number, color = PAINT): void {
    const own = frame(plan.at(...middle), angle), p = (u: number, v: number): Spot => own(u * size, v * size);
    plan.add(color, plan.at(...middle), size * 1.2, closed([p(-1, -.18), p(.1, -.18), p(.1, -.5), p(1, 0), p(.1, .5), p(.1, .18), p(-1, .18)]));
}
/** Three arrow heads behind one another. */
function chevrons(plan: Plan, middle: Spot, angle: number, size: number, color = PAINT): void {
    const own = frame(plan.at(...middle), angle), p = (u: number, v: number): Spot => own(u * size, v * size);
    plan.add(color, plan.at(...middle), size * 1.8, (path) => { for (const u of [-.75, 0, .75]) closed([p(u - .5, -.8), p(u - .1, -.8), p(u + .4, 0), p(u - .1, .8), p(u - .5, .8), p(u, 0)])(path); });
}

const DIGITS: readonly (readonly Spot[])[][] = [
    [[[0, 0], [2, 0], [2, 4], [0, 4], [0, 0]]], [[[.3, .8], [1.1, 0], [1.1, 4]]], [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 4], [2, 4]]], [[[0, 0], [2, 0], [2, 4], [0, 4]], [[.5, 2], [2, 2]]],
    [[[0, 0], [0, 2], [2, 2]], [[2, 0], [2, 4]]], [[[2, 0], [0, 0], [0, 2], [2, 2], [2, 4], [0, 4]]], [[[2, 0], [0, 0], [0, 4], [2, 4], [2, 2], [0, 2]]], [[[0, 0], [2, 0], [.9, 4]]],
    [[[0, 0], [2, 0], [2, 4], [0, 4], [0, 0]], [[0, 2], [2, 2]]], [[[2, 2], [0, 2], [0, 0], [2, 0], [2, 4], [0, 4]]],
];
/** A painted number, `size` units high. */
function number(plan: Plan, value: number, middle: Spot, size: number, color = PAINT): void {
    const [x, y] = plan.at(...middle), digits = [...String(value)].map(Number), u = size / 4;
    plan.add(color, [x, y], size * digits.length, (path) => digits.forEach((digit, k) => {
        const left = x + (k - (digits.length - 1) / 2) * 3.2 * u - u;
        for (const line of DIGITS[digit]) addLine(path, line.map(([a, b]): Spot => [left + a * u, y + (b - 2) * u]));
    }), u * .62);
}

/** Rails on sleepers from top to bottom, with a stop at both ends. */
function rails(plan: Plan, col: number, from: number, to: number): void {
    for (let row = from + .2, k = 0; row < to - .1; row += .36, k++) if (hash(k, col, 1090) > .05) plan.boxes("#8794a3", [col - .46, row - .06, col + .46, row + .06]);
    for (let row = from; row < to; row += 2) for (const side of [-.28, .28]) {
        const end = Math.min(to, row + 2.02);
        plan.boxes("#76828f", [col + side - .055, row, col + side + .055, end]);
        plan.boxes("#c0cad3", [col + side - .028, row, col + side + .028, end]);
    }
    for (const row of [from, to]) hazard(plan, [col - .5, row - .1, col + .5, row + .1]);
}

/** A conveyor belt that stands still. It runs to the right or, with `down`, downwards. */
function belt(plan: Plan, along: number, from: number, to: number, down = false): void {
    const box = (u0: number, v0: number, u1: number, v1: number): Box => (down ? [along + v0, u0, along + v1, u1] : [u0, along + v0, u1, along + v1]);
    for (let u = from; u < to - .01; u += 2) {
        const end = Math.min(to, u + 2.02);
        plan.boxes(IRON.light, box(u, -.46, end, .46));
        plan.boxes(IRON.dark, box(u, -.36, end, .36));
    }
    // Its slats, the posts beside it, and which way it ran
    for (let u = from + .25, k = 1; u < to - .05; u += .25, k++) {
        plan.boxes(IRON.deep, box(u - .012, -.36, u + .012, .36));
        if (k % 4 === 0) for (const side of [-.41, .41]) plan.boxes(IRON.mid, box(u - .06, side - .035, u + .06, side + .035));
        if (k % 12 !== 6) continue;
        const [col, row] = down ? [along, u] : [u, along], own = frame(plan.at(col, row), down ? Math.PI / 2 : 0);
        plan.add("#98a5b3", plan.at(col, row), 130, closed([own(-60, -90), own(-10, -90), own(60, 0), own(-10, 90), own(-60, 90), own(10, 0)]));
    }
}

/** A robot arm that came to rest: its foot, two links and a gripper. */
function robotArm(plan: Plan, foot: Spot, first: number, second: number, size = 1): void {
    const base = plan.at(...foot), [bx, by] = base, step = ([x, y]: Spot, a: number, d: number): Spot => [x + d * size * Math.cos(a), y + d * size * Math.sin(a)];
    const elbow = step(base, first, 360), wrist = step(elbow, second, 290);
    const link = (p: Spot, q: Spot, from: number, to: number) => (path: Path2D): void => {
        const a = Math.atan2(q[1] - p[1], q[0] - p[0]), nx = -Math.sin(a) * size, ny = Math.cos(a) * size;
        closed([[p[0] + nx * from, p[1] + ny * from], [q[0] + nx * to, q[1] + ny * to], [q[0] - nx * to, q[1] - ny * to], [p[0] - nx * from, p[1] - ny * from]])(path);
    };
    const s = .3 * size;
    plan.boxes(IRON.dark, [foot[0] - s, foot[1] - s, foot[0] + s, foot[1] + s]);
    plan.add(IRON.light, base, 220 * size, (path) => { for (const u of [-1, 1]) for (const v of [-1, 1]) addEllipse(path, bx + u * 118 * size, by + v * 118 * size, 13, 13); });
    // The gripper
    const hand = frame(wrist, second);
    plan.add(IRON.deep, wrist, 170 * size, (path) => {
        const p = (u: number, v: number): Spot => hand(u * size, v * size);
        closed([p(20, -52), p(62, -52), p(62, 52), p(20, 52)])(path);
        for (const v of [-1, 1]) closed([p(62, v * 52), p(62, v * 26), p(126, v * 22), p(148, v * 4), p(140, v * 34), p(104, v * 52)])(path);
    });
    plan.add(ORANGE, base, 480 * size, link(base, elbow, 74, 48));
    plan.add(ORANGE, base, 110 * size, (path) => addEllipse(path, bx, by, 104 * size, 104 * size));
    plan.add("#c18846", elbow, 400 * size, link(elbow, wrist, 42, 30));
    for (const [spot, r] of [[elbow, 62], [wrist, 42]] as const) plan.add(ORANGE, spot, r * size, (path) => addEllipse(path, ...spot, r * size, r * size));
    for (const [spot, r] of [[base, 46], [elbow, 28], [wrist, 18]] as const) plan.add("#8f6c41", spot, r * size, (path) => addEllipse(path, ...spot, r * size, r * size));
}

/** The outline of a cog wheel. */
const cog = ([x, y]: Spot, r: number, teeth: number, turn = 0) => (path: Path2D): void => {
    for (let k = 0; k < teeth; k++) for (const [i, [f, d]] of ([[-.25, .84], [-.17, 1], [.17, 1], [.25, .84]] as const).entries()) {
        const a = turn + (k + f) * PI2 / teeth, spot: Spot = [x + r * d * Math.cos(a), y + r * d * Math.sin(a)];
        if (k || i) path.lineTo(...spot);
        else path.moveTo(...spot);
    }
    path.closePath();
};

/** A large fan behind a grille, on top of a machine. */
function fan(top: Plan, middle: Spot, r: number, turn: number): void {
    const spot = top.at(...middle), [x, y] = spot;
    top.disc(HULL.light, middle, r);
    top.disc(HULL.deep, middle, r * .86);
    top.add(HULL.mid, spot, r, (path) => {
        for (let k = 0; k < 6; k++) {
            const own = frame(spot, turn + k * PI2 / 6);
            path.moveTo(...own(r * .12, -r * .04));
            path.quadraticCurveTo(...own(r * .5, -r * .3), ...own(r * .8, -r * .12));
            path.lineTo(...own(r * .77, r * .16));
            path.quadraticCurveTo(...own(r * .45, r * .02), ...own(r * .12, r * .08));
            path.closePath();
        }
    });
    top.add(HULL.light, spot, r, (path) => addEllipse(path, x, y, r * .2, r * .2));
}
const lights = (top: Plan, col: number, row: number, count: number, seed: number): void => {
    for (let k = 0; k < count; k++) top.boxes(hash(seed, k, 1100) < .3 ? HULL.lamp : HULL.deep, [col + k * .22, row, col + k * .22 + .13, row + .13]);
};

/** The hall where tanks were put together: machines, belts between them and the arms that worked on them. */
function assemblyHall(center: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at);
    const blocks = freeWalls(center[0] + 20 * CELL, center[1], 32 * CELL, map, 9 * CELL).map((d) => ({ spot: map.toPlan(d.x, d.y), r: d.r / CELL }));
    const cols = blocks.map((b) => b.spot[0]), rows = blocks.map((b) => b.spot[1]);
    const [mc, mr] = blocks.length ? [Math.round((Math.min(...cols) + Math.max(...cols)) / 2), Math.round((Math.min(...rows) + Math.max(...rows)) / 2)] : [140, 29];
    const rel = (dc: number, dr: number): Spot => [mc + dc, mr + dr];
    // Painted ground: worker lanes and hazard frames around all five machines
    for (const [dc, from, to, seed] of [[-24.5, -15, 16, 1], [24.5, -11, 16, 2], [0, -16, 16, 3]] as const) {
        painted(plan, map, CHALK, 22, rel(dc, from), rel(dc, to), 1, .25, seed);
    }
    painted(plan, map, CHALK, 22, rel(-19, -12.8), rel(20, -12.8), 1, .25, 4);
    painted(plan, map, CHALK, 22, rel(-26, 14.5), rel(26, 14.5), 1, .25, 5);
    for (const [dc, dr] of [[-12, -9], [12, -9], [-12, 9], [12, 9]] as const) {
        hazardFrame(plan, [mc + dc - 7.6, mr + dr - 3.6, mc + dc + 7.6, mr + dr + 3.6]);
    }
    hazardFrame(plan, [mc - 7.6, mr - 2.6, mc + 7.6, mr + 1.6]);
    // Conveyor belts in the north, south and central aisles (leaving text #4 at [-14, 0] clear)
    belt(plan, mr - 4, mc - 25, mc + 25);
    belt(plan, mr + 3.5, mc - 25, mc + 25);
    belt(plan, mc, mr - 16.5, mr - 4.6, true);
    belt(plan, mc, mr + 4.1, mr + 16, true);
    // What the belts carried
    const part = (color: string, pos: Spot, r: number, teeth: number): void => {
        const s = at(...pos);
        plan.add(color, s, r, cog(s, r, teeth, pos[0]));
        plan.disc(IRON.dark, pos, r * .34);
    };
    for (const [color, dc, dr, r, teeth] of [
        ["#a9b5c1", -20, -4, 125, 9], ["#c3a375", -8, -4, 112, 8], ["#a9b5c1", 10, -4, 122, 9], ["#c3a375", 20, -4, 110, 8],
        ["#c3a375", -18, 3.5, 115, 9], ["#a9b5c1", -5, 3.5, 125, 9], ["#c3a375", 13, 3.5, 115, 8], ["#a9b5c1", 0, -11, 122, 9], ["#c3a375", 0, 10.5, 115, 9],
    ] as const) part(color, rel(dc, dr), r, teeth);
    for (const [dc, dr, w, h, a] of [
        [-14, -4, 160, 100, .1], [3, -4, 170, 100, -.12], [15, -4, 140, 96, .18],
        [-11, 3.5, 160, 100, -.08], [6, 3.5, 170, 100, .12], [21, 3.5, 140, 96, -.15], [0, -7.5, 100, 155, .08], [0, 7.2, 100, 155, -.06],
    ] as const) {
        const s = at(...rel(dc, dr)), own = frame(s, a);
        plan.add("#b7c1cb", s, 210, closed([own(-w, -h), own(w, -h), own(w, h), own(-w, h)]));
        plan.add(IRON.mid, s, 210, (path) => {
            for (const u of [-.72, .72]) for (const v of [-.62, .62]) addEllipse(path, ...own(u * w, v * h), 11, 11);
            closed([own(-w * .4, -h * .3), own(w * .4, -h * .3), own(w * .4, h * .3), own(-w * .4, h * .3)])(path);
        });
    }
    for (const [dc, dr, first, second, size] of [
        [-17, -5.05, .25, 2.2, 1], [-10, -5.05, 2.6, .5, 1], [8, -5.05, .3, 1.9, 1], [17, -5.05, 2.7, .6, 1],
        [-16, 4.55, -2.8, -.5, 1], [-8, 4.55, -.35, -2.4, 1], [9, 4.55, 2.9, -1.2, 1], [18, 4.55, -.4, -2.2, 1],
        [-1.1, -13, 1.3, -.7, .95], [1.1, -8.5, -1.9, 2.4, .95], [-1.1, 8.5, 1.2, -.6, .95], [1.1, 12.5, -1.8, 2.3, .95],
    ] as const) robotArm(plan, rel(dc, dr), first, second, size);
    number(plan, 1, rel(-24, 11), 420);
    arrow(plan, rel(-24, 12.7), 0, 220);
    number(plan, 2, rel(22.5, -1.4), 420);
    arrow(plan, rel(22.5, .4), Math.PI / 2, 220);
    // Cog wheels nobody came for
    for (const [dc, dr, r, teeth, turn, color] of [
        [-25.5, -15.8, 260, 14, .1, IRON.mid], [-24.4, -14.8, 175, 10, .3, "#b3bec9"],
        [25.2, 15.6, 260, 14, .15, IRON.mid], [24, 16.4, 175, 10, .35, "#b3bec9"],
        [-25.6, -.6, 230, 13, 0, IRON.mid], [23.8, -10.8, 210, 12, .2, "#b3bec9"],
    ] as const) {
        const s = at(...rel(dc, dr));
        plan.add(color, s, r, cog(s, r, teeth, turn));
        plan.ring("#9aa6b4", rel(dc, dr), r * .52, r * .14);
        plan.disc("#9aa6b4", rel(dc, dr), r * .2);
    }

    // The five machines from above (inset cleanly inside each wall block)
    // 1. NW press with four fans
    const nw: Spot = [mc - 12, mr - 9];
    top.boxes(HULL.mid, [nw[0] - 6.4, nw[1] - 2.45, nw[0] + 6.4, nw[1] + 2.45]);
    top.boxes(HULL.dark, [nw[0] - 6.4, nw[1] - 2.05, nw[0] + 6.4, nw[1] - 1.95], [nw[0] - 6.4, nw[1] + 1.95, nw[0] + 6.4, nw[1] + 2.05]);
    for (const [k, dc] of [-4.5, -1.5, 1.5, 4.5].entries()) fan(top, [nw[0] + dc, nw[1]], 540, .3 + k);
    lights(top, nw[0] - 6.1, nw[1] - 2.32, 8, 1);
    lights(top, nw[0] + 4.3, nw[1] + 2.15, 8, 2);
    // 2. NE row of four boilers
    const ne: Spot = [mc + 12, mr - 9];
    top.boxes(HULL.mid, [ne[0] - 6.4, ne[1] - 2.45, ne[0] + 6.4, ne[1] + 2.45]);
    top.line(HULL.light, 70, [ne[0] - 5.5, ne[1]], [ne[0] + 5.5, ne[1]]);
    for (const dc of [-4.5, -1.5, 1.5, 4.5]) {
        const p: Spot = [ne[0] + dc, ne[1]], s = at(...p);
        top.disc(HULL.light, p, 520).disc(HULL.mid, p, 430).disc(HULL.dark, p, 110);
        top.add(HULL.dark, s, 520, (path) => { for (let k = 0; k < 12; k++) addEllipse(path, s[0] + 475 * Math.cos(k * PI2 / 12), s[1] + 475 * Math.sin(k * PI2 / 12), 16, 16); });
    }
    lights(top, ne[0] - 6.1, ne[1] + 2.15, 6, 8);
    // 3. SW control desk
    const sw: Spot = [mc - 12, mr + 9];
    top.boxes(HULL.mid, [sw[0] - 6.4, sw[1] - 2.45, sw[0] + 6.4, sw[1] + 2.45]);
    top.boxes(HULL.deep, [sw[0] - 5.8, sw[1] - 1.9, sw[0] - 2.2, sw[1] + .3], [sw[0] - 1.6, sw[1] - 1.9, sw[0] + 2.0, sw[1] + .3]);
    top.line("#7fb59a", 18, [sw[0] - 5.5, sw[1] - .6], [sw[0] - 4.7, sw[1] - 1.2], [sw[0] - 4.0, sw[1] - .4], [sw[0] - 3.3, sw[1] - 1.4], [sw[0] - 2.5, sw[1] - .8]);
    for (const [k, h] of [.5, .95, 1.35, .75, 1.15].entries()) top.boxes("#7fb59a", [sw[0] - 1.25 + k * .62, sw[1] - h, sw[0] - .85 + k * .62, sw[1] + .05]);
    for (let k = 0; k < 4; k++) lights(top, sw[0] - 5.6 + 2.4 * k, sw[1] + 1.15, 7, 4 + k);
    for (const dr of [-1.05, .65]) top.disc(HULL.light, [sw[0] + 4.3, sw[1] + dr], 240).disc(HULL.dark, [sw[0] + 4.3, sw[1] + dr], 145);
    // 4. SE gearbox
    const se: Spot = [mc + 12, mr + 9];
    top.boxes(HULL.mid, [se[0] - 6.4, se[1] - 2.45, se[0] + 6.4, se[1] + 2.45]);
    for (const [dc, dr, r, teeth, turn] of [[-3.3, 0, 820, 20, 0], [.5, -.4, 650, 16, .12], [3.5, .5, 520, 14, .22], [1.9, 1.3, 310, 10, .1]] as const) {
        const p: Spot = [se[0] + dc, se[1] + dr];
        top.add(HULL.light, at(...p), r, cog(at(...p), r, teeth, turn));
        top.ring(HULL.dark, p, r * .56, r * .12);
        top.disc(HULL.dark, p, r * .16);
    }
    for (let k = 0; k < 5; k++) top.boxes(HULL.dark, [se[0] - 6.1, se[1] - 1.7 + k * .8, se[0] - 5.1, se[1] - 1.45 + k * .8]);
    lights(top, se[0] + 4.7, se[1] - 1.9, 5, 3);
    // 5. Central elevated conveyor press
    top.boxes(HULL.light, [mc - 6.5, mr - 1.65, mc + 6.5, mr + .65]);
    top.boxes(HULL.dark, [mc - 6.2, mr - 1.3, mc + 6.2, mr + .3]);
    for (let dc = -5.6; dc <= 5.6; dc += .55) top.boxes(HULL.deep, [mc + dc - .04, mr - 1.3, mc + dc + .04, mr + .3]);
    for (const dc of [-4, 0, 4]) {
        const s = at(mc + dc, mr - .5), own = frame(s, 0);
        top.add(HULL.mid, s, 260, closed([own(-120, -170), own(-20, -170), own(120, 0), own(-20, 170), own(-120, 170), own(20, 0)]));
    }
    const [x, y] = at(mc, mr);
    return {
        x, y, reach: 18000,
        covers: inBoxes(at, [
            [mc - 20, mr - 13, mc - 4, mr - 5], [mc + 4, mr - 13, mc + 20, mr - 5],
            [mc - 20, mr + 5, mc - 4, mr + 13], [mc + 4, mr + 5, mc + 20, mr + 13],
            [mc - 8, mr - 3, mc + 8, mr + 2], [mc - 26, mr - 5.6, mc + 26, mr - 2.4],
            [mc - 26, mr + 2, mc + 26, mr + 5.2], [mc - 1.6, mr - 17, mc + 1.6, mr + 16.5],
        ]),
        paint: (ctx, area) => plan.paint(ctx, area), paintTop: (ctx, area) => top.paint(ctx, area),
    };
}

/** A crate from above, in cells: planks in a frame, or a box with tape across it, or one of metal. */
function crate(plan: Plan, kind: number, l: number, t: number, w: number, h: number, dim = false): void {
    const [base, mark] = dim ? [["#a98a5e", "#94764c"], ["#a2937a", "#897a62"], ["#75899a", "#637787"]][kind] : [["#c5a06b", "#ae8850"], ["#c9b897", "#b09e7b"], ["#8fa7b8", "#7a92a3"]][kind];
    plan.boxes(base, [l, t, l + w, t + h]);
    if (kind === 0) {
        plan.boxes(mark, [l + .05, t + .05, l + w - .05, t + .09], [l + .05, t + h - .09, l + w - .05, t + h - .05]);
        plan.line(mark, 18, [l + .09, t + h - .14], [l + w - .09, t + .14]);
    } else if (kind === 1) plan.boxes(mark, [l + w * .42, t, l + w * .58, t + h]);
    else plan.boxes(mark, [l + .06, t + .06, l + w - .06, t + h - .06]).boxes(base, [l + .1, t + .1, l + w - .1, t + h - .1]);
}
/** A pallet: boards across three beams. */
function pallet(plan: Plan, l: number, t: number, load: number): void {
    const w = .9, h = .74;
    plan.boxes("#8d734f", [l + .02, t + .08, l + w - .02, t + .16], [l + .02, t + .33, l + w - .02, t + .41], [l + .02, t + .58, l + w - .02, t + .66]);
    for (let k = 0; k < 6; k++) if (load || hash(Math.round(l * 10), k, 1110) > .12) plan.boxes(k % 2 ? "#b5935f" : "#bf9d69", [l + k * .152, t, l + k * .152 + .125, t + h]);
    if (load === 1) {
        crate(plan, 0, l + .06, t + .08, .42, .58);
        crate(plan, 1, l + .53, t + .11, .31, .44);
    } else if (load === 2) crate(plan, 2, l + .1, t + .08, .68, .57);
}

/** The store: rows of shelves, numbered bays with pallets along both walls. */
function barrelStore(center: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at);
    const shelves = freeWalls(center[0], center[1], 22 * CELL, map, 6.5 * CELL).map((d) => map.toPlan(d.x, d.y));
    const cols = shelves.map((s) => s[0]), rows = shelves.map((s) => s[1]);
    const [mc, mr] = shelves.length ? [Math.round((Math.min(...cols) + Math.max(...cols)) / 2), Math.round((Math.min(...rows) + Math.max(...rows)) / 2)] : [132, 88];
    const rel = (dc: number, dr: number): Spot => [mc + dc, mr + dr];
    // Painted aisles between the shelf rows and along the bays
    for (const [dr, seed] of [[-4, 5], [4, 6]] as const) painted(plan, map, PAINT, 24, rel(-16.5, dr), rel(16.5, dr), .8, .5, seed);
    painted(plan, map, PAINT, 24, rel(0, -12), rel(0, 12), .8, .5, 9);
    painted(plan, map, CHALK, 22, rel(-16.5, -12.2), rel(16.5, -12.2), 1, .2, 7);
    painted(plan, map, CHALK, 22, rel(-16.5, 12.2), rel(16.5, 12.2), 1, .2, 8);
    for (const [dc, dr, angle] of [[-14.5, 0, 0], [0, -10.2, Math.PI / 2], [0, 10.2, Math.PI / 2], [11.5, -4, Math.PI], [11.5, 4, Math.PI]] as const) {
        arrow(plan, rel(dc, dr), angle, 240);
    }
    let count = 0;
    /** Bays of 2.2 cells, open towards the middle of the hall. */
    const bays = (from: number, to: number, north: boolean): void => {
        const [back, front] = north ? [mr - 15.6, mr - 12.7] : [mr + 15.6, mr + 12.7], dir = north ? 1 : -1;
        for (let l = mc + from; l < mc + to - .1; l += 2.2, count++) {
            const r = l + 2.2;
            plan.line(PAINT, 24, [l, front], [l, back], [r, back], [r, front]);
            number(plan, count + 1, [l + 1.1, front - dir * .3], 195);
            const load = Math.floor(hash(count, 1, 1111) * 4), top0 = north ? back + .24 : back - .98;
            if (load < 3) pallet(plan, l + .14, top0, load);
            if (hash(count, 2, 1111) < .72) pallet(plan, l + 1.16, top0, Math.floor(hash(count, 3, 1111) * 3));
            if (hash(count, 4, 1111) < .32) pallet(plan, l + .3, top0 + dir * .86, 0);
        }
    };
    bays(-16.5, 16.5, true);
    bays(-16.5, -5.5, false);
    bays(5.5, 16.5, false);
    // Boxes spilled where the middle-west shelf collapsed and along the aisles
    for (const [n, [dc, dr, a]] of ([
        [-9.2, -1.1, .45], [-7.5, .8, -.35], [-5.8, -.4, 1.1], [-10.4, 1.4, .2], [-6.6, 1.6, -.6],
        [4.2, -4.2, .3], [6.8, 4.1, -.4], [1.6, -1.5, .85],
    ] as const).entries()) {
        const s = at(...rel(dc, dr)), own = frame(s, a);
        plan.add(n % 2 ? "#c9b897" : "#c5a06b", s, 160, closed([own(-105, -84), own(105, -84), own(105, 84), own(-105, 84)]));
        plan.add(n % 2 ? "#b09e7b" : "#ae8850", s, 160, n % 2 ? closed([own(-18, -84), own(18, -84), own(18, 84), own(-18, 84)]) : (path) => addLine(path, [own(-80, 60), own(80, -60)]), n % 2 ? 0 : 22);
    }
    // The shelves from above: two long tiers with steel uprights and crates on them
    for (const [sc, sr] of shelves) {
        const l = sc - 5, r = sc + 5;
        top.boxes(HULL.light, [l + .42, sr - 1.55, r - .42, sr + 1.55]);
        top.boxes(HULL.deep, [l + .5, sr - 1.45, r - .5, sr - .08], [l + .5, sr + .08, r - .5, sr + 1.45]);
        for (const [n, v] of [sr - 1.32, sr + .22].entries()) for (let col = l + .62, k = 0; col < r - 1.25; k++) {
            const w = .65 + .45 * hash(Math.round(col * 10), sr + n, 1112);
            if (hash(k, sr * 2 + n + l, 1113) > .22) crate(top, Math.floor(hash(k, sr * 2 + n + l, 1114) * 3), col, v, w, 1.05, true);
            col += w + .1;
        }
        for (let col = l + .42; col <= r - .4; col += (r - l - .84) / 5) top.boxes(HULL.light, [col - .05, sr - 1.55, col + .05, sr + 1.55]);
    }
    const [x, y] = at(mc, mr);
    return {
        x, y, reach: 12500,
        covers: inBoxes(at, [
            [mc - 17, mr - 16, mc + 17, mr - 12], [mc - 17, mr + 12, mc + 17, mr + 16],
            [mc - 17, mr - 4.7, mc + 17, mr - 3.3], [mc - 17, mr + 3.3, mc + 17, mr + 4.7],
            [mc - 11.5, mr - 2.2, mc - 4.8, mr + 2.4], [mc - .8, mr - 12.2, mc + .8, mr + 12.2],
        ]),
        paint: (ctx, area) => plan.paint(ctx, area), paintTop: (ctx, area) => top.paint(ctx, area),
    };
}

// The sewer

const RUST = "#b46e52", PIPE = { base: "#7ea09c", light: "#9ab8b2", dark: "#65857f" }, CAST = { light: "#a3b09b", mid: "#94a28c", dark: "#6f7e6b" };

/** A pipe on the floor that bends at right angles, with a flange every now and then and at its ends. */
function pipe(plan: Plan, points: readonly Spot[], width: number): void {
    const flange = (spot: Spot, a: number): void => {
        const own = frame(plan.at(...spot), a), h = width / 2 + 20;
        plan.add(PIPE.light, own(0, 0), h * 1.2, closed([own(-19, -h), own(19, -h), own(19, h), own(-19, h)]));
    };
    for (let i = 1; i < points.length; i++) plan.line(PIPE.base, width, points[i - 1], points[i]);
    for (let i = 1; i < points.length; i++) {
        const [p, q] = [points[i - 1], points[i]], length = Math.hypot(q[0] - p[0], q[1] - p[1]), a = Math.atan2(q[1] - p[1], q[0] - p[0]), n = Math.max(1, Math.round(length / 1.6)), rim = width / CELL * .9;
        for (let k = 0; k <= n; k++) {
            const d = rim + (length - 2 * rim) * k / n;
            flange([p[0] + (q[0] - p[0]) * d / length, p[1] + (q[1] - p[1]) * d / length], a);
        }
        // Between the first two flanges: which way it runs
        const d = (rim + (length - 2 * rim) * .5 / n) / length, own = frame(plan.at(p[0] + (q[0] - p[0]) * d, p[1] + (q[1] - p[1]) * d), a);
        plan.add(PIPE.dark, own(0, 0), 60, closed([own(-34, -20), own(4, -20), own(34, 0), own(4, 20), own(-34, 20), own(-6, 0)]));
    }
}
/** The hand wheel of a valve. */
function valve(plan: Plan, middle: Spot, r: number, turn = 0): void {
    const spot = plan.at(...middle), [x, y] = spot;
    plan.boxes(PIPE.dark, [middle[0] - r / CELL * .62, middle[1] - r / CELL * .62, middle[0] + r / CELL * .62, middle[1] + r / CELL * .62]);
    plan.ring(RUST, middle, r, r * .26);
    plan.add(RUST, spot, r, (path) => { for (let k = 0; k < 3; k++) addLine(path, [[x + r * Math.cos(turn + k * PI2 / 6), y + r * Math.sin(turn + k * PI2 / 6)], [x - r * Math.cos(turn + k * PI2 / 6), y - r * Math.sin(turn + k * PI2 / 6)]]); }, r * .17);
    plan.disc("#cc8f72", middle, r * .24);
}
/** A round pump on its foundation. */
function pump(plan: Plan, middle: Spot, r: number, turn: number): void {
    const spot = plan.at(...middle), [x, y] = spot, half = r / CELL * 1.28;
    plan.boxes(CAST.dark, [middle[0] - half, middle[1] - half, middle[0] + half, middle[1] + half]);
    plan.boxes(CAST.light, [middle[0] - half + .05, middle[1] - half + .05, middle[0] + half - .05, middle[1] + half - .05]);
    plan.add(CAST.dark, spot, r * 2, (path) => { for (const u of [-1, 1]) for (const v of [-1, 1]) addEllipse(path, x + u * r * 1.05, y + v * r * 1.05, 20, 20); });
    plan.disc(PIPE.base, middle, r);
    plan.add(PIPE.dark, spot, r, (path) => { for (let k = 0; k < 14; k++) addEllipse(path, x + r * .89 * Math.cos(k * PI2 / 14), y + r * .89 * Math.sin(k * PI2 / 14), 15, 15); });
    plan.disc(PIPE.light, middle, r * .78);
    plan.disc(PIPE.dark, middle, r * .7);
    plan.add(PIPE.base, spot, r, (path) => {
        for (let k = 0; k < 7; k++) {
            const own = frame(spot, turn + k * PI2 / 7);
            path.moveTo(...own(r * .14, 0));
            path.quadraticCurveTo(...own(r * .42, -r * .24), ...own(r * .66, -r * .02));
            path.quadraticCurveTo(...own(r * .44, r * .02), ...own(r * .16, r * .12));
            path.closePath();
        }
    });
    plan.disc(PIPE.light, middle, r * .2);
}
/** A dial with its needle. */
function gauge(plan: Plan, middle: Spot, turn: number): void {
    const [x, y] = plan.at(...middle);
    plan.disc(PIPE.dark, middle, 62).disc("#dfe6d6", middle, 48);
    plan.add(RUST, [x, y], 50, (path) => addLine(path, [[x, y], [x + 34 * Math.cos(turn), y + 34 * Math.sin(turn)]]), 9);
}

/** Six pumps around the central basin and the pipes that feed it. */
function pumpStation(center: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at);
    // Find the exact water basin bounds near Pump Station from map.tiles
    const [cc, cr] = map.toPlan(...center);
    let wl = Infinity, wt = Infinity, wr = -Infinity, wb = -Infinity;
    for (let r = Math.max(0, Math.floor(cr - 14)); r < Math.min(map.tiles.length, Math.ceil(cr + 18)); r++) {
        const line = map.tiles[r];
        for (let c = Math.max(0, Math.floor(cc - 12)); c < Math.min(line.length, Math.ceil(cc + 28)); c++) {
            if (line[c] !== "~") continue;
            if (c < wl) wl = c;
            if (c + 1 > wr) wr = c + 1;
            if (r < wt) wt = r;
            if (r + 1 > wb) wb = r + 1;
        }
    }
    if (!Number.isFinite(wl)) [wl, wt, wr, wb] = [64, 112, 88, 124];
    const [mc, mr] = [(wl + wr) / 2, (wt + wb) / 2];
    // Yellow safety dashes around the basin rim
    for (const [l, t, r, b] of [
        [wl - .85, wt - .85, wr + .85, wt - .75], [wl - .85, wb + .75, wr + .85, wb + .85],
        [wl - .85, wt - .75, wl - .75, wb + .75], [wr + .75, wt - .75, wr + .85, wb + .75],
    ]) {
        const wide = r - l > 1;
        for (let k = 0, n = wide ? 24 : 12, step = (wide ? r - l : b - t) / n; k < n; k++) {
            if (hash(k, l + t, 1120) > .1) plan.boxes("#c6b25f", wide ? [l + k * step + .12, t, l + (k + 1) * step - .12, b] : [l, t + k * step + .12, r, t + (k + 1) * step - .12]);
        }
    }
    // Six pumps around the basin (leaving text #7 at [mc, wb+4] clear)
    const pumps: Spot[] = [
        [wl + 7.5, wt - 4.4], [wr - 1.5, wt - 4.4], [wl - 5.2, mr],
        [wr + 4.5, mr - .5], [wl + 1.5, wb + 4], [wr - .5, wb + 4],
    ];
    const lines: Spot[][] = [
        [[wl + 8.5, wt - 4.4], [wl + 11.5, wt - 4.4], [wl + 11.5, wt + .05]],
        [[wr - 2.5, wt - 4.4], [wr - 5.5, wt - 4.4], [wr - 5.5, wt + .05]],
        [[wl - 4.2, mr], [wl + .05, mr]],
        [[wr + 3.5, mr - .5], [wr - .05, mr - .5]],
        [[wl + 2.5, wb + 4], [wl + 5.5, wb + 4], [wl + 5.5, wb - .05]],
        [[wr - 1.5, wb + 4], [wr - 4.5, wb + 4], [wr - 4.5, wb - .05]],
    ];
    for (const line of lines) pipe(plan, line, 128);
    // Thinner cross-pipes linking the side pumps
    pipe(plan, [[wl - 5.2, mr + 1.1], [wl - 5.2, wb + 4], [wl + .5, wb + 4]], 68);
    pipe(plan, [[wr + 4.5, mr - 1.6], [wr + 4.5, wt - 4.4], [wr - .5, wt - 4.4]], 68);
    for (const [k, pos] of pumps.entries()) pump(plan, pos, k % 2 ? 370 : 410, k);
    valve(plan, [wl + 10.2, wt - 4.4], 105, .2);
    valve(plan, [wr - 4.2, wt - 4.4], 105, .5);
    valve(plan, [wl - 2.2, mr], 105, .1);
    valve(plan, [wr + 2, mr - .5], 105, .4);
    valve(plan, [wl + 4.2, wb + 4], 105, .7);
    valve(plan, [wr - 3.2, wb + 4], 105, .3);
    gauge(plan, [wl + 11.5, wt - 1.1], -2.2);
    gauge(plan, [wr - 4.5, wb + 1.1], -.9);
    gauge(plan, [wl + 5.5, wb + 1.1], -1.8);
    // Over the rim, and what comes out of the six mouths
    const mouths = [
        [wl + 11.5, wt + .05, Math.PI / 2], [wr - 5.5, wt + .05, Math.PI / 2],
        [wl + .05, mr, 0], [wr - .05, mr - .5, Math.PI],
        [wl + 5.5, wb - .05, -Math.PI / 2], [wr - 4.5, wb - .05, -Math.PI / 2],
    ] as const;
    for (const [n, [col, row, a]] of mouths.entries()) {
        const own = frame(at(col, row), a);
        over.add("#9c9857", own(190, 0), 360, (path) => {
            path.moveTo(...own(60, -52));
            path.quadraticCurveTo(...own(230, -76), ...own(360, -130));
            path.quadraticCurveTo(...own(435, 0), ...own(360, 130));
            path.quadraticCurveTo(...own(230, 76), ...own(60, 52));
            path.closePath();
        });
        over.add("#77743a", own(190, 0), 360, (path) => { for (const v of [-1, 0, 1]) addLine(path, [own(140 + 20 * hash(n, v, 1121), v * 26), own(315 - 30 * Math.abs(v), v * 62)]); }, 9);
        over.add(PIPE.base, own(0, 0), 150, closed([own(-64, -64), own(90, -64), own(90, 64), own(-64, 64)]));
        over.add(PIPE.light, own(90, 0), 110, closed([own(66, -86), own(108, -86), own(108, 86), own(66, 86)]));
    }
    const [x, y] = at(mc, mr);
    return {
        x, y, reach: 13500,
        covers: inBoxes(at, [
            [wl - 6.6, wt - 5.6, wr + 5.8, wt - 3], [wl - 6.6, wb + 2.6, wr + 1.2, wb + 5.4],
            [wl - 6.6, wt - 3, wl + .6, wb + 2.6], [wr - .6, wt - 3, wr + 5.8, wb + 2.6],
            [wl - 1, wt - 1, wr + 1, wb + 1],
        ]),
        paint: (ctx, area) => plan.paint(ctx, area), paintOver: (ctx, area) => over.paint(ctx, area),
    };
}

/** Where broken machines and hulls ended up: four piled scrap bins around a dismantling turntable. */
function scrapyard(center: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at);
    const heaps = freeWalls(center[0], center[1], 18 * CELL, map, 5 * CELL).map((d) => map.toPlan(d.x, d.y));
    const cols = heaps.map((h) => h[0]), rows = heaps.map((h) => h[1]);
    const [mc, mr] = heaps.length ? [(Math.min(...cols) + Math.max(...cols)) / 2, (Math.min(...rows) + Math.max(...rows)) / 2] : [85.5, 156];
    const rel = (dc: number, dr: number): Spot => [mc + dc, mr + dr];
    // Painted sorting lanes and west entry threshold
    painted(plan, map, PAINT, 26, rel(-14, 0), rel(-3.5, 0), .8, .5, 41);
    painted(plan, map, PAINT, 26, rel(3.5, 0), rel(13.5, 0), .8, .5, 42);
    for (const [dr, seed] of [[-11.2, 43], [11.2, 44]] as const) painted(plan, map, CHALK, 22, rel(-12.5, dr), rel(12.5, dr), 1, .25, seed);
    hazard(plan, [mc - 15.2, mr - 3.8, mc - 14.8, mr + 3.8]);
    // Short crane rails feeding the dismantling turntable from north and south
    rails(plan, mc, mr - 12.2, mr - 3.4);
    rails(plan, mc, mr + 3.4, mr + 12.2);
    // Central dismantling turntable with bolted ring and rusted center
    const [tx, ty] = at(mc, mr);
    plan.disc(IRON.deep, [mc, mr], 1320);
    plan.arch(IRON.light, [mc, mr], 1160, 1290, parts(20, .02));
    plan.disc(IRON.dark, [mc, mr], 1120);
    plan.ring(PAINT, [mc, mr], 1030, 34);
    plan.add(IRON.mid, [tx, ty], 1120, (path) => {
        for (let k = 0; k < 16; k++) addEllipse(path, tx + 920 * Math.cos(k * PI2 / 16), ty + 920 * Math.sin(k * PI2 / 16), 18, 18);
    });
    plan.disc(IRON.mid, [mc, mr], 480).disc(RUST, [mc, mr], 320).disc(IRON.deep, [mc, mr], 170);
    for (const [dc, dr, first, second] of [[-3.1, -2.5, .6, 2.3], [3.1, 2.5, -2.5, -.8]] as const) robotArm(plan, rel(dc, dr), first, second, 1.05);
    // Hazard borders around each scrap pile
    for (const [hc, hr] of heaps) hazardFrame(plan, [hc - 3.4, hr - 2.4, hc + 3.4, hr + 2.4]);
    // Scattered discarded cogs and bent steel plates on the floor
    for (const [dc, dr, r, teeth, turn, color] of [
        [-11.5, -9.8, 250, 14, .1, IRON.mid], [-10.2, -10.8, 165, 10, .3, RUST],
        [11.5, 9.6, 260, 14, .2, IRON.mid], [12.4, -9.5, 220, 12, .15, "#b3bec9"],
        [-11.8, 9.8, 210, 11, .4, RUST], [4.5, -1.6, 175, 10, .2, IRON.mid],
    ] as const) {
        const s = at(...rel(dc, dr));
        plan.add(color, s, r, cog(s, r, teeth, turn));
        plan.ring("#9aa6b4", rel(dc, dr), r * .5, r * .13);
        plan.disc("#9aa6b4", rel(dc, dr), r * .2);
    }
    for (const [n, [dc, dr, w, h, a]] of ([
        [-8.8, .9, 170, 95, .35], [8.5, -1.1, 185, 105, -.28], [10.6, .8, 140, 88, .75],
        [-3.5, -10.2, 165, 90, -.15], [3.8, 10.2, 175, 96, .22],
    ] as const).entries()) {
        const s = at(...rel(dc, dr)), own = frame(s, a);
        plan.add(n % 2 ? RUST : "#8d9aa8", s, 210, closed([own(-w, -h), own(w, -h), own(w, h), own(-w, h)]));
        plan.add(IRON.deep, s, 210, (path) => { for (const u of [-.7, .7]) for (const v of [-.6, .6]) addEllipse(path, ...own(u * w, v * h), 11, 11); });
    }
    // The four scrap-heap wall blocks from above: dark steel bins full of tilted plates, cogs and rusted beams
    for (const [n, [hc, hr]] of heaps.entries()) {
        top.boxes(HULL.light, [hc - 2.6, hr - 1.6, hc + 2.6, hr + 1.6]);
        top.boxes(HULL.deep, [hc - 2.45, hr - 1.45, hc + 2.45, hr + 1.45]);
        for (let k = 0; k < 7; k++) {
            const pc = hc - 1.85 + 3.7 * hash(n, k, 1140), pr = hr - .95 + 1.9 * hash(n, k, 1141);
            const s = at(pc, pr), a = hash(n, k, 1142) * PI2, own = frame(s, a);
            const w = 130 + 110 * hash(n, k, 1143), h = 65 + 65 * hash(n, k, 1144);
            const tone = k % 3 === 0 ? RUST : k % 3 === 1 ? HULL.mid : HULL.light;
            top.add(tone, s, w + 40, closed([own(-w, -h), own(w, -h), own(w, h), own(-w, h)]));
        }
        const cs = at(hc + (n % 2 ? .9 : -.9), hr + (n < 2 ? .3 : -.3));
        top.add(HULL.light, cs, 240, cog(cs, 230, 12, n * .4));
        top.disc(HULL.deep, [hc + (n % 2 ? .9 : -.9), hr + (n < 2 ? .3 : -.3)], 70);
    }
    return {
        x: tx, y: ty, reach: 11000,
        covers: (px, py, reach) => Math.hypot(px - tx, py - ty) < 1380 + reach || inBoxes(at, [
            [mc - 1, mr - 12.6, mc + 1, mr + 12.6],
            ...heaps.map(([hc, hr]): Box => [hc - 3.6, hr - 2.6, hc + 3.6, hr + 2.6]),
        ])(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area), paintTop: (ctx, area) => top.paint(ctx, area),
    };
}

/** The door of a vault, let into the floor: bolts all around, a wheel in the middle. The way it is shut has kept something in. */
function vault(at: At, map: ZoneMap): Landmark {
    const { boss } = map, plan = new Plan(at), top = new Plan(at), [x, y] = [boss.x, boss.y], middle = map.toPlan(x, y), [mc, mr] = middle, R = boss.radius;
    const TONE = { pit: "#8894a3", ring: "#a6b2bf", door: "#97a3b1", bolt: "#b1bcc7", line: "#7f8b9a" }, BRASS = "#ab9361";
    // The ways that lead up to it: west lane (below the NW pillar) and north gate
    for (const [n, dr] of [-8.2, -4.4].entries()) painted(plan, map, PAINT, 26, [mc - 19.5, mr + dr], [mc - 8, mr + dr], .8, .3, 11 + n);
    for (const [n, dc] of [-1.2, 5.2].entries()) painted(plan, map, PAINT, 26, [mc + dc, mr - 17.5], [mc + dc, mr - 7.5], .8, .3, 13 + n);
    chevrons(plan, [mc - 14.5, mr - 6.3], 0, 330);
    chevrons(plan, [mc + 2, mr - 12.5], Math.PI / 2, 330);
    // Corner generator pillars: hazard frames on the floor and vented steel tops
    const pillars = freeWalls(x, y, 22 * CELL, map, 3 * CELL).map((d) => ({ spot: map.toPlan(d.x, d.y), r: d.r / CELL }));
    for (const [k, { spot: [pc, pr], r }] of pillars.entries()) {
        hazardFrame(plan, [pc - r - .45, pr - r - .45, pc + r + .45, pr + r + .45]);
        top.boxes(HULL.mid, [pc - r + .35, pr - r + .35, pc + r - .35, pr + r - .35]);
        fan(top, [pc, pr], (r - .55) * CELL, .2 + k * .7);
        lights(top, pc - r + .55, pr + r - .62, 5, 20 + k);
    }
    // A sunk ring, the frame with its marks, the door
    plan.disc(TONE.pit, middle, R * 1.02);
    plan.arch(TONE.ring, middle, R * .9, R, parts(24, .012));
    plan.arch("#bdb386", middle, R * .935, R * .965, parts(96, PI2 / 192));
    plan.add(TONE.door, [x, y], R, cog([x, y], R * .87, 24));
    plan.ring(TONE.line, middle, R * .68, 26);
    plan.add(TONE.line, [x, y], R, (path) => { for (let k = 0; k < 48; k++) addEllipse(path, x + R * .71 * Math.cos((k + .5) * PI2 / 48), y + R * .71 * Math.sin((k + .5) * PI2 / 48), 15, 15); });
    // The bolts that lock it
    for (let k = 0; k < 12; k++) {
        const own = frame([x, y], (k + .5) * PI2 / 12), from = R * .38, to = R * .8;
        plan.add(TONE.line, own((from + to) / 2, 0), (to - from) / 2 + 150, closed([own(from, -128), own(to + 26, -128), own(to + 26, 128), own(from, 128)]));
        plan.add(TONE.bolt, own((from + to) / 2, 0), (to - from) / 2 + 150, closed([own(from, -102), own(to - 40, -102), own(to, -62), own(to, 62), own(to - 40, 102), own(from, 102)]));
        plan.add(TONE.door, own((from + to) / 2, 0), (to - from) / 2 + 150, (path) => {
            for (const u of [.52, .6]) closed([own(R * u, -102), own(R * u + 26, -102), own(R * u + 26, 102), own(R * u, 102)])(path);
        });
    }
    plan.disc(TONE.line, middle, R * .43);
    plan.disc(TONE.ring, middle, R * .415);
    plan.disc(TONE.door, middle, R * .33);
    plan.add(TONE.line, [x, y], R * .5, (path) => { for (let k = 0; k < 24; k++) addEllipse(path, x + R * .372 * Math.cos(k * PI2 / 24), y + R * .372 * Math.sin(k * PI2 / 24), 18, 18); });
    // The wheel, of brass: red is for the warnings of the Boss
    plan.ring(BRASS, middle, 420, 62);
    plan.add(BRASS, [x, y], 640, (path) => {
        for (let k = 0; k < 6; k++) {
            const a = k * PI2 / 6 + PI2 / 12;
            addLine(path, [[x + 130 * Math.cos(a), y + 130 * Math.sin(a)], [x + 590 * Math.cos(a), y + 590 * Math.sin(a)]]);
        }
    }, 44);
    plan.disc(BRASS, middle, 165);
    plan.disc(TONE.door, middle, 92);
    // Rows of slots along the north and south walls let the air in
    for (const dr of [-17.2, 17.2]) for (let dc = -17.5; dc < 17; dc += 3.5) {
        if (dr < 0 && dc > -3.5 && dc < 7) continue;
        for (let k = 0; k < 5; k++) plan.boxes(TONE.line, [mc + dc + k * .22, mr + dr - .4, mc + dc + k * .22 + .1, mr + dr + .4]);
    }
    const ways = inBoxes(at, [
        [mc - 20, mr - 8.8, mc - 8, mr - 3.8], [mc - 1.8, mr - 18, mc + 5.8, mr - 7.5],
        [mc - 18, mr - 17.8, mc + 18, mr - 16.6], [mc - 18, mr + 16.6, mc + 18, mr + 17.8],
        ...pillars.map(({ spot: [pc, pr], r }): Box => [pc - r - .6, pr - r - .6, pc + r + .6, pr + r + .6]),
    ]);
    return {
        x, y, reach: 14000,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < R * 1.03 + reach || ways(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area), paintTop: (ctx, area) => top.paint(ctx, area),
    };
}

/** Everything along the streets: the paved middle of the avenue, lamps, painted lanes, rails and sewer gutters. */
export function ruinsStreets(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), used: Box[] = [], free = onGround(map);
    // The central avenue (x = 58..70, center 64, y = 34..104)
    for (let row = 34.4; row < 103.6; row += 1.5) {
        const end = Math.min(103.6, row + 1.52);
        plan.boxes("#c1b592", [62.5, row, 65.5, end]).boxes("#b3a682", [62.42, row, 62.52, end], [65.48, row, 65.58, end]);
    }
    for (let row = 34.4, k = 0; row < 103.2; row += .55, k++) for (const side of [0, 1]) {
        const shift = side ? .27 : 0;
        if (hash(k, side, 1130) < .09) continue;
        plan.boxes(hash(k, side, 1131) < .3 ? "#d3c8a9" : "#dcd2b7", [62.58 + side * 1.44, row + shift + .02, 63.96 + side * 1.44, Math.min(103.6, row + shift + .5)]);
    }
    used.push([62.4, 34.4, 65.6, 103.6]);
    rose(plan, [64, 60], 820, 1);
    rose(plan, [64, 80], 680, 2);
    for (let row = 36, k = 0; row <= 95; row += 5.5, k++) for (const col of [60.2, 67.8]) {
        if ((row > 49 && row < 67) || !free(at(col, row), 190)) continue;
        used.push(lamp(plan, [col, row], k * 2 + col, hash(k, col, 1132) < .38));
    }
    // West courtyard pillars (desert pocket) and relic side streets
    for (const [n, d] of freeWalls(...at(21, 20), 12 * CELL, map, 3 * CELL).entries()) {
        const spot = map.toPlan(d.x, d.y), r = d.r / CELL;
        plinth(plan, spot, r + .45);
        columnTop(top, spot, n === 0, r * .92);
        used.push([spot[0] - r - .5, spot[1] - r - .5, spot[0] + r + .5, spot[1] + r + .5]);
    }
    for (const [n, [col, row]] of ([[15.5, 11.5], [39.5, 17.5], [53.5, 62.5], [30.5, 80.5], [60.5, 42], [68, 72], [60, 82]] as const).entries()) {
        brickHeap(plan, map, [col, row], 640, 24, 30 + n);
    }
    fallenColumn(plan, [50.2, 57.2], .14, 6, 41);
    fallenColumn(plan, [25.5, 89.2], 1.52, 5, 42);
    fallenColumn(plan, [37.5, 21.2], -.16, 5, 43);
    used.push([49.4, 56.2, 53.8, 58.6], [24.6, 88.4, 26.6, 92.6], [36.8, 20.2, 41, 22.2]);
    for (const [n, [col, row]] of ([[51, 56.5], [55, 63.5], [24.5, 81], [31.5, 89], [36, 16.5], [44, 21.5]] as const).entries()) {
        if (free(at(col, row), 130)) used.push(lamp(plan, [col, row], 70 + n, n % 3 === 0));
    }

    // Factory streets: north connector, cross street, east street, and east outer street
    for (const [from, to, seed] of [[82, 89.5, 18], [94.5, 102, 19]] as const) painted(plan, map, PAINT, 30, [from, 19], [to, 19], .9, .6, seed);
    for (const side of [-2.4, 2.4]) painted(plan, map, CHALK, 22, [82, 19 + side], [102, 19 + side], 1, .22, 20 + side);
    painted(plan, map, PAINT, 30, [71.5, 60], [161, 60], .9, .6, 21);
    for (const side of [-3.1, 3.1]) painted(plan, map, CHALK, 22, [71.5, 60 + side], [161, 60 + side], 1, .22, 22 + side);
    for (const [from, to, seed] of [[48, 81, 23], [87, 129, 24], [135, 160, 25]] as const) painted(plan, map, PAINT, 30, [163.5, from], [163.5, to], .9, .6, seed);
    painted(plan, map, PAINT, 30, [138, 163], [161, 163], .9, .6, 26);
    painted(plan, map, PAINT, 30, [123, .6], [123, 11], .9, .6, 29);
    for (const col of [120.9, 125.1]) painted(plan, map, CHALK, 22, [col, .4], [col, 11], 1, .22, 30 + col);
    for (const [col, seed] of [[101.2, 27], [106.8, 28]] as const) painted(plan, map, CHALK, 22, [col, 23], [col, 95], 1, .22, seed);
    for (const [col, row, a] of [
        [85.5, 17.7, 0], [98, 20.3, Math.PI], [77, 58.5, 0], [85, 61.5, Math.PI],
        [124, 58.5, 0], [142, 61.5, Math.PI], [165, 72, Math.PI / 2], [150, 164.6, Math.PI],
    ] as const) arrow(plan, [col, row], a, 260, CHALK);
    number(plan, 1, [83.5, 17.8], 300, CHALK);
    number(plan, 2, [73.5, 58.5], 300, CHALK);
    number(plan, 3, [165, 68], 300, CHALK);
    // Rails along East Street between Assembly Hall and Barrel Store (split around checkpoint [104, 52])
    rails(plan, 104.5, 43, 49.5);
    rails(plan, 104.5, 54.5, 86.5);
    used.push([103.9, 42.8, 105.1, 49.7], [103.9, 54.3, 105.1, 86.7]);

    // Thresholds where two districts meet
    for (const [l, t, r, b] of [
        [81, 15.2, 81.5, 22.8], [70.5, 55.2, 71, 64.8], [109.5, 122.2, 110, 129.8],
    ] as const) {
        plan.boxes(IRON.light, [l, t, r, b]);
        hazard(plan, [l + .1, t, r - .1, b]);
        used.push([l, t, r, b]);
    }
    for (const [l, t, r, b] of [[128.2, 115.5, 135.8, 116], [161.2, 130.5, 166.8, 131]] as const) {
        plan.boxes(IRON.light, [l, t, r, b]);
        hazard(plan, [l, t + .1, r, b - .1]);
        used.push([l, t, r, b]);
    }
    // Concrete steps where Central Avenue meets the sewer
    for (let k = 0; k < 3; k++) {
        if (!k) plan.boxes(CAST.dark, [58.2, 103.8, 69.8, 104.7]);
        plan.boxes(k % 2 ? CAST.mid : CAST.light, [58.2, 103.8 + k * .3, 69.8, 103.8 + k * .3 + .27]);
    }
    used.push([58.2, 103.8, 69.8, 104.7]);

    // Grated sewer gutters and pipes along the sewer passages
    for (let row = 137; row < 155 - .05; row += .7) {
        const end = Math.min(155, row + .7);
        plan.boxes(CAST.light, [59.62, row, 60.38, Math.min(155, end + .02)]);
        for (let v = row + .06; v < end - .08; v += .16) plan.boxes("#56654f", [59.7, v, 60.3, v + .09]);
    }
    used.push([59.5, 137, 60.5, 155]);
    pipe(plan, [[56.4, 137.2], [57.3, 137.2], [57.3, 155.2], [56.4, 155.2]], 84);
    pipe(plan, [[63.6, 154.5], [62.7, 154.5], [62.7, 137.2], [63.6, 137.2]], 84);
    valve(plan, [57.3, 145], 84, .3);
    valve(plan, [62.7, 148], 84, .1);
    pipe(plan, [[47.5, 108.2], [53.5, 108.2]], 78);
    pipe(plan, [[53.5, 113.8], [47.5, 113.8]], 78);
    valve(plan, [50.5, 108.2], 80, .2);
    pipe(plan, [[99, 123.2], [108.5, 123.2]], 78);
    pipe(plan, [[108.5, 128.8], [99, 128.8]], 78);
    valve(plan, [104, 128.8], 80, .5);
    used.push([56.8, 137, 57.8, 155.4], [62.2, 137, 63.2, 155], [47.5, 107.7, 53.5, 114.3], [99, 122.7, 108.5, 129.3]);

    const inBox = inBoxes(at, used), roses = [at(64, 60), at(64, 80)];
    return {
        x: 0, y: 0, reach: map.width,
        covers: (x, y, reach) => inBox(x, y, reach) || roses.some(([rx, ry]) => Math.hypot(rx - x, ry - y) < 840 + reach),
        paint: (ctx: CanvasRenderingContext2D, area: WorldRect) => plan.paint(ctx, area),
        paintTop: (ctx, area) => top.paint(ctx, area),
    };
}

/** By the names of the spawn areas. */
export const RUINS_LANDMARKS: LandmarkMakers = {
    "Plaza": (_, at, map) => plaza(at, map),
    "Old Pit": (middle, at, map) => arena(middle, at, map),
    "Temple": (middle, at, map) => temple(middle, at, map),
    "Sanctum": (middle, at, map) => sanctum(middle, at, map),
    "Assembly Hall": (middle, at, map) => assemblyHall(middle, at, map),
    "Barrel Store": (middle, at, map) => barrelStore(middle, at, map),
    "Pump Station": (middle, at, map) => pumpStation(middle, at, map),
    "Scrapyard": (middle, at, map) => scrapyard(middle, at, map),
    "Boss Arena": (_, at, map) => vault(at, map),
};

// What lies about in the streets and halls

const quad = (own: (u: number, v: number) => Spot, l: number, t: number, r: number, b: number) => closed([own(l, t), own(r, t), own(r, b), own(l, b)]);

/** A column of the Ruins that fell over. */
export const ruinColumn: Prop = {
    w: 760, h: 300,
    draw: (plan, spot, angle, random) => fallenColumn(plan, inCells(plan, frame(spot, angle)(-430, 0)), angle, 4, seedOf(random), 74),
};
/** A star in the old paving. */
export const pavingStar: Prop = {
    w: 330, h: 330, often: .8,
    draw: (plan, spot, _, random) => rose(plan, inCells(plan, spot), 270 + 50 * random(0), seedOf(random)),
};
/** Blocks that fell out of a wall. */
export const looseBlocks = (edge: string, pale: string, light: string): Prop => ({
    w: 230, h: 150, wall: true, often: 1.2,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 4 + 2 * random(40); k++) {
            const at0 = frame(spot, angle)(340 * (random(k) - .5), 200 * (random(k + 10) - .5)), own = frame(at0, angle + 1.1 * (random(k + 20) - .5)), w = 30 + 34 * random(k + 30);
            plan.add(edge, at0, 90, quad(own, -w - 5, -32, w + 5, 34));
            plan.add(k % 2 ? pale : light, at0, 90, quad(own, -w, -27, w, 27));
        }
    },
});
/** A lamp that was knocked over. */
const knockedLamp: Prop = {
    w: 600, h: 600, often: .5,
    draw(plan, spot, _, random) {
        lamp(plan, inCells(plan, spot), seedOf(random), true);
    },
};
/** Grass in the joints of the paving. */
export const jointGrass: Prop = {
    w: 170, h: 120, often: 1.1,
    draw(plan, spot, angle, random) {
        plan.add("#a89c6c", spot, 220, (path) => {
            const own = frame(spot, angle);
            addLine(path, [own(-160, 0), own(150, 6)]);
            addLine(path, [own(20, 0), own(24, 100)]);
        }, 12);
        for (const [n, color] of ["#8c9a50", "#a3ae62"].entries()) plan.add(color, spot, 230, (path) => {
            for (let k = 0; k < 7; k++) addBlade(path, ...frame(spot, angle)(-140 + 44 * k, 6), angle - Math.PI / 2 + 2.4 * (random(k + 9 * n) - .5), 44 + 36 * random(k + 20), 10, 12 * (random(k + 30) - .5));
        });
    },
};

/** A bay marked out on the floor, its corners and its number. */
const markedBay: Prop = {
    w: 560, h: 420, square: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), color = random(0) < .6 ? PAINT : CHALK;
        plan.add(color, spot, 700, (path) => {
            for (const u of [-1, 1]) for (const v of [-1, 1]) {
                if (random(5 + u + 2 * v) < .18) continue;
                addLine(path, [own(u * 530, v * 250), own(u * 530, v * 390), own(u * 350, v * 390)]);
            }
        }, 26);
        number(plan, 1 + Math.floor(9 * random(1)), inCells(plan, own(-330, 210)), 170, color);
    },
};
/** A strip of warning paint, worn through in places. */
const wornStripes: Prop = {
    w: 520, h: 60, square: true, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), from = -480 + 200 * random(0), to = 480 - 200 * random(1);
        plan.add(PAINT, spot, 520, quad(own, from, -46, to, 46));
        plan.add(IRON.dark, spot, 520, (path) => {
            for (let u = from + 20, k = 0; u < to - 190; u += 180, k++) if (random(k + 3) > .12) closed([own(u, -46), own(u + 88, -46), own(u + 180, 46), own(u + 92, 46)])(path);
        });
    },
};
/** Pallets somebody set down, with and without a load. */
const setDown: Prop = {
    w: 560, h: 260, square: true, wall: true, often: 1.1,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 2 + Math.floor(1.6 * random(0)); k++) {
            const [col, row] = inCells(plan, frame(spot, angle)(-370 + 490 * k, 36 * (random(k + 1) - .5)));
            pallet(plan, col - .45, row - .37, Math.floor(3 * random(k + 5)));
        }
    },
};
/** A length of belt that was never built in. */
const spareBelt: Prop = {
    w: 1060, h: 260, square: true, wall: true, often: .8,
    draw(plan, spot, angle) {
        const [col, row] = inCells(plan, spot), down = Math.abs(Math.sin(angle)) > .5;
        belt(plan, down ? col : row, (down ? row : col) - 2, (down ? row : col) + 2, down);
    },
};
/** An arm that was taken off its line. */
const spareArm: Prop = {
    w: 440, h: 440, often: .7,
    draw(plan, spot, angle, random) {
        robotArm(plan, inCells(plan, frame(spot, angle)(-170, 0)), angle + .5 * (random(0) - .5), angle + 1.9 * (random(1) - .5), .66);
    },
};
/** Cable that leads from nowhere to nowhere. */
const floorCable: Prop = {
    w: 880, h: 220,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), line = Array.from({ length: 9 }, (_, i): Spot => own(-820 + 205 * i, 300 * (random(i) - .5)));
        plan.add(IRON.deep, spot, 900, (path) => addCurve(path, line), 30);
        plan.add(IRON.dark, spot, 900, (path) => addCurve(path, line), 12);
        for (const [end, next] of [[line[0], line[1]], [line[8], line[7]]] as const) {
            const plug = frame(end, Math.atan2(end[1] - next[1], end[0] - next[0]));
            plan.add(ORANGE, end, 90, quad(plug, -20, -27, 46, 27));
            plan.add(IRON.light, end, 90, (path) => { for (const v of [-13, 13]) quad(plug, 46, v - 5, 72, v + 5)(path); });
        }
    },
};
/** Cog wheels off a machine. */
const looseCogs: Prop = {
    w: 260, h: 190,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (const [k, [u, v, r]] of ([[-110, 10, 112], [84, -62, 76], [120, 86, 54]] as const).entries()) {
            const middle = own(u + 30 * (random(k) - .5), v), [x, y] = middle;
            plan.add(k === 1 ? "#a98a63" : IRON.dark, middle, r + 4, cog(middle, r, 8 + k, random(k + 3) * 6));
            plan.add(k === 1 ? "#c5a277" : IRON.light, middle, r, (path) => addEllipse(path, x, y, r * .62, r * .62));
            plan.add(IRON.deep, middle, r, (path) => addEllipse(path, x, y, r * .22, r * .22));
        }
    },
};
/** Oil below a machine that is gone. */
const oilStain: Prop = {
    w: 330, h: 230, often: .9,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), seed = 620 + Math.floor(60 * random(0));
        const loop = (share: number): { x: number; y: number }[] => blob(0, 0, 230, seed).map(({ x, y }) => {
            const [px, py] = own(1.2 * share * x, .8 * share * y);
            return { x: px, y: py };
        });
        plan.add("#8391a0", spot, 360, (path) => addLoop(path, loop(1)));
        plan.add("#76848f", spot, 300, (path) => addLoop(path, loop(.66)));
        for (const [u, v, r] of [[250, 130, 26], [-270, -110, 20], [290, 60, 14]] as const) plan.add("#8391a0", own(u, v), r, (path) => addEllipse(path, ...own(u, v), r, r * .8, angle));
        plan.add("#95a3b0", spot, 250, (path) => addCurve(path, [own(-90, -44), own(-10, -72), own(90, -40)]), 11);
    },
};
/** A grating in the floor. */
export const floorGrate = (rim: string, hole: string, bar: string): Prop => ({
    w: 150, h: 110, square: true, often: .55,
    draw(plan, spot, angle) {
        const own = frame(spot, angle);
        plan.add(rim, spot, 190, quad(own, -138, -94, 138, 94));
        plan.add(hole, spot, 170, quad(own, -116, -72, 116, 72));
        plan.add(bar, spot, 170, (path) => { for (let k = -3; k <= 3; k++) addLine(path, [own(k * 32, -72), own(k * 32, 72)]); }, 11);
    },
});
/** Plates from the wall of a hall. */
const loosePlates: Prop = {
    w: 210, h: 140, wall: true,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 3; k++) {
            const at0 = frame(spot, angle)(-90 + 86 * k, 70 * (random(k) - .5)), own = frame(at0, angle + .9 * (random(k + 4) - .5)), w = 84 - 10 * k, h = 52;
            plan.add(IRON.deep, at0, 110, quad(own, -w - 5, -h - 5, w + 5, h + 5));
            plan.add(k % 2 ? IRON.mid : IRON.light, at0, 110, quad(own, -w, -h, w, h));
            plan.add(IRON.deep, at0, 110, (path) => { for (const u of [-1, 1]) for (const v of [-1, 1]) addEllipse(path, ...own(u * (w - 14), v * (h - 14)), 6, 6); });
        }
    },
};

/** Nuts that rolled off. */
export const looseNuts = (edge: string, face: string): Prop => ({
    w: 150, h: 110,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 5; k++) {
            const middle = frame(spot, angle)(250 * (random(k) - .5), 170 * (random(k + 9) - .5)), r = 18 + 10 * random(k + 18), turn = 2 * random(k + 27);
            plan.add(edge, middle, 40, (path) => addPolygon(path, ...middle, 6, turn, r + 6));
            plan.add(face, middle, 40, (path) => addPolygon(path, ...middle, 6, turn, r));
            plan.add(edge, middle, 20, (path) => addEllipse(path, ...middle, r * .42, r * .42));
        }
    },
});
/** Somebody kept count here, in chalk. */
const tally: Prop = {
    w: 150, h: 80, square: true, often: .8,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), n = 3 + Math.floor(2 * random(0));
        plan.add(CHALK, spot, 170, (path) => {
            for (let k = 0; k < n; k++) addLine(path, [own(-100 + 46 * k, -62 + 12 * random(k + 1)), own(-94 + 46 * k, 58 - 12 * random(k + 7))]);
            if (n > 3) addLine(path, [own(-128, 40), own(66, -34)]);
        }, 12);
    },
};

/** A pipe that was cut, with a valve on it. */
const cutPipe: Prop = {
    w: 930, h: 160, square: true, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), at0 = (u: number, v: number): Spot => inCells(plan, own(u, v));
        plan.add("#6f8f63", own(850, 30), 130, (path) => addLoop(path, blob(...own(850, 30), 86, 640)));
        pipe(plan, [at0(-850, 0), at0(820, 0)], 76);
        valve(plan, at0(-300 + 600 * random(0), 0), 84, random(1) * 3);
    },
};
/** Slime that came up through the joints. */
const slime: Prop = {
    w: 360, h: 250, often: 1.1,
    draw(plan, spot, angle, random) {
        const seed = 660 + Math.floor(60 * random(0)), own = frame(spot, angle);
        plan.add("#8fa35d", own(-60, 0), 330, (path) => addLoop(path, blob(...own(-60, 0), 200, seed)));
        plan.add("#8fa35d", own(190, 40), 190, (path) => addLoop(path, blob(...own(190, 40), 110, seed + 1)));
        plan.add("#a5b64e", own(-70, -10), 230, (path) => addLoop(path, blob(...own(-70, -10), 122, seed + 2)));
        plan.add("#b9c766", spot, 300, (path) => { for (let k = 0; k < 7; k++) addEllipse(path, ...own(400 * (random(k + 1) - .55), 220 * (random(k + 11) - .5)), 10 + 10 * random(k + 21), 10 + 8 * random(k + 21)); });
    },
};
/** A pump that was taken out. */
const sparePump: Prop = {
    w: 260, h: 260, square: true, often: .5,
    draw: (plan, spot, angle, random) => pump(plan, inCells(plan, spot), 150, random(0) * 6),
};

const RELIC = [ruinColumn, pavingStar, knockedLamp, looseBlocks(STONE.deep, STONE.pale, STONE.light), jointGrass, potsherds, missingSlab("#aba07c", "#9a8f6c")];
const FACTORY = [markedBay, floorCable, spareBelt, setDown, spareArm, oilStain, looseCogs, wornStripes, loosePlates, floorGrate("#8a97a6", "#5b6672", "#9fadba"), looseNuts(IRON.deep, IRON.light), tally];
/** What lies about, by the ground. */
export const ruinsDress = dressing("ruins", {
    relic: RELIC,
    "Plaza": RELIC,
    "Assembly Hall": FACTORY,
    factory: FACTORY,
    sewer: [cutPipe, slime, sparePump, looseBlocks("#5f7566", "#8b9a80", "#7d8f78"), floorGrate("#65857f", "#4b5f4c", "#7ea09c"), looseNuts("#5b7068", "#8ba79f"), missingSlab("#6c7c69", "#5f6e5d")],
    desert: [smallDunes, lostCart, SANDSTONE, potsherds],
    fort: [looseBlocks("#585169", "#a39cb5", "#958ea7"), loosePlates, floorCable, setDown],
}, { relic: .9, "Plaza": 1.5, "Assembly Hall": 1.6, sewer: .9 });
