import { CORES, TALENT_LINES, talentEffects, type CoreId, type CoreUnit } from "../../../../shared/src";
import { localizeText } from "../../i18n";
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

const EXTRA_LINE_COLORS: Readonly<Record<string, string>> = {
    critical: "#ff6b3d",
    elementalPierce: "#3de0d0",
    elementalDamage: "#b98cff",
    vision: "#5ad2ff",
};

/** Levels in the talent lines, in the colours of the old stat bars plus those of the newer lines. */
export function createUnitStatSummary(unitOrTalents: CoreUnit | readonly string[]): HTMLElement {
    const { palette } = getUiRenderContext();
    const talents = Array.isArray(unitOrTalents) ? unitOrTalents : (unitOrTalents as CoreUnit).talents;
    const { lines } = talentEffects(talents);
    const chips = TALENT_LINES.map(({ id, name }, idx) => {
        const val = lines[id];
        const chip = el("span", `ct-stat-chip${val > 0 ? " is-nonzero" : ""}`, { title: `${localizeText(name)}: ${val}` }, [
            String(val),
        ]);
        setStyle(chip, "--c", EXTRA_LINE_COLORS[id] ?? palette.statColors[idx + 1] ?? "#85ff43");
        return chip;
    });
    return el("div", "ct-stat-summary", {}, chips);
}
