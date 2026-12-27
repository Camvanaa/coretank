import {
    ANTHILL,
    ANTHILL_LOOKS,
    ANTHILL_ROUNDS,
    drawAntEggCracks,
    drawAnthillStaticUnderlay,
    drawAnthillUnderlay,
} from "./anthillMobs";
import { FROZEN, FROZEN_LOOKS, frozenIceTrail } from "./frozenMobs";
import { PYRAMID, PYRAMID_LOOKS, PYRAMID_ROUNDS, drawPyramidMobState } from "./pyramidMobs";
import { STORM, STORM_LOOKS, drawStormCharge, drawStormDizzy } from "./stormMobs";
import type { ZoneMobArt } from "./zoneMobs";

/**
 * Expedition mob bodies and per-species effects bundled into `zones.<hash>.js`.
 * Covers Anthill, Pyramid, Frozen Sea, and Stormheights species; `app.<hash>.js`
 * renders radius-accurate rarity placeholders until this chunk finishes loading.
 */
export const ZONE_MOB_ART: ZoneMobArt = {
    builders: {
        ...STORM,
        ...FROZEN,
        ...ANTHILL,
        ...PYRAMID,
    },
    looks: {
        ...STORM_LOOKS,
        ...FROZEN_LOOKS,
        ...ANTHILL_LOOKS,
        ...PYRAMID_LOOKS,
    },
    rounds: {
        ...ANTHILL_ROUNDS,
        ...PYRAMID_ROUNDS,
    },
    drawAnthillUnderlay,
    drawAnthillStaticUnderlay,
    drawAntEggCracks,
    drawPyramidMobState,
    frozenIceTrail,
    drawStormCharge,
    drawStormDizzy,
};
