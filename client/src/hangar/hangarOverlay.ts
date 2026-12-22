import { account, errorText } from "../account";
import {
    buildStatSegments,
    buildTalentPicker,
    progressFor,
    progressionPanel,
    resetOwnedStatsUi,
} from "./progression";
import { talentNode, unlockedTalents } from "../../../shared/src";
import { levelCap } from "../../../shared/src";
import {
    CORES,
    CORE_BY_ID,
    CodecError,
    LOADOUT_NAME_MAX_LENGTH,
    MAX_MOUNTED_WEAPONS,
    SKILL_TRIGGER_LABELS,
    STAT_COUNT,
    STAT_POINTS_TOTAL,
    STAT_PRESETS,
    WEAPONS,
    WEAPON_BY_ID,
    WEIGHT_CLASS_LABELS,
    applyStatPreset,
    computeTankStats,
    computeWeaponStats,
    decodeExportCode,
    encodeExportCode,
    formatSkillDescription,
    loadoutFP,
    weaponRarityFP,
    type CompactLoadout,
    type CoreId,
    type Loadout,
    type LoadoutWeapon,
    type StatPresetId,
    type StatTuple,
    type ValidationError,
    type ValidationResult,
    type WeaponId,
    RARITIES,
    type Rarity,
} from "../../../shared/src";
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
import type { ColorPalette } from "../render/colors";
import type { TankSpriteCache } from "../render/geometry";
import { el, noFocus, setShown, setStyle, setText, shade, toggleClass } from "../ui/arena/dom";
import { TankCanvas } from "../ui/arena/tankCanvas";
import { BarFill } from "../ui/components/bar";
import { rarityTextColor } from "../ui/components/barrelCell";
import { createPowerTag, powerTag, setPower } from "../ui/components/powerTag";
import { HangarCanvasEditor, type CanvasDragMode, type HandleTooltipInfo } from "./canvasEditor";
import { WeaponEditorModel, getWeaponLayer, weaponsEqual, type LayerDirection } from "./editorModel";
import { LoadoutLimitError } from "./repository";
import { LoadoutStore, loadoutToPreviewBuild } from "./store";

type HangarTab = "core" | "weapons" | "stats";
type MobileHangarPanel = "loadouts" | HangarTab;

type HangarTarget =
    | { readonly kind: "saved"; readonly id: string }
    | { readonly kind: "template"; readonly templateId: string };

const ALL_RARITIES = RARITIES.map(r => r.id);
/** Cards take their border from this; without weapons they keep the neutral one. */
const rarityVar = (id: number) => RARITIES[id] ? `--rarity:${RARITIES[id].color}` : undefined;
const rarityName = (id: Rarity) => RARITIES[id] ? localizeText(RARITIES[id].name) : String(id);

function isTextInputElement(node: EventTarget | null): boolean {
    if (!(node instanceof HTMLElement)) return false;
    const tag = node.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || node.isContentEditable;
}

function fmtNum(n: number, digits = 1): string {
    const fixed = n.toFixed(digits);
    return digits > 0 ? fixed.replace(/\.0+$/, "") : fixed;
}

function statsEqual(a: readonly number[], b: readonly number[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

export interface HangarOverlayOptions {
    isConsoleOpen: () => boolean;
    onOpenChange?: (open: boolean) => void;
    onTestDrive?: (loadout: CompactLoadout) => void;
    /** A tank is in the game that takes a new loadout at once: in the sandbox or an Expedition. */
    isLive?: () => boolean;
    onLive?: (loadout: Loadout) => void;
    /** What the player has in the Expedition, or null outside one. */
    zone?: () => HangarZone | null;
    /** An upgrade, a stat point or a talent has changed a core unit. */
    onUnitChange?: () => void;
}

export interface HangarZone {
    /** The loadout and the core unit in the field. Another unit may take the field only at a checkpoint. */
    readonly loadout: string;
    readonly unit: string;
    readonly atCheckpoint: boolean;
}

/**
 * Full-screen DOM hangar overlay matching docs/plan/06-ui.md:
 * - Left: My Loadouts (max 50) + Read-only Recommended Templates (12)
 * - Center: Interactive weapon-mounting canvas editor (15° dial, footprint arcs, drag mount/aim, symmetry, undo/redo)
 * - Right: Core (read-only), Weapons (17-weapon catalog grid, rarity & angle editor, live stats.ts readout), Stats (read-only)
 * - Footer: Firepower progress bar (red when exceeded), clickable validation error chips, save gating
 */
export class HangarOverlay {
    public readonly root: HTMLElement;
    public readonly editor = new WeaponEditorModel();
    public readonly canvasEditor: HangarCanvasEditor;

    private isOpenState = false;
    private target: HangarTarget = { kind: "template", templateId: "template:tick" };
    private activeTab: HangarTab = "weapons";
    private mobilePanel: MobileHangarPanel = "weapons";
    private readonly coarseQuery = typeof window !== "undefined" ? window.matchMedia("(pointer: coarse)") : null;
    private addRarity: Rarity = 2;
    private draftCore: CoreId = "tick";
    private draftUnit?: string | null;
    private draftTalents: string[] = [];
    private openTrialTalentNodeId: string | null = null;
    private readonly convertBtn = el("button", "ab ab-green hg-convert", { type: "button" });
    private draftStats: StatTuple = [2, 4, 2, 4, 6, 6, 6, 3];
    private pendingUnsavedAction: (() => void) | null = null;
    private saving = false;
    private deleting = false;
    /** The hangar was closed in the middle of changes, which wait for the next opening. */
    private kept = false;
    private zoneKey = "";
    private pressed = false;
    private stale = false;
    private feedbackText = "";
    private lastDpr = 1;

    private readonly backBtn: HTMLButtonElement;
    private readonly titleEl: HTMLElement;
    private readonly nameLabel: HTMLElement;
    private readonly nameInput: HTMLInputElement;
    private readonly saveBtn: HTMLButtonElement;
    private readonly exportBtn: HTMLButtonElement;
    private readonly dupBtn: HTMLButtonElement;
    private readonly delBtn: HTMLButtonElement;
    private readonly copyEditTopBtn: HTMLButtonElement;
    private readonly roTopBadge: HTMLElement;

    private readonly unsavedBar: HTMLElement;
    private readonly unsavedPromptEl: HTMLElement;
    private readonly saveCloseBtn: HTMLButtonElement;
    private readonly discardBtn: HTMLButtonElement;
    private readonly keepEditingBtn: HTMLButtonElement;
    private unsavedPrompt: MessageKey = "hangar.unsavedPrompt";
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
    private readonly myTitle: HTMLElement;
    private readonly newBtn: HTMLButtonElement;
    private readonly importBtn: HTMLButtonElement;
    private readonly myList: HTMLElement;
    private readonly tplTitle: HTMLElement;
    private readonly tplList: HTMLElement;

    private readonly bodyEl: HTMLElement;
    private readonly mobileNav: HTMLElement;
    private readonly mobileTabButtons = new Map<MobileHangarPanel, HTMLButtonElement>();
    private readonly zoomResetBtn: HTMLButtonElement;
    private readonly angleTooltipEl: HTMLElement;
    private readonly previewNameOverlay: HTMLElement;
    private readonly symBtn: HTMLButtonElement;
    private readonly undoBtn: HTMLButtonElement;
    private readonly redoBtn: HTMLButtonElement;
    private readonly readoutEl: HTMLElement;
    private readonly previewCaption: HTMLElement;

    private readonly tabButtons = new Map<HangarTab, HTMLButtonElement>();
    private readonly tabBody: HTMLElement;

    private readonly fpFill = new BarFill();
    private readonly fpLabel: HTMLElement;
    private readonly powerTag: HTMLElement;
    private readonly errorsListEl: HTMLElement;
    private readonly feedbackEl: HTMLElement;
    private readonly testDriveBtn: HTMLButtonElement;
    private readonly footerActionBtn: HTMLButtonElement;

    private readonly miniCanvases = new Map<string, TankCanvas>();
    private readonly catalogIconCanvases = new Map<string, TankCanvas>();
    private readonly coreIconCanvases = new Map<CoreId, TankCanvas>();
    private mountInputRef: HTMLInputElement | null = null;
    private aimInputRef: HTMLInputElement | null = null;

    public constructor(
        private readonly store: LoadoutStore,
        private readonly sprites: TankSpriteCache,
        private readonly palette: ColorPalette,
        private readonly options: HangarOverlayOptions
    ) {
        // Top bar
        this.backBtn = el("button", "ab ab-gray hg-back", { type: "button", "aria-label": t("hangar.back") }, [
            t("hangar.back"),
        ]);
        noFocus(this.backBtn);
        this.backBtn.addEventListener("click", () => this.requestClose());

        this.titleEl = el("h2", "hg-title ol", {}, [t("hangar.title")]);

        this.nameLabel = el("label", "hg-name-label ol", { for: "hangar-loadout-name" }, [t("hangar.nameLabel")]);
        this.nameInput = el("input", "hg-name-input", {
            id: "hangar-loadout-name",
            type: "text",
            maxlength: LOADOUT_NAME_MAX_LENGTH,
            placeholder: t("hangar.namePlaceholder"),
            "aria-label": t("hangar.nameLabel"),
            autocomplete: "off",
            spellcheck: "false",
        });
        this.nameInput.addEventListener("input", () => {
            if (this.target.kind !== "saved") return;
            this.setFeedback("", "");
            const draft = this.getDraftLoadout();
            if (draft) {
                const validation = this.store.validate(draft.loadout, this.draftUnit);
                this.updateActionButtons(validation);
                this.renderFooter(draft.loadout, draft.readonly, validation, draft.id);
            }
        });
        this.nameInput.addEventListener("keydown", (e) => {
            if (e.code === "Enter" && !e.isComposing && e.keyCode !== 229 && !e.repeat) {
                e.preventDefault();
                void this.handleSaveDraft();
            }
        });
        const nameGroup = el("div", "hg-name-group", {}, [this.nameLabel, this.nameInput]);

        this.saveBtn = el("button", "ab ab-green hg-save", { type: "button" }, [t("hangar.save")]);
        noFocus(this.saveBtn);
        this.saveBtn.addEventListener("click", () => void this.handleSaveDraft());

        this.exportBtn = el("button", "ab ab-gray hg-export", { type: "button" }, [t("hangar.export")]);
        noFocus(this.exportBtn);
        this.exportBtn.addEventListener("click", () => void this.handleExportCurrent());

        this.dupBtn = el("button", "ab ab-blue hg-dup", { type: "button" }, [t("hangar.duplicate")]);
        noFocus(this.dupBtn);
        this.dupBtn.addEventListener("click", () => void this.handleDuplicateCurrent());

        this.delBtn = el("button", "ab ab-red hg-del", { type: "button" }, [t("hangar.delete")]);
        noFocus(this.delBtn);
        this.delBtn.addEventListener("click", () => void this.handleDeleteCurrent());

        this.roTopBadge = el("span", "hg-badge hg-badge-ro ol", {}, [t("hangar.badgeReadonly")]);
        this.copyEditTopBtn = el("button", "ab ab-green hg-copy-edit", { type: "button" }, [
            t("hangar.duplicateAndEdit"),
        ]);
        noFocus(this.copyEditTopBtn);
        this.copyEditTopBtn.addEventListener("click", () => void this.handleDuplicateCurrent());

        const topActions = el("div", "hg-top-actions", {}, [
            this.roTopBadge,
            this.copyEditTopBtn,
            this.saveBtn,
            this.exportBtn,
            this.dupBtn,
            this.delBtn,
        ]);
        const topBar = el("header", "hg-top", {}, [this.backBtn, this.titleEl, nameGroup, topActions]);

        // Unsaved changes confirmation strip
        this.saveCloseBtn = el("button", "ab ab-green hg-btn-sm hg-save-close", { type: "button" }, [
            t("hangar.saveAndClose"),
        ]);
        noFocus(this.saveCloseBtn);
        this.saveCloseBtn.addEventListener("click", () => void this.resolveUnsaved(true));
        this.discardBtn = el("button", "ab ab-red hg-btn-sm hg-discard", { type: "button" }, [
            t("hangar.discardChanges"),
        ]);
        noFocus(this.discardBtn);
        this.discardBtn.addEventListener("click", () => void this.resolveUnsaved(false));
        this.keepEditingBtn = el("button", "ab ab-gray hg-btn-sm hg-keep-editing", { type: "button" }, [
            t("hangar.keepEditing"),
        ]);
        noFocus(this.keepEditingBtn);
        this.keepEditingBtn.addEventListener("click", () => {
            this.pendingUnsavedAction = null;
            this.unsavedBar.hidden = true;
        });
        this.unsavedPromptEl = el("span", "ol", {}, [t("hangar.unsavedPrompt")]);
        this.unsavedBar = el("div", "hg-unsaved", { role: "alert" }, [
            this.unsavedPromptEl,
            el("div", "hg-unsaved-actions", {}, [this.saveCloseBtn, this.discardBtn, this.keepEditingBtn]),
        ]);
        this.unsavedBar.hidden = true;

        // Manual export fallback strip (shown when Clipboard API is unavailable or denied)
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
        this.exportPanel = el("div", "hg-code-panel hg-export-panel", { role: "region", "aria-label": t("hangar.exportCodeLabel") }, [
            this.exportHintEl,
            this.exportCodeInput,
            this.exportCloseBtn,
        ]);
        this.exportPanel.hidden = true;

        // Import strip (paste CT2- code -> decode -> save as new loadout, red-highlighting issues without dropping)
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
        this.importErrorEl = el("div", "hg-import-error ol-thin", { role: "alert" });
        this.importErrorEl.hidden = true;
        this.importHintEl = el("span", "hg-code-hint ol-thin", {}, [t("hangar.importTitle")]);
        this.importPanel = el("div", "hg-code-panel hg-import-panel", { role: "region", "aria-label": t("hangar.importTitle") }, [
            el("div", "hg-import-row", {}, [
                this.importHintEl,
                this.importInput,
                this.importConfirmBtn,
                this.importCancelBtn,
            ]),
            this.importErrorEl,
        ]);
        this.importPanel.hidden = true;

        // Left sidebar
        this.myTitle = el("div", "hg-sec-title ol");
        this.newBtn = el("button", "ab ab-green hg-btn-sm hg-new-btn", { type: "button" }, [t("hangar.newLoadout")]);
        noFocus(this.newBtn);
        this.newBtn.addEventListener("click", () => void this.handleCreateNew());
        this.importBtn = el("button", "ab ab-blue hg-btn-sm hg-import-btn", { type: "button" }, [t("hangar.import")]);
        noFocus(this.importBtn);
        this.importBtn.addEventListener("click", () => this.requestOpenImport());
        const myHead = el("div", "hg-sec-head", {}, [
            this.myTitle,
            el("div", "hg-sec-actions", {}, [this.newBtn, this.importBtn]),
        ]);
        this.myList = el("div", "hg-list hg-my-list", { role: "listbox", "aria-label": t("hangar.title") });

        this.tplTitle = el("div", "hg-sec-title ol");
        const tplHead = el("div", "hg-sec-head hg-sec-head-tpl", {}, [this.tplTitle]);
        this.tplList = el("div", "hg-list hg-tpl-list", {
            role: "listbox",
            "aria-label": t("hangar.recommendedLoadouts", { count: this.store.templates.length }),
        });

        const sidebar = el("aside", "hg-sidebar", {}, [myHead, this.myList, tplHead, this.tplList]);

        // Center interactive editing stage
        this.previewNameOverlay = el("div", "hg-preview-name ol");

        this.symBtn = el("button", "ab ab-blue hg-tool-btn hg-sym-btn", {
            type: "button",
            "aria-pressed": "true",
        });
        noFocus(this.symBtn);
        this.symBtn.addEventListener("click", () => {
            this.editor.setSymmetry(!this.editor.isSymmetryEnabled());
            this.refresh();
        });

        this.undoBtn = el(
            "button",
            "ab ab-gray hg-tool-btn hg-undo-btn",
            { type: "button", title: `${t("hangar.undo")} (Ctrl+Z)` },
            [t("hangar.undo")]
        );
        noFocus(this.undoBtn);
        this.undoBtn.addEventListener("click", () => this.handleUndo());

        this.redoBtn = el(
            "button",
            "ab ab-gray hg-tool-btn hg-redo-btn",
            { type: "button", title: `${t("hangar.redo")} (Ctrl+Y)` },
            [t("hangar.redo")]
        );
        noFocus(this.redoBtn);
        this.redoBtn.addEventListener("click", () => this.handleRedo());

        const stageTools = el("div", "hg-stage-tools", {}, [this.symBtn, this.undoBtn, this.redoBtn]);
        const stageHead = el("div", "hg-stage-head", {}, [this.previewNameOverlay, stageTools]);

        this.canvasEditor = new HangarCanvasEditor(this.palette, {
            onSelect: (index) => {
                this.editor.select(index);
                if (index !== null) {
                    if (this.activeTab !== "weapons") this.activeTab = "weapons";
                    this.setMobilePanel("weapons", false);
                }
                this.refresh();
            },
            onDragStart: (index, _mode) => {
                this.setFeedback("", "");
                this.editor.beginDrag(index);
                this.syncLiveDragUI();
            },
            onDragMove: (index, mode: CanvasDragMode, rawDeg, fine) => {
                const changed =
                    mode === "mount"
                        ? this.editor.dragMount(index, rawDeg, fine)
                        : this.editor.dragAim(index, rawDeg, fine);
                if (changed) {
                    this.syncLiveDragUI();
                }
            },
            onDragEnd: () => {
                this.editor.endDrag();
                this.refresh();
            },
            onDragCancel: () => {
                this.editor.cancelDrag();
                this.refresh();
            },
            onZoomChange: (zoom) => {
                this.syncZoomResetPill(zoom);
            },
            onHandleTooltip: (tip) => {
                this.renderHandleTooltip(tip);
            },
        });

        this.zoomResetBtn = el(
            "button",
            "ab ab-gray hg-zoom-pill",
            { type: "button", "data-zoom-reset": "true", "aria-label": t("hangar.zoomReset", { zoom: "1.0" }) },
            ["1.0× ↺"]
        );
        this.zoomResetBtn.hidden = true;
        noFocus(this.zoomResetBtn);
        this.zoomResetBtn.addEventListener("click", () => this.canvasEditor.resetZoom());

        this.angleTooltipEl = el("div", "hg-angle-tooltip ol-thin", {
            role: "status",
            "aria-live": "polite",
            "data-angle-tooltip": "true",
        });
        this.angleTooltipEl.hidden = true;

        const canvasWrap = el("div", "hg-canvas-wrap", {}, [
            this.canvasEditor.el,
            this.zoomResetBtn,
            this.angleTooltipEl,
        ]);
        this.readoutEl = el("div", "hg-readout ol-thin");
        this.previewCaption = el("div", "hg-preview-caption ol");
        const stageFoot = el("div", "hg-stage-foot", {}, [this.readoutEl, this.previewCaption]);

        const previewFrame = el("div", "hg-preview-frame", {}, [stageHead, canvasWrap, stageFoot]);
        const stage = el("div", "hg-stage", {}, [previewFrame]);

        // Right inspector panel
        const tabsBar = el("div", "hg-tabs", { role: "tablist" });
        const tabDefs: readonly [HangarTab, MessageKey][] = [
            ["core", "hangar.tabCore"],
            ["weapons", "hangar.tabWeapons"],
            ["stats", "hangar.tabStats"],
        ];
        for (const [tabId, labelKey] of tabDefs) {
            const btn = el(
                "button",
                "ab ab-gray hg-tab",
                {
                    type: "button",
                    role: "tab",
                    "data-tab": tabId,
                    "aria-selected": String(tabId === this.activeTab),
                },
                [t(labelKey)]
            );
            noFocus(btn);
            btn.addEventListener("click", () => {
                if (this.activeTab === tabId) return;
                this.activeTab = tabId;
                this.renderInspector();
            });
            tabsBar.append(btn);
            this.tabButtons.set(tabId, btn);
        }
        this.tabBody = el("div", "hg-tab-body");
        const inspector = el("aside", "hg-inspector", {}, [tabsBar, this.tabBody]);

        // Mobile stacked section tab switcher (Loadouts | Core | Weapons | Stats)
        this.mobileNav = el("div", "hg-mobile-nav", {
            role: "tablist",
            "data-mobile-nav": "true",
            "aria-label": t("hangar.mobileNavLabel"),
        });
        const mobileTabs: readonly [MobileHangarPanel, MessageKey][] = [
            ["loadouts", "hangar.mobileTabLoadouts"],
            ["core", "hangar.tabCore"],
            ["weapons", "hangar.tabWeapons"],
            ["stats", "hangar.tabStats"],
        ];
        for (const [panelId, labelKey] of mobileTabs) {
            const btn = el(
                "button",
                `ab ${panelId === this.mobilePanel ? "ab-blue is-active" : "ab-gray"} hg-mobile-tab`,
                {
                    type: "button",
                    role: "tab",
                    "data-mobile-tab": panelId,
                    "aria-selected": String(panelId === this.mobilePanel),
                },
                [t(labelKey)]
            );
            noFocus(btn);
            btn.addEventListener("click", () => this.setMobilePanel(panelId, true));
            this.mobileTabButtons.set(panelId, btn);
            this.mobileNav.append(btn);
        }

        this.bodyEl = el("div", "hg-body", { "data-mobile-panel": this.mobilePanel }, [
            sidebar,
            stage,
            this.mobileNav,
            inspector,
        ]);
        const body = this.bodyEl;

        // Bottom footer
        this.fpLabel = el("span", "ol");
        const fpMeter = el("div", "hg-fp", {}, [this.fpFill.root, this.fpLabel]);

        this.errorsListEl = el("div", "hg-errors", { role: "alert" });
        this.feedbackEl = el("div", "hg-feedback ol", { role: "status", "aria-live": "polite" });
        const footerMid = el("div", "hg-footer-mid", {}, [this.errorsListEl, this.feedbackEl]);

        this.testDriveBtn = el(
            "button",
            "ab ab-green hg-test-drive",
            { type: "button", "data-hangar-action": "test-drive" },
            [t("hangar.testDrive")]
        );
        noFocus(this.testDriveBtn);
        this.testDriveBtn.addEventListener("click", () => void this.handleTestDrive());

        this.footerActionBtn = el("button", "ab ab-blue hg-footer-action", { type: "button" });
        noFocus(this.footerActionBtn);
        this.footerActionBtn.addEventListener("click", () => void this.handleFooterAction());

        this.convertBtn.onclick = async () => {
            const source = this.getDraftLoadout()?.loadout;
            if (!source || !account || this.store.owned) return;
            this.convertBtn.disabled = true;
            try {
                const unit = account.cores.filter(u => u.core === source.core).sort((a,b) => b.level - a.level)[0];
                const result = await this.store.saveOwned(source, unit?.id ?? null);
                this.setFeedback([t("hangar.converted"), ...result.errors.map(formatValidationError)].join(" · "),
                    result.errors.length ? "warn" : "ok");
            } catch (err) { this.showError(err); }
            finally { this.convertBtn.disabled = false; }
        };
        const footerActions = el("div", "hg-footer-actions", {}, [this.convertBtn, this.testDriveBtn, this.footerActionBtn]);
        this.powerTag = createPowerTag("hg-power", true);
        const footer = el("footer", "hg-footer", {}, [fpMeter, this.powerTag, footerMid, footerActions]);

        const shell = el("div", "ap hg-shell", {}, [
            topBar,
            this.unsavedBar,
            this.exportPanel,
            this.importPanel,
            body,
            footer,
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
            [shell]
        );
        this.root.inert = true;
        // Buttons leave the focus where it is, so a typed angle has not been taken over when they are clicked. Pressing
        // the canvas selects a weapon and replaces the field.
        this.root.addEventListener("click", this.commitAngles, true);
        canvasWrap.addEventListener("pointerdown", this.commitAngles, true);

        this.root.addEventListener("pointerdown", () => { this.pressed = true; }, true);
        const release = () => {
            this.pressed = false;
            this.catchUp();
        };
        window.addEventListener("pointerup", release, true);
        window.addEventListener("pointercancel", release, true);
        this.tabBody.addEventListener("focusout", () => this.catchUp());

        this.store.subscribe(() => {
            if (!this.isOpenState) return;
            if (this.target.kind === "saved" && !this.store.getRecordById(this.target.id)) this.syncDraftFromTarget();
            this.refreshWhenIdle();
        });

        window.addEventListener("keydown", this.onWindowKeyDown);
    }

    public get isOpen(): boolean {
        return this.isOpenState;
    }

    public applyLocale(): void {
        setText(this.backBtn, t("hangar.back"));
        this.backBtn.setAttribute("aria-label", t("hangar.back"));
        setText(this.titleEl, t("hangar.title"));
        setText(this.nameLabel, t("hangar.nameLabel"));
        this.nameInput.placeholder = t("hangar.namePlaceholder");
        this.nameInput.setAttribute("aria-label", t("hangar.nameLabel"));
        setText(this.saveBtn, t("hangar.save"));
        setText(this.exportBtn, t("hangar.export"));
        setText(this.dupBtn, t("hangar.duplicate"));
        setText(this.delBtn, t("hangar.delete"));
        setText(this.roTopBadge, t("hangar.badgeReadonly"));
        setText(this.copyEditTopBtn, t("hangar.duplicateAndEdit"));
        setText(this.unsavedPromptEl, t(this.unsavedPrompt));
        setText(this.keepEditingBtn, t("hangar.keepEditing"));
        setText(this.saveCloseBtn, t("hangar.saveAndClose"));
        setText(this.discardBtn, t("hangar.discardChanges"));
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
        setText(this.newBtn, t("hangar.newLoadout"));
        setText(this.importBtn, t("hangar.import"));
        this.myList.setAttribute("aria-label", t("hangar.title"));
        this.tplList.setAttribute("aria-label", t("hangar.recommendedLoadouts", { count: this.store.templates.length }));
        setText(this.undoBtn, t("hangar.undo"));
        this.undoBtn.title = `${t("hangar.undo")} (Ctrl+Z)`;
        setText(this.redoBtn, t("hangar.redo"));
        this.redoBtn.title = `${t("hangar.redo")} (Ctrl+Y)`;
        setText(this.testDriveBtn, t("hangar.testDrive"));
        this.root.setAttribute("aria-label", t("hangar.title"));
        this.canvasEditor.el.setAttribute("aria-label", t("hangar.title"));
        const tabLabels: Record<HangarTab, MessageKey> = {
            core: "hangar.tabCore",
            weapons: "hangar.tabWeapons",
            stats: "hangar.tabStats",
        };
        for (const [tabId, btn] of this.tabButtons) {
            setText(btn, t(tabLabels[tabId]));
        }
        const mobileLabels: Record<MobileHangarPanel, MessageKey> = {
            loadouts: "hangar.mobileTabLoadouts",
            core: "hangar.tabCore",
            weapons: "hangar.tabWeapons",
            stats: "hangar.tabStats",
        };
        this.mobileNav.setAttribute("aria-label", t("hangar.mobileNavLabel"));
        for (const [panelId, btn] of this.mobileTabButtons) {
            setText(btn, t(mobileLabels[panelId]));
        }
        this.syncZoomResetPill(this.canvasEditor.getZoom());
        if (this.target.kind === "template") {
            const stored = this.getStoredTarget();
            if (stored) this.nameInput.value = stored.loadout.name;
        }
        if (this.isOpenState) {
            this.refresh();
        }
    }

    private setMobilePanel(panel: MobileHangarPanel, rerender = true): void {
        this.mobilePanel = panel;
        this.bodyEl.dataset.mobilePanel = panel;
        if (panel !== "loadouts") {
            this.activeTab = panel;
        }
        for (const [id, btn] of this.mobileTabButtons) {
            const active = id === panel;
            btn.setAttribute("aria-selected", String(active));
            btn.className = `ab ${active ? "ab-blue is-active" : "ab-gray"} hg-mobile-tab`;
        }
        if (rerender && panel !== "loadouts") {
            this.renderInspector();
        }
    }

    private syncZoomResetPill(zoom: number): void {
        const isDefault = Math.abs(zoom - 1) < 0.02;
        this.zoomResetBtn.hidden = isDefault;
        if (!isDefault) {
            const label = zoom.toFixed(1);
            setText(this.zoomResetBtn, `${label}× ↺`);
            this.zoomResetBtn.setAttribute("aria-label", t("hangar.zoomReset", { zoom: label }));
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
        if (tip.aimDeg !== undefined) {
            this.angleTooltipEl.dataset.aimDeg = String(tip.aimDeg);
        } else {
            delete this.angleTooltipEl.dataset.aimDeg;
        }
        const wrap = this.angleTooltipEl.parentElement;
        const w = wrap ? wrap.clientWidth : 320;
        const h = wrap ? wrap.clientHeight : 240;
        const x = Math.max(56, Math.min(w - 56, tip.canvasX));
        const y = Math.max(30, Math.min(h - 14, tip.canvasY - 24));
        setStyle(this.angleTooltipEl, "left", `${Math.round(x)}px`);
        setStyle(this.angleTooltipEl, "top", `${Math.round(y)}px`);
        this.angleTooltipEl.hidden = false;
    }

    public open(dpr = window.devicePixelRatio || 1): void {
        if (this.isOpenState) return;
        this.lastDpr = dpr;
        this.isOpenState = true;
        this.addRarity = this.store.owned ? 0 : 2;
        this.activeTab = "weapons";
        this.openTrialTalentNodeId = null;
        resetOwnedStatsUi();
        this.setMobilePanel("weapons", false);
        this.canvasEditor.resetZoom();
        this.renderHandleTooltip(null);
        this.pendingUnsavedAction = null;
        this.unsavedBar.hidden = true;
        this.closeCodePanels();
        this.setFeedback("", "");

        const kept = this.kept && this.isDirty();
        this.kept = false;
        if (kept) {
            this.setFeedback(t("hangar.changesKept"), "warn");
        } else {
            const activeId = this.getActiveId();
            this.target =
                activeId && this.store.getRecordById(activeId)
                    ? { kind: "saved", id: activeId }
                    : { kind: "template", templateId: "template:tick" };
            this.syncDraftFromTarget();
        }

        this.root.inert = false;
        toggleClass(this.root, "is-on", true);
        this.refresh();
        this.options.onOpenChange?.(true);
    }

    public closeNow(): void {
        if (!this.isOpenState) return;
        this.commitAngles();
        this.canvasEditor.cancelActiveDrag();
        this.canvasEditor.resetZoom();
        this.renderHandleTooltip(null);
        this.editor.cancelDrag();
        this.kept = this.isDirty();
        this.isOpenState = false;
        this.pendingUnsavedAction = null;
        this.unsavedBar.hidden = true;
        this.closeCodePanels();
        toggleClass(this.root, "is-on", false);
        this.root.inert = true;
        const active = document.activeElement;
        if (active instanceof HTMLElement && this.root.contains(active)) active.blur();
        this.options.onOpenChange?.(false);
    }

    public requestClose(): void {
        if (!this.isOpenState) return;
        this.commitAngles();
        if (this.isDirty()) this.askUnsaved(() => this.closeNow());
        else this.closeNow();
    }

    /** Runs the action once the player has saved or given up the changes; until then they go on editing. */
    private askUnsaved(action: () => void, prompt: MessageKey = "hangar.unsavedPrompt"): void {
        this.pendingUnsavedAction = action;
        this.unsavedPrompt = prompt;
        setText(this.unsavedPromptEl, t(prompt));
        this.unsavedBar.hidden = false;
    }

    /** Each frame: draws again for another pixel ratio, or when the zone allows something else than before. */
    public update(dpr: number): void {
        const zone = this.isOpenState && this.options.zone?.();
        const zoneKey = zone ? `${zone.loadout} ${zone.unit} ${zone.atCheckpoint}` : "";
        if (Math.abs(dpr - this.lastDpr) <= 0.01 && zoneKey === this.zoneKey) return;
        this.lastDpr = dpr;
        this.zoneKey = zoneKey;
        if (this.isOpenState) this.refreshWhenIdle();
    }

    /** Draws news from outside, but never under a press or a drag, or while a number is being typed. */
    private refreshWhenIdle(): void {
        const field = document.activeElement;
        this.stale = this.pressed || (isTextInputElement(field) && this.tabBody.contains(field));
        if (!this.stale && this.isOpenState) this.refresh();
    }

    /** After the click that follows a release, or the focus has moved. */
    private catchUp(): void {
        if (this.stale) window.setTimeout(() => { if (this.stale) this.refreshWhenIdle(); }, 100);
    }

    /** The loadout in the field, or the one for the next spawn. */
    private getActiveId(): string | null {
        return this.options.zone?.()?.loadout ?? this.store.getSelectedId();
    }

    /** Whether the tank in the zone has to be at a checkpoint to take this core unit, and is not. */
    private needsCheckpoint(unit?: string | null): boolean {
        const zone = this.options.zone?.();
        return Boolean(zone && !zone.atCheckpoint && unit !== zone.unit);
    }

    /** Takes over an angle that is still being typed, as leaving its field would. */
    private readonly commitAngles = (e?: Event): void => {
        const field = document.activeElement;
        if (!field || field === e?.target || (field !== this.mountInputRef && field !== this.aimInputRef)) return;
        field.dispatchEvent(new Event("change"));
    };

    private readonly onWindowKeyDown = (e: KeyboardEvent): void => {
        if (!this.isOpenState || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (this.options.isConsoleOpen()) return;

        if (e.code === "Escape" || e.key === "Escape") {
            e.preventDefault();
            if (!this.importPanel.hidden || !this.exportPanel.hidden) {
                this.closeCodePanels();
                return;
            }
            if (this.canvasEditor.isDragging) {
                this.canvasEditor.cancelActiveDrag();
                this.editor.cancelDrag();
                this.refresh();
                return;
            }
            this.requestClose();
            return;
        }

        // Never hijack typing or editing keys inside text/number inputs
        if (isTextInputElement(e.target) || isTextInputElement(document.activeElement)) return;
        if (this.target.kind !== "saved") return;

        const mod = e.ctrlKey || e.metaKey;

        // Stats tab shortcuts: 1-8 add stat point, Shift+1-8 remove stat point (scoped strictly to Stats tab)
        if (this.activeTab === "stats" && !mod && !e.altKey) {
            const digitMatch = /^Digit([1-8])$/.exec(e.code);
            if (digitMatch) {
                e.preventDefault();
                const statIndex = Number(digitMatch[1]) - 1;
                this.handleStepStat(statIndex, e.shiftKey ? -1 : 1);
                return;
            }
        }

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

    /** The account may also hit the limit through another tab, which only the server notices. */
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
        // An invalid loadout hides the empty line until the next refresh
        if (text) this.feedbackEl.hidden = false;
        if (this.feedbackEl.dataset.tone !== tone) this.feedbackEl.dataset.tone = tone;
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
                    stats: [...stored.loadout.stats] as StatTuple,
                },
                readonly: true,
            };
        }
        return {
            loadout: {
                core: this.draftCore,
                talents: this.draftTalents,
                name: this.nameInput.value,
                weapons: this.editor.cloneWeapons(),
                stats: [...this.draftStats] as StatTuple,
            },
            readonly: false,
            id: stored.id,
        };
    }

    private isDirty(): boolean {
        if (this.target.kind !== "saved") return false;
        const rec = this.store.getRecordById(this.target.id);
        if (!rec) return false;
        if (this.nameInput.value.trim() !== rec.loadout.name) return true;
        if (this.draftCore !== rec.loadout.core) return true;
        if (this.draftUnit !== rec.loadout.unit) return true;
        if (this.draftTalents.join() !== (rec.loadout.talents ?? []).join()) return true;
        if (!this.store.owned && !statsEqual(this.draftStats, rec.loadout.stats)) return true;
        return !weaponsEqual(this.editor.getWeapons(), rec.loadout.weapons);
    }

    private syncDraftFromTarget(): void {
        const stored = this.getStoredTarget();
        if (!stored) return;
        this.nameInput.value = stored.loadout.name;
        this.nameInput.readOnly = stored.readonly;
        this.nameInput.disabled = stored.readonly;
        this.draftCore = stored.loadout.core;
        this.draftTalents = [...(stored.loadout.talents ?? [])];
        this.openTrialTalentNodeId = null;
        this.draftUnit = (stored.loadout as Loadout).unit;
        this.draftStats = [...stored.loadout.stats] as StatTuple;
        this.editor.load(stored.loadout.weapons, null);
        this.canvasEditor.resetZoom();
        this.renderHandleTooltip(null);
        this.unsavedBar.hidden = true;
        this.pendingUnsavedAction = null;
        this.closeCodePanels();
    }

    private switchTarget(next: HangarTarget): void {
        if (
            (next.kind === "saved" && this.target.kind === "saved" && next.id === this.target.id) ||
            (next.kind === "template" && this.target.kind === "template" && next.templateId === this.target.templateId)
        ) {
            return;
        }
        const apply = () => {
            this.target = next;
            this.setFeedback("", "");
            this.syncDraftFromTarget();
            this.refresh();
        };
        if (this.isDirty()) this.askUnsaved(apply);
        else apply();
    }

    private async resolveUnsaved(saveFirst: boolean): Promise<void> {
        const action = this.pendingUnsavedAction;
        if (saveFirst) {
            const ok = await this.handleSaveDraft();
            if (!ok) return;
        } else {
            this.syncDraftFromTarget();
            this.unsavedBar.hidden = true;
            this.pendingUnsavedAction = null;
        }
        action?.();
    }

    private async handleSaveDraft(): Promise<boolean> {
        if (this.target.kind !== "saved" || this.saving) return false;
        const draft = this.getDraftLoadout();
        if (!draft) return false;
        const validation = this.store.validate(draft.loadout, this.draftUnit);
        if (!validation.valid) {
            this.setFeedback(t("hangar.saveBlockedInvalid"), "bad");
            this.updateActionButtons(validation);
            this.renderFooter(draft.loadout, draft.readonly, validation, draft.id);
            return false;
        }

        this.saving = true;
        const result = await this.store.saveLoadout(this.target.id, {
            unit: this.draftUnit,
            talents: this.draftTalents,
            name: this.nameInput.value,
            core: this.draftCore,
            weapons: this.editor.cloneWeapons(),
            stats: [...this.draftStats] as StatTuple,
        }).catch(err => { this.showError(err); return null; }).finally(() => { this.saving = false; });
        if (!result) return false;
        if (!result.ok) {
            this.setFeedback(formatLoadoutError(result.error), "bad");
            return false;
        }
        this.nameInput.value = result.loadout.name;
        this.unsavedBar.hidden = true;
        this.pendingUnsavedAction = null;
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
        this.setFeedback(t(this.options.zone?.() ? "hangar.fielded" : "hangar.hotSwapApplied", { name: loadout.name }), "ok");
    }

    private async handleCreateNew(): Promise<void> {
        const proceed = async () => {
            try {
                const created = await this.store.createNew();
                this.target = { kind: "saved", id: created.id };
                this.syncDraftFromTarget();
                this.setFeedback(t("hangar.createdFeedback", { name: created.name }), "ok");
                this.refresh();
            } catch (err) {
                this.showError(err);
            }
        };
        if (this.isDirty()) this.askUnsaved(() => void proceed());
        else await proceed();
    }

    private async handleDuplicateCurrent(): Promise<void> {
        const draft = this.getDraftLoadout();
        if (!draft) return;
        // The copy takes the changes along, unless they cannot be saved
        if (this.isDirty() && !this.store.validate(draft.loadout, this.draftUnit).valid) {
            this.askUnsaved(() => void this.handleDuplicateCurrent(), "hangar.duplicateDiscards");
            return;
        }
        try {
            const created = await this.store.duplicate(draft.loadout, this.draftUnit);
            this.target = { kind: "saved", id: created.id };
            this.syncDraftFromTarget();
            this.setFeedback(t("hangar.duplicatedFeedback", { name: created.name }), "ok");
            this.refresh();
        } catch (err) {
            this.showError(err);
        }
    }

    private async handleDeleteCurrent(): Promise<void> {
        if (this.target.kind !== "saved" || this.deleting) return;
        const deletedId = this.target.id;
        this.deleting = true;
        try {
            await this.store.remove(deletedId);
        } catch (err) {
            this.showError(err);
            return;
        } finally {
            this.deleting = false;
        }
        const nextSelected = this.store.getSelectedId();
        if (nextSelected && this.store.getRecordById(nextSelected)) {
            this.target = { kind: "saved", id: nextSelected };
        } else {
            this.target = { kind: "template", templateId: "template:tick" };
        }
        this.syncDraftFromTarget();
        this.setFeedback(t("hangar.deletedFeedback"), "ok");
        this.refresh();
    }

    private closeCodePanels(): void {
        this.exportPanel.hidden = true;
        this.exportCodeInput.value = "";
        this.importPanel.hidden = true;
        this.importInput.value = "";
        this.setImportError("");
    }

    private setImportError(msg: string): void {
        setText(this.importErrorEl, msg);
        this.importErrorEl.hidden = !msg;
    }

    private requestOpenImport(): void {
        const openPanel = () => {
            this.exportPanel.hidden = true;
            this.exportCodeInput.value = "";
            this.importPanel.hidden = false;
            this.importInput.value = "";
            this.setImportError("");
            this.importInput.focus();
        };
        if (this.isDirty()) this.askUnsaved(openPanel);
        else openPanel();
    }

    private async handleExportCurrent(): Promise<void> {
        const draft = this.getDraftLoadout();
        if (!draft) return;
        let code: string;
        try {
            code = await encodeExportCode(draft.loadout);
        } catch (err) {
            const reason =
                err instanceof CodecError
                    ? formatValidationError({ code: err.code, params: err.params })
                    : String(err);
            this.setFeedback(t("hangar.exportFailed", { reason }), "bad");
            return;
        }

        let copied = false;
        if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            try {
                await navigator.clipboard.writeText(code);
                copied = true;
            } catch {
                copied = false;
            }
        }

        if (copied) {
            this.closeCodePanels();
            this.setFeedback(t("hangar.exportCopied"), "ok");
        } else {
            this.importPanel.hidden = true;
            this.setImportError("");
            this.exportCodeInput.value = code;
            this.exportPanel.hidden = false;
            this.exportCodeInput.focus();
            this.exportCodeInput.select();
            this.setFeedback(t("hangar.exportManualHint"), "warn");
        }
    }

    private pickTabForErrors(errors: readonly ValidationError[]): HangarTab {
        const hasWeaponSpecific = errors.some(
            (e) =>
                e.weaponIndex !== undefined ||
                e.code === "TOO_MANY_MOUNTED_WEAPONS" ||
                e.code === "TOO_MANY_BODY_MODULES"
        );
        const hasFp = errors.some((e) => e.code === "FP_EXCEEDED");
        const hasStat = errors.some(
            (e) =>
                e.statIndex !== undefined ||
                e.code === "STAT_EXCEEDS_CAP" ||
                e.code === "STATS_SUM_INVALID" ||
                e.code === "INVALID_STAT_VALUE"
        );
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

        let compact: CompactLoadout;
        try {
            compact = await decodeExportCode(raw);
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
            const res = await this.store.importLoadout(compact);
            this.closeCodePanels();
            this.target = { kind: "saved", id: res.loadout.id };
            if (res.needsAdjustment) {
                this.activeTab = this.pickTabForErrors(res.errors);
            }
            this.syncDraftFromTarget();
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
            }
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
            // Saving the loadout in the field has already put it on the tank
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

    private async handleTestDrive(): Promise<void> {
        const draft = this.getDraftLoadout();
        if (!draft) return;
        const validation = this.store.validate(draft.loadout, this.draftUnit);
        if (!validation.valid) {
            this.setFeedback(t("hangar.testDriveBlockedInvalid"), "bad");
            return;
        }
        let targetLoadout: CompactLoadout = {
            name: draft.loadout.name,
            core: draft.loadout.core,
            weapons: draft.loadout.weapons.map((w) => ({ ...w })),
            stats: [...draft.loadout.stats] as StatTuple,
        };
        if (this.target.kind === "saved") {
            if (this.isDirty()) {
                const saved = await this.handleSaveDraft();
                if (!saved) return;
            }
            const res = await this.store.selectById(this.target.id);
            if (res.ok) {
                targetLoadout = {
                    name: res.loadout.name,
                    core: res.loadout.core,
                    weapons: res.loadout.weapons.map((w) => ({ ...w })),
                    stats: [...res.loadout.stats] as StatTuple,
                };
            }
        }
        this.options.onTestDrive?.(targetLoadout);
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

    private handleAddWeapon(kind: WeaponId): void {
        if (this.target.kind !== "saved") return;
        const sel = this.editor.getSelectedWeapon();
        const preferred = sel?.mount ?? 0;
        const res = this.editor.addWeapon(kind, this.addRarity, preferred);
        if (res.limitReached) {
            this.setFeedback(t("hangar.mountedLimitFeedback", { max: MAX_MOUNTED_WEAPONS }), "bad");
            return;
        }
        if (res.added) {
            this.setFeedback("", "");
            this.refresh();
        }
    }

    private handleDuplicateSelectedWeapon(): void {
        if (this.target.kind !== "saved") return;
        const res = this.editor.duplicateSelected();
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
            this.setFeedback("", "");
            this.refresh();
        }
    }

    private handleSelectCore(coreId: CoreId): void {
        if (this.target.kind !== "saved" || this.draftCore === coreId) return;
        if (!CORE_BY_ID[coreId]) return;
        const prevScroll = this.tabBody.scrollTop;
        this.draftCore = coreId;
        this.setFeedback("", "");
        this.refresh();
        this.tabBody.scrollTop = prevScroll;
    }

    private handleStepStat(statIndex: number, delta: -1 | 1): void {
        if (this.store.owned) return;
        if (this.target.kind !== "saved") return;
        if (statIndex < 0 || statIndex >= STAT_COUNT) return;
        const core = CORE_BY_ID[this.draftCore];
        const cap = core ? core.statCaps[statIndex] : 7;
        const current = this.draftStats[statIndex];
        const sum = this.draftStats.reduce((a, b) => a + b, 0);
        const remaining = STAT_POINTS_TOTAL - sum;

        if (delta > 0) {
            if (current >= cap || remaining <= 0) return;
            const next = [...this.draftStats] as StatTuple;
            next[statIndex] = current + 1;
            this.draftStats = next;
        } else {
            if (current <= 0) return;
            const next = [...this.draftStats] as StatTuple;
            next[statIndex] = current - 1;
            this.draftStats = next;
        }
        this.setFeedback("", "");
        this.refresh();
    }

    private handleSetStatValue(statIndex: number, targetValue: number): void {
        if (this.target.kind !== "saved") return;
        if (statIndex < 0 || statIndex >= STAT_COUNT) return;
        const core = CORE_BY_ID[this.draftCore];
        const cap = core ? core.statCaps[statIndex] : 7;
        const current = this.draftStats[statIndex];
        const sumOthers = this.draftStats.reduce((a, b, i) => (i === statIndex ? a : a + b), 0);
        const maxAllowed = Math.min(cap, Math.max(0, STAT_POINTS_TOTAL - sumOthers));
        const clamped = Math.max(0, Math.min(maxAllowed, Math.floor(targetValue)));
        if (clamped === current) return;
        const next = [...this.draftStats] as StatTuple;
        next[statIndex] = clamped;
        this.draftStats = next;
        this.setFeedback("", "");
        this.refresh();
    }

    private handleApplyPreset(presetId: StatPresetId): void {
        if (this.target.kind !== "saved") return;
        const fitted = applyStatPreset(presetId, this.draftCore);
        if (statsEqual(this.draftStats, fitted)) return;
        this.draftStats = fitted;
        this.setFeedback("", "");
        this.refresh();
    }

    private getCoreIcon(coreId: CoreId): TankCanvas {
        let tc = this.coreIconCanvases.get(coreId);
        if (!tc) {
            tc = new TankCanvas(this.sprites);
            tc.el.className = "hg-core-icon";
            this.coreIconCanvases.set(coreId, tc);
        }
        const coreIdx = CORES.findIndex((c) => c.id === coreId);
        tc.draw(
            { buildId: -5000 - coreIdx, core: coreId, weapons: [] },
            this.palette,
            38,
            this.lastDpr,
            0.27,
            0,
            0.5,
            true,
            38,
            ColorId.Tank
        );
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

    /** Lightweight real-time update during pointer drag (avoids rebuilding sidebar / losing state). */
    private syncLiveDragUI(): void {
        const draft = this.getDraftLoadout();
        if (!draft) return;
        const validation = this.store.validate(draft.loadout, this.draftUnit);
        this.renderCanvasStage(draft.loadout, draft.readonly, validation);
        this.updateActionButtons(validation);
        this.renderFooter(draft.loadout, draft.readonly, validation, draft.id);

        // Live-update selected weapon's angle inputs if present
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
        this.stale = false;
        const unit = this.store.owned && account?.cores.find((u) => u.id === this.draftUnit);
        if (unit) this.draftStats = unit.stats;
        this.draftTalents = unlockedTalents(this.draftStats, this.draftTalents);
        const draft = this.getDraftLoadout();
        if (!draft) return;
        const validation = this.store.validate(draft.loadout, this.draftUnit);

        this.updateActionButtons(validation);
        this.renderLists();
        this.renderCanvasStage(draft.loadout, draft.readonly, validation);
        this.renderInspector(draft, validation);
        this.renderFooter(draft.loadout, draft.readonly, validation, draft.id);
    }

    private updateActionButtons(validation: ValidationResult): void {
        const isSaved = this.target.kind === "saved";
        const dirty = this.isDirty();
        const valid = validation.valid;

        setShown(this.saveBtn, isSaved);
        setShown(this.dupBtn, isSaved);
        setShown(this.delBtn, this.target.kind === "saved" && this.target.id !== this.options.zone?.()?.loadout);
        setShown(this.roTopBadge, !isSaved);
        setShown(this.copyEditTopBtn, !isSaved && !this.store.owned);
        setShown(this.convertBtn, !this.store.owned);
        setText(this.convertBtn, t("hangar.convert"));
        setShown(this.testDriveBtn, !this.store.owned);
        setShown(this.exportBtn, !this.store.owned);
        setShown(this.importBtn, !this.store.owned);
        this.newBtn.disabled = this.store.owned && !account?.cores.length;

        this.saveBtn.disabled = !isSaved || !valid;
        this.saveCloseBtn.disabled = !isSaved || !valid;
        toggleClass(this.saveBtn, "is-dirty", isSaved && dirty && valid);

        // Stage toolbar
        setShown(this.symBtn, isSaved);
        setShown(this.undoBtn, isSaved);
        setShown(this.redoBtn, isSaved);

        const symOn = this.editor.isSymmetryEnabled();
        this.symBtn.setAttribute("aria-pressed", String(symOn));
        setText(this.symBtn, symOn ? t("hangar.symmetryOn") : t("hangar.symmetryOff"));
        this.symBtn.className = `ab ${symOn ? "ab-blue" : "ab-gray"} hg-tool-btn hg-sym-btn`;

        this.undoBtn.disabled = !isSaved || !this.editor.canUndo();
        this.redoBtn.disabled = !isSaved || !this.editor.canRedo();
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

    private getCatalogIcon(kind: WeaponId, rarity: Rarity): TankCanvas {
        const key = `${kind}:${rarity}`;
        let tc = this.catalogIconCanvases.get(key);
        if (!tc) {
            tc = new TankCanvas(this.sprites);
            tc.el.className = "hg-wcat-icon";
            this.catalogIconCanvases.set(key, tc);
        }
        const def = WEAPON_BY_ID[kind];
        const sampleWeapon: LoadoutWeapon =
            def.mountType === "body"
                ? { kind, rarity }
                : def.mountType === "turret"
                  ? { kind, rarity, mount: 0 }
                  : { kind, rarity, mount: 0, aim: 0 };
        const weaponIdx = WEAPONS.findIndex((w) => w.id === kind);
        const buildId = -4000 - weaponIdx * 10 - rarity;
        tc.draw(
            { buildId, core: "tick", weapons: [sampleWeapon] },
            this.palette,
            34,
            this.lastDpr,
            0.22,
            0,
            0.5,
            true,
            34,
            ColorId.Tank
        );
        return tc;
    }

    private renderLists(): void {
        const records = this.store.getRecords();
        const selectedId = this.getActiveId();
        const dpr = this.lastDpr;

        setText(this.myTitle, t(this.store.owned ? "hangar.owned" : "hangar.trials", { count: records.length, max: this.store.maxLoadouts }));
        setShown(this.tplList, !this.store.owned);
        setShown(this.tplTitle, !this.store.owned);
        setText(this.tplTitle, t("hangar.recommendedLoadouts", { count: this.store.templates.length }));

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
                const isActive = loadout.id === selectedId;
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
                if (isActive) badges.push(el("span", "hg-pill hg-pill-active ol-thin", {}, [t("hangar.badgeCurrent")]));
                if (this.needsCheckpoint(loadout.unit)) {
                    badges.push(el("span", "hg-pill hg-pill-ro ol-thin", {}, [t("gear.checkpointOnly")]));
                }
                if (needsAdjustment) {
                    badges.push(el("span", "hg-pill hg-pill-warn ol-thin", {}, [t("hangar.badgeNeedsAdjustment")]));
                }

                const btn = el(
                    "button",
                    `hg-item${isViewed ? " is-selected" : ""}${isActive ? " is-active" : ""}`,
                    {
                        type: "button",
                        role: "option",
                        "aria-selected": String(isViewed),
                        "data-loadout-id": loadout.id,
                        style: rarityVar(Math.max(-1, ...loadout.weapons.map(w => w.rarity))),
                    },
                    [
                        mini.el,
                        el("span", "hg-item-text", {}, [
                            el("span", "hg-item-head", {}, [
                                el("span", "hg-item-name ol-thin", {}, [loadout.name]),
                                ...(badges.length ? [el("span", "hg-item-badges", {}, badges)] : []),
                            ]),
                            ...progressFor(loadout.unit),
                            el("span", "ah-dn-line", {}, [
                                el("span", "hg-item-meta ol-thin", {}, [
                                    `${core ? localizeText(core.name) : loadout.core} · ${fp}/${cap}`,
                                ]),
                                ...powerTag(this.store.power(loadout.weapons, loadout.unit)),
                            ]),
                        ]),
                    ]
                );
                noFocus(btn);
                btn.addEventListener("click", () => this.switchTarget({ kind: "saved", id: loadout.id }));
                return btn;
            });
            this.myList.replaceChildren(...nodes);
        }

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
                        el("span", "hg-item-name ol-thin", {}, [item.loadout.name]),
                        el("span", "hg-item-meta ol-thin", {}, [
                            `${localizeText(item.core.name)} · ${fp}/${item.core.fpCap}`,
                        ]),
                    ]),
                    el("span", "hg-item-badges", {}, [
                        el("span", "hg-pill hg-pill-ro ol-thin", {}, [t("hangar.badgeReadonly")]),
                    ]),
                ]
            );
            noFocus(btn);
            btn.addEventListener("click", () => this.switchTarget({ kind: "template", templateId: item.templateId }));
            return btn;
        });
        this.tplList.replaceChildren(...tplNodes);
    }

    private renderCanvasStage(loadout: CompactLoadout, readonly: boolean, validation: ValidationResult): void {
        const core = CORE_BY_ID[loadout.core];
        const overlapIndices = this.collectOverlapIndices(validation);

        const coreLabel = core
            ? getCatalogLocale() === "zh"
                ? `${core.name.zh} (${core.name.en})`
                : core.name.en
            : loadout.core;
        setText(
            this.previewNameOverlay,
            `${loadout.name || t("hangar.defaultNewName")} · ${coreLabel}`
        );

        this.canvasEditor.render({
            coreId: loadout.core,
            weapons: loadout.weapons,
            selectedIndex: this.editor.getSelectedIndex(),
            partnerIndex: readonly ? null : this.editor.getActivePartnerIndex(),
            overlapIndices,
            readonly,
            symmetry: this.editor.isSymmetryEnabled(),
            dpr: this.lastDpr,
        });

        const sel = this.editor.getSelectedWeapon();
        if (sel) {
            const def = WEAPON_BY_ID[sel.kind];
            const label = formatBarrelName(sel.kind, sel.rarity);
            if (def?.mountType === "body") {
                setText(this.readoutEl, t("hangar.readoutBody", { name: label }));
            } else if (def?.mountType === "turret") {
                setText(this.readoutEl, t("hangar.readoutMountOnly", { name: label, mount: sel.mount ?? 0 }));
            } else {
                setText(
                    this.readoutEl,
                    t("hangar.readoutMountAim", { name: label, mount: sel.mount ?? 0, aim: sel.aim ?? 0 })
                );
            }
            this.readoutEl.classList.remove("is-empty");
            this.readoutEl.removeAttribute("aria-hidden");
        } else {
            setText(this.readoutEl, "\u00a0");
            this.readoutEl.classList.add("is-empty");
            this.readoutEl.setAttribute("aria-hidden", "true");
        }

        const previewHint = this.coarseQuery?.matches ? t("hangar.previewHintTouch") : t("hangar.previewHint");
        setText(this.previewCaption, readonly ? t("hangar.readonlyBanner") : previewHint);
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
                e.code === "MISSING_BARREL"
        );
        const hasStatError = validation.errors.some(
            (e) =>
                e.statIndex !== undefined ||
                e.code === "STAT_EXCEEDS_CAP" ||
                e.code === "STATS_SUM_INVALID" ||
                e.code === "INVALID_STAT_VALUE" ||
                e.code === "INVALID_STATS_LENGTH"
        );

        for (const [tabId, btn] of this.tabButtons) {
            const active = tabId === this.activeTab;
            btn.setAttribute("aria-selected", String(active));
            toggleClass(btn, "is-active", active);
            toggleClass(
                btn,
                "has-error",
                (tabId === "core" && hasCoreError) ||
                    (tabId === "weapons" && hasWeaponError) ||
                    (tabId === "stats" && hasStatError)
            );
        }
        for (const [panelId, btn] of this.mobileTabButtons) {
            toggleClass(
                btn,
                "has-error",
                (panelId === "core" && hasCoreError) ||
                    (panelId === "weapons" && hasWeaponError) ||
                    (panelId === "stats" && hasStatError)
            );
        }

        if (this.activeTab === "core") {
            this.renderCoreTab(loadout, readonly, validation);
            return;
        }

        if (this.activeTab === "weapons") {
            this.renderWeaponsTab(loadout, readonly, validation);
            return;
        }

        this.renderStatsTab(loadout, readonly);
    }

    private renderCoreTab(loadout: CompactLoadout, readonly: boolean, validation: ValidationResult): void {
        const usedFp = loadoutFP(loadout.weapons);
        const nodes: HTMLElement[] = [];

        const missingUnitErr = validation.errors.find((e) => e.code === "MISSING_UNIT");
        if (missingUnitErr) {
            nodes.push(
                el("div", "hg-inline-warn ol-thin", { role: "alert" }, [
                    `⚠ ${formatValidationError(missingUnitErr)}`,
                ])
            );
        }

        if (!readonly) {
            const locked = this.store.owned && account!.cores.some((u) => this.needsCheckpoint(u.id));
            nodes.push(el("div", "hg-sel-hint ol-thin", {}, [t(locked ? "hangar.checkpointOnly" : "hangar.coreListHint")]));
        }

        const list = el("div", "hg-core-list", { role: "listbox", "aria-label": t("hangar.tabCore") });
        const units = this.store.owned ? account!.cores.map(unit => ({ core: CORE_BY_ID[unit.core], unit })) :
            CORES.map(core => ({ core, unit: undefined }));
        const coreTotals = new Map<CoreId, number>();
        const coreSeen = new Map<CoreId, number>();
        for (const { unit } of units) {
            if (unit) coreTotals.set(unit.core, (coreTotals.get(unit.core) ?? 0) + 1);
        }
        for (const { core, unit } of units) {
            const isSelected = unit ? unit.id === this.draftUnit : core.id === loadout.core;
            const unitOrdinal = unit ? (coreSeen.get(unit.core) ?? 0) + 1 : 0;
            if (unit) coreSeen.set(unit.core, unitOrdinal);
            const showOrdinal = Boolean(unit && (coreTotals.get(unit.core) ?? 0) > 1);
            const cap = unit ? levelCap(core.fpCap, unit.level) : core.fpCap;
            const weight = localizeText(WEIGHT_CLASS_LABELS[core.weightClass]);
            const fpOver = usedFp > cap;
            const overStatIndices = new Set<number>();
            for (let i = 0; i < STAT_COUNT; i++) {
                if ((loadout.stats[i] ?? 0) > core.statCaps[i]) overStatIndices.add(i);
            }
            const hasLimitConflict = isSelected && (fpOver || overStatIndices.size > 0);
            const icon = this.getCoreIcon(core.id);

            const fpPillClass = `hg-pill ${fpOver ? "hg-pill-err" : "hg-pill-fp"} ol-thin`;
            const headBadges: HTMLElement[] = [
                el("span", "hg-pill hg-pill-weight ol-thin", {}, [weight]),
                el("span", fpPillClass, {}, [t("hangar.coreFpCap", { fp: cap })]),
            ];
            if (unit && this.needsCheckpoint(unit.id)) {
                headBadges.unshift(el("span", "hg-pill hg-pill-ro ol-thin", {}, [t("gear.checkpointOnly")]));
            }
            if (isSelected) {
                headBadges.unshift(el("span", "hg-pill hg-pill-active ol-thin", {}, [t("hangar.coreCurrentBadge")]));
            }

            const attrItems: [string, string, boolean][] = [
                [t("hangar.coreAttrHp"), `${core.hpMul}×`, false],
                [t("hangar.coreAttrSpeed"), `${core.speedMul}×`, false],
                [t("hangar.coreAttrSize"), `${core.sizeMul}×`, false],
                [t("hangar.coreAttrFov"), `${core.fieldFactor}×`, false],
                [t("hangar.coreAttrDp"), String(core.baseDefensePoints), false],
                [t("hangar.coreAttrFp"), `${usedFp}/${cap}`, fpOver],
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

            const capPills = core.statCaps.map((cap, idx) => {
                const cur = loadout.stats[idx] ?? 0;
                const over = cur > cap;
                const capChip = el(
                    "span",
                    `hg-cap-chip${over ? " is-over" : ""}`,
                    {
                        title: `${t(`stat.${idx}` as MessageKey)}: ${cur}/${cap}`,
                        "data-cap-stat": String(idx),
                    },
                    [over ? `${cur}/${cap}` : String(cap)]
                );
                setStyle(capChip, "--c", this.palette.statColors[7 - idx] || "#85ff43");
                return capChip;
            });
            const capsRow = el("div", "hg-core-caps", {}, [
                el("span", "hg-core-caps-label", {}, [t("hangar.coreStatCapsLabel")]),
                el("div", "hg-core-caps-list", {}, capPills),
            ]);

            const loc = getCatalogLocale();
            const activeMetaParts = [
                localizeText(SKILL_TRIGGER_LABELS[core.activeSkill.trigger]),
                t("hangar.skillCooldown", { sec: core.activeSkill.cooldownSec }),
            ];
            const passiveMetaParts: string[] = [];
            if (typeof core.passiveSkill.cooldownSec === "number") {
                passiveMetaParts.push(t("hangar.skillCooldown", { sec: core.passiveSkill.cooldownSec }));
            }
            if (
                typeof core.passiveSkill.charges === "number" &&
                typeof core.passiveSkill.chargeRecoverSec === "number"
            ) {
                passiveMetaParts.push(
                    t("hangar.skillCharges", {
                        count: core.passiveSkill.charges,
                        sec: core.passiveSkill.chargeRecoverSec,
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
                el("p", "hg-block-desc hg-skill-desc", { "data-skill-id": core.activeSkill.id }, [
                    formatSkillDescription(core.activeSkill, loc),
                ]),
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
                el("p", "hg-block-desc hg-skill-desc", { "data-skill-id": core.passiveSkill.id }, [
                    formatSkillDescription(core.passiveSkill, loc),
                ]),
            ]);

            const card = el(
                "button",
                `hg-core-card${isSelected ? " is-selected" : ""}${hasLimitConflict ? " is-error" : ""}${readonly ? " is-readonly" : ""}`,
                {
                    type: "button",
                    role: "option",
                    "aria-selected": String(isSelected),
                    "data-core-id": core.id,
                },
                [
                    el("div", "hg-core-head", {}, [
                        icon.el,
                        el("div", "hg-core-title-wrap", {}, [
                            el("div", "hg-core-name ol", {}, [
                                (loc === "zh" ? `${core.name.zh} · ${core.name.en}` : core.name.en) +
                                    (showOrdinal ? ` #${unitOrdinal}` : ""),
                            ]),
                            el("div", "hg-core-role", {}, [localizeText(core.source.role)]),
                        ]),
                        el("div", "hg-core-badges", {}, headBadges),
                    ]),
                    ...progressFor(unit?.id),
                    attrGrid,
                    capsRow,
                    activeBlock,
                    passiveBlock,
                ]
            );
            noFocus(card);
            if (!readonly) {
                card.addEventListener("click", () => {
                    if (unit) { this.draftUnit = unit.id; this.draftCore = unit.core; this.setFeedback("", ""); this.refresh(); }
                    else this.handleSelectCore(core.id);
                });
            }
            list.append(card);
        }

        nodes.push(list);
        this.tabBody.replaceChildren(...nodes);
    }

    private renderStatsTab(loadout: CompactLoadout, readonly: boolean): void {
        if (this.store.owned) {
            const unit = account!.cores.find((u) => u.id === this.draftUnit);
            this.tabBody.replaceChildren(
                unit
                    ? progressionPanel(unit, this.palette, loadout.weapons, () => {
                          this.options.onUnitChange?.();
                          this.store.syncMode(true);
                          this.refresh();
                      })
                    : el("div", "hg-inline-warn ol-thin", { role: "alert" }, [t("hangar.ownedRequired")])
            );
            return;
        }
        const core = CORE_BY_ID[loadout.core];
        const sum = loadout.stats.reduce((a, b) => a + b, 0);
        const remaining = STAT_POINTS_TOTAL - sum;

        const bannerTone = remaining === 0 ? "is-ok" : remaining > 0 ? "is-warn" : "is-over";
        const bannerText =
            remaining === 0
                ? t("hangar.statsComplete", { sum, total: STAT_POINTS_TOTAL })
                : remaining > 0
                  ? t("hangar.statsRemaining", { remaining, sum, total: STAT_POINTS_TOTAL })
                  : t("hangar.statsOverTotal", { excess: -remaining, sum, total: STAT_POINTS_TOTAL });

        const banner = el(
            "div",
            `hg-stats-banner ${bannerTone} ol-thin`,
            { "data-stats-remaining": String(remaining) },
            [bannerText]
        );

        // 4 stat presets (auto-redistributed to current core's statCaps)
        const presetButtons = STAT_PRESETS.map((preset) => {
            const fitted = core ? applyStatPreset(preset.id, core.statCaps) : ([...preset.stats] as StatTuple);
            const active = statsEqual(loadout.stats, fitted);
            const presetName = localizeText(preset.name);
            const btn = el(
                "button",
                `ab ${active ? "ab-blue" : "ab-gray"} hg-preset-btn`,
                {
                    type: "button",
                    "data-stat-preset": preset.id,
                    "aria-pressed": String(active),
                    title: `${presetName}: ${fitted.join("/")}`,
                    disabled: readonly,
                },
                [presetName]
            );
            noFocus(btn);
            btn.addEventListener("click", () => this.handleApplyPreset(preset.id));
            return btn;
        });
        const presetsBlock = el("div", "hg-presets-block", {}, [
            el("div", "hg-subhead ol-thin", {}, [t("hangar.statsPresetsLabel")]),
            el("div", "hg-presets-grid", {}, presetButtons),
        ]);

        // 8 diep-style stat rows with - / segmented bar (with 3/5/7 talent dots) / +
        const statListChildren: HTMLElement[] = [];
        loadout.stats.forEach((val, idx) => {
            const cap = core ? core.statCaps[idx] : 7;
            const color = this.palette.statColors[7 - idx] || "#85ff43";
            const isOver = val > cap;
            const statName = t(`stat.${idx}` as MessageKey);

            const segsEl = buildStatSegments({
                statIndex: idx,
                value: val,
                cap,
                selectedTalents: this.draftTalents,
                openNodeId: this.openTrialTalentNodeId,
                onClickSegment: readonly ? undefined : (targetVal) => this.handleSetStatValue(idx, targetVal),
                onToggleNode: (nodeId) => {
                    this.openTrialTalentNodeId = this.openTrialTalentNodeId === nodeId ? null : nodeId;
                    this.renderInspector();
                },
            });

            const decBtn = el(
                "button",
                "ab ab-gray hg-stat-step",
                {
                    type: "button",
                    "data-stat-dec": String(idx),
                    "aria-label": t("hangar.statsDecLabel", { name: statName }),
                    disabled: readonly || val <= 0,
                },
                ["−"]
            );
            noFocus(decBtn);
            decBtn.addEventListener("click", () => this.handleStepStat(idx, -1));

            const incBtn = el(
                "button",
                "ab ab-green hg-stat-step",
                {
                    type: "button",
                    "data-stat-inc": String(idx),
                    "aria-label": t("hangar.statsIncLabel", { name: statName }),
                    disabled: readonly || val >= cap || remaining <= 0,
                },
                ["+"]
            );
            noFocus(incBtn);
            incBtn.addEventListener("click", () => this.handleStepStat(idx, 1));

            const row = el(
                "div",
                `hg-stat-row${isOver ? " is-over" : ""}`,
                { "data-stat-index": String(idx) },
                [
                    el("span", "hg-stat-label ol-thin", {}, [`[${idx + 1}] ${statName}`]),
                    decBtn,
                    segsEl,
                    incBtn,
                    el("span", "hg-stat-val ol-thin", {}, [`${val}/${cap}`]),
                ]
            );
            setStyle(row, "--c", color);
            statListChildren.push(row);

            if (this.openTrialTalentNodeId && this.openTrialTalentNodeId.startsWith(`${idx}:`)) {
                const picker = buildTalentPicker({
                    nodeId: this.openTrialTalentNodeId,
                    statValue: val,
                    selected: this.draftTalents,
                    paid: false,
                    readonly,
                    onChoose: (id) => {
                        if (readonly) return;
                        const active = this.draftTalents.includes(id);
                        this.draftTalents = this.draftTalents.filter((item) => talentNode(item) !== talentNode(id));
                        if (!active) this.draftTalents.push(id);
                        this.refresh();
                    },
                    onClose: () => {
                        this.openTrialTalentNodeId = null;
                        this.renderInspector();
                    },
                });
                if (picker) statListChildren.push(picker);
            }
        });

        // Live Lv45 tank stats preview from shared/stats.ts
        const tankStats = core ? computeTankStats(loadout.core, loadout.weapons, loadout.stats) : null;
        const summaryItems: [string, string][] = tankStats
            ? [
                  [t("hangar.tankSummaryHp"), fmtNum(tankStats.maxHealth, 0)],
                  [t("hangar.tankSummaryRegen"), fmtNum(tankStats.regenPerSec, 2)],
                  [t("hangar.tankSummarySpeed"), `${Math.round(tankStats.maxSpeedPerSec)}`],
                  [t("hangar.tankSummaryBody"), fmtNum(tankStats.bodyDamage, 0)],
              ]
            : [];
        const summaryBlock = tankStats
            ? el(
                  "div",
                  "hg-card-block hg-tank-summary",
                  {},
                  [
                      el(
                          "div",
                          "hg-wstats-grid",
                          {},
                          summaryItems.map(([k, v]) =>
                              el("div", "hg-wstat", {}, [
                                  el("span", "hg-wstat-k", {}, [k]),
                                  el("span", "hg-wstat-v ol-thin", {}, [v]),
                              ])
                          )
                      ),
                  ]
              )
            : null;

        this.tabBody.replaceChildren(
            banner,
            presetsBlock,
            el("div", "hg-stats-list", {}, statListChildren),
            ...(summaryBlock ? [summaryBlock] : []),
            el("div", "hg-placeholder-note ol-thin", {}, [
                `${t("hangar.statsShortcutHint")} · ${t("unit.talentDotHint")}`,
            ])
        );
    }

    private renderWeaponsTab(loadout: CompactLoadout, readonly: boolean, validation: ValidationResult): void {
        const nodes: HTMLElement[] = [];
        const selIdx = this.editor.getSelectedIndex();
        const partnerIdx = readonly ? null : this.editor.getActivePartnerIndex();
        const errorWeapons = this.collectErrorWeaponIndices(validation);

        // 1. Selected Weapon Inspector (rarity swatches, angle numeric inputs, live stats.ts readout)
        const selWeapon = selIdx !== null ? loadout.weapons[selIdx] : null;
        if (selWeapon && selIdx !== null) {
            nodes.push(this.buildSelectedWeaponCard(selWeapon, selIdx, loadout, readonly, validation));
        } else {
            nodes.push(el("div", "hg-sel-hint ol-thin", {}, [t("hangar.selectWeaponHint")]));
        }

        // 2. Equipped Weapons List
        const mountedCount = loadout.weapons.filter((w) => WEAPON_BY_ID[w.kind]?.mountType !== "body").length;
        nodes.push(
            el("div", "hg-subhead ol-thin", {}, [
                t("hangar.equippedSection", { count: mountedCount, max: MAX_MOUNTED_WEAPONS }),
            ])
        );

        if (loadout.weapons.length === 0) {
            nodes.push(el("div", "hg-empty ol-thin", {}, [t("hangar.weaponSummaryEmpty")]));
        } else {
            const listWrap = el("div", "hg-equipped-list");
            for (let i = 0; i < loadout.weapons.length; i++) {
                const w = loadout.weapons[i];
                const def = WEAPON_BY_ID[w.kind];
                const fp = weaponRarityFP(w.kind, w.rarity);
                const isSel = i === selIdx;
                const isPartner = i === partnerIdx;
                const hasErr = errorWeapons.has(i);
                const angleText =
                    def?.mountType === "body"
                        ? t("hangar.weaponAngleBody")
                        : def?.mountType === "turret"
                          ? t("hangar.weaponAngleMountOnly", { mount: w.mount ?? 0 })
                          : t("hangar.weaponAngleMountAim", { mount: w.mount ?? 0, aim: w.aim ?? 0 });

                const row = el(
                    "button",
                    `hg-weapon-row${isSel ? " is-selected" : ""}${isPartner ? " is-partner" : ""}${hasErr ? " is-error" : ""}`,
                    {
                        type: "button",
                        "data-equipped-index": String(i),
                        style: rarityVar(w.rarity),
                    },
                    [
                        el("span", "hg-weapon-main", {}, [
                            el("span", "hg-weapon-name ol-thin", {}, [
                                `#${i + 1} ${formatBarrelName(w.kind, w.rarity)}`,
                            ]),
                            el("span", "hg-weapon-angle", {}, [angleText]),
                        ]),
                        el("span", "hg-weapon-fp ol-thin", {}, [t("hangar.weaponFpLabel", { fp })]),
                    ]
                );
                noFocus(row);
                row.addEventListener("click", () => {
                    this.editor.select(i);
                    this.refresh();
                });
                listWrap.append(row);
            }
            nodes.push(listWrap);
        }

        // 3. 17-Weapon Catalog Grid (only interactive for editable saved loadouts)
        if (!readonly) {
            const addRarityRow = el("div", "hg-add-rarity-bar", {}, [
                el("span", "hg-subhead ol-thin", {}, [t("hangar.addWeaponSection")]),
                el(
                    "div",
                    "hg-rarity-swatches hg-rarity-mini",
                    { role: "group", "aria-label": t("hangar.addRarityLabel") },
                    ALL_RARITIES.map((rarity) => {
                        const color = RARITIES[rarity].color;
                        const label = rarityName(rarity);
                        const btn = el("button", "hg-rarity-swatch", {
                            type: "button",
                            style: `--rc:${color};--rd:${shade(color)}`,
                            "data-add-rarity": String(rarity),
                            "aria-pressed": String(rarity === this.addRarity),
                            "aria-label": label,
                            title: label,
                        });
                        noFocus(btn);
                        btn.addEventListener("click", () => {
                            if (this.addRarity === rarity) return;
                            this.addRarity = rarity;
                            this.renderInspector();
                        });
                        return btn;
                    })
                ),
            ]);
            nodes.push(addRarityRow);

            const grid = el("div", "hg-wcat-grid");
            for (const def of WEAPONS) {
                const rarityDef = def.rarities[this.addRarity];
                const icon = this.getCatalogIcon(def.id, this.addRarity);
                const cardChildren: (Node | string)[] = [
                    icon.el,
                    el("span", "hg-wcat-name ol-thin", {}, [localizeText(def.name)]),
                    el("span", "hg-wcat-fp ol-thin", {}, [`${rarityDef.fp}`]),
                ];
                let outOfStock = false;
                if (this.store.owned) {
                    const have =
                        account!.barrels.find((b) => b.kind === def.id && b.rarity === this.addRarity)?.count ?? 0;
                    const remaining =
                        have -
                        loadout.weapons.filter((w) => w.kind === def.id && w.rarity === this.addRarity).length;
                    outOfStock = remaining <= 0;
                    cardChildren.push(
                        el("span", `hg-wcat-qty ol-thin${outOfStock ? " is-zero" : ""}`, {}, [
                            `×${Math.max(0, remaining)}`,
                        ])
                    );
                }
                const card = el(
                    "button",
                    `hg-wcat-card${outOfStock ? " is-empty" : ""}`,
                    {
                        type: "button",
                        "data-weapon-kind": def.id,
                        style: rarityVar(this.addRarity),
                        title: localizeText(def.description),
                        disabled: outOfStock,
                    },
                    cardChildren
                );
                noFocus(card);
                card.addEventListener("click", () => this.handleAddWeapon(def.id));
                grid.append(card);
            }
            nodes.push(grid);
        }

        this.tabBody.replaceChildren(...nodes);
    }

    private buildSelectedWeaponCard(
        weapon: LoadoutWeapon,
        index: number,
        loadout: CompactLoadout,
        readonly: boolean,
        validation: ValidationResult
    ): HTMLElement {
        const def = WEAPON_BY_ID[weapon.kind];
        if (!def) {
            const delBtns: HTMLElement[] = [];
            if (!readonly) {
                const delW = el(
                    "button",
                    "ab ab-red hg-btn-xs hg-w-del",
                    { type: "button", title: `${t("hangar.weaponDelete")} (Delete)` },
                    [t("hangar.weaponDelete")]
                );
                noFocus(delW);
                delW.addEventListener("click", () => this.handleDeleteSelectedWeapon());
                delBtns.push(delW);
            }
            return el("div", "hg-card-block hg-sel-card", { "data-selected-weapon-index": String(index) }, [
                el("div", "hg-sel-head", {}, [
                    el("div", "hg-sel-title ol", { style: `color:${rarityTextColor(weapon.rarity)}` }, [`#${index + 1} ${weapon.kind}`]),
                    el("div", "hg-sel-actions", {}, delBtns),
                ]),
            ]);
        }
        const safeRarity = (weapon.rarity >= 0 && weapon.rarity <= 7 ? weapon.rarity : 1) as Rarity;
        const stats = computeWeaponStats({ ...weapon, rarity: safeRarity }, loadout.stats);

        const actionBtns: HTMLElement[] = [];
        if (!readonly) {
            if (def.mountType !== "body") {
                const dupW = el(
                    "button",
                    "ab ab-blue hg-btn-xs hg-w-dup",
                    { type: "button", title: `${t("hangar.weaponDuplicate")} (Ctrl+D)` },
                    [t("hangar.weaponDuplicate")]
                );
                noFocus(dupW);
                dupW.addEventListener("click", () => this.handleDuplicateSelectedWeapon());
                actionBtns.push(dupW);
            }
            const delW = el(
                "button",
                "ab ab-red hg-btn-xs hg-w-del",
                { type: "button", title: `${t("hangar.weaponDelete")} (Delete)` },
                [t("hangar.weaponDelete")]
            );
            noFocus(delW);
            delW.addEventListener("click", () => this.handleDeleteSelectedWeapon());
            actionBtns.push(delW);
        }

        const header = el("div", "hg-sel-head", {}, [
            el("div", "hg-sel-title ol", { style: `color:${rarityTextColor(weapon.rarity)}` }, [`#${index + 1} ${formatBarrelName(weapon.kind, weapon.rarity)}`]),
            el("div", "hg-sel-actions", {}, actionBtns),
        ]);

        // 8 compact rarity color swatches (matching v1 tier switch placement and size)
        const rarityButtons = ALL_RARITIES.map((rarity) => {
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
        const rarityRow = el("div", "hg-sel-row", {}, [
            el("span", "hg-sel-label ol-thin", {}, [
                t("hangar.rarityLabel"),
                " · ",
                el("span", "", { style: `color:${rarityTextColor(weapon.rarity)}` }, [
                    rarityName(weapon.rarity),
                ]),
            ]),
            el("div", "hg-rarity-swatches hg-rarity-group", {}, rarityButtons),
        ]);

        const missingErr = validation.errors.find(
            (e) => e.code === "MISSING_BARREL" && e.weaponIndex === index
        );
        const children: HTMLElement[] = [header];
        if (missingErr) {
            children.push(
                el("div", "hg-inline-warn ol-thin", { role: "alert" }, [
                    `⚠ ${t("hangar.missingBarrelNotice", {
                        have: Number(missingErr.params.have ?? 0),
                        used: Number(missingErr.params.used ?? 1),
                    })}`,
                ])
            );
        }
        children.push(rarityRow);

        // Numeric angle inputs (mount & aim)
        if (def.mountType !== "body") {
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

            const angleGridChildren: HTMLElement[] = [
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

                angleGridChildren.push(
                    el("label", "hg-angle-field", {}, [
                        el("span", "hg-sel-label ol-thin", {}, [t("hangar.aimAngleLabel")]),
                        aimInput,
                    ])
                );
            }

            children.push(el("div", "hg-angle-grid", {}, angleGridChildren));
            if (def.mountType === "barrel") {
                children.push(el("div", "hg-angle-hint", {}, [t("hangar.aimRangeHint")]));
            }

            const layerInfo = getWeaponLayer(loadout.weapons, index);
            if (layerInfo) {
                const layerButtons: HTMLElement[] = [];
                if (!readonly) {
                    for (const dir of [-1, 1] as const) {
                        const text = t(dir > 0 ? "hangar.layerUp" : "hangar.layerDown");
                        const btn = el(
                            "button",
                            "ab ab-gray hg-btn-xs hg-layer-btn",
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
                children.push(
                    el("div", "hg-sel-row hg-layer-row", {}, [
                        el("span", "hg-sel-label ol-thin", { "data-weapon-layer": String(layerInfo.layer) }, [
                            t("hangar.layerLabel", { layer: layerInfo.layer, total: layerInfo.total }),
                        ]),
                        el("div", "hg-layer-group", {}, layerButtons),
                    ]),
                    el("div", "hg-angle-hint", {}, [t(readonly ? "hangar.layerHintReadonly" : "hangar.layerHint")])
                );
            }
        }

        // Live stats grid computed from shared/src/loadout/stats.ts
        const statItems: [string, string][] = [];
        if (stats.mountType === "body") {
            statItems.push([t("hangar.statBodyBonus"), `+${stats.bodyDamageBonus}`]);
        } else {
            statItems.push([t("hangar.statDamage"), fmtNum(stats.damagePerShot ?? 0, 1)]);
            statItems.push([t("hangar.statPenetration"), fmtNum(stats.penetration ?? 0, 1)]);
            const rateStr =
                stats.barrelLayers > 1
                    ? t("hangar.statFireRateLayers", {
                          rate: fmtNum(stats.totalFireRatePerSec ?? 0, 2),
                          layers: stats.barrelLayers,
                      })
                    : t("hangar.statFireRateUnit", { rate: fmtNum(stats.fireRatePerSec ?? 0, 2) });
            statItems.push([t("hangar.statFireRate"), rateStr]);
            statItems.push([
                t("hangar.statBulletSpeed"),
                t("hangar.statBulletSpeedUnit", { speed: Math.round(stats.bulletSpeedPerSec ?? 0) }),
            ]);
            const rangeText =
                stats.range === null
                    ? t("hangar.statRangeCursor")
                    : def.kind === "drone"
                      ? t("hangar.statRangeAuto", { range: Math.round(stats.range) })
                      : t("hangar.statRangeUnit", { range: Math.round(stats.range) });
            statItems.push([t("hangar.statRange"), rangeText]);
            if (stats.droneCount !== null) {
                statItems.push([t("hangar.statDroneCount"), String(stats.droneCount)]);
            }
        }
        statItems.push([t("hangar.statFootprint"), `${stats.footprint}°`]);
        statItems.push([t("hangar.statFp"), String(stats.fp)]);

        const statsGrid = el(
            "div",
            "hg-wstats-grid",
            {},
            statItems.map(([label, val]) =>
                el("div", "hg-wstat", {}, [
                    el("span", "hg-wstat-k", {}, [label]),
                    el("span", "hg-wstat-v ol-thin", {}, [val]),
                ])
            )
        );
        children.push(el("div", "hg-wstats-title ol-thin", {}, [t("hangar.weaponStatsTitle")]), statsGrid);

        return el("div", "hg-card-block hg-sel-card", { "data-selected-weapon-index": String(index) }, children);
    }

    private renderFooter(
        loadout: CompactLoadout,
        readonly: boolean,
        validation: ValidationResult,
        savedId?: string
    ): void {
        const used = loadoutFP(loadout.weapons);
        const cap = validation.fpCap;
        this.fpFill.set(cap > 0 ? used / cap : 1);
        toggleClass(this.fpFill.root, "is-over", cap > 0 && used > cap);
        setText(this.fpLabel, t("hangar.firepower", { used, cap }));
        setPower(this.powerTag, readonly ? null : this.store.power(loadout.weapons, this.draftUnit));

        // Render clickable validation errors (on touch/narrow layouts, collapse missing barrels to one crisp line)
        if (!validation.valid) {
            const compactTouch = Boolean(this.coarseQuery?.matches || window.innerWidth <= 600);
            const missingBarrels = validation.errors.filter((e) => e.code === "MISSING_BARREL");
            const otherErrors = validation.errors.filter((e) => e.code !== "MISSING_BARREL");
            const displayErrors: Array<{ err: ValidationError; label: string }> = [];

            if (compactTouch && missingBarrels.length > 0) {
                const count = missingBarrels.length;
                displayErrors.push({
                    err: missingBarrels[0],
                    label: t(
                        count === 1 ? "hangar.missingBarrelsShort" : "hangar.missingBarrelsShortPlural",
                        { count }
                    ),
                });
                for (const err of otherErrors) {
                    displayErrors.push({ err, label: formatValidationError(err) });
                }
            } else {
                for (const err of validation.errors) {
                    displayErrors.push({ err, label: formatValidationError(err) });
                }
            }

            const chips = displayErrors.map(({ err, label }) => {
                const msg = formatValidationError(err);
                const isStatErr =
                    err.statIndex !== undefined ||
                    err.code === "STAT_EXCEEDS_CAP" ||
                    err.code === "STATS_SUM_INVALID" ||
                    err.code === "INVALID_STAT_VALUE";
                const isCoreErr = err.code === "MISSING_UNIT" || err.code === "UNKNOWN_CORE";
                const locatable =
                    err.weaponIndex !== undefined || isStatErr || isCoreErr || err.code === "FP_EXCEEDED";
                const chip = el(
                    "button",
                    `hg-error-chip ol-thin${locatable ? " is-clickable" : ""}`,
                    {
                        type: "button",
                        "data-error-code": err.code,
                        ...(err.weaponIndex !== undefined ? { "data-weapon-index": String(err.weaponIndex) } : {}),
                        ...(err.statIndex !== undefined ? { "data-stat-index": String(err.statIndex) } : {}),
                        title: err.weaponIndex !== undefined ? `${msg} — ${t("hangar.errorLocateHint")}` : msg,
                    },
                    [`⚠ ${label}`]
                );
                noFocus(chip);
                if (err.weaponIndex !== undefined) {
                    const targetIdx = err.weaponIndex;
                    chip.addEventListener("click", () => {
                        this.editor.select(targetIdx);
                        this.activeTab = "weapons";
                        this.setMobilePanel("weapons", false);
                        this.refresh();
                    });
                } else if (isCoreErr) {
                    chip.addEventListener("click", () => {
                        this.activeTab = "core";
                        this.setMobilePanel("core", false);
                        this.refresh();
                    });
                } else if (isStatErr) {
                    chip.addEventListener("click", () => {
                        this.activeTab = "stats";
                        this.setMobilePanel("stats", false);
                        this.refresh();
                    });
                } else if (err.code === "FP_EXCEEDED") {
                    chip.addEventListener("click", () => {
                        this.activeTab = "weapons";
                        this.setMobilePanel("weapons", false);
                        this.refresh();
                    });
                }
                return chip;
            });
            this.errorsListEl.replaceChildren(...chips);
            this.errorsListEl.hidden = false;
            this.feedbackEl.hidden = !this.feedbackText;
        } else {
            this.errorsListEl.replaceChildren();
            this.errorsListEl.hidden = true;
            this.feedbackEl.hidden = false;
            if (!this.feedbackText) {
                if (readonly || this.needsCheckpoint(this.draftUnit)) {
                    setText(this.feedbackEl, t(readonly ? "hangar.readonlyBanner" : "hangar.checkpointOnly"));
                    this.feedbackEl.dataset.tone = "warn";
                } else {
                    setText(this.feedbackEl, "");
                    this.feedbackEl.dataset.tone = "";
                }
            }
        }

        this.testDriveBtn.disabled = !validation.valid;
        this.testDriveBtn.title = validation.valid ? "" : t("hangar.testDriveBlockedInvalid");

        if (readonly) {
            this.footerActionBtn.disabled = this.store.owned;
            this.footerActionBtn.title = "";
            this.footerActionBtn.className = "ab ab-green hg-footer-action";
            setText(this.footerActionBtn, t(this.store.owned ? "hangar.ownedRequired" : "hangar.duplicateAndEdit"));
        } else {
            const zone = this.options.zone?.();
            const isCurrent =
                savedId !== undefined && savedId === this.getActiveId() && (!zone || this.draftUnit === zone.unit);
            const blockedByInvalid = !validation.valid;
            this.footerActionBtn.disabled = isCurrent || blockedByInvalid || this.needsCheckpoint(this.draftUnit);
            this.footerActionBtn.title = blockedByInvalid ? t("hangar.setActiveBlockedInvalid") : "";
            this.footerActionBtn.className = isCurrent
                ? "ab ab-green hg-footer-action"
                : "ab ab-blue hg-footer-action";
            setText(this.footerActionBtn, isCurrent ? t("hangar.alreadyActive") : t("hangar.setActive"));
        }
    }
}
