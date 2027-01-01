import type { Point } from "../../../shared/src/wallOutline";
import { hash, noise, wave } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { dressing, type Prop } from "./dressing";
import { driftwood, fallenTrunk, finds, ripples, scree, tideLine, woodRoots } from "./fieldsLandmarks";
import { caughtAir, frostFlowers, frozenHole, hairCracks, iceSplinters, pressureRidge, snowDrift } from "./frozenseaLandmarks";
import { addBlade, addCurve, addEllipse, addLine, addLoop, addPebble, addPolygon, addStrip, paintFacets, scatter, Shape, type WorldRect } from "./groundShapes";
import { along, bent, blob, CELL, closed, Drawing, fill, frame, inDiscs, nearTo, patch, PI2, smooth, stroke, trodden, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";

const SAND = "#e6cd92";

/** The points on both sides of the first coordinate, once around. */
const mirrored = (half: readonly Spot[]): Spot[] => [...half, ...half.filter(([, v]) => v !== 0).map(([u, v]): Spot => [u, -v]).reverse()];
const quad = (own: (u: number, v: number) => Spot, l: number, t: number, r: number, b: number) => closed([own(l, t), own(r, t), own(r, b), own(l, b)]);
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
const outside = ({ l, t, r, b }: WorldRect, x: number, y: number, reach: number): boolean => x - reach > r || x + reach < l || y - reach > b || y + reach < t;

/** The walls that stand free around `(x, y)`, up to `reach` away: the middle and half the width of each. */
function freeWalls(x: number, y: number, reach: number, { walls }: ZoneMap): Disc[] {
    return walls.loops.flatMap((loop) => {
        const xs = loop.map((p) => p.x), ys = loop.map((p) => p.y), l = Math.min(...xs), t = Math.min(...ys), w = Math.max(...xs) - l, h = Math.max(...ys) - t;
        const disc = { x: l + w / 2, y: t + h / 2, r: Math.max(w, h) / 2 };
        return disc.r < 4 * CELL && Math.hypot(disc.x - x, disc.y - y) < reach ? [disc] : [];
    });
}

/** The camp of a caravan: awnings and rugs around a fire, and the ruts of its carts that lead out into the sand. */
function camp(start: Point): Landmark {
    const { x, y } = start, drawing = new Drawing();
    const rel = (dc: number, dr: number): Spot => [x + dc * CELL, y + dr * CELL];
    const track = bent(along([[x, y], rel(5.5, .3), rel(11.5, -.2), rel(17, -.5), rel(21.5, .3)], 90), 24).map((p) => wave(p.x, p.y, .8));
    const soil = trodden([track.slice(0, Math.round(track.length * .72))], [{ x, y, r: 750 }], 155, { base: "#d8ba7c", dark: "#cbac6e", light: "#e5cb92" });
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
    const rug = (dc: number, dr: number, angle: number, w: number, h: number, base: string, band: string, sign: string): void => {
        const middle = rel(dc, dr), place = frame(middle, angle), reach = Math.hypot(w, h) + 40;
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
    rug(-2.8, 1.8, .28, 250, 145, "#b9694f", "#e0bd72", "#ecd9ab");
    rug(1.8, -2.5, -.3, 230, 130, "#6f8f92", "#e4d3a8", "#dcb968");
    rug(.8, 3.4, .08, 265, 140, "#c9974c", "#a5603f", "#efdcae");
    rug(-5.6, .2, 1.35, 215, 125, "#8a6a86", "#e0c487", "#d9b7a4");
    /** An awning from above: pieces of cloth in two colours around a pole, with a scalloped hem. */
    const awning = (dc: number, dr: number, r: number, turn: number, light: string, dark: string): void => {
        const middle = rel(dc, dr), n = 12;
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
    awning(-3.6, -2.2, 360, .1, "#f0e5c8", "#d5ab5e");
    awning(4.4, -2.6, 320, .3, "#f0e5c8", "#8fa9a0");
    awning(-4, 4.4, 330, .2, "#f0e5c8", "#ad8d9f");
    awning(4.6, 4.2, 300, .45, "#f0e5c8", "#c98967");
    const fire = rel(3.4, 2.2), logs = frame(fire, .4);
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
    for (const [dc, dr, turn] of [[7.2, -1.6, .3], [-.8, -4.4, 1.4]]) {
        const wheel = rel(dc, dr);
        drawing.add("#a67c4c", wheel, 110, (path) => {
            path.moveTo(wheel[0] + 92 * Math.cos(turn), wheel[1] + 92 * Math.sin(turn));
            path.arc(...wheel, 92, turn, turn + 4.6);
            for (let k = 0; k < 6; k++) addLine(path, [wheel, [wheel[0] + 88 * Math.cos(turn + .2 + k * .84), wheel[1] + 88 * Math.sin(turn + .2 + k * .84)]]);
        }, 14);
        drawing.add("#8a6238", wheel, 30, (path) => addEllipse(path, ...wheel, 20, 20));
    }
    const discs = [[-2.8, 1.8, 295], [1.8, -2.5, 275], [.8, 3.4, 305], [-5.6, .2, 255], [-3.6, -2.2, 380], [4.4, -2.6, 340], [-4, 4.4, 350], [4.6, 4.2, 320], [3.4, 2.2, 160], [7.2, -1.6, 110], [-.8, -4.4, 110]]
        .map(([dc, dr, r]) => ({ x: rel(dc, dr)[0], y: rel(dc, dr)[1], r }));
    const onDiscs = inDiscs(discs), onRoad = nearTo(track);
    return {
        x: x + 8 * CELL, y, reach: 8200,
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

/** Skeletons and wrecks between the crescent dunes of the Great Basin. */
function sandSea(x: number, y: number): Landmark {
    const ax = Math.round(x / CELL) * CELL, ay = Math.round(y / CELL) * CELL;
    const rel = (dc: number, dr: number): Spot => [ax + dc * CELL, ay + dr * CELL];
    const drawing = new Drawing();
    const discs = [
        ...skeleton(drawing, rel(-1.5, 6.5), -1.55, .65, 5),
        ...wreck(drawing, rel(17.5, -1), -.55),
        ...skeleton(drawing, rel(21, -18.5), .25, 1.05, 3),
        ...skeleton(drawing, rel(38.5, 5.5), -1.35, .95, 8),
        ...wreck(drawing, rel(58.5, -1), .4),
        ...skeleton(drawing, rel(39, 20.5), -.25, .72, 11),
        ...skeleton(drawing, rel(49, -12.5), -1.55, .72, 14),
        ...skeleton(drawing, rel(19.5, 19), -1.5, .75, 17),
    ];
    return { x: ax + 29 * CELL, y: ay + .5 * CELL, reach: 18000, covers: inDiscs(discs), paint: (ctx, area) => drawing.paint(ctx, area) };
}

/** Funnels in the sand, with the jaws of what waits at the bottom. */
function antlionPits(x: number, y: number): Landmark {
    const ax = Math.round(x / CELL) * CELL, ay = Math.round(y / CELL) * CELL;
    const rel = (dc: number, dr: number): Spot => [ax + dc * CELL, ay + dr * CELL];
    const pits = ([
        [-14.5, -9.8, 880], [-14.5, -5.6, 880], [-8.8, -3.8, 620], [-20.8, 0, 620], [-14.5, 5.2, 740],
        [-3, 1, 820], [6.5, -2.4, 1120], [1.6, 3.5, 580], [11.2, 3.6, 620], [16, .5, 950],
        [24.2, -3.8, 900], [25.6, 4.5, 560], [28.6, .5, 540],
    ] as const).map(([dc, dr, r], n) => ({ x: rel(dc, dr)[0], y: rel(dc, dr)[1], r, n }));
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
        x: ax + 4 * CELL, y: ay - CELL, reach: 13800,
        covers: inDiscs(pits.map(({ x, y, r }) => ({ x, y, r: r * 1.12 }))), paint: (ctx, area) => drawing.paint(ctx, area),
    };
}

/** Red rock that the wind has ground down to needles, all pointing the same way. */
function windCanyon(x: number, y: number, { walls, at: cellAt, checkpoints }: ZoneMap): Landmark {
    const cx = Math.round(x / CELL) * CELL, cy = Math.round(y / CELL) * CELL;
    const rel = (dc: number, dr: number): Spot => [cx + dc * CELL, cy + dr * CELL];
    const own = (px: number, py: number): boolean => cellAt(px, py)?.area?.name?.en === "Wind Canyon";
    const onFloor = (px: number, py: number, margin: number): boolean =>
        own(px, py) && own(px + margin, py) && own(px - margin, py) && own(px, py + margin) && own(px, py - margin);
    const floor = smooth(along([
        rel(-26, -12), rel(-15, -16), rel(18, -15), rel(23, -10), rel(22, -4),
        rel(14, 10), rel(9, 18), rel(1, 18), rel(-14, 10), rel(-26, 2),
    ], 160, true), 1.6);
    /** Where the wind blows: along the carved ribs of the canyon (~20 degrees). */
    const wind = (px: number, py: number): number => .33 + .09 * noise(px, py, 2400, 242);
    const drawing = new Drawing(), groups: Disc[] = [];
    // Groups of needles that lean with the wind, banded like the walls
    scatter({ l: cx - 13500, r: cx + 13500, t: cy - 8500, b: cy + 10500 }, 780, 243, 0, (px, py, random) => {
        const size = .7 + .5 * random(0) ** 1.5, r = 270 * size;
        if (random(1) < .22 || !onFloor(px, py, 100) || walls.isWall(px, py) || walls.near(px, py, r + 60)) return;
        if (checkpoints.some((c) => Math.hypot(c.x - px, c.y - py) < r + 520)) return;
        if (groups.some((g) => Math.hypot(g.x - px, g.y - py) < g.r + r + 180)) return;
        groups.push({ x: px, y: py, r });
        const n = 2 + Math.floor(random(2) * 2.6), foot = py + 170 * size;
        const spires = Array.from({ length: n }, (_, k) => ({ k, off: ((k + .5) / n - .5) * 330 * size + 40 * (random(10 + k) - .5), height: (k === Math.floor(random(3) * n) ? 560 : 260 + 190 * random(20 + k)) * size }));
        for (const { k, off, height } of spires.sort((p, q) => q.height - p.height)) {
            const wide = (38 + 18 * random(30 + k)) * size, lean = .02 + .1 * random(40 + k), sx = px + off, sy = foot + 34 * size * (random(50 + k) - .5);
            const cut = (i: number): number => .82 + .36 * random(60 + 10 * k + i);
            /** Both sides from the foot to the tip: thin at the waist, where the wind carries the most sand. */
            const profile = [[0, 1.6], [.08, 1.1], [.22, .78], [.4, 1], [.56, .74], [.74, .66], [.9, .4]] as const;
            const edge = (side: number, i: number): Spot => {
                const [h, w] = profile[i];
                return [sx + h * height * lean + side * wide * w * cut(side > 0 ? i : i + 7), sy - h * height];
            };
            const tip: Spot = [sx + height * lean + 8, sy - height], left = profile.map((_, i) => edge(-1, i)), right = profile.map((_, i) => edge(1, i));
            const [body, band] = k % 2 ? ["#cf9763", "#bd8352"] : ["#c78d59", "#b57a4a"];
            drawing.add(body, [px, py], r * 2.4, closed([...left, tip, ...right.reverse()]));
            right.reverse();
            drawing.add(band, [px, py], r * 2.4, (path) => {
                for (const [i, share] of [[1, .8], [3, .7], [5, .8]] as const) {
                    const mix = (p: Spot, q: Spot): Spot => [p[0] + (q[0] - p[0]) * share, p[1] + (q[1] - p[1]) * share];
                    closed([left[i], mix(left[i], left[i + 1]), mix(right[i], right[i + 1]), right[i]])(path);
                }
            });
        }
        // Sand and rubble at their feet, blown away to one side
        drawing.add("#e8c492", [px, py], r * 2.4, rounded([
            [px - 240 * size, foot + 22 * size], [px - 150 * size, foot - 12 * size], [px, foot + 6 * size], [px + 170 * size, foot - 16 * size], [px + 560 * size, foot - 116 * size], [px + 300 * size, foot + 20 * size], [px + 90 * size, foot + 56 * size], [px - 150 * size, foot + 58 * size],
        ]));
        drawing.add("#c78d59", [px, py], r * 2, (path) => {
            for (let k = 0; k < 5; k++) addPolygon(path, px + (random(80 + k) - .45) * 460 * size, foot + (10 + 46 * random(85 + k)) * size, 4 + k % 2, random(90 + k) * PI2, (9 + 13 * random(95 + k)) * size);
        });
    });
    const onNeedles = inDiscs(groups);
    return {
        x: cx, y: cy, reach: 15500,
        // Everything else belongs to the sand
        covers: (px, py, reach) => own(px, py) || onNeedles(px, py, reach),
        paintUnder(ctx, area) { patch(ctx, floor.part(area), "#dfb985", 40); },
        paint(ctx, area) {
            const light = new Path2D(), dark = new Path2D();
            scatter(area, 330, 247, 420, (px, py, random) => {
                const place = frame([px, py], wind(px, py)), length = 150 + 260 * random(0);
                if (random(1) < .25 || onNeedles(px, py, 30) || walls.isWall(px, py) || walls.near(px, py, 60)) return;
                if (!onFloor(...place(-length, 0), 60) || !onFloor(...place(length, 0), 60)) return;
                addStrip(random(2) < .5 ? light : dark, [place(-length, 0), place(-length * .3, 16 * (random(3) - .5)), place(length * .4, 20 * (random(4) - .5)), place(length, 0)], (t) => 9 * Math.sin(Math.PI * (.12 + .85 * t)));
            });
            scatter(area, 300, 250, 60, (px, py, random) => {
                if (random(0) > .6 || !onFloor(px, py, 90) || onNeedles(px, py, 40) || walls.isWall(px, py) || walls.near(px, py, 70)) return;
                for (let k = 0; k < 1 + 3 * random(1); k++) {
                    addPolygon(random(2 + k) < .6 ? dark : light, px + 90 * (random(5 + k) - .5), py + 90 * (random(8 + k) - .5), 4 + Math.floor(2 * random(11 + k)), random(14 + k) * PI2, 7 + 15 * random(17 + k) ** 2);
                }
            });
            fill(ctx, light, "#eac898");
            fill(ctx, dark, "#d0a670");
            drawing.paint(ctx, area);
        },
    };
}

/** A sheet of ice polished by skates, with boats that never got out again. */
function frozenLake(x: number, y: number, { shores }: ZoneMap): Landmark {
    const cx = Math.round(x / CELL) * CELL + 7 * CELL, cy = Math.round(y / CELL) * CELL + .5 * CELL;
    const rel = (dc: number, dr: number): Spot => [cx + dc * CELL, cy + dr * CELL];
    const RX = 10250, RY = 5250, drawing = new Drawing();
    const sheet = new Shape([Array.from({ length: 140 }, (_, i) => {
        const a = i * PI2 / 140;
        return wave(cx + (RX + 50) * Math.cos(a), cy + (RY + 50) * Math.sin(a), 2.1);
    })]);
    const inside = (px: number, py: number, reach: number): boolean => ((px - cx) / (RX + reach)) ** 2 + ((py - cy) / (RY + reach)) ** 2 < 1;
    const wet = (points: readonly Spot[], reach: number): boolean => points.some(([px, py]) => shores.isWall(px, py) || shores.near(px, py, reach));
    // What skates leave: long bows, loops and eights, always two lines
    for (let k = 0; k < 150; k++) {
        const random = (n: number): number => hash(k, n, 251), a = random(0) * PI2, d = Math.sqrt(random(1));
        const start: Spot = [cx + d * (RX - 650) * Math.cos(a), cy + d * (RY - 650) * Math.sin(a)], place = frame(start, random(2) * PI2), kind = random(3), size = 260 + 330 * random(4);
        const trace = (offset: number): Spot[] => Array.from({ length: 33 }, (_, i): Spot => {
            const t = i / 32;
            if (kind < .3) return place((size + offset) * Math.sin(t * PI2), (size * .52 + offset) * Math.sin(2 * t * PI2));
            if (kind < .6) return place((size * 2.4) * (t - .5) - (size * .55 + offset) * Math.sin(t * PI2 * 1.5), (size * .55 + offset) * Math.cos(t * PI2 * 1.5));
            return place(size * 3.6 * (t - .5), size * .62 * Math.sin((t - .5) * 4.4) + offset);
        });
        const lines = [trace(-15), trace(15)];
        if (wet(lines[0], 90) || !lines[0].every(([px, py]) => inside(px, py, -260))) continue;
        for (const points of lines) drawing.add("#e4eff5", start, size * 2.6, (path) => addCurve(path, points), 8);
    }
    const boats: Disc[] = [];
    for (const [n, [dc, dr, angle, size]] of ([
        [-15.5, -3, .45, 1.05], [-16.5, 4, 1.15, 1], [-5.5, -7.7, -.3, 1.05], [6.5, -7.9, .25, .95],
        [17.5, -2, 1.85, 1], [15.5, 5, 2.55, .95], [3, 7.3, 3.05, 1], [-7.5, 7.5, -2.75, .95],
    ] as const).entries()) {
        const middle = rel(dc, dr), local = frame(middle, angle), place = (u: number, v: number): Spot => local(u * size, v * size);
        const hull = (s: number, bow: number): Spot[] => mirrored([[bow, 0], [bow * .62, -s * .74], [bow * .1, -s], [-bow * .6, -s * .86], [-bow * .92, -s * .5]]).map(([u, v]) => place(u, v));
        // The ice around it has cracked
        drawing.add("#9fbfd0", middle, 760 * size, (path) => {
            for (let k = 0; k < 7; k++) {
                const a = (k + .6 * hash(n, k, 255)) * PI2 / 7, r = 380 + 230 * hash(n, k, 256), out = (d: number, off: number): Spot => place(d * Math.cos(a) - off * Math.sin(a), d * .72 * Math.sin(a) + off * Math.cos(a));
                addLine(path, [out(200, 0), out(r * .7, 34 * (hash(n, k, 257) - .5)), out(r, 90 * (hash(n, k, 258) - .5))]);
            }
        }, 8);
        drawing.add("#edf4f8", middle, 420 * size, (path) => addLoop(path, hull(178, 372).map(([px, py]) => wave(px, py, .25))));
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
        x: cx, y: cy, reach: 11500,
        // The ice of the lake is swept clean but for its own cracks
        covers: (px, py, reach) => onBoats(px, py, reach) || inside(px, py, 0) && hash(Math.round(px), Math.round(py), 254) < .72,
        paint(ctx, area) {
            const part = sheet.part(area);
            if (part && !part.full) stroke(ctx, part.path, "#edf4f8", 130);
            patch(ctx, part, "#b9d5e4", 0);
            drawing.paint(ctx, area);
        },
    };
}

const FACES = [["#a9b6e4", "#bfcaee", "#dbe2f8"], ["#bba9e0", "#cfc0ea", "#e6dcf6"], ["#9ccbe2", "#b7dceb", "#d9eef6"]];
/** Violet ice with crystals growing out of the ground. */
function crystalHollow(x: number, y: number, { walls, at: cellAt, checkpoints }: ZoneMap): Landmark {
    const cx = Math.round(x / CELL) * CELL + CELL, cy = Math.round(y / CELL) * CELL - 1.5 * CELL;
    const own = (px: number, py: number): boolean => cellAt(px, py)?.area?.name?.en === "Crystal Hollow";
    const RX = 11750, RY = 6750;
    const floor = new Shape([Array.from({ length: 130 }, (_, i) => {
        const a = i * PI2 / 130;
        return wave(cx + RX * Math.cos(a), cy + RY * Math.sin(a), 2.3);
    })]);
    const drawing = new Drawing(), clusters: Disc[] = [];
    scatter({ l: cx - RX, r: cx + RX, t: cy - RY, b: cy + RY }, 1050, 261, 0, (px, py, random) => {
        const size = .7 + .75 * random(0), r = 340 * size;
        if (!own(px, py) || walls.isWall(px, py) || walls.near(px, py, r + 60)) return;
        if (checkpoints.some((c) => Math.hypot(c.x - px, c.y - py) < r + 520)) return;
        if (clusters.some((c) => Math.hypot(c.x - px, c.y - py) < c.r + r + 60)) return;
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
        x: cx, y: cy, reach: 12800,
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

const CAPS = [
    { gills: "#8f6b7f", folds: "#a07c8f", cap: "#b18a9c", spot: "#d6bcc5" },
    { gills: "#a27a55", folds: "#b28a64", cap: "#c49c74", spot: "#e3cba8" },
];
/** Mushrooms so large that one sees little but their caps, and the threads they grow from. */
function sporeWood(x: number, y: number, { shores, at: cellAt, checkpoints }: ZoneMap): Landmark {
    const cx = Math.round(x / CELL) * CELL, cy = Math.round(y / CELL) * CELL;
    const own = (px: number, py: number): boolean => cellAt(px, py)?.area?.name?.en === "Spore Wood";
    const caps: { x: number; y: number; r: number; n: number }[] = [];
    // Leave clear room around the southern notice stone (80, 164)
    const noteX = cx + 3.5 * CELL, noteY = cy + 8.5 * CELL;
    scatter({ l: cx - 12500, r: cx + 10000, t: cy - 7000, b: cy + 5800 }, 1150, 270, 0, (px, py, random) => {
        const r = 250 + 220 * random(0);
        if (!own(px, py) || shores.isWall(px, py) || shores.near(px, py, r + 70)) return;
        if (Math.hypot(px - noteX, py - noteY) < r + 520 || checkpoints.some((c) => Math.hypot(c.x - px, c.y - py) < r + 520)) return;
        if (caps.some((c) => Math.hypot(c.x - px, c.y - py) < c.r + r + 140)) return;
        caps.push({ x: px, y: py, r, n: caps.length });
    });
    const drawing = new Drawing();
    // Threads from cap to cap
    for (const a of caps) for (const b of caps) {
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (b.n <= a.n || d > 1800) continue;
        for (let k = 0; k < 3; k++) {
            const bend = (hash(a.n, b.n, 271 + k) - .5) * 480, middle: Spot = [(a.x + b.x) / 2, (a.y + b.y) / 2], nx = (b.y - a.y) / d, ny = (a.x - b.x) / d;
            drawing.add("#b9bd86", middle, d / 2 + 260, (path) => addCurve(path, [[a.x, a.y], [a.x + (b.x - a.x) * .3 + nx * bend, a.y + (b.y - a.y) * .3 + ny * bend], [a.x + (b.x - a.x) * .7 - nx * bend * .5, a.y + (b.y - a.y) * .7 - ny * bend * .5], [b.x, b.y]]), k ? 7 : 12);
        }
    }
    for (const { x: mx, y: my, r, n } of caps) drawing.add("#b9bd86", [mx, my], r * 1.8, (path) => {
        for (let k = 0; k < 11; k++) {
            const a = (k + .7 * hash(n, k, 275)) * PI2 / 11, d = r * (1.25 + .4 * hash(n, k, 276)), off = (hash(n, k, 277) - .5) * .5;
            addCurve(path, [[mx, my], [mx + r * 1.05 * Math.cos(a), my + r * 1.05 * Math.sin(a)], [mx + d * Math.cos(a + off), my + d * Math.sin(a + off)]]);
        }
    }, 8);
    for (const { x: mx, y: my, r, n } of caps) {
        const { gills, folds, cap, spot } = CAPS[hash(n, 1, 278) < .68 ? 0 : 1];
        const rim = (share: number, seed: number) => (path: Path2D): void => addLoop(path, Array.from({ length: 36 }, (_, i) => {
            const a = i * PI2 / 36, d = r * share * (1 + .05 * Math.sin(3 * a + n) + .035 * Math.sin(7 * a + 2 * n + seed));
            return { x: mx + d * Math.cos(a), y: my + d * Math.sin(a) };
        }));
        drawing.add(gills, [mx, my], r * 1.12, rim(1, 0));
        drawing.add(folds, [mx, my], r * 1.1, (path) => {
            for (let k = 0; k < 40; k++) addLine(path, [[mx + r * .8 * Math.cos(k * PI2 / 40), my + r * .8 * Math.sin(k * PI2 / 40)], [mx + r * .93 * Math.cos(k * PI2 / 40), my + r * .93 * Math.sin(k * PI2 / 40)]]);
        }, 12);
        drawing.add(cap, [mx, my], r, rim(.84, .5));
        drawing.add(spot, [mx, my], r, (path) => {
            for (let k = 0; k < 11; k++) {
                const a = k * 2.4 + n, d = r * .7 * Math.sqrt((k + .4) / 11), size = r * (.115 - .055 * k / 11) * (.75 + .5 * hash(n, k, 279));
                addPebble(path, mx + d * Math.cos(a), my + d * Math.sin(a), size, (i) => hash(n * 20 + k, i, 280));
            }
        });
    }
    const onCaps = inDiscs(caps.map(({ x: mx, y: my, r }) => ({ x: mx, y: my, r: r * 1.15 })));
    return {
        x: cx, y: cy, reach: 13800, covers: onCaps,
        paint(ctx, area) {
            drawing.paint(ctx, area);
            // Spores that have settled around them
            const spores = new Path2D();
            scatter(area, 95, 281, 20, (px, py, random) => {
                const near = Math.min(...caps.map((c) => Math.hypot(c.x - px, c.y - py) - c.r));
                if (near > 25 && random(0) < .55 - near / 900) addEllipse(spores, px, py, 5 + 6 * random(1), 5 + 6 * random(1));
            });
            fill(ctx, spores, "#d3c3a0");
        },
    };
}

/** Three gates across the narrow way to the Boss, all of them broken open, and the paved road through them. */
function strait(x: number, y: number, { walls, checkpoints }: ZoneMap): Landmark {
    const cx = Math.round(x / CELL) * CELL, cy = Math.round(y / CELL) * CELL;
    const rel = (dc: number, dr: number): Spot => [cx + dc * CELL, cy + dr * CELL];
    const road = bent(along([rel(-7, -.8), rel(-2.5, -1), rel(2, -1.4), rel(8.5, -1.6), rel(15, -1.2)], 100), 14), drawing = new Drawing(), discs: Disc[] = [];
    const STONE = ["#cdb58a", "#bfa679"], WOOD = ["#a87b4b", "#96693d"], IRON = "#6f665c";
    const note = rel(-.5, -3.5);
    const clear = ([px, py]: Spot, reach: number): boolean =>
        !walls.isWall(px, py) && !walls.near(px, py, reach)
        && Math.hypot(px - note[0], py - note[1]) > reach + 320
        && checkpoints.every((c) => Math.hypot(c.x - px, c.y - py) > reach + 360);
    // Slabs of the road, more of them near the gates
    for (let i = 1; i < road.length - 1; i += 2) for (let row = -2; row <= 2; row++) {
        const a = Math.atan2(road[i + 1].y - road[i - 1].y, road[i + 1].x - road[i - 1].x), place = frame([road[i].x, road[i].y], a + .06 * (hash(i, row, 291) - .5));
        if (hash(i, row, 292) < .24 + .16 * Math.abs(row)) continue;
        const u = row % 2 ? 50 : 0, v = row * 126, w = 91 - 8 * hash(i, row, 293), middle = place(u, v);
        if (!clear(middle, 90)) continue;
        drawing.add(STONE[hash(i, row, 294) < .5 ? 0 : 1], middle, 130, closed([place(u - w, v - 55), place(u + w - 6, v - 52), place(u + w, v + 53), place(u - w + 5, v + 56)]));
        discs.push({ x: middle[0], y: middle[1], r: 100 });
    }
    for (const [n, [dc, dr, lean]] of ([[1.8, -1.5, .08], [8.8, -1.5, -.06], [13.2, -1.5, .08]] as const).entries()) {
        const middle = rel(dc, dr), place = frame(middle, lean);
        // From wall to wall
        const reach = (side: number): number => {
            let v = 0;
            while (v < 3200 && !walls.isWall(...place(0, side * v))) v += 20;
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
        const flip = n % 2 ? 1 : -1, leaf = frame(place(420, flip * 470), lean + flip * (.35 + .25 * hash(n, 1, 297)));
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
            if (!clear(spot, half + 50)) continue;
            drawing.add(WOOD[k % 2], spot, half + 40, closed([plank(-half, -30), plank(half - 40, -30), plank(half - 10, -6), plank(half - 30, 8), plank(half, 30), plank(-half + 20, 30), plank(-half - 14, 4)]));
            discs.push({ x: spot[0], y: spot[1], r: half });
        }
        for (let v = top + 100; v < bottom; v += 200) discs.push({ x: place(0, v)[0], y: place(0, v)[1], r: 190 });
        // Sand has covered some of it
        for (const [k, v] of [top + 300, bottom - 380].entries()) drift(drawing, place(-60 + 120 * k, v), 330, 303 + 2 * n + k);
    }
    const [mx, my] = rel(4.5, -1.4);
    return { x: mx, y: my, reach: 6800, covers: inDiscs(discs), paint: (ctx, area) => drawing.paint(ctx, area) };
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

/** Dark mire rings and radiating mycelium veins around the toxic pool at the heart of the bog. */
function rottenHeart(x: number, y: number, { shores, at: cellAt }: ZoneMap): Landmark {
    const cx = Math.round(x / CELL) * CELL, cy = Math.round(y / CELL) * CELL + .5 * CELL;
    const own = (px: number, py: number): boolean => cellAt(px, py)?.area?.name?.en === "Rotten Heart";
    const ring = (r: number, seed: number): Shape => smooth(blob(cx, cy, r, seed), .6);
    const outer = ring(3950, 321), inner = ring(3150, 322);
    const drawing = new Drawing(), blotches: Disc[] = [];
    // Radiating bog veins reaching outward from the pool across the ground ring
    for (let k = 0; k < 22; k++) {
        const a = (k + .65 * hash(k, 1, 323)) * PI2 / 22, len = 1400 + 1850 * hash(k, 2, 324);
        const bend = (hash(k, 3, 325) - .5) * .32;
        const pt = (f: number): Spot => {
            const d = 2450 + len * f, ang = a + bend * Math.sin(f * Math.PI);
            return [cx + d * Math.cos(ang), cy + d * Math.sin(ang)];
        };
        const mid = pt(.5);
        drawing.add(k % 3 ? "#b9bd86" : "#7a8c62", mid, len * .65 + 220, (path) => addCurve(path, [pt(0), pt(.35), pt(.7), pt(1)]), k % 3 ? 11 : 20);
    }
    // Flat dark mire puddles and pale spore patches around the outer ring
    scatter({ l: cx - 7200, r: cx + 7200, t: cy - 6200, b: cy + 6200 }, 1180, 326, 0, (px, py, random) => {
        const d = Math.hypot(px - cx, py - cy), r = 210 + 210 * random(0);
        if (d < 3050 || !own(px, py) || shores.isWall(px, py) || shores.near(px, py, r + 60)) return;
        if (blotches.some((b) => Math.hypot(b.x - px, b.y - py) < b.r + r + 150)) return;
        blotches.push({ x: px, y: py, r });
        const tone = random(1) < .55 ? "#7a8c62" : "#8f6b7f";
        drawing.add(tone, [px, py], r * 1.25, mound([px, py], r, 330 + blotches.length));
        drawing.add("#b9bd86", [px, py], r * .7, mound([px, py], r * .46, 360 + blotches.length));
    });
    const onBlotches = inDiscs(blotches);
    return {
        x: cx, y: cy, reach: 8200,
        covers: (px, py, reach) => own(px, py) || onBlotches(px, py, reach),
        paint(ctx, area) {
            patch(ctx, outer.part(area), "#8b9870", 36);
            patch(ctx, inner.part(area), "#7a8a60", 0);
            drawing.paint(ctx, area);
            const spores = new Path2D();
            scatter(area, 120, 329, 20, (px, py, random) => {
                const d = Math.hypot(px - cx, py - cy);
                if (d > 2600 && d < 5400 && own(px, py) && !shores.isWall(px, py) && random(0) < .38) addEllipse(spores, px, py, 5 + 5 * random(1), 5 + 5 * random(1));
            });
            fill(ctx, spores, "#d3c3a0");
        },
    };
}

/** Deep glacial ice fractured around the three diamond crystals of the abyss. */
function deepFrost(x: number, y: number, map: ZoneMap): Landmark {
    const cx = Math.round(x / CELL) * CELL, cy = Math.round(y / CELL) * CELL;
    const { walls, at: cellAt } = map;
    const own = (px: number, py: number): boolean => cellAt(px, py)?.area?.name?.en === "Deep Frost";
    const RX = 9750, RY = 4350;
    const floor = new Shape([Array.from({ length: 120 }, (_, i) => {
        const a = i * PI2 / 120;
        return wave(cx + RX * Math.cos(a), cy + RY * Math.sin(a), 2.1);
    })]);
    const pillars = freeWalls(cx, cy, 19 * CELL, map).sort((a, b) => a.x - b.x);
    const drawing = new Drawing();
    for (const [n, p] of pillars.entries()) {
        drawing.add("#dceaf4", [p.x, p.y], p.r + 480, mound([p.x, p.y], p.r + 310, 341 + n));
        for (let k = 0; k < 9; k++) {
            const a = (k + .6 * hash(n, k, 344)) * PI2 / 9, len = 700 + 820 * hash(n, k, 345);
            const pt = (f: number, off: number): Spot => {
                const d = p.r + 120 + len * f;
                return [p.x + d * Math.cos(a) - off * Math.sin(a), p.y + d * Math.sin(a) + off * Math.cos(a)];
            };
            const end = pt(1, 70 * (hash(n, k, 346) - .5));
            if (walls.isWall(...end)) continue;
            const pts: Spot[] = [pt(0, 0), pt(.55, 42 * (hash(n, k, 347) - .5)), end];
            drawing.add("#8eb1c7", pt(.5, 0), len * .7 + 200, (path) => addLine(path, pts), 12);
            drawing.add("#e4eff5", pt(.5, 0), len * .7 + 200, (path) => addLine(path, pts.map(([qx, qy]): Spot => [qx + 10, qy - 10])), 6);
        }
    }
    // Long stress fractures linking the crystals along the spine of the abyss
    for (let i = 0; i + 1 < pillars.length; i++) {
        const a = pillars[i], b = pillars[i + 1], mid: Spot = [(a.x + b.x) / 2, (a.y + b.y) / 2];
        const pts: Spot[] = [[a.x, a.y], [mid[0] - 320, mid[1] + 190], [mid[0] + 340, mid[1] - 160], [b.x, b.y]];
        drawing.add("#8eb1c7", mid, Math.hypot(b.x - a.x, b.y - a.y) * .6 + 200, (path) => addLine(path, pts), 13);
        drawing.add("#e4eff5", mid, Math.hypot(b.x - a.x, b.y - a.y) * .6 + 200, (path) => addLine(path, pts.map(([qx, qy]): Spot => [qx, qy - 12])), 6);
    }
    return {
        x: cx, y: cy, reach: 10800,
        covers: (px, py) => own(px, py),
        paint(ctx, area) {
            const part = floor.part(area);
            if (!part) return;
            patch(ctx, part, "#b5d1e2", 40);
            ctx.save();
            if (!part.full) ctx.clip(part.path);
            paintFacets(ctx, area, 410, 349, ["#acc8db", "#bdd7e7", "#b2cde0"]);
            ctx.restore();
            drawing.paint(ctx, area);
        },
    };
}

/** Swirling quicksand currents, two sunken funnels, and half-buried riveted plates of the old cooling basin. */
function sunkenSands(x: number, y: number, { walls, at: cellAt }: ZoneMap): Landmark {
    const cx = Math.round(x / CELL) * CELL, cy = Math.round(y / CELL) * CELL;
    const rel = (dc: number, dr: number): Spot => [cx + dc * CELL, cy + dr * CELL];
    const own = (px: number, py: number): boolean => cellAt(px, py)?.area?.name?.en === "Sunken Sands";
    const drawing = new Drawing(), discs: Disc[] = [];
    // Spiral quicksand flow lines sweeping inward from the east entry around the south to the inner throat
    const spine = bent(along([
        rel(12.5, -6), rel(11.8, -1.5), rel(10.5, 3), rel(5, 6.2), rel(-2.5, 6.5),
        rel(-10, 5), rel(-12.5, .5), rel(-12, -5.5), rel(-9.5, -9.5), rel(-6.5, -11.2),
    ], 110), 22);
    for (let i = 1; i + 4 < spine.length; i += 2) {
        const p = spine[i], q = spine[i + 2], ang = Math.atan2(q.y - p.y, q.x - p.x), place = frame([p.x, p.y], ang);
        for (const side of [-1, 0, 1]) {
            const v = side * (220 + 180 * hash(i, side, 361)), len = 260 + 220 * hash(i, side, 362);
            const pts: Spot[] = [place(-len * .5, v), place(0, v + 35 * (hash(i, side, 363) - .5)), place(len * .5, v)];
            if (pts.some(([px, py]) => walls.isWall(px, py) || walls.near(px, py, 90))) continue;
            drawing.add(hash(i, side, 364) < .5 ? "#d8ba7c" : "#efdba6", pts[1], len * .65 + 40, (path) => addStrip(path, pts, (t) => 18 * Math.sin(Math.PI * t)), 0);
        }
    }
    // Two stepped quicksand sinkholes: a broad basin in the south arm and a tighter vortex at the inner throat
    for (const [n, [dc, dr, r]] of ([[-2.5, 6.5, 1400], [-6.5, -11.2, 840]] as const).entries()) {
        const [sx, sy] = rel(dc, dr);
        for (const [share, color] of [[1.08, "#efdba6"], [1, "#d9bd80"], [.74, "#c9a868"], [.48, "#b48f50"], [.25, "#94703a"]] as const) {
            drawing.add(color, [sx, sy], r * share * 1.25, mound([sx, sy], r * share, 371 + n));
        }
        drawing.add("#a88347", [sx, sy], r * 1.2, (path) => {
            for (let k = 0; k < 14; k++) {
                const a0 = k * PI2 / 14 + n * .4, a1 = a0 + .65, d0 = r * .92, d1 = r * .32;
                addCurve(path, [[sx + d0 * Math.cos(a0), sy + d0 * Math.sin(a0)], [sx + (d0 + d1) * .52 * Math.cos((a0 + a1) / 2), sy + (d0 + d1) * .52 * Math.sin((a0 + a1) / 2)], [sx + d1 * Math.cos(a1), sy + d1 * Math.sin(a1)]]);
            }
        }, 12);
        discs.push({ x: sx, y: sy, r: r * 1.12 });
    }
    // Weathered iron plates with rivets from the old crater cooling basin, half-buried in drifting sand
    for (const [n, [dc, dr, angle, w, h]] of ([[11.5, -2.5, 1.35, 310, 185], [9.5, 3.8, .55, 290, 175], [-12, 3.5, -.4, 240, 150], [-.5, 7.6, -.2, 260, 160]] as const).entries()) {
        const middle = rel(dc, dr), place = frame(middle, angle), reach = Math.hypot(w, h) + 80;
        drawing.add("#7b7265", middle, reach, closed([place(-w, -h), place(w, -h + 14), place(w - 16, h), place(-w + 10, h - 12)]));
        drawing.add("#665e53", middle, reach, (path) => {
            addLine(path, [place(-w + 26, 0), place(w - 26, 0)]);
            addLine(path, [place(0, -h + 24), place(0, h - 24)]);
        }, 14);
        drawing.add("#9d917e", middle, reach, (path) => {
            for (const u of [-w + 36, -w * .36, w * .36, w - 36]) for (const v of [-h + 32, h - 32]) addEllipse(path, ...place(u, v), 14, 14);
        });
        drift(drawing, place(w * .45, -h * .4), 340, 381 + n);
        discs.push({ x: middle[0], y: middle[1], r: reach });
    }
    const onParts = inDiscs(discs);
    return {
        x: cx, y: cy, reach: 10200,
        covers: (px, py, reach) => own(px, py) || onParts(px, py, reach),
        paint: (ctx, area) => drawing.paint(ctx, area),
    };
}

/** By the names of the spawn areas. */
export const WASTES_LANDMARKS: LandmarkMakers = {
    "Camp": (_, _at, { checkpoints: [start] }) => camp(start),
    "Great Basin": ([x, y]) => sandSea(x, y),
    "Antlion Pits": ([x, y]) => antlionPits(x, y),
    "Wind Canyon": ([x, y], _at, map) => windCanyon(x, y, map),
    "Frozen Lake": ([x, y], _at, map) => frozenLake(x, y, map),
    "Crystal Hollow": ([x, y], _, map) => crystalHollow(x, y, map),
    "Spore Wood": ([x, y], _at, map) => sporeWood(x, y, map),
    "Rotten Heart": ([x, y], _at, map) => rottenHeart(x, y, map),
    "The Strait": ([x, y], _at, map) => strait(x, y, map),
    "Deep Frost": ([x, y], _at, map) => deepFrost(x, y, map),
    "Sunken Sands": ([x, y], _at, map) => sunkenSands(x, y, map),
    "Boss Arena": (_, _at, map) => sunkenPyramid(map.boss.x, map.boss.y, map.boss.radius, map),
};

// What lies along the ways between the places

/** The bones of an animal that did not make it to the water. */
const bones: Prop = {
    w: 850, h: 390, often: .9,
    draw(plan, spot, angle, random) {
        const size = .32 + .06 * random(0);
        skeleton(plan, frame(spot, angle)(-1520 * size, 0), angle, size, 3 + Math.floor(30 * random(1)));
    },
};
/** Ribs that stick out of the sand. */
const loneRibs: Prop = {
    w: 330, h: 190,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        plan.add(HOLLOW, spot, 360, rounded([own(-310, 10), own(-180, -130), own(60, -160), own(270, -90), own(320, 30), own(200, 140), own(-60, 170), own(-240, 110)]));
        for (let k = 0; k < 5; k++) for (const side of [-1, 1]) {
            if (random(2 * k + side + 1) < .25) continue;
            const u = -190 + 88 * k, far = (105 + 30 * Math.sin(k * .9)) * (random(20 + 2 * k + side) < .25 ? .55 : 1);
            plan.add(BONE, own(u, side * 60), 200, (path) => addStrip(path, [own(u, side * 14), own(u + 14, side * far * .6), own(u + 52, side * far)], (t) => 14 - 9 * t));
        }
        for (let k = 0; k < 6; k++) if (random(40 + k) > .2) plan.add(k % 2 ? BONE : "#f1e6cb", own(-220 + 80 * k, 0), 40, (path) => addEllipse(path, ...own(-220 + 80 * k, 0), 30, 15, angle));
        drift(plan, own(170, 110), 170, 900 + Math.floor(50 * random(50)));
    },
};
/** Dunes no higher than a hand, one behind the other. */
export const smallDunes: Prop = {
    w: 800, h: 330,
    draw(plan, spot, angle, random) {
        // All of them lie with the wind, whatever way the group is turned
        for (let k = 0; k < 4; k++) drift(plan, frame(spot, angle)(-500 + 330 * k, 170 * (random(k) - .5)), 250 + 110 * random(k + 5), 700 + Math.floor(90 * random(k + 9)));
    },
};
/** Wheels and boards of a cart, half below the sand. */
export const lostCart: Prop = {
    w: 420, h: 260, often: .9,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), wheel = (u: number, v: number, r: number): void => {
            const middle = own(u, v), [x, y] = middle;
            plan.add("#8d6a42", middle, r + 20, (path) => {
                for (let k = 0; k < 8; k++) if (random(k + r) > .15) addLine(path, [[x + r * .2 * Math.cos(k * PI2 / 8), y + r * .2 * Math.sin(k * PI2 / 8)], [x + r * Math.cos(k * PI2 / 8), y + r * Math.sin(k * PI2 / 8)]]);
            }, 13);
            plan.add("#8d6a42", middle, r + 20, (path) => addEllipse(path, x, y, r, r), 24);
            plan.add("#ac8352", middle, r + 20, (path) => addEllipse(path, x, y, r, r), 9);
            plan.add("#ac8352", middle, r, (path) => addEllipse(path, x, y, r * .24, r * .24));
        };
        plan.add(HOLLOW, spot, 440, rounded([own(-400, 0), own(-250, -190), own(60, -230), own(330, -130), own(400, 40), own(250, 190), own(-40, 230), own(-300, 160)]));
        for (let k = 0; k < 5; k++) {
            const half = 190 - 70 * random(k), v = -96 + 48 * k;
            plan.add(k % 2 ? "#ac8352" : "#9a7347", own(90, v), 220, closed([own(90 - half, v - 19), own(90 + half, v - 21), own(78 + half, v), own(94 + half, v + 20), own(90 - half, v + 19)]));
        }
        plan.add("#8d6a42", spot, 330, (path) => { for (const u of [0, 180]) addLine(path, [own(u, -112), own(u, 118)]); }, 17);
        wheel(-230, -30, 118);
        if (random(40) < .6) wheel(-90, 140, 96);
        drift(plan, own(200, 120), 240, 820 + Math.floor(50 * random(41)));
    },
};
/** The ruts of a caravan, filled up at both ends. */
const caravanRuts: Prop = {
    w: 950, h: 180, often: 1.1,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 110 * (random(0) - .5), way = (u: number): number => bend * Math.sin(u / 330);
        for (const side of [-68, 68]) plan.add("#c9aa6a", spot, 960, (path) => {
            for (let k = 0; k < 6; k++) if (k % 5 || random(k + side + 90) > .4) addCurve(path, [0, 1, 2, 3].map((i): Spot => own(-900 + 300 * k + 92 * i, side + way(-900 + 300 * k + 92 * i))));
        }, 18);
        plan.add("#c9aa6a", spot, 900, (path) => {
            for (let k = 0; k < 24; k++) for (const side of [-1, 1]) if (random(k + 30 * side + 200) > .2) addEllipse(path, ...own(-800 + 70 * k + 20 * side, way(-800 + 70 * k) + side * (18 + 9 * random(k + 300))), 9, 6, angle);
        });
    },
};
/** A funnel that nothing lives in any more. */
const oldFunnel: Prop = {
    w: 250, h: 250,
    draw(plan, spot, angle, random) {
        const [x, y] = spot, r = 170 + 50 * random(0), seed = 740 + Math.floor(40 * random(1));
        for (const [share, color] of [[1.1, "#efdba6"], [1, "#d9bd80"], [.7, "#c9a868"], [.38, "#b48f50"]] as const) plan.add(color, spot, r * 1.4, mound(spot, r * share, seed));
        plan.add("#ba9654", spot, r, (path) => {
            for (let k = 0; k < 8; k++) {
                const a = angle + (k + .7 * random(k + 4)) * PI2 / 8;
                addStrip(path, [[x + r * .88 * Math.cos(a), y + r * .88 * Math.sin(a)], [x + r * .7 * Math.cos(a + .06), y + r * .7 * Math.sin(a + .06)], [x + r * .5 * Math.cos(a + .14), y + r * .5 * Math.sin(a + .14)]], (t) => 9 * (1 - .7 * t));
            }
        });
    },
};
/** One slab of a floor is gone. */
export const missingSlab = (bed: string, shade: string): Prop => ({
    w: 130, h: 80, square: true, often: .9,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        plan.add(bed, spot, 150, quad(own, -117, -66, 117, 66));
        plan.add(shade, spot, 150, quad(own, -117, -66, 117, -50));
        plan.add(shade, spot, 140, (path) => { for (let k = 0; k < 5; k++) addEllipse(path, ...own(190 * (random(k) - .5), 80 * (random(k + 6) - .4)), 8, 6); });
    },
});
/** Pieces of a jar. */
export const potsherds: Prop = {
    w: 180, h: 120, often: .45,
    draw(plan, spot, angle, random) {
        for (let k = 0; k < 5; k++) {
            const middle = frame(spot, angle)(300 * (random(k) - .5), 180 * (random(k + 9) - .5)), own = frame(middle, random(k + 18) * PI2), r = 32 + 26 * random(k + 27);
            const shard = (share: number) => (path: Path2D): void => {
                path.moveTo(...own(-r * share, r * .3 * share));
                path.quadraticCurveTo(...own(0, -r * .75 * share), ...own(r * share, r * .3 * share));
                path.lineTo(...own(r * .3 * share, r * .7 * share));
                path.closePath();
            };
            plan.add("#9c6a48", middle, r * 1.3, shard(1));
            plan.add(k % 2 ? "#c58a60" : "#b87c55", middle, r * 1.2, shard(.78));
        }
    },
};

/** A branch the wind has carried here. */
const dryTwig: Prop = {
    w: 190, h: 90,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 40 * (random(0) - .5);
        plan.add("#ab8a58", spot, 220, (path) => {
            addStrip(path, [own(-180, 10), own(-60, bend), own(60, -bend), own(180, 0)], (t) => 10 * (1 - .7 * t));
            for (let k = 0; k < 4; k++) {
                const u = -110 + 70 * k, side = k % 2 ? 1 : -1;
                addStrip(path, [own(u, 0), own(u + 44, side * 34), own(u + 60 + 20 * random(k + 1), side * 74)], (t) => 6 * (1 - .7 * t));
            }
        });
    },
};
/** Stones that the sand has not quite covered. */
const halfStones: Prop = {
    w: 170, h: 130, often: 1.2,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (const [k, [u, v, r]] of ([[-70, 0, 62], [56, -34, 44], [70, 46, 28]] as const).entries()) {
            const middle = own(u, v), turn = random(k) * 6, loop = (share: number) => (path: Path2D): void => addPolygon(path, ...middle, 7, turn, (i) => r * share * (.8 + .36 * random(8 * k + i + 5)));
            plan.add("#b8925a", middle, r * 1.3, loop(1.1));
            plan.add(k % 2 ? "#d5b27a" : "#cca768", middle, r * 1.2, loop(.86));
        }
        drift(plan, own(0, 66), 105, 940 + Math.floor(40 * random(40)));
    },
};
/** Something small has walked here. */
const smallTracks: Prop = {
    w: 220, h: 80,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 60 * (random(0) - .5);
        plan.add("#c4a463", spot, 240, (path) => {
            for (let k = 0; k < 15; k++) for (const side of [-1, 1]) addEllipse(path, ...own(-200 + 28 * k + 9 * side, bend * Math.sin(k / 4) + side * 17), 8, 5, angle);
        });
    },
};

/** A walk of planks across the soft ground. The bog has taken some of them. */
const boardwalk: Prop = {
    w: 930, h: 170,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 70 * (random(0) - .5), way = (u: number): number => bend * Math.sin(u / 360);
        plan.add("#55502c", spot, 930, (path) => { for (const v of [-74, 74]) addCurve(path, [0, 1, 2, 3, 4, 5, 6].map((i): Spot => own(-860 + 287 * i, v + way(-860 + 287 * i)))); }, 22);
        for (let k = 0; k < 24; k++) {
            if (random(k + 1) < .2) continue;
            const u = -830 + 72 * k, board = frame(own(u, way(u)), angle + .22 * (random(k + 30) - .5) ** 3 * 4), cut = random(k + 60) < .2 ? 60 : 0;
            plan.add(k % 3 ? "#8b7246" : "#7a633c", own(u, way(u)), 150, quad(board, -25, -116 + cut, 25, 116));
            if (random(k + 90) < .22) plan.add("#93a94e", own(u, way(u)), 130, (path) => addEllipse(path, ...board(4, 60 * (random(k + 120) - .5)), 27, 19, angle));
        }
    },
};
/** A pool between the cushions of moss, with pads on it. */
const bogPool: Prop = {
    w: 430, h: 290,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), seed = 760 + Math.floor(40 * random(0)), loop = (share: number): Point[] => blob(0, 0, 300, seed).map(({ x, y }) => {
            const [px, py] = own(x * share * 1.1, y * share * .74);
            return { x: px, y: py };
        });
        for (const [color, share] of [["#7d8f48", 1.08], ["#5f7d5a", 1], ["#6b8a63", .78]] as const) plan.add(color, spot, 430, (path) => addLoop(path, loop(share)));
        for (let k = 0; k < 6; k++) {
            const a = random(k + 1) * PI2, d = 190 * Math.sqrt(random(k + 11)), [x, y] = own(1.1 * d * Math.cos(a), .74 * d * Math.sin(a)), r = 20 + 16 * random(k + 21), turn = random(k + 31) * PI2;
            plan.add("#93a94e", [x, y], 50, (path) => {
                path.moveTo(x, y);
                path.arc(x, y, r, turn + .3, turn + PI2 - .3);
                path.closePath();
            });
        }
        plan.add("#8aa27a", spot, 400, (path) => { for (let k = 0; k < 7; k++) addEllipse(path, ...own(360 * (random(k + 41) - .5), 220 * (random(k + 51) - .5)), 9, 9); }, 5);
    },
};
/** Young caps, still small, with the threads they grow from. */
const youngCaps: Prop = {
    w: 300, h: 260, often: 1.2,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), n = 3 + Math.floor(2 * random(0));
        const caps = Array.from({ length: n }, (_, k) => {
            const a = k * PI2 / n + random(k + 1), d = k ? 130 + 40 * random(k + 9) : 20;
            return { spot: own(d * Math.cos(a), .8 * d * Math.sin(a)), r: 46 + 50 * random(k + 17) };
        });
        plan.add("#b9bd86", spot, 330, (path) => {
            for (const { spot: [x, y] } of caps) for (let k = 0; k < 5; k++) {
                const a = random(k + x) * PI2, d = 120 + 60 * random(k + y);
                addCurve(path, [[x, y], [x + d * .6 * Math.cos(a), y + d * .6 * Math.sin(a)], [x + d * Math.cos(a + .4), y + d * Math.sin(a + .4)]]);
            }
        }, 7);
        caps.forEach(({ spot: [x, y], r }, k) => {
            const { gills, cap, spot: dots } = CAPS[random(k + 40) < .66 ? 0 : 1];
            plan.add(gills, [x, y], r + 4, (path) => addEllipse(path, x, y, r, r * .96));
            plan.add(cap, [x, y], r, (path) => addEllipse(path, x, y, r * .82, r * .78));
            plan.add(dots, [x, y], r, (path) => { for (let i = 0; i < 6; i++) addEllipse(path, x + r * .5 * Math.cos(i * 1.9 + k) * (i % 2 ? 1 : .5), y + r * .5 * Math.sin(i * 1.9 + k) * (i % 2 ? 1 : .5), r * .1, r * .09); });
        });
    },
};
/** Reeds around a wet spot. */
const reedTuft: Prop = {
    w: 170, h: 150, often: 1.2,
    draw(plan, spot, _, random) {
        const [x, y] = spot, tips: Spot[] = [];
        for (const [n, color] of ["#5d6e30", "#a9b565"].entries()) plan.add(color, spot, 230, (path) => {
            for (let k = 0; k < 7; k++) {
                const a = -Math.PI / 2 + .17 * (k - 3) + .2 * (random(k + 9 * n) - .5), long = 120 + 70 * random(k + 20 + 9 * n), fx = x - 84 + 28 * k + 12 * n, fy = y + 76 - 22 * n;
                addBlade(path, fx, fy, a, long, 11, 24 * (random(k + 40) - .5));
                if (n && k % 2) tips.push([fx + long * .86 * Math.cos(a), fy + long * .86 * Math.sin(a)]);
            }
        });
        plan.add("#7b5b35", spot, 230, (path) => { for (const tip of tips) addEllipse(path, ...tip, 7, 21); });
    },
};

/** Bows that skates have left. */
const skateMarks: Prop = {
    w: 430, h: 260, often: 1.2,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), flip = random(0) < .5 ? 1 : -1;
        for (const off of [-13, 13]) plan.add("#eef6fa", spot, 450, (path) => {
            addCurve(path, Array.from({ length: 25 }, (_, i): Spot => own((390 + off) * Math.sin(i / 24 * PI2 * .9), flip * (200 + off) * Math.sin(2 * i / 24 * PI2 * .9))));
        }, 8);
    },
};
/** A few crystals that grew away from the others. */
const frostCrystals: Prop = {
    w: 260, h: 230,
    draw(plan, spot, _, random) {
        const [x, y] = spot, size = .46 + .2 * random(0), faces = FACES[Math.floor(3 * random(1))], n = 4;
        plan.add("#dfe6f4", spot, 280, (path) => {
            for (let k = 0; k < 7; k++) addPolygon(path, x + 420 * size * ((k + .5) / 7 - .5), y + 92 * size + 50 * size * (random(k + 30) - .5), 5, k, (30 + 24 * random(k + 40)) * size);
        });
        for (let k = 0; k < n; k++) {
            const lean = ((k + .5) / n - .5) * 1.7, long = (400 - 170 * Math.abs(lean) + 60 * random(k + 10)) * size, a = -Math.PI / 2 + lean + .3 * (random(2) - .5), own = frame([x + lean * 92 * size, y + 92 * size], a), half = long * .15;
            const [left, right, tip] = faces;
            plan.add(left, spot, 330, closed([own(0, -half * .8), own(long * .74, -half), own(long, 0), own(long * .7, half * .2), own(0, half * .2)]));
            plan.add(right, spot, 330, closed([own(0, half * .2), own(long * .7, half * .2), own(long, 0), own(long * .78, half), own(0, half * .8)]));
            plan.add(tip, spot, 330, closed([own(long * .74, -half), own(long, 0), own(long * .7, half * .2)]));
        }
    },
};
/** Slabs of an older floor below the sand. */
const buriedSlabs: Prop = {
    w: 420, h: 250, often: .9,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (let k = 0; k < 9; k++) {
            if (random(k) < .3) continue;
            const u = (k % 3 - 1) * 236 + 50 * (Math.floor(k / 3) % 2), v = (Math.floor(k / 3) - 1) * 138;
            plan.add(random(k + 10) < .5 ? "#cdb58a" : "#bfa679", own(u, v), 150, closed([own(u - 108, v - 60), own(u + 106, v - 58), own(u + 108, v + 59), own(u - 105, v + 61)]));
        }
        drift(plan, own(-190, 110), 230, 860 + Math.floor(40 * random(40)));
    },
};

export const SANDSTONE = scree("#b57a4a", "#cf9763", "#c78d59");
const SMALL = [potsherds, dryTwig, halfStones, smallTracks];
/** What lies about between the places, by the ground. */
export const wastesDress = dressing("wastes", {
    desert: [bones, smallDunes, caravanRuts, loneRibs, lostCart, oldFunnel, buriedSlabs, SANDSTONE, ...SMALL],
    "The Strait": [bones, smallDunes, lostCart, buriedSlabs, SANDSTONE, ...SMALL],
    bog: [boardwalk, fallenTrunk("#6f8040", "#5a4b2f", "#74623d", "#93a94e"), bogPool, woodRoots("#6f8040", "#55502c", "#77713f"), youngCaps, reedTuft],
    ice: [pressureRidge("#f0f6fa", "#dcebf3", "#9fbfd0"), snowDrift, skateMarks, frostCrystals, frozenHole("#eef5f9", "#a9cadb", "#86aec4"), iceSplinters("#f0f6fa", "#9fbfd0"), frostFlowers("#f3f9fc"), caughtAir("#a4c4d4"), hairCracks("#8fb3c6")],
    shore: [tideLine, driftwood, ripples("#d3bf8a", "#f1e3b8"), finds, dryTwig, smallTracks],
    tombway: [buriedSlabs, smallDunes, potsherds, halfStones, missingSlab("#b99c6a", "#a98c5d"), scree("#a98c5d", "#d9c294", "#b99c6a")],
}, { desert: 1.1, "The Strait": 1.6, shore: 1.9, tombway: 1.7 });
