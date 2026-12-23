import { zoneMap, type ZoneMap } from "../../../shared/src/zoneMap";
import { CITADEL_LANDMARKS, citadelWays } from "./citadelLandmarks";
import { FIELDS_LANDMARKS } from "./fieldsLandmarks";
import type { At, Landmark, LandmarkMakers } from "./landmarkShapes";
import { RUINS_LANDMARKS, ruinsStreets } from "./ruinsLandmarks";
import { WASTES_LANDMARKS } from "./wastesLandmarks";
import type { ZoneId } from "./zoneTheme";

const MAKERS: Readonly<Partial<Record<ZoneId, LandmarkMakers>>> = { fields: FIELDS_LANDMARKS, wastes: WASTES_LANDMARKS, ruins: RUINS_LANDMARKS, citadel: CITADEL_LANDMARKS };
/** What lies on the ways between those places. */
const WAYS: Readonly<Partial<Record<ZoneId, (at: At, map: ZoneMap) => Landmark>>> = { ruins: ruinsStreets, citadel: citadelWays };

/** The landmarks of a zone, each for the spawn area whose name it goes by. */
export function landmarks(zoneId: ZoneId): Landmark[] {
    const map = zoneMap(zoneId), { cells, width, height, size } = map;
    const at: At = (col, row) => [col * size - width / 2, row * size - height / 2];
    const places = Object.entries(MAKERS[zoneId] ?? {}).flatMap(([name, make]) => {
        const own = cells.filter((c) => c.area?.name?.en === name);
        const mean = (key: "x" | "y"): number => own.reduce((sum, c) => sum + c[key], 0) / own.length;
        return own.length ? [make([mean("x"), mean("y")], at, map)] : [];
    });
    const ways = WAYS[zoneId]?.(at, map);
    return ways ? [ways, ...places] : places;
}
