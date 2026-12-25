import type { LookId } from "../../../shared/src";
import { addPolygon } from "./groundShapes";
import { both, box, discs, part, shape, type MobBody } from "./mobParts";

/** The other weapons strike without anything that flies. */
export type ShotLook = Exclude<LookId, "laser" | "flamethrower" | "arccoil" | "repairbeam" | "shieldplate">;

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

/** Blend `color` toward `target` by `share` (0..1) so accents stay pure hex for BodyColors. */
function tint(color: number, target: number, share: number): number {
    const r = Math.round(((color >>> 16) & 0xff) * (1 - share) + ((target >>> 16) & 0xff) * share);
    const g = Math.round(((color >>> 8) & 0xff) * (1 - share) + ((target >>> 8) & 0xff) * share);
    const b = Math.round((color & 0xff) * (1 - share) + (target & 0xff) * share);
    return (r << 16) | (g << 8) | b;
}

const BUILDERS: Record<ShotLook, (team: number) => MobBody> = {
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

export const hasShotLook = (kind: LookId): kind is ShotLook => kind in BUILDERS;

/** The shot of a weapon for a collision radius of 1, flying to the right. Most of it has the colour of its team. */
export function shotLook(kind: ShotLook, team: number): MobBody & { readonly key: string } {
    const key = `${kind}:${team}`;
    let look = shots.get(key);
    if (!look) shots.set(key, look = { key, ...BUILDERS[kind](team) });
    return look;
}
