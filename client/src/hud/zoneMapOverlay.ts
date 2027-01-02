import { EFFECT_BIT_BY_ID } from "../../../shared/src";
import { parentZone } from "../../../shared/src/catalog/expedition";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { originOf } from "../../../shared/src/world";
import { zoneMap, zoneOverview } from "../../../shared/src/zoneMap";
import { t, type MessageKey } from "../i18n";
import type { WorldState } from "../protocol/state";
import { deferWorldMapWarm, getWorldRegionCacheStats, type WorldMapViewMode } from "../render/worldMap";
import { resolveZoneId } from "../render/zoneTheme";
import { el, noFocus, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { isInstantMotion } from "../ui/overlay";
import { isSoloZone } from "./colosseum";
import {
    DungeonMapView,
    getDungeonCanvasCacheStats,
    isInsideOnlyZone,
    type DungeonCamera,
} from "./dungeonMap";
import { getTrackedText, storyTargetPlaces } from "./storyState";
import { travelHintText } from "./waypoints";
import {
    WORLD_COOP_ZONES,
    clampWorldCamera,
    focusZoneCamera,
    localToWorld,
    zoneWorldRect,
    type WorldCamera,
} from "./worldMapMath";
import { WorldMapView, type WorldMapRenderData } from "./worldMapView";

/** Exponential approach rate (1/s, τ ≈ 167 ms): matches reference ~32% at 71 ms, 61% at 160 ms, 85% at 307 ms. */
const MORPH_RATE = 6.0;
const CLICK_SLOP_PX = 6;

export interface MapLayoutInfo {
    readonly threeTierActive: boolean;
    readonly targetTier: "small" | "medium" | "large";
    readonly fullScreenLarge: boolean;
    readonly viewW: number;
    readonly viewH: number;
    readonly unitPx: number;
    readonly compact: boolean;
    readonly isTouch: boolean;
    readonly cornerRight: number;
    readonly cornerTop: number;
    readonly legacyCornerSize: number;
    readonly placeCaption: string;
    readonly cornerAriaLabel: string;
    readonly showMap: boolean;
    readonly reducedMotion: boolean;
}

export interface MapCornerSlot {
    readonly active: boolean;
    readonly ownsCorner: boolean;
    readonly slotWidth: number;
    readonly slotHeight: number;
    readonly isLargeOrMorphing: boolean;
}

export interface MapMemoryStats {
    readonly regionCount: number;
    readonly regionBytes: number;
    readonly skirtCount: number;
    readonly skirtBytes: number;
    readonly worldSheetCount: number;
    readonly worldSheetBytes: number;
    readonly rockSheetBytes: number;
    readonly dungeonCount: number;
    readonly dungeonBytes: number;
    readonly viewCanvasBytes: number;
    readonly bgCanvasBytes: number;
    readonly totalBytes: number;
}

/**
 * Unified three-tier map element (Small -> Medium -> Large) for co-op surface regions and dungeons,
 * plus frameless floating Large world map for Colosseum.
 * A single map box smoothly morphs position, size, and internal camera scale every frame via
 * `remaining *= exp(-6 * dt)` so transitions are continuous, reversible mid-flight, and never flash.
 */
export class ZoneMapOverlay {
    public readonly root: HTMLElement;
    public readonly panel: HTMLElement;
    private readonly stage: HTMLElement;
    private readonly caption: HTMLElement;
    private readonly captionRow: HTMLElement;
    private readonly titleEl: HTMLElement;
    private readonly hintSepEl: HTMLElement;
    private readonly hintEl: HTMLElement;
    private readonly scopeBtn: HTMLButtonElement;
    private readonly mapView: WorldMapView;
    private readonly dungeonView: DungeonMapView;
    private readonly touchQuery = window.matchMedia("(pointer: coarse)");

    private open = false;
    private tempDiff = false;
    private pendingFocus: { readonly zone: ZoneId; readonly x: number; readonly y: number } | null = null;
    private viewScope: "world" | "dungeon" = "world";
    private lastZone: ZoneId | null = null;
    private lastPlayer: { x: number; y: number } | null = null;
    private lastCornerPointerTouch = false;
    /** Where the pointer went down on the open map, or null when that press cannot be a click that closes it. */
    private pressAt: { readonly x: number; readonly y: number } | null = null;

    // Continuous exponential morph state
    private initialized = false;
    private curRight = 14;
    private curTop = 14;
    private curW = 96;
    private curH = 96;
    private largeBlend = 0;
    private mediumBlend = 0;
    private curWorldCam: WorldCamera = { x: 0, y: 0, scale: 0.0025 };
    private curDungeonCam: DungeonCamera = { x: 0, y: 0, scale: 0.005 };
    private largeTargetWorldCam: WorldCamera | null = null;
    private largeTargetDungeonCam: DungeonCamera | null = null;
    private largeTargetKey = "";
    private userControlledLargeCam = false;
    private lastAppliedBoxSizeKey = "";
    private backingW = 0;
    private backingH = 0;
    private committedSlotW = 0;
    private committedSlotH = 0;
    private lastFullScreenLarge = false;
    private lastAnimating = false;
    private cachedCaptionH = 22;
    private captionKey = "";
    private lastCornerAria = "";
    private lastOpenState = false;

    public constructor(
        private readonly onClose: () => void,
        private readonly onTravel?: (zone: ZoneId, checkpoint: number) => void,
        private readonly onSpiralDock?: () => void,
        private readonly onHover?: (hovered: boolean) => void,
        private readonly onCornerClick?: (touch: boolean) => void
    ) {
        this.scopeBtn = el("button", "zm-btn zm-scope ol-thin", { type: "button", hidden: true }, [t("map.worldView")]);
        noFocus(this.scopeBtn);
        this.scopeBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            this.toggleScope();
        });

        this.mapView = new WorldMapView(
            (zone, checkpoint) => this.onTravel?.(zone, checkpoint),
            () => {
                if (this.open) this.userControlledLargeCam = true;
            },
            () => {
                this.onClose();
                this.onSpiralDock?.();
            }
        );
        this.dungeonView = new DungeonMapView(() => {
            if (this.open) this.userControlledLargeCam = true;
        });
        setShown(this.dungeonView.root, false);

        this.stage = el("div", "zm-stage-box", {}, [this.mapView.root, this.dungeonView.root]);
        this.stage.addEventListener("pointerenter", (e) => {
            if (e.pointerType === "touch" || e.buttons !== 0 || this.open || this.largeBlend >= 0.05) return;
            this.onHover?.(true);
        });
        this.stage.addEventListener("pointermove", (e) => {
            if (e.pointerType === "touch" || e.buttons !== 0 || this.open || this.largeBlend >= 0.05) return;
            if (e.movementX !== 0 || e.movementY !== 0) this.onHover?.(true);
        });
        this.stage.addEventListener("pointerleave", (e) => {
            if (e.pointerType === "touch") return;
            this.onHover?.(false);
        });
        this.stage.addEventListener("pointerdown", (e) => {
            this.lastCornerPointerTouch = e.pointerType === "touch";
            // A second finger zooms, and a press while a checkpoint shows its name only hides that
            this.pressAt = e.isPrimary && this.open && !this.mapView.hasOpenTip ? { x: e.clientX, y: e.clientY } : null;
        }, true);
        this.stage.addEventListener("click", (e) => {
            if (!this.open) {
                this.onCornerClick?.(this.lastCornerPointerTouch || this.touchQuery.matches);
                return;
            }
            const from = this.pressAt;
            this.pressAt = null;
            if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > CLICK_SLOP_PX) return;
            if (e.target instanceof HTMLElement && e.target.closest("button")) return;
            this.onClose();
        });

        // Desktop: pressing outside the open Large map closes it immediately without swallowing aim/fire or HUD clicks.
        window.addEventListener("pointerdown", (e) => {
            if (!this.open || this.lastFullScreenLarge || e.pointerType === "touch") return;
            const target = e.target;
            if (target instanceof Node && this.panel.contains(target)) {
                if (this.caption.contains(target)) return;
                if (target instanceof Element && target.closest(".wp-btn")) return;
                const rect = this.stage.getBoundingClientRect();
                const lx = e.clientX - rect.left;
                const ly = e.clientY - rect.top;
                if (lx >= 0 && lx <= this.curW && ly >= 0 && ly <= this.curH) return;
            }
            this.onClose();
        }, true);

        this.titleEl = el("span", "zm-caption-title ol", {}, [""]);
        this.hintSepEl = el("span", "zm-hint-sep ol-thin", { hidden: true, "aria-hidden": "true" }, ["·"]);
        this.hintEl = el("span", "zm-hint ol-thin is-empty", { hidden: true }, [""]);
        this.captionRow = el("div", "zm-caption-row", {}, [this.titleEl, this.hintSepEl, this.hintEl, this.scopeBtn]);
        this.caption = el("div", "zm-caption", {}, [this.captionRow]);

        this.panel = el(
            "section",
            "zm-morph",
            { "aria-label": t("map.title") },
            [this.stage, this.caption]
        );
        this.root = el("div", "zm-wrap is-morph", { hidden: true }, [this.panel]);
    }

    public get isOpen(): boolean {
        return this.open;
    }

    public get isAnimating(): boolean {
        return this.lastAnimating || (this.largeBlend > 0.005 && this.largeBlend < 0.995);
    }

    public get effectiveViewMode(): WorldMapViewMode {
        return this.tempDiff ? "difficulty" : "biome";
    }

    /** Reports current canvas backing memory across region, skirt, continent-sheet, dungeon, and view caches. */
    public getMemoryStats(): MapMemoryStats {
        const world = getWorldRegionCacheStats();
        const dungeon = getDungeonCanvasCacheStats();
        const wm = this.mapView.getMemoryBytes();
        const dgBytes = this.dungeonView.getCanvasBytes();
        const viewCanvasBytes = wm.canvasBytes + dgBytes;
        const bgCanvasBytes = wm.bgBytes;
        return {
            regionCount: world.regionCount,
            regionBytes: world.regionBytes,
            skirtCount: world.skirtCount,
            skirtBytes: world.skirtBytes,
            worldSheetCount: world.worldSheetCount,
            worldSheetBytes: world.worldSheetBytes,
            rockSheetBytes: world.rockSheetBytes,
            dungeonCount: dungeon.count,
            dungeonBytes: dungeon.bytes,
            viewCanvasBytes,
            bgCanvasBytes,
            totalBytes:
                world.regionBytes +
                world.skirtBytes +
                world.worldSheetBytes +
                world.rockSheetBytes +
                dungeon.bytes +
                viewCanvasBytes +
                bgCanvasBytes,
        };
    }

    private syncViewMode(): void {
        const mode = this.effectiveViewMode;
        this.mapView.setViewMode(mode);
        this.dungeonView.setViewMode(mode);
    }

    /** Temporarily switches all three map tiers to difficulty colouring while Alt is held; restores on release. */
    public setTempDifficulty(held: boolean): void {
        if (this.tempDiff === held) return;
        this.tempDiff = held;
        this.syncViewMode();
    }

    public setOpen(open: boolean): void {
        if (this.open === open) return;
        this.open = open;
        deferWorldMapWarm(260);
        if (open) {
            this.userControlledLargeCam = false;
            this.largeTargetWorldCam = null;
            this.largeTargetDungeonCam = null;
            this.largeTargetKey = "";
            this.pendingFocus = null;
            this.syncViewMode();
        } else {
            this.mapView.clearOpenTip();
            this.pendingFocus = null;
            this.userControlledLargeCam = false;
            this.largeTargetWorldCam = null;
            this.largeTargetDungeonCam = null;
            this.largeTargetKey = "";
            if (this.lastZone && isInsideOnlyZone(this.lastZone)) {
                this.viewScope = "dungeon";
            } else {
                this.viewScope = "world";
            }
            this.syncViewMode();
        }
    }

    /** Immediately hides the unified element (used on death, lobby, disconnect, or zone unload). */
    public hideNow(): void {
        this.open = false;
        this.initialized = false;
        this.largeBlend = 0;
        this.mediumBlend = 0;
        this.backingW = 0;
        this.backingH = 0;
        this.committedSlotW = 0;
        this.committedSlotH = 0;
        this.lastAnimating = false;
        this.lastAppliedBoxSizeKey = "";
        this.userControlledLargeCam = false;
        this.largeTargetWorldCam = null;
        this.largeTargetDungeonCam = null;
        this.largeTargetKey = "";
        this.pendingFocus = null;
        this.lastZone = null;
        this.lastPlayer = null;
        this.mapView.clearOpenTip();
        this.mapView.releaseCache();
        this.dungeonView.releaseCanvas();
        this.root.classList.remove("is-open", "is-large");
        setShown(this.root, false);
    }

    /** Opens the world map centered directly on a surface-region point (used by the tracked lore line). */
    public openOn(zone: ZoneId, x: number, y: number): void {
        this.pendingFocus = { zone, x, y };
        this.viewScope = "world";
        this.userControlledLargeCam = false;
        this.largeTargetWorldCam = null;
        this.largeTargetKey = "";
        if (!this.open) {
            this.open = true;
            this.syncViewMode();
        }
    }

    public toggleScope(): void {
        if (!this.lastZone || !isInsideOnlyZone(this.lastZone)) return;
        this.viewScope = this.viewScope === "dungeon" ? "world" : "dungeon";
        this.mapView.clearOpenTip();
        this.userControlledLargeCam = true;
        if (this.viewScope === "dungeon") {
            this.dungeonView.fitMap(this.lastZone);
            this.curDungeonCam = this.dungeonView.getCamera();
        } else {
            this.mapView.focusZone(this.lastZone);
            this.curWorldCam = this.mapView.getCamera();
        }
    }

    public applyLocale(): void {
        setText(this.scopeBtn, t(this.viewScope === "dungeon" ? "map.worldView" : "map.dungeonView"));
        this.panel.setAttribute("aria-label", t("map.title"));
    }

    private computeCornerSizes(layout: MapLayoutInfo): { readonly small: number; readonly medium: number } {
        const { viewW, viewH, unitPx, isTouch } = layout;
        if (viewH <= 520) {
            if (isTouch) {
                // Keep Medium clear of the landscape touch ability button while preserving >=40px tap target on Small
                return { small: 56, medium: 86 };
            }
            const small = Math.max(60, Math.min(74, Math.round(viewH * 0.17)));
            const medium = Math.min(152, Math.max(112, Math.round(viewH * 0.37)));
            return { small, medium };
        }
        if (viewW <= 600) {
            const small = 76;
            // Clear top-left vitals row + console toggle on portrait phones (e.g. 390px wide)
            const medium = Math.max(116, Math.min(144, Math.round(viewW - 246)));
            return { small, medium };
        }
        const small = Math.max(76, Math.min(104, Math.round(6.0 * unitPx)));
        const medium = Math.round(
            Math.min(256, viewH * 0.295, viewW * 0.34, Math.max(166, 15.5 * unitPx))
        );
        return { small, medium };
    }

    private computeLargeRect(layout: MapLayoutInfo): {
        readonly right: number;
        readonly top: number;
        readonly w: number;
        readonly h: number;
    } {
        const { viewW, viewH, fullScreenLarge } = layout;
        if (fullScreenLarge) {
            // Below it only the name of the place, clear of the home indicator
            const bottomBar = viewH > viewW ? 56 : 48;
            return {
                right: 0,
                top: 0,
                w: Math.max(160, Math.round(viewW)),
                h: Math.max(140, Math.round(viewH - bottomBar)),
            };
        }
        const h = Math.round(Math.min(540, Math.max(250, viewH * 0.56)));
        const w = Math.round(Math.min(viewW - 48, Math.max(h, Math.min(680, h * 1.18))));
        const right = Math.round((viewW - w) * 0.5);
        const top = Math.round((viewH - h) * 0.5 - 10);
        return { right, top, w, h };
    }

    private computeLargeWorldCamera(
        here: ZoneId,
        largeW: number,
        largeH: number,
        playerLocal: { x: number; y: number } | null
    ): WorldCamera {
        if (this.pendingFocus) {
            const base = focusZoneCamera(this.pendingFocus.zone, largeW, largeH);
            const { wx, wy } = localToWorld(this.pendingFocus.zone, this.pendingFocus.x, this.pendingFocus.y);
            return clampWorldCamera({ x: wx, y: wy, scale: base.scale }, largeW, largeH);
        }
        const parent = parentZone(here);
        if (parent) {
            const portal = zoneOverview(parent).portals.find((p) => p.to === here);
            return focusZoneCamera(parent, largeW, largeH, portal ? { x: portal.x, y: portal.y } : undefined);
        }
        return focusZoneCamera(here, largeW, largeH, playerLocal ?? undefined);
    }

    private computeLargeDungeonCamera(zoneId: ZoneId, largeW: number, largeH: number): DungeonCamera {
        const map = zoneMap(zoneId);
        const scale = Math.min(largeW / map.width, largeH / map.height) * 0.86;
        return { x: 0, y: 0, scale };
    }

    /**
     * Advances the continuous exponential morph (`remaining *= exp(-6 * dt)`) and renders the unified map.
     * Returns the corner spacer dimensions so top-right HUD elements yield smoothly as the map expands.
     */
    public stepAndRender(
        state: WorldState,
        dpr: number,
        dtSec: number,
        layout: MapLayoutInfo
    ): MapCornerSlot {
        const here = resolveZoneId(state.serverGamemode);
        const shouldExist = Boolean(
            here &&
            layout.showMap &&
            (layout.threeTierActive || this.open || this.largeBlend > 0.006)
        );
        if (!shouldExist || !here) {
            if (!this.root.hidden || this.initialized) this.hideNow();
            return { active: false, ownsCorner: false, slotWidth: 0, slotHeight: 0, isLargeOrMorphing: false };
        }

        this.lastFullScreenLarge = layout.fullScreenLarge;
        const inside = isInsideOnlyZone(here);
        const player = state.getPlayer();
        const zoneChanged = this.lastZone !== here;
        if (zoneChanged) {
            this.viewScope = inside ? "dungeon" : "world";
            this.userControlledLargeCam = false;
            this.largeTargetWorldCam = null;
            this.largeTargetDungeonCam = null;
            this.largeTargetKey = "";
        }
        this.lastZone = here;
        this.lastPlayer = player ? { x: player.worldX, y: player.worldY } : null;

        if (!inside) this.viewScope = "world";
        if (this.pendingFocus) this.viewScope = "world";

        const effectiveTargetTier: "small" | "medium" | "large" = this.open
            ? "large"
            : layout.threeTierActive
              ? layout.targetTier
              : "small";
        const { small: smallSize, medium: mediumSize } = this.computeCornerSizes(layout);
        const cornerW = layout.threeTierActive
            ? (effectiveTargetTier === "medium" ? mediumSize : smallSize)
            : Math.max(60, layout.legacyCornerSize || smallSize);
        const largeRect = this.computeLargeRect(layout);

        const targetRight = effectiveTargetTier === "large" ? largeRect.right : layout.cornerRight;
        const targetTop = effectiveTargetTier === "large" ? largeRect.top : layout.cornerTop;
        const targetW = effectiveTargetTier === "large" ? largeRect.w : cornerW;
        const targetH = effectiveTargetTier === "large" ? largeRect.h : cornerW;
        const targetLargeBlend = effectiveTargetTier === "large" ? 1 : 0;
        const targetMediumBlend = effectiveTargetTier === "small" ? 0 : 1;

        // First appearance in a zone: start from the corner rect (even if Colosseum opened Large directly)
        const instant = layout.reducedMotion || isInstantMotion();
        if (!this.initialized || zoneChanged) {
            this.initialized = true;
            if (instant) {
                this.curRight = targetRight;
                this.curTop = targetTop;
                this.curW = targetW;
                this.curH = targetH;
                this.largeBlend = targetLargeBlend;
                this.mediumBlend = targetMediumBlend;
            } else {
                const startSize = layout.threeTierActive
                    ? (layout.targetTier === "medium" ? mediumSize : smallSize)
                    : Math.max(60, layout.legacyCornerSize || smallSize);
                this.curRight = layout.cornerRight;
                this.curTop = layout.cornerTop;
                this.curW = startSize;
                this.curH = startSize;
                this.largeBlend = 0;
                this.mediumBlend = layout.targetTier === "medium" ? 1 : 0;
            }
            // Seed initial cameras cleanly at current corner position
            if (inside) {
                const map = zoneMap(here);
                const startSpan = this.mediumBlend > 0.5 ? Math.max(map.width, map.height) * 1.04 : Math.max(map.width, map.height) * 0.42;
                this.curDungeonCam = {
                    x: this.mediumBlend > 0.5 || !player ? 0 : player.worldX,
                    y: this.mediumBlend > 0.5 || !player ? 0 : player.worldY,
                    scale: this.curW / startSpan,
                };
                this.curWorldCam = this.computeLargeWorldCamera(here, largeRect.w, largeRect.h, null);
            } else {
                const rect = zoneWorldRect(here);
                const startSpan = this.mediumBlend > 0.5
                    ? rect.width * (here === "firstforge" ? 1.22 : 1.14)
                    : (here === "firstforge" ? 22000 : 36000);
                const selfW = player ? localToWorld(here, player.worldX, player.worldY) : { wx: rect.cx, wy: rect.cy };
                this.curWorldCam = {
                    x: this.mediumBlend > 0.5 ? rect.cx : selfW.wx,
                    y: this.mediumBlend > 0.5 ? rect.cy : selfW.wy,
                    scale: this.curW / startSpan,
                };
            }
        }

        const dt = Math.min(0.2, Math.max(0, dtSec));
        const alpha = instant ? 1 : 1 - Math.exp(-MORPH_RATE * dt);
        let geomAnimating = false;
        const stepVal = (cur: number, target: number, eps: number): number => {
            if (instant || Math.abs(target - cur) <= eps) return target;
            const next = cur + (target - cur) * alpha;
            if (Math.abs(target - next) <= eps) return target;
            geomAnimating = true;
            return next;
        };

        this.curRight = stepVal(this.curRight, targetRight, 1.5);
        this.curTop = stepVal(this.curTop, targetTop, 1.5);
        this.curW = stepVal(this.curW, targetW, 1.5);
        this.curH = stepVal(this.curH, targetH, 1.5);
        this.largeBlend = stepVal(this.largeBlend, targetLargeBlend, 0.004);
        this.mediumBlend = stepVal(this.mediumBlend, targetMediumBlend, 0.004);

        // Non-three-tier zone (Colosseum) finished closing back to its legacy corner minimap: hide cleanly
        if (!layout.threeTierActive && !this.open && this.largeBlend <= 0.004) {
            this.hideNow();
            return { active: false, ownsCorner: false, slotWidth: 0, slotHeight: 0, isLargeOrMorphing: false };
        }

        // Release Large static backdrop cache once settled back in the corner
        if (!this.open && this.largeBlend === 0) {
            this.mapView.releaseCache();
        }

        // Update wrapper visibility & mode classes
        if (this.root.hidden) setShown(this.root, true);
        if (this.open !== this.lastOpenState) {
            this.lastOpenState = this.open;
            this.syncViewMode();
        }
        toggleClass(this.root, "is-open", this.open);
        toggleClass(this.root, "is-large", this.largeBlend > 0.02 || this.open);
        toggleClass(this.stage, "is-corner-clickable", !this.open);
        if (!this.open) {
            if (this.lastCornerAria !== layout.cornerAriaLabel) {
                this.lastCornerAria = layout.cornerAriaLabel;
                this.stage.setAttribute("role", "button");
                this.stage.setAttribute("aria-label", layout.cornerAriaLabel);
                this.stage.title = layout.cornerAriaLabel;
            }
        } else if (this.lastCornerAria) {
            this.lastCornerAria = "";
            this.stage.removeAttribute("role");
            this.stage.removeAttribute("aria-label");
            this.stage.removeAttribute("title");
        }

        // Keep a single fixed panel/canvas backing size across each morph so there are 0 resizes & 0 reflows mid-flight.
        const viewWFloat = Math.max(40, this.curW);
        const viewHFloat = Math.max(40, this.curH);
        const curLeft = layout.viewW - this.curRight - viewWFloat;
        const curTop = this.curTop;

        const targetRefW = Math.max(40, Math.round(targetW));
        const targetRefH = Math.max(40, Math.round(targetH));
        if (geomAnimating) {
            const needW = Math.max(Math.ceil(viewWFloat), targetRefW);
            const needH = Math.max(Math.ceil(viewHFloat), targetRefH);
            this.backingW = Math.max(this.backingW, needW);
            this.backingH = Math.max(this.backingH, needH);
        } else {
            this.backingW = targetRefW;
            this.backingH = targetRefH;
        }
        const backingW = Math.max(40, this.backingW);
        const backingH = Math.max(40, this.backingH);
        const boxSizeKey = `${backingW}x${backingH}`;
        if (boxSizeKey !== this.lastAppliedBoxSizeKey) {
            this.lastAppliedBoxSizeKey = boxSizeKey;
            setStyle(this.panel, "width", `${backingW}px`);
            setStyle(this.panel, "height", `${backingH}px`);
        }

        // Pure compositor-layer positioning & clipping: exact sub-pixel lock with camera, zero layout reflows.
        setStyle(this.panel, "transform", `translate3d(${curLeft.toFixed(2)}px, ${curTop.toFixed(2)}px, 0)`);
        const borderPx = layout.fullScreenLarge ? 4 * (1 - this.largeBlend) : 4;
        const radiusPx = layout.fullScreenLarge ? 6 * (1 - this.largeBlend) : 6;
        const canvasOpacity = layout.fullScreenLarge ? 1 : 1 - 0.12 * this.largeBlend;
        const borderAlpha = Math.min(1, 0.88 / Math.max(0.01, canvasOpacity));

        const insetR = Math.max(0, backingW - viewWFloat);
        const insetB = Math.max(0, backingH - viewHFloat);
        if (insetR > 0.25 || insetB > 0.25) {
            setStyle(
                this.stage,
                "clip-path",
                `inset(0px ${insetR.toFixed(2)}px ${insetB.toFixed(2)}px 0px round ${radiusPx.toFixed(1)}px)`
            );
        } else if (radiusPx > 0.25) {
            setStyle(this.stage, "clip-path", `inset(0px round ${radiusPx.toFixed(1)}px)`);
        } else {
            setStyle(this.stage, "clip-path", "");
        }

        // Smoothly glide caption from right-aligned (corner) to centered (Large) using compositor transform only.
        const capX = viewWFloat * (1 - 0.5 * this.largeBlend);
        const capY = viewHFloat + (layout.fullScreenLarge ? 3 + (1 - this.largeBlend) : 4);
        const capShift = -100 + 50 * this.largeBlend;
        setStyle(
            this.caption,
            "transform",
            `translate3d(${capX.toFixed(2)}px, ${capY.toFixed(2)}px, 0) translateX(${capShift.toFixed(2)}%)`
        );

        // The travel hint and the button of a dungeon come and go with the Large map
        const chromeAlpha = Math.max(0, Math.min(1, (this.largeBlend - 0.25) / 0.65));
        const showChrome = this.open || chromeAlpha > 0.02;
        const aStr = chromeAlpha >= 0.99 ? "" : chromeAlpha.toFixed(3);
        for (const node of [this.hintSepEl, this.hintEl, this.scopeBtn]) setStyle(node, "opacity", aStr);

        const showingDungeon = inside && this.viewScope === "dungeon";
        setShown(this.mapView.root, !showingDungeon);
        setShown(this.dungeonView.root, showingDungeon);
        setShown(this.scopeBtn, inside && showChrome);
        if (inside) {
            setText(this.scopeBtn, t(showingDungeon ? "map.worldView" : "map.dungeonView"));
            this.scopeBtn.title = showingDungeon ? t(here === "pyramid" ? "map.pyramidHint" : "map.dungeonHint") : "";
        }

        // Step active camera via exponential approach (or 1:1 user control once dragged/zoomed in Large)
        let camAnimating = false;
        const stepCamVal = (cur: number, target: number, eps: number): number => {
            if (instant || Math.abs(target - cur) <= eps) return target;
            const next = cur + (target - cur) * alpha;
            if (Math.abs(target - next) <= eps) return target;
            camAnimating = true;
            return next;
        };

        const largeKey = `${here}:${largeRect.w}x${largeRect.h}:${this.pendingFocus ? `${this.pendingFocus.zone}:${this.pendingFocus.x},${this.pendingFocus.y}` : ""}`;
        if (this.open && largeKey !== this.largeTargetKey) {
            this.largeTargetKey = largeKey;
            this.largeTargetWorldCam = this.computeLargeWorldCamera(here, largeRect.w, largeRect.h, this.lastPlayer);
            if (inside) this.largeTargetDungeonCam = this.computeLargeDungeonCamera(here, largeRect.w, largeRect.h);
            this.pendingFocus = null;
        }

        let animating = geomAnimating;
        if (showingDungeon) {
            const map = zoneMap(here);
            const settledSmall = !this.open && effectiveTargetTier === "small" && !geomAnimating && this.largeBlend === 0 && this.mediumBlend === 0;
            let useExternalCam: DungeonCamera | undefined;
            if (this.open && this.userControlledLargeCam) {
                this.curDungeonCam = this.dungeonView.getCamera();
                useExternalCam = undefined;
            } else {
                let tCam: DungeonCamera;
                if (this.open) {
                    tCam = this.largeTargetDungeonCam ?? this.computeLargeDungeonCamera(here, largeRect.w, largeRect.h);
                } else if (effectiveTargetTier === "medium") {
                    const span = Math.max(map.width, map.height) * 1.04;
                    tCam = { x: 0, y: 0, scale: mediumSize / span };
                } else {
                    const span = Math.max(map.width, map.height) * 0.42;
                    tCam = { x: player ? player.worldX : 0, y: player ? player.worldY : 0, scale: smallSize / span };
                }
                if (settledSmall) {
                    this.curDungeonCam = tCam;
                } else {
                    const nx = stepCamVal(this.curDungeonCam.x, tCam.x, 1.5);
                    const ny = stepCamVal(this.curDungeonCam.y, tCam.y, 1.5);
                    const nLogS = stepCamVal(Math.log(Math.max(1e-6, this.curDungeonCam.scale)), Math.log(Math.max(1e-6, tCam.scale)), 0.002);
                    this.curDungeonCam = { x: nx, y: ny, scale: Math.exp(nLogS) };
                }
                useExternalCam = this.curDungeonCam;
            }

            animating = geomAnimating || camAnimating;
            if (animating) deferWorldMapWarm(160);
            this.dungeonView.render(
                {
                    zoneId: here,
                    blinded: (state.selfEffectMask & EFFECT_BIT_BY_ID.blind) !== 0,
                    player: player ? { x: player.worldX, y: player.worldY, angle: player.worldAngle } : null,
                    localMates: state.squad?.markers,
                    superMarkers: state.superMarkers,
                    eyeMarkers: state.eyeMarkers,
                },
                dpr,
                viewWFloat,
                viewHFloat,
                {
                    largeBlend: this.largeBlend,
                    mediumBlend: this.mediumBlend,
                    animating,
                    interactive: this.open && this.largeBlend > 0.4,
                    externalCamera: useExternalCam,
                    backingW,
                    backingH,
                    borderPx,
                    borderRadiusPx: radiusPx,
                    borderAlpha,
                    canvasOpacity,
                }
            );

            setText(this.titleEl, layout.placeCaption || t(`mode.${here}` as MessageKey));
            setShown(this.hintSepEl, false);
            setShown(this.hintEl, false);
        } else {
            const rect = zoneWorldRect(here);
            const settledSmall = !this.open && effectiveTargetTier === "small" && !geomAnimating && this.largeBlend === 0 && this.mediumBlend === 0;
            let useExternalCam: WorldCamera | undefined;
            if (this.open && this.userControlledLargeCam) {
                this.curWorldCam = this.mapView.getCamera();
                useExternalCam = undefined;
            } else {
                let tCam: WorldCamera;
                if (this.open) {
                    tCam = this.largeTargetWorldCam ?? this.computeLargeWorldCamera(here, largeRect.w, largeRect.h, this.lastPlayer);
                } else if (effectiveTargetTier === "medium") {
                    const span = rect.width * (here === "firstforge" ? 1.22 : 1.14);
                    tCam = { x: rect.cx, y: rect.cy, scale: mediumSize / span };
                } else {
                    const span = here === "firstforge" ? 22000 : 36000;
                    const selfW = player && originOf(here) ? localToWorld(here, player.worldX, player.worldY) : { wx: rect.cx, wy: rect.cy };
                    tCam = { x: selfW.wx, y: selfW.wy, scale: smallSize / span };
                }
                if (settledSmall) {
                    this.curWorldCam = tCam;
                } else {
                    const nx = stepCamVal(this.curWorldCam.x, tCam.x, 4);
                    const ny = stepCamVal(this.curWorldCam.y, tCam.y, 4);
                    const nLogS = stepCamVal(Math.log(Math.max(1e-6, this.curWorldCam.scale)), Math.log(Math.max(1e-6, tCam.scale)), 0.002);
                    this.curWorldCam = { x: nx, y: ny, scale: Math.exp(nLogS) };
                }
                useExternalCam = this.curWorldCam;
            }

            animating = geomAnimating || camAnimating;
            if (animating) deferWorldMapWarm(160);
            const data = this.buildData(state, here);
            this.mapView.render(data, dpr, viewWFloat, viewHFloat, {
                largeBlend: this.largeBlend,
                mediumBlend: this.mediumBlend,
                animating,
                interactive: this.open && this.largeBlend > 0.4,
                externalCamera: useExternalCam,
                backingW,
                backingH,
                borderPx,
                borderRadiusPx: radiusPx,
                borderAlpha,
                canvasOpacity,
            });

            const wide = this.open && this.mapView.isWide();
            const focused = this.mapView.focusedZone();
            if (this.largeBlend >= 0.5) {
                if (wide) setText(this.titleEl, t("map.title"));
                else if (focused === here && layout.placeCaption) setText(this.titleEl, layout.placeCaption);
                else setText(this.titleEl, t(`mode.${focused}` as MessageKey));
            } else {
                setText(this.titleEl, layout.placeCaption || t(`mode.${here}` as MessageKey));
            }

            const solo = isSoloZone(here);
            const interactiveHint = showChrome && !solo && Boolean(state.zone?.open || state.zone?.world);
            setShown(this.hintSepEl, interactiveHint);
            setShown(this.hintEl, interactiveHint);
            toggleClass(this.hintEl, "is-empty", !interactiveHint);
            if (interactiveHint) {
                const busy = Boolean(state.zone?.busy);
                setText(this.hintEl, travelHintText(busy));
                toggleClass(this.hintEl, "is-busy", busy);
            } else {
                toggleClass(this.hintEl, "is-busy", false);
                setText(this.hintEl, "");
            }

        }

        this.lastAnimating = animating;

        // Measure caption height only when settled so no forced synchronous layout occurs mid-morph.
        const captionKey = `${this.titleEl.textContent}:${layout.unitPx}:${showChrome ? 1 : 0}:${layout.viewW}`;
        if (!animating && captionKey !== this.captionKey) {
            const rowH = this.captionRow.offsetHeight;
            if (rowH > 0) {
                this.cachedCaptionH = rowH + 6;
                this.captionKey = captionKey;
            }
        }

        // Update top-right corner spacer at most ONCE per tier transition (grow immediately; shrink on settle)
        // instead of per-frame so adjacent HUD yields cleanly with zero per-frame layout reflows.
        if (!layout.threeTierActive) {
            this.committedSlotW = 0;
            this.committedSlotH = 0;
        } else {
            const targetSlotW = effectiveTargetTier === "large" ? 0 : Math.round(targetW);
            const targetSlotH = effectiveTargetTier === "large" ? 0 : Math.round(targetH + this.cachedCaptionH);
            if (!animating) {
                this.committedSlotW = targetSlotW;
                this.committedSlotH = targetSlotH;
            } else {
                if (targetSlotW > this.committedSlotW) this.committedSlotW = targetSlotW;
                if (targetSlotH > this.committedSlotH) this.committedSlotH = targetSlotH;
            }
        }

        return {
            active: true,
            ownsCorner: layout.threeTierActive,
            slotWidth: this.committedSlotW,
            slotHeight: this.committedSlotH,
            isLargeOrMorphing: this.open || this.largeBlend > 0.02,
        };
    }

    private buildData(state: WorldState, here: ZoneId): WorldMapRenderData {
        const openByZone: Partial<Record<ZoneId, number[]>> = {};
        if (!isSoloZone(here)) {
            for (const id of WORLD_COOP_ZONES) {
                if (id === here) openByZone[id] = state.zone?.open ?? [];
                else openByZone[id] = state.zone?.world?.[id] ?? [];
            }
        }
        const player = state.getPlayer();
        const playerPos = player ? { x: player.worldX, y: player.worldY, angle: player.worldAngle } : null;
        const tracked = state.story ? getTrackedText() : null;
        const parent = parentZone(here);
        const storyZone = parent ?? here;
        const openForStory = parent ? state.zone?.world?.[parent] : state.zone?.open;
        let selfForStory: { readonly x: number; readonly y: number } | null = playerPos;
        if (parent) {
            selfForStory = zoneOverview(parent).portals.find((p) => p.to === here) ?? null;
        }
        return {
            mode: "travel",
            steps: state.story?.steps,
            currentZone: here,
            currentCheckpoint: state.zone?.checkpoint ?? -1,
            atCheckpoint: Boolean(state.zone?.atCheckpoint),
            busy: Boolean(state.zone?.busy),
            openByZone,
            blinded: (state.selfEffectMask & EFFECT_BIT_BY_ID.blind) !== 0,
            player: playerPos,
            localMates: state.squad?.markers,
            awayMates: state.squad?.away,
            superMarkers: state.superMarkers,
            eyeMarkers: state.eyeMarkers,
            storyTargets: storyTargetPlaces(storyZone, state.story, openForStory, selfForStory),
            trackedText: tracked
                ? { id: tracked.place.id, zone: tracked.zone, x: tracked.place.x, y: tracked.place.y }
                : null,
        };
    }
}
