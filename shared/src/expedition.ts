import type { CoreUnit } from "./account";
import type { Talent } from "./catalog/talents";

export const CHECKPOINTS = [-19400, -7000, 6000];
export const checkpointRadius = 180;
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
