export interface OverlayOptions {
    readonly root: HTMLElement;
    /** A docked panel stands beside the running game and takes no key but Escape. */
    readonly docked?: boolean;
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
    if (e.key === "Escape" || e.code === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!top.options.onEscape?.()) top.overlay.close();
        return;
    }
    // Shortcuts of the game or the home page must not work behind a full-screen overlay
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (!top.overlay.docked && !typing && e.code !== "Home") e.stopPropagation();
}

/** Puts `root` over the game until it is closed: by its own controls through `close()`, or with Escape. */
export function openOverlay(options: OverlayOptions): Overlay {
    const { root, docked = false } = options;
    const overlay: Overlay = {
        root,
        docked,
        close: () => {
            const index = stack.findIndex((entry) => entry.overlay === overlay);
            if (index < 0) return;
            stack.splice(index, 1);
            if (!stack.length) window.removeEventListener("keydown", onKeyDown, true);
            const active = document.activeElement;
            if (active instanceof HTMLElement && root.contains(active)) active.blur();
            root.remove();
            options.onClose?.();
            for (const fn of listeners) fn();
        },
    };
    if (!stack.length) window.addEventListener("keydown", onKeyDown, true);
    stack.push({ overlay, options });
    (document.querySelector("#arena-hud") ?? document.body).append(root);
    for (const fn of listeners) fn();
    return overlay;
}
