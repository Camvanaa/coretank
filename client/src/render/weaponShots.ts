import type { LookId } from "../../../shared/src";
import { addPolygon } from "./groundShapes";
import { both, box, discs, part, shape, type MobBody } from "./mobParts";
import { SPIRAL_SHOT_BUILDERS } from "./spiralGear";
import { ANTHILL_SHOT_BUILDERS } from "./anthillGear";
import { PYRAMID_SHOT_BUILDERS } from "./pyramidGear";
import { CASE_SHOT_BUILDERS } from "./caseGear";

/** Etched barrels use the circuit's projectile; the other exclusions have no flying shot. */
export type ShotLook = Exclude<LookId, "etched" | "laser" | "flamethrower" | "arccoil" | "repairbeam" | "shieldplate" | "sonichorn" | "windtunnel">;

const PI = Math.PI;
const none = { outline: "none" } as const;

const GREY = 0x999999;
const LIGHT = 0xb4b4b4;
const DARK = 0x4c4c4c;
const STEEL = 0xdcdcdc;
const STEEL_LINE = 0x7a7a7a;
const SNOW = 0xffffff;
const ICE_PALE = 0xd6f4fc;
const VENOM_BRIGHT = 0xb9e34a;
const VIOLET = 0x7a4fc9;
const VIOLET_LIGHT = 0xc8a8ff;
const FLAME_GOLD = 0xffb347;
const WHITE = 0xf4f6f8;
const FORGE_IRON = 0x453d3a;
const FORGE_COPPER = 0xb8752f;
const FORGE_INK = 0x241a16;
const FORGE_MOLTEN = 0xd9602b;
const FORGE_ORANGE = 0xffa53a;
const FORGE_GOLD = 0xffe07a;
const FORGE_MOLTEN_LINE = 0x6e2410;

/** Blend `color` toward `target` by `share` (0..1) so accents stay pure hex for BodyColors. */
function tint(color: number, target: number, share: number): number {
    const r = Math.round(((color >>> 16) & 0xff) * (1 - share) + ((target >>> 16) & 0xff) * share);
    const g = Math.round(((color >>> 8) & 0xff) * (1 - share) + ((target >>> 8) & 0xff) * share);
    const b = Math.round((color & 0xff) * (1 - share) + (target & 0xff) * share);
    return (r << 16) | (g << 8) | b;
}

const BUILDERS: Record<ShotLook, (team: number) => MobBody> = {
    ...SPIRAL_SHOT_BUILDERS,
    ...ANTHILL_SHOT_BUILDERS,
    ...PYRAMID_SHOT_BUILDERS,
    ...CASE_SHOT_BUILDERS,
    // Concentric team-rimmed molten orb: scales cleanly from small 0.3s shot to giant 2.6x full-charge sphere.
    cruciblecannon: (team) => ({
        reach: 1.08,
        parts: [
            part(team, discs([0, 0, 1.04])),
            part(FORGE_MOLTEN, discs([0, 0, 0.74]), { outline: FORGE_MOLTEN_LINE, width: 0.45 }),
            part(FORGE_ORANGE, discs([0, 0, 0.54]), none),
            part(FORGE_GOLD, discs([0, 0, 0.28]), none),
        ],
    }),
    // Slow heavy charred-iron core shell with team outer ring and bold glowing fracture seams ready to split.
    splitcore: (team) => ({
        reach: 1.08,
        parts: [
            part(team, discs([0, 0, 1.04])),
            part(FORGE_IRON, discs([0, 0, 0.78]), { outline: FORGE_INK, width: 0.45 }),
            part(tint(team, 0xffffff, 0.58), (path) => {
                // Fracture cracks matching the +/-38 deg and +/-105 deg split seams
                path.moveTo(-0.2, -0.68); path.lineTo(0.06, -0.04); path.lineTo(0.62, -0.44);
                path.moveTo(-0.2, 0.68); path.lineTo(0.06, 0.04); path.lineTo(0.62, 0.44);
            }, { isLine: true, width: 0.82 }),
            part(FORGE_GOLD, discs([0.04, 0, 0.22]), { outline: FORGE_MOLTEN, width: 0.3 }),
        ],
    }),
    // Fallback mini billet icon (live Slab Caster renders as ground warning + landed steel billet shield).
    slabcaster: (team) => ({
        reach: 1.24,
        parts: [
            part(team, box(-0.62, -1.04, 1.24, 2.08, 0.22)),
            part(FORGE_IRON, box(-0.4, -0.82, 0.8, 1.64, 0.14), { outline: FORGE_INK, width: 0.45 }),
            part(FORGE_ORANGE, box(-0.16, -0.56, 0.32, 1.12, 0.08), none),
        ],
    }),
    // Elongated team-rimmed molten slag droplet with twin glowing orange-gold droplets inside.
    slagpourer: (team) => ({
        reach: 1.48,
        parts: [
            part(team, (path) => {
                path.moveTo(-1.42, 0);
                path.quadraticCurveTo(-0.42, -0.98, 0.3, -0.92);
                path.arc(0.18, 0, 0.94, -1.32, 1.32);
                path.quadraticCurveTo(-0.42, 0.98, -1.42, 0);
                path.closePath();
            }),
            part(FORGE_MOLTEN, (path) => {
                path.moveTo(-0.84, 0);
                path.quadraticCurveTo(-0.24, -0.58, 0.26, -0.54);
                path.arc(0.22, 0, 0.56, -1.32, 1.32);
                path.quadraticCurveTo(-0.24, 0.58, -0.84, 0);
                path.closePath();
            }, none),
            part(FORGE_ORANGE, discs([0.3, 0, 0.38], [-0.42, 0, 0.24]), none),
            part(FORGE_GOLD, discs([0.34, 0, 0.2]), none),
        ],
    }),
    // Directional 6-point jagged team-colored ember star with bright molten orange-gold core.
    cindershot: (team) => ({
        reach: 1.44,
        parts: [
            part(team, (path) => addPolygon(path, 0, 0, 12, 0, (i) => (i === 0 ? 1.42 : i % 2 ? 0.62 : 1.26))),
            part(FORGE_MOLTEN, (path) => addPolygon(path, 0, 0, 12, 0, (i) => (i === 0 ? 0.92 : i % 2 ? 0.38 : 0.78)), none),
            part(FORGE_ORANGE, discs([0.04, 0, 0.44]), none),
            part(FORGE_GOLD, discs([0.06, 0, 0.24]), none),
        ],
    }),
    // Hot rapid-fire molten tracer pellet with glowing gold core and trailing spark dot.
    overheater: (team) => ({
        reach: 1.34,
        parts: [
            part(FORGE_ORANGE, discs([-1.14, 0, 0.22]), { outline: FORGE_MOLTEN_LINE, width: 0.4 }),
            part(team, (path) => {
                path.moveTo(1.14, 0);
                path.ellipse(0.04, 0, 1.1, 0.92, 0, 0, 2 * PI);
            }),
            part(FORGE_MOLTEN, discs([0.16, 0, 0.56]), none),
            part(FORGE_ORANGE, discs([0.2, 0, 0.38]), none),
            part(FORGE_GOLD, discs([0.24, 0, 0.18]), none),
        ],
    }),
    // Heavy multi-ringed forged scrap round: team rim, dark-iron recast collar with copper lugs, molten heart.
    recaster: (team) => ({
        reach: 1.08,
        parts: [
            part(team, discs([0, 0, 1.04])),
            part(FORGE_IRON, discs([0, 0, 0.78]), { outline: FORGE_INK, width: 0.44 }),
            part(FORGE_COPPER, (path) => {
                for (let i = 0; i < 4; i++) {
                    const a = PI / 4 + i * PI * 0.5, c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
                    shape([
                        [0.54 * c - 0.14 * nx, 0.54 * s - 0.14 * ny],
                        [0.8 * c - 0.12 * nx, 0.8 * s - 0.12 * ny],
                        [0.8 * c + 0.12 * nx, 0.8 * s + 0.12 * ny],
                        [0.54 * c + 0.14 * nx, 0.54 * s + 0.14 * ny],
                    ])(path);
                }
            }, none),
            part(FORGE_MOLTEN, discs([0, 0, 0.54]), { outline: FORGE_MOLTEN_LINE, width: 0.36 }),
            part(FORGE_ORANGE, discs([0, 0, 0.36]), none),
            part(FORGE_GOLD, discs([0, 0, 0.18]), none),
        ],
    }),
    // Streamlined team-colored naval torpedo with bold white waist stripe and triple white water-wake streaks.
    torpedotube: (team) => ({
        reach: 1.66,
        parts: [
            part(SNOW, (path) => {
                path.moveTo(-1.26, -0.34); path.lineTo(-1.62, -0.44);
                path.moveTo(-1.28, 0); path.lineTo(-1.66, 0);
                path.moveTo(-1.26, 0.34); path.lineTo(-1.62, 0.44);
            }, { isLine: true, width: 0.65 }),
            part(DARK, shape([[-1.18, -0.68], [-0.74, -0.58], [-0.74, 0.58], [-1.18, 0.68]]), { outline: 0x222930, width: 0.7 }),
            part(team, (path) => {
                path.moveTo(-1.02, -0.74);
                path.lineTo(0.42, -0.74);
                path.quadraticCurveTo(1.16, -0.56, 1.46, 0);
                path.quadraticCurveTo(1.16, 0.56, 0.42, 0.74);
                path.lineTo(-1.02, 0.74);
                path.closePath();
            }),
            part(SNOW, box(-0.02, -0.71, 0.36, 1.42, 0.04), none),
        ],
    }),
    // Heavy barbed steel-and-team glacier anchor head with faceted diamond crystal core.
    frostanchor: (team) => ({
        reach: 1.72,
        parts: [
            part(STEEL, shape([
                [1.64, 0], [-0.24, -1.32], [-0.66, -1.04], [-0.14, -0.34],
                [-1.34, -0.34], [-1.34, 0.34], [-0.14, 0.34], [-0.66, 1.04], [-0.24, 1.32],
            ]), { outline: 0x264863, width: 0.85 }),
            part(team, (path) => addPolygon(path, 0.14, 0, 4, 0, 0.78), { width: 0.75 }),
            part(ICE_PALE, (path) => addPolygon(path, 0.14, 0, 4, 0, 0.34), none),
        ],
    }),
    // Chunky 8-studded team-colored proximity naval mine with pale inner ring and dark contact horns.
    minelayer: (team) => ({
        reach: 1.42,
        parts: [
            part(DARK, (path) => {
                for (let i = 0; i < 8; i++) {
                    const a = (i * PI) / 4, c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
                    shape([
                        [0.72 * c - 0.18 * nx, 0.72 * s - 0.18 * ny],
                        [1.36 * c - 0.13 * nx, 1.36 * s - 0.13 * ny],
                        [1.36 * c + 0.13 * nx, 1.36 * s + 0.13 * ny],
                        [0.72 * c + 0.18 * nx, 0.72 * s + 0.18 * ny],
                    ])(path);
                }
            }, { outline: 0x222930, width: 0.7 }),
            part(team, discs([0, 0, 0.96])),
            part(tint(team, 0xffffff, 0.55), discs([0, 0, 0.58]), none),
            part(team, discs([0, 0, 0.32]), { width: 0.6 }),
        ],
    }),
    // Conical subterranean team-colored auger drill round (mostly underground via `ground:frozen:drill`).
    burrower: (team) => ({
        reach: 1.62,
        parts: [
            part(team, shape([[1.56, 0], [-0.94, -0.96], [-1.18, -0.68], [-1.18, 0.68], [-0.94, 0.96]])),
            part(ICE_PALE, shape([[0.48, -0.54], [0.88, -0.34], [0.54, 0.48], [0.14, 0.64]]), none),
            part(ICE_PALE, shape([[-0.38, -0.78], [-0.02, -0.68], [-0.36, 0.78], [-0.72, 0.88]]), none),
        ],
    }),
    // Faceted hexagonal ice-skimming puck with bright white inner hexagon and directional wall-slide chevron.
    skimmer: (team) => ({
        reach: 1.24,
        parts: [
            part(team, (path) => addPolygon(path, 0, 0, 6, 0, 1.18)),
            part(ICE_PALE, (path) => addPolygon(path, 0, 0, 6, 0, 0.74), { outline: 0x1b4c70, width: 0.55 }),
            part(SNOW, (path) => addPolygon(path, 0, 0, 6, 0, 0.4), none),
            part(team, shape([[1.12, 0], [0.64, -0.34], [0.78, 0], [0.64, 0.34]]), none),
        ],
    }),
    // Heavy armor-cracking breaker wedge with hardened copper collar and pale-steel forked chisel tip.
    sunder: (team) => ({
        reach: 1.66,
        parts: [
            part(team, shape([[-1.38, -0.78], [0.44, -0.78], [1.56, -0.36], [1.12, 0], [1.56, 0.36], [0.44, 0.78], [-1.38, 0.78]])),
            part(0xe47e2c, box(-0.22, -0.84, 0.44, 1.68, 0.1), { outline: 0x6e340c, width: 0.7 }),
            part(STEEL, shape([[0.48, -0.58], [1.46, -0.32], [1.02, 0], [1.46, 0.32], [0.48, 0.58]]), { outline: 0x3b4a59, width: 0.55 }),
        ],
    }),
    // Pressurized team-colored fog canister capsule with white pressure band and golden-brass valve cap.
    fogcannon: (team) => ({
        reach: 1.32,
        parts: [
            part(team, (path) => path.roundRect(-1.1, -0.76, 2.08, 1.52, 0.58)),
            part(SNOW, box(-0.24, -0.74, 0.36, 1.48, 0.04), none),
            part(0xeba331, box(0.76, -0.44, 0.42, 0.88, 0.18), { outline: 0x7a4a0b, width: 0.65 }),
        ],
    }),
    // Copper-collared conducting dart pin with golden conductive tip.
    lightningrod: (team) => ({
        reach: 1.85,
        parts: [
            part(team, shape([[1.8, 0], [0.22, -0.96], [-1.32, -0.58], [-1.02, 0], [-1.32, 0.58], [0.22, 0.96]])),
            part(0xffe055, shape([[1.76, 0], [0.64, -0.52], [0.64, 0.52]]), { outline: 0x8a5d14, width: 0.7 }),
            part(0xe89b38, box(-0.26, -1.14, 0.52, 2.28, 0.16), { outline: 0x753c12, width: 0.85 }),
            part(0xffe066, box(-0.1, -0.82, 0.2, 1.64, 0.08), none),
        ],
    }),
    // Electric plasma orb encircled by a segmented team-colored discharge ring with spark ticks.
    capacitorgun: (team) => ({
        reach: 1.48,
        parts: [
            part(team, (path) => {
                for (let i = 0; i < 3; i++) {
                    const a0 = i * ((2 * PI) / 3) - 0.72, a1 = a0 + 1.44;
                    path.moveTo(1.12 * Math.cos(a0), 1.12 * Math.sin(a0));
                    path.arc(0, 0, 1.38, a0, a1);
                    path.arc(0, 0, 1.12, a1, a0, true);
                    path.closePath();
                }
            }, { width: 0.65 }),
            part(0xffe055, (path) => {
                for (let i = 0; i < 3; i++) {
                    const a = i * ((2 * PI) / 3) + 1.05, c = Math.cos(a), s = Math.sin(a);
                    shape([[c * 0.95 - s * 0.12, s * 0.95 + c * 0.12], [c * 1.44, s * 1.44], [c * 0.95 + s * 0.12, s * 0.95 - c * 0.12]])(path);
                }
            }, { outline: 0x8a5d14, width: 0.55 }),
            part(team, discs([0, 0, 0.9])),
            part(tint(team, 0xffffff, 0.45), discs([0, 0, 0.6]), none),
            part(0xfff5b8, discs([0, 0, 0.34]), none),
        ],
    }),
    // High-velocity steel rail slug wrapped in a bright cyan-white chevron frame with tail fins.
    railgun: (team) => ({
        reach: 1.76,
        parts: [
            part(team, shape([[1.68, 0], [0.36, -0.94], [-1.36, -0.74], [-0.96, 0], [-1.36, 0.74], [0.36, 0.94]])),
            part(0x9ceeff, shape([[1.62, 0], [0.42, -0.84], [0.06, -0.84], [1.06, 0], [0.06, 0.84], [0.42, 0.84]]), { outline: 0x266a88, width: 0.55 }),
            part(WHITE, box(-0.88, -0.22, 1.42, 0.44, 0.14), none),
        ],
    }),
    // Paired angular copper-cored arrowhead anchor for Wire Gun.
    wiregun: (team) => ({
        reach: 1.62,
        parts: [
            part(team, shape([[1.56, 0], [0.04, -1.12], [-1.24, -0.84], [-0.52, 0], [-1.24, 0.84], [0.04, 1.12]])),
            part(0xf2b544, shape([[0.86, 0], [-0.04, -0.62], [-0.46, 0], [-0.04, 0.62]]), { outline: 0x753c12, width: 0.6 }),
            part(0x88edff, discs([0.08, 0, 0.24]), none),
        ],
    }),
    // Fast point-defense tracer needle tipped with a bright 4-point intercept spark star.
    interceptor: (team) => ({
        reach: 1.76,
        parts: [
            part(team, shape([[1.42, 0], [-0.18, -0.58], [-1.52, -0.26], [-1.52, 0.26], [-0.18, 0.58]])),
            part(0xffe45e, (path) => addPolygon(path, 0.56, 0, 8, 0, (i) => (i % 2 ? 0.38 : 1.14)), { outline: 0x8a5d14, width: 0.65 }),
            part(WHITE, (path) => addPolygon(path, 0.56, 0, 8, 0, (i) => (i % 2 ? 0.16 : 0.54)), none),
        ],
    }),
    // Signature plain diep disc with nothing on it.
    cannon: (team) => ({
        reach: 1.05,
        parts: [part(team, discs([0, 0, 1]))],
    }),

    // Compact flat-backed capsule with a short centered highlight on the axis of flight.
    gunner: (team) => ({
        reach: 1.28,
        parts: [
            part(team, (path) => path.roundRect(-1.22, -0.95, 2.3, 1.9, [0.28, 0.95, 0.95, 0.28])),
            part(tint(team, 0xffffff, 0.45), box(-0.56, -0.14, 1.04, 0.28, 0.14), none),
        ],
    }),

    // Pointed high-velocity ogive dart with a symmetrical axis facet.
    sniper: (team) => ({
        reach: 1.54,
        parts: [
            part(team, (path) => {
                path.moveTo(1.15, 0);
                path.quadraticCurveTo(0.45, -0.98, -0.55, -0.94);
                path.lineTo(-1.5, -0.44);
                path.lineTo(-1.5, 0.44);
                path.lineTo(-0.55, 0.94);
                path.quadraticCurveTo(0.45, 0.98, 1.15, 0);
                path.closePath();
            }),
            part(tint(team, 0xffffff, 0.48), shape([[0.8, 0], [0.04, -0.34], [-0.42, 0], [0.04, 0.34]]), none),
        ],
    }),

    // Clean slightly elongated oval for rapid spray fire.
    machinegun: (team) => ({
        reach: 1.18,
        parts: [
            part(team, (path) => {
                path.moveTo(1.1, 0);
                path.ellipse(-0.02, 0, 1.12, 0.96, 0, 0, 2 * PI);
            }),
        ],
    }),

    // Massive siege round with a centered dark-iron armor ring.
    destroyer: (team) => ({
        reach: 1.08,
        parts: [
            part(team, discs([0, 0, 1.04])),
            part(DARK, discs([0, 0, 0.54]), none),
            part(team, discs([0, 0, 0.32]), none),
        ],
    }),

    // Broad-shouldered swallowtail dart with a centered axis nose facet.
    hunter: (team) => ({
        reach: 1.52,
        parts: [
            part(team, shape([[1.15, 0], [0.2, -0.96], [-1.44, -0.92], [-0.96, 0], [-1.44, 0.92], [0.2, 0.96]])),
            part(tint(team, 0xffffff, 0.48), shape([[0.84, 0], [0.06, -0.42], [-0.28, 0], [0.06, 0.42]]), none),
        ],
    }),

    // Sleek small teardrop with a symmetrical pale core along the axis.
    streamliner: (team) => ({
        reach: 1.48,
        parts: [
            part(team, (path) => {
                path.moveTo(-1.46, 0);
                path.quadraticCurveTo(-0.35, -1.04, 0.36, -0.94);
                path.arc(0.12, 0, 0.96, -1.32, 1.32);
                path.quadraticCurveTo(-0.35, 1.04, -1.46, 0);
                path.closePath();
            }),
            part(tint(team, 0xffffff, 0.45), (path) => {
                path.moveTo(0.46, 0);
                path.ellipse(0.12, 0, 0.34, 0.22, 0, 0, 2 * PI);
            }, none),
        ],
    }),

    // Symmetrical 6-pointed frost crystal star with a crisp pale-ice core.
    frost: (team) => ({
        reach: 1.18,
        parts: [
            part(team, (path) => addPolygon(path, 0, 0, 12, 0, (i) => (i % 2 ? 0.8 : 1.15))),
            part(ICE_PALE, (path) => addPolygon(path, 0, 0, 12, 0, (i) => (i % 2 ? 0.28 : 0.62)), none),
        ],
    }),

    // Symmetrical venom drop pointing behind with one centered lime core on the axis.
    venom: (team) => ({
        reach: 1.5,
        parts: [
            part(team, (path) => {
                path.moveTo(-1.46, 0);
                path.quadraticCurveTo(-0.4, -1.04, 0.34, -0.96);
                path.arc(0.08, 0, 0.98, -1.34, 1.34);
                path.quadraticCurveTo(-0.4, 1.04, -1.46, 0);
                path.closePath();
            }),
            part(VENOM_BRIGHT, (path) => {
                path.moveTo(-0.68, 0);
                path.quadraticCurveTo(-0.14, -0.44, 0.24, -0.4);
                path.arc(0.12, 0, 0.42, -1.3, 1.3);
                path.quadraticCurveTo(-0.14, 0.44, -0.68, 0);
                path.closePath();
            }, none),
        ],
    }),

    // Faceted 6-sided hex buckshot pellet with a symmetrical lighter inner hex.
    scattergun: (team) => ({
        reach: 1.08,
        parts: [
            part(team, (path) => addPolygon(path, 0, 0, 6, 0, 1.06)),
            part(tint(team, 0xffffff, 0.4), (path) => addPolygon(path, 0, 0, 6, 0, 0.52), none),
        ],
    }),

    // Faceted 8-sided octagon with a smaller, lighter centered octagon inside.
    ricochet: (team) => ({
        reach: 1.1,
        parts: [
            part(team, (path) => addPolygon(path, 0, 0, 8, PI / 8, 1.06)),
            part(tint(team, 0xffffff, 0.48), (path) => addPolygon(path, 0, 0, 8, PI / 8, 0.58), none),
        ],
    }),

    // Full-size barbed steel harpoon head (matching 34 front, 30 each side) with large symmetrical team body.
    harpoon: (team) => ({
        reach: 2.02,
        parts: [
            part(STEEL, shape([[2.0, 0], [-1.64, -1.76], [-0.58, 0], [-1.64, 1.76]]), { outline: STEEL_LINE }),
            part(team, shape([[1.02, 0], [-0.94, -1.04], [-0.46, -0.34], [-1.36, -0.34], [-1.36, 0.34], [-0.46, 0.34], [-0.94, 1.04]])),
        ],
    }),

    // Top-down mortar bomb: four stout dark stabilizer fins around a team warhead and amber fuse.
    mortar: (team) => ({
        reach: 1.15,
        parts: [
            part(DARK, (path) => {
                for (let i = 0; i < 4; i++) {
                    const a = PI / 4 + (i * PI) / 2, ca = Math.cos(a), sa = Math.sin(a);
                    const p = (u: number, v: number): [number, number] => [u * ca - v * sa, u * sa + v * ca];
                    shape([p(0.6, -0.24), p(1.14, -0.18), p(1.14, 0.18), p(0.6, 0.24)])(path);
                }
            }),
            part(team, discs([0, 0, 0.96])),
            part(DARK, discs([0, 0, 0.42]), none),
            part(FLAME_GOLD, discs([0, 0, 0.2]), none),
        ],
    }),

    // Spinning neutral steel boomerang crescent with a large team-colored central bend.
    boomerang: (team) => ({
        reach: 1.4,
        parts: [
            part(STEEL, (path) => {
                path.moveTo(-1.12, 0.66);
                path.quadraticCurveTo(0, -1.42, 1.12, 0.66);
                path.lineTo(0.68, 0.92);
                path.quadraticCurveTo(0, -0.46, -0.68, 0.92);
                path.closePath();
            }, { outline: STEEL_LINE }),
            part(team, (path) => {
                path.moveTo(-0.74, 0.14);
                path.quadraticCurveTo(0, -1.16, 0.74, 0.14);
                path.lineTo(0.46, 0.34);
                path.quadraticCurveTo(0, -0.5, -0.46, 0.34);
                path.closePath();
            }, { width: 0.75 }),
        ],
    }),

    // White snowball inside a thick team-colored ring.
    snowcannon: (team) => ({
        reach: 1.08,
        parts: [
            part(team, discs([0, 0, 1.04])),
            part(SNOW, discs([0, 0, 0.66]), none),
        ],
    }),

    // Team outer ring holding a plain violet sphere with one lighter curved swirl band (no pupil or glint).
    gravityshell: (team) => ({
        reach: 1.08,
        parts: [
            part(team, discs([0, 0, 1.05])),
            part(VIOLET, discs([0, 0, 0.66]), none),
            part(VIOLET_LIGHT, (path) => {
                path.moveTo(-0.48, -0.34);
                path.quadraticCurveTo(0.06, -0.42, 0.48, 0.28);
                path.quadraticCurveTo(0.1, 0.04, -0.48, -0.08);
                path.closePath();
            }, none),
        ],
    }),

    // Sleek team-colored triangular delta drone keeping the exact equilateral reach.
    dronebay: (team) => ({
        reach: 1.42,
        parts: [
            part(team, shape([[1.41, 0], [-0.71, -1.22], [-0.46, 0], [-0.71, 1.22]])),
            part(tint(team, 0xffffff, 0.45), shape([[0.76, 0], [-0.12, -0.44], [0.06, 0], [-0.12, 0.44]]), none),
        ],
    }),

    // Autonomous triangular drone with a centered dark sensor dome.
    autodrone: (team) => ({
        reach: 1.42,
        parts: [
            part(team, shape([[1.41, 0], [-0.71, -1.22], [-0.71, 1.22]])),
            part(DARK, discs([-0.06, 0, 0.44]), none),
            part(LIGHT, discs([0.02, 0, 0.22]), none),
        ],
    }),

    // Factory minion: compact round mini-tank with a front gun and centered square roof plate.
    factory: (team) => ({
        reach: 1.72,
        parts: [
            part(GREY, box(0, -0.46, 1.66, 0.92)),
            part(LIGHT, box(1.3, -0.52, 0.36, 1.04, 0.08)),
            part(team, discs([0, 0, 1])),
            part(tint(team, 0xffffff, 0.35), box(-0.36, -0.36, 0.72, 0.72, 0.12), none),
        ],
    }),

    // Classic 3-pointed caltrop trap with a centered dark anchor hub.
    trapper: (team) => ({
        reach: 1.42,
        parts: [
            part(team, (path) => addPolygon(path, 0, 0, 6, 0, (i) => (i % 2 ? 0.56 : 1.41))),
            part(DARK, discs([0, 0, 0.34]), none),
            part(LIGHT, discs([0, 0, 0.14]), none),
        ],
    }),

    // Streamlined team-colored rocket with dark swept fins, thruster bell, white nose collar and flame.
    rocket: (team) => ({
        reach: 1.65,
        parts: [
            part(FLAME_GOLD, shape([[-1.04, -0.34], [-1.62, 0], [-1.04, 0.34]]), none),
            part(DARK, (path) => {
                shape([[-1.18, -0.66], [-0.66, -0.44], [-0.66, 0.44], [-1.18, 0.66]])(path);
                both((p, side) => shape([[-1.06, side * 1.14], [-0.94, side * 0.48], [-0.08, side * 0.52]])(p))(path);
            }, { width: 0.85 }),
            part(team, (path) => {
                path.moveTo(-0.84, -0.82);
                path.lineTo(0.28, -0.86);
                path.quadraticCurveTo(1.02, -0.66, 1.28, 0);
                path.quadraticCurveTo(1.02, 0.66, 0.28, 0.86);
                path.lineTo(-0.84, 0.82);
                path.closePath();
            }),
            part(WHITE, box(0.06, -0.78, 0.3, 1.56, 0.08), none),
        ],
    }),

    // Compact pointed kite-diamond tracking bolt.
    autoturret: (team) => ({
        reach: 1.14,
        parts: [
            part(team, (path) => {
                path.moveTo(1.14, 0);
                path.quadraticCurveTo(0.42, -0.96, -0.1, -0.96);
                path.quadraticCurveTo(-0.98, -0.78, -1.04, 0);
                path.quadraticCurveTo(-0.98, 0.78, -0.1, 0.96);
                path.quadraticCurveTo(0.42, 0.96, 1.14, 0);
                path.closePath();
            }),
        ],
    }),

    // Thick simple crescent of exhaust, convex to the front, with no dot.
    thruster: (team) => ({
        reach: 1.12,
        parts: [
            part(team, (path) => {
                path.moveTo(1.06, 0);
                path.quadraticCurveTo(0.92, -0.96, -0.58, -0.98);
                path.quadraticCurveTo(-0.94, -0.94, -0.76, -0.62);
                path.quadraticCurveTo(-0.08, 0, -0.76, 0.62);
                path.quadraticCurveTo(-0.94, 0.94, -0.58, 0.98);
                path.quadraticCurveTo(0.92, 0.96, 1.06, 0);
                path.closePath();
            }),
        ],
    }),
};

const shots = new Map<string, MobBody & { readonly key: string }>();
const splitShards = new Map<number, MobBody & { readonly key: string }>();

export const hasShotLook = (kind: LookId): kind is ShotLook => kind in BUILDERS;

/** The shot of a weapon for a collision radius of 1, flying to the right. Most of it has the colour of its team. */
export function shotLook(kind: ShotLook, team: number): MobBody & { readonly key: string } {
    const key = `${kind}:${team}`;
    let look = shots.get(key);
    if (!look) shots.set(key, look = { key, ...BUILDERS[kind](team) });
    return look;
}

/** High-speed armor-piercing shard released when a Splitcore shell bursts (half the mother shell's radius). */
export function splitShardLook(team: number): MobBody & { readonly key: string } {
    let look = splitShards.get(team);
    if (!look) {
        look = {
            key: `splitshard:${team}`,
            reach: 1.56,
            parts: [
                part(team, shape([[1.52, 0], [-0.88, -1.08], [-0.42, 0], [-0.88, 1.08]])),
                part(tint(team, 0xffffff, 0.5), shape([[1.08, 0], [-0.46, -0.56], [-0.18, 0], [-0.46, 0.56]]), none),
                part(FORGE_ORANGE, shape([[0.54, 0], [-0.16, -0.22], [-0.34, 0], [-0.16, 0.22]]), none),
            ],
        };
        splitShards.set(team, look);
    }
    return look;
}
