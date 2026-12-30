export type CanvasRecoverReason = "contextlost" | "contextrestored" | "isContextLost" | "visibility" | "pageshow" | "manual";
export type CachedSurface = ImageBitmap | HTMLCanvasElement;

interface OffscreenBaker {
    readonly canvas: OffscreenCanvas;
    readonly ctx: CanvasRenderingContext2D;
}

const alphaBakers: OffscreenBaker[] = [];
const opaqueBakers: OffscreenBaker[] = [];
let alphaBakerDepth = 0;
let opaqueBakerDepth = 0;
let offscreenBitmapSupported: boolean | null = null;
let cachedGpuInfo: { software: boolean; renderer: string } | null = null;

function canUseOffscreenBitmap(): boolean {
    if (offscreenBitmapSupported !== null) return offscreenBitmapSupported;
    try {
        if (
            typeof OffscreenCanvas !== "undefined" &&
            typeof OffscreenCanvas.prototype.transferToImageBitmap === "function"
        ) {
            const probe = new OffscreenCanvas(1, 1);
            const ctx = probe.getContext("2d");
            if (ctx) {
                const bmp = probe.transferToImageBitmap();
                bmp.close();
                offscreenBitmapSupported = true;
                return true;
            }
        }
    } catch {}
    offscreenBitmapSupported = false;
    return false;
}

/**
 * Rasterizes static/cached artwork into an immutable GPU-backed `ImageBitmap` via a shared
 * re-entrant `OffscreenCanvas` baker stack (keeping global 2D canvas contexts well under
 * Chromium's `kMaxGlobalAcceleratedResourceCount = 100`), falling back to `HTMLCanvasElement`.
 */
export function bakeSurface(
    width: number,
    height: number,
    alpha: boolean,
    paint: (ctx: CanvasRenderingContext2D) => void
): CachedSurface {
    const w = Math.max(1, Math.trunc(width));
    const h = Math.max(1, Math.trunc(height));
    if (canUseOffscreenBitmap()) {
        const stack = alpha ? alphaBakers : opaqueBakers;
        const idx = alpha ? alphaBakerDepth++ : opaqueBakerDepth++;
        try {
            let baker = stack[idx];
            if (!baker) {
                const canvas = new OffscreenCanvas(w, h);
                const ctx = canvas.getContext("2d", { alpha }) as unknown as CanvasRenderingContext2D | null;
                if (ctx) {
                    baker = { canvas, ctx };
                    stack[idx] = baker;
                }
            }
            if (baker) {
                if (baker.canvas.width !== w || baker.canvas.height !== h) {
                    baker.canvas.width = w;
                    baker.canvas.height = h;
                } else {
                    const bctx = baker.ctx;
                    bctx.setTransform(1, 0, 0, 1, 0, 0);
                    bctx.globalAlpha = 1;
                    bctx.globalCompositeOperation = "source-over";
                    bctx.shadowBlur = 0;
                    bctx.shadowColor = "rgba(0, 0, 0, 0)";
                    bctx.setLineDash([]);
                    bctx.clearRect(0, 0, w, h);
                }
                paint(baker.ctx);
                return baker.canvas.transferToImageBitmap();
            }
        } catch {
            // Fall back to tracked HTMLCanvasElement if transferToImageBitmap fails.
        } finally {
            if (alpha) alphaBakerDepth--;
            else opaqueBakerDepth--;
        }
    }
    const canvas = createTrackedCanvas(w, h);
    const ctx = canvas.getContext("2d", { alpha }) ?? canvas.getContext("2d");
    if (ctx) paint(ctx);
    return canvas;
}

/** Explicitly releases either an `ImageBitmap` (`close()`) or an `HTMLCanvasElement` (`width = height = 0`). */
export function releaseSurface(surface: CachedSurface | null | undefined): void {
    if (!surface) return;
    if ("close" in surface && typeof surface.close === "function") {
        try {
            surface.close();
        } catch {}
        return;
    }
    releaseCanvasBacking(surface as HTMLCanvasElement);
}

/** One-shot WebGL probe to detect software rendering (e.g. Chrome Hardware Acceleration disabled / SwiftShader). */
export function detectSoftwareRenderer(): { software: boolean; renderer: string } {
    if (cachedGpuInfo) return cachedGpuInfo;
    if (typeof document === "undefined") {
        return (cachedGpuInfo = { software: false, renderer: "" });
    }
    try {
        const probe = document.createElement("canvas");
        probe.width = probe.height = 1;
        const gl = (probe.getContext("webgl2") ||
            probe.getContext("webgl") ||
            probe.getContext("experimental-webgl")) as WebGLRenderingContext | null;
        if (!gl) {
            probe.width = probe.height = 0;
            return (cachedGpuInfo = { software: true, renderer: "WebGL unavailable" });
        }
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        const raw = dbg
            ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "")
            : String(gl.getParameter(gl.RENDERER) || "");
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        probe.width = probe.height = 0;
        const software = /swiftshader|basic render driver|llvmpipe|software|softpipe|lavapipe/i.test(raw);
        return (cachedGpuInfo = { software, renderer: raw });
    } catch {
        return (cachedGpuInfo = { software: false, renderer: "" });
    }
}

interface WeakRefLike<T extends object> {
    deref(): T | undefined;
}

interface WeakRefCtor {
    new <T extends object>(target: T): WeakRefLike<T>;
}

interface FinalizationRegistryLike<T> {
    register(target: object, heldValue: T, unregisterToken?: object): void;
    unregister?(unregisterToken: object): boolean;
}

interface FinalizationRegistryCtor {
    new <T>(cleanup: (heldValue: T) => void): FinalizationRegistryLike<T>;
}

type Canvas2DWithLoss = Omit<CanvasRenderingContext2D, "isContextLost"> & {
    isContextLost?: () => boolean;
};

interface DomRedrawEntry {
    readonly ref: WeakRefLike<HTMLCanvasElement> | null;
    readonly strong: HTMLCanvasElement | null;
    draw: (canvas: HTMLCanvasElement) => void;
    wasConnected: boolean;
    unmountedPasses: number;
    pendingRestore: boolean;
}

const DEFAULT_COALESCE_MS = 500;
const DEFAULT_BACKGROUND_RECOVER_MS = 30_000;
const PRUNE_INTERVAL = 64;

const g = globalThis as unknown as {
    WeakRef?: WeakRefCtor;
    FinalizationRegistry?: FinalizationRegistryCtor;
};

let epoch = 0;
let recoveryCount = 0;
let coalesceMs = DEFAULT_COALESCE_MS;
let backgroundRecoverMs = DEFAULT_BACKGROUND_RECOVER_MS;
let nowFn: () => number = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
let cooldownUntil = -Infinity;
let inRecovery = false;
let nativeEventsDetected = false;
let forceNoNativeEvents = false;
let fallbackInstalled = false;
let hiddenSince = -1;
let mainWasLost = false;
let watchAddsSincePrune = 0;
let trailing: ReturnType<typeof setTimeout> | undefined;

let trackedCanvases = new WeakSet<HTMLCanvasElement>();
let awaitingRestore = new WeakSet<HTMLCanvasElement>();
let redrawByCanvas = new WeakMap<HTMLCanvasElement, DomRedrawEntry>();
const redrawEntries = new Set<DomRedrawEntry>();
const recoverListeners = new Set<(count: number, reason: CanvasRecoverReason) => void>();

let registry: FinalizationRegistryLike<DomRedrawEntry> | null = g.FinalizationRegistry
    ? new g.FinalizationRegistry<DomRedrawEntry>((entry) => {
          redrawEntries.delete(entry);
      })
    : null;

function isCanvasLost(canvas: HTMLCanvasElement): boolean {
    try {
        const ctx = canvas.getContext("2d") as Canvas2DWithLoss | null;
        return typeof ctx?.isContextLost === "function" ? ctx.isContextLost() : false;
    } catch {
        return false;
    }
}

function isCanvasConnected(canvas: HTMLCanvasElement): boolean {
    return "isConnected" in canvas ? Boolean(canvas.isConnected) : true;
}

function hasNativeContextEvents(): boolean {
    if (forceNoNativeEvents) return false;
    if (nativeEventsDetected) return true;
    if (typeof HTMLCanvasElement !== "undefined" && "oncontextlost" in HTMLCanvasElement.prototype) {
        nativeEventsDetected = true;
        return true;
    }
    return false;
}

function getEntryCanvas(entry: DomRedrawEntry): HTMLCanvasElement | undefined {
    return entry.ref ? entry.ref.deref() : entry.strong ?? undefined;
}

function deleteRedrawEntry(entry: DomRedrawEntry): void {
    redrawEntries.delete(entry);
    try {
        registry?.unregister?.(entry);
    } catch {}
}

function pruneDisconnectedEntries(): void {
    for (const entry of redrawEntries) {
        const canvas = getEntryCanvas(entry);
        if (!canvas) {
            deleteRedrawEntry(entry);
            continue;
        }
        if (isCanvasConnected(canvas)) {
            entry.wasConnected = true;
            entry.unmountedPasses = 0;
        } else if (entry.wasConnected || ++entry.unmountedPasses >= 2) {
            redrawByCanvas.delete(canvas);
            deleteRedrawEntry(entry);
        }
    }
}

function redrawOneDomCanvas(canvas: HTMLCanvasElement, entry: DomRedrawEntry): void {
    if (!isCanvasConnected(canvas)) {
        if (entry.wasConnected) {
            redrawByCanvas.delete(canvas);
            deleteRedrawEntry(entry);
        }
        return;
    }
    entry.wasConnected = true;
    if (isCanvasLost(canvas)) {
        entry.pendingRestore = true;
        return;
    }
    entry.pendingRestore = false;
    try {
        entry.draw(canvas);
    } catch {
        // Keep recovery resilient if one detached or partially initialized widget throws.
    }
}

/** What is painted right after a recovery can be lost again within the cooldown: start over once when that ends. */
function recoverLater(reason: CanvasRecoverReason, wait: number): void {
    if (trailing !== undefined) return;
    trailing = setTimeout(() => {
        trailing = undefined;
        cooldownUntil = -Infinity;
        runRecovery(reason);
    }, wait);
    (trailing as { unref?: () => void }).unref?.();
}

function runRecovery(reason: CanvasRecoverReason): boolean {
    const now = nowFn();
    if (inRecovery) return false;
    if (now < cooldownUntil) {
        recoverLater(reason, cooldownUntil - now);
        return false;
    }
    inRecovery = true;
    cooldownUntil = now + coalesceMs;
    epoch++;
    recoveryCount++;
    try {
        for (const listener of [...recoverListeners]) {
            try {
                listener(recoveryCount, reason);
            } catch {}
        }
        for (const entry of [...redrawEntries]) {
            const canvas = getEntryCanvas(entry);
            if (!canvas) {
                deleteRedrawEntry(entry);
                continue;
            }
            if (!isCanvasConnected(canvas)) {
                if (entry.wasConnected) {
                    redrawByCanvas.delete(canvas);
                    deleteRedrawEntry(entry);
                }
                continue;
            }
            redrawOneDomCanvas(canvas, entry);
        }
    } finally {
        inRecovery = false;
    }
    return true;
}

/** Released by `releaseCanvasBacking`: nothing is drawn from it any more. */
function isReleased(canvas: HTMLCanvasElement): boolean {
    return canvas.width === 0 || canvas.height === 0;
}

function handleCanvasLost(canvas: HTMLCanvasElement): void {
    if (isReleased(canvas)) return;
    awaitingRestore.add(canvas);
    const entry = redrawByCanvas.get(canvas);
    if (entry) entry.pendingRestore = true;
    runRecovery("contextlost");
}

function handleCanvasRestored(canvas: HTMLCanvasElement): void {
    const wasLost = awaitingRestore.has(canvas);
    awaitingRestore.delete(canvas);
    if (isReleased(canvas)) return;
    const recovered = runRecovery("contextrestored");
    if (!recovered) {
        const entry = redrawByCanvas.get(canvas);
        if (entry && (wasLost || entry.pendingRestore)) {
            redrawOneDomCanvas(canvas, entry);
        }
    }
}

const onVisibilityChange = (): void => {
    if (typeof document === "undefined") return;
    if (document.hidden || document.visibilityState === "hidden") {
        hiddenSince = nowFn();
        return;
    }
    const awayMs = hiddenSince >= 0 ? nowFn() - hiddenSince : 0;
    hiddenSince = -1;
    if (!hasNativeContextEvents() && awayMs >= backgroundRecoverMs) {
        runRecovery("visibility");
    }
};

const onPageShow = (event: Event): void => {
    if ((event as PageTransitionEvent).persisted) {
        runRecovery("pageshow");
    }
};

function ensureVisibilityFallback(): void {
    if (fallbackInstalled) return;
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("visibilitychange", onVisibilityChange);
        fallbackInstalled = true;
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("pageshow", onPageShow);
        fallbackInstalled = true;
    }
}

/** Current backing-store generation; increments once per coalesced canvas context loss/restore incident. */
export function canvasEpoch(): number {
    return epoch;
}

/** Cumulative count of canvas context recoveries since page load. */
export function canvasRecoveryCount(): number {
    return recoveryCount;
}

/** Attaches contextlost / contextrestored listeners to a canvas (idempotent and feature-detected). */
export function trackCanvas(canvas: HTMLCanvasElement, options?: { isMain?: boolean }): HTMLCanvasElement {
    if (!canvas || trackedCanvases.has(canvas)) {
        if (options?.isMain) ensureVisibilityFallback();
        return canvas;
    }
    trackedCanvases.add(canvas);
    if ("oncontextlost" in canvas) nativeEventsDetected = true;
    if (typeof canvas.addEventListener === "function") {
        canvas.addEventListener("contextlost", () => handleCanvasLost(canvas));
        canvas.addEventListener("contextrestored", () => handleCanvasRestored(canvas));
    }
    if (options?.isMain) ensureVisibilityFallback();
    return canvas;
}

/** Creates an offscreen canvas registered with the shared canvas recovery guard. */
export function createTrackedCanvas(width = 0, height = 0): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    if (width > 0) canvas.width = width;
    if (height > 0) canvas.height = height;
    return trackCanvas(canvas);
}

/** Explicitly releases a canvas backing store so evicted or discarded surfaces free GPU memory immediately. */
export function releaseCanvasBacking(canvas: HTMLCanvasElement | null | undefined): void {
    if (!canvas) return;
    if (canvas.width !== 0) canvas.width = 0;
    if (canvas.height !== 0) canvas.height = 0;
}

/**
 * Zero-cost per-frame feature-detected `isContextLost()` poll for the main 2D context.
 * Returns `true` while the backing store is still lost.
 */
export function checkCanvasContext(ctx: CanvasRenderingContext2D | null | undefined): boolean {
    if (!ctx) return false;
    const lossCtx = ctx as Canvas2DWithLoss;
    if (typeof lossCtx.isContextLost !== "function") return false;
    nativeEventsDetected = true;
    if (lossCtx.isContextLost()) {
        if (!mainWasLost) {
            mainWasLost = true;
            if (ctx.canvas) handleCanvasLost(ctx.canvas);
            else runRecovery("isContextLost");
        }
        return true;
    }
    if (mainWasLost) {
        mainWasLost = false;
        if (ctx.canvas) handleCanvasRestored(ctx.canvas);
    }
    return false;
}

/**
 * Registers a persistent DOM icon/preview canvas and its redraw callback so one-shot canvases
 * automatically repaint after context recovery without leaking once removed from the DOM.
 */
export function watchDomCanvas(canvas: HTMLCanvasElement, draw: (canvas: HTMLCanvasElement) => void): void {
    trackCanvas(canvas);
    const existing = redrawByCanvas.get(canvas);
    if (existing) {
        existing.draw = draw;
        if (isCanvasConnected(canvas)) {
            existing.wasConnected = true;
            existing.unmountedPasses = 0;
        }
        return;
    }
    const entry: DomRedrawEntry = {
        ref: g.WeakRef ? new g.WeakRef(canvas) : null,
        strong: g.WeakRef ? null : canvas,
        draw,
        wasConnected: isCanvasConnected(canvas),
        unmountedPasses: 0,
        pendingRestore: false,
    };
    redrawByCanvas.set(canvas, entry);
    redrawEntries.add(entry);
    try {
        registry?.register(canvas, entry, entry);
    } catch {}
    if (++watchAddsSincePrune >= PRUNE_INTERVAL) {
        watchAddsSincePrune = 0;
        pruneDisconnectedEntries();
    }
}

/** Subscribes to coalesced canvas recovery events (returns an unsubscribe callback). */
export function onCanvasRecover(listener: (count: number, reason: CanvasRecoverReason) => void): () => void {
    recoverListeners.add(listener);
    return () => {
        recoverListeners.delete(listener);
    };
}

/** Triggers a coalesced recovery cycle directly; returns true when epoch actually advanced. */
export function triggerCanvasRecovery(reason: CanvasRecoverReason = "manual"): boolean {
    return runRecovery(reason);
}

/** Resets guard state for isolated unit tests. */
export function resetCanvasGuardForTest(options?: {
    coalesceMs?: number;
    backgroundRecoverMs?: number;
    now?: () => number;
    forceNoNativeEvents?: boolean;
}): void {
    clearTimeout(trailing);
    trailing = undefined;
    epoch = 0;
    recoveryCount = 0;
    coalesceMs = options?.coalesceMs ?? DEFAULT_COALESCE_MS;
    backgroundRecoverMs = options?.backgroundRecoverMs ?? DEFAULT_BACKGROUND_RECOVER_MS;
    nowFn = options?.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    cooldownUntil = -Infinity;
    inRecovery = false;
    nativeEventsDetected = false;
    forceNoNativeEvents = options?.forceNoNativeEvents ?? false;
    hiddenSince = -1;
    mainWasLost = false;
    watchAddsSincePrune = 0;
    trackedCanvases = new WeakSet();
    awaitingRestore = new WeakSet();
    redrawByCanvas = new WeakMap();
    redrawEntries.clear();
    recoverListeners.clear();
    if (fallbackInstalled) {
        if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
            document.removeEventListener("visibilitychange", onVisibilityChange);
        }
        if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
            window.removeEventListener("pageshow", onPageShow);
        }
        fallbackInstalled = false;
    }
}

/** Returns the count of currently tracked DOM redraw entries after pruning disconnected nodes (for tests). */
export function watchedDomCanvasCountForTest(): number {
    pruneDisconnectedEntries();
    return redrawEntries.size;
}
