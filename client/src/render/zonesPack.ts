import { EXPEDITION, mobAuraRadius, mobRadius, mobReach } from "../../../shared/src/catalog/expedition";
import { PYRAMID_MOVES } from "../../../shared/src/catalog/pyramidMobs";
import { raceLane } from "../../../shared/src/raceTrack";
import { textPlaces } from "../../../shared/src/story";
import { hash, noise, wave } from "../../../shared/src/wavyOutline";
import { zoneMap } from "../../../shared/src/zoneMap";
import { registerBeaconArt, type BeaconArtImpl } from "./beacon";
import { CellLayer } from "./cellLayer";
import { GROUND, randomAt } from "./groundLooks";
import {
    Region,
    Shape,
    addBlade,
    addCrown,
    addCurve,
    addEllipse,
    addLine,
    addLobes,
    addLoop,
    addPebble,
    addPolygon,
    addSplinter,
    addStrip,
    circle,
    contour,
    facets,
    honeycomb,
    inset,
    paintFacets,
    scatter,
} from "./groundShapes";
import { registerZoneLandmarks, type ZoneLandmarkBundle } from "./landmarks";
import { drawMobBody, mobBody } from "./mobBodies";
import { both, box, discs, part, shape } from "./mobParts";
import { ROCKETS, ROUNDS, driftMine, megaTrap } from "./mobRounds";
import { PIT_SHOTS } from "./pitGear";
import { registerShortcutCover, type ShortcutCoverImpl } from "./shortcutCover";
import { registerSpiralGroundPainter, type SpiralCellPainter } from "./spiralGround";
import { registerStoryObjectPainter, type StoryObjectShapePainter } from "./storyObjects";
import { LINE_WIDTH, WALL, addTower, paintTowers, towerPaths } from "./wallLooks";
import { registerZoneMobs, zoneMobRound, type ZoneMobArt } from "./zoneMobs";

declare const __CORETANK_ZONES_URL__: string | undefined;
declare const __CORETANK_ZONES_VERSION__: string | undefined;

export interface ZonesGroundShapes {
    readonly Region: typeof Region;
    readonly Shape: typeof Shape;
    readonly addBlade: typeof addBlade;
    readonly addCrown: typeof addCrown;
    readonly addCurve: typeof addCurve;
    readonly addEllipse: typeof addEllipse;
    readonly addLine: typeof addLine;
    readonly addLobes: typeof addLobes;
    readonly addLoop: typeof addLoop;
    readonly addPebble: typeof addPebble;
    readonly addPolygon: typeof addPolygon;
    readonly addSplinter: typeof addSplinter;
    readonly addStrip: typeof addStrip;
    readonly circle: typeof circle;
    readonly contour: typeof contour;
    readonly facets: typeof facets;
    readonly honeycomb: typeof honeycomb;
    readonly inset: typeof inset;
    readonly paintFacets: typeof paintFacets;
    readonly scatter: typeof scatter;
}

export interface ZonesMobParts {
    readonly part: typeof part;
    readonly shape: typeof shape;
    readonly box: typeof box;
    readonly discs: typeof discs;
    readonly both: typeof both;
}

/** Shared singletons and helpers provided explicitly by `app.<hash>.js` so `zones.<hash>.js` never duplicates state or shared catalogs. */
export interface ZonesDeps {
    readonly zoneMap: typeof zoneMap;
    readonly textPlaces: typeof textPlaces;
    readonly hash: typeof hash;
    readonly noise: typeof noise;
    readonly wave: typeof wave;
    readonly CellLayer: typeof CellLayer;
    readonly GROUND: typeof GROUND;
    readonly randomAt: typeof randomAt;
    readonly WALL: typeof WALL;
    readonly LINE_WIDTH: typeof LINE_WIDTH;
    readonly towerPaths: typeof towerPaths;
    readonly addTower: typeof addTower;
    readonly paintTowers: typeof paintTowers;
    readonly groundShapes: ZonesGroundShapes;
    readonly mobParts: ZonesMobParts;
    readonly PYRAMID_MOVES: typeof PYRAMID_MOVES;
    readonly EXPEDITION: typeof EXPEDITION;
    readonly mobAuraRadius: typeof mobAuraRadius;
    readonly mobRadius: typeof mobRadius;
    readonly mobReach: typeof mobReach;
    readonly raceLane: typeof raceLane;
    readonly drawMobBody: typeof drawMobBody;
    readonly mobBody: typeof mobBody;
    readonly PIT_SHOTS: typeof PIT_SHOTS;
    readonly ROCKETS: typeof ROCKETS;
    readonly ROUNDS: typeof ROUNDS;
    readonly driftMine: typeof driftMine;
    readonly megaTrap: typeof megaTrap;
    readonly zoneMobRound: typeof zoneMobRound;
}

/** Payload registered by `zones.<hash>.js` once its version matches `app.<hash>.js`. */
export interface ZonesPayload {
    readonly landmarks?: Readonly<Record<string, ZoneLandmarkBundle>>;
    readonly mobArt?: ZoneMobArt;
    readonly createBeaconArt?: () => BeaconArtImpl;
    readonly createShortcutCover?: () => ShortcutCoverImpl;
    readonly drawStoryObject?: StoryObjectShapePainter;
    readonly paintSpiralCell?: SpiralCellPainter;
}

export interface ZonesGlobal {
    readonly version: string;
    readonly deps: ZonesDeps;
    register(version: string, create: (deps: ZonesDeps) => ZonesPayload): boolean;
}

declare global {
    var __CORETANK_ZONES__: ZonesGlobal | undefined;
}

export type ZonesLoadStatus = "idle" | "loading" | "ready" | "failed";
export type ZonesScriptLoader = (url: string, version: string) => Promise<boolean>;

export const ZONES_MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [1500, 4500] as const;
const IDLE_TIMEOUT_MS = 2500;
const IDLE_FALLBACK_MS = 800;

const BUILD_URL = typeof __CORETANK_ZONES_URL__ === "string" ? __CORETANK_ZONES_URL__ : "";
const BUILD_VERSION = typeof __CORETANK_ZONES_VERSION__ === "string" ? __CORETANK_ZONES_VERSION__ : "";

let expectedUrl = BUILD_URL;
let expectedVersion = BUILD_VERSION;
let status: ZonesLoadStatus = "idle";
let attempts = 0;
let sawVersionMismatch = false;
const ZONES_FAILURE_COOLDOWN_MS = 10_000;
let warned = false;
let failedAt = 0;
let inFlight: Promise<boolean> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let idleCancel: (() => void) | null = null;
let cachedDeps: ZonesDeps | null = null;
let scriptLoader: ZonesScriptLoader = defaultScriptLoader;
let warnSink: (msg: string) => void = (msg) => console.warn(msg);
let retryDelays: readonly number[] = RETRY_DELAYS_MS;
const readyListeners = new Set<() => void>();

function getDeps(): ZonesDeps {
    return cachedDeps ??= {
        zoneMap,
        textPlaces,
        hash,
        noise,
        wave,
        CellLayer,
        GROUND,
        randomAt,
        WALL,
        LINE_WIDTH,
        towerPaths,
        addTower,
        paintTowers,
        groundShapes: {
            Region,
            Shape,
            addBlade,
            addCrown,
            addCurve,
            addEllipse,
            addLine,
            addLobes,
            addLoop,
            addPebble,
            addPolygon,
            addSplinter,
            addStrip,
            circle,
            contour,
            facets,
            honeycomb,
            inset,
            paintFacets,
            scatter,
        },
        mobParts: {
            part,
            shape,
            box,
            discs,
            both,
        },
        PYRAMID_MOVES,
        EXPEDITION,
        mobAuraRadius,
        mobRadius,
        mobReach,
        raceLane,
        drawMobBody,
        mobBody,
        PIT_SHOTS,
        ROCKETS,
        ROUNDS,
        driftMine,
        megaTrap,
        zoneMobRound,
    };
}

function warnOnce(detail: string): void {
    if (warned) return;
    warned = true;
    warnSink(`[coretank] ${detail}`);
}

function cancelIdlePrefetch(): void {
    if (!idleCancel) return;
    const cancel = idleCancel;
    idleCancel = null;
    cancel();
}

function clearRetryTimer(): void {
    if (retryTimer === null) return;
    clearTimeout(retryTimer);
    retryTimer = null;
}

function handleRegister(version: string, create: (deps: ZonesDeps) => ZonesPayload): boolean {
    if (!expectedVersion || version !== expectedVersion) {
        sawVersionMismatch = true;
        warnOnce(`Ignored mismatched zones bundle (got ${version || "none"}, expected ${expectedVersion || "none"})`);
        return false;
    }
    if (status === "ready") return true;
    const payload = create(getDeps());
    if (payload.landmarks) registerZoneLandmarks(payload.landmarks);
    if (payload.mobArt) registerZoneMobs(payload.mobArt);
    if (payload.createBeaconArt) registerBeaconArt(payload.createBeaconArt);
    if (payload.createShortcutCover) registerShortcutCover(payload.createShortcutCover);
    if (payload.drawStoryObject) registerStoryObjectPainter(payload.drawStoryObject);
    if (payload.paintSpiralCell) registerSpiralGroundPainter(payload.paintSpiralCell);
    status = "ready";
    clearRetryTimer();
    cancelIdlePrefetch();
    for (const listener of readyListeners) {
        try {
            listener();
        } catch {}
    }
    return true;
}

/** Exposes the shared host bridge before loading `zones.<hash>.js`. */
export function installZonesHost(): ZonesGlobal | null {
    if (!expectedVersion) return null;
    const current = globalThis.__CORETANK_ZONES__;
    if (current && current.version === expectedVersion && current.deps === getDeps()) {
        return current;
    }
    const host: ZonesGlobal = {
        version: expectedVersion,
        deps: getDeps(),
        register: handleRegister,
    };
    globalThis.__CORETANK_ZONES__ = host;
    return host;
}

function defaultScriptLoader(url: string, version: string): Promise<boolean> {
    return new Promise((resolve) => {
        if (typeof document === "undefined" || !document.head) {
            resolve(false);
            return;
        }
        const script = document.createElement("script");
        script.src = url;
        script.async = true;
        script.dataset.coretankZones = version;
        const finish = (ok: boolean) => {
            script.onload = null;
            script.onerror = null;
            if (!ok || status !== "ready") script.remove();
            resolve(ok);
        };
        script.onload = () => finish(true);
        script.onerror = () => finish(false);
        document.head.appendChild(script);
    });
}

function scheduleRetry(): void {
    if (status !== "idle" || retryTimer !== null || attempts >= ZONES_MAX_ATTEMPTS) return;
    const delay = retryDelays[Math.min(attempts - 1, retryDelays.length - 1)] ?? 1500;
    retryTimer = setTimeout(() => {
        retryTimer = null;
        void runAttempt();
    }, delay);
}

async function runAttempt(): Promise<boolean> {
    if (status === "ready") return true;
    if (status === "failed" || !expectedUrl || !expectedVersion) return false;
    if (inFlight) return inFlight;

    cancelIdlePrefetch();
    clearRetryTimer();
    installZonesHost();
    status = "loading";
    attempts++;

    const attempt = (async () => {
        let loaded = false;
        try {
            loaded = await scriptLoader(expectedUrl, expectedVersion);
        } catch {
            loaded = false;
        }
        if (zonesPackStatus() === "ready") return true;
        if (sawVersionMismatch) {
            status = "failed";
            return false;
        }
        if (attempts >= ZONES_MAX_ATTEMPTS) {
            status = "failed";
            failedAt = Date.now();
            warnOnce(`Zones visual bundle failed to load after ${attempts} attempts; continuing without zone landmarks`);
            return false;
        }
        status = "idle";
        if (!loaded) {
            scheduleRetry();
        } else {
            // Script responded 200 without registering the expected bundle; retry with backoff.
            scheduleRetry();
        }
        return false;
    })();

    inFlight = attempt;
    try {
        return await attempt;
    } finally {
        if (inFlight === attempt) inFlight = null;
    }
}

/** Current loader status (`idle`, `loading`, `ready`, or `failed`). */
export function zonesPackStatus(): ZonesLoadStatus {
    return status;
}

/** Subscribes to be notified once `zones.<hash>.js` finishes registering. Returns an unsubscribe function. */
export function onZonesReady(listener: () => void): () => void {
    if (status === "ready") {
        listener();
        return () => {};
    }
    readyListeners.add(listener);
    return () => {
        readyListeners.delete(listener);
    };
}

/**
 * Prefetches `zones.<hash>.js` during homepage idle time so first paint stays unblocked.
 * Cancelled immediately if a zone is entered first.
 */
export function prefetchZones(): void {
    if (status !== "idle" || retryTimer !== null || idleCancel !== null || !expectedUrl || !expectedVersion) return;
    if (typeof window === "undefined" || typeof document === "undefined") return;
    const run = () => {
        idleCancel = null;
        void ensureZonesLoaded();
    };
    if (typeof window.requestIdleCallback === "function") {
        const id = window.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
        idleCancel = () => window.cancelIdleCallback(id);
    } else {
        const id = window.setTimeout(run, IDLE_FALLBACK_MS);
        idleCancel = () => window.clearTimeout(id);
    }
}

function maybeRecoverTransientFailure(): void {
    if (status === "failed" && !sawVersionMismatch && failedAt > 0 && Date.now() - failedAt >= ZONES_FAILURE_COOLDOWN_MS) {
        status = "idle";
        attempts = 0;
        failedAt = 0;
    }
}

/**
 * Ensures `zones.<hash>.js` is loading (or already loaded). Safe to call repeatedly;
 * deduplicates concurrent calls and respects backoff after transient errors.
 */
export function ensureZonesLoaded(): Promise<boolean> {
    if (status === "ready") return Promise.resolve(true);
    maybeRecoverTransientFailure();
    if (status === "failed" || !expectedUrl || !expectedVersion) return Promise.resolve(false);
    if (inFlight) return inFlight;
    if (retryTimer !== null) return Promise.resolve(false);
    return runAttempt();
}

/** Zero-allocation trigger for the render loop and zone entry transitions (`allowRetry` enables post-cooldown recovery on navigation/panels). */
export function requestZonesPack(allowRetry = false): void {
    if (allowRetry) maybeRecoverTransientFailure();
    if (status !== "idle" || retryTimer !== null || !expectedUrl || !expectedVersion) return;
    void ensureZonesLoaded();
}

/** Test-only configuration and reset helper. */
export function configureZonesPackForTest(options?: {
    url?: string;
    version?: string;
    loader?: ZonesScriptLoader;
    warn?: (msg: string) => void;
    retryDelaysMs?: readonly number[];
}): void {
    clearRetryTimer();
    cancelIdlePrefetch();
    readyListeners.clear();
    status = "idle";
    attempts = 0;
    sawVersionMismatch = false;
    warned = false;
    failedAt = 0;
    inFlight = null;
    expectedUrl = options?.url ?? BUILD_URL;
    expectedVersion = options?.version ?? BUILD_VERSION;
    scriptLoader = options?.loader ?? defaultScriptLoader;
    warnSink = options?.warn ?? ((msg) => console.warn(msg));
    retryDelays = options?.retryDelaysMs ?? RETRY_DELAYS_MS;
    globalThis.__CORETANK_ZONES__ = undefined;
}
