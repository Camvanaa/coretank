import { ECONOMY, LEVELS, type CoreUnit } from "../../../../shared/src";
import { t } from "../../i18n";
import { el, setStyle } from "../arena/dom";

export interface UpgradeProjection {
    readonly startLevel: number;
    readonly level: number;
    readonly xp: number;
    readonly maxXp: number;
    readonly cost: number;
    readonly xpGain: number;
    readonly pointsGain: number;
    readonly capped: boolean;
}

/** Pure client-side mirror of AccountStore.award() for live level and XP bar previews. */
export function projectUpgrade(unit: CoreUnit, alloyInput: number | "next"): UpgradeProjection {
    const startLevel = unit.level;
    const currentMax = LEVELS[startLevel - 1]?.xp ?? 0;
    if (startLevel >= LEVELS.length || currentMax <= 0) {
        return {
            startLevel,
            level: startLevel,
            xp: 0,
            maxXp: 0,
            cost: 0,
            xpGain: 0,
            pointsGain: 0,
            capped: true,
        };
    }

    const remainingTotal = LEVELS.slice(startLevel - 1).reduce((sum, l) => sum + l.xp, -unit.xp);
    const rawAlloy =
        alloyInput === "next"
            ? Math.ceil((currentMax - unit.xp) / ECONOMY.xpPerAlloy)
            : Number.isFinite(alloyInput) && alloyInput > 0
              ? Math.floor(alloyInput)
              : 0;
    const maxCost = Math.ceil(remainingTotal / ECONOMY.xpPerAlloy);
    const cost = Math.min(rawAlloy, maxCost);
    const xpGain = Math.min(remainingTotal, cost * ECONOMY.xpPerAlloy);

    let level = startLevel;
    let xp = unit.xp + xpGain;
    while (level < LEVELS.length && xp >= LEVELS[level - 1].xp) {
        xp -= LEVELS[level - 1].xp;
        level++;
    }
    const pointsGain = LEVELS[level - 1].points - LEVELS[startLevel - 1].points;
    return {
        startLevel,
        level,
        xp,
        maxXp: LEVELS[level - 1].xp,
        cost,
        xpGain,
        pointsGain,
        capped: level >= LEVELS.length,
    };
}

export interface XpBarOptions {
    compact?: boolean;
    preview?: UpgradeProjection | null;
}

/** Diep-styled XP & Level bar replacing raw browser <progress> elements. */
export function createXpBar(unit: CoreUnit, opts: XpBarOptions = {}): HTMLElement {
    const max = LEVELS[unit.level - 1]?.xp ?? 0;
    const isMax = max <= 0;
    const ratio = isMax ? 1 : Math.max(0, Math.min(1, unit.xp / max));
    const preview = opts.preview ?? null;

    let previewRatio = ratio;
    const labelText = t("unit.progress", {
        level: unit.level,
        xp: isMax ? t("unit.max") : `${unit.xp}/${max}`,
    });

    if (preview && preview.xpGain > 0) {
        if (preview.level > unit.level) {
            previewRatio = 1;
        } else {
            previewRatio = Math.max(ratio, Math.min(1, preview.xp / max));
        }
    }

    const baseFill = el("i", "ct-xp-fill");
    const previewFill = el("i", "ct-xp-preview");

    setStyle(baseFill, "transform", `scaleX(${ratio.toFixed(4)})`);
    setStyle(previewFill, "transform", `scaleX(${previewRatio.toFixed(4)})`);

    const track = el(
        "div",
        `ct-xp-track${preview && preview.xpGain > 0 ? " has-preview" : ""}`,
        {
            role: "progressbar",
            "aria-valuemin": "0",
            "aria-valuemax": String(max || 1),
            "aria-valuenow": String(isMax ? 1 : unit.xp),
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
