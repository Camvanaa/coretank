import { WEAPON_BY_ID } from "../../../shared/src";
import { addPolygon } from "./groundShapes";
import { both, box, discs, part, shape, type BodyColors, type BodyPart, type MobBody } from "./mobParts";

export type SpiralGunId = "tidelance" | "briarburst" | "fulminator" | "rimewheel" | "sunflare";

const PI = Math.PI;
const PI2 = Math.PI * 2;
const none = { outline: "none" } as const;

// Unified Deep Spiral chassis metals (abyssal dark alloys + gilded spiral bronze)
const BRONZE = 0xd4a24c, BRONZE_LIGHT = 0xf0cc7a, BRONZE_INK = 0x5c3f12;

// Water — Tidelance
const TIDE_SLATE = 0x294459, TIDE_INK = 0x152533, TIDE_DEEP = 0x1e7aa8, TIDE_AQUA = 0x3ec8f2, TIDE_FOAM = 0xebfbff;

// Grass — Briarburst
const BRIAR_DARK = 0x334732, BRIAR_INK = 0x192618, BRIAR_LEAF = 0x2ea653, BRIAR_BRIGHT = 0x62db74, BRIAR_SPORE = 0xc9f75c;

// Lightning — Fulminator
const FULMIN_STEEL = 0x343154, FULMIN_INK = 0x19172e, FULMIN_PRONG = 0x9aa8c7, FULMIN_COIL = 0x8e5ef0, FULMIN_GOLD = 0xfff099;

// Ice — Rimewheel
const RIME_SLATE = 0x273f54, RIME_INK = 0x132230, RIME_CHROME = 0xc4ddf0, RIME_CYAN = 0x68d8ff, RIME_WHITE = 0xf2fcff;

// Fire — Sunflare
const FLARE_DARK = 0x3c2921, FLARE_INK = 0x1c110c, FLARE_GOLD = 0xf2b938, FLARE_ORANGE = 0xff6e28, FLARE_CORE = 0xfff6c2;

// Burst visual event color tags matching server/src/Entity/Tank/Projectile/SpiralShots.ts
export const SPIRAL_BURST_COLORS = {
    tide: 0x2cc8f5,
    briar: 0x45d66b,
    fulmin: 0xa46eff,
    flare: 0xff8428,
} as const;

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

function tint(color: number, target: number, share: number): number {
    const r = Math.round(((color >>> 16) & 0xff) * (1 - share) + ((target >>> 16) & 0xff) * share);
    const g = Math.round(((color >>> 8) & 0xff) * (1 - share) + ((target >>> 8) & 0xff) * share);
    const b = Math.round((color & 0xff) * (1 - share) + (target & 0xff) * share);
    return (r << 16) | (g << 8) | b;
}

const bar = (x0: number, x1: number, halfH: number, r = 0) => box(x0, -halfH, x1 - x0, halfH * 2, r);
const hullClear = (s: number) => 56 - s * 0.5;

/** Overhang of each Deep Spiral barrel beyond its muzzle and to each side, in barrel widths. */
export const SPIRAL_LOOK_REACH: Readonly<Record<SpiralGunId, readonly [front: number, side: number]>> = {
    tidelance: [0.56, 0.88],
    briarburst: [0.46, 0.94],
    fulminator: [0.44, 0.78],
    rimewheel: [0.52, 0.96],
    sunflare: [0.42, 0.96],
};

/** Original flat geometric barrel builders with distinct loaded / unloaded firing poses. */
export const SPIRAL_BARREL_BUILDERS: Readonly<Record<SpiralGunId, (s: number, w: number, loaded: boolean) => readonly BodyPart[]>> = {
    // Swept hydrofoil launch rails, gilded bronze spiral ring, and protruding cerulean-foam trident lance.
    tidelance: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 48);
        const collarEnd = vis0 + Math.min(w * 0.34, 15);
        const wingEnd = hs + w * 0.14;
        const tipX = hs + w * 0.54;
        const parts: BodyPart[] = [];
        if (loaded) {
            parts.push(
                part(TIDE_AQUA, shape([
                    [tipX, 0],
                    [hs + w * 0.08, -hw * 0.9],
                    [hs - w * 0.06, -hw * 0.56],
                    [hs + w * 0.12, -hw * 0.28],
                    [hs - w * 0.18, -hw * 0.24],
                    [hs - w * 0.18, hw * 0.24],
                    [hs + w * 0.12, hw * 0.28],
                    [hs - w * 0.06, hw * 0.56],
                    [hs + w * 0.08, hw * 0.9],
                ]), { outline: TIDE_INK, width: 0.72 }),
                part(TIDE_FOAM, shape([
                    [tipX - w * 0.07, 0],
                    [hs + w * 0.04, -hw * 0.34],
                    [hs - w * 0.08, 0],
                    [hs + w * 0.04, hw * 0.34],
                ]), none),
            );
        }
        parts.push(
            part(TIDE_SLATE, bar(-hs, hs - w * 0.04, hw * 0.84, w * 0.06), { outline: TIDE_INK }),
            // Swept twin hydrofoil stabilizer rails
            part(TIDE_DEEP, both((path, side) => shape([
                [collarEnd - 2, side * hw * 0.5],
                [collarEnd + w * 0.28, side * hw * 1.56],
                [wingEnd, side * hw * 1.18],
                [hs - w * 0.08, side * hw * 0.62],
                [collarEnd + 4, side * hw * 0.34],
            ])(path)), { outline: TIDE_INK, width: 0.72 }),
            part(TIDE_AQUA, both((path, side) => shape([
                [collarEnd + 5, side * hw * 0.56],
                [collarEnd + w * 0.32, side * hw * 1.24],
                [wingEnd - w * 0.1, side * hw * 0.98],
                [hs - w * 0.12, side * hw * 0.68],
            ])(path)), none),
            // Recessed hydro channel + bronze spiral ring
            part(TIDE_INK, bar(collarEnd, hs - w * 0.04, hw * 0.34, w * 0.04), none),
            part(BRONZE, bar(vis0 - 2, collarEnd, hw * 1.06, w * 0.07), { outline: BRONZE_INK, width: 0.66 }),
            part(BRONZE_LIGHT, bar(vis0 + 1, collarEnd - 3, hw * 0.66, w * 0.04), none),
        );
        return parts;
    },

    // Serrated emerald calyx jaws cradling a spiked chartreuse bramble seedpod.
    briarburst: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 36);
        const collarEnd = vis0 + Math.min(w * 0.3, 14);
        const jawTip = hs + w * 0.3;
        const podX = hs + w * 0.08, podR = hw * 0.72;
        const parts: BodyPart[] = [
            part(BRIAR_DARK, bar(-hs, collarEnd + 6, hw * 0.9, w * 0.06), { outline: BRIAR_INK }),
            // Flared jagged emerald bramble calyx petals
            part(BRIAR_LEAF, both((path, side) => shape([
                [collarEnd - 3, side * hw * 0.54],
                [collarEnd + w * 0.18, side * hw * 1.38],
                [hs - w * 0.08, side * hw * 1.68],
                [jawTip, side * hw * 1.22],
                [jawTip - w * 0.24, side * hw * 0.72],
                [hs - w * 0.16, side * hw * 0.98],
                [collarEnd + 4, side * hw * 0.38],
            ])(path)), { outline: BRIAR_INK, width: 0.76 }),
            part(BRIAR_BRIGHT, both((path, side) => shape([
                [collarEnd + 4, side * hw * 0.66],
                [hs - w * 0.1, side * hw * 1.36],
                [jawTip - w * 0.12, side * hw * 1.08],
                [hs - w * 0.16, side * hw * 0.9],
            ])(path)), none),
            // Dark recessed calyx chamber
            part(BRIAR_INK, bar(collarEnd, hs + w * 0.02, hw * 0.5, w * 0.08), none),
            part(BRONZE, bar(vis0 - 2, collarEnd, hw * 1.08, w * 0.07), { outline: BRONZE_INK, width: 0.66 }),
            part(BRONZE_LIGHT, bar(vis0 + 1, collarEnd - 3, hw * 0.68, w * 0.04), none),
        ];
        if (loaded) {
            parts.push(
                part(BRIAR_BRIGHT, (path) => addPolygon(path, podX, 0, 12, 0, (i) => podR * (i % 2 ? 0.7 : 1.18)), { outline: BRIAR_INK, width: 0.64 }),
                part(BRIAR_SPORE, discs([podX, 0, podR * 0.54]), none),
                part(0xf2ffc4, discs([podX + podR * 0.1, -podR * 0.08, podR * 0.2]), none),
            );
        }
        return parts;
    },

    // Twin forked Tesla-steel rail prongs with 3 clearly spaced resonance chevrons along the dark storm spine.
    fulminator: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 4, hs - 54);
        const collarEnd = vis0 + Math.min(w * 0.2, 9);
        const prongStart = hs - w * 0.16;
        const prongTip = hs + w * 0.44;
        const bayStart = collarEnd + 2;
        const bayEnd = prongStart - 1;
        const step = Math.max(6, (bayEnd - bayStart) / 3);
        return [
            part(FULMIN_STEEL, bar(-hs, prongStart + 6, hw * 0.88, w * 0.06), { outline: FULMIN_INK }),
            // Twin outer storm-steel Tesla rail prongs
            part(FULMIN_PRONG, both((path, side) => shape([
                [prongStart - 3, side * hw * 0.4],
                [prongStart + w * 0.08, side * hw * 1.24],
                [prongTip, side * hw * 0.86],
                [prongTip - w * 0.15, side * hw * 0.42],
                [prongStart + w * 0.1, side * hw * 0.54],
            ])(path)), { outline: FULMIN_INK, width: 0.72 }),
            // Violet induction coil wraps around prongs
            part(FULMIN_COIL, both((path, side) => {
                path.roundRect(prongStart + w * 0.04, side > 0 ? hw * 0.52 : -hw * 1.08, w * 0.22, hw * 0.56, w * 0.05);
            }), { outline: FULMIN_INK, width: 0.48 }),
            // Recessed arc core at fork throat
            part(FULMIN_COIL, discs([prongStart + w * 0.1, 0, hw * 0.44]), { outline: FULMIN_INK, width: 0.48 }),
            part(FULMIN_GOLD, discs([prongStart + w * 0.1, 0, hw * 0.22]), none),
            // 3 distinct resonance chevron housings along the spine
            part(0x5d4e8a, (path) => {
                for (let i = 0; i < 3; i++) {
                    const cx = bayStart + step * (i + 0.5);
                    shape([
                        [cx - step * 0.34, -hw * 0.56],
                        [cx + step * 0.06, -hw * 0.56],
                        [cx + step * 0.38, 0],
                        [cx + step * 0.06, hw * 0.56],
                        [cx - step * 0.34, hw * 0.56],
                        [cx - step * 0.04, 0],
                    ])(path);
                }
            }, { outline: FULMIN_INK, width: 0.42 }),
            // Subtle violet spine highlight inside the front-most housing for icon clarity
            part(FULMIN_COIL, shape([
                [bayStart + step * 2.24, -hw * 0.34],
                [bayStart + step * 2.52, -hw * 0.34],
                [bayStart + step * 2.74, 0],
                [bayStart + step * 2.52, hw * 0.34],
                [bayStart + step * 2.24, hw * 0.34],
                [bayStart + step * 2.44, 0],
            ]), none),
            part(BRONZE, bar(vis0 - 2, collarEnd, hw * 1.06, w * 0.07), { outline: BRONZE_INK, width: 0.66 }),
            part(BRONZE_LIGHT, bar(vis0 + 1, collarEnd - 2, hw * 0.64, w * 0.04), none),
        ];
    },

    // Open-jawed glacial magnetic fork cradle gripping a prominent 6-tooth serrated frost saw-chakram.
    rimewheel: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 34);
        const collarEnd = vis0 + Math.min(w * 0.28, 13);
        const jawTip = hs + w * 0.28;
        const wheelX = hs + w * 0.04, wheelR = hw * 0.92;
        const parts: BodyPart[] = [
            part(RIME_SLATE, bar(-hs, collarEnd + 4, hw * 0.88, w * 0.06), { outline: RIME_INK }),
            // Twin curved glacial fork arms
            part(RIME_CHROME, both((path, side) => shape([
                [collarEnd - 2, side * hw * 0.52],
                [collarEnd + w * 0.2, side * hw * 1.5],
                [jawTip, side * hw * 1.32],
                [jawTip - w * 0.1, side * hw * 0.92],
                [hs - w * 0.14, side * hw * 1.02],
                [collarEnd + 4, side * hw * 0.36],
            ])(path)), { outline: RIME_INK, width: 0.74 }),
            // Cyan magnetic inner guide rails (clearly visible when wheel is out)
            part(RIME_CYAN, both((path, side) => shape([
                [collarEnd + 4, side * hw * 0.44],
                [hs - w * 0.1, side * hw * 0.92],
                [jawTip - w * 0.12, side * hw * 0.84],
                [hs - w * 0.16, side * hw * 0.7],
            ])(path)), none),
            part(BRONZE, bar(vis0 - 2, collarEnd, hw * 1.08, w * 0.07), { outline: BRONZE_INK, width: 0.66 }),
            part(BRONZE_LIGHT, bar(vis0 + 1, collarEnd - 3, hw * 0.68, w * 0.04), none),
        ];
        if (loaded) {
            // 6-toothed curved saw-chakram seated in the cradle
            parts.push(
                part(RIME_CYAN, (path) => {
                    for (let i = 0; i < 6; i++) {
                        const a0 = (i * PI2) / 6;
                        const a1 = a0 + 0.56;
                        const a2 = a0 + 0.92;
                        const x0 = wheelX + wheelR * 0.72 * Math.cos(a0), y0 = wheelR * 0.72 * Math.sin(a0);
                        const x1 = wheelX + wheelR * 1.18 * Math.cos(a1), y1 = wheelR * 1.18 * Math.sin(a1);
                        const x2 = wheelX + wheelR * 0.72 * Math.cos(a2), y2 = wheelR * 0.72 * Math.sin(a2);
                        if (i === 0) path.moveTo(x0, y0);
                        else path.lineTo(x0, y0);
                        path.lineTo(x1, y1);
                        path.lineTo(x2, y2);
                    }
                    path.closePath();
                }, { outline: RIME_INK, width: 0.66 }),
                part(RIME_WHITE, discs([wheelX, 0, wheelR * 0.62]), { outline: RIME_INK, width: 0.42 }),
                part(BRONZE, discs([wheelX, 0, wheelR * 0.28]), { outline: BRONZE_INK, width: 0.36 }),
            );
        }
        return parts;
    },

    // Heavy obsidian-bronze solar collimator with 4 radiating golden corona vanes and incandescent solar aperture.
    sunflare: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 50);
        const collarEnd = vis0 + Math.min(w * 0.28, 15);
        const vaneTip = hs + w * 0.36;
        const coreX = hs + w * 0.04, coreR = hw * 0.68;
        return [
            part(FLARE_DARK, bar(-hs, hs, hw * 0.92, w * 0.06), { outline: FLARE_INK }),
            // Outer swept royal-gold corona shield vanes
            part(FLARE_GOLD, both((path, side) => shape([
                [collarEnd, side * hw * 0.62],
                [collarEnd + w * 0.34, side * hw * 1.66],
                [vaneTip, side * hw * 1.24],
                [vaneTip - w * 0.2, side * hw * 0.82],
                [hs - w * 0.2, side * hw * 1.06],
                [collarEnd + 6, side * hw * 0.46],
            ])(path)), { outline: FLARE_INK, width: 0.76 }),
            // Inner blazing vermilion collector fins
            part(FLARE_ORANGE, both((path, side) => shape([
                [collarEnd + w * 0.14, side * hw * 0.48],
                [hs - w * 0.06, side * hw * 1.06],
                [hs + w * 0.22, side * hw * 0.72],
                [hs - w * 0.04, side * hw * 0.5],
            ])(path)), { outline: FLARE_INK, width: 0.5 }),
            // Heavy gilded collar & focusing bar
            part(BRONZE, bar(vis0 - 2, collarEnd, hw * 1.12, w * 0.07), { outline: BRONZE_INK, width: 0.68 }),
            part(FLARE_GOLD, bar(vis0 + 2, collarEnd - 3, hw * 0.76, w * 0.04), none),
            // Incandescent solar collimator aperture disc
            part(FLARE_ORANGE, discs([coreX, 0, coreR]), { outline: FLARE_INK, width: 0.68 }),
            part(FLARE_GOLD, discs([coreX, 0, coreR * 0.72]), none),
            part(FLARE_CORE, discs([coreX, 0, coreR * 0.42]), none),
        ];
    },
};

/** Original flat geometric projectile looks for all five Deep Spiral weapons (each carries exact `team` color). */
export const SPIRAL_SHOT_BUILDERS: Readonly<Record<SpiralGunId, (team: number) => MobBody>> = {
    // Sleek hydro-spearhead with swept team fins, cerulean spine, white needle core and foam chevrons.
    tidelance: (team) => ({
        reach: 1.72,
        parts: [
            part(TIDE_FOAM, (path) => {
                path.moveTo(-1.12, -0.58); path.lineTo(-1.58, -0.82);
                path.moveTo(-1.18, 0); path.lineTo(-1.66, 0);
                path.moveTo(-1.12, 0.58); path.lineTo(-1.58, 0.82);
            }, { isLine: true, width: 0.62 }),
            part(team, shape([
                [1.68, 0], [0.22, -1.04], [-0.44, -0.82], [-0.08, -0.34],
                [-1.12, -0.44], [-0.88, 0], [-1.12, 0.44], [-0.08, 0.34],
                [-0.44, 0.82], [0.22, 1.04],
            ])),
            part(TIDE_AQUA, shape([[1.42, 0], [0.18, -0.58], [-0.52, 0], [0.18, 0.58]]), none),
            part(TIDE_FOAM, shape([[1.22, 0], [0.26, -0.26], [-0.18, 0], [0.26, 0.26]]), none),
        ],
    }),

    // Chunky 6-barb bramble seedpod with team outer silhouette, emerald core and chartreuse heart.
    briarburst: (team) => ({
        reach: 1.38,
        parts: [
            part(team, (path) => addPolygon(path, 0, 0, 12, 0, (i) => (i % 2 ? 0.78 : 1.32))),
            part(BRIAR_LEAF, (path) => addPolygon(path, 0, 0, 12, 0, (i) => (i % 2 ? 0.52 : 0.92)), { outline: BRIAR_INK, width: 0.4 }),
            part(BRIAR_SPORE, discs([0, 0, 0.46]), none),
            part(0xf2ffc4, discs([0.1, -0.08, 0.18]), none),
        ],
    }),

    // Angular zigzag-finned lightning spear with team outer frame, violet arc body and white-gold bolt core.
    fulminator: (team) => ({
        reach: 1.66,
        parts: [
            part(team, shape([
                [1.62, 0], [0.28, -0.94], [-0.14, -0.46], [-0.88, -0.78],
                [-0.58, 0], [-0.88, 0.78], [-0.14, 0.46], [0.28, 0.94],
            ])),
            part(FULMIN_COIL, shape([[1.24, 0], [0.22, -0.52], [-0.46, 0], [0.22, 0.52]]), none),
            part(FULMIN_GOLD, shape([[1.02, 0], [0.24, -0.24], [-0.26, 0], [0.24, 0.24]]), none),
        ],
    }),

    // 6-blade curved frost saw-chakram with team outer teeth, cyan wheel, white snowflake hub and bronze pin.
    rimewheel: (team) => ({
        reach: 1.28,
        parts: [
            part(team, (path) => {
                for (let i = 0; i < 6; i++) {
                    const a0 = (i * PI2) / 6;
                    const a1 = a0 + 0.56;
                    const a2 = a0 + 0.92;
                    if (i === 0) path.moveTo(0.76 * Math.cos(a0), 0.76 * Math.sin(a0));
                    else path.lineTo(0.76 * Math.cos(a0), 0.76 * Math.sin(a0));
                    path.lineTo(1.24 * Math.cos(a1), 1.24 * Math.sin(a1));
                    path.lineTo(0.76 * Math.cos(a2), 0.76 * Math.sin(a2));
                }
                path.closePath();
            }),
            part(RIME_CYAN, discs([0, 0, 0.76]), { outline: RIME_INK, width: 0.45 }),
            part(RIME_WHITE, (path) => addPolygon(path, 0, 0, 12, 0, (i) => (i % 2 ? 0.3 : 0.58)), none),
            part(BRONZE, discs([0, 0, 0.22]), { outline: BRONZE_INK, width: 0.35 }),
        ],
    }),

    // Blazing 8-ray solar corona orb with team outer sun-ring, vermilion rays, solar gold ring and white-gold heart.
    sunflare: (team) => ({
        reach: 1.38,
        parts: [
            part(team, (path) => addPolygon(path, 0, 0, 16, 0, (i) => (i % 2 ? 0.94 : 1.34))),
            part(FLARE_ORANGE, (path) => addPolygon(path, 0, 0, 16, 0, (i) => (i % 2 ? 0.68 : 1.02)), { outline: FLARE_INK, width: 0.4 }),
            part(FLARE_GOLD, discs([0, 0, 0.64]), none),
            part(FLARE_CORE, discs([0, 0, 0.36]), none),
        ],
    }),
};

const fragmentCache = new Map<string, MobBody & { readonly key: string }>();

export function isSpiralFragmentShot(kind: string): kind is "briarburst" | "fulminator" {
    return kind === "briarburst" || kind === "fulminator";
}

/** Distinct fragment / overcharged shot sprites for Briarburst thorns and Fulminator overcharged bolts. */
export function spiralFragmentLook(kind: "briarburst" | "fulminator", team: number): MobBody & { readonly key: string } {
    const key = `spiralfrag:${kind}:${team}`;
    let look = fragmentCache.get(key);
    if (!look) {
        if (kind === "briarburst") {
            look = {
                key,
                reach: 1.58,
                parts: [
                    part(team, shape([[1.54, 0], [-0.42, -0.96], [-0.94, -0.64], [-0.44, 0], [-0.94, 0.64], [-0.42, 0.96]])),
                    part(BRIAR_BRIGHT, shape([[1.12, 0], [-0.26, -0.48], [-0.14, 0], [-0.26, 0.48]]), none),
                    part(BRIAR_SPORE, shape([[0.74, 0], [0.06, -0.2], [-0.08, 0], [0.06, 0.2]]), none),
                ],
            };
        } else {
            // Supercharged 4-prong Fulminator thunder-star
            look = {
                key,
                reach: 1.62,
                parts: [
                    part(team, (path) => addPolygon(path, 0, 0, 8, 0, (i) => (i === 0 ? 1.58 : i % 2 ? 0.68 : 1.38))),
                    part(FULMIN_COIL, (path) => addPolygon(path, 0, 0, 8, 0, (i) => (i % 2 ? 0.48 : 0.98)), { outline: FULMIN_INK, width: 0.4 }),
                    part(FULMIN_GOLD, (path) => addPolygon(path, 0, 0, 4, 0, 0.62), none),
                    part(tint(team, 0xffffff, 0.72), discs([0, 0, 0.24]), none),
                ],
            };
        }
        fragmentCache.set(key, look);
    }
    return look;
}

/** Live barrel firing pose overlays driven by `barrelFlags >>> 1` (`tidelance`, `fulminator`, `sunflare`). */
export function drawSpiralBarrelOverlay(
    ctx: CanvasRenderingContext2D,
    kind: string,
    size: number,
    width: number,
    border: number,
    charge: number,
    now: number,
    calm: boolean,
): void {
    const hs = size * 0.5, hw = width * 0.5;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (kind === "tidelance") {
        const pct = clamp01(charge / 100);
        const vis0 = Math.max(hullClear(size) - 2, hs - 48);
        const x0 = vis0 + Math.min(width * 0.34, 15) + 2;
        const x1 = hs - width * 0.08;
        const len = Math.max(6, x1 - x0);
        if (pct > 0.04) {
            ctx.fillStyle = pct >= 0.98 ? "#ebfbff" : "#3ec8f2";
            ctx.fillRect(x0, -hw * 0.22, len * pct, hw * 0.44);
        }
    } else if (kind === "fulminator") {
        const stacks = Math.max(0, Math.min(3, charge));
        if (stacks > 0) {
            const vis0 = Math.max(hullClear(size) - 4, hs - 54);
            const collarEnd = vis0 + Math.min(width * 0.2, 9);
            const prongStart = hs - width * 0.16;
            const prongTip = hs + width * 0.44;
            const bayStart = collarEnd + 2;
            const bayEnd = prongStart - 1;
            const step = Math.max(6, (bayEnd - bayStart) / 3);
            for (let i = 0; i < stacks; i++) {
                const cx = bayStart + step * (i + 0.5);
                ctx.beginPath();
                ctx.moveTo(cx - step * 0.3, -hw * 0.48);
                ctx.lineTo(cx + step * 0.06, -hw * 0.48);
                ctx.lineTo(cx + step * 0.34, 0);
                ctx.lineTo(cx + step * 0.06, hw * 0.48);
                ctx.lineTo(cx - step * 0.3, hw * 0.48);
                ctx.lineTo(cx - step * 0.02, 0);
                ctx.closePath();
                ctx.fillStyle = stacks >= 3 ? "#fff099" : "#b58cff";
                ctx.fill();
            }
            if (stacks >= 3) {
                // Crackling flat lightning bridge across the twin Tesla prongs
                const jitter = calm ? 0 : Math.sin(now * 0.045) * width * 0.08;
                const bx = prongTip - width * 0.14;
                ctx.beginPath();
                ctx.moveTo(bx, -hw * 0.62);
                ctx.lineTo(bx + width * 0.12 + jitter, -hw * 0.18);
                ctx.lineTo(bx - width * 0.08 - jitter, hw * 0.18);
                ctx.lineTo(bx, hw * 0.62);
                ctx.strokeStyle = "#8e5ef0";
                ctx.lineWidth = Math.max(border * 0.8, 5.2);
                ctx.stroke();
                ctx.strokeStyle = "#fff6c2";
                ctx.lineWidth = Math.max(border * 0.38, 2.4);
                ctx.stroke();
            }
        }
    } else if (kind === "sunflare") {
        const pct = clamp01(charge / 100);
        const coreX = hs + width * 0.04, coreR = hw * 0.68;
        if (pct < 0.96) {
            // Darken cooled chamber right after firing, then expand incandescent disc as reload finishes
            ctx.beginPath();
            ctx.arc(coreX, 0, coreR * 0.88, 0, PI2);
            ctx.fillStyle = "#2b1c15";
            ctx.fill();
            const r = coreR * (0.22 + 0.66 * pct);
            ctx.beginPath();
            ctx.arc(coreX, 0, r, 0, PI2);
            ctx.fillStyle = pct < 0.45 ? "#d95b26" : "#ff8428";
            ctx.fill();
            if (pct > 0.35) {
                ctx.beginPath();
                ctx.arc(coreX, 0, r * 0.64, 0, PI2);
                ctx.fillStyle = "#f2b938";
                ctx.fill();
            }
            if (pct > 0.72) {
                ctx.beginPath();
                ctx.arc(coreX, 0, r * 0.34, 0, PI2);
                ctx.fillStyle = "#fff6c2";
                ctx.fill();
            }
        }
    }
    ctx.restore();
}

/** Grounded Deep Spiral effects: `ground:spiral:briar` (bramble pod) and `ground:spiral:corona` (solar nova ring). */
export function drawSpiralGround(
    ctx: CanvasRenderingContext2D,
    name: string,
    radius: number,
    remainingTicks: number,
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

    if (name === "ground:spiral:briar") {
        const total = Math.max(1, Math.ceil(WEAPON_BY_ID.briarburst.briar!.duration * 25));
        const life = clamp01(remainingTicks / total);
        const rot = calm ? 0.2 : now * 0.0007;

        // Translucent team footprint at exact 140-unit pulse/detonation radius
        ctx.globalAlpha = 0.14;
        ctx.fillStyle = teamFill;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.fill();

        // 6 flat geometric vine spokes + emerald barbs
        ctx.globalAlpha = 0.88;
        ctx.strokeStyle = "#192618";
        ctx.lineWidth = 9;
        for (let i = 0; i < 6; i++) {
            const a = rot + (i * PI2) / 6;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(a) * radius * 0.82, Math.sin(a) * radius * 0.82);
            ctx.stroke();
        }
        ctx.strokeStyle = "#2ea653";
        ctx.lineWidth = 4.6;
        for (let i = 0; i < 6; i++) {
            const a = rot + (i * PI2) / 6;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(a) * radius * 0.82, Math.sin(a) * radius * 0.82);
            ctx.stroke();
        }

        // Central rooted bramble rosette pod
        ctx.beginPath();
        for (let i = 0; i < 12; i++) {
            const a = rot + (i * PI2) / 12;
            const r = radius * (i % 2 ? 0.18 : 0.3);
            if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
            else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fillStyle = "#62db74";
        ctx.fill();
        ctx.strokeStyle = "#192618";
        ctx.lineWidth = 5;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, 0, radius * 0.13, 0, PI2);
        ctx.fillStyle = "#c9f75c";
        ctx.fill();

        // Bold team outer rim + lime bloom countdown arc
        ctx.globalAlpha = 0.94;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.strokeStyle = teamStroke;
        ctx.lineWidth = 8;
        ctx.stroke();
        ctx.strokeStyle = teamFill;
        ctx.lineWidth = 4;
        ctx.stroke();

        if (life > 0.01) {
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(12, radius - 9), -PI * 0.5, -PI * 0.5 + life * PI2);
            ctx.strokeStyle = "#c9f75c";
            ctx.lineWidth = 3.5;
            ctx.stroke();
        }
    } else if (name === "ground:spiral:corona") {
        const rules = WEAPON_BY_ID.sunflare.flare!;
        const total = Math.max(1, Math.ceil(rules.delaySec * 25));
        const progress = 1 - clamp01(remainingTicks / total);
        const inner = radius * 0.5;

        // Outer bonus corona band (115..230) shaded distinctly from inner core
        ctx.globalAlpha = 0.16 + 0.14 * progress;
        ctx.fillStyle = "#ff6e28";
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.arc(0, 0, inner, 0, PI2, true);
        ctx.fill();

        ctx.globalAlpha = 0.12;
        ctx.fillStyle = teamFill;
        ctx.beginPath();
        ctx.arc(0, 0, inner, 0, PI2);
        ctx.fill();

        // 8 radial gold corona ticks across the outer bonus band
        const rot = calm ? 0 : now * 0.0014;
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = "#f2b938";
        ctx.lineWidth = 4.5;
        for (let i = 0; i < 8; i++) {
            const a = rot + (i * PI2) / 8;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * (inner + 10), Math.sin(a) * (inner + 10));
            ctx.lineTo(Math.cos(a) * (radius - 10), Math.sin(a) * (radius - 10));
            ctx.stroke();
        }

        // Inner boundary dashed line
        ctx.globalAlpha = 0.82;
        ctx.setLineDash([12, 10]);
        ctx.beginPath();
        ctx.arc(0, 0, inner, 0, PI2);
        ctx.strokeStyle = "#fff6c2";
        ctx.lineWidth = 3.5;
        ctx.stroke();
        ctx.setLineDash([]);

        // Expanding eclipse timing ring approaching outer radius
        const waveR = inner * 0.35 + (radius - inner * 0.35) * progress;
        ctx.globalAlpha = 0.92;
        ctx.beginPath();
        ctx.arc(0, 0, waveR, 0, PI2);
        ctx.strokeStyle = "#fff6c2";
        ctx.lineWidth = 5;
        ctx.stroke();

        // Outer exact team border
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.strokeStyle = teamStroke;
        ctx.lineWidth = 8.5;
        ctx.stroke();
        ctx.strokeStyle = teamFill;
        ctx.lineWidth = 4.2;
        ctx.stroke();
    }
    ctx.restore();
}

/** Under-entity live rings for hovering Rimewheel grind zone (`115`) and flying Sunflare scorching aura (`115`). */
export function drawSpiralLiveAura(
    ctx: CanvasRenderingContext2D,
    kind: "rimewheel" | "sunflare",
    remainingTicks: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean,
    auraRadius?: number,
): void {
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (kind === "rimewheel") {
        const rules = WEAPON_BY_ID.rimewheel.rime!;
        const r = auraRadius ?? rules.grindRadius;
        const total = Math.max(1, Math.ceil(rules.hoverSec * 25));
        const life = clamp01(remainingTicks / total);
        const spin = calm ? 0.3 : now * 0.008;

        ctx.globalAlpha = 0.14;
        ctx.fillStyle = "#68d8ff";
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, PI2);
        ctx.fill();

        // 6 rotating flat frost-saw shear arcs
        ctx.globalAlpha = 0.86;
        ctx.strokeStyle = "#132230";
        ctx.lineWidth = 9;
        for (let i = 0; i < 6; i++) {
            const a = spin + (i * PI2) / 6;
            ctx.beginPath();
            ctx.arc(0, 0, r - 6, a, a + 0.56);
            ctx.stroke();
        }
        ctx.strokeStyle = "#68d8ff";
        ctx.lineWidth = 4.5;
        for (let i = 0; i < 6; i++) {
            const a = spin + (i * PI2) / 6;
            ctx.beginPath();
            ctx.arc(0, 0, r - 6, a, a + 0.56);
            ctx.stroke();
        }

        // Exact team border & remaining hover arc
        ctx.globalAlpha = 0.92;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, PI2);
        ctx.strokeStyle = teamStroke;
        ctx.lineWidth = 7;
        ctx.stroke();
        ctx.strokeStyle = teamFill;
        ctx.lineWidth = 3.5;
        ctx.stroke();

        if (life > 0.01) {
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(10, r - 14), -PI * 0.5, -PI * 0.5 + life * PI2);
            ctx.strokeStyle = "#f2fcff";
            ctx.lineWidth = 3;
            ctx.stroke();
        }
    } else {
        // Restrained flat scorching aura boundary around flying Sunflare core
        const r = auraRadius ?? WEAPON_BY_ID.sunflare.flare!.auraRadius;
        const rot = calm ? 0 : now * 0.003;
        ctx.globalAlpha = 0.11;
        ctx.fillStyle = "#ff6e28";
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, PI2);
        ctx.fill();

        ctx.globalAlpha = 0.68;
        ctx.setLineDash([14, 12]);
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, PI2);
        ctx.strokeStyle = teamStroke;
        ctx.lineWidth = 5.5;
        ctx.stroke();
        ctx.strokeStyle = "#f2b938";
        ctx.lineWidth = 2.8;
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.globalAlpha = 0.8;
        ctx.strokeStyle = "#fff6c2";
        ctx.lineWidth = 3.5;
        for (let i = 0; i < 4; i++) {
            const a = rot + (i * PI) * 0.5;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * (r - 12), Math.sin(a) * (r - 12));
            ctx.lineTo(Math.cos(a) * (r + 4), Math.sin(a) * (r + 4));
            ctx.stroke();
        }
    }
    ctx.restore();
}

export function isSpiralBurstColor(color: number): boolean {
    return color === SPIRAL_BURST_COLORS.tide || color === SPIRAL_BURST_COLORS.briar ||
        color === SPIRAL_BURST_COLORS.fulmin || color === SPIRAL_BURST_COLORS.flare;
}

/** Wall-clipped one-shot ShellBurst visual events for Tidelance, Briarburst, Fulminator, and Sunflare. */
export function drawSpiralBurst(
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

    ctx.save();
    if (clipPoly) {
        clipPoly(ctx);
        ctx.clip();
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (color === SPIRAL_BURST_COLORS.tide) {
        // Undertow crash: outer cerulean wave ring + 6 inward foam chevrons
        const ringR = maxR * (calm ? 0.92 : 0.72 + 0.28 * Math.min(1, t * 2.2));
        ctx.globalAlpha = 0.22 * fade;
        ctx.fillStyle = "#3ec8f2";
        ctx.beginPath();
        ctx.arc(sx, sy, ringR, 0, PI2);
        ctx.fill();

        ctx.globalAlpha = 0.92 * fade;
        ctx.beginPath();
        ctx.arc(sx, sy, ringR, 0, PI2);
        ctx.strokeStyle = "#152533";
        ctx.lineWidth = Math.max(3, 9 * scale);
        ctx.stroke();
        ctx.strokeStyle = "#3ec8f2";
        ctx.lineWidth = Math.max(1.8, 5 * scale);
        ctx.stroke();

        // Inward undertow chevrons sliding toward center (dark-outlined for crisp grid contrast)
        const pullFrac = calm ? 0.54 : 0.78 - 0.42 * t;
        const chevR = maxR * pullFrac;
        const arm = Math.max(6, 20 * scale);
        ctx.beginPath();
        ctx.arc(sx, sy, maxR * (calm ? 0.34 : 0.42 - 0.2 * t), 0, PI2);
        ctx.strokeStyle = "#1e7aa8";
        ctx.lineWidth = Math.max(2, 5.5 * scale);
        ctx.stroke();
        const traceChevs = () => {
            ctx.beginPath();
            for (let i = 0; i < 6; i++) {
                const a = (i * PI2) / 6;
                const cx = sx + Math.cos(a) * chevR, cy = sy + Math.sin(a) * chevR;
                const ix = -Math.cos(a), iy = -Math.sin(a), px = -iy, py = ix;
                ctx.moveTo(cx - ix * arm + px * arm * 0.68, cy - iy * arm + py * arm * 0.68);
                ctx.lineTo(cx, cy);
                ctx.lineTo(cx - ix * arm - px * arm * 0.68, cy - iy * arm - py * arm * 0.68);
            }
        };
        traceChevs();
        ctx.strokeStyle = "#152533";
        ctx.lineWidth = Math.max(3.5, 9 * scale);
        ctx.stroke();
        traceChevs();
        ctx.strokeStyle = "#ebfbff";
        ctx.lineWidth = Math.max(1.8, 4.5 * scale);
        ctx.stroke();
    } else if (color === SPIRAL_BURST_COLORS.briar) {
        // Expanding 6-point jagged emerald thorn star + chartreuse core flash
        const grown = calm ? 0.9 : Math.min(1, 0.42 + 2.4 * t);
        ctx.globalAlpha = 0.9 * fade;
        ctx.beginPath();
        for (let i = 0; i < 12; i++) {
            const a = (i * PI2) / 12;
            const r = maxR * grown * (i % 2 ? 0.56 : 1);
            const x = sx + Math.cos(a) * r, y = sy + Math.sin(a) * r;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = "#2ea653";
        ctx.fill();
        ctx.strokeStyle = "#192618";
        ctx.lineWidth = Math.max(2.5, 7.5 * scale);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(sx, sy, maxR * grown * 0.36, 0, PI2);
        ctx.fillStyle = "#c9f75c";
        ctx.fill();
    } else if (color === SPIRAL_BURST_COLORS.fulmin) {
        // Hexagonal electric violet thunderclap + 6 white-gold radial spokes
        const grown = calm ? 0.92 : Math.min(1, 0.45 + 2.5 * t);
        ctx.globalAlpha = 0.2 * fade;
        ctx.fillStyle = "#8e5ef0";
        ctx.beginPath();
        ctx.arc(sx, sy, maxR * grown, 0, PI2);
        ctx.fill();

        ctx.globalAlpha = 0.94 * fade;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
            const a = (i * PI2) / 6;
            const x = sx + Math.cos(a) * maxR * grown, y = sy + Math.sin(a) * maxR * grown;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = "#19172e";
        ctx.lineWidth = Math.max(3, 9 * scale);
        ctx.stroke();
        ctx.strokeStyle = "#b58cff";
        ctx.lineWidth = Math.max(1.8, 5 * scale);
        ctx.stroke();

        ctx.strokeStyle = "#fff099";
        ctx.lineWidth = Math.max(1.6, 4 * scale);
        for (let i = 0; i < 6; i++) {
            const a = (i * PI2) / 6 + PI / 6;
            ctx.beginPath();
            ctx.moveTo(sx + Math.cos(a) * maxR * 0.22 * grown, sy + Math.sin(a) * maxR * 0.22 * grown);
            ctx.lineTo(sx + Math.cos(a) * maxR * 0.88 * grown, sy + Math.sin(a) * maxR * 0.88 * grown);
            ctx.stroke();
        }
    } else if (color === SPIRAL_BURST_COLORS.flare) {
        // Flat double-ring Solar Corona Nova (blazing outer band + 8 golden sun-rays)
        const grown = calm ? 0.94 : Math.min(1, 0.5 + 2.2 * t);
        const outerR = maxR * grown;
        const innerR = outerR * 0.5;

        ctx.globalAlpha = 0.88 * fade;
        ctx.beginPath();
        ctx.arc(sx, sy, outerR, 0, PI2);
        ctx.arc(sx, sy, innerR, 0, PI2, true);
        ctx.fillStyle = "#ff6e28";
        ctx.fill();

        ctx.beginPath();
        ctx.arc(sx, sy, innerR, 0, PI2);
        ctx.fillStyle = "#f2b938";
        ctx.fill();

        ctx.beginPath();
        ctx.arc(sx, sy, innerR * 0.54, 0, PI2);
        ctx.fillStyle = "#fff6c2";
        ctx.fill();

        // 8 sharp sun-ray notches across the outer band
        ctx.strokeStyle = "#fff6c2";
        ctx.lineWidth = Math.max(2, 5.5 * scale);
        for (let i = 0; i < 8; i++) {
            const a = (i * PI2) / 8;
            ctx.beginPath();
            ctx.moveTo(sx + Math.cos(a) * innerR * 0.86, sy + Math.sin(a) * innerR * 0.86);
            ctx.lineTo(sx + Math.cos(a) * outerR * 0.96, sy + Math.sin(a) * outerR * 0.96);
            ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(sx, sy, outerR, 0, PI2);
        ctx.strokeStyle = "#1c110c";
        ctx.lineWidth = Math.max(3, 8.5 * scale);
        ctx.stroke();
        ctx.strokeStyle = "#f2b938";
        ctx.lineWidth = Math.max(1.8, 4.2 * scale);
        ctx.stroke();
    }
    ctx.restore();
}
