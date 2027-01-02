import type { WallMaterial } from "../../../shared/src/layeredMap";
import { hash } from "../../../shared/src/wavyOutline";
import { addEllipse, addPolygon } from "./groundShapes";

// What grows and stands on the rock of the world map: woods, hills, dunes, ruins, crystals, peaks and fire mountains.
// Flat and toned after the rock below, so that no piece draws the eye from the roads, and mixed wherever two rocks meet.

export type Rgb = readonly [r: number, g: number, b: number];

type Kind = "hill" | "wood" | "mesa" | "cap" | "boulder" | "ruin" | "crystal" | "column" | "peak" | "ice" | "volcano";

/** What stands on a rock, the more often the earlier. */
const STANDS: Readonly<Partial<Record<WallMaterial, readonly Kind[]>>> = {
    earth: ["hill", "wood", "hill"], nestwall: ["hill"], rock: ["boulder", "hill", "wood"],
    sandstone: ["mesa"], tombstonewall: ["mesa"], roots: ["cap", "wood"], glacier: ["ice"],
    brick: ["ruin", "boulder"], steel: ["ruin"], concrete: ["ruin", "wood"], marble: ["ruin"],
    geode: ["crystal"], rampart: ["peak", "ruin"], basalt: ["column"],
    slate: ["peak"], copper: ["hill", "peak"], stormrock: ["peak"],
    iceberg: ["ice"], hull: ["ice", "ruin"], deepice: ["ice"],
    kilnbrick: ["volcano", "column"], ironcrust: ["volcano"], crucible: ["hill", "volcano"],
};

export interface ReliefPiece {
    readonly kind: Kind;
    /** Middle and reach in cells of the plane. */
    readonly x: number;
    readonly y: number;
    readonly r: number;
    readonly seed: number;
    readonly rock: Rgb;
}

export interface ReliefGround {
    /** The box that may be built on, in cells. */
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    /** Cells of free rock around a place; 0 on a road or in the sea. */
    room(x: number, y: number): number;
    material(x: number, y: number): WallMaterial | null;
    color(x: number, y: number): Rgb;
}

/** Sizes from the largest down: how far apart places are tried, their reach, and how many of them are left empty. */
const SIZES = [{ step: 9, r: 4.6, skip: .12 }, { step: 6, r: 3, skip: .35 }, { step: 4, r: 1.9, skip: .62 }] as const;
const MARGIN = .7;

export function placeRelief(ground: ReliefGround): ReliefPiece[] {
    const pieces: ReliefPiece[] = [], taken = new Map<number, ReliefPiece[]>(), slot = 10;
    const key = (i: number, j: number) => (j + 512) * 1024 + i + 512;
    const free = (x: number, y: number, r: number): boolean => {
        const i = Math.floor(x / slot), j = Math.floor(y / slot);
        for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) {
            for (const p of taken.get(key(a, b)) ?? []) if (Math.hypot(p.x - x, (p.y - y) * 1.25) < (p.r + r) * .92) return false;
        }
        return true;
    };
    SIZES.forEach(({ step, r: largest, skip }, size) => {
        for (let j = Math.floor(ground.top / step); j * step < ground.bottom; j++) for (let i = Math.floor(ground.left / step); i * step < ground.right; i++) {
            const seed = size * 16 + 900;
            if (hash(i, j, seed) < skip) continue;
            const x = (i + .15 + .7 * hash(i, j, seed + 1)) * step, y = (j + .15 + .7 * hash(i, j, seed + 2)) * step;
            const r = largest * (.8 + .3 * hash(i, j, seed + 3));
            if (ground.room(x, y) < r + MARGIN || !free(x, y, r)) continue;
            const stands = STANDS[ground.material(x, y)!];
            if (!stands) continue;
            const pick = hash(i, j, seed + 4);
            const piece: ReliefPiece = { kind: stands[Math.floor(pick * pick * stands.length)], x, y, r, seed: (j + 512) * 1024 + i + 512 + size * 7919, rock: ground.color(x, y) };
            pieces.push(piece);
            const at = key(Math.floor(x / slot), Math.floor(y / slot)), list = taken.get(at);
            if (list) list.push(piece); else taken.set(at, [piece]);
        }
    });
    return pieces.sort((a, b) => a.y - b.y);
}

const toward = ([r, g, b]: Rgb, [R, G, B]: Rgb, t: number): string =>
    `rgb(${Math.round(r + (R - r) * t)} ${Math.round(g + (G - g) * t)} ${Math.round(b + (B - b) * t)})`;
const LIGHT: Rgb = [255, 244, 222], DARK: Rgb = [12, 14, 20];
const LEAF: Rgb = [74, 128, 70], MOSS: Rgb = [122, 130, 62], SNOW: Rgb = [232, 243, 250], EMBER: Rgb = [240, 126, 48], GEM: Rgb = [150, 122, 222];

/** Draws one piece; `ctx` is in cells of the plane. */
export function drawReliefPiece(ctx: CanvasRenderingContext2D, { kind, x, y, r, seed, rock }: ReliefPiece): void {
    const random = (n: number) => hash(seed & 1023, seed >> 10, 40 + n);
    const line = toward(rock, DARK, .5), body = toward(rock, LIGHT, .13), shade = toward(rock, DARK, .2);
    ctx.lineWidth = .32;
    ctx.lineJoin = ctx.lineCap = "round";
    const shape = (fill: string, build: (path: Path2D) => void, edge: string | null = line): void => {
        const path = new Path2D();
        build(path);
        ctx.fillStyle = fill;
        ctx.fill(path);
        if (edge) { ctx.strokeStyle = edge; ctx.stroke(path); }
    };
    const loop = (path: Path2D, points: readonly (readonly [number, number])[]): void => {
        points.forEach(([px, py], i) => i ? path.lineTo(x + px * r, y + py * r) : path.moveTo(x + px * r, y + py * r));
        path.closePath();
    };
    const flip = random(0) < .5 ? -1 : 1;

    /** A mountain with its dark side to the right, `cap` of it covered from the top. */
    const mountain = (at: number, foot: number, half: number, height: number, cap: number, top: string): void => {
        const lean = half * .12 * flip, tip = foot - height;
        shape(body, p => loop(p, [[at - half, foot], [at - half * .42, foot - height * .5], [at + lean, tip], [at + half * .5, foot - height * .44], [at + half, foot]]), null);
        shape(shade, p => loop(p, [[at + lean, tip], [at + half * .5, foot - height * .44], [at + half, foot], [at + half * .18, foot], [at + half * .3, foot - height * .3], [at + half * .02, foot - height * .55]]), null);
        if (cap) shape(top, p => loop(p, [[at + lean, tip], [at + lean + (half * .5 - lean) * cap * 1.5, tip + height * .56 * cap * 1.5], [at + half * .12, tip + height * cap * .62], [at - half * .06, tip + height * cap], [at - half * .2, tip + height * cap * .66], [at + lean - (half * .42 + lean) * cap * 1.5, tip + height * .5 * cap * 1.5]]), null);
        shape("transparent", p => loop(p, [[at - half, foot], [at - half * .42, foot - height * .5], [at + lean, tip], [at + half * .5, foot - height * .44], [at + half, foot]]));
    };
    const ball = (at: number, mid: number, size: number, fill: string, lit: string): void => {
        shape(fill, p => addEllipse(p, x + at * r, y + mid * r, size * r, size * r * .94));
        shape(lit, p => addEllipse(p, x + (at - size * .26) * r, y + (mid - size * .28) * r, size * r * .42, size * r * .34, -.5), null);
    };

    switch (kind) {
        case "hill": {
            const mound = (at: number, half: number, height: number) => {
                const build = (p: Path2D) => {
                    p.moveTo(x + (at - half) * r, y + .5 * r);
                    p.quadraticCurveTo(x + (at - half * .55) * r, y + (.5 - height * 1.1) * r, x + (at + half * .05) * r, y + (.5 - height) * r);
                    p.quadraticCurveTo(x + (at + half * .7) * r, y + (.5 - height * .86) * r, x + (at + half) * r, y + .5 * r);
                    p.closePath();
                };
                shape(body, build);
                shape(shade, p => {
                    p.moveTo(x + (at + half * .1) * r, y + (.5 - height * .98) * r);
                    p.quadraticCurveTo(x + (at + half * .7) * r, y + (.5 - height * .84) * r, x + (at + half * .96) * r, y + .46 * r);
                    p.lineTo(x + (at + half * .42) * r, y + .46 * r);
                    p.quadraticCurveTo(x + (at + half * .5) * r, y + (.5 - height * .6) * r, x + (at + half * .1) * r, y + (.5 - height * .98) * r);
                }, null);
            };
            mound(-.36 * flip, .6, .72);
            mound(.34 * flip, .64, .96);
            return;
        }
        case "wood": {
            const leaf = toward(rock, LEAF, .5), lit = toward(rock, LEAF, .74);
            ball(-.42, -.3, .4, leaf, lit);
            ball(.34, -.38, .42, leaf, lit);
            ball(-.04 + .1 * flip, .22, .46, leaf, lit);
            if (random(1) > .5) ball(.62 * flip, .24, .3, leaf, lit);
            return;
        }
        case "mesa": {
            const table = (at: number, foot: number, half: number, height: number) => {
                shape(shade, p => loop(p, [[at - half, foot], [at - half * .74, foot - height], [at + half * .74, foot - height], [at + half, foot]]));
                shape(body, p => loop(p, [[at - half, foot], [at - half * .74, foot - height], [at + half * .24, foot - height], [at + half * .1, foot - height * .5], [at + half * .3, foot]]), null);
                shape(toward(rock, LIGHT, .3), p => loop(p, [[at - half * .74, foot - height], [at - half * .56, foot - height * 1.28], [at + half * .6, foot - height * 1.28], [at + half * .74, foot - height]]));
            };
            if (random(1) > .35) table(-.5 * flip, .26, .4, .46);
            table(.2 * flip, .58, .66, .66);
            return;
        }
        case "cap": {
            const top = toward(rock, MOSS, .42), lit = toward(rock, MOSS, .7);
            const cap = (at: number, foot: number, size: number) => {
                shape(body, p => loop(p, [[at - size * .2, foot - size * .7], [at + size * .2, foot - size * .7], [at + size * .26, foot], [at - size * .26, foot]]));
                shape(top, p => { p.ellipse(x + at * r, y + (foot - size * .66) * r, size * .72 * r, size * .74 * r, 0, Math.PI, 0); p.closePath(); });
                shape(lit, p => { addEllipse(p, x + (at - size * .26) * r, y + (foot - size * .98) * r, size * .15 * r, size * .12 * r); addEllipse(p, x + (at + size * .2) * r, y + (foot - size * 1.1) * r, size * .11 * r, size * .09 * r); }, null);
            };
            cap(-.46 * flip, .22, .74);
            cap(.3 * flip, .62, 1);
            return;
        }
        case "boulder": {
            const stone = (at: number, mid: number, size: number, n: number) => {
                const turn = random(n) * 6, corner = (i: number) => size * r * (.84 + .26 * random(n + 1 + i));
                shape(body, p => addPolygon(p, x + at * r, y + mid * r, 7, turn, corner));
                shape(toward(rock, LIGHT, .28), p => addPolygon(p, x + (at - size * .2) * r, y + (mid - size * .24) * r, 5, turn, size * .36 * r), null);
            };
            stone(-.4 * flip, -.2, .46, 2);
            stone(.5 * flip, -.02, .36, 12);
            stone(0, .36, .5, 22);
            return;
        }
        case "ruin": {
            const tower = (at: number, foot: number, half: number, height: number, cut: number) => {
                shape(body, p => loop(p, [[at - half, foot], [at - half, foot - height], [at - half * .34, foot - height], [at - half * .34, foot - height * .82], [at + half * .3, foot - height * .82], [at + half * .3, foot - height * (1 - cut)], [at + half, foot - height * (1 - cut * 1.4)], [at + half, foot]]), null);
                shape(shade, p => loop(p, [[at + half * .3, foot], [at + half * .3, foot - height * (1 - cut)], [at + half, foot - height * (1 - cut * 1.4)], [at + half, foot]]), null);
                shape("transparent", p => loop(p, [[at - half, foot], [at - half, foot - height], [at - half * .34, foot - height], [at - half * .34, foot - height * .82], [at + half * .3, foot - height * .82], [at + half * .3, foot - height * (1 - cut)], [at + half, foot - height * (1 - cut * 1.4)], [at + half, foot]]));
            };
            tower(-.44 * flip, .34, .34, 1.02, .2);
            tower(.4 * flip, .5, .42, .74 + .3 * random(1), .28);
            return;
        }
        case "crystal": {
            const gem = toward(rock, GEM, .3), lit = toward(rock, GEM, .58);
            const shard = (at: number, foot: number, lean: number, half: number, height: number) => {
                shape(gem, p => loop(p, [[at - half, foot], [at - half + lean * .7, foot - height * .72], [at + lean, foot - height], [at + half + lean * .7, foot - height * .68], [at + half, foot]]));
                shape(lit, p => loop(p, [[at - half * .7, foot - .05], [at - half * .8 + lean * .7, foot - height * .7], [at + lean, foot - height * .93], [at - half * .05 + lean * .5, foot - .05]]), null);
            };
            shard(-.4, .44, -.34, .2, .86);
            shard(.42, .44, .32, .19, .74);
            shard(0, .56, .06 * flip, .27, 1.3);
            return;
        }
        case "column": {
            const heights = [.7, 1.08, .88, .56];
            heights.forEach((height, i) => {
                const at = (-.57 + i * .38) * flip, foot = .46 + (i % 2) * .1;
                shape(shade, p => loop(p, [[at - .2, foot], [at - .2, foot - height], [at + .2, foot - height], [at + .2, foot]]));
                shape(body, p => loop(p, [[at - .2, foot - height], [at - .1, foot - height - .12], [at + .1, foot - height - .12], [at + .2, foot - height], [at + .1, foot - height + .12], [at - .1, foot - height + .12]]));
            });
            return;
        }
        case "peak":
            mountain(-.44 * flip, .36, .5, .86, 0, body);
            mountain(.2 * flip, .56, .72, 1.34, .26, toward(rock, LIGHT, .36));
            return;
        case "ice":
            mountain(-.46 * flip, .36, .48, .84, .3, toward(rock, SNOW, .5));
            mountain(.2 * flip, .56, .7, 1.3, .4, toward(rock, SNOW, .62));
            return;
        case "volcano": {
            const foot = .56, tip = -.62;
            shape(body, p => loop(p, [[-.95, foot], [-.5, .02], [-.26, tip], [.26, tip], [.5, .02], [.95, foot]]), null);
            shape(shade, p => loop(p, [[.06, tip], [.26, tip], [.5, .02], [.95, foot], [.26, foot], [.3, .1]]), null);
            shape(toward(rock, EMBER, .6), p => loop(p, [[-.26, tip], [.26, tip], [.18, -.3], [.06, -.42], [-.02, -.02], [-.12, -.36]]), null);
            shape("transparent", p => loop(p, [[-.95, foot], [-.5, .02], [-.26, tip], [.26, tip], [.5, .02], [.95, foot]]));
            return;
        }
    }
}
