import {
    CHAT_MAX_CODE_POINTS,
    ChatChannel,
    ChatFlags,
    ChatKind,
    SERVER_NOTIFICATION_IDS,
    type Chat,
    type ChatMessage,
    type ChatPeersPayload,
    type PublicChat,
} from "../../../shared/src";
import type Client from "../Client";
import Reader from "../Coder/Reader";
import Writer from "../Coder/Writer";
import { ClientBound, ServerBound } from "../Const/Enums";
import type GameServer from "../Game";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { SQUAD } from "../../../shared/src/squad";

type SquadLine = PublicChat & { name: string; to: string[] };

export function sanitizeChatText(raw: string): string {
    const cleaned = raw.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, "").trim();
    return Array.from(cleaned).slice(0, CHAT_MAX_CODE_POINTS).join("").trimEnd();
}

export function sanitizeTargetName(raw: string): string {
    const cleaned = raw.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, "").trim();
    return cleaned.length > 0 && cleaned.length <= 16 ? cleaned : "";
}

export function clientChatName(client: Client): string {
    return client.camera?.cameraData.player?.nameData?.name ?? client.lastSpawnName;
}

export function decodeChatPacket(data: Uint8Array): Chat | null {
    const r = new Reader(data);
    if (r.u8() !== ServerBound.Chat || data.length < 4) return null;
    const channel = r.u8();
    if (channel === ChatChannel.Whisper) {
        const kind = r.u8();
        if (kind !== ChatKind.Text || data.length < 5 || data[data.length - 1] !== 0) return null;
        const target = r.stringNT();
        // Must have a separate NUL-terminated text body after target.
        if (r.at >= data.length) return null;
        const text = r.string(data.length - r.at - 1);
        return { channel, kind, target, text };
    }
    if (channel !== ChatChannel.Room && channel !== ChatChannel.Squad && channel !== ChatChannel.World) return null;
    const kind = r.u8();
    if (kind === ChatKind.Phrase && data.length === 4) return { channel, kind, phraseId: r.u8() };
    if (kind !== ChatKind.Text || data[data.length - 1] !== 0) return null;
    // Read through the final terminator so validation can strip embedded NULs without losing the suffix.
    return { channel, kind, text: r.string(data.length - r.at - 1) };
}

/** The returned view must be sent before the next write. */
export function encodeChatMessagePacket(message: ChatMessage): Uint8Array {
    const w = new Writer();
    w.u8(ClientBound.ChatMessage).u8(message.channel).stringNT(message.name)
        .u8(message.flags ?? ChatFlags.None).u32(message.anchor).u8(message.kind);
    if (message.kind === ChatKind.Text) w.stringNT(message.text);
    else w.u8(message.phraseId);
    return w.write();
}

export function notifyWhisperResult(client: Client, result: "missing" | "ambiguous" | "self", name: string): void {
    if (!client.ws || client.terminated) return;
    client.notify(JSON.stringify({ result, name }), 0xff6666, 0, SERVER_NOTIFICATION_IDS.WHISPER_RESULT);
}

const TOKEN_MS = 1500;
const CAPACITY_MS = 3 * TOKEN_MS;
const WORLD_COOLDOWN_MS = 5000;
// Process-wide: switching rooms or connecting with a new session must not clear a mute or world cooldown.
const mutedUntil = new Map<string, number>();

interface WorldCooldown {
    lastSentAt: number;
    warnedClient?: Client;
}

const worldCooldownByAccount = new Map<string, WorldCooldown>();
const worldCooldownByClient = new WeakMap<Client, WorldCooldown>();

export type WorldChatPublisher = (sender: Client, content: PublicChat, name: string) => void;
export type WhisperPublisher = (sender: Client, target: string, text: string, senderName: string) => void;
export type ChatPeersProvider = (client: Client) => ChatPeersPayload;

let worldChatPublisher: WorldChatPublisher | null = null;
let whisperPublisher: WhisperPublisher | null = null;
let chatPeersProvider: ChatPeersProvider | null = null;

export function setWorldChatPublisher(fn: WorldChatPublisher | null): void {
    worldChatPublisher = fn;
}

export function setWhisperPublisher(fn: WhisperPublisher | null): void {
    whisperPublisher = fn;
}

export function setChatPeersProvider(fn: ChatPeersProvider | null): void {
    chatPeersProvider = fn;
}

interface Bucket {
    creditMs: number;
    updatedAt: number;
    warned: boolean;
}

export class RoomChat {
    public clock = Date.now;
    public relaySquad?: (line: string) => void;
    private readonly buckets = new WeakMap<Client, Bucket>();

    public constructor(private readonly game: GameServer) {}

    private get coOp() {
        return EXPEDITION.enabled.some(id => this.game.gamemode === `expedition/${id}` && !EXPEDITION.solo.includes(id));
    }

    public hasClient(client: Client): boolean {
        return this.buckets.has(client);
    }

    /** Already moderated at the source. Entity ids and chat bubbles stay in that zone. */
    public receiveSquad(line: unknown): void {
        if (!this.coOp || typeof line !== "string") return;
        let message: SquadLine;
        try { message = JSON.parse(line); } catch { return; }
        if (!message || message.channel !== ChatChannel.Squad || typeof message.name !== "string" ||
            !Array.isArray(message.to) || message.to.length >= SQUAD.size) return;
        if (message.kind === ChatKind.Text ? typeof message.text !== "string" :
            message.kind !== ChatKind.Phrase || !Number.isInteger(message.phraseId)) return;
        for (const client of this.game.clients) {
            if (!client.ws || client.terminated || !this.buckets.has(client) || !message.to.includes(client.accountId)) continue;
            client.send(encodeChatMessagePacket({ ...message, anchor: 0 }));
        }
    }

    public onSpawn(client: Client): void {
        // A name can be empty or restored on reconnect. Only a real spawn enables chat.
        if (!this.buckets.has(client)) {
            this.buckets.set(client, { creditMs: CAPACITY_MS, updatedAt: this.clock(), warned: false });
        }
        if (client.login > 0 && client.accounts) {
            try { client.accounts.setAdmissionPlayer(client.login, clientChatName(client), true); }
            catch { /* Ignore transient DB errors on spawn presence update. */ }
        }
    }

    public sendPeers(client: Client): void {
        if (!client.camera || !client.ws || client.terminated || !this.buckets.has(client)) return;
        const payload = chatPeersProvider ? chatPeersProvider(client) : this.localPeers(client);
        client.send(new Writer().u8(ClientBound.ChatPeers).stringNT(JSON.stringify(payload)).write());
    }

    private localPeers(sender: Client): ChatPeersPayload {
        const seen = new Set<string>();
        const room: string[] = [];
        for (const client of this.game.clients) {
            if (client === sender || (sender.accountId && client.accountId === sender.accountId)) continue;
            if (!client.camera || !client.ws || client.terminated || !this.buckets.has(client)) continue;
            const name = clientChatName(client);
            if (name && !seen.has(name)) {
                seen.add(name);
                room.push(name);
            }
        }
        return { room, other: [] };
    }

    public moderate(target: string, minutes: number | null) {
        const id = SERVER_NOTIFICATION_IDS.CHAT_MUTE_RESULT;
        const now = this.clock();
        for (const [ip, until] of mutedUntil) if (until <= now) mutedUntil.delete(ip);
        if (!target || (minutes !== null && (!Number.isSafeInteger(minutes * 60000) || minutes <= 0))) {
            return { id, params: { result: "usage" } };
        }
        const numeric = /^\d+$/.test(target);
        for (const client of this.game.clients) {
            if (!client.camera || !client.ws || client.terminated || !this.buckets.has(client)) continue;
            const tank = client.camera.cameraData.player;
            const name = tank?.nameData?.name ?? client.lastSpawnName;
            if (numeric ? tank?.id !== Number(target) : name !== target) continue;
            const ip = client.ws.getUserData().ipAddress;
            if (minutes === null) mutedUntil.delete(ip);
            else mutedUntil.set(ip, now + minutes * 60000);
            return { id, params: { result: minutes === null ? "unmuted" : "muted", name, minutes } };
        }
        return { id, params: { result: "missing" } };
    }

    private consume(sender: Client, bucket: Bucket): boolean {
        const now = this.clock();
        bucket.creditMs = Math.min(CAPACITY_MS, bucket.creditMs + Math.max(0, now - bucket.updatedAt));
        bucket.updatedAt = now;
        if (bucket.creditMs < TOKEN_MS) {
            if (!bucket.warned) sender.notify("{}", 0xff4444, 3000, SERVER_NOTIFICATION_IDS.CHAT_RATE_LIMIT);
            bucket.warned = true;
            return false;
        }
        bucket.creditMs -= TOKEN_MS;
        bucket.warned = false;
        return true;
    }

    private getWorldCooldown(sender: Client): WorldCooldown | undefined {
        return sender.accountId ? worldCooldownByAccount.get(sender.accountId) : worldCooldownByClient.get(sender);
    }

    private setWorldCooldown(sender: Client, now: number): void {
        const entry: WorldCooldown = { lastSentAt: now };
        if (sender.accountId) {
            if (worldCooldownByAccount.size > 512) {
                for (const [id, item] of worldCooldownByAccount) {
                    if (now - item.lastSentAt >= WORLD_COOLDOWN_MS) worldCooldownByAccount.delete(id);
                }
            }
            worldCooldownByAccount.set(sender.accountId, entry);
        } else {
            worldCooldownByClient.set(sender, entry);
        }
    }

    private whisperInRoom(sender: Client, target: string, text: string, senderName: string): void {
        const matches: Client[] = [];
        for (const client of this.game.clients) {
            if (client === sender || (sender.accountId && client.accountId === sender.accountId)) continue;
            if (!client.camera || !client.ws || client.terminated || !this.buckets.has(client)) continue;
            if (clientChatName(client) === target) matches.push(client);
        }
        if (matches.length > 1) return notifyWhisperResult(sender, "ambiguous", target);
        if (matches.length === 0) {
            return notifyWhisperResult(sender, target === senderName ? "self" : "missing", target);
        }
        const recipient = matches[0];
        const recipientName = clientChatName(recipient);
        recipient.send(encodeChatMessagePacket({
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
            name: recipientName,
            anchor: 0,
            flags: ChatFlags.Outgoing,
            text,
        }));
    }

    public receive(sender: Client, data: Uint8Array): void {
        const bucket = this.buckets.get(sender);
        if (!sender.camera || !sender.ws || !bucket) return;
        const chat = decodeChatPacket(data);
        if (!chat) return;
        const ip = sender.ws.getUserData().ipAddress;
        const checkMute = (): boolean => {
            const until = mutedUntil.get(ip);
            if (until !== undefined) {
                const minutes = Math.ceil((until - this.clock()) / 60000);
                if (minutes > 0) {
                    sender.notify(JSON.stringify({ minutes }), 0xff4444, 3000, SERVER_NOTIFICATION_IDS.CHAT_MUTED);
                    return true;
                }
                mutedUntil.delete(ip);
            }
            return false;
        };

        if (chat.channel === ChatChannel.Whisper) {
            const target = sanitizeTargetName(chat.target);
            const text = sanitizeChatText(chat.text);
            if (!target || !text) return;
            if (checkMute()) return;
            if (!this.consume(sender, bucket)) return;
            const senderName = clientChatName(sender);
            if (whisperPublisher) whisperPublisher(sender, target, text, senderName);
            else this.whisperInRoom(sender, target, text, senderName);
            return;
        }

        const { channel } = chat;
        if (channel === ChatChannel.Squad && !this.coOp) return;
        let content: PublicChat;
        if (chat.kind === ChatKind.Text) {
            const text = sanitizeChatText(chat.text);
            if (!text) return;
            content = { channel, kind: chat.kind, text };
        } else {
            if (chat.phraseId < 1 || chat.phraseId > 8) return;
            content = { ...chat, channel };
        }
        if (checkMute()) return;
        if (channel === ChatChannel.World) {
            const now = this.clock();
            const cooldown = this.getWorldCooldown(sender);
            // Check world cooldown before the shared bucket so world throttling never spends normal chat quota.
            if (cooldown && now >= cooldown.lastSentAt && now - cooldown.lastSentAt < WORLD_COOLDOWN_MS) {
                if (cooldown.warnedClient !== sender) {
                    sender.notify("{}", 0xff4444, 3000, SERVER_NOTIFICATION_IDS.CHAT_RATE_LIMIT);
                    cooldown.warnedClient = sender;
                }
                return;
            }
            if (!this.consume(sender, bucket)) return;
            this.setWorldCooldown(sender, now);
            const name = clientChatName(sender);
            worldChatPublisher?.(sender, content, name);
            return;
        }
        if (!this.consume(sender, bucket)) return;
        let members: Set<string> | undefined;
        if (channel === ChatChannel.Squad) {
            try {
                const squad = sender.accounts?.squads.members(sender.accountId);
                if (!squad) return;
                members = new Set(squad.members.map(m => m.id));
            } catch { return; }
        }
        const name = clientChatName(sender);
        for (const client of this.game.clients) {
            if (!client.camera || !client.ws || client.terminated) continue;
            if (members && (!this.buckets.has(client) || !members.delete(client.accountId))) continue;
            const anchor = client.camera.chatAnchor(sender.camera.cameraData.player);
            client.send(encodeChatMessagePacket({ ...content, name, anchor }));
        }
        if (members?.size) this.relaySquad?.(JSON.stringify({ ...content, name, to: [...members] } satisfies SquadLine));
    }
}
