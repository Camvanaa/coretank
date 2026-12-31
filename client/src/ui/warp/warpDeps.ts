import type {
    CORES,
    CORE_BY_ID,
    CORE_TEMPER_BY_ID,
    STANDARD_5_CORES,
    STANDARD_WEAPONS,
    WARP_BANNER_BY_ID,
    WEAPON_BY_ID,
    WEAPON_CASES,
    WEAPON_CASE_BY_ID,
    WEAR_TIERS,
    WEIGHT_CLASS_LABELS,
    clampCoreTemper,
    createInitialWarpState,
    formatSkillDescription,
    formatWearFloat,
    previewTradeUpStatTrakChance,
    previewTradeUpWear,
    wearStatMultipliers,
    wearTierOf,
    CoreId,
    WarpBannerId,
    WarpHistoryEntry,
    WeaponCaseId,
    CaseHistoryEntry,
    CaseOpenResultItem,
} from "../../../../shared/src";
import type { Account, CraftSummary } from "../../../../shared/src/account";
import type { WarpPullResultItem } from "../../../../shared/src/catalog/warp";
import type { MessageKey } from "../../i18n";
import type { ColorPalette } from "../../render/colors";
import type { TankSpriteCache } from "../../render/geometry";
import type { ICONS, SILHOUETTES } from "../arena/icons";
import type { TankCanvas } from "../arena/tankCanvas";
import type { createBarrelCell } from "../components/barrelCell";
import type { createCoreEmblemCanvas } from "../components/coreCard";
import type { weaponText } from "../components/weaponSummary";
import type { renderKeywordNodes } from "../components/keywordText";
import type { openOverlay } from "../overlay";

export interface OpenWarpOptions {
    readonly banner?: WarpBannerId | WeaponCaseId;
    readonly onOpenHangar?: (core?: CoreId, tab?: "core" | "temper") => void;
}

export interface SubmitResult {
    account: Account;
    key?: string;
    summary?: CraftSummary;
    results?: WarpPullResultItem[] | CaseOpenResultItem[];
    result?: WarpPullResultItem | CaseOpenResultItem;
    alloy?: number;
}

export interface WarpHostDeps {
    readonly CORES: typeof CORES;
    readonly CORE_BY_ID: typeof CORE_BY_ID;
    readonly CORE_TEMPER_BY_ID: typeof CORE_TEMPER_BY_ID;
    readonly STANDARD_5_CORES: typeof STANDARD_5_CORES;
    readonly STANDARD_WEAPONS: typeof STANDARD_WEAPONS;
    readonly WARP_4_HARD_PITY: number;
    readonly WARP_5_HARD_PITY: number;
    readonly WARP_BANNER_BY_ID: typeof WARP_BANNER_BY_ID;
    readonly WARP_STANDARD_ALLOY_COST: number;
    readonly WARP_STANDARD_SELECTOR_THRESHOLD: number;
    readonly WARP_VOUCHERS_PER_ESSENCE: number;
    readonly WEAPON_BY_ID: typeof WEAPON_BY_ID;
    readonly WEAPON_CASES: typeof WEAPON_CASES;
    readonly WEAPON_CASE_BY_ID: typeof WEAPON_CASE_BY_ID;
    readonly WEAR_TIERS: typeof WEAR_TIERS;
    readonly CASE_OPEN_VOUCHER_COST: number;
    readonly CASE_GOLD_HARD_PITY: number;
    readonly CASE_TRADEUP_INPUT_COUNT: number;
    readonly CASE_DISMANTLE_ALLOY: number;
    readonly WEIGHT_CLASS_LABELS: typeof WEIGHT_CLASS_LABELS;
    readonly clampCoreTemper: typeof clampCoreTemper;
    readonly createInitialWarpState: typeof createInitialWarpState;
    readonly formatSkillDescription: typeof formatSkillDescription;
    readonly formatWearFloat: typeof formatWearFloat;
    readonly wearTierOf: typeof wearTierOf;
    readonly wearStatMultipliers: typeof wearStatMultipliers;
    readonly previewTradeUpWear: typeof previewTradeUpWear;
    readonly previewTradeUpStatTrakChance: typeof previewTradeUpStatTrakChance;
    readonly tankColorId: number;
    readonly getAccount: () => Account | undefined;
    readonly errorText: (e: unknown) => string;
    readonly refreshAccount: () => Promise<Account>;
    readonly requestWarpHistory: (banner?: string, limit?: number) => Promise<WarpHistoryEntry[]>;
    readonly requestCaseHistory: (caseId?: string, limit?: number) => Promise<CaseHistoryEntry[]>;
    readonly submit: (action: string, body: object) => Promise<SubmitResult>;
    readonly formatBarrelName: (kind: keyof typeof WEAPON_BY_ID, rarity: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7) => string;
    readonly getCatalogLocale: () => "zh" | "en";
    readonly localizeText: (txt: { readonly zh: string; readonly en: string }) => string;
    readonly t: (key: MessageKey, params?: Record<string, string | number>) => string;
    readonly el: typeof import("../arena/dom").el;
    readonly setShown: typeof import("../arena/dom").setShown;
    readonly setText: typeof import("../arena/dom").setText;
    readonly toggleClass: typeof import("../arena/dom").toggleClass;
    readonly withIcon: typeof import("../arena/dom").withIcon;
    readonly shade: typeof import("../arena/dom").shade;
    readonly ICONS: typeof ICONS;
    readonly SILHOUETTES: typeof SILHOUETTES;
    readonly TankCanvas: typeof TankCanvas;
    readonly createBarrelCell: typeof createBarrelCell;
    readonly createCoreEmblemCanvas: typeof createCoreEmblemCanvas;
    readonly weaponText: typeof weaponText;
    readonly renderKeywordNodes: typeof renderKeywordNodes;
    readonly getUiRenderContext: () => { sprites: TankSpriteCache; palette: ColorPalette };
    readonly formatGroupedInt: (n: number) => string;
    readonly button: typeof import("../home/parts").button;
    readonly icon: typeof import("../home/parts").icon;
    readonly openOverlay: typeof openOverlay;
    readonly releaseCanvasBacking: (canvas: HTMLCanvasElement) => void;
}

export interface WarpLazyController {
    open(deps: WarpHostDeps, options?: OpenWarpOptions): void;
    close(): void;
    isOpen(): boolean;
    refreshLocale(): void;
}
