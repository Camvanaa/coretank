import type { CoreDef, CoreId } from "../catalog/cores";
import type { Locale } from "../catalog/i18n";
import type { WeaponId, WeaponTier } from "../catalog/weapons";

export const LOADOUT_SCHEMA_VERSION = 1 as const;
export const STAT_COUNT = 8 as const;
export const STAT_POINTS_TOTAL = 33 as const;
export const MAX_MOUNTED_WEAPONS = 10 as const;
export const MAX_BODY_MODULES = 1 as const;
export const MAX_AIM_DEVIATION_DEG = 45 as const;
export const LOADOUT_NAME_MIN_LENGTH = 1 as const;
export const LOADOUT_NAME_MAX_LENGTH = 24 as const;
export const MAX_WIRE_LOADOUT_BYTES = 2048 as const;

export type StatTuple = [number, number, number, number, number, number, number, number];

export interface LoadoutWeapon {
    kind: WeaponId;
    tier: WeaponTier;
    /** Mount angle in integer degrees (0 = forward, clockwise positive). Omitted for body modules. */
    mount?: number;
    /** Aim angle in integer degrees. Omitted for auto turrets and body modules. */
    aim?: number;
}

/** Compact wire / export format sent in Spawn & SetLoadout packets (<= 2 KB). */
export interface CompactLoadout {
    core: CoreId;
    weapons: LoadoutWeapon[];
    stats: StatTuple;
    name: string;
}

/** Full persisted loadout format (docs/plan/06-ui.md). */
export interface Loadout extends CompactLoadout {
    schema: typeof LOADOUT_SCHEMA_VERSION;
    id: string;
    createdAt: number;
    updatedAt: number;
}

export function templateToCompactLoadout(core: CoreDef, locale: Locale = "en"): CompactLoadout {
    return {
        core: core.template.core,
        name: core.template.name[locale],
        weapons: core.template.weapons.map((w) => {
            const item: LoadoutWeapon = { kind: w.kind, tier: w.tier };
            if (w.mount !== undefined) item.mount = w.mount;
            if (w.aim !== undefined) item.aim = w.aim;
            return item;
        }),
        stats: [...core.template.stats] as StatTuple,
    };
}

export function templateToLoadout(
    core: CoreDef,
    id: string,
    now: number = Date.now(),
    locale: Locale = "en"
): Loadout {
    return {
        schema: LOADOUT_SCHEMA_VERSION,
        id,
        ...templateToCompactLoadout(core, locale),
        createdAt: now,
        updatedAt: now,
    };
}
