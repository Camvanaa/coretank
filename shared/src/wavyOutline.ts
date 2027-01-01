import { slantedLoops, WallOutline, type Point } from "./wallOutline";
import type { SeamSide } from "./world";

/** A fixed random number from 0 to 1 for a lattice point. */
export function hash(i: number, j: number, seed: number): number {
    let h = Math.imul(i + 157, 374761393) ^ Math.imul(j + 331, 668265263) ^ Math.imul(seed + 7, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}

/** Smooth noise between -1 and 1 with features of about `size` units. The same point always gives the same value. */
export function noise(x: number, y: number, size: number, seed: number): number {
    const i = Math.floor(x / size), j = Math.floor(y / size), fx = x / size - i, fy = y / size - j;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const top = hash(i, j, seed) * (1 - u) + hash(i + 1, j, seed) * u;
    const bottom = hash(i, j + 1, seed) * (1 - u) + hash(i + 1, j + 1, seed) * u;
    return (top * (1 - v) + bottom * v) * 2 - 1;
}

/** Size and reach of each layer of waves. They are flat enough for an outline never to cross itself. */
const WAVES = [[1500, 110], [620, 62], [250, 26]];
/** Corners are rounded off over this much of the sides next to them. */
const ROUNDING = 360;
const STEP = 70;
/** Kept free around the way from the middle of a cell to the next: the largest core has a radius of 93. */
const CLEAR = 104;

/** Moves a point with its surroundings, so that straight lines become wavy. `strength` scales the layers above. */
export function wave(x: number, y: number, strength = 1): Point {
    let dx = 0, dy = 0;
    for (const [n, [size, reach]] of WAVES.entries()) {
        dx += noise(x, y, size, 2 * n) * reach;
        dy += noise(x, y, size, 2 * n + 1) * reach;
    }
    return { x: x + dx * strength, y: y + dy * strength };
}

const distance = (a: Point, b: Point): number => Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);

/** The loop with round corners, as points at most `step` apart. */
function rounded(loop: readonly Point[], step: number, sharp: Set<Point>): Point[] {
    const points: Point[] = [], n = loop.length;
    const towards = (a: Point, b: Point) => {
        if (sharp.has(a)) return a;
        const t = Math.min(.5, ROUNDING / distance(a, b));
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    };
    for (let i = 0; i < n; i++) {
        const corner = loop[i], next = loop[(i + 1) % n];
        const a = towards(corner, loop[(i + n - 1) % n]), b = towards(corner, next), end = towards(next, corner);
        const bend = Math.ceil((distance(a, corner) + distance(corner, b)) / step);
        for (let k = 0; k < bend; k++) {
            const t = k / bend, s = 1 - t;
            points.push({ x: s * s * a.x + 2 * s * t * corner.x + t * t * b.x, y: s * s * a.y + 2 * s * t * corner.y + t * t * b.y });
        }
        const straight = Math.ceil(distance(b, end) / step - 1e-9);
        for (let k = 0; k < straight; k++) points.push({ x: b.x + (end.x - b.x) * k / straight, y: b.y + (end.y - b.y) * k / straight });
    }
    return points;
}

/** The loops of `wavyOutline`, without the grid that collisions need. */
export function wavyLoops(tiles: readonly string[], cellSize: number, solid: string, strength = 1, passable = true,
    origin: Point = { x: 0, y: 0 }, seams: readonly SeamSide[] = []): Point[][] {
    const rows = tiles.length, cols = tiles[0].length, width = cols * cellSize, height = rows * cellSize;
    const stride = cols + 4, open = new Uint8Array(stride * (rows + 4));
    for (const [row, line] of tiles.entries()) for (let col = 0; col < cols; col++) open[(row + 2) * stride + col + 2] = Number(!solid.includes(line[col]));
    /** Pushes a point off the ways between the open cells around it. */
    const clear = (p: Point): Point => {
        let { x, y } = p;
        const col = Math.floor((x + width / 2) / cellSize), row = Math.floor((y + height / 2) / cellSize);
        for (let r = Math.max(-1, row - 1); r <= Math.min(rows, row + 1); r++) for (let c = Math.max(-1, col - 1); c <= Math.min(cols, col + 1); c++) {
            const i = (r + 2) * stride + c + 2;
            if (!open[i]) continue;
            const cx = (c + .5) * cellSize - width / 2, cy = (r + .5) * cellSize - height / 2;
            // The nearest point on the ways to the right and down; the other two belong to the cells there.
            for (let down = 0; down < 2; down++) {
                const ax = !down && open[i + 1] ? Math.max(cx, Math.min(cx + cellSize, x)) : cx;
                const ay = down && open[i + stride] ? Math.max(cy, Math.min(cy + cellSize, y)) : cy;
                const dx = x - ax, dy = y - ay, square = dx * dx + dy * dy;
                if (square >= CLEAR * CLEAR || square === 0) continue;
                const push = CLEAR / Math.sqrt(square);
                x = ax + dx * push;
                y = ay + dy * push;
            }
        }
        return { x, y };
    };
    // At each end of a seam replace the two side midpoints by the exact corner of the opening.
    const sharp = new Set<Point>();
    const corner = (p: Point): Point[] => {
        for (const { seam, line, from, until, beyond } of seams) {
            const horizontal = seam.axis === "h", [along, across] = horizontal ? [p.x, p.y] : [p.y, p.x];
            if ((line - across) * beyond === cellSize / 2 && (along === from || along === until)) return [];
            if (across !== line || along !== from + cellSize / 2 && along !== until - cellSize / 2) continue;
            const end = along === from + cellSize / 2 ? from : until;
            const tip = horizontal ? { x: end, y: line } : { x: line, y: end };
            sharp.add(tip);
            return [tip];
        }
        return [p];
    };
    const ripple = ({ x, y }: Point): Point => {
        let scale = strength;
        for (const { seam, line, from, until } of seams) {
            const [along, across] = seam.axis === "h" ? [x, y] : [y, x];
            const gap = Math.max(Math.abs(across - line), from - along, along - until) / cellSize;
            if (gap <= 2) return { x, y };
            if (gap < 3) scale *= gap - 2;
        }
        const p = wave(x - origin.x, y - origin.y, scale);
        return { x: p.x + origin.x, y: p.y + origin.y };
    };
    return slantedLoops(tiles, cellSize, solid).map(loop => {
        let points = rounded(seams.length ? loop.flatMap(corner) : loop, passable ? STEP : 1.5 * STEP, sharp).map(ripple);
        // The waves stretch some pieces, and a long piece would cut across what its ends keep free.
        for (let pass = 0; passable && pass < 3; pass++) {
            const freed: Point[] = [];
            for (const [i, p] of points.entries()) {
                const q = points[(i + 1) % points.length];
                freed.push(clear(p));
                if (distance(p, q) > STEP * 1.2) freed.push(clear({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }));
            }
            points = freed;
        }
        return points;
    });
}

/**
 * The outline of the cells whose symbol is in `solid` as a natural edge: round corners and waves instead of straight
 * lines. What is drawn and what is collided with is this same line. With `passable` it leaves room for the largest core
 * on the way from any open cell to the next; without, it is only good for drawing.
 */
export function wavyOutline(tiles: readonly string[], cellSize: number, solid: string, strength = 1, passable = true,
    origin: Point = { x: 0, y: 0 }, seams: readonly SeamSide[] = []): WallOutline {
    const loops = wavyLoops(tiles, cellSize, solid, strength, passable, origin, seams);
    return new WallOutline(loops, tiles[0].length * cellSize, tiles.length * cellSize);
}
