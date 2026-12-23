import type { WallMaterial } from "../../../shared/src/layeredMap";
import { noise } from "../../../shared/src/wavyOutline";
import { addPolygon, addStrip, contour, paintFacets, scatter, type Region, type WorldRect } from "./groundShapes";

/** Dark line along a wall. Its outer side is where a tank stops. */
export const LINE_WIDTH = 15;

export interface WallLook {
    readonly base: string;
    readonly line: string;
    /** On maps, where the ground should stand out. */
    readonly map: string;
    /** Drawn as single plants of these two colours, not as a mass. */
    readonly plants?: readonly [string, string];
    /** The marks keep away from the line by themselves; others are cut off there. */
    readonly apart?: true;
    /** What the wall shows further in. */
    marks?(ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void;
}

/** Stones of all sizes. */
const stones = (color: string) => (ctx: CanvasRenderingContext2D, area: WorldRect, walls: Region): void => {
    const path = new Path2D();
    scatter(area, 200, 41, 50, (x, y, random) => {
        const r = 11 + 27 * random(0) ** 1.6;
        if (random(1) < .74 && walls.has(x, y) && !walls.outline.near(x, y, r + LINE_WIDTH + 8)) addPolygon(path, x, y, 8, random(2) * 6.3, r);
    });
    ctx.fillStyle = color;
    ctx.fill(path);
};

/** Layers of sand of different thickness that run through all rocks at the same height. */
function strata(ctx: CanvasRenderingContext2D, area: WorldRect): void {
    const layer = (x: number, y: number): number => {
        const height = y + x * .12 + 95 * noise(x, y, 900, 141) + 26 * noise(x, y, 260, 142);
        return Math.sin(height / 68 + 1.9 * noise(0, height, 520, 143)) + .35 * noise(x * .4, y, 420, 144);
    };
    for (const [color, side, from] of [["#9b6936", 1, .45], ["#b7834b", -1, .62]] as const) {
        ctx.fillStyle = color;
        ctx.fill(contour(area, 50, (x, y) => side * layer(x, y) - from));
    }
}

/** Roots that grow thinner towards their end, one across the other. */
function tangle(ctx: CanvasRenderingContext2D, area: WorldRect): void {
    ctx.strokeStyle = "#3a3d25";
    ctx.lineWidth = 16;
    scatter(area, 215, 161, 560, (x, y, random) => {
        const path = new Path2D(), width = 14 + 26 * random(0) ** 1.4, turn = (random(1) - .5) * 1.1;
        let angle = random(2) * Math.PI * 2, px = x, py = y;
        const points: [number, number][] = [[x, y]];
        for (let i = 0; i < 6; i++) {
            angle += turn + (random(3 + i) - .5) * 1.1;
            points.push([px += 88 * Math.cos(angle), py += 88 * Math.sin(angle)]);
        }
        addStrip(path, points, (along) => width * (1 - .8 * along));
        ctx.stroke(path);
        ctx.fillStyle = random(9) < .5 ? "#5d613c" : random(10) < .5 ? "#535735" : "#686943";
        ctx.fill(path);
    });
}

export const WALL: Readonly<Record<WallMaterial, WallLook>> = {
    earth: { base: "#7a5236", line: "#543724", map: "#664730", marks: stones("#69462e"), apart: true },
    rock: { base: "#969ea8", line: "#68707a", map: "#525a66", marks: stones("#818892"), apart: true },
    bush: { base: "#2f7948", line: "#215b34", map: "#2f7948", plants: ["#2f7948", "#35844f"] },
    sandstone: { base: "#a9743f", line: "#77502a", map: "#7d5a35", marks: strata },
    glacier: { base: "#81a5ba", line: "#577a8e", map: "#557487", marks: (ctx, area) => paintFacets(ctx, area, 270, 151, ["#8fb1c4", "#7397ac", "#9dbccd"]) },
    roots: { base: "#474a2d", line: "#33361f", map: "#3a3d27", marks: tangle },
};
