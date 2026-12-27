import { addPolygon } from "./groundShapes";
import { ANTHILL_ROUNDS } from "./anthillMobs";
import { FORGE_ROUNDS } from "./forgeMobs";
import { PYRAMID_ROUNDS } from "./pyramidMobs";
import { box, discs, part, shape, type MobBody } from "./mobParts";

const none = { outline: "none" } as const;
const lump = (radii: readonly number[], turn = 0) => (path: Path2D): void => addPolygon(path, 0, 0, radii.length, turn, (i) => radii[i]);
const spike = (color: number, outline: number, tip: number): MobBody => ({ reach: 1.9, parts: [
    part(color, shape([[1.85, 0], [-0.5, 0.72], [-1.05, 0], [-0.5, -0.72]]), { outline }),
    part(tip, shape([[1.7, 0], [0.62, 0.32], [0.62, -0.32]]), none),
] });

const light = (color: number, line: number): MobBody => ({ reach: 1.55, parts: [
    part(color, shape([[1.5, 0], [0, 0.82], [-1.3, 0], [0, -0.82]]), { outline: line }),
    part(0xffffff, shape([[0.9, -0.04], [0.02, -0.44], [-0.66, -0.04]]), none),
] });
const DARK = 0x33383f;
/** What a Rogue Tank fires, by its barrel. */
const ROGUE = {
    machinegun: () => ({ reach: 1.35, parts: [
        part(0xf0b93a, (path) => path.roundRect(-1.2, -0.62, 2.45, 1.24, [0.15, 0.62, 0.62, 0.15]), { outline: DARK }),
        part(0xfff0b0, box(-0.5, -0.32, 1.1, 0.24, 0.12), none),
    ] }),
    hunter: () => ({ reach: 1.65, parts: [
        part(0xb7bec7, shape([[1.6, 0], [0.4, -0.66], [-1.2, -0.66], [-0.8, 0], [-1.2, 0.66], [0.4, 0.66]]), { outline: DARK }),
        part(0xf14e54, shape([[1.4, 0], [0.5, -0.46], [0.5, 0.46]]), none),
    ] }),
    destroyer: () => ({ reach: 1.12, parts: [
        part(0x4a4f57, discs([0, 0, 1]), { outline: 0x23272c }),
        part(0xff9a3d, discs([0, 0, 0.66]), none),
        part(0x4a4f57, discs([0, 0, 0.4]), none),
    ] }),
    mortar: () => ({ reach: 1.12, parts: [
        part(0x4a4f57, discs([0, 0, 1]), { outline: 0x23272c }),
        part(0xffd23f, box(-0.22, -0.96, 0.44, 1.92), none),
        part(0x8f98a3, discs([-0.46, -0.42, 0.16], [0.52, 0.4, 0.12]), none),
    ] }),
    frost: () => ({ reach: 1.3, parts: [
        part(0x9fdcf5, (path) => addPolygon(path, 0, 0, 12, 0, (i) => i % 2 ? 0.72 : 1.25), { outline: 0x2f6f96 }),
        part(0xffffff, (path) => addPolygon(path, 0, 0, 12, 0, (i) => i % 2 ? 0.24 : 0.78), none),
    ] }),
} satisfies Record<string, () => MobBody>;

/** What the shells of ordinary mobs look like, for a radius of 1 and flying to the right. Every outline is dark, so that they show on any ground. */
export const ROUNDS = {
    ...FORGE_ROUNDS,
    ...ANTHILL_ROUNDS,
    // Curved crescent wind blade from Windvane
    windblade: () => ({ reach: 1.55, parts: [
        part(0x8be4ff, (path) => {
            path.moveTo(1.22, 0);
            path.quadraticCurveTo(0.45, -1.25, -1.08, -1.22);
            path.quadraticCurveTo(-0.08, -0.52, -0.18, 0);
            path.quadraticCurveTo(-0.08, 0.52, -1.08, 1.22);
            path.quadraticCurveTo(0.45, 1.25, 1.22, 0);
            path.closePath();
        }, { outline: 0x2c647d }),
        part(0xffffff, (path) => {
            path.moveTo(0.96, 0);
            path.quadraticCurveTo(0.36, -0.78, -0.52, -0.82);
            path.quadraticCurveTo(0.14, -0.34, 0.14, 0);
            path.quadraticCurveTo(0.14, 0.34, -0.52, 0.82);
            path.quadraticCurveTo(0.36, 0.78, 0.96, 0);
            path.closePath();
        }, none),
    ] }),
    // Elongated electromagnetic armor-piercing sabot rod from Railgunner
    railbolt: () => ({ reach: 2.0, parts: [
        part(0x526070, shape([[-1.66, -0.88], [-0.72, -0.44], [-0.72, 0.44], [-1.66, 0.88], [-1.26, 0]]), { outline: 0x232b34, width: 0.85 }),
        part(0xd4dfe9, shape([[1.92, 0], [0.62, -0.52], [-1.34, -0.42], [-1.34, 0.42], [0.62, 0.52]]), { outline: 0x2d3742 }),
        part(0xff5947, shape([[1.86, 0], [0.74, -0.44], [0.46, 0], [0.74, 0.44]]), none),
        part(0x5fd8ff, box(-0.56, -0.34, 0.48, 0.68, 0.08), none),
        part(0xffe066, box(-0.08, -0.14, 1.2, 0.28, 0.08), none),
    ] }),
    // Golden broadcast chevron-pulse from Herald
    signal: () => ({ reach: 1.55, parts: [
        part(0xffd84d, shape([[1.48, 0], [0.22, -0.92], [-0.42, -0.92], [-0.04, -0.46], [-1.2, 0], [-0.04, 0.46], [-0.42, 0.92], [0.22, 0.92]]), { outline: 0x38465e }),
        part(0x3a4860, shape([[0.42, 0], [-0.14, -0.36], [-0.66, 0], [-0.14, 0.36]]), none),
        part(0xffffff, shape([[1.12, 0], [0.32, -0.52], [0.52, 0], [0.32, 0.52]]), none),
    ] }),
    thorn: () => spike(0x8a5a33, 0x4b2d19, 0xf14e54),
    icicle: () => spike(0x8fd0ee, 0x2f6f96, 0xf2fbff),
    pearl: () => ({ reach: 1.1, parts: [
        part(0x85d6de, (path) => addPolygon(path, 0, 0, 8, Math.PI / 8, 1.04), { outline: 0x3a8c95 }),
        part(0xd9f6f8, discs([-0.28, -0.3, 0.28]), none),
    ] }),
    sand: () => ({ reach: 1.15, parts: [
        part(0xd08f3f, lump([1.08, 0.9, 1.05, 0.88, 1.1, 0.92, 1.02], 0.3), { outline: 0x7c4722 }),
        part(0xf0c67e, discs([-0.3, -0.28, 0.24], [0.28, 0.1, 0.17], [-0.1, 0.42, 0.14]), none),
    ] }),
    stone: () => ({ reach: 1.1, parts: [
        part(0x8d95a0, lump([1.05, 0.88, 1.08, 0.92, 1.02, 0.86], 0.4), { outline: 0x4a5058 }),
        part(0xa7afb9, shape([[-0.45, -0.6], [0.2, -0.72], [0.4, -0.2], [-0.2, 0.05], [-0.65, -0.15]]), none),
    ] }),
    snow: () => ({ reach: 1.1, parts: [
        part(0xffffff, discs([0, 0, 1]), { outline: 0x5f8fae }),
        part(0xcfe6f2, discs([0.3, 0.34, 0.3], [-0.42, 0.3, 0.16]), none),
    ] }),
    mud: () => ({ reach: 1.2, parts: [
        part(0x86683f, lump([1.1, 0.84, 1.02, 0.9, 1.12, 0.86, 0.98, 0.9]), { outline: 0x3f2f18 }),
        part(0xa88653, discs([-0.32, -0.3, 0.24], [0.3, -0.06, 0.14]), none),
    ] }),
    spore: () => ({ reach: 1.5, parts: [
        part(0x4f7a14, (path) => addPolygon(path, 0, 0, 16, 0, (i) => i % 2 ? 0.8 : 1.45), none),
        part(0xb9e34a, discs([0, 0, 0.92]), { outline: 0x4f7a14 }),
        part(0x6d9a1f, discs([-0.3, -0.26, 0.2], [0.32, -0.1, 0.16], [-0.04, 0.36, 0.18]), none),
    ] }),
    acid: () => ({ reach: 1.5, parts: [
        part(0xc3e02f, discs([-1.24, -0.3, 0.22], [-1.02, 0.42, 0.3]), { outline: 0x5f7010, width: 0.8 }),
        part(0xc3e02f, lump([1, 0.94, 1.02, 0.92, 1.04, 0.95, 1, 0.93, 1.02, 0.96]), { outline: 0x5f7010 }),
        part(0xf1fa9c, discs([0.3, -0.34, 0.24], [-0.24, 0.24, 0.16]), none),
    ] }),
    // A bent plate with a bolt hole
    scrap: () => ({ reach: 1.35, parts: [
        part(0xa9b2bc, shape([[1.3, -0.2], [0.35, -0.42], [0.1, -1.1], [-0.75, -0.75], [-0.5, -0.05], [-1.1, 0.6], [-0.1, 0.55], [0.5, 1.05], [0.6, 0.3]]), { outline: 0x3f464f }),
        part(0x3f464f, discs([0.02, -0.08, 0.26]), none),
    ] }),
    heavy: () => ({ reach: 1.12, parts: [
        part(0x4a4f57, discs([0, 0, 1]), { outline: 0x23272c }),
        part(0xf14e54, discs([0, 0, 0.62]), { outline: 0x23272c, width: 0.8 }),
        part(0xffb0a8, discs([-0.18, -0.2, 0.18]), none),
    ] }),
    // The disc of a Shield Bearer
    shield: () => ({ reach: 1.12, parts: [
        part(0x8fa0b3, discs([0, 0, 1]), { outline: 0x3f4c5c }),
        part(0x61dfff, discs([0, 0, 0.76]), none),
        part(0x5a6fd6, discs([0, 0, 0.58]), none),
        part(0xffd23f, discs([0, 0, 0.26]), { outline: 0x8a6410, width: 0.7 }),
    ] }),
    // Glowing cracks: it burns where it lands
    firestone: () => ({ reach: 1.15, parts: [
        part(0x4f4348, lump([1.06, 0.9, 1.1, 0.92, 1.04, 0.88, 1], 0.2), { outline: 0x2a2226 }),
        part(0xff9a3d, shape([[-0.62, -0.2], [-0.12, -0.34], [0.1, -0.78], [0.2, -0.24], [0.7, -0.06], [0.2, 0.08], [0.06, 0.66], [-0.14, 0.12]]), none),
        part(0xffe08a, discs([0.02, -0.06, 0.16]), none),
    ] }),
    // The three speeds of a Prism, from slow to fast
    prism10: () => light(0xf14e54, 0x97282d),
    prism14: () => light(0xffd23f, 0x8a6410),
    prism18: () => light(0x4db8ff, 0x1f6596),
    note: () => ({ reach: 1.5, parts: [
        part(0xd19a3f, (path) => {
            path.ellipse(-0.42, 0.52, 0.56, 0.42, -0.35, 0, 2 * Math.PI);
            path.moveTo(1.02, 0.2);
            path.ellipse(0.5, 0.3, 0.52, 0.4, -0.35, 0, 2 * Math.PI);
        }, { outline: 0x5e3f12 }),
        part(0xd19a3f, shape([[-0.02, 0.4], [-0.02, -1.2], [1.1, -1.4], [1.1, 0.2], [0.86, 0.2], [0.86, -0.86], [0.22, -0.74], [0.22, 0.4]]), { outline: 0x5e3f12 }),
    ] }),
    ...ROGUE,
    ...PYRAMID_ROUNDS,
} satisfies Record<string, () => MobBody>;

/** A rocket: `slim` for the pieces of a large one, `bands` for those that split. */
const rocket = (nose: number, slim: number, bands = 0): MobBody => ({ reach: 1.75, parts: [
    part(0xffb347, shape([[-0.95, -0.3 * slim], [-1.75, 0], [-0.95, 0.3 * slim]]), none),
    part(nose, (path) => { for (const side of [-1, 1]) shape([[-1.05, side * (0.5 + 0.55 * slim)], [-1, side * 0.3 * slim], [-0.2, side * 0.4 * slim]])(path); }, { width: 0.85 }),
    part(0xf4f4f4, box(-1, -0.52 * slim, 1.5, 1.04 * slim, 0.1), { outline: 0x6d737c }),
    part(0x4a4f57, (path) => { for (let i = 0; i < bands; i++) path.rect(-0.62 + i * 0.5, -0.52 * slim, 0.2, 1.04 * slim); }, none),
    part(nose, (path) => {
        path.moveTo(0.5, -0.54 * slim);
        path.quadraticCurveTo(1.25, -0.4 * slim, 1.5, 0);
        path.quadraticCurveTo(1.25, 0.4 * slim, 0.5, 0.54 * slim);
        path.closePath();
    }),
] });
export const ROCKETS = {
    big: () => rocket(0xf14e54, 1.35, 2),
    split: () => rocket(0xff9a3d, 0.7),
    // Seen from above, while it climbs and falls
    vertical: () => ({ reach: 1.4, parts: [
        part(0xf14e54, (path) => addPolygon(path, 0, 0, 8, 0, (i) => i % 2 ? 0.5 : 1.35), { width: 0.85 }),
        part(0xf4f4f4, discs([0, 0, 0.8]), { outline: 0x6d737c }),
        part(0xf14e54, discs([0, 0, 0.48]), { width: 0.8 }),
        part(0xffb0a8, discs([-0.14, -0.15, 0.14]), none),
    ] }),
} satisfies Record<string, () => MobBody>;

/** The large trap of a Fallen Mega Trapper. */
export const megaTrap = (): MobBody => ({ reach: 1.4, parts: [
    part(0x4a4f57, (path) => addPolygon(path, 0, 0, 8, 0, (i) => i % 2 ? 0.72 : 1.38), { outline: 0x23272c }),
    part(0xc0c7cf, (path) => addPolygon(path, 0, 0, 8, Math.PI / 8, 0.78), { outline: 0x59616c }),
    part(0xf14e54, discs([0, 0, 0.36]), { outline: 0x59616c, width: 0.8 }),
] });

/** A mine that drifts on the water: a buoy with a red cap. */
export const driftMine = (): MobBody => ({ reach: 1.4, parts: [
    part(0x2f4d63, (path) => addPolygon(path, 0, 0, 12, Math.PI / 12, (i) => i % 2 ? 0.86 : 1.36), { outline: 0x1b3040 }),
    part(0xf4f4f4, discs([0, 0, 0.84]), { outline: 0x1b3040 }),
    part(0x4a7391, discs([0, 0, 0.6]), none),
    part(0xf14e54, discs([0, 0, 0.32]), { outline: 0x1b3040, width: 0.8 }),
] });
