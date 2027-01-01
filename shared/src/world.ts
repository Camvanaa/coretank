import type { ZoneId } from "./layeredMap";

export type WorldOrigin = readonly [col: number, row: number];

/**
 * How the surface maps lie beside each other (docs/plan/28-world.md). All of them share one plane, in cells of 500 units with
 * x to the right and y down: cell [0, 0] of a map is the cell ORIGINS[zone] of the plane. Inside-only maps have no origin here.
 */
export const ORIGINS: Readonly<Partial<Record<ZoneId, WorldOrigin>>> = {
    fields: [20, 27], wastes: [20, -149], ruins: [-252, -149], citadel: [-156, 27], colosseum: [-66, -147],
    stormheights: [-156, -325], frozensea: [20, -325], firstforge: [-76, -69],
};

/** World-plane origin of a surface map, or undefined for maps entered only from inside another map. */
export function originOf(zone: ZoneId): WorldOrigin | undefined {
    return ORIGINS[zone];
}
const CELL = 500;

export type SeamWeather = "sandstorm" | "dust" | "gloom" | "blizzard" | "hail" | "thunder" | "ash";

/** A straight opening between two maps. Its line runs between two rows of cells (`h`) or two columns (`v`). */
export interface Seam {
    readonly id: string;
    /** The first lies above the line, or left of it. */
    readonly between: readonly [ZoneId, ZoneId];
    readonly axis: "h" | "v";
    /** The row or column of the plane right behind the line, and the first and last cell of the opening along it. */
    readonly line: number;
    readonly from: number;
    readonly to: number;
    readonly weather: SeamWeather;
}

export const SEAMS: readonly Seam[] = [
    { id: "wastes-fields", between: ["wastes", "fields"], axis: "h", line: 27, from: 67, to: 72, weather: "sandstorm" },
    { id: "ruins-citadel", between: ["ruins", "citadel"], axis: "h", line: 27, from: -120, to: -115, weather: "dust" },
    { id: "citadel-fields", between: ["citadel", "fields"], axis: "v", line: 20, from: 100, to: 105, weather: "gloom" },
    { id: "frozensea-wastes", between: ["frozensea", "wastes"], axis: "h", line: -149, from: 124, to: 129, weather: "blizzard" },
    { id: "stormheights-frozensea", between: ["stormheights", "frozensea"], axis: "v", line: 20, from: -265, to: -260, weather: "hail" },
    { id: "stormheights-ruins", between: ["stormheights", "ruins"], axis: "h", line: -149, from: -132, to: -127, weather: "thunder" },
    { id: "firstforge-citadel", between: ["firstforge", "citadel"], axis: "h", line: 27, from: -31, to: -26, weather: "ash" },
];

/**
 * Distances from the line. A tank leaves its map at `leave` and appears as far behind the line as `arrive`, so that it does not
 * turn back at once. The weather hides the step between the two. Within `warm` the client opens the next connection beforehand.
 */
export const CROSSING = { leave: 250, arrive: 400, warm: 2500 } as const;

/** A seam as one of its two maps sees it, in the units of that map, whose middle is [0, 0]. */
export interface SeamSide {
    readonly seam: Seam;
    readonly to: ZoneId;
    /** Where the line is, and on which side of it the other map lies. */
    readonly line: number;
    readonly beyond: 1 | -1;
    /** The ends of the opening. */
    readonly from: number;
    readonly until: number;
}

/** `width` is that of the whole square map, in units. */
export function seamsOf(zone: ZoneId, width: number): SeamSide[] {
    const origin = originOf(zone);
    if (!origin) return [];
    const [col, row] = origin;
    return SEAMS.filter(({ between }) => between.includes(zone)).map(seam => {
        const [across, along] = seam.axis === "h" ? [row, col] : [col, row], first = seam.between[0] === zone;
        return { seam, to: seam.between[first ? 1 : 0], beyond: first ? 1 : -1, line: (seam.line - across) * CELL - width / 2,
            from: (seam.from - along) * CELL - width / 2, until: (seam.to + 1 - along) * CELL - width / 2 };
    });
}

/** How far a point is from the line, or Infinity when it is not in front of the opening. */
export function seamGap({ seam, line, beyond, from, until }: SeamSide, x: number, y: number): number {
    const [across, along] = seam.axis === "h" ? [y, x] : [x, y];
    return along >= from && along <= until ? (line - across) * beyond : Infinity;
}

/** Where a tank appears that crosses `offset` units from the start of the opening. */
export function behindSeam({ seam, line, beyond, from, until }: SeamSide, offset: number): { x: number; y: number } {
    const across = line - beyond * CROSSING.arrive, along = Math.max(from, Math.min(until, from + offset));
    return seam.axis === "h" ? { x: along, y: across } : { x: across, y: along };
}
