import type { WallMaterial } from "../../../shared/src/layeredMap";
import { hash, noise } from "../../../shared/src/wavyOutline";
import { addEllipse, addLine, addLoop, addPolygon, addSplinter, addStrip, contour, honeycomb, paintFacets, scatter, type Region, type WorldRect } from "./groundShapes";
import { bricks, joints, plates, slabs, some, upon, type Piece } from "./paving";

const PI2 = Math.PI * 2;
/** Dark line along a wall. Its outer side is where a tank stops. */
export const LINE_WIDTH = 15;

export interface WallLook {
    readonly base: string;
    readonly line: string;
    /** On maps, where the ground should stand out. */
    readonly map: string;
    /** Drawn as single plants of these two colours, not as a mass. */
    readonly plants?: readonly [string, string];
    /** The marks keep away from the line by themselves; others are cut off there. */
    readonly apart?: true;
    /** What the wall shows further in. */
    marks?(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void;
}

/** Stones of all sizes. */
const stones = (color: string) => (ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void => {
    const path = new Path2D();
    scatter(area, 200, 41, 50, (x, y, random) => {
        const r = 11 + 27 * random(0) ** 1.6;
        if (random(1) < .74 && walls.has(x, y) && !walls.outline.near(x, y, r + LINE_WIDTH + 8)) addPolygon(path, x, y, 8, random(2) * 6.3, r);
    });
    ctx.fillStyle = color;
    ctx.fill(path);
};

/** Layers of sand of different thickness that run through all rocks at the same height. */
function strata(ctx: CanvasRenderingContext2D, area: WorldRect): void {
    const layer = (x: number, y: number): number => {
        const height = y + x * .12 + 95 * noise(x, y, 900, 141) + 26 * noise(x, y, 260, 142);
        return Math.sin(height / 68 + 1.9 * noise(0, height, 520, 143)) + .35 * noise(x * .4, y, 420, 144);
    };
    for (const [color, side, from] of [["#9b6936", 1, .45], ["#b7834b", -1, .62]] as const) {
        ctx.fillStyle = color;
        ctx.fill(contour(area, 50, (x, y) => side * layer(x, y) - from));
    }
}

/** Roots that grow thinner towards their end, one across the other. */
function tangle(ctx: CanvasRenderingContext2D, area: WorldRect): void {
    ctx.strokeStyle = "#3a3d25";
    ctx.lineWidth = 16;
    scatter(area, 215, 161, 560, (x, y, random) => {
        const path = new Path2D(), width = 14 + 26 * random(0) ** 1.4, turn = (random(1) - .5) * 1.1;
        let angle = random(2) * Math.PI * 2, px = x, py = y;
        const points: [number, number][] = [[x, y]];
        for (let i = 0; i < 6; i++) {
            angle += turn + (random(3 + i) - .5) * 1.1;
            points.push([px += 88 * Math.cos(angle), py += 88 * Math.sin(angle)]);
        }
        addStrip(path, points, (along) => width * (1 - .8 * along));
        ctx.stroke(path);
        ctx.fillStyle = random(9) < .5 ? "#5d613c" : random(10) < .5 ? "#535735" : "#686943";
        ctx.fill(path);
    });
}

/** Fills a path, or draws it as lines of the width `line`. */
function ink(ctx: CanvasRenderingContext2D, path: Path2D, color: string, line = 0): void {
    if (line) {
        ctx.strokeStyle = color;
        ctx.lineWidth = line;
        ctx.stroke(path);
    } else {
        ctx.fillStyle = color;
        ctx.fill(path);
    }
}

/** Courses of bricks, some darker, some fallen out, and every now and then a band of bricks on end. */
const COURSES = bricks(230, 100, 901), ON_END = bricks(60, 1500, 911);
function brickwork(ctx: CanvasRenderingContext2D, area: WorldRect): void {
    ink(ctx, some(COURSES, ({ random }) => random(0) < .2)(area), "#81694b");
    ink(ctx, some(COURSES, ({ random }) => random(0) > .87)(area), "#968063");
    ink(ctx, joints(COURSES)(area), "#74604a", 9);
    ink(ctx, some(COURSES, ({ x, y, random }) => random(1) < .02 + .3 * Math.max(0, noise(x, y, 900, 902) - .45))(area), "#675439");
    // The band
    const band = new Path2D(), lines = new Path2D();
    ON_END({ ...area, t: area.t - 200 }, ({ x, y }) => {
        if (y + 200 < area.t || y > area.b) return;
        band.rect(x + 4, y + 5, 52, 190);
        lines.rect(x, y, 60, 200);
    });
    ink(ctx, lines, "#74604a");
    ink(ctx, band, "#9d8768");
}

/** Panels with rivets, some of them braced by beams, some with vents, and pipes in front of them. */
const PANELS = slabs(250, 921);
const braced = ({ w, h, random }: Piece): boolean => w === h && w === 500 && random(1) < .34;
const vented = (piece: Piece): boolean => !braced(piece) && piece.w >= 500 && piece.random(2) < .16;
function steelwork(ctx: CanvasRenderingContext2D, area: WorldRect): void {
    ink(ctx, some(PANELS, ({ random }) => random(0) < .26)(area), "#626d79");
    ink(ctx, some(PANELS, ({ random }) => random(0) > .84)(area), "#727d8a");
    ink(ctx, joints(PANELS)(area), "#55606b", 10);
    const beams = new Path2D(), slots = new Path2D(), rivets = new Path2D();
    PANELS(area, (piece) => {
        const { x, y, w, h } = piece;
        for (const px of [x + 30, x + w - 30]) for (const py of [y + 30, y + h - 30]) addEllipse(rivets, px, py, 9, 9);
        if (braced(piece)) {
            beams.moveTo(x + 55, y + 55);
            beams.lineTo(x + w - 55, y + h - 55);
            beams.moveTo(x + w - 55, y + 55);
            beams.lineTo(x + 55, y + h - 55);
        } else if (vented(piece)) for (let k = 0; k < 4; k++) {
            slots.moveTo(x + w / 2 - 105, y + h / 2 + (k - 1.5) * 34);
            slots.lineTo(x + w / 2 + 105, y + h / 2 + (k - 1.5) * 34);
        }
    });
    ink(ctx, beams, "#7c8895", 34);
    ink(ctx, slots, "#4d5761", 15);
    ink(ctx, rivets, "#55606b");
    // Two pipes that run through all of the works at the same height
    const pipes = new Path2D(), flanges = new Path2D();
    for (let row = Math.floor(area.t / 1750) - 1; row * 1750 < area.b; row++) {
        const y = row * 1750 + 375;
        for (const [k, half] of [[0, 27], [1, 17]] as const) {
            const py = y + k * 78;
            pipes.rect(area.l - 20, py - half, area.r - area.l + 40, 2 * half);
            for (let col = Math.floor(area.l / 750); col * 750 < area.r + 40; col++) flanges.rect(col * 750 + 200 * k - 20, py - half - 11, 40, 2 * half + 22);
        }
    }
    ink(ctx, pipes, "#8793a0");
    ink(ctx, flanges, "#9aa5b1");
}

/** Cast slabs with the holes of their moulds and the marks that water leaves below the joints; here and there an outlet. */
const CAST = plates(375, 941);
function castwork(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    ink(ctx, some(CAST, ({ random }) => random(0) < .25)(area), "#556352");
    ink(ctx, some(CAST, ({ random }) => random(0) > .84)(area), "#637261");
    ink(ctx, upon(CAST, 0, (path, { x, y, w, random }) => {
        for (let k = 0; k < 4; k++) {
            if (random(2 + k) > .42) continue;
            const wide = 14 + 32 * random(6 + k), px = x + 30 + (w - 60 - wide) * random(10 + k), deep = 70 + 210 * random(14 + k);
            path.rect(px, y, wide, deep);
            if (random(18 + k) < .6) path.rect(px + wide + 9, y, 9, deep * .55);
        }
    })(area), "#4e5c4d");
    ink(ctx, joints(CAST)(area), "#495647", 10);
    ink(ctx, upon(CAST, 0, (path, { x, y, w, h }) => {
        for (const px of [x + 70, x + w - 70]) for (const py of [y + 70, y + h - 70]) addEllipse(path, px, py, 13, 13);
    })(area), "#495647");
    const collar = new Path2D(), mouth = new Path2D(), trickle = new Path2D(), drip = new Path2D();
    scatter(area, 1450, 951, 480, (x, y, random) => {
        if (random(0) > .8 || !walls.has(x, y) || walls.outline.near(x, y, 215)) return;
        const r = 92 + 40 * random(1), deep = 150 + 170 * random(2);
        addEllipse(collar, x, y, r + 34, r + 34);
        addEllipse(mouth, x, y, r, r);
        trickle.moveTo(x, y + r * .72);
        trickle.lineTo(x, y + r + deep);
        for (const side of [-1, 1]) {
            drip.moveTo(x + side * 42, y + r * .72);
            drip.lineTo(x + side * 42, y + r + deep * (.2 + .5 * random(3 + side)));
        }
    });
    ink(ctx, collar, "#78876f");
    ink(ctx, mouth, "#323c32");
    ink(ctx, trickle, "#77743a", 74);
    ink(ctx, drip, "#77743a", 26);
}

/** What lies up to `deep` units behind the edge of a wall. */
const band = (ctx: CanvasRenderingContext2D, edge: Path2D, deep: number, color: string): void => ink(ctx, edge, color, 2 * deep);

/** Layers of agate behind the edge, crystals that grow inwards from them, and hollows of the same kind deep in the rock. */
const LAYERS = [[338, "#7a6fc0"], [316, "#3a356f"], [250, "#5964a8"], [226, "#302c60"], [138, "#4c4f92"], [112, "#38356e"], [58, "#2a2653"]] as const;
function agate(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    paintFacets(ctx, area, 300, 971, ["#302a5a", "#241f47", "#372f66"]);
    const dark = new Path2D(), light = new Path2D(), shells = [new Path2D(), new Path2D(), new Path2D(), new Path2D()], heart = new Path2D();
    const tooth = (x: number, y: number, dx: number, dy: number, half: number): void => {
        const d = Math.hypot(dx, dy), nx = -dy / d * half, ny = dx / d * half;
        for (const [path, side] of [[dark, 1], [light, -1]] as const) {
            addLine(path, [[x + side * nx, y + side * ny], [x + dx * .62 + side * nx * .92, y + dy * .62 + side * ny * .92], [x + dx, y + dy], [x + dx * .6 - nx * .15, y + dy * .6 - ny * .15], [x - nx * .15, y - ny * .15]]);
            path.closePath();
        }
    };
    scatter(area, 1250, 981, 330, (x, y, random) => {
        const r = 110 + 190 * random(0) ** 1.5;
        if (random(1) > .85 || !walls.has(x, y) || walls.outline.near(x, y, r + 420)) return;
        const turn = random(2) * PI2, uneven = (i: number): number => .9 + .2 * random(5 + i);
        shells.forEach((path, k) => addLoop(path, Array.from({ length: 11 }, (_, i) => {
            const a = i * PI2 / 11, d = r * (1 - .13 * k) * uneven(i), u = d * 1.3 * Math.cos(a), v = d * .85 * Math.sin(a);
            return { x: x + u * Math.cos(turn) - v * Math.sin(turn), y: y + u * Math.sin(turn) + v * Math.cos(turn) };
        })));
        addEllipse(heart, x, y, r * .66, r * .4, turn);
        for (let i = 0; i < 11; i++) {
            if (random(40 + i) < .25) continue;
            const a = i * PI2 / 11, u = r * .72 * uneven(i) * Math.cos(a), v = r * .46 * uneven(i) * Math.sin(a), long = .3 + .55 * random(20 + i);
            const [cos, sin] = [Math.cos(turn), Math.sin(turn)], [dx, dy] = [u * cos - v * sin, u * sin + v * cos];
            tooth(x + dx, y + dy, -long * dx, -long * dy, r * (.08 + .07 * random(30 + i)));
        }
    });
    shells.forEach((path, k) => ink(ctx, path, ["#454b89", "#2b2758", "#5d559f", "#332e64"][k]));
    ink(ctx, heart, "#241f47");
    walls.rim.along(area, 92, 680, ({ x, y, nx, ny, n }) => {
        const long = 80 + 190 * hash(n, 1, 991) ** 1.6, lean = (hash(n, 2, 991) - .5) * .7, dx = nx - ny * lean, dy = ny + nx * lean;
        tooth(x + nx * 322, y + ny * 322, dx * long, dy * long, 30 + 20 * hash(n, 3, 991));
    });
    ink(ctx, dark, "#6457a8");
    ink(ctx, light, "#8d7fd2");
    const edge = walls.rim.line(area, 360);
    for (const [deep, color] of LAYERS) band(ctx, edge, deep, color);
}

/** Basalt that has cooled to columns, seen from above: some stand higher, and between some of them it still glows. */
function columns(ctx: CanvasRenderingContext2D, area: WorldRect): void {
    const low = new Path2D(), high = new Path2D(), top = new Path2D(), gaps = new Path2D(), glow = new Path2D();
    honeycomb(area, 168, 142, .5, 1601, (corners, random) => {
        const roll = random(0), [mx, my] = [0, 1].map((k) => corners.reduce((sum, corner) => sum + corner[k], 0) / 6);
        const add = (path: Path2D, share: number): void => {
            addLine(path, corners.map(([x, y]) => [mx + (x - mx) * share, my + (y - my) * share]));
            path.closePath();
        };
        if (roll < .27) add(low, 1);
        else if (roll > .72) add(high, 1);
        if (roll > .8) add(top, .66);
        add(noise(mx, my, 900, 1611) + .5 * noise(mx, my, 300, 1612) > .62 ? glow : gaps, 1);
    });
    ink(ctx, low, "#30232a");
    ink(ctx, high, "#46343d");
    ink(ctx, top, "#523e48");
    ink(ctx, gaps, "#21171c", 12);
    ink(ctx, glow, "#21171c", 20);
    ink(ctx, glow, "#8c3f2c", 8);
}

/** The top of a castle wall: battlements along the edge, a paved walk behind them, and roofs and towers further in. */
const YARD = slabs(190, 1631);
function battlements(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    ink(ctx, some(YARD, ({ random }) => random(0) < .3)(area), "#474155");
    ink(ctx, joints(YARD)(area), "#443e52", 8);
    const eaves = new Path2D(), roof = new Path2D(), tiles = new Path2D(), ridge = new Path2D(), drum = new Path2D(), teeth = new Path2D(), cone = new Path2D(), wedges = new Path2D(), knob = new Path2D();
    scatter(area, 1120, 1641, 620, (x, y, random) => {
        if (!walls.has(x, y) || random(0) > .86) return;
        if (random(1) < .4) {
            const r = 170 + 70 * random(2);
            if (walls.outline.near(x, y, r + 430)) return;
            addTower(x, y, r, random(3), { drum, teeth, cone, wedges, knob });
            return;
        }
        const long = 260 + 170 * random(2), half = 150 + 50 * random(3), a = Math.floor(random(4) * 4) * Math.PI / 4, cos = Math.cos(a), sin = Math.sin(a);
        if (walls.outline.near(x, y, long + 400)) return;
        const at = (u: number, v: number): [number, number] => [x + u * cos - v * sin, y + u * sin + v * cos];
        const box = (path: Path2D, u: number, v: number, w: number, h: number): void => {
            addLine(path, [at(u - w, v - h), at(u + w, v - h), at(u + w, v + h), at(u - w, v + h)]);
            path.closePath();
        };
        box(eaves, 0, 0, long + 16, half + 16);
        box(roof, 0, 0, long, half);
        for (const side of [-1, 1]) for (let v = 38; v < half - 10; v += 38) {
            const shift = 19 * (v / 38 % 2);
            addLine(tiles, [at(-long, side * v), at(long, side * v)]);
            for (let u = -long + 30 + shift; u < long; u += 76) addLine(tiles, [at(u, side * (v - 38)), at(u, side * v)]);
        }
        box(ridge, 0, 0, long, 11);
        box(ridge, long * (random(5) - .5), half * .5 * (random(6) < .5 ? -1 : 1), 30, 30);
    });
    ink(ctx, eaves, "#393346");
    ink(ctx, roof, "#5f4c60");
    ink(ctx, tiles, "#523f53", 7);
    ink(ctx, ridge, "#7b6679");
    paintTowers(ctx, { drum, teeth, cone, wedges, knob });

    const edge = walls.rim.line(area, 360), across = new Path2D(), merlons = new Path2D();
    band(ctx, edge, 326, "#393346");
    band(ctx, edge, 304, "#706984");
    band(ctx, edge, 276, "#5b546c");
    walls.rim.along(area, 158, 300, ({ x, y, nx, ny, n }) => {
        const at = (deep: number, side: number): [number, number] => [x + nx * deep - ny * side, y + ny * deep + nx * side];
        if (n % 2) addLine(across, [at(96, 79), at(276, 79)]);
        else addLine(across, [at(96, 79), at(186, 79)]);
        addLine(merlons, [at(26, -48), at(26, 48), at(88, 48), at(88, -48)]);
        merlons.closePath();
    });
    ink(ctx, across, "#4e475e", 7);
    band(ctx, edge, 100, "#393346");
    ink(ctx, merlons, "#847d97");
}
interface TowerPaths { readonly drum: Path2D; readonly teeth: Path2D; readonly cone: Path2D; readonly wedges: Path2D; readonly knob: Path2D }
export const towerPaths = (): TowerPaths => ({ drum: new Path2D(), teeth: new Path2D(), cone: new Path2D(), wedges: new Path2D(), knob: new Path2D() });
/** A round tower: a ring of battlements around a pointed roof. */
export function addTower(x: number, y: number, r: number, turn: number, { drum, teeth, cone, wedges, knob }: TowerPaths): void {
    const spot = (a: number, d: number): [number, number] => [x + d * Math.cos(a), y + d * Math.sin(a)], count = Math.round(r / 19);
    addEllipse(drum, x, y, r, r);
    for (let k = 0; k < count; k++) {
        const a = turn + k * PI2 / count, half = PI2 / count * .31;
        addLine(teeth, [spot(a - half, r * .95), spot(a + half, r * .95), spot(a + half, r * .79), spot(a - half, r * .79)]);
        teeth.closePath();
    }
    addPolygon(cone, x, y, 16, turn, r * .68);
    for (let k = 0; k < 16; k += 2) {
        addLine(wedges, [[x, y], spot(turn + k * PI2 / 16, r * .68), spot(turn + (k + 1) * PI2 / 16, r * .68)]);
        wedges.closePath();
    }
    addEllipse(knob, x, y, r * .09, r * .09);
}
export function paintTowers(ctx: CanvasRenderingContext2D, { drum, teeth, cone, wedges, knob }: TowerPaths): void {
    ink(ctx, drum, "#393346");
    ink(ctx, teeth, "#847d97");
    ink(ctx, cone, "#5f4c60");
    ink(ctx, wedges, "#6f5a6e");
    ink(ctx, knob, "#b59a63");
}

/** Stepped slate cliff: tilted schist strata, parallel cleavage seams and a stepped cliff brow. */
function slateCliff(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    const strata = (x: number, y: number): number => {
        const u = x * .9 + y * .44, v = y * .9 - x * .44;
        return Math.sin(v / 74 + 1.4 * noise(u, v, 560, 1701)) + .35 * noise(u * .4, v, 340, 1702);
    };
    ink(ctx, contour(area, 55, (x, y) => strata(x, y) - .42), "#3f4b5a");
    ink(ctx, contour(area, 55, (x, y) => -strata(x, y) - .56), "#566578");
    const seams = new Path2D();
    scatter(area, 290, 1705, 190, (x, y, random) => {
        if (random(0) > .72 || !walls.has(x, y)) return;
        const a = -.42 + (random(1) - .5) * .18, half = 68 + 86 * random(2), cos = Math.cos(a), sin = Math.sin(a);
        addLine(seams, [[x - half * cos, y - half * sin], [x + half * cos, y + half * sin]]);
    });
    ink(ctx, seams, "#34404e", 8);
    const edge = walls.rim.line(area, 150);
    band(ctx, edge, 108, "#556477");
    band(ctx, edge, 52, "#3d4958");
}

/** Oxidized copper girder frame: bronze panels, verdigris patina patches, cross-bracing and ceramic discs. */
const COPPER_BAYS = slabs(250, 1711);
function copperFrame(ctx: CanvasRenderingContext2D, area: WorldRect): void {
    ink(ctx, some(COPPER_BAYS, ({ random }) => random(0) < .28)(area), "#644432");
    ink(ctx, some(COPPER_BAYS, ({ random }) => random(0) > .8)(area), "#815c46");
    // Verdigris patina creeping across panels
    ink(ctx, contour(area, 55, (x, y) => noise(x, y, 720, 1715) + .45 * noise(x, y, 270, 1716) - .26), "#547c70");
    ink(ctx, contour(area, 55, (x, y) => noise(x, y, 720, 1715) + .45 * noise(x, y, 270, 1716) - .54), "#658f82");
    ink(ctx, joints(COPPER_BAYS)(area), "#4e3426", 11);
    const trusses = new Path2D(), rivets = new Path2D(), rings = new Path2D(), caps = new Path2D();
    COPPER_BAYS(area, ({ x, y, w, h, random }) => {
        for (const px of [x + 30, x + w - 30]) for (const py of [y + 30, y + h - 30]) addEllipse(rivets, px, py, 8, 8);
        if (w >= 500 && h >= 500 && random(1) < .46) {
            addLine(trusses, [[x + 48, y + 48], [x + w - 48, y + h - 48]]);
            addLine(trusses, [[x + w - 48, y + 48], [x + 48, y + h - 48]]);
            addEllipse(rings, x + w / 2, y + h / 2, 42, 42);
            addEllipse(caps, x + w / 2, y + h / 2, 22, 22);
        }
    });
    ink(ctx, trusses, "#8a644c", 22);
    ink(ctx, rivets, "#4a3022");
    ink(ctx, rings, "#4a3022");
    ink(ctx, caps, "#90a1a5");
}

/** Thunder rock: fractured dark indigo facets, stepped rim and forked scorched seams. */
function stormBasalt(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    paintFacets(ctx, area, 280, 1731, ["#2b3549", "#3d4a62", "#252e40"]);
    const cracks = new Path2D(), veins = new Path2D();
    scatter(area, 420, 1735, 220, (x, y, random) => {
        if (random(0) > .56 || !walls.has(x, y)) return;
        const a = random(1) * PI2, step = 46 + 34 * random(2), pts: [number, number][] = [[x - step * Math.cos(a), y - step * Math.sin(a)]];
        let dir = a;
        for (let i = 0; i < 3; i++) {
            dir += (random(3 + i) - .5) * 1.1;
            const [px, py] = pts[pts.length - 1];
            pts.push([px + step * Math.cos(dir), py + step * Math.sin(dir)]);
        }
        addSplinter(cracks, pts, (t) => 11 * (1 - .72 * t));
        if (random(9) < .45) addLine(veins, pts.slice(0, 3));
    });
    ink(ctx, cracks, "#1f2636");
    ink(ctx, veins, "#556887", 4);
    const edge = walls.rim.line(area, 180);
    band(ctx, edge, 134, "#293347");
    band(ctx, edge, 88, "#3e4b64");
    band(ctx, edge, 40, "#242d3e");
}

/** Arctic iceberg: faceted blue cliff faces, wind-carved snow caps and pressure cracks. */
function icebergWall(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    paintFacets(ctx, area, 300, 1751, ["#577890", "#415f75", "#6587a0"]);
    // Snow-cap shelves kept back from the outer wall rim
    const cap = (x: number, y: number): number => noise(x, y, 760, 1755) + .45 * noise(x, y, 280, 1756);
    ink(ctx, contour(area, 55, (x, y) => cap(x, y) - .18), "#7ea0b7");
    ink(ctx, contour(area, 55, (x, y) => cap(x, y) - .48), "#9dbcd0");
    const cracks = new Path2D();
    scatter(area, 380, 1761, 180, (x, y, random) => {
        if (random(0) > .55 || !walls.has(x, y)) return;
        const a = random(1) * PI2, len = 62 + 88 * random(2);
        addLine(cracks, [[x - len * .5 * Math.cos(a), y - len * .5 * Math.sin(a)], [x + len * .1 * Math.cos(a + .3), y + len * .1 * Math.sin(a + .3)], [x + len * .5 * Math.cos(a), y + len * .5 * Math.sin(a)]]);
    });
    ink(ctx, cracks, "#324d61", 7);
    const edge = walls.rim.line(area, 150);
    band(ctx, edge, 102, "#5b7d95");
    band(ctx, edge, 42, "#3a566b");
}

/** Frozen ship hull: staggered riveted hull plates, raised weld seams, structural ribs and clinging frost. */
const HULL_PLATES = bricks(340, 165, 1771);
function frozenHull(ctx: CanvasRenderingContext2D, area: WorldRect): void {
    ink(ctx, some(HULL_PLATES, ({ random }) => random(0) < .26)(area), "#3e4d58");
    ink(ctx, some(HULL_PLATES, ({ random }) => random(0) > .82)(area), "#51636f");
    ink(ctx, some(HULL_PLATES, ({ random }) => random(1) < .1)(area), "#574f4c");
    ink(ctx, joints(HULL_PLATES)(area), "#2e3b45", 10);
    // Weld beads, rivets and heavy hull ribs
    const welds = new Path2D(), rivets = new Path2D(), ribs = new Path2D(), ribLine = new Path2D();
    HULL_PLATES(area, ({ x, y, w, h, random }) => {
        for (let px = x + 36; px < x + w - 20; px += 46) {
            addEllipse(rivets, px, y + 20, 6.5, 6.5);
            addEllipse(rivets, px, y + h - 20, 6.5, 6.5);
        }
        if (random(2) < .58) {
            for (let px = x + 52; px < x + w - 40; px += 28) addLine(welds, [[px, y - 7], [px, y + 7]]);
        }
    });
    for (let col = Math.floor(area.l / 510) - 1; col * 510 < area.r + 60; col++) {
        const rx = col * 510 + 170;
        ribs.rect(rx - 17, area.t - 20, 34, area.b - area.t + 40);
        addLine(ribLine, [[rx - 17, area.t - 20], [rx - 17, area.b + 20]]);
        addLine(ribLine, [[rx + 17, area.t - 20], [rx + 17, area.b + 20]]);
    }
    ink(ctx, welds, "#5b6e7b", 5);
    ink(ctx, ribs, "#566875");
    ink(ctx, ribLine, "#2e3b45", 7);
    ink(ctx, rivets, "#2c3842");
    // Sparse clinging frost patches frozen across hull seams
    ink(ctx, contour(area, 55, (x, y) => noise(x, y, 680, 1777) + .45 * noise(x, y, 250, 1778) - .34), "#89a5b5");
    ink(ctx, contour(area, 55, (x, y) => noise(x, y, 680, 1777) + .45 * noise(x, y, 250, 1778) - .58), "#a9c2d0");
}

/** Deep sea-ice cliff: dark teal-indigo layered shelves, sub-ice fractures and trapped bubbles. */
function deepIceWall(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    const flow = (x: number, y: number): number => Math.sin((x * .4 + y * .9) * .006 + noise(x, y, 700, 1791) * 2.5);
    ink(ctx, contour(area, 55, (x, y) => flow(x, y) - .24), "#233649");
    ink(ctx, contour(area, 55, (x, y) => -flow(x, y) - .46), "#354f68");
    const cracks = new Path2D(), bubbles = new Path2D(), shine = new Path2D();
    scatter(area, 360, 1795, 170, (x, y, random) => {
        if (!walls.has(x, y)) return;
        if (random(0) < .46) {
            const a = random(1) * PI2, len = 64 + 84 * random(2);
            addLine(cracks, [[x - len * .5 * Math.cos(a), y - len * .5 * Math.sin(a)], [x + len * .5 * Math.cos(a), y + len * .5 * Math.sin(a)]]);
        } else if (random(0) < .78) {
            for (let k = 0; k < 3; k++) {
                const px = x + (random(4 + k) - .5) * 64, py = y + (random(8 + k) - .5) * 64, r = 7 + 11 * random(12 + k);
                addEllipse(bubbles, px, py, r, r);
                if (r > 11) addEllipse(shine, px - r * .25, py - r * .25, r * .28, r * .28);
            }
        }
    });
    ink(ctx, cracks, "#1a2b3b", 8);
    ink(ctx, bubbles, "#486884");
    ink(ctx, shine, "#6c8fad");
    const edge = walls.rim.line(area, 230);
    band(ctx, edge, 200, "#314b63");
    band(ctx, edge, 128, "#23374b");
    band(ctx, edge, 70, "#3b5873");
    band(ctx, edge, 34, "#1e3042");
}

/** Scorched refractory kiln brick: staggered dark firebricks, soot bands and bolted iron kiln tie-straps. */
const KILN_BRICKS = bricks(220, 105, 1811);
function kilnBrickwork(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    ink(ctx, some(KILN_BRICKS, ({ random }) => random(0) < .26)(area), "#3b312d");
    ink(ctx, some(KILN_BRICKS, ({ random }) => random(0) > .8)(area), "#554842");
    ink(ctx, some(KILN_BRICKS, ({ random }) => random(1) < .09)(area), "#5f4c41");
    ink(ctx, contour(area, 55, (x, y) => noise(x, y, 740, 1815) + .4 * noise(x, y, 260, 1816) - .34), "#362d29");
    ink(ctx, joints(KILN_BRICKS)(area), "#2c2421", 9);
    // Horizontal wrought-iron kiln tension straps and bolt heads
    const straps = new Path2D(), strapLine = new Path2D(), bolts = new Path2D();
    for (let row = Math.floor(area.t / 840) - 1; row * 840 < area.b + 40; row++) {
        const y = row * 840 + 210;
        straps.rect(area.l - 20, y - 22, area.r - area.l + 40, 44);
        addLine(strapLine, [[area.l - 20, y - 22], [area.r + 20, y - 22]]);
        addLine(strapLine, [[area.l - 20, y + 22], [area.r + 20, y + 22]]);
        for (let col = Math.floor(area.l / 280) - 1; col * 280 < area.r + 40; col++) {
            addEllipse(bolts, col * 280 + 140, y, 8, 8);
        }
    }
    ink(ctx, straps, "#594e48");
    ink(ctx, strapLine, "#29211e", 7);
    ink(ctx, bolts, "#29211e");
    const edge = walls.rim.line(area, 140);
    band(ctx, edge, 94, "#524640");
    band(ctx, edge, 38, "#342b27");
}

/** Cooled iron-slag crust: warped volcanic slag ridges, angular iron ribs and dark shrinkage seams. */
function ironCrustWall(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    const fold = (x: number, y: number): number => Math.sin((x * .52 + y * .85) * .0064 + noise(x, y, 680, 1831) * 2.7);
    ink(ctx, contour(area, 55, (x, y) => fold(x, y) - .2), "#3e2720");
    ink(ctx, contour(area, 55, (x, y) => -fold(x, y) - .46), "#5b3d32");
    const platesPath = new Path2D(), plateEdge = new Path2D(), rivets = new Path2D(), cracks = new Path2D();
    scatter(area, 420, 1835, 220, (x, y, random) => {
        if (!walls.has(x, y)) return;
        if (random(0) < .46 && !walls.outline.near(x, y, 160)) {
            // Slag-caked cast iron rib plate embedded in the wall crust
            const a = Math.floor(random(1) * 4) * Math.PI / 4 + (random(2) - .5) * .25;
            const hw = 74 + 56 * random(3), hh = 34 + 26 * random(4), cos = Math.cos(a), sin = Math.sin(a);
            const pt = (u: number, v: number): [number, number] => [x + u * cos - v * sin, y + u * sin + v * cos];
            const pts: [number, number][] = [pt(-hw, -hh), pt(hw, -hh), pt(hw, hh), pt(-hw, hh)];
            addLine(platesPath, pts);
            platesPath.closePath();
            addLine(plateEdge, pts);
            plateEdge.closePath();
            for (const u of [-hw + 20, hw - 20]) addEllipse(rivets, ...pt(u, 0), 7, 7);
        } else if (random(0) < .82) {
            // Shrinkage crack in cooled iron slag
            const a = random(1) * PI2, step = 44 + 34 * random(2);
            const pts: [number, number][] = [[x - step * Math.cos(a), y - step * Math.sin(a)]];
            let dir = a;
            for (let i = 0; i < 3; i++) {
                dir += (random(3 + i) - .5) * 1.15;
                const [px, py] = pts[pts.length - 1];
                pts.push([px + step * Math.cos(dir), py + step * Math.sin(dir)]);
            }
            addSplinter(cracks, pts, (t) => 10 * (1 - .75 * t));
        }
    });
    ink(ctx, platesPath, "#61473e");
    ink(ctx, plateEdge, "#2d1c17", 8);
    ink(ctx, rivets, "#2d1c17");
    ink(ctx, cracks, "#291813");
    const edge = walls.rim.line(area, 160);
    band(ctx, edge, 110, "#5a3c31");
    band(ctx, edge, 44, "#36211b");
}

/** Crucible furnace wall: heavy riveted smoked-bronze armor panels, recessed cooling louvers and stepped bronze rim. */
const CRUCIBLE_PANELS = slabs(250, 1851);
function crucibleWall(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    ink(ctx, some(CRUCIBLE_PANELS, ({ random }) => random(0) < .28)(area), "#483728");
    ink(ctx, some(CRUCIBLE_PANELS, ({ random }) => random(0) > .8)(area), "#654f3a");
    ink(ctx, joints(CRUCIBLE_PANELS)(area), "#33261b", 11);
    const ribs = new Path2D(), louvers = new Path2D(), rivets = new Path2D();
    CRUCIBLE_PANELS(area, ({ x, y, w, h, random }) => {
        for (const px of [x + 32, x + w - 32]) for (const py of [y + 32, y + h - 32]) addEllipse(rivets, px, py, 9, 9);
        if (w >= 500 && h >= 500 && random(1) < .38) {
            ribs.rect(x + 70, y + 70, w - 140, h - 140);
            for (let k = 0; k < 4; k++) {
                const ly = y + h * .5 + (k - 1.5) * 44;
                addLine(louvers, [[x + 115, ly], [x + w - 115, ly]]);
            }
        } else if (w >= 500 && random(2) < .28) {
            addLine(ribs, [[x + 56, y + h * .5], [x + w - 56, y + h * .5]]);
        }
    });
    ink(ctx, ribs, "#705941", 18);
    ink(ctx, louvers, "#36281c", 16);
    ink(ctx, rivets, "#312419");
    const edge = walls.rim.line(area, 180);
    band(ctx, edge, 134, "#463526");
    band(ctx, edge, 84, "#6c553e");
    band(ctx, edge, 38, "#36281c");
    const studs = new Path2D();
    walls.rim.along(area, 140, 140, ({ x, y, nx, ny }) => addEllipse(studs, x + nx * 62, y + ny * 62, 11, 11));
    ink(ctx, studs, "#36281c");
}

/** Anthill packed-clay tunnel walls: layered soil bands, rounded clay clods, thin buried roots and a stepped rim. */
function nestSoilWall(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    const fold = (x: number, y: number): number => Math.sin((x * .26 + y * .82) * .0068 + noise(x, y, 760, 2021) * 2.5);
    ink(ctx, contour(area, 55, (x, y) => fold(x, y) - .24), "#5f3c22");
    ink(ctx, contour(area, 55, (x, y) => -fold(x, y) - .46), "#784f30");
    const dark = new Path2D(), light = new Path2D(), roots = new Path2D();
    scatter(area, 250, 2025, 110, (x, y, random) => {
        if (!walls.has(x, y) || walls.outline.near(x, y, 90)) return;
        const r = 14 + 26 * random(0) ** 1.4;
        if (random(1) < .62) addPolygon(random(2) < .54 ? dark : light, x, y, 7, random(3) * PI2, (i) => r * (.78 + .4 * random(4 + i)));
        else if (random(1) < .78) {
            const a = random(3) * PI2, len = 46 + 52 * random(4);
            addLine(roots, [[x - len * .5 * Math.cos(a), y - len * .5 * Math.sin(a)], [x + len * .1 * Math.cos(a + .35), y + len * .1 * Math.sin(a + .35)], [x + len * .5 * Math.cos(a), y + len * .5 * Math.sin(a)]]);
        }
    });
    ink(ctx, dark, "#56351d");
    ink(ctx, light, "#805737");
    ink(ctx, roots, "#4d301a", 7);
    const edge = walls.rim.line(area, 120);
    band(ctx, edge, 76, "#5e3b21");
    band(ctx, edge, 34, "#764e2e");
}

/** Fungal cave walls: damp mossy strata, pale branching mycelium veins and fan-shaped shelf-fungi along the rim. */
function fungalCaveWall(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    const wave = (x: number, y: number): number => noise(x, y, 740, 2051) + .45 * noise(x, y, 270, 2052);
    ink(ctx, contour(area, 55, (x, y) => wave(x, y) - .18), "#31493a");
    ink(ctx, contour(area, 55, (x, y) => -wave(x, y) - .26), "#44624f");
    const veins = new Path2D(), spores = new Path2D(), fanLine = new Path2D(), fanFill = new Path2D(), fanLip = new Path2D();
    scatter(area, 340, 2055, 160, (x, y, random) => {
        if (!walls.has(x, y) || walls.outline.near(x, y, 120)) return;
        if (random(0) < .52) {
            const a = random(1) * PI2, len = 54 + 62 * random(2);
            addLine(veins, [[x, y], [x + len * .55 * Math.cos(a), y + len * .55 * Math.sin(a)], [x + len * Math.cos(a + .35), y + len * Math.sin(a + .35)]]);
            addLine(veins, [[x + len * .55 * Math.cos(a), y + len * .55 * Math.sin(a)], [x + len * .9 * Math.cos(a - .5), y + len * .9 * Math.sin(a - .5)]]);
        } else if (random(0) < .82) {
            addEllipse(spores, x, y, 14 + 16 * random(3), 14 + 16 * random(3));
        }
    });
    walls.rim.along(area, 165, 220, ({ x, y, nx, ny, n }) => {
        if (hash(n, 1, 2059) > .62) return;
        const r = 46 + 34 * hash(n, 2, 2059), a = Math.atan2(ny, nx);
        const cx = x + nx * 24, cy = y + ny * 24;
        for (const [path, rad] of [[fanLine, r + 10], [fanFill, r], [fanLip, r * .64]] as const) {
            path.moveTo(cx, cy);
            path.arc(cx, cy, rad, a - 1.15, a + 1.15);
            path.closePath();
        }
    });
    ink(ctx, veins, "#51735d", 7);
    ink(ctx, spores, "#486954");
    const edge = walls.rim.line(area, 120);
    band(ctx, edge, 72, "#2f4738");
    band(ctx, edge, 28, "#466552");
    ink(ctx, fanLine, "#223429");
    ink(ctx, fanFill, "#557960");
    ink(ctx, fanLip, "#70967b");
}

/** Royal chamber walls: hexagonal honey-amber wax alcoves and stepped resin-sealed rim bands. */
function royalAmberWall(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    const low = new Path2D(), high = new Path2D(), amber = new Path2D(), cells = new Path2D();
    honeycomb(area, 185, 160, .28, 2081, (corners, random) => {
        const roll = random(0);
        const add = (path: Path2D): void => {
            addLine(path, corners);
            path.closePath();
        };
        if (roll < .28) add(low);
        else if (roll > .84) add(amber);
        else if (roll > .62) add(high);
        add(cells);
    });
    ink(ctx, low, "#614117");
    ink(ctx, high, "#7c5622");
    ink(ctx, amber, "#9c722e");
    ink(ctx, cells, "#4c3210", 10);
    const edge = walls.rim.line(area, 150);
    band(ctx, edge, 106, "#5b3d15");
    band(ctx, edge, 68, "#855d26");
    band(ctx, edge, 30, "#5d3e16");
}

/** Pyramid sandstone masonry walls: staggered dressed ashlar blocks, carved geometric friezes and stepped cornice. */
const TOMB_BLOCKS = bricks(250, 125, 2121);
function tombStoneWall(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    ink(ctx, some(TOMB_BLOCKS, ({ random }) => random(0) < .24)(area), "#634e31");
    ink(ctx, some(TOMB_BLOCKS, ({ random }) => random(0) > .82)(area), "#796240");
    ink(ctx, joints(TOMB_BLOCKS)(area), "#4a3922", 9);
    const frieze = new Path2D(), glyph = new Path2D();
    TOMB_BLOCKS(area, ({ x, y, w, h, random }) => {
        if (random(1) > .16) return;
        const mx = x + w * .5, my = y + h * .5;
        addLine(frieze, [[x + 34, my - 22], [x + w - 34, my - 22]]);
        addLine(frieze, [[x + 34, my + 22], [x + w - 34, my + 22]]);
        addPolygon(glyph, mx, my, 4, 0, 15);
        addPolygon(glyph, mx - 54, my, 4, 0, 10);
        addPolygon(glyph, mx + 54, my, 4, 0, 10);
    });
    ink(ctx, frieze, "#564329", 6);
    ink(ctx, glyph, "#856d49");
    const edge = walls.rim.line(area, 115);
    band(ctx, edge, 74, "#7f6743");
    band(ctx, edge, 32, "#58452a");
}

/** Inner sanctum walls: monumental dark granite plates with recessed geometric medallions and muted temple-gold trim. */
const SANCTUM_BLOCKS = plates(250, 2171);
function sanctumStoneWall(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void {
    ink(ctx, some(SANCTUM_BLOCKS, ({ random }) => random(0) < .28)(area), "#3d3024");
    ink(ctx, some(SANCTUM_BLOCKS, ({ random }) => random(0) > .8)(area), "#4e3f30");
    ink(ctx, joints(SANCTUM_BLOCKS)(area), "#2c2219", 10);
    const recess = new Path2D(), trim = new Path2D();
    SANCTUM_BLOCKS(area, ({ x, y, w, h, random }) => {
        if (w < 500 || random(1) > .34) return;
        const mx = x + w * .5, my = y + h * .5;
        // Keep medallions clear of Pyramid room-grid wall spines (1000 mod 2000) so mixed walls never slice a motif in half.
        if (Math.abs((((mx % 2000) + 2000) % 2000) - 1000) < 130 || Math.abs((((my % 2000) + 2000) % 2000) - 1000) < 130) return;
        recess.rect(mx - 110, my - 52, 220, 104);
        addPolygon(trim, mx, my, 4, 0, 30);
        addLine(trim, [[mx - 86, my], [mx - 44, my]]);
        addLine(trim, [[mx + 44, my], [mx + 86, my]]);
    });
    ink(ctx, recess, "#34281e");
    ink(ctx, trim, "#6c563f", 7);
    const edge = walls.rim.line(area, 140);
    band(ctx, edge, 98, "#564535");
    band(ctx, edge, 62, "#8f7343");
    band(ctx, edge, 46, "#392d22");
}

export const WALL: Readonly<Record<WallMaterial, WallLook>> = {
    earth: { base: "#7a5236", line: "#543724", map: "#664730", marks: stones("#69462e"), apart: true },
    rock: { base: "#969ea8", line: "#68707a", map: "#525a66", marks: stones("#818892"), apart: true },
    bush: { base: "#2f7948", line: "#215b34", map: "#2f7948", plants: ["#2f7948", "#35844f"] },
    sandstone: { base: "#a9743f", line: "#77502a", map: "#7d5a35", marks: strata },
    glacier: { base: "#81a5ba", line: "#577a8e", map: "#557487", marks: (ctx, area) => paintFacets(ctx, area, 270, 151, ["#8fb1c4", "#7397ac", "#9dbccd"]) },
    roots: { base: "#474a2d", line: "#33361f", map: "#3a3d27", marks: tangle },
    brick: { base: "#8b7557", line: "#5f4e39", map: "#6d5c46", marks: brickwork },
    steel: { base: "#6a7582", line: "#48515c", map: "#4b545f", marks: steelwork },
    concrete: { base: "#5c6b59", line: "#3f4b3e", map: "#44513f", marks: castwork },
    geode: { base: "#2a2450", line: "#1c1839", map: "#2f2a59", marks: agate },
    basalt: { base: "#3b2b33", line: "#20161b", map: "#33252b", marks: columns },
    rampart: { base: "#4d475b", line: "#2f2a3a", map: "#454053", marks: battlements },
    marble: { base: "#8f8478", line: "#5f564d", map: "#6f665c", marks: brickwork },
    slate: { base: "#495666", line: "#2d3744", map: "#414e5d", marks: slateCliff },
    copper: { base: "#73503c", line: "#483022", map: "#634433", marks: copperFrame },
    stormrock: { base: "#343f54", line: "#1e2535", map: "#2d374a", marks: stormBasalt },
    iceberg: { base: "#4c6b82", line: "#2f475b", map: "#446278", marks: icebergWall },
    hull: { base: "#465661", line: "#2b3842", map: "#3e4e59", marks: frozenHull },
    deepice: { base: "#2b4156", line: "#1a2a3a", map: "#25394d", marks: deepIceWall },
    kilnbrick: { base: "#473c37", line: "#29211e", map: "#443934", marks: kilnBrickwork },
    ironcrust: { base: "#4b3229", line: "#2c1b16", map: "#472f26", marks: ironCrustWall },
    crucible: { base: "#554230", line: "#312519", map: "#4f3d2c", marks: crucibleWall },
    nestwall: { base: "#6b4528", line: "#442a16", map: "#633f24", marks: nestSoilWall },
    fungalwall: { base: "#395443", line: "#223429", map: "#364f3f", marks: fungalCaveWall },
    royalwall: { base: "#6e4b1c", line: "#452d0e", map: "#66451a", marks: royalAmberWall },
    tombstonewall: { base: "#6e5838", line: "#362918", map: "#665133", marks: tombStoneWall },
    sanctumwall: { base: "#45372a", line: "#261d14", map: "#3f3226", marks: sanctumStoneWall },
};
