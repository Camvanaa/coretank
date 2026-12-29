import { BIOMES, RARITIES, STANDARD_WEAPONS, WEAPON_BY_ID, habitatsOf, type Rarity, type WeaponId } from "../../../../shared/src";
import type { Account, BestiaryEntry } from "../../../../shared/src/account";
import { EXPEDITION, dropChance, exclusiveWeight, mobDefensePoints, mobHardness, mobHealth, pool, type Species, type Trait } from "../../../../shared/src/catalog/expedition";
import { SPIRAL_GUNS } from "../../../../shared/src/catalog/spiral";
import { CHAPTERS, TEXT_POINTS, type Chapter, type TextLook } from "../../../../shared/src/catalog/story";
import type { ZoneId } from "../../../../shared/src/layeredMap";
import type { SquadZone } from "../../../../shared/src/squad";
import { chapterOpen, textId, type StoryProgress } from "../../../../shared/src/story";
import { account as currentAccount } from "../../account";
import {
    formatChapterRequirement,
    formatChapterTitle,
    formatPointsBadge,
    formatStepTask,
    getStoryRevision,
    hasExtraCheckpoint,
    mergedStoryProgress,
} from "../../hud/storyState";
import { ElementGuideView } from "../../elements/guide";
import { et } from "../../elements/text";
import { createMobElementRow, createMobResistanceRow } from "../../elements/ui";
import { formatCount, formatPercent, getLocale, hasMessage, localizeText, t, type MessageKey } from "../../i18n";
import { drawMobPicture } from "../../render/mobPicture";
import { zoneMobsRevision } from "../../render/zoneMobs";
import { onZonesReady, requestZonesPack } from "../../render/zonesPack";
import { closeButton, el, isTouch, noFocus, setShown, setText, toggleClass } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { createBarrelCell, createCountTag, paintRarity, rarityTextColor } from "../components/barrelCell";
import { drawWhenSeen } from "../components/pictures";
import { getUiRenderContext } from "../components/renderContext";
import { icon } from "../home/parts";
import { barrelTip, tipName, tipRarity, tipStat } from "./barrelTip";
import { Panel, type PanelHost } from "./frame";

export type BookTab = "mobs" | "lore" | "elements";

const TRAIT_COLORS: Record<Trait, string> = {
    hard: "#c9d3e0", extraHard: "#c9d3e0", heavy: "#c9d3e0",
    charge: "#ffab8c", barrage: "#ffcf6b", immuneFreeze: "#8ef2ff", immunePoison: "#a6f59a",
    swarm: "#ffa8ee", spawner: "#ffa8ee", segmented: "#a9b9ff", frontShield: "#8fe4ff", reflect: "#8fe4ff", cloaked: "#d0b4ff", rooted: "#c9d3e0",
};
/** A pool with more weapons than this shows one cell for any of them. */
const MAX_WEAPONS = 9;

const CHAPTER_LIST = Object.entries(CHAPTERS) as [ZoneId, Chapter][];
const TEXT_ZONE_LIST = Object.entries(TEXT_POINTS) as [ZoneId, readonly NonNullable<(typeof TEXT_POINTS)[ZoneId]>[number][]][];

const LOOK_ICONS: Readonly<Record<TextLook, string>> = {
    stone: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="#fff" d="M3 13.5v-1.6h10v1.6ZM4.2 11V3.2L5.4 2h5.2l1.2 1.2V11Zm1.8-6.4h4v1.1H6Zm0 2.2h3.2v1.1H6Z"/></svg>',
    wreck: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="9" r="4.4" fill="#fff"/><path fill="#fff" d="M9.6 7.3h5l-1 1.7.8 1.5h-4.8Z"/><path fill="none" stroke="#474422" stroke-width="1.3" stroke-linecap="round" d="M5.4 7.2 7.8 10.6"/></svg>',
    mast: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" d="M8 14V2.5M4.5 5h7M5.5 7.8h5M3.5 14 8 8.8 12.5 14"/><circle cx="8" cy="2.5" r="1.5" fill="#fff"/></svg>',
};

interface Creature {
    readonly kind: Species;
    /** `null`: it comes to every zone. */
    readonly zone: SquadZone | null;
    readonly rarities: readonly [number, number];
    readonly boss: boolean;
}

/** Five Deep Spiral Boss-wave exclusive weapons in catalog order with their first-drop Boss wave. */
const SPIRAL_EXCLUSIVES: readonly { readonly kind: WeaponId; readonly wave: number }[] = SPIRAL_GUNS.filter(
    (gun): gun is { kind: WeaponId; wave: number } => Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, gun.kind)
);
// Zone rarity limits cover ordinary spawns. The separate Super roll also applies to Couriers.
const CREATURES: readonly Creature[] = [...EXPEDITION.zones.flatMap(({ id: zone, mobs, bosses, rarities: [low] }): Creature[] => [
    ...mobs.map(({ id }) => ({ kind: id as Species, zone, rarities: [low, 7] as const, boss: false })),
    ...bosses.map((kind) => {
        const { rarity } = EXPEDITION.bosses[kind];
        return { kind, zone, rarities: [rarity, kind === "fallenBooster" ? rarity : 7] as const, boss: true };
    }),
]), {
    kind: "courier", zone: null, boss: false,
    rarities: [Math.min(...EXPEDITION.zones.map((z) => z.rarities[0])), 7],
}];

function fmtStat(n: number): string {
    return n < 10 ? String(Number(n.toFixed(1))) : formatCount(Math.round(n), true);
}

/** Keep the smallest hardness (0.01) visible and match the published DP table. */
function fmtArmor(n: number): string {
    return String(Number(n.toFixed(n < 0.1 ? 3 : 2)));
}

/** Where a mob lives, one zone after the other, and the place where it is most common. */
function homes(kind: Species): string {
    const habitats = habitatsOf(kind);
    return [...new Set(habitats.map(({ zone }) => zone))].map((zone) => {
        const own = habitats.filter((h) => h.zone === zone), [{ place }] = own;
        const biomes = [...new Set(own.flatMap(({ biome }) => biome ?? []))].map((biome) => localizeText(BIOMES[biome])).join(t("book.comma"));
        const name = t(`mode.${zone}`);
        if (!biomes) return name;
        return `${name}${t("book.colon")}${place ? t("book.mostIn", { biomes, place: localizeText(place) }) : biomes}`;
    }).join(" · ");
}

/** Every mob in every rarity (`J`), plus the Lore tab for chapters and collected texts. */
export class BestiaryPanel extends Panel {
    private readonly tabs: HTMLElement;
    private readonly mobsTab: HTMLButtonElement;
    private readonly loreTab: HTMLButtonElement;
    private readonly elementsTab: HTMLButtonElement;
    private readonly wall = el("div", "pn-scroll pn-book", { role: "tabpanel" });
    private readonly lore = el("div", "pn-scroll pn-lore", { role: "tabpanel", hidden: true });
    private readonly elementsGuide = new ElementGuideView();
    private entries = new Map<Species, BestiaryEntry>();
    private drawn: string | undefined;
    private drawnLore: string | undefined;
    private storyRev = -1;
    private mobArtRev = zoneMobsRevision();
    private unsubZones: (() => void) | null = null;
    private lastAccount: Account | undefined;
    private hasLore = false;
    private tab: BookTab;
    private readonly expandedChapters = new Set<ZoneId>();
    private openTextId: string | null = null;

    /** `zone`: the one the player is in, whose mobs or chapter then come into view. */
    public constructor(host: PanelHost, private readonly zone: SquadZone | null, initialTab: BookTab = "mobs") {
        super("book", host, "book.title");
        this.tab = initialTab;

        this.mobsTab = this.makeTab("mobs", t("book.tabMobs"));
        this.loreTab = this.makeTab("lore", t("book.tabLore"));
        this.elementsTab = this.makeTab("elements", et("tabElements"));
        this.tabs = el("div", "pn-tabs", { role: "tablist" }, [this.mobsTab, this.loreTab, this.elementsTab]);
        this.body.append(this.tabs, this.wall, this.lore, this.elementsGuide.root);
        this.syncTabs();

        const placeAt = (target: Element) => target.closest(".pn-plate, .pn-spiral-drop");
        this.describe(this.wall, placeAt, (place) => this.content(place), true);
        this.wall.addEventListener("click", ({ target }) => {
            const place = target instanceof Element ? placeAt(target) : null;
            const again = place !== null && this.tip.isPinned && this.tip.isAbout(place);
            this.tip.hide();
            if (!(place instanceof HTMLElement) || again) return;
            const killed = place.firstElementChild !== null;
            if (killed || isTouch()) this.tip.show(place, this.content(place), { over: true, pin: true });
        });
    }

    public get activeTab(): BookTab {
        return this.tab === "lore" && !this.hasLore ? "mobs" : this.tab;
    }

    public setTab(next: BookTab): void {
        if (next === "lore" && !this.hasLore) return;
        if (this.tab === next) return;
        this.tab = next;
        this.tip.hide();
        this.syncTabs();
        if (next === "lore" && this.lastAccount) {
            this.renderLore(this.lastAccount, mergedStoryProgress(this.lastAccount.story));
        } else if (next === "elements") {
            this.elementsGuide.render();
        }
    }

    /** Direct preview helper: renders the panel from an explicit Account without touching module globals. */
    public renderAccount(acct: Account): void {
        this.lastAccount = acct;
        this.update(acct);
    }

    public override sync(): void {
        super.sync();
        const mobRev = zoneMobsRevision();
        if (mobRev !== this.mobArtRev) {
            this.mobArtRev = mobRev;
            if (this.lastAccount && this.drawn !== undefined) {
                this.drawn = undefined;
                this.updateMobs(this.lastAccount);
            }
        }
        const rev = getStoryRevision();
        if (rev === this.storyRev) return;
        this.storyRev = rev;
        const acct = currentAccount ?? this.lastAccount;
        if (acct) this.updateStory(acct);
    }

    public override escape(): boolean {
        if (this.activeTab === "lore" && this.openTextId !== null) {
            this.openTextId = null;
            if (this.lastAccount) this.renderLore(this.lastAccount, mergedStoryProgress(this.lastAccount.story));
            return true;
        }
        return super.escape();
    }

    private makeTab(id: BookTab, label: string): HTMLButtonElement {
        const btn = el("button", "pn-tab ol-thin", {
            type: "button",
            role: "tab",
            "data-tab": id,
            "aria-selected": "false",
        }, [label]);
        noFocus(btn);
        btn.addEventListener("click", () => this.setTab(id));
        btn.addEventListener("keydown", (e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            const order: readonly BookTab[] = this.hasLore ? ["mobs", "lore", "elements"] : ["mobs", "elements"];
            const idx = order.indexOf(id);
            const next = order[(idx + (e.key === "ArrowRight" ? 1 : order.length - 1)) % order.length];
            this.setTab(next);
            const targetBtn = next === "mobs" ? this.mobsTab : next === "lore" ? this.loreTab : this.elementsTab;
            targetBtn.focus();
        });
        return btn;
    }

    private syncTabs(): void {
        const showLore = this.hasLore;
        const active: BookTab = this.activeTab;
        setShown(this.tabs, true);
        toggleClass(this.tabs, "has-3", showLore);
        setShown(this.loreTab, showLore);
        setShown(this.wall, active === "mobs");
        setShown(this.lore, active === "lore");
        this.elementsGuide.toggleHidden(active !== "elements");
        this.mobsTab.setAttribute("aria-selected", String(active === "mobs"));
        this.loreTab.setAttribute("aria-selected", String(active === "lore"));
        this.elementsTab.setAttribute("aria-selected", String(active === "elements"));
        toggleClass(this.mobsTab, "is-active", active === "mobs");
        toggleClass(this.loreTab, "is-active", active === "lore");
        toggleClass(this.elementsTab, "is-active", active === "elements");
        this.mobsTab.tabIndex = active === "mobs" ? 0 : -1;
        this.loreTab.tabIndex = active === "lore" ? 0 : -1;
        this.elementsTab.tabIndex = active === "elements" ? 0 : -1;
    }

    protected update(acct: Account): void {
        this.lastAccount = acct;
        this.storyRev = getStoryRevision();
        this.updateMobs(acct);
        this.updateStory(acct);
    }

    private updateMobs({ bestiary = [] }: Account): void {
        requestZonesPack();
        this.mobArtRev = zoneMobsRevision();
        const key = JSON.stringify(bestiary.map(({ kind, counts, drops }) => [kind, counts, !drops]));
        if (key === this.drawn) return;
        const first = this.drawn === undefined;
        this.drawn = key;
        this.entries = new Map(bestiary.map((entry) => [entry.kind, entry]));
        const { scrollTop } = this.wall;
        this.tip.hide();
        const mobNodes: HTMLElement[] = [];
        for (let i = 0; i < CREATURES.length; i++) {
            const creature = CREATURES[i];
            const newZone = i === 0 || CREATURES[i - 1].zone !== creature.zone;
            if (newZone) {
                const sectionKey = creature.zone ?? "all";
                const heading = t(creature.zone ? (`mode.${creature.zone}` as MessageKey) : "book.everywhere");
                mobNodes.push(
                    el("div", "pn-section pn-book-zone ol-thin", { "data-zone-section": sectionKey }, [heading])
                );
            }
            mobNodes.push(this.row(creature, false));
            const endOfZone = i === CREATURES.length - 1 || CREATURES[i + 1].zone !== creature.zone;
            if (endOfZone && creature.zone === "colosseum") {
                mobNodes.push(...this.colosseumBountySection());
            }
        }
        this.wall.replaceChildren(...mobNodes, ...this.spiralDropsSection());
        this.wall.scrollTop = scrollTop;
        if (first) this.showZone();
    }

    private updateStory(acct: Account): void {
        const story = mergedStoryProgress(acct.story);
        this.hasLore = story !== null;
        this.syncTabs();
        if (story && this.activeTab === "lore") {
            this.renderLore(acct, story);
        }
    }

    public override opened(): void {
        requestZonesPack(true);
        this.unsubZones?.();
        this.unsubZones = onZonesReady(() => {
            const mobRev = zoneMobsRevision();
            if (mobRev === this.mobArtRev) return;
            this.mobArtRev = mobRev;
            if (this.lastAccount && this.drawn !== undefined) {
                this.drawn = undefined;
                this.updateMobs(this.lastAccount);
            }
        });
        if (this.activeTab === "mobs") this.showZone();
    }

    public override closed(): void {
        this.unsubZones?.();
        this.unsubZones = null;
        super.closed();
    }

    private showZone(): void {
        if (!this.zone) return;
        const target =
            this.wall.querySelector<HTMLElement>(`[data-zone-section="${this.zone}"]`) ??
            this.wall.querySelector<HTMLElement>(`[data-mob-kind="${CREATURES.find((c) => c.zone === this.zone)?.kind ?? ""}"]`);
        if (target) this.wall.scrollTop = Math.max(0, target.offsetTop - 6);
    }

    private renderLore(acct: Account, story: StoryProgress | null): void {
        if (!story) return;
        const readSet = new Set(story.texts);
        const cpKey = CHAPTER_LIST.map(([z]) => (this.checkpointDone(acct, z) ? "1" : "0")).join("");
        const key = [
            getLocale(),
            cpKey,
            CHAPTER_LIST.map(([z]) => `${story.steps[z] ?? 0}:${story.kills[z] ?? 0}`).join(","),
            story.texts.length,
            [...this.expandedChapters].sort().join(","),
            this.openTextId ?? "",
        ].join("|");
        if (key === this.drawnLore) return;
        this.drawnLore = key;

        const { scrollTop } = this.lore;
        const nodes: HTMLElement[] = [];

        // Upper half: chapters
        nodes.push(el("div", "pn-section ol-thin", {}, [t("book.loreChapters")]));
        const chaptersWrap = el("div", "pn-lore-chapters");
        for (const [zone, chapter] of CHAPTER_LIST) {
            chaptersWrap.append(this.buildChapterCard(acct, story, zone, chapter));
        }
        nodes.push(chaptersWrap);

        // Lower half: collected texts grouped by region
        const totalTexts = TEXT_ZONE_LIST.reduce((sum, [, pts]) => sum + pts.length, 0);
        const totalRead = TEXT_ZONE_LIST.reduce(
            (sum, [z, pts]) => sum + pts.filter((_, i) => readSet.has(textId(z, i + 1))).length,
            0
        );
        nodes.push(el("div", "pn-section ol-thin", {}, [`${t("book.loreTexts")} ${totalRead}/${totalTexts}`]));
        const groupsWrap = el("div", "pn-lore-groups");
        for (const [zone, points] of TEXT_ZONE_LIST) {
            groupsWrap.append(this.buildTextGroup(zone, points, readSet));
        }
        nodes.push(groupsWrap);

        this.lore.replaceChildren(...nodes);
        this.lore.scrollTop = scrollTop;
    }

    private checkpointDone(acct: Account, zone: ZoneId): boolean {
        if (acct.starts?.[zone]?.open?.some((i) => i !== 0)) return true;
        return hasExtraCheckpoint(zone);
    }

    private buildChapterCard(acct: Account, story: StoryProgress, zone: ZoneId, chapter: Chapter): HTMLElement {
        const total = chapter.steps.length;
        const done = Math.min(total, story.steps[zone] ?? 0);
        const open = chapterOpen(zone, story.steps);
        const completed = done >= total;
        const expanded = open && this.expandedChapters.has(zone);
        const curStep = open && !completed ? chapter.steps[done] : undefined;
        const kills = story.kills[zone] ?? 0;
        const cpDone = this.checkpointDone(acct, zone);

        const titleLine = el("div", "pn-lore-ch-top", {}, [
            el("span", "pn-lore-ch-title ol-thin", {}, [formatChapterTitle(chapter)]),
            el("span", "pn-lore-ch-zone ol-thin", {}, [t(`mode.${zone}` as MessageKey)]),
        ]);
        const subText = !open
            ? formatChapterRequirement(chapter)
            : completed
              ? t("book.loreDone")
              : formatStepTask(curStep!, kills, cpDone);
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
                if (this.expandedChapters.has(zone)) this.expandedChapters.delete(zone);
                else this.expandedChapters.add(zone);
                this.renderLore(acct, mergedStoryProgress(acct.story));
            });
        }

        const isCurrentZone = open && !completed && zone === this.zone;
        const card = el(
            "div",
            `pn-lore-ch${!open ? " is-locked" : completed ? " is-done" : " is-open"}${isCurrentZone ? " is-current" : ""}${expanded ? " is-expanded" : ""}`,
            { "data-chapter": zone },
            [headBtn]
        );

        if (expanded) {
            const body = el("div", "pn-lore-ch-body");
            chapter.steps.forEach((step, idx) => {
                const state = idx < done ? "done" : idx === done ? "current" : "future";
                const mark = state === "done" ? "✓" : state === "current" ? "▸" : "·";
                const label = state === "future"
                    ? t("book.loreStepNum", { n: idx + 1 })
                    : state === "current"
                      ? formatStepTask(step, kills, cpDone)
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
            card.append(body);
        }

        return card;
    }

    private buildTextGroup(
        zone: ZoneId,
        points: readonly NonNullable<(typeof TEXT_POINTS)[ZoneId]>[number][],
        readSet: ReadonlySet<string>
    ): HTMLElement {
        const readCount = points.filter((_, i) => readSet.has(textId(zone, i + 1))).length;
        const done = readCount === points.length;
        const head = el("div", "pn-lore-group-head", {}, [
            el("span", "pn-lore-group-name ol-thin", {}, [t(`mode.${zone}` as MessageKey)]),
            el("span", `pn-lore-group-count ol-thin${done ? " is-done" : ""}`, {}, [`${readCount}/${points.length}`]),
        ]);

        const grid = el("div", "pn-lore-grid");
        // Find if the currently open text belongs to this zone so the reader sits right under its 2-column row
        let openIndex = -1;
        points.forEach((_, i) => {
            if (textId(zone, i + 1) === this.openTextId && readSet.has(this.openTextId)) openIndex = i;
        });
        const readerAfter = openIndex >= 0 ? Math.min(points.length - 1, openIndex | 1) : -1;

        points.forEach((point, i) => {
            const id = textId(zone, i + 1);
            const isRead = readSet.has(id);
            if (!isRead) {
                grid.append(el("div", "pn-lore-slot is-empty", { "aria-label": t("book.loreUnread") }));
            } else {
                const selected = this.openTextId === id;
                const ico = el("span", "pn-lore-look", { "aria-hidden": "true" });
                ico.innerHTML = LOOK_ICONS[point.look];
                const btn = el(
                    "button",
                    `pn-lore-slot is-read ol-thin${selected ? " is-selected" : ""}`,
                    { type: "button", "data-text-id": id, "aria-expanded": String(selected) },
                    [ico, el("span", "pn-lore-place", {}, [localizeText(point.place)])]
                );
                noFocus(btn);
                btn.addEventListener("click", () => {
                    this.openTextId = this.openTextId === id ? null : id;
                    if (this.lastAccount) this.renderLore(this.lastAccount, mergedStoryProgress(this.lastAccount.story));
                });
                grid.append(btn);
            }

            if (i === readerAfter && openIndex >= 0) {
                const openPoint = points[openIndex];
                const closeBtn = closeButton("pn-lore-reader-close", () => {
                    this.openTextId = null;
                    if (this.lastAccount) this.renderLore(this.lastAccount, mergedStoryProgress(this.lastAccount.story));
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

        return el("div", "pn-lore-group", { "data-zone": zone }, [head, grid]);
    }

    private row({ kind, rarities: [low, high] }: Creature, newZone: boolean): HTMLElement {
        const counts = this.entries.get(kind)?.counts ?? [];
        return el("div", `pn-rows pn-mob${newZone ? " is-new-zone" : ""}`, { "data-mob-kind": kind }, RARITIES.map(({ id: rarity }) => {
            const kills = counts[rarity] ?? 0;
            const place = el("div", "pn-plate", { "data-kind": kind, "data-at": rarity });
            if (!kills) {
                place.classList.toggle("is-never", rarity < low || rarity > high);
                return place;
            }
            const canvas = el("canvas", "ct-cell-canvas", { "aria-hidden": "true" });
            drawWhenSeen(canvas, (size) => drawMobPicture(canvas, kind, getUiRenderContext().palette, size));
            const cell = el("button", "ct-cell", { type: "button", "aria-label": `${this.name(kind)} ×${kills}` }, [canvas, createCountTag(kills)]);
            cell.addEventListener("mousedown", (e) => e.preventDefault());
            paintRarity(cell, rarity);
            place.append(cell);
            return place;
        }));
    }

    private name(kind: Species): string {
        return t(`mob.${kind}` as MessageKey);
    }

    private colosseumBountySection(): HTMLElement[] {
        const tiers = EXPEDITION.colosseum.tiers;
        const baseW = exclusiveWeight(0);
        const makeRow = (
            tierLabel: string,
            scoreLabel: string,
            countLabel: string,
            ratesNodes: (HTMLElement | string)[],
            weight: number
        ) => {
            const mult = baseW > 0 ? (weight / baseW).toFixed(1) : "1.0";
            return el("tr", "", {}, [
                el("td", "", {}, [tierLabel]),
                el("td", "is-num", {}, [scoreLabel]),
                el("td", "is-num", {}, [countLabel]),
                el("td", "pn-bounty-rates", {}, ratesNodes),
                el("td", "is-num", {}, [`${mult}× (${formatPercent(weight * 100)})`]),
            ]);
        };

        const rows: HTMLElement[] = [
            makeRow(
                t("book.bountyTier0"),
                `< ${tiers[0]?.from.toLocaleString("en-US") ?? "150"}`,
                t("book.bountyDropsNone"),
                [t("book.bountyDropsNone")],
                baseW
            ),
            ...tiers.map((tier, idx) => {
                const entries = (Object.entries(tier.rarities) as [string, number][])
                    .filter(([, p]) => p > 0)
                    .sort((a, b) => Number(a[0]) - Number(b[0]));
                const rateNodes: (HTMLElement | string)[] = [];
                entries.forEach(([rStr, prob], i) => {
                    if (i > 0) rateNodes.push(" · ");
                    const r = Number(rStr) as Rarity;
                    rateNodes.push(
                        el("span", "", { style: `color:${rarityTextColor(r)}` }, [
                            `${localizeText(RARITIES[r].name)} ${formatPercent(prob * 100)}`,
                        ])
                    );
                });
                return makeRow(
                    t("book.bountyTierN", { tier: idx + 1 }),
                    `${tier.from.toLocaleString("en-US")}+`,
                    t("book.bountyDropsN", { count: tier.count }),
                    rateNodes,
                    exclusiveWeight(tier.from)
                );
            }),
        ];

        const table = el("table", "pn-bounty-table ol-thin", {}, [
            el("thead", "", {}, [
                el("tr", "", {}, [
                    el("th", "", {}, [t("book.bountyColTier")]),
                    el("th", "is-num", {}, [t("book.bountyColScore")]),
                    el("th", "is-num", {}, [t("book.bountyColCount")]),
                    el("th", "", {}, [t("book.bountyColRates")]),
                    el("th", "is-num", {}, [t("book.bountyColExcl")]),
                ]),
            ]),
            el("tbody", "", {}, rows),
        ]);

        return [
            el("div", "pn-bounty-box", {}, [
                el("div", "pn-bounty-head ol-thin", {}, [t("book.bountyTitle")]),
                el("p", "pn-tip-text ol-thin", {}, [t("book.bountyNote")]),
                el("div", "pn-bounty-table-wrap", {}, [table]),
            ]),
        ];
    }

    private spiralDropsSection(): HTMLElement[] {
        if (!SPIRAL_EXCLUSIVES.length) return [];
        const row = el("div", "pn-drops", {}, [
            el("div", "", {}, SPIRAL_EXCLUSIVES.map(({ kind, wave }) => el("div", "pn-drop pn-spiral-drop", { "data-spiral-gun": kind, style: "width:4.2em" }, [
                createBarrelCell({ kind, rarity: 6, named: true, pressable: true }),
                el("span", "ol-thin", {}, [t("book.spiralWaveShort", { wave })]),
            ]))),
        ]);
        return [
            el("div", "pn-section ol-thin", {}, [t("book.spiralTitle")]),
            el("p", "pn-tip-text ol-thin", {}, [t("book.spiralDropDetail")]),
            row,
        ];
    }

    private content(place: HTMLElement): HTMLElement[] {
        const spiralGun = place.dataset.spiralGun as WeaponId | undefined;
        if (spiralGun) {
            return [...barrelTip(spiralGun, 6), el("p", "pn-tip-text", {}, [t("book.spiralDropDetail")])];
        }
        const kind = place.dataset.kind as Species;
        const rarity = Number(place.dataset.at) as Rarity;
        const { zone, boss, rarities: [low, high] } = CREATURES.find((c) => c.kind === kind)!;
        const entry = this.entries.get(kind);
        const kills = entry?.counts[rarity] ?? 0;
        if (!entry || !kills) {
            const never = rarity < low || rarity > high;
            return [...(entry ? [tipName(this.name(kind)), tipRarity(rarity)] : []), el("div", "pn-tip-none ol-thin", {}, [t(never && entry ? "book.never" : "book.unfound")])];
        }

        const spec = EXPEDITION.species[kind];
        const traits = spec.traits as readonly Trait[];
        const dp = mobDefensePoints(rarity);
        const hardness = mobHardness(kind, rarity);
        const zoneName = t(zone ? `mode.${zone}` : "book.everywhere");
        return [
            el("div", "pn-tip-kills ol-thin", {}, [`×${formatCount(kills)}`]),
            tipName(this.name(kind)),
            tipRarity(rarity),
            createMobElementRow(kind),
            createMobResistanceRow(kind, rarity),
            el("p", "pn-tip-text", {}, [t(`behavior.${kind}` as MessageKey)]),
            ...(rarity === 7 && (kind in EXPEDITION.superSkills || hasMessage(`superSkill.${kind}`))
                ? [el("p", "pn-tip-text", {}, [t(`superSkill.${kind}` as MessageKey)])] : []),
            el("div", "pn-tip-stats", {}, [
                tipStat(t("book.statHp"), fmtStat(mobHealth(kind, rarity)), "#8dff8a"),
                tipStat(t("book.statDmg"), fmtStat(spec.damage * EXPEDITION.damage[rarity]), "#ff9a9a"),
                tipStat(t("book.statDp"), fmtArmor(dp), "#9ed2ff"),
                ...(hardness > 0 ? [tipStat(t("book.statHardness"), fmtArmor(hardness), "#c9d3e0")] : []),
                tipStat(t("book.statXp"), fmtStat(EXPEDITION.xp[rarity] * (pool(kind)?.rule.xpMultiplier ?? 1)), "#8fd8ff"),
            ]),
            ...traits.map((trait) => el("p", "pn-tip-text", { style: `color:${TRAIT_COLORS[trait]}` }, [t(`trait.${trait}` as MessageKey)])),
            tipStat(t("book.habitat"), boss ? t("book.bossArena", { zone: zoneName }) : homes(kind) || zoneName, "#ffe869"),
            this.drops(entry, rarity),
        ];
    }

    /** One row for each rarity that can drop, one small cell for each weapon, with the chance that a kill brings it. */
    private drops(entry: BestiaryEntry, mobRarity: Rarity): HTMLElement {
        return renderBestiaryDrops(entry, mobRarity);
    }
}

/** One row for each rarity that can drop, one small cell for each weapon (plus any Colosseum exclusives at score 0). */
export function renderBestiaryDrops({ drops, total }: BestiaryEntry, mobRarity: Rarity): HTMLElement {
    if (!drops) return el("p", "pn-tip-text is-locked", {}, [t("book.locked", { count: Math.max(0, EXPEDITION.revealDropsAt - total) })]);
    const exclusive: readonly WeaponId[] = "exclusive" in drops && drops.exclusive ? drops.exclusive : [];
    const totalCount = drops.weapons.length + exclusive.length;
    const any = totalCount > MAX_WEAPONS;
    const listPool = any && !STANDARD_WEAPONS.every(({ id }) => drops.weapons.includes(id));
    const rows = [...RARITIES].reverse().filter(({ id }) => dropChance(drops, mobRarity, id, undefined, 0) > 0);
    const chance = (rarity: Rarity, kind?: WeaponId) => {
        const percent = dropChance(drops, mobRarity, rarity, kind, 0) * 100;
        // Under a full row of cells there is only room for one digit
        const shown = percent >= 10 ? Math.round(percent) : !any && totalCount > 5 ? Number(percent.toPrecision(1)) : percent;
        return el("span", "ol-thin", {}, [formatPercent(shown)]);
    };

    if (any) {
        const anyCells = rows.map(({ id }) => {
            const cell = el("div", "ct-cell pn-any ol", {
                role: "img",
                "aria-label": t(listPool ? "book.poolBarrel" : "book.anyBarrel"),
            }, ["?"]);
            paintRarity(cell, id);
            return el("div", "pn-drop", {}, [cell, chance(id)]);
        });
        if (!listPool) return el("div", "pn-drops", {}, anyCells);
        const poolRarity: Rarity = rows[0]?.id ?? (Math.min(6, mobRarity) as Rarity);
        const poolItems = drops.weapons.map((kind) => {
            const cell = createBarrelCell({ kind, rarity: poolRarity });
            cell.title = localizeText(WEAPON_BY_ID[kind].name);
            return el("div", "pn-drop is-pool", {}, [cell]);
        });
        return el("div", "pn-drops is-pooled", {}, [
            el("div", "pn-drops-any", {}, anyCells),
            el("p", "pn-drops-pool-lbl ol-thin", {}, [t("book.dropPool")]),
            el("div", "pn-drops-pool", {}, poolItems),
        ]);
    }

    const rowNodes: HTMLElement[] = rows.map(({ id }) => el("div", "pn-drops-row", {}, [
        ...drops.weapons.map((kind) => el("div", "pn-drop", {}, [createBarrelCell({ kind, rarity: id }), chance(id, kind)])),
        ...exclusive.map((kind) => {
            const cell = createBarrelCell({ kind, rarity: id });
            cell.append(el("span", "pn-drop-tag ol-thin", {}, [t("book.exclusiveTag")]));
            return el("div", "pn-drop is-exclusive", { "data-exclusive": "true" }, [cell, chance(id, kind)]);
        }),
    ]));
    if (exclusive.length) {
        rowNodes.push(el("p", "pn-drops-note", {}, [t("book.exclusiveNote")]));
    }
    return el("div", "pn-drops", {}, rowNodes);
}
