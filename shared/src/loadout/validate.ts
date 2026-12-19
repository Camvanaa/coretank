import { CORE_BY_ID, type CoreDef } from "../catalog/cores";
import { WEAPON_BY_ID, type WeaponDef, type WeaponTierDef } from "../catalog/weapons";
import { angularDistanceDeg } from "./geometry";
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
    | "UNKNOWN_WEAPON"
    | "INVALID_TIER"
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
export function validateLoadout(loadout: CompactLoadout | Loadout): ValidationResult {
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

    const core: CoreDef | undefined = CORE_BY_ID[loadout.core];
    if (!core) {
        errors.push({ code: "UNKNOWN_CORE", params: { core: String(loadout.core) } });
    }

    const fpCap = core ? core.fpCap : 0;
    let totalFp = 0;
    let mountedCount = 0;
    let bodyModuleCount = 0;
    const mounted: MountedRecord[] = [];

    const weapons = Array.isArray(loadout.weapons) ? loadout.weapons : [];
    for (let i = 0; i < weapons.length; i++) {
        const w = weapons[i];
        const def: WeaponDef | undefined = WEAPON_BY_ID[w.kind];
        if (!def) {
            errors.push({
                code: "UNKNOWN_WEAPON",
                weaponIndex: i,
                params: { kind: String(w.kind) },
            });
            continue;
        }

        const tierValid = isFiniteInteger(w.tier) && w.tier >= 1 && w.tier <= 5;
        const tierDef: WeaponTierDef | undefined = tierValid ? def.tiers[w.tier - 1] : undefined;
        if (!tierDef) {
            errors.push({
                code: "INVALID_TIER",
                weaponIndex: i,
                params: { tier: String(w.tier), min: 1, max: 5 },
            });
            continue;
        }

        totalFp += tierDef.fp;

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
                footprint: tierDef.footprint,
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
    if (core && totalFp > core.fpCap) {
        errors.push({
            code: "FP_EXCEEDED",
            params: { used: totalFp, cap: core.fpCap },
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
        if (allValidInts && sum !== STAT_POINTS_TOTAL) {
            errors.push({
                code: "STATS_SUM_INVALID",
                params: { sum, expected: STAT_POINTS_TOTAL, remaining: STAT_POINTS_TOTAL - sum },
            });
        }
    }

    return {
        valid: errors.length === 0,
        errors,
        totalFp,
        fpCap,
    };
}
