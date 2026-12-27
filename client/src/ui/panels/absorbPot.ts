import type { Rarity, WeaponId } from "../../../../shared/src";
import { el, toggleClass } from "../arena/dom";
import { isReducedMotion } from "../components/alloyFly";
import { createBarrelCell, setCellCount } from "../components/barrelCell";

/** In slots, as the ring for crafting: one stack lies in the middle, several stand around it, more of them further out. */
const NEAR = 0.98;
const FAR = 1.6;
const ROOMY = 6;
/** More than this many are too small for their numbers. */
const CROWD = 10;
const ALONE = 1.25;
/** As `pn-melt` in panels.css. */
const MELT_MS = 240;

export interface Stake {
    readonly kind: WeaponId;
    readonly rarity: Rarity;
    readonly count: number;
}

/** What is about to be melted. */
export class AbsorbPot {
    private readonly stacks = new Map<
        string,
        { place: HTMLElement; cell: HTMLElement; count: number; width: string; transform: string }
    >();
    private lastDisc = "";
    public readonly root = el("div", "pn-pot");

    /** `take`: a click on a stack takes all of it back. */
    public constructor(take: (kind: WeaponId, rarity: Rarity) => void) {
        this.root.addEventListener("click", ({ target }) => {
            const cell = target instanceof Element && target.closest<HTMLElement>("[data-stack]");
            if (cell) take(cell.dataset.stack as WeaponId, Number(cell.dataset.rarity) as Rarity);
        });
    }

    private setDisc(value: string): void {
        if (value === this.lastDisc) return;
        this.lastDisc = value;
        this.root.style.setProperty("--disc", value);
    }

    public show(stakes: readonly Stake[]): void {
        const wanted = new Set(stakes.map(({ kind, rarity }) => `${kind}:${rarity}`));
        for (const [key, { place }] of this.stacks) {
            if (wanted.has(key)) continue;
            place.remove();
            this.stacks.delete(key);
        }
        const n = stakes.length;
        const radius = n < 2 ? 0 : n <= ROOMY ? NEAR : FAR;
        // Side by side on their circle, and never larger than in florr's
        const size = n < 2 ? ALONE : Math.min(0.8, (2 * Math.PI * radius) / n * 0.92);
        toggleClass(this.root, "is-many", n > 1);
        toggleClass(this.root, "is-crowd", n > CROWD);
        this.setDisc(`${(n < 2 ? ALONE : 2 * radius + size + 0.3).toFixed(3)}em`);
        const widthStr = `${size.toFixed(3)}em`;
        stakes.forEach(({ kind, rarity, count }, i) => {
            const key = `${kind}:${rarity}`;
            let stack = this.stacks.get(key);
            if (!stack) {
                const cell = createBarrelCell({ kind, rarity, count, pressable: true, extraClass: "is-landing" });
                const place = el("div", "pn-stake", {}, [cell]);
                this.root.append(place);
                this.stacks.set(key, stack = { place, cell, count, width: "", transform: "" });
            }
            if (stack.count !== count) {
                stack.count = count;
                setCellCount(stack.cell, count);
            }
            const angle = -Math.PI / 2 + i * 2 * Math.PI / Math.max(1, n);
            const { style } = stack.place;
            if (stack.width !== widthStr) {
                stack.width = widthStr;
                style.width = widthStr;
            }
            const transform = `translate3d(calc(-50% + ${(Math.cos(angle) * radius).toFixed(3)}em), calc(-50% + ${(Math.sin(angle) * radius).toFixed(3)}em), 0)`;
            if (stack.transform !== transform) {
                stack.transform = transform;
                style.transform = transform;
            }
        });
    }

    /** Melted: everything shrinks to nothing where it stands. */
    public melt(): void {
        for (const { place, cell } of this.stacks.values()) {
            cell.classList.add("is-melting");
            window.setTimeout(() => place.remove(), isReducedMotion() ? 0 : MELT_MS);
        }
        this.stacks.clear();
        toggleClass(this.root, "is-many", false);
        this.setDisc(`${ALONE}em`);
    }
}
