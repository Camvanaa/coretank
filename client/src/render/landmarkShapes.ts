import type { Point } from "../../../shared/src/wallOutline";
import { noise, wave } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { addEllipse, addLine, addPolygon, scatter, Shape, type Part, type WorldRect } from "./groundShapes";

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
    /** Parts that belong to a wall: what a machine or a column looks like from above. */
    paintTop?(ctx: CanvasRenderingContext2D, area: WorldRect): void;
    /** Whether the usual litter has to stay away. */
    covers?(x: number, y: number, reach: number): boolean;
}

export type Spot = readonly [number, number];
/** Turns a place on the map, in cells, into units. */
export type At = (col: number, row: number) => Spot;
/** Makes the landmark of a spawn area from the middle of its cells. */
export type LandmarkMakers = Readonly<Record<string, (middle: Spot, at: At, map: ZoneMap) => Landmark>>;
export const PI2 = Math.PI * 2;
export const CELL = 500;

/** Turns places relative to a spot, measured along and across an angle, into places on the map. */
export const frame = ([x, y]: Spot, angle: number) => (u: number, v: number): Spot => [x + u * Math.cos(angle) - v * Math.sin(angle), y + u * Math.sin(angle) + v * Math.cos(angle)];
export const closed = (points: readonly Spot[]) => (path: Path2D): void => {
    addLine(path, points);
    path.closePath();
};
export interface Disc { readonly x: number; readonly y: number; readonly r: number }
/** Keeps the litter off some round places. Many of them are sorted into blocks at the first question. */
export const inDiscs = (discs: readonly Disc[]) => {
    const blocks = new Map<number, Disc[]>(), block = (v: number): number => Math.floor(v / (4 * CELL)) + 1024;
    return (x: number, y: number, reach: number): boolean => {
        const hit = (d: Disc): boolean => (d.x - x) ** 2 + (d.y - y) ** 2 < (d.r + reach) ** 2;
        if (discs.length < 12) return discs.some(hit);
        if (!blocks.size) for (const d of discs) for (let i = block(d.x - d.r); i <= block(d.x + d.r); i++) for (let j = block(d.y - d.r); j <= block(d.y + d.r); j++) {
            const key = i * 4096 + j, own = blocks.get(key);
            if (own) own.push(d);
            else blocks.set(key, [d]);
        }
        for (let i = block(x - reach); i <= block(x + reach); i++) for (let j = block(y - reach); j <= block(y + reach); j++) if (blocks.get(i * 4096 + j)?.some(hit)) return true;
        return false;
    };
};

export const smooth = (loop: readonly Point[], strength: number): Shape => new Shape([loop.map(({ x, y }) => wave(x, y, strength))]);

/** Points along straight lines, at most `step` apart. */
export function along(points: readonly Spot[], step: number, closed = false): Point[] {
    const out: Point[] = [];
    for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
        const [ax, ay] = points[i], [bx, by] = points[(i + 1) % points.length], n = Math.ceil(Math.hypot(bx - ax, by - ay) / step);
        for (let k = 0; k < n; k++) out.push({ x: ax + (bx - ax) * k / n, y: ay + (by - ay) * k / n });
    }
    if (!closed) out.push({ x: points[points.length - 1][0], y: points[points.length - 1][1] });
    return out;
}

/** Rounds the bends of a line. */
export function bent(points: Point[], times = 3): Point[] {
    for (let n = 0; n < times; n++) {
        points = points.map((p, i) => i && i < points.length - 1
            ? { x: (points[i - 1].x + 2 * p.x + points[i + 1].x) / 4, y: (points[i - 1].y + 2 * p.y + points[i + 1].y) / 4 } : p);
    }
    return points;
}

export function fill(ctx: CanvasRenderingContext2D, path: Path2D, color: string): void {
    ctx.fillStyle = color;
    ctx.fill(path);
}
export function stroke(ctx: CanvasRenderingContext2D, path: Path2D, color: string, width: number): void {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(path);
}
/** A patch of other ground with the same band around it as between two grounds. */
export function patch(ctx: CanvasRenderingContext2D, part: Part | null, color: string, band = 26): void {
    if (!part) return;
    if (!part.full && band) {
        ctx.globalAlpha = .5;
        stroke(ctx, part.path, color, 2 * band);
        ctx.globalAlpha = 1;
    }
    fill(ctx, part.path, color);
}

/** Whether one of the points lies within `reach` (at most a cell) of a spot. */
export function nearTo(points: readonly Point[]): (x: number, y: number, reach: number) => boolean {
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
export function lane(line: readonly Point[], half: (p: Point, i: number) => number): Point[] {
    const sides = line.map((p, i) => {
        const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], length = Math.hypot(b.x - a.x, b.y - a.y), h = half(p, i);
        return { nx: (b.y - a.y) / length * h, ny: (a.x - b.x) / length * h };
    });
    return [...line.map((p, i) => ({ x: p.x + sides[i].nx, y: p.y + sides[i].ny })),
        ...line.map((p, i) => ({ x: p.x - sides[i].nx, y: p.y - sides[i].ny })).reverse()];
}
/** A round patch with a wavy edge. */
export const blob = (x: number, y: number, radius: number, seed: number): Point[] => Array.from({ length: 40 }, (_, i) => {
    const a = i * PI2 / 40, r = radius * (1 + .18 * noise(x + 600 * Math.cos(a), y + 600 * Math.sin(a), 330, seed));
    return { x: x + r * Math.cos(a), y: y + r * Math.sin(a) };
});

export const SOIL = { base: "#c9ad72", dark: "#bb9f66", light: "#d5bb83" };
/** Trodden earth: lanes and round places, with pebbles in them. */
export function trodden(lines: readonly (readonly Point[])[], places: readonly { x: number; y: number; r: number }[], half: number, soil = SOIL) {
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
            patch(ctx, shape.part(area), soil.base);
            const dark = new Path2D(), light = new Path2D();
            scatter(area, 110, 63, 30, (x, y, random) => {
                if (inside(x, y, -half * .5)) addPolygon(random(0) < .5 ? dark : light, x, y, 6, random(1) * PI2, 8 + 13 * random(2));
            });
            fill(ctx, dark, soil.dark);
            fill(ctx, light, soil.light);
        },
    };
}

/** Shapes that never change, each in one colour, painted in the order they were added. */
export class Drawing {
    private readonly parts: { x: number; y: number; reach: number; color: string; line: number; build: (path: Path2D) => void; path?: Path2D }[] = [];

    /** Nothing of the shape may lie further than `reach` from the spot. With `line` it is drawn as lines of that width. */
    public add(color: string, [x, y]: Spot, reach: number, build: (path: Path2D) => void, line = 0): this {
        this.parts.push({ x, y, reach: reach + line, color, line, build });
        return this;
    }

    public paint(ctx: CanvasRenderingContext2D, { l, t, r, b }: WorldRect): void {
        for (const part of this.parts) {
            const { x, y, reach, color, line } = part;
            if (x - reach > r || x + reach < l || y - reach > b || y + reach < t) continue;
            if (!part.path) part.build(part.path = new Path2D());
            if (line) stroke(ctx, part.path, color, line);
            else fill(ctx, part.path, color);
        }
    }
}

/** A place in units, in the cells in which a plan takes its places. */
export const inCells = ({ at }: Plan, [x, y]: Spot): Spot => {
    const [x0, y0] = at(0, 0);
    return [(x - x0) / CELL, (y - y0) / CELL];
};

/** Left, top, right, bottom in cells. */
export type Box = readonly [number, number, number, number];

/** A drawing on the grid of the map. */
export class Plan extends Drawing {
    public constructor(public readonly at: At) { super(); }

    /** One path per box, as only those in view are drawn. */
    public boxes(color: string, ...boxes: readonly Box[]): this {
        for (const [l, t, r, b] of boxes) {
            const [x, y] = this.at(l, t), w = (r - l) * CELL, h = (b - t) * CELL;
            this.add(color, this.at((l + r) / 2, (t + b) / 2), Math.max(w, h) / 2 + 1, (path) => path.rect(x, y, w, h));
        }
        return this;
    }
    public line(color: string, width: number, ...points: readonly Spot[]): this {
        const cols = points.map(([col]) => col), rows = points.map(([, row]) => row), l = Math.min(...cols), r = Math.max(...cols), t = Math.min(...rows), b = Math.max(...rows);
        return this.add(color, this.at((l + r) / 2, (t + b) / 2), Math.max(r - l, b - t) / 2 * CELL, (path) => addLine(path, points.map(([col, row]) => this.at(col, row))), width);
    }
    public disc(color: string, middle: Spot, r: number): this {
        return this.add(color, this.at(...middle), r, (path) => addEllipse(path, ...this.at(...middle), r, r));
    }
    public ring(color: string, middle: Spot, r: number, width: number): this {
        return this.add(color, this.at(...middle), r, (path) => addEllipse(path, ...this.at(...middle), r, r), width);
    }
    /** Stones along a circle, the part of it each covers in radians. `keep` leaves some of them out. */
    public arch(color: string, middle: Spot, from: number, to: number, stones: readonly (readonly [number, number])[]): this {
        const [x, y] = this.at(...middle);
        for (const [a, b] of stones) {
            const m = (a + b) / 2, r = (from + to) / 2;
            this.add(color, [x + r * Math.cos(m), y + r * Math.sin(m)], (to - from) / 2 + to * (b - a) / 2 + 2, (path) => {
                path.moveTo(x + to * Math.cos(a), y + to * Math.sin(a));
                path.arc(x, y, to, a, b);
                path.arc(x, y, from, b, a, true);
                path.closePath();
            });
        }
        return this;
    }
}

export const inBoxes = (at: At, boxes: readonly Box[]) => {
    const own = boxes.map(([l, t, r, b]) => [...at(l, t), ...at(r, b)] as const);
    return (x: number, y: number, reach: number): boolean => own.some(([l, t, r, b]) => x > l - reach && x < r + reach && y > t - reach && y < b + reach);
};
/** Whether a place is on open ground, `reach` units from walls and water. */
export const onGround = ({ shores }: ZoneMap) => ([x, y]: Spot, reach: number): boolean => !shores.isWall(x, y) && !shores.near(x, y, reach);
/** `count` equal parts of a circle with gaps of `gap` radians between them. */
export const parts = (count: number, gap: number, turn = 0): [number, number][] => Array.from({ length: count }, (_, k) => [turn + k * PI2 / count + gap / 2, turn + (k + 1) * PI2 / count - gap / 2]);
