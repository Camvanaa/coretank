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
export type Cover = "bushes" | "scrub" | "reeds" | "debris" | "banners" | "cables" | "icedrift" | "vents";
/** The colour that stands for a shortcut in the HUD. */
export const COVER_COLORS: Readonly<Record<Cover, string>> = {
    bushes: "#429658", scrub: "#a5864c", reeds: "#77873f", debris: "#8f8370", banners: "#8a5266",
    cables: "#5e7682", icedrift: "#749bb2", vents: "#6b5d54",
};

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

// Stormheights

const slateDrift = (x: number, y: number): number => {
    const u = x * .93 + y * .37, v = y * .93 - x * .37;
    return noise(u * .32, v, 520, 1601) + .42 * noise(u * .45, v, 210, 1602);
};
/** Highland slate: layered schist flakes, SE wind-scoured scratches and sparse dry highland tufts. */
const windridgeLitter = litter({
    dark: { color: "#7d90a4" }, light: { color: "#98abc0" },
    scour: { color: "#9eb1c4" }, groove: { color: "#798ca0" },
    dry: { color: "#8c8768" }, straw: { color: "#a59e79" },
}, {
    gap: 360, seed: 1611, reach: 130,
    place(pen, x, y, random) {
        if (random(0) > .56 + .45 * noise(x, y, 1200, 1612)) return;
        const a = .38 + (random(1) - .5) * .45, r = 24 + 44 * random(2);
        if (!pen.free(x, y, r + 16)) return;
        addPolygon(pen.at(random(3) < .52 ? "dark" : "light"), x, y, 4 + Math.floor(random(4) * 2), a, (i) => r * (i % 2 ? .52 + .2 * random(5 + i) : .92 + .28 * random(5 + i)));
    },
}, {
    gap: 460, seed: 1621, reach: 180,
    place(pen, x, y, random) {
        if (random(0) > .48 + .4 * noise(x, y, 1400, 1622) || !pen.free(x, y, 140)) return;
        // Wind scratches sweep toward the SE crater
        const a = .52 + (random(1) - .5) * .22, cos = Math.cos(a), sin = Math.sin(a), n = 2 + Math.floor(random(2) * 2);
        for (let k = 0; k < n; k++) {
            const off = (k - (n - 1) / 2) * 24, half = 52 + 64 * random(4 + k);
            const pt = (u: number, v: number): [number, number] => [x + u * cos - (off + v) * sin, y + u * sin + (off + v) * cos];
            addStrip(pen.at(k % 2 ? "scour" : "groove"), [pt(-half, 0), pt(-half * .25, 5 * (random(10 + k) - .5)), pt(half * .35, 6 * (random(14 + k) - .5)), pt(half, 0)], (t) => 5.5 * Math.sin(Math.PI * (.08 + .84 * t)));
        }
    },
}, {
    gap: 780, seed: 1631, reach: 70,
    place(pen, x, y, random) {
        if (random(0) > .38 || !pen.free(x, y, 58)) return;
        for (let k = 0; k < 4; k++) {
            const a = .45 + (k - 1.5) * .32 + (random(1 + k) - .5) * .22;
            addBlade(pen.at(k % 2 ? "dry" : "straw"), x, y, a, 28 + 24 * random(6 + k), 4.5, 7 * (random(12 + k) - .5));
        }
    },
});

const copperDrift = (x: number, y: number): number => cloud(x, y, 1180, 1641) + .35 * cloud(x, y, 420, 1642);
/** Oxidized copper scree: patina pebbles, dull bronze chips and short severed wire ends. */
const copperfieldLitter = litter({
    patina: { color: "#5e9788" }, pale: { color: "#7db6a6" }, bronze: { color: "#92755b" },
    sheath: { color: "#4c6260", line: 8 }, wire: { color: "#a47a57", line: 4 },
}, {
    gap: 330, seed: 1651, reach: 100,
    place(pen, x, y, random) {
        if (random(0) > .52 + .45 * noise(x, y, 1250, 1652)) return;
        for (let k = 0, n = 1 + Math.floor(random(1) * 3); k < n; k++) {
            const a = random(2 + k) * PI2, d = k ? 28 + 34 * random(6 + k) : 0, px = x + d * Math.cos(a), py = y + d * Math.sin(a), r = 7 + 13 * random(10 + k);
            if (!pen.free(px, py, r + 10)) continue;
            const ink = random(14 + k) < .24 ? "bronze" : random(18 + k) < .55 ? "patina" : "pale";
            addPolygon(pen.at(ink), px, py, 4 + Math.floor(random(22 + k) * 2), random(26 + k) * PI2, (i) => r * (.74 + .44 * random(30 + 5 * k + i)));
        }
    },
}, {
    gap: 660, seed: 1661, reach: 140,
    place(pen, x, y, random) {
        if (random(0) > .42 || !pen.free(x, y, 110)) return;
        const a = random(1) * PI2, cos = Math.cos(a), sin = Math.sin(a), len = 54 + 46 * random(2), bend = (random(3) - .5) * 34;
        const pt = (u: number, v: number): [number, number] => [x + u * cos - v * sin, y + u * sin + v * cos];
        addCurve(pen.at("sheath"), [pt(-len * .5, 0), pt(0, bend), pt(len * .45, bend * .3)]);
        // Exposed bare copper tip
        const end = pt(len * .45, bend * .3), tip = pt(len * .76, bend * .1);
        addLine(pen.at("wire"), [end, tip]);
        addLine(pen.at("wire"), [end, pt(len * .68, bend * .3 + 12)]);
    },
});

const basinShelf = (x: number, y: number): number => cloud(x, y, 1080, 1671) + .4 * cloud(x, y, 380, 1672);
/** Dark thunder rock: fine forked fractures, flat lightning scorch rings and basalt chips. */
const stormbasinLitter = litter({
    char: { color: "#4a5a73" }, ash: { color: "#566782" },
    crack: { color: "#47566f", line: 6 }, fine: { color: "#4e5e78", line: 4 },
    dark: { color: "#51617c" }, light: { color: "#6a7c99" },
}, {
    gap: 580, seed: 1681, reach: 200,
    place(pen, x, y, random) {
        if (random(0) > .5 + .45 * noise(x, y, 1300, 1682) || !pen.free(x, y, 160)) return;
        const a = random(1) * PI2, step = 38 + 24 * random(2);
        let px = x - 1.5 * step * Math.cos(a), py = y - 1.5 * step * Math.sin(a);
        pen.at("crack").moveTo(px, py);
        for (let i = 0; i < 4; i++) {
            const dir = a + (random(3 + i) - .5) * 1.3;
            pen.at("crack").lineTo(px += step * Math.cos(dir), py += step * Math.sin(dir));
            if (i < 3 && random(8 + i) < .55) {
                const fork = dir + (random(12 + i) < .5 ? -1 : 1) * (.65 + .45 * random(16 + i)), len = 28 + 38 * random(20 + i);
                addLine(pen.at("fine"), [[px, py], [px + len * .55 * Math.cos(fork), py + len * .55 * Math.sin(fork)], [px + len * Math.cos(fork + .25), py + len * Math.sin(fork + .25)]]);
            }
        }
    },
}, {
    gap: 820, seed: 1691, reach: 150,
    place(pen, x, y, random) {
        if (random(0) > .42 || !pen.free(x, y, 120)) return;
        const r = 30 + 24 * random(1), turn = random(2) * PI2;
        addPebble(pen.at("char"), x, y, r, (i) => random(3 + i));
        addPebble(pen.at("ash"), x + r * .18 * Math.cos(turn), y + r * .18 * Math.sin(turn), r * .34, (i) => random(12 + i));
        for (let k = 0; k < 5; k++) {
            const a = turn + (k + .65 * random(20 + k)) * PI2 / 5, len = r * (1.25 + .95 * random(24 + k));
            const mid = a + (random(28 + k) - .5) * .4;
            addSplinter(pen.at("char"), [[x + r * .4 * Math.cos(a), y + r * .4 * Math.sin(a)], [x + len * .58 * Math.cos(mid), y + len * .58 * Math.sin(mid)], [x + len * Math.cos(a), y + len * Math.sin(a)]], (t) => 5.5 * (1 - .88 * t));
        }
    },
}, {
    gap: 320, seed: 1701, reach: 60,
    place(pen, x, y, random) {
        if (random(0) > .42 || !pen.free(x, y, 28)) return;
        addPolygon(pen.at(random(1) < .55 ? "dark" : "light"), x, y, 5, random(2) * PI2, 7 + 12 * random(3));
    },
});

/** Highland rainwater / capacitor cooling basin pool. */
const STORM_POOL: WaterLook = {
    name: { en: "Basin Pool", zh: "蓄水池" }, map: "#47789e",
    damp: "#4d5e72", foam: "#7ea5ba", base: "#3d6a87",
    tones: [{ color: "#487795", shape: (area) => contour(area, 50, (x, y) => Math.sin((x * .4 + y) * .011 + noise(x, y, 580, 1705) * 3.1) - .1) }],
    surface: litter({ ripple: { color: "#5f8fab", line: 7 } }, {
        gap: 340, seed: 1708, reach: 90,
        place(pen, x, y, random) {
            if (random(0) > .52 || !pen.free(x, y, 75)) return;
            const half = 26 + 34 * random(1);
            addLine(pen.at("ripple"), [[x - half, y], [x + half, y]]);
        },
    }),
};

// Frozen Sea

const packSnow = (x: number, y: number): number => cloud(x, y, 1080, 1711) + .35 * cloud(x, y, 380, 1712) - .34;
const packFloes = (test: (random: (n: number) => number) => boolean) => (area: WorldRect): Path2D => {
    const path = new Path2D();
    honeycomb(area, 540, 440, .82, 1715, (corners, random) => {
        if (!test(random)) return;
        addLine(path, corners);
        path.closePath();
    });
    return path;
};
const packSeams = (area: WorldRect): Path2D => {
    const path = new Path2D();
    honeycomb(area, 540, 440, .82, 1715, (corners, random) => {
        for (let k = 0; k < 3; k++) {
            if (random(3 + k) < .3) continue;
            addLine(path, [corners[k], corners[k + 1]]);
        }
    });
    return path;
};
/** Pack ice: pressure cracks, thin snow crumbs and old NE convoy ruts. */
const packiceLitter = litter({
    crack: { color: "#93b4c8", line: 7 }, fine: { color: "#a1c0d3", line: 4 },
    rut: { color: "#a6c1d3", line: 7 }, snow: { color: "#e3eff7" }, chip: { color: "#b0cadb" },
}, {
    gap: 640, seed: 1721, reach: 240,
    place(pen, x, y, random) {
        if (packSnow(x, y) > .08 || random(0) > .48 || !pen.free(x, y, 180)) return;
        const a = random(1) * PI2, step = 44 + 26 * random(2);
        let px = x - 1.5 * step * Math.cos(a), py = y - 1.5 * step * Math.sin(a);
        pen.at("crack").moveTo(px, py);
        for (let i = 0; i < 4; i++) {
            const dir = a + (random(3 + i) - .5) * 1.15;
            pen.at("crack").lineTo(px += step * Math.cos(dir), py += step * Math.sin(dir));
            if (i < 3 && random(9 + i) < .5) {
                const side = dir + (random(13 + i) < .5 ? -1 : 1) * (.7 + .4 * random(17 + i)), len = 34 + 42 * random(21 + i);
                addLine(pen.at("fine"), [[px, py], [px + len * Math.cos(side), py + len * Math.sin(side)]]);
            }
        }
    },
}, {
    gap: 920, seed: 1731, reach: 200,
    place(pen, x, y, random) {
        if (random(0) > .4 || !pen.free(x, y, 160)) return;
        // Faint paired convoy track ruts heading NE
        const a = -.68 + (random(1) - .5) * .45, cos = Math.cos(a), sin = Math.sin(a), half = 68 + 62 * random(2), sep = 26;
        for (const side of [-sep, sep]) {
            const pt = (u: number): [number, number] => [x + u * cos - side * sin, y + u * sin + side * cos];
            addCurve(pen.at("rut"), [pt(-half), pt(0), pt(half)]);
        }
    },
}, {
    gap: 280, seed: 1741, reach: 44,
    place(pen, x, y, random) {
        const r = 7 + 12 * random(1) ** 1.7;
        if (random(0) > .4 || !pen.free(x, y, r + 8)) return;
        addPebble(pen.at(random(2) < .6 ? "snow" : "chip"), x, y, r, (i) => random(3 + i));
    },
});

const wreckSlush = (x: number, y: number): number => cloud(x, y, 1020, 1751) + .35 * cloud(x, y, 360, 1752) - .08;
const wreckFrost = (x: number, y: number): number => cloud(x, y, 860, 1755) + .4 * cloud(x, y, 290, 1756) - .42;
/** Frost-iron beach: muted rust stains and frozen broken hull plate shards. */
const wreckbayLitter = litter({
    rust: { color: "#887a71" }, rustPale: { color: "#93857c" },
    plate: { color: "#738691" }, edge: { color: "#5e707b" }, rime: { color: "#b6c8d2" },
    bolt: { color: "#5a6b75" },
}, {
    gap: 540, seed: 1761, reach: 150,
    place(pen, x, y, random) {
        if (random(0) > .48 || !pen.free(x, y, 110)) return;
        const a = random(1) * PI2, r = 20 + 26 * random(2);
        addPolygon(pen.at("rust"), x, y, 6, a, (i) => r * (i % 2 ? .55 + .35 * random(3 + i) : 1.05 + .45 * random(3 + i)));
        for (let k = 0; k < 2; k++) {
            const da = a + (k ? 2.4 : .4) + (random(12 + k) - .5) * .8, d = r * (.85 + .6 * random(15 + k));
            const px = x + d * Math.cos(da), py = y + d * Math.sin(da), sr = 9 + 13 * random(18 + k);
            if (pen.free(px, py, sr + 8)) addPolygon(pen.at("rustPale"), px, py, 5, da, (i) => sr * (.65 + .55 * random(22 + 5 * k + i)));
        }
    },
}, {
    gap: 520, seed: 1771, reach: 120,
    place(pen, x, y, random) {
        if (random(0) > .46 || !pen.free(x, y, 90)) return;
        const a = random(1) * PI2, cos = Math.cos(a), sin = Math.sin(a), hw = 24 + 28 * random(2), hh = 15 + 18 * random(3);
        const pt = (u: number, v: number): [number, number] => [x + u * cos - v * sin, y + u * sin + v * cos];
        const notch = hw * (.2 + .5 * random(4));
        const pts: [number, number][] = [pt(-hw, -hh), pt(hw - notch * .4, -hh), pt(hw, -hh * .2), pt(hw - notch, hh), pt(-hw + hw * .15, hh)];
        addLine(pen.at("plate"), pts);
        pen.at("plate").closePath();
        // Thin frost lip on one side and two rivets
        addLine(pen.at("rime"), [pt(-hw, -hh), pt(hw - notch * .4, -hh), pt(hw - notch * .45, -hh + 6), pt(-hw + 4, -hh + 6)]);
        pen.at("rime").closePath();
        addEllipse(pen.at("edge"), ...pt(-hw * .6, -hh * .45), 4, 4);
        addEllipse(pen.at("edge"), ...pt(-hw * .6, hh * .45), 4, 4);
    },
}, {
    gap: 290, seed: 1781, reach: 40,
    place(pen, x, y, random) {
        if (random(0) > .34 || !pen.free(x, y, 22)) return;
        addPolygon(pen.at("bolt"), x, y, 6, random(1) * PI2, 7 + 5 * random(2));
    },
});

const abyssFlow = (x: number, y: number): number => Math.sin((x * .42 + y * .88) * .0052 + noise(x, y, 920, 1791) * 2.8);
const abyssGlaze = (x: number, y: number): number => cloud(x, y, 960, 1793) + .35 * cloud(x, y, 360, 1794) - .32;
/** Deep shelf ice: dark sub-ice tension cracks and clusters of trapped air bubbles. */
const abyssshelfLitter = litter({
    deepCrack: { color: "#4b667c", line: 7 }, shear: { color: "#537087", line: 4 },
    bubble: { color: "#7393ac" }, rim: { color: "#86a7c0", line: 4 }, dot: { color: "#98b8cf" },
}, {
    gap: 680, seed: 1801, reach: 240,
    place(pen, x, y, random) {
        if (random(0) > .48 || !pen.free(x, y, 180)) return;
        const a = -.35 + (random(1) - .5) * .9, step = 48 + 30 * random(2);
        let px = x - 1.5 * step * Math.cos(a), py = y - 1.5 * step * Math.sin(a);
        pen.at("deepCrack").moveTo(px, py);
        for (let i = 0; i < 4; i++) {
            const dir = a + (random(3 + i) - .5) * .7;
            pen.at("deepCrack").lineTo(px += step * Math.cos(dir), py += step * Math.sin(dir));
            if (i === 1 && random(10) < .55) {
                const side = dir + (random(11) < .5 ? -1 : 1) * .8, len = 46 + 44 * random(12);
                addLine(pen.at("shear"), [[px, py], [px + len * Math.cos(side), py + len * Math.sin(side)]]);
            }
        }
    },
}, {
    gap: 460, seed: 1811, reach: 100,
    place(pen, x, y, random) {
        if (random(0) > .56 || !pen.free(x, y, 80)) return;
        // Flat trapped air-bubble pockets frozen beneath the shelf
        for (let k = 0, n = 3 + Math.floor(random(1) * 4); k < n; k++) {
            const a = random(2 + k) * PI2, d = k ? 16 + 44 * random(10 + k) : 0, r = (k ? 5 : 10) + 11 * random(18 + k) ** 1.6;
            const px = x + d * Math.cos(a), py = y + d * Math.sin(a);
            if (!pen.free(px, py, r + 10)) continue;
            addEllipse(pen.at("bubble"), px, py, r, r * .88, a);
            if (r > 9) {
                addEllipse(pen.at("rim"), px, py, r, r * .88, a);
                addEllipse(pen.at("dot"), px - r * .28, py - r * .26, r * .24, r * .24);
            }
        }
    },
});

/** Dark Arctic ice sea: deep cold ocean water with broken shelf edges and drifting floes. */
const ICE_SEA: WaterLook = {
    name: { en: "Ice Sea", zh: "冰海" }, map: "#255477",
    damp: "#a5c0d1", foam: "#4a7694", base: "#1d3f58",
    tones: [
        { color: "#244c68", shape: (area) => contour(area, 50, (x, y) => Math.sin((x * .48 + y) * .0092 + noise(x, y, 660, 1821) * 3.2) - .12) },
        { color: "#17344a", shape: (area) => contour(area, 50, (x, y) => Math.sin((x * .48 + y) * .0092 + noise(x, y, 660, 1821) * 3.2) + .58) },
    ],
    surface: litter({ rim: { color: "#85a8be" }, floe: { color: "#b4cfe0" }, split: { color: "#1d3f58", line: 10 } }, {
        gap: 660, seed: 1831, reach: 175,
        place(pen, x, y, random) {
            const r = 56 + 78 * random(1) ** 1.4, turn = random(2) * PI2;
            if (random(0) > .5 || !pen.free(x, y, r + 105)) return;
            addPolygon(pen.at("rim"), x, y, 7, turn, (i) => (r + 10) * (.62 + .62 * random(4 + i)));
            addPolygon(pen.at("floe"), x, y, 7, turn, (i) => r * (.62 + .62 * random(4 + i)));
            if (r > 72) {
                pen.at("split").moveTo(x - 1.25 * r * Math.cos(turn), y - 1.25 * r * Math.sin(turn));
                pen.at("split").lineTo(x + .15 * r * Math.sin(turn), y - .15 * r * Math.cos(turn));
                pen.at("split").lineTo(x + 1.25 * r * Math.cos(turn + .45), y + 1.25 * r * Math.sin(turn + .45));
            }
        },
    }),
    edge: {
        gap: 112, reach: 340, inks: { crack: { color: "#68889e", line: 7 }, tooth: { color: "#a5c0d1" } },
        place(at, { x, y, nx, ny }, random) {
            const spot = (out: number, along: number): [number, number] => [x + nx * out - ny * along, y + ny * out + nx * along];
            const wide = 28 + 48 * random(0) ** 1.4, deep = 14 + 68 * random(1) ** 2, path = at("tooth");
            if (random(9) < .68) {
                path.moveTo(...spot(18, -wide));
                path.lineTo(...spot(-deep * (.45 + .55 * random(2)), -wide * (.22 + .45 * random(7))));
                path.lineTo(...spot(-deep, wide * (.15 + .45 * random(3))));
                path.lineTo(...spot(18, wide));
                path.closePath();
            }
            if (random(4) > .3) return;
            const length = 90 + 150 * random(5), lean = (random(6) - .5) * .8;
            at("crack").moveTo(...spot(26, 0));
            for (let i = 1; i <= 3; i++) at("crack").lineTo(...spot(26 + length * i / 3, length * i / 3 * lean + (random(6 + i) - .5) * 40));
        },
    },
};

// First Forge

const ashDrift = (x: number, y: number): number => cloud(x, y, 1140, 1841) + .38 * cloud(x, y, 390, 1842);
/** Ash Kiln: flat drifted ash mounds, muted charred brick shards and sunken old mold impressions. */
const ashkilnLitter = litter({
    moldRim: { color: "#605751" }, moldPit: { color: "#6c635c" }, moldDust: { color: "#887e77" },
    ashDark: { color: "#736a64" }, ashLight: { color: "#847a73" },
    brickDark: { color: "#5c4d46" }, brickWarm: { color: "#6f5b51" }, fleck: { color: "#544b46" },
}, {
    gap: 1080, seed: 1845, reach: 170,
    place(pen, x, y, random) {
        if (random(0) > .42 || !pen.free(x, y, 130)) return;
        // Sunken old tank-chassis / part mold impression stamped flat into the kiln floor
        const a = Math.floor(random(1) * 4) * Math.PI / 4 + (random(2) - .5) * .25;
        const cos = Math.cos(a), sin = Math.sin(a), hw = 54 + 28 * random(3), hh = 40 + 22 * random(4);
        const pt = (u: number, v: number): [number, number] => [x + u * cos - v * sin, y + u * sin + v * cos];
        const box = (ink: "moldRim" | "moldPit" | "moldDust", l: number, t: number, r: number, b: number) => {
            addLine(pen.at(ink), [pt(l, t), pt(r, t), pt(r, b), pt(l, b)]);
            pen.at(ink).closePath();
        };
        box("moldRim", -hw - 10, -hh - 10, hw + 10, hh + 10);
        box("moldPit", -hw, -hh, hw, hh);
        // Dust ridge on one edge and geometric core cavity inside
        box("moldDust", -hw + 4, -hh + 4, hw - 4, -hh + 14);
        if (random(5) < .55) addEllipse(pen.at("moldRim"), x, y + 3, hh * .52, hh * .52);
        else addPolygon(pen.at("moldRim"), x, y + 3, 6, a, hh * .58);
    },
}, {
    gap: 580, seed: 1851, reach: 130,
    place(pen, x, y, random) {
        if (random(0) > .46 + .32 * noise(x, y, 1200, 1852) || !pen.free(x, y, 100)) return;
        // Soft flat drifted ash mound (low-contrast dual lobe, no dark halo)
        const r = 28 + 26 * random(1), turn = random(2) * PI2;
        addPebble(pen.at("ashLight"), x, y, r, (i) => random(3 + i));
        addPebble(pen.at("ashDark"), x + r * .36 * Math.cos(turn), y + r * .36 * Math.sin(turn), r * .58, (i) => random(12 + i));
    },
}, {
    gap: 370, seed: 1857, reach: 80,
    place(pen, x, y, random) {
        if (random(0) > .46 + .4 * noise(x, y, 1100, 1858)) return;
        for (let k = 0, n = 1 + Math.floor(random(1) * 3); k < n; k++) {
            const a = random(2 + k) * PI2, d = k ? 26 + 34 * random(6 + k) : 0;
            const px = x + d * Math.cos(a), py = y + d * Math.sin(a);
            if (!pen.free(px, py, 28)) continue;
            const hw = 10 + 11 * random(10 + k), hh = 6 + 6 * random(14 + k), b = random(18 + k) * PI2;
            const cos = Math.cos(b), sin = Math.sin(b);
            const ink = random(22 + k) < .35 ? "brickWarm" : random(26 + k) < .65 ? "brickDark" : "fleck";
            addLine(pen.at(ink), [
                [px - hw * cos + hh * sin, py - hw * sin - hh * cos],
                [px + hw * cos + hh * sin, py + hw * sin - hh * cos],
                [px + hw * .8 * cos - hh * sin, py + hw * .8 * sin + hh * cos],
                [px - hw * cos - hh * .9 * sin, py - hw * sin + hh * .9 * cos],
            ]);
            pen.at(ink).closePath();
        }
    },
});

const slagWave = (x: number, y: number): number => Math.sin((x * .44 + y * .82) * .0058 + noise(x, y, 860, 1861) * 2.9);
/** Slagway: cooled solidified ropy slag arcs and sparse dark iron filings (matte, never bright orange). */
const slagwayLitter = litter({
    ridgeDark: { color: "#6c4a3b", line: 9 }, ridgeLight: { color: "#916957", line: 6 },
    iron: { color: "#4a3b37" }, oxide: { color: "#614a41" }, chip: { color: "#967766" },
}, {
    gap: 580, seed: 1865, reach: 210,
    place(pen, x, y, random) {
        if (random(0) > .5 + .38 * noise(x, y, 1300, 1866) || !pen.free(x, y, 170)) return;
        // Cooled pahoehoe-style solidified slag ropes curving along flow direction
        const a = .95 + (random(1) - .5) * .8, cos = Math.cos(a), sin = Math.sin(a);
        const n = 2 + Math.floor(random(2) * 2), span = 72 + 54 * random(3);
        for (let k = 0; k < n; k++) {
            const off = (k - (n - 1) / 2) * 32, bow = 26 + 16 * random(5 + k);
            const pt = (u: number, v: number): [number, number] => [x + (off + u) * cos - v * sin, y + (off + u) * sin + v * cos];
            addCurve(pen.at(k % 2 ? "ridgeLight" : "ridgeDark"), [pt(0, -span), pt(bow, 0), pt(0, span)]);
        }
    },
}, {
    gap: 310, seed: 1871, reach: 70,
    place(pen, x, y, random) {
        if (random(0) > .52 + .35 * noise(x, y, 1050, 1872)) return;
        for (let k = 0, n = 1 + Math.floor(random(1) * 3); k < n; k++) {
            const a = random(2 + k) * PI2, d = k ? 22 + 30 * random(6 + k) : 0;
            const px = x + d * Math.cos(a), py = y + d * Math.sin(a), r = 6 + 11 * random(10 + k);
            if (!pen.free(px, py, r + 8)) continue;
            const ink = random(14 + k) < .5 ? "iron" : random(18 + k) < .82 ? "oxide" : "chip";
            addPolygon(pen.at(ink), px, py, 3 + (k % 2), random(22 + k) * PI2, (i) => r * (i % 2 ? .52 + .25 * random(26 + 4 * k + i) : 1 + .3 * random(26 + 4 * k + i)));
        }
    },
});

// Core Ring concentric firebrick masonry centered on First Forge's Boss core (48, 46) -> (0, -1000)
const CORE_CX = 0, CORE_CY = -1000, CORE_DR = 175, CORE_ARC = 320;
function coreBricks(area: WorldRect, visit: (r0: number, r1: number, a0: number, a1: number, mx: number, my: number, random: Random) => void): void {
    const pad = 40, l = area.l - pad, t = area.t - pad, r = area.r + pad, b = area.b + pad;
    const nearX = Math.max(l, Math.min(r, CORE_CX)), nearY = Math.max(t, Math.min(b, CORE_CY));
    const farX = Math.abs(l - CORE_CX) > Math.abs(r - CORE_CX) ? l : r;
    const farY = Math.abs(t - CORE_CY) > Math.abs(b - CORE_CY) ? t : b;
    const minR = Math.hypot(nearX - CORE_CX, nearY - CORE_CY), maxR = Math.hypot(farX - CORE_CX, farY - CORE_CY);
    const midA = Math.atan2((t + b) * .5 - CORE_CY, (l + r) * .5 - CORE_CX);
    const boxR = Math.hypot(r - l, b - t) * .5 + CORE_DR;
    const rStart = Math.max(2, Math.floor(minR / CORE_DR)), rEnd = Math.ceil(maxR / CORE_DR);
    for (let ring = rStart; ring <= rEnd; ring++) {
        const r0 = ring * CORE_DR, r1 = r0 + CORE_DR, rMid = r0 + CORE_DR * .5;
        const n = Math.max(12, Math.round(PI2 * rMid / CORE_ARC)), step = PI2 / n, shift = (ring & 1) ? step * .5 : 0;
        const full = minR < 240;
        const span = full ? Math.PI : Math.min(Math.PI, Math.asin(Math.min(1, boxR / Math.max(1, r0))) + step * 1.4);
        const k0 = full ? 0 : Math.floor((midA - span - shift) / step);
        const k1 = full ? n - 1 : Math.ceil((midA + span - shift) / step);
        for (let k = k0; k <= k1; k++) {
            const idx = ((k % n) + n) % n;
            const a0 = k * step + shift, a1 = a0 + step, am = (a0 + a1) * .5;
            const mx = CORE_CX + rMid * Math.cos(am), my = CORE_CY + rMid * Math.sin(am);
            if (mx < l - CORE_ARC || mx > r + CORE_ARC || my < t - CORE_ARC || my > b + CORE_ARC) continue;
            visit(r0, r1, a0, a1, mx, my, (s) => hash(idx, ring, 1880 + s));
        }
    }
}
const coreBrickFill = (test: (random: Random) => boolean) => (area: WorldRect): Path2D => {
    const path = new Path2D();
    coreBricks(area, (r0, r1, a0, a1, _mx, _my, random) => {
        if (!test(random)) return;
        path.moveTo(CORE_CX + r1 * Math.cos(a0), CORE_CY + r1 * Math.sin(a0));
        path.arc(CORE_CX, CORE_CY, r1, a0, a1);
        path.arc(CORE_CX, CORE_CY, r0, a1, a0, true);
        path.closePath();
    });
    return path;
};
const coreBrickJoints = (scorched: boolean) => (area: WorldRect): Path2D => {
    const path = new Path2D();
    coreBricks(area, (r0, r1, a0, a1, mx, my, random) => {
        const hot = noise(mx, my, 820, 1891) + .45 * noise(mx, my, 310, 1892) > .24;
        if (scorched ? !hot || random(4) < .2 : hot) return;
        path.moveTo(CORE_CX + r0 * Math.cos(a0), CORE_CY + r0 * Math.sin(a0));
        path.arc(CORE_CX, CORE_CY, r0, a0, a1);
        path.moveTo(CORE_CX + r0 * Math.cos(a0), CORE_CY + r0 * Math.sin(a0));
        path.lineTo(CORE_CX + r1 * Math.cos(a0), CORE_CY + r1 * Math.sin(a0));
    });
    return path;
};
const coreSoot = (x: number, y: number): number => cloud(x, y, 1050, 1895) + .4 * cloud(x, y, 360, 1896) - .28;
/** Core Ring: sparse charred firebrick crumbs, soot flecks and cooled bronze rivets. */
const coreringLitter = litter({
    soot: { color: "#867054" }, chip: { color: "#8e7657" }, pale: { color: "#b69b75" }, rivet: { color: "#6e5a44" },
}, {
    gap: 580, seed: 1901, reach: 70,
    place(pen, x, y, random) {
        if (random(0) > .38 || !pen.free(x, y, 55)) return;
        const r = 10 + 13 * random(1);
        addPolygon(pen.at("soot"), x, y, 5, random(2) * PI2, (i) => r * (.68 + .52 * random(3 + i)));
    },
}, {
    gap: 360, seed: 1907, reach: 60,
    place(pen, x, y, random) {
        if (random(0) > .42 || !pen.free(x, y, 26)) return;
        if (random(1) < .28) addEllipse(pen.at("rivet"), x, y, 7, 7);
        else addPolygon(pen.at(random(2) < .55 ? "chip" : "pale"), x, y, 4, random(3) * PI2, 7 + 9 * random(4));
    },
});

/**
 * First Forge molten crucible pool: yellow-leaning amber-gold with a crisp dark charred curb and drifting slag rafts,
 * separating cleanly from red warning rings (#f14e54) and fiery orange mob slag trails (#d9602b).
 */
const MOLTEN_POOL: WaterLook = {
    name: { en: "Molten Pool", zh: "熔池" }, map: "#e8a22e",
    damp: "#3a2e2a", foam: "#5b3a2c", base: "#e39a28",
    tones: [
        { color: "#f2ba40", shape: (area) => contour(area, 50, (x, y) => Math.sin((x * .38 + y) * .0096 + noise(x, y, 600, 1911) * 3.6) - .08) },
        { color: "#fae074", shape: (area) => contour(area, 50, (x, y) => Math.sin((x * .38 + y) * .0096 + noise(x, y, 600, 1911) * 3.6) - .72) },
    ],
    surface: litter({ rim: { color: "#b66d1f" }, crust: { color: "#4e372f" }, scab: { color: "#68483c" } }, {
        gap: 310, seed: 1915, reach: 130,
        place(pen, x, y, random) {
            const r = 24 + 40 * random(1) ** 1.6, turn = random(2) * PI2;
            if (random(0) > .56 || !pen.free(x, y, r + 42)) return;
            addPolygon(pen.at("rim"), x, y, 7, turn, (i) => 11 + r * (.74 + .48 * random(4 + i)));
            addPolygon(pen.at("crust"), x, y, 7, turn, (i) => r * (.74 + .48 * random(4 + i)));
            addPolygon(pen.at("scab"), x - r * .1, y, 5, turn + 1, (i) => r * .44 * (.74 + .48 * random(12 + i)));
        },
    }),
    edge: {
        gap: 92, reach: 300, inks: { rim: { color: "#b66d1f" }, curb: { color: "#342824" }, crust: { color: "#553b31" }, crack: { color: "#322723" } },
        place(at, { x, y, nx, ny }, random) {
            const spot = (out: number, along: number): [number, number] => [x + nx * out - ny * along, y + ny * out + nx * along];
            // Heavy dark slag-curb chunks overhanging the molten metal so the impassable rim is unmistakable
            const wide = 56 + 24 * random(0), deep = 24 + 58 * random(1) ** 1.7, lean = 26 * (random(2) - .5);
            const plate = (more: number): [number, number][] => [
                spot(12, -wide - more),
                spot(-deep * .58 - more, -wide * .84 - more),
                spot(-deep - more, -wide * .26 + lean),
                spot(-deep * .82 - more, wide * .52 + lean + more),
                spot(12, wide + more),
            ];
            for (const [ink, points] of [["rim", plate(10)], ["curb", plate(0)]] as const) {
                addLine(at(ink), points);
                at(ink).closePath();
            }
            if (random(3) < .52) addPolygon(at("crust"), ...spot(-deep * .42, lean * .45), 5, random(4) * PI2, (i) => wide * .28 * (.7 + .55 * random(5 + i)));
            if (random(10) > .28) return;
            // Cooled dark heat-stress cracks into the stone bank (no bright red glow to confuse with warnings)
            const long = 85 + 135 * random(11);
            const points = [spot(6, 0), spot(long * .38, 28 * (random(12) - .5)), spot(long * .72, 60 * (random(13) - .5)), spot(long, 80 * (random(14) - .5))];
            addSplinter(at("crack"), points, (t) => 13 * (1 - .82 * t));
        },
    },
};

// Anthill & Pyramid

const nestSoilDrift = (x: number, y: number): number => cloud(x, y, 1020, 2001) + .38 * cloud(x, y, 360, 2002);
/** Packed subterranean ant-dug earth: restrained digging arcs, small clay clods and tiny buried rootlets. */
const nestsoilLitter = litter({
    dig: { color: "#b18156", line: 7 }, clod: { color: "#b5865b" }, silt: { color: "#d4a87e" }, root: { color: "#9c7049", line: 5 },
}, {
    gap: 540, seed: 2005, reach: 130,
    place(pen, x, y, random) {
        if (random(0) > .46 || !pen.free(x, y, 95)) return;
        const a = random(1) * PI2, cos = Math.cos(a), sin = Math.sin(a), span = 34 + 34 * random(2);
        for (let k = 0; k < 2; k++) {
            const off = (k - .5) * 24, bow = 14 + 10 * random(4 + k);
            const pt = (u: number, v: number): [number, number] => [x + (off + u) * cos - v * sin, y + (off + u) * sin + v * cos];
            addCurve(pen.at("dig"), [pt(0, -span), pt(bow, 0), pt(0, span)]);
        }
    },
}, {
    gap: 310, seed: 2011, reach: 65,
    place(pen, x, y, random) {
        if (random(0) > .44 + .32 * noise(x, y, 1100, 2012)) return;
        for (let k = 0, n = 1 + Math.floor(random(1) * 3); k < n; k++) {
            const a = random(2 + k) * PI2, d = k ? 18 + 26 * random(6 + k) : 0, r = 6 + 10 * random(10 + k);
            const px = x + d * Math.cos(a), py = y + d * Math.sin(a);
            if (pen.free(px, py, r + 8)) addPebble(pen.at(random(14 + k) < .58 ? "clod" : "silt"), px, py, r, (i) => random(18 + 6 * k + i));
        }
    },
}, {
    gap: 820, seed: 2019, reach: 100,
    place(pen, x, y, random) {
        if (random(0) > .34 || !pen.free(x, y, 80)) return;
        const a = random(1) * PI2, len = 38 + 38 * random(2), cos = Math.cos(a), sin = Math.sin(a);
        const pt = (u: number, v: number): [number, number] => [x + u * cos - v * sin, y + u * sin + v * cos];
        addCurve(pen.at("root"), [pt(-len * .5, 0), pt(0, 12 * (random(3) - .5)), pt(len * .5, 6 * (random(4) - .5))]);
    },
});

const fungusDrift = (x: number, y: number): number => cloud(x, y, 980, 2031) + .4 * cloud(x, y, 340, 2032);
/** Damp mycelium chamber floor: delicate pale threads, tiny button-fungus spots and chewed leaf crumbs. */
const fungusLitter = litter({
    thread: { color: "#93b99d", line: 5 }, mulch: { color: "#678c71" }, cap: { color: "#9fc1a7" }, rim: { color: "#5f8469", line: 4 },
}, {
    gap: 520, seed: 2035, reach: 140,
    place(pen, x, y, random) {
        if (random(0) > .48 || !pen.free(x, y, 105)) return;
        const baseA = random(1) * PI2;
        for (let k = 0; k < 3; k++) {
            const a = baseA + k * 2.1 + (random(2 + k) - .5) * .6, len = 36 + 44 * random(6 + k);
            const mid = a + (random(10 + k) - .5) * .5;
            addCurve(pen.at("thread"), [[x, y], [x + len * .52 * Math.cos(mid), y + len * .52 * Math.sin(mid)], [x + len * Math.cos(a), y + len * Math.sin(a)]]);
        }
    },
}, {
    gap: 360, seed: 2045, reach: 75,
    place(pen, x, y, random) {
        if (random(0) > .46 || !pen.free(x, y, 52)) return;
        if (random(1) < .55) {
            for (let k = 0, n = 2 + Math.floor(random(2) * 2); k < n; k++) {
                const a = random(3 + k) * PI2, d = k ? 16 + 22 * random(7 + k) : 0, r = 6 + 7 * random(11 + k);
                const px = x + d * Math.cos(a), py = y + d * Math.sin(a);
                if (!pen.free(px, py, r + 8)) continue;
                addEllipse(pen.at("cap"), px, py, r, r);
                addEllipse(pen.at("rim"), px, py, r, r);
            }
        } else {
            for (let k = 0; k < 2; k++) {
                const px = x + (random(15 + k) - .5) * 44, py = y + (random(18 + k) - .5) * 44;
                if (pen.free(px, py, 16)) addPolygon(pen.at("mulch"), px, py, 3, random(21 + k) * PI2, 8 + 7 * random(24 + k));
            }
        }
    },
});

const royalWaxDrift = (x: number, y: number): number => cloud(x, y, 1040, 2061) + .35 * cloud(x, y, 370, 2062);
const royalCellSeams = (area: WorldRect): Path2D => {
    const path = new Path2D();
    honeycomb(area, 300, 255, .2, 2065, (corners, random) => {
        for (let k = 0; k < 3; k++) {
            if (random(k) < .46) continue;
            addLine(path, [corners[k], corners[k + 1]]);
        }
    });
    return path;
};
/** Royal chamber floor: clean amber-wax surface with very restrained resin droplets and subtle troweling arcs. */
const royalLitter = litter({
    amber: { color: "#be923f" }, wax: { color: "#e0bb6c" }, mark: { color: "#c29847", line: 6 },
}, {
    gap: 440, seed: 2071, reach: 75,
    place(pen, x, y, random) {
        if (random(0) > .38 || !pen.free(x, y, 48)) return;
        const a = random(1) * PI2;
        if (random(2) < .65) {
            const rx = 8 + 9 * random(3), ry = rx * (.68 + .24 * random(4));
            addEllipse(pen.at(random(5) < .55 ? "amber" : "wax"), x, y, rx, ry, a);
        } else {
            const half = 24 + 26 * random(6), cos = Math.cos(a), sin = Math.sin(a);
            addCurve(pen.at("mark"), [[x - half * cos, y - half * sin], [x - 10 * sin, y + 10 * cos], [x + half * cos, y + half * sin]]);
        }
    },
});

const TOMB_SLABS = laidSlabs(125, 2101);
/** Dressed sandstone tombway floor: faint windblown sand grit and sparse weathered stone chisel bars. */
const tombwayLitter = litter({
    sand: { color: "#d5be90" }, grit: { color: "#b69b6a" }, glyph: { color: "#b39766", line: 5 },
}, {
    gap: 420, seed: 2105, reach: 60,
    place(pen, x, y, random) {
        if (random(0) > .38) return;
        for (let k = 0, n = 1 + Math.floor(random(1) * 3); k < n; k++) {
            const px = x + (random(2 + k) - .5) * 68, py = y + (random(6 + k) - .5) * 68, r = 5 + 7 * random(10 + k);
            if (pen.free(px, py, r + 8)) addPebble(pen.at(random(14 + k) < .55 ? "sand" : "grit"), px, py, r, (i) => random(18 + 5 * k + i));
        }
    },
}, {
    gap: 960, seed: 2115, reach: 70,
    place(pen, x, y, random) {
        if (random(0) > .36 || !pen.free(x, y, 54)) return;
        const vert = random(1) < .5;
        for (let k = -1; k <= 1; k++) {
            const len = k === 0 ? 28 : 18;
            if (vert) addLine(pen.at("glyph"), [[x + k * 14, y - len], [x + k * 14, y + len]]);
            else addLine(pen.at("glyph"), [[x - len, y + k * 14], [x + len, y + k * 14]]);
        }
    },
});

const SANCTUM_TILES = tiles(250, 2141);
/** Deep sanctum temple floor: clean dark granite flagstones with minimal stone flecks and muted bronze dots. */
const sanctumLitter = litter({
    dark: { color: "#806c56" }, light: { color: "#9c876f" }, inlay: { color: "#a48b58" },
}, {
    gap: 460, seed: 2145, reach: 48,
    place(pen, x, y, random) {
        if (random(0) > .34 || !pen.free(x, y, 28)) return;
        if (random(1) < .18) addPolygon(pen.at("inlay"), x, y, 4, 0, 8);
        else addPolygon(pen.at(random(2) < .55 ? "dark" : "light"), x, y, 4, random(3) * PI2, 6 + 8 * random(4));
    },
});

export const GROUND: Readonly<Record<Biome, GroundLook>> = {
    nestsoil: {
        base: "#c4956a", litter: nestsoilLitter, water: LAKE, cover: "scrub",
        tones: [
            { color: "#ba8b60", shape: (area) => contour(area, 55, (x, y) => nestSoilDrift(x, y) - .14) },
            { color: "#cea075", shape: (area) => contour(area, 55, (x, y) => -nestSoilDrift(x, y) - .42) },
        ],
    },
    fungus: {
        base: "#7aa184", litter: fungusLitter, water: POOL, cover: "reeds",
        tones: [
            { color: "#70977a", shape: (area) => contour(area, 55, (x, y) => fungusDrift(x, y) - .12) },
            { color: "#86ad90", shape: (area) => contour(area, 55, (x, y) => -fungusDrift(x, y) - .4) },
        ],
    },
    royal: {
        base: "#d1a854", litter: royalLitter, water: LAKE, cover: "scrub",
        tones: [
            { color: "#c79d4b", shape: (area) => contour(area, 55, (x, y) => royalWaxDrift(x, y) - .14) },
            { color: "#dab464", shape: (area) => contour(area, 55, (x, y) => -royalWaxDrift(x, y) - .46) },
            { color: "#c09645", line: 5, shape: royalCellSeams },
        ],
    },
    tombway: {
        base: "#c7ad7c", litter: tombwayLitter, water: LAKE, cover: "debris",
        tones: [
            { color: "#bfa473", shape: some(TOMB_SLABS, ({ random }) => random(0) < .24) },
            { color: "#cfb686", shape: some(TOMB_SLABS, ({ random }) => random(0) > .84) },
            { color: "#b59a69", line: 7, shape: joints(TOMB_SLABS) },
            { color: "#ae9362", line: 5, shape: upon(TOMB_SLABS, 0, (path, { x, y, w, h, random }) => {
                if (random(2) > .07 || w * h < 6e4) return;
                path.moveTo(x + w * (.22 + .56 * random(3)), y);
                path.lineTo(x + w * (.32 + .36 * random(4)), y + h * (.42 + .2 * random(5)));
                path.lineTo(x + w * (.25 + .5 * random(6)), y + h);
            }) },
        ],
    },
    sanctum: {
        base: "#8f7a63", litter: sanctumLitter, water: LAKE, cover: "debris",
        tones: [
            { color: "#86715b", shape: some(SANCTUM_TILES, ({ random }) => random(0) < .26) },
            { color: "#98836b", shape: some(SANCTUM_TILES, ({ random }) => random(0) > .82) },
            { color: "#7c6853", line: 7, shape: joints(SANCTUM_TILES) },
            { color: "#78644f", shape: upon(SANCTUM_TILES, 24, (path, { x, y }) => addPolygon(path, x, y, 4, 0, 19)) },
        ],
    },
    ashkiln: {
        base: "#7c736d", litter: ashkilnLitter, water: MOLTEN_POOL, cover: "vents",
        tones: [
            { color: "#726963", shape: (area) => contour(area, 55, (x, y) => ashDrift(x, y) - .14) },
            { color: "#867c75", shape: (area) => contour(area, 55, (x, y) => -ashDrift(x, y) - .44) },
        ],
    },
    slagway: {
        base: "#805b4a", litter: slagwayLitter, water: MOLTEN_POOL, cover: "vents",
        tones: [
            { color: "#755141", shape: (area) => contour(area, 55, (x, y) => slagWave(x, y) - .16) },
            { color: "#8b6553", shape: (area) => contour(area, 55, (x, y) => -slagWave(x, y) - .48) },
        ],
    },
    corering: {
        base: "#a68b65", litter: coreringLitter, water: MOLTEN_POOL, cover: "vents",
        tones: [
            { color: "#9b805b", shape: coreBrickFill((r) => r(0) < .24) },
            { color: "#b0956f", shape: coreBrickFill((r) => r(0) > .82) },
            { color: "#967c58", shape: (area) => contour(area, 55, coreSoot) },
            { color: "#876f4e", line: 8, shape: coreBrickJoints(false) },
            { color: "#6b5743", line: 9, shape: coreBrickJoints(true) },
        ],
    },
    windridge: {
        base: "#8c9fb3", litter: windridgeLitter, water: STORM_POOL, cover: "cables",
        tones: [
            { color: "#8194a8", shape: (area) => contour(area, 55, (x, y) => slateDrift(x, y) - .14) },
            { color: "#97a9bc", shape: (area) => contour(area, 55, (x, y) => -slateDrift(x, y) - .42) },
        ],
    },
    copperfield: {
        base: "#6ca696", litter: copperfieldLitter, water: STORM_POOL, cover: "cables",
        tones: [
            { color: "#639a8b", shape: (area) => contour(area, 55, (x, y) => copperDrift(x, y) - .12) },
            { color: "#78b1a1", shape: (area) => contour(area, 55, (x, y) => -copperDrift(x, y) - .46) },
        ],
    },
    stormbasin: {
        base: "#5b6d8a", litter: stormbasinLitter, water: STORM_POOL, cover: "cables",
        tones: [
            { color: "#52637f", shape: (area) => contour(area, 55, (x, y) => basinShelf(x, y) - .1) },
            { color: "#657795", shape: (area) => contour(area, 55, (x, y) => -basinShelf(x, y) - .46) },
        ],
    },
    packice: {
        base: "#c7dce8", litter: packiceLitter, water: ICE_SEA, cover: "icedrift",
        tones: [
            { color: "#bcd3e1", shape: packFloes((r) => r(0) < .32) },
            { color: "#d1e3ee", shape: packFloes((r) => r(0) > .74) },
            { color: "#a9c5d7", line: 6, shape: packSeams },
            { color: "#d4e6f0", shape: (area) => contour(area, 55, packSnow) },
        ],
    },
    wreckbay: {
        base: "#8fa3ad", litter: wreckbayLitter, water: ICE_SEA, cover: "icedrift",
        tones: [
            { color: "#8498a2", shape: (area) => contour(area, 55, wreckSlush) },
            { color: "#9cb0b9", shape: (area) => contour(area, 55, wreckFrost) },
        ],
    },
    abyssshelf: {
        base: "#648199", litter: abyssshelfLitter, water: ICE_SEA, cover: "icedrift",
        tones: [
            { color: "#59758d", shape: (area) => contour(area, 55, (x, y) => abyssFlow(x, y) - .18) },
            { color: "#4f6b83", shape: (area) => contour(area, 55, (x, y) => abyssFlow(x, y) - .74) },
            { color: "#708da5", shape: (area) => contour(area, 55, abyssGlaze) },
        ],
    },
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
