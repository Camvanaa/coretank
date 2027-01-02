import { CHAT_MAX_CODE_POINTS, ChatKind } from "../../../shared/src";
import { EXPEDITION, type Species } from "../../../shared/src/catalog/expedition";
import { WEAPON_BY_ID, type WeaponId } from "../../../shared/src/catalog/weapons";
import type { SuperMobEvent } from "../../../shared/src/expedition";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { SQUAD, type SquadInviteOutcome, type SquadZone } from "../../../shared/src/squad";

export interface WorldSuperEvent {
    readonly type: "super";
    readonly origin?: string;
    readonly event: SuperMobEvent["event"];
    readonly kind: Species;
    readonly rarity: number;
    readonly zone: ZoneId;
    readonly x?: number;
    readonly y?: number;
    readonly names?: string[];
}

export interface WorldCraftEvent {
    readonly type: "craft";
    readonly origin?: string;
    readonly name: string;
    readonly kind: WeaponId;
    readonly rarity: 7;
    readonly count: number;
}

export type WorldChatEvent = {
    readonly type: "worldChat";
    readonly origin?: string;
    readonly name: string;
} & (
    | { readonly kind: typeof ChatKind.Text; readonly text: string }
    | { readonly kind: typeof ChatKind.Phrase; readonly phraseId: number }
);

export interface WorldWhisperEvent {
    readonly type: "whisper";
    readonly origin?: string;
    readonly fromService: string;
    readonly toService: string;
    readonly fromAccount: string;
    readonly fromName: string;
    readonly toAccount: string;
    readonly toName: string;
    readonly text: string;
}

export interface WorldWhisperFailedEvent {
    readonly type: "whisperFailed";
    readonly origin?: string;
    readonly toService: string;
    readonly toAccount: string;
    readonly targetName: string;
    readonly reason: "missing";
}

export interface WorldSquadInviteEvent {
    readonly type: "squadInvite";
    readonly origin?: string;
    readonly toService: string;
    readonly inviteKey: string;
    readonly fromAccount: string;
    readonly fromName: string;
    readonly fromZone: SquadZone;
    readonly code: string | null;
    readonly members: number;
    readonly toAccount: string;
    readonly toName: string;
    readonly until: number;
}

export interface WorldSquadInviteReplyEvent {
    readonly type: "squadInviteReply";
    readonly origin?: string;
    readonly toService: string;
    readonly inviteKey: string;
    readonly fromAccount: string;
    readonly toAccount: string;
    readonly toName: string;
    readonly outcome: SquadInviteOutcome;
}

export interface WorldSquadInviteCancelEvent {
    readonly type: "squadInviteCancel";
    readonly origin?: string;
    readonly toService: string;
    readonly inviteKey: string;
    readonly toAccount: string;
}

export type WorldBusEvent =
    | WorldSuperEvent
    | WorldCraftEvent
    | WorldChatEvent
    | WorldWhisperEvent
    | WorldWhisperFailedEvent
    | WorldSquadInviteEvent
    | WorldSquadInviteReplyEvent
    | WorldSquadInviteCancelEvent;

const ENABLED_ZONES: ReadonlySet<string> = new Set(EXPEDITION.enabled);
const COOP_ZONES: ReadonlySet<string> = new Set(EXPEDITION.enabled.filter(z => !EXPEDITION.solo.includes(z)));
const INVITE_OUTCOMES: ReadonlySet<string> = new Set<SquadInviteOutcome>([
    "sent", "accepted", "declined", "expired", "inSquad", "full", "level", "wait", "gone", "missing", "ambiguous", "self", "wrongMode",
]);

function nonEmptyString(v: unknown, maxLen = 128): string | null {
    return typeof v === "string" && v.length > 0 && v.length <= maxLen ? v : null;
}

function optionalNameString(v: unknown): string | null {
    return typeof v === "string" && v.length <= 16 ? v : null;
}

/** Sanitize and shorten an optional player name without rejecting the caller. */
export function sanitizeAnnounceName(name: unknown): string {
    if (typeof name !== "string") return "";
    const cleaned = name.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, "").trim();
    return Array.from(cleaned).slice(0, 16).join("").trimEnd();
}

/** Parse one `super_events.payload` row; returns null on corrupt JSON or unknown/invalid events. */
export function parseWorldEvent(payload: string): WorldBusEvent | null {
    let raw: unknown;
    try {
        raw = JSON.parse(payload);
    } catch {
        return null;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const origin = typeof obj.origin === "string" && obj.origin.length > 0 ? obj.origin : undefined;

    if (obj.type === "worldChat") {
        if (typeof obj.name !== "string") return null;
        if (obj.kind === ChatKind.Text) {
            if (typeof obj.text !== "string" || !obj.text) return null;
            return { type: "worldChat", ...(origin && { origin }), name: obj.name, kind: ChatKind.Text, text: obj.text };
        }
        if (obj.kind === ChatKind.Phrase) {
            if (typeof obj.phraseId !== "number" || !Number.isInteger(obj.phraseId) || obj.phraseId < 1 || obj.phraseId > 8) {
                return null;
            }
            return { type: "worldChat", ...(origin && { origin }), name: obj.name, kind: ChatKind.Phrase, phraseId: obj.phraseId };
        }
        return null;
    }

    if (obj.type === "whisper") {
        const fromService = nonEmptyString(obj.fromService, 32);
        const toService = nonEmptyString(obj.toService, 32);
        const fromAccount = nonEmptyString(obj.fromAccount, 128);
        const fromName = optionalNameString(obj.fromName);
        const toAccount = nonEmptyString(obj.toAccount, 128);
        const toName = optionalNameString(obj.toName);
        if (!fromService || !toService || !fromAccount || fromName === null || !toAccount || toName === null) return null;
        if (typeof obj.text !== "string" || !obj.text || Array.from(obj.text).length > CHAT_MAX_CODE_POINTS) return null;
        return {
            type: "whisper",
            ...(origin && { origin }),
            fromService,
            toService,
            fromAccount,
            fromName,
            toAccount,
            toName,
            text: obj.text,
        };
    }

    if (obj.type === "whisperFailed") {
        const toService = nonEmptyString(obj.toService, 32);
        const toAccount = nonEmptyString(obj.toAccount, 128);
        const targetName = optionalNameString(obj.targetName);
        if (!toService || !toAccount || targetName === null || obj.reason !== "missing") return null;
        return {
            type: "whisperFailed",
            ...(origin && { origin }),
            toService,
            toAccount,
            targetName,
            reason: "missing",
        };
    }

    if (obj.type === "squadInvite") {
        const toService = nonEmptyString(obj.toService, 32);
        const inviteKey = nonEmptyString(obj.inviteKey, 64);
        const fromAccount = nonEmptyString(obj.fromAccount, 128);
        const fromName = optionalNameString(obj.fromName);
        const toAccount = nonEmptyString(obj.toAccount, 128);
        const toName = optionalNameString(obj.toName);
        const code = obj.code === null ? null : nonEmptyString(obj.code, 16);
        if (
            !toService || !inviteKey || !fromAccount || fromName === null || !toAccount || toName === null ||
            (obj.code !== null && code === null) ||
            typeof obj.fromZone !== "string" || !COOP_ZONES.has(obj.fromZone) ||
            typeof obj.members !== "number" || !Number.isInteger(obj.members) || obj.members < 1 || obj.members > SQUAD.size ||
            typeof obj.until !== "number" || !Number.isFinite(obj.until)
        ) {
            return null;
        }
        return {
            type: "squadInvite",
            ...(origin && { origin }),
            toService,
            inviteKey,
            fromAccount,
            fromName,
            fromZone: obj.fromZone as SquadZone,
            code,
            members: obj.members,
            toAccount,
            toName,
            until: obj.until,
        };
    }

    if (obj.type === "squadInviteReply") {
        const toService = nonEmptyString(obj.toService, 32);
        const inviteKey = nonEmptyString(obj.inviteKey, 64);
        const fromAccount = nonEmptyString(obj.fromAccount, 128);
        const toAccount = nonEmptyString(obj.toAccount, 128);
        const toName = optionalNameString(obj.toName);
        if (
            !toService || !inviteKey || !fromAccount || !toAccount || toName === null ||
            typeof obj.outcome !== "string" || !INVITE_OUTCOMES.has(obj.outcome)
        ) {
            return null;
        }
        return {
            type: "squadInviteReply",
            ...(origin && { origin }),
            toService,
            inviteKey,
            fromAccount,
            toAccount,
            toName,
            outcome: obj.outcome as SquadInviteOutcome,
        };
    }

    if (obj.type === "squadInviteCancel") {
        const toService = nonEmptyString(obj.toService, 32);
        const inviteKey = nonEmptyString(obj.inviteKey, 64);
        const toAccount = nonEmptyString(obj.toAccount, 128);
        if (!toService || !inviteKey || !toAccount) return null;
        return {
            type: "squadInviteCancel",
            ...(origin && { origin }),
            toService,
            inviteKey,
            toAccount,
        };
    }

    if (obj.type === "craft") {
        if (
            typeof obj.name !== "string" ||
            typeof obj.kind !== "string" ||
            !Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, obj.kind) ||
            obj.rarity !== 7 ||
            typeof obj.count !== "number" ||
            !Number.isSafeInteger(obj.count) ||
            obj.count < 1
        ) {
            return null;
        }
        return {
            type: "craft",
            ...(origin && { origin }),
            name: obj.name,
            kind: obj.kind as WeaponId,
            rarity: 7,
            count: obj.count,
        };
    }

    // Accept both tagged "super" rows and legacy pre-union SuperEvent rows without `type`.
    if (obj.type === "super" || obj.type === undefined) {
        if (obj.event !== "appeared" && obj.event !== "destroyed" && obj.event !== "left") return null;
        if (typeof obj.kind !== "string" || !Object.prototype.hasOwnProperty.call(EXPEDITION.species, obj.kind)) return null;
        if (typeof obj.rarity !== "number" || !Number.isInteger(obj.rarity) || obj.rarity < 0 || obj.rarity > 7) return null;
        if (typeof obj.zone !== "string" || !ENABLED_ZONES.has(obj.zone)) return null;
        let names: string[] | undefined;
        if (obj.names !== undefined) {
            if (!Array.isArray(obj.names) || !obj.names.every((n): n is string => typeof n === "string")) return null;
            names = obj.names;
        }
        const keepCoords = obj.event !== "destroyed" && typeof obj.x === "number" && Number.isFinite(obj.x) && typeof obj.y === "number" && Number.isFinite(obj.y);
        return {
            type: "super",
            ...(origin && { origin }),
            event: obj.event,
            kind: obj.kind as Species,
            rarity: obj.rarity,
            zone: obj.zone as ZoneId,
            ...(keepCoords && { x: obj.x as number, y: obj.y as number }),
            ...(names !== undefined && { names }),
        };
    }

    return null;
}
