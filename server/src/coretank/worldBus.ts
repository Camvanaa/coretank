import { randomBytes } from "node:crypto";
import { ChatChannel, ChatFlags, ChatKind, type ChatPeersPayload, type PublicChat } from "../../../shared/src";
import type { SuperCraftEvent, SuperEvent, SuperMobEvent } from "../../../shared/src/expedition";
import type Client from "../Client";
import Writer from "../Coder/Writer";
import { ClientBound } from "../Const/Enums";
import GameServer from "../Game";
import type { AccountStore } from "../accounts/store";
import type {
    WorldChatEvent,
    WorldSquadInviteCancelEvent,
    WorldSquadInviteEvent,
    WorldSquadInviteReplyEvent,
    WorldWhisperEvent,
    WorldWhisperFailedEvent,
} from "../accounts/worldEvents";
import { Fields } from "../expedition/Fields";
import {
    clientChatName,
    encodeChatMessagePacket,
    notifyWhisperResult,
    setChatPeersProvider,
    setWhisperPublisher,
    setWorldChatPublisher,
} from "./chat";

function encodeSuperEventPacket(event: SuperEvent): Uint8Array {
    return new Writer().u8(ClientBound.SuperEvent).stringNT(JSON.stringify(event)).write(true);
}

function deliverToAllRooms(packet: Uint8Array): void {
    for (const game of GameServer.activeGames) {
        for (const client of game.clients) {
            if (client.camera && client.ws && !client.terminated) {
                client.send(packet);
            }
        }
    }
}

type WhisperTarget =
    | { readonly kind: "local"; readonly client: Client; readonly name: string }
    | { readonly kind: "remote"; readonly owner: string; readonly name: string; readonly service: string };

/**
 * Cross-process world event bus backed by `super_events`.
 * Each process owns one instance with a unique `origin` to avoid echoing its own writes.
 */
export class WorldEventBus {
    public readonly origin = randomBytes(8).toString("hex");
    private lastId: number;

    public constructor(
        private readonly accounts: AccountStore,
        public readonly service = "pvp",
    ) {
        this.lastId = accounts.latestSuperEvent();
    }

    public install(): void {
        setWorldChatPublisher((sender, content, name) => this.publishWorldChat(sender, content, name));
        setWhisperPublisher((sender, target, text, senderName) => this.publishWhisper(sender, target, text, senderName));
        setChatPeersProvider((client) => this.buildChatPeers(client));
    }

    private findLocalSpawnedByAccount(accountId: string): Client | undefined {
        if (!accountId) return undefined;
        for (const game of GameServer.activeGames) {
            for (const client of game.clients) {
                if (client.accountId === accountId && client.camera && client.ws && !client.terminated && game.chat.hasClient(client)) {
                    return client;
                }
            }
        }
        return undefined;
    }

    private findLocalZoneArena(serviceId: string): Fields | undefined {
        for (const game of GameServer.activeGames) {
            const arena = game.arena;
            if (arena instanceof Fields && !arena.isSpiral && game.gamemode === `expedition/${serviceId}`) {
                return arena;
            }
        }
        return undefined;
    }

    public hasLocalSpiralPlayer(accountId: string): boolean {
        if (!accountId) return false;
        for (const game of GameServer.activeGames) {
            const arena = game.arena;
            if (!(arena instanceof Fields) || !arena.isSpiral) continue;
            for (const client of game.clients) {
                if (client.accountId === accountId && !client.terminated) return true;
            }
        }
        return false;
    }

    public buildChatPeers(sender: Client): ChatPeersPayload {
        const roomSeen = new Set<string>();
        const room: string[] = [];
        for (const client of sender.game.clients) {
            if (client === sender || (sender.accountId && client.accountId === sender.accountId)) continue;
            if (!client.camera || !client.ws || client.terminated || !sender.game.chat.hasClient(client)) continue;
            const name = clientChatName(client);
            if (name && !roomSeen.has(name)) {
                roomSeen.add(name);
                room.push(name);
            }
        }
        const otherSeen = new Set<string>(roomSeen);
        const other: { name: string; zone: string }[] = [];
        for (const game of GameServer.activeGames) {
            if (game === sender.game) continue;
            const zone = game.gamemode.startsWith("expedition/") ? game.gamemode.slice("expedition/".length) : game.gamemode;
            for (const client of game.clients) {
                if (client === sender || (sender.accountId && client.accountId === sender.accountId)) continue;
                if (!client.camera || !client.ws || client.terminated || !game.chat.hasClient(client)) continue;
                const name = clientChatName(client);
                if (name && !otherSeen.has(name)) {
                    otherSeen.add(name);
                    other.push({ name, zone });
                }
            }
        }
        try {
            for (const row of this.accounts.listOnlinePlayers(sender.accountId, this.service)) {
                if (row.name && !otherSeen.has(row.name)) {
                    otherSeen.add(row.name);
                    other.push({ name: row.name, zone: row.service });
                }
            }
        } catch { /* Return local room peers if DB read fails transiently. */ }
        return { room, other };
    }

    private deliverWhisperTarget(sender: Client, senderName: string, target: WhisperTarget, text: string): void {
        if (target.kind === "local") {
            target.client.send(encodeChatMessagePacket({
                channel: ChatChannel.Whisper,
                kind: ChatKind.Text,
                name: senderName,
                anchor: 0,
                flags: ChatFlags.None,
                text,
            }));
            sender.send(encodeChatMessagePacket({
                channel: ChatChannel.Whisper,
                kind: ChatKind.Text,
                name: target.name,
                anchor: 0,
                flags: ChatFlags.Outgoing,
                text,
            }));
            return;
        }
        const record: WorldWhisperEvent = {
            type: "whisper",
            origin: this.origin,
            fromService: this.service,
            toService: target.service,
            fromAccount: sender.accountId,
            fromName: senderName,
            toAccount: target.owner,
            toName: target.name,
            text,
        };
        try {
            this.accounts.recordWorldEvent(record);
        } catch {
            // Never log whisper content.
            console.warn("Recording whisper failed");
            notifyWhisperResult(sender, "missing", target.name);
            return;
        }
        sender.send(encodeChatMessagePacket({
            channel: ChatChannel.Whisper,
            kind: ChatKind.Text,
            name: target.name,
            anchor: 0,
            flags: ChatFlags.Outgoing,
            text,
        }));
    }

    public publishWhisper(sender: Client, target: string, text: string, senderName: string): void {
        // Tier 1: Squad teammates (online & spawned).
        if (sender.accountId) {
            try {
                const squad = this.accounts.squads.members(sender.accountId);
                if (squad) {
                    const mateMatches: WhisperTarget[] = [];
                    for (const mate of squad.members) {
                        if (mate.id === sender.accountId) continue;
                        const local = this.findLocalSpawnedByAccount(mate.id);
                        if (local) {
                            const liveName = clientChatName(local);
                            if (liveName === target) mateMatches.push({ kind: "local", client: local, name: liveName });
                            continue;
                        }
                        const remote = this.accounts.findOnlinePlayerByOwner(mate.id);
                        if (remote && remote.service !== this.service && remote.name === target) {
                            mateMatches.push({ kind: "remote", owner: remote.owner, name: remote.name, service: remote.service });
                        }
                    }
                    if (mateMatches.length > 1) return notifyWhisperResult(sender, "ambiguous", target);
                    if (mateMatches.length === 1) return this.deliverWhisperTarget(sender, senderName, mateMatches[0], text);
                }
            } catch { /* Fall through to room lookup if squad read fails transiently. */ }
        }

        // Tier 2: Same room.
        const roomMatches: WhisperTarget[] = [];
        for (const client of sender.game.clients) {
            if (client === sender || (sender.accountId && client.accountId === sender.accountId)) continue;
            if (!client.camera || !client.ws || client.terminated || !sender.game.chat.hasClient(client)) continue;
            const liveName = clientChatName(client);
            if (liveName === target) roomMatches.push({ kind: "local", client, name: liveName });
        }
        if (roomMatches.length > 1) return notifyWhisperResult(sender, "ambiguous", target);
        if (roomMatches.length === 1) return this.deliverWhisperTarget(sender, senderName, roomMatches[0], text);

        // Tier 3: Other rooms in this process + other zones/processes.
        const seen = new Set<string>();
        const otherMatches: WhisperTarget[] = [];
        for (const game of GameServer.activeGames) {
            if (game === sender.game) continue;
            for (const client of game.clients) {
                if (client === sender || (sender.accountId && client.accountId === sender.accountId)) continue;
                if (!client.camera || !client.ws || client.terminated || !game.chat.hasClient(client)) continue;
                const liveName = clientChatName(client);
                if (liveName !== target) continue;
                if (client.accountId) {
                    if (seen.has(client.accountId)) continue;
                    seen.add(client.accountId);
                }
                otherMatches.push({ kind: "local", client, name: liveName });
            }
        }
        try {
            for (const row of this.accounts.findOnlinePlayersByName(target, sender.accountId, this.service)) {
                if (seen.has(row.owner)) continue;
                seen.add(row.owner);
                otherMatches.push({ kind: "remote", owner: row.owner, name: row.name, service: row.service });
            }
        } catch { /* Report missing if DB lookup fails. */ }
        if (otherMatches.length > 1) return notifyWhisperResult(sender, "ambiguous", target);
        if (otherMatches.length === 1) return this.deliverWhisperTarget(sender, senderName, otherMatches[0], text);

        notifyWhisperResult(sender, target === senderName ? "self" : "missing", target);
    }

    public publishSquadInvite(event: Omit<WorldSquadInviteEvent, "type" | "origin">): boolean {
        try {
            this.accounts.recordWorldEvent({ type: "squadInvite", origin: this.origin, ...event });
            return true;
        } catch (err) {
            console.warn("Recording squad invite failed", err);
            return false;
        }
    }

    public publishSquadInviteReply(event: Omit<WorldSquadInviteReplyEvent, "type" | "origin">): void {
        try {
            this.accounts.recordWorldEvent({ type: "squadInviteReply", origin: this.origin, ...event });
        } catch (err) {
            console.warn("Recording squad invite reply failed", err);
        }
    }

    public publishSquadInviteCancel(event: Omit<WorldSquadInviteCancelEvent, "type" | "origin">): void {
        try {
            this.accounts.recordWorldEvent({ type: "squadInviteCancel", origin: this.origin, ...event });
        } catch (err) {
            console.warn("Recording squad invite cancel failed", err);
        }
    }

    public publishWorldChat(sender: Client, content: PublicChat, name: string): void {
        const senderPlayer = sender.camera?.cameraData.player ?? null;
        let remotePacket: Uint8Array | null = null;
        for (const game of GameServer.activeGames) {
            if (game === sender.game) {
                for (const client of game.clients) {
                    if (!client.camera || !client.ws || client.terminated) continue;
                    const anchor = client.camera.chatAnchor(senderPlayer);
                    client.send(encodeChatMessagePacket({ ...content, channel: ChatChannel.World, name, anchor }));
                }
            } else {
                remotePacket ??= Buffer.from(encodeChatMessagePacket({ ...content, channel: ChatChannel.World, name, anchor: 0 }));
                for (const client of game.clients) {
                    if (client.camera && client.ws && !client.terminated) {
                        client.send(remotePacket);
                    }
                }
            }
        }
        const record: WorldChatEvent = content.kind === ChatKind.Text
            ? { type: "worldChat", origin: this.origin, name, kind: content.kind, text: content.text }
            : { type: "worldChat", origin: this.origin, name, kind: content.kind, phraseId: content.phraseId };
        try {
            this.accounts.recordWorldEvent(record);
        } catch (err) {
            console.warn("Recording world chat failed", err);
        }
    }

    /** Delivers a Super kill across all local rooms without coordinates, then records it for other processes. */
    public publishSuperDestroyed(news: SuperMobEvent): void {
        const wire: SuperMobEvent = {
            event: "destroyed",
            kind: news.kind,
            rarity: news.rarity,
            zone: news.zone,
            ...(news.names !== undefined && { names: news.names }),
        };
        deliverToAllRooms(encodeSuperEventPacket(wire));
        try {
            this.accounts.recordWorldEvent({ type: "super", origin: this.origin, ...wire });
        } catch (err) {
            console.warn("Recording Super event failed", err);
        }
    }

    /** Records an Expedition-only Super `appeared` or `left` event for other zone processes. */
    public recordSuperZoneEvent(news: SuperMobEvent): void {
        try {
            this.accounts.recordWorldEvent({ type: "super", origin: this.origin, ...news });
        } catch (err) {
            console.warn("Recording Super event failed", err);
        }
    }

    public poll(): void {
        let batch: ReturnType<AccountStore["readWorldEventsSince"]>;
        try {
            batch = this.accounts.readWorldEventsSince(this.lastId);
        } catch (err) {
            console.warn("Reading world events failed", err);
            return;
        }
        this.lastId = batch.lastId;
        for (const { event } of batch.events) {
            if (event.origin === this.origin) continue;
            if (event.type === "whisper") {
                if (event.toService !== this.service) continue;
                const recipient = this.findLocalSpawnedByAccount(event.toAccount);
                if (recipient) {
                    recipient.send(encodeChatMessagePacket({
                        channel: ChatChannel.Whisper,
                        kind: ChatKind.Text,
                        name: event.fromName,
                        anchor: 0,
                        flags: ChatFlags.None,
                        text: event.text,
                    }));
                } else {
                    const fail: WorldWhisperFailedEvent = {
                        type: "whisperFailed",
                        origin: this.origin,
                        toService: event.fromService,
                        toAccount: event.fromAccount,
                        targetName: event.toName,
                        reason: "missing",
                    };
                    try { this.accounts.recordWorldEvent(fail); }
                    catch { /* Best-effort bounce notification. */ }
                }
                continue;
            }
            if (event.type === "whisperFailed") {
                if (event.toService !== this.service) continue;
                const sender = this.findLocalSpawnedByAccount(event.toAccount);
                if (sender) notifyWhisperResult(sender, "missing", event.targetName);
                continue;
            }
            if (event.type === "squadInvite") {
                if (event.toService !== this.service) continue;
                const arena = this.findLocalZoneArena(this.service);
                if (arena) {
                    arena.receiveRemoteSquadInvite(event, this.hasLocalSpiralPlayer(event.toAccount));
                } else {
                    this.publishSquadInviteReply({
                        toService: event.fromZone,
                        inviteKey: event.inviteKey,
                        fromAccount: event.fromAccount,
                        toAccount: event.toAccount,
                        toName: event.toName,
                        outcome: "wrongMode",
                    });
                }
                continue;
            }
            if (event.type === "squadInviteReply") {
                if (event.toService !== this.service) continue;
                this.findLocalZoneArena(this.service)?.receiveRemoteSquadInviteReply(event);
                continue;
            }
            if (event.type === "squadInviteCancel") {
                if (event.toService !== this.service) continue;
                this.findLocalZoneArena(this.service)?.receiveRemoteSquadInviteCancel(event);
                continue;
            }
            if (event.type === "worldChat") {
                const packet = Buffer.from(encodeChatMessagePacket({
                    channel: ChatChannel.World,
                    name: event.name,
                    anchor: 0,
                    ...(event.kind === ChatKind.Text
                        ? { kind: event.kind, text: event.text }
                        : { kind: event.kind, phraseId: event.phraseId }),
                }));
                deliverToAllRooms(packet);
                continue;
            }
            if (event.type === "craft") {
                const wire: SuperCraftEvent = {
                    type: "craft",
                    name: event.name,
                    kind: event.kind,
                    rarity: 7,
                    count: event.count,
                };
                deliverToAllRooms(encodeSuperEventPacket(wire));
                continue;
            }
            if (event.event === "destroyed") {
                const wire: SuperMobEvent = {
                    event: "destroyed",
                    kind: event.kind,
                    rarity: event.rarity,
                    zone: event.zone,
                    ...(event.names !== undefined && { names: event.names }),
                };
                deliverToAllRooms(encodeSuperEventPacket(wire));
                continue;
            }
            // Appeared / left remain scoped to non-Spiral Expedition zones.
            const wire: SuperMobEvent = {
                event: event.event,
                kind: event.kind,
                rarity: event.rarity,
                zone: event.zone,
                ...(event.names !== undefined && { names: event.names }),
            };
            const packet = encodeSuperEventPacket(wire);
            for (const game of GameServer.activeGames) {
                const arena = game.arena;
                if (!(arena instanceof Fields) || arena.isSpiral || game.gamemode === `expedition/${event.zone}`) continue;
                for (const visitor of arena.visits.keys()) {
                    if (visitor.camera && visitor.ws && !visitor.terminated) {
                        visitor.send(packet);
                    }
                }
            }
        }
    }
}
