import { zoneMap, type ZoneMap } from "../../../shared/src/zoneMap";
import { CITADEL_LANDMARKS, citadelWays } from "./citadelLandmarks";
import { FIELDS_LANDMARKS } from "./fieldsLandmarks";
import { FIRSTFORGE_LANDMARKS, firstforgeWays } from "./firstforgeLandmarks";
import { FROZENSEA_LANDMARKS, frozenseaWays } from "./frozenseaLandmarks";
import type { At, Landmark, LandmarkMakers } from "./landmarkShapes";
import { RUINS_LANDMARKS, ruinsStreets } from "./ruinsLandmarks";
import { STORMHEIGHTS_LANDMARKS, stormheightsWays } from "./stormheightsLandmarks";
import { WASTES_LANDMARKS } from "./wastesLandmarks";
import type { ZoneId } from "./zoneTheme";

const MAKERS: Readonly<Partial<Record<ZoneId, LandmarkMakers>>> = {
    fields: FIELDS_LANDMARKS, wastes: WASTES_LANDMARKS, ruins: RUINS_LANDMARKS, citadel: CITADEL_LANDMARKS,
    stormheights: STORMHEIGHTS_LANDMARKS, frozensea: FROZENSEA_LANDMARKS, firstforge: FIRSTFORGE_LANDMARKS,
};
/** What lies on the ways between those places. */
const WAYS: Readonly<Partial<Record<ZoneId, (at: At, map: ZoneMap) => Landmark>>> = {
    ruins: ruinsStreets, citadel: citadelWays, stormheights: stormheightsWays, frozensea: frozenseaWays, firstforge: firstforgeWays,
};

/** The landmarks of a zone, each for the spawn area whose name it goes by. */
export function landmarks(zoneId: ZoneId): Landmark[] {
    const map = zoneMap(zoneId), { cells, fromPlan: at } = map;
    const places = Object.entries(MAKERS[zoneId] ?? {}).flatMap(([name, make]) => {
        const own = cells.filter((c) => c.area?.name?.en === name);
        const mean = (key: "x" | "y"): number => own.reduce((sum, c) => sum + c[key], 0) / own.length;
        return own.length ? [make([mean("x"), mean("y")], at, map)] : [];
    });
    const ways = WAYS[zoneId]?.(at, map);
    return ways ? [ways, ...places] : places;
}
