import { addLine } from "./groundShapes";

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

/** A mob drawn relative to its collision circle. */
export interface MobBody {
    /** From the bottom up, for a radius of 1 and with the front to the right; the middle width is that of the circle. */
    readonly parts: readonly BodyPart[];
    /** How far it goes from the centre, in radii. */
    readonly reach: number;
    /** What it does to the ground around it, drawn under everybody who stands there. */
    readonly around?: Surroundings;
    /** Animated sub-parts drawn after the cached base body, using pre-allocated paths only. */
    readonly overlay?: (ctx: CanvasRenderingContext2D, border: number, now: number, colors: BodyColors, calm: boolean) => void;
    /** It never turns, so that its picture does not either. */
    readonly isUpright?: boolean;
}

export interface Surroundings {
    /** In the world (fixed or derived from the mob's size); without it as large as the mob. */
    readonly radius?: number | ((size: number) => number);
    /** On a picture, in radii of the mob; without it the picture leaves it out. */
    readonly shown?: number;
    draw(ctx: CanvasRenderingContext2D, radius: number, now: number, colors: BodyColors): void;
}

export function part(color: number, build: (path: Path2D) => void, options: Partial<BodyPart> = {}): BodyPart {
    const path = new Path2D();
    build(path);
    return { color, path, outline: "shade", width: 1, isLine: false, ...options };
}

export const shape = (points: Points) => (path: Path2D): void => {
    addLine(path, points);
    path.closePath();
};
export const box = (x: number, y: number, w: number, h: number, r = 0) => (path: Path2D): void => path.roundRect(x, y, w, h, r);
export const discs = (...list: readonly (readonly [number, number, number])[]) => (path: Path2D): void => {
    for (const [x, y, r] of list) {
        path.moveTo(x + r, y);
        path.arc(x, y, r, 0, 2 * Math.PI);
    }
};
/** The same above and below the middle line. */
export const both = (build: (path: Path2D, side: 1 | -1) => void) => (path: Path2D): void => {
    build(path, 1);
    build(path, -1);
};

/** How the colours of a body look just now, for instance while it flashes. */
export interface BodyColors {
    fill(color: number): string;
    outline(color: number, outline: number | "shade"): string;
}
