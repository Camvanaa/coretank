import {
    CORE_BY_ID,
    SANDBOX_DUMMY_DEFENSE_MAX,
    SANDBOX_DUMMY_DEFENSE_MIN,
    SANDBOX_DUMMY_HP_MUL_MAX,
    SANDBOX_DUMMY_HP_MUL_MIN,
    type CompactLoadout,
    type DummyMoveMode,
} from "../../../shared/src";
import type { LoadoutStore } from "../hangar/store";
import { FEELS } from "../../../shared/src/feel";
import { localizeText, t } from "../i18n";
import type { DiepNetClient } from "../net/client";
import type { WorldState } from "../protocol/state";
import { el, noFocus, setText, toggleClass } from "../ui/arena/dom";

export async function copyTextWithFallback(text: string): Promise<boolean> {
    if (!text) return false;
    if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            // Fall through to execCommand fallback
        }
    }
    if (typeof document !== "undefined") {
        try {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.append(ta);
            ta.select();
            const ok = document.execCommand("copy");
            ta.remove();
            return ok;
        } catch {
            return false;
        }
    }
    return false;
}

/**
 * Collapsible left-side Sandbox Toolbar (docs/plan/05-modes.md & 06-ui.md).
 * Shown ONLY while alive inside a Sandbox room; positioned cleanly above the bottom-left
 * ability button & status effects bar and below the top-left console button.
 */
export class SandboxToolbar {
    public readonly root: HTMLElement;

    private readonly headerTitle: HTMLElement;
    private readonly collapseBtn: HTMLButtonElement;
    private readonly bodyEl: HTMLElement;
    private readonly roomCodeLbl: HTMLElement;
    private readonly roomCodeEl: HTMLElement;
    private readonly copyInviteBtn: HTMLButtonElement;
    private readonly godBtn: HTMLButtonElement;
    private readonly feelLabel = el("span", "ah-sb-field-lbl ol-thin", {}, [t("sandbox.feel")]);
    private readonly feelButtons = FEELS.map(feel => {
        const button = el("button", "ab ab-gray ah-sb-collapse ah-sb-toggle",
            { type: "button", "data-sb-cmd": "ct_feel", "data-sb-feel": feel, "aria-pressed": "false" },
            [feel === "florrPredicted" ? this.predictionLabel() : feel]);
        noFocus(button);
        button.addEventListener("click", () => this.net.sendCommand("ct_feel", [feel]));
        return button;
    });

    private predictionLabel(): HTMLElement {
        // The existing button style keeps text on one line. Keep the three controls side by side.
        const label = t("sandbox.predicted"), split = label.lastIndexOf(" ") + 1;
        return el("span", "", {}, [label.slice(0, split), el("br"), label.slice(split)]);
    }
    private readonly nocdBtn: HTMLButtonElement;
    private readonly clearBtn: HTMLButtonElement;
    private readonly meterBtn: HTMLButtonElement;
    private readonly spawnShapesBtn: HTMLButtonElement;
    private readonly clearShapesBtn: HTMLButtonElement;
    private readonly dummyTitleEl: HTMLElement;
    private readonly dummyHpLbl: HTMLElement;
    private readonly dummyDpLbl: HTMLElement;
    private readonly dummyMoveLbl: HTMLElement;
    private readonly dummyEffectsLbl: HTMLElement;
    private readonly dummyHpInput: HTMLInputElement;
    private readonly dummyDpInput: HTMLInputElement;
    private readonly dummyMoveSelect: HTMLSelectElement;
    private readonly dummyOptStatic: HTMLOptionElement;
    private readonly dummyOptStrafe: HTMLOptionElement;
    private readonly dummyOptOrbit: HTMLOptionElement;
    private readonly dummyFxBtn: HTMLButtonElement;
    private readonly spawnDummyBtn: HTMLButtonElement;
    private readonly clearDummiesBtn: HTMLButtonElement;
    private readonly swapTitleEl: HTMLElement;
    private readonly loadoutListEl: HTMLElement;
    private readonly hangarBtn: HTMLButtonElement;

    private dummyAllowEffects = true;
    private meterActive = false;

    private visible = false;
    private collapsed = false;
    private lastRoomCode = "";
    private lastStateRev = -1;
    private lastLoadoutSig = "";
    private copyResetTimer: ReturnType<typeof setTimeout> | null = null;

    public constructor(
        private readonly net: DiepNetClient,
        private readonly loadouts: LoadoutStore,
        private readonly onOpenHangar: () => void,
        private readonly onHotSwap: (loadout: CompactLoadout) => void
    ) {
        this.collapseBtn = el(
            "button",
            "ab ab-gray ah-sb-collapse",
            { type: "button", "data-sb-action": "toggle-collapse", "aria-expanded": "true" },
            [t("sandbox.collapse")]
        );
        noFocus(this.collapseBtn);
        this.collapseBtn.addEventListener("click", () => this.setCollapsed(!this.collapsed));

        this.headerTitle = el("span", "ah-sb-title ol-thin", {}, [t("sandbox.expand")]);
        const head = el("div", "ah-sb-head", {}, [this.headerTitle, this.collapseBtn]);

        this.roomCodeLbl = el("span", "ah-sb-room-lbl ol-thin", {}, [t("sandbox.roomCodeLabel")]);
        this.roomCodeEl = el("span", "ah-sb-code ol-thin", { "data-sb-room-code": "" }, [""]);
        this.copyInviteBtn = el(
            "button",
            "ab ab-blue ah-sb-btn ah-sb-copy",
            { type: "button", "data-sb-action": "copy-invite" },
            [t("sandbox.copyInvite")]
        );
        noFocus(this.copyInviteBtn);
        this.copyInviteBtn.addEventListener("click", () => void this.handleCopyInvite());

        const roomBox = el("div", "ah-sb-room", {}, [
            el("div", "ah-sb-room-row", {}, [
                this.roomCodeLbl,
                this.roomCodeEl,
            ]),
            this.copyInviteBtn,
        ]);

        this.godBtn = el(
            "button",
            "ab ab-gray ah-sb-btn ah-sb-toggle",
            { type: "button", "data-sb-cmd": "ct_god", "aria-pressed": "false" },
            [t("sandbox.god")]
        );
        noFocus(this.godBtn);
        this.godBtn.addEventListener("click", () => this.net.sendCommand("ct_god"));

        this.nocdBtn = el(
            "button",
            "ab ab-gray ah-sb-btn ah-sb-toggle",
            { type: "button", "data-sb-cmd": "ct_nocd", "aria-pressed": "false" },
            [t("sandbox.nocd")]
        );
        noFocus(this.nocdBtn);
        this.nocdBtn.addEventListener("click", () => this.net.sendCommand("ct_nocd"));

        this.clearBtn = el(
            "button",
            "ab ab-gray ah-sb-btn",
            { type: "button", "data-sb-cmd": "ct_clear" },
            [t("sandbox.clearEffects")]
        );
        noFocus(this.clearBtn);
        this.clearBtn.addEventListener("click", () => this.net.sendCommand("ct_clear"));

        this.meterBtn = el(
            "button",
            "ab ab-gray ah-sb-btn ah-sb-toggle",
            { type: "button", "data-sb-cmd": "ct_meter", "aria-pressed": "false" },
            [t("sandbox.meterToggle")]
        );
        noFocus(this.meterBtn);
        this.meterBtn.addEventListener("click", () => {
            this.net.sendCommand("ct_meter", [this.meterActive ? "off" : "on"]);
        });

        this.spawnShapesBtn = el(
            "button",
            "ab ab-gray ah-sb-btn",
            { type: "button", "data-sb-cmd": "ct_shapes" },
            [t("sandbox.spawnShapes")]
        );
        noFocus(this.spawnShapesBtn);
        this.spawnShapesBtn.addEventListener("click", () => this.net.sendCommand("ct_shapes", ["10"]));

        this.clearShapesBtn = el(
            "button",
            "ab ab-red ah-sb-btn",
            { type: "button", "data-sb-cmd": "ct_shapes_clear" },
            [t("sandbox.clearShapes")]
        );
        noFocus(this.clearShapesBtn);
        this.clearShapesBtn.addEventListener("click", () => this.net.sendCommand("ct_shapes", ["clear"]));

        const toggleRow = el("div", "ah-sb-row", {}, [this.godBtn, this.nocdBtn]);
        const utilRow = el("div", "ah-sb-row", {}, [this.clearBtn, this.meterBtn]);
        const shapeRow = el("div", "ah-sb-row", {}, [this.spawnShapesBtn, this.clearShapesBtn]);
        const cmdGroup = el("div", "ah-sb-cmds", {}, [
            el("div", "ah-sb-room-row", {}, [this.feelLabel, ...this.feelButtons]),
            toggleRow,
            utilRow,
            shapeRow,
        ]);

        // Target Dummy configuration & actions (docs/plan/05-modes.md "木桩")
        this.dummyHpInput = el("input", "ah-sb-input", {
            type: "number",
            min: String(SANDBOX_DUMMY_HP_MUL_MIN),
            max: String(SANDBOX_DUMMY_HP_MUL_MAX),
            step: "0.1",
            value: "1",
            "data-sb-dummy-hp": "",
            "aria-label": t("sandbox.dummyHpMul"),
        });
        this.dummyDpInput = el("input", "ah-sb-input", {
            type: "number",
            min: String(SANDBOX_DUMMY_DEFENSE_MIN),
            max: String(SANDBOX_DUMMY_DEFENSE_MAX),
            step: "10",
            value: "0",
            "data-sb-dummy-dp": "",
            "aria-label": t("sandbox.dummyDefense"),
        });
        this.dummyOptStatic = el("option", "", { value: "static" }, [t("sandbox.dummyMoveStatic")]);
        this.dummyOptStrafe = el("option", "", { value: "strafe" }, [t("sandbox.dummyMoveStrafe")]);
        this.dummyOptOrbit = el("option", "", { value: "orbit" }, [t("sandbox.dummyMoveOrbit")]);
        this.dummyMoveSelect = el(
            "select",
            "ah-sb-select",
            { "data-sb-dummy-move": "", "aria-label": t("sandbox.dummyMove") },
            [this.dummyOptStatic, this.dummyOptStrafe, this.dummyOptOrbit]
        );
        this.dummyFxBtn = el(
            "button",
            "ab ab-gray ah-sb-btn ah-sb-toggle is-active",
            { type: "button", "data-sb-dummy-fx": "fx", "aria-pressed": "true" },
            [t("sandbox.dummyFxOn")]
        );
        noFocus(this.dummyFxBtn);
        this.dummyFxBtn.addEventListener("click", () => {
            this.dummyAllowEffects = !this.dummyAllowEffects;
            this.dummyFxBtn.dataset.sbDummyFx = this.dummyAllowEffects ? "fx" : "nofx";
            this.dummyFxBtn.setAttribute("aria-pressed", String(this.dummyAllowEffects));
            toggleClass(this.dummyFxBtn, "is-active", this.dummyAllowEffects);
            setText(this.dummyFxBtn, this.dummyAllowEffects ? t("sandbox.dummyFxOn") : t("sandbox.dummyFxOff"));
        });

        for (const field of [this.dummyHpInput, this.dummyDpInput, this.dummyMoveSelect]) {
            field.addEventListener("keydown", (rawEv) => {
                const ev = rawEv as KeyboardEvent;
                ev.stopPropagation();
                if (ev.code === "Enter") {
                    ev.preventDefault();
                    field.blur();
                    this.spawnDummyFromControls();
                } else if (ev.code === "Escape") {
                    field.blur();
                }
            });
            field.addEventListener("keyup", (ev) => ev.stopPropagation());
        }
        this.dummyMoveSelect.addEventListener("change", () => this.dummyMoveSelect.blur());

        this.spawnDummyBtn = el(
            "button",
            "ab ab-green ah-sb-btn",
            { type: "button", "data-sb-cmd": "ct_dummy" },
            [t("sandbox.spawnDummy")]
        );
        noFocus(this.spawnDummyBtn);
        this.spawnDummyBtn.addEventListener("click", () => this.spawnDummyFromControls());

        this.clearDummiesBtn = el(
            "button",
            "ab ab-red ah-sb-btn",
            { type: "button", "data-sb-cmd": "ct_dummy_clear" },
            [t("sandbox.clearDummies")]
        );
        noFocus(this.clearDummiesBtn);
        this.clearDummiesBtn.addEventListener("click", () => this.net.sendCommand("ct_dummy", ["clear"]));

        this.dummyTitleEl = el("div", "ah-sb-swap-title ol-thin", {}, [t("sandbox.dummyTitle")]);
        this.dummyHpLbl = el("span", "ah-sb-field-lbl ol-thin", {}, [t("sandbox.dummyHpMul")]);
        this.dummyDpLbl = el("span", "ah-sb-field-lbl ol-thin", {}, [t("sandbox.dummyDefense")]);
        this.dummyMoveLbl = el("span", "ah-sb-field-lbl ol-thin", {}, [t("sandbox.dummyMove")]);
        this.dummyEffectsLbl = el("span", "ah-sb-field-lbl ol-thin", {}, [t("sandbox.dummyEffects")]);
        const dummySection = el("div", "ah-sb-dummy", {}, [
            this.dummyTitleEl,
            el("div", "ah-sb-dummy-grid", {}, [
                el("label", "ah-sb-field", {}, [this.dummyHpLbl, this.dummyHpInput]),
                el("label", "ah-sb-field", {}, [this.dummyDpLbl, this.dummyDpInput]),
                el("label", "ah-sb-field", {}, [this.dummyMoveLbl, this.dummyMoveSelect]),
                el("div", "ah-sb-field", {}, [this.dummyEffectsLbl, this.dummyFxBtn]),
            ]),
            el("div", "ah-sb-row", {}, [this.spawnDummyBtn, this.clearDummiesBtn]),
        ]);

        this.loadoutListEl = el("div", "ah-sb-loadouts", { role: "listbox", "aria-label": t("sandbox.switchLoadout") });
        this.hangarBtn = el(
            "button",
            "ab ab-blue ah-sb-btn",
            { type: "button", "data-sb-action": "open-hangar" },
            [t("sandbox.openHangar")]
        );
        noFocus(this.hangarBtn);
        this.hangarBtn.addEventListener("click", () => this.onOpenHangar());

        this.swapTitleEl = el("div", "ah-sb-swap-title ol-thin", {}, [t("sandbox.switchLoadout")]);
        const swapSection = el("div", "ah-sb-swap", {}, [
            this.swapTitleEl,
            this.loadoutListEl,
            this.hangarBtn,
        ]);

        this.bodyEl = el("div", "ah-sb-body", {}, [roomBox, cmdGroup, dummySection, swapSection]);
        this.root = el(
            "aside",
            "ah-layer adark ah-sb-toolbar",
            {
                id: "sandbox-toolbar",
                "aria-label": t("sandbox.toolbarAria"),
                "data-collapsed": "false",
            },
            [head, this.bodyEl]
        );
        this.root.inert = true;

        // Prevent toolbar clicks from leaking onto the gameplay canvas and firing weapons
        for (const evName of ["pointerdown", "mousedown", "touchstart"] as const) {
            this.root.addEventListener(evName, (ev) => ev.stopPropagation());
        }

        this.loadouts.subscribe(() => {
            if (this.visible) this.renderLoadouts();
        });
    }

    private spawnDummyFromControls(): void {
        // The keys drive the tank again
        for (const field of [this.dummyHpInput, this.dummyDpInput, this.dummyMoveSelect]) field.blur();
        const rawHp = Number(this.dummyHpInput.value);
        const hpMul = Number.isFinite(rawHp)
            ? Math.max(SANDBOX_DUMMY_HP_MUL_MIN, Math.min(SANDBOX_DUMMY_HP_MUL_MAX, rawHp))
            : 1;
        this.dummyHpInput.value = String(Number(hpMul.toFixed(2)));

        const rawDp = Number(this.dummyDpInput.value);
        const dp = Number.isFinite(rawDp)
            ? Math.round(Math.max(SANDBOX_DUMMY_DEFENSE_MIN, Math.min(SANDBOX_DUMMY_DEFENSE_MAX, rawDp)))
            : 0;
        this.dummyDpInput.value = String(dp);

        const rawMove = this.dummyMoveSelect.value;
        const move: DummyMoveMode = rawMove === "strafe" || rawMove === "orbit" ? rawMove : "static";
        const fx = this.dummyAllowEffects ? "fx" : "nofx";
        this.net.sendCommand("ct_dummy", [String(hpMul), String(dp), move, fx]);
    }

    public applyLocale(): void {
        setText(this.headerTitle, t("sandbox.expand"));
        setText(this.collapseBtn, this.collapsed ? "▾" : t("sandbox.collapse"));
        setText(this.roomCodeLbl, t("sandbox.roomCodeLabel"));
        setText(this.copyInviteBtn, this.copyResetTimer !== null ? t("sandbox.copiedInvite") : t("sandbox.copyInvite"));
        setText(this.godBtn, t("sandbox.god"));
        setText(this.feelLabel, t("sandbox.feel"));
        this.feelButtons[FEELS.indexOf("florrPredicted")].replaceChildren(this.predictionLabel());
        setText(this.nocdBtn, t("sandbox.nocd"));
        setText(this.clearBtn, t("sandbox.clearEffects"));
        setText(this.meterBtn, t("sandbox.meterToggle"));
        setText(this.spawnShapesBtn, t("sandbox.spawnShapes"));
        setText(this.clearShapesBtn, t("sandbox.clearShapes"));
        setText(this.dummyTitleEl, t("sandbox.dummyTitle"));
        setText(this.dummyHpLbl, t("sandbox.dummyHpMul"));
        setText(this.dummyDpLbl, t("sandbox.dummyDefense"));
        setText(this.dummyMoveLbl, t("sandbox.dummyMove"));
        setText(this.dummyEffectsLbl, t("sandbox.dummyEffects"));
        this.dummyHpInput.setAttribute("aria-label", t("sandbox.dummyHpMul"));
        this.dummyDpInput.setAttribute("aria-label", t("sandbox.dummyDefense"));
        this.dummyMoveSelect.setAttribute("aria-label", t("sandbox.dummyMove"));
        setText(this.dummyOptStatic, t("sandbox.dummyMoveStatic"));
        setText(this.dummyOptStrafe, t("sandbox.dummyMoveStrafe"));
        setText(this.dummyOptOrbit, t("sandbox.dummyMoveOrbit"));
        setText(this.dummyFxBtn, this.dummyAllowEffects ? t("sandbox.dummyFxOn") : t("sandbox.dummyFxOff"));
        setText(this.spawnDummyBtn, t("sandbox.spawnDummy"));
        setText(this.clearDummiesBtn, t("sandbox.clearDummies"));
        setText(this.swapTitleEl, t("sandbox.switchLoadout"));
        this.loadoutListEl.setAttribute("aria-label", t("sandbox.switchLoadout"));
        setText(this.hangarBtn, t("sandbox.openHangar"));
        this.root.setAttribute("aria-label", t("sandbox.toolbarAria"));
        this.lastLoadoutSig = "";
        if (this.visible) this.renderLoadouts();
    }

    public setCollapsed(collapsed: boolean): void {
        if (this.collapsed === collapsed) return;
        this.collapsed = collapsed;
        toggleClass(this.root, "is-collapsed", collapsed);
        this.root.dataset.collapsed = collapsed ? "true" : "false";
        this.bodyEl.hidden = collapsed;
        this.collapseBtn.setAttribute("aria-expanded", String(!collapsed));
        setText(this.collapseBtn, collapsed ? "▾" : t("sandbox.collapse"));
    }

    private async handleCopyInvite(): Promise<void> {
        const url = this.net.buildSandboxInviteUrl();
        if (!url) return;
        await copyTextWithFallback(url);
        setText(this.copyInviteBtn, t("sandbox.copiedInvite"));
        if (this.copyResetTimer !== null) clearTimeout(this.copyResetTimer);
        this.copyResetTimer = globalThis.setTimeout(() => {
            this.copyResetTimer = null;
            setText(this.copyInviteBtn, t("sandbox.copyInvite"));
        }, 1800);
    }

    private renderLoadouts(): void {
        const records = this.loadouts.getRecords();
        const selectedId = this.loadouts.getSelectedId();
        const sig = `${selectedId}|${records.map((r) => `${r.loadout.id}:${r.loadout.name}:${r.loadout.core}:${r.needsAdjustment ? 1 : 0}`).join(",")}`;
        if (sig === this.lastLoadoutSig) return;
        this.lastLoadoutSig = sig;

        const buttons: HTMLElement[] = [];
        for (const rec of records) {
            if (rec.needsAdjustment) continue;
            const isActive = rec.loadout.id === selectedId;
            const core = CORE_BY_ID[rec.loadout.core];
            const coreName = core ? localizeText(core.name) : rec.loadout.core;
            const btn = el(
                "button",
                `ah-sb-lo${isActive ? " is-active" : ""}`,
                {
                    type: "button",
                    role: "option",
                    "aria-selected": String(isActive),
                    "data-sb-loadout-id": rec.loadout.id,
                    "data-sb-core": rec.loadout.core,
                    title: `${rec.loadout.name} (${coreName})`,
                },
                [
                    el("span", "ah-sb-lo-name ol-thin", {}, [rec.loadout.name]),
                    el("span", "ah-sb-lo-core ol-thin", {}, [coreName]),
                ]
            );
            noFocus(btn);
            btn.addEventListener("click", () => {
                void this.loadouts.selectById(rec.loadout.id).then((res) => {
                    if (res.ok) {
                        this.onHotSwap(res.loadout);
                    }
                });
            });
            buttons.push(btn);
        }
        this.loadoutListEl.replaceChildren(...buttons);
    }

    public update(state: WorldState, alive: boolean): void {
        const show = alive && state.serverGamemode === "sandbox";
        if (show !== this.visible) {
            this.visible = show;
            toggleClass(this.root, "is-on", show);
            this.root.inert = !show;
            if (show) {
                this.lastLoadoutSig = "";
                this.renderLoadouts();
            }
        }
        if (!show) return;

        const code = this.net.getSandboxRoomCode();
        if (code !== this.lastRoomCode) {
            this.lastRoomCode = code;
            this.roomCodeEl.dataset.sbRoomCode = code;
            setText(this.roomCodeEl, code || "------");
            this.copyInviteBtn.disabled = !code;
        }

        if (state.sandboxStateRevision !== this.lastStateRev) {
            this.lastStateRev = state.sandboxStateRevision;
            const { god, nocd, meter } = state.sandboxState;
            for (const button of this.feelButtons) {
                const active = button.dataset.sbFeel === state.sandboxState.feel;
                button.setAttribute("aria-pressed", String(active));
                toggleClass(button, "is-active", active);
            }
            this.meterActive = meter;
            this.godBtn.setAttribute("aria-pressed", String(god));
            toggleClass(this.godBtn, "is-active", god);
            this.nocdBtn.setAttribute("aria-pressed", String(nocd));
            toggleClass(this.nocdBtn, "is-active", nocd);
            this.meterBtn.setAttribute("aria-pressed", String(meter));
            toggleClass(this.meterBtn, "is-active", meter);
        }
    }
}
