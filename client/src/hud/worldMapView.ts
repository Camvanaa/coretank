import { RARITIES } from "../../../shared/src";
import { parentZone } from "../../../shared/src/catalog/expedition";
import type { SquadUpdate } from "../../../shared/src/expedition";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { originOf, SEAMS } from "../../../shared/src/world";
import { zoneOpen, type StorySteps } from "../../../shared/src/story";
import { checkpointsOf, layoutOf, zoneOverview } from "../../../shared/src/zoneMap";
import { getLocale, isZhLocaleReady, localizeText, t, type MessageKey } from "../i18n";
import { st } from "../i18n/spiral";
import { drawMapBeaconMark } from "../render/beacon";
import { canvasEpoch, createTrackedCanvas, releaseCanvasBacking, watchDomCanvas } from "../render/canvasGuard";
import { DIFFICULTY_WALL_COLOR } from "../render/layeredGround";
import { PORTAL_COLOR } from "../render/portals";
import { knowsShortcut } from "../render/shortcutMemory";
import { SPIRAL_MAP, isSpiralUnlocked, spiralChapterProgress } from "../render/spiralMap";
import { STORY_TARGET_COLOR, TRACKED_TEXT_COLOR, drawStoryEdgeMarker, drawStoryTargetMarker } from "../render/storyObjects";
import { CANVAS_FONT } from "../render/textCache";
import {
    areVisibleRegionsReady,
    deferWorldMapWarm,
    drawWorldCachedFallback,
    drawWorldLandmass,
    drawWorldSheet,
    getWorldRegionCanvas,
    getWorldSheet,
    isZoneDrawable,
    wantWorldMap,
    worldCacheVersion,
    worldSheetIfReady,
    zoneMinimapSkirtIfReady,
    type WorldMapViewMode,
} from "../render/worldMap";
import { cachedSeamsOf, seamArrow } from "../render/seamWeather";
import { drawEyeMarker, drawSuperMarker, type ZonePlaceLabel } from "../render/zoneTheme";
import { el, noFocus, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { isSoloZone } from "./colosseum";
import {
    DUNGEON_ENTRANCES,
    beginMapLabelFrame,
    clipMapViewport,
    getMapLabelSprite,
    safeZoneTheme,
    strokeMapBorder,
    type DungeonEntranceMeta,
} from "./dungeonMap";
import type { StoryTarget } from "./storyState";
import {
    CHECKPOINT_COLOR_LOCKED,
    CHECKPOINT_COLOR_OPEN,
    checkpointName,
    checkpointStatus,
} from "./waypoints";
import {
    WORLD_CELL,
    WORLD_COOP_ZONES,
    WORLD_ZONES,
    clampWorldCamera,
    fitWorldCamera,
    focusZoneCamera,
    isWideWorldView,
    localToWorld,
    nearestZoneTo,
    requiredCheckpointLevel,
    worldToScreen,
    zoneWorldRect,
    zoomCameraAt,
    type WorldCamera,
} from "./worldMapMath";

const DRAG_THRESHOLD_PX = 6;
const FONT_FAMILY = CANVAS_FONT;

export interface WorldMapRenderData {
    readonly mode: "travel" | "start";
    readonly currentZone: ZoneId | null;
    readonly currentCheckpoint?: number;
    readonly atCheckpoint?: boolean;
    readonly busy?: boolean;
    readonly openByZone: Readonly<Partial<Record<ZoneId, number[]>>>;
    readonly steps?: StorySteps;
    readonly unitLevel?: number;
    readonly lockedZone?: ZoneId | null;
    readonly blinded?: boolean;
    readonly player?: { readonly x: number; readonly y: number; readonly angle: number } | null;
    readonly localMates?: readonly SquadUpdate["markers"][number][];
    readonly awayMates?: readonly { readonly name: string; readonly zone: ZoneId }[];
    readonly superMarkers?: ReadonlyMap<string, { readonly x: number; readonly y: number }>;
    readonly eyeMarkers?: readonly { readonly x: number; readonly y: number }[];
    readonly storyTargets?: readonly StoryTarget[];
    readonly trackedText?: { readonly id: string; readonly zone: ZoneId; readonly x: number; readonly y: number } | null;
}

export interface WorldMapRenderOptions {
    /** 0 = corner minimap (Small/Medium), 1 = full Large map. Smoothly blended during morph transitions. */
    readonly largeBlend?: number;
    /** 0 = Small (player-centered close view), 1 = Medium/Large (whole zone / continent view). */
    readonly mediumBlend?: number;
    /** True while the map box or camera is actively morphing between tiers. */
    readonly animating?: boolean;
    /** True when drag/zoom and DOM checkpoint buttons are active (default true for StartMapPicker & Large). */
    readonly interactive?: boolean;
    /** Optional externally driven camera (used for Small, Medium, and morph transitions). */
    readonly externalCamera?: WorldCamera;
    /** Fixed CSS backing canvas size kept constant during morphs to avoid per-frame reallocations. */
    readonly backingW?: number;
    readonly backingH?: number;
    /** Canvas-drawn outer border width/radius/alpha (CSS px) and smooth canvas opacity. */
    readonly borderPx?: number;
    readonly borderRadiusPx?: number;
    readonly borderAlpha?: number;
    readonly canvasOpacity?: number;
}

interface CheckpointSlot {
    readonly zoneId: ZoneId;
    readonly index: number;
    readonly wx: number;
    readonly wy: number;
    readonly btn: HTMLButtonElement;
    readonly lvEl: HTMLElement;
    readonly nameEl: HTMLElement;
    readonly subEl: HTMLElement;
    clickable: boolean;
    sx: number;
    sy: number;
    visible: boolean;
}

interface SpiralMarkerSlot {
    readonly kind: "dock" | "island";
    readonly wx: number;
    readonly wy: number;
    readonly btn: HTMLButtonElement;
    readonly nameEl: HTMLElement;
    readonly subEl: HTMLElement;
    clickable: boolean;
    sx: number;
    sy: number;
    visible: boolean;
}

interface DungeonEntranceSlot {
    readonly meta: DungeonEntranceMeta;
    readonly wx: number;
    readonly wy: number;
    readonly btn: HTMLButtonElement;
    readonly nameEl: HTMLElement;
    readonly subEl: HTMLElement;
    sx: number;
    sy: number;
    visible: boolean;
}

interface ResolvedFlag {
    kind: "pin" | "edge" | "arrow";
    color: string;
    x: number;
    y: number;
    angle: number;
    size: number;
    bx: number;
    by: number;
    bHalf: number;
    bH: number;
    tx: number;
    ty: number;
    onVertical: boolean;
}

interface FlagDomSlot {
    readonly el: HTMLSpanElement;
    readonly flagGroup: SVGGElement;
    readonly pennant: SVGPathElement;
    readonly dirGroup: SVGGElement;
    readonly dirPath: SVGPathElement;
    mode: "pin" | "edge" | "";
    color: string;
    angleKey: string;
    visible: boolean;
}

const SVG_NS = "http://www.w3.org/2000/svg";

const SPIRAL_DOCK_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v13M8.5 8.5h7M6 13.5c0 3.6 2.7 6 6 6s6-2.4 6-6"/><circle cx="12" cy="4.5" r="2" fill="#fff"/></svg>';
const ANTHILL_ENTRY_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#fff" d="M3 19c1.6-6.2 4.4-11 9-11s7.4 4.8 9 11h-5.5v-4.2a3.5 3.5 0 0 0-7 0V19H3Z"/><circle cx="12" cy="5.5" r="2" fill="#fff"/></svg>';
const PYRAMID_ENTRY_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#fff" d="M12 3.5 21 19.5h-6.4v-4.6a2.6 2.6 0 0 0-5.2 0v4.6H3L12 3.5Z"/></svg>';

const zoneCenterCache = new Map<ZoneId, { readonly wx: number; readonly wy: number }>();
const placeLabelCache = new Map<string, readonly ZonePlaceLabel[]>();

function entranceLocalPos(zone: ZoneId): { readonly x: number; readonly y: number } | null {
    const parent = parentZone(zone);
    if (!parent) return null;
    const portal = zoneOverview(parent).portals.find((p) => p.to === zone);
    return portal ? { x: portal.x, y: portal.y } : null;
}

function entranceWorldPos(zone: ZoneId): { readonly wx: number; readonly wy: number } | null {
    const parent = parentZone(zone);
    if (!parent) return null;
    const portal = zoneOverview(parent).portals.find((p) => p.to === zone);
    return portal ? localToWorld(parent, portal.x, portal.y) : null;
}

/** Cached local coordinates of every named place in a zone, read from `zoneOverview` without collision outlines. */
function worldZonePlaceLabels(zoneId: ZoneId): readonly ZonePlaceLabel[] {
    const cacheKey = `${zoneId}:${layoutOf(zoneId)}`;
    const cached = placeLabelCache.get(cacheKey);
    if (cached) return cached;
    const map = zoneOverview(zoneId);
    const lmap = map.map;
    const labels: ZonePlaceLabel[] = [];
    const bossArea = lmap.areas[lmap.boss.area];
    const [ec, er] = lmap.entrance;
    const entranceArea = map.layers.area(ec, er);
    const sums = new Map<typeof bossArea, { sx: number; sy: number; n: number; cells: { x: number; y: number }[] }>();
    for (let row = 0; row < map.tiles.length; row++) {
        const line = map.tiles[row];
        for (let col = 0; col < line.length; col++) {
            if (line[col] === "#" || line[col] === "=") continue;
            const area = map.layers.area(col, row);
            if (!area.name) continue;
            let acc = sums.get(area);
            if (!acc) sums.set(area, (acc = { sx: 0, sy: 0, n: 0, cells: [] }));
            const x = (col + 0.5) * map.size - map.width / 2;
            const y = (row + 0.5) * map.size - map.height / 2;
            acc.sx += x;
            acc.sy += y;
            acc.n++;
            acc.cells.push({ x, y });
        }
    }
    for (const area of lmap.areas) {
        if (!area.name) continue;
        if (area === bossArea) {
            labels.push({ name: area.name, x: map.boss.x, y: map.boss.y });
            continue;
        }
        if (area === entranceArea) {
            const cp = map.checkpoints[0];
            labels.push({ name: area.name, x: cp.x, y: cp.y - map.size * 3.6 });
            continue;
        }
        const acc = sums.get(area);
        if (acc && acc.n > 0) {
            const cx = acc.sx / acc.n;
            const cy = acc.sy / acc.n;
            const cCol = Math.floor((cx + map.width / 2) / map.size);
            const cRow = Math.floor((cy + map.height / 2) / map.size);
            if (map.layers.area(cCol, cRow) === area) {
                labels.push({ name: area.name, x: cx, y: cy });
            } else {
                const band = acc.cells.filter((c) => Math.abs(c.x - cx) <= map.size * 1.5 && c.y < cy);
                const pick = band.length > 0 ? band : acc.cells;
                labels.push({
                    name: area.name,
                    x: pick.reduce((s, c) => s + c.x, 0) / pick.length,
                    y: pick.reduce((s, c) => s + c.y, 0) / pick.length,
                });
            }
        }
    }
    if (placeLabelCache.size >= 32) placeLabelCache.clear();
    placeLabelCache.set(cacheKey, labels);
    return labels;
}

/** Walkable centroid of `zoneId` in world coordinates so region names sit solidly over land. */
function zoneLandAnchor(zoneId: ZoneId): { readonly wx: number; readonly wy: number } {
    const cached = zoneCenterCache.get(zoneId);
    if (cached) return cached;
    const map = zoneOverview(zoneId);
    let sx = 0, sy = 0, count = 0;
    for (const cell of map.cells) {
        sx += cell.x;
        sy += cell.y;
        count++;
    }
    const localX = count > 0 ? sx / count : 0;
    const localY = count > 0 ? sy / count : 0;
    const anchor = localToWorld(zoneId, localX, localY);
    zoneCenterCache.set(zoneId, anchor);
    return anchor;
}

/**
 * Shared interactive world map component (canvas + draggable/pinchable camera + >=40px checkpoint buttons).
 * Used both by the in-game `ZoneMapOverlay` and the home-page starting-checkpoint picker.
 */
export class WorldMapView {
    public readonly root: HTMLElement;
    private readonly canvas: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D;
    private readonly wpLayer = el("div", "wp-layer");
    private readonly flagLayer: HTMLElement;
    private readonly flagPool: FlagDomSlot[] = [];
    private readonly flagScratch: ResolvedFlag[] = [];
    private flagCount = 0;
    private readonly slots: CheckpointSlot[] = [];
    private readonly spiralSlots: SpiralMarkerSlot[] = [];
    private readonly dungeonSlots: DungeonEntranceSlot[] = [];
    private readonly builtCpZones = new Set<ZoneId>();
    private readonly builtDungeonZones = new Set<ZoneId>();
    private builtSpiralSlots = false;

    private camera: WorldCamera = fitWorldCamera(600, 600);
    private view: WorldMapViewMode = "biome";
    private cssW = 0;
    private cssH = 0;
    private dpr = 1;
    private lastData: WorldMapRenderData | null = null;
    private activeTipBtn: HTMLButtonElement | null = null;
    private hoveredBtn: HTMLButtonElement | null = null;

    // Pointer interaction state (mouse drag + 1-finger pan + 2-finger pinch/pan)
    private interactive = true;
    private readonly pointers = new Map<number, { x: number; y: number }>();
    private primaryId: number | null = null;
    private primaryStart = { x: 0, y: 0 };
    private dragging = false;
    private suppressClickUntil = 0;
    private redraw = 0;
    private pinchDist = 0;
    private pinchMid = { x: 0, y: 0 };

    // Cached static base layer + dirty signatures so live gameplay stays smooth while Large map is open
    private bgCanvas: HTMLCanvasElement | null = null;
    private bgKey = "";
    private lastRenderHardKey = "";
    private lastRenderSoftKey = "";
    private lastRenderAt = -Infinity;
    private lastWheelAt = -Infinity;
    private lastCpSig = "";
    private lastCpMetaSig = "";
    private lastCpPosSig = "";
    private lastRenderOptions?: WorldMapRenderOptions;

    public constructor(
        private readonly onPick: (zone: ZoneId, checkpoint: number) => void,
        private readonly onCameraChange?: () => void,
        private readonly onSpiralDock?: () => void
    ) {
        this.canvas = el("canvas", "zm-canvas wm-canvas", { "aria-hidden": "true" });
        this.canvas.width = 0;
        this.canvas.height = 0;
        this.ctx = this.canvas.getContext("2d")!;
        this.flagLayer = el("div", "wm-flag-layer", { hidden: true, "aria-hidden": "true" });
        this.flagLayer.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:2;overflow:hidden;";
        this.root = el("div", "zm-frame wm-frame is-interactive", {}, [this.canvas, this.wpLayer, this.flagLayer]);
        this.root.style.isolation = "isolate";
        watchDomCanvas(this.canvas, () => {
            this.invalidateRenderCache();
            if (this.lastData) this.render(this.lastData, this.dpr, this.cssW || undefined, this.cssH || undefined, this.lastRenderOptions);
        });

        this.bindPointerEvents();
    }

    /** Drops cached static backdrop when the map closes so offscreen memory is returned immediately. */
    public releaseCache(): void {
        if (this.bgCanvas) {
            releaseCanvasBacking(this.bgCanvas);
            this.bgCanvas = null;
        }
        this.hideFlagLayer();
        this.invalidateRenderCache();
    }

    private hideFlagLayer(): void {
        if (!this.flagLayer.hidden) setShown(this.flagLayer, false);
    }

    private takeFlagSlot(): ResolvedFlag {
        let slot = this.flagScratch[this.flagCount];
        if (!slot) {
            slot = {
                kind: "pin",
                color: STORY_TARGET_COLOR,
                x: 0,
                y: 0,
                angle: 0,
                size: 10,
                bx: 0,
                by: 0,
                bHalf: 0,
                bH: 0,
                tx: 0,
                ty: 0,
                onVertical: false,
            };
            this.flagScratch.push(slot);
        }
        this.flagCount++;
        return slot;
    }

    private takeFlagDomSlot(index: number): FlagDomSlot {
        let slot = this.flagPool[index];
        if (slot) return slot;
        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("viewBox", "-24 -24 48 48");
        svg.setAttribute("width", "48");
        svg.setAttribute("height", "48");
        svg.setAttribute("aria-hidden", "true");
        svg.style.cssText = "display:block;overflow:visible;";

        const flagGroup = document.createElementNS(SVG_NS, "g");
        const outline = document.createElementNS(SVG_NS, "path");
        outline.setAttribute("d", "M0 3.5V-11.5L9.8-6.8 0-2.2");
        outline.setAttribute("fill", "none");
        outline.setAttribute("stroke", "#161b22");
        outline.setAttribute("stroke-width", "4.2");
        outline.setAttribute("stroke-linejoin", "round");
        outline.setAttribute("stroke-linecap", "round");

        const pennant = document.createElementNS(SVG_NS, "path");
        pennant.setAttribute("d", "M0-11.5L9.8-6.8 0-2.2Z");
        pennant.setAttribute("fill", STORY_TARGET_COLOR);

        const pole = document.createElementNS(SVG_NS, "path");
        pole.setAttribute("d", "M0 3.5V-11.5");
        pole.setAttribute("fill", "none");
        pole.setAttribute("stroke", "#ffffff");
        pole.setAttribute("stroke-width", "1.8");
        pole.setAttribute("stroke-linecap", "round");

        flagGroup.append(outline, pennant, pole);

        const dirGroup = document.createElementNS(SVG_NS, "g");
        const dirPath = document.createElementNS(SVG_NS, "path");
        dirPath.setAttribute("d", "M18.2 0L11.8-4.2 13.4 0 11.8 4.2Z");
        dirPath.setAttribute("fill", STORY_TARGET_COLOR);
        dirPath.setAttribute("stroke", "#161b22");
        dirPath.setAttribute("stroke-width", "2.6");
        dirPath.setAttribute("stroke-linejoin", "round");
        dirPath.setAttribute("paint-order", "stroke");
        dirGroup.append(dirPath);

        svg.append(flagGroup, dirGroup);

        const wrap = document.createElement("span");
        wrap.style.cssText = "position:absolute;left:0;top:0;width:48px;height:48px;pointer-events:none;will-change:transform;";
        wrap.append(svg);
        this.flagLayer.append(wrap);

        slot = { el: wrap, flagGroup, pennant, dirGroup, dirPath, mode: "", color: "", angleKey: "", visible: true };
        this.flagPool.push(slot);
        return slot;
    }

    private resolveFlags(
        data: WorldMapRenderData,
        cam: WorldCamera,
        cssW: number,
        cssH: number,
        bw: number,
        bh: number,
        dpr: number,
        borderPx: number,
        mediumBlend: number,
        largeBlend: number,
        toSX: (wx: number) => number,
        toSY: (wy: number) => number
    ): number {
        this.flagCount = 0;
        if (data.mode === "travel" && data.blinded) return 0;

        const minDim = Math.min(cssW, cssH);
        const smallFlag = Math.max(6.2, Math.min(7.4, minDim * 0.068));
        const medFlag = Math.max(8.2, Math.min(9.8, minDim * 0.038));
        const largeFlag = Math.max(11.0, Math.min(13.5, cam.scale * 2500));
        const cornerFlag = smallFlag + (medFlag - smallFlag) * mediumBlend;
        const pinCssSize = cornerFlag + (largeFlag - cornerFlag) * largeBlend;
        const pinDevSize = pinCssSize * dpr;
        const edgeCssSize = Math.max(6.8, pinCssSize * 0.88);
        const edgeDevSize = edgeCssSize * dpr;
        const edgeFlagMix = Math.max(0, Math.min(1, (Math.max(mediumBlend, largeBlend) - 0.2) / 0.35));
        const showEdge = data.mode === "travel";

        const bDev = borderPx * dpr;
        const inMinX = bDev + pinDevSize * 0.72;
        const inMaxX = bw - bDev - pinDevSize * 1.25;
        const inMinY = bDev + pinDevSize * 1.4;
        const inMaxY = bh - bDev - pinDevSize * 0.65;
        const halfW = bw * 0.5;
        const halfH = bh * 0.5;
        const edgePad = (borderPx + 3 + edgeCssSize * 1.98) * dpr;
        const rx = Math.max(1, halfW - Math.min(halfW - 2 * dpr, edgePad));
        const ry = Math.max(1, halfH - Math.min(halfH - 2 * dpr, edgePad));

        const pushTarget = (zone: ZoneId, localX: number, localY: number, color: string): void => {
            if (!originOf(zone)) return;
            const { wx, wy } = localToWorld(zone, localX, localY);
            const tx = toSX(wx), ty = toSY(wy);
            if (tx >= inMinX && tx <= inMaxX && ty >= inMinY && ty <= inMaxY) {
                const f = this.takeFlagSlot();
                f.kind = "pin";
                f.color = color;
                f.x = tx;
                f.y = ty;
                f.angle = 0;
                f.size = pinDevSize;
                f.bx = tx + pinDevSize * 0.45;
                f.by = ty - pinDevSize * 0.40;
                f.bHalf = pinDevSize * 1.15;
                f.bH = pinDevSize * 2.2;
                return;
            }
            if (!showEdge) return;
            const angle = Math.atan2(ty - halfH, tx - halfW);
            if (edgeFlagMix < 0.02) {
                const f = this.takeFlagSlot();
                f.kind = "arrow";
                f.color = color;
                f.x = 0;
                f.y = 0;
                f.angle = angle;
                f.size = edgeDevSize;
                f.bHalf = 0;
                f.bH = 0;
                return;
            }
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);
            const tX = Math.abs(cos) > 1e-6 ? rx / Math.abs(cos) : Infinity;
            const tY = Math.abs(sin) > 1e-6 ? ry / Math.abs(sin) : Infinity;
            const dist = Math.min(tX, tY);
            const cx = halfW + cos * dist;
            const cy = halfH + sin * dist;
            const f = this.takeFlagSlot();
            f.kind = "edge";
            f.color = color;
            f.x = cx;
            f.y = cy;
            f.angle = angle;
            f.size = edgeDevSize;
            f.tx = tx;
            f.ty = ty;
            f.onVertical = tX < tY;
            f.bx = cx;
            f.by = cy;
            f.bHalf = edgeDevSize * 1.85;
            f.bH = edgeDevSize * 2.5;
        };

        const tracked = data.trackedText ?? null;
        if (data.mode === "travel" && data.storyTargets?.length) {
            for (let i = 0; i < data.storyTargets.length; i++) {
                const target = data.storyTargets[i];
                // In the corner there is room to point at one region only, the first of the list
                if (largeBlend < 0.35 && target.zone !== data.storyTargets[0].zone) continue;
                if (
                    tracked &&
                    tracked.zone === target.zone &&
                    (target.id ? target.id === tracked.id : target.x === tracked.x && target.y === tracked.y)
                ) {
                    continue;
                }
                pushTarget(target.zone, target.x, target.y, STORY_TARGET_COLOR);
            }
        }
        if (tracked) {
            pushTarget(tracked.zone, tracked.x, tracked.y, TRACKED_TEXT_COLOR);
        }

        // Separate overlapping off-screen edge flags tangentially along their border edge.
        if (this.flagCount > 1) {
            const minSep = edgeDevSize * 2.35;
            const minSepSq = minSep * minSep;
            const minX = halfW - rx, maxX = halfW + rx;
            const minY = halfH - ry, maxY = halfH + ry;
            for (let i = 0; i < this.flagCount; i++) {
                const fi = this.flagScratch[i];
                if (fi.kind !== "edge") continue;
                let overlaps = false;
                for (let j = 0; j < i; j++) {
                    const fj = this.flagScratch[j];
                    if (fj.kind !== "edge") continue;
                    const dx = fi.x - fj.x, dy = fi.y - fj.y;
                    if (dx * dx + dy * dy < minSepSq) { overlaps = true; break; }
                }
                if (!overlaps) continue;
                const baseX = fi.x, baseY = fi.y;
                for (let step = 1; step <= 6; step++) {
                    const sign = (step & 1) ? 1 : -1;
                    const mag = ((step + 1) >> 1) * minSep;
                    const cx = fi.onVertical ? baseX : Math.max(minX, Math.min(maxX, baseX + sign * mag));
                    const cy = fi.onVertical ? Math.max(minY, Math.min(maxY, baseY + sign * mag)) : baseY;
                    let clear = true;
                    for (let j = 0; j < i; j++) {
                        const fj = this.flagScratch[j];
                        if (fj.kind !== "edge") continue;
                        const dx = cx - fj.x, dy = cy - fj.y;
                        if (dx * dx + dy * dy < minSepSq) { clear = false; break; }
                    }
                    if (clear) {
                        fi.x = cx;
                        fi.y = cy;
                        fi.bx = cx;
                        fi.by = cy;
                        fi.angle = Math.atan2(fi.ty - cy, fi.tx - cx);
                        break;
                    }
                }
            }
        }

        return edgeFlagMix;
    }

    private drawCanvasFlags(
        ctx: CanvasRenderingContext2D,
        bw: number,
        bh: number,
        dpr: number,
        borderPx: number,
        edgeFlagMix: number
    ): void {
        for (let i = 0; i < this.flagCount; i++) {
            const f = this.flagScratch[i];
            if (f.kind === "pin") {
                drawStoryTargetMarker(ctx, f.x, f.y, f.size, f.color);
            } else if (f.kind === "arrow") {
                drawWorldEdgeArrow(ctx, bw, bh, dpr, f.angle, f.color, borderPx);
            } else if (edgeFlagMix >= 0.98) {
                drawStoryEdgeMarker(ctx, f.x, f.y, f.size, f.angle, f.color);
            } else {
                ctx.save();
                ctx.globalAlpha = 1 - edgeFlagMix;
                drawWorldEdgeArrow(ctx, bw, bh, dpr, f.angle, f.color, borderPx);
                ctx.globalAlpha = edgeFlagMix;
                drawStoryEdgeMarker(ctx, f.x, f.y, f.size, f.angle, f.color);
                ctx.restore();
            }
        }
    }

    private syncFlagLayer(dpr: number): void {
        if (this.flagCount === 0) {
            this.hideFlagLayer();
            return;
        }
        setShown(this.flagLayer, true);
        const invDpr = 1 / Math.max(0.5, dpr);
        for (let i = 0; i < this.flagCount; i++) {
            const f = this.flagScratch[i];
            const slot = this.takeFlagDomSlot(i);
            if (!slot.visible) {
                slot.visible = true;
                setStyle(slot.el, "visibility", "");
            }
            if (slot.color !== f.color) {
                slot.color = f.color;
                slot.pennant.setAttribute("fill", f.color);
                slot.dirPath.setAttribute("fill", f.color);
            }
            const mode: "pin" | "edge" = f.kind === "edge" ? "edge" : "pin";
            if (slot.mode !== mode) {
                slot.mode = mode;
                if (mode === "edge") {
                    slot.flagGroup.setAttribute("transform", "translate(-4.8 4)");
                    slot.dirGroup.style.visibility = "";
                } else {
                    slot.flagGroup.removeAttribute("transform");
                    slot.dirGroup.style.visibility = "hidden";
                }
            }
            if (mode === "edge") {
                const deg = ((f.angle * 180) / Math.PI).toFixed(1);
                if (slot.angleKey !== deg) {
                    slot.angleKey = deg;
                    slot.dirGroup.setAttribute("transform", `rotate(${deg})`);
                }
            }
            const sx = (f.x * invDpr).toFixed(1);
            const sy = (f.y * invDpr).toFixed(1);
            const scale = ((f.size * invDpr) / 10).toFixed(3);
            setStyle(slot.el, "transform", `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -50%) scale(${scale})`);
        }
        for (let i = this.flagCount; i < this.flagPool.length; i++) {
            const slot = this.flagPool[i];
            if (slot.visible) {
                slot.visible = false;
                setStyle(slot.el, "visibility", "hidden");
            }
        }
    }

    public invalidateRenderCache(): void {
        this.bgKey = "";
        this.lastRenderHardKey = "";
        this.lastRenderSoftKey = "";
        this.lastCpSig = "";
        this.lastCpMetaSig = "";
        this.lastCpPosSig = "";
        this.lastRenderAt = -Infinity;
    }

    /** RGBA backing bytes held by the visible canvas and static Large-map backdrop cache. */
    public getMemoryBytes(): { readonly canvasBytes: number; readonly bgBytes: number } {
        return {
            canvasBytes: this.canvas.width * this.canvas.height * 4,
            bgBytes: this.bgCanvas ? this.bgCanvas.width * this.bgCanvas.height * 4 : 0,
        };
    }

    public getCacheBytes(): number {
        const m = this.getMemoryBytes();
        return m.canvasBytes + m.bgBytes;
    }

    public get isInteracting(): boolean {
        return this.dragging || performance.now() - this.lastWheelAt < 140;
    }

    public get viewMode(): WorldMapViewMode {
        return this.view;
    }

    public setViewMode(mode: WorldMapViewMode): void {
        this.view = mode;
    }

    public toggleViewMode(): WorldMapViewMode {
        this.view = this.view === "biome" ? "difficulty" : "biome";
        return this.view;
    }

    public getCamera(): WorldCamera {
        return this.camera;
    }

    public setCamera(cam: WorldCamera): void {
        if (this.cssW > 0 && this.cssH > 0) this.camera = clampWorldCamera(cam, this.cssW, this.cssH);
        else this.camera = cam;
    }

    public isWide(): boolean {
        return isWideWorldView(this.camera, this.cssW || 600, this.cssH || 600);
    }

    public focusedZone(): ZoneId {
        return nearestZoneTo(this.camera.x, this.camera.y);
    }

    public focusZone(zoneId: ZoneId, localPoint?: { readonly x: number; readonly y: number }): void {
        const w = this.cssW || this.root.clientWidth || 560;
        const h = this.cssH || this.root.clientHeight || 560;
        const parent = parentZone(zoneId);
        if (parent) {
            this.camera = focusZoneCamera(parent, w, h, entranceLocalPos(zoneId) ?? undefined);
        } else {
            this.camera = focusZoneCamera(zoneId, w, h, localPoint);
        }
        this.clearOpenTip();
        this.onCameraChange?.();
    }

    public focusPoint(zoneId: ZoneId, x: number, y: number): void {
        const w = this.cssW || this.root.clientWidth || 560;
        const h = this.cssH || this.root.clientHeight || 560;
        const base = focusZoneCamera(zoneId, w, h);
        const { wx, wy } = localToWorld(zoneId, x, y);
        this.camera = clampWorldCamera({ x: wx, y: wy, scale: base.scale }, w, h);
        this.clearOpenTip();
        this.onCameraChange?.();
    }

    public fitWholeWorld(): void {
        const w = this.cssW || this.root.clientWidth || 560;
        const h = this.cssH || this.root.clientHeight || 560;
        this.camera = fitWorldCamera(w, h);
        this.clearOpenTip();
        this.onCameraChange?.();
    }

    public get hasOpenTip(): boolean {
        return this.activeTipBtn !== null;
    }

    public clearOpenTip(): void {
        if (!this.activeTipBtn) return;
        const prev = this.activeTipBtn;
        toggleClass(prev, "is-tip-open", false);
        this.activeTipBtn = null;
        setStyle(prev, "z-index", prev === this.hoveredBtn ? "4" : "");
    }

    private toggleTip(btn: HTMLButtonElement): void {
        if (this.activeTipBtn === btn) {
            this.clearOpenTip();
        } else {
            this.clearOpenTip();
            this.activeTipBtn = btn;
            toggleClass(btn, "is-tip-open", true);
            setStyle(btn, "z-index", btn === this.hoveredBtn ? "4" : "3");
        }
    }

    private syncHoveredMarker(px: number, py: number): void {
        const hit = this.findNearestMarker(px, py);
        const nextBtn = hit?.btn ?? null;
        if (nextBtn === this.hoveredBtn) return;
        const prev = this.hoveredBtn;
        this.hoveredBtn = nextBtn;
        if (prev) setStyle(prev, "z-index", prev === this.activeTipBtn ? "3" : "");
        if (nextBtn) setStyle(nextBtn, "z-index", "4");
    }

    private activateCheckpointSlot(slot: CheckpointSlot): void {
        if (slot.clickable) {
            this.clearOpenTip();
            this.onPick(slot.zoneId, slot.index);
        } else {
            // On touch/click of a locked/under-level/busy checkpoint, show why it cannot be picked.
            this.toggleTip(slot.btn);
        }
    }

    private activateSpiralSlot(sSlot: SpiralMarkerSlot): void {
        if (sSlot.clickable && this.onSpiralDock) {
            this.clearOpenTip();
            this.onSpiralDock();
        } else {
            this.toggleTip(sSlot.btn);
        }
    }

    private activateDungeonSlot(dSlot: DungeonEntranceSlot): void {
        // Dungeon entrances show name & explanation only; direct travel is never allowed.
        this.toggleTip(dSlot.btn);
    }

    /** Resolves overlapping 40x40 touch targets to whichever visible marker center is closest to `(px, py)`. */
    private findNearestMarker(px: number, py: number): { readonly btn: HTMLButtonElement; readonly run: () => void } | null {
        let bestDistSq = 24 * 24;
        let best: { readonly btn: HTMLButtonElement; readonly run: () => void } | null = null;
        for (const slot of this.slots) {
            if (!slot.visible) continue;
            const dx = px - slot.sx;
            const dy = py - slot.sy;
            const d2 = dx * dx + dy * dy;
            if (d2 <= bestDistSq) {
                bestDistSq = d2;
                best = { btn: slot.btn, run: () => this.activateCheckpointSlot(slot) };
            }
        }
        for (const sSlot of this.spiralSlots) {
            if (!sSlot.visible) continue;
            const dx = px - sSlot.sx;
            const dy = py - sSlot.sy;
            const d2 = dx * dx + dy * dy;
            if (d2 <= bestDistSq) {
                bestDistSq = d2;
                best = { btn: sSlot.btn, run: () => this.activateSpiralSlot(sSlot) };
            }
        }
        for (const dSlot of this.dungeonSlots) {
            if (!dSlot.visible) continue;
            const dx = px - dSlot.sx;
            const dy = py - dSlot.sy;
            const d2 = dx * dx + dy * dy;
            if (d2 <= bestDistSq) {
                bestDistSq = d2;
                best = { btn: dSlot.btn, run: () => this.activateDungeonSlot(dSlot) };
            }
        }
        return best;
    }

    private dispatchMarkerClick(e: MouseEvent, fallback: () => void): void {
        e.stopPropagation();
        if (performance.now() < this.suppressClickUntil) return;
        if (e.detail === 0 && e.clientX === 0 && e.clientY === 0) {
            fallback();
            return;
        }
        const rect = this.root.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
            const hit = this.findNearestMarker(e.clientX - rect.left, e.clientY - rect.top);
            if (hit) {
                hit.run();
                return;
            }
        }
        fallback();
    }

    private ensureCheckpointSlots(mode: "travel" | "start", currentZone: ZoneId | null): void {
        const nodes: HTMLElement[] = [];
        for (const zoneId of WORLD_COOP_ZONES) {
            if (this.builtCpZones.has(zoneId)) continue;
            if (mode === "travel" && zoneId !== currentZone && !isZoneDrawable(zoneId)) continue;
            this.builtCpZones.add(zoneId);
            for (const [i, cp] of checkpointsOf(zoneId).entries()) {
                const { wx, wy } = localToWorld(zoneId, cp.x, cp.y);
                const dot = el("span", "wp-dot", { "aria-hidden": "true" });
                const lvEl = el("span", "wp-lv ol-thin", { hidden: true, "aria-hidden": "true" });
                const nameEl = el("span", "wp-tip-name");
                const subEl = el("span", "wp-tip-sub");
                const tip = el("span", "wp-tip ol-thin", { "aria-hidden": "true" }, [nameEl, subEl]);
                const btn = el("button", "wp-btn is-offscreen", {
                    type: "button",
                    "data-zone": zoneId,
                    "data-checkpoint": String(i),
                }, [dot, lvEl, tip]);
                noFocus(btn);

                const slot: CheckpointSlot = {
                    zoneId, index: i, wx, wy, btn, lvEl, nameEl, subEl,
                    clickable: false, sx: 0, sy: 0, visible: false,
                };
                btn.addEventListener("click", (e) => {
                    this.dispatchMarkerClick(e, () => this.activateCheckpointSlot(slot));
                });
                this.slots.push(slot);
                nodes.push(btn);
            }
        }

        // Interactive Fields Dock and offshore Spiral Island markers
        if (!this.builtSpiralSlots) {
            this.builtSpiralSlots = true;
            const spiralDefs: readonly { kind: "dock" | "island"; wx: number; wy: number }[] = [
                { kind: "dock", wx: SPIRAL_MAP.dockHead.wx, wy: SPIRAL_MAP.dockHead.wy },
                { kind: "island", wx: SPIRAL_MAP.islandCenter.wx, wy: SPIRAL_MAP.islandCenter.wy },
            ];
            for (const def of spiralDefs) {
                const dot = el("span", def.kind === "dock" ? "sp-dock-dot" : "sp-island-dot", { "aria-hidden": "true" });
                if (def.kind === "dock") dot.innerHTML = SPIRAL_DOCK_SVG;
                const nameEl = el("span", "wp-tip-name");
                const subEl = el("span", "wp-tip-sub");
                const tip = el("span", "wp-tip ol-thin", { "aria-hidden": "true" }, [nameEl, subEl]);
                const btn = el("button", `wp-btn sp-map-btn sp-${def.kind}-btn is-offscreen`, {
                    type: "button",
                    "data-spiral-entry": def.kind,
                }, [dot, tip]);
                noFocus(btn);
                const sSlot: SpiralMarkerSlot = {
                    kind: def.kind, wx: def.wx, wy: def.wy, btn, nameEl, subEl,
                    clickable: false, sx: 0, sy: 0, visible: false,
                };
                btn.addEventListener("click", (e) => {
                    this.dispatchMarkerClick(e, () => this.activateSpiralSlot(sSlot));
                });
                this.spiralSlots.push(sSlot);
                nodes.push(btn);
            }
        }

        // Interactive non-teleporting dungeon entrance markers on Fields (Ant Nest) and Wastes (Pyramid)
        for (const meta of DUNGEON_ENTRANCES) {
            if (this.builtDungeonZones.has(meta.zone)) continue;
            const parent = parentZone(meta.zone);
            if (mode === "travel" && parent && parent !== currentZone && !isZoneDrawable(parent)) continue;
            this.builtDungeonZones.add(meta.zone);
            const pos = entranceWorldPos(meta.zone);
            if (!pos) continue;
            const dot = el("span", `dg-entry-dot is-${meta.zone}`, { "aria-hidden": "true" });
            dot.innerHTML = meta.zone === "pyramid" ? PYRAMID_ENTRY_SVG : ANTHILL_ENTRY_SVG;
            setStyle(dot, "--dg-c", meta.color);
            setStyle(dot, "--dg-d", meta.border);
            const nameEl = el("span", "wp-tip-name");
            const subEl = el("span", "wp-tip-sub");
            const tip = el("span", "wp-tip dg-entry-tip ol-thin", { "aria-hidden": "true" }, [nameEl, subEl]);
            const btn = el("button", `wp-btn dg-entry-btn is-${meta.zone} is-offscreen`, {
                type: "button",
                "data-dungeon-entry": meta.zone,
            }, [dot, tip]);
            noFocus(btn);
            const dSlot: DungeonEntranceSlot = {
                meta, wx: pos.wx, wy: pos.wy, btn, nameEl, subEl,
                sx: 0, sy: 0, visible: false,
            };
            btn.addEventListener("click", (e) => {
                this.dispatchMarkerClick(e, () => this.activateDungeonSlot(dSlot));
            });
            this.dungeonSlots.push(dSlot);
            nodes.push(btn);
        }
        if (nodes.length > 0) {
            this.wpLayer.append(...nodes);
            this.lastCpMetaSig = "";
            this.lastCpPosSig = "";
        }
    }

    private bindPointerEvents(): void {
        const localPt = (e: PointerEvent | WheelEvent) => {
            const rect = this.root.getBoundingClientRect();
            return { x: e.clientX - rect.left, y: e.clientY - rect.top };
        };

        this.root.addEventListener("pointerdown", (e) => {
            if (!this.interactive) return;
            if (e.pointerType === "mouse" && e.button !== 0) return;
            const pt = localPt(e);
            this.syncHoveredMarker(pt.x, pt.y);
            this.pointers.set(e.pointerId, pt);
            if (this.pointers.size === 1) {
                this.primaryId = e.pointerId;
                this.primaryStart = pt;
                this.dragging = false;
            } else if (this.pointers.size === 2) {
                this.dragging = true;
                this.suppressClickUntil = performance.now() + 300;
                this.clearOpenTip();
                try { this.root.setPointerCapture(e.pointerId); } catch {}
                const [a, b] = [...this.pointers.values()];
                this.pinchDist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
                this.pinchMid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
            }
        });

        this.root.addEventListener("pointermove", (e) => {
            if (!this.interactive) return;
            const prev = this.pointers.get(e.pointerId);
            if (!prev) {
                if (this.pointers.size === 0 && this.cssW > 0 && this.cssH > 0) {
                    const pt = localPt(e);
                    this.syncHoveredMarker(pt.x, pt.y);
                }
                return;
            }
            if (this.cssW <= 0 || this.cssH <= 0) return;
            const pt = localPt(e);
            this.pointers.set(e.pointerId, pt);

            if (this.pointers.size === 2) {
                const [a, b] = [...this.pointers.values()];
                const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
                const dist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
                const dx = mid.x - this.pinchMid.x;
                const dy = mid.y - this.pinchMid.y;
                const panned = {
                    x: this.camera.x - dx / this.camera.scale,
                    y: this.camera.y - dy / this.camera.scale,
                    scale: this.camera.scale,
                };
                this.camera = zoomCameraAt(panned, this.cssW, this.cssH, mid.x, mid.y, dist / this.pinchDist);
                this.pinchDist = dist;
                this.pinchMid = mid;
                this.suppressClickUntil = performance.now() + 260;
                this.redrawIfReady();
                this.onCameraChange?.();
                return;
            }

            if (this.pointers.size === 1 && this.primaryId === e.pointerId) {
                if (!this.dragging) {
                    const total = Math.hypot(pt.x - this.primaryStart.x, pt.y - this.primaryStart.y);
                    if (total < DRAG_THRESHOLD_PX) return;
                    this.dragging = true;
                    this.clearOpenTip();
                    toggleClass(this.root, "is-dragging", true);
                    try { this.root.setPointerCapture(e.pointerId); } catch {}
                }
                const dx = pt.x - prev.x;
                const dy = pt.y - prev.y;
                this.camera = clampWorldCamera(
                    {
                        x: this.camera.x - dx / this.camera.scale,
                        y: this.camera.y - dy / this.camera.scale,
                        scale: this.camera.scale,
                    },
                    this.cssW,
                    this.cssH
                );
                this.suppressClickUntil = performance.now() + 260;
                this.redrawIfReady();
                this.onCameraChange?.();
            }
        });

        const release = (e: PointerEvent) => {
            if (!this.pointers.has(e.pointerId)) return;
            this.pointers.delete(e.pointerId);
            if (this.root.hasPointerCapture(e.pointerId)) {
                try { this.root.releasePointerCapture(e.pointerId); } catch {}
            }
            if (this.pointers.size === 0) {
                if (!this.dragging && !(e.target instanceof HTMLElement && e.target.closest(".wp-btn"))) {
                    this.clearOpenTip();
                }
                this.dragging = false;
                this.primaryId = null;
                toggleClass(this.root, "is-dragging", false);
            } else if (this.pointers.size === 1) {
                const [id, pt] = [...this.pointers.entries()][0];
                this.primaryId = id;
                this.primaryStart = pt;
            }
        };
        this.root.addEventListener("pointerup", release);
        this.root.addEventListener("pointercancel", release);
        window.addEventListener("pointerup", release);

        this.root.addEventListener("wheel", (e) => {
            if (!this.interactive || this.cssW <= 0 || this.cssH <= 0) return;
            e.preventDefault();
            const pt = localPt(e);
            const delta = Math.max(-240, Math.min(240, e.deltaY));
            const factor = Math.exp(-delta * 0.0014);
            this.camera = zoomCameraAt(this.camera, this.cssW, this.cssH, pt.x, pt.y, factor);
            this.lastWheelAt = performance.now();
            this.redrawIfReady();
            this.onCameraChange?.();
        }, { passive: false });
    }

    /** Once per frame at most: a pointer can move several times in between. */
    private redrawIfReady(): void {
        this.redraw ||= requestAnimationFrame(() => {
            this.redraw = 0;
            if (this.lastData && this.root.isConnected && this.interactive) {
                const opts = this.lastRenderOptions
                    ? { ...this.lastRenderOptions, externalCamera: undefined }
                    : undefined;
                this.render(this.lastData, this.dpr, this.cssW, this.cssH, opts);
            }
        });
    }

    private paintStaticExtras(
        ctx: CanvasRenderingContext2D,
        data: WorldMapRenderData,
        cam: WorldCamera,
        cssW: number,
        cssH: number,
        bw: number,
        bh: number,
        dpr: number,
        cpR: number
    ): void {
        const toSX = (wx: number) => (cssW * 0.5 + (wx - cam.x) * cam.scale) * dpr;
        const toSY = (wy: number) => (cssH * 0.5 + (wy - cam.y) * cam.scale) * dpr;
        const devScale = cam.scale * dpr;

        // 1. Colosseum stage ring, and its gates for those inside: elsewhere green would promise a way there
        const skipCold = data.mode === "travel";
        const focusZone = data.currentZone ? (originOf(data.currentZone) ? data.currentZone : parentZone(data.currentZone) ?? null) : null;
        if (!skipCold || focusZone === "colosseum" || isZoneDrawable("colosseum")) {
            const colMap = zoneOverview("colosseum");
            for (const cp of data.currentZone === "colosseum" ? colMap.checkpoints : []) {
                const { wx, wy } = localToWorld("colosseum", cp.x, cp.y);
                const cx = toSX(wx), cy = toSY(wy);
                if (cx < -30 || cy < -30 || cx > bw + 30 || cy > bh + 30) continue;
                ctx.beginPath();
                ctx.arc(cx, cy, cpR + 2 * dpr, 0, Math.PI * 2);
                ctx.fillStyle = "#181d24";
                ctx.fill();
                ctx.beginPath();
                ctx.arc(cx, cy, cpR + 1.1 * dpr, 0, Math.PI * 2);
                ctx.fillStyle = "#ffffff";
                ctx.fill();
                ctx.beginPath();
                ctx.arc(cx, cy, cpR, 0, Math.PI * 2);
                ctx.fillStyle = CHECKPOINT_COLOR_OPEN;
                ctx.fill();
            }
            for (const dome of colMap.domes) {
                if (dome.kind !== "stage") continue;
                const { wx, wy } = localToWorld("colosseum", dome.x, dome.y);
                const dx = toSX(wx), dy = toSY(wy), r = dome.radius * devScale;
                if (dx + r < -20 || dy + r < -20 || dx - r > bw + 20 || dy - r > bh + 20) continue;
                ctx.save();
                ctx.beginPath();
                ctx.arc(dx, dy, r, 0, Math.PI * 2);
                ctx.strokeStyle = "#ffffff";
                ctx.lineWidth = 2 * dpr;
                ctx.stroke();
                ctx.restore();
            }
        }

        // 2. Portals across all existing regions (inside-only dungeon entrances have dedicated info markers)
        for (const zoneId of WORLD_ZONES) {
            if (skipCold && zoneId !== focusZone && !isZoneDrawable(zoneId)) continue;
            const map = zoneOverview(zoneId);
            for (const { to, x, y } of map.portals) {
                if (parentZone(to)) continue;
                const { wx, wy } = localToWorld(zoneId, x, y);
                const px = toSX(wx), py = toSY(wy);
                if (px < -30 || py < -30 || px > bw + 30 || py > bh + 30) continue;
                for (const [r, color] of [
                    [cpR + 3.2 * dpr, "#181d24"],
                    [cpR + 2.2 * dpr, "#ffffff"],
                    [cpR + 1.0 * dpr, PORTAL_COLOR],
                ] as const) {
                    ctx.beginPath();
                    ctx.arc(px, py, r, 0, Math.PI * 2);
                    ctx.fillStyle = color;
                    ctx.fill();
                }
            }
        }
    }

    private paintStaticBase(
        ctx: CanvasRenderingContext2D,
        data: WorldMapRenderData,
        cam: WorldCamera,
        cssW: number,
        cssH: number,
        bw: number,
        bh: number,
        dpr: number
    ): void {
        drawWorldLandmass(ctx, this.view, cam.x, cam.y, cam.scale, bw, bh, dpr);
        const cpR = Math.max(4.5, Math.min(7, cam.scale * 1100)) * dpr;
        this.paintStaticExtras(ctx, data, cam, cssW, cssH, bw, bh, dpr, cpR);
    }

    /** Resizes canvas to fill the available stage cleanly and draws land + live markers + checkpoint buttons. */
    public render(
        data: WorldMapRenderData,
        dpr: number,
        widthOverride?: number,
        heightOverride?: number,
        options?: WorldMapRenderOptions
    ): void {
        this.lastData = data;
        this.dpr = dpr;
        this.lastRenderOptions = options;
        const largeBlend = options?.largeBlend ?? 1;
        const mediumBlend = options?.mediumBlend ?? 1;
        const animating = Boolean(options?.animating);
        const interactive = options?.interactive ?? true;
        if (this.interactive !== interactive) {
            this.interactive = interactive;
            if (!interactive) {
                this.pointers.clear();
                this.dragging = false;
                this.primaryId = null;
                this.clearOpenTip();
                toggleClass(this.root, "is-dragging", false);
            }
            toggleClass(this.root, "is-interactive", interactive);
        }

        const cssW = Math.max(40, widthOverride ?? this.root.clientWidth);
        const cssH = Math.max(40, heightOverride ?? this.root.clientHeight);
        if (cssW <= 0 || cssH <= 0) return;

        const backingCssW = Math.max(Math.ceil(cssW), Math.round(options?.backingW ?? cssW));
        const backingCssH = Math.max(Math.ceil(cssH), Math.round(options?.backingH ?? cssH));
        const borderPx = options?.borderPx ?? 0;
        const borderRadiusPx = options?.borderRadiusPx ?? 0;
        const borderAlpha = options?.borderAlpha ?? 0.88;
        const canvasOpacity = options?.canvasOpacity ?? 1;
        setStyle(this.canvas, "opacity", canvasOpacity >= 0.995 ? "" : canvasOpacity.toFixed(3));

        this.cssW = cssW;
        this.cssH = cssH;
        if (options?.externalCamera) {
            this.camera = options.externalCamera;
        } else {
            this.camera = clampWorldCamera(this.camera, cssW, cssH);
        }

        const backingBW = Math.max(1, Math.round(backingCssW * dpr));
        const backingBH = Math.max(1, Math.round(backingCssH * dpr));
        const bw = Math.max(1, cssW * dpr);
        const bh = Math.max(1, cssH * dpr);
        const cam = this.camera;
        const now = performance.now();
        const interacting = this.dragging || now - this.lastWheelAt < 140;
        if (animating || interacting) deferWorldMapWarm(160);
        wantWorldMap(mediumBlend > 0.05 || largeBlend > 0.05);

        const currentSurface = data.currentZone && originOf(data.currentZone) ? data.currentZone : null;
        const focusSurface = currentSurface ?? (data.currentZone ? parentZone(data.currentZone) ?? null : null);
        const sheet = data.mode === "start" ? getWorldSheet(this.view) : worldSheetIfReady(this.view, focusSurface);
        // Keep skirt warming alive for early cold-start minimap readiness before the full continent sheet completes.
        const skirt = !sheet && largeBlend < 0.05 && currentSurface ? zoneMinimapSkirtIfReady(currentSurface, this.view) : null;
        let shortcutMask = 0;
        for (let i = 0; i < WORLD_ZONES.length; i++) {
            if (knowsShortcut(WORLD_ZONES[i])) shortcutMask |= 1 << i;
        }
        const stepsSig = data.steps ? `${data.steps.fields ?? 0},${data.steps.wastes ?? 0},${data.steps.ruins ?? 0},${data.steps.citadel ?? 0},${data.steps.stormheights ?? 0},${data.steps.frozensea ?? 0},${data.steps.firstforge ?? 0}` : "";
        const cacheRev = worldCacheVersion();
        const hardKey = `${this.view}:${cam.x.toFixed(1)},${cam.y.toFixed(1)},${cam.scale.toFixed(6)}:${cssW.toFixed(2)}x${cssH.toFixed(2)}:${backingBW}x${backingBH}:${borderPx.toFixed(1)}:${dpr}:${canvasEpoch()}:${cacheRev}:${data.mode}:${data.currentZone ?? ""}:${data.blinded ? 1 : 0}:${data.lockedZone ?? ""}:${stepsSig}:${shortcutMask}:${largeBlend.toFixed(2)}:${mediumBlend.toFixed(2)}:${interactive ? 1 : 0}:${animating ? 1 : 0}:${interacting ? 1 : 0}:${sheet ? 1 : 0}:${skirt ? 1 : 0}:${getLocale()}:${isZhLocaleReady() ? 1 : 0}`;
        const hardChanged = hardKey !== this.lastRenderHardKey;

        const showDomPins = interactive && !animating && largeBlend >= 0.98 && !(data.blinded && data.mode === "travel");
        if (showDomPins) {
            this.ensureCheckpointSlots(data.mode, focusSurface);
            this.syncCheckpoints(data, cssW, cssH, stepsSig, interacting);
            setStyle(this.wpLayer, "opacity", "");
        } else {
            if (!this.wpLayer.hidden) {
                setShown(this.wpLayer, false);
                this.lastCpSig = "";
                this.lastCpMetaSig = "";
                this.lastCpPosSig = "";
            }
            this.hideFlagLayer();
        }

        if (!hardChanged && !interacting && !animating && now - this.lastRenderAt < 40) {
            return;
        }

        const p = data.player;
        const pqx = p ? Math.round(p.x * cam.scale * 4) : -1;
        const pqy = p ? Math.round(p.y * cam.scale * 4) : -1;
        const pqa = p ? Math.round(p.angle * 45) : 0;
        let mateSig = "";
        if (data.localMates?.length) {
            for (let i = 0; i < data.localMates.length; i++) {
                const m = data.localMates[i];
                mateSig += `${m.id}:${Math.round(m.x * cam.scale * 2)},${Math.round(m.y * cam.scale * 2)},${m.beacon?.ready ?? -1};`;
            }
        }
        let awaySig = "";
        if (data.awayMates?.length) {
            for (let i = 0; i < data.awayMates.length; i++) {
                awaySig += `${data.awayMates[i].name}@${data.awayMates[i].zone};`;
            }
        }
        let superSig = "";
        if (data.superMarkers?.size) {
            for (const [k, v] of data.superMarkers) superSig += `${k}:${Math.round(v.x * 0.05)},${Math.round(v.y * 0.05)};`;
        }
        let eyeSig = "";
        if (data.eyeMarkers?.length) {
            for (let i = 0; i < data.eyeMarkers.length; i++) {
                const em = data.eyeMarkers[i];
                eyeSig += `${Math.round(em.x * 0.05)},${Math.round(em.y * 0.05)};`;
            }
        }
        let cpOpenSig = "";
        if (!showDomPins) {
            cpOpenSig = `${data.currentCheckpoint ?? -1}:${data.openByZone[data.currentZone ?? "fields"]?.length ?? 0}`;
        }
        const trackedSig = data.trackedText ? `${data.trackedText.id}:${data.trackedText.zone}:${Math.round(data.trackedText.x)},${Math.round(data.trackedText.y)}` : "";
        let targetSig = "";
        if (data.storyTargets?.length) {
            for (let i = 0; i < data.storyTargets.length; i++) {
                const st = data.storyTargets[i];
                targetSig += `${st.zone}:${st.id ?? ""}:${Math.round(st.x)},${Math.round(st.y)};`;
            }
        }
        const softKey = `${pqx},${pqy},${pqa}|${mateSig}|${awaySig}|${superSig}|${eyeSig}|${cpOpenSig}|${trackedSig}|${targetSig}`;
        if (!hardChanged && !animating && softKey === this.lastRenderSoftKey) {
            this.lastRenderAt = now;
            return;
        }
        this.lastRenderHardKey = hardKey;
        this.lastRenderSoftKey = softKey;
        this.lastRenderAt = now;

        if (this.canvas.width !== backingBW || this.canvas.height !== backingBH) {
            this.canvas.width = backingBW;
            this.canvas.height = backingBH;
        }
        const cssWStr = `${backingCssW}px`;
        const cssHStr = `${backingCssH}px`;
        if (this.canvas.style.width !== cssWStr) this.canvas.style.width = cssWStr;
        if (this.canvas.style.height !== cssHStr) this.canvas.style.height = cssHStr;

        const ctx = this.ctx;
        const radiusDev = borderRadiusPx * dpr;
        const borderDev = borderPx * dpr;

        clipMapViewport(ctx, bw, bh, backingBW, backingBH, radiusDev);

        // Blinded players have their in-game map cleared to dark across all three tiers
        if (data.mode === "travel" && data.blinded) {
            this.hideFlagLayer();
            ctx.fillStyle = "rgba(14, 17, 22, 0.92)";
            ctx.fillRect(0, 0, bw, bh);
            ctx.restore();
            strokeMapBorder(ctx, bw, bh, borderDev, radiusDev, borderAlpha);
            return;
        }

        const visHalfW = (cssW * 0.5) / cam.scale;
        const visHalfH = (cssH * 0.5) / cam.scale;
        const visLeft = cam.x - visHalfW;
        const visRight = cam.x + visHalfW;
        const visTop = cam.y - visHalfH;
        const visBottom = cam.y + visHalfH;
        const devScale = cam.scale * dpr;

        const cornerDotR =
            (mediumBlend < 0.5
                ? Math.max(2.6, Math.min(3.6, Math.min(cssW, cssH) * 0.032))
                : Math.max(2.9, Math.min(4.4, Math.min(cssW, cssH) * 0.02))) * dpr;
        const largeCpR = Math.max(4.5, Math.min(7, cam.scale * 1100)) * dpr;
        const cpR = cornerDotR + (largeCpR - cornerDotR) * largeBlend;

        let usedFastCornerBg = false;
        let drewExtras = false;
        if (largeBlend < 0.05 && !animating && currentSurface) {
            const zRect = zoneWorldRect(currentSurface);
            const edgeMargin = 8 * WORLD_CELL;
            const nearFieldsSpiral =
                currentSurface === "fields" &&
                visRight > zRect.right - 46 * WORLD_CELL &&
                visBottom > zRect.bottom - 34 * WORLD_CELL;
            const strictlyInterior =
                mediumBlend < 0.05 &&
                !nearFieldsSpiral &&
                visLeft >= zRect.left + edgeMargin &&
                visRight <= zRect.right - edgeMargin &&
                visTop >= zRect.top + edgeMargin &&
                visBottom <= zRect.bottom - edgeMargin;

            ctx.imageSmoothingEnabled = true;
            if (strictlyInterior) {
                const atlas = getWorldRegionCanvas(currentSurface, this.view);
                if (!sheet && !skirt) {
                    ctx.fillStyle = this.view === "difficulty" ? DIFFICULTY_WALL_COLOR : safeZoneTheme(currentSurface).mapWall;
                    ctx.fillRect(0, 0, bw, bh);
                }
                const sx = ((visLeft - zRect.left) / zRect.width) * atlas.width;
                const sy = ((visTop - zRect.top) / zRect.height) * atlas.height;
                const sw = ((visRight - visLeft) / zRect.width) * atlas.width;
                const sh = ((visBottom - visTop) / zRect.height) * atlas.height;
                ctx.drawImage(atlas, sx, sy, sw, sh, 0, 0, bw, bh);
                usedFastCornerBg = true;
            } else if (sheet) {
                drawWorldSheet(ctx, sheet, cam.x, cam.y, cam.scale, bw, bh, dpr);
                usedFastCornerBg = true;
            } else if (
                skirt &&
                visLeft >= skirt.left &&
                visRight <= skirt.left + skirt.span &&
                visTop >= skirt.top &&
                visBottom <= skirt.top + skirt.span
            ) {
                const sx = ((visLeft - skirt.left) / skirt.span) * skirt.canvas.width;
                const sy = ((visTop - skirt.top) / skirt.span) * skirt.canvas.height;
                const sw = ((visRight - visLeft) / skirt.span) * skirt.canvas.width;
                const sh = ((visBottom - visTop) / skirt.span) * skirt.canvas.height;
                ctx.fillStyle = "#2d4a66";
                ctx.fillRect(0, 0, bw, bh);
                ctx.drawImage(skirt.canvas, sx, sy, sw, sh, 0, 0, bw, bh);
                usedFastCornerBg = true;
            } else {
                const atlas = getWorldRegionCanvas(currentSurface, this.view);
                const k = cam.scale * dpr;
                ctx.fillStyle = this.view === "difficulty" ? DIFFICULTY_WALL_COLOR : safeZoneTheme(currentSurface).mapWall;
                ctx.fillRect(0, 0, bw, bh);
                ctx.drawImage(atlas, (zRect.left - visLeft) * k, (zRect.top - visTop) * k, zRect.width * k, zRect.height * k);
                usedFastCornerBg = true;
            }
        }

        if (!usedFastCornerBg) {
            const needFullRes =
                !animating &&
                !interacting &&
                largeBlend >= 0.98 &&
                (!sheet || devScale * WORLD_CELL > sheet.pxPerCell * 1.12);
            const canPaintFullRes =
                needFullRes &&
                (data.mode === "start" || areVisibleRegionsReady(this.view, cam.x, cam.y, cam.scale, bw, bh, dpr));

            if (canPaintFullRes) {
                const bgBW = Math.max(1, Math.round(bw));
                const bgBH = Math.max(1, Math.round(bh));
                const bgStaticKey = `${this.view}:${cam.x.toFixed(1)},${cam.y.toFixed(1)},${cam.scale.toFixed(6)}:${bgBW}x${bgBH}:${dpr}:${canvasEpoch()}:${data.currentZone === "colosseum" ? 1 : 0}:${shortcutMask}`;
                if (!this.bgCanvas || this.bgKey !== bgStaticKey) {
                    if (!this.bgCanvas) this.bgCanvas = createTrackedCanvas(bgBW, bgBH);
                    if (this.bgCanvas.width !== bgBW || this.bgCanvas.height !== bgBH) {
                        this.bgCanvas.width = bgBW;
                        this.bgCanvas.height = bgBH;
                    }
                    const bgCtx = this.bgCanvas.getContext("2d")!;
                    this.paintStaticBase(bgCtx, data, cam, cssW, cssH, bgBW, bgBH, dpr);
                    this.bgKey = bgStaticKey;
                }
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.drawImage(this.bgCanvas, 0, 0);
                drewExtras = true;
            } else if (sheet) {
                // Single drawImage blit of the whole-continent sheet (~0.3 ms) for morphs, drag/zoom, and native-res Large.
                drawWorldSheet(ctx, sheet, cam.x, cam.y, cam.scale, bw, bh, dpr);
                this.paintStaticExtras(ctx, data, cam, cssW, cssH, bw, bh, dpr, largeCpR);
                drewExtras = true;
            } else {
                // Cold-start non-blocking path: scale whatever is already cached; idle warming swaps in seamlessly when ready.
                drawWorldCachedFallback(ctx, this.view, focusSurface, cam.x, cam.y, cam.scale, bw, bh, dpr);
                this.paintStaticExtras(ctx, data, cam, cssW, cssH, bw, bh, dpr, largeCpR);
                drewExtras = true;
            }
        }

        const toSX = (wx: number) => (cssW * 0.5 + (wx - cam.x) * cam.scale) * dpr;
        const toSY = (wy: number) => (cssH * 0.5 + (wy - cam.y) * cam.scale) * dpr;
        const wide = isWideWorldView(cam, cssW, cssH);

        // 2b. Canvas checkpoints, dungeon entrances, and (on fast corner bg) portals so pins stay continuous during morph
        if (!showDomPins) {
            const pad = cpR + 6 * dpr;
            const inFrame = (x: number, y: number) => x >= -pad && x <= bw + pad && y >= -pad && y <= bh + pad;
            ctx.save();
            for (const zid of WORLD_COOP_ZONES) {
                const zRect = zoneWorldRect(zid);
                if (zRect.right < visLeft || zRect.left > visRight || zRect.bottom < visTop || zRect.top > visBottom) continue;
                const isHere = zid === data.currentZone;
                if (data.mode === "travel" && zid !== focusSurface && !isZoneDrawable(zid)) continue;
                const openArr = data.openByZone[zid];
                const cps = checkpointsOf(zid);
                for (let i = 0; i < cps.length; i++) {
                    const cp = cps[i];
                    const { wx, wy } = localToWorld(zid, cp.x, cp.y);
                    const cx = toSX(wx), cy = toSY(wy);
                    if (!inFrame(cx, cy)) continue;
                    const isCurrent = isHere && data.currentCheckpoint === i;
                    const isOpen = isCurrent || Boolean(openArr?.includes(i));
                    if (isCurrent) {
                        ctx.beginPath();
                        ctx.arc(cx, cy, cpR + 2.6 * dpr, 0, Math.PI * 2);
                        ctx.fillStyle = "#181d24";
                        ctx.fill();
                        ctx.beginPath();
                        ctx.arc(cx, cy, cpR + 1.6 * dpr, 0, Math.PI * 2);
                        ctx.fillStyle = "#ffffff";
                        ctx.fill();
                        ctx.beginPath();
                        ctx.arc(cx, cy, cpR + 0.6 * dpr, 0, Math.PI * 2);
                        ctx.fillStyle = "#181d24";
                        ctx.fill();
                    } else {
                        ctx.beginPath();
                        ctx.arc(cx, cy, cpR + 1.3 * dpr, 0, Math.PI * 2);
                        ctx.fillStyle = "#181d24";
                        ctx.fill();
                    }
                    ctx.beginPath();
                    ctx.arc(cx, cy, cpR, 0, Math.PI * 2);
                    ctx.fillStyle = isOpen ? CHECKPOINT_COLOR_OPEN : CHECKPOINT_COLOR_LOCKED;
                    ctx.fill();
                }

                if (data.mode === "travel" && zid !== focusSurface && !isZoneDrawable(zid)) continue;
                const overview = zoneOverview(zid);
                for (const portal of overview.portals) {
                    const { wx, wy } = localToWorld(zid, portal.x, portal.y);
                    const px = toSX(wx), py = toSY(wy);
                    if (!inFrame(px, py)) continue;
                    if (parentZone(portal.to)) {
                        const meta = DUNGEON_ENTRANCES.find((d) => d.zone === portal.to);
                        const r = cpR + 0.8 * dpr;
                        ctx.beginPath();
                        ctx.roundRect(px - r, py - r, r * 2, r * 2, 2 * dpr);
                        ctx.fillStyle = meta?.color ?? "#d4aa52";
                        ctx.fill();
                        ctx.lineWidth = 1.5 * dpr;
                        ctx.strokeStyle = "#181d24";
                        ctx.stroke();
                    } else if (!drewExtras) {
                        for (const [r, color] of [
                            [cpR + 1.8 * dpr, "#181d24"],
                            [cpR + 1.0 * dpr, "#ffffff"],
                            [cpR, PORTAL_COLOR],
                        ] as const) {
                            ctx.beginPath();
                            ctx.arc(px, py, r, 0, Math.PI * 2);
                            ctx.fillStyle = color;
                            ctx.fill();
                        }
                    }
                }
            }
            ctx.restore();
        }

        // 2c. Resolve quest & tracked-text flags up front so map labels dodge them without overlap
        const edgeFlagMix = this.resolveFlags(
            data,
            cam,
            cssW,
            cssH,
            bw,
            bh,
            dpr,
            borderPx,
            mediumBlend,
            largeBlend,
            toSX,
            toSY
        );

        // 3. Labels: Large fades in full world/place labels; Medium shows subtle yellow neighbor seam arrows
        const labelRefDim = Math.min(backingCssW, backingCssH);
        const snapLabels = !animating && !interacting;
        if (largeBlend >= 0.35 || (mediumBlend >= 0.35 && currentSurface)) beginMapLabelFrame(animating ? 4 : Infinity);
        const localMateLabels = largeBlend >= 0.4 ? this.layoutLocalMateLabels(ctx, data, bw, bh, dpr, labelRefDim, toSX, toSY) : [];
        if (largeBlend >= 0.35) {
            const labelAlpha = Math.min(1, (largeBlend - 0.35) / 0.5);
            ctx.save();
            ctx.globalAlpha = labelAlpha;
            this.drawLabels(ctx, data, bw, bh, dpr, devScale, cpR, wide, labelRefDim, snapLabels, toSX, toSY, localMateLabels);
            ctx.restore();
        } else if (mediumBlend >= 0.35 && currentSurface) {
            const seamAlpha = Math.min(1, (mediumBlend - 0.35) / 0.4) * Math.min(1, (0.35 - largeBlend) / 0.25);
            const zRect = zoneWorldRect(currentSurface);
            const seamSides = cachedSeamsOf(currentSurface, zRect.width);
            if (seamSides.length > 0 && seamAlpha > 0.02) {
                const fontPx = Math.round(Math.max(11, Math.min(12.5, labelRefDim * 0.052)) * dpr);
                ctx.save();
                ctx.globalAlpha = seamAlpha;
                for (let i = 0; i < seamSides.length; i++) {
                    const side = seamSides[i];
                    const mid = (side.from + side.until) * 0.5;
                    const localX = side.seam.axis === "h" ? mid : side.line;
                    const localY = side.seam.axis === "h" ? side.line : mid;
                    const { wx, wy } = localToWorld(currentSurface, localX, localY);
                    const label = `${seamArrow(side.seam, side.beyond)} ${t(`mode.${side.to}` as MessageKey)}`;
                    const sprite = getMapLabelSprite(label, fontPx, "#ffe869", dpr);
                    if (!sprite) continue;
                    const halfW = (sprite.width - sprite.pad * 2) * 0.5 + 4 * dpr;
                    const halfH = fontPx * 0.65 + 3 * dpr;
                    let lx = toSX(wx);
                    let ly = toSY(wy);
                    if (side.seam.axis === "h") ly += side.beyond * (halfH + 4 * dpr);
                    else lx += side.beyond * (halfW + 4 * dpr);
                    lx = Math.max(halfW, Math.min(bw - halfW, lx));
                    ly = Math.max(halfH, Math.min(bh - halfH, ly));
                    for (let fi = 0; fi < this.flagCount; fi++) {
                        const fl = this.flagScratch[fi];
                        if (fl.bHalf <= 0 || fl.bH <= 0) continue;
                        if (Math.abs(lx - fl.bx) < halfW + fl.bHalf && Math.abs(ly - fl.by) < halfH + fl.bH * 0.5) {
                            const dir = fl.by < bh * 0.5 ? 1 : -1;
                            ly = Math.max(halfH, Math.min(bh - halfH, fl.by + dir * (fl.bH * 0.5 + halfH + 2 * dpr)));
                        }
                    }
                    const dx = lx - sprite.width * 0.5;
                    const dy = ly - sprite.baselineY;
                    ctx.drawImage(sprite.canvas, snapLabels ? Math.round(dx) : dx, snapLabels ? Math.round(dy) : dy);
                }
                ctx.restore();
            }
        }

        // 4. Live match markers (in travel mode, when not blinded, on surface maps only)
        const edgeMargin = 4 * dpr;
        const inStrictFrame = (x: number, y: number) =>
            x >= edgeMargin && x <= bw - edgeMargin && y >= edgeMargin && y <= bh - edgeMargin;
        const showEdgeArrows = largeBlend < 0.6;

        if (data.mode === "travel" && !data.blinded && currentSurface) {
            if (data.superMarkers) {
                for (const { x, y } of data.superMarkers.values()) {
                    const { wx, wy } = localToWorld(currentSurface, x, y);
                    const sx = toSX(wx), sy = toSY(wy);
                    if (inStrictFrame(sx, sy)) {
                        drawSuperMarker(ctx, sx, sy, Math.max(6.5 * dpr, cpR * 1.85));
                    } else if (mediumBlend < 0.5 && largeBlend < 0.5) {
                        drawWorldEdgeArrow(ctx, bw, bh, dpr, Math.atan2(wy - cam.y, wx - cam.x), RARITIES[7].color, borderPx);
                    }
                }
            }

            if (data.eyeMarkers?.length) {
                for (let i = 0; i < data.eyeMarkers.length; i++) {
                    const em = data.eyeMarkers[i];
                    const { wx, wy } = localToWorld(currentSurface, em.x, em.y);
                    const ex = toSX(wx), ey = toSY(wy);
                    if (ex >= -8 && ey >= -8 && ex <= bw + 8 && ey <= bh + 8) {
                        drawEyeMarker(ctx, ex, ey);
                    }
                }
            }

            const mates = data.localMates;
            if (mates && mates.length > 0) {
                const smallMateR = Math.max(3.6, Math.min(5.2, cssW * 0.045)) * dpr;
                const largeMateR = Math.max(5.5, Math.min(7.5, cam.scale * 1200)) * dpr;
                const r = smallMateR + (largeMateR - smallMateR) * largeBlend;
                ctx.save();
                for (const mate of mates) {
                    const { wx, wy } = localToWorld(currentSurface, mate.x, mate.y);
                    const mx = toSX(wx), my = toSY(wy);
                    if (inStrictFrame(mx, my)) {
                        ctx.beginPath();
                        ctx.moveTo(mx, my - r);
                        ctx.lineTo(mx + r, my);
                        ctx.lineTo(mx, my + r);
                        ctx.lineTo(mx - r, my);
                        ctx.closePath();
                        ctx.fillStyle = "#ffe869";
                        ctx.fill();
                        ctx.strokeStyle = "#14181e";
                        ctx.lineWidth = Math.max(1.6, 2 * dpr);
                        ctx.stroke();

                        if (mate.beacon?.ready !== undefined) {
                            const bSize = Math.max(9.5 * dpr, r * 1.55);
                            drawMapBeaconMark(ctx, mx + r * 1.45, my - r * 0.08, bSize, mate.beacon.ready === 0);
                        }
                    } else if (showEdgeArrows) {
                        drawWorldEdgeArrow(ctx, bw, bh, dpr, Math.atan2(wy - cam.y, wx - cam.x), "#ffe869", borderPx);
                    }
                }
                if (localMateLabels.length > 0 && largeBlend >= 0.4) {
                    ctx.globalAlpha = Math.min(1, (largeBlend - 0.4) / 0.45);
                    for (const lbl of localMateLabels) {
                        const sprite = getMapLabelSprite(lbl.name, lbl.font, "#ffe869", dpr);
                        if (!sprite) continue;
                        const dx = lbl.x - sprite.width * 0.5;
                        const dy = lbl.y - sprite.baselineY;
                        ctx.drawImage(sprite.canvas, snapLabels ? Math.round(dx) : dx, snapLabels ? Math.round(dy) : dy);
                    }
                }
                ctx.restore();
            }

            if (data.player) {
                const { wx, wy } = localToWorld(currentSurface, data.player.x, data.player.y);
                const px = toSX(wx), py = toSY(wy);
                if (px >= -24 * dpr && py >= -24 * dpr && px <= bw + 24 * dpr && py <= bh + 24 * dpr) {
                    const cornerUnit =
                        (mediumBlend < 0.5
                            ? Math.max(4.6, Math.min(5.8, Math.min(cssW, cssH) * 0.056))
                            : Math.max(5.4, Math.min(7.2, Math.min(cssW, cssH) * 0.032))) * dpr;
                    const largeUnit = Math.max(7.5, Math.min(10.5, cam.scale * 1800)) * dpr;
                    const unit = cornerUnit + (largeUnit - cornerUnit) * largeBlend;
                    ctx.save();
                    ctx.translate(px, py);
                    ctx.rotate(data.player.angle);
                    ctx.beginPath();
                    ctx.moveTo(unit * 1.15, 0);
                    ctx.lineTo(-unit * 0.78, unit * 0.78);
                    ctx.lineTo(-unit * 0.36, 0);
                    ctx.lineTo(-unit * 0.78, -unit * 0.78);
                    ctx.closePath();
                    ctx.fillStyle = "#ffffff";
                    ctx.strokeStyle = "#11151a";
                    ctx.lineWidth = Math.max(2.2 * dpr, unit * 0.34);
                    ctx.lineJoin = "round";
                    ctx.stroke();
                    ctx.fill();
                    ctx.restore();
                }
            }
        }

        // 5. Quest & tracked-text flags: render in DOM flagLayer above .wp-dot on settled Large, on canvas during morphs/corner
        if (showDomPins) {
            this.syncFlagLayer(dpr);
        } else {
            this.drawCanvasFlags(ctx, bw, bh, dpr, borderPx, edgeFlagMix);
        }

        ctx.restore();
        strokeMapBorder(ctx, bw, bh, borderDev, radiusDev, borderAlpha);
    }

    /** Resolves collision-free label positions for same-zone teammates so close mates never overlap each other or icons. */
    private layoutLocalMateLabels(
        _ctx: CanvasRenderingContext2D,
        data: WorldMapRenderData,
        bw: number,
        bh: number,
        dpr: number,
        labelRefDim: number,
        toSX: (wx: number) => number,
        toSY: (wy: number) => number
    ): { name: string; x: number; y: number; half: number; h: number; font: number }[] {
        if (data.mode !== "travel" || data.blinded || !data.currentZone || !originOf(data.currentZone) || !data.localMates?.length) {
            return [];
        }
        const mateFont = Math.round(Math.max(11, Math.min(12.5, labelRefDim * 0.022)) * dpr);
        const r = Math.max(5.5, Math.min(7.5, this.camera.scale * 1200)) * dpr;
        const lineH = mateFont + 6 * dpr;
        const boxes: { x: number; y: number; half: number; h: number }[] = [];
        for (const mate of data.localMates) {
            const { wx, wy } = localToWorld(data.currentZone, mate.x, mate.y);
            const mx = toSX(wx), my = toSY(wy);
            if (mx < -40 || my < -40 || mx > bw + 40 || my > bh + 40) continue;
            const iconHalf = mate.beacon?.ready !== undefined ? r * 2.2 : r + 2 * dpr;
            boxes.push({ x: mx + (mate.beacon?.ready !== undefined ? r * 0.5 : 0), y: my, half: iconHalf, h: r * 2 + 4 * dpr });
        }
        const out: { name: string; x: number; y: number; half: number; h: number; font: number }[] = [];
        for (const mate of data.localMates) {
            if (!mate.name) continue;
            const { wx, wy } = localToWorld(data.currentZone, mate.x, mate.y);
            const mx = toSX(wx), my = toSY(wy);
            if (mx < -40 || my < -40 || mx > bw + 40 || my > bh + 40) continue;
            const sprite = getMapLabelSprite(mate.name, mateFont, "#ffe869", dpr);
            if (!sprite) continue;
            const half = (sprite.width - sprite.pad * 2) * 0.5 + 7 * dpr;
            const nx = Math.max(half, Math.min(bw - half, mx));
            const above = my - r - 4 * dpr - mateFont * 0.5;
            const below = my + r + 4 * dpr + mateFont * 0.5;
            const candidates = [above, below, above - lineH, below + lineH, above - 2 * lineH, below + 2 * lineH];
            const minY = mateFont * 0.5 + 4 * dpr;
            const maxY = bh - mateFont * 0.5 - 4 * dpr;
            const fits = (cy: number) =>
                cy >= minY &&
                cy <= maxY &&
                boxes.every((b) => Math.abs(b.x - nx) >= b.half + half - 2 * dpr || Math.abs(b.y - cy) >= (b.h + lineH) * 0.5);
            const ny = candidates.find(fits) ?? Math.max(minY, Math.min(maxY, above));
            boxes.push({ x: nx, y: ny, half, h: lineH });
            out.push({ name: mate.name, x: nx, y: ny, half, h: lineH + 2 * dpr, font: mateFont });
        }
        return out;
    }

    private drawLabels(
        ctx: CanvasRenderingContext2D,
        data: WorldMapRenderData,
        bw: number,
        bh: number,
        dpr: number,
        devScale: number,
        cpR: number,
        wide: boolean,
        labelRefDim: number,
        snapLabels: boolean,
        toSX: (wx: number) => number,
        toSY: (wy: number) => number,
        localMateLabels: readonly { x: number; y: number; half: number; h: number }[]
    ): void {
        // Reserve collision-resolved local squad mate label boxes & quest/tracked flag boxes before drawing labels
        const placed: { x: number; y: number; half: number; h: number }[] = localMateLabels.map((m) => ({
            x: m.x,
            y: m.y,
            half: m.half + 2 * dpr,
            h: m.h,
        }));
        for (let i = 0; i < this.flagCount; i++) {
            const f = this.flagScratch[i];
            if (f.bHalf > 0 && f.bH > 0) {
                placed.push({ x: f.bx, y: f.by, half: f.bHalf, h: f.bH });
            }
        }
        const drawOutlined = (text: string, sx: number, sy: number, fontPx: number, fill = "#ffffff", clamp = false): { x: number; y: number } | null => {
            if (!text) return null;
            if (!clamp && (sx + 180 * dpr < 0 || sx - 180 * dpr > bw || sy + 40 * dpr < 0 || sy - 40 * dpr > bh)) return null;
            const sprite = getMapLabelSprite(text, fontPx, fill, dpr);
            if (!sprite) return null;
            const halfW = (sprite.width - sprite.pad * 2) * 0.5 + 6 * dpr;
            const halfH = fontPx * 0.65 + 3 * dpr;
            if (!clamp && (sx + halfW < 0 || sx - halfW > bw || sy + halfH < 0 || sy - halfH > bh)) return null;
            const lx = clamp ? Math.max(halfW, Math.min(bw - halfW, sx)) : sx;
            const center = clamp ? Math.max(halfH, Math.min(bh - halfH, sy)) : sy;
            const line = fontPx + Math.max(3 * dpr, fontPx * 0.28) + 2 * dpr;
            const maxShift = Math.max(line * 1.65, 5000 * devScale);
            const ly = [center, center + line, center - line, center + line * 1.35, center - line * 1.35, center + line * 1.6, center - line * 1.6, center - 2 * line, center + 2 * line].find(
                (y) => Math.abs(y - center) <= maxShift && y >= halfH && y <= bh - halfH && placed.every((o) => Math.abs(o.x - lx) >= o.half + halfW - 4 * dpr || Math.abs(o.y - y) >= (o.h + line) * 0.5)
            );
            if (ly === undefined) return null;
            placed.push({ x: lx, y: ly, half: halfW - 4 * dpr, h: line });
            const dx = lx - sprite.width * 0.5;
            const dy = ly - sprite.baselineY;
            ctx.drawImage(sprite.canvas, snapLabels ? Math.round(dx) : dx, snapLabels ? Math.round(dy) : dy);
            return { x: lx, y: ly };
        };

        // Group away squad mates by surface region (dungeon mates group under their parent with dungeon label)
        const awayByZone = new Map<ZoneId, string[]>();
        if (data.mode === "travel" && !data.blinded && data.awayMates) {
            for (const mate of data.awayMates) {
                const parent = parentZone(mate.zone);
                const hostZone = parent ?? mate.zone;
                const baseName = mate.name || t("hud.unnamed");
                const label = parent ? `${baseName} (${t(`mode.${mate.zone}` as MessageKey)})` : baseName;
                const list = awayByZone.get(hostZone);
                if (list) list.push(label);
                else awayByZone.set(hostZone, [label]);
            }
        }

        const drawAwayPills = (zoneId: ZoneId, anchorX: number, topY: number) => {
            const names = awayByZone.get(zoneId);
            if (!names || names.length === 0) return;
            const fontPx = Math.max(11, Math.min(12, Math.min(this.cssW, this.cssH) * 0.022)) * dpr;
            const padX = 7 * dpr;
            const pillH = fontPx + 7 * dpr;
            const r = 4 * dpr;
            const diamond = 4.2 * dpr;
            ctx.save();
            ctx.font = `700 ${fontPx}px ${FONT_FAMILY}`;
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            let cy = topY + pillH * 0.5;
            for (const name of names) {
                const textW = ctx.measureText(name).width;
                const w = padX * 2 + diamond * 2 + 5 * dpr + textW;
                const x = Math.max(4 * dpr, Math.min(bw - w - 4 * dpr, anchorX - w * 0.5));
                const y = cy - pillH * 0.5;
                if (y + pillH >= 0 && y <= bh) {
                    placed.push({ x: x + w * 0.5, y: cy, half: w * 0.5 + 4 * dpr, h: pillH + 4 * dpr });
                    ctx.beginPath();
                    ctx.roundRect(x, y, w, pillH, r);
                    ctx.fillStyle = "#262d36";
                    ctx.fill();
                    ctx.strokeStyle = "#161a20";
                    ctx.lineWidth = 2 * dpr;
                    ctx.stroke();

                    const dx = x + padX + diamond;
                    ctx.beginPath();
                    ctx.moveTo(dx, cy - diamond);
                    ctx.lineTo(dx + diamond, cy);
                    ctx.lineTo(dx, cy + diamond);
                    ctx.lineTo(dx - diamond, cy);
                    ctx.closePath();
                    ctx.fillStyle = "#ffe869";
                    ctx.fill();
                    ctx.strokeStyle = "#14181e";
                    ctx.lineWidth = 1.4 * dpr;
                    ctx.stroke();

                    ctx.fillStyle = "#ffe869";
                    ctx.fillText(name, dx + diamond + 5 * dpr, cy + 0.5 * dpr);
                }
                cy += pillH + 3.5 * dpr;
            }
            ctx.restore();
        };

        ctx.save();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        const skipColdZones = data.mode === "travel";
        const focusZone = data.currentZone ? (originOf(data.currentZone) ? data.currentZone : parentZone(data.currentZone) ?? null) : null;
        const zoneAnchorSafe = (zoneId: ZoneId) => {
            if (skipColdZones && zoneId !== focusZone && !isZoneDrawable(zoneId)) {
                const r = zoneWorldRect(zoneId);
                return { wx: r.cx, wy: r.cy };
            }
            return zoneLandAnchor(zoneId);
        };

        if (wide) {
            const regionFont = Math.round(Math.max(13, Math.min(16, labelRefDim * 0.028)) * dpr);
            const subFont = Math.round(Math.max(11, regionFont * 0.72));
            for (const zoneId of WORLD_ZONES) {
                const anchor = zoneAnchorSafe(zoneId);
                const sx = toSX(anchor.wx);
                const sy = toSY(anchor.wy);
                const closed = !zoneOpen(zoneId, data.steps);
                const locked = closed || data.mode === "start" && Boolean(data.lockedZone && !isSoloZone(zoneId) && data.lockedZone !== zoneId);
                const titleFill = locked ? "#aeb7c2" : "#ffffff";
                const pos = drawOutlined(t(`mode.${zoneId}` as MessageKey), sx, sy, regionFont, titleFill);
                if (!pos) continue;
                let nextY = pos.y + regionFont * 0.75;
                if (closed || isSoloZone(zoneId)) {
                    const subPos = drawOutlined(t(closed ? "book.loreLocked" : "map.solo"), pos.x, nextY + subFont * 0.45, subFont, closed ? titleFill : "#ffe869");
                    if (subPos) nextY = subPos.y + subFont * 0.7;
                }
                drawAwayPills(zoneId, pos.x, nextY + 2 * dpr);
            }
            const spiralUnlocked = isSpiralUnlocked(data.steps);
            const spPos = drawOutlined(
                st("spiral.name"),
                toSX(SPIRAL_MAP.islandCenter.wx),
                toSY(SPIRAL_MAP.islandCenter.wy + SPIRAL_MAP.islandRadiusUnits) + Math.max(12 * dpr, 1500 * devScale),
                regionFont * 0.88,
                spiralUnlocked ? "#dceeff" : "#aeb7c2"
            );
            if (spPos && !spiralUnlocked) {
                drawOutlined(st("spiral.lockedShort"), spPos.x, spPos.y + regionFont * 0.72, subFont, "#aeb7c2");
            }
        } else {
            const placeFont = Math.round(Math.max(11, Math.min(14, labelRefDim * 0.025)) * dpr);
            const smallFont = Math.round(Math.max(11, Math.min(12.5 * dpr, placeFont * 0.88)));

            // Draw away-mate pills first so nearby place names neatly dodge them
            for (const zoneId of WORLD_ZONES) {
                if (!awayByZone.has(zoneId)) continue;
                const anchor = zoneAnchorSafe(zoneId);
                const ax = toSX(anchor.wx), ay = toSY(anchor.wy);
                if (ax > -80 && ax < bw + 80 && ay > -60 && ay < bh + 60) {
                    const hdr = drawOutlined(t(`mode.${zoneId}` as MessageKey), ax, ay - 14 * dpr, smallFont * 1.05, "#e8eff7");
                    drawAwayPills(zoneId, hdr ? hdr.x : ax, (hdr ? hdr.y : ay - 14 * dpr) + smallFont * 0.8);
                }
            }

            // Named places inside visible regions (skip uncached distant zones on cold start so morph never stalls)
            for (const zoneId of WORLD_ZONES) {
                const warm = !skipColdZones || zoneId === focusZone || isZoneDrawable(zoneId);
                if (!zoneOpen(zoneId, data.steps)) {
                    const anchor = zoneAnchorSafe(zoneId);
                    drawOutlined(`${t(`mode.${zoneId}` as MessageKey)} · ${t("book.loreLocked")}`, toSX(anchor.wx), toSY(anchor.wy), placeFont, "#aeb7c2");
                }
                if (warm) {
                    const places = worldZonePlaceLabels(zoneId);
                    for (const place of places) {
                        const { wx, wy } = localToWorld(zoneId, place.x, place.y);
                        drawOutlined(localizeText(place.name), toSX(wx), toSY(wy), placeFont);
                    }
                }
                // Show solo region's own name + Solo sub-label when visible
                if (isSoloZone(zoneId)) {
                    const anchor = zoneAnchorSafe(zoneId);
                    const pos = drawOutlined(t(`mode.${zoneId}` as MessageKey), toSX(anchor.wx), toSY(anchor.wy) - 6 * dpr, placeFont * 1.08);
                    if (pos) drawOutlined(t("map.solo"), pos.x, pos.y + placeFont * 0.95, smallFont, "#ffe869");
                }
                // Portal destination labels (inside-only dungeons get dedicated entrance labels below)
                if (warm) {
                    for (const { to, x, y } of zoneOverview(zoneId).portals) {
                        if (parentZone(to)) continue;
                        const { wx, wy } = localToWorld(zoneId, x, y);
                        drawOutlined(`→ ${t(`mode.${to}` as MessageKey)}`, toSX(wx), toSY(wy) - (cpR * 2 + smallFont * 0.65), smallFont);
                    }
                }
            }

            // Dungeon entrance labels on Fields & Wastes
            for (const slot of this.dungeonSlots) {
                const ex = toSX(slot.wx);
                const ey = toSY(slot.wy) + (cpR * 2.2 + smallFont * 0.72);
                drawOutlined(t(slot.meta.nameKey), ex, ey, smallFont, "#ffe8a8");
            }

            // Border road neighbour names on each side of the seams
            const spiralUnlocked = isSpiralUnlocked(data.steps);
            drawOutlined(
                st("spiral.dock"),
                toSX(SPIRAL_MAP.dockHead.wx - 800),
                toSY(SPIRAL_MAP.dockHead.wy) + Math.max(18 * dpr, 2300 * devScale),
                smallFont,
                spiralUnlocked ? "#dceeff" : "#aeb7c2"
            );
            const spIslandPos = drawOutlined(
                st("spiral.name"),
                toSX(SPIRAL_MAP.islandCenter.wx),
                toSY(SPIRAL_MAP.islandCenter.wy + SPIRAL_MAP.islandRadiusUnits) + Math.max(12 * dpr, 1400 * devScale),
                placeFont * 0.96,
                spiralUnlocked ? "#dceeff" : "#aeb7c2"
            );
            if (spIslandPos && !spiralUnlocked) {
                drawOutlined(st("spiral.lockedShort"), spIslandPos.x, spIslandPos.y + placeFont * 0.85, smallFont, "#aeb7c2");
            }
            for (const seam of SEAMS) {
                const mid = (seam.from + seam.to + 1) * 0.5 * WORLD_CELL;
                const line = seam.line * WORLD_CELL;
                const [first, second] = seam.between;
                if (seam.axis === "h") {
                    const offY = Math.max(24 * dpr, 3200 * devScale);
                    const sx = toSX(mid), sy = toSY(line);
                    drawOutlined(`${seamArrow(seam, 1)} ${t(`mode.${second}` as MessageKey)}`, sx, sy - offY, smallFont, "#ffe869");
                    const closed = !zoneOpen(first, data.steps);
                    const label = `${seamArrow(seam, -1)} ${t(`mode.${first}` as MessageKey)}`;
                    drawOutlined(closed ? `${label} · ${t("book.loreLocked")}` : label, sx, sy + offY, smallFont, closed ? "#aeb7c2" : "#ffe869");
                } else {
                    const offX = Math.max(40 * dpr, 4000 * devScale);
                    const sx = toSX(line), sy = toSY(mid);
                    drawOutlined(`${seamArrow(seam, 1)} ${t(`mode.${second}` as MessageKey)}`, sx - offX, sy - 9 * dpr, smallFont, "#ffe869");
                    drawOutlined(`${seamArrow(seam, -1)} ${t(`mode.${first}` as MessageKey)}`, sx + offX, sy + 9 * dpr, smallFont, "#ffe869");
                }
            }
        }

        ctx.restore();
    }

    private syncCheckpoints(data: WorldMapRenderData, cssW: number, cssH: number, stepsSig: string, interacting: boolean): void {
        let openSig = "";
        for (const id of WORLD_COOP_ZONES) {
            const arr = data.openByZone[id];
            if (arr?.length) openSig += `${id}:${arr.join(",")};`;
        }
        const cam = this.camera;
        const metaSig = `${data.mode}|${data.currentZone ?? ""}|${data.currentCheckpoint ?? -1}|${data.atCheckpoint ? 1 : 0}|${data.busy ? 1 : 0}|${data.unitLevel ?? 1}|${data.lockedZone ?? ""}|${stepsSig}|${openSig}|${getLocale()}`;
        const posSig = `${cam.x.toFixed(1)},${cam.y.toFixed(1)},${cam.scale.toFixed(6)}:${cssW.toFixed(1)}x${cssH.toFixed(1)}:${interacting ? 1 : 0}`;
        const metaChanged = metaSig !== this.lastCpMetaSig;
        const posChanged = posSig !== this.lastCpPosSig;
        if (!metaChanged && !posChanged) return;
        this.lastCpMetaSig = metaSig;
        this.lastCpPosSig = posSig;
        this.lastCpSig = `${metaSig}|${posSig}`;

        const dotPx = Math.max(10, Math.min(14, Math.round(cam.scale * 2200)));
        setStyle(this.wpLayer, "--wp-d", `${dotPx}px`);
        setShown(this.wpLayer, true);

        const unitLevel = data.unitLevel ?? 1;
        for (const slot of this.slots) {
            if (posChanged) {
                const { sx, sy } = worldToScreen(cam, cssW, cssH, slot.wx, slot.wy);
                const inView = sx >= -20 && sx <= cssW + 20 && sy >= -20 && sy <= cssH + 20;
                slot.visible = inView;
                toggleClass(slot.btn, "is-offscreen", !inView);
                if (inView) {
                    slot.sx = sx;
                    slot.sy = sy;
                    setStyle(slot.btn, "transform", `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`);
                    if (!interacting) {
                        toggleClass(slot.btn, "tip-below", sy < 62);
                        toggleClass(slot.btn, "tip-right", sx < cssW * 0.25);
                        toggleClass(slot.btn, "tip-left", sx > cssW * 0.75);
                    }
                }
            }
            if (!metaChanged) continue;

            const isCurrentZone = slot.zoneId === data.currentZone;
            const closed = !(isCurrentZone && data.mode === "travel") && !zoneOpen(slot.zoneId, data.steps);
            const open = closed ? [] : data.openByZone[slot.zoneId];
            const name = checkpointName(slot.zoneId, slot.index);
            let sub = "";

            if (data.mode === "travel") {
                const status = checkpointStatus(
                    slot.index,
                    {
                        checkpoint: isCurrentZone ? (data.currentCheckpoint ?? -1) : -1,
                        atCheckpoint: isCurrentZone ? Boolean(data.atCheckpoint) : false,
                        open: open ?? [],
                        busy: data.busy ? true : undefined,
                    },
                    false,
                    "travel"
                );
                slot.clickable = status.clickable;
                toggleClass(slot.btn, "is-open", status.state === "open");
                toggleClass(slot.btn, "is-current", status.state === "current");
                toggleClass(slot.btn, "is-locked", status.state === "locked");
                toggleClass(slot.btn, "is-here", status.here);
                toggleClass(slot.btn, "is-busy", status.busy);
                toggleClass(slot.btn, "is-underlevel", false);
                toggleClass(slot.btn, "is-zone-locked", closed);
                toggleClass(slot.btn, "is-clickable", status.clickable);
                setShown(slot.lvEl, false);
                sub =
                    status.state === "locked"
                        ? t("map.checkpointLocked")
                        : status.here
                          ? t("map.here")
                          : status.busy
                            ? t("pit.inCombat")
                            : t("map.travel");
            } else {
                const isOpen = open?.includes(slot.index) ?? false;
                const reqLevel = requiredCheckpointLevel(slot.zoneId, slot.index);
                const underLevel = unitLevel < reqLevel;
                const zoneLocked = closed || Boolean(data.lockedZone && data.lockedZone !== slot.zoneId);
                const selected = isCurrentZone && slot.index === (data.currentCheckpoint ?? 0) && isOpen && !underLevel;
                slot.clickable = isOpen && !underLevel && !zoneLocked;

                toggleClass(slot.btn, "is-open", isOpen && !selected && !underLevel && !zoneLocked);
                toggleClass(slot.btn, "is-current", selected);
                toggleClass(slot.btn, "is-locked", !isOpen);
                toggleClass(slot.btn, "is-here", false);
                toggleClass(slot.btn, "is-busy", false);
                toggleClass(slot.btn, "is-underlevel", isOpen && underLevel && !zoneLocked);
                toggleClass(slot.btn, "is-zone-locked", zoneLocked);
                toggleClass(slot.btn, "is-clickable", slot.clickable);

                const showLv = isOpen && underLevel && !zoneLocked;
                setShown(slot.lvEl, showLv);
                if (showLv) setText(slot.lvEl, t("map.levelShort", { level: reqLevel }));

                if (zoneLocked) sub = t("map.leaderZoneOnly");
                else if (!open?.length) sub = t("map.visitFirst");
                else if (!isOpen) sub = underLevel ? t("map.lockedLevel", { level: reqLevel }) : t("map.checkpointLocked");
                else if (underLevel) sub = t("map.levelReq", { level: reqLevel });
                else sub = t(selected ? "map.startSelected" : "map.startPick");
            }

            if (closed) sub = t("map.firstForgeRequirement");
            const fullName = `${t(`mode.${slot.zoneId}` as MessageKey)} · ${name}`;
            setText(slot.nameEl, fullName);
            setText(slot.subEl, sub);
            slot.btn.setAttribute("aria-label", `${fullName} · ${sub}`);
            slot.btn.setAttribute("aria-disabled", String(!slot.clickable));
        }

        // Sync interactive Fields Dock & Spiral Island buttons
        const spiralUnlocked = metaChanged ? isSpiralUnlocked(data.steps) : false;
        const chapterDone = metaChanged ? spiralChapterProgress(data.steps) : 0;
        const inFields = data.mode === "travel" && data.currentZone === "fields";
        const canOpenDock = inFields && Boolean(this.onSpiralDock);
        for (const sSlot of this.spiralSlots) {
            if (posChanged) {
                const { sx, sy } = worldToScreen(cam, cssW, cssH, sSlot.wx, sSlot.wy);
                const inView = sx >= -26 && sx <= cssW + 26 && sy >= -26 && sy <= cssH + 26;
                sSlot.visible = inView;
                toggleClass(sSlot.btn, "is-offscreen", !inView);
                if (inView) {
                    sSlot.sx = sx;
                    sSlot.sy = sy;
                    setStyle(sSlot.btn, "transform", `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`);
                    if (!interacting) {
                        toggleClass(sSlot.btn, "tip-below", sy < 68);
                        toggleClass(sSlot.btn, "tip-right", sx < cssW * 0.25);
                        toggleClass(sSlot.btn, "tip-left", sx > cssW * 0.72);
                    }
                }
            }
            if (!metaChanged) continue;

            sSlot.clickable = canOpenDock;
            const busy = inFields && spiralUnlocked && Boolean(data.busy);
            const away = data.mode === "travel" && !inFields;
            toggleClass(sSlot.btn, "is-clickable", sSlot.clickable);
            toggleClass(sSlot.btn, "is-locked", !spiralUnlocked);
            toggleClass(sSlot.btn, "is-busy", busy);
            toggleClass(sSlot.btn, "is-away", away || data.mode === "start");

            const title = sSlot.kind === "dock"
                ? `${st("spiral.dock")} · ${st("spiral.name")}`
                : `${st("spiral.name")} · ${st("spiral.islandSub")}`;
            let sub: string;
            if (data.mode === "start") {
                sub = spiralUnlocked ? st("spiral.mapStartHint") : st("spiral.mapLocked", { done: chapterDone });
            } else if (!inFields) {
                sub = spiralUnlocked ? st("spiral.mapNeedFields") : st("spiral.mapNeedFieldsLocked");
            } else if (!spiralUnlocked) {
                sub = st("spiral.mapLocked", { done: chapterDone });
            } else if (busy) {
                sub = st("spiral.mapCombat");
            } else {
                sub = st("spiral.mapClick");
            }
            setText(sSlot.nameEl, title);
            setText(sSlot.subEl, sub);
            sSlot.btn.setAttribute("aria-label", `${title} · ${sub}`);
            sSlot.btn.setAttribute("aria-disabled", String(!sSlot.clickable));
        }

        // Sync interactive non-teleporting dungeon entrance markers on Fields & Wastes
        for (const dSlot of this.dungeonSlots) {
            if (posChanged) {
                const { sx, sy } = worldToScreen(cam, cssW, cssH, dSlot.wx, dSlot.wy);
                const inView = sx >= -26 && sx <= cssW + 26 && sy >= -26 && sy <= cssH + 26;
                dSlot.visible = inView;
                toggleClass(dSlot.btn, "is-offscreen", !inView);
                if (inView) {
                    dSlot.sx = sx;
                    dSlot.sy = sy;
                    setStyle(dSlot.btn, "transform", `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`);
                    if (!interacting) {
                        toggleClass(dSlot.btn, "tip-below", sy < 72);
                        toggleClass(dSlot.btn, "tip-right", sx < cssW * 0.28);
                        toggleClass(dSlot.btn, "tip-left", sx > cssW * 0.72);
                    }
                }
            }
            if (!metaChanged) continue;

            const insideHere = data.mode === "travel" && data.currentZone === dSlot.meta.zone;
            toggleClass(dSlot.btn, "is-inside-here", insideHere);

            const title = t(dSlot.meta.nameKey);
            const desc = t(dSlot.meta.descKey);
            const sub = insideHere ? `${t("map.insideHere")} · ${desc}` : desc;
            setText(dSlot.nameEl, title);
            setText(dSlot.subEl, sub);
            dSlot.btn.setAttribute("aria-label", `${title} · ${sub}`);
            dSlot.btn.setAttribute("aria-disabled", "false");
        }
    }
}

function drawWorldEdgeArrow(
    ctx: CanvasRenderingContext2D,
    bw: number,
    bh: number,
    dpr: number,
    angle: number,
    color: string,
    borderPx = 0
): void {
    const size = Math.max(5.5, Math.min(7.5, Math.min(bw, bh) / dpr * 0.068)) * dpr;
    const pad = Math.max(size + 2.5 * dpr, (borderPx + 2) * dpr + size * 0.85);
    const rx = Math.max(1, bw * 0.5 - pad);
    const ry = Math.max(1, bh * 0.5 - pad);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const tx = Math.abs(cos) > 1e-6 ? rx / Math.abs(cos) : Infinity;
    const ty = Math.abs(sin) > 1e-6 ? ry / Math.abs(sin) : Infinity;
    const dist = Math.min(tx, ty);
    const ax = bw * 0.5 + cos * dist;
    const ay = bh * 0.5 + sin * dist;

    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(size * 0.95, 0);
    ctx.lineTo(-size * 0.72, -size * 0.74);
    ctx.lineTo(-size * 0.36, 0);
    ctx.lineTo(-size * 0.72, size * 0.74);
    ctx.closePath();
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.6 * dpr;
    ctx.strokeStyle = "#161b22";
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
}
