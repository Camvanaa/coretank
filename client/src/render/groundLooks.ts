import type { LocalizedText } from "../../../shared/src/catalog/i18n";
import type { Biome } from "../../../shared/src/layeredMap";
import { hash, noise } from "../../../shared/src/wavyOutline";
import { addBlade, addCrown, addCurve, addEllipse, addLine, addLobes, addLoop, addPebble, addPolygon, addSplinter, addStrip, circle, contour, facets, honeycomb, type WorldRect } from "./groundShapes";
import { bricks, joints, plates, slabs as laidSlabs, some, tiles, upon, type Piece } from "./paving";

// How each ground looks: its colours, the broad shapes in it, the small things that lie on it, and its water.
// A new biome needs an entry here and nothing in layeredGround.ts. Everything is flat: one colour per shape.

type Random = (n: number) => number;

/** A colour for small shapes, filled, or drawn as lines of the width `line`. */
interface Ink {
    readonly color: string;
    readonly line?: number;
}
/** What small shapes are drawn with: all of one colour go into one path. */
export interface Pen<K extends string = string> {
    at(ink: K): Path2D;
    /** Whether a shape of this size keeps clear of walls, water, landmarks and other grounds. */
    free(x: number, y: number, reach: number): boolean;
}
/** One random spot per square of `gap` units, and the shape drawn there. It may reach `reach` units from the spot. */
interface Pass<K extends string> {
    readonly gap: number;
    readonly seed: number;
    readonly reach: number;
    place(pen: Pen<K>, x: number, y: number, random: Random): void;
}
/** Small shapes. The inks are painted in their order, which has to be fixed: shapes overlap across cells. */
export interface Litter {
    readonly inks: Readonly<Record<string, Ink>>;
    readonly passes: readonly Pass<string>[];
}
const litter = <K extends string>(inks: Readonly<Record<K, Ink>>, ...passes: Pass<K>[]): Litter => ({ inks, passes });

/** A broad shape in another tone, cut off where its ground ends. With `line` it is drawn as lines of that width. */
export interface Tone {
    readonly color: string;
    readonly line?: number;
    shape(area: WorldRect): Path2D;
}

/** A place on the edge of a lake, with the direction out of the water. */
export interface Bank {
    readonly x: number;
    readonly y: number;
    readonly nx: number;
    readonly ny: number;
}
export interface WaterLook {
    readonly name: LocalizedText;
    /** On maps, where it has to stand out from the ground around it. */
    readonly map: string;
    /** The strip of ground along the water, the light line on the water's side, and the water. */
    readonly damp: string;
    readonly foam: string;
    readonly base: string;
    readonly tones: readonly Tone[];
    /** What swims on it. `free` keeps it away from the edge. */
    readonly surface?: Litter;
    /** What stands along its edge, every `gap` units. */
    readonly edge?: {
        readonly gap: number;
        readonly reach: number;
        readonly inks: Readonly<Record<string, Ink>>;
        place(at: (ink: string) => Path2D, bank: Bank, random: Random): void;
    };
}

/** What hides a shortcut on this ground (shortcutCover.ts). */
export type Cover = "bushes" | "scrub" | "reeds" | "debris" | "banners";
/** The colour that stands for a shortcut in the HUD. */
export const COVER_COLORS: Readonly<Record<Cover, string>> = { bushes: "#429658", scrub: "#a5864c", reeds: "#77873f", debris: "#8f8370", banners: "#8a5266" };

export interface GroundLook {
    readonly base: string;
    readonly tones: readonly Tone[];
    readonly litter: Litter;
    readonly water: WaterLook;
    readonly cover: Cover;
}

const PI2 = Math.PI * 2;

// The Fields

const LAKE: WaterLook = {
    name: { en: "Lake", zh: "湖水" }, map: "#68a0ce",
    damp: "#d6c492", foam: "#96c4da", base: "#68a0ce",
    tones: [{ color: "#7ab0d8", shape: (area) => contour(area, 50, (x, y) => Math.sin((x * .8 + y) * .0104 + noise(x, y, 640, 23) * 3.6)) }],
};

/** One spot for the smallest things, thicker in some places than in others, so that it does not look like wallpaper. */
const sprinkled = <K extends string>(place: (pen: Pen<K>, tone: "dark" | "light", x: number, y: number, size: number, angle: number, random: Random) => void): Pass<K> => ({
    gap: 118, seed: 11, reach: 110,
    place(pen, x, y, random) {
        if (random(3) > .72 + .5 * noise(x, y, 900, 12)) return;
        place(pen, random(2) < .5 ? "dark" : "light", x, y, random(0), random(1) * 6.3, random);
    },
});

/** Leaves, some of them in pairs, and small groups of flowers, rare enough to stay a find. */
const PETALS = ["white", "yellow", "pink"] as const;
const meadow = litter({
    dark: { color: "#75b659" }, light: { color: "#88d168" },
    white: { color: "#ffffff" }, yellow: { color: "#ffe36b" }, pink: { color: "#f7b6d2" }, heart: { color: "#e9a93a" },
}, sprinkled((pen, tone, x, y, size, angle, random) => {
    const r = 17 + 23 * size, turned = angle + 1 + random(5), path = pen.at(tone);
    if (!pen.free(x, y, r)) return;
    addEllipse(path, x, y, r, r * .6, angle);
    const px = x + r * 1.3 * Math.cos(turned), py = y + r * 1.3 * Math.sin(turned);
    if (random(4) < .3 && pen.free(px, py, r)) addEllipse(path, px, py, r * .8, r * .5, turned);
}), {
    gap: 760, seed: 51, reach: 120,
    place(pen, x, y, random) {
        if (random(0) > .62) return;
        const color = PETALS[Math.floor(random(1) * PETALS.length)];
        for (let k = 0; k < 3 + random(2) * 3; k++) {
            const fx = x + (random(10 + k) - .5) * 190, fy = y + (random(20 + k) - .5) * 190;
            if (!pen.free(fx, fy, 20)) continue;
            for (let p = 0; p < 5; p++) {
                const a = random(30 + k) * 6.3 + p * Math.PI * .4;
                addEllipse(pen.at(color), fx + 9 * Math.cos(a), fy + 9 * Math.sin(a), 6.5, 6.5);
            }
            addEllipse(pen.at("heart"), fx, fy, 5.5, 5.5);
        }
    },
});

const splinters = litter({ dark: { color: "#3b8950" }, light: { color: "#48a261" } }, sprinkled((pen, tone, x, y, size, angle) => {
    const r = 15 + 29 * size;
    if (pen.free(x, y, r)) addPolygon(pen.at(tone), x, y, 3, angle, r);
}));

const pebbles = litter({ dark: { color: "#dbca9b" }, light: { color: "#f3e6bd" } }, sprinkled((pen, tone, x, y, size, angle, random) => {
    const r = 9 + 13 * size;
    if (random(4) < .5 && pen.free(x, y, r)) addPolygon(pen.at(tone), x, y, 4, angle, r);
}));

/** Worn slabs, and here and there a crack. */
const slabs = litter({ crack: { color: "#a5a39d", line: 7 }, dark: { color: "#aeaca5" }, light: { color: "#d1cfc9" } }, {
    gap: 262, seed: 31, reach: 120,
    place(pen, x, y, random) {
        const angle = random(1) * 6.3, r = 36 + 66 * random(0);
        if (random(12) > .7 + .6 * noise(x, y, 1100, 32) || !pen.free(x, y, r)) return;
        if (random(3) < .84) addPolygon(pen.at(random(2) < .5 ? "dark" : "light"), x, y, 5 + Math.floor(random(4) * 3), angle, (i) => r * (.72 + .42 * random(5 + i)));
        else {
            const path = pen.at("crack");
            path.moveTo(x, y);
            for (let i = 0, a = angle, px = x, py = y; i < 4; i++) {
                a += (random(5 + i) - .5) * 1.7;
                path.lineTo(px += Math.cos(a) * (22 + 26 * random(9 + i)), py += Math.sin(a) * (22 + 26 * random(9 + i)));
            }
        }
    },
}, sprinkled((pen, tone, x, y, size, angle, random) => {
    if (random(4) < .32 && pen.free(x, y, 16)) addPolygon(pen.at(tone), x, y, 5, angle, 7 + 9 * size);
}));

// The Wastes

/** Noise without the straight edges that a single one has along its grid. */
const cloud = (x: number, y: number, size: number, seed: number): number =>
    .75 * (noise(x * .87 + y * .5, y * .87 - x * .5, size, seed) + noise(x * .34 - y * .94, y * .34 + x * .94, size * .8, seed + 100));

const dune = (x: number, y: number): number => (x * .62 + y) * .0058 + noise(x, y, 980, 21) * 2.7;

/** Ripples along the dunes, a few stones, tufts of dry grass. */
const sand = litter({
    ripple: { color: "#cfb47a", line: 11 }, dark: { color: "#c4a870" }, light: { color: "#f1dfae" }, tuft: { color: "#a98c4c" },
}, {
    gap: 610, seed: 201, reach: 260,
    place(pen, x, y, random) {
        if (random(0) > .62 + .6 * noise(x, y, 1900, 61) || !pen.free(x, y, 210)) return;
        const across = Math.atan2(dune(x, y + 60) - dune(x, y - 60), dune(x + 60, y) - dune(x - 60, y));
        const cos = Math.cos(across), sin = Math.sin(across), n = 3 + Math.floor(random(1) * 3), sway = random(2) * PI2;
        for (let k = 0; k < n; k++) {
            const v = (k - (n - 1) / 2) * 48, half = (80 + 90 * random(10 + k)) * (1 - .1 * Math.abs(k - (n - 1) / 2)), shift = (random(20 + k) - .5) * 90;
            addCurve(pen.at("ripple"), Array.from({ length: 7 }, (_, i): [number, number] => {
                const u = shift + (i / 3 - 1) * half, w = v + 11 * Math.sin(u * .027 + sway);
                return [x + w * cos - u * sin, y + w * sin + u * cos];
            }));
        }
    },
}, {
    gap: 430, seed: 231, reach: 110,
    place(pen, x, y, random) {
        if (random(0) > .5 + .6 * noise(x, y, 1300, 62)) return;
        for (let k = 0, n = 1 + random(1) * 3; k < n; k++) {
            const r = (k ? 9 : 17) + 14 * random(2 + k), a = random(6 + k) * PI2, d = k ? 34 + 26 * random(10 + k) : 0, px = x + d * Math.cos(a), py = y + d * Math.sin(a);
            if (pen.free(px, py, r)) addPebble(pen.at(random(14 + k) < .7 ? "dark" : "light"), px, py, r, (i) => random(20 + 8 * k + i));
        }
    },
}, {
    gap: 170, seed: 261, reach: 20,
    place(pen, x, y, random) {
        if (random(0) < .42 && pen.free(x, y, 10)) addEllipse(pen.at(random(1) < .5 ? "dark" : "light"), x, y, 5 + 4 * random(2), 5 + 4 * random(2));
    },
}, {
    gap: 1050, seed: 271, reach: 80,
    place(pen, x, y, random) {
        if (random(0) > .6 || !pen.free(x, y, 70)) return;
        for (let k = 0; k < 9; k++) addBlade(pen.at("tuft"), x, y, (k + .6 * random(1 + k)) * PI2 / 9, 38 + 30 * random(10 + k), 7, 8 * (random(20 + k) - .5));
    },
});

/** Where the wind has swept the snow off the ice. */
const bare = (x: number, y: number): number => cloud(x, y, 1300, 41) + .35 * cloud(x, y, 460, 42) + .04;
/** Snow lies in long drifts across the wind. */
const drift = (x: number, y: number): number => {
    const u = x * .94 + y * .34, v = y * .94 - x * .34;
    return noise(u * .3, v, 390, 43) + .4 * noise(u * .42, v, 170, 44) - .34 - .5 * Math.max(0, bare(x, y));
};

/** Bare ice with smooth plates, cracks and the glint of something slippery; crumbs of snow elsewhere. */
const frozen = litter({
    dark: { color: "#b9d3e1" }, light: { color: "#cfe2ec" }, crack: { color: "#9fbfd0", line: 8 }, fine: { color: "#9fbfd0", line: 5 },
    glint: { color: "#edf5f9", line: 12 }, snow: { color: "#f2f8fb" },
}, {
    gap: 560, seed: 301, reach: 230,
    place(pen, x, y, random) {
        if (bare(x, y) < .16 || drift(x, y) > -.2 || random(0) > .5 || !pen.free(x, y, 210)) return;
        // A plate that broke into pieces
        const n = 2 + Math.floor(random(1) * 3), turn = random(2) * PI2, path = pen.at(random(3) < .6 ? "light" : "dark");
        for (let k = 0; k < n; k++) {
            const edge = (i: number): number => turn + (i + .7 * random(30 + i % n)) * PI2 / n;
            const from = edge(k) + .09, to = edge(k + 1) - .09, r = 95 + 95 * random(4 + k);
            path.moveTo(x + 16 * Math.cos((from + to) / 2), y + 16 * Math.sin((from + to) / 2));
            for (let i = 0; i <= 3; i++) {
                const a = from + (to - from) * i / 3, d = r * (.7 + .4 * random(8 + 4 * k + i));
                path.lineTo(x + d * Math.cos(a), y + d * Math.sin(a));
            }
            path.closePath();
        }
    },
}, {
    gap: 690, seed: 331, reach: 330,
    place(pen, x, y, random) {
        if (random(0) > .5 + .5 * bare(x, y) || drift(x, y) > -.12 || !pen.free(x, y, 250)) return;
        // One long crack with a few that branch off
        const angle = random(1) * PI2, step = 52 + 26 * random(2);
        let px = x - 2.5 * step * Math.cos(angle), py = y - 2.5 * step * Math.sin(angle);
        pen.at("crack").moveTo(px, py);
        for (let i = 0; i < 5; i++) {
            const a = angle + (random(3 + i) - .5) * 1.25;
            pen.at("crack").lineTo(px += step * Math.cos(a), py += step * Math.sin(a));
            if (i === 4 || random(10 + i) > .62) continue;
            const side = a + (random(15 + i) < .5 ? -1 : 1) * (.6 + .6 * random(20 + i)), length = 40 + 60 * random(25 + i), path = pen.at("fine");
            path.moveTo(px, py);
            path.lineTo(px + length * .55 * Math.cos(side), py + length * .55 * Math.sin(side));
            path.lineTo(px + length * Math.cos(side + .4), py + length * Math.sin(side + .4));
        }
    },
}, {
    gap: 480, seed: 351, reach: 120,
    place(pen, x, y, random) {
        if (bare(x, y) < .1 || drift(x, y) > -.2 || random(0) > .36 || !pen.free(x, y, 100)) return;
        for (let k = 0, n = 2 + Math.floor(random(1) * 2); k < n; k++) {
            const u = x + (k - (n - 1) / 2) * 42, v = y + (random(2 + k) - .5) * 60, half = (24 + 40 * random(5 + k)) * .7;
            pen.at("glint").moveTo(u - half, v + half);
            pen.at("glint").lineTo(u + half, v - half);
        }
    },
}, {
    gap: 200, seed: 371, reach: 40,
    place(pen, x, y, random) {
        const r = 7 + 14 * random(1) ** 2;
        if (random(0) > .42 || bare(x, y) > .1 || !pen.free(x, y, r)) return;
        addPebble(pen.at(random(2) < .65 ? "snow" : "dark"), x, y, r, (i) => random(3 + i));
    },
});

/** A hole in the ice: dark water below a broken rim, with cracks that run away from it. */
const HOLE: WaterLook = {
    name: { en: "Ice hole", zh: "冰窟窿" }, map: "#2f6f9c",
    damp: "#eef6fa", foam: "#a9cadb", base: "#2f5d7c",
    tones: [{ color: "#376a8b", shape: (area) => contour(area, 50, (x, y) => Math.sin((x * .5 + y) * .009 + noise(x, y, 700, 23) * 3.4) - .25) }],
    surface: litter({ floe: { color: "#c9dee9" }, split: { color: "#2f5d7c", line: 12 } }, {
        gap: 640, seed: 401, reach: 170,
        place(pen, x, y, random) {
            const r = 60 + 75 * random(1) ** 1.5, turn = random(2) * PI2;
            if (random(0) > .6 || !pen.free(x, y, r + 110)) return;
            addPolygon(pen.at("floe"), x, y, 7, turn, (i) => r * (.66 + .6 * random(4 + i)));
            pen.at("split").moveTo(x - 1.4 * r * Math.cos(turn), y - 1.4 * r * Math.sin(turn));
            pen.at("split").lineTo(x + .2 * r * Math.sin(turn), y - .2 * r * Math.cos(turn));
            pen.at("split").lineTo(x + 1.4 * r * Math.cos(turn + .5), y + 1.4 * r * Math.sin(turn + .5));
        },
    }),
    edge: {
        gap: 105, reach: 420, inks: { crack: { color: "#9fbfd0", line: 8 }, tooth: { color: "#eef6fa" } },
        place(at, { x, y, nx, ny }, random) {
            const spot = (out: number, along: number): [number, number] => [x + nx * out - ny * along, y + ny * out + nx * along];
            // Pieces of the rim that hang over the water
            const wide = 34 + 56 * random(0) ** 1.5, deep = 16 + 92 * random(1) ** 2, path = at("tooth");
            if (random(9) < .7) {
                path.moveTo(...spot(20, -wide));
                path.lineTo(...spot(-deep * (.4 + .6 * random(2)), -wide * (.2 + .5 * random(7))));
                path.lineTo(...spot(-deep, wide * (.1 + .5 * random(3))));
                path.lineTo(...spot(20, wide));
                path.closePath();
            }
            if (random(4) > .34) return;
            const length = 110 + 190 * random(5), lean = (random(6) - .5) * .9;
            at("crack").moveTo(...spot(30, 0));
            for (let i = 1; i <= 3; i++) at("crack").lineTo(...spot(30 + length * i / 3, length * i / 3 * lean + (random(6 + i) - .5) * 50));
        },
    },
};

const soaked = (x: number, y: number): number => cloud(x, y, 1050, 51) + .35 * cloud(x, y, 360, 52) - .1;
const puddle = (x: number, y: number): number => cloud(x, y, 660, 53) + .4 * cloud(x, y, 270, 54) - .5;

/** The spray of a tuft of reeds, with brown heads on some of them. */
function addReeds(blades: Path2D, heads: Path2D | null, x: number, y: number, size: number, random: Random): void {
    const n = 8 + Math.floor(random(0) * 4), turn = random(1) * PI2;
    for (let k = 0; k < n; k++) {
        const a = turn + (k + .7 * random(2 + k)) * PI2 / n, length = size * (.62 + .5 * random(14 + k));
        addBlade(blades, x, y, a, length, size * .1, size * .22 * (random(26 + k) - .5));
        if (heads && k % 3 === 0) addEllipse(heads, x + length * .82 * Math.cos(a), y + length * .82 * Math.sin(a), size * .16, size * .06, a);
    }
}

/** Reeds around the puddles, moss away from them. */
const marsh = litter({
    moss: { color: "#9db05e" }, tip: { color: "#adbf6b" }, blade: { color: "#6d7d38" }, pale: { color: "#b3bd72" }, head: { color: "#7b5b35" }, ring: { color: "#8ba274", line: 6 },
}, {
    gap: 400, seed: 501, reach: 150,
    place(pen, x, y, random) {
        if (puddle(x, y) > -.18 || random(0) > .6 + .5 * noise(x, y, 1100, 63) || !pen.free(x, y, 110)) return;
        for (let k = 0, n = 2 + random(1) * 3; k < n; k++) {
            const a = random(2 + k) * PI2, d = k ? 42 + 34 * random(6 + k) : 0, r = 30 + 30 * random(10 + k), px = x + d * Math.cos(a), py = y + d * Math.sin(a);
            addLobes(pen.at("moss"), circle(px, py, r, a), 26);
            for (let i = 0; i < 3; i++) addEllipse(pen.at("tip"), px + r * .8 * (random(20 + 6 * k + i) - .5), py + r * .8 * (random(23 + 6 * k + i) - .5), 6, 6);
        }
    },
}, {
    gap: 215, seed: 541, reach: 120,
    place(pen, x, y, random) {
        const wet = puddle(x, y);
        if (wet < -.17 || wet > .02 || random(40) > .8 || !pen.free(x, y, 90)) return;
        addReeds(pen.at(random(41) < .72 ? "blade" : "pale"), pen.at("head"), x, y, 58 + 40 * random(42), random);
    },
}, {
    gap: 210, seed: 591, reach: 40,
    place(pen, x, y, random) {
        // Rings on the puddles, single blades elsewhere
        if (puddle(x, y) > .13) {
            if (random(0) < .5 && pen.free(x, y, 30)) addEllipse(pen.at("ring"), x, y, 11 + 12 * random(1), 11 + 12 * random(1));
        } else if (random(0) < .5 && puddle(x, y) < -.05 && pen.free(x, y, 30)) {
            for (let k = 0; k < 3; k++) addBlade(pen.at(random(2) < .5 ? "blade" : "pale"), x, y, random(1) * PI2 + (k - 1) * .5, 20 + 14 * random(3 + k), 5);
        }
    },
});

/** A pool of poison with bubbles and reeds around it. */
const POOL: WaterLook = {
    name: { en: "Poison pool", zh: "毒池" }, map: "#b9e23f",
    damp: "#76833f", foam: "#c3d765", base: "#95bb3a",
    tones: [{ color: "#a3c64a", shape: (area) => contour(area, 50, (x, y) => cloud(x, y, 560, 25) + .4 * cloud(x, y, 230, 26) - .1) }],
    surface: litter({ bubble: { color: "#c3dc6a", line: 7 }, shine: { color: "#e2f0a2" } }, {
        gap: 230, seed: 601, reach: 60,
        place(pen, x, y, random) {
            if (random(0) > .42 + .8 * noise(x, y, 800, 64)) return;
            for (let k = 0, n = 1 + random(1) * 2.4; k < n; k++) {
                const r = (k ? 8 : 15) + (k ? 14 : 38) * random(2 + k) ** 2.5, a = random(5 + k) * PI2, d = k ? 50 + 24 * random(8 + k) : 0, px = x + d * Math.cos(a), py = y + d * Math.sin(a);
                if (!pen.free(px, py, r + 34)) continue;
                addEllipse(pen.at("bubble"), px, py, r, r);
                if (r > 14) addEllipse(pen.at("shine"), px - r * .3, py - r * .3, r * .18, r * .18);
            }
        },
    }),
    edge: {
        gap: 125, reach: 150, inks: { blade: { color: "#5d6e30" }, pale: { color: "#a9b565" }, head: { color: "#7b5b35" } },
        place(at, { x, y, nx, ny }, random) {
            if (random(50) > .55 + .5 * noise(x, y, 600, 65)) return;
            const out = 26 + 44 * random(51);
            addReeds(at(random(52) < .75 ? "blade" : "pale"), at("head"), x + nx * out, y + ny * out, 60 + 44 * random(53), random);
        },
    },
};

// The Ruins

const PAVING = laidSlabs(125, 701), PLATES = plates(250, 721), TILES = bricks(190, 95, 741);
/** Slabs that somebody took away, more of them in some places than in others. */
const gone = ({ x, y, w, h, random }: Piece): boolean => w * h < 1e5 && random(1) < .03 + .3 * Math.max(0, noise(x, y, 1500, 711) - .25);

/** Three or four blades that stand up from one spot. */
function addTuft(path: Path2D, x: number, y: number, size: number, random: Random): void {
    for (let k = 0; k < 5; k++) addBlade(path, x, y, -Math.PI / 2 + (k - 2) * .42 + .3 * (random(k) - .5), size * (.7 + .5 * random(5 + k)) * (1 - .09 * Math.abs(k - 2)), size * .13, size * .2 * (random(10 + k) - .5));
}
/** Grass in the holes and between the slabs. */
const greenery = (share: number, seed: number) => upon(PAVING, 90, (path, piece) => {
    const { x, y, w, h, random } = piece;
    if (gone(piece)) {
        for (let k = 0; k < 4; k++) if (random(seed) < .5 === k < 2) addTuft(path, x + w * (.18 + .64 * random(seed + 1 + k)), y + h * (.4 + .5 * random(seed + 5 + k)), 38 + 22 * random(seed + 9 + k), (n) => random(seed + 13 + n));
    } else if (random(seed + 2) < share + .5 * Math.max(0, noise(x, y, 1500, 711) + .05)) addTuft(path, x + w * random(seed + 3), y + 6, 24 + 16 * random(seed + 4), (n) => random(seed + 13 + n));
});

/** Which stone of a mosaic lies `i` to the right and `j` below its middle: one of three colours, or the pale ones between them. */
const MOSAICS: readonly ((i: number, j: number) => "clay" | "slate" | "ochre" | "pale")[] = [
    (i, j) => (Math.max(i, j) === 5 ? "slate" : i + j === 5 ? "clay" : i + j === 3 ? "ochre" : i + j === 0 ? "clay" : "pale"),
    (i, j) => (Math.max(i, j) === 5 ? "clay" : i === j ? "slate" : Math.min(i, j) === 0 && i + j < 4 ? "ochre" : "pale"),
    (i, j) => (Math.max(i, j) === 5 ? (i + j) % 2 ? "slate" : "pale" : i * i + j * j < 3 ? "ochre" : i * i + j * j > 8 && i * i + j * j < 18 ? "clay" : "pale"),
];
const rubble = litter({
    bed: { color: "#b8aa87" }, pale: { color: "#ded3b6" }, clay: { color: "#bd8a68" }, slate: { color: "#8c9d9b" }, ochre: { color: "#cda45c" },
    dark: { color: "#b3a580" }, light: { color: "#dccfae" },
}, {
    gap: 2050, seed: 761, reach: 420,
    place(pen, x, y, random) {
        // What is left of a mosaic: worn away towards one side
        const step = 42, half = 5.5 * step, turn = random(1) * PI2, motif = MOSAICS[Math.floor(random(2) * MOSAICS.length)];
        x = Math.round(x / 125) * 125;
        y = Math.round(y / 125) * 125;
        if (random(0) > .62 || !pen.free(x, y, half * 1.3)) return;
        pen.at("bed").rect(x - half - 10, y - half - 10, 2 * half + 20, 2 * half + 20);
        for (let j = -5; j <= 5; j++) for (let i = -5; i <= 5; i++) {
            const worn = .5 + (i * Math.cos(turn) + j * Math.sin(turn)) / 9;
            if (random(20 + (j + 5) * 11 + i) < .04 + 1.15 * worn ** 3) continue;
            pen.at(motif(Math.abs(i), Math.abs(j))).rect(x + i * step - step / 2 + 3, y + j * step - step / 2 + 3, step - 6, step - 6);
        }
    },
}, {
    gap: 460, seed: 771, reach: 100,
    place(pen, x, y, random) {
        if (random(0) > .34 + .5 * noise(x, y, 1100, 712)) return;
        for (let k = 0, n = 1 + random(1) * 3.5; k < n; k++) {
            const px = x + (random(2 + k) - .5) * 130, py = y + (random(6 + k) - .5) * 130, r = 8 + 13 * random(10 + k);
            if (pen.free(px, py, r)) addPolygon(pen.at(random(14 + k) < .6 ? "dark" : "light"), px, py, 4, random(18 + k) * PI2, (i) => r * (.8 + .4 * random(22 + 4 * k + i)));
        }
    },
});

/** Oil that ran together from a few drops, and what fell off some machine. */
const grime = litter({ oil: { color: "#8591a0" }, sheen: { color: "#919dac" }, part: { color: "#808c9a" }, hole: { color: "#a0abb8" } }, {
    gap: 1150, seed: 781, reach: 260,
    place(pen, x, y, random) {
        if (random(0) > .48 || !pen.free(x, y, 200)) return;
        // A puddle that ran out to one side, and drops around it
        const size = .6 + .6 * random(1), a = random(2) * PI2, spot = (d: number, off = 0): [number, number] => [x + d * size * Math.cos(a + off), y + d * size * Math.sin(a + off)];
        addPebble(pen.at("oil"), x, y, 88 * size, (i) => random(3 + i));
        addPebble(pen.at("oil"), ...spot(82, .3), 52 * size, (i) => random(12 + i));
        addPebble(pen.at("oil"), ...spot(134, .1), 24 * size, (i) => random(21 + i));
        addPebble(pen.at("sheen"), ...spot(-16), 50 * size, (i) => random(3 + i));
        for (let k = 0; k < 4; k++) addEllipse(pen.at("oil"), ...spot(150 + 50 * random(30 + k), 1 + k * 1.3 + random(34 + k)), 6 + 6 * random(38 + k), 6 + 6 * random(38 + k));
    },
}, {
    gap: 520, seed: 791, reach: 60,
    place(pen, x, y, random) {
        if (random(0) > .4 || !pen.free(x, y, 40)) return;
        if (random(1) < .55) {
            addPolygon(pen.at("part"), x, y, 6, random(2), 21);
            addEllipse(pen.at("hole"), x, y, 9, 9);
        } else {
            const a = random(2) * PI2, dx = Math.cos(a), dy = Math.sin(a), path = pen.at("part");
            for (const [from, to, half] of [[-26, -12, 15], [-12, 30, 7]]) {
                path.moveTo(x + from * dx - half * dy, y + from * dy + half * dx);
                path.lineTo(x + to * dx - half * dy, y + to * dy + half * dx);
                path.lineTo(x + to * dx + half * dy, y + to * dy - half * dx);
                path.lineTo(x + from * dx + half * dy, y + from * dy - half * dx);
                path.closePath();
            }
        }
    },
});

const flooded = (x: number, y: number): number => cloud(x, y, 900, 731) + .3 * cloud(x, y, 300, 732) - .34;
const overgrown = (x: number, y: number): number => noise(x, y, 760, 733) + .5 * noise(x, y, 260, 734);
/** Drains in the floor. */
const drains = litter({ rim: { color: "#9aa892" }, pit: { color: "#4f5d50" }, bar: { color: "#9aa892", line: 15 }, moss: { color: "#8fa35d" }, tip: { color: "#a0b46c" } }, {
    gap: 1500, seed: 801, reach: 300,
    place(pen, x, y, random) {
        x = Math.round(x / 95) * 95;
        y = Math.round(y / 95) * 95;
        if (random(0) > .8 || !pen.free(x, y, 210)) return;
        const [w, h] = random(1) < .5 ? [190, 190] : random(2) < .5 ? [285, 95] : [95, 285];
        pen.at("rim").rect(x - w / 2 - 20, y - h / 2 - 20, w + 40, h + 40);
        pen.at("pit").rect(x - w / 2, y - h / 2, w, h);
        const n = Math.round(Math.max(w, h) / 38), across = w < h;
        for (let k = 1; k < n; k++) {
            const at = -Math.max(w, h) / 2 + k * Math.max(w, h) / n, path = pen.at("bar");
            path.moveTo(across ? x - w / 2 : x + at, across ? y + at : y - h / 2);
            path.lineTo(across ? x + w / 2 : x + at, across ? y + at : y + h / 2);
        }
    },
}, {
    gap: 340, seed: 811, reach: 90,
    place(pen, x, y, random) {
        if (overgrown(x, y) < .3 || random(0) > .7 || !pen.free(x, y, 60)) return;
        for (let k = 0, n = 1 + random(1) * 2.5; k < n; k++) {
            const a = random(2 + k) * PI2, d = k ? 40 : 0, r = 20 + 22 * random(6 + k), px = x + d * Math.cos(a), py = y + d * Math.sin(a);
            addLobes(pen.at("moss"), circle(px, py, r, a), 21);
            for (let i = 0; i < 2; i++) addEllipse(pen.at("tip"), px + r * .8 * (random(20 + 4 * k + i) - .5), py + r * .8 * (random(22 + 4 * k + i) - .5), 5, 5);
        }
    },
});

/** What the city washes down, in a channel with a rim of concrete. */
const SEWAGE: WaterLook = {
    name: { en: "Sewage", zh: "污水" }, map: "#a08b2f",
    damp: "#a9b5a0", foam: "#56552a", base: "#77743a",
    tones: [{ color: "#7c793d", shape: (area) => contour(area, 50, (x, y) => cloud(x, y, 620, 25) + .4 * cloud(x, y, 230, 26) - .1) }],
    surface: litter({ scum: { color: "#9c9857" }, hole: { color: "#827f42" } }, {
        gap: 330, seed: 821, reach: 90,
        place(pen, x, y, random) {
            if (random(0) > .5 || !pen.free(x, y, 90)) return;
            for (let k = 0, n = 2 + random(1) * 4; k < n; k++) {
                const a = random(2 + k) * PI2, d = k ? 20 + 26 * random(8 + k) : 0, r = 9 + 15 * random(14 + k) ** 2;
                addEllipse(pen.at("scum"), x + d * Math.cos(a), y + d * Math.sin(a), r, r);
                if (r > 14) addEllipse(pen.at("hole"), x + d * Math.cos(a), y + d * Math.sin(a), r * .5, r * .5);
            }
        },
    }),
    edge: {
        gap: 125, reach: 260, inks: { joint: { color: "#8b9883", line: 8 }, flow: { color: "#928e50", line: 9 }, moss: { color: "#8fa35d" } },
        place(at, { x, y, nx, ny }, random) {
            const spot = (out: number, along: number): [number, number] => [x + nx * out - ny * along, y + ny * out + nx * along];
            at("joint").moveTo(...spot(4, 0));
            at("joint").lineTo(...spot(50, 0));
            if (random(0) < .16) {
                const from = 12 + 20 * random(1);
                addLobes(at("moss"), circle(...spot(from, 60), 17 + 13 * random(2)), 16);
                addLobes(at("moss"), circle(...spot(from + 12, 34), 13 + 8 * random(3)), 14);
            }
            // The water runs along the channel
            if (Math.max(Math.abs(nx), Math.abs(ny)) < .999 || random(4) > .4) return;
            const deep = 70 + 150 * random(5) ** 1.3, half = 40 + 80 * random(6);
            at("flow").moveTo(...spot(-deep, -half));
            at("flow").lineTo(...spot(-deep, half));
        },
    },
};

// The Citadel

/** Where the floor of the caves is blue instead of violet. */
const bluish = (x: number, y: number): number => cloud(x, y, 1500, 1001) + .3 * cloud(x, y, 480, 1002) - .05;
/** Some of the facets of the rock. */
const faces = (test: (x: number, y: number, random: number) => boolean) => (area: WorldRect): Path2D => {
    const path = new Path2D();
    facets(area, 330, 1005, (corners, random) => {
        if (!test((corners[0][0] + corners[1][0] + corners[2][0]) / 3, (corners[0][1] + corners[1][1] + corners[2][1]) / 3, random)) return;
        addLine(path, corners);
        path.closePath();
    });
    return path;
};
/** Where they are polished, so that one tells them apart. */
const polished = (from: number, to: number) => faces((x, y, random) => random >= from && random < to && noise(x, y, 1250, 1021) > -.12);
/** A crystal that lies in the floor: a prism with a point at one end, or at both, in two halves. */
export function addCrystal(left: Path2D, right: Path2D, x: number, y: number, angle: number, length: number, half: number, both = false): void {
    const cos = Math.cos(angle), sin = Math.sin(angle), at = (u: number, v: number): [number, number] => [x + u * cos - v * sin, y + u * sin + v * cos];
    const tip = Math.min(length * .4, half * 1.7), ridge = half * .22, foot = both ? tip : 0;
    for (const [path, side] of [[left, -1], [right, 1]] as const) {
        addLine(path, [at(0, ridge * (both ? .4 : 1)), at(foot, side * half), at(length - tip, side * half), at(length, ridge * .4), at(length - tip, ridge), at(foot, ridge)]);
        path.closePath();
    }
}
/** A star with four points: something catches the light. */
function addGlint(path: Path2D, x: number, y: number, size: number): void {
    path.moveTo(x, y - size);
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) path.quadraticCurveTo(x, y, x + dx * size, y + dy * size);
    path.closePath();
}
const crystals = litter({
    vein: { color: "#7f78c6" }, ore: { color: "#a7a0e4" }, bed: { color: "#4b4482" },
    dusk: { color: "#7a6bbd" }, dawn: { color: "#a193dc" }, deep: { color: "#5a78bb" }, sky: { color: "#8db0dd" }, glint: { color: "#dcd9fb" },
}, {
    gap: 1050, seed: 1011, reach: 620,
    place(pen, x, y, random) {
        // A vein of ore: long slivers in a row, each a little off the last, with thinner ones beside them
        if (random(0) > .8 || !pen.free(x, y, 330)) return;
        const turn = random(1) * PI2, n = 4 + Math.floor(random(2) * 3);
        let px = x - 2.2 * 120 * Math.cos(turn), py = y - 2.2 * 120 * Math.sin(turn);
        for (let i = 0; i < n; i++) {
            const a = turn + (random(3 + i) - .5) * .95, long = 90 + 90 * random(10 + i), wide = (10 + 9 * random(17 + i)) * Math.sin(Math.PI * (i + .7) / (n + .4)), cos = Math.cos(a), sin = Math.sin(a);
            const sliver = (ink: "vein" | "ore", along: number, off: number, length: number, half: number): void => {
                const at = (u: number, v: number): [number, number] => [px + (along + u) * cos - (off + v) * sin, py + (along + u) * sin + (off + v) * cos], bend = .3 + .4 * random(24 + i);
                addLine(pen.at(ink), [at(0, 0), at(length * bend, -half), at(length, half * .3), at(length * (bend + .1), half)]);
                pen.at(ink).closePath();
            };
            sliver("vein", 0, 0, long, wide);
            sliver("ore", long * .12, -wide * .2, long * .7, wide * .36);
            if (random(31 + i) < .6) sliver("vein", long * (.1 + .5 * random(38 + i)), (random(45 + i) < .5 ? -1 : 1) * (22 + 20 * random(52 + i)), long * .55, wide * .5);
            px += (long * .93) * cos;
            py += (long * .93) * sin;
        }
    },
}, {
    gap: 700, seed: 1061, reach: 190,
    place(pen, x, y, random) {
        // A few crystals that grow from one spot, the longest in the middle
        const size = .62 + .75 * random(1) ** 1.6;
        if (random(0) > .5 || !pen.free(x, y, 150 * size)) return;
        const n = 3 + Math.floor(random(2) * 3), up = random(3) * PI2, [dark, light] = bluish(x, y) > 0 === random(4) < .8 ? ["deep", "sky"] as const : ["dusk", "dawn"] as const;
        addPolygon(pen.at("bed"), x, y, 7, up, (i) => 62 * size * (.75 + .5 * random(40 + i)));
        for (let k = 0; k < n; k++) {
            const lean = ((k + .5) / n - .5) * 2.7 + .25 * (random(10 + k) - .5), long = (138 - 26 * Math.abs(lean) - 34 * random(20 + k)) * size;
            addCrystal(pen.at(dark), pen.at(light), x - 12 * Math.cos(up + lean), y - 12 * Math.sin(up + lean), up + lean, long, (15 + 8 * random(30 + k)) * size);
        }
    },
}, {
    gap: 260, seed: 1111, reach: 50,
    place(pen, x, y, random) {
        const roll = random(0);
        if (!pen.free(x, y, 34)) return;
        if (roll < .2) addGlint(pen.at("glint"), x, y, 15 + 17 * random(1) ** 2);
        else if (roll < .5) addPolygon(pen.at(roll < .36 ? "bed" : "dusk"), x, y, 4, random(2) * PI2, (i) => (8 + 11 * random(3)) * (.7 + .6 * random(4 + i)));
    },
});

/** Where the ground of the underworld has dried out. */
const parched = (x: number, y: number): number => cloud(x, y, 1250, 1201) + .3 * cloud(x, y, 420, 1202) - .16;
const ashen = (x: number, y: number): number => cloud(x, y, 980, 1211) + .4 * cloud(x, y, 330, 1212) - .3;
/** Cracks around plates of dry earth, which close towards the edge of such a place. */
const cracks = (area: WorldRect): Path2D => {
    const path = new Path2D(), wide = (x: number, y: number): number => Math.min(6, 22 * parched(x, y));
    honeycomb(area, 230, 170, 1.15, 1221, (corners, random) => {
        for (let k = 0; k < 3; k++) {
            const [ax, ay] = corners[k], [bx, by] = corners[k + 1], a = wide(ax, ay), b = wide(bx, by), d = Math.hypot(bx - ax, by - ay);
            if (a <= 0 && b <= 0 || random(k) < .24) continue;
            const nx = (by - ay) / d, ny = (ax - bx) / d, p = Math.max(.5, a), q = Math.max(.5, b);
            addLine(path, [[ax + nx * p, ay + ny * p], [bx + nx * q, by + ny * q], [bx - nx * q, by - ny * q], [ax - nx * p, ay - ny * p]]);
            path.closePath();
        }
    });
    return path;
};
function addBone(path: Path2D, x: number, y: number, angle: number, length: number): void {
    const cos = Math.cos(angle), sin = Math.sin(angle), at = (u: number, v: number): [number, number] => [x + u * cos - v * sin, y + u * sin + v * cos], half = length * .075;
    addStrip(path, [at(-length / 2, 0), at(-length / 4, 0), at(0, half * .3), at(length / 4, 0), at(length / 2, 0)], (t) => half * (1.1 - .5 * Math.sin(Math.PI * t)));
    for (const u of [-1, 1]) for (const v of [-1, 1]) addEllipse(path, ...at(u * length * .52, v * half * 1.05), half * 1.35, half * 1.35);
}
const remains = litter({
    scorch: { color: "#45353b" }, glow: { color: "#9f4a33" }, core: { color: "#cf6f3c" }, root: { color: "#43343a" }, twig: { color: "#54424a" },
    bone: { color: "#ab9d92" }, pale: { color: "#c0b3a5" }, hole: { color: "#4c3c42" }, flake: { color: "#7c6c70" }, soot: { color: "#4f3f45" },
}, {
    gap: 1300, seed: 1241, reach: 560,
    place(pen, x, y, random) {
        // Something still burns further down
        if (random(0) > .55 || !pen.free(x, y, 300)) return;
        const turn = random(1) * PI2, step = 76 + 40 * random(2), points: [number, number][] = [[x - 2.5 * step * Math.cos(turn), y - 2.5 * step * Math.sin(turn)]], forks: [number, number][][] = [];
        for (let i = 0; i < 6; i++) {
            const a = turn + (random(3 + i) - .5) * 1.9, [px, py] = points[i], next: [number, number] = [px + step * Math.cos(a), py + step * Math.sin(a)];
            points.push(next);
            if (i < 5 && random(10 + i) < .6) {
                const b = a + (random(16 + i) < .5 ? -1 : 1) * (.8 + .5 * random(22 + i)), long = step * (.8 + .7 * random(28 + i));
                forks.push([next, [next[0] + long * .5 * Math.cos(b), next[1] + long * .5 * Math.sin(b)], [next[0] + long * Math.cos(b - .4), next[1] + long * Math.sin(b - .4)]]);
            }
        }
        for (const [ink, half, end] of [["scorch", 22, 9], ["glow", 9, 1], ["core", 3.4, 0]] as const) {
            addSplinter(pen.at(ink), points, (along) => end + (half - end) * Math.sin(Math.PI * (.04 + .92 * along)));
            for (const fork of forks) if (ink !== "core") addSplinter(pen.at(ink), fork, (along) => (half * .75 - end) * (1 - along) + end * .6);
        }
    },
}, {
    gap: 980, seed: 1281, reach: 330,
    place(pen, x, y, random) {
        // Roots of something that died long ago
        if (random(0) > .5 || !pen.free(x, y, 200)) return;
        const n = 3 + Math.floor(random(1) * 3), turn = random(2) * PI2;
        for (let k = 0; k < n; k++) {
            let a = turn + (k + .6 * random(3 + k)) * PI2 / n, px = x, py = y;
            const bend = (random(10 + k) - .5) * 1.1, step = 44 + 24 * random(20 + k), points: [number, number][] = [[x, y]];
            for (let i = 0; i < 5; i++) {
                a += bend * .5 + (random(30 + 6 * k + i) - .5) * .8;
                points.push([px += step * Math.cos(a), py += step * Math.sin(a)]);
                if (i === 2) addStrip(pen.at("twig"), [[px, py], [px + 38 * Math.cos(a + .9), py + 38 * Math.sin(a + .9)], [px + 78 * Math.cos(a + .7), py + 78 * Math.sin(a + .7)]], (t) => 6 * (1 - .8 * t));
            }
            addStrip(pen.at("root"), points, (t) => 14 * (1 - .85 * t));
        }
    },
}, {
    gap: 1150, seed: 1341, reach: 160,
    place(pen, x, y, random) {
        const roll = random(0), a = random(1) * PI2;
        if (roll > .62 || !pen.free(x, y, 120)) return;
        const at = (u: number, v: number): [number, number] => [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)];
        if (roll < .22) {
            addBone(pen.at("bone"), x, y, a, 120 + 40 * random(2));
            if (random(3) < .6) addBone(pen.at("pale"), ...at(20, 46), a + 1.1 + random(4), 96);
        } else if (roll < .46) {
            // Ribs that stick out of the ash, side by side
            for (let k = 0, n = 3 + Math.floor(random(2) * 2); k < n; k++) {
                const u = (k - (n - 1) / 2) * 52, long = (118 - 14 * k) * (random(5 + k) < .2 ? .55 : 1);
                addStrip(pen.at(k % 2 ? "bone" : "pale"), [at(u - 30, -70), at(u + 4, -58 + long * .3), at(u + 14, -58 + long * .75), at(u - 8, -58 + long * 1.25)], (t) => 11 * (1 - .75 * t));
            }
        } else {
            addLoop(pen.at("pale"), ([[-46, -30], [-8, -40], [22, -26], [52, -22], [58, 0], [52, 22], [22, 26], [-8, 40], [-46, 30], [-58, 0]] as const).map(([u, v]) => {
                const [px, py] = at(u, v);
                return { x: px, y: py };
            }));
            for (const side of [-1, 1]) {
                addEllipse(pen.at("hole"), ...at(4, side * 16), 11, 9, a);
                addEllipse(pen.at("hole"), ...at(42, side * 5), 5, 3, a);
            }
        }
    },
}, {
    gap: 190, seed: 1381, reach: 40,
    place(pen, x, y, random) {
        if (random(0) > .46 || !pen.free(x, y, 24)) return;
        addPebble(pen.at(random(1) < .5 ? "flake" : "soot"), x, y, 5 + 11 * random(2) ** 2, (i) => random(3 + i));
    },
});

/** Bright and slow. What touches the bank has gone dark, and pieces of that crust drift further out. */
const LAVA: WaterLook = {
    name: { en: "Lava", zh: "熔岩" }, map: "#ee7a2e",
    damp: "#43333a", foam: "#6d2f28", base: "#ea732b",
    tones: [
        { color: "#f3963a", shape: (area) => contour(area, 50, (x, y) => Math.sin((x * .35 + y) * .0095 + noise(x, y, 620, 25) * 3.8) - .1) },
        { color: "#fbc257", shape: (area) => contour(area, 50, (x, y) => Math.sin((x * .35 + y) * .0095 + noise(x, y, 620, 25) * 3.8) - .74) },
    ],
    surface: litter({ hem: { color: "#c5502a" }, crust: { color: "#7b352b" }, scab: { color: "#96432d" } }, {
        gap: 300, seed: 1401, reach: 130,
        place(pen, x, y, random) {
            const r = 24 + 42 * random(1) ** 1.6, turn = random(2) * PI2;
            if (random(0) > .55 || !pen.free(x, y, r + 40)) return;
            addPolygon(pen.at("hem"), x, y, 7, turn, (i) => 14 + r * (.75 + .5 * random(4 + i)));
            addPolygon(pen.at("crust"), x, y, 7, turn, (i) => r * (.75 + .5 * random(4 + i)));
            addPolygon(pen.at("scab"), x - r * .1, y, 5, turn + 1, (i) => r * .45 * (.75 + .5 * random(12 + i)));
        },
    }),
    edge: {
        gap: 88, reach: 330, inks: { hem: { color: "#c5502a" }, crust: { color: "#6d2f28" }, scab: { color: "#8a3d2c" }, split: { color: "#33262b" }, glow: { color: "#b5502f" } },
        place(at, { x, y, nx, ny }, random) {
            const spot = (out: number, along: number): [number, number] => [x + nx * out - ny * along, y + ny * out + nx * along];
            // Plates of crust along the bank, some of which reach far out
            const wide = 58 + 24 * random(0), deep = 26 + 66 * random(1) ** 1.8, lean = 30 * (random(2) - .5);
            const plate = (more: number): [number, number][] => [spot(8, -wide - more), spot(-deep * .6 - more, -wide * .85 - more), spot(-deep - more, -wide * .3 + lean), spot(-deep * .85 - more, wide * .5 + lean + more), spot(8, wide + more)];
            for (const [ink, points] of [["hem", plate(12)], ["crust", plate(0)]] as const) {
                addLine(at(ink), points);
                at(ink).closePath();
            }
            if (random(3) < .5) addPolygon(at("scab"), ...spot(-deep * .45, lean * .5), 5, random(4) * PI2, (i) => wide * .3 * (.7 + .6 * random(5 + i)));
            if (random(10) > .3) return;
            // Cracks run from the bank into the ground
            const long = 90 + 150 * random(11), points = [spot(-6, 0), spot(long * .35, 30 * (random(12) - .5)), spot(long * .7, 70 * (random(13) - .5)), spot(long, 90 * (random(14) - .5))];
            addSplinter(at("split"), points, (t) => 15 * (1 - .8 * t));
            addSplinter(at("glow"), points.slice(0, 3), (t) => 6 * (1 - .9 * t));
        },
    },
};

/** Large stones in straight rows, with a small dark one where four of them meet. */
const ASHLAR = tiles(440, 1501), KEY = 58;
/** A strip of cloth on the floor, its far end torn off or cut to two tails. */
const clothes = litter({
    dark: { color: "#6c657d" }, light: { color: "#958ea7" }, rim: { color: "#645d75" }, pit: { color: "#3f394b" }, bar: { color: "#645d75", line: 15 },
    pole: { color: "#5f4d42", line: 17 }, fringe: { color: "#b59a63", line: 8 }, hem: { color: "#b59a63" }, wine: { color: "#7c475b" }, dusk: { color: "#50528a" }, fold: { color: "#6b3c4e" }, shade: { color: "#454776" }, trim: { color: "#b59a63" },
}, {
    gap: 1900, seed: 1511, reach: 320,
    place(pen, x, y, random) {
        // An iron grate in the place of a stone
        x = (Math.round(x / 440) + .5) * 440;
        y = (Math.round(y / 440) + .5) * 440;
        if (random(0) > .62 || !pen.free(x, y, 210)) return;
        const w = 142, h = 142;
        pen.at("rim").rect(x - w - 18, y - h - 18, 2 * w + 36, 2 * h + 36);
        pen.at("pit").rect(x - w, y - h, 2 * w, 2 * h);
        for (let k = 1; k < 7; k++) {
            pen.at("bar").moveTo(x - w + k * w * 2 / 7, y - h);
            pen.at("bar").lineTo(x - w + k * w * 2 / 7, y + h);
        }
        pen.at("bar").moveTo(x - w, y);
        pen.at("bar").lineTo(x + w, y);
    },
}, {
    gap: 2150, seed: 1531, reach: 640,
    place(pen, x, y, random) {
        const roll = random(0), a = random(1) * PI2, [cloth, fold] = random(2) < .6 ? ["wine", "fold"] as const : ["dusk", "shade"] as const;
        if (roll > .78 || !pen.free(x, y, 430)) return;
        const at = (u: number, v: number): [number, number] => [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)];
        const shape = (ink: K, ...points: readonly (readonly [number, number])[]): void => {
            addLine(pen.at(ink), points.map(([u, v]) => at(u, v)));
            pen.at(ink).closePath();
        };
        type K = "wine" | "dusk" | "fold" | "shade" | "hem" | "trim";
        if (roll < .4) {
            // A banner beside its pole
            const h = 128, long = 520 + 120 * random(3);
            pen.at("pole").moveTo(...at(-270, -h - 70));
            pen.at("pole").lineTo(...at(-270, h + 70));
            shape("hem", [-262, -h - 14], [long - 262, -h - 14], [long - 392, 0], [long - 262, h + 14], [-262, h + 14]);
            shape(cloth, [-262, -h + 6], [long - 306, -h + 6], [long - 414, 0], [long - 306, h - 6], [-262, h - 6]);
            shape(fold, [-190, -h + 6], [-158, -h + 6], [-176, h - 6], [-214, h - 6]);
            shape(fold, [90, -h + 6], [112, -h + 6], [140, h - 6], [104, h - 6]);
            addCrown(pen.at("trim"), (across, down) => at(down, -across), 0, -30, 74);
        } else {
            // A runner, worn through at one end
            const h = 165, long = 400;
            shape(cloth, [-long, -h], [long, -h], [long - 60 * random(4), -h * .4], [long + 40, 0], [long - 90, h * .45], [long - 20, h], [-long, h]);
            for (const side of [-1, 1]) shape("trim", [-long, side * (h - 22)], [long - 70, side * (h - 22)], [long - 70, side * (h - 42)], [-long, side * (h - 42)]);
            for (let k = 0; k < 4; k++) {
                const u = -long + 130 + k * 180;
                shape("trim", [u - 44, 0], [u, -66], [u + 44, 0], [u, 66]);
                shape(cloth, [u - 24, 0], [u, -36], [u + 24, 0], [u, 36]);
            }
            for (let v = -h + 14; v <= h; v += 28) {
                pen.at("fringe").moveTo(...at(-long, v));
                pen.at("fringe").lineTo(...at(-long - 32, v));
            }
        }
    },
}, {
    gap: 380, seed: 1571, reach: 60,
    place(pen, x, y, random) {
        if (random(0) > .34) return;
        for (let k = 0, n = 1 + random(1) * 2.6; k < n; k++) {
            const px = x + (random(2 + k) - .5) * 90, py = y + (random(6 + k) - .5) * 90, r = 6 + 12 * random(10 + k);
            if (pen.free(px, py, r)) addPolygon(pen.at(random(14 + k) < .6 ? "dark" : "light"), px, py, 4, random(18 + k) * PI2, (i) => r * (.8 + .4 * random(22 + 4 * k + i)));
        }
    },
});

export const GROUND: Readonly<Record<Biome, GroundLook>> = {
    meadow: { base: "#7ec460", tones: [], litter: meadow, water: LAKE, cover: "bushes" },
    grove: { base: "#429658", tones: [], litter: splinters, water: LAKE, cover: "bushes" },
    shore: {
        base: "#eadaaa", litter: pebbles, water: LAKE, cover: "bushes",
        tones: [{ color: "#dfcd99", shape: (area) => contour(area, 50, (x, y) => Math.sin((x * .72 + y) * .0072 + noise(x, y, 760, 21) * 2.9) - .12) }],
    },
    stone: {
        base: "#c4c2bb", litter: slabs, water: LAKE, cover: "bushes",
        tones: [{ color: "#bbb9b2", shape: (area) => contour(area, 60, (x, y) => noise(x, y, 830, 34) + .45 * noise(x, y, 390, 35) - .24) }],
    },
    desert: {
        base: "#e6cd92", litter: sand, water: LAKE, cover: "scrub",
        tones: [
            { color: "#dcc185", shape: (area) => contour(area, 50, (x, y) => Math.sin(dune(x, y)) - .1) },
            // The crest along one side of a dune, broken here and there
            { color: "#efdaa4", shape: (area) => contour(area, 50, (x, y) => Math.cos(dune(x, y) - .3) - .88 - .16 * noise(x, y, 700, 22)) },
        ],
    },
    ice: {
        base: "#d3e4ed", litter: frozen, water: HOLE, cover: "scrub",
        tones: [
            { color: "#c4dae6", shape: (area) => contour(area, 50, bare) },
            { color: "#e6f0f5", shape: (area) => contour(area, 50, drift) },
        ],
    },
    bog: {
        base: "#8f9f56", litter: marsh, water: POOL, cover: "reeds",
        tones: [
            { color: "#83934d", shape: (area) => contour(area, 50, soaked) },
            { color: "#728a5a", shape: (area) => contour(area, 50, puddle) },
        ],
    },
    relic: {
        base: "#ccc0a0", litter: rubble, water: SEWAGE, cover: "debris",
        tones: [
            { color: "#c4b896", shape: some(PAVING, ({ random }) => random(0) < .24) },
            { color: "#d4c9ab", shape: some(PAVING, ({ random }) => random(0) > .84) },
            { color: "#b9ac89", line: 8, shape: joints(PAVING) },
            { color: "#ab9b72", shape: some(PAVING, gone, -3) },
            { color: "#b3a580", line: 7, shape: upon(PAVING, 0, (path, piece) => {
                const { x, y, w, h, random } = piece;
                if (random(2) > .1 || w * h < 6e4 || gone(piece)) return;
                // From one side of the slab to the next
                path.moveTo(x + w * (.25 + .5 * random(3)), y);
                path.lineTo(x + w * (.35 + .3 * random(4)), y + h * (.25 + .15 * random(5)));
                path.lineTo(x + w * (.3 + .4 * random(6)), y + h * (.5 + .15 * random(7)));
                path.lineTo(random(8) < .5 ? x : x + w, y + h * (.7 + .2 * random(9)));
            }) },
            { color: "#8f9f5c", shape: greenery(.05, 12) },
            { color: "#a3b06a", shape: greenery(.04, 12 + 3) },
        ],
    },
    factory: {
        base: "#9aa6b4", litter: grime, water: SEWAGE, cover: "debris",
        tones: [
            { color: "#939fad", shape: some(PLATES, ({ random }) => random(0) < .24) },
            { color: "#a2aebb", shape: some(PLATES, ({ random }) => random(0) > .82) },
            // Tread plates
            { color: "#a9b5c1", line: 9, shape: upon(PLATES, 0, (path, { x, y, w, h, random }) => {
                if (random(1) > .13) return;
                for (let j = 0, py = y + 62.5; py < y + h - 40; j++, py += 62.5) for (let i = 0, px = x + 62.5; px < x + w - 40; i++, px += 62.5) {
                    const up = (i + j) % 2 ? 13 : -13;
                    path.moveTo(px - 13, py - up);
                    path.lineTo(px + 13, py + up);
                }
            }) },
            { color: "#8591a0", line: 9, shape: joints(PLATES) },
            { color: "#8591a0", shape: upon(PLATES, 0, (path, { x, y, w, h }) => {
                for (const px of [x + 32, x + w - 32]) for (const py of [y + 32, y + h - 32]) addEllipse(path, px, py, 9, 9);
            }) },
        ],
    },
    sewer: {
        base: "#84937c", litter: drains, water: SEWAGE, cover: "debris",
        tones: [
            { color: "#778a7c", shape: (area) => contour(area, 50, flooded) },
            { color: "#7b8a73", shape: some(TILES, ({ x, y, random }) => random(0) < .16 && flooded(x + 95, y + 48) < 0) },
            { color: "#8e9d86", shape: some(TILES, ({ random }) => random(0) > .9) },
            { color: "#869765", shape: some(TILES, ({ x, y, random }) => random(1) < 1.1 * overgrown(x + 95, y + 48) - .4) },
            { color: "#728069", line: 6, shape: joints(TILES) },
            { color: "#6d7b67", shape: some(TILES, ({ random }) => random(2) < .014) },
        ],
    },
    crystal: {
        base: "#5d5595", litter: crystals, water: LAKE, cover: "banners",
        tones: [
            { color: "#4f5a9b", shape: faces((x, y) => bluish(x, y) > 0) },
            // Over both colours of the rock
            { color: "rgba(196, 190, 255, .1)", shape: polished(0, .3) },
            { color: "rgba(28, 18, 74, .13)", shape: polished(.3, .55) },
            { color: "rgba(196, 190, 255, .22)", shape: polished(.55, .62) },
        ],
    },
    under: {
        base: "#62525a", litter: remains, water: LAVA, cover: "banners",
        tones: [
            { color: "#5a4a51", shape: (area) => contour(area, 50, parched) },
            { color: "#6d5e64", shape: (area) => contour(area, 50, ashen) },
            { color: "#4a3b42", shape: cracks },
        ],
    },
    fort: {
        base: "#7f7891", litter: clothes, water: LAVA, cover: "banners",
        tones: [
            { color: "#777089", shape: some(ASHLAR, ({ random }) => random(0) < .26) },
            { color: "#88819a", shape: some(ASHLAR, ({ random }) => random(0) > .82) },
            // The margin that the mason cut around the face of a stone
            { color: "#716a83", line: 6, shape: upon(ASHLAR, 0, (path, { x, y, w, h, random }) => { if (random(1) < .22) path.rect(x + 74, y + 74, w - 148, h - 148); }) },
            { color: "#6a637b", line: 9, shape: joints(ASHLAR) },
            { color: "#6a637b", line: 7, shape: upon(ASHLAR, 0, (path, { x, y, w, h, random }) => {
                // A stone that broke in two
                if (random(2) > .13) return;
                const up = random(3) < .5, [ax, ay, bx, by] = up ? [x, y + h * (.3 + .4 * random(4)), x + w, y + h * (.3 + .4 * random(5))] : [x + w * (.3 + .4 * random(4)), y, x + w * (.3 + .4 * random(5)), y + h];
                addLine(path, [[ax, ay], [ax + (bx - ax) * .35 + 40 * (random(6) - .5), ay + (by - ay) * .35 + 40 * (random(7) - .5)], [ax + (bx - ax) * .6 + 50 * (random(8) - .5), ay + (by - ay) * .6 + 50 * (random(9) - .5)], [bx, by]]);
            }) },
            { color: "#6a637b", shape: upon(ASHLAR, KEY + 10, (path, { x, y }) => addPolygon(path, x, y, 4, 0, KEY + 7)) },
            { color: "#585169", shape: upon(ASHLAR, KEY, (path, { x, y, random }) => { if (random(10) > .1) addPolygon(path, x, y, 4, 0, KEY - 3); }) },
        ],
    },
    // First looks of the Colosseum
    gate: { base: "#b3ad9f", litter: slabs, water: LAKE, cover: "banners", tones: [{ color: "#a59f91", line: 7, shape: joints(ASHLAR) }] },
    pit: {
        base: "#dbc08c", litter: pebbles, water: LAKE, cover: "banners",
        tones: [{ color: "#d2b57e", shape: (area) => contour(area, 50, (x, y) => noise(x, y, 760, 61) + .4 * noise(x, y, 310, 62) - .2) }],
    },
    track: {
        base: "#c39465", litter: pebbles, water: LAKE, cover: "banners",
        tones: [{ color: "#b98a5b", shape: (area) => contour(area, 50, (x, y) => noise(x, y, 540, 63) - .16) }],
    },
    court: { base: "#c9bfae", litter: slabs, water: LAKE, cover: "banners", tones: [
        { color: "#c0b5a3", shape: some(ASHLAR, ({ random }) => random(0) < .26) }, { color: "#b1a693", line: 8, shape: joints(ASHLAR) },
    ] },
};

/** Random numbers for a spot that is not on a grid of `scatter`. */
export const randomAt = (x: number, y: number, seed: number): Random => (n) => hash(Math.round(x), Math.round(y), seed + n);
