import { CORE_BY_ID, type CoreDef } from "../catalog/cores";
import { WEAPON_BY_ID, type WeaponDef, type WeaponRarityDef } from "../catalog/weapons";
import { angularDistanceDeg } from "./geometry";
import type { Account, OwnedDraft } from "../account";
import { levelCap } from "../catalog/economy";
import { unlockedTalents } from "../catalog/talents";
import {
    LOADOUT_NAME_MAX_LENGTH,
    LOADOUT_NAME_MIN_LENGTH,
    MAX_AIM_DEVIATION_DEG,
    MAX_BODY_MODULES,
    MAX_MOUNTED_WEAPONS,
    STAT_COUNT,
    STAT_POINTS_TOTAL,
    type CompactLoadout,
    type Loadout,
} from "./schema";

export type ValidationErrorCode =
    | "NAME_INVALID_LENGTH"
    | "UNKNOWN_CORE"
    | "MISSING_UNIT"
    | "MISSING_BARREL"
    | "INVALID_TALENT"
    | "UNKNOWN_WEAPON"
    | "INVALID_RARITY"
    | "TOO_MANY_MOUNTED_WEAPONS"
    | "TOO_MANY_BODY_MODULES"
    | "BODY_MODULE_HAS_MOUNT"
    | "MISSING_MOUNT_ANGLE"
    | "NON_INTEGER_MOUNT_ANGLE"
    | "MISSING_AIM_ANGLE"
    | "NON_INTEGER_AIM_ANGLE"
    | "AIM_NOT_ALLOWED"
    | "AIM_DEVIATION_EXCEEDED"
    | "WEAPON_OVERLAP"
    | "FP_EXCEEDED"
    | "INVALID_STATS_LENGTH"
    | "INVALID_STAT_VALUE"
    | "STAT_EXCEEDS_CAP"
    | "STATS_SUM_INVALID";

export interface ValidationError {
    readonly code: ValidationErrorCode;
    readonly weaponIndex?: number;
    readonly otherWeaponIndex?: number;
    readonly statIndex?: number;
    readonly params: Readonly<Record<string, string | number>>;
}

export interface ValidationResult {
    readonly valid: boolean;
    readonly errors: readonly ValidationError[];
    readonly totalFp: number;
    readonly fpCap: number;
}

interface MountedRecord {
    readonly index: number;
    readonly mount: number;
    readonly footprint: number;
    readonly kind: string;
}

function isFiniteInteger(n: unknown): n is number {
    return typeof n === "number" && Number.isFinite(n) && Number.isInteger(n);
}

/** Validate a loadout against all 7 mounting rules in docs/plan/03-weapons.md. */
export function validateLoadout(loadout: CompactLoadout | Loadout, ownedCap?: number): ValidationResult {
    const errors: ValidationError[] = [];

    // Rule 7: Loadout name 1-24 characters (non-blank).
    if (typeof loadout.name !== "string") {
        errors.push({
            code: "NAME_INVALID_LENGTH",
            params: { length: 0, min: LOADOUT_NAME_MIN_LENGTH, max: LOADOUT_NAME_MAX_LENGTH },
        });
    } else {
        const trimmed = loadout.name.trim();
        const codePoints = [...loadout.name].length;
        if (
            trimmed.length === 0 ||
            codePoints < LOADOUT_NAME_MIN_LENGTH ||
            codePoints > LOADOUT_NAME_MAX_LENGTH
        ) {
            errors.push({
                code: "NAME_INVALID_LENGTH",
                params: {
                    length: trimmed.length === 0 ? 0 : codePoints,
                    min: LOADOUT_NAME_MIN_LENGTH,
                    max: LOADOUT_NAME_MAX_LENGTH,
                },
            });
        }
    }

    const core: CoreDef | undefined = Object.prototype.hasOwnProperty.call(CORE_BY_ID, loadout.core) ? CORE_BY_ID[loadout.core] : undefined;
    if (!core) {
        errors.push({ code: "UNKNOWN_CORE", params: { core: String(loadout.core) } });
    }

    const fpCap = ownedCap ?? core?.fpCap ?? 0;
    let totalFp = 0;
    let mountedCount = 0;
    let bodyModuleCount = 0;
    const mounted: MountedRecord[] = [];

    const weapons = Array.isArray(loadout.weapons) ? loadout.weapons : [];
    for (let i = 0; i < weapons.length; i++) {
        const w = weapons[i];
        const def: WeaponDef | undefined = Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, w.kind) ? WEAPON_BY_ID[w.kind] : undefined;
        if (!def) {
            errors.push({
                code: "UNKNOWN_WEAPON",
                weaponIndex: i,
                params: { kind: String(w.kind) },
            });
            continue;
        }

        const rarityValid = isFiniteInteger(w.rarity) && w.rarity >= 0 && w.rarity <= 7;
        const rarityDef = rarityValid ? def.rarities[w.rarity] : undefined;
        if (!rarityDef) {
            errors.push({
                code: "INVALID_RARITY",
                weaponIndex: i,
                params: { rarity: String(w.rarity), min: 0, max: 7 },
            });
            continue;
        }

        totalFp += rarityDef.fp;

        if (def.mountType === "body") {
            bodyModuleCount += 1;
            if (w.mount !== undefined) {
                errors.push({
                    code: "BODY_MODULE_HAS_MOUNT",
                    weaponIndex: i,
                    params: { kind: def.id },
                });
            }
            if (w.aim !== undefined) {
                errors.push({
                    code: "AIM_NOT_ALLOWED",
                    weaponIndex: i,
                    params: { kind: def.id },
                });
            }
            continue;
        }

        mountedCount += 1;

        // Rule 3: mount angle must be an integer degree.
        let mountValid = false;
        if (w.mount === undefined) {
            errors.push({
                code: "MISSING_MOUNT_ANGLE",
                weaponIndex: i,
                params: { kind: def.id },
            });
        } else if (!isFiniteInteger(w.mount)) {
            errors.push({
                code: "NON_INTEGER_MOUNT_ANGLE",
                weaponIndex: i,
                params: { value: String(w.mount) },
            });
        } else {
            mountValid = true;
            mounted.push({
                index: i,
                mount: w.mount,
                footprint: rarityDef.footprint,
                kind: def.id,
            });
        }

        // Rules 3 & 4: aim angle rules for turret vs barrel.
        if (def.mountType === "turret") {
            if (w.aim !== undefined) {
                errors.push({
                    code: "AIM_NOT_ALLOWED",
                    weaponIndex: i,
                    params: { kind: def.id },
                });
            }
        } else {
            if (w.aim === undefined) {
                errors.push({
                    code: "MISSING_AIM_ANGLE",
                    weaponIndex: i,
                    params: { kind: def.id },
                });
            } else if (!isFiniteInteger(w.aim)) {
                errors.push({
                    code: "NON_INTEGER_AIM_ANGLE",
                    weaponIndex: i,
                    params: { value: String(w.aim) },
                });
            } else if (mountValid) {
                const deviation = angularDistanceDeg(w.mount!, w.aim);
                if (deviation > MAX_AIM_DEVIATION_DEG) {
                    errors.push({
                        code: "AIM_DEVIATION_EXCEEDED",
                        weaponIndex: i,
                        params: {
                            mount: w.mount!,
                            aim: w.aim,
                            deviation,
                            max: MAX_AIM_DEVIATION_DEG,
                        },
                    });
                }
            }
        }
    }

    // Rule 2: <= 10 mounted weapons, <= 1 body module.
    if (mountedCount > MAX_MOUNTED_WEAPONS) {
        errors.push({
            code: "TOO_MANY_MOUNTED_WEAPONS",
            params: { count: mountedCount, max: MAX_MOUNTED_WEAPONS },
        });
    }
    if (bodyModuleCount > MAX_BODY_MODULES) {
        errors.push({
            code: "TOO_MANY_BODY_MODULES",
            params: { count: bodyModuleCount, max: MAX_BODY_MODULES },
        });
    }

    // Rule 5: pairwise mount angular separation >= (footprintA + footprintB) / 2.
    for (let i = 0; i < mounted.length; i++) {
        for (let j = i + 1; j < mounted.length; j++) {
            const a = mounted[i];
            const b = mounted[j];
            const distance = angularDistanceDeg(a.mount, b.mount);
            const minDistance = (a.footprint + b.footprint) / 2;
            if (distance < minDistance) {
                errors.push({
                    code: "WEAPON_OVERLAP",
                    weaponIndex: a.index,
                    otherWeaponIndex: b.index,
                    params: {
                        kind: a.kind,
                        otherKind: b.kind,
                        mount: a.mount,
                        otherMount: b.mount,
                        distance,
                        minDistance,
                    },
                });
            }
        }
    }

    // Rule 1: total FP <= core FP cap.
    if (core && totalFp > fpCap) {
        errors.push({
            code: "FP_EXCEEDED",
            params: { used: totalFp, cap: fpCap },
        });
    }

    // Rule 6: 33 stat points fully allocated, each <= core stat cap.
    const stats = loadout.stats;
    if (!Array.isArray(stats) || stats.length !== STAT_COUNT) {
        errors.push({
            code: "INVALID_STATS_LENGTH",
            params: { length: Array.isArray(stats) ? stats.length : 0, expected: STAT_COUNT },
        });
    } else {
        let sum = 0;
        let allValidInts = true;
        for (let i = 0; i < STAT_COUNT; i++) {
            const value = stats[i];
            if (!isFiniteInteger(value) || value < 0) {
                allValidInts = false;
                errors.push({
                    code: "INVALID_STAT_VALUE",
                    statIndex: i,
                    params: { statIndex: i, value: String(value) },
                });
                continue;
            }
            sum += value;
            if (core && value > core.statCaps[i]) {
                errors.push({
                    code: "STAT_EXCEEDS_CAP",
                    statIndex: i,
                    params: { statIndex: i, value, cap: core.statCaps[i] },
                });
            }
        }
        if (ownedCap === undefined && allValidInts && sum !== STAT_POINTS_TOTAL) {
            errors.push({
                code: "STATS_SUM_INVALID",
                params: { sum, expected: STAT_POINTS_TOTAL, remaining: STAT_POINTS_TOTAL - sum },
            });
        }
        if (loadout.talents && unlockedTalents(stats, loadout.talents).length !== loadout.talents.length) {
            errors.push({ code: "INVALID_TALENT", params: {} });
        }
    }

    return {
        valid: errors.length === 0,
        errors,
        totalFp,
        fpCap,
    };
}

export function validateOwned(draft: OwnedDraft, inventory: Pick<Account, "cores" | "barrels">): ValidationResult {
    const unit = inventory.cores.find(u => u.id === draft.unit && u.core === draft.core);
    const cap = levelCap(CORE_BY_ID[draft.core]?.fpCap ?? 0, unit?.level ?? 1);
    const result = validateLoadout({ ...draft, stats: [0,0,0,0,0,0,0,0] }, cap);
    const errors = [...result.errors];
    if (!unit) errors.push({ code: "MISSING_UNIT", params: { core: draft.core } });
    draft.weapons.forEach(({ kind, rarity }, weaponIndex) => {
        const have = inventory.barrels.find(b => b.kind === kind && b.rarity === rarity)?.count ?? 0;
        const used = draft.weapons.slice(0, weaponIndex + 1).filter(w => w.kind === kind && w.rarity === rarity).length;
        if (used > have) errors.push({ code: "MISSING_BARREL", weaponIndex, params: { kind, rarity, have, used } });
    });
    return { ...result, errors, valid: !errors.length };
}
