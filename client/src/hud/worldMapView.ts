import { RARITIES, type Rarity } from "../../../shared/src";
import { parentZone } from "../../../shared/src/catalog/expedition";
import type { SquadUpdate } from "../../../shared/src/expedition";
import { BIOMES, type ZoneId } from "../../../shared/src/layeredMap";
import { originOf, SEAMS } from "../../../shared/src/world";
import { zoneOpen, type StorySteps } from "../../../shared/src/story";
import { checkpointsOf, layoutOf, usualRarity, zoneOverview } from "../../../shared/src/zoneMap";
import { localizeText, t, type MessageKey } from "../i18n";
import { st } from "../i18n/spiral";
import { drawMapBeaconMark } from "../render/beacon";
import { watchDomCanvas } from "../render/canvasGuard";
import { DIFFICULTY_WATER_COLOR, mapWaters } from "../render/layeredGround";
import { PORTAL_COLOR } from "../render/portals";
import { SPIRAL_MAP, isSpiralUnlocked, spiralChapterProgress } from "../render/spiralMap";
import { STORY_TARGET_COLOR, TRACKED_TEXT_COLOR, drawStoryTargetMarker } from "../render/storyObjects";
import { CANVAS_FONT } from "../render/textCache";
import { drawWorldLandmass, type WorldMapViewMode } from "../render/worldMap";
import { seamArrow } from "../render/seamWeather";
import { drawSuperMarker, type ZonePlaceLabel } from "../render/zoneTheme";
import { el, noFocus, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { isSoloZone } from "./colosseum";
import {
    DUNGEON_ENTRANCES,
    safeBiomeMapColor,
    safeZoneTheme,
    type DungeonEntranceMeta,
} from "./dungeonMap";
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
    readonly storyTargets?: readonly { readonly id?: string; readonly x: number; readonly y: number }[];
    readonly trackedText?: { readonly id: string; readonly zone: ZoneId; readonly x: number; readonly y: number } | null;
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

const SPIRAL_DOCK_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v13M8.5 8.5h7M6 13.5c0 3.6 2.7 6 6 6s6-2.4 6-6"/><circle cx="12" cy="4.5" r="2" fill="#fff"/></svg>';
const ANTHILL_ENTRY_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#fff" d="M3 19c1.6-6.2 4.4-11 9-11s7.4 4.8 9 11h-5.5v-4.2a3.5 3.5 0 0 0-7 0V19H3Z"/><circle cx="12" cy="5.5" r="2" fill="#fff"/></svg>';
const PYRAMID_ENTRY_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#fff" d="M12 3.5 21 19.5h-6.4v-4.6a2.6 2.6 0 0 0-5.2 0v4.6H3L12 3.5Z"/></svg>';

const zoneCenterCache = new Map<ZoneId, { readonly wx: number; readonly wy: number }>();
const zoneRaritiesCache = new Map<ZoneId, readonly Rarity[]>();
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

function raritiesInZones(zones: readonly ZoneId[]): readonly Rarity[] {
    if (zones.length === 1) {
        const cached = zoneRaritiesCache.get(zones[0]);
        if (cached) return cached;
    }
    const seen = new Set<number>();
    for (const zoneId of zones) {
        for (const cell of zoneOverview(zoneId).cells) seen.add(usualRarity(cell));
    }
    const list = [...seen].sort((a, b) => a - b) as Rarity[];
    if (zones.length === 1) zoneRaritiesCache.set(zones[0], list);
    return list;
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
    private readonly slots: CheckpointSlot[] = [];
    private readonly spiralSlots: SpiralMarkerSlot[] = [];
    private readonly dungeonSlots: DungeonEntranceSlot[] = [];

    private camera: WorldCamera = fitWorldCamera(600, 600);
    private view: WorldMapViewMode = "biome";
    private cssW = 0;
    private cssH = 0;
    private dpr = 1;
    private lastData: WorldMapRenderData | null = null;
    private activeTipBtn: HTMLButtonElement | null = null;
    private hoveredBtn: HTMLButtonElement | null = null;

    // Pointer interaction state (mouse drag + 1-finger pan + 2-finger pinch/pan)
    private readonly pointers = new Map<number, { x: number; y: number }>();
    private primaryId: number | null = null;
    private primaryStart = { x: 0, y: 0 };
    private dragging = false;
    private suppressClickUntil = 0;
    private redraw = 0;
    private pinchDist = 0;
    private pinchMid = { x: 0, y: 0 };

    public constructor(
        private readonly onPick: (zone: ZoneId, checkpoint: number) => void,
        private readonly onCameraChange?: () => void,
        private readonly onSpiralDock?: () => void
    ) {
        this.canvas = el("canvas", "zm-canvas wm-canvas", { "aria-hidden": "true" });
        this.ctx = this.canvas.getContext("2d")!;
        this.root = el("div", "zm-frame wm-frame", {}, [this.canvas, this.wpLayer]);
        watchDomCanvas(this.canvas, () => {
            if (this.lastData) this.render(this.lastData, this.dpr);
        });

        this.bindPointerEvents();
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

    private buildCheckpointSlots(): void {
        const nodes: HTMLElement[] = [];
        for (const zoneId of WORLD_COOP_ZONES) {
            for (const [i, cp] of checkpointsOf(zoneId).entries()) {
                const { wx, wy } = localToWorld(zoneId, cp.x, cp.y);
                const dot = el("span", "wp-dot", { "aria-hidden": "true" });
                const lvEl = el("span", "wp-lv ol-thin", { hidden: true, "aria-hidden": "true" });
                const nameEl = el("span", "wp-tip-name");
                const subEl = el("span", "wp-tip-sub");
                const tip = el("span", "wp-tip ol-thin", { "aria-hidden": "true" }, [nameEl, subEl]);
                const btn = el("button", "wp-btn", {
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
            const btn = el("button", `wp-btn sp-map-btn sp-${def.kind}-btn`, {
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

        // Interactive non-teleporting dungeon entrance markers on Fields (Ant Nest) and Wastes (Pyramid)
        for (const meta of DUNGEON_ENTRANCES) {
            const pos = entranceWorldPos(meta.zone);
            if (!pos) continue;
            const dot = el("span", `dg-entry-dot is-${meta.zone}`, { "aria-hidden": "true" });
            dot.innerHTML = meta.zone === "pyramid" ? PYRAMID_ENTRY_SVG : ANTHILL_ENTRY_SVG;
            setStyle(dot, "--dg-c", meta.color);
            setStyle(dot, "--dg-d", meta.border);
            const nameEl = el("span", "wp-tip-name");
            const subEl = el("span", "wp-tip-sub");
            const tip = el("span", "wp-tip dg-entry-tip ol-thin", { "aria-hidden": "true" }, [nameEl, subEl]);
            const btn = el("button", `wp-btn dg-entry-btn is-${meta.zone}`, {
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
        this.wpLayer.replaceChildren(...nodes);
    }

    private bindPointerEvents(): void {
        const localPt = (e: PointerEvent | WheelEvent) => {
            const rect = this.root.getBoundingClientRect();
            return { x: e.clientX - rect.left, y: e.clientY - rect.top };
        };

        this.root.addEventListener("pointerdown", (e) => {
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
            if (this.cssW <= 0 || this.cssH <= 0) return;
            e.preventDefault();
            const pt = localPt(e);
            const delta = Math.max(-240, Math.min(240, e.deltaY));
            const factor = Math.exp(-delta * 0.0014);
            this.camera = zoomCameraAt(this.camera, this.cssW, this.cssH, pt.x, pt.y, factor);
            this.redrawIfReady();
            this.onCameraChange?.();
        }, { passive: false });
    }

    /** Once per frame at most: a pointer can move several times in between. */
    private redrawIfReady(): void {
        this.redraw ||= requestAnimationFrame(() => {
            this.redraw = 0;
            if (this.lastData && this.root.isConnected) this.render(this.lastData, this.dpr, this.cssW, this.cssH);
        });
    }

    /** Resizes canvas to fill the available stage cleanly and draws land + live markers + checkpoint buttons. */
    public render(data: WorldMapRenderData, dpr: number, widthOverride?: number, heightOverride?: number): void {
        this.lastData = data;
        this.dpr = dpr;
        if (!this.slots.length) this.buildCheckpointSlots();

        const cssW = Math.max(120, Math.floor(widthOverride ?? this.root.clientWidth));
        const cssH = Math.max(120, Math.floor(heightOverride ?? this.root.clientHeight));
        if (cssW <= 0 || cssH <= 0) return;
        this.cssW = cssW;
        this.cssH = cssH;
        this.camera = clampWorldCamera(this.camera, cssW, cssH);

        const bw = Math.max(1, Math.round(cssW * dpr));
        const bh = Math.max(1, Math.round(cssH * dpr));
        if (this.canvas.width !== bw || this.canvas.height !== bh) {
            this.canvas.width = bw;
            this.canvas.height = bh;
        }
        const cssWStr = `${cssW}px`;
        const cssHStr = `${cssH}px`;
        if (this.canvas.style.width !== cssWStr) this.canvas.style.width = cssWStr;
        if (this.canvas.style.height !== cssHStr) this.canvas.style.height = cssHStr;

        const ctx = this.ctx;
        const cam = this.camera;
        drawWorldLandmass(ctx, this.view, cam.x, cam.y, cam.scale, bw, bh, dpr);

        const toSX = (wx: number) => (cssW * 0.5 + (wx - cam.x) * cam.scale) * dpr;
        const toSY = (wy: number) => (cssH * 0.5 + (wy - cam.y) * cam.scale) * dpr;
        const devScale = cam.scale * dpr;
        const wide = isWideWorldView(cam, cssW, cssH);
        const cpR = Math.max(4.5, Math.min(7, cam.scale * 1100)) * dpr;

        // 1. Colosseum stage ring, and its gates for those inside: elsewhere green would promise a way there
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
            ctx.save();
            ctx.beginPath();
            ctx.arc(toSX(wx), toSY(wy), dome.radius * devScale, 0, Math.PI * 2);
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 2 * dpr;
            ctx.stroke();
            ctx.restore();
        }

        // 2. Portals across all existing regions (inside-only dungeon entrances have dedicated info markers)
        for (const zoneId of WORLD_ZONES) {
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

        // 3. Labels (wide: region names + Colosseum solo tag; near: place names + portal/border road names)
        const localMateLabels = this.layoutLocalMateLabels(ctx, data, bw, bh, dpr, toSX, toSY);
        this.drawLabels(ctx, data, bw, bh, dpr, devScale, cpR, wide, toSX, toSY, localMateLabels);

        // 4. Live match markers (in travel mode, when not blinded, on surface maps only)
        const currentSurface = data.currentZone && originOf(data.currentZone) ? data.currentZone : null;
        const tracked = !data.blinded ? data.trackedText : null;
        const flagSize = Math.max(8 * dpr, cpR * 1.9);
        if (data.mode === "travel" && !data.blinded && currentSurface) {
            for (const target of data.storyTargets ?? []) {
                if (
                    tracked &&
                    tracked.zone === currentSurface &&
                    (target.id ? target.id === tracked.id : target.x === tracked.x && target.y === tracked.y)
                ) {
                    continue;
                }
                const { wx, wy } = localToWorld(currentSurface, target.x, target.y);
                const tx = toSX(wx), ty = toSY(wy);
                if (tx >= -30 && ty >= -30 && tx <= bw + 30 && ty <= bh + 30) {
                    drawStoryTargetMarker(ctx, tx, ty, flagSize, STORY_TARGET_COLOR);
                }
            }
            if (data.superMarkers) {
                for (const { x, y } of data.superMarkers.values()) {
                    const { wx, wy } = localToWorld(currentSurface, x, y);
                    drawSuperMarker(ctx, toSX(wx), toSY(wy), cpR * 1.9);
                }
            }

            const mates = data.localMates;
            if (mates && mates.length > 0) {
                const r = Math.max(5.5, Math.min(7.5, cam.scale * 1200)) * dpr;
                ctx.save();
                for (const mate of mates) {
                    const { wx, wy } = localToWorld(currentSurface, mate.x, mate.y);
                    const mx = toSX(wx), my = toSY(wy);
                    if (mx < -40 || my < -40 || mx > bw + 40 || my > bh + 40) continue;
                    ctx.beginPath();
                    ctx.moveTo(mx, my - r);
                    ctx.lineTo(mx + r, my);
                    ctx.lineTo(mx, my + r);
                    ctx.lineTo(mx - r, my);
                    ctx.closePath();
                    ctx.fillStyle = "#ffe869";
                    ctx.fill();
                    ctx.strokeStyle = "#14181e";
                    ctx.lineWidth = 2 * dpr;
                    ctx.stroke();

                    if (mate.beacon?.ready !== undefined) {
                        const bSize = Math.max(10 * dpr, r * 1.55);
                        drawMapBeaconMark(ctx, mx + r * 1.45, my - r * 0.08, bSize, mate.beacon.ready === 0);
                    }
                }
                if (localMateLabels.length > 0) {
                    const mateFont = localMateLabels[0].font;
                    ctx.font = `700 ${mateFont}px ${FONT_FAMILY}`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.lineJoin = "round";
                    ctx.lineWidth = Math.max(2.6 * dpr, mateFont * 0.26);
                    ctx.strokeStyle = "#14181e";
                    ctx.fillStyle = "#ffe869";
                    for (const lbl of localMateLabels) {
                        ctx.strokeText(lbl.name, lbl.x, lbl.y);
                        ctx.fillText(lbl.name, lbl.x, lbl.y);
                    }
                }
                ctx.restore();
            }

            if (data.player) {
                const { wx, wy } = localToWorld(currentSurface, data.player.x, data.player.y);
                const px = toSX(wx), py = toSY(wy);
                if (px >= -24 && py >= -24 && px <= bw + 24 && py <= bh + 24) {
                    const unit = Math.max(7.5, Math.min(10.5, cam.scale * 1800)) * dpr;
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
                    ctx.lineWidth = Math.max(2.6 * dpr, unit * 0.34);
                    ctx.lineJoin = "round";
                    ctx.stroke();
                    ctx.fill();
                    ctx.restore();
                }
            }
        }

        // Tracked lore text marker (any surface region, visible in both travel and home start map)
        if (tracked && originOf(tracked.zone)) {
            const { wx, wy } = localToWorld(tracked.zone, tracked.x, tracked.y);
            const tx = toSX(wx), ty = toSY(wy);
            if (tx >= -30 && ty >= -30 && tx <= bw + 30 && ty <= bh + 30) {
                drawStoryTargetMarker(ctx, tx, ty, flagSize, TRACKED_TEXT_COLOR);
            }
        }

        // 5. Sync interactive DOM checkpoint buttons across all co-op regions
        this.syncCheckpoints(data, cssW, cssH);
    }

    /** Resolves collision-free label positions for same-zone teammates so close mates never overlap each other or icons. */
    private layoutLocalMateLabels(
        ctx: CanvasRenderingContext2D,
        data: WorldMapRenderData,
        bw: number,
        bh: number,
        dpr: number,
        toSX: (wx: number) => number,
        toSY: (wy: number) => number
    ): { name: string; x: number; y: number; half: number; h: number; font: number }[] {
        if (data.mode !== "travel" || data.blinded || !data.currentZone || !originOf(data.currentZone) || !data.localMates?.length) {
            return [];
        }
        const mateFont = Math.max(11, Math.min(12.5, Math.min(this.cssW, this.cssH) * 0.022)) * dpr;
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
        ctx.save();
        ctx.font = `700 ${mateFont}px ${FONT_FAMILY}`;
        for (const mate of data.localMates) {
            if (!mate.name) continue;
            const { wx, wy } = localToWorld(data.currentZone, mate.x, mate.y);
            const mx = toSX(wx), my = toSY(wy);
            if (mx < -40 || my < -40 || mx > bw + 40 || my > bh + 40) continue;
            const half = ctx.measureText(mate.name).width * 0.5 + 7 * dpr;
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
        ctx.restore();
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
        toSX: (wx: number) => number,
        toSY: (wy: number) => number,
        localMateLabels: readonly { x: number; y: number; half: number; h: number }[]
    ): void {
        // Reserve collision-resolved local squad mate label boxes before drawing region/place labels
        const placed: { x: number; y: number; half: number; h: number }[] = localMateLabels.map((m) => ({
            x: m.x,
            y: m.y,
            half: m.half + 2 * dpr,
            h: m.h,
        }));
        const drawOutlined = (text: string, sx: number, sy: number, fontPx: number, fill = "#ffffff", clamp = false): { x: number; y: number } | null => {
            ctx.font = `700 ${fontPx}px ${FONT_FAMILY}`;
            const halfW = ctx.measureText(text).width * 0.5 + 6 * dpr;
            const halfH = fontPx * 0.65 + 3 * dpr;
            if (!clamp && (sx + halfW < 0 || sx - halfW > bw || sy + halfH < 0 || sy - halfH > bh)) return null;
            const lx = clamp ? Math.max(halfW, Math.min(bw - halfW, sx)) : sx;
            const center = clamp ? Math.max(halfH, Math.min(bh - halfH, sy)) : sy;
            const line = fontPx + Math.max(3 * dpr, fontPx * 0.28) + 2 * dpr;
            const ly = [center, center - line, center + line, center - 2 * line, center + 2 * line].find(
                (y) => Math.abs(y - center) <= Math.max(line, 5000 * devScale) && y >= halfH && y <= bh - halfH && placed.every((o) => Math.abs(o.x - lx) >= o.half + halfW - 4 * dpr || Math.abs(o.y - y) >= (o.h + line) * 0.5)
            );
            if (ly === undefined) return null;
            placed.push({ x: lx, y: ly, half: halfW - 4 * dpr, h: line });
            ctx.lineJoin = "round";
            ctx.lineWidth = Math.max(3 * dpr, fontPx * 0.28);
            ctx.strokeStyle = "#14181e";
            ctx.fillStyle = fill;
            ctx.strokeText(text, lx, ly);
            ctx.fillText(text, lx, ly);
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

        if (wide) {
            const regionFont = Math.max(13, Math.min(16, Math.min(this.cssW, this.cssH) * 0.028)) * dpr;
            const subFont = Math.max(11, regionFont * 0.72);
            for (const zoneId of WORLD_ZONES) {
                const anchor = zoneLandAnchor(zoneId);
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
            const placeFont = Math.max(11, Math.min(14, Math.min(this.cssW, this.cssH) * 0.025)) * dpr;
            const smallFont = Math.max(11, Math.min(12.5, placeFont * 0.88));

            // Draw away-mate pills first so nearby place names neatly dodge them
            for (const zoneId of WORLD_ZONES) {
                if (!awayByZone.has(zoneId)) continue;
                const anchor = zoneLandAnchor(zoneId);
                const ax = toSX(anchor.wx), ay = toSY(anchor.wy);
                if (ax > -80 && ax < bw + 80 && ay > -60 && ay < bh + 60) {
                    const hdr = drawOutlined(t(`mode.${zoneId}` as MessageKey), ax, ay - 14 * dpr, smallFont * 1.05, "#e8eff7");
                    drawAwayPills(zoneId, hdr ? hdr.x : ax, (hdr ? hdr.y : ay - 14 * dpr) + smallFont * 0.8);
                }
            }

            // Named places inside visible regions
            for (const zoneId of WORLD_ZONES) {
                if (!zoneOpen(zoneId, data.steps)) {
                    const anchor = zoneLandAnchor(zoneId);
                    drawOutlined(`${t(`mode.${zoneId}` as MessageKey)} · ${t("book.loreLocked")}`, toSX(anchor.wx), toSY(anchor.wy), placeFont, "#aeb7c2");
                }
                const places = worldZonePlaceLabels(zoneId);
                for (const place of places) {
                    const { wx, wy } = localToWorld(zoneId, place.x, place.y);
                    drawOutlined(localizeText(place.name), toSX(wx), toSY(wy), placeFont);
                }
                // Show solo region's own name + Solo sub-label when visible
                if (isSoloZone(zoneId)) {
                    const anchor = zoneLandAnchor(zoneId);
                    const pos = drawOutlined(t(`mode.${zoneId}` as MessageKey), toSX(anchor.wx), toSY(anchor.wy) - 6 * dpr, placeFont * 1.08);
                    if (pos) drawOutlined(t("map.solo"), pos.x, pos.y + placeFont * 0.95, smallFont, "#ffe869");
                }
                // Portal destination labels (inside-only dungeons get dedicated entrance labels below)
                for (const { to, x, y } of zoneOverview(zoneId).portals) {
                    if (parentZone(to)) continue;
                    const { wx, wy } = localToWorld(zoneId, x, y);
                    drawOutlined(`→ ${t(`mode.${to}` as MessageKey)}`, toSX(wx), toSY(wy) - (cpR * 2 + smallFont * 0.65), smallFont);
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

    private syncCheckpoints(data: WorldMapRenderData, cssW: number, cssH: number): void {
        const cam = this.camera;
        const dotPx = Math.max(10, Math.min(14, Math.round(cam.scale * 2200)));
        setStyle(this.wpLayer, "--wp-d", `${dotPx}px`);
        setShown(this.wpLayer, true);

        const unitLevel = data.unitLevel ?? 1;
        for (const slot of this.slots) {
            const { sx, sy } = worldToScreen(cam, cssW, cssH, slot.wx, slot.wy);
            const inView = sx >= -20 && sx <= cssW + 20 && sy >= -20 && sy <= cssH + 20;
            slot.visible = inView;
            setShown(slot.btn, inView);
            if (!inView) continue;

            slot.sx = sx;
            slot.sy = sy;
            setStyle(slot.btn, "left", `${sx.toFixed(1)}px`);
            setStyle(slot.btn, "top", `${sy.toFixed(1)}px`);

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
            toggleClass(slot.btn, "tip-below", sy < 62);
            toggleClass(slot.btn, "tip-right", sx < cssW * 0.25);
            toggleClass(slot.btn, "tip-left", sx > cssW * 0.75);

            const fullName = `${t(`mode.${slot.zoneId}` as MessageKey)} · ${name}`;
            setText(slot.nameEl, fullName);
            setText(slot.subEl, sub);
            slot.btn.setAttribute("aria-label", `${fullName} · ${sub}`);
            slot.btn.setAttribute("aria-disabled", String(!slot.clickable));
        }

        // Sync interactive Fields Dock & Spiral Island buttons
        const spiralUnlocked = isSpiralUnlocked(data.steps);
        const chapterDone = spiralChapterProgress(data.steps);
        const inFields = data.mode === "travel" && data.currentZone === "fields";
        const canOpenDock = inFields && Boolean(this.onSpiralDock);
        for (const sSlot of this.spiralSlots) {
            const { sx, sy } = worldToScreen(cam, cssW, cssH, sSlot.wx, sSlot.wy);
            const inView = sx >= -26 && sx <= cssW + 26 && sy >= -26 && sy <= cssH + 26;
            sSlot.visible = inView;
            setShown(sSlot.btn, inView);
            if (!inView) continue;

            sSlot.sx = sx;
            sSlot.sy = sy;
            setStyle(sSlot.btn, "left", `${sx.toFixed(1)}px`);
            setStyle(sSlot.btn, "top", `${sy.toFixed(1)}px`);

            sSlot.clickable = canOpenDock;
            const busy = inFields && spiralUnlocked && Boolean(data.busy);
            const away = data.mode === "travel" && !inFields;
            toggleClass(sSlot.btn, "is-clickable", sSlot.clickable);
            toggleClass(sSlot.btn, "is-locked", !spiralUnlocked);
            toggleClass(sSlot.btn, "is-busy", busy);
            toggleClass(sSlot.btn, "is-away", away || data.mode === "start");
            toggleClass(sSlot.btn, "tip-below", sy < 68);
            toggleClass(sSlot.btn, "tip-right", sx < cssW * 0.25);
            toggleClass(sSlot.btn, "tip-left", sx > cssW * 0.72);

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
            const { sx, sy } = worldToScreen(cam, cssW, cssH, dSlot.wx, dSlot.wy);
            const inView = sx >= -26 && sx <= cssW + 26 && sy >= -26 && sy <= cssH + 26;
            dSlot.visible = inView;
            setShown(dSlot.btn, inView);
            if (!inView) continue;

            dSlot.sx = sx;
            dSlot.sy = sy;
            setStyle(dSlot.btn, "left", `${sx.toFixed(1)}px`);
            setStyle(dSlot.btn, "top", `${sy.toFixed(1)}px`);

            const insideHere = data.mode === "travel" && data.currentZone === dSlot.meta.zone;
            toggleClass(dSlot.btn, "is-inside-here", insideHere);
            toggleClass(dSlot.btn, "tip-below", sy < 72);
            toggleClass(dSlot.btn, "tip-right", sx < cssW * 0.28);
            toggleClass(dSlot.btn, "tip-left", sx > cssW * 0.72);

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

/** Shared legend builder for both in-game world map and home starting-checkpoint map. */
export function buildWorldMapLegend(
    legend: HTMLElement,
    view: WorldMapViewMode,
    focusedZone: ZoneId,
    wide: boolean,
    hasStoryTarget = false,
    hasTrackedText = false
): void {
    const items: HTMLElement[] = [];
    const addChip = (color: string, label: string, kind: "box" | "dot" | "boss" | "ring" | "flag" = "box") => {
        const swatch = el("i", `zm-swatch is-${kind}`);
        swatch.style.setProperty("--sw", color);
        if (kind === "flag") {
            swatch.innerHTML =
                '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 14V2.5l9.5 4.1L4 10.6" fill="none" stroke="#161b22" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 2.5 13.5 6.6 4 10.6Z" fill="var(--sw)"/><path d="M4 14V2.5" stroke="#ffffff" stroke-width="1.5" stroke-linecap="round"/></svg>';
        }
        items.push(el("span", "zm-item ol-thin", {}, [swatch, el("span", "", {}, [label])]));
    };

    if (hasStoryTarget) addChip(STORY_TARGET_COLOR, t("map.storyTarget"), "flag");
    if (hasTrackedText) addChip(TRACKED_TEXT_COLOR, t("map.trackedText"), "flag");

    if (view === "difficulty") {
        const zones = wide ? WORLD_COOP_ZONES : [focusedZone];
        for (const r of raritiesInZones(zones)) {
            addChip(RARITIES[r].color, localizeText(RARITIES[r].name));
        }
        addChip(DIFFICULTY_WATER_COLOR, t("map.water"));
    } else if (wide) {
        for (const id of WORLD_ZONES) {
            addChip(safeZoneTheme(id).accent, t(`mode.${id}` as MessageKey));
        }
    } else {
        const map = zoneOverview(focusedZone);
        const solo = isSoloZone(focusedZone);
        const waters = mapWaters(focusedZone);
        for (const b of map.layers.biomes) {
            if (solo && b === "gate") continue;
            addChip(safeBiomeMapColor(b), localizeText(BIOMES[b]));
        }
        for (const { name, map: color } of waters) addChip(color, localizeText(name));
    }

    addChip(CHECKPOINT_COLOR_OPEN, t("map.checkpointOpen"), "dot");
    addChip(CHECKPOINT_COLOR_LOCKED, t("map.checkpointLocked"), "dot");
    if (!wide && isSoloZone(focusedZone)) addChip("#ffffff", t("map.stage"), "ring");
    addChip(PORTAL_COLOR, t("map.portal"), "dot");
    if (wide || focusedZone === "fields" || focusedZone === "wastes") addChip("#d4aa52", t("map.dungeonEntrance"), "dot");
    if (wide || focusedZone === "fields") addChip("#3ea8db", st("spiral.legend"), "dot");
    addChip("#f14e54", t("map.boss"), "boss");

    legend.replaceChildren(...items);
}
