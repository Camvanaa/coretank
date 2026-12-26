import {
    WEAPON_BY_ID,
    computeWeaponStats,
    type Rarity,
    type WeaponComputedStats,
    type WeaponDef,
    type WeaponId,
} from "../../../../shared/src";
import { expedition } from "../../../../shared/src/catalog/multipliers";
import { formatCombat as fmtNum, t } from "../../i18n";
import { healText } from "../panels/barrelTip";

/**
 * Evaluates `computeWeaponStats` for an arbitrary `WeaponDef` (for example the released catalogue definition)
 * without mutating `shared/`. Restores the live catalogue entry synchronously before returning.
 */
export function weaponStatsForDef(
    kind: WeaponId,
    rarity: Rarity,
    def: WeaponDef,
    mode = expedition
): WeaponComputedStats {
    const live = WEAPON_BY_ID[kind];
    if (def === live) return computeWeaponStats({ kind, rarity }, [], mode);
    const saved = { ...live };
    try {
        Object.assign(live, def);
        return computeWeaponStats({ kind, rarity }, [], mode);
    } finally {
        Object.assign(live, saved);
    }
}

/** Three primary headline numbers for a weapon (shared by Hangar selected-weapon card). */
export function computeBigStats(
    def: WeaponDef,
    stats: WeaponComputedStats
): [string, string][] {
    if (stats.mountType === "body") {
        if (stats.bodyDamageBonus > 0) {
            return [
                [t("hangar.statBodyShort"), `+${fmtNum(stats.bodyDamageBonus, 1)}`],
                [t("hangar.statFootprint"), t("hangar.statMountNone")],
                [t("hangar.statFp"), String(stats.fp)],
            ];
        }
        return [];
    }
    if (def.plate) {
        return [
            [t("hangar.statPlateShort"), fmtNum(stats.plateHealth ?? 0, 0)],
            [t("hangar.statPlateArc"), `${2 * def.plate.halfArcDeg}°`],
            [t("hangar.statPlateRestShort"), t("hangar.statPlateRestUnit", { seconds: def.plate.restSec })],
        ];
    }
    const heal = healText(stats);
    if (heal) {
        return [
            [t("hangar.statHeal"), heal],
            [t("hangar.statRangeShort"), stats.range !== null ? String(Math.round(stats.range)) : "—"],
            [t("hangar.statFootprint"), `${stats.footprint}°`],
        ];
    }
    if (def.kind === "thruster") {
        return [
            [t("hangar.statThrust"), fmtNum(stats.recoil, 1)],
            [t("hangar.statFireRate"), `${fmtNum(stats.totalFireRatePerSec ?? 0, 1)}/s`],
            [t("hangar.statFootprint"), `${stats.footprint}°`],
        ];
    }

    const baseDps = stats.damagePerSec;
    const dpsText =
        def.growth
            ? `${fmtNum(baseDps, 0)}–${fmtNum(baseDps * stats.damageGrowth, 0)}`
            : fmtNum(baseDps, baseDps >= 100 ? 0 : 1);
    const penText = fmtNum(stats.penetration ?? 0, (stats.penetration ?? 0) >= 100 ? 0 : 1);
    const rangeLabel = def.mountType === "turret" && def.autoTargetRange ? t("hangar.statAutoRange") : t("hangar.statRangeShort");
    const rangeVal =
        stats.range === null ? t("hangar.statRangeCursorShort") : String(Math.round(stats.range));

    return [
        [t("hangar.statDps"), dpsText],
        [t("hangar.statPenShort"), penText],
        [rangeLabel, rangeVal],
    ];
}
