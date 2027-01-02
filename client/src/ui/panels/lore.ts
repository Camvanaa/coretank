import type { Account } from "../../../../shared/src/account";
import type { BossKind } from "../../../../shared/src/catalog/expedition";
import {
    BOSS_CHAPTER_FINALE,
    BOSS_CHAPTER_ID,
    CHAPTERS,
    REGION_BOSSES,
    TEXT_COLLECTION_POINTS,
    TEXT_POINTS,
    type Chapter,
    type ChapterId,
    type TextLook,
} from "../../../../shared/src/catalog/story";
import type { ZoneId } from "../../../../shared/src/layeredMap";
import type { SquadZone } from "../../../../shared/src/squad";
import { chapterOpen, currentStep, readingOptions, textId, zoneOpen, type StoryProgress } from "../../../../shared/src/story";
import { account as currentAccount } from "../../account";
import {
    beatenBosses,
    clearTrackedText,
    formatChapterRequirement,
    formatChapterTitle,
    formatPointsBadge,
    formatRegionBossName,
    formatStepTask,
    getStoryRevision,
    getTrackedText,
    hasExtraCheckpoint,
    mergedStoryProgress,
    setTrackedText,
    type TrackedText,
} from "../../hud/storyState";
import { getLocale, localizeText, t, type MessageKey } from "../../i18n";
import { closeButton, el, noFocus } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { icon } from "../home/parts";
import { Panel, type PanelHost } from "./frame";

const CHAPTER_LIST = Object.entries(CHAPTERS) as [ChapterId, Chapter][];
const TEXT_ZONE_LIST = Object.entries(TEXT_POINTS) as [ZoneId, readonly NonNullable<(typeof TEXT_POINTS)[ZoneId]>[number][]][];

const LOOK_ICONS: Readonly<Record<TextLook, string>> = {
    stone: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3 13.5v-1.6h10v1.6ZM4.2 11V3.2L5.4 2h5.2l1.2 1.2V11Zm1.8-6.4h4v1.1H6Zm0 2.2h3.2v1.1H6Z"/></svg>',
    wreck: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="9" r="4.4" fill="currentColor"/><path fill="currentColor" d="M9.6 7.3h5l-1 1.7.8 1.5h-4.8Z"/><path fill="none" stroke="var(--wreck-crack, #6b2525)" stroke-width="1.3" stroke-linecap="round" d="M5.4 7.2 7.8 10.6"/></svg>',
    mast: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M8 14V2.5M4.5 5h7M5.5 7.8h5M3.5 14 8 8.8 12.5 14"/><circle cx="8" cy="2.5" r="1.5" fill="currentColor"/></svg>',
};

const TRACK_FLAG_SVG =
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 14V2.5l9.5 4.1L4 10.6" fill="none" stroke="var(--flag-ol, #161b22)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 2.5 13.5 6.6 4 10.6Z" fill="var(--flag-fill, currentColor)"/><path d="M4 14V2.5" stroke="var(--flag-pole, #ffffff)" stroke-width="1.5" stroke-linecap="round"/></svg>';

const EMPTY_STORY: StoryProgress = { steps: {}, kills: {}, texts: [] };

/** Standalone top-left Lore & World Records panel (opened from the red achievement badge button). */
export class LorePanel extends Panel {
    private readonly lore = el("div", "pn-scroll pn-lore");
    private drawnLore: string | undefined;
    private storyRev = -1;
    private lastAccount: Account | undefined;
    private readonly expandedChapters = new Set<ChapterId>();
    private readonly expandedTextZones = new Set<ZoneId>();
    private readonly manualCollapsedTextZones = new Set<ZoneId>();
    private textZonesInit = false;
    private lastAutoTrackedZone: ZoneId | null = null;
    private openTextId: string | null = null;

    public constructor(host: PanelHost, private readonly zone: SquadZone | null) {
        super("lore", host, "panel.lore");
        if (zone && (zone in CHAPTERS)) {
            const steps = mergedStoryProgress(currentAccount?.story)?.steps;
            if (steps && !currentStep(zone as ZoneId, steps) && currentStep(BOSS_CHAPTER_ID, steps)) {
                this.expandedChapters.add(BOSS_CHAPTER_ID);
            } else {
                this.expandedChapters.add(zone as ChapterId);
            }
        }
        this.body.append(this.lore);
    }

    public override sync(): void {
        super.sync();
        const rev = getStoryRevision();
        if (rev === this.storyRev) return;
        this.storyRev = rev;
        const acct = currentAccount ?? this.lastAccount;
        if (acct) this.renderLore(acct, mergedStoryProgress(acct.story) ?? EMPTY_STORY);
    }

    public override escape(): boolean {
        if (this.openTextId !== null) {
            this.openTextId = null;
            if (this.lastAccount) this.renderLore(this.lastAccount, mergedStoryProgress(this.lastAccount.story) ?? EMPTY_STORY);
            return true;
        }
        return super.escape();
    }

    protected update(acct: Account): void {
        this.lastAccount = acct;
        this.storyRev = getStoryRevision();
        this.renderLore(acct, mergedStoryProgress(acct.story) ?? EMPTY_STORY);
    }

    private checkpointDone(acct: Account, zone: ZoneId): boolean {
        if (acct.starts?.[zone]?.open?.some((i) => i !== 0)) return true;
        return hasExtraCheckpoint(zone);
    }

    private orderedTextZones(): readonly [ZoneId, readonly NonNullable<(typeof TEXT_POINTS)[ZoneId]>[number][]][] {
        const current = this.zone && this.zone in TEXT_POINTS ? (this.zone as ZoneId) : null;
        if (!current) return TEXT_ZONE_LIST;
        const out: [ZoneId, readonly NonNullable<(typeof TEXT_POINTS)[ZoneId]>[number][]][] = [];
        for (const entry of TEXT_ZONE_LIST) {
            if (entry[0] === current) out.unshift(entry);
            else out.push(entry);
        }
        return out;
    }

    private syncDefaultTextZones(
        story: StoryProgress,
        readSet: ReadonlySet<string>,
        tracked: TrackedText | null,
        ordered: readonly [ZoneId, readonly NonNullable<(typeof TEXT_POINTS)[ZoneId]>[number][]][]
    ): void {
        const current = this.zone && this.zone in TEXT_POINTS ? (this.zone as ZoneId) : null;
        if (!this.textZonesInit) {
            this.textZonesInit = true;
            if (current) this.expandedTextZones.add(current);
            if (tracked) this.expandedTextZones.add(tracked.zone);
            if (!current && !tracked) {
                const firstOpenIncomplete = ordered.find(
                    ([z, pts]) => zoneOpen(z, story.steps) && pts.some((_, i) => !readSet.has(textId(z, i + 1)))
                );
                if (firstOpenIncomplete) this.expandedTextZones.add(firstOpenIncomplete[0]);
            }
            this.lastAutoTrackedZone = tracked?.zone ?? null;
            return;
        }
        if (tracked && tracked.zone !== this.lastAutoTrackedZone) {
            this.lastAutoTrackedZone = tracked.zone;
            if (!this.manualCollapsedTextZones.has(tracked.zone)) {
                this.expandedTextZones.add(tracked.zone);
            }
        } else if (!tracked) {
            this.lastAutoTrackedZone = null;
        }
    }

    private renderLore(acct: Account, story: StoryProgress): void {
        const readSet = new Set(story.texts);
        const beaten = beatenBosses();
        const tracked = getTrackedText();
        const orderedZones = this.orderedTextZones();
        this.syncDefaultTextZones(story, readSet, tracked, orderedZones);

        const cpKey = CHAPTER_LIST.map(([id]) => (id !== BOSS_CHAPTER_ID && this.checkpointDone(acct, id) ? "1" : "0")).join("");
        const key = [
            getLocale(),
            cpKey,
            CHAPTER_LIST.map(([id]) => `${story.steps[id] ?? 0}:${story.kills[id] ?? 0}`).join(","),
            [...beaten].sort().join(","),
            story.texts.length,
            tracked?.place.id ?? "",
            [...this.expandedChapters].sort().join(","),
            [...this.expandedTextZones].sort().join(","),
            this.openTextId ?? "",
        ].join("|");
        if (key === this.drawnLore) return;
        this.drawnLore = key;

        const { scrollTop } = this.lore;
        const nodes: HTMLElement[] = [];

        nodes.push(el("div", "pn-section ol-thin", {}, [t("book.loreChapters")]));
        const chaptersWrap = el("div", "pn-lore-chapters");
        for (const [chapterId, chapter] of CHAPTER_LIST) {
            chaptersWrap.append(this.buildChapterCard(acct, story, chapterId, chapter, readSet, beaten));
        }
        nodes.push(chaptersWrap);

        const totalTexts = TEXT_ZONE_LIST.reduce((sum, [, pts]) => sum + pts.length, 0);
        const totalRead = TEXT_ZONE_LIST.reduce(
            (sum, [z, pts]) => sum + pts.filter((_, i) => readSet.has(textId(z, i + 1))).length,
            0
        );
        nodes.push(el("div", "pn-section ol-thin", {}, [`${t("book.loreTexts")} ${totalRead}/${totalTexts}`]));
        if (tracked) {
            nodes.push(this.buildTrackBar(acct, tracked));
        }
        const groupsWrap = el("div", "pn-lore-groups");
        for (const [zone, points] of orderedZones) {
            groupsWrap.append(this.buildTextGroup(acct, story, zone, points, readSet, tracked));
        }
        nodes.push(groupsWrap);

        this.lore.replaceChildren(...nodes);
        this.lore.scrollTop = scrollTop;
    }

    private buildTrackBar(acct: Account, tracked: TrackedText): HTMLElement {
        const flag = el("span", "pn-lore-flag is-lit", { "aria-hidden": "true" });
        flag.innerHTML = TRACK_FLAG_SVG;
        const label = `${t("book.loreTracking")}${t("book.colon")}${localizeText(tracked.place.place)} · ${t(`mode.${tracked.zone}` as MessageKey)}`;
        const stopBtn = el(
            "button",
            "pn-lore-track-stop ol-thin",
            { type: "button" },
            [t("book.loreUntrack")]
        );
        noFocus(stopBtn);
        stopBtn.addEventListener("click", () => {
            clearTrackedText();
            this.storyRev = getStoryRevision();
            this.renderLore(acct, mergedStoryProgress(acct.story) ?? EMPTY_STORY);
        });
        return el("div", "pn-lore-track-bar", {}, [
            flag,
            el("span", "pn-lore-track-text ol-thin", { title: label }, [label]),
            stopBtn,
        ]);
    }

    private buildChapterCard(
        acct: Account,
        story: StoryProgress,
        chapterId: ChapterId,
        chapter: Chapter,
        readSet: ReadonlySet<string>,
        beaten: ReadonlySet<BossKind>
    ): HTMLElement {
        const isBossChapter = chapterId === BOSS_CHAPTER_ID;
        const total = chapter.steps.length;
        const done = Math.min(total, story.steps[chapterId] ?? 0);
        const open = chapterOpen(chapterId, story.steps);
        const completed = done >= total;
        const expanded = open && this.expandedChapters.has(chapterId);
        const curStep = open && !completed ? chapter.steps[done] : undefined;
        const kills = story.kills[chapterId] ?? 0;
        const cpDone = isBossChapter ? false : this.checkpointDone(acct, chapterId);
        const curReadDone = !isBossChapter && curStep?.read
            ? readingOptions(curStep.read).some((n) => readSet.has(textId(chapterId, n)))
            : false;

        const zoneLabel = isBossChapter ? t("book.loreAllZones") : t(`mode.${chapterId}` as MessageKey);
        const titleLine = el("div", "pn-lore-ch-top", {}, [
            el("span", "pn-lore-ch-title ol-thin", {}, [formatChapterTitle(chapter)]),
            el("span", "pn-lore-ch-zone ol-thin", {}, [zoneLabel]),
        ]);
        const subText = !open
            ? formatChapterRequirement(chapter)
            : completed
              ? t("book.loreDone")
              : isBossChapter
                ? t("book.loreBossSub")
                : formatStepTask(curStep!, kills, cpDone, curReadDone);
        const subLine = el("div", `pn-lore-ch-sub${open ? "" : " is-locked"}`, {}, [subText]);

        const rightChildren: HTMLElement[] = [];
        if (!open) {
            rightChildren.push(
                el("span", "pn-lore-badge is-locked ol-thin", {}, [icon(SILHOUETTES.lock, "pn-lore-lock"), t("book.loreLocked")])
            );
        } else if (completed) {
            rightChildren.push(el("span", "pn-lore-badge is-done ol-thin", {}, [`✓ ${done}/${total}`]));
        } else {
            rightChildren.push(el("span", "pn-lore-badge ol-thin", {}, [`${done}/${total}`]));
        }
        if (open) {
            rightChildren.push(icon(SILHOUETTES.chevDown, `pn-lore-chev${expanded ? " is-open" : ""}`));
        }

        const headBtn = el(
            "button",
            `pn-lore-ch-head${open ? "" : " is-locked"}`,
            {
                type: "button",
                disabled: !open,
                "aria-expanded": open ? String(expanded) : undefined,
            },
            [
                el("div", "pn-lore-ch-info", {}, [titleLine, subLine]),
                el("div", "pn-lore-ch-right", {}, rightChildren),
            ]
        );
        noFocus(headBtn);
        if (open) {
            headBtn.addEventListener("click", () => {
                if (this.expandedChapters.has(chapterId)) this.expandedChapters.delete(chapterId);
                else this.expandedChapters.add(chapterId);
                this.renderLore(acct, mergedStoryProgress(acct.story) ?? EMPTY_STORY);
            });
        }

        const isCurrentZone = open && !completed && (
            isBossChapter
                ? Boolean(this.zone && (this.zone in CHAPTERS) && !currentStep(this.zone as ZoneId, story.steps))
                : chapterId === this.zone
        );
        const card = el(
            "div",
            `pn-lore-ch${!open ? " is-locked" : completed ? " is-done" : " is-open"}${isCurrentZone ? " is-current" : ""}${expanded ? " is-expanded" : ""}`,
            { "data-chapter": chapterId },
            [headBtn]
        );

        if (expanded) {
            const body = el("div", "pn-lore-ch-body");
            if (isBossChapter) {
                if (chapter.steps[0]?.start) {
                    body.append(el("p", "pn-lore-quote", {}, [localizeText(chapter.steps[0].start)]));
                }
                for (const target of REGION_BOSSES) {
                    const isBeaten = completed || target.kinds.some((k) => beaten.has(k));
                    const state = isBeaten ? "done" : "current";
                    const mark = isBeaten ? "✓" : "▸";
                    const label = `${t(`mode.${target.zone}` as MessageKey)} · ${formatRegionBossName(target.kinds)}`;
                    const statusBadge = el(
                        "span",
                        `pn-lore-badge${isBeaten ? " is-done" : ""} ol-thin`,
                        {},
                        [t(isBeaten ? "book.loreBossBeaten" : "book.loreBossPending")]
                    );
                    const rowHead = el("div", "pn-lore-step-head", {}, [
                        el("span", `pn-lore-step-mark is-${state} ol-thin`, { "aria-hidden": "true" }, [mark]),
                        el("span", "pn-lore-step-task", {}, [label]),
                        statusBadge,
                    ]);
                    const stepEl = el("div", `pn-lore-step is-${state}`, {}, [rowHead]);
                    if (isBeaten) {
                        stepEl.append(el("p", "pn-lore-quote", {}, [localizeText(target.end)]));
                    }
                    body.append(stepEl);
                }
                if (completed) {
                    body.append(
                        el("div", "pn-lore-step is-done", {}, [
                            el("p", "pn-lore-quote", {}, [localizeText(BOSS_CHAPTER_FINALE)]),
                        ])
                    );
                }
            } else {
                chapter.steps.forEach((step, idx) => {
                    const state = idx < done ? "done" : idx === done ? "current" : "future";
                    const mark = state === "done" ? "✓" : state === "current" ? "▸" : "·";
                    const stepReadDone = step.read
                        ? readingOptions(step.read).some((n) => readSet.has(textId(chapterId, n)))
                        : false;
                    const label = state === "future"
                        ? t("book.loreStepNum", { n: idx + 1 })
                        : state === "current"
                          ? formatStepTask(step, kills, cpDone, stepReadDone)
                          : localizeText(step.task);

                    const rowHead = el("div", "pn-lore-step-head", {}, [
                        el("span", `pn-lore-step-mark is-${state} ol-thin`, { "aria-hidden": "true" }, [mark]),
                        el("span", "pn-lore-step-task", {}, [label]),
                    ]);
                    if (step.points) {
                        rowHead.append(
                            el("span", `pn-lore-pts ol-thin${state === "done" ? " is-earned" : ""}`, {}, [formatPointsBadge(step.points)])
                        );
                    }

                    const stepEl = el("div", `pn-lore-step is-${state}`, {}, [rowHead]);
                    if (state === "done" || state === "current") {
                        if (step.start) {
                            stepEl.append(el("p", "pn-lore-quote", {}, [localizeText(step.start)]));
                        }
                        if (state === "done" && step.end) {
                            stepEl.append(el("p", "pn-lore-quote", {}, [localizeText(step.end)]));
                        }
                    }
                    body.append(stepEl);
                });
            }
            card.append(body);
        }

        return card;
    }

    private buildTextGroup(
        acct: Account,
        story: StoryProgress,
        zone: ZoneId,
        points: readonly NonNullable<(typeof TEXT_POINTS)[ZoneId]>[number][],
        readSet: ReadonlySet<string>,
        tracked: TrackedText | null
    ): HTMLElement {
        const readCount = points.filter((_, i) => readSet.has(textId(zone, i + 1))).length;
        const done = readCount === points.length;
        const open = zoneOpen(zone, story.steps);
        const expanded = this.expandedTextZones.has(zone);
        const lockedTip = open ? undefined : t("map.firstForgeRequirement");

        const rightChildren: HTMLElement[] = [];
        if (!open) {
            rightChildren.push(
                el("span", "pn-lore-badge is-locked ol-thin", {}, [icon(SILHOUETTES.lock, "pn-lore-lock"), t("book.loreLocked")])
            );
        }
        rightChildren.push(
            el(
                "span",
                `pn-lore-pts ol-thin${done ? " is-earned" : ""}`,
                { title: t("book.loreTextRewardTip", { n: TEXT_COLLECTION_POINTS }) },
                [formatPointsBadge(TEXT_COLLECTION_POINTS)]
            ),
            el(
                "span",
                `pn-lore-group-count ol-thin${done ? " is-done" : ""}`,
                {},
                [done ? `✓ ${readCount}/${points.length}` : `${readCount}/${points.length}`]
            ),
            icon(SILHOUETTES.chevDown, `pn-lore-chev${expanded ? " is-open" : ""}`)
        );

        const head = el(
            "button",
            "pn-lore-group-head",
            { type: "button", "aria-expanded": String(expanded), title: lockedTip },
            [
                el("span", "pn-lore-group-name ol-thin", {}, [t(`mode.${zone}` as MessageKey)]),
                el("div", "pn-lore-group-right", {}, rightChildren),
            ]
        );
        noFocus(head);
        head.addEventListener("click", () => {
            if (this.expandedTextZones.has(zone)) {
                this.expandedTextZones.delete(zone);
                this.manualCollapsedTextZones.add(zone);
                if (this.openTextId?.startsWith(`${zone}.`)) this.openTextId = null;
            } else {
                this.expandedTextZones.add(zone);
                this.manualCollapsedTextZones.delete(zone);
            }
            this.renderLore(acct, mergedStoryProgress(acct.story) ?? EMPTY_STORY);
        });

        const groupChildren: HTMLElement[] = [head];
        if (expanded) {
            const grid = el("div", "pn-lore-grid");
            let openIndex = -1;
            points.forEach((_, i) => {
                if (textId(zone, i + 1) === this.openTextId && readSet.has(this.openTextId)) openIndex = i;
            });
            const readerAfter = openIndex >= 0 ? Math.min(points.length - 1, openIndex | 1) : -1;

            points.forEach((point, i) => {
                const id = textId(zone, i + 1);
                const isRead = readSet.has(id);
                const placeName = localizeText(point.place);
                const ico = el("span", "pn-lore-look", { "aria-hidden": "true" });
                ico.innerHTML = LOOK_ICONS[point.look];
                if (!isRead) {
                    const isTracked = open && tracked?.place.id === id;
                    const flag = el("span", `pn-lore-flag${isTracked ? " is-lit" : ""}`, { "aria-hidden": "true" });
                    flag.innerHTML = TRACK_FLAG_SVG;
                    const btn = el(
                        "button",
                        `pn-lore-slot is-unread${isTracked ? " is-tracked ol-thin" : ""}${open ? "" : " is-locked"}`,
                        {
                            type: "button",
                            "data-text-id": id,
                            "aria-pressed": String(isTracked),
                            disabled: !open,
                            title: open ? t(isTracked ? "book.loreUntrack" : "book.loreTrack") : lockedTip,
                            "aria-label": open
                                ? `${placeName} · ${t(isTracked ? "book.loreUntrack" : "book.loreTrack")}`
                                : `${placeName} · ${t("book.loreLocked")}`,
                        },
                        [ico, el("span", "pn-lore-place", {}, [placeName]), flag]
                    );
                    noFocus(btn);
                    if (open) {
                        btn.addEventListener("click", () => {
                            if (isTracked) clearTrackedText();
                            else setTrackedText(id);
                            this.storyRev = getStoryRevision();
                            if (this.lastAccount) {
                                this.renderLore(this.lastAccount, mergedStoryProgress(this.lastAccount.story) ?? EMPTY_STORY);
                            }
                        });
                    }
                    grid.append(btn);
                } else {
                    const selected = this.openTextId === id;
                    const btn = el(
                        "button",
                        `pn-lore-slot is-read ol-thin${selected ? " is-selected" : ""}`,
                        { type: "button", "data-text-id": id, "aria-expanded": String(selected) },
                        [ico, el("span", "pn-lore-place", {}, [placeName])]
                    );
                    noFocus(btn);
                    btn.addEventListener("click", () => {
                        this.openTextId = this.openTextId === id ? null : id;
                        if (this.lastAccount) this.renderLore(this.lastAccount, mergedStoryProgress(this.lastAccount.story) ?? EMPTY_STORY);
                    });
                    grid.append(btn);
                }

                if (i === readerAfter && openIndex >= 0) {
                    const openPoint = points[openIndex];
                    const closeBtn = closeButton("pn-lore-reader-close", () => {
                        this.openTextId = null;
                        if (this.lastAccount) this.renderLore(this.lastAccount, mergedStoryProgress(this.lastAccount.story) ?? EMPTY_STORY);
                    });
                    closeBtn.setAttribute("aria-label", t("tree.close"));
                    closeBtn.title = t("tree.close");
                    const reader = el("div", "pn-lore-reader", {}, [
                        el("div", "pn-lore-reader-head", {}, [
                            el("strong", "pn-lore-reader-title ol-thin", {}, [localizeText(openPoint.place)]),
                            closeBtn,
                        ]),
                        el("p", "pn-lore-reader-body", {}, [localizeText(openPoint.text)]),
                    ]);
                    grid.append(reader);
                }
            });
            groupChildren.push(grid);
        }

        return el(
            "div",
            `pn-lore-group${open ? "" : " is-locked"}${expanded ? " is-expanded" : ""}`,
            { "data-zone": zone },
            groupChildren
        );
    }
}
