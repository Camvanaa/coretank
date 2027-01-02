import { CORES, type CoreId } from "./catalog/cores";
import { EFFECTS, type EffectId } from "./catalog/effects";
import { wearVisualCode } from "./catalog/weaponCases";
import type { WeaponId, Rarity } from "./catalog/weapons";
import { normalizeUnsignedAngleDeg } from "./loadout/geometry";
import type { LoadoutWeapon } from "./loadout/schema";
import { etchedLookCode } from "./weaponLooks";

export const PROTOCOL_VERSION = "coretank/23";
export const ChatChannel = { Room: 0, Squad: 2, World: 3, Whisper: 4 } as const;
export type ChatChannelValue = (typeof ChatChannel)[keyof typeof ChatChannel];
export type PublicChatChannelValue = typeof ChatChannel.Room | typeof ChatChannel.Squad | typeof ChatChannel.World;
export const ChatKind = { Text: 0, Phrase: 1 } as const;
export const ChatFlags = { None: 0, Outgoing: 1 << 0 } as const;
export const CHAT_MAX_CODE_POINTS = 100;
export type PublicChat = {
    readonly channel: PublicChatChannelValue;
} & (
    | { readonly kind: typeof ChatKind.Text; readonly text: string }
    | { readonly kind: typeof ChatKind.Phrase; readonly phraseId: number }
);
export type WhisperChat = {
    readonly channel: typeof ChatChannel.Whisper;
    readonly kind: typeof ChatKind.Text;
    readonly target: string;
    readonly text: string;
};
export type Chat = PublicChat | WhisperChat;
export type ChatMessage = (
    | PublicChat
    | {
        readonly channel: typeof ChatChannel.Whisper;
        readonly kind: typeof ChatKind.Text;
        readonly text: string;
    }
) & {
    readonly name: string;
    readonly anchor: number;
    readonly flags?: number;
};
export interface ChatPeersPayload {
    readonly room: readonly string[];
    readonly other: readonly { readonly name: string; readonly zone: string }[];
}

export const LOADOUT_ERROR_NOTIFICATION_ID = "loadout_error";
export const SERVER_NOTIFICATION_IDS = {
    KILL: "kill",
    /** In the Colosseum: `victim`, `tier`, `count` of barrels, `repeat` if it was paid less than ten minutes ago. */
    BOUNTY: "bounty",
    /** To the victim: `score` and `tier` that are gone, `count` of barrels the other one gets. */
    BOUNTY_LOST: "bounty_lost",
    /** A checkpoint was activated for the first time on this map: `{ checkpoint }`. */
    CHECKPOINT_OPENED: "checkpoint_opened",
    FIRSTFORGE_LOCKED: "firstforge_locked",
    INSIDE_ONLY: "inside_only",
    MAZE_SHIFT: "maze_shift",
    BEACON_USED: "beacon_used",
    GODMODE_TOGGLE: "godmode_toggle",
    ARENA_CLOSED: "arena_closed",
    CANT_CLAIM: "cant_claim_info",
    SURRENDER_CONTROL: "surrender_control",
    ROOM_FULL: "room_full",
    ROOM_NOT_FOUND: "room_not_found",
    SANDBOX_ADMIN: "sandbox_admin",
    /** The next version is on this host and waits until it is started (deploy/release-beta.sh). */
    UPDATE_PENDING: "update_pending",
    CHAT_RATE_LIMIT: "chat_rate_limit",
    CHAT_MUTED: "chat_muted",
    CHAT_MUTE_RESULT: "chat_mute_result",
    WHISPER_RESULT: "whisper_result",
    GIVE_RESULT: "give_result",
    COMMAND_ERROR: "command_error",
    SANDBOX_ONLY: "sandbox_only",
    SANDBOX_RATE_LIMIT: "sandbox_rate_limit",
    SANDBOX_STATE: "sandbox_state",
    SANDBOX_GOD: "sandbox_god",
    SANDBOX_NOCD: "sandbox_nocd",
    SANDBOX_CLEAR: "sandbox_clear",
    SANDBOX_SHAPES: "sandbox_shapes",
    SANDBOX_RESPAWN: "sandbox_respawn",
    SANDBOX_DUMMY: "sandbox_dummy",
    SANDBOX_METER: "sandbox_meter",
} as const;
export const SANDBOX_COMMAND_NOTIFICATION_IDS: ReadonlySet<string> = new Set([
    SERVER_NOTIFICATION_IDS.SANDBOX_ONLY,
    SERVER_NOTIFICATION_IDS.SANDBOX_GOD,
    SERVER_NOTIFICATION_IDS.SANDBOX_NOCD,
    SERVER_NOTIFICATION_IDS.SANDBOX_CLEAR,
    SERVER_NOTIFICATION_IDS.SANDBOX_SHAPES,
    SERVER_NOTIFICATION_IDS.SANDBOX_RESPAWN,
    SERVER_NOTIFICATION_IDS.SANDBOX_DUMMY,
    SERVER_NOTIFICATION_IDS.SANDBOX_METER,
]);
/** WebSocket close code & reason used when a room rejects a connection due to capacity limit. */
export const ROOM_FULL_WS_CLOSE_CODE = 4000;
export const ROOM_FULL_WS_CLOSE_REASON = "room_full";
/** WebSocket close code & reason used when a requested private sandbox room code does not exist or already closed. */
export const ROOM_NOT_FOUND_WS_CLOSE_CODE = 4002;
export const ROOM_NOT_FOUND_WS_CLOSE_REASON = "room_not_found";
/** Another page holds the account now. The closed page must not reconnect by itself. */
export const SIGNED_IN_ELSEWHERE_WS_CLOSE_CODE = 4004;
export const SIGNED_IN_ELSEWHERE_WS_CLOSE_REASON = "signed_in_elsewhere";
export const SANDBOX_ADMIN_WS_CLOSE_CODE = 4005;
export const SANDBOX_ADMIN_WS_CLOSE_REASON = "sandbox_admin";
export const FIRSTFORGE_LOCKED_WS_CLOSE_CODE = 4006;
export const INSIDE_ONLY_WS_CLOSE_CODE = 4006;
export const INSIDE_ONLY_WS_CLOSE_REASON = "inside_only";
/** Private Sandbox room constants (docs/plan/05-modes.md). */
export const SANDBOX_ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const SANDBOX_ROOM_CODE_LENGTH = 6;
export const SANDBOX_MAX_PLAYERS_PER_ROOM = 4;
export const SANDBOX_IDLE_CLOSE_MS = 60_000;
export const SANDBOX_ARENA_SIZE = 5000;
export const SANDBOX_SHAPES_BATCH_MAX = 50;
export const SANDBOX_SHAPES_ROOM_MAX = 200;
export const SANDBOX_CMD_RATE_LIMIT_PER_SEC = 5;

/** Sandbox Target Dummy constants (docs/plan/05-modes.md "木桩"). */
export const SANDBOX_DUMMY_DEFENSE_MIN = 0;
export const SANDBOX_DUMMY_DEFENSE_MAX = 400;
export const SANDBOX_DUMMY_MAX_COUNT = 8;
export const SANDBOX_DUMMY_SPAWN_DIST = 400;
export const SANDBOX_DUMMY_MOVE_RADIUS = 300;
export const SANDBOX_DUMMY_DPS_WINDOW_SEC = 5;
/** Lv45 medium-core (speedMul=1.0) terminal speed with 7 MovementSpeed points: 10 * 2.55 * 1.07^7 / 1.015^44 u/tick. */
export const SANDBOX_DUMMY_SPEED_PER_TICK = (2.55 * Math.pow(1.07, 7) / Math.pow(1.015, 44)) * 10;

export type DummyMoveMode = "static" | "strafe" | "orbit";

/** Row discriminator in S->C DamageMeter (0x13). */
export const DamageMeterRowKind = {
    Weapon: 0,
    Active: 1,
    Passive: 2,
    Reaction: 3,
    Other: 4,
} as const;
export type DamageMeterRowKindValue = (typeof DamageMeterRowKind)[keyof typeof DamageMeterRowKind];

export interface DamageNumberEvent {
    readonly entityKey: number;
    readonly amount: number;
    readonly x: number;
    readonly y: number;
    readonly crit?: boolean;
}

export interface DummyDpsEntry {
    readonly entityKey: number;
    /** 5-second sliding window DPS (>= 0), or < 0 sentinel when dummy is removed. */
    readonly dps: number;
}

export interface DamageMeterRow {
    readonly rowKind: DamageMeterRowKindValue;
    /** Index in loadout.weapons for Weapon rows; 255 for Active/Passive/Reaction/Other rows. */
    readonly weaponIndex: number;
    /** WeaponId for Weapon, CoreId for Active/Passive, Reaction for Reaction, "" for Other. */
    readonly refId: string;
    /** Weapon rarity (0..7) for Weapon rows; 0 for non-weapon rows. */
    readonly rarity: number;
    /** Normalized mount angle 0..359 for mounted weapons; -1 for body modules, skills, reactions & other. */
    readonly mountDeg: number;
    readonly damage: number;
    readonly shotsFired: number;
    readonly shotsHit: number;
    readonly hasHitRate: boolean;
}

export interface DamageMeterSnapshot {
    readonly active: boolean;
    readonly elapsedMs: number;
    readonly rows: readonly DamageMeterRow[];
    /** Bound training dummy rarity (0..7) in Expedition, or -1 when unbound (Sandbox). */
    readonly targetRarity?: number;
    /** True when the timer is frozen after stopping hits (Expedition 2s idle freeze). */
    readonly frozen?: boolean;
    /** True when hit rate is tracked & displayed (Sandbox only). */
    readonly showHitRate?: boolean;
}

const SANDBOX_ROOM_CODE_RE = new RegExp(`^[${SANDBOX_ROOM_CODE_ALPHABET}]{${SANDBOX_ROOM_CODE_LENGTH}}$`);

/** Normalize a user-provided sandbox room code (trim + uppercase). */
export function normalizeSandboxRoomCode(raw: string): string {
    return raw.trim().toUpperCase();
}

/** Check whether a sandbox room code matches the 6-char unambiguous uppercase alphabet (no 0, O, 1, I, L). */
export function isValidSandboxRoomCode(raw: string): boolean {
    return SANDBOX_ROOM_CODE_RE.test(normalizeSandboxRoomCode(raw));
}

/** Generate a random 6-character unambiguous sandbox room code. */
export function generateSandboxRoomCode(rng: () => number = Math.random): string {
    let out = "";
    const n = SANDBOX_ROOM_CODE_ALPHABET.length;
    for (let i = 0; i < SANDBOX_ROOM_CODE_LENGTH; i++) {
        const idx = Math.floor(Math.max(0, Math.min(0.9999999999, rng())) * n);
        out += SANDBOX_ROOM_CODE_ALPHABET[idx];
    }
    return out;
}
/** Maximum length accepted for the page id in Init (0x00). */
export const PAGE_ID_MAX_LEN = 64;
/** First dynamic CoreTank build ID (kept disjoint from vanilla 0..55 and negative dev tank IDs). */
export const DYNAMIC_BUILD_ID_START = 1000;

/**
 * Serverbound 0x01 Input packet bitflags shared across shared, server, and client
 * (docs/plan/01-architecture.md). Keep in exact lockstep with server/src/Const/Enums.ts
 * and client/src/protocol/constants.ts.
 */
export const InputFlags = {
    leftclick: 1 << 0,
    up: 1 << 1,
    left: 1 << 2,
    down: 1 << 3,
    right: 1 << 4,
    godmode: 1 << 5,
    suicide: 1 << 6,
    rightclick: 1 << 7,
    levelup: 1 << 8,
    gamepad: 1 << 9,
    switchtank: 1 << 10,
    adblock: 1 << 11,
    ability: 1 << 12,
    autoTurretOff: 1 << 13,
    autoFire: 1 << 14,
    dash: 1 << 15,
    hideAllyShots: 1 << 16,
} as const;

export function movementAngle(flags: number): number | undefined {
    const x = Number(!!(flags & InputFlags.right)) - Number(!!(flags & InputFlags.left));
    const y = Number(!!(flags & InputFlags.down)) - Number(!!(flags & InputFlags.up));
    return x || y ? Math.atan2(y, x) : undefined;
}

/** Ordered core ids matching 0..18 indices in AbilityState (0x0C). */
export const CORE_ID_BY_INDEX: readonly CoreId[] = CORES.map((c) => c.id);
export const CORE_INDEX_BY_ID: Readonly<Record<CoreId, number>> = Object.fromEntries(
    CORES.map((c, i) => [c.id, i])
) as Readonly<Record<CoreId, number>>;
export const ABILITY_CORE_INDEX_NONE = 255;

/** Default hold-to-cast maximum hold duration (auto-releases at 1.5s per docs/plan/04-cores.md). */
export const ABILITY_HOLD_MAX_SEC = 1.5;
export const ABILITY_HOLD_MAX_MS = 1500;

/** Active skill state machine wire phases for S->C AbilityState (0x0C). */
export const AbilityActivePhase = {
    Unavailable: 0,
    Ready: 1,
    Holding: 2,
    Active: 3,
    Cooldown: 4,
    Toggled: 5,
} as const;
export type AbilityActivePhaseValue = (typeof AbilityActivePhase)[keyof typeof AbilityActivePhase];

/** Active skill bitflags in S->C AbilityState (0x0C). */
export const AbilityActiveFlags = {
    Blocked: 1 << 0,
    CanRecast: 1 << 1,
    Implemented: 1 << 2,
    CanRedeploy: 1 << 3,
} as const;

/** Passive skill wire statuses for S->C AbilityState (0x0C). */
export const AbilityPassiveStatus = {
    Unavailable: 0,
    Ready: 1,
    Active: 2,
    Cooldown: 3,
    Exhausted: 4,
} as const;
export type AbilityPassiveStatusValue = (typeof AbilityPassiveStatus)[keyof typeof AbilityPassiveStatus];

/** Passive skill bitflags in S->C AbilityState (0x0C). */
export const AbilityPassiveFlags = {
    EmpSuppressed: 1 << 0,
    Implemented: 1 << 1,
} as const;

/** One-shot world visual event types for S->C VisualEvent (0x10). */
export const VisualEventKind = {
    BlastRing: 1,
    HealPulse: 2,
    BlinkFlash: 3,
    /** Where a Mortar's shell will come down, for as long as it flies. */
    LandingMark: 4,
    /** That shell exploding, as wide as it does damage. */
    ShellBurst: 5,
    /** A flash from one point to another, by an Arc Coil. */
    Arc: 6,
    /** The field of a Gravity Shell. */
    GravityField: 7,
    /** The beam of a Laser, from one point to another, and that of a Prism (Expedition) beyond a Crystal Cluster. */
    LaserBeam: 8,
    PrismBeam: 9,
    /** Where a Prism's beam will go from a Crystal Cluster. */
    PrismWarning: 10,
    Lance: 11,
    Net: 12,
    /** The way of a dash, `radius` the size of the tank. */
    Dash: 13,
    Thunderbolt: 14,
    Sonic: 15,
    Discharge: 16,
    FrozenBurst: 17,
    /** Mauler following Dark-Light abyssal eclipse field (or T6 singularity detonation when gold). */
    DarkLightField: 18,
    /** Mauler Delayed Meltdown molten furnace purge ring. */
    FurnacePurge: 19,
    /** Condor sweeping piercing sonic crescent wave from (x,y) to (to.x,to.y) with half-width `radius`. */
    CondorArc: 20,
    /** Siren hexagonal Cryo Blizzard field (or Reflector Prism shield halo when hull-sized). */
    BlizzardZone: 21,
    /** Scorpion curved emerald venom tail lash from (x,y) to (to.x,to.y). */
    ScorpionSting: 22,
    /** Behemoth octagonal hydraulic Siege Mode anchor lock & stance aura. */
    SiegeStance: 23,
    /** Ravana tri-blade solar-amber Asura Phase vortex / exit Purging Wave. */
    AsuraWave: 24,
    /** Nuo twin-wing golden Harmonic Chord resonance ring. */
    HarmonyChord: 25,
    /** A strip that a shot of a program leaves on the ground, `radius` half its width. */
    ProgramTrail: 26,
    /** An arc between two shots of the same cast. */
    ProgramArc: 27,
} as const;
export type VisualEventKindValue = (typeof VisualEventKind)[keyof typeof VisualEventKind];
/** Those that go from one point to another. Their packets carry the far end too. */
/** Visual tag color on `TetherKind.Duel` marking enemies afflicted by Condor's Sonic Resonance. */
export const CONDOR_RESONANCE_MARK_COLOR = 0x22d4ff;

export const VISUAL_EVENTS_WITH_END: ReadonlySet<VisualEventKindValue> = new Set([
    VisualEventKind.Arc, VisualEventKind.LaserBeam, VisualEventKind.PrismBeam, VisualEventKind.PrismWarning, VisualEventKind.Lance, VisualEventKind.Dash,
    VisualEventKind.Sonic, VisualEventKind.CondorArc, VisualEventKind.ScorpionSting, VisualEventKind.ProgramTrail, VisualEventKind.ProgramArc,
]);

/** Persistent world tether beam types for S->C TetherState (0x11). */
export const TetherKind = {
    LeechRepulse: 1,
    PathfinderLock: 2,
    /** The vine of a Snarevine (Expedition) around a tank. */
    Vine: 3,
    /** The line of a Harpoon: from the tank to the flying harpoon, to a target that it pulls in, or to one that it is pulled to. */
    HarpoonFlight: 4,
    HarpoonPull: 5,
    HarpoonHaul: 6,
    /** What a Repair Beam or a Repairer (Expedition) heals, and what a Repair Beam hurts with nobody to heal. */
    Repair: 7,
    WeakBeam: 8,
    /** The arc between two Pylons (Expedition), and the warning before it comes back. */
    PylonArc: 9,
    PylonWarning: 10,
    /** From a barrel to its own tank, for as long as a Laser charges, or a Flamethrower sprays. */
    LaserCharge: 11,
    Flame: 12,
    Draw: 13,
    Duel: 14,
    Wire: 15,
} as const;
export type TetherKindValue = (typeof TetherKind)[keyof typeof TetherKind];

/** Ordered effect ids matching the bit positions in the Effects (0x0D) wire bitmask. */
export const EFFECT_ID_BY_INDEX: readonly EffectId[] = EFFECTS.map((e) => e.id);
export const EFFECT_INDEX_BY_ID: Readonly<Record<EffectId, number>> = Object.fromEntries(
    EFFECTS.map((e, i) => [e.id, i])
) as Readonly<Record<EffectId, number>>;
export const EFFECT_BIT_BY_ID: Readonly<Record<EffectId, number>> = Object.fromEntries(
    EFFECTS.map((e, i) => [e.id, 1 << i])
) as Readonly<Record<EffectId, number>>;
/** Stealth/invisibility bits stripped from enemy entity masks sent in 0x0D so clients cannot sniff hidden enemies. */
export const EFFECT_HIDDEN_ON_ENEMIES_MASK: number =
    EFFECT_BIT_BY_ID.stealth | EFFECT_BIT_BY_ID.invisibility;

export const EFFECTS_PACKET_FLAG_ENTITY_MASKS = 1 << 0;
export const EFFECTS_PACKET_FLAG_SELF_DETAILS = 1 << 1;
export const EFFECTS_PACKET_FLAG_IMMUNE_EVENTS = 1 << 2;
export const EFFECTS_PACKET_FLAG_POISON_PENDING = 1 << 3;
export const EFFECTS_PACKET_FLAG_LOCKED_HEALTH = 1 << 4;
export const EFFECTS_PACKET_FLAG_CRACKS = 1 << 5;

export const EFFECT_DETAIL_FLAG_FROZEN = 1 << 0;
export const EFFECT_DETAIL_FLAG_PERMANENT = 1 << 1;

export interface WireLoadoutError {
    readonly code: string;
    readonly weaponIndex?: number;
    readonly otherWeaponIndex?: number;
    readonly params: Readonly<Record<string, string | number>>;
}

export interface BuildInfoWeapon {
    readonly kind: WeaponId;
    readonly rarity: Rarity;
    readonly mount?: number;
    readonly aim?: number;
    readonly wear?: number;
    readonly etchCode?: number;
}

export interface BuildInfoRecord {
    readonly buildId: number;
    readonly core: CoreId;
    readonly weapons: readonly BuildInfoWeapon[];
}

/** Normalize weapon angles to 0..359 and sort canonically so identical tank exteriors share one build ID. */
export function canonicalizeBuildWeapons(weapons: readonly LoadoutWeapon[]): BuildInfoWeapon[] {
    return weapons
        .map((w): BuildInfoWeapon => {
            const out: { kind: WeaponId; rarity: Rarity; mount?: number; aim?: number; wear?: number; etchCode?: number } = {
                kind: w.kind,
                rarity: w.rarity,
            };
            if (w.mount !== undefined) out.mount = normalizeUnsignedAngleDeg(w.mount);
            if (w.aim !== undefined) out.aim = normalizeUnsignedAngleDeg(w.aim);
            if (w.wear !== undefined && w.kind !== "etched") out.wear = w.wear;
            if (w.kind === "etched" && w.etched) out.etchCode = etchedLookCode(w.etched);
            return out;
        })
        .sort((a, b) => {
            const ma = a.mount ?? -1;
            const mb = b.mount ?? -1;
            if (ma !== mb) return ma - mb;
            if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
            if (a.rarity !== b.rarity) return a.rarity - b.rarity;
            return (a.aim ?? -1) - (b.aim ?? -1);
        });
}

/** Deduplication key for dynamic build IDs (depends strictly on core + weapons, never name or stats). */
export function buildAppearanceKey(core: CoreId, weapons: readonly LoadoutWeapon[]): string {
    const canonical = canonicalizeBuildWeapons(weapons);
    return `${core}|${canonical
        .map((w) => `${w.kind}:${w.rarity}:${w.mount ?? ""}:${w.aim ?? ""}:${w.etchCode ?? wearVisualCode(w.wear)}`)
        .join(",")}`;
}

export * from "./catalog/i18n";
export * from "./catalog/effects";
export * from "./catalog/keywords";
export * from "./catalog/weapons";
export * from "./catalog/tuning";
export * from "./catalog/released";
export * from "./catalog/cores";
export * from "./catalog/temper";
export * from "./catalog/warp";
export * from "./catalog/weaponCases";
export * from "./catalog/circuits";
export * from "./program/types";
export * from "./program/looks";
export * from "./program/cost";
export * from "./program/barrelCircuit";
export * from "./program/etch";
export * from "./program/evaluate";
export * from "./program/preview";
export * from "./catalog/hash";
export * from "./loadout/schema";
export * from "./loadout/cost";
export * from "./loadout/geometry";
export * from "./loadout/stats";
export * from "./loadout/validate";
export * from "./loadout/codec";
export * from "./loadout/match";
export * from "./skills/deploy";
export * from "./dash";
export * from "./weaponLooks";

export * from "./catalog/rarity";
export * from "./catalog/multipliers";
export * from "./catalog/models";

export * from "./account";
export * from "./catalog/economy";
export { dropRule, drawWeapons, dropWeight, dropProbability, rollDrop, dropChance, pool, mobHealth, mobDefensePoints, mobHardness, mobSizeScale, mobRadius, mobWallRadius, mobSizeDelta, mobReach, mobFarRange, mobStopRange, mobShotSpeedScale, mobChargeScale, mobAuraRadius, type MobAuraKind, exclusiveWeight, parentZone } from "./catalog/expedition";
export * from "./catalog/talentTree";
export {
    MOB_ELEMENT_RESISTANCE,
    effectiveElementResistance,
    resistanceDamageMultiplier,
    BOSS_REACTION_RESISTANCE,
    mobBaseElementResistance,
    mobExclusiveElement,
    bossResistantReactions,
    hasExclusiveElementResistance,
    elementResistanceMultiplier,
} from "./catalog/affinities";
export * from "./layeredMap";
export * from "./catalog/story";
export * from "./story";
export * from "./zoneMap";
export * from "./habitats";
export * from "./mobForces";
export * from "./wallOutline";
export * from "./wavyOutline";
export * from "./issue";
