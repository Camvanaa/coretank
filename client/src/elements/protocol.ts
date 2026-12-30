import type { WorldState } from "../protocol/state";
import { isElement, isReaction } from "./catalog";
import {
    CRYSTAL_SHIELD_STEPS,
    ELEMENT_STATUS_MASK,
    type ElementShieldState,
    type EntityPosSnapshot,
} from "./state";

/**
 * S->C Elemental status & instant reaction packet opcode (0x24, paired with client/src/protocol/constants.ts 0x00..0x23).
 * Wire layout: u8 0x24 + stringNT JSON array of
 *   [entityId: number, auras: Element[], reactions: Reaction[], statusFlags?: number, shield?: [Element, number]].
 */
export const CLIENT_BOUND_ELEMENTS = 0x24;

let elemReducedMql: MediaQueryList | null | undefined;

function isReducedMotionSafe(): boolean {
    if (typeof document !== "undefined" && document.documentElement?.dataset.motion === "off") return true;
    if (elemReducedMql === undefined) {
        elemReducedMql =
            typeof window !== "undefined" && typeof window.matchMedia === "function"
                ? window.matchMedia("(prefers-reduced-motion: reduce)")
                : null;
    }
    return elemReducedMql ? elemReducedMql.matches : false;
}

function captureEntityPos(state: WorldState, entityKey: number): EntityPosSnapshot | null {
    const ent = state.entities.get(entityKey);
    if (!ent) return null;
    const hasWorld = ent.transformStamp >= 0;
    const x = hasWorld ? ent.worldX : ent.x;
    const y = hasWorld ? ent.worldY : ent.y;
    const baseSize = ent.renderSize > 0 ? ent.renderSize : ent.size > 0 ? ent.size : 50;
    const radius = ent.sides >= 3 ? baseSize * Math.SQRT2 : baseSize;
    return { x, y, radius };
}

/**
 * Decodes and applies the JSON payload of a 0x24 element packet onto `state.elements`.
 * Returns the number of valid entity entries applied. Never throws on malformed data.
 */
export function decodeElementPacket(rawJson: string, state: WorldState, now: number, calm = isReducedMotionSafe()): number {
    if (!rawJson) return 0;
    let parsed: unknown;
    try {
        parsed = JSON.parse(rawJson);
    } catch {
        return 0;
    }
    if (!Array.isArray(parsed)) return 0;

    const selfKey = state.camera?.playerKey ?? 0;
    let applied = 0;
    for (let i = 0; i < parsed.length; i++) {
        const entry = parsed[i];
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const entityKey = entry[0];
        const auras = entry[1];
        const reactions = entry[2];
        const rawFlags = entry[3];
        const rawShield = entry[4];
        if (typeof entityKey !== "number" || !Number.isFinite(entityKey) || entityKey <= 0) continue;
        if (!Array.isArray(auras)) continue;

        const statusFlags =
            typeof rawFlags === "number" && Number.isFinite(rawFlags)
                ? (rawFlags | 0) & ELEMENT_STATUS_MASK
                : 0;
        let shield: ElementShieldState | null = null;
        if (
            Array.isArray(rawShield) &&
            rawShield.length >= 2 &&
            isElement(rawShield[0]) &&
            typeof rawShield[1] === "number" &&
            Number.isFinite(rawShield[1])
        ) {
            const level = Math.max(0, Math.min(CRYSTAL_SHIELD_STEPS, Math.round(rawShield[1])));
            if (level > 0) shield = { element: rawShield[0], level };
        }

        state.elements.setEntityState(entityKey, auras, statusFlags, shield, now);

        if (Array.isArray(reactions) && reactions.length > 0) {
            const livePos = captureEntityPos(state, entityKey);
            const fallbackPos = livePos ? null : state.elements.getRecentDeletedPos(entityKey, now);
            const pos = livePos ?? fallbackPos;
            const detached = livePos === null && fallbackPos !== null;
            const isSelf = selfKey !== 0 && entityKey === selfKey;
            for (let j = 0; j < reactions.length; j++) {
                const reaction = reactions[j];
                if (isReaction(reaction)) {
                    state.elements.pushReaction(entityKey, reaction, now, pos, calm, detached, isSelf);
                }
            }
        }
        applied++;
    }
    return applied;
}
