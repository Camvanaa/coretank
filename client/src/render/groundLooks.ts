import type { Biome } from "../../../shared/src/layeredMap";
import { hash, noise } from "../../../shared/src/wavyOutline";
import { addBlade, addCurve, addEllipse, addLobes, addPebble, addPolygon, circle, contour, type WorldRect } from "./groundShapes";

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

/** A broad shape in another tone, cut off where its ground ends. */
export interface Tone {
    readonly color: string;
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
export type Cover = "bushes" | "scrub" | "reeds";
/** The colour that stands for a shortcut in the HUD. */
export const COVER_COLORS: Readonly<Record<Cover, string>> = { bushes: "#429658", scrub: "#a5864c", reeds: "#77873f" };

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
};

/** Random numbers for a spot that is not on a grid of `scatter`. */
export const randomAt = (x: number, y: number, seed: number): Random => (n) => hash(Math.round(x), Math.round(y), seed + n);
