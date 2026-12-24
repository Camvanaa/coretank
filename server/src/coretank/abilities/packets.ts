import {
    ABILITY_CORE_INDEX_NONE,
    CORE_INDEX_BY_ID,
    type TetherKindValue,
} from "../../../../shared/src";
import Writer from "../../Coder/Writer";
import { ClientBound } from "../../Const/Enums";
import type { AbilityWireState, VisualEventData } from "./types";

/**
 * Encode S->C AbilityState (0x0C):
 *   u8  header = 0x0C
 *   u8  coreIndex (0..11 or 255 = none)
 *   u8  activePhase
 *   u8  activeFlags
 *   vu  cooldownRemainingMs
 *   vu  cooldownTotalMs
 *   u8  charges
 *   u8  maxCharges
 *   vu  activeRemainingMs
 *   vu  activeTotalMs
 *   vu  holdProgressPermille (0..1000)
 *   vu  holdMaxMs
 *   u8  passiveStatus
 *   u8  passiveFlags
 *   vu  passiveCooldownRemainingMs
 *   vu  passiveCooldownTotalMs
 *   u8  passiveCharges
 *   u8  passiveMaxCharges
 *   u8  passiveTriggerCount
 */
export function encodeAbilityStatePacket(state: AbilityWireState): Uint8Array {
    const coreIndex = state.coreId !== null ? (CORE_INDEX_BY_ID[state.coreId] ?? ABILITY_CORE_INDEX_NONE) : ABILITY_CORE_INDEX_NONE;
    const w = new Writer();
    w.u8(ClientBound.AbilityState);
    w.u8(coreIndex);
    w.u8(state.activePhase);
    w.u8(state.activeFlags);
    w.vu(Math.max(0, Math.round(state.cooldownRemainingMs)));
    w.vu(Math.max(0, Math.round(state.cooldownTotalMs)));
    w.u8(Math.max(0, Math.min(255, Math.floor(state.charges))));
    w.u8(Math.max(0, Math.min(255, Math.floor(state.maxCharges))));
    w.vu(Math.max(0, Math.round(state.activeRemainingMs)));
    w.vu(Math.max(0, Math.round(state.activeTotalMs)));
    w.vu(Math.max(0, Math.min(1000, Math.round(state.holdProgressPermille))));
    w.vu(Math.max(0, Math.round(state.holdMaxMs)));
    w.u8(state.passiveStatus);
    w.u8(state.passiveFlags);
    w.vu(Math.max(0, Math.round(state.passiveCooldownRemainingMs)));
    w.vu(Math.max(0, Math.round(state.passiveCooldownTotalMs)));
    w.u8(Math.max(0, Math.min(255, Math.floor(state.passiveCharges))));
    w.u8(Math.max(0, Math.min(255, Math.floor(state.passiveMaxCharges))));
    w.u8(state.passiveTriggerCount & 0xff);
    return w.write();
}

/**
 * Encode S->C VisualEvent (0x10):
 *   u8    header = 0x10
 *   u8    kind (1=BlastRing, 2=HealPulse, 3=BlinkFlash, 4=LandingMark, 5=ShellBurst, 6=Arc, 7=GravityField, 8=LaserBeam, 9=PrismBeam, 10=PrismWarning)
 *   float x
 *   float y
 *   float radius
 *   u32   color (0xRRGGBB)
 *   vu    durationMs
 *   float x and y of the far end, for Arc, LaserBeam, PrismBeam and PrismWarning only
 */
export function encodeVisualEventPacket(event: VisualEventData): Uint8Array {
    const w = new Writer();
    w.u8(ClientBound.VisualEvent);
    w.u8(event.kind);
    w.float(event.x);
    w.float(event.y);
    w.float(Math.max(0, event.radius));
    w.u32(event.color >>> 0);
    w.vu(Math.max(1, Math.round(event.durationMs)));
    if (event.to) {
        w.float(event.to.x);
        w.float(event.to.y);
    }
    return w.write();
}

export interface WireTetherEntry {
    readonly kind: TetherKindValue;
    readonly source: { readonly id: number; readonly hash: number };
    readonly target: { readonly id: number; readonly hash: number };
    readonly color: number;
}

/**
 * Encode S->C TetherState (0x11) — change-only per-viewer snapshot of visible persistent beams:
 *   u8  header = 0x11
 *   vu  count
 *   repeat count:
 *     u8    kind (1=LeechRepulse)
 *     entid source
 *     entid target
 *     u32   color (0xRRGGBB)
 */
export function encodeTetherStatePacket(tethers: readonly WireTetherEntry[]): Uint8Array {
    const w = new Writer();
    w.u8(ClientBound.TetherState);
    w.vu(tethers.length);
    for (let i = 0; i < tethers.length; i++) {
        const t = tethers[i];
        w.u8(t.kind);
        w.entid(t.source);
        w.entid(t.target);
        w.u32(t.color >>> 0);
    }
    return w.write();
}
