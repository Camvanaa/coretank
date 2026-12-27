import { AccountError, type AccountStore } from "../../accounts/store";
/*
    CoreTank - Expedition zones and private Sandbox rooms.
    Licensed under AGPL-3.0-or-later.
*/

import { createHash } from "node:crypto";
import {
    CATALOG_HASH,
    PROTOCOL_VERSION,
    SANDBOX_IDLE_CLOSE_MS,
    SANDBOX_MAX_PLAYERS_PER_ROOM,
    SERVER_NOTIFICATION_IDS,
    PAGE_ID_MAX_LEN,
    generateSandboxRoomCode,
    isValidSandboxRoomCode,
    normalizeSandboxRoomCode,
    parentZone,
    zoneOpen,
} from "../../../../shared/src";
import { EXPEDITION } from "../../../../shared/src/catalog/expedition";
import Reader from "../../Coder/Reader";
import Writer from "../../Coder/Writer";
import * as config from "../../config";
import { ClientBound } from "../../Const/Enums";
import GameServer from "../../Game";
import SandboxArena from "../../Gamemodes/Sandbox";
import type ArenaEntity from "../../Native/Arena";

export interface ServerListEntry {
    readonly players?: number;
    readonly gamemode: string;
    readonly name: string;
}

/**
 * Private room addressed by a code: a Sandbox room with a 6-char code, max 4 players, and 60s idle close.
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
    /** Random id of this load of the page: a reload or a duplicated tab has another. */
    readonly pageId: string;
    /** Counts the connections of this page. */
    readonly attempt: number;
    /** The page has been let in before and only comes back (reconnect, change of mode). */
    readonly returning: boolean;
    readonly ticket?: string;
}

export interface RoomRouterOptions {
    /** Wall-clock function (injectable for deterministic tests). */
    clock?: () => number;
    /** Start a background sweep timer for idle private rooms. */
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

/** Parse ServerBound.Init (0x00); fields missing at the end are empty. */
export function parseInitPacket(data: Uint8Array): ParsedInitPacket {
    const r = new Reader(data);
    r.at = 1;
    const protocolVersion = r.stringNT();
    const catalogHash = r.stringNT();
    const password = r.stringNT();
    const pageId = r.at < data.byteLength ? r.stringNT().slice(0, PAGE_ID_MAX_LEN) : "";
    const accountKey = r.at < data.byteLength ? r.stringNT() : "";
    const attempt = r.at < data.byteLength ? r.vu() : 0;
    const returning = r.at < data.byteLength && r.u8() === 1;
    const ticket = r.at < data.length ? r.stringNT() : undefined;
    return { protocolVersion, catalogHash, password, pageId, accountKey, attempt, returning, ticket };
}

/** Validate Init protocolVersion/catalogHash, compute AccessLevel from password and record the account's new login. */
export function authenticateInit(parsed: ParsedInitPacket, store: AccountStore, zone?: string):
    | { readonly ok: true; readonly accountId: string; readonly accessLevel: config.AccessLevel; readonly login: number }
    | { readonly ok: false; readonly reason: "outdated" | "no_access" | "invalid_key" | "signed_in_elsewhere" | "unavailable" | "firstforge_locked" | "inside_only" } {
    if (parsed.protocolVersion !== PROTOCOL_VERSION || parsed.catalogHash !== CATALOG_HASH) {
        return { ok: false, reason: "outdated" };
    }
    const accessLevel =
        parsed.password && config.devPasswordHash &&
        createHash("sha256").update(parsed.password).digest("hex") === config.devPasswordHash
            ? config.AccessLevel.FullAccess
            : config.defaultAccessLevel;
    if (accessLevel === config.AccessLevel.NoAccess) {
        return { ok: false, reason: "no_access" };
    }
    try {
        const accountId = store.owner(parsed.accountKey);
        const zoneId = zone ? EXPEDITION.enabled.find(id => id === zone) : undefined;
        // Reject before replacing a login or promising the source a passage slot.
        if (zoneId) {
            if (!zoneOpen(zoneId) && !store.canEnter(accountId, zoneId)) {
                return { ok: false, reason: "firstforge_locked" };
            }
            if (parentZone(zoneId) && !store.canEnter(accountId, zoneId, parsed.ticket)) {
                return { ok: false, reason: "inside_only" };
            }
        }
        const login = parsed.ticket === undefined ? store.newLogin(accountId, parsed.pageId, parsed.attempt, parsed.returning)
            : zone && parsed.returning ? store.checkCrossing(accountId, parsed.pageId, parsed.attempt, zone, parsed.ticket) : null;
        return login === null ? { ok: false, reason: "signed_in_elsewhere" } : { ok: true, accessLevel, accountId, login };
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

export function encodeSandboxRefusal(id: typeof SERVER_NOTIFICATION_IDS.ROOM_NOT_FOUND | typeof SERVER_NOTIFICATION_IDS.SANDBOX_ADMIN, code?: string): Uint8Array {
    const w = new Writer();
    w.u8(ClientBound.Notification)
        .stringNT(JSON.stringify({ code }))
        .u32(0xff4444)
        .float(6000)
        .stringNT(id);
    return w.write();
}

export class RoomRouter {
    public readonly clock: () => number;

    private readonly serverList: ServerListEntry[] = [];
    private readonly staticRooms = new Map<string, GameServer>();
    private readonly privateRooms = new Map<string, PrivateRoomHandle>();

    private readonly headless: boolean;
    private readonly enableShapesOverride: boolean | undefined;
    private readonly rng: () => number;
    private readonly sandboxIdleCloseMs: number;
    private sweepTimer: NodeJS.Timeout | null = null;

    public constructor(options: RoomRouterOptions = {}) {
        this.clock = options.clock ?? (() => Date.now());
        this.headless = Boolean(options.headless);
        this.enableShapesOverride = options.enableShapes;
        this.rng = options.rng ?? Math.random;
        this.sandboxIdleCloseMs = options.sandboxIdleCloseMs ?? SANDBOX_IDLE_CLOSE_MS;

        if (options.autoSweep) {
            this.startSweepTimer(options.sweepIntervalMs ?? 1000);
        }
    }

    /** Register the zone hosted by this process. */
    public registerStaticRoom(game: GameServer, displayName: string = game.name): void {
        this.staticRooms.set(game.gamemode, game);
        if (!this.serverList.some((e) => e.gamemode === game.gamemode)) {
            this.serverList.push({ gamemode: game.gamemode, name: displayName });
        }
    }

    /** Advertise a mode without creating a room. */
    public registerDynamicMode(gamemode: string, displayName: string): void {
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

    /** Close private rooms after their idle timeout. */
    public pruneExpired(nowMs: number = this.clock()): void {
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
