import { CORE_BY_ID, type CoreDef } from "../catalog/cores";
import { circuit } from "../catalog/circuits";
import { WEAPON_BY_ID, type WeaponDef, type WeaponId } from "../catalog/weapons";
import { angularDistanceDeg } from "./geometry";
import type { Account, OwnedDraft, OwnedEtchedBarrel } from "../account";
import { functionPlaces } from "../catalog/economy";
import { firePoints, loadoutFP } from "./cost";
import { DEFAULT_TANK_LEVEL, isFunctionPiece } from "../catalog/multipliers";
import { checkTalentSet, talentEffects } from "../catalog/talentTree";
import { programFP } from "../program/cost";
import type { CircuitVariant, ProgramEntry } from "../program/types";
import {
    LOADOUT_NAME_MAX_LENGTH,
    LOADOUT_NAME_MIN_LENGTH,
    MAX_AIM_DEVIATION_DEG,
    MAX_FIRE_DELAY_PCT,
    MAX_MOUNTED_WEAPONS,
    type CompactLoadout,
    type Loadout,
    type LoadoutWeapon,
} from "./schema";

export const ETCHED_MAX_PROGRAM_LENGTH = 64 as const;
export const CIRCUIT_VARIANTS = ["hit", "timer", "expire", "double"] as const;
const CIRCUIT_VARIANT_SET: ReadonlySet<string> = new Set(CIRCUIT_VARIANTS);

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
    | "FP_EXCEEDED"
    | "INVALID_ETCHED"
    | "DUPLICATE_ETCHED";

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

function isFiniteRange(n: unknown, min: number, max: number): n is number {
    return typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function isValidCircuitVariant(value: unknown): value is CircuitVariant {
    return typeof value === "string" && CIRCUIT_VARIANT_SET.has(value);
}

/** Whether `kind` is one of the 69 firepower-bearing barrels that can be inscribed into a projectile circuit. */
export function isInscribableWeapon(kind: string): kind is WeaponId {
    return Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, kind) && kind !== "etched" && !isFunctionPiece(kind as WeaponId);
}

/** Validate a single `ProgramEntry` shape and catalog references; returns a reason string on error or null if valid. */
export function validateProgramEntry(entry: unknown): string | null {
    if (!isPlainRecord(entry)) return "entry";
    const hasCircuit = "circuit" in entry && entry.circuit !== undefined;
    const hasBarrel = "barrel" in entry && entry.barrel !== undefined;
    if (hasCircuit === hasBarrel) return "entry";
    if (hasCircuit) {
        if ("rarity" in entry || "variant" in entry || "instance" in entry || "wear" in entry) return "entry";
        if (typeof entry.circuit !== "string" || !circuit(entry.circuit)) return "circuit";
        return null;
    }
    if (typeof entry.barrel !== "string" || !isInscribableWeapon(entry.barrel)) return "barrel";
    if (!isFiniteInteger(entry.rarity) || entry.rarity < 0 || entry.rarity > 7) return "rarity";
    if (entry.variant !== undefined && !isValidCircuitVariant(entry.variant)) return "variant";
    if (entry.instance !== undefined && (typeof entry.instance !== "string" || entry.instance.length === 0)) return "instance";
    if (entry.wear !== undefined && !isFiniteRange(entry.wear, 0, 1)) return "wear";
    return null;
}

/** Validate programmable barrel stats against Sandbox bounds; returns a reason string on error or null if valid. */
export function validateEtchedStats(stats: unknown): string | null {
    if (!isPlainRecord(stats)) return "stats";
    if (!isFiniteInteger(stats.capacity) || stats.capacity < 1 || stats.capacity > 64) return "capacity";
    if (typeof stats.shuffle !== "boolean") return "shuffle";
    if (!isFiniteInteger(stats.casts) || stats.casts < 1 || stats.casts > 10) return "casts";
    if (!isFiniteRange(stats.delay, -120, 600)) return "delay";
    if (!isFiniteRange(stats.recharge, 0, 2000)) return "recharge";
    if (!isFiniteRange(stats.manaMax, 0, 100000)) return "manaMax";
    if (!isFiniteRange(stats.manaRegen, 0, 1000)) return "manaRegen";
    if (!isFiniteRange(stats.spread, -60, 60)) return "spread";
    if (!isFiniteRange(stats.speed, 0, 20)) return "speed";
    if (stats.always !== undefined) {
        if (typeof stats.always !== "string") return "always";
        const def = circuit(stats.always);
        if (!def || def.class !== "modifier" || def.id === "add-mana") return "always";
    }
    return null;
}

/** Validate a complete `EtchedBarrel` payload (quality, stats, program entries, capacity); returns null if valid. */
export function validateEtchedBarrel(etched: unknown): string | null {
    if (!isPlainRecord(etched)) return "etched";
    if (!isFiniteInteger(etched.quality) || etched.quality < 1 || etched.quality > 6) return "quality";
    const statsErr = validateEtchedStats(etched.stats);
    if (statsErr) return statsErr;
    if (!Array.isArray(etched.program) || etched.program.length > ETCHED_MAX_PROGRAM_LENGTH) return "programLength";
    for (const entry of etched.program) {
        const err = validateProgramEntry(entry);
        if (err) return err;
    }
    const capacity = (etched.stats as { capacity: number }).capacity;
    if (programFP(etched.program as readonly ProgramEntry[]) > capacity) return "capacityExceeded";
    return null;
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
    const seenEtchedInstances = new Set<string>();
    let functionsUsed = 0;
    let mountedCount = 0;
    const mounted: MountedRecord[] = [];
    const fpWeapons: LoadoutWeapon[] = [];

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

        if (def.id === "etched") {
            if (w.instanceId !== undefined) {
                if (typeof w.instanceId !== "string" || w.instanceId.length === 0) {
                    errors.push({ code: "INVALID_ETCHED", weaponIndex: i, params: { reason: "instanceId" } });
                } else if (seenEtchedInstances.has(w.instanceId)) {
                    errors.push({ code: "DUPLICATE_ETCHED", weaponIndex: i, params: { instanceId: w.instanceId } });
                } else {
                    seenEtchedInstances.add(w.instanceId);
                }
            }
            const etchedErr = w.etched === undefined ? "missing" : validateEtchedBarrel(w.etched);
            if (etchedErr) {
                errors.push({ code: "INVALID_ETCHED", weaponIndex: i, params: { reason: etchedErr } });
                fpWeapons.push({ kind: w.kind, rarity: w.rarity });
            } else {
                fpWeapons.push(w);
            }
        } else {
            if (w.etched !== undefined) {
                errors.push({ code: "INVALID_ETCHED", weaponIndex: i, params: { reason: "unexpected" } });
            }
            fpWeapons.push({ kind: w.kind, rarity: w.rarity });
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
            if (def.id === "etched") {
                if (w.delay !== undefined && w.delay !== 0) {
                    errors.push({
                        code: "DELAY_NOT_ALLOWED",
                        weaponIndex: i,
                        params: { kind: def.id },
                    });
                }
            } else if (w.delay !== undefined && (!isFiniteInteger(w.delay) || w.delay < 0 || w.delay > MAX_FIRE_DELAY_PCT)) {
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

    const totalFp = loadoutFP(fpWeapons);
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
    inventory: Pick<Account, "cores" | "barrels" | "weaponInstances" | "etched">,
    isPvp = false,
): ValidationResult {
    const unit = inventory.cores.find(u => u.id === draft.unit && u.core === draft.core);
    const talents = Array.isArray(draft.talents) ? draft.talents : (unit?.talents ?? []);
    const etchedById = new Map<string, OwnedEtchedBarrel>();
    for (const b of inventory.etched ?? []) etchedById.set(b.id, b);

    // Non-Sandbox always hydrates etched barrels from account ownership and ignores client-supplied etched fields.
    const missingEtchedIndices = new Set<number>();
    const checkedWeapons: LoadoutWeapon[] = draft.weapons.map((w, i) => {
        if (w.kind !== "etched") return w;
        const copy: LoadoutWeapon = { ...w };
        delete copy.etched;
        if (typeof w.instanceId === "string" && w.instanceId.length > 0) {
            const owned = etchedById.get(w.instanceId);
            if (owned) {
                copy.etched = { quality: owned.quality, stats: owned.stats, program: owned.program };
            } else {
                missingEtchedIndices.add(i);
            }
        }
        return copy;
    });

    const result = validateLoadout(
        { ...draft, weapons: checkedWeapons, talents },
        unit?.level ?? 1,
        unit?.storyPoints,
        unit?.temper ?? 0,
        isPvp,
    );
    const errors = result.errors.filter(
        (e) => !(e.code === "INVALID_ETCHED" && e.weaponIndex !== undefined && missingEtchedIndices.has(e.weaponIndex)),
    );
    if (!unit) errors.push({ code: "MISSING_UNIT", params: { core: draft.core } });
    const instances = inventory.weaponInstances ?? [];
    const seenInstances = new Set<string>();
    draft.weapons.forEach(({ kind, rarity, instanceId }, weaponIndex) => {
        if (kind === "etched") {
            if (typeof instanceId === "string" && instanceId.length > 0 && !etchedById.has(instanceId)) {
                errors.push({ code: "MISSING_BARREL", weaponIndex, params: { kind, rarity, have: 0, used: 1 } });
            }
            return;
        }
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
