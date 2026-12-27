import { addLine, addLoop, addPolygon } from "./groundShapes";
import { both, discs, part, shape, type BodyColors, type BodyPart, type MobBody } from "./mobParts";

const PI = Math.PI;
const PI2 = PI * 2;
const none = { outline: "none" } as const;

const oval = (x: number, y: number, rx: number, ry: number, rot = 0) => (path: Path2D): void => {
    const c = Math.cos(rot), s = Math.sin(rot);
    path.moveTo(x + rx * c, y + rx * s);
    path.ellipse(x, y, rx, ry, rot, 0, PI2);
};

const at = (a: number, r: number, x = 0, y = 0): [number, number] => [x + r * Math.cos(a), y + r * Math.sin(a)];

const arcPlate = (inner: number, outer: number, half: number, cx = 0) => (path: Path2D): void => {
    path.moveTo(cx + inner * Math.cos(-half), inner * Math.sin(-half));
    path.arc(cx, 0, outer, -half, half);
    path.arc(cx, 0, inner, half, -half, true);
    path.closePath();
};

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

// Flat florr-inspired Anthill palette: crisp dark outlines, zero gradients/shadows/glow.
const INK = 0x26150d;
const WORKER = 0x8a5330;
const WORKER_HI = 0xad6f45;
const WORKER_DARK = 0x5c341c;
const WORKER_DOWN = 0x6b5142;

const SOLDIER = 0xa83028;
const SOLDIER_HI = 0xcc4c40;
const SOLDIER_DARK = 0x731d19;
const SOLDIER_REST = 0x7d3a36;
const SOLDIER_DOWN = 0x633537;
const SOLDIER_LINE = 0x360d0b;
const JAW_BONE = 0xf5e8cf;
const JAW_SHADE = 0xcfb78f;

const EGG = 0xf4ebd6;
const EGG_WARM = 0xf5e0b8;
const EGG_HI = 0xfffaf0;
const EGG_SHADE = 0xdcc79e;
const EGG_LINE = 0x57412b;
const EGG_CRACK = 0x3d2415;
const EGG_HATCH = 0xd9483b;

const ACID_SHELL = 0x2f4d5c;
const ACID_SHELL_HI = 0x456b7d;
const ACID_LINE = 0x0d3d3b;
const ACID_SAC = 0x24c9b8;
const ACID_SAC_DEEP = 0x15948a;
const ACID_SAC_HI = 0x70f5e3;
const ACID_SPIT = 0x54f2dd;
const ACID_BUBBLE = 0xd4fff8;

const LEAF_BODY = 0x573d29;
const LEAF_BODY_HI = 0x78573d;
const LEAF_BODY_DOWN = 0x5c4c40;
const LEAF_MAIN = 0x3bb54a;
const LEAF_LIGHT = 0x6ee368;
const LEAF_DARK = 0x248034;
const LEAF_VEIN = 0xc4ffad;
const LEAF_LINE = 0x12451c;

const HOLE_RIM = 0x8a5e3c;
const HOLE_MID = 0xa8764d;
const HOLE_ROCK = 0x7a7169;
const HOLE_ROCK_HI = 0x9c9288;
const HOLE_INNER = 0x4a2d1b;
const HOLE_VOID = 0x1a0f0a;
const HOLE_LINE = 0x362012;

const QUEEN = 0x245229;
const QUEEN_HI = 0x397a3f;
const QUEEN_DARK = 0x16381b;
const QUEEN_REST = 0x455946;
const QUEEN_LINE = 0x0f2411;
const GOLD = 0xebb438;
const GOLD_HI = 0xffe48a;
const GOLD_DIM = 0x947c47;
const GOLD_LINE = 0x5e3e0b;
const WING = 0xdef2d2;
const WING_EDGE = 0x87e065;
const WING_REST = 0x92a38b;
const WING_RES = 0x54f581;
const RES_GOLD = 0xfff28c;
const DIRT = 0x7d5331;
const DIRT_HI = 0xa37146;
const WHITE = 0xffffff;

const GLOB_LOBES = [1.04, 0.92, 1.02, 0.95, 1.06, 0.93, 1.03, 0.94, 1.05, 0.94];

function paintParts(ctx: CanvasRenderingContext2D, parts: readonly BodyPart[], border: number, colors: BodyColors): void {
    for (const { color, path, outline, width, isLine } of parts) {
        if (!isLine) {
            ctx.fillStyle = colors.fill(color);
            ctx.fill(path);
        }
        if (outline === "none") continue;
        ctx.strokeStyle = isLine ? colors.fill(color) : colors.outline(color, outline);
        ctx.lineWidth = border * width;
        ctx.stroke(path);
    }
}

// Pre-allocated flat-filled animated overlays (stay bold even at tiny Ultra/Super unitBorder!).
const QUEEN_WING_GUST: readonly BodyPart[] = [
    part(WING_EDGE, both((path, side) => {
        const a = side * 1.48;
        path.moveTo(...at(a - 0.36, 1.54, -0.02, 0));
        path.arc(-0.02, 0, 1.65, a - 0.36, a + 0.36);
        path.arc(-0.02, 0, 1.53, a + 0.36, a - 0.36, true);
        path.closePath();
    }), { outline: QUEEN_LINE, width: 0.72 }),
];

const QUEEN_TIDE_CRESTS: readonly BodyPart[] = [
    part(GOLD_HI, (path) => {
        for (const [rIn, rOut, h] of [[0.54, 0.64, 0.72], [0.76, 0.87, 0.62]] as const) {
            path.moveTo(...at(-h, rIn, 0.82, 0));
            path.arc(0.82, 0, rOut, -h, h);
            path.arc(0.82, 0, rIn, h, -h, true);
            path.closePath();
        }
    }, { outline: GOLD_LINE, width: 0.68 }),
];

const QUEEN_RES_TICKS: readonly BodyPart[] = [
    part(WING_RES, (path) => {
        for (let i = 0; i < 6; i++) {
            const a = (i * PI) / 3, c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
            shape([
                [1.36 * c - 0.045 * nx, 1.36 * s - 0.045 * ny],
                [1.64 * c, 1.64 * s],
                [1.36 * c + 0.045 * nx, 1.36 * s + 0.045 * ny],
            ])(path);
        }
    }, { outline: QUEEN_LINE, width: 0.65 }),
];

const QUEEN_BURROW_CLODS: readonly BodyPart[] = [
    part(DIRT_HI, both((path, side) => shape([
        [0.92, side * 0.66], [1.28, side * 0.86], [1.06, side * 1.08], [0.76, side * 0.84],
    ])(path)), { outline: HOLE_LINE, width: 0.7 }),
];

const QUEEN_REST_PUFFS: readonly BodyPart[] = [
    part(0xd4dbc8, both((path, side) => discs([-0.38, side * 0.74, 0.14], [-0.58, side * 0.88, 0.1])(path)), { outline: QUEEN_LINE, width: 0.65 }),
];

// Compact pair of eyes with crisp white glint dots.
const antEyes = (x: number, y: number, r: number, glint = true): BodyPart[] => [
    part(INK, discs([x, -y, r], [x, y, r]), none),
    ...(glint ? [part(WHITE, discs([x + r * 0.28, -y - r * 0.22, r * 0.36], [x + r * 0.28, y - r * 0.22, r * 0.36]), none)] : []),
];

// Flat veined royal cicada wings (`spread` in radians from -x rear axis).
function queenWings(spread: number, len: number, width: number, fill: number, edge: number, line: number): BodyPart[] {
    const drawWing = (path: Path2D, side: 1 | -1, scale: number, extra: number): void => {
        const a = PI - side * (spread + extra);
        const c = Math.cos(a), s = Math.sin(a), nx = -s * side, ny = c * side;
        const p = (u: number, v: number): [number, number] => [0.06 + u * c + v * nx, side * 0.18 + u * s + v * ny];
        const L = len * scale, W = width * scale;
        path.moveTo(...p(0, 0));
        path.quadraticCurveTo(...p(L * 0.42, W * 1.12), ...p(L, W * 0.16));
        path.quadraticCurveTo(...p(L * 0.72, -W * 0.56), ...p(0, -W * 0.15));
        path.closePath();
    };
    return [
        part(fill, both((path, side) => drawWing(path, side, 0.74, -0.18)), { outline: line, width: 0.78 }),
        part(fill, both((path, side) => drawWing(path, side, 1, 0)), { outline: line, width: 0.86 }),
        // Flat filled costal rib + central vein wedge (stays crisp at all 8 rarities)
        part(edge, both((path, side) => {
            const a = PI - side * spread;
            const c = Math.cos(a), s = Math.sin(a), nx = -s * side, ny = c * side;
            const p = (u: number, v: number): [number, number] => [0.06 + u * c + v * nx, side * 0.18 + u * s + v * ny];
            shape([p(0.06, 0.04), p(len * 0.46, width * 0.78), p(len * 0.92, width * 0.18), p(len * 0.46, width * 0.42)])(path);
        }), none),
        part(line, both((path, side) => {
            const a = PI - side * spread;
            const c = Math.cos(a), s = Math.sin(a), nx = -s * side, ny = c * side;
            const p = (u: number, v: number): [number, number] => [0.06 + u * c + v * nx, side * 0.18 + u * s + v * ny];
            shape([p(0.1, 0.03), p(len * 0.86, width * 0.15), p(len * 0.86, width * 0.08), p(0.1, -0.02)])(path);
        }), none),
    ];
}

// Broad, unmistakable curved serrated pincer mandibles for Soldier Ant (readable even at 40px & Rare).
function soldierMandibles(open: number, tone: number, shade: number, line: number): BodyPart[] {
    const reach = 1.24 + 0.24 * open;
    const spread = 0.14 + 0.42 * open;
    const tipY = 0.05 + 0.36 * open;
    return [
        part(tone, both((path, side) => {
            path.moveTo(0.64, side * 0.3);
            path.quadraticCurveTo(1.06, side * (0.58 + spread * 0.86), reach, side * tipY);
            path.lineTo(reach - 0.14, side * (tipY + 0.12));
            path.lineTo(reach - 0.22, side * (tipY + 0.01));
            path.lineTo(0.86, side * (0.14 + spread * 0.32));
            path.lineTo(0.64, side * 0.08);
            path.closePath();
        }), { outline: line, width: 0.88 }),
        part(shade, both((path, side) => {
            shape([
                [0.72, side * 0.25],
                [1.0, side * (0.42 + spread * 0.52)],
                [reach - 0.14, side * (tipY + 0.08)],
                [0.86, side * (0.18 + spread * 0.28)],
            ])(path);
        }), none),
    ];
}

// Giant curved green leaf shield held across Leafcutter's front ±60° arc (bold flat filled veins stay sharp at Super).
const LEAF_SHIELD_PARTS: readonly BodyPart[] = [
    part(LEAF_MAIN, (path) => {
        const half = PI / 3;
        path.moveTo(0.98 * Math.cos(-half), 0.98 * Math.sin(-half));
        path.quadraticCurveTo(1.38, -0.82, 1.44, -0.14);
        path.lineTo(1.34, 0);
        path.lineTo(1.44, 0.14);
        path.quadraticCurveTo(1.38, 0.82, 0.98 * Math.cos(half), 0.98 * Math.sin(half));
        path.arc(0, 0, 0.98, half, -half, true);
        path.closePath();
    }, { outline: LEAF_LINE, width: 1.0 }),
    part(LEAF_LIGHT, arcPlate(1.05, 1.35, PI / 3 - 0.13), none),
    part(LEAF_DARK, (path) => {
        path.moveTo(1.02, 0.03);
        path.arc(0, 0, 1.35, 0.03, PI / 3 - 0.1);
        path.arc(0, 0, 1.02, PI / 3 - 0.1, 0.03, true);
        path.closePath();
    }, none),
    // Filled midrib arc + diagonal leaf veins (crisp at all 8 rarities)
    part(LEAF_VEIN, arcPlate(1.15, 1.22, 0.86), none),
    part(LEAF_LINE, (path) => {
        for (const a of [-0.66, -0.32, 0.32, 0.66]) {
            const d = a < 0 ? -0.11 : 0.11;
            shape([at(a - 0.022, 1.02), at(a + d - 0.016, 1.36), at(a + d + 0.016, 1.36), at(a + 0.022, 1.02)])(path);
        }
    }, none),
];

/** Seven Anthill species (`workerant`, `soldierant`, `antegg`, `acidant`, `leafcutter`, `nesthole`, `antqueen`). */
export const ANTHILL = {
    // Small, plump, round chestnut worker ant ("小而圆").
    workerant: (action: string): MobBody => {
        const down = action === "down";
        const body = down ? WORKER_DOWN : WORKER;
        const hi = down ? 0x826857 : WORKER_HI;
        const band = down ? 0x4f3a2e : WORKER_DARK;
        return {
            reach: 1.24,
            parts: [
                part(band, both((path, side) => shape([
                    [0.66, side * 0.17], [0.89, side * (down ? 0.05 : 0.1)], [0.7, side * 0.04],
                ])(path)), { outline: INK, width: 0.76 }),
                // Extra plump, round abdomen (-x)
                part(body, oval(-0.42, 0, 0.52, 0.5), { outline: INK }),
                part(band, (path) => {
                    path.moveTo(-0.56, -0.45);
                    path.quadraticCurveTo(-0.44, 0, -0.56, 0.45);
                    path.lineTo(-0.38, 0.47);
                    path.quadraticCurveTo(-0.28, 0, -0.38, -0.47);
                    path.closePath();
                }, none),
                part(hi, oval(-0.3, -0.16, 0.21, 0.14, -0.25), none),
                // Compact round thorax
                part(band, oval(0.08, 0, 0.25, 0.24), { outline: INK, width: 0.88 }),
                // Plump round head (+x)
                part(body, oval(0.46, 0, 0.37, 0.37), { outline: INK }),
                part(hi, oval(0.42, -0.12, 0.17, 0.12, -0.2), none),
                ...antEyes(0.6, 0.16, 0.078, !down),
            ],
        };
    },

    // Fierce crimson armored soldier ant with massive unmistakable bone-ivory serrated mandibles.
    soldierant: (action: string): MobBody => {
        const pounce = action === "pounce";
        const rest = action === "rest";
        const down = action === "down";
        const body = down ? SOLDIER_DOWN : rest ? SOLDIER_REST : SOLDIER;
        const hi = pounce ? 0xe66253 : down ? 0x7d4c4e : rest ? 0x994e49 : SOLDIER_HI;
        const dark = down ? 0x472325 : SOLDIER_DARK;
        const open = pounce ? 0.95 : rest || down ? 0.02 : 0.42;
        return {
            reach: pounce ? 1.56 : 1.4,
            parts: [
                ...soldierMandibles(open, down ? 0xc2b5a1 : JAW_BONE, JAW_SHADE, SOLDIER_LINE),
                // Tapered armored abdomen (-x)
                part(body, oval(-0.52, 0, 0.52, 0.42), { outline: SOLDIER_LINE }),
                part(dark, (path) => {
                    path.moveTo(-0.7, -0.35);
                    path.quadraticCurveTo(-0.58, 0, -0.7, 0.35);
                    path.lineTo(-0.5, 0.39);
                    path.quadraticCurveTo(-0.4, 0, -0.5, -0.39);
                    path.closePath();
                }, none),
                part(hi, oval(-0.36, -0.12, 0.22, 0.12, -0.2), none),
                // Broad armored thorax
                part(dark, shape([[-0.18, -0.28], [0.24, -0.31], [0.3, 0], [0.24, 0.31], [-0.18, 0.28]]), { outline: SOLDIER_LINE, width: 0.9 }),
                // Broad square-shouldered armored soldier head (+x)
                part(body, shape([
                    [0.2, -0.35], [0.56, -0.46], [0.8, -0.32], [0.84, 0], [0.8, 0.32], [0.56, 0.46], [0.2, 0.35],
                ]), { outline: SOLDIER_LINE }),
                part(hi, shape([[0.34, -0.27], [0.66, -0.25], [0.68, -0.07], [0.34, -0.09]]), none),
                ...(pounce ? [
                    part(0xffc25c, shape([[0.32, 0], [0.56, -0.17], [0.74, 0], [0.56, 0.17]]), none),
                ] : []),
                ...(down ? [
                    part(SOLDIER_LINE, (path) => addLine(path, [[0.34, -0.14], [0.52, 0.02], [0.42, 0.16]]), { isLine: true, width: 0.65 }),
                ] : []),
                ...antEyes(0.62, 0.22, 0.08, !down && !rest),
            ],
        };
    },

    // Rooted cream ant egg (`crack` = accumulating fissures, `hatch` = urgent split with peeking soldier pincers).
    antegg: (action: string): MobBody => {
        const crack = action === "crack";
        const hatch = action === "hatch";
        const shell = hatch ? 0xf7dbb0 : crack ? EGG_WARM : EGG;
        const line = hatch ? EGG_HATCH : EGG_LINE;
        return {
            reach: 1.14,
            isUpright: true,
            parts: [
                // Wide flat soil-nest base cup peeking neatly on both sides of the egg foot
                part(HOLE_RIM, oval(0, 0.78, 0.84, 0.25), { outline: HOLE_LINE, width: 0.72 }),
                // Plump smooth upright egg sac
                part(shell, (path) => {
                    path.moveTo(0, -0.95);
                    path.bezierCurveTo(0.58, -0.95, 0.83, -0.28, 0.79, 0.25);
                    path.bezierCurveTo(0.75, 0.75, 0.4, 0.94, 0, 0.94);
                    path.bezierCurveTo(-0.4, 0.94, -0.75, 0.75, -0.79, 0.25);
                    path.bezierCurveTo(-0.83, -0.28, -0.58, -0.95, 0, -0.95);
                    path.closePath();
                }, { outline: line, width: hatch ? 1.1 : 1.0 }),
                part(EGG_SHADE, (path) => {
                    path.moveTo(-0.62, 0.4);
                    path.quadraticCurveTo(0, 0.9, 0.62, 0.4);
                    path.quadraticCurveTo(0, 0.66, -0.62, 0.4);
                    path.closePath();
                }, none),
                part(EGG_HI, oval(-0.26, -0.34, 0.2, 0.34, -0.22), none),
                ...(crack ? [
                    part(EGG_CRACK, (path) => {
                        addLine(path, [[-0.24, -0.22], [-0.04, -0.02], [0.18, -0.14], [0.34, 0.08]]);
                    }, { isLine: true, width: 0.72 }),
                ] : []),
                ...(hatch ? [
                    // Clean jagged horizontal shell split revealing emerging soldier ant head & bone pincers
                    part(SOLDIER_DARK, shape([
                        [-0.72, -0.05], [-0.42, -0.25], [-0.14, -0.08], [0, -0.26], [0.14, -0.08], [0.42, -0.25], [0.72, -0.05],
                        [0.44, 0.16], [0.16, 0.04], [0, 0.22], [-0.16, 0.04], [-0.44, 0.16],
                    ]), { outline: EGG_CRACK, width: 0.55 }),
                    part(JAW_BONE, both((path, side) => shape([
                        [side * 0.3, 0.08], [side * 0.14, -0.24], [side * 0.05, 0.02],
                    ])(path)), { outline: SOLDIER_LINE, width: 0.45 }),
                ] : []),
            ],
        };
    },

    // Water-element acid ant: slim dark-slate head + huge bulbous cyan-aqua rear acid sac (`spit` swells & flares).
    acidant: (action: string): MobBody => {
        const spit = action === "spit";
        const sacRx = spit ? 0.68 : 0.6;
        const sacRy = spit ? 0.64 : 0.54;
        return {
            reach: spit ? 1.34 : 1.28,
            parts: [
                ...(spit ? [
                    part(ACID_SPIT, discs([0.98, 0, 0.21]), { outline: ACID_LINE, width: 0.72 }),
                    part(ACID_BUBBLE, discs([1.03, -0.05, 0.08]), none),
                ] : []),
                part(ACID_SHELL, both((path, side) => shape([
                    [0.72, side * 0.18], [0.96, side * (spit ? 0.16 : 0.08)], [0.74, side * 0.05],
                ])(path)), { outline: ACID_LINE, width: 0.76 }),
                // MASSIVE bulbous aqua-cyan acid sac (-x)
                part(spit ? ACID_SPIT : ACID_SAC, oval(-0.5, 0, sacRx, sacRy), { outline: ACID_LINE, width: 1.02 }),
                part(ACID_SAC_DEEP, (path) => {
                    path.moveTo(-0.98, 0.12);
                    path.quadraticCurveTo(-0.5, sacRy * 1.12, -0.02, 0.12);
                    path.quadraticCurveTo(-0.5, sacRy * 0.42, -0.98, 0.12);
                    path.closePath();
                }, none),
                part(ACID_SAC_HI, oval(-0.46, -0.18, sacRx * 0.52, sacRy * 0.34, -0.15), none),
                part(ACID_BUBBLE, discs([-0.68, -0.14, spit ? 0.14 : 0.11], [-0.32, 0.12, spit ? 0.12 : 0.09], [-0.54, 0.24, 0.07]), none),
                part(ACID_SHELL, oval(0.08, 0, 0.25, 0.24), { outline: ACID_LINE, width: 0.9 }),
                part(ACID_SHELL, oval(0.49, 0, 0.35, 0.3), { outline: ACID_LINE }),
                part(ACID_SHELL_HI, oval(0.45, -0.09, 0.16, 0.1, -0.15), none),
                ...antEyes(0.63, 0.15, 0.072, true),
            ],
        };
    },

    // Elite leafcutter ant: carries huge curved green leaf shield over front ±60°; `unshielded`/`down` clearly EMPTY in front!
    leafcutter: (action: string): MobBody => {
        const unshielded = action === "unshielded";
        const down = action === "down";
        const bare = unshielded || down;
        const body = down ? LEAF_BODY_DOWN : LEAF_BODY;
        const hi = down ? 0x736255 : LEAF_BODY_HI;
        return {
            reach: bare ? 1.3 : 1.48,
            parts: [
                part(down ? 0x998c7a : JAW_BONE, both((path, side) => {
                    const spread = unshielded ? 0.36 : 0.16;
                    path.moveTo(0.62, side * 0.24);
                    path.quadraticCurveTo(0.96, side * (0.44 + spread * 0.6), 1.12, side * (0.08 + spread * 0.65));
                    path.lineTo(0.84, side * (0.12 + spread * 0.24));
                    path.lineTo(0.62, side * 0.08);
                    path.closePath();
                }), { outline: INK, width: 0.85 }),
                part(body, oval(-0.5, 0, 0.54, 0.48), { outline: INK }),
                part(LEAF_DARK, shape([[-0.76, -0.32], [-0.46, -0.39], [-0.36, 0], [-0.46, 0.39], [-0.76, 0.32], [-0.62, 0]]), none),
                part(hi, oval(-0.34, -0.16, 0.22, 0.13, -0.2), none),
                part(body, shape([[-0.18, -0.32], [0.24, -0.36], [0.34, 0], [0.24, 0.36], [-0.18, 0.32]]), { outline: INK, width: 0.94 }),
                part(hi, oval(0.06, 0, 0.17, 0.2), none),
                part(body, oval(0.47, 0, 0.38, 0.4), { outline: INK }),
                part(hi, oval(0.43, -0.12, 0.16, 0.12, -0.15), none),
                ...antEyes(0.63, 0.2, 0.08, !down),
                ...(bare ? [] : LEAF_SHIELD_PARTS),
            ],
        };
    },

    // Rooted rock-element burrow mound: concentric packed-earth crater with rock clods & dark tunnel void.
    nesthole: (): MobBody => ({
        reach: 1.14,
        isUpright: true,
        parts: [
            part(HOLE_RIM, (path) => addPolygon(path, 0, 0, 12, 0.2, (i) => (i % 2 ? 0.98 : 1.07)), { outline: HOLE_LINE, width: 1.0 }),
            part(HOLE_MID, (path) => addPolygon(path, 0, 0, 10, 0.5, (i) => (i % 2 ? 0.76 : 0.84)), { outline: HOLE_LINE, width: 0.72 }),
            part(HOLE_ROCK, shape([[-0.98, -0.22], [-0.76, -0.68], [-0.46, -0.54], [-0.68, -0.12]]), { outline: HOLE_LINE, width: 0.72 }),
            part(HOLE_ROCK, shape([[0.58, -0.82], [0.96, -0.46], [0.8, -0.14], [0.46, -0.48]]), { outline: HOLE_LINE, width: 0.72 }),
            part(HOLE_ROCK, shape([[0.48, 0.88], [0.88, 0.56], [0.68, 0.28], [0.34, 0.62]]), { outline: HOLE_LINE, width: 0.72 }),
            part(HOLE_ROCK, shape([[-0.84, 0.54], [-0.42, 0.86], [-0.26, 0.58], [-0.62, 0.34]]), { outline: HOLE_LINE, width: 0.72 }),
            part(HOLE_ROCK_HI, discs([-0.74, -0.44, 0.1], [0.72, -0.5, 0.1], [0.64, 0.56, 0.09], [-0.58, 0.58, 0.08]), none),
            part(HOLE_INNER, discs([0, 0, 0.56]), { outline: HOLE_LINE, width: 0.8 }),
            part(HOLE_VOID, oval(0.03, 0.04, 0.4, 0.37, 0.15), none),
            part(HOLE_RIM, (path) => {
                path.moveTo(-0.36, -0.14);
                path.arc(0, 0, 0.4, -2.75, -0.5);
                path.arc(0, 0, 0.5, -0.5, -2.75, true);
                path.closePath();
            }, none),
        ],
    }),

    // Boss Ant Queen: towering royal emerald-and-gold matriarch with 6 distinct high-readability action poses.
    antqueen: (action: string): MobBody => {
        const burrow = action === "burrow";
        const wingbeat = action === "wingbeat";
        const tide = action === "tide";
        const res = action === "resonance";
        const rest = action === "rest";

        const body = rest ? QUEEN_REST : QUEEN;
        const hi = res ? 0x4db858 : rest ? 0x576e58 : QUEEN_HI;
        const dark = rest ? 0x2c3b2d : QUEEN_DARK;
        const stripe = res ? RES_GOLD : tide ? GOLD_HI : rest ? GOLD_DIM : GOLD;
        const wingFill = res ? WING_RES : rest ? WING_REST : WING;
        const wingEdge = res ? RES_GOLD : rest ? 0x768770 : WING_EDGE;
        const wingSpread = wingbeat ? 1.52 : res ? 1.42 : tide ? 0.88 : rest ? 0.62 : burrow ? 0.2 : 0.28;
        const wingLen = wingbeat ? 1.58 : res ? 1.52 : tide ? 1.34 : rest ? 1.12 : burrow ? 0.88 : 1.24;
        const wingWidth = wingbeat ? 0.56 : res ? 0.54 : 0.42;
        const jawOpen = burrow ? 0.92 : tide ? 0.58 : rest ? 0.0 : 0.36;

        // Curved royal carapace bands tucked cleanly inside the oval gaster contour (zero peg overhang!)
        const gasterBands: BodyPart[] = burrow ? [
            part(stripe, (path) => {
                path.moveTo(-0.56, -0.4);
                path.quadraticCurveTo(-0.44, 0, -0.56, 0.4);
                path.lineTo(-0.4, 0.43);
                path.quadraticCurveTo(-0.3, 0, -0.4, -0.43);
                path.closePath();
            }, none),
        ] : [
            part(stripe, (path) => {
                for (const [x, w, h] of [[-1.04, 0.14, 0.43], [-0.74, 0.16, 0.58], [-0.42, 0.15, 0.55]] as const) {
                    path.moveTo(x - w * 0.5, -h);
                    path.quadraticCurveTo(x + w * 0.4, 0, x - w * 0.5, h);
                    path.lineTo(x + w * 0.5, h * 0.96);
                    path.quadraticCurveTo(x + w * 1.35, 0, x + w * 0.5, -h * 0.96);
                    path.closePath();
                }
            }, none),
            part(hi, oval(-0.58, -0.22, 0.34, 0.14, -0.1), none),
        ];

        const parts: BodyPart[] = [
            // Burrow dirt collar + braced golden digging fore-claws
            ...(burrow ? [
                part(DIRT, (path) => addPolygon(path, -0.34, 0, 12, 0.1, (i) => (i % 2 ? 0.82 : 1.04)), { outline: HOLE_LINE, width: 0.95 }),
                part(DIRT_HI, discs([-0.66, -0.56, 0.24], [-0.66, 0.56, 0.24], [-0.94, 0, 0.26]), { outline: HOLE_LINE, width: 0.72 }),
                part(GOLD, both((path, side) => shape([
                    [0.34, side * 0.42], [0.88, side * 0.72], [1.28, side * 0.46], [1.0, side * 0.34], [0.7, side * 0.48], [0.46, side * 0.24],
                ])(path)), { outline: QUEEN_LINE, width: 0.88 }),
            ] : []),

            // Fierce royal ivory-gold mandibles (+x)
            part(rest ? GOLD_DIM : GOLD_HI, both((path, side) => {
                const sp = 0.12 + 0.36 * jawOpen;
                path.moveTo(0.82, side * 0.26);
                path.quadraticCurveTo(1.16, side * (0.48 + sp * 0.65), 1.34 + 0.15 * jawOpen, side * (0.04 + sp * 0.68));
                path.lineTo(1.06, side * (0.14 + sp * 0.3));
                path.lineTo(0.8, side * 0.08);
                path.closePath();
            }), { outline: QUEEN_LINE, width: 0.9 }),

            // Tapered royal tail crest behind gaster (adds commanding Boss silhouette)
            ...(!burrow ? [
                part(dark, shape([[-1.12, -0.22], [-1.42, 0], [-1.12, 0.22]]), { outline: QUEEN_LINE, width: 0.85 }),
            ] : []),

            // Enormous segmented royal gaster (-x)
            part(body, oval(burrow ? -0.38 : -0.62, 0, burrow ? 0.54 : 0.74, burrow ? 0.48 : 0.62), { outline: QUEEN_LINE, width: 1.05 }),
            ...gasterBands,

            // Sculpted broad armored thorax
            part(dark, shape([
                [-0.22, -0.36], [0.28, -0.46], [0.46, 0], [0.28, 0.46], [-0.22, 0.36],
            ]), { outline: QUEEN_LINE, width: 0.96 }),
            part(hi, oval(0.08, 0, 0.24, 0.28), none),

            // Twin pairs of flat veined royal cicada wings
            ...queenWings(wingSpread, wingLen, wingWidth, wingFill, wingEdge, QUEEN_LINE),

            // Broad armored royal head (+x)
            part(body, shape([
                [0.32, -0.34], [0.68, -0.46], [0.96, -0.28], [1.02, 0], [0.96, 0.28], [0.68, 0.46], [0.32, 0.34],
            ]), { outline: QUEEN_LINE, width: 1.0 }),
            // Regal 3-pronged golden crown crest
            part(stripe, shape([
                [0.24, -0.26], [0.46, -0.44], [0.56, -0.22], [0.78, -0.32], [0.68, 0],
                [0.78, 0.32], [0.56, 0.22], [0.46, 0.44], [0.24, 0.26], [0.34, 0],
            ]), { outline: GOLD_LINE, width: 0.72 }),
            part(res ? WHITE : rest ? 0x6c6244 : GOLD_HI, shape([[0.36, 0], [0.54, -0.13], [0.65, 0], [0.54, 0.13]]), none),
            // Royal eyes
            part(res ? RES_GOLD : INK, discs([0.82, -0.22, 0.095], [0.82, 0.22, 0.095]), { outline: QUEEN_LINE, width: 0.45 }),
            ...(rest ? [] : [part(WHITE, discs([0.85, -0.25, 0.036], [0.85, 0.19, 0.036]), none)]),
        ];

        const reach = wingbeat || res ? 1.7 : 1.56;
        if (!wingbeat && !tide && !res && !burrow && !rest) return { reach, parts };
        return {
            reach,
            parts,
            overlay(ctx, border, now, colors, calm) {
                ctx.save();
                if (wingbeat) {
                    const beat = calm ? 1 : 0.94 + 0.08 * Math.sin(now * 0.028);
                    ctx.scale(1, beat);
                    paintParts(ctx, QUEEN_WING_GUST, border, colors);
                } else if (tide) {
                    const pulse = calm ? 1 : 0.94 + 0.09 * Math.sin(now * 0.016);
                    ctx.translate(0.82, 0);
                    ctx.scale(pulse, pulse);
                    ctx.translate(-0.82, 0);
                    paintParts(ctx, QUEEN_TIDE_CRESTS, border, colors);
                } else if (res) {
                    if (!calm) ctx.rotate((now * 0.0024) % PI2);
                    paintParts(ctx, QUEEN_RES_TICKS, border, colors);
                } else if (burrow) {
                    if (!calm) ctx.translate(0.06 * Math.sin(now * 0.03), 0);
                    paintParts(ctx, QUEEN_BURROW_CLODS, border, colors);
                } else if (rest) {
                    if (!calm) ctx.scale(1, 0.94 + 0.08 * Math.sin(now * 0.008));
                    paintParts(ctx, QUEEN_REST_PUFFS, border, colors);
                }
                ctx.restore();
            },
        };
    },
};

export const ANTHILL_LOOKS = {
    workerant: ["down"],
    soldierant: ["pounce", "rest", "down"],
    antegg: ["crack", "hatch"],
    acidant: ["spit"],
    leafcutter: ["unshielded", "down"],
    antqueen: ["burrow", "wingbeat", "tide", "resonance", "rest"],
} as const satisfies Record<string, readonly string[]>;

/** Four Anthill mob projectiles (registered in `mobRounds.ts` and `mobBodies.ts` for `stone:acidglob`). */
export const ANTHILL_ROUNDS = {
    // Ant Queen 3-way flat-fire acid dart (water element, +x).
    acidshot: (): MobBody => ({
        reach: 1.58,
        parts: [
            part(ACID_SAC, discs([-1.28, -0.22, 0.16], [-1.14, 0.28, 0.14]), { outline: ACID_LINE, width: 0.72 }),
            part(ACID_SAC, (path) => {
                path.moveTo(1.48, 0);
                path.quadraticCurveTo(0.55, -0.84, -0.78, -0.54);
                path.quadraticCurveTo(-1.14, 0, -0.78, 0.54);
                path.quadraticCurveTo(0.55, 0.84, 1.48, 0);
                path.closePath();
            }, { outline: ACID_LINE, width: 1.0 }),
            part(ACID_SAC_HI, (path) => {
                path.moveTo(1.14, 0);
                path.quadraticCurveTo(0.42, -0.46, -0.42, -0.26);
                path.quadraticCurveTo(-0.56, 0, -0.42, 0.26);
                path.quadraticCurveTo(0.42, 0.46, 1.14, 0);
                path.closePath();
            }, none),
            part(ACID_BUBBLE, discs([0.46, -0.08, 0.2]), none),
        ],
    }),

    // Smooth organic lobbed aqua-acid globule (`shell:acidglob` & Ant Queen Acid Rain `stone:acidglob`).
    acidglob: (): MobBody => ({
        reach: 1.38,
        parts: [
            part(ACID_SAC, discs([-1.14, -0.34, 0.22], [-0.98, 0.44, 0.18]), { outline: ACID_LINE, width: 0.75 }),
            part(ACID_SAC, (path) => addLoop(path, GLOB_LOBES.map((r, i) => ({
                x: r * Math.cos(i * PI2 / GLOB_LOBES.length),
                y: r * Math.sin(i * PI2 / GLOB_LOBES.length),
            }))), { outline: ACID_LINE, width: 1.0 }),
            part(ACID_SAC_DEEP, oval(-0.12, 0.26, 0.62, 0.34, 0.15), none),
            part(ACID_SAC_HI, oval(0.14, -0.22, 0.52, 0.34, -0.2), none),
            part(ACID_BUBBLE, discs([0.28, -0.28, 0.22], [-0.24, 0.16, 0.14]), none),
        ],
    }),

    // Spinning broad green leaf-shield boomerang disc (`shell:leafshield`, exact r ≈ 1.0).
    leafshield: (): MobBody => ({
        reach: 1.1,
        parts: [
            part(LEAF_MAIN, (path) => {
                path.moveTo(1.04, 0);
                path.quadraticCurveTo(0.68, -0.82, 0.08, -0.96);
                path.lineTo(-0.04, -0.84);
                path.lineTo(-0.18, -0.94);
                path.quadraticCurveTo(-0.84, -0.74, -1.04, 0);
                path.quadraticCurveTo(-0.84, 0.74, -0.18, 0.94);
                path.lineTo(-0.04, 0.84);
                path.lineTo(0.08, 0.96);
                path.quadraticCurveTo(0.68, 0.82, 1.04, 0);
                path.closePath();
            }, { outline: LEAF_LINE, width: 0.95 }),
            part(LEAF_LIGHT, (path) => {
                path.moveTo(0.92, -0.03);
                path.quadraticCurveTo(0.42, -0.76, -0.86, -0.12);
                path.lineTo(-0.86, -0.03);
                path.closePath();
            }, none),
            part(LEAF_DARK, (path) => {
                path.moveTo(0.92, 0.04);
                path.quadraticCurveTo(0.42, 0.76, -0.86, 0.12);
                path.lineTo(-0.86, 0.04);
                path.closePath();
            }, none),
            // Crisp flat-filled midrib & angled lateral leaf veins (stay clear at every rarity)
            part(LEAF_VEIN, shape([[-0.88, -0.045], [0.92, -0.025], [0.92, 0.025], [-0.88, 0.045]]), none),
            part(LEAF_LINE, (path) => {
                for (const x of [-0.42, 0, 0.4]) {
                    shape([[x - 0.022, -0.02], [x - 0.2, -0.58], [x - 0.15, -0.58], [x + 0.022, -0.02]])(path);
                    shape([[x - 0.022, 0.02], [x - 0.2, 0.58], [x - 0.15, 0.58], [x + 0.022, 0.02]])(path);
                }
            }, none),
        ],
    }),

    // Sharp splintered green leaf blade (`shell:leafshard`, +x).
    leafshard: (): MobBody => ({
        reach: 1.64,
        parts: [
            part(LEAF_MAIN, shape([
                [1.58, 0], [0.22, -0.74], [-0.96, -0.44], [-1.22, 0], [-0.96, 0.44], [0.22, 0.74],
            ]), { outline: LEAF_LINE, width: 1.0 }),
            part(LEAF_LIGHT, shape([[1.42, 0], [0.22, -0.56], [-0.74, -0.22], [-0.74, 0]]), none),
            part(LEAF_VEIN, shape([[-0.9, -0.04], [1.26, -0.02], [1.26, 0.02], [-0.9, 0.04]]), none),
        ],
    }),
} satisfies Record<string, () => MobBody>;

// --- Speed-driven alternating tripod leg & antenna motion (zero per-frame Path2D allocations) ---

const ANTHILL_SET: ReadonlySet<string> = new Set([
    "workerant", "soldierant", "antegg", "acidant", "leafcutter", "nesthole", "antqueen",
]);

export function isAnthillKind(kind: string): boolean {
    return ANTHILL_SET.has(kind);
}

interface LegRig {
    readonly coreW: number;
    readonly antW: number;
    readonly fill: number;
    readonly downFill: number;
    readonly line: number;
    readonly stride: number;
    /** Three leg pairs `[hipX, hipY, kneeX, kneeY, footX, footY]` for side = +1 (mirrored for -1). */
    readonly legs: readonly (readonly [number, number, number, number, number, number])[];
    /** Antenna `[rootX, rootY, midX, midY, tipX, tipY]` for side = +1. */
    readonly ant: readonly [number, number, number, number, number, number];
}

const LEG_RIGS: Readonly<Record<string, LegRig>> = {
    workerant: {
        coreW: 0.068, antW: 0.04, fill: WORKER_DARK, downFill: 0x523e33, line: INK, stride: 0.16,
        legs: [
            [0.18, 0.2, 0.38, 0.62, 0.58, 0.86],
            [0.05, 0.22, 0.04, 0.7, 0.0, 0.96],
            [-0.1, 0.2, -0.34, 0.66, -0.6, 0.92],
        ],
        ant: [0.7, 0.14, 0.94, 0.34, 1.12, 0.44],
    },
    soldierant: {
        coreW: 0.076, antW: 0.042, fill: SOLDIER_DARK, downFill: 0x4a292b, line: SOLDIER_LINE, stride: 0.2,
        legs: [
            [0.2, 0.24, 0.44, 0.7, 0.68, 0.96],
            [0.04, 0.26, 0.04, 0.78, 0.0, 1.04],
            [-0.14, 0.24, -0.42, 0.72, -0.7, 1.0],
        ],
        ant: [0.72, 0.22, 0.96, 0.46, 1.16, 0.58],
    },
    acidant: {
        coreW: 0.068, antW: 0.038, fill: ACID_SHELL, downFill: ACID_SHELL, line: ACID_LINE, stride: 0.17,
        legs: [
            [0.18, 0.2, 0.4, 0.64, 0.64, 0.88],
            [0.04, 0.22, 0.04, 0.72, -0.02, 0.98],
            [-0.12, 0.22, -0.36, 0.7, -0.64, 0.96],
        ],
        ant: [0.72, 0.14, 0.96, 0.32, 1.14, 0.42],
    },
    leafcutter: {
        // Front legs angled cleanly behind the ±60° leaf shield so nothing pokes through it
        coreW: 0.084, antW: 0.044, fill: LEAF_BODY, downFill: LEAF_BODY_DOWN, line: INK, stride: 0.17,
        legs: [
            [0.16, 0.28, 0.36, 0.76, 0.54, 1.02],
            [0.02, 0.3, -0.02, 0.84, -0.1, 1.12],
            [-0.16, 0.28, -0.46, 0.8, -0.78, 1.06],
        ],
        ant: [0.68, 0.22, 0.86, 0.4, 0.98, 0.5],
    },
    antqueen: {
        coreW: 0.086, antW: 0.046, fill: QUEEN_DARK, downFill: 0x324233, line: QUEEN_LINE, stride: 0.18,
        legs: [
            [0.32, 0.36, 0.62, 0.88, 0.92, 1.16],
            [0.08, 0.38, 0.08, 0.98, 0.02, 1.28],
            [-0.16, 0.36, -0.48, 0.96, -0.84, 1.24],
        ],
        ant: [0.92, 0.22, 1.22, 0.46, 1.48, 0.54],
    },
};

export function isAnthillLegged(kind: string): boolean {
    return Object.prototype.hasOwnProperty.call(LEG_RIGS, kind);
}

interface AntGait {
    x: number;
    y: number;
    now: number;
    phase: number;
    speed: number;
}

const gaits = new Map<number, AntGait>();

/** Advances per-entity gait phase strictly proportional to world movement; decays cleanly to 0 at rest. */
export function stepAntGait(
    key: number,
    x: number,
    y: number,
    size: number,
    now: number,
    calm: boolean
): { readonly phase: number; readonly amp: number } {
    let g = gaits.get(key);
    if (!g) {
        if (gaits.size >= 256) {
            for (const [k, v] of gaits) {
                if (now - v.now > 4000 || gaits.size > 220) gaits.delete(k);
                if (gaits.size <= 192) break;
            }
        }
        g = { x, y, now, phase: (key % 17) * 0.37, speed: 0 };
        gaits.set(key, g);
        return { phase: g.phase, amp: 0 };
    }

    const dt = now - g.now;
    if (dt > 0) {
        const dist = Math.hypot(x - g.x, y - g.y);
        if (dt > 500 || dist > 420) {
            g.speed = 0;
        } else if (dist < 0.04) {
            g.speed *= Math.exp(-dt / 45);
            if (g.speed < 4) g.speed = 0;
        } else {
            const inst = (dist * 1000) / dt;
            const blend = 1 - Math.exp(-dt / 55);
            g.speed += (inst - g.speed) * blend;
            const strideScale = 1 / Math.max(0.75, Math.pow(Math.max(16, size) / 36, 0.45));
            g.phase = (g.phase + dist * 0.075 * strideScale) % PI2;
        }
        g.x = x;
        g.y = y;
        g.now = now;
    }

    const amp = calm || g.speed <= 0 ? 0 : Math.min(1, g.speed / 115);
    return { phase: g.phase, amp };
}

/**
 * Draws jointed legs & curved antennae UNDER the cached static body sprite at explicit `(phase, amp)`.
 * Two-pass round stroke (`outer = core + border * 0.85`, `inner = core`) matches exact outline rules across all 8 rarities.
 */
export function drawAnthillUnderlayAt(
    ctx: CanvasRenderingContext2D,
    kind: string,
    action: string,
    border: number,
    colors: BodyColors,
    phase: number,
    amp: number
): void {
    const rig = LEG_RIGS[kind];
    if (!rig) return;
    const limp = action === "down" || action === "rest";
    const burrow = kind === "antqueen" && action === "burrow";
    const tide = kind === "antqueen" && action === "tide";
    const shieldedLeaf = kind === "leafcutter" && !action;
    const move = limp ? 0 : amp;
    const sinP = move > 0 ? Math.sin(phase) * move : 0;
    const cosP = move > 0 ? Math.cos(phase) * move : 0;
    const lineColor = colors.outline(rig.fill, rig.line);
    const fillColor = colors.fill(limp ? rig.downFill : rig.fill);

    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // 1. Six jointed legs (alternating tripod gait: Front+Rear on one side move opposite Mid)
    ctx.beginPath();
    const legCount = burrow ? 1 : rig.legs.length;
    for (let i = 0; i < legCount; i++) {
        const [hx, hy, kx, ky, fx, fy] = rig.legs[i];
        const pairSign = i === 1 ? -1 : 1;
        for (let s = -1; s <= 1; s += 2) {
            const tripod = pairSign * s;
            const dx = sinP * tripod * rig.stride;
            const dy = s * cosP * tripod * 0.035;
            const tuck = limp ? 0.88 : 1;
            ctx.moveTo(hx, s * hy);
            ctx.lineTo(kx + dx * 0.45, s * ky * tuck + dy * 0.5);
            ctx.lineTo(fx + dx, s * fy * tuck + dy);
        }
    }
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = rig.coreW + border * 0.85;
    ctx.stroke();
    ctx.strokeStyle = fillColor;
    ctx.lineWidth = rig.coreW;
    ctx.stroke();

    // 2. Curved antennae (tucked neatly behind Leafcutter's leaf shield when shielded, wide in Queen's tide, drooped when limp)
    if (!shieldedLeaf) {
        const [rx, ry, mx, my, tx, ty] = rig.ant;
        ctx.beginPath();
        for (let s = -1; s <= 1; s += 2) {
            const sway = move > 0 ? Math.sin(phase + s * 0.55) * move * 0.09 : 0;
            if (limp) {
                ctx.moveTo(rx - 0.08, s * ry);
                ctx.quadraticCurveTo(rx - 0.24, s * (my + 0.14), rx - 0.46, s * (my + 0.08));
            } else {
                const spread = tide ? 1.28 : 1;
                const reach = kind === "leafcutter" ? 1.14 : 1;
                ctx.moveTo(rx, s * ry);
                ctx.quadraticCurveTo(mx * reach, s * my * spread + sway * 0.45, tx * reach, s * ty * spread + sway);
            }
        }
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = rig.antW + border * 0.78;
        ctx.stroke();
        ctx.strokeStyle = fillColor;
        ctx.lineWidth = rig.antW;
        ctx.stroke();
    }
}

/** Live world-renderer entry: updates movement gait and draws animated legs & antennae under the cached body. */
export function drawAnthillUnderlay(
    ctx: CanvasRenderingContext2D,
    kind: string,
    action: string,
    key: number,
    x: number,
    y: number,
    size: number,
    border: number,
    now: number,
    colors: BodyColors,
    calm: boolean
): void {
    const { phase, amp } = stepAntGait(key, x, y, size, now, calm);
    drawAnthillUnderlayAt(ctx, kind, action, border, colors, phase, amp);
}

/** Calm static pose for bestiary pictures (`mobPicture.ts`). */
export function drawAnthillStaticUnderlay(
    ctx: CanvasRenderingContext2D,
    kind: string,
    border: number,
    colors: BodyColors
): void {
    drawAnthillUnderlayAt(ctx, kind, "", border, colors, 0, 0);
}

/**
 * Progressive surface crack overlay for `mob:antegg:<r>:crack` & `:hatch` driven by `physicsData.width ∈ (0, 1]`.
 * Zero per-frame Path2D allocations.
 */
export function drawAntEggCracks(
    ctx: CanvasRenderingContext2D,
    action: string,
    progress: number,
    border: number,
    colors: BodyColors,
    now: number,
    calm: boolean
): void {
    const p = clamp01(progress);
    const hatch = action === "hatch";
    if (!hatch && p <= 0.05) return;

    ctx.save();
    if (hatch && !calm) {
        const shake = Math.sin(now * 0.055) * 0.035;
        ctx.translate(shake, 0);
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = colors.fill(EGG_CRACK);
    ctx.lineWidth = Math.max(0.05, border * (hatch ? 0.72 : 0.58));

    ctx.beginPath();
    if (p > 0.2 || hatch) {
        ctx.moveTo(0.18, -0.14);
        ctx.lineTo(0.42, -0.34);
        ctx.lineTo(0.56, -0.22);
    }
    if (p > 0.45 || hatch) {
        ctx.moveTo(-0.24, -0.22);
        ctx.lineTo(-0.48, -0.1);
        ctx.lineTo(-0.62, -0.28);
        ctx.moveTo(-0.04, -0.02);
        ctx.lineTo(-0.18, 0.3);
        ctx.lineTo(0.04, 0.48);
    }
    if (p > 0.7 || hatch) {
        ctx.moveTo(0.34, 0.08);
        ctx.lineTo(0.58, 0.24);
        ctx.lineTo(0.44, 0.52);
        ctx.moveTo(-0.48, -0.1);
        ctx.lineTo(-0.56, 0.26);
    }
    ctx.stroke();

    if (p > 0.62 && !hatch) {
        ctx.strokeStyle = colors.fill(EGG_HATCH);
        ctx.lineWidth = Math.max(0.035, border * 0.36);
        ctx.beginPath();
        ctx.moveTo(-0.24, -0.22);
        ctx.lineTo(-0.04, -0.02);
        ctx.lineTo(0.18, -0.14);
        ctx.stroke();
    }
    ctx.restore();
}
