import { EXPEDITION as catalog, mobWallRadius } from "./catalog/expedition";
import type { Point } from "./wallOutline";
import type { Cell, ZoneMap } from "./zoneMap";

/**
 * Whether a Colosseum cell belongs to the central Court (the Boss arena `B`) or its four inner
 * entrances from the Race Track — excluding outer Mythic passages (`ultra: true`) and Ultra dead ends
 * (`difficulty >= 6`) that also use the marble `court` biome.
 */
export function isCenterCourtCell(cell?: Pick<Cell, "tile" | "area">): boolean {
    if (!cell) return false;
    if (cell.tile === "B") return true;
    return cell.area.biome === "court" && !cell.area.ultra && cell.area.difficulty < 6;
}

/** Whether a Colosseum cell belongs to the Champion's domain (central Court, inner passages, or Race Track). */
export function isChampionCell(cell?: Pick<Cell, "tile" | "area">): boolean {
    return !!cell && (cell.area.biome === "track" || isCenterCourtCell(cell));
}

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
    const middle = radii[Math.floor(radii.length / 2)], clearance = mobWallRadius(catalog.species.chariot.radius * Math.max(...catalog.size));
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

export interface TrackSection { centre: Point; inner: Point; outer: Point; angle: number }

/** A cross section per tick, starting exactly at the cart. Follow the changing radius around dividers. */
export function raceLane(map: ZoneMap, origin: Point, width: number = catalog.superSkills.chariot.width): TrackSection[] {
    const track = raceTrack(map), stage = map.domes.find(d=>d.kind==="stage");
    if (!stage || !track.length) return [];
    const {length,speed} = catalog.superSkills.chariot, spacing = 2*Math.PI/track.length;
    let angle = Math.atan2(origin.y-stage.y,origin.x-stage.x);
    const radiusAt = (a: number) => {
        const i = (a+2*Math.PI)/spacing, n = Math.floor(i), f = i-n;
        return distance(stage,track[n%track.length])*(1-f)+distance(stage,track[(n+1)%track.length])*f;
    };
    let radius = distance(stage,origin);
    const shift = radius-radiusAt(angle);
    if (Math.abs(shift)>catalog.chariot.reach) return [];
    const point = (a: number,r: number) => ({x:stage.x+r*Math.cos(a),y:stage.y+r*Math.sin(a)});
    const sections: TrackSection[] = [];
    for (let d=0;d<=length;d+=speed) {
        if (d) {
            const last = sections[sections.length-1].centre;
            // Keep each chord one tick long even where the track bends towards the stage.
            let lo = angle, hi = angle+2*speed/radius;
            const r = (a: number) => radiusAt(a)+shift*(1-d/length);
            for (let i=0;i<32;i++) {
                const a = (lo+hi)/2;
                if (distance(last,point(a,r(a)))<speed) lo = a;
                else hi = a;
            }
            angle = hi;
            radius = r(angle);
        }
        sections.push({angle,centre:point(angle,radius),inner:point(angle,radius-width/2),outer:point(angle,radius+width/2)});
    }
    return sections;
}

/** Same four corners as the strip painted by the client, including the first and last cross sections. */
export function inTrackStep(a: TrackSection,b: TrackSection,p: Point) {
    const edge = (u: Point,v: Point) => (v.x-u.x)*(p.y-u.y)-(v.y-u.y)*(p.x-u.x)>=-1e-6;
    return edge(a.inner,a.outer) && edge(a.outer,b.outer) && edge(b.outer,b.inner) && edge(b.inner,a.inner);
}
