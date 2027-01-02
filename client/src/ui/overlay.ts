export interface OverlayOptions {
    readonly root: HTMLElement;
    /** A docked panel stands beside the running game and takes no key but Escape. */
    readonly docked?: boolean;
    /** Only its own controls close it: no death, zone change or lost connection does. */
    readonly sticky?: boolean;
    /** Hides lower overlays while open (preserving their DOM & scroll) and shares a single scrim with lower modals. */
    readonly coversBelow?: boolean;
    /** Visual retract duration in ms after logical close (0ms input release, pure visual exit). */
    readonly exitMs?: number;
    /** Runs right when a timed visual exit begins so CSS can trigger its fast retract transition. */
    readonly onBeforeRemove?: () => void;
    /** Runs on non-Escape keydown when this overlay is topmost and the console is closed. */
    readonly onKeyDown?: (e: KeyboardEvent) => void;
    /** Runs on Escape first; true when it closed something inside instead of the overlay. */
    readonly onEscape?: () => boolean;
    readonly onClose?: () => void;
}

export interface Overlay {
    readonly root: HTMLElement;
    readonly docked: boolean;
    close(instant?: boolean): void;
}

const stack: { overlay: Overlay; options: OverlayOptions }[] = [];
const listeners = new Set<() => void>();
const pendingExits = new WeakMap<HTMLElement, () => void>();

export function isInstantMotion(): boolean {
    if (typeof document !== "undefined" && document.documentElement.dataset.motion === "off") return true;
    return typeof window !== "undefined" && typeof window.matchMedia === "function"
        && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Called after any overlay has opened or closed. */
export function onOverlayChange(fn: () => void): void {
    listeners.add(fn);
}

/** Whether something covers the whole page. */
export function isModalOpen(): boolean {
    return stack.some(({ overlay }) => !overlay.docked);
}

/** True when `overlay` is currently the topmost entry on the stack. */
export function isTopOverlay(overlay: Overlay | null | undefined): boolean {
    return Boolean(overlay) && stack.length > 0 && stack[stack.length - 1].overlay === overlay;
}

/** Immediately closes every open overlay but the sticky ones from top to bottom (e.g. death, zone change, disconnect). */
export function closeAllOverlays(): void {
    for (const { overlay, options } of [...stack].reverse()) {
        if (!options.sticky) overlay.close(true);
    }
}

function syncStackVisibility(): void {
    let topCoverIdx = -1;
    let topModalIdx = -1;
    let firstModalIdx = -1;
    for (let i = 0; i < stack.length; i++) {
        const { overlay, options } = stack[i];
        if (!overlay.docked) {
            if (firstModalIdx < 0) firstModalIdx = i;
            topModalIdx = i;
        }
        if (options.coversBelow) topCoverIdx = i;
    }
    for (let i = 0; i < stack.length; i++) {
        const { overlay, options } = stack[i];
        const { root } = overlay;
        const covered = topCoverIdx >= 0 && i < topCoverIdx;
        if (covered) root.dataset.overlayCovered = "1";
        else delete root.dataset.overlayCovered;
        const stacked = Boolean(options.coversBelow) && !overlay.docked && firstModalIdx >= 0 && i > firstModalIdx;
        if (stacked) root.dataset.overlayStacked = "1";
        else delete root.dataset.overlayStacked;
        root.inert = covered || (topModalIdx >= 0 && i < topModalIdx);
    }
}

/** Only the overlay opened last gets the keys. */
function onKeyDown(e: KeyboardEvent): void {
    const top = stack[stack.length - 1];
    if (!top || e.isComposing || e.keyCode === 229) return;
    const consoleRoot = document.getElementById("nativeConsole");
    if (consoleRoot && !consoleRoot.hidden) return;
    if (e.key === "Escape" || e.code === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!top.options.onEscape?.()) top.overlay.close();
        return;
    }
    top.options.onKeyDown?.(e);
    if (e.defaultPrevented) {
        e.stopPropagation();
        return;
    }
    // Shortcuts of the game or the home page must not work behind a full-screen overlay,
    // while events targeted inside the topmost overlay still reach its own focusable controls.
    const insideTop = e.target instanceof Node && top.overlay.root.contains(e.target);
    if (!top.overlay.docked && !insideTop && e.code !== "Home") e.stopPropagation();
}

/** Puts `root` over the game until it is closed: by its own controls through `close()`, or with Escape. */
export function openOverlay(options: OverlayOptions): Overlay {
    const { root, docked = false, exitMs = 0 } = options;
    const cancelPending = pendingExits.get(root);
    if (cancelPending) {
        cancelPending();
        pendingExits.delete(root);
    }
    root.inert = false;
    const stopBubble = (e: KeyboardEvent) => {
        if (e.code === "Home" || e.isComposing || e.keyCode === 229) return;
        const top = stack[stack.length - 1];
        if (top?.overlay === overlay && !overlay.docked) e.stopPropagation();
    };
    const overlay: Overlay = {
        root,
        docked,
        close: (instant = false) => {
            const index = stack.findIndex((entry) => entry.overlay === overlay);
            if (index < 0) return;
            stack.splice(index, 1);
            if (!docked) delete root.dataset.overlayModal;
            delete root.dataset.overlayCovered;
            root.removeEventListener("keydown", stopBubble);
            if (!stack.length) window.removeEventListener("keydown", onKeyDown, true);
            syncStackVisibility();
            const active = document.activeElement;
            if (active instanceof HTMLElement && root.contains(active)) active.blur();
            options.onClose?.();
            for (const fn of listeners) fn();
            if (!instant && exitMs > 0 && !isInstantMotion()) {
                root.inert = true;
                options.onBeforeRemove?.();
                let removed = false;
                const finish = () => {
                    if (removed) return;
                    removed = true;
                    pendingExits.delete(root);
                    delete root.dataset.overlayStacked;
                    root.remove();
                };
                const timer = window.setTimeout(finish, exitMs);
                pendingExits.set(root, () => {
                    removed = true;
                    window.clearTimeout(timer);
                });
            } else {
                delete root.dataset.overlayStacked;
                root.remove();
            }
        },
    };
    if (!stack.length) window.addEventListener("keydown", onKeyDown, true);
    if (!docked) root.dataset.overlayModal = "1";
    stack.push({ overlay, options });
    root.addEventListener("keydown", stopBubble);
    const host = document.querySelector("#arena-hud") ?? document.body;
    if (root.parentElement !== host) host.append(root);
    syncStackVisibility();
    for (const fn of listeners) fn();
    return overlay;
}
