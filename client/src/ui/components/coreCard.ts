import { CORES, CORE_BY_ID, type CoreId, type CoreUnit } from "../../../../shared/src";
import { t, type MessageKey } from "../../i18n";
import { ColorId } from "../../protocol/constants";
import { el, setStyle } from "../arena/dom";
import { TankCanvas } from "../arena/tankCanvas";
import { getUiRenderContext } from "./renderContext";

/** Draw a core's emblem on a TankCanvas (matches docs/plan/assets/core-emblems.png). */
export function createCoreEmblemCanvas(
    coreId: CoreId,
    size = 44,
    dpr = window.devicePixelRatio || 1,
    className = "ct-core-emblem"
): TankCanvas {
    const { sprites, palette } = getUiRenderContext();
    const tc = new TankCanvas(sprites);
    tc.el.className = className;
    const idx = CORES.findIndex((c) => c.id === coreId);
    tc.draw(
        { buildId: -5000 - Math.max(0, idx), core: coreId, weapons: [] },
        palette,
        size,
        dpr,
        0.29 * (size / 40),
        0,
        0.5,
        true,
        size,
        ColorId.Tank
    );
    return tc;
}

/** Compact 8-stat summary strip matching diep stat bar colors. */
export function createUnitStatSummary(unit: CoreUnit): HTMLElement {
    const { palette } = getUiRenderContext();
    const caps = CORE_BY_ID[unit.core]?.statCaps ?? [7, 7, 7, 7, 7, 7, 7, 7];
    const chips = unit.stats.map((val, idx) => {
        const chip = el(
            "span",
            `ct-stat-chip${val > 0 ? " is-nonzero" : ""}`,
            { title: `${t(`stat.${idx}` as MessageKey)}: ${val}/${caps[idx]}` },
            [String(val)]
        );
        setStyle(chip, "--c", palette.statColors[7 - idx] || "#85ff43");
        return chip;
    });
    return el("div", "ct-stat-summary", {}, chips);
}
