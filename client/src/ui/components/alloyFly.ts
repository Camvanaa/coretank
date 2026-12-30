import { formatAlloyAmount } from "../../../../shared/src";
import { el, withIcon } from "../arena/dom";
import { ICONS } from "../arena/icons";

let reducedMotionInit = false;
let reducedMotionMedia = false;
let reducedMotionAttrOff = false;
let reducedEffectsAttrOn = false;
let reducedMotionCached = false;
let reducedEffectsCached = false;
let boundRoot: HTMLElement | null = null;

function recomputeReducedMotion(): void {
    reducedMotionCached = reducedMotionAttrOff || reducedMotionMedia;
    reducedEffectsCached = reducedMotionCached || reducedEffectsAttrOn;
}

/** Syncs cached reduced-motion & reduced-combat-effects flags synchronously after dataset changes. */
export function syncReducedMotion(): void {
    if (typeof document !== "undefined" && document.documentElement) {
        const root = document.documentElement;
        reducedMotionAttrOff = root.dataset.motion === "off";
        reducedEffectsAttrOn = root.dataset.reduceEffects === "on";
        if (boundRoot !== root && typeof MutationObserver !== "undefined") {
            boundRoot = root;
            new MutationObserver(() => {
                reducedMotionAttrOff = root.dataset.motion === "off";
                reducedEffectsAttrOn = root.dataset.reduceEffects === "on";
                recomputeReducedMotion();
            }).observe(root, { attributes: true, attributeFilter: ["data-motion", "data-reduce-effects"] });
        }
    }
    if (!reducedMotionInit) {
        reducedMotionInit = true;
        if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
            const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
            reducedMotionMedia = mql.matches;
            const onChange = (ev: MediaQueryListEvent) => {
                reducedMotionMedia = ev.matches;
                recomputeReducedMotion();
            };
            if (typeof mql.addEventListener === "function") mql.addEventListener("change", onChange);
            else if (typeof mql.addListener === "function") mql.addListener(onChange);
        }
    }
    recomputeReducedMotion();
}

export function isReducedMotion(): boolean {
    if (
        !reducedMotionInit ||
        (typeof document !== "undefined" && document.documentElement !== boundRoot)
    ) {
        syncReducedMotion();
    }
    return reducedMotionCached;
}

/** True when combat animations/flashes should be softened (either Reduce combat animations or UI motion off / OS reduced motion). */
export function isReducedEffects(): boolean {
    if (
        !reducedMotionInit ||
        (typeof document !== "undefined" && document.documentElement !== boundRoot)
    ) {
        syncReducedMotion();
    }
    return reducedEffectsCached;
}

export function pulseBalance(target: HTMLElement | null | undefined): void {
    if (!target || isReducedMotion()) return;
    target.classList.remove("is-alloy-bump");
    void target.offsetWidth;
    target.classList.add("is-alloy-bump");
    window.setTimeout(() => target.classList.remove("is-alloy-bump"), 260);
}

/** Fly a crisp "+N" currency badge from source to target balance (220ms, respects reduced motion). */
export function flyAlloyBadge(
    fromEl: HTMLElement | null | undefined,
    toEl: HTMLElement | null | undefined,
    amount: number,
    iconSvg: string = ICONS.alloy,
    extraClass = ""
): void {
    if (!(amount > 0)) return;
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

    const cls = `ct-alloy-fly ol-thin${extraClass ? ` ${extraClass}` : ""}`;
    const badge = withIcon(el("div", cls, { "aria-hidden": "true" }, [`+${formatAlloyAmount(amount)}`]), iconSvg);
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
