import type { SquadMember as Mate } from "./account";
import type { EXPEDITION } from "./catalog/expedition";

/** What the squad service and the home page agreed on for #112. The rules are in docs/plan/12-expedition.md. */
export const SQUAD = {
    size: 4,
    /** Maximum difference between two accounts' highest core levels when grouping up. */
    levelDiff: 20,
    /** From "everyone is ready" or "start now" until all pages enter together. */
    countdownMs: 3000,
    /** A member whose page has not been heard of for this long leaves by himself. */
    offlineMs: 120_000,
    inviteMs: 60_000,
    /** How often a home page with an open squad panel asks for news. */
    pollMs: 1000,
} as const;

export type SquadZone = (typeof EXPEDITION.enabled)[number];

export interface SquadMate extends Mate {
    ready: boolean;
    /** 0 while his page answers, otherwise the time left until he leaves the squad. */
    offlineLeftMs: number;
}

export interface SquadView {
    code: string;
    /** Found by "find a public squad". */
    open: boolean;
    /** Where members depart from home, including those starting late. */
    zone: SquadZone;
    /** Counting down to a common start; 0 for a few seconds afterwards. The pages of the ready members enter when it ends. */
    startsInMs: number | null;
    /** In joining order; the first member is the leader. */
    members: SquadMate[];
}

/** Body of POST /api/account/squad. Every answer is `{ squad: SquadView | null }`. */
export type SquadRequest =
    /** Also tells the server that the page is still there. `name` is the name field at home, which the squad follows. */
    | { action: "read"; name?: string }
    | { action: "create"; name: string; zone: SquadZone; open: boolean }
    | { action: "join"; name: string; code: string }
    | { action: "find"; name: string }
    | { action: "leave" }
    | { action: "ready"; ready: boolean }
    /** Leader only, from here on. `move` fails with `squadAway` just after a common start. */
    | { action: "start" }
    | { action: "move"; zone: SquadZone }
    | { action: "open"; open: boolean }
    | { action: "kick"; id: string };

export type SquadError = "squadInvalid" | "squadFull" | "squadLevel" | "squadNone" | "squadAway" | "squadSoloZone" | "firstforgeLocked" | "insideOnly";

/** An invitation shown to a player in a zone. */
export interface SquadInvite {
    id: number;
    /** Name of the player who invites, and how many are in his squad with him: 1 if he is alone or has none yet. */
    from: string;
    members: number;
    leftMs: number;
    /** Inviter's zone, populated when inviting across co-op zones. */
    zone?: SquadZone;
}

/**
 * What became of an invitation. The one who invites gets "sent" and later how it ended, or at once why it was not sent.
 * The invited player gets a result as well when he accepts and it fails.
 */
export type SquadInviteOutcome =
    | "sent"
    | "accepted"
    | "declined"
    | "expired"
    /** The invited player has a squad. */
    | "inSquad"
    | "full"
    /** The two accounts differ by more than SQUAD.levelDiff levels. */
    | "level"
    /** The squad has already asked him, or he declined less than a minute ago. */
    | "wait"
    /** One of the two has left the zone, or the tank is no longer there. */
    | "gone"
    /** Target name was not found or is offline. */
    | "missing"
    /** Multiple online players share the target name. */
    | "ambiguous"
    /** Player tried to invite themselves. */
    | "self"
    /** Target is not in a co-op Expedition zone (e.g. Colosseum, Sandbox, or Deep Spiral). */
    | "wrongMode";

export interface SquadInviteResult {
    /** Name of the other player, empty if there is none. */
    name: string;
    outcome: SquadInviteOutcome;
    /** Present when initiated by chat command name lookup so chat displays private feedback. */
    byName?: true;
}

/** JSON of ClientBound.SquadInvite: the invitation to show now (null takes it away), or a result. */
export type SquadInviteMessage = { invite: SquadInvite | null } | { result: SquadInviteResult };
