import { requestSandboxPack } from "../../hud/sandboxPack";
import { SUPPORTED_LOCALES, getLocale, setLocale, t, type MessageKey } from "../../i18n";
import { closeButton, el, noFocus, setText, toggleClass, withIcon } from "./dom";
import { ICONS } from "./icons";
import { blockedNames, setBlocked } from "./chatBlocks";
import {
    type Convars,
    DEFAULT_ABILITY_KEY,
    DEFAULT_AUTO_TURRET_KEY,
    DEFAULT_DASH_KEY,
    DEFAULT_MAP_KEY,
    PHRASES_KEY,
    type RebindTarget,
    SCALES,
    TOGGLES,
    ZONE_KEYS,
    type UiPrefs,
    findKeybindConflict,
    formatKeyCode,
    savePrefs,
} from "./settings";

type PanelId = "settings" | "controls";
type KeySpec = string | { readonly key: MessageKey } | { readonly dynamic: "abilityKey" | "dashKey" | "autoTurretKey" | "mapKey" };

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
    [["Alt"], "controls.mapDifficulty"],
];

const SCALE_KEYS: readonly MessageKey[] = ["settings.scaleSmall", "settings.scaleMedium", "settings.scaleLarge"];

/** Bottom-left menu buttons and the panels that open beside them. */
export class ArenaPanels {
    public readonly menu: HTMLElement;
    public readonly modal: HTMLElement;
    private readonly title: HTMLHeadingElement;
    private readonly closeBtn: HTMLButtonElement;
    private readonly tabsBar: HTMLElement;
    private readonly settingsTabBtn: HTMLButtonElement;
    private readonly controlsTabBtn: HTMLButtonElement;
    private readonly body: HTMLElement;
    private readonly foot: HTMLElement;
    private readonly sourceLink: HTMLElement | null;
    private readonly buttons = new Map<PanelId, HTMLButtonElement>();
    private openId: PanelId | "" = "";
    private topLeft = false;
    private home = false;
    private listeningRebind: RebindTarget | null = null;
    private rebindError = "";
    private readonly rebindBtns = new Map<RebindTarget, { btn: HTMLButtonElement; reset: HTMLButtonElement }>();
    private rebindErrorEl: HTMLElement | null = null;
    private blockedListWrap: HTMLElement | null = null;

    public constructor(
        private readonly convars: Convars,
        private readonly prefs: UiPrefs,
        private readonly applyPrefs: () => void,
        sourceLink: HTMLElement | null,
        private readonly onBeforeOpen?: () => void,
        private readonly onStateChange?: () => void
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
        const makeModalTab = (id: PanelId, label: string, extraCls = "") => {
            const tab = el("button", `ah-modal-tab ol-thin${extraCls ? ` ${extraCls}` : ""}`, {
                type: "button",
                role: "tab",
                "aria-selected": "false",
                "data-modal-tab": id,
            }, [label]);
            noFocus(tab);
            tab.addEventListener("click", () => this.switchTab(id));
            return tab;
        };
        this.settingsTabBtn = makeModalTab("settings", t("menu.settings"));
        this.controlsTabBtn = makeModalTab("controls", t("menu.controls"), "ai-keys");
        this.tabsBar = el("div", "ah-modal-tabs", { role: "tablist" }, [this.settingsTabBtn, this.controlsTabBtn]);
        this.body = el("div", "ah-modal-body ct-scroll");
        this.foot = el("div", "ah-modal-foot ol-thin");
        this.modal = el("section", "ap ct-window ct-win-s ah-layer ah-modal", { id: "arena-panel", role: "dialog", "aria-label": t("menu.panel") },
            [el("div", "ah-modal-head", {}, [this.title, this.closeBtn]), this.tabsBar, this.body, this.foot]);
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

    public get isListeningRebind(): boolean { return this.listeningRebind !== null; }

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
        setText(this.settingsTabBtn, t("menu.settings"));
        setText(this.controlsTabBtn, t("menu.controls"));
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

    /**
     * `topLeft`: anchored under the top-left icon strip (home & live match), sliding in/out from the left edge.
     * `showMenu`: the bottom-left settings/controls/source buttons, shown only on the death screen.
     */
    public setShown(shown: boolean, topLeft: boolean, showMenu = false, isHome = topLeft): void {
        const menu = shown && showMenu;
        toggleClass(this.menu, "is-on", menu);
        this.menu.inert = !menu;
        toggleClass(this.modal, "is-home", topLeft);
        if (!shown || topLeft !== this.topLeft || isHome !== this.home) this.close();
        this.topLeft = topLeft;
        this.home = isHome;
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
        this.onStateChange?.();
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
            toggleClass(row.reset, "is-default", code === def);
        }
        if (this.rebindErrorEl) {
            setText(this.rebindErrorEl, this.rebindError || "\u00a0");
            toggleClass(this.rebindErrorEl, "is-empty", !this.rebindError);
        }
    }

    private syncTabs(): void {
        const isSettings = this.openId === "settings";
        const isControls = this.openId === "controls";
        toggleClass(this.settingsTabBtn, "is-active", isSettings);
        toggleClass(this.controlsTabBtn, "is-active", isControls);
        this.settingsTabBtn.setAttribute("aria-selected", String(isSettings));
        this.controlsTabBtn.setAttribute("aria-selected", String(isControls));
        this.buttons.get("settings")?.setAttribute("aria-expanded", String(isSettings));
        this.buttons.get("controls")?.setAttribute("aria-expanded", String(isControls));
    }

    private switchTab(id: PanelId): void {
        if (this.openId === id) return;
        this.rebindError = "";
        this.stopRebind();
        this.openId = id;
        this.modal.dataset.panel = id;
        this.modal.setAttribute("aria-label", t(id === "settings" ? "menu.settings" : "menu.controls"));
        this.syncTabs();
        if (id === "settings") this.buildSettings();
        else this.buildControls();
        this.body.scrollTop = 0;
    }

    public toggle(id: PanelId): void {
        if (this.openId === id) return this.close();
        if (this.openId !== "") {
            this.switchTab(id);
            return;
        }
        this.onBeforeOpen?.();
        this.openId = id;
        this.modal.dataset.panel = id;
        this.modal.setAttribute("aria-label", t(id === "settings" ? "menu.settings" : "menu.controls"));
        this.syncTabs();
        if (id === "settings") this.buildSettings();
        else this.buildControls();
        this.body.scrollTop = 0;
        this.modal.inert = false;
        toggleClass(this.modal, "is-on", true);
        this.onStateChange?.();
    }

    private buildSettings(): void {
        setText(this.title, t("settings.title"));
        const rows: HTMLElement[] = [];
        const makeCheck = (label: string, get: () => boolean, set: (on: boolean) => void, title?: string) => {
            const box = withIcon(el("span", "ah-check"), ICONS.check);
            const row = el("button", "ah-row-check", { type: "button", role: "checkbox", "aria-checked": String(get()), ...(title ? { title } : {}) },
                [box, el("span", "ol", {}, [label])]);
            noFocus(row);
            row.addEventListener("click", () => {
                set(!get());
                row.setAttribute("aria-checked", String(get()));
            });
            return row;
        };

        // Section 1: Language, interface scale, motion & chat toggles
        const langSeg = el("div", "ah-seg", { role: "group", "aria-label": t("lang.label") });
        const curLocale = getLocale();
        for (const { code, nativeLabel } of SUPPORTED_LOCALES) {
            const b = el(
                "button",
                "ab ab-gray",
                { type: "button", lang: code, "data-lang": code, "aria-pressed": String(curLocale === code) },
                [nativeLabel]
            );
            noFocus(b);
            if (code === "zh-CN") {
                b.addEventListener("pointerenter", () => requestSandboxPack());
                b.addEventListener("focus", () => requestSandboxPack());
            }
            b.addEventListener("click", () => {
                setLocale(code, true);
            });
            langSeg.append(b);
        }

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
            el("div", "ah-seg-row", {}, [el("span", "ol", {}, [t("lang.label")]), langSeg]),
            el("div", "ah-seg-row", {}, [el("span", "ol", {}, [t("settings.uiScale")]), seg]),
            el("div", "ah-check-list", {}, [
                makeCheck(t("settings.animations"), () => this.prefs.motion, on => {
                    this.prefs.motion = on;
                    savePrefs(this.prefs);
                    this.applyPrefs();
                }),
                makeCheck(t("settings.reduceEffects"), () => this.prefs.reduceEffects, on => {
                    this.prefs.reduceEffects = on;
                    savePrefs(this.prefs);
                    this.applyPrefs();
                }, t("settings.reduceEffectsHint")),
                makeCheck(t("settings.hideAllyShots"), () => this.prefs.hideAllyShots, on => {
                    this.prefs.hideAllyShots = on;
                    savePrefs(this.prefs);
                    this.applyPrefs();
                }, t("settings.hideAllyShotsHint")),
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
            toggleClass(resetBtn, "is-default", currentCode === defaultCode);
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

        const rebindErr = el("div", `ah-rebind-error ol-thin${this.rebindError ? "" : " is-empty"}`, { role: "alert", "data-rebind-error": "" }, [
            this.rebindError || "\u00a0",
        ]);
        this.rebindErrorEl = rebindErr;
        keybindItems.push(rebindErr);
        rows.push(el("section", "ah-settings-section adark ah-keybinds-section", {}, keybindItems));

        this.blockedListWrap = el("div", "ah-block-wrap");
        this.renderBlockedList();
        rows.push(el("section", "ah-settings-section adark ah-blocked-section", {}, [
            el("div", "ah-settings-sec-title ol-thin", {}, [t("chat.blocked")]),
            this.blockedListWrap,
        ]));

        if (this.home) {
            const links = this.homeLinks();
            if (links) rows.push(links);
        }
        this.body.replaceChildren(...rows);
        this.foot.textContent = t("settings.savedFoot");
    }

    /** Incrementally updates only the blocked-players list without rebuilding Settings or losing scroll/focus. */
    private renderBlockedList(): void {
        if (!this.blockedListWrap) return;
        if (!blockedNames.size) {
            this.blockedListWrap.replaceChildren(el("div", "ah-block-empty ol-thin", {}, [t("chat.noneBlocked")]));
            return;
        }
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
                this.renderBlockedList();
            });
            list.append(
                el("div", "ah-block-row", {}, [
                    el("span", "ah-block-name ol-thin", { dir: "auto" }, [display]),
                    button,
                ])
            );
        }
        this.blockedListWrap.replaceChildren(list);
    }

    /** Source code link on home (Controls lives in the top tab bar). */
    private homeLinks(): HTMLElement | null {
        if (!(this.sourceLink instanceof HTMLAnchorElement)) return null;
        const { href } = this.sourceLink;
        return el("div", "ah-links", {}, [
            el("a", "ab ab-gray ah-source", { href, target: "_blank", rel: "noopener" }, [t("menu.sourceCode")]),
        ]);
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
