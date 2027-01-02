import { OVERHEAT_LOCK, WEAPON_BY_ID, computePlateArm, etchedElementOf, etchedQualityOf, type LookId } from "../../../shared/src";
import { ELEMENTS } from "../../../shared/src/catalog/affinities";
import { ETCH_QUALITY_COLOR } from "../program/helpers";
import { addPolygon } from "./groundShapes";
import { both, box, discs, part, shape, type BodyPart, type MobBody } from "./mobParts";
import { SPIRAL_BARREL_BUILDERS, SPIRAL_LOOK_REACH } from "./spiralGear";
import { ANTHILL_BARREL_BUILDERS, ANTHILL_LOOK_REACH } from "./anthillGear";
import { PYRAMID_BARREL_BUILDERS, PYRAMID_LOOK_REACH } from "./pyramidGear";
import { CASE_BARREL_BUILDERS, CASE_LOOK_REACH, appendWearFinishParts } from "./caseGear";

interface BarrelDims {
    readonly size: number;
    readonly width: number;
}

/** How far a barrel reaches beyond its muzzle, and to each side of its middle line, in widths. */
export const LOOK_REACH: Readonly<Record<LookId, readonly [front: number, side: number]>> = {
    cannon: [0, 0.57], gunner: [0, 0.6], sniper: [0, 0.6], machinegun: [0, 0.9], destroyer: [0, 0.6], hunter: [0, 0.55], streamliner: [0, 0.55],
    frost: [0, 0.63], venom: [0.25, 0.88], scattergun: [0, 0.95], ricochet: [0.04, 0.7], harpoon: [0.66, 0.56], mortar: [0.4, 0.7], boomerang: [0.28, 0.94],
    snowcannon: [0.42, 0.88], gravityshell: [0.32, 0.6], laser: [0.4, 0.6], flamethrower: [0, 0.88], dronebay: [0, 0.88], autodrone: [0.02, 0.88],
    factory: [0, 0.8], trapper: [0.48, 0.88], rocket: [0.31, 0.88], autoturret: [0, 0.58], arccoil: [0.75, 0.6], repairbeam: [0, 0.56],
    shieldplate: [0.1, 0.62], thruster: [0, 0.58],
    lightningrod: [0.12, 0.65], sonichorn: [0.06, 0.95], windtunnel: [0.04, 0.88], capacitorgun: [0.06, 0.72],
    railgun: [0, 0.6], wiregun: [0.12, 0.88], interceptor: [0.08, 0.98],
    torpedotube: [0.46, 0.64], frostanchor: [0.62, 0.78], minelayer: [0.7, 0.78], burrower: [0.46, 0.62],
    skimmer: [0.66, 0.88], sunder: [0.28, 0.82], fogcannon: [0.44, 0.74],
    cruciblecannon: [0.28, 0.74], splitcore: [0.2, 0.64], slabcaster: [0.24, 0.82], slagpourer: [0.4, 0.74],
    cindershot: [0.36, 0.86], overheater: [0.16, 0.7], recaster: [0.34, 0.86],
    ...SPIRAL_LOOK_REACH,
    ...ANTHILL_LOOK_REACH,
    ...PYRAMID_LOOK_REACH,
    ...CASE_LOOK_REACH,
    etched: [0, 0.57],
};

const PI = Math.PI;
/** How much wider a trapezoid is in front, as in diep.io. */
export const TRAPEZOID_FLARE = 1.75;
const none = { outline: "none" } as const;

// Neutral greys for plain barrels (no bluish cast) plus catalogue weapon colours.
const GREY = 0x999999, LIGHT = 0xb4b4b4, MID = 0x7a7a7a, DARK = 0x4c4c4c;
const STEEL = 0xdcdcdc, STEEL_LINE = 0x7a7a7a, IRON = 0x7f858c, DARK_IRON = 0x4a4f57;
const PLATE = 0xc9d3e0, PLATE_LINE = 0x6b7785, PLATE_SHEEN = 0xedf3fa;
const WHITE = 0xf2f4f6, SNOW = 0xffffff, FROST = 0x8ed6ea, FROST_LINE = 0x6aa0af;
const VENOM = 0x76b864, VENOM_BRIGHT = 0xb9e34a, BRASS = 0xc7a02e, WOOD = 0x7d6a55;
const COPPER = 0xe8a33d, THRUST_GLOW = 0xf08c2e, HEAL_GREEN = 0x3fbf5f;
const VIOLET = 0x7a4fc9, VIOLET_LIGHT = 0xc8a8ff;
const RUBY = 0xc7455a, FLAME_RED = 0xd9483b, FLAME_LINE = 0xff9a2e;
const STORM_SLATE = 0x56687c, STORM_DARK = 0x2f3947, STORM_CYAN = 0x62dcff, STORM_GOLD = 0xffe055;
const STORM_COPPER = 0xdf8233, STORM_COPPER_LINE = 0x753c12, STORM_STEEL = 0xd6e0ea, STORM_STEEL_LINE = 0x4d5a69;
const ICE_SLATE = 0x445464, ICE_SLATE_LIGHT = 0x869bad, ICE_INK = 0x1d2732;
const ICE_CYAN = 0x5cc4f0, ICE_BRIGHT = 0xeefbff, ICE_NAVY = 0x1b4c70;
const ICE_CLAW = 0xe47e2c, ICE_CLAW_LINE = 0x6e340c, ICE_BRASS = 0xeba331, ICE_BRASS_LINE = 0x7a4a0b;
const FORGE_IRON = 0x453d3a, FORGE_CHAR = 0x5e4636, FORGE_COPPER = 0xb8752f, FORGE_COPPER_LIGHT = 0xe0a85a, FORGE_INK = 0x241a16;
const FORGE_MOLTEN = 0xd9602b, FORGE_ORANGE = 0xffa53a, FORGE_GOLD = 0xffe07a, FORGE_MOLTEN_LINE = 0x6e2410;

/** Exact visible meter bay rectangle of a Capacitor Gun in barrel local coordinates. */
export function capacitorMeterRect(s: number, w: number): { readonly x0: number; readonly x1: number; readonly halfH: number } {
    const hs = s * 0.5, hw = w * 0.5;
    const x0 = Math.max(hullClear(s) + 2, hs - Math.min(w * 0.78, 36));
    const x1 = hs - Math.max(4.5, w * 0.11);
    return { x0, x1, halfH: hw * 0.62 };
}

/** Trapezoid from `x0` (half-height `y0`) to `x1` (half-height `y1`). */
const trap = (x0: number, y0: number, x1: number, y1: number) => shape([[x0, -y0], [x1, -y1], [x1, y1], [x0, y0]]);

/** Rounded rectangle centered vertically around y = 0. */
const bar = (x0: number, x1: number, halfH: number, r = 0) => box(x0, -halfH, x1 - x0, halfH * 2, r);

/** Curved arc band centered at (cx, 0) from -halfArc to +halfArc, with crisp angular ends. */
const arcBand = (cx: number, inner: number, outer: number, halfArc: number) => (path: Path2D): void => {
    path.moveTo(cx + inner * Math.cos(-halfArc), inner * Math.sin(-halfArc));
    path.arc(cx, 0, outer, -halfArc, halfArc);
    path.arc(cx, 0, inner, halfArc, -halfArc, true);
    path.closePath();
};

/** Safe local x clear of a standard radius-50 hull, laid out from the muzzle backwards. */
const hullClear = (s: number) => 56 - s * 0.5;
/** Safe local x clear of a radius-25 turret base. */
const turretClear = (s: number) => 30 - s * 0.5;

const BUILDERS: Record<LookId, (s: number, w: number, loaded: boolean, etchCode: number) => readonly BodyPart[]> = {
    ...SPIRAL_BARREL_BUILDERS,
    ...ANTHILL_BARREL_BUILDERS,
    ...PYRAMID_BARREL_BUILDERS,
    ...CASE_BARREL_BUILDERS,
    // Heavy dark-iron breech with broad angled copper crucible tongs cradling a glowing molten orb.
    cruciblecannon: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 44);
        const tongBase = vis0 + 8, tipX = hs + w * 0.25;
        const orbX = hs + w * 0.03, orbR = hw * 0.66;
        return [
            part(FORGE_IRON, bar(-hs, tongBase + 6, hw * 0.88, w * 0.06), { outline: FORGE_INK }),
            part(FORGE_CHAR, bar(vis0 - 2, tongBase + 5, hw * 1.0, w * 0.07), { outline: FORGE_INK, width: 0.7 }),
            part(FORGE_COPPER_LIGHT, both((path, side) => shape([
                [tongBase - 2, side * hw * 0.42],
                [hs - w * 0.08, side * hw * 1.32],
                [tipX, side * hw * 0.92],
                [tipX - w * 0.18, side * hw * 0.52],
                [hs - w * 0.12, side * hw * 0.72],
                [tongBase + 8, side * hw * 0.24],
            ])(path)), { outline: FORGE_INK, width: 0.66 }),
            part(FORGE_COPPER, both((path, side) => shape([
                [tongBase + 3, side * hw * 0.34],
                [hs - w * 0.12, side * hw * 0.84],
                [hs + w * 0.08, side * hw * 0.64],
                [tongBase + 10, side * hw * 0.2],
            ])(path)), none),
            part(FORGE_MOLTEN, discs([orbX, 0, orbR]), { outline: FORGE_MOLTEN_LINE, width: 0.65 }),
            part(FORGE_ORANGE, discs([orbX, 0, orbR * 0.74]), none),
            part(FORGE_GOLD, discs([orbX, 0, orbR * 0.44]), none),
        ];
    },

    // Split twin dark-iron barrel halves separated by a broad molten-orange central seam and copper breech clamp.
    splitcore: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 30);
        const clampEnd = vis0 + Math.min(w * 0.24, 11);
        const frontX = hs + w * 0.18;
        return [
            part(FORGE_IRON, bar(-hs, clampEnd + 2, hw * 0.94, w * 0.06), { outline: FORGE_INK }),
            part(FORGE_MOLTEN, bar(clampEnd - 2, frontX - 2, hw * 0.54, w * 0.04), { outline: FORGE_MOLTEN_LINE, width: 0.4 }),
            part(FORGE_ORANGE, bar(clampEnd - 1, frontX - 1, hw * 0.4, w * 0.03), none),
            part(FORGE_GOLD, bar(clampEnd + 2, frontX - 2, hw * 0.22, w * 0.02), none),
            part(FORGE_IRON, both((path, side) => {
                path.roundRect(clampEnd - 2, side > 0 ? hw * 0.38 : -hw * 1.08, frontX - clampEnd + 2, hw * 0.7, w * 0.07);
            }), { outline: FORGE_INK, width: 0.62 }),
            part(FORGE_CHAR, both((path, side) => {
                path.roundRect(clampEnd + 2, side > 0 ? hw * 0.56 : -hw * 0.96, Math.max(6, frontX - clampEnd - 6), hw * 0.4, w * 0.05);
            }), none),
            part(FORGE_COPPER, bar(vis0 - 2, clampEnd, hw * 1.12, w * 0.07), { outline: FORGE_INK, width: 0.66 }),
            part(FORGE_COPPER_LIGHT, bar(vis0 + 1, clampEnd - 2, hw * 0.84, w * 0.04), none),
        ];
    },

    // Twin dark-iron yoke rods carrying a wide transverse steel-billet casting head with a vertical molten ingot core.
    slabcaster: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const headX0 = Math.max(hullClear(s) + 4, hs - w * 0.34);
        const headX1 = hs + w * 0.22;
        const headMid = (headX0 + headX1) * 0.5;
        const headHalfT = (headX1 - headX0) * 0.5;
        const headHalfH = hw * 1.46;
        return [
            part(FORGE_IRON, bar(-hs, Math.min(headX0 - 6, -hs + s * 0.42), hw * 0.86, w * 0.06), { outline: FORGE_INK }),
            part(FORGE_IRON, both((path, side) => {
                path.roundRect(-hs + s * 0.2, side > 0 ? hw * 0.34 : -hw * 0.72, headX0 - (-hs + s * 0.2) + 5, hw * 0.38, w * 0.05);
            }), { outline: FORGE_INK, width: 0.68 }),
            part(FORGE_IRON, bar(headX0, headX1, headHalfH, w * 0.12), { outline: FORGE_INK, width: 0.8 }),
            part(FORGE_CHAR, bar(headX0 + headHalfT * 0.24, headX1 - headHalfT * 0.24, headHalfH * 0.86, w * 0.08), none),
            part(FORGE_COPPER, both((path, side) => {
                path.roundRect(headX0 + headHalfT * 0.24, side > 0 ? headHalfH * 0.64 : -headHalfH * 0.88, headHalfT * 1.52, headHalfH * 0.24, w * 0.04);
            }), none),
            part(FORGE_MOLTEN, bar(headMid - headHalfT * 0.52, headMid + headHalfT * 0.52, headHalfH * 0.68, w * 0.06), { outline: FORGE_MOLTEN_LINE, width: 0.36 }),
            part(FORGE_ORANGE, bar(headMid - headHalfT * 0.34, headMid + headHalfT * 0.34, headHalfH * 0.56, w * 0.04), none),
            part(FORGE_GOLD, bar(headMid - headHalfT * 0.16, headMid + headHalfT * 0.16, headHalfH * 0.42, w * 0.02), none),
        ];
    },

    // Foundry pouring crucible: rounded iron pot with glowing molten reservoir and bold tapered copper pouring spout.
    slagpourer: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const potR = hw * 1.04;
        const potX = Math.max(hullClear(s) + potR * 0.48, hs - potR * 0.64);
        const spoutEnd = hs + w * 0.38;
        return [
            part(FORGE_IRON, bar(-hs, potX, hw * 0.82, w * 0.06), { outline: FORGE_INK }),
            part(FORGE_CHAR, trap(potX + potR * 0.34, hw * 0.6, spoutEnd, hw * 0.36), { outline: FORGE_INK, width: 0.72 }),
            part(FORGE_COPPER_LIGHT, trap(spoutEnd - w * 0.26, hw * 0.46, spoutEnd - w * 0.04, hw * 0.38), { outline: FORGE_INK, width: 0.5 }),
            part(FORGE_ORANGE, bar(spoutEnd - w * 0.1, spoutEnd + w * 0.04, hw * 0.24, w * 0.04), { outline: FORGE_MOLTEN_LINE, width: 0.36 }),
            part(FORGE_GOLD, bar(spoutEnd - w * 0.06, spoutEnd + w * 0.02, hw * 0.12, w * 0.02), none),
            part(FORGE_CHAR, both((path, side) => {
                path.roundRect(potX - hw * 0.32, side > 0 ? potR * 0.72 : -potR * 1.2, hw * 0.64, potR * 0.48, w * 0.06);
            }), { outline: FORGE_INK, width: 0.62 }),
            part(FORGE_IRON, discs([potX, 0, potR]), { outline: FORGE_INK, width: 0.82 }),
            part(FORGE_MOLTEN, discs([potX + potR * 0.06, 0, potR * 0.7]), { outline: FORGE_MOLTEN_LINE, width: 0.52 }),
            part(FORGE_ORANGE, discs([potX + potR * 0.08, 0, potR * 0.5]), none),
            part(FORGE_GOLD, discs([potX + potR * 0.1, 0, potR * 0.28]), none),
        ];
    },

    // Charred-iron tube tipped with a bold swept ember-flame crown framing a bright golden diamond ember core.
    cindershot: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const crownX0 = Math.max(hullClear(s) + 1, hs - w * 0.62);
        const tipX = hs + w * 0.35;
        const span = tipX - crownX0;
        const gemX = crownX0 + span * 0.44, gemRx = span * 0.33, gemRy = hw * 0.74;
        return [
            part(FORGE_IRON, bar(-hs, crownX0 + span * 0.25, hw * 0.84, w * 0.06), { outline: FORGE_INK }),
            part(FORGE_CHAR, bar(crownX0 - 4, crownX0 + span * 0.2, hw * 0.98, w * 0.07), { outline: FORGE_INK, width: 0.68 }),
            part(FORGE_MOLTEN, shape([
                [crownX0 + span * 0.04, -hw * 1.18],
                [crownX0 + span * 0.38, -hw * 1.52],
                [crownX0 + span * 0.56, -hw * 0.86],
                [tipX, 0],
                [crownX0 + span * 0.56, hw * 0.86],
                [crownX0 + span * 0.38, hw * 1.52],
                [crownX0 + span * 0.04, hw * 1.18],
                [crownX0 + span * 0.14, 0],
            ]), { outline: FORGE_MOLTEN_LINE, width: 0.74 }),
            part(FORGE_ORANGE, shape([
                [crownX0 + span * 0.16, -hw * 0.8],
                [crownX0 + span * 0.44, -hw * 0.98],
                [tipX - span * 0.12, 0],
                [crownX0 + span * 0.44, hw * 0.98],
                [crownX0 + span * 0.16, hw * 0.8],
            ]), none),
            part(FORGE_GOLD, shape([
                [gemX + gemRx, 0], [gemX, -gemRy], [gemX - gemRx * 0.74, 0], [gemX, gemRy],
            ]), { outline: FORGE_MOLTEN_LINE, width: 0.42 }),
        ];
    },

    // Ribbed smelter radiator barrel: 3 wide bright cooling fins + molten muzzle tip whose colors shift with live heat.
    overheater: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const ribStart = Math.max(hullClear(s) + 1, hs - 40);
        const tipEnd = hs + w * 0.15;
        const span = Math.max(30, tipEnd - ribStart);
        // Thin internal outlines (0.4) keep the 3 radiator fins wide, vivid and crisp even at 40px.
        return [
            part(FORGE_IRON, bar(-hs, tipEnd - span * 0.1, hw * 0.9, w * 0.06), { outline: FORGE_INK }),
            part(0xc87a34, bar(ribStart, ribStart + span * 0.26, hw * 1.24, w * 0.07), { outline: FORGE_INK, width: 0.42 }),
            part(0xe86c28, bar(ribStart + span * 0.3, ribStart + span * 0.56, hw * 1.15, w * 0.07), { outline: FORGE_INK, width: 0.42 }),
            part(FORGE_ORANGE, bar(ribStart + span * 0.6, ribStart + span * 0.84, hw * 1.04, w * 0.07), { outline: FORGE_INK, width: 0.42 }),
            part(FORGE_GOLD, bar(ribStart + span * 0.84, tipEnd, hw * 0.82, w * 0.06), { outline: FORGE_INK, width: 0.44 }),
        ];
    },

    // Curved charred-brown smelter horseshoe intake scoop with bright copper inner cheeks and recessed molten throat.
    recaster: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const jawX0 = Math.max(hullClear(s) - 2, hs - 30);
        const tipX = hs + w * 0.32;
        const span = tipX - jawX0;
        const throatX = jawX0 + span * 0.34, throatR = hw * 0.74;
        return [
            part(FORGE_IRON, bar(-hs, jawX0 + span * 0.24, hw * 0.88, w * 0.06), { outline: FORGE_INK }),
            part(FORGE_CHAR, both((path, side) => shape([
                [jawX0 - 1, side * hw * 0.62],
                [jawX0 + span * 0.3, side * hw * 1.44],
                [jawX0 + span * 0.88, side * hw * 1.54],
                [tipX, side * hw * 1.2],
                [tipX - span * 0.14, side * hw * 0.68],
                [jawX0 + span * 0.54, side * hw * 0.82],
                [jawX0 + span * 0.22, side * hw * 0.32],
            ])(path)), { outline: FORGE_INK, width: 0.76 }),
            part(FORGE_COPPER, both((path, side) => shape([
                [jawX0 + span * 0.26, side * hw * 0.54],
                [jawX0 + span * 0.56, side * hw * 1.06],
                [tipX - span * 0.08, side * hw * 0.94],
                [jawX0 + span * 0.52, side * hw * 0.7],
                [jawX0 + span * 0.24, side * hw * 0.34],
            ])(path)), none),
            part(FORGE_COPPER_LIGHT, both((path, side) => shape([
                [jawX0 + span * 0.54, side * hw * 1.0],
                [tipX - span * 0.1, side * hw * 0.94],
                [tipX - span * 0.15, side * hw * 0.74],
                [jawX0 + span * 0.52, side * hw * 0.82],
            ])(path)), none),
            part(FORGE_MOLTEN, discs([throatX, 0, throatR]), { outline: FORGE_MOLTEN_LINE, width: 0.66 }),
            part(FORGE_ORANGE, discs([throatX + throatR * 0.06, 0, throatR * 0.72]), none),
            part(FORGE_GOLD, discs([throatX + throatR * 0.1, 0, throatR * 0.42]), none),
        ];
    },
    // Dark naval torpedo launch chute with bold white sight stripe and protruding blunt crimson warhead.
    torpedotube: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 50);
        const noseTip = hs + w * 0.44;
        const parts: BodyPart[] = [];
        if (loaded) {
            parts.push(part(0xf14e54, (path) => {
                path.moveTo(hs - 4, -hw * 0.78);
                path.quadraticCurveTo(hs + w * 0.24, -hw * 0.66, noseTip, 0);
                path.quadraticCurveTo(hs + w * 0.24, hw * 0.66, hs - 4, hw * 0.78);
                path.closePath();
            }, { outline: 0x7d1e22, width: 0.75 }));
        }
        parts.push(
            part(ICE_SLATE, bar(-hs, hs, hw * 0.96, w * 0.06), { outline: ICE_INK }),
            part(ICE_SLATE_LIGHT, bar(vis0 + 4, hs - 6, hw * 1.14, w * 0.08), { outline: ICE_INK, width: 0.75 }),
            part(ICE_SLATE, bar(vis0 + 9, hs - 15, hw * 0.66, w * 0.05), none),
            part(SNOW, bar(hs - 15, hs - 4, hw * 0.94, w * 0.04), none),
            part(ICE_INK, bar(hs - 4, hs + 2, hw * 0.88, w * 0.04), none),
        );
        return parts;
    },

    // Frost-banded steel launcher cradling a wide barbed steel-and-ice anchor fluke head.
    frostanchor: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 34);
        const bandEnd = vis0 + Math.max(12, (hs - vis0) * 0.44);
        const parts: BodyPart[] = [];
        if (loaded) {
            const tip = hs + w * 0.6, base = hs - w * 0.04;
            parts.push(
                part(STORM_STEEL, shape([
                    [tip, 0], [base + w * 0.1, -w * 0.74], [base - w * 0.08, -w * 0.52],
                    [base + w * 0.16, 0], [base - w * 0.08, w * 0.52], [base + w * 0.1, w * 0.74],
                ]), { outline: ICE_NAVY, width: 0.75 }),
                part(ICE_CYAN, shape([
                    [tip - w * 0.12, 0], [base + w * 0.22, -w * 0.34], [base + w * 0.06, 0], [base + w * 0.22, w * 0.34],
                ]), none),
            );
        }
        parts.push(
            part(ICE_SLATE, bar(-hs, hs, hw * 0.86, w * 0.06), { outline: ICE_INK }),
            part(ICE_CYAN, bar(vis0, bandEnd, hw * 1.2, w * 0.08), { outline: ICE_NAVY, width: 0.68 }),
            part(STORM_STEEL, bar(hs - 11, hs, hw * 1.06, w * 0.06), { outline: ICE_NAVY, width: 0.68 }),
        );
        return parts;
    },

    // Short dark-iron chute with a high-contrast steel spiked naval mine half-wheel and bright crimson core.
    minelayer: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 22);
        const cx = hs - 1, domeR = hw * 0.98, hornOuter = hw * 1.48;
        return [
            part(ICE_SLATE, bar(-hs, hs, hw * 0.94, w * 0.06), { outline: ICE_INK }),
            part(ICE_SLATE_LIGHT, bar(vis0 + 2, hs - 7, hw * 0.96, w * 0.05), none),
            part(0x4f6172, (path) => {
                for (const a of [-1.15, -0.58, 0, 0.58, 1.15]) {
                    const c = Math.cos(a), sn = Math.sin(a), nx = -sn, ny = c;
                    const t0 = hw * 0.26, t1 = hw * 0.2, r0 = domeR * 0.68;
                    shape([
                        [cx + r0 * c - t0 * nx, r0 * sn - t0 * ny],
                        [cx + hornOuter * c - t1 * nx, hornOuter * sn - t1 * ny],
                        [cx + hornOuter * c + t1 * nx, hornOuter * sn + t1 * ny],
                        [cx + r0 * c + t0 * nx, r0 * sn + t0 * ny],
                    ])(path);
                }
            }, { outline: ICE_INK, width: 0.52 }),
            part(0x708496, discs([cx, 0, domeR]), { outline: ICE_INK, width: 0.78 }),
            part(ICE_INK, discs([cx + hw * 0.12, 0, hw * 0.56]), none),
            part(0xff4248, discs([cx + hw * 0.14, 0, hw * 0.42]), none),
            part(0xffc9cb, discs([cx + hw * 0.1, -hw * 0.08, hw * 0.14]), none),
        ];
    },

    // Prominent pale-ice & deep-ocean spiral auger drill cone (chunky striped cone in both tank and 40px icon views).
    burrower: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 44);
        const baseX = Math.min(vis0 - 8, -hs + s * 0.34);
        const tipX = hs + w * 0.44, span = tipX - baseX;
        const coneY = (x: number) => hw * 1.06 * Math.max(0, 1 - (x - baseX) / span);
        const stripe = (f0: number, f1: number) => {
            const x0 = baseX + span * f0, x1 = baseX + span * f1;
            const x0b = baseX + span * Math.max(0.01, f0 - 0.12), x1b = baseX + span * Math.min(0.96, f1 - 0.12);
            return shape([[x0, -coneY(x0)], [x1, -coneY(x1)], [x1b, coneY(x1b)], [x0b, coneY(x0b)]]);
        };
        return [
            part(ICE_SLATE, bar(-hs, baseX + 8, hw * 1.04, w * 0.08), { outline: ICE_INK }),
            part(SNOW, shape([[baseX, -hw * 1.06], [tipX, 0], [baseX, hw * 1.06]]), { outline: ICE_NAVY, width: 0.85 }),
            part(0x23567a, stripe(0.14, 0.3), none),
            part(ICE_CYAN, stripe(0.34, 0.52), none),
            part(0x23567a, stripe(0.56, 0.72), none),
            part(ICE_SLATE, bar(vis0 - 2, vis0 + 6, hw * 1.08, w * 0.06), { outline: ICE_INK, width: 0.65 }),
        ];
    },

    // Twin chunky angled dark-slate clamp jaws holding a bold white-centered hexagonal glacier ice disc.
    skimmer: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 36);
        const discX = hs + w * 0.08, discR = w * 0.58;
        const parts: BodyPart[] = [
            part(ICE_SLATE, bar(-hs, vis0 + 16, hw * 0.88, w * 0.06), { outline: ICE_INK }),
            part(0x5a7084, both((path, side) => shape([
                [vis0 + 4, side * hw * 0.52],
                [hs - 2, side * hw * 1.62],
                [hs + w * 0.16, side * hw * 1.38],
                [vis0 + 18, side * hw * 0.34],
            ])(path)), { outline: ICE_INK, width: 0.75 }),
        ];
        if (loaded) {
            parts.push(
                part(ICE_CYAN, (path) => addPolygon(path, discX, 0, 6, 0, discR), { outline: ICE_NAVY, width: 0.8 }),
                part(ICE_BRIGHT, (path) => addPolygon(path, discX, 0, 6, 0, discR * 0.6), none),
            );
        }
        return parts;
    },

    // Armored steel breech mounting massive curved orange-copper Hull Cracker pincer jaws.
    sunder: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 44);
        const baseX = vis0 + 12, tipX = hs + w * 0.26;
        return [
            part(ICE_SLATE, bar(-hs, baseX + 6, hw * 0.94, w * 0.08), { outline: ICE_INK }),
            part(ICE_SLATE_LIGHT, bar(vis0, baseX + 2, hw * 0.64, w * 0.06), none),
            part(0x364452, bar(baseX - 2, hs - 8, hw * 0.44, w * 0.05), { outline: ICE_INK, width: 0.6 }),
            part(ICE_CLAW, both((path, side) => shape([
                [baseX - 2, side * hw * 0.5],
                [baseX + (tipX - baseX) * 0.36, side * hw * 1.54],
                [baseX + (tipX - baseX) * 0.84, side * hw * 1.48],
                [tipX, side * hw * 0.62],
                [tipX - w * 0.26, side * hw * 0.32],
                [baseX + (tipX - baseX) * 0.68, side * hw * 0.82],
                [baseX + (tipX - baseX) * 0.36, side * hw * 0.82],
                [baseX + 8, side * hw * 0.32],
            ])(path)), { outline: ICE_CLAW_LINE, width: 0.72 }),
            part(STORM_STEEL, both((path, side) => shape([
                [baseX + (tipX - baseX) * 0.44, side * hw * 0.82],
                [baseX + (tipX - baseX) * 0.68, side * hw * 0.82],
                [tipX - w * 0.22, side * hw * 0.44],
                [baseX + (tipX - baseX) * 0.5, side * hw * 0.6],
            ])(path)), none),
        ];
    },

    // Coastal lighthouse-white fog canister barrel with bold golden-brass valve collar and rounded mist diffuser dome.
    fogcannon: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const collarX0 = Math.max(hullClear(s) + 2, hs - 13);
        const domeEnd = hs + w * 0.36;
        return [
            part(0x6d89a0, (path) => {
                path.moveTo(hs - 4, -hw * 0.86);
                path.quadraticCurveTo(domeEnd + w * 0.05, -hw * 0.76, domeEnd, 0);
                path.quadraticCurveTo(domeEnd + w * 0.05, hw * 0.76, hs - 4, hw * 0.86);
                path.closePath();
            }, { outline: ICE_INK, width: 0.75 }),
            part(ICE_BRIGHT, bar(hs, domeEnd - w * 0.1, hw * 0.46, w * 0.06), none),
            part(ICE_BRASS, discs([domeEnd + w * 0.02, 0, hw * 0.3]), { outline: ICE_BRASS_LINE, width: 0.58 }),
            part(WHITE, bar(-hs, hs - 2, hw * 0.96, w * 0.08), { outline: ICE_NAVY, width: 0.8 }),
            part(ICE_BRASS, bar(collarX0, hs, hw * 1.3, w * 0.08), { outline: ICE_BRASS_LINE, width: 0.72 }),
        ];
    },
    // Golden needle in two broad copper rings: thin rings would be nothing but outline.
    lightningrod: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 1, hs - 48);
        const tipX = hs + w * 0.1, span = Math.max(20, tipX - vis0);
        return [
            part(DARK_IRON, bar(-hs, vis0 + 4, hw * 0.74)),
            part(STORM_GOLD, shape([[vis0 + span * 0.46, -hw * 0.66], [tipX, 0], [vis0 + span * 0.46, hw * 0.66]]), { outline: 0x9a6a1c, width: 0.7 }),
            part(STORM_COPPER, bar(vis0 + span * 0.34, vis0 + span * 0.56, hw * 0.88, w * 0.06), { outline: 0x9c5a20, width: 0.6 }),
            part(COPPER, bar(vis0, vis0 + span * 0.25, hw * 1.2, w * 0.07), { outline: 0x9c5a20, width: 0.6 }),
        ];
    },

    // Short, extra-wide flared brass acoustic horn with a bold dark-rimmed golden resonator bar.
    sonichorn: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const neckX = Math.max(hullClear(s) - 2, hs - 30);
        const lipW = Math.min(w * 0.24, 11), bellHalf = hw * 1.66;
        return [
            part(DARK_IRON, bar(-hs, neckX + 4, hw * 0.74)),
            part(BRASS, trap(neckX, hw * 0.68, hs - lipW * 0.5, bellHalf), { outline: 0x735612 }),
            part(DARK_IRON, bar(hs - lipW, hs + w * 0.04, bellHalf * 1.06, w * 0.06)),
            part(STORM_GOLD, bar(hs - lipW * 0.62, hs - lipW * 0.14, bellHalf * 0.9, w * 0.04), none),
        ];
    },

    // Slate wind duct that opens towards the muzzle, with a pale intake fin on either side.
    windtunnel: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 34), span = hs - vis0;
        return [
            part(STORM_STEEL, both((path, side) => shape([
                [vis0 - 2, side * hw * 0.5], [vis0 - 1, side * hw * 1.7],
                [vis0 + span * 0.46, side * hw * 1.56], [vis0 + span * 0.6, side * hw * 0.5],
            ])(path)), { outline: STORM_STEEL_LINE, width: 0.7 }),
            part(STORM_SLATE, shape([
                [-hs, -hw * 0.62], [vis0 + span * 0.3, -hw * 0.62], [hs, -hw * 1.02],
                [hs, hw * 1.02], [vis0 + span * 0.3, hw * 0.62], [-hs, hw * 0.62],
            ]), { outline: STORM_DARK, width: 0.85 }),
            part(STORM_DARK, bar(hs - Math.max(5, span * 0.18), hs, hw * 0.8), none),
            part(STORM_GOLD, discs([vis0 + span * 0.36, 0, Math.min(w * 0.17, 8)]), { outline: 0x7a5912, width: 0.6 }),
        ];
    },

    // Heavy slate capacitor block with copper terminal lugs and a visible 10-cell dark meter bay (live cells paint over it).
    capacitorgun: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const { x0, x1, halfH } = capacitorMeterRect(s, w);
        const caseX0 = x0 - 4.5, lugX0 = x0 + 3.5, lugX1 = x1 - 3.5;
        const padX = 2.2, padY = 2.0, gapX = 1.6, gapY = 2.2;
        const cw = (x1 - x0 - padX * 2 - gapX * 4) / 5;
        const ch = (halfH * 2 - padY * 2 - gapY) / 2;
        return [
            part(STORM_SLATE, bar(-hs, caseX0 + 4, hw * 0.84), { outline: STORM_DARK }),
            part(STORM_COPPER, both((path, side) => path.roundRect(lugX0, side > 0 ? hw * 0.82 : -hw * 1.32, lugX1 - lugX0, hw * 0.5, w * 0.07)), { outline: STORM_COPPER_LINE }),
            part(STORM_SLATE, bar(caseX0, hs + w * 0.04, hw * 1.02, w * 0.14), { outline: STORM_DARK }),
            part(0x252c38, bar(x0, x1, halfH, w * 0.06), none),
            // Default preview cells for hangar/inventory icons (7 lit cyan + 3 dim dark); in-game renderer draws exact 0..10 live cells.
            part(STORM_CYAN, (path) => {
                for (let i = 0; i < 7; i++) {
                    const col = i >> 1, row = i & 1;
                    path.roundRect(x0 + padX + col * (cw + gapX), -halfH + padY + row * (ch + gapY), cw, ch, 1);
                }
            }, none),
            part(0x3a4558, (path) => {
                for (let i = 7; i < 10; i++) {
                    const col = i >> 1, row = i & 1;
                    path.roundRect(x0 + padX + col * (cw + gapX), -halfH + padY + row * (ch + gapY), cw, ch, 1);
                }
            }, none),
        ];
    },

    // Long pale-steel twin electromagnetic rails ahead of an amber breech accelerator coil.
    railgun: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const coilX0 = Math.max(hullClear(s) + 2, hs - 64);
        const coilW = Math.min(w * 0.44, 17), coilX1 = coilX0 + coilW;
        return [
            part(STORM_SLATE, bar(-hs, coilX0 + 3, hw * 0.88), { outline: STORM_DARK }),
            part(STORM_STEEL, both((path, side) => path.roundRect(coilX1 - 3, side > 0 ? hw * 0.24 : -hw * 0.94, hs - coilX1 + 3, hw * 0.7, w * 0.07)), { outline: STORM_STEEL_LINE, width: 0.85 }),
            part(STORM_CYAN, both((path, side) => path.rect(coilX1 + 1, side > 0 ? hw * 0.24 : -hw * 0.4, hs - coilX1 - 3, hw * 0.16)), none),
            part(STORM_COPPER, bar(coilX0, coilX1, hw * 1.12, w * 0.08), { outline: STORM_COPPER_LINE }),
            part(STORM_GOLD, bar(coilX0 + coilW * 0.3, coilX1 - coilW * 0.3, hw * 0.76, w * 0.04), none),
        ];
    },

    // Splayed V-fork copper twin prongs with an electric cyan spark bridging the tips.
    wiregun: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const forkX = Math.max(hullClear(s) - 2, hs - 34);
        const tipX = hs + w * 0.08, tipY = hw * 1.52, armT = hw * 0.4;
        return [
            part(STORM_CYAN, (path) => {
                path.moveTo(tipX - 3, -tipY + 3);
                path.lineTo(tipX - 9, -tipY * 0.42);
                path.lineTo(tipX + 2, 0);
                path.lineTo(tipX - 9, tipY * 0.42);
                path.lineTo(tipX - 3, tipY - 3);
            }, { isLine: true, width: 0.75 }),
            part(STORM_SLATE, bar(-hs, forkX + 6, hw * 0.82), { outline: STORM_DARK }),
            part(STORM_COPPER, both((path, side) => shape([
                [forkX, side * (hw * 0.2)],
                [tipX, side * (tipY - armT)],
                [tipX, side * tipY],
                [forkX, side * (hw * 0.82)],
            ])(path)), { outline: STORM_COPPER_LINE, width: 0.9 }),
            part(STORM_STEEL, both((path, side) => discs([tipX - 1.5, side * (tipY - armT * 0.5), armT * 0.62])(path)), { outline: STORM_STEEL_LINE, width: 0.65 }),
        ];
    },

    // Point-defence barrel with two swept copper radar wings and one red lens.
    interceptor: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, x0 = turretClear(s) - 4;
        return [
            part(COPPER, both((path, side) => shape([
                [x0, side * hw * 0.5], [x0 + 9, side * hw * 1.9], [x0 + 17, side * hw * 1.7], [x0 + 12, side * hw * 0.5],
            ])(path)), { outline: 0x9c5a20, width: 0.55 }),
            part(STORM_SLATE, bar(-hs, hs + w * 0.04, hw * 0.78, w * 0.08), { outline: STORM_DARK, width: 0.7 }),
            part(0xff5a50, discs([(x0 + hs) * 0.5 + 3, 0, hw * 0.42]), none),
        ];
    },
    // Two engraved rails meet at a diamond set into the muzzle.
    etched: (s, w, _loaded, code) => {
        const quality = ETCH_QUALITY_COLOR[etchedQualityOf(code)];
        const element = etchedElementOf(code);
        const rails = quality ? parseInt(quality.slice(1), 16) : GREY;
        const gem = element ? parseInt(ELEMENTS[element].color.slice(1), 16) : WHITE;
        const hs = s / 2, x = hs - 0.43 * w;
        return [
            part(STORM_SLATE, bar(-hs, hs, 0.45 * w, 0.08 * w), { outline: STORM_DARK }),
            part(rails, both((path, side) => shape([
                [-hs, side * 0.5 * w], [x, side * 0.5 * w], [hs - 0.12 * w, side * 0.56 * w],
                [hs, side * 0.3 * w], [x, side * 0.13 * w], [-hs, side * 0.22 * w],
            ])(path)), { outline: STORM_DARK, width: 0.55 }),
            part(rails, bar(-hs, x, 0.06 * w), none),
            part(gem, shape([[x - 0.36 * w, 0], [x, -0.35 * w], [x + 0.36 * w, 0], [x, 0.35 * w]]),
                { outline: STORM_DARK, width: 0.68 }),
        ];
    },

    // Classic straight tube with one crisp raised neutral-grey muzzle collar.
    cannon: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, lip = Math.min(w * 0.28, s * 0.2);
        return [
            part(GREY, bar(-hs, hs, hw)),
            part(LIGHT, bar(hs - lip, hs, hw * 1.12, w * 0.06)),
        ];
    },

    // Full-width mouth split into twin parallel rapid-fire barrels in the visible front, clamped behind.
    gunner: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = hullClear(s), span = Math.max(14, hs - vis0);
        const splitX = hs - Math.min(span * 0.86, w * 0.78);
        const bandW = Math.min(span * 0.3, w * 0.24), bandX0 = Math.max(vis0, splitX - bandW * 0.35);
        return [
            part(GREY, bar(-hs, splitX + w * 0.12, hw)),
            part(GREY, both((path, side) => {
                path.rect(splitX, side > 0 ? hw * 0.24 : -hw, hs - splitX, hw * 0.76);
            }), { width: 0.72 }),
            part(LIGHT, bar(bandX0, bandX0 + bandW, hw * 1.14, w * 0.06), { width: 0.85 }),
        ];
    },

    // Long stepped rifle tube clear of the hull, ending in a slotted neutral muzzle brake.
    sniper: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const step = Math.max(hullClear(s) + 6, hs - Math.min(s * 0.34, 40));
        const brake = Math.min(w * 0.42, s * 0.18);
        return [
            part(GREY, bar(step - w * 0.1, hs - brake * 0.6, hw * 0.82)),
            part(GREY, bar(-hs, step, hw * 1.02)),
            part(MID, bar(hs - brake, hs, hw * 1.14, w * 0.08)),
            part(DARK, bar(hs - brake * 0.66, hs - brake * 0.34, hw * 0.68, w * 0.04), none),
        ];
    },

    // Flared cone with its collar and twin cooling slots placed cleanly in the visible front.
    machinegun: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, fw = hw * TRAPEZOID_FLARE;
        const vis0 = hullClear(s);
        const collarX = Math.max(vis0 + 8, hs - 22);
        const cw = hw + (fw - hw) * ((collarX + hs) / s);
        const slotX0 = collarX + w * 0.22, slotLen = Math.max(6, hs - slotX0 - w * 0.16);
        return [
            part(GREY, trap(-hs, hw, hs, fw)),
            part(MID, bar(collarX - w * 0.12, collarX + w * 0.12, cw * 1.06, w * 0.06)),
            part(DARK, both((path, side) => {
                path.roundRect(slotX0, side * hw * 0.56 - w * 0.08, slotLen, w * 0.16, w * 0.07);
            }), none),
        ];
    },

    // Stout siege cannon with one heavy dark muzzle ring and neutral twin bolts.
    destroyer: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, ring = Math.min(w * 0.27, s * 0.28);
        return [
            part(GREY, bar(-hs, hs - ring * 0.4, hw)),
            part(DARK, bar(hs - ring, hs, hw * 1.12, w * 0.07)),
            part(LIGHT, both((path, side) => discs([hs - ring * 0.5, side * hw * 0.7, Math.min(w * 0.075, 5.5)])(path)), none),
        ];
    },

    // Coaxial stepped layer with chamfered heavy nose and slim neutral collar.
    hunter: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, bev = Math.min(w * 0.22, s * 0.15);
        return [
            part(GREY, shape([[-hs, -hw], [hs - bev, -hw], [hs, -hw * 0.84], [hs, hw * 0.84], [hs - bev, hw], [-hs, hw]])),
            part(MID, bar(hs - bev * 1.15, hs - bev * 0.5, hw * 1.03, w * 0.05)),
        ];
    },

    // Nested barrel-grey telescoping tubes with crisp flush-stepped mouths (no caterpillar rounding).
    streamliner: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, cuff = Math.min(w * 0.2, s * 0.12);
        return [
            part(GREY, bar(-hs, hs - cuff * 0.35, hw * 0.9)),
            part(GREY, bar(hs - cuff, hs, hw * 1.04)),
        ];
    },

    // Faceted frost-blue tube with swept crystal fins kept clear of the hull and a V-notched mouth.
    frost: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const finBack = Math.max(hullClear(s) + 6, hs - 26), finFront = hs - 7;
        return [
            part(FROST, both((path, side) => shape([
                [finBack, side * hw * 0.9], [finBack - w * 0.12, side * hw * 1.24],
                [finFront, side * hw * 1.14], [finFront + w * 0.12, side * hw * 0.88],
            ])(path))),
            part(FROST, shape([[-hs, -hw], [hs, -hw], [hs - w * 0.22, -hw * 0.48], [hs - w * 0.22, hw * 0.48], [hs, hw], [-hs, hw]])),
        ];
    },

    // Flared venom trapezoid with a straight lime poison band in the visible zone and two forward needles.
    venom: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, fw = hw * TRAPEZOID_FLARE;
        const vis0 = hullClear(s);
        const bandX0 = Math.max(vis0 + 3, hs - 20), bandX1 = hs - 11;
        const bw0 = hw + (fw - hw) * ((bandX0 + hs) / s), bw1 = hw + (fw - hw) * ((bandX1 + hs) / s);
        return [
            part(VENOM_BRIGHT, both((path, side) => shape([
                [hs - w * 0.12, side * fw * 0.46],
                [hs + w * 0.24, side * fw * 0.58],
                [hs - w * 0.12, side * fw * 0.72],
            ])(path))),
            part(VENOM, trap(-hs, hw, hs, fw)),
            part(VENOM_BRIGHT, trap(bandX0, bw0 * 0.94, bandX1, bw1 * 0.94), none),
        ];
    },

    // Short flared shotgun showing three round dark bores side by side in a neutral light-grey muzzle lip.
    scattergun: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, fw = hw * TRAPEZOID_FLARE;
        const lip = Math.min(w * 0.34, Math.max(12, hs - hullClear(s) - 2));
        const lipW = hw + (fw - hw) * ((s - lip) / s);
        const boreX = hs - lip * 0.48;
        const boreR = Math.min(lip * 0.32, fw * 0.23);
        const spread = fw * 0.56;
        return [
            part(GREY, trap(-hs, hw, hs - lip * 0.4, lipW)),
            part(LIGHT, trap(hs - lip, lipW * 1.06, hs, fw * 1.06)),
            part(DARK, discs([boreX, -spread, boreR], [boreX, 0, boreR], [boreX, spread, boreR]), none),
        ];
    },

    // Tube wrapped by a chamfered octagonal brass deflector bumper near the muzzle.
    ricochet: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, cx = hs - w * 0.2, rx = w * 0.24, ry = hw * 1.38, bev = w * 0.1;
        return [
            part(GREY, bar(-hs, hs, hw)),
            part(BRASS, shape([
                [cx - rx + bev, -ry], [cx + rx - bev, -ry], [cx + rx, -ry + bev], [cx + rx, ry - bev],
                [cx + rx - bev, ry], [cx - rx + bev, ry], [cx - rx, ry - bev], [cx - rx, -ry + bev],
            ])),
            part(0xffe066, bar(cx - rx * 0.32, cx + rx * 0.32, ry * 0.62, w * 0.04), none),
        ];
    },

    // Simple wooden stock, one dark band cleanly in the visible zone, and barbed steel head when loaded.
    harpoon: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const bandX0 = Math.max(hullClear(s) + 2, hs - 17), bandX1 = bandX0 + Math.min(w * 0.22, 9);
        const parts: BodyPart[] = [];
        if (loaded) {
            const tip = hs + w * 0.66, barbX = hs - w * 0.12;
            parts.push(part(STEEL, shape([[tip, 0], [barbX, -w * 0.54], [barbX + w * 0.24, 0], [barbX, w * 0.54]]), { outline: STEEL_LINE }));
        }
        parts.push(
            part(WOOD, shape([
                [-hs, -hw], [hs, -hw], [hs, -hw * 0.42], [hs - w * 0.32, -hw * 0.36],
                [hs - w * 0.32, hw * 0.36], [hs, hw * 0.42], [hs, hw], [-hs, hw],
            ])),
            part(DARK, bar(bandX0, bandX1, hw * 1.12, w * 0.05)),
        );
        return parts;
    },

    // Stubby iron cradle carrying a large circular top-down mortar bowl and deep hollow bore.
    mortar: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, bowlX = hs - w * 0.28, outerR = w * 0.68, innerR = w * 0.42;
        return [
            part(IRON, bar(-hs, bowlX + outerR * 0.2, hw * 0.92)),
            part(DARK_IRON, both((path, side) => path.roundRect(bowlX - w * 0.16, side * outerR * 0.86 - w * 0.1, w * 0.32, w * 0.2, w * 0.06))),
            part(IRON, discs([bowlX, 0, outerR])),
            part(DARK_IRON, discs([bowlX, 0, innerR])),
        ];
    },

    // Notched tube with the steel crescent of its own shot across the mouth (empty: the open notch).
    boomerang: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const notch = hs - w * 0.26;
        const parts: BodyPart[] = [
            part(GREY, shape([[-hs, -hw], [hs, -hw], [hs, -hw * 0.5], [notch, -hw * 0.5], [notch, hw * 0.5], [hs, hw * 0.5], [hs, hw], [-hs, hw]])),
        ];
        if (loaded) {
            parts.push(part(STEEL, (path) => {
                path.moveTo(hs - w * 0.3, -w * 0.94);
                path.quadraticCurveTo(hs + w * 0.86, 0, hs - w * 0.3, w * 0.94);
                path.lineTo(hs - w * 0.54, w * 0.68);
                path.quadraticCurveTo(hs + w * 0.12, 0, hs - w * 0.54, -w * 0.68);
                path.closePath();
            }, { outline: STEEL_LINE }));
        }
        return parts;
    },

    // Frost-blue flared scoop with a clean round white snowball peeking out of the mouth by about a third.
    snowcannon: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, fw = hw * TRAPEZOID_FLARE;
        const ballR = fw * 0.72;
        const ballX = hs - ballR * 0.34;
        return [
            part(SNOW, discs([ballX, 0, ballR]), { outline: FROST_LINE }),
            part(FROST, trap(-hs, hw, hs, fw)),
        ];
    },

    // Containment barrel opening into curved claws around a plain violet orb with one curved swirl band.
    gravityshell: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const jawBase = Math.max(hullClear(s) + 1, hs - 22);
        const parts: BodyPart[] = [
            part(GREY, bar(-hs, jawBase + w * 0.1, hw)),
            part(DARK, both((path, side) => {
                path.moveTo(jawBase, side * hw * 1.04);
                path.quadraticCurveTo(hs + w * 0.06, side * hw * 1.22, hs + w * 0.14, side * hw * 0.54);
                path.lineTo(hs - w * 0.06, side * hw * 0.44);
                path.quadraticCurveTo(hs - w * 0.12, side * hw * 0.82, jawBase, side * hw * 0.62);
                path.closePath();
            })),
        ];
        if (loaded) {
            const ox = hs - w * 0.04, r = w * 0.36;
            parts.push(
                part(VIOLET, discs([ox, 0, r])),
                part(VIOLET_LIGHT, (path) => {
                    path.moveTo(ox - r * 0.66, -r * 0.5);
                    path.quadraticCurveTo(ox + r * 0.08, -r * 0.58, ox + r * 0.66, r * 0.38);
                    path.quadraticCurveTo(ox + r * 0.14, r * 0.02, ox - r * 0.66, -r * 0.16);
                    path.closePath();
                }, none),
            );
        }
        return parts;
    },

    // Ruby prism barrel tapering forward from a slim dark collar (clear of hull) to a diamond lens.
    laser: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const capX0 = Math.max(hullClear(s) + 2, hs - 25), capX1 = capX0 + Math.min(w * 0.18, 6.5);
        const parts: BodyPart[] = [
            part(RUBY, shape([[-hs, -hw], [capX1, -hw], [hs, -hw * 0.7], [hs, hw * 0.7], [capX1, hw], [-hs, hw]])),
            part(DARK, bar(capX0, capX1, hw * 1.2, w * 0.05), { width: 0.75 }),
            part(MID, bar(hs - 4, hs, hw * 0.96, w * 0.04), { width: 0.65 }),
        ];
        parts.push(loaded
            ? part(WHITE, (path) => addPolygon(path, hs + w * 0.06, 0, 4, 0, w * 0.34), { outline: RUBY, width: 0.75 })
            : part(DARK, discs([hs, 0, w * 0.22]), none));
        return parts;
    },

    // Red flared nozzle with a dark mouth and a thin orange line in it.
    flamethrower: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, fw = hw * TRAPEZOID_FLARE;
        const lipX = hs - 5.2, lw = hw + (fw - hw) * ((lipX + hs) / s);
        return [
            part(FLAME_RED, trap(-hs, hw, hs, fw)),
            part(DARK, trap(lipX, lw, hs, fw), { width: 0.65 }),
            part(FLAME_LINE, bar(hs - 3.6, hs - 1, fw * 0.74, 1), none),
        ];
    },

    // Overseer flared bay with a dark front slot holding a small light triangle drone ready to launch.
    dronebay: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, fw = hw * TRAPEZOID_FLARE;
        const slotX = Math.max(hullClear(s) - 2, hs - 15);
        const sw = hw + (fw - hw) * ((slotX + hs) / s);
        return [
            part(GREY, trap(-hs, hw, hs, fw)),
            part(DARK, trap(slotX, sw * 0.72, hs, fw * 0.78)),
            part(0xdcdcdc, shape([[hs - 2.2, 0], [slotX + 3.2, -fw * 0.36], [slotX + 3.2, fw * 0.36]]), none),
        ];
    },

    // Autonomous drone bay with its circular radar dome moved completely clear of the hull.
    autodrone: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, fw = hw * TRAPEZOID_FLARE;
        const domeR = Math.min(w * 0.25, 10.5);
        const domeX = Math.max(hullClear(s) + domeR - 3, hs - domeR + 0.5);
        return [
            part(GREY, shape([[-hs, -hw], [hs - w * 0.14, -fw * 0.94], [hs, -fw * 0.74], [hs, fw * 0.74], [hs - w * 0.14, fw * 0.94], [-hs, hw]])),
            part(DARK, discs([domeX, 0, domeR])),
            part(LIGHT, discs([domeX, 0, domeR * 0.54]), none),
        ];
    },

    // Boxy square-shouldered foundry bay with its shoulder and square hatch completely clear of the hull.
    factory: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, fw = hw * 1.56;
        const shoulderX = Math.max(hullClear(s) - 4, hs - 18);
        const hatchHalf = Math.min(w * 0.18, 7.5);
        const hatchX = hs - hatchHalf - 2.5;
        return [
            part(GREY, shape([[-hs, -hw], [shoulderX, -fw], [hs, -fw], [hs, fw], [shoulderX, fw], [-hs, hw]])),
            part(DARK, bar(hatchX - hatchHalf, hatchX + hatchHalf, hatchHalf * 1.3, 2)),
            part(LIGHT, bar(hatchX - hatchHalf * 0.55, hatchX + hatchHalf * 0.55, hatchHalf * 0.72, 1.2), none),
        ];
    },

    // Short tube with the iconic flared trap funnel and crisp dark collar.
    trapper: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, fw = hw * TRAPEZOID_FLARE, chute = w * (20 / 42);
        return [
            part(GREY, bar(-hs, hs + chute * 0.2, hw)),
            part(GREY, shape([
                [hs, -hw], [hs + chute, -fw], [hs + chute, -fw * 0.62], [hs + chute - w * 0.1, -fw * 0.5],
                [hs + chute - w * 0.1, fw * 0.5], [hs + chute, fw * 0.62], [hs + chute, fw], [hs, hw],
            ])),
            part(DARK, bar(hs - w * 0.14, hs + w * 0.04, hw * 1.08, w * 0.04)),
        ];
    },

    // Converging Rocketeer shroud over a clearly protruding grey flared launch trough and red band.
    rocket: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5, rearW = hw * TRAPEZOID_FLARE, troughEnd = hs + s * 0.2;
        const bandX0 = Math.max(hullClear(s) + 2, hs - 22), bandX1 = bandX0 + 11;
        const bw0 = rearW + (hw - rearW) * ((bandX0 + hs) / s), bw1 = rearW + (hw - rearW) * ((bandX1 + hs) / s);
        return [
            part(GREY, trap(0, hw * 0.68, troughEnd, hw * 1.24)),
            part(DARK, trap(hs - w * 0.05, hw * 0.92, troughEnd, hw * 1.12), none),
            part(GREY, trap(-hs, rearW, hs, hw)),
            part(FLAME_RED, trap(bandX0, bw0 * 0.96, bandX1, bw1 * 0.96), none),
        ];
    },

    // Compact full-width auto-turret barrel with a dark optical collar clear of the radius-25 turret base.
    autoturret: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const collarX = Math.max(turretClear(s) + 5, hs - 12);
        return [
            part(GREY, bar(-hs, hs, hw)),
            part(DARK, bar(collarX - w * 0.16, collarX + w * 0.16, hw * 1.14, w * 0.06)),
            part(LIGHT, discs([collarX, 0, w * 0.14]), none),
        ];
    },

    // Dark stalk clearly showing between two thin separate copper rings, then a plain round copper orb.
    arccoil: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const r1 = turretClear(s) + 1.5;
        const r2 = r1 + 8.8;
        const orbR = w * 0.36;
        const orbX = r2 + 8.2 + orbR;
        return [
            part(DARK, bar(-hs, orbX - orbR * 0.5, hw * 0.54), { width: 0.7 }),
            part(COPPER, bar(r1, r1 + 2.4, hw * 1.18, 1), { width: 0.48 }),
            part(COPPER, bar(r2, r2 + 2.4, hw * 1.06, 1), { width: 0.48 }),
            part(COPPER, discs([orbX, 0, orbR]), { width: 0.75 }),
        ];
    },

    // Clean white rounded emitter (slightly wider mouth) with a bold green cross clear of the turret base.
    repairbeam: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const cx = Math.max(turretClear(s) + 6, hs - 9.5);
        const a = Math.min(w * 0.3, hs - cx - 1.5), t = a * 0.38;
        return [
            part(WHITE, shape([
                [-hs, -hw], [hs - w * 0.25, -hw], [hs, -hw * 1.1],
                [hs, hw * 1.1], [hs - w * 0.25, hw], [-hs, hw],
            ]), { outline: STEEL_LINE }),
            part(HEAL_GREEN, shape([
                [cx - a, -t], [cx - t, -t], [cx - t, -a], [cx + t, -a], [cx + t, -t], [cx + a, -t],
                [cx + a, t], [cx + t, t], [cx + t, a], [cx - t, a], [cx - t, t], [cx - a, t],
            ]), { outline: 0x22783a, width: 0.3 }),
        ];
    },

    // The arm of a plate, with the clamp that holds it. The plate itself is `shieldPlateLook`.
    shieldplate: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        return [
            part(GREY, bar(-hs, hs, hw)),
            part(DARK, bar(-w * 0.24, w * 0.24, hw * 1.12, w * 0.08)),
            part(DARK, bar(hs - w * 0.22, hs + w * 0.1, hw * 1.24, w * 0.08)),
        ];
    },

    // Pinched hourglass rocket bell clear of the hull, with a flat glowing copper-orange exhaust throat at the mouth.
    thruster: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const waistX = Math.max(hullClear(s) + 6, hs - 14);
        const bellX = hs - 8;
        return [
            part(GREY, shape([[-hs, -hw], [waistX, -hw * 0.72], [hs, -hw * 1.14], [hs, hw * 1.14], [waistX, hw * 0.72], [-hs, hw]])),
            part(DARK, trap(bellX, hw * 0.86, hs, hw * 1.15)),
            part(THRUST_GLOW, trap(hs - 5.2, hw * 0.78, hs - 0.8, hw * 0.96), none),
        ];
    },
};

const barrels = new Map<string, MobBody>();

function mixHex(a: number, b: number, t: number): number {
    const r = Math.round(((a >>> 16) & 0xff) * (1 - t) + ((b >>> 16) & 0xff) * t);
    const g = Math.round(((a >>> 8) & 0xff) * (1 - t) + ((b >>> 8) & 0xff) * t);
    const bl = Math.round((a & 0xff) * (1 - t) + (b & 0xff) * t);
    return (r << 16) | (g << 8) | bl;
}

const HEAT_COLD = [0x453d3a, 0x8a8078, 0x9c9188, 0xb0a398, 0xc4b7ab] as const;
const HEAT_MID = [0x523b32, 0xb8752f, 0xd9602b, 0xff8f30, 0xffbe52] as const;
const HEAT_HOT = [0x6e321d, 0xd9602b, 0xff7e26, 0xffa53a, 0xffe07a] as const;
const HEAT_LOCKED = [0x2a2321, 0x382f2c, 0x423733, 0x4c3f3a, 0x322926] as const;

/** Keep the cached Overheater barrel paths; tint its radiator ribs by temperature and darken when locked. */
export function heatedBarrel(look: MobBody, meter: number): MobBody {
    const locked = (meter & OVERHEAT_LOCK) !== 0;
    const heat = Math.max(0, Math.min(1, (meter & (OVERHEAT_LOCK - 1)) / 100));
    const parts = look.parts.map((p, i) => {
        const idx = Math.min(i, HEAT_COLD.length - 1);
        const color = locked ? HEAT_LOCKED[idx]
            : heat < 0.5 ? mixHex(HEAT_COLD[idx], HEAT_MID[idx], heat * 2)
            : mixHex(HEAT_MID[idx], HEAT_HOT[idx], (heat - 0.5) * 2);
        return { ...p, color };
    });
    return { ...look, parts };
}

/** A barrel of the catalogue in units of the world, around its middle and with the muzzle to the right. */
export function barrelLook(kind: LookId, { size, width }: BarrelDims, isLoaded = true, wearCode: 0 | 1 | 2 | 3 | 4 | 5 = 0, etchCode = 0): MobBody {
    const key = `${kind}:${size.toFixed(1)}:${width.toFixed(1)}:${isLoaded}:${etchCode || wearCode}`;
    let look = barrels.get(key);
    if (!look) {
        if (barrels.size >= 768) barrels.clear();
        const baseParts = BUILDERS[kind](size, width, isLoaded, etchCode);
        const parts = wearCode ? appendWearFinishParts(baseParts, size, width, wearCode) : baseParts;
        barrels.set(key, look = { reach: size / 2 + width, parts });
    }
    return look;
}

const catalogue = new Map<LookId, readonly BarrelDims[]>();
const barrelFrameScratch = { size: 0, width: 0, scale: 1 };

/**
 * The barrel of the catalogue that somebody carries, by its proportions, and how many times as large it is there.
 * Tanks grow with their level, outlines do not.
 */
export function barrelFrame(kind: LookId, size: number, width: number): BarrelDims & { readonly scale: number } {
    let dims = catalogue.get(kind);
    if (!dims) {
        const { plate, rarities } = WEAPON_BY_ID[kind];
        dims = plate ? [computePlateArm(plate, 1)] : rarities.flatMap(({ barrels: layers, drone }) =>
            [...layers, ...(drone ? [{ size: drone.barrelSize, width: drone.barrelWidth }] : [])]);
        catalogue.set(kind, dims);
    }
    let found = dims[0], miss = Infinity;
    const ratio = size / width;
    for (let i = 0; i < dims.length; i++) {
        const each = dims[i];
        const off = Math.abs(each.size / each.width - ratio);
        if (off < miss) {
            found = each;
            miss = off;
        }
    }
    const scale = width / found.width;
    // The arm of a plate is as long as the core is large
    barrelFrameScratch.size = kind === "shieldplate" ? size / scale : found.size;
    barrelFrameScratch.width = found.width;
    barrelFrameScratch.scale = scale;
    return barrelFrameScratch;
}

/** Paints a body as nothing but its lines. Each part still hides those behind it, so this needs a layer of its own. */
export function drawBodyLines(ctx: CanvasRenderingContext2D, { parts }: MobBody, border: number, color: string): void {
    ctx.fillStyle = ctx.strokeStyle = color;
    for (const { path, outline, width, isLine } of parts) {
        if (outline === "none") continue;
        if (!isLine) {
            ctx.globalCompositeOperation = "destination-out";
            ctx.fill(path);
            ctx.globalCompositeOperation = "source-over";
        }
        ctx.lineWidth = border * width;
        ctx.stroke(path);
    }
}

const shieldCache = new Map<string, MobBody>();

/** The arc of a Shield Plate around the middle of its tank; what it has lost is dark, from both ends inwards. */
export function shieldPlateLook(radius: number, halfArc: number, hpRatio = 1): MobBody {
    const r = Math.round(radius * 4) / 4;
    const a = Math.round(halfArc * 100) / 100;
    const hp = Math.round(Math.max(0, Math.min(1, hpRatio)) * 20) / 20;
    const key = `${r}:${a}:${hp}`;
    let body = shieldCache.get(key);
    if (!body) {
        const band = Math.max(9, Math.min(15, r * 0.18));
        const inner = r - band * 0.5, outer = r + band * 0.5, intact = a * Math.max(0.08, hp);
        const parts: BodyPart[] = [];
        if (hp < 0.99) parts.push(part(DARK, arcBand(0, inner, outer, a), { outline: PLATE_LINE }));
        parts.push(
            part(PLATE, arcBand(0, inner, outer, intact), { outline: PLATE_LINE }),
            part(PLATE_SHEEN, arcBand(0, r + band * 0.04, r + band * 0.36, intact * 0.92), none),
        );
        body = { reach: outer, parts };
        if (shieldCache.size >= 128) shieldCache.clear();
        shieldCache.set(key, body);
    }
    return body;
}
