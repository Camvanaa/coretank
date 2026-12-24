import { LOST_HEALTH, POISON_HEALTH, type HealthParts } from "../../render/health";
import { el, setStyle, toggleClass } from "../arena/dom";

/**
 * The filled part of a progress bar; `root` fills the track it is put in. Both ends stay round at any length, because the
 * stylesheet (`.bar`) cuts a pill out of the fill instead of scaling it. A change repaints the bar and never lays it out.
 */
export class BarFill {
    private readonly fill = el("i");
    public readonly root = el("i", "bar", {}, [this.fill]);

    public constructor(ratio = 0, color = "") {
        this.set(ratio, color);
    }

    /** `ratio` is cut to [0, 1]; without a colour the bar keeps the one it has or inherits `--c`. */
    public set(ratio: number, color = ""): void {
        const value = Math.max(0, Math.min(1, ratio || 0));
        setStyle(this.fill, "--v", value.toFixed(4));
        toggleClass(this.fill, "is-empty", value <= 0);
        if (color) setStyle(this.root, "--c", color);
    }
}

/** Health already moves with the world tween. Paint the segments together, without a second CSS transition. */
export class HealthFill {
    public readonly root = el("i", "health-fill");

    public constructor() {
        setStyle(this.root, "--poison", POISON_HEALTH);
        setStyle(this.root, "--lost", LOST_HEALTH);
    }

    public set({ health, safe, remainder }: HealthParts, color: string): void {
        setStyle(this.root, "--c", color);
        setStyle(this.root, "--safe", `${(safe * 100).toFixed(3)}%`);
        setStyle(this.root, "--health", `${(health * 100).toFixed(3)}%`);
        setStyle(this.root, "--remainder", `${(remainder * 100).toFixed(3)}%`);
    }
}
