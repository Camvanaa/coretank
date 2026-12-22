import type { CoreUnit } from "./account";
import type { EXPEDITION } from "./catalog/expedition";
import type { Talent } from "./catalog/talents";

export const checkpointRadius = 180;
/** Players online per zone, in the Expedition entry of /api/servers. A zone without an answer is left out. */
export type ZoneCounts = Partial<Record<(typeof EXPEDITION.enabled)[number], number>>;
export interface SquadUpdate {
    active: boolean;
    markers: { name: string; x: number; y: number; health: number }[];
    events: { type: "joined" | "left" | "levelUp"; name: string; level?: number }[];
}
export interface ZoneState {
    unit: CoreUnit;
    loadout: string;
    checkpoint: number;
    choices: readonly Talent[];
    respawn: number;
}

export interface Drop {
    kind: import("./catalog/weapons").WeaponId;
    rarity: number;
    x: number;
    y: number;
}
