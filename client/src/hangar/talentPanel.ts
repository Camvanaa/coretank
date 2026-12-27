import { getLocale } from "../i18n";
import { onCanvasRecover } from "../render/canvasGuard";
import { el } from "../ui/arena/dom";
import { TalentTree, type TalentTreeActions, type TalentTreeState } from "../ui/components/talentTree";

let tree: TalentTree | null = null;
let lastState: TalentTreeState | null = null;
let current: TalentTreeActions;
let locale = "";

/** The one talent tree of the hangar. It outlives the redraws of its tab, so that a purchase can be seen moving. */
export function talentPanel(state: TalentTreeState, actions: TalentTreeActions): HTMLElement {
    current = actions;
    lastState = state;
    if (!tree) {
        const made = new TalentTree({
            buy: (ids) => current.buy(ids),
            remove: (ids) => current.remove(ids),
            reset: () => current.reset(),
            refusal: () => current.refusal?.() ?? null,
        });
        // Tab reaches the tree, the arrow keys move in it
        made.root.tabIndex = 0;
        const onKey = (e: KeyboardEvent) => {
            if (!made.handleKey(e)) return;
            e.preventDefault();
            e.stopPropagation();
        };
        made.root.addEventListener("keydown", onKey);
        made.root.addEventListener("keyup", onKey);
        onCanvasRecover(() => {
            if (tree && lastState && tree.root.isConnected) tree.update(lastState);
        });
        tree = made;
    }
    tree.update(state);
    if (locale !== getLocale()) {
        locale = getLocale();
        tree.applyLocale();
    }
    return el("section", "tt-panel", {}, [tree.root]);
}

/** Shows a sentence in the tree's information field, for example why nothing happened. */
export const sayInTree = (text: string): void => tree?.say(text);
