import type { Point, WallOutline } from "../../../shared/src/wallOutline";
import { hash } from "../../../shared/src/wavyOutline";

/** A part of the ground in world units. */
export interface WorldRect {
    readonly l: number;
    readonly t: number;
    readonly r: number;
    readonly b: number;
}

const PI2 = Math.PI * 2;
/** Shapes go on this far outside the box they are cut to, so that no line along their cut shows inside it. */
const MARGIN = 130;
const STRIPS = 24;

/** The part of a closed loop on one side of a line (Sutherland–Hodgman). */
function cut(loop: readonly Point[], axis: "x" | "y", limit: number, side: 1 | -1): Point[] {
    const out: Point[] = [];
    for (let i = 0, a = loop[loop.length - 1]; i < loop.length; i++) {
        const b = loop[i], da = (a[axis] - limit) * side, db = (b[axis] - limit) * side;
        if (da > 0 !== db > 0) {
            const t = da / (da - db);
            out.push(axis === "x" ? { x: limit, y: a.y + (b.y - a.y) * t } : { x: a.x + (b.x - a.x) * t, y: limit });
        }
        if (db > 0) out.push(b);
        a = b;
    }
    return out;
}

/** Adds a loop with soft bends. Points for which `sharp` holds stay corners. */
export function addLoop(path: Path2D, loop: readonly Point[], sharp: (p: Point) => boolean = () => false): void {
    if (loop.length < 3) return;
    const middle = (a: Point, b: Point): [number, number] => [(a.x + b.x) / 2, (a.y + b.y) / 2];
    path.moveTo(...middle(loop[loop.length - 1], loop[0]));
    for (let i = 0; i < loop.length; i++) {
        const p = loop[i], next = middle(p, loop[(i + 1) % loop.length]);
        if (sharp(p)) {
            path.lineTo(p.x, p.y);
            path.lineTo(...next);
        } else path.quadraticCurveTo(p.x, p.y, ...next);
    }
    path.closePath();
}

/** What of a shape lies in a box. */
export interface Part {
    readonly path: Path2D;
    /** No edge anywhere near: the whole box is covered. */
    readonly full: boolean;
}

/** A large shape with soft bends, cut to one cell of the ground at a time, as drawing all of it for each cell is slow. */
export class Shape {
    private readonly strips = new Map<number, Point[][]>();
    /** Loops that run clockwise are filled; with `outside`, so is everything around the loops that run the other way. */
    public constructor(private readonly loops: readonly (readonly Point[])[], private readonly outside = false) {}

    /** What lies in the box, or null if nothing does. */
    public part({ l, t, r, b }: WorldRect): Part | null {
        l -= MARGIN; t -= MARGIN; r += MARGIN; b += MARGIN;
        // Neighbours in a row share the loops cut to the height of the row.
        const key = t * 1e5 + b;
        let strip = this.strips.get(key);
        if (!strip) {
            strip = this.loops.map((loop) => cut(cut(loop, "y", t, 1), "y", b, -1)).filter((loop) => loop.length > 2);
            if (this.strips.size >= STRIPS) this.strips.delete(this.strips.keys().next().value!);
            this.strips.set(key, strip);
        }
        const path = new Path2D(), onCut = ({ x, y }: Point): boolean => x === l || x === r || y === t || y === b;
        let edges = false, layers = 0;
        if (this.outside) {
            path.rect(l, t, r - l, b - t);
            layers = 1;
        }
        for (const whole of strip) {
            const loop = cut(cut(whole, "x", l, 1), "x", r, -1);
            if (loop.length < 3) continue;
            addLoop(path, loop, onCut);
            if (loop.some((p) => !onCut(p))) edges = true;
            // Without a point inside, the loop goes all around the box or misses it.
            else layers += Math.round(loop.reduce((sum, p, i) => {
                const q = loop[(i + 1) % loop.length];
                return sum + p.x * q.y - q.x * p.y;
            }, 0) / 2 / (r - l) / (b - t));
        }
        return edges || layers ? { path, full: !edges } : null;
    }
}

/** The loop moved to its right by `distance`, which has to be less than its bends are wide. */
export function inset(loop: readonly Point[], distance: number): Point[] {
    return loop.map((p, i) => {
        let a = loop[(i || loop.length) - 1], b = loop[(i + 1) % loop.length];
        // Where several points of an outline were pushed to the same spot, those further on tell its direction
        for (let k = 2; k < 5 && Math.hypot(b.x - a.x, b.y - a.y) < 1; k++) [a, b] = [loop[(i - k + loop.length) % loop.length], loop[(i + k) % loop.length]];
        const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return { x: p.x - (b.y - a.y) / length * distance, y: p.y + (b.x - a.x) / length * distance };
    });
}

/** The solid side of an outline. */
export class Region {
    private readonly shape: Shape;
    private readonly inner: Shape;
    private edge: Rim | undefined;
    /** `inner` is the same without a seam of `seam` units along its edge. */
    public constructor(public readonly outline: WallOutline, seam = 0) {
        this.shape = new Shape(outline.loops, true);
        this.inner = seam ? new Shape(outline.loops.map((loop) => inset(loop, seam)), true) : this.shape;
    }

    /** Made when it is first asked for: most regions have no use for it. */
    public get rim(): Rim { return this.edge ??= new Rim(this.outline); }
    public has(x: number, y: number): boolean { return this.outline.isWall(x, y); }
    public part(area: WorldRect): Part | null {
        const { l, t, r, b } = area;
        return this.outline.mayTouch(l - MARGIN, t - MARGIN, r + MARGIN, b + MARGIN) ? this.shape.part(area) : null;
    }
    public innerPart(area: WorldRect): Part | null { return this.inner.part(area); }
}

/** A place on the edge of a wall with the direction into it, and its number along that edge. */
export interface RimSpot {
    readonly x: number;
    readonly y: number;
    readonly nx: number;
    readonly ny: number;
    readonly n: number;
}
const RUN = 10;

/** The edge of the walls for what follows it: bands of any width, and things that stand in a row along it. */
export class Rim {
    private readonly runs: { readonly box: WorldRect; readonly points: readonly Point[] }[] = [];
    private readonly rows = new Map<number, readonly RimSpot[]>();

    public constructor(private readonly outline: WallOutline) {
        for (const loop of outline.loops) for (let i = 0; i < loop.length; i += RUN) {
            const points = [...loop.slice(i, i + RUN), loop[(i + RUN < loop.length ? i + RUN : 0)]], xs = points.map((p) => p.x), ys = points.map((p) => p.y);
            this.runs.push({ points, box: { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) } });
        }
    }

    /** The edge where it comes within `reach` of the box, as a line. Drawn 2 × w wide it covers what lies up to w away from it. */
    public line({ l, t, r, b }: WorldRect, reach: number): Path2D {
        const path = new Path2D();
        for (const { box, points } of this.runs) if (box.l < r + reach && box.r > l - reach && box.t < b + reach && box.b > t - reach) points.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
        return path;
    }

    /** Visits places about `gap` units apart that lie within `reach` of the box. */
    public along({ l, t, r, b }: WorldRect, gap: number, reach: number, visit: (spot: RimSpot) => void): void {
        let row = this.rows.get(gap);
        if (!row) this.rows.set(gap, row = this.outline.loops.flatMap((loop) => evenly(loop, gap)).map((spot, n) => ({ ...spot, n })));
        for (const spot of row) if (spot.x > l - reach && spot.x < r + reach && spot.y > t - reach && spot.y < b + reach) visit(spot);
    }
}
/** Places along a loop, all equally far apart, with the direction to its right. */
function evenly(loop: readonly Point[], gap: number): Omit<RimSpot, "n">[] {
    const lengths = loop.map((p, i) => {
        const q = loop[(i + 1) % loop.length];
        return Math.hypot(q.x - p.x, q.y - p.y);
    });
    const total = lengths.reduce((sum, d) => sum + d, 0), count = Math.max(3, Math.round(total / gap)), points: Point[] = [];
    for (let i = 0, passed = 0, k = 0; k < count; k++) {
        const target = k * total / count;
        while (passed + lengths[i] < target) passed += lengths[i++];
        const p = loop[i], q = loop[(i + 1) % loop.length], f = (target - passed) / lengths[i];
        points.push({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f });
    }
    return points.map(({ x, y }, k) => {
        const a = points[(k || count) - 1], b = points[(k + 1) % count], length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return { x, y, nx: (a.y - b.y) / length, ny: (b.x - a.x) / length };
    });
}

/** Lines through a square of the contour grid by which of its corners are inside (top left 8, top right 4, bottom right 2, bottom left 1). */
const [TOP, RIGHT, BOTTOM, LEFT] = [0, 1, 2, 3];
const LINES: readonly (readonly (readonly [number, number])[])[] = [
    [], [[BOTTOM, LEFT]], [[RIGHT, BOTTOM]], [[RIGHT, LEFT]], [[TOP, RIGHT]], [[TOP, RIGHT], [BOTTOM, LEFT]], [[TOP, BOTTOM]], [[TOP, LEFT]],
    [[LEFT, TOP]], [[BOTTOM, TOP]], [[LEFT, TOP], [RIGHT, BOTTOM]], [[RIGHT, TOP]], [[LEFT, RIGHT]], [[BOTTOM, RIGHT]], [[LEFT, BOTTOM]], [],
];

/** The parts of a box in which `value` is positive, with soft edges that go on unbroken in the box next to it. */
export function contour({ l, t, r, b }: WorldRect, step: number, value: (x: number, y: number) => number): Path2D {
    const left = Math.floor(l / step) - 3, top = Math.floor(t / step) - 3;
    const cols = Math.ceil(r / step) + 4 - left, rows = Math.ceil(b / step) + 4 - top;
    const values = new Float32Array(cols * rows).fill(-1);
    // The outermost points stay outside, which closes every loop.
    for (let j = 1; j < rows - 1; j++) for (let i = 1; i < cols - 1; i++) values[j * cols + i] = value((left + i) * step, (top + j) * step);
    // Sides of the squares: the one to the right of grid point n is 2n, the one below it 2n + 1.
    const next = new Int32Array(2 * cols * rows).fill(-1);
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
        const n = j * cols + i;
        const mask = Number(values[n] > 0) * 8 + Number(values[n + 1] > 0) * 4 + Number(values[n + cols + 1] > 0) * 2 + Number(values[n + cols] > 0);
        if (mask === 0 || mask === 15) continue;
        const sides = [2 * n, 2 * (n + 1) + 1, 2 * (n + cols), 2 * n + 1];
        for (const [from, to] of LINES[mask]) next[sides[from]] = sides[to];
    }
    const point = (side: number): Point => {
        const n = side >> 1, down = side & 1, a = values[n], c = values[down ? n + cols : n + 1], f = a / (a - c);
        return { x: (left + n % cols + (down ? 0 : f)) * step, y: (top + Math.floor(n / cols) + (down ? f : 0)) * step };
    };
    const path = new Path2D();
    for (let start = 0; start < next.length; start++) {
        const loop: Point[] = [];
        for (let side = start; next[side] >= 0;) {
            const to = next[side];
            next[side] = -1;
            loop.push(point(side));
            side = to;
        }
        addLoop(path, loop);
    }
    return path;
}

/** Visits one random spot per square of `gap` units, also those just outside the box whose shape may reach into it. */
export function scatter(
    { l, t, r, b }: WorldRect,
    gap: number,
    seed: number,
    reach: number,
    visit: (x: number, y: number, random: (n: number) => number) => void
): void {
    for (let j = Math.floor((t - reach) / gap); j * gap < b + reach; j++) for (let i = Math.floor((l - reach) / gap); i * gap < r + reach; i++) {
        const x = (i + hash(i, j, seed)) * gap, y = (j + hash(i, j, seed + 1)) * gap;
        if (x < l - reach || x > r + reach || y < t - reach || y > b + reach) continue;
        visit(x, y, (n) => hash(i, j, seed + 2 + n));
    }
}

export function addEllipse(path: Path2D, x: number, y: number, rx: number, ry: number, angle = 0): void {
    path.moveTo(x + rx * Math.cos(angle), y + rx * Math.sin(angle));
    path.ellipse(x, y, rx, ry, angle, 0, PI2);
}

/** A regular polygon, or with `radius` as a function one whose corners differ. */
export function addPolygon(path: Path2D, x: number, y: number, sides: number, angle: number, radius: number | ((corner: number) => number)): void {
    for (let i = 0; i < sides; i++) {
        const a = angle + i * PI2 / sides, r = typeof radius === "number" ? radius : radius(i);
        if (i) path.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
        else path.moveTo(x + r * Math.cos(a), y + r * Math.sin(a));
    }
    path.closePath();
}

export function addLine(path: Path2D, points: readonly (readonly [number, number])[]): void {
    points.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
}

/** A line with soft bends. */
export function addCurve(path: Path2D, points: readonly (readonly [number, number])[]): void {
    path.moveTo(...points[0]);
    for (let i = 1; i < points.length - 1; i++) {
        const [x, y] = points[i], [nx, ny] = points[i + 1], last = i === points.length - 2;
        path.quadraticCurveTo(x, y, last ? nx : (x + nx) / 2, last ? ny : (y + ny) / 2);
    }
}

/** A strip along a line whose half width changes from its start (0) to its end (1): a root, a rib, a scratch. */
export function addStrip(path: Path2D, points: readonly (readonly [number, number])[], half: (along: number) => number): void {
    const sides: [Point[], Point[]] = [[], []], last = points.length - 1;
    points.forEach(([x, y], i) => {
        const [ax, ay] = points[Math.max(0, i - 1)], [bx, by] = points[Math.min(last, i + 1)], h = half(i / last) / Math.hypot(bx - ax, by - ay);
        sides[0].push({ x: x + (by - ay) * h, y: y - (bx - ax) * h });
        sides[1].unshift({ x: x - (by - ay) * h, y: y + (bx - ax) * h });
    });
    addLoop(path, [...sides[0], ...sides[1]]);
}

/** The same with corners instead of bends: a crack or a vein in rock. */
export function addSplinter(path: Path2D, points: readonly (readonly [number, number])[], half: (along: number) => number): void {
    const last = points.length - 1, sides: [[number, number][], [number, number][]] = [[], []];
    points.forEach(([x, y], i) => {
        const [ax, ay] = points[Math.max(0, i - 1)], [bx, by] = points[Math.min(last, i + 1)], h = Math.max(.1, half(i / last)) / Math.hypot(bx - ax, by - ay);
        sides[0].push([x + (by - ay) * h, y - (bx - ax) * h]);
        sides[1].unshift([x - (by - ay) * h, y + (bx - ax) * h]);
    });
    addLine(path, [...sides[0], ...sides[1]]);
    path.closePath();
}

/** The crown of the Citadel around (u, v), `size` from its middle to its side. `at` turns it with what it is drawn on. */
export function addCrown(path: Path2D, at: (u: number, v: number) => readonly [number, number], u: number, v: number, size: number): void {
    const spot = (a: number, b: number): readonly [number, number] => at(u + a * size, v + b * size);
    addLine(path, [spot(-.8, .5), spot(-1, -.35), spot(-.5, .08), spot(0, -.62), spot(.5, .08), spot(1, -.35), spot(.8, .5)]);
    path.closePath();
    addLine(path, [spot(-.8, .6), spot(.8, .6), spot(.8, .8), spot(-.8, .8)]);
    path.closePath();
    for (const [a, b] of [[-1, -.5], [0, -.8], [1, -.5]]) addEllipse(path, ...spot(a, b), size * .12, size * .12);
}

/** A round shape with an uneven edge. */
export function addPebble(path: Path2D, x: number, y: number, r: number, random: (n: number) => number): void {
    const turn = random(0) * PI2;
    addLoop(path, Array.from({ length: 7 }, (_, i) => {
        const a = turn + i * PI2 / 7, d = r * (.86 + .4 * random(1 + i));
        return { x: x + d * Math.cos(a), y: y + d * Math.sin(a) };
    }));
}

/** A narrow leaf from its foot to its tip, its middle moved to one side by `bend`. */
export function addBlade(path: Path2D, x: number, y: number, angle: number, length: number, width: number, bend = 0): void {
    const cos = Math.cos(angle), sin = Math.sin(angle), tx = x + length * cos, ty = y + length * sin;
    const side = (v: number): [number, number] => [x + length * .45 * cos - v * sin, y + length * .45 * sin + v * cos];
    path.moveTo(x, y);
    path.quadraticCurveTo(...side(bend + width), tx, ty);
    path.quadraticCurveTo(...side(bend - width), x, y);
    path.closePath();
}

/** A closed loop as a row of leafy lobes that bulge out by about a fifth of their width. The loop has its inside on the right. */
export function addLobes(path: Path2D, loop: readonly Point[], width: number): void {
    const lengths = loop.map((p, i) => {
        const q = loop[(i + 1) % loop.length];
        return Math.hypot(q.x - p.x, q.y - p.y);
    });
    const total = lengths.reduce((sum, d) => sum + d, 0), count = Math.max(5, Math.round(total / width));
    const ends: Point[] = [];
    for (let i = 0, passed = 0, k = 0; k < count; k++) {
        const target = k * total / count;
        while (passed + lengths[i] < target) passed += lengths[i++];
        const p = loop[i], q = loop[(i + 1) % loop.length], f = (target - passed) / lengths[i];
        ends.push({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f });
    }
    path.moveTo(ends[0].x, ends[0].y);
    for (let k = 0; k < count; k++) {
        const a = ends[k], b = ends[(k + 1) % count], out = .46;
        const x = (a.x + b.x) / 2 + (b.y - a.y) * out, y = (a.y + b.y) / 2 - (b.x - a.x) * out;
        path.quadraticCurveTo(x, y, b.x, b.y);
    }
    path.closePath();
}

/** A round bush seen from above, for `addLobes`. */
export function circle(x: number, y: number, r: number, turn = 0): Point[] {
    return Array.from({ length: 32 }, (_, i) => ({ x: x + r * Math.cos(turn + i * PI2 / 32), y: y + r * Math.sin(turn + i * PI2 / 32) }));
}

/** Visits cells with six sides that cover a box, `w` units wide and `h` from one row to the next: columns, or earth that has dried. They get more crooked with `uneven`, up to about 1. */
export function honeycomb({ l, t, r, b }: WorldRect, w: number, h: number, uneven: number, seed: number, visit: (corners: readonly (readonly [number, number])[], random: (n: number) => number) => void): void {
    // The corners between two rows go up and down in turn
    const corner = (k: number, j: number): [number, number] => [(k + uneven * (hash(k, j, seed) - .5)) * w / 2, (j + ((k + j) & 1 ? -.17 : .17) + .55 * uneven * (hash(k, j, seed + 1) - .5)) * h];
    for (let j = Math.floor(t / h) - 1; j * h < b + h / 2; j++) for (let i = Math.floor(l / w) - 1; i * w < r + w / 2; i++) {
        const k = 2 * i + (j & 1);
        visit([corner(k, j), corner(k + 1, j), corner(k + 2, j), corner(k + 2, j + 1), corner(k + 1, j + 1), corner(k, j + 1)], (n) => hash(i, j, seed + 2 + n));
    }
}

/** Visits triangles that cover a box, their corners about `step` units apart. Each has a random number of its own. */
export function facets({ l, t, r, b }: WorldRect, step: number, seed: number, visit: (corners: readonly (readonly [number, number])[], random: number) => void): void {
    const corner = (i: number, j: number): [number, number] => [(i + .6 * hash(i, j, seed)) * step, (j + .6 * hash(i, j, seed + 1)) * step];
    for (let j = Math.floor(t / step) - 1; j * step < b; j++) for (let i = Math.floor(l / step) - 1; i * step < r; i++) {
        const [p, q, s, u] = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)];
        for (const [k, facet] of (hash(i, j, seed + 2) < .5 ? [[p, q, s], [p, s, u]] : [[p, q, u], [q, s, u]]).entries()) visit(facet, hash(i, j, seed + 3 + k));
    }
}

/** Covers a box with triangles whose corners lie about `step` units apart. Two of five keep the colour below them, the others share `colors`. */
export function paintFacets(ctx: CanvasRenderingContext2D, area: WorldRect, step: number, seed: number, colors: readonly [string, string, string]): void {
    const tones = colors.map(() => new Path2D());
    facets(area, step, seed, (corners, random) => {
        const tone = tones[Math.floor(random * 5)];
        if (!tone) return;
        addLine(tone, corners);
        tone.closePath();
    });
    tones.forEach((tone, n) => {
        ctx.fillStyle = colors[n];
        ctx.fill(tone);
    });
}
