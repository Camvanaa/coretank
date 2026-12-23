import { el } from "../arena/dom";
import { button } from "../home/parts";
import { openOverlay } from "../overlay";

/** Asks before something that cannot be undone. Escape and the grey button both keep things as they are. */
export function confirmDialog(text: { title: string; text: string; ok: string; cancel: string }, run: () => void): void {
    const cancel = button("ab ab-gray", () => dialog.close(), [text.cancel]);
    const ok = button("ab ab-red", () => {
        dialog.close();
        run();
    }, [text.ok]);
    const root = el("section", "ct-dialog", { role: "alertdialog", "aria-modal": "true", "aria-label": text.title }, [
        el("div", "ap ct-dialog-card", {}, [
            el("h2", "ol", {}, [text.title]),
            el("p", "", {}, [text.text]),
            el("div", "ct-dialog-actions", {}, [cancel, ok]),
        ]),
    ]);
    const dialog = openOverlay({ root });
    cancel.focus({ preventScroll: true });
}
