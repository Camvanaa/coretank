import { RARITIES, WEAPON_BY_ID, type BestiaryEntry, type Rarity } from "../../shared/src";
import { EXPEDITION, pool, type BossKind, type Species, type Trait } from "../../shared/src/catalog/expedition";
import { formatMobName, formatPercent, localizeText, t, type MessageKey } from "./i18n";
import { ZONE_THEMES, drawMobPortrait, type ZoneId } from "./render/zoneTheme";
import { closeButton, el, noFocus, withIcon } from "./ui/arena/dom";
import { ICONS } from "./ui/arena/icons";
import { BarFill } from "./ui/components/bar";
import { createBarrelCell, rarityTextColor } from "./ui/components/barrelCell";
import { getUiRenderContext } from "./ui/components/renderContext";

const ZONE_BOSSES: Record<ZoneId, readonly BossKind[]> = {
    fields: ["guardian"],
    wastes: ["summoner"],
    ruins: ["defender"],
    citadel: ["fallenOverlord", "fallenBooster"],
};

export interface CatalogCreature {
    readonly kind: Species;
    readonly zoneId: ZoneId;
    readonly lowRarity: number;
    readonly highRarity: number;
    readonly isBoss: boolean;
    readonly isElite: boolean;
}

function buildCreatureCatalog(): CatalogCreature[] {
    const out: CatalogCreature[] = [];
    for (const area of EXPEDITION.zones) {
        const zoneId = area.id as ZoneId;
        const [low, high] = area.rarities;
        for (const mob of area.mobs) {
            out.push({
                kind: mob.id as Species,
                zoneId,
                lowRarity: low,
                highRarity: high,
                isBoss: false,
                isElite: Boolean(mob.elite),
            });
        }
        for (const boss of ZONE_BOSSES[zoneId]) {
            out.push({
                kind: boss,
                zoneId,
                lowRarity: high,
                highRarity: boss === "fallenOverlord" ? 7 : high,
                isBoss: true,
                isElite: false,
            });
        }
    }
    return out;
}

const ALL_CREATURES = buildCreatureCatalog();

export function zoneCreatures(zoneId: ZoneId): CatalogCreature[] {
    return ALL_CREATURES.filter((c) => c.zoneId === zoneId);
}

/** Highest rarity defeated so far, or the zone's lowest one for an undiscovered creature. */
export function shownRarity(creature: CatalogCreature, entry?: BestiaryEntry): number {
    if (entry) {
        for (let r = creature.highRarity; r >= creature.lowRarity; r--) {
            if (entry.counts[r] > 0) return r;
        }
    }
    return creature.lowRarity;
}

const TRAIT_ICONS: Record<Trait, string> = {
    hard: ICONS.traitHeavy,
    extraHard: ICONS.traitHeavy,
    heavy: ICONS.traitHeavy,
    charge: ICONS.traitBolt,
    immuneFreeze: ICONS.traitFrost,
    immunePoison: ICONS.traitPoison,
    swarm: ICONS.traitSwarm,
    spawner: ICONS.traitSwarm,
    barrage: ICONS.traitBarrage,
    segmented: ICONS.traitChain,
    frontShield: ICONS.traitShield,
    reflect: ICONS.traitMirror,
    cloaked: ICONS.traitEye,
};

interface ActiveBestiary {
    readonly root: HTMLElement;
    readonly docked: boolean;
    close: () => void;
    applyLocale: () => void;
}

let activeBestiary: ActiveBestiary | null = null;
const bestiaryListeners = new Set<(open: boolean) => void>();

export function isBestiaryOverlayOpen(): boolean {
    return activeBestiary !== null;
}

/** In a zone the book is a panel beside the buttons, and the game goes on next to it. */
export function isBestiaryDocked(): boolean {
    return activeBestiary?.docked ?? false;
}

export function onBestiaryOverlayChange(fn: (open: boolean) => void): () => void {
    bestiaryListeners.add(fn);
    return () => bestiaryListeners.delete(fn);
}

export function closeBestiaryOverlay(): void {
    activeBestiary?.close();
}

export function refreshBestiaryOverlayLocale(): void {
    activeBestiary?.applyLocale();
}

function emitOpen(open: boolean): void {
    for (const fn of bestiaryListeners) fn(open);
}

function fmtStat(n: number): string {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
    if (n >= 10_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
    return String(Math.round(n));
}

export function openBestiaryOverlay(
    read: () => Promise<BestiaryEntry[]>,
    initialZone: "all" | ZoneId = "all",
    docked = false,
    known?: readonly BestiaryEntry[]
): void {
    activeBestiary?.close();

    let zoneFilter: "all" | ZoneId = initialZone;
    let selectedKind: Species | null = null;
    let selectedRarity: number | null = null;
    let mobileDetailOpen = false;
    let loaded = known !== undefined;
    let loadError = false;
    const entries = new Map<Species, BestiaryEntry>(known?.map((entry) => [entry.kind, entry]));

    // Keeps .bestiary-dialog class for E2E selector compatibility without native <dialog>
    const overlay = el("section", `ah-layer inv-overlay bk-overlay bestiary-dialog is-on${docked ? " is-docked" : ""}`, {
        id: "bestiary-overlay",
        role: "dialog",
        "aria-modal": docked ? "false" : "true",
        "aria-label": t("book.title"),
    });
    const shell = el("div", "ap hg-shell inv-shell bk-shell");
    overlay.append(shell);

    const topBar = el("header", "hg-top inv-top bk-top");
    const body = el("div", "inv-body bk-body");
    shell.append(topBar, body);

    const close = () => {
        if (activeBestiary?.root !== overlay) return;
        window.removeEventListener("keydown", onKeyDown, true);
        const active = document.activeElement;
        if (active instanceof HTMLElement && overlay.contains(active)) active.blur();
        overlay.remove();
        activeBestiary = null;
        emitOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
        if (activeBestiary?.root !== overlay) return;
        if (e.isComposing || e.keyCode === 229) return;
        if (e.code === "Escape" || e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            if (mobileDetailOpen && !docked) {
                mobileDetailOpen = false;
                render();
                return;
            }
            close();
            return;
        }
        if (!docked && e.code !== "Home") e.stopPropagation();
    };

    const visibleCreatures = (): CatalogCreature[] =>
        zoneFilter === "all" ? ALL_CREATURES : ALL_CREATURES.filter((c) => c.zoneId === zoneFilter);

    const ensureSelection = () => {
        const list = visibleCreatures();
        if (selectedKind && list.some((c) => c.kind === selectedKind)) return;
        const firstKnown = list.find((c) => entries.has(c.kind));
        selectedKind = (firstKnown ?? list[0])?.kind ?? null;
        selectedRarity = null;
    };

    const renderHeader = () => {
        overlay.setAttribute("aria-label", t("book.title"));
        const backBtn = docked
            ? closeButton("bestiary-close", close)
            : el("button", "ab ab-gray inv-tab bestiary-close", { type: "button" }, [t("inventory.close")]);
        if (!docked) {
            noFocus(backBtn);
            backBtn.addEventListener("click", close);
        }

        const tabs = el("div", "inv-tabs bk-tabs", { role: "tablist" });
        const filterOptions: Array<["all" | ZoneId, MessageKey]> = [
            ["all", "book.allZones"],
            ["fields", "mode.fields"],
            ["wastes", "mode.wastes"],
            ["ruins", "mode.ruins"],
            ["citadel", "mode.citadel"],
        ];
        for (const [val, labelKey] of filterOptions) {
            const active = zoneFilter === val;
            const tab = el(
                "button",
                `ab ${active ? "ab-blue" : "ab-gray"} inv-tab bk-tab`,
                {
                    type: "button",
                    role: "tab",
                    "aria-selected": String(active),
                    "data-zone-filter": val,
                },
                [t(labelKey)]
            );
            noFocus(tab);
            tab.addEventListener("click", () => {
                zoneFilter = val;
                mobileDetailOpen = false;
                ensureSelection();
                render();
            });
            tabs.append(tab);
        }

        const discoveredCount = ALL_CREATURES.filter((c) => entries.has(c.kind)).length;
        const counter = el("span", "bk-discovered-pill ol-thin", {}, [
            t("book.discovered", { found: discoveredCount, total: ALL_CREATURES.length }),
        ]);

        const titleEl = withIcon(el("h2", "hg-title bk-title ol", {}, [el("span", "", {}, [t("book.title")])]), ICONS.book);
        topBar.replaceChildren(backBtn, titleEl, tabs, counter);
    };

    const renderDetailPane = (creature: CatalogCreature | undefined): HTMLElement => {
        const pane = el("section", "inv-pane bk-detail-pane");
        if (!creature) {
            pane.append(el("div", "bk-empty-note ol-thin", {}, [t("book.selectPrompt")]));
            return pane;
        }

        const { palette } = getUiRenderContext();
        const entry = entries.get(creature.kind);
        const zoneName = t(`mode.${creature.zoneId}` as MessageKey);
        const theme = ZONE_THEMES[creature.zoneId];

        const backToListBtn = el("button", "ab ab-gray hg-btn-sm bk-mobile-back", { type: "button" }, [
            t("book.backToList"),
        ]);
        noFocus(backToListBtn);
        backToListBtn.addEventListener("click", () => {
            mobileDetailOpen = false;
            render();
        });

        if (!entry) {
            const canvas = el("canvas", "bk-detail-portrait", { width: 120, height: 120, "aria-hidden": "true" });
            drawMobPortrait(canvas, creature.kind, creature.lowRarity, true, palette);
            pane.append(
                backToListBtn,
                el("div", "bk-unknown-detail", {}, [
                    el("div", "bk-portrait-frame is-unknown", {}, [canvas]),
                    el("h3", "bk-detail-name ol", {}, ["???"]),
                    el("span", "hg-pill hg-pill-ro ol-thin", {}, [t("book.unknown")]),
                    el("p", "bk-unknown-hint", {}, [t("book.unknownHint", { zone: zoneName })]),
                ])
            );
            return pane;
        }

        const activeRarity =
            selectedRarity !== null &&
            selectedRarity >= creature.lowRarity &&
            selectedRarity <= creature.highRarity
                ? selectedRarity
                : shownRarity(creature, entry);
        selectedRarity = activeRarity;

        const portrait = el("canvas", "bk-detail-portrait", { width: 112, height: 112, "aria-hidden": "true" });
        drawMobPortrait(portrait, creature.kind, activeRarity, false, palette);

        const roleBadges: HTMLElement[] = [
            el("span", "hg-pill bk-zone-pill ol-thin", {}, [zoneName]),
        ];
        roleBadges[0].style.background = theme.accentDark;
        if (creature.isBoss) {
            roleBadges.push(
                withIcon(
                    el("span", "hg-pill bk-boss-pill ol-thin", {}, [el("span", "", {}, [t("book.bossBadge")])]),
                    ICONS.crown
                )
            );
        } else if (creature.isElite) {
            roleBadges.push(el("span", "hg-pill hg-pill-warn ol-thin", {}, [t("book.eliteBadge")]));
        }
        roleBadges.push(el("span", "hg-pill hg-pill-fp ol-thin", {}, [t("book.killsTotal", { count: entry.total })]));

        const nameEl = el("h3", "bk-detail-name ol", {}, [formatMobName(creature.kind, activeRarity)]);
        nameEl.style.color = rarityTextColor(activeRarity as Rarity);

        const hero = el("div", "bk-detail-hero", {}, [
            el("div", "bk-portrait-frame", {}, [portrait]),
            el("div", "bk-detail-head-info", {}, [nameEl, el("div", "bk-detail-badges", {}, roleBadges)]),
        ]);

        // Rarity switcher swatches across the mob's spawnable rarity range
        const swatchRow = el("div", "bk-rarity-bar");
        for (let r = creature.lowRarity; r <= creature.highRarity; r++) {
            const rDef = RARITIES[r];
            const killed = entry.counts[r] ?? 0;
            const sw = el(
                "button",
                `bk-rarity-btn${r === activeRarity ? " is-active" : ""}`,
                {
                    type: "button",
                    "data-bestiary-rarity": String(r),
                    "aria-pressed": String(r === activeRarity),
                    title: localizeText(rDef.name),
                },
                [
                    el("span", "bk-rarity-dot"),
                    el("span", "ol-thin", {}, [localizeText(rDef.name)]),
                    ...(killed > 0 ? [el("span", "bk-rarity-qty ol-thin", {}, [`×${killed}`])] : []),
                ]
            );
            sw.style.setProperty("--rc", rDef.color);
            noFocus(sw);
            sw.addEventListener("click", () => {
                selectedRarity = r;
                render();
            });
            swatchRow.append(sw);
        }

        // Scaled stats at the inspected rarity (directly from shared EXPEDITION catalog)
        const spec = EXPEDITION.species[creature.kind];
        const dropInfo = pool(creature.kind);
        const hp = spec.hp * EXPEDITION.hp[activeRarity];
        const dmg = spec.damage * EXPEDITION.damage[activeRarity];
        const traits = spec.traits as readonly Trait[];
        const hardMul = traits.includes("extraHard")
            ? EXPEDITION.extraHardMultiplier
            : traits.includes("hard")
              ? 1
              : 0;
        const hardness = EXPEDITION.hardness[activeRarity] * hardMul;
        const xp = EXPEDITION.xp[activeRarity] * (dropInfo?.rule.xpMultiplier ?? 1);

        const statsGrid = el("div", "bk-stats-grid", {}, [
            el("div", "bk-stat-box", {}, [
                el("span", "bk-stat-k", {}, [t("book.statHp")]),
                el("span", "bk-stat-v ol-thin", {}, [fmtStat(hp)]),
            ]),
            el("div", "bk-stat-box", {}, [
                el("span", "bk-stat-k", {}, [t("book.statDmg")]),
                el("span", "bk-stat-v ol-thin", {}, [fmtStat(dmg)]),
            ]),
            el("div", "bk-stat-box", {}, [
                el("span", "bk-stat-k", {}, [t("book.statHardness")]),
                el("span", "bk-stat-v ol-thin", {}, [fmtStat(hardness)]),
            ]),
            el("div", "bk-stat-box", {}, [
                el("span", "bk-stat-k", {}, [t("book.statXp")]),
                el("span", "bk-stat-v ol-thin", {}, [fmtStat(xp)]),
            ]),
        ]);

        // Behavior block
        const behaviorBlock = el("div", "bk-section-card", {}, [
            el("div", "bk-section-lbl ol-thin", {}, [t("book.behaviorTitle")]),
            el("p", "bk-behavior-text", {}, [t(`behavior.${creature.kind}` as MessageKey)]),
        ]);

        // Traits & Counters block with vector SVG icons
        const traitNodes: HTMLElement[] = spec.traits.length
            ? spec.traits.map((trait) =>
                  el("div", "bk-trait-row", {}, [
                      withIcon(el("span", "bk-trait-icon"), TRAIT_ICONS[trait]),
                      el("span", "bk-trait-text", {}, [t(`trait.${trait}` as MessageKey)]),
                  ])
              )
            : [el("div", "bk-trait-empty", {}, [t("book.noTraits")])];

        const traitsBlock = el("div", "bk-section-card", {}, [
            el("div", "bk-section-lbl ol-thin", {}, [t("book.traitsTitle")]),
            el("div", "bk-trait-list", {}, traitNodes),
        ]);

        // Drop table block (locked progress bar < 10 kills, full barrel cells + odds >= 10 kills)
        const dropsBlock = el("div", "bk-section-card bk-drops-card");
        dropsBlock.append(el("div", "bk-section-lbl ol-thin", {}, [t("book.dropsTitle")]));

        if (!entry.drops) {
            const req = EXPEDITION.revealDropsAt;
            const cur = Math.min(req, entry.total);
            dropsBlock.append(
                el("div", "bk-lock-track", {}, [new BarFill(cur / req).root]),
                el("div", "bk-lock-text", {}, [t("book.lockedProgress", { cur, req })]),
                el("div", "bk-lock-sub", {}, [t("book.locked", { count: Math.max(0, req - entry.total) })])
            );
        } else {
            const { weapons, rule } = entry.drops;
            const previewRarity = Math.max(0, activeRarity - 1) as Rarity;
            const dropCells = el(
                "div",
                "bk-drop-cells",
                {},
                weapons.map((wId) =>
                    el("div", "bk-drop-item", {}, [
                        createBarrelCell({
                            kind: wId,
                            rarity: previewRarity,
                            size: "sm",
                            interactive: false,
                        }),
                        el("span", "bk-drop-name ol-thin", {}, [localizeText(WEAPON_BY_ID[wId].name)]),
                    ])
                )
            );
            const chance = typeof rule.chance === "number" ? rule.chance : rule.chance[activeRarity];
            const rolls: number = rule.rolls;
            const rateLine =
                chance >= 100
                    ? rolls === 1 ? t("book.dropAlwaysOne") : t("book.dropAlways", { rolls })
                    : rolls === 1
                      ? t("book.dropChanceOne", { chance: formatPercent(chance) })
                      : t("book.dropChance", { rolls, chance: formatPercent(chance) });
            const distRates = EXPEDITION.drops[activeRarity]
                .flatMap((w, r) => (w ? [`${localizeText(RARITIES[r].name)} ${formatPercent(w)}`] : []))
                .join(" · ");

            const oddsMeta = el("div", "bk-drop-odds", {}, [
                el("div", "bk-drop-rate-pill ol-thin", {}, [rateLine]),
                ...(distRates ? [el("div", "bk-drop-dist", {}, [t("book.dropRarityDist", { rates: distRates })])] : []),
                ...("guaranteed" in rule
                    ? [el("div", "bk-drop-guarantee ol-thin", {}, [t("book.guarantee", { count: rule.guaranteed })])]
                    : []),
            ]);
            dropsBlock.append(dropCells, oddsMeta);
        }

        pane.append(
            backToListBtn,
            hero,
            el("div", "bk-section-lbl ol-thin", {}, [t("book.rarityPreview")]),
            swatchRow,
            statsGrid,
            behaviorBlock,
            traitsBlock,
            dropsBlock
        );
        return pane;
    };

    const render = () => {
        renderHeader();
        if (loadError) {
            body.replaceChildren(el("div", "bk-empty-note ol-thin", {}, [t("account.unavailable")]));
            return;
        }
        if (!loaded) {
            body.replaceChildren(el("div", "bk-empty-note ol-thin", {}, [t("app.loading")]));
            return;
        }

        ensureSelection();
        const { palette } = getUiRenderContext();
        const list = visibleCreatures();
        const scrolled = body.querySelector(".bk-grid-pane")?.scrollTop ?? 0;
        const gridPane = el("section", "inv-pane bk-grid-pane");

        const zonesToShow: ZoneId[] =
            zoneFilter === "all" ? ["fields", "wastes", "ruins", "citadel"] : [zoneFilter];

        for (const zId of zonesToShow) {
            const zoneItems = list.filter((c) => c.zoneId === zId);
            if (!zoneItems.length) continue;
            const theme = ZONE_THEMES[zId];

            const secHead = el("div", "bk-zone-head", {}, [
                el("span", "bk-zone-dot"),
                el("span", "bk-zone-title ol-thin", {}, [t(`mode.${zId}` as MessageKey)]),
            ]);
            secHead.style.setProperty("--zc", theme.accent);

            const grid = el("div", "bk-card-grid");
            for (const item of zoneItems) {
                const entry = entries.get(item.kind);
                const selected = item.kind === selectedKind;
                const portrait = el("canvas", "bk-card-portrait", {
                    width: 72,
                    height: 72,
                    "aria-hidden": "true",
                });
                const displayRarity = entry ? shownRarity(item, entry) : item.lowRarity;
                drawMobPortrait(portrait, item.kind, displayRarity, !entry, palette);

                const children: HTMLElement[] = [portrait];
                if (!entry) {
                    children.push(
                        el("div", "bk-card-name is-unknown ol-thin", {}, ["???"]),
                        el("div", "bk-card-sub", {}, [t("book.unknown")])
                    );
                } else {
                    const killsRow = el("div", "bk-card-kills");
                    for (const r of RARITIES) {
                        if (!entry.counts[r.id]) continue;
                        const chip = el("span", "bk-kill-chip ol-thin", {}, [
                            `${localizeText(r.name)} ×${entry.counts[r.id]}`,
                        ]);
                        chip.style.color = rarityTextColor(r.id);
                        killsRow.append(chip);
                    }
                    const topBadges: HTMLElement[] = [];
                    if (item.isBoss) {
                        topBadges.push(el("span", "bk-mini-tag is-boss ol-thin", {}, [t("book.bossBadge")]));
                    } else if (item.isElite) {
                        topBadges.push(el("span", "bk-mini-tag is-elite ol-thin", {}, [t("book.eliteBadge")]));
                    }
                    topBadges.push(el("span", "bk-mini-qty ol-thin", {}, [`×${entry.total}`]));
                    children.push(
                        el("div", "bk-card-tags", {}, topBadges),
                        el("div", "bk-card-name ol-thin", {}, [t(`mob.${item.kind}` as MessageKey)]),
                        killsRow
                    );
                }

                const card = el(
                    "article",
                    `bk-card${entry ? " is-known" : " is-unknown"}${selected ? " is-selected" : ""}`,
                    {
                        role: "button",
                        tabindex: "0",
                        "data-mob-kind": item.kind,
                        "aria-pressed": String(selected),
                    },
                    children
                );
                const activate = () => {
                    selectedKind = item.kind;
                    selectedRarity = null;
                    mobileDetailOpen = true;
                    render();
                };
                card.addEventListener("click", activate);
                card.addEventListener("keydown", (e) => {
                    if (e.code === "Enter" || e.code === "Space") {
                        e.preventDefault();
                        activate();
                    }
                });
                grid.append(card);
            }

            gridPane.append(el("div", "bk-zone-group", {}, [secHead, grid]));
        }

        const selectedCreature = list.find((c) => c.kind === selectedKind);
        const detailPane = renderDetailPane(selectedCreature);

        body.className = `inv-body bk-body${mobileDetailOpen ? " is-mobile-detail" : ""}`;
        body.replaceChildren(el("div", "bk-split", {}, [gridPane, detailPane]));
        gridPane.scrollTop = scrolled;
    };

    activeBestiary = {
        root: overlay,
        docked,
        close,
        applyLocale: render,
    };

    document.querySelector("#arena-hud")!.append(overlay);
    window.addEventListener("keydown", onKeyDown, true);
    render();
    emitOpen(true);

    void read()
        .then((records) => {
            if (activeBestiary?.root !== overlay) return;
            if (loaded && JSON.stringify(records) === JSON.stringify([...entries.values()])) return;
            entries.clear();
            for (const rec of records) entries.set(rec.kind, rec);
            loaded = true;
            render();
        })
        .catch(() => {
            // What was known stays readable
            if (activeBestiary?.root !== overlay || loaded) return;
            loadError = true;
            render();
        });
}

export function bestiaryButton(read: () => Promise<BestiaryEntry[]>, labelKey: MessageKey = "book.title"): HTMLButtonElement {
    const button = el("button", "ab ab-purple bestiary-open", { type: "button" }, [t(labelKey)]);
    noFocus(button);
    button.addEventListener("click", () => openBestiaryOverlay(read));
    return button;
}
