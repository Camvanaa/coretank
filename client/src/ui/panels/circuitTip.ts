import {
    RARITIES,
    WEAPON_BY_ID,
    barrelCircuitStats,
    circuit,
    formatWearFloat,
    programFP,
    wearStatMultipliers,
    wearTierOf,
    type CircuitDef,
    type CircuitGroup,
    type CircuitVariant,
    type EtchedBarrel,
    type ProgramEntry,
    type ProgramLook,
    type WeaponId,
} from "../../../../shared/src";
import { createWeaponElementTipRows } from "../../elements/ui";
import { localizeText, t } from "../../i18n";
import { circuitIconSvg } from "../../program/circuitIcons";
import {
    CATALOG_CATEGORY_COLORS,
    GROUP_LABEL_KEY,
    circuitCategory,
    circuitEntryName,
    etchQualityLabel,
    formatManaRegenPerSec,
    formatProgramSec,
    shapeLabel,
    variantDescription,
    variantLabel,
    type CatalogCircuitTab,
} from "../../program/helpers";
import { ColorId } from "../../protocol/constants";
import { drawMobBody } from "../../render/mobBodies";
import { PROGRAM_BORDER, programShot } from "../../render/programShots";
import { el, noFocus, shade } from "../arena/dom";
import { drawWeaponIcon, rarityTextColor } from "../components/barrelCell";
import { attachCellLabel } from "../components/cellLabel";
import { circuitCellName } from "../components/cellNames";
import { drawWhenSeen } from "../components/pictures";
import { getUiRenderContext } from "../components/renderContext";
import { icon } from "../home/parts";
import { tipName, tipRarity, tipStat } from "./barrelTip";

const CATALOG_CATEGORY_TEXT: Readonly<Record<CatalogCircuitTab, string>> = {
    special: "#7ec8ff",
    flow: "#ffbe5c",
    modifier: "#cfa3ff",
};

const svg = (body: string) =>
    `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`;

/** Flat geometric SVG glyphs for every circuit group, matching CoreTank's solid silhouette style. */
const GROUP_SVGS: Readonly<Record<CircuitGroup, string>> = {
    travel: svg('<path fill="#fff" d="M12 2.5 19.5 10h-4.5v5.5h4.5L12 21.5 4.5 15.5H9V10H4.5Z"/>'),
    heal: svg('<path fill="#fff" d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5Z"/>'),
    summon: svg('<circle cx="12" cy="7.5" r="3.5" fill="#fff"/><circle cx="6.5" cy="16.5" r="3" fill="#fff"/><circle cx="17.5" cy="16.5" r="3" fill="#fff"/>'),
    polymorph: svg('<polygon points="12,3 20,11 12,19 4,11" fill="#fff"/><rect x="9" y="15" width="6" height="6" rx="1" fill="#fff"/>'),
    field: svg('<circle cx="12" cy="12" r="8" fill="none" stroke="#fff" stroke-width="2.6"/><circle cx="12" cy="12" r="3.2" fill="#fff"/>'),
    weather: svg('<path fill="#fff" d="M7.5 15.5a4 4 0 0 1-.4-7.9A5.2 5.2 0 0 1 17 9a3.5 3.5 0 0 1 .5 6.5Z"/><path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" d="M8.5 18.5 7.5 21M12.5 18.5 11.5 21M16.5 18.5 15.5 21"/>'),
    large: svg('<polygon points="12,2 15,9 22,12 15,15 12,22 9,15 2,12 9,9" fill="#fff"/>'),
    multicast: svg('<circle cx="6.5" cy="12" r="2.6" fill="#fff"/><circle cx="17.5" cy="6.5" r="2.6" fill="#fff"/><circle cx="17.5" cy="17.5" r="2.6" fill="#fff"/><path fill="none" stroke="#fff" stroke-width="2.2" d="M8.8 10.8 15.2 7.5M8.8 13.2 15.2 16.5"/>'),
    copy: svg('<rect x="8" y="8" width="11" height="11" rx="2" fill="#fff"/><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/>'),
    divide: svg('<rect x="4" y="10.5" width="16" height="3" rx="1.4" fill="#fff"/><circle cx="12" cy="5.5" r="2.4" fill="#fff"/><circle cx="12" cy="18.5" r="2.4" fill="#fff"/>'),
    trigger: svg('<path fill="#fff" d="M13.5 2.5 5 13h6l-1.5 8.5L19 11h-6Z"/>'),
    condition: svg('<polygon points="12,3 21,12 12,21 3,12" fill="none" stroke="#fff" stroke-width="2.5"/><circle cx="12" cy="12" r="2.5" fill="#fff"/>'),
    volley: svg('<rect x="4" y="5" width="7" height="7" rx="1.5" fill="#fff"/><rect x="13" y="5" width="7" height="7" rx="1.5" fill="#fff"/><rect x="8.5" y="13" width="7" height="7" rx="1.5" fill="#fff"/>'),
    tempo: svg('<circle cx="12" cy="12.5" r="7.5" fill="none" stroke="#fff" stroke-width="2.5"/><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" d="M12 8.5v4.5l3 2M9.5 3h5"/>'),
    random: svg('<rect x="4" y="4" width="16" height="16" rx="3" fill="none" stroke="#fff" stroke-width="2.3"/><circle cx="8.5" cy="8.5" r="1.6" fill="#fff"/><circle cx="15.5" cy="8.5" r="1.6" fill="#fff"/><circle cx="12" cy="12" r="1.6" fill="#fff"/><circle cx="8.5" cy="15.5" r="1.6" fill="#fff"/><circle cx="15.5" cy="15.5" r="1.6" fill="#fff"/>'),
    placement: svg('<circle cx="12" cy="12" r="4.5" fill="none" stroke="#fff" stroke-width="2.4"/><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" d="M12 3v3M12 18v3M3 12h3M18 12h3"/>'),
    damage: svg('<polygon points="12,2.5 14.7,9.3 22,9.8 16.3,14.5 18.2,21.5 12,17.6 5.8,21.5 7.7,14.5 2,9.8 9.3,9.3" fill="#fff"/>'),
    flight: svg('<path fill="#fff" d="M4 12 19.5 5l-3.8 7 3.8 7Z"/>'),
    homing: svg('<circle cx="12" cy="12" r="7.5" fill="none" stroke="#fff" stroke-width="2.2"/><circle cx="12" cy="12" r="3" fill="#fff"/><path fill="none" stroke="#fff" stroke-width="2.2" d="M12 2v4M12 18v4M2 12h4M18 12h4"/>'),
    path: svg('<path fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" d="M4 17c3-9 6-9 8 0s5 9 8-10"/>'),
    bounce: svg('<path fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M4 8l6 10 9-12"/><path fill="#fff" d="M15 5h6v6Z"/>'),
    copies: svg('<circle cx="8" cy="12" r="3.4" fill="#fff"/><circle cx="16" cy="8" r="2.8" fill="#fff"/><circle cx="16" cy="16" r="2.8" fill="#fff"/>'),
    secondary: svg('<circle cx="12" cy="12" r="3.6" fill="#fff"/><circle cx="12" cy="4.2" r="2" fill="#fff"/><circle cx="19.5" cy="12" r="2" fill="#fff"/><circle cx="12" cy="19.8" r="2" fill="#fff"/><circle cx="4.5" cy="12" r="2" fill="#fff"/>'),
    convert: svg('<path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M5 9h12l-3-3M19 15H7l3 3"/>'),
    status: svg('<path fill="#fff" d="M12 3c4.2 5.2 6.5 8.5 6.5 11.5a6.5 6.5 0 1 1-13 0C5.5 11.5 7.8 8.2 12 3Z"/>'),
    trail: svg('<circle cx="17.5" cy="6.5" r="3.4" fill="#fff"/><circle cx="11.5" cy="12.5" r="2.4" fill="#fff"/><circle cx="6.5" cy="17.5" r="1.6" fill="#fff"/>'),
    misc: svg('<polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" fill="none" stroke="#fff" stroke-width="2.4"/><circle cx="12" cy="12" r="2.6" fill="#fff"/>'),
};

export function circuitGroupIcon(group: CircuitGroup): string {
    return GROUP_SVGS[group] ?? GROUP_SVGS.misc;
}

const SHOT_ICONS = new Map<string, ProgramLook>([
    ["teleport-bolt", "teleport"], ["short-teleport-bolt", "teleport"],
    ["recall-bolt", "recall"], ["swap-bolt", "swap"], ["hook-bolt", "hook"],
    ["healing-bolt", "heal"], ["deadly-heal", "deadlyheal"],
    ["friendly-fly", "fly"], ["fly-swarm", "smallfly"],
    ["firebug-swarm", "firebug"], ["wasp-swarm", "wasp"],
    ["rock-spirit", "rockspirit"], ["mob-egg", "egg"], ["hollow-egg", "hollowegg"],
    ["decoy-deer", "deer"], ["blast-ducks", "duck"], ["summon-fish", "fish"],
    ["giant-worm", "worm"], ["white-hole", "whitehole"],
]);

export function circuitIcon(def: CircuitDef, className: string): HTMLElement {
    const look = SHOT_ICONS.get(def.id);
    if (!look) return icon(circuitIconSvg(def.id) ?? circuitGroupIcon(def.group), className);
    const shortStop = def.id === "short-teleport-bolt";
    const canvas = el("canvas", className, { "aria-hidden": "true" });
    drawWhenSeen(canvas, size => {
        const { palette } = getUiRenderContext();
        const body = programShot(look)(palette.get(ColorId.Tank).hex);
        const px = Math.round(size * (window.devicePixelRatio || 1));
        canvas.width = canvas.height = px;
        const ctx = canvas.getContext("2d")!;
        const scale = px / (2 * body.reach + PROGRAM_BORDER) * (shortStop ? 0.84 : 1);
        ctx.setTransform(scale, 0, 0, scale, px / 2 - (shortStop ? px * 0.08 : 0), px / 2);
        ctx.rotate(-Math.PI / 6);
        ctx.lineCap = ctx.lineJoin = "round";
        drawMobBody(ctx, body, PROGRAM_BORDER, {
            fill: c => palette.ofHex(c).fill,
            outline: (c, line) => line === "shade" ? palette.ofHex(c).stroke : palette.ofHex(line).fill,
        });
        if (shortStop) {
            ctx.beginPath();
            ctx.moveTo(body.reach + 0.35, -0.95);
            ctx.lineTo(body.reach + 0.35, 0.95);
            ctx.strokeStyle = "#1b1f24";
            ctx.lineWidth = 0.56;
            ctx.stroke();
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 0.28;
            ctx.stroke();
        }
    });
    return canvas;
}

export function variantBadgeColor(variant: CircuitVariant): string {
    switch (variant) {
        case "hit": return "#f0a030";
        case "timer": return "#38c4e0";
        case "expire": return "#c26be8";
        case "double": return "#ff5478";
    }
}

/** Tooltip body for a catalog circuit (special projectile, flow, or modifier), ordered per 43-ui-style §3.6. */
export function catalogCircuitTip(def: CircuitDef, reloadMultiplier = 1): HTMLElement[] {
    const cat = circuitCategory(def);
    const catColor = CATALOG_CATEGORY_TEXT[cat] ?? CATALOG_CATEGORY_COLORS[cat];
    const nodes: HTMLElement[] = [];
    if (def.uses !== undefined) {
        nodes.push(el("div", "pn-tip-kills ol-thin", { style: "color:#ffe869" }, [`${t("prog.tipUses")} ${def.uses}`]));
    }
    nodes.push(
        tipName(localizeText(def.name)),
        el("div", "pn-tip-rarity ol-thin", { style: `color:${catColor}` }, [t(GROUP_LABEL_KEY[def.group])]),
        el("div", "pn-tip-text", {}, [localizeText(def.text)]),
    );
    const stats: HTMLElement[] = [
        tipStat(t("prog.tipFp"), String(def.fp), "#ffc67d"),
        tipStat(
            t("prog.tipMana"),
            def.mana < 0 ? `+${-def.mana}` : String(def.mana),
            def.mana < 0 ? "#8dff8a" : "#8fe4ff",
        ),
    ];
    if (def.delay !== undefined && def.delay !== 0) {
        stats.push(tipStat(t("prog.tipDelay"), formatProgramSec(def.delay, reloadMultiplier, true), def.delay < 0 ? "#8dff8a" : "#c9d3e0"));
    }
    if (def.setDelay !== undefined) {
        stats.push(tipStat(t("prog.tipSetDelay"), formatProgramSec(def.setDelay, reloadMultiplier), "#a6ff8c"));
    }
    if (def.recharge !== undefined && def.recharge !== 0) {
        stats.push(tipStat(t("prog.tipRecharge"), formatProgramSec(def.recharge, reloadMultiplier, true), def.recharge < 0 ? "#8dff8a" : "#c9d3e0"));
    }
    if (def.setRecharge !== undefined) {
        stats.push(tipStat(t("prog.tipSetRecharge"), formatProgramSec(def.setRecharge, reloadMultiplier), "#a6ff8c"));
    }
    if (def.shape) {
        stats.push(tipStat(t("prog.tipShape"), shapeLabel(def.shape), "#c9d3e0"));
    }
    if (def.recursive) {
        stats.push(tipStat(t("prog.tipRecursive"), "", "#ffb347"));
    }
    nodes.push(el("div", "pn-tip-stats", {}, stats));
    return nodes;
}

/** Tooltip body for an inscribed barrel projectile circuit, ordered per 43-ui-style §3.6. */
export function barrelCircuitTip(
    entry: Extract<ProgramEntry, { barrel: WeaponId }>,
    reloadMultiplier = 1,
    extra?: { count?: number; statTrak?: boolean; kills?: number },
): HTMLElement[] {
    const def = WEAPON_BY_ID[entry.barrel];
    const stats = barrelCircuitStats(entry.barrel, entry.rarity, entry.variant);
    const nodes: HTMLElement[] = [];
    if (extra?.statTrak) {
        nodes.push(
            el("div", "pn-tip-kills ol-thin", { style: "color:#ff9f38" }, [
                t("case.statTrakKills", { count: extra.kills ?? 0 }),
            ]),
        );
    }
    nodes.push(
        tipName(def ? localizeText(def.name) : entry.barrel),
        tipRarity(entry.rarity),
        ...createWeaponElementTipRows(entry.barrel),
    );

    if (entry.wear !== undefined) {
        const tier = wearTierOf(entry.wear);
        const mult = wearStatMultipliers(entry.wear);
        const pct = Math.max(0, Math.min(100, entry.wear * 100));
        nodes.push(
            el("div", "pn-wear-box", {}, [
                el("div", "pn-wear-head ol-thin", {}, [
                    el("span", "", { style: `color:${tier.color}` }, [localizeText(tier.name)]),
                    el("span", "pn-wear-float", {}, [formatWearFloat(entry.wear)]),
                ]),
                el("div", "pn-wear-track", {}, [
                    el("span", "pn-wear-seg is-fn"),
                    el("span", "pn-wear-seg is-mw"),
                    el("span", "pn-wear-seg is-ft"),
                    el("span", "pn-wear-seg is-ww"),
                    el("span", "pn-wear-seg is-bs"),
                    el("span", "pn-wear-pin", { style: `left:${pct.toFixed(2)}%` }),
                ]),
                el("div", "pn-wear-bonus ol-thin", {}, [
                    t("case.wearBonusLine", {
                        dmg: Math.round((mult.damageMul - 1) * 100),
                        rld: Math.round((mult.reloadRateMul - 1) * 100),
                    }),
                ]),
            ]),
        );
    }

    if (entry.variant) {
        nodes.push(
            el("div", "pn-tip-text", {}, [
                `${variantLabel(entry.variant)} · ${variantDescription(entry.variant)}`,
            ]),
        );
    }

    const rows: HTMLElement[] = [
        tipStat(t("prog.tipFp"), String(stats.fp), "#ffc67d"),
        tipStat(t("prog.tipMana"), String(stats.mana), "#8fe4ff"),
        tipStat(t("prog.tipDelay"), formatProgramSec(stats.delay, reloadMultiplier, true), "#c9d3e0"),
        tipStat(t("prog.tipShape"), shapeLabel(stats.shape), "#c9d3e0"),
    ];
    if (extra?.count !== undefined) {
        rows.push(tipStat(t("prog.stockLeft", { count: extra.count }), "", "#8fe4ff"));
    }
    nodes.push(el("div", "pn-tip-stats", {}, rows));
    return nodes;
}

/** Tooltip body for any ProgramEntry (catalog or barrel circuit). */
export function programEntryTip(entry: ProgramEntry, reloadMultiplier = 1): HTMLElement[] | null {
    if ("circuit" in entry) {
        const def = circuit(entry.circuit);
        return def ? catalogCircuitTip(def, reloadMultiplier) : null;
    }
    return barrelCircuitTip(entry, reloadMultiplier);
}

/** Compact icon + name chip for an entry inside a programmable barrel tooltip. */
function tipProgramEntryNode(entry: ProgramEntry): HTMLElement {
    const label = circuitEntryName(entry);
    if ("circuit" in entry) {
        const def = circuit(entry.circuit);
        return el("span", "pr-tip-pitem", {}, [
            ...(def ? [circuitIcon(def, "pr-tip-ico")] : []),
            el("span", "pr-tip-pname", {}, [label]),
        ]);
    }
    const bg = RARITIES[entry.rarity]?.color ?? "#7eef6d";
    const cvs = el("canvas", "pr-tip-bico", { "aria-hidden": "true" });
    drawWhenSeen(cvs, (size) => drawWeaponIcon(cvs, entry.barrel, entry.rarity, size, undefined, false, entry.wear));
    const chip = el("span", "pr-mini-chip is-tip", { style: `--pc:${bg};--pd:${shade(bg)}` }, [cvs]);
    return el("span", "pr-tip-pitem", {}, [
        chip,
        el("span", "pr-tip-pname ol-thin", { style: `color:${rarityTextColor(entry.rarity)}` }, [label]),
    ]);
}

/** Tooltip body for a programmable barrel (used in hangar library, bag, etch panel), ordered per 43-ui-style §3.6. */
export function etchedBarrelTip(
    barrel: EtchedBarrel,
    reloadMultiplier = 1,
    extra?: { mounted?: boolean },
): HTMLElement[] {
    const used = programFP(barrel.program);
    const s = barrel.stats;
    const alwaysDef = s.always ? circuit(s.always) : undefined;
    const nodes: HTMLElement[] = [];
    if (extra?.mounted) {
        nodes.push(el("div", "pn-tip-kills ol-thin", { style: "color:#8fe4ff" }, [t("hangar.etchedMounted")]));
    }
    nodes.push(
        tipName(etchQualityLabel(barrel.quality)),
    );
    if (barrel.program.length) {
        const MAX_TIP_PROG = 6;
        const progNodes = barrel.program.slice(0, MAX_TIP_PROG).map(tipProgramEntryNode);
        if (barrel.program.length > MAX_TIP_PROG) {
            progNodes.push(el("span", "pr-tip-pmore ol-thin", {}, [`+${barrel.program.length - MAX_TIP_PROG}`]));
        }
        nodes.push(el("div", "pr-tip-prog", {}, progNodes));
    } else {
        nodes.push(el("div", "pn-tip-text", {}, [t("etch.emptyProgram")]));
    }
    nodes.push(
        el("div", "pn-tip-stats pr-tip-stats-2col", {}, [
            tipStat(t("etch.statCap"), t("etch.capUsed", { used, cap: s.capacity }), "#ffc67d"),
            tipStat(t("etch.gDelay"), formatProgramSec(s.delay, reloadMultiplier), "#c9d3e0"),
            tipStat(t("etch.gRecharge"), formatProgramSec(s.recharge, reloadMultiplier), "#c9d3e0"),
            tipStat(t("etch.gManaMax"), String(s.manaMax), "#8fe4ff"),
            tipStat(t("etch.gManaRegen"), formatManaRegenPerSec(s.manaRegen, reloadMultiplier), "#8fe4ff"),
            ...(s.casts > 1 ? [tipStat(t("etch.statCasts"), String(s.casts), "#a6ff8c")] : []),
            ...(s.shuffle ? [tipStat(t("etch.statShuffle"), t("etch.shuffleYes"), "#ffb347")] : []),
            ...(alwaysDef ? [tipStat(t("etch.statAlways"), localizeText(alwaysDef.name), "#d9a3f2")] : []),
        ]),
    );
    return nodes;
}

/** Small styled rarity pill for dark surfaces. */
export function rarityChip(rarity: number): HTMLElement {
    const r = RARITIES[rarity];
    return el("span", "pe-rchip ol-thin", { style: `color:${rarityTextColor(rarity as 0)}` }, [
        r ? localizeText(r.name) : String(rarity),
    ]);
}

export interface SpellCellDecorOptions {
    readonly fp?: number;
    readonly variant?: CircuitVariant;
    readonly extraClass?: string;
}

/** Attach program-editor corner badges (top-left FP, right-edge trigger variant dot) to any `.ct-cell`. */
export function decorateSpellCell(cell: HTMLElement, options: SpellCellDecorOptions): HTMLElement {
    if (options.extraClass) {
        for (const cls of options.extraClass.split(/\s+/)) {
            if (cls) cell.classList.add(cls);
        }
    }
    if (options.fp !== undefined) {
        cell.append(el("span", "pr-cell-fp ol-thin", { "aria-hidden": "true" }, [String(options.fp)]));
    }
    if (options.variant) {
        const vc = variantBadgeColor(options.variant);
        cell.append(
            el("span", "pr-vdot", {
                "aria-hidden": "true",
                title: variantLabel(options.variant),
                style: `--vc:${vc};--vd:${shade(vc)}`,
            }),
        );
    }
    return cell;
}

export interface CircuitCellOptions {
    readonly named?: boolean;
    readonly pressable?: boolean;
    readonly extraClass?: string;
    readonly fp?: number;
}

/** Square `.ct-cell` for a non-barrel catalog spell (special / flow / modifier), matching barrelCell geometry. */
export function createCircuitCell(def: CircuitDef, options: CircuitCellOptions = {}): HTMLElement {
    const { named = true, pressable = true, extraClass = "", fp } = options;
    const cat = circuitCategory(def);
    const bg = CATALOG_CATEGORY_COLORS[cat];
    const fullName = localizeText(def.name);
    const ico = circuitIcon(def, "pr-cell-ico");
    const lbl = named ? el("span", "ct-cell-lbl ol-thin") : null;
    const children: Node[] = [ico];
    if (fp !== undefined) {
        children.push(el("span", "pr-cell-fp ol-thin", { "aria-hidden": "true" }, [String(fp)]));
    }
    if (lbl) {
        children.push(lbl);
    }
    const node = el(
        pressable ? "button" : "div",
        `ct-cell pr-cell is-${cat} ${extraClass}`.trim(),
        {
            ...(pressable ? { type: "button" } : { role: "img" }),
            "aria-label": fullName,
        },
        children,
    );
    node.style.setProperty("--rc", bg);
    node.style.setProperty("--rd", shade(bg));
    if (lbl) attachCellLabel(node, lbl, { getText: () => circuitCellName(def) });
    if (pressable) noFocus(node);
    return node;
}

/** Square `.ct-cell` placeholder for an unrecognized/missing spell slot in a pasted program. */
export function createMissingSpellCell(label: string, fp: number, extraClass = ""): HTMLElement {
    const lbl = el("span", "ct-cell-lbl ol-thin");
    const node = el(
        "button",
        `ct-cell pr-cell is-missing ${extraClass}`.trim(),
        { type: "button", "aria-label": label },
        [
            el("span", "pr-cell-fp ol-thin", { "aria-hidden": "true" }, [String(fp)]),
            el("span", "pr-cell-ico pr-miss-q ol-thin", { "aria-hidden": "true" }, ["?"]),
            lbl,
        ],
    );
    attachCellLabel(node, lbl, { getText: () => label });
    noFocus(node);
    return node;
}
