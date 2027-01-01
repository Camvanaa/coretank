import { textPlaces } from "../../../shared/src/story";
import { hash, noise } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { CELL, frame, PI2, Plan, type At, type Landmark, type Spot } from "./landmarkShapes";
import type { ZoneId } from "./zoneTheme";

/** Something small that lies about between the landmarks of a zone, drawn as flat as they are. */
export interface Prop {
    /** Nothing of it lies further than this from its middle, along and across its angle. */
    readonly w: number;
    readonly h: number;
    /** How often it turns up next to the others of its size, 1 if left out. */
    readonly often?: number;
    /** It lies along the nearest wall, with -v towards it. Any other is turned at random and may lie anywhere. */
    readonly wall?: boolean;
    /** It grows out of a wall: what it draws beyond -h lies below that wall. */
    readonly root?: boolean;
    /** It keeps to the lines of a floor that was built, turned by quarters only. */
    readonly square?: boolean;
    draw(plan: Plan, spot: Spot, angle: number, random: (n: number) => number): void;
}
/** By the English name of an area, or else by its ground. */
export type Props = Readonly<Record<string, readonly Prop[]>>;
/** A whole number for helpers that want one. */
export const seedOf = (random: (n: number) => number): number => Math.floor(4096 * random(99));
/** Lays them out around the landmarks of the same zone. */
export type Dress = (at: At, map: ZoneMap, others: readonly Landmark[]) => Landmark;

interface Thing { readonly x: number; readonly y: number; readonly reach: number; readonly tier: number; readonly prop: Prop; readonly angle: number; readonly n: number; plan?: Plan }

/** Large, middling and small ones: from which size on, how far apart those of a size lie on average, and for which share of the cells a place is tried. */
const TIERS = [{ from: 600, apart: 4300, tries: .2 }, { from: 240, apart: 2150, tries: .36 }, { from: 0, apart: 1150, tries: .6 }];
const BLOCK = 4 * CELL, WALL = 1150, EDGE = 70;

/**
 * Lays props on the ground that the landmarks leave empty: the large ones first, the smaller ones between them, close
 * together in some places and far apart in others. Each is drawn when its cell is painted for the first time.
 * `dense` above 1 lays those of an entry closer, below 1 further apart.
 */
export const dressing = (zone: ZoneId, props: Props, dense: Readonly<Record<string, number>> = {}): Dress => (at, map, others) => {
    const { shores, cells, boss } = map, seed = 2601;
    const widest = Math.max(...Object.values(props).flat().map(({ w, h }) => Math.hypot(w, h)));
    const side = Math.ceil(map.width / BLOCK), blocks = Array.from({ length: side * side }, (): Thing[] => []);
    const block = (v: number): number => Math.max(0, Math.min(side - 1, Math.floor((v + map.width / 2) / BLOCK)));
    const marks = [...map.checkpoints.map(({ x, y }) => ({ x, y, r: 560 })), ...map.portals.map(({ x, y }) => ({ x, y, r: 620 })),
        ...textPlaces(zone, map.width).map(({ x, y }) => ({ x, y, r: 330 })), { x: boss.x, y: boss.y, r: boss.radius * 1.05 }];
    const around = (x: number, y: number, reach: number, visit: (thing: Thing) => boolean): boolean => {
        const right = block(x + reach), bottom = block(y + reach);
        for (let by = block(y - reach); by <= bottom; by++) for (let bx = block(x - reach); bx <= right; bx++) for (const thing of blocks[by * side + bx]) if (visit(thing)) return true;
        return false;
    };
    const taken = (x: number, y: number, reach: number): boolean => others.some((m) => Math.abs(m.x - x) < m.reach + reach && Math.abs(m.y - y) < m.reach + reach && m.covers?.(x, y, reach));
    /** What is quickly told comes first, as most places are out of the question. */
    const fits = (x: number, y: number, angle: number, { w, h, root }: Prop, reach: number, biome: string, open: boolean): boolean => {
        if (marks.some((m) => (m.x - x) ** 2 + (m.y - y) ** 2 < (m.r + reach) ** 2) || taken(x, y, h + 60)) return false;
        const own = frame([x, y], angle), steps = Math.ceil(w / 260);
        for (const u of [-1, 1]) for (const v of root ? [0, 1] : [-1, 1]) if (map.at(...own(u * (w + 130), v * (h + 130)))?.area.biome !== biome) return false;
        for (let k = 1; k <= steps; k++) if (taken(...own(k * w / steps, 0), h + 60) || taken(...own(-k * w / steps, 0), h + 60)) return false;
        if (open && reach < 2 * CELL) return true;
        if (root) return [-.9, -.45, 0, .45, .9].every((u) => map.at(...own(u * w, -h - 250))?.tile !== "~" && shores.isWall(...own(u * w, -h - 60))) && [-1, 0, 1].every((u) => !shores.near(...own(u * w, h), EDGE));
        for (let k = -steps; k <= steps; k++) if (shores.near(...own(k * w / steps, 0), Math.min(h, 200) + 30)) return false;
        const rim = [-1, 0, 1].flatMap((u) => [-1, 0, 1].map((v) => own(u * w, v * h)));
        return !rim.some(([px, py]) => shores.near(px, py, EDGE)) && !rim.some(([px, py]) => shores.isWall(px, py));
    };
    // Far from walls and water there is no need to look for them
    const ground = (tile: string): boolean => tile === "." || tile === "B";
    const rows = map.tiles.length, open = (col: number, row: number, reach: number): boolean => {
        for (let r = row - reach; r <= row + reach; r++) for (let c = col - reach; c <= col + reach; c++) if (r < 0 || c < 0 || r >= rows || c >= rows || !ground(map.tiles[r][c])) return false;
        return true;
    };
    const order = cells.filter((c) => ground(c.tile)).map((cell) => ({ cell, far: open(cell.col, cell.row, 3), n: hash(cell.col, cell.row, seed) })).sort((a, b) => a.n - b.n);
    for (const [tier, { from, apart, tries }] of TIERS.entries()) {
        const own = new Map<readonly Prop[], { lying: Prop[]; leaning: Prop[] }>();
        for (const list of Object.values(props)) {
            const sized = list.filter(({ w, h }) => Math.hypot(w, h) >= from && (!tier || Math.hypot(w, h) < TIERS[tier - 1].from));
            own.set(list, { lying: sized.filter((p) => !p.wall && !p.root), leaning: sized.filter((p) => p.wall || p.root) });
        }
        for (const { cell, far } of order) {
            const random = (n: number): number => hash(cell.col, cell.row, seed + 20 * tier + n + 1);
            if (random(6) > tries) continue;
            const name = cell.area.name?.en ?? "", entry = name in props ? name : cell.area.biome, list = props[entry];
            if (!list) continue;
            let x = cell.x + (random(0) - .5) * CELL, y = cell.y + (random(1) - .5) * CELL;
            // Crowded here, lonely there
            const gap = apart / (dense[entry] ?? 1) * (.58 + .6 * (1 + noise(x, y, 6200, seed + tier)) ** 1.6);
            if (around(x, y, gap, (t) => t.tier === tier && Math.hypot(t.x - x, t.y - y) < gap)) continue;
            if (taken(x, y, 90)) continue;
            const { lying, leaning } = own.get(list)!, near = leaning.length && !far && random(2) < .78 ? shores.contact(x, y, WALL) : null;
            const like = near ? leaning : lying;
            // No two of a kind next to each other
            const close = new Set<Prop>();
            around(x, y, 2.1 * gap, (t) => {
                if (Math.hypot(t.x - x, t.y - y) < 2.1 * gap) close.add(t.prop);
                return false;
            });
            const choice = like.filter((prop) => !close.has(prop)), total = choice.reduce((sum, p) => sum + (p.often ?? 1), 0);
            let left = random(3) * total;
            const prop = choice.find((p) => (left -= p.often ?? 1) < 0);
            if (!prop) continue;
            const reach = Math.hypot(prop.w, prop.h);
            let angle = random(4) * PI2;
            if (near) {
                const { nx, ny } = near, off = WALL - prop.h + (prop.root ? 60 : -110 - 160 * random(5) ** 2);
                [x, y] = [near.x - nx * off, near.y - ny * off];
                angle = Math.atan2(-nx, ny);
            }
            if (prop.square) {
                angle = Math.round(angle / (Math.PI / 2)) * Math.PI / 2;
                [x, y] = [Math.round(x / 125) * 125, Math.round(y / 125) * 125];
            }
            if (around(x, y, reach + widest + 90, (t) => Math.hypot(t.x - x, t.y - y) < t.reach + reach + 90) || !fits(x, y, angle, prop, reach, cell.area.biome, far)) continue;
            blocks[block(y) * side + block(x)].push({ x, y, reach, tier, prop, angle, n: cell.row * 1024 + cell.col });
        }
    }
    return {
        x: 0, y: 0, reach: map.width,
        covers: (x, y, reach) => around(x, y, widest + reach, (t) => {
            const c = Math.cos(t.angle), s = Math.sin(t.angle), dx = x - t.x, dy = y - t.y;
            return Math.abs(dx * c + dy * s) < t.prop.w + reach && Math.abs(dy * c - dx * s) < t.prop.h + reach;
        }),
        paint(ctx, area) {
            const mx = (area.l + area.r) / 2, my = (area.t + area.b) / 2, half = Math.max(area.r - area.l, area.b - area.t) / 2;
            around(mx, my, half + widest, (t) => {
                if (Math.abs(t.x - mx) > half + t.reach || Math.abs(t.y - my) > half + t.reach) return false;
                if (!t.plan) t.prop.draw(t.plan = new Plan(at), [t.x, t.y], t.angle, (n) => hash(t.n, n, seed + 90 + t.tier));
                t.plan.paint(ctx, area);
                return false;
            });
        },
    };
};
