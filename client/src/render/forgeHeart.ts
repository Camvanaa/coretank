import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { addLine } from "./groundShapes";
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
const wedge = (path: Path2D, angle: number, rIn: number, rOut: number, half: number): void => {
    path.moveTo(...at(angle - half, rOut));
    path.arc(0, 0, rOut, angle - half, angle + half);
    path.arc(0, 0, rIn, angle + half, angle - half, true);
    path.closePath();
};

// Shared First Forge flat palette (zero gradients, zero shadowBlur).
const IRON = 0x453d3a;
const IRON_DEEP = 0x322b28;
const CHAR = 0x5e4636;
const COPPER = 0xb8752f;
const COPPER_LIGHT = 0xe0a85a;
const COPPER_DIM = 0x7a593c;
const COPPER_DIM_LIGHT = 0x997652;
const METAL_LINE = 0x241a16;

const MOLTEN_OUT = 0xd9602b;
const MOLTEN_MID = 0xffa53a;
const MOLTEN_CORE = 0xffe07a;
const MOLTEN_HOT = 0xfff6d1;
const MOLTEN_LINE = 0x6e2410;
const EMBER_DIM = 0x8a3c1d;

const ASH_LIGHT = 0xbeb7b1;
const ASH_MID = 0x8c837c;

const WARN = "#f14e54";
const WARN_LINE = "#8a1e22";
const LIVE_OUT = "#d9602b";
const LIVE_MID = "#ffa53a";
const LIVE_CORE = "#ffe07a";
const LIVE_LINE = "#6e2410";
const SAFE_DARK = "#174a1c";
const SAFE_MID = "#67eb58";
const SAFE_LIGHT = "#eaffdf";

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
const HEART_CORE_IDLE: readonly BodyPart[] = [
    part(MOLTEN_CORE, discs([0, 0, 0.3]), none),
    part(MOLTEN_HOT, discs([0, 0, 0.16]), none),
];

const HEART_CORE_INTAKE: readonly BodyPart[] = [
    part(MOLTEN_CORE, discs([0, 0, 0.25]), none),
    part(MOLTEN_HOT, discs([0, 0, 0.13]), none),
];

const HEART_INTAKE_PULL: readonly BodyPart[] = [
    // Bold inward suction chevrons around the furnace core + outer intake arcs along ±y
    part(MOLTEN_LINE, around(4, 0, (path, a) => {
        const c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
        addLine(path, [
            [0.92 * c - 0.16 * nx, 0.92 * s - 0.16 * ny],
            [0.64 * c, 0.64 * s],
            [0.92 * c + 0.16 * nx, 0.92 * s + 0.16 * ny],
        ]);
    }), { isLine: true, width: 1.25 }),
    part(MOLTEN_CORE, around(4, 0, (path, a) => {
        const c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
        addLine(path, [
            [0.92 * c - 0.16 * nx, 0.92 * s - 0.16 * ny],
            [0.64 * c, 0.64 * s],
            [0.92 * c + 0.16 * nx, 0.92 * s + 0.16 * ny],
        ]);
    }), { isLine: true, width: 0.65 }),
    part(MOLTEN_CORE, (path) => {
        for (const base of [0, PI]) {
            path.moveTo(...at(base - 0.34, 1.18));
            path.arc(0, 0, 1.18, base - 0.34, base + 0.34);
        }
    }, { isLine: true, width: 0.85 }),
];

const HEART_OVERLOAD_FLARE: readonly BodyPart[] = [
    part(MOLTEN_CORE, discs([0, 0, 0.4]), none),
    part(MOLTEN_HOT, discs([0, 0, 0.24]), none),
    // Bold cardinal flare spikes bursting out through the four widened split seams
    part(MOLTEN_CORE, around(4, 0, (path, a) =>
        along(path, a, [[0.84, -0.17], [1.34, 0], [0.84, 0.17], [0.98, 0]])
    ), { outline: MOLTEN_LINE, width: 0.72 }),
];

// Flat ash-smoke venting puffs along the four cardinal seams during 60-tick `rest`.
const HEART_REST_SMOKE: readonly BodyPart[] = [
    part(ASH_LIGHT, around(4, 0, (path, a) => {
        const c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
        const p = (u: number, v: number): [number, number] => [u * c - v * nx, u * s - v * ny];
        path.moveTo(...p(0.66, -0.12));
        path.quadraticCurveTo(...p(0.92, -0.28), ...p(1.16, -0.15));
        path.quadraticCurveTo(...p(1.38, 0), ...p(1.16, 0.16));
        path.quadraticCurveTo(...p(0.92, 0.29), ...p(0.66, 0.12));
        path.closePath();
    }), { outline: IRON, width: 0.7 }),
    part(ASH_MID, around(4, 0, (path, a) => discs([...at(a, 0.98), 0.11])(path)), none),
];

const VENT_BLADES: readonly BodyPart[] = [
    // Slim dark-iron turbine spokes that spin without hiding the bright glowing target core
    part(IRON_DEEP, around(4, PI / 4, (path, a) =>
        along(path, a, [[0.14, -0.075], [0.66, -0.055], [0.66, 0.055], [0.14, 0.075]])
    ), { outline: METAL_LINE, width: 0.55 }),
    part(COPPER_LIGHT, discs([0, 0, 0.17]), { outline: METAL_LINE, width: 0.65 }),
    part(MOLTEN_HOT, discs([0, 0, 0.08]), none),
];

const VENT_SUCTION_TICKS: readonly BodyPart[] = [
    // Bold bright twin inward suction chevrons outside the +x mouth so both vents jump out at any Boss zoom
    part(MOLTEN_LINE, (path) => {
        addLine(path, [[1.38, -0.34], [1.08, 0], [1.38, 0.34]]);
        addLine(path, [[1.64, -0.24], [1.4, 0], [1.64, 0.24]]);
    }, { isLine: true, width: 1.35 }),
    part(MOLTEN_CORE, (path) => {
        addLine(path, [[1.38, -0.34], [1.08, 0], [1.38, 0.34]]);
        addLine(path, [[1.64, -0.24], [1.4, 0], [1.64, 0.24]]);
    }, { isLine: true, width: 0.7 }),
];

/** Boss Heart of the Forge (`forgeheart`) and its destructible Intake Vent (`vent`). */
export const FORGE_HEART = {
    // Monumental circular crucible core + four split golden-bronze petals + four long diagonal casting arms (mobs.png row 3 rightmost).
    forgeheart: (action: string): MobBody => {
        const intake = action === "intake";
        const overload = action === "overload";
        const rest = action === "rest";
        const petalFill = rest ? COPPER_DIM : COPPER;
        const petalBevel = rest ? COPPER_DIM_LIGHT : COPPER_LIGHT;
        const petalIn = overload ? 0.68 : 0.63;
        const petalOut = overload ? 1.06 : 0.99;
        const petalHalf = overload ? 0.52 : 0.64;

        return {
            reach: 1.58,
            parts: [
                // 1. Four long heavy diagonal casting arms (45°, 135°, 225°, 315°) matching mobs.png proportions
                part(CHAR, around(4, PI / 4, (path, a) =>
                    along(path, a, [[0.62, -0.21], [1.48, -0.22], [1.54, -0.15], [1.54, 0.15], [1.48, 0.22], [0.62, 0.21]])
                ), { outline: METAL_LINE, width: 0.98 }),
                part(IRON, around(4, PI / 4, (path, a) =>
                    along(path, a, [[0.68, -0.15], [1.1, -0.16], [1.1, 0.16], [0.68, 0.15]])
                ), none),
                // Iconic glowing molten-orange casting tip blocks on all four arms (cooled dark iron in `rest`, white-gold in `overload`)
                ...(rest ? [
                    part(IRON_DEEP, around(4, PI / 4, (path, a) =>
                        along(path, a, [[1.12, -0.16], [1.48, -0.16], [1.48, 0.16], [1.12, 0.16]])
                    ), { outline: METAL_LINE, width: 0.65 }),
                ] : overload ? [
                    part(MOLTEN_OUT, around(4, PI / 4, (path, a) =>
                        along(path, a, [[0.92, -0.17], [1.51, -0.17], [1.51, 0.17], [0.92, 0.17]])
                    ), { outline: MOLTEN_LINE, width: 0.7 }),
                    part(MOLTEN_MID, around(4, PI / 4, (path, a) =>
                        along(path, a, [[0.98, -0.12], [1.47, -0.12], [1.47, 0.12], [0.98, 0.12]])
                    ), none),
                    part(MOLTEN_CORE, around(4, PI / 4, (path, a) =>
                        along(path, a, [[1.08, -0.07], [1.42, -0.07], [1.42, 0.07], [1.08, 0.07]])
                    ), none),
                ] : [
                    part(MOLTEN_OUT, around(4, PI / 4, (path, a) =>
                        along(path, a, [[1.1, -0.16], [1.49, -0.16], [1.49, 0.16], [1.1, 0.16]])
                    ), { outline: MOLTEN_LINE, width: 0.7 }),
                    part(MOLTEN_MID, around(4, PI / 4, (path, a) =>
                        along(path, a, [[1.16, -0.095], [1.43, -0.095], [1.43, 0.095], [1.16, 0.095]])
                    ), none),
                ]),

                // 2. Heavy circular iron furnace drum (exact r = 1.0 collision boundary)
                part(IRON, discs([0, 0, 1.0]), { outline: METAL_LINE }),
                // Inner molten / charred chamber visible through the four cardinal split seams
                part(rest ? IRON_DEEP : overload ? MOLTEN_MID : CHAR, discs([0, 0, 0.93]), none),
                ...(overload ? [
                    part(MOLTEN_CORE, around(4, 0, (path, a) =>
                        along(path, a, [[0.48, -0.14], [0.98, -0.11], [0.98, 0.11], [0.48, 0.14]])
                    ), none),
                ] : rest ? [] : [
                    part(MOLTEN_OUT, around(4, 0, (path, a) =>
                        along(path, a, [[0.54, -0.09], [0.95, -0.075], [0.95, 0.075], [0.54, 0.09]])
                    ), none),
                    part(MOLTEN_MID, around(4, 0, (path, a) =>
                        along(path, a, [[0.56, -0.045], [0.91, -0.035], [0.91, 0.035], [0.56, 0.045]])
                    ), none),
                ]),

                // 3. Side intake port bays along ±90° (cleanly tucked in normal; flared flaming bays during `intake`)
                ...(intake ? [
                    part(MOLTEN_OUT, both((path, side) => wedge(path, side * PI / 2, 0.56, 1.08, 0.36)), { outline: MOLTEN_LINE, width: 0.78 }),
                    part(MOLTEN_MID, both((path, side) => wedge(path, side * PI / 2, 0.62, 1.04, 0.25)), none),
                    part(MOLTEN_CORE, both((path, side) => wedge(path, side * PI / 2, 0.66, 1.0, 0.14)), none),
                    // Heavy retracted dark-iron blast shutters pushed wide beside the open ±90° vent ports
                    part(IRON_DEEP, both((path, side) => {
                        for (const off of [-0.41, 0.41]) wedge(path, side * PI / 2 + off, 0.84, 1.11, 0.1);
                    }), { outline: METAL_LINE, width: 0.75 }),
                ] : []),

                // 4. Four monumental split golden-bronze shell petals (clean and readable even at 40px)
                part(petalFill, around(4, PI / 4, (path, a) => wedge(path, a, petalIn, petalOut, petalHalf)), { outline: METAL_LINE, width: 0.94 }),
                part(petalBevel, around(4, PI / 4, (path, a) => wedge(path, a, petalIn + 0.07, petalOut - 0.07, petalHalf - 0.08)), none),

                // 5. Recessed furnace crucible collar and blazing central heart
                part(rest ? IRON : overload ? MOLTEN_LINE : CHAR, discs([0, 0, overload ? 0.69 : 0.65]), { outline: METAL_LINE, width: 0.92 }),
                ...(rest ? [
                    // Cooled dark slag core with cracked crust and tiny dying ember center
                    part(IRON_DEEP, discs([0, 0, 0.54]), { outline: METAL_LINE, width: 0.78 }),
                    part(CHAR, (path) => {
                        addLine(path, [[-0.38, -0.18], [-0.06, 0.04], [0.24, -0.14], [0.42, 0.12]]);
                        addLine(path, [[-0.06, 0.04], [-0.22, 0.36]]);
                        addLine(path, [[0.14, 0.06], [0.28, 0.34]]);
                    }, { isLine: true, width: 0.75 }),
                    part(EMBER_DIM, discs([0, 0, 0.2]), none),
                ] : overload ? [
                    part(MOLTEN_OUT, discs([0, 0, 0.62]), none),
                    part(MOLTEN_MID, discs([0, 0, 0.51]), none),
                ] : [
                    part(MOLTEN_OUT, discs([0, 0, 0.56]), { outline: MOLTEN_LINE, width: 0.72 }),
                    part(MOLTEN_MID, discs([0, 0, 0.43]), none),
                ]),
            ],
            overlay(ctx, border, now, colors, calm) {
                if (rest) {
                    ctx.save();
                    if (!calm) {
                        const puff = 0.94 + 0.08 * Math.sin(now * 0.008);
                        ctx.scale(puff, puff);
                    }
                    paintParts(ctx, HEART_REST_SMOKE, border, colors);
                    ctx.restore();
                    return;
                }
                if (overload) {
                    ctx.save();
                    if (!calm) {
                        const s = 0.96 + 0.07 * Math.sin(now * 0.018);
                        ctx.scale(s, s);
                    }
                    paintParts(ctx, HEART_OVERLOAD_FLARE, border, colors);
                    ctx.restore();
                    return;
                }
                if (intake) {
                    paintParts(ctx, HEART_CORE_INTAKE, border, colors);
                    ctx.save();
                    if (!calm) {
                        const pull = 1.05 - 0.11 * ((now * 0.0018) % 1);
                        ctx.scale(pull, pull);
                    }
                    paintParts(ctx, HEART_INTAKE_PULL, border, colors);
                    ctx.restore();
                    return;
                }
                ctx.save();
                if (!calm) {
                    const s = 0.95 + 0.06 * Math.sin(now * 0.006);
                    ctx.scale(s, s);
                }
                paintParts(ctx, HEART_CORE_IDLE, border, colors);
                ctx.restore();
            },
        };
    },

    // High-contrast destructible Intake Vent mounted on the Boss flanks (+x points outward away from the Boss shell).
    vent: (): MobBody => ({
        reach: 1.66,
        parts: [
            // Heavy dark-iron base collar visually separating the Vent from the Boss bronze shell
            part(IRON_DEEP, box(-0.96, -0.84, 0.94, 1.68, 0.18), { outline: METAL_LINE, width: 1.0 }),
            part(IRON, box(-0.82, -0.62, 0.62, 1.24, 0.12), none),
            // Twin bright flared intake cowl ears framing the shootable mouth
            part(COPPER_LIGHT, both((path, side) => shape([
                [-0.16, side * 0.78], [0.46, side * 1.18], [1.14, side * 0.92], [0.98, side * 0.64], [0.36, side * 0.76],
            ])(path)), { outline: METAL_LINE, width: 0.95 }),
            // Crisp dark-outlined outer target ring protruding outward (+x)
            part(IRON, discs([0.26, 0, 0.96]), { outline: METAL_LINE, width: 1.05 }),
            part(COPPER_LIGHT, discs([0.26, 0, 0.84]), { outline: METAL_LINE, width: 0.75 }),
            // Large, blazing white-gold molten target throat (immediately reads as shootable weak point)
            part(MOLTEN_OUT, discs([0.28, 0, 0.72]), { outline: MOLTEN_LINE, width: 0.85 }),
            part(MOLTEN_MID, discs([0.28, 0, 0.58]), none),
            part(MOLTEN_CORE, discs([0.28, 0, 0.43]), none),
            part(MOLTEN_HOT, discs([0.28, 0, 0.24]), none),
        ],
        overlay(ctx, border, now, colors, calm) {
            ctx.save();
            ctx.translate(0.28, 0);
            ctx.rotate(calm ? 0.35 : (now * 0.0075) % PI2);
            paintParts(ctx, VENT_BLADES, border, colors);
            ctx.restore();

            ctx.save();
            if (!calm) ctx.translate(-0.14 * ((now * 0.0022) % 1), 0);
            paintParts(ctx, VENT_SUCTION_TICKS, border, colors);
            ctx.restore();
        },
    }),
};

export const FORGE_HEART_LOOKS = {
    forgeheart: ["intake", "overload", "rest"],
} as const satisfies Record<string, readonly string[]>;

const pourTrails = new Map<string, MobBody>();

/** Cached residual molten cross channel for Heart of the Forge PourCross (`ground:burn:180`), exact `[0, length] × [-width/2, +width/2]`. */
export function forgePourTrail(length: number, width: number): MobBody {
    const len = Math.max(12, Math.round(length / 4) * 4);
    const w = Math.max(16, Math.round(width));
    const key = `${len}:${w}`;
    let body = pourTrails.get(key);
    if (body) return body;
    if (pourTrails.size >= 64) pourTrails.clear();

    const half = w * 0.5;
    const inset = Math.min(5, half * 0.14);
    const ih = half - inset;
    const ilen = Math.max(4, len - inset * 2);
    const rOut = Math.min(12, ih * 0.22);
    const midH = ih * 0.62;
    const coreH = ih * 0.24;
    const steps = Math.max(2, Math.floor(len / 130));

    body = {
        reach: 1,
        parts: [
            // Exact outer burning boundary: dark charred slag outline + #d9602b molten bed
            part(MOLTEN_OUT, box(inset, -ih, ilen, ih * 2, rOut), { outline: MOLTEN_LINE, width: 1.0 }),
            // Cooled dark crust blocks gripping the edges so residual channels differ from live beams and yellow molten pools
            part(IRON, (path) => {
                for (let i = 0; i < steps; i++) {
                    const x0 = inset + 22 + (i * (ilen - 44)) / steps;
                    const segW = Math.min(44, Math.max(16, (ilen - 44) / (steps * 2.2)));
                    const side = i % 2 ? 1 : -1;
                    path.roundRect(x0, side > 0 ? ih - 14 : -ih + 2, segW, 12, 4);
                }
            }, { outline: MOLTEN_LINE, width: 0.45 }),
            // Hot mid stream (#ffa53a) and blazing core strip (#ffe07a)
            part(MOLTEN_MID, box(inset + 8, -midH, Math.max(4, ilen - 16), midH * 2, Math.min(8, midH * 0.25)), none),
            part(MOLTEN_CORE, box(inset + 18, -coreH, Math.max(4, ilen - 36), coreH * 2, Math.min(5, coreH * 0.4)), none),
            // Flat slag ripple dashes along the hot channel
            part(MOLTEN_OUT, (path) => {
                for (let i = 1; i <= steps; i++) {
                    const x = (len * i) / (steps + 1);
                    const s = i % 2 ? 1 : -1;
                    addLine(path, [[x - 24, s * midH * 0.56], [x + 8, s * midH * 0.34], [x + 30, s * midH * 0.58]]);
                }
            }, { isLine: true, width: 0.6 }),
        ],
    };
    pourTrails.set(key, body);
    return body;
}

/** Draws a flat two-tone directional chevron at `(cx, cy)` pointing along `(dx, dy)` (unit vector). */
function drawChevron(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    dx: number,
    dy: number,
    wing: number,
    depth: number,
    outerColor: string,
    outerW: number,
    innerColor: string,
    innerW: number
): void {
    const nx = -dy, ny = dx;
    const tipX = cx + dx * depth, tipY = cy + dy * depth;
    const backX = cx - dx * (depth * 0.65), backY = cy - dy * (depth * 0.65);
    ctx.beginPath();
    ctx.moveTo(backX - nx * wing, backY - ny * wing);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(backX + nx * wing, backY + ny * wing);
    ctx.strokeStyle = outerColor;
    ctx.lineWidth = outerW;
    ctx.stroke();
    ctx.strokeStyle = innerColor;
    ctx.lineWidth = innerW;
    ctx.stroke();
}

/**
 * Draws Heart of the Forge & Intake Vent telegraphs, live attacks, safe cooling cells and Triple Tide waves.
 * Returns true if handled; falls through untouched for all older zones and the marks of the mobs.
 * Zero per-frame Path2D allocations, zero shadowBlur, exact server hitbox bounds.
 */
export function drawForgeHeartWarning(
    ctx: CanvasRenderingContext2D,
    name: string,
    length: number,
    age: number,
    now: number,
    calm: boolean,
    forge: boolean
): boolean {
    const [, , kind, width, state] = name.split(":");
    const w = Number(width);
    const heart = EXPEDITION.bossMoves.forgeheart;
    const t = Math.max(0, Math.min(1, age));

    // 1. Overload safe green cooling cells (`circle:cool`, exact r = 170) — exclusive to ForgeHeart.
    if (kind === "circle" && width === "cool") {
        const rimW = 16;
        const rimR = Math.max(4, length - rimW * 0.5);
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, length, 0, PI2);
        ctx.fillStyle = "rgba(103, 235, 88, 0.44)";
        ctx.fill();

        // Crisp safe inner cooling-grate emblem (stays unmistakably green even under Overload's overlapping red blast)
        const innerR = length * 0.54;
        ctx.beginPath();
        ctx.arc(0, 0, innerR, 0, PI2);
        ctx.fillStyle = "rgba(234, 255, 223, 0.28)";
        ctx.fill();
        ctx.strokeStyle = SAFE_DARK;
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.strokeStyle = SAFE_LIGHT;
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // Central cooling-vent cross bars (steady, never flickering)
        const arm = Math.min(38, length * 0.26);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-arm, 0); ctx.lineTo(arm, 0);
        ctx.moveTo(0, -arm); ctx.lineTo(0, arm);
        ctx.strokeStyle = SAFE_DARK;
        ctx.lineWidth = 13;
        ctx.stroke();
        ctx.strokeStyle = SAFE_LIGHT;
        ctx.lineWidth = 5.5;
        ctx.stroke();

        // Four inward-pointing corner safety ticks strictly inside exact perimeter
        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
            const a = (i * PI) / 2;
            ctx.moveTo((length - 30) * Math.cos(a), (length - 30) * Math.sin(a));
            ctx.lineTo((length - 8) * Math.cos(a), (length - 8) * Math.sin(a));
        }
        ctx.strokeStyle = SAFE_DARK;
        ctx.lineWidth = 11;
        ctx.stroke();
        ctx.strokeStyle = SAFE_LIGHT;
        ctx.lineWidth = 4.5;
        ctx.stroke();

        // Exact boundary triple safe rim (#174a1c / #67eb58 / #eaffdf)
        ctx.lineCap = "butt";
        ctx.beginPath();
        ctx.arc(0, 0, rimR, 0, PI2);
        ctx.strokeStyle = SAFE_DARK;
        ctx.lineWidth = rimW;
        ctx.stroke();
        ctx.strokeStyle = SAFE_MID;
        ctx.lineWidth = 9.5;
        ctx.stroke();
        ctx.strokeStyle = SAFE_LIGHT;
        ctx.lineWidth = 3;
        ctx.stroke();

        // Remaining-duration arc inside the rim
        if (t > 0.01 && t < 0.99) {
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(4, length - 18), -PI / 2, -PI / 2 + (1 - t) * PI2);
            ctx.strokeStyle = SAFE_LIGHT;
            ctx.lineWidth = 4.5;
            ctx.stroke();
        }
        ctx.restore();
        return true;
    }

    // 2. Super Triple Furnace Tide (`wave:70:warn`, `wave:70`, `wave:70:in`) — numeric gap degree is exclusive to ForgeHeart.
    if (kind === "wave" && w > 0) {
        const half = (w * PI) / 360;
        const preview = state === "warn";
        const returning = state === "in";
        // Scale stroke & chevron weights proportionally for Boss-arena 1500-radius waves vs smaller previews
        const k = Math.max(0.65, Math.min(1, length / 1200));
        ctx.save();
        ctx.lineCap = "butt";

        if (preview) {
            const cur = length * t;
            const post = 38 * k;
            for (const a of [0, PI]) {
                if (cur > 2) {
                    ctx.beginPath();
                    ctx.arc(0, 0, cur, a + half, a + PI - half);
                    ctx.strokeStyle = "rgba(241, 78, 84, 0.36)";
                    ctx.lineWidth = 10 * k;
                    ctx.stroke();
                }
                // Exact final danger arcs outside the two 70° gaps
                ctx.beginPath();
                ctx.arc(0, 0, length, a + half, a + PI - half);
                ctx.strokeStyle = WARN_LINE;
                ctx.lineWidth = 24 * k;
                ctx.stroke();
                ctx.strokeStyle = WARN;
                ctx.lineWidth = 13 * k;
                ctx.stroke();

                // High-contrast 70° safe-exit arcs + bold pillar posts (readable at Boss-arena fov ~0.2)
                ctx.beginPath();
                ctx.arc(0, 0, length, a - half, a + half);
                ctx.strokeStyle = SAFE_DARK;
                ctx.lineWidth = 34 * k;
                ctx.stroke();
                ctx.strokeStyle = SAFE_MID;
                ctx.lineWidth = 21 * k;
                ctx.stroke();
                ctx.strokeStyle = SAFE_LIGHT;
                ctx.lineWidth = 7 * k;
                ctx.stroke();

                ctx.beginPath();
                for (const edge of [a - half, a + half]) {
                    ctx.moveTo((length - post) * Math.cos(edge), (length - post) * Math.sin(edge));
                    ctx.lineTo((length + post) * Math.cos(edge), (length + post) * Math.sin(edge));
                }
                ctx.strokeStyle = SAFE_DARK;
                ctx.lineWidth = 18 * k;
                ctx.stroke();
                ctx.strokeStyle = SAFE_MID;
                ctx.lineWidth = 9 * k;
                ctx.stroke();
            }
        } else {
            const frac = returning ? 1 - t : t;
            const cur = length * frac;
            if (returning) {
                ctx.beginPath();
                ctx.arc(0, 0, length, 0, PI2);
                ctx.strokeStyle = "rgba(110, 36, 16, 0.52)";
                ctx.lineWidth = 8 * k;
                ctx.setLineDash([36 * k, 26 * k]);
                ctx.stroke();
                ctx.setLineDash([]);
            }
            if (cur > 2) {
                const dir = returning ? -1 : 1;
                const skirtW = Math.min(64 * k, cur * 0.42);
                const skirtR = returning ? Math.min(length, cur + skirtW * 0.5) : Math.max(1, cur - skirtW * 0.5);
                const post = 34 * k;
                for (const a of [0, PI]) {
                    // Trailing molten wake band strictly on the trailing side of the wave front
                    ctx.beginPath();
                    ctx.arc(0, 0, skirtR, a + half, a + PI - half);
                    ctx.strokeStyle = "rgba(217, 96, 43, 0.34)";
                    ctx.lineWidth = skirtW;
                    ctx.stroke();

                    // Live molten furnace wave wall right on exact `r = cur`
                    ctx.beginPath();
                    ctx.arc(0, 0, cur, a + half, a + PI - half);
                    ctx.strokeStyle = LIVE_LINE;
                    ctx.lineWidth = 42 * k;
                    ctx.stroke();
                    ctx.strokeStyle = LIVE_OUT;
                    ctx.lineWidth = 30 * k;
                    ctx.stroke();
                    ctx.strokeStyle = LIVE_MID;
                    ctx.lineWidth = 18 * k;
                    ctx.stroke();
                    ctx.strokeStyle = LIVE_CORE;
                    ctx.lineWidth = 7.5 * k;
                    ctx.stroke();

                    // Dashed green safe-gap guide + crisp boundary posts on `r = cur`
                    ctx.beginPath();
                    ctx.arc(0, 0, cur, a - half, a + half);
                    ctx.strokeStyle = "rgba(103, 235, 88, 0.78)";
                    ctx.lineWidth = 10 * k;
                    ctx.setLineDash([30 * k, 22 * k]);
                    ctx.stroke();
                    ctx.setLineDash([]);
                    ctx.beginPath();
                    for (const edge of [a - half, a + half]) {
                        ctx.moveTo(Math.max(0, cur - post) * Math.cos(edge), Math.max(0, cur - post) * Math.sin(edge));
                        ctx.lineTo((cur + post) * Math.cos(edge), (cur + post) * Math.sin(edge));
                    }
                    ctx.strokeStyle = SAFE_DARK;
                    ctx.lineWidth = 16 * k;
                    ctx.stroke();
                    ctx.strokeStyle = SAFE_MID;
                    ctx.lineWidth = 8 * k;
                    ctx.stroke();

                    // Big bold outward / inward direction chevrons along each solid molten wall
                    ctx.lineCap = "round";
                    ctx.lineJoin = "round";
                    for (const off of [-0.52, 0, 0.52]) {
                        const ca = a + PI / 2 + off;
                        const c = Math.cos(ca), s = Math.sin(ca);
                        const chevR = Math.max(12, cur + dir * 24 * k);
                        drawChevron(ctx, chevR * c, chevR * s, dir * c, dir * s, 32 * k, 32 * k, LIVE_LINE, 18 * k, LIVE_CORE, 8 * k);
                    }
                    ctx.lineCap = "butt";
                }
            }
        }
        ctx.restore();
        return true;
    }

    if (!forge) return false;

    // 3. Intake live scorching aura (`circle:field:live` in First Forge, exact r = boss.size + 240).
    if (kind === "circle" && width === "field" && state === "live") {
        const rimW = 18;
        const rimR = Math.max(4, length - rimW * 0.5);
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, length, 0, PI2);
        ctx.fillStyle = "rgba(217, 96, 43, 0.28)";
        ctx.fill();

        // Hot outer scorching band strictly inside exact perimeter
        if (length > 60) {
            ctx.beginPath();
            ctx.arc(0, 0, length - 22, 0, PI2);
            ctx.strokeStyle = "rgba(217, 96, 43, 0.42)";
            ctx.lineWidth = 28;
            ctx.stroke();
        }

        // Exact boundary molten rim (#6e2410 / #d9602b / dashed #ffe07a) — separates starkly even on molten pools
        ctx.beginPath();
        ctx.arc(0, 0, rimR, 0, PI2);
        ctx.strokeStyle = LIVE_LINE;
        ctx.lineWidth = rimW;
        ctx.stroke();
        ctx.strokeStyle = LIVE_OUT;
        ctx.lineWidth = 10.5;
        ctx.stroke();
        ctx.setLineDash([28, 18]);
        ctx.strokeStyle = LIVE_CORE;
        ctx.lineWidth = 4.5;
        ctx.stroke();
        ctx.setLineDash([]);

        // Eight bold inward heat ticks strictly inside the scorch perimeter
        const shift = calm ? 0 : (now * 0.0005) % PI2;
        ctx.lineCap = "round";
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
            const a = shift + (i * PI2) / 8;
            ctx.moveTo((length - 52) * Math.cos(a), (length - 52) * Math.sin(a));
            ctx.lineTo((length - 18) * Math.cos(a), (length - 18) * Math.sin(a));
        }
        ctx.strokeStyle = LIVE_LINE;
        ctx.lineWidth = 12;
        ctx.stroke();
        ctx.strokeStyle = LIVE_CORE;
        ctx.lineWidth = 5;
        ctx.stroke();

        if (t > 0.01 && t < 0.99) {
            ctx.lineCap = "butt";
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(4, length - 24), -PI / 2, -PI / 2 + (1 - t) * PI2);
            ctx.strokeStyle = LIVE_CORE;
            ctx.lineWidth = 5;
            ctx.stroke();
        }
        ctx.restore();
        return true;
    }

    // 4. QuadSweep live molten beams (`lane:46:live` in First Forge, exact `[0, length] × [-23, +23]`).
    if (kind === "lane" && state === "live" && w === heart.sweep.width) {
        const half = w * 0.5;
        const inset = Math.min(4.5, half * 0.24);
        const midInset = Math.min(9, half * 0.44);
        const coreHalf = Math.max(3.5, half * 0.28);
        ctx.save();
        ctx.fillStyle = LIVE_LINE;
        ctx.fillRect(0, -half, length, w);
        ctx.fillStyle = LIVE_OUT;
        ctx.fillRect(0, -half + inset, length, Math.max(2, w - inset * 2));
        ctx.fillStyle = LIVE_MID;
        ctx.fillRect(0, -half + midInset, length, Math.max(2, w - midInset * 2));
        ctx.fillStyle = LIVE_CORE;
        ctx.fillRect(0, -coreHalf, length, coreHalf * 2);

        if (length > 70) {
            ctx.beginPath();
            ctx.rect(0, -half + 2, length, w - 4);
            ctx.clip();
            const step = 140;
            const offset = calm ? 70 : (now * 0.34) % step;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            for (let x = offset; x < length - 14; x += step) {
                drawChevron(ctx, x, 0, 1, 0, half * 0.52, 14, LIVE_LINE, 6, "#fff6d1", 2.8);
            }
        }
        ctx.restore();
        return true;
    }

    // 5. Arena-wide furnace suction ring (`ring`, r = 1500, used by Intake & Overload pull phases).
    if (kind === "ring" && !width && length >= heart.overload.radius - 1) {
        const rimW = 16;
        const rimR = length - rimW * 0.5;
        ctx.save();
        ctx.setLineDash([54, 34]);
        ctx.beginPath();
        ctx.arc(0, 0, rimR, 0, PI2);
        ctx.strokeStyle = LIVE_LINE;
        ctx.lineWidth = rimW;
        ctx.stroke();
        ctx.strokeStyle = "#e0a85a";
        ctx.lineWidth = 8;
        ctx.stroke();
        ctx.setLineDash([]);

        // Twelve bold inward-pointing suction chevrons around the perimeter + eight inner draft chevrons
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        const drift = calm ? 0 : ((now * 0.0009) % 1) * 90;
        for (let i = 0; i < 12; i++) {
            const a = (i * PI2) / 12;
            const c = Math.cos(a), s = Math.sin(a);
            const r = length - 54 - drift * 0.45;
            drawChevron(ctx, r * c, r * s, -c, -s, 32, 32, LIVE_LINE, 16, LIVE_MID, 7.5);
        }
        for (let i = 0; i < 8; i++) {
            const a = ((i + 0.5) * PI2) / 8;
            const c = Math.cos(a), s = Math.sin(a);
            const r = length * 0.68 - drift;
            drawChevron(ctx, r * c, r * s, -c, -s, 26, 26, "rgba(110, 36, 16, 0.78)", 13, "rgba(224, 168, 90, 0.9)", 6);
        }
        ctx.restore();
        return true;
    }

    // 6. PourCross warning (`lane:180`, exact `[0, length] × [-90, +90]`).
    if (kind === "lane" && !state && w === heart.pour.width) {
        const half = w * 0.5;
        const bw = 12;
        ctx.save();
        ctx.fillStyle = "rgba(241, 78, 84, 0.16)";
        ctx.fillRect(0, -half, length, w);
        ctx.fillStyle = "rgba(241, 78, 84, 0.30)";
        ctx.fillRect(0, -half, length * t, w);

        if (t > 0.02 && t < 0.99) {
            ctx.fillStyle = WARN;
            ctx.fillRect(Math.max(0, length * t - 5), -half, 10, w);
        }

        if (length > 160) {
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            const step = 250;
            const offset = calm ? 125 : 60 + ((now * 0.2) % step);
            for (let x = offset; x < length - 45; x += step) {
                drawChevron(ctx, x, 0, 1, 0, 34, 24, "rgba(138, 30, 34, 0.85)", 13, "rgba(255, 220, 220, 0.92)", 5.5);
            }
        }

        // Bold dark-outlined red warning border inset by bw/2 so outer painted edge matches exact [0, length] × [-90, +90]
        ctx.strokeStyle = WARN_LINE;
        ctx.lineWidth = bw;
        ctx.strokeRect(bw * 0.5, -half + bw * 0.5, Math.max(1, length - bw), Math.max(1, w - bw));
        ctx.strokeStyle = WARN;
        ctx.lineWidth = 6;
        ctx.strokeRect(bw * 0.5, -half + bw * 0.5, Math.max(1, length - bw), Math.max(1, w - bw));
        ctx.restore();
        return true;
    }

    // 7. QuadSweep 60° sweep sector warning (`sector:30`, exact `[-30°, +30°]` × `length`).
    if (kind === "sector" && !state && w === heart.sweep.turn / 2) {
        const half = (w * PI) / 180;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, length, -half, half);
        ctx.closePath();
        ctx.fillStyle = "rgba(241, 78, 84, 0.16)";
        ctx.fill();
        // Clip strictly inside the exact sector so heavy borders never exceed [-30°, +30°] or radius `length`
        ctx.clip();

        if (t > 0.01) {
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, length * t, -half, half);
            ctx.closePath();
            ctx.fillStyle = "rgba(241, 78, 84, 0.28)";
            ctx.fill();
        }

        // Bold clockwise sweep-direction chevrons inside the sector (-30° -> +30° CW)
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (const rFrac of [0.46, 0.76]) {
            const rr = length * rFrac;
            if (rr < 180) continue;
            const ca = calm ? 0 : -half * 0.42 + ((now * 0.0012) % 1) * (half * 0.84);
            const c = Math.cos(ca), s = Math.sin(ca);
            drawChevron(ctx, rr * c, rr * s, -s, c, 32, 26, "rgba(138, 30, 34, 0.88)", 14, "rgba(255, 224, 224, 0.92)", 6);
        }

        // Double-width strokes clipped to interior = exact inward 12px dark outline + 6px red border
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, length, -half, half);
        ctx.closePath();
        ctx.strokeStyle = WARN_LINE;
        ctx.lineWidth = 24;
        ctx.stroke();
        ctx.strokeStyle = WARN;
        ctx.lineWidth = 12;
        ctx.stroke();

        // Highlight the starting beam ray at -30° where the live molten beam ignites first
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(length * Math.cos(-half), length * Math.sin(-half));
        ctx.strokeStyle = WARN_LINE;
        ctx.lineWidth = 28;
        ctx.stroke();
        ctx.strokeStyle = "#ff9497";
        ctx.lineWidth = 12;
        ctx.stroke();
        ctx.restore();
        return true;
    }

    // 8. Overload blast over the whole arena. Every other red circle and shot path of the zone is in `forgeWarnings.ts`.
    if (kind === "circle" && !width && length >= heart.overload.radius - 1) {
        const rimW = 22;
        ctx.save();
        // Subtle fill keeps the whole arena readable under it
        ctx.beginPath();
        ctx.arc(0, 0, length, 0, PI2);
        ctx.fillStyle = "rgba(241, 78, 84, 0.11)";
        ctx.fill();
        if (t > 0.01) {
            ctx.beginPath();
            ctx.arc(0, 0, length * t, 0, PI2);
            ctx.fillStyle = "rgba(241, 78, 84, 0.12)";
            ctx.fill();
            ctx.strokeStyle = WARN_LINE;
            ctx.lineWidth = 18;
            ctx.stroke();
            ctx.strokeStyle = WARN;
            ctx.lineWidth = 9;
            ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(0, 0, length - rimW * 0.5, 0, PI2);
        ctx.strokeStyle = WARN_LINE;
        ctx.lineWidth = rimW;
        ctx.stroke();
        ctx.strokeStyle = WARN;
        ctx.lineWidth = 11;
        ctx.stroke();
        ctx.restore();
        return true;
    }

    return false;
}
