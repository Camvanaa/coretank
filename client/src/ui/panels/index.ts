import type { SquadZone } from "../../../../shared/src/squad";
import { refreshAccount } from "../../account";
import { openOverlay, type Overlay } from "../overlay";
import { BagPanel } from "./bag";
import { BestiaryPanel, type BookTab } from "./bestiary";
import { ForgePanel, type ForgeTab } from "./forge";
import type { Panel, PanelHost, PanelId } from "./frame";
import { ShopPanel } from "./shop";

export type { PanelId } from "./frame";
export type { BookTab } from "./bestiary";
export type { ForgeTab } from "./forge";

export interface PanelContext extends Omit<PanelHost, "close"> {
    /** Where the player is, for the bestiary. */
    readonly zone: SquadZone | null;
    readonly tab?: BookTab | ForgeTab;
}

let open: { panel: Panel; overlay: Overlay; context: PanelContext } | null = null;

export function openPanelId(): PanelId | null {
    return open?.panel.id ?? null;
}

export function closePanel(): void {
    open?.overlay.close();
}

/** Shows a panel at once with the account the page already has; what the server knows better follows. One at a time. */
export function openPanel(id: PanelId, context: PanelContext): void {
    closePanel();
    const host: PanelHost = { live: context.live, submit: context.submit, openHangar: context.openHangar, close: closePanel };
    const forgeTab = context.tab === "craft" || context.tab === "absorb" || context.tab === "convert" ? context.tab : undefined;
    const bookTab = context.tab === "mobs" || context.tab === "lore" || context.tab === "elements" ? context.tab : undefined;
    const panel = id === "bag" ? new BagPanel(host)
        : id === "craft" ? new ForgePanel(host, forgeTab)
        : id === "shop" ? new ShopPanel(host)
        : new BestiaryPanel(host, context.zone, bookTab);
    // Docked also on the home page: the buttons beside it go on working
    const overlay = openOverlay({
        root: panel.root,
        docked: true,
        onEscape: () => panel.escape(),
        onClose: () => {
            open = null;
            panel.closed();
        },
    });
    open = { panel, overlay, context };
    panel.sync();
    panel.opened();
    // Without an answer the panel keeps what it has, and the next action reports the problem
    refreshAccount().catch(() => {});
}

/** Every frame: an open panel follows the account. */
export function syncPanel(): void {
    open?.panel.sync();
}

/** After a change of language. */
export function refreshPanelLocale(): void {
    if (!open) return;
    const tab = open.panel instanceof BestiaryPanel
        ? open.panel.activeTab
        : open.panel instanceof ForgePanel
          ? open.panel.activeTab
          : open.context.tab;
    openPanel(open.panel.id, { ...open.context, tab });
}
