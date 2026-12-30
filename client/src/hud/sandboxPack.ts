import {
    CORES,
    CORE_BY_ID,
    DEFAULT_TANK_LEVEL,
    MAX_MOUNTED_WEAPONS,
    RARITIES,
    SANDBOX_DUMMY_DEFENSE_MAX,
    SANDBOX_DUMMY_DEFENSE_MIN,
    WEAPONS,
    WEAPON_BY_ID,
    angularDistanceDeg,
    atRarity,
    buyTalent,
    computeTankStats,
    computeWeaponStats,
    elementalPierceAt,
    expedition,
    firePoints,
    fullHits,
    functionPlaces,
    highestBarrel,
    isFunctionPiece,
    loadoutFP,
    loadoutRecoil,
    normalizeSignedAngleDeg,
    normalizeUnsignedAngleDeg,
    talentEffects,
    talentPointsAtLevel,
    tankModel,
    validateLoadout,
    weaponRarityFP,
    type CompactLoadout,
} from "../../../shared/src";
import {
    elementResistanceMultiplier,
    mobBaseElementResistance,
} from "../../../shared/src/catalog/affinities";
import {
    EXPEDITION,
    mobDefensePoints,
    mobHardness,
    mobRadius,
} from "../../../shared/src/catalog/expedition";
import { RELEASED } from "../../../shared/src/catalog/released";
import {
    TUNE_FACTOR,
    shownValue,
    tuneField,
    tuneFields,
    tuned,
} from "../../../shared/src/catalog/tuning";
import { writtenWeapon } from "../../../shared/src/catalog/weapons";
import { mobExclusiveElement, safeWeaponAffinity, summarizeLoadoutElements } from "../elements/catalog";
import { elementFill } from "../elements/icons";
import { elementName } from "../elements/text";
import { createElementFilterBar, createReactionChip, matchesElementFilter } from "../elements/ui";
import { clampAimToMount } from "../hangar/editorModel";
import type { HangarRecommenderPanelApi, RecommenderPanelCallbacks } from "../hangar/recommenderPanel";
import type { WarpLazyController } from "../ui/warp/warpDeps";
import { loadoutToPreviewBuild, type LoadoutStore } from "../hangar/store";
import { formatCombat, getCatalogLocale, localizeText, registerZhLocale, t } from "../i18n";
import type { DiepNetClient } from "../net/client";
import { ColorId } from "../protocol/constants";
import type { WorldState } from "../protocol/state";
import type { ColorPalette } from "../render/colors";
import type { TankSpriteCache } from "../render/geometry";
import { copyTextWithFallback } from "../ui/arena/clipboard";
import { closeButton, el, noFocus, setText, shade, toggleClass } from "../ui/arena/dom";
import { TankCanvas } from "../ui/arena/tankCanvas";
import { createBarrelCell, rarityTextColor } from "../ui/components/barrelCell";
import { confirmDialog } from "../ui/components/confirmDialog";
import { weaponStatsForDef } from "../ui/components/weaponSummary";
import { formatGroupedInt } from "../ui/components/xpBar";
import { isModalOpen } from "../ui/overlay";

declare const __CORETANK_SANDBOX_URL__: string | undefined;
declare const __CORETANK_SANDBOX_VERSION__: string | undefined;

export interface SandboxToolbarApi {
    readonly root: HTMLElement;
    setTuningOpen(open: boolean): void;
    setCollapsed(collapsed: boolean): void;
    applyLocale(): void;
    update(state: WorldState, alive: boolean): void;
}

export interface TuningPanelApi {
    readonly root: HTMLElement;
    readonly isOpen: boolean;
    toggle(): void;
    setOpen(open: boolean, persist?: boolean): void;
    applyLocale(): void;
    update(state: WorldState, active: boolean, now: number): void;
}

/** Factory registered by `sandbox.<hash>.js` once its version matches `app.<hash>.js`. */
export interface SandboxUiFactory {
    readonly zhCN?: Readonly<Record<string, string>>;
    createToolbar(
        net: DiepNetClient,
        loadouts: LoadoutStore,
        onOpenHangar: () => void,
        onSelectLoadout: (loadout: CompactLoadout) => void,
        onToggleTuning: () => void,
        onCollapseChange?: (collapsed: boolean) => void
    ): SandboxToolbarApi;
    createTuningPanel(
        net: DiepNetClient,
        loadouts: LoadoutStore,
        onOpenChange?: (open: boolean) => void
    ): TuningPanelApi;
    createRecommenderPanel?(
        sprites: TankSpriteCache,
        palette: ColorPalette,
        callbacks: RecommenderPanelCallbacks
    ): HangarRecommenderPanelApi;
    readonly warp?: WarpLazyController;
}

/** Shared singletons and helpers supplied by `app.<hash>.js` so `sandbox.<hash>.js` never duplicates catalogs or state. */
export interface SandboxDeps {
    readonly CORES: typeof CORES;
    readonly CORE_BY_ID: typeof CORE_BY_ID;
    readonly DEFAULT_TANK_LEVEL: typeof DEFAULT_TANK_LEVEL;
    readonly MAX_MOUNTED_WEAPONS: typeof MAX_MOUNTED_WEAPONS;
    readonly RARITIES: typeof RARITIES;
    readonly WEAPONS: typeof WEAPONS;
    readonly WEAPON_BY_ID: typeof WEAPON_BY_ID;
    readonly SANDBOX_DUMMY_DEFENSE_MAX: typeof SANDBOX_DUMMY_DEFENSE_MAX;
    readonly SANDBOX_DUMMY_DEFENSE_MIN: typeof SANDBOX_DUMMY_DEFENSE_MIN;
    readonly angularDistanceDeg: typeof angularDistanceDeg;
    readonly atRarity: typeof atRarity;
    readonly buyTalent: typeof buyTalent;
    readonly computeTankStats: typeof computeTankStats;
    readonly computeWeaponStats: typeof computeWeaponStats;
    readonly elementalPierceAt: typeof elementalPierceAt;
    readonly expedition: typeof expedition;
    readonly firePoints: typeof firePoints;
    readonly fullHits: typeof fullHits;
    readonly functionPlaces: typeof functionPlaces;
    readonly highestBarrel: typeof highestBarrel;
    readonly isFunctionPiece: typeof isFunctionPiece;
    readonly loadoutFP: typeof loadoutFP;
    readonly loadoutRecoil: typeof loadoutRecoil;
    readonly normalizeSignedAngleDeg: typeof normalizeSignedAngleDeg;
    readonly normalizeUnsignedAngleDeg: typeof normalizeUnsignedAngleDeg;
    readonly talentEffects: typeof talentEffects;
    readonly talentPointsAtLevel: typeof talentPointsAtLevel;
    readonly tankModel: typeof tankModel;
    readonly validateLoadout: typeof validateLoadout;
    readonly weaponRarityFP: typeof weaponRarityFP;
    readonly elementResistanceMultiplier: typeof elementResistanceMultiplier;
    readonly mobBaseElementResistance: typeof mobBaseElementResistance;
    readonly EXPEDITION: typeof EXPEDITION;
    readonly mobDefensePoints: typeof mobDefensePoints;
    readonly mobHardness: typeof mobHardness;
    readonly mobRadius: typeof mobRadius;
    readonly RELEASED: typeof RELEASED;
    readonly TUNE_FACTOR: typeof TUNE_FACTOR;
    readonly shownValue: typeof shownValue;
    readonly tuneField: typeof tuneField;
    readonly tuneFields: typeof tuneFields;
    readonly tuned: typeof tuned;
    readonly writtenWeapon: typeof writtenWeapon;
    readonly formatCombat: typeof formatCombat;
    readonly getCatalogLocale: typeof getCatalogLocale;
    readonly localizeText: typeof localizeText;
    readonly t: typeof t;
    readonly mobExclusiveElement: typeof mobExclusiveElement;
    readonly safeWeaponAffinity: typeof safeWeaponAffinity;
    readonly summarizeLoadoutElements: typeof summarizeLoadoutElements;
    readonly elementFill: typeof elementFill;
    readonly elementName: typeof elementName;
    readonly createElementFilterBar: typeof createElementFilterBar;
    readonly createReactionChip: typeof createReactionChip;
    readonly matchesElementFilter: typeof matchesElementFilter;
    readonly tankColorId: number;
    readonly closeButton: typeof closeButton;
    readonly el: typeof el;
    readonly noFocus: typeof noFocus;
    readonly setText: typeof setText;
    readonly shade: typeof shade;
    readonly toggleClass: typeof toggleClass;
    readonly TankCanvas: typeof TankCanvas;
    readonly isModalOpen: typeof isModalOpen;
    readonly copyTextWithFallback: typeof copyTextWithFallback;
    readonly createBarrelCell: typeof createBarrelCell;
    readonly rarityTextColor: typeof rarityTextColor;
    readonly confirmDialog: typeof confirmDialog;
    readonly weaponStatsForDef: typeof weaponStatsForDef;
    readonly formatGroupedInt: typeof formatGroupedInt;
    readonly clampAimToMount: typeof clampAimToMount;
    readonly loadoutToPreviewBuild: typeof loadoutToPreviewBuild;
}

export interface SandboxGlobal {
    readonly version: string;
    readonly deps: SandboxDeps;
    register(version: string, create: (deps: SandboxDeps) => SandboxUiFactory): boolean;
}

declare global {
    var __CORETANK_SANDBOX__: SandboxGlobal | undefined;
}

export type SandboxLoadStatus = "idle" | "loading" | "ready" | "failed";
export type SandboxScriptLoader = (url: string, version: string) => Promise<boolean>;

export const SANDBOX_MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [1500, 4500] as const;

const BUILD_URL = typeof __CORETANK_SANDBOX_URL__ === "string" ? __CORETANK_SANDBOX_URL__ : "";
const BUILD_VERSION = typeof __CORETANK_SANDBOX_VERSION__ === "string" ? __CORETANK_SANDBOX_VERSION__ : "";

let expectedUrl = BUILD_URL;
let expectedVersion = BUILD_VERSION;
let status: SandboxLoadStatus = "idle";
let attempts = 0;
let sawVersionMismatch = false;
let warned = false;
let inFlight: Promise<boolean> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let cachedDeps: SandboxDeps | null = null;
let registeredFactory: SandboxUiFactory | null = null;
let scriptLoader: SandboxScriptLoader = defaultScriptLoader;
let warnSink: (msg: string) => void = (msg) => console.warn(msg);
let retryDelays: readonly number[] = RETRY_DELAYS_MS;
const readyListeners = new Set<() => void>();

function getDeps(): SandboxDeps {
    return cachedDeps ??= {
        CORES,
        CORE_BY_ID,
        DEFAULT_TANK_LEVEL,
        MAX_MOUNTED_WEAPONS,
        RARITIES,
        WEAPONS,
        WEAPON_BY_ID,
        SANDBOX_DUMMY_DEFENSE_MAX,
        SANDBOX_DUMMY_DEFENSE_MIN,
        angularDistanceDeg,
        atRarity,
        buyTalent,
        computeTankStats,
        computeWeaponStats,
        elementalPierceAt,
        expedition,
        firePoints,
        fullHits,
        functionPlaces,
        highestBarrel,
        isFunctionPiece,
        loadoutFP,
        loadoutRecoil,
        normalizeSignedAngleDeg,
        normalizeUnsignedAngleDeg,
        talentEffects,
        talentPointsAtLevel,
        tankModel,
        validateLoadout,
        weaponRarityFP,
        elementResistanceMultiplier,
        mobBaseElementResistance,
        EXPEDITION,
        mobDefensePoints,
        mobHardness,
        mobRadius,
        RELEASED,
        TUNE_FACTOR,
        shownValue,
        tuneField,
        tuneFields,
        tuned,
        writtenWeapon,
        formatCombat,
        getCatalogLocale,
        localizeText,
        t,
        mobExclusiveElement,
        safeWeaponAffinity,
        summarizeLoadoutElements,
        elementFill,
        elementName,
        createElementFilterBar,
        createReactionChip,
        matchesElementFilter,
        tankColorId: ColorId.Tank,
        closeButton,
        el,
        noFocus,
        setText,
        shade,
        toggleClass,
        TankCanvas,
        isModalOpen,
        copyTextWithFallback,
        createBarrelCell,
        rarityTextColor,
        confirmDialog,
        weaponStatsForDef,
        formatGroupedInt,
        clampAimToMount,
        loadoutToPreviewBuild,
    };
}

function warnOnce(detail: string): void {
    if (warned) return;
    warned = true;
    warnSink(`[coretank] ${detail}`);
}

let idleCancel: (() => void) | null = null;

function cancelIdlePrefetch(): void {
    if (idleCancel) {
        idleCancel();
        idleCancel = null;
    }
}

function clearRetryTimer(): void {
    if (retryTimer === null) return;
    clearTimeout(retryTimer);
    retryTimer = null;
}

function handleRegister(version: string, create: (deps: SandboxDeps) => SandboxUiFactory): boolean {
    if (!expectedVersion || version !== expectedVersion) {
        sawVersionMismatch = true;
        warnOnce(`Ignored mismatched sandbox bundle (got ${version || "none"}, expected ${expectedVersion || "none"})`);
        return false;
    }
    if (status === "ready") return true;
    registeredFactory = create(getDeps());
    status = "ready";
    cancelIdlePrefetch();
    clearRetryTimer();
    if (registeredFactory.zhCN) {
        registerZhLocale(registeredFactory.zhCN);
    }
    for (const listener of readyListeners) {
        try {
            listener();
        } catch {}
    }
    return true;
}

/** Exposes the shared host bridge before loading `sandbox.<hash>.js`. */
export function installSandboxHost(): SandboxGlobal | null {
    if (!expectedVersion) return null;
    const current = globalThis.__CORETANK_SANDBOX__;
    if (current && current.version === expectedVersion && current.deps === getDeps()) {
        return current;
    }
    const host: SandboxGlobal = {
        version: expectedVersion,
        deps: getDeps(),
        register: handleRegister,
    };
    globalThis.__CORETANK_SANDBOX__ = host;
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
        script.dataset.coretankSandbox = version;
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
    if (status !== "idle" || retryTimer !== null || attempts >= SANDBOX_MAX_ATTEMPTS) return;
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
    installSandboxHost();
    status = "loading";
    attempts++;

    const attempt = (async () => {
        try {
            await scriptLoader(expectedUrl, expectedVersion);
        } catch {
            // Handled below via status check
        }
        if (sandboxPackStatus() === "ready") return true;
        if (sawVersionMismatch) {
            status = "failed";
            return false;
        }
        if (attempts >= SANDBOX_MAX_ATTEMPTS) {
            status = "failed";
            warnOnce(`Sandbox UI bundle failed to load after ${attempts} attempts; gameplay continues without sandbox panels`);
            return false;
        }
        status = "idle";
        scheduleRetry();
        return false;
    })();

    inFlight = attempt;
    try {
        return await attempt;
    } finally {
        if (inFlight === attempt) inFlight = null;
    }
}

export function sandboxPackStatus(): SandboxLoadStatus {
    return status;
}

export function getSandboxUiFactory(): SandboxUiFactory | null {
    return registeredFactory;
}

export function onSandboxReady(listener: () => void): () => void {
    if (status === "ready") {
        listener();
        return () => {};
    }
    readyListeners.add(listener);
    return () => {
        readyListeners.delete(listener);
    };
}

export function ensureSandboxLoaded(): Promise<boolean> {
    if (status === "ready") return Promise.resolve(true);
    if (status === "failed" || !expectedUrl || !expectedVersion) return Promise.resolve(false);
    if (inFlight) return inFlight;
    if (retryTimer !== null) return Promise.resolve(false);
    return runAttempt();
}

/** Zero-allocation trigger when entering Sandbox mode. */
export function requestSandboxPack(): void {
    if (status !== "idle" || retryTimer !== null || !expectedUrl || !expectedVersion) return;
    void ensureSandboxLoaded();
}

/** Prefetches `sandbox.<hash>.js` (recommender + zh-CN locale table) during lobby idle time without blocking first paint. */
export function prefetchSandboxPack(): void {
    if (status !== "idle" || retryTimer !== null || idleCancel !== null || !expectedUrl || !expectedVersion) return;
    if (typeof window === "undefined" || typeof document === "undefined") return;
    const run = () => {
        idleCancel = null;
        void ensureSandboxLoaded();
    };
    if (typeof window.requestIdleCallback === "function") {
        const id = window.requestIdleCallback(run, { timeout: 1200 });
        idleCancel = () => window.cancelIdleCallback(id);
    } else {
        const id = window.setTimeout(run, 300);
        idleCancel = () => window.clearTimeout(id);
    }
}

/** Allows an explicit retry after a transient network failure (never retries a version mismatch). */
export function retrySandboxPack(): Promise<boolean> {
    if (status === "ready") return Promise.resolve(true);
    if (sawVersionMismatch || !expectedUrl || !expectedVersion) return Promise.resolve(false);
    if (inFlight) return inFlight;
    cancelIdlePrefetch();
    clearRetryTimer();
    status = "idle";
    attempts = 0;
    return runAttempt();
}

/** Test-only configuration and reset helper. */
export function configureSandboxPackForTest(options?: {
    url?: string;
    version?: string;
    loader?: SandboxScriptLoader;
    warn?: (msg: string) => void;
    retryDelaysMs?: readonly number[];
    factory?: SandboxUiFactory | null;
}): void {
    cancelIdlePrefetch();
    clearRetryTimer();
    readyListeners.clear();
    registeredFactory = options?.factory ?? null;
    status = registeredFactory ? "ready" : "idle";
    attempts = 0;
    sawVersionMismatch = false;
    warned = false;
    inFlight = null;
    expectedUrl = options?.url ?? BUILD_URL;
    expectedVersion = options?.version ?? BUILD_VERSION;
    scriptLoader = options?.loader ?? defaultScriptLoader;
    warnSink = options?.warn ?? ((msg) => console.warn(msg));
    retryDelays = options?.retryDelaysMs ?? RETRY_DELAYS_MS;
    globalThis.__CORETANK_SANDBOX__ = undefined;
}
