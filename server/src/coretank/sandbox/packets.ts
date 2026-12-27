import type {
    DamageMeterSnapshot,
    DamageNumberEvent,
    DummyDpsEntry,
} from "../../../../shared/src";
import Writer from "../../Coder/Writer";
import { ClientBound } from "../../Const/Enums";

/**
 * Encode S->C DamageNumbers (0x12): personal hit totals and rolling DPS for visible dummies.
 */
export function encodeDamageNumbersPacket(
    hits: readonly DamageNumberEvent[],
    dpsEntries: readonly DummyDpsEntry[]
): Uint8Array {
    const w = new Writer();
    w.u8(ClientBound.DamageNumbers);
    w.vu(hits.length);
    for (let i = 0; i < hits.length; i++) {
        const h = hits[i];
        w.u32(h.entityKey >>> 0);
        const amt = Math.abs(h.amount);
        w.float(h.crit ? -amt : amt);
        w.float(h.x);
        w.float(h.y);
    }
    w.vu(dpsEntries.length);
    for (let i = 0; i < dpsEntries.length; i++) {
        const d = dpsEntries[i];
        w.u32(d.entityKey >>> 0);
        w.float(d.dps);
    }
    return w.write();
}

/**
 * Encode S->C DamageMeter (0x13) — personal telemetry packet for Sandbox (`ct_meter`) and Fields training dummies.
 */
export function encodeDamageMeterPacket(snapshot: DamageMeterSnapshot): Uint8Array {
    const w = new Writer();
    w.u8(ClientBound.DamageMeter);
    w.u8(snapshot.active ? 1 : 0);
    if (!snapshot.active) {
        return w.write();
    }
    w.vu(Math.max(0, Math.round(snapshot.elapsedMs)));
    const flags = (snapshot.frozen ? 1 : 0) | ((snapshot.showHitRate ?? true) ? 2 : 0);
    w.u8(flags);
    const rawRarity = snapshot.targetRarity;
    w.u8(rawRarity !== undefined && rawRarity >= 0 && rawRarity <= 7 ? rawRarity : 255);
    const count = Math.min(255, snapshot.rows.length);
    w.u8(count);
    for (let i = 0; i < count; i++) {
        const row = snapshot.rows[i];
        w.u8(row.rowKind);
        w.u8(row.weaponIndex & 0xff);
        w.stringNT(row.refId);
        w.u8(row.rarity & 0xff);
        w.vi(row.mountDeg);
        w.float(row.damage);
        w.vu(Math.max(0, Math.floor(row.shotsFired)));
        w.vu(Math.max(0, Math.floor(row.shotsHit)));
        w.u8(row.hasHitRate ? 1 : 0);
    }
    return w.write();
}
