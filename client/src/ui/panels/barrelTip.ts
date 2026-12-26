import { RARITIES, SERVER_TPS, WEAPON_BY_ID, computeWeaponStats, formatStatValue as round, weaponRarityFP, type Rarity, type WeaponComputedStats, type WeaponId } from "../../../../shared/src";
import type { Account } from "../../../../shared/src/account";
import { localizeText, t } from "../../i18n";
import { combatMode } from "../../combat";
import { el } from "../arena/dom";
import { rarityTextColor } from "../components/barrelCell";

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

/** The damage of a shot: how many leave the barrel at once or how often one hits, or what it grows to in flight. */
export function damageText({ damagePerShot, volley, passes, damageGrowth }: WeaponComputedStats, format: (n: number) => string): string {
    const damage = format(damagePerShot ?? 0), times = volley * passes;
    if (damageGrowth > 1) return `${damage}–${format((damagePerShot ?? 0) * damageGrowth)}`;
    return times > 1 ? `${damage} ×${times}` : damage;
}

/** Preserve the exact catalogue percentage, including the two fractional digits at Epic and Legendary. */
export function moduleDescription(kind: WeaponId, rarity: Rarity): string | undefined {
    const def = WEAPON_BY_ID[kind];
    const params = def.rarities[rarity];
    const value = params.pickupRange ?? params.healPercent ?? params.drumPercent ?? params.duelPercent ?? params.fangPercent;
    if (value !== undefined) return localizeText(def.description).replace(/\{n\}/g, String(value));
}

/** The Colosseum weapons also show their special rules in the hangar. */
export function pitDescription({ kind, droneCount, reloadTicks }: WeaponComputedStats): string {
    const { description, blades, strip, net, draw, beast } = WEAPON_BY_ID[kind];
    const values: Record<string, number> = blades ? { ...blades, spin: blades.spin * SERVER_TPS, every: blades.every / SERVER_TPS, rest: blades.rest / SERVER_TPS }
        : draw ? { ...draw, ticks: draw.ticks / SERVER_TPS, cost: 100 / draw.pierce }
        : net ? { ...net, slow: net.slow * 100 }
        : beast ? { ...beast, count: droneCount!, reload: reloadTicks! / SERVER_TPS }
        : strip ? { ...strip } : {};
    return localizeText(description).replace(/\{(\w+)\}/g, (token, key: string) =>
        values[key] === undefined ? token : String(Number(values[key].toFixed(3))));
}

/** What a Repair Beam restores: health per second, or a share of the maximum health. */
export function healText({ healPerSec, healShare }: WeaponComputedStats): string | null {
    if (healShare !== null) return t("hangar.statHealShare", { rate: round(healShare * 100) });
    return healPerSec !== null ? t("hangar.statHealUnit", { rate: round(healPerSec) }) : null;
}

/** Name, rarity, firepower and what the barrel does, without any talents. */
export function barrelTip(kind: WeaponId, rarity: Rarity): HTMLElement[] {
    const description = moduleDescription(kind, rarity);
    const heading = [tipName(localizeText(WEAPON_BY_ID[kind].name)), tipRarity(rarity)];
    if (description) return [...heading, el("div", "pn-tip-text", {}, [description])];
    const stats = computeWeaponStats({ kind, rarity }, [], combatMode);
    const lines: [string, string | number, string][] = [[t("hangar.statFp"), weaponRarityFP(kind, rarity), "#ffc67d"]];
    if (stats.mountType === "body") lines.push([t("hangar.statBodyBonus"), `+${round(stats.bodyDamageBonus)}`, "#ff9a9a"]);
    else if (stats.plateHealth !== null) lines.push([t("hangar.statPlate"), round(stats.plateHealth), "#8fe4ff"]);
    else {
        const heal = healText(stats);
        if (heal) lines.push([t("hangar.statHeal"), heal, "#8dff8a"]);
        lines.push([t("hangar.statDamage"), damageText(stats, round), "#ff9a9a"]);
        lines.push([t("hangar.statPenetration"), round(stats.penetration ?? 0), "#ffe869"]);
        if (stats.burnPerSec !== null) lines.push([t("hangar.statBurn"), t("hangar.statHealUnit", { rate: round(stats.burnPerSec) }), "#ffb347"]);
        lines.push(
            stats.droneCount === null
                ? [t("hangar.statFireRate"), t("hangar.statFireRateUnit", { rate: round(stats.totalFireRatePerSec ?? 0) }), "#a6ff8c"]
                : [t("hangar.statDroneCount"), stats.droneCount, "#a6ff8c"]
        );
    }
    return [...heading, el("div", "pn-tip-stats", {}, lines.map((line) => tipStat(...line)))];
}
