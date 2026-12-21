import { AccountError, type AccountStore } from "../../accounts/store";
/*
    CoreTank - Multi-room router for FFA, 3v3 Team Deathmatch, and future private Sandbox rooms (#28).
    Licensed under AGPL-3.0-or-later.
*/

import { createHash } from "node:crypto";
import {
    CATALOG_HASH,
    PROTOCOL_VERSION,
    SANDBOX_IDLE_CLOSE_MS,
    SANDBOX_MAX_PLAYERS_PER_ROOM,
    SERVER_NOTIFICATION_IDS,
    SESSION_ID_MAX_LEN,
    TDM3V3_MAX_PLAYERS_PER_ROOM,
    TDM3V3_MAX_ROOMS,
    generateSandboxRoomCode,
    isValidSandboxRoomCode,
    normalizeSandboxRoomCode,
} from "../../../../shared/src";
import Reader from "../../Coder/Reader";
import Writer from "../../Coder/Writer";
import * as config from "../../config";
import { ClientBound } from "../../Const/Enums";
import GameServer from "../../Game";
import SandboxArena from "../../Gamemodes/Sandbox";
import Team3v3Arena from "../../Gamemodes/Team3v3";
import type ArenaEntity from "../../Native/Arena";

export interface ServerListEntry {
    readonly players?: number;
    readonly gamemode: string;
    readonly name: string;
}

export interface Tdm3v3RoomHandle {
    readonly roomNumber: number;
    readonly roomId: string;
    readonly game: GameServer;
    readonly arena: Team3v3Arena;
    readonly createdAtMs: number;
}

/**
 * Generic descriptor for private/code-addressed rooms (e.g. #28 Sandbox rooms with 6-char room code,
 * max 4 players, and 60s idle close). Kept minimal so #28 can plug directly into `RoomRouter`.
 */
export interface PrivateRoomHandle<TArena extends ArenaEntity = ArenaEntity> {
    readonly code: string;
    readonly roomId: string;
    readonly gamemode: string;
    readonly game: GameServer;
    readonly arena: TArena;
    readonly createdAtMs: number;
    readonly idleCloseMs: number;
    idleSinceMs: number | null;
}

export type Acquire3v3Result =
    | {
          readonly ok: true;
          readonly room: Tdm3v3RoomHandle;
          readonly reconnected: boolean;
          /** Session ID bound to this connection (empty if anonymous or duplicate of an already-online session). */
          readonly effectiveSessionId: string;
      }
    | {
          readonly ok: false;
          readonly reason: "room_full";
          readonly gamemode: "3v3";
          readonly maxPlayers: number;
      };

export type AcquireSandboxResult =
    | {
          readonly ok: true;
          readonly room: PrivateRoomHandle<SandboxArena>;
          readonly created: boolean;
      }
    | {
          readonly ok: false;
          readonly reason: "room_not_found";
          readonly code: string;
      }
    | {
          readonly ok: false;
          readonly reason: "room_full";
          readonly gamemode: "sandbox";
          readonly maxPlayers: number;
      };

export interface ParsedInitPacket {
    readonly accountKey: string;
    readonly protocolVersion: string;
    readonly catalogHash: string;
    readonly password: string;
    readonly sessionId: string;
}

export interface RoomRouterOptions {
    /** Wall-clock function (injectable for deterministic tests). */
    clock?: () => number;
    /** Maximum concurrent 3v3 rooms (default 8 per docs/plan/05-modes.md). */
    max3v3Rooms?: number;
    /** Maximum players per 3v3 room (default 6). */
    max3v3PlayersPerRoom?: number;
    /** Start a background unref'd sweep timer for expiring reservations / idle private rooms (default false). */
    autoSweep?: boolean;
    /** Background sweep interval in ms (default 1000). */
    sweepIntervalMs?: number;
    /** Disable GameServer tick intervals on created dynamic rooms (for deterministic headless unit tests). */
    headless?: boolean;
    /** Optional per-room initial shape toggle override for tests. */
    enableShapes?: boolean;
    /** Optional RNG for deterministic sandbox room code generation in tests. */
    rng?: () => number;
    /** Optional idle-close timeout override in ms for private sandbox rooms (default 60_000). */
    sandboxIdleCloseMs?: number;
}

/** Parse ServerBound.Init (0x00) payload with optional backwards-compatible 4th `sessionId` stringNT field. */
export function parseInitPacket(data: Uint8Array): ParsedInitPacket {
    const r = new Reader(data);
    r.at = 1;
    const protocolVersion = r.stringNT();
    const catalogHash = r.stringNT();
    const password = r.stringNT();
    const sessionId = r.at < data.byteLength ? r.stringNT().trim().slice(0, SESSION_ID_MAX_LEN) : "";
    const accountKey = r.at < data.byteLength ? r.stringNT() : "";
    return { protocolVersion, catalogHash, password, sessionId, accountKey };
}

/** Validate Init protocolVersion/catalogHash and compute AccessLevel from password. */
export function authenticateInit(parsed: ParsedInitPacket, store: AccountStore):
    | { readonly ok: true; readonly accountId: string; readonly accessLevel: config.AccessLevel; readonly sessionId: string }
    | { readonly ok: false; readonly reason: "outdated" | "no_access" | "invalid_key" | "unavailable" } {
    if (parsed.protocolVersion !== PROTOCOL_VERSION || parsed.catalogHash !== CATALOG_HASH) {
        return { ok: false, reason: "outdated" };
    }
    const accessLevel =
        config.devPasswordHash &&
        createHash("sha256").update(parsed.password).digest("hex") === config.devPasswordHash
            ? config.AccessLevel.FullAccess
            : config.defaultAccessLevel;
    if (accessLevel === config.AccessLevel.NoAccess) {
        return { ok: false, reason: "no_access" };
    }
    try {
        const accountId = store.read(parsed.accountKey).id;
        const sessionId = parsed.sessionId ? createHash("sha256").update(accountId + parsed.sessionId).digest("hex") : "";
        return { ok: true, accessLevel, accountId, sessionId };
    } catch (err) {
        return { ok: false, reason: err instanceof AccountError ? "invalid_key" : "unavailable" };
    }
}

/** Encode ClientBound.OutdatedClient (0x01) packet for handshake rejections. */
export function encodeOutdatedClientPacket(): Uint8Array {
    const w = new Writer();
    w.u8(ClientBound.OutdatedClient).stringNT(`${PROTOCOL_VERSION}:${CATALOG_HASH}`);
    return w.write();
}

/** Encode ClientBound.Notification (0x03) for a missing/closed private sandbox room. */
export function encodeRoomNotFoundNotification(code: string): Uint8Array {
    const w = new Writer();
    w.u8(ClientBound.Notification)
        .stringNT(JSON.stringify({ code }))
        .u32(0xff4444)
        .float(6000)
        .stringNT(SERVER_NOTIFICATION_IDS.ROOM_NOT_FOUND);
    return w.write();
}

/**
 * Central room router managing:
 * - Static single-room modes (FFA, Sandbox until #28)
 * - Pooled dynamic 3v3 rooms (up to 8 rooms, 6 players each, 30s sessionId reconnect, immediate empty-room close)
 * - Extensible private code-addressed rooms with idle-close timeout (for #28 Sandbox)
 */
export class RoomRouter {
    public readonly clock: () => number;
    public readonly max3v3Rooms: number;
    public readonly max3v3PlayersPerRoom: number;

    private readonly serverList: ServerListEntry[] = [];
    private readonly staticRooms = new Map<string, GameServer>();
    private readonly dynamicModes = new Set<string>();
    private readonly tdm3v3Rooms = new Map<number, Tdm3v3RoomHandle>();
    private readonly privateRooms = new Map<string, PrivateRoomHandle>();

    private readonly headless: boolean;
    private readonly enableShapesOverride: boolean | undefined;
    private readonly rng: () => number;
    private readonly sandboxIdleCloseMs: number;
    private sweepTimer: NodeJS.Timeout | null = null;

    public constructor(options: RoomRouterOptions = {}) {
        this.clock = options.clock ?? (() => Date.now());
        this.max3v3Rooms = options.max3v3Rooms ?? TDM3V3_MAX_ROOMS;
        this.max3v3PlayersPerRoom = options.max3v3PlayersPerRoom ?? TDM3V3_MAX_PLAYERS_PER_ROOM;
        this.headless = Boolean(options.headless);
        this.enableShapesOverride = options.enableShapes;
        this.rng = options.rng ?? Math.random;
        this.sandboxIdleCloseMs = options.sandboxIdleCloseMs ?? SANDBOX_IDLE_CLOSE_MS;

        if (options.autoSweep) {
            this.startSweepTimer(options.sweepIntervalMs ?? 1000);
        }
    }

    /** Register a single static room (e.g. FFA) and expose it in `/api/servers`. */
    public registerStaticRoom(game: GameServer, displayName: string = game.name): void {
        this.staticRooms.set(game.gamemode, game);
        if (!this.serverList.some((e) => e.gamemode === game.gamemode)) {
            this.serverList.push({ gamemode: game.gamemode, name: displayName });
        }
    }

    /** Register a dynamic multi-room mode entry (e.g. "3v3") shown as a single button in `/api/servers`. */
    public registerDynamicMode(gamemode: string, displayName: string): void {
        this.dynamicModes.add(gamemode);
        if (!this.serverList.some((e) => e.gamemode === gamemode)) {
            this.serverList.push({ gamemode, name: displayName });
        }
    }

    /** Public `/api/servers` listing (always one entry per mode). */
    public listServerEntries(): readonly ServerListEntry[] {
        return this.serverList.map(entry => ({...entry, players:this.staticRooms.get(entry.gamemode)?.clients.size}));
    }

    public getStaticRoom(gamemode: string): GameServer | null {
        return this.staticRooms.get(gamemode) ?? null;
    }

    public isDynamicMode(gamemode: string): boolean {
        return this.dynamicModes.has(gamemode);
    }

    /** Active 3v3 rooms sorted by ascending roomNumber (1..8). */
    public getActive3v3Rooms(): Tdm3v3RoomHandle[] {
        this.pruneExpired();
        return Array.from(this.tdm3v3Rooms.values()).sort((a, b) => a.roomNumber - b.roomNumber);
    }

    public get3v3Room(roomNumber: number): Tdm3v3RoomHandle | null {
        return this.tdm3v3Rooms.get(roomNumber) ?? null;
    }

    /** Whether all `max3v3Rooms` (8) 3v3 rooms exist and are at full capacity (6/6), i.e., queue is full. */
    public is3v3QueueFull(nowMs: number = this.clock()): boolean {
        this.pruneExpired(nowMs);
        if (this.tdm3v3Rooms.size < this.max3v3Rooms) return false;
        for (const room of this.tdm3v3Rooms.values()) {
            if (room.arena.getOccupiedSlots() < this.max3v3PlayersPerRoom) return false;
        }
        return true;
    }

    /** Whether `sessionId` is currently attached to a live (non-terminated) client in any 3v3 room. */
    public isSessionOnlineIn3v3(sessionId: string): boolean {
        if (!sessionId) return false;
        for (const room of this.tdm3v3Rooms.values()) {
            if (room.arena.hasOnlineSession(sessionId)) return true;
        }
        return false;
    }

    /**
     * Allocate a 3v3 room for an incoming authenticated connection (docs/plan/05-modes.md):
     * 1. If `sessionId` is non-empty, NOT already online, and has an unexpired 30s reservation -> return that room.
     * 2. If `sessionId` is already online -> treat as brand-new player (with empty effectiveSessionId so it cannot clobber the live owner).
     * 3. Among active rooms with occupiedSlots < 6 (counting online + unexpired reservations), choose the one with
     *    the highest occupiedSlots; break ties by smallest roomNumber.
     * 4. If all active rooms are full and active room count < max3v3Rooms (8), create a new room with the smallest free number in 1..8.
     * 5. Otherwise reject with `{ ok: false, reason: "room_full" }`.
     */
    public acquire3v3Room(rawSessionId: string = ""): Acquire3v3Result {
        const nowMs = this.clock();
        this.pruneExpired(nowMs);

        const normalized = rawSessionId.trim().slice(0, SESSION_ID_MAX_LEN);
        const alreadyOnline = normalized.length > 0 && this.isSessionOnlineIn3v3(normalized);
        const effectiveSessionId = alreadyOnline ? "" : normalized;

        // 1. Reconnect path (takes priority even when all rooms are at capacity, since the player's own slot is reserved)
        if (effectiveSessionId) {
            for (const room of this.tdm3v3Rooms.values()) {
                if (room.arena.hasReservation(effectiveSessionId, nowMs)) {
                    return { ok: true, room, reconnected: true, effectiveSessionId };
                }
            }
        }

        // 2. Join highest-occupancy active room with a free slot (smallest roomNumber breaks ties)
        let bestRoom: Tdm3v3RoomHandle | null = null;
        let bestOccupied = -1;
        for (const room of this.tdm3v3Rooms.values()) {
            const occupied = room.arena.getOccupiedSlots();
            if (occupied >= this.max3v3PlayersPerRoom) continue;
            if (
                bestRoom === null ||
                occupied > bestOccupied ||
                (occupied === bestOccupied && room.roomNumber < bestRoom.roomNumber)
            ) {
                bestRoom = room;
                bestOccupied = occupied;
            }
        }
        if (bestRoom) {
            return { ok: true, room: bestRoom, reconnected: false, effectiveSessionId };
        }

        // 3. Open a new room with the lowest unused roomNumber in 1..max3v3Rooms
        let nextNumber = -1;
        for (let n = 1; n <= this.max3v3Rooms; n++) {
            if (!this.tdm3v3Rooms.has(n)) {
                nextNumber = n;
                break;
            }
        }
        if (nextNumber === -1) {
            return {
                ok: false,
                reason: "room_full",
                gamemode: "3v3",
                maxPlayers: this.max3v3Rooms * this.max3v3PlayersPerRoom,
            };
        }

        const room = this.create3v3Room(nextNumber, nowMs);
        return { ok: true, room, reconnected: false, effectiveSessionId };
    }

    private create3v3Room(roomNumber: number, nowMs: number): Tdm3v3RoomHandle {
        const roomId = `3v3-${roomNumber}`;
        const game = new GameServer(Team3v3Arena, `3v3 #${roomNumber}`, {
            roomId,
            roomNumber,
            registerInGlobalList: false,
        });
        if (this.headless) {
            clearInterval((game as unknown as { _tickInterval: NodeJS.Timeout })._tickInterval);
        }
        const arena = game.arena as Team3v3Arena;
        game.chat.clock = this.clock;
        arena.clock = this.clock;
        arena.isQueueFull = () => this.is3v3QueueFull();
        if (this.enableShapesOverride !== undefined) {
            arena.shapeManager.enabled = this.enableShapesOverride;
        }
        arena.onReservationsExpired = () => {
            this.maybeClose3v3Room(roomNumber);
        };
        game.onClientRemoved = () => {
            this.maybeClose3v3Room(roomNumber);
        };

        const handle: Tdm3v3RoomHandle = {
            roomNumber,
            roomId,
            game,
            arena,
            createdAtMs: nowMs,
        };
        this.tdm3v3Rooms.set(roomNumber, handle);
        return handle;
    }

    /** Immediately closes a 3v3 room when it has 0 online clients AND 0 unexpired reconnect reservations. */
    public maybeClose3v3Room(roomNumber: number, nowMs: number = this.clock()): boolean {
        const handle = this.tdm3v3Rooms.get(roomNumber);
        if (!handle) return false;
        if (!handle.arena.isCompletelyEmpty(nowMs)) return false;

        this.tdm3v3Rooms.delete(roomNumber);
        handle.arena.onReservationsExpired = null;
        handle.game.onClientRemoved = null;
        handle.game.shutdown();
        return true;
    }

    /**
     * Register a private code-addressed room with idle-close support (used by #28 Sandbox rooms).
     */
    public registerPrivateRoom<TArena extends ArenaEntity>(
        code: string,
        gamemode: string,
        game: GameServer,
        idleCloseMs: number
    ): PrivateRoomHandle<TArena> {
        const normalizedCode = code.toUpperCase();
        const key = `${gamemode}:${normalizedCode}`;
        const handle: PrivateRoomHandle<TArena> = {
            code: normalizedCode,
            roomId: game.roomId || normalizedCode,
            gamemode,
            game,
            arena: game.arena as TArena,
            createdAtMs: this.clock(),
            idleCloseMs,
            idleSinceMs: game.clients.size === 0 ? this.clock() : null,
        };
        game.onClientRemoved = () => {
            if (game.clients.size === 0) {
                handle.idleSinceMs = this.clock();
            }
        };
        this.privateRooms.set(key, handle);
        return handle;
    }

    public getPrivateRoom(gamemode: string, code: string): PrivateRoomHandle | null {
        this.pruneExpired();
        return this.privateRooms.get(`${gamemode}:${code.toUpperCase()}`) ?? null;
    }

    /** Create a brand-new private Sandbox room with a unique 6-character code (docs/plan/05-modes.md). */
    public createSandboxRoom(): PrivateRoomHandle<SandboxArena> {
        let code = "";
        for (let attempt = 0; attempt < 64; attempt++) {
            const candidate = generateSandboxRoomCode(this.rng);
            if (!this.privateRooms.has(`sandbox:${candidate}`)) {
                code = candidate;
                break;
            }
        }
        if (!code) {
            code = generateSandboxRoomCode(Math.random);
        }
        const game = new GameServer(SandboxArena, `Sandbox #${code}`, {
            roomId: code,
            registerInGlobalList: false,
        });
        if (this.headless) {
            clearInterval((game as unknown as { _tickInterval: NodeJS.Timeout })._tickInterval);
        }
        const arena = game.arena as SandboxArena;
        game.chat.clock = this.clock;
        arena.clock = this.clock;
        if (this.enableShapesOverride !== undefined) {
            arena.shapeManager.enabled = this.enableShapesOverride;
        }
        return this.registerPrivateRoom<SandboxArena>(code, "sandbox", game, this.sandboxIdleCloseMs);
    }

    /**
     * Allocate or join a private Sandbox room (docs/plan/05-modes.md):
     * - Empty `rawCode` -> creates a new private room with a fresh 6-char room code.
     * - Non-empty `rawCode` -> case-insensitive lookup:
     *   - Invalid/missing/closed -> `{ ok: false, reason: "room_not_found", code }`.
     *   - Full (4/4) -> `{ ok: false, reason: "room_full", gamemode: "sandbox", maxPlayers: 4 }`.
     *   - Available -> clears idle timer and returns the room.
     */
    public acquireSandboxRoom(rawCode: string = ""): AcquireSandboxResult {
        const nowMs = this.clock();
        this.pruneExpired(nowMs);

        const trimmed = rawCode.trim();
        if (!trimmed) {
            const room = this.createSandboxRoom();
            room.idleSinceMs = null;
            return { ok: true, room, created: true };
        }

        const code = normalizeSandboxRoomCode(trimmed);
        if (!isValidSandboxRoomCode(code)) {
            return { ok: false, reason: "room_not_found", code };
        }

        const existing = this.privateRooms.get(`sandbox:${code}`) as PrivateRoomHandle<SandboxArena> | undefined;
        if (!existing || !existing.game.running) {
            return { ok: false, reason: "room_not_found", code };
        }
        if (existing.game.isFull()) {
            return {
                ok: false,
                reason: "room_full",
                gamemode: "sandbox",
                maxPlayers: SANDBOX_MAX_PLAYERS_PER_ROOM,
            };
        }

        existing.idleSinceMs = null;
        return { ok: true, room: existing, created: false };
    }

    /** Look up an active Sandbox room by code (case-insensitive) after pruning expired rooms. */
    public getSandboxRoom(code: string): PrivateRoomHandle<SandboxArena> | null {
        const handle = this.getPrivateRoom("sandbox", normalizeSandboxRoomCode(code));
        return handle ? (handle as PrivateRoomHandle<SandboxArena>) : null;
    }

    /** List all currently active private Sandbox rooms. */
    public getActiveSandboxRooms(): PrivateRoomHandle<SandboxArena>[] {
        this.pruneExpired();
        const out: PrivateRoomHandle<SandboxArena>[] = [];
        for (const handle of this.privateRooms.values()) {
            if (handle.gamemode === "sandbox") {
                out.push(handle as PrivateRoomHandle<SandboxArena>);
            }
        }
        return out;
    }

    /** Prunes expired 3v3 reservations, immediately closes empty 3v3 rooms, and closes expired idle private rooms. */
    public pruneExpired(nowMs: number = this.clock()): void {
        for (const [roomNumber, handle] of Array.from(this.tdm3v3Rooms.entries())) {
            handle.arena.pruneExpiredReservations(nowMs);
            if (handle.arena.isCompletelyEmpty(nowMs)) {
                this.maybeClose3v3Room(roomNumber, nowMs);
            }
        }
        for (const [key, handle] of Array.from(this.privateRooms.entries())) {
            if (handle.game.clients.size > 0) {
                handle.idleSinceMs = null;
                continue;
            }
            if (handle.idleSinceMs === null) {
                handle.idleSinceMs = nowMs;
            }
            if (nowMs - handle.idleSinceMs >= handle.idleCloseMs) {
                this.privateRooms.delete(key);
                handle.game.onClientRemoved = null;
                handle.game.shutdown();
            }
        }
    }

    public startSweepTimer(intervalMs: number = 1000): void {
        this.stopSweepTimer();
        this.sweepTimer = setInterval(() => {
            this.pruneExpired();
        }, intervalMs);
        this.sweepTimer.unref?.();
    }

    public stopSweepTimer(): void {
        if (this.sweepTimer) {
            clearInterval(this.sweepTimer);
            this.sweepTimer = null;
        }
    }

    /** Clean shutdown of all dynamic rooms and timers (for tests / graceful server stop). */
    public shutdownAll(): void {
        this.stopSweepTimer();
        for (const handle of Array.from(this.tdm3v3Rooms.values())) {
            for (const c of Array.from(handle.game.clients)) {
                c.ws = null;
                c.terminated = true;
                handle.game.clients.delete(c);
            }
            handle.arena.onReservationsExpired = null;
            handle.game.onClientRemoved = null;
            handle.game.shutdown();
        }
        this.tdm3v3Rooms.clear();
        for (const handle of Array.from(this.privateRooms.values())) {
            for (const c of Array.from(handle.game.clients)) {
                c.ws = null;
                c.terminated = true;
                handle.game.clients.delete(c);
            }
            handle.game.onClientRemoved = null;
            handle.game.shutdown();
        }
        this.privateRooms.clear();
    }
}
