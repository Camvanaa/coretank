import type { CoreDef, CoreId } from "../catalog/cores";
import type { Locale } from "../catalog/i18n";
import { templateTalents } from "../catalog/talentTree";
import type { WeaponId, Rarity } from "../catalog/weapons";
import type { EtchedBarrel } from "../program/types";

export const LOADOUT_SCHEMA_VERSION = 3 as const;
export const MAX_MOUNTED_WEAPONS = 10 as const;
export const MAX_AIM_DEVIATION_DEG = 45 as const;
export const MAX_FIRE_DELAY_PCT = 100 as const;
export const LOADOUT_NAME_MIN_LENGTH = 1 as const;
export const LOADOUT_NAME_MAX_LENGTH = 24 as const;
export const MAX_WIRE_LOADOUT_BYTES = 4096 as const;

/** Regeneration, max health, ramming, bullet speed, penetration, bullet damage, reload, movement. */
export type StatTuple = [number, number, number, number, number, number, number, number];

export interface LoadoutWeapon {
    kind: WeaponId;
    rarity: Rarity;
    /** Mount angle in integer degrees (0 = forward, clockwise positive). Omitted for body modules. */
    mount?: number;
    /** Aim angle in integer degrees. Omitted for auto turrets and body modules. */
    aim?: number;
    /** First-shot delay after pressing fire, as integer percentage (0..100) of normal fire interval. Omitted when 0. */
    delay?: number;
    /** Unique weapon instance id for unboxed Weapon Case barrels. Omitted for regular stacked barrels. */
    instanceId?: string;
    /** Hydrated CS wear float (`0..1`) for combat & stat previews (server-authoritative when deploying). */
    wear?: number;
    /**
     * Of an "etched" weapon: what its instance holds. The server fills it in from the account; only the Sandbox takes it
     * from the client.
     */
    etched?: EtchedBarrel;
}

/** Compact wire / export format sent in Spawn & SetLoadout packets (<= 4 KB). */
export interface CompactLoadout {
    core: CoreId;
    weapons: LoadoutWeapon[];
    /** Ids of talent tree nodes. */
    talents: string[];
    name: string;
}

/** Full persisted loadout format (docs/plan/06-ui.md). */
export interface Loadout extends CompactLoadout {
    /** Present only in the editor's projection of an account loadout. */
    unit?: string | null;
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
            const item: LoadoutWeapon = { kind: w.kind, rarity: w.rarity };
            if (w.mount !== undefined) item.mount = w.mount;
            if (w.aim !== undefined) item.aim = w.aim;
            if (w.delay) item.delay = w.delay;
            return item;
        }),
        talents: templateTalents(core.id),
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
