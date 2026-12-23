import { zoneMap } from "../../../shared/src/zoneMap";
import { FIELDS_LANDMARKS } from "./fieldsLandmarks";
import type { Landmark, LandmarkMakers, Spot } from "./landmarkShapes";
import { WASTES_LANDMARKS } from "./wastesLandmarks";
import type { ZoneId } from "./zoneTheme";

const MAKERS: Readonly<Partial<Record<ZoneId, LandmarkMakers>>> = { fields: FIELDS_LANDMARKS, wastes: WASTES_LANDMARKS };

/** The landmarks of a zone, each in the middle of the spawn area whose name it goes by. */
export function landmarks(zoneId: ZoneId): Landmark[] {
    const map = zoneMap(zoneId), { cells, width, height, size } = map;
    const at = (col: number, row: number): Spot => [col * size - width / 2, row * size - height / 2];
    return Object.entries(MAKERS[zoneId] ?? {}).flatMap(([name, make]) => {
        const own = cells.filter((c) => c.area?.name?.en === name);
        const mean = (key: "x" | "y"): number => own.reduce((sum, c) => sum + c[key], 0) / own.length;
        return own.length ? [make([mean("x"), mean("y")], at, map)] : [];
    });
}
