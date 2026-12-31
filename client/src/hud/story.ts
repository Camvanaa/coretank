import { CHAPTERS } from "../../../shared/src/catalog/story";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { currentStep, textNear, textReward, type StoryUpdate, type TextPlace } from "../../../shared/src/story";
import { originOf } from "../../../shared/src/world";
import { account } from "../account";
import { getCatalogLocale, localizeText, t, type MessageKey } from "../i18n";
import type { WorldState } from "../protocol/state";
import { closeButton, el, noFocus, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import {
    cachedTextPlaces,
    formatChapterTitle,
    formatRewardLine,
    formatStepTask,
    getTrackedText,
    recordReadText,
    syncLiveStory,
} from "./storyState";

export interface StoryReward {
    readonly alloy?: number;
    readonly xp?: number;
    readonly points?: number;
}

export interface StoryQueueItem {
    readonly key: string;
    readonly zone: ZoneId;
    readonly step: number;
    readonly phase: "start" | "end" | "done";
    readonly reward?: StoryReward;
}

interface ActiveStep {
    readonly item: StoryQueueItem;
    remainingMs: number;
}

const MIN_STEP_MS = 5000;
const MAX_STEP_MS = 10_000;
const RESUME_MIN_MS = 2500;

/** Reading duration scales with length, clamped to 5–10 s. */
export function storyStepDurationMs(text: string): number {
    const ms = getCatalogLocale() === "zh"
        ? MIN_STEP_MS + Math.max(0, text.length - 30) * 75
        : MIN_STEP_MS + Math.max(0, text.length - 90) * 28;
    return Math.round(Math.max(MIN_STEP_MS, Math.min(MAX_STEP_MS, ms)));
}

/**
 * Top-centre story strip and under-minimap current task line.
 * Proximity text points take priority over queued chapter step beats and never wait for the server.
 */
export class StoryHud {
    private readonly titleEl = el("span", "zone-story-title ol-thin");
    private readonly bodyEl = el("p", "zone-story-body ol-thin");
    private readonly rewardEl = el("div", "zone-story-reward ol-thin", { hidden: true });
    private readonly content = el("div", "zone-story-content", {}, [this.titleEl, this.bodyEl, this.rewardEl]);
    private readonly closeBtn: HTMLButtonElement;
    public readonly strip: HTMLElement;

    private readonly taskTextEl = el("span", "zone-task-text");
    public readonly task: HTMLButtonElement;
    private readonly trackTextEl = el("span", "zone-task-text");
    public readonly track: HTMLButtonElement;

    private accountScope: string | undefined;
    private lastZone: ZoneId | null = null;
    private lastNow = 0;
    private readonly seenKeys = new Set<string>();
    private readonly rewardedTexts = new Set<string>();
    private readonly queue: StoryQueueItem[] = [];
    private activeStep: ActiveStep | null = null;
    private nearText: { readonly zone: ZoneId; readonly place: TextPlace } | null = null;
    private nearTextReward: StoryReward | undefined;
    private dismissedTextId = "";

    private stripKey = "";
    private taskKey = "";
    private trackKey = "";
    private clearPx = -1;

    public constructor(
        private readonly onOpenLore: () => void,
        private readonly onOpenTrackedMap?: (zone: ZoneId, x: number, y: number) => void
    ) {
        this.closeBtn = closeButton("zone-story-close", () => this.skip());
        this.closeBtn.setAttribute("aria-label", t("story.skip"));
        this.closeBtn.title = t("story.skip");
        this.closeBtn.addEventListener("click", (e) => e.stopPropagation());

        this.strip = el(
            "div",
            "zone-story",
            { hidden: true, role: "status", "aria-live": "polite" },
            [this.content, this.closeBtn]
        );

        this.task = el(
            "button",
            "zone-task ol-thin",
            { type: "button", hidden: true, title: t("story.openLore"), "aria-label": t("story.openLore") },
            [el("i", "zone-task-mark", { "aria-hidden": "true" }), this.taskTextEl]
        );
        noFocus(this.task);
        this.task.addEventListener("click", (e) => {
            e.stopPropagation();
            this.onOpenLore();
        });

        this.track = el(
            "button",
            "zone-task zone-track ol-thin",
            { type: "button", hidden: true, title: t("map.title"), "aria-label": t("map.trackedText") },
            [el("i", "zone-task-mark is-track", { "aria-hidden": "true" }), this.trackTextEl]
        );
        noFocus(this.track);
        this.track.addEventListener("click", (e) => {
            e.stopPropagation();
            const tracked = getTrackedText();
            if (tracked) this.onOpenTrackedMap?.(tracked.zone, tracked.place.x, tracked.place.y);
        });
    }

    public applyLocale(): void {
        const skip = t("story.skip");
        this.closeBtn.setAttribute("aria-label", skip);
        this.closeBtn.title = skip;
        const openLore = t("story.openLore");
        this.task.title = openLore;
        this.task.setAttribute("aria-label", openLore);
        this.track.title = t("map.title");
        this.stripKey = "";
        this.taskKey = "";
        this.trackKey = "";
    }

    /** Clears transient queue and active banners (when leaving Expedition or switching accounts). */
    public resetSession(clearDedupe = false): void {
        this.queue.length = 0;
        this.activeStep = null;
        this.nearText = null;
        this.nearTextReward = undefined;
        this.dismissedTextId = "";
        this.lastZone = null;
        this.lastNow = 0;
        if (clearDedupe) {
            this.seenKeys.clear();
            this.rewardedTexts.clear();
        }
        this.hideStrip();
        this.hideTask();
        this.hideTrack();
    }

    public skip(): void {
        if (this.nearText && this.dismissedTextId !== this.nearText.place.id) {
            this.dismissedTextId = this.nearText.place.id;
            if (this.activeStep) {
                this.activeStep.remainingMs = Math.max(this.activeStep.remainingMs, RESUME_MIN_MS);
            }
            this.showCurrentStrip(true);
            return;
        }
        if (this.activeStep) {
            this.activeStep = null;
            this.popNextStep();
            this.showCurrentStrip(true);
        }
    }

    /** Direct preview helper: displays a specific text point or step beat without needing a live WorldState. */
    public showPreview(
        mode:
            | { readonly kind: "text"; readonly title: string; readonly body: string; readonly reward?: StoryReward }
            | { readonly kind: "step"; readonly title: string; readonly body: string; readonly reward?: StoryReward }
    ): void {
        const rewardText = mode.reward ? formatRewardLine(mode.reward) : "";
        const key = `preview|${mode.kind}|${mode.title}|${mode.body}|${rewardText}`;
        if (key !== this.stripKey) {
            this.stripKey = key;
            this.content.scrollTop = 0;
            toggleClass(this.strip, "is-text", mode.kind === "text");
            toggleClass(this.strip, "is-step", mode.kind === "step");
            setText(this.titleEl, mode.title);
            setText(this.bodyEl, mode.body);
            setText(this.rewardEl, rewardText);
            setShown(this.rewardEl, rewardText !== "");
        }
        setShown(this.strip, true);
    }

    public update(
        state: WorldState,
        zoneId: ZoneId | null,
        alive: boolean,
        mapOpen: boolean,
        now: number,
        clearance: () => number
    ): void {
        const acctId = account?.id;
        if (acctId !== this.accountScope) {
            this.accountScope = acctId;
            this.resetSession(true);
        }

        if (!zoneId) {
            if (!state.crossing.active) {
                syncLiveStory(undefined, null);
                this.resetSession(false);
            } else {
                this.hideStrip();
                this.hideTask();
                this.hideTrack();
            }
            return;
        }

        const story = state.story;
        const checkpointDone = Boolean(state.zone?.open?.some((i) => i !== 0));
        syncLiveStory(story, zoneId, checkpointDone);

        if (!story) {
            this.lastNow = now;
            this.hideStrip();
            this.hideTask();
            this.hideTrack();
            return;
        }

        const player = alive ? state.getPlayer() : null;
        this.updateProximity(zoneId, player ? { x: player.worldX, y: player.worldY } : null);
        this.ingestStory(state, story, zoneId);
        this.lastZone = zoneId;

        const dt = this.lastNow > 0 ? Math.min(250, Math.max(0, now - this.lastNow)) : 0;
        this.lastNow = now;

        const canShow = alive && !mapOpen;
        const showingText = canShow && this.nearText !== null && this.dismissedTextId !== this.nearText.place.id;

        if (showingText) {
            if (this.activeStep) {
                this.activeStep.remainingMs = Math.max(this.activeStep.remainingMs, RESUME_MIN_MS);
            }
        } else if (canShow) {
            if (this.activeStep) {
                this.activeStep.remainingMs -= dt;
                if (this.activeStep.remainingMs <= 0) this.activeStep = null;
            }
            if (!this.activeStep) this.popNextStep();
        }

        this.showCurrentStrip(canShow);
        if (!this.strip.hidden) {
            const minBottom = clearance();
            const px = minBottom > 0 ? Math.round(minBottom + 8) : 0;
            if (px !== this.clearPx) {
                this.clearPx = px;
                setStyle(this.strip, "--story-clear", px > 0 ? `${px}px` : "0px");
            }
        }

        this.updateTask(state, story, zoneId, alive);
        this.updateTrack(zoneId, alive);
    }

    private updateProximity(zoneId: ZoneId, pos: { x: number; y: number } | null): void {
        if (!pos) {
            this.nearText = null;
            this.nearTextReward = undefined;
            this.dismissedTextId = "";
            return;
        }
        const near = textNear(cachedTextPlaces(zoneId), pos.x, pos.y);
        if (!near) {
            this.nearText = null;
            this.nearTextReward = undefined;
            this.dismissedTextId = "";
            return;
        }
        if (this.nearText?.place.id !== near.id) {
            this.nearText = { zone: zoneId, place: near };
            this.nearTextReward = undefined;
            if (this.dismissedTextId !== near.id) this.dismissedTextId = "";
        }
    }

    private ingestStory(state: WorldState, story: StoryUpdate, zoneId: ZoneId): void {
        // Drop any obsolete "start" beats for steps already completed
        const pruneDoneStart = (item: StoryQueueItem): boolean =>
            item.phase === "start" && (story.steps[item.zone] ?? 0) > item.step;
        if (this.activeStep && pruneDoneStart(this.activeStep.item)) {
            this.activeStep = null;
        }
        for (let i = this.queue.length - 1; i >= 0; i--) {
            if (pruneDoneStart(this.queue[i])) this.queue.splice(i, 1);
        }

        for (const ev of state.storyEvents.splice(0)) {
            if ("text" in ev) {
                recordReadText(ev.text);
                if (!this.rewardedTexts.has(ev.text)) {
                    this.rewardedTexts.add(ev.text);
                    if (this.nearText?.place.id === ev.text) {
                        const textZone = ev.text.split(".")[0] as ZoneId;
                        const base = textReward(textZone);
                        this.nearTextReward = ev.points ? { ...base, points: ev.points } : base;
                    }
                }
                continue;
            }
            // Resolve which region owns this step index (handles a border-crossing race if an event arrived right before clear)
            let evZone: ZoneId = zoneId;
            if (
                (story.steps[zoneId] ?? 0) <= ev.step &&
                this.lastZone &&
                this.lastZone !== zoneId &&
                (story.steps[this.lastZone] ?? 0) > ev.step
            ) {
                evZone = this.lastZone;
            }
            const chapter = CHAPTERS[evZone];
            const doneStep = chapter?.steps[ev.step];
            if (!chapter || !doneStep) continue;

            const reward: StoryReward = { alloy: doneStep.alloy, xp: doneStep.xp, points: doneStep.points };
            if (doneStep.end) {
                this.enqueue({ key: `${evZone}:${ev.step}:end`, zone: evZone, step: ev.step, phase: "end", reward });
            } else {
                const nextIndex = ev.step + 1;
                const nextStep = chapter.steps[nextIndex];
                if (nextStep?.start && (story.steps[evZone] ?? 0) === nextIndex) {
                    this.enqueue({ key: `${evZone}:${nextIndex}:start`, zone: evZone, step: nextIndex, phase: "start", reward });
                } else {
                    this.enqueue({ key: `${evZone}:${ev.step}:done`, zone: evZone, step: ev.step, phase: "done", reward });
                }
            }
        }

        const curIndex = story.steps[zoneId] ?? 0;
        const cur = currentStep(zoneId, story.steps);
        if (cur?.start) {
            this.enqueue({ key: `${zoneId}:${curIndex}:start`, zone: zoneId, step: curIndex, phase: "start" });
        }
    }

    private enqueue(item: StoryQueueItem): void {
        if (this.seenKeys.has(item.key)) return;
        this.seenKeys.add(item.key);
        this.queue.push(item);
    }

    private popNextStep(): void {
        const next = this.queue.shift();
        if (!next) return;
        const text = this.resolveStepBody(next);
        if (!text) return;
        this.activeStep = { item: next, remainingMs: storyStepDurationMs(text) };
    }

    private resolveStepBody(item: StoryQueueItem): string {
        const step = CHAPTERS[item.zone]?.steps[item.step];
        if (!step) return "";
        if (item.phase === "start") return step.start ? localizeText(step.start) : "";
        if (item.phase === "end") return step.end ? localizeText(step.end) : "";
        return t("story.stepDone", { task: localizeText(step.task) });
    }

    private showCurrentStrip(canShow: boolean): void {
        if (!canShow) {
            this.hideStrip();
            return;
        }
        if (this.nearText && this.dismissedTextId !== this.nearText.place.id) {
            const { place } = this.nearText;
            const title = localizeText(place.place);
            const body = localizeText(place.text);
            const rewardText = this.nearTextReward ? formatRewardLine(this.nearTextReward) : "";
            const key = `text|${place.id}|${title}|${body}|${rewardText}`;
            if (key !== this.stripKey) {
                this.stripKey = key;
                this.content.scrollTop = 0;
                toggleClass(this.strip, "is-text", true);
                toggleClass(this.strip, "is-step", false);
                setText(this.titleEl, title);
                setText(this.bodyEl, body);
                setText(this.rewardEl, rewardText);
                setShown(this.rewardEl, rewardText !== "");
            }
            setShown(this.strip, true);
            return;
        }
        if (this.activeStep) {
            const { item } = this.activeStep;
            const chapter = CHAPTERS[item.zone];
            if (!chapter) {
                this.hideStrip();
                return;
            }
            const title = formatChapterTitle(chapter);
            const body = this.resolveStepBody(item);
            const line = item.reward ? formatRewardLine(item.reward) : "";
            // Beside the next task it would read like the reward for that one
            const rewardText = line && item.phase === "start" ? t("story.rewardPrevious", { reward: line }) : line;
            const key = `step|${item.key}|${title}|${body}|${rewardText}`;
            if (key !== this.stripKey) {
                this.stripKey = key;
                this.content.scrollTop = 0;
                toggleClass(this.strip, "is-text", false);
                toggleClass(this.strip, "is-step", true);
                setText(this.titleEl, title);
                setText(this.bodyEl, body);
                setText(this.rewardEl, rewardText);
                setShown(this.rewardEl, rewardText !== "");
            }
            setShown(this.strip, true);
            return;
        }
        this.hideStrip();
    }

    private hideStrip(): void {
        if (!this.strip.hidden) setShown(this.strip, false);
    }

    private updateTask(state: WorldState, story: StoryUpdate, zoneId: ZoneId, alive: boolean): void {
        const step = alive ? currentStep(zoneId, story.steps) : undefined;
        if (!step) {
            this.hideTask();
            return;
        }
        const checkpointDone = Boolean(state.zone?.open?.some((i) => i !== 0));
        const text = formatStepTask(step, story.kills, checkpointDone);
        const key = `${zoneId}|${text}`;
        if (key !== this.taskKey) {
            this.taskKey = key;
            setText(this.taskTextEl, text);
        }
        setShown(this.task, true);
    }

    private hideTask(): void {
        if (!this.task.hidden) setShown(this.task, false);
        this.taskKey = "";
    }

    private updateTrack(zoneId: ZoneId, alive: boolean): void {
        const tracked = alive && originOf(zoneId) ? getTrackedText() : null;
        if (!tracked) {
            this.hideTrack();
            return;
        }
        const place = localizeText(tracked.place.place);
        const text = tracked.zone === zoneId
            ? t("story.trackLocal", { place })
            : t("story.trackRemote", { place, zone: t(`mode.${tracked.zone}` as MessageKey) });
        const key = `${zoneId}|${tracked.place.id}|${text}`;
        if (key !== this.trackKey) {
            this.trackKey = key;
            setText(this.trackTextEl, text);
            this.track.setAttribute("aria-label", text);
        }
        setShown(this.track, true);
    }

    private hideTrack(): void {
        if (!this.track.hidden) setShown(this.track, false);
        this.trackKey = "";
    }
}
