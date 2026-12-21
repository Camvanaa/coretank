import type { CoreUnit } from "./account";
import type { Talent } from "./catalog/talents";

export const CHECKPOINTS = [-19400, -7000, 6000];
export const checkpointRadius = 180;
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
