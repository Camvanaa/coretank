export type SpiralAction =
    | { action: "inspect" | "ready" | "cancel" | "leave" | "return" }
    | { action: "start"; wave: number }
    | { action: "pick"; index: number; turn: number };

export type SpiralState = {
    phase: "dock" | "ready" | "redirect" | "waiting" | "wave" | "pick" | "over" | "return";
    best: number;
    maxStart: number;
    wave: number;
    leader: boolean;
    unlocked: boolean;
    members: { name: string; ready: boolean; alive: boolean; self: boolean }[];
    left?: number;
    marks?: { x: number; y: number; boss?: boolean }[];
    ms?: number;
    turn?: number;
    /** Explicit flag in `phase === "pick"`: true during wave-skip catch-up picks, false on normal wave clears. */
    catchup?: boolean;
    choices?: string[];
    picks?: string[];
    /** Authoritative run-total deposited loot snapshot sent in `phase === "over"`. */
    loot?: { kind: string; rarity: number; count: number }[];
    reason?: "locked" | "party" | "busy" | "leader" | "combat" | "cancelled" | "full" | "failed" | "wiped" | "left";
};
