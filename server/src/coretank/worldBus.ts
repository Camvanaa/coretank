import { randomBytes } from "node:crypto";
import { ChatChannel, ChatKind, type Chat } from "../../../shared/src";
import type { SuperCraftEvent, SuperEvent, SuperMobEvent } from "../../../shared/src/expedition";
import type Client from "../Client";
import Writer from "../Coder/Writer";
import { ClientBound } from "../Const/Enums";
import GameServer from "../Game";
import type { AccountStore } from "../accounts/store";
import type { WorldChatEvent } from "../accounts/worldEvents";
import { Fields } from "../expedition/Fields";
import { encodeChatMessagePacket, setWorldChatPublisher } from "./chat";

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

/**
 * Cross-process world event bus backed by `super_events`.
 * Each process owns one instance with a unique `origin` to avoid echoing its own writes.
 */
export class WorldEventBus {
    public readonly origin = randomBytes(8).toString("hex");
    private lastId: number;

    public constructor(private readonly accounts: AccountStore) {
        this.lastId = accounts.latestSuperEvent();
    }

    public install(): void {
        setWorldChatPublisher((sender, content, name) => this.publishWorldChat(sender, content, name));
    }

    public publishWorldChat(sender: Client, content: Chat, name: string): void {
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
