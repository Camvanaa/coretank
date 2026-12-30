import type { Species } from "../../../shared/src/catalog/expedition";
import { addPolygon } from "./groundShapes";
import { both, box, discs, part, shape, type BodyPart, type MobBody } from "./mobParts";
import { ROCKETS, ROUNDS, driftMine, megaTrap } from "./mobRounds";
import { zoneMobRound } from "./zoneMobs";

type Point = readonly [number, number];
const PI = Math.PI;
const at = (angle: number, r: number, x = 0, y = 0): [number, number] => [x + r * Math.cos(angle), y + r * Math.sin(angle)];
/** The same thing at several places on a circle, turned outwards. */
const around = (count: number, turn: number, build: (path: Path2D, angle: number) => void) => (path: Path2D): void => {
    for (let i = 0; i < count; i++) build(path, turn + i * 2 * PI / count);
};
/** Corners given along (`u`) and across (`v`) a direction. */
const along = (path: Path2D, angle: number, points: readonly Point[]): void =>
    shape(points.map(([u, v]) => [u * Math.cos(angle) - v * Math.sin(angle), u * Math.sin(angle) + v * Math.cos(angle)]))(path);
/** A plate bent around the body. */
const arc = (path: Path2D, inner: number, outer: number, half: number, turn = 0): void => {
    path.moveTo(...at(turn - half, inner));
    path.arc(0, 0, outer, turn - half, turn + half);
    path.arc(0, 0, inner, turn + half, turn - half, true);
    path.closePath();
};
const oval = (x: number, y: number, a: number, b: number, turn = 0) => (path: Path2D): void => {
    path.moveTo(...at(turn, a, x, y));
    path.ellipse(x, y, a, b, turn, 0, 2 * PI);
};
const none = { outline: "none" } as const;
const thin = { width: 0.75 } as const;

const INK = 0x2b2f36;
const STEEL = 0x8f98a3;
const DARK = 0x59616c;
const GUN = 0x999999;
const RED = 0xf14e54;
const CHARCOAL = 0x333333;
const CHARCOAL_RIM = 0x242424;

function addCapsule(path: Path2D, x0: number, y0: number, x1: number, y1: number, r: number): void {
    const dx = x1 - x0, dy = y1 - y0;
    if (Math.hypot(dx, dy) < 1e-5) {
        path.moveTo(x0 + r, y0);
        path.arc(x0, y0, r, 0, 2 * PI);
        return;
    }
    const a = Math.atan2(dy, dx);
    path.moveTo(x0 + r * Math.cos(a + PI / 2), y0 + r * Math.sin(a + PI / 2));
    path.arc(x0, y0, r, a + PI / 2, a + 1.5 * PI);
    path.arc(x1, y1, r, a - PI / 2, a + PI / 2);
    path.closePath();
}

function addBowedPolygon(path: Path2D, cx: number, cy: number, sides: number, turn: number, rCorner: number, bulge = 1.08): void {
    const pts = Array.from({ length: sides }, (_, i) => at(turn + i * 2 * PI / sides, rCorner, cx, cy));
    const rMid = rCorner * Math.cos(PI / sides) * bulge;
    path.moveTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < sides; i++) {
        const next = pts[(i + 1) % sides];
        const ctrl = at(turn + (i + 0.5) * 2 * PI / sides, rMid, cx, cy);
        path.quadraticCurveTo(ctrl[0], ctrl[1], next[0], next[1]);
    }
    path.closePath();
}

// A tortoise whose shell has five domed sides
const tortoise = (shell: number, plate: number, skin: number, line: number): BodyPart[] => [
    part(skin, (path) => {
        path.moveTo(-0.88, -0.18);
        path.quadraticCurveTo(-1.38, -0.06, -1.36, 0.04);
        path.quadraticCurveTo(-1.14, 0.2, -0.88, 0.18);
        path.closePath();
    }, { outline: 0x597d29, width: 0.85 }),
    part(skin, both((path, side) => {
        oval(0.7, side * 0.88, 0.46, 0.28, side * 0.72)(path);
        oval(-0.62, side * 0.96, 0.42, 0.26, side * 2.32)(path);
    }), { outline: 0x597d29, width: 0.9 }),
    part(skin, oval(1.12, 0, 0.45, 0.38), { outline: 0x597d29, width: 0.9 }),
    part(INK, both((path, side) => oval(1.27, side * 0.18, 0.105, 0.085, side * 0.2)(path)), none),
    part(0xffffff, discs([1.31, -0.17, 0.04], [1.31, 0.17, 0.04]), none),
    part(shell, (path) => addBowedPolygon(path, 0, 0, 5, PI, 1.07, 1.1), { outline: line }),
    part(line, (path) => {
        for (let i = 0; i < 5; i++) {
            const a = PI + i * 0.4 * PI, p0 = at(a, 0.46), p1 = at(a, 0.99);
            addCapsule(path, p0[0], p0[1], p1[0], p1[1], 0.055);
        }
    }, none),
    part(plate, (path) => addBowedPolygon(path, 0, 0, 5, PI, 0.56, 1.08), { outline: line, width: 0.65 }),
    part(0xc7d2ff, (path) => addBowedPolygon(path, 0.06, 0, 5, PI, 0.28, 1.08), none),
];

// What fell: slate armour with a violet reactor core and filled arcane fissures (stay crisp at Boss/Super scale)
const SLATE = 0x4d4566, NIGHT = 0x322b45, GLOW = 0xc58bff, RIM = 0x9a78dd;
const reactorCore = (x: number, r: number): BodyPart[] => [
    part(NIGHT, discs([x, 0, r * 1.56]), { outline: RIM, width: 0.72 }),
    part(GLOW, discs([x, 0, r]), none),
    part(0xf2e6ff, discs([x + r * 0.22, -r * 0.22, r * 0.34]), none),
];
const fissures = (...spans: readonly (readonly [Point, Point, Point])[]): BodyPart =>
    part(GLOW, (path) => {
        for (const [a, mid, tip] of spans) {
            addCapsule(path, a[0], a[1], mid[0], mid[1], 0.036);
            addCapsule(path, mid[0], mid[1], tip[0], tip[1], 0.028);
        }
    }, none);

/** The gun of a Rogue Tank tells what it carries. */
const rogueGun = (weapon: string): BodyPart[] => (weapon === "trapper" ? [
    part(GUN, box(0.48, -0.24, 0.64, 0.48, 0.04)),
    part(GUN, shape([[1.08, -0.24], [1.44, -0.46], [1.44, 0.46], [1.08, 0.24]])),
] : weapon === "factory" ? [
    part(GUN, box(0.48, -0.44, 0.64, 0.88, 0.06)),
    part(DARK, box(1.06, -0.52, 0.28, 1.04, 0.07)),
] : weapon === "machinegun" ? [
    part(GUN, shape([[0.4, -0.24], [1.44, -0.45], [1.44, 0.45], [0.4, 0.24]])),
] : weapon === "hunter" ? [
    part(GUN, box(0.4, -0.2, 1.25, 0.4, 0.04)),
    part(GUN, box(0.4, -0.33, 0.98, 0.66, 0.05)),
] : weapon === "destroyer" ? [
    part(GUN, box(0.4, -0.46, 1.04, 0.92, 0.06)),
] : weapon === "mortar" ? [
    part(GUN, box(0.4, -0.42, 0.72, 0.84, 0.05)),
    part(DARK, discs([1.06, 0, 0.44])),
    part(INK, discs([1.06, 0, 0.25]), none),
] : weapon === "frost" ? [
    part(GUN, box(0.4, -0.26, 0.96, 0.52, 0.04)),
    part(0x8fd0ee, box(1.16, -0.36, 0.3, 0.72, 0.08), { outline: 0x3f86ab }),
] : [
    part(GUN, box(0.4, -0.28, 0.92, 0.56, 0.04)),
    part(RED, (path) => {
        path.moveTo(1.3, -0.2);
        path.quadraticCurveTo(1.74, 0, 1.3, 0.2);
        path.closePath();
    }, thin),
]);

/** The mobs that began as shapes of diep. `action`: what it does just now; a Sand Wyrm's says which part of it this is. */
export const CLASSIC = {
    // A pillowed bale of hay cinched cleanly by two russet twine straps (concise 4-part florr silhouette)
    square: () => ({ reach: 1.28, parts: [
        part(0xf5cf4c, (path) => {
            path.moveTo(-0.84, -0.96);
            path.quadraticCurveTo(-0.64, -1.03, -0.44, -0.93);
            path.quadraticCurveTo(0, -1.04, 0.44, -0.93);
            path.quadraticCurveTo(0.64, -1.03, 0.84, -0.96);
            path.quadraticCurveTo(1.03, -0.92, 1.0, -0.66);
            path.quadraticCurveTo(1.04, 0, 1.0, 0.66);
            path.quadraticCurveTo(1.03, 0.92, 0.84, 0.96);
            path.quadraticCurveTo(0.64, 1.03, 0.44, 0.93);
            path.quadraticCurveTo(0, 1.04, -0.44, 0.93);
            path.quadraticCurveTo(-0.64, 1.03, -0.84, 0.96);
            path.quadraticCurveTo(-1.03, 0.92, -1.0, 0.66);
            path.quadraticCurveTo(-1.04, 0, -1.0, -0.66);
            path.quadraticCurveTo(-1.03, -0.92, -0.84, -0.96);
            path.closePath();
        }, { outline: 0xad851f }),
        part(0xd4a228, (path) => {
            addCapsule(path, -0.82, -0.46, -0.6, -0.46, 0.065);
            addCapsule(path, -0.22, -0.18, 0.22, -0.18, 0.07);
            addCapsule(path, 0.6, 0.36, 0.82, 0.36, 0.065);
            addCapsule(path, -0.2, 0.52, 0.22, 0.52, 0.07);
        }, none),
        part(0xfff0a6, (path) => {
            addCapsule(path, -0.22, -0.6, 0.22, -0.6, 0.07);
            addCapsule(path, -0.82, 0.22, -0.6, 0.22, 0.065);
            addCapsule(path, 0.6, -0.24, 0.82, -0.24, 0.065);
            addCapsule(path, -0.18, 0.18, 0.18, 0.18, 0.065);
        }, none),
        part(0xc85638, (path) => {
            for (const x of [-0.44, 0.44]) path.roundRect(x - 0.075, -0.95, 0.15, 1.9, 0.07);
        }, { outline: 0x87341e, width: 0.72 }),
    ] }),

    // Autonomous crimson ram-arrowhead construct: rear #333333 thruster nozzle, plump rounded delta hull & recessed rim-shade Y-panel dorsal seams (zero biological traits)
    triangle: () => ({ reach: 1.45, parts: [
        part(CHARCOAL, (path) => {
            path.moveTo(-0.44, -0.28);
            path.lineTo(-0.92, -0.2);
            path.quadraticCurveTo(-1.04, 0, -0.92, 0.2);
            path.lineTo(-0.44, 0.28);
            path.closePath();
        }, { outline: CHARCOAL_RIM, width: 0.85 }),
        part(0xf15558, (path) => {
            path.moveTo(1.16, -0.19);
            path.quadraticCurveTo(1.42, 0, 1.16, 0.19);
            path.quadraticCurveTo(0.42, 0.72, -0.58, 1.0);
            path.quadraticCurveTo(-0.9, 1.08, -0.9, 0.74);
            path.quadraticCurveTo(-0.62, 0, -0.9, -0.74);
            path.quadraticCurveTo(-0.9, -1.08, -0.58, -1.0);
            path.quadraticCurveTo(0.42, -0.72, 1.16, -0.19);
            path.closePath();
        }, { outline: 0xa83235 }),
        part(0xa83235, (path) => {
            addCapsule(path, -0.32, 0, 0.7, 0, 0.068);
            addCapsule(path, -0.32, 0, -0.64, -0.48, 0.058);
            addCapsule(path, -0.32, 0, -0.64, 0.48, 0.058);
            discs([-0.08, -0.32, 0.078], [-0.08, 0.32, 0.078])(path);
        }, none),
    ] }),

    pentagon: () => ({ reach: 1.58, parts: tortoise(0x738bfc, 0xa3b5ff, 0xa4d162, 0x4557b8) }),

    // The same animal, grown old: crystalline spikes on the domed shell and an armored brow plate
    alphaPentagon: () => ({ reach: 1.59, parts: [
        ...tortoise(0x5566d6, 0x7f90f0, 0x8fae62, 0x33409a),
        part(0xdfe6ff, around(5, 0, (path, a) => along(path, a, [[1.26, 0], [0.7, 0.18], [0.7, -0.18]])), { outline: 0x33409a, width: 0.65 }),
        part(0xdfe6ff, around(5, PI, (path, a) => along(path, a, [[1.14, 0], [0.76, 0.15], [0.44, 0], [0.76, -0.15]])), { outline: 0x33409a, width: 0.55 }),
        part(0x33409a, (path) => addBowedPolygon(path, 0, 0, 5, PI, 0.3, 1.08), none),
    ] }),

    // Runaway foundry ram-shuttle drone: compact #333333 thruster pods, plump rounded swept dart hull & recessed dorsal chevron-keel seam (no eyes)
    crasher: () => ({ reach: 1.4, parts: [
        part(CHARCOAL, both((path, side) => {
            path.roundRect(-0.94, side * 0.36 - 0.15, 0.42, 0.3, 0.12);
        }), { outline: CHARCOAL_RIM, width: 0.82 }),
        part(0xf177dd, (path) => {
            path.moveTo(1.12, -0.18);
            path.quadraticCurveTo(1.36, 0, 1.12, 0.18);
            path.quadraticCurveTo(0.44, 0.68, -0.54, 0.98);
            path.quadraticCurveTo(-0.88, 1.06, -0.88, 0.72);
            path.quadraticCurveTo(-0.82, 0.34, -0.52, 0);
            path.quadraticCurveTo(-0.82, -0.34, -0.88, -0.72);
            path.quadraticCurveTo(-0.88, -1.06, -0.54, -0.98);
            path.quadraticCurveTo(0.44, -0.68, 1.12, -0.18);
            path.closePath();
        }, { outline: 0xa33b92 }),
        part(0xa33b92, (path) => {
            addCapsule(path, 0.22, 0, 0.74, 0, 0.064);
            addCapsule(path, 0.22, 0, -0.38, -0.44, 0.058);
            addCapsule(path, 0.22, 0, -0.38, 0.44, 0.058);
        }, none),
    ] }),

    // Desert swarm Formation Interceptor: #333333 jet nozzle, deep-orchid swept delta wings tucked under plump spindle fuselage & recessed dorsal spine + ribs
    crasherPack: () => ({ reach: 1.5, parts: [
        part(CHARCOAL, (path) => path.roundRect(-1.24, -0.19, 0.42, 0.38, 0.13), { outline: CHARCOAL_RIM, width: 0.8 }),
        part(0xc447b0, both((path, side) => {
            path.moveTo(0.36, side * 0.26);
            path.quadraticCurveTo(-0.14, side * 1.04, -0.8, side * 1.05);
            path.quadraticCurveTo(-1.04, side * 1.02, -0.96, side * 0.72);
            path.quadraticCurveTo(-0.78, side * 0.36, -0.52, side * 0.26);
            path.closePath();
        }), { outline: 0x822873, width: 0.88 }),
        part(0xf177dd, (path) => {
            path.moveTo(1.18, -0.16);
            path.quadraticCurveTo(1.42, 0, 1.18, 0.16);
            path.quadraticCurveTo(0.56, 0.54, -0.46, 0.48);
            path.quadraticCurveTo(-1.04, 0.42, -1.06, 0);
            path.quadraticCurveTo(-1.04, -0.42, -0.46, -0.48);
            path.quadraticCurveTo(0.56, -0.54, 1.18, -0.16);
            path.closePath();
        }, { outline: 0xa33b92 }),
        part(0xa33b92, (path) => {
            addCapsule(path, -0.72, 0, 0.56, 0, 0.058);
            for (const x of [-0.42, 0.06]) {
                path.moveTo(x, -0.27);
                path.quadraticCurveTo(x - 0.1, 0, x, 0.27);
                path.quadraticCurveTo(x - 0.01, 0, x, -0.27);
                path.closePath();
            }
        }, none),
    ] }),

    // Desert Armored Scarab-Ram: tucked head & curved horns seated in pronotum scoop, T-junction pronotum/elytra sutures & paired dorsal dimples in rim shade
    charger: (action) => {
        const charging = action === "charge";
        const shell = charging ? 0xd9489b : 0xc94fb6;
        const rim = charging ? 0x8c225d : 0x822974;
        return { reach: 1.66, parts: [
            part(CHARCOAL, both((path, side) => {
                for (const [x, y, rot] of [[0.22, 0.84, 0.45], [-0.36, 0.88, -0.25]] as const) {
                    oval(x, side * y, 0.24, 0.14, side * rot)(path);
                }
            }), { outline: CHARCOAL_RIM, width: 0.8 }),
            part(0xfff0cf, both((path, side) => {
                const flare = charging ? 0.62 : 0.76;
                path.moveTo(0.58, side * 0.34);
                path.quadraticCurveTo(0.86, side * 1.18, 1.54, side * flare);
                path.quadraticCurveTo(1.58, side * (flare - 0.11), 1.44, side * (flare - 0.14));
                path.quadraticCurveTo(1.02, side * 0.74, 0.86, side * 0.18);
                path.closePath();
            }), { outline: 0x9c8152, width: 0.88 }),
            part(charging ? 0xb83780 : 0xa63a96, oval(0.68, 0, 0.46, 0.52), { outline: rim, width: 0.9 }),
            part(charging ? 0xff3b3b : INK, both((path, side) => oval(0.92, side * 0.24, 0.11, 0.08, -side * 0.3)(path)), none),
            part(shell, (path) => {
                path.moveTo(0.58, -0.62);
                path.quadraticCurveTo(0.28, 0, 0.58, 0.62);
                path.quadraticCurveTo(0.06, 0.98, -0.52, 0.9);
                path.quadraticCurveTo(-1.14, 0.8, -1.14, 0);
                path.quadraticCurveTo(-1.14, -0.8, -0.52, -0.9);
                path.quadraticCurveTo(0.06, -0.98, 0.58, -0.62);
                path.closePath();
            }, { outline: rim }),
            part(rim, (path) => {
                addCapsule(path, -0.88, 0, 0.09, 0, 0.058);
                path.moveTo(0.26, -0.6);
                path.quadraticCurveTo(0.02, 0, 0.26, 0.6);
                path.quadraticCurveTo(0.15, 0, 0.26, -0.6);
                path.closePath();
                discs(
                    [-0.66, -0.34, 0.105], [-0.66, 0.34, 0.105],
                    [-0.24, -0.44, 0.12], [-0.24, 0.44, 0.12],
                    [0.25, -0.36, 0.09], [0.25, 0.36, 0.09],
                )(path);
            }, none),
        ] };
    },

    // Bowed honeycomb nest of wax, four cells sealed with honey and three open brood portals
    hive: () => {
        const cells = [[0, 0], ...Array.from({ length: 6 }, (_, i) => at(i * PI / 3 + PI / 6, 0.57))] as const;
        const isOpen = (i: number): boolean => i === 0 || i === 2 || i === 5;
        return { reach: 1.2, parts: [
            part(0xf0a626, (path) => addBowedPolygon(path, 0, 0, 6, 0, 1.13, 1.07), { outline: 0x9c610c }),
            part(0xfcba3d, (path) => addBowedPolygon(path, 0, 0, 6, 0, 0.92, 1.06), none),
            part(0xffe588, (path) => cells.forEach(([x, y], i) => {
                if (!isOpen(i)) addBowedPolygon(path, x, y, 6, 0, 0.265, 1.08);
            }), { outline: 0xc27f16, width: 0.65 }),
            part(0xfff9de, (path) => cells.forEach(([x, y], i) => {
                if (!isOpen(i)) discs([x - 0.07, y - 0.07, 0.065])(path);
            }), none),
            part(0x5c360b, (path) => cells.forEach(([x, y], i) => {
                if (isOpen(i)) addBowedPolygon(path, x, y, 6, 0, 0.265, 1.08);
            }), { outline: 0xb87312, width: 0.68 }),
            part(0x361e04, (path) => cells.forEach(([x, y], i) => {
                if (isOpen(i)) discs([x + 0.03, y + 0.03, 0.14])(path);
            }), none),
        ] };
    },

    // Authentic florr Bee/Wasp grammar: #333333 stinger & clubbed feelers, plump oval body, bowed bands & translucent wings
    drone: () => {
        let wingL: Path2D | undefined, wingR: Path2D | undefined;
        return {
            reach: 1.44,
            parts: [
                part(CHARCOAL, shape([[-0.82, -0.22], [-1.34, 0], [-0.82, 0.22]]), { outline: CHARCOAL_RIM, width: 0.8 }),
                part(CHARCOAL, both((path, side) => {
                    path.moveTo(0.76, side * 0.16);
                    path.quadraticCurveTo(1.06, side * 0.18, 1.2, side * 0.48);
                    path.quadraticCurveTo(1.0, side * 0.3, 0.72, side * 0.26);
                    path.closePath();
                    discs([1.22, side * 0.5, 0.13])(path);
                }), { outline: CHARCOAL_RIM, width: 0.6 }),
                part(0xffd646, oval(0, 0, 0.98, 0.68), { outline: 0xad7e12 }),
                part(CHARCOAL, (path) => {
                    for (const [xL, w, hTop] of [[-0.54, 0.26, 0.57], [0.02, 0.26, 0.64]] as const) {
                        const xR = xL + w;
                        path.moveTo(xL, -hTop);
                        path.lineTo(xR, -hTop);
                        path.quadraticCurveTo(xR - 0.12, 0, xR, hTop);
                        path.lineTo(xL, hTop);
                        path.quadraticCurveTo(xL - 0.12, 0, xL, -hTop);
                        path.closePath();
                    }
                }, none),
                part(0xeef8ff, both((path, side) => oval(-0.14, side * 0.62, 0.56, 0.3, -side * 0.48)(path)), { outline: 0x8eaab8, width: 0.65 }),
            ],
            overlay(ctx, _border, now, colors, calm) {
                if (calm) return;
                if (!wingL || !wingR) {
                    wingL = new Path2D(); oval(-0.14, -0.58, 0.58, 0.31, -0.52)(wingL);
                    wingR = new Path2D(); oval(-0.14, 0.58, 0.58, 0.31, 0.52)(wingR);
                }
                const beat = Math.sin(now * 0.024) * 0.16;
                const prev = ctx.globalAlpha;
                for (const side of [-1, 1] as const) {
                    ctx.save();
                    ctx.rotate(side * beat);
                    ctx.globalAlpha = prev * 0.5;
                    ctx.fillStyle = colors.fill(0xffffff);
                    ctx.fill(side < 0 ? wingL : wingR);
                    ctx.restore();
                }
                ctx.globalAlpha = prev;
            },
        };
    },

    // Rings of sand-coloured chitin armour behind a head with curved bone jaws (dorsal median keel + paired dimples in rim shade)
    sandWyrm: (action) => (action === "tail" ? { reach: 1.32, parts: [
        part(0xd99a4e, (path) => {
            path.moveTo(0.84, -0.72);
            path.quadraticCurveTo(0.92, 0, 0.84, 0.72);
            path.quadraticCurveTo(-0.14, 0.66, -1.16, 0.14);
            path.quadraticCurveTo(-1.32, 0, -1.16, -0.14);
            path.quadraticCurveTo(-0.14, -0.66, 0.84, -0.72);
            path.closePath();
        }, { outline: 0x8a5a24 }),
        part(0x8a5a24, (path) => {
            addCapsule(path, -0.68, 0, 0.56, 0, 0.055);
            discs([0.28, -0.32, 0.09], [0.28, 0.32, 0.09], [-0.22, -0.22, 0.07], [-0.22, 0.22, 0.07])(path);
        }, none),
    ] } : action === "body" ? { reach: 1.24, parts: [
        part(0xf2d9a8, both((path, side) => along(path, side * 1.72, [[0.68, -0.24], [1.26, -0.1], [0.68, 0.24]])), { outline: 0x8a5a24, width: 0.72 }),
        part(0xe0a458, discs([0, 0, 0.94]), { outline: 0x8a5a24 }),
        part(0x8a5a24, (path) => {
            addCapsule(path, -0.52, 0, 0.52, 0, 0.058);
            path.moveTo(-0.12, -0.58);
            path.quadraticCurveTo(0.14, 0, -0.12, 0.58);
            path.quadraticCurveTo(0.02, 0, -0.12, -0.58);
            path.closePath();
            discs([-0.4, -0.36, 0.095], [-0.4, 0.36, 0.095], [0.28, -0.36, 0.095], [0.28, 0.36, 0.095])(path);
        }, none),
    ] } : { reach: 1.52, parts: [
        part(0xf2d9a8, both((path, side) => {
            path.moveTo(0.55, side * 0.6);
            path.quadraticCurveTo(1.34, side * 0.92, 1.54, side * 0.12);
            path.quadraticCurveTo(1.12, side * 0.42, 0.72, side * 0.18);
            path.closePath();
        }), { outline: 0x8a5a24, width: 0.85 }),
        part(0xe0a458, (path) => {
            path.moveTo(0.98, 0);
            path.bezierCurveTo(0.98, -0.72, 0.2, -1.06, -0.62, -0.86);
            path.quadraticCurveTo(-1.08, 0, -0.62, 0.86);
            path.bezierCurveTo(0.2, 1.06, 0.98, 0.72, 0.98, 0);
            path.closePath();
        }, { outline: 0x8a5a24 }),
        part(0x8a5a24, (path) => {
            addCapsule(path, -0.68, 0, 0.22, 0, 0.06);
            discs([-0.38, -0.36, 0.105], [-0.38, 0.36, 0.105], [0.04, -0.28, 0.085], [0.04, 0.28, 0.085])(path);
        }, none),
        part(INK, discs([0.46, -0.46, 0.14], [0.46, 0.46, 0.14]), none),
        part(0xffffff, discs([0.51, -0.49, 0.048], [0.51, 0.43, 0.048]), none),
    ] }),

    // A 6-point beveled glacier prism, gleaming white while it freezes
    frostCrystal: (action) => {
        const pale = action === "ice";
        return { reach: 1.4, parts: [
            part(pale ? 0xe8f9ff : 0x86d8f7, around(6, 0, (path, a) => along(path, a, [[1.38, 0], [0.84, 0.34], [0.32, 0.2], [0.32, -0.2], [0.84, -0.34]])), { outline: 0x3588b3 }),
            part(pale ? 0x9be0f7 : 0xe8f9ff, around(6, 0, (path, a) => along(path, a, [[1.14, 0], [0.8, 0.14], [0.42, 0], [0.8, -0.14]])), none),
            part(pale ? 0xffffff : 0x4fbbe8, (path) => addBowedPolygon(path, 0, 0, 6, PI / 6, 0.54, 1.05), { outline: 0x3588b3, width: 0.8 }),
            part(0xffffff, (path) => addPolygon(path, 0, 0, 6, PI / 6, 0.25), none),
        ] };
    },

    // florr Starfish exact G1 normal-offset 5-arm contour: uniform cushioned round tips + smooth U-shaped valleys (zero acute spikes or shoulder kinks!)
    venomStar: () => {
        const addStarfishOffset = (path: Path2D, rArm: number, offset: number, waist: number): void => {
            const tips = Array.from({ length: 5 }, (_, i) => at(i * 0.4 * PI, rArm));
            const steps = 14;
            for (let i = 0; i < 5; i++) {
                const pPrev = tips[(i + 4) % 5], p0 = tips[i], p1 = tips[(i + 1) % 5];
                const cPrevX = (pPrev[0] + p0[0]) * waist, cPrevY = (pPrev[1] + p0[1]) * waist;
                const cNextX = (p0[0] + p1[0]) * waist, cNextY = (p0[1] + p1[1]) * waist;
                const inAngle = Math.atan2(-(p0[0] - cPrevX), p0[1] - cPrevY);
                const outAngle = Math.atan2(-(cNextX - p0[0]), cNextY - p0[1]);
                const sx = p0[0] + offset * Math.cos(inAngle), sy = p0[1] + offset * Math.sin(inAngle);
                if (i === 0) path.moveTo(sx, sy);
                else path.lineTo(sx, sy);
                path.arc(p0[0], p0[1], offset, inAngle, outAngle);
                for (let s = 1; s < steps; s++) {
                    const t = s / steps, mt = 1 - t;
                    const bx = mt * mt * p0[0] + 2 * mt * t * cNextX + t * t * p1[0];
                    const by = mt * mt * p0[1] + 2 * mt * t * cNextY + t * t * p1[1];
                    const dx = mt * (cNextX - p0[0]) + t * (p1[0] - cNextX);
                    const dy = mt * (cNextY - p0[1]) + t * (p1[1] - cNextY);
                    const inv = offset / Math.hypot(dx, dy);
                    path.lineTo(bx + dy * inv, by - dx * inv);
                }
            }
            path.closePath();
        };
        return { reach: 1.4, parts: [
            part(0x49c252, (path) => addStarfishOffset(path, 1.11, 0.185, 0.055), { outline: 0x287532, width: 1.12 }),
            part(0xcff274, (path) => {
                for (let i = 0; i < 5; i++) {
                    const a = i * 0.4 * PI;
                    discs([...at(a, 0.44), 0.145], [...at(a, 0.77), 0.11], [...at(a, 1.04), 0.076])(path);
                }
            }, none),
            part(0x8e44ad, discs([0, 0, 0.19]), { outline: 0x5b2a72, width: 0.72 }),
        ] };
    },

    venomShot: () => ({ reach: 1.5, parts: [
        part(0x9be04a, (path) => {
            path.moveTo(-1.45, 0);
            path.quadraticCurveTo(-0.3, -0.95, 0.4, -0.82);
            path.arc(0.35, 0, 0.85, -1.4, 1.4);
            path.quadraticCurveTo(-0.3, 0.95, -1.45, 0);
            path.closePath();
        }, { outline: 0x3f8a2a }),
        part(0xdcf788, discs([0.48, -0.24, 0.24]), none),
    ] }),

    // Bolted chamfered 3-barrel industrial turret with single red optic lens
    sentry: () => ({ reach: 1.55, parts: [
        part(DARK, (path) => addBowedPolygon(path, 0, 0, 8, PI / 8, 1.06, 1.04), { outline: 0x363b42 }),
        part(STEEL, around(8, 0, (path, a) => discs([...at(a, 0.84), 0.085])(path)), none),
        part(GUN, (path) => {
            for (const a of [-0.42, 0.42, 0]) along(path, a, [[0.3, -0.15], [1.4, -0.19], [1.4, 0.19], [0.3, 0.15]]);
        }, { outline: 0x5e6570, width: 0.9 }),
        part(0xcad1d9, discs([0, 0, 0.68]), { outline: 0x6e7782 }),
        part(0xe5eaf0, discs([-0.1, -0.12, 0.24]), none),
        part(INK, discs([0.2, 0, 0.3]), none),
        part(RED, discs([0.24, 0, 0.19]), none),
        part(0xffb8ba, discs([0.28, -0.05, 0.06]), none),
    ] }),

    // A shot, or a piece of light thrown back by a Mirror
    shell: (action) => (action in ROUNDS ? ROUNDS[action as keyof typeof ROUNDS]() : zoneMobRound(action)?.() ?? (action === "glass" ? { reach: 1.7, parts: [
        part(0xc9f1ff, shape([[1.65, 0], [0.1, 0.78], [-1.3, 0], [0.1, -0.78]]), { outline: 0x2f87a8 }),
        part(0xffffff, shape([[1.05, -0.04], [0.06, -0.46], [-0.7, -0.04]]), none),
    ] } : { reach: 1.1, parts: [part(RED, discs([0, 0, 1])), part(0xff9c98, discs([-0.28, -0.3, 0.3]), none)] })),

    // Armored vanguard construct behind a curved energy-rimmed shield (trailing 3 parts sliced off on "lowered"!)
    shieldBearer: () => ({ reach: 1.55, parts: [
        part(0x586ed6, discs([-0.08, 0, 0.94]), { outline: 0x364696 }),
        part(0x788df0, (path) => arc(path, 0.56, 0.86, 0.72, PI), none),
        part(0xc94c4c, (path) => {
            path.moveTo(0.08, -0.22);
            path.lineTo(-1.36, -0.15);
            path.lineTo(-1.14, 0);
            path.lineTo(-1.36, 0.15);
            path.lineTo(0.08, 0.22);
            path.closePath();
        }, { outline: 0x822929, width: 0.8 }),
        part(0xcad1da, discs([0.04, 0, 0.55]), { outline: 0x6f7885 }),
        part(INK, box(0.28, -0.33, 0.14, 0.66, 0.06), none),
        // Trailing 3 shield parts (removed when action === "lowered")
        part(0x8fa1b5, (path) => arc(path, 1.11, 1.47, PI / 3), { outline: 0x3d4a59 }),
        part(0x63e2ff, (path) => arc(path, 1.23, 1.35, PI / 3 - 0.11), none),
        part(0xffd447, discs([1.29, 0, 0.19]), { outline: 0x8a6410, width: 0.72 }),
    ] }),

    // Scavenger tank patched together on heavy dark treads
    rogueTank: (action) => ({ reach: 1.7, parts: [
        part(CHARCOAL, both((path, side) => path.roundRect(-0.94, side * 0.92 - 0.21, 1.76, 0.42, 0.14)), { outline: CHARCOAL_RIM }),
        ...rogueGun(action),
        part(0xbd8d4f, discs([0, 0, 0.94]), { outline: 0x6e4c1f }),
        part(0x8b9c62, box(-0.68, -0.66, 0.76, 0.58, 0.12), { outline: 0x5c693d, width: 0.65 }),
        part(0x9ca6b2, box(-0.24, 0.12, 0.68, 0.58, 0.12), { outline: 0x5f6873, width: 0.65 }),
        part(0xe0483e, (path) => addCapsule(path, 0.26, -0.36, 0.58, -0.1, 0.085), none),
        part(0x4a3a1f, discs([-0.52, -0.48, 0.055], [-0.08, -0.48, 0.055], [-0.08, 0.54, 0.055], [0.3, 0.26, 0.055]), none),
    ] }),

    // Six launch tubes in a bowed olive-steel bunker (first 2 parts kept when action === "open"!)
    rocketNest: () => ({ reach: 1.2, parts: [
        part(0x5e7050, (path) => addBowedPolygon(path, 0, 0, 6, 0, 1.15, 1.06), { outline: 0x36422d }),
        part(0x293224, around(6, PI / 6, (path, a) => discs([...at(a, 0.66), 0.28])(path)), { outline: 0x45543b, width: 0.55 }),
        part(0xf4f6f8, around(6, PI / 6, (path, a) => discs([...at(a, 0.66), 0.195])(path)), none),
        part(RED, around(6, PI / 6, (path, a) => discs([...at(a, 0.66), 0.115])(path)), none),
        part(0xffd447, (path) => addBowedPolygon(path, 0, 0, 3, 0, 0.31, 1.06), { outline: 0x7d5810, width: 0.75 }),
    ] }),

    missile: (action) => (action in ROCKETS ? ROCKETS[action as keyof typeof ROCKETS]() : { reach: 1.7, parts: [
        part(0xffb347, shape([[-0.92, -0.26], [-1.7, 0], [-0.92, 0.26]]), none),
        part(RED, both((path, side) => shape([[-0.98, side * 0.92], [-0.98, side * 0.3], [-0.3, side * 0.3]])(path)), { width: 0.85 }),
        part(0xf4f4f4, box(-0.98, -0.4, 1.5, 0.8, 0.12), { outline: 0x8b9098 }),
        part(RED, (path) => {
            path.moveTo(0.5, -0.42);
            path.quadraticCurveTo(1.22, -0.3, 1.42, 0);
            path.quadraticCurveTo(1.22, 0.3, 0.5, 0.42);
            path.closePath();
        }),
    ] }),

    // Armored twin-bay drone carrier with filled runway dashes & rear amber thrusters
    carrier: () => ({ reach: 1.5, parts: [
        part(0xffb347, both((path, side) => path.roundRect(-1.36, side * 0.5 - 0.14, 0.42, 0.28, 0.07)), { outline: 0xa86c12, width: 0.75 }),
        part(STEEL, shape([[1.36, -0.32], [1.36, 0.32], [0.44, 1.12], [-0.78, 1.12], [-1.12, 0.64], [-1.12, -0.64], [-0.78, -1.12], [0.44, -1.12]]), { outline: 0x525a66 }),
        part(0xa7b1bd, shape([[1.22, -0.24], [0.38, -0.94], [-0.68, -0.94], [-0.68, 0.94], [0.38, 0.94], [1.22, 0.24]]), none),
        part(0x5d6570, box(-0.9, -0.25, 2.04, 0.5, 0.08), none),
        part(0xffe08a, (path) => {
            for (const x of [-0.68, -0.2, 0.28, 0.74]) path.roundRect(x, -0.045, 0.24, 0.09, 0.04);
        }, none),
        part(INK, both((path, side) => path.roundRect(-0.66, side * 0.68 - 0.24, 0.94, 0.48, 0.09)), { outline: 0x525a66, width: 0.7 }),
        part(0xffd447, both((path, side) => {
            for (const x of [-0.46, -0.02]) shape([[x + 0.2, side * 0.68], [x - 0.12, side * 0.68 + 0.15], [x - 0.12, side * 0.68 - 0.15]])(path);
        }), none),
    ] }),

    mine: (action) => (action === "drift" ? driftMine() : action === "mega" ? megaTrap() : { reach: 1.4, parts: [
        part(0x4a4f57, around(8, PI / 8, (path, a) => along(path, a, [[1.36, 0], [0.7, 0.24], [0.7, -0.24]]))),
        part(0x6b737e, discs([0, 0, 0.88]), { outline: 0x343940 }),
        part(RED, discs([0, 0, 0.34]), { outline: 0x343940, width: 0.8 }),
        part(0xffb5b8, discs([-0.08, -0.08, 0.09]), none),
    ] }),

    minion: () => ({ reach: 1.5, parts: [
        part(GUN, shape([[0.3, -0.24], [1.42, -0.3], [1.42, 0.3], [0.3, 0.24]]), { outline: 0x626873 }),
        part(0xf274dc, box(-0.86, -0.86, 1.62, 1.72, 0.36), { outline: 0xa33b92 }),
        part(0xffc4f3, discs([-0.06, 0, 0.38]), none),
    ] }),

    // Curved mirror shield in a golden frame with filled timber battens & crystal shards
    mirror: (action) => {
        const broken = action === "broken";
        return { reach: 1.45, parts: [
            part(0x9c6434, (path) => {
                path.arc(0.1, 0, 1.02, PI / 3, -PI / 3);
                path.closePath();
            }, { outline: 0x5e3a1a }),
            part(0x7a4b23, (path) => {
                addCapsule(path, -0.62, -0.42, -0.62, 0.42, 0.055);
                addCapsule(path, -0.18, -0.72, -0.18, 0.72, 0.055);
            }, none),
            part(broken ? 0xb79045 : 0xf5c449, (path) => arc(path, 0.52, 1.42, PI / 3 + 0.06), { outline: 0x94691a }),
            part(broken ? 0x4d5966 : action === "focus" ? 0xffffff : 0xc9f3ff, (path) => arc(path, 0.71, 1.23, PI / 3 - 0.08), { outline: 0x94691a, width: 0.7 }),
            part(broken ? 0xc9f3ff : 0xffffff, (path) => {
                for (const points of broken ? [[[-0.86, 0.78], [-0.6, 0.78], [-0.76, 1.12]], [[0.5, 1.2], [0.8, 1.2], [0.66, 0.9]]]
                    : [[[-0.72, 0.78], [-0.5, 0.78], [-0.38, 1.16], [-0.6, 1.16]], [[-0.3, 0.78], [-0.2, 0.78], [-0.1, 1.16], [-0.2, 1.16]]]) shape(points.map(([a, d]) => at(a, d)))(path);
            }, none),
            ...(action === "cracked" ? [part(0x3a7a96, (path) => {
                addCapsule(path, ...at(0.12, 0.74), ...at(0.22, 1.18), 0.032);
                addCapsule(path, ...at(0.18, 0.94), ...at(0.72, 0.88), 0.028);
                addCapsule(path, ...at(0.14, 1.02), ...at(-0.38, 1.08), 0.028);
            }, none)] : []),
        ] };
    },

    // Billowing spectral hood with curved trailing wisps & void cowl
    wraith: (action) => ({ reach: 1.67, parts: [
        part(0x6b56b3, (path) => {
            path.moveTo(1.12, 0);
            path.bezierCurveTo(1.1, -0.84, 0.34, -1.12, -0.34, -0.92);
            path.quadraticCurveTo(-0.84, -1.04, -1.34, -0.96);
            path.quadraticCurveTo(-1.02, -0.68, -0.88, -0.5);
            path.quadraticCurveTo(-1.26, -0.44, -1.6, -0.3);
            path.quadraticCurveTo(-1.24, -0.12, -0.98, 0);
            path.quadraticCurveTo(-1.24, 0.12, -1.6, 0.3);
            path.quadraticCurveTo(-1.26, 0.44, -0.88, 0.5);
            path.quadraticCurveTo(-1.02, 0.68, -1.34, 0.96);
            path.quadraticCurveTo(-0.84, 1.04, -0.34, 0.92);
            path.bezierCurveTo(0.34, 1.12, 1.1, 0.84, 1.12, 0);
            path.closePath();
        }, { outline: 0x35295e }),
        part(0x846fd1, (path) => {
            path.moveTo(0.96, 0);
            path.quadraticCurveTo(0.62, -0.74, -0.26, -0.68);
            path.quadraticCurveTo(0.12, 0, -0.26, 0.68);
            path.quadraticCurveTo(0.62, 0.74, 0.96, 0);
            path.closePath();
        }, none),
        part(0x231a40, oval(0.42, 0, 0.5, 0.56), none),
        action === "spent" ? part(0x8ff0ff, both((path, side) => addCapsule(path, 0.5, side * 0.13, 0.63, side * 0.36, 0.036)), none)
            : action === "charge" ? part(RED, both((path, side) => oval(0.6, side * 0.25, 0.27, 0.15, side * 0.6)(path)), { outline: 0xffb3ad, width: 0.45 })
                : part(0x8ff0ff, both((path, side) => oval(0.56, side * 0.24, 0.2, 0.11, side * 0.5)(path)), none),
    ] }),

    fallenTank: (action) => ({ reach: 1.65, parts: [
        ...(action === "spike" ? [part(GUN, around(12, 0, (path, a) => along(path, a, [[1.5, 0], [0.8, 0.21], [0.8, -0.21]])))]
            : action === "megaTrapper" ? [part(GUN, box(0.4, -0.42, 0.72, 0.84, 0.05)), part(GUN, shape([[1.1, -0.42], [1.56, -0.68], [1.56, 0.68], [1.1, 0.42]]))]
            : [part(GUN, box(0.4, -0.32, 1.2, 0.64, 0.05)), part(DARK, box(1.28, -0.4, 0.3, 0.8, 0.06))]),
        part(SLATE, discs([0, 0, 1]), { outline: RIM }),
        part(0x6d6489, both((path, side) => arc(path, 0.62, 0.98, 0.5, side * 2.15)), { outline: NIGHT, width: 0.7 }),
        fissures([[-0.12, -0.95], [0.03, -0.7], [-0.1, -0.52]], [[-0.93, 0.08], [-0.66, -0.02], [-0.5, 0.12]], [[0.3, 0.92], [0.2, 0.66], [0.36, 0.5]]),
        ...reactorCore(0.16, 0.24),
    ] }),

    // Armored Crasher-Carrier Sentinel Boss: swept delta stabilizer wings, 3-chute rear hangar, rounded alloy hull with dorsal seam & golden core crest (zero eyes)
    guardian: () => ({ reach: 1.88, parts: [
        part(0xb3429c, both((path, side) => {
            path.moveTo(0.46, side * 0.42);
            path.quadraticCurveTo(0.05, side * 1.18, -0.66, side * 1.62);
            path.quadraticCurveTo(-0.98, side * 1.62, -1.12, side * 1.42);
            path.quadraticCurveTo(-0.92, side * 0.98, -0.82, side * 0.42);
            path.closePath();
        }), { outline: 0x661b57 }),
        part(0x661b57, both((path, side) => {
            addCapsule(path, -0.22, side * 0.82, -0.78, side * 1.34, 0.048);
            discs([-0.46, side * 0.72, 0.075], [-0.72, side * 1.04, 0.075])(path);
        }), none),
        part(0x873078, (path) => {
            path.moveTo(-0.68, -0.66);
            path.quadraticCurveTo(-1.44, -0.6, -1.44, -0.44);
            path.lineTo(-1.44, 0.44);
            path.quadraticCurveTo(-1.44, 0.6, -0.68, 0.66);
            path.closePath();
        }, { outline: 0x54164a }),
        part(0x2e0b29, (path) => {
            for (const y of [-0.32, 0, 0.32]) path.roundRect(-1.43, y - 0.1, 0.36, 0.2, 0.06);
        }, none),
        part(0xf274dc, (path) => {
            path.moveTo(1.56, -0.14);
            path.quadraticCurveTo(1.74, 0, 1.56, 0.14);
            path.quadraticCurveTo(1.02, 0.66, 0.32, 0.84);
            path.quadraticCurveTo(-0.36, 0.98, -0.9, 0.9);
            path.quadraticCurveTo(-0.74, 0.44, -0.64, 0);
            path.quadraticCurveTo(-0.74, -0.44, -0.9, -0.9);
            path.quadraticCurveTo(-0.36, -0.98, 0.32, -0.84);
            path.quadraticCurveTo(1.02, -0.66, 1.56, -0.14);
            path.closePath();
        }, { outline: 0x782368 }),
        part(0x782368, (path) => {
            addCapsule(path, 0.54, 0, 1.28, 0, 0.048);
            discs([0.62, -0.46, 0.085], [0.62, 0.46, 0.085], [-0.46, -0.62, 0.085], [-0.46, 0.62, 0.085])(path);
        }, none),
        part(0xffd54a, (path) => {
            path.moveTo(0.32, -0.44);
            path.lineTo(0.02, -0.22);
            path.lineTo(0.42, 0);
            path.lineTo(0.02, 0.22);
            path.lineTo(0.32, 0.44);
            path.quadraticCurveTo(-0.12, 0.46, -0.38, 0.36);
            path.quadraticCurveTo(-0.46, 0, -0.38, -0.36);
            path.quadraticCurveTo(-0.12, -0.46, 0.32, -0.44);
            path.closePath();
        }, { outline: 0x8f620b, width: 0.68 }),
        part(RED, discs([-0.14, 0, 0.125]), { outline: 0x992026, width: 0.52 }),
        part(0xffb8ba, discs([-0.1, -0.04, 0.042]), none),
    ] }),

    // Golden 4-gate arcane sanctuary construct
    summoner: () => ({ reach: 1.5, parts: [
        part(0xc99a2e, around(4, 0, (path, a) => along(path, a, [[0.7, -0.5], [1.46, -0.36], [1.46, 0.36], [0.7, 0.5]])), { outline: 0x7d5a10 }),
        part(0x4f2166, around(4, 0, (path, a) => along(path, a, [[1.04, -0.27], [1.48, -0.22], [1.48, 0.22], [1.04, 0.27]])), none),
        part(0xffe869, (path) => addBowedPolygon(path, 0, 0, 4, PI / 4, 1.36, 1.06), { outline: 0x9c7a1c }),
        part(0xfff5b8, (path) => addBowedPolygon(path, 0, 0, 4, 0, 0.86, 1.06), { outline: 0xc9a23a, width: 0.72 }),
        part(0x8e44ad, discs([0, 0, 0.44]), { outline: 0x5b2a72, width: 0.9 }),
        part(0xedd6fa, (path) => addPolygon(path, 0, 0, 8, 0, (i) => (i % 2 ? 0.12 : 0.31)), none),
        part(0xc9a23a, around(4, PI / 4, (path, a) => discs([...at(a, 1.04), 0.1])(path)), none),
    ] }),

    cube: () => ({ reach: 1.45, parts: [
        part(0xffe869, box(-0.98, -0.98, 1.96, 1.96, 0.28), { outline: 0x9c7a1c }),
        part(0xfff6bf, box(-0.7, -0.7, 1.4, 1.4, 0.18), none),
        part(0x8e44ad, (path) => addBowedPolygon(path, 0, 0, 4, 0, 0.52, 1.06), { outline: 0x5b2a72, width: 0.65 }),
    ] }),

    ward: () => ({ reach: 1.3, parts: [
        part(0xc99a2e, (path) => addBowedPolygon(path, 0, 0, 4, 0, 1.26, 1.06), { outline: 0x7d5a10 }),
        part(0xe8cdf5, (path) => addBowedPolygon(path, 0, 0, 4, 0, 0.74, 1.06), { outline: 0x5b2a72, width: 0.8 }),
        part(0x8e44ad, discs([0, 0, 0.26]), none),
    ] }),

    // Triangular crimson fortress bastion with 3 trapper cannons, 3 turret domes & central reactor core
    defender: (action) => ({ reach: 1.7, parts: [
        part(GUN, around(3, 0, (path, a) => {
            along(path, a, [[0.4, -0.24], [1.2, -0.24], [1.2, 0.24], [0.4, 0.24]]);
            along(path, a, [[1.16, -0.24], [1.52, -0.46], [1.52, 0.46], [1.16, 0.24]]);
        }), { outline: 0x5d6470, width: 0.9 }),
        part(0xe85d5e, (path) => addBowedPolygon(path, 0, 0, 3, PI, 1.6, 1.06), { outline: 0x8a2f33 }),
        part(0xc44548, (path) => addBowedPolygon(path, 0, 0, 3, PI, 0.98, 1.05), none),
        part(0xf7a3a0, around(3, PI, (path, a) => discs([...at(a, 1.22), 0.36])(path)), { outline: 0x8a2f33, width: 0.78 }),
        part(0x8a2f33, around(3, PI, (path, a) => discs([...at(a, 1.22), 0.15])(path)), none),
        part(action === "exposed" ? 0xffe869 : 0xdfe6ec, (path) => addBowedPolygon(path, 0, 0, 6, 0, 0.45, 1.06), { outline: 0x5b1f22, width: 0.76 }),
        part(action === "exposed" ? 0xffffff : RED, discs([0, 0, 0.21]), none),
    ] }),

    // Corrupted 5-engine interceptor construct with filled arcane fissures & reactor core
    fallenBooster: () => ({ reach: 1.75, parts: [
        part(GLOW, (path) => {
            for (const [x, y] of [[-1.3, 0], [-1.16, 0.44], [-1.16, -0.44], [-0.82, 0.92], [-0.82, -0.92]]) shape([[x, y - 0.14], [x - 0.44, y], [x, y + 0.14]])(path);
        }, none),
        part(GUN, (path) => {
            for (const [x, y] of [[-1.32, 0], [-1.18, 0.44], [-1.18, -0.44], [-0.84, 0.92], [-0.84, -0.92]]) path.roundRect(x, y - 0.17, 0.6, 0.34, 0.06);
        }),
        part(NIGHT, both((path, side) => {
            path.moveTo(0.5, side * 0.44);
            path.quadraticCurveTo(0.06, side * 1.04, -0.36, side * 1.5);
            path.lineTo(-0.74, side * 1.42);
            path.quadraticCurveTo(-0.7, side * 0.96, -0.6, side * 0.5);
            path.closePath();
        }), { outline: RIM }),
        part(SLATE, (path) => {
            path.moveTo(1.62, 0);
            path.quadraticCurveTo(1.06, -0.52, 0.52, -0.64);
            path.lineTo(-0.74, -0.72);
            path.quadraticCurveTo(-0.98, 0, -0.74, 0.72);
            path.lineTo(0.52, 0.64);
            path.quadraticCurveTo(1.06, 0.52, 1.62, 0);
            path.closePath();
        }, { outline: RIM }),
        part(0x6d6489, shape([[1.16, 0], [0.42, 0.3], [-0.6, 0.34], [-0.6, -0.34], [0.42, -0.3]]), none),
        fissures([[-0.3, -0.68], [-0.16, -0.46], [-0.3, -0.36]], [[0.18, 0.66], [0.06, 0.44], [0.2, 0.34]]),
        ...reactorCore(0.2, 0.22),
    ] }),

    // Corrupted 4-bay Overlord construct with golden corner blades & filled arcane fissures
    fallenOverlord: () => ({ reach: 1.55, parts: [
        part(GUN, around(4, 0, (path, a) => along(path, a, [[0.6, -0.28], [1.46, -0.46], [1.46, 0.46], [0.6, 0.28]]))),
        part(0xe8c24a, around(4, PI / 4, (path, a) => along(path, a, [[1.5, 0], [0.8, 0.31], [0.8, -0.31]])), { outline: 0x7d5a10 }),
        part(SLATE, discs([0, 0, 1.02]), { outline: RIM }),
        part(NIGHT, discs([0, 0, 0.7]), none),
        part(0xe8c24a, around(8, PI / 8, (path, a) => along(path, a, [[0.92, 0], [0.66, 0.13], [0.66, -0.13]])), none),
        fissures([[-0.92, -0.2], [-0.74, -0.12], [-0.6, -0.24]], [[0.62, 0.72], [0.52, 0.5], [0.36, 0.5]]),
        ...reactorCore(0, 0.32),
    ] }),
} satisfies Partial<Record<Species, (action: string) => MobBody>>;
