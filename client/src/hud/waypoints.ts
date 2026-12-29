import { parentZone } from "../../../shared/src/catalog/expedition";
import { TRAVEL, type BeaconState, type SquadUpdate, type ZoneState } from "../../../shared/src/expedition";
import { BIOMES } from "../../../shared/src/layeredMap";
import { checkpointsOf, layoutOf, zoneMap, type ZoneMap } from "../../../shared/src/zoneMap";
import { localizeText, t } from "../i18n";
import { canvasEpoch, trackCanvas } from "../render/canvasGuard";
import { getZoneMapCanvas, type ZoneId } from "../render/zoneTheme";
import { el, isTouch, noFocus, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { BEACON_ICON_SVG } from "../ui/components/talentIcons";
import { isSoloZone } from "./colosseum";
import { pyramidExploration, renderDungeonMapCanvas } from "./dungeonMap";

export const CHECKPOINT_COLOR_OPEN = "#00e16e";
export const CHECKPOINT_COLOR_LOCKED = "#8b929c";

export type CheckpointVisualState = "current" | "open" | "locked";
export type WaypointMode = "travel" | "respawn";
export type WaypointZone = Pick<ZoneState, "checkpoint" | "open" | "busy" | "atCheckpoint" | "mate">;
export type BeaconMate = Pick<SquadUpdate["markers"][number], "id" | "name" | "x" | "y"> & { readonly beacon?: BeaconState };

export interface CheckpointStatus {
    readonly state: CheckpointVisualState;
    readonly color: string;
    readonly ring: boolean;
    readonly here: boolean;
    readonly busy: boolean;
    readonly clickable: boolean;
}

export interface MapTransform {
    readonly width: number;
    readonly height: number;
    readonly fit: number;
    toX(wx: number): number;
    toY(wy: number): number;
}

export interface DeathRespawnState {
    readonly showMap: boolean;
    readonly checkpoint: number;
    readonly mate?: number;
    readonly buttonKey: "death.respawn" | "death.continue";
}

/** Squad mates with the Homecoming talent (`beacon.ready !== undefined`), ordered stably by id. */
export function homecomingMates(markers: readonly BeaconMate[] | undefined): BeaconMate[] {
    if (!markers?.length) return [];
    const list: BeaconMate[] = [];
    for (const m of markers) if (m.beacon?.ready !== undefined) list.push(m);
    list.sort((a, b) => a.id - b.id);
    return list;
}

export function checkpointVisualState(
    index: number,
    zone: { readonly checkpoint: number; readonly open?: readonly number[] } | undefined,
    solo: boolean
): CheckpointVisualState {
    if (solo) return "open";
    const open = zone?.open;
    if (zone?.checkpoint === index && (open === undefined || open.includes(index))) return "current";
    if (open?.includes(index)) return "open";
    return "locked";
}

export function checkpointStatus(
    index: number,
    zone: WaypointZone | undefined,
    solo: boolean,
    mode: WaypointMode = "travel"
): CheckpointStatus {
    const state = checkpointVisualState(index, zone, solo);
    const color = state === "locked" ? CHECKPOINT_COLOR_LOCKED : CHECKPOINT_COLOR_OPEN;
    const ring = state === "current";
    const isOpen = !solo && Boolean(zone?.open?.includes(index));
    if (mode === "respawn") {
        return { state, color, ring, here: false, busy: false, clickable: isOpen };
    }
    const here = Boolean(isOpen && zone?.atCheckpoint && zone.checkpoint === index);
    const busy = Boolean(isOpen && zone?.busy);
    return { state, color, ring, here, busy, clickable: isOpen && !here && !busy };
}

export function checkpointName(zoneId: ZoneId, index: number): string {
    const cp = checkpointsOf(zoneId)[index];
    if (!cp) return "";
    return localizeText(cp.area.name ?? BIOMES[cp.area.biome]);
}

export function mapTransform(map: Pick<ZoneMap, "width" | "height">, width: number, height: number): MapTransform {
    const fit = Math.min(width / map.width, height / map.height);
    return {
        width,
        height,
        fit,
        toX: (wx: number) => width / 2 + wx * fit,
        toY: (wy: number) => height / 2 + wy * fit,
    };
}

export function deathRespawnState(
    zone: Pick<ZoneState, "checkpoint" | "open" | "mate"> | undefined,
    zoneId: ZoneId | null,
    chosen?: number,
    mates?: readonly BeaconMate[],
    chosenMate?: number
): DeathRespawnState {
    const open = zone?.open;
    const coop = Boolean(zoneId && !isSoloZone(zoneId) && open && open.length > 0);
    const beaconMates = coop ? homecomingMates(mates) : [];
    const showMap = Boolean(coop && (open!.length > 1 || beaconMates.length > 0));
    const checkpoint =
        showMap && chosen !== undefined && open!.includes(chosen)
            ? chosen
            : zone?.checkpoint ?? open?.[0] ?? 0;
    let mate: number | undefined;
    if (showMap && beaconMates.length > 0) {
        if (chosenMate !== undefined && beaconMates.some((m) => m.id === chosenMate && m.beacon?.ready === 0)) {
            mate = chosenMate;
        } else if (chosen === undefined && zone?.mate !== undefined && beaconMates.some((m) => m.id === zone.mate)) {
            mate = zone.mate;
        }
    }
    const base: DeathRespawnState = {
        showMap,
        checkpoint,
        buttonKey: showMap ? "death.respawn" : "death.continue",
    };
    return mate !== undefined ? { ...base, mate } : base;
}

export function travelHintText(busy: boolean, touch = isTouch()): string {
    if (busy) return t("map.travelBusy", { secs: Math.round(TRAVEL.restMs / 1000) });
    return t(touch ? "map.travelHintTouch" : "map.travelHint");
}

interface WaypointSlot {
    readonly index: number;
    readonly btn: HTMLButtonElement;
    readonly nameEl: HTMLElement;
    readonly subEl: HTMLElement;
    clickable: boolean;
    sx: number;
    sy: number;
}

/** Interactive checkpoint buttons aligned to a zone map canvas (shared by big map and death screen). */
export class WaypointLayer {
    public readonly root = el("div", "wp-layer");
    private slots: WaypointSlot[] = [];
    private zoneId: ZoneId | null = null;
    private lastKey = "";
    private localeRev = 0;
    private hoveredBtn: HTMLButtonElement | null = null;

    public constructor(
        private readonly mode: WaypointMode,
        private readonly onSelect: (index: number) => void
    ) {
        const trackHover = (e: PointerEvent) => {
            if (!this.slots.length) return;
            const rect = this.root.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;
            const nearest = this.findNearestSlot(e.clientX - rect.left, e.clientY - rect.top);
            const nextBtn = nearest?.btn ?? null;
            if (nextBtn === this.hoveredBtn) return;
            if (this.hoveredBtn) setStyle(this.hoveredBtn, "z-index", "");
            this.hoveredBtn = nextBtn;
            if (nextBtn) setStyle(nextBtn, "z-index", "2");
        };
        this.root.addEventListener("pointerdown", trackHover, { capture: true });
        this.root.addEventListener("pointermove", trackHover, { capture: true });
    }

    private findNearestSlot(px: number, py: number): WaypointSlot | null {
        let bestDistSq = 24 * 24;
        let best: WaypointSlot | null = null;
        for (const s of this.slots) {
            const dx = px - s.sx;
            const dy = py - s.sy;
            const d2 = dx * dx + dy * dy;
            if (d2 <= bestDistSq) {
                bestDistSq = d2;
                best = s;
            }
        }
        return best;
    }

    public invalidate(): void {
        this.localeRev++;
        this.lastKey = "";
    }

    public clear(): void {
        if (!this.slots.length && this.lastKey === "empty") return;
        this.slots = [];
        this.hoveredBtn = null;
        this.zoneId = null;
        this.lastKey = "empty";
        this.root.replaceChildren();
        setShown(this.root, false);
    }

    private ensureSlots(zoneId: ZoneId, count: number): void {
        if (this.zoneId === zoneId && this.slots.length === count) return;
        this.zoneId = zoneId;
        this.slots = [];
        this.hoveredBtn = null;
        const nodes: HTMLElement[] = [];
        for (let i = 0; i < count; i++) {
            const dot = el("span", "wp-dot", { "aria-hidden": "true" });
            const nameEl = el("span", "wp-tip-name");
            const subEl = el("span", "wp-tip-sub");
            const tip = el("span", "wp-tip ol-thin", { "aria-hidden": "true" }, [nameEl, subEl]);
            const btn = el("button", "wp-btn", { type: "button", "data-checkpoint": String(i) }, [dot, tip]);
            noFocus(btn);
            const stop = (e: Event) => e.stopPropagation();
            btn.addEventListener("pointerdown", stop);
            btn.addEventListener("mousedown", stop);
            const slot: WaypointSlot = { index: i, btn, nameEl, subEl, clickable: false, sx: 0, sy: 0 };
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                let picked = slot;
                if (!(e.detail === 0 && e.clientX === 0 && e.clientY === 0)) {
                    const rect = this.root.getBoundingClientRect();
                    if (rect.width > 0 && rect.height > 0) {
                        picked = this.findNearestSlot(e.clientX - rect.left, e.clientY - rect.top) ?? slot;
                    }
                }
                if (picked.clickable) this.onSelect(picked.index);
            });
            this.slots.push(slot);
            nodes.push(btn);
        }
        this.root.replaceChildren(...nodes);
    }

    public sync(
        zoneId: ZoneId,
        width: number,
        height: number,
        zone: WaypointZone | undefined,
        solo: boolean,
        suppressCurrent = false
    ): void {
        if (solo || !zone?.open) {
            this.clear();
            return;
        }
        const openKey = zone.open.join(",");
        const key = `${zoneId}|${width}x${height}|${zone.checkpoint}|${openKey}|${zone.busy ? 1 : 0}|${zone.atCheckpoint ? 1 : 0}|${suppressCurrent ? 1 : 0}|${this.localeRev}`;
        if (key === this.lastKey) return;
        this.lastKey = key;

        const map = zoneMap(zoneId);
        this.ensureSlots(zoneId, map.checkpoints.length);
        setShown(this.root, true);

        const tf = mapTransform(map, width, height);
        const dotPx = Math.max(10, Math.round(Math.min(width, height) * 0.029));
        setStyle(this.root, "--wp-d", `${dotPx}px`);

        const effectiveZone = suppressCurrent ? { ...zone, checkpoint: -1 } : zone;
        for (let i = 0; i < map.checkpoints.length; i++) {
            const cp = map.checkpoints[i];
            const slot = this.slots[i];
            const status = checkpointStatus(i, effectiveZone, false, this.mode);
            slot.clickable = status.clickable;

            const x = tf.toX(cp.x);
            const y = tf.toY(cp.y);
            slot.sx = x;
            slot.sy = y;
            setStyle(slot.btn, "left", `${x.toFixed(1)}px`);
            setStyle(slot.btn, "top", `${y.toFixed(1)}px`);

            toggleClass(slot.btn, "is-open", status.state === "open");
            toggleClass(slot.btn, "is-current", status.state === "current");
            toggleClass(slot.btn, "is-locked", status.state === "locked");
            toggleClass(slot.btn, "is-here", status.here);
            toggleClass(slot.btn, "is-busy", status.busy);
            toggleClass(slot.btn, "is-clickable", status.clickable);
            toggleClass(slot.btn, "tip-below", y < 56);
            toggleClass(slot.btn, "tip-right", x < width * 0.25);
            toggleClass(slot.btn, "tip-left", x > width * 0.75);

            const name = checkpointName(zoneId, i);
            const sub =
                status.state === "locked"
                    ? t("map.checkpointLocked")
                    : status.here
                      ? t("map.here")
                      : status.busy
                        ? t("pit.inCombat")
                        : this.mode === "respawn"
                          ? t("death.respawn")
                          : t("map.travel");
            setText(slot.nameEl, name);
            setText(slot.subEl, sub);
            slot.btn.setAttribute("aria-label", name ? `${name} · ${sub}` : sub);
            slot.btn.setAttribute("aria-disabled", String(!status.clickable));
        }
    }
}

interface MateButtonSlot {
    readonly btn: HTMLButtonElement;
    readonly beforeEl: HTMLElement;
    readonly nameEl: HTMLElement;
    readonly afterEl: HTMLElement;
    readonly cdEl: HTMLElement;
    id: number;
    ready: boolean;
}

interface MateMarkerSlot {
    readonly btn: HTMLButtonElement;
    readonly nameEl: HTMLElement;
    readonly subEl: HTMLElement;
    id: number;
    ready: boolean;
}

/** Small biome map inside the death card for choosing an activated checkpoint or Homecoming squad mate. */
export class DeathWaypointPicker {
    private readonly titleEl = el("div", "ah-death-wp-title ol-thin");
    private readonly canvas = trackCanvas(el("canvas", "ah-death-wp-canvas", { "aria-hidden": "true" }));
    private readonly ctx = this.canvas.getContext("2d")!;
    private readonly layer: WaypointLayer;
    private readonly mateLayer = el("div", "wp-mate-layer");
    private readonly frame = el("div", "ah-death-wp-frame");
    private readonly nameEl = el("div", "ah-death-wp-name ol-thin");
    private readonly matesEl = el("div", "ah-death-mates", { hidden: true });
    public readonly root: HTMLElement;

    private readonly mateButtons: MateButtonSlot[] = [];
    private readonly mateMarkers: MateMarkerSlot[] = [];
    private readonly plainMates: HTMLElement[] = [];
    private drawnKey = "";
    private matesKey = "";
    private markersKey = "";
    private localeRev = 0;

    public constructor(
        onSelectCheckpoint: (index: number) => void,
        private readonly onSelectMate?: (id: number) => void
    ) {
        this.layer = new WaypointLayer("respawn", onSelectCheckpoint);
        this.frame.append(this.canvas, this.layer.root, this.mateLayer);
        const mapCol = el("div", "ah-death-wp-map", {}, [this.titleEl, this.frame, this.nameEl]);
        this.root = el("div", "ah-death-wp", { hidden: true }, [mapCol, this.matesEl]);
        this.applyLocale();
    }

    public applyLocale(): void {
        setText(this.titleEl, t("death.respawnAt"));
        this.layer.invalidate();
        this.localeRev++;
        this.drawnKey = "";
        this.matesKey = "";
        this.markersKey = "";
    }

    public hide(): void {
        setShown(this.root, false);
    }

    private ensureMateButton(index: number): MateButtonSlot {
        if (index < this.mateButtons.length) return this.mateButtons[index];
        const iconEl = el("span", "ah-death-mate-icon", { "aria-hidden": "true" });
        iconEl.innerHTML = BEACON_ICON_SVG;
        const beforeEl = el("span", "ah-death-mate-edge");
        const nameEl = el("span", "ah-death-mate-name");
        const afterEl = el("span", "ah-death-mate-edge");
        const labelEl = el("span", "ah-death-mate-label", {}, [beforeEl, nameEl, afterEl]);
        const cdEl = el("span", "ah-death-mate-cd ol-thin");
        const btn = el("button", "ah-death-mate ol-thin", { type: "button" }, [iconEl, labelEl, cdEl]);
        noFocus(btn);
        const slot: MateButtonSlot = { btn, beforeEl, nameEl, afterEl, cdEl, id: 0, ready: false };
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (slot.ready) this.onSelectMate?.(slot.id);
        });
        this.mateButtons.push(slot);
        this.matesEl.append(btn);
        return slot;
    }

    private ensureMateMarker(index: number): MateMarkerSlot {
        if (index < this.mateMarkers.length) return this.mateMarkers[index];
        const dot = el("span", "wp-mate-dot", { "aria-hidden": "true" });
        const beacon = el("span", "wp-mate-beacon", { "aria-hidden": "true" });
        beacon.innerHTML = BEACON_ICON_SVG;
        const nameEl = el("span", "wp-tip-name");
        const subEl = el("span", "wp-tip-sub");
        const tip = el("span", "wp-tip ol-thin", { "aria-hidden": "true" }, [nameEl, subEl]);
        const btn = el("button", "wp-mate-btn", { type: "button" }, [dot, beacon, tip]);
        noFocus(btn);
        const stop = (e: Event) => e.stopPropagation();
        btn.addEventListener("pointerdown", stop);
        btn.addEventListener("mousedown", stop);
        const slot: MateMarkerSlot = { btn, nameEl, subEl, id: 0, ready: false };
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (slot.ready) this.onSelectMate?.(slot.id);
        });
        this.mateMarkers.push(slot);
        this.mateLayer.append(btn);
        return slot;
    }

    private ensurePlainMate(index: number): HTMLElement {
        if (index < this.plainMates.length) return this.plainMates[index];
        const dot = el("span", "wp-mate-plain", { "aria-hidden": "true" });
        this.plainMates.push(dot);
        this.mateLayer.append(dot);
        return dot;
    }

    public render(zoneId: ZoneId, zone: WaypointZone, dpr: number, mates?: readonly BeaconMate[]): void {
        setShown(this.root, true);
        const cssW = Math.max(96, Math.round(this.frame.clientWidth || 152));
        const cssH = Math.max(96, Math.round(this.frame.clientHeight || cssW));
        const bw = Math.max(1, Math.round(cssW * dpr));
        const bh = Math.max(1, Math.round(cssH * dpr));
        const inside = Boolean(parentZone(zoneId));
        const seed = layoutOf(zoneId);
        const explored = zoneId === "pyramid" ? pyramidExploration.exploredSet(seed) : undefined;
        const exploreRev = zoneId === "pyramid" ? pyramidExploration.revision : 0;
        const drawKey = `${zoneId}:${seed}:${exploreRev}:${bw}x${bh}:${canvasEpoch()}`;
        if (this.drawnKey !== drawKey) {
            this.drawnKey = drawKey;
            if (this.canvas.width !== bw || this.canvas.height !== bh) {
                this.canvas.width = bw;
                this.canvas.height = bh;
            }
            const atlas = inside
                ? renderDungeonMapCanvas(zoneId, "biome", bw, bh, explored, exploreRev)
                : getZoneMapCanvas(zoneId, bw, bh, { view: "biome" });
            this.ctx.clearRect(0, 0, bw, bh);
            this.ctx.drawImage(atlas, 0, 0);
        }

        const beaconMates = homecomingMates(mates);
        const chosenMate = zone.mate !== undefined ? beaconMates.find((m) => m.id === zone.mate) : undefined;
        this.layer.sync(zoneId, cssW, cssH, zone, false, Boolean(chosenMate));
        this.syncMateMarkers(zoneId, cssW, cssH, mates ?? [], beaconMates, chosenMate?.id);
        this.syncMateButtons(beaconMates, chosenMate?.id);
        toggleClass(this.root, "has-mates", beaconMates.length > 0);
        setText(
            this.nameEl,
            chosenMate ? chosenMate.name || t("hud.unnamed") : checkpointName(zoneId, zone.checkpoint)
        );
    }

    private syncMateMarkers(
        zoneId: ZoneId,
        width: number,
        height: number,
        allMates: readonly BeaconMate[],
        beaconMates: readonly BeaconMate[],
        selectedMateId: number | undefined
    ): void {
        const plain = allMates.filter((m) => m.beacon?.ready === undefined);
        const key = `${zoneId}|${width}x${height}|${selectedMateId ?? ""}|${this.localeRev}|${beaconMates
            .map((m) => `${m.id}:${Math.round(m.x)},${Math.round(m.y)}:${m.beacon?.ready}:${m.name}`)
            .join(";")}|${plain.map((m) => `${m.id}:${Math.round(m.x)},${Math.round(m.y)}`).join(";")}`;
        if (key === this.markersKey) return;
        this.markersKey = key;

        const tf = mapTransform(zoneMap(zoneId), width, height);
        for (let i = 0; i < beaconMates.length; i++) {
            const mate = beaconMates[i];
            const slot = this.ensureMateMarker(i);
            const secs = Math.max(0, Math.ceil(mate.beacon?.ready ?? 0));
            const ready = secs === 0;
            const current = selectedMateId === mate.id;
            const displayName = mate.name || t("hud.unnamed");
            slot.id = mate.id;
            slot.ready = ready;

            const x = tf.toX(mate.x);
            const y = tf.toY(mate.y);
            setShown(slot.btn, true);
            slot.btn.dataset.mateId = String(mate.id);
            setStyle(slot.btn, "left", `${x.toFixed(1)}px`);
            setStyle(slot.btn, "top", `${y.toFixed(1)}px`);
            toggleClass(slot.btn, "is-ready", ready);
            toggleClass(slot.btn, "is-cooling", !ready);
            toggleClass(slot.btn, "is-current", current);
            toggleClass(slot.btn, "tip-below", y < 48);
            toggleClass(slot.btn, "tip-right", x < width * 0.25);
            toggleClass(slot.btn, "tip-left", x > width * 0.75);

            const sub = ready ? t("death.respawn") : t("death.mateCooldown", { secs });
            setText(slot.nameEl, displayName);
            setText(slot.subEl, sub);
            slot.btn.setAttribute("aria-label", `${t("death.respawnAtMate", { name: displayName })} · ${sub}`);
            slot.btn.setAttribute("aria-disabled", String(!ready));
        }
        for (let i = beaconMates.length; i < this.mateMarkers.length; i++) {
            setShown(this.mateMarkers[i].btn, false);
        }

        for (let i = 0; i < plain.length; i++) {
            const mate = plain[i];
            const dot = this.ensurePlainMate(i);
            setShown(dot, true);
            setStyle(dot, "left", `${tf.toX(mate.x).toFixed(1)}px`);
            setStyle(dot, "top", `${tf.toY(mate.y).toFixed(1)}px`);
        }
        for (let i = plain.length; i < this.plainMates.length; i++) {
            setShown(this.plainMates[i], false);
        }
    }

    private syncMateButtons(beaconMates: readonly BeaconMate[], selectedMateId: number | undefined): void {
        const key = `${selectedMateId ?? ""}|${this.localeRev}|${beaconMates
            .map((m) => `${m.id}:${m.beacon?.ready}:${m.name}`)
            .join(";")}`;
        if (key === this.matesKey) return;
        this.matesKey = key;

        setShown(this.matesEl, beaconMates.length > 0);
        const [before, after = ""] = t("death.respawnAtMate", { name: "\0" }).split("\0");
        for (let i = 0; i < beaconMates.length; i++) {
            const mate = beaconMates[i];
            const slot = this.ensureMateButton(i);
            const secs = Math.max(0, Math.ceil(mate.beacon?.ready ?? 0));
            const ready = secs === 0;
            const current = selectedMateId === mate.id;
            const displayName = mate.name || t("hud.unnamed");
            slot.id = mate.id;
            slot.ready = ready;

            setShown(slot.btn, true);
            slot.btn.dataset.mateId = String(mate.id);
            slot.btn.disabled = !ready;
            toggleClass(slot.btn, "is-current", current);
            toggleClass(slot.btn, "is-cooling", !ready);
            setText(slot.beforeEl, before);
            setText(slot.nameEl, displayName);
            setText(slot.afterEl, after);
            setText(slot.cdEl, ready ? "" : t("death.mateCooldown", { secs }));
            setShown(slot.cdEl, !ready);
            const aria = ready
                ? t("death.respawnAtMate", { name: displayName })
                : `${t("death.respawnAtMate", { name: displayName })} · ${t("death.mateCooldown", { secs })}`;
            slot.btn.setAttribute("aria-label", aria);
            slot.btn.setAttribute("aria-pressed", String(current));
        }
        for (let i = beaconMates.length; i < this.mateButtons.length; i++) {
            setShown(this.mateButtons[i].btn, false);
        }
    }
}
