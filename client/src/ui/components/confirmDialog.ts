import { el, setShown, setText } from "../arena/dom";
import { button } from "../home/parts";
import { openOverlay } from "../overlay";

const DIALOG_EXIT_MS = 105;

/** Asks before something that cannot be undone or costs currency. Escape, scrim click and the grey button all cancel. */
export function confirmDialog(
    text: { title: string; text: string; ok: string; cancel: string; tone?: "danger" | "primary"; body?: readonly Node[] },
    run: () => void
): void {
    const cancel = button("ab ab-gray", () => dialog.close(), [text.cancel]);
    const okTone = text.tone === "primary" ? "ab-green" : "ab-red";
    const ok = button(`ab ${okTone}`, () => {
        dialog.close();
        run();
    }, [text.ok]);
    const cardChildren: Node[] = [el("h2", "ol", {}, [text.title])];
    if (text.text) cardChildren.push(el("p", "", {}, [text.text]));
    if (text.body?.length) cardChildren.push(el("div", "ct-dialog-body", {}, [...text.body]));
    cardChildren.push(el("div", "ct-dialog-actions", {}, [cancel, ok]));
    const root = el("section", "ct-dialog", { role: "alertdialog", "aria-modal": "true", "aria-label": text.title }, [
        el("div", "ap ct-dialog-card", {}, cardChildren),
    ]);
    root.addEventListener("pointerdown", (e) => {
        if (e.target === root) dialog.close();
    });
    const dialog = openOverlay({
        root,
        exitMs: DIALOG_EXIT_MS,
        onBeforeRemove: () => {
            root.classList.remove("is-open");
            root.classList.add("is-closing");
        },
    });
    void root.offsetWidth;
    root.classList.add("is-open");
    cancel.focus({ preventScroll: true });
}

export interface UnsavedConfirmOptions {
    readonly title: string;
    readonly text: string;
    readonly saveLabel: string;
    readonly discardLabel: string;
    readonly keepLabel: string;
    /** Non-empty reason when saving is currently impossible (invalid loadout/program). */
    readonly saveDisabledReason?: string;
    /** Resolves true when saved and ready to proceed, or returns an error string / false to stay open. */
    readonly onSave: () => boolean | string | Promise<boolean | string>;
    readonly onDiscard: () => void;
    readonly onKeep?: () => void;
}

/** Unified 3-action unsaved confirmation dialog shared by Hangar and Spell Editor. */
export function confirmUnsavedDialog(options: UnsavedConfirmOptions): void {
    let busy = false;
    let settled = false;

    const reasonEl = el("p", "ct-dialog-reason ol-thin", { role: "alert", hidden: !options.saveDisabledReason }, [
        options.saveDisabledReason ?? "",
    ]);

    const keepBtn = button("ab ab-gray", () => {
        if (busy) return;
        settled = true;
        dialog.close();
        options.onKeep?.();
    }, [options.keepLabel]);

    const discardBtn = button("ab ab-red", () => {
        if (busy) return;
        settled = true;
        dialog.close();
        options.onDiscard();
    }, [options.discardLabel]);

    const saveBtn = button("ab ab-green", () => {
        if (busy || saveBtn.disabled) return;
        busy = true;
        saveBtn.disabled = true;
        discardBtn.disabled = true;
        keepBtn.disabled = true;
        void Promise.resolve(options.onSave())
            .then((res) => {
                if (res === true) {
                    settled = true;
                    dialog.close();
                    return;
                }
                busy = false;
                discardBtn.disabled = false;
                keepBtn.disabled = false;
                saveBtn.disabled = Boolean(options.saveDisabledReason);
                if (typeof res === "string" && res) {
                    setText(reasonEl, res);
                    setShown(reasonEl, true);
                }
            })
            .catch(() => {
                busy = false;
                discardBtn.disabled = false;
                keepBtn.disabled = false;
                saveBtn.disabled = Boolean(options.saveDisabledReason);
            });
    }, [options.saveLabel]);
    if (options.saveDisabledReason) {
        saveBtn.disabled = true;
        saveBtn.title = options.saveDisabledReason;
    }

    const root = el("section", "ct-dialog", { role: "alertdialog", "aria-modal": "true", "aria-label": options.title }, [
        el("div", "ap ct-dialog-card ct-dialog-unsaved", {}, [
            el("h2", "ol", {}, [options.title]),
            el("p", "", {}, [options.text]),
            reasonEl,
            el("div", "ct-dialog-actions", {}, [keepBtn, discardBtn, saveBtn]),
        ]),
    ]);
    root.addEventListener("pointerdown", (e) => {
        if (e.target === root && !busy) dialog.close();
    });
    const dialog = openOverlay({
        root,
        exitMs: DIALOG_EXIT_MS,
        onEscape: () => busy,
        onBeforeRemove: () => {
            root.classList.remove("is-open");
            root.classList.add("is-closing");
        },
        onClose: () => {
            if (!settled) options.onKeep?.();
        },
    });
    void root.offsetWidth;
    root.classList.add("is-open");
    keepBtn.focus({ preventScroll: true });
}
