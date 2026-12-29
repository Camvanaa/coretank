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
import {
    RECOMMEND_BOSS_TARGETS,
    computeRecommendFpBounds,
    recommendLoadouts,
    type RecommendBudgetMode,
    type RecommendCombatStacks,
    type RecommendElementFocus,
    type RecommendMinRange,
    type RecommendPosture,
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
}

const ROLE_LABELS: Readonly<Record<RecommendRoleKey, MessageKey>> = {
    maxDps: "hangar.rRoM",
    synergy: "hangar.rRoS",
    balanced: "hangar.rRoB",
};

export class HangarRecommenderPanel {
    public readonly el: HTMLElement;
    public readonly open: () => void;
    public readonly close: () => void;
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
        let posture: RecommendPosture = "focus";
        let minRange: RecommendMinRange = 0;
        let stag = true;
        let rulesOpen = false;
        let ruleElemFilter: ElementFilterValue = "all";
        let initializedForMode: boolean | null = null;
        const must = new Map<WeaponId, number>();
        const ban = new Set<WeaponId>();
        const previewCanvases: TankCanvas[] = [];

        const titleEl = el("strong", "hg-rec-title ol-thin", {}, [t("hangar.rTtl")]);
        const coreMetaEl = el("span", "hg-rec-core-meta ol-thin");
        const closeBtn = closeButton("hg-rec-close", () => close());
        closeBtn.setAttribute("aria-label", t("hangar.closePanel"));
        closeBtn.title = t("hangar.closePanel");

        const head = el("div", "hg-rec-head", {}, [
            el("div", "hg-rec-head-left", {}, [titleEl, coreMetaEl]),
            closeBtn,
        ]);
        const filtersEl = el("div", "hg-rec-filters");
        const resultsEl = el("div", "hg-rec-results");
        const cardEl = el(
            "div",
            "hg-rec-card",
            { role: "dialog", "aria-modal": "true", "aria-label": t("hangar.rTtl") },
            [head, filtersEl, resultsEl]
        );
        const rootEl = el("div", "hg-rec-backdrop", { hidden: true }, [cardEl]);
        rootEl.addEventListener("pointerdown", (e) => {
            if (e.target === rootEl) close();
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

        const makeRow = (labelKey: MessageKey, pills: HTMLElement[], sub = false): HTMLElement =>
            el("div", `hg-rec-row${sub ? " is-sub" : ""}`, {}, [
                el("span", "hg-rec-lbl ol-thin", {}, [t(labelKey)]),
                el("div", "hg-rec-pills", {}, pills),
            ]);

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

                const statRow: HTMLElement[] = [
                    el("span", "hg-rec-dps ol-thin", {}, [
                        t("hangar.rDps", { dps: formatGroupedInt(b.edps) }),
                    ]),
                    el("span", "hg-rec-fp ol-thin", {}, [t("hangar.rFp", { used: b.usedFp, cap: b.fpCap })]),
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

                const applyWeaponsBtn = el("button", "ab ab-blue hg-btn-sm hg-rec-apply", { type: "button" }, [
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

        const render = (): void => {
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

            const sourcePills: HTMLElement[] = [];
            if (ctx.ownedMode) {
                sourcePills.push(
                    makePill(t("hangar.rSrcO"), source === "owned", () => {
                        source = "owned";
                        if (ctx.cLock) bestC = false;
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

            const targetSel = el("select", "ah-sb-select hg-rec-select", { "aria-label": t("hangar.rTgt") });
            const baseTargets: readonly [Species, MessageKey][] = [
                ["square", "hangar.rTDum"],
                ["uncast", "hangar.rTAll"],
                ["alphaPentagon", "hangar.rTExt"],
            ];
            for (const [sp, key] of baseTargets) {
                const opt = el("option", "", { value: sp }, [t(key)]);
                opt.selected = tSp === sp;
                targetSel.append(opt);
            }
            const bossGroup = el("optgroup", "", { label: t("hangar.rTBoss") });
            for (const sp of RECOMMEND_BOSS_TARGETS) {
                const excl = mobExclusiveElement(sp);
                const name = t(("mob." + sp) as MessageKey);
                const opt = el("option", "", { value: sp }, [excl ? `${name} · ${elementName(excl)}` : name]);
                opt.selected = tSp === sp;
                bossGroup.append(opt);
            }
            targetSel.append(bossGroup);
            targetSel.addEventListener("change", () => {
                tSp = targetSel.value as Species;
                renderResults(ctx);
            });

            const targetPills: HTMLElement[] = [
                targetSel,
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

            const filterRows: HTMLElement[] = [
                makeRow("hangar.rSrc", sourcePills),
                makeRow("hangar.rTgt", targetPills),
                makeRow(
                    "hangar.rSt",
                    makeChoices<RecommendStyle>(
                        [
                            ["auto", "hangar.rStAu"],
                            ["elemental", "hangar.rStEl"],
                            ["physical", "hangar.rStPh"],
                            ["hybrid", "hangar.rStHy"],
                            ["summon", "hangar.rStSu"],
                        ],
                        style,
                        (v) => { style = v; }
                    )
                ),
            ];

            if (style === "elemental") {
                filterRows.push(
                    makeRow(
                        "hangar.rElF",
                        makeChoices<RecommendElementFocus>(
                            [
                                ["any", "hangar.rElAn"],
                                ["amp", "hangar.rElAm"],
                                ["quicken", "hangar.rElQk"],
                                ["bloom", "hangar.rElBl"],
                                ["crowd", "hangar.rElCr"],
                            ],
                            elFoc,
                            (v) => { elFoc = v; }
                        ),
                        true
                    )
                );
            }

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
                    renderResults(ctx);
                });
                num.addEventListener("change", () => {
                    customFp = Math.max(1, Math.min(maxSlider, Math.round(Number(num.value) || bounds.baseCap)));
                    num.value = String(customFp);
                    slider.value = String(customFp);
                    renderResults(ctx);
                });
                budgetPills.push(el("div", "hg-rec-custom-wrap", {}, [slider, num]));
            }

            const staggerBtn = makePill(`${stag ? "✓ " : ""}${t("hangar.rStg")}`, stag, () => {
                stag = !stag;
                render();
            });
            toggleClass(staggerBtn, "hg-rec-stagger", true);
            budgetPills.push(staggerBtn);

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
                render();
            });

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
                ...makeChoices<RecommendMinRange>(
                    [
                        [0, "hangar.rRgA"],
                        [400, "hangar.rRgM"],
                        [750, "hangar.rRgL"],
                    ],
                    minRange,
                    (v) => { minRange = v; }
                ),
                noLanceBtn,
                rulesBtn,
            ];

            filterRows.push(makeRow("hangar.rBd", budgetPills), makeRow("hangar.rPs", posturePills));

            if (rulesOpen) {
                const elemBar = createElementFilterBar(ruleElemFilter, (next) => {
                    ruleElemFilter = next;
                    render();
                });
                const clearBtn = makePill(
                    t("hangar.rRlC"),
                    false,
                    () => {
                        must.clear();
                        ban.clear();
                        render();
                    },
                    !hasRules
                );
                const ownedSet = new Set<WeaponId>();
                for (const s of ctx.owned) if (s.count > 0) ownedSet.add(s.kind);
                const zh = getCatalogLocale() === "zh";

                const weaponChips = WEAPONS.filter((w) => matchesElementFilter(w.id, ruleElemFilter)).map((w) => {
                    const mustN = must.get(w.id) ?? 0;
                    const banned = ban.has(w.id);
                    const aff = safeWeaponAffinity(w.id);
                    const dotColor = aff.element ? elementFill(aff.element) : "#9aa4b0";
                    const baseName = localizeText(w.name);
                    const text = banned
                        ? `✕ ${baseName}`
                        : mustN > 0
                        ? `✓ ${baseName}${zh ? `×${mustN}` : ` x${mustN}`}`
                        : baseName;
                    const unowned = source === "owned" && !ownedSet.has(w.id);
                    const chip = el(
                        "button",
                        `hg-rec-wchip ol-thin${mustN > 0 ? " is-must" : banned ? " is-ban" : ""}${unowned ? " is-unowned" : ""}`,
                        { type: "button", style: `--wc:${dotColor}` },
                        [el("span", "hg-rec-wdot", { "aria-hidden": "true" }), text]
                    );
                    noFocus(chip);
                    chip.addEventListener("click", () => cycleBarrelRule(w.id));
                    chip.addEventListener("contextmenu", (e) => {
                        e.preventDefault();
                        must.delete(w.id);
                        if (banned) ban.delete(w.id);
                        else ban.add(w.id);
                        render();
                    });
                    return chip;
                });

                filterRows.push(
                    el("div", "hg-rec-drawer", {}, [
                        el("div", "hg-rec-drawer-top", {}, [
                            elemBar.root,
                            el("span", "hg-rec-drawer-hint ol-thin", {}, [t("hangar.rRlH")]),
                            clearBtn,
                        ]),
                        el("div", "hg-rec-drawer-grid", {}, weaponChips),
                    ])
                );
            }

            filtersEl.replaceChildren(...filterRows);
            renderResults(ctx);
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
            isOpenState = true;
            rootEl.hidden = false;
            render();
        };

        const close = (): void => {
            if (!isOpenState) return;
            isOpenState = false;
            rootEl.hidden = true;
        };

        const applyLocale = (): void => {
            setText(titleEl, t("hangar.rTtl"));
            cardEl.setAttribute("aria-label", t("hangar.rTtl"));
            closeBtn.setAttribute("aria-label", t("hangar.closePanel"));
            closeBtn.title = t("hangar.closePanel");
            if (isOpenState) render();
        };

        const refreshIfOpen = (): void => {
            if (isOpenState) render();
        };

        this.el = rootEl;
        this.open = open;
        this.close = close;
        this.applyLocale = applyLocale;
        this.refreshIfOpen = refreshIfOpen;
        this.render = render;
        this.checkOpen = () => isOpenState;
    }
}
