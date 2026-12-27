import { createBeaconArt } from "./render/beaconArt";
import { createShortcutCover } from "./render/shortcutCoverArt";
import { paintSpiralGroundCell } from "./render/spiralGroundArt";
import { drawStoryObjectArt } from "./render/storyObjectArt";
import { ZONE_LANDMARKS } from "./render/zonesLandmarks";
import { ZONE_MOB_ART } from "./render/zonesMobArt";

declare const __CORETANK_ZONES_VERSION__: string | undefined;

const version = typeof __CORETANK_ZONES_VERSION__ === "string" ? __CORETANK_ZONES_VERSION__ : "";
const host = globalThis.__CORETANK_ZONES__;
if (host && version) {
    host.register(version, () => ({
        landmarks: ZONE_LANDMARKS,
        mobArt: ZONE_MOB_ART,
        createBeaconArt,
        createShortcutCover,
        drawStoryObject: drawStoryObjectArt,
        paintSpiralCell: paintSpiralGroundCell,
    }));
}
