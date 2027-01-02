import type { BossKind } from "../../../shared/src/catalog/expedition";
import { BOSS_CHAPTER_FINALE, BOSS_CHAPTER_ID, CHAPTERS, REGION_BOSSES, type ChapterId } from "../../../shared/src/catalog/story";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { currentStep, readingOptions, textId, textNear, textReward, type StoryEvent, type StoryUpdate, type TextPlace } from "../../../shared/src/story";
import { originOf } from "../../../shared/src/world";
import { account } from "../account";
import { getCatalogLocale, localizeText, t, type MessageKey } from "../i18n";
import type { WorldState } from "../protocol/state";
import { closeButton, el, noFocus, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import {
    beatenBosses,
    cachedTextPlaces,
    formatChapterTitle,
    formatRegionBossName,
    formatRewardLine,
    formatStepTask,
    getTrackedText,
    hasReadText,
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
    readonly chapter: ChapterId;
    readonly step: number;
    readonly phase: "start" | "end" | "done" | "boss" | "bossBatch" | "bossFinale";
    readonly boss?: BossKind;
    readonly batchCount?: number;
    readonly batchBosses?: readonly BossKind[];
    readonly remaining?: number;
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
            item.phase === "start" && (story.steps[item.chapter] ?? 0) > item.step;
        if (this.activeStep && pruneDoneStart(this.activeStep.item)) {
            this.activeStep = null;
        }
        for (let i = this.queue.length - 1; i >= 0; i--) {
            if (pruneDoneStart(this.queue[i])) this.queue.splice(i, 1);
        }

        const guardEvents: Extract<StoryEvent, { chapter: ChapterId }>[] = [];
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
            if (ev.chapter === BOSS_CHAPTER_ID) {
                guardEvents.push(ev);
                continue;
            }
            const chapter = CHAPTERS[ev.chapter];
            const doneStep = chapter?.steps[ev.step];
            if (!chapter || !doneStep) continue;

            const reward: StoryReward = { alloy: doneStep.alloy, xp: doneStep.xp, points: doneStep.points };
            if (doneStep.end) {
                this.enqueue({ key: `${ev.chapter}:${ev.step}:end`, chapter: ev.chapter, step: ev.step, phase: "end", reward });
            } else {
                const nextIndex = ev.step + 1;
                const nextStep = chapter.steps[nextIndex];
                if (nextStep?.start && (story.steps[ev.chapter] ?? 0) === nextIndex) {
                    this.enqueue({ key: `${ev.chapter}:${nextIndex}:start`, chapter: ev.chapter, step: nextIndex, phase: "start", reward });
                } else {
                    this.enqueue({ key: `${ev.chapter}:${ev.step}:done`, chapter: ev.chapter, step: ev.step, phase: "done", reward });
                }
            }
        }

        if (guardEvents.length > 0) {
            const guards = CHAPTERS[BOSS_CHAPTER_ID]!;
            const totalReward: StoryReward = {
                alloy: guardEvents.reduce((sum, e) => sum + (guards.steps[e.step]?.alloy ?? 0), 0),
                xp: guardEvents.reduce((sum, e) => sum + (guards.steps[e.step]?.xp ?? 0), 0),
            };
            let minStep = guardEvents[0].step;
            let maxStep = guardEvents[0].step;
            for (const e of guardEvents) {
                if (e.step < minStep) minStep = e.step;
                if (e.step > maxStep) maxStep = e.step;
            }
            const finishedAll = maxStep >= guards.steps.length - 1;
            const liveSingle = guardEvents.length === 1 && guardEvents[0].boss ? guardEvents[0] : undefined;
            if (liveSingle && liveSingle.boss) {
                this.enqueue({
                    key: `${BOSS_CHAPTER_ID}:${liveSingle.step}:boss:${liveSingle.boss}`,
                    chapter: BOSS_CHAPTER_ID,
                    step: liveSingle.step,
                    phase: "boss",
                    boss: liveSingle.boss,
                    reward: totalReward,
                });
                if (finishedAll) {
                    this.enqueue({
                        key: `${BOSS_CHAPTER_ID}:finale`,
                        chapter: BOSS_CHAPTER_ID,
                        step: maxStep,
                        phase: "bossFinale",
                    });
                }
            } else if (finishedAll) {
                this.enqueue({
                    key: `${BOSS_CHAPTER_ID}:finale`,
                    chapter: BOSS_CHAPTER_ID,
                    step: maxStep,
                    phase: "bossFinale",
                    reward: totalReward,
                });
            } else {
                const beaten = beatenBosses();
                const batchBosses: BossKind[] = [];
                for (const entry of REGION_BOSSES) {
                    const hit = entry.kinds.find((k) => beaten.has(k));
                    if (hit) batchBosses.push(hit);
                }
                const remaining = Math.max(0, guards.steps.length - (maxStep + 1));
                this.enqueue({
                    key: `${BOSS_CHAPTER_ID}:batch:${minStep}-${maxStep}`,
                    chapter: BOSS_CHAPTER_ID,
                    step: maxStep,
                    phase: "bossBatch",
                    batchCount: maxStep + 1,
                    batchBosses,
                    remaining,
                    reward: totalReward,
                });
            }
        }

        const curIndex = story.steps[zoneId] ?? 0;
        const cur = currentStep(zoneId, story.steps);
        if (cur?.start) {
            this.enqueue({ key: `${zoneId}:${curIndex}:start`, chapter: zoneId, step: curIndex, phase: "start" });
        } else if (zoneId in CHAPTERS && (story.steps[BOSS_CHAPTER_ID] ?? 0) === 0) {
            const guardsCur = currentStep(BOSS_CHAPTER_ID, story.steps);
            if (guardsCur?.start) {
                this.enqueue({ key: `${BOSS_CHAPTER_ID}:0:start`, chapter: BOSS_CHAPTER_ID, step: 0, phase: "start" });
            }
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
        if (item.phase === "boss") {
            const target = item.boss ? REGION_BOSSES.find((b) => b.kinds.includes(item.boss!)) : undefined;
            return target ? localizeText(target.end) : "";
        }
        if (item.phase === "bossFinale") {
            return localizeText(BOSS_CHAPTER_FINALE);
        }
        if (item.phase === "bossBatch") {
            const count = item.batchCount ?? 1;
            const left = item.remaining ?? 0;
            const names = (item.batchBosses ?? []).map((kind) => t(`mob.${kind}` as MessageKey));
            if (names.length > 0) {
                return t("story.bossBatch", { count, names: names.join(t("book.comma")), left });
            }
            return t("story.bossBatchPlain", { count, left });
        }
        const step = CHAPTERS[item.chapter]?.steps[item.step];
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
            const chapter = CHAPTERS[item.chapter];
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
        if (!alive) {
            this.hideTask();
            return;
        }
        const step = currentStep(zoneId, story.steps);
        let text = "";
        if (step) {
            const checkpointDone = Boolean(state.zone?.open?.some((i) => i !== 0));
            const readDone = step.read ? readingOptions(step.read).some((n) => hasReadText(textId(zoneId, n))) : false;
            text = formatStepTask(step, story.kills, checkpointDone, readDone);
        } else if (zoneId in CHAPTERS && currentStep(BOSS_CHAPTER_ID, story.steps)) {
            const guards = CHAPTERS[BOSS_CHAPTER_ID]!;
            const done = Math.min(guards.steps.length, story.steps[BOSS_CHAPTER_ID] ?? 0);
            const total = guards.steps.length;
            const regionBoss = REGION_BOSSES.find((b) => b.zone === zoneId);
            if (regionBoss) {
                const beaten = beatenBosses();
                const localDone = regionBoss.kinds.some((k) => beaten.has(k));
                text = localDone
                    ? t("story.taskBossDone", { done, total })
                    : t("story.taskBossLocal", { done, total, boss: formatRegionBossName(regionBoss.kinds, true) });
            }
        }
        if (!text) {
            this.hideTask();
            return;
        }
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
