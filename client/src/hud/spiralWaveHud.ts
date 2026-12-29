import { RARITIES } from "../../../shared/src";
import { EXPEDITION, type Species } from "../../../shared/src/catalog/expedition";
import { isSpiralBossWave } from "../../../shared/src/catalog/spiral";
import type { SpiralProgress, SpiralState } from "../../../shared/src/spiral";
import { t, type MessageKey } from "../i18n";
import { st } from "../i18n/spiral";
import { canvasEpoch, trackCanvas, watchDomCanvas } from "../render/canvasGuard";
import { drawMobCardPicture } from "../render/mobPicture";
import { zoneMobsRevision } from "../render/zoneMobs";
import { el, setShown, setStyle, setText, shade, toggleClass } from "../ui/arena/dom";
import { getUiRenderContext } from "../ui/components/renderContext";

export type SpiralFieldEntry = NonNullable<SpiralState["field"]>[number];

export type WaveClearMode = "none" | "timer" | "kills";

export interface WaveProgressTargets {
    readonly spawn: number;
    readonly clear: number;
    readonly clearMode: WaveClearMode;
}

export interface MobCardEntry {
    readonly key: string;
    readonly kind: string;
    readonly rarity: number;
    readonly n: number;
    readonly isBoss: boolean;
}

export interface MobCardsOverflow {
    readonly count: number;
    readonly kinds: number;
    readonly entries: readonly MobCardEntry[];
}

export interface MobCardsPlan {
    readonly cards: readonly MobCardEntry[];
    readonly overflow: MobCardsOverflow | null;
}

export interface SpiralReviveHudView {
    readonly screen: "game" | "wait";
    readonly showVitals: boolean;
    readonly showSkills: boolean;
    readonly showDash: boolean;
    readonly showEffects: boolean;
    readonly showSpectate: boolean;
    readonly showWaveHud: boolean;
}

const DESKTOP_W = 275;
const DESKTOP_H = 25;
const COMPACT_W = 200;
const COMPACT_H = 20;
import { CANVAS_FONT } from "../render/textCache";

const DESKTOP_ICON_PX = 50;
const COMPACT_ICON_PX = 28;
const EXIT_ANIM_MS = 155;
const ENTER_ANIM_MS = 200;

const CAPSULE_TRACK_BORDER = "#1b1f24";
const CAPSULE_TRACK = "#22262c";
const CAPSULE_SPAWN_BLUE = "#3ea8db";
const CAPSULE_CLEAR_RED = "#ff3333";
const CAPSULE_KILL_GREEN = "#47db78";
const CAPSULE_FONT = CANVAS_FONT;

export function clamp01(v: number): number {
    if (!Number.isFinite(v) || v <= 0) return 0;
    return v >= 1 ? 1 : v;
}

/**
 * Computes normalized `[0, 1]` targets for the bottom spawn bar and top clearing/kill bar.
 * - Normal wave (`!full`): red clearing bar only begins once `clearMs > 0`, counting down locally from `endsMs`.
 * - Full-clear wave (`full`: Boss or perk-pick wave): never shows the red timer bar; instead shows kill progress.
 */
export function computeWaveProgressTargets(args: {
    readonly progress?: SpiralProgress;
    readonly left?: number;
    readonly field?: readonly SpiralFieldEntry[];
    readonly receivedAtMs: number;
    readonly now: number;
}): WaveProgressTargets {
    const { progress, left, field, receivedAtMs, now } = args;
    if (!progress) {
        return {
            spawn: left !== undefined && Number.isFinite(left) && left >= 0 ? 1 : 0,
            clear: 0,
            clearMode: "none",
        };
    }

    const total = Number.isFinite(progress.total) && progress.total > 0 ? progress.total : 0;
    const spawned = Number.isFinite(progress.spawned) && progress.spawned > 0 ? progress.spawned : 0;
    const spawn = total > 0 ? clamp01(spawned / total) : 0;

    if (progress.full) {
        let remaining: number;
        if (left !== undefined && Number.isFinite(left) && left >= 0) {
            remaining = left;
        } else {
            let living = 0;
            if (field) {
                for (let i = 0; i < field.length; i++) {
                    const n = field[i]?.n ?? 0;
                    if (Number.isFinite(n) && n > 0) living += n;
                }
            }
            const pending = Math.max(0, total - spawned);
            remaining = living + pending;
        }
        const killed = total > 0 ? Math.max(0, total - remaining) : 0;
        const clear = total > 0 ? clamp01(killed / total) : 0;
        return { spawn, clear, clearMode: clear > 0 ? "kills" : "none" };
    }

    if (progress.clearMs !== undefined && Number.isFinite(progress.clearMs) && progress.clearMs > 0) {
        const elapsedMs = Math.max(0, now - receivedAtMs);
        const endsMs = progress.endsMs !== undefined && Number.isFinite(progress.endsMs) ? progress.endsMs : 0;
        const remMs = Math.max(0, endsMs - elapsedMs);
        const clear = clamp01(1 - remMs / progress.clearMs);
        return { spawn, clear, clearMode: "timer" };
    }

    return { spawn, clear: 0, clearMode: "none" };
}

/** Exact florr wave smoothing: `v += (target - v) * clamp(1 - 0.9^(dtMs * 0.06), 0, 1)`. */
export function smoothWaveRatio(current: number, target: number, dtMs: number, reducedMotion = false): number {
    const goal = clamp01(target);
    if (reducedMotion || !Number.isFinite(dtMs) || dtMs <= 0) return goal;
    const diff = goal - current;
    if (Math.abs(diff) < 1e-7) return goal;
    const alpha = clamp01(1 - Math.pow(0.9, dtMs * 0.06));
    return clamp01(current + diff * alpha);
}

/** Whether a species key exists in the expedition Boss catalog. */
function isKnownBoss(kind: string): boolean {
    return Object.prototype.hasOwnProperty.call(EXPEDITION.bosses, kind);
}

function isKnownSpecies(kind: string): kind is Species {
    return Object.prototype.hasOwnProperty.call(EXPEDITION.species, kind);
}

/**
 * Aggregates and orders living wave mobs into card slots without reordering on count (`n`) changes.
 * Highest rarities & Bosses stay visible first; when `entries.length > maxCards`, lowest rarities fold into `+N`.
 */
export function planMobCards(
    field: readonly SpiralFieldEntry[] | undefined,
    maxCards: number
): MobCardsPlan {
    if (!field || field.length === 0 || maxCards <= 0) {
        return { cards: [], overflow: null };
    }
    const grouped = new Map<string, { kind: string; rarity: number; n: number; isBoss: boolean }>();
    for (let i = 0; i < field.length; i++) {
        const raw = field[i];
        if (!raw || typeof raw.kind !== "string" || !raw.kind) continue;
        if (!Number.isFinite(raw.n) || raw.n <= 0) continue;
        const count = Math.floor(raw.n);
        if (count <= 0) continue;
        const rarity = Number.isFinite(raw.rarity)
            ? Math.max(0, Math.min(RARITIES.length - 1, Math.floor(raw.rarity)))
            : 0;
        const key = `${raw.kind}:${rarity}`;
        const prev = grouped.get(key);
        if (prev) {
            prev.n += count;
        } else {
            grouped.set(key, {
                kind: raw.kind,
                rarity,
                n: count,
                isBoss: isKnownBoss(raw.kind),
            });
        }
    }

    const entries: MobCardEntry[] = [...grouped.entries()]
        .map(([key, item]) => ({ key, ...item }))
        // Order strictly by static identity (rarity desc, boss first, kind asc) so count updates never shuffle cards.
        .sort((a, b) =>
            b.rarity - a.rarity ||
            Number(b.isBoss) - Number(a.isBoss) ||
            (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0)
        );

    const limit = Math.max(1, Math.floor(maxCards));
    if (entries.length <= limit) {
        return { cards: entries, overflow: null };
    }

    const keep = Math.max(0, limit - 1);
    const cards = entries.slice(0, keep);
    const folded = entries.slice(keep);
    let count = 0;
    for (let i = 0; i < folded.length; i++) count += folded[i].n;
    return {
        cards,
        overflow: { count, kinds: folded.length, entries: folded },
    };
}

/** Computes how many mob cards fit cleanly on one centered row without crowding side HUDs. */
export function maxMobCardsForViewport(viewW: number, viewH: number, compact: boolean): number {
    if (compact || viewH <= 520) return 6;
    const available = Math.max(280, Math.min(viewW - 340, 760));
    return Math.max(4, Math.floor((available + 10) / 70));
}

/** Shows the "Deep Spiral" scene name above the capsule only on spacious desktop viewports. */
export function shouldShowSceneTitle(viewW: number, viewH: number, compact: boolean): boolean {
    return !compact && viewW > 900 && viewH > 600;
}

/** Pure HUD visibility matrix for Spiral alive vs fallen/spectating vs pick/over states. */
export function resolveSpiralReviveHudView(args: {
    readonly spiralRoom: boolean;
    readonly alive: boolean;
    readonly transitioning: boolean;
    readonly phase: SpiralState["phase"] | undefined;
    readonly showPick: boolean;
}): SpiralReviveHudView {
    const { spiralRoom, alive, transitioning, phase, showPick } = args;
    const screen = alive ? "game" : "wait";
    const showSpectate =
        spiralRoom &&
        !transitioning &&
        (phase === "wave" || phase === "pick") &&
        !alive &&
        !showPick;
    const showWaveHud = spiralRoom && !transitioning && phase === "wave";
    return {
        screen,
        showVitals: alive,
        showSkills: alive,
        showDash: alive,
        showEffects: alive,
        showSpectate,
        showWaveHud,
    };
}

interface CardSlot {
    readonly key: string;
    readonly kind: string;
    readonly rarity: number;
    readonly root: HTMLElement;
    readonly canvas: HTMLCanvasElement | null;
    readonly qtyEl: HTMLElement;
    n: number;
    drawnSig: string;
    exiting: boolean;
    exitTimer: ReturnType<typeof setTimeout> | null;
    enterTimer: ReturnType<typeof setTimeout> | null;
}

function mobDisplayName(kind: string): string {
    if (!isKnownSpecies(kind)) return kind;
    return t(`mob.${kind}` as MessageKey);
}

/**
 * Florr-style Deep Spiral wave capsule + centered living-mob card row:
 * - Black round-capped capsule with overlaid blue spawn bar and red clear timer (or green full-clear kill bar)
 * - Cached mob-portrait rarity cards with rotated `xN` counts, `+N` low-rarity overflow folding, and enter/exit animations
 */
export class SpiralWaveHud {
    public readonly sceneTitle = el("div", "sp-scene-title ol", { hidden: true });
    public readonly capsuleWrap: HTMLElement;
    public readonly cardsRow = el("div", "sp-mob-cards", {
        role: "list",
        hidden: true,
        "aria-label": st("spiral.mobFieldLabel"),
    });

    private readonly canvas: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D | null;
    private readonly slots = new Map<string, CardSlot>();
    private overflowSlot: {
        readonly root: HTMLElement;
        readonly labelEl: HTMLElement;
        count: number;
        exiting: boolean;
        exitTimer: ReturnType<typeof setTimeout> | null;
        enterTimer: ReturnType<typeof setTimeout> | null;
    } | null = null;

    private lastWave: number | null = null;
    private lastNow = -1;
    private spawnSmooth = 0;
    private clearSmooth = 0;
    private lastDrawSig = "";
    private lastCapsuleArgs: readonly [number, number, number, number, number, WaveClearMode, string] | null = null;

    public constructor() {
        this.canvas = trackCanvas(el("canvas", "sp-wave-capsule", {
            role: "img",
            "aria-label": st("spiral.waveCapsuleLabel"),
        }));
        this.ctx = this.canvas.getContext("2d");
        this.capsuleWrap = el("div", "sp-wave-capsule-wrap", {}, [this.canvas]);
        this.applyLocale();
    }

    public applyLocale(): void {
        setText(this.sceneTitle, st("spiral.name"));
        this.canvas.setAttribute("aria-label", st("spiral.waveCapsuleLabel"));
        this.cardsRow.setAttribute("aria-label", st("spiral.mobFieldLabel"));
        this.lastDrawSig = "";
    }

    /** Clears smoothing and removes all cards immediately when leaving wave phase or Spiral. */
    public reset(): void {
        this.lastWave = null;
        this.lastNow = -1;
        this.spawnSmooth = 0;
        this.clearSmooth = 0;
        this.lastDrawSig = "";
        for (const slot of this.slots.values()) {
            if (slot.exitTimer !== null) clearTimeout(slot.exitTimer);
            if (slot.enterTimer !== null) clearTimeout(slot.enterTimer);
            slot.root.remove();
        }
        this.slots.clear();
        if (this.overflowSlot) {
            if (this.overflowSlot.exitTimer !== null) clearTimeout(this.overflowSlot.exitTimer);
            if (this.overflowSlot.enterTimer !== null) clearTimeout(this.overflowSlot.enterTimer);
            this.overflowSlot.root.remove();
            this.overflowSlot = null;
        }
        setShown(this.sceneTitle, false);
        setShown(this.cardsRow, false);
    }

    /** Immediately snaps smoothed bars to current targets (used by deterministic static previews). */
    public snapBars(spawn: number, clear: number): void {
        this.spawnSmooth = clamp01(spawn);
        this.clearSmooth = clamp01(clear);
        this.lastDrawSig = "";
    }

    public update(
        spiral: SpiralState,
        receivedAtMs: number,
        now: number,
        view: {
            readonly viewW: number;
            readonly viewH: number;
            readonly dpr: number;
            readonly compact: boolean;
            readonly reducedMotion: boolean;
        }
    ): void {
        const isCompactBar = view.compact || view.viewH <= 520;
        setShown(this.sceneTitle, shouldShowSceneTitle(view.viewW, view.viewH, view.compact));

        const waveChanged = this.lastWave !== null && this.lastWave !== spiral.wave;
        if (waveChanged || this.lastWave === null) {
            this.lastWave = spiral.wave;
            // Wave changes reset directly to 0 without animating backward.
            this.spawnSmooth = 0;
            this.clearSmooth = 0;
            this.lastNow = now;
        }

        const dtMs = this.lastNow >= 0 ? Math.min(250, Math.max(0, now - this.lastNow)) : 0;
        this.lastNow = now;

        const targets = computeWaveProgressTargets({
            progress: spiral.progress,
            left: spiral.left,
            field: spiral.field,
            receivedAtMs,
            now,
        });

        this.spawnSmooth = smoothWaveRatio(this.spawnSmooth, targets.spawn, dtMs, view.reducedMotion);
        this.clearSmooth = smoothWaveRatio(this.clearSmooth, targets.clear, dtMs, view.reducedMotion);

        const label = isSpiralBossWave(spiral.wave)
            ? st("spiral.waveBossBadge", { wave: spiral.wave })
            : st("spiral.waveBadge", { wave: spiral.wave });

        this.drawCapsule(
            isCompactBar ? COMPACT_W : DESKTOP_W,
            isCompactBar ? COMPACT_H : DESKTOP_H,
            Math.max(1, view.dpr || 1),
            this.spawnSmooth,
            this.clearSmooth,
            targets.clearMode,
            label
        );

        const maxCards = maxMobCardsForViewport(view.viewW, view.viewH, view.compact);
        const plan = planMobCards(spiral.field, maxCards);
        this.reconcileCards(plan, isCompactBar ? COMPACT_ICON_PX : DESKTOP_ICON_PX, Math.max(1, view.dpr || 1), view.reducedMotion);
    }

    private drawCapsule(
        w: number,
        h: number,
        dpr: number,
        p: number,
        q: number,
        clearMode: WaveClearMode,
        label: string
    ): void {
        if (!this.ctx) return;
        const pKey = Math.round(p * 2000);
        const qKey = Math.round(q * 2000);
        const sig = `${w}x${h}@${dpr.toFixed(2)}|${pKey}|${qKey}|${clearMode}|${label}|${canvasEpoch()}`;
        if (sig === this.lastDrawSig) return;
        this.lastDrawSig = sig;
        this.lastCapsuleArgs = [w, h, dpr, p, q, clearMode, label];
        watchDomCanvas(this.canvas, () => {
            if (!this.lastCapsuleArgs) return;
            this.lastDrawSig = "";
            this.drawCapsule(...this.lastCapsuleArgs);
        });

        const pw = Math.round(w * dpr);
        const ph = Math.round(h * dpr);
        if (this.canvas.width !== pw) this.canvas.width = pw;
        if (this.canvas.height !== ph) this.canvas.height = ph;

        const ctx = this.ctx;
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const r = h * 0.5;
        const span = Math.max(1, w - h);
        const y = r;
        ctx.lineCap = "round";

        // 1. Flat dark round-capped capsule backing (#22262c face + #1b1f24 81% border)
        ctx.beginPath();
        ctx.moveTo(r, y);
        ctx.lineTo(r + span, y);
        ctx.strokeStyle = CAPSULE_TRACK_BORDER;
        ctx.lineWidth = h;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(r, y);
        ctx.lineTo(r + span, y);
        ctx.strokeStyle = CAPSULE_TRACK;
        ctx.lineWidth = Math.max(2, h - 4);
        ctx.stroke();

        // 2. Bottom spawn progress bar (Spiral blue, thickness ~18.75 at h=25)
        if (p > 0.0001) {
            const spawnW = h * 0.75 * clamp01(50 * p);
            ctx.beginPath();
            ctx.moveTo(r, y);
            ctx.lineTo(r + span * p, y);
            ctx.strokeStyle = CAPSULE_SPAWN_BLUE;
            ctx.lineWidth = spawnW;
            ctx.stroke();
        }

        // 3. Overlaid clear/kill progress bar (thickness ~15 at h=25, never replacing spawn bar)
        if (q > 0.0001 && clearMode !== "none") {
            const clearW = h * 0.6 * clamp01(50 * q);
            ctx.beginPath();
            ctx.moveTo(r, y);
            ctx.lineTo(r + span * q, y);
            ctx.strokeStyle = clearMode === "kills" ? CAPSULE_KILL_GREEN : CAPSULE_CLEAR_RED;
            ctx.lineWidth = clearW;
            ctx.stroke();
        }

        // 4. Centered wave title: white fill with crisp black outline
        const fontPx = h >= 24 ? 16 : 13;
        ctx.font = `700 ${fontPx}px ${CAPSULE_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineJoin = "round";
        ctx.miterLimit = 2;
        ctx.strokeStyle = "#000000";
        ctx.lineWidth = fontPx * 0.24;
        ctx.strokeText(label, w * 0.5, y + 0.5);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(label, w * 0.5, y + 0.5);
        ctx.restore();

        this.canvas.setAttribute("aria-label", label);
    }

    private reconcileCards(plan: MobCardsPlan, iconPx: number, dpr: number, reducedMotion: boolean): void {
        const activeKeys = new Set<string>();
        const { palette } = getUiRenderContext();
        const artSig = `${iconPx}:${dpr.toFixed(2)}:${palette.version}:${zoneMobsRevision()}:${canvasEpoch()}`;

        for (let i = 0; i < plan.cards.length; i++) {
            const entry = plan.cards[i];
            activeKeys.add(entry.key);
            let slot = this.slots.get(entry.key);
            if (!slot) {
                slot = this.createCardSlot(entry, reducedMotion);
                this.slots.set(entry.key, slot);
            } else {
                if (slot.exiting) {
                    slot.exiting = false;
                    if (slot.exitTimer !== null) {
                        clearTimeout(slot.exitTimer);
                        slot.exitTimer = null;
                    }
                    toggleClass(slot.root, "is-exit", false);
                }
                if (slot.n !== entry.n) {
                    slot.n = entry.n;
                    setText(slot.qtyEl, `x${entry.n}`);
                    const label = `${mobDisplayName(entry.kind)} x${entry.n}`;
                    slot.root.title = label;
                    slot.root.setAttribute("aria-label", label);
                }
            }

            // Draw or refresh mob portrait ONLY when created or cache inputs changed (never every frame).
            if (slot.canvas && slot.drawnSig !== artSig) {
                slot.drawnSig = artSig;
                if (isKnownSpecies(entry.kind)) {
                    drawMobCardPicture(slot.canvas, entry.kind, palette, iconPx, dpr);
                }
            }
        }

        // Trigger short exit animation for removed cards (or remove immediately under reduced motion).
        for (const [key, slot] of this.slots) {
            if (activeKeys.has(key)) continue;
            if (reducedMotion) {
                if (slot.exitTimer !== null) clearTimeout(slot.exitTimer);
                if (slot.enterTimer !== null) clearTimeout(slot.enterTimer);
                slot.root.remove();
                this.slots.delete(key);
                continue;
            }
            if (!slot.exiting) {
                slot.exiting = true;
                toggleClass(slot.root, "is-enter", false);
                toggleClass(slot.root, "is-exit", true);
                slot.exitTimer = setTimeout(() => {
                    slot.exitTimer = null;
                    if (!slot.exiting) return;
                    slot.root.remove();
                    this.slots.delete(key);
                    if (this.cardsRow.childElementCount === 0) setShown(this.cardsRow, false);
                }, EXIT_ANIM_MS);
            }
        }

        // Maintain deterministic DOM order among active cards without touching already-ordered nodes.
        let cursor = 0;
        for (let i = 0; i < plan.cards.length; i++) {
            const slot = this.slots.get(plan.cards[i].key);
            if (!slot) continue;
            while (cursor < this.cardsRow.children.length && this.cardsRow.children[cursor].classList.contains("is-exit")) {
                cursor++;
            }
            const currentAtCursor = this.cardsRow.children[cursor] ?? null;
            if (currentAtCursor !== slot.root) {
                this.cardsRow.insertBefore(slot.root, currentAtCursor);
            }
            cursor++;
        }

        // Reconcile optional `+N` low-rarity overflow card at the end of the row.
        if (plan.overflow) {
            if (!this.overflowSlot) {
                const labelEl = el("span", "sp-mob-overflow-num ol-thin", {}, [`+${plan.overflow.count}`]);
                const root = el("div", "sp-mob-card sp-mob-overflow", { role: "listitem" }, [labelEl]);
                const slot = {
                    root,
                    labelEl,
                    count: plan.overflow.count,
                    exiting: false,
                    exitTimer: null as ReturnType<typeof setTimeout> | null,
                    enterTimer: null as ReturnType<typeof setTimeout> | null,
                };
                if (!reducedMotion) {
                    toggleClass(root, "is-enter", true);
                    slot.enterTimer = setTimeout(() => {
                        slot.enterTimer = null;
                        toggleClass(root, "is-enter", false);
                    }, ENTER_ANIM_MS);
                }
                this.overflowSlot = slot;
                this.cardsRow.append(root);
            } else {
                const slot = this.overflowSlot;
                if (slot.exiting) {
                    slot.exiting = false;
                    if (slot.exitTimer !== null) {
                        clearTimeout(slot.exitTimer);
                        slot.exitTimer = null;
                    }
                    toggleClass(slot.root, "is-exit", false);
                }
                if (slot.count !== plan.overflow.count) {
                    slot.count = plan.overflow.count;
                    setText(slot.labelEl, `+${plan.overflow.count}`);
                }
                if (this.cardsRow.lastElementChild !== slot.root) {
                    this.cardsRow.append(slot.root);
                }
            }
            const tip = st("spiral.mobOverflowTitle", {
                count: plan.overflow.count,
                kinds: plan.overflow.kinds,
            });
            this.overflowSlot.root.title = tip;
            this.overflowSlot.root.setAttribute("aria-label", tip);
        } else if (this.overflowSlot) {
            const slot = this.overflowSlot;
            if (reducedMotion) {
                if (slot.exitTimer !== null) clearTimeout(slot.exitTimer);
                if (slot.enterTimer !== null) clearTimeout(slot.enterTimer);
                slot.root.remove();
                this.overflowSlot = null;
            } else if (!slot.exiting) {
                slot.exiting = true;
                toggleClass(slot.root, "is-enter", false);
                toggleClass(slot.root, "is-exit", true);
                slot.exitTimer = setTimeout(() => {
                    slot.exitTimer = null;
                    if (this.overflowSlot !== slot || !slot.exiting) return;
                    slot.root.remove();
                    this.overflowSlot = null;
                    if (this.cardsRow.childElementCount === 0) setShown(this.cardsRow, false);
                }, EXIT_ANIM_MS);
            }
        }

        setShown(this.cardsRow, this.cardsRow.childElementCount > 0);
    }

    private createCardSlot(entry: MobCardEntry, reducedMotion: boolean): CardSlot {
        const bg = RARITIES[entry.rarity]?.color ?? RARITIES[0].color;
        const bd = shade(bg);
        const qtyEl = el("span", "sp-mob-qty ol-thin", {}, [`x${entry.n}`]);
        let canvas: HTMLCanvasElement | null = null;
        let visual: HTMLElement;
        if (isKnownSpecies(entry.kind)) {
            canvas = el("canvas", "sp-mob-canvas", { "aria-hidden": "true" });
            visual = canvas;
        } else {
            visual = el("span", "sp-mob-fallback ol-thin", { "aria-hidden": "true" }, [
                entry.kind.slice(0, 3).toUpperCase(),
            ]);
        }
        const label = `${mobDisplayName(entry.kind)} x${entry.n}`;
        const root = el(
            "div",
            "sp-mob-card",
            {
                role: "listitem",
                "data-mob-kind": entry.kind,
                "data-rarity": String(entry.rarity),
                title: label,
                "aria-label": label,
            },
            [visual, qtyEl]
        );
        setStyle(root, "--mc-bg", bg);
        setStyle(root, "--mc-bd", bd);

        const slot: CardSlot = {
            key: entry.key,
            kind: entry.kind,
            rarity: entry.rarity,
            root,
            canvas,
            qtyEl,
            n: entry.n,
            drawnSig: "",
            exiting: false,
            exitTimer: null,
            enterTimer: null,
        };
        if (!reducedMotion) {
            toggleClass(root, "is-enter", true);
            slot.enterTimer = setTimeout(() => {
                slot.enterTimer = null;
                toggleClass(root, "is-enter", false);
            }, ENTER_ANIM_MS);
        }
        return slot;
    }
}
