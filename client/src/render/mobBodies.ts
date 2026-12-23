import type { Species } from "../../../shared/src/catalog/expedition";
import { addLobes, addPolygon, circle } from "./groundShapes";

/** A mob whose body is neither a plain circle nor a plain polygon, though the server treats it as a circle. */
export interface MobBody {
    readonly color: number;
    /** For a radius of 1; its middle width is that of the circle. */
    readonly path: Path2D;
}

const SHAPES: Partial<Record<Species, { color: number; build(path: Path2D): void }>> = {
    // A round bush
    thicket: { color: 0x2f7948, build: (path) => addLobes(path, circle(0, 0, 0.95), 0.37) },
    marble: { color: 0x85d6de, build: (path) => addPolygon(path, 0, 0, 8, Math.PI / 8, 1.04) },
};
const bodies = new Map<Species, MobBody>();

export function mobBody(kind: Species): MobBody | undefined {
    const shape = SHAPES[kind];
    let body = bodies.get(kind);
    if (shape && !body) {
        const path = new Path2D();
        shape.build(path);
        bodies.set(kind, body = { color: shape.color, path });
    }
    return body;
}
