import type { CoreUnit } from "./account";
import type { EXPEDITION } from "./catalog/expedition";
import type { SquadZone } from "./squad";

export const checkpointRadius = 180;
/** Travel between checkpoints is open again so long after the last damage dealt or taken. */
export const TRAVEL = { restMs: 5000 } as const;
/**
 * Four dummies around the first checkpoint of the Fields, to measure damage on. Each has the size and the body damage of a
 * Square of its rarity, which wears down whatever hits it, and hurts no tank. The offsets are from the checkpoint.
 */
export const TRAINING = {
    species: "square",
    dummies: [{ rarity: 4, x: -620, y: -620 }, { rarity: 5, x: 620, y: -620 }, { rarity: 6, x: -620, y: 620 }, { rarity: 7, x: 620, y: 620 }],
} as const;

export const DOMES = { gate: { radius: 420 }, stage: { radius: 1300 } } as const;
/** Horizontal and vertical distances from a point or the nearest edges of a spawn block. */
export function withinSpawnRange(dx: number, dy: number, range: readonly [number, number]) {
    return Math.abs(dx) <= range[0] && Math.abs(dy) <= range[1];
}

/** Whoever stands in a portal this long goes through it. */
export const PORTAL = { radius: 170, holdMs: 1000 } as const;
export const PASSAGE = { timeoutMs: 3000, closeCode: 4005 } as const;
/** Pyramid hourly maze shift schedule and restart close code (docs/plan/37-dungeons.md). */
export const PYRAMID_SHUFFLE = {
    periodMs: 3_600_000,
    warnMinutes: [5, 1, 0] as const,
    evacuateTimeoutMs: 5000,
    closeCode: 1012,
} as const;
/** Players online per zone, in the Expedition entry of /api/servers. A zone without an answer is left out. */
export type ZoneCounts = Partial<Record<(typeof EXPEDITION.enabled)[number], number>>;
export interface SuperMobEvent {
    readonly type?: 'super';
    event: 'appeared' | 'destroyed' | 'left';
    kind: import('./catalog/expedition').Species;
    rarity: number;
    zone: (typeof EXPEDITION.enabled)[number];
    x?: number;
    y?: number;
    names?: string[];
}
export interface SuperCraftEvent {
    readonly type: 'craft';
    readonly name: string;
    readonly kind: import('./catalog/weapons').WeaponId;
    readonly rarity: 7;
    readonly count: number;
}
export type SuperEvent = SuperMobEvent | SuperCraftEvent;
/** A health bar at the top of the screen. The Boss comes first and alone has phases, then the Super of the zone. */
export interface ZoneBar {
    kind: import('./catalog/expedition').Species;
    rarity: number;
    hp: number;
    max: number;
    phase?: number;
}
/** How far a player is with the claim to a Boss or Super, in thousandths of its health, `dealt` rounded down. */
export interface ZoneStake {
    kind: import('./catalog/expedition').Species;
    dealt: number;
    need: number;
    /** The damage is that of the whole squad. */
    squad?: true;
}
/** Optional talent-node bitmask on BeaconState for visual cues (omitted when 0). */
export const BeaconFlags = {
    Farlight: 1 << 0,
    Vigil: 1 << 1,
    Fellowship: 1 << 2,
    Homecoming: 1 << 3,
    Everlight: 1 << 4,
} as const;
/** The light of a tank with the Beacon talent, for its squad. */
export interface BeaconState {
    range: number;
    /** With Homecoming: seconds until a fallen mate can respawn beside it, 0 when ready. */
    ready?: number;
    /** Bitmask of owned BeaconFlags beyond the base Beacon node; omitted when 0. */
    flags?: number;
}
export interface SquadUpdate {
    active: boolean;
    /** All places taken, including members at home. */
    size: number;
    /** Display only. Coordinates and camera ids are local to a zone. */
    away: { name: string; zone: SquadZone }[];
    /** `id` names the mate for BeaconRespawn, `build` is the BuildInfo id of its tank. */
    markers: { id: number; name: string; x: number; y: number; health: number; build: number; beacon?: BeaconState }[];
    /** That of the receiver. */
    beacon?: BeaconState;
    events: { type: "joined" | "left" | "levelUp"; name: string; level?: number }[];
}
export interface ZoneState {
    unit: CoreUnit;
    loadout: string;
    /** The checkpoint used last, or the one chosen for the respawn. */
    checkpoint: number;
    /** The mate chosen for the respawn instead of a checkpoint: `id` of its marker. */
    mate?: number;
    /** Every checkpoint that the account has activated on this map, the entrance among them. Absent where nobody chooses. */
    open?: number[];
    /** Other cooperative maps. Omitted on updates that leave the list unchanged. */
    world?: Partial<Record<(typeof EXPEDITION.enabled)[number], number[]>>;
    /** Damage was dealt or taken within TRAVEL.restMs: no travel. */
    busy?: true;
    /** This tank cannot enter a checkpoint dome while fighting another player. */
    closed?: true;
    /** Beside a checkpoint: other core units may be taken and talents removed. */
    atCheckpoint: boolean;
    respawn: number;
}

/** Loot on the ground. `x` and `y` are where it rests; it never moves for the server. */
export interface Drop {
    /** Unique within the zone, so that the client can follow one card through its messages. */
    id: number;
    kind: import("./catalog/weapons").WeaponId;
    rarity: number;
    x: number;
    y: number;
}

/** Everything that lies on the ground for one player, sent when something is added or removed. */
export interface LootUpdate {
    drops: Drop[];
    /** The drop that has just been saved to the inventory; one message each. */
    picked?: Drop;
    /** Where the mob died whose drops are new in this message. */
    from?: { x: number; y: number };
}
