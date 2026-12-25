import { addLine, addPolygon } from "./groundShapes";
import { both, box, discs, part, shape, type MobBody } from "./mobParts";

const PI = Math.PI;
const none = { outline: "none" } as const;
const STEEL = 0xdfe3e8, STEEL_LINE = 0x7f858c, WOOD = 0xb0793f, WOOD_LINE = 0x6d4520, RUBY = 0xc7455a, RUBY_LINE = 0x7a2231;
const HIDE = 0xf0dfba, BRASS = 0xc7a02e, BRASS_LINE = 0x7a6119, ROPE = 0xf3ead2, ROPE_LINE = 0x8d7f5c;

/** Corners of a net that is thrown open: a round mesh with weights on its rim. `open` from 0, folded, to 1. */
const mesh = (open: number) => (path: Path2D): void => {
    const c = Math.SQRT1_2;
    for (const off of [-0.6, -0.2, 0.2, 0.6]) {
        const half = Math.sqrt(1 - off * off) * (0.86 + 0.14 * open);
        for (const side of [1, -1]) {
            const at = (u: number, v: number): [number, number] => [(u - side * v) * c, (side * u + v) * c];
            addLine(path, [at(-half, off), at(half, off)]);
        }
    }
};

/** What the exclusive barrels of the Colosseum throw or carry around, for a radius of 1 and with the front to the right. */
export const PIT_SHOTS = {
    /** One of the three Orbit Blades: a sickle, its edge outwards. The front is the way it flies. */
    blade: () => ({ reach: 1.35, parts: [
        part(STEEL, (path) => {
            path.moveTo(1.3, 0.12);
            path.quadraticCurveTo(0.2, -1.12, -1.2, -0.34);
            path.quadraticCurveTo(-0.86, 0.16, -0.62, 0.42);
            path.quadraticCurveTo(0.2, -0.22, 1.3, 0.12);
            path.closePath();
        }, { outline: STEEL_LINE }),
        part(RUBY, shape([[-1.14, -0.3], [-0.78, -0.5], [-0.42, 0.24], [-0.64, 0.42]]), { outline: RUBY_LINE, width: 0.8 }),
    ] }),
    /** The bolt of the Arbalest and of a Ballista. */
    bolt: () => ({ reach: 1.9, parts: [
        part(WOOD, box(-1.5, -0.16, 2.6, 0.32), { outline: WOOD_LINE, width: 0.8 }),
        part(STEEL, shape([[0.94, -0.62], [1.86, 0], [0.94, 0.62]]), { outline: STEEL_LINE }),
        part(RUBY, both((path, side) => shape([[-1.62, side * 0.14], [-1.82, side * 0.62], [-1.02, side * 0.62], [-0.72, side * 0.14]])(path)), { outline: RUBY_LINE, width: 0.8 }),
    ] }),
    /** The spear a Gladiator has thrown. */
    spear: () => ({ reach: 2.6, parts: [
        part(WOOD, box(-2.5, -0.17, 3.9, 0.34), { outline: WOOD_LINE, width: 0.8 }),
        part(STEEL, shape([[2.55, 0], [1.2, 0.5], [1.4, 0], [1.2, -0.5]]), { outline: STEEL_LINE }),
        part(RUBY, box(-0.4, -0.28, 0.5, 0.56, 0.1), { outline: RUBY_LINE, width: 0.8 }),
    ] }),
    /** Loosed by a Ballista at close range: all head. */
    short: () => ({ reach: 1.4, parts: [
        part(WOOD, box(-1.3, -0.18, 1.6, 0.36), { outline: WOOD_LINE, width: 0.8 }),
        part(STEEL, shape([[1.35, 0], [0, 0.72], [0.24, 0], [0, -0.72]]), { outline: STEEL_LINE }),
    ] }),
    /** From the archer of a Chariot. */
    arrow: () => ({ reach: 1.7, parts: [
        part(WOOD, box(-1.5, -0.11, 2.5, 0.22), { outline: WOOD_LINE, width: 0.6 }),
        part(STEEL, shape([[1.65, 0], [0.86, 0.4], [0.86, -0.4]]), { outline: STEEL_LINE, width: 0.8 }),
        part(0xf4f4f4, both((path, side) => shape([[-1.62, side * 0.5], [-0.9, side * 0.42], [-0.62, side * 0.1], [-1.4, side * 0.1]])(path)), { outline: STEEL_LINE, width: 0.7 }),
    ] }),
    /** The net in flight, folded into a ball. */
    bundle: () => ({ reach: 1.1, parts: [
        part(ROPE, (path) => addPolygon(path, 0, 0, 10, 0, (i) => (i % 2 ? 0.92 : 1.04)), { outline: ROPE_LINE }),
        part(ROPE_LINE, (path) => {
            addLine(path, [[-0.7, -0.36], [0.36, 0.7]]);
            addLine(path, [[-0.3, -0.76], [0.76, 0.3]]);
            addLine(path, [[-0.7, 0.36], [0.36, -0.7]]);
            addLine(path, [[-0.3, 0.76], [0.76, -0.3]]);
        }, { isLine: true, width: 0.7 }),
    ] }),
    /** Spread on the ground over whom it holds. The one of a Retiarius is the same. */
    net: () => ({ reach: 1.1, isUpright: true, parts: [
        part(ROPE, mesh(1), { isLine: true, width: 1 }),
        part(ROPE, (path) => {
            path.moveTo(1, 0);
            path.arc(0, 0, 1, 0, 2 * PI);
        }, { isLine: true, width: 1.3 }),
        part(0x6e5a44, discs(...Array.from({ length: 10 }, (_, i) => [Math.cos(i * PI / 5), Math.sin(i * PI / 5), 0.06] as const)), none),
    ] }),
} satisfies Record<string, () => MobBody>;

/** The modules, which are not to be seen on the tank: pictures for a cell of 2 × 2. */
export const PIT_MODULES = {
    /** A drum on its side, with the sticks across it. */
    wardrum: () => ({ reach: 1, isUpright: true, parts: [
        part(RUBY, (path) => {
            path.moveTo(-0.72, -0.2);
            path.lineTo(-0.6, 0.56);
            path.quadraticCurveTo(0, 0.92, 0.6, 0.56);
            path.lineTo(0.72, -0.2);
            path.closePath();
        }, { outline: RUBY_LINE }),
        part(BRASS, (path) => {
            addLine(path, [[-0.66, 0.1], [-0.36, 0.7]]);
            addLine(path, [[-0.36, 0.7], [0, 0.16]]);
            addLine(path, [[0, 0.16], [0.36, 0.7]]);
            addLine(path, [[0.36, 0.7], [0.66, 0.1]]);
        }, { isLine: true, width: 0.8 }),
        part(HIDE, (path) => {
            path.moveTo(0.76, -0.2);
            path.ellipse(0, -0.2, 0.76, 0.32, 0, 0, 2 * PI);
        }, { outline: BRASS_LINE }),
        part(WOOD, (path) => {
            addLine(path, [[-0.78, -0.86], [0.12, -0.24]]);
            addLine(path, [[0.78, -0.86], [-0.12, -0.24]]);
        }, { isLine: true, width: 1.2 }),
        part(STEEL, discs([0.14, -0.23, 0.11], [-0.14, -0.23, 0.11]), { outline: STEEL_LINE, width: 0.6 }),
    ] }),
    /** Two swords crossed behind a small shield. */
    crest: () => ({ reach: 1, isUpright: true, parts: [
        part(STEEL, both((path, side) => {
            const turn = (u: number, v: number): [number, number] => [side * (u * 0.68 - v * 0.73), u * -0.73 - v * 0.68];
            shape([turn(-0.72, -0.1), turn(0.84, -0.1), turn(1.1, 0), turn(0.84, 0.1), turn(-0.72, 0.1)])(path);
        }), { outline: STEEL_LINE, width: 0.8 }),
        part(BRASS, both((path, side) => {
            const turn = (u: number, v: number): [number, number] => [side * (u * 0.68 - v * 0.73), u * -0.73 - v * 0.68];
            shape([turn(-0.66, -0.3), turn(-0.5, -0.3), turn(-0.5, 0.3), turn(-0.66, 0.3)])(path);
        }), { outline: BRASS_LINE, width: 0.7 }),
        part(RUBY, (path) => {
            path.moveTo(-0.52, -0.5);
            path.lineTo(0.52, -0.5);
            path.lineTo(0.52, 0.1);
            path.quadraticCurveTo(0.44, 0.58, 0, 0.82);
            path.quadraticCurveTo(-0.44, 0.58, -0.52, 0.1);
            path.closePath();
        }, { outline: RUBY_LINE }),
        part(0xffffff, (path) => addPolygon(path, 0, 0.06, 10, -PI / 2, (i) => (i % 2 ? 0.14 : 0.32)), none),
    ] }),
    /** A tooth on a cord, a drop at its point. */
    fang: () => ({ reach: 1, isUpright: true, parts: [
        part(WOOD_LINE, (path) => {
            path.moveTo(-0.86, -0.92);
            path.quadraticCurveTo(-0.3, -0.62, 0, -0.62);
            path.quadraticCurveTo(0.3, -0.62, 0.86, -0.92);
        }, { isLine: true, width: 1 }),
        part(0xffffff, (path) => {
            path.moveTo(-0.42, -0.42);
            path.quadraticCurveTo(0, -0.6, 0.42, -0.42);
            path.quadraticCurveTo(0.44, 0.26, -0.12, 0.76);
            path.quadraticCurveTo(-0.02, 0.2, -0.42, -0.42);
            path.closePath();
        }, { outline: 0x9a9fa6 }),
        part(BRASS, box(-0.5, -0.72, 1, 0.34, 0.1), { outline: BRASS_LINE, width: 0.9 }),
        part(RUBY, (path) => {
            path.moveTo(-0.42, 0.44);
            path.quadraticCurveTo(-0.12, 0.76, -0.42, 0.94);
            path.quadraticCurveTo(-0.72, 0.76, -0.42, 0.44);
            path.closePath();
        }, { outline: RUBY_LINE, width: 0.8 }),
    ] }),
} satisfies Record<string, () => MobBody>;
