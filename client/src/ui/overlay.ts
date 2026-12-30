export interface OverlayOptions {
    readonly root: HTMLElement;
    /** A docked panel stands beside the running game and takes no key but Escape. */
    readonly docked?: boolean;
    /** Visual retract duration in ms after logical close (0ms input release, pure visual exit). */
    readonly exitMs?: number;
    /** Runs right when a timed visual exit begins so CSS can trigger its fast retract transition. */
    readonly onBeforeRemove?: () => void;
    /** Runs on Escape first; true when it closed something inside instead of the overlay. */
    readonly onEscape?: () => boolean;
    readonly onClose?: () => void;
}

export interface Overlay {
    readonly root: HTMLElement;
    readonly docked: boolean;
    close(): void;
}

const stack: { overlay: Overlay; options: OverlayOptions }[] = [];
const listeners = new Set<() => void>();

function isInstantMotion(): boolean {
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
    // Shortcuts of the game or the home page must not work behind a full-screen overlay,
    // while events targeted inside the topmost overlay still reach its own focusable controls.
    const insideTop = e.target instanceof Node && top.overlay.root.contains(e.target);
    if (!top.overlay.docked && !insideTop && e.code !== "Home") e.stopPropagation();
}

/** Puts `root` over the game until it is closed: by its own controls through `close()`, or with Escape. */
export function openOverlay(options: OverlayOptions): Overlay {
    const { root, docked = false, exitMs = 0 } = options;
    const stopBubble = (e: KeyboardEvent) => {
        if (e.code === "Home" || e.isComposing || e.keyCode === 229) return;
        const top = stack[stack.length - 1];
        if (top?.overlay === overlay && !overlay.docked) e.stopPropagation();
    };
    const overlay: Overlay = {
        root,
        docked,
        close: () => {
            const index = stack.findIndex((entry) => entry.overlay === overlay);
            if (index < 0) return;
            stack.splice(index, 1);
            root.removeEventListener("keydown", stopBubble);
            if (!stack.length) window.removeEventListener("keydown", onKeyDown, true);
            const active = document.activeElement;
            if (active instanceof HTMLElement && root.contains(active)) active.blur();
            options.onClose?.();
            for (const fn of listeners) fn();
            if (exitMs > 0 && !isInstantMotion()) {
                root.inert = true;
                options.onBeforeRemove?.();
                let removed = false;
                const finish = () => {
                    if (removed) return;
                    removed = true;
                    root.remove();
                };
                window.setTimeout(finish, exitMs);
            } else {
                root.remove();
            }
        },
    };
    if (!stack.length) window.addEventListener("keydown", onKeyDown, true);
    stack.push({ overlay, options });
    root.addEventListener("keydown", stopBubble);
    (document.querySelector("#arena-hud") ?? document.body).append(root);
    for (const fn of listeners) fn();
    return overlay;
}
