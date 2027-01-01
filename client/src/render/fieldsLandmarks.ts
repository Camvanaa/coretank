import type { Point } from "../../../shared/src/wallOutline";
import { hash, noise, wave } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { soilHeap, spilledGrain, workerTrail } from "./anthillLandmarks";
import { dressing, type Prop } from "./dressing";
import { addBlade, addCurve, addEllipse, addLine, addLobes, addLoop, addPolygon, addSplinter, circle, scatter, Shape, type WorldRect } from "./groundShapes";
import { along, bent, blob, CELL, closed, Drawing, fill, frame, inDiscs, lane, nearTo, patch, PI2, smooth, SOIL, stroke, trodden, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";

/** Center and outer radius of the lake nearest to `(x, y)`. */
function nearestLake(x: number, y: number, { lakes }: ZoneMap): { x: number; y: number; radius: number } {
    let best = { x, y, radius: 1050 }, closest = Infinity;
    for (const { cells } of lakes) {
        if (!cells.length) continue;
        const mx = cells.reduce((sum, c) => sum + c.x, 0) / cells.length;
        const my = cells.reduce((sum, c) => sum + c.y, 0) / cells.length;
        const dist = Math.hypot(mx - x, my - y);
        if (dist >= closest) continue;
        closest = dist;
        const radius = Math.max(...cells.map((c) => Math.hypot(c.x - mx, c.y - my)), 600);
        best = { x: mx, y: my, radius };
    }
    return best;
}

/** The walls that stand free around `(x, y)`, up to `reach` away: the middle and half the width of each. */
function freeWalls(x: number, y: number, reach: number, { walls }: ZoneMap): Disc[] {
    return walls.loops.flatMap((loop) => {
        const xs = loop.map((p) => p.x), ys = loop.map((p) => p.y), l = Math.min(...xs), t = Math.min(...ys), w = Math.max(...xs) - l, h = Math.max(...ys) - t;
        const disc = { x: l + w / 2, y: t + h / 2, r: Math.max(w, h) / 2 };
        return disc.r < 4 * CELL && Math.hypot(disc.x - x, disc.y - y) < reach ? [disc] : [];
    });
}

/** Trodden paths that lead out of the entrance, and a board at the start of each. */
function trailhead(x: number, y: number): Landmark {
    const rel = (dc: number, dr: number): Spot => [x + dc * CELL, y + dr * CELL];
    const routes: Spot[][] = [
        // To the yard of the ranch, across the southern bridge toward the pit, and east along the valley shore
        [[x, y], rel(-5.5, -2.5), rel(-10.5, -6.5), rel(-11.5, -11), rel(-9.5, -14.5), rel(-5.5, -15.5), rel(-0.5, -15)],
        [[x, y], rel(0, 4.5), rel(7.8, 5.8), rel(10.8, 9), rel(10.2, 12.8), rel(11.5, 16.5), rel(14, 19.5)],
        [[x, y], rel(6.5, 1.5), rel(13.5, 3.5), rel(20.5, 5.5), rel(26.5, 7.5)],
    ];
    const lines = routes.map((route) => bent(along(route, 90), 30).map((p) => wave(p.x, p.y, .9)));
    const soil = trodden(lines, [{ x, y, r: 510 }], 92);
    const boards = lines.map((line) => {
        const from = line.findIndex((p) => Math.hypot(p.x - x, p.y - y) > 600), p = line[from], q = line[from + 2];
        const angle = Math.atan2(q.y - p.y, q.x - p.x);
        return { x: p.x + 225 * Math.sin(angle), y: p.y - 225 * Math.cos(angle), angle };
    });
    return {
        x: x + 7.5 * CELL, y: y + 2 * CELL, reach: 12500,
        covers: (px, py, reach) => soil.covers(px, py, reach) || boards.some((b) => Math.hypot(b.x - px, b.y - py) < 140 + reach),
        paintUnder: soil.paint,
        paint(ctx, area) {
            for (const board of boards) {
                if (board.x < area.l - 160 || board.x > area.r + 160 || board.y < area.t - 160 || board.y > area.b + 160) continue;
                const shape = new Path2D(), grain = new Path2D();
                const turn = ([u, v]: Spot): Spot => [board.x + u * Math.cos(board.angle) - v * Math.sin(board.angle), board.y + u * Math.sin(board.angle) + v * Math.cos(board.angle)];
                addLine(shape, ([[-115, -42], [62, -42], [128, 0], [62, 42], [-115, 42]] as Spot[]).map(turn));
                shape.closePath();
                addLine(grain, ([[-84, -12], [10, -12]] as Spot[]).map(turn));
                addLine(grain, ([[-40, 14], [64, 14]] as Spot[]).map(turn));
                fill(ctx, shape, "#b98a50");
                stroke(ctx, grain, "#9a6d3b", 9);
                stroke(ctx, shape, "#6f4a29", 13);
            }
        },
    };
}

const CROPS = {
    cabbage: { base: "#a97f50", row: "#99713f", gap: 150, width: 58 },
    wheat: { base: "#d6bc68", row: "#c4a854", gap: 92, width: 34 },
    grass: { base: "#97cf74", row: "#8bc568", gap: 210, width: 105 },
    // Wheat that nobody has cut for years
    wild: { base: "#a9c767", row: "#9bb95b", gap: 130, width: 44 },
};
/** Fields: the middle, width and height in cells from a spot, the angle, and what grows there in rows. */
function plots(rel: (dc: number, dr: number) => Spot, places: readonly (readonly [number, number, number, number, number, keyof typeof CROPS])[]) {
    const own = places.map(([dc, dr, w, h, angle, kind], n) => {
        const [cx, cy] = rel(dc, dr), hw = w * CELL / 2 - 40, hh = h * CELL / 2 - 40, cos = Math.cos(angle), sin = Math.sin(angle);
        const turn = (u: number, v: number): Spot => [cx + u * cos - v * sin, cy + u * sin + v * cos];
        const c = 70, edge = along([turn(-hw + c, -hh), turn(hw - c, -hh), turn(hw, -hh + c), turn(hw, hh - c), turn(hw - c, hh), turn(-hw + c, hh), turn(-hw, hh - c), turn(-hw, -hh + c)], 90, true);
        const rows = new Path2D(), heads = new Path2D(), hearts = new Path2D(), across = kind !== "wheat" || n % 2 === 0;
        const length = across ? hw : hh, width = across ? hh : hw, { gap } = CROPS[kind], count = Math.floor((2 * width - 60) / gap);
        for (let i = 0; i < count; i++) {
            const v = (i - (count - 1) / 2) * gap, end = length - (kind === "grass" ? 45 : 80);
            const line = along([across ? turn(-end, v) : turn(v, -end), across ? turn(end, v) : turn(v, end)], 90).map((p) => wave(p.x, p.y, .32));
            addLine(rows, line.map((p) => [p.x, p.y] as const));
            if (kind === "cabbage") for (let k = 0; k < line.length; k += 1.6) {
                const p = line[Math.floor(k)], q = line[Math.min(line.length - 1, Math.floor(k) + 1)], f = k % 1, roll = hash(i, Math.round(k * 10), 71 + n);
                if (roll < .13) continue;
                const px = p.x + (q.x - p.x) * f, py = p.y + (q.y - p.y) * f, r = 34 + 12 * roll;
                addLobes(heads, circle(px, py, r, roll * 6), 30);
                addEllipse(hearts, px, py, r * .42, r * .42);
            }
        }
        return { cx, cy, cos, sin, hw, hh, kind, shape: smooth(edge, .32), rows, heads, hearts };
    });
    return {
        covers: (px: number, py: number, reach: number) => own.some(({ cx, cy, cos, sin, hw, hh }) => {
            const dx = px - cx, dy = py - cy;
            return Math.abs(dx * cos + dy * sin) < hw + reach + 60 && Math.abs(dy * cos - dx * sin) < hh + reach + 60;
        }),
        paint(ctx: CanvasRenderingContext2D, area: WorldRect): void {
            for (const { cx, cy, hw, hh, kind, shape, rows, heads, hearts } of own) {
                const size = Math.hypot(hw, hh) + 120;
                if (cx - size > area.r || cx + size < area.l || cy - size > area.b || cy + size < area.t) continue;
                patch(ctx, shape.part(area), CROPS[kind].base, 22);
                stroke(ctx, rows, CROPS[kind].row, CROPS[kind].width);
                if (kind !== "cabbage") continue;
                fill(ctx, heads, "#7cae4f");
                fill(ctx, hearts, "#98c667");
            }
        },
    };
}

/** The yard of a farm where lanes meet around the hedged pen: wheat inside, cabbages along the river, mown grass on the edges. */
function ranch(x: number, y: number): Landmark {
    const rel = (dc: number, dr: number): Spot => [x + dc * CELL, y + dr * CELL];
    const crops = plots(rel, [
        [-3, .4, 3.2, 4.2, 0, "wheat"], [3.2, 2.5, 3.2, 4.2, 0, "wheat"],
        [1.5, -7.2, 4.2, 2.9, .03, "cabbage"], [7.5, -6.9, 4.6, 3.2, -.04, "cabbage"],
        [-13.5, 1.4, 3.2, 4.2, -.04, "grass"], [.3, 9.6, 5.4, 1.9, .03, "grass"],
    ]);
    const line = (...points: Spot[]): Point[] => bent(along(points, 90), 24).map((p) => wave(p.x, p.y, .7));
    const yard = rel(-8.9, 5.4), soil = trodden([
        // One leads to the northern bridge, one around the pen and into the woods, one through both gates of the pen
        line(yard, rel(-9.9, 1.4), rel(-9.5, -3.3), rel(-7.6, -4.9), rel(-4.6, -5.2), rel(-2.7, -7), rel(-2.5, -10), rel(-2.5, -15)),
        line(yard, rel(-6.4, 7.6), rel(-2, 8), rel(6.6, 8), rel(9.7, 7), rel(10.5, 2), rel(10.7, -3.6), rel(12.6, -5.1), rel(16, -5.9)),
        line(yard, rel(-5.4, 4.8), rel(-2.4, 4.1), rel(.3, 3), rel(.7, .6), rel(1.7, -1.3), rel(3.7, -2.2), rel(3.6, -4.4), rel(1.2, -5.1), rel(-4.4, -5.2), rel(-7.6, -4.9)),
    ], [{ x: yard[0], y: yard[1], r: 430 }], 86);
    return {
        x, y, reach: 9600,
        covers: (px, py, reach) => soil.covers(px, py, reach) || crops.covers(px, py, reach),
        paintUnder: soil.paint,
        paint: crops.paint,
    };
}

/** What is left of a larger farm: a track that cattle trod around both hedges, and fields gone wild. */
function pasture(x: number, y: number): Landmark {
    const rel = (dc: number, dr: number): Spot => [x + dc * CELL, y + dr * CELL];
    const crops = plots(rel, [
        [-4.3, -4.8, 6.4, 2.4, .02, "wild"], [9, -5.2, 6.4, 2.6, -.02, "grass"],
        [-3.8, 5.6, 6.2, 2.6, -.02, "grass"], [6, 5.6, 5, 2.5, .03, "wild"],
    ]);
    const line = (...points: Spot[]): Point[] => bent(along(points, 90), 24).map((p) => wave(p.x, p.y, .7));
    const soil = trodden([
        line(rel(-10.6, .1), rel(-13, .2), rel(-19, 0)),
        // Once around, and on over its own start
        line(rel(-10.6, .1), rel(-8.4, -2.5), rel(-4, -2.9), rel(11, -2.9), rel(15.2, -2.2), rel(16, .1), rel(15.2, 2.7), rel(10.6, 3.3), rel(-5, 3.2), rel(-8.6, 2.6), rel(-10.6, .1), rel(-8.4, -2.5), rel(-4, -2.9)),
        line(rel(3.4, 3.3), rel(3.4, -2.2), rel(4.2, -2.9), rel(7.6, -2.9)),
    ], [{ x: rel(-10.6, .1)[0], y: rel(-10.6, .1)[1], r: 330 }], 78);
    return {
        x, y, reach: 10500,
        covers: (px, py, reach) => soil.covers(px, py, reach) || crops.covers(px, py, reach),
        paintUnder: soil.paint,
        paint: crops.paint,
    };
}

interface Comb { readonly cx: number; readonly cy: number; readonly reach: number; readonly shape: Path2D; readonly honey: Path2D; readonly dry: Path2D; readonly hollow: Path2D }
/** A honeycomb with `rings` of cells around the one in its middle, wherever `grows` lets them be. */
function comb(cx: number, cy: number, R: number, rings: number, n: number, grows: (x: number, y: number) => boolean): Comb {
    const step = R * Math.sqrt(3), turn = hash(n, 5, 81) * 1.05;
    const shape = new Path2D(), honey = new Path2D(), dry = new Path2D(), hollow = new Path2D();
    for (let q = -rings; q <= rings; q++) for (let s = Math.max(-rings, -q - rings); s <= Math.min(rings, -q + rings); s++) {
        const edge = Math.max(Math.abs(q), Math.abs(s), Math.abs(q + s)) === rings, roll = hash(q, s, 82 + n);
        if (edge && roll < .38) continue;
        const u = step * (q + s / 2), v = step * s * Math.sqrt(3) / 2;
        const hx = cx + u * Math.cos(turn) - v * Math.sin(turn), hy = cy + u * Math.sin(turn) + v * Math.cos(turn);
        if (!grows(hx, hy)) continue;
        addPolygon(shape, hx, hy, 6, turn + Math.PI / 6, R + 20);
        addPolygon(roll < .62 ? honey : roll < .84 ? dry : hollow, hx, hy, 6, turn + Math.PI / 6, R - 24);
    }
    return { cx, cy, reach: step * rings + R + 40, shape, honey, dry, hollow };
}
function combed(x: number, y: number, combs: readonly Comb[], covers: Landmark["covers"]): Landmark {
    return {
        x, y, reach: Math.ceil(Math.max(...combs.map(({ cx, cy, reach }) => Math.hypot(cx - x, cy - y) + reach))), covers,
        paint(ctx, { l, t, r, b }) {
            for (const { cx, cy, reach, shape, honey, dry, hollow } of combs) {
                if (cx - reach > r || cx + reach < l || cy - reach > b || cy + reach < t) continue;
                fill(ctx, shape, "#8d6d35");
                fill(ctx, honey, "#bd9143");
                fill(ctx, dry, "#a47e3c");
                fill(ctx, hollow, "#6c5a30");
            }
        },
    };
}

/** Honeycombs grown into the forest floor. */
function hiveWood(x: number, y: number, { shores }: ZoneMap): Landmark {
    const combs = ([
        [-1.2, -15.9, 2], [6.8, -14.9, 2], [-10.2, -13.9, 2], [2.8, -7.9, 2], [10.8, -6.9, 2],
        [-10.2, -5.9, 3], [-14.2, -1.9, 3], [6.8, -.9, 2], [-19.2, 5.1, 3], [2.8, 6.1, 2],
        [9.8, 6.1, 2], [11.8, 11.1, 2], [-1.2, 13.1, 2], [6.8, 13.1, 2], [4.8, 21.1, 3],
    ] as const).map(([dc, dr, rings], n) => comb(x + dc * CELL, y + dr * CELL, 128, rings, n, (px, py) => !shores.isWall(px, py) && !shores.near(px, py, 158)));
    return combed(x, y, combs, (px, py, reach) => combs.some(({ cx, cy, reach: own }) => Math.hypot(px - cx, py - cy) < own * .93 + reach));
}

/** One huge honeycomb around the bush in the middle, and a small one in each of the six bays. */
function queensNest(x: number, y: number, map: ZoneMap): Landmark {
    const { shores } = map, [middle = { x, y, r: 3.5 * CELL }] = freeWalls(x, y, 3 * CELL, map);
    const ragged = (px: number, py: number): number => middle.r + 900 + 420 * noise(px, py, 800, 141);
    const nest = comb(middle.x, middle.y, 150, 12, 21, (px, py) => Math.hypot(px - middle.x, py - middle.y) < ragged(px, py));
    const bays = Array.from({ length: 6 }, (_, k) => {
        const a = (k + .5) * PI2 / 6;
        return comb(middle.x + 9.2 * CELL * Math.cos(a), middle.y + 9.2 * CELL * Math.sin(a), 128, 2, 22 + k, (px, py) => !shores.isWall(px, py) && !shores.near(px, py, 158));
    });
    return combed(middle.x, middle.y, [nest, ...bays], (px, py, reach) =>
        Math.hypot(px - middle.x, py - middle.y) < ragged(px, py) + 150 + reach || bays.some(({ cx, cy, reach: own }) => Math.hypot(px - cx, py - cy) < own * .93 + reach));
}

/** A star-shaped pit that goes down in steps, with splinters of crashers at the bottom. */
function crasherPit(x: number, y: number): Landmark {
    const star = (tip: number, inner: number, turn = 0): Shape => smooth(along(Array.from({ length: 16 }, (_, i): Spot => {
        const r = (i % 2 ? inner : tip) * CELL, a = turn + i * Math.PI / 8;
        return [x + r * Math.cos(a), y + r * Math.sin(a)];
    }), 80, true), .55);
    // The floor goes a little below the walls around the eight arms, but ends in those up and down, which lead out
    const HALF = 2.3, ARM = Math.PI / 4, reachOf = (arm: number): number => (Math.abs(arm) % 4 === 2 ? 11.8 : 13);
    const floor = smooth(along(Array.from({ length: 8 }, (_, i) => i).flatMap((i): Spot[] => {
        const a = i * ARM, inner = 1.35 * HALF / Math.sin(ARM / 2), tip = Math.hypot(reachOf(i), HALF), side = Math.atan2(HALF, reachOf(i));
        return [[tip, a - side], [tip, a + side], [inner, a + ARM / 2]].map(([r, angle]) => [x + r * CELL * Math.cos(angle), y + r * CELL * Math.sin(angle)]);
    }), 80, true), .55);
    const steps = [
        { shape: star(7.6, 3.6), color: "#988e9d" },
        { shape: star(4.6, 2.3), color: "#7d7086" },
        { shape: star(2.3, 1.2), color: "#62536e" },
    ];
    return {
        x, y, reach: 7000,
        covers(px, py, reach) {
            const d = Math.hypot(px - x, py - y), arm = Math.round(Math.atan2(py - y, px - x) / ARM), a = Math.atan2(py - y, px - x) - arm * ARM;
            return d < 8 * CELL + reach || Math.abs(d * Math.sin(a)) < HALF * CELL + reach + 70 && d * Math.cos(a) < reachOf(arm) * CELL + reach + 70;
        },
        paint(ctx, area) {
            patch(ctx, floor.part(area), "#b1abb3");
            for (const { shape, color } of steps) patch(ctx, shape.part(area), color, 0);
            const splinters = [new Path2D(), new Path2D()];
            scatter(area, 270, 91, 110, (px, py, random) => {
                const d = Math.hypot(px - x, py - y) / CELL;
                if (d > 5.5 || random(0) > .8 - d * .1) return;
                const a = random(1) * PI2, size = 18 + 26 * random(2);
                addPolygon(splinters[random(3) < .5 ? 0 : 1], px, py, 3, a, (i) => size * (i ? .62 : 1.5));
            });
            fill(ctx, splinters[0], "#ab7aa6");
            fill(ctx, splinters[1], "#8f648d");
        },
    };
}

/** Starfish and shells on the beach around the lake. */
function lakeside(x: number, y: number, map: ZoneMap): Landmark {
    const own = map.cells.filter((c) => c.area?.name?.en === "Lakeside");
    const limit = Math.max(...own.map((c) => Math.hypot(c.x - x, c.y - y)), 5500) + 250;
    // Finds in and around the part that was painted last
    let finds: Point[] = [];
    return {
        x, y, reach: Math.ceil(limit + 300),
        covers: (px, py, reach) => finds.some((f) => Math.hypot(f.x - px, f.y - py) < 58 + reach),
        paint(ctx, area) {
            const stars = [new Path2D(), new Path2D()], shells = new Path2D(), ribs = new Path2D();
            finds = [];
            scatter(area, 470, 101, 150, (px, py, random) => {
                if (Math.hypot(px - x, py - y) > limit || random(0) > .56) return;
                if (map.shores.isWall(px, py) || map.shores.near(px, py, 130) || map.at(px, py)?.area?.biome !== "shore") return;
                const a = random(1) * PI2;
                finds.push({ x: px, y: py });
                if (random(2) < .5) {
                    const size = 40 + 18 * random(3);
                    addPolygon(stars[random(4) < .5 ? 0 : 1], px, py, 10, a, (i) => (i % 2 ? size * .46 : size));
                } else {
                    const size = 30 + 12 * random(3);
                    shells.moveTo(px - size * .5 * Math.cos(a), py - size * .5 * Math.sin(a));
                    shells.arc(px, py, size, a - 1.9, a + 1.9);
                    shells.closePath();
                    for (const k of [-.8, 0, .8]) addLine(ribs, [[px - size * .3 * Math.cos(a), py - size * .3 * Math.sin(a)], [px + size * .7 * Math.cos(a + k), py + size * .7 * Math.sin(a + k)]]);
                }
            });
            fill(ctx, stars[0], "#e58f5e");
            fill(ctx, stars[1], "#dd7873");
            fill(ctx, shells, "#fbf3e2");
            stroke(ctx, ribs, "#dcc9a4", 6);
        },
    };
}

/** Lily pads with a few flowers. */
function pond(x: number, y: number, map: ZoneMap): Landmark {
    const { shores } = map, { x: mx, y: my, radius } = nearestLake(x, y, map);
    const pads: { x: number; y: number; r: number; a: number; bloom: boolean }[] = [];
    for (let i = 0; i < 260 && pads.length < 64; i++) {
        const a = hash(i, 1, 111) * PI2, d = Math.sqrt(hash(i, 2, 111)) * radius, r = 62 + 58 * hash(i, 3, 111);
        const px = mx + d * Math.cos(a), py = my + d * Math.sin(a);
        if (!shores.isWall(px, py) || shores.near(px, py, r + 50) || pads.some((p) => Math.hypot(p.x - px, p.y - py) < p.r + r + 12)) continue;
        pads.push({ x: px, y: py, r, a: hash(i, 4, 111) * PI2, bloom: hash(i, 5, 111) < .4 });
    }
    return {
        x: mx, y: my, reach: Math.ceil(radius + 400),
        paint() {},
        paintOver(ctx, { l, t, r, b }) {
            for (const pad of pads) {
                if (pad.x - pad.r > r + 10 || pad.x + pad.r < l - 10 || pad.y - pad.r > b + 10 || pad.y + pad.r < t - 10) continue;
                const leaf = new Path2D();
                leaf.moveTo(pad.x + pad.r * .1 * Math.cos(pad.a), pad.y + pad.r * .1 * Math.sin(pad.a));
                leaf.arc(pad.x, pad.y, pad.r, pad.a + .15, pad.a + PI2 - .15);
                leaf.closePath();
                fill(ctx, leaf, "#4f9f58");
                stroke(ctx, leaf, "#3c8147", 10);
                if (!pad.bloom) continue;
                const petals = new Path2D(), heart = new Path2D(), bx = pad.x - pad.r * .3 * Math.cos(pad.a), by = pad.y - pad.r * .3 * Math.sin(pad.a);
                for (let k = 0; k < 6; k++) addEllipse(petals, bx + 17 * Math.cos(k * PI2 / 6), by + 17 * Math.sin(k * PI2 / 6), 17, 9, k * PI2 / 6);
                addEllipse(heart, bx, by, 9, 9);
                fill(ctx, petals, "#f6c4dd");
                fill(ctx, heart, "#ffe36b");
            }
        },
    };
}

/** Stone cut out in square steps around the flooded basin, with a track leading down through the north gate. */
function quarry(x: number, y: number, map: ZoneMap): Landmark {
    const basin = nearestLake(x, y, map), cx = basin.x, cy = basin.y;
    const rel = (dc: number, dr: number): Spot => [cx + dc * CELL, cy + dr * CELL];
    const pit = (dc: number, dr: number, w: number, h: number, angle: number): Shape => {
        const [px, py] = rel(dc, dr), corner = (u: number, v: number): Spot =>
            [px + (u * w * Math.cos(angle) - v * h * Math.sin(angle)) * CELL / 2, py + (u * w * Math.sin(angle) + v * h * Math.cos(angle)) * CELL / 2];
        return smooth(along([corner(-1, -1), corner(.35, -1), corner(.35, -.72), corner(1, -.72), corner(1, .6), corner(.62, .6), corner(.62, 1), corner(-.7, 1), corner(-.7, .7), corner(-1, .7)], 80, true), .14);
    };
    const TURN = -.1;
    const steps = [
        { shape: pit(0, 0, 14.8, 14.4, TURN), color: "#b9b7b1" },
        { shape: pit(-.2, -.1, 11.8, 11.4, TURN), color: "#aeaca7" },
        { shape: pit(-.4, -.2, 8.8, 8.4, TURN), color: "#a2a09c" },
    ];
    const track = bent(along([
        rel(-8.3, -24.1), rel(-8.8, -20.6), rel(-8.1, -17.1), rel(-4.5, -14.3),
        rel(.2, -11.9), rel(1.7, -8.6), rel(4.1, -5.3), rel(6, -2.4), rel(6.5, .6), rel(5.4, 3.4), rel(3, 5.4),
    ], 75), 24);
    const sleepers = new Path2D(), rails = new Path2D(), sides: [Spot[], Spot[]] = [[], []];
    track.forEach((p, i) => {
        const a = track[Math.max(0, i - 1)], b = track[Math.min(track.length - 1, i + 1)], length = Math.hypot(b.x - a.x, b.y - a.y);
        const nx = (b.y - a.y) / length, ny = (a.x - b.x) / length;
        addLine(sleepers, [[p.x + 86 * nx, p.y + 86 * ny], [p.x - 86 * nx, p.y - 86 * ny]]);
        sides[0].push([p.x + 50 * nx, p.y + 50 * ny]);
        sides[1].push([p.x - 50 * nx, p.y - 50 * ny]);
    });
    for (const side of sides) addLine(rails, side);
    const nearTrack = nearTo(track), cos = Math.cos(TURN), sin = Math.sin(TURN), W = 270, H = 170;
    const inside = (px: number, py: number, w: number, h: number): boolean =>
        Math.abs((px - cx) * cos + (py - cy) * sin) < w * CELL && Math.abs((py - cy) * cos - (px - cx) * sin) < h * CELL;
    return {
        x: cx - 1.5 * CELL, y: cy - 8 * CELL, reach: 9800,
        covers: (px, py, reach) => nearTrack(px, py, 130 + reach) || inside(px, py, 7.4 + reach / CELL, 7.2 + reach / CELL),
        paint(ctx, area) {
            for (const { shape, color } of steps) patch(ctx, shape.part(area), color, 0);
            // Stone that was cut into blocks in rows, some of them still lying there
            const blocks = [new Path2D(), new Path2D()], ox = (area.l + area.r) / 2 - cx, oy = (area.t + area.b) / 2 - cy;
            const u0 = ox * cos + oy * sin, v0 = oy * cos - ox * sin;
            for (let j = Math.floor((v0 - 600) / H); j * H < v0 + 600; j++) for (let i = Math.floor((u0 - 700) / W); i * W < u0 + 700; i++) {
                const u = (i + (j % 2 ? .5 : 0)) * W, v = j * H, px = cx + u * cos - v * sin, py = cy + u * sin + v * cos;
                // Whole rows of them in some places, hardly any in others
                const some = noise(px, py, 1100, 122) + (hash(i, j, 121) - .5) * .7;
                if (Math.abs(some) < .34 || !inside(px, py, 7, 6.8) || nearTrack(px, py, 290) || map.shores.isWall(px, py) || map.shores.near(px, py, 170)) continue;
                const w = W / 2 - 11, h = H / 2 - 11;
                addLine(blocks[some > 0 ? 0 : 1], ([[-w, -h], [w, -h], [w, h], [-w, h]] as Spot[]).map(([a, b]) => [px + a * cos - b * sin, py + a * sin + b * cos] as const));
            }
            fill(ctx, blocks[0], "#d6d4cd");
            fill(ctx, blocks[1], "#918f8c");
            stroke(ctx, sleepers, "#7d5c3c", 26);
            stroke(ctx, rails, "#5d636c", 13);
        },
    };
}

/** Where each boulder came to rest: a dent with cracks around it, and the furrow it drew on its way in along the spiral. */
function rockfall(x: number, y: number, map: ZoneMap): Landmark {
    const stones = freeWalls(x, y, 11 * CELL, map), drawing = new Drawing(), dents: Shape[] = [], beds: Shape[] = [], furrows: Shape[] = [], tracks: Point[] = [];
    // The spiral winds in clockwise around a spot below the middle, by this much per radian
    const [ox, oy] = [x - 1.2 * CELL, y + 4.1 * CELL], winds = 2.5 * CELL;
    stones.forEach((stone, n) => {
        const away = Math.hypot(stone.x - ox, stone.y - oy), from = Math.atan2(stone.y - oy, stone.x - ox), back = Math.min(1.5, 6.5 * CELL / away);
        const behind = Array.from({ length: 41 }, (_, i): Point => {
            const a = i / 40 * back, d = away + a * winds;
            return { x: ox + d * Math.cos(from - a), y: oy + d * Math.sin(from - a) };
        });
        tracks.push(...along(behind.map((p): Spot => [p.x, p.y]), 200));
        const half = (share: number) => (_: Point, i: number): number => stone.r * share * Math.sqrt(1 - i / 41.5);
        furrows.push(smooth(lane(behind, half(.62)), .5));
        for (const [k, share] of [-.44, -.17, .14, .38].entries()) {
            const scratch = lane(behind, half(share)).slice(5, 26 + Math.floor(12 * hash(n, k, 151))).map((p) => wave(p.x, p.y, .5));
            drawing.add("#989691", [stone.x, stone.y], 10 * CELL, (path) => addLine(path, scratch.map((p) => [p.x, p.y] as const)), 22);
        }
        dents.push(smooth(blob(stone.x, stone.y, stone.r + 420, 152), .4));
        beds.push(smooth(blob(stone.x, stone.y, stone.r + 190, 153), .4));
        for (let k = 0; k < 9; k++) {
            const a = (k + .7 * hash(n, k, 154)) * PI2 / 9, long = 420 + 660 * hash(n, k, 155), points = Array.from({ length: 6 }, (_, i): Spot => {
                const d = stone.r + 60 + long * i / 5, b = a + (hash(i, k, 156 + n) - .5) * .09;
                return [stone.x + d * Math.cos(b), stone.y + d * Math.sin(b)];
            });
            drawing.add("#84827d", points[3], long + 200, (path) => addSplinter(path, points, (f) => 17 * (1 - f)));
        }
    });
    const inDents = inDiscs(stones.map((stone) => ({ ...stone, r: stone.r + 470 }))), nearTrack = nearTo(tracks);
    return {
        x, y, reach: 9000,
        covers: (px, py, reach) => inDents(px, py, reach) || nearTrack(px, py, 260 + reach),
        paint(ctx, area) {
            for (const shape of furrows) patch(ctx, shape.part(area), "#b3b1ab", 18);
            for (const shape of dents) patch(ctx, shape.part(area), "#adaba5", 0);
            for (const shape of beds) patch(ctx, shape.part(area), "#9f9d98", 0);
            drawing.paint(ctx, area);
        },
    };
}

/** An old place of trodden clay: two rings and four rows of paving stones around the sign of the Boss. */
function bossArena(x: number, y: number, radius: number): Landmark {
    const ring = (r: number, strength: number): Shape => smooth(Array.from({ length: 90 }, (_, i) => ({ x: x + r * Math.cos(i * PI2 / 90), y: y + r * Math.sin(i * PI2 / 90) })), strength);
    const floor = ring(radius - 30, .7), worn = ring(radius * .62, .9);
    const slabs: { corners: Spot[]; light: boolean }[] = [], bed = new Path2D(), sign = new Path2D();
    let count = 0;
    /** A stone between two radii and two angles, with corners that are a little off. A few are missing. */
    const slab = (r0: number, r1: number, a0: number, a1: number): void => {
        const n = count++, off = (k: number): number => (hash(n, k, 131) - .5) * 20, roll = hash(n, 9, 131);
        if (roll < .1) return;
        const corner = (r: number, a: number, k: number): Spot => [x + (r + off(k)) * Math.cos(a) + off(k + 1), y + (r + off(k)) * Math.sin(a) + off(k + 1)];
        const round = (r: number): Spot => [x + r * Math.cos((a0 + a1) / 2), y + r * Math.sin((a0 + a1) / 2)];
        slabs.push({ corners: [corner(r0, a0, 0), round(r0), corner(r0, a1, 2), corner(r1, a1, 3), round(r1), corner(r1, a0, 5)], light: roll < .55 });
    };
    for (const [r0, r1, n] of [[430, 610, 14], [1330, 1500, 34], [radius - 420, radius - 210, 52]]) {
        for (const r of [r0 - 30, r1 + 30]) {
            bed.moveTo(x + r, y);
            bed.arc(x, y, r, 0, PI2);
        }
        for (let i = 0; i < n; i++) slab(r0, r1, (i + .06) * PI2 / n, (i + .94) * PI2 / n);
    }
    for (let k = 0; k < 4; k++) for (const [from, to] of [[690, 1260], [1580, radius - 500]]) {
        const a = Math.PI / 4 + k * Math.PI / 2, steps = Math.round((to - from) / 190), step = (to - from) / steps;
        for (let i = 0; i < steps; i++) {
            const r = from + i * step, half = 105 / (r + step / 2);
            slab(r + 12, r + step - 12, a - half, a + half);
        }
    }
    addPolygon(sign, x, y, 3, -Math.PI / 2, 250);
    return {
        x, y, reach: radius + 300,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < radius + 60 + reach,
        paint(ctx, area) {
            patch(ctx, floor.part(area), "#cb9673", 34);
            patch(ctx, worn.part(area), "#c28b68", 0);
            ctx.fillStyle = "#b37c5b";
            ctx.fill(bed, "evenodd");
            const dark = new Path2D(), light = new Path2D();
            scatter(area, 205, 137, 30, (px, py, random) => {
                if (Math.hypot(px - x, py - y) < radius - 90) addPolygon(random(0) < .5 ? dark : light, px, py, 6, random(1) * PI2, 9 + 15 * random(2));
            });
            fill(ctx, dark, "#b9825f");
            fill(ctx, light, "#d6a583");
            const stones = [new Path2D(), new Path2D()];
            for (const { corners, light } of slabs) {
                const [px, py] = corners[1];
                if (px < area.l - 260 || px > area.r + 260 || py < area.t - 260 || py > area.b + 260) continue;
                addLine(stones[light ? 0 : 1], corners);
                stones[light ? 0 : 1].closePath();
            }
            fill(ctx, stones[0], "#ddd2be");
            fill(ctx, stones[1], "#cfc3ae");
            stroke(ctx, sign, "#a8463f", 52);
        },
    };
}

/** By the names of the spawn areas. */
export const FIELDS_LANDMARKS: LandmarkMakers = {
    "Trailhead": (_, _at, { checkpoints: [start] }) => trailhead(start.x, start.y),
    "Square Ranch": ([x, y]) => ranch(x, y),
    "Pond": ([x, y], _at, map) => pond(x, y, map),
    "Hive Wood": ([x, y], _at, map) => hiveWood(x, y, map),
    "Queen's Nest": ([x, y], _at, map) => queensNest(x, y, map),
    "Old Pasture": ([x, y]) => pasture(x, y),
    // The pit was cut around a corner of four cells
    "Crasher Pit": ([x, y]) => crasherPit(Math.round(x / CELL) * CELL, Math.round(y / CELL) * CELL),
    "Lakeside": ([x, y], _at, map) => lakeside(x, y, map),
    "Old Quarry": ([x, y], _at, map) => quarry(x, y, map),
    "Rockfall": ([x, y], _at, map) => rockfall(x, y, map),
    "Boss Arena": (_, _at, { boss }) => bossArena(boss.x, boss.y, boss.radius),
};

// What lies along the ways between the places

const quad = (own: (u: number, v: number) => Spot, l: number, t: number, r: number, b: number) => closed([own(l, t), own(r, t), own(r, b), own(l, b)]);
const TIMBER = { base: "#b98a50", light: "#c99d63", grain: "#9a6d3b", edge: "#6f4a29" };
const PETALS = ["#ffffff", "#ffe36b", "#f7b6d2"];

/** Flowers like those of the meadow, closer together. */
function flowers(plan: Parameters<Prop["draw"]>[0], spot: Spot, count: number, w: number, h: number, random: (n: number) => number): void {
    const places = Array.from({ length: count }, (_, k): Spot => {
        const a = random(k + 100) * PI2, d = Math.sqrt(random(k + 130));
        return [spot[0] + w * d * Math.cos(a), spot[1] + h * d * Math.sin(a)];
    }), first = Math.floor(3 * random(160));
    for (const [n, color] of PETALS.entries()) plan.add(color, spot, w + h, (path) => places.forEach(([x, y], k) => {
        if ((k % 5 ? first : first + 1 + k % 2) % 3 !== n) return;
        for (let p = 0; p < 5; p++) addEllipse(path, x + 11 * Math.cos(k + p * PI2 / 5), y + 11 * Math.sin(k + p * PI2 / 5), 8, 8);
    }));
    plan.add("#e9a93a", spot, w + h, (path) => { for (const [x, y] of places) addEllipse(path, x, y, 6.5, 6.5); });
}
/** A stretch of an old way that grass has taken back at both ends. */
const oldLane = (edge: string, soil = SOIL): Prop => ({
    w: 980, h: 200,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 150 * (random(0) - .5), line = Array.from({ length: 21 }, (_, i): Point => {
            const u = -900 + 90 * i, [x, y] = own(u, bend * Math.sin(u / 380));
            return wave(x, y, .5);
        }), half = (share: number) => (p: Point, i: number): number => share * (1 + .3 * noise(p.x, p.y, 420, 61)) * Math.sqrt(Math.min(1, (i + .3) / 4, (20.3 - i) / 4));
        plan.add(edge, spot, 1040, (path) => addLoop(path, lane(line, half(96))));
        plan.add(soil.base, spot, 1040, (path) => addLoop(path, lane(line, half(72))));
        for (const [n, color] of [soil.dark, soil.light].entries()) plan.add(color, spot, 1000, (path) => {
            for (let k = n; k < 26; k += 2) {
                const p = line[3 + Math.floor(15 * random(k + 1))], r = 8 + 13 * random(k + 30);
                addPolygon(path, p.x + 60 * (random(k + 60) - .5), p.y + 60 * (random(k + 90) - .5), 6, k, r);
            }
        });
    },
});
/** A small field that nobody works any more. */
const lostPlot: Prop = {
    w: 620, h: 360,
    draw(plan, spot, angle, random) {
        const kind = (["wild", "grass", "wheat", "cabbage"] as const)[Math.floor(4 * random(0))], { base, row, gap, width } = CROPS[kind];
        const own = frame(spot, angle), hw = 470 + 90 * random(1), hh = 250 + 60 * random(2), count = Math.floor((2 * hh - 50) / gap);
        const edge = (more: number): Point[] => along([own(-hw - more, -hh - more), own(hw + more, -hh - more), own(hw + more, hh + more), own(-hw - more, hh + more)], 90, true).map((p) => wave(p.x, p.y, .3));
        plan.add("#9aca68", spot, 720, (path) => addLoop(path, edge(20)));
        plan.add(base, spot, 700, (path) => addLoop(path, edge(0)));
        const rows = Array.from({ length: count }, (_, i) => {
            const v = (i - (count - 1) / 2) * gap, [l, r] = [-hw + 70 + 190 * random(10 + i) ** 3, hw - 70 - 260 * random(30 + i) ** 3];
            return along([own(l, v), own(r, v)], 90).map((p) => wave(p.x, p.y, .3));
        });
        plan.add(row, spot, 700, (path) => { for (const line of rows) addLine(path, line.map((p) => [p.x, p.y] as const)); }, width);
        if (kind !== "cabbage") return;
        const heads = rows.flatMap((line, i) => line.filter((_, k) => random(50 + 12 * i + k) > .28));
        plan.add("#7cae4f", spot, 700, (path) => heads.forEach((p, k) => addLobes(path, circle(p.x, p.y, 31 + 9 * random(k + 120), k), 28)));
        plan.add("#98c667", spot, 700, (path) => { for (const p of heads) addEllipse(path, p.x, p.y, 15, 15); });
    },
};
/** A piece of fence that fell over. */
const fallenFence: Prop = {
    w: 440, h: 120, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), posts = [-360, -120, 120, 360].map((u, k) => frame(own(u, 0), angle + .22 * (random(k) - .5)));
        const rails = (path: Path2D): void => {
            addLine(path, [own(-400, -44), own(random(5) < .4 ? 60 : 400, -38)]);
            addLine(path, [own(random(6) < .4 ? -130 : -400, 34), own(400, 40)]);
        };
        plan.add(TIMBER.edge, spot, 470, rails, 34);
        plan.add(TIMBER.base, spot, 470, rails, 20);
        plan.add(TIMBER.edge, spot, 470, (path) => { for (const post of posts) addLine(path, [post(0, -88), post(0, 84)]); }, 42);
        plan.add(TIMBER.light, spot, 470, (path) => { for (const post of posts) addLine(path, [post(0, -88), post(0, 84)]); }, 27);
    },
};
/** A patch of flowers in higher grass. */
const flowerPatch: Prop = {
    w: 300, h: 210, often: 1.3,
    draw(plan, spot, angle, random) {
        plan.add("#75b659", spot, 320, (path) => addLoop(path, blob(...spot, 200, 161)));
        plan.add("#88d168", spot, 300, (path) => { for (let k = 0; k < 9; k++) addBlade(path, spot[0] + 300 * (random(k) - .5), spot[1] + 240 * (random(k + 10) - .5), -Math.PI / 2 + .8 * (random(k + 20) - .5), 70, 13, 16 * (random(k + 30) - .5)); });
        flowers(plan, spot, 13 + Math.floor(7 * random(40)), 190, 130, random);
    },
};
/** A tuft of higher grass. */
const tuft = (dark: string, light: string): Prop => ({
    w: 130, h: 100, often: 1.2,
    draw(plan, spot, _, random) {
        for (const [n, color] of [dark, light].entries()) plan.add(color, spot, 210, (path) => {
            for (let k = 0; k < 7; k++) addBlade(path, spot[0] - 78 + 26 * k + 10 * n, spot[1] + 60 - 24 * n - 30 * Math.abs(k - 3) / 3, -Math.PI / 2 + .2 * (k - 3) + .2 * (random(k + 9 * n) - .5), 84 + 46 * random(k + 20 + 9 * n), 15, 20 * (random(k + 40) - .5));
        });
    },
});
/** Flat stones, half sunk into the ground. */
const sunkStones = (base: string, light: string, edge: string): Prop => ({
    w: 220, h: 140,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 3 + 3 * random(0); k++) {
            const a = k * 2.2 + 1.4 * random(k + 1), d = k ? 70 + 100 * random(k + 5) : 0, r = k ? 20 + 30 * random(k + 9) : 52 + 20 * random(9);
            const at0 = frame(spot, angle)(1.15 * d * Math.cos(a), .7 * d * Math.sin(a)), turn = random(k + 18) * PI2, corner = (i: number): number => .7 + .5 * random(30 + 6 * k + i);
            plan.add(edge, at0, 120, (path) => addPolygon(path, ...at0, 5 + k % 2, turn, (i) => (r + 8) * corner(i)));
            plan.add(k % 2 ? light : base, at0, 110, (path) => addPolygon(path, ...at0, 5 + k % 2, turn, (i) => r * corner(i)));
        }
    },
});

/** A tree that fell a long time ago. Moss grows on it. */
export const fallenTrunk = (bed: string, dark: string, light: string, moss: string): Prop => ({
    w: 560, h: 190,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), flip = random(0) < .5 ? -1 : 1, half = 52 + 12 * random(1);
        const branch = (path: Path2D): void => {
            addLine(path, [own(110 * flip, 0), own(210 * flip, -150)]);
            addLine(path, [own(-150 * flip, 0), own(-90 * flip, 140)]);
            addLine(path, [own(170 * flip, -92), own(270 * flip, -110)]);
        };
        plan.add(bed, spot, 560, (path) => addLoop(path, [own(-520, -half - 30), own(0, -half - 50), own(520, -half - 10), own(540, half + 30), own(0, half + 50), own(-530, half + 30)].map(([x, y]) => ({ x, y }))));
        plan.add(dark, spot, 560, branch, 34);
        plan.add(dark, spot, 560, closed([own(-490 * flip, -half), own(470 * flip, -half * .7), own(500 * flip, half * .5), own(-490 * flip, half)]));
        plan.add(light, spot, 560, closed([own(-490 * flip, -half * .7), own(470 * flip, -half * .5), own(490 * flip, half * .2), own(-490 * flip, half * .6)]));
        plan.add(dark, spot, 500, (path) => {
            for (const v of [-.3, .15]) addCurve(path, [own(-400 * flip, v * half), own(-100 * flip, v * half + 9), own(160 * flip, v * half - 8), own(400 * flip, v * half * .7)]);
        }, 7);
        const end = own(-490 * flip, 0);
        plan.add("#c29a68", end, 80, (path) => addEllipse(path, ...end, 24, half, angle));
        plan.add("#9a7448", end, 60, (path) => addEllipse(path, ...end, 11, half * .5, angle), 7);
        plan.add(moss, spot, 500, (path) => {
            for (let k = 0; k < 4; k++) addEllipse(path, ...own(-330 + 220 * k + 70 * random(k + 5), -half * .5 * (random(k + 10) - .1)), 46 + 34 * random(k + 15), 20, angle);
        });
    },
});
/** Ferns around a damp spot. */
const ferns: Prop = {
    w: 250, h: 220, wall: true, often: 1.3,
    draw(plan, spot, angle, random) {
        const n = 6;
        for (let k = 0; k < n; k++) {
            const a = angle + k * PI2 / n + .5 * (random(k) - .5), long = 150 + 70 * random(k + 9), own = frame(spot, a);
            plan.add(k % 2 ? "#348149" : "#55ad6b", spot, 250, (path) => {
                for (let i = 1; i <= 7; i++) for (const side of [-1, 1]) {
                    const u = long * i / 8, wide = 46 * Math.sin(Math.PI * (.2 + .72 * i / 8));
                    closed([own(u - 9, 0), own(u + 20, side * wide), own(u + 12, 0)])(path);
                }
                addSplinter(path, [own(14, 0), own(long * .5, 0), own(long, 0)], (t) => 7 * (1 - .8 * t));
            });
        }
    },
};
/** A place where the sun reaches the ground. */
const sunSpot: Prop = {
    w: 620, h: 450,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        plan.add("#4ba35f", own(-130, 30), 480, (path) => addLoop(path, blob(...own(-130, 30), 350, 162)));
        plan.add("#4ba35f", own(220, -30), 460, (path) => addLoop(path, blob(...own(220, -30), 310, 163)));
        plan.add("#58ae68", own(20, 0), 420, (path) => addLoop(path, blob(...own(20, 0), 270, 164)));
        flowers(plan, own(30, 10), 8 + Math.floor(6 * random(41)), 260, 170, random);
    },
};
/** Roots that reach out from below the trees. */
export const woodRoots = (bed: string, dark: string, light: string): Prop => ({
    w: 460, h: 170, root: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (let k = 0; k < 5; k++) {
            const u = -350 + 175 * k + 60 * (random(k) - .5), far = 260 + 150 * random(k + 9), lean = 230 * (random(k + 18) - .5);
            const line = [own(u, -250), own(u + lean * .2, -250 + far * .4), own(u + lean * .7, -250 + far * .7), own(u + lean, -250 + far)];
            plan.add(bed, spot, 520, (path) => addSplinter(path, line, (t) => 34 * (1 - .7 * t)));
            plan.add(dark, spot, 520, (path) => addSplinter(path, line, (t) => 22 * (1 - .86 * t)));
            plan.add(light, spot, 520, (path) => addSplinter(path, line, (t) => 8 * (1 - .9 * t)));
        }
    },
});
/** Last year's leaves. */
const oldLeaves: Prop = {
    w: 180, h: 120, often: 1.2,
    draw(plan, spot, angle, random) {
        for (const [n, color] of ["#a58d47", "#8b9c48", "#b67f45"].entries()) plan.add(color, spot, 210, (path) => {
            for (let k = n; k < 15; k += 3) addEllipse(path, ...frame(spot, angle)(300 * (random(k) - .5), 190 * (random(k + 20) - .5)), 17 + 8 * random(k + 40), 9, random(k + 60) * PI2);
        });
    },
};

/** A crack through the rock, with one that branches off. */
const rockCrack: Prop = {
    w: 860, h: 230,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), points = Array.from({ length: 11 }, (_, i): Spot => own(-820 + 164 * i, 190 * (random(i) - .5)));
        const forks = [[points[3], own(-200, 130), own(-80, 220)], [points[7], own(440, -120), own(600, -210)]];
        for (const [color, half] of [["#b0aea8", 30], ["#8f8d88", 15]] as const) {
            plan.add(color, spot, 880, (path) => addSplinter(path, points, (t) => half * Math.sin(Math.PI * (.05 + .9 * t))));
            for (const fork of forks) plan.add(color, spot, 880, (path) => addSplinter(path, fork, (t) => half * .7 * (1 - .9 * t)));
        }
    },
};
/** Rails that led to another quarry. */
const lostTrack: Prop = {
    w: 900, h: 130, wall: true, often: .9,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 60 * (random(0) - .5), way = (u: number): number => bend * Math.sin(u / 300);
        plan.add("#7d5c3c", spot, 900, (path) => {
            for (let k = 0; k < 20; k++) if (random(k + 1) > .16) {
                const u = -820 + 86 * k, tie = frame(own(u, way(u)), angle + .12 * (random(k + 30) - .5));
                addLine(path, [tie(0, -84), tie(0, 84)]);
            }
        }, 26);
        plan.add("#5d636c", spot, 900, (path) => {
            for (const v of [-50, 50]) {
                const from = random(60 + v) < .5 ? -800 : -540, to = random(61 + v) < .5 ? 790 : 560;
                addLine(path, Array.from({ length: 12 }, (_, i): Spot => own(from + (to - from) * i / 11, v + way(from + (to - from) * i / 11))));
            }
        }, 13);
    },
};
/** Blocks that were cut and never fetched. */
const cutBlocks: Prop = {
    w: 480, h: 300, often: 1.1,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), W = 236, H = 150;
        plan.add("#b9b7b1", spot, 520, closed([own(-430, -240), own(330, -250), own(330, -130), own(440, -130), own(430, 240), own(-300, 250), own(-300, 140), own(-440, 140)]));
        for (const [n, color] of ["#d6d4cd", "#918f8c"].entries()) plan.add(color, spot, 520, (path) => {
            for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
                const roll = random(3 * j + i), u = (i - 1 + (j % 2 ? .28 : -.14)) * W, v = (j - 1) * H;
                if (roll < .62 && (roll < .4 ? 0 : 1) === n) quad(own, u - W / 2 + 10, v - H / 2 + 10, u + W / 2 - 10, v + H / 2 - 10)(path);
            }
        });
    },
};
/** Scree below a cliff, the larger pieces nearer to it. */
export const scree = (...tones: readonly [string, string, string]): Prop => ({
    w: 460, h: 170, wall: true, often: 1.4,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (const [n, color] of tones.entries()) plan.add(color, spot, 500, (path) => {
            for (let k = n; k < 24; k += 3) {
                const down = random(k) ** 1.3, at0 = own(840 * (random(k + 30) - .5) * (1 - .3 * down), -150 + 300 * down), turn = random(k + 60) * PI2;
                addPolygon(path, ...at0, 6, turn, (i) => (52 - 34 * down) * (.72 + .4 * random(90 + k + i)));
            }
        });
    },
});
/** Where a boulder came down and broke. */
const impact: Prop = {
    w: 420, h: 420, often: .8,
    draw(plan, spot, angle, random) {
        const [x, y] = spot;
        plan.add("#b3b1ab", spot, 330, (path) => addLoop(path, blob(x, y, 250, 165)));
        plan.add("#a5a39d", spot, 230, (path) => addLoop(path, blob(x, y, 150, 166)));
        for (let k = 0; k < 7; k++) {
            const a = angle + (k + .6 * random(k)) * PI2 / 7, far = 250 + 160 * random(k + 9);
            plan.add("#8f8d88", spot, far + 10, (path) => addSplinter(path, [[x + 90 * Math.cos(a), y + 90 * Math.sin(a)], [x + far * .6 * Math.cos(a + .12), y + far * .6 * Math.sin(a + .12)], [x + far * Math.cos(a), y + far * Math.sin(a)]], (t) => 14 * (1 - t)));
        }
        for (let k = 0; k < 5; k++) {
            const at0: Spot = [x + 110 * (random(k + 20) - .5), y + 110 * (random(k + 30) - .5)];
            plan.add(k % 2 ? "#d1cfc9" : "#c4c2bb", at0, 70, (path) => addPolygon(path, ...at0, 5, random(k + 40) * PI2, (i) => 36 * (.7 + .5 * random(50 + 5 * k + i))));
        }
    },
};

/** How far the water came last time, with what it left. */
export const tideLine: Prop = {
    w: 820, h: 170,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), line = (off: number): Spot[] => Array.from({ length: 11 }, (_, i): Spot => own(-780 + 156 * i, off + 60 * Math.sin(i * 1.1 + 6 * random(0)) + 30 * (random(i + 1) - .5)));
        plan.add("#d6c492", spot, 840, (path) => addCurve(path, line(0)), 30);
        plan.add("#f3e6bd", spot, 840, (path) => addCurve(path, line(44)), 12);
        for (const [n, color] of ["#8a9a55", "#a58a5c"].entries()) plan.add(color, spot, 840, (path) => {
            for (let k = n; k < 12; k += 2) addBlade(path, ...own(-700 + 125 * k, 60 * Math.sin(k * .88 + 6 * random(0)) + 30 * (random(k + 20) - .5)), angle + 1.4 * (random(k + 30) - .5), 60 + 50 * random(k + 40), 11, 26 * (random(k + 50) - .5));
        });
    },
};
/** Wood the water has bleached. */
export const driftwood: Prop = {
    w: 330, h: 120, often: .9,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 50 * (random(0) - .5), trunk = [own(-300, 20), own(-90, bend), own(110, -bend), own(300, -24)], twig = [own(60, 0), own(140, -70), own(230, -96)];
        plan.add("#d0be8c", spot, 340, (path) => addSplinter(path, trunk, (t) => 48 * (1 - .5 * t)));
        for (const [color, share] of [["#9b815e", 1], ["#b59c78", .62]] as const) {
            plan.add(color, spot, 340, (path) => addSplinter(path, trunk, (t) => 33 * share * (1 - .62 * t)));
            plan.add(color, spot, 340, (path) => addSplinter(path, twig, (t) => 15 * share * (1 - .7 * t)));
        }
    },
};
/** Ripples in the sand. */
export const ripples = (dark: string, light: string): Prop => ({
    w: 340, h: 170, often: 1.2,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (const [n, color] of [dark, light].entries()) plan.add(color, spot, 370, (path) => {
            for (let k = 0; k < 4; k++) {
                const v = -130 + 82 * k + 16 * n, l = -310 + 150 * random(k), r = 310 - 150 * random(k + 9);
                addCurve(path, [own(l, v), own(l + (r - l) * .3, v - 26), own(l + (r - l) * .65, v + 22), own(r, v - 6)]);
            }
        }, n ? 9 : 14);
    },
});
/** Shells and a starfish. */
export const finds: Prop = {
    w: 180, h: 130,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), star = own(-90, 40 * random(0)), size = 38 + 14 * random(1);
        plan.add(random(2) < .5 ? "#e58f5e" : "#dd7873", star, 60, (path) => addPolygon(path, ...star, 10, random(3) * 6, (i) => (i % 2 ? size * .46 : size)));
        for (let k = 0; k < 2; k++) {
            const [x, y] = own(30 + 100 * k, 90 * (random(k + 4) - .5)), a = random(k + 6) * PI2, r = 25 + 10 * random(k + 8);
            plan.add("#fbf3e2", [x, y], 50, (path) => {
                path.moveTo(x - r * .5 * Math.cos(a), y - r * .5 * Math.sin(a));
                path.arc(x, y, r, a - 1.9, a + 1.9);
                path.closePath();
            });
            plan.add("#dcc9a4", [x, y], 50, (path) => { for (const b of [-.8, 0, .8]) addLine(path, [[x - r * .3 * Math.cos(a), y - r * .3 * Math.sin(a)], [x + r * .7 * Math.cos(a + b), y + r * .7 * Math.sin(a + b)]]); }, 6);
        }
    },
};

const ROCKY = [rockCrack, lostTrack, cutBlocks, scree("#a19f9a", "#d1cfc9", "#b0aea8"), impact, tuft("#8aa468", "#a3ba7c"), sunkStones("#d1cfc9", "#dbd9d3", "#a5a39d")];
/** What lies about between the places, by the ground. The sand around the lake has its own finds. */
export const fieldsDress = dressing("fields", {
    meadow: [oldLane("#a4b96a"), lostPlot, flowerPatch, fallenFence, tuft("#68a84e", "#93d873"), sunkStones("#c3c2bb", "#d1cfc9", "#6fae54")],
    grove: [oldLane("#7ba063", { base: "#b0965f", dark: "#a18854", light: "#bfa670" }), sunSpot, fallenTrunk("#37834b", "#6f5036", "#8a6647", "#48a261"), ferns, woodRoots("#37834b", "#7b5a3c", "#93704c"), oldLeaves, tuft("#33804a", "#55b06d"), sunkStones("#9fa79b", "#b1b8ab", "#37834b")],
    stone: ROCKY,
    "Boss Arena": ROCKY,
    shore: [tideLine, driftwood, ripples("#d3bf8a", "#f1e3b8"), finds, tuft("#96a65c", "#b0bd74")],
    Lakeside: [tideLine, driftwood, ripples("#d3bf8a", "#f1e3b8"), tuft("#96a65c", "#b0bd74")],
    desert: [driftwood, ripples("#cfae70", "#f0dca6")],
    nestsoil: [workerTrail, soilHeap, spilledGrain],
}, { Lakeside: .6, grove: 1.1, meadow: 1.5, nestsoil: 1.5, "Boss Arena": 1.1 });
