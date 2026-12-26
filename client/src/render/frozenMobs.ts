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

// Frozen Sea palette: crisp flat fills + strong dark outlines, zero gradients or shadows.
const ICE_BRIGHT = 0xeefbff;
const ICE_PALE = 0xc5effc;
const ICE_MID = 0x5cc2ec;
const ICE_DEEP = 0x3596c7;
const ICE_LINE = 0x1b4b6e;
const ICE_DARK = 0x10283b;
const STEEL = 0x677c8f;
const STEEL_LIGHT = 0x94a8b8;
const STEEL_PALE = 0xdbe7f0;
const STEEL_DARK = 0x3d4d5c;
const STEEL_INK = 0x1d2732;
const HULL_RED = 0xcc3c3e;
const HULL_RED_DIM = 0x993c40;
const HULL_RED_DARK = 0x9c282b;
const HULL_RED_LINE = 0x571618;
const RED = 0xf14e54;
const RED_HOT = 0xff3b3b;
const RED_LINE = 0x7d1e22;
const CLAW = 0xe47e2c;
const CLAW_DIM = 0x9c623a;
const CLAW_LINE = 0x6e340c;
const BRASS = 0xeba331;
const BRASS_LIGHT = 0xffdc66;
const BRASS_LINE = 0x7a4a0b;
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
const SPIRE_GLINT: readonly BodyPart[] = [
    part(WHITE, shape([[0.46, 0], [0.02, -0.28], [-0.26, 0], [0.02, 0.28]]), none),
];

const MINE_LAMP_IDLE: readonly BodyPart[] = [
    part(RED, discs([0, 0, 0.3]), { outline: RED_LINE, width: 0.7 }),
    part(0xffb5b8, discs([-0.08, -0.08, 0.09]), none),
];

const MINE_LAMP_ARMED: readonly BodyPart[] = [
    part(RED_HOT, discs([0, 0, 0.38]), { outline: RED_LINE, width: 0.75 }),
    part(WHITE, discs([0, 0, 0.18]), none),
];

const MINE_ARMED_ARCS: readonly BodyPart[] = [
    part(RED, (path) => {
        for (const base of [0, (2 * PI) / 3, (4 * PI) / 3]) {
            path.moveTo(...at(base - 0.56, 1.32));
            path.arc(0, 0, 1.32, base - 0.56, base + 0.56);
        }
    }, { isLine: true, width: 0.92 }),
];

const DIVER_JAWS: readonly BodyPart[] = [
    part(WHITE, both((path, side) => shape([
        [0.4, side * 0.06], [0.76, side * 0.48], [1.26, side * 0.36],
        [0.92, side * 0.2], [1.1, side * 0.1], [0.72, side * 0.05],
    ])(path)), { outline: ICE_LINE, width: 0.75 }),
];

const DIVER_DIG_RIPPLES: readonly BodyPart[] = [
    part(ICE_PALE, (path) => {
        path.moveTo(-0.98, -0.52);
        path.lineTo(-1.32, -0.68);
        path.moveTo(-1.04, 0);
        path.lineTo(-1.4, 0);
        path.moveTo(-0.98, 0.52);
        path.lineTo(-1.32, 0.68);
    }, { isLine: true, width: 0.78 }),
];

const SKIFF_SAIL: readonly BodyPart[] = [
    part(WHITE, shape([[0.92, 0], [-0.64, -1.14], [-0.42, 0], [-0.64, 1.14]]), { outline: ICE_LINE, width: 0.95 }),
    part(ICE_MID, shape([[0.54, 0], [-0.46, -0.74], [-0.32, 0], [-0.46, 0.74]]), { outline: ICE_LINE, width: 0.55 }),
    part(STEEL_DARK, discs([0.1, 0, 0.12]), { outline: STEEL_INK, width: 0.5 }),
];

const CRACKER_CLAW_TOP: readonly BodyPart[] = [
    part(CLAW, (path) => {
        path.moveTo(0.14, -0.24);
        path.quadraticCurveTo(0.42, -0.98, 1.06, -0.88);
        path.quadraticCurveTo(1.48, -0.76, 1.44, -0.32);
        path.lineTo(1.14, -0.18);
        path.quadraticCurveTo(1.06, -0.52, 0.72, -0.52);
        path.quadraticCurveTo(0.46, -0.52, 0.34, -0.2);
        path.closePath();
    }, { outline: CLAW_LINE, width: 0.92 }),
    part(STEEL_PALE, shape([
        [0.64, -0.52], [0.96, -0.48], [1.08, -0.28], [0.9, -0.28], [0.74, -0.38],
    ]), none),
];

const CRACKER_CLAW_BOT: readonly BodyPart[] = [
    part(CLAW, (path) => {
        path.moveTo(0.14, 0.24);
        path.quadraticCurveTo(0.42, 0.98, 1.06, 0.88);
        path.quadraticCurveTo(1.48, 0.76, 1.44, 0.32);
        path.lineTo(1.14, 0.18);
        path.quadraticCurveTo(1.06, 0.52, 0.72, 0.52);
        path.quadraticCurveTo(0.46, 0.52, 0.34, 0.2);
        path.closePath();
    }, { outline: CLAW_LINE, width: 0.92 }),
    part(STEEL_PALE, shape([
        [0.64, 0.52], [0.96, 0.48], [1.08, 0.28], [0.9, 0.28], [0.74, 0.38],
    ]), none),
];

const CRACKER_YOKE_CAP: readonly BodyPart[] = [
    part(STEEL_DARK, box(0.04, -0.38, 0.34, 0.76, 0.1), { outline: STEEL_INK, width: 0.8 }),
];

const FOGHORN_BEACON: readonly BodyPart[] = [
    part(BRASS_LIGHT, shape([[-0.22, -0.07], [0.34, -0.17], [0.34, 0.17], [-0.22, 0.07]]), { outline: BRASS_LINE, width: 0.55 }),
    part(WHITE, discs([0, 0, 0.19]), { outline: BRASS_LINE, width: 0.55 }),
];

const BOAT_WAKE: readonly BodyPart[] = [
    part(ICE_BRIGHT, (path) => {
        addLine(path, [[-1.34, -0.24], [-1.52, -0.32]]);
        addLine(path, [[-1.34, 0.24], [-1.52, 0.32]]);
    }, { isLine: true, width: 0.7 }),
];

const BREAKER_PROPS: readonly BodyPart[] = [
    part(STEEL_PALE, both((path, side) => {
        path.roundRect(-1.46, side * 0.34 - 0.13, 0.12, 0.26, 0.04);
    }), { outline: STEEL_INK, width: 0.65 }),
];

// Single unified billowing flat steam plume per flank (no overlapping circle seams).
const BREAKER_STEAM: readonly BodyPart[] = [
    part(ICE_BRIGHT, both((path, side) => {
        path.moveTo(-0.34, side * 0.54);
        path.quadraticCurveTo(-0.22, side * 0.82, -0.44, side * 0.94);
        path.quadraticCurveTo(-0.46, side * 1.24, -0.76, side * 1.2);
        path.quadraticCurveTo(-1.04, side * 1.26, -1.08, side * 0.98);
        path.quadraticCurveTo(-1.02, side * 0.74, -0.76, side * 0.72);
        path.quadraticCurveTo(-0.62, side * 0.5, -0.34, side * 0.54);
        path.closePath();
    }), { outline: ICE_LINE, width: 0.65 }),
    part(ICE_PALE, both((path, side) => discs(
        [-0.56, side * 0.86, 0.15],
        [-0.82, side * 1.0, 0.16]
    )(path)), none),
];

const ICE_WALL_BASE: readonly BodyPart[] = [
    part(ICE_MID, shape([
        [-1.08, -0.44], [-0.74, -0.62], [0.18, -0.64], [0.84, -0.54], [1.1, -0.28],
        [1.06, 0.36], [0.68, 0.6], [-0.26, 0.62], [-0.94, 0.52], [-1.1, 0.18],
    ]), { outline: ICE_LINE, width: 0.95 }),
    part(ICE_BRIGHT, shape([
        [-0.94, -0.36], [-0.66, -0.5], [0.12, -0.52], [0.7, -0.42], [0.34, -0.14], [-0.54, -0.08],
    ]), none),
    part(ICE_DEEP, shape([
        [-0.78, 0.4], [0.58, 0.48], [0.92, 0.26], [0.32, 0.1], [-0.46, 0.16],
    ]), none),
];

/** Seven Frozen Sea mobs, Icebreaker Boss, breakable ice pillars, and mob torpedoes. */
export const FROZEN = {
    // Faceted glacier hexagon prism with a clean crisp white central diamond spire pointing along its center ice line (+x).
    iciclespire: (): MobBody => ({
        reach: 1.36,
        parts: [
            part(ICE_MID, (path) => addPolygon(path, 0, 0, 6, 0, 1.06), { outline: ICE_LINE }),
            part(ICE_DEEP, shape([[0.53, 0.92], [-0.53, 0.92], [-1.06, 0], [-0.26, 0.14], [0.24, 0.24]]), none),
            part(ICE_PALE, shape([[0.56, -0.44], [1.28, 0], [0.56, 0.44]]), { outline: ICE_LINE, width: 0.85 }),
            part(ICE_BRIGHT, shape([[0.84, 0], [0.02, -0.66], [-0.74, 0], [0.02, 0.66]]), { outline: ICE_LINE, width: 0.88 }),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            if (!calm) {
                const s = 0.92 + 0.1 * Math.sin(now * 0.008);
                ctx.scale(s, s);
            }
            paintParts(ctx, SPIRE_GLINT, border, colors);
            ctx.restore();
        },
    }),

    // Heavy dark-iron 8-horn naval contact mine; `armed` flares its beacon, horn tips, and crimson warning arcs.
    seamine: (action: string): MobBody => {
        const armed = action === "armed";
        return {
            reach: armed ? 1.42 : 1.32,
            parts: [
                part(STEEL_DARK, around(8, PI / 8, (path, a) =>
                    along(path, a, [[0.78, -0.17], [1.22, -0.12], [1.22, 0.12], [0.78, 0.17]])
                ), { outline: STEEL_INK, width: 0.9 }),
                ...(armed ? [
                    part(RED_HOT, around(8, PI / 8, (path, a) =>
                        along(path, a, [[1.02, -0.12], [1.22, -0.11], [1.22, 0.11], [1.02, 0.12]])
                    ), { outline: RED_LINE, width: 0.5 }),
                ] : []),
                part(STEEL, discs([0, 0, 0.94]), { outline: STEEL_INK }),
                part(STEEL_LIGHT, discs([0, 0, 0.66]), { outline: STEEL_DARK, width: 0.75 }),
                part(STEEL_INK, discs([0, 0, 0.44]), { outline: STEEL_DARK, width: 0.6 }),
                ...(armed ? MINE_ARMED_ARCS : []),
            ],
            overlay(ctx, border, now, colors, calm) {
                ctx.save();
                if (!calm) {
                    const s = armed ? 0.92 + 0.14 * Math.sin(now * 0.022) : 0.95 + 0.07 * Math.sin(now * 0.007);
                    ctx.scale(s, s);
                }
                paintParts(ctx, armed ? MINE_LAMP_ARMED : MINE_LAMP_IDLE, border, colors);
                ctx.restore();
            },
        };
    },

    // Angular ice-shark predator with wide serrated jaws (`dig` = dark underwater shadow, `down` = staggered).
    icediver: (action: string): MobBody => {
        if (action === "dig") {
            return {
                reach: 1.42,
                parts: [
                    // High-contrast deep navy shark shadow + dorsal chevron so 0.3 opacity reads cleanly on pale packice AND deep abyssshelf.
                    part(0x0b1d2e, discs([0, 0, 1.06]), { outline: 0x040b12, width: 0.9 }),
                    part(0x030a12, both((path, side) => shape([
                        [0.14, side * 0.48], [-0.48, side * 1.24], [-0.94, side * 0.92], [-0.5, side * 0.42],
                    ])(path)), { outline: 0x02060a, width: 0.7 }),
                    part(0x030a12, shape([[1.12, 0], [0.22, -0.74], [-0.88, -0.52], [-1.08, 0], [-0.88, 0.52], [0.22, 0.74]]), none),
                    // Crisp pale dorsal fin chevron + fractured-ice surface ring
                    part(ICE_BRIGHT, shape([[0.64, 0], [-0.28, -0.36], [-0.02, 0], [-0.28, 0.36]]), none),
                    part(ICE_BRIGHT, (path) => {
                        for (let i = 0; i < 4; i++) {
                            const a = i * (PI / 2) + 0.32;
                            path.moveTo(...at(a, 1.08));
                            path.arc(0, 0, 1.08, a, a + 0.92);
                        }
                    }, { isLine: true, width: 0.8 }),
                ],
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    if (!calm) ctx.translate(-0.08 * Math.sin(now * 0.012), 0);
                    paintParts(ctx, DIVER_DIG_RIPPLES, border, colors);
                    ctx.restore();
                },
            };
        }
        const down = action === "down";
        return {
            reach: 1.42,
            parts: [
                part(down ? 0x52738a : 0x4784ab, both((path, side) => shape([
                    [0.12, side * 0.54], [-0.54, side * 1.28], [-0.96, side * 0.96], [-0.54, side * 0.46],
                ])(path)), { outline: ICE_LINE }),
                part(down ? 0x6c8ca3 : 0x7cb9da, shape([
                    [0.92, -0.38], [0.18, -0.84], [-0.88, -0.58], [-1.14, 0],
                    [-0.88, 0.58], [0.18, 0.84], [0.92, 0.38], [0.42, 0],
                ]), { outline: ICE_LINE }),
                part(down ? 0x8aa8bd : ICE_PALE, shape([
                    [0.24, -0.46], [-0.6, -0.32], [-0.82, 0], [-0.6, 0.32], [0.24, 0.46], [-0.06, 0],
                ]), none),
                part(ICE_DARK, shape([[0.82, -0.3], [0.34, 0], [0.82, 0.3], [0.58, 0]]), none),
                ...(down ? [
                    part(STEEL_INK, (path) => {
                        for (const sy of [-0.42, 0.42]) {
                            addLine(path, [[0.06, sy - 0.1], [0.26, sy + 0.1]]);
                            addLine(path, [[0.26, sy - 0.1], [0.06, sy + 0.1]]);
                        }
                    }, { isLine: true, width: 0.72 }),
                    part(ICE_PALE, both((path, side) => shape([
                        [0.44, side * 0.08], [0.88, side * 0.24], [0.68, side * 0.06],
                    ])(path)), { outline: ICE_LINE, width: 0.65 }),
                ] : [
                    part(ICE_DARK, discs([0.16, -0.42, 0.13], [0.16, 0.42, 0.13]), none),
                    part(WHITE, discs([0.2, -0.45, 0.045], [0.2, 0.39, 0.045]), none),
                ]),
            ],
            ...(down ? {} : {
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    const snap = calm ? 1 : 0.92 + 0.1 * Math.sin(now * 0.015);
                    ctx.scale(1, snap);
                    paintParts(ctx, DIVER_JAWS, border, colors);
                    ctx.restore();
                },
            }),
        };
    },

    // Sleek ice-yacht sled with dark navy wedge hull and wide triangular white-rimmed cyan mainsail (clean at 40px).
    iceskiff: (): MobBody => ({
        reach: 1.46,
        parts: [
            part(0x365068, shape([[1.38, 0], [-0.46, -0.62], [-0.94, -0.34], [-0.72, 0], [-0.94, 0.34], [-0.46, 0.62]]), { outline: STEEL_INK }),
            part(STEEL_LIGHT, shape([[1.08, 0], [0.34, -0.24], [-0.46, -0.14], [-0.46, 0.14], [0.34, 0.24]]), none),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            if (!calm) ctx.rotate(0.08 * Math.sin(now * 0.009));
            paintParts(ctx, SKIFF_SAIL, border, colors);
            ctx.restore();
        },
    }),

    // Elite salvage tug with blocky armored steel rear cab and huge curved orange-copper mechanical twin pincers.
    hullcracker: (action: string): MobBody => {
        const down = action === "down";
        return {
            reach: 1.5,
            parts: [
                ...(down ? [
                    part(CLAW_DIM, both((path, side) => shape([
                        [0.08, side * 0.34], [0.46, side * 1.06], [1.14, side * 1.08], [1.38, side * 0.64],
                        [1.1, side * 0.44], [0.88, side * 0.7], [0.54, side * 0.66], [0.3, side * 0.26],
                    ])(path)), { outline: CLAW_LINE, width: 0.95 }),
                ] : []),
                part(STEEL_DARK, box(0.02, -0.44, 0.38, 0.88, 0.1), { outline: STEEL_INK }),
                part(STEEL, box(-1.08, -0.78, 1.24, 1.56, 0.22), { outline: STEEL_INK }),
                part(STEEL_LIGHT, box(-0.92, -0.6, 0.92, 1.2, 0.14), { outline: STEEL_DARK, width: 0.7 }),
                ...(down ? [
                    part(STEEL_DARK, box(-0.74, -0.38, 0.5, 0.76, 0.1), none),
                    part(CLAW_DIM, (path) => {
                        addLine(path, [[-0.84, -0.22], [-0.48, 0.08], [-0.26, -0.12], [-0.04, 0.26]]);
                    }, { isLine: true, width: 0.7 }),
                ] : [
                    part(CLAW, box(-0.74, -0.38, 0.5, 0.76, 0.1), { outline: CLAW_LINE, width: 0.8 }),
                    part(BRASS_LIGHT, box(-0.6, -0.22, 0.22, 0.44, 0.05), none),
                ]),
            ],
            ...(down ? {} : {
                overlay(ctx, border, now, colors, calm) {
                    const squeeze = calm ? 0 : 0.08 * Math.sin(now * 0.01);
                    ctx.save();
                    ctx.translate(0.2, -0.22);
                    ctx.rotate(squeeze);
                    ctx.translate(-0.2, 0.22);
                    paintParts(ctx, CRACKER_CLAW_TOP, border, colors);
                    ctx.restore();
                    ctx.save();
                    ctx.translate(0.2, 0.22);
                    ctx.rotate(-squeeze);
                    ctx.translate(-0.2, -0.22);
                    paintParts(ctx, CRACKER_CLAW_BOT, border, colors);
                    ctx.restore();
                    paintParts(ctx, CRACKER_YOKE_CAP, border, colors);
                },
            }),
        };
    },

    // Coastal red-and-white lighthouse with bold golden foghorn cones on top along ±y (the solid fog-wall axis; ±x = gaps).
    foghorn: (): MobBody => ({
        reach: 1.4,
        parts: [
            // Safe-gap alignment tabs along ±x
            part(ICE_PALE, both((path, side) => path.roundRect(side > 0 ? 0.78 : -1.04, -0.14, 0.26, 0.28, 0.06)), { outline: ICE_LINE, width: 0.65 }),
            // Iconic circular red-and-white coastal lighthouse base
            part(WHITE, discs([0, 0, 0.94]), { outline: STEEL_INK }),
            part(RED, discs([0, 0, 0.78]), { outline: RED_LINE, width: 0.75 }),
            part(WHITE, discs([0, 0, 0.54]), { outline: STEEL_DARK, width: 0.7 }),
            // Twin bold opposing golden-amber brass foghorn bells ON TOP flaring cleanly from center out to ±1.26 (matching mobs.png)
            part(BRASS, both((path, side) => shape([
                [-0.22, side * 0.22], [-0.52, side * 1.24], [0.52, side * 1.24], [0.22, side * 0.22],
            ])(path)), { outline: BRASS_LINE, width: 0.9 }),
            part(BRASS_LIGHT, both((path, side) => shape([
                [-0.12, side * 0.34], [-0.34, side * 1.12], [0.34, side * 1.12], [0.12, side * 0.34],
            ])(path)), none),
            part(BRASS_LIGHT, both((path, side) => path.roundRect(-0.54, side > 0 ? 1.12 : -1.28, 1.08, 0.16, 0.05)), { outline: BRASS_LINE, width: 0.7 }),
            // Central dark iron lantern house
            part(STEEL_DARK, discs([0, 0, 0.38]), { outline: STEEL_INK, width: 0.85 }),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            ctx.rotate(calm ? 0 : (now * 0.0028) % PI2);
            paintParts(ctx, FOGHORN_BEACON, border, colors);
            ctx.restore();
        },
    }),

    // Sleek steel-grey patrol torpedo boat with pale deck trim and a protruding red-and-white torpedo warhead at the bow.
    torpedoboat: (): MobBody => ({
        reach: 1.56,
        parts: [
            // Twin stern wake rails / rudders
            part(STEEL_DARK, both((path, side) => path.roundRect(-1.32, side > 0 ? 0.14 : -0.34, 0.24, 0.2, 0.05)), { outline: STEEL_INK, width: 0.65 }),
            // Protruding bow torpedo warhead (red nose + crisp white band)
            part(RED, (path) => {
                path.moveTo(0.88, -0.22);
                path.lineTo(1.24, -0.22);
                path.quadraticCurveTo(1.52, -0.14, 1.54, 0);
                path.quadraticCurveTo(1.52, 0.14, 1.24, 0.22);
                path.lineTo(0.88, 0.22);
                path.closePath();
            }, { outline: RED_LINE, width: 0.8 }),
            part(WHITE, box(1.02, -0.21, 0.16, 0.42, 0.02), none),
            // Tapered steel patrol hull (high contrast over dark ICE_SEA water)
            part(STEEL, shape([
                [-1.24, -0.46], [0.46, -0.52], [1.1, -0.22], [1.1, 0.22], [0.46, 0.52], [-1.24, 0.46],
            ]), { outline: STEEL_INK }),
            part(STEEL_LIGHT, shape([
                [-1.08, -0.34], [0.42, -0.38], [0.92, -0.15], [0.92, 0.15], [0.42, 0.38], [-1.08, 0.34],
            ]), none),
            // Armored bridge deckhouse & pale glass bridge slit
            part(STEEL_DARK, box(-0.78, -0.26, 1.04, 0.52, 0.08), { outline: STEEL_INK, width: 0.75 }),
            part(ICE_BRIGHT, box(0.02, -0.17, 0.17, 0.34, 0.03), none),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            if (!calm) ctx.translate(-0.08 * ((now * 0.0025) % 1), 0);
            paintParts(ctx, BOAT_WAKE, border, colors);
            ctx.restore();
        },
    }),

    // Boss Icebreaker: long, heavy crimson hull, giant white wedge plow bow, twin side torpedo sponsons, twin stern props; `rest` vents steam.
    icebreaker: (action: string): MobBody => {
        const rest = action === "rest";
        return {
            reach: 1.58,
            parts: [
                // Twin stern propeller shafts
                part(STEEL_LIGHT, both((path, side) => path.roundRect(-1.42, side * 0.34 - 0.09, 0.34, 0.18, 0.05)), { outline: STEEL_INK, width: 0.7 }),
                // Twin angled side torpedo sponsons (matching the twin wing pods in mobs.png)
                part(STEEL_DARK, both((path, side) => shape([
                    [0.14, side * 0.68], [0.48, side * 1.18], [0.94, side * 1.02], [0.74, side * 0.62],
                ])(path)), { outline: STEEL_INK, width: 0.85 }),
                part(ICE_BRIGHT, both((path, side) => shape([
                    [0.52, side * 1.06], [0.84, side * 0.94], [0.74, side * 0.74], [0.44, side * 0.86],
                ])(path)), { outline: ICE_LINE, width: 0.55 }),
                // Main heavy crimson icebreaker hull (long and hefty)
                part(rest ? HULL_RED_DIM : HULL_RED, shape([
                    [-1.2, -0.64], [-0.94, -0.84], [0.56, -0.86], [1.14, -0.44], [1.46, 0],
                    [1.14, 0.44], [0.56, 0.86], [-0.94, 0.84], [-1.2, 0.64],
                ]), { outline: HULL_RED_LINE }),
                // Recessed inner armor deck
                part(HULL_RED_DARK, shape([
                    [-1.02, -0.56], [0.44, -0.6], [0.76, -0.34], [0.76, 0.34], [0.44, 0.6], [-1.02, 0.56],
                ]), { outline: HULL_RED_LINE, width: 0.65 }),
                // Giant reinforced white-steel wedge icebreaker prow (+x)
                part(STEEL_PALE, shape([
                    [0.58, -0.82], [1.5, 0], [0.58, 0.82], [0.38, 0.6], [1.0, 0], [0.38, -0.6],
                ]), { outline: ICE_LINE, width: 0.95 }),
                part(ICE_PALE, shape([
                    [0.62, -0.62], [1.34, 0], [0.62, 0.62], [0.52, 0.52], [1.08, 0], [0.52, -0.52],
                ]), none),
                // Twin forward deck cannon turrets
                part(STEEL_LIGHT, both((path, side) => path.roundRect(0.2, side * 0.26 - 0.08, 0.4, 0.16, 0.04)), { outline: STEEL_INK, width: 0.65 }),
                // Central armored command bridge
                part(STEEL_DARK, box(-0.74, -0.44, 0.98, 0.88, 0.12), { outline: STEEL_INK }),
                part(rest ? 0x26313c : BRASS_LIGHT, box(-0.2, -0.26, 0.34, 0.52, 0.06), { outline: rest ? STEEL_INK : BRASS_LINE, width: 0.7 }),
                // Rear twin exhaust stacks (open & frosted during `rest` steam venting)
                part(rest ? ICE_PALE : STEEL_INK, both((path, side) => discs([-0.54, side * 0.24, 0.14])(path)), { outline: STEEL_INK, width: 0.6 }),
            ],
            overlay(ctx, border, now, colors, calm) {
                if (rest) {
                    ctx.save();
                    if (!calm) {
                        const puff = 0.92 + 0.12 * Math.sin(now * 0.01);
                        ctx.scale(1, puff);
                    }
                    paintParts(ctx, BREAKER_STEAM, border, colors);
                    ctx.restore();
                } else {
                    ctx.save();
                    if (!calm) {
                        const spin = 0.75 + 0.35 * Math.sin(now * 0.025);
                        ctx.translate(-1.4, 0);
                        ctx.scale(1, spin);
                        ctx.translate(1.4, 0);
                    }
                    paintParts(ctx, BREAKER_PROPS, border, colors);
                    ctx.restore();
                }
            },
        };
    },

    // Breakable ice cover (blocks shots, tanks drive through): normal = spire icicles, `wall` = Icebreaker block, `shatter` = splitting red-cracked warning.
    icePillar: (action: string): MobBody => {
        if (action === "shatter") {
            return {
                reach: 1.38,
                parts: [
                    // Red outer shatter hazard rim + protruding fracture shard tips
                    part(RED, shape([
                        [-1.16, -0.48], [-0.74, -0.72], [0.2, -0.74], [0.9, -0.6], [1.22, -0.28],
                        [1.16, 0.4], [0.74, 0.7], [-0.28, 0.72], [-1.02, 0.58], [-1.22, 0.18],
                    ]), { outline: RED_LINE, width: 0.9 }),
                    ...ICE_WALL_BASE,
                    // Vivid crimson & bright-white fracture fissures showing imminent 2-way/4-way shatter
                    part(RED_HOT, (path) => {
                        addLine(path, [[-0.92, -0.28], [-0.24, 0.04], [0.34, -0.22], [0.96, 0.16]]);
                        addLine(path, [[-0.24, 0.04], [-0.46, 0.52]]);
                        addLine(path, [[0.34, -0.22], [0.22, -0.58]]);
                        addLine(path, [[0.34, -0.22], [0.56, 0.54]]);
                    }, { isLine: true, width: 1.05 }),
                    part(WHITE, (path) => {
                        addLine(path, [[-0.64, -0.14], [-0.24, 0.04], [0.34, -0.22], [0.68, 0.02]]);
                    }, { isLine: true, width: 0.45 }),
                ],
            };
        }
        if (action === "wall") {
            return {
                reach: 1.32,
                parts: [
                    ...ICE_WALL_BASE,
                    // Crisp internal fracture seams so players immediately read it as breakable ice, not permanent terrain
                    part(ICE_LINE, (path) => {
                        addLine(path, [[-0.68, -0.24], [-0.14, 0.06], [0.42, -0.16]]);
                        addLine(path, [[-0.14, 0.06], [-0.32, 0.46]]);
                        addLine(path, [[0.42, -0.16], [0.66, 0.34]]);
                    }, { isLine: true, width: 0.65 }),
                ],
            };
        }
        // Normal (`""`): three crisp upright icicle spikes rising from an open snow-crack floor ring (clearly passable & breakable)
        return {
            reach: 1.32,
            isUpright: true,
            parts: [
                part(ICE_PALE, (path) => path.ellipse(0, 0.44, 0.92, 0.4, 0, 0, PI2), { outline: ICE_LINE, width: 0.75 }),
                part(ICE_MID, shape([[-0.76, 0.42], [-0.48, -0.56], [-0.14, 0.42]]), { outline: ICE_LINE, width: 0.85 }),
                part(ICE_MID, shape([[0.14, 0.44], [0.52, -0.48], [0.8, 0.44]]), { outline: ICE_LINE, width: 0.85 }),
                part(ICE_MID, shape([[-0.38, 0.56], [0, -1.16], [0.38, 0.56]]), { outline: ICE_LINE, width: 0.95 }),
                part(ICE_BRIGHT, shape([[-0.22, 0.48], [0, -1.0], [0.02, 0.48]]), none),
                part(ICE_LINE, (path) => {
                    addLine(path, [[-0.18, -0.14], [0.08, 0.06], [-0.12, 0.28]]);
                }, { isLine: true, width: 0.55 }),
            ],
        };
    },

    // Enemy accelerating naval torpedo (from Torpedo Boat and Icebreaker): steel hull, crimson warhead, white collar, brass prop.
    torpedo: (): MobBody => ({
        reach: 1.72,
        parts: [
            part(ICE_BRIGHT, (path) => {
                addLine(path, [[-1.52, -0.22], [-1.72, -0.28]]);
                addLine(path, [[-1.52, 0.22], [-1.72, 0.28]]);
            }, { isLine: true, width: 0.72 }),
            part(BRASS, shape([[-1.44, -0.46], [-1.14, 0], [-1.44, 0.46], [-1.28, 0]]), { outline: BRASS_LINE, width: 0.65 }),
            part(STEEL_DARK, both((path, side) => shape([
                [-1.22, side * 0.78], [-0.52, side * 0.44], [-0.52, side * 0.2], [-1.14, side * 0.42],
            ])(path)), { outline: STEEL_INK, width: 0.75 }),
            part(STEEL, box(-1.18, -0.52, 1.72, 1.04, 0.14), { outline: STEEL_INK }),
            part(RED, (path) => {
                path.moveTo(0.46, -0.54);
                path.quadraticCurveTo(1.22, -0.44, 1.54, 0);
                path.quadraticCurveTo(1.22, 0.44, 0.46, 0.54);
                path.closePath();
            }, { outline: RED_LINE }),
            part(WHITE, box(0.18, -0.5, 0.28, 1.0, 0.04), none),
        ],
    }),
};

export const FROZEN_LOOKS = {
    seamine: ["armed"],
    icediver: ["dig", "down"],
    hullcracker: ["down"],
    icebreaker: ["rest"],
    icePillar: ["wall", "shatter"],
} as const satisfies Record<string, readonly string[]>;

const iceTrails = new Map<string, MobBody>();

/** Cached cold carved-ice trail for Epic Ice Skiff (`ground:crack:90`), strictly within `[0, length] × [-width/2, +width/2]`. */
export function frozenIceTrail(length: number, width: number): MobBody {
    const len = Math.max(8, Math.round(length / 4) * 4);
    const w = Math.max(12, Math.round(width));
    const key = `${len}:${w}`;
    let body = iceTrails.get(key);
    if (body) return body;
    if (iceTrails.size >= 64) iceTrails.clear();

    const half = w * 0.5;
    const inset = Math.min(3.5, half * 0.2);
    const ih = half - inset;
    const ilen = Math.max(2, len - inset * 2);
    const trackY = ih * 0.46;
    const steps = Math.max(1, Math.floor(len / 95));

    body = {
        reach: 1,
        parts: [
            part(ICE_MID, box(inset, -ih, ilen, ih * 2, Math.min(8, ih * 0.28)), { outline: ICE_LINE, width: 0.72 }),
            part(ICE_PALE, box(inset + 3, -ih + 3, Math.max(2, ilen - 6), Math.max(2, ih * 0.82), Math.min(5, ih * 0.2)), none),
            part(ICE_BRIGHT, (path) => {
                addLine(path, [[inset + 6, -trackY], [len - inset - 6, -trackY]]);
                addLine(path, [[inset + 6, trackY], [len - inset - 6, trackY]]);
            }, { isLine: true, width: 0.45 }),
            part(ICE_LINE, (path) => {
                for (let i = 1; i <= steps; i++) {
                    const x = (len * i) / (steps + 1);
                    const s = i % 2 ? 1 : -1;
                    addLine(path, [[x - 16, -ih * 0.72 * s], [x + 4, 0], [x - 10, ih * 0.68 * s]]);
                }
            }, { isLine: true, width: 0.42 }),
        ],
    };
    iceTrails.set(key, body);
    return body;
}
