import { accountSettings } from "../accountUi";
import { t, type MessageKey } from "../../i18n";
import { closeButton, el, noFocus, setText, toggleClass, withIcon } from "./dom";
import { ICONS } from "./icons";
import { blockedNames, setBlocked } from "./chatBlocks";
import {
    BOOT_LAYOUT,
    type Convars,
    DEFAULT_ABILITY_KEY,
    DEFAULT_AUTO_TURRET_KEY,
    DEFAULT_DASH_KEY,
    DEFAULT_MAP_KEY,
    LAYOUTS,
    PHRASES_KEY,
    type RebindTarget,
    SCALES,
    TOGGLES,
    type UiLayout,
    ZONE_KEYS,
    type UiPrefs,
    activeUiLayout,
    findKeybindConflict,
    formatKeyCode,
    savePrefs,
} from "./settings";

type PanelId = "settings" | "controls";
type KeySpec = string | { readonly key: MessageKey } | { readonly dynamic: "abilityKey" | "dashKey" | "autoTurretKey" | "mapKey" };

export interface LayoutHooks {
    readonly isInMatch: () => boolean;
    readonly hasUnsavedEdits: () => boolean;
    readonly beforeReload: () => void;
}

const CONTROLS: readonly (MessageKey | readonly [readonly KeySpec[], MessageKey])[] = [
    "controls.sectionMoveShoot",
    [["W", "A", "S", "D"], "controls.move"],
    [[{ key: "controls.keyMouse" }], "controls.aim"],
    [[{ key: "controls.keyClick" }, { key: "controls.keySpace" }], "controls.shoot"],
    [[{ key: "controls.keyRightClick" }], "controls.secondary"],
    [[{ dynamic: "dashKey" }], "controls.dash"],
    [[{ dynamic: "abilityKey" }], "controls.ability"],
    [["E"], "controls.autoFire"],
    [["C"], "controls.autoSpin"],
    [[{ dynamic: "autoTurretKey" }], "controls.autoTurret"],
    "controls.sectionOther",
    [["B"], "controls.openHangar"],
    [["←", "→"], "controls.switchLoadout"],
    [["Enter"], "controls.spawnContinue"],
    [["Enter"], "controls.chat"],
    [["Tab"], "controls.channel"],
    [[formatKeyCode(PHRASES_KEY)], "controls.phrases"],
    [["Home"], "controls.console"],
    [["Esc"], "controls.closeWindow"],
    "controls.sectionExpedition",
    [[formatKeyCode(ZONE_KEYS.bag)], "inventory.title"],
    [[formatKeyCode(ZONE_KEYS.craft)], "panel.craft"],
    [[formatKeyCode(ZONE_KEYS.gear)], "gear.title"],
    [[formatKeyCode(ZONE_KEYS.stats)], "zone.statsTitle"],
    [[formatKeyCode(ZONE_KEYS.book)], "book.title"],
    [[{ dynamic: "mapKey" }], "controls.map"],
];

const SCALE_KEYS: readonly MessageKey[] = ["settings.scaleSmall", "settings.scaleMedium", "settings.scaleLarge"];
const LAYOUT_KEYS: Readonly<Record<UiLayout, MessageKey>> = {
    compact: "settings.layoutCompact",
    full: "settings.layoutFull",
};

/** Bottom-left menu buttons and the panels that open beside them. */
export class ArenaPanels {
    public readonly menu: HTMLElement;
    public readonly modal: HTMLElement;
    private readonly title: HTMLHeadingElement;
    private readonly closeBtn: HTMLButtonElement;
    private readonly body: HTMLElement;
    private readonly foot: HTMLElement;
    private readonly sourceLink: HTMLElement | null;
    private readonly buttons = new Map<PanelId, HTMLButtonElement>();
    private openId: PanelId | "" = "";
    private home = false;
    private listeningRebind: RebindTarget | null = null;
    private rebindError = "";
    private readonly rebindBtns = new Map<RebindTarget, { btn: HTMLButtonElement; reset: HTMLButtonElement }>();
    private rebindErrorEl: HTMLElement | null = null;
    private layoutNoteEl: HTMLElement | null = null;
    private layoutNoteTextEl: HTMLElement | null = null;
    private layoutReloadBtn: HTMLButtonElement | null = null;

    public constructor(
        private readonly convars: Convars,
        private readonly prefs: UiPrefs,
        private readonly applyPrefs: () => void,
        sourceLink: HTMLElement | null,
        private readonly layoutHooks?: LayoutHooks
    ) {
        this.sourceLink = sourceLink;
        this.menu = el("nav", "ah-layer ah-menu", { "aria-label": t("menu.ariaLabel") });
        const make = (id: PanelId, label: string, icon: string, cls: string) => {
            const button = withIcon(el("button", `ai ${cls}`, { type: "button", "aria-label": label, title: label,
                "aria-expanded": "false", "aria-controls": "arena-panel" }), icon);
            noFocus(button);
            button.addEventListener("click", () => this.toggle(id));
            this.buttons.set(id, button);
            this.menu.append(button);
            return button;
        };
        make("controls", t("menu.controls"), ICONS.keys, "ai-keys");
        make("settings", t("menu.settings"), ICONS.gear, "ai-settings");
        if (sourceLink) {
            sourceLink.className = "ai";
            sourceLink.textContent = "";
            sourceLink.setAttribute("aria-label", t("menu.sourceCode"));
            sourceLink.setAttribute("title", t("menu.sourceCode"));
            withIcon(sourceLink, ICONS.code);
            this.menu.append(sourceLink);
        }

        this.title = el("h2", "ol");
        this.closeBtn = closeButton("", () => this.close());
        this.body = el("div", "ah-modal-body");
        this.foot = el("div", "ah-modal-foot ol");
        this.modal = el("section", "ap ah-layer ah-modal", { id: "arena-panel", role: "dialog", "aria-label": t("menu.panel") },
            [el("div", "ah-modal-head", {}, [this.title, this.closeBtn]), this.body, this.foot]);
        this.modal.inert = true;

        window.addEventListener("keydown", e => {
            if (this.listeningRebind) {
                if (e.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                e.stopPropagation();
                if (e.code === "Escape" || e.key === "Escape") {
                    this.stopRebind();
                    return;
                }
                if (e.code === "Home" || !e.code) return;
                const target = this.listeningRebind;
                this.tryApplyRebind(target, e.code);
                this.stopRebind();
                return;
            }
            if (this.openId && (e.key === "Escape" || e.code === "Escape") && !e.defaultPrevented) {
                e.preventDefault();
                this.close();
            }
        });
    }

    public get isOpen(): boolean { return this.openId !== ""; }

    public applyLocale(): void {
        this.menu.setAttribute("aria-label", t("menu.ariaLabel"));
        const controlsBtn = this.buttons.get("controls");
        if (controlsBtn) {
            controlsBtn.setAttribute("aria-label", t("menu.controls"));
            controlsBtn.title = t("menu.controls");
        }
        const settingsBtn = this.buttons.get("settings");
        if (settingsBtn) {
            settingsBtn.setAttribute("aria-label", t("menu.settings"));
            settingsBtn.title = t("menu.settings");
        }
        if (this.sourceLink) {
            this.sourceLink.setAttribute("aria-label", t("menu.sourceCode"));
            this.sourceLink.title = t("menu.sourceCode");
        }
        this.closeBtn.setAttribute("aria-label", t("menu.close"));
        this.closeBtn.title = t("menu.closeEsc");
        if (this.openId === "settings") {
            this.modal.setAttribute("aria-label", t("menu.settings"));
            this.buildSettings();
        } else if (this.openId === "controls") {
            this.modal.setAttribute("aria-label", t("menu.controls"));
            this.buildControls();
        } else {
            this.modal.setAttribute("aria-label", t("menu.panel"));
        }
    }

    /** `home`: the home page has its own button for the settings, which then lead to the other two. */
    public setShown(shown: boolean, home: boolean): void {
        const menu = shown && !home;
        toggleClass(this.menu, "is-on", menu);
        this.menu.inert = !menu;
        toggleClass(this.modal, "is-home", home);
        if (!shown || home !== this.home) this.close();
        this.home = home;
    }

    public close(): void {
        this.rebindError = "";
        this.stopRebind();
        if (!this.openId) return;
        this.buttons.get(this.openId)?.setAttribute("aria-expanded", "false");
        this.openId = "";
        toggleClass(this.modal, "is-on", false);
        this.modal.inert = true;
        const active = document.activeElement;
        if (active instanceof HTMLElement && this.modal.contains(active)) active.blur();
    }

    private stopRebind(): void {
        if (!this.listeningRebind) return;
        this.listeningRebind = null;
        this.refreshRebindRows();
    }

    private tryApplyRebind(target: RebindTarget, code: string): boolean {
        const other = findKeybindConflict(target, code, this.prefs);
        if (other) {
            this.rebindError = t("settings.rebindConflict", { key: formatKeyCode(code, code), other: t(other) });
            this.refreshRebindRows();
            return false;
        }
        this.rebindError = "";
        if (target === "ability") this.prefs.abilityKey = code;
        else if (target === "dash") this.prefs.dashKey = code;
        else if (target === "autoTurret") this.prefs.autoTurretKey = code;
        else this.prefs.mapKey = code;
        savePrefs(this.prefs);
        this.applyPrefs();
        this.refreshRebindRows();
        return true;
    }

    private refreshRebindRows(): void {
        const entries: readonly { target: RebindTarget; code: string; def: string; fallback: string }[] = [
            { target: "ability", code: this.prefs.abilityKey, def: DEFAULT_ABILITY_KEY, fallback: "F" },
            { target: "dash", code: this.prefs.dashKey, def: DEFAULT_DASH_KEY, fallback: "Shift" },
            { target: "autoTurret", code: this.prefs.autoTurretKey, def: DEFAULT_AUTO_TURRET_KEY, fallback: "R" },
            { target: "map", code: this.prefs.mapKey, def: DEFAULT_MAP_KEY, fallback: "M" },
        ];
        for (const { target, code, def, fallback } of entries) {
            const row = this.rebindBtns.get(target);
            if (!row) continue;
            const listening = this.listeningRebind === target;
            setText(row.btn, listening ? t("settings.rebindListening") : formatKeyCode(code, fallback));
            row.btn.setAttribute("aria-pressed", String(listening));
            row.reset.hidden = code === def;
        }
        if (this.rebindErrorEl) {
            setText(this.rebindErrorEl, this.rebindError);
            this.rebindErrorEl.hidden = !this.rebindError;
        }
    }

    public toggle(id: PanelId): void {
        if (this.openId === id) return this.close();
        this.close();
        this.openId = id;
        this.buttons.get(id)?.setAttribute("aria-expanded", "true");
        this.modal.dataset.panel = id;
        this.modal.setAttribute("aria-label", this.buttons.get(id)?.getAttribute("aria-label") ?? id);
        this.foot.textContent = "";
        if (id === "settings") this.buildSettings();
        else this.buildControls();
        this.body.scrollTop = 0;
        this.modal.inert = false;
        // Restart the entrance even when switching directly between panels.
        this.modal.classList.add("is-reset");
        void this.modal.offsetWidth;
        this.modal.classList.remove("is-reset");
        toggleClass(this.modal, "is-on", true);
    }

    private refreshLayoutNotice(): void {
        if (!this.layoutNoteEl || !this.layoutNoteTextEl || !this.layoutReloadBtn) return;
        const inMatch = !this.home || Boolean(this.layoutHooks?.isInMatch());
        const dirty = Boolean(this.layoutHooks?.hasUnsavedEdits());
        if (inMatch) {
            const deferred = this.prefs.layout !== activeUiLayout();
            this.layoutNoteEl.hidden = !deferred;
            if (deferred) setText(this.layoutNoteTextEl, t("settings.layoutHintMatch"));
            this.layoutReloadBtn.hidden = true;
            return;
        }
        const changedFromBoot = this.prefs.layout !== BOOT_LAYOUT;
        this.layoutNoteEl.hidden = !changedFromBoot;
        if (!changedFromBoot) {
            this.layoutReloadBtn.hidden = true;
            return;
        }
        if (dirty) {
            setText(this.layoutNoteTextEl, t("settings.layoutHintDirty"));
            this.layoutReloadBtn.hidden = true;
        } else {
            setText(this.layoutNoteTextEl, t("settings.layoutHintHome"));
            this.layoutReloadBtn.hidden = false;
        }
    }

    private buildSettings(): void {
        setText(this.title, t("settings.title"));
        const rows: HTMLElement[] = [accountSettings()];
        const makeCheck = (label: string, get: () => boolean, set: (on: boolean) => void) => {
            const box = withIcon(el("span", "ah-check"), ICONS.check);
            const row = el("button", "ah-row-check", { type: "button", role: "checkbox", "aria-checked": String(get()) },
                [box, el("span", "ol", {}, [label])]);
            noFocus(row);
            row.addEventListener("click", () => {
                set(!get());
                row.setAttribute("aria-checked", String(get()));
            });
            return row;
        };

        // Section 1: Interface layout, scale, motion & chat toggles
        const layoutSeg = el("div", "ah-seg ah-layout-seg", { role: "group", "aria-label": t("settings.layout") });
        for (const layout of LAYOUTS) {
            const label = t(LAYOUT_KEYS[layout]);
            const b = el("button", "ab ab-gray ah-layout-btn", {
                type: "button",
                "aria-pressed": String(this.prefs.layout === layout),
                "aria-label": t("settings.layoutOption", { layout: label }),
                "data-layout-option": layout,
            }, [label]);
            noFocus(b);
            b.addEventListener("click", () => {
                if (this.prefs.layout === layout) return;
                this.prefs.layout = layout;
                savePrefs(this.prefs);
                this.applyPrefs();
                for (const other of layoutSeg.children) other.setAttribute("aria-pressed", String(other === b));
                this.refreshLayoutNotice();
            });
            layoutSeg.append(b);
        }
        const layoutRow = el("div", "ah-seg-row ah-layout-row", {}, [
            el("span", "ol", {}, [t("settings.layout")]),
            layoutSeg,
        ]);
        const layoutNoteText = el("span", "ah-layout-note-text");
        const layoutReloadBtn = el("button", "ab ab-blue ah-layout-reload", { type: "button", hidden: true }, [
            t("settings.layoutReload"),
        ]);
        noFocus(layoutReloadBtn);
        layoutReloadBtn.addEventListener("click", () => {
            if (!this.home || this.layoutHooks?.isInMatch() || this.layoutHooks?.hasUnsavedEdits()) {
                this.refreshLayoutNotice();
                return;
            }
            this.layoutHooks?.beforeReload();
            window.location.reload();
        });
        const layoutNote = el("div", "ah-layout-note ol-thin", { role: "status", hidden: true }, [
            layoutNoteText,
            layoutReloadBtn,
        ]);
        this.layoutNoteEl = layoutNote;
        this.layoutNoteTextEl = layoutNoteText;
        this.layoutReloadBtn = layoutReloadBtn;
        this.refreshLayoutNotice();

        const seg = el("div", "ah-seg", { role: "group", "aria-label": t("settings.uiScale") });
        SCALES.forEach((scale, i) => {
            const sizeLabel = t(SCALE_KEYS[i]);
            const b = el("button", "ab ab-gray", { type: "button", "aria-pressed": String(this.prefs.scale === scale),
                "aria-label": t("settings.uiScaleOption", { size: sizeLabel }) }, [sizeLabel]);
            noFocus(b);
            b.addEventListener("click", () => {
                this.prefs.scale = scale;
                savePrefs(this.prefs);
                this.applyPrefs();
                for (const other of seg.children) other.setAttribute("aria-pressed", String(other === b));
            });
            seg.append(b);
        });

        const ifaceSection = el("section", "ah-settings-section adark ah-interface-section", {}, [
            el("div", "ah-settings-sec-title ol-thin", {}, [t("settings.sectionInterface")]),
            layoutRow,
            layoutNote,
            el("div", "ah-seg-row", {}, [el("span", "ol", {}, [t("settings.uiScale")]), seg]),
            el("div", "ah-check-list", {}, [
                makeCheck(t("settings.animations"), () => this.prefs.motion, on => {
                    this.prefs.motion = on;
                    savePrefs(this.prefs);
                    this.applyPrefs();
                }),
                makeCheck(t("controls.chat"), () => this.prefs.chat, on => {
                    this.prefs.chat = on;
                    savePrefs(this.prefs);
                    this.applyPrefs();
                }),
                makeCheck(t("settings.chatBubbles"), () => this.prefs.chatBubbles, on => {
                    this.prefs.chatBubbles = on;
                    savePrefs(this.prefs);
                    this.applyPrefs();
                }),
            ]),
        ]);
        rows.push(ifaceSection);

        // Section 2: Display toggles (compact 2-col grid on desktop)
        const displayGrid = el("div", "ah-check-grid");
        for (const { convar, labelKey } of TOGGLES) {
            displayGrid.append(makeCheck(t(labelKey), () => this.convars.get(convar) === "true", on => {
                this.convars.set(convar, String(on));
                if (convar !== "no_retina") this.prefs.convars[convar] = String(on);
                savePrefs(this.prefs);
            }));
        }
        rows.push(el("section", "ah-settings-section adark ah-display-section", {}, [
            el("div", "ah-settings-sec-title ol-thin", {}, [t("settings.sectionDisplay")]),
            displayGrid,
        ]));

        // Section 3: Keybind rows (persisted in UiPrefs; ability & auto-turret keys cannot conflict)
        this.rebindBtns.clear();
        const keybindItems: HTMLElement[] = [
            el("div", "ah-settings-sec-title ol-thin", {}, [t("settings.sectionControls")]),
        ];
        const addRebindRow = (
            target: RebindTarget,
            labelKey: MessageKey,
            currentCode: string,
            defaultCode: string,
            fallback: string
        ) => {
            const keyBtn = el(
                "button",
                "ab ab-blue ah-rebind-btn",
                {
                    type: "button",
                    "aria-label": t(labelKey),
                    "aria-pressed": "false",
                    title: t("settings.rebindHint"),
                    "data-rebind": target,
                },
                [formatKeyCode(currentCode, fallback)]
            );
            noFocus(keyBtn);
            keyBtn.addEventListener("click", () => {
                this.rebindError = "";
                this.listeningRebind = this.listeningRebind === target ? null : target;
                this.refreshRebindRows();
            });
            const resetBtn = el(
                "button",
                "ab ab-gray ah-rebind-reset",
                { type: "button", "aria-label": t("settings.rebindReset"), "data-rebind-reset": target },
                [t("settings.rebindReset")]
            );
            resetBtn.hidden = currentCode === defaultCode;
            noFocus(resetBtn);
            resetBtn.addEventListener("click", () => {
                this.listeningRebind = null;
                this.tryApplyRebind(target, defaultCode);
            });
            this.rebindBtns.set(target, { btn: keyBtn, reset: resetBtn });
            keybindItems.push(
                el("div", "ah-seg-row ah-rebind-row", {}, [
                    el("span", "ol", {}, [t(labelKey)]),
                    el("span", "ah-rebind-controls", {}, [keyBtn, resetBtn]),
                ])
            );
        };
        addRebindRow("ability", "settings.abilityKey", this.prefs.abilityKey, DEFAULT_ABILITY_KEY, "F");
        addRebindRow("dash", "settings.dashKey", this.prefs.dashKey, DEFAULT_DASH_KEY, "Shift");
        addRebindRow("autoTurret", "settings.autoTurretKey", this.prefs.autoTurretKey, DEFAULT_AUTO_TURRET_KEY, "R");
        addRebindRow("map", "settings.mapKey", this.prefs.mapKey, DEFAULT_MAP_KEY, "M");

        const rebindErr = el("div", "ah-rebind-error ol-thin", { role: "alert", "data-rebind-error": "" });
        rebindErr.hidden = !this.rebindError;
        setText(rebindErr, this.rebindError);
        this.rebindErrorEl = rebindErr;
        keybindItems.push(rebindErr);
        rows.push(el("section", "ah-settings-section adark ah-keybinds-section", {}, keybindItems));

        const blockedItems: HTMLElement[] = [
            el("div", "ah-settings-sec-title ol-thin", {}, [t("chat.blocked")]),
        ];
        if (!blockedNames.size) {
            blockedItems.push(el("div", "ah-block-empty ol-thin", {}, [t("chat.noneBlocked")]));
        } else {
            const list = el("div", "ah-block-list");
            for (const name of blockedNames) {
                const display = name || t("hud.unnamed");
                const unblockLabel = t("chat.unblock", { name: display });
                const button = el(
                    "button",
                    "ab ab-gray ah-block-unblock",
                    { type: "button", "aria-label": unblockLabel },
                    [unblockLabel]
                );
                noFocus(button);
                button.addEventListener("click", () => {
                    setBlocked(name, false);
                    this.buildSettings();
                });
                list.append(
                    el("div", "ah-block-row", {}, [
                        el("span", "ah-block-name ol-thin", { dir: "auto" }, [display]),
                        button,
                    ])
                );
            }
            blockedItems.push(list);
        }
        rows.push(el("section", "ah-settings-section adark ah-blocked-section", {}, blockedItems));

        if (this.home) rows.push(this.homeLinks());
        this.body.replaceChildren(...rows);
        this.foot.textContent = t("settings.savedFoot");
    }

    /** What the menu button's neighbours open on the other screens. */
    private homeLinks(): HTMLElement {
        const controls = el("button", "ab ab-blue ai-keys", { type: "button" }, [t("menu.controls")]);
        noFocus(controls);
        controls.addEventListener("click", () => this.toggle("controls"));
        const links: HTMLElement[] = [controls];
        if (this.sourceLink instanceof HTMLAnchorElement) {
            const { href } = this.sourceLink;
            links.push(el("a", "ab ab-gray ah-source", { href, target: "_blank", rel: "noopener" }, [t("menu.sourceCode")]));
        }
        return el("div", "ah-links", {}, links);
    }

    private buildControls(): void {
        setText(this.title, t("controls.title"));
        const grid = el("div", "ah-keys");
        for (const item of CONTROLS) {
            if (typeof item === "string") {
                grid.append(el("h3", "ol", {}, [t(item)]));
                continue;
            }
            const [keys, labelKey] = item;
            grid.append(
                el("span", "ah-k", {}, keys.map(spec => {
                    const text = typeof spec === "string"
                        ? spec
                        : "dynamic" in spec
                          ? spec.dynamic === "abilityKey"
                              ? formatKeyCode(this.prefs.abilityKey, "F")
                              : spec.dynamic === "dashKey"
                                ? formatKeyCode(this.prefs.dashKey, "Shift")
                                : spec.dynamic === "autoTurretKey"
                                  ? formatKeyCode(this.prefs.autoTurretKey, "R")
                                  : formatKeyCode(this.prefs.mapKey, "M")
                          : t(spec.key);
                    return text === "+" || text === "…" ? el("span", "ol", {}, [text]) : el("kbd", "", {}, [text]);
                })),
                el("span", "ol", {}, [t(labelKey)])
            );
        }
        this.body.replaceChildren(grid);
        this.foot.textContent = t("controls.touchFoot");
    }
}
