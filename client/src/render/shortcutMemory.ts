import type { WallOutline } from "../../../shared/src/wallOutline";
import { wavyOutline } from "../../../shared/src/wavyOutline";
import { zoneMap } from "../../../shared/src/zoneMap";
import type { ZoneId } from "./zoneTheme";

// Maps show a shortcut only to a player who has been in it, and only on that device (#105).
const KEY = "coretank:shortcuts";
let known: Set<string>;
try { known = new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); }
catch { known = new Set(); }

export const knowsShortcut = (zoneId: ZoneId): boolean => known.has(zoneId);

export function discoverShortcut(zoneId: ZoneId): void {
    if (known.has(zoneId)) return;
    known.add(zoneId);
    try { localStorage.setItem(KEY, JSON.stringify([...known])); } catch {}
}

const closed = new Map<ZoneId, WallOutline>();
/** The walls as a map draws them. */
export function mapWalls(zoneId: ZoneId): WallOutline {
    const { tiles, size, walls, waves } = zoneMap(zoneId);
    if (known.has(zoneId) || !tiles.some((line) => line.includes("="))) return walls;
    let outline = closed.get(zoneId);
    if (!outline) closed.set(zoneId, outline = wavyOutline(tiles, size, "#=", waves));
    return outline;
}
