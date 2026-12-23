import { RARITIES } from "../../../shared/src";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import type { Biome, WallMaterial } from "../../../shared/src/layeredMap";
import { WallOutline, type Point } from "../../../shared/src/wallOutline";
import { noise, wavyOutline } from "../../../shared/src/wavyOutline";
import { usualRarity, zoneMap, type Cell } from "../../../shared/src/zoneMap";
import { addEllipse, addLobes, addPolygon, circle, contour, Region, scatter, type Part, type WorldRect } from "./groundShapes";
import { landmarks, type Landmark } from "./landmarks";
import { mapWalls } from "./shortcutMemory";
import type { ZoneId } from "./zoneTheme";

// The look of maps with natural ground (#98), after docs/plan/assets/maps/concept_view.py. Everything is flat: one colour
// per shape, no gradients, nothing darker on its lower side. One pixel of the concept is about two units.

/** `dark` and `light` are the two tones of what lies on the ground. */
const GROUND: Readonly<Record<Biome, { base: string; dark: string; light: string }>> = {
    meadow: { base: "#7ec460", dark: "#75b659", light: "#88d168" },
    grove: { base: "#429658", dark: "#3b8950", light: "#48a261" },
    shore: { base: "#eadaaa", dark: "#dbca9b", light: "#f3e6bd" },
    stone: { base: "#c4c2bb", dark: "#aeaca5", light: "#d1cfc9" },
};
/** Flat ground colours used by both the map canvas and the map legend. */
export const BIOME_MAP_COLORS: Readonly<Record<Biome, string>> = {
    meadow: GROUND.meadow.base,
    grove: GROUND.grove.base,
    shore: GROUND.shore.base,
    stone: GROUND.stone.base,
};
export const WATER_MAP_COLOR = "#68a0ce";
export const DIFFICULTY_WATER_COLOR = "#465f73";
export const DIFFICULTY_WALL_COLOR = "#2f353e";
/** Later ones lie over earlier ones where they meet. */
const LAYERS: readonly Biome[] = ["meadow", "grove", "shore", "stone"];
const DUNES = "#dfcd99";
const WORN = "#bbb9b2";
const CRACKS = "#a5a39d";
const PETALS = ["#ffffff", "#ffe36b", "#f7b6d2"];
const LITTER_COLORS = [...Object.values(GROUND).flatMap(({ dark, light }) => [dark, light]), ...PETALS];
const WATER = { damp: "#d6c492", foam: "#96c4da", base: "#68a0ce", wave: "#7ab0d8" };
export const WALL: Readonly<Record<WallMaterial, { base: string; line: string; mark: string }>> = {
    earth: { base: "#7a5236", line: "#543724", mark: "#69462e" },
    rock: { base: "#969ea8", line: "#68707a", mark: "#818892" },
    bush: { base: "#2f7948", line: "#215b34", mark: "#35844f" },
};
/** The ring of darker ground around a wall. */
const RING = "rgba(0, 0, 0, 0.16)";
const RING_WIDTH = 42;
/** Dark line along a wall. Its outer side is where a tank stops. */
const LINE_WIDTH = 15;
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
}

interface Scene {
    /** From the second layer on: where it or a later one lies. */
    readonly layers: readonly { biome: Biome; region: Region }[];
    readonly water: Region;
    readonly walls: Region;
    /** Where walls are rock instead of earth. */
    readonly rock: Region;
    readonly bushes: readonly Bush[];
    readonly landmarks: readonly Landmark[];
}

const scenes = new Map<ZoneId, Scene>();

function sceneOf(zoneId: ZoneId): Scene {
    let scene = scenes.get(zoneId);
    if (scene) return scene;
    const { layers, tiles, walls, shores, size, width, height } = zoneMap(zoneId);
    const region = (inside: (col: number, row: number) => boolean, around: number, strength = 1): Region => {
        const n = tiles.length + 2 * around;
        const rows = Array.from({ length: n }, (_, row) => Array.from({ length: n }, (_, col) => (inside(col - around, row - around) ? "#" : ".")).join(""));
        return new Region(wavyOutline(rows, size, "#", strength, false));
    };
    // A shore that is no wall belongs to a lake: exactly the line that stops a tank there. The border goes far outside.
    const lakes = shores.loops.filter(([p]) => !walls.near(p.x, p.y, 1)), w = width / 2 + AROUND * size, h = height / 2 + AROUND * size;
    const border = [{ x: -w, y: -h }, { x: -w, y: h }, { x: w, y: h }, { x: w, y: -h }];
    scene = {
        layers: LAYERS.slice(1).map((biome, i) => ({ biome, region: region((col, row) => LAYERS.indexOf(layers!.biome(col, row)) > i, 1, 1.25) })),
        water: new Region(new WallOutline([border, ...lakes], 2 * w, 2 * h), FOAM_WIDTH),
        walls: new Region(walls, LINE_WIDTH),
        rock: region((col, row) => layers!.wall(col, row) === "rock", AROUND),
        bushes: walls.loops.filter(([p]) => layers!.wall(Math.floor((p.x + width / 2) / size), Math.floor((p.y + height / 2) / size)) === "bush")
            .flatMap((loop) => plant(loop, walls)),
        landmarks: landmarks(zoneId),
    };
    scenes.set(zoneId, scene);
    return scene;
}

/** Fills a free-standing wall with the crowns of its bushes. */
function plant(loop: readonly Point[], walls: WallOutline): Bush[] {
    const bush = (points: readonly Point[], width: number, color: string): Bush => {
        const xs = points.map((p) => p.x), ys = points.map((p) => p.y), path = new Path2D();
        addLobes(path, points, width);
        return { box: { l: Math.min(...xs) - 40, t: Math.min(...ys) - 40, r: Math.max(...xs) + 40, b: Math.max(...ys) + 40 }, path, color };
    };
    const { base, mark } = WALL.bush, all = bush(loop, 105, base), bushes = [all], crowns: { x: number; y: number; r: number }[] = [];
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
    if (!walls?.full) {
        const near = scene.landmarks.filter((m) => m.x - m.reach < r && m.x + m.reach > l && m.y - m.reach < b && m.y + m.reach > t);
        paintGrounds(ctx, scene, area, near);
        for (const mark of near) mark.paint(ctx, area);
        paintLitter(ctx, scene, area, near);
        paintWater(ctx, scene, area);
        for (const mark of near) mark.paintOver?.(ctx, area);
        markings();
    }
    if (walls) paintWalls(ctx, scene, area, walls);
}

function paintGrounds(ctx: CanvasRenderingContext2D, scene: Scene, area: WorldRect, near: readonly Landmark[]): void {
    const parts = scene.layers.map(({ region }) => region.part(area)), lowest = parts.map((part) => part?.full).lastIndexOf(true);
    if (lowest < 0) {
        flood(ctx, area, GROUND.meadow.base);
        for (const mark of near) mark.paintUnder?.(ctx, area);
    }
    scene.layers.forEach(({ biome, region }, i) => {
        const part = parts[i], above = scene.layers[i + 1];
        // One that a higher one hides entirely here is left out, and no trace of its edge shines through.
        if (!part || i < lowest || !part.full && parts[i + 1] && sameHere(region, above.region, area)) return;
        const color = GROUND[biome].base;
        if (part.full) flood(ctx, area, color);
        else {
            ctx.globalAlpha = .55;
            ctx.strokeStyle = color;
            ctx.lineWidth = 2 * BAND;
            ctx.stroke(part.path);
            ctx.globalAlpha = 1;
            ctx.fillStyle = color;
            ctx.fill(part.path);
        }
        if (parts[i + 1]?.full) return;
        if (biome === "shore") paintTone(ctx, part, DUNES, contour(area, 50, (x, y) => Math.sin((x * .72 + y) * .0072 + noise(x, y, 760, 21) * 2.9) - .12));
        if (biome === "stone") paintTone(ctx, part, WORN, contour(area, 60, (x, y) => noise(x, y, 830, 34) + .45 * noise(x, y, 390, 35) - .24));
    });
}

/** Whether two layers cover the same ground in the box. */
function sameHere(a: Region, b: Region, { l, t, r, b: bottom }: WorldRect): boolean {
    for (let y = t - 100; y <= bottom + 100; y += 100) for (let x = l - 100; x <= r + 100; x += 100) if (a.has(x, y) !== b.has(x, y)) return false;
    return true;
}

/** A second, broad tone of a ground: dunes on sand, worn places on stone. */
function paintTone(ctx: CanvasRenderingContext2D, ground: Part, color: string, tone: Path2D): void {
    ctx.save();
    if (!ground.full) ctx.clip(ground.path);
    ctx.fillStyle = color;
    ctx.fill(tone);
    ctx.restore();
}

/** Leaves, splinters, pebbles and slabs: many small shapes in two tones, away from every edge. */
function paintLitter(ctx: CanvasRenderingContext2D, scene: Scene, area: WorldRect, near: readonly Landmark[]): void {
    const paths = new Map<string, Path2D>();
    const at = (color: string): Path2D => {
        let path = paths.get(color);
        if (!path) paths.set(color, path = new Path2D());
        return path;
    };
    const biomeAt = (x: number, y: number): Biome => {
        for (let i = scene.layers.length - 1; i >= 0; i--) if (scene.layers[i].region.has(x, y)) return scene.layers[i].biome;
        return "meadow";
    };
    const free = (x: number, y: number, reach: number): boolean =>
        !scene.walls.has(x, y) && !scene.water.has(x, y) && !scene.walls.outline.near(x, y, reach + RING_WIDTH) &&
        !scene.water.outline.near(x, y, reach + 60) && !scene.layers.some(({ region }) => region.outline.near(x, y, reach + BAND)) &&
        !near.some((m) => m.covers?.(x, y, reach));
    scatter(area, 262, 31, 120, (x, y, random) => {
        const size = random(0), angle = random(1) * 6.3, tone = random(2) < .5 ? "dark" : "light", biome = biomeAt(x, y), color = GROUND[biome][tone];
        if (biome !== "stone") return;
        const r = 36 + 66 * size;
        if (random(12) > .7 + .6 * noise(x, y, 1100, 32) || !free(x, y, r)) return;
        // Worn slabs, and here and there a crack
        if (random(3) < .84) addPolygon(at(color), x, y, 5 + Math.floor(random(4) * 3), angle, (i) => r * (.72 + .42 * random(5 + i)));
        else {
            const path = at("crack");
            path.moveTo(x, y);
            for (let i = 0, a = angle, px = x, py = y; i < 4; i++) {
                a += (random(5 + i) - .5) * 1.7;
                path.lineTo(px += Math.cos(a) * (22 + 26 * random(9 + i)), py += Math.sin(a) * (22 + 26 * random(9 + i)));
            }
        }
    });
    scatter(area, 118, 11, 110, (x, y, random) => {
        // Thicker in some places than in others, so that it does not look like wallpaper
        if (random(3) > .72 + .5 * noise(x, y, 900, 12)) return;
        const biome = biomeAt(x, y), size = random(0), angle = random(1) * 6.3, tones = GROUND[biome], first = random(2) < .5;
        const path = at(first ? tones.dark : tones.light);
        if (biome === "meadow") {
            const r = 17 + 23 * size, turned = angle + 1 + random(5);
            if (!free(x, y, r)) return;
            addEllipse(path, x, y, r, r * .6, angle);
            // Some leaves grow in pairs
            const px = x + r * 1.3 * Math.cos(turned), py = y + r * 1.3 * Math.sin(turned);
            if (random(4) < .3 && free(px, py, r)) addEllipse(path, px, py, r * .8, r * .5, turned);
        } else if (biome === "grove") {
            const r = 15 + 29 * size;
            if (free(x, y, r)) addPolygon(path, x, y, 3, angle, r);
        } else if (biome === "shore") {
            const r = 9 + 13 * size;
            if (random(4) < .5 && free(x, y, r)) addPolygon(path, x, y, 4, angle, r);
        } else if (random(4) < .32 && free(x, y, 16)) addPolygon(path, x, y, 5, angle, 7 + 9 * size);
    });
    // Small groups of flowers, rare enough to stay a find
    scatter(area, 760, 51, 120, (x, y, random) => {
        if (random(0) > .62 || biomeAt(x, y) !== "meadow") return;
        const color = PETALS[Math.floor(random(1) * PETALS.length)];
        for (let k = 0; k < 3 + random(2) * 3; k++) {
            const fx = x + (random(10 + k) - .5) * 190, fy = y + (random(20 + k) - .5) * 190;
            if (biomeAt(fx, fy) !== "meadow" || !free(fx, fy, 20)) continue;
            for (let p = 0; p < 5; p++) {
                const a = random(30 + k) * 6.3 + p * Math.PI * .4;
                addEllipse(at(color), fx + 9 * Math.cos(a), fy + 9 * Math.sin(a), 6.5, 6.5);
            }
            addEllipse(at("heart"), fx, fy, 5.5, 5.5);
        }
    });
    const cracks = paths.get("crack"), hearts = paths.get("heart");
    if (cracks) {
        ctx.strokeStyle = CRACKS;
        ctx.lineWidth = 7;
        ctx.stroke(cracks);
    }
    // Always in the same order, or shapes that overlap would change places from one cell to the next
    for (const color of LITTER_COLORS) {
        const path = paths.get(color);
        if (!path) continue;
        ctx.fillStyle = color;
        ctx.fill(path);
    }
    if (hearts) {
        ctx.fillStyle = "#e9a93a";
        ctx.fill(hearts);
    }
}

function paintWater(ctx: CanvasRenderingContext2D, scene: Scene, area: WorldRect): void {
    const part = scene.water.part(area);
    if (!part) return;
    ctx.save();
    if (!part.full) {
        ctx.strokeStyle = WATER.damp;
        ctx.lineWidth = 2 * 54;
        ctx.stroke(part.path);
        ctx.fillStyle = WATER.foam;
        ctx.fill(part.path);
        ctx.clip(scene.water.innerPart(area)?.path ?? new Path2D());
    }
    flood(ctx, area, WATER.base);
    ctx.fillStyle = WATER.wave;
    ctx.fill(contour(area, 50, (x, y) => Math.sin((x * .8 + y) * .0104 + noise(x, y, 640, 23) * 3.6)));
    ctx.restore();
}

function paintWalls(ctx: CanvasRenderingContext2D, scene: Scene, area: WorldRect, walls: Part): void {
    if (!walls.full) {
        ctx.strokeStyle = RING;
        ctx.lineWidth = 2 * RING_WIDTH;
        ctx.stroke(walls.path);
    }
    const inner = scene.walls.innerPart(area), rock = scene.rock.part(area);
    if (!rock?.full) paintMaterial(ctx, scene, area, "earth", walls, inner);
    if (rock) {
        ctx.save();
        if (!rock.full) ctx.clip(rock.path);
        paintMaterial(ctx, scene, area, "rock", walls, inner);
        if (!rock.full) {
            ctx.clip(walls.path);
            ctx.strokeStyle = WALL.rock.line;
            ctx.lineWidth = 2 * LINE_WIDTH;
            ctx.stroke(rock.path);
        }
        ctx.restore();
    }
    ctx.strokeStyle = WALL.bush.line;
    ctx.lineWidth = 12;
    for (const { box, path, color } of scene.bushes) {
        if (box.l > area.r || box.r < area.l || box.t > area.b || box.b < area.t) continue;
        ctx.fillStyle = color;
        ctx.fill(path);
        ctx.stroke(path);
    }
}

/** The walls in the box as if all of them were of one material: a dark line along the edge, and stones further in. */
function paintMaterial(ctx: CanvasRenderingContext2D, scene: Scene, area: WorldRect, material: WallMaterial, walls: Part, inner: Part | null): void {
    const { base, line, mark } = WALL[material];
    if (walls.full) flood(ctx, area, base);
    else {
        ctx.fillStyle = line;
        ctx.fill(walls.path);
        ctx.fillStyle = base;
        if (inner) ctx.fill(inner.path);
    }
    const marks = new Path2D();
    scatter(area, 200, 41, 50, (x, y, random) => {
        const r = 11 + 27 * random(0) ** 1.6;
        if (random(1) < .74 && scene.walls.has(x, y) && !scene.walls.outline.near(x, y, r + LINE_WIDTH + 8)) addPolygon(marks, x, y, 8, random(2) * 6.3, r);
    });
    ctx.fillStyle = mark;
    ctx.fill(marks);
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

/** A whole layered map with `scale` pixels per unit, its top left corner at the origin. */
export function paintLayeredMap(
    ctx: CanvasRenderingContext2D,
    zoneId: ZoneId,
    scale: number,
    wall: string,
    view: "biome" | "difficulty" = "biome"
): void {
    const { boss, shores, width, height, size, layers: cellLayers, tiles } = zoneMap(zoneId), walls = mapWalls(zoneId);
    const scene = sceneOf(zoneId);
    const wallPath = outlinePath(walls, width, height);
    const waterPath = outlinePath(shores, width, height);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width * scale, height * scale);
    ctx.clip();
    ctx.scale(scale, scale);
    ctx.translate(width / 2, height / 2);

    if (view === "difficulty") {
        const zoneDef = EXPEDITION.zones.find((z) => z.id === zoneId)!;
        const byRarity = new Map<number, Path2D>();
        const rows = tiles.length;
        const cols = tiles[0].length;
        const pad = 2 / scale;
        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
                const area = cellLayers!.area(col, row);
                const r = usualRarity(zoneDef, { area, depth: 0 } as Cell);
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
        ctx.fill(waterPath);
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
    ctx.fillStyle = GROUND.meadow.base;
    ctx.fillRect(-width / 2, -height / 2, width, height);
    for (const { biome, region } of scene.layers) {
        ctx.fillStyle = GROUND[biome].base;
        ctx.fill(outlinePath(region.outline, width + 2 * size, height + 2 * size));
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

    ctx.fillStyle = WATER.base;
    ctx.fill(waterPath);

    // Walls split into earth, rock, and bush islands (matching fields-biomes.png)
    ctx.save();
    ctx.clip(wallPath);
    ctx.fillStyle = wall;
    ctx.fillRect(-width / 2, -height / 2, width, height);
    const rockSpan = (tiles.length + 2 * AROUND) * size;
    ctx.fillStyle = "#525a66";
    ctx.fill(outlinePath(scene.rock.outline, rockSpan, rockSpan));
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
