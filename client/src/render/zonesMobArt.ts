import {
    ANTHILL,
    ANTHILL_LOOKS,
    ANTHILL_ROUNDS,
    drawAntEggCracks,
    drawAnthillStaticUnderlay,
    drawAnthillUnderlay,
} from "./anthillMobs";
import { CLASSIC } from "./classicMobs";
import { FORGE_HEART, FORGE_HEART_LOOKS, forgePourTrail } from "./forgeHeart";
import { FORGE, FORGE_LOOKS, FORGE_ROUNDS, forgeSlab, forgeSlagTrail } from "./forgeMobs";
import { FROZEN, FROZEN_LOOKS, frozenIceTrail } from "./frozenMobs";
import { PIT, PIT_LOOKS } from "./pitMobs";
import { drawPitWarning } from "./pitWarnings";
import { PYRAMID, PYRAMID_LOOKS, PYRAMID_ROUNDS, drawPyramidMobState } from "./pyramidMobs";
import { STORM, STORM_LOOKS, drawStormCharge, drawStormDizzy } from "./stormMobs";
import type { ZoneMobArt } from "./zoneMobs";

/**
 * Expedition mob bodies, ground warnings, and per-species effects bundled into `zones.<hash>.js`.
 * `app.<hash>.js` renders radius-accurate rarity placeholders and simple flat warning footprints
 * until this chunk finishes loading.
 */
export const ZONE_MOB_ART: ZoneMobArt = {
    builders: {
        ...CLASSIC,
        ...PIT,
        ...FORGE,
        ...FORGE_HEART,
        ...STORM,
        ...FROZEN,
        ...ANTHILL,
        ...PYRAMID,
    },
    looks: {
        ...PIT_LOOKS,
        ...FORGE_LOOKS,
        ...FORGE_HEART_LOOKS,
        ...STORM_LOOKS,
        ...FROZEN_LOOKS,
        ...ANTHILL_LOOKS,
        ...PYRAMID_LOOKS,
    },
    rounds: {
        ...FORGE_ROUNDS,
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
    forgeSlab,
    forgeSlagTrail,
    forgePourTrail,
    drawPitWarning,
};
