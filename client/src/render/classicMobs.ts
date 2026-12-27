import type { Species } from "../../../shared/src/catalog/expedition";
import { addLine, addPolygon } from "./groundShapes";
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

// A tortoise whose shell has five sides
const tortoise = (shell: number, plate: number, skin: number, line: number): BodyPart[] => [
    part(skin, both((path, side) => {
        oval(0.72, side * 0.88, 0.46, 0.27, side * 0.75)(path);
        oval(-0.62, side * 0.98, 0.42, 0.25, side * 2.3)(path);
    }), { outline: 0x55702e }),
    part(skin, shape([[-0.9, -0.16], [-1.36, 0], [-0.9, 0.16]]), { outline: 0x55702e }),
    part(skin, oval(1.12, 0, 0.44, 0.36), { outline: 0x55702e }),
    part(INK, discs([1.3, -0.17, 0.08], [1.3, 0.17, 0.08]), none),
    part(shell, (path) => addPolygon(path, 0, 0, 5, PI, 1.08), { outline: line }),
    part(plate, (path) => addPolygon(path, 0, 0, 5, PI, 0.54), none),
    part(line, (path) => {
        for (let i = 0; i < 5; i++) addLine(path, [at(PI + i * 0.4 * PI, 0.54), at(PI + i * 0.4 * PI, 1)]);
    }, { isLine: true, width: 0.7 }),
];

// What fell: slate armour with something violet inside
const SLATE = 0x4d4566, NIGHT = 0x322b45, GLOW = 0xc58bff, RIM = 0x9a78dd;
const eye = (x: number, r: number): BodyPart[] => [
    part(NIGHT, discs([x, 0, r * 1.55]), { width: 0.8 }),
    part(GLOW, discs([x, 0, r]), { outline: "none" }),
    part(0xffffff, discs([x + r * 0.25, -r * 0.25, r * 0.32]), none),
];
const cracks = (...lines: readonly (readonly Point[])[]): BodyPart =>
    part(GLOW, (path) => lines.forEach((line) => addLine(path, line)), { isLine: true, width: 0.65 });

/** The gun of a Rogue Tank tells what it carries. */
const rogueGun = (weapon: string): BodyPart[] => (weapon === "trapper" ? [
    part(GUN, box(0.5, -0.24, 0.62, 0.48)),
    part(GUN, shape([[1.08, -0.24], [1.42, -0.46], [1.42, 0.46], [1.08, 0.24]])),
] : weapon === "factory" ? [
    part(GUN, box(0.5, -0.44, 0.62, 0.88)),
    part(DARK, box(1.06, -0.52, 0.28, 1.04, 0.05)),
] : weapon === "machinegun" ? [
    part(GUN, shape([[0.4, -0.24], [1.44, -0.44], [1.44, 0.44], [0.4, 0.24]])),
] : weapon === "hunter" ? [
    part(GUN, box(0.4, -0.2, 1.24, 0.4)),
    part(GUN, box(0.4, -0.32, 0.98, 0.64)),
] : weapon === "destroyer" ? [
    part(GUN, box(0.4, -0.46, 1.02, 0.92)),
] : weapon === "mortar" ? [
    part(GUN, box(0.4, -0.42, 0.72, 0.84)),
    part(DARK, discs([1.06, 0, 0.44])),
    part(INK, discs([1.06, 0, 0.26]), none),
] : weapon === "frost" ? [
    part(GUN, box(0.4, -0.26, 0.96, 0.52)),
    part(0x8fd0ee, box(1.16, -0.36, 0.28, 0.72, 0.05), { outline: 0x3f86ab }),
] : [
    part(GUN, box(0.4, -0.28, 0.92, 0.56)),
    part(RED, (path) => {
        path.moveTo(1.3, -0.19);
        path.quadraticCurveTo(1.72, 0, 1.3, 0.19);
        path.closePath();
    }, thin),
]);

/** The mobs that began as shapes of diep. `action`: what it does just now; a Sand Wyrm's says which part of it this is. */
export const CLASSIC = {
    // A bale of hay with two red strings
    square: () => ({ reach: 1.36, parts: [
        part(0xf3cf52, box(-1.02, -1.02, 2.04, 2.04, 0.2), { outline: 0xb08a22 }),
        part(0xffeaa0, (path) => {
            for (const [x, y, w] of [[-0.22, -0.7, 0.44], [-0.84, -0.42, 0.24], [0.62, -0.5, 0.22], [-0.2, -0.08, 0.4], [-0.84, 0.3, 0.24], [0.62, 0.18, 0.22], [-0.22, 0.56, 0.44]] as const)
                addLine(path, [[x, y], [x + w, y]]);
        }, { isLine: true, width: 0.5 }),
        part(0xc99c30, (path) => {
            for (const [x, y, w] of [[-0.84, -0.72, 0.24], [0.62, -0.78, 0.22], [-0.2, -0.38, 0.4], [-0.84, -0.06, 0.24], [0.62, -0.16, 0.22], [-0.2, 0.26, 0.4], [-0.84, 0.66, 0.24], [0.62, 0.52, 0.22], [-0.2, 0.84, 0.4]] as const)
                addLine(path, [[x, y], [x + w, y]]);
        }, { isLine: true, width: 0.5 }),
        part(0xb5573a, (path) => {
            for (const x of [-0.44, 0.44]) addLine(path, [[x, -0.98], [x, 0.98]]);
        }, { isLine: true, width: 1.05 }),
    ] }),
    // A dart: all of it points where it is going to charge
    triangle: () => ({ reach: 1.45, parts: [
        part(0xfc7677, shape([[1.42, 0], [-0.92, 1.12], [-0.5, 0], [-0.92, -1.12]])),
        part(0xffb3ad, shape([[1.12, -0.03], [-0.72, -0.86], [-0.44, -0.03]]), none),
        part(0xffffff, shape([[1.42, 0], [0.82, 0.29], [0.82, -0.29]]), { outline: 0xb95152, width: 0.8 }),
    ] }),
    pentagon: () => ({ reach: 1.59, parts: tortoise(0x768dfc, 0xa9b8ff, 0xb9d77a, 0x4c5fc0) }),
    // The same animal, grown old: spikes on the shell and a plate over the head
    alphaPentagon: () => ({ reach: 1.59, parts: [
        ...tortoise(0x5566d6, 0x7f90f0, 0x8fae62, 0x33409a),
        part(0xdfe6ff, around(5, 0, (path, a) => along(path, a, [[1.24, 0], [0.7, 0.17], [0.7, -0.17]])), { outline: 0x33409a, width: 0.6 }),
        part(0xdfe6ff, around(5, PI, (path, a) => along(path, a, [[1.12, 0], [0.76, 0.15], [0.42, 0], [0.76, -0.15]])), { outline: 0x33409a, width: 0.5 }),
        part(0x33409a, (path) => addPolygon(path, 0, 0, 5, PI, 0.3), none),
    ] }),
    // Small and angry, one of many
    crasher: () => ({ reach: 1.4, parts: [
        part(0xf177dd, shape([[1.36, 0], [0.1, 0.62], [-0.92, 1.1], [-0.52, 0], [-0.92, -1.1], [0.1, -0.62]])),
        part(0xffffff, both((path, side) => shape([[0.72, side * 0.09], [0.22, side * 0.44], [0.2, side * 0.12]])(path)), none),
    ] }),
    // A locust: long wings, a hard back
    crasherPack: () => ({ reach: 1.5, parts: [
        part(0xffc4f3, both((path, side) => oval(-0.32, side * 0.62, 0.86, 0.3, side * 2.62)(path)), { outline: 0xb056a0, width: 0.8 }),
        part(0xd95cc6, shape([[1.34, 0], [0.62, 0.5], [-0.5, 0.42], [-1.22, 0], [-0.5, -0.42], [0.62, -0.5]])),
        part(0x8d3a80, (path) => {
            for (const x of [-0.42, 0.02]) addLine(path, [[x, -0.36], [x, 0.36]]);
        }, { isLine: true, width: 0.8 }),
        part(0xffffff, discs([0.7, -0.22, 0.13], [0.7, 0.22, 0.13]), none),
    ] }),
    // A bull that shows its horns
    charger: (action) => ({ reach: 1.66, parts: [
        part(0xfff1d6, both((path, side) => {
            path.moveTo(0.5, side * 0.42);
            path.quadraticCurveTo(0.62, side * 1.24, 1.5, side * 0.72);
            path.quadraticCurveTo(0.98, side * 0.72, 0.9, side * 0.3);
            path.closePath();
        }), { outline: 0xa88f62, width: 0.85 }),
        part(0xc94fb6, oval(-0.24, 0, 0.98, 0.86)),
        part(0xe377d2, oval(0.62, 0, 0.56, 0.5)),
        part(0x8d3a80, (path) => {
            for (const x of [-0.86, -0.52, -0.18]) {
                path.moveTo(x, -0.44);
                path.quadraticCurveTo(x + 0.26, 0, x, 0.44);
            }
        }, { isLine: true, width: 0.9 }),
        part(action === "charge" ? RED : 0xffffff, discs([0.82, -0.22, 0.12], [0.82, 0.22, 0.12]), none),
        part(0x8d3a80, discs([1.05, -0.1, 0.05], [1.05, 0.1, 0.05]), none),
    ] }),
    // Cells of wax, some of them open
    hive: () => {
        const cells = [[0, 0], ...Array.from({ length: 6 }, (_, i) => at(i * PI / 3 + PI / 6, 0.6))] as const;
        const wax = (open: boolean) => (path: Path2D): void => cells.forEach(([x, y], i) => {
            if ((i === 0 || i === 2 || i === 5) === open) addPolygon(path, x, y, 6, 0, 0.29);
        });
        return { reach: 1.2, parts: [
            part(0xeda52b, (path) => addPolygon(path, 0, 0, 6, 0, 1.18), { outline: 0xa86c12 }),
            part(0xffdc73, wax(false), { outline: 0xc98a1e, width: 0.6 }),
            part(0x6b4210, wax(true), { outline: 0xc98a1e, width: 0.6 }),
        ] };
    },
    drone: () => ({ reach: 1.4, parts: [
        part(0xeaf6ff, both((path, side) => oval(-0.2, side * 0.72, 0.62, 0.34, side * 2.2)(path)), { outline: 0x8fa9b8, width: 0.7 }),
        part(0xffd23f, shape([[1.3, 0], [0.42, 0.56], [-0.62, 0.5], [-1.02, 0], [-0.62, -0.5], [0.42, -0.56]]), { outline: 0x8a6410 }),
        part(0x4a3a18, (path) => {
            for (const x of [-0.42, 0.08]) addLine(path, [[x, -0.42], [x, 0.42]]);
        }, { isLine: true, width: 1 }),
    ] }),
    // Rings of sand-coloured armour behind a head with jaws
    sandWyrm: (action) => (action === "tail" ? { reach: 1.3, parts: [
        part(0xd99a4e, shape([[0.86, -0.72], [0.86, 0.72], [-0.2, 0.52], [-1.3, 0], [-0.2, -0.52]]), { outline: 0x8a5a24 }),
        part(0xb9783a, (path) => addLine(path, [[0.2, -0.5], [0.2, 0.5]]), { isLine: true, width: 0.9 }),
    ] } : action === "body" ? { reach: 1.15, parts: [
        part(0xf2d9a8, both((path, side) => along(path, side * 1.72, [[0.7, -0.24], [1.24, -0.12], [0.7, 0.24]])), { outline: 0x8a5a24, width: 0.7 }),
        part(0xe0a458, discs([0, 0, 0.94]), { outline: 0x8a5a24 }),
        part(0xb9783a, (path) => {
            for (const x of [-0.36, 0.14]) {
                path.moveTo(x, -0.62);
                path.quadraticCurveTo(x + 0.32, 0, x, 0.62);
            }
        }, { isLine: true, width: 0.9 }),
    ] } : { reach: 1.5, parts: [
        part(0xf2d9a8, both((path, side) => {
            path.moveTo(0.55, side * 0.62);
            path.quadraticCurveTo(1.32, side * 0.92, 1.52, side * 0.12);
            path.quadraticCurveTo(1.12, side * 0.44, 0.72, side * 0.2);
            path.closePath();
        }), { outline: 0x8a5a24, width: 0.85 }),
        part(0xe0a458, (path) => {
            path.moveTo(0.98, 0);
            path.bezierCurveTo(0.98, -0.72, 0.2, -1.06, -0.62, -0.86);
            path.quadraticCurveTo(-1.08, 0, -0.62, 0.86);
            path.bezierCurveTo(0.2, 1.06, 0.98, 0.72, 0.98, 0);
            path.closePath();
        }, { outline: 0x8a5a24 }),
        part(0xb9783a, shape([[-0.5, -0.5], [0.06, 0], [-0.5, 0.5], [-0.24, 0]]), none),
        part(INK, discs([0.42, -0.46, 0.15], [0.42, 0.46, 0.15]), none),
        part(0xffffff, discs([0.47, -0.5, 0.05], [0.47, 0.42, 0.05]), none),
    ] }),
    // A flake of ice, white while it freezes
    frostCrystal: (action) => {
        const pale = action === "ice";
        return { reach: 1.4, parts: [
            part(pale ? 0xe6f8ff : 0x8fdcf7, around(6, 0, (path, a) => along(path, a, [[1.36, 0], [0.86, 0.34], [0.3, 0.2], [0.3, -0.2], [0.86, -0.34]])), { outline: 0x3a8fb8 }),
            part(pale ? 0x9be0f7 : 0xe6f8ff, around(6, 0, (path, a) => along(path, a, [[1.12, 0], [0.82, 0.13], [0.42, 0], [0.82, -0.13]])), none),
            part(pale ? 0xffffff : 0x55c0ea, (path) => addPolygon(path, 0, 0, 6, PI / 6, 0.54), { outline: 0x3a8fb8 }),
            part(0xffffff, (path) => addPolygon(path, 0, 0, 6, PI / 6, 0.24), none),
        ] };
    },
    // A starfish: poison leaves from the tip of every arm
    venomStar: () => ({ reach: 1.4, parts: [
        part(0x58c95a, (path) => {
            for (let i = 0; i < 5; i++) {
                const a = i * 0.4 * PI, half = 0.2 * PI;
                if (!i) path.moveTo(...at(-half, 0.6));
                path.bezierCurveTo(...at(a - 0.3, 0.9), ...at(a - 0.24, 1.42), ...at(a, 1.38));
                path.bezierCurveTo(...at(a + 0.24, 1.42), ...at(a + 0.3, 0.9), ...at(a + half, 0.6));
            }
            path.closePath();
        }, { outline: 0x2c7a37 }),
        part(0xd8f27a, (path) => {
            for (let i = 0; i < 5; i++) discs([...at(i * 0.4 * PI, 1.1), 0.14], [...at(i * 0.4 * PI, 0.72), 0.1])(path);
        }, none),
        part(0x8e44ad, discs([0, 0, 0.34]), { outline: 0x5b2a72, width: 0.8 }),
        part(0xd9a8ee, discs([0.08, -0.1, 0.11]), none),
    ] }),
    venomShot: () => ({ reach: 1.5, parts: [
        part(0x9be04a, (path) => {
            path.moveTo(-1.45, 0);
            path.quadraticCurveTo(-0.3, -0.95, 0.4, -0.82);
            path.arc(0.35, 0, 0.85, -1.4, 1.4);
            path.quadraticCurveTo(-0.3, 0.95, -1.45, 0);
            path.closePath();
        }, { outline: 0x3f8a2a }),
    ] }),

    // A gun on a bolted base; its three muzzles spread like its shots
    sentry: () => ({ reach: 1.55, parts: [
        part(DARK, (path) => addPolygon(path, 0, 0, 8, PI / 8, 1.08)),
        part(STEEL, around(8, 0, (path, a) => discs([...at(a, 0.86), 0.09])(path)), none),
        part(GUN, (path) => {
            for (const a of [-0.42, 0.42, 0]) along(path, a, [[0.3, -0.17], [1.4, -0.17], [1.4, 0.17], [0.3, 0.17]]);
        }),
        part(0xc3cad2, discs([0, 0, 0.66]), { outline: 0x7b848f }),
        part(INK, discs([0.2, 0, 0.3]), none),
        part(RED, discs([0.24, 0, 0.19]), none),
    ] }),
    // A shot, or a piece of light thrown back by a Mirror
    shell: (action) => (action in ROUNDS ? ROUNDS[action as keyof typeof ROUNDS]() : zoneMobRound(action)?.() ?? (action === "glass" ? { reach: 1.7, parts: [
        part(0xc9f1ff, shape([[1.65, 0], [0.1, 0.78], [-1.3, 0], [0.1, -0.78]]), { outline: 0x2f87a8 }),
        part(0xffffff, shape([[1.05, -0.04], [0.06, -0.46], [-0.7, -0.04]]), none),
    ] } : { reach: 1.1, parts: [part(RED, discs([0, 0, 1])), part(0xff9c98, discs([-0.28, -0.3, 0.3]), none)] })),
    // A knight behind a shield as wide as what it stops
    shieldBearer: () => ({ reach: 1.55, parts: [
        part(0x5a6fd6, discs([-0.08, 0, 0.94])),
        part(0xc94f4f, shape([[-1.36, -0.13], [0.1, -0.2], [0.1, 0.2], [-1.36, 0.13], [-1.16, 0]]), { outline: 0x8a3232, width: 0.8 }),
        part(0xc3cad2, (path) => {
            path.arc(0.04, 0, 0.54, 0, 2 * PI);
        }, { outline: 0x7b848f }),
        part(INK, (path) => path.roundRect(0.3, -0.34, 0.13, 0.68, 0.06), none),
        part(0x8fa0b3, (path) => arc(path, 1.12, 1.46, PI / 3), { outline: 0x3f4c5c }),
        part(0x61dfff, (path) => arc(path, 1.24, 1.34, PI / 3 - 0.12), none),
        part(0xffd23f, discs([1.29, 0, 0.19]), { outline: 0x8a6410, width: 0.7 }),
    ] }),
    // Patched together from what lies around
    rogueTank: (action) => ({ reach: 1.7, parts: [
        part(0x4a4f57, both((path, side) => path.roundRect(-0.92, side * 0.92 - 0.2, 1.72, 0.4, 0.12))),
        ...rogueGun(action),
        part(0xb98a4e, discs([0, 0, 0.94]), { outline: 0x6f4e22 }),
        part(0x8b9a63, shape([[-0.72, -0.5], [-0.1, -0.78], [0.1, -0.22], [-0.52, -0.02]]), { outline: 0x6f4e22, width: 0.6 }),
        part(0x9aa3ad, shape([[-0.3, 0.2], [0.42, 0.1], [0.48, 0.58], [-0.18, 0.76]]), { outline: 0x6f4e22, width: 0.6 }),
        part(0x4a3a1f, discs([-0.52, -0.42, 0.055], [-0.1, -0.56, 0.055], [-0.14, 0.58, 0.055], [0.34, 0.24, 0.055], [0.36, 0.48, 0.055]), none),
        part(0xe0483e, shape([[0.36, -0.44], [0.72, -0.12], [0.5, -0.04], [0.2, -0.3]]), none),
    ] }),
    // Six tubes, a rocket in each
    rocketNest: () => ({ reach: 1.2, parts: [
        part(0x5f7052, (path) => addPolygon(path, 0, 0, 6, 0, 1.18), { outline: 0x38442f }),
        part(0x2f382a, around(6, PI / 6, (path, a) => discs([...at(a, 0.68), 0.28])(path)), none),
        part(0xf4f4f4, around(6, PI / 6, (path, a) => discs([...at(a, 0.68), 0.2])(path)), none),
        part(RED, around(6, PI / 6, (path, a) => discs([...at(a, 0.68), 0.12])(path)), none),
        part(0xffd23f, (path) => addPolygon(path, 0, 0, 3, 0, 0.32), { outline: 0x38442f, width: 0.8 }),
    ] }),
    missile: (action) => (action in ROCKETS ? ROCKETS[action as keyof typeof ROCKETS]() : { reach: 1.7, parts: [
        part(0xffb347, shape([[-0.92, -0.26], [-1.7, 0], [-0.92, 0.26]]), none),
        part(RED, both((path, side) => shape([[-0.98, side * 0.92], [-0.98, side * 0.3], [-0.3, side * 0.3]])(path)), { width: 0.85 }),
        part(0xf4f4f4, box(-0.98, -0.4, 1.5, 0.8, 0.1), { outline: 0x8b9098 }),
        part(RED, (path) => {
            path.moveTo(0.5, -0.42);
            path.quadraticCurveTo(1.22, -0.3, 1.42, 0);
            path.quadraticCurveTo(1.22, 0.3, 0.5, 0.42);
            path.closePath();
        }),
    ] }),
    // A flying deck with two bays that her drones leave from
    carrier: () => ({ reach: 1.5, parts: [
        part(0xffb347, both((path, side) => path.rect(-1.36, side * 0.5 - 0.13, 0.4, 0.26)), { outline: 0xa86c12, width: 0.7 }),
        part(STEEL, shape([[1.36, -0.3], [1.36, 0.3], [0.42, 1.12], [-0.78, 1.12], [-1.12, 0.62], [-1.12, -0.62], [-0.78, -1.12], [0.42, -1.12]]), { outline: 0x59616c }),
        part(0x6b737e, shape([[1.12, -0.18], [1.12, 0.18], [-0.86, 0.26], [-0.86, -0.26]]), none),
        part(0xffe08a, (path) => {
            for (const x of [-0.66, -0.2, 0.26, 0.72]) addLine(path, [[x, 0], [x + 0.24, 0]]);
        }, { isLine: true, width: 0.7 }),
        part(INK, both((path, side) => path.roundRect(-0.66, side * 0.68 - 0.24, 0.92, 0.48, 0.08)), { outline: 0x59616c, width: 0.7 }),
        part(0xffd23f, both((path, side) => {
            for (const x of [-0.46, -0.02]) shape([[x + 0.2, side * 0.68], [x - 0.12, side * 0.68 + 0.15], [x - 0.12, side * 0.68 - 0.15]])(path);
        }), none),
    ] }),
    mine: (action) => (action === "drift" ? driftMine() : action === "mega" ? megaTrap() : { reach: 1.4, parts: [
        part(0x4a4f57, around(8, PI / 8, (path, a) => along(path, a, [[1.36, 0], [0.7, 0.24], [0.7, -0.24]]))),
        part(0x6b737e, discs([0, 0, 0.88]), { outline: 0x343940 }),
        part(RED, discs([0, 0, 0.32]), { outline: 0x343940, width: 0.8 }),
    ] }),
    minion: () => ({ reach: 1.5, parts: [
        part(GUN, box(0.3, -0.27, 1.12, 0.54)),
        part(0xf177dd, box(-0.86, -0.86, 1.6, 1.72, 0.3)),
        part(0xffc4f3, discs([-0.06, 0, 0.36]), none),
    ] }),

    // A third of a ring of glass in a golden frame; it cracks, breaks and grows back. The wooden back is always open
    mirror: (action) => {
        const broken = action === "broken";
        return { reach: 1.45, parts: [
            part(0x9a6334, (path) => {
                path.arc(0.1, 0, 1.02, PI / 3, -PI / 3);
                path.closePath();
            }, { outline: 0x5e3a1a }),
            part(0x7d4e26, (path) => {
                addLine(path, [[-0.62, -0.42], [-0.62, 0.42]]);
                addLine(path, [[-0.18, -0.72], [-0.18, 0.72]]);
            }, { isLine: true, width: 0.8 }),
            part(broken ? 0xb79045 : 0xf2c14a, (path) => arc(path, 0.52, 1.42, PI / 3 + 0.06), { outline: 0x94691a }),
            part(broken ? 0x4d5966 : action === "focus" ? 0xffffff : 0xc9f1ff, (path) => arc(path, 0.72, 1.22, PI / 3 - 0.08), { outline: 0x94691a, width: 0.7 }),
            part(broken ? 0xc9f1ff : 0xffffff, (path) => {
                for (const points of broken ? [[[-0.86, 0.78], [-0.6, 0.78], [-0.76, 1.12]], [[0.5, 1.2], [0.8, 1.2], [0.66, 0.9]]]
                    : [[[-0.72, 0.78], [-0.5, 0.78], [-0.38, 1.16], [-0.6, 1.16]], [[-0.3, 0.78], [-0.2, 0.78], [-0.1, 1.16], [-0.2, 1.16]]]) shape(points.map(([a, d]) => at(a, d)))(path);
            }, none),
            ...(action === "cracked" ? [part(0x3f7f99, (path) => {
                addLine(path, [at(0.12, 0.74), at(0.24, 0.92), at(0.08, 1.04), at(0.2, 1.2)]);
                addLine(path, [at(0.24, 0.92), at(0.5, 0.98), at(0.66, 0.84), at(0.9, 0.9)]);
                addLine(path, [at(0.08, 1.04), at(-0.2, 1), at(-0.44, 1.1)]);
            }, { isLine: true, width: 0.6 })] : []),
        ] };
    },
    // A hood without a face; the rags trail behind it. The eyes tell what it is up to
    wraith: (action) => ({ reach: 1.67, parts: [
        part(0x6a55b0, (path) => {
            path.moveTo(1.12, 0);
            path.bezierCurveTo(1.1, -0.82, 0.36, -1.12, -0.32, -0.92);
            path.lineTo(-1.32, -1.02);
            path.lineTo(-0.86, -0.52);
            path.lineTo(-1.6, -0.34);
            path.lineTo(-0.98, 0);
            path.lineTo(-1.6, 0.34);
            path.lineTo(-0.86, 0.52);
            path.lineTo(-1.32, 1.02);
            path.lineTo(-0.32, 0.92);
            path.bezierCurveTo(0.36, 1.12, 1.1, 0.82, 1.12, 0);
            path.closePath();
        }, { outline: 0x33285a }),
        part(0x241c40, oval(0.42, 0, 0.5, 0.56), none),
        action === "spent" ? part(0x8ff0ff, both((path, side) => addLine(path, [[0.5, side * 0.12], [0.62, side * 0.36]])), { isLine: true, width: 0.7 })
            : action === "charge" ? part(RED, both((path, side) => oval(0.6, side * 0.25, 0.27, 0.15, side * 0.6)(path)), { outline: 0xffb3ad, width: 0.4 })
                : part(0x8ff0ff, both((path, side) => oval(0.56, side * 0.24, 0.2, 0.11, side * 0.5)(path)), none),
    ] }),
    fallenTank: (action) => ({ reach: 1.65, parts: [
        ...(action === "spike" ? [part(GUN, around(12, 0, (path, a) => along(path, a, [[1.5, 0], [0.8, 0.2], [0.8, -0.2]])))]
            : action === "megaTrapper" ? [part(GUN, box(0.4, -0.42, 0.72, 0.84)), part(GUN, shape([[1.1, -0.42], [1.55, -0.68], [1.55, 0.68], [1.1, 0.42]]))]
            : [part(GUN, box(0.4, -0.32, 1.2, 0.64)), part(DARK, box(1.28, -0.4, 0.3, 0.8, 0.05))]),
        part(SLATE, discs([0, 0, 1]), { outline: RIM }),
        part(0x6d6489, both((path, side) => arc(path, 0.62, 0.98, 0.5, side * 2.15)), { outline: NIGHT, width: 0.7 }),
        cracks([[-0.12, -0.96], [0.04, -0.7], [-0.1, -0.52]], [[-0.94, 0.08], [-0.66, -0.02], [-0.5, 0.12]], [[0.3, 0.92], [0.2, 0.66], [0.36, 0.5]]),
        ...eye(0.16, 0.24),
    ] }),

    // The queen of the Crashers: they leave from under her tail
    guardian: () => ({ reach: 1.88, parts: [
        part(0xb5479f, both((path, side) => shape([[0.42, side * 0.4], [-0.62, side * 1.62], [-1.12, side * 1.5], [-0.82, side * 0.4]])(path)), { outline: 0x6e2560 }),
        part(0x8d3a80, shape([[-0.7, -0.62], [-1.42, -0.5], [-1.42, 0.5], [-0.7, 0.62]]), { outline: 0x6e2560 }),
        part(0x3a1534, (path) => {
            for (const y of [-0.3, 0, 0.3]) path.rect(-1.42, y - 0.1, 0.34, 0.2);
        }, none),
        part(0xf177dd, shape([[1.72, 0], [0.5, 0.78], [-0.92, 0.94], [-0.66, 0], [-0.92, -0.94], [0.5, -0.78]]), { outline: 0x6e2560 }),
        part(0xffc4f3, shape([[1.2, 0], [0.36, 0.42], [-0.5, 0.48], [-0.34, 0], [-0.5, -0.48], [0.36, -0.42]]), none),
        part(0xffd23f, shape([[0.26, -0.46], [-0.02, -0.24], [0.34, 0], [-0.02, 0.24], [0.26, 0.46], [-0.36, 0.4], [-0.36, -0.4]]), { outline: 0x8a6410, width: 0.6 }),
        part(RED, discs([-0.18, 0, 0.09]), none),
        part(0x6e2560, discs([0.72, -0.17, 0.09], [0.72, 0.17, 0.09]), none),
    ] }),
    // An altar with a gate on every side
    summoner: () => ({ reach: 1.5, parts: [
        part(0xc99a2e, around(4, 0, (path, a) => along(path, a, [[0.7, -0.5], [1.46, -0.36], [1.46, 0.36], [0.7, 0.5]])), { outline: 0x7d5a10 }),
        part(0x5b2a72, around(4, 0, (path, a) => along(path, a, [[1.06, -0.27], [1.48, -0.22], [1.48, 0.22], [1.06, 0.27]])), none),
        part(0xffe869, (path) => addPolygon(path, 0, 0, 4, PI / 4, 1.38), { outline: 0x9c7a1c }),
        part(0xfff5b8, (path) => addPolygon(path, 0, 0, 4, 0, 0.86), { outline: 0xc9a23a, width: 0.7 }),
        part(0x8e44ad, discs([0, 0, 0.42]), { outline: 0x5b2a72, width: 0.9 }),
        part(0xe6c9f2, (path) => addPolygon(path, 0, 0, 8, 0, (i) => (i % 2 ? 0.1 : 0.3)), none),
        part(0xc9a23a, around(4, PI / 4, (path, a) => discs([...at(a, 1.06), 0.1])(path)), none),
    ] }),
    cube: () => ({ reach: 1.45, parts: [
        part(0xffe869, box(-0.98, -0.98, 1.96, 1.96, 0.22), { outline: 0x9c7a1c }),
        part(0x8e44ad, (path) => addPolygon(path, 0, 0, 4, 0, 0.56), none),
    ] }),
    ward: () => ({ reach: 1.3, parts: [
        part(0xc99a2e, (path) => addPolygon(path, 0, 0, 4, 0, 1.28), { outline: 0x7d5a10 }),
        part(0xe6c9f2, (path) => addPolygon(path, 0, 0, 4, 0, 0.72), { outline: 0x5b2a72, width: 0.8 }),
        part(0x8e44ad, discs([0, 0, 0.24]), none),
    ] }),
    // A castle with three towers and a gate between each two
    defender: (action) => ({ reach: 1.7, parts: [
        part(GUN, around(3, 0, (path, a) => {
            along(path, a, [[0.4, -0.24], [1.2, -0.24], [1.2, 0.24], [0.4, 0.24]]);
            along(path, a, [[1.16, -0.24], [1.5, -0.46], [1.5, 0.46], [1.16, 0.24]]);
        })),
        part(0xe85f60, (path) => addPolygon(path, 0, 0, 3, PI, 1.62), { outline: 0x8a2f33 }),
        part(0xc3494c, (path) => addPolygon(path, 0, 0, 3, PI, 0.98), none),
        part(0xf7a3a0, around(3, PI, (path, a) => discs([...at(a, 1.24), 0.36])(path)), { outline: 0x8a2f33 }),
        part(0x8a2f33, around(3, PI, (path, a) => discs([...at(a, 1.24), 0.15])(path)), none),
        part(action === "exposed" ? 0xffe869 : 0xdfe6ec, (path) => addPolygon(path, 0, 0, 6, 0, 0.44), { outline: 0x5b1f22 }),
        part(action === "exposed" ? 0xffffff : RED, discs([0, 0, 0.2]), none),
    ] }),
    // A jet with five engines
    fallenBooster: () => ({ reach: 1.75, parts: [
        part(GLOW, (path) => {
            for (const [x, y] of [[-1.3, 0], [-1.16, 0.44], [-1.16, -0.44], [-0.82, 0.92], [-0.82, -0.92]]) shape([[x, y - 0.13], [x - 0.42, y], [x, y + 0.13]])(path);
        }, none),
        part(GUN, (path) => {
            for (const [x, y] of [[-1.32, 0], [-1.18, 0.44], [-1.18, -0.44], [-0.84, 0.92], [-0.84, -0.92]]) path.rect(x, y - 0.17, 0.6, 0.34);
        }),
        part(NIGHT, both((path, side) => shape([[0.5, side * 0.44], [-0.36, side * 1.5], [-0.72, side * 1.42], [-0.6, side * 0.5]])(path)), { outline: RIM }),
        part(SLATE, shape([[1.62, 0], [0.56, 0.62], [-0.74, 0.72], [-0.96, 0], [-0.74, -0.72], [0.56, -0.62]]), { outline: RIM }),
        part(0x6d6489, shape([[1.16, 0], [0.42, 0.3], [-0.6, 0.34], [-0.6, -0.34], [0.42, -0.3]]), none),
        cracks([[-0.3, -0.7], [-0.16, -0.46], [-0.3, -0.36]], [[0.18, 0.66], [0.06, 0.44], [0.2, 0.34]]),
        ...eye(0.2, 0.22),
    ] }),
    // A crown of blades and a bay for drones on four sides
    fallenOverlord: () => ({ reach: 1.55, parts: [
        part(GUN, around(4, 0, (path, a) => along(path, a, [[0.6, -0.28], [1.46, -0.46], [1.46, 0.46], [0.6, 0.28]]))),
        part(0xe8c24a, around(4, PI / 4, (path, a) => along(path, a, [[1.5, 0], [0.8, 0.3], [0.8, -0.3]])), { outline: 0x7d5a10 }),
        part(SLATE, discs([0, 0, 1.02]), { outline: RIM }),
        part(NIGHT, discs([0, 0, 0.7]), none),
        part(0xe8c24a, around(8, PI / 8, (path, a) => along(path, a, [[0.92, 0], [0.66, 0.13], [0.66, -0.13]])), none),
        cracks([[-0.92, -0.2], [-0.74, -0.12], [-0.6, -0.24]], [[0.62, 0.72], [0.52, 0.5], [0.36, 0.5]]),
        ...eye(0, 0.32),
    ] }),
} satisfies Partial<Record<Species, (action: string) => MobBody>>;
