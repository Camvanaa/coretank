import { CORES, CORE_BY_ID, ECONOMY, WEIGHT_CLASS_LABELS, type CoreId } from "../../../../shared/src";
import { firePoints } from "../../../../shared/src/loadout/cost";
import { errorText, submit } from "../../account";
import { localizeText, t } from "../../i18n";
import { el, setShown, setText, withIcon } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { createCoreEmblemCanvas } from "../components/coreCard";
import { button } from "../home/parts";
import { openOverlay, type Overlay } from "../overlay";

let open: { overlay: Overlay; draw: () => void } | null = null;

export function refreshStarterLocale(): void {
    open?.draw();
}

export function closeStarter(): void {
    open?.overlay.close();
}

/** The first core of a new account, over the whole page. It can be taken once. */
export function openStarter(): void {
    closeStarter();
    let chosen: CoreId | null = null;
    let busy = false;
    const root = el("section", "starter-overlay", { id: "starter-overlay", role: "dialog", "aria-modal": "true" });
    const error = el("div", "starter-error ol-thin", { role: "alert", hidden: true });

    const take = async (core: CoreId) => {
        if (busy) return;
        busy = true;
        setShown(error, false);
        try {
            await submit("starter", { core });
            overlay.close();
        } catch (e) {
            setText(error, errorText(e));
            setShown(error, true);
        } finally {
            busy = false;
        }
    };

    const card = (core: (typeof CORES)[number]) => {
        const isSelected = chosen === core.id;
        const node = button(`starter-card${isSelected ? " is-selected" : ""}`, () => {
            chosen = core.id;
            draw();
        }, [
            el("div", "starter-card-head", {}, [
                el("div", "starter-emblem-box", {}, [createCoreEmblemCanvas(core.id, 56).el]),
                el("div", "starter-title-col", {}, [
                    el("div", "starter-name ol-thin", {}, [localizeText(core.name)]),
                    el("div", "starter-meta-row", {}, [
                        el("span", "hg-pill hg-pill-weight ol-thin", {}, [localizeText(WEIGHT_CLASS_LABELS[core.weightClass])]),
                        el("span", "hg-pill hg-pill-fp ol-thin", {}, [t("hangar.coreFpCap", { fp: firePoints(core, 1, [], 0).fpCap })]),
                    ]),
                ]),
            ]),
            el("div", "starter-role", {}, [localizeText(core.source.role)]),
            el("p", "starter-desc", {}, [localizeText(core.description)]),
            el("div", "starter-skills", {}, [
                el("span", "starter-skill-tag", {}, [`F · ${localizeText(core.activeSkill.name)}`]),
                el("span", "starter-skill-tag is-passive", {}, [localizeText(core.passiveSkill.name)]),
            ]),
        ]);
        node.setAttribute("role", "option");
        node.dataset.starter = core.id;
        node.setAttribute("aria-selected", String(isSelected));
        return node;
    };

    const draw = () => {
        root.setAttribute("aria-label", t("inventory.choose"));
        const scrolled = root.querySelector(".starter-body")?.scrollTop ?? 0;
        const core = chosen && CORE_BY_ID[chosen];
        const confirm = button("ab ab-green starter-confirm", () => { if (chosen) void take(chosen); }, [t("inventory.starterConfirm")]);
        confirm.dataset.starterConfirm = "true";
        confirm.disabled = !core;
        const body = el("div", "starter-body", {}, [
            el("div", "starter-grid", { role: "listbox", "aria-label": t("inventory.choose") }, CORES.map(card)),
        ]);
        root.replaceChildren(el("div", "ap hg-shell starter-shell", {}, [
            el("header", "hg-top starter-top", {}, [
                button("ab ab-gray hg-back starter-close", closeStarter, [t("inventory.close")]),
                el("h2", "hg-title ol", {}, [t("inventory.choose")]),
                withIcon(el("div", "starter-gift ol-thin", {}, [t("inventory.gift", { amount: ECONOMY.starterAlloy })]), SILHOUETTES.alloy),
            ]),
            error,
            body,
            el("footer", "hg-footer starter-footer", {}, [
                core
                    ? el("div", "starter-foot-info", {}, [
                          el("div", "starter-foot-emblem", {}, [createCoreEmblemCanvas(core.id, 34).el]),
                          el("div", "starter-foot-text", {}, [
                              el("span", "ol-thin", {}, [t("inventory.starterSelected", { name: localizeText(core.name) })]),
                              el("span", "starter-foot-sub", {}, [
                                  `${localizeText(WEIGHT_CLASS_LABELS[core.weightClass])} · ${localizeText(core.source.role)}`,
                              ]),
                          ]),
                      ])
                    : el("div", "starter-foot-prompt ol-thin", {}, [t("inventory.starterPrompt")]),
                confirm,
            ]),
        ]));
        body.scrollTop = scrolled;
    };

    draw();
    const overlay = openOverlay({ root, onClose: () => { open = null; } });
    open = { overlay, draw };
}
