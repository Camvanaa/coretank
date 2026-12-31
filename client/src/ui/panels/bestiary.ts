import { BIOMES, RARITIES, STANDARD_WEAPONS, WEAPON_BY_ID, habitatsOf, type Rarity, type WeaponId } from "../../../../shared/src";
import type { Account, BestiaryEntry } from "../../../../shared/src/account";
import { EXPEDITION, dropChance, exclusiveWeight, mobDefensePoints, mobHardness, mobHealth, pool, type Species, type Trait } from "../../../../shared/src/catalog/expedition";
import { SPIRAL_GUNS } from "../../../../shared/src/catalog/spiral";
import type { SquadZone } from "../../../../shared/src/squad";
import { ElementGuideView } from "../../elements/guide";
import { et } from "../../elements/text";
import { createMobElementRow, createMobResistanceRow } from "../../elements/ui";
import { en } from "../../i18n/en";
import { formatCount, formatPercent, hasMessage, localizeText, t, type MessageKey } from "../../i18n";
import { drawMobPicture } from "../../render/mobPicture";
import { zoneMobsRevision } from "../../render/zoneMobs";
import { onZonesReady, requestZonesPack } from "../../render/zonesPack";
import { el, isTouch, noFocus, setShown, setText, toggleClass } from "../arena/dom";
import { createBarrelCell, createCountTag, paintRarity, rarityTextColor } from "../components/barrelCell";
import { drawWhenSeen } from "../components/pictures";
import { getUiRenderContext } from "../components/renderContext";
import { setPlaceholder } from "../home/parts";
import { barrelTip, tipName, tipRarity, tipStat } from "./barrelTip";
import { renderKeywordNodes } from "../components/keywordText";
import { Panel, createSearchField, type PanelHost } from "./frame";

export type BookTab = "mobs" | "lore" | "elements";

const TRAIT_COLORS: Record<Trait, string> = {
    hard: "#c9d3e0", extraHard: "#c9d3e0", heavy: "#c9d3e0",
    charge: "#ffab8c", barrage: "#ffcf6b", immuneFreeze: "#8ef2ff", immunePoison: "#a6f59a",
    swarm: "#ffa8ee", spawner: "#ffa8ee", segmented: "#a9b9ff", frontShield: "#8fe4ff", reflect: "#8fe4ff", cloaked: "#d0b4ff", rooted: "#c9d3e0",
};
/** A pool with more weapons than this shows one cell for any of them. */
const MAX_WEAPONS = 9;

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

function matchesCreature(creature: Creature, query: string): boolean {
    if (!query) return true;
    const key = `mob.${creature.kind}` as MessageKey;
    const localName = t(key).toLowerCase();
    const enName = (en[key] ?? creature.kind).toLowerCase();
    const zoneLabel = creature.zone ? t(`mode.${creature.zone}` as MessageKey).toLowerCase() : "";
    return localName.includes(query) || enName.includes(query) || creature.kind.toLowerCase().includes(query) || zoneLabel.includes(query);
}

/** Every mob in every rarity (`J`), plus the Elements reference tab. (Lore now lives in its own top-left LorePanel.) */
export class BestiaryPanel extends Panel {
    private readonly search = el("input", "pn-search", {
        type: "search",
        maxlength: 24,
        autocomplete: "off",
        spellcheck: "false",
        enterkeyhint: "done",
    });
    private readonly searchWrap: HTMLElement;
    private readonly tabs: HTMLElement;
    private readonly mobsTab: HTMLButtonElement;
    private readonly elementsTab: HTMLButtonElement;
    private readonly wall = el("div", "pn-scroll pn-book", { role: "tabpanel" });
    private readonly empty = el("p", "pn-empty ol-thin", { hidden: true });
    private readonly elementsGuide = new ElementGuideView();
    private entries = new Map<Species, BestiaryEntry>();
    private drawn: string | undefined;
    private mobArtRev = zoneMobsRevision();
    private unsubZones: (() => void) | null = null;
    private lastAccount: Account | undefined;
    private tab: "mobs" | "elements";

    /** `zone`: the one the player is in, whose mobs then come into view. */
    public constructor(host: PanelHost, private readonly zone: SquadZone | null, initialTab: BookTab = "mobs") {
        super("book", host, "book.title");
        this.tab = initialTab === "elements" ? "elements" : "mobs";

        setPlaceholder(this.search, "");
        this.search.setAttribute("aria-label", t("bag.search"));
        this.search.addEventListener("input", () => {
            if (this.lastAccount) {
                this.drawn = undefined;
                this.updateMobs(this.lastAccount, true);
            }
        });
        this.search.addEventListener("keydown", (e) => {
            if (e.key === "Enter" && !e.isComposing) this.search.blur();
        });
        this.searchWrap = createSearchField(this.search);

        this.mobsTab = this.makeTab("mobs", t("book.tabMobs"));
        this.elementsTab = this.makeTab("elements", et("tabElements"));
        this.tabs = el("div", "pn-tabs", { role: "tablist" }, [this.mobsTab, this.elementsTab]);
        this.body.append(el("div", "pn-book-bar", {}, [this.searchWrap, this.tabs]), this.wall, this.elementsGuide.root);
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
        return this.tab;
    }

    public setTab(next: "mobs" | "elements"): void {
        if (this.tab === next) return;
        this.tab = next;
        this.tip.hide();
        this.syncTabs();
        if (next === "elements") {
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
    }

    public override escape(): boolean {
        if (super.escape()) return true;
        if (this.tab === "mobs" && (document.activeElement === this.search || this.search.value)) {
            this.search.value = "";
            this.search.blur();
            if (this.lastAccount) {
                this.drawn = undefined;
                this.updateMobs(this.lastAccount, true);
            }
            return true;
        }
        return false;
    }

    private makeTab(id: "mobs" | "elements", label: string): HTMLButtonElement {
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
            const next = id === "mobs" ? "elements" : "mobs";
            this.setTab(next);
            (next === "mobs" ? this.mobsTab : this.elementsTab).focus();
        });
        return btn;
    }

    private syncTabs(): void {
        const active = this.tab;
        setShown(this.searchWrap, active === "mobs");
        setShown(this.wall, active === "mobs");
        this.elementsGuide.toggleHidden(active !== "elements");
        this.mobsTab.setAttribute("aria-selected", String(active === "mobs"));
        this.elementsTab.setAttribute("aria-selected", String(active === "elements"));
        toggleClass(this.mobsTab, "is-active", active === "mobs");
        toggleClass(this.elementsTab, "is-active", active === "elements");
        this.mobsTab.tabIndex = active === "mobs" ? 0 : -1;
        this.elementsTab.tabIndex = active === "elements" ? 0 : -1;
    }

    protected update(acct: Account): void {
        this.lastAccount = acct;
        this.updateMobs(acct);
        if (this.tab === "elements") this.elementsGuide.render();
    }

    private updateMobs({ bestiary = [] }: Account, resetScroll = false): void {
        requestZonesPack();
        this.mobArtRev = zoneMobsRevision();
        const query = this.search.value.trim().toLowerCase();
        const key = JSON.stringify([query, bestiary.map(({ kind, counts, drops }) => [kind, counts, !drops])]);
        if (key === this.drawn) return;
        const first = this.drawn === undefined && !resetScroll;
        this.drawn = key;
        this.entries = new Map(bestiary.map((entry) => [entry.kind, entry]));
        const scrollTop = resetScroll ? 0 : this.wall.scrollTop;
        this.tip.hide();
        const filtered = CREATURES.filter((c) => matchesCreature(c, query));
        const mobNodes: HTMLElement[] = [];
        for (let i = 0; i < filtered.length; i++) {
            const creature = filtered[i];
            const newZone = i === 0 || filtered[i - 1].zone !== creature.zone;
            if (newZone) {
                const sectionKey = creature.zone ?? "all";
                const heading = t(creature.zone ? (`mode.${creature.zone}` as MessageKey) : "book.everywhere");
                mobNodes.push(
                    el("div", "pn-section pn-book-zone ol-thin", { "data-zone-section": sectionKey }, [heading])
                );
            }
            mobNodes.push(this.row(creature, false));
            const endOfZone = i === filtered.length - 1 || filtered[i + 1].zone !== creature.zone;
            if (!query && endOfZone && creature.zone === "colosseum") {
                mobNodes.push(...this.colosseumBountySection());
            }
        }
        if (!query) mobNodes.push(...this.spiralDropsSection());
        setText(this.empty, t("bag.noMatch"));
        setShown(this.empty, filtered.length === 0);
        this.wall.replaceChildren(...mobNodes, this.empty);
        this.wall.scrollTop = scrollTop;
        if (first && !query) this.showZone();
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
        if (this.tab === "mobs") this.showZone();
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
            el("p", "pn-tip-text", {}, renderKeywordNodes(t(`behavior.${kind}` as MessageKey))),
            ...(rarity === 7 && (kind in EXPEDITION.superSkills || hasMessage(`superSkill.${kind}`))
                ? [el("p", "pn-tip-text", {}, renderKeywordNodes(t(`superSkill.${kind}` as MessageKey)))] : []),
            el("div", "pn-tip-stats", {}, [
                tipStat(t("book.statHp"), fmtStat(mobHealth(kind, rarity)), "#8dff8a"),
                tipStat(t("book.statDmg"), fmtStat(spec.damage * EXPEDITION.damage[rarity]), "#ff9a9a"),
                tipStat(t("book.statDp"), fmtArmor(dp), "#9ed2ff"),
                ...(hardness > 0 ? [tipStat(t("book.statHardness"), fmtArmor(hardness), "#c9d3e0")] : []),
                tipStat(t("book.statXp"), fmtStat(EXPEDITION.xp[rarity] * (pool(kind)?.rule.xpMultiplier ?? 1)), "#8fd8ff"),
            ]),
            ...traits.map((trait) => el("p", "pn-tip-text", { style: `color:${TRAIT_COLORS[trait]}` }, renderKeywordNodes(t(`trait.${trait}` as MessageKey)))),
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
