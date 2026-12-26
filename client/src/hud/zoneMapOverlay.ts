import { EFFECT_BIT_BY_ID } from "../../../shared/src";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { t } from "../i18n";
import type { WorldState } from "../protocol/state";
import { resolveZoneId } from "../render/zoneTheme";
import { el, noFocus, setShown, setText, toggleClass } from "../ui/arena/dom";
import { SILHOUETTES } from "../ui/arena/icons";
import { icon } from "../ui/home/parts";
import { isSoloZone } from "./colosseum";
import { storyTargetPlaces } from "./storyState";
import { travelHintText } from "./waypoints";
import { WORLD_COOP_ZONES } from "./worldMapMath";
import { WorldMapView, buildWorldMapLegend, type WorldMapRenderData } from "./worldMapView";

/**
 * Unified Expedition world map overlay (M or minimap click).
 * Shows all existing regions on one connected landmass with drag, wheel/pinch zoom, whole-world and
 * center-on-self buttons, clickable activated checkpoints across all co-op regions, and away squad mates.
 */
export class ZoneMapOverlay {
    public readonly root: HTMLElement;
    public readonly panel: HTMLElement;
    private readonly titleEl: HTMLElement;
    private readonly hintEl: HTMLElement;
    private readonly wholeBtn: HTMLButtonElement;
    private readonly selfBtn: HTMLButtonElement;
    private readonly diffBtn: HTMLButtonElement;
    private readonly closeBtn: HTMLButtonElement;
    private readonly stage: HTMLElement;
    private readonly mapView: WorldMapView;
    private readonly legend: HTMLElement;

    private open = false;
    private needsFocus = true;
    private lastZone: ZoneId | null = null;
    private lastPlayer: { x: number; y: number } | null = null;
    private legendKey = "";

    public constructor(
        private readonly onClose: () => void,
        private readonly onTravel?: (zone: ZoneId, checkpoint: number) => void,
        private readonly onSpiralDock?: () => void
    ) {
        this.titleEl = el("h2", "zm-title ol", {}, [t("map.title")]);
        this.hintEl = el("div", "zm-hint ol-thin", { hidden: true });

        this.wholeBtn = el("button", "zm-btn ol-thin", { type: "button" }, [t("map.wholeWorld")]);
        noFocus(this.wholeBtn);
        this.wholeBtn.addEventListener("click", () => this.fitWholeWorld());

        this.selfBtn = el("button", "zm-btn ol-thin", { type: "button" }, [t("map.centerSelf")]);
        noFocus(this.selfBtn);
        this.selfBtn.addEventListener("click", () => this.centerOnSelf());

        this.diffBtn = el("button", "zm-btn zm-diff ol-thin", { type: "button", "aria-pressed": "false" }, [t("map.difficulty")]);
        noFocus(this.diffBtn);
        this.diffBtn.addEventListener("click", () => this.toggleView());

        this.closeBtn = el(
            "button",
            "zm-btn zm-close",
            { type: "button", "aria-label": t("map.close"), title: t("map.close") },
            [icon(SILHOUETTES.close, "zm-close-icon")]
        );
        noFocus(this.closeBtn);
        this.closeBtn.addEventListener("click", () => this.onClose());

        const headTop = el("div", "zm-head-top", {}, [
            this.titleEl,
            el("div", "zm-actions", {}, [this.wholeBtn, this.selfBtn, this.diffBtn, this.closeBtn]),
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
        this.stage = el("div", "zm-stage", {}, [this.mapView.root]);
        this.legend = el("div", "zm-legend");

        this.panel = el(
            "section",
            "zm-panel",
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
            this.legendKey = "";
        } else {
            this.mapView.clearOpenTip();
            this.lastZone = null;
            this.lastPlayer = null;
        }
    }

    public fitWholeWorld(): void {
        this.needsFocus = false;
        this.mapView.fitWholeWorld();
        this.legendKey = "";
    }

    public centerOnSelf(): void {
        if (!this.lastZone) return;
        this.needsFocus = false;
        this.mapView.focusZone(this.lastZone, this.lastPlayer ?? undefined);
        this.legendKey = "";
    }

    public toggleView(): void {
        const mode = this.mapView.toggleViewMode();
        this.diffBtn.setAttribute("aria-pressed", String(mode === "difficulty"));
        toggleClass(this.diffBtn, "is-active", mode === "difficulty");
        this.legendKey = "";
    }

    public applyLocale(): void {
        setText(this.titleEl, t("map.title"));
        setText(this.wholeBtn, t("map.wholeWorld"));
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

        const player = state.getPlayer();
        this.lastZone = here;
        this.lastPlayer = player ? { x: player.worldX, y: player.worldY } : null;

        const stageW = Math.floor(this.stage.clientWidth) - 6;
        const stageH = Math.floor(this.stage.clientHeight) - 6;
        if (stageW <= 0 || stageH <= 0) return;

        if (this.needsFocus) {
            this.needsFocus = false;
            this.mapView.render(this.buildData(state, here), dpr, stageW, stageH);
            this.mapView.focusZone(here, this.lastPlayer ?? undefined);
        }

        const data = this.buildData(state, here);
        this.mapView.render(data, dpr, stageW, stageH);

        const solo = isSoloZone(here);
        const interactive = !solo && Boolean(state.zone?.open);
        setShown(this.hintEl, interactive);
        if (interactive) {
            const busy = Boolean(state.zone?.busy);
            setText(this.hintEl, travelHintText(busy));
            toggleClass(this.hintEl, "is-busy", busy);
        }

        const wide = this.mapView.isWide();
        const focused = this.mapView.focusedZone();
        const hasStoryTarget = Boolean(data.storyTargets?.length);
        const nextLegendKey = `${this.mapView.viewMode}:${wide ? "wide" : focused}:${hasStoryTarget ? 1 : 0}:${t("map.boss")}`;
        if (this.legendKey !== nextLegendKey) {
            this.legendKey = nextLegendKey;
            buildWorldMapLegend(this.legend, this.mapView.viewMode, focused, wide, hasStoryTarget);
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
        };
    }
}
