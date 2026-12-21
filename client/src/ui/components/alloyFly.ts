import { el, withIcon } from "../arena/dom";
import { ICONS } from "../arena/icons";

export function isReducedMotion(): boolean {
    if (document.documentElement.dataset.motion === "off") return true;
    return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function formatCheckInTime(timestampMs: number): string {
    const d = new Date(timestampMs);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
}

export function pulseBalance(target: HTMLElement | null | undefined): void {
    if (!target || isReducedMotion()) return;
    target.classList.remove("is-alloy-bump");
    void target.offsetWidth;
    target.classList.add("is-alloy-bump");
    window.setTimeout(() => target.classList.remove("is-alloy-bump"), 260);
}

/** Fly a crisp "+N" Alloy badge from source to target balance (220ms, respects reduced motion). */
export function flyAlloyBadge(
    fromEl: HTMLElement | null | undefined,
    toEl: HTMLElement | null | undefined,
    amount: number
): void {
    if (amount <= 0) return;
    if (!fromEl || !toEl || isReducedMotion()) {
        pulseBalance(toEl);
        return;
    }
    const hud = document.getElementById("arena-hud");
    if (!hud) {
        pulseBalance(toEl);
        return;
    }
    const from = fromEl.getBoundingClientRect();
    const to = toEl.getBoundingClientRect();
    const hudRect = hud.getBoundingClientRect();
    if (!from.width || !to.width) {
        pulseBalance(toEl);
        return;
    }

    const startX = from.left + from.width * 0.5 - hudRect.left;
    const startY = from.top + from.height * 0.5 - hudRect.top;
    const dx = to.left + to.width * 0.5 - hudRect.left - startX;
    const dy = to.top + to.height * 0.5 - hudRect.top - startY;

    const badge = withIcon(el("div", "ct-alloy-fly ol-thin", { "aria-hidden": "true" }, [`+${amount}`]), ICONS.alloy);
    badge.style.left = `${Math.round(startX)}px`;
    badge.style.top = `${Math.round(startY)}px`;
    badge.style.setProperty("--fly-dx", `${Math.round(dx)}px`);
    badge.style.setProperty("--fly-dy", `${Math.round(dy)}px`);
    hud.append(badge);

    window.setTimeout(() => {
        badge.remove();
        pulseBalance(toEl);
    }, 240);
}
