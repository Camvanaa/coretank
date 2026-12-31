import { ChatKind } from "../../../shared/src";
import { EXPEDITION, type Species } from "../../../shared/src/catalog/expedition";
import { WEAPON_BY_ID, type WeaponId } from "../../../shared/src/catalog/weapons";
import type { SuperMobEvent } from "../../../shared/src/expedition";
import type { ZoneId } from "../../../shared/src/layeredMap";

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

export type WorldBusEvent = WorldSuperEvent | WorldCraftEvent | WorldChatEvent;

const ENABLED_ZONES: ReadonlySet<string> = new Set(EXPEDITION.enabled);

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
