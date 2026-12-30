import { el, isTouch, setShown, toggleClass } from "../arena/dom";

const GAP = 8;

/**
 * The one dark note of a panel, about the cell that is pointed at. It stands beside the panel, or beside the cell where
 * there is no room or `over` asks for it. On a touch screen it lies at the foot of the panel until something else is tapped.
 */
export class Tooltip {
    public readonly root = el("div", "pn-tip", { role: "status", hidden: true });
    private anchor: Element | null = null;
    private pinned = false;

    /** `limit` is how far right it may reach in CSS pixels: in a match not to the own tank. */
    public constructor(private readonly face: HTMLElement, private readonly limit: () => number) {}

    public get isPinned(): boolean {
        return this.pinned;
    }

    public isAbout(anchor: Element): boolean {
        return this.anchor === anchor;
    }

    public show(anchor: Element, content: Node[], { over = false, pin = false } = {}): void {
        this.anchor = anchor;
        this.pinned = pin;
        this.root.replaceChildren(...content);
        toggleClass(this.root, "is-pinned", pin);
        setShown(this.root, true);
        this.place(over);
    }

    public hide(): void {
        this.anchor = null;
        this.pinned = false;
        setShown(this.root, false);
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
    }
}
