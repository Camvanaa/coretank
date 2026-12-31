import { EXPEDITION, parentZone } from "../../../../shared/src/catalog/expedition";
import { zoneOpen } from "../../../../shared/src/story";
import type { ZoneId } from "../../../../shared/src/layeredMap";
import { account } from "../../account";
import { getTrackedText } from "../../hud/storyState";
import { checkpointName } from "../../hud/waypoints";
import { WORLD_COOP_ZONES, effectiveStartCheckpoint } from "../../hud/worldMapMath";
import { WorldMapView, buildWorldMapLegend, type WorldMapRenderData } from "../../hud/worldMapView";
import { t, type MessageKey } from "../../i18n";
import { closeButton, el, isTouch, setText, toggleClass } from "../arena/dom";
import { openOverlay, type Overlay } from "../overlay";
import { button } from "./parts";

export interface StartMapPickerOptions {
    /** Currently focused/selected co-op region. */
    readonly zone: ZoneId;
    /** Currently effective starting checkpoint index in `zone`. */
    readonly checkpoint: number;
    /** Active core unit level (gates checkpoints above it). */
    readonly unitLevel: number;
    /** Non-null for a squad member: only checkpoints inside this region can be picked. */
    readonly lockedZone: ZoneId | null;
    /** Called when an eligible checkpoint is clicked. */
    readonly onPick: (zone: ZoneId, checkpoint: number) => void;
    /** Called after the picker closes. */
    readonly onClose?: () => void;
}

/**
 * Home-page starting-checkpoint picker built on the same `WorldMapView` as the in-game world map.
 * Uses `openOverlay` so Escape closes it and lobby keyboard shortcuts pause while open.
 */
export class StartMapPicker {
    private readonly titleEl = el("h2", "zm-title ol");
    private readonly hintEl = el("div", "zm-hint ol-thin");
    private readonly wholeBtn: HTMLButtonElement;
    private readonly diffBtn: HTMLButtonElement;
    private readonly closeBtn: HTMLButtonElement;
    private readonly stage: HTMLElement;
    private readonly mapView: WorldMapView;
    private readonly legend = el("div", "zm-legend");
    private readonly panel: HTMLElement;
    private readonly root: HTMLElement;

    private overlay: Overlay | null = null;
    private opts: StartMapPickerOptions | null = null;
    private lastSyncKey = "";
    private legendKey = "";
    private readonly onResize = () => this.render();

    public constructor() {
        this.wholeBtn = button("zm-btn ol-thin", () => {
            this.mapView.fitWholeWorld();
            this.legendKey = "";
            this.render();
        }, [t("map.wholeWorld")]);

        this.diffBtn = button("zm-btn zm-diff ol-thin", () => {
            const mode = this.mapView.toggleViewMode();
            this.diffBtn.setAttribute("aria-pressed", String(mode === "difficulty"));
            toggleClass(this.diffBtn, "is-active", mode === "difficulty");
            this.legendKey = "";
            this.render();
        }, [t("map.difficulty")]);
        this.diffBtn.setAttribute("aria-pressed", "false");

        this.closeBtn = closeButton("zm-btn zm-close", () => this.close());
        this.closeBtn.setAttribute("aria-label", t("map.close"));
        this.closeBtn.title = t("map.close");

        const headTop = el("div", "zm-head-top", {}, [
            this.titleEl,
            el("div", "zm-actions", {}, [this.wholeBtn, this.diffBtn, this.closeBtn]),
        ]);
        const head = el("header", "zm-head", {}, [headTop, this.hintEl]);

        this.mapView = new WorldMapView(
            (zone, checkpoint) => {
                const pick = this.opts?.onPick;
                this.close();
                pick?.(zone, checkpoint);
            },
            () => this.syncLegend()
        );
        this.stage = el("div", "zm-stage", {}, [this.mapView.root]);

        this.panel = el(
            "section",
            "zm-panel hm-map-panel ct-window ct-win-l",
            { role: "dialog", "aria-modal": "true", "aria-label": t("map.startTitle") },
            [head, this.stage, this.legend]
        );
        this.root = el("div", "zm-wrap hm-map-overlay", {}, [this.panel]);
        this.root.addEventListener("click", (e) => {
            if (e.target === this.root) this.close();
        });
    }

    public get isOpen(): boolean {
        return this.overlay !== null;
    }

    public open(opts: StartMapPickerOptions): void {
        this.opts = opts;
        this.lastSyncKey = "";
        this.legendKey = "";
        this.applyLocale();
        if (!this.overlay) {
            this.overlay = openOverlay({
                root: this.root,
                onClose: () => {
                    window.removeEventListener("resize", this.onResize);
                    this.mapView.clearOpenTip();
                    const cb = this.opts?.onClose;
                    this.overlay = null;
                    this.opts = null;
                    cb?.();
                },
            });
            window.addEventListener("resize", this.onResize);
        }
        // Measure stage after attaching to DOM, then focus the chosen/squad surface region
        const rawFocus = opts.lockedZone ?? opts.zone;
        const focusZone = parentZone(rawFocus) ?? rawFocus;
        this.render();
        this.mapView.focusZone(focusZone);
        this.legendKey = "";
        this.render();
    }

    public updateOptions(opts: StartMapPickerOptions): void {
        if (!this.isOpen) return;
        const startsRef = account?.starts;
        const startsSig = startsRef ? JSON.stringify(startsRef) : "";
        const key = `${opts.zone}|${opts.checkpoint}|${opts.unitLevel}|${opts.lockedZone ?? ""}|${startsSig}|${zoneOpen("firstforge", account?.story?.steps)}|${getTrackedText()?.place.id ?? ""}`;
        if (key === this.lastSyncKey) return;
        const lockedChanged = this.opts?.lockedZone !== opts.lockedZone;
        this.lastSyncKey = key;
        this.opts = opts;
        this.syncHint();
        if (lockedChanged && opts.lockedZone) this.mapView.focusZone(opts.lockedZone);
        this.render();
    }

    public close(): void {
        this.overlay?.close();
    }

    public applyLocale(): void {
        setText(this.titleEl, t("map.startTitle"));
        setText(this.wholeBtn, t("map.wholeWorld"));
        setText(this.diffBtn, t("map.difficulty"));
        this.closeBtn.setAttribute("aria-label", t("map.close"));
        this.closeBtn.title = t("map.close");
        this.panel.setAttribute("aria-label", t("map.startTitle"));
        this.syncHint();
        this.legendKey = "";
        if (this.isOpen) this.render();
    }

    private syncHint(): void {
        const locked = this.opts?.lockedZone;
        if (locked && !zoneOpen(locked, account?.story?.steps)) {
            setText(this.hintEl, t("map.firstForgeRequirement"));
        } else if (locked) {
            setText(this.hintEl, t("map.startSquadHint", { zone: t(`mode.${locked}` as MessageKey) }));
        } else {
            setText(this.hintEl, t(isTouch() ? "map.startHintTouch" : "map.startHint"));
        }
    }

    private syncLegend(): void {
        const wide = this.mapView.isWide();
        const focused = this.mapView.focusedZone();
        const hasTrackedText = Boolean(getTrackedText());
        const key = `${this.mapView.viewMode}:${wide ? "wide" : focused}:${hasTrackedText ? 1 : 0}:${t("map.boss")}`;
        if (key === this.legendKey) return;
        this.legendKey = key;
        buildWorldMapLegend(this.legend, this.mapView.viewMode, focused, wide, false, hasTrackedText);
    }

    public render(): void {
        if (!this.isOpen || !this.opts) return;
        const stageW = Math.floor(this.stage.clientWidth) - 6;
        const stageH = Math.floor(this.stage.clientHeight) - 6;
        if (stageW <= 0 || stageH <= 0) return;

        const openByZone: Partial<Record<ZoneId, number[]>> = {};
        for (const id of WORLD_COOP_ZONES) {
            openByZone[id] = account?.starts?.[id]?.open ?? (EXPEDITION.visitFirst.includes(id) ? [] : [0]);
        }
        const rawZone = this.opts.lockedZone ?? this.opts.zone;
        const currentZone = parentZone(rawZone) ?? rawZone;
        const tracked = getTrackedText();
        const data: WorldMapRenderData = {
            mode: "start",
            steps: account?.story?.steps,
            currentZone,
            currentCheckpoint: this.opts.checkpoint,
            openByZone,
            unitLevel: this.opts.unitLevel,
            lockedZone: this.opts.lockedZone,
            trackedText: tracked
                ? { id: tracked.place.id, zone: tracked.zone, x: tracked.place.x, y: tracked.place.y }
                : null,
        };
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.mapView.render(data, dpr, stageW, stageH);
        this.syncLegend();
    }
}

/** Formats the concise single-line home start-point label (`原野 · 出生点`). */
export function formatStartLabel(zone: ZoneId, unitLevel: number, overrideCheckpoint?: number): string {
    if (!zoneOpen(zone, account?.story?.steps)) return `${t(`mode.${zone}` as MessageKey)} · ${t("book.loreLocked")}`;
    const entry = account?.starts?.[zone];
    const cp = effectiveStartCheckpoint(zone, entry?.open, overrideCheckpoint ?? entry?.last, unitLevel);
    return `${t(`mode.${zone}` as MessageKey)} · ${checkpointName(zone, cp)}`;
}
