import { EXPEDITION as catalog } from "../../../shared/src/catalog/expedition";
import type { Point } from "../../../shared/src/wallOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { cellAt, ways } from "./Courier";

const tracks = new WeakMap<ZoneMap, Point[]>();
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The middle radius of the ring, curving inwards around the marble dividers. */
export function raceTrack(map: ZoneMap) {
    const cached = tracks.get(map);
    if (cached) return cached;
    const stage = map.domes.find(d => d.kind === "stage");
    if (!stage) return [];
    const radii = map.cells.filter(c => c.area.biome === "track" && c.area.name).map(c => distance(c,stage)).sort((a,b) => a-b);
    if (!radii.length) return [];
    const middle = radii[Math.floor(radii.length / 2)], clearance = catalog.species.chariot.radius * Math.max(...catalog.size);
    const count = Math.ceil(Math.PI * 2 * middle / (map.size / 5));
    const point = (i: number, r: number) => ({ x: stage.x + r*Math.cos(i*2*Math.PI/count), y: stage.y + r*Math.sin(i*2*Math.PI/count) });
    const blocked = (i: number, r: number, margin: number) => {
        const p = point(i,r);
        return map.mobWalls.contact(p.x,p.y,clearance + margin);
    };
    const line = Array.from({length: count}, (_,i) => {
        for (let r = middle; r >= radii[0] - map.size/2; r -= map.size/20) {
            if (!blocked(i,r,map.size/5)) return r;
        }
        for (let r = middle; r >= radii[0] - map.size/2; r -= map.size/20) if (!blocked(i,r,0)) return r;
        return middle;
    });
    // Begin turning before each divider. Smooth across the closing segment too.
    const bend = line.map((r,i) => {
        for (let j = 1; j <= 20; j++) r = Math.min(r, Math.min(line[(i+j)%count],line[(i+count-j)%count]) + j*map.size/12);
        return r;
    });
    const path = bend.map((r,i) => {
        let sum = 0;
        for (let j = -4; j <= 4; j++) sum += bend[(i+count+j)%count];
        const smooth = sum/9;
        return point(i, !blocked(i,smooth,40) ? smooth : !blocked(i,r,40) ? r : line[i]);
    });
    tracks.set(map,path);
    return path;
}

/** The shortest drive from a spawn on the other side of a wall to its place on the ring. */
export function approach(map: ZoneMap, p: Point, goal: Point, radius: number) {
    const start = cellAt(map,p.x,p.y), end = cellAt(map,goal.x,goal.y), path: Point[] = [];
    const route = ways(map,[end],Infinity, c => !map.domeGrid.at(c.x,c.y,radius) && !map.mobWalls.contact(c.x,c.y,radius));
    if (start && route.has(start)) for (let cell = start; cell !== end;) {
        cell = route.get(cell)!.before!;
        path.push(cell);
    }
    path.push(goal);
    return path;
}
