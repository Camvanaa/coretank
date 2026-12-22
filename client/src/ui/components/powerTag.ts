import { t } from "../../i18n";
import { el, setShown, setText, withIcon } from "../arena/dom";
import { ICONS } from "../arena/icons";

/** Small sword plus number, or plus "Power 28" where there is room for the word. Hidden until it has a value. */
export function createPowerTag(className = "", labelled = false): HTMLElement {
    const tag = withIcon(el("b", `pw-tag ol-thin ${className}`.trim(), {}, [el("b", "pw-num")]), ICONS.power);
    tag.hidden = true;
    if (labelled) tag.dataset.labelled = "";
    return tag;
}

export function setPower(tag: HTMLElement, power: number | null | undefined): void {
    setShown(tag, power !== null && power !== undefined);
    if (power === null || power === undefined) return;
    const label = t("power.label", { power });
    setText(tag.lastElementChild as HTMLElement, "labelled" in tag.dataset ? label : String(power));
    if (tag.title !== label) tag.title = label;
}

/** For cards that are rebuilt on every change: the finished tag, or nothing without a rating. */
export function powerTag(power: number | null): HTMLElement[] {
    if (power === null) return [];
    const tag = createPowerTag();
    setPower(tag, power);
    return [tag];
}
