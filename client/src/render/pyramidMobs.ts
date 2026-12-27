import { PYRAMID_MOVES } from "../../../shared/src/catalog/pyramidMobs";
import { addLine, addPolygon } from "./groundShapes";
import { both, box, discs, part, shape, type BodyColors, type BodyPart, type MobBody } from "./mobParts";

const PI = Math.PI;
const PI2 = PI * 2;
const none = { outline: "none" } as const;
const at = (a: number, r: number, x = 0, y = 0): [number, number] => [x + r * Math.cos(a), y + r * Math.sin(a)];
const around = (count: number, turn: number, build: (path: Path2D, angle: number) => void) => (path: Path2D): void => {
    for (let i = 0; i < count; i++) build(path, turn + (i * PI2) / count);
};
const along = (path: Path2D, angle: number, points: readonly (readonly [number, number])[]): void =>
    shape(points.map(([u, v]) => [u * Math.cos(angle) - v * Math.sin(angle), u * Math.sin(angle) + v * Math.cos(angle)]))(path);
const rot = (angle: number, points: readonly (readonly [number, number])[]): [number, number][] => {
    const c = Math.cos(angle), s = Math.sin(angle);
    return points.map(([x, y]) => [x * c - y * s, x * s + y * c]);
};
const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

// Pyramid palette: flat florr-style fills, crisp uniform dark outlines, readable on both lit sandstone and dark shadow.
const INK = 0x1e1814;
const GOLD = 0xf2bf38;
const GOLD_BRIGHT = 0xffe67a;
const GOLD_HOT = 0xfff8d6;
const GOLD_LINE = 0x6e480c;
const BRONZE = 0xc7892b;
const BRONZE_DIM = 0x7c5f3a;
const LAPIS = 0x2b589e;
const LAPIS_DARK = 0x1b3460;
const JACKAL_ARMOR = 0x384269;
const JACKAL_CREST = 0x4c5a8a;
const TEAL = 0x2cc2b2;
const TEAL_BRIGHT = 0x7df5e8;
const TEAL_DARK = 0x186f6d;
const TEAL_LINE = 0x104c4e;
const DORMANT_SHELL = 0x526b6e;
const DORMANT_MID = 0x6c8282;
const DORMANT_TRIM = 0x8f826a;
const STONE = 0xc9ad7e;
const STONE_LIGHT = 0xe8d5ae;
const STONE_DARK = 0x876c48;
const STONE_LINE = 0x453525;
const SLATE = 0x3b3547;
const SLATE_LIGHT = 0x5d556e;
const OBSIDIAN = 0x241f2e;
const LINEN = 0xf2e7cd;
const LINEN_SHADE = 0xcab68e;
const LINEN_DIM = 0x998e7a;
const LINEN_LINE = 0x665239;
const UNDYING = 0x6effc8;
const UNDYING_CORE = 0xe8fff6;
const UNDYING_LINE = 0x12664d;
const SOLAR = 0xff9824;
const SOLAR_BRIGHT = 0xffdf59;
const SOLAR_WHITE = 0xfffbe0;
const SOLAR_LINE = 0x733208;
const CRIMSON = 0xd93844;
const CRIMSON_BRIGHT = 0xff595e;
const CRIMSON_LINE = 0x691620;
const GLASS = 0xd8f3f8;
const GLASS_SLOW = 0xbef5ff;
const ASH = 0xb8b0a8;
const WHITE = 0xffffff;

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

// Pre-allocated animated overlay sub-parts (zero per-frame Path2D allocations).
const SCARAB_MANDIBLES: readonly BodyPart[] = [
    part(GOLD, both((path, side) => {
        path.moveTo(0.68, side * 0.24);
        path.quadraticCurveTo(1.16, side * 0.56, 1.38, side * 0.12);
        path.quadraticCurveTo(1.06, side * 0.26, 0.78, side * 0.1);
        path.closePath();
    }), { outline: GOLD_LINE, width: 0.78 }),
];

const MUMMY_RAGS: readonly BodyPart[] = [
    part(LINEN, (path) => {
        shape([[-0.72, -0.46], [-1.36, -0.82], [-1.56, -0.58], [-1.14, -0.3], [-1.46, -0.18], [-0.8, -0.14]])(path);
        shape([[-0.72, 0.46], [-1.4, 0.8], [-1.54, 0.54], [-1.12, 0.28], [-1.48, 0.16], [-0.8, 0.14]])(path);
    }, { outline: LINEN_LINE, width: 0.68 }),
    part(UNDYING, (path) => {
        addLine(path, [[-0.9, -0.48], [-1.4, -0.66]]);
        addLine(path, [[-0.92, 0.48], [-1.38, 0.62]]);
    }, { isLine: true, width: 0.48 }),
];

const COFFIN_PULL_RUNES: readonly BodyPart[] = [
    part(GOLD_BRIGHT, (path) => {
        addLine(path, [[0.82, -0.26], [0.5, 0], [0.82, 0.26]]);
        addLine(path, [[0.4, -0.2], [0.1, 0], [0.4, 0.2]]);
        addLine(path, [[-0.04, -0.15], [-0.3, 0], [-0.04, 0.15]]);
    }, { isLine: true, width: 0.72 }),
];

const COFFIN_SLIDE_WAKE: readonly BodyPart[] = [
    part(GOLD_BRIGHT, (path) => {
        addLine(path, [[-1.18, -0.34], [-1.48, -0.42]]);
        addLine(path, [[-1.24, 0], [-1.58, 0]]);
        addLine(path, [[-1.18, 0.34], [-1.48, 0.42]]);
    }, { isLine: true, width: 0.7 }),
];

const OBELISK_GLINT: readonly BodyPart[] = [
    part(SOLAR_WHITE, shape([[0.34, 0], [0.12, -0.22], [-0.1, 0], [0.12, 0.22]]), none),
];

const OBELISK_BEAM_FLARE: readonly BodyPart[] = [
    part(SOLAR_BRIGHT, shape([[1.48, 0], [1.02, -0.24], [1.14, 0], [1.02, 0.24]]), { outline: SOLAR_LINE, width: 0.55 }),
    part(SOLAR_WHITE, around(4, 0, (path, a) =>
        along(path, a, [[0.18, -0.06], [0.5, 0], [0.18, 0.06]])
    ), none),
    part(SOLAR_WHITE, shape([[0.46, 0], [0.12, -0.32], [-0.22, 0], [0.12, 0.32]]), none),
];

const DYNASTY_PILLAR_RING: readonly BodyPart[] = [
    part(GOLD_BRIGHT, around(4, PI / 4, (path, a) => {
        const c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
        addLine(path, [
            [1.16 * c - 0.15 * nx, 1.16 * s - 0.15 * ny],
            [0.92 * c, 0.92 * s],
            [1.16 * c + 0.15 * nx, 1.16 * s + 0.15 * ny],
        ]);
    }), { isLine: true, width: 0.78 }),
];

const JACKAL_BLADE_GLINT: readonly BodyPart[] = [
    part(WHITE, both((path, side) => addLine(path, [[0.66, side * 0.78], [1.34, side * 0.42]])), { isLine: true, width: 0.52 }),
];

const JACKAL_VANISH_WIND: readonly BodyPart[] = [
    part(TEAL_BRIGHT, (path) => {
        addLine(path, [[-0.86, -0.58], [-1.36, -0.68]]);
        addLine(path, [[-0.94, 0], [-1.48, 0]]);
        addLine(path, [[-0.86, 0.58], [-1.36, 0.68]]);
    }, { isLine: true, width: 0.65 }),
];

const PHARAOH_CORE_IDLE: readonly BodyPart[] = [
    part(SOLAR_BRIGHT, discs([0.06, 0, 0.28]), none),
    part(SOLAR_WHITE, discs([0.08, 0, 0.14]), none),
];

const PHARAOH_WHEEL_HALO: readonly BodyPart[] = [
    part(SOLAR_BRIGHT, (path) => {
        path.moveTo(1.16, 0);
        path.arc(0, 0, 1.16, 0, PI2);
    }, { isLine: true, width: 0.9 }),
    part(SOLAR_WHITE, around(8, 0, (path, a) =>
        along(path, a, [[1.06, -0.07], [1.38, 0], [1.06, 0.07]])
    ), { outline: SOLAR_LINE, width: 0.45 }),
    part(SOLAR_WHITE, discs([0.06, 0, 0.34]), none),
];

const PHARAOH_ECLIPSE_CORONA: readonly BodyPart[] = [
    part(CRIMSON_BRIGHT, around(8, PI / 8, (path, a) =>
        along(path, a, [[0.48, -0.08], [0.78, 0], [0.48, 0.08]])
    ), { outline: CRIMSON_LINE, width: 0.4 }),
    part(GOLD_BRIGHT, (path) => {
        path.moveTo(0.46, 0);
        path.arc(0, 0, 0.46, 0, PI2);
    }, { isLine: true, width: 0.85 }),
    part(0x110d1a, discs([0, 0, 0.37]), none),
];

const PHARAOH_DYNASTY_CROWN: readonly BodyPart[] = [
    part(GOLD_BRIGHT, around(8, 0, (path, a) =>
        along(path, a, [[0.96, -0.08], [1.32, 0], [0.96, 0.08]])
    ), { outline: GOLD_LINE, width: 0.48 }),
    part(TEAL_BRIGHT, around(4, 0, (path, a) => discs([...at(a, 1.08), 0.1])(path)), none),
    part(SOLAR_WHITE, discs([0.06, 0, 0.25]), none),
];

const PHARAOH_REST_DUST: readonly BodyPart[] = [
    part(ASH, both((path, side) => {
        path.moveTo(-0.32, side * 0.42);
        path.quadraticCurveTo(-0.52, side * 0.74, -0.82, side * 0.68);
        path.quadraticCurveTo(-0.98, side * 0.46, -0.72, side * 0.34);
        path.closePath();
    }), { outline: STONE_LINE, width: 0.58 }),
];

/** Shared base geometry for Sarcophagus closed/slide/down. */
function coffinHull(
    stone: number,
    inlay: number,
    gold: number,
    outline: number,
    angle = 0
): BodyPart[] {
    const outer = rot(angle, [
        [1.14, 0], [0.84, -0.56], [0.24, -0.84], [-1.08, -0.5],
        [-1.08, 0.5], [0.24, 0.84], [0.84, 0.56],
    ]);
    const inner = rot(angle, [
        [0.9, 0], [0.66, -0.4], [0.2, -0.62], [-0.88, -0.34],
        [-0.88, 0.34], [0.2, 0.62], [0.66, 0.4],
    ]);
    const mask = rot(angle, [
        [0.78, 0], [0.56, -0.34], [0.14, -0.38], [0.06, 0], [0.14, 0.38], [0.56, 0.34],
    ]);
    const bar1 = rot(angle, [[-0.22, -0.46], [-0.04, -0.48], [-0.04, 0.48], [-0.22, 0.46]]);
    const bar2 = rot(angle, [[-0.58, -0.38], [-0.42, -0.4], [-0.42, 0.4], [-0.58, 0.38]]);
    return [
        part(stone, shape(outer), { outline }),
        part(inlay, shape(inner), { outline, width: 0.72 }),
        part(gold, shape(mask), { outline: GOLD_LINE, width: 0.7 }),
        part(gold, shape(bar1), none),
        part(gold, shape(bar2), none),
    ];
}

/** Shared royal Nemes headdress + sovereign body for Boss Pharaoh across all 5 actions. */
function pharaohBase(opts: {
    wingSpan: number;
    wingBack: number;
    pylonReach: number;
    showPylons: boolean;
    nemesA: number;
    nemesB: number;
    rim: number;
    bodyFill: number;
    pylonTip: number;
    pylonCore: number;
    eyeColor: number;
    coreOut: number;
    coreMid: number;
    dim: boolean;
}): BodyPart[] {
    const { wingSpan: ws, wingBack: wb, pylonReach: pr } = opts;
    return [
        // 1. Rear ceremonial golden tail-fan collar (-x)
        part(opts.dim ? BRONZE_DIM : GOLD, shape([
            [-0.56, -0.58], [-1.24, -0.44], [-1.36, 0], [-1.24, 0.44], [-0.56, 0.58],
        ]), { outline: INK, width: 0.92 }),
        part(opts.nemesB, shape([
            [-0.68, -0.38], [-1.14, -0.26], [-1.2, 0], [-1.14, 0.26], [-0.68, 0.38],
        ]), none),
        // 2. Four diagonal solar-scepter beam pylons (±45°, ±135°): tucked in normal/rest, extended in wheel/blackout/dynasty!
        ...(opts.showPylons ? [
            part(opts.bodyFill, around(4, PI / 4, (path, a) =>
                along(path, a, [[0.64, -0.19], [pr, -0.14], [pr + 0.08, 0], [pr, 0.14], [0.64, 0.19]])
            ), { outline: INK, width: 0.92 }),
            part(opts.pylonTip, around(4, PI / 4, (path, a) =>
                along(path, a, [[0.96, -0.12], [pr - 0.02, -0.1], [pr + 0.04, 0], [pr - 0.02, 0.1], [0.96, 0.12]])
            ), { outline: opts.dim ? INK : SOLAR_LINE, width: 0.58 }),
            ...(opts.dim ? [] : [
                part(opts.pylonCore, around(4, PI / 4, (path, a) =>
                    along(path, a, [[1.08, -0.06], [pr - 0.06, -0.05], [pr - 0.02, 0], [pr - 0.06, 0.05], [1.08, 0.06]])
                ), none),
            ]),
        ] : []),
        // 3. Broad sweeping Royal Nemes headdress wings (±y) in alternating Gold & Lapis stripes
        part(opts.nemesA, both((path, side) => shape([
            [0.62, side * 0.42], [0.34, side * ws], [wb, side * (ws - 0.12)],
            [wb - 0.26, side * 0.64], [-0.54, side * 0.5],
        ])(path)), { outline: opts.rim, width: 0.98 }),
        part(opts.nemesB, both((path, side) => {
            shape([[0.48, side * 0.54], [0.24, side * (ws - 0.12)], [0.02, side * (ws - 0.16)], [0.26, side * 0.5]])(path);
            shape([[0.04, side * 0.54], [-0.22, side * (ws - 0.18)], [-0.44, side * (ws - 0.24)], [-0.2, side * 0.5]])(path);
            shape([[-0.4, side * 0.54], [wb - 0.14, side * (ws - 0.34)], [wb - 0.2, side * 0.62], [-0.52, side * 0.5]])(path);
        }), none),
        // 4. Regal Uraeus royal prow crown (+x, cleanly separated from ±45° beam pylons)
        part(opts.dim ? BRONZE_DIM : GOLD, shape([
            [0.72, -0.34], [1.14, -0.26], [1.38, 0], [1.14, 0.26], [0.72, 0.34],
        ]), { outline: INK, width: 0.88 }),
        part(opts.dim ? SLATE_LIGHT : GOLD_BRIGHT, shape([
            [0.82, -0.18], [1.24, 0], [0.82, 0.18], [0.92, 0],
        ]), none),
        // 5. Monumental central armored sovereign hull (r = 0.96)
        part(opts.bodyFill, (path) => addPolygon(path, 0.04, 0, 8, PI / 8, 0.96), { outline: opts.rim }),
        part(opts.nemesA, (path) => addPolygon(path, 0.04, 0, 8, PI / 8, 0.78), { outline: INK, width: 0.7 }),
        part(opts.bodyFill, (path) => addPolygon(path, 0.04, 0, 8, PI / 8, 0.64), none),
        // 6. Sovereign slanted eyes (+x)
        ...(opts.dim ? [
            part(STONE_LINE, both((path, side) => addLine(path, [[0.46, side * 0.18], [0.64, side * 0.36]])), { isLine: true, width: 0.78 }),
        ] : [
            part(opts.eyeColor, both((path, side) => shape([
                [0.44, side * 0.18], [0.74, side * 0.24], [0.58, side * 0.42], [0.36, side * 0.32],
            ])(path)), { outline: INK, width: 0.55 }),
            part(WHITE, both((path, side) => discs([0.56, side * 0.28, 0.06])(path)), none),
        ]),
        // 7. Central solar heart chamber
        part(opts.coreOut, discs([0.06, 0, 0.46]), { outline: INK, width: 0.85 }),
        part(opts.coreMid, discs([0.06, 0, 0.34]), none),
    ];
}

/** Six Pyramid mobs and Boss Pharaoh (`mob:<kind>:<rarity>[:<action>]`). */
export const PYRAMID = {
    // Jewel-scarab beetle: `dormant` = tucked muted stone beetle, awake = vivid turquoise & gold with splayed legs/mandibles,
    // `shell` = sealed golden-banded armor dome (60% DR), `down` = splayed cracked elytra.
    scarab: (action: string): MobBody => {
        if (action === "dormant") {
            return {
                reach: 1.12,
                parts: [
                    // Subtle tucked-in leg nubs flush against the oval shell
                    part(DORMANT_TRIM, both((path, side) => discs([0.1, side * 0.76, 0.13], [-0.4, side * 0.72, 0.12])(path)), { outline: INK, width: 0.72 }),
                    part(DORMANT_SHELL, (path) => path.ellipse(-0.04, 0, 0.96, 0.76, 0, 0, PI2), { outline: INK }),
                    // Smooth tucked pronotum cap cleanly fitted inside the oval silhouette
                    part(DORMANT_TRIM, shape([
                        [0.88, 0], [0.68, -0.44], [0.26, -0.66], [0.1, 0], [0.26, 0.66], [0.68, 0.44],
                    ]), { outline: INK, width: 0.82 }),
                    part(DORMANT_MID, (path) => addLine(path, [[-0.9, 0], [0.1, 0]]), { isLine: true, width: 0.8 }),
                    part(INK, both((path, side) => addLine(path, [[0.48, side * 0.22], [0.68, side * 0.28]])), { isLine: true, width: 0.75 }),
                ],
            };
        }
        if (action === "shell") {
            return {
                reach: 1.16,
                parts: [
                    // Heavy sealed golden-rimmed armor dome — screams 60% damage reduction
                    part(GOLD, (path) => addPolygon(path, 0, 0, 8, PI / 8, 1.04), { outline: INK, width: 1.05 }),
                    part(TEAL_DARK, (path) => addPolygon(path, 0, 0, 8, PI / 8, 0.82), { outline: GOLD_LINE, width: 0.75 }),
                    part(GOLD_BRIGHT, (path) => {
                        path.rect(-0.82, -0.13, 1.64, 0.26);
                        path.rect(-0.13, -0.82, 0.26, 1.64);
                    }, { outline: GOLD_LINE, width: 0.55 }),
                    part(GOLD_HOT, (path) => addPolygon(path, 0, 0, 4, 0, 0.36), { outline: GOLD_LINE, width: 0.6 }),
                    part(GOLD_LINE, around(4, PI / 4, (path, a) => discs([...at(a, 0.62), 0.085])(path)), none),
                ],
            };
        }
        if (action === "down") {
            return {
                reach: 1.44,
                parts: [
                    part(BRONZE_DIM, both((path, side) => {
                        addLine(path, [[0.2, side * 0.58], [0.46, side * 1.18]]);
                        addLine(path, [[-0.24, side * 0.64], [-0.4, side * 1.24]]);
                    }), { isLine: true, width: 0.95 }),
                    part(STONE_LIGHT, (path) => path.ellipse(-0.1, 0, 0.78, 0.58, 0, 0, PI2), { outline: INK }),
                    part(DORMANT_SHELL, both((path, side) => shape([
                        [0.24, side * 0.24], [-0.32, side * 1.2], [-1.06, side * 0.86], [-0.66, side * 0.3],
                    ])(path)), { outline: INK, width: 0.88 }),
                    part(BRONZE_DIM, shape([[0.94, 0], [0.56, -0.52], [0.16, -0.56], [0.16, 0.56], [0.56, 0.52]]), { outline: INK }),
                    part(INK, (path) => {
                        for (const sy of [-0.24, 0.24]) {
                            addLine(path, [[0.48, sy - 0.09], [0.68, sy + 0.09]]);
                            addLine(path, [[0.68, sy - 0.09], [0.48, sy + 0.09]]);
                        }
                    }, { isLine: true, width: 0.7 }),
                ],
            };
        }
        // Awake (`""`): vivid turquoise scarab with 6 splayed legs, golden collar, solar brow jewel & open pincers
        return {
            reach: 1.46,
            parts: [
                part(BRONZE, both((path, side) => {
                    addLine(path, [[0.36, side * 0.58], [0.66, side * 1.06], [0.92, side * 1.14]]);
                    addLine(path, [[-0.08, side * 0.68], [-0.14, side * 1.16], [0.06, side * 1.26]]);
                    addLine(path, [[-0.56, side * 0.58], [-0.88, side * 1.06], [-1.14, side * 1.02]]);
                }), { isLine: true, width: 1.18 }),
                part(TEAL, (path) => path.ellipse(-0.14, 0, 0.96, 0.78, 0, 0, PI2), { outline: INK }),
                part(LAPIS, both((path, side) => shape([
                    [0.06, side * 0.2], [-0.72, side * 0.52], [-0.94, side * 0.24], [-0.36, side * 0.1],
                ])(path)), none),
                part(TEAL_BRIGHT, both((path, side) => shape([
                    [0.04, side * 0.26], [-0.46, side * 0.42], [-0.28, side * 0.16],
                ])(path)), none),
                part(INK, (path) => addLine(path, [[-1.08, 0], [0.22, 0]]), { isLine: true, width: 0.85 }),
                part(GOLD, shape([
                    [0.92, 0], [0.7, -0.46], [0.24, -0.66], [0.06, 0], [0.24, 0.66], [0.7, 0.46],
                ]), { outline: INK, width: 0.92 }),
                part(SOLAR_BRIGHT, discs([0.46, 0, 0.2]), { outline: GOLD_LINE, width: 0.6 }),
                part(INK, discs([0.66, -0.26, 0.1], [0.66, 0.26, 0.1]), none),
                part(SOLAR_WHITE, discs([0.69, -0.28, 0.04], [0.69, 0.24, 0.04]), none),
            ],
            overlay(ctx, border, now, colors, calm) {
                ctx.save();
                if (!calm) ctx.scale(1, 0.94 + 0.08 * Math.sin(now * 0.016));
                paintParts(ctx, SCARAB_MANDIBLES, border, colors);
                ctx.restore();
            },
        };
    },

    // Wrapped funerary chariot-mummy: normal = intact ivory bandages + bronze wheels + fierce recessed eye-slit,
    // `undying` = bursting hollow obsidian chest + spectral cracks + flying unraveling rags + collapse ring, `down` = slumped.
    mummy: (action: string): MobBody => {
        if (action === "undying") {
            return {
                reach: 1.62,
                parts: [
                    // Cracked jagged chariot wheels
                    part(BRONZE_DIM, both((path, side) => path.roundRect(-0.72, side > 0 ? 0.72 : -1.04, 1.32, 0.32, 0.08)), { outline: INK, width: 0.9 }),
                    part(CRIMSON_BRIGHT, both((path, side) => addLine(path, [[-0.4, side * 0.88], [0.28, side * 0.88]])), { isLine: true, width: 0.6 }),
                    // Hollow dark obsidian bursting core exposed through ripped linen shell
                    part(OBSIDIAN, box(-0.96, -0.78, 1.94, 1.56, 0.44), { outline: INK, width: 1.05 }),
                    // Torn uneven pale bandage scraps strictly inside the rounded corner contour
                    part(LINEN, shape([[-0.56, -0.74], [-0.14, -0.75], [-0.42, -0.2], [-0.88, -0.24], [-0.8, -0.52]]), { outline: LINEN_LINE, width: 0.65 }),
                    part(LINEN, shape([[-0.56, 0.74], [-0.14, 0.75], [-0.42, 0.2], [-0.88, 0.24], [-0.8, 0.52]]), { outline: LINEN_LINE, width: 0.65 }),
                    part(LINEN_SHADE, shape([
                        [0.18, -0.74], [0.64, -0.68], [0.92, -0.34], [0.94, 0.34],
                        [0.64, 0.68], [0.18, 0.74], [0.34, 0.34], [0.24, 0], [0.34, -0.34],
                    ]), { outline: LINEN_LINE, width: 0.72 }),
                    // Clean spectral embalming diamond & collapse fracture ribs (signals imminent collapse!)
                    part(UNDYING, shape([
                        [-0.54, 0], [-0.14, -0.44], [0.22, -0.24], [0.06, 0], [0.22, 0.24], [-0.14, 0.44],
                    ]), { outline: UNDYING_LINE, width: 0.62 }),
                    part(UNDYING_CORE, discs([-0.14, 0, 0.19]), none),
                    part(CRIMSON_BRIGHT, (path) => {
                        addLine(path, [[-0.68, -0.32], [-0.36, -0.14]]);
                        addLine(path, [[-0.68, 0.32], [-0.36, 0.14]]);
                        addLine(path, [[0.06, -0.32], [0.34, -0.52]]);
                        addLine(path, [[0.06, 0.32], [0.34, 0.52]]);
                    }, { isLine: true, width: 0.62 }),
                    // Recessed jagged eye-slit with wide blazing spectral hollow eyes
                    part(OBSIDIAN, shape([
                        [0.36, -0.46], [0.76, -0.36], [0.8, 0], [0.76, 0.36], [0.36, 0.46], [0.46, 0],
                    ]), { outline: INK, width: 0.65 }),
                    part(UNDYING, both((path, side) => shape([
                        [0.46, side * 0.12], [0.72, side * 0.18], [0.6, side * 0.36], [0.42, side * 0.26],
                    ])(path)), none),
                    part(WHITE, discs([0.58, -0.22, 0.065], [0.58, 0.22, 0.065]), none),
                ],
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    if (!calm) ctx.scale(1, 0.92 + 0.1 * Math.sin(now * 0.024));
                    paintParts(ctx, MUMMY_RAGS, border, colors);
                    ctx.restore();
                },
            };
        }
        if (action === "down") {
            return {
                reach: 1.24,
                parts: [
                    part(BRONZE_DIM, both((path, side) => path.roundRect(-0.7, side > 0 ? 0.72 : -1.02, 1.24, 0.3, 0.08)), { outline: INK, width: 0.88 }),
                    part(LINEN_DIM, box(-0.96, -0.78, 1.9, 1.56, 0.42), { outline: INK }),
                    part(LINEN_LINE, (path) => {
                        addLine(path, [[-0.5, -0.72], [0.34, 0.72]]);
                        addLine(path, [[-0.5, 0.72], [0.36, -0.68]]);
                        addLine(path, [[-0.12, -0.74], [-0.08, 0.74]]);
                    }, { isLine: true, width: 0.72 }),
                    part(OBSIDIAN, shape([[0.38, -0.4], [0.72, -0.32], [0.72, 0.32], [0.38, 0.4]]), none),
                    part(LINEN_DIM, (path) => {
                        for (const sy of [-0.2, 0.2]) {
                            addLine(path, [[0.46, sy - 0.09], [0.64, sy + 0.09]]);
                            addLine(path, [[0.64, sy - 0.09], [0.46, sy + 0.09]]);
                        }
                    }, { isLine: true, width: 0.68 }),
                ],
            };
        }
        // Normal (`""`): bronze chariot wheels + neatly wrapped ivory bandages strictly inside rounded hull + menacing eye-slit
        return {
            reach: 1.32,
            parts: [
                // Neat single trailing wrap ribbon (-x)
                part(LINEN, shape([[-0.9, -0.14], [-1.26, -0.24], [-1.18, 0], [-1.26, 0.24], [-0.9, 0.14]]), { outline: LINEN_LINE, width: 0.75 }),
                // Twin bronze-rimmed chariot wheels (±y)
                part(BRONZE, both((path, side) => path.roundRect(-0.72, side > 0 ? 0.72 : -1.04, 1.34, 0.32, 0.09)), { outline: INK, width: 0.92 }),
                part(GOLD_BRIGHT, both((path, side) => path.rect(-0.14, side > 0 ? 0.76 : -1.0, 0.28, 0.24)), none),
                // Wrapped rounded-oblong linen body
                part(LINEN, box(-0.96, -0.78, 1.94, 1.56, 0.46), { outline: INK }),
                // Crisp overlapping linen wrap bands strictly contained within the straight top/bottom bounds [-0.48..+0.46]
                part(LINEN_SHADE, (path) => {
                    shape([[-0.5, -0.75], [-0.2, -0.75], [-0.52, 0.74], [-0.82, 0.5], [-0.82, -0.5]])(path);
                    shape([[-0.18, -0.75], [0.16, -0.75], [-0.18, 0.75], [-0.5, 0.75]])(path);
                    shape([[0.16, -0.75], [0.42, -0.74], [0.12, 0.75], [-0.16, 0.75]])(path);
                }, none),
                part(LINEN_LINE, (path) => {
                    addLine(path, [[-0.5, -0.74], [-0.84, 0.46]]);
                    addLine(path, [[-0.18, -0.74], [-0.5, 0.74]]);
                    addLine(path, [[0.16, -0.74], [-0.16, 0.74]]);
                    addLine(path, [[-0.84, -0.44], [-0.18, 0.74]]);
                }, { isLine: true, width: 0.6 }),
                // Royal turquoise & gold pectoral clasp across shoulders
                part(GOLD, box(-0.08, -0.58, 0.3, 1.16, 0.09), { outline: GOLD_LINE, width: 0.68 }),
                part(TEAL, box(0, -0.4, 0.14, 0.8, 0.05), none),
                // Fierce recessed brow-slit mask with slanted golden mummy eyes
                part(OBSIDIAN, shape([
                    [0.36, -0.46], [0.76, -0.36], [0.8, 0], [0.76, 0.36], [0.36, 0.46], [0.46, 0],
                ]), { outline: INK, width: 0.65 }),
                part(GOLD_BRIGHT, both((path, side) => shape([
                    [0.46, side * 0.12], [0.72, side * 0.18], [0.6, side * 0.34], [0.42, side * 0.24],
                ])(path)), none),
                part(SOLAR_WHITE, discs([0.58, -0.22, 0.05], [0.58, 0.22, 0.05]), none),
            ],
        };
    },

    // Rooted hard royal stone sarcophagus: closed (`""`), `open` (lid parted wide revealing glowing dark tomb maw),
    // `slide` (Pharaoh high-speed obsidian-and-crimson ramming coffin), `down` (crooked cracked lid).
    sarcophagus: (action: string): MobBody => {
        if (action === "open") {
            return {
                reach: 1.38,
                parts: [
                    part(STONE_DARK, shape([
                        [1.12, 0], [0.82, -0.56], [0.24, -0.84], [-1.08, -0.5],
                        [-1.08, 0.5], [0.24, 0.84], [0.82, 0.56],
                    ]), { outline: INK }),
                    part(OBSIDIAN, shape([
                        [0.98, 0], [0.7, -0.42], [0.2, -0.64], [-0.9, -0.34],
                        [-0.9, 0.34], [0.2, 0.64], [0.7, 0.42],
                    ]), { outline: INK, width: 0.7 }),
                    part(TEAL_DARK, shape([[0.82, 0], [0.32, -0.38], [-0.66, -0.2], [-0.66, 0.2], [0.32, 0.38]]), none),
                    part(GOLD, both((path, side) => shape([
                        [0.72, side * 0.28], [1.14, side * 0.38], [0.96, side * 0.16],
                    ])(path)), { outline: GOLD_LINE, width: 0.65 }),
                    part(STONE, both((path, side) => shape([
                        [0.86, side * 0.52], [0.24, side * 0.78], [-1.02, side * 0.46],
                        [-1.02, side * 0.94], [0.24, side * 1.24], [0.92, side * 0.96],
                    ])(path)), { outline: INK, width: 0.95 }),
                    part(LAPIS, both((path, side) => shape([
                        [0.74, side * 0.64], [0.24, side * 0.88], [-0.88, side * 0.58],
                        [-0.88, side * 0.82], [0.24, side * 1.1], [0.78, side * 0.86],
                    ])(path)), none),
                    part(GOLD, both((path, side) => shape([
                        [0.64, side * 0.68], [0.36, side * 0.82], [0.36, side * 1.04], [0.68, side * 0.9],
                    ])(path)), { outline: GOLD_LINE, width: 0.55 }),
                ],
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    if (!calm) ctx.translate(-0.14 * ((now * 0.0022) % 1), 0);
                    paintParts(ctx, COFFIN_PULL_RUNES, border, colors);
                    ctx.restore();
                },
            };
        }
        if (action === "slide") {
            return {
                reach: 1.62,
                parts: [
                    part(GOLD, shape([[1.44, 0], [0.84, -0.56], [0.72, 0], [0.84, 0.56]]), { outline: INK, width: 0.92 }),
                    part(GOLD_BRIGHT, shape([[1.3, 0], [0.9, -0.32], [0.86, 0], [0.9, 0.32]]), none),
                    ...coffinHull(SLATE, CRIMSON, GOLD_BRIGHT, INK),
                    part(OBSIDIAN, shape([[0.58, 0], [0.34, -0.22], [0.16, 0], [0.34, 0.22]]), none),
                    part(SOLAR_BRIGHT, discs([0.38, 0, 0.1]), none),
                ],
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    if (!calm) ctx.translate(-0.12 * ((now * 0.003) % 1), 0);
                    paintParts(ctx, COFFIN_SLIDE_WAKE, border, colors);
                    ctx.restore();
                },
            };
        }
        if (action === "down") {
            return {
                reach: 1.32,
                parts: [
                    part(OBSIDIAN, shape([
                        [1.06, 0], [0.78, -0.52], [0.22, -0.78], [-1.02, -0.46],
                        [-1.02, 0.46], [0.22, 0.78], [0.78, 0.52],
                    ]), { outline: INK }),
                    ...coffinHull(STONE_DARK, SLATE_LIGHT, BRONZE_DIM, INK, 0.24),
                    part(INK, (path) => {
                        addLine(path, [[-0.64, -0.2], [-0.1, 0.16], [0.36, -0.14], [0.74, 0.12]]);
                        addLine(path, [[-0.1, 0.16], [-0.24, 0.52]]);
                    }, { isLine: true, width: 0.8 }),
                ],
            };
        }
        // Closed (`""`): royal carved limestone sarcophagus with lapis inlay & carved pharaoh-mask plaque
        return {
            reach: 1.24,
            parts: [
                ...coffinHull(STONE, LAPIS, GOLD, INK),
                part(TEAL, shape([[0.58, 0], [0.4, -0.2], [0.24, -0.2], [0.24, 0.2], [0.4, 0.2]]), none),
                part(INK, both((path, side) => discs([0.44, side * 0.1, 0.055])(path)), none),
                part(GOLD_BRIGHT, (path) => {
                    addLine(path, [[0.14, -0.24], [0.14, 0.24]]);
                    addLine(path, [[-0.78, 0], [0.06, 0]]);
                }, { isLine: true, width: 0.6 }),
            ],
        };
    },

    // Rooted hard sun-pillar: 4-faceted top-down pyramidion with unmistakable lit sun-face & directional emitter (+x),
    // `beam` = incandescent flared solar prism, `dynasty` = bright shootable Royal Obelisk, `down` = shattered.
    obelisk: (action: string): MobBody => {
        if (action === "dynasty") {
            return {
                reach: 1.4,
                parts: [
                    // High-contrast lapis-and-gold stepped pedestal (pops cleanly on dark Boss hall floor!)
                    part(LAPIS_DARK, box(-0.98, -0.98, 1.96, 1.96, 0.16), { outline: GOLD, width: 0.95 }),
                    part(GOLD_BRIGHT, both((path, side) => {
                        path.roundRect(-0.96, side > 0 ? 0.72 : -0.96, 0.26, 0.24, 0.04);
                        path.roundRect(0.7, side > 0 ? 0.72 : -0.96, 0.26, 0.24, 0.04);
                    }), { outline: INK, width: 0.55 }),
                    // Four distinct royal pyramidion faces
                    part(SLATE_LIGHT, shape([[-0.76, -0.76], [0, 0], [-0.76, 0.76]]), { outline: INK, width: 0.85 }),
                    part(LAPIS, shape([[-0.76, -0.76], [0.76, -0.76], [0, 0]]), { outline: INK, width: 0.85 }),
                    part(LAPIS, shape([[-0.76, 0.76], [0.76, 0.76], [0, 0]]), { outline: INK, width: 0.85 }),
                    part(CRIMSON_BRIGHT, shape([[0.76, -0.76], [0.76, 0.76], [0, 0]]), { outline: INK, width: 0.85 }),
                    // Blazing target crystal apex (priority shootable target)
                    part(GOLD_BRIGHT, (path) => addPolygon(path, 0, 0, 4, 0, 0.46), { outline: CRIMSON_LINE, width: 0.82 }),
                    part(SOLAR_WHITE, (path) => addPolygon(path, 0, 0, 4, 0, 0.24), none),
                ],
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    if (!calm) ctx.rotate((now * 0.0022) % PI2);
                    paintParts(ctx, DYNASTY_PILLAR_RING, border, colors);
                    ctx.restore();
                },
            };
        }
        if (action === "down") {
            return {
                reach: 1.24,
                parts: [
                    part(STONE_DARK, box(-0.96, -0.96, 1.92, 1.92, 0.16), { outline: INK }),
                    part(SLATE, shape([[-0.78, -0.78], [0.06, 0], [-0.78, 0.78]]), { outline: INK, width: 0.85 }),
                    part(STONE_DARK, shape([[-0.78, -0.78], [0.78, -0.78], [0.06, 0]]), { outline: INK, width: 0.85 }),
                    part(STONE_DARK, shape([[-0.78, 0.78], [0.78, 0.78], [0.06, 0]]), { outline: INK, width: 0.85 }),
                    part(BRONZE_DIM, shape([[0.78, -0.78], [0.78, 0.78], [0.06, 0]]), { outline: INK, width: 0.85 }),
                    part(OBSIDIAN, (path) => addPolygon(path, 0.06, 0, 4, 0, 0.28), { outline: INK, width: 0.75 }),
                    part(INK, (path) => {
                        addLine(path, [[-0.68, -0.22], [0.06, 0], [0.64, 0.34]]);
                        addLine(path, [[0.06, 0], [0.42, -0.58]]);
                    }, { isLine: true, width: 0.85 }),
                ],
            };
        }
        const beam = action === "beam";
        // Normal (`""`) & Active Sunbeam (`beam`): clear lit sun-face (+x) vs dark shadow back (-x) + flared solar nozzle (+x)
        return {
            reach: beam ? 1.54 : 1.38,
            parts: [
                part(beam ? SOLAR : GOLD, discs([0, 0, beam ? 1.14 : 1.04]), { outline: beam ? SOLAR_LINE : INK, width: 0.9 }),
                // Rear emitter vent (-x) — flares bright when firing opposite Epic twin beam
                part(beam ? SOLAR : BRONZE, box(-1.18, -0.24, 0.28, 0.48, 0.06), { outline: INK, width: 0.75 }),
                ...(beam ? [
                    // Twin flared golden focusing prism wings flanking the +x emitter during active sweep
                    part(SOLAR_BRIGHT, both((path, side) => shape([
                        [0.7, side * 0.4], [1.22, side * 0.72], [1.34, side * 0.34], [0.96, side * 0.24],
                    ])(path)), { outline: SOLAR_LINE, width: 0.78 }),
                ] : []),
                // Prominent directional solar-focusing prism bezel pointing along +x (sweep direction!)
                part(beam ? SOLAR : GOLD, shape([[0.74, -0.42], [1.32, -0.22], [1.4, 0], [1.32, 0.22], [0.74, 0.42]]), { outline: INK, width: 0.92 }),
                part(beam ? SOLAR_WHITE : GOLD_HOT, shape([[0.84, -0.2], [1.24, -0.1], [1.28, 0], [1.24, 0.1], [0.84, 0.2]]), none),
                // Square carved temple stone pedestal
                part(beam ? STONE : STONE_DARK, box(-0.92, -0.92, 1.84, 1.84, 0.14), { outline: INK }),
                // 4-faceted pyramidion: back (-x) deep shadow slate, sides (±y) warm stone, front (+x) brilliantly lit sun-face!
                part(SLATE, shape([[-0.76, -0.76], [0.12, 0], [-0.76, 0.76]]), { outline: INK, width: 0.88 }),
                part(STONE, shape([[-0.76, -0.76], [0.76, -0.76], [0.12, 0]]), { outline: INK, width: 0.88 }),
                part(STONE, shape([[-0.76, 0.76], [0.76, 0.76], [0.12, 0]]), { outline: INK, width: 0.88 }),
                part(beam ? SOLAR_BRIGHT : GOLD_BRIGHT, shape([[0.76, -0.76], [0.76, 0.76], [0.12, 0]]), { outline: beam ? SOLAR_LINE : GOLD_LINE, width: 0.9 }),
                part(beam ? SOLAR_WHITE : GOLD_HOT, shape([[0.7, -0.52], [0.7, 0.52], [0.26, 0]]), none),
                part(beam ? SOLAR : GOLD, (path) => addPolygon(path, 0.12, 0, 4, 0, beam ? 0.46 : 0.36), { outline: beam ? SOLAR_LINE : INK, width: 0.8 }),
            ],
            overlay(ctx, border, now, colors, calm) {
                ctx.save();
                if (!calm) {
                    const s = beam ? 0.94 + 0.12 * Math.sin(now * 0.022) : 0.92 + 0.08 * Math.sin(now * 0.008);
                    ctx.translate(0.12, 0);
                    ctx.scale(s, s);
                    ctx.translate(-0.12, 0);
                }
                paintParts(ctx, beam ? OBELISK_BEAM_FLARE : OBELISK_GLINT, border, colors);
                ctx.restore();
            },
        };
    },

    // Elite Anubis-inspired Jackal Guard: royal indigo-slate armor + golden trim so silhouette pops on DARK AND LIGHT floors!
    // `vanish` = ghostly wind-cyan contour, `rest` = blades lowered back & unguarded, `down` = staggered.
    jackal: (action: string): MobBody => {
        if (action === "vanish") {
            return {
                reach: 1.54,
                parts: [
                    part(0x1f3f52, both((path, side) => shape([
                        [0.06, side * 0.34], [-0.94, side * 0.96], [-0.62, side * 0.42],
                    ])(path)), { outline: TEAL_BRIGHT, width: 0.88 }),
                    part(0x1f3f52, shape([
                        [1.24, 0], [0.44, -0.34], [0.14, -0.82], [-0.56, -0.66],
                        [-0.78, 0], [-0.56, 0.66], [0.14, 0.82], [0.44, 0.34],
                    ]), { outline: TEAL_BRIGHT, width: 0.98 }),
                    part(TEAL_BRIGHT, both((path, side) => shape([
                        [0.42, side * 0.16], [0.76, side * 0.22], [0.56, side * 0.36],
                    ])(path)), none),
                ],
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    if (!calm) ctx.translate(-0.1 * ((now * 0.003) % 1), 0);
                    paintParts(ctx, JACKAL_VANISH_WIND, border, colors);
                    ctx.restore();
                },
            };
        }
        const rest = action === "rest";
        const down = action === "down";
        const armor = down ? SLATE_LIGHT : JACKAL_ARMOR;
        const crest = down ? SLATE : JACKAL_CREST;
        const collar = down ? BRONZE_DIM : GOLD;
        return {
            reach: 1.58,
            parts: [
                // Twin sleek forward-swept Egyptian khopesh scimitar blades (lowered behind shoulders in `rest`/`down`)
                ...(rest || down ? [
                    part(down ? SLATE : TEAL_DARK, both((path, side) => shape([
                        [-0.14, side * 0.72], [-0.74, side * 1.16], [-1.32, side * 0.88],
                        [-1.08, side * 0.72], [-0.68, side * 0.9], [-0.28, side * 0.56],
                    ])(path)), { outline: INK, width: 0.85 }),
                    part(collar, both((path, side) => discs([-0.16, side * 0.72, 0.15])(path)), { outline: INK, width: 0.6 }),
                ] : [
                    part(TEAL_BRIGHT, both((path, side) => {
                        path.moveTo(0.16, side * 0.72);
                        path.quadraticCurveTo(0.86, side * 0.96, 1.5, side * 0.32);
                        path.lineTo(1.24, side * 0.28);
                        path.quadraticCurveTo(0.76, side * 0.68, 0.24, side * 0.52);
                        path.closePath();
                    }), { outline: TEAL_LINE, width: 0.88 }),
                    part(GOLD, both((path, side) => shape([
                        [0.02, side * 0.58], [0.34, side * 0.72], [0.24, side * 0.88], [-0.08, side * 0.72],
                    ])(path)), { outline: INK, width: 0.72 }),
                ]),
                // Broad royal indigo-slate armored shoulders + bright gold/turquoise pectoral collar
                part(armor, (path) => path.ellipse(-0.18, 0, 0.68, 0.88, 0, 0, PI2), { outline: INK }),
                part(crest, (path) => path.ellipse(-0.22, 0, 0.52, 0.72, 0, 0, PI2), none),
                part(collar, (path) => {
                    path.arc(-0.08, 0, 0.74, -1.32, 1.32);
                    path.arc(-0.08, 0, 0.44, 1.32, -1.32, true);
                    path.closePath();
                }, { outline: INK, width: 0.78 }),
                part(down ? SLATE : TEAL, (path) => {
                    path.arc(-0.08, 0, 0.63, -1.0, 1.0);
                    path.arc(-0.08, 0, 0.51, 1.0, -1.0, true);
                    path.closePath();
                }, none),
                // Tall swept-back pointed Jackal ears with vivid gold inner stripes (pops on dark & light!)
                part(armor, both((path, side) => shape([
                    [0.14, side * 0.28], [rest ? -0.98 : -0.84, side * (rest ? 0.96 : 0.88)],
                    [-0.46, side * 0.34],
                ])(path)), { outline: INK, width: 0.92 }),
                part(down ? BRONZE_DIM : GOLD_BRIGHT, both((path, side) => shape([
                    [-0.02, side * 0.34], [rest ? -0.74 : -0.64, side * (rest ? 0.78 : 0.72)],
                    [-0.36, side * 0.38],
                ])(path)), none),
                // Sharp tapered Jackal head & snout (+x) with lighter crest ridge for dark-ground contrast
                part(armor, shape([
                    [1.26, 0], [0.68, -0.25], [0.22, -0.46], [-0.26, -0.34],
                    [-0.26, 0.34], [0.22, 0.46], [0.68, 0.25],
                ]), { outline: INK }),
                part(crest, shape([[1.1, 0], [0.46, -0.18], [-0.14, -0.18], [-0.14, 0.18], [0.46, 0.18]]), none),
                part(down ? BRONZE_DIM : GOLD_BRIGHT, shape([[0.78, -0.13], [0.96, 0], [0.78, 0.13], [0.56, 0]]), none),
                ...(down ? [
                    part(GOLD_BRIGHT, (path) => {
                        for (const sy of [-0.22, 0.22]) {
                            addLine(path, [[0.2, sy - 0.08], [0.38, sy + 0.08]]);
                            addLine(path, [[0.38, sy - 0.08], [0.2, sy + 0.08]]);
                        }
                    }, { isLine: true, width: 0.65 }),
                ] : rest ? [
                    part(GOLD, both((path, side) => addLine(path, [[0.24, side * 0.2], [0.46, side * 0.26]])), { isLine: true, width: 0.72 }),
                ] : [
                    part(TEAL_BRIGHT, both((path, side) => shape([
                        [0.2, side * 0.16], [0.56, side * 0.2], [0.38, side * 0.36], [0.16, side * 0.28],
                    ])(path)), none),
                    part(WHITE, discs([0.36, -0.23, 0.055], [0.36, 0.23, 0.055]), none),
                ]),
            ],
            ...(rest || down ? {} : {
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    if (!calm) ctx.translate(0.05 * Math.sin(now * 0.015), 0);
                    paintParts(ctx, JACKAL_BLADE_GLINT, border, colors);
                    ctx.restore();
                },
            }),
        };
    },

    // Upright Egyptian hourglass (`isUpright: true`): caps sit neatly inside `r = 1.24` so the `r = 1.3` countdown ring never clips them!
    sandglass: (action: string): MobBody => {
        const slow = action === "slow";
        const down = action === "down";
        const frame = down ? BRONZE_DIM : GOLD;
        const cap = down ? SLATE : LAPIS;
        return {
            reach: slow ? 1.46 : 1.22,
            isUpright: true,
            parts: [
                ...(slow ? [
                    part(TEAL_DARK, (path) => {
                        path.moveTo(1.28, 0);
                        path.arc(0, 0, 1.28, 0, PI2);
                    }, { isLine: true, width: 1.35 }),
                    part(TEAL_BRIGHT, around(12, 0, (path, a) => addLine(path, [at(a, 1.15), at(a, 1.32)])), { isLine: true, width: 0.55 }),
                ] : []),
                part(frame, both((path, side) => path.roundRect(side > 0 ? 0.56 : -0.72, -0.82, 0.16, 1.64, 0.05)), { outline: INK, width: 0.85 }),
                part(down ? ASH : slow ? GLASS_SLOW : GLASS, (path) => {
                    path.moveTo(-0.56, -0.78);
                    path.lineTo(0.56, -0.78);
                    path.bezierCurveTo(0.56, -0.32, 0.13, -0.13, 0.13, 0);
                    path.bezierCurveTo(0.13, 0.13, 0.56, 0.32, 0.56, 0.78);
                    path.lineTo(-0.56, 0.78);
                    path.bezierCurveTo(-0.56, 0.32, -0.13, 0.13, -0.13, 0);
                    path.bezierCurveTo(-0.13, -0.13, -0.56, -0.32, -0.56, -0.78);
                    path.closePath();
                }, { outline: slow ? TEAL_LINE : INK, width: 0.92 }),
                ...(down ? [
                    part(STONE_DARK, shape([[-0.5, 0.74], [0.5, 0.74], [0.42, 0.5], [-0.42, 0.54]]), none),
                    part(INK, (path) => {
                        addLine(path, [[-0.44, -0.54], [0.06, -0.24], [0.36, -0.46]]);
                        addLine(path, [[-0.34, 0.3], [0.12, 0.48], [0.42, 0.22]]);
                    }, { isLine: true, width: 0.72 }),
                ] : slow ? [
                    part(GOLD_BRIGHT, shape([[-0.35, -0.42], [0.35, -0.42], [0, -0.02]]), none),
                    part(GOLD_BRIGHT, (path) => addLine(path, [[0, -0.02], [0, 0.5]]), { isLine: true, width: 0.55 }),
                    part(GOLD, shape([[-0.5, 0.74], [0.5, 0.74], [0, 0.3]]), none),
                ] : [
                    part(GOLD, shape([[-0.48, -0.68], [0.48, -0.68], [0.4, -0.36], [0, -0.06], [-0.4, -0.36]]), none),
                    part(GOLD_BRIGHT, shape([[-0.4, -0.62], [0.4, -0.62], [0, -0.2]]), none),
                    part(GOLD, shape([[-0.44, 0.74], [0.44, 0.74], [0, 0.48]]), none),
                ]),
                part(WHITE, (path) => {
                    addLine(path, [[-0.36, -0.62], [-0.25, -0.34]]);
                    addLine(path, [[-0.29, 0.35], [-0.38, 0.62]]);
                }, { isLine: true, width: 0.48 }),
                part(slow ? TEAL_BRIGHT : frame, box(-0.22, -0.09, 0.44, 0.18, 0.06), { outline: INK, width: 0.7 }),
                part(cap, both((path, side) => path.roundRect(-0.78, side > 0 ? 0.74 : -0.98, 1.56, 0.24, 0.07)), { outline: INK, width: 0.95 }),
                part(frame, both((path, side) => path.roundRect(-0.64, side > 0 ? 0.78 : -0.93, 1.28, 0.15, 0.05)), none),
                part(slow ? TEAL_BRIGHT : GOLD_HOT, discs([0, -0.86, 0.09], [0, 0.86, 0.09]), { outline: INK, width: 0.5 }),
            ],
        };
    },

    // Boss Pharaoh: monumental Royal Nemes Solar Sovereign with 5 unmistakably distinct action silhouettes.
    pharaoh: (action: string): MobBody => {
        if (action === "wheel") {
            return {
                reach: 1.66,
                parts: pharaohBase({
                    wingSpan: 1.2, wingBack: -0.74, pylonReach: 1.56, showPylons: true,
                    nemesA: GOLD_BRIGHT, nemesB: LAPIS, rim: INK,
                    bodyFill: OBSIDIAN, pylonTip: SOLAR, pylonCore: SOLAR_WHITE,
                    eyeColor: SOLAR_WHITE, coreOut: SOLAR, coreMid: SOLAR_BRIGHT, dim: false,
                }),
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    if (!calm) ctx.rotate((now * 0.0036) % PI2);
                    paintParts(ctx, PHARAOH_WHEEL_HALO, border, colors);
                    ctx.restore();
                },
            };
        }
        if (action === "blackout") {
            return {
                reach: 1.56,
                parts: [
                    ...pharaohBase({
                        wingSpan: 1.22, wingBack: -0.74, pylonReach: 1.36, showPylons: true,
                        nemesA: 0x1d2547, nemesB: 0x120f1e, rim: GOLD_BRIGHT,
                        bodyFill: 0x141021, pylonTip: CRIMSON, pylonCore: GOLD_BRIGHT,
                        eyeColor: CRIMSON_BRIGHT, coreOut: GOLD_BRIGHT, coreMid: 0x110d1a, dim: false,
                    }),
                    part(TEAL_BRIGHT, both((path, side) => addLine(path, [[0.58, side * 0.44], [0.32, side * 1.18], [-0.72, side * 1.06]])), { isLine: true, width: 0.55 }),
                ],
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    ctx.translate(0.06, 0);
                    if (!calm) ctx.rotate((-now * 0.0024) % PI2);
                    paintParts(ctx, PHARAOH_ECLIPSE_CORONA, border, colors);
                    ctx.restore();
                },
            };
        }
        if (action === "dynasty") {
            return {
                reach: 1.66,
                parts: [
                    // Twin raised imperial turquoise-gold wing-blades framing the wide Nemes
                    part(TEAL_BRIGHT, both((path, side) => shape([
                        [0.42, side * 1.02], [1.14, side * 0.94], [1.44, side * 0.52], [0.84, side * 0.64],
                    ])(path)), { outline: INK, width: 0.8 }),
                    ...pharaohBase({
                        wingSpan: 1.34, wingBack: -0.84, pylonReach: 1.52, showPylons: true,
                        nemesA: GOLD_BRIGHT, nemesB: TEAL, rim: INK,
                        bodyFill: LAPIS_DARK, pylonTip: CRIMSON_BRIGHT, pylonCore: SOLAR_WHITE,
                        eyeColor: TEAL_BRIGHT, coreOut: CRIMSON, coreMid: SOLAR_BRIGHT, dim: false,
                    }),
                ],
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    if (!calm) ctx.rotate((now * 0.002) % PI2);
                    paintParts(ctx, PHARAOH_DYNASTY_CROWN, border, colors);
                    ctx.restore();
                },
            };
        }
        if (action === "rest") {
            return {
                reach: 1.46,
                parts: [
                    ...pharaohBase({
                        wingSpan: 1.06, wingBack: -0.62, pylonReach: 1.1, showPylons: false,
                        nemesA: 0x7a6c54, nemesB: 0x3b4863, rim: INK,
                        bodyFill: SLATE, pylonTip: SLATE_LIGHT, pylonCore: SLATE_LIGHT,
                        eyeColor: STONE_DARK, coreOut: SLATE, coreMid: OBSIDIAN, dim: true,
                    }),
                    part(STONE_LINE, (path) => {
                        addLine(path, [[-0.24, -0.16], [0.06, 0], [0.34, -0.18]]);
                        addLine(path, [[0.06, 0], [0.22, 0.3]]);
                        addLine(path, [[0.06, 0], [-0.14, 0.28]]);
                    }, { isLine: true, width: 0.72 }),
                    part(BRONZE_DIM, discs([0.06, 0, 0.14]), none),
                ],
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    if (!calm) {
                        const puff = 0.94 + 0.08 * Math.sin(now * 0.008);
                        ctx.scale(puff, puff);
                    }
                    paintParts(ctx, PHARAOH_REST_DUST, border, colors);
                    ctx.restore();
                },
            };
        }
        // Normal Sovereign (`""`): stately Royal Nemes & Crown (pylons retracted so `wheel` pops dramatically!)
        return {
            reach: 1.48,
            parts: pharaohBase({
                wingSpan: 1.24, wingBack: -0.74, pylonReach: 1.1, showPylons: false,
                nemesA: GOLD, nemesB: LAPIS, rim: INK,
                bodyFill: OBSIDIAN, pylonTip: BRONZE, pylonCore: GOLD_BRIGHT,
                eyeColor: TEAL_BRIGHT, coreOut: SOLAR, coreMid: GOLD, dim: false,
            }),
            overlay(ctx, border, now, colors, calm) {
                ctx.save();
                if (!calm) {
                    const s = 0.94 + 0.07 * Math.sin(now * 0.007);
                    ctx.translate(0.06, 0);
                    ctx.scale(s, s);
                    ctx.translate(-0.06, 0);
                }
                paintParts(ctx, PHARAOH_CORE_IDLE, border, colors);
                ctx.restore();
            },
        };
    },
};

export const PYRAMID_LOOKS = {
    scarab: ["dormant", "shell", "down"],
    mummy: ["undying", "down"],
    sarcophagus: ["open", "slide", "down"],
    obelisk: ["beam", "dynasty", "down"],
    jackal: ["vanish", "rest", "down"],
    sandglass: ["slow", "down"],
    pharaoh: ["wheel", "blackout", "dynasty", "rest"],
} as const satisfies Record<keyof typeof PYRAMID, readonly string[]>;

/** Pyramid mob projectiles (`mob:shell:<r>:bandage` and `mob:shell:<r>:sundisk`, registered in `mobRounds.ts`). */
export const PYRAMID_ROUNDS = {
    // Mummy Epic & Super trailing ivory-linen bandage bolt (slows target)
    bandage: (): MobBody => ({
        reach: 1.76,
        parts: [
            part(LINEN, shape([
                [-0.36, -0.34], [-1.36, -0.66], [-1.68, -0.44], [-1.18, -0.22], [-0.46, -0.1],
            ]), { outline: LINEN_LINE, width: 0.78 }),
            part(LINEN, shape([
                [-0.36, 0.34], [-1.42, 0.6], [-1.64, 0.34], [-1.16, 0.16], [-0.46, 0.08],
            ]), { outline: LINEN_LINE, width: 0.78 }),
            part(WHITE, (path) => {
                addLine(path, [[-0.58, -0.32], [-1.38, -0.48]]);
                addLine(path, [[-0.58, 0.3], [-1.36, 0.42]]);
            }, { isLine: true, width: 0.42 }),
            part(LINEN, (path) => path.roundRect(-0.56, -0.62, 1.54, 1.24, [0.28, 0.62, 0.62, 0.28]), { outline: INK }),
            part(LINEN_LINE, (path) => {
                addLine(path, [[-0.24, -0.58], [0.16, 0.58]]);
                addLine(path, [[0.14, -0.58], [-0.22, 0.58]]);
            }, { isLine: true, width: 0.68 }),
            part(TEAL, shape([[0.94, 0], [0.54, -0.34], [0.36, 0], [0.54, 0.34]]), { outline: GOLD_LINE, width: 0.65 }),
            part(GOLD_BRIGHT, discs([0.58, 0, 0.12]), none),
        ],
    }),

    // Pharaoh 3-shot fan & Royal Obelisk blazing golden winged sun-disk
    sundisk: (): MobBody => ({
        reach: 1.58,
        parts: [
            part(SOLAR, both((path, side) => shape([
                [0.44, side * 0.44], [-0.46, side * 1.32], [-1.22, side * 1.04],
                [-0.74, side * 0.58], [-1.18, side * 0.32], [-0.36, side * 0.22],
            ])(path)), { outline: SOLAR_LINE, width: 0.85 }),
            part(SOLAR, discs([0.16, 0, 0.84]), { outline: SOLAR_LINE, width: 0.98 }),
            part(SOLAR_BRIGHT, (path) => addPolygon(path, 0.16, 0, 12, 0, (i) => (i % 2 ? 0.56 : 0.74)), none),
            part(SOLAR_WHITE, discs([0.2, 0, 0.34]), none),
        ],
    }),
} satisfies Record<string, () => MobBody>;

export const isPyramidMob = (kind: string): kind is keyof typeof PYRAMID =>
    Object.prototype.hasOwnProperty.call(PYRAMID, kind);

const liveStates = new Map<number, { tag: string; at: number }>();

/**
 * Live zero-allocation state overlay for Pyramid mobs with visible countdowns:
 * - `sandglass:slow`: drains upper golden sand into lower bulb + shrinks remaining-time ring (75 ticks = 3000ms).
 * - `mummy:undying`: shrinks fragmenting spectral collapse ring over `undyingTicks[rarity] * 40` ms.
 * Pass `overrideFrac` in `[0, 1]` for deterministic static previews.
 */
export function drawPyramidMobState(
    ctx: CanvasRenderingContext2D,
    entityKey: number,
    kind: string,
    action: string,
    rarity: number,
    border: number,
    now: number,
    calm: boolean,
    overrideFrac?: number
): void {
    const activeSand = kind === "sandglass" && action === "slow";
    const activeUndying = kind === "mummy" && action === "undying";
    if (!activeSand && !activeUndying) {
        if (kind === "sandglass" || kind === "mummy") liveStates.delete(entityKey);
        return;
    }

    let frac: number;
    if (overrideFrac !== undefined) {
        frac = clamp01(overrideFrac);
    } else {
        const keyTag = `${kind}:${action}`;
        let entry = liveStates.get(entityKey);
        if (!entry || entry.tag !== keyTag) {
            if (liveStates.size >= 128) liveStates.delete(liveStates.keys().next().value!);
            entry = { tag: keyTag, at: now };
            liveStates.set(entityKey, entry);
        }
        const durationMs = activeSand
            ? PYRAMID_MOVES.sandglass.lasts * 40
            : (PYRAMID_MOVES.mummy.undyingTicks[rarity] ?? 90) * 40;
        frac = clamp01((now - entry.at) / Math.max(1, durationMs));
    }

    const rem = 1 - frac;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (activeSand) {
        // 1. Repaint inner glass bulbs cleanly so live upper/lower sand levels reflect exact remaining time
        ctx.beginPath();
        ctx.moveTo(-0.5, -0.72);
        ctx.lineTo(0.5, -0.72);
        ctx.bezierCurveTo(0.5, -0.32, 0.1, -0.13, 0.1, 0);
        ctx.bezierCurveTo(0.1, 0.13, 0.5, 0.32, 0.5, 0.72);
        ctx.lineTo(-0.5, 0.72);
        ctx.bezierCurveTo(-0.5, 0.32, -0.1, 0.13, -0.1, 0);
        ctx.bezierCurveTo(-0.1, -0.13, -0.5, -0.32, -0.5, -0.72);
        ctx.closePath();
        ctx.fillStyle = "#bef5ff";
        ctx.fill();

        const urgent = frac >= 0.8;
        if (rem > 0.02) {
            const topY = -0.05 - 0.63 * Math.sqrt(rem);
            const halfW = 0.07 + 0.4 * Math.sqrt(rem);
            ctx.beginPath();
            ctx.moveTo(-halfW, topY);
            ctx.lineTo(halfW, topY);
            ctx.lineTo(0, -0.03);
            ctx.closePath();
            ctx.fillStyle = urgent ? "#ff6b52" : "#ffe055";
            ctx.fill();
        }
        if (rem > 0.03) {
            ctx.beginPath();
            ctx.moveTo(0, -0.04);
            ctx.lineTo(0, 0.7 - 0.45 * frac);
            ctx.strokeStyle = urgent ? "#ffb85c" : "#ffe67a";
            ctx.lineWidth = Math.max(0.055, border * 0.42);
            ctx.stroke();
        }
        if (frac > 0.02) {
            const moundH = 0.53 * Math.sqrt(frac);
            const moundW = 0.15 + 0.34 * Math.sqrt(frac);
            ctx.beginPath();
            ctx.moveTo(-moundW, 0.71);
            ctx.lineTo(moundW, 0.71);
            ctx.lineTo(0, 0.71 - moundH);
            ctx.closePath();
            ctx.fillStyle = "#f2bf38";
            ctx.fill();
        }
        // Preserve crisp flat glass sheen on top of live sand
        ctx.beginPath();
        ctx.moveTo(-0.36, -0.62); ctx.lineTo(-0.25, -0.34);
        ctx.moveTo(-0.29, 0.35); ctx.lineTo(-0.38, 0.62);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = Math.max(0.04, border * 0.42);
        ctx.stroke();

        // Re-draw waist collar on top of stream
        ctx.beginPath();
        ctx.roundRect(-0.22, -0.09, 0.44, 0.18, 0.06);
        ctx.fillStyle = urgent ? "#ff595e" : "#7df5e8";
        ctx.fill();
        ctx.strokeStyle = "#1e1814";
        ctx.lineWidth = border * 0.65;
        ctx.stroke();

        // 2. Crisp remaining-time countdown arc cleanly clearing the caps (`r = 1.28`)
        const arcW = Math.max(0.11, border * 0.92);
        const start = -PI / 2;
        if (rem > 0.01) {
            ctx.beginPath();
            ctx.arc(0, 0, 1.28, start, start + rem * PI2);
            ctx.strokeStyle = "#102830";
            ctx.lineWidth = arcW + 0.07;
            ctx.stroke();
            ctx.strokeStyle = urgent ? "#ff4f58" : "#ffe055";
            ctx.lineWidth = arcW;
            ctx.stroke();
        }
    } else if (activeUndying) {
        // Crumbling spectral collapse countdown ring cleanly framing wheels & body (`r = 1.24`)
        const urgent = frac >= 0.65;
        const arcW = Math.max(0.11, border * 0.95);
        const start = -PI / 2;
        ctx.beginPath();
        ctx.arc(0, 0, 1.24, 0, PI2);
        ctx.strokeStyle = "rgba(24, 18, 22, 0.62)";
        ctx.lineWidth = arcW + 0.06;
        ctx.setLineDash([0.28, 0.18]);
        ctx.stroke();
        ctx.setLineDash([]);

        if (rem > 0.01) {
            const end = start + rem * PI2;
            ctx.beginPath();
            ctx.arc(0, 0, 1.24, start, end);
            ctx.strokeStyle = urgent ? "#691620" : "#125c47";
            ctx.lineWidth = arcW + 0.07;
            ctx.stroke();
            ctx.strokeStyle = urgent ? "#ff5447" : "#6effc8";
            ctx.lineWidth = arcW;
            ctx.stroke();
            const pulse = calm ? 1 : 0.9 + 0.16 * Math.sin(now * 0.025);
            ctx.beginPath();
            ctx.arc(1.24 * Math.cos(end), 1.24 * Math.sin(end), arcW * 0.65 * pulse, 0, PI2);
            ctx.fillStyle = urgent ? "#fff0cc" : "#e8fff6";
            ctx.fill();
            ctx.strokeStyle = urgent ? "#691620" : "#125c47";
            ctx.lineWidth = 0.045;
            ctx.stroke();
        }
    }

    ctx.restore();
}
