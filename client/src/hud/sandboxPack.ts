import {
    CORE_BY_ID,
    RARITIES,
    SANDBOX_DUMMY_DEFENSE_MAX,
    SANDBOX_DUMMY_DEFENSE_MIN,
    WEAPONS,
    WEAPON_BY_ID,
    type CompactLoadout,
} from "../../../shared/src";
import { RELEASED } from "../../../shared/src/catalog/released";
import {
    TUNE_FACTOR,
    shownValue,
    tuneField,
    tuneFields,
    tuned,
} from "../../../shared/src/catalog/tuning";
import { writtenWeapon } from "../../../shared/src/catalog/weapons";
import type { LoadoutStore } from "../hangar/store";
import { formatCombat, localizeText, t } from "../i18n";
import type { DiepNetClient } from "../net/client";
import type { WorldState } from "../protocol/state";
import { copyTextWithFallback } from "../ui/arena/clipboard";
import { closeButton, el, noFocus, setText, shade, toggleClass } from "../ui/arena/dom";
import { createBarrelCell, rarityTextColor } from "../ui/components/barrelCell";
import { confirmDialog } from "../ui/components/confirmDialog";
import { weaponStatsForDef } from "../ui/components/weaponSummary";
import { isModalOpen } from "../ui/overlay";

declare const __CORETANK_SANDBOX_URL__: string | undefined;
declare const __CORETANK_SANDBOX_VERSION__: string | undefined;

export interface SandboxToolbarApi {
    readonly root: HTMLElement;
    setTuningOpen(open: boolean): void;
    applyLocale(): void;
    update(state: WorldState, alive: boolean): void;
}

export interface TuningPanelApi {
    readonly root: HTMLElement;
    toggle(): void;
    applyLocale(): void;
    update(state: WorldState, active: boolean, now: number): void;
}

/** Factory registered by `sandbox.<hash>.js` once its version matches `app.<hash>.js`. */
export interface SandboxUiFactory {
    createToolbar(
        net: DiepNetClient,
        loadouts: LoadoutStore,
        onOpenHangar: () => void,
        onSelectLoadout: (loadout: CompactLoadout) => void,
        onToggleTuning: () => void
    ): SandboxToolbarApi;
    createTuningPanel(
        net: DiepNetClient,
        loadouts: LoadoutStore,
        onOpenChange?: (open: boolean) => void
    ): TuningPanelApi;
}

/** Shared singletons and helpers supplied by `app.<hash>.js` so `sandbox.<hash>.js` never duplicates catalogs or state. */
export interface SandboxDeps {
    readonly CORE_BY_ID: typeof CORE_BY_ID;
    readonly RARITIES: typeof RARITIES;
    readonly WEAPONS: typeof WEAPONS;
    readonly WEAPON_BY_ID: typeof WEAPON_BY_ID;
    readonly SANDBOX_DUMMY_DEFENSE_MAX: typeof SANDBOX_DUMMY_DEFENSE_MAX;
    readonly SANDBOX_DUMMY_DEFENSE_MIN: typeof SANDBOX_DUMMY_DEFENSE_MIN;
    readonly RELEASED: typeof RELEASED;
    readonly TUNE_FACTOR: typeof TUNE_FACTOR;
    readonly shownValue: typeof shownValue;
    readonly tuneField: typeof tuneField;
    readonly tuneFields: typeof tuneFields;
    readonly tuned: typeof tuned;
    readonly writtenWeapon: typeof writtenWeapon;
    readonly formatCombat: typeof formatCombat;
    readonly localizeText: typeof localizeText;
    readonly t: typeof t;
    readonly closeButton: typeof closeButton;
    readonly el: typeof el;
    readonly noFocus: typeof noFocus;
    readonly setText: typeof setText;
    readonly shade: typeof shade;
    readonly toggleClass: typeof toggleClass;
    readonly isModalOpen: typeof isModalOpen;
    readonly copyTextWithFallback: typeof copyTextWithFallback;
    readonly createBarrelCell: typeof createBarrelCell;
    readonly rarityTextColor: typeof rarityTextColor;
    readonly confirmDialog: typeof confirmDialog;
    readonly weaponStatsForDef: typeof weaponStatsForDef;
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
        CORE_BY_ID,
        RARITIES,
        WEAPONS,
        WEAPON_BY_ID,
        SANDBOX_DUMMY_DEFENSE_MAX,
        SANDBOX_DUMMY_DEFENSE_MIN,
        RELEASED,
        TUNE_FACTOR,
        shownValue,
        tuneField,
        tuneFields,
        tuned,
        writtenWeapon,
        formatCombat,
        localizeText,
        t,
        closeButton,
        el,
        noFocus,
        setText,
        shade,
        toggleClass,
        isModalOpen,
        copyTextWithFallback,
        createBarrelCell,
        rarityTextColor,
        confirmDialog,
        weaponStatsForDef,
    };
}

function warnOnce(detail: string): void {
    if (warned) return;
    warned = true;
    warnSink(`[coretank] ${detail}`);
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
    clearRetryTimer();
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

/** Allows an explicit retry after a transient network failure (never retries a version mismatch). */
export function retrySandboxPack(): Promise<boolean> {
    if (status === "ready") return Promise.resolve(true);
    if (sawVersionMismatch || !expectedUrl || !expectedVersion) return Promise.resolve(false);
    if (inFlight) return inFlight;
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
