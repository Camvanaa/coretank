import { RARITIES } from "../../../shared/src";
import type { Biome, WallMaterial } from "../../../shared/src/layeredMap";
import { WallOutline, type Point } from "../../../shared/src/wallOutline";
import { wavyOutline } from "../../../shared/src/wavyOutline";
import { usualRarity, zoneMap, type ZoneMap } from "../../../shared/src/zoneMap";
import { GROUND, randomAt, type Bank, type Litter, type WaterLook } from "./groundLooks";
import { addLobes, circle, inset, Region, scatter, type Part, type WorldRect } from "./groundShapes";
import { landmarks } from "./landmarks";
import type { Landmark } from "./landmarkShapes";
import { mapWalls } from "./shortcutMemory";
import { LINE_WIDTH, WALL } from "./wallLooks";
import type { ZoneId, ZoneMapView } from "./zoneTheme";

// Draws maps with natural ground (#98), after docs/plan/assets/maps/concept_view.py. Everything is flat: one colour
// per shape, no gradients, nothing darker on its lower side. One pixel of the concept is about two units. What each
// ground and each wall looks like stands in groundLooks.ts and wallLooks.ts.

/** Flat ground colours used by both the map canvas and the map legend. */
export const BIOME_MAP_COLORS = Object.fromEntries(Object.entries(GROUND).map(([biome, { base }]) => [biome, base])) as Readonly<Record<Biome, string>>;
export const DIFFICULTY_WATER_COLOR = "#465f73";
export const DIFFICULTY_WALL_COLOR = "#2f353e";
/** The ring of darker ground around a wall. */
const RING = "rgba(0, 0, 0, 0.16)";
const RING_WIDTH = 42;
/** A shore this close to a wall is that wall's edge. */
const AT_WALL = 30;
/** How far below a wall a lake goes on. */
const BELOW_WALL = 80;
/** Light line along a shore, on the side of the water. */
const FOAM_WIDTH = 24;
/** Half the width of the band where two grounds meet, on the side of the lower one. */
const BAND = 30;
/** Cells around the map whose wall is known, so that nothing ends where the map does. The ground needs one: walls hide it. */
const AROUND = 12;

/** One bush, or the outline of many. */
export interface Bush {
    readonly box: WorldRect;
    readonly path: Path2D;
    readonly color: string;
    readonly line: string;
}

/** All lakes that look the same. */
interface Water {
    readonly look: WaterLook;
    readonly region: Region;
    /** Places along their edges for what stands there. */
    readonly banks: readonly Bank[];
}

interface Scene {
    /** Straight walls and borders: somebody laid the ground, and it ends without a band. */
    readonly built: boolean;
    /** The lowest ground. */
    readonly base: Biome;
    /** From the second layer on: where it or a later one lies. */
    readonly layers: readonly { biome: Biome; region: Region }[];
    readonly waters: readonly Water[];
    readonly walls: Region;
    /** What the walls are made of, first the most common, then where they are made of something else. */
    readonly material: WallMaterial;
    readonly materials: readonly { material: WallMaterial; region: Region }[];
    readonly bushes: readonly Bush[];
    readonly landmarks: readonly Landmark[];
}

const scenes = new Map<ZoneId, Scene>();

function sceneOf(zoneId: ZoneId): Scene {
    let scene = scenes.get(zoneId);
    if (scene) return scene;
    const map = zoneMap(zoneId), { layers, tiles, walls, waves, size, width, height } = map;
    const region = (inside: (col: number, row: number) => boolean, around: number, strength = 1): Region => {
        const n = tiles.length + 2 * around;
        const rows = Array.from({ length: n }, (_, row) => Array.from({ length: n }, (_, col) => (inside(col - around, row - around) ? "#" : ".")).join(""));
        return new Region(waves ? wavyOutline(rows, size, "#", strength * waves, false, map.planCenter) : cellOutline(rows, size));
    };
    // Later biomes lie over earlier ones where they meet
    const { biomes } = layers!, used = new Map<WallMaterial, number>();
    for (let row = 0; row < tiles.length; row++) for (let col = 0; col < tiles.length; col++) used.set(layers!.wall(col, row), (used.get(layers!.wall(col, row)) ?? 0) + 1);
    const [material, ...others] = [...used.keys()].filter((m) => !WALL[m].plants).sort((a, b) => used.get(b)! - used.get(a)!);
    scene = {
        built: !waves,
        base: biomes[0],
        material,
        materials: others.map((other) => ({ material: other, region: region((col, row) => layers!.wall(col, row) === other, AROUND) })),
        layers: biomes.slice(1).map((biome, i) => ({ biome, region: region((col, row) => biomes.indexOf(layers!.biome(col, row)) > i, 1, 1.25) })),
        waters: waters(map),
        walls: new Region(walls, LINE_WIDTH),
        bushes: walls.loops.flatMap((loop) => {
            const [p] = loop, { plants, line } = WALL[layers!.wall(Math.floor((p.x + width / 2) / size), Math.floor((p.y + height / 2) / size))];
            return plants ? plant(loop, walls, plants, line) : [];
        }),
        landmarks: landmarks(zoneId),
    };
    scenes.set(zoneId, scene);
    return scene;
}

/** The outline of the `#` cells along their sides, for what was built: borders without a bend. Outside is `#` as well. */
function cellOutline(rows: readonly string[], size: number): WallOutline {
    const n = rows.length, half = n * size / 2, solid = (col: number, row: number): boolean => rows[row]?.[col] !== ".";
    // One side of a cell from each corner of the grid to the next, with `#` on its right; two where cells touch by a corner
    const next = new Map<number, number[]>(), key = (col: number, row: number): number => row * (n + 1) + col;
    const side = (from: number, to: number): void => { next.set(from, [...next.get(from) ?? [], to]); };
    for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) if (!solid(col, row)) {
        if (solid(col, row - 1)) side(key(col + 1, row), key(col, row));
        if (solid(col + 1, row)) side(key(col + 1, row + 1), key(col + 1, row));
        if (solid(col, row + 1)) side(key(col, row + 1), key(col + 1, row + 1));
        if (solid(col - 1, row)) side(key(col, row), key(col, row + 1));
    }
    const loops: Point[][] = [], point = (at: number): Point => ({ x: at % (n + 1) * size - half, y: Math.floor(at / (n + 1)) * size - half });
    for (const start of next.keys()) for (let at = start, loop: Point[] = []; ;) {
        const to = next.get(at)?.pop();
        if (to === undefined) {
            if (loop.length) loops.push(loop);
            break;
        }
        // Close enough together for the corners to stay corners
        const a = point(at), b = point(to), pieces = 8;
        for (let k = 0; k < pieces; k++) loop.push({ x: a.x + (b.x - a.x) * k / pieces, y: a.y + (b.y - a.y) * k / pieces });
        at = to;
    }
    return new WallOutline(loops, n * size, n * size);
}

/**
 * The lakes of a map as loops: exactly the line that stops a tank there. Where a lake touches a wall the shore goes on as
 * the edge of that wall; the lake's own loop goes back below the wall instead, which hides that part.
 */
function lakeLoops({ shores, walls }: ZoneMap): Point[][] {
    interface Run { readonly points: Point[]; readonly start: Junction; readonly end: Junction }
    interface Junction { readonly loop: number; readonly index: number }
    const junction = ({ x, y }: Point): Junction => {
        let best = { loop: 0, index: 0 }, nearest = Infinity;
        walls.loops.forEach((points, loop) => points.forEach((p, index) => {
            const d = Math.hypot(p.x - x, p.y - y);
            if (d < nearest) [best, nearest] = [{ loop, index }, d];
        }));
        return best;
    };
    const loops: Point[][] = [], runs: Run[] = [];
    for (const loop of shores.loops) {
        const wet = loop.map((p) => !walls.near(p.x, p.y, AT_WALL));
        if (!wet.includes(false)) loops.push([...loop]);
        else for (const [i, own] of wet.entries()) {
            if (!own || wet[(i || wet.length) - 1]) continue;
            const points: Point[] = [];
            for (let k = i; wet[k % wet.length]; k++) points.push(loop[k % wet.length]);
            runs.push({ points, start: junction(points[0]), end: junction(points[points.length - 1]) });
        }
    }
    while (runs.length) {
        const [first] = runs, loop: Point[] = [];
        for (let run = first; ;) {
            runs.splice(runs.indexOf(run), 1);
            loop.push(...run.points);
            // Back along the wall to where the next stretch of shore leaves it
            const { end } = run, wall = walls.loops[end.loop], hidden = inset(wall, BELOW_WALL);
            const back = ({ start }: Run): number => start.loop === end.loop ? (end.index - start.index + wall.length) % wall.length : Infinity;
            const next = [first, ...runs].reduce((a, b) => (back(b) < back(a) ? b : a));
            for (let k = 0; k <= back(next) && k < wall.length; k++) loop.push(hidden[(end.index - k + wall.length) % wall.length]);
            if (next === first) break;
            run = next;
        }
        loops.push(loop);
    }
    return loops;
}

/** The water of a map by its look, which is that of the ground around it. */
function waters(map: ZoneMap): Water[] {
    const { tiles, layers, walls, size, width, height } = map, w = width / 2 + AROUND * size, h = height / 2 + AROUND * size;
    const byLook = new Map<WaterLook, Point[][]>();
    for (const loop of lakeLoops(map)) {
        const lake = new WallOutline([loop], width, height);
        const cell = (n: number, half: number): number => (n + .5) * size - half;
        let look: WaterLook | undefined;
        for (let row = 0; row < tiles.length && !look; row++) for (let col = 0; col < tiles.length && !look; col++) {
            if (tiles[row][col] === "~" && lake.near(cell(col, width / 2), cell(row, height / 2), size)) look = GROUND[layers!.biome(col, row)].water;
        }
        if (look) byLook.set(look, [...byLook.get(look) ?? [], loop]);
    }
    // The border goes far outside
    const border = [{ x: -w, y: -h }, { x: -w, y: h }, { x: w, y: h }, { x: w, y: -h }];
    return [...byLook].map(([look, loops]) => ({
        look,
        region: new Region(new WallOutline([border, ...loops], 2 * w, 2 * h), FOAM_WIDTH),
        banks: look.edge ? loops.flatMap((loop) => banks(loop, look.edge!.gap)).filter(({ x, y }) => !walls.near(x, y, 90) && !walls.isWall(x, y)) : [],
    }));
}

/** Places along a loop, `gap` units apart. */
function banks(loop: readonly Point[], gap: number): Bank[] {
    const out: Bank[] = [];
    let left = 0;
    loop.forEach((a, i) => {
        const b = loop[(i + 1) % loop.length], length = Math.hypot(b.x - a.x, b.y - a.y);
        for (; left < length; left += gap) {
            const f = left / length;
            out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, nx: (b.y - a.y) / length, ny: (a.x - b.x) / length });
        }
        left -= length;
    });
    return out;
}

/** Fills a free-standing wall with the crowns of its bushes. */
function plant(loop: readonly Point[], walls: WallOutline, [base, mark]: readonly [string, string], line: string): Bush[] {
    const bush = (points: readonly Point[], width: number, color: string): Bush => {
        const xs = points.map((p) => p.x), ys = points.map((p) => p.y), path = new Path2D();
        addLobes(path, points, width);
        return { box: { l: Math.min(...xs) - 40, t: Math.min(...ys) - 40, r: Math.max(...xs) + 40, b: Math.max(...ys) + 40 }, path, color, line };
    };
    const all = bush(loop, 105, base), bushes = [all], crowns: { x: number; y: number; r: number }[] = [];
    scatter(all.box, 90, 71, 0, (x, y, random) => {
        if (!walls.isWall(x, y) || walls.near(x, y, 132)) return;
        // The nearest wall may also be another one, but only outside of this.
        const r = Math.min(Math.min(...loop.map((p) => Math.hypot(p.x - x, p.y - y))) - 12, 190 + 130 * random(0));
        if (crowns.some((c) => Math.hypot(c.x - x, c.y - y) < (c.r + r) * .72)) return;
        crowns.push({ x, y, r });
        bushes.push(bush(circle(x, y, r - 14, x), 88, random(1) < .5 ? mark : base));
    });
    return bushes;
}

/** Fills the box and a little more: its edges may lie between two pixels. */
function flood(ctx: CanvasRenderingContext2D, { l, t, r, b }: WorldRect, color: string): void {
    ctx.fillStyle = color;
    ctx.fillRect(l - 20, t - 20, r - l + 40, b - t + 40);
}

/** The ground, water and walls of a part of a layered map, in world units. `markings` draws what lies under the walls. */
export function paintLayeredGround(ctx: CanvasRenderingContext2D, zoneId: ZoneId, area: WorldRect, markings: () => void): void {
    const scene = sceneOf(zoneId);
    const { l, t, r, b } = area;
    ctx.lineJoin = ctx.lineCap = "round";
    const walls = scene.walls.part(area);
    const near = scene.landmarks.filter((m) => m.x - m.reach < r && m.x + m.reach > l && m.y - m.reach < b && m.y + m.reach > t);
    if (!walls?.full) {
        const biomes = paintGrounds(ctx, scene, area, near);
        for (const mark of near) mark.paint(ctx, area);
        paintLitter(ctx, scene, area, near, biomes);
        for (const water of scene.waters) paintWater(ctx, scene, water, area);
        for (const mark of near) mark.paintOver?.(ctx, area);
        markings();
    }
    if (!walls) return;
    paintWalls(ctx, scene, area, walls);
    for (const mark of near) mark.paintTop?.(ctx, area);
}

/** Paints the grounds and returns those that may show in the box. */
function paintGrounds(ctx: CanvasRenderingContext2D, scene: Scene, area: WorldRect, near: readonly Landmark[]): Biome[] {
    const parts = scene.layers.map(({ region }) => region.part(area)), lowest = parts.map((part) => part?.full).lastIndexOf(true), seen: Biome[] = [];
    const paintTones = (biome: Biome, ground: Part | null): void => {
        const { tones } = GROUND[biome];
        if (!tones.length) return;
        ctx.save();
        if (ground && !ground.full) ctx.clip(ground.path);
        for (const { color, line, shape } of tones) {
            if (line) {
                ctx.strokeStyle = color;
                ctx.lineWidth = line;
                ctx.stroke(shape(area));
            } else {
                ctx.fillStyle = color;
                ctx.fill(shape(area));
            }
        }
        ctx.restore();
    };
    if (lowest < 0) {
        seen.push(scene.base);
        flood(ctx, area, GROUND[scene.base].base);
        paintTones(scene.base, null);
        for (const mark of near) mark.paintUnder?.(ctx, area);
    }
    scene.layers.forEach(({ biome, region }, i) => {
        const part = parts[i], above = scene.layers[i + 1];
        // One that a higher one hides entirely here is left out, and no trace of its edge shines through.
        if (!part || i < lowest || !part.full && parts[i + 1] && sameHere(region, above.region, area)) return;
        const color = GROUND[biome].base;
        if (part.full) flood(ctx, area, color);
        else {
            if (!scene.built) {
                ctx.globalAlpha = .55;
                ctx.strokeStyle = color;
                ctx.lineWidth = 2 * BAND;
                ctx.stroke(part.path);
                ctx.globalAlpha = 1;
            }
            ctx.fillStyle = color;
            ctx.fill(part.path);
        }
        if (parts[i + 1]?.full) return;
        seen.push(biome);
        paintTones(biome, part);
    });
    return seen;
}

/** Whether two layers cover the same ground in the box. */
function sameHere(a: Region, b: Region, { l, t, r, b: bottom }: WorldRect): boolean {
    for (let y = t - 100; y <= bottom + 100; y += 100) for (let x = l - 100; x <= r + 100; x += 100) if (a.has(x, y) !== b.has(x, y)) return false;
    return true;
}

/** Small shapes in few colours, away from every edge. */
function paintSmall(ctx: CanvasRenderingContext2D, { inks, passes }: Litter, area: WorldRect, free: (x: number, y: number, reach: number) => boolean): void {
    const { at, paint } = inkPaths(inks);
    for (const { gap, seed, reach, place } of passes) scatter(area, gap, seed, reach, (x, y, random) => place({ at, free }, x, y, random));
    paint(ctx);
}

/** A path for each ink, painted always in the same order, or shapes that overlap would change places from one cell to the next. */
function inkPaths(inks: Litter["inks"]) {
    const paths = new Map<string, Path2D>();
    const at = (ink: string): Path2D => {
        let path = paths.get(ink);
        if (!path) paths.set(ink, path = new Path2D());
        return path;
    };
    const paint = (ctx: CanvasRenderingContext2D): void => {
        for (const [ink, { color, line }] of Object.entries(inks)) {
            const path = paths.get(ink);
            if (!path) continue;
            if (line) {
                ctx.strokeStyle = color;
                ctx.lineWidth = line;
                ctx.stroke(path);
            } else {
                ctx.fillStyle = color;
                ctx.fill(path);
            }
        }
    };
    return { at, paint };
}

/** What lies on each ground: many small shapes, away from every edge. */
function paintLitter(ctx: CanvasRenderingContext2D, scene: Scene, area: WorldRect, near: readonly Landmark[], biomes: readonly Biome[]): void {
    const biomeAt = (x: number, y: number): Biome => {
        for (let i = scene.layers.length - 1; i >= 0; i--) if (scene.layers[i].region.has(x, y)) return scene.layers[i].biome;
        return scene.base;
    };
    const free = (x: number, y: number, reach: number): boolean =>
        !scene.walls.has(x, y) && !scene.waters.some(({ region }) => region.has(x, y)) && !scene.walls.outline.near(x, y, reach + RING_WIDTH) &&
        !scene.waters.some(({ region }) => region.outline.near(x, y, reach + 60)) && !scene.layers.some(({ region }) => region.outline.near(x, y, reach + BAND)) &&
        !near.some((m) => m.covers?.(x, y, reach));
    for (const biome of biomes) paintSmall(ctx, GROUND[biome].litter, area, (x, y, reach) => biomeAt(x, y) === biome && free(x, y, reach));
}

function paintWater(ctx: CanvasRenderingContext2D, scene: Scene, { look, region, banks }: Water, area: WorldRect): void {
    const part = region.part(area), { edge, surface } = look;
    if (part) {
        ctx.save();
        if (!part.full) {
            ctx.strokeStyle = look.damp;
            ctx.lineWidth = 2 * 54;
            ctx.stroke(part.path);
            ctx.fillStyle = look.foam;
            ctx.fill(part.path);
            ctx.clip(region.innerPart(area)?.path ?? new Path2D());
        }
        flood(ctx, area, look.base);
        for (const { color, shape } of look.tones) {
            ctx.fillStyle = color;
            ctx.fill(shape(area));
        }
        if (surface) paintSmall(ctx, surface, area, (x, y, reach) => region.has(x, y) && !region.outline.near(x, y, reach) && !scene.walls.outline.near(x, y, reach));
        ctx.restore();
    }
    if (!edge) return;
    const { at, paint } = inkPaths(edge.inks), { l, t, r, b } = area;
    for (const bank of banks) {
        const { x, y } = bank;
        if (x > l - edge.reach && x < r + edge.reach && y > t - edge.reach && y < b + edge.reach) edge.place(at, bank, randomAt(x, y, 171));
    }
    paint(ctx);
}

function paintWalls(ctx: CanvasRenderingContext2D, scene: Scene, area: WorldRect, walls: Part): void {
    if (!walls.full) {
        ctx.strokeStyle = RING;
        ctx.lineWidth = 2 * RING_WIDTH;
        ctx.stroke(walls.path);
    }
    const inner = scene.walls.innerPart(area), parts = scene.materials.map(({ material, region }) => ({ material, part: region.part(area) }));
    if (!parts.some(({ part }) => part?.full)) paintMaterial(ctx, scene, area, scene.material, walls, inner);
    for (const { material, part } of parts) {
        if (!part) continue;
        ctx.save();
        if (!part.full) ctx.clip(part.path);
        paintMaterial(ctx, scene, area, material, walls, inner);
        if (!part.full) {
            ctx.clip(walls.path);
            ctx.strokeStyle = WALL[material].line;
            ctx.lineWidth = 2 * LINE_WIDTH;
            ctx.stroke(part.path);
        }
        ctx.restore();
    }
    ctx.lineWidth = 12;
    for (const { box, path, color, line } of scene.bushes) {
        if (box.l > area.r || box.r < area.l || box.t > area.b || box.b < area.t) continue;
        ctx.strokeStyle = line;
        ctx.fillStyle = color;
        ctx.fill(path);
        ctx.stroke(path);
    }
}

/** The walls in the box as if all of them were of one material: a dark line along the edge, and its marks further in. */
function paintMaterial(ctx: CanvasRenderingContext2D, scene: Scene, area: WorldRect, material: WallMaterial, walls: Part, inner: Part | null): void {
    const { base, line, marks, apart } = WALL[material];
    ctx.save();
    if (walls.full) flood(ctx, area, base);
    else {
        ctx.fillStyle = line;
        ctx.fill(walls.path);
        ctx.fillStyle = base;
        if (inner) ctx.fill(inner.path);
        if (!apart) ctx.clip(inner?.path ?? new Path2D());
    }
    marks?.(ctx, area, scene.walls);
    ctx.restore();
}

const paths = new WeakMap<WallOutline, Path2D>();
/** The inside of an outline, filled up to the map's border. */
export function outlinePath(outline: WallOutline, width: number, height: number): Path2D {
    let path = paths.get(outline);
    if (path) return path;
    paths.set(outline, path = new Path2D());
    // Clockwise, as every loop has its wall on the right.
    path.rect(-width / 2, -height / 2, width, height);
    for (const loop of outline.loops) {
        path.moveTo(loop[0].x, loop[0].y);
        for (const { x, y } of loop) path.lineTo(x, y);
        path.closePath();
    }
    return path;
}

function strokeLoops(ctx: CanvasRenderingContext2D, outline: WallOutline, color: string, lineWidth: number): void {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (const loop of outline.loops) {
        if (loop.length < 2) continue;
        ctx.moveTo(loop[0].x, loop[0].y);
        for (let i = 1; i < loop.length; i++) ctx.lineTo(loop[i].x, loop[i].y);
        ctx.closePath();
    }
    ctx.stroke();
}

/** The kinds of water on a map, for its legend: in the order of the grounds around them. */
export function mapWaters(zoneId: ZoneId): readonly WaterLook[] {
    const { biomes } = zoneMap(zoneId).layers!, { waters } = sceneOf(zoneId);
    return [...new Set(biomes.map((biome) => GROUND[biome].water))].filter((look) => waters.some((water) => water.look === look));
}

/** A whole layered map with `scale` pixels per unit, its top left corner at the origin. */
export function paintLayeredMap(
    ctx: CanvasRenderingContext2D,
    zoneId: ZoneId,
    scale: number,
    wall: string,
    view: ZoneMapView = "biome"
): void {
    const { boss, shores, width, height, size, layers: cellLayers, tiles, cells } = zoneMap(zoneId), walls = mapWalls(zoneId);
    const scene = sceneOf(zoneId);
    const wallPath = outlinePath(walls, width, height);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width * scale, height * scale);
    ctx.clip();
    ctx.scale(scale, scale);
    ctx.translate(width / 2, height / 2);

    if (view === "difficulty") {
        const byRarity = new Map<number, Path2D>();
        const rows = tiles.length;
        const cols = tiles[0].length;
        const pad = 2 / scale;
        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
                const area = cellLayers!.area(col, row);
                const r = usualRarity({ area });
                let bucket = byRarity.get(r);
                if (!bucket) byRarity.set(r, (bucket = new Path2D()));
                bucket.rect(col * size - width / 2 - pad, row * size - height / 2 - pad, size + pad * 2, size + pad * 2);
            }
        }
        ctx.fillStyle = DIFFICULTY_WALL_COLOR;
        ctx.fillRect(-width / 2, -height / 2, width, height);
        for (const [r, path] of byRarity) {
            ctx.fillStyle = RARITIES[r]?.color ?? RARITIES[0].color;
            ctx.fill(path);
        }
        // Dashed Boss arena ring over the rarity colour
        ctx.save();
        ctx.fillStyle = "rgba(241, 78, 84, 0.14)";
        ctx.beginPath();
        ctx.arc(boss.x, boss.y, boss.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#f14e54";
        ctx.lineWidth = Math.max(1.8, 2.2) / scale;
        ctx.setLineDash([6 / scale, 4.5 / scale]);
        ctx.stroke();
        ctx.restore();

        // Muted slate water so lakes never look like Rare blue, then uniform dark walls
        ctx.fillStyle = DIFFICULTY_WATER_COLOR;
        ctx.fill(outlinePath(shores, width, height));
        ctx.fillStyle = DIFFICULTY_WALL_COLOR;
        ctx.fill(wallPath);
        strokeLoops(ctx, walls, "#1c2128", Math.max(1.1, 1.5) / scale);

        ctx.strokeStyle = DIFFICULTY_WALL_COLOR;
        ctx.lineWidth = 3 / scale;
        ctx.strokeRect(-width / 2, -height / 2, width, height);
        ctx.restore();
        return;
    }

    // Biome view: flat biome colours, Boss ring, water, and earth/rock/bush wall materials
    ctx.fillStyle = GROUND[scene.base].base;
    ctx.fillRect(-width / 2, -height / 2, width, height);
    for (const { biome, region } of scene.layers) {
        ctx.fillStyle = GROUND[biome].base;
        ctx.fill(outlinePath(region.outline, width + 2 * size, height + 2 * size));
    }
    if (view === "minimap") {
        const peaks = new Path2D();
        for (const cell of cells) if (usualRarity(cell) === 6) {
            peaks.rect(cell.x - size / 2, cell.y - size / 2, size, size);
        }
        ctx.fillStyle = RARITIES[6].color;
        ctx.fill(peaks);
    }
    ctx.save();
    ctx.fillStyle = "rgba(241, 78, 84, 0.2)";
    ctx.beginPath();
    ctx.arc(boss.x, boss.y, boss.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#f14e54";
    ctx.lineWidth = Math.max(1.6, 2) / scale;
    ctx.setLineDash([6 / scale, 4.5 / scale]);
    ctx.stroke();
    ctx.restore();

    const span = (tiles.length + 2 * AROUND) * size;
    for (const { look, region } of scene.waters) {
        ctx.fillStyle = look.map;
        ctx.fill(outlinePath(region.outline, span, span));
    }

    // Walls split into earth, rock, and bush islands (matching fields-biomes.png)
    ctx.save();
    ctx.clip(wallPath);
    ctx.fillStyle = wall;
    ctx.fillRect(-width / 2, -height / 2, width, height);
    for (const { material, region } of scene.materials) {
        ctx.fillStyle = WALL[material].map;
        ctx.fill(outlinePath(region.outline, span, span));
    }
    const bushPath = new Path2D();
    for (let row = 0; row < tiles.length; row++) {
        for (let col = 0; col < tiles[0].length; col++) {
            if (cellLayers!.wall(col, row) === "bush") {
                bushPath.rect(col * size - width / 2 - size * 0.5, row * size - height / 2 - size * 0.5, size * 2, size * 2);
            }
        }
    }
    ctx.fillStyle = WALL.bush.base;
    ctx.fill(bushPath);
    ctx.restore();

    strokeLoops(ctx, walls, "#232930", Math.max(1.1, 1.45) / scale);

    // No seam between the map's border and the wall colour around it
    ctx.strokeStyle = wall;
    ctx.lineWidth = 3 / scale;
    ctx.strokeRect(-width / 2, -height / 2, width, height);
    ctx.restore();
}
