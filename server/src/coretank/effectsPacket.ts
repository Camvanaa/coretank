import {
    EFFECTS_PACKET_FLAG_ENTITY_MASKS,
    EFFECTS_PACKET_FLAG_IMMUNE_EVENTS,
    EFFECTS_PACKET_FLAG_POISON_PENDING,
    EFFECTS_PACKET_FLAG_LOCKED_HEALTH,
    EFFECTS_PACKET_FLAG_CRACKS,
    EFFECTS_PACKET_FLAG_SELF_DETAILS,
    EFFECT_INDEX_BY_ID,
    type EffectId,
} from "../../../shared/src";
import Writer from "../Coder/Writer";
import { ClientBound } from "../Const/Enums";
import type { SelfEffectWireDetail } from "./effects";

export interface WireEntityRef {
    readonly id: number;
    readonly hash: number;
}

export interface EntityMaskUpdate {
    readonly entity: WireEntityRef;
    readonly mask: number;
}

export interface WireImmuneEvent {
    readonly entity: WireEntityRef;
    readonly effectId: EffectId;
}

export interface EntityPendingPoisonUpdate {
    readonly entity: WireEntityRef;
    /** Pending total poison damage quantized to tenths of HP (0 clears the entry). */
    readonly pendingTenths: number;
}

export interface EffectsPacketPayload {
    readonly cracks?: readonly CrackUpdate[];
    readonly entityMasks?: readonly EntityMaskUpdate[];
    readonly selfDetails?: readonly SelfEffectWireDetail[];
    readonly immuneEvents?: readonly WireImmuneEvent[];
    readonly pendingPoisons?: readonly EntityPendingPoisonUpdate[];
    readonly lockedHealth?: number;
}

export interface CrackUpdate {
    readonly entity: WireEntityRef;
    readonly stacks: number;
    readonly remainingMs: number;
}

/**
 * Encodes S->C Effects (0x0D) delta packet:
 *   u8 0x0D
 *   u8 flags (bit0=entityMasks, bit1=selfDetails, bit2=immuneEvents, bit3=pendingPoisons)
 *   [bit0]: vu count, repeat (entid, vu effectMask)
 *   [bit1]: vu count, repeat (u8 effectIndex, vu remainingMs, u8 stacks, u8 detailFlags)
 *   [bit2]: vu count, repeat (entid, u8 effectIndex)
 *   [bit3]: vu count, repeat (entid, vu pendingPoisonTenths)
 *   [bit4]: float lockedHealth (own tank, 0..1)
 *   [bit5]: vu count, repeat (entid, u8 stacks, vu remainingMs); cleared by the entity mask
 */
export function encodeEffectsPacket(payload: EffectsPacketPayload): Uint8Array | null {
    const masks = payload.entityMasks;
    const selfDetails = payload.selfDetails;
    const immunes = payload.immuneEvents;
    const pendingPoisons = payload.pendingPoisons;

    let flags = 0;
    if (masks && masks.length > 0) flags |= EFFECTS_PACKET_FLAG_ENTITY_MASKS;
    if (selfDetails !== undefined && selfDetails !== null) flags |= EFFECTS_PACKET_FLAG_SELF_DETAILS;
    if (immunes && immunes.length > 0) flags |= EFFECTS_PACKET_FLAG_IMMUNE_EVENTS;
    if (pendingPoisons && pendingPoisons.length > 0) flags |= EFFECTS_PACKET_FLAG_POISON_PENDING;
    if (payload.lockedHealth !== undefined) flags |= EFFECTS_PACKET_FLAG_LOCKED_HEALTH;
    if (payload.cracks?.length) flags |= EFFECTS_PACKET_FLAG_CRACKS;

    if (flags === 0) return null;

    const w = new Writer();
    w.u8(ClientBound.Effects).u8(flags);

    if ((flags & EFFECTS_PACKET_FLAG_ENTITY_MASKS) !== 0 && masks) {
        w.vu(masks.length);
        for (let i = 0; i < masks.length; i++) {
            w.entid(masks[i].entity).vu(masks[i].mask >>> 0);
        }
    }

    if ((flags & EFFECTS_PACKET_FLAG_SELF_DETAILS) !== 0 && selfDetails) {
        w.vu(selfDetails.length);
        for (let i = 0; i < selfDetails.length; i++) {
            const d = selfDetails[i];
            w.u8(d.effectIndex).vu(Math.max(0, Math.round(d.remainingMs))).u8(Math.min(255, Math.max(0, d.stacks))).u8(d.detailFlags);
        }
    }

    if ((flags & EFFECTS_PACKET_FLAG_IMMUNE_EVENTS) !== 0 && immunes) {
        w.vu(immunes.length);
        for (let i = 0; i < immunes.length; i++) {
            w.entid(immunes[i].entity).u8(EFFECT_INDEX_BY_ID[immunes[i].effectId]);
        }
    }

    if ((flags & EFFECTS_PACKET_FLAG_POISON_PENDING) !== 0 && pendingPoisons) {
        w.vu(pendingPoisons.length);
        for (let i = 0; i < pendingPoisons.length; i++) {
            w.entid(pendingPoisons[i].entity).vu(Math.max(0, Math.round(pendingPoisons[i].pendingTenths)));
        }
    }

    if (payload.lockedHealth !== undefined) w.float(payload.lockedHealth);
    if (payload.cracks?.length) {
        w.vu(payload.cracks.length);
        for (const entry of payload.cracks) w.entid(entry.entity).u8(entry.stacks).vu(entry.remainingMs);
    }
    return w.write();
}
