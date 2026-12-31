import { el, isTouch, setShown, toggleClass } from "../arena/dom";
import { KeywordSidecar, registerLockableTooltip } from "../components/keywordText";

const GAP = 8;
const LEAVE_GRACE_MS = 160;

/**
 * The one dark note of a panel, about the cell that is pointed at. It stands beside the panel, or beside the cell where
 * there is no room or `over` asks for it. On a touch screen it lies at the foot of the panel until something else is tapped.
 */
export class Tooltip {
    public readonly root = el("div", "pn-tip", { role: "status", hidden: true });
    private readonly sidecar = new KeywordSidecar();
    private anchor: Element | null = null;
    private pinned = false;
    private lastOver = false;
    private tipHovered = false;
    private hideTimer = 0;

    /** `limit` is how far right it may reach in CSS pixels: in a match not to the own tank. */
    public constructor(private readonly face: HTMLElement, private readonly limit: () => number) {
        this.root.addEventListener("pointerenter", () => {
            this.tipHovered = true;
            this.cancelHide();
        });
        this.root.addEventListener("pointerleave", () => {
            this.tipHovered = false;
            if (!this.pinned) this.scheduleHide();
        });
        this.sidecar.setHoverHooks(
            () => this.cancelHide(),
            () => {
                if (!this.pinned) this.scheduleHide();
            },
        );
        this.sidecar.root.addEventListener("kw-cascade-closed", () => {
            if (!this.pinned && !this.tipHovered && !this.sidecar.isHovered) this.scheduleHide(80);
        });
        registerLockableTooltip({
            isVisible: () => !this.root.hidden,
            isPinned: () => this.pinned,
            togglePin: () => {
                if (this.pinned) this.hide();
                else if (!this.root.hidden) this.setPinned(true);
            },
            unpin: () => this.hide(),
            contains: (target) =>
                target instanceof Node &&
                (this.root.contains(target) ||
                    this.sidecar.root.contains(target) ||
                    Boolean(this.anchor && this.anchor.contains(target))),
        });
    }

    public get isPinned(): boolean {
        return this.pinned;
    }

    public setPinned(pin: boolean): void {
        this.cancelHide();
        this.pinned = pin;
        toggleClass(this.root, "is-pinned", pin);
        this.sidecar.setPinned(pin);
    }

    public isAbout(anchor: Element): boolean {
        return this.anchor === anchor;
    }

    public getAnchor(): Element | null {
        return this.anchor;
    }

    public isVisible(): boolean {
        return !this.root.hidden && this.anchor !== null;
    }

    /** Updates tooltip contents in place without dropping the current anchor or pinned lock. */
    public refreshContent(content: Node[]): void {
        if (!this.anchor || this.root.hidden) return;
        this.root.replaceChildren(...content);
        this.place(this.lastOver);
        this.sidecar.setPinned(this.pinned);
    }

    public cancelHide(): void {
        if (this.hideTimer) {
            window.clearTimeout(this.hideTimer);
            this.hideTimer = 0;
        }
    }

    /** Delay hiding briefly so the pointer can glide across the 8px gap into the sidecar glossary box. */
    public scheduleHide(delayMs = LEAVE_GRACE_MS): void {
        this.cancelHide();
        this.hideTimer = window.setTimeout(() => {
            this.hideTimer = 0;
            if (this.pinned || this.tipHovered || this.sidecar.isHovered) return;
            this.hide();
        }, delayMs);
    }

    public show(anchor: Element, content: Node[], { over = false, pin = false } = {}): void {
        this.cancelHide();
        this.anchor = anchor;
        this.pinned = pin;
        this.lastOver = over;
        if (!this.sidecar.root.parentElement && this.root.parentElement) {
            this.root.parentElement.append(this.sidecar.root);
        }
        this.root.replaceChildren(...content);
        toggleClass(this.root, "is-pinned", pin);
        setShown(this.root, true);
        this.place(over);
        this.sidecar.setPinned(pin);
    }

    public hide(): void {
        this.cancelHide();
        this.anchor = null;
        this.pinned = false;
        this.tipHovered = false;
        setShown(this.root, false);
        this.sidecar.hide();
    }

    private place(over: boolean): void {
        const { root, face } = this;
        const sheet = isTouch();
        const host = root.parentElement!.getBoundingClientRect();
        const panel = face.getBoundingClientRect();
        const cell = sheet ? null : this.anchor!.getBoundingClientRect();
        const limit = sheet ? 0 : this.limit();
        toggleClass(root, "is-sheet", sheet);
        const nextWidth = sheet ? `${panel.width - 2 * GAP}px` : "";
        const maxRatio = window.innerHeight <= 520 ? 0.48 : 0.72;
        const nextMaxH = sheet ? `${Math.round(panel.height * maxRatio)}px` : "";
        if (root.style.width !== nextWidth) root.style.width = nextWidth;
        if (root.style.maxHeight !== nextMaxH) root.style.maxHeight = nextMaxH;
        const { offsetWidth: width, offsetHeight: height } = root;
        let x = panel.left + GAP;
        let y = panel.bottom - GAP - height;
        if (cell) {
            x = panel.right + GAP;
            if (over || x + width > limit) x = cell.right + GAP;
            if (x + width > limit) x = cell.left - GAP - width;
            x = Math.max(host.left + GAP, x);
            y = Math.max(host.top + GAP, Math.min(cell.top, host.bottom - GAP - height));
        }
        root.style.left = `${Math.round(x - host.left)}px`;
        root.style.top = `${Math.round(y - host.top)}px`;
        this.sidecar.sync(root, {
            hostRect: host,
            sheet,
            minLeft: host.left + GAP,
            maxRight: Math.max(limit, host.right - GAP),
            avoidRect: cell,
            nestedDir: "right",
        });
    }
}
