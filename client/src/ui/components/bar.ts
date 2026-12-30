import { LOST_HEALTH, POISON_HEALTH, type HealthParts } from "../../render/health";
import { el, setStyle, toggleClass } from "../arena/dom";

/**
 * The filled part of a progress bar; `root` fills the track it is put in. Both ends stay round at any length, because the
 * stylesheet (`.bar`) cuts a pill out of the fill instead of scaling it. A change repaints the bar and never lays it out.
 */
export class BarFill {
    private readonly fill = el("i");
    public readonly root: HTMLElement;
    private lastV = "";
    private lastColor = "";
    private lastEmpty: boolean | null = null;

    public constructor(ratio = 0, color = "", live = false) {
        this.root = el("i", live ? "bar is-live" : "bar", {}, [this.fill]);
        this.set(ratio, color);
    }

    /** `ratio` is cut to [0, 1]; without a colour the bar keeps the one it has or inherits `--c`. */
    public set(ratio: number, color = ""): void {
        const value = Math.max(0, Math.min(1, ratio || 0));
        const vStr = value.toFixed(4);
        if (vStr !== this.lastV) {
            this.lastV = vStr;
            setStyle(this.fill, "--v", vStr);
        }
        const empty = value <= 0;
        if (empty !== this.lastEmpty) {
            this.lastEmpty = empty;
            toggleClass(this.fill, "is-empty", empty);
        }
        if (color && color !== this.lastColor) {
            this.lastColor = color;
            setStyle(this.root, "--c", color);
        }
    }
}

/** Health already moves with the world tween. Paint the segments together, without a second CSS transition. */
export class HealthFill {
    public readonly root = el("i", "health-fill");
    private lastColor = "";
    private lastSafe = "";
    private lastHealth = "";
    private lastRemainder = "";

    public constructor() {
        setStyle(this.root, "--poison", POISON_HEALTH);
        setStyle(this.root, "--lost", LOST_HEALTH);
    }

    public set({ health, safe, remainder }: HealthParts, color: string): void {
        if (color !== this.lastColor) {
            this.lastColor = color;
            setStyle(this.root, "--c", color);
        }
        const s = `${(safe * 100).toFixed(3)}%`;
        if (s !== this.lastSafe) {
            this.lastSafe = s;
            setStyle(this.root, "--safe", s);
        }
        const h = `${(health * 100).toFixed(3)}%`;
        if (h !== this.lastHealth) {
            this.lastHealth = h;
            setStyle(this.root, "--health", h);
        }
        const r = `${(remainder * 100).toFixed(3)}%`;
        if (r !== this.lastRemainder) {
            this.lastRemainder = r;
            setStyle(this.root, "--remainder", r);
        }
    }
}
