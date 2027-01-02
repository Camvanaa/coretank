export interface Point { readonly x: number; readonly y: number }

/** A straight piece of a wall's edge; (nx, ny) is the unit normal out of the wall. */
export interface WallEdge {
    readonly ax: number; readonly ay: number;
    readonly bx: number; readonly by: number;
    readonly nx: number; readonly ny: number;
}

/** A circle touching a wall: the normal out of the wall, how deep it was, and where its centre belongs. */
export interface WallContact {
    readonly nx: number; readonly ny: number;
    readonly depth: number;
    readonly x: number; readonly y: number;
}

/** Counts a resting contact even after roundoff. */
const REST = 1e-7;
/** Enough passes for a circle wedged between several edges. */
export const MAX_WALL_CONTACTS = 8;
const BUCKET = 250;

/**
 * Walls of any straight-edged shape. The server's collision, the client's prediction and the hitbox view all use it.
 * Each loop is closed and has the wall on its right-hand side (y points down). Outside the given size, centred on the
 * origin, everything is wall.
 */
export class WallOutline {
    readonly edges: readonly WallEdge[];
    private readonly left: number;
    private readonly top: number;
    private readonly cols: number;
    private readonly rows: number;
    private readonly buckets: (WallEdge[] | undefined)[];
    /** Whether each bucket's reference point lies in a wall. */
    private readonly solid: Uint8Array;

    constructor(readonly loops: readonly (readonly Point[])[], width: number, height: number) {
        const edges = this.edges = loops.flatMap(loop => loop.map((a, i) => {
            const b = loop[(i + 1) % loop.length], length = Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
            return { ax: a.x, ay: a.y, bx: b.x, by: b.y, nx: (b.y - a.y) / length, ny: (a.x - b.x) / length };
        }));
        this.left = -width / 2;
        this.top = -height / 2;
        this.cols = Math.ceil(width / BUCKET);
        this.rows = Math.ceil(height / BUCKET);
        this.buckets = Array(this.cols * this.rows);
        this.solid = new Uint8Array(this.cols * this.rows);
        for (const e of edges) {
            const right = this.col(Math.max(e.ax, e.bx)), bottom = this.row(Math.max(e.ay, e.by));
            for (let r = this.row(Math.min(e.ay, e.by)); r <= bottom; r++) {
                for (let c = this.col(Math.min(e.ax, e.bx)); c <= right; c++) (this.buckets[r * this.cols + c] ??= []).push(e);
            }
        }
        // Where the line through each row's reference points crosses an edge, the sides change.
        const crossings: number[][] = Array.from({ length: this.rows }, () => []);
        for (const e of edges) {
            for (let r = this.row(Math.min(e.ay, e.by)), last = this.row(Math.max(e.ay, e.by)); r <= last; r++) {
                const y = this.refY(r);
                if (e.ay > y !== e.by > y) crossings[r].push(e.ax + (y - e.ay) * (e.bx - e.ax) / (e.by - e.ay));
            }
        }
        for (const [r, row] of crossings.entries()) {
            row.sort((a, b) => a - b);
            for (let c = 0, passed = 0; c < this.cols; c++) {
                while (row[passed] < this.refX(c)) passed++;
                this.solid[r * this.cols + c] = 1 - passed % 2;
            }
        }
    }

    private col(x: number) { return Math.max(0, Math.min(this.cols - 1, Math.floor((x - this.left) / BUCKET))); }
    private row(y: number) { return Math.max(0, Math.min(this.rows - 1, Math.floor((y - this.top) / BUCKET))); }
    // Off the centre, so that no edge of a regular map runs through it.
    private refX(col: number) { return this.left + (col + .4871) * BUCKET; }
    private refY(row: number) { return this.top + (row + .5137) * BUCKET; }

    /** Whether the point lies in a wall. A point on the edge does not. */
    isWall(x: number, y: number): boolean {
        if (x < this.left || y < this.top || x > -this.left || y > -this.top) return true;
        const c = this.col(x), r = this.row(y), i = r * this.cols + c, bucket = this.buckets[i];
        let solid = this.solid[i] === 1;
        if (!bucket) return solid;
        // Every edge between here and the reference point changes sides.
        const qx = this.refX(c) - x, qy = this.refY(r) - y;
        for (const { ax, ay, bx, by } of bucket) {
            if (qx * (ay - y) - qy * (ax - x) > 0 === qx * (by - y) - qy * (bx - x) > 0) continue;
            const ex = bx - ax, ey = by - ay, side = ex * (y - ay) - ey * (x - ax);
            if (side > 0 !== side + ex * qy - ey * qx > 0) solid = !solid;
        }
        return solid;
    }

    /** False when the box is far from every wall. */
    mayTouch(minX: number, minY: number, maxX: number, maxY: number): boolean {
        if (minX < this.left || minY < this.top || maxX > -this.left || maxY > -this.top) return true;
        const right = this.col(maxX), bottom = this.row(maxY);
        for (let r = this.row(minY); r <= bottom; r++) for (let c = this.col(minX); c <= right; c++) {
            const i = r * this.cols + c;
            if (this.buckets[i] || this.solid[i]) return true;
        }
        return false;
    }

    /** Candidate edges for a swept strip. A long edge can belong to several buckets. */
    forEachEdgeInBox(x: number, y: number, reach: number, visit: (edge: WallEdge) => void): void {
        const right = this.col(x + reach), bottom = this.row(y + reach);
        for (let r = this.row(y - reach); r <= bottom; r++) for (let c = this.col(x - reach); c <= right; c++) {
            const bucket = this.buckets[r * this.cols + c];
            if (bucket) for (const edge of bucket) visit(edge);
        }
    }

    /** Whether an edge is at most this far away, on either side of it. */
    near(x: number, y: number, reach: number): boolean {
        const right = this.col(x + reach), bottom = this.row(y + reach);
        for (let r = this.row(y - reach); r <= bottom; r++) for (let c = this.col(x - reach); c <= right; c++) {
            for (const { ax, ay, bx, by } of this.buckets[r * this.cols + c] ?? []) {
                const ex = bx - ax, ey = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)));
                if ((x - ax - t * ex) ** 2 + (y - ay - t * ey) ** 2 <= reach * reach) return true;
            }
        }
        return false;
    }

    /**
     * The nearest wall a circle touches, or null. Repeat with the returned centre until there is none or `depth` is 0:
     * the circle may touch several. A centre inside a wall goes back to where the way from (fromX, fromY) entered it,
     * or without such a way out through the nearest edge.
     */
    contact(x: number, y: number, radius: number, fromX = x, fromY = y): WallContact | null {
        let near: WallEdge | null = null, best = Infinity, dx = 0, dy = 0;
        const consider = (e: WallEdge) => {
            const ex = e.bx - e.ax, ey = e.by - e.ay;
            const t = Math.max(0, Math.min(1, ((x - e.ax) * ex + (y - e.ay) * ey) / (ex * ex + ey * ey)));
            const px = x - e.ax - t * ex, py = y - e.ay - t * ey, d = px * px + py * py;
            if (d < best) { best = d; dx = px; dy = py; near = e; }
        };
        const right = this.col(x + radius), bottom = this.row(y + radius);
        for (let r = this.row(y - radius); r <= bottom; r++) for (let c = this.col(x - radius); c <= right; c++) {
            const bucket = this.buckets[r * this.cols + c];
            if (bucket) for (const e of bucket) consider(e);
        }
        const inside = this.isWall(x, y);
        if (!inside && best > (radius + REST) ** 2) return null;
        if (inside) {
            const entry = this.entry(fromX, fromY, x, y);
            if (entry) {
                const { nx, ny } = entry.edge, depth = radius + Math.hypot(x - entry.x, y - entry.y);
                return { nx, ny, depth, x: entry.x + nx * radius, y: entry.y + ny * radius };
            }
            // The buckets around a deep centre may miss the nearest edge.
            if (best > radius * radius) this.edges.forEach(consider);
        }
        if (!near) return null;
        const distance = Math.sqrt(best), sign = inside ? -1 : 1, onEdge = distance < REST;
        const nx = onEdge ? (near as WallEdge).nx : sign * dx / distance, ny = onEdge ? (near as WallEdge).ny : sign * dy / distance;
        const depth = radius - sign * distance;
        return depth <= REST ? { nx, ny, depth: 0, x, y } : { nx, ny, depth, x: x + nx * depth, y: y + ny * depth };
    }

    /** Whether a wall is in the way from a to b, both in the open. */
    crosses(ax: number, ay: number, bx: number, by: number): boolean { return this.entry(ax, ay, bx, by) !== null; }

    /** The part of the way from a to b, from 0 to 1, that is open: up to the first wall. */
    freeWay(ax: number, ay: number, bx: number, by: number): number {
        const wall = this.entry(ax, ay, bx, by);
        return wall ? Math.hypot(wall.x - ax, wall.y - ay) / (Math.hypot(bx - ax, by - ay) || 1) : 1;
    }

    /** Fractions of a segment at terrain boundaries, including exits. Bucket duplicates are harmless. */
    appendCrossings(x: number, y: number, dx: number, dy: number, cuts: number[]) {
        const left = this.col(dx < 0 ? x + dx : x), right = this.col(dx < 0 ? x : x + dx);
        const top = this.row(dy < 0 ? y + dy : y), bottom = this.row(dy < 0 ? y : y + dy);
        for (let r = top; r <= bottom; r++) for (let c = left; c <= right; c++) {
            const bucket = this.buckets[r * this.cols + c];
            if (!bucket) continue;
            for (const { ax, ay, bx, by } of bucket) {
                const ex = bx - ax, ey = by - ay, cross = dx * ey - dy * ex;
                if (!cross) continue;
                const t = ((ax - x) * ey - (ay - y) * ex) / cross;
                const u = ((ax - x) * dy - (ay - y) * dx) / cross;
                if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
            }
        }
    }

    /** Distance along `(cos, sin)` until leaving the current bucket when its 3×3 neighborhood is wall-free for `radius`. */
    openStep(x: number, y: number, cos: number, sin: number, radius: number): number {
        if (radius >= BUCKET - 1) return 0;
        const c = Math.floor((x - this.left) / BUCKET), r = Math.floor((y - this.top) / BUCKET);
        if (c <= 0 || c >= this.cols - 1 || r <= 0 || r >= this.rows - 1) return 0;
        const cols = this.cols;
        for (let dr = -1; dr <= 1; dr++) {
            const base = (r + dr) * cols + c;
            if (this.buckets[base - 1] || this.solid[base - 1] ||
                this.buckets[base] || this.solid[base] ||
                this.buckets[base + 1] || this.solid[base + 1]) return 0;
        }
        const tx = cos > 1e-9 ? (this.left + (c + 1) * BUCKET - x) / cos : cos < -1e-9 ? (this.left + c * BUCKET - x) / cos : Infinity;
        const ty = sin > 1e-9 ? (this.top + (r + 1) * BUCKET - y) / sin : sin < -1e-9 ? (this.top + r * BUCKET - y) / sin : Infinity;
        const dist = tx < ty ? tx : ty;
        return dist > 0 ? dist : 0;
    }

    /** Where the way from a to b first goes into a wall. */
    private entry(ax: number, ay: number, bx: number, by: number): { edge: WallEdge; x: number; y: number } | null {
        const wx = bx - ax, wy = by - ay;
        let first: { edge: WallEdge; x: number; y: number } | null = null, soonest = Infinity;
        const checkBucket = (bucket: WallEdge[] | undefined) => {
            if (!bucket) return;
            for (let i = 0; i < bucket.length; i++) {
                const edge = bucket[i];
                const towards = wx * edge.nx + wy * edge.ny;
                if (towards >= 0) continue;
                const t = ((edge.ax - ax) * edge.nx + (edge.ay - ay) * edge.ny) / towards;
                if (t < 0 || t > 1 || t >= soonest) continue;
                const x = ax + t * wx, y = ay + t * wy, ex = edge.bx - edge.ax, ey = edge.by - edge.ay;
                const along = (x - edge.ax) * ex + (y - edge.ay) * ey;
                if (along < 0 || along > ex * ex + ey * ey) continue;
                soonest = t;
                first = { edge, x, y };
            }
        };
        const c0 = this.col(ax), r0 = this.row(ay), c1 = this.col(bx), r1 = this.row(by);
        if (c0 === c1 && r0 === r1) {
            checkBucket(this.buckets[r0 * this.cols + c0]);
            return first;
        }
        const maxX = this.left + this.cols * BUCKET, maxY = this.top + this.rows * BUCKET;
        if (ax < this.left || ax > maxX || ay < this.top || ay > maxY ||
            bx < this.left || bx > maxX || by < this.top || by > maxY) {
            const leftC = c0 < c1 ? c0 : c1, rightC = c0 > c1 ? c0 : c1;
            const topR = r0 < r1 ? r0 : r1, botR = r0 > r1 ? r0 : r1;
            for (let r = topR; r <= botR; r++) {
                for (let c = leftC; c <= rightC; c++) checkBucket(this.buckets[r * this.cols + c]);
            }
            return first;
        }
        let c = c0, r = r0;
        const stepC = c1 > c0 ? 1 : c1 < c0 ? -1 : 0;
        const stepR = r1 > r0 ? 1 : r1 < r0 ? -1 : 0;
        let tMaxX = stepC === 0 ? Infinity : (this.left + (c + (stepC > 0 ? 1 : 0)) * BUCKET - ax) / wx;
        let tMaxY = stepR === 0 ? Infinity : (this.top + (r + (stepR > 0 ? 1 : 0)) * BUCKET - ay) / wy;
        const tDeltaX = stepC === 0 ? Infinity : BUCKET / Math.abs(wx);
        const tDeltaY = stepR === 0 ? Infinity : BUCKET / Math.abs(wy);
        for (;;) {
            checkBucket(this.buckets[r * this.cols + c]);
            if (c === c1 && r === r1) break;
            const tNext = tMaxX < tMaxY ? tMaxX : tMaxY;
            if (soonest <= tNext - 1e-9) break;
            if (tMaxX < tMaxY) {
                c += stepC;
                tMaxX = c === c1 ? Infinity : tMaxX + tDeltaX;
            } else if (tMaxY < tMaxX) {
                r += stepR;
                tMaxY = r === r1 ? Infinity : tMaxY + tDeltaY;
            } else {
                checkBucket(this.buckets[(r + stepR) * this.cols + c]);
                c += stepC;
                tMaxX = c === c1 ? Infinity : tMaxX + tDeltaX;
            }
        }
        return first;
    }
}

/** The part of the way from a to b, from 0 to 1, that lies in front of an upright box around (x, y), or 1 if it is not in the way. */
export function wayToBox(x: number, y: number, width: number, height: number, ax: number, ay: number, bx: number, by: number): number {
    // The part of the way that is between each two opposite sides
    let enter = 0, leave = 1;
    for (const [from, to, half] of [[ax - x, bx - x, width / 2], [ay - y, by - y, height / 2]]) {
        const way = to - from;
        if (way === 0) {
            if (Math.abs(from) >= half) return 1;
            continue;
        }
        const near = (-Math.sign(way) * half - from) / way, far = (Math.sign(way) * half - from) / way;
        enter = Math.max(enter, near);
        leave = Math.min(leave, far);
    }
    return enter < leave ? enter : 1;
}

/** Sides of a cell, each with the way along it that has the outside on the right: top, left, bottom, right. */
const SIDES = [[0, -1], [-1, 0], [0, 1], [1, 0]];

/**
 * Loops around the cells whose symbol is in `solid`, drawn from the middle of one cell side to the middle of the next:
 * stairs become slanted walls and corners are cut. Cells that only meet at a corner are joined. Outside is wall.
 */
export function slantedLoops(tiles: readonly string[], cellSize: number, solid: string): Point[][] {
    const rows = tiles.length, cols = tiles[0].length, stride = cols + 2;
    const ground = new Uint8Array(stride * (rows + 2));
    for (const [row, line] of tiles.entries()) for (let col = 0; col < cols; col++) ground[(row + 1) * stride + col + 1] = Number(!solid.includes(line[col]));
    const open = (col: number, row: number) => ground[(row + 1) * stride + col + 1] === 1;
    const loops: Point[][] = [], seen = new Uint8Array(rows * cols * 4);
    for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) if (open(col, row)) for (let side = 0; side < 4; side++) {
        if (seen[(row * cols + col) * 4 + side] || open(col + SIDES[side][0], row + SIDES[side][1])) continue;
        const loop: Point[] = [];
        for (let c = col, r = row, s = side; ;) {
            const [ox, oy] = SIDES[s], key = (r * cols + c) * 4 + s;
            if (seen[key]) break;
            seen[key] = 1;
            loop.push({ x: (c + .5 + ox / 2 - cols / 2) * cellSize, y: (r + .5 + oy / 2 - rows / 2) * cellSize });
            const [dx, dy] = SIDES[(s + 1) % 4];
            if (!open(c + dx, r + dy)) s = (s + 1) % 4;
            else {
                c += dx; r += dy;
                if (!open(c + ox, r + oy)) continue;
                c += ox; r += oy; s = (s + 3) % 4;
            }
        }
        loops.push(loop.filter(({ x, y }, i) => {
            const a = loop[(i || loop.length) - 1], b = loop[(i + 1) % loop.length];
            return (x - a.x) * (b.y - y) !== (y - a.y) * (b.x - x);
        }));
    }
    return loops;
}

export function slantedOutline(tiles: readonly string[], cellSize: number, solid: string): WallOutline {
    return new WallOutline(slantedLoops(tiles, cellSize, solid), tiles[0].length * cellSize, tiles.length * cellSize);
}
