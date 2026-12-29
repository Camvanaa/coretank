import { advanceXp, alloyToNext, ECONOMY, talentPointsAtLevel, xpToNext, type CoreUnit } from "../../../../shared/src";
import { t } from "../../i18n";
import { el } from "../arena/dom";
import { BarFill } from "./bar";

export interface UpgradeProjection {
    readonly startLevel: number;
    readonly level: number;
    readonly xp: number;
    readonly maxXp: number;
    readonly cost: number;
    readonly xpGain: number;
    readonly pointsGain: number;
}

export function projectUpgrade(unit: CoreUnit, alloyInput: number | "next", shared?: CoreUnit): UpgradeProjection {
    const startLevel = unit.level;
    const cost = alloyInput === "next" ? alloyToNext(unit) : alloyInput;
    const xpGain = cost * ECONOMY.xpPerAlloy;
    const { level, xp } = advanceXp(unit, xpGain, shared);
    const pointsGain = talentPointsAtLevel(level) - talentPointsAtLevel(startLevel);
    return {
        startLevel,
        level,
        xp,
        maxXp: xpToNext(level),
        cost,
        xpGain,
        pointsGain,
    };
}

export interface XpBarOptions {
    compact?: boolean;
    preview?: UpgradeProjection | null;
}

export function formatGroupedInt(value: number): string {
    return Math.trunc(value)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Diep-styled XP & Level bar replacing raw browser <progress> elements. */
export function createXpBar(unit: CoreUnit, opts: XpBarOptions = {}): HTMLElement {
    const max = xpToNext(unit.level);
    const ratio = Math.max(0, Math.min(1, unit.xp / max));
    const preview = opts.preview ?? null;

    let previewRatio = ratio;
    const labelText = t("unit.progress", {
        level: unit.level,
        xp: `${formatGroupedInt(unit.xp)}/${formatGroupedInt(max)}`,
    });

    if (preview && preview.xpGain > 0) {
        if (preview.level > unit.level) {
            previewRatio = 1;
        } else {
            previewRatio = Math.max(ratio, Math.min(1, preview.xp / max));
        }
    }

    const baseFill = new BarFill(ratio, "#2ee072").root;
    const previewFill = new BarFill(previewRatio, "#ffe869").root;

    const track = el(
        "div",
        `ct-xp-track${preview && preview.xpGain > 0 ? " has-preview" : ""}`,
        {
            role: "progressbar",
            "aria-valuemin": "0",
            "aria-valuemax": String(max),
            "aria-valuenow": String(unit.xp),
            "aria-label": labelText,
        },
        [previewFill, baseFill, el("span", "ct-xp-text ol-thin", {}, [labelText])]
    );

    return el(
        "div",
        `unit-progress ct-xp-bar${opts.compact ? " is-compact" : ""}`,
        {},
        [track]
    );
}
