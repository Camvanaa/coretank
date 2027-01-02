import { DASH_NODES } from "../../../shared/src/catalog/talentTree";
import { t } from "../i18n";
import type { WorldState } from "../protocol/state";
import { el, noFocus, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { DASH_ICON_SVG } from "../ui/components/talentIcons";

export type DashClientState = NonNullable<WorldState["dash"]>;

const BASE_COOLDOWN_SEC = (() => {
    const effect = DASH_NODES[0]?.effects[0];
    return effect && effect.kind === "rule" && "cooldown" in effect.params ? effect.params.cooldown : 6;
})();

export const DASH_COOLDOWN_MS = BASE_COOLDOWN_SEC * 1000;
export const DASH_EMPTY_DIM_MS = 220;

export interface DashHudView {
    readonly visible: boolean;
    readonly charges: number;
    readonly max: number;
    readonly recharging: boolean;
    readonly empty: boolean;
    readonly remMs: number;
    readonly sweepDeg: number;
    readonly emptyDim: boolean;
}

interface MutableDashHudView {
    visible: boolean;
    charges: number;
    max: number;
    recharging: boolean;
    empty: boolean;
    remMs: number;
    sweepDeg: number;
    emptyDim: boolean;
}

function fillDashView(
    out: MutableDashHudView,
    dash: DashClientState | null,
    alive: boolean,
    now: number,
    emptyDimUntil: number
): MutableDashHudView {
    if (!alive || !dash || dash.max <= 0) {
        out.visible = false;
        out.charges = 0;
        out.max = 0;
        out.recharging = false;
        out.empty = false;
        out.remMs = 0;
        out.sweepDeg = 0;
        out.emptyDim = false;
        return out;
    }
    const max = Math.max(1, Math.floor(dash.max));
    const charges = Math.max(0, Math.min(max, Math.floor(dash.charges)));
    const elapsedMs = Math.max(0, now - dash.received);
    const remMs = charges < max && dash.nextMs > 0 ? Math.max(0, dash.nextMs - elapsedMs) : 0;
    const recharging = charges < max && remMs > 0;
    const empty = charges === 0;
    const totalMs = Math.max(DASH_COOLDOWN_MS, dash.nextMs);
    out.visible = true;
    out.charges = charges;
    out.max = max;
    out.recharging = recharging;
    out.empty = empty;
    out.remMs = remMs;
    out.sweepDeg = recharging ? Math.max(0, Math.min(1, remMs / totalMs)) * 360 : 0;
    out.emptyDim = empty && now < emptyDimUntil;
    return out;
}

/** Computes the Dash indicator state from the last server snapshot. */
export function computeDashView(
    dash: DashClientState | null,
    alive: boolean,
    now: number,
    emptyDimUntil = 0
): DashHudView {
    return fillDashView(
        { visible: false, charges: 0, max: 0, recharging: false, empty: false, remMs: 0, sweepDeg: 0, emptyDim: false },
        dash,
        alive,
        now,
        emptyDimUntil
    );
}

class DashButton {
    public readonly root: HTMLButtonElement;
    private readonly sweepEl: HTMLElement;
    private readonly pipsEl: HTMLElement;
    private readonly keyEl: HTMLElement | null;
    private pips: HTMLElement[] = [];
    private renderedMax = -1;
    private lastCharges = 0;
    private renderedCharges = -1;
    private lastVisible = false;
    private lastStateStr = "";
    private lastEmptyDim = false;
    private lastSweepTenths = -1;
    private lastLabelKey: string | null = null;
    private pointerId: number | null = null;

    public constructor(
        className: string,
        private readonly showKey: boolean,
        private readonly onHold: (held: boolean) => void,
        private readonly onEmptyPress: () => void
    ) {
        const iconEl = el("span", "ah-dash-icon", { "aria-hidden": "true" });
        iconEl.innerHTML = DASH_ICON_SVG;
        this.sweepEl = el("span", "ah-dash-sweep", { "aria-hidden": "true" });
        this.pipsEl = el("span", "ah-dash-pips", { "aria-hidden": "true" });
        this.keyEl = showKey ? el("kbd", "ah-ab-key ah-dash-key", {}, ["Shift"]) : null;
        const children: HTMLElement[] = [iconEl, this.sweepEl, this.pipsEl];
        if (this.keyEl) children.push(this.keyEl);

        this.root = el(
            "button",
            className,
            {
                type: "button",
                "aria-label": t(showKey ? "ability.dashLabel" : "touch.dash"),
                "data-dash-state": "full",
                "data-charges": "0",
                "data-max": "0",
                hidden: true,
            },
            children
        );
        noFocus(this.root);

        const release = (e?: PointerEvent) => {
            if (this.pointerId === null) return;
            if (e && e.pointerId !== this.pointerId) return;
            const pid = this.pointerId;
            this.pointerId = null;
            delete this.root.dataset.held;
            try {
                if (this.root.hasPointerCapture(pid)) this.root.releasePointerCapture(pid);
            } catch {}
            this.onHold(false);
        };
        this.root.addEventListener("pointerdown", (e) => {
            if (e.button !== 0 || this.root.hidden) return;
            e.preventDefault();
            e.stopPropagation();
            if (this.lastCharges === 0) this.onEmptyPress();
            if (this.pointerId !== null) return;
            this.pointerId = e.pointerId;
            this.root.dataset.held = "true";
            try { this.root.setPointerCapture(e.pointerId); } catch {}
            this.onHold(true);
        });
        this.root.addEventListener("pointerup", release);
        this.root.addEventListener("pointercancel", release);
        this.root.addEventListener("lostpointercapture", () => release());
        this.root.addEventListener("contextmenu", (e) => e.preventDefault());
    }

    public setKeyLabel(label: string): void {
        if (this.keyEl) setText(this.keyEl, label);
    }

    public releaseHeld(): void {
        if (this.pointerId === null) return;
        const pid = this.pointerId;
        this.pointerId = null;
        delete this.root.dataset.held;
        try {
            if (this.root.hasPointerCapture(pid)) this.root.releasePointerCapture(pid);
        } catch {}
        this.onHold(false);
    }

    public clearLocaleCache(): void {
        this.lastLabelKey = null;
    }

    public markEmptyDim(): void {
        this.lastEmptyDim = true;
        toggleClass(this.root, "is-empty-press", true);
    }

    public sync(view: DashHudView, visible: boolean, keyLabel: string): void {
        if (!visible) {
            if (!this.lastVisible) return;
            this.lastVisible = false;
            setShown(this.root, false);
            this.lastCharges = 0;
            this.releaseHeld();
            return;
        }
        if (!this.lastVisible) {
            this.lastVisible = true;
            setShown(this.root, true);
        }
        const stateStr = view.empty ? "empty" : view.recharging ? "recharging" : "full";
        const sweepTenths = Math.round(view.sweepDeg * 10);
        if (stateStr !== this.lastStateStr) {
            this.lastStateStr = stateStr;
            if (this.root.dataset.dashState !== stateStr) this.root.dataset.dashState = stateStr;
        }
        this.lastCharges = view.charges;
        if (view.charges !== this.renderedCharges || view.max !== this.renderedMax) {
            this.renderedCharges = view.charges;
            const cStr = String(view.charges);
            if (this.root.dataset.charges !== cStr) this.root.dataset.charges = cStr;
            if (view.max !== this.renderedMax) {
                this.renderedMax = view.max;
                const mStr = String(view.max);
                if (this.root.dataset.max !== mStr) this.root.dataset.max = mStr;
                this.pips = [];
                for (let i = 0; i < view.max; i++) this.pips.push(el("i", "ah-dash-pip"));
                this.pipsEl.replaceChildren(...this.pips);
            }
            for (let i = 0; i < this.pips.length; i++) {
                toggleClass(this.pips[i], "is-full", i < view.charges);
            }
        }
        if (view.emptyDim !== this.lastEmptyDim) {
            this.lastEmptyDim = view.emptyDim;
            toggleClass(this.root, "is-empty-press", view.emptyDim);
        }
        if (sweepTenths !== this.lastSweepTenths) {
            this.lastSweepTenths = sweepTenths;
            setStyle(this.sweepEl, "--cd-deg", `${(sweepTenths * 0.1).toFixed(1)}deg`);
        }
        const labelKey = this.showKey ? keyLabel : "";
        if (labelKey !== this.lastLabelKey) {
            this.lastLabelKey = labelKey;
            const label = this.showKey ? `${t("ability.dashLabel")} [${keyLabel}]` : t("touch.dash");
            if (this.root.title !== label) {
                this.root.title = label;
                this.root.setAttribute("aria-label", label);
            }
        }
    }
}

/**
 * Dash HUD indicator beside the active skill button, plus the matching touch button in the HUD layer.
 */
export class DashHud {
    public readonly hudBtn: HTMLButtonElement;
    public readonly touchBtn: HTMLButtonElement;
    private readonly hudControl: DashButton;
    private readonly touchControl: DashButton;
    private readonly viewScratch: MutableDashHudView = {
        visible: false,
        charges: 0,
        max: 0,
        recharging: false,
        empty: false,
        remMs: 0,
        sweepDeg: 0,
        emptyDim: false,
    };
    private keyLabel = "Shift";
    private emptyDimUntil = 0;

    public constructor(onDashHold: (held: boolean) => void) {
        const flash = () => this.flashEmpty(typeof performance !== "undefined" ? performance.now() : Date.now());
        this.hudControl = new DashButton("ah-ab-dash", true, onDashHold, flash);
        this.touchControl = new DashButton("touch-dash", false, onDashHold, flash);
        this.hudBtn = this.hudControl.root;
        this.touchBtn = this.touchControl.root;
    }

    public setKeyLabel(label: string): void {
        if (this.keyLabel === label) return;
        this.keyLabel = label;
        this.hudControl.setKeyLabel(label);
    }

    public applyLocale(): void {
        this.hudControl.clearLocaleCache();
        this.touchControl.clearLocaleCache();
        this.hudBtn.setAttribute("aria-label", `${t("ability.dashLabel")} [${this.keyLabel}]`);
        this.touchBtn.setAttribute("aria-label", t("touch.dash"));
    }

    /** Brief dim feedback when the player presses Dash with no charges left (no shake). */
    public flashEmpty(now: number): void {
        this.emptyDimUntil = now + DASH_EMPTY_DIM_MS;
        this.hudControl.markEmptyDim();
        this.touchControl.markEmptyDim();
    }

    public update(dash: DashClientState | null, alive: boolean, touchAllowed: boolean, now: number): DashHudView {
        if (!alive || !dash) this.emptyDimUntil = 0;
        const view = fillDashView(this.viewScratch, dash, alive, now, this.emptyDimUntil);
        this.hudControl.sync(view, view.visible, this.keyLabel);
        this.touchControl.sync(view, view.visible && touchAllowed, this.keyLabel);
        return view;
    }
}
