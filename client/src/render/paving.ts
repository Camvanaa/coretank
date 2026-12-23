import { hash } from "../../../shared/src/wavyOutline";
import type { WorldRect } from "./groundShapes";

// Floors and walls that somebody laid: slabs, plates and bricks in straight rows (#103). A bond says where the pieces lie,
// always the same for a place; what they look like follows from the random numbers that each of them has.

export interface Piece {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    random(n: number): number;
}
/** Visits the pieces in a box. */
export type Bond = (area: WorldRect, visit: (piece: Piece) => void) => void;

/** Rows of equal bricks, every other one moved by half a brick. */
export const bricks = (w: number, h: number, seed: number): Bond => ({ l, t, r, b }, visit) => {
    for (let row = Math.floor(t / h); row * h < b; row++) {
        const shift = row & 1 ? w / 2 : 0;
        for (let col = Math.floor((l - shift) / w); col * w + shift < r; col++) visit({ x: col * w + shift, y: row * h, w, h, random: (n) => hash(col, row, seed + n) });
    }
};

/** Equal squares in straight rows. */
export const tiles = (size: number, seed: number): Bond => ({ l, t, r, b }, visit) => {
    for (let row = Math.floor(t / size); row * size < b; row++) for (let col = Math.floor(l / size); col * size < r; col++) {
        visit({ x: col * size, y: row * size, w: size, h: size, random: (n) => hash(col, row, seed + n) });
    }
};

/** Boxes in one block of the pattern: left, top, width, height. */
type Pattern = readonly (readonly [number, number, number, number])[];

/** Blocks of `cols` × `rows` units, each laid in one of the patterns or its mirror image, and moved from row to row so that no joint runs on for long. */
const blocks = (unit: number, cols: number, rows: number, patterns: readonly Pattern[], seed: number): Bond => ({ l, t, r, b }, visit) => {
    const wide = cols * unit, high = rows * unit;
    for (let j = Math.floor(t / high); j * high < b; j++) {
        const shift = Math.floor(hash(j, 7, seed) * cols) * unit;
        for (let i = Math.floor((l - shift) / wide); i * wide + shift < r; i++) {
            const own = (n: number): number => hash(i, j, seed + n), pattern = patterns[Math.floor(own(1) * patterns.length)], flipX = own(2) < .5, flipY = own(3) < .5;
            pattern.forEach(([px, py, pw, ph], k) => {
                const x = i * wide + shift + (flipX ? cols - px - pw : px) * unit, y = j * high + (flipY ? rows - py - ph : py) * unit, w = pw * unit, h = ph * unit;
                if (x < r && x + w > l && y < b && y + h > t) visit({ x, y, w, h, random: (n) => own(10 + 40 * k + n) });
            });
        }
    }
};
/** Slabs of all sizes. */
export const slabs = (unit: number, seed: number): Bond => blocks(unit, 4, 4, [
    [[0, 0, 2, 2], [2, 0, 2, 2], [0, 2, 2, 2], [2, 2, 2, 2]],
    [[0, 0, 3, 2], [3, 0, 1, 2], [0, 2, 1, 2], [1, 2, 3, 2]],
    [[0, 0, 2, 3], [2, 0, 2, 1], [2, 1, 2, 3], [0, 3, 2, 1]],
    [[0, 0, 1, 1], [1, 0, 3, 2], [0, 1, 1, 3], [1, 2, 2, 2], [3, 2, 1, 2]],
    [[0, 0, 4, 1], [0, 1, 2, 3], [2, 1, 2, 2], [2, 3, 2, 1]],
], seed);
/** Large plates, most of them longer than high. */
export const plates = (unit: number, seed: number): Bond => blocks(unit, 4, 2, [
    [[0, 0, 2, 2], [2, 0, 2, 2]], [[0, 0, 4, 2]], [[0, 0, 3, 2], [3, 0, 1, 2]], [[0, 0, 2, 1], [0, 1, 2, 1], [2, 0, 2, 2]], [[0, 0, 2, 2], [2, 0, 2, 2]],
], seed);

const grown = ({ l, t, r, b }: WorldRect, reach: number): WorldRect => ({ l: l - reach, t: t - reach, r: r + reach, b: b + reach });

/** The pieces that `test` picks, `inset` units smaller on each side. */
export const some = (bond: Bond, test: (piece: Piece) => boolean, inset = 0) => (area: WorldRect): Path2D => {
    const path = new Path2D();
    bond(area, (piece) => { if (test(piece)) path.rect(piece.x + inset, piece.y + inset, piece.w - 2 * inset, piece.h - 2 * inset); });
    return path;
};
/** The lines between the pieces. */
export const joints = (bond: Bond) => (area: WorldRect): Path2D => {
    const path = new Path2D();
    bond(grown(area, 20), ({ x, y, w, h }) => {
        path.moveTo(x, y + h);
        path.lineTo(x, y);
        path.lineTo(x + w, y);
    });
    return path;
};
/** Something on each piece, which may reach `reach` units out of it. */
export const upon = (bond: Bond, reach: number, draw: (path: Path2D, piece: Piece) => void) => (area: WorldRect): Path2D => {
    const path = new Path2D();
    bond(grown(area, reach), (piece) => draw(path, piece));
    return path;
};
