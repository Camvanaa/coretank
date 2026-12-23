import type { Point } from "../../../shared/src/wallOutline";
import { hash, noise, wave } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { addCurve, addEllipse, addLine, addLoop, addPebble, addPolygon, addStrip, paintFacets, scatter, Shape, type WorldRect } from "./groundShapes";
import { along, bent, blob, CELL, Drawing, fill, lane, nearTo, patch, PI2, smooth, stroke, trodden, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";

type At = (col: number, row: number) => Spot;
interface Disc { readonly x: number; readonly y: number; readonly r: number }

const SAND = "#e6cd92";

/** Turns places relative to a spot, measured along and across an angle, into places on the map. */
const frame = ([x, y]: Spot, angle: number) => (u: number, v: number): Spot => [x + u * Math.cos(angle) - v * Math.sin(angle), y + u * Math.sin(angle) + v * Math.cos(angle)];
/** The points on both sides of the first coordinate, once around. */
const mirrored = (half: readonly Spot[]): Spot[] => [...half, ...half.filter(([, v]) => v !== 0).map(([u, v]): Spot => [u, -v]).reverse()];
const closed = (points: readonly Spot[]) => (path: Path2D): void => {
    addLine(path, points);
    path.closePath();
};
const rounded = (points: readonly Spot[]) => (path: Path2D): void => addLoop(path, points.map(([x, y]) => ({ x, y })));
const mound = ([x, y]: Spot, radius: number, seed: number) => (path: Path2D): void => addLoop(path, blob(x, y, radius, seed));
/** Sand that was blown over something: drifts in the direction of the dunes, each with a light crest. */
function drift(drawing: Drawing, spot: Spot, length: number, seed: number): void {
    const place = frame(spot, -.5 + .3 * (hash(seed, 1, 186) - .5)), wide = length * (.3 + .08 * hash(seed, 2, 186));
    const edge = (v: number, bulge: number): Spot[] => Array.from({ length: 9 }, (_, i) => {
        const u = i / 4 - 1;
        return place(u * length, v * wide * (1 - u * u) ** .7 * (1 + bulge * noise(u * length + seed * 977, v * 400, 260, 187)));
    });
    const top = edge(-1, .35), bottom = edge(1, .35);
    drawing.add(SAND, spot, length * 1.2, rounded([...top, ...bottom.reverse()]));
    drawing.add("#efdaa4", spot, length * 1.2, rounded([...top.slice(1, 8), ...edge(-.55, .5).slice(2, 7).reverse()]));
}
/** Keeps the litter off some round places. */
const inDiscs = (discs: readonly Disc[]) => (x: number, y: number, reach: number): boolean => discs.some((d) => (d.x - x) ** 2 + (d.y - y) ** 2 < (d.r + reach) ** 2);
const outside = ({ l, t, r, b }: WorldRect, x: number, y: number, reach: number): boolean => x - reach > r || x + reach < l || y - reach > b || y + reach < t;

/** The camp of a caravan: awnings and rugs around a fire, and the ruts of its carts that lead out into the sand. */
function camp(start: Point, at: At): Landmark {
    const { x, y } = start, drawing = new Drawing();
    const track = bent(along([[x, y], at(16, 50.6), at(22, 50.2), at(28, 49.6), at(33, 50.4)], 90), 24).map((p) => wave(p.x, p.y, .8));
    const soil = trodden([track.slice(0, 74)], [{ x, y, r: 700 }], 150, { base: "#d8ba7c", dark: "#cbac6e", light: "#e5cb92" });
    // Two ruts and the prints of the animals between them
    for (let i = 0; i + 8 < track.length; i += 8) {
        const piece = track.slice(i, i + 9), [mx, my]: Spot = [piece[4].x, piece[4].y];
        const beside = (p: Point, k: number, off: number): Spot => {
            const a = piece[Math.max(0, k - 1)], b = piece[Math.min(8, k + 1)], length = Math.hypot(b.x - a.x, b.y - a.y);
            return [p.x + (b.y - a.y) / length * off, p.y - (b.x - a.x) / length * off];
        };
        for (const side of [-68, 68]) drawing.add("#c5a566", [mx, my], 480, (path) => addLine(path, piece.map((p, k) => beside(p, k, side))), 20);
        drawing.add("#c5a566", [mx, my], 480, (path) => {
            for (let k = 0; k < 8; k++) for (const side of [-1, 1]) {
                const [px, py] = beside(piece[k], k, side * (17 + 8 * hash(i + k, side, 181)));
                addEllipse(path, px + side * 12, py, 9, 6, 1);
            }
        });
    }
    const rug = (col: number, row: number, angle: number, w: number, h: number, base: string, band: string, sign: string): void => {
        const middle = at(col, row), place = frame(middle, angle), reach = Math.hypot(w, h) + 40;
        const box = (u: number, v: number) => closed([place(-u, -v), place(u, -v), place(u, v), place(-u, v)]);
        drawing.add("#efe2c2", middle, reach, (path) => {
            for (let v = -h + 12; v <= h - 10; v += 26) for (const side of [-1, 1]) addLine(path, [place(side * w, v), place(side * (w + 30), v)]);
        }, 8);
        drawing.add(base, middle, reach, box(w, h));
        drawing.add(band, middle, reach, (path) => {
            for (const side of [-1, 1]) closed([place(side * (w - 28), -h), place(side * (w - 58), -h), place(side * (w - 58), h), place(side * (w - 28), h)])(path);
        });
        drawing.add(sign, middle, reach, (path) => {
            for (const u of [-1, 0, 1]) closed([place(u * w * .42 - w * .17, 0), place(u * w * .42, -h * .62), place(u * w * .42 + w * .17, 0), place(u * w * .42, h * .62)])(path);
        });
        drawing.add(base, middle, reach, (path) => {
            for (const u of [-1, 0, 1]) closed([place(u * w * .42 - w * .07, 0), place(u * w * .42, -h * .26), place(u * w * .42 + w * .07, 0), place(u * w * .42, h * .26)])(path);
        });
    };
    rug(9.2, 51.8, .28, 235, 135, "#b9694f", "#e0bd72", "#ecd9ab");
    rug(12.6, 48.7, -.3, 215, 120, "#6f8f92", "#e4d3a8", "#dcb968");
    rug(11.7, 53.1, .08, 250, 130, "#c9974c", "#a5603f", "#efdcae");
    rug(6.7, 50.4, 1.35, 200, 115, "#8a6a86", "#e0c487", "#d9b7a4");
    /** An awning from above: pieces of cloth in two colours around a pole, with a scalloped hem. */
    const awning = (col: number, row: number, r: number, turn: number, light: string, dark: string): void => {
        const middle = at(col, row), n = 12;
        for (const [color, odd] of [[light, 0], [dark, 1]] as const) drawing.add(color, middle, r * 1.1, (path) => {
            for (let k = odd; k < n; k += 2) {
                const a = turn + k * PI2 / n, b = a + PI2 / n, m = (a + b) / 2;
                path.moveTo(...middle);
                path.lineTo(middle[0] + r * Math.cos(a), middle[1] + r * Math.sin(a));
                path.quadraticCurveTo(middle[0] + r * 1.13 * Math.cos(m), middle[1] + r * 1.13 * Math.sin(m), middle[0] + r * Math.cos(b), middle[1] + r * Math.sin(b));
                path.closePath();
            }
        });
        drawing.add("#8f6b42", middle, r, (path) => addEllipse(path, ...middle, 17, 17));
    };
    awning(8.7, 49.1, 330, .1, "#f0e5c8", "#d5ab5e");
    awning(14.6, 48.8, 290, .3, "#f0e5c8", "#8fa9a0");
    awning(8.2, 54, 300, .2, "#f0e5c8", "#ad8d9f");
    const fire = at(13.8, 52.2), logs = frame(fire, .4);
    drawing.add("#b59a6c", fire, 160, mound(fire, 132, 182));
    drawing.add("#8d7b62", fire, 100, mound(fire, 78, 183));
    drawing.add("#5f4936", fire, 100, (path) => {
        for (let k = 0; k < 5; k++) addStrip(path, [logs(10 * Math.cos(k * 1.26), 10 * Math.sin(k * 1.26)), logs(45 * Math.cos(k * 1.26 + .2), 45 * Math.sin(k * 1.26 + .2)), logs(78 * Math.cos(k * 1.26 + .15), 78 * Math.sin(k * 1.26 + .15))], () => 10);
    });
    drawing.add("#e39a4a", fire, 60, (path) => addPolygon(path, ...fire, 10, .3, (i) => (i % 2 ? 15 : 34)));
    drawing.add("#a39479", fire, 190, (path) => {
        for (let k = 0; k < 11; k++) addPebble(path, fire[0] + 118 * Math.cos(k * PI2 / 11), fire[1] + 118 * Math.sin(k * PI2 / 11), 22 + 6 * hash(k, 1, 184), (i) => hash(k, i, 185));
    });
    // A wheel that came off, half in the sand
    for (const [col, row, turn] of [[16.9, 49.4, .3], [10.9, 47.4, 1.4]]) {
        const wheel = at(col, row);
        drawing.add("#a67c4c", wheel, 110, (path) => {
            path.moveTo(wheel[0] + 92 * Math.cos(turn), wheel[1] + 92 * Math.sin(turn));
            path.arc(...wheel, 92, turn, turn + 4.6);
            for (let k = 0; k < 6; k++) addLine(path, [wheel, [wheel[0] + 88 * Math.cos(turn + .2 + k * .84), wheel[1] + 88 * Math.sin(turn + .2 + k * .84)]]);
        }, 14);
        drawing.add("#8a6238", wheel, 30, (path) => addEllipse(path, ...wheel, 20, 20));
    }
    const discs = [[9.2, 51.8, 280], [12.6, 48.7, 260], [11.7, 53.1, 290], [6.7, 50.4, 240], [8.7, 49.1, 350], [14.6, 48.8, 310], [8.2, 54, 320], [13.8, 52.2, 160], [16.9, 49.4, 110], [10.9, 47.4, 110]]
        .map(([col, row, r]) => ({ x: at(col, row)[0], y: at(col, row)[1], r }));
    const onDiscs = inDiscs(discs), onRoad = nearTo(track);
    return {
        x: at(20, 50)[0], y: at(20, 50)[1], reach: 8000,
        covers: (px, py, reach) => soil.covers(px, py, reach) || onDiscs(px, py, reach) || onRoad(px, py, Math.min(CELL, 100 + reach)),
        paintUnder: soil.paint,
        paint: (ctx, area) => drawing.paint(ctx, area),
    };
}

const BONE = "#faf3e1";
/** A hollow that the wind has dug around something large. */
const HOLLOW = "#d3b678";

/** The bones of a huge animal, its head at the spot and its tail in the direction of the angle, partly below the sand. */
function skeleton(drawing: Drawing, head: Spot, angle: number, size: number, seed: number): Disc[] {
    const place = (u: number, v: number): Spot => {
        const bend = 190 * Math.sin(u / 900 + seed);
        return frame(head, angle)(u * size, (v + bend) * size);
    };
    const all = (reach: number): [Spot, number] => [place(1400, 0), reach * size];
    drawing.add(HOLLOW, ...all(2600), rounded([
        place(-660, 0), place(-520, -300), place(0, -420), place(500, -900), place(1300, -980), place(2100, -640), place(2700, -300), place(3500, -90), place(3700, 60),
        place(3400, 200), place(2600, 380), place(2000, 760), place(1200, 1040), place(450, 860), place(0, 400), place(-500, 330),
    ]));
    // Ribs, some of them broken off
    for (let k = 0; k < 9; k++) for (const side of [-1, 1]) {
        const u = 380 + k * 190, length = 780 * Math.sin((k + 2.1) / 11 * Math.PI) ** .8, whole = hash(k, side, seed) < .22 ? .35 + .3 * hash(k, side, seed + 1) : 1;
        drawing.add(BONE, place(u, side * 400), 700 * size, (path) => addStrip(path, Array.from({ length: 9 }, (_, i): Spot => {
            const t = i / 8 * whole * 1.95;
            return place(u + length * .5 * (1 - Math.cos(t)), side * (40 + length * Math.sin(t)));
        }), (t) => (whole < 1 ? 34 - 6 * t : 36 - 24 * t) * size));
    }
    // The spine, thinner towards the tail
    for (let k = 0; k < 24; k++) {
        const u = 130 + k * 138, half = k < 14 ? 92 - k * 1.5 : 78 - (k - 13) * 6;
        if (hash(k, 3, seed) < .1) continue;
        drawing.add(k % 2 ? BONE : "#f1e6cb", place(u, 0), 200 * size, rounded([
            place(u - 56, -half * .55), place(u - 30, -half), place(u + 30, -half), place(u + 56, -half * .55), place(u + 56, half * .55), place(u + 30, half), place(u - 30, half), place(u - 56, half * .55),
        ]));
    }
    const skull = mirrored([[70, 0], [40, -120], [-60, -200], [-190, -210], [-290, -130], [-430, -110], [-560, -80], [-620, 0]]);
    drawing.add(BONE, place(0, 0), 900 * size, (path) => {
        // Horns
        for (const side of [-1, 1]) addStrip(path, ([[-40, 150], [60, 300], [220, 390], [400, 400]] as const).map(([u, v]) => place(u, side * v)), (t) => (46 - 38 * t) * size);
    });
    drawing.add(BONE, place(-250, 0), 700 * size, rounded(skull.map(([u, v]) => place(u, v))));
    drawing.add("#b9995c", place(-250, 0), 600 * size, (path) => {
        for (const side of [-1, 1]) {
            rounded([place(-60, side * 60), place(-120, side * 140), place(-210, side * 120), place(-190, side * 60)])(path);
            rounded([place(-500, side * 22), place(-540, side * 48), place(-470, side * 52)])(path);
        }
    });
    // Sand that has blown over them
    for (const [n, [u, v, length]] of ([[700, 900, 620], [1420, 800, 760], [1980, 560, 420], [1250, -960, 520], [2560, 30, 430], [-600, -170, 400]] as const).entries()) drift(drawing, place(u, v), length * size, seed * 10 + n);
    return [[-300, 420], [300, 620], [900, 950], [1500, 950], [2100, 760], [2700, 450], [3200, 330]].map(([u, r]) => ({ x: place(u, 0)[0], y: place(u, 0)[1], r: r * size }));
}

/** A ship of the desert, its stern below the sand. */
function wreck(drawing: Drawing, middle: Spot, angle: number): Disc[] {
    const place = frame(middle, angle), LENGTH = 1150, WIDTH = 330;
    /** Half the width of the hull at a place between the stern (-1) and the bow (1). */
    const beam = (u: number): number => WIDTH * Math.sqrt(Math.max(0, 1 - Math.abs(u) ** 2.6));
    const side = (sign: number, from: number, to: number, share = 1): Spot[] => Array.from({ length: 15 }, (_, i) => {
        const u = from + (to - from) * i / 14;
        return place(u * LENGTH, sign * beam(u) * share);
    });
    drawing.add(HOLLOW, middle, 1700, rounded([place(-1300, 0), place(-900, -520), place(0, -600), place(850, -430), place(1420, -40), place(900, 460), place(0, 640), place(-900, 560)]));
    drawing.add("#8d6a42", middle, 1300, (path) => addLoop(path, [...side(-1, -1, 1), ...side(1, 1, -1)].map(([x, y]) => ({ x, y }))));
    // Planks of the deck, with holes between them
    drawing.add("#ac8352", middle, 1300, (path) => {
        for (let row = -3; row <= 3; row++) for (let k = 0; k < 6; k++) {
            const from = -.92 + k * .31 + .08 * hash(row, k, 201), to = from + .27 + .05 * hash(row, k, 202), v = row * 84;
            if (hash(row, k, 203) < .3 || Math.abs(v) + 40 > beam(from) || Math.abs(v) + 40 > beam(to)) continue;
            closed([place(from * LENGTH, v - 34), place(to * LENGTH, v - 34), place((to + .02) * LENGTH, v + 34), place((from + .015) * LENGTH, v + 34)])(path);
        }
    });
    drawing.add("#c39a66", middle, 1300, (path) => {
        for (const sign of [-1, 1]) addStrip(path, side(sign, -.98, 1), () => 24);
        for (const u of [-.66, -.33, 0, .33, .62]) addStrip(path, [place(u * LENGTH, -beam(u)), place(u * LENGTH + 26, 0), place(u * LENGTH, beam(u))], () => 17);
    });
    // The mast fell across the side, with what is left of the sail
    drawing.add("#efe5cc", place(330, 560), 800, closed([
        place(60, 330), place(420, 250), place(700, 470), place(610, 560), place(720, 660), place(520, 690), place(470, 800), place(330, 690), place(190, 760), place(170, 560),
    ]));
    drawing.add("#8a6238", place(200, 300), 900, (path) => {
        addStrip(path, [place(-60, -40), place(230, 330), place(600, 820)], (t) => 30 - 14 * t);
        addStrip(path, [place(10, 440), place(230, 330), place(470, 210)], () => 13);
    });
    for (const [n, [u, v, length]] of ([[-1080, 40, 760], [-820, 200, 620], [-500, -350, 420], [760, -330, 380]] as const).entries()) drift(drawing, place(u, v), length, 205 + n);
    return [[-1000, 0, 600], [-400, 0, 640], [250, 100, 700], [850, 0, 520], [450, 560, 420]].map(([u, v, r]) => ({ x: place(u, v)[0], y: place(u, v)[1], r }));
}

/** Skeletons and a wreck between the mesas. */
function sandSea(at: At): Landmark {
    const drawing = new Drawing();
    const discs = [
        ...skeleton(drawing, at(44.4, 47.5), 2.72, 1, 3), ...wreck(drawing, at(49.6, 51.4), -.5),
        ...skeleton(drawing, at(39.4, 58.4), -.5, .62, 5), ...skeleton(drawing, at(52.6, 43.3), .3, .55, 8),
    ];
    return { x: at(46, 50)[0], y: at(46, 50)[1], reach: 7600, covers: inDiscs(discs), paint: (ctx, area) => drawing.paint(ctx, area) };
}

/** Funnels in the sand, with the jaws of what waits at the bottom. */
function antlionPits(at: At): Landmark {
    const pits = ([[52.2, 68.8, 1180], [57.4, 72.4, 930], [50.6, 74.6, 800], [55.6, 77, 520], [58, 66.2, 560], [53.4, 63.4, 430], [48.4, 70.8, 380]] as const)
        .map(([col, row, r], n) => ({ x: at(col, row)[0], y: at(col, row)[1], r, n }));
    const drawing = new Drawing();
    for (const { x, y, r, n } of pits) {
        const ring = (share: number, color: string): void => { drawing.add(color, [x, y], r * share * 1.25, mound([x, y], r * share, 211 + n)); };
        const slides = (color: string, count: number, from: number, to: number, width: number, seed: number): void => {
            drawing.add(color, [x, y], r * 1.3, (path) => {
                for (let k = 0; k < count; k++) {
                    const a = (k + .8 * hash(k, n, seed)) * PI2 / count, d0 = r * (from + .1 * hash(k, n, seed + 1)), d1 = r * (to + .12 * hash(k, n, seed + 2)), turn = .12;
                    addStrip(path, [[x + d0 * Math.cos(a), y + d0 * Math.sin(a)], [x + (d0 + d1) / 2 * Math.cos(a + turn / 2), y + (d0 + d1) / 2 * Math.sin(a + turn / 2)], [x + d1 * Math.cos(a + turn), y + d1 * Math.sin(a + turn)]], (t) => width * (1 - .7 * t));
                }
            });
        };
        ring(1.08, "#efdba6");
        ring(1, "#d9bd80");
        slides("#cdae70", Math.round(r / 42), .92, .74, 13, 221);
        ring(.74, "#c9a868");
        slides("#ba9654", Math.round(r / 55), .68, .5, 12, 225);
        ring(.5, "#b48f50");
        slides("#a17c40", Math.round(r / 75), .45, .32, 10, 229);
        ring(.28, "#94703a");
        if (r < 500) continue;
        const jaws = frame([x, y], hash(n, 1, 233) * PI2), s = r * .19;
        drawing.add("#6e5029", [x, y], r * .4, (path) => {
            for (const side of [-1, 1]) addStrip(path, [jaws(-s * .9, side * s * .25), jaws(-s * .2, side * s * .95), jaws(s * .6, side * s * .8), jaws(s * 1.05, side * s * .12)], (t) => s * (.2 - .15 * t));
        });
    }
    return {
        x: at(53, 70)[0], y: at(53, 70)[1], reach: 5600,
        covers: inDiscs(pits.map(({ x, y, r }) => ({ x, y, r: r * 1.12 }))), paint: (ctx, area) => drawing.paint(ctx, area),
    };
}

/** Red rock that the wind has ground down to needles, all pointing the same way. */
function windCanyon(at: At, { walls }: ZoneMap): Landmark {
    const line = bent(along([at(64.6, 41), at(67.4, 37), at(70.6, 34.2), at(75, 33), at(79.4, 31.6), at(84.5, 30)], 120), 20);
    const half = (p: Point, i: number): number => 2000 * (1 + .2 * noise(p.x, p.y, 700, 241)) * Math.min(1, (i + 3) / 14, (line.length - i + 2) / 14);
    const floor = new Shape([lane(line, half)]);
    /** The nearest point of the line. */
    const nearest = (x: number, y: number): { i: number; d: number } => {
        let i = 0, square = Infinity;
        line.forEach((p, k) => {
            const own = (p.x - x) ** 2 + (p.y - y) ** 2;
            if (own < square) [i, square] = [k, own];
        });
        return { i, d: Math.sqrt(square) };
    };
    /** Whether a place lies on the red floor, at least `margin` from its edge. */
    const onFloor = (x: number, y: number, margin: number): boolean => {
        const { i, d } = nearest(x, y);
        return i > 0 && i < line.length - 1 && d < half(line[i], i) - margin;
    };
    /** Where the wind blows: along the canyon. */
    const wind = (x: number, y: number): number => {
        const { i } = nearest(x, y), a = line[Math.max(0, i - 3)], b = line[Math.min(line.length - 1, i + 3)];
        return Math.atan2(b.y - a.y, b.x - a.x);
    };
    const [cx, cy] = at(74.5, 34.5), drawing = new Drawing(), groups: Disc[] = [];
    // Groups of needles that lean with the wind, banded like the walls
    scatter({ l: cx - 5600, r: cx + 5600, t: cy - 3600, b: cy + 3600 }, 640, 243, 0, (x, y, random) => {
        const size = .7 + .5 * random(0) ** 1.5, r = 270 * size;
        if (random(1) < .2 || !onFloor(x, y, 100) || walls.isWall(x, y) || walls.near(x, y, r + 60) || groups.some((g) => Math.hypot(g.x - x, g.y - y) < g.r + r + 170)) return;
        groups.push({ x, y, r });
        const n = 2 + Math.floor(random(2) * 2.6), foot = y + 170 * size;
        const spires = Array.from({ length: n }, (_, k) => ({ k, off: ((k + .5) / n - .5) * 330 * size + 40 * (random(10 + k) - .5), height: (k === Math.floor(random(3) * n) ? 560 : 260 + 190 * random(20 + k)) * size }));
        for (const { k, off, height } of spires.sort((p, q) => q.height - p.height)) {
            const wide = (38 + 18 * random(30 + k)) * size, lean = .02 + .1 * random(40 + k), px = x + off, py = foot + 34 * size * (random(50 + k) - .5);
            const cut = (i: number): number => .82 + .36 * random(60 + 10 * k + i);
            /** Both sides from the foot to the tip: thin at the waist, where the wind carries the most sand. */
            const profile = [[0, 1.6], [.08, 1.1], [.22, .78], [.4, 1], [.56, .74], [.74, .66], [.9, .4]] as const;
            const edge = (side: number, i: number): Spot => {
                const [h, w] = profile[i];
                return [px + h * height * lean + side * wide * w * cut(side > 0 ? i : i + 7), py - h * height];
            };
            const tip: Spot = [px + height * lean + 8, py - height], left = profile.map((_, i) => edge(-1, i)), right = profile.map((_, i) => edge(1, i));
            const [body, band] = k % 2 ? ["#cf9763", "#bd8352"] : ["#c78d59", "#b57a4a"];
            drawing.add(body, [x, y], r * 2.4, closed([...left, tip, ...right.reverse()]));
            right.reverse();
            drawing.add(band, [x, y], r * 2.4, (path) => {
                for (const [i, share] of [[1, .8], [3, .7], [5, .8]] as const) {
                    const mix = (p: Spot, q: Spot): Spot => [p[0] + (q[0] - p[0]) * share, p[1] + (q[1] - p[1]) * share];
                    closed([left[i], mix(left[i], left[i + 1]), mix(right[i], right[i + 1]), right[i]])(path);
                }
            });
        }
        // Sand and rubble at their feet, blown away to one side
        drawing.add("#e8c492", [x, y], r * 2.4, rounded([
            [x - 240 * size, foot + 22 * size], [x - 150 * size, foot - 12 * size], [x, foot + 6 * size], [x + 170 * size, foot - 16 * size], [x + 560 * size, foot - 116 * size], [x + 300 * size, foot + 20 * size], [x + 90 * size, foot + 56 * size], [x - 150 * size, foot + 58 * size],
        ]));
        drawing.add("#c78d59", [x, y], r * 2, (path) => {
            for (let k = 0; k < 5; k++) addPolygon(path, x + (random(80 + k) - .45) * 460 * size, foot + (10 + 46 * random(85 + k)) * size, 4 + k % 2, random(90 + k) * PI2, (9 + 13 * random(95 + k)) * size);
        });
    });
    const onNeedles = inDiscs(groups);
    return {
        x: cx, y: cy, reach: 7800,
        // Everything else belongs to the sand
        covers: (x, y, reach) => onFloor(x, y, -reach - 40) || onNeedles(x, y, reach),
        paintUnder(ctx, area) { patch(ctx, floor.part(area), "#dfb985", 40); },
        paint(ctx, area) {
            const light = new Path2D(), dark = new Path2D();
            scatter(area, 330, 247, 420, (x, y, random) => {
                const place = frame([x, y], wind(x, y)), length = 150 + 260 * random(0);
                if (random(1) < .25 || onNeedles(x, y, 30) || walls.isWall(x, y) || walls.near(x, y, 60)) return;
                if (!onFloor(...place(-length, 0), 60) || !onFloor(...place(length, 0), 60)) return;
                addStrip(random(2) < .5 ? light : dark, [place(-length, 0), place(-length * .3, 16 * (random(3) - .5)), place(length * .4, 20 * (random(4) - .5)), place(length, 0)], (t) => 9 * Math.sin(Math.PI * (.12 + .85 * t)));
            });
            scatter(area, 300, 250, 60, (x, y, random) => {
                if (random(0) > .6 || !onFloor(x, y, 90) || onNeedles(x, y, 40) || walls.isWall(x, y) || walls.near(x, y, 70)) return;
                for (let k = 0; k < 1 + 3 * random(1); k++) {
                    addPolygon(random(2 + k) < .6 ? dark : light, x + 90 * (random(5 + k) - .5), y + 90 * (random(8 + k) - .5), 4 + Math.floor(2 * random(11 + k)), random(14 + k) * PI2, 7 + 15 * random(17 + k) ** 2);
                }
            });
            fill(ctx, light, "#eac898");
            fill(ctx, dark, "#d0a670");
            drawing.paint(ctx, area);
        },
    };
}

/** A sheet of ice polished by skates, with boats that never got out again. */
function frozenLake(at: At, { shores }: ZoneMap): Landmark {
    const [cx, cy] = at(44.8, 16.4), drawing = new Drawing();
    const sheet = new Shape([Array.from({ length: 110 }, (_, i) => {
        const a = i * PI2 / 110;
        return wave(cx + 4550 * Math.cos(a), cy + 3950 * Math.sin(a), 2.1);
    })]);
    const inside = (x: number, y: number, reach: number): boolean => ((x - cx) / (4500 + reach)) ** 2 + ((y - cy) / (3900 + reach)) ** 2 < 1;
    const wet = (points: readonly Spot[], reach: number): boolean => points.some(([x, y]) => shores.isWall(x, y) || shores.near(x, y, reach));
    // What skates leave: long bows, loops and eights, always two lines
    for (let k = 0; k < 60; k++) {
        const random = (n: number): number => hash(k, n, 251), a = random(0) * PI2, d = Math.sqrt(random(1));
        const start: Spot = [cx + d * 3700 * Math.cos(a), cy + d * 3100 * Math.sin(a)], place = frame(start, random(2) * PI2), kind = random(3), size = 260 + 330 * random(4);
        const trace = (offset: number): Spot[] => Array.from({ length: 33 }, (_, i): Spot => {
            const t = i / 32;
            if (kind < .3) return place((size + offset) * Math.sin(t * PI2), (size * .52 + offset) * Math.sin(2 * t * PI2));
            if (kind < .6) return place((size * 2.4) * (t - .5) - (size * .55 + offset) * Math.sin(t * PI2 * 1.5), (size * .55 + offset) * Math.cos(t * PI2 * 1.5));
            return place(size * 3.6 * (t - .5), size * .62 * Math.sin((t - .5) * 4.4) + offset);
        });
        const lines = [trace(-15), trace(15)];
        if (wet(lines[0], 90) || !lines[0].every(([x, y]) => inside(x, y, -260))) continue;
        for (const points of lines) drawing.add("#e4eff5", start, size * 2.6, (path) => addCurve(path, points), 8);
    }
    const boats: Disc[] = [];
    for (const [n, [col, row, angle, size]] of ([[44.9, 17.5, .45, 1.05], [46.6, 11.3, -.4, 1], [52.3, 14.7, 2.2, .95], [38.2, 20.9, 1.2, 1], [45.9, 22.8, 2.9, .9]] as const).entries()) {
        const middle = at(col, row), local = frame(middle, angle), place = (u: number, v: number): Spot => local(u * size, v * size);
        const hull = (s: number, bow: number): Spot[] => mirrored([[bow, 0], [bow * .62, -s * .74], [bow * .1, -s], [-bow * .6, -s * .86], [-bow * .92, -s * .5]]).map(([u, v]) => place(u, v));
        // The ice around it has cracked
        drawing.add("#9fbfd0", middle, 760 * size, (path) => {
            for (let k = 0; k < 7; k++) {
                const a = (k + .6 * hash(n, k, 255)) * PI2 / 7, r = 380 + 230 * hash(n, k, 256), out = (d: number, off: number): Spot => place(d * Math.cos(a) - off * Math.sin(a), d * .72 * Math.sin(a) + off * Math.cos(a));
                addLine(path, [out(200, 0), out(r * .7, 34 * (hash(n, k, 257) - .5)), out(r, 90 * (hash(n, k, 258) - .5))]);
            }
        }, 8);
        drawing.add("#edf4f8", middle, 420 * size, (path) => addLoop(path, hull(178, 372).map(([x, y]) => wave(x, y, .25))));
        drawing.add("#7d6a58", middle, 340 * size, rounded(hull(128, 310)));
        drawing.add("#a08b75", middle, 300 * size, rounded(hull(100, 268)));
        drawing.add("#7d6a58", middle, 300 * size, (path) => {
            for (const u of [-150, -20, 110]) closed([place(u - 19, -92), place(u + 19, -92), place(u + 19, 92), place(u - 19, 92)])(path);
        });
        // Snow has filled one end; an oar lies beside it
        drawing.add("#edf4f8", middle, 420 * size, (path) => addLoop(path, blob(...place(-215, 25), 128 * size, 259 + n)));
        drawing.add("#8f7a63", middle, 460 * size, (path) => {
            addStrip(path, [place(-60, 215), place(90, 235), place(240, 262)], () => 9 * size);
            closed([place(225, 236), place(330, 252), place(326, 300), place(222, 282)])(path);
        });
        boats.push({ x: middle[0], y: middle[1], r: 440 * size });
    }
    const onBoats = inDiscs(boats);
    return {
        x: cx, y: cy, reach: 5400,
        // The ice of the lake is swept clean but for its own cracks
        covers: (x, y, reach) => onBoats(x, y, reach) || inside(x, y, 0) && hash(Math.round(x), Math.round(y), 254) < .72,
        paint(ctx, area) {
            const part = sheet.part(area);
            if (part && !part.full) stroke(ctx, part.path, "#edf4f8", 130);
            patch(ctx, part, "#b9d5e4", 0);
            drawing.paint(ctx, area);
        },
    };
}

/** Violet ice with crystals growing out of the ground. */
function crystalHollow(x: number, y: number, { walls, at: cellAt }: ZoneMap): Landmark {
    const own = (px: number, py: number): boolean => cellAt(px, py)?.area?.name?.en === "Crystal Hollow";
    const floor = new Shape([Array.from({ length: 90 }, (_, i) => {
        const a = i * PI2 / 90;
        return wave(x + 4700 * Math.cos(a), y + 4300 * Math.sin(a), 2.3);
    })]);
    const drawing = new Drawing(), clusters: Disc[] = [];
    const FACES = [["#a9b6e4", "#bfcaee", "#dbe2f8"], ["#bba9e0", "#cfc0ea", "#e6dcf6"], ["#9ccbe2", "#b7dceb", "#d9eef6"]];
    scatter({ l: x - 4600, r: x + 4600, t: y - 4200, b: y + 4200 }, 1020, 261, 0, (px, py, random) => {
        const size = .7 + .75 * random(0), r = 340 * size;
        if (!own(px, py) || walls.isWall(px, py) || walls.near(px, py, r + 60) || clusters.some((c) => Math.hypot(c.x - px, c.y - py) < c.r + r + 60)) return;
        clusters.push({ x: px, y: py, r });
        const n = 4 + Math.floor(random(1) * 3), up = -Math.PI / 2 + 1.1 * (random(2) - .5), foot = frame([px, py + 90 * size], up);
        const shards = Array.from({ length: n }, (_, k) => {
            const lean = ((k + .5) / n - .5) * 1.9 + .2 * (random(10 + k) - .5);
            return { lean, length: (430 - 190 * Math.abs(lean) + 70 * random(20 + k)) * size, k };
        });
        // Those that lean furthest stand at the back
        for (const { lean, length, k } of shards.sort((p, q) => Math.abs(q.lean) - Math.abs(p.lean))) {
            const from = foot(0, lean * 95 * size), place = frame(from, up + lean), half = length * (.13 + .04 * random(30 + k)), split = half * (.5 * random(50 + k) - .1), [left, right, tip] = FACES[Math.floor(random(40 + k) * 2.6)];
            drawing.add(left, [px, py], r * 1.7, closed([place(0, -half * .8), place(length * .74, -half), place(length, split * .4), place(length * .7, split), place(0, split)]));
            drawing.add(right, [px, py], r * 1.7, closed([place(0, split), place(length * .7, split), place(length, split * .4), place(length * .78, half), place(0, half * .8)]));
            drawing.add(tip, [px, py], r * 1.7, closed([place(length * .74, -half), place(length, split * .4), place(length * .7, split)]));
        }
        // Broken ice around the foot
        drawing.add("#dfe6f4", [px, py], r * 1.4, (path) => {
            for (let k = 0; k < 9; k++) {
                const [qx, qy] = foot((random(60 + k) - .5) * 70 * size, ((k + .5) / 9 - .5) * 460 * size);
                addPolygon(path, qx, qy, 5, random(70 + k) * PI2, (i) => (34 + 26 * random(80 + k)) * size * (.75 + .5 * random(90 + 5 * k + i)));
            }
        });
    });
    const onClusters = inDiscs(clusters);
    return {
        x, y, reach: 5600,
        covers: (px, py, reach) => own(px, py) || onClusters(px, py, reach),
        paint(ctx, area) {
            const part = floor.part(area);
            if (!part) return;
            patch(ctx, part, "#c5d3e8", 40);
            ctx.save();
            if (!part.full) ctx.clip(part.path);
            paintFacets(ctx, area, 390, 264, ["#bdcce3", "#cedaec", "#c9cfe9"]);
            ctx.restore();
            drawing.paint(ctx, area);
        },
    };
}

/** Mushrooms so large that one sees little but their caps, and the threads they grow from. */
function sporeWood(at: At, { shores }: ZoneMap): Landmark {
    const caps = ([
        [46.3, 83.2, 430], [48.1, 84.6, 330], [45, 85.4, 290], [51.6, 86.4, 460], [53.4, 84.4, 340], [50.2, 88.7, 320], [47.4, 88.6, 370], [52.9, 89.4, 260],
        [49.8, 80.6, 300], [46.4, 80, 250], [55.6, 87.4, 270], [39.4, 86.6, 330], [37.6, 87.8, 240], [34.4, 86.6, 270],
    ] as const).map(([col, row, r], n) => ({ x: at(col, row)[0], y: at(col, row)[1], r, n })).filter(({ x, y, r }) => !shores.isWall(x, y) && !shores.near(x, y, r + 50));
    const COLORS = [
        { gills: "#8f6b7f", folds: "#a07c8f", cap: "#b18a9c", spot: "#d6bcc5" },
        { gills: "#a27a55", folds: "#b28a64", cap: "#c49c74", spot: "#e3cba8" },
    ];
    const drawing = new Drawing();
    // Threads from cap to cap
    for (const a of caps) for (const b of caps) {
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (b.n <= a.n || d > 1500) continue;
        for (let k = 0; k < 3; k++) {
            const bend = (hash(a.n, b.n, 271 + k) - .5) * 480, middle: Spot = [(a.x + b.x) / 2, (a.y + b.y) / 2], nx = (b.y - a.y) / d, ny = (a.x - b.x) / d;
            drawing.add("#b9bd86", middle, d / 2 + 260, (path) => addCurve(path, [[a.x, a.y], [a.x + (b.x - a.x) * .3 + nx * bend, a.y + (b.y - a.y) * .3 + ny * bend], [a.x + (b.x - a.x) * .7 - nx * bend * .5, a.y + (b.y - a.y) * .7 - ny * bend * .5], [b.x, b.y]]), k ? 7 : 12);
        }
    }
    for (const { x, y, r, n } of caps) drawing.add("#b9bd86", [x, y], r * 1.8, (path) => {
        for (let k = 0; k < 11; k++) {
            const a = (k + .7 * hash(n, k, 275)) * PI2 / 11, d = r * (1.25 + .4 * hash(n, k, 276)), off = (hash(n, k, 277) - .5) * .5;
            addCurve(path, [[x, y], [x + r * 1.05 * Math.cos(a), y + r * 1.05 * Math.sin(a)], [x + d * Math.cos(a + off), y + d * Math.sin(a + off)]]);
        }
    }, 8);
    for (const { x, y, r, n } of caps) {
        const { gills, folds, cap, spot } = COLORS[hash(n, 1, 278) < .68 ? 0 : 1];
        const rim = (share: number, seed: number) => (path: Path2D): void => addLoop(path, Array.from({ length: 36 }, (_, i) => {
            const a = i * PI2 / 36, d = r * share * (1 + .05 * Math.sin(3 * a + n) + .035 * Math.sin(7 * a + 2 * n + seed));
            return { x: x + d * Math.cos(a), y: y + d * Math.sin(a) };
        }));
        drawing.add(gills, [x, y], r * 1.12, rim(1, 0));
        drawing.add(folds, [x, y], r * 1.1, (path) => {
            for (let k = 0; k < 40; k++) addLine(path, [[x + r * .8 * Math.cos(k * PI2 / 40), y + r * .8 * Math.sin(k * PI2 / 40)], [x + r * .93 * Math.cos(k * PI2 / 40), y + r * .93 * Math.sin(k * PI2 / 40)]]);
        }, 12);
        drawing.add(cap, [x, y], r, rim(.84, .5));
        drawing.add(spot, [x, y], r, (path) => {
            for (let k = 0; k < 11; k++) {
                const a = k * 2.4 + n, d = r * .7 * Math.sqrt((k + .4) / 11), size = r * (.115 - .055 * k / 11) * (.75 + .5 * hash(n, k, 279));
                addPebble(path, x + d * Math.cos(a), y + d * Math.sin(a), size, (i) => hash(n * 20 + k, i, 280));
            }
        });
    }
    const onCaps = inDiscs(caps.map(({ x, y, r }) => ({ x, y, r: r * 1.15 })));
    const [mx, my] = at(46, 85);
    return {
        x: mx, y: my, reach: 7000, covers: onCaps,
        paint(ctx, area) {
            drawing.paint(ctx, area);
            // Spores that have settled around them
            const spores = new Path2D();
            scatter(area, 95, 281, 20, (x, y, random) => {
                const near = Math.min(...caps.map((c) => Math.hypot(c.x - x, c.y - y) - c.r));
                if (near > 25 && random(0) < .55 - near / 900) addEllipse(spores, x, y, 5 + 6 * random(1), 5 + 6 * random(1));
            });
            fill(ctx, spores, "#d3c3a0");
        },
    };
}

/** Three gates across the narrow way to the Boss, all of them broken open, and the paved road through them. */
function strait(at: At, { walls }: ZoneMap): Landmark {
    const road = bent(along([at(62.6, 52.6), at(66, 52), at(70.6, 51.4), at(75, 51.8), at(78.4, 51.2)], 100), 14), drawing = new Drawing(), discs: Disc[] = [];
    const STONE = ["#cdb58a", "#bfa679"], WOOD = ["#a87b4b", "#96693d"], IRON = "#6f665c";
    const free = ([x, y]: Spot, reach: number): boolean => !walls.isWall(x, y) && !walls.near(x, y, reach);
    // Slabs of the road, more of them near the gates
    for (let i = 1; i < road.length - 1; i += 2) for (let row = -2; row <= 2; row++) {
        const a = Math.atan2(road[i + 1].y - road[i - 1].y, road[i + 1].x - road[i - 1].x), place = frame([road[i].x, road[i].y], a + .06 * (hash(i, row, 291) - .5));
        if (hash(i, row, 292) < .24 + .16 * Math.abs(row)) continue;
        const u = row % 2 ? 50 : 0, v = row * 126, w = 91 - 8 * hash(i, row, 293), middle = place(u, v);
        drawing.add(STONE[hash(i, row, 294) < .5 ? 0 : 1], middle, 130, closed([place(u - w, v - 55), place(u + w - 6, v - 52), place(u + w, v + 53), place(u - w + 5, v + 56)]));
        discs.push({ x: middle[0], y: middle[1], r: 100 });
    }
    for (const [n, [col, row, lean]] of ([[66.6, 51.9, .12], [70.8, 51.4, -.06], [75.2, 51.8, .1]] as const).entries()) {
        const middle = at(col, row), place = frame(middle, lean);
        // From wall to wall
        const reach = (side: number): number => {
            let v = 0;
            while (v < 3000 && !walls.isWall(...place(0, side * v))) v += 20;
            return v;
        };
        const [top, bottom] = [-reach(-1), reach(1)], length = bottom - top, count = Math.round(length / 170);
        for (let k = 0; k < count; k++) for (const side of [-1, 1]) {
            const v = top + (k + .5) * length / count + (side > 0 ? 40 : -40);
            // Nothing is left of the wall beside the gate but its lowest stones
            if (Math.abs(v) < 330 || hash(k, n * 2 + side, 295) < .34) continue;
            const h = length / count / 2 - 8;
            drawing.add(STONE[hash(k, n * 2 + side, 296) < .5 ? 0 : 1], place(side * 68, v), 160, closed([place(side * 68 - 58, v - h), place(side * 68 + 60, v - h + 4), place(side * 68 + 57, v + h), place(side * 68 - 60, v + h - 5)]));
        }
        // The sockets of the posts
        for (const v of [-430, 430]) {
            drawing.add("#a78c5f", place(0, v), 190, closed([place(-125, v - 105), place(125, v - 100), place(120, v + 105), place(-120, v + 100)]));
            drawing.add("#8a7049", place(0, v), 120, closed([place(-62, v - 55), place(64, v - 58), place(60, v + 57), place(-60, v + 55)]));
        }
        // One leaf lies where it fell, of the other only planks are left
        const flip = n % 2 ? -1 : 1, leaf = frame(place(420, flip * 470), lean + flip * (.35 + .25 * hash(n, 1, 297)));
        for (let k = 0; k < 5; k++) {
            const v = (k - 2) * 92, cut = hash(n, k, 298) * 150;
            drawing.add(WOOD[k % 2], leaf(0, 0), 520, closed([leaf(-330, v - 42), leaf(330 - cut, v - 42), leaf(300 - cut, v - 8), leaf(345 - cut, v + 42), leaf(-330, v + 42)]));
        }
        drawing.add(IRON, leaf(0, 0), 520, (path) => {
            for (const u of [-225, 60]) closed([leaf(u - 20, -238), leaf(u + 20, -238), leaf(u + 20, 238), leaf(u - 20, 238)])(path);
        });
        discs.push(...[-200, 200].map((u) => ({ x: leaf(u, 0)[0], y: leaf(u, 0)[1], r: 290 })));
        for (let k = 0; k < 6; k++) {
            const spot = place(260 + 640 * hash(n, k, 299), -flip * (260 + 560 * hash(n, k, 300))), plank = frame(spot, hash(n, k, 301) * PI2), half = 110 + 130 * hash(n, k, 302);
            if (!free(spot, half + 50)) continue;
            drawing.add(WOOD[k % 2], spot, half + 40, closed([plank(-half, -30), plank(half - 40, -30), plank(half - 10, -6), plank(half - 30, 8), plank(half, 30), plank(-half + 20, 30), plank(-half - 14, 4)]));
            discs.push({ x: spot[0], y: spot[1], r: half });
        }
        for (let v = top + 100; v < bottom; v += 200) discs.push({ x: place(0, v)[0], y: place(0, v)[1], r: 190 });
        // Sand has covered some of it
        for (const [k, v] of [top + 300, bottom - 380].entries()) drift(drawing, place(-60 + 120 * k, v), 330, 303 + 2 * n + k);
    }
    return { x: at(70.6, 51.6)[0], y: at(70.6, 51.6)[1], reach: 5200, covers: inDiscs(discs), paint: (ctx, area) => drawing.paint(ctx, area) };
}

/** A pyramid that has sunk into the sand: square rings of stone, one inside the other, around the sign of the Boss. */
function sunkenPyramid(x: number, y: number, radius: number, map: ZoneMap): Landmark {
    const TURN = .16, place = frame([x, y], TURN), drawing = new Drawing();
    const square = (half: number, strength = .35): Shape => smooth(along([place(-half, -half), place(half, -half), place(half, half), place(-half, half)], 90, true), strength);
    // Half its width: a little less than the Boss sees
    const HALF = radius * .92;
    const terraces = [
        { shape: square(HALF), color: "#d6bb84" },
        { shape: square(HALF * .7), color: "#cbae78" },
        { shape: square(HALF * .4), color: "#bfa16d" },
    ];
    const LIGHT = "#e2cfa3", DARK = "#d3bd8f";
    let count = 0;
    /** A row of blocks along all four sides of a square; some are missing. */
    const ring = (half: number, depth: number, blocks: number, missing: number): void => {
        const step = 2 * half / blocks;
        for (let side = 0; side < 4; side++) for (let k = 0; k < blocks; k++) {
            const n = count++, roll = hash(n, 1, 311);
            if (roll < missing) continue;
            const off = (i: number): number => (hash(n, i, 312) - .5) * 14, u = -half + k * step + depth / 2, turned = frame([x, y], TURN + side * Math.PI / 2);
            const spots: Spot[] = [[u + 9, -half - depth / 2 + 9], [u + step - 9, -half - depth / 2 + 9], [u + step - 9, -half + depth / 2 - 9], [u + 9, -half + depth / 2 - 9]];
            drawing.add(roll < .55 + missing / 2 ? LIGHT : DARK, turned(u + step / 2, -half), step, closed(spots.map(([a, b], i) => turned(a + off(i), b + off(i + 4)))));
        }
    };
    // The edges that ran up to the top
    drawing.add("#b99a65", [x, y], HALF * 1.5, (path) => {
        for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) addLine(path, [place(u * 330, v * 330), place(u * (HALF * .7 - 150), v * (HALF * .7 - 150))]);
    }, 26);
    ring(HALF - 120, 215, 16, .13);
    ring(HALF * .7 - 90, 170, 13, .1);
    ring(HALF * .4 - 75, 140, 8, .06);
    const sign = closed([place(-190, -190), place(190, -190), place(190, 190), place(-190, 190)]);
    const seal = new Path2D(), inner = new Path2D();
    sign(seal);
    addPolygon(inner, x, y, 4, TURN, 105);
    // Drifts over two corners and here and there on the edge
    const drifts = ([[-.98, .9, 620], [-.62, 1.04, 380], [1.02, -.84, 560], [.92, -.5, 330], [.35, 1.03, 300], [-.3, -1.04, 340], [1.04, .5, 280]] as const)
        .map(([u, v, r], n) => ({ spot: place(u * HALF, v * HALF), r, n }));
    for (const { spot, r, n } of drifts) drift(drawing, spot, r * 1.5, 316 + n);
    return {
        x, y, reach: radius * 1.6,
        covers(px, py, reach) {
            const dx = px - x, dy = py - y, u = dx * Math.cos(TURN) + dy * Math.sin(TURN), v = dy * Math.cos(TURN) - dx * Math.sin(TURN);
            return Math.max(Math.abs(u), Math.abs(v)) < HALF + reach + 50;
        },
        paint(ctx, area) {
            for (const [i, { shape, color }] of terraces.entries()) patch(ctx, shape.part(area), color, i ? 0 : 30);
            const dark = new Path2D(), light = new Path2D();
            scatter(area, 230, 313, 30, (px, py, random) => {
                if (Math.hypot(px - x, py - y) < HALF * .95 && map.inBossArena(px, py)) addPebble(random(0) < .5 ? dark : light, px, py, 8 + 11 * random(1), (i) => random(2 + i));
            });
            fill(ctx, dark, "#b89a66");
            fill(ctx, light, "#dcc593");
            drawing.paint(ctx, area);
            if (outside(area, x, y, 330)) return;
            stroke(ctx, seal, "#9c5b45", 44);
            fill(ctx, inner, "#9c5b45");
        },
    };
}

/** By the names of the spawn areas. */
export const WASTES_LANDMARKS: LandmarkMakers = {
    "Camp": (_, at, { checkpoints: [start] }) => camp(start, at),
    "Great Basin": (_, at) => sandSea(at),
    "Antlion Pits": (_, at) => antlionPits(at),
    "Wind Canyon": (_, at, map) => windCanyon(at, map),
    "Frozen Lake": (_, at, map) => frozenLake(at, map),
    "Crystal Hollow": ([x, y], _, map) => crystalHollow(x, y, map),
    "Spore Wood": (_, at, map) => sporeWood(at, map),
    "The Strait": (_, at, map) => strait(at, map),
    "Boss Arena": (_, _at, map) => sunkenPyramid(map.boss.x, map.boss.y, map.boss.radius, map),
};
