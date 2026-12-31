import { CORE_BY_ID, type CoreDef } from "../catalog/cores";
import { WEAPON_BY_ID, type WeaponDef } from "../catalog/weapons";
import { angularDistanceDeg } from "./geometry";
import type { Account, OwnedDraft } from "../account";
import { functionPlaces } from "../catalog/economy";
import { firePoints, loadoutFP } from "./cost";
import { DEFAULT_TANK_LEVEL, isFunctionPiece } from "../catalog/multipliers";
import { checkTalentSet, talentEffects } from "../catalog/talentTree";
import {
    LOADOUT_NAME_MAX_LENGTH,
    LOADOUT_NAME_MIN_LENGTH,
    MAX_AIM_DEVIATION_DEG,
    MAX_FIRE_DELAY_PCT,
    MAX_MOUNTED_WEAPONS,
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
    | "TOO_MANY_FUNCTION_PIECES"
    | "TOO_MANY_OF_KIND"
    | "BODY_MODULE_HAS_MOUNT"
    | "MISSING_MOUNT_ANGLE"
    | "NON_INTEGER_MOUNT_ANGLE"
    | "MISSING_AIM_ANGLE"
    | "NON_INTEGER_AIM_ANGLE"
    | "AIM_NOT_ALLOWED"
    | "AIM_DEVIATION_EXCEEDED"
    | "DELAY_NOT_ALLOWED"
    | "INVALID_FIRE_DELAY"
    | "WEAPON_OVERLAP"
    | "FP_EXCEEDED";

export interface ValidationError {
    readonly code: ValidationErrorCode;
    readonly weaponIndex?: number;
    readonly otherWeaponIndex?: number;
    readonly params: Readonly<Record<string, string | number>>;
}

export interface ValidationResult extends ReturnType<typeof firePoints> {
    readonly valid: boolean;
    readonly errors: readonly ValidationError[];
    readonly totalFp: number;
    readonly functionsUsed: number;
    readonly functionCap: number;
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

/** Max allowed barrel aim deviation from its mount angle in degrees (±45° base, +15° with Gimbal talent). */
export function maxAimDeviationDeg(talents?: Iterable<string>): number {
    const bonus = talents ? (talentEffects(talents).rules.gimbal?.aimDeg ?? 0) : 0;
    return MAX_AIM_DEVIATION_DEG + bonus;
}

/** Validate a loadout against all 7 mounting rules in docs/plan/03-weapons.md. */
export function validateLoadout(
    loadout: CompactLoadout | Loadout,
    level = DEFAULT_TANK_LEVEL,
    storyPoints = 0,
    temper = 0,
    isPvp = false,
): ValidationResult {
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

    const functionCap = functionPlaces(level, loadout.talents);
    const maxAimDeg = maxAimDeviationDeg(loadout.talents);
    const counts = new Map<string, number>();
    let functionsUsed = 0;
    let mountedCount = 0;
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

        if (isFunctionPiece(def.id)) {
            functionsUsed++;
            const count = (counts.get(def.id) ?? 0) + 1;
            counts.set(def.id, count);
            const max = def.id === "crest" ? 1 : 2;
            if (count === max + 1 && def.id !== "spikes") {
                errors.push({ code: "TOO_MANY_OF_KIND", weaponIndex: i, params: { kind: def.id, max } });
            }
        } else mountedCount++;

        if (def.mountType === "body") {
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
            if (w.delay !== undefined && w.delay !== 0) {
                errors.push({
                    code: "DELAY_NOT_ALLOWED",
                    weaponIndex: i,
                    params: { kind: def.id },
                });
            }
            continue;
        }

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
            if (w.delay !== undefined && w.delay !== 0) {
                errors.push({
                    code: "DELAY_NOT_ALLOWED",
                    weaponIndex: i,
                    params: { kind: def.id },
                });
            }
        } else {
            if (w.delay !== undefined && (!isFiniteInteger(w.delay) || w.delay < 0 || w.delay > MAX_FIRE_DELAY_PCT)) {
                errors.push({
                    code: "INVALID_FIRE_DELAY",
                    weaponIndex: i,
                    params: { value: String(w.delay), min: 0, max: MAX_FIRE_DELAY_PCT },
                });
            }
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
                if (deviation > maxAimDeg) {
                    errors.push({
                        code: "AIM_DEVIATION_EXCEEDED",
                        weaponIndex: i,
                        params: {
                            mount: w.mount!,
                            aim: w.aim,
                            deviation,
                            max: maxAimDeg,
                        },
                    });
                }
            }
        }
    }

    if (functionsUsed > functionCap) {
        errors.push({ code: "TOO_MANY_FUNCTION_PIECES", params: { used: functionsUsed, cap: functionCap } });
    }
    if (mountedCount > MAX_MOUNTED_WEAPONS) {
        errors.push({
            code: "TOO_MANY_MOUNTED_WEAPONS",
            params: { count: mountedCount, max: MAX_MOUNTED_WEAPONS },
        });
    }
    const armorCount = counts.get("spikes") ?? 0;
    if (armorCount > 1) {
        errors.push({
            code: "TOO_MANY_BODY_MODULES",
            params: { count: armorCount, max: 1 },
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

    const totalFp = loadoutFP(weapons);
    const budget = firePoints(core, level, loadout.talents, totalFp, temper, isPvp);
    if (core && totalFp > budget.fpLimit) {
        errors.push({
            code: "FP_EXCEEDED",
            params: { used: totalFp, cap: budget.fpLimit },
        });
    }

    const talents = core ? checkTalentSet(loadout.talents, core.id, level, storyPoints) : null;
    if (talents) errors.push({ code: "INVALID_TALENT", params: { reason: talents } });

    return {
        valid: errors.length === 0,
        errors,
        totalFp,
        ...budget,
        functionsUsed,
        functionCap,
    };
}

export function validateOwned(
    draft: OwnedDraft,
    inventory: Pick<Account, "cores" | "barrels" | "weaponInstances">,
    isPvp = false,
): ValidationResult {
    const unit = inventory.cores.find(u => u.id === draft.unit && u.core === draft.core);
    const talents = Array.isArray(draft.talents) ? draft.talents : (unit?.talents ?? []);
    const result = validateLoadout(
        { ...draft, talents },
        unit?.level ?? 1,
        unit?.storyPoints,
        unit?.temper ?? 0,
        isPvp,
    );
    const errors = [...result.errors];
    if (!unit) errors.push({ code: "MISSING_UNIT", params: { core: draft.core } });
    const instances = inventory.weaponInstances ?? [];
    const seenInstances = new Set<string>();
    draft.weapons.forEach(({ kind, rarity, instanceId }, weaponIndex) => {
        const def = WEAPON_BY_ID[kind];
        if (def?.exclusive === "case") {
            const inst = instanceId ? instances.find((x) => x.id === instanceId && x.kind === kind) : undefined;
            if (!inst || seenInstances.has(inst.id)) {
                errors.push({ code: "MISSING_BARREL", weaponIndex, params: { kind, rarity, have: inst ? 1 : 0, used: inst ? 2 : 1 } });
            } else {
                seenInstances.add(inst.id);
            }
            return;
        }
        const have = inventory.barrels.find(b => b.kind === kind && b.rarity === rarity)?.count ?? 0;
        const used = draft.weapons.slice(0, weaponIndex + 1).filter(w => w.kind === kind && w.rarity === rarity).length;
        if (used > have) errors.push({ code: "MISSING_BARREL", weaponIndex, params: { kind, rarity, have, used } });
    });
    return { ...result, errors, valid: !errors.length };
}
