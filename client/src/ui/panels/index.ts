import type { SquadZone } from "../../../../shared/src/squad";
import { refreshAccount } from "../../account";
import { openOverlay, type Overlay } from "../overlay";
import { AccountPanel } from "./accountPanel";
import { BagPanel } from "./bag";
import { BestiaryPanel, type BookTab } from "./bestiary";
import { ChangelogPanel } from "./changelog";
import { EtchPanel, type EtchTab } from "./etchPanel";
import { ForgePanel, type ForgeTab } from "./forge";
import type { Panel, PanelHost, PanelId } from "./frame";
import { LorePanel } from "./lore";
import { ShopPanel } from "./shop";

export type { PanelId } from "./frame";
export type { BookTab } from "./bestiary";
export type { ForgeTab } from "./forge";
export type { EtchTab } from "./etchPanel";

export interface PanelContext extends Omit<PanelHost, "close"> {
    /** Where the player is, for the bestiary and lore panels. */
    readonly zone: SquadZone | null;
    readonly tab?: BookTab | ForgeTab | EtchTab;
    /** Runs only when the user closes this panel via × or Escape (not when replaced or dismissed by game state). */
    readonly onUserClose?: () => void;
    /** Optional saved UI state to restore immediately after mount (e.g. search and scroll position). */
    readonly restoreState?: unknown;
}

const PANEL_EXIT_MS = 105;

let open: { panel: Panel; overlay: Overlay; context: PanelContext } | null = null;
let suppressUserClose = false;

export function openPanelId(): PanelId | null {
    return open?.panel.id ?? null;
}

/** Captures transient UI state (such as search text and scroll position) of the currently open panel. */
export function captureOpenPanelState(): { id: PanelId; tab?: BookTab | ForgeTab | EtchTab; state?: unknown } | null {
    if (!open) return null;
    const tab = open.panel instanceof BestiaryPanel
        ? open.panel.activeTab
        : open.panel instanceof ForgePanel
          ? open.panel.activeTab
          : open.panel instanceof EtchPanel
            ? open.panel.activeTab
            : open.context.tab;
    return {
        id: open.panel.id,
        tab,
        state: open.panel.captureState?.(),
    };
}

export function closePanel(): void {
    if (!open) return;
    const prev = suppressUserClose;
    suppressUserClose = true;
    try {
        open.overlay.close();
    } finally {
        suppressUserClose = prev;
    }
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
        openProgramEditor: context.openProgramEditor,
        close: () => {
            open?.overlay.close();
        },
    };
    const forgeTab = context.tab === "craft" || context.tab === "absorb" || context.tab === "convert" ? context.tab : undefined;
    const bookTab = context.tab === "mobs" || context.tab === "elements" ? context.tab : undefined;
    const etchTab = context.tab === "etch" || context.tab === "barrels" || context.tab === "inscribe" ? context.tab : undefined;
    const panel: Panel = id === "bag" ? new BagPanel(host)
        : id === "craft" ? new ForgePanel(host, forgeTab)
        : id === "etch" ? new EtchPanel(host, etchTab)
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
            const wasOpen = open?.panel === panel;
            if (wasOpen) open = null;
            panel.closed();
            if (wasOpen && !suppressUserClose) {
                context.onUserClose?.();
            }
        },
    });
    open = { panel, overlay, context };
    panel.sync();
    if (context.restoreState !== undefined) {
        panel.restoreState?.(context.restoreState);
    }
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
    const snap = captureOpenPanelState();
    if (!snap) return;
    openPanel(snap.id, { ...open.context, tab: snap.tab, restoreState: snap.state });
}
