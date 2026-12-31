import { el, noFocus, shade, toggleClass } from "../ui/arena/dom";
import {
    ELEMENT_ORDER,
    bossResistantReactions,
    effectiveElementResistance,
    resistanceDamageMultiplier,
    mobExclusiveElement,
    reactionsForAffinity,
    safeMobAffinity,
    safeWeaponAffinity,
    summarizeLoadoutElements,
    type Affinity,
    type Element,
    type Reaction,
} from "./catalog";
import {
    BLUNT_COLOR,
    PHYSICAL_COLOR,
    badgeGlyphColor,
    elementBorder,
    elementFill,
    elementTextColor,
    getBluntIconSvg,
    getElementIconSvg,
    reactionColor,
    reactionTextColor,
} from "./icons";
import {
    elementName,
    elementSearchTerms,
    et,
    formatApplicationCadence,
    formatGaugeBadge,
    reactionDescription,
    reactionName,
} from "./text";

export type ElementFilterValue = "all" | Element | "physical";

function makeIconWrap(svg: string, cls: string): HTMLElement {
    const span = el("span", cls, { "aria-hidden": "true" });
    span.innerHTML = svg;
    return span;
}

/**
 * Tiny circular element mark tucked in the corner of elemental barrel cells.
 * Returns null for physical weapons so ordinary cells remain visually clean.
 */
export function createCellElementBadge(kind: string): HTMLElement | null {
    const affinity = safeWeaponAffinity(kind);
    if (!affinity.element) return null;
    const fill = elementFill(affinity.element);
    const border = elementBorder(affinity.element);
    const fg = badgeGlyphColor(fill);
    const badge = el("span", "el-cell-badge", {
        "aria-hidden": "true",
        "data-element": affinity.element,
        style: `--el-c:${fill};--el-d:${border};--el-fg:${fg}`,
    });
    badge.innerHTML = getElementIconSvg(affinity.element);
    return badge;
}

/**
 * Flat pill displaying an element (or Physical), optional gauge tier ("弱 1U" / "1U"), and optional Blunt tag.
 */
export function createAffinityBadgeRow(affinity: Affinity, options: { showGauge?: boolean; showBlunt?: boolean; label?: string } = {}): HTMLElement {
    const { showGauge = true, showBlunt = true, label } = options;
    const nodes: HTMLElement[] = [];

    if (label) {
        nodes.push(el("span", "el-tip-reacts-lbl ol-thin", {}, [label]));
    }

    const elem = affinity.element;
    const name = elementName(elem);
    const gaugeText = showGauge && elem && affinity.units > 0 ? formatGaugeBadge(affinity.units) : "";
    if (elem) {
        const fill = elementFill(elem);
        const border = elementBorder(elem);
        const fg = badgeGlyphColor(fill);
        const pillChildren: HTMLElement[] = [
            makeIconWrap(getElementIconSvg(elem), "el-pill-ico"),
            el("span", "", {}, [name]),
        ];
        if (gaugeText) pillChildren.push(el("span", "el-pill-gauge", {}, [gaugeText]));
        nodes.push(
            el(
                "span",
                "el-pill ol-thin",
                {
                    "data-element": elem,
                    style: `--el-c:${fill};--el-d:${border};--el-fg:${fg}`,
                },
                pillChildren
            )
        );
    } else {
        nodes.push(
            el(
                "span",
                "el-pill is-physical ol-thin",
                { "data-element": "physical" },
                [makeIconWrap(getElementIconSvg(null), "el-pill-ico"), el("span", "", {}, [name])]
            )
        );
    }

    if (showBlunt && affinity.blunt) {
        nodes.push(
            el(
                "span",
                "el-pill is-blunt ol-thin",
                { "data-blunt": "true", "data-kw": "blunt" },
                [makeIconWrap(getBluntIconSvg(), "el-pill-ico"), el("span", "", {}, [et("blunt")])]
            )
        );
    }

    return el("div", "el-badge-row", {}, nodes);
}

export function createReactionChip(reaction: Reaction): HTMLElement {
    const rxColor = reactionColor(reaction);
    const rxText = reactionTextColor(reaction);
    const rxBorder = shade(rxColor);
    return el(
        "span",
        "el-react-chip ct-kw is-interactive ol-thin",
        {
            "data-reaction": reaction,
            "data-kw": `rx_${reaction}`,
            tabindex: "0",
            role: "button",
            style: `--rx-d:${rxBorder};--rx-t:${rxText}`,
        },
        [reactionName(reaction)]
    );
}

/**
 * Concise affinity badge + single-line reaction summary for `barrelTip` (Bag, Shop, Craft, Hangar hover).
 */
export function createWeaponElementTipRows(kind: string): HTMLElement[] {
    const affinity = safeWeaponAffinity(kind);
    // Support/utility-only pieces (group === "aux", no element, not blunt) do not need a Physical damage badge
    if (!affinity.element && !affinity.blunt && affinity.group === "aux") return [];
    const rows: HTMLElement[] = [createAffinityBadgeRow(affinity, { showGauge: true, showBlunt: true })];

    const reacts = reactionsForAffinity(affinity);
    if (reacts.length > 0) {
        const shown = reacts.slice(0, 5);
        const list = shown.map((r) => reactionName(r)).join(" · ");
        const suffix = reacts.length > shown.length ? ` +${reacts.length - shown.length}` : "";
        rows.push(
            el("div", "el-tip-reacts ol-thin", {}, [
                el("span", "el-tip-reacts-lbl", {}, [`${et("reactionsPrefix")}:`]),
                el("span", "", { style: `color:${affinity.element ? elementTextColor(affinity.element) : "#f6d294"}` }, [`${list}${suffix}`]),
            ])
        );
    }
    return rows;
}

/**
 * Reaction chips strip shown inside Hangar's selected weapon card.
 */
export function createWeaponReactionStrip(kind: string): HTMLElement | null {
    const affinity = safeWeaponAffinity(kind);
    const reacts = reactionsForAffinity(affinity);
    if (reacts.length === 0) return null;
    return el("div", "el-sel-reacts", { "data-weapon-reactions": kind }, [
        el("span", "el-sel-reacts-lbl ol-thin", {}, [et("reactionsSection")]),
        ...reacts.map((r) => createReactionChip(r)),
    ]);
}

/**
 * Detailed elemental stats appended into Hangar's "More stats" collapsible section.
 */
export function createWeaponElementStats(kind: string): { label: string; value: string; color: string }[] {
    const affinity = safeWeaponAffinity(kind);
    if (!affinity.element && !affinity.blunt && affinity.group === "aux") return [];
    const rows: { label: string; value: string; color: string }[] = [
        {
            label: et("elementLabel"),
            value: elementName(affinity.element),
            color: affinity.element ? elementTextColor(affinity.element) : "#c9d3e0",
        },
    ];
    if (affinity.element && affinity.units > 0) {
        rows.push({
            label: et("gaugeLabel"),
            value: formatGaugeBadge(affinity.units),
            color: elementTextColor(affinity.element),
        });
        rows.push({
            label: et("cadenceLabel"),
            value: formatApplicationCadence(affinity),
            color: "#c9d3e0",
        });
    }
    if (affinity.blunt) {
        rows.push({
            label: et("bluntStatLabel"),
            value: et("bluntDetail"),
            color: "#ffc67d",
        });
    }
    return rows;
}

/**
 * Compact element icon pips for loadout rows (Field Gear, Death screen, Home deck).
 * Returns null if the loadout has no elemental weapons.
 */
export function createLoadoutElementPips(weapons: readonly { readonly kind: string }[]): HTMLElement | null {
    const { elements } = summarizeLoadoutElements(weapons);
    if (elements.length === 0) return null;
    return el(
        "span",
        "el-loadout-pips",
        { "aria-label": elements.map((e) => elementName(e)).join(" · ") },
        elements.map((elem) => {
            const fill = elementFill(elem);
            const border = elementBorder(elem);
            const fg = badgeGlyphColor(fill);
            const pip = el("span", "el-pip", {
                "data-element": elem,
                title: elementName(elem),
                style: `--el-c:${fill};--el-d:${border};--el-fg:${fg}`,
            });
            pip.innerHTML = getElementIconSvg(elem);
            return pip;
        })
    );
}

/**
 * Updates a 1-line loadout elemental composition & self-reaction summary bar in the Hangar stage.
 */
export function updateLoadoutElementBar(bar: HTMLElement, weapons: readonly { readonly kind: string }[]): void {
    if (weapons.length === 0) {
        bar.hidden = true;
        return;
    }
    const summary = summarizeLoadoutElements(weapons);
    bar.hidden = false;

    if (summary.elements.length === 0 && !summary.hasBlunt) {
        bar.replaceChildren(el("span", "el-loadout-note", {}, [et("loadoutNone")]));
        return;
    }

    const children: HTMLElement[] = [];
    const pips = createLoadoutElementPips(weapons);
    if (pips) children.push(pips);

    if (summary.hasBlunt) {
        const bluntPip = el("span", "el-pip", {
            "data-blunt": "true",
            title: `${et("blunt")} · ${et("bluntDetail")}`,
            style: `--el-c:${BLUNT_COLOR};--el-d:${shade(BLUNT_COLOR)};--el-fg:#ffffff`,
        });
        bluntPip.innerHTML = getBluntIconSvg();
        children.push(bluntPip);
    }

    if (summary.reactions.length > 0) {
        children.push(el("span", "el-loadout-sep", { "aria-hidden": "true" }, ["→"]));
        const MAX_SHOWN = 5;
        const shown = summary.reactions.slice(0, MAX_SHOWN);
        for (const r of shown) children.push(createReactionChip(r));
        if (summary.reactions.length > MAX_SHOWN) {
            const rest = summary.reactions.slice(MAX_SHOWN).map((r) => reactionName(r)).join(" · ");
            children.push(
                el("span", "el-loadout-more", { title: rest }, [`+${summary.reactions.length - MAX_SHOWN}`])
            );
        }
    } else if (summary.elements.length > 0) {
        children.push(el("span", "el-loadout-sep", { "aria-hidden": "true" }, ["·"]));
        children.push(el("span", "el-loadout-note", {}, [et("loadoutSingleHint")]));
    } else if (summary.hasBlunt) {
        children.push(el("span", "el-loadout-sep", { "aria-hidden": "true" }, ["·"]));
        children.push(el("span", "el-loadout-note", {}, [et("bluntDetail")]));
    }

    bar.replaceChildren(...children);
}

/**
 * Compact element filter strip for the Bag panel (All + 7 elements + Physical).
 */
export function createElementFilterBar(
    initial: ElementFilterValue,
    onChange: (next: ElementFilterValue) => void
): { readonly root: HTMLElement; setSelected(next: ElementFilterValue): void } {
    const buttons = new Map<ElementFilterValue, HTMLButtonElement>();
    const root = el("div", "el-filter-bar", { role: "group", "aria-label": et("filterAria") });

    const addBtn = (value: ElementFilterValue, label: string, fill: string, border: string, fg: string, svg?: string) => {
        const children: (Node | string)[] = [];
        if (svg) {
            const ico = el("span", "el-pill-ico", { "aria-hidden": "true" });
            ico.innerHTML = svg;
            children.push(ico);
        } else {
            children.push(label);
        }
        const btn = el(
            "button",
            "el-filter-btn ol-thin",
            {
                type: "button",
                "data-element-filter": value,
                "aria-pressed": String(value === initial),
                "aria-label": label,
                title: label,
                style: `--el-c:${fill};--el-d:${border};--el-fg:${fg}`,
            },
            children
        );
        noFocus(btn);
        btn.addEventListener("click", () => onChange(value));
        buttons.set(value, btn);
        root.append(btn);
    };

    addBtn("all", et("filterAll"), "#4981b1", shade("#4981b1"), "#ffffff");
    for (const elem of ELEMENT_ORDER) {
        const fill = elementFill(elem);
        addBtn(elem, elementName(elem), fill, elementBorder(elem), badgeGlyphColor(fill), getElementIconSvg(elem));
    }
    addBtn("physical", et("physical"), PHYSICAL_COLOR, shade(PHYSICAL_COLOR), "#ffffff", getElementIconSvg(null));

    const setSelected = (next: ElementFilterValue) => {
        for (const [val, btn] of buttons) {
            const on = val === next;
            toggleClass(btn, "is-active", on);
            btn.setAttribute("aria-pressed", String(on));
        }
    };
    setSelected(initial);

    return { root, setSelected };
}

export function matchesElementFilter(kind: string, filter: ElementFilterValue): boolean {
    if (filter === "all") return true;
    const { element } = safeWeaponAffinity(kind);
    return filter === "physical" ? element === null : element === filter;
}

export function matchesElementSearch(kind: string, wantedLower: string): boolean {
    if (!wantedLower) return true;
    const affinity = safeWeaponAffinity(kind);
    return elementSearchTerms(affinity.element, affinity.blunt).some((term) => term.toLowerCase().includes(wantedLower));
}

/**
 * Concise mob elemental affinity badge row for Bestiary tooltips.
 */
export function createMobElementRow(kind: string): HTMLElement {
    return createAffinityBadgeRow(safeMobAffinity(kind), {
        showGauge: true,
        showBlunt: true,
        label: et("mobElementLabel"),
    });
}

/** Show total resistance for each match. The tooltip gives mitigation with zero Pierce. */
export function createMobResistanceRow(kind: string, rarity: number): HTMLElement {
    const base = effectiveElementResistance(rarity, false);
    const exclusive = effectiveElementResistance(rarity, true);
    const pct = (value: number) => Math.round(value * 10000) / 100;
    const basePct = pct(base);
    const exclusiveTitle = (name: string) => et("mobResistTitle", { name, reduction: pct(1 - resistanceDamageMultiplier(exclusive)) });
    const exclusiveEl = mobExclusiveElement(kind);
    const bossReacts = bossResistantReactions(kind);
    const compact = bossReacts.length > 0;
    const nodes: HTMLElement[] = [
        el("span", "el-tip-reacts-lbl ol-thin", {}, [compact ? et("mobResistShort") : et("mobResistLabel")]),
        el("span", "el-resist-pct ol-thin", {
            "data-resist-base": String(basePct),
            title: et("mobResistBaseTitle", { reduction: pct(1 - resistanceDamageMultiplier(base)) }),
        }, [`${basePct}%`]),
    ];

    if (exclusiveEl) {
        const fill = elementFill(exclusiveEl);
        const border = elementBorder(exclusiveEl);
        const fg = badgeGlyphColor(fill);
        nodes.push(
            el(
                "span",
                "el-resist-pill ol-thin",
                {
                    "data-resist-element": exclusiveEl,
                    title: exclusiveTitle(elementName(exclusiveEl)),
                    style: `--el-c:${fill};--el-d:${border};--el-fg:${fg}`,
                },
                [makeIconWrap(getElementIconSvg(exclusiveEl), "el-pill-ico"), el("span", "", {}, [`${pct(exclusive)}%`])]
            )
        );
    }

    if (bossReacts.length > 0) {
        const rxNames = bossReacts.map((r) => reactionName(r)).join("/");
        const primaryColor = reactionColor(bossReacts[0]);
        const rxText = reactionTextColor(bossReacts[0]);
        const rxBorder = shade(primaryColor);
        nodes.push(
            el(
                "span",
                "el-resist-rx ol-thin",
                {
                    "data-resist-reactions": bossReacts.join(","),
                    title: exclusiveTitle(rxNames),
                    style: `--rx-d:${rxBorder};--rx-t:${rxText}`,
                },
                [`${rxNames} ${pct(exclusive)}%`]
            )
        );
    }

    return el("div", "el-resist-row", { "data-mob-resist": kind }, nodes);
}
