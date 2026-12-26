import { CHAT_MAX_CODE_POINTS, ChatChannel, ChatKind, SERVER_NOTIFICATION_IDS, type Chat, type ChatMessage } from "../../../shared/src";
import type Client from "../Client";
import Reader from "../Coder/Reader";
import Writer from "../Coder/Writer";
import { ClientBound, ServerBound } from "../Const/Enums";
import type GameServer from "../Game";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { SQUAD } from "../../../shared/src/squad";

type SquadLine = Chat & { name: string; to: string[] };

export function decodeChatPacket(data: Uint8Array): Chat | null {
    const r = new Reader(data);
    if (r.u8() !== ServerBound.Chat || data.length < 4) return null;
    const channel = r.u8();
    if (channel !== ChatChannel.Room && channel !== ChatChannel.Team && channel !== ChatChannel.Squad) return null;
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
        .u8(message.teammate ? 1 : 0).u32(message.anchor).u8(message.kind);
    if (message.kind === ChatKind.Text) w.stringNT(message.text);
    else w.u8(message.phraseId);
    return w.write();
}

const TOKEN_MS = 1500;
const CAPACITY_MS = 3 * TOKEN_MS;
// Process-wide: switching rooms or connecting with a new session must not clear a mute.
const mutedUntil = new Map<string, number>();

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
            client.send(encodeChatMessagePacket({ ...message, teammate: false, anchor: 0 }));
        }
    }

    public onSpawn(client: Client): void {
        // A name can be empty or restored on reconnect. Only a real spawn enables chat.
        if (!this.buckets.has(client)) {
            this.buckets.set(client, { creditMs: CAPACITY_MS, updatedAt: this.clock(), warned: false });
        }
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

    public receive(sender: Client, data: Uint8Array): void {
        const bucket = this.buckets.get(sender);
        if (!sender.camera || !sender.ws || !bucket) return;
        const chat = decodeChatPacket(data);
        if (!chat) return;
        const channel = chat.channel === ChatChannel.Squad || this.game.gamemode === "3v3" ? chat.channel : ChatChannel.Room;
        if (channel === ChatChannel.Squad && !this.coOp) return;
        let content: Chat;
        if (chat.kind === ChatKind.Text) {
            const raw = chat.text.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, "").trim();
            const text = Array.from(raw).slice(0, CHAT_MAX_CODE_POINTS).join("").trimEnd();
            if (!text) return;
            content = { channel, kind: chat.kind, text };
        } else {
            if (chat.phraseId < 1 || chat.phraseId > 8) return;
            content = { ...chat, channel };
        }
        const ip = sender.ws.getUserData().ipAddress;
        const until = mutedUntil.get(ip);
        if (until !== undefined) {
            const minutes = Math.ceil((until - this.clock()) / 60000);
            if (minutes > 0) {
                sender.notify(JSON.stringify({ minutes }), 0xff4444, 3000, SERVER_NOTIFICATION_IDS.CHAT_MUTED);
                return;
            }
            mutedUntil.delete(ip);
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
        const name = sender.camera.cameraData.player?.nameData?.name ?? sender.lastSpawnName;
        const team = this.game.gamemode === "3v3" ? sender.camera.relationsData.team : null;
        for (const client of this.game.clients) {
            if (!client.camera || !client.ws || client.terminated) continue;
            if (members && (!this.buckets.has(client) || !members.delete(client.accountId))) continue;
            const teammate = !!team && team === client.camera.relationsData.team;
            if (channel === ChatChannel.Team && !teammate) continue;
            const anchor = client.camera.chatAnchor(sender.camera.cameraData.player);
            client.send(encodeChatMessagePacket({ ...content, name, teammate, anchor }));
        }
        if (members?.size) this.relaySquad?.(JSON.stringify({ ...content, name, to: [...members] } satisfies SquadLine));
    }
}
