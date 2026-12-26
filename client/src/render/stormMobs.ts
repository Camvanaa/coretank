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

// Stormheights palette: solid flat fills + darker strokes, zero gradients or glow.
const COPPER = 0xd68438;
const COPPER_LIGHT = 0xeaa24d;
const COPPER_DARK = 0x733f14;
const COPPER_DIM = 0x8f6236;
const BRASS = 0xf0be4a;
const GOLD = 0xffe055;
const GOLD_PALE = 0xfff5b8;
const GOLD_LINE = 0x8a5d14;
const SLATE = 0x56687c;
const SLATE_LIGHT = 0x72869c;
const SLATE_DARK = 0x344152;
const SLATE_INK = 0x262f3b;
const STEEL = 0x9aa8b8;
const STEEL_PALE = 0xd7e3ee;
const STEEL_LINE = 0x475566;
const CYAN = 0x55d0ff;
const CYAN_PALE = 0x9ef0ff;
const CYAN_LINE = 0x246e91;
const DRUM_HEAD = 0xe3edf6;
const RED = 0xf14e54;
const RED_LINE = 0x802024;
const ORANGE = 0xff9636;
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

// Pre-allocated animated sub-parts (zero per-frame Path2D allocations).
const RODDER_SPARKS: readonly BodyPart[] = [
    part(GOLD, (path) => {
        for (const a of [-PI * 0.78, -PI * 0.5, -PI * 0.22]) {
            addLine(path, [at(a, 0.34, 0, -1.2), at(a, 0.5, 0, -1.2)]);
        }
    }, { isLine: true, width: 0.72 }),
];

const WINDVANE_ROTOR: readonly BodyPart[] = [
    part(STEEL_PALE, around(3, 0, (path, a) =>
        along(path, a, [[0.18, -0.15], [1.26, -0.34], [1.34, 0.08], [1.14, 0.27], [0.18, 0.14]])
    ), { outline: STEEL_LINE, width: 0.9 }),
    part(0xb9cadb, around(3, 0, (path, a) =>
        along(path, a, [[0.42, 0.05], [1.24, 0.06], [1.12, 0.2], [0.42, 0.12]])
    ), none),
    part(SLATE_DARK, discs([0, 0, 0.38]), { outline: SLATE_INK }),
    part(BRASS, discs([0, 0, 0.19]), { outline: GOLD_LINE, width: 0.7 }),
];

const CAPACITOR_ARCS: readonly BodyPart[] = [
    part(CYAN, (path) => {
        for (const base of [0, PI]) {
            path.moveTo(...at(base - 0.58, 1.16));
            path.arc(0, 0, 1.16, base - 0.58, base + 0.58);
        }
    }, { isLine: true, width: 0.85 }),
];

const RAIL_PULSE: readonly BodyPart[] = [
    part(CYAN_PALE, box(-0.14, -0.09, 0.28, 0.18, 0.06), { outline: CYAN_LINE, width: 0.45 }),
];

const SPARKMOTH_WINGS: readonly BodyPart[] = [
    part(COPPER, both((path, side) => shape([
        [0.42, side * 0.2], [-0.14, side * 1.24], [-0.94, side * 1.06], [-0.46, side * 0.44], [-0.76, side * 0.18],
    ])(path)), { outline: COPPER_DARK, width: 0.9 }),
    part(BRASS, both((path, side) => shape([
        [0.24, side * 0.3], [-0.14, side * 1.02], [-0.46, side * 0.88], [-0.16, side * 0.34],
    ])(path)), none),
];

const SPARKMOTH_BODY: readonly BodyPart[] = [
    part(COPPER_LIGHT, shape([[1.24, 0], [0.24, 0.42], [-0.76, 0.28], [-0.42, 0], [-0.76, -0.28], [0.24, -0.42]]), { outline: COPPER_DARK }),
    part(CYAN, discs([0.1, 0, 0.28]), { outline: CYAN_LINE, width: 0.7 }),
    part(WHITE, discs([0.16, 0, 0.11]), none),
];

const DRUM_HEAD_PARTS: readonly BodyPart[] = [
    part(DRUM_HEAD, discs([0, 0, 0.72]), { outline: COPPER_DARK, width: 0.85 }),
    part(CYAN, (path) => {
        path.moveTo(0.49, 0);
        path.arc(0, 0, 0.49, 0, PI2);
    }, { isLine: true, width: 0.55 }),
    part(SLATE_DARK, discs([0, 0, 0.28]), { outline: SLATE_INK, width: 0.8 }),
    part(WHITE, discs([0, 0, 0.1]), none),
];

const JAMMER_SCANNER: readonly BodyPart[] = [
    part(RED, (path) => {
        addLine(path, [[-0.58, 0], [-0.34, 0]]);
        addLine(path, [[0.34, 0], [0.58, 0]]);
    }, { isLine: true, width: 0.7 }),
];

const HERALD_WAVES: readonly BodyPart[] = [
    part(GOLD, (path) => {
        for (const base of [-PI / 2, PI / 2]) {
            path.moveTo(...at(base - 0.55, 1.24));
            path.arc(0, 0, 1.24, base - 0.55, base + 0.55);
        }
    }, { isLine: true, width: 0.95 }),
];

const HERALD_BROADCAST_WAVES: readonly BodyPart[] = [
    part(GOLD_PALE, (path) => {
        for (const base of [-PI / 2, PI / 2]) {
            path.moveTo(...at(base - 0.72, 1.26));
            path.arc(0, 0, 1.26, base - 0.72, base + 0.72);
            path.moveTo(...at(base - 0.48, 1.4));
            path.arc(0, 0, 1.4, base - 0.48, base + 0.48);
        }
    }, { isLine: true, width: 0.9 }),
];

const STORM_DIZZY_STARS: readonly BodyPart[] = [
    part(0xffe869, around(3, 0, (path, a) => {
        addPolygon(path, 0.62 * Math.cos(a), 0.62 * Math.sin(a), 10, -PI / 2, (c) => (c % 2 ? 0.1 : 0.23));
    }), { outline: 0xa8862a, width: 0.7 }),
];

function permanentRelay(accent: number, accentLine: number, glyph: BodyPart): MobBody {
    return {
        reach: 1.2,
        isUpright: true,
        parts: [
            part(BRASS, around(4, PI / 4, (path, a) =>
                along(path, a, [[0.76, -0.22], [1.14, -0.14], [1.14, 0.14], [0.76, 0.22]])
            ), { outline: GOLD_LINE, width: 0.8 }),
            part(SLATE, (path) => addPolygon(path, 0, 0, 8, PI / 8, 1.02), { outline: SLATE_INK }),
            part(accent, (path) => addPolygon(path, 0, 0, 8, PI / 8, 0.78), { outline: accentLine, width: 0.7 }),
            part(SLATE_DARK, (path) => addPolygon(path, 0, 0, 8, PI / 8, 0.62), none),
            glyph,
        ],
    };
}

/** Seven Stormheights mobs, Herald Boss, and permanent/temporary relays. */
export const STORM = {
    // Upright copper lightning-rod tower with tripod anchors, stepped dome, insulator rings, and golden tip orb.
    rodder: (): MobBody => ({
        reach: 1.42,
        isUpright: true,
        parts: [
            part(SLATE_DARK, (path) => {
                for (const a of [PI * 0.2, PI * 0.8, -PI * 0.5]) {
                    along(path, a, [[0.55, -0.2], [1.06, -0.13], [1.06, 0.13], [0.55, 0.2]]);
                }
            }, { outline: SLATE_INK }),
            part(COPPER, discs([0, 0.08, 0.84]), { outline: COPPER_DARK }),
            part(COPPER_LIGHT, discs([0, 0.04, 0.54]), { outline: COPPER_DARK, width: 0.8 }),
            part(BRASS, shape([[-0.24, 0.06], [-0.08, -1.14], [0.08, -1.14], [0.24, 0.06]]), { outline: COPPER_DARK }),
            part(SLATE_DARK, (path) => {
                path.roundRect(-0.27, -0.36, 0.54, 0.14, 0.05);
                path.roundRect(-0.21, -0.68, 0.42, 0.13, 0.05);
            }, { outline: SLATE_INK, width: 0.65 }),
            part(GOLD, discs([0, -1.2, 0.25]), { outline: GOLD_LINE, width: 0.85 }),
            part(GOLD_PALE, discs([-0.06, -1.26, 0.08]), none),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            if (!calm) {
                const s = 0.94 + 0.08 * Math.sin(now * 0.008);
                ctx.translate(0, -1.2);
                ctx.scale(s, s);
                ctx.translate(0, 1.2);
            }
            paintParts(ctx, RODDER_SPARKS, border, colors);
            ctx.restore();
        },
    }),

    // Three-blade turbine pinwheel over a compact directional wind-vane frame.
    windvane: (): MobBody => ({
        reach: 1.38,
        parts: [
            part(SLATE, shape([[-0.18, -0.2], [-1.08, -0.36], [-0.94, 0], [-1.08, 0.36], [-0.18, 0.2]]), { outline: SLATE_INK, width: 0.85 }),
            part(STEEL, shape([[0.22, -0.18], [0.92, 0], [0.22, 0.18]]), { outline: SLATE_INK, width: 0.8 }),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            ctx.rotate(calm ? 0.35 : (now * 0.0036) % PI2);
            paintParts(ctx, WINDVANE_ROTOR, border, colors);
            ctx.restore();
        },
    }),

    // Heavy slate rounded-square capacitor with twin copper terminal lugs and bright electric cell (`down` when staggered).
    capacitor: (action: string): MobBody => {
        const down = action === "down";
        return {
            reach: 1.26,
            parts: [
                part(down ? COPPER_DIM : COPPER, both((path, side) => path.roundRect(-0.38, side > 0 ? 0.72 : -1.14, 0.76, 0.42, 0.12)), { outline: COPPER_DARK }),
                part(SLATE, box(-0.92, -0.86, 1.84, 1.72, 0.28), { outline: SLATE_INK }),
                part(SLATE_LIGHT, box(-0.76, -0.7, 1.52, 1.4, 0.2), { outline: SLATE_DARK, width: 0.7 }),
                part(SLATE_DARK, box(-0.56, -0.52, 1.12, 1.04, 0.14), none),
                ...(down ? [
                    part(0x283242, box(-0.44, -0.4, 0.88, 0.8, 0.1), none),
                    part(COPPER_DIM, (path) => {
                        addLine(path, [[-0.4, -0.18], [-0.08, 0.06], [0.16, -0.14], [0.4, 0.16]]);
                        addLine(path, [[-0.08, 0.06], [-0.22, 0.36]]);
                    }, { isLine: true, width: 0.7 }),
                ] : [
                    part(CYAN, box(-0.44, -0.4, 0.88, 0.8, 0.1), { outline: CYAN_LINE, width: 0.65 }),
                    part(GOLD_PALE, box(-0.24, -0.22, 0.48, 0.44, 0.07), none),
                ]),
            ],
            ...(down ? {} : {
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    const s = calm ? 1 : 0.97 + 0.04 * Math.sin(now * 0.007);
                    ctx.scale(s, s);
                    paintParts(ctx, CAPACITOR_ARCS, border, colors);
                    ctx.restore();
                },
            }),
        };
    },

    // Elite armored rail carriage with rear runner tracks, amber breech core, and twin electromagnetic front rails.
    railgunner: (): MobBody => ({
        reach: 1.48,
        parts: [
            part(SLATE_DARK, both((path, side) => path.roundRect(-1.34, side > 0 ? 0.68 : -0.9, 1.9, 0.22, 0.07)), { outline: SLATE_INK, width: 0.85 }),
            part(STEEL_PALE, both((path, side) => path.roundRect(0.42, side > 0 ? 0.15 : -0.45, 1.0, 0.3, 0.06)), { outline: STEEL_LINE, width: 0.85 }),
            part(CYAN, both((path, side) => path.rect(0.5, side > 0 ? 0.15 : -0.25, 0.86, 0.1)), none),
            part(SLATE, shape([[-0.98, -0.68], [0.42, -0.68], [0.68, -0.44], [0.68, 0.44], [0.42, 0.68], [-0.98, 0.68]]), { outline: SLATE_INK }),
            part(SLATE_LIGHT, box(-0.82, -0.5, 1.18, 1.0, 0.1), { outline: SLATE_DARK, width: 0.7 }),
            part(COPPER_LIGHT, box(-0.62, -0.32, 0.62, 0.64, 0.1), { outline: COPPER_DARK, width: 0.8 }),
            part(GOLD, box(-0.46, -0.18, 0.3, 0.36, 0.05), none),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            const x = calm ? 0.94 : 0.64 + ((now * 0.0009) % 1) * 0.64;
            ctx.translate(x, 0);
            paintParts(ctx, RAIL_PULSE, border, colors);
            ctx.restore();
        },
    }),

    // Swarm copper-orange moth with angular swept wings, forked tail, and cyan spark core.
    sparkmoth: (): MobBody => ({
        reach: 1.38,
        parts: [],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            const flap = calm ? 1 : 0.88 + 0.14 * Math.sin(now * 0.022);
            ctx.scale(1, flap);
            paintParts(ctx, SPARKMOTH_WINGS, border, colors);
            ctx.restore();
            paintParts(ctx, SPARKMOTH_BODY, border, colors);
        },
    }),

    // Heavy bronze-rimmed storm war drum with tension lugs, resonant pale drumhead, and dark resonator center.
    thunderdrum: (): MobBody => ({
        reach: 1.24,
        parts: [
            part(BRASS, around(8, PI / 8, (path, a) =>
                along(path, a, [[0.86, -0.14], [1.14, -0.1], [1.14, 0.1], [0.86, 0.14]])
            ), { outline: COPPER_DARK, width: 0.75 }),
            part(COPPER, discs([0, 0, 1.0]), { outline: COPPER_DARK }),
            part(COPPER_LIGHT, (path) => {
                path.moveTo(...at(-0.46, 0.98));
                path.arc(0, 0, 1.18, -0.46, 0.46);
                path.arc(0, 0, 0.96, 0.46, -0.46, true);
                path.closePath();
            }, { outline: COPPER_DARK, width: 0.8 }),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            const pulse = calm ? 1 : 1 + 0.05 * Math.sin(now * 0.014);
            ctx.scale(pulse, pulse);
            paintParts(ctx, DRUM_HEAD_PARTS, border, colors);
            ctx.restore();
        },
    }),

    // Square dark-slate signal jammer bunker over X-cross antenna struts with a crimson central jamming eye.
    jammer: (): MobBody => ({
        reach: 1.34,
        parts: [
            part(STEEL, around(4, PI / 4, (path, a) =>
                along(path, a, [[0.5, -0.14], [1.28, -0.1], [1.28, 0.1], [0.5, 0.14]])
            ), { outline: SLATE_INK, width: 0.85 }),
            part(BRASS, around(4, PI / 4, (path, a) => discs([...at(a, 1.2), 0.11])(path)), { outline: GOLD_LINE, width: 0.6 }),
            part(SLATE, box(-0.84, -0.84, 1.68, 1.68, 0.18), { outline: SLATE_INK }),
            part(SLATE_DARK, (path) => {
                addLine(path, [[-0.68, -0.68], [0.68, 0.68]]);
                addLine(path, [[-0.68, 0.68], [0.68, -0.68]]);
            }, { isLine: true, width: 1.1 }),
            part(SLATE_INK, discs([0, 0, 0.46]), { outline: STEEL_LINE, width: 0.7 }),
            part(RED, discs([0, 0, 0.28]), { outline: RED_LINE, width: 0.75 }),
            part(0xffb8ba, discs([0, 0, 0.1]), none),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            ctx.rotate(calm ? 0 : (now * 0.0024) % PI2);
            paintParts(ctx, JAMMER_SCANNER, border, colors);
            ctx.restore();
        },
    }),

    // Boss Herald: octagonal broadcast antenna dish; primary emitter points along +x (first sweep beam).
    herald: (action: string): MobBody => {
        const broadcast = action === "broadcast";
        const rest = action === "rest";
        const coreFill = rest ? COPPER_DIM : broadcast ? GOLD_PALE : GOLD;
        const coreCenter = rest ? SLATE_DARK : WHITE;
        const emitterFill = rest ? SLATE_LIGHT : broadcast ? GOLD_PALE : GOLD;
        return {
            reach: 1.46,
            parts: [
                // Rear opposing beam emitter (-x)
                part(SLATE_DARK, shape([[-0.65, -0.34], [-1.22, -0.22], [-1.22, 0.22], [-0.65, 0.34]]), { outline: SLATE_INK }),
                part(rest ? COPPER_DIM : BRASS, shape([[-0.82, -0.14], [-1.18, -0.12], [-1.18, 0.12], [-0.82, 0.14]]), none),
                // Four corner relay nodes
                part(SLATE_DARK, (path) => {
                    for (const a of [PI / 3, (2 * PI) / 3, -(2 * PI) / 3, -PI / 3]) {
                        along(path, a, [[0.72, -0.2], [1.22, -0.14], [1.22, 0.14], [0.72, 0.2]]);
                    }
                }, { outline: SLATE_INK, width: 0.85 }),
                part(rest ? COPPER_DIM : broadcast ? GOLD : BRASS, (path) => {
                    for (const a of [PI / 3, (2 * PI) / 3, -(2 * PI) / 3, -PI / 3]) discs([...at(a, 1.18), 0.16])(path);
                }, { outline: GOLD_LINE, width: 0.7 }),
                // Primary forward beam emitter horn (+x)
                part(SLATE_DARK, shape([[0.64, -0.42], [1.34, -0.26], [1.44, 0], [1.34, 0.26], [0.64, 0.42]]), { outline: SLATE_INK }),
                part(emitterFill, shape([[0.76, -0.2], [1.28, -0.14], [1.36, 0], [1.28, 0.14], [0.76, 0.2]]), { outline: GOLD_LINE, width: 0.65 }),
                // Main octagonal broadcast dish
                part(rest ? SLATE_DARK : SLATE, (path) => addPolygon(path, 0, 0, 8, PI / 8, 1.06), { outline: SLATE_INK }),
                part(SLATE_DARK, (path) => addPolygon(path, 0, 0, 8, PI / 8, 0.78), { outline: broadcast ? GOLD : SLATE_LIGHT, width: 0.7 }),
                ...(broadcast ? [part(GOLD, around(8, 0, (path, a) => addLine(path, [at(a, 0.48), at(a, 0.94)])), { isLine: true, width: 0.75 })] : []),
                // Central broadcast core
                part(STEEL, (path) => addPolygon(path, 0, 0, 8, 0, 0.52), { outline: SLATE_INK, width: 0.8 }),
                part(coreFill, (path) => addPolygon(path, 0, 0, 8, 0, 0.36), { outline: GOLD_LINE, width: 0.7 }),
                part(coreCenter, discs([0, 0, 0.16]), none),
                ...(rest ? [
                    part(GOLD, (path) => {
                        for (let i = 0; i < 4; i++) {
                            const a = i * (PI / 2) + PI / 4;
                            path.moveTo(...at(a - 0.26, 1.2));
                            path.arc(0, 0, 1.2, a - 0.26, a + 0.26);
                        }
                    }, { isLine: true, width: 1.0 }),
                ] : []),
            ],
            ...(rest ? {} : {
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    const s = calm ? 1 : 0.97 + 0.05 * Math.sin(now * (broadcast ? 0.014 : 0.007));
                    ctx.scale(s, s);
                    paintParts(ctx, broadcast ? HERALD_BROADCAST_WAVES : HERALD_WAVES, border, colors);
                    ctx.restore();
                },
            }),
        };
    },

    // Three permanent octagonal relays (each shows its move glyph) + distinct diamond-claw temporary link pylon.
    relay: (action: string): MobBody => {
        if (action === "link") {
            return {
                reach: 1.28,
                parts: [
                    part(CYAN_PALE, around(4, 0, (path, a) =>
                        along(path, a, [[0.42, -0.18], [1.24, 0], [0.42, 0.18]])
                    ), { outline: CYAN_LINE, width: 0.85 }),
                    part(COPPER, (path) => addPolygon(path, 0, 0, 4, PI / 4, 0.74), { outline: COPPER_DARK }),
                    part(ORANGE, discs([0, 0, 0.38]), { outline: COPPER_DARK, width: 0.7 }),
                    part(WHITE, discs([0, 0, 0.18]), none),
                ],
            };
        }
        if (action === "relay0") {
            // Accelerates Signal (7-bolt fan): 3-ray cyan broadcast chevron glyph
            return permanentRelay(CYAN, CYAN_LINE, part(CYAN_PALE, (path) => {
                for (const a of [-0.55, 0, 0.55]) addLine(path, [[-0.28, 0], [0.42 * Math.cos(a), 0.42 * Math.sin(a)]]);
                path.moveTo(0.26 * Math.cos(-0.65), 0.26 * Math.sin(-0.65));
                path.arc(-0.1, 0, 0.36, -0.65, 0.65);
            }, { isLine: true, width: 1.05 }));
        }
        if (action === "relay1") {
            // Accelerates Curtain (6 lightning strikes): bold lightning bolt glyph
            return permanentRelay(GOLD, GOLD_LINE, part(GOLD, shape([
                [0.12, -0.48], [-0.28, 0.06], [0.02, 0.06], [-0.14, 0.48], [0.28, -0.06], [-0.02, -0.06],
            ]), none));
        }
        if (action === "relay2") {
            // Accelerates RelayLink (rotating twin-pylon wire): twin linked nodes + arc bar
            return permanentRelay(ORANGE, COPPER_DARK, part(0xffc966, (path) => {
                path.rect(-0.34, -0.09, 0.68, 0.18);
                discs([-0.34, 0, 0.19], [0.34, 0, 0.19])(path);
            }, none));
        }
        return permanentRelay(BRASS, GOLD_LINE, part(GOLD, discs([0, 0, 0.28]), none));
    },
};

export const STORM_LOOKS = {
    capacitor: ["down"],
    herald: ["broadcast", "rest"],
    relay: ["relay0", "relay1", "relay2", "link"],
} as const satisfies Record<string, readonly string[]>;

/**
 * Draws the 0..1 charge meter for Rodder and Capacitor directly in local unit-radius space.
 * Zero per-frame Path2D allocations; calm mode avoids any pulsing/blinking.
 */
export function drawStormCharge(
    ctx: CanvasRenderingContext2D,
    kind: "rodder" | "capacitor",
    charge: number,
    border: number,
    calm: boolean,
    now: number
): void {
    const frac = Math.max(0, Math.min(1, charge));
    if (frac <= 0.005) return;
    const r = kind === "rodder" ? 0.96 : 1.02;
    const start = -PI / 2;
    const end = start + frac * PI2;
    const hot = frac >= 0.75;
    const full = frac >= 0.98;
    const ringW = Math.max(0.14, border * 1.15);

    ctx.save();
    ctx.lineCap = "round";

    // Dark backing track so progress toward full charge reads at a glance on all biomes
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, PI2);
    ctx.strokeStyle = "rgba(28, 34, 44, 0.62)";
    ctx.lineWidth = ringW + 0.09;
    ctx.stroke();

    // Filled charge arc: yellow -> vivid amber-orange near full -> bold crimson-gold when full
    ctx.beginPath();
    ctx.arc(0, 0, r, start, end);
    ctx.strokeStyle = full ? "#ff5247" : hot ? "#ff9b26" : "#ffe055";
    ctx.lineWidth = ringW;
    ctx.stroke();

    // High-contrast bright inner spine when >= 75% charged (steady under reduced motion)
    if (hot) {
        const innerW = calm ? ringW * 0.42 : ringW * (0.36 + 0.14 * Math.sin(now * 0.02));
        ctx.beginPath();
        ctx.arc(0, 0, r, start, end);
        ctx.strokeStyle = "#fff5b8";
        ctx.lineWidth = innerW;
        ctx.stroke();
    }

    // Leading cap dot shows exact current fill edge
    if (!full) {
        ctx.beginPath();
        ctx.arc(r * Math.cos(end), r * Math.sin(end), ringW * 0.68, 0, PI2);
        ctx.fillStyle = "#fff5b8";
        ctx.fill();
        ctx.lineWidth = 0.05;
        ctx.strokeStyle = hot ? "#8a2810" : "#734e0a";
        ctx.stroke();
    }
    ctx.restore();
}

/** Zero-allocation stagger stars for Stormheights mobs (`capacitor:down`, `herald:rest`). */
export function drawStormDizzy(
    ctx: CanvasRenderingContext2D,
    border: number,
    now: number,
    colors: BodyColors,
    calm: boolean
): void {
    ctx.save();
    if (!calm) ctx.rotate((now * 0.004) % PI2);
    paintParts(ctx, STORM_DIZZY_STARS, border, colors);
    ctx.restore();
}
