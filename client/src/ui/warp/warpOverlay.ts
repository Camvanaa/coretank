import {
    CORES,
    CORE_BY_ID,
    CORE_TEMPER_BY_ID,
    STANDARD_5_CORES,
    STANDARD_WEAPONS,
    WARP_4_HARD_PITY,
    WARP_5_HARD_PITY,
    WARP_BANNER_BY_ID,
    WARP_STANDARD_ALLOY_COST,
    WARP_STANDARD_SELECTOR_THRESHOLD,
    WARP_VOUCHERS_PER_ESSENCE,
    WEAPON_BY_ID,
    WEAPON_CASES,
    WEAPON_CASE_BY_ID,
    WEAR_TIERS,
    CASE_OPEN_VOUCHER_COST,
    CASE_GOLD_HARD_PITY,
    CASE_TRADEUP_INPUT_COUNT,
    CASE_DISMANTLE_ALLOY,
    WEIGHT_CLASS_LABELS,
    clampCoreTemper,
    createInitialWarpState,
    formatSkillDescription,
    formatWearFloat,
    previewTradeUpStatTrakChance,
    previewTradeUpWear,
    wearStatMultipliers,
    wearTierOf,
    type CoreId,
    type WarpBannerId,
} from "../../../../shared/src";
import { account, errorText, refreshAccount, requestCaseHistory, requestWarpHistory, submit } from "../../account";
import { ensureSandboxLoaded, getSandboxUiFactory, requestSandboxPack } from "../../hud/sandboxPack";
import { formatBarrelName, getCatalogLocale, localizeText, t } from "../../i18n";
import { ColorId } from "../../protocol/constants";
import { releaseCanvasBacking } from "../../render/canvasGuard";
import { el, setShown, setText, shade, toggleClass, withIcon } from "../arena/dom";
import { ICONS, SILHOUETTES } from "../arena/icons";
import { TankCanvas } from "../arena/tankCanvas";
import { createBarrelCell } from "../components/barrelCell";
import { createCoreEmblemCanvas } from "../components/coreCard";
import { weaponText } from "../components/weaponSummary";
import { renderKeywordNodes } from "../components/keywordText";
import { getUiRenderContext } from "../components/renderContext";
import { formatGroupedInt } from "../components/xpBar";
import { button, icon } from "../home/parts";
import { openOverlay } from "../overlay";
import type { OpenWarpOptions, WarpHostDeps } from "./warpDeps";

export type { OpenWarpOptions } from "./warpDeps";

/** Default Hangar jump callback registered once by `ArenaHud` so any Warp caller can navigate into Hangar. */
let defaultOpenHangar: ((core?: CoreId, tab?: "core" | "temper") => void) | undefined;
let openRequestSeq = 0;

const warpDeps: WarpHostDeps = {
    CORES,
    CORE_BY_ID,
    CORE_TEMPER_BY_ID,
    STANDARD_5_CORES,
    STANDARD_WEAPONS,
    WARP_4_HARD_PITY,
    WARP_5_HARD_PITY,
    WARP_BANNER_BY_ID,
    WARP_STANDARD_ALLOY_COST,
    WARP_STANDARD_SELECTOR_THRESHOLD,
    WARP_VOUCHERS_PER_ESSENCE,
    WEAPON_BY_ID,
    WEAPON_CASES,
    WEAPON_CASE_BY_ID,
    WEAR_TIERS,
    CASE_OPEN_VOUCHER_COST,
    CASE_GOLD_HARD_PITY,
    CASE_TRADEUP_INPUT_COUNT,
    CASE_DISMANTLE_ALLOY,
    WEIGHT_CLASS_LABELS,
    clampCoreTemper,
    createInitialWarpState,
    formatSkillDescription,
    formatWearFloat,
    wearTierOf,
    wearStatMultipliers,
    previewTradeUpWear,
    previewTradeUpStatTrakChance,
    tankColorId: ColorId.Tank,
    getAccount: () => account,
    errorText,
    refreshAccount,
    requestWarpHistory,
    requestCaseHistory,
    submit,
    formatBarrelName,
    getCatalogLocale,
    localizeText,
    t,
    el,
    setShown,
    setText,
    toggleClass,
    withIcon,
    shade,
    ICONS,
    SILHOUETTES,
    TankCanvas,
    createBarrelCell,
    createCoreEmblemCanvas,
    weaponText,
    renderKeywordNodes,
    getUiRenderContext,
    formatGroupedInt,
    button,
    icon,
    openOverlay,
    releaseCanvasBacking: (canvas) => releaseCanvasBacking(canvas),
};

export function setDefaultWarpHangarBridge(fn: (core?: CoreId, tab?: "core" | "temper") => void): void {
    defaultOpenHangar = fn;
}

export function preloadWarpOverlay(): void {
    requestSandboxPack();
}

export function isWarpOverlayOpen(): boolean {
    return getSandboxUiFactory()?.warp?.isOpen() ?? false;
}

export function closeWarpOverlay(): void {
    openRequestSeq++;
    getSandboxUiFactory()?.warp?.close();
}

export function refreshWarpOverlayLocale(): void {
    getSandboxUiFactory()?.warp?.refreshLocale();
}

function bannerForCore(coreId?: CoreId): WarpBannerId {
    if (coreId === "mauler") return "mauler";
    if (coreId === "condor") return "condor";
    if (coreId && CORE_BY_ID[coreId]?.pool === "standard") return "standard";
    return "condor";
}

export function openWarpForCore(coreId: CoreId, onUserClose?: () => void): void {
    openWarpOverlay({ banner: bannerForCore(coreId), onUserClose });
}

/**
 * Independent full-screen HSR-inspired Core Warp overlay entry API.
 * Lazily hydrates from `sandbox.<hash>.js` so `app.<hash>.js.gz` stays comfortably under the 1,000,000 B budget.
 */
export function openWarpOverlay(options: OpenWarpOptions = {}): void {
    const merged: OpenWarpOptions = {
        banner: options.banner,
        onOpenHangar: options.onOpenHangar ?? defaultOpenHangar,
        onUserClose: options.onUserClose,
    };
    const readyWarp = getSandboxUiFactory()?.warp;
    if (readyWarp) {
        openRequestSeq++;
        readyWarp.open(warpDeps, merged);
        return;
    }
    const seq = ++openRequestSeq;
    void ensureSandboxLoaded().then((ok) => {
        if (!ok || seq !== openRequestSeq) return;
        getSandboxUiFactory()?.warp?.open(warpDeps, merged);
    });
}
