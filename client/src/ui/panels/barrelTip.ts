import {
    RARITIES,
    WEAPON_BY_ID,
    computeWeaponStats,
    formatWearFloat,
    wearStatMultipliers,
    wearTierOf,
    type Rarity,
    type WeaponId,
    type WeaponInstance,
} from "../../../../shared/src";
import type { Account } from "../../../../shared/src/account";
import { SPIRAL_GUNS } from "../../../../shared/src/catalog/spiral";
import { createWeaponElementTipRows } from "../../elements/ui";
import { localizeText, t } from "../../i18n";
import { combatMode } from "../../combat";
import { el } from "../arena/dom";
import { rarityTextColor } from "../components/barrelCell";
import { renderKeywordNodes } from "../components/keywordText";
import { weaponLines, weaponText } from "../components/weaponSummary";

/** The most of this barrel that a single loadout uses. Loadouts share their barrels, so this many keep all of them whole. */
export function neededBarrels({ loadouts }: Account, kind: WeaponId, rarity: Rarity): number {
    return Math.max(0, ...loadouts.map(({ weapons }) => weapons.filter((w) => w.kind === kind && w.rarity === rarity).length));
}

export function tipName(name: string): HTMLElement {
    return el("div", "pn-tip-name ol", {}, [name]);
}

export function tipRarity(rarity: Rarity): HTMLElement {
    return el("div", "pn-tip-rarity ol-thin", { style: `color:${rarityTextColor(rarity)}` }, [localizeText(RARITIES[rarity].name)]);
}

/** A coloured label and its value. */
export function tipStat(label: string, value: string | number, color: string): HTMLElement {
    return el("div", "pn-tip-stat ol-thin", {}, [el("span", "", { style: `color:${color}` }, [label]), el("span", "", {}, [String(value)])]);
}

/** The numbers in a tip, for one more line. A module has none of its own. */
export function tipStats(nodes: HTMLElement[]): HTMLElement {
    let stats = nodes.find(node => node.classList.contains("pn-tip-stats"));
    if (!stats) nodes.push(stats = el("div", "pn-tip-stats"));
    return stats;
}

/** Name, rarity, what the barrel does and its firepower, without any talents. */
export function barrelTip(kind: WeaponId, rarity: Rarity, inst?: Pick<WeaponInstance, "wear" | "statTrak" | "kills">): HTMLElement[] {
    const def = WEAPON_BY_ID[kind];
    const nodes: HTMLElement[] = [
        tipName(localizeText(def.name)),
        tipRarity(rarity),
        ...createWeaponElementTipRows(kind),
    ];
    if (inst) {
        const tier = wearTierOf(inst.wear);
        const mult = wearStatMultipliers(inst.wear);
        const pct = Math.max(0, Math.min(100, inst.wear * 100));
        const wearBar = el("div", "pn-wear-box", {}, [
            el("div", "pn-wear-head ol-thin", {}, [
                el("span", "", { style: `color:${tier.color}` }, [localizeText(tier.name)]),
                el("span", "pn-wear-float", {}, [formatWearFloat(inst.wear)]),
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
        ]);
        nodes.push(wearBar);
    }
    nodes.push(el("div", "pn-tip-text", {}, renderKeywordNodes(weaponText(def, rarity))));
    const lines = weaponLines(
        def,
        computeWeaponStats({ kind, rarity, ...(inst ? { wear: inst.wear } : {}) }, [], combatMode),
    ).filter(({ key }) => key !== "detail");
    const stats = lines.map(({ label, value, color }) => tipStat(label, value, color));
    if (inst?.statTrak) {
        stats.push(tipStat(t("case.statTrakLabel"), t("case.statTrakKills", { count: inst.kills }), "#ff9f38"));
    }
    if (def.exclusive === "spiral") {
        const spiralStage = SPIRAL_GUNS.find((gun) => gun.kind === kind);
        stats.push(tipStat(
            t("book.source"),
            spiralStage ? t("book.spiralDropWave", { wave: spiralStage.wave }) : t("book.spiralDrop"),
            "#ffc67d"
        ));
    } else if (def.exclusive === "anthill") {
        stats.push(tipStat(t("book.source"), t("book.anthillDrop"), "#ffc67d"));
    } else if (def.exclusive === "pyramid") {
        stats.push(tipStat(t("book.source"), t("book.pyramidDrop"), "#ffc67d"));
    } else if (def.exclusive === "case") {
        stats.push(tipStat(t("book.source"), t("book.caseDrop"), "#ffd84d"));
    }
    if (stats.length) nodes.push(el("div", "pn-tip-stats", {}, stats));
    return nodes;
}
