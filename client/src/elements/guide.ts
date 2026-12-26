import { getLocale } from "../i18n";
import { el, noFocus, shade, toggleClass } from "../ui/arena/dom";
import {
    ELEMENT_ORDER,
    REACTION_GROUPS,
    REACTION_SPECS,
    isElement,
    type Element,
    type ReactionFormulaToken,
    type ReactionSpec,
} from "./catalog";
import {
    BLUNT_COLOR,
    badgeGlyphColor,
    elementBorder,
    elementFill,
    getBluntIconSvg,
    getElementIconSvg,
    reactionColor,
    reactionTextColor,
} from "./icons";
import {
    elementName,
    et,
    reactionDescription,
    reactionGroupLabel,
    reactionName,
} from "./text";

function makeFormulaToken(token: ReactionFormulaToken): HTMLElement {
    if (isElement(token)) {
        const fill = elementFill(token);
        const border = elementBorder(token);
        const fg = badgeGlyphColor(fill);
        const ico = el("span", "el-rx-tok is-icon-only", {
            title: elementName(token),
            "aria-label": elementName(token),
            style: `--el-c:${fill};--el-d:${border};--el-fg:${fg}`,
        });
        ico.innerHTML = getElementIconSvg(token);
        return ico;
    }

    if (token === "blunt") {
        const ico = el("span", "el-pill-ico", { "aria-hidden": "true" });
        ico.innerHTML = getBluntIconSvg();
        return el(
            "span",
            "el-rx-tok ol-thin",
            { style: `--el-c:${BLUNT_COLOR};--el-d:${shade(BLUNT_COLOR)};--el-fg:#ffffff` },
            [ico, el("span", "", {}, [et("blunt")])]
        );
    }

    if (token === "phec") {
        return el(
            "span",
            "el-rx-tok ol-thin",
            {
                title: et("tokenPhec"),
                style: `--el-c:#575c68;--el-d:${shade("#575c68")};--el-fg:#f4f7fb`,
            },
            [et("tokenPhecShort")]
        );
    }

    if (token === "freezeState") {
        const c = reactionColor("freeze");
        return el(
            "span",
            "el-rx-tok ol-thin",
            { style: `--el-c:${c};--el-d:${shade(c)};--el-fg:${badgeGlyphColor(c)}` },
            [et("tokenFreeze")]
        );
    }

    if (token === "quickenState") {
        const c = reactionColor("quicken");
        return el(
            "span",
            "el-rx-tok ol-thin",
            { style: `--el-c:${c};--el-d:${shade(c)};--el-fg:${badgeGlyphColor(c)}` },
            [et("tokenQuicken")]
        );
    }

    // Bloom Dendro Core
    const c = reactionColor("bloom");
    return el(
        "span",
        "el-rx-tok ol-thin",
        { style: `--el-c:${c};--el-d:${shade(c)};--el-fg:${badgeGlyphColor(c)}` },
        [et("tokenCore")]
    );
}

function makeReactionCard(spec: ReactionSpec): HTMLElement {
    const formulaNodes: HTMLElement[] = [];
    spec.formula.forEach((tok, idx) => {
        if (idx > 0) formulaNodes.push(el("span", "el-rx-plus", { "aria-hidden": "true" }, ["+"]));
        formulaNodes.push(makeFormulaToken(tok));
    });

    const head = el("div", "el-rx-head", {}, [
        el(
            "span",
            "el-rx-name ol-thin",
            { style: `--rx-t:${reactionTextColor(spec.id)}` },
            [reactionName(spec.id)]
        ),
        el("div", "el-rx-formula", {}, formulaNodes),
    ]);

    return el("article", "el-rx-card", { "data-reaction": spec.id }, [
        head,
        el("p", "el-rx-desc", {}, [reactionDescription(spec.id)]),
    ]);
}

/**
 * Concise interactive Elements & Reactions reference mounted in Bestiary's "Elements" tab.
 * All element names, colors, reaction names, and descriptions come directly from shared/src/catalog/affinities.ts.
 */
export class ElementGuideView {
    public readonly root: HTMLElement;
    private selected: Element | null = null;
    private drawnKey = "";

    public constructor() {
        this.root = el("div", "pn-scroll pn-elements", { role: "tabpanel", hidden: true });
    }

    public render(force = false): void {
        const key = `${getLocale()}|${this.selected ?? "all"}`;
        if (!force && key === this.drawnKey) return;
        this.drawnKey = key;

        const { scrollTop } = this.root;
        const nodes: HTMLElement[] = [];

        // 1. Elements & Physical section with clickable element filter chips
        nodes.push(el("div", "pn-section ol-thin", {}, [et("guideElementsHead")]));
        nodes.push(el("p", "el-guide-rule", {}, [et("guideRule")]));

        const chipRow = el("div", "el-guide-chips", { role: "group", "aria-label": et("filterAria") });
        for (const elem of ELEMENT_ORDER) {
            const fill = elementFill(elem);
            const border = elementBorder(elem);
            const fg = badgeGlyphColor(fill);
            const active = this.selected === elem;
            const dim = this.selected !== null && !active;
            const ico = el("span", "el-pill-ico", { "aria-hidden": "true" });
            ico.innerHTML = getElementIconSvg(elem);
            const btn = el(
                "button",
                `el-guide-chip ol-thin${active ? " is-active" : ""}${dim ? " is-dim" : ""}`,
                {
                    type: "button",
                    "data-guide-element": elem,
                    "aria-pressed": String(active),
                    style: `--el-c:${fill};--el-d:${border};--el-fg:${fg}`,
                },
                [ico, el("span", "", {}, [elementName(elem)])]
            );
            noFocus(btn);
            btn.addEventListener("click", () => {
                this.selected = this.selected === elem ? null : elem;
                this.render();
            });
            chipRow.append(btn);
        }

        if (this.selected !== null) {
            const resetBtn = el(
                "button",
                "el-guide-chip ol-thin",
                {
                    type: "button",
                    "data-guide-element": "all",
                    style: `--el-c:#575326;--el-d:${shade("#575326")};--el-fg:#ffffff`,
                },
                [et("guideShowAll")]
            );
            noFocus(resetBtn);
            resetBtn.addEventListener("click", () => {
                this.selected = null;
                this.render();
            });
            chipRow.append(resetBtn);
        }
        nodes.push(chipRow);

        // 2. Grouped reactions list (all 16 reactions, or filtered by selected element)
        nodes.push(el("div", "pn-section ol-thin", {}, [et("guideReactionsHead")]));
        for (const groupId of REACTION_GROUPS) {
            const specs = REACTION_SPECS.filter(
                (spec) => spec.group === groupId && (this.selected === null || spec.elements.includes(this.selected))
            );
            if (specs.length === 0) continue;
            nodes.push(
                el("section", "el-guide-group", { "data-reaction-group": groupId }, [
                    el("div", "el-guide-group-title ol-thin", {}, [reactionGroupLabel(groupId)]),
                    el("div", "el-guide-list", {}, specs.map((spec) => makeReactionCard(spec))),
                ])
            );
        }

        this.root.replaceChildren(...nodes);
        this.root.scrollTop = scrollTop;
    }

    public setSelected(elem: Element | null): void {
        if (this.selected === elem) return;
        this.selected = elem;
        this.render();
    }

    public toggleHidden(hidden: boolean): void {
        toggleClass(this.root, "is-visible", !hidden);
        this.root.hidden = hidden;
        if (!hidden) this.render();
    }
}
