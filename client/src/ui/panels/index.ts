import type { SquadZone } from "../../../../shared/src/squad";
import { refreshAccount } from "../../account";
import { openOverlay, type Overlay } from "../overlay";
import { AccountPanel } from "./accountPanel";
import { BagPanel } from "./bag";
import { BestiaryPanel, type BookTab } from "./bestiary";
import { ChangelogPanel } from "./changelog";
import { ForgePanel, type ForgeTab } from "./forge";
import type { Panel, PanelHost, PanelId } from "./frame";
import { LorePanel } from "./lore";
import { ShopPanel } from "./shop";

export type { PanelId } from "./frame";
export type { BookTab } from "./bestiary";
export type { ForgeTab } from "./forge";

export interface PanelContext extends Omit<PanelHost, "close"> {
    /** Where the player is, for the bestiary and lore panels. */
    readonly zone: SquadZone | null;
    readonly tab?: BookTab | ForgeTab;
}

const PANEL_EXIT_MS = 105;

let open: { panel: Panel; overlay: Overlay; context: PanelContext } | null = null;

export function openPanelId(): PanelId | null {
    return open?.panel.id ?? null;
}

export function closePanel(): void {
    open?.overlay.close();
}

/** Shows a panel at once with the account the page already has; what the server knows better follows. One at a time. */
export function openPanel(rawId: PanelId, context: PanelContext): void {
    const id: PanelId = rawId === "book" && context.tab === "lore" ? "lore" : rawId;
    closePanel();
    const host: PanelHost = {
        live: context.live,
        playerName: context.playerName,
        submit: context.submit,
        openHangar: context.openHangar,
        close: closePanel,
    };
    const forgeTab = context.tab === "craft" || context.tab === "absorb" || context.tab === "convert" ? context.tab : undefined;
    const bookTab = context.tab === "mobs" || context.tab === "elements" ? context.tab : undefined;
    const panel: Panel = id === "bag" ? new BagPanel(host)
        : id === "craft" ? new ForgePanel(host, forgeTab)
        : id === "shop" ? new ShopPanel(host)
        : id === "lore" ? new LorePanel(host, context.zone)
        : id === "account" ? new AccountPanel(host)
        : id === "changelog" ? new ChangelogPanel(host)
        : new BestiaryPanel(host, context.zone, bookTab);
    // Docked on both Home and In-Game: corner/column buttons beside it remain clickable, and closing zips back in ~95ms.
    const overlay = openOverlay({
        root: panel.root,
        docked: true,
        exitMs: PANEL_EXIT_MS,
        onBeforeRemove: () => {
            panel.root.classList.remove("is-open");
            panel.root.classList.add("is-closing");
        },
        onEscape: () => panel.escape(),
        onClose: () => {
            if (open?.panel === panel) open = null;
            panel.closed();
        },
    });
    open = { panel, overlay, context };
    panel.sync();
    panel.opened();
    void panel.root.offsetWidth;
    panel.root.classList.add("is-open");
    if (id !== "changelog") {
        refreshAccount().catch(() => {});
    }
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
