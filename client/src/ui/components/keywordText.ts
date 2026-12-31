import {
    KEYWORD_BY_ID,
    tokenizeKeywords,
    type KeywordDef,
    type KeywordId,
} from "../../../../shared/src";
import { getLocale } from "../../i18n";
import { el, isTouch, setShown, toggleClass } from "../arena/dom";

const GAP = 8;
const VIEWPORT_PAD = 8;
const HOVER_GRACE_MS = 160;
const MAX_CASCADE_DEPTH = 4;

export function keywordLocale(): "zh" | "en" {
    return getLocale() === "en" ? "en" : "zh";
}

export interface RenderKeywordOptions {
    /** Interactive inline keyword (dotted underline, opens cascade on hover/tap). */
    readonly interactive?: boolean;
    /** Nested keyword inside a glossary box (colored, opens next cascade level on hover/tap). */
    readonly nestedTrigger?: boolean;
    /** Prevent a glossary entry from self-linking its own headword. */
    readonly excludeSelf?: KeywordId;
}

/** Tokenize plain text into plain text nodes and semantically colored keyword spans. */
export function renderKeywordNodes(text: string, options: RenderKeywordOptions = {}): (Node | string)[] {
    if (!text) return [];
    const locale = keywordLocale();
    const tokens = tokenizeKeywords(text, locale, options.excludeSelf);
    const interactive = Boolean(options.interactive);
    const nested = Boolean(options.nestedTrigger);
    return tokens.map((tok) => {
        if (tok.type === "text") return tok.text;
        const cls = nested
            ? "ct-kw ol-thin is-nested-kw"
            : interactive
              ? "ct-kw ol-thin is-interactive"
              : "ct-kw ol-thin";
        return el(
            "span",
            cls,
            {
                "data-kw": tok.id,
                style: `color:${tok.color}`,
                ...(interactive || nested ? { tabindex: "0", role: "button" } : {}),
            },
            [tok.text],
        );
    });
}

/** Populate an element with colored keyword-aware rich text (skips redundant DOM work if unchanged). */
export function setKeywordText(target: HTMLElement, text: string, options: RenderKeywordOptions = {}): void {
    const sig = `${keywordLocale()}|${options.interactive ? "1" : "0"}|${options.nestedTrigger ? "1" : "0"}|${options.excludeSelf ?? ""}|${text}`;
    if (target.dataset.kwSig === sig) return;
    target.dataset.kwSig = sig;
    target.replaceChildren(...renderKeywordNodes(text, options));
}

/** Collect unique direct keyword IDs present in any rendered DOM subtree in reading order. */
export function collectKeywordsFromDom(root: ParentNode): KeywordId[] {
    if (typeof root.querySelectorAll !== "function") return [];
    const ids: KeywordId[] = [];
    const seen = new Set<KeywordId>();
    const nodes = root.querySelectorAll<HTMLElement>("[data-kw]");
    for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].closest(".ct-kw-sheet")) continue;
        const id = nodes[i].dataset.kw as KeywordId | undefined;
        if (id && KEYWORD_BY_ID[id] && !seen.has(id)) {
            seen.add(id);
            ids.push(id);
        }
    }
    return ids;
}

/** Render one clean glossary entry row inside a unified CoreTank dark tooltip box. */
function buildGlossaryEntry(def: KeywordDef, locale: "zh" | "en", allowNestedTriggers: boolean): HTMLElement {
    const colon = locale === "zh" ? "：" : ":";
    return el(
        "div",
        "ct-kw-entry",
        { "data-kw-entry": def.id },
        [
            el("div", "ct-kw-head ol-thin", { style: `color:${def.color}` }, [`${def.name[locale]}${colon}`]),
            el(
                "div",
                "ct-kw-body",
                {},
                renderKeywordNodes(def.description[locale], {
                    nestedTrigger: allowNestedTriggers,
                    excludeSelf: def.id,
                }),
            ),
        ],
    );
}

/** Build glossary entries for direct keywords only (compact single-box presentation). */
export function buildDirectGlossaryEntries(
    directIds: readonly KeywordId[],
    allowNestedTriggers = true,
): HTMLElement[] {
    const locale = keywordLocale();
    const seen = new Set<KeywordId>();
    const entries: HTMLElement[] = [];
    for (const id of directIds) {
        const def = KEYWORD_BY_ID[id];
        if (!def || seen.has(id)) continue;
        seen.add(id);
        entries.push(buildGlossaryEntry(def, locale, allowNestedTriggers));
    }
    return entries;
}

// ============================================================================
// Global Progressive Cascade Controller (shared across sidecars & inline panels)
// ============================================================================

interface CascadeLevel {
    readonly id: KeywordId;
    readonly trigger: HTMLElement;
    readonly box: HTMLElement;
    readonly pinned: boolean;
}

interface ActiveCascadeApi {
    closeAll(): void;
    closeFromSidecar(sidecarEl: HTMLElement): void;
    isPointerOverCascade(): boolean;
    notifySidecarLeft(): void;
}

export interface LockableTooltipController {
    isVisible(): boolean;
    isPinned(): boolean;
    togglePin(): void;
    unpin(): void;
    contains(target: EventTarget | null): boolean;
}

let activeCascade: ActiveCascadeApi | null = null;
const registeredSidecars = new Set<KeywordSidecar>();
const lockableTooltips = new Set<LockableTooltipController>();

/** Register a tooltip surface so pressing `Alt` locks/unlocks it and clicking outside dismisses a locked tip. */
export function registerLockableTooltip(ctrl: LockableTooltipController): void {
    lockableTooltips.add(ctrl);
}

/** Close all open progressive nested keyword popovers immediately. */
export function closeKeywordCascade(): void {
    activeCascade?.closeAll();
}

function lockHintText(pinned: boolean, locale: "zh" | "en"): string {
    if (pinned) return locale === "zh" ? "已锁定 · 点击空白或 Esc 关闭" : "Locked · Click outside or Esc";
    return locale === "zh" ? "右键 / Alt 锁定查看词条" : "Right-click / Alt to lock";
}

export interface RectLike {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}

export interface SidecarSyncOptions {
    /** Bounding rect of the positioning parent of `sidecar.root`. */
    readonly hostRect: DOMRect;
    /** When true (touch/narrow sheet mode), render entries inline at the bottom of the tooltip. */
    readonly sheet: boolean;
    /** Maximum viewport X coordinate on the right before flipping left. */
    readonly maxRight?: number;
    /** Minimum viewport X coordinate on the left. */
    readonly minLeft?: number;
    /** Minimum viewport Y coordinate at the top. */
    readonly minTop?: number;
    /** Maximum viewport Y coordinate at the bottom. */
    readonly maxBottom?: number;
    /** Anchor rect (e.g. hovered talent node or inventory cell) that the sidecar MUST NOT cover. */
    readonly avoidRect?: RectLike | null;
    readonly gap?: number;
    /**
     * Hint for where a nested Level-2 cascade box should open when the user hovers a nested term
     * inside this sidecar: `"right"` (default, Bag/Shop/Bestiary) or `"below"` (Hangar inspector).
     */
    readonly nestedDir?: "right" | "below";
}

/**
 * Companion compact dark glossary box paired with a floating tooltip (`pn-tip`, `hg-tip`, `tt-tip`).
 * Displays ONLY direct keywords inside one unified flat frame identical to CoreTank's main tooltip,
 * while nested keywords inside its body open progressively on hover/tap via the global cascade.
 */
export class KeywordSidecar {
    public readonly root = el("div", "ct-kw-sidecar ct-kw-box", { role: "note", hidden: true });
    private hovered = false;
    private pinned = false;
    private lastSheet = false;
    private onLeaveCallback: (() => void) | null = null;
    private onEnterCallback: (() => void) | null = null;

    public constructor() {
        registeredSidecars.add(this);
        this.root.addEventListener("pointerenter", () => {
            this.hovered = true;
            this.onEnterCallback?.();
        });
        this.root.addEventListener("pointerleave", () => {
            this.hovered = false;
            activeCascade?.notifySidecarLeft();
            this.onLeaveCallback?.();
        });
    }

    public setHoverHooks(onEnter: () => void, onLeave: () => void): void {
        this.onEnterCallback = onEnter;
        this.onLeaveCallback = onLeave;
    }

    public get isHovered(): boolean {
        return this.hovered || Boolean(activeCascade?.isPointerOverCascade());
    }

    public setPinned(pinned: boolean): void {
        this.pinned = pinned;
        toggleClass(this.root, "is-pinned", pinned);
        this.refreshHint();
    }

    private refreshHint(): void {
        if (typeof this.root.querySelector !== "function") return;
        const existing = this.root.querySelector<HTMLElement>(":scope > .ct-kw-hint");
        if (this.lastSheet || this.root.hidden) {
            existing?.remove();
            return;
        }
        const hasNested = Boolean(this.root.querySelector(".ct-kw.is-nested-kw"));
        if (!hasNested && !this.pinned) {
            existing?.remove();
            return;
        }
        const hintEl = existing ?? el("div", "ct-kw-hint");
        hintEl.textContent = lockHintText(this.pinned, keywordLocale());
        toggleClass(hintEl, "is-locked", this.pinned);
        if (!existing) this.root.append(hintEl);
    }

    private lastDirectSig = "";

    public hide(): void {
        this.hovered = false;
        this.pinned = false;
        this.lastDirectSig = "";
        toggleClass(this.root, "is-pinned", false);
        setShown(this.root, false);
        activeCascade?.closeFromSidecar(this.root);
    }

    public sync(mainTip: HTMLElement, opts: SidecarSyncOptions): void {
        this.lastSheet = opts.sheet;
        const existingSheet = typeof mainTip.querySelector === "function"
            ? mainTip.querySelector<HTMLElement>(":scope > .ct-kw-sheet")
            : null;
        if (mainTip.hidden) {
            existingSheet?.remove();
            this.hide();
            return;
        }

        const directIds = collectKeywordsFromDom(mainTip);
        if (directIds.length === 0) {
            existingSheet?.remove();
            this.hide();
            return;
        }

        const directSig = `${keywordLocale()}|${opts.sheet ? "1" : "0"}|${directIds.join(",")}`;
        if (opts.sheet) {
            this.hide();
            const entries = buildDirectGlossaryEntries(directIds, true);
            if (entries.length === 0) {
                existingSheet?.remove();
                return;
            }
            const sheetEl = existingSheet ?? el("div", "ct-kw-sheet");
            sheetEl.replaceChildren(...entries);
            if (!existingSheet) mainTip.append(sheetEl);
            return;
        }

        existingSheet?.remove();
        this.root.dataset.nestedDir = opts.nestedDir ?? "right";
        if (this.lastDirectSig !== directSig || this.root.hidden) {
            const entries = buildDirectGlossaryEntries(directIds, true);
            if (entries.length === 0) {
                this.hide();
                return;
            }
            this.lastDirectSig = directSig;
            this.root.replaceChildren(...entries);
        }
        setShown(this.root, true);
        this.refreshHint();

        const vw = typeof window !== "undefined" ? window.innerWidth || 1280 : 1280;
        const vh = typeof window !== "undefined" ? window.innerHeight || 720 : 720;
        const gap = opts.gap ?? GAP;
        const minLeft = opts.minLeft ?? VIEWPORT_PAD;
        const maxRight = opts.maxRight ?? vw - VIEWPORT_PAD;
        const minTop = opts.minTop ?? VIEWPORT_PAD;
        const maxBottom = opts.maxBottom ?? vh - VIEWPORT_PAD;

        this.root.style.maxHeight = `${Math.max(140, maxBottom - minTop)}px`;
        const tipRect = mainTip.getBoundingClientRect();
        const sideW = this.root.offsetWidth;
        const sideH = this.root.offsetHeight;
        const avoid = opts.avoidRect ?? null;

        const clampX = (v: number) => Math.max(minLeft, Math.min(v, maxRight - sideW));
        const clampY = (v: number) => Math.max(minTop, Math.min(v, maxBottom - sideH));
        const fits = (cx: number, cy: number) =>
            cx >= minLeft - 0.5 && cx + sideW <= maxRight + 0.5 && cy >= minTop - 0.5 && cy + sideH <= maxBottom + 0.5;
        const overlaps = (cx: number, cy: number, r: RectLike, pad = 0) =>
            cx < r.right + pad && cx + sideW > r.left - pad && cy < r.bottom + pad && cy + sideH > r.top - pad;
        const overlapArea = (cx: number, cy: number, r: RectLike | null) => {
            if (!r) return 0;
            const ow = Math.max(0, Math.min(cx + sideW, r.right) - Math.max(cx, r.left));
            const oh = Math.max(0, Math.min(cy + sideH, r.bottom) - Math.max(cy, r.top));
            return ow * oh;
        };

        const rawCandidates: readonly (readonly [number, number])[] = [
            // 1. Right of main tooltip
            [tipRect.right + gap, clampY(tipRect.top)],
            // 2. Left of main tooltip
            [tipRect.left - gap - sideW, clampY(tipRect.top)],
            // 3. Below main tooltip
            [clampX(tipRect.left), tipRect.bottom + gap],
            // 4. Above main tooltip
            [clampX(tipRect.left), tipRect.top - gap - sideH],
        ];

        let chosen = rawCandidates.find(
            ([cx, cy]) => fits(cx, cy) && !overlaps(cx, cy, tipRect, 1) && (!avoid || !overlaps(cx, cy, avoid, 6)),
        );
        if (!chosen) {
            const clampedCandidates = rawCandidates.map(([cx, cy]) => [clampX(cx), clampY(cy)] as const);
            chosen = clampedCandidates.find(
                ([cx, cy]) => !overlaps(cx, cy, tipRect, 1) && (!avoid || !overlaps(cx, cy, avoid, 4)),
            );
            if (!chosen) {
                let bestScore = Infinity;
                for (const [cx, cy] of clampedCandidates) {
                    const score = overlapArea(cx, cy, avoid) * 10 + overlapArea(cx, cy, tipRect) * 4;
                    if (score < bestScore) {
                        bestScore = score;
                        chosen = [cx, cy];
                    }
                }
            }
        }

        const [x, y] = chosen ?? [clampX(tipRect.right + gap), clampY(tipRect.top)];
        const parent = this.root.offsetParent as HTMLElement | null;
        const pRect = parent ? parent.getBoundingClientRect() : opts.hostRect;
        const ox = pRect.left + (parent?.clientLeft ?? 0);
        const oy = pRect.top + (parent?.clientTop ?? 0);
        this.root.style.left = `${Math.round(x - ox)}px`;
        this.root.style.top = `${Math.round(y - oy)}px`;
    }
}

let popoverInstalled = false;

/**
 * Install one delegated progressive cascade popover manager on `#arena-hud`.
 * - Hovering/tapping `.ct-kw.is-interactive` on inline cards opens a compact single-keyword box.
 * - Hovering/tapping `.ct-kw.is-nested-kw` inside ANY sidecar or cascade box opens the next
 *   nested level cleanly beside it (arbitrary depth, cycle-safe, one card at a time on demand).
 */
export function installKeywordPopover(hudRoot: HTMLElement): void {
    if (popoverInstalled) return;
    popoverInstalled = true;

    const stack: CascadeLevel[] = [];
    const hoveredBoxes = new Set<HTMLElement>();
    let closeTimer = 0;

    const cancelClose = () => {
        if (closeTimer) {
            window.clearTimeout(closeTimer);
            closeTimer = 0;
        }
    };

    const trimTo = (keepCount: number) => {
        while (stack.length > keepCount) {
            const popped = stack.pop()!;
            hoveredBoxes.delete(popped.box);
            popped.box.remove();
        }
    };

    const closeAll = () => {
        cancelClose();
        trimTo(0);
    };

    const scheduleCloseIfIdle = () => {
        cancelClose();
        closeTimer = window.setTimeout(() => {
            closeTimer = 0;
            if (stack.length === 0) return;
            if (stack.some((l) => l.pinned)) return;
            if (hoveredBoxes.size > 0) return;
            // Keep open if pointer is still inside the originating sidecar or trigger
            const rootTrigger = stack[0].trigger;
            if (rootTrigger.matches(":hover")) return;
            trimTo(0);
            // Notify parent sidecars so tooltips can finish hiding if pointer left everything
            for (const sc of registeredSidecars) {
                if (!sc.root.hidden && !sc.isHovered) {
                    sc.root.dispatchEvent(new Event("kw-cascade-closed"));
                }
            }
        }, HOVER_GRACE_MS);
    };

    const placeCascadeBox = (box: HTMLElement, trigger: HTMLElement, parentBox: HTMLElement | null) => {
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 720;
        box.style.maxHeight = `${Math.max(140, vh - 2 * VIEWPORT_PAD)}px`;
        const bw = box.offsetWidth;
        const bh = box.offsetHeight;

        const trigRect = trigger.getBoundingClientRect();
        const inspector = trigger.closest<HTMLElement>(".hg-inspector");
        let x: number;
        let y: number;

        if (parentBox) {
            const pRect = parentBox.getBoundingClientRect();
            const nestedDir = parentBox.dataset.nestedDir;
            if (nestedDir === "below") {
                // In Hangar weapon library, sidecar sits between hg-tip and .hg-inspector;
                // open Level-2 neatly beneath the sidecar aligned to its left edge.
                x = Math.max(VIEWPORT_PAD, Math.min(pRect.left, vw - VIEWPORT_PAD - bw));
                y = pRect.bottom + GAP;
                if (y + bh > vh - VIEWPORT_PAD) {
                    const above = pRect.top - GAP - bh;
                    y = above >= VIEWPORT_PAD ? above : Math.max(VIEWPORT_PAD, vh - VIEWPORT_PAD - bh);
                }
            } else {
                // Default: open cleanly to the RIGHT of parent box, top-aligned with the parent box or hovered entry
                x = pRect.right + GAP;
                if (x + bw > vw - VIEWPORT_PAD) {
                    const leftCand = pRect.left - GAP - bw;
                    if (leftCand >= VIEWPORT_PAD) {
                        x = leftCand;
                    } else {
                        // Fall back cleanly below parent box
                        x = Math.max(VIEWPORT_PAD, Math.min(pRect.left, vw - VIEWPORT_PAD - bw));
                        y = pRect.bottom + GAP;
                        if (y + bh > vh - VIEWPORT_PAD) y = Math.max(VIEWPORT_PAD, pRect.top - GAP - bh);
                        box.style.left = `${Math.round(x)}px`;
                        box.style.top = `${Math.round(y)}px`;
                        return;
                    }
                }
                const entry = trigger.closest<HTMLElement>(".ct-kw-entry");
                const isFirstEntry = !entry || entry === parentBox.firstElementChild;
                const anchorTop = isFirstEntry ? pRect.top : entry.getBoundingClientRect().top - 8;
                y = Math.max(VIEWPORT_PAD, Math.min(anchorTop, vh - VIEWPORT_PAD - bh));
            }
        } else if (inspector) {
            // Inline keyword inside Hangar right-side inspector: anchor cleanly left of inspector!
            const inspRect = inspector.getBoundingClientRect();
            x = inspRect.left - GAP - bw >= VIEWPORT_PAD
                ? inspRect.left - GAP - bw
                : Math.max(VIEWPORT_PAD, trigRect.left - GAP - bw);
            y = Math.max(VIEWPORT_PAD, Math.min(trigRect.top - 4, vh - VIEWPORT_PAD - bh));
        } else {
            x = trigRect.right + GAP;
            if (x + bw > vw - VIEWPORT_PAD) {
                const leftCand = trigRect.left - GAP - bw;
                x = leftCand >= VIEWPORT_PAD ? leftCand : Math.max(VIEWPORT_PAD, vw - VIEWPORT_PAD - bw);
            }
            y = Math.max(VIEWPORT_PAD, Math.min(trigRect.top - 4, vh - VIEWPORT_PAD - bh));
            if (x < trigRect.right && x + bw > trigRect.left && y < trigRect.bottom && y + bh > trigRect.top) {
                y = trigRect.bottom + GAP + bh <= vh - VIEWPORT_PAD
                    ? trigRect.bottom + GAP
                    : Math.max(VIEWPORT_PAD, trigRect.top - GAP - bh);
            }
        }

        box.style.left = `${Math.round(x)}px`;
        box.style.top = `${Math.round(y)}px`;
    };

    const openFor = (termEl: HTMLElement, pin: boolean) => {
        const id = termEl.dataset.kw as KeywordId | undefined;
        const def = id ? KEYWORD_BY_ID[id] : undefined;
        if (!id || !def) return;

        cancelClose();

        // Determine parent level (if hovered inside an existing cascade box, trim deeper siblings)
        const parentCascadeEl = termEl.closest<HTMLElement>(".ct-kw-cascade");
        const parentSidecarEl = termEl.closest<HTMLElement>(".ct-kw-sidecar");
        let parentLevelIndex = -1;
        if (parentCascadeEl) {
            parentLevelIndex = stack.findIndex((l) => l.box === parentCascadeEl);
            if (parentLevelIndex < 0) return;
        }

        // Prevent cycles: don't open a keyword already shown in any ancestor box or originating sidecar
        for (let i = 0; i <= parentLevelIndex; i++) {
            if (stack[i].id === id) return;
        }
        if (parentSidecarEl) {
            if (parentSidecarEl.querySelector(`[data-kw-entry="${id}"]`)) return;
        }

        // If already open at the exact target depth for the same keyword & trigger, just keep it
        const targetIndex = parentLevelIndex + 1;
        if (stack[targetIndex] && stack[targetIndex].id === id && stack[targetIndex].trigger === termEl) {
            trimTo(targetIndex + 1);
            return;
        }
        if (targetIndex >= MAX_CASCADE_DEPTH) return;

        trimTo(targetIndex);

        const locale = keywordLocale();
        const inheritedDir =
            parentCascadeEl?.dataset.nestedDir ??
            parentSidecarEl?.dataset.nestedDir ??
            (termEl.closest(".hg-inspector") ? "below" : undefined);
        const box = el("div", "ct-kw-box ct-kw-cascade", {
            role: "tooltip",
            "data-kw-depth": String(targetIndex),
            ...(inheritedDir ? { "data-nested-dir": inheritedDir } : {}),
        }, [buildGlossaryEntry(def, locale, targetIndex + 1 < MAX_CASCADE_DEPTH)]);

        box.style.zIndex = String(65 + targetIndex);
        toggleClass(box, "is-pinned", pin);
        box.addEventListener("pointerenter", () => {
            cancelClose();
            hoveredBoxes.add(box);
            // Moving back onto an ancestor box trims deeper children only when hovering non-trigger body
        });
        box.addEventListener("pointerleave", () => {
            hoveredBoxes.delete(box);
            scheduleCloseIfIdle();
        });

        hudRoot.append(box);
        const parentBox = parentCascadeEl ?? parentSidecarEl ?? null;
        placeCascadeBox(box, termEl, parentBox);
        stack.push({ id, trigger: termEl, box, pinned: pin });
    };

    activeCascade = {
        closeAll,
        closeFromSidecar: (sidecarEl) => {
            if (stack.length > 0 && stack[0].trigger.closest(".ct-kw-sidecar") === sidecarEl) {
                closeAll();
            }
        },
        isPointerOverCascade: () => hoveredBoxes.size > 0,
        notifySidecarLeft: () => {
            if (stack.length > 0) scheduleCloseIfIdle();
        },
    };

    const findTrigger = (target: EventTarget | null): HTMLElement | null =>
        target instanceof Element
            ? target.closest<HTMLElement>(".ct-kw.is-interactive[data-kw], .ct-kw.is-nested-kw[data-kw]")
            : null;

    hudRoot.addEventListener("pointerover", (e) => {
        if (e.pointerType !== "mouse" || isTouch()) return;
        const term = findTrigger(e.target);
        if (!term) return;
        if (stack.some((l) => l.pinned) && !term.closest(".ct-kw-cascade, .ct-kw-sidecar")) return;
        openFor(term, false);
    });

    hudRoot.addEventListener("pointerout", (e) => {
        if (e.pointerType !== "mouse" || stack.length === 0) return;
        const term = findTrigger(e.target);
        if (!term) return;
        const related = e.relatedTarget instanceof Element ? e.relatedTarget : null;
        if (related && (related.closest(".ct-kw-cascade") || related.closest(".ct-kw-sidecar"))) return;
        scheduleCloseIfIdle();
    });

    hudRoot.addEventListener("focusin", (e) => {
        const term = findTrigger(e.target);
        if (term && term.matches(":focus-visible")) openFor(term, false);
    });

    hudRoot.addEventListener("focusout", (e) => {
        if (stack.length === 0 || stack.some((l) => l.pinned)) return;
        const related = e.relatedTarget instanceof Element ? e.relatedTarget : null;
        if (!related || !related.closest(".ct-kw-cascade, .ct-kw-sidecar, .ct-kw.is-interactive")) {
            closeAll();
        }
    });

    hudRoot.addEventListener("click", (e) => {
        const term = findTrigger(e.target);
        if (term) {
            e.stopPropagation();
            const existingIdx = stack.findIndex((l) => l.trigger === term && l.pinned);
            if (existingIdx >= 0) trimTo(existingIdx);
            else openFor(term, true);
            return;
        }
        if (stack.length > 0 && !(e.target instanceof Element && e.target.closest(".ct-kw-cascade, .ct-kw-sidecar"))) {
            closeAll();
        }
    });

    window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
            if (stack.length > 0) closeAll();
            for (const ctrl of lockableTooltips) {
                if (ctrl.isPinned()) ctrl.unpin();
            }
            return;
        }
        if (e.key === "Alt" && !e.repeat && !e.ctrlKey && !e.metaKey) {
            const active = document.activeElement;
            if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return;
            for (const ctrl of lockableTooltips) {
                if (ctrl.isVisible()) {
                    e.preventDefault();
                    ctrl.togglePin();
                    break;
                }
            }
        }
    });
    window.addEventListener(
        "pointerdown",
        (e) => {
            if (e.button !== 0) return;
            const target = e.target;
            if (target instanceof Element && target.closest(".ct-kw-sidecar, .ct-kw-cascade")) return;
            for (const ctrl of lockableTooltips) {
                if (ctrl.isPinned() && !ctrl.contains(target)) {
                    ctrl.unpin();
                }
            }
        },
        true,
    );
    window.addEventListener("scroll", () => {
        if (stack.length > 0) closeAll();
    }, true);
}
