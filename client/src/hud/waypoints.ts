import { TRAVEL, type ZoneState } from "../../../shared/src/expedition";
import { BIOMES } from "../../../shared/src/layeredMap";
import { zoneMap, type ZoneMap } from "../../../shared/src/zoneMap";
import { localizeText, t } from "../i18n";
import { getZoneMapCanvas, type ZoneId } from "../render/zoneTheme";
import { el, isTouch, noFocus, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { isSoloZone } from "./colosseum";

export const CHECKPOINT_COLOR_OPEN = "#00e16e";
export const CHECKPOINT_COLOR_LOCKED = "#8b929c";

export type CheckpointVisualState = "current" | "open" | "locked";
export type WaypointMode = "travel" | "respawn";
export type WaypointZone = Pick<ZoneState, "checkpoint" | "open" | "busy" | "atCheckpoint">;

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
    readonly buttonKey: "death.respawn" | "death.continue";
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
    const cp = zoneMap(zoneId).checkpoints[index];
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
    zone: Pick<ZoneState, "checkpoint" | "open"> | undefined,
    zoneId: ZoneId | null,
    chosen?: number
): DeathRespawnState {
    const open = zone?.open;
    const showMap = Boolean(zoneId && !isSoloZone(zoneId) && open && open.length > 1);
    const checkpoint =
        showMap && chosen !== undefined && open!.includes(chosen)
            ? chosen
            : zone?.checkpoint ?? open?.[0] ?? 0;
    return {
        showMap,
        checkpoint,
        buttonKey: showMap ? "death.respawn" : "death.continue",
    };
}

export function travelHintText(busy: boolean, touch = isTouch()): string {
    if (busy) return t("map.travelBusy", { secs: Math.round(TRAVEL.restMs / 1000) });
    return t(touch ? "map.travelHintTouch" : "map.travelHint");
}

interface WaypointSlot {
    readonly btn: HTMLButtonElement;
    readonly nameEl: HTMLElement;
    readonly subEl: HTMLElement;
    clickable: boolean;
}

/** Interactive checkpoint buttons aligned to a zone map canvas (shared by big map and death screen). */
export class WaypointLayer {
    public readonly root = el("div", "wp-layer");
    private slots: WaypointSlot[] = [];
    private zoneId: ZoneId | null = null;
    private lastKey = "";
    private localeRev = 0;

    public constructor(
        private readonly mode: WaypointMode,
        private readonly onSelect: (index: number) => void
    ) {}

    public invalidate(): void {
        this.localeRev++;
        this.lastKey = "";
    }

    public clear(): void {
        if (!this.slots.length && this.lastKey === "empty") return;
        this.slots = [];
        this.zoneId = null;
        this.lastKey = "empty";
        this.root.replaceChildren();
        setShown(this.root, false);
    }

    private ensureSlots(zoneId: ZoneId, count: number): void {
        if (this.zoneId === zoneId && this.slots.length === count) return;
        this.zoneId = zoneId;
        this.slots = [];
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
            const slot: WaypointSlot = { btn, nameEl, subEl, clickable: false };
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                if (slot.clickable) this.onSelect(i);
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
        solo: boolean
    ): void {
        if (solo || !zone?.open) {
            this.clear();
            return;
        }
        const openKey = zone.open.join(",");
        const key = `${zoneId}|${width}x${height}|${zone.checkpoint}|${openKey}|${zone.busy ? 1 : 0}|${zone.atCheckpoint ? 1 : 0}|${this.localeRev}`;
        if (key === this.lastKey) return;
        this.lastKey = key;

        const map = zoneMap(zoneId);
        this.ensureSlots(zoneId, map.checkpoints.length);
        setShown(this.root, true);

        const tf = mapTransform(map, width, height);
        const dotPx = Math.max(10, Math.round(Math.min(width, height) * 0.029));
        setStyle(this.root, "--wp-d", `${dotPx}px`);

        for (let i = 0; i < map.checkpoints.length; i++) {
            const cp = map.checkpoints[i];
            const slot = this.slots[i];
            const status = checkpointStatus(i, zone, false, this.mode);
            slot.clickable = status.clickable;

            const x = tf.toX(cp.x);
            const y = tf.toY(cp.y);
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

/** Small biome map inside the death card for choosing an activated respawn checkpoint. */
export class DeathWaypointPicker {
    private readonly titleEl = el("div", "ah-death-wp-title ol-thin");
    private readonly canvas = el("canvas", "ah-death-wp-canvas", { "aria-hidden": "true" });
    private readonly ctx = this.canvas.getContext("2d")!;
    private readonly layer: WaypointLayer;
    private readonly frame = el("div", "ah-death-wp-frame");
    private readonly nameEl = el("div", "ah-death-wp-name ol-thin");
    public readonly root: HTMLElement;

    private drawnKey = "";

    public constructor(onSelect: (index: number) => void) {
        this.layer = new WaypointLayer("respawn", onSelect);
        this.frame.append(this.canvas, this.layer.root);
        this.root = el("div", "ah-death-wp", { hidden: true }, [this.titleEl, this.frame, this.nameEl]);
        this.applyLocale();
    }

    public applyLocale(): void {
        setText(this.titleEl, t("death.respawnAt"));
        this.layer.invalidate();
        this.drawnKey = "";
    }

    public hide(): void {
        setShown(this.root, false);
    }

    public render(zoneId: ZoneId, zone: WaypointZone, dpr: number): void {
        setShown(this.root, true);
        const cssW = Math.max(96, Math.round(this.frame.clientWidth || 152));
        const cssH = Math.max(96, Math.round(this.frame.clientHeight || cssW));
        const bw = Math.max(1, Math.round(cssW * dpr));
        const bh = Math.max(1, Math.round(cssH * dpr));
        const drawKey = `${zoneId}:${bw}x${bh}`;
        if (this.drawnKey !== drawKey) {
            this.drawnKey = drawKey;
            if (this.canvas.width !== bw || this.canvas.height !== bh) {
                this.canvas.width = bw;
                this.canvas.height = bh;
            }
            const atlas = getZoneMapCanvas(zoneId, bw, bh, { view: "biome" });
            this.ctx.clearRect(0, 0, bw, bh);
            this.ctx.drawImage(atlas, 0, 0);
        }
        this.layer.sync(zoneId, cssW, cssH, zone, false);
        setText(this.nameEl, checkpointName(zoneId, zone.checkpoint));
    }
}
