import {
    BASE_BODY_RADIUS,
    CORE_BY_ID,
    MAX_AIM_DEVIATION_DEG,
    WEAPON_BY_ID,
    angularDistanceDeg,
    computePlateArm,
    computePlateSectors,
    computeTurretPlacement,
    computeBarrelReach,
    computeWeaponBarrels,
    effectivePlateRadius,
    normalizeSignedAngleDeg,
    normalizeUnsignedAngleDeg,
    type BuildInfoRecord,
    type CoreId,
    type LoadoutWeapon,
    type Rarity,
    type WeaponId,
} from "../../../shared/src";
import { t } from "../i18n";
import { ColorId } from "../protocol/constants";
import { canvasEpoch, createTrackedCanvas, releaseCanvasBacking, watchDomCanvas } from "../render/canvasGuard";
import type { ColorPalette } from "../render/colors";
import { drawPreviewPart, previewParts } from "../render/geometry";
import { CANVAS_FONT } from "../render/textCache";

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const PI2 = Math.PI * 2;
const DRAG_THRESHOLD_PX = 3;
const LONG_PRESS_MS = 380;
const LONG_PRESS_SLOP_PX = 10;
const MIN_USER_ZOOM = 0.75;
const MAX_USER_ZOOM = 2.5;

export type CanvasDragMode = "mount" | "aim";

export interface HandleTooltipInfo {
    readonly index: number;
    readonly mode: CanvasDragMode;
    readonly mountDeg: number;
    readonly aimDeg?: number;
    /** Local X/Y in CSS px relative to the canvas element's top-left. */
    readonly canvasX: number;
    readonly canvasY: number;
}

export interface CanvasEditorState {
    readonly coreId: CoreId;
    readonly weapons: readonly LoadoutWeapon[];
    readonly selectedIndex: number | null;
    readonly partnerIndex: number | null;
    readonly overlapIndices: ReadonlySet<number>;
    readonly readonly: boolean;
    readonly symmetry: boolean;
    readonly dpr: number;
    readonly recoil: { angle: number; strength: number; color: string } | null;
    readonly maxAimDeviationDeg?: number;
}

export interface CanvasDropPreview {
    readonly kind: WeaponId;
    readonly rarity: Rarity;
    readonly mountDeg: number;
    readonly pairMountDeg?: number;
    readonly valid: boolean;
    readonly replaceIndex: number | null;
    readonly isBody: boolean;
}

export interface CanvasEditorCallbacks {
    onSelect: (index: number | null) => void;
    onDragStart: (index: number, mode: CanvasDragMode) => void;
    onDragMove: (index: number, mode: CanvasDragMode, rawAngleDeg: number, fine: boolean) => void;
    onDragEnd: () => void;
    onDragCancel?: () => void;
    onDragRemove?: (index: number) => void;
    onZoomChange?: (zoom: number) => void;
    onHandleTooltip?: (tip: HandleTooltipInfo | null) => void;
}

export interface WeaponHandleScreenInfo {
    readonly index: number;
    readonly kind: string;
    readonly mountClientX: number;
    readonly mountClientY: number;
    readonly barrelClientX: number;
    readonly barrelClientY: number;
    readonly muzzleClientX: number | null;
    readonly muzzleClientY: number | null;
}

interface BarrelHitGeometry {
    readonly index: number;
    readonly mountX: number;
    readonly mountY: number;
    readonly muzzleX: number | null;
    readonly muzzleY: number | null;
    readonly barrelMidX: number;
    readonly barrelMidY: number;
    readonly rects: readonly {
        readonly x: number;
        readonly y: number;
        readonly angle: number;
        readonly size: number;
        readonly width: number;
        readonly isTrapezoid: boolean;
    }[];
    readonly turretCircle?: { readonly x: number; readonly y: number; readonly r: number };
    /** The arc of a Shield Plate around the tank. */
    readonly plate?: { readonly radius: number; readonly angle: number; readonly half: number };
}

interface ActivePointerDrag {
    readonly pointerId: number;
    readonly index: number;
    readonly mode: CanvasDragMode;
    readonly downClientX: number;
    readonly downClientY: number;
    readonly angleOffsetDeg: number;
    started: boolean;
}

/**
 * Interactive Hangar weapon-mounting canvas editor.
 * Renders the tank via `previewParts` + `drawPreviewPart` (exact `shared` geometry) alongside
 * a 15° degree ring, per-weapon footprint arcs, overlap highlights, and draggable barrel / muzzle handles.
 */
export class HangarCanvasEditor {
    public readonly el: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D;
    private readonly resizeObserver: ResizeObserver;

    private cssW = 360;
    private cssH = 300;
    private cx = 180;
    private cy = 150;
    private baseScale = 0.85;
    private userZoom = 1;
    private scale = 0.85;
    private cachedRect: DOMRect | null = null;
    private hitGeomCache: { state: CanvasEditorState; scale: number; list: BarrelHitGeometry[] } | null = null;
    private gridCanvas: HTMLCanvasElement | null = null;
    private gridKey = "";

    private state: CanvasEditorState | null = null;
    private hoveredWeaponIndex: number | null = null;
    private hoveredMuzzle = false;
    private activeDrag: ActivePointerDrag | null = null;
    private draggingOut = false;
    private dropPreview: CanvasDropPreview | null = null;
    private readonly activePointers = new Map<number, { x: number; y: number }>();
    private pinchState: { startDist: number; startZoom: number } | null = null;
    private longPressTimer: ReturnType<typeof setTimeout> | null = null;
    private longPressPending: {
        pointerId: number;
        index: number;
        mode: CanvasDragMode;
        downX: number;
        downY: number;
    } | null = null;
    private activeTooltip: { pointerId: number; index: number; mode: CanvasDragMode } | null = null;

    public constructor(
        private readonly palette: ColorPalette,
        private readonly callbacks: CanvasEditorCallbacks
    ) {
        this.el = document.createElement("canvas");
        this.el.className = "hg-editor-canvas";
        this.el.dataset.zoom = "1.00";
        this.el.setAttribute("role", "application");
        this.el.setAttribute("aria-label", t("hangar.title"));
        this.ctx = this.el.getContext("2d")!;
        watchDomCanvas(this.el, () => this.draw());

        this.resizeObserver = new ResizeObserver(() => {
            this.syncCanvasSize();
            this.draw();
        });
        this.resizeObserver.observe(this.el);

        this.el.addEventListener("pointerdown", this.onPointerDown);
        this.el.addEventListener("pointermove", this.onPointerMove);
        this.el.addEventListener("pointerup", this.onPointerUp);
        this.el.addEventListener("pointercancel", this.onPointerCancel);
        this.el.addEventListener("pointerleave", this.onPointerLeave);
        this.el.addEventListener("contextmenu", this.onContextMenu);
    }

    public get isDragging(): boolean {
        return this.activeDrag !== null && this.activeDrag.started;
    }

    public getZoom(): number {
        return this.userZoom;
    }

    public setZoom(zoom: number): void {
        const clamped = Math.max(MIN_USER_ZOOM, Math.min(MAX_USER_ZOOM, Number.isFinite(zoom) ? zoom : 1));
        if (Math.abs(clamped - this.userZoom) < 1e-4) return;
        this.userZoom = clamped;
        this.scale = this.baseScale * this.userZoom;
        this.el.dataset.zoom = this.userZoom.toFixed(2);
        this.callbacks.onZoomChange?.(this.userZoom);
        this.draw();
    }

    public resetZoom(): void {
        this.pinchState = null;
        this.setZoom(1);
    }

    private clearLongPress(hideTooltip = true): void {
        if (this.longPressTimer !== null) {
            clearTimeout(this.longPressTimer);
            this.longPressTimer = null;
        }
        this.longPressPending = null;
        if (hideTooltip && this.activeTooltip) {
            this.activeTooltip = null;
            this.callbacks.onHandleTooltip?.(null);
        }
    }

    private emitTooltipForWeapon(index: number, mode: CanvasDragMode): void {
        if (!this.state) return;
        const w = this.state.weapons[index];
        if (!w || w.mount === undefined) return;
        const geoms = this.computeHitGeometries(this.state);
        const geom = geoms.find((g) => g.index === index);
        const wx =
            mode === "aim" && geom && geom.muzzleX !== null
                ? geom.muzzleX
                : geom
                  ? geom.barrelMidX
                  : 0;
        const wy =
            mode === "aim" && geom && geom.muzzleY !== null
                ? geom.muzzleY
                : geom
                  ? geom.barrelMidY
                  : 0;
        const canvasX = this.cx + wx * this.scale;
        const canvasY = this.cy + wy * this.scale;
        this.callbacks.onHandleTooltip?.({
            index,
            mode,
            mountDeg: w.mount,
            ...(w.aim !== undefined ? { aimDeg: w.aim } : {}),
            canvasX,
            canvasY,
        });
    }

    public cancelActiveDrag(): boolean {
        this.clearLongPress(true);
        this.pinchState = null;
        this.draggingOut = false;
        this.activePointers.clear();
        if (!this.activeDrag) return false;
        const pid = this.activeDrag.pointerId;
        this.activeDrag = null;
        try {
            if (this.el.hasPointerCapture(pid)) this.el.releasePointerCapture(pid);
        } catch {}
        this.updateCursor();
        this.draw();
        return true;
    }

    public setDropPreview(preview: CanvasDropPreview | null): void {
        this.dropPreview = preview;
        this.draw();
    }

    public getDialRadius(): number {
        const core = this.state ? CORE_BY_ID[this.state.coreId] : undefined;
        const r0 = BASE_BODY_RADIUS * (core?.sizeMul ?? 1);
        return Math.max(r0 + 82, 134);
    }

    public clientToWorldPoint(clientX: number, clientY: number): { wx: number; wy: number; inside: boolean } {
        const rect = this.el.getBoundingClientRect();
        const inside =
            clientX >= rect.left &&
            clientX <= rect.right &&
            clientY >= rect.top &&
            clientY <= rect.bottom;
        const { wx, wy } = this.clientToWorld(clientX, clientY);
        return { wx, wy, inside };
    }

    /** Hit-test mounted barrels/turrets/plates (excluding muzzle handles) at client coordinates. */
    public hitTestWeaponAtClient(clientX: number, clientY: number): number | null {
        if (!this.state) return null;
        const { wx, wy, inside } = this.clientToWorldPoint(clientX, clientY);
        if (!inside) return null;
        const geoms = this.computeHitGeometries(this.state);
        const pad = 7 / Math.max(0.25, this.scale);
        const ordered = [...geoms].reverse();
        for (const g of ordered) {
            if (g.turretCircle && Math.hypot(wx - g.turretCircle.x, wy - g.turretCircle.y) <= g.turretCircle.r + pad) {
                return g.index;
            }
            if (g.plate) {
                const off = Math.atan2(wy, wx) - g.plate.angle;
                if (
                    Math.abs(Math.hypot(wx, wy) - g.plate.radius) <= 6 + pad &&
                    Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) <= g.plate.half
                ) {
                    return g.index;
                }
            }
            for (const r of g.rects) {
                const dx = wx - r.x;
                const dy = wy - r.y;
                const cos = Math.cos(-r.angle);
                const sin = Math.sin(-r.angle);
                const lx = dx * cos - dy * sin;
                const ly = dx * sin + dy * cos;
                const hitWidth = r.isTrapezoid ? r.width * 1.38 : r.width;
                if (Math.abs(lx) <= r.size * 0.5 + pad && Math.abs(ly) <= hitWidth * 0.5 + pad) {
                    return g.index;
                }
            }
        }
        return null;
    }

    public render(state: CanvasEditorState): void {
        this.state = state;
        this.syncCanvasSize();
        this.draw();
        if (this.activeTooltip) {
            this.emitTooltipForWeapon(this.activeTooltip.index, this.activeTooltip.mode);
        }
    }

    /** Convert a tank-local base unit coordinate (R0 = 50 * sizeMul) to viewport client coordinates. */
    public worldToClient(wx: number, wy: number): { x: number; y: number } {
        const rect = this.el.getBoundingClientRect();
        return {
            x: rect.left + this.cx + wx * this.scale,
            y: rect.top + this.cy + wy * this.scale,
        };
    }

    /** Convert a mount angle (degrees) at given base radius into viewport client coordinates. */
    public angleToClient(angleDeg: number, radiusBaseUnits?: number): { x: number; y: number } {
        const core = this.state ? CORE_BY_ID[this.state.coreId] : undefined;
        const r = radiusBaseUnits ?? BASE_BODY_RADIUS * (core?.sizeMul ?? 1) + 45;
        const rad = angleDeg * DEG_TO_RAD;
        return this.worldToClient(Math.cos(rad) * r, Math.sin(rad) * r);
    }

    /** Return viewport coordinates of every mounted weapon's barrel midpoint and muzzle handle. */
    public getWeaponScreenHandles(): WeaponHandleScreenInfo[] {
        if (!this.state) return [];
        const hitList = this.computeHitGeometries(this.state);
        return hitList.map((g) => {
            const mountPt = this.worldToClient(g.mountX, g.mountY);
            const barrelPt = this.worldToClient(g.barrelMidX, g.barrelMidY);
            const muzzlePt =
                g.muzzleX !== null && g.muzzleY !== null ? this.worldToClient(g.muzzleX, g.muzzleY) : null;
            return {
                index: g.index,
                kind: this.state!.weapons[g.index]?.kind ?? "",
                mountClientX: mountPt.x,
                mountClientY: mountPt.y,
                barrelClientX: barrelPt.x,
                barrelClientY: barrelPt.y,
                muzzleClientX: muzzlePt ? muzzlePt.x : null,
                muzzleClientY: muzzlePt ? muzzlePt.y : null,
            };
        });
    }

    private syncCanvasSize(): void {
        const rect = this.el.getBoundingClientRect();
        if (rect.width > 10 && rect.height > 10) {
            this.cachedRect = rect;
            this.cssW = rect.width;
            this.cssH = rect.height;
        }
        const dpr = this.state?.dpr ?? (window.devicePixelRatio || 1);
        const bw = Math.max(1, Math.round(this.cssW * dpr));
        const bh = Math.max(1, Math.round(this.cssH * dpr));
        if (this.el.width !== bw) this.el.width = bw;
        if (this.el.height !== bh) this.el.height = bh;

        const core = this.state ? CORE_BY_ID[this.state.coreId] : undefined;
        const r0 = BASE_BODY_RADIUS * (core?.sizeMul ?? 1);
        const dialR = Math.max(r0 + 82, 134);
        this.cx = this.cssW * 0.5;
        this.cy = this.cssH * 0.5;
        // Target ring diameter ~85% of free canvas height on desktop while keeping top/bottom 270°/90° markers,
        // longest barrel muzzle handle, aim fan guide, and right-side "前 0°" badge strictly inside the canvas.
        const maxRingVert = Math.min(this.cssH * 0.425, this.cssH * 0.5 - 24);
        const maxRingHoriz = this.cssW * 0.5 - 78;
        const targetRingR = Math.max(24, Math.min(maxRingVert, maxRingHoriz));
        this.baseScale = targetRingR / dialR;
        this.scale = this.baseScale * this.userZoom;
    }

    private clientToWorld(clientX: number, clientY: number): { wx: number; wy: number } {
        const rect = this.cachedRect && this.cachedRect.width > 10 ? this.cachedRect : (this.cachedRect = this.el.getBoundingClientRect());
        const px = clientX - rect.left;
        const py = clientY - rect.top;
        return {
            wx: (px - this.cx) / this.scale,
            wy: (py - this.cy) / this.scale,
        };
    }

    private computeHitGeometries(state: CanvasEditorState): BarrelHitGeometry[] {
        if (this.hitGeomCache && this.hitGeomCache.state === state && Math.abs(this.hitGeomCache.scale - this.scale) < 1e-5) {
            return this.hitGeomCache.list;
        }
        const core = CORE_BY_ID[state.coreId];
        const sizeMul = core?.sizeMul ?? 1;
        const r0 = BASE_BODY_RADIUS * sizeMul;
        const out: BarrelHitGeometry[] = [];
        const sectors = computePlateSectors(state.weapons, combatMode);

        for (let i = 0; i < state.weapons.length; i++) {
            const w = state.weapons[i];
            const def = WEAPON_BY_ID[w.kind];
            if (!def || def.mountType === "body" || w.mount === undefined) continue;
            const rarityDef = def.rarities[w.rarity];
            if (!rarityDef) continue;

            const mountRad = w.mount * DEG_TO_RAD;
            const mountX = Math.cos(mountRad) * r0;
            const mountY = Math.sin(mountRad) * r0;

            if (def.plate) {
                const { middle, size, width } = computePlateArm(def.plate, sizeMul, state.coreId), sector = sectors.find((s) => s.weaponIndex === i);
                const barrelMidX = Math.cos(mountRad) * middle, barrelMidY = Math.sin(mountRad) * middle;
                out.push({
                    index: i, mountX, mountY, muzzleX: null, muzzleY: null, barrelMidX, barrelMidY,
                    rects: [{ x: barrelMidX, y: barrelMidY, angle: mountRad, size, width, isTrapezoid: false }],
                    ...(sector ? { plate: { radius: r0 * effectivePlateRadius(def.plate, state.coreId), angle: sector.centerDeg * DEG_TO_RAD, half: sector.halfDeg * DEG_TO_RAD } } : {}),
                });
                continue;
            }

            if (def.mountType === "turret") {
                const layer = rarityDef.barrels[0];
                if (!layer) continue;
                const p = computeTurretPlacement(w.mount, sizeMul);
                const bx = p.x + Math.cos(p.angleRad) * (layer.size * 0.5);
                const by = p.y + Math.sin(p.angleRad) * (layer.size * 0.5);
                out.push({
                    index: i,
                    mountX,
                    mountY,
                    muzzleX: null,
                    muzzleY: null,
                    barrelMidX: p.x,
                    barrelMidY: p.y,
                    rects: [
                        {
                            x: bx,
                            y: by,
                            angle: p.angleRad,
                            size: layer.size,
                            width: layer.width,
                            isTrapezoid: false,
                        },
                    ],
                    turretCircle: { x: p.x, y: p.y, r: 25 },
                });
                continue;
            }

            const placed = computeWeaponBarrels(w, sizeMul);
            if (placed.length === 0) continue;

            const rects: {
                x: number;
                y: number;
                angle: number;
                size: number;
                width: number;
                isTrapezoid: boolean;
            }[] = [];

            let maxTipAlong = 0;
            const placement = placed[0].placement;
            for (const { placement: pl, layer } of placed) {
                const bx = Math.cos(pl.angleRad) * (layer.size * 0.5 + pl.distance) - Math.sin(pl.angleRad) * pl.offset;
                const by = Math.sin(pl.angleRad) * (layer.size * 0.5 + pl.distance) + Math.cos(pl.angleRad) * pl.offset;
                const tipAlong = computeBarrelReach(def, layer) + pl.distance;
                if (tipAlong > maxTipAlong) maxTipAlong = tipAlong;
                rects.push({
                    x: bx,
                    y: by,
                    angle: pl.angleRad + (def.trapezoidDirection ?? 0),
                    size: layer.size,
                    width: layer.width,
                    isTrapezoid: Boolean(def.trapezoid),
                });
            }

            const muzzleAlong = maxTipAlong + 6 / Math.max(0.25, this.scale);
            const muzzleX =
                Math.cos(placement.angleRad) * muzzleAlong - Math.sin(placement.angleRad) * placement.offset;
            const muzzleY =
                Math.sin(placement.angleRad) * muzzleAlong + Math.cos(placement.angleRad) * placement.offset;

            const midAlong = maxTipAlong * 0.65;
            const barrelMidX =
                Math.cos(placement.angleRad) * midAlong - Math.sin(placement.angleRad) * placement.offset;
            const barrelMidY =
                Math.sin(placement.angleRad) * midAlong + Math.cos(placement.angleRad) * placement.offset;

            out.push({
                index: i,
                mountX,
                mountY,
                muzzleX,
                muzzleY,
                barrelMidX,
                barrelMidY,
                rects,
            });
        }

        this.hitGeomCache = { state, scale: this.scale, list: out };
        return out;
    }

    private hitTest(wx: number, wy: number): { mode: CanvasDragMode; index: number } | null {
        if (!this.state) return null;
        const geoms = this.computeHitGeometries(this.state);
        const pad = 7 / Math.max(0.25, this.scale);

        // 1. Prioritize muzzle aim handle on currently selected barrel weapon
        if (!this.state.readonly && this.state.selectedIndex !== null) {
            const selGeom = geoms.find((g) => g.index === this.state!.selectedIndex);
            if (selGeom && selGeom.muzzleX !== null && selGeom.muzzleY !== null) {
                const handleR = 14 / Math.max(0.25, this.scale);
                if (Math.hypot(wx - selGeom.muzzleX, wy - selGeom.muzzleY) <= handleR) {
                    return { mode: "aim", index: selGeom.index };
                }
            }
        }

        // 2. Test weapon barrels & turrets (prefer selected weapon first if overlapping, else reverse order)
        const ordered = [...geoms].reverse();
        if (this.state.selectedIndex !== null) {
            const selIdx = ordered.findIndex((g) => g.index === this.state!.selectedIndex);
            if (selIdx > 0) {
                const [sel] = ordered.splice(selIdx, 1);
                ordered.unshift(sel);
            }
        }

        for (const g of ordered) {
            if (g.turretCircle) {
                if (Math.hypot(wx - g.turretCircle.x, wy - g.turretCircle.y) <= g.turretCircle.r + pad) {
                    return { mode: "mount", index: g.index };
                }
            }
            if (g.plate) {
                const off = Math.atan2(wy, wx) - g.plate.angle;
                if (Math.abs(Math.hypot(wx, wy) - g.plate.radius) <= 6 + pad && Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) <= g.plate.half) {
                    return { mode: "mount", index: g.index };
                }
            }
            for (const r of g.rects) {
                const dx = wx - r.x;
                const dy = wy - r.y;
                const cos = Math.cos(-r.angle);
                const sin = Math.sin(-r.angle);
                const lx = dx * cos - dy * sin;
                const ly = dx * sin + dy * cos;
                const hitWidth = r.isTrapezoid ? r.width * 1.38 : r.width;
                if (Math.abs(lx) <= r.size * 0.5 + pad && Math.abs(ly) <= hitWidth * 0.5 + pad) {
                    return { mode: "mount", index: g.index };
                }
            }
        }

        // 3. Test footprint arcs along the outer degree ring (helpful when weapons are tucked or overlapping)
        const core = CORE_BY_ID[this.state.coreId];
        const r0 = BASE_BODY_RADIUS * (core?.sizeMul ?? 1);
        const dialR = Math.max(r0 + 82, 134);
        const dist = Math.hypot(wx, wy);
        if (Math.abs(dist - dialR) <= 12 / Math.max(0.25, this.scale)) {
            const ptrDeg = normalizeUnsignedAngleDeg(Math.atan2(wy, wx) * RAD_TO_DEG);
            for (const g of ordered) {
                const w = this.state.weapons[g.index];
                const def = WEAPON_BY_ID[w.kind];
                const fpArc = def?.rarities[w.rarity]?.footprint ?? 12;
                if (w.mount !== undefined && angularDistanceDeg(ptrDeg, w.mount) <= fpArc * 0.5 + 4) {
                    return { mode: "mount", index: g.index };
                }
            }
        }

        return null;
    }

    private updateCursor(): void {
        if (!this.state || this.state.readonly) {
            this.el.style.cursor = "default";
            return;
        }
        if (this.activeDrag) {
            this.el.style.cursor = "grabbing";
            return;
        }
        if (this.hoveredMuzzle || this.hoveredWeaponIndex !== null) {
            this.el.style.cursor = "grab";
            return;
        }
        this.el.style.cursor = "default";
    }

    private readonly onContextMenu = (e: Event): void => {
        e.preventDefault();
    };

    private getPinchDistance(): number {
        const pts = [...this.activePointers.values()];
        if (pts.length < 2) return 0;
        return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }

    private readonly onPointerDown = (e: PointerEvent): void => {
        if (e.button !== 0 || !this.state) return;
        this.cachedRect = this.el.getBoundingClientRect();

        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        // Second finger enters -> switch to two-finger pinch zoom and cancel single-finger drag / long-press
        if (this.activePointers.size >= 2) {
            this.clearLongPress(true);
            if (this.activeDrag) {
                const prev = this.activeDrag;
                this.activeDrag = null;
                if (prev.started) {
                    this.callbacks.onDragCancel?.();
                }
            }
            const startDist = Math.max(12, this.getPinchDistance());
            this.pinchState = { startDist, startZoom: this.userZoom };
            try {
                this.el.setPointerCapture(e.pointerId);
            } catch {}
            this.updateCursor();
            return;
        }

        const { wx, wy } = this.clientToWorld(e.clientX, e.clientY);
        const hit = this.hitTest(wx, wy);

        if (!hit) {
            this.clearLongPress(true);
            if (this.state.selectedIndex !== null) {
                this.callbacks.onSelect(null);
            }
            return;
        }

        const w = this.state.weapons[hit.index];
        if (!w || w.mount === undefined) return;

        // Schedule long-press angle readout on any mounted weapon handle (mount or muzzle)
        this.clearLongPress(true);
        this.longPressPending = {
            pointerId: e.pointerId,
            index: hit.index,
            mode: hit.mode,
            downX: e.clientX,
            downY: e.clientY,
        };
        this.longPressTimer = globalThis.setTimeout(() => {
            this.longPressTimer = null;
            if (!this.longPressPending || this.pinchState) return;
            const pending = this.longPressPending;
            this.longPressPending = null;
            this.activeTooltip = { pointerId: pending.pointerId, index: pending.index, mode: pending.mode };
            this.emitTooltipForWeapon(pending.index, pending.mode);
        }, LONG_PRESS_MS);

        if (this.state.readonly) {
            this.callbacks.onSelect(hit.index);
            try {
                this.el.setPointerCapture(e.pointerId);
            } catch {}
            return;
        }

        if (this.state.selectedIndex !== hit.index) {
            this.callbacks.onSelect(hit.index);
        }

        const ptrDeg = Math.atan2(wy, wx) * RAD_TO_DEG;
        const angleOffsetDeg = hit.mode === "mount" ? normalizeSignedAngleDeg(w.mount - ptrDeg) : 0;

        this.activeDrag = {
            pointerId: e.pointerId,
            index: hit.index,
            mode: hit.mode,
            downClientX: e.clientX,
            downClientY: e.clientY,
            angleOffsetDeg,
            started: hit.mode === "aim",
        };

        if (hit.mode === "aim") {
            this.callbacks.onDragStart(hit.index, "aim");
        }

        try {
            this.el.setPointerCapture(e.pointerId);
        } catch {}
        this.updateCursor();
    };

    private readonly onPointerMove = (e: PointerEvent): void => {
        if (!this.state) return;

        if (this.activePointers.has(e.pointerId)) {
            this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }

        if (this.pinchState) {
            if (this.activePointers.size >= 2) {
                const dist = this.getPinchDistance();
                if (dist > 4) {
                    this.setZoom(this.pinchState.startZoom * (dist / this.pinchState.startDist));
                }
            }
            return;
        }

        if (this.longPressPending && this.longPressPending.pointerId === e.pointerId) {
            if (Math.hypot(e.clientX - this.longPressPending.downX, e.clientY - this.longPressPending.downY) > LONG_PRESS_SLOP_PX) {
                this.clearLongPress(false);
            }
        }

        const { wx, wy } = this.clientToWorld(e.clientX, e.clientY);

        if (this.activeDrag && e.pointerId === this.activeDrag.pointerId) {
            const drag = this.activeDrag;
            if (!drag.started) {
                const threshold = e.pointerType === "touch" ? LONG_PRESS_SLOP_PX : DRAG_THRESHOLD_PX;
                if (Math.hypot(e.clientX - drag.downClientX, e.clientY - drag.downClientY) < threshold) {
                    return;
                }
                this.clearLongPress(false);
                drag.started = true;
                this.callbacks.onDragStart(drag.index, drag.mode);
            }

            if (drag.mode === "mount") {
                const dist = Math.hypot(wx, wy);
                const removeThreshold = this.getDialRadius() * 1.22;
                if (dist > removeThreshold) {
                    if (!this.draggingOut) {
                        this.draggingOut = true;
                        this.draw();
                    }
                    this.updateCursor();
                    return;
                }
                if (this.draggingOut) {
                    this.draggingOut = false;
                }
                const rawDeg = Math.atan2(wy, wx) * RAD_TO_DEG + drag.angleOffsetDeg;
                this.callbacks.onDragMove(drag.index, "mount", rawDeg, e.shiftKey);
            } else {
                const w = this.state.weapons[drag.index];
                if (w && w.mount !== undefined) {
                    const core = CORE_BY_ID[this.state.coreId];
                    const r0 = BASE_BODY_RADIUS * (core?.sizeMul ?? 1);
                    const mountRad = w.mount * DEG_TO_RAD;
                    const mx = Math.cos(mountRad) * r0;
                    const my = Math.sin(mountRad) * r0;
                    const rawAimDeg = Math.atan2(wy - my, wx - mx) * RAD_TO_DEG;
                    this.callbacks.onDragMove(drag.index, "aim", rawAimDeg, e.shiftKey);
                }
            }
            if (this.activeTooltip && this.activeTooltip.pointerId === e.pointerId) {
                this.emitTooltipForWeapon(this.activeTooltip.index, this.activeTooltip.mode);
            }
            this.updateCursor();
            return;
        }

        // Hover tracking (desktop fine pointers)
        if (e.pointerType === "touch") return;
        const hit = this.hitTest(wx, wy);
        const nextHoverIdx = hit ? hit.index : null;
        const nextHoverMuzzle = hit?.mode === "aim";
        if (nextHoverIdx !== this.hoveredWeaponIndex || nextHoverMuzzle !== this.hoveredMuzzle) {
            this.hoveredWeaponIndex = nextHoverIdx;
            this.hoveredMuzzle = nextHoverMuzzle;
            this.updateCursor();
            this.draw();
        }
    };

    private readonly onPointerUp = (e: PointerEvent): void => {
        this.activePointers.delete(e.pointerId);
        if (this.longPressPending?.pointerId === e.pointerId || this.activeTooltip?.pointerId === e.pointerId) {
            this.clearLongPress(true);
        }
        try {
            if (this.el.hasPointerCapture(e.pointerId)) this.el.releasePointerCapture(e.pointerId);
        } catch {}

        if (this.pinchState) {
            if (this.activePointers.size < 2) {
                this.pinchState = null;
            }
            return;
        }

        if (!this.activeDrag || e.pointerId !== this.activeDrag.pointerId) return;
        const wasStarted = this.activeDrag.started;
        const dragIdx = this.activeDrag.index;
        const wasOut = this.draggingOut;
        this.draggingOut = false;
        this.activeDrag = null;
        if (wasStarted && wasOut && this.callbacks.onDragRemove) {
            this.callbacks.onDragCancel?.();
            this.callbacks.onDragRemove(dragIdx);
        } else if (wasStarted) {
            this.callbacks.onDragEnd();
        }
        this.updateCursor();
        this.draw();
    };

    private readonly onPointerCancel = (e: PointerEvent): void => {
        this.activePointers.delete(e.pointerId);
        if (this.longPressPending?.pointerId === e.pointerId || this.activeTooltip?.pointerId === e.pointerId) {
            this.clearLongPress(true);
        }
        if (this.pinchState && this.activePointers.size < 2) {
            this.pinchState = null;
        }
        if (!this.activeDrag || e.pointerId !== this.activeDrag.pointerId) return;
        const wasStarted = this.activeDrag.started;
        this.draggingOut = false;
        this.activeDrag = null;
        if (wasStarted) {
            if (this.callbacks.onDragCancel) this.callbacks.onDragCancel();
            else this.callbacks.onDragEnd();
        }
        this.updateCursor();
        this.draw();
    };

    private readonly onPointerLeave = (): void => {
        if (this.activeDrag) return;
        if (this.hoveredWeaponIndex !== null || this.hoveredMuzzle) {
            this.hoveredWeaponIndex = null;
            this.hoveredMuzzle = false;
            this.updateCursor();
            this.draw();
        }
    };

    private draw(): void {
        const state = this.state;
        const ctx = this.ctx;
        const dpr = state?.dpr ?? (window.devicePixelRatio || 1);

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.el.width, this.el.height);
        if (!state) return;

        const core = CORE_BY_ID[state.coreId];
        const sizeMul = core?.sizeMul ?? 1;
        const r0 = BASE_BODY_RADIUS * sizeMul;
        const dialR = Math.max(r0 + 82, 134);
        const showGuides = state.selectedIndex !== null || this.isDragging || Boolean(this.dropPreview);

        // 0. Subtle diep 22px grid blitted from cached offscreen bitmap (no per-frame 100-line stroke pass)
        const grid = this.ensureGridBitmap(this.el.width, this.el.height, dpr);
        ctx.drawImage(grid, 0, 0);

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        // 1. Symmetry horizontal axis (0°–180°), only while guides are active
        if (showGuides && state.symmetry && !state.readonly) {
            ctx.save();
            ctx.strokeStyle = "rgba(0, 144, 182, 0.34)";
            ctx.lineWidth = 1.5;
            ctx.setLineDash([6, 5]);
            ctx.beginPath();
            ctx.moveTo(this.cx - (dialR + 12) * this.scale, this.cy);
            ctx.lineTo(this.cx + (dialR + 12) * this.scale, this.cy);
            ctx.stroke();
            ctx.restore();
        }

        // 2. Outer ring: calm ring + front badge at idle; ticks & degree numbers when editing
        this.drawDegreeRing(ctx, dialR, showGuides);

        // 3. Mounting circle R0 (only when guides are active)
        if (showGuides) {
            const hasTurret = state.weapons.some((w) => WEAPON_BY_ID[w.kind]?.mountType === "turret");
            ctx.save();
            ctx.strokeStyle = "rgba(45, 54, 64, 0.32)";
            ctx.lineWidth = 1.4;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.arc(this.cx, this.cy, r0 * this.scale, 0, PI2);
            ctx.stroke();
            if (hasTurret) {
                ctx.strokeStyle = "rgba(85, 96, 110, 0.28)";
                ctx.beginPath();
                ctx.arc(this.cx, this.cy, r0 * 0.8 * this.scale, 0, PI2);
                ctx.stroke();
            }
            ctx.restore();
        }

        // 4. Aim ±45° (±60° with Gimbal) fan guide behind the selected barrel weapon
        if (!state.readonly && state.selectedIndex !== null && !this.draggingOut && !this.dropPreview) {
            const selW = state.weapons[state.selectedIndex];
            const selDef = selW ? WEAPON_BY_ID[selW.kind] : undefined;
            if (selW && selDef?.mountType === "barrel" && selW.mount !== undefined) {
                this.drawAimFanGuide(ctx, selW, r0, state.maxAimDeviationDeg ?? MAX_AIM_DEVIATION_DEG);
            }
        }

        // 5. Real tank preview using shared geometry (`previewParts` + `drawPreviewPart`)
        const build: BuildInfoRecord = {
            buildId: -1,
            core: state.coreId,
            weapons: state.weapons.map((w) => ({
                kind: w.kind,
                rarity: w.rarity,
                ...(w.mount !== undefined ? { mount: normalizeUnsignedAngleDeg(w.mount) } : {}),
                ...(w.aim !== undefined ? { aim: normalizeUnsignedAngleDeg(w.aim) } : {}),
            })),
        };
        const parts = previewParts(build, ColorId.Tank);
        const hullIdx = parts.findIndex((p) => !p.above && p.sides === 1 && p.x === 0 && p.y === 0 && p.color === ColorId.Tank);
        const underParts = hullIdx >= 0 ? parts.slice(0, hullIdx) : parts;
        const hullAndAboveParts = hullIdx >= 0 ? parts.slice(hullIdx) : [];

        const drawPartList = (list: typeof parts, alpha = 1) => {
            ctx.save();
            if (alpha < 1) ctx.globalAlpha = alpha;
            for (const p of list) {
                ctx.save();
                ctx.translate(this.cx + p.x * this.scale, this.cy + p.y * this.scale);
                ctx.rotate(p.angle);
                drawPreviewPart(ctx, p, this.palette, this.scale);
                ctx.restore();
            }
            ctx.restore();
        };

        drawPartList(underParts);

        // Ghost barrel(s) under the hull when dragging a barrel cell onto free ring space
        if (this.dropPreview && !this.dropPreview.isBody && this.dropPreview.replaceIndex === null) {
            this.drawDropGhostBarrels(ctx, state.coreId, this.dropPreview);
        }

        // 6. Highlight outlines for hovered / selected / partner / overlapping / drop-replace weapons (under hull)
        const geoms = this.computeHitGeometries(state);
        const dropReplaceIdx = this.dropPreview?.replaceIndex ?? null;
        const dropPartnerIdx =
            dropReplaceIdx !== null && this.dropPreview?.pairMountDeg !== undefined
                ? state.weapons.findIndex(
                      (w, idx) =>
                          idx !== dropReplaceIdx &&
                          w.mount !== undefined &&
                          normalizeUnsignedAngleDeg(w.mount) === this.dropPreview!.pairMountDeg
                  )
                : null;
        for (const g of geoms) {
            const isOverlap = state.overlapIndices.has(g.index);
            const isSelected = state.selectedIndex === g.index;
            const isPartner = state.partnerIndex === g.index;
            const isHovered = !this.dropPreview && this.hoveredWeaponIndex === g.index;
            const isRemoving = this.draggingOut && (isSelected || isPartner);
            const isDropTarget = dropReplaceIdx === g.index || dropPartnerIdx === g.index;
            if (!isOverlap && !isSelected && !isPartner && !isHovered && !isDropTarget) continue;

            const strokeColor = isDropTarget
                ? this.dropPreview!.valid
                    ? "#00e16e"
                    : "#f14e54"
                : isRemoving || isOverlap
                  ? "#f14e54"
                  : isSelected
                    ? "#ffd53d"
                    : isPartner
                      ? "#35d4ff"
                      : "rgba(255, 255, 255, 0.85)";
            const lw = isSelected || isOverlap || isDropTarget || isRemoving ? 3.4 : 2.4;

            ctx.save();
            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = lw;
            if (isRemoving) ctx.setLineDash([5, 4]);
            for (const r of g.rects) {
                ctx.save();
                ctx.translate(this.cx + r.x * this.scale, this.cy + r.y * this.scale);
                ctx.rotate(r.angle);
                const hx = r.size * 0.5 * this.scale;
                const hy = r.width * 0.5 * this.scale;
                ctx.beginPath();
                if (!r.isTrapezoid) {
                    ctx.rect(-hx, -hy, r.size * this.scale, r.width * this.scale);
                } else {
                    const hyW = hy * 1.75;
                    ctx.moveTo(-hx, -hy);
                    ctx.lineTo(hx, -hyW);
                    ctx.lineTo(hx, hyW);
                    ctx.lineTo(-hx, hy);
                    ctx.closePath();
                }
                ctx.stroke();
                ctx.restore();
            }
            if (g.plate) {
                const { radius, angle, half } = g.plate;
                ctx.beginPath();
                ctx.arc(this.cx, this.cy, (radius + 9) * this.scale, angle - half, angle + half);
                ctx.arc(this.cx, this.cy, (radius - 9) * this.scale, angle + half, angle - half, true);
                ctx.closePath();
                ctx.stroke();
            }
            if (g.turretCircle) {
                ctx.beginPath();
                ctx.arc(
                    this.cx + g.turretCircle.x * this.scale,
                    this.cy + g.turretCircle.y * this.scale,
                    g.turretCircle.r * this.scale,
                    0,
                    PI2
                );
                ctx.stroke();
            }
            ctx.restore();
        }

        // Draw tank hull and core emblem cleanly above barrel roots & outlines
        drawPartList(hullAndAboveParts);

        // Highlight hull ring when dragging a body functional piece over the tank
        if (this.dropPreview?.isBody) {
            ctx.save();
            ctx.strokeStyle = this.dropPreview.valid ? "#00e16e" : "#f14e54";
            ctx.lineWidth = 4;
            ctx.setLineDash([7, 5]);
            ctx.beginPath();
            ctx.arc(this.cx, this.cy, (r0 + 10) * this.scale, 0, PI2);
            ctx.stroke();
            ctx.restore();
        }

        // 7. Footprint arcs along the outer ring (all when guides shown; overlaps only when idle)
        if (showGuides || state.overlapIndices.size > 0) {
            this.drawFootprintArcs(ctx, state, r0, dialR, showGuides);
        }

        // Drop preview arc on the outer ring + replace/invalid indicator
        if (this.dropPreview && !this.dropPreview.isBody) {
            this.drawDropPreviewArcs(ctx, this.dropPreview, r0, dialR);
        }

        // Drag-out-of-ring removal feedback
        if (this.draggingOut) {
            this.drawRemoveOutBanner(ctx, dialR);
        }

        if (state.recoil) this.drawRecoil(ctx, state.recoil, r0 * this.scale);

        // Front indicator at 0° drawn on top of barrels so 0° cannons never occlude it
        this.drawFrontBadge(ctx, dialR, showGuides);

        // 8. Muzzle aim handle on selected barrel weapon
        if (!state.readonly && state.selectedIndex !== null && !this.draggingOut && !this.dropPreview) {
            const selGeom = geoms.find((g) => g.index === state.selectedIndex);
            if (selGeom && selGeom.muzzleX !== null && selGeom.muzzleY !== null) {
                this.drawMuzzleHandle(ctx, selGeom);
            }
        }
    }

    /** Draw over barrel outlines, leaving the selected muzzle handle on top. */
    private drawRecoil(ctx: CanvasRenderingContext2D, { angle, strength, color }: NonNullable<CanvasEditorState["recoil"]>, radius: number): void {
        const length = radius * (.4 + .7 * Math.min(1, strength / 600));
        const head = Math.min(length * .55, Math.max(7, radius * .3));
        const shaft = head * .26;
        ctx.save();
        ctx.translate(this.cx, this.cy);
        ctx.rotate(angle);
        ctx.translate(radius, 0);
        ctx.beginPath();
        ctx.moveTo(0, -shaft);
        ctx.lineTo(length - head, -shaft);
        ctx.lineTo(length - head, -head * .7);
        ctx.lineTo(length, 0);
        ctx.lineTo(length - head, head * .7);
        ctx.lineTo(length - head, shaft);
        ctx.lineTo(0, shaft);
        ctx.closePath();
        ctx.strokeStyle = "#30353b";
        ctx.lineWidth = Math.max(2.5, radius * .08);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.fill();
        ctx.restore();
    }

    private drawDegreeRing(ctx: CanvasRenderingContext2D, dialR: number, showGuides: boolean): void {
        const radiusPx = dialR * this.scale;

        ctx.save();
        ctx.strokeStyle = showGuides ? "rgba(48, 56, 66, 0.3)" : "rgba(48, 56, 66, 0.22)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, radiusPx, 0, PI2);
        ctx.stroke();

        if (showGuides) {
            // 15° ticks around 360°
            for (let deg = 0; deg < 360; deg += 15) {
                const rad = deg * DEG_TO_RAD;
                const isCardinal = deg % 90 === 0;
                const isMajor = deg % 45 === 0;
                const tickLen = isCardinal ? 9 : isMajor ? 6.5 : 4;
                const inner = radiusPx - tickLen * 0.4;
                const outer = radiusPx + tickLen * 0.6;
                ctx.strokeStyle =
                    deg === 0
                        ? "#0090b6"
                        : isCardinal
                          ? "rgba(42, 48, 56, 0.68)"
                          : isMajor
                            ? "rgba(42, 48, 56, 0.45)"
                            : "rgba(42, 48, 56, 0.28)";
                ctx.lineWidth = isCardinal ? 2 : 1.25;
                ctx.beginPath();
                ctx.moveTo(this.cx + Math.cos(rad) * inner, this.cy + Math.sin(rad) * inner);
                ctx.lineTo(this.cx + Math.cos(rad) * outer, this.cy + Math.sin(rad) * outer);
                ctx.stroke();
            }
        } else {
            // Subtle front pointer tick at 0° when calm/idle
            ctx.strokeStyle = "rgba(0, 144, 182, 0.65)";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(this.cx + radiusPx - 4, this.cy);
            ctx.lineTo(this.cx + radiusPx + 5, this.cy);
            ctx.stroke();
        }

        if (showGuides) {
            // 90° / 180° / 270° degree markers
            ctx.font = `700 11px ${CANVAS_FONT}`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            const cardinals: readonly [number, number, number][] = [
                [90, 0, radiusPx + 15],
                [180, -(radiusPx + 20), 0],
                [270, 0, -(radiusPx + 15)],
            ];
            for (const [deg, dx, dy] of cardinals) {
                const label = `${deg}°`;
                ctx.lineWidth = 2.5;
                ctx.strokeStyle = "rgba(255, 255, 255, 0.78)";
                ctx.strokeText(label, this.cx + dx, this.cy + dy);
                ctx.fillStyle = "#48505a";
                ctx.fillText(label, this.cx + dx, this.cy + dy);
            }
        }

        ctx.restore();
    }

    private drawFrontBadge(ctx: CanvasRenderingContext2D, dialR: number, showGuides: boolean): void {
        const radiusPx = dialR * this.scale;
        ctx.save();
        const frontLabel = showGuides ? `${t("hangar.canvasFront")} 0°` : t("hangar.canvasFront");
        ctx.font = `700 12px ${CANVAS_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const labelW = Math.max(showGuides ? 44 : 26, ctx.measureText(frontLabel).width + 12);
        const labelH = 20;
        const maxFrontX = this.cssW - 6 - labelW * 0.5;
        const frontX = Math.min(maxFrontX, this.cx + radiusPx + 16 + labelW * 0.5);
        const frontY = this.cy;
        ctx.fillStyle = showGuides ? "#00b2e1" : "#707780";
        ctx.strokeStyle = showGuides ? "#0090b6" : "#5a6068";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(frontX - labelW * 0.5, frontY - labelH * 0.5, labelW, labelH, 5);
        ctx.fill();
        ctx.stroke();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = "#222222";
        ctx.strokeText(frontLabel, frontX, frontY + 0.5);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(frontLabel, frontX, frontY + 0.5);
        ctx.restore();
    }

    private drawDropGhostBarrels(ctx: CanvasRenderingContext2D, coreId: CoreId, preview: CanvasDropPreview): void {
        const def = WEAPON_BY_ID[preview.kind];
        if (!def) return;
        const makeW = (mount: number): LoadoutWeapon =>
            def.mountType === "barrel"
                ? { kind: preview.kind, rarity: preview.rarity, mount, aim: mount }
                : { kind: preview.kind, rarity: preview.rarity, mount };
        const ghostWeapons = [makeW(preview.mountDeg)];
        if (preview.pairMountDeg !== undefined) ghostWeapons.push(makeW(preview.pairMountDeg));

        const parts = previewParts({ buildId: -999, core: coreId, weapons: ghostWeapons }, ColorId.Tank);
        const ghostParts = parts.filter(
            (p) => !p.above && !(p.sides === 1 && p.x === 0 && p.y === 0 && p.color === ColorId.Tank)
        );
        ctx.save();
        ctx.globalAlpha = preview.valid ? 0.62 : 0.48;
        for (const p of ghostParts) {
            ctx.save();
            ctx.translate(this.cx + p.x * this.scale, this.cy + p.y * this.scale);
            ctx.rotate(p.angle);
            drawPreviewPart(ctx, p, this.palette, this.scale);
            ctx.restore();
        }
        ctx.restore();
    }

    private drawDropPreviewArcs(
        ctx: CanvasRenderingContext2D,
        preview: CanvasDropPreview,
        r0: number,
        dialR: number
    ): void {
        const def = WEAPON_BY_ID[preview.kind];
        const footprint = def?.rarities[preview.rarity]?.footprint ?? 12;
        const arcR = dialR * this.scale;
        const color = preview.valid ? "#00e16e" : "#f14e54";
        const mounts = preview.pairMountDeg !== undefined ? [preview.mountDeg, preview.pairMountDeg] : [preview.mountDeg];

        ctx.save();
        for (const mount of mounts) {
            const mountRad = mount * DEG_TO_RAD;
            const startRad = (mount - footprint * 0.5) * DEG_TO_RAD;
            const endRad = (mount + footprint * 0.5) * DEG_TO_RAD;

            ctx.strokeStyle = color;
            ctx.lineWidth = 1.8;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(this.cx + Math.cos(mountRad) * r0 * this.scale, this.cy + Math.sin(mountRad) * r0 * this.scale);
            ctx.lineTo(this.cx + Math.cos(mountRad) * arcR, this.cy + Math.sin(mountRad) * arcR);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.strokeStyle = "rgba(25, 30, 36, 0.78)";
            ctx.lineWidth = 10;
            ctx.beginPath();
            ctx.arc(this.cx, this.cy, arcR, startRad, endRad);
            ctx.stroke();

            ctx.strokeStyle = color;
            ctx.lineWidth = 6.2;
            ctx.beginPath();
            ctx.arc(this.cx, this.cy, arcR, startRad, endRad);
            ctx.stroke();
        }
        ctx.restore();
    }

    private drawRemoveOutBanner(ctx: CanvasRenderingContext2D, dialR: number): void {
        const radiusPx = dialR * 1.15 * this.scale;
        ctx.save();
        ctx.strokeStyle = "rgba(241, 78, 84, 0.78)";
        ctx.lineWidth = 2.4;
        ctx.setLineDash([7, 5]);
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, radiusPx, 0, PI2);
        ctx.stroke();
        ctx.setLineDash([]);

        const label = t("hangar.dropToRemove");
        ctx.font = `700 13px ${CANVAS_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const w = ctx.measureText(label).width + 20;
        const h = 26;
        const bx = this.cx;
        const by = Math.min(this.cssH - 18, this.cy + radiusPx + 4);
        ctx.fillStyle = "#ba5555";
        ctx.strokeStyle = "#974545";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(bx - w * 0.5, by - h * 0.5, w, h, 6);
        ctx.fill();
        ctx.stroke();
        ctx.lineWidth = 2.8;
        ctx.strokeStyle = "#222222";
        ctx.strokeText(label, bx, by + 0.5);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(label, bx, by + 0.5);
        ctx.restore();
    }

    private drawAimFanGuide(ctx: CanvasRenderingContext2D, weapon: LoadoutWeapon, r0: number, maxAimDeg: number = MAX_AIM_DEVIATION_DEG): void {
        if (weapon.mount === undefined) return;
        const mountRad = weapon.mount * DEG_TO_RAD;
        const mx = this.cx + Math.cos(mountRad) * r0 * this.scale;
        const my = this.cy + Math.sin(mountRad) * r0 * this.scale;
        const fanR = 96 * this.scale;
        const halfArc = maxAimDeg * DEG_TO_RAD;
        const isDraggingAim = this.activeDrag?.mode === "aim";

        ctx.save();
        ctx.fillStyle = isDraggingAim ? "rgba(0, 178, 225, 0.22)" : "rgba(0, 178, 225, 0.11)";
        ctx.strokeStyle = isDraggingAim ? "rgba(0, 144, 182, 0.72)" : "rgba(0, 144, 182, 0.38)";
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(mx, my);
        ctx.arc(mx, my, fanR, mountRad - halfArc, mountRad + halfArc);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }

    private drawFootprintArcs(
        ctx: CanvasRenderingContext2D,
        state: CanvasEditorState,
        r0: number,
        dialR: number,
        showAll: boolean
    ): void {
        const arcR = dialR * this.scale;

        for (let i = 0; i < state.weapons.length; i++) {
            const w = state.weapons[i];
            const def = WEAPON_BY_ID[w.kind];
            if (!def || def.mountType === "body" || w.mount === undefined) continue;
            const rarityDef = def.rarities[w.rarity];
            const footprint = rarityDef?.footprint ?? 12;

            const isOverlap = state.overlapIndices.has(i);
            const isSelected = state.selectedIndex === i;
            const isPartner = state.partnerIndex === i;
            if (!showAll && !isOverlap) continue;

            const startRad = (w.mount - footprint * 0.5) * DEG_TO_RAD;
            const endRad = (w.mount + footprint * 0.5) * DEG_TO_RAD;
            const mountRad = w.mount * DEG_TO_RAD;

            ctx.save();
            // Radial mount ray connecting hull mount point to its footprint arc on the degree ring
            if (isSelected || isPartner || isOverlap) {
                ctx.strokeStyle = isOverlap
                    ? "rgba(241, 78, 84, 0.72)"
                    : isSelected
                      ? "rgba(255, 200, 40, 0.85)"
                      : "rgba(53, 212, 255, 0.65)";
                ctx.lineWidth = isSelected ? 1.8 : 1.3;
                ctx.setLineDash([4, 3]);
                ctx.beginPath();
                ctx.moveTo(this.cx + Math.cos(mountRad) * r0 * this.scale, this.cy + Math.sin(mountRad) * r0 * this.scale);
                ctx.lineTo(this.cx + Math.cos(mountRad) * arcR, this.cy + Math.sin(mountRad) * arcR);
                ctx.stroke();
                ctx.setLineDash([]);
            }

            // Dark casing under footprint arc on the degree ring
            ctx.strokeStyle = "rgba(25, 30, 36, 0.7)";
            ctx.lineWidth = isSelected || isOverlap ? 9 : 6.5;
            ctx.beginPath();
            ctx.arc(this.cx, this.cy, arcR, startRad, endRad);
            ctx.stroke();

            ctx.strokeStyle = isOverlap
                ? "#f14e54"
                : isSelected
                  ? "#ffd53d"
                  : isPartner
                    ? "#35d4ff"
                    : "#00a6d4";
            ctx.lineWidth = isSelected || isOverlap ? 5.8 : 3.8;
            ctx.beginPath();
            ctx.arc(this.cx, this.cy, arcR, startRad, endRad);
            ctx.stroke();

            // Mount pin on the hull circumference R0 for selected / overlapping weapons
            if (isSelected || isOverlap) {
                const pinX = this.cx + Math.cos(mountRad) * r0 * this.scale;
                const pinY = this.cy + Math.sin(mountRad) * r0 * this.scale;
                ctx.fillStyle = isOverlap ? "#f14e54" : "#ffd53d";
                ctx.strokeStyle = "#2b2f35";
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(pinX, pinY, 4.5, 0, PI2);
                ctx.fill();
                ctx.stroke();
            }
            ctx.restore();
        }
    }

    private drawMuzzleHandle(ctx: CanvasRenderingContext2D, geom: BarrelHitGeometry): void {
        if (geom.muzzleX === null || geom.muzzleY === null) return;
        const hx = this.cx + geom.muzzleX * this.scale;
        const hy = this.cy + geom.muzzleY * this.scale;
        const isActive = this.activeDrag?.mode === "aim";
        const r = isActive ? 9.5 : this.hoveredMuzzle ? 9 : 7.5;

        ctx.save();
        // Subtle tether from mount pin to muzzle handle while aiming
        if (isActive) {
            ctx.strokeStyle = "rgba(255, 213, 61, 0.85)";
            ctx.lineWidth = 2;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(this.cx + geom.mountX * this.scale, this.cy + geom.mountY * this.scale);
            ctx.lineTo(hx, hy);
            ctx.stroke();
            ctx.setLineDash([]);
        }

        // Tactile handle knob
        ctx.fillStyle = isActive || this.hoveredMuzzle ? "#ffd53d" : "#00b2e1";
        ctx.strokeStyle = "#2b2f35";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(hx, hy, r, 0, PI2);
        ctx.fill();
        ctx.stroke();

        // Crisp inner dot
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(hx, hy, 2.6, 0, PI2);
        ctx.fill();
        ctx.restore();
    }

    private ensureGridBitmap(bw: number, bh: number, dpr: number): HTMLCanvasElement {
        const key = `${canvasEpoch()}|${bw}|${bh}|${dpr.toFixed(3)}|${Math.round(this.cx * 2)}|${Math.round(this.cy * 2)}`;
        if (this.gridCanvas && this.gridKey === key) return this.gridCanvas;
        if (this.gridCanvas) releaseCanvasBacking(this.gridCanvas);
        const c = createTrackedCanvas(Math.max(1, bw), Math.max(1, bh));
        const gctx = c.getContext("2d")!;
        gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        gctx.strokeStyle = "rgba(0, 0, 0, 0.055)";
        gctx.lineWidth = 1;
        gctx.beginPath();
        const step = 22;
        for (let x = ((this.cx % step) + step) % step; x < this.cssW; x += step) {
            const px = Math.round(x) + 0.5;
            gctx.moveTo(px, 0);
            gctx.lineTo(px, this.cssH);
        }
        for (let y = ((this.cy % step) + step) % step; y < this.cssH; y += step) {
            const py = Math.round(y) + 0.5;
            gctx.moveTo(0, py);
            gctx.lineTo(this.cssW, py);
        }
        gctx.stroke();
        this.gridCanvas = c;
        this.gridKey = key;
        return c;
    }

    public destroy(): void {
        this.clearLongPress(true);
        if (this.gridCanvas) {
            releaseCanvasBacking(this.gridCanvas);
            this.gridCanvas = null;
            this.gridKey = "";
        }
        this.resizeObserver.disconnect();
        this.el.removeEventListener("pointerdown", this.onPointerDown);
        this.el.removeEventListener("pointermove", this.onPointerMove);
        this.el.removeEventListener("pointerup", this.onPointerUp);
        this.el.removeEventListener("pointercancel", this.onPointerCancel);
        this.el.removeEventListener("pointerleave", this.onPointerLeave);
        this.el.removeEventListener("contextmenu", this.onContextMenu);
    }
}
import { combatMode } from "../combat";
