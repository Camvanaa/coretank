import { canvasEpoch, createTrackedCanvas, releaseCanvasBacking } from "./canvasGuard";

export const CANVAS_FONT = 'Ubuntu, "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", "Segoe UI", system-ui, -apple-system, sans-serif';

interface CachedText {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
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
    private canvasPool: CachedText[] = [];
    private worldScratch?: CachedText;
    private worldScratchKey = "";
    private transientSlots = new Map<number, { sig: string; item: CachedText }>();
    private maxEntries: number;
    private frame = 0;
    private epoch = canvasEpoch();
    public misses = 0;

    public constructor(maxEntries = 384) {
        this.maxEntries = maxEntries;
    }

    private syncEpoch(): void {
        const cur = canvasEpoch();
        if (this.epoch === cur) return;
        this.epoch = cur;
        this.discardAll();
    }

    /** Discards cached bitmaps, scratch surface, and pool canvases so lost backing stores are never reused. */
    public discardAll(): void {
        for (const item of this.cache.values()) releaseCanvasBacking(item.canvas);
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
    }

    public beginFrame(): void {
        this.syncEpoch();
        this.frame++;
        if (this.cache.size > this.maxEntries) {
            this.evict();
        }
        if (this.transientSlots.size > 24) {
            const cutoff = this.frame - 30;
            for (const [k, slot] of this.transientSlots) {
                if (slot.item.lastUsed < cutoff) {
                    this.transientSlots.delete(k);
                    if (this.canvasPool.length < 128) this.canvasPool.push(slot.item);
                    else releaseCanvasBacking(slot.item.canvas);
                }
            }
        }
    }

    public clear(): void {
        for (const item of this.cache.values()) {
            if (this.canvasPool.length < 128) this.canvasPool.push(item);
            else releaseCanvasBacking(item.canvas);
        }
        this.cache.clear();
        this.worldScratchKey = "";
        for (const { item } of this.transientSlots.values()) {
            if (this.canvasPool.length < 128) this.canvasPool.push(item);
            else releaseCanvasBacking(item.canvas);
        }
        this.transientSlots.clear();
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
            item = (transient && this.worldScratch) || this.takeCanvas();
            const { ctx: c, canvas } = item;
            // WASM measures first at nominal size, then rasters at the viewport's text scale.
            c.font = `${size}px ${CANVAS_FONT}`;
            const pad = Math.trunc(size * 0.4);
            const width = Math.max(1, Math.trunc((c.measureText(text).width + 2 * pad) * rasterScale));
            const height = Math.max(1, Math.trunc(Math.fround(size * 1.4 * rasterScale)));
            if (canvas.width === width && canvas.height === height) {
                c.clearRect(0, 0, width, height);
            } else {
                if (canvas.width !== width) canvas.width = width;
                if (canvas.height !== height) canvas.height = height;
            }
            const fontSize = size * rasterScale;
            c.font = `${fontSize}px ${CANVAS_FONT}`;
            c.textAlign = "start";
            c.textBaseline = "middle";
            c.lineJoin = "round";
            c.lineWidth = fontSize * 0.2;
            c.strokeStyle = stroke;
            c.fillStyle = fill;
            item.baselineY = Math.trunc(canvas.height / 2);
            const x = Math.trunc(pad * rasterScale);
            c.strokeText(text, x, item.baselineY);
            c.fillText(text, x, item.baselineY);
            item.width = canvas.width;
            item.height = canvas.height;
            if (transient) {
                this.worldScratch = item;
                this.worldScratchKey = key;
            } else {
                this.cache.set(key, item);
                this.misses++;
            }
        }
        item.lastUsed = this.frame;
        return item;
    }

    private takeCanvas(): CachedText {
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
            if (this.transientSlots.size >= 32) {
                const oldestKey = this.transientSlots.keys().next().value;
                if (oldestKey !== undefined) {
                    const evicted = this.transientSlots.get(oldestKey)!;
                    this.transientSlots.delete(oldestKey);
                    if (this.canvasPool.length < 128) this.canvasPool.push(evicted.item);
                    else releaseCanvasBacking(evicted.item.canvas);
                }
            }
            this.transientSlots.set(slotKey, { sig, item });
        }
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
        const item = this.takeCanvas();
        this.paintOutlinedInto(item, text, fontSize, fillStyle, strokeStyle, strokeRatio, fontFamily);
        return item;
    }

    private paintOutlinedInto(
        item: CachedText,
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
                if (this.canvasPool.length < 128) this.canvasPool.push(v);
                else releaseCanvasBacking(v.canvas);
            }
        }
        if (this.cache.size > this.maxEntries) {
            const over = this.cache.size - Math.floor(this.maxEntries * 0.75);
            let removed = 0;
            for (const [k, v] of this.cache) {
                this.cache.delete(k);
                if (this.canvasPool.length < 128) this.canvasPool.push(v);
                else releaseCanvasBacking(v.canvas);
                if (++removed >= over) break;
            }
        }
    }
}
