import { hash } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { addEllipse, addLine, addLoop, addPolygon, type WorldRect } from "./groundShapes";
import { blob, CELL, closed, frame, inBoxes, onGround, parts, PI2, Plan, type At, type Box, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";

// The Ruins (#103) are built, not grown: their places are drawn with straight lines and circles on the grid of the map.
// Places are given in cells, sizes in units. What a column or a machine looks like is painted on top of its wall, so that
// everything one can run into keeps the dark line of a wall, and nothing else has one.

// Relics

const STONE = { pale: "#dfd5ba", light: "#d6caab", mid: "#c5b894", dark: "#b3a580", deep: "#a19370" };
const CLAY = "#bd8a68", SLATE = "#8c9d9b", OCHRE = "#cda45c";

/** A column from above: a drum with its flutes, a little smaller than the wall below it. */
function columnTop(top: Plan, middle: Spot, broken: boolean): void {
    const spot = top.at(...middle), [x, y] = spot;
    top.add("#a8946f", spot, 430, (path) => {
        for (let k = 0; k < 48; k++) {
            const a = k * PI2 / 48, r = k % 2 ? 428 : 396;
            if (k) path.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
            else path.moveTo(x + r, y);
        }
        path.closePath();
    });
    top.disc("#b8a57f", middle, 330);
    if (broken) {
        // Only its core is still standing
        const n = Math.round(x + y);
        top.add("#957f5d", spot, 330, (path) => addPolygon(path, x, y, 9, hash(n, 1, 1001) * PI2, (i) => 190 + 90 * hash(n, i, 1002)));
        top.add("#7f6a4b", spot, 330, (path) => {
            for (let k = 0; k < 3; k++) {
                const a = hash(n, k, 1003) * PI2;
                addLine(path, [[x + 130 * Math.cos(a), y + 130 * Math.sin(a)], [x + 230 * Math.cos(a + .3), y + 230 * Math.sin(a + .3)], [x + 325 * Math.cos(a + .1), y + 325 * Math.sin(a + .1)]]);
            }
        }, 11);
    } else {
        top.ring("#a8946f", middle, 235, 16);
        top.boxes("#957f5d", [middle[0] - .12, middle[1] - .12, middle[0] + .12, middle[1] + .12]);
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
    const plan = new Plan(at), top = new Plan(at), middle: Spot = [48.5, 11.5], [x, y] = at(...middle);
    const pillars: Spot[] = [[43, 8], [53, 8], [43, 15], [53, 15]];
    for (const [n, pillar] of pillars.entries()) {
        plinth(plan, pillar);
        columnTop(top, pillar, n === 1 || n === 2);
    }
    // Rings of paving around the fountain
    plan.disc(STONE.dark, middle, 1130);
    plan.arch(STONE.pale, middle, 985, 1118, parts(36, .018).filter((_, k) => hash(k, 1, 1050) > .1 && k % 2 === 0));
    plan.arch(STONE.light, middle, 985, 1118, parts(36, .018).filter((_, k) => hash(k, 1, 1050) > .1 && k % 2 === 1));
    plan.disc(STONE.light, middle, 970);
    for (const [color, odd] of [[CLAY, 0], [SLATE, 1]] as const) for (let k = odd; k < 40; k += 2) {
        if (hash(k, 2, 1050) < .16) continue;
        const a = k * PI2 / 40, d = PI2 / 40, tip = (b: number, r: number): Spot => [x + r * Math.cos(b), y + r * Math.sin(b)];
        plan.add(color, tip(a, 860), 120, closed(odd ? [tip(a - d * .9, 940), tip(a + d * .9, 940), tip(a, 800)] : [tip(a - d * .9, 800), tip(a + d * .9, 800), tip(a, 940)]));
    }
    // The basin has eight sides, each of two stones. Two of them lie outside
    const corner = (k: number, r: number): Spot => [x + r * Math.cos((k + .5) * PI2 / 8), y + r * Math.sin((k + .5) * PI2 / 8)];
    const between = (p: Spot, q: Spot, t: number): Spot => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    const octagon = (r: number): Spot[] => Array.from({ length: 8 }, (_, k) => corner(k, r));
    plan.add(STONE.dark, [x, y], 690, closed(octagon(690)));
    plan.add("#a3b8b0", [x, y], 560, closed(octagon(545)));
    // Waves in its mosaic
    for (const [r, color] of [[470, "#b6c8bf"], [370, "#8fa8a3"], [270, "#b6c8bf"]] as const) plan.add(color, [x, y], r + 40, (path) => {
        for (let k = 0; k < 24; k++) {
            const a = k * PI2 / 24, b = a + PI2 / 24, m = (a + b) / 2;
            if (hash(k, r, 1051) < .2) continue;
            path.moveTo(x + r * Math.cos(a), y + r * Math.sin(a));
            path.quadraticCurveTo(x + (r + 46) * Math.cos(m), y + (r + 46) * Math.sin(m), x + r * Math.cos(b), y + r * Math.sin(b));
        }
    }, 15);
    const lost = new Set([2, 9, 10]);
    for (let n = 0; n < 16; n++) {
        const k = n >> 1, half = n & 1, inner = [corner(k, 560), corner(k + 1, 560)] as const, outer = [corner(k, 674), corner(k + 1, 674)] as const, from = half ? .508 : .012, to = half ? .988 : .492;
        if (!lost.has(n)) plan.add(n % 3 ? STONE.pale : "#e8dfc8", between(outer[0], outer[1], (from + to) / 2), 260, closed([between(outer[0], outer[1], from), between(outer[0], outer[1], to), between(inner[0], inner[1], to), between(inner[0], inner[1], from)]));
    }
    for (const [col, row, angle] of [[46, 13.6, .5], [47.05, 14.15, 2.2], [47.7, 8.55, .15]] as const) {
        const own = frame(at(col, row), angle);
        plan.add(STONE.pale, at(col, row), 150, closed([own(-118, -52), own(118, -56), own(96, 52), own(-104, 56)]));
    }
    // The statue on the way to the avenue: its feet are all that stands
    const base: Spot = [48, 15.9], stone = frame(at(...base), 0);
    plan.boxes(STONE.dark, [47.1, 15, 48.9, 16.8]);
    plan.boxes(STONE.light, [47.18, 15.08, 48.82, 16.72]);
    plan.boxes(STONE.mid, [47.42, 15.32, 48.58, 16.48]);
    plan.boxes("#e8dfc8", [47.48, 15.38, 48.52, 16.42]);
    for (const side of [-1, 1]) plan.add(STONE.deep, at(...base), 250, (path) => {
        const place = frame(stone(side * 105, 10), side * .2);
        path.moveTo(...place(-52, 100));
        path.bezierCurveTo(...place(-60, 170), ...place(60, 170), ...place(52, 100));
        path.bezierCurveTo(...place(44, 20), ...place(76, -60), ...place(58, -130));
        path.bezierCurveTo(...place(40, -190), ...place(-50, -190), ...place(-62, -120));
        path.bezierCurveTo(...place(-72, -50), ...place(-44, 20), ...place(-52, 100));
    });
    fallenColumn(plan, [44.3, 11], 1.95, 6, 4);
    fallenColumn(plan, [52.2, 12.5], -.42, 5, 7);
    brickHeap(plan, map, [54.6, 6.6], 520, 16, 1);
    brickHeap(plan, map, [41.4, 17], 480, 14, 2);
    const lamps = [[45.6, 6.2], [51.4, 6.2], [45.6, 17.1], [50.4, 17.1]].map(([col, row], n) => lamp(plan, [col, row], 60 + n, n === 1));
    const inBox = inBoxes(at, [...lamps, ...pillars.map(([c, r]): Box => [c - 1.4, r - 1.4, c + 1.4, r + 1.4]), [47, 14.9, 49, 16.9], [43.2, 10.6, 44.8, 14], [51.8, 10.8, 54.9, 12.9]]);
    return {
        x: at(48, 0)[0], y: at(48, 11.5)[1], reach: 4800,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < 1150 + reach || inBox(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area), paintTop: (ctx, area) => top.paint(ctx, area),
    };
}

/** A round arena: sand in the middle, four rows of seats around it, gates to both streets. */
function arena(at: At): Landmark {
    const plan = new Plan(at), top = new Plan(at), middle: Spot = [15, 25], [x, y] = at(...middle), SANDY = "#dccc9c", RAKED = "#cdbc8a", INNER = 3080;
    const angle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
    /** How far a direction is from the nearer gate, sideways, at a distance from the middle. */
    const beside = (a: number, r: number): number => Math.min(...[0, Math.PI / 2].map((gate) => (Math.abs(angle(a - gate)) < 1.4 ? r * Math.abs(Math.sin(a - gate)) : Infinity)));
    plan.disc("#b9ab87", middle, 4660);
    // Rows of seats, cut by stairs
    const STAIRS = 12, turn = Math.PI / 12;
    for (let row = 0; row < 4; row++) {
        const from = INNER + 170 + row * 345, to = from + 318, seats = 60 + row * 6;
        for (const [n, [a, b]] of parts(seats, .006, turn).entries()) {
            const m = (a + b) / 2, stair = Math.abs(((m - turn) / PI2 * STAIRS + .5) % 1 - .5) * PI2 / STAIRS * from;
            if (beside(m, from) < 1560 || stair < 175 || hash(row, n, 1060) < .055) continue;
            plan.arch(row % 2 ? hash(row, n, 1061) < .3 ? "#cdc09c" : "#d3c7a5" : hash(row, n, 1061) < .3 ? "#d9ceb0" : "#dfd5ba", middle, from, to, [[a, b]]);
        }
    }
    for (let k = 0; k < STAIRS; k++) {
        const a = turn + k * PI2 / STAIRS;
        if (beside(a, INNER) < 1560) continue;
        for (let step = 0; step < 12; step++) {
            const r = INNER + 190 + step * 115;
            plan.arch(step % 2 ? STONE.light : STONE.mid, middle, r, r + 96, [[a - 150 / r, a + 150 / r]]);
        }
    }
    // The wall between the seats and the sand, broken in two places
    plan.disc(SANDY, middle, INNER);
    plan.arch("#a6986f", middle, INNER, INNER + 128, parts(72, .008).filter(([a, b], k) => beside((a + b) / 2, INNER) > 1500 && ![33, 34, 52].includes(k)));
    for (const [n, [col, row, r]] of ([[8.6, 22.5, 520], [9, 29.9, 430], [18.5, 19.1, 480]] as const).entries()) plan.add(SANDY, at(col, row), r * 1.3, (path) => addLoop(path, blob(...at(col, row), r, 1064 + n)));
    plan.boxes(SANDY, [20.2, 22.15, 24.5, 27.85], [12.15, 30.2, 17.85, 34.5]);
    // Raked in circles
    for (let k = 0; k < 46; k++) {
        const r = 1480 + 190 * (k % 8) + 50 * hash(k, 1, 1062), a = hash(k, 2, 1062) * PI2, wide = .16 + .3 * hash(k, 3, 1062);
        for (let i = 0; i < 3; i++) plan.add(RAKED, [x + r * Math.cos(a), y + r * Math.sin(a)], r * wide + 120, (path) => {
            const d = r + i * 42, from = a - wide * (1 - .15 * i), to = a + wide * (1 - .1 * ((i + k) % 3));
            path.moveTo(x + d * Math.cos(from), y + d * Math.sin(from));
            path.arc(x, y, d, from, to);
        }, 10);
    }
    // Where two of them used to begin
    for (const side of [-1, 1]) {
        plan.boxes(STONE.pale, [15 + side * 4.4 - .5, 24.1, 15 + side * 4.4 + .5, 25.9]);
        plan.boxes(CLAY, [15 + side * 4.4 - .4, 24.2, 15 + side * 4.4 + .4, 25.8]);
        plan.boxes(SANDY, [15 + side * 4.4 - .28, 24.32, 15 + side * 4.4 + .28, 25.68]);
    }
    // Gratings that closed the gates lie in front of them
    for (const [col, row, a] of [[22.1, 26.1, .34], [13.9, 32.2, 1.9]] as const) {
        const own = frame(at(col, row), a);
        plan.add("#8f866d", at(col, row), 620, (path) => {
            for (let k = -3; k <= 3; k++) addLine(path, [own(-430, k * 95), own(k % 2 ? 470 : 500, k * 95)]);
            for (let k = -2; k <= 2; k++) addLine(path, [own(k * 185, -310), own(k * 185, 310)]);
        }, 26);
    }
    // The stand in the middle and four chains that end in the sand
    plan.add(STONE.mid, [x, y], 1420, (path) => addPolygon(path, x, y, 8, Math.PI / 8, 1400));
    plan.add(STONE.pale, [x, y], 1400, (path) => addPolygon(path, x, y, 8, Math.PI / 8, 1360));
    plan.add(STONE.light, [x, y], 1300, (path) => addPolygon(path, x, y, 8, Math.PI / 8, 1225));
    for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + k * Math.PI / 2 + .24 * (hash(k, 1, 1063) - .5);
        for (let i = 0; i < 13; i++) {
            const r = 1120 + i * 74, bend = a + .1 * Math.sin(i * .4 + k * 2), next = a + .1 * Math.sin((i + 1) * .4 + k * 2), spot: Spot = [x + r * Math.cos(bend), y + r * Math.sin(bend)];
            const along = Math.atan2((r + 74) * Math.sin(next) - r * Math.sin(bend), (r + 74) * Math.cos(next) - r * Math.cos(bend));
            if (i === 12) plan.add("#7f775f", spot, 90, (path) => addEllipse(path, spot[0], spot[1], 66, 66), 24);
            else plan.add(i % 2 ? "#8f866d" : "#7f775f", spot, 60, (path) => addEllipse(path, spot[0], spot[1], 50, i % 2 ? 9 : 26, along), 15);
        }
    }
    for (const [r, color] of [[720, "#a8946f"], [610, "#b8a57f"], [420, "#a8946f"], [360, "#c5b38d"]] as const) top.add(color, [x, y], r, (path) => addPolygon(path, x, y, 8, Math.PI / 8, r));
    top.add("#957f5d", [x, y], 360, (path) => {
        // Two crossed blades
        for (const a of [Math.PI / 4, 3 * Math.PI / 4]) {
            const own = frame([x, y], a);
            closed([own(-250, -20), own(170, -20), own(255, 0), own(170, 20), own(-250, 20)])(path);
            closed([own(-160, -75), own(-128, -75), own(-128, 75), own(-160, 75)])(path);
        }
    });
    return {
        x, y, reach: 4700, covers: (px, py, reach) => Math.hypot(px - x, py - y) < 4660 + reach,
        paint: (ctx, area) => plan.paint(ctx, area), paintTop: (ctx, area) => top.paint(ctx, area),
    };
}

/** Six columns along a nave with a sun in its floor and an altar at its end. */
function temple(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), sun: Spot = [16.5, 66], [x, y] = at(...sun);
    const columns = [11, 16, 22].flatMap((col): Spot[] => [[col, 62], [col, 70]]);
    // The steps on which the columns stand
    for (const row of [62, 70]) {
        plan.boxes(STONE.mid, [7.6, row - 1.72, 25.9, row + 1.72]);
        plan.boxes(STONE.light, [7.7, row - 1.62, 25.8, row + 1.62]);
        for (let col = 7.7; col < 25.7; col += 1.5) plan.boxes(STONE.mid, [col + 1.5, row - 1.62, col + 1.52, row + 1.62]);
    }
    // The nave: square tiles in two tones
    plan.boxes("#cfc3a4", [7.7, 63.72, 25.8, 68.28]);
    for (let row = 0; row < 6; row++) for (let col = 0; col < 24; col++) {
        const l = 7.8 + col * .75, t = 63.75 + row * .75;
        if ((row + col) % 2 && l > 11 && hash(col, row, 1070) > .06) plan.boxes("#dcd2b6", [l, t, l + .75, t + .75]);
    }
    // A band with hooks along both sides
    for (const [row, side] of [[63.86, 1], [68.14, -1]] as const) {
        plan.boxes(STONE.pale, [7.7, Math.min(row - side * .14, row + side * .65), 25.8, Math.max(row - side * .14, row + side * .65)]);
        for (let k = 0; k < 36; k++) {
            if (hash(k, side, 1071) < .12) continue;
            const l = 7.75 + k * .5, hook = ([u, v]: Spot): Spot => [l + u * .5, row + side * (.44 - .4 * v)];
            plan.line(CLAY, 22, ...([[0, 0], [0, 1], [.76, 1], [.76, .36], [.38, .36], [.38, .62]] as const).map(hook), );
            plan.line(CLAY, 22, hook([0, 0]), hook([1, 0]));
        }
    }
    // The sun
    const ray = (a: number, r: number): Spot => [x + r * Math.cos(a), y + r * Math.sin(a)];
    plan.disc(STONE.mid, sun, 930);
    plan.arch(SLATE, sun, 800, 910, parts(48, .035).filter((_, k) => hash(k, 1, 1072) > .13));
    plan.disc("#e6dcc3", sun, 780);
    for (let k = 0; k < 16; k++) {
        const a = k * PI2 / 16, long = k % 2 ? 560 : 730;
        if (hash(k, 2, 1072) < .1) continue;
        plan.add(k % 2 ? CLAY : OCHRE, [x, y], 740, closed([ray(a - .15, 380), ray(a, long), ray(a + .15, 380)]));
    }
    plan.arch(OCHRE, sun, 240, 345, parts(16, .05).filter((_, k) => k !== 5));
    plan.disc(CLAY, sun, 210);
    plan.disc(OCHRE, sun, 120);
    // The altar on three steps, with a bowl in which something still glows
    for (const [n, color] of ["#c2b591", "#d2c7a7", "#e6dcc3"].entries()) plan.boxes(color, [7.75 + .3 * n, 64.75 + .3 * n - .15, 10.7 - .3 * n, 67.25 - .3 * n + .15]);
    plan.boxes(STONE.deep, [8.95, 65.5, 9.5, 66.5]);
    plan.boxes("#c2b591", [9.01, 65.56, 9.44, 66.44]);
    const bowl = at(9.225, 66);
    plan.disc("#8b7e5e", [9.225, 66], 78);
    plan.disc("#6f6449", [9.225, 66], 60);
    plan.add("#d9924e", bowl, 60, (path) => addPolygon(path, ...bowl, 10, .3, (i) => (i % 2 ? 20 : 48)));
    plan.add("#f0c97a", bowl, 60, (path) => addPolygon(path, ...bowl, 8, 0, (i) => (i % 2 ? 9 : 22)));
    for (const row of [64.95, 67.05]) {
        plan.disc(STONE.dark, [8.2, row], 42);
        plan.disc("#e9dca4", [8.2, row], 24);
    }
    for (const [n, column] of columns.entries()) {
        plinth(plan, column, 1.3);
        columnTop(top, column, n === 3 || n === 4);
    }
    fallenColumn(plan, [18.9, 60.6], .35, 7, 12);
    fallenColumn(plan, [12.9, 72.1], .22, 6, 15);
    // Steps at the three doors
    plan.boxes(STONE.mid, [12.05, 57.05, 17.95, 57.91], [26.09, 62.05, 26.95, 66.95], [8.05, 74.09, 13.95, 74.95]);
    for (let k = 0; k < 3; k++) {
        const color = k % 2 ? STONE.light : STONE.pale;
        plan.boxes(color, [12.05, 57.05 + .3 * k, 17.95, 57.31 + .3 * k], [26.69 - .3 * k, 62.05, 26.95 - .3 * k, 66.95], [8.05, 74.69 - .3 * k, 13.95, 74.95 - .3 * k]);
    }
    brickHeap(plan, map, [25.4, 73.4], 560, 18, 21);
    brickHeap(plan, map, [7.4, 58.4], 480, 14, 22);
    return {
        x: at(16.5, 66)[0], y: at(16.5, 66)[1], reach: 7000,
        covers: inBoxes(at, [[7.6, 60.2, 25.9, 71.8], [12, 57, 18, 57.9], [26.1, 62, 27, 67], [8, 74, 14, 75], [18.4, 60, 22.6, 62.6], [12.4, 71.5, 16.8, 73.6]]),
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
function assemblyHall(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at);
    // Painted ground: the ways of the workers and a frame around each machine
    for (const [col, seed] of [[68.2, 1], [89.4, 2]] as const) painted(plan, map, CHALK, 22, [col, 10], [col, 31], 1, .25, seed);
    for (const [row, seed] of [[12.1, 3], [31.1, 4]] as const) painted(plan, map, CHALK, 22, [67, row], [90.4, row], 1, .25, seed);
    hazardFrame(plan, [69.3, 13.3, 80.7, 18.7]);
    hazardFrame(plan, [77.3, 22.4, 87.7, 27.6]);
    hazardFrame(plan, [68.4, 23.4, 75.6, 26.6]);
    hazardFrame(plan, [84.4, 12.5, 87.6, 19.5]);
    belt(plan, 82.6, 9.35, 20.04, true);
    belt(plan, 20.5, 66.35, 90.65);
    belt(plan, 29.4, 66.35, 76.6);
    // What the belts carried
    const part = (color: string, [col, row]: Spot, r: number, teeth: number): void => {
        plan.add(color, at(col, row), r, cog(at(col, row), r, teeth, col));
        plan.disc(IRON.dark, [col, row], r * .34);
    };
    part("#a9b5c1", [69.6, 20.5], 118, 9);
    part("#c3a375", [73.4, 20.5], 104, 8);
    part("#a9b5c1", [82.6, 12.6], 118, 9);
    part("#c3a375", [71.6, 29.4], 112, 9);
    for (const [col, row, w, h, a] of [[76.9, 20.5, 150, 96, .1], [86, 20.5, 170, 100, -.12], [82.6, 16.7, 100, 150, .08], [68.4, 29.4, 150, 96, -.06], [88.8, 20.45, 130, 100, .2]] as const) {
        const own = frame(at(col, row), a);
        plan.add("#b7c1cb", at(col, row), 200, closed([own(-w, -h), own(w, -h), own(w, h), own(-w, h)]));
        plan.add(IRON.mid, at(col, row), 200, (path) => {
            for (const u of [-.72, .72]) for (const v of [-.62, .62]) addEllipse(path, ...own(u * w, v * h), 11, 11);
            closed([own(-w * .4, -h * .3), own(w * .4, -h * .3), own(w * .4, h * .3), own(-w * .4, h * .3)])(path);
        });
    }
    for (const [col, row, first, second, size] of [
        [71.4, 19.55, .25, 2.2, 1], [75.3, 19.55, 2.6, .5, 1], [79.2, 19.55, .3, 1.9, 1], [84.4, 21.5, 2.9, -1.2, 1], [87.4, 21.45, -.35, -2.4, 1], [73.2, 21.45, -2.8, -.5, 1],
        [81.6, 11.2, 1.3, -.7, .95], [83.6, 14.9, -1.9, 2.4, .95], [73.4, 28.4, 2.7, .9, 1], [70, 30.4, -.4, -2.2, 1],
    ] as const) robotArm(plan, [col, row], first, second, size);
    number(plan, 3, [67.4, 24.6], 420);
    arrow(plan, [67.4, 26.2], 0, 210);
    // Cog wheels nobody came for
    for (const [col, row, r, teeth, turn, color] of [[89.7, 29.6, 250, 14, .1, IRON.mid], [88.6, 30.4, 170, 10, .3, "#b3bec9"], [67.5, 10.4, 230, 13, 0, IRON.mid], [89.9, 10.2, 200, 12, .2, "#b3bec9"]] as const) {
        plan.add(color, at(col, row), r, cog(at(col, row), r, teeth, turn));
        plan.ring("#9aa6b4", [col, row], r * .52, r * .14);
        plan.disc("#9aa6b4", [col, row], r * .2);
    }

    // The machines from above. The press with three fans
    top.boxes(HULL.mid, [71.9, 14.3, 78.1, 17.7]);
    top.boxes(HULL.dark, [71.9, 14.62, 78.1, 14.68], [71.9, 17.32, 78.1, 17.38]);
    for (const [k, col] of [73, 75, 77].entries()) fan(top, [col, 16], 440, .3 + k);
    top.line(HULL.light, 60, [70.7, 16], [71.9, 16]).line(HULL.light, 60, [78.1, 16], [79.3, 16]);
    lights(top, 72.1, 14.4, 6, 1);
    lights(top, 76.6, 17.5, 6, 2);
    // The gear box
    top.boxes(HULL.mid, [79.9, 23.3, 85.1, 26.7]);
    for (const [col, row, r, teeth, turn] of [[81.3, 25, 610, 18, 0], [83.55, 24.55, 480, 14, .12], [84.35, 26.05, 250, 9, .2]] as const) {
        top.add(HULL.light, at(col, row), r, cog(at(col, row), r, teeth, turn));
        top.ring(HULL.dark, [col, row], r * .56, r * .12);
        top.disc(HULL.dark, [col, row], r * .16);
    }
    top.boxes(HULL.dark, [78.7, 24.3, 79.6, 24.5], [78.7, 24.7, 79.6, 24.9], [78.7, 25.1, 79.6, 25.3], [78.7, 25.5, 79.6, 25.7]);
    lights(top, 85.4, 24.95, 4, 3);
    // The desk
    top.boxes(HULL.mid, [69.7, 24.35, 74.3, 25.65]);
    top.boxes(HULL.deep, [70, 24.5, 71.3, 25.1], [71.5, 24.5, 72.8, 25.1]);
    top.line("#7fb59a", 14, [70.1, 24.9], [70.4, 24.7], [70.65, 24.95], [70.9, 24.65], [71.2, 24.8]);
    top.boxes("#7fb59a", [71.65, 24.85, 71.8, 25.02], [71.9, 24.72, 72.05, 25.02], [72.15, 24.62, 72.3, 25.02], [72.4, 24.78, 72.55, 25.02]);
    for (let k = 0; k < 3; k++) lights(top, 70.05 + 1.45 * k, 25.3, 5, 4 + k);
    top.disc(HULL.light, [73.6, 24.8], 100).disc(HULL.dark, [73.6, 24.8], 62);
    // Three boilers
    for (const row of [14.1, 16, 17.9]) {
        top.disc(HULL.light, [86, row], 330).disc(HULL.mid, [86, row], 272).disc(HULL.dark, [86, row], 70);
        top.add(HULL.dark, at(86, row), 330, (path) => { for (let k = 0; k < 10; k++) addEllipse(path, at(86, row)[0] + 300 * Math.cos(k * PI2 / 10), at(86, row)[1] + 300 * Math.sin(k * PI2 / 10), 12, 12); });
    }
    return {
        x: at(78.5, 20.5)[0], y: at(78.5, 20.5)[1], reach: 8700,
        covers: inBoxes(at, [[69, 13, 81, 19], [77, 22, 88, 28], [68, 23, 76, 27], [84, 12, 88, 20], [66, 19.1, 91, 21.9], [66, 28, 77, 30.8], [81.2, 9, 84, 21], [66.8, 24, 68, 26.6], [88, 29, 90.4, 31], [67, 9.8, 68.1, 11], [89.3, 9.6, 90.5, 10.8]]),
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
function barrelStore(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at);
    // Between the shelves
    painted(plan, map, PAINT, 24, [63.6, 61], [76.8, 61], .7, .5, 5);
    painted(plan, map, PAINT, 24, [78.8, 61], [90.6, 61], .7, .5, 6);
    painted(plan, map, CHALK, 22, [63.4, 57.25], [90.7, 57.25], 1, .2, 7);
    painted(plan, map, CHALK, 22, [63.4, 64.75], [90.7, 64.75], 1, .2, 8);
    for (const [col, row, angle] of [[66.2, 61, Math.PI], [89, 61, 0], [65.2, 59.2, Math.PI / 2], [89.4, 62.8, -Math.PI / 2]] as const) arrow(plan, [col, row], angle, 230);
    let count = 0;
    /** Bays of two cells, open towards the middle of the hall. */
    const bays = (from: number, to: number, north: boolean): void => {
        const [back, front] = north ? [54.3, 56.8] : [67.7, 65.2], dir = north ? 1 : -1;
        for (let l = from; l < to - .1; l += 2.2, count++) {
            const r = l + 2.2;
            plan.line(PAINT, 24, [l, front], [l, back], [r, back], [r, front]);
            number(plan, count + 1, [l + 1.1, front - dir * .28], 190);
            const load = Math.floor(hash(count, 1, 1111) * 4), top0 = north ? back + .22 : back - .96;
            if (load < 3) pallet(plan, l + .14, top0, load);
            if (hash(count, 2, 1111) < .72) pallet(plan, l + 1.16, top0, Math.floor(hash(count, 3, 1111) * 3));
            if (hash(count, 4, 1111) < .3) pallet(plan, l + .3, top0 + dir * .84, 0);
        }
    };
    bays(63.35, 74, true);
    bays(81.1, 89.5, true);
    bays(63.35, 79, false);
    bays(88, 90.3, false);
    // Boxes that fell off the shelves
    for (const [n, [col, row, a]] of ([[72.3, 60.7, .5], [82.2, 57.8, -.4], [74.2, 64.6, 1.1], [85.6, 61.5, .25]] as const).entries()) {
        const own = frame(at(col, row), a);
        plan.add(n % 2 ? "#c9b897" : "#c5a06b", at(col, row), 150, closed([own(-95, -78), own(95, -78), own(95, 78), own(-95, 78)]));
        plan.add(n % 2 ? "#b09e7b" : "#ae8850", at(col, row), 150, n % 2 ? closed([own(-16, -78), own(16, -78), own(16, 78), own(-16, 78)]) : (path) => addLine(path, [own(-74, 56), own(74, -56)]), n % 2 ? 0 : 22);
    }
    // The shelves from above: two boards with uprights, and what still stands on them
    for (const [l, r] of [[68, 76], [79, 87]]) for (const row of [59, 63]) {
        top.boxes(HULL.light, [l + .42, row - .72, r - .42, row + .72]);
        top.boxes(HULL.deep, [l + .48, row - .66, r - .48, row - .05], [l + .48, row + .05, r - .48, row + .66]);
        for (const [n, v] of [row - .6, row + .11].entries()) for (let col = l + .56, k = 0; col < r - 1.1; k++) {
            const w = .46 + .34 * hash(Math.round(col * 10), row + n, 1112);
            if (hash(k, row * 2 + n + l, 1113) > .24) crate(top, Math.floor(hash(k, row * 2 + n + l, 1114) * 3), col, v, w, .49, true);
            col += w + .07;
        }
        for (let col = l + .42; col <= r - .4; col += (r - l - .84) / 4) top.boxes(HULL.light, [col - .04, row - .72, col + .04, row + .72]);
    }
    return {
        x: at(77, 61)[0], y: at(77, 61)[1], reach: 7900,
        covers: inBoxes(at, [[63, 54, 91, 57.4], [63, 64.6, 91, 68], [63, 60.4, 91, 61.6], [64.5, 58, 66, 60.4], [88.7, 61.6, 90.1, 63.7], [82, 57, 84, 58.4]]),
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

/** Four pumps around a basin and the pipes that feed it. */
function pumpStation(at: At): Landmark {
    const plan = new Plan(at), over = new Plan(at);
    // Where one should stay away from the edge
    for (const [l, t, r, b] of [[41.35, 61.35, 53.65, 61.43], [41.35, 66.57, 53.65, 66.65], [41.35, 61.43, 41.43, 66.57], [53.57, 61.43, 53.65, 66.57]]) {
        const wide = r - l > 1;
        for (let k = 0, n = wide ? 13 : 5, step = (wide ? r - l : b - t) / n; k < n; k++) if (hash(k, l + t, 1120) > .1) plan.boxes("#c6b25f", wide ? [l + k * step + .1, t, l + (k + 1) * step - .1, b] : [l, t + k * step + .1, r, t + (k + 1) * step - .1]);
    }
    const pumps = [[40.1, 59.1], [54.9, 59.1], [40.1, 69], [54.9, 69]] as const;
    const lines: Spot[][] = [
        [[41, 59.1], [44, 59.1], [44, 62.05]], [[54.9, 60], [54.9, 63], [52.95, 63]],
        [[40.1, 68.1], [40.1, 65], [42.05, 65]], [[54, 69], [51, 69], [51, 65.95]],
    ];
    for (const line of lines) pipe(plan, line, 118);
    // A thinner one from pump to pump
    pipe(plan, [[41, 69.4], [43.4, 69.4], [43.4, 71.1]], 64);
    pipe(plan, [[54.9, 58.2], [54.9, 56.9]], 64);
    for (const [k, middle] of pumps.entries()) pump(plan, middle, k % 3 ? 350 : 390, k);
    valve(plan, [43.15, 59.1], 100, .2);
    valve(plan, [54.9, 62.15], 100, .5);
    valve(plan, [40.1, 65.9], 100, .1);
    valve(plan, [51.85, 69], 100, .7);
    gauge(plan, [44, 61.2], -2.2);
    gauge(plan, [51, 66.85], -.9);
    // Over the rim, and what comes out of them
    const mouths = [[44, 62.05, Math.PI / 2], [52.95, 63, Math.PI], [42.05, 65, 0], [51, 65.95, -Math.PI / 2]] as const;
    for (const [n, [col, row, a]] of mouths.entries()) {
        const own = frame(at(col, row), a);
        over.add("#9c9857", own(170, 0), 330, (path) => {
            path.moveTo(...own(60, -46));
            path.quadraticCurveTo(...own(210, -70), ...own(330, -120));
            path.quadraticCurveTo(...own(400, 0), ...own(330, 120));
            path.quadraticCurveTo(...own(210, 70), ...own(60, 46));
            path.closePath();
        });
        over.add("#77743a", own(170, 0), 330, (path) => { for (const v of [-1, 0, 1]) addLine(path, [own(130 + 20 * hash(n, v, 1121), v * 24), own(290 - 30 * Math.abs(v), v * 58)]); }, 9);
        over.add(PIPE.base, own(0, 0), 140, closed([own(-60, -59), own(84, -59), own(84, 59), own(-60, 59)]));
        over.add(PIPE.light, own(84, 0), 100, closed([own(62, -79), own(100, -79), own(100, 79), own(62, 79)]));
    }
    return {
        x: at(47.5, 64)[0], y: at(47.5, 64)[1], reach: 6400,
        covers: inBoxes(at, [[38.9, 57.9, 44.7, 60.4], [43.5, 60, 44.5, 62], [53.6, 57, 56.2, 64], [38.9, 64.2, 41.8, 70.2], [50.2, 66.2, 56.2, 70.2], [41.2, 61.2, 53.8, 66.8], [41, 68.9, 44, 71]]),
        paint: (ctx, area) => plan.paint(ctx, area), paintOver: (ctx, area) => over.paint(ctx, area),
    };
}

/** The door of a vault, let into the floor: bolts all around, a wheel in the middle. The way it is shut has kept something in. */
function vault(at: At, map: ZoneMap): Landmark {
    const { boss } = map, plan = new Plan(at), [x, y] = [boss.x, boss.y], middle: Spot = [(x + map.width / 2) / CELL, (y + map.height / 2) / CELL], R = boss.radius;
    const TONE = { pit: "#8894a3", ring: "#a6b2bf", door: "#97a3b1", bolt: "#b1bcc7", line: "#7f8b9a" }, BRASS = "#ab9361";
    // The ways that lead up to it
    for (const [n, row] of [80.4, 85.6].entries()) painted(plan, map, PAINT, 26, [62.4, row], [70.6, row], .8, .3, 11 + n);
    for (const [n, col] of [80.4, 86.6].entries()) painted(plan, map, PAINT, 26, [col, 68.3], [col, n ? 78.6 : 77], .8, .3, 13 + n);
    chevrons(plan, [65, 83], 0, 330);
    chevrons(plan, [83.5, 76.3], Math.PI / 2, 330);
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
    // Rows of slots along the walls let the air in
    for (const row of [76.2, 90.8]) for (let col = 64; col < 90; col += 3.25) if (!(row < 77 && col > 78 && col < 88)) for (let k = 0; k < 5; k++) plan.boxes(TONE.line, [col + k * .22, row - .4, col + k * .22 + .1, row + .4]);
    const ways = inBoxes(at, [[62, 82, 68, 84], [82, 74, 85, 78.5], [62, 75.6, 91, 76.8], [62, 90.2, 91, 91.4]]);
    return {
        x: at(76.5, 81)[0], y: at(76.5, 81)[1], reach: 9000,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < R * 1.03 + reach || ways(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Everything along the streets: the paved middle of the avenue, lamps, painted lanes, rails and gutters. */
export function ruinsStreets(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), used: Box[] = [], free = onGround(map);
    // The avenue
    for (let row = 18.4; row < 48.7; row += 1.5) {
        const end = Math.min(48.7, row + 1.52);
        plan.boxes("#c1b592", [47, row, 49, end]).boxes("#b3a682", [46.92, row, 47.02, end], [48.98, row, 49.08, end]);
    }
    for (let row = 18.4, k = 0; row < 48.4; row += .5, k++) for (const side of [0, 1]) {
        const shift = side ? .25 : 0;
        if (hash(k, side, 1130) < .09) continue;
        plan.boxes(hash(k, side, 1131) < .3 ? "#d3c8a9" : "#dcd2b7", [47.05 + side * .97, row + shift + .02, 48 + side * .97, Math.min(48.7, row + shift + .48)]);
    }
    used.push([46.9, 18.4, 49.1, 48.7]);
    rose(plan, [48, 25], 660, 1);
    rose(plan, [48, 46], 660, 2);
    for (let row = 19.6, k = 0; row < 43; row += 3.6, k++) for (const col of [45.8, 50.2]) {
        if ((row > 21.5 && row < 28.5) || !free(at(col, row), 190)) continue;
        used.push(lamp(plan, [col, row], k * 2 + col, hash(k, col, 1132) < .4));
    }
    // House fronts that fell into the street, and columns between them
    for (const [n, [col, row]] of ([[28.6, 24.2], [38, 26.7], [49, 38], [46.5, 34], [26.8, 46.5], [36, 44.5], [14.4, 53]] as const).entries()) brickHeap(plan, map, [col, row], 640, 26, 30 + n);
    fallenColumn(plan, [31.5, 26.2], -.12, 6, 41);
    fallenColumn(plan, [20.8, 45.2], .18, 6, 42);
    fallenColumn(plan, [16.2, 37], 1.75, 6, 43);
    used.push([30.7, 25, 34.9, 27.2], [20, 44.3, 24.2, 47.4], [15.2, 36.2, 17.2, 40.4]);
    // Lamps along the other streets of the old town
    for (const [n, [col, row]] of ([[34.5, 22.6], [42, 27.4], [31, 48.4], [41.5, 43.6], [13.2, 41.2], [17.4, 50.8]] as const).entries()) if (free(at(col, row), 130)) used.push(lamp(plan, [col, row], 70 + n, n % 3 === 0));

    // The streets of the factory
    for (const [row, from, to, seed] of [[25, 52, 65.6, 21], [46, 52, 76.4, 22]] as const) {
        painted(plan, map, PAINT, 30, [from, row], [to, row], .9, .6, seed);
        for (const side of [-2.45, 2.45]) painted(plan, map, CHALK, 22, [from, row + side], [to, row + side], 1, .22, seed + side);
    }
    for (const [col, row, a] of [[55.6, 23.7, 0], [57.4, 26.3, Math.PI], [57.6, 44.7, 0], [60, 47.3, Math.PI], [71.5, 47.2, Math.PI]] as const) arrow(plan, [col, row], a, 260, CHALK);
    painted(plan, map, CHALK, 22, [82.4, 32.4], [82.4, 48.4], 1, .22, 26);
    number(plan, 1, [53.6, 24], 300, CHALK);
    number(plan, 2, [53.6, 45], 300, CHALK);
    rails(plan, 77.8, 28.5, 64.3);
    used.push([77.2, 28.2, 78.4, 64.6]);

    // Thresholds where two districts meet
    for (const [t, b] of [[22.1, 27.9], [43.1, 48.9]]) {
        plan.boxes(IRON.light, [51, t, 51.5, b]);
        hazard(plan, [51.1, t, 51.4, b]);
        used.push([51, t, 51.5, b]);
    }
    plan.boxes(IRON.light, [62, 80.1, 62.5, 85.9]);
    hazard(plan, [62.1, 80.1, 62.4, 85.9]);
    for (const [l, t, r, b, down] of [[45.1, 49, 50.9, 49.9, 1], [26.99, 62.1, 27.9, 66.9, 0], [8.1, 75, 13.9, 75.9, 1]] as const) for (let k = 0; k < 3; k++) {
        if (!k) plan.boxes(CAST.dark, [l, t, r, b]);
        plan.boxes(k % 2 ? CAST.mid : CAST.light, down ? [l, t + k * .3, r, t + k * .3 + .27] : [l + k * .3, t, l + k * .3 + .27, b]);
        used.push([l, t, r, b]);
    }

    // Gutters with gratings in the sewers, and the pipes along their walls
    for (const [from, to] of [[50.3, 56.6], [71.6, 79.4]]) {
        for (let row = from; row < to - .05; row += .7) {
            const end = Math.min(to, row + .7);
            plan.boxes(CAST.light, [47.62, row, 48.38, Math.min(to, end + .02)]);
            for (let v = row + .06; v < end - .08; v += .16) plan.boxes("#56654f", [47.7, v, 48.3, v + .09]);
        }
        used.push([47.5, from, 48.5, to]);
    }
    for (const [from, to] of [[50.4, 56.4], [71.7, 79.1]]) {
        pipe(plan, [[44.5, from], [45.6, from], [45.6, to], [44.5, to]], 84);
        pipe(plan, [[51.5, to], [50.4, to], [50.4, from], [51.5, from]], 84);
    }
    valve(plan, [45.6, 54.1], 82, .3);
    valve(plan, [50.4, 75.4], 82, .1);
    // What feeds the channels
    const over = new Plan(at);
    for (const [col, row, a] of [[33, 70.02, Math.PI / 2], [11, 78.02, Math.PI / 2], [39.02, 83, 0], [57.98, 83, Math.PI]] as const) {
        const own = frame(at(col, row), a);
        plan.add(CAST.dark, own(-180, 0), 400, closed([own(-330, -330), own(-40, -330), own(-40, 330), own(-330, 330)]));
        plan.add(CAST.light, own(-180, 0), 400, closed([own(-305, -305), own(-65, -305), own(-65, 305), own(-305, 305)]));
        over.add("#9c9857", own(230, 0), 420, (path) => {
            path.moveTo(...own(70, -92));
            path.quadraticCurveTo(...own(260, -110), ...own(430, -170));
            path.quadraticCurveTo(...own(520, 0), ...own(430, 170));
            path.quadraticCurveTo(...own(260, 110), ...own(70, 92));
            path.closePath();
        });
        over.add("#77743a", own(230, 0), 420, (path) => { for (const v of [-1, 0, 1]) addLine(path, [own(170, v * 46), own(390 - 40 * Math.abs(v), v * 84)]); }, 11);
        over.add(PIPE.base, own(0, 0), 260, closed([own(-215, -104), own(96, -104), own(96, 104), own(-215, 104)]));
        over.add(PIPE.light, own(0, 0), 260, (path) => { for (const u of [-215, 66]) closed([own(u, -130), own(u + 44, -130), own(u + 44, 130), own(u, 130)])(path); });
        const [x, y] = own(-190, 0), c: Spot = [(x + map.width / 2) / CELL, (y + map.height / 2) / CELL];
        used.push([c[0] - .75, c[1] - .75, c[0] + .75, c[1] + .75]);
    }
    used.push([45, 50.1, 45.9, 56.7], [50.1, 50.1, 51, 56.7], [45, 71.4, 45.9, 79.4], [50.1, 71.4, 51, 79.4]);
    const inBox = inBoxes(at, used), roses = [at(48, 25), at(48, 46)];
    return {
        x: 0, y: 0, reach: map.width,
        covers: (x, y, reach) => inBox(x, y, reach) || roses.some(([rx, ry]) => Math.hypot(rx - x, ry - y) < 670 + reach),
        paint: (ctx: CanvasRenderingContext2D, area: WorldRect) => plan.paint(ctx, area), paintOver: (ctx, area) => over.paint(ctx, area),
    };
}

/** By the names of the spawn areas. */
export const RUINS_LANDMARKS: LandmarkMakers = {
    "Plaza": (_, at, map) => plaza(at, map),
    "Arena": (_, at) => arena(at),
    "Temple": (_, at, map) => temple(at, map),
    "Assembly Hall": (_, at, map) => assemblyHall(at, map),
    "Barrel Store": (_, at, map) => barrelStore(at, map),
    "Pump Station": (_, at) => pumpStation(at),
    "Boss Arena": (_, at, map) => vault(at, map),
};
