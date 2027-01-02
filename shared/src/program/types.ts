import type { Element } from "../catalog/affinities";
import type { Rarity } from "../catalog/rarity";
import type { WeaponId } from "../catalog/weapons";

/** What an inscribed circuit carries by itself: nothing, or one payload (two for "double"). */
export type CircuitVariant = "hit" | "timer" | "expire" | "double";

/** One place of a program, in firing order: a circuit of the catalogue, or one inscribed from a barrel. */
export type ProgramEntry =
    | { readonly circuit: string }
    | {
        readonly barrel: WeaponId;
        readonly rarity: Rarity;
        readonly variant?: CircuitVariant;
        /** A limited barrel keeps its instance id and its wear. */
        readonly instance?: string;
        readonly wear?: number;
    };

export type EtchQuality = 1 | 2 | 3 | 4 | 5 | 6;

/** What etching rolls. Times are in program frames, Mana regeneration per program frame, spread in degrees. */
export interface EtchedStats {
    readonly capacity: number;
    readonly shuffle: boolean;
    readonly casts: number;
    readonly delay: number;
    readonly recharge: number;
    readonly manaMax: number;
    readonly manaRegen: number;
    readonly spread: number;
    readonly speed: number;
    /** Id of a modifier circuit that every cast gets for free. */
    readonly always?: string;
}

/** A programmable barrel as a loadout mounts it. */
export interface EtchedBarrel {
    readonly quality: EtchQuality;
    readonly stats: EtchedStats;
    readonly program: readonly ProgramEntry[];
}

export type TriggerKind = "hit" | "timer" | "expire";

export interface ShotTrigger {
    readonly kind: TriggerKind;
    /** Server ticks until a "timer" goes off. */
    readonly ticks?: number;
    readonly payload: ShotGroup;
}

/** One projectile circuit that went off. `count` equal shots share the object when a division multiplied them. */
export interface ProgramShot {
    readonly entry: ProgramEntry;
    /** Its place in the program, or -1 if a random circuit chose it. */
    readonly slot: number;
    count: number;
    triggers: ShotTrigger[];
}

/** One cast, or one payload: its shots, and the modifiers that count for each of them (docs/plan/45-programmable-barrel.md). */
export interface ShotGroup {
    shots: ProgramShot[];
    /** Program frames. Only that of the outermost group delays the next cast. */
    delay: number;
    /** Degrees to either side. */
    spread: number;
    /** Factor of the projectile speed, 0 to 20. */
    speed: number;
    /** Server ticks on top of the lifetime of each shot. */
    lifetime: number;
    /** The lifetime in server ticks whatever else applies, or null. */
    setLifetime: number | null;
    /** Damage points, 33 being one shot of a Cannon. Shots fired together by one barrel circuit divide them. */
    damage: number;
    /** Damage points of an element on top. */
    elements: Partial<Record<Element, number>>;
    /** Percent. */
    crit: number;
    /** Damage points and world units on top of an explosion. */
    blastDamage: number;
    blastRadius: number;
    bounces: number;
    /** Half the angle in degrees over which the shots stand evenly, or null. Above 179 they stand all around. */
    pattern: number | null;
    /** Ids of the circuits whose effect is more than a number here, with how often each ran, in order of appearance. */
    effects: Record<string, number>;
    /** Uses spent on gravity marks, shared by all projectiles and payload releases of this group. */
    gravitySlots?: number[];
}

/** What one cast takes from its tank. The server applies it; the evaluator only adds it up. */
export interface CastCosts {
    /** Share of maximum health. */
    maxHealth: number;
    /** Shares of the health then left, one after another. */
    health: number[];
    /** Merit spent. */
    merit: number;
    /** Ticks for which the tank takes 15% more damage. */
    exposed: number;
}

export interface CastResult {
    readonly group: ShotGroup;
    /** In Cannon shots on top of the recoil of each shot. May be negative. */
    readonly recoil: number;
    readonly costs: CastCosts;
    /** Ids of circuits that act on the tank instead of flying, such as "phase-out", in order. */
    readonly acts: string[];
    /** Source slots for tank actions that leave an occupied field behind. */
    readonly actSlots?: number[];
    /** Slots in the order in which they ran, for the preview. Skipped ones are in `skipped`. */
    readonly ran: readonly number[];
    readonly skipped: readonly { slot: number; reason: "mana" | "uses" | "unavailable" }[];
    /** Whether the recharge began with this cast. */
    readonly recharging: boolean;
}

/** The state of a program between casts. It belongs to one mounted barrel. */
export interface ProgramState {
    /** Slots left to draw, the next one first. */
    deck: number[];
    discard: number[];
    /** Casts left by slot, or null without a limit. */
    uses: (number | null)[];
    mana: number;
    /** Program frames left. */
    delay: number;
    recharge: number;
    /** Recharge that the running round has collected, including that of the barrel. */
    roundRecharge: number;
}

/** What a cast asks about the world. Functions, so that only the circuits that need an answer pay for it. */
export interface CastEnvironment {
    random(): number;
    /** Health as a share of the maximum. */
    health(): number;
    enemiesNear(): number;
    shotsNear(): number;
    /** Merit collected in this session. */
    merit(): number;
    /** Damage points that "foes-to-power" gives for the enemies nearby. */
    essence(): number;
    /** False for a shot that could not come out now, such as a full drone bay. It then counts as without uses. */
    available(entry: ProgramEntry, slot: number): boolean;
    /** Programs of the other programmable barrels of this tank. */
    neighbours(): readonly (readonly ProgramEntry[])[];
    /** One switch for a whole tank. */
    readonly every: { skip: boolean };
}
