import {
    RARITIES,
    WEAPONS,
    WEAPON_BY_ID,
    type Rarity,
    type WeaponDef,
    type WeaponId,
} from "../../../shared/src";
import {
    shownValue,
    tuneField,
    tuneFields,
    tuned,
    type TuneField,
    type TuneGroup,
    type Tuning,
    type TuningState,
} from "../../../shared/src/catalog/tuning";
import { writtenWeapon } from "../../../shared/src/catalog/weapons";
import type { LoadoutStore } from "../hangar/store";
import { formatCombat, localizeText, t } from "../i18n";
import type { DiepNetClient } from "../net/client";
import type { WorldState } from "../protocol/state";
import { closeButton, el, noFocus, setText, shade, toggleClass } from "../ui/arena/dom";
import { isModalOpen } from "../ui/overlay";
import { createBarrelCell, rarityTextColor } from "../ui/components/barrelCell";
import { confirmDialog } from "../ui/components/confirmDialog";
import { weaponStatsForDef } from "../ui/components/weaponSummary";
import {
    computeSaveIndicator,
    currentFactor,
    factorToSlider,
    formatClockTime,
    formatDeltaPct,
    formatTunedNumber,
    isFieldChanged,
    matchesWeaponSearch,
    parseTunedInput,
    releasedFactor,
    releasedWeapon,
    sliderToFactor,
    stepShownValue,
    typedShownToFactor,
    weaponHasChanges,
} from "./tuningMath";

export const TUNING_STORAGE_KEY = "coretank:tuningPanel";
const SEND_THROTTLE_MS = 150;
const EMPTY_TUNING_STATE: TuningState = { tuning: {}, savedAt: null, log: [] };

interface StoredTuningPref {
    open?: boolean;
    weapon?: WeaponId;
    rarity?: Rarity;
}

interface FieldRowDom {
    readonly field: TuneField;
    readonly rowEl: HTMLElement;
    readonly nameEl: HTMLElement;
    readonly deltaEl: HTMLElement;
    readonly resetBtn: HTMLButtonElement;
    readonly sliderEl: HTMLInputElement;
    readonly fillEl: HTMLElement;
    readonly inputEl: HTMLInputElement;
    readonly unitEl: HTMLElement | null;
}

interface PendingCommand {
    readonly kind: WeaponId;
    readonly key: string;
    readonly factor: number;
    readonly isReleased: boolean;
}

function loadStoredPref(): { readonly stored: boolean; readonly open: boolean; readonly weapon: WeaponId | null; readonly rarity: Rarity | null } {
    try {
        if (typeof window === "undefined" || !window.localStorage) {
            return { stored: false, open: true, weapon: null, rarity: null };
        }
        const raw = window.localStorage.getItem(TUNING_STORAGE_KEY);
        if (raw === null) return { stored: false, open: true, weapon: null, rarity: null };
        const parsed = JSON.parse(raw) as StoredTuningPref;
        const weapon = typeof parsed.weapon === "string" && parsed.weapon in WEAPON_BY_ID ? (parsed.weapon as WeaponId) : null;
        const rarity = typeof parsed.rarity === "number" && Number.isInteger(parsed.rarity) && parsed.rarity >= 0 && parsed.rarity < RARITIES.length
            ? (parsed.rarity as Rarity)
            : null;
        return { stored: true, open: parsed.open !== false, weapon, rarity };
    } catch {
        return { stored: false, open: true, weapon: null, rarity: null };
    }
}

function saveStoredPref(pref: StoredTuningPref): void {
    try {
        if (typeof window !== "undefined" && window.localStorage) {
            window.localStorage.setItem(TUNING_STORAGE_KEY, JSON.stringify(pref));
        }
    } catch {
        // Ignore storage quota / private-mode failures
    }
}

function formatSummaryNumber(value: number): string {
    if (!Number.isFinite(value) || value <= 0) return "0";
    if (value >= 1_000_000) return formatCombat(value);
    return formatTunedNumber(value >= 100 ? Math.round(value) : value, false);
}

/**
 * Right-edge Sandbox balancing panel (florr flat style).
 * Shown only while alive or dead in Sandbox; never pauses the game or steals driving keys
 * unless a numeric or search input is focused.
 */
export class TuningPanel {
    public readonly root: HTMLElement;

    private readonly titleEl: HTMLElement;
    private readonly weaponNameEl: HTMLElement;
    private readonly closeBtn: HTMLButtonElement;
    private readonly weaponStripEl: HTMLElement;
    private readonly pickerEl: HTMLElement;
    private readonly searchInput: HTMLInputElement;
    private readonly pickerGridEl: HTMLElement;
    private readonly pickerCells = new Map<WeaponId, HTMLElement>();
    private readonly rarityLblEl: HTMLElement;
    private readonly rarityNameEl: HTMLElement;
    private readonly rarityNoteEl: HTMLElement;
    private readonly rarityBtns: HTMLButtonElement[] = [];
    private readonly summaryDpsLbl: HTMLElement;
    private readonly summaryDpsVal: HTMLElement;
    private readonly summaryHitsLbl: HTMLElement;
    private readonly summaryHitsVal: HTMLElement;
    private readonly summaryRangeLbl: HTMLElement;
    private readonly summaryRangeVal: HTMLElement;
    private readonly valuesEl: HTMLElement;
    private readonly undoBtn: HTMLButtonElement;
    private readonly resetWeaponBtn: HTMLButtonElement;
    private readonly resetAllBtn: HTMLButtonElement;
    private readonly saveEl: HTMLElement;
    private readonly logToggleBtn: HTMLButtonElement;
    private readonly logListEl: HTMLElement;

    private rows: FieldRowDom[] = [];
    private rowByKey = new Map<string, FieldRowDom>();

    private inSandbox = false;
    private hasStoredPref: boolean;
    private desiredOpen: boolean;
    private open = false;
    private pickerOpen = false;
    private logOpen = false;
    private hasExplicitRarity: boolean;
    private hasExplicitWeapon: boolean;
    private weapon: WeaponId;
    private rarity: Rarity;

    private tuningState: TuningState = EMPTY_TUNING_STATE;
    private lastTuningRef: TuningState | null = null;
    private lastLoadoutSig = "";
    private lastSaveCheckMs = 0;

    // Hand-wins tracking while dragging a slider or editing a number
    private heldKey: string | null = null;
    private focusedKey: string | null = null;
    private focusedOriginal = "";
    private focusedReverted = false;
    private localDraft: { kind: WeaponId; key: string; factor: number } | null = null;
    private pendingCmd: PendingCommand | null = null;
    private throttleTimer: ReturnType<typeof setTimeout> | null = null;
    private lastSendAt = 0;
    private awaitingEcho = false;

    public constructor(
        private readonly net: DiepNetClient,
        private readonly loadouts: LoadoutStore,
        private readonly onOpenChange?: (open: boolean) => void
    ) {
        const pref = loadStoredPref();
        this.hasStoredPref = pref.stored;
        this.desiredOpen = pref.open;
        this.hasExplicitWeapon = pref.weapon !== null;
        this.hasExplicitRarity = pref.rarity !== null;
        this.weapon = pref.weapon ?? "cannon";
        this.rarity = pref.rarity ?? 0;

        this.titleEl = el("span", "tp-title", {}, [t("tuning.title")]);
        this.weaponNameEl = el("span", "tp-wname", {}, [localizeText(WEAPON_BY_ID[this.weapon].name)]);
        this.closeBtn = closeButton("tp-close", () => this.setOpen(false));
        this.closeBtn.dataset.tpAction = "close";
        this.closeBtn.setAttribute("aria-label", t("tuning.close"));
        this.closeBtn.title = t("tuning.close");
        const head = el("div", "tp-head", {}, [
            el("div", "tp-head-left", {}, [this.titleEl, this.weaponNameEl]),
            this.closeBtn,
        ]);

        // 1. Weapon strip + collapsible 40-weapon grid
        this.weaponStripEl = el("div", "tp-weapons", { role: "tablist", "aria-label": t("tuning.weaponAria") });
        this.searchInput = el("input", "tp-search", {
            type: "text",
            placeholder: t("tuning.searchPlaceholder"),
            "data-tp-search": "",
            "aria-label": t("tuning.searchPlaceholder"),
            autocomplete: "off",
            spellcheck: "false",
        });
        this.searchInput.addEventListener("input", () => this.filterPickerGrid());
        this.searchInput.addEventListener("keydown", (rawEv) => {
            const ev = rawEv as KeyboardEvent;
            ev.stopPropagation();
            if (ev.code === "Escape") {
                ev.preventDefault();
                if (this.searchInput.value) {
                    this.searchInput.value = "";
                    this.filterPickerGrid();
                } else {
                    this.setPickerOpen(false);
                }
                this.searchInput.blur();
            }
        });
        this.searchInput.addEventListener("keyup", (ev) => ev.stopPropagation());

        this.pickerGridEl = el("div", "tp-picker-grid", { role: "listbox", "aria-label": t("tuning.allWeapons") });
        this.pickerEl = el("div", "tp-picker", { hidden: true }, [this.searchInput, this.pickerGridEl]);

        // 2. Rarity swatches (preview only)
        this.rarityLblEl = el("span", "tp-sec-lbl", {}, [t("tuning.rarityLabel")]);
        this.rarityNameEl = el("span", "tp-rarity-name", {}, []);
        this.rarityNoteEl = el("span", "tp-rarity-note", {}, [t("tuning.rarityNote")]);
        const rarityStrip = el("div", "tp-rarities", { role: "radiogroup", "aria-label": t("tuning.rarityLabel") });
        for (let r = 0; r < RARITIES.length; r++) {
            const rarity = r as Rarity;
            const def = RARITIES[rarity];
            const btn = el("button", "tp-swatch", {
                type: "button",
                role: "radio",
                "aria-checked": String(rarity === this.rarity),
                "data-tp-rarity": String(rarity),
                title: localizeText(def.name),
                "aria-label": localizeText(def.name),
            });
            btn.style.setProperty("--r-fill", def.color);
            btn.style.setProperty("--r-bd", shade(def.color));
            noFocus(btn);
            btn.addEventListener("click", () => this.selectRarity(rarity));
            this.rarityBtns.push(btn);
            rarityStrip.append(btn);
        }
        const raritySection = el("div", "tp-rarity-sec", {}, [
            el("div", "tp-rarity-head", {}, [
                el("div", "tp-rarity-left", {}, [this.rarityLblEl, this.rarityNameEl]),
                this.rarityNoteEl,
            ]),
            rarityStrip,
        ]);

        // 3. One-line output summary (DPS & range)
        this.summaryDpsLbl = el("span", "tp-sum-lbl", {}, [t("tuning.dps")]);
        this.summaryDpsVal = el("span", "tp-sum-val", { "data-tp-summary": "dps" });
        this.summaryHitsLbl = el("span", "tp-sum-lbl", {}, [t("tuning.hits")]);
        this.summaryHitsVal = el("span", "tp-sum-val", { "data-tp-summary": "hits" });
        this.summaryRangeLbl = el("span", "tp-sum-lbl", {}, [t("tuning.range")]);
        this.summaryRangeVal = el("span", "tp-sum-val", { "data-tp-summary": "range" });
        const summaryBar = el("div", "tp-summary", {}, [
            el("div", "tp-sum-item", {}, [this.summaryDpsLbl, this.summaryDpsVal]),
            el("div", "tp-sum-item", {}, [this.summaryHitsLbl, this.summaryHitsVal]),
            el("div", "tp-sum-item", {}, [this.summaryRangeLbl, this.summaryRangeVal]),
        ]);

        const top = el("div", "tp-top", {}, [this.weaponStripEl, raritySection, summaryBar]);

        // 4. Scrollable values + overlay drawers (40-weapon picker & change log never push top/foot)
        this.valuesEl = el("div", "tp-values", { "data-tp-values": "" });

        // 5. Footer actions + save state + 6. Folded record toggle
        this.undoBtn = el("button", "tp-btn", { type: "button", "data-tp-action": "undo" }, [t("tuning.undo")]);
        noFocus(this.undoBtn);
        this.undoBtn.addEventListener("click", () => this.sendImmediate(["undo"]));

        this.resetWeaponBtn = el("button", "tp-btn tp-btn-warn", { type: "button", "data-tp-action": "reset-weapon" }, [
            t("tuning.resetWeapon"),
        ]);
        noFocus(this.resetWeaponBtn);
        this.resetWeaponBtn.addEventListener("click", () => this.confirmResetWeapon());

        this.resetAllBtn = el("button", "tp-btn tp-btn-danger", { type: "button", "data-tp-action": "reset-all" }, [
            t("tuning.resetAll"),
        ]);
        noFocus(this.resetAllBtn);
        this.resetAllBtn.addEventListener("click", () => this.confirmResetAll());

        this.saveEl = el("span", "tp-save", { "data-tp-save": "idle" }, []);
        this.logToggleBtn = el(
            "button",
            "tp-log-toggle",
            { type: "button", "data-tp-action": "toggle-log", "aria-expanded": "false" },
            []
        );
        noFocus(this.logToggleBtn);
        this.logToggleBtn.addEventListener("click", () => this.setLogOpen(!this.logOpen));

        this.logListEl = el("div", "tp-log", { hidden: true, "data-tp-log": "" });

        const body = el("div", "tp-body", {}, [this.valuesEl, this.pickerEl, this.logListEl]);
        const foot = el("div", "tp-foot", {}, [
            el("div", "tp-foot-btns", {}, [this.undoBtn, this.resetWeaponBtn, this.resetAllBtn]),
            el("div", "tp-foot-meta", {}, [this.saveEl, this.logToggleBtn]),
        ]);

        this.root = el(
            "aside",
            "ah-layer tp-panel",
            { id: "tuning-panel", "aria-label": t("tuning.panelAria") },
            [head, top, body, foot]
        );
        this.root.inert = true;

        // Pointer events on the panel must never fire weapons or pan the canvas
        for (const evName of ["pointerdown", "mousedown", "touchstart", "wheel"] as const) {
            this.root.addEventListener(evName, (ev) => ev.stopPropagation());
        }

        globalThis.addEventListener?.("keydown", (rawEv) => {
            const e = rawEv as KeyboardEvent;
            if (!this.open || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
            if (e.key !== "Escape" && e.code !== "Escape") return;
            const consoleRoot = typeof document !== "undefined" ? document.getElementById?.("nativeConsole") : null;
            if (consoleRoot && !consoleRoot.hidden) return;
            if (isModalOpen?.()) return;
            if (this.pickerOpen) {
                e.preventDefault();
                e.stopPropagation();
                this.setPickerOpen(false);
                return;
            }
            if (this.logOpen) {
                e.preventDefault();
                e.stopPropagation();
                this.setLogOpen(false);
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            this.setOpen(false);
        });

        this.loadouts.subscribe(() => {
            if (this.inSandbox) {
                this.lastLoadoutSig = "";
                this.renderWeaponStrip();
            }
        });

        this.syncRarityUi();
        this.rebuildFields();
        this.syncAllValues();
    }

    public get isOpen(): boolean {
        return this.open;
    }

    public toggle(): void {
        if (!this.inSandbox) return;
        this.setOpen(!this.open);
    }

    public setOpen(next: boolean, persist = true): void {
        if (persist) {
            this.hasStoredPref = true;
            this.desiredOpen = next;
            this.persistPref();
        }
        const visible = this.inSandbox && next;
        if (visible === this.open) return;
        this.open = visible;
        toggleClass(this.root, "is-on", visible);
        this.root.inert = !visible;
        if (!visible) {
            const active = typeof document !== "undefined" ? document.activeElement : null;
            if (active && typeof (active as HTMLElement).blur === "function" && this.root.contains?.(active as Node)) {
                (active as HTMLElement).blur();
            }
            this.flushPending();
            this.heldKey = null;
            this.focusedKey = null;
            this.setPickerOpen(false);
            this.setLogOpen(false);
        } else {
            this.renderWeaponStrip();
            this.syncAllValues();
            this.syncFooter(Date.now());
        }
        this.onOpenChange?.(visible);
    }

    public setPickerOpen(next: boolean): void {
        if (this.pickerOpen === next) return;
        if (next && this.logOpen) this.setLogOpen(false);
        this.pickerOpen = next;
        this.pickerEl.hidden = !next;
        const allBtn = this.weaponStripEl.querySelector<HTMLButtonElement>("[data-tp-action='toggle-picker']");
        if (allBtn) {
            toggleClass(allBtn, "is-active", next);
            allBtn.setAttribute("aria-expanded", String(next));
        }
        if (next) {
            this.renderPickerGrid();
            this.filterPickerGrid();
            this.searchInput.focus({ preventScroll: true });
        }
    }

    public setLogOpen(next: boolean): void {
        if (this.logOpen === next) return;
        if (next && this.pickerOpen) this.setPickerOpen(false);
        this.logOpen = next;
        this.logListEl.hidden = !next;
        this.logToggleBtn.setAttribute("aria-expanded", String(next));
        this.syncLogButtonText();
        if (next) this.renderLog();
    }

    public selectWeapon(kind: WeaponId, preferredRarity?: Rarity, persist = true): void {
        if (!(kind in WEAPON_BY_ID)) return;
        const weaponChanged = this.weapon !== kind;
        if (weaponChanged) {
            this.flushPending();
            this.heldKey = null;
            this.focusedKey = null;
            this.localDraft = null;
            this.weapon = kind;
        }
        if (preferredRarity !== undefined && !this.hasExplicitRarity) {
            this.rarity = preferredRarity;
            this.syncRarityUi();
        }
        if (persist) {
            this.hasExplicitWeapon = true;
            this.persistPref();
        }
        setText(this.weaponNameEl, localizeText(WEAPON_BY_ID[this.weapon].name));
        if (weaponChanged) this.rebuildFields();
        this.renderWeaponStrip();
        if (this.pickerOpen) this.syncPickerSelection();
        this.syncAllValues();
        this.syncFooter(Date.now());
    }

    public selectRarity(rarity: Rarity, persist = true): void {
        if (this.rarity === rarity) return;
        this.rarity = rarity;
        if (persist) {
            this.hasExplicitRarity = true;
            this.persistPref();
        }
        this.syncRarityUi();
        if (this.pickerOpen) this.renderPickerGrid();
        this.syncAllValues();
        if (this.logOpen) this.renderLog();
    }

    public setSearchQuery(query: string): void {
        this.searchInput.value = query;
        this.filterPickerGrid();
    }

    public applyLocale(): void {
        setText(this.titleEl, t("tuning.title"));
        setText(this.weaponNameEl, localizeText(WEAPON_BY_ID[this.weapon].name));
        this.closeBtn.setAttribute("aria-label", t("tuning.close"));
        this.closeBtn.title = t("tuning.close");
        this.root.setAttribute("aria-label", t("tuning.panelAria"));
        this.weaponStripEl.setAttribute("aria-label", t("tuning.weaponAria"));
        this.searchInput.placeholder = t("tuning.searchPlaceholder");
        this.searchInput.setAttribute("aria-label", t("tuning.searchPlaceholder"));
        this.pickerGridEl.setAttribute("aria-label", t("tuning.allWeapons"));
        setText(this.rarityLblEl, t("tuning.rarityLabel"));
        setText(this.rarityNoteEl, t("tuning.rarityNote"));
        for (let r = 0; r < this.rarityBtns.length; r++) {
            const name = localizeText(RARITIES[r].name);
            this.rarityBtns[r].title = name;
            this.rarityBtns[r].setAttribute("aria-label", name);
        }
        this.syncRarityUi();
        setText(this.summaryDpsLbl, t("tuning.dps"));
        setText(this.summaryHitsLbl, t("tuning.hits"));
        setText(this.summaryRangeLbl, t("tuning.range"));
        setText(this.undoBtn, t("tuning.undo"));
        setText(this.resetWeaponBtn, t("tuning.resetWeapon"));
        setText(this.resetAllBtn, t("tuning.resetAll"));
        this.lastLoadoutSig = "";
        this.renderWeaponStrip();
        if (this.pickerOpen) this.renderPickerGrid();
        this.rebuildFields();
        this.syncAllValues();
        this.syncFooter(Date.now());
        if (this.logOpen) this.renderLog();
    }

    public update(state: WorldState, inSandbox: boolean, nowPerfMs: number): void {
        const entering = inSandbox && !this.inSandbox;
        const leaving = !inSandbox && this.inSandbox;
        this.inSandbox = inSandbox;

        if (leaving) {
            this.setOpen(false, false);
            this.lastTuningRef = null;
            this.tuningState = EMPTY_TUNING_STATE;
            this.awaitingEcho = false;
            this.localDraft = null;
            return;
        }

        if (!inSandbox) return;

        if (entering) {
            this.pickInitialWeaponFromLoadout();
            const shouldOpen = this.hasStoredPref ? this.desiredOpen : true;
            this.setOpen(shouldOpen, false);
        }

        const nextState = state.tuning ?? EMPTY_TUNING_STATE;
        const tuningChanged = nextState !== this.lastTuningRef;
        if (tuningChanged) {
            this.lastTuningRef = nextState;
            this.tuningState = nextState;
            this.awaitingEcho = false;
            if (!this.heldKey) this.localDraft = null;
            if (this.open) {
                this.syncWeaponDots();
                this.syncAllValues();
                this.syncFooter(Date.now());
                if (this.logOpen) this.renderLog();
            }
        } else if (this.open && nowPerfMs - this.lastSaveCheckMs >= 400) {
            this.lastSaveCheckMs = nowPerfMs;
            this.syncSaveStatus(Date.now());
        }

        if (this.open) this.renderWeaponStrip();
    }

    private pickInitialWeaponFromLoadout(): void {
        const loadout = this.loadouts.getSelectedLoadout();
        const first = loadout?.weapons[0];
        if (!first) return;
        if (!this.hasExplicitWeapon) {
            this.weapon = first.kind;
            setText(this.weaponNameEl, localizeText(WEAPON_BY_ID[this.weapon].name));
            this.rebuildFields();
        }
        if (!this.hasExplicitRarity) {
            const match = loadout.weapons.find((w) => w.kind === this.weapon) ?? first;
            this.rarity = match.rarity;
            this.syncRarityUi();
        }
    }

    private persistPref(): void {
        saveStoredPref({ open: this.desiredOpen, weapon: this.weapon, rarity: this.rarity });
    }

    private effectiveTuning(): Tuning {
        const base = this.tuningState.tuning;
        if (!this.localDraft) return base;
        const { kind, key, factor } = this.localDraft;
        return {
            ...base,
            [kind]: { ...(base[kind] ?? {}), [key]: factor },
        };
    }

    private mountedWeapons(): readonly { readonly kind: WeaponId; readonly rarity: Rarity }[] {
        const loadout = this.loadouts.getSelectedLoadout();
        const out: { kind: WeaponId; rarity: Rarity }[] = [];
        const seen = new Set<WeaponId>();
        for (const w of loadout?.weapons ?? []) {
            if (seen.has(w.kind) || !(w.kind in WEAPON_BY_ID)) continue;
            seen.add(w.kind);
            out.push({ kind: w.kind, rarity: w.rarity });
        }
        return out;
    }

    private renderWeaponStrip(): void {
        const mounted = this.mountedWeapons();
        const hasCurrent = mounted.some((m) => m.kind === this.weapon);
        const list = hasCurrent ? mounted : [...mounted, { kind: this.weapon, rarity: this.rarity }];
        const sig = `${this.weapon}|${this.pickerOpen ? 1 : 0}|${list.map((m) => `${m.kind}:${m.rarity}`).join(",")}`;
        if (sig === this.lastLoadoutSig) {
            this.syncWeaponDots();
            return;
        }
        this.lastLoadoutSig = sig;

        const tuning = this.effectiveTuning();
        const nodes: HTMLElement[] = [];
        for (const item of list) {
            const active = item.kind === this.weapon;
            const cell = createBarrelCell({
                kind: item.kind,
                rarity: item.rarity,
                pressable: true,
                extraClass: `tp-wcell${active ? " is-active" : ""}`,
            });
            cell.setAttribute("role", "tab");
            cell.setAttribute("aria-selected", String(active));
            cell.title = localizeText(WEAPON_BY_ID[item.kind].name);
            const dot = el("span", "tp-dot", { "aria-hidden": "true" });
            dot.hidden = !weaponHasChanges(tuning, item.kind);
            cell.append(dot);
            cell.addEventListener("click", () => {
                this.setPickerOpen(false);
                this.selectWeapon(item.kind, item.rarity);
            });
            nodes.push(cell);
        }

        const allBtn = el(
            "button",
            `tp-all-btn${this.pickerOpen ? " is-active" : ""}`,
            {
                type: "button",
                "data-tp-action": "toggle-picker",
                "aria-expanded": String(this.pickerOpen),
                title: t("tuning.allWeapons"),
                "aria-label": t("tuning.allWeapons"),
            },
            [el("span", "tp-all-plus", {}, ["+"]), el("span", "tp-all-sub", {}, [String(WEAPONS.length)])]
        );
        noFocus(allBtn);
        allBtn.addEventListener("click", () => this.setPickerOpen(!this.pickerOpen));
        nodes.push(allBtn);

        this.weaponStripEl.replaceChildren(...nodes);
    }

    private renderPickerGrid(): void {
        this.pickerCells.clear();
        const tuning = this.effectiveTuning();
        const nodes: HTMLElement[] = [];
        for (const def of WEAPONS) {
            const active = def.id === this.weapon;
            const cell = createBarrelCell({
                kind: def.id,
                rarity: this.rarity,
                named: true,
                pressable: true,
                extraClass: `tp-pick-cell${active ? " is-active" : ""}`,
            });
            cell.setAttribute("role", "option");
            cell.setAttribute("aria-selected", String(active));
            cell.title = `${def.name.zh} / ${def.name.en}`;
            const dot = el("span", "tp-dot", { "aria-hidden": "true" });
            dot.hidden = !weaponHasChanges(tuning, def.id);
            cell.append(dot);
            cell.addEventListener("click", () => {
                this.selectWeapon(def.id);
                this.setPickerOpen(false);
            });
            this.pickerCells.set(def.id, cell);
            nodes.push(cell);
        }
        this.pickerGridEl.replaceChildren(...nodes);
        this.filterPickerGrid();
    }

    private filterPickerGrid(): void {
        const query = this.searchInput.value;
        for (const def of WEAPONS) {
            const cell = this.pickerCells.get(def.id);
            if (cell) cell.hidden = !matchesWeaponSearch(def, query);
        }
    }

    private syncPickerSelection(): void {
        for (const [id, cell] of this.pickerCells) {
            const active = id === this.weapon;
            toggleClass(cell, "is-active", active);
            cell.setAttribute("aria-selected", String(active));
        }
    }

    private syncWeaponDots(): void {
        const tuning = this.effectiveTuning();
        for (const cell of this.weaponStripEl.querySelectorAll<HTMLElement>(".tp-wcell")) {
            const kind = cell.dataset.stack as WeaponId | undefined;
            const dot = cell.querySelector<HTMLElement>(".tp-dot");
            if (kind && dot) dot.hidden = !weaponHasChanges(tuning, kind);
        }
        for (const [kind, cell] of this.pickerCells) {
            const dot = cell.querySelector<HTMLElement>(".tp-dot");
            if (dot) dot.hidden = !weaponHasChanges(tuning, kind);
        }
    }

    private syncRarityUi(): void {
        const def = RARITIES[this.rarity];
        setText(this.rarityNameEl, localizeText(def.name));
        this.rarityNameEl.style.color = rarityTextColor(this.rarity);
        for (let r = 0; r < this.rarityBtns.length; r++) {
            const active = r === this.rarity;
            toggleClass(this.rarityBtns[r], "is-active", active);
            this.rarityBtns[r].setAttribute("aria-checked", String(active));
        }
    }

    private groupHeading(group: TuneGroup): string {
        if (group === "gun") {
            if (this.weapon === "factory") return t("tuning.groupMinionGun");
            if (this.weapon === "rocket") return t("tuning.groupRearSpray");
            return t("tuning.groupGun");
        }
        if (group === "special") return t("tuning.groupSpecial");
        if (this.weapon === "factory") return t("tuning.groupMinion");
        if (this.weapon === "beastcage") return t("tuning.groupBeast");
        return t(WEAPON_BY_ID[this.weapon].kind === "drone" ? "tuning.groupDrone" : "tuning.groupShot");
    }

    private rebuildFields(): void {
        this.rows = [];
        this.rowByKey.clear();
        const base = writtenWeapon(this.weapon);
        if (!base) {
            this.valuesEl.replaceChildren();
            return;
        }
        const fields = tuneFields(base);
        const groups = new Set<TuneGroup>(fields.map((f) => f.group));
        const showShotHead = groups.size > 1;
        const nodes: HTMLElement[] = [];
        let activeGroup: TuneGroup | null = null;

        for (const field of fields) {
            if (field.group !== activeGroup) {
                activeGroup = field.group;
                if (activeGroup !== "shot" || showShotHead) {
                    nodes.push(el("div", "tp-group-head", { "data-tp-group": activeGroup }, [this.groupHeading(activeGroup)]));
                }
            }

            const nameEl = el("span", "tp-fname", {}, [localizeText(field.name)]);
            const deltaEl = el("span", "tp-delta", { hidden: true });
            const resetBtn = el(
                "button",
                "tp-reset",
                {
                    type: "button",
                    hidden: true,
                    "data-tp-reset": field.key,
                    title: t("tuning.resetField"),
                    "aria-label": t("tuning.resetField"),
                },
                ["↺"]
            );
            noFocus(resetBtn);
            resetBtn.addEventListener("click", () => {
                if (this.localDraft?.kind === this.weapon && this.localDraft.key === field.key) {
                    this.localDraft = null;
                }
                this.sendImmediate(["reset", this.weapon, field.key]);
            });

            const inputEl = el("input", "tp-num", {
                type: "text",
                inputmode: "decimal",
                autocomplete: "off",
                spellcheck: "false",
                "data-tp-input": field.key,
                "aria-label": localizeText(field.name),
            });
            const unitEl = field.unit ? el("span", "tp-unit", {}, [field.unit]) : null;
            const numBox = el("div", "tp-numbox", {}, unitEl ? [inputEl, unitEl] : [inputEl]);

            const sliderEl = el("input", "tp-slider", {
                type: "range",
                min: "-1",
                max: "1",
                step: "0.002",
                value: "0",
                "data-tp-slider": field.key,
                "aria-label": localizeText(field.name),
            });
            const fillEl = el("div", "tp-fill", { "aria-hidden": "true" });
            const sliderWrap = el("div", "tp-slider-wrap", {}, [
                el("div", "tp-track", { "aria-hidden": "true" }),
                fillEl,
                el("div", "tp-center-mark", { "aria-hidden": "true" }),
                sliderEl,
            ]);

            const rowEl = el("div", "tp-row", { "data-tp-field": field.key }, [
                el("div", "tp-row-top", {}, [
                    nameEl,
                    el("div", "tp-fcontrols", {}, [deltaEl, resetBtn, numBox]),
                ]),
                sliderWrap,
            ]);

            const row: FieldRowDom = { field, rowEl, nameEl, deltaEl, resetBtn, sliderEl, fillEl, inputEl, unitEl };
            this.bindRowEvents(row);
            this.rows.push(row);
            this.rowByKey.set(field.key, row);
            nodes.push(rowEl);
        }

        this.valuesEl.replaceChildren(...nodes);
    }

    private bindRowEvents(row: FieldRowDom): void {
        const { field, sliderEl, inputEl } = row;

        const beginHold = () => {
            this.heldKey = field.key;
        };
        const endHold = () => {
            if (this.heldKey !== field.key) return;
            this.heldKey = null;
            this.flushPending();
            sliderEl.blur();
        };

        sliderEl.addEventListener("pointerdown", beginHold);
        sliderEl.addEventListener("mousedown", beginHold);
        sliderEl.addEventListener("touchstart", beginHold, { passive: true });
        sliderEl.addEventListener("pointerup", endHold);
        sliderEl.addEventListener("mouseup", endHold);
        sliderEl.addEventListener("pointercancel", endHold);
        sliderEl.addEventListener("change", endHold);
        sliderEl.addEventListener("keydown", (ev) => ev.stopPropagation());
        sliderEl.addEventListener("keyup", (ev) => ev.stopPropagation());

        sliderEl.addEventListener("input", () => {
            const base = writtenWeapon(this.weapon);
            if (!base) return;
            const relF = releasedFactor(this.weapon, field.key);
            const res = sliderToFactor(Number(sliderEl.value), field, base, this.rarity, relF);
            if (Math.abs(res.snappedT - Number(sliderEl.value)) > 1e-4) {
                sliderEl.value = String(res.snappedT);
            }
            this.localDraft = { kind: this.weapon, key: field.key, factor: res.factor };
            this.syncRow(row, base, releasedWeapon(this.weapon), this.effectiveTuning(), true);
            this.syncSummary();
            this.syncWeaponDots();
            this.queueTune(this.weapon, field.key, res.factor, res.isReleased, false);
        });

        inputEl.addEventListener("focus", () => {
            this.focusedKey = field.key;
            this.focusedReverted = false;
            const plain = inputEl.value.replace(/,/g, "");
            this.focusedOriginal = plain;
            inputEl.value = plain;
            inputEl.select();
        });

        inputEl.addEventListener("keydown", (rawEv) => {
            const ev = rawEv as KeyboardEvent;
            ev.stopPropagation();
            if (ev.code === "Enter") {
                ev.preventDefault();
                this.commitTypedRow(row);
                inputEl.blur();
            } else if (ev.code === "Escape") {
                ev.preventDefault();
                this.focusedReverted = true;
                inputEl.value = this.focusedOriginal;
                inputEl.blur();
            } else if (ev.code === "ArrowUp" || ev.code === "ArrowDown") {
                ev.preventDefault();
                const parsed = parseTunedInput(inputEl.value);
                if (!Number.isFinite(parsed)) return;
                const nextShown = stepShownValue(parsed, field, ev.code === "ArrowUp" ? 1 : -1, ev.shiftKey);
                this.applyTypedShown(row, nextShown, true);
            }
        });
        inputEl.addEventListener("keyup", (ev) => ev.stopPropagation());

        inputEl.addEventListener("blur", () => {
            const wasFocused = this.focusedKey === field.key;
            this.focusedKey = null;
            if (wasFocused && !this.focusedReverted) {
                this.commitTypedRow(row);
            }
            this.focusedReverted = false;
            const base = writtenWeapon(this.weapon);
            if (base) this.syncRow(row, base, releasedWeapon(this.weapon), this.effectiveTuning(), false);
        });
    }

    private commitTypedRow(row: FieldRowDom): void {
        const parsed = parseTunedInput(row.inputEl.value);
        if (!Number.isFinite(parsed)) return;
        this.applyTypedShown(row, parsed, false);
    }

    private applyTypedShown(row: FieldRowDom, typedShown: number, keepPlainInInput: boolean): void {
        const base = writtenWeapon(this.weapon);
        if (!base) return;
        const relF = releasedFactor(this.weapon, row.field.key);
        const res = typedShownToFactor(typedShown, row.field, base, this.rarity, relF);
        if (!res) return;
        const curF = currentFactor(this.effectiveTuning(), this.weapon, row.field.key);
        if (Math.abs(res.factor - curF) <= 1e-4) return;
        this.localDraft = { kind: this.weapon, key: row.field.key, factor: res.factor };
        this.syncRow(row, base, releasedWeapon(this.weapon), this.effectiveTuning(), false);
        if (keepPlainInInput) {
            const nowDef = tuned(base, this.effectiveTuning()[this.weapon]);
            const nowVal = shownValue(row.field, nowDef, this.rarity);
            row.inputEl.value = formatTunedNumber(nowVal, row.field.whole).replace(/,/g, "");
            row.inputEl.select();
        }
        this.syncSummary();
        this.syncWeaponDots();
        this.queueTune(this.weapon, row.field.key, res.factor, res.isReleased, true);
    }

    private syncAllValues(): void {
        const base = writtenWeapon(this.weapon);
        if (!base) return;
        const relDef = releasedWeapon(this.weapon);
        const tuning = this.effectiveTuning();
        for (const row of this.rows) {
            if (this.heldKey === row.field.key) continue;
            this.syncRow(row, base, relDef, tuning, false);
        }
        this.syncSummary();
    }

    private syncRow(
        row: FieldRowDom,
        base: WeaponDef,
        relDef: WeaponDef,
        tuning: Tuning,
        fromSlider: boolean
    ): void {
        const { field } = row;
        const curF = currentFactor(tuning, this.weapon, field.key);
        const relF = releasedFactor(this.weapon, field.key);
        const changed = isFieldChanged(tuning, this.weapon, field.key);
        const nowDef = tuned(base, tuning[this.weapon]);
        const nowVal = shownValue(field, nowDef, this.rarity);
        const relVal = shownValue(field, relDef, this.rarity);

        toggleClass(row.rowEl, "is-changed", changed);
        if (this.focusedKey !== field.key) {
            row.inputEl.value = formatTunedNumber(nowVal, field.whole);
        }

        const sliderT = factorToSlider(curF, relF);
        if (!fromSlider) row.sliderEl.value = String(sliderT);
        const pct = ((sliderT + 1) * 50);
        if (changed) {
            const left = Math.min(50, pct);
            const width = Math.abs(pct - 50);
            row.fillEl.hidden = false;
            row.fillEl.style.left = `${left.toFixed(2)}%`;
            row.fillEl.style.width = `${width.toFixed(2)}%`;
        } else {
            row.fillEl.hidden = true;
        }

        const deltaText = changed ? formatDeltaPct(nowVal, relVal) : "";
        row.deltaEl.hidden = !deltaText;
        if (deltaText) {
            setText(row.deltaEl, deltaText);
        }
        row.resetBtn.hidden = !changed;
    }

    private syncSummary(): void {
        const base = writtenWeapon(this.weapon);
        if (!base) return;
        const relDef = releasedWeapon(this.weapon);
        const nowDef = tuned(base, this.effectiveTuning()[this.weapon]);
        const relStats = weaponStatsForDef(this.weapon, this.rarity, relDef);
        const nowStats = weaponStatsForDef(this.weapon, this.rarity, nowDef);
        this.renderSummaryPair(this.summaryDpsVal, relStats.damagePerSec, nowStats.damagePerSec);
        this.renderSummaryPair(this.summaryHitsVal, relStats.hits, nowStats.hits);
        this.renderSummaryPair(this.summaryRangeVal, relStats.range ?? 0, nowStats.range ?? 0);
    }

    private renderSummaryPair(host: HTMLElement, relVal: number, nowVal: number): void {
        if (relVal <= 0 && nowVal <= 0) {
            host.replaceChildren(el("span", "tp-sum-same", {}, ["—"]));
            return;
        }
        const relTxt = formatSummaryNumber(relVal);
        const nowTxt = formatSummaryNumber(nowVal);
        const diff = Math.abs(nowVal - relVal) > Math.max(0.05, relVal * 0.002);
        if (!diff || relTxt === nowTxt) {
            host.replaceChildren(el("span", "tp-sum-same", {}, [nowTxt]));
            return;
        }
        const cls = nowVal > relVal ? "is-up" : "is-down";
        host.replaceChildren(
            el("span", "tp-sum-old", {}, [relTxt]),
            el("span", "tp-sum-arrow", {}, [" → "]),
            el("span", `tp-sum-new ${cls}`, {}, [nowTxt])
        );
    }

    private syncFooter(nowMs: number): void {
        const tuning = this.effectiveTuning();
        const hasLog = this.tuningState.log.length > 0;
        const weaponChanged = weaponHasChanges(tuning, this.weapon);
        const anyChanged = WEAPONS.some((w) => weaponHasChanges(tuning, w.id));
        this.undoBtn.disabled = !hasLog;
        this.resetWeaponBtn.disabled = !weaponChanged;
        this.resetAllBtn.disabled = !anyChanged;
        this.syncLogButtonText();
        this.syncSaveStatus(nowMs);
    }

    private syncLogButtonText(): void {
        const count = this.tuningState.log.length;
        const arrow = this.logOpen ? "▾" : "▸";
        setText(this.logToggleBtn, `${t("tuning.record")} (${count}) ${arrow}`);
    }

    private syncSaveStatus(nowMs: number): void {
        const pendingCount = (this.pendingCmd ? 1 : 0) + (this.awaitingEcho ? 1 : 0);
        const ind = computeSaveIndicator(this.tuningState, pendingCount, nowMs);
        this.saveEl.dataset.tpSave = ind.kind;
        toggleClass(this.saveEl, "is-saved", ind.kind === "saved");
        toggleClass(this.saveEl, "is-saving", ind.kind === "saving");
        toggleClass(this.saveEl, "is-failed", ind.kind === "failed");
        if (ind.kind === "saved") setText(this.saveEl, t("tuning.savedAt", { time: ind.time }));
        else if (ind.kind === "saving") setText(this.saveEl, t("tuning.saving"));
        else if (ind.kind === "failed") setText(this.saveEl, t("tuning.saveFailed"));
        else setText(this.saveEl, t("tuning.saveIdle"));
    }

    private renderLog(): void {
        const entries = this.tuningState.log;
        if (entries.length === 0) {
            this.logListEl.replaceChildren(el("div", "tp-log-empty", {}, [t("tuning.recordEmpty")]));
            return;
        }
        const rows: HTMLElement[] = [];
        for (const entry of entries) {
            const timeStr = formatClockTime(entry.at);
            for (const change of entry.values) {
                const base = writtenWeapon(change.kind);
                const field = tuneField(change.key);
                if (!base || !field) continue;
                const oldVal = shownValue(field, tuned(base, { [change.key]: change.from }), this.rarity);
                const newVal = shownValue(field, tuned(base, { [change.key]: change.to }), this.rarity);
                const oldStr = `${formatTunedNumber(oldVal, field.whole)}${field.unit}`;
                const newStr = `${formatTunedNumber(newVal, field.whole)}${field.unit}`;
                rows.push(
                    el("div", "tp-log-row", {}, [
                        el("span", "tp-log-time", {}, [timeStr]),
                        el("span", "tp-log-what", {}, [
                            `${localizeText(base.name)} · ${localizeText(field.name)}`,
                        ]),
                        el("span", "tp-log-diff", {}, [`${oldStr} → ${newStr}`]),
                        el("span", "tp-log-by", {}, [entry.by]),
                    ])
                );
            }
        }
        this.logListEl.replaceChildren(...rows);
    }

    private queueTune(kind: WeaponId, key: string, factor: number, isReleased: boolean, immediate: boolean): void {
        this.pendingCmd = { kind, key, factor, isReleased };
        if (immediate) {
            this.flushPending();
            return;
        }
        const elapsed = Date.now() - this.lastSendAt;
        if (elapsed >= SEND_THROTTLE_MS) {
            this.flushPending();
        } else if (this.throttleTimer === null) {
            this.throttleTimer = globalThis.setTimeout(() => {
                this.throttleTimer = null;
                this.flushPending();
            }, SEND_THROTTLE_MS - elapsed);
        }
        this.syncSaveStatus(Date.now());
    }

    private flushPending(): void {
        if (this.throttleTimer !== null) {
            clearTimeout(this.throttleTimer);
            this.throttleTimer = null;
        }
        if (!this.pendingCmd) return;
        const cmd = this.pendingCmd;
        this.pendingCmd = null;
        const args = cmd.isReleased
            ? ["reset", cmd.kind, cmd.key]
            : ["set", cmd.kind, cmd.key, String(cmd.factor)];
        this.sendImmediate(args);
    }

    private sendImmediate(args: string[]): void {
        this.lastSendAt = Date.now();
        this.awaitingEcho = true;
        this.net.sendCommand("ct_tune", args);
        this.syncSaveStatus(this.lastSendAt);
    }

    private confirmResetWeapon(): void {
        const wName = localizeText(WEAPON_BY_ID[this.weapon].name);
        confirmDialog(
            {
                title: t("tuning.resetWeaponTitle"),
                text: t("tuning.resetWeaponText", { weapon: wName }),
                ok: t("tuning.resetConfirm"),
                cancel: t("inventory.cancel"),
            },
            () => {
                this.localDraft = null;
                this.sendImmediate(["reset", this.weapon]);
            }
        );
    }

    private confirmResetAll(): void {
        confirmDialog(
            {
                title: t("tuning.resetAllTitle"),
                text: t("tuning.resetAllText"),
                ok: t("tuning.resetAllConfirm"),
                cancel: t("inventory.cancel"),
            },
            () => {
                this.localDraft = null;
                this.sendImmediate(["reset"]);
            }
        );
    }
}
