import type { Account } from "../../../../shared/src/account";
import type { Rarity, WeaponId } from "../../../../shared/src";
import { account, errorText, type AccountResult } from "../../account";
import { t, type MessageKey } from "../../i18n";
import { closeButton, el, isTouch, setShown, setText } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { icon } from "../home/parts";
import { releaseCellLabels } from "../components/cellLabel";
import { Tooltip } from "./tooltip";

export type PanelId = "bag" | "craft" | "etch" | "shop" | "book" | "lore" | "account" | "changelog";
export type PanelSlideOrigin = "left" | "bottom";

/** Top-row buttons slide out from the left edge; bottom-left column buttons slide up from the bottom edge. */
export function panelSlideOrigin(id: PanelId): PanelSlideOrigin {
    return id === "bag" || id === "craft" || id === "etch" ? "bottom" : "left";
}

/** Compact white search input with an inline magnifying-glass icon. */
export function createSearchField(input: HTMLInputElement): HTMLElement {
    return el("label", "pn-search-wrap", {}, [icon(SILHOUETTES.search, "pn-search-ico"), input]);
}

export interface PanelHost {
    /** In a match: the panel stands beside the buttons and the game goes on next to it. */
    readonly live: boolean;
    readonly playerName?: () => string;
    submit(action: string, body: object): Promise<AccountResult>;
    /** The weapon tab of the hangar, on this barrel. */
    openHangar(kind: WeaponId, rarity: Rarity, instanceId?: string): void;
    /** Opens the Program Editor for an owned programmable barrel. */
    openProgramEditor?(barrelId: string): void;
    close(): void;
}

const NOTE_MS = 4000;

/** What every corner/column panel shares: a flat face in its button's colour, title, ×, scrolling and tooltip. */
export abstract class Panel {
    public readonly root: HTMLElement;
    public readonly slide: PanelSlideOrigin;
    protected readonly face: HTMLElement;
    protected readonly title = el("h2", "pn-title ol");
    protected readonly head: HTMLElement;
    /** Everything under the title. */
    protected readonly body = el("div", "pn-body");
    protected readonly tip: Tooltip;
    private readonly note = el("div", "pn-note ol-thin", { role: "alert", hidden: true });
    private noteTimer = 0;
    private seen: Account | undefined;
    protected busy = false;

    public constructor(public readonly id: PanelId, protected readonly host: PanelHost, titleKey: MessageKey) {
        this.slide = panelSlideOrigin(id);
        setText(this.title, t(titleKey));
        this.head = el("header", "pn-head", {}, [this.title, closeButton(`panel-close ${id}-close`, () => host.close())]);
        this.face = el("div", `pn is-${id} is-from-${this.slide}`, {}, [this.head, this.body, this.note]);
        this.root = el("section", `pn-host is-docked is-${this.slide}-dock${host.live ? " is-live" : " is-lobby"}`, {
            id: `${id}-panel`,
            role: "dialog",
            "aria-modal": "false",
            "aria-label": t(titleKey),
        }, [this.face]);
        this.tip = new Tooltip(this.face, () => {
            const { left, width } = this.root.getBoundingClientRect();
            // The own tank is always in the middle of the screen (#110)
            return host.live ? left + width / 2 - 52 : left + width - 8;
        });
        this.root.append(this.tip.root);
        // Whatever scrolls away from under the pointer or the finger is no longer what the tooltip is about (keep pinned tips intact)
        this.face.addEventListener("scroll", () => { if (!this.tip.isPinned) this.tip.hide(); }, { capture: true, passive: true });
        // A pinned one goes with a press beside the cells, or on itself on touch
        this.face.addEventListener("pointerdown", ({ target, button }) => {
            if (button === 0 && this.tip.isPinned && !(target instanceof Element && target.closest(".pn-scroll, .ct-kw-sidecar, .ct-kw-cascade"))) {
                this.tip.hide();
            }
        });
        this.tip.root.addEventListener("click", ({ target }) => {
            if (isTouch() && !(target instanceof Element && target.closest("button, .ct-kw"))) this.tip.hide();
        });
    }

    /** Every frame: draws the account again when it is another one. */
    public sync(): void {
        if (account === this.seen || !account) return;
        this.seen = account;
        this.update(account);
    }

    /** Records an account snapshot already applied directly by a subclass so `sync()` does not re-apply it next frame. */
    protected markAccountSeen(snapshot: Account): void {
        this.seen = snapshot;
    }

    protected abstract update(account: Account): void;

    /** Escape: true when it closed something in the panel instead of the panel. */
    public escape(): boolean {
        if (!this.tip.isPinned) return false;
        this.tip.hide();
        return true;
    }

    /** When it has been put on the page. */
    public opened(): void {}

    /** Optional snapshot of transient UI state (scroll, search, selection) for return-to-origin restoration. */
    public captureState?(): unknown;

    /** Restores a snapshot returned by `captureState()`. */
    public restoreState?(state: unknown): void;

    public closed(): void {
        this.tip.hide();
        releaseCellLabels(this.root);
        window.clearTimeout(this.noteTimer);
    }

    protected say(error: unknown): void {
        setText(this.note, errorText(error));
        setShown(this.note, true);
        window.clearTimeout(this.noteTimer);
        this.noteTimer = window.setTimeout(() => setShown(this.note, false), NOTE_MS);
    }

    /** One request at a time; null when it was refused, which the panel then says. */
    protected async submit(action: string, body: object) {
        if (this.busy) return null;
        this.busy = true;
        setShown(this.note, false);
        try {
            return await this.host.submit(action, body);
        } catch (error) {
            this.say(error);
            return null;
        } finally {
            this.busy = false;
        }
    }

    /** Shows the tooltip for the cells `find` knows: under the mouse, and where the keyboard is. */
    protected describe(area: HTMLElement, find: (target: Element) => Element | null, content: (cell: HTMLElement) => Node[] | null, over = false): void {
        const show = (target: EventTarget | null) => {
            if (this.tip.isPinned || !(target instanceof Element)) return;
            const cell = find(target);
            if (cell instanceof HTMLElement && this.tip.isAbout(cell)) {
                this.tip.cancelHide();
                return;
            }
            const nodes = cell instanceof HTMLElement ? content(cell) : null;
            if (nodes) this.tip.show(cell!, nodes, { over });
            else this.tip.hide();
        };
        area.addEventListener("pointerover", (e) => { if (e.pointerType === "mouse" && !isTouch()) show(e.target); });
        area.addEventListener("pointerleave", () => { if (!this.tip.isPinned) this.tip.hide(); });
        area.addEventListener("contextmenu", (e) => {
            if (isTouch() || !(e.target instanceof Element)) return;
            const cell = find(e.target);
            if (!(cell instanceof HTMLElement)) return;
            e.preventDefault();
            if (this.tip.isPinned && this.tip.isAbout(cell)) {
                this.tip.hide();
                return;
            }
            const nodes = content(cell);
            if (nodes) this.tip.show(cell, nodes, { over, pin: true });
        });
        area.addEventListener("focusin", (e) => { if (e.target instanceof Element && e.target.matches(":focus-visible")) show(e.target); });
        area.addEventListener("focusout", () => { if (!this.tip.isPinned) this.tip.hide(); });
    }
}
