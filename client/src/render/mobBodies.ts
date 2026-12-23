import type { Species } from "../../../shared/src/catalog/expedition";
import { addLine, addLobes, addPolygon, circle } from "./groundShapes";

type Points = readonly (readonly [number, number])[];

/** One shape of one colour. */
export interface BodyPart {
    readonly color: number;
    readonly path: Path2D;
    /** The outline: a darker shade of the colour unless another colour is given; none for a patch on another part. */
    readonly outline: number | "shade" | "none";
    /** Its width as a share of the usual one. */
    readonly width: number;
    /** Only a line in this colour, not a filled shape. */
    readonly isLine: boolean;
}

/** A mob whose body is neither a plain circle nor a plain polygon, though the server treats it as a circle. */
export interface MobBody {
    /** From the bottom up, for a radius of 1 and with the front to the right; the middle width is that of the circle. */
    readonly parts: readonly BodyPart[];
    /** How far it goes from the centre, in radii. */
    readonly reach: number;
}

function part(color: number, build: (path: Path2D) => void, options: Partial<BodyPart> = {}): BodyPart {
    const path = new Path2D();
    build(path);
    return { color, path, outline: "shade", width: 1, isLine: false, ...options };
}

const shape = (points: Points) => (path: Path2D): void => {
    addLine(path, points);
    path.closePath();
};
const box = (x: number, y: number, w: number, h: number, r = 0) => (path: Path2D): void => path.roundRect(x, y, w, h, r);
/** The same above and below the middle line. */
const both = (build: (path: Path2D, side: 1 | -1) => void) => (path: Path2D): void => {
    build(path, 1);
    build(path, -1);
};
const wheels = (xs: readonly number[], width: number, y: number): BodyPart =>
    part(0x4a4f57, both((path, side) => xs.forEach((x) => path.roundRect(x, side * y - 0.15, width, 0.3, 0.08))));

/** Lighter than the grove it grows in. */
export const LEAF = 0x8ad468;
const STONE = [1, 0.93, 1.04, 0.9, 1.02, 0.95, 1, 0.9, 1.05];

const BUILDERS: Partial<Record<Species, () => MobBody>> = {
    // A round bush
    thicket: () => ({ reach: 1.08, parts: [part(0x2f7948, (path) => addLobes(path, circle(0, 0, 0.95), 0.37))] }),
    marble: () => ({ reach: 1.08, parts: [part(0x85d6de, (path) => addPolygon(path, 0, 0, 8, Math.PI / 8, 1.04))] }),
    // A red tractor behind a wide bar of blades
    harvester: () => ({ reach: 1.22, parts: [
        wheels([-0.95, -0.22], 0.52, 0.7),
        part(0xe0563f, box(-1.08, -0.62, 1.5, 1.24, 0.16)),
        part(0xffe08a, box(-0.78, -0.34, 0.6, 0.68, 0.08)),
        part(0xdfe3e8, (path) => {
            for (let i = 0; i < 5; i++) shape([[0.7, -1.05 + i * 0.42], [1.13, -0.84 + i * 0.42], [0.7, -0.63 + i * 0.42]])(path);
        }, { outline: 0x8b9098, width: 0.8 }),
        part(0xb7bcc4, box(0.38, -1.12, 0.4, 2.24, 0.06)),
    ] }),
    // A thorny plant with a pink heart
    snarevine: () => ({ reach: 1.18, parts: [
        part(LEAF, (path) => {
            for (let i = 0; i < 6; i++) {
                const a = i * Math.PI / 3, at = (d: number, off: number): [number, number] => [d * Math.cos(a + off), d * Math.sin(a + off)];
                shape([at(1.12, 0), at(0.78, 0.46), at(0.78, -0.46)])(path);
            }
        }, { outline: 0x215b34 }),
        part(0x2f7948, (path) => addPolygon(path, 0, 0, 32, 0, 0.72), { outline: 0x215b34 }),
        part(0xe0588f, (path) => addPolygon(path, 0, 0, 5, 0.3, 0.38)),
    ] }),
    // A wooden boat with three guns on either side
    gunboat: () => ({ reach: 1.3, parts: [
        part(0x999999, both((path, side) => {
            for (const x of [-0.55, 0, 0.55]) path.rect(x - 0.13, side > 0 ? 0.3 : -0.9, 0.26, 0.6);
        })),
        part(0xa5683a, (path) => {
            path.moveTo(-1.15, -0.36);
            path.quadraticCurveTo(0, -0.88, 1.28, 0);
            path.quadraticCurveTo(0, 0.88, -1.15, 0.36);
            path.closePath();
        }),
        part(0xd39a5e, box(-0.86, -0.22, 1.18, 0.44, 0.1), { width: 0.8 }),
        part(0xf4f4f4, (path) => path.arc(0.62, 0, 0.15, 0, 7), { width: 0.8 }),
    ] }),
    boulder: () => ({ reach: 1.1, parts: [
        part(0x8d95a0, (path) => addPolygon(path, 0, 0, STONE.length, 0.2, (i) => STONE[i]), { outline: 0x5f6670 }),
        part(0xa7afb9, shape([[-0.45, -0.62], [0.22, -0.74], [0.5, -0.22], [-0.18, 0.02], [-0.7, -0.16]]), { outline: "none" }),
        part(0x5f6670, (path) => {
            addLine(path, [[0.12, 0.2], [0.36, 0.44], [0.24, 0.74]]);
            addLine(path, [[-0.62, 0.3], [-0.3, 0.52]]);
        }, { isLine: true, width: 0.9 }),
    ] }),
    // A yellow truck with a crate on its bed
    courier: () => ({ reach: 1.2, parts: [
        wheels([-0.86, 0.36], 0.5, 0.68),
        part(0xf2b632, box(-1.12, -0.62, 2.18, 1.24, 0.18)),
        part(0xb57a42, box(-0.96, -0.46, 1.16, 0.92, 0.05), { outline: 0x87592e }),
        part(0x87592e, (path) => {
            addLine(path, [[-0.92, -0.42], [0.16, 0.42]]);
            addLine(path, [[-0.92, 0.42], [0.16, -0.42]]);
        }, { isLine: true }),
        part(0xcfeaf5, shape([[0.46, -0.42], [0.86, -0.3], [0.86, 0.3], [0.46, 0.42]])),
    ] }),
};
const bodies = new Map<Species, MobBody>();

export function mobBody(kind: Species): MobBody | undefined {
    let body = bodies.get(kind);
    if (!body && BUILDERS[kind]) bodies.set(kind, body = BUILDERS[kind]());
    return body;
}

/** How the colours of a body look just now, for instance while it flashes. */
export interface BodyColors {
    fill(color: number): string;
    outline(color: number, outline: number | "shade"): string;
}

/** Draws a body with a radius of 1 around the origin. `border` is the usual width of an outline at that size. */
export function drawMobBody(ctx: CanvasRenderingContext2D, body: MobBody, border: number, colors: BodyColors): void {
    for (const { color, path, outline, width, isLine } of body.parts) {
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
