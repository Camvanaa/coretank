import { parentZone } from "../../../shared/src/catalog/expedition";
import { PYRAMID_SHUFFLE } from "../../../shared/src/expedition";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { layoutOf } from "../../../shared/src/zoneMap";
import { t, type MessageKey } from "../i18n";
import { el, noFocus, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { SILHOUETTES } from "../ui/arena/icons";
import { icon } from "../ui/home/parts";
import type { StorageLike } from "./dungeonMap";

export const DUNGEON_TIP_STORAGE_KEY = "coretank:dungeonTipSeen";
export const DUNGEON_TIP_COMPACT_MAX_HEIGHT = 520;

const HOURGLASS_SVG =
    '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M3.2 2h9.6v1.6H12v1.6c0 1.4-.9 2.4-2.1 2.8 1.2.4 2.1 1.4 2.1 2.8v1.6h.8V14H3.2v-1.6H4v-1.6c0-1.4.9-2.4 2.1-2.8C4.9 7.6 4 6.6 4 5.2V3.6h-.8V2Zm2.4 1.6v1.5c0 .9.9 1.7 2.4 2 1.5-.3 2.4-1.1 2.4-2V3.6H5.6Zm4.8 8.8v-1.5c0-.9-.9-1.7-2.4-2-1.5.3-2.4 1.1-2.4 2v1.5h4.8Z"/></svg>';

export type MazeTimerUrgency = "normal" | "warn" | "urgent" | "shifting";

export interface MazeShiftCalibration {
    readonly seed: number;
    readonly shiftAtEpochMs: number;
}

/** Computes remaining milliseconds until the next hourly Pyramid maze shift. */
export function pyramidShiftRemainingMs(
    seed: number,
    nowEpochMs: number,
    calibration?: MazeShiftCalibration | null
): number {
    const period = PYRAMID_SHUFFLE.periodMs;
    if (calibration && calibration.seed === seed) {
        return Math.max(0, calibration.shiftAtEpochMs - nowEpochMs);
    }
    if (Number.isFinite(seed) && seed > 0) {
        const expected = (Math.trunc(seed) + 1) * period;
        if (Math.abs(expected - nowEpochMs) <= period * 2) {
            return Math.max(0, expected - nowEpochMs);
        }
    }
    const nextHour = (Math.floor(nowEpochMs / period) + 1) * period;
    return Math.max(0, nextHour - nowEpochMs);
}

/** Formats remaining milliseconds as `MM:SS` (clamped at `00:00`). */
export function formatMazeCountdown(remainingMs: number): string {
    if (!Number.isFinite(remainingMs) || remainingMs <= 0) return "00:00";
    const totalSec = Math.ceil(remainingMs / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function mazeTimerUrgency(remainingMs: number): MazeTimerUrgency {
    if (!Number.isFinite(remainingMs) || remainingMs <= 0) return "shifting";
    if (remainingMs <= 60_000) return "urgent";
    if (remainingMs <= 300_000) return "warn";
    return "normal";
}

/**
 * Persistent compact countdown pill shown only while alive inside the Pyramid.
 * Mounted inside `.ah-tr` flex flow directly under the zone title so it never overlaps any existing HUD card.
 */
export class PyramidMazeTimer {
    private readonly iconEl: HTMLElement;
    private readonly labelEl = el("span", "zone-maze-label");
    private readonly timeEl = el("span", "zone-maze-time");
    public readonly root: HTMLElement;
    private lastKey = "";

    public constructor() {
        this.iconEl = el("span", "zone-maze-ico", { "aria-hidden": "true" });
        this.iconEl.innerHTML = HOURGLASS_SVG;
        this.root = el(
            "div",
            "zone-maze-timer ol-thin",
            { hidden: true, role: "timer", "aria-live": "off" },
            [this.iconEl, this.labelEl, this.timeEl]
        );
    }

    public applyLocale(): void {
        this.lastKey = "";
    }

    public showPreview(remainingMs: number): void {
        const urgency = mazeTimerUrgency(remainingMs);
        const label = urgency === "shifting" ? t("maze.shifting") : t("maze.timerLabel");
        const time = urgency === "shifting" ? "" : formatMazeCountdown(remainingMs);
        setShown(this.root, true);
        this.root.dataset.urgency = urgency;
        setText(this.labelEl, label);
        setText(this.timeEl, time);
        setShown(this.timeEl, time !== "");
    }

    public update(
        zoneId: ZoneId | null,
        alive: boolean,
        nowEpochMs = Date.now(),
        calibration?: MazeShiftCalibration | null
    ): void {
        const show = alive && zoneId === "pyramid";
        if (!show) {
            if (!this.root.hidden) setShown(this.root, false);
            return;
        }
        const seed = layoutOf("pyramid");
        const remain = pyramidShiftRemainingMs(seed, nowEpochMs, calibration);
        const urgency = mazeTimerUrgency(remain);
        const time = urgency === "shifting" ? "" : formatMazeCountdown(remain);
        const label = urgency === "shifting" ? t("maze.shifting") : t("maze.timerLabel");
        const key = `${urgency}|${label}|${time}`;
        if (key !== this.lastKey) {
            this.lastKey = key;
            this.root.dataset.urgency = urgency;
            setText(this.labelEl, label);
            setText(this.timeEl, time);
            setShown(this.timeEl, time !== "");
        }
        if (this.root.hidden) setShown(this.root, true);
    }
}

function defaultStorage(): StorageLike | null {
    try {
        return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
    } catch {
        return null;
    }
}

/**
 * One-time concise rule strip shown on the player's first entry into Ant Nest or Pyramid.
 * Reuses the existing `.zone-story` flat strip visual style, is dismissible via ×, and never repeats.
 */
export class DungeonIntroTip {
    private readonly titleEl = el("span", "zone-story-title ol-thin");
    private readonly bodyEl = el("p", "zone-story-body ol-thin");
    private readonly closeBtn: HTMLButtonElement;
    public readonly root: HTMLElement;

    private readonly seen = new Set<string>();
    private activeZone: ZoneId | null = null;
    private compactMode = false;
    private clearPx = -1;
    private renderKey = "";

    public constructor(private readonly storage: StorageLike | null = defaultStorage()) {
        this.loadSeen();
        this.closeBtn = el(
            "button",
            "zone-story-close",
            { type: "button", "aria-label": t("menu.close"), title: t("menu.close") },
            [icon(SILHOUETTES.close, "zone-story-close-ico")]
        );
        noFocus(this.closeBtn);
        this.closeBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            this.dismiss();
        });

        this.root = el(
            "div",
            "zone-story zone-dungeon-tip",
            { hidden: true, role: "status", "aria-live": "polite" },
            [el("div", "zone-story-content", {}, [this.titleEl, this.bodyEl]), this.closeBtn]
        );
    }

    public hasSeen(zoneId: ZoneId): boolean {
        return this.seen.has(zoneId);
    }

    public applyLocale(): void {
        const close = t("menu.close");
        this.closeBtn.setAttribute("aria-label", close);
        this.closeBtn.title = close;
        this.renderKey = "";
        if (this.activeZone && !this.root.hidden) {
            this.paint(this.activeZone, this.compactMode);
        }
    }

    public dismiss(): void {
        if (this.activeZone) {
            this.seen.add(this.activeZone);
            this.persistSeen();
        }
        this.activeZone = null;
        setShown(this.root, false);
    }

    public showPreview(zoneId: "anthill" | "pyramid", compact = false): void {
        this.activeZone = zoneId;
        this.compactMode = compact;
        this.paint(zoneId, compact);
        setShown(this.root, true);
    }

    public update(
        zoneId: ZoneId | null,
        alive: boolean,
        mapOpen: boolean,
        clearance: () => number,
        options?: { viewportHeight?: number; hasNotification?: boolean }
    ): void {
        if (!zoneId || !parentZone(zoneId)) {
            this.activeZone = null;
            if (!this.root.hidden) setShown(this.root, false);
            return;
        }
        if (!alive) {
            if (!this.root.hidden) setShown(this.root, false);
            return;
        }

        const vh = options?.viewportHeight ?? (typeof window !== "undefined" ? window.innerHeight : 0);
        const compact = vh > 0 && vh <= DUNGEON_TIP_COMPACT_MAX_HEIGHT;
        const hasNotification = Boolean(options?.hasNotification);
        this.compactMode = compact;

        // On short viewports (e.g. 844x390 mobile landscape), wait until notifications clear so the tip sits cleanly at the top.
        if (compact && hasNotification) {
            if (!this.root.hidden) setShown(this.root, false);
            return;
        }

        // First time entering this dungeon on this device: show once and immediately record as seen so re-entry never repeats it.
        if (this.activeZone !== zoneId) {
            if (this.seen.has(zoneId)) {
                this.activeZone = null;
                if (!this.root.hidden) setShown(this.root, false);
                return;
            }
            this.activeZone = zoneId;
            this.seen.add(zoneId);
            this.persistSeen();
        }

        if (mapOpen || this.activeZone !== zoneId) {
            if (!this.root.hidden) setShown(this.root, false);
            return;
        }

        const minBottom = clearance();
        if (compact && minBottom > vh * 0.24) {
            if (!this.root.hidden) setShown(this.root, false);
            return;
        }

        this.paint(zoneId, compact);
        setShown(this.root, true);
        const px = compact ? 0 : minBottom > 0 ? Math.round(minBottom + 8) : 0;
        if (px !== this.clearPx) {
            this.clearPx = px;
            setStyle(this.root, "--story-clear", px > 0 ? `${px}px` : "0px");
        }
    }

    private paint(zoneId: ZoneId, compact: boolean): void {
        const titleKey = `dungeonTip.${zoneId}Title` as MessageKey;
        const bodyKey = (compact ? `dungeonTip.${zoneId}Short` : `dungeonTip.${zoneId}Body`) as MessageKey;
        const title = t(titleKey);
        const body = t(bodyKey);
        const key = `${zoneId}|${compact ? "s" : "f"}|${title}|${body}`;
        if (key === this.renderKey) return;
        this.renderKey = key;
        toggleClass(this.root, "is-pyramid", zoneId === "pyramid");
        toggleClass(this.root, "is-compact", compact);
        setShown(this.titleEl, !compact);
        setText(this.titleEl, title);
        setText(this.bodyEl, body);
    }

    private loadSeen(): void {
        if (!this.storage) return;
        try {
            const raw = this.storage.getItem(DUNGEON_TIP_STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                for (const item of parsed) {
                    if (typeof item === "string") this.seen.add(item);
                }
            }
        } catch {}
    }

    private persistSeen(): void {
        if (!this.storage) return;
        try {
            this.storage.setItem(DUNGEON_TIP_STORAGE_KEY, JSON.stringify([...this.seen].sort()));
        } catch {}
    }
}
