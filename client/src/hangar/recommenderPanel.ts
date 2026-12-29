import {
    CORE_BY_ID,
    DEFAULT_TANK_LEVEL,
    RARITIES,
    WEAPON_BY_ID,
    highestBarrel,
    type BarrelStack,
    type CoreId,
    type Rarity,
    type WeaponId,
} from "../../../shared/src";
import { createReactionChip } from "../elements/ui";
import { getCatalogLocale, localizeText, t, type MessageKey } from "../i18n";
import { ColorId } from "../protocol/constants";
import type { ColorPalette } from "../render/colors";
import type { TankSpriteCache } from "../render/geometry";
import { closeButton, el, noFocus, setText, shade, toggleClass } from "../ui/arena/dom";
import { TankCanvas } from "../ui/arena/tankCanvas";
import { rarityTextColor } from "../ui/components/barrelCell";
import { formatGroupedInt } from "../ui/components/xpBar";
import {
    computeRecommendFpBounds,
    recommendLoadouts,
    type RecommendBudgetMode,
    type RecommendElementFocus,
    type RecommendPosture,
    type RecommendRoleKey,
    type RecommendSource,
    type RecommendStyle,
    type RecommendedBuild,
} from "./recommender";
import { loadoutToPreviewBuild } from "./store";

export interface RecommenderContext {
    readonly ownedMode: boolean;
    readonly core: CoreId;
    readonly level: number;
    readonly storyPoints: number;
    readonly currentTalents: readonly string[];
    readonly ownedBarrels: readonly BarrelStack[];
    readonly dpr: number;
    readonly talentLockedReason: string | null;
}

export interface RecommenderPanelCallbacks {
    readonly getContext: () => RecommenderContext;
    readonly onApply: (build: RecommendedBuild, source: RecommendSource, withTalents: boolean) => void;
}

const ROLE_LABELS: Readonly<Record<RecommendRoleKey, MessageKey>> = {
    maxDps: "hangar.recRoleMaxDps",
    synergy: "hangar.recRoleSynergy",
    balanced: "hangar.recRoleBalanced",
};

export class HangarRecommenderPanel {
    public readonly el: HTMLElement;
    private readonly cardEl: HTMLElement;
    private readonly titleEl: HTMLElement;
    private readonly coreMetaEl: HTMLElement;
    private readonly closeBtn: HTMLButtonElement;
    private readonly filtersEl: HTMLElement;
    private readonly resultsEl: HTMLElement;
    private readonly previewCanvases: TankCanvas[] = [];

    private isOpenState = false;
    private source: RecommendSource = "owned";
    private blueprintRarity: Rarity = 5;
    private style: RecommendStyle = "auto";
    private elementFocus: RecommendElementFocus = "any";
    private budgetMode: RecommendBudgetMode = "safe";
    private customFp = 24;
    private posture: RecommendPosture = "focus";
    private staggerDelay = true;
    private initializedForMode: boolean | null = null;

    public constructor(
        private readonly sprites: TankSpriteCache,
        private readonly palette: ColorPalette,
        private readonly callbacks: RecommenderPanelCallbacks
    ) {
        this.titleEl = el("strong", "hg-rec-title ol-thin", {}, [t("hangar.recTitle")]);
        this.coreMetaEl = el("span", "hg-rec-core-meta ol-thin");
        this.closeBtn = closeButton("hg-rec-close", () => this.close());
        this.closeBtn.setAttribute("aria-label", t("hangar.closePanel"));
        this.closeBtn.title = t("hangar.closePanel");

        const head = el("div", "hg-rec-head", {}, [
            el("div", "hg-rec-head-left", {}, [this.titleEl, this.coreMetaEl]),
            this.closeBtn,
        ]);

        this.filtersEl = el("div", "hg-rec-filters");
        this.resultsEl = el("div", "hg-rec-results");

        this.cardEl = el(
            "div",
            "hg-rec-card",
            { role: "dialog", "aria-modal": "true", "aria-label": t("hangar.recTitle") },
            [head, this.filtersEl, this.resultsEl]
        );

        this.el = el("div", "hg-rec-backdrop", { hidden: true }, [this.cardEl]);
        this.el.addEventListener("pointerdown", (e) => {
            if (e.target === this.el) this.close();
        });
    }

    public get isOpen(): boolean {
        return this.isOpenState;
    }

    public open(): void {
        const ctx = this.callbacks.getContext();
        if (this.initializedForMode !== ctx.ownedMode) {
            this.initializedForMode = ctx.ownedMode;
            this.source = ctx.ownedMode && ctx.ownedBarrels.length > 0 ? "owned" : "blueprint";
            this.blueprintRarity = ctx.ownedMode && ctx.ownedBarrels.length > 0
                ? highestBarrel(ctx.ownedBarrels)
                : 5;
        } else if (!ctx.ownedMode && this.source === "owned") {
            this.source = "blueprint";
        }
        const bounds = computeRecommendFpBounds(ctx.core, ctx.level, ctx.storyPoints, ctx.currentTalents);
        if (this.customFp <= 0 || this.customFp > bounds.maxOverloadLimit) {
            this.customFp = bounds.baseCap;
        }
        this.isOpenState = true;
        this.el.hidden = false;
        this.render();
    }

    public close(): void {
        if (!this.isOpenState) return;
        this.isOpenState = false;
        this.el.hidden = true;
    }

    public applyLocale(): void {
        setText(this.titleEl, t("hangar.recTitle"));
        this.cardEl.setAttribute("aria-label", t("hangar.recTitle"));
        this.closeBtn.setAttribute("aria-label", t("hangar.closePanel"));
        this.closeBtn.title = t("hangar.closePanel");
        if (this.isOpenState) this.render();
    }

    public refreshIfOpen(): void {
        if (this.isOpenState) this.render();
    }

    private getPreviewCanvas(idx: number): TankCanvas {
        let tc = this.previewCanvases[idx];
        if (!tc) {
            tc = new TankCanvas(this.sprites);
            tc.el.className = "hg-rec-preview";
            this.previewCanvases[idx] = tc;
        }
        return tc;
    }

    private makePill(label: string, active: boolean, onClick: () => void, disabled = false): HTMLButtonElement {
        const btn = el(
            "button",
            `ab ${active ? "ab-blue" : "ab-gray"} hg-btn-sm hg-rec-pill${active ? " is-active" : ""}`,
            { type: "button", "aria-pressed": String(active), disabled },
            [label]
        );
        noFocus(btn);
        if (!disabled) btn.addEventListener("click", onClick);
        return btn;
    }

    public render(): void {
        const ctx = this.callbacks.getContext();
        const coreDef = CORE_BY_ID[ctx.core];
        const bounds = computeRecommendFpBounds(ctx.core, ctx.level, ctx.storyPoints, ctx.currentTalents);
        if (this.customFp > bounds.maxOverloadLimit) this.customFp = bounds.maxOverloadLimit;
        if (this.customFp < 1) this.customFp = Math.max(1, bounds.baseCap);

        const coreName = localizeText(coreDef.name);
        setText(
            this.coreMetaEl,
            ctx.ownedMode
                ? t("hangar.recCoreMeta", { core: coreName, level: ctx.level, cap: bounds.baseCap })
                : t("hangar.recCoreMetaSandbox", { core: coreName, cap: bounds.baseCap })
        );

        // 1. Source row (+ blueprint rarity swatches when source === "blueprint")
        const sourcePills: HTMLElement[] = [];
        if (ctx.ownedMode) {
            sourcePills.push(
                this.makePill(t("hangar.recSourceOwned"), this.source === "owned", () => {
                    this.source = "owned";
                    this.render();
                })
            );
        }
        sourcePills.push(
            this.makePill(t("hangar.recSourceBlueprint"), this.source === "blueprint", () => {
                this.source = "blueprint";
                this.render();
            })
        );
        if (this.source === "blueprint") {
            const swatches = el(
                "div",
                "hg-rarity-swatches hg-rec-rarities",
                {},
                RARITIES.map((r) => {
                    const active = this.blueprintRarity === r.id;
                    const label = localizeText(r.name);
                    const btn = el("button", "hg-rarity-swatch", {
                        type: "button",
                        style: `--rc:${r.color};--rd:${shade(r.color)}`,
                        "aria-pressed": String(active),
                        "aria-label": label,
                        title: label,
                    });
                    noFocus(btn);
                    btn.addEventListener("click", () => {
                        if (this.blueprintRarity === r.id) return;
                        this.blueprintRarity = r.id;
                        this.render();
                    });
                    return btn;
                })
            );
            sourcePills.push(swatches);
        }

        // 2. Archetype row (+ reaction sub-focus when style === "elemental")
        const styleDefs: readonly [RecommendStyle, MessageKey][] = [
            ["auto", "hangar.recStyleAuto"],
            ["elemental", "hangar.recStyleElemental"],
            ["physical", "hangar.recStylePhysical"],
            ["hybrid", "hangar.recStyleHybrid"],
        ];
        const stylePills: HTMLElement[] = styleDefs.map(([id, key]) =>
            this.makePill(t(key), this.style === id, () => {
                this.style = id;
                this.render();
            })
        );

        const filterRows: HTMLElement[] = [
            el("div", "hg-rec-row", {}, [
                el("span", "hg-rec-lbl ol-thin", {}, [t("hangar.recSource")]),
                el("div", "hg-rec-pills", {}, sourcePills),
            ]),
            el("div", "hg-rec-row", {}, [
                el("span", "hg-rec-lbl ol-thin", {}, [t("hangar.recStyle")]),
                el("div", "hg-rec-pills", {}, stylePills),
            ]),
        ];

        if (this.style === "elemental") {
            const focusDefs: readonly [RecommendElementFocus, MessageKey][] = [
                ["any", "hangar.recElemAny"],
                ["amp", "hangar.recElemAmp"],
                ["quicken", "hangar.recElemQuicken"],
                ["bloom", "hangar.recElemBloom"],
                ["crowd", "hangar.recElemCrowd"],
            ];
            filterRows.push(
                el("div", "hg-rec-row is-sub", {}, [
                    el("span", "hg-rec-lbl ol-thin", {}, [t("hangar.recElemFocus")]),
                    el(
                        "div",
                        "hg-rec-pills",
                        {},
                        focusDefs.map(([id, key]) =>
                            this.makePill(t(key), this.elementFocus === id, () => {
                                this.elementFocus = id;
                                this.render();
                            })
                        )
                    ),
                ])
            );
        }

        // 3. Firepower budget row + custom slider + stagger toggle
        const canOverload = bounds.maxOverloadLimit > bounds.baseCap;
        const budgetPills: HTMLElement[] = [
            this.makePill(t("hangar.recBudgetSafe"), this.budgetMode === "safe", () => {
                this.budgetMode = "safe";
                this.render();
            }),
        ];
        if (canOverload) {
            budgetPills.push(
                this.makePill(
                    t("hangar.recBudgetOverload", { max: bounds.maxOverloadLimit }),
                    this.budgetMode === "overload",
                    () => {
                        this.budgetMode = "overload";
                        this.render();
                    }
                )
            );
        }
        budgetPills.push(
            this.makePill(t("hangar.recBudgetCustom"), this.budgetMode === "custom", () => {
                this.budgetMode = "custom";
                this.render();
            })
        );

        if (this.budgetMode === "custom") {
            const maxSlider = Math.max(1, bounds.maxOverloadLimit);
            const slider = el("input", "hg-delay-slider hg-rec-fp-slider", {
                type: "range",
                min: "1",
                max: String(maxSlider),
                step: "1",
                value: String(this.customFp),
                "aria-label": t("hangar.recBudget"),
            });
            const num = el("input", "hg-num-input hg-rec-fp-num", {
                type: "number",
                min: "1",
                max: String(maxSlider),
                step: "1",
                value: String(this.customFp),
                "aria-label": t("hangar.recBudget"),
            });
            slider.addEventListener("input", () => {
                const v = Math.max(1, Math.min(maxSlider, Math.round(Number(slider.value) || 1)));
                this.customFp = v;
                num.value = String(v);
                this.renderResults(ctx);
            });
            num.addEventListener("change", () => {
                const v = Math.max(1, Math.min(maxSlider, Math.round(Number(num.value) || bounds.baseCap)));
                this.customFp = v;
                num.value = String(v);
                slider.value = String(v);
                this.renderResults(ctx);
            });
            budgetPills.push(el("div", "hg-rec-custom-wrap", {}, [slider, num]));
        }

        // 4. Posture row + Stagger toggle
        const postureDefs: readonly [RecommendPosture, MessageKey][] = [
            ["focus", "hangar.recPostureFocus"],
            ["allAround", "hangar.recPostureAll"],
            ["skirmish", "hangar.recPostureSkirmish"],
        ];
        const posturePills: HTMLElement[] = postureDefs.map(([id, key]) =>
            this.makePill(t(key), this.posture === id, () => {
                this.posture = id;
                this.render();
            })
        );
        const staggerBtn = this.makePill(
            `${this.staggerDelay ? "✓ " : ""}${t("hangar.recStagger")}`,
            this.staggerDelay,
            () => {
                this.staggerDelay = !this.staggerDelay;
                this.render();
            }
        );
        toggleClass(staggerBtn, "hg-rec-stagger", true);
        posturePills.push(staggerBtn);

        filterRows.push(
            el("div", "hg-rec-row", {}, [
                el("span", "hg-rec-lbl ol-thin", {}, [t("hangar.recBudget")]),
                el("div", "hg-rec-pills", {}, budgetPills),
            ]),
            el("div", "hg-rec-row", {}, [
                el("span", "hg-rec-lbl ol-thin", {}, [t("hangar.recPosture")]),
                el("div", "hg-rec-pills", {}, posturePills),
            ])
        );

        this.filtersEl.replaceChildren(...filterRows);
        this.renderResults(ctx);
    }

    private renderResults(ctx: RecommenderContext): void {
        const builds = recommendLoadouts({
            core: ctx.core,
            level: ctx.ownedMode ? ctx.level : DEFAULT_TANK_LEVEL,
            storyPoints: ctx.storyPoints,
            currentTalents: ctx.currentTalents,
            source: this.source,
            ownedBarrels: ctx.ownedBarrels,
            blueprintRarity: this.blueprintRarity,
            style: this.style,
            elementFocus: this.elementFocus,
            budgetMode: this.budgetMode,
            customFp: this.customFp,
            posture: this.posture,
            staggerDelay: this.staggerDelay,
        });

        if (builds.length === 0) {
            this.resultsEl.replaceChildren(
                el("div", "hg-rec-empty ol-thin", {}, [t("hangar.recEmpty")])
            );
            return;
        }

        const zh = getCatalogLocale() === "zh";
        const cards = builds.map((b, idx) => {
            const preview = this.getPreviewCanvas(idx);
            preview.draw(
                loadoutToPreviewBuild({ core: b.core, weapons: b.weapons }, -7400 - idx),
                this.palette,
                64,
                ctx.dpr,
                0.38,
                0,
                0.5,
                true,
                64,
                ColorId.Tank
            );

            const badges: HTMLElement[] = [];
            for (const rx of b.reactions.slice(0, 4)) {
                badges.push(createReactionChip(rx));
            }
            if (b.wireInfusedCount > 0) {
                badges.push(
                    el("span", "hg-rec-tag is-wire ol-thin", {}, [
                        t("hangar.recWireBadge", { count: b.wireInfusedCount }),
                    ])
                );
            }
            if (b.model) {
                badges.push(
                    el(
                        "span",
                        "hg-rec-tag is-model ol-thin",
                        { title: localizeText(b.model.description) },
                        [`${localizeText(b.model.name)} (${localizeText(b.model.description)})`]
                    )
                );
            }

            // Summarize weapon counts grouped by (kind, rarity)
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
                    el(
                        "span",
                        "hg-rec-witem ol-thin",
                        { style: `color:${rarityTextColor(item.rarity)}` },
                        [label]
                    )
                );
            }

            const statRow: HTMLElement[] = [
                el("span", "hg-rec-dps ol-thin", {}, [
                    t("hangar.recEstDps", { dps: formatGroupedInt(b.effectiveDps) }),
                ]),
                el("span", "hg-rec-fp ol-thin", {}, [
                    t("hangar.recFpStat", { used: b.usedFp, cap: b.fpCap }),
                ]),
            ];
            if (b.lockedHealthPct > 0) {
                statRow.push(
                    el("span", "hg-rec-lock ol-thin", {}, [
                        t("hangar.recLockBadge", { pct: b.lockedHealthPct }),
                    ])
                );
            }

            const applyWeaponsBtn = el(
                "button",
                "ab ab-blue hg-btn-sm hg-rec-apply",
                { type: "button" },
                [t("hangar.recApplyWeapons")]
            );
            noFocus(applyWeaponsBtn);
            applyWeaponsBtn.addEventListener("click", () => {
                this.callbacks.onApply(b, this.source, false);
            });

            const talentLocked = Boolean(ctx.ownedMode && ctx.talentLockedReason);
            const applyBothBtn = el(
                "button",
                "ab ab-green hg-btn-sm hg-rec-apply",
                {
                    type: "button",
                    disabled: talentLocked,
                    ...(talentLocked && ctx.talentLockedReason ? { title: ctx.talentLockedReason } : {}),
                },
                [t("hangar.recApplyBoth")]
            );
            noFocus(applyBothBtn);
            if (!talentLocked) {
                applyBothBtn.addEventListener("click", () => {
                    this.callbacks.onApply(b, this.source, true);
                });
            }

            const cardNodes: HTMLElement[] = [
                el("div", "hg-rec-item-top", {}, [
                    preview.el,
                    el("div", "hg-rec-item-meta", {}, [
                        el("span", `hg-rec-role is-${b.roleKey} ol-thin`, {}, [t(ROLE_LABELS[b.roleKey])]),
                        el("div", "hg-rec-stats", {}, statRow),
                    ]),
                ]),
            ];
            if (badges.length > 0) {
                cardNodes.push(el("div", "hg-rec-badges", {}, badges));
            }
            cardNodes.push(el("div", "hg-rec-wlist", {}, weaponItems));
            if (b.needsTalentForFp) {
                cardNodes.push(el("div", "hg-rec-warn ol-thin", {}, [t("hangar.recNeedsTalent")]));
            }
            cardNodes.push(el("div", "hg-rec-actions", {}, [applyWeaponsBtn, applyBothBtn]));

            return el("article", "hg-rec-item", { "data-rec-index": String(idx) }, cardNodes);
        });

        this.resultsEl.replaceChildren(...cards);
    }
}
