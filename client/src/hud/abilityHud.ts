import {
    AbilityActiveFlags,
    AbilityActivePhase,
    AbilityPassiveFlags,
    AbilityPassiveStatus,
    CORE_BY_ID,
    type CoreId,
} from "../../../shared/src";
import { localizeText, t } from "../i18n";
import type { AbilityClientState, WorldState } from "../protocol/state";
import { el, noFocus, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { getActiveSkillIconSvg, getPassiveSkillIconSvg } from "./abilityIcons";

const RING_RADIUS = 33;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const PASSIVE_RING_RADIUS = 19.5;
const PASSIVE_RING_CIRCUMFERENCE = 2 * Math.PI * PASSIVE_RING_RADIUS;
const PASSIVE_FLASH_MS = 650;

function formatTimerSec(ms: number): string {
    const sec = Math.max(0, ms) / 1000;
    return sec >= 10 ? String(Math.ceil(sec)) : sec.toFixed(1);
}

function activePhaseName(phase: number): string {
    switch (phase) {
        case AbilityActivePhase.Ready: return "ready";
        case AbilityActivePhase.Holding: return "holding";
        case AbilityActivePhase.Active: return "active";
        case AbilityActivePhase.Cooldown: return "cooldown";
        case AbilityActivePhase.Toggled: return "toggled";
        default: return "unavailable";
    }
}

function passiveStatusName(status: number): string {
    switch (status) {
        case AbilityPassiveStatus.Ready: return "ready";
        case AbilityPassiveStatus.Active: return "active";
        case AbilityPassiveStatus.Cooldown: return "cooldown";
        case AbilityPassiveStatus.Exhausted: return "exhausted";
        default: return "unavailable";
    }
}

function setData(el: HTMLElement, key: string, value: string): void {
    if (el.dataset[key] !== value) el.dataset[key] = value;
}

/**
 * In-game CoreTank skill HUD (docs/plan/06-ui.md), at both ends of the bars at the bottom centre:
 * - 72px circular active skill button on the left: icon, radial cooldown sector + seconds, charge pips,
 *   blue active progress ring, gold hold progress ring, keycap badge, disabled state for unimplemented cores.
 * - smaller circular passive indicator on the right: icon, cooldown/active sweep, EMP dimmed state,
 *   and trigger flash pulse whenever passiveTriggerCount increments.
 */
export class AbilityHud {
    public readonly root: HTMLElement;
    public readonly activeBtn: HTMLButtonElement;
    public readonly passiveEl: HTMLElement;

    private readonly activeRingProgress: SVGCircleElement;
    private readonly activeIconEl: HTMLElement;
    private readonly activeSweepEl: HTMLElement;
    private readonly activeTimerEl: HTMLElement;
    private readonly activeChargesEl: HTMLElement;
    private readonly activeSubEl: HTMLElement;
    private readonly activeKeyEl: HTMLElement;

    private readonly passiveIconEl: HTMLElement;
    private readonly passiveRingSvg: SVGSVGElement;
    private readonly passiveRingProgress: SVGCircleElement;
    private readonly passiveSweepEl: HTMLElement;
    private readonly passiveTimerEl: HTMLElement;
    private readonly passiveChargesEl: HTMLElement;

    private renderedCoreId: CoreId | null | undefined = undefined;
    private renderedMaxCharges = -1;
    private chargeDots: HTMLElement[] = [];
    private renderedRingOffset = "";
    private renderedPassiveRingOffset = "";
    private lastTriggerCount = -1;
    private passiveFlashUntil = 0;
    private keyLabel = "F";
    private pointerActiveId: number | null = null;
    private unavailableRenderedCore: CoreId | null | undefined = undefined;
    private lastActiveAb: AbilityClientState | null = null;
    private lastActiveKeyLabel = "";
    private lastActiveHasLiveTimer = false;
    private lastPassiveAb: AbilityClientState | null = null;
    private lastPassiveHasLiveTimer = false;

    public constructor(
        private readonly onAbilityHoldChange: (held: boolean) => void,
        bars: HTMLElement,
        dashEl?: HTMLElement
    ) {
        // Active outer progress SVG ring (72px circle viewBox 0 0 72 72)
        const svgNs = "http://www.w3.org/2000/svg";
        const ringSvg = document.createElementNS(svgNs, "svg");
        ringSvg.setAttribute("class", "ah-ab-ring");
        ringSvg.setAttribute("viewBox", "0 0 72 72");
        ringSvg.setAttribute("aria-hidden", "true");
        const ringCircle = document.createElementNS(svgNs, "circle");
        ringCircle.setAttribute("cx", "36");
        ringCircle.setAttribute("cy", "36");
        ringCircle.setAttribute("r", String(RING_RADIUS));
        ringCircle.setAttribute("stroke-dasharray", RING_CIRCUMFERENCE.toFixed(2));
        ringCircle.setAttribute("stroke-dashoffset", RING_CIRCUMFERENCE.toFixed(2));
        ringSvg.appendChild(ringCircle);
        this.activeRingProgress = ringCircle;

        this.activeIconEl = el("span", "ah-ab-icon");
        this.activeSweepEl = el("span", "ah-ab-sweep", { "aria-hidden": "true" });
        this.activeTimerEl = el("span", "ah-ab-timer ol");
        this.activeTimerEl.hidden = true;
        this.activeChargesEl = el("span", "ah-ab-charges", { "aria-hidden": "true" });
        this.activeChargesEl.hidden = true;
        this.activeSubEl = el("span", "ah-ab-sub ol-thin");
        this.activeSubEl.hidden = true;
        this.activeKeyEl = el("kbd", "ah-ab-key", {}, [this.keyLabel]);

        this.activeBtn = el(
            "button",
            "ah-ab-btn",
            {
                type: "button",
                "aria-label": t("ability.hudLabel"),
                "data-ability-phase": "unavailable",
                "data-blocked": "false",
                "data-can-recast": "false",
                "data-can-redeploy": "false",
                "data-has-timer": "false",
            },
            [
                this.activeIconEl,
                this.activeSweepEl,
                this.activeTimerEl,
                this.activeChargesEl,
                this.activeSubEl,
                this.activeKeyEl,
            ]
        );
        this.activeBtn.disabled = true;
        this.activeBtn.append(ringSvg);
        noFocus(this.activeBtn);

        const releasePointer = (e?: PointerEvent) => {
            if (this.pointerActiveId === null) return;
            if (e && e.pointerId !== this.pointerActiveId) return;
            this.pointerActiveId = null;
            this.onAbilityHoldChange(false);
        };
        this.activeBtn.addEventListener("pointerdown", (e) => {
            if (this.activeBtn.disabled || e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            this.pointerActiveId = e.pointerId;
            try { this.activeBtn.setPointerCapture(e.pointerId); } catch {}
            this.onAbilityHoldChange(true);
        });
        this.activeBtn.addEventListener("pointerup", releasePointer);
        this.activeBtn.addEventListener("pointercancel", releasePointer);
        this.activeBtn.addEventListener("lostpointercapture", () => releasePointer());

        // Passive mini-circle (+ outer SVG meter ring for resource passives such as Lynx's 60-pt Forcefield)
        const pRingSvg = document.createElementNS(svgNs, "svg");
        pRingSvg.setAttribute("class", "ah-ab-pring");
        pRingSvg.setAttribute("viewBox", "0 0 44 44");
        pRingSvg.setAttribute("aria-hidden", "true");
        const pRingTrack = document.createElementNS(svgNs, "circle");
        pRingTrack.setAttribute("class", "ah-ab-pring-track");
        pRingTrack.setAttribute("cx", "22");
        pRingTrack.setAttribute("cy", "22");
        pRingTrack.setAttribute("r", String(PASSIVE_RING_RADIUS));
        const pRingProgress = document.createElementNS(svgNs, "circle");
        pRingProgress.setAttribute("class", "ah-ab-pring-fill");
        pRingProgress.setAttribute("cx", "22");
        pRingProgress.setAttribute("cy", "22");
        pRingProgress.setAttribute("r", String(PASSIVE_RING_RADIUS));
        pRingProgress.setAttribute("stroke-dasharray", PASSIVE_RING_CIRCUMFERENCE.toFixed(2));
        pRingProgress.setAttribute("stroke-dashoffset", PASSIVE_RING_CIRCUMFERENCE.toFixed(2));
        pRingSvg.appendChild(pRingTrack);
        pRingSvg.appendChild(pRingProgress);
        this.passiveRingSvg = pRingSvg;
        this.passiveRingProgress = pRingProgress;

        this.passiveIconEl = el("span", "ah-ab-picon");
        this.passiveSweepEl = el("span", "ah-ab-psweep", { "aria-hidden": "true" });
        this.passiveTimerEl = el("span", "ah-ab-ptimer ol-thin");
        this.passiveTimerEl.hidden = true;
        this.passiveChargesEl = el("span", "ah-ab-pcharges ol-thin");
        this.passiveChargesEl.hidden = true;
        this.passiveEl = el(
            "div",
            "ah-ab-passive",
            {
                role: "status",
                "data-passive-status": "unavailable",
            },
            [this.passiveRingSvg, this.passiveIconEl, this.passiveSweepEl, this.passiveTimerEl, this.passiveChargesEl]
        );

        const leftSlot: HTMLElement = dashEl
            ? el("div", "ah-ab-left", {}, [dashEl, this.activeBtn])
            : this.activeBtn;
        this.root = el("div", "ah-ability", { "aria-label": t("ability.hudLabel") }, [
            leftSlot,
            bars,
            this.passiveEl,
        ]);
    }

    public setKeyLabel(label: string): void {
        if (this.keyLabel === label) return;
        this.keyLabel = label;
        setText(this.activeKeyEl, label);
    }

    public applyLocale(): void {
        this.root.setAttribute("aria-label", t("ability.hudLabel"));
        this.unavailableRenderedCore = undefined;
        this.lastActiveAb = null;
        this.lastPassiveAb = null;
    }

    public update(state: WorldState, alive: boolean, now: number): void {
        toggleClass(this.root, "is-on", alive);
        if (!alive) {
            if (this.pointerActiveId !== null) {
                this.pointerActiveId = null;
                this.onAbilityHoldChange(false);
            }
            this.lastTriggerCount = -1;
            this.passiveFlashUntil = 0;
            this.unavailableRenderedCore = undefined;
            this.lastActiveAb = null;
            this.lastPassiveAb = null;
            return;
        }

        const ab = state.ability;
        const coreId = ab?.coreId ?? null;
        if (coreId !== this.renderedCoreId) {
            this.renderedCoreId = coreId;
            this.activeIconEl.innerHTML = getActiveSkillIconSvg(coreId);
            this.passiveIconEl.innerHTML = getPassiveSkillIconSvg(coreId);
            this.lastTriggerCount = ab ? ab.passiveTriggerCount : -1;
            this.passiveFlashUntil = 0;
        }

        if (!ab) {
            this.renderUnavailable(null);
            return;
        }

        this.updateActive(ab, now);
        this.updatePassive(ab, now);
    }

    private setRingOffset(offset: string): void {
        if (this.renderedRingOffset === offset) return;
        this.renderedRingOffset = offset;
        this.activeRingProgress.setAttribute("stroke-dashoffset", offset);
    }

    private setPassiveRingOffset(offset: string): void {
        if (this.renderedPassiveRingOffset === offset) return;
        this.renderedPassiveRingOffset = offset;
        this.passiveRingProgress.setAttribute("stroke-dashoffset", offset);
    }

    private renderUnavailable(coreId: CoreId | null): void {
        if (this.unavailableRenderedCore === coreId) return;
        this.unavailableRenderedCore = coreId;
        this.lastActiveAb = null;
        this.lastPassiveAb = null;
        const core = coreId ? CORE_BY_ID[coreId] : null;
        const activeName = core ? localizeText(core.activeSkill.name) : t("ability.hudLabel");
        if (!this.activeBtn.disabled) this.activeBtn.disabled = true;
        setData(this.activeBtn, "abilityPhase", "unavailable");
        setData(this.activeBtn, "blocked", "false");
        setData(this.activeBtn, "canRecast", "false");
        setData(this.activeBtn, "canRedeploy", "false");
        setData(this.activeBtn, "hasTimer", "false");
        setData(this.activeBtn, "coreId", coreId ?? "");
        const title = t("ability.unimplementedTitle", { name: activeName });
        if (this.activeBtn.title !== title) {
            this.activeBtn.title = title;
            this.activeBtn.setAttribute("aria-label", title);
        }
        setStyle(this.activeSweepEl, "--cd-deg", "0deg");
        this.setRingOffset(RING_CIRCUMFERENCE.toFixed(2));
        setShown(this.activeTimerEl, false);
        setShown(this.activeChargesEl, false);
        setText(this.activeSubEl, t("ability.unimplemented"));
        setShown(this.activeSubEl, true);

        setData(this.passiveEl, "passiveStatus", "unavailable");
        setData(this.passiveEl, "emp", "false");
        setData(this.passiveEl, "passiveMeter", "false");
        setData(this.passiveEl, "passiveCharges", "0");
        setData(this.passiveEl, "passiveMaxCharges", "0");
        setData(this.passiveEl, "passiveRatio", "0");
        toggleClass(this.passiveEl, "is-triggered", false);
        toggleClass(this.passiveEl, "is-meter-low", false);
        this.setPassiveRingOffset(PASSIVE_RING_CIRCUMFERENCE.toFixed(2));
        setStyle(this.passiveSweepEl, "--cd-deg", "0deg");
        setShown(this.passiveTimerEl, false);
        setShown(this.passiveChargesEl, false);
    }

    private updateActive(ab: AbilityClientState, now: number): void {
        const implemented = (ab.activeFlags & AbilityActiveFlags.Implemented) !== 0;
        if (!implemented || ab.activePhase === AbilityActivePhase.Unavailable) {
            this.renderUnavailable(ab.coreId);
            return;
        }
        this.unavailableRenderedCore = undefined;

        const sameSnap = ab === this.lastActiveAb && this.keyLabel === this.lastActiveKeyLabel;
        if (sameSnap && !this.lastActiveHasLiveTimer) return;

        const blocked = (ab.activeFlags & AbilityActiveFlags.Blocked) !== 0;
        const canRecast = (ab.activeFlags & AbilityActiveFlags.CanRecast) !== 0;
        const canRedeploy = (ab.activeFlags & AbilityActiveFlags.CanRedeploy) !== 0;
        const elapsedMs = Math.max(0, now - ab.receivedAtMs);

        if (!sameSnap) {
            this.lastActiveAb = ab;
            this.lastActiveKeyLabel = this.keyLabel;
            const core = ab.coreId ? CORE_BY_ID[ab.coreId] : null;
            const skillName = core ? localizeText(core.activeSkill.name) : t("ability.hudLabel");
            const phaseStr = activePhaseName(ab.activePhase);

            if (this.activeBtn.disabled) this.activeBtn.disabled = false;
            setData(this.activeBtn, "abilityPhase", phaseStr);
            setData(this.activeBtn, "blocked", blocked ? "true" : "false");
            setData(this.activeBtn, "canRecast", canRecast ? "true" : "false");
            setData(this.activeBtn, "canRedeploy", canRedeploy ? "true" : "false");
            setData(this.activeBtn, "coreId", ab.coreId ?? "");
            const title = blocked
                ? t("ability.blockedTitle", { name: skillName })
                : canRecast && canRedeploy
                  ? t("ability.tapOrHoldTitle", { name: skillName, key: this.keyLabel })
                  : canRedeploy
                    ? t("ability.redeployTitle", { name: skillName, key: this.keyLabel })
                    : canRecast
                      ? t("ability.recastTitle", { name: skillName, key: this.keyLabel })
                      : `${skillName} [${this.keyLabel}]`;
            if (this.activeBtn.title !== title) {
                this.activeBtn.title = title;
                this.activeBtn.setAttribute("aria-label", title);
            }

            // Charge pips (maxCharges > 1)
            if (ab.maxCharges > 1) {
                if (ab.maxCharges !== this.renderedMaxCharges) {
                    this.renderedMaxCharges = ab.maxCharges;
                    this.chargeDots = [];
                    for (let i = 0; i < ab.maxCharges; i++) {
                        this.chargeDots.push(el("i", "ah-ab-pip"));
                    }
                    this.activeChargesEl.replaceChildren(...this.chargeDots);
                }
                for (let i = 0; i < this.chargeDots.length; i++) {
                    toggleClass(this.chargeDots[i], "is-full", i < ab.charges);
                }
                setShown(this.activeChargesEl, true);
            } else {
                setShown(this.activeChargesEl, false);
            }

            // Sub badge (holding / tap-or-hold / recast / redeploy / toggled)
            if (ab.activePhase === AbilityActivePhase.Holding) {
                setText(this.activeSubEl, t("ability.holdHint"));
                setShown(this.activeSubEl, true);
            } else if (canRecast && canRedeploy) {
                setText(this.activeSubEl, t("ability.tapOrHoldHint"));
                setShown(this.activeSubEl, true);
            } else if (canRecast) {
                setText(this.activeSubEl, t("ability.recastHint"));
                setShown(this.activeSubEl, true);
            } else if (canRedeploy) {
                setText(this.activeSubEl, t("ability.redeployHint"));
                setShown(this.activeSubEl, true);
            } else if (ab.activePhase === AbilityActivePhase.Toggled) {
                setText(this.activeSubEl, t("ability.toggledHint"));
                setShown(this.activeSubEl, true);
            } else {
                setShown(this.activeSubEl, false);
            }
        }

        // Smooth local timers derived from last authoritative 0x0C snapshot
        const cdRemMs = ab.cooldownRemainingMs > 0 ? Math.max(0, ab.cooldownRemainingMs - elapsedMs) : 0;
        const actRemMs = ab.activePhase === AbilityActivePhase.Active && ab.activeRemainingMs > 0
            ? Math.max(0, ab.activeRemainingMs - elapsedMs)
            : 0;
        const showActiveCooldown =
            ab.activePhase === AbilityActivePhase.Active && !canRecast && !canRedeploy && cdRemMs > 0;

        // Radial cooldown sector (used in Cooldown phase, charge recharge, or active on_deploy countdown)
        let cdRatio = 0;
        if (cdRemMs > 0 && ab.cooldownTotalMs > 0) {
            if (
                ab.activePhase === AbilityActivePhase.Cooldown ||
                (ab.maxCharges > 1 && ab.charges < ab.maxCharges) ||
                showActiveCooldown
            ) {
                cdRatio = Math.max(0, Math.min(1, cdRemMs / ab.cooldownTotalMs));
            }
        }
        setStyle(this.activeSweepEl, "--cd-deg", `${(cdRatio * 360).toFixed(1)}deg`);

        // Outer progress SVG ring: drains during Active, fills during Holding, solid during Toggled
        let ringRatio = 0;
        if (ab.activePhase === AbilityActivePhase.Active) {
            ringRatio = ab.activeTotalMs > 0 ? Math.max(0, Math.min(1, actRemMs / ab.activeTotalMs)) : 1;
        } else if (ab.activePhase === AbilityActivePhase.Holding) {
            const initialHoldMs = (ab.holdProgressPermille / 1000) * ab.holdMaxMs;
            ringRatio = ab.holdMaxMs > 0 ? Math.max(0, Math.min(1, (initialHoldMs + elapsedMs) / ab.holdMaxMs)) : 0;
        } else if (ab.activePhase === AbilityActivePhase.Toggled) {
            ringRatio = 1;
        }
        const dashOffset = RING_CIRCUMFERENCE * (1 - ringRatio);
        this.setRingOffset(dashOffset.toFixed(2));

        // Center timer text
        if (ab.activePhase === AbilityActivePhase.Cooldown && cdRemMs > 0) {
            setText(this.activeTimerEl, t("ability.sec", { sec: formatTimerSec(cdRemMs) }));
            setShown(this.activeTimerEl, true);
            setData(this.activeBtn, "hasTimer", "true");
        } else if (ab.activePhase === AbilityActivePhase.Active && actRemMs > 0) {
            setText(this.activeTimerEl, t("ability.sec", { sec: formatTimerSec(actRemMs) }));
            setShown(this.activeTimerEl, true);
            setData(this.activeBtn, "hasTimer", "true");
        } else if (showActiveCooldown) {
            setText(this.activeTimerEl, t("ability.sec", { sec: formatTimerSec(cdRemMs) }));
            setShown(this.activeTimerEl, true);
            setData(this.activeBtn, "hasTimer", "true");
        } else {
            setShown(this.activeTimerEl, false);
            setData(this.activeBtn, "hasTimer", "false");
        }

        this.lastActiveHasLiveTimer =
            cdRemMs > 0 || actRemMs > 0 || (ab.activePhase === AbilityActivePhase.Holding && ringRatio < 1);
    }

    private updatePassive(ab: AbilityClientState, now: number): void {
        const sameSnap = ab === this.lastPassiveAb;
        if (sameSnap && !this.lastPassiveHasLiveTimer && this.passiveFlashUntil === 0) return;

        const implemented = (ab.passiveFlags & AbilityPassiveFlags.Implemented) !== 0;
        const isMeter = implemented && ab.passiveMaxCharges >= 10;

        if (!sameSnap) {
            this.lastPassiveAb = ab;
            const emp = (ab.passiveFlags & AbilityPassiveFlags.EmpSuppressed) !== 0;
            const statusStr = implemented ? passiveStatusName(ab.passiveStatus) : "unavailable";

            if (this.lastTriggerCount >= 0 && ab.passiveTriggerCount !== this.lastTriggerCount) {
                this.passiveFlashUntil = now + PASSIVE_FLASH_MS;
            }
            this.lastTriggerCount = ab.passiveTriggerCount;

            const core = ab.coreId ? CORE_BY_ID[ab.coreId] : null;
            const passiveName = core ? localizeText(core.passiveSkill.name) : "";
            const statusLabel =
                !implemented
                    ? t("ability.unimplemented")
                    : emp
                      ? t("ability.passiveEmp")
                      : ab.passiveStatus === AbilityPassiveStatus.Active
                        ? t("ability.passiveActive")
                        : ab.passiveStatus === AbilityPassiveStatus.Exhausted
                          ? t("ability.passiveExhausted")
                          : t("ability.passiveReady");

            const meterRatio = isMeter ? Math.max(0, Math.min(1, ab.passiveCharges / ab.passiveMaxCharges)) : 0;

            setData(this.passiveEl, "passiveStatus", statusStr);
            setData(this.passiveEl, "emp", emp ? "true" : "false");
            setData(this.passiveEl, "triggerCount", String(ab.passiveTriggerCount));
            setData(this.passiveEl, "passiveMeter", isMeter ? "true" : "false");
            setData(this.passiveEl, "passiveCharges", String(ab.passiveCharges));
            setData(this.passiveEl, "passiveMaxCharges", String(ab.passiveMaxCharges));
            setData(this.passiveEl, "passiveRatio", meterRatio.toFixed(3));
            toggleClass(this.passiveEl, "is-meter-low", isMeter && meterRatio > 0 && meterRatio < 0.5);
            this.setPassiveRingOffset((PASSIVE_RING_CIRCUMFERENCE * (1 - meterRatio)).toFixed(2));

            const title = passiveName
                ? isMeter
                    ? `${t("ability.passiveLabel", { name: passiveName })} ${ab.passiveCharges}/${ab.passiveMaxCharges} · ${statusLabel}`
                    : `${t("ability.passiveLabel", { name: passiveName })} · ${statusLabel}`
                : statusLabel;
            if (this.passiveEl.title !== title) {
                this.passiveEl.title = title;
                this.passiveEl.setAttribute("aria-label", title);
            }

            if (implemented && ab.passiveMaxCharges > 1) {
                setText(this.passiveChargesEl, String(ab.passiveCharges));
                setShown(this.passiveChargesEl, true);
            } else {
                setShown(this.passiveChargesEl, false);
            }
        }

        const flashing = now < this.passiveFlashUntil;
        if (!flashing) this.passiveFlashUntil = 0;
        toggleClass(this.passiveEl, "is-triggered", flashing);

        const elapsedMs = Math.max(0, now - ab.receivedAtMs);
        const remMs = ab.passiveCooldownRemainingMs > 0 ? Math.max(0, ab.passiveCooldownRemainingMs - elapsedMs) : 0;
        const showTimer =
            implemented &&
            remMs > 0 &&
            (ab.passiveStatus === AbilityPassiveStatus.Cooldown || ab.passiveStatus === AbilityPassiveStatus.Active);

        if (showTimer && ab.passiveCooldownTotalMs > 0) {
            // For meter passives (Lynx Forcefield), keep the circle clear while partially charged
            // so the outer meter ring stays vivid; only paint the dark sweep when depleted (Cooldown).
            const showSweep = !isMeter || ab.passiveStatus === AbilityPassiveStatus.Cooldown;
            const ratio = showSweep ? Math.max(0, Math.min(1, remMs / ab.passiveCooldownTotalMs)) : 0;
            setStyle(this.passiveSweepEl, "--cd-deg", `${(ratio * 360).toFixed(1)}deg`);
            setText(this.passiveTimerEl, t("ability.sec", { sec: formatTimerSec(remMs) }));
            setShown(this.passiveTimerEl, true);
        } else {
            setStyle(this.passiveSweepEl, "--cd-deg", "0deg");
            setShown(this.passiveTimerEl, false);
        }
        this.lastPassiveHasLiveTimer = showTimer && ab.passiveCooldownTotalMs > 0;
    }
}
