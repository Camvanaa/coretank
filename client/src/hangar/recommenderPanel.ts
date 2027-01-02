import {
    CORE_BY_ID,
    DEFAULT_TANK_LEVEL,
    RARITIES,
    WEAPONS,
    WEAPON_BY_ID,
    highestBarrel,
    isFunctionPiece,
    type BarrelStack,
    type CoreId,
    type CoreUnit,
    type Rarity,
    type WeaponId,
} from "../../../shared/src";
import type { Species } from "../../../shared/src/catalog/expedition";
import { mobExclusiveElement, safeWeaponAffinity } from "../elements/catalog";
import { elementFill } from "../elements/icons";
import { elementName } from "../elements/text";
import {
    createElementFilterBar,
    createReactionChip,
    matchesElementFilter,
    type ElementFilterValue,
} from "../elements/ui";
import { getCatalogLocale, localizeText, t, type MessageKey } from "../i18n";
import { ColorId } from "../protocol/constants";
import type { ColorPalette } from "../render/colors";
import type { TankSpriteCache } from "../render/geometry";
import { closeButton, el, noFocus, setText, shade, toggleClass } from "../ui/arena/dom";
import { TankCanvas } from "../ui/arena/tankCanvas";
import { rarityTextColor } from "../ui/components/barrelCell";
import { formatGroupedInt } from "../ui/components/xpBar";
import type { Overlay, OverlayOptions } from "../ui/overlay";
import {
    RECOMMEND_BOSS_TARGETS,
    computeRecommendFpBounds,
    recommendLoadouts,
    type RecommendBudgetMode,
    type RecommendCombatStacks,
    type RecommendElementFocus,
    type RecommendMinRange,
    type RecommendPosture,
    type RecommendRecoilMode,
    type RecommendRoleKey,
    type RecommendSource,
    type RecommendStyle,
    type RecommendTargetRarity,
    type RecommendedBuild,
} from "./recommender";
import { loadoutToPreviewBuild } from "./store";

export interface RecommenderContext {
    readonly ownedMode: boolean;
    readonly core: CoreId;
    readonly unitId: string | null;
    readonly ownedUnits: readonly CoreUnit[];
    readonly cLock: string | null;
    readonly level: number;
    readonly storyPoints: number;
    readonly curTal: readonly string[];
    readonly owned: readonly BarrelStack[];
    readonly dpr: number;
    readonly tLock: string | null;
}

export interface RecommenderPanelCallbacks {
    readonly getContext: () => RecommenderContext;
    readonly onApply: (build: RecommendedBuild, source: RecommendSource, withTalents: boolean) => void;
    readonly openOverlay?: (options: OverlayOptions) => Overlay;
}

export interface HangarRecommenderPanelApi {
    readonly el: HTMLElement;
    readonly isOpen: boolean;
    open(): void;
    close(): void;
    dismissPopup(): boolean;
    applyLocale(): void;
    refreshIfOpen(): void;
    render(): void;
}

const ROLE_LABELS: Readonly<Record<RecommendRoleKey, MessageKey>> = {
    maxDps: "hangar.rRoM",
    synergy: "hangar.rRoS",
    balanced: "hangar.rRoB",
};

const BASE_TARGETS: readonly (readonly [Species, MessageKey])[] = [
    ["square", "hangar.rTDum"],
    ["uncast", "hangar.rTAll"],
    ["alphaPentagon", "hangar.rTExt"],
];

export class HangarRecommenderPanel implements HangarRecommenderPanelApi {
    public readonly el: HTMLElement;
    public readonly open: () => void;
    public readonly close: () => void;
    public readonly dismissPopup: () => boolean;
    public readonly applyLocale: () => void;
    public readonly refreshIfOpen: () => void;
    public readonly render: () => void;
    private readonly checkOpen: () => boolean;

    public get isOpen(): boolean {
        return this.checkOpen();
    }

    public constructor(
        sprites: TankSpriteCache,
        palette: ColorPalette,
        callbacks: RecommenderPanelCallbacks
    ) {
        let isOpenState = false;
        let activeOverlay: Overlay | null = null;
        let source: RecommendSource = "owned";
        let bpR: Rarity = 5;
        let std = false;
        let bestC = false;
        let cSkill = true;
        let tSp: Species = "square";
        let tR: RecommendTargetRarity = "match";
        let tCnt: 1 | 3 = 1;
        let stacks: RecommendCombatStacks = "steady";
        let style: RecommendStyle = "auto";
        let elFoc: RecommendElementFocus = "any";
        let bud: RecommendBudgetMode = "safe";
        let customFp = 24;
        let recMode: RecommendRecoilMode = "auto";
        let maxRec = 400;
        let posture: RecommendPosture = "focus";
        let minRange: RecommendMinRange = 0;
        let stag = true;
        let targetDdOpen = false;
        let rulesOpen = false;
        let ruleElemFilter: ElementFilterValue = "all";
        let initializedForMode: boolean | null = null;
        const must = new Map<WeaponId, number>();
        const ban = new Set<WeaponId>();
        const previewCanvases: TankCanvas[] = [];

        const titleEl = el("h2", "pn-title hg-rec-title ol", {}, [t("hangar.rTtl")]);
        const coreMetaEl = el("span", "hg-rec-core-meta ol-thin");
        const closeBtn = closeButton("pn-close hg-rec-close", () => close());
        closeBtn.setAttribute("aria-label", t("hangar.closePanel"));
        closeBtn.title = t("hangar.closePanel");

        let filtersDrawerOpen = false;
        let filterScroll = 0;
        const filterSummaryEl = el("span", "hg-rec-filter-summary ol-thin");
        const filterToggleBtn = el(
            "button",
            "ab ab-gray hg-btn-sm hg-rec-filter-toggle",
            { type: "button", "data-rec-filters-toggle": "true", "aria-expanded": "false" },
            []
        );
        noFocus(filterToggleBtn);
        filterToggleBtn.addEventListener("click", () => {
            if (filtersDrawerOpen) filterScroll = filtersEl.scrollTop;
            filtersDrawerOpen = !filtersDrawerOpen;
            if (rulesOpen || targetDdOpen) {
                rulesOpen = targetDdOpen = false;
                render();
            } else syncMobileDrawer();
            if (filtersDrawerOpen) filtersEl.scrollTop = filterScroll;
        });
        const filterBarEl = el("div", "hg-rec-filter-bar", {}, [filterSummaryEl, filterToggleBtn]);

        const head = el("header", "pn-head hg-rec-head", {}, [titleEl, closeBtn]);
        const filtersEl = el("div", "hg-rec-filters ct-scroll");
        const resultsEl = el("div", "hg-rec-results ct-scroll");
        const rulesGrid = el("div", "hg-rec-drawer-grid ct-scroll");
        const rulesPopEl = el("div", "hg-rec-pop", { hidden: true });
        // Rules replace the results area, leaving desktop filters above them accessible.
        const outputEl = el("div", "hg-rec-output", {}, [resultsEl, rulesPopEl]);
        const bodyWrapEl = el("div", "hg-rec-body", {}, [filtersEl, outputEl]);
        const mainWrapEl = el("div", "hg-rec-main", {}, [filterBarEl, bodyWrapEl]);
        const footEl = el("footer", "hg-rec-foot", {}, [coreMetaEl]);
        const cardEl = el(
            "div",
            "hg-rec-card ct-window ct-win-l",
            { role: "dialog", "aria-modal": "true", "aria-label": t("hangar.rTtl") },
            [head, mainWrapEl, footEl]
        );
        const rootEl = el("div", "hg-rec-backdrop", { hidden: true }, [cardEl]);

        const syncMobileDrawer = (): void => {
            toggleClass(cardEl, "is-filters-open", filtersDrawerOpen);
            filterToggleBtn.setAttribute("aria-expanded", String(filtersDrawerOpen));
            setText(filterToggleBtn, t(filtersDrawerOpen ? "hangar.rHideFilters" : "hangar.rFilters"));
            toggleClass(filterToggleBtn, "ab-blue", filtersDrawerOpen);
            toggleClass(filterToggleBtn, "ab-gray", !filtersDrawerOpen);
            resultsEl.inert = rulesOpen || filtersDrawerOpen;
        };
        syncMobileDrawer();
        // A rotation or a UI scale change can replace the drawer with permanent rows.
        new ResizeObserver(() => {
            if (!isOpenState) return;
            if (!filterBarEl.offsetWidth && filtersDrawerOpen) {
                filtersDrawerOpen = false;
                syncMobileDrawer();
            } else if (filterBarEl.offsetWidth && targetDdOpen && !filtersDrawerOpen) {
                filtersDrawerOpen = true;
                syncMobileDrawer();
            }
        }).observe(filterBarEl);

        rootEl.addEventListener("pointerdown", (e) => {
            const target = e.target as HTMLElement | null;
            if (target === rootEl) {
                close();
                return;
            }
            // Don't rebuild the pressed control between pointerdown and click.
            if (targetDdOpen && target && !target.closest(".hg-rec-dd")) {
                targetDdOpen = false;
                filtersEl.querySelector(".hg-rec-dd-menu")?.remove();
                const trigger = filtersEl.querySelector(".hg-rec-dd-btn");
                trigger?.setAttribute("aria-expanded", "false");
                trigger?.classList.replace("ab-blue", "ab-gray");
                const caret = trigger?.querySelector(".hg-rec-dd-caret");
                if (caret) caret.textContent = "▾";
            }
            if (rulesOpen && target && !target.closest(".hg-rec-pop, .hg-rec-rules-btn, .hg-rec-filters")) {
                rulesOpen = false;
                render();
            }
        });

        const getPreviewCanvas = (idx: number): TankCanvas => {
            let tc = previewCanvases[idx];
            if (!tc) {
                tc = new TankCanvas(sprites);
                tc.el.className = "hg-rec-preview";
                previewCanvases[idx] = tc;
            }
            return tc;
        };

        const makePill = (
            label: string,
            active: boolean,
            onClick: () => void,
            disabled = false,
            title?: string
        ): HTMLButtonElement => {
            const btn = el(
                "button",
                `ab ${active ? "ab-blue" : "ab-gray"} hg-btn-sm hg-rec-pill${active ? " is-active" : ""}`,
                { type: "button", "aria-pressed": String(active), disabled, ...(title ? { title } : {}) },
                [label]
            );
            noFocus(btn);
            if (!disabled) btn.addEventListener("click", onClick);
            return btn;
        };

        const makeChoices = <T>(
            defs: readonly (readonly [T, MessageKey])[],
            cur: T,
            onPick: (v: T) => void
        ): HTMLElement[] =>
            defs.map(([id, key]) =>
                makePill(t(key), cur === id, () => {
                    onPick(id);
                    render();
                })
            );

        const makeRow = (labelKey: MessageKey, pills: HTMLElement[]): HTMLElement =>
            el("div", "hg-rec-row", {}, [
                el("span", "hg-rec-lbl ol-thin", {}, [t(labelKey)]),
                el("div", "hg-rec-pills", {}, pills),
            ]);

        // Only replace rows whose options changed. Keep keyboard focus on the edited control.
        const syncRows = (...rows: HTMLElement[]): void => {
            rows.forEach((row, i) => {
                const old = filtersEl.children[i];
                if (!old) return filtersEl.append(row);
                if (old.isEqualNode(row)) return;
                const active = document.activeElement;
                let focus: HTMLElement | undefined | null;
                if (active && old.contains(active)) {
                    if (active.closest(".hg-rec-dd")) focus = row.querySelector<HTMLButtonElement>(".hg-rec-dd-btn");
                    else {
                        const selector = "button:not([role=option]), input";
                        const index = Array.from(old.querySelectorAll(selector)).indexOf(active);
                        focus = row.querySelectorAll<HTMLElement>(selector)[index];
                    }
                }
                old.replaceWith(row);
                focus?.focus({ preventScroll: true });
            });
        };

        const makeSwatches = (selected: Rarity | null, onPick: (r: Rarity) => void): HTMLElement =>
            el(
                "div",
                "hg-rarity-swatches hg-rec-rarities",
                {},
                RARITIES.map((r) => {
                    const label = localizeText(r.name);
                    const btn = el("button", "hg-rarity-swatch", {
                        type: "button",
                        style: `--rc:${r.color};--rd:${shade(r.color)}`,
                        "aria-pressed": String(selected === r.id),
                        "aria-label": label,
                        title: label,
                    });
                    noFocus(btn);
                    btn.addEventListener("click", () => onPick(r.id));
                    return btn;
                })
            );

        const formatTargetOptionText = (sp: Species): string => {
            for (const [id, key] of BASE_TARGETS) {
                if (id === sp) return t(key);
            }
            const excl = mobExclusiveElement(sp);
            const name = t(("mob." + sp) as MessageKey);
            return excl ? `${name} · ${elementName(excl)}` : name;
        };

        const cycleBarrelRule = (id: WeaponId): void => {
            const curMust = must.get(id) ?? 0;
            const maxMust = isFunctionPiece(id) && (id === "crest" || id === "spikes") ? 1 : 2;
            if (ban.has(id)) {
                ban.delete(id);
            } else if (curMust === 0) {
                must.set(id, 1);
            } else if (curMust === 1 && maxMust >= 2) {
                must.set(id, 2);
            } else {
                must.delete(id);
                ban.add(id);
            }
            render();
        };

        const renderResults = (ctx: RecommenderContext): void => {
            const builds = recommendLoadouts({
                core: ctx.core,
                unitId: ctx.unitId,
                ownedUnits: ctx.ownedUnits,
                bestC,
                cSkill,
                level: ctx.ownedMode ? ctx.level : DEFAULT_TANK_LEVEL,
                storyPoints: ctx.storyPoints,
                curTal: ctx.curTal,
                source,
                std,
                owned: ctx.owned,
                bpR,
                tSp,
                tR,
                tCnt,
                stacks,
                style,
                elFoc,
                bud,
                customFp,
                recMode,
                maxRec,
                posture,
                minRange,
                stag,
                must,
                ban,
            });

            if (builds.length === 0) {
                resultsEl.replaceChildren(el("div", "hg-rec-empty ol-thin", {}, [t("hangar.rEmp")]));
                return;
            }

            const zh = getCatalogLocale() === "zh";
            const targetLabel = t(("mob." + tSp) as MessageKey);
            const cards = builds.map((b, idx) => {
                const preview = getPreviewCanvas(idx);
                preview.draw(
                    loadoutToPreviewBuild({ core: b.core, weapons: b.weapons }, -7400 - idx),
                    palette,
                    64,
                    ctx.dpr,
                    0.38,
                    0,
                    0.5,
                    true,
                    64,
                    ColorId.Tank
                );

                const badges: HTMLElement[] = b.reactions.slice(0, 4).map((rx) => createReactionChip(rx));
                const addTag = (cls: string, text: string, title?: string) =>
                    badges.push(el("span", `hg-rec-tag ${cls} ol-thin`, title ? { title } : {}, [text]));
                if (b.sunderPct > 0) addTag("is-mul", t("hangar.rSunB", { pct: b.sunderPct }));
                if (b.acidPct > 0) addTag("is-mul", t("hangar.rAciB", { pct: b.acidPct }));
                if (b.phero) addTag("is-mul", t("hangar.rPheB"));
                if (b.wireCnt > 0) addTag("is-wire", t("hangar.rWirB", { count: b.wireCnt }));
                if (b.model) {
                    const desc = localizeText(b.model.description);
                    addTag("is-model", `${localizeText(b.model.name)} (${desc})`, desc);
                }

                const grouped = new Map<string, { kind: WeaponId; rarity: Rarity; count: number }>();
                for (const w of b.weapons) {
                    const k = `${w.kind}:${w.rarity}`;
                    const prev = grouped.get(k);
                    if (prev) prev.count++;
                    else grouped.set(k, { kind: w.kind, rarity: w.rarity, count: 1 });
                }
                const weaponItems: HTMLElement[] = [];
                for (const item of grouped.values()) {
                    const def = WEAPON_BY_ID[item.kind];
                    const name = def ? localizeText(def.name) : item.kind;
                    const label = item.count > 1 ? (zh ? `${name}×${item.count}` : `${name} x${item.count}`) : name;
                    weaponItems.push(
                        el("span", "hg-rec-witem ol-thin", { style: `color:${rarityTextColor(item.rarity)}` }, [label])
                    );
                }

                const roleRow: HTMLElement[] = [
                    el("span", `hg-rec-role is-${b.roleKey} ol-thin`, {}, [t(ROLE_LABELS[b.roleKey])]),
                ];
                if (bestC || b.core !== ctx.core) {
                    roleRow.push(el("span", "hg-rec-core-tag ol-thin", {}, [localizeText(CORE_BY_ID[b.core].name)]));
                }

                const recTone = b.rec <= b.topSpd * 0.5 ? "" : b.rec <= b.topSpd ? " is-mid" : " is-high";
                const statRow: HTMLElement[] = [
                    el("span", "hg-rec-dps ol-thin", {}, [
                        t("hangar.rDps", { dps: formatGroupedInt(b.edps) }),
                    ]),
                    el("span", "hg-rec-fp ol-thin", {}, [t("hangar.rFp", { used: b.usedFp, cap: b.fpCap })]),
                    el("span", `hg-rec-rc${recTone} ol-thin`, {}, [t("hangar.rRcSt", { rec: b.rec })]),
                ];
                if (b.lockPct > 0) {
                    statRow.push(
                        el("span", "hg-rec-lock ol-thin", {}, [t("hangar.rLckB", { pct: b.lockPct })])
                    );
                }

                const vsLine = el("div", "hg-rec-vs ol-thin", {}, [
                    t("hangar.rVsT", {
                        rarity: localizeText(RARITIES[b.tRarity].name),
                        target: targetLabel,
                        dp: b.tDp,
                        res: b.tRes,
                    }),
                ]);

                const applyWeaponsBtn = el("button", "ab ab-gray hg-btn-sm hg-rec-apply", { type: "button" }, [
                    t("hangar.rApW"),
                ]);
                noFocus(applyWeaponsBtn);
                applyWeaponsBtn.addEventListener("click", () => callbacks.onApply(b, source, false));

                const talentLocked = Boolean(
                    ctx.ownedMode && ctx.tLock && (!b.unitId || b.unitId === ctx.unitId)
                );
                const applyBothBtn = el(
                    "button",
                    "ab ab-green hg-btn-sm hg-rec-apply",
                    {
                        type: "button",
                        disabled: talentLocked,
                        ...(talentLocked && ctx.tLock ? { title: ctx.tLock } : {}),
                    },
                    [t("hangar.rApB")]
                );
                noFocus(applyBothBtn);
                if (!talentLocked) applyBothBtn.addEventListener("click", () => callbacks.onApply(b, source, true));

                const cardNodes: HTMLElement[] = [
                    el("div", "hg-rec-item-top", {}, [
                        preview.el,
                        el("div", "hg-rec-item-meta", {}, [
                            el("div", "hg-rec-role-row", {}, roleRow),
                            el("div", "hg-rec-stats", {}, statRow),
                            vsLine,
                        ]),
                    ]),
                ];
                if (badges.length > 0) cardNodes.push(el("div", "hg-rec-badges", {}, badges));
                cardNodes.push(el("div", "hg-rec-wlist", {}, weaponItems));
                if (b.needsTalent) {
                    cardNodes.push(el("div", "hg-rec-warn ol-thin", {}, [t("hangar.rNdTl")]));
                }
                cardNodes.push(el("div", "hg-rec-actions", {}, [applyWeaponsBtn, applyBothBtn]));
                return el("article", "hg-rec-item", { "data-rec-index": String(idx) }, cardNodes);
            });

            resultsEl.replaceChildren(...cards);
        };

        const ruleChips = new Map<WeaponId, { chip: HTMLButtonElement; label: HTMLElement }>();
        let clearRules: HTMLButtonElement;
        const showRules = (ctx: RecommenderContext, hasRules: boolean): void => {
            if (!rulesPopEl.firstChild) {
                const elements = createElementFilterBar(ruleElemFilter, (next) => {
                    ruleElemFilter = next;
                    elements.setSelected(next);
                    rulesGrid.scrollTop = 0;
                    for (const [id, { chip }] of ruleChips) chip.hidden = !matchesElementFilter(id, next);
                });
                clearRules = makePill(t("hangar.rRlC"), false, () => {
                    must.clear();
                    ban.clear();
                    render();
                });
                const doneBtn = makePill(t("hangar.rRlD"), true, () => {
                    rulesOpen = false;
                    render();
                });
                rulesPopEl.append(el("div", "hg-rec-drawer-top", {}, [
                    elements.root,
                    el("span", "hg-rec-drawer-hint ol-thin", {}, [t("hangar.rRlH")]),
                    clearRules,
                    doneBtn,
                ]), rulesGrid);
                for (const { id } of WEAPONS) {
                    const aff = safeWeaponAffinity(id);
                    const color = aff.element ? elementFill(aff.element) : "#9aa4b0";
                    const label = el("span");
                    const chip = el("button", "hg-rec-wchip ol-thin", { type: "button", style: `--wc:${color}` }, [
                        el("span", "hg-rec-wdot", { "aria-hidden": "true" }), label,
                    ]);
                    noFocus(chip);
                    chip.addEventListener("click", () => cycleBarrelRule(id));
                    chip.addEventListener("contextmenu", (e) => {
                        e.preventDefault();
                        must.delete(id);
                        if (!ban.delete(id)) ban.add(id);
                        render();
                    });
                    chip.hidden = !matchesElementFilter(id, ruleElemFilter);
                    ruleChips.set(id, { chip, label });
                    rulesGrid.append(chip);
                }
            }
            clearRules.disabled = !hasRules;
            const owned = new Set(ctx.owned.filter((s) => s.count > 0).map((s) => s.kind));
            const zh = getCatalogLocale() === "zh";
            for (const [id, { chip, label }] of ruleChips) {
                const n = must.get(id) ?? 0;
                const banned = ban.has(id);
                const name = localizeText(WEAPON_BY_ID[id].name);
                const text = banned ? `✕ ${name}` : n ? `✓ ${name}${zh ? "×" : " x"}${n}` : name;
                setText(label, text);
                toggleClass(chip, "is-unowned", source === "owned" && !owned.has(id));
                toggleClass(chip, "is-must", n > 0);
                toggleClass(chip, "is-ban", banned);
            }
        };

        // Reused slider handlers need the latest context and rules, even if their row didn't change.
        let refreshResults: () => void = () => {};
        let refreshRaf = 0;
        const cancelRefreshRaf = (): void => {
            if (refreshRaf) {
                cancelAnimationFrame(refreshRaf);
                refreshRaf = 0;
            }
        };
        const scheduleRefreshResults = (): void => {
            if (refreshRaf) return;
            refreshRaf = requestAnimationFrame(() => {
                refreshRaf = 0;
                if (isOpenState) refreshResults();
            });
        };
        const render = (): void => {
            cancelRefreshRaf();
            const ctx = callbacks.getContext();
            const bounds = computeRecommendFpBounds(ctx.core, ctx.level, ctx.storyPoints, ctx.curTal);
            if (customFp > bounds.maxOv) customFp = bounds.maxOv;
            if (customFp < 1) customFp = Math.max(1, bounds.baseCap);
            if (source === "owned" && ctx.cLock) bestC = false;

            const coreName = localizeText(CORE_BY_ID[ctx.core].name);
            setText(
                coreMetaEl,
                ctx.ownedMode
                    ? t("hangar.rMeta", { core: coreName, level: ctx.level, cap: bounds.baseCap })
                    : t("hangar.rMetaS", { core: coreName, cap: bounds.baseCap })
            );

            // Row 1: Source & Core options
            const sourcePills: HTMLElement[] = [];
            if (ctx.ownedMode) {
                sourcePills.push(
                    makePill(t("hangar.rSrcO"), source === "owned", () => {
                        source = "owned";
                        render();
                    })
                );
            }
            sourcePills.push(
                makePill(t("hangar.rSrcB"), source === "blueprint", () => {
                    source = "blueprint";
                    render();
                })
            );
            if (source === "blueprint") {
                sourcePills.push(
                    makeSwatches(bpR, (r) => {
                        if (bpR === r) return;
                        bpR = r;
                        render();
                    }),
                    makePill(`${std ? "✓ " : ""}${t("hangar.rStd")}`, std, () => {
                        std = !std;
                        render();
                    })
                );
            }
            const coreBestLocked =
                source === "owned" && (Boolean(ctx.cLock) || (ctx.ownedMode && ctx.ownedUnits.length <= 1));
            sourcePills.push(
                makePill(
                    `${bestC ? "✓ " : ""}${t("hangar.rBestC")}`,
                    bestC,
                    () => {
                        bestC = !bestC;
                        render();
                    },
                    coreBestLocked,
                    source === "owned" && ctx.cLock ? ctx.cLock : undefined
                ),
                makePill(`${cSkill ? "✓ " : ""}${t("hangar.rCSkl")}`, cSkill, () => {
                    cSkill = !cSkill;
                    render();
                })
            );

            // Row 2: Custom Dark Flat Dropdown for Imaginary Target + Rarity + Pack + Stacks
            const curExcl = tSp === "square" ? null : mobExclusiveElement(tSp);
            const ddBtnChildren: (Node | string)[] = [];
            if (curExcl) {
                ddBtnChildren.push(
                    el("span", "hg-rec-wdot", { "aria-hidden": "true", style: `--wc:${elementFill(curExcl)}` })
                );
            }
            ddBtnChildren.push(
                el("span", "hg-rec-dd-txt", {}, [formatTargetOptionText(tSp)]),
                el("span", "hg-rec-dd-caret", { "aria-hidden": "true" }, [targetDdOpen ? "▴" : "▾"])
            );
            const ddBtn = el(
                "button",
                `ab ${targetDdOpen ? "ab-blue" : "ab-gray"} hg-btn-sm hg-rec-pill hg-rec-dd-btn`,
                {
                    type: "button",
                    "aria-haspopup": "listbox",
                    "aria-expanded": String(targetDdOpen),
                    "aria-label": t("hangar.rTgt"),
                },
                ddBtnChildren
            );
            noFocus(ddBtn);
            ddBtn.addEventListener("click", () => {
                targetDdOpen = !targetDdOpen;
                if (targetDdOpen) rulesOpen = false;
                render();
                if (targetDdOpen && filtersDrawerOpen) {
                    // Blueprint options can wrap above the menu on a short screen.
                    filtersEl.querySelector(".hg-rec-dd-menu")?.scrollIntoView({ block: "nearest" });
                }
            });

            const ddNodes: HTMLElement[] = [ddBtn];
            if (targetDdOpen) {
                const makeTargetOpt = (sp: Species, label: string, dotEl: ReturnType<typeof mobExclusiveElement>) => {
                    const active = tSp === sp;
                    const dotColor = dotEl ? elementFill(dotEl) : "#8e99a6";
                    const opt = el(
                        "button",
                        `hg-rec-dd-opt ol-thin${active ? " is-active" : ""}`,
                        { type: "button", role: "option", "aria-selected": String(active) },
                        [
                            el("span", "hg-rec-wdot", { "aria-hidden": "true", style: `--wc:${dotColor}` }),
                            el("span", "hg-rec-dd-opt-txt", {}, [label]),
                        ]
                    );
                    noFocus(opt);
                    opt.addEventListener("click", () => {
                        tSp = sp;
                        targetDdOpen = false;
                        render();
                    });
                    return opt;
                };

                const menuItems: HTMLElement[] = [];
                for (const [sp, key] of BASE_TARGETS) {
                    menuItems.push(makeTargetOpt(sp, t(key), sp === "square" ? null : mobExclusiveElement(sp)));
                }
                menuItems.push(el("div", "hg-rec-dd-grp ol-thin", {}, [t("hangar.rTBoss")]));
                for (const sp of RECOMMEND_BOSS_TARGETS) {
                    const excl = mobExclusiveElement(sp);
                    const name = t(("mob." + sp) as MessageKey);
                    menuItems.push(makeTargetOpt(sp, excl ? `${name} · ${elementName(excl)}` : name, excl));
                }
                ddNodes.push(el("div", "hg-rec-dd-menu", { role: "listbox" }, menuItems));
            }
            const targetDdWrap = el("div", "hg-rec-dd", {}, ddNodes);

            const targetPills: HTMLElement[] = [
                targetDdWrap,
                makePill(t("hangar.rTMat"), tR === "match", () => {
                    tR = "match";
                    render();
                }),
                makeSwatches(tR === "match" ? null : tR, (r) => {
                    tR = tR === r ? "match" : r;
                    render();
                }),
                ...makeChoices<1 | 3>(
                    [[1, "hangar.rT1"], [3, "hangar.rT3"]],
                    tCnt,
                    (v) => { tCnt = v; }
                ),
                ...makeChoices<RecommendCombatStacks>(
                    [["steady", "hangar.rStk0"], ["stacks", "hangar.rStk1"]],
                    stacks,
                    (v) => { stacks = v; }
                ),
            ];

            // Row 3: Archetype (+ inline Reaction sub-focus on the same single line so height never jumps)
            const stylePills: HTMLElement[] = makeChoices<RecommendStyle>(
                [
                    ["auto", "hangar.rStAu"],
                    ["elemental", "hangar.rStEl"],
                    ["physical", "hangar.rStPh"],
                    ["hybrid", "hangar.rStHy"],
                    ["summon", "hangar.rStSu"],
                ],
                style,
                (v) => { style = v; }
            );
            if (style === "elemental") {
                stylePills.push(
                    el("span", "hg-rec-sep", { "aria-hidden": "true" }),
                    ...makeChoices<RecommendElementFocus>(
                        [
                            ["any", "hangar.rElAn"],
                            ["amp", "hangar.rElAm"],
                            ["quicken", "hangar.rElQk"],
                            ["bloom", "hangar.rElBl"],
                            ["crowd", "hangar.rElCr"],
                        ],
                        elFoc,
                        (v) => { elFoc = v; }
                    )
                );
            }

            // Row 4: Firepower Budget + Stagger toggle
            const canOverload = bounds.maxOv > bounds.baseCap || bestC;
            const budgetPills: HTMLElement[] = [
                makePill(t("hangar.rBdSf"), bud === "safe", () => {
                    bud = "safe";
                    render();
                }),
            ];
            if (canOverload) {
                budgetPills.push(
                    makePill(
                        t("hangar.rBdOv", { max: bounds.maxOv }),
                        bud === "overload",
                        () => {
                            bud = "overload";
                            render();
                        }
                    )
                );
            }
            budgetPills.push(
                makePill(t("hangar.rBdCu"), bud === "custom", () => {
                    bud = "custom";
                    render();
                })
            );

            if (bud === "custom") {
                const maxSlider = Math.max(1, bounds.maxOv);
                const slider = el("input", "hg-delay-slider hg-rec-fp-slider", {
                    type: "range",
                    min: "1",
                    max: String(maxSlider),
                    step: "1",
                    value: String(customFp),
                    "aria-label": t("hangar.rBd"),
                });
                const num = el("input", "hg-num-input hg-rec-fp-num", {
                    type: "number",
                    min: "1",
                    max: String(maxSlider),
                    step: "1",
                    value: String(customFp),
                    "aria-label": t("hangar.rBd"),
                });
                slider.addEventListener("input", () => {
                    customFp = Math.max(1, Math.min(maxSlider, Math.round(Number(slider.value) || 1)));
                    num.value = String(customFp);
                    scheduleRefreshResults();
                });
                num.addEventListener("change", () => {
                    customFp = Math.max(1, Math.min(maxSlider, Math.round(Number(num.value) || bounds.baseCap)));
                    num.value = String(customFp);
                    slider.value = String(customFp);
                    cancelRefreshRaf();
                    refreshResults();
                });
                budgetPills.push(el("div", "hg-rec-custom-wrap", {}, [slider, num]));
            }

            const staggerBtn = makePill(`${stag ? "✓ " : ""}${t("hangar.rStg")}`, stag, () => {
                stag = !stag;
                render();
            });
            toggleClass(staggerBtn, "hg-rec-stagger", true);
            budgetPills.push(staggerBtn);

            // Row 5: Recoil Limit
            const recoilPills: HTMLElement[] = makeChoices<RecommendRecoilMode>(
                [
                    ["auto", "hangar.rRcAu"],
                    ["p120", "hangar.rRc12"],
                    ["move", "hangar.rRcMv"],
                    ["p450", "hangar.rRc45"],
                    ["custom", "hangar.rRcCu"],
                ],
                recMode,
                (v) => { recMode = v; }
            );
            if (recMode === "custom") {
                const rcSlider = el("input", "hg-delay-slider hg-rec-fp-slider", {
                    type: "range",
                    min: "0",
                    max: "1500",
                    step: "10",
                    value: String(maxRec),
                    "aria-label": t("hangar.rRc"),
                });
                const rcNum = el("input", "hg-num-input hg-rec-rc-num", {
                    type: "number",
                    min: "0",
                    max: "1500",
                    step: "10",
                    value: String(maxRec),
                    "aria-label": t("hangar.rRc"),
                });
                rcSlider.addEventListener("input", () => {
                    maxRec = Math.max(0, Math.min(1500, Math.round(Number(rcSlider.value) || 0)));
                    rcNum.value = String(maxRec);
                    scheduleRefreshResults();
                });
                rcNum.addEventListener("change", () => {
                    maxRec = Math.max(0, Math.min(1500, Math.round(Number(rcNum.value) || 0)));
                    rcNum.value = String(maxRec);
                    rcSlider.value = String(maxRec);
                    cancelRefreshRaf();
                    refreshResults();
                });
                recoilPills.push(el("div", "hg-rec-custom-wrap", {}, [rcSlider, rcNum]));
            }

            // Row 6: Posture, Minimum Range & Floating Must/Ban Barrel Rules trigger
            const lanceBanned = ban.has("lance");
            let mustTotal = 0;
            for (const n of must.values()) mustTotal += n;
            const banTotal = ban.size;
            const hasRules = mustTotal > 0 || banTotal > 0;
            const rulesLabel = hasRules
                ? t("hangar.rRlN", { must: mustTotal, ban: banTotal })
                : t("hangar.rRlB");

            const noLanceBtn = makePill(`${lanceBanned ? "✕ " : ""}${t("hangar.rNoL")}`, lanceBanned, () => {
                if (lanceBanned) {
                    ban.delete("lance");
                } else {
                    must.delete("lance");
                    ban.add("lance");
                }
                render();
            });
            if (lanceBanned) {
                toggleClass(noLanceBtn, "ab-blue", false);
                toggleClass(noLanceBtn, "ab-red", true);
            }

            const rulesBtn = makePill(`${rulesLabel} ${rulesOpen ? "▴" : "▾"}`, rulesOpen || hasRules, () => {
                rulesOpen = !rulesOpen;
                if (rulesOpen) {
                    targetDdOpen = false;
                    if (filtersDrawerOpen) filterScroll = filtersEl.scrollTop;
                    filtersDrawerOpen = false;
                }
                render();
            });
            toggleClass(rulesBtn, "hg-rec-rules-btn", true);
            rulesBtn.setAttribute("aria-expanded", String(rulesOpen));

            const posturePills: HTMLElement[] = [
                ...makeChoices<RecommendPosture>(
                    [
                        ["focus", "hangar.rPsFc"],
                        ["allAround", "hangar.rPsAl"],
                        ["skirmish", "hangar.rPsSk"],
                    ],
                    posture,
                    (v) => { posture = v; }
                ),
                el("span", "hg-rec-sep", { "aria-hidden": "true" }),
                ...makeChoices<RecommendMinRange>(
                    [
                        [0, "hangar.rRgA"],
                        [400, "hangar.rRgM"],
                        [750, "hangar.rRgL"],
                    ],
                    minRange,
                    (v) => { minRange = v; }
                ),
                el("span", "hg-rec-sep", { "aria-hidden": "true" }),
                noLanceBtn,
                rulesBtn,
            ];

            syncRows(
                makeRow("hangar.rSrc", sourcePills),
                makeRow("hangar.rTgt", targetPills),
                makeRow("hangar.rSt", stylePills),
                makeRow("hangar.rBd", budgetPills),
                makeRow("hangar.rRc", recoilPills),
                makeRow("hangar.rPs", posturePills)
            );
            refreshResults = () => {
                const budget = bud === "safe" ? t("hangar.rBdSf") : bud === "overload"
                    ? t("hangar.rBdOv", { max: bounds.maxOv }) : `${customFp} FP`;
                const origin = t(source === "owned" ? "hangar.rSrcO" : "hangar.rSrcB");
                setText(filterSummaryEl, `${origin} · ${formatTargetOptionText(tSp)} · ${budget}${hasRules ? ` · ${rulesLabel}` : ""}`);
                if (!rulesOpen) renderResults(ctx);
            };
            syncMobileDrawer();
            rulesPopEl.hidden = !rulesOpen;
            if (rulesOpen) showRules(ctx, hasRules);
            refreshResults();
        };

        const open = (): void => {
            const ctx = callbacks.getContext();
            if (initializedForMode !== ctx.ownedMode) {
                initializedForMode = ctx.ownedMode;
                source = ctx.ownedMode && ctx.owned.length > 0 ? "owned" : "blueprint";
                bpR = ctx.ownedMode && ctx.owned.length > 0 ? highestBarrel(ctx.owned) : 5;
            } else if (!ctx.ownedMode && source === "owned") {
                source = "blueprint";
            }
            if (source === "owned" && ctx.cLock) bestC = false;
            const bounds = computeRecommendFpBounds(ctx.core, ctx.level, ctx.storyPoints, ctx.curTal);
            if (customFp <= 0 || customFp > bounds.maxOv) customFp = bounds.baseCap;
            targetDdOpen = false;
            rulesOpen = false;
            filtersDrawerOpen = false;
            filterScroll = 0;
            isOpenState = true;
            rootEl.hidden = false;
            rootEl.classList.remove("is-closing");
            if (callbacks.openOverlay && !activeOverlay) {
                activeOverlay = callbacks.openOverlay({
                    root: rootEl,
                    docked: false,
                    coversBelow: true,
                    exitMs: 120,
                    onBeforeRemove: () => {
                        rootEl.classList.remove("is-open");
                        rootEl.classList.add("is-closing");
                    },
                    onEscape: () => dismissPopup(),
                    onClose: () => {
                        cancelRefreshRaf();
                        activeOverlay = null;
                        targetDdOpen = false;
                        rulesOpen = false;
                        filtersDrawerOpen = false;
                        isOpenState = false;
                        rootEl.classList.remove("is-open");
                    },
                });
                void rootEl.offsetWidth;
                rootEl.classList.add("is-open");
            } else {
                rootEl.classList.add("is-open");
            }
            render();
            resultsEl.scrollTop = 0;
            rulesGrid.scrollTop = 0;
        };

        const close = (): void => {
            cancelRefreshRaf();
            if (!isOpenState) return;
            if (activeOverlay) {
                activeOverlay.close();
                return;
            }
            targetDdOpen = false;
            rulesOpen = false;
            filtersDrawerOpen = false;
            isOpenState = false;
            rootEl.classList.remove("is-open");
            rootEl.hidden = true;
        };

        const dismissPopup = (): boolean => {
            if (targetDdOpen || rulesOpen) {
                const returnToFilters = rulesOpen && filterBarEl.offsetWidth > 0;
                if (returnToFilters) filtersDrawerOpen = true;
                targetDdOpen = false;
                rulesOpen = false;
                if (isOpenState) render();
                if (returnToFilters) filtersEl.scrollTop = filterScroll;
                return true;
            }
            if (filtersDrawerOpen) {
                filterScroll = filtersEl.scrollTop;
                filtersDrawerOpen = false;
                syncMobileDrawer();
                return true;
            }
            return false;
        };

        const applyLocale = (): void => {
            setText(titleEl, t("hangar.rTtl"));
            cardEl.setAttribute("aria-label", t("hangar.rTtl"));
            closeBtn.setAttribute("aria-label", t("hangar.closePanel"));
            closeBtn.title = t("hangar.closePanel");
            rulesPopEl.replaceChildren();
            rulesGrid.replaceChildren();
            ruleChips.clear();
            if (isOpenState) render();
        };

        const refreshIfOpen = (): void => {
            if (isOpenState) render();
        };

        this.el = rootEl;
        this.open = open;
        this.close = close;
        this.dismissPopup = dismissPopup;
        this.applyLocale = applyLocale;
        this.refreshIfOpen = refreshIfOpen;
        this.render = render;
        this.checkOpen = () => isOpenState;
    }
}
