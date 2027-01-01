import { ANTHILL_LANDMARKS, anthillDress } from "./anthillLandmarks";
import { CITADEL_LANDMARKS, citadelDress, citadelWays } from "./citadelLandmarks";
import { FIELDS_LANDMARKS, fieldsDress } from "./fieldsLandmarks";
import { FIRSTFORGE_LANDMARKS, firstforgeDress, firstforgeWays } from "./firstforgeLandmarks";
import { FROZENSEA_LANDMARKS, frozenseaDress, frozenseaWays } from "./frozenseaLandmarks";
import type { ZoneLandmarkBundle } from "./landmarks";
import { PYRAMID_LANDMARKS, pyramidWays } from "./pyramidLandmarks";
import { RUINS_LANDMARKS, ruinsDress, ruinsStreets } from "./ruinsLandmarks";
import { STORMHEIGHTS_LANDMARKS, stormheightsDress, stormheightsWays } from "./stormheightsLandmarks";
import { WASTES_LANDMARKS, wastesDress } from "./wastesLandmarks";

/**
 * Zone landmark registry bundled into `zones.<hash>.js` (never bundled into `app.<hash>.js`).
 * Register additional zone landmark bundles here as new zones are added.
 */
export const ZONE_LANDMARKS: Readonly<Record<string, ZoneLandmarkBundle>> = {
    fields: { makers: FIELDS_LANDMARKS, dress: fieldsDress },
    wastes: { makers: WASTES_LANDMARKS, dress: wastesDress },
    ruins: { makers: RUINS_LANDMARKS, ways: ruinsStreets, dress: ruinsDress },
    citadel: { makers: CITADEL_LANDMARKS, ways: citadelWays, dress: citadelDress },
    stormheights: { makers: STORMHEIGHTS_LANDMARKS, ways: stormheightsWays, dress: stormheightsDress },
    frozensea: { makers: FROZENSEA_LANDMARKS, ways: frozenseaWays, dress: frozenseaDress },
    firstforge: { makers: FIRSTFORGE_LANDMARKS, ways: firstforgeWays, dress: firstforgeDress },
    anthill: { makers: ANTHILL_LANDMARKS, dress: anthillDress },
    pyramid: { makers: PYRAMID_LANDMARKS, ways: pyramidWays },
};
