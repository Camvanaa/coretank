import { EXPEDITION, parentZone } from "../../../../shared/src/catalog/expedition";
import { zoneOpen } from "../../../../shared/src/story";
import type { ZoneId } from "../../../../shared/src/layeredMap";
import { account } from "../../account";
import { getTrackedText } from "../../hud/storyState";
import { checkpointName } from "../../hud/waypoints";
import { WORLD_COOP_ZONES, effectiveStartCheckpoint } from "../../hud/worldMapMath";
import { WorldMapView, type WorldMapRenderData } from "../../hud/worldMapView";
import { t, type MessageKey } from "../../i18n";
import { el, isTouch, noFocus, setText, toggleClass, withIcon } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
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

/** How long the scene takes to fade out. */
const EXIT_MS = 140;

/**
 * Home-page starting-checkpoint picker built on the same `WorldMapView` as the in-game world map: a scene without a
 * window, like the hangar, whose sea fills the page.
 * Uses `openOverlay` so Escape closes it and lobby keyboard shortcuts pause while open.
 */
export class StartMapPicker {
    private readonly titleEl = el("h2", "hm-map-title ol");
    private readonly hintEl = el("div", "hm-map-hint ol-thin");
    private readonly hereLabel = el("span", "hm-map-here-label ol-thin");
    private readonly hereName = el("span", "hm-map-here-name ol-thin");
    private readonly diffBtn: HTMLButtonElement;
    private readonly closeBtn: HTMLButtonElement;
    private readonly stage: HTMLElement;
    private readonly mapView: WorldMapView;
    private readonly root: HTMLElement;

    private overlay: Overlay | null = null;
    private opts: StartMapPickerOptions | null = null;
    private lastSyncKey = "";
    /** The page answers the click first; the map may take a moment to work out. */
    private drawn = false;
    private pinnedDiff = false;
    private altHeld = false;
    private readonly onResize = () => this.render();
    private readonly onAltDown = (e: KeyboardEvent) => {
        if (!this.isOpen || (e.code !== "AltLeft" && e.code !== "AltRight") || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        if (!this.altHeld) {
            this.altHeld = true;
            this.syncDiffView();
        }
    };
    private readonly onAltUp = (e: KeyboardEvent) => {
        if (!this.altHeld || (e.code !== "AltLeft" && e.code !== "AltRight")) return;
        e.preventDefault();
        this.altHeld = false;
        this.syncDiffView();
    };
    private readonly onAltBlur = () => {
        if (!this.altHeld) return;
        this.altHeld = false;
        this.syncDiffView();
    };

    private syncDiffView(): void {
        const mode = this.pinnedDiff || this.altHeld ? "difficulty" : "biome";
        this.mapView.setViewMode(mode);
        this.diffBtn.setAttribute("aria-pressed", String(this.pinnedDiff));
        toggleClass(this.diffBtn, "is-active", mode === "difficulty");
        if (this.isOpen) this.render();
    }

    public constructor() {
        this.diffBtn = button("ab ab-gray hm-map-diff ol-thin", () => {
            this.pinnedDiff = !this.pinnedDiff;
            this.syncDiffView();
        }, [t("map.difficulty")]);
        this.diffBtn.setAttribute("aria-pressed", "false");

        this.closeBtn = withIcon(el("button", "ab ab-gray hm-map-back", { type: "button" }), SILHOUETTES.back);
        noFocus(this.closeBtn);
        this.closeBtn.addEventListener("click", () => this.close());

        this.mapView = new WorldMapView((zone, checkpoint) => {
            const pick = this.opts?.onPick;
            this.close();
            pick?.(zone, checkpoint);
        });
        this.stage = el("div", "hm-map-stage", {}, [this.mapView.root]);
        this.root = el("section", "hm-map-overlay", { role: "dialog", "aria-modal": "true", "aria-label": t("map.startTitle") }, [
            this.stage,
            el("header", "hm-map-top", {}, [this.closeBtn, this.titleEl, this.diffBtn]),
            el("footer", "hm-map-foot", {}, [
                el("div", "hm-map-here", {}, [el("i", "hm-map-here-dot", { "aria-hidden": "true" }), this.hereLabel, this.hereName]),
                this.hintEl,
            ]),
        ]);
    }

    public get isOpen(): boolean {
        return this.overlay !== null;
    }

    public open(opts: StartMapPickerOptions): void {
        this.opts = opts;
        this.lastSyncKey = "";
        this.drawn = false;
        this.applyLocale();
        if (!this.overlay) {
            this.overlay = openOverlay({
                root: this.root,
                exitMs: EXIT_MS,
                onBeforeRemove: () => toggleClass(this.root, "is-on", false),
                onClose: () => {
                    window.removeEventListener("resize", this.onResize);
                    window.removeEventListener("keydown", this.onAltDown);
                    window.removeEventListener("keyup", this.onAltUp, true);
                    window.removeEventListener("blur", this.onAltBlur);
                    this.altHeld = false;
                    this.syncDiffView();
                    this.mapView.clearOpenTip();
                    window.setTimeout(() => this.isOpen || this.mapView.releaseCache(), EXIT_MS);
                    const cb = this.opts?.onClose;
                    this.overlay = null;
                    this.opts = null;
                    cb?.();
                },
            });
            window.addEventListener("resize", this.onResize);
            window.addEventListener("keydown", this.onAltDown);
            window.addEventListener("keyup", this.onAltUp, true);
            window.addEventListener("blur", this.onAltBlur);
        }
        requestAnimationFrame(() => {
            if (!this.isOpen) return;
            toggleClass(this.root, "is-on", true);
            requestAnimationFrame(() => {
                if (!this.isOpen || this.drawn) return;
                this.drawn = true;
                this.render();
                const wanted = this.opts!.lockedZone ?? this.opts!.zone;
                this.mapView.focusZone(parentZone(wanted) ?? wanted);
                this.render();
            });
        });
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
        this.syncHere();
        if (lockedChanged && opts.lockedZone) this.mapView.focusZone(opts.lockedZone);
        this.render();
    }

    public close(): void {
        this.overlay?.close();
    }

    public applyLocale(): void {
        setText(this.titleEl, t("map.startTitle"));
        setText(this.diffBtn, t("map.difficulty"));
        setText(this.hereLabel, t("map.startSelected"));
        this.closeBtn.setAttribute("aria-label", t("map.close"));
        this.closeBtn.title = t("map.close");
        this.root.setAttribute("aria-label", t("map.startTitle"));
        this.syncHint();
        this.syncHere();
        if (this.isOpen) this.render();
    }

    private syncHere(): void {
        if (this.opts) setText(this.hereName, formatStartLabel(this.opts.zone, this.opts.unitLevel, this.opts.checkpoint));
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

    public render(): void {
        if (!this.isOpen || !this.opts || !this.drawn) return;
        const stageW = Math.floor(this.stage.clientWidth);
        const stageH = Math.floor(this.stage.clientHeight);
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
    }
}

/** Formats the concise single-line home start-point label (`原野 · 出生点`). */
export function formatStartLabel(zone: ZoneId, unitLevel: number, overrideCheckpoint?: number): string {
    if (!zoneOpen(zone, account?.story?.steps)) return `${t(`mode.${zone}` as MessageKey)} · ${t("book.loreLocked")}`;
    const entry = account?.starts?.[zone];
    const cp = effectiveStartCheckpoint(zone, entry?.open, overrideCheckpoint ?? entry?.last, unitLevel);
    return `${t(`mode.${zone}` as MessageKey)} · ${checkpointName(zone, cp)}`;
}
