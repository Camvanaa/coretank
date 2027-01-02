import type {
    CaseHistoryEntry,
    CaseOpenResultItem,
    CoreId,
    WarpBannerId,
    WarpHistoryEntry,
    WarpPullCount,
    WarpPullResultItem,
    WeaponCaseId,
    WeaponId,
    WeaponInstance,
} from "../../../../shared/src";
import type { TankCanvas } from "../arena/tankCanvas";
import type { Overlay } from "../overlay";
import { buildCaseBannerSvg, buildCaseRailIconSvg, buildSpotlightCrestSvg, buildWarpBannerSvg, paintWarpTunnelCeremony } from "./warpArt";
import { buildWearGauge, createArmoryController, runCaseCeremony, tierLabelKey } from "./casePanel";
import type { OpenWarpOptions, WarpHostDeps, WarpLazyController } from "./warpDeps";

type BannerSelection = WarpBannerId | WeaponCaseId;
const DISPLAY_CORE_BANNERS: readonly WarpBannerId[] = ["condor", "mauler", "standard"];
const DISPLAY_CASE_IDS: readonly WeaponCaseId[] = ["primal_arsenal_1"];
const DISPLAY_ALL_BANNERS: readonly BannerSelection[] = [...DISPLAY_CORE_BANNERS, ...DISPLAY_CASE_IDS];
const isCaseBanner = (b: BannerSelection): b is WeaponCaseId => b === "primal_arsenal_1";

const ROMAN = ["0", "Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ", "Ⅵ"] as const;
const SOFT_PITY_START = 74;
const TUNNEL_DURATION_MS = 1800;

type WarpMainView = "warp" | "armory" | "details" | "history";

let activeInstance: {
    overlay: Overlay;
    setBanner: (b: BannerSelection) => void;
    refreshLocale: () => void;
} | null = null;

function isReducedMotion(): boolean {
    if (typeof document !== "undefined" && document.documentElement.dataset.motion === "off") return true;
    return (
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
}

function createArmedTankPreview(deps: WarpHostDeps, coreId: CoreId, size: number): TankCanvas {
    const core = deps.CORE_BY_ID[coreId];
    const { sprites, palette } = deps.getUiRenderContext();
    const tc = new deps.TankCanvas(sprites);
    tc.el.className = "cw-tank-preview";
    tc.el.style.width = `${size}px`;
    tc.el.style.height = `${size}px`;
    const idx = deps.CORES.findIndex((c) => c.id === coreId);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    tc.draw(
        {
            buildId: -8200 - Math.max(0, idx),
            core: coreId,
            weapons: core.template.weapons,
        },
        palette,
        size,
        dpr,
        0.24 * (size / 64),
        -0.28,
        0.5,
        true,
        size,
        deps.tankColorId,
    );
    return tc;
}

let suppressWarpUserClose = false;

export const warpLazyController: WarpLazyController = {
    isOpen(): boolean {
        return activeInstance !== null;
    },

    close(): void {
        if (!activeInstance) return;
        const prev = suppressWarpUserClose;
        suppressWarpUserClose = true;
        try {
            activeInstance.overlay.close();
        } finally {
            suppressWarpUserClose = prev;
        }
    },

    refreshLocale(): void {
        activeInstance?.refreshLocale();
    },

    open(deps: WarpHostDeps, options: OpenWarpOptions = {}): void {
        const initialBanner: BannerSelection = options.banner ?? "condor";
        if (activeInstance) {
            activeInstance.setBanner(initialBanner);
            return;
        }

        const {
            CASE_GOLD_HARD_PITY,
            CASE_OPEN_VOUCHER_COST,
            CORE_BY_ID,
            CORE_TEMPER_BY_ID,
            STANDARD_5_CORES,
            WARP_4_HARD_PITY,
            WARP_5_HARD_PITY,
            WARP_BANNER_BY_ID,
            WARP_STANDARD_ALLOY_COST,
            WARP_STANDARD_SELECTOR_THRESHOLD,
            WARP_VOUCHERS_PER_ESSENCE,
            WEAPON_BY_ID,
            WEAPON_CASE_BY_ID,
            WEAR_TIERS,
            WEIGHT_CLASS_LABELS,
            clampCoreTemper,
            createInitialWarpState,
            formatSkillDescription,
            formatWearFloat,
            wearStatMultipliers,
            wearTierOf,
            getAccount,
            errorText,
            refreshAccount,
            requestCaseHistory,
            requestWarpHistory,
            submit,
            formatBarrelName,
            getCatalogLocale,
            localizeText,
            t,
            el,
            setShown,
            setText,
            toggleClass,
            ICONS,
            SILHOUETTES,
            createBarrelCell,
            createCoreEmblemCanvas,
            weaponText,
            renderKeywordNodes,
            formatGroupedInt,
            button,
            icon,
            openOverlay,
            releaseCanvasBacking,
        } = deps;

        const sizedEmblem = (coreId: CoreId, px: number): HTMLCanvasElement => {
            const tc = createCoreEmblemCanvas(coreId, px);
            tc.el.style.width = `${px}px`;
            tc.el.style.height = `${px}px`;
            return tc.el;
        };

        const onOpenHangar = options.onOpenHangar;
        let currentBanner: BannerSelection = initialBanner;
        let activeView: WarpMainView = "warp";
        let historyFilter: "limited" | "standard" | "case" = isCaseBanner(initialBanner)
            ? "case"
            : initialBanner === "standard"
              ? "standard"
              : "limited";
        let busy = false;
        let tunnelRafId = 0;
        let errorTimer = 0;
        let lastPosterKey = "";

        type CeremonyState =
            | { readonly phase: "idle" }
            | {
                  readonly phase: "tunnel";
                  readonly startMs: number;
                  readonly maxStars: 3 | 4 | 5;
                  readonly items: readonly WarpPullResultItem[];
              }
            | {
                  readonly phase: "spotlight";
                  readonly index: number;
                  readonly items: readonly WarpPullResultItem[];
              }
            | {
                  readonly phase: "summary";
                  readonly items: readonly WarpPullResultItem[];
              }
            | {
                  readonly phase: "case";
                  readonly cancel: () => void;
              };

        let ceremony: CeremonyState = { phase: "idle" };
        let modalOpenKind: "none" | "exchange" | "selector" | "coreInspect" | "weaponInspect" | "confirm" = "none";

        const root = el("section", "warp-overlay", {
            id: "warp-overlay",
            role: "dialog",
            "aria-modal": "true",
            "aria-label": t("warp.eyebrow"),
            "data-banner": currentBanner,
        });

        // 1. Header Bar (Fixed L-tier header: Title + Primary Tabs + Wallet + Brick-Red .ax Close)
        const winTitleEl = el("h2", "cw-win-title ol", {}, [t("warp.eyebrow")]);

        const tabWarpBtn = button("cw-nav-tab is-active", () => switchMainView("warp"), [
            el("span", "ol-thin", {}, [t("warp.entry")]),
        ]);
        tabWarpBtn.setAttribute("role", "tab");
        tabWarpBtn.setAttribute("aria-selected", "true");

        const tabArmoryBtn = button("cw-nav-tab", () => switchMainView("armory"), [
            el("span", "ol-thin", {}, [t("case.tabArmory")]),
        ]);
        tabArmoryBtn.setAttribute("role", "tab");
        tabArmoryBtn.setAttribute("aria-selected", "false");

        const tabDetailsBtn = button("cw-nav-tab", () => switchMainView("details"), [
            el("span", "ol-thin", {}, [t("warp.detailsBtn")]),
        ]);
        tabDetailsBtn.setAttribute("role", "tab");
        tabDetailsBtn.setAttribute("aria-selected", "false");

        const tabHistoryBtn = button("cw-nav-tab", () => switchMainView("history"), [
            el("span", "ol-thin", {}, [t("warp.historyBtn")]),
        ]);
        tabHistoryBtn.setAttribute("role", "tab");
        tabHistoryBtn.setAttribute("aria-selected", "false");

        const navTabs = el("div", "cw-nav-tabs", { role: "tablist" }, [
            tabWarpBtn,
            tabArmoryBtn,
            tabDetailsBtn,
            tabHistoryBtn,
        ]);

        const alloyText = el("span", "cw-wallet-val ol-thin");
        const essenceText = el("span", "cw-wallet-val ol-thin");
        const voucherText = el("span", "cw-wallet-val ol-thin");

        const alloyBox = el("div", "cw-wallet-item is-alloy", {}, [
            icon(ICONS.alloy, "cw-cur-ico"),
            alloyText,
        ]);
        const essenceBox = el("div", "cw-wallet-item is-essence", {}, [
            icon(ICONS.essence, "cw-cur-ico"),
            essenceText,
        ]);
        const exchangePlus = button("cw-plus-btn ol-thin", () => showExchangeModal(), ["+"]);
        exchangePlus.title = t("warp.exchangeBtn");
        exchangePlus.setAttribute("aria-label", t("warp.exchangeBtn"));

        const voucherBox = el("div", "cw-wallet-item is-voucher", {}, [
            icon(ICONS.voucher, "cw-cur-ico"),
            voucherText,
            exchangePlus,
        ]);
        const walletGroup = el("div", "cw-wallet-group", {}, [alloyBox, essenceBox, voucherBox]);

        const closeBtn = button("ax cw-close", () => activeInstance?.overlay.close(), [
            icon(SILHOUETTES.close, "hm-sil"),
        ]);
        closeBtn.setAttribute("aria-label", t("warp.done"));

        const headBar = el("header", "cw-head", {}, [
            el("div", "cw-head-nav", {}, [winTitleEl, navTabs]),
            walletGroup,
            closeBtn,
        ]);

        // 2. Left HSR Banner Ticket Rail (Core Smelting + CS Weapon Cases unified)
        const railListEl = el("div", "cw-rail-list", { role: "tablist" });
        const railBtns = new Map<BannerSelection, { btn: HTMLButtonElement; tag: HTMLElement; title: HTMLElement }>();
        const coreGroupLbl = el("div", "cw-rail-group ol-thin", {}, [t("case.railGroupCore")]);
        railListEl.append(coreGroupLbl);
        for (const bId of DISPLAY_CORE_BANNERS) {
            const bDef = WARP_BANNER_BY_ID[bId];
            const emblemId: CoreId = bDef.featured5 ?? "behemoth";
            const tag = el("span", `cw-rail-tag ${bDef.kind === "limited" ? "is-lim" : "is-std"} ol-thin`);
            const title = el("span", "cw-rail-title ol-thin");
            const btn = button(`cw-rail-card is-${bId}`, () => setBanner(bId), [
                el("div", "cw-rail-emblem", {}, [sizedEmblem(emblemId, 34)]),
                el("div", "cw-rail-meta", {}, [tag, title]),
            ]);
            btn.setAttribute("role", "tab");
            btn.dataset.warpTab = bId;
            railBtns.set(bId, { btn, tag, title });
            railListEl.append(btn);
        }

        const caseGroupLbl = el("div", "cw-rail-group is-case ol-thin", {}, [t("case.railGroupCase")]);
        railListEl.append(caseGroupLbl);
        for (const cId of DISPLAY_CASE_IDS) {
            const tag = el("span", "cw-rail-tag is-case ol-thin");
            const title = el("span", "cw-rail-title ol-thin");
            const emb = el("div", "cw-rail-emblem is-case");
            emb.innerHTML = buildCaseRailIconSvg();
            const btn = button(`cw-rail-card is-case is-${cId}`, () => setBanner(cId), [
                emb,
                el("div", "cw-rail-meta", {}, [tag, title]),
            ]);
            btn.setAttribute("role", "tab");
            btn.dataset.warpTab = cId;
            railBtns.set(cId, { btn, tag, title });
            railListEl.append(btn);
        }

        const rateK1 = el("span", "cw-rate-k is-s5 ol-thin", {}, ["5★"]);
        const rateV1 = el("span", "cw-rate-v ol-thin", {}, ["0.6% · 90"]);
        const rateK2 = el("span", "cw-rate-k is-s4 ol-thin", {}, ["4★"]);
        const rateV2 = el("span", "cw-rate-v ol-thin", {}, ["5.1% · 10"]);
        const rateSummaryBox = el("div", "cw-rate-summary", {}, [
            el("div", "cw-rate-row", {}, [rateK1, rateV1]),
            el("div", "cw-rate-row", {}, [rateK2, rateV2]),
        ]);

        const railCol = el("aside", "cw-rail", {}, [
            railListEl,
            el("div", "cw-rail-foot", {}, [rateSummaryBox]),
        ]);

        // 3. Right HSR Poster Stage + Flush Zero-Shift Action Bar
        const artSvgLayer = el("div", "cw-art-layer", { "aria-hidden": "true" });
        const placardHost = el("div", "cw-placard-host ct-scroll");
        const posterInner = el("div", "cw-poster-inner", {}, [artSvgLayer, placardHost]);
        const posterStage = el("div", "cw-poster-stage", {}, [posterInner]);

        // Bottom Action Bar: 2 Fixed-Height Pity Rows + 2 Fixed-Width Pull CTAs
        const pityBarFill = el("i", "cw-pity-fill");
        const pityBar = el("div", "cw-pity-bar", {}, [pityBarFill]);
        const pityCountEl = el("span", "cw-pity-count ol-thin");
        const pityTopRow = el("div", "cw-pity-top", {}, [pityBar, pityCountEl]);

        const pitySubText = el("span", "cw-pity-sub-txt ol-thin");
        const pitySubBtn = button("cw-pity-sub", () => {
            if (currentBanner === "standard") showSelectorModal();
        }, [pitySubText]);

        const pull1Label = el("span", "cw-pull-title ol-thin");
        const pull1CostIco = el("span", "cw-pull-ico");
        const pull1CostVal = el("span", "cw-pull-val ol-thin");
        const pull1Btn = button("ab ab-blue cw-pull-btn is-one", () => void executePull(1), [
            pull1Label,
            el("span", "cw-pull-cost", {}, [pull1CostIco, pull1CostVal]),
        ]);
        pull1Btn.dataset.warpPull = "1";

        const pull10Label = el("span", "cw-pull-title ol-thin");
        const pull10CostIco = el("span", "cw-pull-ico");
        const pull10CostVal = el("span", "cw-pull-val ol-thin");
        const pull10Btn = button("ab ab-green cw-pull-btn is-ten", () => void executePull(10), [
            pull10Label,
            el("span", "cw-pull-cost", {}, [pull10CostIco, pull10CostVal]),
        ]);
        pull10Btn.dataset.warpPull = "10";

        const actionBar = el("div", "cw-action-bar", {}, [
            el("div", "cw-pity-console", {}, [pityTopRow, pitySubBtn]),
            el("div", "cw-pull-group", {}, [pull1Btn, pull10Btn]),
        ]);

        const stageCol = el("div", "cw-stage-col", {}, [posterStage, actionBar]);
        const warpViewEl = el("div", "cw-body", {}, [railCol, stageCol]);
        const armoryViewEl = el("div", "cw-page ct-scroll", { hidden: true });
        const detailsViewEl = el("div", "cw-page ct-scroll", { hidden: true });
        const historyViewEl = el("div", "cw-page ct-scroll", { hidden: true });

        // Floating toast error (absolute, never pushes layout)
        const errorBanner = el("div", "cw-error ol-thin", { role: "alert", hidden: true });

        // Multi-stage Pull Ceremony Overlay inside .cw-content
        const tunnelCanvas = el("canvas", "cw-tunnel-canvas", { "aria-hidden": "true" }) as HTMLCanvasElement;
        const tunnelCtx = tunnelCanvas.getContext("2d")!;
        const ceremonyUiHost = el("div", "cw-ceremony-ui");
        const ceremonyHost = el("div", "cw-ceremony", { hidden: true }, [tunnelCanvas, ceremonyUiHost]);

        // Centered S-tier Sub-Modal Layer
        const modalHost = el("div", "cw-modal-backdrop", { hidden: true });
        modalHost.addEventListener("click", (e) => {
            if (e.target === modalHost) closeSubModal();
        });

        const contentArea = el("div", "cw-content", {}, [
            warpViewEl,
            armoryViewEl,
            detailsViewEl,
            historyViewEl,
            ceremonyHost,
            errorBanner,
        ]);

        // Fixed L-tier Window Shell (43-ui-style §9.3: 64 x 50 --ct-u)
        const shell = el("div", "ct-window ct-win-l cw-shell", {}, [headBar, contentArea, modalHost]);
        root.append(shell);
        root.addEventListener("click", (e) => {
            if (e.target === root && ceremony.phase === "idle" && modalOpenKind === "none") {
                warpLazyController.close();
            }
        });

        const showError = (msg: string) => {
            window.clearTimeout(errorTimer);
            setText(errorBanner, msg);
            setShown(errorBanner, Boolean(msg));
            if (msg) {
                errorTimer = window.setTimeout(() => setShown(errorBanner, false), 3600);
            }
        };

        const closeSubModal = () => {
            modalOpenKind = "none";
            modalHost.replaceChildren();
            setShown(modalHost, false);
        };

        const openSubModal = (
            kind: typeof modalOpenKind,
            titleText: string,
            bodyNodes: HTMLElement[],
            footNodes: HTMLElement[] = [],
        ) => {
            modalOpenKind = kind;
            const subClose = button("ax", closeSubModal, [icon(SILHOUETTES.close, "hm-sil")]);
            subClose.setAttribute("aria-label", t("warp.done"));
            const dialog = el("div", "cw-modal", { role: "dialog", "aria-modal": "true" }, [
                el("header", "cw-modal-head", {}, [
                    el("h3", "cw-modal-title ol", {}, [titleText]),
                    subClose,
                ]),
                el("div", "cw-modal-body ct-scroll", {}, bodyNodes),
                ...(footNodes.length ? [el("footer", "cw-modal-foot", {}, footNodes)] : []),
            ]);
            modalHost.replaceChildren(dialog);
            setShown(modalHost, true);
        };

        const startCaseCeremony = (caseId: WeaponCaseId, items: readonly CaseOpenResultItem[], isTradeUp = false) => {
            if (!items.length) return;
            stopTunnelLoop();
            setShown(ceremonyHost, true);
            const cancel = runCaseCeremony(deps, tunnelCanvas, ceremonyUiHost, caseId, items, isTradeUp, {
                isReducedMotion,
                onCloseToHangar: onOpenHangar
                    ? () => {
                          warpLazyController.close();
                          onOpenHangar(undefined, "core");
                      }
                    : undefined,
                onDone: () => {
                    finishCeremony();
                    if (activeView === "armory") armoryCtrl.render(armoryViewEl);
                },
            });
            ceremony = { phase: "case", cancel };
        };

        const showCaseWeaponInspectModal = (weaponId: WeaponId, inst?: WeaponInstance) => {
            const wDef = WEAPON_BY_ID[weaponId];
            const cell = createBarrelCell({
                kind: weaponId,
                rarity: 7,
                count: 1,
                named: false,
                extraClass: "cc-modal-cell",
                ...(inst ? { wear: inst.wear, statTrak: inst.statTrak } : { wear: 0.03 }),
            });
            const body: HTMLElement[] = [
                el("div", "cc-winsp-top", {}, [
                    cell,
                    el("div", "cc-winsp-meta", {}, [
                        el("div", "cw-inspect-badges", {}, [
                            el("span", "cw-badge is-gold ol-thin", {}, [t("case.badgeSuper")]),
                            el("span", "cw-badge ol-thin", {}, [`${wDef.rarities[7].fp} FP`]),
                            ...(inst?.statTrak
                                ? [el("span", "cc-spot-st ol-thin", {}, [t("case.statTrakKills", { count: inst.kills })])]
                                : []),
                        ]),
                        el("p", "cw-inspect-desc", {}, renderKeywordNodes(weaponText(wDef, 7), { interactive: true })),
                    ]),
                ]),
            ];
            if (inst) {
                body.push(buildWearGauge(deps, inst.wear, false));
            } else {
                const tierRows = WEAR_TIERS.map((tier) => {
                    const lo = wearStatMultipliers(tier.max - 0.0001);
                    const hi = wearStatMultipliers(tier.min + 0.0001);
                    return el("div", "cc-wtable-row", {}, [
                        el("span", "ol-thin", { style: `color:${tier.color}` }, [localizeText(tier.name)]),
                        el("span", "cc-wtable-num", {}, [`${tier.min.toFixed(2)} – ${tier.max.toFixed(2)}`]),
                        el("span", "cc-wtable-num ol-thin", {}, [`×${lo.dpsMul.toFixed(2)} – ×${hi.dpsMul.toFixed(2)}`]),
                    ]);
                });
                body.push(el("div", "cc-wtable", {}, tierRows));
            }
            const actions: HTMLElement[] = [];
            if (inst && onOpenHangar) {
                actions.push(
                    button("ab ab-blue cw-modal-act", () => {
                        warpLazyController.close();
                        onOpenHangar(undefined, "core");
                    }, [t("case.goHangar")]),
                );
            }
            openSubModal("weaponInspect", localizeText(wDef.name), body, actions);
        };

        const armoryCtrl = createArmoryController(deps, "primal_arsenal_1", {
            onBusyChange: (b) => {
                busy = b;
            },
            onAccountUpdated: () => renderHud(),
            onError: (msg) => showError(msg),
            onTradeUpResult: (item) => startCaseCeremony("primal_arsenal_1", [item], true),
            onOpenConfirm: (title, body, onConfirm) => {
                const cancelBtn = button("ab ab-gray cw-modal-act", closeSubModal, [t("warp.cancel")]);
                const okBtn = button("ab ab-red cw-modal-act", async () => {
                    closeSubModal();
                    await onConfirm();
                }, [t("case.dismantle")]);
                openSubModal("confirm", title, [el("p", "cw-rule-line", {}, [body])], [cancelBtn, okBtn]);
            },
            onInspectInstance: (inst) => showCaseWeaponInspectModal(inst.kind, inst),
        });

        const switchMainView = (next: WarpMainView) => {
            if (ceremony.phase !== "idle") return;
            activeView = next;
            toggleClass(tabWarpBtn, "is-active", next === "warp");
            toggleClass(tabArmoryBtn, "is-active", next === "armory");
            toggleClass(tabDetailsBtn, "is-active", next === "details");
            toggleClass(tabHistoryBtn, "is-active", next === "history");
            tabWarpBtn.setAttribute("aria-selected", String(next === "warp"));
            tabArmoryBtn.setAttribute("aria-selected", String(next === "armory"));
            tabDetailsBtn.setAttribute("aria-selected", String(next === "details"));
            tabHistoryBtn.setAttribute("aria-selected", String(next === "history"));
            setShown(warpViewEl, next === "warp");
            setShown(armoryViewEl, next === "armory");
            setShown(detailsViewEl, next === "details");
            setShown(historyViewEl, next === "history");
            if (next === "armory") armoryCtrl.render(armoryViewEl);
            if (next === "details") renderDetailsPage();
            if (next === "history") {
                historyFilter = isCaseBanner(currentBanner)
                    ? "case"
                    : currentBanner === "standard"
                      ? "standard"
                      : "limited";
                void renderHistoryPage();
            }
        };

        const showCoreInspectModal = (coreId: CoreId) => {
            const acct = getAccount();
            const core = CORE_BY_ID[coreId];
            const loc = getCatalogLocale();
            const nodes = CORE_TEMPER_BY_ID[coreId];
            const ownedUnit = acct?.cores.find((u) => u.core === coreId);
            const lit = clampCoreTemper(ownedUnit?.temper ?? 0);

            const temperRows = nodes.map((n) => {
                const isLit = n.tier <= lit;
                return el("div", `cw-inspect-temper${isLit ? " is-lit" : ""}`, {}, [
                    el("span", "cw-inspect-roman ol-thin", {}, [ROMAN[n.tier]]),
                    el("div", "cw-inspect-ttext", {}, [
                        el("div", "cw-inspect-tname ol-thin", {}, [localizeText(n.name)]),
                        el("div", `cw-inspect-tdesc${isLit ? " ol-thin" : ""}`, {}, renderKeywordNodes(localizeText(n.description), { interactive: true })),
                    ]),
                ]);
            });

            const actions: HTMLElement[] = [];
            if (onOpenHangar && ownedUnit) {
                actions.push(
                    button(
                        "ab ab-blue cw-modal-act",
                        () => {
                            warpLazyController.close();
                            onOpenHangar(coreId, "temper");
                        },
                        [t("warp.openTemperBtn")],
                    ),
                );
            }

            const previewBox = el("div", "cw-inspect-tank-box", {}, [
                createArmedTankPreview(deps, coreId, 86).el,
            ]);

            openSubModal(
                "coreInspect",
                `${localizeText(core.name)} · ${core.tier}★`,
                [
                    el("div", "cw-inspect-top", {}, [
                        previewBox,
                        el("div", "cw-inspect-meta", {}, [
                            el("div", "cw-inspect-badges", {}, [
                                el("span", "cw-badge is-gold ol-thin", {}, ["★".repeat(core.tier)]),
                                el("span", "cw-badge ol-thin", {}, [localizeText(WEIGHT_CLASS_LABELS[core.weightClass])]),
                                el("span", "cw-badge ol-thin", {}, [`${core.fpCap} FP`]),
                            ]),
                            el("p", "cw-inspect-desc", {}, renderKeywordNodes(localizeText(core.description), { interactive: true })),
                        ]),
                    ]),
                    el("div", "cw-inspect-skills", {}, [
                        el("div", "cw-inspect-skill", {}, [
                            el("div", "cw-inspect-sname ol-thin", {}, [`F · ${localizeText(core.activeSkill.name)}`]),
                            el("p", "", {}, renderKeywordNodes(formatSkillDescription(core.activeSkill, loc, "F"), { interactive: true })),
                        ]),
                        el("div", "cw-inspect-skill", {}, [
                            el("div", "cw-inspect-sname is-passive ol-thin", {}, [localizeText(core.passiveSkill.name)]),
                            el("p", "", {}, renderKeywordNodes(formatSkillDescription(core.passiveSkill, loc, "F"), { interactive: true })),
                        ]),
                    ]),
                    el("div", "cw-inspect-subhead ol-thin", {}, [t("temper.title")]),
                    el("div", "cw-inspect-tempers", {}, temperRows),
                ],
                actions,
            );
        };

        const renderDetailsPage = () => {
            if (isCaseBanner(currentBanner)) {
                const cDef = WEAPON_CASE_BY_ID[currentBanner];
                const kpis = el("div", "cw-det-kpis is-case", {}, [
                    el("div", "cw-det-kpi is-s5", {}, [
                        el("span", "cw-det-kpi-k ol-thin", {}, [t("case.tierGold")]),
                        el("span", "cw-det-kpi-v ol-thin", {}, [t("case.rateGold")]),
                    ]),
                    el("div", "cw-det-kpi is-red", {}, [
                        el("span", "cw-det-kpi-k ol-thin", {}, [t("case.tierRed")]),
                        el("span", "cw-det-kpi-v ol-thin", {}, [t("case.rateRed")]),
                    ]),
                    el("div", "cw-det-kpi is-s4", {}, [
                        el("span", "cw-det-kpi-k ol-thin", {}, [t("case.tierPurple")]),
                        el("span", "cw-det-kpi-v ol-thin", {}, [t("case.ratePurple")]),
                    ]),
                ]);
                const wearHeader = el("div", "cc-wtable-row is-head ol-thin", {}, [
                    el("span", "", {}, [t("case.wearLabel")]),
                    el("span", "", {}, [t("case.wearRangeCol")]),
                    el("span", "", {}, [t("case.wearChanceCol")]),
                    el("span", "", {}, [t("case.wearDpsCol")]),
                ]);
                const wearRows = WEAR_TIERS.map((tier) => {
                    const lo = wearStatMultipliers(tier.max - 0.0001);
                    const hi = wearStatMultipliers(tier.min + 0.0001);
                    return el("div", "cc-wtable-row is-4col", {}, [
                        el("span", "ol-thin", { style: `color:${tier.color}` }, [localizeText(tier.name)]),
                        el("span", "cc-wtable-num", {}, [`${tier.min.toFixed(2)} – ${tier.max.toFixed(2)}`]),
                        el("span", "cc-wtable-num", {}, [`${Math.round(tier.weight * 100)}%`]),
                        el("span", "cc-wtable-num ol-thin", {}, [`×${lo.dpsMul.toFixed(2)} – ×${hi.dpsMul.toFixed(2)}`]),
                    ]);
                });
                const weaponCards = cDef.featuredWeapons.map((wId) => {
                    const w = WEAPON_BY_ID[wId];
                    return button("cc-det-wcard", () => showCaseWeaponInspectModal(wId), [
                        createBarrelCell({ kind: wId, rarity: 7, count: 1, named: false, wear: 0.03, extraClass: "cc-det-wcell" }),
                        el("span", "cw-mini-name ol-thin", {}, [localizeText(w.name)]),
                        el("span", "cc-det-wfp ol-thin", {}, [`${w.rarities[7].fp} FP`]),
                    ]);
                });
                detailsViewEl.replaceChildren(
                    kpis,
                    el("div", "cw-page-card", {}, [
                        el("h3", "cw-page-h ol", {}, [t("case.detailsRatesTitle")]),
                        el("p", "cw-rule-line", {}, [t("case.detailsRules")]),
                    ]),
                    el("div", "cw-page-card", {}, [
                        el("h3", "cw-page-h ol", {}, [t("case.detailsWearTitle")]),
                        el("div", "cc-wtable", {}, [wearHeader, ...wearRows]),
                    ]),
                    el("div", "cw-det-section", {}, [
                        el("div", "cw-det-sec-h ol-thin", {}, [t("case.lineupLabel")]),
                        el("div", "cc-det-wgrid", {}, weaponCards),
                    ]),
                );
                return;
            }

            const lines = t("warp.detailsBody")
                .split("\n")
                .map((line) => el("p", "cw-rule-line", {}, [line]));

            const summaryStrip = el("div", "cw-det-kpis", {}, [
                el("div", "cw-det-kpi is-s5", {}, [
                    el("span", "cw-det-kpi-k ol-thin", {}, ["5★"]),
                    el("span", "cw-det-kpi-v ol-thin", {}, ["0.6% · 74 / 90"]),
                ]),
                el("div", "cw-det-kpi is-s4", {}, [
                    el("span", "cw-det-kpi-k ol-thin", {}, ["4★"]),
                    el("span", "cw-det-kpi-v ol-thin", {}, ["5.1% · 10"]),
                ]),
                el("div", "cw-det-kpi is-s3", {}, [
                    el("span", "cw-det-kpi-k ol-thin", {}, ["3★"]),
                    el("span", "cw-det-kpi-v ol-thin", {}, ["M · 94.3%"]),
                ]),
            ]);

            const makeMiniCard = (cId: CoreId, isUp: boolean) => {
                const c = CORE_BY_ID[cId];
                return button(`cw-mini-core${isUp ? " is-up" : ""}`, () => showCoreInspectModal(cId), [
                    ...(isUp ? [el("span", "cw-mini-up ol-thin", {}, ["UP"])] : []),
                    el("div", "cw-mini-emblem", {}, [sizedEmblem(cId, 38)]),
                    el("span", "cw-mini-name ol-thin", {}, [localizeText(c.name)]),
                    el("span", `cw-mini-stars ${c.tier === 5 ? "is-five" : "is-four"} ol-thin`, {}, [`${c.tier}★`]),
                ]);
            };

            const sections: HTMLElement[] = [
                summaryStrip,
                el("div", "cw-page-card", {}, [
                    el("h3", "cw-page-h ol", {}, [t("warp.detailsTitle")]),
                    ...lines,
                ]),
            ];
            if (currentBanner !== "standard") {
                const bDef = WARP_BANNER_BY_ID[currentBanner];
                const upIds: CoreId[] = [bDef.featured5!, ...bDef.featured4];
                sections.push(
                    el("div", "cw-det-section", {}, [
                        el("div", "cw-det-sec-h ol-thin", {}, [
                            `${localizeText(bDef.name)} · ${t("warp.tagLimited")}`,
                        ]),
                        el("div", "cw-mini-grid is-cols4", {}, upIds.map((id) => makeMiniCard(id, true))),
                    ]),
                );
            }
            sections.push(
                el("div", "cw-det-section", {}, [
                    el("div", "cw-det-sec-h ol-thin", {}, [t("warp.stdPoolLabel")]),
                    el(
                        "div",
                        "cw-mini-grid is-cols5",
                        {},
                        STANDARD_5_CORES.map((c) => makeMiniCard(c.id, false)),
                    ),
                ]),
            );
            detailsViewEl.replaceChildren(...sections);
        };

        const renderHistoryPage = async () => {
            const wState = getAccount()?.warp ?? createInitialWarpState();
            const isCaseHist = historyFilter === "case";
            const isStd = historyFilter === "standard";
            const total = isCaseHist ? (wState.caseTotal ?? 0) : isStd ? wState.stdTotal : wState.limTotal;
            const pity5 = isCaseHist ? (wState.casePity ?? 0) : isStd ? wState.stdPity5 : wState.limPity5;
            const pity4 = isStd ? wState.stdPity4 : wState.limPity4;

            const statNodes: HTMLElement[] = [
                el("span", "cw-hist-stat ol-thin", {}, [
                    isCaseHist
                        ? t("case.histTotal", { count: formatGroupedInt(total) })
                        : t("warp.histTotal", { count: formatGroupedInt(total) }),
                ]),
                el("span", "cw-hist-stat is-s5 ol-thin", {}, [
                    isCaseHist
                        ? t("case.pityInfo", { cur: pity5, max: CASE_GOLD_HARD_PITY })
                        : t("warp.histPity5", { cur: pity5, max: WARP_5_HARD_PITY }),
                ]),
                el(
                    "span",
                    `cw-hist-stat ${isCaseHist ? (wState.caseGuaranteed ? "is-s5" : "is-s3") : "is-s4"} ol-thin`,
                    {},
                    [
                        isCaseHist
                            ? t(wState.caseGuaranteed ? "case.histGuaranteed" : "case.histRate75")
                            : t("warp.histPity4", { cur: pity4, max: WARP_4_HARD_PITY }),
                    ],
                ),
            ];

            const filterBar = el("div", "cw-hist-top", {}, [
                el("div", "cw-hist-filters is-3", { role: "tablist" }, [
                    button(
                        `cw-nav-tab${historyFilter === "limited" ? " is-active" : ""}`,
                        () => {
                            historyFilter = "limited";
                            void renderHistoryPage();
                        },
                        [el("span", "ol-thin", {}, [t("warp.tagLimited")])],
                    ),
                    button(
                        `cw-nav-tab${historyFilter === "standard" ? " is-active" : ""}`,
                        () => {
                            historyFilter = "standard";
                            void renderHistoryPage();
                        },
                        [el("span", "ol-thin", {}, [t("warp.tagStandard")])],
                    ),
                    button(
                        `cw-nav-tab${historyFilter === "case" ? " is-active" : ""}`,
                        () => {
                            historyFilter = "case";
                            void renderHistoryPage();
                        },
                        [el("span", "ol-thin", {}, [t("case.tagCase")])],
                    ),
                ]),
                el("div", "cw-hist-stats", {}, statNodes),
            ]);

            const bodyBox = el("div", "cw-hist-list", {}, [
                el("div", "cw-empty ol-thin", {}, ["…"]),
            ]);
            historyViewEl.replaceChildren(filterBar, bodyBox);

            try {
                const targetFilter = historyFilter;
                if (targetFilter === "case") {
                    const rows: CaseHistoryEntry[] = await requestCaseHistory(undefined, 60);
                    if (activeView !== "history" || historyFilter !== "case") return;
                    if (!rows.length) {
                        bodyBox.replaceChildren(el("div", "cw-empty ol-thin", {}, [t("case.historyEmpty")]));
                        return;
                    }
                    bodyBox.replaceChildren(
                        ...rows.map((entry) => {
                            const wName = localizeText(WEAPON_BY_ID[entry.weapon].name);
                            const nameText = entry.qty > 1 ? `${wName} ×${entry.qty}` : wName;
                            const wearText =
                                entry.wear !== undefined
                                    ? `${localizeText(wearTierOf(entry.wear).shortName)} ${formatWearFloat(entry.wear).slice(0, 6)}${entry.statTrak ? " · ST" : ""}`
                                    : t(tierLabelKey(entry.tier, entry.isLimited));
                            const starTag = entry.tier === "gold" ? "★" : entry.tier === "red" ? "S" : entry.tier === "purple" ? "U" : "M";
                            const starCls = entry.tier === "gold" ? "is-s5" : entry.tier === "red" ? "is-red" : entry.tier === "purple" ? "is-s4" : "is-s3";
                            return el("div", `cw-hist-row ${starCls}`, {}, [
                                el("span", "cw-hist-stars ol-thin", {}, [starTag]),
                                el("span", "cw-hist-name ol-thin", {}, [nameText]),
                                el("span", "cw-hist-banner", entry.wear !== undefined ? { style: `color:${wearTierOf(entry.wear).color}` } : {}, [
                                    `${t(entry.source === "tradeup" ? "case.historyTradeUp" : "case.historyOpen")} · ${wearText}`,
                                ]),
                                el("span", "cw-hist-time", {}, [new Date(entry.time).toLocaleString()]),
                            ]);
                        }),
                    );
                    return;
                }
                const rows: WarpHistoryEntry[] = await requestWarpHistory(targetFilter, 60);
                if (activeView !== "history" || historyFilter !== targetFilter) return;
                if (!rows.length) {
                    bodyBox.replaceChildren(el("div", "cw-empty ol-thin", {}, [t("warp.historyEmpty")]));
                    return;
                }
                bodyBox.replaceChildren(
                    ...rows.map((entry) => {
                        const itemName =
                            entry.itemType === "core" && entry.core
                                ? localizeText(CORE_BY_ID[entry.core].name)
                                : entry.weapon && entry.rarity !== undefined
                                  ? formatBarrelName(entry.weapon, entry.rarity)
                                  : "—";
                        const dateStr = new Date(entry.time).toLocaleString();
                        return el("div", `cw-hist-row is-s${entry.stars}`, {}, [
                            el("span", "cw-hist-stars ol-thin", {}, [`${entry.stars}★`]),
                            el("span", "cw-hist-name ol-thin", {}, [itemName]),
                            el("span", "cw-hist-banner", {}, [
                                localizeText(WARP_BANNER_BY_ID[entry.banner]?.name ?? WARP_BANNER_BY_ID.standard.name),
                            ]),
                            el("span", "cw-hist-time", {}, [dateStr]),
                        ]);
                    }),
                );
            } catch (e) {
                if (activeView === "history") {
                    bodyBox.replaceChildren(el("div", "cw-empty ol-thin", {}, [errorText(e)]));
                }
            }
        };

        const showExchangeModal = () => {
            const haveEssence = getAccount()?.essence ?? 0;
            const maxVal = Math.max(1, haveEssence);
            let amount = haveEssence >= 1 ? 1 : 0;

            const spendValEl = el("span", "cw-ex-card-val is-essence ol-thin");
            const gainValEl = el("span", "cw-ex-card-val is-voucher ol-thin");

            const numInput = el("input", "cw-ex-num", {
                type: "number",
                inputmode: "numeric",
                min: "1",
                max: String(maxVal),
                value: String(Math.max(1, amount)),
                "aria-label": t("warp.exchangeSpend"),
            }) as HTMLInputElement;
            numInput.disabled = haveEssence < 1;

            const rangeInput = el("input", "cw-ex-slider", {
                type: "range",
                min: "1",
                max: String(maxVal),
                value: String(Math.max(1, amount)),
                "aria-label": t("warp.exchangeSpend"),
            }) as HTMLInputElement;
            rangeInput.disabled = haveEssence <= 1;

            const sliderFill = el("i", "cw-ex-slider-fill");
            const sliderWrap = el("div", "cw-ex-slider-wrap", {}, [
                el("div", "cw-ex-slider-track", {}, [sliderFill]),
                rangeInput,
            ]);

            const minusBtn = button("ab ab-gray cw-ex-step", () => applyAmount(amount - 1), ["−"]);
            const plusBtn = button("ab ab-gray cw-ex-step", () => applyAmount(amount + 1), ["+"]);
            const maxBtn = button("ab ab-blue cw-ex-max", () => applyAmount(haveEssence), [t("warp.exchangeMax")]);

            const presetVals = [1, 5, 10, 50];
            const presetBtns = presetVals.map((n) => {
                const btn = button("cw-ex-chip ol-thin", () => applyAmount(n), [`×${n}`]);
                btn.disabled = n > haveEssence;
                return { n, btn };
            });

            const cancelBtn = button("ab ab-gray cw-modal-act", closeSubModal, [t("warp.cancel")]);
            const confirmBtn = button(
                "ab ab-green cw-modal-act",
                async () => {
                    if (busy || amount < 1 || amount > (getAccount()?.essence ?? 0)) return;
                    busy = true;
                    confirmBtn.disabled = true;
                    try {
                        await submit("warp-exchange", { essence: amount });
                        closeSubModal();
                        renderHud();
                    } catch (e) {
                        showError(errorText(e));
                    } finally {
                        busy = false;
                    }
                },
                [""],
            );

            const syncUi = () => {
                const clamped = haveEssence < 1 ? 0 : Math.max(1, Math.min(haveEssence, amount));
                amount = clamped;
                const vouchers = clamped * WARP_VOUCHERS_PER_ESSENCE;
                setText(spendValEl, formatGroupedInt(clamped));
                setText(gainValEl, `+${formatGroupedInt(vouchers)}`);
                numInput.value = String(clamped);
                rangeInput.value = String(Math.max(1, clamped));
                const pct = maxVal > 1 ? ((Math.max(1, clamped) - 1) / (maxVal - 1)) * 100 : 100;
                sliderFill.style.width = `${pct.toFixed(1)}%`;
                minusBtn.disabled = haveEssence < 1 || clamped <= 1;
                plusBtn.disabled = haveEssence < 1 || clamped >= haveEssence;
                maxBtn.disabled = haveEssence < 1 || clamped >= haveEssence;
                confirmBtn.disabled = haveEssence < 1 || clamped < 1;
                setText(confirmBtn, t("warp.exchangeConfirm", { vouchers: formatGroupedInt(vouchers) }));
                for (const { n, btn } of presetBtns) {
                    toggleClass(btn, "is-active", clamped === n && n <= haveEssence);
                }
            };

            const applyAmount = (next: number) => {
                if (!Number.isFinite(next)) return;
                amount = Math.trunc(next);
                syncUi();
            };

            numInput.addEventListener("input", () => {
                const v = Math.trunc(Number(numInput.value));
                if (Number.isFinite(v) && v >= 1) {
                    amount = Math.min(haveEssence, v);
                    syncUi();
                }
            });
            numInput.addEventListener("blur", syncUi);
            rangeInput.addEventListener("input", () => applyAmount(Number(rangeInput.value)));

            syncUi();

            const eqCard = el("div", "cw-ex-equation", {}, [
                el("div", "cw-ex-side", {}, [
                    el("span", "cw-ex-side-lbl", {}, [t("warp.exchangeSpend")]),
                    el("div", "cw-ex-side-num", {}, [icon(ICONS.essence, "cw-cur-ico"), spendValEl]),
                    el("span", "cw-ex-side-sub", {}, [t("warp.exchangeOwned", { amount: formatGroupedInt(haveEssence) })]),
                ]),
                el("div", "cw-ex-arrow ol-thin", { "aria-hidden": "true" }, [
                    el("span", "cw-ex-ratio", {}, [`1 : ${WARP_VOUCHERS_PER_ESSENCE}`]),
                    el("span", "cw-ex-chev", {}, ["→"]),
                ]),
                el("div", "cw-ex-side is-gain", {}, [
                    el("span", "cw-ex-side-lbl", {}, [t("warp.exchangeGain")]),
                    el("div", "cw-ex-side-num", {}, [icon(ICONS.voucher, "cw-cur-ico"), gainValEl]),
                    el("span", "cw-ex-side-sub", {}, [
                        t("warp.exchangeOwned", { amount: formatGroupedInt(getAccount()?.warpVouchers ?? 0) }),
                    ]),
                ]),
            ]);

            const stepperRow = el("div", "cw-ex-controls", {}, [
                el("div", "cw-ex-stepper", {}, [minusBtn, numInput, plusBtn, maxBtn]),
                ...(haveEssence > 1 ? [sliderWrap] : []),
                el("div", "cw-ex-presets", {}, presetBtns.map((p) => p.btn)),
            ]);

            openSubModal(
                "exchange",
                t("warp.exchangeTitle"),
                [eqCard, stepperRow, el("p", "cw-ex-hint", {}, [t("warp.exchangeHint")])],
                [cancelBtn, confirmBtn],
            );
        };

        const showSelectorModal = () => {
            const acct = getAccount();
            const wState = acct?.warp ?? createInitialWarpState();
            const canClaim = !wState.stdSelectorUsed && wState.stdTotal >= WARP_STANDARD_SELECTOR_THRESHOLD;
            let picked: CoreId = STANDARD_5_CORES[0].id;
            const cards = new Map<CoreId, HTMLButtonElement>();

            const claimBtn = button(
                "ab ab-green cw-modal-act",
                async () => {
                    if (!canClaim || busy) return;
                    busy = true;
                    claimBtn.disabled = true;
                    try {
                        const res = await submit("warp-select", { core: picked });
                        closeSubModal();
                        renderHud();
                        if (res.result && "stars" in res.result) {
                            startCeremony([res.result as WarpPullResultItem]);
                        }
                    } catch (e) {
                        showError(errorText(e));
                    } finally {
                        busy = false;
                    }
                },
                [t("warp.selectorTake")],
            );
            claimBtn.disabled = !canClaim;

            const syncPick = () => {
                for (const [id, card] of cards) {
                    toggleClass(card, "is-selected", id === picked);
                    card.setAttribute("aria-pressed", String(id === picked));
                }
            };

            const grid = el(
                "div",
                "cw-sel-grid",
                {},
                STANDARD_5_CORES.map((c) => {
                    const owned = acct?.cores.find((u) => u.core === c.id);
                    const unlockedTier = clampCoreTemper(owned?.temperUnlocked ?? owned?.temper ?? 0);
                    const tag = owned ? `${ROMAN[unlockedTier]} / Ⅵ` : "NEW";
                    const card = button(
                        "cw-sel-card",
                        () => {
                            picked = c.id;
                            syncPick();
                        },
                        [
                            el("div", "cw-sel-tank", {}, [createArmedTankPreview(deps, c.id, 68).el]),
                            el("span", "cw-sel-name ol-thin", {}, [localizeText(c.name)]),
                            el("span", "cw-sel-role", {}, [localizeText(c.source.role)]),
                            el("span", `cw-sel-tag ol-thin${owned ? "" : " is-new"}`, {}, [tag]),
                        ],
                    );
                    cards.set(c.id, card);
                    return card;
                }),
            );
            syncPick();

            openSubModal("selector", t("warp.selectorTitle"), [grid], [claimBtn]);
        };

        const renderPoster = (animateSlide = false, dir = 1) => {
            const wState = getAccount()?.warp ?? createInitialWarpState();
            const loc = getCatalogLocale();
            if (isCaseBanner(currentBanner)) {
                const cDef = WEAPON_CASE_BY_ID[currentBanner];
                const posterKey = `case:${currentBanner}:${loc}`;
                if (posterKey === lastPosterKey && !animateSlide) return;
                lastPosterKey = posterKey;

                artSvgLayer.innerHTML = buildCaseBannerSvg();
                const chips: HTMLElement[] = cDef.featuredWeapons.map((wId) => {
                    const w = WEAPON_BY_ID[wId];
                    const b = button("cc-poster-chip", () => showCaseWeaponInspectModal(wId), [
                        createBarrelCell({ kind: wId, rarity: 7, count: 1, named: false, wear: 0.03, extraClass: "cc-poster-cell" }),
                        el("span", "cc-poster-wname ol-thin", {}, [localizeText(w.name)]),
                    ]);
                    b.title = localizeText(w.name);
                    return b;
                });

                const wearStrip = el("div", "cc-poster-wear", {}, [
                    el("div", "cc-poster-wear-track", {}, [
                        el("span", "cc-wear-seg is-fn"),
                        el("span", "cc-wear-seg is-mw"),
                        el("span", "cc-wear-seg is-ft"),
                        el("span", "cc-wear-seg is-ww"),
                        el("span", "cc-wear-seg is-bs"),
                    ]),
                    el("div", "cc-poster-wear-lbls ol-thin", {}, [
                        el("span", "is-fn", {}, [t("case.posterWearBest")]),
                        el("span", "is-bs", {}, [t("case.posterWearWorst")]),
                    ]),
                ]);

                placardHost.replaceChildren(
                    el("div", "cw-placard is-case", {}, [
                        el("div", "cw-placard-top", {}, [
                            el("div", "cw-hero-badges", {}, [
                                el("span", "cw-badge is-lim ol-thin", {}, [t("case.tagCase")]),
                                el("span", "cw-badge is-gold ol-thin", {}, [t("case.badgeCount7")]),
                            ]),
                            el("h3", "cw-banner-title ol", {}, [localizeText(cDef.name)]),
                            el("div", "cw-banner-role ol-thin", {}, [localizeText(cDef.subtitle)]),
                            el("p", "cw-banner-desc", {}, [localizeText(cDef.lore)]),
                            wearStrip,
                            button("ab ab-blue cw-inspect-btn", () => switchMainView("armory"), [
                                el("span", "ol-thin", {}, [t("case.openArmoryBtn")]),
                            ]),
                        ]),
                        el("div", "cw-placard-foot", {}, [
                            el("div", "cw-sub-label ol-thin", {}, [t("case.lineupShort")]),
                            el("div", "cc-poster-wgrid", {}, chips),
                        ]),
                    ]),
                );

                if (animateSlide && !isReducedMotion()) {
                    posterInner.style.setProperty("--cw-slide-x", `${dir > 0 ? 16 : -16}px`);
                    posterInner.classList.remove("is-entering");
                    void posterInner.offsetWidth;
                    posterInner.classList.add("is-entering");
                }
                return;
            }

            const bDef = WARP_BANNER_BY_ID[currentBanner];
            const posterKey = `${currentBanner}:${loc}:${wState.stdTotal}:${wState.stdSelectorUsed ? 1 : 0}`;
            if (posterKey === lastPosterKey && !animateSlide) return;
            lastPosterKey = posterKey;

            // 1. Bespoke CoreTank Flat-Vector SVG Splash Art (立绘)
            artSvgLayer.innerHTML = buildWarpBannerSvg(currentBanner, {
                behemoth: localizeText(CORE_BY_ID.behemoth.name),
                ravana: localizeText(CORE_BY_ID.ravana.name),
                nuo: localizeText(CORE_BY_ID.nuo.name),
                scorpion: localizeText(CORE_BY_ID.scorpion.name),
                siren: localizeText(CORE_BY_ID.siren.name),
            });

            // 2. HSR Left-Anchored Title Placard (pure flat CoreTank framing, unobstructed hero on right)
            if (bDef.kind === "limited" && bDef.featured5) {
                const hero = CORE_BY_ID[bDef.featured5];
                const up4Nodes = bDef.featured4.map((cId) => {
                    const c = CORE_BY_ID[cId];
                    return button("cw-core-chip", () => showCoreInspectModal(cId), [
                        el("div", "cw-chip-emblem", {}, [sizedEmblem(cId, 28)]),
                        el("span", "cw-chip-name ol-thin", {}, [localizeText(c.name)]),
                    ]);
                });

                placardHost.replaceChildren(
                    el("div", "cw-placard", {}, [
                        el("div", "cw-placard-top", {}, [
                            el("div", "cw-hero-badges", {}, [
                                el("span", "cw-badge is-lim ol-thin", {}, [t("warp.tagLimited")]),
                                el("span", "cw-badge is-gold ol-thin", {}, ["5★"]),
                                el("span", "cw-badge ol-thin", {}, [
                                    `${localizeText(WEIGHT_CLASS_LABELS[hero.weightClass])} · ${hero.fpCap} FP`,
                                ]),
                            ]),
                            el("h3", "cw-banner-title ol", {}, [localizeText(bDef.name)]),
                            el("div", "cw-banner-role ol-thin", {}, [localizeText(hero.source.role)]),
                            el("p", "cw-banner-desc", {}, [
                                t(currentBanner === "condor" ? "warp.loreCondor" : "warp.loreMauler"),
                            ]),
                            el("div", "cw-skill-box", {}, [
                                el("div", "cw-skill-row", {}, [
                                    el("span", "ct-keycap", {}, ["F"]),
                                    el("span", "cw-skill-name is-active ol-thin", {}, [
                                        localizeText(hero.activeSkill.name),
                                    ]),
                                ]),
                                el("div", "cw-skill-row", {}, [
                                    el("span", "ct-keycap is-pas", {}, ["✦"]),
                                    el("span", "cw-skill-name is-passive ol-thin", {}, [
                                        localizeText(hero.passiveSkill.name),
                                    ]),
                                ]),
                            ]),
                            button("ab ab-blue cw-inspect-btn", () => showCoreInspectModal(hero.id), [
                                el("span", "ol-thin", {}, [t("warp.previewCore")]),
                            ]),
                        ]),
                        el("div", "cw-placard-foot", {}, [
                            el("div", "cw-sub-label ol-thin", {}, [t("warp.up4Label")]),
                            el("div", "cw-chip-grid", {}, up4Nodes),
                        ]),
                    ]),
                );
            } else {
                const stdRows = STANDARD_5_CORES.map((c) =>
                    button("cw-std-row", () => showCoreInspectModal(c.id), [
                        el("div", "cw-chip-emblem", {}, [sizedEmblem(c.id, 26)]),
                        el("div", "cw-std-meta", {}, [
                            el("span", "cw-std-name ol-thin", {}, [localizeText(c.name)]),
                            el("span", "cw-std-role", {}, [localizeText(c.source.role)]),
                        ]),
                        el("span", "cw-std-star ol-thin", {}, ["5★"]),
                    ]),
                );

                const selReady = !wState.stdSelectorUsed && wState.stdTotal >= WARP_STANDARD_SELECTOR_THRESHOLD;
                const selCur = Math.min(WARP_STANDARD_SELECTOR_THRESHOLD, wState.stdTotal);
                const selPct = Math.min(100, (selCur / WARP_STANDARD_SELECTOR_THRESHOLD) * 100);
                const selText = wState.stdSelectorUsed
                    ? t("warp.selectorClaimed")
                    : selReady
                      ? t("warp.selectorReady")
                      : t("warp.selectorProgress", {
                            cur: selCur,
                            max: WARP_STANDARD_SELECTOR_THRESHOLD,
                        });
                const selBarFill = el("i", "cw-sel-fill");
                selBarFill.style.width = `${selPct.toFixed(1)}%`;

                const selectorBox = button(`cw-selector-box${selReady ? " is-ready" : ""}`, () => showSelectorModal(), [
                    el("div", "cw-sel-head", {}, [el("span", "cw-sel-lbl ol-thin", {}, [selText])]),
                    el("div", "cw-sel-bar", {}, [selBarFill]),
                ]);

                placardHost.replaceChildren(
                    el("div", "cw-placard", {}, [
                        el("div", "cw-placard-top", {}, [
                            el("div", "cw-hero-badges", {}, [
                                el("span", "cw-badge is-std ol-thin", {}, [t("warp.tagStandard")]),
                                el("span", "cw-badge is-gold ol-thin", {}, ["5★"]),
                            ]),
                            el("h3", "cw-banner-title ol", {}, [localizeText(bDef.name)]),
                            el("p", "cw-banner-desc is-std-lore", {}, [t("warp.loreStandard")]),
                            el("div", "cw-sub-label ol-thin", {}, [t("warp.stdPoolLabel")]),
                            el("div", "cw-std-list", {}, stdRows),
                        ]),
                        el("div", "cw-placard-foot", {}, [selectorBox]),
                    ]),
                );
            }

            if (animateSlide && !isReducedMotion()) {
                posterInner.style.setProperty("--cw-slide-x", `${dir > 0 ? 16 : -16}px`);
                posterInner.classList.remove("is-entering");
                void posterInner.offsetWidth;
                posterInner.classList.add("is-entering");
            }
        };

        const renderHud = (animateBannerSlide = false, slideDir = 1) => {
            const acct = getAccount();
            root.dataset.banner = currentBanner;
            const alloy = acct?.alloy ?? 0;
            const essence = acct?.essence ?? 0;
            const vouchers = acct?.warpVouchers ?? 0;
            setText(alloyText, formatGroupedInt(alloy));
            setText(essenceText, formatGroupedInt(essence));
            setText(voucherText, formatGroupedInt(vouchers));

            for (const [bId, ref] of railBtns) {
                const active = bId === currentBanner;
                toggleClass(ref.btn, "is-active", active);
                ref.btn.setAttribute("aria-selected", String(active));
                if (isCaseBanner(bId)) {
                    const cDef = WEAPON_CASE_BY_ID[bId];
                    setText(ref.tag, t("case.tagCase"));
                    setText(ref.title, localizeText(cDef.name));
                } else {
                    const bDef = WARP_BANNER_BY_ID[bId];
                    setText(ref.tag, t(bDef.kind === "limited" ? "warp.tagLimited" : "warp.tagStandard"));
                    const shortTitle = bDef.featured5
                        ? localizeText(CORE_BY_ID[bDef.featured5].name)
                        : localizeText(bDef.name);
                    setText(ref.title, shortTitle);
                }
            }

            renderPoster(animateBannerSlide, slideDir);
            if (activeView === "details") renderDetailsPage();

            const wState = acct?.warp ?? createInitialWarpState();
            if (isCaseBanner(currentBanner)) {
                setText(rateK1, "★");
                setText(rateV1, t("case.rateGold"));
                setText(rateK2, "S/U");
                setText(rateV2, "7% / 20%");

                const cp = wState.casePity ?? 0;
                const cg = Boolean(wState.caseGuaranteed);
                pityBarFill.style.width = `${Math.min(100, (cp / CASE_GOLD_HARD_PITY) * 100).toFixed(1)}%`;
                toggleClass(pityBarFill, "is-soft", cp + 1 >= 8);
                setText(pityCountEl, t("case.pityInfo", { cur: cp, max: CASE_GOLD_HARD_PITY }));
                setText(pitySubText, t(cg ? "case.pityGuarantee" : "case.pitySoftHint"));
                toggleClass(pitySubBtn, "is-guaranteed", cg);
                toggleClass(pitySubBtn, "is-interactive", false);
                pitySubBtn.disabled = true;

                setText(pull1Label, t("case.openOne"));
                setText(pull10Label, t("case.openTen"));
                const cost1 = CASE_OPEN_VOUCHER_COST;
                const cost10 = CASE_OPEN_VOUCHER_COST * 10;
                const totalAvailVouchers = vouchers + essence * WARP_VOUCHERS_PER_ESSENCE;
                pull1CostIco.replaceChildren(icon(ICONS.voucher, "cw-cur-ico"));
                pull10CostIco.replaceChildren(icon(ICONS.voucher, "cw-cur-ico"));
                setText(pull1CostVal, String(cost1));
                setText(pull10CostVal, String(cost10));
                pull1Btn.disabled = totalAvailVouchers < cost1;
                pull10Btn.disabled = totalAvailVouchers < cost10;
                return;
            }

            setText(rateK1, "5★");
            setText(rateV1, "0.6% · 90");
            setText(rateK2, "4★");
            setText(rateV2, "5.1% · 10");

            const bDef = WARP_BANNER_BY_ID[currentBanner];
            const pity5 = bDef.kind === "limited" ? wState.limPity5 : wState.stdPity5;
            const pity4 = bDef.kind === "limited" ? wState.limPity4 : wState.stdPity4;
            const left5 = Math.max(1, WARP_5_HARD_PITY - pity5);
            const left4 = Math.max(1, WARP_4_HARD_PITY - pity4);
            const pct5 = Math.min(100, (pity5 / WARP_5_HARD_PITY) * 100);
            pityBarFill.style.width = `${pct5.toFixed(1)}%`;
            toggleClass(pityBarFill, "is-soft", pity5 + 1 >= SOFT_PITY_START);

            setText(pityCountEl, t("warp.pityLine", { left5, left4 }));

            // Row 2 is ALWAYS rendered with fixed height across ALL 3 banners -> 0.0px vertical shift!
            if (bDef.kind === "limited") {
                const isGuar = wState.limGuaranteed5;
                setText(pitySubText, t(isGuar ? "warp.guaranteedUp" : "warp.fiftyFifty"));
                toggleClass(pitySubBtn, "is-guaranteed", isGuar);
                toggleClass(pitySubBtn, "is-interactive", false);
                pitySubBtn.disabled = true;
            } else {
                const selReady = !wState.stdSelectorUsed && wState.stdTotal >= WARP_STANDARD_SELECTOR_THRESHOLD;
                const selCur = Math.min(WARP_STANDARD_SELECTOR_THRESHOLD, wState.stdTotal);
                const selMsg = wState.stdSelectorUsed
                    ? t("warp.selectorClaimed")
                    : selReady
                      ? t("warp.selectorReady")
                      : t("warp.selectorProgress", { cur: selCur, max: WARP_STANDARD_SELECTOR_THRESHOLD });
                setText(pitySubText, selMsg);
                toggleClass(pitySubBtn, "is-guaranteed", selReady);
                toggleClass(pitySubBtn, "is-interactive", true);
                pitySubBtn.disabled = false;
            }

            setText(pull1Label, t("warp.pull1"));
            setText(pull10Label, t("warp.pull10"));
            if (bDef.currency === "alloy") {
                pull1CostIco.replaceChildren(icon(ICONS.alloy, "cw-cur-ico"));
                pull10CostIco.replaceChildren(icon(ICONS.alloy, "cw-cur-ico"));
                setText(pull1CostVal, formatGroupedInt(WARP_STANDARD_ALLOY_COST));
                setText(pull10CostVal, formatGroupedInt(WARP_STANDARD_ALLOY_COST * 10));
                pull1Btn.disabled = alloy < WARP_STANDARD_ALLOY_COST;
                pull10Btn.disabled = alloy < WARP_STANDARD_ALLOY_COST * 10;
            } else {
                const totalAvailVouchers = vouchers + essence * WARP_VOUCHERS_PER_ESSENCE;
                if (vouchers >= 1) {
                    pull1CostIco.replaceChildren(icon(ICONS.voucher, "cw-cur-ico"));
                    setText(pull1CostVal, "1");
                } else {
                    pull1CostIco.replaceChildren(icon(ICONS.essence, "cw-cur-ico"));
                    setText(pull1CostVal, "1");
                }
                if (vouchers >= 10) {
                    pull10CostIco.replaceChildren(icon(ICONS.voucher, "cw-cur-ico"));
                    setText(pull10CostVal, "10");
                } else {
                    pull10CostIco.replaceChildren(icon(ICONS.essence, "cw-cur-ico"));
                    setText(pull10CostVal, "1");
                }
                pull1Btn.disabled = totalAvailVouchers < 1;
                pull10Btn.disabled = totalAvailVouchers < 10;
            }
        };

        const setBanner = (next: BannerSelection) => {
            if (ceremony.phase !== "idle" || next === currentBanner) return;
            const prevIdx = DISPLAY_ALL_BANNERS.indexOf(currentBanner);
            const nextIdx = DISPLAY_ALL_BANNERS.indexOf(next);
            const dir = nextIdx >= prevIdx ? 1 : -1;
            currentBanner = next;
            showError("");
            renderHud(true, dir);
        };

        const outcomeLabel = (item: WarpPullResultItem): string => {
            if (item.outcome === "unlock") return t("warp.outcomeNew");
            if (item.outcome === "temper") {
                return t("warp.outcomeTemper", { tier: ROMAN[clampCoreTemper(item.temperAfter ?? 1)] });
            }
            if (item.outcome === "overflow") {
                return item.refundEssence
                    ? t("warp.outcomeOverflowEssence", { amount: item.refundEssence })
                    : t("warp.outcomeOverflowAlloy", { amount: formatGroupedInt(item.refundAlloy ?? 0) });
            }
            return t(item.stars >= 4 ? "warp.outcomeBarrel4" : "warp.outcomeBarrel3");
        };

        const buildItemVisual = (item: WarpPullResultItem, size: number): HTMLElement => {
            if (item.itemType === "core" && item.core) {
                const tierCls = item.stars === 5 ? "is-s5" : "is-s4";
                const box = el("div", `cw-card-art is-core ${tierCls}`, {}, [
                    createArmedTankPreview(deps, item.core, Math.round(size * 0.86)).el,
                ]);
                box.style.width = `${size}px`;
                box.style.height = `${size}px`;
                return box;
            }
            const kind = item.weapon ?? "cannon";
            const rarity = item.rarity ?? 5;
            const box = el("div", "cw-card-art is-barrel", {}, [
                createBarrelCell({ kind, rarity, named: false }),
            ]);
            box.style.width = `${size}px`;
            box.style.height = `${size}px`;
            return box;
        };

        const itemTitle = (item: WarpPullResultItem): string => {
            if (item.itemType === "core" && item.core) {
                return localizeText(CORE_BY_ID[item.core].name);
            }
            const kind = item.weapon ?? "cannon";
            return item.rarity !== undefined
                ? formatBarrelName(kind, item.rarity)
                : localizeText(WEAPON_BY_ID[kind].name);
        };

        const stopTunnelLoop = () => {
            if (tunnelRafId) {
                cancelAnimationFrame(tunnelRafId);
                tunnelRafId = 0;
            }
        };

        const renderSpotlight = (items: readonly WarpPullResultItem[], index: number) => {
            stopTunnelLoop();
            setShown(tunnelCanvas, false);
            const item = items[index];
            const advance = () => {
                if (index + 1 < items.length) {
                    ceremony = { phase: "spotlight", index: index + 1, items };
                    renderSpotlight(items, index + 1);
                } else if (items.length > 1) {
                    ceremony = { phase: "summary", items };
                    renderSummary(items);
                } else {
                    finishCeremony();
                }
            };

            const skipBtn = button(
                "ab ab-gray cw-skip-btn",
                () => {
                    if (items.length > 1) {
                        ceremony = { phase: "summary", items };
                        renderSummary(items);
                    } else {
                        finishCeremony();
                    }
                },
                [t("warp.skip")],
            );

            const subRole =
                item.itemType === "core" && item.core
                    ? `${localizeText(WEIGHT_CLASS_LABELS[CORE_BY_ID[item.core].weightClass])} · ${localizeText(CORE_BY_ID[item.core].source.role)}`
                    : outcomeLabel(item);

            // Staggered star pips for tactile reveal delight
            const starNodes = Array.from({ length: item.stars }, (_, i) => {
                const st = el("span", "cw-star-pip ol-thin", {}, ["★"]);
                st.style.setProperty("--si", String(i));
                return st;
            });

            // 10-pull reveal progress pip bar
            const pipNodes =
                items.length > 1
                    ? items.map((it, i) =>
                          el(
                              "span",
                              `cw-spot-pip${i < index ? ` is-done is-s${it.stars}` : i === index ? ` is-cur is-s${it.stars}` : ""}`,
                          ),
                      )
                    : [];

            const crestHost = el("div", "cw-spot-crest-wrap", { "aria-hidden": "true" });
            crestHost.innerHTML = buildSpotlightCrestSvg(item.stars);

            const stage = el("div", `cw-spot is-s${item.stars}`, { tabindex: "0" }, [
                el("div", "cw-spot-ribbon", { "aria-hidden": "true" }),
                crestHost,
                skipBtn,
                el("div", "cw-spot-card", {}, [
                    el("div", "cw-spot-art-wrap", {}, [buildItemVisual(item, 128)]),
                    el("div", "cw-spot-stars", {}, starNodes),
                    el("h2", "cw-spot-name ol", {}, [itemTitle(item)]),
                    el("div", "cw-spot-sub ol-thin", {}, [subRole]),
                    el("div", `cw-spot-tag ol-thin is-${item.outcome}`, {}, [outcomeLabel(item)]),
                ]),
                el("div", "cw-spot-foot", {}, [
                    ...(pipNodes.length ? [el("div", "cw-spot-pips", {}, pipNodes)] : []),
                    el("div", "cw-spot-hint ol-thin", {}, [
                        `${index + 1} / ${items.length} · ${t("warp.tapNext")}`,
                    ]),
                ]),
            ]);

            stage.addEventListener("click", (e) => {
                if ((e.target as Element).closest(".cw-skip-btn")) return;
                advance();
            });
            ceremonyUiHost.replaceChildren(stage);
            setShown(ceremonyHost, true);
        };

        const renderSummary = (items: readonly WarpPullResultItem[]) => {
            stopTunnelLoop();
            setShown(tunnelCanvas, false);
            const ordered = [...items].sort((a, b) => {
                if (b.stars !== a.stars) return b.stars - a.stars;
                if (a.itemType !== b.itemType) return a.itemType === "core" ? -1 : 1;
                return 0;
            });

            let c5 = 0;
            let c4 = 0;
            let c3 = 0;
            for (const it of ordered) {
                if (it.stars === 5) c5++;
                else if (it.stars === 4) c4++;
                else c3++;
            }

            const pulledOwnedCore = ordered.find(
                (it) => it.itemType === "core" && it.core && (it.outcome === "temper" || it.outcome === "unlock"),
            );

            const cards = ordered.map((item, idx) => {
                const isCore = item.itemType === "core" && item.core;
                const inner = el("div", "cw-fan-inner", {}, [
                    el("span", "cw-fan-stars ol-thin", {}, ["★".repeat(item.stars)]),
                    buildItemVisual(item, 64),
                    el("span", "cw-fan-name ol-thin", {}, [itemTitle(item)]),
                    el("span", `cw-fan-tag ol-thin is-${item.outcome}`, {}, [outcomeLabel(item)]),
                ]);
                const card = isCore
                    ? button(
                          `cw-fan-card is-s${item.stars} is-core is-clickable`,
                          () => showCoreInspectModal(item.core!),
                          [inner],
                      )
                    : el("div", `cw-fan-card is-s${item.stars} is-barrel`, {}, [inner]);
                card.style.setProperty("--i", String(idx));
                return card;
            });

            const footBtns: HTMLElement[] = [];
            if (pulledOwnedCore?.core && onOpenHangar) {
                const targetCore = pulledOwnedCore.core;
                const targetTab = pulledOwnedCore.outcome === "temper" ? "temper" : "core";
                footBtns.push(
                    button(
                        "ab ab-blue cw-sum-btn",
                        () => {
                            warpLazyController.close();
                            onOpenHangar(targetCore, targetTab);
                        },
                        [t("warp.openTemperBtn")],
                    ),
                );
            }
            footBtns.push(
                button(
                    "ab ab-gold cw-sum-btn",
                    () => {
                        finishCeremony();
                        void executePull(10);
                    },
                    [t("warp.again10")],
                ),
                button("ab ab-green cw-sum-btn", finishCeremony, [t("warp.done")]),
            );

            const tallies: HTMLElement[] = [];
            if (c5 > 0) tallies.push(el("span", "cw-sum-tally is-s5 ol-thin", {}, [`5★ ×${c5}`]));
            if (c4 > 0) tallies.push(el("span", "cw-sum-tally is-s4 ol-thin", {}, [`4★ ×${c4}`]));
            if (c3 > 0) tallies.push(el("span", "cw-sum-tally is-s3 ol-thin", {}, [`3★ ×${c3}`]));

            const summary = el("div", "cw-summary", {}, [
                el("div", "cw-sum-head", {}, [
                    el("div", "cw-sum-title-row", {}, [
                        el("h3", "cw-sum-title ol", {}, [t("warp.summaryTitle")]),
                        ...tallies,
                    ]),
                ]),
                el("div", "cw-fan-wrap ct-scroll", {}, [el("div", "cw-fan-row", {}, cards)]),
                el("div", "cw-sum-foot", {}, footBtns),
            ]);
            ceremonyUiHost.replaceChildren(summary);
            setShown(ceremonyHost, true);
        };

        const finishCeremony = () => {
            stopTunnelLoop();
            if (ceremony.phase === "case") ceremony.cancel();
            ceremony = { phase: "idle" };
            ceremonyUiHost.replaceChildren();
            setShown(tunnelCanvas, false);
            setShown(ceremonyHost, false);
            renderHud();
        };

        const tickTunnel = (nowMs: number) => {
            if (!root.isConnected || ceremony.phase !== "tunnel") {
                tunnelRafId = 0;
                return;
            }
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            const cRect = ceremonyHost.getBoundingClientRect();
            const cw = Math.max(1, Math.round(cRect.width));
            const ch = Math.max(1, Math.round(cRect.height));
            const cbw = Math.round(cw * dpr);
            const cbh = Math.round(ch * dpr);
            if (tunnelCanvas.width !== cbw || tunnelCanvas.height !== cbh) {
                tunnelCanvas.width = cbw;
                tunnelCanvas.height = cbh;
            }
            tunnelCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
            tunnelCtx.clearRect(0, 0, cw, ch);

            const prog = (nowMs - ceremony.startMs) / TUNNEL_DURATION_MS;
            if (prog >= 1) {
                const { items } = ceremony;
                ceremony = { phase: "spotlight", index: 0, items };
                renderSpotlight(items, 0);
                return;
            }
            paintWarpTunnelCeremony(tunnelCtx, cw, ch, prog, ceremony.maxStars);
            tunnelRafId = requestAnimationFrame(tickTunnel);
        };

        const startCeremony = (items: readonly WarpPullResultItem[]) => {
            if (!items.length) return;
            let maxStars: 3 | 4 | 5 = 3;
            for (const it of items) {
                if (it.stars > maxStars) maxStars = it.stars;
            }
            // Reduced motion skips the full-screen launch tunnel immediately (43-ui-style §7.5)
            if (isReducedMotion()) {
                ceremony = { phase: "spotlight", index: 0, items };
                renderSpotlight(items, 0);
                return;
            }
            ceremony = {
                phase: "tunnel",
                startMs: performance.now(),
                maxStars,
                items,
            };
            const skipTunnelBtn = button(
                "ab ab-gray cw-skip-btn",
                () => {
                    if (items.length === 1) {
                        ceremony = { phase: "spotlight", index: 0, items };
                        renderSpotlight(items, 0);
                    } else {
                        ceremony = { phase: "summary", items };
                        renderSummary(items);
                    }
                },
                [t("warp.skip")],
            );
            ceremonyUiHost.replaceChildren(el("div", "cw-tunnel-ui", {}, [skipTunnelBtn]));
            setShown(tunnelCanvas, true);
            setShown(ceremonyHost, true);
            stopTunnelLoop();
            tunnelRafId = requestAnimationFrame(tickTunnel);
        };

        const executePull = async (count: WarpPullCount) => {
            if (busy || ceremony.phase !== "idle") return;
            showError("");
            busy = true;
            try {
                if (isCaseBanner(currentBanner)) {
                    const res = await submit("case-open", { caseId: currentBanner, count });
                    renderHud();
                    if (res.results?.length) {
                        startCaseCeremony(currentBanner, res.results as CaseOpenResultItem[], false);
                    }
                    return;
                }
                const res = await submit("warp", { banner: currentBanner, count });
                renderHud();
                if (res.results?.length) {
                    startCeremony(res.results as WarpPullResultItem[]);
                }
            } catch (e) {
                showError(errorText(e));
            } finally {
                busy = false;
            }
        };

        const onKey = (e: KeyboardEvent) => {
            if (ceremony.phase === "spotlight" && (e.code === "Space" || e.code === "Enter")) {
                e.preventDefault();
                const spot = ceremonyUiHost.querySelector(".cw-spot") as HTMLElement | null;
                spot?.click();
            }
        };
        root.addEventListener("keydown", onKey);

        const refreshLocale = () => {
            root.setAttribute("aria-label", t("warp.eyebrow"));
            setText(winTitleEl, t("warp.eyebrow"));
            setText(tabWarpBtn.querySelector("span")!, t("warp.entry"));
            setText(tabArmoryBtn.querySelector("span")!, t("case.tabArmory"));
            setText(tabDetailsBtn.querySelector("span")!, t("warp.detailsBtn"));
            setText(tabHistoryBtn.querySelector("span")!, t("warp.historyBtn"));
            setText(coreGroupLbl, t("case.railGroupCore"));
            setText(caseGroupLbl, t("case.railGroupCase"));
            exchangePlus.title = t("warp.exchangeBtn");
            exchangePlus.setAttribute("aria-label", t("warp.exchangeBtn"));
            lastPosterKey = "";
            renderHud();
            if (activeView === "armory") armoryCtrl.render(armoryViewEl);
            if (activeView === "history") void renderHistoryPage();
        };

        renderHud();
        root.addEventListener("pointerdown", (e) => {
            if (e.target === root && ceremony.phase === "idle" && modalOpenKind === "none") {
                activeInstance?.overlay.close();
            }
        });
        const overlay = openOverlay({
            root,
            coversBelow: true,
            onEscape: () => {
                if (modalOpenKind !== "none") {
                    closeSubModal();
                    return true;
                }
                if (ceremony.phase === "case") {
                    finishCeremony();
                    return true;
                }
                if (ceremony.phase === "tunnel" || ceremony.phase === "spotlight") {
                    const { items } = ceremony;
                    if (items.length > 1) {
                        ceremony = { phase: "summary", items };
                        renderSummary(items);
                    } else {
                        finishCeremony();
                    }
                    return true;
                }
                if (ceremony.phase === "summary") {
                    finishCeremony();
                    return true;
                }
                if (activeView !== "warp") {
                    switchMainView("warp");
                    return true;
                }
                return false;
            },
            onClose: () => {
                const wasActive = activeInstance?.overlay === overlay;
                stopTunnelLoop();
                if (ceremony.phase === "case") ceremony.cancel();
                window.clearTimeout(errorTimer);
                root.removeEventListener("keydown", onKey);
                releaseCanvasBacking(tunnelCanvas);
                if (wasActive) activeInstance = null;
                if (wasActive && !suppressWarpUserClose) {
                    options.onUserClose?.();
                }
            },
        });

        activeInstance = { overlay, setBanner, refreshLocale };
        refreshAccount()
            .then(() => {
                if (activeInstance?.overlay === overlay && ceremony.phase === "idle") renderHud();
            })
            .catch(() => {});
    },
};
