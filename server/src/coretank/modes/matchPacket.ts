/*
    CoreTank - Binary encoder for S->C MatchState (0x0F) and 3v3 MVP comparator.
    Licensed under AGPL-3.0-or-later.
*/

import {
    MATCH_PLAYER_FLAG_ALIVE,
    MATCH_PLAYER_FLAG_DISCONNECTED,
    MATCH_PLAYER_FLAG_MVP,
    MATCH_PLAYER_FLAG_SELF,
    SERVER_NOTIFICATION_IDS,
    type MatchStateSnapshot,
} from "../../../../shared/src";
import Writer from "../../Coder/Writer";
import { ClientBound } from "../../Const/Enums";

export interface MvpCandidate {
    readonly kills: number;
    readonly damage: number;
    readonly assists: number;
    readonly joinedSeq: number;
}

/**
 * Deterministic MVP ordering (docs/plan/05-modes.md):
 *   1. More kills
 *   2. More damage dealt to enemy player tanks (rounded integer matching UI display)
 *   3. More assists
 *   4. Earlier room join sequence (preserved across disconnect/reconnect)
 * Returns negative if `a` ranks ahead of `b`.
 */
export function compareMvpCandidates(a: MvpCandidate, b: MvpCandidate): number {
    if (a.kills !== b.kills) return b.kills - a.kills;
    const dmgA = Math.round(a.damage);
    const dmgB = Math.round(b.damage);
    if (dmgA !== dmgB) return dmgB - dmgA;
    if (a.assists !== b.assists) return b.assists - a.assists;
    return a.joinedSeq - b.joinedSeq;
}

/** Returns the index of the MVP candidate in `list`, or -1 when empty. */
export function pickMvpIndex(list: readonly MvpCandidate[]): number {
    if (list.length === 0) return -1;
    let bestIdx = 0;
    for (let i = 1; i < list.length; i++) {
        if (compareMvpCandidates(list[i], list[bestIdx]) < 0) {
            bestIdx = i;
        }
    }
    return bestIdx;
}

/** Encode S->C MatchState (0x0F) binary packet. */
export function encodeMatchStatePacket(snapshot: MatchStateSnapshot): Uint8Array {
    const w = new Writer();
    w.u8(ClientBound.MatchState)
        .u8(snapshot.phase)
        .vu(Math.max(0, Math.round(snapshot.remainingMs)))
        .vu(Math.max(0, Math.round(snapshot.blueScore)))
        .vu(Math.max(0, Math.round(snapshot.redScore)))
        .vu(Math.max(0, Math.round(snapshot.targetKills)))
        .u8(snapshot.winner)
        .u8(snapshot.endReason)
        .u8(Math.max(0, Math.min(255, snapshot.onlineCount)))
        .u8(Math.max(0, Math.min(255, snapshot.maxPlayers)))
        .u8(snapshot.selfTeam)
        .vu(Math.max(0, Math.round(snapshot.selfRespawnRemainingMs)))
        .u8(snapshot.forfeitTeam)
        .vu(Math.max(0, Math.round(snapshot.forfeitRemainingMs)));

    const count = Math.min(255, snapshot.players.length);
    w.u8(count);
    for (let i = 0; i < count; i++) {
        const p = snapshot.players[i];
        let flags = 0;
        if (p.isSelf) flags |= MATCH_PLAYER_FLAG_SELF;
        if (p.isMvp) flags |= MATCH_PLAYER_FLAG_MVP;
        if (p.isAlive) flags |= MATCH_PLAYER_FLAG_ALIVE;
        if (p.isDisconnected) flags |= MATCH_PLAYER_FLAG_DISCONNECTED;
        w.u8(p.team)
            .u8(flags)
            .stringNT(p.name)
            .vu(Math.max(0, Math.round(p.kills)))
            .vu(Math.max(0, Math.round(p.assists)))
            .vu(Math.max(0, Math.round(p.deaths)))
            .vu(Math.max(0, Math.round(p.damage)))
            .vi(Math.trunc(p.buildId));
    }
    return w.write();
}

/** Encode localized AFK kick notification packet sent right before closing with code 4001. */
export function encodeAfkKickNotification(): Uint8Array {
    const w = new Writer();
    w.u8(ClientBound.Notification)
        .stringNT("{}")
        .u32(0xffa726)
        .float(6000)
        .stringNT(SERVER_NOTIFICATION_IDS.AFK_KICK);
    return w.write();
}
