import { CHAPTERS, type Chapter, type StoryStep } from "../../../shared/src/catalog/story";
import { currentStep, readingOptions, textPlaces, type StoryProgress, type StorySteps, type StoryUpdate, type TextPlace } from "../../../shared/src/story";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { zoneMap } from "../../../shared/src/zoneMap";
import { account } from "../account";
import { getCatalogLocale, localizeText, t } from "../i18n";

const ZH_NUMS = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"] as const;

let sessionAccountId: string | undefined;
const sessionRead = new Set<string>();
let liveSteps: StorySteps | undefined;
let liveZone: ZoneId | null = null;
let liveKills = 0;
let liveCheckpoint = false;
let liveKey = "";
let revision = 0;

function syncAccountScope(): void {
    const id = account?.id;
    if (id === sessionAccountId) return;
    sessionAccountId = id;
    sessionRead.clear();
    liveSteps = undefined;
    liveZone = null;
    liveKills = 0;
    liveCheckpoint = false;
    liveKey = "";
    revision++;
}

/** Records a text id earned in this session before refreshAccount() catches up. */
export function recordReadText(id: string): void {
    syncAccountScope();
    if (sessionRead.has(id)) return;
    sessionRead.add(id);
    revision++;
}

/** Syncs the latest live StoryUpdate into shared client state (no-op when unchanged). */
export function syncLiveStory(story: StoryUpdate | undefined, zone: ZoneId | null, checkpointDone = false): void {
    syncAccountScope();
    const key = story ? `${zone ?? ""}|${story.kills}|${checkpointDone ? 1 : 0}|${Object.entries(story.steps).map(([k, v]) => `${k}:${v}`).join(",")}` : "";
    if (key === liveKey) return;
    liveKey = key;
    if (story) {
        liveSteps = story.steps;
        liveZone = zone;
        liveKills = story.kills;
        liveCheckpoint = checkpointDone;
    } else {
        liveSteps = undefined;
        liveZone = null;
        liveKills = 0;
        liveCheckpoint = false;
    }
    revision++;
}

/** Whether a non-entrance checkpoint has been activated in `zone`, merging live state and account data. */
export function hasExtraCheckpoint(zone: ZoneId): boolean {
    syncAccountScope();
    if (liveZone === zone && liveCheckpoint) return true;
    return Boolean(account?.starts?.[zone]?.open?.some((i) => i !== 0));
}

/** Resets live session state (used by previews or tests). */
export function resetStoryState(): void {
    sessionAccountId = account?.id;
    sessionRead.clear();
    liveSteps = undefined;
    liveZone = null;
    liveKills = 0;
    liveCheckpoint = false;
    liveKey = "";
    revision++;
}

export function getStoryRevision(): number {
    syncAccountScope();
    return revision;
}

export function hasReadText(id: string): boolean {
    syncAccountScope();
    if (sessionRead.has(id)) return true;
    return Boolean(account?.story?.texts.includes(id));
}

export function collectReadTexts(extra?: readonly string[]): ReadonlySet<string> {
    syncAccountScope();
    const out = new Set<string>(sessionRead);
    if (account?.story) {
        for (const id of account.story.texts) out.add(id);
    }
    if (extra) {
        for (const id of extra) out.add(id);
    }
    return out;
}

/** Merged account + live story progress, or null when neither exists (old server / sandbox). */
export function mergedStoryProgress(fromAccount = account?.story): StoryProgress | null {
    syncAccountScope();
    if (!fromAccount && !liveSteps) return null;
    // The zone sends all chapters, and knows more than the last read of the account
    const steps: StorySteps = { ...(liveSteps ?? fromAccount?.steps) };
    const kills: Partial<Record<ZoneId, number>> = { ...(fromAccount?.kills ?? {}) };
    if (liveZone && liveSteps) kills[liveZone] = liveKills;
    const texts = new Set<string>(fromAccount?.texts ?? []);
    for (const id of sessionRead) texts.add(id);
    return { steps, kills, texts: [...texts] };
}

const placesCache = new Map<ZoneId, readonly TextPlace[]>();

export function cachedTextPlaces(zone: ZoneId): readonly TextPlace[] {
    let list = placesCache.get(zone);
    if (!list) {
        list = textPlaces(zone, zoneMap(zone).width);
        placesCache.set(zone, list);
    }
    return list;
}

export function storyTargetPlaces(zone: ZoneId, story: StoryUpdate | undefined): readonly TextPlace[] {
    const read = story && currentStep(zone, story.steps)?.read;
    if (!read) return [];
    const places = cachedTextPlaces(zone);
    return readingOptions(read).map(n => places[n - 1]);
}

export function formatChapterNum(n: number): string {
    return getCatalogLocale() === "zh" ? (ZH_NUMS[n] ?? String(n)) : String(n);
}

export function formatChapterTitle(chapter: Chapter): string {
    return t("story.chapterTitle", { num: formatChapterNum(chapter.number), title: localizeText(chapter.title) });
}

export function formatPointsBadge(points: number): string {
    return points === 1 ? t("book.lorePointsOne") : t("book.lorePoints", { n: points });
}

export function formatRewardLine(reward: { readonly alloy?: number; readonly xp?: number; readonly points?: number }): string {
    const parts: string[] = [];
    if (reward.alloy) parts.push(t("story.rewardAlloy", { n: reward.alloy }));
    if (reward.xp) parts.push(t("story.rewardXp", { n: reward.xp }));
    if (reward.points) parts.push(reward.points === 1 ? t("story.rewardPointsOne") : t("story.rewardPoints", { n: reward.points }));
    return parts.join(" · ");
}

/** Concise one-line task text under the minimap (and in the Lore chapter summary). */
export function formatStepTask(step: StoryStep, kills: number, checkpointDone: boolean): string {
    if (step.checkpoint && step.kills) {
        const cur = Math.min(kills, step.kills.count);
        return t("story.taskCheckpointKills", { cp: checkpointDone ? "✓" : "0/1", cur, need: step.kills.count });
    }
    if (step.kills) {
        const cur = Math.min(kills, step.kills.count);
        return `${localizeText(step.task)} ${cur}/${step.kills.count}`;
    }
    if (step.checkpoint) {
        return checkpointDone ? `${t("story.taskCheckpoint")} ✓` : t("story.taskCheckpoint");
    }
    return localizeText(step.task);
}

export function formatChapterRequirement(chapter: Chapter): string {
    if (!chapter.after) return "";
    if (chapter.after.complete) return t("map.firstForgeRequirement");
    const { of, count } = chapter.after;
    const refs = of
        .map((id) => CHAPTERS[id])
        .filter((c): c is Chapter => Boolean(c))
        .map((c) => formatChapterNum(c.number));
    if (refs.length === 1) return t("book.loreNeedOne", { chapter: refs[0] });
    const sep = count < refs.length ? t("book.comma") : t("book.loreAnd");
    const joined = refs.map((num) => t("book.loreChapterRef", { num })).join(sep);
    if (count >= refs.length) return t("book.loreNeedAll", { chapters: joined });
    return t("book.loreNeedAny", { chapters: joined, count });
}
