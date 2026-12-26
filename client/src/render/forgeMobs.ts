import { EXPEDITION, mobAuraRadius } from "../../../shared/src/catalog/expedition";
import { addLine, addPolygon } from "./groundShapes";
import { both, box, discs, part, shape, type BodyColors, type BodyPart, type MobBody, type Surroundings } from "./mobParts";

const PI = Math.PI;
const PI2 = PI * 2;
const none = { outline: "none" } as const;
const at = (a: number, r: number, x = 0, y = 0): [number, number] => [x + r * Math.cos(a), y + r * Math.sin(a)];
const around = (count: number, turn: number, build: (path: Path2D, angle: number) => void) => (path: Path2D): void => {
    for (let i = 0; i < count; i++) build(path, turn + (i * PI2) / count);
};
const along = (path: Path2D, angle: number, points: readonly (readonly [number, number])[]): void =>
    shape(points.map(([u, v]) => [u * Math.cos(angle) - v * Math.sin(angle), u * Math.sin(angle) + v * Math.cos(angle)]))(path);
const rot = (ox: number, oy: number, angle: number, points: readonly (readonly [number, number])[]): [number, number][] => {
    const c = Math.cos(angle), s = Math.sin(angle);
    return points.map(([x, y]) => [ox + (x - ox) * c - (y - oy) * s, oy + (x - ox) * s + (y - oy) * c]);
};

// Shared First Forge palette: dark iron, burnt brown, copper, molten orange-gold, crisp dark outline.
const IRON = 0x453d3a;
const IRON_DARK = 0x332b28;
const IRON_MID = 0x5c534f;
const IRON_LIGHT = 0x7c726c;
const BROWN = 0x5e4636;
const BROWN_DARK = 0x3d2c22;
const COPPER = 0xb8752f;
const COPPER_LIGHT = 0xe0a85a;
const COPPER_DIM = 0x7c5636;
const INK = 0x241a16;
const MOLTEN_OUT = 0xd9602b;
const MOLTEN_MID = 0xffa53a;
const MOLTEN_CORE = 0xffe07a;
const MOLTEN_HOT = 0xfff5cc;
const MOLTEN_LINE = 0x6e2410;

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
const MOLDPRESS_CORE: readonly BodyPart[] = [
    part(MOLTEN_MID, box(-0.29, -0.29, 0.58, 0.58, 0.06), { outline: MOLTEN_LINE, width: 0.55 }),
    part(MOLTEN_CORE, box(-0.16, -0.16, 0.32, 0.32, 0.04), none),
];

const LADLE_CORE_IDLE: readonly BodyPart[] = [
    part(MOLTEN_CORE, discs([0.04, 0, 0.31]), none),
    part(MOLTEN_HOT, discs([0.1, 0, 0.14]), none),
];

const LADLE_CORE_POUR: readonly BodyPart[] = [
    part(MOLTEN_CORE, shape([[0.22, -0.19], [1.62, -0.29], [1.7, 0], [1.62, 0.29], [0.22, 0.19]]), none),
    part(MOLTEN_CORE, discs([0.06, 0, 0.37]), none),
    part(MOLTEN_HOT, discs([0.14, 0, 0.19]), none),
];

const MITE_CORE: readonly BodyPart[] = [
    part(MOLTEN_MID, shape([[0.74, 0], [0.06, -0.44], [-0.34, 0], [0.06, 0.44]]), { outline: MOLTEN_LINE, width: 0.45 }),
    part(MOLTEN_CORE, shape([[0.46, 0], [0.06, -0.24], [-0.14, 0], [0.06, 0.24]]), none),
];

const HAMMER_FACE: readonly BodyPart[] = [
    part(MOLTEN_OUT, box(0.7, -0.92, 0.3, 1.84, 0.08), { outline: MOLTEN_LINE, width: 0.65 }),
    part(MOLTEN_MID, box(0.78, -0.78, 0.18, 1.56, 0.05), none),
    part(MOLTEN_CORE, box(0.84, -0.54, 0.09, 1.08, 0.03), none),
];

const VALVE_FLAMES: readonly BodyPart[] = [
    part(MOLTEN_MID, both((path, side) => shape([
        [side * 1.02, -0.26], [side * 1.38, -0.32], [side * 1.46, 0], [side * 1.38, 0.32], [side * 1.02, 0.26],
    ])(path)), { outline: MOLTEN_LINE, width: 0.65 }),
    part(MOLTEN_CORE, both((path, side) => shape([
        [side * 1.04, -0.13], [side * 1.32, -0.14], [side * 1.38, 0], [side * 1.32, 0.14], [side * 1.04, 0.13],
    ])(path)), none),
];

const UNCAST_CORE_PULSE: readonly BodyPart[] = [
    part(MOLTEN_CORE, (path) => {
        for (const a of [-1.05, 1.05, PI]) {
            along(path, a, [[0, -0.055], [0.54, -0.04], [0.64, 0], [0.54, 0.04], [0, 0.055]]);
        }
        discs([0, 0, 0.14])(path);
    }, none),
];

const UNCAST_HEAT_TICKS: readonly BodyPart[] = [
    part(MOLTEN_LINE, around(6, PI / 6, (path, a) => addLine(path, [at(a, 1.08), at(a, 1.28)])), { isLine: true, width: 1.05 }),
    part(MOLTEN_CORE, around(6, PI / 6, (path, a) => addLine(path, [at(a, 1.1), at(a, 1.26)])), { isLine: true, width: 0.52 }),
];

const HEATSINK_VORTEX: readonly BodyPart[] = [
    part(MOLTEN_CORE, around(4, 0, (path, a) => {
        path.moveTo(...at(a, 0.28));
        path.quadraticCurveTo(...at(a + 0.35, 0.22), ...at(a + 0.65, 0.1));
    }), { isLine: true, width: 0.52 }),
    part(MOLTEN_HOT, discs([0, 0, 0.12]), none),
];

/** Restrained static passive suction ring around an active Heat Sink (edge-compensated pull radius, zero fill so overlaps stay clean). */
const sinkRing: Surroundings = {
    radius: (size) => mobAuraRadius("heatsink", size),
    draw(ctx, radius) {
        const insetR = radius - 3;
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.setLineDash([24, 18]);
        // Subtle dark backing + pale copper dashed ring so it reads on all three grounds without clashing with warnings
        ctx.beginPath();
        ctx.arc(0, 0, insetR, 0, PI2);
        ctx.strokeStyle = "rgba(36, 26, 22, 0.34)";
        ctx.lineWidth = 6.5;
        ctx.stroke();
        ctx.strokeStyle = "rgba(236, 200, 142, 0.56)";
        ctx.lineWidth = 3.2;
        ctx.stroke();
        ctx.setLineDash([]);
        // Eight small inward chevron ticks strictly inside the exact pull radius
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
            const a = (i * PI2) / 8;
            const c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
            const tipR = insetR - 22, backR = insetR - 8;
            ctx.moveTo(backR * c - nx * 9, backR * s - ny * 9);
            ctx.lineTo(tipR * c, tipR * s);
            ctx.lineTo(backR * c + nx * 9, backR * s + ny * 9);
        }
        ctx.strokeStyle = "rgba(36, 26, 22, 0.38)";
        ctx.lineWidth = 5.5;
        ctx.stroke();
        ctx.strokeStyle = "rgba(236, 200, 142, 0.62)";
        ctx.lineWidth = 2.6;
        ctx.stroke();
        ctx.restore();
    },
};

function hammerParts(angle: number, mode: "normal" | "recover" | "down"): BodyPart[] {
    const ox = -0.46;
    const arm = rot(ox, 0, angle, [[-0.24, -0.22], [0.54, -0.22], [0.54, 0.22], [-0.24, 0.22]]);
    const groove = rot(ox, 0, angle, [[-0.1, -0.09], [0.38, -0.09], [0.38, 0.09], [-0.1, 0.09]]);
    const collar = rot(ox, 0, angle, [[0.34, -0.42], [0.58, -0.42], [0.58, 0.42], [0.34, 0.42]]);
    const head = rot(ox, 0, angle, [
        [0.44, -0.96], [0.54, -1.08], [0.94, -1.08], [1.02, -0.94],
        [1.02, 0.94], [0.94, 1.08], [0.54, 1.08], [0.44, 0.96],
    ]);
    const backBevel = rot(ox, 0, angle, [[0.52, -0.92], [0.7, -0.92], [0.7, 0.92], [0.52, 0.92]]);
    const face = rot(ox, 0, angle, [[0.72, -0.9], [0.96, -0.9], [0.96, 0.9], [0.72, 0.9]]);
    const hubRing = mode === "down" ? COPPER_DIM : COPPER;
    const hubPin = mode === "normal" ? MOLTEN_CORE : mode === "recover" ? COPPER_LIGHT : IRON_DARK;

    return [
        part(IRON_MID, shape(arm), { outline: INK }),
        part(IRON_DARK, shape(groove), none),
        part(IRON, shape(head), { outline: INK, width: 1.05 }),
        part(IRON_MID, shape(backBevel), none),
        part(mode === "down" ? COPPER_DIM : COPPER, shape(collar), { outline: INK, width: 0.78 }),
        ...(mode === "recover" ? [
            part(0x8a4722, shape(face), { outline: BROWN_DARK, width: 0.65 }),
            part(0x5c301a, shape(rot(ox, 0, angle, [[0.8, -0.7], [0.92, -0.7], [0.92, 0.7], [0.8, 0.7]])), none),
        ] : mode === "down" ? [
            part(IRON_DARK, shape(face), { outline: INK, width: 0.6 }),
            part(INK, (path) => {
                addLine(path, rot(ox, 0, angle, [[0.58, -0.45], [0.82, -0.1], [0.68, 0.2], [0.94, 0.52]]));
                addLine(path, rot(ox, 0, angle, [[0.82, -0.1], [0.98, -0.22]]));
            }, { isLine: true, width: 0.65 }),
        ] : []),
        // Heavy circular pivot hub sits on top of the arm base
        part(IRON, discs([ox, 0, 0.52]), { outline: INK }),
        part(hubRing, discs([ox, 0, 0.35]), { outline: INK, width: 0.75 }),
        part(hubPin, discs([ox, 0, 0.17]), { outline: mode === "normal" ? MOLTEN_LINE : INK, width: 0.6 }),
    ];
}

/** Seven First Forge mobs. */
export const FORGE = {
    // Heavy square iron foundry press with 4 bold corner guide pillars, front anvil lip (+x), and pulsing molten die core.
    moldpress: (): MobBody => ({
        reach: 1.38,
        parts: [
            // Front press clamp lip along +x so facing reads clearly without breaking the square outline
            part(COPPER, box(0.84, -0.44, 0.24, 0.88, 0.08), { outline: INK, width: 0.85 }),
            // Main heavy square press frame (slightly lighter steel face so 4 corner posts pop at 40px)
            part(IRON_MID, box(-0.96, -0.96, 1.92, 1.92, 0.2), { outline: INK, width: 1.05 }),
            // Recessed burnt-brown press cavity + inner cast-iron die bed
            part(BROWN, box(-0.68, -0.68, 1.36, 1.36, 0.14), { outline: INK, width: 0.8 }),
            part(IRON_LIGHT, box(-0.54, -0.54, 1.08, 1.08, 0.1), { outline: INK, width: 0.65 }),
            part(MOLTEN_OUT, box(-0.39, -0.39, 0.78, 0.78, 0.08), { outline: MOLTEN_LINE, width: 0.72 }),
            // Four prominent corner guide columns + dark center bolts
            part(IRON_LIGHT, discs([-0.78, -0.78, 0.25], [0.78, -0.78, 0.25], [-0.78, 0.78, 0.25], [0.78, 0.78, 0.25]), { outline: INK, width: 0.9 }),
            part(INK, discs([-0.78, -0.78, 0.11], [0.78, -0.78, 0.11], [-0.78, 0.78, 0.11], [0.78, 0.78, 0.11]), none),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            if (!calm) {
                const s = 0.93 + 0.09 * Math.sin(now * 0.008);
                ctx.scale(s, s);
            }
            paintParts(ctx, MOLDPRESS_CORE, border, colors);
            ctx.restore();
        },
    }),

    // Round foundry pouring ladle with ±y trunnion pivots and wide flaring +x pouring spout (`pour` = surging stream, `cool` = dark spout).
    slagladle: (action: string): MobBody => {
        const pour = action === "pour";
        const cool = action === "cool";
        return {
            reach: 1.72,
            parts: [
                // Side trunnion pivot lugs at ±y
                part(IRON, both((path, side) => path.roundRect(-0.24, side > 0 ? 0.78 : -1.16, 0.48, 0.38, 0.09)), { outline: INK, width: 0.9 }),
                part(cool ? COPPER_DIM : COPPER, both((path, side) => path.roundRect(-0.16, side > 0 ? 0.96 : -1.1, 0.32, 0.14, 0.04)), none),
                // Bold wide-flaring iron pouring spout (+x, matching approved sketch silhouette)
                part(IRON, shape([[0.5, -0.34], [1.62, -0.5], [1.68, 0], [1.62, 0.5], [0.5, 0.34]]), { outline: INK, width: 1.0 }),
                ...(cool ? [
                    // Dark cooled slag inside the spout (clearly inactive)
                    part(BROWN_DARK, shape([[0.58, -0.22], [1.52, -0.34], [1.56, 0], [1.52, 0.34], [0.58, 0.22]]), none),
                ] : [
                    part(MOLTEN_OUT, shape([[0.5, -0.24], [pour ? 1.64 : 1.54, pour ? -0.38 : -0.34], [pour ? 1.71 : 1.59, 0], [pour ? 1.64 : 1.54, pour ? 0.38 : 0.34], [0.5, 0.24]]), none),
                    part(MOLTEN_MID, shape([[0.48, -0.15], [pour ? 1.62 : 1.4, pour ? -0.28 : -0.22], [pour ? 1.68 : 1.46, 0], [pour ? 1.62 : 1.4, pour ? 0.28 : 0.22], [0.48, 0.15]]), none),
                ]),
                // Heavy round crucible drum
                part(IRON, discs([0, 0, 0.96]), { outline: INK, width: 1.05 }),
                part(cool ? IRON_DARK : BROWN, discs([0, 0, 0.78]), { outline: INK, width: 0.75 }),
                ...(cool ? [
                    part(BROWN_DARK, discs([0, 0, 0.62]), { outline: INK, width: 0.6 }),
                    part(IRON_MID, discs([0, 0, 0.38]), none),
                    part(0x823e1c, discs([0, 0, 0.18]), none),
                ] : [
                    part(MOLTEN_OUT, discs([0, 0, 0.65]), { outline: MOLTEN_LINE, width: 0.7 }),
                    part(MOLTEN_MID, discs([0.02, 0, 0.49]), none),
                ]),
            ],
            ...(cool ? {} : {
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    if (!calm) {
                        const s = pour ? 0.95 + 0.08 * Math.sin(now * 0.018) : 0.94 + 0.07 * Math.sin(now * 0.008);
                        ctx.scale(s, s);
                    }
                    paintParts(ctx, pour ? LADLE_CORE_POUR : LADLE_CORE_IDLE, border, colors);
                    ctx.restore();
                },
            }),
        };
    },

    // Swarm arrowhead cast-iron ingot; crisp dark border keeps overlapping packs cleanly separated while staying bright at 40px.
    cindermite: (): MobBody => ({
        reach: 1.46,
        parts: [
            part(IRON, shape([[1.4, 0], [0.22, -0.96], [-0.94, -0.8], [-0.48, 0], [-0.94, 0.8], [0.22, 0.96]]), { outline: INK, width: 0.96 }),
            part(COPPER, shape([[1.16, 0], [0.18, -0.76], [-0.66, -0.6], [-0.24, 0], [-0.66, 0.6], [0.18, 0.76]]), { outline: INK, width: 0.65 }),
            part(MOLTEN_OUT, shape([[0.86, 0], [0.06, -0.54], [-0.42, 0], [0.06, 0.54]]), none),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            if (!calm) {
                const s = 0.9 + 0.14 * Math.sin(now * 0.016);
                ctx.scale(s, s);
            }
            paintParts(ctx, MITE_CORE, border, colors);
            ctx.restore();
        },
    }),

    // Elite pivoting T-shaped forging hammer: round hub, stout arm, massive transverse anvil head (`recover` drooped, `down` staggered).
    forgehammer: (action: string): MobBody => {
        if (action === "recover") {
            return { reach: 1.72, parts: hammerParts(0.48, "recover") };
        }
        if (action === "down") {
            return { reach: 1.72, parts: hammerParts(-0.46, "down") };
        }
        return {
            reach: 1.52,
            parts: hammerParts(0, "normal"),
            overlay(ctx, border, now, colors, calm) {
                ctx.save();
                if (!calm) ctx.translate(0.03 * Math.sin(now * 0.009), 0);
                paintParts(ctx, HAMMER_FACE, border, colors);
                ctx.restore();
            },
        };
    },

    // Hexagonal bronze valve hub with 4 ports: ±x ports are OPEN and hot (matching server `angle` & `angle+π`), ±y ports are SHUT caps.
    conduitvalve: (): MobBody => ({
        reach: 1.5,
        parts: [
            // Closed capped valve ports on ±y
            part(IRON, both((path, side) => path.roundRect(-0.28, side > 0 ? 0.62 : -1.12, 0.56, 0.5, 0.08)), { outline: INK, width: 0.9 }),
            part(BROWN, both((path, side) => path.roundRect(-0.35, side > 0 ? 1.0 : -1.18, 0.7, 0.18, 0.05)), { outline: INK, width: 0.78 }),
            // Open flared flame nozzles on ±x
            part(IRON, both((path, side) => shape([
                [side * 0.64, -0.3], [side * 1.24, -0.44], [side * 1.24, 0.44], [side * 0.64, 0.3],
            ])(path)), { outline: INK, width: 0.95 }),
            part(COPPER, both((path, side) => path.roundRect(side > 0 ? 0.72 : -0.94, -0.35, 0.22, 0.7, 0.05)), { outline: INK, width: 0.7 }),
            part(MOLTEN_OUT, both((path, side) => path.roundRect(side > 0 ? 0.98 : -1.32, -0.32, 0.34, 0.64, 0.06)), { outline: MOLTEN_LINE, width: 0.65 }),
            // Heavy hexagonal bronze manifold body
            part(IRON, (path) => addPolygon(path, 0, 0, 6, 0, 0.94), { outline: INK, width: 1.05 }),
            part(COPPER, (path) => addPolygon(path, 0, 0, 6, 0, 0.77), { outline: INK, width: 0.78 }),
            part(COPPER_LIGHT, (path) => addPolygon(path, 0, 0, 6, 0, 0.54), none),
            // Central spindle + glowing valve gate bar aligned along the active ±x open axis
            part(IRON, discs([0, 0, 0.36]), { outline: INK, width: 0.85 }),
            part(MOLTEN_MID, box(-0.52, -0.11, 1.04, 0.22, 0.06), { outline: MOLTEN_LINE, width: 0.65 }),
            part(MOLTEN_CORE, discs([0, 0, 0.13]), none),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            if (!calm) {
                const s = 0.95 + 0.07 * Math.sin(now * 0.016);
                ctx.scale(s, 1);
            }
            paintParts(ctx, VALVE_FLAMES, border, colors);
            ctx.restore();
        },
    }),

    // Rough-cast grey-iron tank blank with mold sprue lugs and glowing 3-branch Y-seams (`overheat` glows incandescent all over).
    uncast: (action: string): MobBody => {
        const hot = action === "overheat";
        return {
            reach: 1.56,
            parts: [
                // Top & bottom casting-mold parting flange lugs (separates silhouette from smooth player/fallen tanks)
                part(hot ? MOLTEN_OUT : IRON_MID, both((path, side) => path.roundRect(-0.22, side > 0 ? 0.76 : -1.04, 0.44, 0.28, 0.06)), { outline: hot ? MOLTEN_LINE : INK, width: 0.88 }),
                // Stubby raw-cast unbored barrel block (+x) with mold collar and hot sprue channel
                part(hot ? MOLTEN_MID : 0x76706d, box(0.5, -0.34, 0.98, 0.68, 0.08), { outline: hot ? MOLTEN_LINE : INK, width: 0.95 }),
                part(hot ? MOLTEN_OUT : IRON, box(0.76, -0.41, 0.22, 0.82, 0.05), { outline: hot ? MOLTEN_LINE : INK, width: 0.8 }),
                part(hot ? MOLTEN_HOT : MOLTEN_MID, box(0.62, -0.1, 0.82, 0.2, 0.04), { outline: MOLTEN_LINE, width: 0.55 }),
                // Faceted 12-sided rough cast-iron blank hull (crisp raw cast-steel grey so it separates cleanly from ashkiln ground)
                part(hot ? MOLTEN_MID : 0x87817d, (path) => addPolygon(path, 0, 0, 12, PI / 12, 0.96), { outline: hot ? MOLTEN_LINE : INK, width: 1.05 }),
                part(hot ? MOLTEN_CORE : 0x6f6966, (path) => addPolygon(path, 0, 0, 12, PI / 12, 0.74), { outline: hot ? MOLTEN_OUT : IRON, width: 0.72 }),
                // Three-branch molten casting parting seams (Y-fissure matching sketch)
                part(hot ? MOLTEN_HOT : MOLTEN_OUT, (path) => {
                    for (const a of [-1.05, 1.05, PI]) {
                        along(path, a, [[0, -0.13], [0.72, -0.09], [0.88, 0], [0.72, 0.09], [0, 0.13]]);
                    }
                    discs([0, 0, 0.24])(path);
                }, { outline: hot ? MOLTEN_MID : MOLTEN_LINE, width: 0.5 }),
                ...(!hot ? [
                    part(MOLTEN_MID, (path) => {
                        for (const a of [-1.05, 1.05, PI]) {
                            along(path, a, [[0, -0.075], [0.64, -0.05], [0.76, 0], [0.64, 0.05], [0, 0.075]]);
                        }
                        discs([0, 0, 0.18])(path);
                    }, none),
                ] : [
                    part(0xffffff, discs([0, 0, 0.17]), none),
                ]),
            ],
            overlay(ctx, border, now, colors, calm) {
                ctx.save();
                if (hot) {
                    if (!calm) {
                        const s = 0.97 + 0.06 * Math.sin(now * 0.018);
                        ctx.scale(s, s);
                    }
                    paintParts(ctx, UNCAST_HEAT_TICKS, border, colors);
                } else {
                    if (!calm) {
                        const s = 0.92 + 0.1 * Math.sin(now * 0.009);
                        ctx.scale(s, s);
                    }
                    paintParts(ctx, UNCAST_CORE_PULSE, border, colors);
                }
                ctx.restore();
            },
        };
    },

    // 12-tooth finned copper radiator furnace with restrained 480 suction ring (`down` dims core & drops suction ring).
    heatsink: (action: string): MobBody => {
        const down = action === "down";
        return {
            reach: 1.28,
            ...(down ? {} : { around: sinkRing }),
            parts: [
                // 12 chunky copper cooling fins
                part(down ? COPPER_DIM : COPPER, around(12, 0, (path, a) =>
                    along(path, a, [[0.72, -0.14], [1.18, -0.1], [1.18, 0.1], [0.72, 0.14]])
                ), { outline: INK, width: 0.85 }),
                // Copper outer rim + burnt-brown radiator drum
                part(down ? COPPER_DIM : COPPER_LIGHT, discs([0, 0, 0.9]), { outline: INK, width: 1.0 }),
                part(down ? BROWN_DARK : BROWN, discs([0, 0, 0.72]), { outline: INK, width: 0.78 }),
                // Dark iron inner intake throat
                part(IRON, discs([0, 0, 0.48]), { outline: INK, width: 0.78 }),
                ...(down ? [
                    part(IRON_DARK, discs([0, 0, 0.34]), none),
                    part(INK, (path) => {
                        addLine(path, [[-0.24, -0.24], [0.24, 0.24]]);
                        addLine(path, [[0.24, -0.24], [-0.24, 0.24]]);
                    }, { isLine: true, width: 0.72 }),
                ] : [
                    part(MOLTEN_OUT, discs([0, 0, 0.35]), { outline: MOLTEN_LINE, width: 0.65 }),
                    part(MOLTEN_MID, discs([0, 0, 0.24]), none),
                ]),
            ],
            ...(down ? {} : {
                overlay(ctx, border, now, colors, calm) {
                    ctx.save();
                    if (!calm) ctx.rotate((now * 0.0028) % PI2);
                    paintParts(ctx, HEATSINK_VORTEX, border, colors);
                    ctx.restore();
                },
            }),
        };
    },
};

export const FORGE_LOOKS = {
    slagladle: ["pour", "cool"],
    forgehammer: ["recover", "down"],
    uncast: ["overheat"],
    heatsink: ["down"],
} as const satisfies Record<string, readonly string[]>;

/** Breakable, drive-through Mold Press cooled slag slab (exact 260 × 150 OBB in unit circumradius space). */
export function forgeSlab(): MobBody {
    const { length, width } = EXPEDITION.mobMoves.moldpress;
    const d = Math.hypot(length, width);
    const hl = length / d;
    const hw = width / d;
    // Slight inset keeps the outline strictly within the exact 260 x 150 bullet-blocking OBB
    const il = hl - 0.025;
    const iw = hw - 0.025;
    return {
        reach: 1.06,
        parts: [
            // Chipped porous cooled-slag slab matching the exact 260 x 150 footprint
            part(0x524843, shape([
                [-il + 0.08, -iw], [il - 0.08, -iw], [il, -iw + 0.08], [il, iw - 0.08],
                [il - 0.08, iw], [-il + 0.08, iw], [-il, iw - 0.08], [-il, -iw + 0.08],
            ]), { outline: INK, width: 0.95 }),
            // Recessed mold-frame step marks showing it was stamped by a Mold Press (and clearly low/passable)
            part(0x746860, box(-il + 0.08, -iw + 0.07, (il - 0.08) * 2, (iw - 0.07) * 2, 0.04), { outline: IRON_DARK, width: 0.55 }),
            // Broken crusted slag sub-plates + corner mold-pin indents
            part(0x8a7d75, shape([
                [-0.66, -0.34], [-0.08, -0.36], [-0.18, -0.02], [-0.58, 0.06],
            ]), none),
            part(0x80726b, shape([
                [0.14, -0.32], [0.68, -0.28], [0.62, 0.14], [0.22, 0.04],
            ]), none),
            part(0x4f4540, shape([
                [-0.56, 0.14], [0.06, 0.08], [0.54, 0.24], [0.44, 0.36], [-0.46, 0.35],
            ]), none),
            // Deep cooling fracture seams showing it can be shattered by gunfire
            part(INK, (path) => {
                addLine(path, [[-0.78, -0.18], [-0.26, 0.02], [0.16, -0.12], [0.76, 0.12]]);
                addLine(path, [[-0.26, 0.02], [-0.4, 0.42]]);
                addLine(path, [[0.16, -0.12], [0.08, -0.42]]);
                addLine(path, [[0.16, -0.12], [0.36, 0.4]]);
            }, { isLine: true, width: 0.78 }),
            // Warm residual cooling ember inside the deepest central crack (separates from grey walls & team-bordered steel slabs)
            part(MOLTEN_OUT, (path) => {
                addLine(path, [[-0.26, 0.02], [0.16, -0.12]]);
                addLine(path, [[0.02, -0.07], [0.14, 0.14]]);
            }, { isLine: true, width: 0.52 }),
            part(MOLTEN_MID, (path) => {
                addLine(path, [[-0.18, -0.01], [0.1, -0.1]]);
            }, { isLine: true, width: 0.24 }),
            part(IRON_DARK, discs([-0.68, -0.34, 0.06], [0.68, -0.34, 0.06], [-0.68, 0.34, 0.06], [0.68, 0.34, 0.06]), none),
        ],
    };
}

/** Four First Forge mob projectiles (registered in `mobRounds.ts`). */
export const FORGE_ROUNDS = {
    // Slag Ladle lobbed over-wall molten droplet (scales 14s -> 28s -> 14s in flight)
    droplet: (): MobBody => ({
        reach: 1.48,
        parts: [
            part(MOLTEN_OUT, discs([-1.18, -0.26, 0.2], [-1.06, 0.34, 0.16]), { outline: MOLTEN_LINE, width: 0.75 }),
            part(MOLTEN_OUT, (path) => {
                path.moveTo(1.1, 0);
                path.bezierCurveTo(1.08, -0.92, -0.06, -1.04, -0.78, -0.44);
                path.quadraticCurveTo(-1.24, -0.08, -1.34, 0);
                path.quadraticCurveTo(-1.24, 0.08, -0.78, 0.44);
                path.bezierCurveTo(-0.06, 1.04, 1.08, 0.92, 1.1, 0);
                path.closePath();
            }, { outline: MOLTEN_LINE, width: 1.0 }),
            part(MOLTEN_MID, (path) => {
                path.moveTo(0.86, 0);
                path.bezierCurveTo(0.82, -0.66, -0.02, -0.74, -0.58, -0.26);
                path.lineTo(-0.92, 0);
                path.lineTo(-0.58, 0.26);
                path.bezierCurveTo(-0.02, 0.74, 0.82, 0.66, 0.86, 0);
                path.closePath();
            }, none),
            part(MOLTEN_CORE, discs([0.24, -0.14, 0.34]), none),
            part(MOLTEN_HOT, discs([0.36, -0.2, 0.14]), none),
        ],
    }),

    // Uncast heavy molten cannon shell (radius 26s): armored iron collar cradling a blazing molten core
    molten: (): MobBody => ({
        reach: 1.38,
        parts: [
            part(IRON, both((path, side) => shape([
                [-0.36, side * 0.56], [-1.22, side * 0.86], [-0.94, side * 0.36], [-1.24, side * 0.18], [-0.56, side * 0.22],
            ])(path)), { outline: INK, width: 0.85 }),
            part(MOLTEN_OUT, discs([0.08, 0, 1.0]), { outline: MOLTEN_LINE, width: 1.0 }),
            part(IRON, (path) => {
                path.moveTo(0.08 + 1.02 * Math.cos(1.85), 1.02 * Math.sin(1.85));
                path.arc(0.08, 0, 1.02, 1.85, PI2 - 1.85);
                path.arc(0.08, 0, 0.66, PI2 - 1.85, 1.85, true);
                path.closePath();
            }, { outline: INK, width: 0.85 }),
            part(MOLTEN_MID, discs([0.18, 0, 0.74]), none),
            part(MOLTEN_CORE, discs([0.34, 0, 0.44]), none),
            part(MOLTEN_HOT, discs([0.46, -0.1, 0.18]), none),
        ],
    }),

    // Uncast side-ejected smaller slag chunk (radius 14s): craggy dark-iron shard with glowing orange edge
    slag: (): MobBody => ({
        reach: 1.34,
        parts: [
            part(IRON, shape([
                [1.22, -0.12], [0.56, -0.84], [-0.46, -0.92], [-1.14, -0.34],
                [-0.86, 0.58], [0.06, 0.94], [0.92, 0.56],
            ]), { outline: INK, width: 1.0 }),
            part(BROWN, shape([[0.74, -0.06], [0.22, -0.62], [-0.56, -0.52], [-0.44, 0.32], [0.34, 0.48]]), none),
            part(MOLTEN_OUT, shape([[1.08, -0.08], [0.52, -0.58], [0.16, -0.18], [0.42, 0.42], [0.84, 0.36]]), none),
            part(MOLTEN_MID, shape([[0.94, -0.04], [0.52, -0.32], [0.38, 0.08], [0.68, 0.22]]), none),
        ],
    }),

    // Conduit Valve & Heat Sink slow floating furnace spark (speed 9): crisp 4-point ember star stretched along +x
    spark: (): MobBody => ({
        reach: 1.48,
        parts: [
            part(MOLTEN_OUT, shape([
                [1.42, 0], [0.36, -0.32], [0, -1.06], [-0.34, -0.32],
                [-1.16, 0], [-0.34, 0.32], [0, 1.06], [0.36, 0.32],
            ]), { outline: MOLTEN_LINE, width: 1.0 }),
            part(MOLTEN_MID, shape([
                [1.04, 0], [0.26, -0.24], [0, -0.74], [-0.24, -0.24],
                [-0.82, 0], [-0.24, 0.24], [0, 0.74], [0.26, 0.24],
            ]), none),
            part(MOLTEN_CORE, shape([[0.58, 0], [0.08, -0.32], [-0.4, 0], [0.08, 0.32]]), none),
            part(MOLTEN_HOT, discs([0.08, 0, 0.14]), none),
        ],
    }),
} satisfies Record<string, () => MobBody>;

const slagTrails = new Map<string, MobBody>();

/** Cached live molten slag band for Slag Ladle Pour & Forge Hammer MoltenWave (`ground:burn:110`), strictly inside `[0, length] × [-width/2, +width/2]`. */
export function forgeSlagTrail(length: number, width: number): MobBody {
    const len = Math.max(8, Math.round(length / 4) * 4);
    const w = Math.max(16, Math.round(width));
    const key = `${len}:${w}`;
    let body = slagTrails.get(key);
    if (body) return body;
    if (slagTrails.size >= 64) slagTrails.clear();

    const half = w * 0.5;
    const inset = Math.min(4, half * 0.14);
    const ih = half - inset;
    const ilen = Math.max(4, len - inset * 2);
    const steps = Math.max(2, Math.round(len / 56));

    const ribbon = (amp: number, seed: number): [number, number][] => {
        const top: [number, number][] = [], bot: [number, number][] = [];
        for (let i = 0; i <= steps; i++) {
            const x = inset + (ilen * i) / steps;
            const endScale = i === 0 || i === steps ? 0.55 : 1;
            const waveA = 0.8 + 0.2 * Math.sin(i * 1.9 + seed);
            const waveB = 0.8 + 0.2 * Math.cos(i * 2.3 + seed * 1.7);
            top.push([x, -amp * endScale * waveA]);
            bot.push([x, amp * endScale * waveB]);
        }
        return [...top, ...bot.reverse()];
    };

    body = {
        reach: 1,
        parts: [
            // Exact rectangular slag footprint with crisp dark burnt-iron outline (#6e2410)
            part(MOLTEN_OUT, box(inset, -ih, ilen, ih * 2, Math.min(10, ih * 0.28)), { outline: MOLTEN_LINE, width: 0.95 }),
            // Mid orange molten flow stream strictly inside
            part(MOLTEN_MID, shape(ribbon(ih * 0.72, 1.1)), none),
            // Hot golden center vein
            part(MOLTEN_CORE, shape(ribbon(ih * 0.34, 3.7)), none),
            // Cooled dark slag crust flecks along the edges (reads immediately as boiling slag, not red warning or yellow pool)
            part(MOLTEN_LINE, (path) => {
                const flecks = Math.max(2, Math.floor(len / 75));
                for (let i = 1; i <= flecks; i++) {
                    const x = inset + (ilen * i) / (flecks + 1);
                    const side = i % 2 ? 1 : -1;
                    const y = side * ih * 0.72;
                    addPolygon(path, x, y, 5, i * 1.1, Math.min(9, ih * 0.18));
                }
            }, none),
        ],
    };
    slagTrails.set(key, body);
    return body;
}
