import { BASIC_CORES, CORE_BY_ID, ECONOMY, WEIGHT_CLASS_LABELS, type CoreId } from "../../../../shared/src";
import { firePoints } from "../../../../shared/src/loadout/cost";
import { errorText, submit } from "../../account";
import { localizeText, t } from "../../i18n";
import { el, setShown, setText, withIcon } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { createCoreEmblemCanvas } from "../components/coreCard";
import { setKeywordText } from "../components/keywordText";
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

    const backBtn = button("ab ab-gray hg-back starter-close", closeStarter, [t("inventory.close")]);
    const titleEl = el("h2", "hg-title starter-title ol", {}, [t("inventory.choose")]);
    const giftText = el("span", "", {}, [t("inventory.gift", { amount: ECONOMY.starterAlloy })]);
    const giftEl = withIcon(el("div", "starter-gift ol-thin", {}, [giftText]), SILHOUETTES.alloy);

    const gridEl = el("div", "starter-grid", { role: "listbox", "aria-label": t("inventory.choose") });
    const bodyEl = el("div", "starter-body ct-scroll", {}, [gridEl]);

    const footEmblemHost = el("div", "starter-foot-emblem");
    const footNameEl = el("span", "ol-thin");
    const footSubEl = el("span", "starter-foot-sub");
    const footInfoEl = el("div", "starter-foot-info", { hidden: true }, [
        footEmblemHost,
        el("div", "starter-foot-text", {}, [footNameEl, footSubEl]),
    ]);
    const footPromptEl = el("div", "starter-foot-prompt ol-thin", {}, [t("inventory.starterPrompt")]);
    const confirmBtn = button("ab ab-green starter-confirm", () => { if (chosen) void take(chosen); }, [t("inventory.starterConfirm")]);
    confirmBtn.dataset.starterConfirm = "true";
    confirmBtn.disabled = true;

    const footEmblems = new Map<CoreId, HTMLCanvasElement>();
    const cardRefs = new Map<CoreId, {
        node: HTMLButtonElement;
        name: HTMLElement;
        weight: HTMLElement;
        fp: HTMLElement;
        role: HTMLElement;
        desc: HTMLElement;
        active: HTMLElement;
        passive: HTMLElement;
    }>();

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

    const syncSelection = () => {
        for (const [id, ref] of cardRefs) {
            const isSelected = chosen === id;
            ref.node.classList.toggle("is-selected", isSelected);
            ref.node.setAttribute("aria-selected", String(isSelected));
        }
        const core = chosen ? CORE_BY_ID[chosen] : null;
        confirmBtn.disabled = !core;
        setShown(footInfoEl, Boolean(core));
        setShown(footPromptEl, !core);
        if (core) {
            let emblem = footEmblems.get(core.id);
            if (!emblem) {
                emblem = createCoreEmblemCanvas(core.id, 34).el;
                footEmblems.set(core.id, emblem);
            }
            if (footEmblemHost.firstChild !== emblem) {
                footEmblemHost.replaceChildren(emblem);
            }
            setText(footNameEl, t("inventory.starterSelected", { name: localizeText(core.name) }));
            setText(footSubEl, `${localizeText(WEIGHT_CLASS_LABELS[core.weightClass])} · ${localizeText(core.source.role)}`);
        }
    };

    const syncLocale = () => {
        root.setAttribute("aria-label", t("inventory.choose"));
        gridEl.setAttribute("aria-label", t("inventory.choose"));
        setText(backBtn, t("inventory.close"));
        setText(titleEl, t("inventory.choose"));
        setText(giftText, t("inventory.gift", { amount: ECONOMY.starterAlloy }));
        setText(footPromptEl, t("inventory.starterPrompt"));
        setText(confirmBtn, t("inventory.starterConfirm"));
        for (const core of BASIC_CORES) {
            const ref = cardRefs.get(core.id);
            if (!ref) continue;
            setText(ref.name, localizeText(core.name));
            setText(ref.weight, localizeText(WEIGHT_CLASS_LABELS[core.weightClass]));
            setText(ref.fp, t("hangar.coreFpCap", { fp: firePoints(core, 1, [], 0).fpCap }));
            setText(ref.role, localizeText(core.source.role));
            setKeywordText(ref.desc, localizeText(core.description), { interactive: true });
            setText(ref.active, `F · ${localizeText(core.activeSkill.name)}`);
            setText(ref.passive, localizeText(core.passiveSkill.name));
        }
        syncSelection();
    };

    for (const core of BASIC_CORES) {
        const name = el("div", "starter-name ol-thin");
        const weight = el("span", "hg-pill hg-pill-weight ol-thin");
        const fp = el("span", "hg-pill hg-pill-fp ol-thin");
        const role = el("div", "starter-role");
        const desc = el("p", "starter-desc");
        const active = el("span", "starter-skill-tag");
        const passive = el("span", "starter-skill-tag is-passive");
        const node = button("starter-card", () => {
            chosen = core.id;
            syncSelection();
        }, [
            el("div", "starter-card-head", {}, [
                el("div", "starter-emblem-box", {}, [createCoreEmblemCanvas(core.id, 56).el]),
                el("div", "starter-title-col", {}, [
                    name,
                    el("div", "starter-meta-row", {}, [weight, fp]),
                ]),
            ]),
            role,
            desc,
            el("div", "starter-skills", {}, [active, passive]),
        ]);
        node.setAttribute("role", "option");
        node.dataset.starter = core.id;
        node.setAttribute("aria-selected", "false");
        cardRefs.set(core.id, { node, name, weight, fp, role, desc, active, passive });
        gridEl.append(node);
    }

    root.append(el("div", "ap hg-shell starter-shell", {}, [
        el("header", "hg-top starter-top", {}, [backBtn, titleEl, giftEl]),
        bodyEl,
        error,
        el("footer", "hg-footer starter-footer", {}, [
            el("div", "starter-foot-slot", {}, [footPromptEl, footInfoEl]),
            confirmBtn,
        ]),
    ]));

    syncLocale();
    const overlay = openOverlay({ root, onClose: () => { open = null; } });
    open = { overlay, draw: syncLocale };
}
