import { CHAPTERS, TEXT_POINTS, type Chapter, type StoryStep } from "../../../shared/src/catalog/story";
import { currentStep, readingOptions, textPlaces, zoneOpen, type StoryProgress, type StorySteps, type StoryUpdate, type TextPlace } from "../../../shared/src/story";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { zoneMap } from "../../../shared/src/zoneMap";
import { account } from "../account";
import { getCatalogLocale, localizeText, t } from "../i18n";

export interface TrackedText {
    readonly zone: ZoneId;
    readonly place: TextPlace;
}

const ZH_NUMS = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"] as const;
const TRACK_KEY_PREFIX = "coretank:trackedText:";

let sessionAccountId: string | undefined;
const sessionRead = new Set<string>();
let liveSteps: StorySteps | undefined;
let liveZone: ZoneId | null = null;
let liveKills = 0;
let liveCheckpoint = false;
let liveKey = "";
let revision = 0;

const placesCache = new Map<ZoneId, readonly TextPlace[]>();
const textByIdCache = new Map<string, TrackedText>();

let trackedEntry: TrackedText | null = null;
let trackedVisible: TrackedText | null = null;
let trackedValidatedRev = -1;
let trackedAccountStory: StoryProgress | undefined;
let trackedAccountTextsLen = -1;
let trackedLiveSteps: StorySteps | undefined;

function readStoredTracked(acctId: string | undefined): string | null {
    if (!acctId) return null;
    try {
        const raw = localStorage.getItem(TRACK_KEY_PREFIX + acctId);
        return typeof raw === "string" && raw.length > 0 ? raw : null;
    } catch {
        return null;
    }
}

function writeStoredTracked(acctId: string | undefined, id: string | null): void {
    if (!acctId) return;
    try {
        if (id) localStorage.setItem(TRACK_KEY_PREFIX + acctId, id);
        else localStorage.removeItem(TRACK_KEY_PREFIX + acctId);
    } catch {}
}

function resolveTextById(id: string): TrackedText | null {
    const cached = textByIdCache.get(id);
    if (cached) return cached;
    const dot = id.indexOf(".");
    if (dot <= 0) return null;
    const zone = id.slice(0, dot) as ZoneId;
    if (!Object.prototype.hasOwnProperty.call(TEXT_POINTS, zone)) return null;
    const nStr = id.slice(dot + 1);
    const n = Number(nStr);
    if (!Number.isInteger(n) || n < 1 || String(n) !== nStr) return null;
    const place = cachedTextPlaces(zone)[n - 1];
    if (!place || place.id !== id) return null;
    const entry: TrackedText = { zone, place };
    textByIdCache.set(id, entry);
    return entry;
}

function isReadRaw(id: string): boolean {
    if (sessionRead.has(id)) return true;
    return Boolean(account?.story?.texts.includes(id));
}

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
    const stored = readStoredTracked(id);
    trackedEntry = stored ? resolveTextById(stored) : null;
    trackedVisible = null;
    trackedValidatedRev = -1;
    trackedAccountStory = undefined;
    trackedAccountTextsLen = -1;
    trackedLiveSteps = undefined;
    revision++;
}

/** Records a text id earned in this session before refreshAccount() catches up. */
export function recordReadText(id: string): void {
    syncAccountScope();
    if (sessionRead.has(id)) return;
    const current = getTrackedText();
    sessionRead.add(id);
    if (current && current.place.id === id) {
        const places = cachedTextPlaces(current.zone);
        let best: TextPlace | null = null;
        let bestDistSq = Infinity;
        for (let i = 0; i < places.length; i++) {
            const p = places[i];
            if (p.id === id || isReadRaw(p.id)) continue;
            const dx = p.x - current.place.x;
            const dy = p.y - current.place.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < bestDistSq) {
                bestDistSq = d2;
                best = p;
            }
        }
        trackedEntry = best ? resolveTextById(best.id) : null;
        writeStoredTracked(sessionAccountId, trackedEntry ? trackedEntry.place.id : null);
        trackedValidatedRev = -1;
    }
    revision++;
}

/** Returns the currently tracked unread text (cached for per-frame map reads). */
export function getTrackedText(): TrackedText | null {
    syncAccountScope();
    if (!trackedEntry) return null;
    const acctStory = account?.story;
    const textsLen = acctStory?.texts.length ?? -1;
    if (
        trackedValidatedRev === revision &&
        trackedAccountStory === acctStory &&
        trackedAccountTextsLen === textsLen &&
        trackedLiveSteps === liveSteps
    ) {
        return trackedVisible;
    }
    trackedValidatedRev = revision;
    trackedAccountStory = acctStory;
    trackedAccountTextsLen = textsLen;
    trackedLiveSteps = liveSteps;
    const steps = liveSteps ?? acctStory?.steps;
    if (!zoneOpen(trackedEntry.zone, steps) || isReadRaw(trackedEntry.place.id)) {
        trackedVisible = null;
        return null;
    }
    trackedVisible = trackedEntry;
    return trackedEntry;
}

/** Tracks an unread text in an open zone, persisting per account. */
export function setTrackedText(id: string): boolean {
    syncAccountScope();
    const entry = resolveTextById(id);
    if (!entry) return false;
    const steps = liveSteps ?? account?.story?.steps;
    if (!zoneOpen(entry.zone, steps) || isReadRaw(entry.place.id)) return false;
    if (trackedEntry === entry && trackedVisible === entry) return true;
    trackedEntry = entry;
    trackedVisible = entry;
    trackedAccountStory = account?.story;
    trackedAccountTextsLen = account?.story?.texts.length ?? -1;
    trackedLiveSteps = liveSteps;
    writeStoredTracked(sessionAccountId, entry.place.id);
    revision++;
    trackedValidatedRev = revision;
    return true;
}

/** Clears any active lore text tracking for the current account. */
export function clearTrackedText(): void {
    syncAccountScope();
    const had = trackedEntry !== null || trackedVisible !== null;
    trackedEntry = null;
    trackedVisible = null;
    trackedValidatedRev = -1;
    writeStoredTracked(sessionAccountId, null);
    if (had) revision++;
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
    trackedEntry = null;
    trackedVisible = null;
    trackedValidatedRev = -1;
    trackedAccountStory = undefined;
    trackedAccountTextsLen = -1;
    trackedLiveSteps = undefined;
    revision++;
}

export function getStoryRevision(): number {
    syncAccountScope();
    return revision;
}

export function hasReadText(id: string): boolean {
    syncAccountScope();
    return isReadRaw(id);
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
