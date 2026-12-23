import type { Point } from "../../../shared/src/wallOutline";
import { hash, noise, wave } from "../../../shared/src/wavyOutline";
import { zoneMap } from "../../../shared/src/zoneMap";
import { addEllipse, addLine, addLobes, addPolygon, circle, scatter, Shape, type Part, type WorldRect } from "./groundShapes";
import type { ZoneId } from "./zoneTheme";

/** What makes a place recognisable: painted flat on its ground, below the water and the walls. */
export interface Landmark {
    readonly x: number;
    readonly y: number;
    /** Nothing of it lies further away than this. */
    readonly reach: number;
    paint(ctx: CanvasRenderingContext2D, area: WorldRect): void;
    /** Parts that lie on the lowest ground only, below the others. */
    paintUnder?(ctx: CanvasRenderingContext2D, area: WorldRect): void;
    /** Parts that lie on the water. */
    paintOver?(ctx: CanvasRenderingContext2D, area: WorldRect): void;
    /** Whether the usual litter has to stay away. */
    covers?(x: number, y: number, reach: number): boolean;
}

type Spot = readonly [number, number];
const PI2 = Math.PI * 2;
const CELL = 500;

const smooth = (loop: readonly Point[], strength: number): Shape => new Shape([loop.map(({ x, y }) => wave(x, y, strength))]);

/** Points along straight lines, at most `step` apart. */
function along(points: readonly Spot[], step: number, closed = false): Point[] {
    const out: Point[] = [];
    for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
        const [ax, ay] = points[i], [bx, by] = points[(i + 1) % points.length], n = Math.ceil(Math.hypot(bx - ax, by - ay) / step);
        for (let k = 0; k < n; k++) out.push({ x: ax + (bx - ax) * k / n, y: ay + (by - ay) * k / n });
    }
    if (!closed) out.push({ x: points[points.length - 1][0], y: points[points.length - 1][1] });
    return out;
}

/** Rounds the bends of a line. */
function bent(points: Point[], times = 3): Point[] {
    for (let n = 0; n < times; n++) {
        points = points.map((p, i) => i && i < points.length - 1
            ? { x: (points[i - 1].x + 2 * p.x + points[i + 1].x) / 4, y: (points[i - 1].y + 2 * p.y + points[i + 1].y) / 4 } : p);
    }
    return points;
}

function fill(ctx: CanvasRenderingContext2D, path: Path2D, color: string): void {
    ctx.fillStyle = color;
    ctx.fill(path);
}
function stroke(ctx: CanvasRenderingContext2D, path: Path2D, color: string, width: number): void {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(path);
}
/** A patch of other ground with the same band around it as between two grounds. */
function patch(ctx: CanvasRenderingContext2D, part: Part | null, color: string, band = 26): void {
    if (!part) return;
    if (!part.full && band) {
        ctx.globalAlpha = .5;
        stroke(ctx, part.path, color, 2 * band);
        ctx.globalAlpha = 1;
    }
    fill(ctx, part.path, color);
}

/** Whether one of the points lies within `reach` (at most a cell) of a spot. */
function nearTo(points: readonly Point[]): (x: number, y: number, reach: number) => boolean {
    const buckets = new Map<number, Point[]>(), key = (col: number, row: number): number => col * 4096 + row;
    for (const p of points) {
        const k = key(Math.floor(p.x / CELL), Math.floor(p.y / CELL)), bucket = buckets.get(k);
        if (bucket) bucket.push(p);
        else buckets.set(k, [p]);
    }
    return (x, y, reach) => {
        const col = Math.floor(x / CELL), row = Math.floor(y / CELL);
        for (let c = col - 1; c <= col + 1; c++) for (let r = row - 1; r <= row + 1; r++) {
            if (buckets.get(key(c, r))?.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < reach * reach)) return true;
        }
        return false;
    };
}

/** A band of constant width along a line; `half` may thin it out from point to point. */
function lane(line: readonly Point[], half: (p: Point, i: number) => number): Point[] {
    const sides = line.map((p, i) => {
        const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], length = Math.hypot(b.x - a.x, b.y - a.y), h = half(p, i);
        return { nx: (b.y - a.y) / length * h, ny: (a.x - b.x) / length * h };
    });
    return [...line.map((p, i) => ({ x: p.x + sides[i].nx, y: p.y + sides[i].ny })),
        ...line.map((p, i) => ({ x: p.x - sides[i].nx, y: p.y - sides[i].ny })).reverse()];
}
/** A round patch with a wavy edge. */
const blob = (x: number, y: number, radius: number, seed: number): Point[] => Array.from({ length: 40 }, (_, i) => {
    const a = i * PI2 / 40, r = radius * (1 + .18 * noise(x + 600 * Math.cos(a), y + 600 * Math.sin(a), 330, seed));
    return { x: x + r * Math.cos(a), y: y + r * Math.sin(a) };
});

const SOIL = { base: "#c9ad72", dark: "#bb9f66", light: "#d5bb83" };
/** Trodden earth: lanes and round places, with pebbles in them. */
function trodden(lines: readonly (readonly Point[])[], places: readonly { x: number; y: number; r: number }[], half: number) {
    const near = nearTo(lines.flat());
    const shape = new Shape([
        // A lane thins out towards its end
        ...lines.map((line) => lane(line, (p, i) => half * (1 + .3 * noise(p.x, p.y, 420, 61)) * Math.min(1, (line.length - i) / 12))),
        ...places.map(({ x, y, r }) => blob(x, y, r, 62)),
    ]);
    const inside = (x: number, y: number, reach: number): boolean => places.some((p) => Math.hypot(p.x - x, p.y - y) < p.r + reach) || near(x, y, half + reach);
    return {
        covers: (x: number, y: number, reach: number) => inside(x, y, reach + 34),
        paint(ctx: CanvasRenderingContext2D, area: WorldRect): void {
            if (!inside((area.l + area.r) / 2, (area.t + area.b) / 2, 390)) return;
            patch(ctx, shape.part(area), SOIL.base);
            const dark = new Path2D(), light = new Path2D();
            scatter(area, 110, 63, 30, (x, y, random) => {
                if (inside(x, y, -half * .5)) addPolygon(random(0) < .5 ? dark : light, x, y, 6, random(1) * PI2, 8 + 13 * random(2));
            });
            fill(ctx, dark, SOIL.dark);
            fill(ctx, light, SOIL.light);
        },
    };
}

/** Trodden paths that lead out of the entrance, and a board at the start of each. */
function trailhead(x: number, y: number, at: (col: number, row: number) => Spot): Landmark {
    const routes: Spot[][] = [
        // To the yard of the ranch, to the pit and to the shore, whose ground lies over their ends
        [[x, y], at(47.6, 45), at(47, 41), at(47, 37), at(44, 34), at(37, 31.2), at(30, 32), at(24.6, 33.6), at(21.6, 34.6), at(18.4, 34.9), at(15, 36)],
        [[x, y], at(47.4, 56), at(47, 60), at(45, 65), at(44.4, 71)],
        [[x, y], at(52.5, 50), at(55.5, 50.3), at(60, 50.6)],
    ];
    const lines = routes.map((route) => bent(along(route, 90), 30).map((p) => wave(p.x, p.y, .9)));
    const soil = trodden(lines, [{ x, y, r: 510 }], 92);
    const boards = lines.map((line) => {
        const from = line.findIndex((p) => Math.hypot(p.x - x, p.y - y) > 600), p = line[from], q = line[from + 2];
        const angle = Math.atan2(q.y - p.y, q.x - p.x);
        return { x: p.x + 225 * Math.sin(angle), y: p.y - 225 * Math.cos(angle), angle };
    });
    return {
        x: at(37.5, 51)[0], y: at(37.5, 51)[1], reach: 12200,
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

/** The yard of a farm where two lanes cross, with a field in each corner: wheat in the pens, cabbages, mown grass. */
function ranch(x: number, y: number, at: (col: number, row: number) => Spot): Landmark {
    const kinds = {
        cabbage: { base: "#a97f50", row: "#99713f", gap: 150, width: 58 },
        wheat: { base: "#d6bc68", row: "#c4a854", gap: 92, width: 34 },
        grass: { base: "#97cf74", row: "#8bc568", gap: 210, width: 105 },
    };
    const plots = ([
        [12.1, 33.1, 3.9, 3.9, 0, "wheat"], [17.9, 38.9, 3.9, 3.9, 0, "wheat"],
        [18.3, 32.2, 4.5, 3.8, .04, "cabbage"], [11.4, 39.4, 3.9, 3.6, -.05, "cabbage"],
        [13, 28.5, 3.4, 2, -.04, "grass"], [16.4, 43.5, 4, 1.9, .06, "grass"],
    ] as [number, number, number, number, number, keyof typeof kinds][]).map(([col, row, w, h, angle, kind], n) => {
        const [cx, cy] = at(col, row), hw = w * CELL / 2 - 40, hh = h * CELL / 2 - 40, cos = Math.cos(angle), sin = Math.sin(angle);
        const turn = (u: number, v: number): Spot => [cx + u * cos - v * sin, cy + u * sin + v * cos];
        const c = 70, edge = along([turn(-hw + c, -hh), turn(hw - c, -hh), turn(hw, -hh + c), turn(hw, hh - c), turn(hw - c, hh), turn(-hw + c, hh), turn(-hw, hh - c), turn(-hw, -hh + c)], 90, true);
        const rows = new Path2D(), heads = new Path2D(), hearts = new Path2D(), across = kind !== "wheat" || n % 2 === 0;
        const length = across ? hw : hh, width = across ? hh : hw, { gap } = kinds[kind], count = Math.floor((2 * width - 60) / gap);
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
    const line = (...points: Spot[]): Point[] => bent(along(points, 90), 24).map((p) => wave(p.x, p.y, .7));
    const yard = at(15, 36), soil = trodden([
        // One leads on to the pond, one into the woods
        line(yard, at(15.3, 32), at(15.6, 28.6), at(16.6, 25), at(17.4, 20.5), at(18.6, 16.6), at(17.4, 12.4)),
        line(yard, at(14.4, 39), at(13.9, 42), at(11.6, 45), at(11, 49)), line(yard, at(12.4, 36.6), at(9.6, 36.8)),
    ], [{ x: yard[0], y: yard[1], r: 430 }], 86);
    return {
        x, y: y - 3000, reach: 10500,
        covers: (px, py, reach) => soil.covers(px, py, reach) || plots.some(({ cx, cy, cos, sin, hw, hh }) => {
            const dx = px - cx, dy = py - cy;
            return Math.abs(dx * cos + dy * sin) < hw + reach + 60 && Math.abs(dy * cos - dx * sin) < hh + reach + 60;
        }),
        paintUnder: soil.paint,
        paint(ctx, area) {
            for (const { cx, cy, hw, hh, kind, shape, rows, heads, hearts } of plots) {
                const size = Math.hypot(hw, hh) + 120;
                if (cx - size > area.r || cx + size < area.l || cy - size > area.b || cy + size < area.t) continue;
                patch(ctx, shape.part(area), kinds[kind].base, 22);
                stroke(ctx, rows, kinds[kind].row, kinds[kind].width);
                if (kind !== "cabbage") continue;
                fill(ctx, heads, "#7cae4f");
                fill(ctx, hearts, "#98c667");
            }
        },
    };
}

/** Honeycombs grown into the forest floor. */
function hiveWood(x: number, y: number, at: (col: number, row: number) => Spot): Landmark {
    const R = 128, STEP = R * Math.sqrt(3);
    const combs = ([[81.2, 20.4, 3], [74.6, 20.8, 2], [86.6, 19.4, 2], [80.2, 26.2, 2], [83.4, 14.6, 2], [74.2, 16.2, 1], [87.4, 27.2, 2], [79.4, 12.4, 1], [88.6, 23.4, 1], [72.6, 24.2, 1]] as const)
        .map(([col, row, rings], n) => {
            const [cx, cy] = at(col, row), turn = hash(n, 5, 81) * 1.05;
            const shape = new Path2D(), honey = new Path2D(), dry = new Path2D(), hollow = new Path2D();
            for (let q = -rings; q <= rings; q++) for (let s = Math.max(-rings, -q - rings); s <= Math.min(rings, -q + rings); s++) {
                const edge = Math.max(Math.abs(q), Math.abs(s), Math.abs(q + s)) === rings, roll = hash(q, s, 82 + n);
                if (edge && roll < .38) continue;
                const u = STEP * (q + s / 2), v = STEP * s * Math.sqrt(3) / 2;
                const hx = cx + u * Math.cos(turn) - v * Math.sin(turn), hy = cy + u * Math.sin(turn) + v * Math.cos(turn);
                addPolygon(shape, hx, hy, 6, turn + Math.PI / 6, R + 20);
                addPolygon(roll < .62 ? honey : roll < .84 ? dry : hollow, hx, hy, 6, turn + Math.PI / 6, R - 24);
            }
            return { cx, cy, reach: STEP * rings + R + 40, shape, honey, dry, hollow };
        });
    return {
        x, y, reach: 6200,
        covers: (px, py, reach) => combs.some(({ cx, cy, reach: own }) => Math.hypot(px - cx, py - cy) < own * .93 + reach),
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

/** A star-shaped pit that goes down in steps, with splinters of crashers at the bottom. */
function crasherPit(x: number, y: number): Landmark {
    const star = (tip: number, inner: number, turn = Math.PI / 8): Shape => smooth(along(Array.from({ length: 16 }, (_, i): Spot => {
        const r = (i % 2 ? inner : tip) * CELL, a = turn + i * Math.PI / 8;
        return [x + r * Math.cos(a), y + r * Math.sin(a)];
    }), 80, true), .55);
    // The floor fills the eight arms from wall to wall
    const REACH = 14.4, HALF = 2.3, ARM = Math.PI / 4;
    const floor = smooth(along(Array.from({ length: 8 }, (_, i) => (i + .5) * ARM).flatMap((a): Spot[] => {
        const inner = HALF / Math.sin(ARM / 2), tip = Math.hypot(REACH, HALF), side = Math.atan2(HALF, REACH);
        return [[tip, a - side], [tip, a + side], [inner, a + ARM / 2]].map(([r, angle]) => [x + r * CELL * Math.cos(angle), y + r * CELL * Math.sin(angle)]);
    }), 80, true), .55);
    const steps = [
        { shape: star(9.4, 4.2), color: "#988e9d" },
        { shape: star(5.4, 2.7), color: "#7d7086" },
        { shape: star(2.7, 1.4), color: "#62536e" },
    ];
    return {
        x, y, reach: 7700,
        covers(px, py, reach) {
            const d = Math.hypot(px - x, py - y), a = ((Math.atan2(py - y, px - x) / ARM) % 1 + 1) % 1 * ARM - ARM / 2;
            return d < 6 * CELL + reach || Math.abs(d * Math.sin(a)) < HALF * CELL + reach + 70 && d * Math.cos(a) < REACH * CELL + reach + 70;
        },
        paint(ctx, area) {
            patch(ctx, floor.part(area), "#b1abb3");
            for (const { shape, color } of steps) patch(ctx, shape.part(area), color, 0);
            const splinters = [new Path2D(), new Path2D()];
            scatter(area, 270, 91, 110, (px, py, random) => {
                const d = Math.hypot(px - x, py - y) / CELL;
                if (d > 6 || random(0) > .8 - d * .1) return;
                const a = random(1) * PI2, size = 18 + 26 * random(2);
                addPolygon(splinters[random(3) < .5 ? 0 : 1], px, py, 3, a, (i) => size * (i ? .62 : 1.5));
            });
            fill(ctx, splinters[0], "#ab7aa6");
            fill(ctx, splinters[1], "#8f648d");
        },
    };
}

/** Starfish and shells on the beach around the lake. */
function lakeside(x: number, y: number): Landmark {
    // Finds in and around the part that was painted last
    let finds: Point[] = [];
    return {
        x, y, reach: 6500,
        covers: (px, py, reach) => finds.some((f) => Math.hypot(f.x - px, f.y - py) < 58 + reach),
        paint(ctx, area) {
            const map = zoneMap("fields"), stars = [new Path2D(), new Path2D()], shells = new Path2D(), ribs = new Path2D();
            finds = [];
            scatter(area, 470, 101, 150, (px, py, random) => {
                if (Math.hypot(px - x, py - y) > 6000 || random(0) > .56) return;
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
function pond(x: number, y: number, middle: Spot): Landmark {
    const [mx, my] = middle, pads: { x: number; y: number; r: number; a: number; bloom: boolean }[] = [];
    for (let i = 0; i < 60 && pads.length < 17; i++) {
        const a = hash(i, 1, 111) * PI2, d = Math.sqrt(hash(i, 2, 111)) * 1050, r = 62 + 58 * hash(i, 3, 111);
        const px = mx + d * Math.cos(a), py = my + d * Math.sin(a), { shores } = zoneMap("fields");
        if (!shores.isWall(px, py) || shores.near(px, py, r + 50) || pads.some((p) => Math.hypot(p.x - px, p.y - py) < p.r + r + 12)) continue;
        pads.push({ x: px, y: py, r, a: hash(i, 4, 111) * PI2, bloom: hash(i, 5, 111) < .4 });
    }
    return {
        x, y, reach: 4200,
        paint() {},
        paintOver(ctx) {
            for (const pad of pads) {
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

/** Stone cut out in square steps, with a track that leads down to it. */
function quarry(x: number, y: number, at: (col: number, row: number) => Spot): Landmark {
    const pit = (col: number, row: number, w: number, h: number, angle: number): Shape => {
        const [cx, cy] = at(col, row), corner = (u: number, v: number): Spot =>
            [cx + (u * w * Math.cos(angle) - v * h * Math.sin(angle)) * CELL / 2, cy + (u * w * Math.sin(angle) + v * h * Math.cos(angle)) * CELL / 2];
        return smooth(along([corner(-1, -1), corner(.35, -1), corner(.35, -.72), corner(1, -.72), corner(1, .6), corner(.62, .6), corner(.62, 1), corner(-.7, 1), corner(-.7, .7), corner(-1, .7)], 80, true), .14);
    };
    const TURN = -.1;
    const steps = [
        { shape: pit(15.2, 85.4, 11.6, 9.6, TURN), color: "#b9b7b1" },
        { shape: pit(14.8, 85.3, 8.4, 6.8, TURN), color: "#aeaca7" },
        { shape: pit(14.4, 85.2, 5.2, 4.2, TURN), color: "#a2a09c" },
    ];
    const track = bent(along([at(33, 87.6), at(28, 88.4), at(23, 88.4), at(19.6, 86.4), at(15.6, 85.4), at(12.8, 85.8)], 75), 24);
    const sleepers = new Path2D(), rails = new Path2D(), sides: [Spot[], Spot[]] = [[], []];
    track.forEach((p, i) => {
        const a = track[Math.max(0, i - 1)], b = track[Math.min(track.length - 1, i + 1)], length = Math.hypot(b.x - a.x, b.y - a.y);
        const nx = (b.y - a.y) / length, ny = (a.x - b.x) / length;
        addLine(sleepers, [[p.x + 86 * nx, p.y + 86 * ny], [p.x - 86 * nx, p.y - 86 * ny]]);
        sides[0].push([p.x + 50 * nx, p.y + 50 * ny]);
        sides[1].push([p.x - 50 * nx, p.y - 50 * ny]);
    });
    for (const side of sides) addLine(rails, side);
    const nearTrack = nearTo(track), middle = at(15.2, 85.4), cos = Math.cos(TURN), sin = Math.sin(TURN), W = 270, H = 170;
    const inside = (px: number, py: number, w: number, h: number): boolean =>
        Math.abs((px - middle[0]) * cos + (py - middle[1]) * sin) < w * CELL && Math.abs((py - middle[1]) * cos - (px - middle[0]) * sin) < h * CELL;
    return {
        x: at(20, 86)[0], y, reach: 7600,
        covers: (px, py, reach) => nearTrack(px, py, 130 + reach) || inside(px, py, 5.8 + reach / CELL, 4.8 + reach / CELL),
        paint(ctx, area) {
            for (const { shape, color } of steps) patch(ctx, shape.part(area), color, 0);
            // Stone that was cut into blocks in rows, some of them still lying there
            const blocks = [new Path2D(), new Path2D()], cx = (area.l + area.r) / 2 - middle[0], cy = (area.t + area.b) / 2 - middle[1];
            const u0 = cx * cos + cy * sin, v0 = cy * cos - cx * sin;
            for (let j = Math.floor((v0 - 600) / H); j * H < v0 + 600; j++) for (let i = Math.floor((u0 - 700) / W); i * W < u0 + 700; i++) {
                const u = (i + (j % 2 ? .5 : 0)) * W, v = j * H, px = middle[0] + u * cos - v * sin, py = middle[1] + u * sin + v * cos;
                // Whole rows of them in some places, hardly any in others
                const some = noise(px, py, 1100, 122) + (hash(i, j, 121) - .5) * .7;
                if (Math.abs(some) < .34 || !inside(px, py, 5.2, 4.2) || nearTrack(px, py, 290)) continue;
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

/** The landmarks of a zone by the names of its spawn areas. */
export function landmarks(zoneId: ZoneId): Landmark[] {
    const { cells, boss, width, height, size, checkpoints } = zoneMap(zoneId);
    const at = (col: number, row: number): Spot => [col * size - width / 2, row * size - height / 2];
    const makers: Record<string, (x: number, y: number) => Landmark> = {
        "Trailhead": () => trailhead(checkpoints[0].x, checkpoints[0].y, at),
        "Square Ranch": (x, y) => ranch(x, y, at),
        "Pond": (x, y) => pond(x, y, at(12.5, 10.5)),
        "Hive Wood": (x, y) => hiveWood(x, y, at),
        "Crasher Pit": () => crasherPit(...at(37, 72.5)),
        "Lakeside": () => lakeside(...at(80, 64)),
        "Old Quarry": (x, y) => quarry(x, y, at),
        "Boss Arena": () => bossArena(boss.x, boss.y, boss.radius),
    };
    return Object.entries(makers).flatMap(([name, make]) => {
        const own = cells.filter((c) => c.area?.name?.en === name);
        const mean = (key: "x" | "y"): number => own.reduce((sum, c) => sum + c[key], 0) / own.length;
        return own.length ? [make(mean("x"), mean("y"))] : [];
    });
}
