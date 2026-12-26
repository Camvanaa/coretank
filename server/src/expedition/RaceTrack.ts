import { mobWallRadius } from "../../../shared/src/catalog/expedition";
import type { Point } from "../../../shared/src/wallOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { cellAt, ways } from "./Courier";
export { raceTrack } from "../../../shared/src/raceTrack";

/** The shortest drive from a spawn on the other side of a wall to its place on the ring. */
export function approach(map: ZoneMap, p: Point, goal: Point, radius: number) {
    const start = cellAt(map,p.x,p.y), end = cellAt(map,goal.x,goal.y), path: Point[] = [];
    const wr = mobWallRadius(radius);
    const route = ways(map,[end],Infinity, c => !map.domeGrid.at(c.x,c.y,radius) && !map.mobWalls.contact(c.x,c.y,wr));
    if (start && route.has(start)) for (let cell = start; cell !== end;) {
        cell = route.get(cell)!.before!;
        path.push(cell);
    }
    path.push(goal);
    return path;
}
