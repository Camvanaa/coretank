import type { BossKind } from "./catalog/expedition";
import {
    BOSS_CHAPTER_ID,
    CHAPTERS,
    READ_RADIUS,
    REGION_BOSSES,
    TEXT_COLLECTION_POINTS,
    TEXT_POINTS,
    TEXT_REWARD,
    type ChapterId,
    type StoryStep,
} from "./catalog/story";
import type { ZoneId } from "./layeredMap";

/** How many steps of each chapter an account has done. */
export type StorySteps = Partial<Record<ChapterId, number>>;

export interface StoryProgress {
    steps: StorySteps;
    /** Mobs counted for the step after them. */
    kills: Partial<Record<ChapterId, number>>;
    /** Ids of the texts that were read. */
    texts: string[];
}

export type StoryEvent =
    | { chapter: ChapterId; step: number; boss?: BossKind }
    | { text: string; points?: number };

/** To one player: on arrival, and whenever something of it changes. */
export interface StoryUpdate {
    steps: StorySteps;
    /** Mobs counted for the current step of the chapter of this region. */
    kills: number;
    /** Bosses this account has beaten with loot eligibility. */
    bosses: BossKind[];
    /** What has just been earned, in this order: a step of a chapter by its index, or a text by its id. */
    events?: StoryEvent[];
}

/** Whether every text point in `zone` has been collected. */
export function zoneTextsComplete(zone: ZoneId, texts: ReadonlySet<string> | readonly string[]): boolean {
    const list = TEXT_POINTS[zone];
    if (!list || list.length === 0) return false;
    const set = texts instanceof Set ? texts : new Set(texts);
    for (let i = 0; i < list.length; i++) {
        if (!set.has(textId(zone, i + 1))) return false;
    }
    return true;
}

/** Talent points awarded for collecting all Lore texts in each map (+3 TP per completed map). */
export function textCollectionPoints(texts?: Iterable<string> | null): number {
    if (!texts) return 0;
    const set = texts instanceof Set ? texts : new Set(texts);
    if (set.size === 0) return 0;
    let points = 0;
    for (const [zone, list] of Object.entries(TEXT_POINTS)) {
        if (!list || list.length === 0) continue;
        let all = true;
        for (let i = 0; i < list.length; i++) {
            if (!set.has(textId(zone as ZoneId, i + 1))) {
                all = false;
                break;
            }
        }
        if (all) points += TEXT_COLLECTION_POINTS;
    }
    return points;
}

/** What the chapters and full regional text collections give in talent points, on top of those of the level. */
export function storyPoints(steps: StorySteps, texts?: Iterable<string> | null): number {
    let points = textCollectionPoints(texts);
    for (const [chapter, done] of Object.entries(steps)) {
        CHAPTERS[chapter as ChapterId]?.steps.forEach((step, i) => { if (i < done) points += step.points ?? 0; });
    }
    return points;
}

export function chapterOpen(chapterId: ChapterId, steps: StorySteps): boolean {
    const chapter = CHAPTERS[chapterId];
    if (!chapter) return false;
    if (!chapter.after) return true;
    const { of, count, complete } = chapter.after;
    let done = 0;
    for (const id of of) {
        const required = CHAPTERS[id]!.steps.length - (complete ? 0 : 1);
        if ((steps[id] ?? 0) >= required) done++;
    }
    return done >= count;
}

export function zoneOpen(zone: ZoneId, steps: StorySteps = {}): boolean {
    return zone !== "firstforge" || chapterOpen(zone, steps);
}

/** The step to do in a chapter: none without a chapter, before it is open and after its end. */
export function currentStep(chapterId: ChapterId, steps: StorySteps): StoryStep | undefined {
    return chapterOpen(chapterId, steps) ? CHAPTERS[chapterId]!.steps[steps[chapterId] ?? 0] : undefined;
}

/** How many distinct outer-ring regions (from REGION_BOSSES) have had their Boss beaten. */
export function beatenRegionBossCount(beaten: ReadonlySet<BossKind>): number {
    let count = 0;
    for (const entry of REGION_BOSSES) {
        if (entry.kinds.some(kind => beaten.has(kind))) count++;
    }
    return count;
}

/** Regions whose Boss the Boss chapter still asks for; empty while it is closed and once it is done. */
export function bossesLeft(steps: StorySteps, beaten: ReadonlySet<BossKind>): ZoneId[] {
    const chapter = CHAPTERS[BOSS_CHAPTER_ID];
    if (!chapter || !chapterOpen(BOSS_CHAPTER_ID, steps)) return [];
    if ((steps[BOSS_CHAPTER_ID] ?? 0) >= chapter.steps.length) return [];
    return REGION_BOSSES.filter(entry => !entry.kinds.some(kind => beaten.has(kind))).map(entry => entry.zone);
}

export interface StoryFacts {
    kills: number;
    /** Inside one of the areas required by this step. */
    reached: boolean;
    /** Any checkpoint but the entrance has been activated. */
    checkpoint: boolean;
    read(id: string): boolean;
    beaten(kind: BossKind): boolean;
}

export function readingOptions(read: NonNullable<StoryStep["read"]>): readonly number[] {
    return typeof read === "number" ? [read] : read;
}

export function stepMet(chapterId: ChapterId, { reach, read, kills, checkpoint, boss, bosses }: StoryStep, facts: StoryFacts): boolean {
    return (!reach || facts.reached) &&
        (!read || (chapterId !== BOSS_CHAPTER_ID && readingOptions(read).some(n => facts.read(textId(chapterId, n))))) &&
        (!kills || facts.kills >= kills.count) &&
        (!checkpoint || facts.checkpoint) &&
        (!boss || boss.some(facts.beaten)) &&
        (!bosses || REGION_BOSSES.filter(entry => entry.kinds.some(facts.beaten)).length >= bosses);
}

/** `n` counts from 1. */
export function textId(zone: ZoneId, n: number): string {
    return `${zone}.${n}`;
}

export function textPoint(id: string) {
    const [zone, n] = id.split(".");
    return TEXT_POINTS[zone as ZoneId]?.[Number(n) - 1];
}

/** The text points of a region with their places in units. `width` is that of the whole square map. */
export function textPlaces(zone: ZoneId, width: number) {
    return (TEXT_POINTS[zone] ?? []).map((point, i) => ({ ...point, id: textId(zone, i + 1),
        x: (point.at[0] + .5) * 500 - width / 2, y: (point.at[1] + .5) * 500 - width / 2 }));
}
export type TextPlace = ReturnType<typeof textPlaces>[number];

/** The one that a tank here can read. */
export function textNear(places: readonly TextPlace[], x: number, y: number): TextPlace | undefined {
    return places.find(p => (p.x - x) ** 2 + (p.y - y) ** 2 <= READ_RADIUS ** 2);
}

export function textReward(zone: ZoneId): { alloy: number; xp: number } {
    return { alloy: TEXT_REWARD.alloy, xp: zone === "fields" ? TEXT_REWARD.xp.fields : TEXT_REWARD.xp.other };
}
