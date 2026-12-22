import { CORE_BY_ID, MatchTeam, loadoutFP } from "../../../../shared/src";
import { progressFor } from "../../hangar/progression";
import { loadoutToPreviewBuild, type LoadoutStore } from "../../hangar/store";
import { localizeText, t } from "../../i18n";
import { ColorId } from "../../protocol/constants";
import type { ColorPalette } from "../../render/colors";
import type { TankSpriteCache } from "../../render/geometry";
import { el, noFocus } from "../arena/dom";
import { TankCanvas } from "../arena/tankCanvas";
import { powerTag } from "./powerTag";

/** The loadouts to choose from for the next spawn, on the death screen and while a 3v3 match counts down. */
export class LoadoutRows {
    private readonly canvases = new Map<string, TankCanvas>();

    public constructor(
        private readonly list: HTMLElement,
        private readonly store: LoadoutStore,
        private readonly sprites: TankSpriteCache,
        private readonly palette: ColorPalette,
        /** First of the preview build ids, which must differ between lists. */
        private readonly buildId: number,
        private readonly onSelect: (id: string) => void
    ) {}

    public render(dpr: number, team?: number): void {
        const records = this.store.getRecords();
        const selectedId = this.store.getSelectedId();

        const ids = new Set(records.map((r) => r.loadout.id));
        for (const id of this.canvases.keys()) if (!ids.has(id)) this.canvases.delete(id);

        if (records.length === 0) {
            this.list.replaceChildren(el("div", "ah-death-next-empty ol-thin", {}, [t("death.nextLoadoutEmpty")]));
            return;
        }

        const color =
            team === MatchTeam.Blue ? ColorId.TeamBlue : team === MatchTeam.Red ? ColorId.TeamRed : ColorId.Tank;

        const rows = records.map(({ loadout, needsAdjustment }, idx) => {
            const core = CORE_BY_ID[loadout.core];
            const used = loadoutFP(loadout.weapons);
            const cap = this.store.cap(loadout);
            const isActive = loadout.id === selectedId;

            let mini = this.canvases.get(loadout.id);
            if (!mini) {
                mini = new TankCanvas(this.sprites);
                mini.el.className = "ah-dn-icon";
                this.canvases.set(loadout.id, mini);
            }
            mini.draw(loadoutToPreviewBuild(loadout, this.buildId - idx), this.palette, 34, dpr, 0.21, 0, 0.5, true, 34, color);

            const badges: HTMLElement[] = [];
            if (isActive) badges.push(el("span", "hg-pill hg-pill-active ol-thin", {}, [t("hangar.badgeCurrent")]));
            if (needsAdjustment) {
                badges.push(el("span", "hg-pill hg-pill-warn ol-thin", {}, [t("hangar.badgeNeedsAdjustment")]));
            }

            const btn = el(
                "button",
                `ah-dn-item${isActive ? " is-active" : ""}${needsAdjustment ? " is-invalid" : ""}`,
                {
                    type: "button",
                    role: "option",
                    "aria-selected": String(isActive),
                    "aria-disabled": String(needsAdjustment),
                    "data-loadout-id": loadout.id,
                    title: needsAdjustment ? t("death.nextLoadoutInvalidHint", { name: loadout.name }) : loadout.name,
                },
                [
                    mini.el,
                    el("span", "ah-dn-info", {}, [
                        el("span", "ah-dn-head", {}, [
                            el("span", "ah-dn-name ol-thin", {}, [loadout.name]),
                            ...(badges.length ? [el("span", "ah-dn-badges", {}, badges)] : []),
                        ]),
                        ...progressFor(loadout.unit),
                        el("span", "ah-dn-line", {}, [
                            el("span", `ah-dn-meta ol-thin${cap > 0 && used > cap ? " is-over" : ""}`, {}, [
                                t("home.loadoutMeta", { core: core ? localizeText(core.name) : loadout.core, used, cap }),
                            ]),
                            ...powerTag(this.store.power(loadout.weapons, loadout.unit)),
                        ]),
                    ]),
                ]
            );
            noFocus(btn);
            btn.addEventListener("click", () => this.onSelect(loadout.id));
            return btn;
        });
        this.list.replaceChildren(...rows);
    }
}
