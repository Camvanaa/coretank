import type { DOMES } from './expedition';

export interface Dome { x: number; y: number; radius: number; kind: keyof typeof DOMES }

/** Each cell also knows about circles within one cell of it. Ordinary travel, even with
 * a large hull, therefore costs one lookup. Longer rays visit cells along the ray. */
export class DomeGrid {
    private readonly cells: (Dome[] | undefined)[];
    private readonly cols: number;

    constructor(private readonly domes: Dome[], private width: number, private height: number, public readonly size: number) {
        this.cols = width / size;
        this.cells = new Array(this.cols * height / size);
        for (const d of domes) {
            const r = d.radius + size;
            for (let row = Math.max(0, this.row(d.y-r)); row <= Math.min(height/size-1, this.row(d.y+r)); row++) {
                for (let col = Math.max(0, this.col(d.x-r)); col <= Math.min(this.cols-1, this.col(d.x+r)); col++) {
                    (this.cells[row*this.cols+col] ??= []).push(d);
                }
            }
        }
    }

    private col(x: number) { return Math.floor((x + this.width/2) / this.size); }
    private row(y: number) { return Math.floor((y + this.height/2) / this.size); }
    public near(x: number, y: number) { return this.cells[this.row(y)*this.cols+this.col(x)]; }

    public at(x: number, y: number, margin = 0) {
        const list = this.near(x, y);
        if (list) for (const d of list) {
            if ((x-d.x)**2 + (y-d.y)**2 <= (d.radius+margin)**2) return d;
        }
    }

    /** Sweep a tank centre into a closed gate. A blink only tests its landing; driving slides the unused travel.
     * A centre inside can move freely until it leaves. Keep a stopped centre just outside `at`'s inclusive rim. */
    public gateContact(ax: number, ay: number, bx: number, by: number, blink = false) {
        const dx = bx - ax, dy = by - ay, length2 = dx * dx + dy * dy;
        if (!length2 || !Number.isFinite(length2)) return;
        const candidates = blink ? this.near(bx, by) : length2 <= this.size ** 2 ? this.near(ax, ay) : this.domes;
        if (!candidates) return;
        let first = Infinity, gate: Dome | undefined;
        for (const d of candidates) {
            if (d.kind !== 'gate') continue;
            const x = ax - d.x, y = ay - d.y, c = x*x + y*y - d.radius*d.radius;
            if (c < 0 || (blink && (bx-d.x)**2 + (by-d.y)**2 > d.radius**2)) continue;
            const approach = -(x*dx + y*dy);
            if (approach <= 0) continue;
            const det = approach*approach - length2*c;
            if (det < 0) continue;
            // Near root, avoiding cancellation for a start very close to the rim.
            const t = c / (approach + Math.sqrt(det));
            if (t <= 1 && t < first) { first = t; gate = d; }
        }
        if (!gate) return;
        const x = ax - gate.x + first*dx, y = ay - gate.y + first*dy, distance = Math.hypot(x, y);
        const nx = x/distance, ny = y/distance, r = gate.radius + 1e-7;
        const tangent = blink ? 0 : (1-first)*(dy*nx - dx*ny);
        return { x: gate.x + r*nx - tangent*ny, y: gate.y + r*ny + tangent*nx, nx, ny };
    }

    /** First intersection as a fraction of the segment. A chord with both ends outside
     * is blocked too. Travelling within the same circle is unrestricted. */
    public freeWay(ax: number, ay: number, bx: number, by: number, radius = 0): number {
        const dx = bx-ax, dy = by-ay, span = Math.max(Math.abs(dx), Math.abs(dy));
        const first = this.near(ax,ay);
        if (!first && (span+radius <= this.size || span/2+radius <= this.size && !this.near(bx,by))) return 1;
        const length2 = dx*dx + dy*dy;
        if (!Number.isFinite(length2)) return 1;
        const steps = Math.max(1, Math.ceil(span/Math.max(1, this.size-radius)));
        for (let i = 0; i < steps; ++i) {
            const list = i ? this.near(ax+dx*i/steps, ay+dy*i/steps) : first;
            if (!list) continue;
            let free = 1;
            for (const d of list) {
                const x = d.x-ax, y = d.y-ay, distance2 = x*x + y*y, inside = distance2 <= d.radius*d.radius;
                const c = distance2 - (d.radius + (inside ? -radius : radius))**2;
                if (radius && (inside ? c >= 0 || d.kind === 'gate' : c <= 0)) return 0;
                const dot = x*dx + y*dy, det = dot*dot - length2*c;
                if (c === 0 && length2 > 0 && dot <= 0) return 0;
                // `at` includes the rim. A ray from outside ending exactly there
                // must not hit a protected centre or plant a beacon on the rim.
                if (!inside && (bx-d.x)**2 + (by-d.y)**2 === d.radius*d.radius) free = Math.min(free, 1-Number.EPSILON);
                if (det <= 0 || !inside && dot <= 0) continue;
                const t = (dot + (inside ? 1 : -1)*Math.sqrt(det)) / length2;
                if (t >= 0 && t < free) free = t;
            }
            if (free <= (i+1)/steps) return free;
        }
        return 1;
    }

    public between(a: { x: number; y: number }, b: { x: number; y: number }) {
        return this.freeWay(a.x, a.y, b.x, b.y) < 1;
    }
}
