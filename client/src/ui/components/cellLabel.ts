import { getCatalogLocale, onLocaleChange } from "../../i18n";

/** Cells narrower than this outer width hide their text label (43-ui-style §3.3). */
export const MIN_NAMED_CELL_PX = 40;
/** Minimum horizontal text compression factor; font-size itself never drops below 11px. */
export const MIN_LABEL_SCALE_X = 0.8;

const DEFAULT_FONT_STACK =
    'Ubuntu, "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", "Segoe UI", system-ui, -apple-system, sans-serif';
const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

export type CellLabelLines = 0 | 1 | 2;

export interface CellLabelLayout {
    readonly text: string;
    readonly lines: 1 | 2;
    readonly scaleX: number;
}

interface TrackedCell {
    readonly cell: HTMLElement;
    readonly lbl: HTMLElement;
    getText: () => string;
    readonly onLinesChange?: (lines: CellLabelLines) => void;
    lastOuterW: number;
    lastInnerW: number;
    lastFontPx: number;
    lastLocale: string;
    lastRaw: string;
    lines: CellLabelLines;
    fitted: boolean;
}

let measureCtx: CanvasRenderingContext2D | null | undefined;
let activeFontStack = DEFAULT_FONT_STACK;
let lastCanvasFont = "";
const segmentWidthCache = new Map<string, number>();
const layoutCache = new Map<string, CellLabelLayout>();

const trackedByCell = new WeakMap<HTMLElement, TrackedCell>();
const trackedSet = new Set<TrackedCell>();
let resizeObserver: ResizeObserver | undefined;
let localeHooked = false;
let fontsHooked = false;

function getMeasureCtx(): CanvasRenderingContext2D | null {
    if (measureCtx === undefined) {
        if (typeof document !== "undefined") {
            const stack = getComputedStyle(document.documentElement).getPropertyValue("--ct-font").trim();
            if (stack) activeFontStack = stack;
            measureCtx = document.createElement("canvas").getContext("2d");
        } else {
            measureCtx = null;
        }
    }
    return measureCtx;
}

function measureTextPx(text: string, fontPx: number): number {
    const key = `${fontPx}|${text}`;
    const cached = segmentWidthCache.get(key);
    if (cached !== undefined) return cached;

    const ctx = getMeasureCtx();
    let width: number;
    if (ctx) {
        const font = `700 ${fontPx}px ${activeFontStack}`;
        if (font !== lastCanvasFont) {
            ctx.font = font;
            lastCanvasFont = font;
        }
        width = ctx.measureText(text).width;
    } else {
        let est = 0;
        for (const ch of text) est += CJK_RE.test(ch) ? fontPx : fontPx * 0.58;
        width = est;
    }
    if (segmentWidthCache.size >= 4000) segmentWidthCache.clear();
    segmentWidthCache.set(key, width);
    return width;
}

function clampScaleX(availPx: number, textPx: number): number {
    if (textPx <= availPx || textPx <= 0) return 1;
    const raw = Math.max(MIN_LABEL_SCALE_X, availPx / textPx);
    return Math.floor(raw * 1000) / 1000;
}

/**
 * Unified cell label layout shared by barrel, spell, etched, and core cells:
 * - Chinese (or CJK text without spaces): always 1 line, never wraps, never ellipsizes.
 * - English: 1 line if it fits; otherwise wraps at the cleanest word boundary into 2 lines
 *   without breaking words or ellipsizing.
 * - If still slightly wider than `availPx`, compresses horizontally with `scaleX` (min 0.8).
 * Results are memoized by `(locale, fontPx, availPx, text)`.
 */
export function computeCellLabelLayout(
    raw: string,
    availPx: number,
    fontPx = 11,
    locale = getCatalogLocale(),
): CellLabelLayout {
    const text = raw.trim();
    const qAvail = Math.max(1, Math.floor(availPx * 2) / 2);
    const qFont = Math.max(11, Math.round(fontPx * 2) / 2);
    const key = `${locale}|${qFont}|${qAvail}|${text}`;
    const cached = layoutCache.get(key);
    if (cached) return cached;

    let result: CellLabelLayout;
    const fullW = measureTextPx(text, qFont);
    if (locale === "zh" || (CJK_RE.test(text) && !text.includes(" "))) {
        result = { text, lines: 1, scaleX: clampScaleX(qAvail, fullW) };
    } else if (fullW <= qAvail) {
        result = { text, lines: 1, scaleX: 1 };
    } else {
        // Split only on regular spaces; non-breaking spaces (\u00a0) keep tokens like "Mana Ⅰ" together.
        const words = text.split(/ +/).filter(Boolean);
        if (words.length <= 1) {
            result = { text, lines: 1, scaleX: clampScaleX(qAvail, fullW) };
        } else {
            let bestLine1 = words[0];
            let bestLine2 = words.slice(1).join(" ");
            let bestMaxW = Infinity;
            let bestDiff = Infinity;
            for (let i = 1; i < words.length; i++) {
                const l1 = words.slice(0, i).join(" ");
                const l2 = words.slice(i).join(" ");
                const w1 = measureTextPx(l1, qFont);
                const w2 = measureTextPx(l2, qFont);
                const maxW = Math.max(w1, w2);
                const diff = Math.abs(w1 - w2);
                if (maxW < bestMaxW - 0.05 || (Math.abs(maxW - bestMaxW) <= 0.05 && diff < bestDiff)) {
                    bestMaxW = maxW;
                    bestDiff = diff;
                    bestLine1 = l1;
                    bestLine2 = l2;
                }
            }
            result = {
                text: `${bestLine1}\n${bestLine2}`,
                lines: 2,
                scaleX: clampScaleX(qAvail, bestMaxW),
            };
        }
    }

    if (layoutCache.size >= 4000) layoutCache.clear();
    layoutCache.set(key, result);
    return result;
}

/** Resolves effective outer width (accounting for borderless nested `.pn-ware > .ct-cell`) and inner width. */
function readCellWidths(
    cell: HTMLElement,
    entry?: ResizeObserverEntry,
): { outerW: number; innerW: number; borderW: number } {
    let outerW: number;
    let innerW: number;
    if (entry?.borderBoxSize?.length && entry.contentBoxSize?.length) {
        outerW = entry.borderBoxSize[0].inlineSize;
        innerW = entry.contentBoxSize[0].inlineSize;
    } else {
        outerW = cell.offsetWidth;
        innerW = cell.clientWidth;
    }
    let borderW = Math.max(0, outerW - innerW);
    if (borderW < 2 && outerW > 0 && cell.parentElement?.classList.contains("ct-cell")) {
        const parentOuter = cell.parentElement.offsetWidth;
        if (parentOuter > outerW) {
            borderW = parentOuter - innerW;
            outerW = parentOuter;
        }
    }
    return { outerW, innerW, borderW };
}

function readFontPx(lbl: HTMLElement): number {
    if (typeof getComputedStyle === "undefined") return 11;
    const parsed = parseFloat(getComputedStyle(lbl).fontSize);
    return Number.isFinite(parsed) && parsed >= 11 ? parsed : 11;
}

function applyTrackedLayout(
    item: TrackedCell,
    outerW: number,
    innerW: number,
    borderW: number,
    fontPx: number,
    force = false,
): CellLabelLines {
    const qOuter = Math.round(outerW * 2) / 2;
    const qInner = Math.round(innerW * 2) / 2;
    const qFont = Math.round(fontPx * 2) / 2;
    const locale = getCatalogLocale();
    const raw = item.getText();

    if (
        !force &&
        item.fitted &&
        item.lastOuterW === qOuter &&
        item.lastInnerW === qInner &&
        item.lastFontPx === qFont &&
        item.lastLocale === locale &&
        item.lastRaw === raw
    ) {
        return item.lines;
    }

    item.lastOuterW = qOuter;
    item.lastInnerW = qInner;
    item.lastFontPx = qFont;
    item.lastLocale = locale;
    item.lastRaw = raw;
    item.fitted = true;

    const prevLines = item.lines;

    if (qOuter < MIN_NAMED_CELL_PX) {
        item.lines = 0;
        item.cell.classList.add("is-lbl-hidden");
        item.cell.classList.remove("is-two-line");
        if (item.lbl.style.getPropertyValue("--lbl-sx")) item.lbl.style.removeProperty("--lbl-sx");
        if (item.lbl.textContent !== raw) item.lbl.textContent = raw;
    } else {
        // Allow up to 1px of text overhang onto each side of a >=3px tile border (keeps >=2px outer frame clear).
        const bleed = borderW >= 5 ? 2 : 0;
        const availPx = Math.max(20, qInner + bleed);
        const layout = computeCellLabelLayout(raw, availPx, qFont, locale);
        item.lines = layout.lines;
        item.cell.classList.remove("is-lbl-hidden");
        item.cell.classList.toggle("is-two-line", layout.lines === 2);
        if (item.lbl.textContent !== layout.text) item.lbl.textContent = layout.text;
        if (layout.scaleX < 0.999) {
            const sx = String(layout.scaleX);
            if (item.lbl.style.getPropertyValue("--lbl-sx") !== sx) item.lbl.style.setProperty("--lbl-sx", sx);
        } else if (item.lbl.style.getPropertyValue("--lbl-sx")) {
            item.lbl.style.removeProperty("--lbl-sx");
        }
    }

    if (item.lines !== prevLines) {
        item.onLinesChange?.(item.lines);
    }
    return item.lines;
}

function handleResizeEntries(entries: ResizeObserverEntry[]): void {
    // Batch all layout/style reads first, then apply DOM writes to avoid read-after-write thrashing.
    const updates: { item: TrackedCell; outerW: number; innerW: number; borderW: number; fontPx: number }[] = [];
    for (const entry of entries) {
        const cell = entry.target as HTMLElement;
        const item = trackedByCell.get(cell);
        if (!item || !cell.isConnected) continue;
        const { outerW, innerW, borderW } = readCellWidths(cell, entry);
        if (outerW <= 0 || innerW <= 0) continue;
        const qOuter = Math.round(outerW * 2) / 2;
        const qInner = Math.round(innerW * 2) / 2;
        const locale = getCatalogLocale();
        const raw = item.getText();
        if (item.fitted && item.lastOuterW === qOuter && item.lastInnerW === qInner && item.lastLocale === locale && item.lastRaw === raw) {
            continue;
        }
        updates.push({ item, outerW, innerW, borderW, fontPx: readFontPx(item.lbl) });
    }
    for (const u of updates) {
        applyTrackedLayout(u.item, u.outerW, u.innerW, u.borderW, u.fontPx);
    }
}

function ensureHooks(): void {
    if (!resizeObserver && typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(handleResizeEntries);
    }
    if (!localeHooked) {
        localeHooked = true;
        onLocaleChange(() => refitAllCellLabels());
    }
    if (!fontsHooked && typeof document !== "undefined" && document.fonts?.ready) {
        fontsHooked = true;
        void document.fonts.ready.then(() => {
            segmentWidthCache.clear();
            layoutCache.clear();
            refitAllCellLabels(true);
        });
    }
}

export interface AttachCellLabelOptions {
    readonly getText: () => string;
    readonly onLinesChange?: (lines: CellLabelLines) => void;
}

/**
 * Registers a `.ct-cell` and its `.ct-cell-lbl` with the unified label layout engine.
 * Sets initial text immediately and refits whenever the cell's size or app locale changes.
 */
export function attachCellLabel(cell: HTMLElement, lbl: HTMLElement, options: AttachCellLabelOptions): void {
    ensureHooks();
    const initialRaw = options.getText();
    // Apply a sensible default layout before first layout so cells never flash broken text.
    const pre = computeCellLabelLayout(initialRaw, 46, 11);
    lbl.textContent = pre.text;
    cell.classList.toggle("is-two-line", pre.lines === 2);

    const item: TrackedCell = {
        cell,
        lbl,
        getText: options.getText,
        onLinesChange: options.onLinesChange,
        lastOuterW: -1,
        lastInnerW: -1,
        lastFontPx: -1,
        lastLocale: "",
        lastRaw: "",
        lines: pre.lines,
        fitted: false,
    };
    trackedByCell.set(cell, item);
    trackedSet.add(item);
    resizeObserver?.observe(cell);
}

/** Replaces the text resolver of a tracked cell (e.g. etched barrel quality label) and refits if laid out. */
export function updateCellLabelText(cell: HTMLElement, getText: () => string): void {
    const item = trackedByCell.get(cell);
    if (!item) return;
    item.getText = getText;
    if (cell.isConnected && cell.offsetWidth > 0) {
        syncCellLabelNow(cell, true);
    } else {
        const pre = computeCellLabelLayout(getText(), 46, 11);
        item.lbl.textContent = pre.text;
        item.cell.classList.toggle("is-two-line", pre.lines === 2);
        item.fitted = false;
    }
}

/** Synchronously fits a single cell if it currently has non-zero layout dimensions, returning its line count. */
export function syncCellLabelNow(cell: HTMLElement, force = false): CellLabelLines {
    const item = trackedByCell.get(cell);
    if (!item) return 0;
    if (!cell.isConnected) return item.lines;
    const { outerW, innerW, borderW } = readCellWidths(cell);
    if (outerW <= 0 || innerW <= 0) return item.lines;
    return applyTrackedLayout(item, outerW, innerW, borderW, readFontPx(item.lbl), force);
}

/** Current fitted line count (`0` hidden/unlabeled, `1` single line, `2` two lines) for a cell. */
export function cellLabelLines(cell: HTMLElement): CellLabelLines {
    return trackedByCell.get(cell)?.lines ?? 0;
}

/** Re-measures all connected tracked cells (called on locale or UI-scale change, never per frame or scroll). */
export function refitAllCellLabels(force = false): void {
    const updates: { item: TrackedCell; outerW: number; innerW: number; borderW: number; fontPx: number }[] = [];
    for (const item of trackedSet) {
        if (!item.cell.isConnected) continue;
        const { outerW, innerW, borderW } = readCellWidths(item.cell);
        if (outerW <= 0 || innerW <= 0) continue;
        updates.push({ item, outerW, innerW, borderW, fontPx: readFontPx(item.lbl) });
    }
    for (const u of updates) {
        applyTrackedLayout(u.item, u.outerW, u.innerW, u.borderW, u.fontPx, force);
    }
}

/** Stops observing all tracked `.ct-cell` nodes within `root` (including `root` itself) to avoid detached leaks. */
export function releaseCellLabels(root: HTMLElement | null | undefined): void {
    if (!root) return;
    const release = (cell: HTMLElement) => {
        const item = trackedByCell.get(cell);
        if (!item) return;
        resizeObserver?.unobserve(cell);
        trackedSet.delete(item);
        trackedByCell.delete(cell);
    };
    release(root);
    for (const cell of root.querySelectorAll<HTMLElement>(".ct-cell")) {
        release(cell);
    }
}
