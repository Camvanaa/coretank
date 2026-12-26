/**
 * Progressive layout helper for the Full Layout mode (`data-layout="full"`).
 *
 * Strictly zero-cost in `compact` (and when unset): no observers are attached
 * to `#arena-hud` or any game UI subtree unless `data-layout === "full"`.
 * Coordinates with Settings via both `document.documentElement.dataset.layout`
 * and the `coretank:layoutchange` window event; returning to `compact` releases
 * every local observer and removes injected helper nodes immediately.
 *
 * Local full-only responsibilities (without renaming any public classes):
 *  1. Mirrors each Home bottom-dock button's localized `aria-label` into a
 *     `.fl-nav-lbl` span so the horizontal dock shows icon + label + keycap.
 *     Observed strictly on `.hm-bl` (`aria-label`/`title` only).
 *  2. Repositions the desktop Hangar hover tooltip (`.hg-tip`) to the right of
 *     `.hg-inspector` when full layout places the inspector on the left.
 *     Observed strictly on `.hg-shell > .hg-tip` (`hidden`/`style` only).
 */

import { LAYOUT_CHANGE_EVENT } from "./arena/settings";

const LAYOUT_ATTR = "data-layout";
const LABEL_CLASS = "fl-nav-lbl";
const TOOLTIP_GAP = 8;

export { LAYOUT_CHANGE_EVENT };

export const isFullLayout = (): boolean => document.documentElement.dataset.layout === "full";

/** Turns `"合成 · 吸收 (G)"` or `"Shop · Daily +100"` into a concise dock label. */
function shortDockLabel(raw: string): string {
    const noKey = raw.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const head = noKey.split(/\s*[·&]\s*/)[0]?.trim() ?? "";
    return head || noKey;
}

function syncDockLabels(dock: HTMLElement, active: boolean): void {
    const buttons = dock.querySelectorAll<HTMLButtonElement>(":scope > .hm-corner");
    for (const btn of buttons) {
        const existing = btn.querySelector<HTMLElement>(`:scope > .${LABEL_CLASS}`);
        if (!active) {
            existing?.remove();
            continue;
        }
        const label = shortDockLabel(btn.getAttribute("aria-label") || btn.title || "");
        if (!label) {
            existing?.remove();
            continue;
        }
        if (existing) {
            if (existing.textContent !== label) existing.textContent = label;
            continue;
        }
        const span = document.createElement("span");
        span.className = `${LABEL_CLASS} ol-thin`;
        span.setAttribute("aria-hidden", "true");
        span.textContent = label;
        const sil = btn.querySelector(":scope > .hm-sil");
        if (sil && sil.nextSibling) btn.insertBefore(span, sil.nextSibling);
        else btn.append(span);
    }
}

let adjustingTip = false;

/**
 * In desktop full layout, `.hg-inspector` sits on the left (`order: -1`).
 * `HangarOverlay.showTooltip()` computes `insp.left - gap - tw` assuming a right-side
 * inspector, which clamps the tooltip onto the left inspector. Flip it cleanly to
 * the right edge of `.hg-inspector` over the stage margin.
 */
function adjustHangarTooltip(shell: HTMLElement, inspector: HTMLElement, tip: HTMLElement): void {
    if (adjustingTip || !isFullLayout() || tip.hidden || tip.classList.contains("is-sheet")) return;

    const host = shell.getBoundingClientRect();
    const insp = inspector.getBoundingClientRect();
    if (host.width <= 0 || insp.width <= 0) return;

    const inspectorOnLeft = insp.left - host.left < Math.max(48, host.width * 0.15) && insp.right < host.right - 140;
    if (!inspectorOnLeft) return;

    const currentLeft = Number.parseFloat(tip.style.left);
    const inspRightRel = insp.right - host.left;
    if (!Number.isFinite(currentLeft) || currentLeft >= inspRightRel) return;

    const tipWidth = tip.offsetWidth;
    if (tipWidth <= 0) return;
    const desired = Math.min(host.width - tipWidth - TOOLTIP_GAP, Math.round(inspRightRel + TOOLTIP_GAP));
    if (desired <= currentLeft) return;

    adjustingTip = true;
    tip.style.left = `${Math.max(TOOLTIP_GAP, desired)}px`;
    adjustingTip = false;
}

let activeDispose: (() => void) | null = null;

/**
 * Initializes full-layout coordination. Safe to call once during client bootstrap
 * (before or after `ArenaHud` mounts); subsequent calls return the same disposer.
 */
export function initFullLayout(explicitHud?: HTMLElement | null): () => void {
    if (activeDispose) return activeDispose;

    let active = false;
    let dockEl: HTMLElement | null = null;
    let shellEl: HTMLElement | null = null;
    let inspectorEl: HTMLElement | null = null;
    let tipEl: HTMLElement | null = null;

    let dockObserver: MutationObserver | null = null;
    let tipObserver: MutationObserver | null = null;
    let mountObserver: MutationObserver | null = null;
    let dockRaf = 0;

    const findHud = (): HTMLElement | null => {
        if (explicitHud && explicitHud.isConnected) return explicitHud;
        return document.getElementById("arena-hud");
    };

    const scheduleDockSync = () => {
        if (dockRaf || !active || !dockEl) return;
        dockRaf = window.requestAnimationFrame(() => {
            dockRaf = 0;
            if (active && dockEl && dockEl.isConnected) {
                syncDockLabels(dockEl, true);
                dockObserver?.takeRecords();
            }
        });
    };

    const bindLocalTargets = (): boolean => {
        const hud = findHud();
        if (!hud) return false;

        if (!dockEl || !dockEl.isConnected) {
            dockObserver?.disconnect();
            dockObserver = null;
            dockEl = hud.querySelector<HTMLElement>(".hm-bl");
            if (dockEl) {
                syncDockLabels(dockEl, true);
                dockObserver = new MutationObserver(scheduleDockSync);
                dockObserver.observe(dockEl, {
                    childList: true,
                    subtree: true,
                    attributes: true,
                    attributeFilter: ["aria-label", "title"],
                });
            }
        }

        if (!tipEl || !tipEl.isConnected) {
            tipObserver?.disconnect();
            tipObserver = null;
            shellEl = hud.querySelector<HTMLElement>(".hg-shell");
            inspectorEl = shellEl?.querySelector<HTMLElement>(".hg-inspector") ?? null;
            tipEl = shellEl?.querySelector<HTMLElement>(":scope > .hg-tip") ?? null;
            if (shellEl && inspectorEl && tipEl) {
                const shell = shellEl;
                const inspector = inspectorEl;
                const tip = tipEl;
                adjustHangarTooltip(shell, inspector, tip);
                tipObserver = new MutationObserver(() => {
                    adjustHangarTooltip(shell, inspector, tip);
                    tipObserver?.takeRecords();
                });
                tipObserver.observe(tip, {
                    subtree: false,
                    attributes: true,
                    attributeFilter: ["hidden", "style"],
                });
            }
        }

        return Boolean(dockEl && tipEl);
    };

    const stopMountWatch = () => {
        mountObserver?.disconnect();
        mountObserver = null;
    };

    const activate = () => {
        if (active) {
            if (dockEl && dockEl.isConnected) syncDockLabels(dockEl, true);
            if (shellEl && inspectorEl && tipEl && tipEl.isConnected) {
                adjustHangarTooltip(shellEl, inspectorEl, tipEl);
            }
            if (!dockEl || !tipEl) bindLocalTargets();
            return;
        }
        active = true;
        if (bindLocalTargets()) return;

        // Wait only until `#arena-hud`, `.hm-bl`, and `.hg-tip` finish mounting, then disconnect.
        const rootTarget = document.getElementById("game-stage") ?? document.body;
        if (!rootTarget) return;
        mountObserver = new MutationObserver(() => {
            if (!active) {
                stopMountWatch();
                return;
            }
            if (bindLocalTargets()) stopMountWatch();
        });
        mountObserver.observe(rootTarget, { childList: true, subtree: true });
    };

    const deactivate = () => {
        if (!active && !dockEl && !tipEl && !mountObserver) return;
        active = false;
        if (dockRaf) {
            window.cancelAnimationFrame(dockRaf);
            dockRaf = 0;
        }
        stopMountWatch();
        dockObserver?.disconnect();
        dockObserver = null;
        tipObserver?.disconnect();
        tipObserver = null;

        const dock = dockEl ?? findHud()?.querySelector<HTMLElement>(".hm-bl") ?? null;
        if (dock) syncDockLabels(dock, false);

        dockEl = null;
        shellEl = null;
        inspectorEl = null;
        tipEl = null;
    };

    const syncMode = () => {
        if (isFullLayout()) activate();
        else deactivate();
    };

    const rootObserver = new MutationObserver(syncMode);
    rootObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: [LAYOUT_ATTR],
    });
    window.addEventListener(LAYOUT_CHANGE_EVENT, syncMode);

    syncMode();

    const dispose = () => {
        rootObserver.disconnect();
        window.removeEventListener(LAYOUT_CHANGE_EVENT, syncMode);
        deactivate();
        activeDispose = null;
    };

    activeDispose = dispose;
    return dispose;
}
