import { EFFECT_BIT_BY_ID } from "../../../shared/src";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { t, type MessageKey } from "../i18n";
import type { WorldState } from "../protocol/state";
import { resolveZoneId } from "../render/zoneTheme";
import { closeButton, el, noFocus, setShown, setText, toggleClass } from "../ui/arena/dom";
import { isSoloZone } from "./colosseum";
import { DungeonMapView, buildDungeonMapLegend, isInsideOnlyZone } from "./dungeonMap";
import { getTrackedText, storyTargetPlaces } from "./storyState";
import { travelHintText } from "./waypoints";
import { WORLD_COOP_ZONES } from "./worldMapMath";
import { WorldMapView, buildWorldMapLegend, type WorldMapRenderData } from "./worldMapView";

/**
 * Unified Expedition world map overlay (M or minimap click).
 * Surface zones open on the connected world landmass; inside-only dungeons (`anthill`, `pyramid`) open on
 * their dedicated local map with a one-click toggle to the overworld map for checkpoint travel out.
 */
export class ZoneMapOverlay {
    public readonly root: HTMLElement;
    public readonly panel: HTMLElement;
    private readonly titleEl: HTMLElement;
    private readonly hintEl: HTMLElement;
    private readonly scopeBtn: HTMLButtonElement;
    private readonly wholeBtn: HTMLButtonElement;
    private readonly selfBtn: HTMLButtonElement;
    private readonly diffBtn: HTMLButtonElement;
    private readonly closeBtn: HTMLButtonElement;
    private readonly stage: HTMLElement;
    private readonly mapView: WorldMapView;
    private readonly dungeonView: DungeonMapView;
    private readonly legend: HTMLElement;

    private open = false;
    private needsFocus = true;
    private pendingFocus: { readonly zone: ZoneId; readonly x: number; readonly y: number } | null = null;
    private viewScope: "world" | "dungeon" = "world";
    private lastZone: ZoneId | null = null;
    private lastPlayer: { x: number; y: number } | null = null;
    private legendKey = "";

    public constructor(
        private readonly onClose: () => void,
        private readonly onTravel?: (zone: ZoneId, checkpoint: number) => void,
        private readonly onSpiralDock?: () => void
    ) {
        this.titleEl = el("h2", "zm-title ol", {}, [t("map.title")]);
        this.hintEl = el("div", "zm-hint ol-thin is-empty", {}, ["\u00a0"]);

        this.scopeBtn = el("button", "zm-btn zm-scope ol-thin", { type: "button", hidden: true }, [t("map.worldView")]);
        noFocus(this.scopeBtn);
        this.scopeBtn.addEventListener("click", () => this.toggleScope());

        this.wholeBtn = el("button", "zm-btn ol-thin", { type: "button" }, [t("map.wholeWorld")]);
        noFocus(this.wholeBtn);
        this.wholeBtn.addEventListener("click", () => this.fitWholeWorld());

        this.selfBtn = el("button", "zm-btn ol-thin", { type: "button" }, [t("map.centerSelf")]);
        noFocus(this.selfBtn);
        this.selfBtn.addEventListener("click", () => this.centerOnSelf());

        this.diffBtn = el("button", "zm-btn zm-diff ol-thin", { type: "button", "aria-pressed": "false" }, [t("map.difficulty")]);
        noFocus(this.diffBtn);
        this.diffBtn.addEventListener("click", () => this.toggleView());

        this.closeBtn = closeButton("zm-btn zm-close", () => this.onClose());
        this.closeBtn.setAttribute("aria-label", t("map.close"));
        this.closeBtn.title = t("map.close");

        const headTop = el("div", "zm-head-top", {}, [
            this.titleEl,
            el("div", "zm-actions", {}, [this.scopeBtn, this.wholeBtn, this.selfBtn, this.diffBtn, this.closeBtn]),
        ]);
        const head = el("header", "zm-head", {}, [headTop, this.hintEl]);

        this.mapView = new WorldMapView(
            (zone, checkpoint) => this.onTravel?.(zone, checkpoint),
            undefined,
            () => {
                this.onClose();
                this.onSpiralDock?.();
            }
        );
        this.dungeonView = new DungeonMapView();
        setShown(this.dungeonView.root, false);
        this.stage = el("div", "zm-stage", {}, [this.mapView.root, this.dungeonView.root]);
        this.legend = el("div", "zm-legend");

        this.panel = el(
            "section",
            "zm-panel ct-window ct-win-l",
            { role: "dialog", "aria-label": t("map.title") },
            [head, this.stage, this.legend]
        );
        this.root = el("div", "zm-wrap", { hidden: true }, [this.panel]);
    }

    public get isOpen(): boolean {
        return this.open;
    }

    public setOpen(open: boolean): void {
        if (this.open === open) return;
        this.open = open;
        setShown(this.root, open);
        if (open) {
            this.needsFocus = true;
            this.pendingFocus = null;
            this.legendKey = "";
        } else {
            this.mapView.clearOpenTip();
            this.pendingFocus = null;
            this.viewScope = "world";
            this.lastZone = null;
            this.lastPlayer = null;
        }
    }

    /** Opens the world map centered directly on a surface-region point (used by the tracked lore line). */
    public openOn(zone: ZoneId, x: number, y: number): void {
        this.pendingFocus = { zone, x, y };
        this.needsFocus = true;
        this.legendKey = "";
        if (!this.open) {
            this.open = true;
            setShown(this.root, true);
        }
    }

    public toggleScope(): void {
        if (!this.lastZone || !isInsideOnlyZone(this.lastZone)) return;
        this.viewScope = this.viewScope === "dungeon" ? "world" : "dungeon";
        this.mapView.clearOpenTip();
        if (this.viewScope === "dungeon") {
            this.dungeonView.fitMap(this.lastZone);
        } else {
            this.mapView.focusZone(this.lastZone);
        }
        this.legendKey = "";
    }

    public fitWholeWorld(): void {
        this.needsFocus = false;
        if (this.viewScope === "dungeon" && this.lastZone) {
            this.dungeonView.fitMap(this.lastZone);
        } else {
            this.mapView.fitWholeWorld();
        }
        this.legendKey = "";
    }

    public centerOnSelf(): void {
        if (!this.lastZone) return;
        this.needsFocus = false;
        if (this.viewScope === "dungeon") {
            if (this.lastPlayer) this.dungeonView.centerOn(this.lastZone, this.lastPlayer.x, this.lastPlayer.y);
            else this.dungeonView.fitMap(this.lastZone);
        } else {
            this.mapView.focusZone(this.lastZone, this.lastPlayer ?? undefined);
        }
        this.legendKey = "";
    }

    public toggleView(): void {
        const mode = this.mapView.toggleViewMode();
        this.dungeonView.setViewMode(mode);
        this.diffBtn.setAttribute("aria-pressed", String(mode === "difficulty"));
        toggleClass(this.diffBtn, "is-active", mode === "difficulty");
        this.legendKey = "";
    }

    public applyLocale(): void {
        setText(this.titleEl, t("map.title"));
        setText(this.scopeBtn, t(this.viewScope === "dungeon" ? "map.worldView" : "map.dungeonView"));
        setText(this.wholeBtn, t(this.viewScope === "dungeon" ? "map.fitDungeon" : "map.wholeWorld"));
        setText(this.selfBtn, t("map.centerSelf"));
        setText(this.diffBtn, t("map.difficulty"));
        this.closeBtn.setAttribute("aria-label", t("map.close"));
        this.closeBtn.title = t("map.close");
        this.panel.setAttribute("aria-label", t("map.title"));
        this.legendKey = "";
    }

    public render(state: WorldState, dpr: number): void {
        if (!this.open) return;
        const here = resolveZoneId(state.serverGamemode);
        if (!here) return;

        const inside = isInsideOnlyZone(here);
        const player = state.getPlayer();
        this.lastZone = here;
        this.lastPlayer = player ? { x: player.worldX, y: player.worldY } : null;

        const stageW = Math.floor(this.stage.clientWidth) - 6;
        const stageH = Math.floor(this.stage.clientHeight) - 6;
        if (stageW <= 0 || stageH <= 0) return;

        if (!inside) {
            this.viewScope = "world";
        }

        if (this.needsFocus) {
            this.needsFocus = false;
            const focusTarget = this.pendingFocus;
            this.pendingFocus = null;
            if (focusTarget) {
                this.viewScope = "world";
                this.mapView.render(this.buildData(state, here), dpr, stageW, stageH);
                this.mapView.focusPoint(focusTarget.zone, focusTarget.x, focusTarget.y);
            } else {
                this.viewScope = inside ? "dungeon" : "world";
                if (this.viewScope === "dungeon") {
                    this.dungeonView.fitMap(here);
                } else {
                    this.mapView.render(this.buildData(state, here), dpr, stageW, stageH);
                    this.mapView.focusZone(here, this.lastPlayer ?? undefined);
                }
            }
        }

        const showingDungeon = inside && this.viewScope === "dungeon";
        setShown(this.mapView.root, !showingDungeon);
        setShown(this.dungeonView.root, showingDungeon);
        setShown(this.scopeBtn, inside);
        if (inside) {
            setText(this.scopeBtn, t(showingDungeon ? "map.worldView" : "map.dungeonView"));
        }
        setText(this.wholeBtn, t(showingDungeon ? "map.fitDungeon" : "map.wholeWorld"));

        if (showingDungeon) {
            setText(this.titleEl, `${t("map.title")} · ${t(`mode.${here}` as MessageKey)}`);
            this.dungeonView.render(
                {
                    zoneId: here,
                    blinded: (state.selfEffectMask & EFFECT_BIT_BY_ID.blind) !== 0,
                    player: player ? { x: player.worldX, y: player.worldY, angle: player.worldAngle } : null,
                    localMates: state.squad?.markers,
                    superMarkers: state.superMarkers,
                },
                dpr,
                stageW,
                stageH
            );
            toggleClass(this.hintEl, "is-empty", false);
            toggleClass(this.hintEl, "is-busy", false);
            setText(this.hintEl, t(here === "pyramid" ? "map.pyramidHint" : "map.dungeonHint"));

            const nextLegendKey = `dungeon:${here}:${this.dungeonView.viewMode}:${t("map.boss")}`;
            if (this.legendKey !== nextLegendKey) {
                this.legendKey = nextLegendKey;
                buildDungeonMapLegend(this.legend, here, this.dungeonView.viewMode);
            }
            return;
        }

        setText(this.titleEl, t("map.title"));
        const data = this.buildData(state, here);
        this.mapView.render(data, dpr, stageW, stageH);

        const solo = isSoloZone(here);
        const interactive = !solo && Boolean(state.zone?.open || state.zone?.world);
        toggleClass(this.hintEl, "is-empty", !interactive);
        if (interactive) {
            const busy = Boolean(state.zone?.busy);
            setText(this.hintEl, travelHintText(busy));
            toggleClass(this.hintEl, "is-busy", busy);
        } else {
            toggleClass(this.hintEl, "is-busy", false);
            setText(this.hintEl, "\u00a0");
        }

        const wide = this.mapView.isWide();
        const focused = this.mapView.focusedZone();
        const tracked = data.trackedText;
        const hasTrackedText = Boolean(tracked && !data.blinded);
        const hasStoryTarget = Boolean(
            !data.blinded &&
            data.storyTargets?.some((target) => !(tracked && tracked.zone === here && target.id === tracked.id))
        );
        const nextLegendKey = `${this.mapView.viewMode}:${wide ? "wide" : focused}:${hasStoryTarget ? 1 : 0}:${hasTrackedText ? 1 : 0}:${t("map.boss")}`;
        if (this.legendKey !== nextLegendKey) {
            this.legendKey = nextLegendKey;
            buildWorldMapLegend(this.legend, this.mapView.viewMode, focused, wide, hasStoryTarget, hasTrackedText);
        }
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
        const tracked = state.story ? getTrackedText() : null;
        return {
            mode: "travel",
            steps: state.story?.steps,
            currentZone: here,
            currentCheckpoint: state.zone?.checkpoint ?? -1,
            atCheckpoint: Boolean(state.zone?.atCheckpoint),
            busy: Boolean(state.zone?.busy),
            openByZone,
            blinded: (state.selfEffectMask & EFFECT_BIT_BY_ID.blind) !== 0,
            player: player ? { x: player.worldX, y: player.worldY, angle: player.worldAngle } : null,
            localMates: state.squad?.markers,
            awayMates: state.squad?.away,
            superMarkers: state.superMarkers,
            storyTargets: storyTargetPlaces(here, state.story),
            trackedText: tracked
                ? { id: tracked.place.id, zone: tracked.zone, x: tracked.place.x, y: tracked.place.y }
                : null,
        };
    }
}
