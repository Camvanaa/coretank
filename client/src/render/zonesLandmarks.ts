import { ANTHILL_LANDMARKS } from "./anthillLandmarks";
import { CITADEL_LANDMARKS, citadelWays } from "./citadelLandmarks";
import { FIELDS_LANDMARKS } from "./fieldsLandmarks";
import { FIRSTFORGE_LANDMARKS, firstforgeWays } from "./firstforgeLandmarks";
import { FROZENSEA_LANDMARKS, frozenseaWays } from "./frozenseaLandmarks";
import type { ZoneLandmarkBundle } from "./landmarks";
import { PYRAMID_LANDMARKS, pyramidWays } from "./pyramidLandmarks";
import { RUINS_LANDMARKS, ruinsStreets } from "./ruinsLandmarks";
import { STORMHEIGHTS_LANDMARKS, stormheightsWays } from "./stormheightsLandmarks";
import { WASTES_LANDMARKS } from "./wastesLandmarks";

/**
 * Zone landmark registry bundled into `zones.<hash>.js` (never bundled into `app.<hash>.js`).
 * Register additional zone landmark bundles here as new zones are added.
 */
export const ZONE_LANDMARKS: Readonly<Record<string, ZoneLandmarkBundle>> = {
    fields: { makers: FIELDS_LANDMARKS },
    wastes: { makers: WASTES_LANDMARKS },
    ruins: { makers: RUINS_LANDMARKS, ways: ruinsStreets },
    citadel: { makers: CITADEL_LANDMARKS, ways: citadelWays },
    stormheights: { makers: STORMHEIGHTS_LANDMARKS, ways: stormheightsWays },
    frozensea: { makers: FROZENSEA_LANDMARKS, ways: frozenseaWays },
    firstforge: { makers: FIRSTFORGE_LANDMARKS, ways: firstforgeWays },
    anthill: { makers: ANTHILL_LANDMARKS },
    pyramid: { makers: PYRAMID_LANDMARKS, ways: pyramidWays },
};
