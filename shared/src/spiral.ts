export type SpiralAction =
    | { action: "inspect" | "ready" | "cancel" | "leave" | "return" }
    | { action: "start"; wave: number }
    | { action: "pick"; index: number; turn: number };

/** The best waves of all players. Players with the same wave go by who reached it first. */
export type SpiralRanks = {
    rows: { rank: number; name: string; wave: number; self: boolean }[];
    /** The reader's own place, on the list or not. Null without a wave cleared. */
    own: { rank: number; wave: number } | null;
    /** How many players have a place. */
    total: number;
};

export type SpiralProgress = {
    /** Planned mobs already placed (or given up on) and the size of this wave's plan. */
    spawned: number;
    total: number;
    /** The wave only ends once every mob is dead: Boss waves and waves that award a perk pick. */
    full: boolean;
    /** Time until the next wave starts regardless. Absent when `full`. */
    endsMs?: number;
    /** Length of the clearing stage, from the last spawn to the deadline. Present once everything has spawned; absent when `full`. */
    clearMs?: number;
};

export type SpiralState = {
    phase: "dock" | "ready" | "redirect" | "waiting" | "wave" | "pick" | "over" | "return";
    best: number;
    maxStart: number;
    wave: number;
    leader: boolean;
    unlocked: boolean;
    members: { name: string; ready: boolean; alive: boolean; self: boolean }[];
    left?: number;
    /** `phase === "wave"` only: drives the two overlaid bars of the wave capsule. */
    progress?: SpiralProgress;
    /** `phase === "wave"` only: living wave mobs grouped by species and rarity, carried-over ones included. */
    field?: { kind: string; rarity: number; n: number }[];
    marks?: { x: number; y: number; boss?: boolean }[];
    ms?: number;
    turn?: number;
    /** Explicit flag in `phase === "pick"`: true during wave-skip catch-up picks, false on normal wave clears. */
    catchup?: boolean;
    choices?: string[];
    picks?: string[];
    /** Authoritative run-total deposited loot snapshot sent in `phase === "over"`. */
    loot?: { kind: string; rarity: number; count: number }[];
    /** Authoritative run-total credited XP snapshot sent in `phase === "over"`. */
    xp?: number;
    /** Raw killer identifier (`"mob:<kind>:<rarity>"` or name) for the viewing member while fallen in the current wave. */
    killedBy?: string;
    reason?: "locked" | "party" | "busy" | "leader" | "combat" | "cancelled" | "full" | "failed" | "wiped" | "left";
};
