import { addLine, addLobes, addPolygon } from "./groundShapes";
import { both, box, discs, part, shape, type BodyPart, type MobBody } from "./mobParts";

type Point = readonly [number, number];
const PI = Math.PI;
const none = { outline: "none" } as const;
const thin = { width: 0.75 } as const;

// Everybody in the Colosseum wears sand, bronze and dark red
const SKIN = 0xe0b483;
const CLOTH = 0xa3312b;
const CLOTH_LINE = 0x6b1c1a;
const BRONZE = 0xd19a3f;
const BRONZE_LINE = 0x7f5a1e;
const LEATHER = 0x7d4e2e;
const LEATHER_LINE = 0x4b2d19;
const WOOD = 0xb0793f;
const WOOD_LINE = 0x6d4520;
const IRON = 0xd3d8de;
const IRON_LINE = 0x80878f;
const HIDE = 0xf0dfba;
const FUR = 0xc98a3c;
const MANE = 0x7c4722;
const HORSE = 0xb57a4a;
const ROPE = 0xf3ead2;
const RED = 0xf14e54;
const INK = 0x2b2f36;

const oval = (x: number, y: number, a: number, b: number, turn = 0) => (path: Path2D): void => {
    path.moveTo(x + a * Math.cos(turn), y + a * Math.sin(turn));
    path.ellipse(x, y, a, b, turn, 0, 2 * PI);
};
/** A plate bent around the body. */
const plate = (inner: number, outer: number, half: number, turn = 0) => (path: Path2D): void => {
    path.moveTo(inner * Math.cos(turn - half), inner * Math.sin(turn - half));
    path.arc(0, 0, outer, turn - half, turn + half);
    path.arc(0, 0, inner, turn + half, turn - half, true);
    path.closePath();
};
/** Points moved and turned, for something held in a hand. */
const held = (x: number, y: number, turn: number, points: readonly Point[]): Point[] =>
    points.map(([u, v]) => [x + u * Math.cos(turn) - v * Math.sin(turn), y + u * Math.sin(turn) + v * Math.cos(turn)]);

const spear = (x: number, y: number, turn: number, length: number, head = 0.17): BodyPart[] => [
    part(WOOD, shape(held(x, y, turn, [[-length, -0.055], [0, -0.055], [0, 0.055], [-length, 0.055]])), { outline: WOOD_LINE, width: 0.7 }),
    part(IRON, shape(held(x, y, turn, [[-0.06, -head], [0.42, 0], [-0.06, head]])), { outline: IRON_LINE, width: 0.8 }),
];
const trident = (x: number, y: number, turn: number, length: number): BodyPart[] => [
    part(WOOD, shape(held(x, y, turn, [[-length, -0.055], [0, -0.055], [0, 0.055], [-length, 0.055]])), { outline: WOOD_LINE, width: 0.7 }),
    part(IRON, shape(held(x, y, turn, [
        [-0.05, -0.32], [0.42, -0.32], [0.26, -0.2], [0.1, -0.2], [0.1, -0.07], [0.52, 0], [0.1, 0.07], [0.1, 0.2], [0.26, 0.2], [0.42, 0.32], [-0.05, 0.32],
    ])), { outline: IRON_LINE, width: 0.8 }),
];
/** Shoulders with a guard on each, seen from above. */
const shoulders = (color: number, line: number, x = -0.12, wide = 0.98): BodyPart[] => [
    part(SKIN, oval(x, 0, 0.56, wide * 0.9)),
    part(color, both((path, side) => oval(x, side * wide * 0.74, 0.44, 0.33)(path)), { outline: line }),
];
/** A helmet with a crest from front to back. */
const helmet = (x: number, r: number, crest: number): BodyPart[] => [
    part(BRONZE, discs([x, 0, r]), { outline: BRONZE_LINE }),
    part(crest, box(x - r * 1.3, -r * 0.24, r * 2.1, r * 0.48, r * 0.2), { outline: CLOTH_LINE, width: 0.8 }),
];
/** A folded net, or an open one: a round rim with a mesh in it. */
const net = (x: number, y: number, r: number): BodyPart[] => [
    part(ROPE, (path) => {
        for (const off of [-0.5, 0, 0.5]) {
            const half = r * Math.sqrt(1 - off * off), c = Math.SQRT1_2;
            for (const side of [1, -1]) {
                const at = (u: number, v: number): Point => [x + (u - side * v) * c, y + (side * u + v) * c];
                addLine(path, [at(-half, off * r), at(half, off * r)]);
            }
        }
    }, { isLine: true, width: 0.7 }),
    part(ROPE, (path) => {
        path.moveTo(x + r, y);
        path.arc(x, y, r, 0, 2 * PI);
    }, { isLine: true, width: 1 }),
    part(LEATHER, discs(...Array.from({ length: 6 }, (_, i) => [x + r * Math.cos(i * PI / 3 + 0.3), y + r * Math.sin(i * PI / 3 + 0.3), 0.075] as const)), none),
];
/** The head of a lion: a round mane, two ears, a pale muzzle. */
const lion = (x: number, r: number, mane: number, line: number, angry: boolean, width: number): BodyPart[] => [
    part(mane, (path) => addLobes(path, Array.from({ length: 9 }, (_, i) => ({ x: x + r * 1.2 * Math.cos(i * 2 * PI / 9), y: r * 1.2 * Math.sin(i * 2 * PI / 9) })), 0.42 * r), { outline: line, width }),
    part(FUR, both((path, side) => oval(x - r * 0.1, side * r * 0.92, r * 0.27, r * 0.27)(path)), { outline: "none" }),
    part(FUR, discs([x + r * 0.12, 0, r * 0.9]), { outline: "none" }),
    part(HIDE, oval(x + r * 0.72, 0, r * 0.42, r * 0.5), { outline: "none" }),
    part(INK, discs([x + r * 1.02, 0, r * 0.16]), none),
    part(angry ? RED : INK, discs([x + r * 0.36, -r * 0.44, r * 0.17], [x + r * 0.36, r * 0.44, r * 0.17]), none),
];

/** The mobs of the Colosseum. `action`: what it does just now. */
export const PIT = {
    // A curved red shield in front, as wide as what it stops; lowered, it hangs at the side
    gladiator: (action) => ({ reach: 1.75, parts: [
        ...(action === "unarmed" ? [] : action === "aim" ? spear(0.78, 0.74, 0, 1.75) : spear(1.12, 0.74, 0, 1.95)),
        ...shoulders(BRONZE, BRONZE_LINE),
        ...helmet(-0.05, 0.5, CLOTH),
        part(CLOTH, action === "open" ? plate(0.92, 1.2, 0.72, -2.15) : plate(1, 1.26, PI / 3), { outline: CLOTH_LINE }),
        part(BRONZE, action === "open" ? discs([1.06 * Math.cos(-2.15), 1.06 * Math.sin(-2.15), 0.16]) : discs([1.13, 0, 0.18], [0.72, -0.87, 0.09], [0.72, 0.87, 0.09]),
            { outline: BRONZE_LINE, width: 0.7 }),
    ] }),
    // Bare head, one guarded shoulder, the net in the left hand and the trident in the right
    retiarius: (action) => ({ reach: 1.75, parts: [
        ...(action === "dash" ? trident(1.2, 0.42, 0, 1.9) : trident(0.98, 0.86, 0, 1.8)),
        ...(action ? [] : net(0.62, -0.86, 0.5)),
        part(SKIN, oval(-0.12, 0, 0.54, 0.86)),
        part(BRONZE, oval(-0.12, -0.7, 0.42, 0.33), { outline: BRONZE_LINE }),
        part(CLOTH, shape([[-0.62, -0.3], [-0.28, -0.36], [-0.28, 0.36], [-0.62, 0.3]]), { outline: CLOTH_LINE, width: 0.8 }),
        part(0x5a3a24, discs([-0.02, 0, 0.42]), { outline: 0x33200f }),
        part(CLOTH, (path) => {
            path.arc(-0.02, 0, 0.34, -1.1, 1.1);
        }, { isLine: true, width: 1.3 }),
    ] }),
    // A great crossbow on a wooden mount
    ballista: (action) => {
        const back = action === "aim" ? -0.72 : action === "empty" ? 0.34 : -0.3, tip = action === "aim" ? 0.86 : 0.98;
        return { reach: 1.65, parts: [
            part(WOOD, both((path, side) => shape([[-0.95, side * 0.86], [-0.7, side * 0.98], [0.35, side * 0.3], [0.2, side * 0.08]])(path)), { outline: WOOD_LINE }),
            part(0x97652f, box(-1.12, -0.24, 2.05, 0.48, 0.08), { outline: WOOD_LINE }),
            part(ROPE, (path) => addLine(path, [[0.12, -1.24], [back, 0], [0.12, 1.24]]), { isLine: true, width: 0.6 }),
            part(IRON, both((path, side) => {
                path.moveTo(0.56, side * 0.16);
                path.quadraticCurveTo(0.7, side * 0.9, 0.06, side * 1.32);
                path.quadraticCurveTo(0.42, side * 0.8, 0.32, side * 0.16);
                path.closePath();
            }), { outline: IRON_LINE }),
            ...(action === "empty" ? [] : [
                part(WOOD, box(back, -0.055, tip - back, 0.11), { outline: WOOD_LINE, width: 0.6 }),
                part(action === "aim" ? RED : IRON, shape([[tip, -0.17], [tip + 0.5, 0], [tip, 0.17]]), { outline: action === "aim" ? CLOTH_LINE : IRON_LINE, width: 0.8 }),
                part(CLOTH, both((path, side) => shape([[back + 0.02, side * 0.05], [back - 0.14, side * 0.19], [back + 0.24, side * 0.19], [back + 0.34, side * 0.05]])(path)), none),
            ]),
            part(CLOTH, box(0.28, -0.32, 0.3, 0.64, 0.06), { outline: CLOTH_LINE }),
            part(BRONZE, discs([0.43, 0, 0.11]), { outline: BRONZE_LINE, width: 0.6 }),
        ] };
    },
    // Behind a drum as large as himself
    drummer: (action) => {
        const hit = action === "beat";
        return { reach: hit ? 1.62 : 1.3, parts: [
            part(SKIN, oval(-0.56, 0, 0.42, 0.84)),
            part(CLOTH, both((path, side) => oval(-0.56, side * 0.64, 0.36, 0.28)(path)), { outline: CLOTH_LINE }),
            part(CLOTH, discs([0.46, 0, 0.72]), { outline: CLOTH_LINE }),
            part(HIDE, discs([0.46, 0, 0.53]), { outline: BRONZE_LINE, width: 0.8 }),
            part(0xd9b98a, discs([0.46, 0, 0.22]), none),
            part(BRONZE, discs(...Array.from({ length: 8 }, (_, i) => [0.46 + 0.63 * Math.cos((i + 0.5) * PI / 4), 0.63 * Math.sin((i + 0.5) * PI / 4), 0.055] as const)), none),
            part(BRONZE, discs([-0.58, 0, 0.4]), { outline: BRONZE_LINE }),
            // The crest of a centurion, from ear to ear
            part(CLOTH, box(-0.68, -0.46, 0.2, 0.92, 0.08), { outline: CLOTH_LINE, width: 0.8 }),
            part(WOOD, both((path, side) => addLine(path, hit ? [[-0.4, side * 0.68], [0.36, side * 0.2]] : [[-0.46, side * 0.76], [0.4, side * 0.84]])), { isLine: true, width: 1.2 }),
            part(IRON, both((path, side) => discs(hit ? [0.37, side * 0.19, 0.1] : [0.42, side * 0.84, 0.1])(path)), { outline: IRON_LINE, width: 0.6 }),
            ...(hit ? [part(BRONZE, (path) => {
                for (const turn of [-0.75, 0, 0.75]) {
                    path.moveTo(0.46 + 1.02 * Math.cos(turn - 0.24), 1.02 * Math.sin(turn - 0.24));
                    path.arc(0.46, 0, 1.02, turn - 0.24, turn + 0.24);
                }
            }, { isLine: true, width: 1.1 })] : []),
        ] };
    },
    // Two horses before a red cart with blades on its wheels. Turned over, the horses are gone and a wheel is in the air
    chariot: (action) => {
        const down = action === "down", lean = (points: readonly Point[]): Point[] => (down ? held(0.12, 0.05, 0.62, points) : points.map(([x, y]) => [x, y]));
        return { reach: 1.6, parts: [
            ...(down ? [] : [
                part(LEATHER, (path) => {
                    addLine(path, [[-0.1, -0.12], [0.78, -0.32]]);
                    addLine(path, [[-0.1, 0.12], [0.78, 0.32]]);
                }, { isLine: true, width: 0.8 }),
                part(HORSE, both((path, side) => oval(0.56, side * 0.37, 0.5, 0.27)(path)), { outline: LEATHER_LINE, width: 0.8 }),
                part(HORSE, both((path, side) => {
                    path.moveTo(0.94, side * 0.21);
                    path.quadraticCurveTo(1.2, side * 0.17, 1.44, side * 0.27);
                    path.quadraticCurveTo(1.52, side * 0.37, 1.44, side * 0.47);
                    path.quadraticCurveTo(1.2, side * 0.57, 0.94, side * 0.53);
                    path.closePath();
                }), { outline: LEATHER_LINE, width: 0.8 }),
                part(HORSE, both((path, side) => {
                    shape([[0.98, side * 0.24], [1.08, side * 0.08], [1.16, side * 0.26]])(path);
                    shape([[0.98, side * 0.5], [1.08, side * 0.66], [1.16, side * 0.48]])(path);
                }), { outline: LEATHER_LINE, width: 0.6 }),
                part(MANE, both((path, side) => path.roundRect(0.42, side * 0.37 - 0.06, 0.72, 0.12, 0.06)), none),
                part(CLOTH, both((path, side) => path.roundRect(0.28, side * 0.37 - 0.27, 0.13, 0.54, 0.03)), { outline: "none" }),
            ]),
            part(IRON, both((path, side) => shape(lean([[-0.72, side * 0.98], [-0.5, side * 1.36], [-0.28, side * 0.98]]))(path)), { outline: IRON_LINE, width: 0.8 }),
            part(0x4a4f57, both((path, side) => shape(lean([[-0.98, side * 0.78], [-0.02, side * 0.78], [-0.02, side * 1.0], [-0.98, side * 1.0]]))(path)), { outline: INK }),
            part(CLOTH, shape(lean([[0.06, -0.44], [0.16, 0], [0.06, 0.44], [-0.2, 0.7], [-1.0, 0.7], [-1.0, -0.7], [-0.2, -0.7]])), { outline: CLOTH_LINE }),
            part(BRONZE, shape(lean([[-0.04, -0.38], [0.02, 0], [-0.04, 0.38], [-0.24, 0.52], [-0.24, -0.52]])), { outline: BRONZE_LINE, width: 0.8 }),
            part(down ? CLOTH_LINE : 0xc9524a, shape(lean([[-0.36, -0.5], [-0.36, 0.5], [-0.92, 0.5], [-0.92, -0.5]])), none),
            ...(down ? [
                part(ROPE, (path) => {
                    for (const [x, y] of [[0.72, -0.62], [1.02, -0.2], [0.86, 0.3]] as const) {
                        addLine(path, [[x - 0.1, y - 0.1], [x + 0.1, y + 0.1]]);
                        addLine(path, [[x - 0.1, y + 0.1], [x + 0.1, y - 0.1]]);
                    }
                }, { isLine: true, width: 1 }),
            ] : [
                part(SKIN, oval(-0.62, 0, 0.24, 0.4), { outline: LEATHER_LINE, width: 0.8 }),
                ...helmet(-0.6, 0.23, CLOTH),
            ]),
        ] };
    },
    // Under the skin of a lion, with a whip
    beastmaster: (action) => ({ reach: 1.75, parts: [
        part(0x5a3320, (path) => {
            if (action === "call") {
                path.moveTo(0.1, 0.84);
                path.quadraticCurveTo(0.8, 1.2, 1.7, 0.34);
            } else {
                path.moveTo(0.1, 0.84);
                path.quadraticCurveTo(0.95, 1.12, 0.98, 0.62);
                path.quadraticCurveTo(0.9, 0.26, 0.6, 0.52);
                path.quadraticCurveTo(0.54, 0.76, 0.8, 0.74);
            }
        }, { isLine: true, width: 1.3 }),
        part(FUR, (path) => {
            path.moveTo(0.3, -0.62);
            path.quadraticCurveTo(-0.3, -1.12, -1.0, -0.74);
            path.quadraticCurveTo(-0.86, -0.3, -1.2, 0);
            path.quadraticCurveTo(-0.86, 0.3, -1.0, 0.74);
            path.quadraticCurveTo(-0.3, 1.12, 0.3, 0.62);
            path.closePath();
        }, { outline: LEATHER_LINE }),
        part(SKIN, both((path, side) => oval(0.14, side * 0.74, 0.25, 0.22)(path)), { outline: LEATHER_LINE, width: 0.9 }),
        ...lion(0.06, 0.42, MANE, LEATHER_LINE, false, 0.8),
    ] }),
    // A lion. It crouches before it leaps; without its master its eyes and mane turn red
    beast: (action, mane: number = MANE) => ({ reach: 1.6, parts: [
        part(MANE, (path) => {
            path.moveTo(-0.95, 0);
            path.quadraticCurveTo(-1.25, action === "rage" ? 0.05 : 0.36, -1.5, -0.08);
        }, { isLine: true, width: 0.8 }),
        part(FUR, both((path, side) => {
            const spread = action === "crouch" ? 0.74 : 0.52;
            oval(0.12, side * spread, 0.34, 0.17, side * 0.3)(path);
            oval(-0.74, side * spread, 0.34, 0.17, side * -0.25)(path);
        }), { outline: LEATHER_LINE, width: 0.55 }),
        part(FUR, oval(action === "crouch" ? -0.42 : -0.34, 0, action === "crouch" ? 0.62 : 0.76, 0.52), { outline: LEATHER_LINE, width: 0.6 }),
        ...lion(action === "crouch" ? 0.3 : 0.48, 0.5, action === "rage" ? CLOTH : mane, action === "rage" ? CLOTH_LINE : LEATHER_LINE, action === "rage", 0.55),
    ] }),
    // The gladiator of the last fight: a cape, golden shoulders and horns. It loses the shield, then keeps only its blades
    champion: (action) => {
        const unarmed = action === "blades" || action === "rest", bare = unarmed || action === "net", low = action === "open";
        return { reach: 1.75, parts: [
            part(CLOTH, (path) => {
                path.moveTo(-0.2, -0.86);
                path.quadraticCurveTo(-0.9, -0.9, -1.34, -0.62);
                for (const [x, y] of [[-1.16, -0.32], [-1.4, 0], [-1.16, 0.32], [-1.34, 0.62]] as const) path.lineTo(x, y);
                path.quadraticCurveTo(-0.9, 0.9, -0.2, 0.86);
                path.closePath();
            }, { outline: CLOTH_LINE }),
            ...(unarmed ? [] : bare ? [...trident(1.12, 0.84, 0, 1.95), ...net(0.72, -0.86, 0.46)] : spear(1.16, 0.84, 0, 2.05, 0.2)),
            part(SKIN, oval(-0.08, 0, 0.6, 0.94)),
            part(BRONZE, both((path, side) => addPolygon(path, -0.1, side * 0.76, 6, 0, 0.42)), { outline: BRONZE_LINE }),
            part(IRON, both((path, side) => shape([[-0.24, side * 1.08], [-0.1, side * 1.42], [0.06, side * 1.08]])(path)), { outline: IRON_LINE, width: 0.8 }),
            part(HIDE, both((path, side) => {
                path.moveTo(0.06, side * 0.42);
                path.quadraticCurveTo(0.5, side * 0.82, 0.92, side * 0.48);
                path.quadraticCurveTo(0.56, side * 0.52, 0.34, side * 0.22);
                path.closePath();
            }), { outline: LEATHER_LINE, width: 0.8 }),
            ...helmet(0, 0.52, CLOTH),
            part(INK, both((path, side) => addLine(path, [[0.3, side * 0.12], [0.42, side * 0.26]])), { isLine: true, width: 0.8 }),
            ...(action === "reflect" ? [
                part(0xf2c14a, plate(1.02, 1.5, 1.31), { outline: 0x94691a }),
                part(0xc9f1ff, plate(1.14, 1.38, 1.23), { outline: 0x94691a, width: 0.7 }),
                part(0xffffff, both((path, side) => {
                    plate(1.18, 1.34, 0.1, side * 0.78)(path);
                    plate(1.18, 1.34, 0.04, side * 0.98)(path);
                }), none),
            ] : bare ? [] : [
                part(BRONZE, low ? plate(0.96, 1.28, 0.75, -2.2) : plate(1.04, 1.34, PI / 3), { outline: BRONZE_LINE }),
                part(CLOTH, low ? plate(1.05, 1.19, 0.6, -2.2) : plate(1.13, 1.25, PI / 3 - 0.13), { outline: "none" }),
                part(BRONZE, low ? discs([1.12 * Math.cos(-2.2), 1.12 * Math.sin(-2.2), 0.17]) : discs([1.19, 0, 0.2]), { outline: BRONZE_LINE, width: 0.7 }),
            ]),
        ] };
    },
} satisfies Record<string, (action: string) => MobBody>;

/** The actions that change how they look. */
export const PIT_LOOKS = {
    gladiator: ["aim", "open", "unarmed"], retiarius: ["empty", "dash"], ballista: ["aim", "empty"], drummer: ["beat"], chariot: ["down"],
    beastmaster: ["call"], beast: ["crouch", "rage"], champion: ["open", "net", "blades", "reflect", "rest"],
} as const satisfies Record<keyof typeof PIT, readonly string[]>;
