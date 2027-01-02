import {
    ALWAYS_CAST_POOL,
    CIRCUITS,
    ETCHED_MAX_PROGRAM_LENGTH,
    INSCRIBABLE_BARRELS,
    RARITIES,
    SERVER_TPS,
    WEAPON_BY_ID,
    circuit,
    entryFP,
    previewProgram,
    programFP,
    validateEtchedBarrel,
    validateEtchedStats,
    type Account,
    type CircuitGroup,
    type CircuitVariant,
    type CoreId,
    type EtchQuality,
    type EtchedBarrel,
    type EtchedStats,
    type LoadoutWeapon,
    type OwnedEtchedBarrel,
    type ProgramEntry,
    type ProgramPreview,
    type ProgramShot,
    type Rarity,
    type ShotGroup,
    type WeaponId,
} from "../../../../shared/src";
import { account as currentAccount, errorText, submit as submitAccount } from "../../account";
import {
    createElementFilterBar,
    matchesElementFilter,
    matchesElementSearch,
    type ElementFilterValue,
} from "../../elements/ui";
import { elementName } from "../../elements/text";
import type { Element as ElementKind } from "../../elements/catalog";
import { formatCombat, localizeText, t } from "../../i18n";
import {
    ETCH_QUALITY_COLOR,
    GROUP_LABEL_KEY,
    barrelStackCircuitKey,
    circuitCategory,
    circuitEntryFullLabel,
    circuitEntryName,
    cloneEtchedBarrel,
    cloneEtchedStats,
    cloneProgramEntry,
    etchQualityLabel,
    etchedBarrelsEqual,
    formatManaRegenPerSec,
    formatProgramSec,
    formatProgramSummary,
    formatSecNumber,
    formatServerSec,
    parseProgramText,
    programEntriesEqual,
    programToText,
    variantLabel,
    type CatalogCircuitTab,
    type ParseProgramStock,
} from "../../program/helpers";
import { HangarCanvasEditor } from "../../hangar/canvasEditor";
import type { ColorPalette } from "../../render/colors";
import { copyTextWithFallback } from "../arena/clipboard";
import { el, isTouch, noFocus, setShown, setStyle, setText, shade, toggleClass } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { BarFill } from "../components/bar";
import { createBarrelCell, rarityTextColor, setCellCount } from "../components/barrelCell";
import { releaseCellLabels } from "../components/cellLabel";
import { confirmUnsavedDialog } from "../components/confirmDialog";
import { button, icon, setPlaceholder } from "../home/parts";
import { openOverlay, type Overlay } from "../overlay";
import {
    barrelCircuitTip,
    catalogCircuitTip,
    circuitGroupIcon,
    createCircuitCell,
    createMissingSpellCell,
    decorateSpellCell,
    programEntryTip,
    variantBadgeColor,
} from "./circuitTip";
import { createSearchField } from "./frame";
import { Tooltip } from "./tooltip";

/** Tank preview shown on the sand pad when Spell Editor opens standalone (from Bag or Mana panel). */
export interface ProgramTankPreview {
    readonly coreId: CoreId;
    readonly weapons: readonly LoadoutWeapon[];
    readonly highlightIndex: number;
    readonly palette: ColorPalette;
    readonly dpr: number;
}

export type ProgramEditorOptions =
    | {
        readonly mode: "owned";
        readonly barrelId: string;
        readonly reloadMultiplier?: number;
        readonly tankPreview?: ProgramTankPreview;
        readonly onSceneLeave?: () => void;
        readonly onSaved?: (account: Account, barrel: OwnedEtchedBarrel) => void;
        readonly onOpenInscribe?: () => void;
    }
    | {
        readonly mode: "sandbox";
        readonly etched: EtchedBarrel;
        readonly reloadMultiplier?: number;
        readonly tankPreview?: ProgramTankPreview;
        readonly onSceneLeave?: () => void;
        readonly onApply: (etched: EtchedBarrel) => void;
    };

type WarehouseTab = "barrel" | CatalogCircuitTab;

interface DraftSlot {
    readonly uid: number;
    readonly entry?: ProgramEntry;
    readonly missing?: boolean;
    readonly missingLabel?: string;
}

interface OwnedCircuitPool {
    /** Total stackable circuits available to this barrel (unmounted + originally mounted in this barrel). */
    readonly stackTotals: Map<string, { kind: WeaponId; rarity: Rarity; variant?: CircuitVariant; total: number }>;
    /** All limited circuit instances available to this barrel (unmounted + originally mounted in this barrel). */
    readonly instances: {
        id: string;
        kind: WeaponId;
        variant?: CircuitVariant;
        wear: number;
        statTrak: boolean;
        kills: number;
    }[];
}

interface FlatDropdownOption {
    readonly value: string;
    readonly label: string;
    readonly dot?: string;
}

interface FlatDropdown {
    readonly root: HTMLElement;
    readonly btn: HTMLButtonElement;
    setValue: (value: string) => void;
    close: () => void;
    isOpen: () => boolean;
}

const PREVIEW_DEBOUNCE_MS = 100;
const VARIANTS: readonly (CircuitVariant | "")[] = ["", "hit", "timer", "expire", "double"];

const TOOL_SVGS = {
    left: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M15 5 8 12l7 7"/></svg>',
    right: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>',
    remove: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" d="M6 6 18 18M18 6 6 18"/></svg>',
    clear: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" d="M4.5 7h15M9.5 7V4.8h5V7M7 7l1 12.5h8L17 7"/></svg>',
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="8.5" y="8.5" width="11" height="11" rx="2" fill="none" stroke="#fff" stroke-width="2.3"/><path fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" d="M6 15.5H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8.5a2 2 0 0 1 2 2v1"/></svg>',
    paste: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5" y="5.5" width="14" height="15" rx="2" fill="none" stroke="#fff" stroke-width="2.3"/><path fill="#fff" d="M9 3h6a1.5 1.5 0 0 1 1.5 1.5V7h-9V4.5A1.5 1.5 0 0 1 9 3Z"/><path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" d="M8.5 12h7M8.5 15.5h5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" d="M12 5v14M5 12h14"/></svg>',
} as const;

let activeEditor: ProgramEditor | null = null;

export function isProgramEditorOpen(): boolean {
    return activeEditor !== null;
}

export function closeProgramEditor(): void {
    activeEditor?.forceClose();
}

export function openProgramEditor(options: ProgramEditorOptions): void {
    activeEditor?.forceClose();
    if (options.mode === "owned") {
        const acct = currentAccount;
        const barrel = acct?.etched?.find((b) => b.id === options.barrelId);
        if (!acct || !barrel) return;
    }
    activeEditor = new ProgramEditor(options);
}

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

function entryKey(entry: ProgramEntry): string {
    if ("circuit" in entry) return `c:${entry.circuit}`;
    return `b:${entry.barrel}:${entry.rarity}:${entry.variant ?? ""}:${entry.instance ?? ""}:${entry.wear ?? ""}`;
}

function triggerSig(shot: ProgramShot): string {
    if (!shot.triggers.length) return "";
    return shot.triggers
        .map((tr) => `${tr.kind}:${tr.ticks ?? ""}:${groupSig(tr.payload)}`)
        .join(";");
}

function groupSig(group: ShotGroup): string {
    const mods = [
        group.damage,
        group.speed,
        group.lifetime,
        group.setLifetime ?? "",
        group.spread,
        group.crit,
        group.bounces,
        group.blastDamage,
        group.pattern ?? "",
        Object.entries(group.effects)
            .map(([k, v]) => `${k}=${v}`)
            .join(","),
    ].join("|");
    const shots = group.shots
        .map((s) => `${entryKey(s.entry)}:${s.count}:${triggerSig(s)}`)
        .join(",");
    return `${mods}[${shots}]`;
}

function buildOwnedPool(acct: Account, barrel: OwnedEtchedBarrel): OwnedCircuitPool {
    const stackTotals = new Map<string, { kind: WeaponId; rarity: Rarity; variant?: CircuitVariant; total: number }>();
    const addStack = (kind: WeaponId, rarity: Rarity, variant: CircuitVariant | undefined, n: number) => {
        if (n <= 0) return;
        const key = barrelStackCircuitKey(kind, rarity, variant);
        const cur = stackTotals.get(key);
        if (cur) cur.total += n;
        else stackTotals.set(key, { kind, rarity, ...(variant ? { variant } : {}), total: n });
    };
    for (const s of acct.circuits ?? []) addStack(s.kind, s.rarity, s.variant, s.count);
    for (const e of barrel.program) {
        if ("barrel" in e && !e.instance) addStack(e.barrel, e.rarity, e.variant, 1);
    }

    const instances = (acct.circuitInstances ?? [])
        .filter((inst) => inst.barrel === null || inst.barrel === barrel.id)
        .map((inst) => ({
            id: inst.id,
            kind: inst.kind,
            ...(inst.variant ? { variant: inst.variant } : {}),
            wear: inst.wear,
            statTrak: inst.statTrak,
            kills: inst.kills,
        }));
    return { stackTotals, instances };
}

class ProgramEditor {
    private readonly overlay: Overlay;
    private readonly root: HTMLElement;
    private readonly card: HTMLElement;
    private readonly tip: Tooltip;

    private readonly reloadMultiplier: number;
    private readonly initialBarrel: EtchedBarrel;
    private readonly ownedPool: OwnedCircuitPool | null;
    private draftQuality: EtchQuality;
    private draftStats: EtchedStats;
    private draftSlots: DraftSlot[] = [];
    private nextUid = 1;
    private selectedUid: number | null = null;
    private saving = false;

    // Ineffective feedback per draftSlot index synced from preview
    private ineffectiveSlotIndices = new Set<number>();

    // Header & status
    private readonly qualityBadgeEl = el("span", "pe-qbadge ol-thin");
    private readonly fpFill = new BarFill();
    private readonly fpLabel = el("span", "ol-thin");
    private readonly fpMeter = el("div", "hg-fp pr-fp-bar", {}, [this.fpFill.root, this.fpLabel]);
    private readonly attrsToggleBtn: HTMLButtonElement;
    private readonly attrsHost = el("div", "pr-attrs");
    private attrsPopOpen = false;
    private readonly copyAcctPicker = el("div", "pr-copy-picker", { hidden: true });
    private copyAcctOpen = false;

    // Open custom dropdown tracking
    private readonly dropdowns: FlatDropdown[] = [];

    // Track UI
    private readonly trackStage = el("div", "pr-track-stage");
    private readonly trackWrap = el("div", "pr-track-scroll");
    private readonly trackBar = el("div", "pr-track-bar");
    private readonly moveLeftBtn: HTMLButtonElement;
    private readonly moveRightBtn: HTMLButtonElement;
    private readonly removeBtn: HTMLButtonElement;
    private readonly clearBtn: HTMLButtonElement;
    private readonly pasteBox = el("div", "pr-paste-box", { hidden: true });
    private readonly pasteArea = el("textarea", "pr-paste-input", { rows: 1, spellcheck: "false" });
    private touchGapNodes: HTMLElement[] = [];

    // Mobile switcher between Circuits & Preview
    private readonly mobileTabs: HTMLElement;
    private readonly mobileWhBtn: HTMLButtonElement;
    private readonly mobilePrevBtn: HTMLButtonElement;
    private readonly bottomSplit = el("div", "pr-bottom");

    // Warehouse UI
    private warehouseTab: WarehouseTab = "barrel";
    private readonly whTabBtns: Record<WarehouseTab, HTMLButtonElement>;
    private readonly whSearch = el("input", "pn-search", {
        type: "search",
        maxlength: 28,
        autocomplete: "off",
        spellcheck: "false",
        enterkeyhint: "done",
    });
    private readonly whRarityDd: FlatDropdown;
    private readonly whElementBar: ReturnType<typeof createElementFilterBar>;
    private readonly whGroupBar = el("div", "pr-grp-bar", { hidden: true });
    private readonly sbControlsRow = el("div", "pr-sb-barrel-ctrl", { hidden: true });
    private readonly whScroll = el("div", "pn-scroll pr-wh-scroll");
    private readonly whEmpty = el("div", "pe-empty");
    private whRarityFilter: -1 | Rarity = -1;
    private whElementFilter: ElementFilterValue = "all";
    // Sandbox barrel circuit builder selectors
    private sbBarrelRarity: Rarity = 4;
    private sbBarrelVariant: CircuitVariant | "" = "";
    private sbCaseWear = 0.07;

    // Cached warehouse DOM tiles (avoid rebuilding 255 catalog nodes)
    private readonly catalogTiles = new Map<string, HTMLElement>();
    private readonly catalogGroups = new Map<CircuitGroup, { head: HTMLElement; grid: HTMLElement }>();
    private readonly barrelTileCache = new Map<string, HTMLElement>();
    private readonly whBarrelGrid = el("div", "pr-wh-grid");

    // Preview UI
    private readonly previewSummaryEl = el("div", "pr-prev-summary");
    private readonly previewNotesEl = el("div", "pr-prev-notes ol-thin");
    private readonly previewListEl = el("div", "pn-scroll pr-prev-list");
    private previewTimer = 0;
    private lastPreviewSig = "";

    // Footer & scene state
    private readonly statusEl = el("div", "pr-status ol-thin", { role: "status" });
    private readonly saveBtn: HTMLButtonElement;
    private readonly standaloneStage: HangarCanvasEditor | null = null;
    private readonly standaloneStageEl: HTMLElement | null = null;
    private sceneLeft = false;
    private feedbackText = "";
    private feedbackTone: "ok" | "bad" | "warn" | "" = "";

    // Drag state (pointer drag from track or warehouse)
    private drag: {
        pointerId: number;
        source: { kind: "track"; uid: number } | { kind: "warehouse"; entry: ProgramEntry };
        sourceEl: HTMLElement | null;
        startX: number;
        startY: number;
        active: boolean;
        tipOpened: boolean;
        longPressTimer: number;
        ghost: HTMLElement | null;
        dropIndex: number | null;
        outsideTrack: boolean;
    } | null = null;
    private suppressClick = false;
    private readonly dropIndicator = el("div", "pr-drop-line", { hidden: true });
    private readonly onResize = (): void => {
        this.syncTrackLayoutHelpers();
    };

    public constructor(private readonly options: ProgramEditorOptions) {
        this.reloadMultiplier = Math.max(0.01, options.reloadMultiplier ?? 1);
        if (options.mode === "owned") {
            const acct = currentAccount!;
            const barrel = acct.etched!.find((b) => b.id === options.barrelId)!;
            this.initialBarrel = cloneEtchedBarrel({
                quality: barrel.quality,
                stats: barrel.stats,
                program: barrel.program,
            });
            this.ownedPool = buildOwnedPool(acct, barrel);
        } else {
            this.initialBarrel = cloneEtchedBarrel(options.etched);
            this.ownedPool = null;
        }
        this.draftQuality = this.initialBarrel.quality;
        this.draftStats = cloneEtchedStats(this.initialBarrel.stats);
        this.draftSlots = this.initialBarrel.program.map((entry) => ({
            uid: this.nextUid++,
            entry: cloneProgramEntry(entry),
        }));

        // Floating top-left HUD controls: grey Back arrow button + compact stats toggle (short/narrow screens)
        const backBtn = button("ab ab-gray pr-back-btn pr-close", () => this.requestClose(), [
            icon(SILHOUETTES.back, "pr-back-ico"),
        ]);
        backBtn.setAttribute("aria-label", t("hangar.closePanel"));
        backBtn.title = t("hangar.closePanel");

        this.attrsToggleBtn = button("ab ab-gray pr-btn-sm pr-attrs-toggle", () => this.toggleAttrsPopover(), [
            t("prog.statsBtn"),
        ]);
        this.attrsToggleBtn.setAttribute("aria-expanded", "false");
        const topControls = el("div", "pr-top-controls", {}, [backBtn, this.attrsToggleBtn]);

        // Standalone tank preview on concentric sand pad when opened outside Hangar (Bag / Mana panel)
        if (options.tankPreview) {
            const tp = options.tankPreview;
            this.standaloneStage = new HangarCanvasEditor(tp.palette, {
                onSelect: () => {},
                onDragStart: () => {},
                onDragMove: () => {},
                onDragEnd: () => {},
            });
            this.standaloneStageEl = el("div", "pr-stage", { "aria-hidden": "true" }, [this.standaloneStage.el]);
        }

        // Track toolbar (single row at all sizes; icon + short label on desktop, icon-only on narrow/short screens)
        const mkToolBtn = (
            cls: string,
            svgStr: string,
            label: string,
            onClick: () => void,
            iconOnly = false,
        ): HTMLButtonElement => {
            const children: Node[] = [icon(svgStr, "pr-tool-ico")];
            if (!iconOnly) children.push(el("span", "pr-btn-lbl", {}, [label]));
            const b = button(`ab ${cls} pr-tool-btn`, onClick, children);
            b.title = label;
            b.setAttribute("aria-label", label);
            return b;
        };

        this.moveLeftBtn = mkToolBtn("ab-gray", TOOL_SVGS.left, t("prog.moveLeft"), () => this.moveSelected(-1), true);
        this.moveRightBtn = mkToolBtn("ab-gray", TOOL_SVGS.right, t("prog.moveRight"), () => this.moveSelected(1), true);
        this.removeBtn = mkToolBtn("ab-gray", TOOL_SVGS.remove, t("prog.remove"), () => this.removeSelected());
        this.clearBtn = mkToolBtn("ab-gray", TOOL_SVGS.clear, t("prog.clear"), () => this.clearProgram());
        const copyBtn = mkToolBtn("ab-gray", TOOL_SVGS.copy, t("prog.copyText"), () => void this.handleCopyText());
        const pasteBtn = mkToolBtn("ab-gray", TOOL_SVGS.paste, t("prog.pasteText"), () => this.togglePasteBox());

        const trackTools = el("div", "pr-track-tools", {}, [
            el("span", "pr-section-lbl ol-thin pr-track-title", {}, [t("prog.trackTitle")]),
            el("div", "pr-track-btns", {}, [
                this.moveLeftBtn,
                this.moveRightBtn,
                this.removeBtn,
                this.clearBtn,
                copyBtn,
                pasteBtn,
            ]),
        ]);

        // Paste inline overlay inside track stage (never pushes layout below)
        this.pasteArea.placeholder = t("prog.pasteHint");
        this.pasteArea.setAttribute("aria-label", t("prog.pasteText"));
        this.pasteArea.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                this.togglePasteBox(false);
            }
        });
        this.pasteBox.append(
            this.pasteArea,
            el("div", "pr-paste-acts", {}, [
                button("ab ab-gray pr-btn-sm", () => this.togglePasteBox(false), [t("inventory.cancel")]),
                button("ab ab-green pr-btn-sm", () => this.applyPastedText(), [t("prog.pasteApply")]),
            ]),
        );

        this.trackWrap.append(this.trackBar);
        this.trackStage.append(this.trackWrap, this.pasteBox);
        const trackSection = el("section", "pr-track-sec", {}, [trackTools, this.trackStage]);

        // Warehouse tabs & filters
        const mkWhTab = (id: WarehouseTab, key: "prog.tabBarrel" | "prog.tabSpecial" | "prog.tabFlow" | "prog.tabModifier") => {
            const b = button("ct-tab ol-thin", () => this.switchWarehouseTab(id), [t(key)]);
            b.setAttribute("role", "tab");
            return b;
        };
        this.whTabBtns = {
            barrel: mkWhTab("barrel", "prog.tabBarrel"),
            special: mkWhTab("special", "prog.tabSpecial"),
            flow: mkWhTab("flow", "prog.tabFlow"),
            modifier: mkWhTab("modifier", "prog.tabModifier"),
        };
        const whTabs = el("div", "ct-tabs pr-wh-tabs", { role: "tablist" }, [
            this.whTabBtns.barrel,
            this.whTabBtns.special,
            this.whTabBtns.flow,
            this.whTabBtns.modifier,
        ]);

        setPlaceholder(this.whSearch, t("prog.searchPlaceholder"));
        this.whSearch.setAttribute("aria-label", t("prog.searchAria"));
        this.whSearch.addEventListener("input", () => this.renderWarehouse());
        this.whSearch.addEventListener("keydown", (e) => {
            if (e.key === "Enter" && !e.isComposing) this.whSearch.blur();
        });

        this.whRarityDd = this.createFlatDropdown(
            [
                { value: "-1", label: t("prog.rarityAll") },
                ...RARITIES.map((r) => ({ value: String(r.id), label: localizeText(r.name), dot: r.color })),
            ],
            String(this.whRarityFilter),
            t("prog.rarityAll"),
            (val) => {
                this.whRarityFilter = Number(val) as -1 | Rarity;
                this.renderWarehouse();
            },
            "pr-wh-dd",
        );

        this.whElementBar = createElementFilterBar(this.whElementFilter, (next) => {
            this.whElementFilter = next;
            this.renderWarehouse();
        });

        if (options.mode === "sandbox") {
            this.buildSandboxBarrelControls();
        }

        const whFilters = el("div", "pr-wh-filters", {}, [
            createSearchField(this.whSearch),
            this.whRarityDd.root,
            this.whElementBar.root,
            this.whGroupBar,
        ]);

        const warehouseCol = el("section", "pr-wh-col", {}, [
            whTabs,
            whFilters,
            this.sbControlsRow,
            this.whScroll,
        ]);

        // Preview column
        const previewCol = el("section", "pr-prev-col", {}, [
            el("div", "pr-prev-head", {}, [
                el("span", "pr-section-lbl ol-thin", {}, [t("prog.previewTitle")]),
                this.previewNotesEl,
            ]),
            this.previewSummaryEl,
            this.previewListEl,
        ]);

        // Narrow screen toggle between Circuits & Preview
        this.mobileWhBtn = button("ct-tab ol-thin is-active", () => this.setMobilePane("warehouse"), [t("prog.tabCircuits")]);
        this.mobilePrevBtn = button("ct-tab ol-thin", () => this.setMobilePane("preview"), [t("prog.tabPreviewShort")]);
        this.mobileTabs = el("div", "ct-tabs pr-mobile-tabs", {}, [this.mobileWhBtn, this.mobilePrevBtn]);

        this.bottomSplit.append(this.mobileTabs, warehouseCol, previewCol);

        // Floating bottom bar (Quality badge + XP-style FP meter centered; conditional green Save/Apply on right)
        this.saveBtn = button("ab ab-green pr-foot-btn", () => void this.handleSave(), [
            t(options.mode === "sandbox" ? "prog.apply" : "prog.save"),
        ]);
        const foot = el("footer", "pr-foot", {}, [
            el("div", "pr-foot-left", {}, [this.qualityBadgeEl, this.fpMeter]),
            this.statusEl,
            el("div", "pr-foot-acts", {}, [this.saveBtn]),
        ]);

        const body = el("div", "pr-body", {}, [
            topControls,
            this.attrsHost,
            trackSection,
            this.bottomSplit,
        ]);

        this.card = el("div", `pr-card${options.mode === "sandbox" ? " is-sandbox" : ""}`, {}, [
            ...(this.standaloneStageEl ? [this.standaloneStageEl] : []),
            body,
            foot,
            this.copyAcctPicker,
        ]);
        this.root = el(
            "section",
            "pr-overlay",
            {
                id: "program-editor-overlay",
                role: "dialog",
                "aria-modal": "true",
                "aria-label": t(options.mode === "sandbox" ? "prog.sandboxTitle" : "prog.title"),
            },
            [this.card],
        );

        this.tip = new Tooltip(this.card, () => this.root.getBoundingClientRect().right - 8);
        this.root.append(this.tip.root);

        this.attachEvents();
        this.renderAttributes();
        this.syncWarehouseTabButtons();
        this.renderTrack();
        this.renderWarehouse();
        this.updateValidationAndFooter();
        this.computePreviewNow();

        this.overlay = openOverlay({
            root: this.root,
            docked: false,
            coversBelow: true,
            exitMs: 120,
            onBeforeRemove: () => {
                this.leaveScene();
                this.root.classList.remove("is-open");
                this.root.classList.add("is-closing");
            },
            onKeyDown: this.onKeyDown,
            onEscape: () => this.handleEscape(),
            onClose: () => this.cleanup(),
        });
        if (this.standaloneStage && options.tankPreview) {
            const tp = options.tankPreview;
            this.standaloneStage.render({
                coreId: tp.coreId,
                weapons: tp.weapons,
                selectedIndex: tp.highlightIndex >= 0 ? tp.highlightIndex : null,
                partnerIndex: null,
                overlapIndices: new Set(),
                readonly: true,
                symmetry: false,
                dpr: tp.dpr,
                recoil: null,
            });
        }
        void this.root.offsetWidth;
        this.root.classList.add("is-open");

        window.requestAnimationFrame(() => this.syncTrackLayoutHelpers());
    }

    // ==================== FLAT CUSTOM DROPDOWN (hg-rec-dd STYLE) ====================

    private createFlatDropdown(
        options: readonly FlatDropdownOption[],
        initial: string,
        ariaLabel: string,
        onChange: (value: string) => void,
        extraClass = "",
    ): FlatDropdown {
        let current = initial;
        let open = false;
        const dotEl = el("span", "pr-dd-dot", { "aria-hidden": "true", hidden: true });
        const txtEl = el("span", "pr-dd-txt");
        const caretEl = el("span", "pr-dd-caret", { "aria-hidden": "true" }, ["▾"]);
        const btn = el(
            "button",
            "ab ab-gray pr-dd-btn",
            {
                type: "button",
                "aria-haspopup": "listbox",
                "aria-expanded": "false",
                "aria-label": ariaLabel,
            },
            [dotEl, txtEl, caretEl],
        );
        noFocus(btn);

        const menu = el("div", "pr-dd-menu", { role: "listbox", hidden: true });
        const optBtns = new Map<string, HTMLButtonElement>();

        const syncDisplay = () => {
            const found = options.find((o) => o.value === current) ?? options[0];
            if (found) {
                setText(txtEl, found.label);
                if (found.dot) {
                    setStyle(dotEl, "--dc", found.dot);
                    setShown(dotEl, true);
                } else {
                    setShown(dotEl, false);
                }
            }
            for (const [v, b] of optBtns) {
                const active = v === current;
                toggleClass(b, "is-active", active);
                b.setAttribute("aria-selected", String(active));
            }
        };

        const setOpen = (next: boolean) => {
            if (open === next) return;
            if (next) {
                for (const dd of this.dropdowns) dd.close();
            }
            open = next;
            toggleClass(btn, "ab-blue", open);
            toggleClass(btn, "ab-gray", !open);
            btn.setAttribute("aria-expanded", String(open));
            setText(caretEl, open ? "▴" : "▾");
            setShown(menu, open);
            if (open) {
                const cardBottom = this.card.getBoundingClientRect().bottom;
                const btnBottom = btn.getBoundingClientRect().bottom;
                const avail = Math.floor(cardBottom - btnBottom - 12);
                menu.style.maxHeight = `${Math.max(88, Math.min(210, avail))}px`;
            }
        };

        for (const opt of options) {
            const children: Node[] = [];
            if (opt.dot) {
                children.push(el("span", "pr-dd-dot", { "aria-hidden": "true", style: `--dc:${opt.dot}` }));
            }
            children.push(el("span", "pr-dd-opt-txt", {}, [opt.label]));
            const optBtn = el(
                "button",
                "pr-dd-opt ol-thin",
                { type: "button", role: "option", "aria-selected": "false" },
                children,
            );
            noFocus(optBtn);
            optBtn.addEventListener("click", () => {
                if (current !== opt.value) {
                    current = opt.value;
                    syncDisplay();
                    onChange(current);
                }
                setOpen(false);
            });
            optBtns.set(opt.value, optBtn);
            menu.append(optBtn);
        }

        btn.addEventListener("click", () => setOpen(!open));
        syncDisplay();

        const root = el("div", `pr-dd ${extraClass}`.trim(), {}, [btn, menu]);
        const handle: FlatDropdown = {
            root,
            btn,
            setValue: (val: string) => {
                current = val;
                syncDisplay();
            },
            close: () => setOpen(false),
            isOpen: () => open,
        };
        this.dropdowns.push(handle);
        return handle;
    }

    private closeAllDropdowns(): boolean {
        let closed = false;
        for (const dd of this.dropdowns) {
            if (dd.isOpen()) {
                dd.close();
                closed = true;
            }
        }
        return closed;
    }

    private toggleAttrsPopover(force?: boolean): void {
        const next = force !== undefined ? force : !this.attrsPopOpen;
        this.attrsPopOpen = next;
        toggleClass(this.card, "is-attrs-open", next);
        toggleClass(this.attrsToggleBtn, "ab-blue", next);
        toggleClass(this.attrsToggleBtn, "ab-gray", !next);
        this.attrsToggleBtn.setAttribute("aria-expanded", String(next));
    }

    private attachEvents(): void {
        // Click backdrop outside card asks to close; click outside dropdown/attrs popover closes them
        this.root.addEventListener("pointerdown", (e) => {
            if (e.target === this.root) {
                this.requestClose();
                return;
            }
            const target = e.target instanceof Element ? e.target : null;
            if (target) {
                for (const dd of this.dropdowns) {
                    if (dd.isOpen() && !dd.root.contains(target)) dd.close();
                }
                if (this.attrsPopOpen && !this.attrsHost.contains(target) && !this.attrsToggleBtn.contains(target)) {
                    this.toggleAttrsPopover(false);
                }
            }
        });

        // Hide tooltip on scroll
        this.card.addEventListener("scroll", () => {
            if (!this.tip.isPinned) this.tip.hide();
        }, { capture: true, passive: true });

        // Hover / touch / focus tooltips for circuit tiles & track slots & always-cast & Base DPS
        const findTipNode = (target: Element): HTMLElement | null =>
            target.closest<HTMLElement>("[data-tip-catalog], [data-tip-slot], [data-tip-wh-barrel], [data-tip-text]");
        const showTipFor = (node: HTMLElement | null, pin = false) => {
            if (!node) return this.tip.hide();
            const content = this.buildTooltipContent(node);
            if (!content) return this.tip.hide();
            this.tip.show(node, content, { over: true, pin });
            if (!isTouch()) this.avoidTipOverlap(node);
        };
        this.previewSummaryEl.addEventListener("click", (e) => {
            const node = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-tip-text]") : null;
            if (!node) return;
            if (this.tip.isVisible() && this.tip.isAbout(node)) this.tip.hide();
            else showTipFor(node, true);
        });
        this.card.addEventListener("pointerover", (e) => {
            if (e.pointerType !== "mouse" || isTouch() || this.drag?.active || this.tip.isPinned) return;
            const node = e.target instanceof Element ? findTipNode(e.target) : null;
            if (node && this.tip.isAbout(node)) {
                this.tip.cancelHide();
                return;
            }
            showTipFor(node, false);
        });
        this.card.addEventListener("pointerleave", () => {
            if (!this.tip.isPinned) this.tip.hide();
        });
        this.card.addEventListener("contextmenu", (e) => {
            if (isTouch() || !(e.target instanceof Element)) return;
            const node = findTipNode(e.target);
            if (!node) return;
            e.preventDefault();
            if (this.tip.isPinned && this.tip.isAbout(node)) this.tip.hide();
            else showTipFor(node, true);
        });
        this.card.addEventListener("focusin", (e) => {
            if (e.target instanceof Element && e.target.matches(":focus-visible")) {
                showTipFor(findTipNode(e.target), false);
            }
        });
        this.card.addEventListener("focusout", () => {
            if (!this.tip.isPinned) this.tip.hide();
        });
        this.tip.root.addEventListener("click", ({ target }) => {
            if (isTouch() && !(target instanceof Element && target.closest("button"))) this.tip.hide();
        });

        // Pointer drag on track slots
        this.trackBar.addEventListener("pointerdown", (e) => {
            if (e.button !== 0) return;
            const slotEl = e.target instanceof Element ? e.target.closest<HTMLElement>(".pr-slot") : null;
            if (!slotEl) return;
            const uid = Number(slotEl.dataset.uid);
            if (!Number.isFinite(uid)) return;
            this.beginDrag(e, { kind: "track", uid }, slotEl);
        });

        // Click on track slots or touch move-gaps
        this.trackBar.addEventListener("click", (e) => {
            if (this.suppressClick) {
                this.suppressClick = false;
                return;
            }
            const target = e.target instanceof Element ? e.target : null;
            if (!target) return;
            const gapEl = target.closest<HTMLElement>(".pr-gap");
            if (gapEl && this.selectedUid !== null) {
                const toIdx = Number(gapEl.dataset.gap);
                this.moveSlotToIndex(this.selectedUid, toIdx);
                return;
            }
            const slotEl = target.closest<HTMLElement>(".pr-slot");
            if (!slotEl) {
                this.selectedUid = null;
                this.renderTrack();
                return;
            }
            const uid = Number(slotEl.dataset.uid);
            this.selectedUid = this.selectedUid === uid ? null : uid;
            this.renderTrack();
        });

        // Pointer drag & click on warehouse tiles
        this.whScroll.addEventListener("pointerdown", (e) => {
            if (e.button !== 0) return;
            const tile = e.target instanceof Element ? e.target.closest<HTMLElement>(".pr-wh-tile") : null;
            if (!tile || tile.classList.contains("is-empty-stock")) return;
            const entry = this.entryFromWarehouseTile(tile);
            if (!entry) return;
            this.beginDrag(e, { kind: "warehouse", entry }, tile);
        });
        this.whScroll.addEventListener("click", (e) => {
            if (this.suppressClick) {
                this.suppressClick = false;
                return;
            }
            const tile = e.target instanceof Element ? e.target.closest<HTMLElement>(".pr-wh-tile") : null;
            if (!tile || tile.classList.contains("is-empty-stock")) return;
            const entry = this.entryFromWarehouseTile(tile);
            if (!entry) return;
            this.tip.hide();
            this.insertCircuitEntry(entry);
        });

        window.addEventListener("resize", this.onResize);
    }

    /** Ensure desktop tooltip never overlaps the hovered cell even on tight viewports. */
    private avoidTipOverlap(anchor: HTMLElement): void {
        const tipEl = this.tip.root;
        if (tipEl.hidden) return;
        const host = this.root.getBoundingClientRect();
        const cell = anchor.getBoundingClientRect();
        const tr = tipEl.getBoundingClientRect();
        const intersects =
            tr.left < cell.right + 2 &&
            tr.right > cell.left - 2 &&
            tr.top < cell.bottom + 2 &&
            tr.bottom > cell.top - 2;
        if (!intersects) return;
        const gap = 8;
        const belowY = cell.bottom + gap;
        const aboveY = cell.top - gap - tr.height;
        let nextTop = belowY + tr.height <= host.bottom - gap ? belowY : aboveY;
        nextTop = Math.max(host.top + gap, Math.min(nextTop, host.bottom - gap - tr.height));
        const nextLeft = Math.max(host.left + gap, Math.min(cell.left, host.right - gap - tr.width));
        tipEl.style.left = `${Math.round(nextLeft - host.left)}px`;
        tipEl.style.top = `${Math.round(nextTop - host.top)}px`;
    }

    private readonly onKeyDown = (e: KeyboardEvent): void => {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        const active = document.activeElement;
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) {
            return;
        }
        if (this.selectedUid === null) return;
        if (e.key === "ArrowLeft") {
            e.preventDefault();
            this.moveSelected(-1);
        } else if (e.key === "ArrowRight") {
            e.preventDefault();
            this.moveSelected(1);
        } else if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            this.removeSelected();
        }
    };

    private handleEscape(): boolean {
        if (this.tip.isPinned) {
            this.tip.hide();
            return true;
        }
        if (this.closeAllDropdowns()) {
            return true;
        }
        if (this.attrsPopOpen) {
            this.toggleAttrsPopover(false);
            return true;
        }
        if (this.copyAcctOpen) {
            this.toggleCopyAccountPicker(false);
            return true;
        }
        if (!this.pasteBox.hidden) {
            this.togglePasteBox(false);
            return true;
        }
        if (this.selectedUid !== null) {
            this.selectedUid = null;
            this.renderTrack();
            return true;
        }
        if (this.isDirty()) {
            this.confirmUnsaved();
            return true;
        }
        return false;
    }

    private requestClose(afterClose?: () => void): void {
        if (this.isDirty()) {
            this.confirmUnsaved(afterClose);
            return;
        }
        this.forceClose();
        afterClose?.();
    }

    private confirmUnsaved(afterClose?: () => void): void {
        const err = this.validateDraft();
        confirmUnsavedDialog({
            title: t("hangar.unsavedTitle"),
            text: t("prog.unsavedBody"),
            saveLabel: t("hangar.saveAndClose"),
            discardLabel: t("hangar.discardChanges"),
            keepLabel: t("hangar.keepEditing"),
            saveDisabledReason: err ? t("hangar.saveBlockedReason", { reason: err }) : undefined,
            onSave: async () => {
                const ok = await this.handleSave();
                if (ok) {
                    afterClose?.();
                    return true;
                }
                return this.feedbackText || this.validateDraft() || false;
            },
            onDiscard: () => {
                this.forceClose();
                afterClose?.();
            },
        });
    }

    public forceClose(): void {
        this.overlay.close();
    }

    private leaveScene(): void {
        if (this.sceneLeft) return;
        this.sceneLeft = true;
        const hud = document.getElementById("arena-hud");
        if (hud) {
            hud.style.removeProperty("--pr-cam-x");
            hud.style.removeProperty("--pr-cam-y");
            hud.style.removeProperty("--pr-cam-scale");
        }
        this.options.onSceneLeave?.();
    }

    private cleanup(): void {
        this.leaveScene();
        this.standaloneStage?.destroy();
        window.clearTimeout(this.previewTimer);
        this.cancelDrag();
        this.tip.hide();
        releaseCellLabels(this.root);
        window.removeEventListener("resize", this.onResize);
        if (activeEditor === this) activeEditor = null;
    }

    private buildCurrentBarrel(): EtchedBarrel {
        const program: ProgramEntry[] = [];
        for (const s of this.draftSlots) {
            if (!s.missing && s.entry) program.push(cloneProgramEntry(s.entry));
        }
        return {
            quality: this.draftQuality,
            stats: cloneEtchedStats(this.draftStats),
            program,
        };
    }

    private isDirty(): boolean {
        if (this.draftSlots.some((s) => s.missing)) return true;
        const cur = this.buildCurrentBarrel();
        if (this.options.mode === "sandbox") {
            return !etchedBarrelsEqual(cur, this.initialBarrel);
        }
        return !programEntriesEqual(cur.program, this.initialBarrel.program);
    }

    private usedFP(): number {
        return this.draftSlots.reduce((sum, s) => sum + (s.entry ? entryFP(s.entry) : 1), 0);
    }

    private setFeedback(text: string, tone: "ok" | "bad" | "warn" | "" = ""): void {
        this.feedbackText = text;
        this.feedbackTone = tone;
        this.updateValidationAndFooter();
    }

    private setMobilePane(pane: "warehouse" | "preview"): void {
        toggleClass(this.bottomSplit, "is-show-preview", pane === "preview");
        toggleClass(this.mobileWhBtn, "is-active", pane === "warehouse");
        toggleClass(this.mobilePrevBtn, "is-active", pane === "preview");
    }

    // ==================== ATTRIBUTES (OWNED READONLY / SANDBOX EDITABLE) ====================

    private renderAttributes(): void {
        const qBg = ETCH_QUALITY_COLOR[this.draftQuality];
        setText(this.qualityBadgeEl, etchQualityLabel(this.draftQuality));
        setStyle(this.qualityBadgeEl, "background", qBg);
        setStyle(this.qualityBadgeEl, "border-color", shade(qBg));

        if (this.options.mode === "owned") {
            const s = this.draftStats;
            const alwaysDef = s.always ? circuit(s.always) : undefined;
            const cell = (k: string, v: string, cls = "", tipCatalog?: string) => {
                const node = el("div", `pr-attr ${cls}`.trim(), {}, [
                    el("span", "pr-attr-k", {}, [k]),
                    el("span", "pr-attr-v ol-thin", {}, [v]),
                ]);
                if (tipCatalog) node.dataset.tipCatalog = tipCatalog;
                return node;
            };
            this.attrsHost.replaceChildren(
                cell(t("etch.statCap"), String(s.capacity), "is-cap"),
                cell(t("etch.statDelay"), formatProgramSec(s.delay, this.reloadMultiplier)),
                cell(t("etch.statRecharge"), formatProgramSec(s.recharge, this.reloadMultiplier)),
                cell(t("etch.statManaMax"), String(s.manaMax), "is-mana"),
                cell(t("etch.statManaRegen"), formatManaRegenPerSec(s.manaRegen, this.reloadMultiplier), "is-mana"),
                cell(t("etch.statCasts"), String(s.casts)),
                cell(t("etch.statSpread"), t("etch.deg", { val: s.spread })),
                cell(t("etch.statSpeed"), t("etch.mul", { val: s.speed })),
                cell(t("etch.statShuffle"), t(s.shuffle ? "etch.shuffleYes" : "etch.shuffleNo"), s.shuffle ? "is-warn" : "is-good"),
                cell(
                    t("etch.statAlways"),
                    alwaysDef ? localizeText(alwaysDef.name) : t("etch.alwaysNone"),
                    alwaysDef ? "is-always" : "",
                    alwaysDef?.id,
                ),
            );
            return;
        }

        // Sandbox editable attributes (all custom flat dropdowns, aligned grid, fixed hints)
        const s = this.draftStats;
        const makeNum = (
            label: string,
            value: number,
            min: number,
            max: number,
            step: string,
            onVal: (v: number) => void,
            hint?: string,
        ) => {
            const inp = el("input", "pr-sb-num", {
                type: "number",
                min: String(min),
                max: String(max),
                step,
                value: String(value),
            });
            const hintEl = hint !== undefined ? el("span", "pr-sb-hint", {}, [hint]) : null;
            inp.addEventListener("input", () => {
                const n = Number(inp.value);
                if (!Number.isFinite(n)) return;
                onVal(n);
                if (hintEl) {
                    if (label === t("etch.statDelay") || label === t("etch.statRecharge")) {
                        setText(hintEl, formatProgramSec(n, this.reloadMultiplier));
                    } else if (label === t("etch.statManaRegen")) {
                        setText(hintEl, formatManaRegenPerSec(n, this.reloadMultiplier));
                    }
                }
                this.onDraftChanged();
            });
            return el("label", "pr-sb-field", {}, [
                el("span", "pr-sb-lbl", {}, [label, ...(hintEl ? [hintEl] : [])]),
                inp,
            ]);
        };

        const qDd = this.createFlatDropdown(
            ([1, 2, 3, 4, 5, 6] as EtchQuality[]).map((q) => ({
                value: String(q),
                label: etchQualityLabel(q),
                dot: ETCH_QUALITY_COLOR[q],
            })),
            String(this.draftQuality),
            t("prog.sbQuality"),
            (val) => {
                this.draftQuality = Number(val) as EtchQuality;
                const bg = ETCH_QUALITY_COLOR[this.draftQuality];
                setText(this.qualityBadgeEl, etchQualityLabel(this.draftQuality));
                setStyle(this.qualityBadgeEl, "background", bg);
                setStyle(this.qualityBadgeEl, "border-color", shade(bg));
                this.onDraftChanged();
            },
            "pr-sb-dd",
        );

        const alwaysDd = this.createFlatDropdown(
            [
                { value: "", label: t("etch.alwaysNone") },
                ...ALWAYS_CAST_POOL.map((id) => {
                    const def = circuit(id);
                    return { value: id, label: def ? localizeText(def.name) : id };
                }),
            ],
            s.always ?? "",
            t("etch.statAlways"),
            (val) => {
                this.draftStats = {
                    ...this.draftStats,
                    always: val || undefined,
                };
                if (!val) delete (this.draftStats as { always?: string }).always;
                this.onDraftChanged();
            },
            "pr-sb-dd is-wide",
        );

        const shufBtn = button(`ab ${s.shuffle ? "ab-blue" : "ab-gray"} pr-btn-sm pr-sb-shuf`, () => {
            this.draftStats = { ...this.draftStats, shuffle: !this.draftStats.shuffle };
            toggleClass(shufBtn, "ab-blue", this.draftStats.shuffle);
            toggleClass(shufBtn, "ab-gray", !this.draftStats.shuffle);
            setText(shufBtn, t(this.draftStats.shuffle ? "etch.shuffleYes" : "etch.shuffleNo"));
            this.onDraftChanged();
        }, [t(s.shuffle ? "etch.shuffleYes" : "etch.shuffleNo")]);

        const copyAcctBtn = button("ab ab-gray pr-btn-sm pr-sb-copy", () => this.toggleCopyAccountPicker(), [
            t("prog.sbCopyAccount"),
        ]);
        const hasOwned = Boolean(currentAccount?.etched?.length);
        if (!hasOwned) {
            copyAcctBtn.disabled = true;
            copyAcctBtn.title = t("prog.sbCopyEmpty");
        }

        this.attrsHost.replaceChildren(
            el("div", "pr-sb-field", {}, [el("span", "pr-sb-lbl", {}, [t("prog.sbQuality")]), qDd.root]),
            makeNum(t("etch.statCap"), s.capacity, 1, 64, "1", (v) => {
                this.draftStats = { ...this.draftStats, capacity: Math.round(v) };
                this.renderTrack();
            }),
            makeNum(
                t("etch.statDelay"),
                s.delay,
                -120,
                600,
                "1",
                (v) => { this.draftStats = { ...this.draftStats, delay: v }; },
                formatProgramSec(s.delay, this.reloadMultiplier),
            ),
            makeNum(
                t("etch.statRecharge"),
                s.recharge,
                0,
                2000,
                "1",
                (v) => { this.draftStats = { ...this.draftStats, recharge: v }; },
                formatProgramSec(s.recharge, this.reloadMultiplier),
            ),
            makeNum(t("etch.statManaMax"), s.manaMax, 0, 100000, "10", (v) => {
                this.draftStats = { ...this.draftStats, manaMax: v };
            }),
            makeNum(
                t("etch.statManaRegen"),
                s.manaRegen,
                0,
                1000,
                "0.1",
                (v) => { this.draftStats = { ...this.draftStats, manaRegen: v }; },
                formatManaRegenPerSec(s.manaRegen, this.reloadMultiplier),
            ),
            makeNum(t("etch.statCasts"), s.casts, 1, 10, "1", (v) => {
                this.draftStats = { ...this.draftStats, casts: Math.round(v) };
            }),
            makeNum(t("etch.statSpread"), s.spread, -60, 60, "1", (v) => {
                this.draftStats = { ...this.draftStats, spread: v };
            }),
            makeNum(t("etch.statSpeed"), s.speed, 0, 20, "0.05", (v) => {
                this.draftStats = { ...this.draftStats, speed: v };
            }),
            el("div", "pr-sb-field", {}, [el("span", "pr-sb-lbl", {}, [t("etch.statShuffle")]), shufBtn]),
            el("div", "pr-sb-field is-wide", {}, [el("span", "pr-sb-lbl", {}, [t("etch.statAlways")]), alwaysDd.root]),
            el("div", "pr-sb-field is-act", {}, [copyAcctBtn]),
        );
    }

    private toggleCopyAccountPicker(force?: boolean): void {
        const next = force !== undefined ? force : !this.copyAcctOpen;
        this.copyAcctOpen = next;
        setShown(this.copyAcctPicker, next);
        if (!next) return;
        const owned = currentAccount?.etched ?? [];
        const close = button("ab ab-gray pr-btn-sm", () => this.toggleCopyAccountPicker(false), [t("menu.close")]);
        if (!owned.length) {
            this.copyAcctPicker.replaceChildren(
                el("div", "pr-copy-head", {}, [el("span", "ol-thin", {}, [t("prog.sbCopyEmpty")]), close]),
            );
            return;
        }
        const rows = owned.map((b) => {
            const used = programFP(b.program);
            const rowBtn = button("pr-copy-row", () => {
                this.draftQuality = b.quality;
                this.draftStats = cloneEtchedStats(b.stats);
                // Strip account instance ids so Sandbox transmits full etched payload
                this.draftSlots = b.program.map((e) => {
                    if ("circuit" in e) return { uid: this.nextUid++, entry: { circuit: e.circuit } };
                    return {
                        uid: this.nextUid++,
                        entry: {
                            barrel: e.barrel,
                            rarity: e.rarity,
                            ...(e.variant ? { variant: e.variant } : {}),
                            ...(e.wear !== undefined ? { wear: e.wear } : {}),
                        },
                    };
                });
                this.selectedUid = null;
                this.toggleCopyAccountPicker(false);
                this.renderAttributes();
                this.onDraftChanged();
                this.setFeedback(t("prog.sbCopyDone"), "ok");
            }, [
                el("span", "pe-qbadge ol-thin", {
                    style: `background:${ETCH_QUALITY_COLOR[b.quality]};border-color:${shade(ETCH_QUALITY_COLOR[b.quality])}`,
                }, [etchQualityLabel(b.quality)]),
                el("span", "pr-copy-cap ol-thin", {}, [t("etch.capUsed", { used, cap: b.stats.capacity })]),
                el("span", "pr-copy-prog", {}, [formatProgramSummary(b.program, 4)]),
            ]);
            return rowBtn;
        });
        this.copyAcctPicker.replaceChildren(
            el("div", "pr-copy-head", {}, [el("span", "ol-thin", {}, [t("prog.sbCopyPick")]), close]),
            el("div", "pn-scroll pr-copy-list", {}, rows),
        );
    }

    // ==================== PROGRAM TRACK ====================

    private onDraftChanged(scrollToUid?: number): void {
        this.renderTrack(scrollToUid);
        this.renderWarehouse();
        this.updateValidationAndFooter();
        this.schedulePreview();
    }

    private isSlotIneffective(slot: DraftSlot, index: number): boolean {
        if (slot.missing || !slot.entry) return false;
        return this.ineffectiveSlotIndices.has(index);
    }

    private syncTrackIneffective(): void {
        const slotEls = this.trackBar.querySelectorAll<HTMLElement>(".pr-slot");
        slotEls.forEach((slotEl) => {
            const idx = Number(slotEl.dataset.tipSlot);
            const slot = this.draftSlots[idx];
            if (!slot) return;
            const ineff = this.isSlotIneffective(slot, idx);
            toggleClass(slotEl, "is-ineff", ineff);
            let warnBadge = slotEl.querySelector<HTMLElement>(".pr-slot-warn");
            if (ineff && !slot.missing) {
                if (!warnBadge) {
                    warnBadge = el("span", "pr-slot-warn ol-thin", { title: t("prog.ineffTip") }, ["!"]);
                    slotEl.append(warnBadge);
                }
            } else if (warnBadge) {
                warnBadge.remove();
            }
        });
    }

    private renderTrack(scrollToUid?: number): void {
        const prevTop = this.trackWrap.scrollTop;
        const prevLeft = this.trackWrap.scrollLeft;

        const cap = Math.max(1, this.draftStats.capacity);
        const used = this.usedFP();
        const over = used > cap;

        this.fpFill.set(cap > 0 ? Math.min(1, used / cap) : 1);
        toggleClass(this.fpFill.root, "is-over", over);
        setText(this.fpLabel, t("hangar.firepower", { used, cap }));

        const selIdx = this.selectedUid !== null
            ? this.draftSlots.findIndex((s) => s.uid === this.selectedUid)
            : -1;
        if (selIdx < 0) this.selectedUid = null;

        this.moveLeftBtn.disabled = selIdx <= 0;
        this.moveRightBtn.disabled = selIdx < 0 || selIdx >= this.draftSlots.length - 1;
        this.removeBtn.disabled = selIdx < 0;
        toggleClass(this.removeBtn, "ab-red", selIdx >= 0);
        toggleClass(this.removeBtn, "ab-gray", selIdx < 0);
        const hasSlots = this.draftSlots.length > 0;
        this.clearBtn.disabled = !hasSlots;
        toggleClass(this.clearBtn, "ab-red", hasSlots);
        toggleClass(this.clearBtn, "ab-gray", !hasSlots);

        const empty = this.draftSlots.length === 0;

        const nodes: HTMLElement[] = [];
        this.touchGapNodes = [];

        if (!empty) {
            let accFp = 0;
            for (let i = 0; i < this.draftSlots.length; i++) {
                const slot = this.draftSlots[i];
                const fp = slot.entry ? Math.max(1, entryFP(slot.entry)) : 1;
                accFp += fp;
                const isOverSlot = accFp > cap;
                const isIneff = this.isSlotIneffective(slot, i);
                nodes.push(this.buildTrackSlotEl(slot, i, fp, slot.uid === this.selectedUid, isOverSlot, isIneff));
            }
        }

        if (used < cap) {
            nodes.push(
                el("div", "pr-slot-empty", { "aria-hidden": "true" }, [icon(TOOL_SVGS.plus, "pr-slot-empty-ico")]),
            );
        }
        if (empty) {
            nodes.push(el("span", "pr-track-empty ol-thin", {}, [t("prog.trackEmpty")]));
        }

        // Touch-only zero-shift overlay gaps: positioned absolutely between slots after DOM sync
        if (!empty && selIdx >= 0 && isTouch()) {
            for (let i = 0; i <= this.draftSlots.length; i++) {
                if (i === selIdx || i === selIdx + 1) continue;
                const gap = el("button", "pr-gap", {
                    type: "button",
                    "data-gap": String(i),
                    title: t("prog.insertHere"),
                    "aria-label": t("prog.insertHere"),
                });
                noFocus(gap);
                this.touchGapNodes.push(gap);
                nodes.push(gap);
            }
        }

        nodes.push(this.dropIndicator);
        this.trackBar.replaceChildren(...nodes);
        const totalCells = this.draftSlots.length + (used < cap ? 1 : 0);
        const density = totalCells > 20 ? "dense" : totalCells > 10 ? "medium" : "normal";
        this.card.dataset.trackDensity = density;
        this.syncSceneCamera(density);
        this.syncTrackLayoutHelpers();

        this.trackWrap.scrollTop = prevTop;
        this.trackWrap.scrollLeft = prevLeft;
        if (scrollToUid !== undefined) {
            const target = this.trackBar.querySelector<HTMLElement>(`.pr-slot[data-uid="${scrollToUid}"]`);
            target?.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
    }

    private syncSceneCamera(density: "normal" | "medium" | "dense"): void {
        const hud = document.getElementById("arena-hud");
        if (!hud) return;
        const sb = this.options.mode === "sandbox";
        const compactH = window.innerHeight <= 760;
        let scale: number;
        let yPx: number;
        if (sb) {
            scale = density === "dense" ? 0.56 : density === "medium" ? 0.62 : 0.68;
            yPx = density === "dense" ? -18 : density === "medium" ? 2 : 22;
        } else if (compactH) {
            scale = density === "dense" ? 0.58 : density === "medium" ? 0.66 : 0.74;
            yPx = density === "dense" ? -42 : density === "medium" ? -20 : 2;
        } else {
            scale = density === "dense" ? 0.64 : density === "medium" ? 0.72 : 0.8;
            yPx = density === "dense" ? -68 : density === "medium" ? -42 : -16;
        }
        hud.style.setProperty("--pr-cam-x", "-20px");
        hud.style.setProperty("--pr-cam-y", `${yPx}px`);
        hud.style.setProperty("--pr-cam-scale", String(scale));
    }

    private syncTrackLayoutHelpers(): void {
        if (!this.touchGapNodes.length) return;
        const slotEls = Array.from(this.trackBar.querySelectorAll<HTMLElement>(".pr-slot"));
        if (!slotEls.length) return;
        for (const gap of this.touchGapNodes) {
            const idx = Number(gap.dataset.gap);
            let x = 2;
            let y = slotEls[0].offsetTop;
            let h = slotEls[0].offsetHeight;
            if (idx <= 0) {
                x = Math.max(2, slotEls[0].offsetLeft - 3);
                y = slotEls[0].offsetTop;
                h = slotEls[0].offsetHeight;
            } else if (idx >= slotEls.length) {
                const last = slotEls[slotEls.length - 1];
                x = last.offsetLeft + last.offsetWidth + 3;
                y = last.offsetTop;
                h = last.offsetHeight;
            } else {
                const prev = slotEls[idx - 1];
                const next = slotEls[idx];
                if (Math.abs(prev.offsetTop - next.offsetTop) <= 4) {
                    x = Math.round((prev.offsetLeft + prev.offsetWidth + next.offsetLeft) * 0.5);
                    y = prev.offsetTop;
                    h = prev.offsetHeight;
                } else {
                    x = Math.max(2, next.offsetLeft - 3);
                    y = next.offsetTop;
                    h = next.offsetHeight;
                }
            }
            gap.style.left = `${x}px`;
            gap.style.top = `${y}px`;
            gap.style.height = `${h}px`;
        }
    }

    private buildTrackSlotEl(
        slot: DraftSlot,
        index: number,
        fp: number,
        selected: boolean,
        overflow: boolean,
        ineffective: boolean,
    ): HTMLElement {
        const entry = slot.entry;
        let node: HTMLElement;

        if (!entry) {
            node = createMissingSpellCell(slot.missingLabel ?? "?", fp, "pr-slot");
        } else if ("circuit" in entry) {
            const def = circuit(entry.circuit);
            node = def
                ? createCircuitCell(def, { named: true, pressable: true, fp, extraClass: "pr-slot" })
                : createMissingSpellCell(slot.missingLabel ?? entry.circuit, fp, "pr-slot");
        } else {
            node = createBarrelCell({
                kind: entry.barrel,
                rarity: entry.rarity,
                count: 1,
                named: true,
                pressable: true,
                wear: entry.wear,
                extraClass: "pr-cell pr-slot",
            });
            decorateSpellCell(node, { fp, variant: entry.variant });
        }

        node.dataset.uid = String(slot.uid);
        node.dataset.tipSlot = String(index);
        toggleClass(node, "is-selected", selected);
        toggleClass(node, "is-over", overflow);
        toggleClass(node, "is-missing", Boolean(slot.missing));
        toggleClass(node, "is-ineff", ineffective && !slot.missing);
        if (ineffective && !slot.missing) {
            node.append(el("span", "pr-slot-warn ol-thin", { title: t("prog.ineffTip") }, ["!"]));
        }
        return node;
    }

    private canAddOwnedEntry(entry: ProgramEntry): boolean {
        if (!this.ownedPool || !("barrel" in entry)) return true;
        const { stacks, mountedInstances } = this.remainingCounts();
        if (entry.instance) return !mountedInstances.has(entry.instance);
        const k = barrelStackCircuitKey(entry.barrel, entry.rarity, entry.variant);
        return (stacks.get(k) ?? 0) > 0;
    }

    private insertCircuitEntry(entry: ProgramEntry, atIndex?: number): void {
        if (!this.canAddOwnedEntry(entry)) return;
        if (this.draftSlots.length >= ETCHED_MAX_PROGRAM_LENGTH) {
            this.setFeedback(t("prog.tooLong", { count: this.draftSlots.length, max: ETCHED_MAX_PROGRAM_LENGTH }), "bad");
            return;
        }
        const slot: DraftSlot = { uid: this.nextUid++, entry: cloneProgramEntry(entry) };
        let insertIdx: number;
        if (atIndex !== undefined) {
            insertIdx = Math.max(0, Math.min(this.draftSlots.length, atIndex));
        } else if (this.selectedUid !== null) {
            const selIdx = this.draftSlots.findIndex((s) => s.uid === this.selectedUid);
            insertIdx = selIdx >= 0 ? selIdx + 1 : this.draftSlots.length;
        } else {
            insertIdx = this.draftSlots.length;
        }
        this.draftSlots.splice(insertIdx, 0, slot);
        this.selectedUid = slot.uid;
        this.feedbackText = "";
        this.onDraftChanged(slot.uid);
    }

    private moveSelected(delta: -1 | 1): void {
        if (this.selectedUid === null) return;
        const idx = this.draftSlots.findIndex((s) => s.uid === this.selectedUid);
        if (idx < 0) return;
        const next = idx + delta;
        if (next < 0 || next >= this.draftSlots.length) return;
        const [item] = this.draftSlots.splice(idx, 1);
        this.draftSlots.splice(next, 0, item);
        this.onDraftChanged(item.uid);
    }

    private moveSlotToIndex(uid: number, targetIdx: number): void {
        const from = this.draftSlots.findIndex((s) => s.uid === uid);
        if (from < 0) return;
        const [item] = this.draftSlots.splice(from, 1);
        const adjusted = targetIdx > from ? targetIdx - 1 : targetIdx;
        const clamped = Math.max(0, Math.min(this.draftSlots.length, adjusted));
        this.draftSlots.splice(clamped, 0, item);
        this.selectedUid = uid;
        this.onDraftChanged(uid);
    }

    private removeSlotByUid(uid: number): void {
        const idx = this.draftSlots.findIndex((s) => s.uid === uid);
        if (idx < 0) return;
        this.draftSlots.splice(idx, 1);
        if (this.selectedUid === uid) {
            const neighbor = this.draftSlots[Math.min(idx, this.draftSlots.length - 1)];
            this.selectedUid = neighbor?.uid ?? null;
        }
        this.feedbackText = "";
        this.onDraftChanged();
    }

    private removeSelected(): void {
        if (this.selectedUid !== null) this.removeSlotByUid(this.selectedUid);
    }

    private clearProgram(): void {
        if (!this.draftSlots.length) return;
        this.draftSlots = [];
        this.selectedUid = null;
        this.feedbackText = "";
        this.onDraftChanged();
    }

    // ==================== COPY / PASTE TEXT ====================

    private async handleCopyText(): Promise<void> {
        const entries = this.draftSlots.map((s) => s.entry).filter((e): e is ProgramEntry => Boolean(e));
        const text = programToText(entries);
        if (!text) return;
        const ok = await copyTextWithFallback(text);
        if (ok) this.setFeedback(t("prog.copied"), "ok");
    }

    private togglePasteBox(force?: boolean): void {
        const show = force !== undefined ? force : this.pasteBox.hidden;
        setShown(this.pasteBox, show);
        if (show) {
            this.pasteArea.value = "";
            this.pasteArea.focus();
        } else {
            this.pasteArea.blur();
        }
    }

    private applyPastedText(): void {
        const raw = this.pasteArea.value.trim();
        if (!raw) {
            this.setFeedback(t("prog.pasteEmpty"), "warn");
            return;
        }
        let stock: ParseProgramStock | undefined;
        if (this.ownedPool) {
            const stacks = new Map<string, number>();
            for (const [k, v] of this.ownedPool.stackTotals) stacks.set(k, v.total);
            stock = {
                stacks,
                instances: this.ownedPool.instances.map((x) => ({
                    id: x.id,
                    kind: x.kind,
                    ...(x.variant ? { variant: x.variant } : {}),
                    wear: x.wear,
                })),
            };
        }
        const parsed = parseProgramText(raw, stock);
        if (!parsed.length) {
            this.setFeedback(t("prog.pasteEmpty"), "warn");
            return;
        }
        this.draftSlots = parsed.map((p) => ({
            uid: this.nextUid++,
            ...(p.entry ? { entry: p.entry } : {}),
            ...(p.missing ? { missing: true, missingLabel: p.raw } : {}),
        }));
        this.selectedUid = null;
        this.togglePasteBox(false);
        const missingCount = this.draftSlots.filter((s) => s.missing).length;
        this.onDraftChanged();
        if (missingCount > 0) {
            this.setFeedback(t("prog.pasteMissingWarn", { total: parsed.length, missing: missingCount }), "warn");
        } else {
            this.setFeedback(t("prog.pasteDone", { total: parsed.length }), "ok");
        }
    }

    // ==================== POINTER DRAG (INSERT / REORDER / REMOVE) ====================

    private beginDrag(
        e: PointerEvent,
        source: { kind: "track"; uid: number } | { kind: "warehouse"; entry: ProgramEntry },
        sourceEl: HTMLElement | null = null,
    ): void {
        this.cancelDrag();
        const state = {
            pointerId: e.pointerId,
            source,
            sourceEl,
            startX: e.clientX,
            startY: e.clientY,
            active: false,
            tipOpened: false,
            longPressTimer: 0,
            ghost: null as HTMLElement | null,
            dropIndex: null as number | null,
            outsideTrack: false,
        };
        if (e.pointerType === "touch" && sourceEl) {
            state.longPressTimer = window.setTimeout(() => {
                state.longPressTimer = 0;
                if (this.drag !== state || state.active) return;
                const content = this.buildTooltipContent(sourceEl);
                if (content) {
                    state.tipOpened = true;
                    this.tip.show(sourceEl, content, { over: true, pin: true });
                }
            }, 380);
        }
        this.drag = state;
        window.addEventListener("pointermove", this.onDragMove, { passive: false });
        window.addEventListener("pointerup", this.onDragUp);
        window.addEventListener("pointercancel", this.onDragCancel);
    }

    private readonly onDragMove = (e: PointerEvent): void => {
        const d = this.drag;
        if (!d || e.pointerId !== d.pointerId) return;
        const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
        if (!d.active) {
            if (dist < (e.pointerType === "touch" ? 12 : 6)) return;
            if (d.longPressTimer) {
                window.clearTimeout(d.longPressTimer);
                d.longPressTimer = 0;
            }
            d.active = true;
            this.tip.hide();
            const label = d.source.kind === "warehouse"
                ? circuitEntryName(d.source.entry)
                : (() => {
                    const s = this.draftSlots.find((x) => x.uid === (d.source as { uid: number }).uid);
                    return s?.entry ? circuitEntryName(s.entry) : (s?.missingLabel ?? "?");
                })();
            const ghost = el("div", "pr-drag-ghost ol-thin", {}, [label]);
            this.root.append(ghost);
            d.ghost = ghost;
        }
        if (e.cancelable) e.preventDefault();
        if (d.ghost) {
            d.ghost.style.left = `${e.clientX}px`;
            d.ghost.style.top = `${e.clientY}px`;
        }

        const rect = this.trackWrap.getBoundingClientRect();
        const padY = 26;
        const inside =
            e.clientX >= rect.left - 12 &&
            e.clientX <= rect.right + 12 &&
            e.clientY >= rect.top - padY &&
            e.clientY <= rect.bottom + padY;

        d.outsideTrack = !inside;
        if (d.ghost) toggleClass(d.ghost, "is-remove", !inside && d.source.kind === "track");

        if (!inside) {
            d.dropIndex = null;
            setShown(this.dropIndicator, false);
            return;
        }

        // Compute 2D row+column insertion index among wrapped .pr-slot square cells
        const slotEls = Array.from(this.trackBar.querySelectorAll<HTMLElement>(".pr-slot"));
        const barRect = this.trackBar.getBoundingClientRect();
        let idx = 0;
        let lineX = 2;
        let lineY = 0;
        let lineH = 50;

        if (!slotEls.length) {
            const emptyEl = this.trackBar.querySelector<HTMLElement>(".pr-slot-empty");
            if (emptyEl) {
                const er = emptyEl.getBoundingClientRect();
                lineX = er.left - barRect.left;
                lineY = er.top - barRect.top;
                lineH = er.height;
            }
        } else {
            interface TrackRow {
                top: number;
                bottom: number;
                centerY: number;
                items: { index: number; rect: DOMRect }[];
            }
            const rows: TrackRow[] = [];
            for (let i = 0; i < slotEls.length; i++) {
                const sr = slotEls[i].getBoundingClientRect();
                const lastRow = rows[rows.length - 1];
                if (lastRow && Math.abs(sr.top - lastRow.top) <= sr.height * 0.5) {
                    lastRow.items.push({ index: i, rect: sr });
                    lastRow.bottom = Math.max(lastRow.bottom, sr.bottom);
                    lastRow.centerY = (lastRow.top + lastRow.bottom) * 0.5;
                } else {
                    rows.push({
                        top: sr.top,
                        bottom: sr.bottom,
                        centerY: (sr.top + sr.bottom) * 0.5,
                        items: [{ index: i, rect: sr }],
                    });
                }
            }

            let targetRow = rows[0];
            let bestDist = Infinity;
            for (const row of rows) {
                if (e.clientY >= row.top && e.clientY <= row.bottom) {
                    targetRow = row;
                    break;
                }
                const dist = Math.abs(e.clientY - row.centerY);
                if (dist < bestDist) {
                    bestDist = dist;
                    targetRow = row;
                }
            }

            const items = targetRow.items;
            const halfGap = items.length >= 2
                ? Math.max(2, (items[1].rect.left - items[0].rect.right) * 0.5)
                : 3;
            let matched = false;
            for (let j = 0; j < items.length; j++) {
                const { index, rect: sr } = items[j];
                if (e.clientX < sr.left + sr.width * 0.5) {
                    idx = index;
                    lineX = sr.left - barRect.left - (j === 0 ? 2 : halfGap);
                    lineY = sr.top - barRect.top;
                    lineH = sr.height;
                    matched = true;
                    break;
                }
            }
            if (!matched) {
                const last = items[items.length - 1];
                idx = last.index + 1;
                lineX = last.rect.right - barRect.left + halfGap;
                lineY = last.rect.top - barRect.top;
                lineH = last.rect.height;
            }
        }

        d.dropIndex = idx;
        setShown(this.dropIndicator, true);
        this.dropIndicator.style.left = `${Math.max(0, Math.round(lineX - 2))}px`;
        this.dropIndicator.style.top = `${Math.round(lineY)}px`;
        this.dropIndicator.style.height = `${Math.round(lineH)}px`;
    };

    private readonly onDragUp = (e: PointerEvent): void => {
        const d = this.drag;
        if (!d || e.pointerId !== d.pointerId) return;
        const { active, tipOpened, source, dropIndex, outsideTrack } = d;
        this.cancelDrag();
        if (!active) {
            if (tipOpened) this.suppressClick = true;
            return;
        }
        this.suppressClick = true;
        if (source.kind === "track") {
            if (outsideTrack) {
                this.removeSlotByUid(source.uid);
            } else if (dropIndex !== null) {
                this.moveSlotToIndex(source.uid, dropIndex);
            }
        } else if (source.kind === "warehouse" && dropIndex !== null) {
            this.insertCircuitEntry(source.entry, dropIndex);
        }
    };

    private readonly onDragCancel = (): void => {
        this.cancelDrag();
    };

    private cancelDrag(): void {
        if (!this.drag) return;
        if (this.drag.longPressTimer) window.clearTimeout(this.drag.longPressTimer);
        this.drag.ghost?.remove();
        this.drag = null;
        setShown(this.dropIndicator, false);
        window.removeEventListener("pointermove", this.onDragMove);
        window.removeEventListener("pointerup", this.onDragUp);
        window.removeEventListener("pointercancel", this.onDragCancel);
    }

    // ==================== CIRCUIT WAREHOUSE ====================

    private buildSandboxBarrelControls(): void {
        const rarDd = this.createFlatDropdown(
            RARITIES.map((r) => ({ value: String(r.id), label: localizeText(r.name), dot: r.color })),
            String(this.sbBarrelRarity),
            t("prog.sbRarity"),
            (val) => {
                this.sbBarrelRarity = Number(val) as Rarity;
                this.renderWarehouse();
            },
            "pr-sb-dd",
        );

        const varDd = this.createFlatDropdown(
            VARIANTS.map((v) => ({
                value: v,
                label: v ? variantLabel(v) : t("prog.variantNone"),
                ...(v ? { dot: variantBadgeColor(v) } : {}),
            })),
            this.sbBarrelVariant,
            t("prog.sbVariant"),
            (val) => {
                this.sbBarrelVariant = val as CircuitVariant | "";
                this.renderWarehouse();
            },
            "pr-sb-dd",
        );

        const wearInp = el("input", "pr-sb-num pr-sb-wear", {
            type: "number",
            min: "0",
            max: "1",
            step: "0.01",
            value: String(this.sbCaseWear),
        });
        wearInp.addEventListener("input", () => {
            const n = Number(wearInp.value);
            if (Number.isFinite(n)) this.sbCaseWear = Math.max(0, Math.min(1, n));
        });

        this.sbControlsRow.replaceChildren(
            el("div", "pr-sb-inline", {}, [el("span", "pr-sb-lbl", {}, [t("prog.sbRarity")]), rarDd.root]),
            el("div", "pr-sb-inline", {}, [el("span", "pr-sb-lbl", {}, [t("prog.sbVariant")]), varDd.root]),
            el("label", "pr-sb-inline", {}, [el("span", "pr-sb-lbl", {}, [t("prog.sbWear")]), wearInp]),
        );
    }

    private switchWarehouseTab(next: WarehouseTab): void {
        if (this.warehouseTab === next) return;
        this.closeAllDropdowns();
        this.warehouseTab = next;
        this.whScroll.scrollTop = 0;
        this.syncWarehouseTabButtons();
        this.renderWarehouse();
    }

    private syncWarehouseTabButtons(): void {
        for (const id of ["barrel", "special", "flow", "modifier"] as const) {
            const active = this.warehouseTab === id;
            toggleClass(this.whTabBtns[id], "is-active", active);
            this.whTabBtns[id].setAttribute("aria-selected", String(active));
        }
        const isBarrel = this.warehouseTab === "barrel";
        setShown(this.whRarityDd.root, isBarrel && this.options.mode === "owned");
        setShown(this.whElementBar.root, isBarrel);
        setShown(this.whGroupBar, !isBarrel);
        setShown(this.sbControlsRow, isBarrel && this.options.mode === "sandbox");
    }

    private remainingCounts(): { stacks: Map<string, number>; mountedInstances: Set<string> } {
        const stacks = new Map<string, number>();
        const mountedInstances = new Set<string>();
        if (!this.ownedPool) return { stacks, mountedInstances };
        for (const [k, v] of this.ownedPool.stackTotals) stacks.set(k, v.total);
        for (const s of this.draftSlots) {
            if (s.missing || !s.entry || !("barrel" in s.entry)) continue;
            if (s.entry.instance) {
                mountedInstances.add(s.entry.instance);
            } else {
                const k = barrelStackCircuitKey(s.entry.barrel, s.entry.rarity, s.entry.variant);
                stacks.set(k, Math.max(0, (stacks.get(k) ?? 0) - 1));
            }
        }
        return { stacks, mountedInstances };
    }

    private renderWarehouse(): void {
        const q = this.whSearch.value.trim().toLowerCase();
        if (this.warehouseTab === "barrel") {
            this.renderBarrelWarehouse(q);
            return;
        }
        this.renderCatalogWarehouse(this.warehouseTab, q);
    }

    private renderBarrelWarehouse(q: string): void {
        const matchesKind = (kind: WeaponId) => {
            if (!matchesElementFilter(kind, this.whElementFilter)) return false;
            if (!q) return true;
            const { zh, en } = WEAPON_BY_ID[kind].name;
            return [zh, en, en.replace(/ /g, ""), kind].some((s) => s.toLowerCase().includes(q)) || matchesElementSearch(kind, q);
        };

        const desiredTiles: HTMLElement[] = [];

        if (this.options.mode === "sandbox") {
            const variant = this.sbBarrelVariant || undefined;
            for (const kind of INSCRIBABLE_BARRELS) {
                if (!matchesKind(kind)) continue;
                const isCase = WEAPON_BY_ID[kind].exclusive === "case";
                const rarity: Rarity = isCase ? 7 : this.sbBarrelRarity;
                const wear = isCase ? this.sbCaseWear : undefined;
                const key = `sb:${kind}:${rarity}:${variant ?? ""}:${isCase ? "c" : "r"}`;
                const tile = this.getOrCreateBarrelTile(key, {
                    barrel: kind,
                    rarity,
                    ...(variant ? { variant } : {}),
                    ...(wear !== undefined ? { wear } : {}),
                }, Infinity);
                desiredTiles.push(tile);
            }
        } else if (this.ownedPool) {
            const { stacks, mountedInstances } = this.remainingCounts();
            for (const inst of this.ownedPool.instances) {
                if (!matchesKind(inst.kind)) continue;
                if (this.whRarityFilter !== -1 && this.whRarityFilter !== 7) continue;
                const left = mountedInstances.has(inst.id) ? 0 : 1;
                const key = `inst:${inst.id}`;
                const tile = this.getOrCreateBarrelTile(
                    key,
                    {
                        barrel: inst.kind,
                        rarity: 7,
                        ...(inst.variant ? { variant: inst.variant } : {}),
                        instance: inst.id,
                        wear: inst.wear,
                    },
                    left,
                    { statTrak: inst.statTrak, kills: inst.kills },
                );
                desiredTiles.push(tile);
            }

            const items = [...this.ownedPool.stackTotals.values()]
                .filter((s) => matchesKind(s.kind) && (this.whRarityFilter === -1 || s.rarity === this.whRarityFilter))
                .sort((a, b) => b.rarity - a.rarity || a.kind.localeCompare(b.kind) || (a.variant ?? "").localeCompare(b.variant ?? ""));
            for (const item of items) {
                const key = barrelStackCircuitKey(item.kind, item.rarity, item.variant);
                const left = stacks.get(key) ?? 0;
                const tile = this.getOrCreateBarrelTile(
                    `stk:${key}`,
                    {
                        barrel: item.kind,
                        rarity: item.rarity,
                        ...(item.variant ? { variant: item.variant } : {}),
                    },
                    left,
                );
                desiredTiles.push(tile);
            }
        }

        if (!desiredTiles.length) {
            const anyOwned = this.options.mode === "sandbox"
                || (this.ownedPool && (this.ownedPool.stackTotals.size > 0 || this.ownedPool.instances.length > 0));
            const nodes: HTMLElement[] = [
                el("p", "pn-empty ol-thin", {}, [t(anyOwned ? "prog.noMatch" : "prog.noCircuits")]),
            ];
            if (!anyOwned && this.options.mode === "owned" && this.options.onOpenInscribe) {
                const go = this.options.onOpenInscribe;
                nodes.push(button("ab ab-gray pr-foot-btn", () => {
                    this.requestClose(go);
                }, [t("etch.goInscribe")]));
            }
            this.whEmpty.replaceChildren(...nodes);
            syncChildren(this.whScroll, [this.whEmpty]);
            return;
        }

        syncChildren(this.whBarrelGrid, desiredTiles);
        syncChildren(this.whScroll, [this.whBarrelGrid]);
    }

    private getOrCreateBarrelTile(
        cacheKey: string,
        entry: Extract<ProgramEntry, { barrel: WeaponId }>,
        remaining: number,
        extra?: { statTrak?: boolean; kills?: number },
    ): HTMLElement {
        let tile = this.barrelTileCache.get(cacheKey);
        const fp = entryFP(entry);
        const count = Number.isFinite(remaining) ? remaining : 1;
        if (!tile) {
            tile = createBarrelCell({
                kind: entry.barrel,
                rarity: entry.rarity,
                count,
                named: true,
                pressable: true,
                wear: entry.wear,
                statTrak: extra?.statTrak,
                extraClass: "pr-cell pr-wh-tile is-barrel",
            });
            decorateSpellCell(tile, { fp, variant: entry.variant });
            tile.dataset.tipWhBarrel = cacheKey;
            this.barrelTileCache.set(cacheKey, tile);
        }
        tile.dataset.entryJson = JSON.stringify(entry);
        if (extra?.statTrak) {
            tile.dataset.stKills = String(extra.kills ?? 0);
        }
        setCellCount(tile, count);
        const emptyStock = Number.isFinite(remaining) && remaining <= 0;
        toggleClass(tile, "is-empty-stock", emptyStock);
        (tile as HTMLButtonElement).disabled = emptyStock;
        return tile;
    }

    private renderCatalogWarehouse(cat: CatalogCircuitTab, q: string): void {
        const grouped = new Map<CircuitGroup, HTMLElement[]>();
        for (const def of CIRCUITS) {
            if (circuitCategory(def) !== cat) continue;
            if (q) {
                const hit =
                    def.id.toLowerCase().includes(q) ||
                    def.name.zh.toLowerCase().includes(q) ||
                    def.name.en.toLowerCase().includes(q) ||
                    def.text.zh.toLowerCase().includes(q) ||
                    def.text.en.toLowerCase().includes(q);
                if (!hit) continue;
            }
            let tile = this.catalogTiles.get(def.id);
            if (!tile) {
                tile = createCircuitCell(def, {
                    named: true,
                    pressable: true,
                    fp: def.fp,
                    extraClass: "pr-wh-tile",
                });
                tile.dataset.tipCatalog = def.id;
                tile.dataset.circuitId = def.id;
                this.catalogTiles.set(def.id, tile);
            }
            const arr = grouped.get(def.group);
            if (arr) arr.push(tile);
            else grouped.set(def.group, [tile]);
        }

        // Group jump icon bar (single horizontal row)
        const jumpBtns: HTMLElement[] = [];
        const desiredNodes: Node[] = [];
        const reduced = document.documentElement.dataset.motion === "off"
            || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        for (const [grp, tiles] of grouped) {
            let sec = this.catalogGroups.get(grp);
            const title = t(GROUP_LABEL_KEY[grp]);
            if (!sec) {
                sec = {
                    head: el("h4", "pr-wh-grp ol-thin", {}, [title]),
                    grid: el("div", "pr-wh-grid"),
                };
                this.catalogGroups.set(grp, sec);
            } else if (sec.head.textContent !== title) {
                sec.head.textContent = title;
            }
            syncChildren(sec.grid, tiles);
            desiredNodes.push(sec.head, sec.grid);

            const targetHead = sec.head;
            const grpBtn = el(
                "button",
                "pr-grp-btn",
                { type: "button", title, "aria-label": title, "data-grp": grp },
                [icon(circuitGroupIcon(grp), "pr-grp-ico")],
            );
            noFocus(grpBtn);
            grpBtn.addEventListener("click", () => {
                for (const b of this.whGroupBar.children) toggleClass(b as HTMLElement, "is-active", b === grpBtn);
                this.whScroll.scrollTo({
                    top: Math.max(0, targetHead.offsetTop - 4),
                    behavior: reduced ? "auto" : "smooth",
                });
            });
            jumpBtns.push(grpBtn);
        }

        this.whGroupBar.replaceChildren(...jumpBtns);

        if (!desiredNodes.length) {
            this.whEmpty.replaceChildren(el("p", "pn-empty ol-thin", {}, [t("prog.noMatch")]));
            syncChildren(this.whScroll, [this.whEmpty]);
            return;
        }
        syncChildren(this.whScroll, desiredNodes);
    }

    private entryFromWarehouseTile(tile: HTMLElement): ProgramEntry | null {
        if (tile.dataset.circuitId) return { circuit: tile.dataset.circuitId };
        if (tile.dataset.entryJson) {
            try {
                const parsed = JSON.parse(tile.dataset.entryJson) as ProgramEntry;
                if (this.options.mode === "sandbox" && "barrel" in parsed && WEAPON_BY_ID[parsed.barrel]?.exclusive === "case") {
                    return { ...parsed, wear: this.sbCaseWear };
                }
                return parsed;
            } catch {
                return null;
            }
        }
        return null;
    }

    private buildTooltipContent(node: HTMLElement): Node[] | null {
        if (node.dataset.tipText) {
            return [el("div", "pn-tip-text", {}, [node.dataset.tipText])];
        }
        if (node.dataset.tipCatalog) {
            const def = circuit(node.dataset.tipCatalog);
            return def ? catalogCircuitTip(def, this.reloadMultiplier) : null;
        }
        if (node.dataset.tipSlot !== undefined) {
            const idx = Number(node.dataset.tipSlot);
            const slot = this.draftSlots[idx];
            if (!slot) return null;
            if (slot.missing) {
                const base = slot.entry ? programEntryTip(slot.entry, this.reloadMultiplier) ?? [] : [];
                base.unshift(el("div", "pn-tip-none is-bad ol-thin", {}, [t("prog.missingTip")]));
                return base;
            }
            const base = slot.entry ? programEntryTip(slot.entry, this.reloadMultiplier) : null;
            if (base && this.isSlotIneffective(slot, idx)) {
                base.unshift(el("div", "pn-tip-none is-warn ol-thin", {}, [t("prog.ineffTip")]));
            }
            return base;
        }
        if (node.dataset.tipWhBarrel) {
            const entry = this.entryFromWarehouseTile(node);
            if (!entry || !("barrel" in entry)) return null;
            const stKills = node.dataset.stKills !== undefined ? Number(node.dataset.stKills) : undefined;
            return barrelCircuitTip(entry, this.reloadMultiplier, {
                ...(stKills !== undefined ? { statTrak: true, kills: stKills } : {}),
            });
        }
        return null;
    }

    // ==================== CAST PREVIEW (DEBOUNCED ~100ms) ====================

    private schedulePreview(): void {
        window.clearTimeout(this.previewTimer);
        this.previewTimer = window.setTimeout(() => {
            this.previewTimer = 0;
            this.computePreviewNow();
        }, PREVIEW_DEBOUNCE_MS);
    }

    private computePreviewNow(): void {
        const barrel = this.buildCurrentBarrel();
        const sig = JSON.stringify([barrel, this.reloadMultiplier]);
        if (sig === this.lastPreviewSig) return;
        this.lastPreviewSig = sig;

        if (validateEtchedStats(barrel.stats) !== null) {
            this.ineffectiveSlotIndices.clear();
            this.syncTrackIneffective();
            this.previewSummaryEl.replaceChildren();
            setText(this.previewNotesEl, "");
            this.previewListEl.replaceChildren(
                el("p", "pn-empty ol-thin", {}, [t("prog.previewEmpty")]),
            );
            return;
        }

        const preview = previewProgram(barrel, { reloadMultiplier: this.reloadMultiplier });
        this.renderPreview(barrel, preview);
    }

    private renderPreview(barrel: EtchedBarrel, preview: ProgramPreview): void {
        const { summary, casts, skipped } = preview;

        // Per-slot ineffective detection:
        // Mark a slot ONLY if it never ran in any cast of this round and appeared in skipped,
        // OR if in EVERY cast where this slot ran, its circuit was reported in cast.ineffective.
        const ranCastsByProgIdx = new Map<number, number[]>();
        const ineffByCast = casts.map((c) => new Set(c.ineffective.map((x) => x.circuit)));
        for (let ci = 0; ci < casts.length; ci++) {
            for (const progIdx of casts[ci].result.ran) {
                const list = ranCastsByProgIdx.get(progIdx);
                if (list) {
                    if (list[list.length - 1] !== ci) list.push(ci);
                } else {
                    ranCastsByProgIdx.set(progIdx, [ci]);
                }
            }
        }
        const skippedProg = new Set<number>();
        for (const sk of skipped) skippedProg.add(sk.slot);

        const nextIneff = new Set<number>();
        let progIdx = 0;
        for (let slotIdx = 0; slotIdx < this.draftSlots.length; slotIdx++) {
            const slot = this.draftSlots[slotIdx];
            if (slot.missing || !slot.entry) continue;
            const ranIn = ranCastsByProgIdx.get(progIdx);
            if (!ranIn || ranIn.length === 0) {
                if (skippedProg.has(progIdx)) nextIneff.add(slotIdx);
            } else if ("circuit" in slot.entry) {
                const cid = slot.entry.circuit;
                if (ranIn.every((ci) => ineffByCast[ci].has(cid))) {
                    nextIneff.add(slotIdx);
                }
            }
            progIdx++;
        }
        this.ineffectiveSlotIndices = nextIneff;
        this.syncTrackIneffective();

        const notes: string[] = [];
        if (barrel.stats.shuffle && summary.sampledRounds > 1) {
            notes.push(t("prog.previewShuffleNote", { rounds: summary.sampledRounds }));
        }
        if (Math.abs(this.reloadMultiplier - 1) > 0.005) {
            notes.push(t("prog.previewReloadNote", { mul: this.reloadMultiplier.toFixed(2) }));
        }
        setText(this.previewNotesEl, notes.join(" · "));

        const netSign = summary.manaNetPerSec >= 0 ? "+" : "";
        const netText = `${netSign}${summary.manaNetPerSec.toFixed(1)}/s`;
        const sustainText = !Number.isFinite(summary.sustainSec)
            ? t("prog.previewSustainInf")
            : t("etch.sec", { val: summary.sustainSec.toFixed(1) });
        const kpi = (label: string, val: string, sub?: string, cls = "", tipText?: string) =>
            el(
                "div",
                `pr-kpi ${cls}${tipText ? " is-tip" : ""}`.trim(),
                tipText ? { "data-tip-text": tipText, title: tipText, tabindex: "0" } : {},
                [
                    el("div", "pr-kpi-k", {}, [label]),
                    el("div", "pr-kpi-v ol-thin", {}, [val]),
                    ...(sub ? [el("div", "pr-kpi-sub", {}, [sub])] : []),
                ],
            );

        this.previewSummaryEl.replaceChildren(
            kpi(
                t("prog.previewRoundSec"),
                t("etch.sec", { val: formatSecNumber(summary.roundSec) }),
                t("prog.previewCasts", { count: Number(summary.castsPerRound.toFixed(1)) }),
            ),
            kpi(
                t("prog.previewManaRate"),
                netText,
                `+${summary.manaRegenPerSec.toFixed(1)} / -${summary.manaSpentPerSec.toFixed(1)}`,
                summary.manaNetPerSec >= 0 ? "is-good" : "is-bad",
            ),
            kpi(
                t("prog.previewSustain"),
                sustainText,
                undefined,
                !Number.isFinite(summary.sustainSec) ? "is-good" : "is-warn",
            ),
            kpi(
                t("prog.previewDps"),
                formatCombat(summary.damagePointsPerSec, 1),
                t("prog.previewShotsPerSec", { count: Number(summary.shotsPerSec.toFixed(1)) }),
                "",
                t("prog.previewDpsTip"),
            ),
        );

        if (!barrel.program.length || !casts.length) {
            this.previewListEl.replaceChildren(
                el("p", "pn-empty ol-thin", {}, [t("prog.previewEmpty")]),
            );
            return;
        }

        const castNodes = casts.map((cast) => {
            const delayStr = t("prog.castDelay", { sec: formatSecNumber(cast.delayFrames / summary.framesPerSec) });
            const manaVal = cast.manaSpent < 0 ? `+${Math.round(-cast.manaSpent)}` : `-${Math.round(cast.manaSpent)}`;
            const headMeta: HTMLElement[] = [
                el("span", "pr-cast-idx ol-thin", {}, [t("prog.castIndex", { n: cast.index + 1 })]),
                el("span", `pr-cast-meta ol-thin ${cast.manaSpent <= 0 ? "is-heal" : "is-ice"}`, {}, [
                    t("prog.castMana", { val: manaVal }),
                ]),
                el("span", "pr-cast-meta ol-thin is-plain", {}, [delayStr]),
            ];
            if (cast.result.recharging) {
                headMeta.push(
                    el("span", "pr-cast-meta ol-thin is-cost", {}, [
                        t("prog.castRecharge", { sec: formatSecNumber(cast.rechargeFrames / summary.framesPerSec) }),
                    ]),
                );
            }
            if (cast.shots > 0) {
                headMeta.push(
                    el("span", "pr-cast-meta ol-thin is-rate", {}, [t("prog.castShots", { count: cast.shots })]),
                );
            }

            const bodyNodes: HTMLElement[] = [];
            this.appendGroupPreview(bodyNodes, cast.result.group, 0, cast.ineffective);

            if (cast.result.acts.length) {
                const actItems = cast.result.acts.map((id) => {
                    const def = circuit(id);
                    const name = def ? localizeText(def.name) : id;
                    return el("span", "pr-prev-item is-ice", { "data-tip-catalog": id }, [
                        ...(def ? [createCircuitCell(def, { named: false, pressable: false, extraClass: "pr-mini-cell" })] : []),
                        el("span", "ol-thin", {}, [name]),
                    ]);
                });
                bodyNodes.push(el("div", "pr-shot-row", {}, actItems));
            }

            const costParts: string[] = [];
            if (cast.result.costs.maxHealth > 0) {
                costParts.push(t("prog.costHp", { val: Math.round(cast.result.costs.maxHealth * 100) }));
            }
            for (const h of cast.result.costs.health) {
                costParts.push(t("prog.costHp", { val: Math.round(h * 100) }));
            }
            if (cast.result.costs.merit > 0) {
                costParts.push(t("prog.costMerit", { val: Math.round(cast.result.costs.merit * 100) }));
            }
            if (cast.result.costs.exposed > 0) {
                costParts.push(t("prog.costExposed", { sec: formatSecNumber(cast.result.costs.exposed / SERVER_TPS) }));
            }
            if (costParts.length) {
                bodyNodes.push(el("div", "pr-cast-costs ol-thin", {}, [costParts.join(" · ")]));
            }

            if (cast.result.skipped.length) {
                const skipMap = new Map<string, { label: string; reason: "mana" | "uses" | "unavailable"; count: number }>();
                for (const sk of cast.result.skipped) {
                    const ent = barrel.program[sk.slot];
                    const name = ent ? circuitEntryName(ent) : `#${sk.slot + 1}`;
                    const key = `${name}:${sk.reason}`;
                    const cur = skipMap.get(key);
                    if (cur) cur.count++;
                    else skipMap.set(key, { label: name, reason: sk.reason, count: 1 });
                }
                const skipItems = [...skipMap.values()].map(({ label, reason, count }) => {
                    const reasonText =
                        reason === "mana"
                            ? t("prog.skipMana")
                            : reason === "uses"
                              ? t("prog.skipUses")
                              : t("prog.skipUnavailable");
                    return el("span", "pr-skip-item ol-thin", {}, [
                        `${t("prog.skippedPrefix")}: ${label}${count > 1 ? ` ×${count}` : ""} (${reasonText})`,
                    ]);
                });
                bodyNodes.push(el("div", "pr-skip-row", {}, skipItems));
            }

            if (!bodyNodes.length) {
                bodyNodes.push(el("div", "pr-cast-empty", {}, [t("prog.castEmpty")]));
            }

            return el("div", "pr-cast-item", {}, [
                el("div", "pr-cast-head", {}, headMeta),
                el("div", "pr-cast-body", {}, bodyNodes),
            ]);
        });

        this.previewListEl.replaceChildren(...castNodes);
    }

    private appendGroupPreview(
        out: HTMLElement[],
        group: ShotGroup,
        depth: number,
        ineffective: ProgramPreview["casts"][number]["ineffective"],
    ): void {
        const indentStyle = depth > 0 ? `margin-left:${Math.min(depth, 5) * 14}px` : undefined;

        const modItems: HTMLElement[] = [];
        const addMod = (text: string, cls: string) =>
            modItems.push(el("span", `pr-mod-item ${cls}`, {}, [text]));

        if (Math.abs(group.damage) > 1e-6) {
            const v = group.damage > 0 ? `+${Number(group.damage.toFixed(1))}` : String(Number(group.damage.toFixed(1)));
            addMod(t("prog.modDmg", { val: v }), "is-dmg");
        }
        if (Math.abs(group.speed - 1) > 1e-3) {
            addMod(t("prog.modSpeed", { val: Number(group.speed.toFixed(2)) }), "is-plain");
        }
        if (group.setLifetime !== null) {
            addMod(t("prog.modSetLife", { val: formatServerSec(group.setLifetime).replace(/s$/, "") }), "is-plain");
        } else if (group.lifetime !== 0) {
            addMod(t("prog.modLife", { val: formatServerSec(group.lifetime, true).replace(/s$/, "") }), "is-plain");
        }
        if (Math.abs(group.spread) > 1e-3) {
            const v = group.spread > 0 ? `+${Number(group.spread.toFixed(1))}` : String(Number(group.spread.toFixed(1)));
            addMod(t("prog.modSpread", { val: v }), "is-plain");
        }
        if (group.crit > 0) {
            addMod(t("prog.modCrit", { val: Math.round(group.crit) }), "is-dmg");
        }
        if (group.bounces > 0) {
            addMod(t("prog.modBounce", { val: group.bounces }), "is-plain");
        }
        if (group.blastDamage > 0) {
            addMod(t("prog.modBlast", { val: Math.round(group.blastDamage) }), "is-fire");
        }
        for (const [elem, dmg] of Object.entries(group.elements)) {
            if (typeof dmg === "number" && Math.abs(dmg) > 1e-6) {
                const sign = dmg > 0 ? "+" : "";
                addMod(`${elementName(elem as ElementKind)} ${sign}${Number(dmg.toFixed(1))}`, "is-fire");
            }
        }
        if (group.pattern !== null) {
            addMod(t("prog.modPattern", { val: Math.round(group.pattern) }), "is-plain");
        }
        for (const [id, count] of Object.entries(group.effects)) {
            const def = circuit(id);
            const name = def ? localizeText(def.name) : id;
            modItems.push(
                el("span", "pr-mod-item is-fx", { "data-tip-catalog": id }, [
                    ...(def ? [createCircuitCell(def, { named: false, pressable: false, extraClass: "pr-mini-cell" })] : []),
                    el("span", "", {}, [count > 1 ? `${name} ×${count}` : name]),
                ]),
            );
        }
        for (const item of ineffective) {
            if (item.group !== group) continue;
            const def = circuit(item.circuit);
            const name = def ? localizeText(def.name) : item.circuit;
            const reason = item.reason === "no-shots" ? t("prog.ineffNoShots") : t("prog.ineffShape");
            modItems.push(
                el("span", "pr-mod-item is-warn", { "data-tip-catalog": item.circuit }, [
                    ...(def ? [createCircuitCell(def, { named: false, pressable: false, extraClass: "pr-mini-cell" })] : []),
                    el("span", "", {}, [`${name} (${reason})`]),
                ]),
            );
        }
        if (modItems.length) {
            out.push(el("div", "pr-mod-row", { style: indentStyle }, modItems));
        }

        const merged = new Map<string, { shot: ProgramShot; count: number }>();
        for (const shot of group.shots) {
            const key = `${entryKey(shot.entry)}|${triggerSig(shot)}`;
            const cur = merged.get(key);
            if (cur) cur.count += shot.count;
            else merged.set(key, { shot, count: shot.count });
        }

        const plainShots: HTMLElement[] = [];
        for (const { shot, count } of merged.values()) {
            const label = circuitEntryFullLabel(shot.entry);
            const text = count > 1 ? `${label} ×${count}` : label;
            const isBarrel = "barrel" in shot.entry;
            let icoNode: HTMLElement | null = null;
            let color = "var(--ct-stat-ice)";
            if (isBarrel) {
                color = rarityTextColor(shot.entry.rarity);
                icoNode = createBarrelCell({
                    kind: shot.entry.barrel,
                    rarity: shot.entry.rarity,
                    count: 1,
                    named: false,
                    pressable: false,
                    wear: shot.entry.wear,
                    extraClass: "pr-mini-cell",
                });
            } else {
                const def = circuit(shot.entry.circuit);
                if (def) icoNode = createCircuitCell(def, { named: false, pressable: false, extraClass: "pr-mini-cell" });
            }
            const item = el(
                "span",
                "pr-prev-item pr-shot-item",
                {
                    ...(!isBarrel ? { "data-tip-catalog": shot.entry.circuit } : {}),
                },
                [
                    ...(icoNode ? [icoNode] : []),
                    el("span", "ol-thin", { style: `color:${color}` }, [text]),
                ],
            );

            if (!shot.triggers.length) {
                plainShots.push(item);
                continue;
            }
            if (plainShots.length) {
                out.push(el("div", "pr-shot-row", { style: indentStyle }, plainShots.splice(0)));
            }
            out.push(el("div", "pr-shot-row", { style: indentStyle }, [item]));
            for (const trig of shot.triggers) {
                const trigLabel =
                    trig.kind === "hit"
                        ? t("prog.triggerHit")
                        : trig.kind === "timer"
                          ? t("prog.triggerTimer", { sec: formatSecNumber((trig.ticks ?? 10) / SERVER_TPS) })
                          : t("prog.triggerExpire");
                out.push(
                    el("div", "pr-trig-head ol-thin", { style: `margin-left:${Math.min(depth + 1, 5) * 14}px` }, [
                        `↳ ${trigLabel}`,
                    ]),
                );
                this.appendGroupPreview(out, trig.payload, depth + 1, ineffective);
            }
        }
        if (plainShots.length) {
            out.push(el("div", "pr-shot-row", { style: indentStyle }, plainShots));
        }
    }

    // ==================== VALIDATION & SAVE ====================

    private validateDraft(): string | null {
        if (this.draftSlots.length > ETCHED_MAX_PROGRAM_LENGTH) {
            return t("prog.tooLong", { count: this.draftSlots.length, max: ETCHED_MAX_PROGRAM_LENGTH });
        }
        if (this.draftSlots.some((s) => s.missing)) {
            return t("prog.hasMissing");
        }
        const used = this.usedFP();
        if (used > this.draftStats.capacity) {
            return t("prog.overCap", { used, cap: this.draftStats.capacity });
        }
        if (this.options.mode === "sandbox") {
            const err = validateEtchedBarrel(this.buildCurrentBarrel());
            if (err) return t("prog.sbInvalid", { field: err });
        }
        return null;
    }

    private updateValidationAndFooter(): void {
        const err = this.validateDraft();
        const showSaveBtn = this.options.mode === "sandbox" || this.saving || this.isDirty();
        setShown(this.saveBtn, showSaveBtn);
        this.saveBtn.disabled = !showSaveBtn || this.saving || err !== null;
        this.saveBtn.className = `ab ${err === null ? "ab-green" : "ab-gray"} pr-foot-btn`;
        if (err) {
            setText(this.statusEl, err);
            this.statusEl.dataset.tone = "bad";
        } else if (this.feedbackText) {
            setText(this.statusEl, this.feedbackText);
            this.statusEl.dataset.tone = this.feedbackTone;
        } else {
            setText(this.statusEl, "");
            this.statusEl.dataset.tone = "";
        }
    }

    private async handleSave(): Promise<boolean> {
        if (this.saving) return false;
        const err = this.validateDraft();
        if (err) {
            this.updateValidationAndFooter();
            return false;
        }
        const built = this.buildCurrentBarrel();

        if (this.options.mode === "sandbox") {
            this.options.onApply(built);
            this.forceClose();
            return true;
        }

        const { barrelId, onSaved } = this.options;
        const payloadProgram: ProgramEntry[] = built.program.map((e) => {
            if ("circuit" in e) return { circuit: e.circuit };
            if (e.instance) {
                return {
                    barrel: e.barrel,
                    rarity: e.rarity,
                    ...(e.variant ? { variant: e.variant } : {}),
                    instance: e.instance,
                };
            }
            return {
                barrel: e.barrel,
                rarity: e.rarity,
                ...(e.variant ? { variant: e.variant } : {}),
            };
        });

        this.saving = true;
        setText(this.saveBtn, t("prog.saving"));
        this.updateValidationAndFooter();
        try {
            const res = await submitAccount("program-save", {
                id: barrelId,
                program: payloadProgram,
            });
            const savedBarrel = res.barrel ?? res.account.etched?.find((b) => b.id === barrelId);
            if (savedBarrel) {
                onSaved?.(res.account, savedBarrel);
            }
            this.forceClose();
            return true;
        } catch (error) {
            this.setFeedback(errorText(error), "bad");
            return false;
        } finally {
            this.saving = false;
            setText(this.saveBtn, t("prog.save"));
            this.updateValidationAndFooter();
        }
    }
}
