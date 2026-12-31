import { addPolygon } from "./groundShapes";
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
    // Sentry heavy shell: beveled dark-steel armor casing around a blazing tracer-orange core
    heavy: () => ({ reach: 1.38, parts: [
        part(0x444d59, shape([[1.28, -0.24], [1.28, 0.24], [0.44, 0.88], [-0.56, 0.88], [-1.04, 0.54], [-0.86, 0], [-1.04, -0.54], [-0.56, -0.88], [0.44, -0.88]]), { outline: 0x161a20 }),
        part(0x768394, shape([[1.08, -0.18], [0.38, -0.72], [-0.48, -0.72], [-0.86, -0.4], [-0.44, -0.32], [0.42, -0.32]]), none),
        part(0xff6e1a, shape([[0.88, 0], [0.38, -0.46], [-0.4, -0.46], [-0.56, 0], [-0.4, 0.46], [0.38, 0.46]]), none),
        part(0xffdc52, shape([[0.58, 0], [0.24, -0.25], [-0.26, -0.25], [-0.36, 0], [-0.26, 0.25], [0.24, 0.25]]), none),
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
    // Square: chamfered yellow brick with a russet twine band
    tile: () => ({ reach: 1.2, parts: [
        part(0xf5cf4c, shape([[0.96, -0.52], [0.96, 0.52], [0.6, 0.88], [-0.6, 0.88], [-0.96, 0.52], [-0.96, -0.52], [-0.6, -0.88], [0.6, -0.88]]), { outline: 0x7a560e }),
        part(0xfff0a6, shape([[-0.52, -0.72], [0.52, -0.72], [0.76, -0.46], [-0.76, -0.46]]), none),
        part(0xc85638, box(-0.2, -0.74, 0.4, 1.48, 0.06), none),
    ] }),
    // Triangle: crimson forked-tail delta dart
    dart: () => ({ reach: 1.74, parts: [
        part(0xf15558, shape([[1.68, 0], [-1.06, -1.02], [-0.46, 0], [-1.06, 1.02]]), { outline: 0x871d20 }),
        part(0xffa8ab, shape([[1.3, 0], [-0.56, -0.58], [0.06, 0]]), none),
        part(0x333333, shape([[0.04, 0], [-0.34, -0.22], [-0.46, 0], [-0.34, 0.22]]), none),
    ] }),
    // Hive: dark pointed stinger ahead of a banded honey-amber tail bulb
    stinger: () => ({ reach: 1.7, parts: [
        part(0xf0a626, (path) => {
            path.moveTo(0.26, -0.58);
            path.quadraticCurveTo(-0.34, -0.88, -0.96, -0.56);
            path.quadraticCurveTo(-1.26, 0, -0.96, 0.56);
            path.quadraticCurveTo(-0.34, 0.88, 0.26, 0.58);
            path.closePath();
        }, { outline: 0x6e3d06 }),
        part(0x3d2408, shape([[-0.6, -0.58], [-0.36, -0.62], [-0.44, 0], [-0.36, 0.62], [-0.6, 0.58], [-0.68, 0]]), none),
        part(0xffe588, box(-0.28, -0.48, 0.42, 0.22, 0.1), none),
        part(0x2f2824, shape([[1.64, 0], [0.14, -0.56], [0.3, 0], [0.14, 0.56]]), { outline: 0x161210 }),
    ] }),
    // Gunboat: maritime iron round-nose naval shell with a flanged brass base ring
    naval: () => ({ reach: 1.46, parts: [
        part(0x44647d, (path) => path.roundRect(-0.7, -0.74, 1.94, 1.48, [0.1, 0.74, 0.74, 0.1]), { outline: 0x182836 }),
        part(0x9bc4de, box(-0.38, -0.48, 1.04, 0.24, 0.12), none),
        part(0xe8aa28, box(-1.12, -0.82, 0.48, 1.64, 0.14), { outline: 0x6b4508 }),
        part(0xffe580, box(-0.98, -0.56, 0.18, 0.44, 0.08), none),
    ] }),
    // Sentry: slender high-velocity orange tracer bolt
    tracer: () => ({ reach: 1.82, parts: [
        part(0xff6e1a, shape([[1.76, 0], [0.88, -0.5], [-1.36, -0.46], [-1.54, 0], [-1.36, 0.46], [0.88, 0.5]]), { outline: 0x6b2206 }),
        part(0xffd245, shape([[1.36, 0], [0.72, -0.28], [-1.14, -0.24], [-1.24, 0], [-1.14, 0.24], [0.72, 0.28]]), none),
        part(0xfff7cc, box(-0.76, -0.1, 1.66, 0.2, 0.1), none),
    ] }),
    // Fallen Tank: pointed dark-steel warhead with a hazard warning band
    slug: () => ({ reach: 1.68, parts: [
        part(0x454c57, (path) => {
            path.moveTo(1.62, 0);
            path.quadraticCurveTo(0.92, -0.62, 0.16, -0.64);
            path.lineTo(-1.04, -0.64);
            path.lineTo(-1.18, -0.44);
            path.lineTo(-1.18, 0.44);
            path.lineTo(-1.04, 0.64);
            path.lineTo(0.16, 0.64);
            path.quadraticCurveTo(0.92, 0.62, 1.62, 0);
            path.closePath();
        }, { outline: 0x181c22 }),
        part(0x949fad, shape([[1.22, -0.04], [0.5, -0.42], [-0.94, -0.42], [-0.94, -0.12]]), none),
        part(0xf14e54, box(-0.34, -0.55, 0.42, 1.1, 0.04), none),
    ] }),
    // Alpha Pentagon: cut purple pentagonal crystal wafer
    facet: () => ({ reach: 1.18, parts: [
        part(0x7a62eb, (path) => addPolygon(path, 0, 0, 5, 0, 1.12), { outline: 0x2d2173 }),
        part(0xb8abff, shape([[0.94, 0], [0.27, -0.86], [-0.73, -0.53], [-0.42, -0.31], [0.16, -0.49], [0.52, 0]]), none),
        part(0x523ec4, shape([[0.94, 0], [0.52, 0], [0.16, 0.49], [-0.42, 0.31], [-0.73, 0.53], [0.27, 0.86]]), none),
        part(0xe4dfff, (path) => addPolygon(path, 0, 0, 5, 0, 0.52), none),
    ] }),
    // Minion: rounded pink square with a front muzzle notch
    pellet: () => ({ reach: 1.26, parts: [
        part(0xf274dc, (path) => {
            path.moveTo(0.92, -0.34);
            path.lineTo(0.42, -0.26);
            path.lineTo(0.42, 0.26);
            path.lineTo(0.92, 0.34);
            path.lineTo(0.92, 0.56);
            path.quadraticCurveTo(0.92, 0.92, 0.56, 0.92);
            path.lineTo(-0.56, 0.92);
            path.quadraticCurveTo(-0.92, 0.92, -0.92, 0.56);
            path.lineTo(-0.92, -0.56);
            path.quadraticCurveTo(-0.92, -0.92, -0.56, -0.92);
            path.lineTo(0.56, -0.92);
            path.quadraticCurveTo(0.92, -0.92, 0.92, -0.56);
            path.closePath();
        }, { outline: 0x8c247a }),
        part(0xffcdf5, discs([-0.24, 0, 0.28]), none),
    ] }),
    // Guardian: 3-faceted purple-magenta heraldic kite shield with a gold crest
    kiteshield: () => ({ reach: 1.56, parts: [
        part(0xb83590, (path) => {
            path.moveTo(1.5, 0);
            path.quadraticCurveTo(0.54, -0.82, -0.32, -0.96);
            path.lineTo(-0.94, -0.84);
            path.quadraticCurveTo(-0.76, 0, -0.94, 0.84);
            path.lineTo(-0.32, 0.96);
            path.quadraticCurveTo(0.54, 0.82, 1.5, 0);
            path.closePath();
        }, { outline: 0x541142 }),
        part(0xf274dc, shape([[1.28, 0], [-0.34, -0.8], [-0.78, -0.68], [-0.26, 0]]), none),
        part(0x7d1e62, shape([[1.28, 0], [-0.26, 0], [-0.78, 0.68], [-0.34, 0.8]]), none),
        part(0xffd54a, shape([[0.38, 0], [-0.12, -0.28], [-0.48, 0], [-0.12, 0.28]]), none),
    ] }),
    // Summoner: notched purple diamond talisman plaque with golden rune inlay
    glyph: () => ({ reach: 1.48, parts: [
        part(0x7c38a8, shape([[1.42, 0], [0.22, -0.98], [-0.22, -0.98], [-1.34, 0], [-0.22, 0.98], [0.22, 0.98]]), { outline: 0x36124d }),
        part(0xffe259, shape([[0.98, 0], [0, -0.64], [-0.9, 0], [0, 0.64]]), none),
        part(0x5a2280, shape([[0.58, 0], [0, -0.36], [-0.52, 0], [0, 0.36]]), none),
        part(0xfff5b8, shape([[0.3, 0], [0, -0.18], [-0.26, 0], [0, 0.18]]), none),
    ] }),
    // Defender: beveled steel hexagonal rivet head with a domed crimson pin
    rivet: () => ({ reach: 1.2, parts: [
        part(0xd8e0e8, (path) => addPolygon(path, 0, 0, 6, 0, 1.12), { outline: 0x262c34 }),
        part(0x9aa4b2, (path) => addPolygon(path, 0, 0, 6, 0, 0.78), none),
        part(0xe04f52, discs([0, 0, 0.46]), { outline: 0x6b1e22, width: 0.65 }),
        part(0xffcfd1, discs([-0.15, -0.15, 0.13]), none),
    ] }),
    // Fallen Booster: flame teardrop, orange outside and yellow inside
    flare: () => ({ reach: 1.68, parts: [
        part(0xf26419, (path) => {
            path.moveTo(-1.62, 0);
            path.quadraticCurveTo(-0.56, -0.94, 0.34, -0.84);
            path.arc(0.32, 0, 0.84, -1.55, 1.55);
            path.quadraticCurveTo(-0.56, 0.94, -1.62, 0);
            path.closePath();
        }, { outline: 0x752206 }),
        part(0xffe042, (path) => {
            path.moveTo(-1.02, 0);
            path.quadraticCurveTo(-0.28, -0.58, 0.32, -0.52);
            path.arc(0.32, 0, 0.52, -1.55, 1.55);
            path.quadraticCurveTo(-0.28, 0.58, -1.02, 0);
            path.closePath();
        }, none),
        part(0xfff9d6, discs([0.4, 0, 0.24]), none),
    ] }),
    // Fallen Overlord: hollow rounded square seal with a golden inner frame
    seal: () => ({ reach: 1.3, parts: [
        part(0x5e5285, (path) => {
            path.roundRect(-0.96, -0.96, 1.92, 1.92, 0.3);
            // Counterclockwise inner square punches a see-through hole under nonzero fill
            path.moveTo(-0.36, -0.36);
            path.lineTo(-0.36, 0.36);
            path.lineTo(0.36, 0.36);
            path.lineTo(0.36, -0.36);
            path.closePath();
        }, { outline: 0x241c3d }),
        part(0xe8c24a, (path) => {
            path.roundRect(-0.68, -0.68, 1.36, 1.36, 0.14);
            path.moveTo(-0.42, -0.42);
            path.lineTo(-0.42, 0.42);
            path.lineTo(0.42, 0.42);
            path.lineTo(0.42, -0.42);
            path.closePath();
        }, none),
    ] }),
    // Champion: snapped silver-white spearhead shard
    splinter: () => ({ reach: 1.74, parts: [
        part(0xeaf0f7, shape([[1.68, 0], [0.22, -0.74], [-0.94, -0.68], [-0.56, -0.18], [-1.18, 0.12], [-0.66, 0.68], [0.28, 0.72]]), { outline: 0x36404d }),
        part(0xffffff, shape([[1.42, -0.02], [0.22, -0.58], [-0.72, -0.5], [-0.36, -0.04]]), none),
        part(0x9fb0c2, shape([[1.42, 0.02], [-0.36, 0.04], [-0.94, 0.14], [-0.54, 0.52], [0.24, 0.56]]), none),
    ] }),
    // Icebreaker: deep-navy heavy shell behind a glacier-steel plow cone
    breaker: () => ({ reach: 1.6, parts: [
        part(0x1e4c78, shape([[0.36, -0.8], [-0.92, -0.8], [-1.12, -0.56], [-1.12, 0.56], [-0.92, 0.8], [0.36, 0.8]]), { outline: 0x0c2136 }),
        part(0x4ea6d6, box(-0.92, -0.46, 0.96, 0.24, 0.08), none),
        part(0xdbf2fd, shape([[1.54, 0], [0.28, -0.92], [0.1, -0.66], [0.1, 0.66], [0.28, 0.92]]), { outline: 0x184363 }),
        part(0xffffff, shape([[1.28, -0.02], [0.32, -0.7], [0.26, -0.04]]), none),
    ] }),
    // Forge Heart: red-hot cast ingot with glowing jagged fractures
    ingot: () => ({ reach: 1.32, parts: [
        part(0xd93e26, shape([[1.14, -0.5], [1.14, 0.5], [0.9, 0.74], [-0.9, 0.74], [-1.14, 0.5], [-1.14, -0.5], [-0.9, -0.74], [0.9, -0.74]]), { outline: 0x36130d }),
        part(0xffcf3d, shape([[-0.92, 0.42], [-0.34, -0.02], [-0.44, -0.56], [-0.12, -0.12], [0.24, -0.22], [0.92, -0.46], [0.36, 0.02], [0.52, 0.54], [0.12, 0.16], [-0.28, 0.22]]), none),
        part(0xfff7cc, shape([[-0.64, 0.28], [-0.24, 0], [-0.28, -0.3], [-0.1, -0.05], [0.22, -0.12], [0.64, -0.28], [0.26, 0], [0.34, 0.28], [0.1, 0.07], [-0.22, 0.12]]), none),
    ] }),
    // Neutral fallback shell: dark slate diamond
    plain: () => ({ reach: 1.48, parts: [
        part(0x5a636e, shape([[1.42, 0], [0, -0.94], [-1.22, 0], [0, 0.94]]), { outline: 0x1e2228 }),
        part(0x8c97a6, shape([[1.08, -0.02], [0.02, -0.66], [-0.82, -0.02]]), none),
        part(0xc8d1db, shape([[0.46, 0], [0, -0.26], [-0.34, 0], [0, 0.26]]), none),
    ] }),
    ...ROGUE,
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
