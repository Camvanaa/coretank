import {
    ETCH_DISMANTLE_ALLOY,
    ETCH_ESSENCE_COST,
    ETCH_MERGE_COUNT,
    ETCH_PITY_THRESHOLD,
    ETCH_REFORGE_BATCH_COUNT,
    ETCH_REFORGE_ESSENCE_COST,
    ETCH_TIERS,
    INSCRIBE_FAIL_LOSE_RATE,
    INSCRIBE_VARIANT_RATES,
    INSCRIBE_VARIANT_TOTAL_RATE,
    RARITIES,
    WEAPONS,
    WEAPON_BY_ID,
    barrelCircuitStats,
    circuit,
    etchedLookCode,
    etchedStatsScore,
    formatWearFloat,
    inscribeRate,
    isInscribableBarrel,
    planEtchBatchMerge,
    programFP,
    wearTierOf,
    type Account,
    type CircuitVariant,
    type EtchBatchSkipCounts,
    type EtchHistoryEntry,
    type EtchQuality,
    type EtchedStats,
    type InscribeResultItem,
    type InscribeSummary,
    type OwnedEtchedBarrel,
    type ProgramEntry,
    type Rarity,
    type WeaponId,
    type WeaponInstance,
} from "../../../../shared/src";
import { requestEtchHistory } from "../../account";
import { createElementFilterBar, matchesElementFilter, matchesElementSearch, type ElementFilterValue } from "../../elements/ui";
import { formatBarrelName, localizeText, t, type MessageKey } from "../../i18n";
import {
    CATALOG_CATEGORY_COLORS,
    ETCH_QUALITY_COLOR,
    ETCH_QUALITY_ROMAN,
    ETCH_QUALITY_TEXT,
    circuitCategory,
    etchQualityLabel,
    formatManaRegenPerSec,
    formatProgramSec,
    programFramesToSec,
    reloadMultiplierForTalents,
    shapeLabel,
    sortEtchedBarrels,
    usedCaseInstanceIds,
    usedEtchedIds,
    variantShortLabel,
    type BarrelSortKey,
} from "../../program/helpers";
import { el, formatNumber, isTouch, noFocus, setShown, setText, shade, toggleClass } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { createBarrelCell, drawWeaponIcon, rarityTextColor, setCellCount } from "../components/barrelCell";
import { confirmDialog } from "../components/confirmDialog";
import { drawWhenSeen } from "../components/pictures";
import { button, icon, setPlaceholder } from "../home/parts";
import { appendEtchedStatusTips, sectionHead, setEtchedCellLabel, syncEtchedCellBadge } from "./bag";
import { barrelTip, neededBarrels, tipStat } from "./barrelTip";
import { barrelCircuitTip, catalogCircuitTip, circuitIcon, etchedBarrelTip, programEntryTip } from "./circuitTip";
import { Panel, createSearchField, type PanelHost } from "./frame";

export type EtchTab = "etch" | "barrels" | "inscribe";
type SubView =
    | null
    | "rates"
    | "history"
    | { kind: "reforge"; barrelId: string; selectedIdx?: number }
    | { kind: "detail"; barrelId: string }
    | { kind: "inscribeDetail" }
    | {
        kind: "mergeResults";
        results: OwnedEtchedBarrel[];
        consumed: number;
        skipped: EtchBatchSkipCounts;
        selectedId: string | null;
    };

const SHORT_PANEL_MAX_H = 360;
/** Keep each batch HTTP request well under the 16,384-byte server body limit. */
const BATCH_ID_CHUNK = 300;
const BATCH_MERGE_ID_CHUNK = 297;
const BATCH_INSCRIBE_JSON_BUDGET = 12_000;

function formatCompactAlloy(n: number): string {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}m`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
    return String(Math.round(n));
}

function formatEstCount(n: number): string {
    return Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1);
}

function formatSkipBreakdown(skipped: EtchBatchSkipCounts): { total: number; text: string } {
    const parts: string[] = [];
    let total = 0;
    if (skipped.locked > 0) {
        total += skipped.locked;
        parts.push(t("etch.skipLocked", { count: skipped.locked }));
    }
    if (skipped.inUse > 0) {
        total += skipped.inUse;
        parts.push(t("etch.skipInUse", { count: skipped.inUse }));
    }
    if (skipped.pendingReforge > 0) {
        total += skipped.pendingReforge;
        parts.push(t("etch.skipPending", { count: skipped.pendingReforge }));
    }
    if ((skipped.maxQuality ?? 0) > 0) {
        total += skipped.maxQuality!;
        parts.push(t("etch.skipMaxTier", { count: skipped.maxQuality! }));
    }
    if ((skipped.remainder ?? 0) > 0) {
        total += skipped.remainder!;
        parts.push(t("etch.skipRemainder", { count: skipped.remainder! }));
    }
    return { total, text: parts.join(" · ") };
}

function addSkipCounts(acc: EtchBatchSkipCounts, delta?: EtchBatchSkipCounts): void {
    if (!delta) return;
    acc.locked += delta.locked ?? 0;
    acc.inUse += delta.inUse ?? 0;
    acc.pendingReforge += delta.pendingReforge ?? 0;
    if (delta.maxQuality) acc.maxQuality = (acc.maxQuality ?? 0) + delta.maxQuality;
    if (delta.remainder) acc.remainder = (acc.remainder ?? 0) + delta.remainder;
}

const SORT_OPTIONS: readonly (readonly [BarrelSortKey, MessageKey])[] = [
    ["qualityDesc", "etch.sortQualDesc"],
    ["qualityAsc", "etch.sortQualAsc"],
    ["capacityDesc", "etch.sortCapDesc"],
    ["newest", "etch.sortNewest"],
];

function setActionDisabled(btn: HTMLButtonElement, reason: string, busy: boolean): void {
    const off = busy || Boolean(reason);
    btn.setAttribute("aria-disabled", String(off));
    toggleClass(btn, "is-disabled", off);
    btn.title = reason;
    if (reason) btn.dataset.disabledTip = reason;
    else delete btn.dataset.disabledTip;
}

type InscribeTarget =
    | { readonly kind: "regular"; readonly weapon: WeaponId; readonly rarity: Rarity }
    | { readonly kind: "case"; readonly instanceId: string };

const WEAPON_ORDER = new Map(WEAPONS.map(({ id }, i) => [id, i]));

function syncChildren(parent: HTMLElement, desired: readonly Node[]): void {
    const want = new Set(desired);
    for (let node = parent.firstChild; node; ) {
        const next = node.nextSibling;
        if (!want.has(node)) node.remove();
        node = next;
    }
    for (let i = 0; i < desired.length; i++) {
        const target = desired[i];
        const current = parent.childNodes[i];
        if (current !== target) parent.insertBefore(target, current ?? null);
    }
}

function statCell(label: string, value: string, extraCls = ""): HTMLElement {
    return el("div", `pe-stat ${extraCls}`.trim(), {}, [
        el("span", "pe-stat-k", {}, [label]),
        el("span", "pe-stat-v ol-thin", {}, [value]),
    ]);
}

function renderStatsGrid(stats: EtchedStats, usedFp?: number): HTMLElement {
    const alwaysDef = stats.always ? circuit(stats.always) : undefined;
    const capVal = usedFp !== undefined ? t("etch.capUsed", { used: usedFp, cap: stats.capacity }) : String(stats.capacity);
    const alwaysCell = statCell(
        t("etch.gAlways"),
        alwaysDef ? localizeText(alwaysDef.name) : t("etch.alwaysNone"),
        alwaysDef ? "is-always" : "",
    );
    if (alwaysDef) alwaysCell.dataset.circuitTip = alwaysDef.id;
    return el("div", "pe-stats-grid is-barrel-stats", {}, [
        statCell(t("etch.gCap"), capVal, "is-cap"),
        statCell(t("etch.gDelay"), formatProgramSec(stats.delay)),
        statCell(t("etch.gRecharge"), formatProgramSec(stats.recharge)),
        statCell(t("etch.gManaMax"), String(stats.manaMax), "is-mana"),
        statCell(t("etch.gManaRegen"), formatManaRegenPerSec(stats.manaRegen), "is-mana"),
        statCell(t("etch.gCasts"), String(stats.casts)),
        statCell(t("etch.gSpread"), t("etch.deg", { val: stats.spread })),
        statCell(t("etch.gSpeed"), t("etch.mul", { val: stats.speed })),
        statCell(t("etch.gShuffle"), t(stats.shuffle ? "etch.shuffleYes" : "etch.shuffleNo"), stats.shuffle ? "is-warn" : "is-good"),
        alwaysCell,
    ]);
}

function formatCompactSec(frames: number): string {
    const sec = Math.round(programFramesToSec(frames) * 100) / 100;
    const safe = Object.is(sec, -0) ? 0 : sec;
    return String(safe);
}

function buildRatesTable(): HTMLElement {
    return el("table", "pn-stats-table pe-rates-table ol-thin", {}, [
        el("thead", "", {}, [
            el("tr", "", {}, [
                el("th", "", { title: t("etch.colTier") }, [t("etch.colTier")]),
                el("th", "is-num", { title: t("etch.colRate") }, [t("etch.colRate")]),
                el("th", "is-num", { title: t("etch.statCap") }, [t("etch.colCap")]),
                el("th", "is-num", { title: t("etch.statDelay") }, [t("etch.colDelay")]),
                el("th", "is-num", { title: t("etch.statRecharge") }, [t("etch.colRecharge")]),
                el("th", "is-num", { title: t("etch.statManaMax") }, [t("etch.colMana")]),
                el("th", "is-num", { title: t("etch.statManaRegen") }, [t("etch.colRegen")]),
            ]),
        ]),
        el("tbody", "", {}, ETCH_TIERS.map((tier) => el("tr", "", {}, [
            el("td", "", { style: `color:${ETCH_QUALITY_TEXT[tier.quality]}` }, [ETCH_QUALITY_ROMAN[tier.quality]]),
            el("td", "is-num", {}, [`${Math.round(tier.weight * 100)}%`]),
            el("td", "is-num", {}, [`${tier.capacity[0]}–${tier.capacity[1]}`]),
            el("td", "is-num", {}, [`${formatCompactSec(tier.delay[0])}–${formatCompactSec(tier.delay[1])}`]),
            el("td", "is-num", {}, [`${formatCompactSec(tier.recharge[0])}–${formatCompactSec(tier.recharge[1])}`]),
            el("td", "is-num", {}, [`${tier.manaMax[0]}–${tier.manaMax[1]}`]),
            el("td", "is-num", {}, [`${Math.round(tier.manaRegen[0] * 25)}–${Math.round(tier.manaRegen[1] * 25)}`]),
        ]))),
    ]);
}

function qualityMiniChip(quality: EtchQuality, suffix = ""): HTMLElement {
    const bg = ETCH_QUALITY_COLOR[quality];
    return el("span", "pe-hist-q ol-thin", {
        style: `background:${bg};border-color:${shade(bg)}`,
        title: etchQualityLabel(quality),
    }, [`${ETCH_QUALITY_ROMAN[quality]}${suffix}`]);
}

function buildHistoryRow(entry: EtchHistoryEntry): HTMLElement {
    const d = entry.detail;
    let typeText = entry.action;
    const resNodes: (Node | string)[] = [];

    switch (entry.action) {
        case "etch": {
            const count = Number(d.count ?? 1);
            typeText = t("etch.histTypeEtch", { count });
            const counts = new Map<EtchQuality, number>();
            if (Array.isArray(d.qualities)) {
                for (const raw of d.qualities) {
                    const q = Number(raw);
                    if (q >= 1 && q <= 6) counts.set(q as EtchQuality, (counts.get(q as EtchQuality) ?? 0) + 1);
                }
            }
            for (let q = 6 as EtchQuality; q >= 1; q = (q - 1) as EtchQuality) {
                const n = counts.get(q);
                if (n) resNodes.push(qualityMiniChip(q, `×${n}`));
            }
            break;
        }
        case "reforge": {
            const count = Number(d.count ?? 1);
            typeText = count > 1 ? t("etch.histTypeReforgeBatch", { count }) : t("etch.histTypeReforge");
            const q = Number(d.quality);
            if (q >= 1 && q <= 6) resNodes.push(qualityMiniChip(q as EtchQuality));
            break;
        }
        case "reforge-pick": {
            typeText = t("etch.histTypeReforgePick");
            const total = Number(d.total ?? 1);
            const idx = Number(d.index);
            const label = d.pick === "new"
                ? (total > 1 && Number.isInteger(idx) ? t("etch.histPickNewIdx", { idx: idx + 1 }) : t("etch.histPickNew"))
                : t("etch.histPickOld");
            resNodes.push(el("span", "pe-hist-txt", {}, [label]));
            break;
        }
        case "merge": {
            typeText = t("etch.histTypeMerge");
            if (d.batch && d.byQuality && typeof d.byQuality === "object") {
                const map = d.byQuality as Record<string, unknown>;
                for (let q = 6 as EtchQuality; q >= 1; q = (q - 1) as EtchQuality) {
                    const n = Number(map[String(q)] ?? 0);
                    if (n > 0) resNodes.push(qualityMiniChip(q, `×${n}`));
                }
            } else {
                const fromQ = Number(d.fromQuality);
                const toQ = Number(d.quality);
                if (fromQ >= 1 && fromQ <= 6) resNodes.push(qualityMiniChip(fromQ as EtchQuality, `×${ETCH_MERGE_COUNT}`));
                resNodes.push(el("span", "pe-hist-sep", {}, ["→"]));
                if (toQ >= 1 && toQ <= 6) resNodes.push(qualityMiniChip(toQ as EtchQuality));
            }
            break;
        }
        case "dismantle": {
            typeText = t("etch.histTypeDismantle");
            if (d.batch && d.qualities && typeof d.qualities === "object") {
                const map = d.qualities as Record<string, unknown>;
                for (let q = 6 as EtchQuality; q >= 1; q = (q - 1) as EtchQuality) {
                    const n = Number(map[String(q)] ?? 0);
                    if (n > 0) resNodes.push(qualityMiniChip(q, `×${n}`));
                }
            } else {
                const q = Number(d.quality);
                if (q >= 1 && q <= 6) resNodes.push(qualityMiniChip(q as EtchQuality));
            }
            resNodes.push(el("span", "pe-hist-alloy ol-thin", {}, [`+${formatNumber(Number(d.alloy ?? ETCH_DISMANTLE_ALLOY))}`]));
            break;
        }
        case "inscribe": {
            typeText = t("etch.histTypeInscribe");
            if (d.batch) {
                const kinds = Number(d.kinds ?? 0);
                resNodes.push(
                    el("span", "pe-hist-txt", {}, [t("etch.histBatchInscribe", { kinds })]),
                    el("span", "pe-hist-meta", {}, [
                        t("etch.histInscribeStats", {
                            ok: Number(d.succeeded ?? 0),
                            lost: Number(d.lost ?? 0),
                            kept: Number(d.kept ?? 0),
                        }),
                    ]),
                );
                break;
            }
            const kind = String(d.kind ?? "") as WeaponId;
            const rarity = Number(d.rarity ?? 0);
            const name = WEAPON_BY_ID[kind] ? formatBarrelName(kind, rarity) : kind;
            // Legacy limited history rows before failure rolls omitted outcome counts.
            const legacyLimited = Boolean(d.limited) && d.succeeded === undefined && d.lost === undefined && d.kept === undefined;
            const ok = legacyLimited ? 1 : Number(d.succeeded ?? 0);
            const lost = legacyLimited ? 0 : Number(d.lost ?? 0);
            const kept = legacyLimited ? 0 : Number(d.kept ?? 0);
            const v = typeof d.variant === "string" ? ` · ${variantShortLabel(d.variant as CircuitVariant)}` : "";
            resNodes.push(
                el("span", "pe-hist-txt", { style: `color:${rarityTextColor(rarity as Rarity)}` }, [`${name}${v}`]),
                el("span", "pe-hist-meta", {}, [t("etch.histInscribeStats", { ok, lost, kept })]),
            );
            break;
        }
        default:
            resNodes.push(el("span", "pe-hist-txt", {}, [entry.action]));
            break;
    }

    return el("div", "pe-hist-row", {}, [
        el("span", "pe-hist-type ol-thin", {}, [typeText]),
        el("div", "pe-hist-res", {}, resNodes),
        el("span", "pe-hist-time", {}, [formatHistoryTime(entry.time)]),
    ]);
}

function formatHistoryTime(ms: number): string {
    if (!Number.isFinite(ms) || ms <= 0) return "";
    const dt = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

/** Programmable Barrels account panel: Etch, Barrels (list/reforge/merge/dismantle/edit), Inscribe. */
export class EtchPanel extends Panel {
    private tab: EtchTab;
    private subView: SubView = null;
    private account!: Account;

    private readonly tabBtns: Record<EtchTab, HTMLButtonElement>;
    private readonly tabsBar: HTMLElement;
    private readonly contentHost = el("div", "pe-content");

    // Etch tab state & views
    private readonly etchView = el("div", "pe-view pe-etch-view");
    private readonly essenceVal = el("span", "pe-ess-val ol-thin");
    private readonly pityText = el("span", "pe-pity ol-thin");
    private readonly etchOneBtn: HTMLButtonElement;
    private readonly etchTenBtn: HTMLButtonElement;
    private readonly etchResHead = el("span", "pe-etch-res-title ol-thin");
    private readonly etchEmptyRates = el("div", "pn-scroll pe-etch-empty-rates");
    private readonly etchStage = el("div", "pe-etch-stage", { hidden: true });
    private readonly etchGrid = el("div", "pe-etch-grid");
    private readonly etchDetailSlot = el("div", "pe-detail-slot", { "data-measure": "detail", hidden: true });
    private readonly etchDetailHost = el("div", "pe-detail-host");
    private readonly etchCells = new Map<string, { code: number; quality: EtchQuality; el: HTMLElement }>();
    private lastEtchResults: OwnedEtchedBarrel[] = [];
    private selectedEtchId: string | null = null;
    private etchBatchPop = false;

    // Barrels tab state & views
    private readonly barrelsView = el("div", "pe-view pe-barrels-view", { hidden: true });
    private readonly barrelCountEl = el("span", "pe-count ol-thin");
    private readonly sortWrap = el("div", "pe-dd");
    private readonly sortTxt = el("span", "pe-dd-txt");
    private readonly sortCaret = el("span", "pe-dd-caret", { "aria-hidden": "true" }, ["▾"]);
    private readonly sortBtn: HTMLButtonElement;
    private readonly sortMenu = el("div", "pe-dd-menu", { role: "listbox", hidden: true });
    private readonly sortOptBtns: HTMLButtonElement[] = [];
    private sortMenuOpen = false;
    private readonly mergeToggleBtn: HTMLButtonElement;
    private readonly batchToggleBtn: HTMLButtonElement;
    private readonly barrelBatchStrip = el("div", "pe-batch-strip", { hidden: true });
    private readonly barrelBatchChips = el("div", "pe-batch-chips");
    private readonly barrelBatchClearBtn: HTMLButtonElement;
    private readonly barrelsList = el("div", "pn-scroll pe-barrels-scroll");
    private readonly barrelsGrid = el("div", "pn-grid pe-barrels-grid");
    private readonly barrelsEmpty = el("div", "pe-empty");
    private readonly barrelsDetailSlot = el("div", "pe-detail-slot", { "data-measure": "detail" });
    private readonly barrelsDetailHost = el("div", "pe-detail-host");
    private readonly mergeView = el("div", "pe-merge-view", { hidden: true });
    private readonly barrelBatchView = el("div", "pe-batch-view", { hidden: true });
    private readonly barrelBatchSelEl = el("span", "pe-batch-sel ol-thin");
    private readonly barrelBatchSubEl = el("span", "pe-batch-sub ol-thin");
    private readonly batchDismantleBtn: HTMLButtonElement;
    private readonly batchMergeBtn: HTMLButtonElement;
    private readonly batchLockBtn: HTMLButtonElement;
    private readonly batchUnlockBtn: HTMLButtonElement;
    private readonly mergeStatus = el("span", "pe-merge-status ol-thin");
    private readonly mergeTargetEl = el("span", "pe-merge-target ol-thin");
    private readonly mergeSlotsWrap = el("div", "pe-merge-slots");
    private readonly mergeOutputSlot = el("div", "pe-merge-slot is-output");
    private readonly mergeRunBtn: HTMLButtonElement;
    private readonly mergeClearBtn: HTMLButtonElement;
    private readonly barrelCells = new Map<string, { code: number; quality: EtchQuality; el: HTMLElement }>();
    private readonly progTipEntries = new WeakMap<HTMLElement, ProgramEntry>();
    private sortKey: BarrelSortKey = "qualityDesc";
    private selectedBarrelId: string | null = null;
    private lastBarrelOrder: string[] = [];
    private mergeMode = false;
    private mergeSelected: string[] = [];
    private barrelBatchMode = false;
    private readonly barrelBatchSelected = new Set<string>();
    private barrelBatchAnchor: string | null = null;
    private barrelBatchNotice: { text: string; tone: "ok" | "warn" } | null = null;
    private autoCheckedPending = false;

    // Inscribe tab state & views
    private readonly inscribeView = el("div", "pe-view pe-inscribe-view", { hidden: true });
    private readonly insDetailSlot = el("div", "pe-detail-slot pe-ins-detail-slot", { "data-measure": "detail" });
    private readonly insSearch = el("input", "pn-search", {
        type: "search",
        maxlength: 24,
        autocomplete: "off",
        spellcheck: "false",
        enterkeyhint: "done",
    });
    private readonly insBatchToggleBtn: HTMLButtonElement;
    private readonly insBatchStrip = el("div", "pe-batch-strip", { hidden: true });
    private readonly insBatchChips = el("div", "pe-batch-chips");
    private readonly insBatchClearBtn: HTMLButtonElement;
    private readonly insElementBar: ReturnType<typeof createElementFilterBar>;
    private readonly insList = el("div", "pn-scroll pe-ins-list");
    private readonly insEmpty = el("p", "pn-empty ol-thin", { hidden: true });
    private readonly insRegularCells = new Map<string, HTMLElement>();
    private readonly insCaseCells = new Map<string, { wear: number; el: HTMLElement }>();
    private readonly insRaritySections = new Map<Rarity, { head: HTMLElement; grid: HTMLElement }>();
    private readonly insCaseSection: { head: HTMLElement; grid: HTMLElement };
    private insElement: ElementFilterValue = "all";
    private insTarget: InscribeTarget | null = null;
    private insLastDrawn = "";
    private insLastSummary: { summary: InscribeSummary; results: InscribeResultItem[] } | null = null;
    private insBatchMode = false;
    private readonly insBatchStacks = new Set<string>();
    private readonly insBatchCases = new Set<string>();
    private insFilteredRegulars: { kind: WeaponId; rarity: Rarity; total: number; avail: number }[] = [];

    // Subview overlay inside pn-body (rates / history / reforge compare)
    private readonly subHost = el("div", "pe-subhost", { hidden: true });
    private historyItems: EtchHistoryEntry[] | null = null;
    private historyLoading = false;

    public constructor(host: PanelHost, initialTab: EtchTab = "etch") {
        super("etch", host, "etch.title");
        this.tab = initialTab;

        const makeTab = (id: EtchTab, labelKey: "etch.tabEtch" | "etch.tabBarrels" | "etch.tabInscribe") =>
            button("pn-tab ol-thin", () => this.switchTab(id), [t(labelKey)]);
        this.tabBtns = {
            etch: makeTab("etch", "etch.tabEtch"),
            barrels: makeTab("barrels", "etch.tabBarrels"),
            inscribe: makeTab("inscribe", "etch.tabInscribe"),
        };
        for (const [id, btn] of Object.entries(this.tabBtns)) {
            btn.setAttribute("role", "tab");
            btn.dataset.etchTab = id;
        }
        this.tabsBar = el("div", "pn-tabs has-3 pe-tabs", { role: "tablist" }, [
            this.tabBtns.etch,
            this.tabBtns.barrels,
            this.tabBtns.inscribe,
        ]);

        // --- Etch tab DOM ---
        const etchTop = el("div", "pe-etch-top", {}, [
            el("div", "pe-ess-pill", {}, [icon(SILHOUETTES.essence, "pe-ess-ico"), this.essenceVal]),
            this.pityText,
        ]);
        this.etchOneBtn = button("ab ab-blue pe-etch-btn", () => {
            if (this.etchOneBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            void this.runEtch(1);
        }, [
            el("span", "ol-thin", {}, [t("etch.one")]),
            el("span", "pe-etch-cost ol-thin", {}, [
                icon(SILHOUETTES.essence, "pe-ess-ico-sm"),
                String(ETCH_ESSENCE_COST),
            ]),
        ]);
        this.etchTenBtn = button("ab ab-green pe-etch-btn", () => {
            if (this.etchTenBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            void this.runEtch(10);
        }, [
            el("span", "ol-thin", {}, [t("etch.ten")]),
            el("span", "pe-etch-cost ol-thin", {}, [
                icon(SILHOUETTES.essence, "pe-ess-ico-sm"),
                String(ETCH_ESSENCE_COST * 10),
            ]),
        ]);
        const etchActions = el("div", "pe-etch-actions", {}, [this.etchOneBtn, this.etchTenBtn]);
        const ratesBtn = button("ab ab-gray pe-btn-xs", () => this.openSubView("rates"), [t("etch.rates")]);
        const histBtn = button("ab ab-gray pe-btn-xs", () => this.openHistory(), [t("etch.history")]);
        const etchBar = el("div", "pe-etch-bar", {}, [
            this.etchResHead,
            el("div", "pe-etch-links", {}, [ratesBtn, histBtn]),
        ]);
        this.etchEmptyRates.append(buildRatesTable());
        this.etchStage.append(this.etchGrid);
        this.etchDetailSlot.append(this.etchDetailHost);
        this.etchView.append(etchTop, etchActions, etchBar, this.etchEmptyRates, this.etchStage, this.etchDetailSlot);

        this.etchGrid.addEventListener("click", ({ target }) => {
            const cell = target instanceof Element ? target.closest<HTMLElement>("[data-etched-id]") : null;
            if (!cell?.dataset.etchedId) return;
            this.selectedEtchId = cell.dataset.etchedId;
            if (this.isShortPanel()) {
                this.openSubView({ kind: "detail", barrelId: cell.dataset.etchedId });
                return;
            }
            this.drawEtchResults();
        });

        // --- Barrels tab DOM ---
        this.sortBtn = button("ab ab-gray pe-btn-xs pe-dd-btn", () => this.toggleSortMenu(), [
            this.sortTxt,
            this.sortCaret,
        ]);
        this.sortBtn.setAttribute("aria-haspopup", "listbox");
        this.sortBtn.setAttribute("aria-expanded", "false");
        this.sortBtn.setAttribute("aria-label", t("etch.sortLabel"));
        this.sortBtn.addEventListener("keydown", (e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (!this.sortMenuOpen) this.setSortMenuOpen(true);
                const idx = Math.max(0, SORT_OPTIONS.findIndex(([k]) => k === this.sortKey));
                this.sortOptBtns[idx]?.focus();
            }
        });
        for (let i = 0; i < SORT_OPTIONS.length; i++) {
            const [val, key] = SORT_OPTIONS[i];
            const opt = el("button", "pe-dd-opt ol-thin", {
                type: "button",
                role: "option",
                "aria-selected": String(val === this.sortKey),
            }, [t(key)]);
            noFocus(opt);
            opt.addEventListener("click", () => {
                this.sortKey = val;
                this.setSortMenuOpen(false);
                this.drawBarrels();
            });
            opt.addEventListener("keydown", (e) => {
                if (e.key === "ArrowDown") {
                    e.preventDefault();
                    this.sortOptBtns[(i + 1) % SORT_OPTIONS.length]?.focus();
                } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    this.sortOptBtns[(i + SORT_OPTIONS.length - 1) % SORT_OPTIONS.length]?.focus();
                } else if (e.key === "Home") {
                    e.preventDefault();
                    this.sortOptBtns[0]?.focus();
                } else if (e.key === "End") {
                    e.preventDefault();
                    this.sortOptBtns[SORT_OPTIONS.length - 1]?.focus();
                } else if (e.key === "Escape") {
                    e.preventDefault();
                    this.setSortMenuOpen(false);
                    this.sortBtn.focus();
                }
            });
            this.sortOptBtns.push(opt);
            this.sortMenu.append(opt);
        }
        this.sortWrap.append(this.sortBtn, this.sortMenu);
        this.syncSortDropdown();

        this.mergeToggleBtn = button("ab ab-gray pe-btn-xs pe-merge-toggle", () => this.toggleMergeMode(), [t("etch.mergeMode")]);
        this.batchToggleBtn = button("ab ab-gray pe-btn-xs pe-batch-toggle", () => this.toggleBarrelBatchMode(), [t("etch.batchMode")]);
        const barrelsTools = el("div", "pe-barrels-tools", {}, [
            this.barrelCountEl,
            this.sortWrap,
            this.mergeToggleBtn,
            this.batchToggleBtn,
        ]);

        this.barrelBatchClearBtn = button("ab ab-gray pe-btn-xs pe-batch-clear", () => {
            if (this.barrelBatchClearBtn.getAttribute("aria-disabled") === "true") return;
            this.barrelBatchSelected.clear();
            this.barrelBatchAnchor = null;
            this.barrelBatchNotice = null;
            this.drawBarrels();
        }, [t("etch.batchClear")]);
        this.barrelBatchStrip.append(this.barrelBatchChips, this.barrelBatchClearBtn);

        this.batchDismantleBtn = button("ab ab-red pe-btn-xs", () => {
            if (this.batchDismantleBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            this.askBatchDismantle();
        }, [t("etch.batchDismantleBtn")]);
        this.batchMergeBtn = button("ab ab-green pe-btn-xs", () => {
            if (this.batchMergeBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            this.askBatchMerge();
        }, [t("etch.batchMergeBtn")]);
        this.batchLockBtn = button("ab ab-gray pe-btn-xs", () => {
            if (this.batchLockBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            void this.runBatchLock(true);
        }, [t("etch.batchLockBtn")]);
        this.batchUnlockBtn = button("ab ab-gray pe-btn-xs", () => {
            if (this.batchUnlockBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            void this.runBatchLock(false);
        }, [t("etch.batchUnlockBtn")]);
        this.barrelBatchView.append(
            el("div", "pe-batch-head", {}, [this.barrelBatchSelEl, this.barrelBatchSubEl]),
            el("div", "pe-batch-actions", {}, [
                this.batchDismantleBtn,
                this.batchMergeBtn,
                this.batchLockBtn,
                this.batchUnlockBtn,
            ]),
        );

        this.mergeRunBtn = button("ab ab-green pe-btn-xs", () => {
            if (this.mergeRunBtn.getAttribute("aria-disabled") === "true") return;
            void this.runMerge();
        }, [t("etch.mergeRun")]);
        this.mergeClearBtn = button("ab ab-gray pe-btn-xs", () => {
            if (this.mergeClearBtn.getAttribute("aria-disabled") === "true") return;
            this.mergeSelected = [];
            this.drawBarrels();
        }, [t("etch.mergeClear")]);
        const mergeStage = el("div", "pe-merge-stage", {}, [
            this.mergeSlotsWrap,
            icon(SILHOUETTES.chevRight, "pe-merge-arrow"),
            this.mergeOutputSlot,
        ]);
        this.mergeView.append(
            el("div", "pe-merge-top", {}, [this.mergeStatus, this.mergeTargetEl]),
            el("div", "pe-merge-main", {}, [
                mergeStage,
                el("div", "pe-merge-actions", {}, [this.mergeClearBtn, this.mergeRunBtn]),
            ]),
        );

        this.barrelsEmpty.append(
            el("p", "pn-empty ol-thin", {}, [t("etch.barrelsEmpty")]),
            button("ab ab-gray pe-btn-xs", () => this.switchTab("etch"), [t("etch.goEtch")]),
        );
        this.barrelsDetailSlot.append(this.barrelsDetailHost, this.mergeView, this.barrelBatchView);
        this.barrelsView.append(barrelsTools, this.barrelBatchStrip, this.barrelsList, this.barrelsDetailSlot);

        this.barrelsList.addEventListener("click", (e) => {
            const cell = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-etched-id]") : null;
            if (!cell?.dataset.etchedId) return;
            this.onBarrelCellClick(cell.dataset.etchedId, e.shiftKey);
        });
        this.face.addEventListener("pointerdown", ({ target }) => {
            if (this.sortMenuOpen && !(target instanceof Element && this.sortWrap.contains(target))) {
                this.setSortMenuOpen(false);
            }
        });

        // --- Inscribe tab DOM ---
        setPlaceholder(this.insSearch, "");
        this.insSearch.setAttribute("aria-label", t("bag.search"));
        this.insSearch.addEventListener("input", () => this.drawInscribeGrid());
        this.insSearch.addEventListener("keydown", (e) => {
            if (e.key === "Enter" && !e.isComposing) this.insSearch.blur();
        });
        this.insBatchToggleBtn = button("ab ab-gray pe-btn-xs pe-batch-toggle", () => this.toggleInscribeBatchMode(), [t("etch.batchMode")]);
        this.insBatchClearBtn = button("ab ab-gray pe-btn-xs pe-batch-clear", () => {
            if (this.insBatchClearBtn.getAttribute("aria-disabled") === "true") return;
            this.insBatchStacks.clear();
            this.insBatchCases.clear();
            this.drawInscribe();
        }, [t("etch.batchClear")]);
        this.insBatchStrip.append(this.insBatchChips, this.insBatchClearBtn);
        this.insElementBar = createElementFilterBar(this.insElement, (next) => {
            this.insElement = next;
            this.drawInscribeGrid();
        });
        this.insCaseSection = {
            head: sectionHead(t("etch.caseSection"), "#ffd84d"),
            grid: el("div", "pn-grid pe-ins-grid"),
        };
        const insTools = el("div", "pe-ins-tools", {}, [
            createSearchField(this.insSearch),
            this.insBatchToggleBtn,
            this.insElementBar.root,
        ]);
        this.inscribeView.append(insTools, this.insBatchStrip, this.insList, this.insDetailSlot);

        this.contentHost.append(this.etchView, this.barrelsView, this.inscribeView);
        this.body.append(this.tabsBar, this.contentHost, this.subHost);

        // Tooltips for etched barrels, circuits, program chips, disabled reasons, and inscribable barrels
        this.describe(
            this.face,
            (target) => target.closest("[data-etched-id], [data-circuit-tip], [data-prog-chip], [data-disabled-tip], [data-ins-key], [data-ins-case]"),
            (cell) => this.tipFor(cell),
        );

        // Click delegation on inscribe list
        this.insList.addEventListener("click", ({ target }) => {
            const cell = target instanceof Element ? target.closest<HTMLElement>("[data-ins-key], [data-ins-case]") : null;
            if (!cell) return;
            if (this.insBatchMode) {
                this.onInscribeBatchCellClick(cell);
                if (isTouch()) this.tip.hide();
                return;
            }
            if (cell.dataset.insCase) {
                this.insTarget = { kind: "case", instanceId: cell.dataset.insCase };
            } else if (cell.dataset.insKey) {
                const [kind, rar] = cell.dataset.insKey.split(":");
                this.insTarget = { kind: "regular", weapon: kind as WeaponId, rarity: Number(rar) as Rarity };
            }
            if (this.isShortPanel()) {
                this.openSubView({ kind: "inscribeDetail" });
                return;
            }
            this.drawInscribeSelected();
            this.drawInscribeGrid();
            if (isTouch()) this.tip.hide();
        });

        this.syncTabButtons();
    }

    public get activeTab(): EtchTab {
        return this.tab;
    }

    public override escape(): boolean {
        if (super.escape()) return true;
        if (this.sortMenuOpen) {
            this.setSortMenuOpen(false);
            return true;
        }
        if (this.subView !== null) {
            this.closeSubView();
            return true;
        }
        if (this.tab === "barrels" && this.mergeMode) {
            this.toggleMergeMode(false);
            return true;
        }
        if (this.tab === "barrels" && this.barrelBatchMode) {
            this.toggleBarrelBatchMode(false);
            return true;
        }
        if (this.tab === "inscribe" && this.insBatchMode) {
            this.toggleInscribeBatchMode(false);
            return true;
        }
        if (this.tab === "inscribe" && (document.activeElement === this.insSearch || this.insSearch.value)) {
            this.insSearch.value = "";
            this.insSearch.blur();
            this.drawInscribeGrid();
            return true;
        }
        return false;
    }

    public override closed(): void {
        this.setSortMenuOpen(false);
        super.closed();
    }

    private isShortPanel(): boolean {
        return this.face.clientHeight > 0 && this.face.clientHeight <= SHORT_PANEL_MAX_H;
    }

    private activeReloadMul(): number {
        const active = this.account?.loadouts.find((l) => l.id === this.account.activeLoadout);
        const talents = active?.talents ?? this.account?.cores.find((c) => c.id === active?.unit)?.talents;
        return reloadMultiplierForTalents(talents);
    }

    private tipFor(cell: HTMLElement): Node[] | null {
        if (cell.dataset.disabledTip) {
            return [el("div", "pn-tip-text", {}, [cell.dataset.disabledTip])];
        }
        if (cell.dataset.progChip) {
            const entry = this.progTipEntries.get(cell);
            return entry ? programEntryTip(entry, this.activeReloadMul()) : null;
        }
        if (cell.dataset.etchedId && this.account) {
            const barrel = this.account.etched?.find((b) => b.id === cell.dataset.etchedId)
                ?? this.lastEtchResults.find((b) => b.id === cell.dataset.etchedId);
            if (!barrel) return null;
            const inUse = usedEtchedIds(this.account).has(barrel.id);
            const nodes = etchedBarrelTip(barrel, this.activeReloadMul(), { mounted: inUse });
            return appendEtchedStatusTips(nodes, {
                pending: Boolean(barrel.pendingStats?.length),
                inUse,
                locked: barrel.locked,
                blockReason: cell.dataset.mergeBlock || undefined,
            });
        }
        if (cell.dataset.circuitTip) {
            const def = circuit(cell.dataset.circuitTip);
            return def ? catalogCircuitTip(def, this.activeReloadMul()) : null;
        }
        if (cell.dataset.insCase && this.account) {
            const inst = this.account.weaponInstances?.find((x) => x.id === cell.dataset.insCase);
            if (!inst) return null;
            const nodes = barrelCircuitTip({ barrel: inst.kind, rarity: inst.rarity, wear: inst.wear }, 1, {
                statTrak: inst.statTrak,
                kills: inst.kills,
            });
            return nodes;
        }
        if (cell.dataset.insKey && this.account) {
            const [kind, rar] = cell.dataset.insKey.split(":");
            const rarity = Number(rar) as Rarity;
            const nodes = barrelTip(kind as WeaponId, rarity);
            const used = neededBarrels(this.account, kind as WeaponId, rarity);
            const have = this.account.barrels.find((b) => b.kind === kind && b.rarity === rarity)?.count ?? 0;
            const cStats = barrelCircuitStats(kind as WeaponId, rarity);
            nodes.push(
                el("div", "pe-tip-subhead ol-thin", {}, [t("etch.asCircuit")]),
                el("div", "pn-tip-stats", {}, [
                    tipStat(t("prog.tipShape"), shapeLabel(cStats.shape), "#c9d3e0"),
                    tipStat(t("prog.tipFp"), String(cStats.fp), "#ffc67d"),
                    tipStat(t("prog.tipMana"), String(cStats.mana), "#8fe4ff"),
                    tipStat(t("etch.inscribeAvail", { avail: Math.max(0, have - used), total: have }), "", "#8fd8ff"),
                ]),
            );
            return nodes;
        }
        return null;
    }

    private switchTab(next: EtchTab): void {
        if (this.tab === next && this.subView === null) return;
        this.tab = next;
        this.subView = null;
        this.setSortMenuOpen(false);
        this.tip.hide();
        this.syncTabButtons();
        if (this.account) {
            if (next === "barrels") this.checkPendingReforgeAutoOpen();
            this.drawActive();
        }
    }

    private syncTabButtons(): void {
        for (const id of ["etch", "barrels", "inscribe"] as const) {
            const active = this.tab === id;
            toggleClass(this.tabBtns[id], "is-active", active);
            this.tabBtns[id].setAttribute("aria-selected", String(active));
        }
        const subOpen = this.subView !== null;
        setShown(this.contentHost, !subOpen);
        setShown(this.subHost, subOpen);
        setShown(this.etchView, this.tab === "etch");
        setShown(this.barrelsView, this.tab === "barrels");
        setShown(this.inscribeView, this.tab === "inscribe");
        this.etchDetailSlot.toggleAttribute("data-measure", this.tab === "etch");
        if (this.tab === "etch") this.etchDetailSlot.dataset.measure = "detail";
        this.barrelsDetailSlot.toggleAttribute("data-measure", this.tab === "barrels");
        if (this.tab === "barrels") this.barrelsDetailSlot.dataset.measure = "detail";
        this.insDetailSlot.toggleAttribute("data-measure", this.tab === "inscribe");
        if (this.tab === "inscribe") this.insDetailSlot.dataset.measure = "detail";
    }

    private openSubView(view: SubView): void {
        this.subView = view;
        this.tip.hide();
        this.syncTabButtons();
        this.drawSubView();
    }

    private closeSubView(): void {
        this.subView = null;
        this.tip.hide();
        this.syncTabButtons();
        if (this.account) this.drawActive();
    }

    private checkPendingReforgeAutoOpen(): void {
        const pending = this.account?.etched?.find((b) => Boolean(b.pendingStats?.length));
        if (pending) {
            this.subView = { kind: "reforge", barrelId: pending.id };
            this.syncTabButtons();
            this.drawSubView();
        }
    }

    protected update(acct: Account): void {
        this.account = acct;
        // If a barrel has an unresolved reforge, resume directly on the comparison view when reopening the panel.
        if (!this.autoCheckedPending) {
            this.autoCheckedPending = true;
            const pending = acct.etched?.find((b) => Boolean(b.pendingStats?.length));
            if (pending) {
                this.tab = "barrels";
                this.subView = { kind: "reforge", barrelId: pending.id };
            }
        }
        // Keep barrel selections valid
        const validIds = new Set((acct.etched ?? []).map((b) => b.id));
        if (this.mergeSelected.length) {
            this.mergeSelected = this.mergeSelected.filter((id) => validIds.has(id));
        }
        for (const id of [...this.barrelBatchSelected]) {
            if (!validIds.has(id)) this.barrelBatchSelected.delete(id);
        }
        if (this.barrelBatchAnchor && !validIds.has(this.barrelBatchAnchor)) {
            this.barrelBatchAnchor = null;
        }
        // Keep inscribe batch selections valid (prune locked, mounted, or depleted entries)
        if (this.insBatchStacks.size) {
            for (const key of [...this.insBatchStacks]) {
                const [kind, rar] = key.split(":");
                const rarity = Number(rar) as Rarity;
                const have = acct.barrels.find((b) => b.kind === kind && b.rarity === rarity)?.count ?? 0;
                const used = neededBarrels(acct, kind as WeaponId, rarity);
                if (have - used <= 0) this.insBatchStacks.delete(key);
            }
        }
        if (this.insBatchCases.size) {
            const usedCase = usedCaseInstanceIds(acct);
            const okCases = new Set(
                (acct.weaponInstances ?? [])
                    .filter((i) => !i.locked && !usedCase.has(i.id) && isInscribableBarrel(i.kind))
                    .map((i) => i.id),
            );
            for (const id of [...this.insBatchCases]) {
                if (!okCases.has(id)) this.insBatchCases.delete(id);
            }
        }
        // If viewing a reforge comparison, detail, or merge results that were resolved/deleted elsewhere, sync or close
        if (this.subView && typeof this.subView === "object") {
            if (this.subView.kind === "reforge") {
                const targetId = this.subView.barrelId;
                const b = acct.etched?.find((x) => x.id === targetId);
                if (!b?.pendingStats?.length) this.subView = null;
            } else if (this.subView.kind === "detail") {
                const targetId = this.subView.barrelId;
                if (!validIds.has(targetId)) this.subView = null;
            } else if (this.subView.kind === "mergeResults") {
                const byId = new Map((acct.etched ?? []).map((b) => [b.id, b]));
                this.subView.results = this.subView.results
                    .map((b) => byId.get(b.id))
                    .filter((b): b is OwnedEtchedBarrel => Boolean(b));
                if (!this.subView.results.length) this.subView = null;
            }
        }
        this.syncTabButtons();
        if (this.subView !== null) this.drawSubView();
        else this.drawActive();
    }

    private drawActive(): void {
        if (this.tab === "etch") this.drawEtch();
        else if (this.tab === "barrels") this.drawBarrels();
        else this.drawInscribe();
    }

    // ==================== TAB 1: ETCH ====================

    private drawEtch(): void {
        const essence = this.account.essence ?? 0;
        const pity = this.account.etchPity ?? 0;
        const left = Math.max(1, ETCH_PITY_THRESHOLD - pity);
        setText(this.essenceVal, t("etch.balance", { count: essence }));
        setText(this.pityText, left <= 1 ? t("etch.pityNext") : t("etch.pityLeft", { count: left }));
        setActionDisabled(this.etchOneBtn, essence < ETCH_ESSENCE_COST ? t("etch.noEssence") : "", this.busy);
        setActionDisabled(this.etchTenBtn, essence < ETCH_ESSENCE_COST * 10 ? t("etch.noEssence") : "", this.busy);
        this.drawEtchResults();
    }

    private drawEtchResults(): void {
        // Keep lastEtchResults synced with live account state (locks, reforges, dismantles, programs)
        const liveById = new Map((this.account.etched ?? []).map((b) => [b.id, b]));
        this.lastEtchResults = this.lastEtchResults
            .map((b) => liveById.get(b.id))
            .filter((b): b is OwnedEtchedBarrel => Boolean(b));

        const hasResults = this.lastEtchResults.length > 0;
        setText(
            this.etchResHead,
            hasResults ? t("etch.resultsHead", { count: this.lastEtchResults.length }) : t("etch.tierOdds"),
        );
        setShown(this.etchEmptyRates, !hasResults);
        setShown(this.etchStage, hasResults);
        setShown(this.etchDetailSlot, hasResults);
        if (!hasResults) {
            this.selectedEtchId = null;
            this.etchBatchPop = false;
            return;
        }

        // Resolve selected result barrel (default to highest quality, then highest capacity)
        let selected = this.lastEtchResults.find((b) => b.id === this.selectedEtchId);
        if (!selected) {
            selected = this.lastEtchResults.reduce((best, cur) =>
                cur.quality > best.quality || (cur.quality === best.quality && cur.stats.capacity > best.stats.capacity)
                    ? cur
                    : best,
            );
            this.selectedEtchId = selected.id;
        }

        const usedSet = usedEtchedIds(this.account);
        const liveIds = new Set(this.lastEtchResults.map((b) => b.id));
        for (const [id, entry] of this.etchCells) {
            if (!liveIds.has(id)) {
                entry.el.remove();
                this.etchCells.delete(id);
            }
        }

        const popNow = this.etchBatchPop;
        this.etchBatchPop = false;
        toggleClass(this.etchGrid, "is-single-row", this.lastEtchResults.length <= 5);

        const desiredCells: HTMLElement[] = [];
        for (const barrel of this.lastEtchResults) {
            const code = etchedLookCode(barrel);
            let cached = this.etchCells.get(barrel.id);
            let cell: HTMLElement;
            if (cached && cached.code === code && cached.quality === barrel.quality) {
                cell = cached.el;
            } else {
                cell = createBarrelCell({ kind: "etched", rarity: 0, etched: barrel, named: true, pressable: true });
                cell.dataset.etchedId = barrel.id;
                setEtchedCellLabel(cell, barrel.quality);
                this.etchCells.set(barrel.id, { code, quality: barrel.quality, el: cell });
            }
            syncEtchedCellBadge(cell, {
                pending: Boolean(barrel.pendingStats?.length),
                inUse: usedSet.has(barrel.id),
                locked: barrel.locked,
            });
            const isSel = selected.id === barrel.id;
            toggleClass(cell, "is-selected", isSel);
            cell.setAttribute("aria-pressed", String(isSel));
            if (popNow) {
                toggleClass(cell, "is-pop", false);
                void cell.offsetWidth;
                toggleClass(cell, "is-pop", true);
            }
            desiredCells.push(cell);
        }
        syncChildren(this.etchGrid, desiredCells);
        // Primary button is blue here so Etch ×10 remains the sole green primary button in this view (43-ui-style §3.1)
        this.etchDetailHost.replaceChildren(this.buildBarrelDetail(selected));
    }

    private async runEtch(count: 1 | 10): Promise<void> {
        const res = await this.submit("etch", { count });
        if (!res) return;
        const results = Array.isArray(res.results) ? (res.results as OwnedEtchedBarrel[]) : [];
        this.lastEtchResults = results;
        this.selectedEtchId = null;
        this.etchBatchPop = true;
        this.markAccountSeen(res.account);
        this.account = res.account;
        this.drawEtch();
    }

    private async openHistory(): Promise<void> {
        this.historyItems = null;
        this.historyLoading = true;
        this.openSubView("history");
        try {
            this.historyItems = await requestEtchHistory(60);
        } catch (err) {
            this.say(err);
            this.historyItems = [];
        } finally {
            this.historyLoading = false;
            if (this.subView === "history") this.drawSubView();
        }
    }

    // ==================== SHARED BARREL DETAIL & PROGRAM ICONS ====================

    private buildProgramIconRow(program: readonly ProgramEntry[]): HTMLElement {
        const row = el("div", "pe-prog-row");
        if (!program.length) {
            row.append(el("span", "pe-prog-empty", {}, [t("etch.emptyProgram")]));
            return row;
        }
        const faceW = this.face.clientWidth || 350;
        const maxShow = faceW < 310 ? 7 : faceW < 380 ? 10 : 12;
        const shown = program.slice(0, maxShow);
        for (const entry of shown) {
            if ("circuit" in entry) {
                const def = circuit(entry.circuit);
                if (!def) continue;
                const bg = CATALOG_CATEGORY_COLORS[circuitCategory(def)];
                const chip = el("span", "pe-prog-chip", {
                    style: `background:${bg};border-color:${shade(bg)}`,
                    "data-circuit-tip": def.id,
                }, [circuitIcon(def, "pe-prog-ico")]);
                row.append(chip);
            } else {
                const bg = RARITIES[entry.rarity]?.color ?? "#7eef6d";
                const canvas = el("canvas", "pe-prog-ico", { "aria-hidden": "true" });
                drawWhenSeen(canvas, (size) => {
                    drawWeaponIcon(canvas, entry.barrel, entry.rarity, Math.max(20, size), undefined, false, entry.wear);
                });
                const chip = el("span", "pe-prog-chip is-barrel", {
                    style: `background:${bg};border-color:${shade(bg)}`,
                    "data-prog-chip": "1",
                }, [canvas]);
                this.progTipEntries.set(chip, entry);
                row.append(chip);
            }
        }
        if (program.length > maxShow) {
            row.append(el("span", "pe-prog-more ol-thin", {}, [`+${program.length - maxShow}`]));
        }
        return row;
    }

    private buildBarrelDetail(barrel: OwnedEtchedBarrel): HTMLElement {
        const usedSet = usedEtchedIds(this.account);
        const inUse = usedSet.has(barrel.id);
        const pendingList = barrel.pendingStats;
        const hasPending = Boolean(pendingList?.length);
        const essence = this.account.essence ?? 0;
        const canReforgeEssence = essence >= ETCH_REFORGE_ESSENCE_COST;
        const reforgeTenCost = ETCH_REFORGE_ESSENCE_COST * ETCH_REFORGE_BATCH_COUNT;
        const canReforgeTen = essence >= reforgeTenCost;
        const usedFp = programFP(barrel.program);

        const statuses: HTMLElement[] = [];
        if (hasPending) statuses.push(el("span", "pe-det-tag is-pending ol-thin", {}, [t("etch.pendingBadge")]));
        if (inUse) statuses.push(el("span", "pe-det-tag is-use ol-thin", {}, [t("etch.inUse")]));
        if (barrel.locked) statuses.push(el("span", "pe-det-tag is-lock ol-thin", {}, [t("etch.locked")]));

        const head = el("div", "pe-det-head", {}, [
            el("div", "pe-det-title", {}, [
                el("span", "pe-det-q ol-thin", { style: `color:${ETCH_QUALITY_TEXT[barrel.quality]}` }, [
                    etchQualityLabel(barrel.quality),
                ]),
                ...statuses,
            ]),
        ]);

        const editBtn = button("ab ab-gray pe-btn-xs pe-det-btn-main", () => {
            if (editBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            this.host.openProgramEditor?.(barrel.id);
        }, [t("etch.editBtn")]);

        const lockBtn = button("ab ab-gray pe-btn-xs", () => {
            if (lockBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            void this.runLock(barrel.id, !barrel.locked);
        }, [t(barrel.locked ? "etch.unlock" : "etch.lock")]);
        setActionDisabled(lockBtn, "", this.busy);

        const actionBtns: HTMLButtonElement[] = [editBtn, lockBtn];
        if (hasPending) {
            const count = pendingList!.length;
            const cmpBtn = button("ab ab-blue pe-btn-xs", () => {
                if (this.busy) return;
                this.openSubView({ kind: "reforge", barrelId: barrel.id });
            }, [count > 1 ? t("etch.compareCount", { count }) : t("etch.compareShort")]);
            setActionDisabled(cmpBtn, "", this.busy);
            actionBtns.push(cmpBtn);
        } else {
            const reforgeReason = canReforgeEssence ? "" : t("etch.reasonNoEssence");
            const reforgeBtn = button("ab ab-gray pe-btn-xs", () => {
                if (reforgeBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
                void this.runReforge(barrel.id, 1);
            }, [t("etch.reforgeShort", { cost: ETCH_REFORGE_ESSENCE_COST })]);
            setActionDisabled(reforgeBtn, reforgeReason, this.busy);

            const reforgeTenReason = canReforgeTen ? "" : t("etch.reasonNeedEssence", { cost: reforgeTenCost });
            const reforgeTenBtn = button("ab ab-blue pe-btn-xs", () => {
                if (reforgeTenBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
                void this.runReforge(barrel.id, ETCH_REFORGE_BATCH_COUNT);
            }, [t("etch.reforgeTenShort")]);
            setActionDisabled(reforgeTenBtn, reforgeTenReason, this.busy);
            if (!reforgeTenReason) reforgeTenBtn.title = t("etch.cost", { cost: reforgeTenCost });
            actionBtns.push(reforgeBtn, reforgeTenBtn);
        }

        const dismantleReason = barrel.locked
            ? t("etch.reasonLocked")
            : inUse
              ? t("etch.reasonInUse")
              : hasPending
                ? t("etch.reasonPending")
                : "";
        const dismantleBtn = button("ab ab-red pe-btn-xs", () => {
            if (dismantleBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            this.askDismantle(barrel);
        }, [t("etch.dismantle")]);
        setActionDisabled(dismantleBtn, dismantleReason, this.busy);
        actionBtns.push(dismantleBtn);

        return el("div", "pe-detail", {}, [
            head,
            renderStatsGrid(barrel.stats, usedFp),
            this.buildProgramIconRow(barrel.program),
            el("div", "pe-det-actions", {}, actionBtns),
        ]);
    }

    private refreshAfterMutation(): void {
        if (this.subView !== null) {
            if (typeof this.subView === "object" && this.subView.kind === "detail") {
                const exists = this.account.etched?.some((b) => b.id === (this.subView as { barrelId: string }).barrelId);
                if (!exists) {
                    this.closeSubView();
                    return;
                }
            } else if (typeof this.subView === "object" && this.subView.kind === "mergeResults") {
                const byId = new Map((this.account.etched ?? []).map((b) => [b.id, b]));
                this.subView.results = this.subView.results
                    .map((b) => byId.get(b.id))
                    .filter((b): b is OwnedEtchedBarrel => Boolean(b));
                if (!this.subView.results.length) {
                    this.closeSubView();
                    return;
                }
            }
            this.drawSubView();
            return;
        }
        this.drawActive();
    }

    // ==================== TAB 2: BARRELS ====================

    private syncSortDropdown(): void {
        const cur = SORT_OPTIONS.find(([k]) => k === this.sortKey) ?? SORT_OPTIONS[0];
        setText(this.sortTxt, t(cur[1]));
        setText(this.sortCaret, this.sortMenuOpen ? "▴" : "▾");
        toggleClass(this.sortBtn, "ab-blue", this.sortMenuOpen);
        toggleClass(this.sortBtn, "ab-gray", !this.sortMenuOpen);
        this.sortBtn.setAttribute("aria-expanded", String(this.sortMenuOpen));
        setShown(this.sortMenu, this.sortMenuOpen);
        for (let i = 0; i < SORT_OPTIONS.length; i++) {
            const active = SORT_OPTIONS[i][0] === this.sortKey;
            const btn = this.sortOptBtns[i];
            if (!btn) continue;
            toggleClass(btn, "is-active", active);
            btn.setAttribute("aria-selected", String(active));
        }
    }

    private setSortMenuOpen(open: boolean): void {
        if (this.sortMenuOpen === open) return;
        this.sortMenuOpen = open;
        this.syncSortDropdown();
    }

    private toggleSortMenu(): void {
        this.setSortMenuOpen(!this.sortMenuOpen);
    }

    private toggleMergeMode(force?: boolean): void {
        const next = force !== undefined ? force : !this.mergeMode;
        if (next && (this.account?.etched?.length ?? 0) < ETCH_MERGE_COUNT) return;
        if (next && this.barrelBatchMode) this.toggleBarrelBatchMode(false);
        this.mergeMode = next;
        this.mergeSelected = [];
        this.setSortMenuOpen(false);
        toggleClass(this.mergeToggleBtn, "ab-blue", next);
        toggleClass(this.mergeToggleBtn, "ab-gray", !next);
        setText(this.mergeToggleBtn, t(next ? "etch.mergeCancel" : "etch.mergeMode"));
        if (this.account) this.drawBarrels();
    }

    private toggleBarrelBatchMode(force?: boolean): void {
        const next = force !== undefined ? force : !this.barrelBatchMode;
        if (next && !(this.account?.etched?.length)) return;
        if (next && this.mergeMode) this.toggleMergeMode(false);
        this.barrelBatchMode = next;
        this.barrelBatchSelected.clear();
        this.barrelBatchAnchor = null;
        this.barrelBatchNotice = null;
        this.setSortMenuOpen(false);
        toggleClass(this.batchToggleBtn, "ab-blue", next);
        toggleClass(this.batchToggleBtn, "ab-gray", !next);
        setText(this.batchToggleBtn, t(next ? "etch.batchDone" : "etch.batchMode"));
        setShown(this.barrelBatchStrip, next);
        if (this.account) this.drawBarrels();
    }

    private mergeBlockReason(
        barrel: OwnedEtchedBarrel,
        inUse: boolean,
        hasPending: boolean,
        mergeQuality: EtchQuality | null,
    ): string {
        if (barrel.quality >= 6) return t("etch.mergeMaxTier");
        if (barrel.locked) return t("etch.reasonLocked");
        if (inUse) return t("etch.reasonInUse");
        if (hasPending) return t("etch.reasonPending");
        if (mergeQuality !== null && barrel.quality !== mergeQuality) return t("etch.mergeDiffTier");
        return "";
    }

    private onBarrelCellClick(id: string, shiftKey = false): void {
        const list = this.account?.etched ?? [];
        const barrel = list.find((b) => b.id === id);
        if (!barrel) return;
        if (this.barrelBatchMode) {
            this.barrelBatchNotice = null;
            if (shiftKey && this.barrelBatchAnchor && this.lastBarrelOrder.includes(this.barrelBatchAnchor)) {
                const a = this.lastBarrelOrder.indexOf(this.barrelBatchAnchor);
                const b = this.lastBarrelOrder.indexOf(id);
                if (a >= 0 && b >= 0) {
                    const [lo, hi] = a <= b ? [a, b] : [b, a];
                    for (let i = lo; i <= hi; i++) this.barrelBatchSelected.add(this.lastBarrelOrder[i]);
                    this.barrelBatchAnchor = id;
                    this.drawBarrels();
                    return;
                }
            }
            if (this.barrelBatchSelected.has(id)) this.barrelBatchSelected.delete(id);
            else this.barrelBatchSelected.add(id);
            this.barrelBatchAnchor = id;
            this.drawBarrels();
            return;
        }
        if (this.mergeMode) {
            const idx = this.mergeSelected.indexOf(id);
            if (idx >= 0) {
                this.mergeSelected.splice(idx, 1);
                this.drawBarrels();
                return;
            }
            const usedSet = usedEtchedIds(this.account);
            const mergeQuality = this.mergeSelected.length
                ? list.find((b) => b.id === this.mergeSelected[0])?.quality ?? null
                : null;
            const blockReason = this.mergeBlockReason(barrel, usedSet.has(id), Boolean(barrel.pendingStats?.length), mergeQuality);
            if (blockReason || this.mergeSelected.length >= ETCH_MERGE_COUNT) return;
            this.mergeSelected.push(id);
            this.drawBarrels();
            return;
        }
        this.selectedBarrelId = id;
        if (this.isShortPanel()) {
            this.openSubView({ kind: "detail", barrelId: id });
            return;
        }
        this.drawBarrels();
    }

    private resolveSelectedBarrel(list: readonly OwnedEtchedBarrel[]): OwnedEtchedBarrel | null {
        if (!list.length) {
            this.selectedBarrelId = null;
            return null;
        }
        if (this.selectedBarrelId) {
            const existing = list.find((b) => b.id === this.selectedBarrelId);
            if (existing) return existing;
            const prevIdx = this.lastBarrelOrder.indexOf(this.selectedBarrelId);
            if (prevIdx >= 0) {
                const pick = list[Math.min(prevIdx, list.length - 1)];
                this.selectedBarrelId = pick.id;
                return pick;
            }
        }
        this.selectedBarrelId = list[0].id;
        return list[0];
    }

    private getBarrelCell(barrel: OwnedEtchedBarrel): HTMLElement {
        const code = etchedLookCode(barrel);
        const existing = this.barrelCells.get(barrel.id);
        if (existing && existing.code === code && existing.quality === barrel.quality) {
            return existing.el;
        }
        const cell = createBarrelCell({ kind: "etched", rarity: 0, etched: barrel, named: true, pressable: true });
        cell.dataset.etchedId = barrel.id;
        setEtchedCellLabel(cell, barrel.quality);
        this.barrelCells.set(barrel.id, { code, quality: barrel.quality, el: cell });
        return cell;
    }

    private drawMergeView(list: readonly OwnedEtchedBarrel[]): void {
        const selectedBarrels = this.mergeSelected
            .map((id) => list.find((b) => b.id === id))
            .filter((b): b is OwnedEtchedBarrel => Boolean(b));
        const first = selectedBarrels[0];
        setText(
            this.mergeStatus,
            selectedBarrels.length ? t("etch.mergePick", { count: selectedBarrels.length }) : t("etch.mergeHint"),
        );
        const nextQ = first && first.quality < 6 ? ((first.quality + 1) as EtchQuality) : null;
        setText(this.mergeTargetEl, nextQ ? t("etch.mergeTarget", { quality: etchQualityLabel(nextQ) }) : "");

        const slotNodes: HTMLElement[] = [];
        for (let i = 0; i < ETCH_MERGE_COUNT; i++) {
            const picked = selectedBarrels[i];
            if (picked) {
                const mini = createBarrelCell({
                    kind: "etched",
                    rarity: 0,
                    etched: picked,
                    named: false,
                    pressable: true,
                    extraClass: "pe-merge-mini",
                });
                mini.dataset.etchedId = picked.id;
                mini.setAttribute("aria-label", etchQualityLabel(picked.quality));
                mini.addEventListener("click", () => {
                    const idx = this.mergeSelected.indexOf(picked.id);
                    if (idx >= 0) {
                        this.mergeSelected.splice(idx, 1);
                        this.drawBarrels();
                    }
                });
                slotNodes.push(el("div", "pe-merge-slot is-filled", {}, [mini]));
            } else {
                slotNodes.push(el("div", "pe-merge-slot is-empty", { "aria-hidden": "true" }));
            }
        }
        this.mergeSlotsWrap.replaceChildren(...slotNodes);

        if (nextQ) {
            const bg = ETCH_QUALITY_COLOR[nextQ];
            this.mergeOutputSlot.className = "pe-merge-slot is-output is-ready";
            this.mergeOutputSlot.style.background = bg;
            this.mergeOutputSlot.style.borderColor = shade(bg);
            this.mergeOutputSlot.replaceChildren(
                el("span", "pe-merge-out-rom ol-thin", {}, [ETCH_QUALITY_ROMAN[nextQ]]),
            );
        } else {
            this.mergeOutputSlot.className = "pe-merge-slot is-output";
            this.mergeOutputSlot.style.background = "";
            this.mergeOutputSlot.style.borderColor = "";
            this.mergeOutputSlot.replaceChildren(el("span", "pe-merge-out-q", {}, ["?"]));
        }

        setActionDisabled(this.mergeClearBtn, "", this.mergeSelected.length === 0);
        setActionDisabled(this.mergeRunBtn, "", this.busy || this.mergeSelected.length !== ETCH_MERGE_COUNT);
    }

    private analyzeBarrelBatch(list: readonly OwnedEtchedBarrel[], usedSet: ReadonlySet<string>) {
        const selected = list.filter((b) => this.barrelBatchSelected.has(b.id));
        const dismantleEligible: OwnedEtchedBarrel[] = [];
        const dismantleSkipped: EtchBatchSkipCounts = { locked: 0, inUse: 0, pendingReforge: 0 };
        const mergeEligible: OwnedEtchedBarrel[] = [];
        const mergeSkipped: EtchBatchSkipCounts = { locked: 0, inUse: 0, pendingReforge: 0, maxQuality: 0, remainder: 0 };
        let unlockedCount = 0;
        let lockedCount = 0;

        for (const b of selected) {
            if (b.locked) lockedCount++;
            else unlockedCount++;

            const hasPending = Boolean(b.pendingStats?.length);
            const inUse = usedSet.has(b.id);
            const block: "locked" | "pendingReforge" | "inUse" | null = b.locked
                ? "locked"
                : hasPending
                  ? "pendingReforge"
                  : inUse
                    ? "inUse"
                    : null;

            if (block) {
                dismantleSkipped[block]++;
            } else {
                dismantleEligible.push(b);
            }

            if (b.quality >= 6) {
                mergeSkipped.maxQuality = (mergeSkipped.maxQuality ?? 0) + 1;
            } else if (block) {
                mergeSkipped[block]++;
            } else {
                mergeEligible.push(b);
            }
        }

        const mergePlan = planEtchBatchMerge(mergeEligible);
        mergeSkipped.remainder = mergePlan.remainder.length;
        return {
            selected,
            dismantleEligible,
            dismantleSkipped,
            mergePlan,
            mergeSkipped,
            unlockedCount,
            lockedCount,
        };
    }

    private drawBarrelBatchStrip(list: readonly OwnedEtchedBarrel[]): void {
        const chips: HTMLElement[] = [];
        for (let q = 1 as EtchQuality; q <= 6; q = (q + 1) as EtchQuality) {
            const ofTier = list.filter((b) => b.quality === q);
            if (!ofTier.length) continue;
            const allSelected = ofTier.every((b) => this.barrelBatchSelected.has(b.id));
            const chip = el("button", `pe-batch-chip ol-thin${allSelected ? " is-active" : ""}`, {
                type: "button",
                "aria-pressed": String(allSelected),
                style: `--chip-c:${ETCH_QUALITY_COLOR[q]};color:${allSelected ? "#ffffff" : ETCH_QUALITY_TEXT[q]}`,
            }, [`${ETCH_QUALITY_ROMAN[q]}·${ofTier.length}`]);
            noFocus(chip);
            chip.addEventListener("click", () => {
                this.barrelBatchNotice = null;
                if (allSelected) {
                    for (const b of ofTier) this.barrelBatchSelected.delete(b.id);
                } else {
                    for (const b of ofTier) this.barrelBatchSelected.add(b.id);
                }
                this.drawBarrels();
            });
            chips.push(chip);
        }
        this.barrelBatchChips.replaceChildren(...chips);
        setActionDisabled(this.barrelBatchClearBtn, "", this.barrelBatchSelected.size === 0 || this.busy);
    }

    private drawBarrelBatchView(list: readonly OwnedEtchedBarrel[], usedSet: ReadonlySet<string>): void {
        this.drawBarrelBatchStrip(list);
        const info = this.analyzeBarrelBatch(list, usedSet);
        const selCount = info.selected.length;

        setText(
            this.barrelBatchSelEl,
            selCount > 0 ? t("etch.batchSelected", { count: selCount }) : t("etch.batchHint"),
        );

        const skipDismantle = formatSkipBreakdown(info.dismantleSkipped);
        if (this.barrelBatchNotice) {
            setText(this.barrelBatchSubEl, this.barrelBatchNotice.text);
            toggleClass(this.barrelBatchSubEl, "is-ok", this.barrelBatchNotice.tone === "ok");
            toggleClass(this.barrelBatchSubEl, "is-warn", this.barrelBatchNotice.tone === "warn");
        } else if (skipDismantle.total > 0) {
            setText(this.barrelBatchSubEl, t("etch.batchSkipInline", { count: skipDismantle.total, reasons: skipDismantle.text }));
            toggleClass(this.barrelBatchSubEl, "is-ok", false);
            toggleClass(this.barrelBatchSubEl, "is-warn", true);
        } else {
            setText(this.barrelBatchSubEl, "");
            toggleClass(this.barrelBatchSubEl, "is-ok", false);
            toggleClass(this.barrelBatchSubEl, "is-warn", false);
        }

        const alloyGain = info.dismantleEligible.length * ETCH_DISMANTLE_ALLOY;
        setText(
            this.batchDismantleBtn,
            alloyGain > 0
                ? t("etch.batchDismantleAlloy", { alloy: formatCompactAlloy(alloyGain) })
                : t("etch.batchDismantleBtn"),
        );
        const dismantleReason = selCount === 0
            ? t("etch.batchNeedSelect")
            : info.dismantleEligible.length === 0
              ? t("etch.batchNoneEligible")
              : "";
        setActionDisabled(this.batchDismantleBtn, dismantleReason, this.busy);

        const mergeCreated = info.mergePlan.totalCreated;
        setText(
            this.batchMergeBtn,
            mergeCreated > 0
                ? t("etch.batchMergeCount", { count: mergeCreated })
                : t("etch.batchMergeBtn"),
        );
        const mergeReason = selCount === 0
            ? t("etch.batchNeedSelect")
            : mergeCreated === 0
              ? t("etch.batchNeedThree")
              : "";
        setActionDisabled(this.batchMergeBtn, mergeReason, this.busy);

        const lockReason = selCount === 0
            ? t("etch.batchNeedSelect")
            : info.unlockedCount === 0
              ? t("etch.batchNoneToLock")
              : "";
        setActionDisabled(this.batchLockBtn, lockReason, this.busy);

        const unlockReason = selCount === 0
            ? t("etch.batchNeedSelect")
            : info.lockedCount === 0
              ? t("etch.batchNoneToUnlock")
              : "";
        setActionDisabled(this.batchUnlockBtn, unlockReason, this.busy);
    }

    private drawBarrels(): void {
        const list = sortEtchedBarrels(this.account.etched ?? [], this.sortKey);
        setText(this.barrelCountEl, t("etch.barrelCount", { count: list.length }));
        this.syncSortDropdown();
        const canMerge = list.length >= ETCH_MERGE_COUNT;
        setActionDisabled(this.mergeToggleBtn, "", !canMerge && !this.mergeMode);
        setActionDisabled(this.batchToggleBtn, "", list.length === 0 && !this.barrelBatchMode);

        if (!list.length) {
            if (this.mergeMode) this.toggleMergeMode(false);
            if (this.barrelBatchMode) this.toggleBarrelBatchMode(false);
            this.selectedBarrelId = null;
            this.lastBarrelOrder = [];
            setShown(this.barrelBatchStrip, false);
            syncChildren(this.barrelsList, [this.barrelsEmpty]);
            this.barrelsDetailHost.replaceChildren(
                el("div", "pe-detail-empty", {}, [t("etch.barrelsEmpty")]),
            );
            return;
        }

        const selectedBarrel = this.resolveSelectedBarrel(list);
        this.lastBarrelOrder = list.map((b) => b.id);

        const usedSet = usedEtchedIds(this.account);
        const mergeQuality = this.mergeSelected.length
            ? list.find((b) => b.id === this.mergeSelected[0])?.quality ?? null
            : null;
        const liveIds = new Set(list.map((b) => b.id));
        for (const [id, entry] of this.barrelCells) {
            if (!liveIds.has(id)) {
                entry.el.remove();
                this.barrelCells.delete(id);
            }
        }

        const desiredCells: HTMLElement[] = [];
        for (const barrel of list) {
            const cell = this.getBarrelCell(barrel);
            const inUse = usedSet.has(barrel.id);
            const hasPending = Boolean(barrel.pendingStats?.length);
            syncEtchedCellBadge(cell, { pending: hasPending, inUse, locked: barrel.locked });

            if (this.barrelBatchMode) {
                const picked = this.barrelBatchSelected.has(barrel.id);
                toggleClass(cell, "is-selected", picked);
                toggleClass(cell, "is-idle", false);
                cell.setAttribute("aria-pressed", String(picked));
                cell.removeAttribute("aria-disabled");
                delete cell.dataset.mergeBlock;
            } else if (this.mergeMode) {
                const picked = this.mergeSelected.includes(barrel.id);
                const blockReason = this.mergeBlockReason(barrel, inUse, hasPending, mergeQuality);
                const blocked = Boolean(blockReason) || (!picked && this.mergeSelected.length >= ETCH_MERGE_COUNT);
                toggleClass(cell, "is-selected", picked);
                toggleClass(cell, "is-idle", blocked);
                cell.setAttribute("aria-pressed", String(picked));
                cell.setAttribute("aria-disabled", String(blocked));
                if (blockReason) cell.dataset.mergeBlock = blockReason;
                else delete cell.dataset.mergeBlock;
            } else {
                const isSel = selectedBarrel?.id === barrel.id;
                toggleClass(cell, "is-selected", isSel);
                toggleClass(cell, "is-idle", false);
                cell.setAttribute("aria-pressed", String(isSel));
                cell.removeAttribute("aria-disabled");
                delete cell.dataset.mergeBlock;
            }
            desiredCells.push(cell);
        }

        syncChildren(this.barrelsGrid, desiredCells);
        syncChildren(this.barrelsList, [this.barrelsGrid]);

        setShown(this.barrelBatchStrip, this.barrelBatchMode);
        toggleClass(this.barrelsDetailSlot, "is-merge", this.mergeMode);
        toggleClass(this.barrelsDetailSlot, "is-batch", this.barrelBatchMode);
        setShown(this.barrelsDetailHost, !this.mergeMode && !this.barrelBatchMode);
        setShown(this.mergeView, this.mergeMode);
        setShown(this.barrelBatchView, this.barrelBatchMode);
        if (this.barrelBatchMode) {
            this.drawBarrelBatchView(list, usedSet);
        } else if (this.mergeMode) {
            this.drawMergeView(list);
        } else if (selectedBarrel) {
            this.barrelsDetailHost.replaceChildren(this.buildBarrelDetail(selectedBarrel));
        }
    }

    private async runBusy<T>(fn: () => Promise<T>): Promise<T | null> {
        if (this.busy) return null;
        this.busy = true;
        try {
            return await fn();
        } catch (err) {
            this.say(err);
            return null;
        } finally {
            this.busy = false;
        }
    }

    private async runLock(id: string, locked: boolean): Promise<void> {
        const res = await this.submit("etch-lock", { id, locked });
        if (!res) return;
        this.markAccountSeen(res.account);
        this.account = res.account;
        this.refreshAfterMutation();
    }

    private async runReforge(id: string, count: 1 | 10 = 1): Promise<void> {
        const body = count === 1 ? { id } : { id, count };
        const res = await this.submit("etch-reforge", body);
        if (!res) return;
        this.markAccountSeen(res.account);
        this.account = res.account;
        this.openSubView({ kind: "reforge", barrelId: id });
    }

    private async runReforgePick(barrel: OwnedEtchedBarrel, pick: "new" | "old", index = 0): Promise<void> {
        const candidates = barrel.pendingStats ?? [];
        const chosen = pick === "new" ? candidates[index] : undefined;
        const proceed = async () => {
            const body = pick === "new" && candidates.length > 1
                ? { id: barrel.id, pick, index }
                : { id: barrel.id, pick };
            const res = await this.submit("etch-reforge-pick", body);
            if (!res) return;
            this.markAccountSeen(res.account);
            this.account = res.account;
            this.closeSubView();
            this.flashInfo(
                res.programCleared
                    ? t("etch.reforgeCleared")
                    : t(pick === "new" ? "etch.reforgeApplied" : "etch.reforgeKept"),
            );
        };
        if (pick === "new" && chosen) {
            const used = programFP(barrel.program);
            if (used > chosen.capacity) {
                confirmDialog(
                    {
                        title: t("etch.reforgeClearTitle"),
                        text: t("etch.reforgeClearBody", {
                            newCap: chosen.capacity,
                            used,
                        }),
                        ok: candidates.length > 1 ? t("etch.useOption", { idx: index + 1 }) : t("etch.useNew"),
                        cancel: t("inventory.cancel"),
                        tone: "danger",
                    },
                    () => void proceed(),
                );
                return;
            }
        }
        await proceed();
    }

    private async runMerge(): Promise<void> {
        if (this.mergeSelected.length !== ETCH_MERGE_COUNT) return;
        const ids = [...this.mergeSelected];
        const res = await this.submit("etch-merge", { ids });
        if (!res) return;
        this.markAccountSeen(res.account);
        this.account = res.account;
        this.mergeSelected = [];
        this.toggleMergeMode(false);
        const created = res.result as OwnedEtchedBarrel | undefined;
        if (created) this.flashInfo(t("etch.mergeDone", { quality: etchQualityLabel(created.quality) }));
    }

    private askBatchDismantle(): void {
        const list = this.account.etched ?? [];
        const usedSet = usedEtchedIds(this.account);
        const info = this.analyzeBarrelBatch(list, usedSet);
        if (!info.dismantleEligible.length) return;

        const byQ = new Map<EtchQuality, number>();
        let withCircuits = 0;
        let hasHighTier = false;
        for (const b of info.dismantleEligible) {
            byQ.set(b.quality, (byQ.get(b.quality) ?? 0) + 1);
            if (b.quality >= 5) hasHighTier = true;
            if (b.program.some((e) => "barrel" in e)) withCircuits++;
        }

        const bodyNodes: HTMLElement[] = [];
        if (hasHighTier) {
            bodyNodes.push(el("div", "pe-dialog-warn", {}, [t("etch.batchHighTierWarn")]));
        }
        const rows: HTMLElement[] = [];
        for (let q = 6 as EtchQuality; q >= 1; q = (q - 1) as EtchQuality) {
            const c = byQ.get(q);
            if (!c) continue;
            rows.push(el("div", `pe-dialog-row${q >= 5 ? " is-hi" : ""}`, {}, [
                el("span", "ol-thin", { style: `color:${ETCH_QUALITY_TEXT[q]}` }, [t("etch.batchTierRow", { quality: etchQualityLabel(q), count: c })]),
                el("span", "ol-thin", { style: "color:var(--ct-gold)" }, [`+${formatNumber(c * ETCH_DISMANTLE_ALLOY)}`]),
            ]));
        }
        bodyNodes.push(el("div", "pe-dialog-list", {}, rows));
        if (withCircuits > 0) {
            bodyNodes.push(el("div", "pe-dialog-note", {}, [t("etch.batchCircuitsReturn", { count: withCircuits })]));
        }
        const skip = formatSkipBreakdown(info.dismantleSkipped);
        if (skip.total > 0) {
            bodyNodes.push(el("div", "pe-dialog-note", {}, [t("etch.batchSkippedNote", { count: skip.total, reasons: skip.text })]));
        }

        const ids = info.selected.map((b) => b.id);
        confirmDialog(
            {
                title: t("etch.batchDismantleTitle"),
                text: t("etch.batchDismantleSummary", {
                    count: info.dismantleEligible.length,
                    alloy: formatNumber(info.dismantleEligible.length * ETCH_DISMANTLE_ALLOY),
                }),
                body: bodyNodes,
                ok: t("etch.batchDismantleBtn"),
                cancel: t("inventory.cancel"),
                tone: "danger",
            },
            () => void this.runBatchDismantle(ids),
        );
    }

    private async runBatchDismantle(ids: readonly string[]): Promise<void> {
        const state: { account: Account | null } = { account: null };
        let totalAlloy = 0;
        let totalDismantled = 0;
        const totalSkipped: EtchBatchSkipCounts = { locked: 0, inUse: 0, pendingReforge: 0 };

        const ok = await this.runBusy(async () => {
            for (let i = 0; i < ids.length; i += BATCH_ID_CHUNK) {
                const slice = ids.slice(i, i + BATCH_ID_CHUNK);
                const res = await this.host.submit("etch-dismantle", { ids: slice });
                state.account = res.account;
                totalAlloy += Number(res.alloy ?? 0);
                totalDismantled += Number(res.dismantled ?? 0);
                addSkipCounts(totalSkipped, res.skipped);
            }
            return true;
        });

        if (state.account) {
            this.markAccountSeen(state.account);
            this.account = state.account;
            const live = new Set((state.account.etched ?? []).map((b) => b.id));
            this.lastEtchResults = this.lastEtchResults.filter((b) => live.has(b.id));
            for (const id of [...this.barrelBatchSelected]) {
                if (!live.has(id)) this.barrelBatchSelected.delete(id);
            }
        }
        if (ok) {
            const skip = formatSkipBreakdown(totalSkipped);
            const doneMsg = totalDismantled > 0
                ? t("etch.batchDismantleDone", { count: totalDismantled, alloy: formatNumber(totalAlloy) })
                : t("etch.batchNoneEligible");
            const fullMsg = skip.total > 0 ? `${doneMsg} · ${t("etch.batchSkippedNote", { count: skip.total, reasons: skip.text })}` : doneMsg;
            this.barrelBatchNotice = { text: fullMsg, tone: totalDismantled > 0 ? "ok" : "warn" };
            this.flashInfo(fullMsg);
        }
        this.refreshAfterMutation();
    }

    private askBatchMerge(): void {
        const list = this.account.etched ?? [];
        const usedSet = usedEtchedIds(this.account);
        const info = this.analyzeBarrelBatch(list, usedSet);
        if (info.mergePlan.totalCreated <= 0) return;

        let withCircuits = 0;
        let hasHighTier = false;
        const bodyNodes: HTMLElement[] = [];
        const rows: HTMLElement[] = [];
        for (const g of info.mergePlan.groups) {
            if (g.fromQuality >= 5) hasHighTier = true;
            for (const b of g.consume) {
                if (b.program.some((e) => "barrel" in e)) withCircuits++;
            }
            rows.push(el("div", `pe-dialog-row${g.fromQuality >= 5 ? " is-hi" : ""}`, {}, [
                el("span", "ol-thin", { style: `color:${ETCH_QUALITY_TEXT[g.fromQuality]}` }, [
                    t("etch.batchMergeRow", {
                        from: etchQualityLabel(g.fromQuality),
                        consumed: g.consume.length,
                        to: etchQualityLabel(g.toQuality),
                        created: g.mergeCount,
                    }),
                ]),
            ]));
        }
        if (hasHighTier) {
            bodyNodes.push(el("div", "pe-dialog-warn", {}, [t("etch.batchHighTierWarn")]));
        }
        bodyNodes.push(el("div", "pe-dialog-list", {}, rows));
        if (withCircuits > 0) {
            bodyNodes.push(el("div", "pe-dialog-note", {}, [t("etch.batchCircuitsReturn", { count: withCircuits })]));
        }
        const skip = formatSkipBreakdown(info.mergeSkipped);
        if (skip.total > 0) {
            bodyNodes.push(el("div", "pe-dialog-note", {}, [t("etch.batchSkippedNote", { count: skip.total, reasons: skip.text })]));
        }

        const selectedSnapshot = [...info.selected];
        confirmDialog(
            {
                title: t("etch.batchMergeTitle"),
                text: t("etch.batchMergeSummary", {
                    consumed: info.mergePlan.totalConsumed,
                    created: info.mergePlan.totalCreated,
                }),
                body: bodyNodes,
                ok: t("etch.batchMergeCount", { count: info.mergePlan.totalCreated }),
                cancel: t("inventory.cancel"),
                tone: hasHighTier ? "danger" : "primary",
            },
            () => void this.runBatchMerge(selectedSnapshot),
        );
    }

    private async runBatchMerge(selected: readonly OwnedEtchedBarrel[]): Promise<void> {
        const chunks: string[][] = [];
        if (selected.length <= BATCH_ID_CHUNK) {
            chunks.push(selected.map((b) => b.id));
        } else {
            // Preserve exact per-tier triples across chunk boundaries when payload exceeds 16 KB.
            const usedSet = usedEtchedIds(this.account);
            const eligible: OwnedEtchedBarrel[] = [];
            const extras: string[] = [];
            for (const b of selected) {
                if (b.quality >= 6 || b.locked || Boolean(b.pendingStats?.length) || usedSet.has(b.id)) {
                    extras.push(b.id);
                } else {
                    eligible.push(b);
                }
            }
            const plan = planEtchBatchMerge(eligible);
            for (const r of plan.remainder) extras.push(r.id);

            let cur: string[] = [];
            for (const g of plan.groups) {
                for (let i = 0; i < g.consume.length; i += ETCH_MERGE_COUNT) {
                    if (cur.length + ETCH_MERGE_COUNT > BATCH_MERGE_ID_CHUNK) {
                        chunks.push(cur);
                        cur = [];
                    }
                    cur.push(g.consume[i].id, g.consume[i + 1].id, g.consume[i + 2].id);
                }
            }
            if (cur.length) chunks.push(cur);
            for (let i = 0; i < extras.length; i += BATCH_ID_CHUNK) {
                chunks.push(extras.slice(i, i + BATCH_ID_CHUNK));
            }
        }

        const state: { account: Account | null } = { account: null };
        const created: OwnedEtchedBarrel[] = [];
        let totalConsumed = 0;
        const totalSkipped: EtchBatchSkipCounts = { locked: 0, inUse: 0, pendingReforge: 0, maxQuality: 0, remainder: 0 };

        const ok = await this.runBusy(async () => {
            for (const slice of chunks) {
                if (!slice.length) continue;
                const res = await this.host.submit("etch-merge", { ids: slice, batch: true });
                state.account = res.account;
                if (Array.isArray(res.results)) {
                    created.push(...(res.results as OwnedEtchedBarrel[]));
                } else if (res.result) {
                    created.push(res.result as OwnedEtchedBarrel);
                }
                totalConsumed += Number(res.consumed ?? 0);
                addSkipCounts(totalSkipped, res.skipped);
            }
            return true;
        });

        if (state.account) {
            this.markAccountSeen(state.account);
            this.account = state.account;
            this.barrelBatchSelected.clear();
            this.barrelBatchAnchor = null;
        }
        if (ok && created.length > 0) {
            this.openSubView({
                kind: "mergeResults",
                results: created,
                consumed: totalConsumed,
                skipped: totalSkipped,
                selectedId: created[0].id,
            });
            return;
        }
        if (ok) {
            const skip = formatSkipBreakdown(totalSkipped);
            const msg = skip.total > 0
                ? t("etch.batchSkippedNote", { count: skip.total, reasons: skip.text })
                : t("etch.batchNeedThree");
            this.barrelBatchNotice = { text: msg, tone: "warn" };
            this.flashInfo(msg);
        }
        this.refreshAfterMutation();
    }

    private async runBatchLock(locked: boolean): Promise<void> {
        const list = this.account.etched ?? [];
        const targetIds = list
            .filter((b) => this.barrelBatchSelected.has(b.id) && b.locked !== locked)
            .map((b) => b.id);
        if (!targetIds.length) return;

        const state: { account: Account | null } = { account: null };
        let updated = 0;
        const ok = await this.runBusy(async () => {
            for (let i = 0; i < targetIds.length; i += BATCH_ID_CHUNK) {
                const slice = targetIds.slice(i, i + BATCH_ID_CHUNK);
                const res = await this.host.submit("etch-lock", { ids: slice, locked });
                state.account = res.account;
                updated += Number(res.updated ?? slice.length);
            }
            return true;
        });

        if (state.account) {
            this.markAccountSeen(state.account);
            this.account = state.account;
        }
        if (ok) {
            const msg = t(locked ? "etch.batchLockDone" : "etch.batchUnlockDone", { count: updated });
            this.barrelBatchNotice = { text: msg, tone: "ok" };
            this.flashInfo(msg);
        }
        this.refreshAfterMutation();
    }

    private askDismantle(barrel: OwnedEtchedBarrel): void {
        const hasInscribed = barrel.program.some((e) => "barrel" in e);
        confirmDialog(
            {
                title: t("etch.dismantleTitle"),
                text: t(hasInscribed ? "etch.dismantleBodyCircuits" : "etch.dismantleBody", {
                    quality: etchQualityLabel(barrel.quality),
                    alloy: formatNumber(ETCH_DISMANTLE_ALLOY),
                }),
                ok: t("etch.dismantle"),
                cancel: t("inventory.cancel"),
                tone: "danger",
            },
            () => void this.runDismantle(barrel.id),
        );
    }

    private async runDismantle(id: string): Promise<void> {
        const res = await this.submit("etch-dismantle", { id });
        if (!res) return;
        this.markAccountSeen(res.account);
        this.account = res.account;
        this.lastEtchResults = this.lastEtchResults.filter((b) => b.id !== id);
        this.refreshAfterMutation();
        this.flashInfo(t("etch.dismantleDone", { alloy: formatNumber(res.alloy ?? ETCH_DISMANTLE_ALLOY) }));
    }

    // ==================== TAB 3: INSCRIBE ====================

    private toggleInscribeBatchMode(force?: boolean): void {
        const next = force !== undefined ? force : !this.insBatchMode;
        this.insBatchMode = next;
        this.insBatchStacks.clear();
        this.insBatchCases.clear();
        toggleClass(this.insBatchToggleBtn, "ab-blue", next);
        toggleClass(this.insBatchToggleBtn, "ab-gray", !next);
        setText(this.insBatchToggleBtn, t(next ? "etch.batchDone" : "etch.batchMode"));
        setShown(this.insBatchStrip, next);
        if (this.account) this.drawInscribe();
    }

    private onInscribeBatchCellClick(cell: HTMLElement): void {
        if (cell.dataset.insCase) {
            const id = cell.dataset.insCase;
            const inst = this.account.weaponInstances?.find((x) => x.id === id);
            if (!inst || inst.locked || usedCaseInstanceIds(this.account).has(id)) return;
            if (this.insBatchCases.has(id)) this.insBatchCases.delete(id);
            else this.insBatchCases.add(id);
            this.drawInscribe();
            return;
        }
        if (cell.dataset.insKey) {
            const key = cell.dataset.insKey;
            const [kind, rar] = key.split(":");
            const rarity = Number(rar) as Rarity;
            const have = this.account.barrels.find((b) => b.kind === kind && b.rarity === rarity)?.count ?? 0;
            const avail = Math.max(0, have - neededBarrels(this.account, kind as WeaponId, rarity));
            if (avail <= 0) return;
            if (this.insBatchStacks.has(key)) this.insBatchStacks.delete(key);
            else this.insBatchStacks.add(key);
            this.drawInscribe();
        }
    }

    private drawInscribe(): void {
        setShown(this.insBatchStrip, this.insBatchMode);
        this.drawInscribeGrid();
        this.drawInscribeSelected();
    }

    private formatInscribeResultText(): string {
        if (!this.insLastSummary) return "";
        const { summary, results } = this.insLastSummary;
        const variantCounts = new Map<CircuitVariant, number>();
        if (summary.variants) {
            for (const key of ["hit", "timer", "expire", "double"] as const) {
                const n = summary.variants[key] ?? 0;
                if (n > 0) variantCounts.set(key, n);
            }
        } else {
            for (const r of results) {
                if (r.success && r.variant) {
                    variantCounts.set(r.variant, (variantCounts.get(r.variant) ?? 0) + 1);
                }
            }
        }
        const parts = [
            t("etch.inscribeResult", {
                succeeded: summary.succeeded,
                lost: summary.lost,
                kept: summary.kept,
            }),
        ];
        if (variantCounts.size) {
            const list = [...variantCounts.entries()]
                .map(([v, n]) => `${variantShortLabel(v)}×${n}`)
                .join(" ");
            parts.push(t("etch.inscribeVariants", { list }));
        }
        return parts.join(" · ");
    }

    private resolveInscribeBatchSelection(): {
        stacks: { kind: WeaponId; rarity: Rarity; count: number }[];
        cases: WeaponInstance[];
        totalCount: number;
        estSuccess: number;
        estLost: number;
    } {
        const stacks: { kind: WeaponId; rarity: Rarity; count: number }[] = [];
        for (const key of this.insBatchStacks) {
            const [kind, rar] = key.split(":");
            const rarity = Number(rar) as Rarity;
            const have = this.account.barrels.find((b) => b.kind === kind && b.rarity === rarity)?.count ?? 0;
            const avail = Math.max(0, have - neededBarrels(this.account, kind as WeaponId, rarity));
            if (avail > 0) stacks.push({ kind: kind as WeaponId, rarity, count: avail });
        }
        const usedCase = usedCaseInstanceIds(this.account);
        const cases = (this.account.weaponInstances ?? [])
            .filter((i) => this.insBatchCases.has(i.id) && !i.locked && !usedCase.has(i.id));

        let totalCount = 0;
        let estSuccess = 0;
        let estLost = 0;
        for (const s of stacks) {
            const rate = inscribeRate(s.rarity);
            totalCount += s.count;
            estSuccess += s.count * rate;
            estLost += s.count * (1 - rate) * INSCRIBE_FAIL_LOSE_RATE;
        }
        for (const c of cases) {
            const rate = inscribeRate(c.rarity);
            totalCount += 1;
            estSuccess += rate;
            estLost += (1 - rate) * INSCRIBE_FAIL_LOSE_RATE;
        }
        return { stacks, cases, totalCount, estSuccess, estLost };
    }

    private drawInscribeBatchStrip(): void {
        if (!this.insBatchMode) return;
        const chips: HTMLElement[] = [];
        for (let r = 0; r < RARITIES.length; r++) {
            const { id, name } = RARITIES[r];
            const selectable = this.insFilteredRegulars.filter((b) => b.rarity === id && b.avail > 0);
            if (!selectable.length) continue;
            const keys = selectable.map((b) => `${b.kind}:${b.rarity}`);
            const allSelected = keys.every((k) => this.insBatchStacks.has(k));
            const sumAvail = selectable.reduce((s, b) => s + b.avail, 0);
            const color = RARITIES[r].color;
            const chip = el("button", `pe-batch-chip ol-thin${allSelected ? " is-active" : ""}`, {
                type: "button",
                "aria-pressed": String(allSelected),
                style: `--chip-c:${color};color:${allSelected ? "#ffffff" : rarityTextColor(id)}`,
            }, [`${localizeText(name)}·${sumAvail}`]);
            noFocus(chip);
            chip.addEventListener("click", () => {
                if (allSelected) {
                    for (const k of keys) this.insBatchStacks.delete(k);
                } else {
                    for (const k of keys) this.insBatchStacks.add(k);
                }
                this.drawInscribe();
            });
            chips.push(chip);
        }
        this.insBatchChips.replaceChildren(...chips);
        const anySelected = this.insBatchStacks.size > 0 || this.insBatchCases.size > 0;
        setActionDisabled(this.insBatchClearBtn, "", !anySelected || this.busy);
    }

    private buildInscribeBatchContent(): HTMLElement {
        const resultText = this.formatInscribeResultText();
        const resLine = el(
            "div",
            `pe-ins-res-line ol-thin${resultText ? " has-res" : " is-note"}`,
            {},
            [resultText || t("etch.inscribeIrreversible")],
        );

        const sel = this.resolveInscribeBatchSelection();
        const kinds = sel.stacks.length + sel.cases.length;
        const head = el("div", "pe-batch-head", {}, [
            el("span", "pe-batch-sel ol-thin", {}, [
                kinds > 0
                    ? t("etch.insBatchSelSummary", { kinds, count: sel.totalCount })
                    : t("etch.insBatchHint"),
            ]),
            el("span", "pe-batch-sub ol-thin", {}, [
                kinds > 0
                    ? t("etch.insBatchEst", { ok: formatEstCount(sel.estSuccess), lost: formatEstCount(sel.estLost) })
                    : "",
            ]),
        ]);

        const runBtn = button("ab ab-green pe-btn-xs", () => {
            if (runBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            this.confirmInscribeBatch();
        }, [sel.totalCount > 0 ? t("etch.insBatchRun", { count: sel.totalCount }) : t("etch.insBatchRunEmpty")]);
        setActionDisabled(runBtn, sel.totalCount === 0 ? t("etch.inscribeSelectHint") : "", this.busy);

        return el("div", "pe-batch-view", {}, [
            head,
            resLine,
            el("div", "pe-ins-batch-actions", {}, [runBtn]),
        ]);
    }

    private confirmInscribeBatch(): void {
        const sel = this.resolveInscribeBatchSelection();
        if (sel.totalCount <= 0) return;

        const regularByRarity = new Map<Rarity, number>();
        for (const s of sel.stacks) {
            regularByRarity.set(s.rarity, (regularByRarity.get(s.rarity) ?? 0) + s.count);
        }

        const bodyNodes: HTMLElement[] = [];
        const rows: HTMLElement[] = [];
        for (let r = RARITIES.length - 1; r >= 0; r--) {
            const id = RARITIES[r].id;
            const c = regularByRarity.get(id);
            if (!c) continue;
            const rate = Math.round(inscribeRate(id) * 100);
            rows.push(el("div", `pe-dialog-row${id >= 6 ? " is-hi" : ""}`, {}, [
                el("span", "ol-thin", { style: `color:${rarityTextColor(id)}` }, [
                    t("etch.insBatchTierRow", { rarity: localizeText(RARITIES[r].name), count: c, rate }),
                ]),
            ]));
        }
        if (rows.length) bodyNodes.push(el("div", "pe-dialog-list", {}, rows));

        if (sel.cases.length) {
            const caseRate = Math.round(inscribeRate(sel.cases[0].rarity) * 100);
            const caseLoss = Math.round(INSCRIBE_FAIL_LOSE_RATE * 100);
            const limItems = sel.cases.map((inst) =>
                el("div", "pe-dialog-row", {}, [
                    el("span", "ol-thin", { style: `color:${rarityTextColor(inst.rarity)}` }, [
                        `${formatBarrelName(inst.kind, inst.rarity)} · ${formatWearFloat(inst.wear)}${inst.statTrak ? ` · ${t("case.statTrakShort", { count: inst.kills })}` : ""}`,
                    ]),
                ]),
            );
            bodyNodes.push(el("div", "pe-dialog-lim", {}, [
                el("div", "pe-dialog-lim-head", {}, [t("etch.insBatchLimitedHead", { rate: caseRate, loss: caseLoss })]),
                ...limItems,
            ]));
        }

        confirmDialog(
            {
                title: t("etch.insBatchConfirmTitle"),
                text: t("etch.insBatchConfirmLead", {
                    count: sel.totalCount,
                    loss: Math.round(INSCRIBE_FAIL_LOSE_RATE * 100),
                }),
                body: bodyNodes,
                ok: t("etch.insBatchRun", { count: sel.totalCount }),
                cancel: t("inventory.cancel"),
                tone: "danger",
            },
            () => void this.runInscribeBatch(sel.stacks, sel.cases.map((c) => c.id)),
        );
    }

    private async runInscribeBatch(
        stacks: readonly { kind: WeaponId; rarity: Rarity; count: number }[],
        instanceIds: readonly string[],
    ): Promise<void> {
        type Payload = { stacks?: { kind: WeaponId; rarity: Rarity; count: "all" }[]; instanceIds?: string[] };
        const payloads: Payload[] = [];
        let curStacks: { kind: WeaponId; rarity: Rarity; count: "all" }[] = [];
        let curIds: string[] = [];
        let curBytes = 32;
        const flush = () => {
            if (!curStacks.length && !curIds.length) return;
            payloads.push({
                ...(curStacks.length ? { stacks: curStacks } : {}),
                ...(curIds.length ? { instanceIds: curIds } : {}),
            });
            curStacks = [];
            curIds = [];
            curBytes = 32;
        };
        for (const s of stacks) {
            const entry = { kind: s.kind, rarity: s.rarity, count: "all" as const };
            const size = JSON.stringify(entry).length + 1;
            if (curBytes + size > BATCH_INSCRIBE_JSON_BUDGET) flush();
            curStacks.push(entry);
            curBytes += size;
        }
        for (const id of instanceIds) {
            const size = id.length + 3;
            if (curBytes + size > BATCH_INSCRIBE_JSON_BUDGET) flush();
            curIds.push(id);
            curBytes += size;
        }
        flush();

        const state: { account: Account | null } = { account: null };
        const totalSummary: InscribeSummary = { attempted: 0, succeeded: 0, lost: 0, kept: 0 };
        const totalVariants: Partial<Record<CircuitVariant, number>> = {};

        const ok = await this.runBusy(async () => {
            for (const body of payloads) {
                const res = await this.host.submit("inscribe", body);
                state.account = res.account;
                const sum = res.summary as unknown as InscribeSummary | undefined;
                if (sum) {
                    totalSummary.attempted += sum.attempted ?? 0;
                    totalSummary.succeeded += sum.succeeded ?? 0;
                    totalSummary.lost += sum.lost ?? 0;
                    totalSummary.kept += sum.kept ?? 0;
                    if (sum.variants) {
                        for (const k of ["hit", "timer", "expire", "double"] as const) {
                            const n = sum.variants[k] ?? 0;
                            if (n > 0) totalVariants[k] = (totalVariants[k] ?? 0) + n;
                        }
                    } else if (Array.isArray(res.results)) {
                        for (const r of res.results as InscribeResultItem[]) {
                            if (r.success && r.variant) {
                                totalVariants[r.variant] = (totalVariants[r.variant] ?? 0) + 1;
                            }
                        }
                    }
                }
            }
            return true;
        });

        if (Object.keys(totalVariants).length) totalSummary.variants = totalVariants;
        if (state.account) {
            this.insLastSummary = { summary: totalSummary, results: [] };
            this.markAccountSeen(state.account);
            this.account = state.account;
            this.insBatchStacks.clear();
            this.insBatchCases.clear();
        }
        if (ok) {
            this.flashInfo(this.formatInscribeResultText());
        }
        this.refreshAfterMutation();
    }

    private buildInscribeDetailContent(): HTMLElement {
        const resultText = this.formatInscribeResultText();
        const resLine = el(
            "div",
            `pe-ins-res-line ol-thin${resultText ? " has-res" : " is-note"}`,
            {},
            [resultText || t("etch.inscribeIrreversible")],
        );

        if (!this.insTarget) {
            return el("div", "pe-detail pe-ins-detail", {}, [
                el("div", "pe-detail-empty", {}, [t("etch.inscribeSelectHint")]),
                resLine,
            ]);
        }

        const pct = (v: number) => t("etch.insPct", { pct: Math.round(v * 100) });
        const varTotal = pct(INSCRIBE_VARIANT_TOTAL_RATE);
        const varHit = pct(INSCRIBE_VARIANT_RATES.hit);
        const varTimer = pct(INSCRIBE_VARIANT_RATES.timer);
        const varExpire = pct(INSCRIBE_VARIANT_RATES.expire);
        const varDouble = pct(INSCRIBE_VARIANT_RATES.double);
        const buildStatsGrid = (cStats: ReturnType<typeof barrelCircuitStats>) =>
            el("div", "pe-stats-grid is-ins-stats", {}, [
                statCell(t("prog.tipShape"), shapeLabel(cStats.shape)),
                statCell(t("prog.tipFp"), String(cStats.fp), "is-cap"),
                statCell(t("prog.tipMana"), String(cStats.mana), "is-mana"),
                statCell(t("etch.gDelay"), formatProgramSec(cStats.delay)),
                statCell(t("etch.insFailLoss"), pct(INSCRIBE_FAIL_LOSE_RATE), "is-warn"),
                statCell(t("etch.insVariant"), varTotal, "is-always"),
                statCell(variantShortLabel("hit"), varHit),
                statCell(variantShortLabel("timer"), varTimer),
                statCell(variantShortLabel("expire"), varExpire),
                statCell(variantShortLabel("double"), varDouble),
            ]);

        if (this.insTarget.kind === "case") {
            const targetId = this.insTarget.instanceId;
            const inst = this.account.weaponInstances?.find((x) => x.id === targetId);
            if (!inst) {
                this.insTarget = null;
                return this.buildInscribeDetailContent();
            }
            const usedCase = usedCaseInstanceIds(this.account);
            const inUse = usedCase.has(inst.id);
            const reason = inst.locked
                ? t("etch.reasonLocked")
                : inUse
                  ? t("etch.reasonInUse")
                  : "";
            const tier = wearTierOf(inst.wear);
            const ratePct = Math.round(inscribeRate(inst.rarity) * 100);
            const cStats = barrelCircuitStats(inst.kind, inst.rarity);
            const btn = button("ab ab-green pe-btn-xs", () => {
                if (btn.getAttribute("aria-disabled") === "true" || this.busy) return;
                this.askInscribe(
                    { instanceId: inst.id },
                    inst.rarity,
                    1,
                    `${formatBarrelName(inst.kind, inst.rarity)} · ${formatWearFloat(inst.wear)}`,
                    t("etch.inscribeCaseBtn"),
                );
            }, [t("etch.inscribeCaseBtn")]);
            setActionDisabled(btn, reason, this.busy);

            const head = el("div", "pe-det-head", {}, [
                el("div", "pe-det-title", {}, [
                    el("span", "pe-det-q ol-thin", { style: `color:${rarityTextColor(inst.rarity)}` }, [
                        formatBarrelName(inst.kind, inst.rarity),
                    ]),
                    el("span", "pe-det-tag ol-thin", { style: `color:${tier.color}` }, [
                        `${localizeText(tier.shortName)} ${formatWearFloat(inst.wear)}`,
                    ]),
                    ...(inst.statTrak
                        ? [el("span", "pe-det-tag ol-thin", { style: "color:#ff9f38" }, [t("case.statTrakShort", { count: inst.kills })])]
                        : []),
                ]),
                el("span", "pe-det-fp ol-thin", {}, [t("etch.insRateShort", { rate: ratePct })]),
            ]);

            return el("div", "pe-detail pe-ins-detail", {}, [
                head,
                buildStatsGrid(cStats),
                resLine,
                el("div", "pe-det-actions", {}, [btn]),
            ]);
        }

        const { weapon, rarity } = this.insTarget;
        const have = this.account.barrels.find((b) => b.kind === weapon && b.rarity === rarity)?.count ?? 0;
        const used = neededBarrels(this.account, weapon, rarity);
        const avail = Math.max(0, have - used);
        const ratePct = Math.round(inscribeRate(rarity) * 100);
        const cStats = barrelCircuitStats(weapon, rarity);

        const oneReason = avail < 1 ? (used > 0 ? t("etch.reasonInUse") : t("etch.inscribeNotEnough")) : "";
        const tenReason = avail < 10 ? t("etch.inscribeNotEnough") : "";
        const oneBtn = button("ab ab-blue pe-btn-xs", () => {
            if (oneBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            this.askInscribe({ kind: weapon, rarity, count: 1 }, rarity, 1, formatBarrelName(weapon, rarity), t("etch.inscribeOne"));
        }, [t("etch.inscribeOne")]);
        const tenBtn = button("ab ab-green pe-btn-xs", () => {
            if (tenBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            this.askInscribe({ kind: weapon, rarity, count: 10 }, rarity, 10, formatBarrelName(weapon, rarity), t("etch.inscribeTen"));
        }, [t("etch.inscribeTen")]);
        const allLabel = avail > 0 ? t("etch.inscribeAll", { count: avail }) : t("etch.inscribeAllBtn");
        const allBtn = button("ab ab-green pe-btn-xs", () => {
            if (allBtn.getAttribute("aria-disabled") === "true" || this.busy) return;
            this.askInscribe({ kind: weapon, rarity, count: "all" }, rarity, avail, formatBarrelName(weapon, rarity), allLabel, true);
        }, [allLabel]);
        setActionDisabled(oneBtn, oneReason, this.busy);
        setActionDisabled(tenBtn, tenReason, this.busy);
        setActionDisabled(allBtn, oneReason, this.busy);

        const availTag = el("span", `pe-det-fp ol-thin${used > 0 ? " is-warn" : ""}`, {
            ...(used > 0 ? { title: t("etch.inscribeInLoadout", { used }) } : {}),
        }, [t("etch.insAvailShort", { avail, total: have })]);

        const head = el("div", "pe-det-head", {}, [
            el("div", "pe-det-title", {}, [
                el("span", "pe-det-q ol-thin", { style: `color:${rarityTextColor(rarity)}` }, [
                    formatBarrelName(weapon, rarity),
                ]),
                el("span", "pe-det-tag is-use ol-thin", {}, [t("etch.insRateShort", { rate: ratePct })]),
            ]),
            availTag,
        ]);

        return el("div", "pe-detail pe-ins-detail", {}, [
            head,
            buildStatsGrid(cStats),
            resLine,
            el("div", "pe-det-actions", {}, [oneBtn, tenBtn, allBtn]),
        ]);
    }

    private drawInscribeSelected(): void {
        toggleClass(this.insDetailSlot, "is-batch", this.insBatchMode);
        this.insDetailSlot.replaceChildren(
            this.insBatchMode ? this.buildInscribeBatchContent() : this.buildInscribeDetailContent(),
        );
    }

    private askInscribe(
        body: { kind: WeaponId; rarity: Rarity; count: 1 | 10 | "all" } | { instanceId: string },
        rarity: Rarity,
        count: number,
        name: string,
        okLabel: string,
        alwaysConfirm = false,
    ): void {
        if (alwaysConfirm || "instanceId" in body || rarity >= 3) {
            confirmDialog(
                {
                    title: t("etch.inscribeConfirmTitle"),
                    text: t("etch.inscribeConfirm", {
                        count,
                        name,
                        rate: Math.round(inscribeRate(rarity) * 100),
                        loss: Math.round(INSCRIBE_FAIL_LOSE_RATE * 100),
                    }),
                    ok: okLabel,
                    cancel: t("inventory.cancel"),
                    tone: "danger",
                },
                () => void this.runInscribe(body),
            );
            return;
        }
        void this.runInscribe(body);
    }

    private async runInscribe(body: { kind: WeaponId; rarity: Rarity; count: 1 | 10 | "all" } | { instanceId: string }): Promise<void> {
        const res = await this.submit("inscribe", body);
        if (!res) return;
        this.insLastSummary = {
            summary: (res.summary as unknown as InscribeSummary | undefined) ?? { attempted: 0, succeeded: 0, lost: 0, kept: 0 },
            results: Array.isArray(res.results) ? (res.results as InscribeResultItem[]) : [],
        };
        this.markAccountSeen(res.account);
        this.account = res.account;
        this.refreshAfterMutation();
    }

    private drawInscribeGrid(): void {
        const wanted = this.insSearch.value.trim().toLowerCase();
        const matchesKind = (kind: WeaponId) => {
            if (!isInscribableBarrel(kind)) return false;
            if (!matchesElementFilter(kind, this.insElement)) return false;
            if (!wanted) return true;
            const { zh, en } = WEAPON_BY_ID[kind].name;
            return [zh, en, en.replace(/ /g, "")].some((n) => n.toLowerCase().includes(wanted)) || matchesElementSearch(kind, wanted);
        };

        const usedCase = usedCaseInstanceIds(this.account);
        const caseInsts = (this.account.weaponInstances ?? [])
            .filter((inst) => matchesKind(inst.kind))
            .sort((a, b) => a.wear - b.wear);

        const regulars = this.account.barrels
            .filter((b) => b.count > 0 && WEAPON_BY_ID[b.kind]?.exclusive !== "case" && matchesKind(b.kind))
            .map((b) => {
                const used = neededBarrels(this.account, b.kind, b.rarity);
                return { kind: b.kind, rarity: b.rarity, total: b.count, avail: Math.max(0, b.count - used) };
            })
            .sort((a, b) => b.rarity - a.rarity || (WEAPON_ORDER.get(a.kind) ?? 999) - (WEAPON_ORDER.get(b.kind) ?? 999));

        this.insFilteredRegulars = regulars;
        this.drawInscribeBatchStrip();

        const selectedKey = this.insTarget
            ? this.insTarget.kind === "case"
                ? `c:${this.insTarget.instanceId}`
                : `r:${this.insTarget.weapon}:${this.insTarget.rarity}`
            : "";

        const sig = JSON.stringify([
            this.insBatchMode,
            selectedKey,
            this.insBatchMode ? [...this.insBatchStacks].sort() : null,
            this.insBatchMode ? [...this.insBatchCases].sort() : null,
            caseInsts.map((x) => [x.id, x.wear, x.locked, usedCase.has(x.id)]),
            regulars.map((x) => [x.kind, x.rarity, x.avail, x.total]),
        ]);
        if (sig === this.insLastDrawn) return;
        this.insLastDrawn = sig;

        // Prune removed case cells
        const liveCaseIds = new Set(caseInsts.map((x) => x.id));
        for (const [id, entry] of this.insCaseCells) {
            if (!liveCaseIds.has(id)) {
                entry.el.remove();
                this.insCaseCells.delete(id);
            }
        }

        const desiredNodes: Node[] = [];
        if (caseInsts.length) {
            const cells = caseInsts.map((inst) => {
                let entry = this.insCaseCells.get(inst.id);
                if (!entry || entry.wear !== inst.wear) {
                    const cell = createBarrelCell({
                        kind: inst.kind,
                        rarity: inst.rarity,
                        named: true,
                        pressable: true,
                        wear: inst.wear,
                        statTrak: inst.statTrak,
                    });
                    cell.dataset.insCase = inst.id;
                    entry = { wear: inst.wear, el: cell };
                    this.insCaseCells.set(inst.id, entry);
                }
                const blocked = inst.locked || usedCase.has(inst.id);
                const selected = this.insBatchMode ? this.insBatchCases.has(inst.id) : selectedKey === `c:${inst.id}`;
                toggleClass(entry.el, "is-idle", blocked);
                toggleClass(entry.el, "is-selected", selected);
                entry.el.setAttribute("aria-pressed", String(selected));
                return entry.el;
            });
            syncChildren(this.insCaseSection.grid, cells);
            desiredNodes.push(this.insCaseSection.head, this.insCaseSection.grid);
        }

        for (let r = RARITIES.length - 1; r >= 0; r--) {
            const { id, name } = RARITIES[r];
            const own = regulars.filter((b) => b.rarity === id);
            if (!own.length) continue;
            let sec = this.insRaritySections.get(id);
            const label = localizeText(name);
            if (!sec) {
                sec = { head: sectionHead(label, rarityTextColor(id)), grid: el("div", "pn-grid pe-ins-grid") };
                this.insRaritySections.set(id, sec);
            } else if (sec.head.textContent !== label) {
                sec.head.textContent = label;
            }
            const cells = own.map((b) => {
                const key = `${b.kind}:${b.rarity}`;
                let cell = this.insRegularCells.get(key);
                if (!cell) {
                    cell = createBarrelCell({ kind: b.kind, rarity: b.rarity, count: Math.max(1, b.avail), named: true, pressable: true });
                    cell.dataset.insKey = key;
                    this.insRegularCells.set(key, cell);
                }
                setCellCount(cell, b.avail);
                const selected = this.insBatchMode ? this.insBatchStacks.has(key) : selectedKey === `r:${key}`;
                toggleClass(cell, "is-idle", b.avail <= 0);
                toggleClass(cell, "is-selected", selected);
                cell.setAttribute("aria-pressed", String(selected));
                return cell;
            });
            syncChildren(sec.grid, cells);
            desiredNodes.push(sec.head, sec.grid);
        }

        const anyOwned = (this.account.barrels.some((b) => b.count > 0 && isInscribableBarrel(b.kind)))
            || Boolean(this.account.weaponInstances?.some((i) => isInscribableBarrel(i.kind)));
        setActionDisabled(this.insBatchToggleBtn, "", !anyOwned && !this.insBatchMode);
        const isEmpty = desiredNodes.length === 0;
        setText(this.insEmpty, t(anyOwned ? "etch.inscribeNoMatch" : "etch.inscribeEmpty"));
        setShown(this.insEmpty, isEmpty);
        desiredNodes.push(this.insEmpty);
        syncChildren(this.insList, desiredNodes);
    }

    // ==================== SUBVIEWS: RATES / HISTORY / REFORGE ====================

    private drawSubView(): void {
        if (this.subView && typeof this.subView === "object" && this.subView.kind === "detail") {
            const barrelId = this.subView.barrelId;
            const barrel = this.account.etched?.find((b) => b.id === barrelId);
            if (!barrel) {
                this.closeSubView();
                return;
            }
            const back = button("ab ab-gray pe-btn-xs pe-subview-back", () => this.closeSubView(), [t("etch.back")]);
            this.subHost.replaceChildren(
                el("div", "pn-subview pe-subview", {}, [
                    el("div", "pe-subview-bar", {}, [
                        back,
                        el("h3", "pn-subview-title ol-thin", {}, [t("etch.detailTitle")]),
                    ]),
                    el("div", "pn-scroll pe-subview-scroll", {}, [
                        this.buildBarrelDetail(barrel),
                    ]),
                ]),
            );
            return;
        }

        if (this.subView && typeof this.subView === "object" && this.subView.kind === "inscribeDetail") {
            const back = button("ab ab-gray pe-btn-xs pe-subview-back", () => this.closeSubView(), [t("etch.back")]);
            this.subHost.replaceChildren(
                el("div", "pn-subview pe-subview", {}, [
                    el("div", "pe-subview-bar", {}, [
                        back,
                        el("h3", "pn-subview-title ol-thin", {}, [t("etch.inscribeDetailTitle")]),
                    ]),
                    el("div", "pn-scroll pe-subview-scroll", {}, [
                        this.buildInscribeDetailContent(),
                    ]),
                ]),
            );
            return;
        }

        if (this.subView === "rates") {
            const back = button("ab ab-gray pe-btn-xs pe-subview-back", () => this.closeSubView(), [t("etch.back")]);
            this.subHost.replaceChildren(
                el("div", "pn-subview pe-subview", {}, [
                    el("div", "pe-subview-bar", {}, [back, el("h3", "pn-subview-title ol-thin", {}, [t("etch.ratesTitle")])]),
                    el("div", "pn-scroll pe-subview-scroll is-rates", {}, [
                        el("p", "pe-rates-rule", {}, [
                            t("etch.ratesRule", {
                                cost: ETCH_ESSENCE_COST,
                                miss: ETCH_PITY_THRESHOLD - 1,
                                pity: ETCH_PITY_THRESHOLD,
                            }),
                        ]),
                        buildRatesTable(),
                    ]),
                ]),
            );
            return;
        }

        if (this.subView === "history") {
            const back = button("ab ab-gray pe-btn-xs pe-subview-back", () => this.closeSubView(), [t("etch.back")]);
            let bodyNodes: HTMLElement[];
            if (this.historyLoading) {
                bodyNodes = [el("p", "pn-stats-empty ol-thin", {}, [t("etch.historyLoading")])];
            } else if (!this.historyItems?.length) {
                bodyNodes = [el("p", "pn-stats-empty ol-thin", {}, [t("etch.historyEmpty")])];
            } else {
                bodyNodes = this.historyItems.map((item) => buildHistoryRow(item));
            }
            this.subHost.replaceChildren(
                el("div", "pn-subview pe-subview", {}, [
                    el("div", "pe-subview-bar", {}, [back, el("h3", "pn-subview-title ol-thin", {}, [t("etch.historyTitle")])]),
                    el("div", "pn-scroll pe-subview-scroll pe-hist-list", {}, bodyNodes),
                ]),
            );
            return;
        }

        if (this.subView && typeof this.subView === "object" && this.subView.kind === "mergeResults") {
            const mv = this.subView;
            const liveById = new Map((this.account.etched ?? []).map((b) => [b.id, b]));
            mv.results = mv.results.map((b) => liveById.get(b.id)).filter((b): b is OwnedEtchedBarrel => Boolean(b));
            if (!mv.results.length) {
                this.closeSubView();
                return;
            }
            let selected = mv.results.find((b) => b.id === mv.selectedId);
            if (!selected) {
                selected = mv.results[0];
                mv.selectedId = selected.id;
            }
            const usedSet = usedEtchedIds(this.account);
            const back = button("ab ab-gray pe-btn-xs pe-subview-back", () => this.closeSubView(), [t("etch.back")]);
            const skip = formatSkipBreakdown(mv.skipped);
            const cells = mv.results.map((barrel) => {
                const cell = createBarrelCell({ kind: "etched", rarity: 0, etched: barrel, named: true, pressable: true });
                cell.dataset.etchedId = barrel.id;
                setEtchedCellLabel(cell, barrel.quality);
                syncEtchedCellBadge(cell, {
                    pending: Boolean(barrel.pendingStats?.length),
                    inUse: usedSet.has(barrel.id),
                    locked: barrel.locked,
                });
                const isSel = barrel.id === selected!.id;
                toggleClass(cell, "is-selected", isSel);
                cell.setAttribute("aria-pressed", String(isSel));
                cell.addEventListener("click", () => {
                    mv.selectedId = barrel.id;
                    if (this.isShortPanel()) {
                        this.openSubView({ kind: "detail", barrelId: barrel.id });
                        return;
                    }
                    this.drawSubView();
                });
                return cell;
            });
            const bodyNodes: HTMLElement[] = [
                el("div", "pe-merge-res-summary ol-thin", {}, [
                    t("etch.batchMergeDone", { consumed: mv.consumed, created: mv.results.length }),
                ]),
            ];
            if (skip.total > 0) {
                bodyNodes.push(
                    el("div", "pe-merge-res-skip ol-thin", {}, [
                        t("etch.batchSkippedNote", { count: skip.total, reasons: skip.text }),
                    ]),
                );
            }
            bodyNodes.push(
                el("div", "pn-scroll pe-subview-scroll", {}, [
                    el("div", "pn-grid pe-merge-res-grid", {}, cells),
                ]),
                el("div", "pe-merge-res-det", {}, [this.buildBarrelDetail(selected)]),
            );
            this.subHost.replaceChildren(
                el("div", "pn-subview pe-subview is-merged", {}, [
                    el("div", "pe-subview-bar", {}, [
                        back,
                        el("h3", "pn-subview-title ol-thin", {}, [t("etch.mergeResultsTitle", { count: mv.results.length })]),
                    ]),
                    ...bodyNodes,
                ]),
            );
            return;
        }

        if (this.subView && typeof this.subView === "object" && this.subView.kind === "reforge") {
            const rfView = this.subView;
            const barrel = this.account.etched?.find((b) => b.id === rfView.barrelId);
            const candidates = barrel?.pendingStats;
            if (!barrel || !candidates?.length) {
                this.closeSubView();
                return;
            }
            const oldS = barrel.stats;
            const usedFp = programFP(barrel.program);
            const prevScroll = this.subHost.querySelector<HTMLElement>(".pe-subview-scroll");
            const prevScrollLeft = prevScroll?.scrollLeft ?? 0;
            const prevScrollTop = prevScroll?.scrollTop ?? 0;

            const cmp = (a: number, b: number, higherIsBetter = true): -1 | 0 | 1 => {
                if (Math.abs(a - b) < 1e-6) return 0;
                return (higherIsBetter ? b > a : b < a) ? 1 : -1;
            };
            const oldAlways = oldS.always ? circuit(oldS.always) : undefined;
            const back = button("ab ab-gray pe-btn-xs pe-subview-back", () => this.closeSubView(), [t("etch.back")]);

            let selectedIdx = 0;
            let scrollContent: HTMLElement;
            let scrollCls = "pn-scroll pe-subview-scroll";

            if (candidates.length === 1) {
                const newS = candidates[0];
                const newAlways = newS.always ? circuit(newS.always) : undefined;
                const cmpRow = (
                    label: string,
                    oldText: string,
                    newText: string,
                    better: -1 | 0 | 1,
                    oldTip?: string,
                    newTip?: string,
                ) => {
                    const oldTd = el("td", "is-num", {}, [oldText]);
                    const newTd = el("td", `is-num${better > 0 ? " is-ok" : better < 0 ? " is-bad" : ""}`, {}, [newText]);
                    if (oldTip) oldTd.dataset.circuitTip = oldTip;
                    if (newTip) newTd.dataset.circuitTip = newTip;
                    return el("tr", "", {}, [el("td", "", {}, [label]), oldTd, newTd]);
                };
                scrollContent = el("table", "pn-stats-table pe-reforge-table ol-thin", {}, [
                    el("thead", "", {}, [
                        el("tr", "", {}, [
                            el("th", "", {}, [""]),
                            el("th", "is-num", {}, [t("etch.reforgeOld")]),
                            el("th", "is-num", {}, [t("etch.reforgeNew")]),
                        ]),
                    ]),
                    el("tbody", "", {}, [
                        cmpRow(t("etch.statCap"), String(oldS.capacity), String(newS.capacity), cmp(oldS.capacity, newS.capacity, true)),
                        cmpRow(t("etch.statDelay"), formatProgramSec(oldS.delay), formatProgramSec(newS.delay), cmp(oldS.delay, newS.delay, false)),
                        cmpRow(t("etch.statRecharge"), formatProgramSec(oldS.recharge), formatProgramSec(newS.recharge), cmp(oldS.recharge, newS.recharge, false)),
                        cmpRow(t("etch.statManaMax"), String(oldS.manaMax), String(newS.manaMax), cmp(oldS.manaMax, newS.manaMax, true)),
                        cmpRow(t("etch.statManaRegen"), formatManaRegenPerSec(oldS.manaRegen), formatManaRegenPerSec(newS.manaRegen), cmp(oldS.manaRegen, newS.manaRegen, true)),
                        cmpRow(t("etch.statCasts"), String(oldS.casts), String(newS.casts), cmp(oldS.casts, newS.casts, true)),
                        cmpRow(t("etch.statSpread"), t("etch.deg", { val: oldS.spread }), t("etch.deg", { val: newS.spread }), cmp(oldS.spread, newS.spread, false)),
                        cmpRow(t("etch.statSpeed"), t("etch.mul", { val: oldS.speed }), t("etch.mul", { val: newS.speed }), cmp(oldS.speed, newS.speed, true)),
                        cmpRow(
                            t("etch.statShuffle"),
                            t(oldS.shuffle ? "etch.shuffleYes" : "etch.shuffleNo"),
                            t(newS.shuffle ? "etch.shuffleYes" : "etch.shuffleNo"),
                            oldS.shuffle === newS.shuffle ? 0 : newS.shuffle ? -1 : 1,
                        ),
                        cmpRow(
                            t("etch.statAlways"),
                            oldAlways ? localizeText(oldAlways.name) : t("etch.alwaysNone"),
                            newAlways ? localizeText(newAlways.name) : t("etch.alwaysNone"),
                            Boolean(oldAlways) === Boolean(newAlways) ? 0 : newAlways ? 1 : -1,
                            oldAlways?.id,
                            newAlways?.id,
                        ),
                    ]),
                ]);
            } else {
                scrollCls = "pn-scroll pe-subview-scroll is-reforge-multi";
                const scores = candidates.map((c) => etchedStatsScore(barrel.quality, c));
                let bestIdx = 0;
                for (let i = 1; i < scores.length; i++) {
                    if (scores[i] > scores[bestIdx]) bestIdx = i;
                }
                if (rfView.selectedIdx === undefined || rfView.selectedIdx < 0 || rfView.selectedIdx >= candidates.length) {
                    rfView.selectedIdx = bestIdx;
                }
                selectedIdx = rfView.selectedIdx;
                const pickCol = (idx: number) => {
                    if (rfView.selectedIdx === idx) return;
                    rfView.selectedIdx = idx;
                    this.drawSubView();
                };

                const headCells: HTMLElement[] = [
                    el("th", "pe-rf-lbl", {}, [""]),
                    el("th", "pe-rf-old", {}, [t("etch.reforgeOld")]),
                    ...candidates.map((_, idx) => {
                        const picked = idx === selectedIdx;
                        const btn = el("button", `pe-rf-cand-btn ol-thin${picked ? " is-picked" : ""}`, {
                            type: "button",
                            "aria-pressed": String(picked),
                            ...(idx === bestIdx ? { title: t("etch.reforgeBestTip") } : {}),
                        }, [
                            t("etch.reforgeOption", { idx: idx + 1 }),
                            ...(idx === bestIdx ? [el("span", "pe-rf-star", { "aria-hidden": "true" }, ["★"])] : []),
                        ]);
                        noFocus(btn);
                        btn.addEventListener("click", () => pickCol(idx));
                        return el("th", `pe-rf-cand${picked ? " is-picked" : ""}`, {}, [btn]);
                    }),
                ];

                const multiRow = (
                    label: string,
                    oldText: string,
                    cellFor: (c: EtchedStats) => { text: string; better: -1 | 0 | 1; tip?: string },
                    oldTip?: string,
                ) => {
                    const oldTd = el("td", "pe-rf-old", {}, [oldText]);
                    if (oldTip) oldTd.dataset.circuitTip = oldTip;
                    const candTds = candidates.map((c, idx) => {
                        const res = cellFor(c);
                        const cls = `pe-rf-cand${idx === selectedIdx ? " is-picked" : ""}${res.better > 0 ? " is-ok" : res.better < 0 ? " is-bad" : ""}`;
                        const td = el("td", cls, {}, [res.text]);
                        if (res.tip) td.dataset.circuitTip = res.tip;
                        td.addEventListener("click", () => pickCol(idx));
                        return td;
                    });
                    return el("tr", "", {}, [el("td", "pe-rf-lbl", {}, [label]), oldTd, ...candTds]);
                };

                scrollContent = el("table", "pe-reforge-matrix ol-thin", {}, [
                    el("thead", "", {}, [el("tr", "", {}, headCells)]),
                    el("tbody", "", {}, [
                        multiRow(t("etch.gCap"), String(oldS.capacity), (c) => ({ text: String(c.capacity), better: cmp(oldS.capacity, c.capacity, true) })),
                        multiRow(t("etch.gDelay"), formatProgramSec(oldS.delay), (c) => ({ text: formatProgramSec(c.delay), better: cmp(oldS.delay, c.delay, false) })),
                        multiRow(t("etch.gRecharge"), formatProgramSec(oldS.recharge), (c) => ({ text: formatProgramSec(c.recharge), better: cmp(oldS.recharge, c.recharge, false) })),
                        multiRow(t("etch.gManaMax"), String(oldS.manaMax), (c) => ({ text: String(c.manaMax), better: cmp(oldS.manaMax, c.manaMax, true) })),
                        multiRow(t("etch.gManaRegen"), formatManaRegenPerSec(oldS.manaRegen), (c) => ({ text: formatManaRegenPerSec(c.manaRegen), better: cmp(oldS.manaRegen, c.manaRegen, true) })),
                        multiRow(t("etch.gCasts"), String(oldS.casts), (c) => ({ text: String(c.casts), better: cmp(oldS.casts, c.casts, true) })),
                        multiRow(t("etch.gSpread"), t("etch.deg", { val: oldS.spread }), (c) => ({ text: t("etch.deg", { val: c.spread }), better: cmp(oldS.spread, c.spread, false) })),
                        multiRow(t("etch.gSpeed"), t("etch.mul", { val: oldS.speed }), (c) => ({ text: t("etch.mul", { val: c.speed }), better: cmp(oldS.speed, c.speed, true) })),
                        multiRow(
                            t("etch.gShuffle"),
                            t(oldS.shuffle ? "etch.shuffleYes" : "etch.shuffleNo"),
                            (c) => ({
                                text: t(c.shuffle ? "etch.shuffleYes" : "etch.shuffleNo"),
                                better: oldS.shuffle === c.shuffle ? 0 : c.shuffle ? -1 : 1,
                            }),
                        ),
                        multiRow(
                            t("etch.gAlways"),
                            oldAlways ? localizeText(oldAlways.name) : t("etch.alwaysNone"),
                            (c) => {
                                const ca = c.always ? circuit(c.always) : undefined;
                                return {
                                    text: ca ? localizeText(ca.name) : t("etch.alwaysNone"),
                                    better: Boolean(oldAlways) === Boolean(ca) ? 0 : ca ? 1 : -1,
                                    tip: ca?.id,
                                };
                            },
                            oldAlways?.id,
                        ),
                    ]),
                ]);
            }

            const chosenS = candidates[selectedIdx];
            const willClear = usedFp > chosenS.capacity;
            const keepBtn = button("ab ab-gray pe-btn-sm", () => {
                if (this.busy) return;
                void this.runReforgePick(barrel, "old");
            }, [t("etch.keepOld")]);
            const useBtn = button("ab ab-green pe-btn-sm", () => {
                if (this.busy) return;
                void this.runReforgePick(barrel, "new", selectedIdx);
            }, [candidates.length > 1 ? t("etch.useOption", { idx: selectedIdx + 1 }) : t("etch.useNew")]);
            setActionDisabled(keepBtn, "", this.busy);
            setActionDisabled(useBtn, "", this.busy);

            const warnSlot = el("div", `pe-reforge-warn-slot${willClear ? " is-on" : ""}`, {
                ...(willClear ? { role: "alert" } : { "aria-hidden": "true" }),
            }, willClear
                ? [el("div", "pe-reforge-warn", {}, [t("etch.reforgeCapWarn", { newCap: chosenS.capacity, used: usedFp })])]
                : []);

            const scrollWrap = el("div", scrollCls, {}, [scrollContent]);
            this.subHost.replaceChildren(
                el("div", "pn-subview pe-subview pe-subview-reforge", {}, [
                    el("div", "pe-subview-bar", {}, [
                        back,
                        el("h3", "pn-subview-title ol-thin", {}, [
                            t("etch.reforgeTitle", { quality: etchQualityLabel(barrel.quality) }),
                        ]),
                    ]),
                    scrollWrap,
                    el("div", "pe-reforge-bottom", {}, [
                        warnSlot,
                        el("div", "pe-reforge-foot", {}, [keepBtn, useBtn]),
                    ]),
                ]),
            );
            if (prevScrollLeft || prevScrollTop) {
                scrollWrap.scrollLeft = prevScrollLeft;
                scrollWrap.scrollTop = prevScrollTop;
            }
        }
    }

    protected override say(error: unknown): void {
        const note = this.face.querySelector<HTMLElement>(".pn-note");
        if (note) toggleClass(note, "is-ok", false);
        super.say(error);
    }

    private flashInfo(message: string): void {
        const note = this.face.querySelector<HTMLElement>(".pn-note");
        if (!note) return;
        setText(note, message);
        toggleClass(note, "is-ok", true);
        setShown(note, true);
        window.setTimeout(() => {
            if (note.textContent === message) {
                setShown(note, false);
                toggleClass(note, "is-ok", false);
            }
        }, 3200);
    }
}
