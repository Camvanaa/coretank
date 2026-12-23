import { ECONOMY, type Rarity, type WeaponId } from "../../../../shared/src";
import type { CraftSummary } from "../../../../shared/src/account";
import { el } from "../arena/dom";
import { isReducedMotion } from "../components/alloyFly";
import { createBarrelCell, setCellCount } from "../components/barrelCell";

/*
 * The motions and times of the ring follow florrclone's client/ui/menu_crafting.cpp (AGPL-3.0), which measured them in
 * florr.io: how long a roll lasts, how the ring spins up and pulses, and where a failure stops.
 */
const SLOTS = ECONOMY.craft.cost;
/** Distances are in slots: 90 to 60 in florr.io. */
const RADIUS = 1.5;
const PULSE_DEPTH = 50 / 60;
const PULSE_RATE = 0.01;
/** Radians per second while it rolls. */
const SPIN = 30;
const SPIN_UP = 0.000603;
const SPIN_DOWN = 0.00632;
const EASE = 0.01339;
/** Milliseconds by the rarity crafted from; the last one also for all above. */
const ROLL_MS = [250, 750, 1500, 3000, 5000];
/** Each barrel of the next rarity already owned takes a tenth off, one of a still higher rarity takes everything. */
const HELD_CUT = 10;
/** As `pn-lost` in panels.css. */
const FLY_MS = 480;

export function rollTime(kind: WeaponId, rarity: Rarity, owned: (kind: WeaponId, rarity: number) => number): number {
    if (isReducedMotion()) return 0;
    for (let higher = rarity + 2; higher < ECONOMY.absorb.length; higher++) if (owned(kind, higher)) return 0;
    return ROLL_MS[Math.min(rarity, ROLL_MS.length - 1)] * Math.max(0, 1 - owned(kind, rarity + 1) / HELD_CUT);
}

interface Load {
    readonly kind: WeaponId;
    readonly rarity: Rarity;
    readonly count: number;
}

/** Five places in a circle, the first straight up, and what came out of them in the middle. */
export class CraftRing {
    private readonly slots = Array.from({ length: SLOTS }, () => el("div", "pn-slot"));
    private readonly middle = el("button", "pn-result", { type: "button" });
    public readonly root = el("div", "pn-ring", {}, [...this.slots, this.middle]);
    private readonly cells: (HTMLElement | null)[] = this.slots.map(() => null);
    private readonly counts = this.slots.map(() => 0);
    private shown = "";

    private frame = 0;
    private before = 0;
    private rolling = false;
    /** The ring has drawn in on the new barrel. */
    private closed = false;
    private angle = 0;
    private spin = 0;
    private shake = 0;
    private shrink = 0;

    private started = 0;
    private lasts = 0;
    private outcome: CraftSummary | null = null;
    private onEnd: ((summary: CraftSummary) => void) | null = null;

    /** `take`: a click on the ring takes back what lies in it. */
    public constructor(take: () => void) {
        this.root.addEventListener("click", take);
        this.middle.addEventListener("mousedown", (e) => e.preventDefault());
        this.place();
    }

    public get isRolling(): boolean {
        return this.rolling;
    }

    /** Lays `load` into the ring, spread over its places; without one it is empty. What lies there already stays. */
    public show(load: Load | null): void {
        const key = load ? `${load.kind}:${load.rarity}` : "";
        if (key !== this.shown) {
            this.shown = key;
            this.slots.forEach((_, i) => this.clear(i));
            this.angle = 0;
        }
        this.middle.replaceChildren();
        this.closed = false;
        const total = load?.count ?? 0;
        // What cannot be shared evenly goes first to the places that are taken
        const order = this.slots.map((_, i) => i).sort((a, b) => Number(!this.cells[a]) - Number(!this.cells[b]));
        order.forEach((i, at) => this.put(i, load, Math.floor(total / SLOTS) + Number(at < total % SLOTS)));
        this.run();
    }

    private put(i: number, load: Load | null, count: number): void {
        if (count === this.counts[i]) return;
        if (!load || !count) return this.clear(i);
        const old = this.cells[i];
        this.counts[i] = count;
        if (old) return setCellCount(old, count);
        const cell = createBarrelCell({ kind: load.kind, rarity: load.rarity, count, extraClass: "is-landing" });
        this.slots[i].append(cell);
        this.cells[i] = cell;
    }

    private clear(i: number): void {
        this.cells[i]?.remove();
        this.cells[i] = null;
        this.counts[i] = 0;
    }

    /** Spins for `ms` and at least until `finish` has brought the outcome; then calls `onEnd`. */
    public roll(ms: number, onEnd: (summary: CraftSummary) => void): void {
        this.rolling = true;
        this.started = performance.now();
        this.lasts = ms;
        this.outcome = null;
        this.onEnd = onEnd;
        this.run();
    }

    /** Null when the server refused: the ring stops as it is. */
    public finish(summary: CraftSummary | null): void {
        if (!summary) {
            this.rolling = false;
            return;
        }
        this.outcome = summary;
        // A failure stops short, the later the more it cost
        if (!summary.successes) this.lasts *= (Math.min(4, Math.max(1, summary.lost)) - Math.random()) / 4;
        this.run();
    }

    public skip(): void {
        this.lasts = 0;
    }

    public stop(): void {
        cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.rolling = false;
    }

    private end(summary: CraftSummary): void {
        this.rolling = false;
        const total = this.counts.reduce((sum, n) => sum + n, 0);
        const left = summary.successes ? 0 : Math.max(0, total - summary.lost);
        this.closed = summary.successes > 0;
        // Which of them are lost is up to chance; they fly off along the turn
        this.slots.map((_, i) => i).sort(() => Math.random() - 0.5).forEach((i, at) => {
            const cell = this.cells[i];
            if (at < left) {
                this.counts[i] = 1;
                if (cell) setCellCount(cell, 1);
                return;
            }
            this.cells[i] = null;
            this.counts[i] = 0;
            if (!cell || isReducedMotion()) return cell?.remove();
            if (!this.closed) cell.classList.add("is-lost");
            window.setTimeout(() => cell.remove(), FLY_MS);
        });
        this.onEnd?.(summary);
    }

    /** The new barrels, popping up where the ring has closed. */
    public present(kind: WeaponId, rarity: Rarity, count: number): void {
        const cell = createBarrelCell({ kind, rarity, count, named: true, extraClass: "is-new" });
        this.middle.replaceChildren(cell);
        this.middle.setAttribute("aria-label", cell.getAttribute("aria-label")!);
    }

    private run(): void {
        if (this.frame) return;
        this.before = performance.now();
        this.frame = requestAnimationFrame(this.step);
    }

    private readonly step = (now: number): void => {
        const dt = Math.min(100, Math.max(0, now - this.before));
        this.before = now;
        if (this.rolling && this.outcome && now - this.started >= this.lasts) this.end(this.outcome);

        const { rolling } = this;
        const quick = isReducedMotion();
        const ease = (value: number, target: number, rate: number) =>
            quick || Math.abs(target - value) < 0.002 ? target : target + (value - target) * Math.exp(-rate * dt);
        this.spin = ease(this.spin, rolling ? SPIN : 0, rolling ? SPIN_UP : SPIN_DOWN);
        this.shake = ease(this.shake, rolling ? 1 : 0, EASE);
        this.shrink = ease(this.shrink, this.closed ? 1 : 0, EASE);
        if (quick) this.angle = 0;
        else if (rolling || this.spin > 0.05) this.angle += this.spin * dt / 1000;
        this.place(now);

        const settled = !rolling && this.spin <= 0.05 && this.shake === 0 && this.shrink === Number(this.closed);
        this.frame = settled ? 0 : requestAnimationFrame(this.step);
    };

    private place(now = 0): void {
        const keep = 1 - this.shrink;
        const radius = (RADIUS - PULSE_DEPTH * this.shake * (Math.sin(now * PULSE_RATE) + 1) / 2) * keep;
        this.slots.forEach((slot, i) => {
            const angle = this.angle - Math.PI / 2 + i * 2 * Math.PI / SLOTS;
            slot.style.transform = `translate(${(Math.cos(angle) * radius).toFixed(3)}em, ${(Math.sin(angle) * radius).toFixed(3)}em)`;
            slot.style.opacity = keep.toFixed(3);
            // Where a lost barrel flies: along the turn
            slot.style.setProperty("--dx", `${(-Math.sin(angle) + Math.cos(angle)).toFixed(2)}`);
            slot.style.setProperty("--dy", `${(Math.cos(angle) + Math.sin(angle)).toFixed(2)}`);
        });
    }
}
