import { pyramidLamps } from "../../../shared/src/catalog/pyramidMap";
import { layoutOf, zoneMap, type ZoneMap } from "../../../shared/src/zoneMap";
import type { Dress } from "./dressing";
import type { At, Landmark, LandmarkMakers } from "./landmarkShapes";
import type { ZoneId } from "./zoneTheme";

/** Extra per-layout data computed in `app` for procedural zones (e.g. hourly Pyramid lamp coordinates). */
export interface LandmarkExtras {
    readonly layout: number;
    readonly lamps?: readonly { readonly x: number; readonly y: number }[];
}

/** What lies on the ways between a zone's named landmarks. */
export type LandmarkWays = (at: At, map: ZoneMap, extras?: LandmarkExtras) => Landmark;

/** Landmark definition for one zone, supplied by the lazy-loaded `zones.<hash>.js` bundle. */
export interface ZoneLandmarkBundle {
    readonly makers: LandmarkMakers;
    readonly ways?: LandmarkWays;
    /** What lies about where the others leave the ground empty. */
    readonly dress?: Dress;
}

const registry = new Map<string, ZoneLandmarkBundle>();
let revision = 0;

/** Monotonic version incremented whenever zone landmark bundles are registered or cleared. */
export function landmarksRevision(): number {
    return revision;
}

/** Whether landmarks for `zoneId` (or any zone if omitted) have been registered. */
export function hasLandmarks(zoneId?: string): boolean {
    return zoneId === undefined ? registry.size > 0 : registry.has(zoneId);
}

/** Registers one or more zones' landmark bundles (called when `zones.<hash>.js` loads). */
export function registerZoneLandmarks(bundles: Readonly<Record<string, ZoneLandmarkBundle | undefined>>): void {
    let changed = false;
    for (const [zoneId, bundle] of Object.entries(bundles)) {
        if (!bundle || registry.get(zoneId) === bundle) continue;
        registry.set(zoneId, bundle);
        changed = true;
    }
    if (changed) revision++;
}

/** Clears registered landmarks (for isolated unit tests). */
export function clearRegisteredLandmarksForTest(): void {
    if (registry.size === 0) return;
    registry.clear();
    revision++;
}

/**
 * The landmarks of a zone, each for the spawn area whose name it goes by.
 * Returns an empty list until `zones.<hash>.js` finishes loading so ground, walls, mobs and telegraphs render unblocked.
 */
export function landmarks(zoneId: ZoneId): Landmark[] {
    const bundle = registry.get(zoneId);
    if (!bundle) return [];
    const map = zoneMap(zoneId), { cells, fromPlan: at } = map;
    const layout = layoutOf(zoneId);
    const extras: LandmarkExtras = zoneId === "pyramid" ? { layout, lamps: pyramidLamps(layout) } : { layout };
    const places = Object.entries(bundle.makers).flatMap(([name, make]) => {
        const own = cells.filter((c) => c.area?.name?.en === name);
        const mean = (key: "x" | "y"): number => own.reduce((sum, c) => sum + c[key], 0) / own.length;
        return own.length ? [make([mean("x"), mean("y")], at, map)] : [];
    });
    const ways = bundle.ways?.(at, map, extras);
    return ways ? [ways, ...places] : places;
}

/** All that is painted flat on the ground of a zone: its landmarks, and first what lies about between them. */
export function groundMarks(zoneId: ZoneId): Landmark[] {
    const own = landmarks(zoneId), dress = registry.get(zoneId)?.dress;
    if (!dress) return own;
    const map = zoneMap(zoneId);
    return [dress(map.fromPlan, map, own), ...own];
}
