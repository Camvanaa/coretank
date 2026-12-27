import type { WallOutline } from "../../../shared/src/wallOutline";
import { layoutOf, zoneMap } from "../../../shared/src/zoneMap";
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

const closed = new Map<ZoneId, { readonly layout: number; readonly outline: WallOutline }>();
/** The walls as a map draws them. */
export function mapWalls(zoneId: ZoneId): WallOutline {
    const layout = layoutOf(zoneId);
    const { tiles, walls, outline } = zoneMap(zoneId);
    if (known.has(zoneId) || !tiles.some((line) => line.includes("="))) return walls;
    const cached = closed.get(zoneId);
    if (cached && cached.layout === layout) return cached.outline;
    const hidden = outline("#=");
    closed.set(zoneId, { layout, outline: hidden });
    return hidden;
}
