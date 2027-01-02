import { bakeSurface, canvasEpoch, createTrackedCanvas, releaseCanvasBacking, releaseSurface, type CachedSurface } from "./canvasGuard";

export const CANVAS_FONT = 'Ubuntu, "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", "Segoe UI", system-ui, -apple-system, sans-serif';

interface CachedText {
    canvas: CachedSurface;
    ctx?: CanvasRenderingContext2D;
    width: number;
    height: number;
    baselineY: number;
    /** Room for the outline left and right of the text. */
    pad: number;
    lastUsed: number;
}

/**
 * Zero-churn LRU offscreen bitmap cache for static outlined Canvas 2D text
 * (player names, leaderboard names, stat labels, upgrade titles), plus a direct
 * zero-allocation path for rapidly changing numbers (FPS, live score, raw HP).
 */
export class TextCache {
    private cache = new Map<string, CachedText>();
    private canvasPool: (CachedText & { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D })[] = [];
    private worldScratch?: CachedText & { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };
    private worldScratchKey = "";
    private transientSlots = new Map<number, { sig: string; item: CachedText & { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } }>();
    private transientShared = new Map<string, CachedText & { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }>();
    private measureCtx: CanvasRenderingContext2D | null = null;
    private maxEntries: number;
    private frame = 0;
    private epoch = canvasEpoch();
    public misses = 0;

    public constructor(maxEntries = 384) {
        this.maxEntries = maxEntries;
    }

    private getMeasureCtx(): CanvasRenderingContext2D {
        if (!this.measureCtx) {
            this.measureCtx = createTrackedCanvas(1, 1).getContext("2d")!;
        }
        return this.measureCtx;
    }

    private releaseCachedItem(item: CachedText, allowPool: boolean): void {
        if (item.ctx && allowPool && this.canvasPool.length < 32) {
            this.canvasPool.push(item as CachedText & { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D });
        } else {
            releaseSurface(item.canvas);
        }
    }

    private syncEpoch(): void {
        const cur = canvasEpoch();
        if (this.epoch === cur) return;
        this.epoch = cur;
        this.discardAll();
    }

    /** Discards cached bitmaps, scratch surface, and pool canvases so lost backing stores are never reused. */
    public discardAll(): void {
        for (const item of this.cache.values()) releaseSurface(item.canvas);
        this.cache.clear();
        for (const item of this.canvasPool) releaseCanvasBacking(item.canvas);
        this.canvasPool.length = 0;
        if (this.worldScratch) {
            releaseCanvasBacking(this.worldScratch.canvas);
            this.worldScratch = undefined;
        }
        this.worldScratchKey = "";
        for (const { item } of this.transientSlots.values()) releaseCanvasBacking(item.canvas);
        this.transientSlots.clear();
        for (const item of this.transientShared.values()) releaseCanvasBacking(item.canvas);
        this.transientShared.clear();
    }

    public beginFrame(): void {
        this.syncEpoch();
        this.frame++;
        if (this.cache.size > this.maxEntries) {
            this.evict();
        }
        if (this.transientSlots.size > 40) {
            const cutoff = this.frame - 30;
            for (const [k, slot] of this.transientSlots) {
                if (slot.item.lastUsed < cutoff) {
                    this.transientSlots.delete(k);
                    this.releaseCachedItem(slot.item, true);
                }
            }
        }
        if (this.transientShared.size > 32) {
            const cutoff = this.frame - 120;
            for (const [k, item] of this.transientShared) {
                if (item.lastUsed < cutoff) {
                    this.transientShared.delete(k);
                    this.releaseCachedItem(item, true);
                }
            }
        }
    }

    public clear(): void {
        for (const item of this.cache.values()) {
            this.releaseCachedItem(item, true);
        }
        this.cache.clear();
        this.worldScratchKey = "";
        for (const { item } of this.transientSlots.values()) {
            this.releaseCachedItem(item, true);
        }
        this.transientSlots.clear();
        for (const item of this.transientShared.values()) {
            this.releaseCachedItem(item, true);
        }
        this.transientShared.clear();
    }

    /**
     * Cached outlined text blit for static/semi-static labels.
     * Quantizes fontSize to 2px buckets so smooth FOV transitions don't thrash the cache.
     */
    public drawOutlined(
        ctx: CanvasRenderingContext2D,
        text: string,
        x: number,
        y: number,
        fontSize: number,
        fillStyle = "#ffffff",
        strokeStyle = "#333333",
        strokeRatio = 0.22,
        align: "center" | "left" | "right" = "center",
        fontFamily = CANVAS_FONT,
        subpixel = false
    ): number {
        if (!text) return 0;
        const bucketSz = Math.max(10, Math.round(fontSize / 2) * 2);
        const item = this.getOutlined(text, bucketSz, fillStyle, strokeStyle, strokeRatio, fontFamily);
        const scale = fontSize / bucketSz;
        const drawW = item.width * scale;
        const drawH = item.height * scale;
        let drawX = x;
        if (align === "center") drawX = x - drawW * 0.5;
        else if (align === "right") drawX = x - drawW;
        const drawY = y - item.baselineY * scale;

        if (!subpixel && Math.abs(scale - 1) < 0.01) {
            ctx.drawImage(item.canvas, Math.round(drawX), Math.round(drawY));
        } else {
            ctx.drawImage(item.canvas, drawX, drawY, drawW, drawH);
        }
        return drawW;
    }

    /** Cached outlined bitmap at exactly `fontSize` pixels, for callers that place the text themselves. */
    public getOutlined(
        text: string,
        fontSize: number,
        fillStyle: string,
        strokeStyle: string,
        strokeRatio = 0.22,
        fontFamily = CANVAS_FONT
    ): Readonly<CachedText> {
        this.syncEpoch();
        const key = `${fontSize}|${fillStyle}|${strokeStyle}|${strokeRatio}|${fontFamily}|${text}`;
        let item = this.cache.get(key);
        if (!item) {
            item = this.rasterize(text, fontSize, fillStyle, strokeStyle, strokeRatio, fontFamily);
            this.cache.set(key, item);
            this.misses++;
        }
        item.lastUsed = this.frame;
        return item;
    }

    /** f24 bitmap; tween intermediates share one scratch surface instead of entering the LRU. */
    public getWorldText(text: string, size: number, rasterScale: number, fill: string, stroke: string,
        transient: boolean): Readonly<Pick<CachedText, "canvas" | "width" | "height">> {
        this.syncEpoch();
        const key = `world|${size}|${rasterScale}|${fill}|${stroke}|${text}`;
        let item = this.cache.get(key);
        if (!item && transient && key === this.worldScratchKey) item = this.worldScratch;
        if (!item) {
            const mc = this.getMeasureCtx();
            mc.font = `${size}px ${CANVAS_FONT}`;
            const pad = Math.trunc(size * 0.4);
            const width = Math.max(1, Math.trunc((mc.measureText(text).width + 2 * pad) * rasterScale));
            const height = Math.max(1, Math.trunc(Math.fround(size * 1.4 * rasterScale)));
            const fontSize = size * rasterScale;
            const baselineY = Math.trunc(height / 2);
            const x = Math.trunc(pad * rasterScale);
            const paintText = (c: CanvasRenderingContext2D): void => {
                c.font = `${fontSize}px ${CANVAS_FONT}`;
                c.textAlign = "start";
                c.textBaseline = "middle";
                c.lineJoin = "round";
                c.lineWidth = fontSize * 0.2;
                c.strokeStyle = stroke;
                c.fillStyle = fill;
                c.strokeText(text, x, baselineY);
                c.fillText(text, x, baselineY);
            };
            if (transient) {
                const scratch = this.worldScratch || this.takeCanvas();
                const { ctx: c, canvas } = scratch;
                if (canvas.width === width && canvas.height === height) {
                    c.clearRect(0, 0, width, height);
                } else {
                    if (canvas.width !== width) canvas.width = width;
                    if (canvas.height !== height) canvas.height = height;
                }
                paintText(c);
                scratch.width = width;
                scratch.height = height;
                scratch.baselineY = baselineY;
                this.worldScratch = scratch;
                this.worldScratchKey = key;
                item = scratch;
            } else {
                const surface = bakeSurface(width, height, true, paintText);
                item = { canvas: surface, width, height, baselineY, pad, lastUsed: this.frame };
                this.cache.set(key, item);
                this.misses++;
            }
        }
        item.lastUsed = this.frame;
        return item;
    }

    private takeCanvas(): CachedText & { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
        const item = this.canvasPool.pop();
        if (item) return item;
        const canvas = createTrackedCanvas();
        return { canvas, ctx: canvas.getContext("2d")!, width: 1, height: 1, baselineY: 0.5, pad: 0, lastUsed: this.frame };
    }

    /**
     * Per-slot transient outlined bitmap (e.g. ~10Hz live Sandbox dummy DPS readouts):
     * reuses one offscreen canvas per slot in place without polluting the main LRU cache.
     */
    public getTransientOutlined(
        slotKey: number,
        text: string,
        fontSize: number,
        fillStyle: string,
        strokeStyle: string,
        strokeRatio = 0.24,
        fontFamily = CANVAS_FONT
    ): Readonly<CachedText> {
        this.syncEpoch();
        const sig = `${fontSize}|${fillStyle}|${strokeStyle}|${strokeRatio}|${fontFamily}|${text}`;
        let slot = this.transientSlots.get(slotKey);
        if (slot && slot.sig === sig) {
            slot.item.lastUsed = this.frame;
            return slot.item;
        }
        const item = slot ? slot.item : this.takeCanvas();
        this.paintOutlinedInto(item, text, fontSize, fillStyle, strokeStyle, strokeRatio, fontFamily);
        if (slot) {
            slot.sig = sig;
        } else {
            if (this.transientSlots.size >= 48) {
                const oldestKey = this.transientSlots.keys().next().value;
                if (oldestKey !== undefined) {
                    const evicted = this.transientSlots.get(oldestKey)!;
                    this.transientSlots.delete(oldestKey);
                    this.releaseCachedItem(evicted.item, true);
                }
            }
            this.transientSlots.set(slotKey, { sig, item });
        }
        return item;
    }

    /**
     * Bounded LRU for bursty transient popups (e.g. damage numbers) that deduplicates identical labels
     * without polluting the main static name/label cache.
     */
    public getTransientSharedOutlined(
        text: string,
        fontSize: number,
        fillStyle: string,
        strokeStyle: string,
        strokeRatio = 0.24,
        fontFamily = CANVAS_FONT
    ): Readonly<CachedText> {
        this.syncEpoch();
        const sig = `${fontSize}|${fillStyle}|${strokeStyle}|${strokeRatio}|${fontFamily}|${text}`;
        const existing = this.transientShared.get(sig);
        if (existing) {
            existing.lastUsed = this.frame;
            this.transientShared.delete(sig);
            this.transientShared.set(sig, existing);
            return existing;
        }
        let item: CachedText & { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };
        if (this.transientShared.size >= 48) {
            const oldestKey = this.transientShared.keys().next().value!;
            item = this.transientShared.get(oldestKey)!;
            this.transientShared.delete(oldestKey);
        } else {
            item = this.takeCanvas();
        }
        this.paintOutlinedInto(item, text, fontSize, fillStyle, strokeStyle, strokeRatio, fontFamily);
        this.transientShared.set(sig, item);
        return item;
    }

    private rasterize(
        text: string,
        fontSize: number,
        fillStyle: string,
        strokeStyle: string,
        strokeRatio: number,
        fontFamily: string
    ): CachedText {
        const mc = this.getMeasureCtx();
        const font = `700 ${fontSize}px ${fontFamily}`;
        mc.font = font;
        const metrics = mc.measureText(text);
        const lineWidth = Math.max(1.5, fontSize * strokeRatio);
        const pad = Math.ceil(lineWidth + 3);
        const w = Math.max(1, Math.ceil(metrics.width + pad * 2));
        const h = Math.max(1, Math.ceil(fontSize * 1.45 + pad * 2));
        const cy = h * 0.5;
        const surface = bakeSurface(w, h, true, (c) => {
            c.font = font;
            c.textAlign = "left";
            c.textBaseline = "middle";
            c.lineJoin = "round";
            c.lineCap = "round";
            c.lineWidth = lineWidth;
            c.strokeStyle = strokeStyle;
            c.fillStyle = fillStyle;
            c.strokeText(text, pad, cy);
            c.fillText(text, pad, cy);
        });
        return { canvas: surface, width: w, height: h, baselineY: cy, pad, lastUsed: this.frame };
    }

    private paintOutlinedInto(
        item: CachedText & { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D },
        text: string,
        fontSize: number,
        fillStyle: string,
        strokeStyle: string,
        strokeRatio: number,
        fontFamily: string
    ): void {
        const { canvas, ctx: c } = item;
        const font = `700 ${fontSize}px ${fontFamily}`;
        c.font = font;
        const metrics = c.measureText(text);
        const lineWidth = Math.max(1.5, fontSize * strokeRatio);
        const pad = Math.ceil(lineWidth + 3);
        const w = Math.max(1, Math.ceil(metrics.width + pad * 2));
        const h = Math.max(1, Math.ceil(fontSize * 1.45 + pad * 2));
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        } else {
            c.clearRect(0, 0, w, h);
        }

        c.font = font;
        c.textAlign = "left";
        c.textBaseline = "middle";
        c.lineJoin = "round";
        c.lineCap = "round";
        c.lineWidth = lineWidth;
        c.strokeStyle = strokeStyle;
        c.fillStyle = fillStyle;
        const cy = h * 0.5;
        c.strokeText(text, pad, cy);
        c.fillText(text, pad, cy);

        item.width = w;
        item.height = h;
        item.baselineY = cy;
        item.pad = pad;
        item.lastUsed = this.frame;
    }

    private evict(): void {
        const cutoff = this.frame - 180;
        for (const [k, v] of this.cache) {
            if (v.lastUsed < cutoff) {
                this.cache.delete(k);
                this.releaseCachedItem(v, true);
            }
        }
        if (this.cache.size > this.maxEntries) {
            const over = this.cache.size - Math.floor(this.maxEntries * 0.75);
            let removed = 0;
            for (const [k, v] of this.cache) {
                this.cache.delete(k);
                this.releaseCachedItem(v, true);
                if (++removed >= over) break;
            }
        }
    }
}
