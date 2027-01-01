import { zoneMap, type Cell, type ZoneMap } from "../../../shared/src/zoneMap";
import { canvasEpoch, createTrackedCanvas, releaseCanvasBacking } from "./canvasGuard";
import { CellLayer } from "./cellLayer";
import { GROUND, type Cover } from "./groundLooks";
import { addBlade, addCrown, addCurve, addEllipse, addLine, addLobes, addLoop, addPolygon, circle, scatter, type WorldRect } from "./groundShapes";
import type { ShortcutCoverImpl } from "./shortcutCover";
import { WALL } from "./wallLooks";
import type { ZoneId } from "./zoneTheme";

// What lies over a shortcut (#105): bushes, dry scrub or reeds, rubble in the Ruins, banners and straw in the Citadel, by the
// ground it starts from. From outside it looks like a part of the wall; around whoever walks in it all of that turns transparent.

/** A round plant: its outline, and what is drawn inside, as filled shapes or lines. */
interface Plant {
    readonly path: Path2D;
    readonly color: string;
    readonly line: string;
    readonly details: readonly { readonly path: Path2D; readonly color: string; readonly width?: number }[];
    /** How far it goes from its middle. */
    readonly reach: number;
}
interface Crown extends Plant { readonly x: number; readonly y: number; readonly order: number }

/** How far from the tank the plants are transparent, and where they are whole again. */
const CLEAR = 620, WHOLE = 1250;
/** They open while the tank comes this close to the shortcut. */
const NEAR = 420;
/** What is left of them right around the tank. */
const VEIL = .16;
const PI2 = Math.PI * 2;

/** Each of them hides everything within `r` of its middle. */
const PLANTS: Readonly<Record<Cover, (x: number, y: number, r: number, random: (n: number) => number) => Plant>> = {
    bushes(x, y, r, random) {
        const path = new Path2D(), [base, mark] = WALL.bush.plants!;
        addLobes(path, circle(x, y, r, x), 104);
        return { path, color: random(1) < .5 ? mark : base, line: WALL.bush.line, details: [], reach: r + 16 };
    },
    // Tumbleweed: a ball of dry twigs, some of which stick out
    scrub(x, y, r, random) {
        const path = new Path2D(), dark = new Path2D(), light = new Path2D(), loose = new Path2D(), turn = random(3) * PI2;
        const spot = (a: number, d: number): [number, number] => [x + r * d * Math.cos(a), y + r * d * Math.sin(a)];
        addLoop(path, Array.from({ length: 26 }, (_, i) => {
            const [px, py] = spot(turn + i * PI2 / 26, i % 2 ? 1.02 : 1.1 + .07 * random(4 + i));
            return { x: px, y: py };
        }));
        for (let k = 0; k < 13; k++) {
            const a = turn + (k + random(31 + k)) * PI2 / 13, b = a + 1.7 + 1.1 * random(45 + k), d = .1 + .5 * random(59 + k);
            addCurve(k % 3 ? dark : light, [spot(a, .94), spot(a + .5, .35 + d), spot((a + b) / 2, d), spot(b - .5, .35 + d), spot(b, .94)]);
        }
        for (let k = 0; k < 11; k++) {
            const a = turn + (k + .8 * random(73 + k)) * PI2 / 11, out = 1.2 + .16 * random(85 + k), side = random(97 + k) < .5 ? -1 : 1;
            addCurve(loose, [spot(a, .9), spot(a + .05 * side, 1.08), spot(a + .13 * side, out)]);
            addLine(loose, [spot(a + .045 * side, 1.09), spot(a - .06 * side, out - .02)]);
        }
        return {
            path, color: random(1) < .5 ? "#9d8049" : "#927642", line: "#5f4b28", reach: r * 1.4,
            details: [{ path: loose, color: "#5f4b28", width: 10 }, { path: dark, color: "#765d33", width: 12 }, { path: light, color: "#b99b61", width: 12 }],
        };
    },
    // Reeds that bend over from the middle
    reeds(x, y, r, random) {
        const path = new Path2D(), blades = new Path2D(), heads = new Path2D(), n = 21, turn = random(3) * PI2;
        const tips = Array.from({ length: n }, (_, k) => ({ a: turn + (k + .5 * random(4 + k)) * PI2 / n, d: r * (1.16 + .42 * random(26 + k) ** 1.4) }));
        tips.forEach(({ a, d }, k) => {
            const next = tips[(k + 1) % n], gap = a + ((next.a - a + PI2) % PI2) * .5;
            const at = (angle: number, away: number): [number, number] => [x + away * Math.cos(angle), y + away * Math.sin(angle)];
            if (k) path.quadraticCurveTo(...at(a - .05, r * 1.05), ...at(a, d));
            else path.moveTo(...at(a, d));
            path.quadraticCurveTo(...at(a + .07, r * 1.05), ...at(gap, r * .98));
            if (k % 2 === 0) addBlade(blades, ...at(a, r * .12), a, d * .8 - r * .12, r * .05, r * .16 * (random(48 + k) - .5));
            if (k % 5 === 0) addEllipse(heads, ...at(a, d * .86), r * .15, r * .05, a);
        });
        path.closePath();
        return {
            path, color: random(1) < .5 ? "#5e6c33" : "#67763a", line: "#39431e", reach: r * 1.65,
            details: [{ path: blades, color: "#86964a" }, { path: heads, color: "#7b5b35" }],
        };
    },
    // What was cleared out of the way: tarpaulins, planks and broken concrete
    debris(x, y, r, random) {
        const path = new Path2D(), kind = random(1), turn = (random(3) - .5) * .7;
        const at = (u: number, v: number): [number, number] => [x + r * (u * Math.cos(turn) - v * Math.sin(turn)), y + r * (u * Math.sin(turn) + v * Math.cos(turn))];
        const quad = (to: Path2D, points: readonly (readonly [number, number])[]): void => {
            addLine(to, points.map(([u, v]) => at(u, v)));
            to.closePath();
        };
        if (kind < .42) {
            // A tarpaulin, its corners pulled out by ropes
            const folds = new Path2D(), eyes = new Path2D(), patch = new Path2D(), ropes = new Path2D(), [color, dark, light] = [["#718596", "#5e7181", "#8598a7"], ["#85855f", "#70704d", "#999972"], ["#9a8a69", "#837454", "#ae9f7e"]][Math.floor(random(4) * 3)];
            const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v], k) => [u * (1.08 + .16 * random(5 + k)), v * (1.08 + .16 * random(9 + k))] as const);
            corners.forEach((corner, k) => {
                const next = corners[(k + 1) % 4], middle = [(corner[0] + next[0]) / 2 * .97, (corner[1] + next[1]) / 2 * .97] as const;
                if (!k) path.moveTo(...at(...corner));
                path.quadraticCurveTo(...at(...middle), ...at(...next));
                addEllipse(eyes, ...at(corner[0] * .9, corner[1] * .9), 13, 13);
                addLine(ropes, [at(corner[0] * .9, corner[1] * .9), at(corner[0] * 1.22, corner[1] * 1.16)]);
                addCurve(folds, [at(corner[0] * .78, corner[1] * .78), at(corner[0] * .4, corner[1] * .52), at(.16 * (random(13 + k) - .5), .16 * (random(17 + k) - .5))]);
            });
            path.closePath();
            quad(patch, [[.18, .3], [.62, .26], [.64, .66], [.2, .68]]);
            return { path, color, line: "#3f464c", reach: r * 1.75, details: [{ path: ropes, color: "#3f464c", width: 10 }, { path: folds, color: dark, width: 15 }, { path: patch, color: light }, { path: eyes, color: "#3f464c" }] };
        }
        const heap = (points: number): void => addPolygon(path, x, y, points, turn, (i) => r * (1.1 + .2 * random(20 + i)));
        if (kind < .72) {
            // Planks thrown on one another
            const low = new Path2D(), high = new Path2D(), nails = new Path2D();
            heap(9);
            for (let k = 0; k < 7; k++) {
                const v = -.96 + k * .3, end = [1 + .22 * random(30 + k), 1 + .22 * random(37 + k)], lean = .08 * (random(44 + k) - .5);
                quad(low, [[-end[0], v + lean], [end[1], v - lean], [end[1] - .05, v + .12 - lean], [end[1] + .02, v + .24 - lean], [-end[0], v + .24 + lean]]);
            }
            for (const [k, u] of [-.55, .3].entries()) {
                const lean = .5 * (random(51 + k) - .5) + (k ? .3 : -.2);
                quad(high, [[u - lean, -1.15], [u + .24 - lean, -1.12], [u + .24 + lean, 1.15], [u + lean, 1.1]]);
                for (const v of [-.85, .85]) addEllipse(nails, ...at(u + .12 + lean * v, v), 9, 9);
            }
            return { path, color: "#574a38", line: "#3b3226", reach: r * 1.5, details: [{ path: low, color: "#9d7c50" }, { path: low, color: "#4d3d27", width: 9 }, { path: high, color: "#b8955f" }, { path: high, color: "#4d3d27", width: 9 }, { path: nails, color: "#4d3d27" }] };
        }
        // Pieces of a wall, with iron that sticks out of them
        const pale = new Path2D(), grey = new Path2D(), red = new Path2D(), iron = new Path2D();
        heap(11);
        for (let k = 0; k < 9; k++) {
            const a = turn + k * 2.4, d = r * .92 * Math.sqrt((k + .3) / 9), size = r * (.4 - .02 * k) * (.8 + .4 * random(60 + k)), px = x + d * Math.cos(a), py = y + d * Math.sin(a);
            addPolygon(k % 3 === 0 ? pale : grey, px, py, 4 + Math.floor(2 * random(70 + k)), a, (i) => size * (.75 + .4 * random(80 + 6 * k + i)));
            if (k % 3 === 2) addLine(iron, [[px, py], [px + size * 1.5 * Math.cos(a + .5), py + size * 1.5 * Math.sin(a + .5)]]);
        }
        for (let k = 0; k < 6; k++) {
            const a = turn + 1 + k * 1.9, d = r * (.35 + .6 * random(140 + k)), px = x + d * Math.cos(a), py = y + d * Math.sin(a), b = random(150 + k) * PI2, cos = Math.cos(b), sin = Math.sin(b);
            addLine(red, ([[-34, -17], [34, -17], [34, 17], [-34, 17]] as const).map(([u, v]): [number, number] => [px + u * cos - v * sin, py + u * sin + v * cos]));
            red.closePath();
        }
        return { path, color: "#6f6b62", line: "#45423b", reach: r * 1.5, details: [{ path: iron, color: "#7f5a43", width: 11 }, { path: grey, color: "#8d887c" }, { path: pale, color: "#aaa498" }, { path: pale, color: "#5a564d", width: 8 }, { path: grey, color: "#5a564d", width: 8 }, { path: red, color: "#a5785a" }] };
    },
    // What is left of a siege: torn banners over planks and straw
    banners(x, y, r, random) {
        const path = new Path2D(), kind = random(1), turn = (random(3) - .5) * 1.1, line = "#3a2f35";
        const at = (u: number, v: number): [number, number] => [x + r * (u * Math.cos(turn) - v * Math.sin(turn)), y + r * (u * Math.sin(turn) + v * Math.cos(turn))];
        const shape = (to: Path2D, points: readonly (readonly [number, number])[]): void => {
            addLine(to, points.map(([u, v]) => at(u, v)));
            to.closePath();
        };
        if (kind < .5) {
            // A banner whose lower end is in rags
            const [color, fold] = random(4) < .62 ? ["#7c475b", "#683a4c"] : ["#50528a", "#434575"], folds = new Path2D(), crown = new Path2D(), pole = new Path2D(), n = 6;
            const rags = Array.from({ length: 2 * n + 1 }, (_, k): [number, number] => [1 - k / n, k % 2 ? 1.02 + .34 * random(10 + k) : .74 + .2 * random(10 + k)]);
            shape(path, [[-1.02, -1.08], [1.02, -1.08], ...rags.map(([u, v]) => [1.02 * u, v] as const)]);
            for (const [k, u] of [-.62, .1, .66].entries()) shape(folds, [[u, -1.02], [u + .13, -1.02], [u + .05 + .2 * (random(30 + k) - .5), .7], [u - .09, .62]]);
            addCrown(crown, (u, v) => at(u / r, v / r), 0, -.22 * r, .42 * r);
            addLine(pole, [at(-1.22, -1.12), at(1.22, -1.12)]);
            const hem = new Path2D();
            addLine(hem, [at(-.86, -.95), at(-.86, .55)]);
            addLine(hem, [at(.86, -.95), at(.86, .55)]);
            return { path, color, line, reach: r * 1.75, details: [{ path: folds, color: fold }, { path: hem, color: "#b59a63", width: 13 }, { path: crown, color: "#b59a63" }, { path: pole, color: line, width: 42 }, { path: pole, color: "#8b6d52", width: 22 }] };
        }
        if (kind < .76) {
            // Straw, thrown down in bundles
            const dark = new Path2D(), light = new Path2D(), n = 24;
            for (let k = 0; k < n; k++) {
                const a = turn + k * PI2 / n, d = r * (k % 2 ? 1.02 : 1.16 + .16 * random(10 + k));
                if (k) path.lineTo(x + d * Math.cos(a), y + d * Math.sin(a));
                else path.moveTo(x + d * Math.cos(a), y + d * Math.sin(a));
            }
            path.closePath();
            for (let k = 0; k < 34; k++) {
                const a = random(40 + k) * PI2, d = .82 * Math.sqrt(random(80 + k)), b = .6 * (random(120 + k) - .5) + Math.floor(3 * random(160 + k)) * 1.05, long = .16 + .14 * random(200 + k), u = d * Math.cos(a), v = d * Math.sin(a);
                addLine(k % 2 ? dark : light, [at(u - long * Math.cos(b), v - long * Math.sin(b)), at(u + long * Math.cos(b), v + long * Math.sin(b))]);
            }
            return { path, color: "#a8905a", line, reach: r * 1.45, details: [{ path: dark, color: "#8a7345", width: 13 }, { path: light, color: "#c4ad74", width: 13 }] };
        }
        // Planks across one another
        const low = new Path2D(), high = new Path2D(), nails = new Path2D();
        addPolygon(path, x, y, 9, turn, (i) => r * (1.1 + .2 * random(20 + i)));
        for (let k = 0; k < 6; k++) {
            const v = -.94 + k * .33, lean = .1 * (random(44 + k) - .5), [from, to] = [1 + .24 * random(30 + k), 1 + .24 * random(37 + k)];
            shape(low, [[-from, v + lean], [to, v - lean], [to - .06, v + .14 - lean], [to + .02, v + .27 - lean], [-from, v + .27 + lean]]);
        }
        for (const [k, u] of [-.5, .28].entries()) {
            const lean = .5 * (random(51 + k) - .5) + (k ? .3 : -.2);
            shape(high, [[u - lean, -1.15], [u + .27 - lean, -1.12], [u + .27 + lean, 1.15], [u + lean, 1.1]]);
            for (const v of [-.85, .85]) addEllipse(nails, ...at(u + .135 + lean * v, v), 9, 9);
        }
        return { path, color: "#4d3f42", line, reach: r * 1.5, details: [{ path: low, color: "#856a55" }, { path: low, color: line, width: 9 }, { path: high, color: "#a0826a" }, { path: high, color: line, width: 9 }, { path: nails, color: line }] };
    },
    // Stormheights cable trench: utility cover plates, coiled insulated cables and storm grates
    cables(x, y, r, random) {
        const path = new Path2D(), kind = random(1), turn = (random(3) - .5) * .9, line = "#293340";
        const at = (u: number, v: number): [number, number] => [x + r * (u * Math.cos(turn) - v * Math.sin(turn)), y + r * (u * Math.sin(turn) + v * Math.cos(turn))];
        const shape = (to: Path2D, points: readonly (readonly [number, number])[]): void => {
            addLine(to, points.map(([u, v]) => at(u, v)));
            to.closePath();
        };
        if (kind < .46) {
            // Ribbed utility trench lid with copper strap
            const ribs = new Path2D(), strap = new Path2D(), bolts = new Path2D();
            shape(path, [[-1.08, -.92], [1.08, -.92], [1.08, .92], [-1.08, .92]]);
            for (let k = -3; k <= 3; k++) addLine(ribs, [at(-.92, k * .24), at(.92, k * .24)]);
            shape(strap, [[-.22, -.92], [.22, -.92], [.22, .92], [-.22, .92]]);
            for (const u of [-.86, .86]) for (const v of [-.72, .72]) addEllipse(bolts, ...at(u, v), 11, 11);
            return { path, color: random(4) < .5 ? "#526273" : "#5c6d7e", line, reach: r * 1.5, details: [{ path: ribs, color: "#3d4b5a", width: 14 }, { path: strap, color: "#84644b" }, { path: strap, color: line, width: 9 }, { path: bolts, color: line }] };
        }
        if (kind < .78) {
            // Bundled heavy cables coiled across the conduit
            const jacket = new Path2D(), copper = new Path2D(), ties = new Path2D();
            addPolygon(path, x, y, 10, turn, (i) => r * (1.06 + .16 * random(10 + i)));
            for (let k = 0; k < 6; k++) {
                const a = turn + k * 1.05 + .2 * random(20 + k), d = r * (.24 + .52 * random(30 + k));
                addCurve(k % 3 === 0 ? copper : jacket, [
                    [x + r * .92 * Math.cos(a), y + r * .92 * Math.sin(a)],
                    [x + d * Math.cos(a + 1.1), y + d * Math.sin(a + 1.1)],
                    [x + r * .88 * Math.cos(a + 2.4), y + r * .88 * Math.sin(a + 2.4)],
                ]);
            }
            for (const u of [-.45, .42]) addLine(ties, [at(u, -.45), at(u + .18, .45)]);
            return { path, color: "#3d4b59", line, reach: r * 1.45, details: [{ path: jacket, color: "#5e757f", width: 22 }, { path: copper, color: "#9b7250", width: 16 }, { path: ties, color: "#68988a", width: 15 }] };
        }
        // Weathered conduit grate with oxidized frame
        const slots = new Path2D(), rim = new Path2D();
        shape(path, [[-1.04, -1.0], [1.04, -1.0], [1.04, 1.0], [-1.04, 1.0]]);
        for (let k = -3; k <= 3; k++) addLine(slots, [at(k * .26, -.78), at(k * .26, .78)]);
        shape(rim, [[-.88, -.84], [.88, -.84], [.88, -.7], [-.88, -.7]]);
        shape(rim, [[-.88, .7], [.88, .7], [.88, .84], [-.88, .84]]);
        return { path, color: "#5d7375", line, reach: r * 1.5, details: [{ path: slots, color: "#2d3944", width: 20 }, { path: rim, color: "#7f6149" }] };
    },
    // Frozen Sea glacier tunnel: jammed pressure-ice slabs and packed snow cornices
    icedrift(x, y, r, random) {
        const path = new Path2D(), kind = random(1), turn = random(3) * PI2, line = "#2f475b";
        const at = (u: number, v: number): [number, number] => [x + r * (u * Math.cos(turn) - v * Math.sin(turn)), y + r * (u * Math.sin(turn) + v * Math.cos(turn))];
        const shape = (to: Path2D, points: readonly (readonly [number, number])[]): void => {
            addLine(to, points.map(([u, v]) => at(u, v)));
            to.closePath();
        };
        if (kind < .56) {
            // Angular jammed sea-ice pressure slab
            const shade = new Path2D(), ridge = new Path2D(), crack = new Path2D();
            addPolygon(path, x, y, 7, turn, (i) => r * (1.04 + .22 * random(10 + i)));
            shape(shade, [[-.72, -.64], [.12, -.78], [.82, -.12], [.18, .22], [-.66, .08]]);
            shape(ridge, [[-.52, -.48], [.08, -.58], [.54, -.1], [-.06, .04]]);
            addLine(crack, [at(-.64, .34), at(.06, .18), at(.62, .48)]);
            return { path, color: random(4) < .5 ? "#6d91a8" : "#7ca0b6", line, reach: r * 1.45, details: [{ path: shade, color: "#98bad0" }, { path: ridge, color: "#bdd7e6" }, { path: crack, color: "#3d5b70", width: 10 }] };
        }
        if (kind < .84) {
            // Wind-packed snow drift cornice
            const rib = new Path2D(), crest = new Path2D();
            addLoop(path, Array.from({ length: 14 }, (_, i) => {
                const a = turn + i * PI2 / 14, d = r * (1.06 + .16 * random(20 + i));
                return { x: x + d * Math.cos(a), y: y + d * Math.sin(a) };
            }));
            addCurve(rib, [at(-.76, .22), at(-.1, .02), at(.68, .28)]);
            addCurve(rib, [at(-.54, .54), at(.12, .4), at(.58, .56)]);
            addCurve(crest, [at(-.72, -.24), at(.02, -.48), at(.72, -.16)]);
            return { path, color: "#a4c2d4", line: "#436075", reach: r * 1.4, details: [{ path: rib, color: "#80a3b8", width: 14 }, { path: crest, color: "#d5e7f2", width: 18 }] };
        }
        // Ice block with wedged rusty ship plank
        const plank = new Path2D(), snow = new Path2D();
        addPolygon(path, x, y, 8, turn, (i) => r * (1.05 + .18 * random(30 + i)));
        shape(plank, [[-.95, -.24], [.92, -.16], [.86, .22], [-.92, .16]]);
        shape(snow, [[-.6, -.65], [.45, -.58], [.62, -.14], [-.42, -.18]]);
        return { path, color: "#628399", line, reach: r * 1.45, details: [{ path: plank, color: "#586872" }, { path: plank, color: "#2d3942", width: 9 }, { path: snow, color: "#bdd6e4" }] };
    },
    // First Forge cooling vent: riveted iron louver grates, flanged duct hoods and slag-caked inspection covers
    vents(x, y, r, random) {
        const path = new Path2D(), kind = random(1), turn = (random(3) - .5) * .8, line = "#29211e";
        const at = (u: number, v: number): [number, number] => [x + r * (u * Math.cos(turn) - v * Math.sin(turn)), y + r * (u * Math.sin(turn) + v * Math.cos(turn))];
        const shape = (to: Path2D, points: readonly (readonly [number, number])[]): void => {
            addLine(to, points.map(([u, v]) => at(u, v)));
            to.closePath();
        };
        if (kind < .48) {
            // Heavy cast-iron cooling louver grate with bronze strap
            const slots = new Path2D(), strap = new Path2D(), bolts = new Path2D();
            shape(path, [[-1.06, -.94], [1.06, -.94], [1.06, .94], [-1.06, .94]]);
            for (let k = -3; k <= 3; k++) addLine(slots, [at(-.86, k * .23), at(.86, k * .23)]);
            shape(strap, [[-.22, -.94], [.22, -.94], [.22, .94], [-.22, .94]]);
            for (const u of [-.84, .84]) for (const v of [-.72, .72]) addEllipse(bolts, ...at(u, v), 11, 11);
            return { path, color: random(4) < .5 ? "#5a4d47" : "#64564f", line, reach: r * 1.5, details: [{ path: slots, color: "#322825", width: 17 }, { path: strap, color: "#7d644b" }, { path: strap, color: line, width: 9 }, { path: bolts, color: line }] };
        }
        if (kind < .78) {
            // Flanged refractory exhaust duct cap
            const flange = new Path2D(), rib = new Path2D(), bolts = new Path2D();
            addPolygon(path, x, y, 8, turn, (i) => r * (1.04 + .08 * random(10 + i)));
            addEllipse(flange, x, y, r * .66, r * .66);
            addLine(rib, [at(-.62, 0), at(.62, 0)]);
            addLine(rib, [at(0, -.62), at(0, .62)]);
            for (let k = 0; k < 6; k++) {
                const a = turn + k * PI2 / 6;
                addEllipse(bolts, x + r * .82 * Math.cos(a), y + r * .82 * Math.sin(a), 10, 10);
            }
            return { path, color: "#544236", line, reach: r * 1.4, details: [{ path: flange, color: "#6e5846" }, { path: flange, color: line, width: 10 }, { path: rib, color: "#3b2e26", width: 15 }, { path: bolts, color: line }] };
        }
        // Cooled volcanic slag crust wedged with a cast-iron grate bar
        const ridge = new Path2D(), bar = new Path2D();
        addPolygon(path, x, y, 9, turn, (i) => r * (1.06 + .18 * random(20 + i)));
        shape(ridge, [[-.68, -.52], [.28, -.64], [.72, -.06], [.12, .34], [-.58, .18]]);
        shape(bar, [[-.94, -.16], [.92, -.12], [.88, .18], [-.9, .14]]);
        return { path, color: "#4e3c35", line, reach: r * 1.45, details: [{ path: ridge, color: "#685249" }, { path: bar, color: "#786455" }, { path: bar, color: line, width: 9 }] };
    },
};

function paintCrowns(ctx: CanvasRenderingContext2D, crowns: readonly Crown[]): void {
    ctx.lineJoin = ctx.lineCap = "round";
    for (const { path, color, line, details } of crowns) {
        ctx.fillStyle = color;
        ctx.fill(path);
        ctx.strokeStyle = line;
        ctx.lineWidth = 12;
        ctx.stroke(path);
        for (const detail of details) {
            if (detail.width) {
                ctx.strokeStyle = detail.color;
                ctx.lineWidth = detail.width;
                ctx.stroke(detail.path);
            } else {
                ctx.fillStyle = detail.color;
                ctx.fill(detail.path);
            }
        }
    }
}
const touching = (crowns: readonly Crown[], { l, t, r, b }: WorldRect): readonly Crown[] =>
    crowns.filter((c) => c.x + c.reach + 20 > l && c.x - c.reach - 20 < r && c.y + c.reach + 20 > t && c.y - c.reach - 20 < b);

interface CoverCache {
    readonly map: ZoneMap;
    readonly crowns: readonly Crown[];
    readonly hidden: readonly Cell[];
}
const covers = new Map<ZoneId, CoverCache>();

function coverOf(zoneId: ZoneId): CoverCache {
    const map = zoneMap(zoneId);
    const cached = covers.get(zoneId);
    if (cached && cached.map === map) return cached;
    const { cells, at, inShortcut } = map, found: Crown[] = [], hidden = cells.filter((c) => c.tile === "=");
    if (hidden.length) {
        const xs = hidden.map((c) => c.x), ys = hidden.map((c) => c.y);
        const box: WorldRect = { l: Math.min(...xs) - 250, t: Math.min(...ys) - 250, r: Math.max(...xs) + 250, b: Math.max(...ys) + 250 };
        scatter(box, 235, 91, 0, (x, y, random) => {
            if (!inShortcut(x, y)) return;
            const ground = GROUND[at(x, y)!.area!.biome];
            if (!ground) return;
            found.push({ x, y, ...PLANTS[ground.cover](x, y, 234 + 90 * random(0), random), order: random(2) });
        });
        // Row by row they would look like scales
        found.sort((a, b) => a.order - b.order);
    }
    const entry: CoverCache = { map, crowns: found, hidden };
    covers.set(zoneId, entry);
    return entry;
}

class ShortcutCoverRenderer implements ShortcutCoverImpl {
    private layer: HTMLCanvasElement | null = null;
    private layerEpoch = -1;
    private cells: CellLayer | null = null;
    private zoneId: ZoneId | null = null;
    private zoneMapRef: ZoneMap | null = null;

    public draw(ctx: CanvasRenderingContext2D, zoneId: ZoneId, view: WorldRect, scale: number, targetScale: number, tank: { x: number; y: number } | null): void {
        const { l, t, r, b } = view;
        const map = zoneMap(zoneId);
        const { crowns: all, hidden } = coverOf(zoneId), crowns = touching(all, view);
        // Nothing is kept of them while they are out of sight, or after a layout seed swap
        if (this.zoneId !== zoneId || this.zoneMapRef !== map || !crowns.length) this.cells = null;
        this.zoneId = zoneId;
        this.zoneMapRef = map;
        if (!crowns.length) return;
        const { size, inShortcut } = map;
        let open = 0;
        if (tank && inShortcut(tank.x, tank.y)) open = 1;
        else if (tank) {
            let nearest = Infinity;
            for (const c of hidden) {
                const dx = Math.max(0, Math.abs(tank.x - c.x) - size / 2), dy = Math.max(0, Math.abs(tank.y - c.y) - size / 2);
                nearest = Math.min(nearest, Math.hypot(dx, dy));
            }
            open = Math.max(0, 1 - nearest / NEAR);
        }
        const width = ctx.canvas.width, height = ctx.canvas.height;
        const paint = (to: CanvasRenderingContext2D, subView: WorldRect, subW: number, subH: number): void => {
            // Plain bushes are drawn as quickly as copied; anything finer is painted once per map cell
            if (crowns.every(({ details }) => !details.length)) {
                to.setTransform(scale, 0, 0, scale, -subView.l * scale, -subView.t * scale);
                paintCrowns(to, crowns);
                return;
            }
            const { width: mapWidth, height: mapHeight } = zoneMap(zoneId), halfW = mapWidth / 2, halfH = mapHeight / 2;
            (this.cells ??= new CellLayer(true)).draw(to, {
                camX: (subView.l + subView.r) / 2,
                camY: (subView.t + subView.b) / 2,
                width: subW,
                height: subH,
                scale,
                targetScale,
            }, {
                cellSize: size, halfW, halfH,
                shows: (col, row) => touching(all, { l: col * size - halfW, t: row * size - halfH, r: (col + 1) * size - halfW, b: (row + 1) * size - halfH }).length > 0,
                state: () => 0,
                paint(cellCtx, { area, scale: cellScale, x0, y0, width: w, height: h }) {
                    cellCtx.clearRect(0, 0, w, h);
                    cellCtx.setTransform(cellScale, 0, 0, cellScale, -x0, -y0);
                    paintCrowns(cellCtx, touching(all, area));
                },
            });
        };
        ctx.save();
        ctx.globalAlpha = 1;
        if (!open || !tank) paint(ctx, view, width, height);
        else {
            let minWX = Infinity, minWY = Infinity, maxWX = -Infinity, maxWY = -Infinity;
            for (let i = 0; i < crowns.length; i++) {
                const c = crowns[i];
                const pad = c.reach + 24;
                if (c.x - pad < minWX) minWX = c.x - pad;
                if (c.y - pad < minWY) minWY = c.y - pad;
                if (c.x + pad > maxWX) maxWX = c.x + pad;
                if (c.y + pad > maxWY) maxWY = c.y + pad;
            }
            const x0 = Math.max(0, Math.floor((minWX - l) * scale));
            const y0 = Math.max(0, Math.floor((minWY - t) * scale));
            const x1 = Math.min(width, Math.ceil((maxWX - l) * scale));
            const y1 = Math.min(height, Math.ceil((maxWY - t) * scale));
            const bw = x1 - x0;
            const bh = y1 - y0;
            if (bw > 0 && bh > 0) {
                const ep = canvasEpoch();
                if (this.layer && this.layerEpoch !== ep) {
                    releaseCanvasBacking(this.layer);
                    this.layer = null;
                }
                this.layerEpoch = ep;
                const layer = this.layer ??= createTrackedCanvas();
                const capW = Math.min(width, Math.ceil(bw / 64) * 64);
                const capH = Math.min(height, Math.ceil(bh / 64) * 64);
                if (layer.width < bw || layer.width > width) layer.width = capW;
                if (layer.height < bh || layer.height > height) layer.height = capH;
                const subView: WorldRect = {
                    l: l + x0 / scale,
                    t: t + y0 / scale,
                    r: l + x1 / scale,
                    b: t + y1 / scale,
                };
                const off = layer.getContext("2d")!;
                off.setTransform(1, 0, 0, 1, 0, 0);
                off.globalCompositeOperation = "source-over";
                off.clearRect(0, 0, bw, bh);
                off.save();
                off.beginPath();
                off.rect(0, 0, bw, bh);
                off.clip();
                paint(off, subView, bw, bh);
                const hole = off.createRadialGradient(tank.x, tank.y, CLEAR, tank.x, tank.y, WHOLE);
                hole.addColorStop(0, `rgba(0, 0, 0, ${(1 - VEIL) * open})`);
                hole.addColorStop(1, "rgba(0, 0, 0, 0)");
                off.setTransform(scale, 0, 0, scale, -subView.l * scale, -subView.t * scale);
                off.globalCompositeOperation = "destination-out";
                off.fillStyle = hole;
                off.fillRect(subView.l, subView.t, subView.r - subView.l, subView.b - subView.t);
                off.restore();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.drawImage(layer, 0, 0, bw, bh, x0, y0, bw, bh);
            }
        }
        ctx.restore();
    }
}

export function createShortcutCover(): ShortcutCoverImpl {
    return new ShortcutCoverRenderer();
}
