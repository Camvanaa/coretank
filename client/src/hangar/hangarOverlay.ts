import { sayInTree, talentPanel } from "./talentPanel";
import { createTemperPanel, hasPendingTemperUnlock } from "./temperPanel";
import { account, errorText, updateAccount } from "../account";
import {
    progressFor,
    progressionPanel,
    resetOwnedStatsUi,
} from "./progression";
import { combatMode } from "../combat";
import {
    CORES,
    CORE_BY_ID,
    CodecError,
    ECONOMY,
    LOADOUT_NAME_MAX_LENGTH,
    MAX_MOUNTED_WEAPONS,
    SKILL_TRIGGER_LABELS,
    DEFAULT_TANK_LEVEL,
    WEAPONS,
    tuningRevision,
    WEAPON_BY_ID,
    WEIGHT_CLASS_LABELS,
    boostSkill,
    checkTalentSet,
    firePoints,
    maxAimDeviationDeg,
    temperBaseDpBonus,
    temperCooldownScale,
    temperHpScale,
    temperPlateSkill,
    plateInterceptDamage,
    hullRarity,
    functionPlaces,
    isFunctionPiece,
    tankModel,
    highestBarrel,
    talentEffects,
    scaleSkill,
    buyTalent,
    SHARE_CODE_PREFIX,
    computeTankStats,
    computeWeaponStats,
    loadoutRecoil,
    decodeExportCode,
    decodeShareCode,
    encodeShareCode,
    extractShareCode,
    matchOwnedWeapons,
    formatSkillDescription,
    formatStatValue,
    formatWearFloat,
    wearStatMultipliers,
    wearTierOf,
    wearVisualCode,
    buildAppearanceKey,
    etchedLookCode,
    loadoutFP,
    weaponRarityFP,
    circuit,
    programFP,
    type BuildInfoRecord,
    type CompactLoadout,
    type CoreId,
    type EtchedBarrel,
    type OwnedEtchedBarrel,
    type WeaponInstance,
    type CoreUnit,
    type Loadout,
    type LoadoutWeapon,
    type MissingWeaponCount,
    removeTalent,
    talentCost,
    talentPointsAtLevel,
    talentTreeNode,
    type ValidationError,
    type ValidationResult,
    type WeaponDef,
    type WeaponId,
    RARITIES,
    type Rarity,
} from "../../../shared/src";
import { safeWeaponAffinity } from "../elements/catalog";
import {
    createAffinityBadgeRow,
    createElementFilterBar,
    createLoadoutElementPips,
    createWeaponElementStats,
    createWeaponReactionStrip,
    matchesElementFilter,
    updateLoadoutElementBar,
    type ElementFilterValue,
} from "../elements/ui";
import {
    formatBarrelName,
    formatLoadoutError,
    formatValidationError,
    getCatalogLocale,
    localizeText,
    t,
    type MessageKey,
} from "../i18n";
import { ColorId } from "../protocol/constants";
import { releaseCanvasBacking } from "../render/canvasGuard";
import type { ColorPalette } from "../render/colors";
import type { TankSpriteCache } from "../render/geometry";
import { el, isTouch, noFocus, setShown, setStyle, setText, shade, toggleClass, withIcon } from "../ui/arena/dom";
import { SILHOUETTES } from "../ui/arena/icons";
import { TankCanvas } from "../ui/arena/tankCanvas";
import { BarFill } from "../ui/components/bar";
import { createBarrelCell, drawWeaponIcon, rarityTextColor, setCellCount } from "../ui/components/barrelCell";
import { releaseCellLabels, updateCellLabelText } from "../ui/components/cellLabel";
import { weaponCellName } from "../ui/components/cellNames";
import { setEtchedCellLabel } from "../ui/panels/bag";
import { drawWhenSeen } from "../ui/components/pictures";
import { createUnitStatSummary } from "../ui/components/coreCard";
import { KeywordSidecar, registerLockableTooltip, renderKeywordNodes, setKeywordText } from "../ui/components/keywordText";
import { createPowerTag, powerTag, setPower } from "../ui/components/powerTag";
import { mainLines, weaponLines, weaponText } from "../ui/components/weaponSummary";
import { barrelTip, tipStat, tipStats } from "../ui/panels/barrelTip";
import { circuitIcon, etchedBarrelTip } from "../ui/panels/circuitTip";
import { confirmUnsavedDialog } from "../ui/components/confirmDialog";
import { openProgramEditor } from "../ui/panels/programEditor";
import { isTopOverlay, openOverlay, type Overlay } from "../ui/overlay";
import {
    CATALOG_CATEGORY_COLORS,
    circuitCategory,
    circuitEntryFullLabel,
    cloneEtchedBarrel,
    defaultSandboxEtched,
    etchQualityLabel,
    formatManaRegenPerSec,
    formatProgramSec,
    reloadMultiplierForTalents,
    sortEtchedBarrels,
} from "../program/helpers";
import {
    HangarCanvasEditor,
    type CanvasDragMode,
    type CanvasDropPreview,
    type HandleTooltipInfo,
} from "./canvasEditor";
import {
    WeaponEditorModel,
    checkRingPlacement,
    findNearestFreeMount,
    getWeaponLayer,
    snapAngle,
    weaponAtAngle,
    weaponsEqual,
    type LayerDirection,
    type WeaponAttachMeta,
} from "./editorModel";
import { LoadoutLimitError } from "./repository";
import {
    ensureSandboxLoaded,
    getSandboxUiFactory,
    requestSandboxPack,
    retrySandboxPack,
    sandboxPackStatus,
} from "../hud/sandboxPack";
import type { HangarRecommenderPanelApi, RecommenderPanelCallbacks } from "./recommenderPanel";
import type { RecommendSource, RecommendedBuild } from "./recommender";
import { LoadoutStore, loadoutToPreviewBuild } from "./store";

type HangarTab = "weapons" | "core" | "stats" | "temper";
type WeaponFilter = "all" | "gun" | "auto" | "function" | "etched";

type HangarTarget =
    | { readonly kind: "saved"; readonly id: string }
    | { readonly kind: "template"; readonly templateId: string };

interface CellDragState {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly kind: WeaponId;
    readonly rarity: Rarity;
    readonly instanceId?: string;
    readonly wear?: number;
    readonly etched?: EtchedBarrel;
    readonly have: number;
    readonly remaining: number;
    readonly startX: number;
    readonly startY: number;
    readonly cellEl: HTMLElement;
    active: boolean;
    tipOpened: boolean;
    longPressTimer: ReturnType<typeof setTimeout> | null;
    ghostEl: HTMLElement | null;
    badgeEl: HTMLElement | null;
    lastPreview: CanvasDropPreview | null;
    overFuncStrip: boolean;
}

const ALL_RARITIES = RARITIES.map((r) => r.id);
const WEAPON_ORDER = new Map<WeaponId, number>([...WEAPONS.map((w, i) => [w.id, i] as const), ["etched", WEAPONS.length]]);
const HINT_SEEN_KEY = "coretank:hangarHintSeen";
const FINE_OPEN_KEY = "coretank:hangarFineOpen";
const FUNC_UNLOCK_LEVELS = [1, 15, 30] as const;

const ERROR_PRIORITY: Partial<Record<ValidationError["code"], number>> = {
    MISSING_UNIT: 1,
    UNKNOWN_CORE: 1,
    FP_EXCEEDED: 2,
    WEAPON_OVERLAP: 3,
    MISSING_BARREL: 4,
    INVALID_ETCHED: 4,
    DUPLICATE_ETCHED: 4,
    TOO_MANY_MOUNTED_WEAPONS: 5,
    TOO_MANY_FUNCTION_PIECES: 5,
    TOO_MANY_BODY_MODULES: 5,
    TOO_MANY_OF_KIND: 6,
    NAME_INVALID_LENGTH: 7,
    INVALID_TALENT: 8,
};

const rarityName = (id: Rarity) => (RARITIES[id] ? localizeText(RARITIES[id].name) : String(id));

function matchesWeaponFilter(def: WeaponDef, filter: WeaponFilter): boolean {
    if (filter === "etched") return def.id === "etched";
    if (def.id === "etched") return filter === "all";
    if (filter === "all") return true;
    const isFunc = isFunctionPiece(def.id);
    if (filter === "function") return isFunc;
    // Strictly separate: 自动 = drone bays, factory, and Arc Coil only; 功能 = functional pieces only.
    if (filter === "auto") return !isFunc && (def.kind === "drone" || def.mountType === "turret");
    return !isFunc && def.kind !== "drone" && def.mountType === "barrel";
}

// The editor has forward at 0° and positive angles clockwise.
const RECOIL_DIRECTIONS: readonly MessageKey[] = [
    "hangar.recoilForward", "hangar.recoilFrontRight", "hangar.recoilRight", "hangar.recoilBackRight",
    "hangar.recoilBack", "hangar.recoilBackLeft", "hangar.recoilLeft", "hangar.recoilFrontLeft",
];

function isTextInputElement(node: EventTarget | null): boolean {
    if (!(node instanceof HTMLElement)) return false;
    const tag = node.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || node.isContentEditable;
}

function readBoolPref(key: string, fallback = false): boolean {
    try {
        const val = window.localStorage.getItem(key);
        if (val === "1") return true;
        if (val === "0") return false;
    } catch {}
    return fallback;
}

function writeBoolPref(key: string, value: boolean): void {
    try {
        window.localStorage.setItem(key, value ? "1" : "0");
    } catch {}
}

export interface HangarReturnState {
    readonly tab: HangarTab;
    readonly weaponFilter: WeaponFilter;
    readonly elementFilter: ElementFilterValue;
    readonly scrollTop: number;
    readonly selectedIndex: number | null;
    readonly previewLockedCore: CoreId | null;
    readonly target: HangarTarget;
    readonly hadDirtyDraft: boolean;
}

export interface HangarOverlayOptions {
    isConsoleOpen: () => boolean;
    /** True when the given key code is bound to Dash (so B does not hijack a rebound dash key). */
    isDashKey?: (code: string) => boolean;
    onOpenChange?: (open: boolean) => void;
    /** The key bound to the active skill, as skill texts name it. */
    skillKey?: () => string;
    isLive?: () => boolean;
    onLive?: (loadout: Loadout) => void;
    /** What the player has in the Expedition, or null outside one. */
    zone?: () => HangarZone | null;
    /** An upgrade or a talent has changed a core unit. */
    onUnitChange?: () => void;
    /** Jump to Home Shop panel for unlocking a basic 4★ core. */
    onOpenShop?: () => void;
    /** Jump to Programmable Barrels panel for etching/inscribing. */
    onOpenEtch?: (tab?: "etch" | "barrels" | "inscribe") => void;
    /** Jump to Core Warp overlay for obtaining/tempering a core. */
    onOpenWarp?: (coreId?: CoreId) => void;
}

export interface HangarZone {
    /** The loadout and the core unit in the field. Another unit may take the field only at a checkpoint. */
    readonly loadout: string;
    readonly unit: string;
    readonly atCheckpoint: boolean;
}

/**
 * Calm, flat-styled Hangar overlay (#153):
 * - Top bar: Back, Loadout selector button (opens dropdown), Undo, Redo, Save
 * - Stage: Large tank canvas (calm at idle, guides on select/drag), symmetry icon, functional piece cells below
 * - Right: Weapons (5-col owned barrel cells + filters OR selected barrel card) / Core (1 selected card + tiles) / Talents
 * - Footer: Firepower bar, one-line status/error (+N popover), model, combat power, Deploy/Active
 */
export class HangarOverlay {
    public readonly root: HTMLElement;
    public readonly editor = new WeaponEditorModel();
    public readonly canvasEditor: HangarCanvasEditor;

    private isOpenState = false;
    private overlay: Overlay | null = null;
    private target: HangarTarget = { kind: "template", templateId: "template:tick" };
    private activeTab: HangarTab = "weapons";
    private previewLockedCore: CoreId | null = null;
    private weaponFilter: WeaponFilter = "all";
    private elementFilter: ElementFilterValue = "all";
    private addRarity: Rarity = 2;
    /** The weapon the hangar was opened for from Bag. */
    private wanted: WeaponId | null = null;
    private wantedEtchedId?: string;
    private draftName = "";
    private draftCore: CoreId = "tick";
    private draftUnit?: string | null;
    private draftTalents: string[] = [];
    private saving = false;
    private deleting = false;
    private kept = false;
    private zoneKey = "";
    private pressed = false;
    private stale = false;
    private feedbackText = "";
    private lastDpr = 1;

    private hintSeen = readBoolPref(HINT_SEEN_KEY, false);
    private fineOpen = readBoolPref(FINE_OPEN_KEY, false);
    private moreStatsOpen = false;
    private loadoutMenuOpen = false;
    private menuRowId: string | null = null;
    private renamingId: string | null = null;
    private errorPopoverOpen = false;
    private tipPinned = false;
    private tipAnchor: Element | null = null;
    private cellDrag: CellDragState | null = null;
    private suppressNextLibClick = false;
    private lastLibScroll = { top: 0, left: 0 };
    private libKindOrder = new Map<WeaponId, number>();
    private lastRenderedSelIdx: number | null = null;

    // Top HUD elements
    private readonly shell: HTMLElement;
    private readonly closeBtn: HTMLButtonElement;
    private readonly loadoutBtn: HTMLButtonElement;
    private readonly loadoutBtnName: HTMLElement;
    private readonly topMiniCanvas: TankCanvas;
    private readonly undoBtn: HTMLButtonElement;
    private readonly redoBtn: HTMLButtonElement;
    private readonly saveBtn: HTMLButtonElement;
    private readonly roTopBadge: HTMLElement;
    private readonly copyEditTopBtn: HTMLButtonElement;

    // Loadout dropdown
    private readonly loadoutMenu: HTMLElement;
    private readonly myList: HTMLElement;
    private readonly tplSec: HTMLElement;
    private readonly tplTitle: HTMLElement;
    private readonly tplList: HTMLElement;
    private readonly newBtn: HTMLButtonElement;
    private readonly shareActions: HTMLElement;
    private readonly importBtn: HTMLButtonElement;
    private readonly exportBtn: HTMLButtonElement;
    private readonly convertBtn: HTMLButtonElement;

    // Code strips
    private readonly exportPanel: HTMLElement;
    private readonly exportHintEl: HTMLElement;
    private readonly exportCodeInput: HTMLInputElement;
    private readonly exportCloseBtn: HTMLButtonElement;
    private readonly importPanel: HTMLElement;
    private readonly importHintEl: HTMLElement;
    private readonly importInput: HTMLInputElement;
    private readonly importConfirmBtn: HTMLButtonElement;
    private readonly importCancelBtn: HTMLButtonElement;
    private readonly importErrorEl: HTMLElement;

    // Stage elements
    private readonly bodyEl: HTMLElement;
    private readonly recStageBtn: HTMLButtonElement;
    private readonly recMenuBtn: HTMLButtonElement;
    private recPanel: HangarRecommenderPanelApi | null = null;
    private recOpenSeq = 0;
    private recLoading = false;
    private readonly recCallbacks: RecommenderPanelCallbacks;
    private readonly symBtn: HTMLButtonElement;
    private readonly zoomResetBtn: HTMLButtonElement;
    private readonly angleTooltipEl: HTMLElement;
    private readonly recoilSlot: HTMLElement;
    private readonly recoilBtn: HTMLButtonElement;
    private readonly recoilTipEl: HTMLElement;
    private recoilTipOpen = false;
    private modelTipOpen = false;
    private readonly hintLineEl: HTMLElement;
    private readonly elementBarEl: HTMLElement;
    private lastElementBarKey = "";
    private readonly funcStrip: HTMLElement;
    private readonly funcLabelEl: HTMLElement;
    private readonly funcSlotsEl: HTMLElement;

    // Right inspector
    private readonly inspectorEl: HTMLElement;
    private readonly tabButtons = new Map<HangarTab, HTMLButtonElement>();
    private readonly tabBody: HTMLElement;

    // Tooltip
    private readonly tipEl: HTMLElement;
    private readonly tipSidecar: KeywordSidecar;
    private tipHideTimer = 0;

    // Footer
    private readonly fpFill = new BarFill();
    private readonly fpOverSeg: HTMLElement;
    private readonly fpLabel: HTMLElement;
    private readonly overloadEl: HTMLElement;
    private readonly errorsHost: HTMLElement;
    private readonly errorPopover: HTMLElement;
    private readonly feedbackEl: HTMLElement;
    private readonly modelName = el("span");
    private readonly modelTip = el("span", "hg-model-tip", { role: "tooltip" });
    private readonly modelTag: HTMLButtonElement;
    private readonly powerTag: HTMLElement;
    private readonly footerActionBtn: HTMLButtonElement;
    private readonly activeStatusEl: HTMLElement;

    private readonly miniCanvases = new Map<string, TankCanvas>();
    private readonly coreIconCanvases = new Map<string, TankCanvas>();
    private mountInputRef: HTMLInputElement | null = null;
    private aimInputRef: HTMLInputElement | null = null;
    private liveDragRaf = 0;
    private topMiniBuildKey = "";
    private topMiniBuild: BuildInfoRecord | null = null;
    private libReadonly = false;
    private libValidation: ValidationResult | null = null;
    private readonly libCellPool = new Map<string, { cell: HTMLButtonElement; fpBadge: HTMLElement }>();
    private libViewCache: {
        locale: string;
        wrap: HTMLElement;
        filterBtns: Map<WeaponFilter, HTMLButtonElement>;
        elements: { readonly root: HTMLElement; setSelected(next: ElementFilterValue): void };
        rarityRow: HTMLElement;
        rarityBtns: Map<Rarity, HTMLButtonElement>;
        grid: HTMLElement;
        emptyEl: HTMLElement;
    } | null = null;

    public constructor(
        private readonly store: LoadoutStore,
        private readonly sprites: TankSpriteCache,
        private readonly palette: ColorPalette,
        private readonly options: HangarOverlayOptions
    ) {
        // 1. Floating top-left HUD bar (Back arrow | Loadout | Undo | Redo | Recommend | conditional green Save)
        this.closeBtn = withIcon(
            el("button", "ab ab-gray hg-back-btn hg-close", {
                type: "button",
                "aria-label": t("hangar.closePanel"),
                title: t("hangar.closePanel"),
            }),
            SILHOUETTES.back
        );
        noFocus(this.closeBtn);
        this.closeBtn.addEventListener("click", () => this.requestClose());

        this.topMiniCanvas = new TankCanvas(this.sprites);
        this.topMiniCanvas.el.className = "hg-loadout-mini";
        this.loadoutBtnName = el("span", "hg-loadout-name ol-thin");
        const chevEl = el("span", "hg-loadout-chev");
        chevEl.innerHTML = SILHOUETTES.chevDown;
        this.loadoutBtn = el(
            "button",
            "ab ab-gray hg-loadout-btn",
            {
                type: "button",
                "aria-haspopup": "listbox",
                "aria-expanded": "false",
                title: t("hangar.loadoutMenuLabel"),
            },
            [this.topMiniCanvas.el, this.loadoutBtnName, chevEl]
        );
        noFocus(this.loadoutBtn);
        this.loadoutBtn.addEventListener("click", () => this.toggleLoadoutMenu());

        this.undoBtn = withIcon(
            el("button", "ab ab-gray hg-icon-btn hg-undo-btn", {
                type: "button",
                "aria-label": t("hangar.undo"),
                title: `${t("hangar.undo")} (Ctrl+Z)`,
            }),
            SILHOUETTES.undo
        );
        noFocus(this.undoBtn);
        this.undoBtn.addEventListener("click", () => this.handleUndo());

        this.redoBtn = withIcon(
            el("button", "ab ab-gray hg-icon-btn hg-redo-btn", {
                type: "button",
                "aria-label": t("hangar.redo"),
                title: `${t("hangar.redo")} (Ctrl+Y)`,
            }),
            SILHOUETTES.redo
        );
        noFocus(this.redoBtn);
        this.redoBtn.addEventListener("click", () => this.handleRedo());

        this.roTopBadge = el("span", "hg-badge hg-badge-ro ol-thin", {}, [t("hangar.badgeReadonly")]);
        this.copyEditTopBtn = el("button", "ab ab-gray hg-copy-edit", { type: "button" }, [
            t("hangar.duplicateAndEdit"),
        ]);
        noFocus(this.copyEditTopBtn);
        this.copyEditTopBtn.addEventListener("click", () => void this.handleDuplicateCurrent());

        this.saveBtn = el("button", "ab ab-gray hg-save", { type: "button", hidden: true }, [t("hangar.save")]);
        noFocus(this.saveBtn);
        this.saveBtn.addEventListener("click", () => void this.handleSaveDraft());

        this.recStageBtn = withIcon(
            el(
                "button",
                "ab ab-gray hg-rec-trigger",
                {
                    type: "button",
                    "data-hangar-recommend": "true",
                    "aria-label": t("hangar.rTtl"),
                    title: t("hangar.rTtl"),
                },
                [el("span", "hg-rec-trigger-txt", {}, [t("hangar.rBtn")])]
            ),
            SILHOUETTES.spark
        );
        noFocus(this.recStageBtn);
        this.recStageBtn.addEventListener("click", () => this.openRecommender());

        const topBar = el("div", "hg-topbar", {}, [
            this.closeBtn,
            this.loadoutBtn,
            this.undoBtn,
            this.redoBtn,
            this.recStageBtn,
            this.roTopBadge,
            this.copyEditTopBtn,
            this.saveBtn,
        ]);

        // 2. Loadout dropdown panel
        this.myList = el("div", "hg-list hg-my-list", { role: "listbox", "aria-label": t("hangar.loadoutMenuLabel") });
        this.newBtn = withIcon(
            el("button", "ab ab-gray hg-btn-sm hg-new-btn", { type: "button" }, [t("hangar.newLoadout")]),
            SILHOUETTES.plus
        );
        noFocus(this.newBtn);
        this.newBtn.addEventListener("click", () => {
            this.closeLoadoutMenu();
            void this.handleCreateNew();
        });

        this.importBtn = el("button", "ab ab-gray hg-btn-sm hg-import-btn", { type: "button" }, [t("hangar.import")]);
        noFocus(this.importBtn);
        this.importBtn.addEventListener("click", () => {
            this.closeLoadoutMenu();
            this.requestOpenImport();
        });

        this.exportBtn = el("button", "ab ab-gray hg-btn-sm hg-export", { type: "button" }, [t("hangar.export")]);
        noFocus(this.exportBtn);
        this.exportBtn.addEventListener("click", () => {
            this.closeLoadoutMenu();
            void this.handleExportCurrent();
        });

        this.convertBtn = el("button", "ab ab-gray hg-btn-sm hg-convert", { type: "button" }, [t("hangar.convert")]);
        noFocus(this.convertBtn);
        this.convertBtn.addEventListener("click", () => void this.handleConvertToOwned());

        this.shareActions = el("div", "hg-share-actions", {}, [
            this.exportBtn,
            this.importBtn,
        ]);

        this.tplTitle = el("div", "hg-menu-sec-title ol-thin");
        this.tplList = el("div", "hg-list hg-tpl-list", {
            role: "listbox",
            "aria-label": t("hangar.recommendedLoadouts", { count: this.store.templates.length }),
        });
        this.tplSec = el("div", "hg-tpl-sec", {}, [this.tplTitle, this.tplList]);

        this.recMenuBtn = withIcon(
            el("button", "ab ab-gray hg-btn-sm hg-rec-menu-btn", { type: "button" }, [
                el("span", "hg-rec-menu-txt", {}, [t("hangar.rBtn")]),
            ]),
            SILHOUETTES.spark
        );
        noFocus(this.recMenuBtn);
        this.recMenuBtn.addEventListener("click", () => {
            this.closeLoadoutMenu();
            this.openRecommender();
        });

        this.loadoutMenu = el(
            "div",
            "hg-loadout-menu",
            { role: "dialog", "aria-label": t("hangar.loadoutMenuLabel"), hidden: true },
            [
                el("div", "hg-loadout-scroll", {}, [this.myList, this.tplSec]),
                el("div", "hg-menu-foot", {}, [this.newBtn, this.recMenuBtn, this.shareActions, this.convertBtn]),
            ]
        );

        // 3. Import/Export strips
        this.exportCodeInput = el("input", "hg-code-input", {
            type: "text",
            readonly: true,
            "aria-label": t("hangar.exportCodeLabel"),
            autocomplete: "off",
            spellcheck: "false",
        });
        this.exportCodeInput.addEventListener("focus", () => this.exportCodeInput.select());
        this.exportCodeInput.addEventListener("click", () => this.exportCodeInput.select());
        this.exportCloseBtn = el("button", "ab ab-gray hg-btn-sm hg-code-close", { type: "button" }, [
            t("hangar.closePanel"),
        ]);
        noFocus(this.exportCloseBtn);
        this.exportCloseBtn.addEventListener("click", () => this.closeCodePanels());
        this.exportHintEl = el("span", "hg-code-hint ol-thin", {}, [t("hangar.exportManualHint")]);
        this.exportPanel = el(
            "div",
            "hg-code-panel hg-export-panel",
            { role: "region", "aria-label": t("hangar.exportCodeLabel"), hidden: true },
            [this.exportHintEl, this.exportCodeInput, this.exportCloseBtn]
        );

        this.importInput = el("input", "hg-code-input hg-import-input", {
            type: "text",
            placeholder: t("hangar.importPlaceholder"),
            "aria-label": t("hangar.importTitle"),
            autocomplete: "off",
            spellcheck: "false",
        });
        this.importInput.addEventListener("input", () => this.setImportError(""));
        this.importInput.addEventListener("keydown", (e) => {
            if (e.code === "Enter" && !e.isComposing && e.keyCode !== 229 && !e.repeat) {
                e.preventDefault();
                void this.handleSubmitImport();
            }
        });
        this.importConfirmBtn = el("button", "ab ab-green hg-btn-sm hg-import-confirm", { type: "button" }, [
            t("hangar.importConfirm"),
        ]);
        noFocus(this.importConfirmBtn);
        this.importConfirmBtn.addEventListener("click", () => void this.handleSubmitImport());
        this.importCancelBtn = el("button", "ab ab-gray hg-btn-sm hg-import-cancel", { type: "button" }, [
            t("hangar.importCancel"),
        ]);
        noFocus(this.importCancelBtn);
        this.importCancelBtn.addEventListener("click", () => this.closeCodePanels());
        this.importErrorEl = el("div", "hg-import-error is-empty ol-thin", { role: "alert" }, ["\u00a0"]);
        this.importHintEl = el("span", "hg-code-hint ol-thin", {}, [t("hangar.importTitle")]);
        this.importPanel = el(
            "div",
            "hg-code-panel hg-import-panel",
            { role: "region", "aria-label": t("hangar.importTitle"), hidden: true },
            [
                el("div", "hg-import-row", {}, [
                    this.importHintEl,
                    this.importInput,
                    this.importConfirmBtn,
                    this.importCancelBtn,
                ]),
                this.importErrorEl,
            ]
        );

        // 4. Tank Stage (left/main)
        this.symBtn = withIcon(
            el("button", "ab ab-blue hg-icon-btn hg-sym-btn", {
                type: "button",
                "aria-pressed": "true",
                "aria-label": t("hangar.symmetryOn"),
                title: t("hangar.symmetryOn"),
            }),
            SILHOUETTES.symmetry
        );
        noFocus(this.symBtn);
        this.symBtn.addEventListener("click", () => {
            this.editor.setSymmetry(!this.editor.isSymmetryEnabled());
            this.refresh();
        });

        this.zoomResetBtn = el(
            "button",
            "ab ab-gray hg-zoom-pill",
            { type: "button", "data-zoom-reset": "true", "aria-label": t("hangar.zoomReset", { zoom: "1.0" }), hidden: true },
            ["1.0×"]
        );
        noFocus(this.zoomResetBtn);
        this.zoomResetBtn.addEventListener("click", () => this.canvasEditor.resetZoom());

        const stageTools = el("div", "hg-stage-tools", {}, [this.zoomResetBtn, this.symBtn]);

        this.canvasEditor = new HangarCanvasEditor(this.palette, {
            onSelect: (index) => {
                this.hideTooltip();
                this.editor.select(index);
                if (index !== null && this.activeTab !== "weapons") {
                    this.activeTab = "weapons";
                }
                this.tabBody.scrollTop = 0;
                this.refresh();
            },
            onDragStart: (index, _mode) => {
                this.hideTooltip();
                this.closeRecoilTip();
                this.setFeedback("", "");
                this.editor.beginDrag(index);
                this.syncLiveDragUI();
            },
            onDragMove: (index, mode: CanvasDragMode, rawDeg, fine) => {
                const changed =
                    mode === "mount"
                        ? this.editor.dragMount(index, rawDeg, fine)
                        : this.editor.dragAim(index, rawDeg, fine);
                if (changed) this.scheduleLiveDragUI();
            },
            onDragEnd: () => {
                if (this.editor.endDrag()) this.markHintSeen();
                this.refresh();
            },
            onDragCancel: () => {
                this.editor.cancelDrag();
                this.refresh();
            },
            onDragRemove: (index) => {
                this.markHintSeen();
                if (this.editor.removeWeapon(index)) {
                    this.editor.select(null);
                    this.setFeedback("", "");
                    this.refresh();
                }
            },
            onZoomChange: (zoom) => this.syncZoomResetPill(zoom),
            onHandleTooltip: (tip) => this.renderHandleTooltip(tip),
        });

        this.angleTooltipEl = el("div", "hg-angle-tooltip ol-thin", {
            role: "status",
            "aria-live": "polite",
            "data-angle-tooltip": "true",
            hidden: true,
        });

        const canvasWrap = el("div", "hg-canvas-wrap", {}, [
            this.canvasEditor.el,
            stageTools,
            this.angleTooltipEl,
        ]);

        // #150 single-line recoil readout (second line as hover tooltip and on tap) + one-time new-player drag hint
        this.recoilBtn = el("button", "hg-recoil-btn ol-thin", {
            type: "button",
            "aria-expanded": "false",
        });
        noFocus(this.recoilBtn);
        this.recoilTipEl = el("span", "hg-recoil-tip ol-thin", { role: "tooltip" });
        this.recoilBtn.addEventListener("click", () => {
            this.recoilTipOpen = !this.recoilTipOpen;
            toggleClass(this.recoilSlot, "is-open", this.recoilTipOpen);
            this.recoilBtn.setAttribute("aria-expanded", String(this.recoilTipOpen));
        });
        this.recoilSlot = el(
            "div",
            "hg-recoil-slot ol-thin",
            { "data-recoil-slot": "true", hidden: true },
            [this.recoilBtn, this.recoilTipEl]
        );
        this.hintLineEl = el("div", "hg-hint-line ol-thin");
        this.elementBarEl = el("div", "el-loadout-bar", { "data-loadout-elements": "true", hidden: true });
        const stageFoot = el("div", "hg-stage-foot", {}, [this.elementBarEl]);

        this.overloadEl = el("span", "hg-overload ol-thin", { hidden: true });
        this.errorsHost = el("div", "hg-errors", { role: "alert", hidden: true });
        this.feedbackEl = el("div", "hg-feedback ol-thin", { role: "status", "aria-live": "polite", hidden: true });
        const footerMid = el("div", "hg-footer-mid", {}, [this.errorsHost, this.overloadEl, this.feedbackEl]);
        const statusSlot = el("div", "hg-status-slot", {}, [this.hintLineEl, footerMid]);

        // Functional pieces strip (1-3 cells below the tank)
        this.funcLabelEl = el("span", "hg-func-label ol-thin", {}, [t("hangar.funcStripLabel")]);
        this.funcSlotsEl = el("div", "hg-func-slots");
        this.funcStrip = el("div", "hg-func-strip", {}, [this.funcLabelEl, this.funcSlotsEl]);

        const previewFrame = el("div", "hg-preview-frame", {}, [canvasWrap, stageFoot, statusSlot, this.funcStrip]);
        const stage = el("div", "hg-stage", {}, [previewFrame]);

        // 5. Left-column colored tab buttons (matching right inspector panel color)
        const tabsBar = el("nav", "hg-nav hg-tabs", { role: "tablist", "aria-label": t("hangar.title") });
        const tabDefs: readonly [HangarTab, MessageKey, string][] = [
            ["weapons", "hangar.tabWeapons", SILHOUETTES.tabWeapons],
            ["core", "hangar.tabCore", SILHOUETTES.tabCore],
            ["stats", "hangar.tabStats", SILHOUETTES.tabTalents],
            ["temper", "hangar.tabTemper", SILHOUETTES.tabTemper],
        ];
        for (const [tabId, labelKey, svg] of tabDefs) {
            const ico = el("span", "hg-tab-ico", { "aria-hidden": "true" });
            ico.innerHTML = svg;
            const lbl = el("span", "hg-tab-lbl ol-thin", {}, [t(labelKey)]);
            const btn = el(
                "button",
                "hg-tab",
                {
                    type: "button",
                    role: "tab",
                    "data-tab": tabId,
                    "aria-selected": String(tabId === this.activeTab),
                },
                [ico, lbl]
            );
            noFocus(btn);
            btn.addEventListener("click", () => {
                if (this.activeTab === tabId) return;
                this.hideTooltip();
                this.activeTab = tabId;
                this.tabBody.scrollTop = 0;
                if (tabId !== "weapons" && this.editor.getSelectedIndex() !== null) {
                    this.editor.select(null);
                    this.refresh();
                } else {
                    this.renderInspector();
                }
            });
            tabsBar.append(btn);
            this.tabButtons.set(tabId, btn);
        }
        this.tabBody = el("div", "hg-tab-body");
        this.inspectorEl = el("aside", "hg-inspector", {}, [this.tabBody]);

        this.bodyEl = el("div", "hg-body", { "data-view": this.activeTab }, [stage, this.inspectorEl]);

        // 6. Footer: power + model above recoil | FP bar | Deploy/Active
        this.fpOverSeg = el("i", "hg-fp-over-seg", { hidden: true });
        this.fpLabel = el("span", "ol-thin");
        const fpMeter = el("div", "hg-fp", {}, [this.fpFill.root, this.fpOverSeg, this.fpLabel]);

        this.modelTag = el("button", "hg-model ol-thin", { type: "button", hidden: true, "aria-expanded": "false" }, [
            this.modelName,
            this.modelTip,
        ]);
        noFocus(this.modelTag);
        this.modelTag.addEventListener("click", () => {
            this.modelTipOpen = !this.modelTipOpen;
            toggleClass(this.modelTag, "is-open", this.modelTipOpen);
            this.modelTag.setAttribute("aria-expanded", String(this.modelTipOpen));
        });
        this.powerTag = createPowerTag("hg-power", false);
        this.footerActionBtn = el("button", "ab ab-blue hg-footer-action", { type: "button" });
        noFocus(this.footerActionBtn);
        this.footerActionBtn.addEventListener("click", () => void this.handleFooterAction());
        this.activeStatusEl = el("span", "hg-active-badge ol-thin", { role: "status", hidden: true }, [
            el("span", "hg-status-check", { "aria-hidden": "true" }, ["✓"]),
            el("span", "", {}, [t("hangar.alreadyActive")]),
        ]);
        const deploySlot = el("div", "hg-deploy-slot", {}, [this.footerActionBtn, this.activeStatusEl]);

        const footerInfo = el("div", "hg-footer-info", {}, [
            el("div", "hg-footer-line", {}, [this.powerTag, this.modelTag]),
            this.recoilSlot,
        ]);
        const footer = el("footer", "hg-footer", {}, [footerInfo, fpMeter, deploySlot]);

        // Popover for "+N" validation errors
        this.errorPopover = el("div", "hg-error-popover", { role: "dialog", hidden: true });

        // Floating tooltip (bag-style, using hg-tip so it never collides with panel .pn-tip queries)
        this.tipEl = el("div", "hg-tip", { role: "status", hidden: true });
        this.tipEl.addEventListener("click", () => {
            if (isTouch()) this.hideTooltip();
        });
        this.tipSidecar = new KeywordSidecar();
        this.tipSidecar.setHoverHooks(
            () => this.cancelHideTooltip(),
            () => {
                if (!this.tipPinned) this.scheduleHideTooltip();
            },
        );
        this.tipSidecar.root.addEventListener("kw-cascade-closed", () => {
            if (!this.tipPinned && !this.tipSidecar.isHovered) this.scheduleHideTooltip(80);
        });
        registerLockableTooltip({
            isVisible: () => this.isOpenState && !this.tipEl.hidden,
            isPinned: () => this.tipPinned,
            togglePin: () => {
                if (this.tipPinned) this.hideTooltip();
                else if (this.isOpenState && !this.tipEl.hidden) this.setTooltipPinned(true);
            },
            unpin: () => this.hideTooltip(),
            contains: (target) =>
                target instanceof Node &&
                (this.tipEl.contains(target) ||
                    this.tipSidecar.root.contains(target) ||
                    Boolean(this.tipAnchor && this.tipAnchor.contains(target))),
        });

        this.recCallbacks = {
            openOverlay,
            getContext: () => {
                const ownedMode = Boolean(this.store.owned && account);
                const unit = ownedMode
                    ? account!.cores.find((u) => u.id === this.draftUnit) ?? account!.cores[0]
                    : undefined;
                const zone = this.options.zone?.();
                const savedId = this.target.kind === "saved" ? this.target.id : null;
                const cLock =
                    ownedMode && zone && !zone.atCheckpoint ? t("hangar.checkpointOnly") : null;
                const tLock =
                    ownedMode && savedId && zone?.loadout === savedId && !zone.atCheckpoint
                        ? t("tree.checkpointOnly")
                        : null;
                return {
                    ownedMode,
                    core: unit ? unit.core : this.draftCore,
                    unitId: unit ? unit.id : null,
                    ownedUnits: ownedMode ? account!.cores : [],
                    cLock,
                    level: unit ? unit.level : DEFAULT_TANK_LEVEL,
                    storyPoints: unit?.storyPoints ?? 0,
                    curTal: [...this.draftTalents],
                    owned: ownedMode ? account!.barrels : [],
                    dpr: this.lastDpr,
                    tLock,
                };
            },
            onApply: (build, source, withTalents) => {
                void this.handleApplyRecommendation(build, source, withTalents);
            },
        };

        this.shell = el("div", "ap hg-shell", { "data-tab": this.activeTab }, [
            topBar,
            tabsBar,
            this.loadoutMenu,
            this.exportPanel,
            this.importPanel,
            this.bodyEl,
            this.errorPopover,
            footer,
            this.tipEl,
            this.tipSidecar.root,
        ]);

        this.root = el(
            "section",
            "ah-layer hg-overlay",
            {
                id: "hangar-overlay",
                role: "dialog",
                "aria-modal": "true",
                "aria-label": t("hangar.title"),
            },
            [this.shell]
        );
        this.root.inert = true;

        // Global handlers inside Hangar
        this.root.addEventListener("click", this.commitAngles, true);
        canvasWrap.addEventListener("pointerdown", this.commitAngles, true);
        this.root.addEventListener(
            "pointerdown",
            (e) => {
                if (e.target === this.root) {
                    this.requestClose();
                    return;
                }
                this.pressed = true;
                const target = e.target;
                if (this.loadoutMenuOpen && target instanceof Element) {
                    if (!target.closest(".hg-loadout-menu, .hg-loadout-btn")) {
                        this.closeLoadoutMenu();
                    }
                }
                if (this.errorPopoverOpen && target instanceof Element) {
                    if (!target.closest(".hg-error-popover, .hg-error-more")) {
                        this.closeErrorPopover();
                    }
                }
                if (this.tipPinned && target instanceof Element && !target.closest(".hg-tip, .hg-lib-cell, .hg-func-cell, .ct-kw-sidecar, .ct-kw-cascade")) {
                    this.hideTooltip();
                }
                if (this.recoilTipOpen && target instanceof Element && !target.closest(".hg-recoil-slot")) {
                    this.closeRecoilTip();
                }
                if (this.modelTipOpen && target instanceof Element && !target.closest(".hg-model")) {
                    this.modelTipOpen = false;
                    toggleClass(this.modelTag, "is-open", false);
                    this.modelTag.setAttribute("aria-expanded", "false");
                }
            },
            true
        );

        const release = () => {
            this.pressed = false;
            this.catchUp();
        };
        window.addEventListener("pointerup", release, true);
        window.addEventListener("pointercancel", release, true);
        this.tabBody.addEventListener("focusout", () => this.catchUp());
        this.tabBody.addEventListener("scroll", () => { if (!this.tipPinned) this.hideTooltip(); }, { capture: true, passive: true });

        // Hover / focus tooltips on functional piece cells
        this.attachCellTooltipListeners(this.funcSlotsEl, (elNode) => {
            const idxStr = elNode.dataset.funcWeaponIndex;
            if (idxStr === undefined) return null;
            const w = this.editor.getWeapons()[Number(idxStr)];
            return w ? barrelTip(w.kind, w.rarity) : null;
        });

        this.store.subscribe(() => {
            if (!this.isOpenState) return;
            if (this.target.kind === "saved" && !this.store.getRecordById(this.target.id)) {
                this.syncDraftFromTarget();
            }
            this.refreshWhenIdle();
        });
    }

    public get isOpen(): boolean {
        return this.isOpenState;
    }

    /** True when Hangar is the topmost overlay (no confirm dialog, spell editor, or recommender above it). */
    public isTopmost(): boolean {
        return this.isOpenState && isTopOverlay(this.overlay);
    }

    /** Captures current tab, filters, scroll, selection, and draft status before temporarily jumping to another panel. */
    public captureReturnState(): HangarReturnState {
        return {
            tab: this.activeTab,
            weaponFilter: this.weaponFilter,
            elementFilter: this.elementFilter,
            scrollTop: this.tabBody.scrollTop,
            selectedIndex: this.editor.getSelectedIndex(),
            previewLockedCore: this.previewLockedCore,
            target: this.target,
            hadDirtyDraft: this.isDirty(),
        };
    }

    /** True while the player has unsaved edits in the hangar (either open or kept after a forced close). */
    public get hasUnsavedChanges(): boolean {
        return (this.isOpenState || this.kept) && this.isDirty();
    }

    private markHintSeen(): void {
        if (this.hintSeen) return;
        this.hintSeen = true;
        writeBoolPref(HINT_SEEN_KEY, true);
        setShown(this.hintLineEl, false);
    }

    public applyLocale(): void {
        this.closeBtn.setAttribute("aria-label", t("hangar.closePanel"));
        this.closeBtn.title = t("hangar.closePanel");
        this.loadoutBtn.title = t("hangar.loadoutMenuLabel");
        this.loadoutMenu.setAttribute("aria-label", t("hangar.loadoutMenuLabel"));
        this.myList.setAttribute("aria-label", t("hangar.loadoutMenuLabel"));
        this.tplList.setAttribute("aria-label", t("hangar.recommendedLoadouts", { count: this.store.templates.length }));
        this.undoBtn.setAttribute("aria-label", t("hangar.undo"));
        this.undoBtn.title = `${t("hangar.undo")} (Ctrl+Z)`;
        this.redoBtn.setAttribute("aria-label", t("hangar.redo"));
        this.redoBtn.title = `${t("hangar.redo")} (Ctrl+Y)`;
        setText(this.saveBtn, t("hangar.save"));
        if (this.activeStatusEl.lastElementChild instanceof HTMLElement) {
            setText(this.activeStatusEl.lastElementChild, t("hangar.alreadyActive"));
        }
        setText(this.roTopBadge, t("hangar.badgeReadonly"));
        setText(this.copyEditTopBtn, t("hangar.duplicateAndEdit"));
        this.newBtn.lastChild && (this.newBtn.lastChild.textContent = t("hangar.newLoadout"));
        setText(this.importBtn, t("hangar.import"));
        setText(this.exportBtn, t("hangar.export"));
        setText(this.convertBtn, t("hangar.convert"));
        this.recStageBtn.setAttribute("aria-label", t("hangar.rTtl"));
        this.recStageBtn.title = t("hangar.rTtl");
        this.syncRecommenderButtons();
        this.recPanel?.applyLocale();
        setText(this.exportHintEl, t("hangar.exportManualHint"));
        this.exportCodeInput.setAttribute("aria-label", t("hangar.exportCodeLabel"));
        this.exportPanel.setAttribute("aria-label", t("hangar.exportCodeLabel"));
        setText(this.exportCloseBtn, t("hangar.closePanel"));
        setText(this.importHintEl, t("hangar.importTitle"));
        this.importInput.placeholder = t("hangar.importPlaceholder");
        this.importInput.setAttribute("aria-label", t("hangar.importTitle"));
        this.importPanel.setAttribute("aria-label", t("hangar.importTitle"));
        setText(this.importConfirmBtn, t("hangar.importConfirm"));
        setText(this.importCancelBtn, t("hangar.importCancel"));
        setText(this.funcLabelEl, t("hangar.funcStripLabel"));
        this.root.setAttribute("aria-label", t("hangar.title"));
        this.canvasEditor.el.setAttribute("aria-label", t("hangar.title"));

        const tabLabels: Record<HangarTab, MessageKey> = {
            weapons: "hangar.tabWeapons",
            core: "hangar.tabCore",
            stats: "hangar.tabStats",
            temper: "hangar.tabTemper",
        };
        for (const [tabId, btn] of this.tabButtons) {
            const lbl = btn.querySelector<HTMLElement>(".hg-tab-lbl");
            if (lbl) setText(lbl, t(tabLabels[tabId]));
        }
        this.syncZoomResetPill(this.canvasEditor.getZoom());
        if (this.target.kind === "template") {
            const stored = this.getStoredTarget();
            if (stored) this.draftName = stored.loadout.name;
        }
        if (this.isOpenState) this.refresh();
    }

    private closeModelTip(): void {
        if (!this.modelTipOpen) return;
        this.modelTipOpen = false;
        toggleClass(this.modelTag, "is-open", false);
        this.modelTag.setAttribute("aria-expanded", "false");
    }

    private toggleLoadoutMenu(force?: boolean): void {
        const next = force ?? !this.loadoutMenuOpen;
        if (next === this.loadoutMenuOpen) return;
        this.loadoutMenuOpen = next;
        this.menuRowId = null;
        this.renamingId = null;
        this.loadoutBtn.setAttribute("aria-expanded", String(next));
        setShown(this.loadoutMenu, next);
        if (next) {
            this.cancelPendingRecommender();
            this.recPanel?.close();
            this.closeErrorPopover();
            this.closeCodePanels();
            this.closeRecoilTip();
            this.closeModelTip();
            this.hideTooltip();
            this.renderLoadoutMenu();
        }
    }

    private closeLoadoutMenu(): void {
        this.toggleLoadoutMenu(false);
    }

    private toggleErrorPopover(force?: boolean): void {
        const next = force ?? !this.errorPopoverOpen;
        this.errorPopoverOpen = next;
        setShown(this.errorPopover, next);
        if (next) {
            this.closeLoadoutMenu();
            this.closeCodePanels();
            this.closeRecoilTip();
            this.closeModelTip();
            this.hideTooltip();
        }
    }

    private closeErrorPopover(): void {
        this.toggleErrorPopover(false);
    }

    private syncZoomResetPill(zoom: number): void {
        const isDefault = Math.abs(zoom - 1) < 0.02;
        this.zoomResetBtn.hidden = isDefault;
        if (!isDefault) {
            const label = zoom.toFixed(1);
            setText(this.zoomResetBtn, `${label}×`);
            this.zoomResetBtn.setAttribute("aria-label", t("hangar.zoomReset", { zoom: label }));
            this.zoomResetBtn.title = t("hangar.zoomReset", { zoom: label });
        }
    }

    private renderHandleTooltip(tip: HandleTooltipInfo | null): void {
        if (!tip) {
            this.angleTooltipEl.hidden = true;
            return;
        }
        const text =
            tip.aimDeg === undefined
                ? t("hangar.handleTipMountOnly", { mount: tip.mountDeg })
                : tip.mode === "aim"
                  ? t("hangar.handleTipAim", { mount: tip.mountDeg, aim: tip.aimDeg })
                  : t("hangar.handleTipMountAim", { mount: tip.mountDeg, aim: tip.aimDeg });
        setText(this.angleTooltipEl, text);
        this.angleTooltipEl.dataset.weaponIndex = String(tip.index);
        this.angleTooltipEl.dataset.handleMode = tip.mode;
        this.angleTooltipEl.dataset.mountDeg = String(tip.mountDeg);
        if (tip.aimDeg !== undefined) this.angleTooltipEl.dataset.aimDeg = String(tip.aimDeg);
        else delete this.angleTooltipEl.dataset.aimDeg;
        const wrap = this.angleTooltipEl.parentElement;
        const w = wrap ? wrap.clientWidth : 320;
        const h = wrap ? wrap.clientHeight : 240;
        const x = Math.max(56, Math.min(w - 56, tip.canvasX));
        const y = Math.max(30, Math.min(h - 14, tip.canvasY - 24));
        setStyle(this.angleTooltipEl, "left", `${Math.round(x)}px`);
        setStyle(this.angleTooltipEl, "top", `${Math.round(y)}px`);
        this.angleTooltipEl.hidden = false;
    }

    /** `barrel`: opened from the bag, to mount this one. */
    public open(
        dpr = window.devicePixelRatio || 1,
        barrel?: Pick<LoadoutWeapon, "kind" | "rarity" | "instanceId">,
        focusCore?: CoreId,
        initialTab?: HangarTab,
        restoreState?: HangarReturnState
    ): void {
        if (this.isOpenState) return;
        this.lastDpr = dpr;
        this.isOpenState = true;
        this.addRarity = barrel?.rarity ?? (this.store.owned ? 0 : 2);
        this.wanted = barrel?.kind ?? null;
        this.wantedEtchedId = barrel?.instanceId;
        this.activeTab = restoreState?.tab ?? initialTab ?? "weapons";
        this.previewLockedCore = restoreState?.previewLockedCore ?? null;
        if (restoreState) {
            this.setLibraryFilters(restoreState.weaponFilter, restoreState.elementFilter);
        } else {
            this.setLibraryFilters(this.wanted === "etched" ? "etched" : "all");
        }
        this.moreStatsOpen = false;
        this.hintSeen = readBoolPref(HINT_SEEN_KEY, false);
        this.fineOpen = readBoolPref(FINE_OPEN_KEY, false);
        resetOwnedStatsUi();
        this.canvasEditor.resetZoom();
        this.renderHandleTooltip(null);
        this.closeLoadoutMenu();
        this.closeErrorPopover();
        this.cancelPendingRecommender();
        this.recPanel?.close();
        requestSandboxPack();
        this.hideTooltip();
        this.closeRecoilTip();
        this.closeCodePanels();
        this.setFeedback("", "");

        const kept = this.kept && this.isDirty();
        this.kept = false;
        if (kept) {
            if (this.store.owned && account) this.editor.syncOwnedEtched(account.etched ?? []);
            this.setFeedback(t("hangar.changesKept"), "warn");
            if (this.libKindOrder.size === 0) this.freezeLibraryOrder();
            if (restoreState && restoreState.selectedIndex !== null) {
                const count = this.editor.getWeapons().length;
                if (restoreState.selectedIndex < count) this.editor.select(restoreState.selectedIndex);
            }
        } else {
            const restoredTarget = restoreState?.target;
            const restoredSavedValid =
                restoredTarget?.kind === "saved" && Boolean(this.store.getRecordById(restoredTarget.id));
            const activeId = this.getActiveId();
            this.target = restoredTarget && (restoredTarget.kind === "template" || restoredSavedValid)
                ? restoredTarget
                : activeId && this.store.getRecordById(activeId)
                  ? { kind: "saved", id: activeId }
                  : { kind: "template", templateId: "template:tick" };
            this.syncDraftFromTarget();
            if (restoreState && restoreState.selectedIndex !== null) {
                const count = this.editor.getWeapons().length;
                if (restoreState.selectedIndex < count) this.editor.select(restoreState.selectedIndex);
            }
        }

        if (focusCore) {
            if (this.store.owned) {
                const ownedUnit = account?.cores.find((u) => u.core === focusCore);
                if (ownedUnit) {
                    const matchingLoadout = this.store
                        .getRecords()
                        .find((r) => r.loadout.unit === ownedUnit.id || r.loadout.core === focusCore);
                    if (matchingLoadout && !kept) {
                        this.target = { kind: "saved", id: matchingLoadout.loadout.id };
                        this.syncDraftFromTarget();
                    } else {
                        this.adoptOwnedUnitDraft(ownedUnit);
                    }
                } else {
                    this.previewLockedCore = focusCore;
                }
            } else {
                this.draftCore = focusCore;
            }
        }

        this.root.classList.remove("is-closing");
        this.overlay = openOverlay({
            root: this.root,
            docked: false,
            coversBelow: true,
            exitMs: 120,
            onBeforeRemove: () => {
                toggleClass(this.root, "is-on", false);
                toggleClass(this.root, "is-closing", true);
            },
            onKeyDown: this.onOverlayKeyDown,
            onEscape: () => this.handleEscape(),
            onClose: () => this.handleOverlayClosed(),
        });
        void this.root.offsetWidth;
        toggleClass(this.root, "is-on", true);
        this.refresh();
        // Wait for the grid to restore its scroll position first.
        if (barrel) {
            queueMicrotask(() => {
                this.tabBody.querySelector(".hg-lib-cell.is-wanted")?.scrollIntoView({ block: "center", inline: "center" });
            });
        } else if (restoreState && restoreState.scrollTop > 0) {
            const top = restoreState.scrollTop;
            this.tabBody.scrollTop = top;
            queueMicrotask(() => { this.tabBody.scrollTop = top; });
        }
        this.options.onOpenChange?.(true);
    }

    public closeNow(keepDraft = true, instant = false): void {
        if (!this.isOpenState) {
            if (!keepDraft) this.kept = false;
            return;
        }
        this.kept = keepDraft && this.isDirty();
        const ov = this.overlay;
        if (ov) {
            ov.close(instant);
        } else {
            this.handleOverlayClosed();
        }
    }

    private handleOverlayClosed(): void {
        if (!this.isOpenState && !this.overlay) return;
        this.overlay = null;
        if (this.liveDragRaf) {
            cancelAnimationFrame(this.liveDragRaf);
            this.liveDragRaf = 0;
        }
        this.commitAngles();
        this.cancelCellDrag();
        this.canvasEditor.cancelActiveDrag();
        this.canvasEditor.resetZoom();
        this.renderHandleTooltip(null);
        this.closeLoadoutMenu();
        this.closeErrorPopover();
        this.cancelPendingRecommender();
        this.recPanel?.close();
        this.hideTooltip();
        this.closeRecoilTip();
        this.closeModelTip();
        this.editor.cancelDrag();
        this.isOpenState = false;
        this.closeCodePanels();
        toggleClass(this.root, "is-spell-edit", false);
        toggleClass(this.root, "is-on", false);
        const active = document.activeElement;
        if (active instanceof HTMLElement && this.root.contains(active)) active.blur();
        this.options.onOpenChange?.(false);
    }

    private setSpellEditMode(active: boolean): void {
        toggleClass(this.root, "is-spell-edit", active);
    }

    public requestClose(): void {
        if (!this.isOpenState) return;
        this.commitAngles();
        if (this.isDirty()) this.askUnsaved(() => this.closeNow(false));
        else this.closeNow(false);
    }

    private askUnsaved(action: () => void, prompt: MessageKey = "hangar.unsavedPrompt"): void {
        this.cancelPendingRecommender();
        this.recPanel?.close();
        this.closeLoadoutMenu();
        this.closeErrorPopover();
        this.closeCodePanels();
        this.closeRecoilTip();
        this.closeModelTip();
        this.hideTooltip();

        let saveDisabledReason: string | undefined;
        if (this.target.kind !== "saved") {
            saveDisabledReason = t("hangar.saveBlockedInvalid");
        } else {
            const draft = this.getDraftLoadout();
            const val = draft ? this.store.validate(draft.loadout, this.draftUnit) : null;
            if (!val || !val.valid) {
                const sorted = val ? [...val.errors].sort(
                    (a, b) => (ERROR_PRIORITY[a.code] ?? 99) - (ERROR_PRIORITY[b.code] ?? 99)
                ) : [];
                const detail = sorted[0] ? formatValidationError(sorted[0]) : t("hangar.saveBlockedInvalid");
                saveDisabledReason = t("hangar.saveBlockedReason", { reason: detail });
            }
        }

        confirmUnsavedDialog({
            title: t("hangar.unsavedTitle"),
            text: t(prompt),
            saveLabel: t("hangar.saveAndClose"),
            discardLabel: t("hangar.discardChanges"),
            keepLabel: t("hangar.keepEditing"),
            saveDisabledReason,
            onSave: async () => {
                const ok = await this.handleSaveDraft();
                if (ok) {
                    action();
                    return true;
                }
                return this.feedbackText || t("hangar.saveBlockedInvalid");
            },
            onDiscard: () => {
                this.syncDraftFromTarget();
                action();
            },
        });
    }

    private lastTuning = tuningRevision;

    public update(dpr: number): void {
        const zone = this.isOpenState && this.options.zone?.();
        const zoneKey = zone ? `${zone.loadout} ${zone.unit} ${zone.atCheckpoint}` : "";
        if (Math.abs(dpr - this.lastDpr) <= 0.01 && zoneKey === this.zoneKey && this.lastTuning === tuningRevision) return;
        this.lastTuning = tuningRevision;
        this.lastDpr = dpr;
        this.zoneKey = zoneKey;
        if (this.isOpenState) this.refreshWhenIdle();
    }

    private refreshWhenIdle(): void {
        const field = document.activeElement;
        this.stale =
            this.pressed ||
            Boolean(this.cellDrag) ||
            (isTextInputElement(field) && (this.tabBody.contains(field) || this.loadoutMenu.contains(field)));
        if (!this.stale && this.isOpenState) this.refresh();
    }

    private catchUp(): void {
        if (this.stale) {
            window.setTimeout(() => {
                if (this.stale) this.refreshWhenIdle();
            }, 100);
        }
    }

    private getActiveId(): string | null {
        return this.options.zone?.()?.loadout ?? this.store.getSelectedId();
    }

    private needsCheckpoint(unit?: string | null): boolean {
        const zone = this.options.zone?.();
        return Boolean(zone && !zone.atCheckpoint && unit !== zone.unit);
    }

    private readonly commitAngles = (e?: Event): void => {
        const field = document.activeElement;
        if (!field || field === e?.target || (field !== this.mountInputRef && field !== this.aimInputRef)) return;
        field.dispatchEvent(new Event("change"));
    };

    private handleEscape(): boolean {
        if (!this.isOpenState) return false;
        if (this.renamingId !== null) {
            this.renamingId = null;
            this.renderLoadoutMenu();
            return true;
        }
        if (this.loadoutMenuOpen) {
            this.closeLoadoutMenu();
            return true;
        }
        if (this.errorPopoverOpen) {
            this.closeErrorPopover();
            return true;
        }
        if (!this.importPanel.hidden || !this.exportPanel.hidden) {
            this.closeCodePanels();
            return true;
        }
        if (this.cellDrag) {
            this.cancelCellDrag();
            return true;
        }
        if (this.canvasEditor.isDragging) {
            this.canvasEditor.cancelActiveDrag();
            this.editor.cancelDrag();
            this.refresh();
            return true;
        }
        if (this.tipPinned) {
            this.hideTooltip();
            return true;
        }
        if (this.recoilTipOpen) {
            this.closeRecoilTip();
            return true;
        }
        if (this.modelTipOpen) {
            this.closeModelTip();
            return true;
        }
        this.commitAngles();
        if (this.isDirty()) {
            this.askUnsaved(() => this.closeNow(false));
            return true;
        }
        this.kept = false;
        return false;
    }

    private readonly onOverlayKeyDown = (e: KeyboardEvent): void => {
        if (!this.isOpenState || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (this.options.isConsoleOpen()) return;
        if (isTextInputElement(e.target) || isTextInputElement(document.activeElement)) return;

        const mod = e.ctrlKey || e.metaKey;
        if (!mod && !e.altKey && !e.repeat && e.code === "KeyB" && !this.options.isDashKey?.(e.code)) {
            e.preventDefault();
            this.requestClose();
            return;
        }
        if (this.target.kind !== "saved") return;

        if (mod && !e.altKey && e.code === "KeyZ") {
            e.preventDefault();
            if (e.shiftKey) this.handleRedo();
            else this.handleUndo();
            return;
        }
        if (mod && !e.altKey && !e.shiftKey && e.code === "KeyY") {
            e.preventDefault();
            this.handleRedo();
            return;
        }
        if (mod && !e.altKey && !e.shiftKey && e.code === "KeyD") {
            e.preventDefault();
            this.handleDuplicateSelectedWeapon();
            return;
        }

        const sel = this.editor.getSelectedIndex();
        if (sel === null) return;

        if (!mod && !e.altKey && (e.code === "Delete" || e.code === "Backspace")) {
            e.preventDefault();
            this.handleDeleteSelectedWeapon();
            return;
        }
        if (!mod && !e.altKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
            e.preventDefault();
            this.handleMoveSelectedLayer(e.code === "BracketRight" ? 1 : -1);
            return;
        }
        if (!mod && (e.code === "ArrowLeft" || e.code === "ArrowRight")) {
            e.preventDefault();
            const step = e.shiftKey ? 1 : 5;
            const delta = e.code === "ArrowRight" ? step : -step;
            const changed = e.altKey ? this.editor.nudgeAim(sel, delta) : this.editor.nudgeMount(sel, delta);
            if (changed) {
                this.setFeedback("", "");
                this.refresh();
            }
        }
    };

    private showError(err: unknown): void {
        const code = err instanceof LoadoutLimitError ? "loadoutLimit" : err instanceof Error ? err.message : "";
        const text =
            code === "loadoutLimit"
                ? t("hangar.limitReached", { max: this.store.maxLoadouts })
                : code === "choose"
                  ? t("hangar.ownedRequired")
                  : errorText(err);
        this.setFeedback(text, "bad");
    }

    private setFeedback(text: string, tone: "ok" | "bad" | "warn" | ""): void {
        this.feedbackText = text;
        setText(this.feedbackEl, text);
        this.feedbackEl.title = text;
        if (this.feedbackEl.dataset.tone !== tone) this.feedbackEl.dataset.tone = tone;
        setShown(this.feedbackEl, Boolean(text));
        this.syncHintSuppression();
    }

    private syncHintSuppression(): void {
        toggleClass(
            this.hintLineEl,
            "is-suppressed",
            !this.errorsHost.hidden || !this.overloadEl.hidden || !this.feedbackEl.hidden
        );
    }

    private getStoredTarget(): { loadout: CompactLoadout | Loadout; readonly: boolean; id?: string } | null {
        if (this.target.kind === "saved") {
            const rec = this.store.getRecordById(this.target.id);
            if (rec) return { loadout: rec.loadout, readonly: false, id: rec.loadout.id };
            const fallbackId = this.store.getSelectedId();
            if (fallbackId) {
                const fallbackRec = this.store.getRecordById(fallbackId);
                if (fallbackRec) {
                    this.target = { kind: "saved", id: fallbackId };
                    return { loadout: fallbackRec.loadout, readonly: false, id: fallbackId };
                }
            }
            this.target = { kind: "template", templateId: "template:tick" };
        }
        const tpl = this.store.getTemplateById(this.target.templateId) ?? this.store.templates[0];
        return tpl ? { loadout: tpl.loadout, readonly: true } : null;
    }

    private getDraftLoadout(): { loadout: CompactLoadout; readonly: boolean; id?: string } | null {
        const stored = this.getStoredTarget();
        if (!stored) return null;
        if (stored.readonly) {
            return {
                loadout: {
                    core: stored.loadout.core,
                    name: stored.loadout.name,
                    weapons: this.editor.cloneWeapons(),
                    talents: [...stored.loadout.talents],
                },
                readonly: true,
            };
        }
        return {
            loadout: {
                core: this.draftCore,
                talents: this.draftTalents,
                name: this.draftName,
                weapons: this.editor.cloneWeapons(),
            },
            readonly: false,
            id: stored.id,
        };
    }

    private isDirty(): boolean {
        if (this.target.kind !== "saved") return false;
        const rec = this.store.getRecordById(this.target.id);
        if (!rec) return false;
        if (this.draftName.trim() !== rec.loadout.name) return true;
        if (this.draftCore !== rec.loadout.core) return true;
        if (this.draftUnit !== rec.loadout.unit) return true;
        if (this.draftTalents.join() !== rec.loadout.talents.join()) return true;
        return !weaponsEqual(this.editor.getWeapons(), rec.loadout.weapons);
    }

    private syncDraftFromTarget(): void {
        const stored = this.getStoredTarget();
        if (!stored) return;
        this.draftName = stored.loadout.name;
        this.draftCore = stored.loadout.core;
        this.draftTalents = [...stored.loadout.talents];
        this.draftUnit = (stored.loadout as Loadout).unit;
        this.editor.setMaxAimDeviation(maxAimDeviationDeg(this.draftTalents));
        this.editor.load(stored.loadout.weapons, null);
        this.lastRenderedSelIdx = null;
        this.freezeLibraryOrder();
        this.canvasEditor.resetZoom();
        this.renderHandleTooltip(null);
        this.closeCodePanels();
    }

    /** Compute owned weapon-kind order once when the hangar opens or switches loadout; stays fixed during edits. */
    private freezeLibraryOrder(): void {
        this.libKindOrder.clear();
        if (!this.store.owned || !account) return;
        const usedCounts = new Map<string, number>();
        for (const w of this.editor.getWeapons()) {
            const k = `${w.kind}:${w.rarity}`;
            usedCounts.set(k, (usedCounts.get(k) ?? 0) + 1);
        }
        const bestByKind = new Map<WeaponId, { bestRem: number; bestOwned: number }>();
        for (const b of account.barrels) {
            if (b.count <= 0) continue;
            const rem = b.count - (usedCounts.get(`${b.kind}:${b.rarity}`) ?? 0);
            const prev = bestByKind.get(b.kind);
            if (!prev) {
                bestByKind.set(b.kind, { bestRem: rem > 0 ? b.rarity : -1, bestOwned: b.rarity });
            } else {
                if (b.rarity > prev.bestOwned) prev.bestOwned = b.rarity;
                if (rem > 0 && b.rarity > prev.bestRem) prev.bestRem = b.rarity;
            }
        }
        const kinds = [...bestByKind.entries()].sort((a, b) => {
            const ra = a[1].bestRem >= 0 ? a[1].bestRem : a[1].bestOwned;
            const rb = b[1].bestRem >= 0 ? b[1].bestRem : b[1].bestOwned;
            return rb - ra || (WEAPON_ORDER.get(a[0]) ?? 0) - (WEAPON_ORDER.get(b[0]) ?? 0);
        });
        kinds.forEach(([kind], rank) => this.libKindOrder.set(kind, rank));
    }

    private switchTarget(next: HangarTarget): void {
        if (
            (next.kind === "saved" && this.target.kind === "saved" && next.id === this.target.id) ||
            (next.kind === "template" && this.target.kind === "template" && next.templateId === this.target.templateId)
        ) {
            this.closeLoadoutMenu();
            return;
        }
        const apply = () => {
            this.target = next;
            this.setFeedback("", "");
            this.closeLoadoutMenu();
            this.syncDraftFromTarget();
            this.refresh();
        };
        if (this.isDirty()) {
            this.closeLoadoutMenu();
            this.askUnsaved(apply);
        } else {
            apply();
        }
    }

    private async handleSaveDraft(): Promise<boolean> {
        if (this.target.kind !== "saved" || this.saving) return false;
        const draft = this.getDraftLoadout();
        if (!draft) return false;
        const validation = this.store.validate(draft.loadout, this.draftUnit);
        if (!validation.valid) {
            this.setFeedback(t("hangar.saveBlockedInvalid"), "bad");
            this.updateTopAndStageControls(draft.loadout, validation);
            this.renderFooter(draft.loadout, draft.readonly, validation, draft.id);
            return false;
        }

        this.saving = true;
        const result = await this.store
            .saveLoadout(this.target.id, {
                unit: this.draftUnit,
                talents: this.draftTalents,
                name: this.draftName,
                core: this.draftCore,
                weapons: this.editor.cloneWeapons(),
            })
            .catch((err) => {
                this.showError(err);
                return null;
            })
            .finally(() => {
                this.saving = false;
            });
        if (!result) return false;
        if (!result.ok) {
            this.setFeedback(formatLoadoutError(result.error), "bad");
            return false;
        }
        this.draftName = result.loadout.name;
        const { name, unit } = result.loadout;
        if (!this.options.isLive?.() || result.loadout.id !== this.getActiveId()) {
            this.setFeedback(t("hangar.savedFeedback", { name }), "ok");
        } else if (this.needsCheckpoint(unit)) {
            this.setFeedback(t("hangar.savedForCheckpoint", { name }), "warn");
        } else {
            this.goLive(result.loadout);
        }
        this.refresh();
        return true;
    }

    private goLive(loadout: Loadout): void {
        this.options.onLive?.(loadout);
        this.setFeedback(
            t(this.options.zone?.() ? "hangar.fielded" : "hangar.hotSwapApplied", { name: loadout.name }),
            "ok"
        );
    }

    private syncLiveTank(loadout: Loadout): void {
        if (this.options.isLive?.() && loadout.id === this.getActiveId() && this.store.validate(loadout).valid) {
            this.options.onLive?.(loadout);
        }
    }

    private async handleCreateNew(): Promise<void> {
        const proceed = async () => {
            try {
                const created = await this.store.createNew();
                this.target = { kind: "saved", id: created.id };
                this.syncDraftFromTarget();
                this.syncLiveTank(created);
                this.setFeedback(t("hangar.createdFeedback", { name: created.name }), "ok");
                this.refresh();
            } catch (err) {
                this.showError(err);
            }
        };
        if (this.isDirty()) this.askUnsaved(() => void proceed());
        else await proceed();
    }

    private async handleDuplicateCurrent(specificId?: string): Promise<void> {
        if (specificId && (this.target.kind !== "saved" || this.target.id !== specificId)) {
            const rec = this.store.getRecordById(specificId);
            if (!rec) return;
            const proceed = async () => {
                const source = this.store.getRecordById(specificId);
                if (!source) return;
                try {
                    const created = await this.store.duplicate(source.loadout, source.loadout.unit);
                    this.target = { kind: "saved", id: created.id };
                    this.closeLoadoutMenu();
                    this.syncDraftFromTarget();
                    this.syncLiveTank(created);
                    this.setFeedback(t("hangar.duplicatedFeedback", { name: created.name }), "ok");
                    this.refresh();
                } catch (err) {
                    this.showError(err);
                }
            };
            if (this.isDirty()) {
                this.closeLoadoutMenu();
                this.askUnsaved(() => void proceed());
            } else {
                await proceed();
            }
            return;
        }
        const draft = this.getDraftLoadout();
        if (!draft) return;
        if (this.isDirty() && !this.store.validate(draft.loadout, this.draftUnit).valid) {
            this.closeLoadoutMenu();
            this.askUnsaved(() => void this.handleDuplicateCurrent(), "hangar.duplicateDiscards");
            return;
        }
        try {
            const created = await this.store.duplicate(draft.loadout, this.draftUnit);
            this.target = { kind: "saved", id: created.id };
            this.closeLoadoutMenu();
            this.syncDraftFromTarget();
            this.syncLiveTank(created);
            this.setFeedback(t("hangar.duplicatedFeedback", { name: created.name }), "ok");
            this.refresh();
        } catch (err) {
            this.showError(err);
        }
    }

    private async handleDeleteLoadout(targetId: string): Promise<void> {
        if (this.deleting) return;
        if (targetId === this.options.zone?.()?.loadout) return;
        const deletingCurrent = this.target.kind === "saved" && this.target.id === targetId;
        this.deleting = true;
        try {
            await this.store.remove(targetId);
        } catch (err) {
            this.showError(err);
            return;
        } finally {
            this.deleting = false;
        }
        this.menuRowId = null;
        this.renamingId = null;
        if (deletingCurrent) {
            const nextSelected = this.store.getSelectedId();
            if (nextSelected && this.store.getRecordById(nextSelected)) {
                this.target = { kind: "saved", id: nextSelected };
            } else {
                this.target = { kind: "template", templateId: "template:tick" };
            }
            this.closeLoadoutMenu();
            this.syncDraftFromTarget();
        }
        this.setFeedback(t("hangar.deletedFeedback"), "ok");
        this.refresh();
    }

    private async handleRenameCommit(id: string, rawName: string): Promise<void> {
        const trimmed = rawName.trim();
        this.renamingId = null;
        this.menuRowId = null;
        if (!trimmed || [...trimmed].length > LOADOUT_NAME_MAX_LENGTH) {
            this.renderLoadoutMenu();
            return;
        }
        const isCurrent = this.target.kind === "saved" && this.target.id === id;
        if (isCurrent) {
            const wasDirtyBeforeName = this.isDirty();
            this.draftName = trimmed;
            const draft = this.getDraftLoadout();
            const valid = draft ? this.store.validate(draft.loadout, this.draftUnit).valid : false;
            if (!wasDirtyBeforeName && valid) {
                await this.handleSaveDraft();
            } else {
                this.refresh();
            }
        } else {
            const res = await this.store.saveLoadout(id, { name: trimmed }).catch((err) => {
                this.showError(err);
                return null;
            });
            if (res && !res.ok) this.setFeedback(formatLoadoutError(res.error), "bad");
            this.refresh();
        }
    }

    private async handleConvertToOwned(): Promise<void> {
        const source = this.getDraftLoadout()?.loadout;
        if (!source || !account || this.store.owned) return;
        this.convertBtn.disabled = true;
        try {
            const unit = account.cores
                .filter((u) => u.core === source.core)
                .sort((a, b) => b.level - a.level)[0];
            const result = await this.store.saveOwned(source, unit?.id ?? null);
            this.closeLoadoutMenu();
            this.setFeedback(
                [t("hangar.converted"), ...result.errors.map(formatValidationError)].join(" · "),
                result.errors.length ? "warn" : "ok"
            );
        } catch (err) {
            this.showError(err);
        } finally {
            this.convertBtn.disabled = false;
        }
    }

    private closeCodePanels(): void {
        this.exportPanel.hidden = true;
        this.exportCodeInput.value = "";
        this.importPanel.hidden = true;
        this.importInput.value = "";
        this.setImportError("");
    }

    private setImportError(msg: string): void {
        setText(this.importErrorEl, msg || "\u00a0");
        toggleClass(this.importErrorEl, "is-empty", !msg);
    }

    private requestOpenImport(): void {
        if (this.store.owned && (this.target.kind !== "saved" || !account?.cores.length)) return;
        this.closeLoadoutMenu();
        this.closeErrorPopover();
        this.closeRecoilTip();
        this.closeModelTip();
        this.hideTooltip();
        this.exportPanel.hidden = true;
        this.exportCodeInput.value = "";
        this.importPanel.hidden = false;
        this.importInput.value = "";
        this.setImportError("");
        this.importInput.focus();
    }

    private copyViaExecCommand(code: string): boolean {
        if (typeof document === "undefined" || typeof document.execCommand !== "function") return false;
        const ta = document.createElement("textarea");
        ta.value = code;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "0";
        ta.style.left = "-9999px";
        ta.style.opacity = "0";
        document.body.append(ta);
        const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        try {
            ta.focus();
            ta.select();
            ta.setSelectionRange(0, code.length);
            return Boolean(document.execCommand("copy"));
        } catch {
            return false;
        } finally {
            ta.remove();
            if (prevFocus && prevFocus.isConnected) prevFocus.focus();
        }
    }

    private async handleExportCurrent(): Promise<void> {
        if (this.store.owned && this.target.kind !== "saved") return;
        const loadout = this.getDraftLoadout()?.loadout;
        if (!loadout || loadout.weapons.length === 0) return;
        let code: string;
        try {
            code = encodeShareCode(loadout.weapons);
        } catch (err) {
            const reason =
                err instanceof CodecError
                    ? formatValidationError({ code: err.code, params: err.params })
                    : String(err);
            this.setFeedback(t("hangar.exportFailed", { reason }), "bad");
            return;
        }

        let copied = false;
        const hasClipboard =
            typeof navigator !== "undefined" &&
            navigator.clipboard &&
            typeof navigator.clipboard.writeText === "function";
        if (hasClipboard) {
            try {
                await navigator.clipboard.writeText(code);
                copied = true;
            } catch {
                copied = this.copyViaExecCommand(code);
            }
        } else {
            copied = this.copyViaExecCommand(code);
        }

        if (copied) {
            this.closeCodePanels();
            const hasEtched = loadout.weapons.some((w) => w.kind === "etched");
            this.setFeedback(
                t(hasEtched ? "hangar.exportCopiedNoEtched" : "hangar.exportCopied"),
                hasEtched ? "warn" : "ok"
            );
        } else {
            this.closeLoadoutMenu();
            this.closeErrorPopover();
            this.closeRecoilTip();
            this.closeModelTip();
            this.hideTooltip();
            this.importPanel.hidden = true;
            this.setImportError("");
            const hasEtched = loadout.weapons.some((w) => w.kind === "etched");
            setText(this.exportHintEl, t(hasEtched ? "hangar.exportHintNoEtched" : "hangar.exportManualHint"));
            this.exportCodeInput.value = code;
            this.exportPanel.hidden = false;
            this.exportCodeInput.focus();
            this.exportCodeInput.select();
        }
    }

    private formatShareImportFeedback(
        downgraded: number,
        missing: readonly MissingWeaponCount[],
        unknown: number
    ): { text: string; tone: "ok" | "warn" } {
        const parts: string[] = [];
        if (downgraded > 0) {
            parts.push(t("hangar.shareImportedLower", { count: downgraded }));
        }
        if (missing.length > 0) {
            const zh = getCatalogLocale() === "zh";
            const itemSep = t("hangar.shareImportedItemSep");
            const items = missing
                .map(({ kind, count }) => {
                    const def = WEAPON_BY_ID[kind];
                    const name = def ? localizeText(def.name) : kind;
                    if (count <= 1) return name;
                    return zh ? `${name}×${count}` : `${name} ×${count}`;
                })
                .join(itemSep);
            parts.push(t("hangar.shareImportedMissing", { items }));
        }
        if (unknown > 0) {
            parts.push(t("hangar.shareImportedUnknown", { count: unknown }));
        }
        if (parts.length === 0) {
            return { text: t("hangar.shareImportedAll"), tone: "ok" };
        }
        let text = parts.join(t("hangar.shareImportedSep"));
        if (getCatalogLocale() === "en" && text.length > 0) {
            text = text[0].toUpperCase() + text.slice(1);
        }
        return { text, tone: "warn" };
    }

    private syncRecommenderButtons(): void {
        const label = t(this.recLoading ? "app.loading" : "hangar.rBtn");
        const recStageTxt = this.recStageBtn.querySelector(".hg-rec-trigger-txt");
        if (recStageTxt) recStageTxt.textContent = label;
        const recMenuTxt = this.recMenuBtn.querySelector(".hg-rec-menu-txt");
        if (recMenuTxt) recMenuTxt.textContent = label;
        this.recStageBtn.disabled = this.recLoading;
        this.recMenuBtn.disabled = this.recLoading;
        if (this.recLoading) {
            this.recStageBtn.setAttribute("aria-busy", "true");
            this.recMenuBtn.setAttribute("aria-busy", "true");
        } else {
            this.recStageBtn.removeAttribute("aria-busy");
            this.recMenuBtn.removeAttribute("aria-busy");
        }
    }

    private cancelPendingRecommender(): void {
        ++this.recOpenSeq;
        if (this.recLoading) {
            this.recLoading = false;
            this.syncRecommenderButtons();
        }
    }

    private openRecommender(): void {
        this.closeLoadoutMenu();
        this.closeErrorPopover();
        this.closeCodePanels();
        this.closeRecoilTip();
        this.closeModelTip();
        this.hideTooltip();
        if (this.recPanel) {
            this.cancelPendingRecommender();
            this.recPanel.open();
            return;
        }
        const immediate = getSandboxUiFactory();
        if (immediate?.createRecommenderPanel) {
            this.cancelPendingRecommender();
            this.recPanel = immediate.createRecommenderPanel(this.sprites, this.palette, this.recCallbacks);
            this.recPanel.open();
            return;
        }
        if (this.recLoading) return;
        const seq = ++this.recOpenSeq;
        this.recLoading = true;
        this.syncRecommenderButtons();
        this.setFeedback("", "");
        void (async () => {
            const ok =
                sandboxPackStatus() === "failed" ? await retrySandboxPack() : await ensureSandboxLoaded();
            if (seq !== this.recOpenSeq) return;
            this.recLoading = false;
            this.syncRecommenderButtons();
            if (!this.isOpenState) return;
            const factory = ok ? getSandboxUiFactory() : null;
            if (!factory?.createRecommenderPanel) {
                this.setFeedback(t("hangar.rLoadErr"), "bad");
                return;
            }
            if (!this.recPanel) {
                this.recPanel = factory.createRecommenderPanel(this.sprites, this.palette, this.recCallbacks);
            }
            this.recPanel.open();
        })();
    }

    private async handleApplyRecommendation(
        build: RecommendedBuild,
        source: RecommendSource,
        withTalents: boolean
    ): Promise<void> {
        try {
            if (this.store.owned) {
                if (!account || !account.cores.length) return;
                if (this.target.kind !== "saved") {
                    const first = this.store.getRecords()[0];
                    if (first) {
                        this.target = { kind: "saved", id: first.loadout.id };
                        this.syncDraftFromTarget();
                    } else {
                        const created = await this.store.createNew();
                        this.target = { kind: "saved", id: created.id };
                        this.syncDraftFromTarget();
                    }
                }
                const zone = this.options.zone?.();
                const canSwitchUnit = !(zone && !zone.atCheckpoint);
                const pickedUnit =
                    (canSwitchUnit && build.unitId ? account.cores.find((u) => u.id === build.unitId) : undefined) ??
                    (canSwitchUnit && build.core !== this.draftCore
                        ? account.cores
                              .filter((u) => u.core === build.core)
                              .sort((a, b) => b.level - a.level)[0]
                        : undefined);
                const unit = pickedUnit ?? account.cores.find((u) => u.id === this.draftUnit) ?? account.cores[0];
                if (unit && (this.draftUnit !== unit.id || this.draftCore !== unit.core)) {
                    this.adoptOwnedUnitDraft(unit);
                }
                if (withTalents && unit) {
                    const rec = this.target.kind === "saved" ? this.store.getRecordById(this.target.id) : null;
                    const sameSavedUnit = Boolean(rec && rec.loadout.unit === unit.id && rec.loadout.core === unit.core);
                    if (sameSavedUnit && zone?.loadout === rec!.loadout.id && !zone.atCheckpoint) {
                        this.setFeedback(t("tree.checkpointOnly"), "warn");
                    } else if (sameSavedUnit) {
                        await updateAccount("talents", {
                            unit: unit.id,
                            loadout: rec!.loadout.id,
                            action: "set",
                            value: JSON.stringify(build.talents),
                            inUse: zone?.loadout,
                        });
                        this.draftTalents = [...build.talents];
                        this.options.onUnitChange?.();
                        this.store.syncMode(true);
                    } else {
                        this.draftTalents = [...build.talents];
                    }
                }
                this.recPanel?.close();
                if (this.activeTab === "stats") this.activeTab = "weapons";
                if (source === "blueprint") {
                    const matched = matchOwnedWeapons(build.weapons, account.barrels, account.weaponInstances, account.etched);
                    this.editor.replaceAll(this.preserveMountedEtched(matched.weapons));
                    const fb = this.formatShareImportFeedback(
                        matched.downgradedCount,
                        matched.missing,
                        matched.unknownCount
                    );
                    this.setFeedback(fb.text, fb.tone);
                } else {
                    this.editor.replaceAll(this.preserveMountedEtched(build.weapons));
                    this.setFeedback(
                        t(withTalents ? "hangar.rOkT" : "hangar.rOkW"),
                        "ok"
                    );
                }
                this.refresh();
                return;
            }

            if (this.target.kind === "template") {
                const draft = this.getDraftLoadout();
                if (!draft) return;
                const created = await this.store.duplicate(draft.loadout, this.draftUnit);
                this.target = { kind: "saved", id: created.id };
                this.syncDraftFromTarget();
            }
            if (this.draftCore !== build.core && CORE_BY_ID[build.core]) {
                this.draftCore = build.core;
                if (!withTalents) {
                    this.draftTalents = this.draftTalents.filter((id) => !talentTreeNode(id)?.core);
                }
            }
            if (withTalents) {
                this.draftTalents = [...build.talents];
            }
            this.editor.replaceAll(this.preserveMountedEtched(build.weapons));
            this.recPanel?.close();
            if (this.activeTab === "stats") this.activeTab = "weapons";
            this.setFeedback(
                t(withTalents ? "hangar.rOkT" : "hangar.rOkW"),
                "ok"
            );
            this.refresh();
        } catch (err) {
            this.showError(err);
        }
    }

    /** Keep any currently mounted programmable barrels intact when applying a recommendation. */
    private preserveMountedEtched(recommended: readonly LoadoutWeapon[]): LoadoutWeapon[] {
        const existingEtched = this.editor.getWeapons().filter((w) => w.kind === "etched");
        if (!existingEtched.length) return [...recommended];
        const combined: LoadoutWeapon[] = existingEtched.map((w) => ({
            kind: "etched",
            rarity: 0,
            ...(w.mount !== undefined ? { mount: w.mount } : {}),
            ...(w.aim !== undefined ? { aim: w.aim } : {}),
            ...(w.instanceId ? { instanceId: w.instanceId } : {}),
            ...(w.etched ? { etched: cloneEtchedBarrel(w.etched) } : {}),
        }));
        let mountedCount = combined.length;
        for (const w of recommended) {
            if (w.kind === "etched") continue;
            const def = WEAPON_BY_ID[w.kind];
            if (!def) continue;
            if (def.mountType === "body") {
                combined.push({ ...w });
                continue;
            }
            const isFunc = isFunctionPiece(w.kind);
            if (!isFunc && mountedCount >= MAX_MOUNTED_WEAPONS) continue;
            const preferred = w.mount ?? 0;
            const slot = findNearestFreeMount(combined, w.kind, w.rarity, preferred, false);
            if (!slot.free) continue;
            const next: LoadoutWeapon = { ...w, mount: slot.mount };
            if (def.mountType === "barrel") {
                const delta = w.mount !== undefined && w.aim !== undefined ? w.aim - w.mount : 0;
                next.aim = ((slot.mount + delta) % 360 + 360) % 360;
            }
            combined.push(next);
            if (!isFunc) mountedCount++;
        }
        return combined;
    }

    private async applyImportedWeapons(weapons: readonly LoadoutWeapon[], unknownFromDecode: number): Promise<void> {
        if (this.store.owned) {
            if (this.target.kind !== "saved" || !account || !account.cores.length) return;
            const matched = matchOwnedWeapons(weapons, account.barrels, account.weaponInstances, account.etched);
            this.editor.replaceAll(matched.weapons);
            this.closeCodePanels();
            if (this.activeTab === "stats") this.activeTab = "weapons";
            const fb = this.formatShareImportFeedback(
                matched.downgradedCount,
                matched.missing,
                unknownFromDecode + matched.unknownCount
            );
            this.setFeedback(fb.text, fb.tone);
            this.refresh();
            return;
        }

        if (this.target.kind === "template") {
            const draft = this.getDraftLoadout();
            if (!draft) return;
            const created = await this.store.duplicate(draft.loadout, this.draftUnit);
            this.target = { kind: "saved", id: created.id };
            this.syncDraftFromTarget();
        }

        this.editor.replaceAll(weapons);
        this.closeCodePanels();
        if (this.activeTab === "stats") this.activeTab = "weapons";
        const fb = this.formatShareImportFeedback(0, [], unknownFromDecode);
        this.setFeedback(fb.text, fb.tone);
        this.refresh();
    }

    private pickTabForErrors(errors: readonly ValidationError[]): HangarTab {
        const hasWeaponSpecific = errors.some(
            (e) =>
                e.weaponIndex !== undefined ||
                e.code === "TOO_MANY_MOUNTED_WEAPONS" ||
                e.code === "TOO_MANY_FUNCTION_PIECES" ||
                e.code === "TOO_MANY_BODY_MODULES"
        );
        const hasFp = errors.some((e) => e.code === "FP_EXCEEDED");
        const hasStat = errors.some((e) => e.code === "INVALID_TALENT");
        if (hasFp && !hasWeaponSpecific) return "core";
        if (hasStat && !hasWeaponSpecific && !hasFp) return "stats";
        return "weapons";
    }

    private async handleSubmitImport(): Promise<void> {
        const raw = this.importInput.value.trim();
        if (!raw) {
            this.setImportError(t("hangar.importEmpty"));
            this.importInput.focus();
            return;
        }
        const code = extractShareCode(raw);

        if (code.startsWith(SHARE_CODE_PREFIX)) {
            let decoded: ReturnType<typeof decodeShareCode>;
            try {
                decoded = decodeShareCode(code);
            } catch (err) {
                const msg =
                    err instanceof CodecError
                        ? formatValidationError({ code: err.code, params: err.params })
                        : t("loadout.error.CORRUPT_EXPORT_DATA");
                this.setImportError(msg);
                this.importInput.focus();
                return;
            }
            try {
                await this.applyImportedWeapons(decoded.weapons, decoded.unknownCount);
            } catch (err) {
                if (err instanceof LoadoutLimitError) {
                    const msg = t("hangar.limitReached", { max: err.max });
                    this.setImportError(msg);
                    this.setFeedback(msg, "bad");
                } else {
                    this.showError(err);
                }
            }
            return;
        }

        let compact: CompactLoadout;
        try {
            compact = await decodeExportCode(code);
        } catch (err) {
            const msg =
                err instanceof CodecError
                    ? formatValidationError({ code: err.code, params: err.params })
                    : t("loadout.error.CORRUPT_EXPORT_DATA");
            this.setImportError(msg);
            this.importInput.focus();
            return;
        }

        if (this.store.owned) {
            await this.applyImportedWeapons(compact.weapons, 0);
            return;
        }

        const applyLegacySandbox = async () => {
            try {
                const res = await this.store.importLoadout(compact);
                this.closeCodePanels();
                this.target = { kind: "saved", id: res.loadout.id };
                if (res.needsAdjustment) this.activeTab = this.pickTabForErrors(res.errors);
                this.syncDraftFromTarget();
                this.syncLiveTank(res.loadout);
                this.setFeedback(
                    res.needsAdjustment
                        ? t("hangar.importNeedsAdjustment", { name: res.loadout.name })
                        : t("hangar.importSuccess", { name: res.loadout.name }),
                    res.needsAdjustment ? "bad" : "ok"
                );
                this.refresh();
            } catch (err) {
                if (err instanceof LoadoutLimitError) {
                    const msg = t("hangar.limitReached", { max: err.max });
                    this.setImportError(msg);
                    this.setFeedback(msg, "bad");
                } else {
                    this.showError(err);
                }
            }
        };

        if (this.isDirty()) {
            this.closeCodePanels();
            this.askUnsaved(() => void applyLegacySandbox());
        } else {
            await applyLegacySandbox();
        }
    }

    private async handleFooterAction(): Promise<void> {
        if (this.target.kind === "template") {
            await this.handleDuplicateCurrent();
            return;
        }
        const rec = this.store.getRecordById(this.target.id);
        if (!rec) return;
        const draft = this.getDraftLoadout();
        if (draft && !this.store.validate(draft.loadout, this.draftUnit).valid) {
            this.setFeedback(t("hangar.setActiveBlockedInvalid"), "bad");
            return;
        }
        const dirty = this.isDirty();
        if (dirty && !(await this.handleSaveDraft())) return;
        const zone = this.options.zone?.();
        if (zone) {
            const { loadout } = this.store.getRecordById(rec.loadout.id) ?? rec;
            if (dirty && loadout.id === zone.loadout) return;
            if (this.needsCheckpoint(loadout.unit)) this.setFeedback(t("hangar.checkpointOnly"), "warn");
            else this.goLive(loadout);
            return;
        }
        const res = await this.store.selectById(rec.loadout.id);
        if (!res.ok) {
            this.setFeedback(t("hangar.setActiveBlockedInvalid"), "bad");
            return;
        }
        if (this.options.isLive?.()) this.goLive(res.loadout);
        else this.setFeedback(t("hangar.selectedFeedback", { name: res.loadout.name }), "ok");
        this.refresh();
    }

    private handleUndo(): void {
        if (this.target.kind !== "saved") return;
        if (this.editor.undo()) {
            this.setFeedback("", "");
            this.refresh();
        }
    }

    private handleRedo(): void {
        if (this.target.kind !== "saved") return;
        if (this.editor.redo()) {
            this.setFeedback("", "");
            this.refresh();
        }
    }

    private resolveCasePair(kind: WeaponId, preferredId?: string): {
        readonly primary?: { readonly instanceId: string; readonly wear: number };
        readonly partner?: { readonly instanceId: string; readonly wear: number };
    } {
        if (!this.store.owned || !account) return {};
        const usedIds = new Set(this.editor.getWeapons().map((w) => w.instanceId).filter(Boolean) as string[]);
        const pool = (account.weaponInstances ?? [])
            .filter((inst) => inst.kind === kind && !usedIds.has(inst.id))
            .sort((a, b) => a.wear - b.wear);
        const primary = (preferredId ? pool.find((inst) => inst.id === preferredId) : undefined) ?? pool[0];
        if (!primary) return {};
        const partner = pool.find((inst) => inst.id !== primary.id);
        return {
            primary: { instanceId: primary.id, wear: primary.wear },
            ...(partner ? { partner: { instanceId: partner.id, wear: partner.wear } } : {}),
        };
    }

    private handleAddWeapon(kind: WeaponId, rarity: Rarity = this.addRarity, instanceId?: string): void {
        if (this.target.kind !== "saved") return;
        const sel = this.editor.getSelectedWeapon();
        const preferred = sel?.mount ?? 0;
        this.wanted = null;
        if (kind === "etched") {
            if (this.store.owned && account) {
                const usedIds = new Set(this.editor.getWeapons().map((w) => w.instanceId).filter(Boolean) as string[]);
                const owned = instanceId
                    ? account.etched?.find((b) => b.id === instanceId && !usedIds.has(b.id))
                    : account.etched?.find((b) => !usedIds.has(b.id));
                if (!owned) {
                    this.setFeedback(t("hangar.noRemainingBarrel"), "bad");
                    return;
                }
                const res = this.editor.addWeapon("etched", 0, preferred, {
                    instanceId: owned.id,
                    etched: { quality: owned.quality, stats: owned.stats, program: owned.program },
                });
                if (res.limitReached) {
                    this.setFeedback(t("hangar.mountedLimitFeedback", { max: MAX_MOUNTED_WEAPONS }), "bad");
                    return;
                }
                if (res.added) {
                    this.setFeedback("", "");
                    this.refresh();
                }
                return;
            }
            // Sandbox mode: never attach instanceId so codec transmits the complete `etched` payload
            const res = this.editor.addWeapon("etched", 0, preferred, { etched: defaultSandboxEtched() });
            if (res.limitReached) {
                this.setFeedback(t("hangar.mountedLimitFeedback", { max: MAX_MOUNTED_WEAPONS }), "bad");
                return;
            }
            if (res.added) {
                this.setFeedback("", "");
                this.refresh();
            }
            return;
        }
        if (WEAPON_BY_ID[kind]?.exclusive === "case" && this.store.owned && account) {
            const { primary, partner } = this.resolveCasePair(kind, instanceId);
            if (!primary) {
                this.setFeedback(t("hangar.noRemainingBarrel"), "bad");
                return;
            }
            const res = this.editor.addWeapon(kind, rarity, preferred, primary, partner);
            if (res.limitReached) {
                this.setFeedback(t("hangar.mountedLimitFeedback", { max: MAX_MOUNTED_WEAPONS }), "bad");
                return;
            }
            if (res.added) {
                this.editor.select(null);
                this.setFeedback("", "");
                this.refresh();
            }
            return;
        }
        // When owned and only 1 remaining, temporarily disable symmetry pairing if needed so we don't add 2 when only 1 left
        const prevSym = this.editor.isSymmetryEnabled();
        let tempDisabledSym = false;
        if (this.store.owned && account && prevSym) {
            const have = account.barrels.find((b) => b.kind === kind && b.rarity === rarity)?.count ?? 0;
            const used = this.editor.getWeapons().filter((w) => w.kind === kind && w.rarity === rarity).length;
            if (have - used < 2) {
                this.editor.setSymmetry(false);
                tempDisabledSym = true;
            }
        }
        const res = this.editor.addWeapon(kind, rarity, preferred);
        if (tempDisabledSym) this.editor.setSymmetry(prevSym);
        if (res.limitReached) {
            this.setFeedback(t("hangar.mountedLimitFeedback", { max: MAX_MOUNTED_WEAPONS }), "bad");
            return;
        }
        if (res.added) {
            // Keep library visible on quick click-to-add so players can fit multiple barrels smoothly
            this.editor.select(null);
            this.setFeedback("", "");
            this.refresh();
        }
    }

    private handleDuplicateSelectedWeapon(): void {
        if (this.target.kind !== "saved") return;
        const prevSym = this.editor.isSymmetryEnabled();
        let tempDisabledSym = false;
        if (this.store.owned && account) {
            const sel = this.editor.getSelectedWeapon();
            if (!sel) return;
            if (sel.kind === "etched") {
                this.setFeedback(t("hangar.noRemainingBarrel"), "bad");
                return;
            }
            if (WEAPON_BY_ID[sel.kind]?.exclusive === "case") {
                const usedIds = new Set(this.editor.getWeapons().map((w) => w.instanceId).filter(Boolean) as string[]);
                const free = (account.weaponInstances ?? [])
                    .filter((inst) => inst.kind === sel.kind && !usedIds.has(inst.id))
                    .sort((a, b) => a.wear - b.wear);
                if (!free.length) {
                    this.setFeedback(t("hangar.noRemainingBarrel"), "bad");
                    return;
                }
                const p1 = { instanceId: free[0].id, wear: free[0].wear };
                const p2 = free[1] ? { instanceId: free[1].id, wear: free[1].wear } : undefined;
                const res = this.editor.duplicateSelected(p1, p2);
                if (res.limitReached) {
                    this.setFeedback(t("hangar.mountedLimitFeedback", { max: MAX_MOUNTED_WEAPONS }), "bad");
                    return;
                }
                if (res.added) {
                    this.setFeedback("", "");
                    this.refresh();
                }
                return;
            }
            const have = account.barrels.find((b) => b.kind === sel.kind && b.rarity === sel.rarity)?.count ?? 0;
            const used = this.editor.getWeapons().filter((w) => w.kind === sel.kind && w.rarity === sel.rarity).length;
            const remaining = have - used;
            if (remaining <= 0) {
                this.setFeedback(t("hangar.noRemainingBarrel"), "bad");
                return;
            }
            if (prevSym && remaining < 2) {
                this.editor.setSymmetry(false);
                tempDisabledSym = true;
            }
        }
        const res = this.editor.duplicateSelected();
        if (tempDisabledSym) this.editor.setSymmetry(prevSym);
        if (res.limitReached) {
            this.setFeedback(t("hangar.mountedLimitFeedback", { max: MAX_MOUNTED_WEAPONS }), "bad");
            return;
        }
        if (res.added) {
            this.setFeedback("", "");
            this.refresh();
        }
    }

    private handleMoveSelectedLayer(direction: LayerDirection): void {
        if (this.target.kind !== "saved") return;
        const sel = this.editor.getSelectedIndex();
        if (sel === null) return;
        if (this.editor.moveLayer(sel, direction)) {
            this.setFeedback("", "");
            this.refresh();
        }
    }

    private handleDeleteSelectedWeapon(): void {
        if (this.target.kind !== "saved") return;
        const sel = this.editor.getSelectedIndex();
        if (sel === null) return;
        if (this.editor.removeWeapon(sel)) {
            this.editor.select(null);
            this.setFeedback("", "");
            this.refresh();
        }
    }

    private adoptOwnedUnitDraft(unit: CoreUnit): void {
        const prevCore = this.draftCore;
        this.draftUnit = unit.id;
        this.draftCore = unit.core;
        const kept =
            unit.core === prevCore
                ? [...this.draftTalents]
                : this.draftTalents.filter((id) => !talentTreeNode(id)?.core);
        if (kept.length > 0 && !checkTalentSet(kept, unit.core, unit.level, unit.storyPoints)) {
            this.draftTalents = kept;
        } else {
            this.draftTalents = [...unit.talents];
        }
        this.editor.setMaxAimDeviation(maxAimDeviationDeg(this.draftTalents));
    }

    private handleSelectCore(coreId: CoreId): void {
        if (this.target.kind !== "saved" || this.draftCore === coreId) return;
        if (!CORE_BY_ID[coreId]) return;
        const prevScroll = this.tabBody.scrollTop;
        this.draftCore = coreId;
        this.draftTalents = this.draftTalents.filter((id) => !talentTreeNode(id)?.core);
        this.setFeedback("", "");
        this.refresh();
        this.tabBody.scrollTop = prevScroll;
    }

    private setTrialTalents(next: string[] | null): void {
        if (this.target.kind !== "saved" || !next) return;
        this.draftTalents = next;
        this.setFeedback("", "");
        const { scrollTop } = this.tabBody;
        this.refresh();
        this.tabBody.scrollTop = scrollTop;
    }

    private getCoreIcon(coreId: CoreId, key: string = coreId, size = 38): TankCanvas {
        const cacheKey = `${key}:${size}`;
        let tc = this.coreIconCanvases.get(cacheKey);
        if (!tc) {
            tc = new TankCanvas(this.sprites);
            tc.el.className = size <= 34 ? "hg-core-tile-icon" : "hg-core-icon";
            this.coreIconCanvases.set(cacheKey, tc);
        }
        const coreIdx = CORES.findIndex((c) => c.id === coreId);
        tc.draw(
            { buildId: -5000 - Math.max(0, coreIdx), core: coreId, weapons: [] },
            this.palette,
            size,
            this.lastDpr,
            0.27 * (size / 38),
            0,
            0.5,
            true,
            size,
            ColorId.Tank
        );
        return tc;
    }

    private getMiniCanvas(key: string): TankCanvas {
        let tc = this.miniCanvases.get(key);
        if (!tc) {
            tc = new TankCanvas(this.sprites);
            tc.el.className = "hg-item-icon";
            this.miniCanvases.set(key, tc);
        }
        return tc;
    }

    private collectOverlapIndices(validation: ValidationResult): Set<number> {
        const set = new Set<number>();
        for (const err of validation.errors) {
            if (err.code === "WEAPON_OVERLAP") {
                if (err.weaponIndex !== undefined) set.add(err.weaponIndex);
                if (err.otherWeaponIndex !== undefined) set.add(err.otherWeaponIndex);
            }
        }
        return set;
    }

    private collectErrorWeaponIndices(validation: ValidationResult): Set<number> {
        const set = new Set<number>();
        for (const err of validation.errors) {
            if (err.weaponIndex !== undefined) set.add(err.weaponIndex);
            if (err.otherWeaponIndex !== undefined) set.add(err.otherWeaponIndex);
        }
        return set;
    }

    private scheduleLiveDragUI(): void {
        if (this.liveDragRaf || typeof requestAnimationFrame !== "function") {
            if (typeof requestAnimationFrame !== "function") this.syncLiveDragUI();
            return;
        }
        this.liveDragRaf = requestAnimationFrame(() => {
            this.liveDragRaf = 0;
            if (this.isOpenState) this.syncLiveDragUI();
        });
    }

    private syncLiveDragUI(): void {
        const draft = this.getDraftLoadout();
        if (!draft) return;
        const validation = this.store.validate(draft.loadout, this.draftUnit);
        this.renderCanvasStage(draft.loadout, draft.readonly, validation);
        this.updateTopAndStageControls(draft.loadout, validation);
        this.renderFooter(draft.loadout, draft.readonly, validation, draft.id);

        const sel = this.editor.getSelectedWeapon();
        if (sel) {
            if (this.mountInputRef && sel.mount !== undefined && document.activeElement !== this.mountInputRef) {
                this.mountInputRef.value = String(sel.mount);
            }
            if (this.aimInputRef && sel.aim !== undefined && document.activeElement !== this.aimInputRef) {
                this.aimInputRef.value = String(sel.aim);
            }
        }
    }

    public refresh(): void {
        if (this.liveDragRaf) {
            cancelAnimationFrame(this.liveDragRaf);
            this.liveDragRaf = 0;
        }
        this.stale = false;
        const libGrid = this.tabBody.querySelector(".hg-lib-grid");
        if (libGrid) {
            this.lastLibScroll = { top: libGrid.scrollTop, left: libGrid.scrollLeft };
        }
        if (this.store.owned && account?.etched) {
            this.editor.syncOwnedEtched(account.etched);
        }
        const draft = this.getDraftLoadout();
        if (!draft) return;
        this.editor.setMaxAimDeviation(maxAimDeviationDeg(draft.loadout.talents));
        const validation = this.store.validate(draft.loadout, this.draftUnit);

        this.updateTopAndStageControls(draft.loadout, validation);
        if (this.loadoutMenuOpen) this.renderLoadoutMenu();
        this.renderCanvasStage(draft.loadout, draft.readonly, validation);
        this.renderFunctionalStrip(draft.loadout, draft.readonly, validation);
        this.renderInspector(draft, validation);
        this.renderFooter(draft.loadout, draft.readonly, validation, draft.id);
    }

    private updateTopAndStageControls(loadout: CompactLoadout, validation: ValidationResult): void {
        const isSaved = this.target.kind === "saved";
        const dirty = this.isDirty();
        const valid = validation.valid;

        // Top bar loadout button preview & name (memoized build record so TankCanvas hits fast-path cache)
        const miniKey = buildAppearanceKey(loadout.core, loadout.weapons);
        if (!this.topMiniBuild || this.topMiniBuildKey !== miniKey) {
            this.topMiniBuildKey = miniKey;
            this.topMiniBuild = loadoutToPreviewBuild(loadout, -900);
        }
        this.topMiniCanvas.draw(
            this.topMiniBuild,
            this.palette,
            28,
            this.lastDpr,
            0.18,
            0,
            0.5,
            true,
            28,
            ColorId.Tank
        );
        setText(this.loadoutBtnName, loadout.name || t("hangar.defaultNewName"));

        // Show Save button ONLY when dirty (no "Saved" badge when clean)
        const showSaveBtn = isSaved && dirty;
        setShown(this.saveBtn, showSaveBtn);
        setShown(this.roTopBadge, !isSaved);
        setShown(this.copyEditTopBtn, !isSaved && !this.store.owned);

        this.saveBtn.disabled = !showSaveBtn || !valid;
        this.saveBtn.title = showSaveBtn && !valid ? t("hangar.saveBlockedInvalid") : "";
        this.saveBtn.className = `ab ${showSaveBtn && valid ? "ab-green is-dirty" : "ab-gray"} hg-save`;

        // Undo & Redo
        const canUndo = isSaved && this.editor.canUndo();
        const canRedo = isSaved && this.editor.canRedo();
        const hasHistory = canUndo || canRedo;
        setShown(this.undoBtn, isSaved);
        setShown(this.redoBtn, isSaved);
        toggleClass(this.undoBtn, "is-idle-empty", !hasHistory);
        toggleClass(this.redoBtn, "is-idle-empty", !hasHistory);
        this.undoBtn.disabled = !canUndo;
        this.redoBtn.disabled = !canRedo;

        // Symmetry icon button on stage
        setShown(this.symBtn, isSaved);
        const symOn = this.editor.isSymmetryEnabled();
        const symLabel = symOn ? t("hangar.symmetryOn") : t("hangar.symmetryOff");
        this.symBtn.setAttribute("aria-pressed", String(symOn));
        this.symBtn.setAttribute("aria-label", symLabel);
        this.symBtn.title = symLabel;
        this.symBtn.className = `ab ${symOn ? "ab-blue" : "ab-gray"} hg-icon-btn hg-sym-btn`;

        // Dropdown footer controls
        this.newBtn.disabled = this.store.owned && !account?.cores.length;
        this.exportBtn.disabled =
            loadout.weapons.length === 0 || (this.store.owned && this.target.kind !== "saved");
        this.importBtn.disabled = this.store.owned && (this.target.kind !== "saved" || !account?.cores.length);
        setShown(this.convertBtn, !this.store.owned && Boolean(account));
        setShown(this.tplSec, !this.store.owned);
    }

    private renderLoadoutMenu(): void {
        const records = this.store.getRecords();
        const activeId = this.getActiveId();
        const dpr = this.lastDpr;

        const validKeys = new Set<string>(this.store.templates.map((item) => item.templateId));
        for (const r of records) validKeys.add(`saved:${r.loadout.id}`);
        for (const key of this.miniCanvases.keys()) {
            if (!validKeys.has(key)) this.miniCanvases.delete(key);
        }

        if (records.length === 0) {
            this.myList.replaceChildren(el("div", "hg-empty ol-thin", {}, [t("hangar.emptyMyLoadouts")]));
        } else {
            const nodes = records.map((rec, idx) => {
                const { loadout, needsAdjustment } = rec;
                const core = CORE_BY_ID[loadout.core];
                const fp = loadoutFP(loadout.weapons);
                const cap = this.store.cap(loadout);
                const isViewed = this.target.kind === "saved" && this.target.id === loadout.id;
                const isActive = loadout.id === activeId;
                const unit = this.store.owned ? account?.cores.find((u) => u.id === loadout.unit) : undefined;
                const mini = this.getMiniCanvas(`saved:${loadout.id}`);
                mini.draw(
                    loadoutToPreviewBuild(loadout, -1000 - idx),
                    this.palette,
                    36,
                    dpr,
                    0.22,
                    0,
                    0.5,
                    true,
                    36,
                    ColorId.Tank
                );

                const badges: HTMLElement[] = [];
                if (isActive) badges.push(el("span", "hg-pill hg-pill-active ol-thin", {}, [t("hangar.alreadyActive")]));
                if (this.needsCheckpoint(loadout.unit)) {
                    badges.push(el("span", "hg-pill hg-pill-ro ol-thin", {}, [t("gear.checkpointOnly")]));
                }
                if (needsAdjustment) {
                    badges.push(el("span", "hg-pill hg-pill-warn ol-thin", {}, [t("hangar.badgeNeedsAdjustment")]));
                }

                const elemPips = createLoadoutElementPips(loadout.weapons);
                if (elemPips) badges.unshift(elemPips);

                const metaParts: string[] = [];
                if (unit) metaParts.push(t("hangar.levelShort", { level: unit.level }));
                metaParts.push(core ? localizeText(core.name) : loadout.core);
                metaParts.push(`${fp}/${cap}`);

                const mainBtn = el(
                    "button",
                    `hg-item${isViewed ? " is-selected" : ""}${isActive ? " is-active" : ""}`,
                    {
                        type: "button",
                        role: "option",
                        "aria-selected": String(isViewed),
                        "data-loadout-id": loadout.id,
                    },
                    [
                        mini.el,
                        el("span", "hg-item-text", {}, [
                            el("span", "hg-item-head", {}, [
                                el("span", "hg-item-name ol-thin", {}, [isViewed ? this.draftName : loadout.name]),
                                ...(badges.length ? [el("span", "hg-item-badges", {}, badges)] : []),
                            ]),
                            el("span", "hg-item-sub", {}, [
                                el("span", "hg-item-meta ol-thin", {}, [metaParts.join(" · ")]),
                                ...powerTag(this.store.power(loadout.weapons, loadout.unit)),
                            ]),
                        ]),
                    ]
                );
                noFocus(mainBtn);
                mainBtn.addEventListener("click", () => this.switchTarget({ kind: "saved", id: loadout.id }));

                const moreOpen = this.menuRowId === loadout.id;
                const moreBtn = withIcon(
                    el("button", `ab ${moreOpen ? "ab-blue" : "ab-gray"} hg-row-more`, {
                        type: "button",
                        "aria-expanded": String(moreOpen),
                        "aria-label": t("hangar.moreActions"),
                        title: t("hangar.moreActions"),
                    }),
                    SILHOUETTES.more
                );
                noFocus(moreBtn);
                moreBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    this.renamingId = null;
                    this.menuRowId = moreOpen ? null : loadout.id;
                    this.renderLoadoutMenu();
                });

                const rowChildren: HTMLElement[] = [el("div", "hg-item-line", {}, [mainBtn, moreBtn])];

                if (moreOpen) {
                    if (this.renamingId === loadout.id) {
                        const input = el("input", "hg-name-input hg-rename-input", {
                            type: "text",
                            maxlength: LOADOUT_NAME_MAX_LENGTH,
                            value: isViewed ? this.draftName : loadout.name,
                            placeholder: t("hangar.namePlaceholder"),
                            "aria-label": t("hangar.nameLabel"),
                            autocomplete: "off",
                            spellcheck: "false",
                        });
                        const okBtn = el("button", "ab ab-green hg-btn-sm hg-rename-ok", { type: "button" }, [
                            t("hangar.renameConfirm"),
                        ]);
                        noFocus(okBtn);
                        const cancelBtn = el("button", "ab ab-gray hg-btn-sm hg-rename-cancel", { type: "button" }, [
                            t("hangar.importCancel"),
                        ]);
                        noFocus(cancelBtn);
                        const submit = () => void this.handleRenameCommit(loadout.id, input.value);
                        okBtn.addEventListener("click", submit);
                        cancelBtn.addEventListener("click", () => {
                            this.renamingId = null;
                            this.renderLoadoutMenu();
                        });
                        input.addEventListener("keydown", (e) => {
                            if (e.code === "Enter" && !e.isComposing && e.keyCode !== 229) {
                                e.preventDefault();
                                submit();
                            } else if (e.code === "Escape") {
                                e.preventDefault();
                                e.stopPropagation();
                                this.renamingId = null;
                                this.renderLoadoutMenu();
                            }
                        });
                        rowChildren.push(el("div", "hg-rename-row", {}, [input, okBtn, cancelBtn]));
                        queueMicrotask(() => {
                            input.focus();
                            input.select();
                        });
                    } else {
                        const actions: HTMLElement[] = [];
                        const renBtn = el("button", "ab ab-gray hg-btn-sm hg-row-rename", { type: "button" }, [
                            t("hangar.rename"),
                        ]);
                        noFocus(renBtn);
                        renBtn.addEventListener("click", () => {
                            this.renamingId = loadout.id;
                            this.renderLoadoutMenu();
                        });
                        actions.push(renBtn);

                        const dupBtn = el("button", "ab ab-gray hg-btn-sm hg-dup", { type: "button" }, [
                            t("hangar.duplicate"),
                        ]);
                        noFocus(dupBtn);
                        dupBtn.addEventListener("click", () => void this.handleDuplicateCurrent(loadout.id));
                        actions.push(dupBtn);

                        if (loadout.id !== this.options.zone?.()?.loadout) {
                            const delBtn = el("button", "ab ab-red hg-btn-sm hg-del", { type: "button" }, [
                                t("hangar.delete"),
                            ]);
                            noFocus(delBtn);
                            delBtn.addEventListener("click", () => void this.handleDeleteLoadout(loadout.id));
                            actions.push(delBtn);
                        }

                        rowChildren.push(el("div", "hg-row-actions", {}, actions));
                    }
                }

                return el("div", "hg-item-wrap", {}, rowChildren);
            });
            this.myList.replaceChildren(...nodes);
        }

        // Sandbox templates
        if (!this.store.owned) {
            setText(this.tplTitle, t("hangar.recommendedLoadouts", { count: this.store.templates.length }));
            const tplNodes = this.store.templates.map((item, idx) => {
                const fp = loadoutFP(item.loadout.weapons);
                const isViewed = this.target.kind === "template" && this.target.templateId === item.templateId;
                const mini = this.getMiniCanvas(item.templateId);
                mini.draw(
                    loadoutToPreviewBuild(item.loadout, -2000 - idx),
                    this.palette,
                    36,
                    dpr,
                    0.22,
                    0,
                    0.5,
                    true,
                    36,
                    ColorId.Tank
                );
                const btn = el(
                    "button",
                    `hg-item hg-item-tpl${isViewed ? " is-selected" : ""}`,
                    {
                        type: "button",
                        role: "option",
                        "aria-selected": String(isViewed),
                        "data-template-id": item.templateId,
                    },
                    [
                        mini.el,
                        el("span", "hg-item-text", {}, [
                            el("span", "hg-item-head", {}, [
                                el("span", "hg-item-name ol-thin", {}, [item.loadout.name]),
                                el("span", "hg-pill hg-pill-ro ol-thin", {}, [t("hangar.badgeReadonly")]),
                            ]),
                            el("span", "hg-item-meta ol-thin", {}, [
                                `${localizeText(item.core.name)} · ${fp}/${firePoints(item.core, DEFAULT_TANK_LEVEL, item.loadout.talents, fp).fpCap}`,
                            ]),
                        ]),
                    ]
                );
                noFocus(btn);
                btn.addEventListener("click", () => this.switchTarget({ kind: "template", templateId: item.templateId }));
                return btn;
            });
            this.tplList.replaceChildren(...tplNodes);
        }
    }

    private renderCanvasStage(loadout: CompactLoadout, readonly: boolean, validation: ValidationResult): void {
        const overlapIndices = this.collectOverlapIndices(validation);
        const showHint = readonly || !this.hintSeen;
        const recoil = this.renderRecoil(loadout, true);
        const elemKey = `${getCatalogLocale()}|${loadout.weapons.map((w) => w.kind).join(",")}`;
        if (elemKey !== this.lastElementBarKey) {
            this.lastElementBarKey = elemKey;
            updateLoadoutElementBar(this.elementBarEl, loadout.weapons);
        }
        this.canvasEditor.render({
            coreId: loadout.core,
            weapons: loadout.weapons,
            recoil,
            maxAimDeviationDeg: maxAimDeviationDeg(loadout.talents),
            selectedIndex: this.editor.getSelectedIndex(),
            partnerIndex: readonly ? null : this.editor.getActivePartnerIndex(),
            overlapIndices,
            readonly,
            symmetry: this.editor.isSymmetryEnabled(),
            dpr: this.lastDpr,
        });

        // One-time drag hint for new players gives way to the recoil line only after the first drag
        if (readonly) {
            setText(this.hintLineEl, t("hangar.readonlyBanner"));
            setShown(this.hintLineEl, true);
        } else if (!this.hintSeen) {
            setText(this.hintLineEl, t(isTouch() ? "hangar.hintFirstDragTouch" : "hangar.hintFirstDrag"));
            setShown(this.hintLineEl, true);
        } else {
            setShown(this.hintLineEl, false);
        }
    }

    private closeRecoilTip(): void {
        if (!this.recoilTipOpen) return;
        this.recoilTipOpen = false;
        toggleClass(this.recoilSlot, "is-open", false);
        this.recoilBtn.setAttribute("aria-expanded", "false");
    }

    private renderRecoil({ core, weapons, talents }: CompactLoadout, showLine: boolean) {
        const { x, y, strength, hasBarrels } = loadoutRecoil(weapons, talents);
        const valid = hasBarrels && !!CORE_BY_ID[core];
        setShown(this.recoilSlot, valid && showLine);
        if (!valid) {
            this.closeRecoilTip();
            return null;
        }

        const draftUnitObj = account?.cores.find((u) => u.id === this.draftUnit);
        const level = draftUnitObj?.level ?? DEFAULT_TANK_LEVEL;
        const { maxSpeedPerSec: top } = computeTankStats(
            core,
            weapons,
            talents,
            level,
            combatMode,
            false,
            draftUnitObj?.temper ?? 0
        );
        const forward = Math.round(top + x);
        const driving = t("hangar.recoilDriving", {
            speed: forward < 0 ? t("hangar.recoilBackward", { speed: -forward }) : forward,
            without: Math.round(top),
        });
        setText(this.recoilTipEl, driving);
        this.recoilBtn.setAttribute("aria-label", driving);

        const angle = Math.atan2(y, x);
        const direction = RECOIL_DIRECTIONS[(Math.round(angle / (Math.PI / 4)) + 8) % 8];
        const balanced = strength < 15;
        setText(
            this.recoilBtn,
            balanced
                ? t("hangar.recoilBalanced")
                : t("hangar.recoilDirection", { direction: t(direction), speed: Math.round(strength) })
        );
        const color = strength <= top / 2 ? "#fff" : strength <= top ? "#ffd34d" : "#f14e54";
        setStyle(this.recoilBtn, "color", color);
        if (!showLine) this.closeRecoilTip();
        return balanced ? null : { angle, strength, color };
    }

    private renderFunctionalStrip(loadout: CompactLoadout, readonly: boolean, validation: ValidationResult): void {
        const unit = this.store.owned ? account?.cores.find((u) => u.id === this.draftUnit) : undefined;
        const level = this.store.owned ? (unit?.level ?? 1) : DEFAULT_TANK_LEVEL;
        const baseCap = functionPlaces(level);
        const cap = functionPlaces(level, loadout.talents);
        const extraSlots = Math.max(0, cap - baseCap);
        const selIdx = this.editor.getSelectedIndex();
        const errorWeapons = this.collectErrorWeaponIndices(validation);

        const equipped: Array<{ weapon: LoadoutWeapon; index: number }> = [];
        loadout.weapons.forEach((weapon, index) => {
            if (isFunctionPiece(weapon.kind)) equipped.push({ weapon, index });
        });

        const slotCount = Math.max(FUNC_UNLOCK_LEVELS.length + extraSlots, equipped.length);
        const cells: HTMLElement[] = [];

        for (let i = 0; i < slotCount; i++) {
            if (i < equipped.length) {
                const { weapon, index } = equipped[i];
                const isSel = index === selIdx;
                const hasErr = errorWeapons.has(index) || i >= cap;
                const cell = createBarrelCell({
                    kind: weapon.kind,
                    rarity: weapon.rarity,
                    count: 1,
                    named: false,
                    pressable: true,
                    extraClass: `hg-func-cell${isSel ? " is-selected" : ""}${hasErr ? " is-error" : ""}`,
                });
                cell.dataset.funcWeaponIndex = String(index);
                cell.setAttribute("aria-pressed", String(isSel));
                cell.title = formatBarrelName(weapon.kind, weapon.rarity);
                cell.addEventListener("click", () => {
                    this.hideTooltip();
                    this.editor.select(isSel ? null : index);
                    if (!isSel) this.activeTab = "weapons";
                    this.refresh();
                });
                cells.push(cell);
            } else if (i < cap) {
                const emptyBtn = withIcon(
                    el("button", "ct-cell hg-func-cell is-empty", {
                        type: "button",
                        "data-func-slot": "empty",
                        "aria-label": t("hangar.funcAddTitle"),
                        title: t("hangar.funcAddTitle"),
                        disabled: readonly,
                    }),
                    SILHOUETTES.plus
                );
                noFocus(emptyBtn);
                emptyBtn.addEventListener("click", () => {
                    if (readonly) return;
                    this.hideTooltip();
                    this.editor.select(null);
                    this.activeTab = "weapons";
                    this.setLibraryFilters("function");
                    this.refresh();
                });
                cells.push(emptyBtn);
            } else {
                const reqLevel = FUNC_UNLOCK_LEVELS[i - extraSlots] ?? 30;
                const lockEl = el(
                    "div",
                    "ct-cell hg-func-cell is-locked",
                    {
                        "data-func-slot": "locked",
                        title: t("hangar.funcLockedTitle", { level: reqLevel }),
                        "aria-label": t("hangar.funcLockedTitle", { level: reqLevel }),
                    },
                    [el("span", "hg-func-lock-ico"), el("span", "hg-func-lock-lv ol-thin", {}, [t("hangar.funcLocked", { level: reqLevel })])]
                );
                lockEl.firstElementChild!.innerHTML = SILHOUETTES.lock;
                cells.push(lockEl);
            }
        }

        this.funcSlotsEl.replaceChildren(...cells);
    }

    private renderInspector(
        draftArg?: { loadout: CompactLoadout; readonly: boolean; id?: string },
        validationArg?: ValidationResult
    ): void {
        const draft = draftArg ?? this.getDraftLoadout();
        if (!draft) return;
        const { loadout, readonly } = draft;
        const validation = validationArg ?? this.store.validate(loadout, this.draftUnit);

        this.mountInputRef = null;
        this.aimInputRef = null;

        const hasCoreError = validation.errors.some((e) => e.code === "UNKNOWN_CORE" || e.code === "MISSING_UNIT");
        const hasWeaponError = validation.errors.some(
            (e) =>
                e.weaponIndex !== undefined ||
                e.code === "FP_EXCEEDED" ||
                e.code === "TOO_MANY_MOUNTED_WEAPONS" ||
                e.code === "TOO_MANY_BODY_MODULES" ||
                e.code === "TOO_MANY_FUNCTION_PIECES" ||
                e.code === "TOO_MANY_OF_KIND" ||
                e.code === "MISSING_BARREL"
        );
        const hasStatError = validation.errors.some((e) => e.code === "INVALID_TALENT");

        const activeOwnedUnit = this.store.owned
            ? account?.cores.find((u) => u.id === this.draftUnit)
            : undefined;
        const temperHasDot = Boolean(this.store.owned && !this.previewLockedCore && hasPendingTemperUnlock(activeOwnedUnit));

        this.shell.dataset.tab = this.activeTab;
        this.bodyEl.dataset.view = this.activeTab;
        for (const [tabId, btn] of this.tabButtons) {
            const active = tabId === this.activeTab;
            btn.setAttribute("aria-selected", String(active));
            toggleClass(btn, "is-active", active);
            toggleClass(btn, "has-dot", tabId === "temper" && temperHasDot);
            toggleClass(
                btn,
                "has-error",
                (tabId === "core" && hasCoreError) ||
                    (tabId === "weapons" && hasWeaponError) ||
                    (tabId === "stats" && hasStatError)
            );
        }

        if (this.activeTab === "core") {
            this.lastRenderedSelIdx = null;
            this.renderCoreTab(loadout, readonly, validation);
            return;
        }
        if (this.activeTab === "stats") {
            this.lastRenderedSelIdx = null;
            this.renderStatsTab(loadout, readonly);
            return;
        }
        if (this.activeTab === "temper") {
            this.lastRenderedSelIdx = null;
            this.renderTemperTab(loadout);
            return;
        }
        this.renderWeaponsTab(loadout, readonly, validation);
    }

    private renderWeaponsTab(loadout: CompactLoadout, readonly: boolean, validation: ValidationResult): void {
        const selIdx = this.editor.getSelectedIndex();
        const selWeapon = selIdx !== null ? loadout.weapons[selIdx] : null;
        const selectionChanged = selIdx !== this.lastRenderedSelIdx;
        this.lastRenderedSelIdx = selWeapon && selIdx !== null ? selIdx : null;
        if (selWeapon && selIdx !== null) {
            this.tabBody.replaceChildren(
                this.buildSelectedWeaponCard(selWeapon, selIdx, loadout, readonly, validation)
            );
            if (selectionChanged) {
                this.tabBody.scrollTop = 0;
                queueMicrotask(() => {
                    this.tabBody.scrollTop = 0;
                });
            }
            return;
        }
        const libEl = this.syncWeaponLibrary(loadout, readonly, validation);
        const mountedNew = this.tabBody.firstElementChild !== libEl || this.tabBody.childElementCount !== 1;
        if (mountedNew) {
            this.tabBody.replaceChildren(libEl);
            const grid = this.libViewCache?.grid;
            if (grid) {
                const { top, left } = this.lastLibScroll;
                queueMicrotask(() => {
                    grid.scrollTop = top;
                    grid.scrollLeft = left;
                });
            }
        }
        if (selectionChanged) {
            this.tabBody.scrollTop = 0;
        }
    }

    private setLibraryFilters(type: WeaponFilter, element: ElementFilterValue = "all"): void {
        this.weaponFilter = type;
        this.elementFilter = element;
        this.lastLibScroll = { top: 0, left: 0 };
        this.libViewCache?.grid.scrollTo(0, 0);
    }

    private ensureLibViewCache(locale: string) {
        if (this.libViewCache && this.libViewCache.locale === locale) {
            return this.libViewCache;
        }
        const wrap = el("div", "hg-lib-view");
        const filterDefs: readonly [WeaponFilter, MessageKey, string][] = [
            ["all", "hangar.filterAll", SILHOUETTES.filterAll],
            ["gun", "hangar.filterGun", SILHOUETTES.filterGun],
            ["auto", "hangar.filterAuto", SILHOUETTES.filterAuto],
            ["function", "hangar.filterFunc", SILHOUETTES.filterFunc],
            ["etched", "hangar.filterEtched", SILHOUETTES.etch],
        ];
        const filterBtns = new Map<WeaponFilter, HTMLButtonElement>();
        const filterBar = el(
            "div",
            "hg-filter-bar",
            { role: "group", "aria-label": t("hangar.tabWeapons") },
            filterDefs.map(([id, labelKey, ico]) => {
                const btn = withIcon(
                    el(
                        "button",
                        "ab ab-gray hg-filter-btn",
                        {
                            type: "button",
                            "data-weapon-filter": id,
                            "aria-pressed": "false",
                        },
                        [el("span", "", {}, [t(labelKey)])]
                    ),
                    ico
                );
                noFocus(btn);
                btn.addEventListener("click", () => {
                    if (this.weaponFilter === id) return;
                    this.setLibraryFilters(id, this.elementFilter);
                    this.renderInspector();
                });
                filterBtns.set(id, btn);
                return btn;
            })
        );

        const elements = createElementFilterBar(this.elementFilter, (next) => {
            if (next === this.elementFilter) return;
            this.setLibraryFilters(this.weaponFilter, next);
            this.renderInspector();
        });

        const rarityBtns = new Map<Rarity, HTMLButtonElement>();
        const rarityRow = el(
            "div",
            "hg-rarity-bar",
            { role: "group", "aria-label": t("hangar.addRarityLabel"), hidden: true },
            ALL_RARITIES.map((rarity) => {
                const color = RARITIES[rarity].color;
                const label = rarityName(rarity);
                const btn = el("button", "hg-rarity-swatch", {
                    type: "button",
                    style: `--rc:${color};--rd:${shade(color)}`,
                    "data-add-rarity": String(rarity),
                    "aria-pressed": "false",
                    "aria-label": label,
                    title: label,
                });
                noFocus(btn);
                btn.addEventListener("click", () => {
                    if (this.addRarity === rarity) return;
                    this.addRarity = rarity;
                    this.renderInspector();
                });
                rarityBtns.set(rarity, btn);
                return btn;
            })
        );

        const grid = el("div", "hg-lib-grid");
        const emptyEl = el("div", "hg-empty ol-thin");

        this.attachCellTooltipListeners(grid, (cell) =>
            this.libValidation ? this.buildLibCellTooltip(cell, this.libValidation) : null
        );
        grid.addEventListener("pointerdown", (e) => this.onLibPointerDown(e, this.libReadonly));
        grid.addEventListener("click", (e) => {
            if (this.suppressNextLibClick) {
                this.suppressNextLibClick = false;
                return;
            }
            if (this.libReadonly) return;
            const cell = e.target instanceof Element ? e.target.closest<HTMLElement>(".hg-lib-cell") : null;
            if (!cell) return;
            const kind = cell.dataset.weaponKind as WeaponId | undefined;
            const rarity = Number(cell.dataset.weaponRarityLib) as Rarity;
            const instanceId = cell.dataset.instanceId || undefined;
            if (!kind) return;
            this.hideTooltip();
            this.handleAddWeapon(kind, rarity, instanceId);
        });

        wrap.append(filterBar, elements.root, rarityRow, grid);
        this.libViewCache = {
            locale,
            wrap,
            filterBtns,
            elements,
            rarityRow,
            rarityBtns,
            grid,
            emptyEl,
        };
        return this.libViewCache;
    }

    private getPooledLibCell(
        locale: string,
        kind: WeaponId,
        rarity: Rarity,
        inst?: WeaponInstance,
    ): { cell: HTMLButtonElement; fpBadge: HTMLElement } {
        const wearCode = inst ? wearVisualCode(inst.wear) : 0;
        const key = inst ? `${locale}:case:${kind}:${rarity}:w${wearCode}` : `${locale}:${kind}:${rarity}`;
        let entry = this.libCellPool.get(key);
        if (!entry) {
            const cell = createBarrelCell({
                kind,
                rarity,
                count: 1,
                named: true,
                pressable: true,
                extraClass: "hg-lib-cell",
                ...(inst ? { wear: inst.wear } : {}),
            }) as HTMLButtonElement;
            cell.dataset.weaponKind = kind;
            cell.dataset.weaponRarityLib = String(rarity);
            const fpBadge = el("span", "hg-cell-fp ol-thin", { "aria-hidden": "true", hidden: true });
            cell.append(fpBadge);
            entry = { cell, fpBadge };
            this.libCellPool.set(key, entry);
        }
        if (inst) entry.cell.dataset.instanceId = inst.id;
        else delete entry.cell.dataset.instanceId;
        return entry;
    }

    private syncWeaponLibrary(loadout: CompactLoadout, readonly: boolean, validation: ValidationResult): HTMLElement {
        this.libReadonly = readonly;
        this.libValidation = validation;
        const locale = getCatalogLocale();
        const cache = this.ensureLibViewCache(locale);

        for (const [id, btn] of cache.filterBtns) {
            const active = this.weaponFilter === id;
            btn.className = `ab ${active ? "ab-blue is-active" : "ab-gray"} hg-filter-btn`;
            btn.setAttribute("aria-pressed", String(active));
        }
        cache.elements.setSelected(this.elementFilter);

        const showRarityRow = !this.store.owned && !readonly;
        cache.rarityRow.hidden = !showRarityRow;
        if (showRarityRow) {
            for (const [rarity, btn] of cache.rarityBtns) {
                btn.setAttribute("aria-pressed", String(rarity === this.addRarity));
            }
        }

        interface LibEntry {
            readonly kind: WeaponId;
            readonly rarity: Rarity;
            readonly have: number;
            readonly remaining: number;
            readonly fp: number;
            readonly inst?: WeaponInstance;
            readonly etchedOwned?: OwnedEtchedBarrel;
            readonly mountedEtched?: boolean;
        }
        const entries: LibEntry[] = [];
        const matches = (def: WeaponDef) =>
            matchesWeaponFilter(def, this.weaponFilter) && matchesElementFilter(def.id, this.elementFilter);
        const equippedCounts = new Map<string, number>();
        const equippedInstIds = new Set<string>();
        for (const w of loadout.weapons) {
            if (w.instanceId) equippedInstIds.add(w.instanceId);
            const k = `${w.kind}:${w.rarity}`;
            equippedCounts.set(k, (equippedCounts.get(k) ?? 0) + 1);
        }

        const includeEtched =
            this.weaponFilter === "etched" || (this.weaponFilter === "all" && this.elementFilter === "all");

        if (this.store.owned && account) {
            const etchedEntries: LibEntry[] = [];
            if (includeEtched) {
                for (const barrel of sortEtchedBarrels(account.etched ?? [], "qualityDesc")) {
                    const isMounted = equippedInstIds.has(barrel.id);
                    if (isMounted && this.weaponFilter !== "etched") continue;
                    etchedEntries.push({
                        kind: "etched",
                        rarity: 0,
                        have: 1,
                        remaining: isMounted ? 0 : 1,
                        fp: programFP(barrel.program),
                        etchedOwned: barrel,
                        mountedEtched: isMounted,
                    });
                }
            }
            // Stack Weapon Case limited barrels cleanly by kind, always prioritizing lowest wear first!
            const caseGroups = new Map<WeaponId, { total: number; free: WeaponInstance[] }>();
            for (const inst of account.weaponInstances ?? []) {
                const def = WEAPON_BY_ID[inst.kind];
                if (!def || !matches(def)) continue;
                let grp = caseGroups.get(inst.kind);
                if (!grp) {
                    grp = { total: 0, free: [] };
                    caseGroups.set(inst.kind, grp);
                }
                grp.total++;
                if (!equippedInstIds.has(inst.id)) grp.free.push(inst);
            }
            const instEntries: LibEntry[] = [];
            for (const [kind, grp] of caseGroups) {
                if (!grp.free.length) continue;
                grp.free.sort((a, b) => a.wear - b.wear);
                const best = grp.free[0];
                instEntries.push({
                    kind,
                    rarity: best.rarity,
                    have: grp.total,
                    remaining: grp.free.length,
                    fp: weaponRarityFP(kind, best.rarity),
                    inst: best,
                });
            }
            instEntries.sort((a, b) => (a.inst!.wear - b.inst!.wear) || (WEAPON_ORDER.get(a.kind) ?? 0) - (WEAPON_ORDER.get(b.kind) ?? 0));

            const bestByKind = new Map<WeaponId, LibEntry>();
            for (const b of account.barrels) {
                if (b.count <= 0) continue;
                const def = WEAPON_BY_ID[b.kind];
                if (!def || !matches(def)) continue;
                const used = equippedCounts.get(`${b.kind}:${b.rarity}`) ?? 0;
                const remaining = b.count - used;
                if (remaining <= 0) continue;
                const prev = bestByKind.get(b.kind);
                if (!prev || b.rarity > prev.rarity) {
                    bestByKind.set(b.kind, {
                        kind: b.kind,
                        rarity: b.rarity,
                        have: b.count,
                        remaining,
                        fp: weaponRarityFP(b.kind, b.rarity),
                    });
                }
            }
            const regularEntries = [...bestByKind.values()].sort(
                (a, b) =>
                    (this.libKindOrder.get(a.kind) ?? 9999) - (this.libKindOrder.get(b.kind) ?? 9999) ||
                    b.rarity - a.rarity ||
                    (WEAPON_ORDER.get(a.kind) ?? 0) - (WEAPON_ORDER.get(b.kind) ?? 0)
            );
            entries.push(...etchedEntries, ...instEntries, ...regularEntries);
        } else {
            if (includeEtched) {
                entries.push({
                    kind: "etched",
                    rarity: 0,
                    have: Infinity,
                    remaining: Infinity,
                    fp: 0,
                });
            }
            for (const def of WEAPONS) {
                if (!matches(def)) continue;
                entries.push({
                    kind: def.id,
                    rarity: this.addRarity,
                    have: Infinity,
                    remaining: Infinity,
                    fp: weaponRarityFP(def.id, this.addRarity),
                });
            }
        }

        const { grid, emptyEl } = cache;
        toggleClass(grid, "is-few", entries.length > 0 && entries.length <= 5);
        toggleClass(grid, "is-empty", entries.length === 0);

        if (entries.length === 0) {
            if (this.weaponFilter === "etched" && this.store.owned) {
                const goBtn = this.options.onOpenEtch
                    ? el("button", "ab ab-gray hg-btn-sm hg-empty-cta", { type: "button" }, [t("etch.goEtch")])
                    : null;
                if (goBtn) {
                    noFocus(goBtn);
                    goBtn.addEventListener("click", () => this.options.onOpenEtch?.());
                }
                emptyEl.replaceChildren(el("div", "", {}, [t("hangar.etchedEmpty")]), ...(goBtn ? [goBtn] : []));
            } else {
                setText(
                    emptyEl,
                    t(this.weaponFilter === "all" && this.elementFilter === "all" ? "hangar.libEmpty" : "hangar.libEmptyFilter")
                );
            }
            if (grid.firstElementChild !== emptyEl || grid.childElementCount !== 1) {
                grid.replaceChildren(emptyEl);
            }
            return cache.wrap;
        }

        const nextCells: HTMLButtonElement[] = [];
        const activeKeys = new Set<string>();
        for (const item of entries) {
            if (item.kind === "etched") {
                const poolKey = item.etchedOwned
                    ? `${locale}:etched:${item.etchedOwned.id}:${etchedLookCode(item.etchedOwned)}`
                    : `${locale}:etched:sandbox`;
                activeKeys.add(poolKey);
                let pooled = this.libCellPool.get(poolKey);
                if (!pooled) {
                    const cell = createBarrelCell({
                        kind: "etched",
                        rarity: 0,
                        count: 1,
                        named: true,
                        pressable: true,
                        quality: item.etchedOwned?.quality ?? 3,
                        etched: item.etchedOwned,
                        extraClass: "hg-lib-cell hg-etched-cell",
                    }) as HTMLButtonElement;
                    cell.dataset.weaponKind = "etched";
                    cell.dataset.weaponRarityLib = "0";
                    const fpBadge = el("span", "hg-cell-fp ol-thin", { "aria-hidden": "true" });
                    cell.append(fpBadge);
                    pooled = { cell, fpBadge };
                    this.libCellPool.set(poolKey, pooled);
                }
                const { cell, fpBadge } = pooled;
                if (item.etchedOwned) {
                    cell.dataset.instanceId = item.etchedOwned.id;
                    const used = programFP(item.etchedOwned.program);
                    if (used > 0) {
                        setText(fpBadge, String(used));
                        fpBadge.hidden = false;
                    } else {
                        fpBadge.hidden = true;
                    }
                    setEtchedCellLabel(cell, item.etchedOwned.quality);
                } else {
                    delete cell.dataset.instanceId;
                    fpBadge.hidden = true;
                    updateCellLabelText(cell, () => weaponCellName("etched"));
                }
                const overFp = !item.mountedEtched && item.fp > 0 && validation.totalFp + item.fp > validation.fpLimit;
                toggleClass(cell, "is-over-fp", overFp || Boolean(item.mountedEtched));
                toggleClass(cell, "is-mounted-etched", Boolean(item.mountedEtched));
                toggleClass(cell, "is-wanted", this.wanted === "etched" && (!this.wantedEtchedId || this.wantedEtchedId === item.etchedOwned?.id));
                cell.disabled = readonly || Boolean(item.mountedEtched);
                nextCells.push(cell);
                continue;
            }
            const poolKey = item.inst
                ? `${locale}:case:${item.kind}:${item.rarity}:w${wearVisualCode(item.inst.wear)}`
                : `${locale}:${item.kind}:${item.rarity}`;
            activeKeys.add(poolKey);
            const { cell, fpBadge } = this.getPooledLibCell(locale, item.kind, item.rarity, item.inst);
            const count = Number.isFinite(item.remaining) ? item.remaining : 1;
            setCellCount(cell, count);
            const overFp = item.fp > 0 && validation.totalFp + item.fp > validation.fpLimit;
            const isWanted = item.kind === this.wanted;
            toggleClass(cell, "is-over-fp", overFp);
            toggleClass(cell, "is-wanted", isWanted);
            if (Number.isFinite(item.remaining)) {
                cell.dataset.remaining = String(item.remaining);
                cell.dataset.have = String(item.have);
            } else {
                delete cell.dataset.remaining;
                delete cell.dataset.have;
            }
            if (item.fp > 0) {
                const fpText = String(item.fp);
                if (fpBadge.textContent !== fpText) fpBadge.textContent = fpText;
                fpBadge.hidden = false;
            } else {
                fpBadge.hidden = true;
            }
            cell.disabled = readonly;
            nextCells.push(cell);
        }

        let sameChildren = grid.childElementCount === nextCells.length;
        if (sameChildren) {
            const cur = grid.children;
            for (let i = 0; i < nextCells.length; i++) {
                if (cur[i] !== nextCells[i]) {
                    sameChildren = false;
                    break;
                }
            }
        }
        if (!sameChildren) {
            const { top, left } = this.lastLibScroll;
            grid.replaceChildren(...nextCells);
            grid.scrollTop = top;
            grid.scrollLeft = left;
        }
        if (this.libCellPool.size > 180) {
            for (const [k, entry] of this.libCellPool) {
                if (activeKeys.has(k)) continue;
                releaseCellLabels(entry.cell);
                const cvs = entry.cell.querySelector("canvas");
                if (cvs instanceof HTMLCanvasElement) releaseCanvasBacking(cvs);
                this.libCellPool.delete(k);
                if (this.libCellPool.size <= 120) break;
            }
        }

        return cache.wrap;
    }

    private buildLibCellTooltip(cell: HTMLElement, validation: ValidationResult): HTMLElement[] | null {
        const kind = cell.dataset.weaponKind as WeaponId | undefined;
        if (!kind) return null;
        if (kind === "etched") {
            const reloadMul = reloadMultiplierForTalents(this.draftTalents);
            const instanceId = cell.dataset.instanceId;
            if (instanceId && account?.etched) {
                const owned = account.etched.find((b) => b.id === instanceId);
                if (!owned) return null;
                const mounted = this.editor.getWeapons().some((w) => w.kind === "etched" && w.instanceId === instanceId);
                const nodes = etchedBarrelTip(owned, reloadMul, { mounted });
                const fp = programFP(owned.program);
                if (!mounted && fp > 0 && validation.totalFp + fp > validation.fpLimit) {
                    nodes.push(el("div", "pn-tip-none is-bad ol-thin", {}, [t("hangar.overFpNote")]));
                }
                return nodes;
            }
            return etchedBarrelTip(defaultSandboxEtched(), reloadMul);
        }
        const rarity = Number(cell.dataset.weaponRarityLib) as Rarity;
        const instanceId = cell.dataset.instanceId;
        const inst = instanceId ? account?.weaponInstances?.find((x) => x.id === instanceId) : undefined;
        const nodes = barrelTip(kind, rarity, inst);
        const haveStr = cell.dataset.have;
        const remStr = cell.dataset.remaining;
        if (haveStr !== undefined && remStr !== undefined) {
            tipStats(nodes).append(tipStat(t("hangar.ownedRemaining", { have: haveStr, left: remStr }), "", "#8fd8ff"));
        }
        const fp = weaponRarityFP(kind, rarity);
        if (fp > 0 && validation.totalFp + fp > validation.fpLimit) {
            nodes.push(el("div", "pn-tip-none is-bad ol-thin", {}, [t("hangar.overFpNote")]));
        }
        return nodes;
    }

    private attachCellTooltipListeners(
        container: HTMLElement,
        buildContent: (cell: HTMLElement) => HTMLElement[] | null
    ): void {
        const findCell = (target: EventTarget | null) =>
            target instanceof Element ? target.closest<HTMLElement>(".hg-lib-cell, .hg-func-cell[data-func-weapon-index]") : null;
        const showFor = (target: EventTarget | null) => {
            if (this.tipPinned || this.cellDrag?.active) return;
            const cell = findCell(target);
            if (!cell) {
                this.hideTooltip();
                return;
            }
            if (this.tipAnchor === cell && !this.tipEl.hidden) {
                this.cancelHideTooltip();
                return;
            }
            const nodes = buildContent(cell);
            if (nodes) this.showTooltip(cell, nodes, false);
            else this.hideTooltip();
        };
        container.addEventListener("pointerover", (e) => {
            if (e.pointerType === "mouse" && !isTouch()) showFor(e.target);
        });
        container.addEventListener("pointerleave", () => {
            if (!this.tipPinned) this.hideTooltip();
        });
        container.addEventListener("contextmenu", (e) => {
            if (isTouch() || this.cellDrag?.active) return;
            const cell = findCell(e.target);
            if (!cell) return;
            e.preventDefault();
            if (this.tipPinned && this.tipAnchor === cell) {
                this.hideTooltip();
                return;
            }
            const nodes = buildContent(cell);
            if (nodes) this.showTooltip(cell, nodes, true);
        });
        container.addEventListener("focusin", (e) => {
            if (e.target instanceof Element && e.target.matches(":focus-visible")) showFor(e.target);
        });
        container.addEventListener("focusout", () => {
            if (!this.tipPinned) this.hideTooltip();
        });
    }

    private setTooltipPinned(pin: boolean): void {
        this.cancelHideTooltip();
        this.tipPinned = pin;
        toggleClass(this.tipEl, "is-pinned", pin);
        this.tipSidecar.setPinned(pin);
    }

    private cancelHideTooltip(): void {
        if (this.tipHideTimer) {
            window.clearTimeout(this.tipHideTimer);
            this.tipHideTimer = 0;
        }
    }

    private scheduleHideTooltip(delayMs = 160): void {
        this.cancelHideTooltip();
        this.tipHideTimer = window.setTimeout(() => {
            this.tipHideTimer = 0;
            if (this.tipPinned || this.tipSidecar.isHovered) return;
            this.hideTooltip();
        }, delayMs);
    }

    private showTooltip(anchor: HTMLElement, content: Node[], pin: boolean): void {
        this.cancelHideTooltip();
        this.tipAnchor = anchor;
        this.tipPinned = pin;
        this.tipEl.replaceChildren(...content);
        toggleClass(this.tipEl, "is-pinned", pin);
        const sheet = isTouch();
        toggleClass(this.tipEl, "is-sheet", sheet);
        setShown(this.tipEl, true);

        const host = this.shell.getBoundingClientRect();
        const cell = anchor.getBoundingClientRect();
        const gap = 8;
        if (sheet) {
            this.tipEl.style.width = `${Math.max(160, Math.round(host.width - 2 * gap))}px`;
            this.tipSidecar.sync(this.tipEl, { hostRect: host, sheet: true });
            this.tipEl.style.left = `${gap}px`;
            this.tipEl.style.top = `${Math.max(gap, Math.round(host.height - this.tipEl.offsetHeight - 58))}px`;
            return;
        }
        this.tipEl.style.width = "";
        const tw = this.tipEl.offsetWidth;
        const th = this.tipEl.offsetHeight;
        let x: number;
        let y: number;
        const inInspector = Boolean(anchor.closest(".hg-inspector"));
        if (inInspector) {
            const insp = this.inspectorEl.getBoundingClientRect();
            x = insp.left - gap - tw;
            if (x < host.left + gap) x = cell.left - gap - tw;
            if (x < host.left + gap) x = host.left + gap;
            y = Math.max(host.top + gap, Math.min(cell.top, host.bottom - gap - th));
        } else {
            // Functional piece cell below tank: show above it
            x = Math.max(host.left + gap, Math.min(cell.left, host.right - gap - tw));
            y = cell.top - gap - th;
            if (y < host.top + gap) y = cell.bottom + gap;
        }
        this.tipEl.style.left = `${Math.round(x - host.left)}px`;
        this.tipEl.style.top = `${Math.round(y - host.top)}px`;

        // Sync sidecar: when hovering the right-side weapon library, shift main tip left if both fit side-by-side
        // so the main tooltip stays on the left and keyword box sits cleanly on its right without covering the grid.
        this.tipSidecar.sync(this.tipEl, { hostRect: host, sheet: false, avoidRect: cell, nestedDir: inInspector ? "below" : "right" });
        if (inInspector && !this.tipSidecar.root.hidden) {
            const insp = this.inspectorEl.getBoundingClientRect();
            const sideW = this.tipSidecar.root.offsetWidth;
            const pairedLeft = insp.left - gap - sideW - gap - tw;
            if (pairedLeft >= host.left + gap) {
                this.tipEl.style.left = `${Math.round(pairedLeft - host.left)}px`;
                this.tipSidecar.sync(this.tipEl, {
                    hostRect: host,
                    sheet: false,
                    minLeft: host.left + gap,
                    maxRight: insp.left - gap,
                    avoidRect: cell,
                    nestedDir: "below",
                });
            }
        }
        this.tipSidecar.setPinned(pin);
    }

    private hideTooltip(): void {
        this.cancelHideTooltip();
        this.tipAnchor = null;
        this.tipPinned = false;
        setShown(this.tipEl, false);
        this.tipSidecar.hide();
    }

    private onLibPointerDown(e: PointerEvent, readonly: boolean): void {
        if (readonly || e.button !== 0) return;
        const cell = e.target instanceof Element ? e.target.closest<HTMLElement>(".hg-lib-cell") : null;
        if (!cell || (cell as HTMLButtonElement).disabled) return;
        const kind = cell.dataset.weaponKind as WeaponId | undefined;
        if (!kind) return;
        const rarity = Number(cell.dataset.weaponRarityLib) as Rarity;
        const instanceId = cell.dataset.instanceId || undefined;
        const inst = kind !== "etched" && instanceId ? account?.weaponInstances?.find((x) => x.id === instanceId) : undefined;
        const ownedEtched = kind === "etched" && instanceId ? account?.etched?.find((b) => b.id === instanceId) : undefined;
        const etchedPayload: EtchedBarrel | undefined =
            kind === "etched"
                ? ownedEtched
                    ? { quality: ownedEtched.quality, stats: ownedEtched.stats, program: ownedEtched.program }
                    : defaultSandboxEtched()
                : undefined;
        const have = cell.dataset.have !== undefined ? Number(cell.dataset.have) : (kind === "etched" && this.store.owned ? 1 : Infinity);
        const remaining = cell.dataset.remaining !== undefined ? Number(cell.dataset.remaining) : (kind === "etched" && this.store.owned ? 1 : Infinity);

        this.cancelCellDrag();
        const state: CellDragState = {
            pointerId: e.pointerId,
            pointerType: e.pointerType,
            kind,
            rarity,
            instanceId: kind === "etched" && !this.store.owned ? undefined : instanceId,
            wear: inst?.wear,
            etched: etchedPayload,
            have,
            remaining,
            startX: e.clientX,
            startY: e.clientY,
            cellEl: cell,
            active: false,
            tipOpened: false,
            longPressTimer: null,
            ghostEl: null,
            badgeEl: null,
            lastPreview: null,
            overFuncStrip: false,
        };
        if (e.pointerType === "touch") {
            state.longPressTimer = globalThis.setTimeout(() => {
                state.longPressTimer = null;
                if (this.cellDrag !== state || state.active) return;
                const draft = this.getDraftLoadout();
                if (!draft) return;
                const validation = this.store.validate(draft.loadout, this.draftUnit);
                const nodes = this.buildLibCellTooltip(cell, validation);
                if (nodes) {
                    state.tipOpened = true;
                    this.showTooltip(cell, nodes, true);
                }
            }, 360);
        }
        this.cellDrag = state;
        window.addEventListener("pointermove", this.onCellDragMove, { passive: false });
        window.addEventListener("pointerup", this.onCellDragUp);
        window.addEventListener("pointercancel", this.onCellDragCancel);
    }

    private startCellDragGhost(state: CellDragState, clientX: number, clientY: number): void {
        if (state.longPressTimer !== null) {
            clearTimeout(state.longPressTimer);
            state.longPressTimer = null;
        }
        state.active = true;
        this.hideTooltip();
        const cell = createBarrelCell({
            kind: state.kind,
            rarity: state.rarity,
            count: 1,
            named: false,
            etched: state.etched,
            extraClass: "hg-drag-ghost-cell",
        });
        const badge = el("div", "hg-drag-badge ol-thin", { hidden: true });
        const ghost = el("div", "hg-drag-ghost", {}, [cell, badge]);
        ghost.style.left = `${clientX}px`;
        ghost.style.top = `${clientY}px`;
        this.root.append(ghost);
        state.ghostEl = ghost;
        state.badgeEl = badge;
    }

    private readonly onCellDragMove = (e: PointerEvent): void => {
        const state = this.cellDrag;
        if (!state || e.pointerId !== state.pointerId) return;

        const dx = e.clientX - state.startX;
        const dy = e.clientY - state.startY;
        const dist = Math.hypot(dx, dy);

        if (!state.active) {
            if (state.pointerType === "touch") {
                if (state.tipOpened) {
                    if (dist > 10) this.startCellDragGhost(state, e.clientX, e.clientY);
                    else return;
                } else {
                    const isPortraitPhone = window.innerWidth <= 900 && window.innerHeight > window.innerWidth;
                    const isLandscapePhone = window.innerWidth <= 900 && window.innerHeight <= window.innerWidth;
                    if (isPortraitPhone) {
                        if (dy < -10 && Math.abs(dy) > Math.abs(dx) * 1.15) {
                            this.startCellDragGhost(state, e.clientX, e.clientY);
                        } else if (Math.abs(dx) > 10 && Math.abs(dx) >= Math.abs(dy)) {
                            this.cancelCellDrag();
                            return;
                        } else {
                            return;
                        }
                    } else if (isLandscapePhone) {
                        if (dx < -10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
                            this.startCellDragGhost(state, e.clientX, e.clientY);
                        } else if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
                            this.cancelCellDrag();
                            return;
                        } else {
                            return;
                        }
                    } else if (dist > 8) {
                        this.startCellDragGhost(state, e.clientX, e.clientY);
                    } else {
                        return;
                    }
                }
            } else {
                if (dist <= 6) return;
                this.startCellDragGhost(state, e.clientX, e.clientY);
            }
        }

        if (e.cancelable) e.preventDefault();
        if (state.ghostEl) {
            state.ghostEl.style.left = `${e.clientX}px`;
            state.ghostEl.style.top = `${e.clientY}px`;
        }

        this.updateCellDropTarget(state, e.clientX, e.clientY, e.shiftKey);
    };

    private updateCellDropTarget(state: CellDragState, clientX: number, clientY: number, fine: boolean): void {
        const def = WEAPON_BY_ID[state.kind];
        if (!def) return;
        const unit = this.store.owned ? account?.cores.find((u) => u.id === this.draftUnit) : undefined;
        const talents = this.draftTalents;
        const funcCap = functionPlaces(this.store.owned ? (unit?.level ?? 1) : DEFAULT_TANK_LEVEL, talents);
        const weapons = this.editor.getWeapons();

        const { wx, wy, inside } = this.canvasEditor.clientToWorldPoint(clientX, clientY);
        const funcRect = this.funcStrip.getBoundingClientRect();
        const overFunc =
            isFunctionPiece(state.kind) &&
            clientX >= funcRect.left &&
            clientX <= funcRect.right &&
            clientY >= funcRect.top &&
            clientY <= funcRect.bottom;

        state.overFuncStrip = overFunc;
        toggleClass(this.funcStrip, "is-drop-target", overFunc);

        if (inside && !overFunc) {
            const isBody = def.mountType === "body";
            const angle = (Math.atan2(wy, wx) * 180) / Math.PI;
            const replaceIdx = isBody ? null : this.canvasEditor.hitTestWeaponAtClient(clientX, clientY) ?? weaponAtAngle(weapons, angle);
            const mountDeg =
                replaceIdx !== null
                    ? (weapons[replaceIdx]?.mount ?? 0)
                    : snapAngle(angle, fine);

            let maxCopies = state.remaining;
            if (replaceIdx !== null && Number.isFinite(maxCopies)) {
                const targetW = weapons[replaceIdx];
                if (targetW && targetW.kind === state.kind && targetW.rarity === state.rarity) {
                    maxCopies += 1;
                }
            }

            const fit = checkRingPlacement(weapons, state.kind, state.rarity, mountDeg, {
                replaceIndex: replaceIdx,
                functionCap: funcCap,
                symmetry: state.kind === "etched" ? false : this.editor.isSymmetryEnabled(),
                maxCopies,
            });
            const preview: CanvasDropPreview = {
                kind: state.kind,
                etchCode: etchedLookCode(state.etched),
                rarity: state.rarity,
                mountDeg,
                pairMountDeg: fit.pairMountDeg,
                valid: fit.valid,
                replaceIndex: replaceIdx,
                isBody,
            };
            state.lastPreview = preview;
            this.canvasEditor.setDropPreview(preview);

            if (state.ghostEl && state.badgeEl) {
                toggleClass(state.ghostEl, "is-invalid", !fit.valid);
                if (!fit.valid) {
                    setText(state.badgeEl, t("hangar.dragCantFit"));
                    setShown(state.badgeEl, true);
                } else if (replaceIdx !== null) {
                    setText(state.badgeEl, t("hangar.dragReplaceHint"));
                    setShown(state.badgeEl, true);
                } else {
                    setShown(state.badgeEl, false);
                }
            }
            return;
        }

        state.lastPreview = null;
        this.canvasEditor.setDropPreview(null);
        if (state.ghostEl && state.badgeEl) {
            toggleClass(state.ghostEl, "is-invalid", false);
            setShown(state.badgeEl, false);
        }
    }

    private readonly onCellDragUp = (e: PointerEvent): void => {
        const state = this.cellDrag;
        if (!state || e.pointerId !== state.pointerId) return;
        const wasActive = state.active;
        const wasTip = state.tipOpened;
        const preview = state.lastPreview;
        const overFunc = state.overFuncStrip;
        const { kind, rarity, instanceId, etched } = state;

        this.cancelCellDrag();

        if (wasActive) {
            this.suppressNextLibClick = true;
            if (preview) {
                if (preview.valid) {
                    this.markHintSeen();
                    let changed = false;
                    const pairMeta: { primary?: WeaponAttachMeta; partner?: WeaponAttachMeta } =
                        kind === "etched"
                            ? {
                                primary: {
                                    ...(this.store.owned && instanceId ? { instanceId } : {}),
                                    ...(etched ? { etched } : {}),
                                },
                            }
                            : WEAPON_BY_ID[kind]?.exclusive === "case"
                              ? this.resolveCasePair(kind, instanceId)
                              : {};
                    if (preview.replaceIndex !== null) {
                        changed = this.editor.replaceWeapon(
                            preview.replaceIndex,
                            kind,
                            rarity,
                            kind !== "etched" && preview.pairMountDeg !== undefined,
                            pairMeta.primary,
                            pairMeta.partner,
                        );
                    } else if (preview.isBody) {
                        changed = this.editor.addWeapon(kind, rarity, 0).added;
                    } else {
                        changed = this.editor.addWeaponAt(
                            kind,
                            rarity,
                            preview.mountDeg,
                            kind !== "etched" && preview.pairMountDeg !== undefined,
                            pairMeta.primary,
                            pairMeta.partner,
                        ).added;
                    }
                    if (changed) {
                        if (kind !== "etched") this.editor.select(null);
                        this.setFeedback("", "");
                        this.refresh();
                    }
                } else {
                    this.setFeedback(t("hangar.dragCantFit"), "warn");
                }
            } else if (overFunc && isFunctionPiece(kind)) {
                this.markHintSeen();
                this.handleAddWeapon(kind, rarity);
            }
        } else if (wasTip) {
            this.suppressNextLibClick = true;
        }
    };

    private readonly onCellDragCancel = (): void => {
        this.cancelCellDrag();
    };

    private cancelCellDrag(): void {
        const state = this.cellDrag;
        if (!state) return;
        if (state.longPressTimer !== null) clearTimeout(state.longPressTimer);
        state.ghostEl?.remove();
        this.cellDrag = null;
        this.canvasEditor.setDropPreview(null);
        toggleClass(this.funcStrip, "is-drop-target", false);
        window.removeEventListener("pointermove", this.onCellDragMove);
        window.removeEventListener("pointerup", this.onCellDragUp);
        window.removeEventListener("pointercancel", this.onCellDragCancel);
    }

    private buildSelectedWeaponCard(
        weapon: LoadoutWeapon,
        index: number,
        loadout: CompactLoadout,
        readonly: boolean,
        validation: ValidationResult
    ): HTMLElement {
        const def = WEAPON_BY_ID[weapon.kind];
        const backBtn = withIcon(
            el("button", "ab ab-gray hg-btn-sm hg-sel-back", {
                type: "button",
                "aria-label": t("hangar.backToLib"),
            }, [t("hangar.backToLib")]),
            SILHOUETTES.back
        );
        noFocus(backBtn);
        backBtn.addEventListener("click", () => {
            this.editor.select(null);
            this.refresh();
        });

        const topRightBtns: HTMLElement[] = [];
        if (!readonly) {
            const delW = el(
                "button",
                "ab ab-red hg-btn-sm hg-w-del",
                { type: "button", title: `${t("hangar.weaponDelete")} (Delete)` },
                [t("hangar.weaponDelete")]
            );
            noFocus(delW);
            delW.addEventListener("click", () => this.handleDeleteSelectedWeapon());
            topRightBtns.push(delW);
        }

        const topBar = el("div", "hg-sel-top", {}, [backBtn, ...topRightBtns]);

        if (!def) {
            return el("div", "hg-sel-card", { "data-selected-weapon-index": String(index) }, [
                topBar,
                el("div", "hg-sel-title ol", {}, [weapon.kind]),
            ]);
        }

        if (weapon.kind === "etched") {
            return this.buildSelectedEtchedCard(weapon, index, def, loadout, readonly, validation, topBar);
        }

        const draftUnitObj = account?.cores.find((u) => u.id === this.draftUnit);
        const safeRarity = (weapon.rarity >= 0 && weapon.rarity <= 7 ? weapon.rarity : 1) as Rarity;
        const stats = computeWeaponStats(
            { ...weapon, rarity: safeRarity },
            loadout.talents,
            combatMode,
            tankModel(loadout.weapons),
            computeTankStats(
                loadout.core,
                loadout.weapons,
                loadout.talents,
                draftUnitObj?.level,
                combatMode,
                false,
                draftUnitObj?.temper ?? 0
            ).bodyRadius
        );

        // Stepper when several of the same kind and rarity are equipped
        const sameIndices: number[] = [];
        loadout.weapons.forEach((w, i) => {
            if (w.kind === weapon.kind && w.rarity === weapon.rarity) sameIndices.push(i);
        });
        const titleRowChildren: HTMLElement[] = [
            el("div", "hg-sel-title ol", {}, [localizeText(def.name)]),
        ];
        if (sameIndices.length > 1) {
            const pos = Math.max(0, sameIndices.indexOf(index));
            const prevBtn = withIcon(
                el("button", "ab ab-gray hg-step-btn", {
                    type: "button",
                    "aria-label": t("hangar.prevSame"),
                    title: `${t("hangar.prevSame")} (${pos + 1}/${sameIndices.length})`,
                }),
                SILHOUETTES.chevLeft
            );
            noFocus(prevBtn);
            prevBtn.addEventListener("click", () => {
                const targetIdx = sameIndices[(pos - 1 + sameIndices.length) % sameIndices.length];
                this.editor.select(targetIdx);
                this.refresh();
            });
            const nextBtn = withIcon(
                el("button", "ab ab-gray hg-step-btn", {
                    type: "button",
                    "aria-label": t("hangar.nextSame"),
                    title: `${t("hangar.nextSame")} (${pos + 1}/${sameIndices.length})`,
                }),
                SILHOUETTES.chevRight
            );
            noFocus(nextBtn);
            nextBtn.addEventListener("click", () => {
                const targetIdx = sameIndices[(pos + 1) % sameIndices.length];
                this.editor.select(targetIdx);
                this.refresh();
            });
            const countSpan = el("span", "hg-same-count ol-thin", {
                title: `${pos + 1}/${sameIndices.length}`,
            }, [t("hangar.sameCount", { count: sameIndices.length })]);
            titleRowChildren.push(el("div", "hg-same-stepper", {}, [prevBtn, countSpan, nextBtn]));
        }

        const mountedInst = weapon.instanceId
            ? account?.weaponInstances?.find((x) => x.id === weapon.instanceId)
            : undefined;
        const picCell = createBarrelCell({
            kind: weapon.kind,
            rarity: safeRarity,
            count: 1,
            named: false,
            pressable: false,
            extraClass: "hg-sel-pic",
            ...(weapon.wear !== undefined ? { wear: weapon.wear } : {}),
        });

        const fpText = stats.fp > 0 ? t("hangar.weaponFpLabel", { fp: stats.fp }) : t("hangar.functionPiece");
        const metaRow = el("div", "hg-sel-meta ol-thin", {}, [
            el("span", "", { style: `color:${rarityTextColor(safeRarity)}` }, [rarityName(safeRarity)]),
            " · ",
            fpText,
        ]);
        if (def.exclusive) metaRow.append(" · ", el("small", "", { style: "color:#ffc67d" }, [t(`mode.${def.exclusive}`)]));
        const wearRow =
            weapon.wear !== undefined
                ? (() => {
                      const wt = wearTierOf(weapon.wear);
                      const mult = wearStatMultipliers(weapon.wear);
                      const line = el("div", "hg-sel-wear ol-thin", {}, [
                          el("span", "", { style: `color:${wt.color}` }, [
                              `${localizeText(wt.name)} ${formatWearFloat(weapon.wear)}`,
                          ]),
                          ` · DPS ×${mult.dpsMul.toFixed(2)}`,
                      ]);
                      if (mountedInst?.statTrak) {
                          line.append(
                              " · ",
                              el("span", "", { style: "color:#ff9f38" }, [
                                  t("case.statTrakShort", { count: mountedInst.kills }),
                              ]),
                          );
                      }
                      return line;
                  })()
                : null;

        const weaponAff = safeWeaponAffinity(weapon.kind);
        const showHeroAffinity = Boolean(weaponAff.element || weaponAff.blunt || weaponAff.group !== "aux");
        const hero = el("div", "hg-sel-hero", {}, [
            picCell,
            el("div", "hg-sel-info", {}, [
                el("div", "hg-sel-title-row", {}, titleRowChildren),
                metaRow,
                ...(wearRow ? [wearRow] : []),
                ...(showHeroAffinity ? [createAffinityBadgeRow(weaponAff, { showGauge: true, showBlunt: true })] : []),
            ]),
        ]);

        const children: HTMLElement[] = [topBar, hero];

        const missingErr = validation.errors.find((e) => e.code === "MISSING_BARREL" && e.weaponIndex === index);
        if (missingErr) {
            children.push(
                el("div", "hg-inline-warn ol-thin", { role: "alert" }, [
                    t("hangar.missingBarrelNotice", {
                        have: Number(missingErr.params.have ?? 0),
                        used: Number(missingErr.params.used ?? 1),
                    }),
                ])
            );
        }

        children.push(el("p", "hg-block-desc hg-sel-desc", {}, renderKeywordNodes(weaponText(def, safeRarity), { interactive: true })));
        const reactionStrip = createWeaponReactionStrip(weapon.kind);
        if (reactionStrip) children.push(reactionStrip);
        const lines = weaponLines(def, stats), main = mainLines(lines);
        if (main.length) {
            children.push(el("div", "hg-stat-hero", {}, main.map(({ label, value }) => el("div", "hg-stat-big", {}, [
                el("div", `hg-stat-big-v ol${value.length > 8 ? " is-long" : ""}`, {}, [value]),
                el("div", "hg-stat-big-k", {}, [label]),
            ]))));
        }

        // 「更多数值」 collapsible details: what the large values above do not have
        const allStats = [
            ...createWeaponElementStats(weapon.kind),
            ...lines.filter((line) => !main.includes(line) && line.key !== "fp"),
        ];
        if (allStats.length > 0) {
            const moreBtn = el(
                "button",
                `hg-disc-btn ol-thin${this.moreStatsOpen ? " is-open" : ""}`,
                { type: "button", "aria-expanded": String(this.moreStatsOpen), "data-disclosure": "more-stats" },
                [el("span", "", {}, [t("hangar.moreStats")]), el("span", "hg-disc-chev")]
            );
            moreBtn.lastElementChild!.innerHTML = SILHOUETTES.chevDown;
            noFocus(moreBtn);
            const moreBody = el(
                "div",
                "hg-disc-body",
                { hidden: !this.moreStatsOpen },
                [
                    el(
                        "div",
                        "hg-wstats-grid",
                        {},
                        allStats.map(({ label, value }) =>
                            el("div", "hg-wstat", {}, [
                                el("span", "hg-wstat-k", {}, [label]),
                                el("span", "hg-wstat-v ol-thin", {}, [value]),
                            ])
                        )
                    ),
                    ...(lines.some((line) => line.key === "dps") ? [el("p", "hg-wstat-note", {}, [t("hangar.statNote")])] : []),
                ]
            );
            moreBtn.addEventListener("click", () => {
                this.moreStatsOpen = !this.moreStatsOpen;
                moreBtn.setAttribute("aria-expanded", String(this.moreStatsOpen));
                toggleClass(moreBtn, "is-open", this.moreStatsOpen);
                setShown(moreBody, this.moreStatsOpen);
            });
            children.push(el("div", "hg-disclosure", {}, [moreBtn, moreBody]));
        }

        // Other rarities of the same kind (owned: small cells; sandbox: 8 swatches)
        const swapSection = this.buildRaritySwapSection(weapon, index, loadout, readonly);
        if (swapSection) children.push(swapSection);

        // 「精细调整」 collapsible section (closed by default, state remembered)
        if (def.mountType !== "body") {
            const fineBtn = el(
                "button",
                `hg-disc-btn ol-thin${this.fineOpen ? " is-open" : ""}`,
                { type: "button", "aria-expanded": String(this.fineOpen), "data-disclosure": "fine-tune" },
                [el("span", "", {}, [t("hangar.fineTune")]), el("span", "hg-disc-chev")]
            );
            fineBtn.lastElementChild!.innerHTML = SILHOUETTES.chevDown;
            noFocus(fineBtn);

            const fineBody = this.buildFineTuneBody(weapon, index, def, loadout, readonly);
            fineBody.hidden = !this.fineOpen;

            fineBtn.addEventListener("click", () => {
                this.fineOpen = !this.fineOpen;
                writeBoolPref(FINE_OPEN_KEY, this.fineOpen);
                fineBtn.setAttribute("aria-expanded", String(this.fineOpen));
                toggleClass(fineBtn, "is-open", this.fineOpen);
                setShown(fineBody, this.fineOpen);
            });
            children.push(el("div", "hg-disclosure", {}, [fineBtn, fineBody]));
        }

        return el("div", "hg-sel-card", { "data-selected-weapon-index": String(index) }, children);
    }

    private buildSelectedEtchedCard(
        weapon: LoadoutWeapon,
        index: number,
        def: WeaponDef,
        loadout: CompactLoadout,
        readonly: boolean,
        validation: ValidationResult,
        topBar: HTMLElement
    ): HTMLElement {
        const ownedBarrel =
            this.store.owned && weapon.instanceId
                ? account?.etched?.find((b) => b.id === weapon.instanceId)
                : undefined;
        const etchedData: EtchedBarrel | undefined = ownedBarrel
            ? { quality: ownedBarrel.quality, stats: ownedBarrel.stats, program: ownedBarrel.program }
            : weapon.etched;
        const reloadMul = reloadMultiplierForTalents(loadout.talents);

        const picCell = createBarrelCell({
            kind: "etched",
            rarity: 0,
            count: 1,
            named: false,
            pressable: false,
            quality: etchedData?.quality ?? 3,
            etched: etchedData,
            extraClass: "hg-sel-pic",
        });

        const usedFp = etchedData ? programFP(etchedData.program) : 0;
        const capFp = etchedData?.stats.capacity ?? 0;
        const metaRow = el("div", "hg-sel-meta ol-thin", {}, etchedData
            ? [`${t("etch.statCap")} ${usedFp}/${capFp}`]
            : [t("hangar.etchedEmpty")]);
        const title = etchedData ? etchQualityLabel(etchedData.quality) : localizeText(def.name);

        const hero = el("div", "hg-sel-hero", {}, [
            picCell,
            el("div", "hg-sel-info", {}, [
                el("div", "hg-sel-title-row", {}, [el("div", "hg-sel-title ol", {}, [title])]),
                metaRow,
            ]),
        ]);

        const children: HTMLElement[] = [topBar, hero];

        const slotErr = validation.errors.find((e) => e.weaponIndex === index);
        if (slotErr) {
            children.push(
                el("div", "hg-inline-warn ol-thin", { role: "alert" }, [formatValidationError(slotErr)])
            );
        }

        // Primary action: open shared Program Editor (owned or sandbox)
        if (!readonly) {
            const actBtns: HTMLElement[] = [];
            if (this.store.owned) {
                const editBtn = el(
                    "button",
                    "ab ab-gray hg-btn-sm hg-etched-edit-btn",
                    { type: "button", disabled: !ownedBarrel },
                    [t("hangar.etchedEditBtn")]
                );
                noFocus(editBtn);
                if (ownedBarrel) {
                    editBtn.addEventListener("click", () => {
                        this.setSpellEditMode(true);
                        openProgramEditor({
                            mode: "owned",
                            barrelId: ownedBarrel.id,
                            reloadMultiplier: reloadMul,
                            onSceneLeave: () => this.setSpellEditMode(false),
                            onSaved: (nextAcct) => {
                                this.store.syncMode(true);
                                this.editor.syncOwnedEtched(nextAcct.etched ?? []);
                                this.options.onUnitChange?.();
                                this.refresh();
                            },
                            onOpenInscribe: () => {
                                this.options.onOpenEtch?.("inscribe");
                            },
                        });
                    });
                }
                actBtns.push(editBtn);
            } else {
                const editBtn = el(
                    "button",
                    "ab ab-gray hg-btn-sm hg-etched-edit-btn",
                    { type: "button" },
                    [t("hangar.etchedEditSandboxBtn")]
                );
                noFocus(editBtn);
                editBtn.addEventListener("click", () => {
                    this.setSpellEditMode(true);
                    openProgramEditor({
                        mode: "sandbox",
                        etched: etchedData ?? defaultSandboxEtched(),
                        reloadMultiplier: reloadMul,
                        onSceneLeave: () => this.setSpellEditMode(false),
                        onApply: (nextEtched) => {
                            this.editor.updateEtched(index, nextEtched);
                            this.setFeedback("", "");
                            this.refresh();
                        },
                    });
                });
                actBtns.push(editBtn);
            }
            children.push(el("div", "hg-etched-actions", {}, actBtns));
        }

        if (etchedData) {
            const s = etchedData.stats;
            const alwaysDef = s.always ? circuit(s.always) : undefined;

            // Core 3 hero metrics — same hierarchy and .hg-stat-hero component as regular barrels
            const heroMetrics: readonly [string, string][] = [
                [t("etch.statCap"), `${usedFp}/${s.capacity}`],
                [t("etch.statDelay"), formatProgramSec(s.delay, reloadMul)],
                [t("etch.statManaRegen"), formatManaRegenPerSec(s.manaRegen, reloadMul)],
            ];
            children.push(
                el(
                    "div",
                    "hg-stat-hero",
                    {},
                    heroMetrics.map(([label, value]) =>
                        el("div", "hg-stat-big", {}, [
                            el("div", `hg-stat-big-v ol${value.length > 8 ? " is-long" : ""}`, {}, [value]),
                            el("div", "hg-stat-big-k", {}, [label]),
                        ])
                    )
                )
            );

            // Program icon strip (circuitIcon in order + "+N")
            const MAX_PROG_ICONS = 7;
            const progItems: HTMLElement[] = [];
            if (!etchedData.program.length) {
                progItems.push(el("span", "hg-etched-prog-empty", {}, [t("etch.emptyProgram")]));
            } else {
                for (const entry of etchedData.program.slice(0, MAX_PROG_ICONS)) {
                    const label = circuitEntryFullLabel(entry);
                    if ("circuit" in entry) {
                        const cDef = circuit(entry.circuit);
                        const bg = cDef ? CATALOG_CATEGORY_COLORS[circuitCategory(cDef)] : "#5d6570";
                        progItems.push(
                            el(
                                "span",
                                "hg-etched-pchip",
                                { title: label, style: `--pc:${bg};--pd:${shade(bg)}` },
                                cDef ? [circuitIcon(cDef, "hg-etched-pico")] : ["?"]
                            )
                        );
                    } else {
                        const bg = RARITIES[entry.rarity]?.color ?? "#7eef6d";
                        const cvs = el("canvas", "hg-etched-pbcanvas", { "aria-hidden": "true" });
                        drawWhenSeen(cvs, (size) =>
                            drawWeaponIcon(cvs, entry.barrel, entry.rarity, size, undefined, false, entry.wear)
                        );
                        progItems.push(
                            el(
                                "span",
                                "hg-etched-pchip",
                                { title: label, style: `--pc:${bg};--pd:${shade(bg)}` },
                                [cvs]
                            )
                        );
                    }
                }
                if (etchedData.program.length > MAX_PROG_ICONS) {
                    progItems.push(
                        el("span", "hg-etched-pmore ol-thin", {}, [`+${etchedData.program.length - MAX_PROG_ICONS}`])
                    );
                }
            }
            children.push(
                el("div", "hg-etched-prog", {}, [
                    el("div", "hg-sel-label ol-thin", {}, [t("hangar.etchedProgramLabel")]),
                    el("div", "hg-etched-prog-strip", {}, progItems),
                ])
            );

            // Remaining 7 stats in the same collapsible 「更多数值」 disclosure as regular barrels
            const morePairs: readonly [string, string][] = [
                [t("etch.statRecharge"), formatProgramSec(s.recharge, reloadMul)],
                [t("etch.statManaMax"), String(s.manaMax)],
                [t("etch.statCasts"), String(s.casts)],
                [t("etch.statSpread"), t("etch.deg", { val: s.spread })],
                [t("etch.statSpeed"), t("etch.mul", { val: s.speed })],
                [t("etch.statShuffle"), t(s.shuffle ? "etch.shuffleYes" : "etch.shuffleNo")],
                [t("etch.statAlways"), alwaysDef ? localizeText(alwaysDef.name) : t("etch.alwaysNone")],
            ];
            const moreBtn = el(
                "button",
                `hg-disc-btn ol-thin${this.moreStatsOpen ? " is-open" : ""}`,
                { type: "button", "aria-expanded": String(this.moreStatsOpen), "data-disclosure": "more-stats" },
                [el("span", "", {}, [t("hangar.moreStats")]), el("span", "hg-disc-chev")]
            );
            moreBtn.lastElementChild!.innerHTML = SILHOUETTES.chevDown;
            noFocus(moreBtn);
            const moreBody = el("div", "hg-disc-body", { hidden: !this.moreStatsOpen }, [
                el(
                    "div",
                    "hg-wstats-grid hg-etched-stats",
                    {},
                    morePairs.map(([label, value]) =>
                        el("div", "hg-wstat", {}, [
                            el("span", "hg-wstat-k", {}, [label]),
                            el("span", "hg-wstat-v ol-thin", {}, [value]),
                        ])
                    )
                ),
            ]);
            moreBtn.addEventListener("click", () => {
                this.moreStatsOpen = !this.moreStatsOpen;
                moreBtn.setAttribute("aria-expanded", String(this.moreStatsOpen));
                toggleClass(moreBtn, "is-open", this.moreStatsOpen);
                setShown(moreBody, this.moreStatsOpen);
            });
            children.push(el("div", "hg-disclosure", {}, [moreBtn, moreBody]));
        }

        // Fine-tune section (mount/aim angles + layer; no rarity swap, no first-shot delay)
        const fineBtn = el(
            "button",
            `hg-disc-btn ol-thin${this.fineOpen ? " is-open" : ""}`,
            { type: "button", "aria-expanded": String(this.fineOpen), "data-disclosure": "fine-tune" },
            [el("span", "", {}, [t("hangar.fineTune")]), el("span", "hg-disc-chev")]
        );
        fineBtn.lastElementChild!.innerHTML = SILHOUETTES.chevDown;
        noFocus(fineBtn);

        const fineBody = this.buildFineTuneBody(weapon, index, def, loadout, readonly);
        fineBody.hidden = !this.fineOpen;

        fineBtn.addEventListener("click", () => {
            this.fineOpen = !this.fineOpen;
            writeBoolPref(FINE_OPEN_KEY, this.fineOpen);
            fineBtn.setAttribute("aria-expanded", String(this.fineOpen));
            toggleClass(fineBtn, "is-open", this.fineOpen);
            setShown(fineBody, this.fineOpen);
        });
        children.push(el("div", "hg-disclosure", {}, [fineBtn, fineBody]));

        return el("div", "hg-sel-card", { "data-selected-weapon-index": String(index) }, children);
    }

    private buildRaritySwapSection(
        weapon: LoadoutWeapon,
        index: number,
        loadout: CompactLoadout,
        readonly: boolean
    ): HTMLElement | null {
        if (weapon.kind === "etched") return null;
        if (this.store.owned && account) {
            const ownedRarities = account.barrels
                .filter((b) => b.kind === weapon.kind && b.count > 0)
                .map((b) => b.rarity);
            const set = new Set<Rarity>(ownedRarities);
            set.add(weapon.rarity);
            const rarities = [...set].sort((a, b) => b - a);
            if (rarities.length <= 1) return null;

            const cells = rarities.map((rarity) => {
                const have = account!.barrels.find((b) => b.kind === weapon.kind && b.rarity === rarity)?.count ?? 0;
                const used = loadout.weapons.filter((w) => w.kind === weapon.kind && w.rarity === rarity).length;
                const remaining = Math.max(0, have - used);
                const isCurrent = rarity === weapon.rarity;
                const cell = createBarrelCell({
                    kind: weapon.kind,
                    rarity,
                    count: isCurrent ? 1 : Math.max(1, remaining),
                    named: false,
                    pressable: true,
                    extraClass: `hg-swap-cell${isCurrent ? " is-current" : ""}${!isCurrent && remaining <= 0 ? " is-over-fp" : ""}`,
                });
                cell.dataset.weaponRarity = String(rarity);
                cell.setAttribute("aria-pressed", String(isCurrent));
                const fp = weaponRarityFP(weapon.kind, rarity);
                cell.title = `${rarityName(rarity)} (${fp} FP · ${t("hangar.ownedRemaining", { have, left: remaining })})`;
                if (readonly) (cell as HTMLButtonElement).disabled = true;
                cell.addEventListener("click", () => {
                    if (readonly || isCurrent) return;
                    if (remaining <= 0) {
                        this.setFeedback(t("hangar.noRemainingBarrel"), "bad");
                        return;
                    }
                    if (this.editor.setWeaponRarity(index, rarity)) {
                        this.setFeedback("", "");
                        this.refresh();
                    }
                });
                return cell;
            });

            return el("div", "hg-swap-block", {}, [
                el("div", "hg-sel-label ol-thin", {}, [t("hangar.swapRarityLabel")]),
                el("div", "hg-swap-cells", {}, cells),
            ]);
        }

        // Sandbox: all 8 rarity swatches
        const swatches = ALL_RARITIES.map((rarity) => {
            const fp = weaponRarityFP(weapon.kind, rarity);
            const active = rarity === weapon.rarity;
            const color = RARITIES[rarity].color;
            const label = rarityName(rarity);
            const btn = el("button", "hg-rarity-swatch hg-sel-rarity-btn", {
                type: "button",
                style: `--rc:${color};--rd:${shade(color)}`,
                "data-weapon-rarity": String(rarity),
                "aria-pressed": String(active),
                "aria-label": `${label} (${fp} FP)`,
                title: `${label} (${fp} FP)`,
                disabled: readonly,
            });
            noFocus(btn);
            btn.addEventListener("click", () => {
                if (readonly) return;
                if (this.editor.setWeaponRarity(index, rarity)) {
                    this.setFeedback("", "");
                    this.refresh();
                }
            });
            return btn;
        });

        return el("div", "hg-swap-block", {}, [
            el("div", "hg-sel-label ol-thin", {}, [t("hangar.rarityLabel")]),
            el("div", "hg-rarity-swatches hg-rarity-group", {}, swatches),
        ]);
    }

    private buildFineTuneBody(
        weapon: LoadoutWeapon,
        index: number,
        def: WeaponDef,
        loadout: CompactLoadout,
        readonly: boolean
    ): HTMLElement {
        const rows: HTMLElement[] = [];

        const mountInput = el("input", "hg-num-input", {
            type: "number",
            step: "1",
            min: "-360",
            max: "360",
            value: String(weapon.mount ?? 0),
            "data-angle-field": "mount",
            "aria-label": t("hangar.mountAngleLabel"),
            disabled: readonly,
        });
        const commitMount = () => {
            if (readonly) return;
            const val = Number(mountInput.value);
            if (!mountInput.value || !Number.isFinite(val)) {
                mountInput.value = String(this.editor.getWeapons()[index]?.mount ?? 0);
                return;
            }
            if (this.editor.setWeaponMount(index, val, true)) {
                this.setFeedback("", "");
                this.refresh();
            } else {
                mountInput.value = String(this.editor.getWeapons()[index]?.mount ?? 0);
            }
        };
        mountInput.addEventListener("change", commitMount);
        mountInput.addEventListener("keydown", (e) => {
            if (e.code === "Enter") {
                e.preventDefault();
                commitMount();
                mountInput.blur();
            }
        });
        this.mountInputRef = mountInput;

        const angleFields: HTMLElement[] = [
            el("label", "hg-angle-field", {}, [
                el("span", "hg-sel-label ol-thin", {}, [t("hangar.mountAngleLabel")]),
                mountInput,
            ]),
        ];

        if (def.mountType === "barrel") {
            const aimInput = el("input", "hg-num-input", {
                type: "number",
                step: "1",
                min: "-360",
                max: "360",
                value: String(weapon.aim ?? weapon.mount ?? 0),
                "data-angle-field": "aim",
                "aria-label": t("hangar.aimAngleLabel"),
                disabled: readonly,
            });
            const commitAim = () => {
                if (readonly) return;
                const val = Number(aimInput.value);
                if (!aimInput.value || !Number.isFinite(val)) {
                    aimInput.value = String(this.editor.getWeapons()[index]?.aim ?? 0);
                    return;
                }
                if (this.editor.setWeaponAim(index, val)) {
                    this.setFeedback("", "");
                    this.refresh();
                } else {
                    aimInput.value = String(this.editor.getWeapons()[index]?.aim ?? 0);
                }
            };
            aimInput.addEventListener("change", commitAim);
            aimInput.addEventListener("keydown", (e) => {
                if (e.code === "Enter") {
                    e.preventDefault();
                    commitAim();
                    aimInput.blur();
                }
            });
            this.aimInputRef = aimInput;
            angleFields.push(
                el("label", "hg-angle-field", {}, [
                    el("span", "hg-sel-label ol-thin", {}, [t("hangar.aimAngleLabel")]),
                    aimInput,
                ])
            );
        }

        rows.push(el("div", "hg-angle-grid", {}, angleFields));

        if (def.mountType === "barrel" && def.kind !== "drone" && weapon.kind !== "etched") {
            const curDelay = weapon.delay ?? 0;
            const delaySlider = el("input", "hg-delay-slider", {
                type: "range",
                min: "0",
                max: "100",
                step: "1",
                value: String(curDelay),
                "data-delay-field": "slider",
                "aria-label": t("hangar.fireDelayLabel"),
                disabled: readonly,
            });
            const delayNum = el("input", "hg-num-input hg-delay-num", {
                type: "number",
                min: "0",
                max: "100",
                step: "1",
                value: String(curDelay),
                "data-delay-field": "number",
                "aria-label": t("hangar.fireDelayLabel"),
                disabled: readonly,
            });
            const delayValEl = el("span", "hg-delay-val ol-thin", {}, [`${curDelay}%`]);
            const commitDelay = (raw: string) => {
                if (readonly) return;
                const val = Number(raw);
                if (!raw.trim() || !Number.isFinite(val)) {
                    const fallback = String(this.editor.getWeapons()[index]?.delay ?? 0);
                    delaySlider.value = fallback;
                    delayNum.value = fallback;
                    setText(delayValEl, `${fallback}%`);
                    return;
                }
                const clamped = Math.max(0, Math.min(100, Math.round(val)));
                delaySlider.value = String(clamped);
                delayNum.value = String(clamped);
                setText(delayValEl, `${clamped}%`);
                if (this.editor.setWeaponDelay(index, clamped)) {
                    this.setFeedback("", "");
                    this.refresh();
                }
            };
            delaySlider.addEventListener("input", () => {
                delayNum.value = delaySlider.value;
                setText(delayValEl, `${delaySlider.value}%`);
            });
            delaySlider.addEventListener("change", () => commitDelay(delaySlider.value));
            delayNum.addEventListener("change", () => commitDelay(delayNum.value));
            delayNum.addEventListener("keydown", (e) => {
                if (e.code === "Enter") {
                    e.preventDefault();
                    commitDelay(delayNum.value);
                    delayNum.blur();
                }
            });
            rows.push(
                el("div", "hg-delay-block", { title: t("hangar.fireDelayHint") }, [
                    el("div", "hg-delay-head", {}, [
                        el("span", "hg-sel-label ol-thin", {}, [t("hangar.fireDelayLabel")]),
                        delayValEl,
                    ]),
                    el("div", "hg-delay-controls", {}, [delaySlider, delayNum]),
                ])
            );
        }

        const layerInfo = getWeaponLayer(loadout.weapons, index);
        if (layerInfo) {
            const layerButtons: HTMLElement[] = [];
            if (!readonly) {
                for (const dir of [-1, 1] as const) {
                    const text = t(dir > 0 ? "hangar.layerUp" : "hangar.layerDown");
                    const btn = el(
                        "button",
                        "ab ab-gray hg-btn-sm hg-layer-btn",
                        {
                            type: "button",
                            "data-layer-move": dir > 0 ? "up" : "down",
                            title: `${text} (${dir > 0 ? "]" : "["})`,
                            disabled: !this.editor.canMoveLayer(index, dir),
                        },
                        [text]
                    );
                    noFocus(btn);
                    btn.addEventListener("click", () => this.handleMoveSelectedLayer(dir));
                    layerButtons.push(btn);
                }
            }
            rows.push(
                el("div", "hg-sel-row hg-layer-row", {}, [
                    el("span", "hg-sel-label ol-thin", { "data-weapon-layer": String(layerInfo.layer) }, [
                        t("hangar.layerLabel", { layer: layerInfo.layer, total: layerInfo.total }),
                    ]),
                    ...(layerButtons.length ? [el("div", "hg-layer-group", {}, layerButtons)] : []),
                ])
            );
        }

        if (!readonly && !(this.store.owned && weapon.kind === "etched")) {
            const dupW = el(
                "button",
                "ab ab-gray hg-btn-sm hg-w-dup",
                { type: "button", title: `${t("hangar.weaponDuplicate")} (Ctrl+D)` },
                [t("hangar.weaponDuplicate")]
            );
            noFocus(dupW);
            dupW.addEventListener("click", () => this.handleDuplicateSelectedWeapon());
            rows.push(el("div", "hg-fine-actions", {}, [dupW]));
        }

        return el("div", "hg-disc-body hg-fine-body", {}, rows);
    }

    private renderCoreTab(loadout: CompactLoadout, readonly: boolean, validation: ValidationResult): void {
        const usedFp = validation.totalFp;
        const nodes: HTMLElement[] = [];

        const missingUnitErr = validation.errors.find((e) => e.code === "MISSING_UNIT");
        if (missingUnitErr) {
            nodes.push(el("div", "hg-inline-warn ol-thin", { role: "alert" }, [formatValidationError(missingUnitErr)]));
        }

        const units = this.store.owned
            ? (account?.cores ?? []).map((unit) => ({ core: CORE_BY_ID[unit.core], unit }))
            : CORES.map((core) => ({ core, unit: undefined as CoreUnit | undefined }));

        const coreTotals = new Map<CoreId, number>();
        const coreOrdinals = new Map<string, number>();
        const coreSeen = new Map<CoreId, number>();
        for (const { unit } of units) {
            if (unit) coreTotals.set(unit.core, (coreTotals.get(unit.core) ?? 0) + 1);
        }
        for (const { unit } of units) {
            if (unit) {
                const ord = (coreSeen.get(unit.core) ?? 0) + 1;
                coreSeen.set(unit.core, ord);
                coreOrdinals.set(unit.id, ord);
            }
        }

        const ownedCoreIds = new Set((account?.cores ?? []).map((u) => u.core));
        if (this.previewLockedCore && (!this.store.owned || ownedCoreIds.has(this.previewLockedCore))) {
            this.previewLockedCore = null;
        }

        const tierBadgeFor = (c: (typeof CORES)[number]): HTMLElement => {
            const cls =
                c.pool === "limited"
                    ? "hg-pill-tier5-lim"
                    : c.pool === "standard"
                      ? "hg-pill-tier5-std"
                      : "hg-pill-tier4";
            const key: MessageKey =
                c.pool === "limited"
                    ? "hangar.tierLimited5"
                    : c.pool === "standard"
                      ? "hangar.tierStandard5"
                      : "hangar.tierBasic4";
            return el("span", `hg-pill ${cls} ol-thin`, {}, [t(key)]);
        };

        const lockedPreviewEntry =
            this.store.owned && this.previewLockedCore
                ? { core: CORE_BY_ID[this.previewLockedCore], unit: undefined as CoreUnit | undefined, locked: true }
                : null;

        const baseSelected =
            units.find(({ core, unit }) => (unit ? unit.id === this.draftUnit : core.id === loadout.core)) ??
            units[0];
        const selectedEntry =
            lockedPreviewEntry ?? (baseSelected ? { ...baseSelected, locked: false } : undefined);

        // 1. Selected Core Card (full details + abilities)
        if (selectedEntry) {
            const { core, unit, locked } = selectedEntry;
            const selectedTalents = locked ? [] : loadout.talents;
            const temper = unit?.temper ?? 0;
            const showOrdinal = Boolean(unit && (coreTotals.get(unit.core) ?? 0) > 1);
            const ord = unit ? coreOrdinals.get(unit.id) ?? 1 : 0;
            const { fpCap: cap, fpLimit } = firePoints(
                core,
                unit?.level ?? DEFAULT_TANK_LEVEL,
                selectedTalents,
                locked ? 0 : usedFp,
                temper
            );
            const weight = localizeText(WEIGHT_CLASS_LABELS[core.weightClass]);
            const fpOver = !locked && usedFp > fpLimit;
            const icon = this.getCoreIcon(core.id, unit?.id ?? core.id, 42);
            const loc = getCatalogLocale();

            const headBadges: HTMLElement[] = [
                tierBadgeFor(core),
                el("span", "hg-pill hg-pill-weight ol-thin", {}, [weight]),
                el("span", `hg-pill ${fpOver ? "hg-pill-err" : "hg-pill-fp"} ol-thin`, {}, [
                    t("hangar.coreFpCap", { fp: cap }),
                ]),
            ];
            const points = unit ? talentPointsAtLevel(unit.level, unit.storyPoints) - talentCost(selectedTalents) : 0;
            if (points > 0) {
                headBadges.unshift(
                    el("span", "hg-pill hg-pill-warn ol-thin", {}, [t("inventory.unitUnspentShort", { count: points })])
                );
            }
            if (unit && this.needsCheckpoint(unit.id)) {
                headBadges.unshift(el("span", "hg-pill hg-pill-ro ol-thin", {}, [t("gear.checkpointOnly")]));
            }

            const effectiveHpMul = formatStatValue(Number((core.hpMul * temperHpScale(temper)).toFixed(3)));
            const effectiveBaseDp = core.baseDefensePoints + temperBaseDpBonus(core, temper);
            const attrItems: [string, string, boolean][] = [
                [t("hangar.coreAttrHp"), `${effectiveHpMul}×`, false],
                [t("hangar.coreAttrSpeed"), `${core.speedMul}×`, false],
                [t("hangar.coreAttrSize"), `${core.sizeMul}×`, false],
                [t("hangar.coreAttrFov"), `${core.fieldFactor}×`, false],
                [t("hangar.coreAttrDp"), String(effectiveBaseDp), false],
                [t("hangar.coreAttrFp"), locked ? String(cap) : `${usedFp}/${cap}`, fpOver],
            ];
            const attrGrid = el(
                "div",
                "hg-core-attrs",
                {},
                attrItems.map(([k, v, over]) =>
                    el("div", `hg-core-attr${over ? " is-over" : ""}`, {}, [
                        el("span", "hg-core-attr-k", {}, [k]),
                        el("span", "hg-core-attr-v ol-thin", {}, [v]),
                    ])
                )
            );

            const effects = talentEffects(selectedTalents);
            const level = unit?.level ?? DEFAULT_TANK_LEVEL;
            const rarity = locked ? (7 as Rarity) : highestBarrel(loadout.weapons);
            const active = scaleSkill(boostSkill(core.activeSkill, effects.active), combatMode, level, rarity);
            const boosted = temperPlateSkill(core.id, boostSkill(core.passiveSkill, effects.passive), temper);
            const passive = scaleSkill(boosted, combatMode, level, rarity);
            const effectiveActiveCd = active.cooldownSec * temperCooldownScale(core, temper);
            const activeMetaParts = [
                localizeText(SKILL_TRIGGER_LABELS[core.activeSkill.trigger]),
                t("hangar.skillCooldown", { sec: formatStatValue(effectiveActiveCd) }),
            ];
            const passiveMetaParts: string[] = [];
            if (core.id === "shell" || core.id === "condor") {
                const damage = plateInterceptDamage(core.id, locked ? rarity : hullRarity(loadout.weapons), temper);
                passiveMetaParts.push(`${t("hangar.statPlateIntercept")} ${formatStatValue(damage)}`);
            }
            if (typeof core.passiveSkill.cooldownSec === "number") {
                passiveMetaParts.push(t("hangar.skillCooldown", { sec: formatStatValue(core.passiveSkill.cooldownSec) }));
            }
            if (
                typeof core.passiveSkill.charges === "number" &&
                typeof core.passiveSkill.chargeRecoverSec === "number"
            ) {
                passiveMetaParts.push(
                    t("hangar.skillCharges", {
                        count: core.passiveSkill.charges,
                        sec: formatStatValue(core.passiveSkill.chargeRecoverSec),
                    })
                );
            }

            const activeBlock = el("div", "hg-core-skill", {}, [
                el("div", "hg-core-skill-head", {}, [
                    el("span", "hg-skill-title ol-thin", {}, [
                        t("hangar.activeSkillLabel", { name: localizeText(core.activeSkill.name) }),
                    ]),
                    el("span", "hg-skill-meta", {}, [activeMetaParts.join(" · ")]),
                ]),
                el("p", "hg-block-desc hg-skill-desc", { "data-skill-id": core.activeSkill.id }, renderKeywordNodes(
                    formatSkillDescription(active, loc, this.options.skillKey?.()),
                    { interactive: true },
                )),
            ]);

            const passiveBlock = el("div", "hg-core-skill", {}, [
                el("div", "hg-core-skill-head", {}, [
                    el("span", "hg-skill-title hg-skill-title-passive ol-thin", {}, [
                        t("hangar.passiveSkillLabel", { name: localizeText(core.passiveSkill.name) }),
                    ]),
                    ...(passiveMetaParts.length
                        ? [el("span", "hg-skill-meta", {}, [passiveMetaParts.join(" · ")])]
                        : []),
                ]),
                el("p", "hg-block-desc hg-skill-desc", { "data-skill-id": core.passiveSkill.id }, renderKeywordNodes(
                    formatSkillDescription(passive, loc),
                    { interactive: true },
                )),
            ]);

            const cardChildren: HTMLElement[] = [
                el("div", "hg-core-head", {}, [
                    icon.el,
                    el("div", "hg-core-title-wrap", {}, [
                        el("div", "hg-core-name ol", {}, [
                            (loc === "zh" ? `${core.name.zh} · ${core.name.en}` : core.name.en) +
                                (showOrdinal ? ` #${ord}` : ""),
                        ]),
                        el("div", "hg-core-role", {}, [localizeText(core.source.role)]),
                    ]),
                    el("div", "hg-core-badges", {}, headBadges),
                ]),
                ...progressFor(unit?.id),
                ...(unit && selectedTalents.length ? [createUnitStatSummary(selectedTalents)] : []),
                attrGrid,
                activeBlock,
                passiveBlock,
            ];

            if (locked && !this.options.zone?.()) {
                const isShopCore = core.pool === "basic";
                const ctaBtn = el(
                    "button",
                    "ab ab-gray hg-btn-sm",
                    { type: "button" },
                    [
                        isShopCore
                            ? t("hangar.goToShop", { price: ECONOMY.corePrice })
                            : t("hangar.goToWarp"),
                    ]
                );
                noFocus(ctaBtn);
                ctaBtn.addEventListener("click", () => {
                    if (isShopCore) this.options.onOpenShop?.();
                    else this.options.onOpenWarp?.(core.id);
                });
                cardChildren.push(el("div", "hg-locked-cta", {}, [ctaBtn]));
            }

            nodes.push(
                el(
                    "div",
                    `hg-core-card is-selected${fpOver ? " is-error" : ""}`,
                    { "data-core-id": core.id },
                    cardChildren
                )
            );
        }

        // 2. Small tiles for switching owned cores/units
        if (units.length > 1 || (this.store.owned && this.previewLockedCore && units.length >= 1)) {
            nodes.push(el("div", "hg-subhead ol-thin", {}, [t("hangar.otherCores")]));
            const tileGrid = el("div", "hg-core-tiles", { role: "listbox", "aria-label": t("hangar.otherCores") });
            for (const { core, unit } of units) {
                const isSelected =
                    !this.previewLockedCore && (unit ? unit.id === this.draftUnit : core.id === loadout.core);
                const showOrdinal = Boolean(unit && (coreTotals.get(unit.core) ?? 0) > 1);
                const ord = unit ? coreOrdinals.get(unit.id) ?? 1 : 0;
                const { fpCap: cap, fpLimit } = firePoints(
                    core,
                    unit?.level ?? DEFAULT_TANK_LEVEL,
                    unit?.talents ?? loadout.talents,
                    usedFp,
                    unit?.temper ?? 0
                );
                const fpOver = usedFp > fpLimit;
                const hasDot = hasPendingTemperUnlock(unit);
                const tileIcon = this.getCoreIcon(core.id, `tile:${unit?.id ?? core.id}`, 32);
                const subText = unit ? t("hangar.levelShort", { level: unit.level }) : `${cap} FP`;
                const tile = el(
                    "button",
                    `hg-core-tile${isSelected ? " is-selected" : ""}${fpOver ? " is-error" : ""}${readonly ? " is-readonly" : ""}${hasDot ? " has-temper-dot" : ""}`,
                    {
                        type: "button",
                        role: "option",
                        "aria-selected": String(isSelected),
                        "data-core-tile": core.id,
                        ...(unit ? { "data-unit-id": unit.id } : {}),
                        disabled: readonly && !this.previewLockedCore,
                    },
                    [
                        tileIcon.el,
                        el("span", "hg-core-tile-name ol-thin", {}, [
                            localizeText(core.name) + (showOrdinal ? ` #${ord}` : ""),
                        ]),
                        el("span", "hg-core-tile-sub", {}, [subText]),
                    ]
                );
                noFocus(tile);
                tile.addEventListener("click", () => {
                    const clearedPreview = this.previewLockedCore !== null;
                    this.previewLockedCore = null;
                    if (readonly) {
                        if (clearedPreview) this.refresh();
                        return;
                    }
                    if (unit) {
                        if (!clearedPreview && this.draftUnit === unit.id) return;
                        this.adoptOwnedUnitDraft(unit);
                        this.setFeedback("", "");
                        this.refresh();
                    } else {
                        this.handleSelectCore(core.id);
                    }
                });
                tileGrid.append(tile);
            }
            nodes.push(tileGrid);
        }

        // 3. Locked Cores Preview Section (5★ Limited -> 5★ Standard -> unowned 4★ Basic)
        if (this.store.owned) {
            const rankPool = (p: string) => (p === "limited" ? 0 : p === "standard" ? 1 : 2);
            const lockedCores = CORES.filter((c) => !ownedCoreIds.has(c.id)).sort(
                (a, b) => rankPool(a.pool) - rankPool(b.pool)
            );
            if (lockedCores.length > 0) {
                nodes.push(el("div", "hg-subhead ol-thin", {}, [t("hangar.lockedCores")]));
                const lockedGrid = el("div", "hg-core-tiles", {
                    role: "listbox",
                    "aria-label": t("hangar.lockedCores"),
                });
                for (const core of lockedCores) {
                    const isSelected = this.previewLockedCore === core.id;
                    const tileIcon = this.getCoreIcon(core.id, `locked:${core.id}`, 32);
                    const tagLabel =
                        core.pool === "limited"
                            ? t("hangar.tierLimited5")
                            : core.pool === "standard"
                              ? t("hangar.tierStandard5")
                              : t("hangar.tierBasic4");
                    const tile = el(
                        "button",
                        `hg-core-tile is-locked-preview${isSelected ? " is-selected" : ""}`,
                        {
                            type: "button",
                            role: "option",
                            "aria-selected": String(isSelected),
                            "data-locked-core": core.id,
                        },
                        [
                            tileIcon.el,
                            el("span", "hg-core-tile-name ol-thin", {}, [localizeText(core.name)]),
                            el("span", "hg-core-tile-sub", {}, [tagLabel]),
                        ]
                    );
                    noFocus(tile);
                    tile.addEventListener("click", () => {
                        this.previewLockedCore = isSelected ? null : core.id;
                        this.refresh();
                    });
                    lockedGrid.append(tile);
                }
                nodes.push(lockedGrid);
            }
        }

        this.tabBody.replaceChildren(...nodes);
    }

    private renderTemperTab(loadout: CompactLoadout): void {
        const unit =
            this.store.owned && !this.previewLockedCore
                ? account?.cores.find((u) => u.id === this.draftUnit)
                : undefined;
        const coreId: CoreId = this.previewLockedCore ?? unit?.core ?? loadout.core;
        this.tabBody.replaceChildren(
            createTemperPanel({
                coreId,
                unit,
                onActivated: () => {
                    this.options.onUnitChange?.();
                    this.store.syncMode(this.store.owned);
                    this.refresh();
                },
                onJumpToWarp: (targetCore) => {
                    if (this.options.onOpenWarp) this.options.onOpenWarp(targetCore);
                },
            })
        );
    }

    private renderStatsTab(loadout: CompactLoadout, readonly: boolean): void {
        if (this.store.owned) {
            const unit = account!.cores.find((u) => u.id === this.draftUnit);
            const rec = this.target.kind === "saved" ? this.store.getRecordById(this.target.id) : null;
            const sameSavedUnit = Boolean(unit && rec && rec.loadout.unit === unit.id && rec.loadout.core === unit.core);
            this.tabBody.replaceChildren(
                unit
                    ? progressionPanel(
                          unit,
                          loadout.weapons,
                          () => {
                              this.options.onUnitChange?.();
                              this.store.syncMode(true);
                              if (sameSavedUnit && rec) {
                                  const latest = this.store.getRecordById(rec.loadout.id)?.loadout.talents;
                                  if (latest) this.draftTalents = [...latest];
                              }
                              this.refresh();
                          },
                          () => {
                              const zone = this.options.zone?.();
                              return sameSavedUnit && rec && zone?.loadout === rec.loadout.id && !zone.atCheckpoint
                                  ? t("tree.checkpointOnly")
                                  : null;
                          },
                          this.options.zone?.()?.loadout,
                          sameSavedUnit && rec
                              ? { ownedTalents: this.draftTalents, loadoutId: rec.loadout.id }
                              : { ownedTalents: this.draftTalents, onLocalTalents: (next) => this.setTrialTalents(next) }
                      )
                    : el("div", "hg-inline-warn ol-thin", { role: "alert" }, [t("hangar.ownedRequired")])
            );
            return;
        }
        const locked = () => sayInTree(t("hangar.readonlyBanner"));
        const talents = talentPanel(
            { core: loadout.core, level: DEFAULT_TANK_LEVEL, owned: loadout.talents, weapons: loadout.weapons },
            readonly
                ? { buy: locked, remove: locked, reset: locked }
                : {
                      buy: (ids) =>
                          this.setTrialTalents(
                              buyTalent(this.draftTalents, ids[ids.length - 1], this.draftCore, DEFAULT_TANK_LEVEL)
                          ),
                      remove: (ids) => this.setTrialTalents(removeTalent(this.draftTalents, ids[0])),
                      reset: () => this.setTrialTalents([]),
                  }
        );

        this.tabBody.replaceChildren(el("div", "hg-owned-stats", {}, [talents]));
    }

    private jumpToError(err: ValidationError): void {
        this.closeErrorPopover();
        if (err.weaponIndex !== undefined) {
            this.editor.select(err.weaponIndex);
            this.activeTab = "weapons";
            this.refresh();
            return;
        }
        if (err.code === "MISSING_UNIT" || err.code === "UNKNOWN_CORE") {
            this.editor.select(null);
            this.activeTab = "core";
            this.refresh();
            return;
        }
        if (err.code === "INVALID_TALENT") {
            this.editor.select(null);
            this.activeTab = "stats";
            this.refresh();
            return;
        }
        if (err.code === "NAME_INVALID_LENGTH" && this.target.kind === "saved") {
            this.toggleLoadoutMenu(true);
            this.menuRowId = this.target.id;
            this.renamingId = this.target.id;
            this.renderLoadoutMenu();
            return;
        }
        if (err.code === "FP_EXCEEDED" || err.code === "TOO_MANY_MOUNTED_WEAPONS" || err.code === "TOO_MANY_FUNCTION_PIECES") {
            this.activeTab = "weapons";
            this.refresh();
        }
    }

    private makeErrorChip(err: ValidationError, validation?: ValidationResult): HTMLButtonElement {
        const msg =
            err.code === "FP_EXCEEDED" && validation && validation.fpLimit > validation.fpCap
                ? t("loadout.error.FP_EXCEEDED_OVERLOAD", err.params)
                : formatValidationError(err);
        const locatable =
            err.weaponIndex !== undefined ||
            err.code === "INVALID_TALENT" ||
            err.code === "MISSING_UNIT" ||
            err.code === "UNKNOWN_CORE" ||
            err.code === "FP_EXCEEDED" ||
            err.code === "NAME_INVALID_LENGTH";
        const chip = el(
            "button",
            `hg-error-chip ol-thin${locatable ? " is-clickable" : ""}`,
            {
                type: "button",
                "data-error-code": err.code,
                ...(err.weaponIndex !== undefined ? { "data-weapon-index": String(err.weaponIndex) } : {}),
                title: err.weaponIndex !== undefined ? `${msg} — ${t("hangar.errorLocateHint")}` : msg,
            },
            [msg]
        );
        noFocus(chip);
        if (locatable) {
            chip.addEventListener("click", () => this.jumpToError(err));
        }
        return chip;
    }

    private renderFooter(
        loadout: CompactLoadout,
        readonly: boolean,
        validation: ValidationResult,
        savedId?: string
    ): void {
        const { totalFp: used, fpCap: cap, fpLimit, lockedHealth } = validation;
        const exceeds = cap > 0 && used > fpLimit;
        const overloaded = lockedHealth > 0 && !exceeds;
        const shownCap = used > cap && fpLimit > cap ? fpLimit : cap;
        this.fpFill.set(shownCap > 0 ? Math.min(1, used / shownCap) : 1);
        toggleClass(this.fpFill.root, "is-over", exceeds);
        toggleClass(this.fpFill.root, "is-overloaded", overloaded);

        // Flat solid red segment for the overloaded share (no CSS gradient)
        setShown(this.fpOverSeg, overloaded);
        if (overloaded && shownCap > 0) {
            const safeRatio = Math.max(0, Math.min(1, cap / shownCap));
            const endRatio = Math.max(safeRatio, Math.min(1, used / shownCap));
            setStyle(this.fpOverSeg, "--safe", safeRatio.toFixed(4));
            setStyle(this.fpOverSeg, "--end", endRatio.toFixed(4));
        }

        setText(this.fpLabel, t("hangar.firepower", { used, cap: shownCap }));
        setPower(this.powerTag, readonly ? null : this.store.power(loadout.weapons, this.draftUnit));

        const model = tankModel(loadout.weapons);
        setShown(this.modelTag, Boolean(model));
        if (model) {
            setText(this.modelName, localizeText(model.name));
            setKeywordText(this.modelTip, localizeText(model.description), { interactive: true });
        }

        // Middle status: 1 line — errors first (+N popover), else overload, else feedback, else nothing
        if (!validation.valid) {
            const sorted = [...validation.errors].sort(
                (a, b) => (ERROR_PRIORITY[a.code] ?? 99) - (ERROR_PRIORITY[b.code] ?? 99)
            );
            const primaryChip = this.makeErrorChip(sorted[0], validation);
            const rowNodes: HTMLElement[] = [primaryChip];
            if (sorted.length > 1) {
                const moreCount = sorted.length - 1;
                const moreBtn = el(
                    "button",
                    "hg-error-more ol-thin",
                    {
                        type: "button",
                        "aria-expanded": String(this.errorPopoverOpen),
                        title: t("hangar.moreErrorsTitle", { count: sorted.length }),
                    },
                    [t("hangar.moreErrors", { count: moreCount })]
                );
                noFocus(moreBtn);
                moreBtn.addEventListener("click", () => this.toggleErrorPopover());
                rowNodes.push(moreBtn);

                this.errorPopover.replaceChildren(...sorted.map((err) => this.makeErrorChip(err, validation)));
            } else {
                this.closeErrorPopover();
            }
            this.errorsHost.replaceChildren(...rowNodes);
            setShown(this.errorsHost, true);
            setShown(this.overloadEl, false);
            setShown(this.feedbackEl, Boolean(this.feedbackText));
        } else {
            this.closeErrorPopover();
            this.errorsHost.replaceChildren();
            setShown(this.errorsHost, false);

            if (lockedHealth > 0) {
                setText(this.overloadEl, t("hangar.overload", { pct: formatStatValue(lockedHealth * 100) }));
                setShown(this.overloadEl, true);
                setShown(this.feedbackEl, Boolean(this.feedbackText));
            } else {
                setShown(this.overloadEl, false);
                const msg =
                    this.feedbackText ||
                    (this.needsCheckpoint(this.draftUnit) ? t("hangar.checkpointOnly") : "");
                if (!this.feedbackText && msg) {
                    setText(this.feedbackEl, msg);
                    this.feedbackEl.title = msg;
                    this.feedbackEl.dataset.tone = "warn";
                }
                setShown(this.feedbackEl, Boolean(msg));
            }
        }
        this.syncHintSuppression();

        // Right-end primary button: Deploy, or Active non-button status badge (or Copy & Edit for templates)
        if (readonly) {
            setShown(this.activeStatusEl, false);
            setShown(this.footerActionBtn, true);
            this.footerActionBtn.disabled = this.store.owned;
            this.footerActionBtn.title = "";
            this.footerActionBtn.className = "ab ab-green hg-footer-action";
            setText(this.footerActionBtn, t(this.store.owned ? "hangar.ownedRequired" : "hangar.duplicateAndEdit"));
        } else {
            const zone = this.options.zone?.();
            const isCurrent =
                savedId !== undefined && savedId === this.getActiveId() && (!zone || this.draftUnit === zone.unit);
            const blockedByInvalid = !validation.valid;
            const saveTakesPrimary = this.isDirty() && validation.valid;
            setShown(this.activeStatusEl, isCurrent);
            setShown(this.footerActionBtn, !isCurrent);
            this.footerActionBtn.disabled = isCurrent || blockedByInvalid || this.needsCheckpoint(this.draftUnit);
            this.footerActionBtn.title = blockedByInvalid ? t("hangar.setActiveBlockedInvalid") : "";
            this.footerActionBtn.className = `ab ${saveTakesPrimary ? "ab-gray" : "ab-green"} hg-footer-action`;
            setText(this.footerActionBtn, t("hangar.setActive"));
        }
    }
}
