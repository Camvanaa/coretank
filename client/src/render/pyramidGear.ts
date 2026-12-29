import { WEAPON_BY_ID } from "../../../shared/src";
import { both, box, discs, part, shape, type BodyColors, type BodyPart, type MobBody } from "./mobParts";

export type PyramidGunId = "sundial" | "bandage" | "scarabgun" | "hourglass";

const PI = Math.PI;
const PI2 = Math.PI * 2;
const none = { outline: "none" } as const;

// Unified Pyramid temple stone + royal sun-gold chassis palette (flat, dark-outlined, zero gradients/glow)
const SAND = 0xdcb872, STONE = 0x997846, INK = 0x241a0f;
const GOLD = 0xf2c249, GOLD_HI = 0xfff0a8, GOLD_INK = 0x5c3e0d;
// Sundial (Fire)
const SUN_RED = 0xe6553a, SUN_ORANGE = 0xff9a2e;
// Bandage Gun (Physical)
const LINEN = 0xf4ebd2, LINEN_MID = 0xd6c39b, SEAL_RED = 0xc94238;
// Scarab Gun (Earth)
const TURQ = 0x2699a8, TURQ_HI = 0x62dce0, LAPIS_INK = 0x132b33;
// Hourglass Gun (Wind)
const JADE = 0x2eb896, JADE_HI = 0x9cf0d8, JADE_INK = 0x122b25;

/** Visual color tags matching server/src/Entity/Tank/Projectile/PyramidShots.ts. */
export const PYRAMID_BANDAGE_TETHER_COLOR = 0xe8d9b5;
export const PYRAMID_BURST_COLORS = {
    bandage: 0xe8d9b5,
    scarab: 0xd9a438,
    hourglass: 0x48c9a9,
} as const;

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const bar = (x0: number, x1: number, halfH: number, r = 0) => box(x0, -halfH, x1 - x0, halfH * 2, r);
const hullClear = (s: number) => 56 - s * 0.5;

/** Overhang of each Pyramid barrel beyond its muzzle and to each side, in barrel widths. */
export const PYRAMID_LOOK_REACH: Readonly<Record<PyramidGunId, readonly [front: number, side: number]>> = {
    sundial: [0.6, 0.94],
    bandage: [0.56, 0.92],
    scarabgun: [0.54, 0.94],
    hourglass: [0.46, 0.92],
};

/** Original flat geometric barrel builders designed for crisp readability even at 32px icons. */
export const PYRAMID_BARREL_BUILDERS: Readonly<Record<PyramidGunId, (s: number, w: number, loaded: boolean) => readonly BodyPart[]>> = {
    // Stepped sandstone base + broad golden semicircular dial plate with hour ticks + protruding fiery gnomon blade.
    sundial: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 46);
        const stepEnd = vis0 + Math.min(w * 0.26, 12);
        const dialX = hs - w * 0.24;
        const dialR = hw * 1.54;
        const tipX = hs + w * 0.58;
        const parts: BodyPart[] = [
            part(SAND, bar(-hs, dialX + 4, hw * 0.86, w * 0.06), { outline: INK }),
            // Broad flat semicircular golden dial plate facing forward
            part(GOLD, (path) => {
                path.moveTo(dialX, -dialR);
                path.arc(dialX, 0, dialR, -PI * 0.5, PI * 0.5);
                path.closePath();
            }, { outline: INK, width: 0.78 }),
            part(SAND, (path) => {
                path.moveTo(dialX + w * 0.05, -dialR * 0.7);
                path.arc(dialX + w * 0.05, 0, dialR * 0.7, -PI * 0.5, PI * 0.5);
                path.closePath();
            }, { outline: GOLD_INK, width: 0.42 }),
            // 5 radial dark hour notches along the dial rim
            part(INK, (path) => {
                for (const a of [-1.18, -0.62, 0, 0.62, 1.18]) {
                    path.moveTo(dialX + dialR * 0.68 * Math.cos(a), dialR * 0.68 * Math.sin(a));
                    path.lineTo(dialX + dialR * 0.96 * Math.cos(a), dialR * 0.96 * Math.sin(a));
                }
            }, { isLine: true, width: 0.52 }),
            // Stepped temple collar
            part(STONE, bar(vis0 - 2, stepEnd, hw * 1.06, w * 0.06), { outline: INK, width: 0.68 }),
            part(GOLD, bar(vis0 + 2, stepEnd - 2, hw * 0.62, w * 0.04), none),
        ];
        if (loaded) {
            // Sharp fiery gnomon blade jutting clearly past the golden dial rim
            parts.push(
                part(SUN_RED, shape([
                    [tipX, 0], [dialX + w * 0.2, -hw * 0.54], [dialX - w * 0.04, -hw * 0.28],
                    [dialX - w * 0.04, hw * 0.28], [dialX + w * 0.2, hw * 0.54],
                ]), { outline: INK, width: 0.7 }),
                part(SUN_ORANGE, shape([[tipX - w * 0.14, 0], [dialX + w * 0.16, -hw * 0.26], [dialX + w * 0.16, hw * 0.26]]), none),
                part(GOLD_HI, discs([dialX + w * 0.08, 0, hw * 0.3]), { outline: INK, width: 0.44 }),
            );
        } else {
            parts.push(part(STONE, discs([dialX + w * 0.08, 0, hw * 0.3]), { outline: INK, width: 0.46 }));
        }
        return parts;
    },

    // Sandstone spool frame with twin gold-studded flanges cradling a wide crisscrossed cream mummy linen roll.
    bandage: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 42);
        const collarEnd = vis0 + Math.min(w * 0.24, 11);
        const forkTip = hs + w * 0.26;
        const rollX0 = collarEnd + w * 0.02, rollX1 = hs + w * 0.26;
        const parts: BodyPart[] = [
            part(SAND, bar(-hs, collarEnd + 4, hw * 0.88, w * 0.06), { outline: INK }),
            // Twin sandstone spool fork flanges
            part(STONE, both((path, side) => shape([
                [collarEnd - 2, side * hw * 0.68],
                [collarEnd + w * 0.12, side * hw * 1.54],
                [forkTip + w * 0.04, side * hw * 1.54],
                [forkTip + w * 0.04, side * hw * 1.02],
                [collarEnd + 4, side * hw * 1.02],
            ])(path)), { outline: INK, width: 0.72 }),
            // Gold spindle rivets on flange tips
            part(GOLD, both((path, side) => {
                path.moveTo(hs + w * 0.12 + hw * 0.2, side * hw * 1.28);
                path.arc(hs + w * 0.12, side * hw * 1.28, hw * 0.2, 0, PI2);
            }), { outline: INK, width: 0.4 }),
            part(STONE, bar(vis0 - 2, collarEnd, hw * 1.08, w * 0.06), { outline: INK, width: 0.68 }),
            part(GOLD, bar(vis0 + 2, collarEnd - 2, hw * 0.62, w * 0.04), none),
        ];
        if (loaded) {
            // Fluttering twin cream bandage ribbon tails + bold crisscrossed linen roll + crimson wax seal
            parts.push(
                part(LINEN, shape([
                    [rollX1 - 2, -hw * 0.44], [hs + w * 0.54, -hw * 0.62],
                    [hs + w * 0.4, -hw * 0.08], [hs + w * 0.54, hw * 0.44], [rollX1 - 2, hw * 0.44],
                ]), { outline: INK, width: 0.6 }),
                part(LINEN, bar(rollX0, rollX1, hw * 1.12, w * 0.16), { outline: INK, width: 0.76 }),
                part(LINEN_MID, (path) => {
                    const xm = (rollX0 + rollX1) * 0.5;
                    shape([[rollX0 + 2, -hw * 1.0], [xm + 4, -hw * 1.0], [rollX1 - 2, hw * 1.0], [xm - 4, hw * 1.0]])(path);
                }, none),
                part(INK, (path) => {
                    path.moveTo(rollX0 + 3, -hw * 0.98); path.lineTo(rollX1 - 3, hw * 0.98);
                    path.moveTo(rollX0 + 3, hw * 0.98); path.lineTo(rollX1 - 3, -hw * 0.98);
                }, { isLine: true, width: 0.58 }),
                part(SEAL_RED, discs([(rollX0 + rollX1) * 0.5, 0, hw * 0.44]), { outline: INK, width: 0.52 }),
            );
        } else {
            // Exposed empty dark-stone spindle rod when unloaded
            parts.push(part(INK, bar(collarEnd, hs + w * 0.14, hw * 0.22, w * 0.04), none));
        }
        return parts;
    },

    // Curved golden beetle mandibles framing a domed turquoise-and-gold mechanical scarab carapace.
    scarabgun: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 38);
        const collarEnd = vis0 + Math.min(w * 0.28, 12);
        const tipX = hs + w * 0.52;
        const bugX = hs + w * 0.04, bugRx = hw * 1.0, bugRy = hw * 0.9;
        const parts: BodyPart[] = [
            part(SAND, bar(-hs, collarEnd + 6, hw * 0.88, w * 0.06), { outline: INK }),
            // Twin curved golden scarab pincer mandibles
            part(GOLD, both((path, side) => shape([
                [collarEnd - 2, side * hw * 0.54],
                [collarEnd + w * 0.24, side * hw * 1.6],
                [hs + w * 0.26, side * hw * 1.56],
                [tipX, side * hw * 0.74],
                [hs + w * 0.24, side * hw * 0.98],
                [hs - w * 0.04, side * hw * 1.12],
                [collarEnd + 4, side * hw * 0.4],
            ])(path)), { outline: INK, width: 0.74 }),
            part(STONE, bar(vis0 - 2, collarEnd, hw * 1.08, w * 0.06), { outline: INK, width: 0.68 }),
            part(TURQ, bar(vis0 + 2, collarEnd - 2, hw * 0.62, w * 0.04), none),
        ];
        if (loaded) {
            // Domed turquoise scarab shell with golden split wing-seam & bright sun-disc
            parts.push(
                part(TURQ, (path) => {
                    path.ellipse(bugX, 0, bugRx, bugRy, 0, 0, PI2);
                }, { outline: LAPIS_INK, width: 0.72 }),
                part(TURQ_HI, (path) => {
                    path.ellipse(bugX - bugRx * 0.14, 0, bugRx * 0.62, bugRy * 0.58, 0, 0, PI2);
                }, none),
                part(GOLD, (path) => {
                    path.moveTo(bugX - bugRx * 0.88, 0); path.lineTo(bugX + bugRx * 0.56, 0);
                    path.moveTo(bugX + bugRx * 0.24, -bugRy * 0.82); path.lineTo(bugX + bugRx * 0.24, bugRy * 0.82);
                }, { isLine: true, width: 0.6 }),
                part(GOLD_HI, discs([bugX + bugRx * 0.58, 0, bugRy * 0.38]), { outline: INK, width: 0.46 }),
            );
        }
        return parts;
    },

    // Twin royal-gold pillars enclosing a bold pinched-waist wind-jade hourglass with golden sand triangles.
    hourglass: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 48);
        const cap0 = vis0, cap1 = vis0 + Math.min(w * 0.22, 11);
        const front0 = hs + w * 0.18, front1 = hs + w * 0.42;
        const midX = (cap1 + front0) * 0.5;
        const waistY = hw * 0.2, bulbY = hw * 1.18;
        return [
            part(STONE, bar(-hs, cap1 + 4, hw * 0.88, w * 0.06), { outline: INK }),
            // Trim outer gold frame pillars so the pinched jade hourglass waist stands out clearly at 32px
            part(GOLD, both((path, side) => {
                path.roundRect(cap1 - 2, side > 0 ? hw * 1.24 : -hw * 1.56, front0 - cap1 + 4, hw * 0.32, w * 0.05);
            }), { outline: INK, width: 0.62 }),
            // Pinched X-waist wind-jade hourglass chamber
            part(JADE, shape([
                [cap1, -bulbY], [midX, -waistY], [front0, -bulbY],
                [front0, bulbY], [midX, waistY], [cap1, bulbY],
            ]), { outline: JADE_INK, width: 0.78 }),
            // Inner pale-jade highlight along top & bottom edges
            part(JADE_HI, shape([
                [cap1 + 3, -bulbY * 0.78], [midX, -waistY * 0.64], [front0 - 3, -bulbY * 0.78],
                [front0 - 3, bulbY * 0.78], [midX, waistY * 0.64], [cap1 + 3, bulbY * 0.78],
            ]), none),
            // Bold golden sand triangles meeting at the waist
            part(GOLD, shape([[cap1 + 3, -bulbY * 0.64], [midX - 1, 0], [cap1 + 3, bulbY * 0.64]]), { outline: GOLD_INK, width: 0.42 }),
            part(GOLD_HI, shape([[front0 - 3, -bulbY * 0.56], [midX + 1, 0], [front0 - 3, bulbY * 0.56]]), { outline: GOLD_INK, width: 0.42 }),
            // Heavy rear and front royal-gold end-caps
            part(GOLD, bar(cap0 - 2, cap1, hw * 1.5, w * 0.08), { outline: INK, width: 0.74 }),
            part(GOLD, bar(front0, front1, hw * 1.46, w * 0.08), { outline: INK, width: 0.74 }),
            part(GOLD_HI, bar(front0 + 2, front1 - 2, hw * 0.9, w * 0.04), none),
        ];
    },
};

/** Original flat geometric projectile looks for all four Pyramid weapons (each carries exact `team` color). */
export const PYRAMID_SHOT_BUILDERS: Readonly<Record<PyramidGunId, (team: number) => MobBody>> = {
    // Round team-rimmed golden sundial disc with a sharp protruding fiery gnomon needle.
    sundial: (team) => ({
        reach: 1.58,
        parts: [
            part(team, (path) => {
                path.moveTo(1.54, 0);
                path.lineTo(0.28, -0.96);
                path.arc(-0.18, 0, 1.04, -1.12, 1.12, true);
                path.closePath();
            }),
            part(GOLD, discs([-0.18, 0, 0.78]), { outline: INK, width: 0.44 }),
            part(INK, (path) => {
                for (const a of [-PI * 0.5, PI, PI * 0.5]) {
                    path.moveTo(-0.18 + 0.5 * Math.cos(a), 0.5 * Math.sin(a));
                    path.lineTo(-0.18 + 0.76 * Math.cos(a), 0.76 * Math.sin(a));
                }
            }, { isLine: true, width: 0.36 }),
            part(SUN_RED, shape([[1.32, 0], [-0.08, -0.44], [-0.3, 0], [-0.08, 0.44]]), { outline: INK, width: 0.44 }),
            part(GOLD_HI, discs([-0.1, 0, 0.2]), none),
        ],
    }),

    // Crisscrossed cream linen bandage bolt with team rim, crimson clasp, and twin fluttering tails.
    bandage: (team) => ({
        reach: 1.5,
        parts: [
            part(LINEN, shape([[-0.56, -0.4], [-1.46, -0.68], [-1.14, -0.1], [-1.46, 0.54], [-0.56, 0.4]]), { outline: INK, width: 0.46 }),
            part(team, box(-0.88, -0.98, 1.76, 1.96, 0.48)),
            part(LINEN, box(-0.64, -0.74, 1.28, 1.48, 0.3), { outline: INK, width: 0.44 }),
            part(INK, (path) => {
                path.moveTo(-0.5, -0.66); path.lineTo(0.5, 0.66);
                path.moveTo(-0.5, 0.66); path.lineTo(0.5, -0.66);
            }, { isLine: true, width: 0.48 }),
            part(SEAL_RED, discs([0, 0, 0.32]), { outline: INK, width: 0.34 }),
        ],
    }),

    // Domed turquoise-and-gold mechanical scarab with forward mandibles and team outer shell.
    scarabgun: (team) => ({
        reach: 1.44,
        parts: [
            part(GOLD, both((path, side) => shape([[0.56, side * 0.32], [1.4, side * 0.68], [1.16, side * 0.22], [0.64, side * 0.12]])(path)), { outline: INK, width: 0.42 }),
            part(team, (path) => { path.ellipse(-0.08, 0, 1.04, 0.88, 0, 0, PI2); }),
            part(TURQ, (path) => { path.ellipse(-0.1, 0, 0.76, 0.64, 0, 0, PI2); }, { outline: LAPIS_INK, width: 0.4 }),
            part(GOLD, (path) => {
                path.moveTo(-0.8, 0); path.lineTo(0.42, 0);
                path.moveTo(0.18, -0.58); path.lineTo(0.18, 0.58);
            }, { isLine: true, width: 0.44 }),
            part(GOLD_HI, discs([0.44, 0, 0.24]), { outline: INK, width: 0.32 }),
        ],
    }),

    // Symmetrical pinched-waist hourglass crystal with team outer prism, wind-jade glass, and golden sand core.
    hourglass: (team) => ({
        reach: 1.48,
        parts: [
            part(team, shape([[1.36, -0.96], [0, -0.38], [-1.36, -0.96], [-1.36, 0.96], [0, 0.38], [1.36, 0.96]])),
            part(JADE, shape([[1.04, -0.68], [0, -0.2], [-1.04, -0.68], [-1.04, 0.68], [0, 0.2], [1.04, 0.68]]), { outline: JADE_INK, width: 0.44 }),
            part(GOLD, shape([[-0.86, -0.46], [-0.04, 0], [-0.86, 0.46]]), none),
            part(GOLD_HI, shape([[0.86, -0.46], [0.04, 0], [0.86, 0.46]]), none),
        ],
    }),
};

const scarabWingCache = new Map<number, MobBody & { readonly key: string }>();

/** Spread-wing leaping scarab look (`StyleFlags.isFragment`) while hopping between targets. */
export function pyramidFragmentLook(team: number): MobBody & { readonly key: string } {
    let look = scarabWingCache.get(team);
    if (!look) {
        look = {
            key: `pyrfrag:scarab:${team}`,
            reach: 1.66,
            parts: [
                part(GOLD, both((path, side) => shape([[0.64, side * 0.28], [1.4, side * 0.6], [1.18, side * 0.18], [0.7, side * 0.1]])(path)), { outline: INK, width: 0.42 }),
                part(GOLD, both((path, side) => shape([
                    [0.24, side * 0.22], [-0.46, side * 1.56], [-1.24, side * 1.18], [-0.56, side * 0.32],
                ])(path)), { outline: INK, width: 0.46 }),
                part(GOLD_HI, both((path, side) => shape([
                    [0.06, side * 0.34], [-0.46, side * 1.24], [-0.92, side * 0.96], [-0.48, side * 0.36],
                ])(path)), none),
                part(team, (path) => { path.ellipse(0.02, 0, 1.0, 0.78, 0, 0, PI2); }),
                part(TURQ_HI, (path) => { path.ellipse(0, 0, 0.72, 0.54, 0, 0, PI2); }, { outline: LAPIS_INK, width: 0.38 }),
                part(GOLD_HI, discs([0.48, 0, 0.24]), { outline: INK, width: 0.32 }),
            ],
        };
        scarabWingCache.set(team, look);
    }
    return look;
}

/** Live reload-progress barrel overlays for `sundial` and `hourglass` driven by `barrelFlags >>> 1`. */
export function drawPyramidBarrelOverlay(
    ctx: CanvasRenderingContext2D,
    kind: "sundial" | "hourglass",
    size: number,
    width: number,
    charge: number,
): void {
    const pct = clamp01(charge / 100);
    if (pct >= 0.96) return;
    const hs = size * 0.5, hw = width * 0.5;
    ctx.save();
    if (kind === "sundial") {
        const dialX = hs - width * 0.24, dialR = hw * 1.54;
        ctx.beginPath();
        ctx.moveTo(dialX + width * 0.05, 0);
        ctx.arc(dialX + width * 0.05, 0, dialR * 0.68, -PI * 0.48, -PI * 0.48 + PI * 0.96 * pct);
        ctx.closePath();
        ctx.fillStyle = "#ff9a2e";
        ctx.fill();
    } else {
        // Hourglass sand drains from front bulb and refills as reload completes.
        const vis0 = Math.max(hullClear(size) - 2, hs - 48);
        const cap1 = vis0 + Math.min(width * 0.22, 11);
        const front0 = hs + width * 0.18;
        const midX = (cap1 + front0) * 0.5;
        const bulbY = hw * 1.18;
        ctx.fillStyle = "#2eb896";
        ctx.beginPath();
        ctx.moveTo(midX + 1, 0);
        ctx.lineTo(front0 - 3, -bulbY * 0.58);
        ctx.lineTo(front0 - 3, bulbY * 0.58);
        ctx.closePath();
        ctx.fill();
        if (pct > 0.05) {
            const fillX = midX + (front0 - 3 - midX) * pct;
            ctx.fillStyle = "#fff0a8";
            ctx.beginPath();
            ctx.moveTo(midX + 1, 0);
            ctx.lineTo(fillX, -bulbY * 0.54 * pct);
            ctx.lineTo(fillX, bulbY * 0.54 * pct);
            ctx.closePath();
            ctx.fill();
        }
    }
    ctx.restore();
}

/** Grounded Pyramid effects: `ground:pyramid:sundial` (360° wall-clipped light needle) & `ground:pyramid:hourglass` (2.5s seal). */
export function drawPyramidGround(
    ctx: CanvasRenderingContext2D,
    name: string,
    radius: number,
    remainingTicks: number,
    worldAngle: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean,
): void {
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (name === "ground:pyramid:sundial") {
        const rules = WEAPON_BY_ID.sundial.sundial!;
        const total = Math.max(1, Math.ceil(rules.sweepSec * 25));
        const remain = clamp01(remainingTicks / total);

        // Flat sandstone-tinted dial circle footprint
        ctx.globalAlpha = 0.12;
        ctx.fillStyle = "#f2c249";
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.fill();

        // Trailing wedge directly behind the light needle (pure flat fill)
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = "#e6553a";
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, radius, worldAngle - 0.34, worldAngle);
        ctx.closePath();
        ctx.fill();

        // 12 radial dial hour ticks + exact team outer ring
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = "#5c3e0d";
        ctx.lineWidth = 4;
        for (let i = 0; i < 12; i++) {
            const a = (i * PI2) / 12;
            const inner = i % 3 === 0 ? radius - 22 : radius - 13;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
            ctx.lineTo(Math.cos(a) * (radius - 3), Math.sin(a) * (radius - 3));
            ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.strokeStyle = teamStroke;
        ctx.lineWidth = 8;
        ctx.stroke();
        ctx.strokeStyle = teamFill;
        ctx.lineWidth = 4;
        ctx.stroke();

        // Rotating fiery light needle at exact server worldAngle (automatically clipped by walls in world.ts)
        const bx = Math.cos(worldAngle) * radius, by = Math.sin(worldAngle) * radius;
        ctx.globalAlpha = 0.96;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(bx, by);
        ctx.strokeStyle = "#241a0f";
        ctx.lineWidth = rules.beamWidth + 4;
        ctx.stroke();
        ctx.strokeStyle = "#e6553a";
        ctx.lineWidth = rules.beamWidth - 4;
        ctx.stroke();
        ctx.strokeStyle = "#fff0a8";
        ctx.lineWidth = Math.max(6, rules.beamWidth * 0.36);
        ctx.stroke();

        // Central sandstone-and-gold gnomon hub + remaining sweep arc
        ctx.beginPath();
        ctx.arc(0, 0, 22, 0, PI2);
        ctx.fillStyle = "#f2c249";
        ctx.fill();
        ctx.strokeStyle = "#241a0f";
        ctx.lineWidth = 5;
        ctx.stroke();
        if (remain > 0.01) {
            ctx.beginPath();
            ctx.arc(0, 0, 32, worldAngle, worldAngle + remain * PI2);
            ctx.strokeStyle = "#fff0a8";
            ctx.lineWidth = 4;
            ctx.stroke();
        }
    } else if (name === "ground:pyramid:hourglass") {
        const total = Math.max(1, Math.ceil(WEAPON_BY_ID.hourglass.hourglass!.windowSec * 25));
        const life = clamp01(remainingTicks / total);
        const rot = calm ? 0 : now * 0.0022;

        ctx.globalAlpha = 0.14;
        ctx.fillStyle = "#48c9a9";
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.fill();

        // Outer jade countdown ring + dark border
        ctx.globalAlpha = 0.92;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.strokeStyle = "#16332c";
        ctx.lineWidth = 7;
        ctx.stroke();
        ctx.strokeStyle = teamFill;
        ctx.lineWidth = 3;
        ctx.stroke();

        if (life > 0.01) {
            ctx.beginPath();
            ctx.arc(0, 0, radius - 6, -PI * 0.5, -PI * 0.5 + life * PI2);
            ctx.strokeStyle = "#48c9a9";
            ctx.lineWidth = 5;
            ctx.stroke();
        }

        // Twin gold hourglass chevron markers rotating opposite each other
        ctx.fillStyle = "#f2c249";
        ctx.strokeStyle = "#241a0f";
        ctx.lineWidth = 3.5;
        for (let i = 0; i < 2; i++) {
            const a = rot + i * PI;
            const cx = Math.cos(a) * (radius + 6), cy = Math.sin(a) * (radius + 6);
            const nx = -Math.sin(a), ny = Math.cos(a);
            ctx.beginPath();
            ctx.moveTo(cx - Math.cos(a) * 10, cy - Math.sin(a) * 10);
            ctx.lineTo(cx + Math.cos(a) * 10 + nx * 10, cy + Math.sin(a) * 10 + ny * 10);
            ctx.lineTo(cx + Math.cos(a) * 10 - nx * 10, cy + Math.sin(a) * 10 - ny * 10);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        }
    }
    ctx.restore();
}

/** Under-entity countdown blast ring for a latched Scarab about to burst (`blastRadius = 110`). */
export function drawPyramidLiveAura(
    ctx: CanvasRenderingContext2D,
    remainingTicks: number,
    teamHex: number,
    colors: BodyColors,
    blastRadius?: number,
): void {
    const rules = WEAPON_BY_ID.scarabgun.scarab!;
    const r = blastRadius ?? rules.blastRadius;
    const total = Math.max(1, Math.ceil(rules.fuseSec * 25));
    const progress = 1 - clamp01(remainingTicks / total);

    ctx.save();
    ctx.globalAlpha = 0.14 + 0.1 * progress;
    ctx.fillStyle = "#d9a438";
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, PI2);
    ctx.fill();

    // Shrinking turquoise-gold fuse ring
    ctx.globalAlpha = 0.88;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(14, r * (1 - 0.72 * progress)), 0, PI2);
    ctx.strokeStyle = "#2699a8";
    ctx.lineWidth = 4.5;
    ctx.stroke();

    // Exact blast perimeter
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, PI2);
    ctx.strokeStyle = colors.outline(teamHex, "shade");
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.strokeStyle = colors.fill(teamHex);
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
}

/** Taut flat cream-linen bandage strip linking two wrapped enemies (`TetherKind.WeakBeam` + `PYRAMID_BANDAGE_TETHER_COLOR`). */
export function drawPyramidBandageTether(
    ctx: CanvasRenderingContext2D,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    rA: number,
    rB: number,
    scale: number,
    now: number,
    calm: boolean,
): void {
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    if (len < 1) return;
    const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
    const bandW = Math.max(4, 13 * scale);
    const step = Math.max(12, 30 * scale);
    const shift = calm ? 0 : ((now * 0.03 * scale) % step);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 0.94;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Flat dark-ink border + cream parchment ribbon
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = "#241a0f";
    ctx.lineWidth = bandW + Math.max(3, 5 * scale);
    ctx.stroke();
    ctx.strokeStyle = "#f4ebd2";
    ctx.lineWidth = bandW;
    ctx.stroke();

    // Crisp diagonal cross-wrap hatches along the linen strip
    ctx.strokeStyle = "#997846";
    ctx.lineWidth = Math.max(1.5, 3 * scale);
    ctx.beginPath();
    for (let d = shift; d < len; d += step) {
        const px = ax + ux * d, py = ay + uy * d;
        const hw = bandW * 0.42;
        ctx.moveTo(px - ux * hw * 0.6 - nx * hw, py - uy * hw * 0.6 - ny * hw);
        ctx.lineTo(px + ux * hw * 0.6 + nx * hw, py + uy * hw * 0.6 + ny * hw);
    }
    ctx.stroke();

    // Compact bandage collar rings around both linked enemies
    for (const [cx, cy, r] of [[ax, ay, rA], [bx, by, rB]] as const) {
        const rr = Math.max(8, r + 6 * scale);
        ctx.beginPath();
        ctx.arc(cx, cy, rr, 0, PI2);
        ctx.strokeStyle = "#241a0f";
        ctx.lineWidth = Math.max(3, 6.5 * scale);
        ctx.stroke();
        ctx.strokeStyle = "#f4ebd2";
        ctx.lineWidth = Math.max(1.6, 3.5 * scale);
        ctx.stroke();
    }
    ctx.restore();
}

export function isPyramidBurstColor(color: number): boolean {
    return color === PYRAMID_BURST_COLORS.bandage ||
        color === PYRAMID_BURST_COLORS.scarab ||
        color === PYRAMID_BURST_COLORS.hourglass;
}

/** Wall-clipped one-shot ShellBurst visual events for Bandage share snap, Scarab burst, and Hourglass replay. */
export function drawPyramidBurst(
    ctx: CanvasRenderingContext2D,
    color: number,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    calm: boolean,
    clipPoly?: (ctx: CanvasRenderingContext2D) => void,
): void {
    const fade = Math.max(0, 1 - t);
    if (fade <= 0.01) return;
    const maxR = radius * scale;
    const grown = calm ? 0.92 : Math.min(1, 0.48 + 2.2 * t);

    ctx.save();
    if (clipPoly) {
        clipPoly(ctx);
        ctx.clip();
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (color === PYRAMID_BURST_COLORS.bandage) {
        const r = maxR * grown;
        ctx.globalAlpha = 0.9 * fade;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, PI2);
        ctx.strokeStyle = "#241a0f";
        ctx.lineWidth = Math.max(3, 8 * scale);
        ctx.stroke();
        ctx.strokeStyle = "#f4ebd2";
        ctx.lineWidth = Math.max(1.8, 4.5 * scale);
        ctx.stroke();
        // Crimson clasp snap cross
        const cr = r * 0.52;
        ctx.beginPath();
        ctx.moveTo(sx - cr, sy - cr); ctx.lineTo(sx + cr, sy + cr);
        ctx.moveTo(sx - cr, sy + cr); ctx.lineTo(sx + cr, sy - cr);
        ctx.strokeStyle = "#c94238";
        ctx.lineWidth = Math.max(1.6, 3.6 * scale);
        ctx.stroke();
    } else if (color === PYRAMID_BURST_COLORS.scarab) {
        const r = maxR * grown;
        ctx.globalAlpha = 0.22 * fade;
        ctx.fillStyle = "#d9a438";
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, PI2);
        ctx.fill();

        ctx.globalAlpha = 0.92 * fade;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
            const a = (i * PI2) / 8;
            const px = sx + Math.cos(a) * r, py = sy + Math.sin(a) * r;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.strokeStyle = "#241a0f";
        ctx.lineWidth = Math.max(3, 8.5 * scale);
        ctx.stroke();
        ctx.strokeStyle = "#f2c249";
        ctx.lineWidth = Math.max(1.8, 4.8 * scale);
        ctx.stroke();

        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
            const a = (i * PI) * 0.5;
            const px = sx + Math.cos(a) * r * 0.56, py = sy + Math.sin(a) * r * 0.56;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = "#2699a8";
        ctx.fill();
        ctx.strokeStyle = "#132b33";
        ctx.lineWidth = Math.max(2, 4.5 * scale);
        ctx.stroke();
    } else if (color === PYRAMID_BURST_COLORS.hourglass) {
        const r = maxR * grown;
        ctx.globalAlpha = 0.24 * fade;
        ctx.fillStyle = "#48c9a9";
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, PI2);
        ctx.fill();

        // Pinched hourglass shockwave glyph + outer jade ring
        ctx.globalAlpha = 0.94 * fade;
        ctx.beginPath();
        ctx.moveTo(sx - r * 0.64, sy - r * 0.72);
        ctx.lineTo(sx + r * 0.64, sy - r * 0.72);
        ctx.lineTo(sx - r * 0.64, sy + r * 0.72);
        ctx.lineTo(sx + r * 0.64, sy + r * 0.72);
        ctx.closePath();
        ctx.fillStyle = "#f2c249";
        ctx.fill();
        ctx.strokeStyle = "#16332c";
        ctx.lineWidth = Math.max(2.5, 6.5 * scale);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, PI2);
        ctx.strokeStyle = "#16332c";
        ctx.lineWidth = Math.max(3, 8.5 * scale);
        ctx.stroke();
        ctx.strokeStyle = "#48c9a9";
        ctx.lineWidth = Math.max(1.8, 4.5 * scale);
        ctx.stroke();
    }
    ctx.restore();
}
