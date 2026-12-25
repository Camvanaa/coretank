/*
    DiepCustom - custom tank game server that shares diep.io's WebSocket protocol
    Copyright (C) 2022 ABCxFF (github.com/ABCxFF)

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program. If not, see <https://www.gnu.org/licenses/>
*/

import * as config from "./config";
import * as util from "./util";
import Writer from "./Coder/Writer";
import EntityManager from "./Native/Manager";
import Client from "./Client";
import ArenaEntity from "./Native/Arena";
import FFAArena from "./Gamemodes/FFA";
import SurvivalArena from "./Gamemodes/Survival";
import Teams2Arena from "./Gamemodes/Team2";
import Teams4Arena from "./Gamemodes/Team4";
import DominationArena from "./Gamemodes/Domination";
import TagArena from "./Gamemodes/Tag";
import MothershipArena from "./Gamemodes/Mothership";
import MazeArena from "./Gamemodes/Maze";
import SandboxArena from "./Gamemodes/Sandbox";
import Team3v3Arena from "./Gamemodes/Team3v3";
import { ClientBound, ArenaFlags } from "./Const/Enums";
import {
    SERVER_NOTIFICATION_IDS,
    type BuildInfoRecord,
    type CompactLoadout,
    type CoreId,
    type LoadoutWeapon,
    type TetherKindValue,
} from "../../shared/src";
import { BuildRegistry, collectActiveBuildIds, encodeBuildInfoPacket } from "./coretank/buildRegistry";
import { RoomChat } from "./coretank/chat";
import type { KillAttribution } from "./coretank/damage";
import { encodeVisualEventPacket } from "./coretank/abilities/packets";
import type { ActiveTether, VisualEventData } from "./coretank/abilities/types";
import type LivingEntity from "./Entity/Live";
import type ObjectEntity from "./Entity/Object";
import type { Entity } from "./Native/Entity";

export interface PendingSpawn {
    name: string;
    loadout: CompactLoadout;
}

export interface GameServerOptions {
    /** Stable room identifier reported via ServerInfo (e.g. "3v3-1", or a Sandbox room code). */
    roomId?: string;
    /** 1-based numeric room slot for multi-room modes (e.g. 1..8 for 3v3). */
    roomNumber?: number;
    /** Whether to append this instance to `GameServer.games` (default true; false for router-managed dynamic rooms). */
    registerInGlobalList?: boolean;
}

export const bannedClients = new Set<string>();

/**
 * WriterStream that broadcasts to all of the game's WebSockets.
 */
class WSSWriterStream extends Writer {
    private game: GameServer;

    public constructor(game: GameServer) {
        super();
        this.game = game;
    }

    public send() {
        const bytes = this.write();

        for (let client of this.game.clients) {
            client.send(bytes);
        }
    }
}


/** @deprecated */
type DiepGamemodeID = "ffa" | "3v3" | "survival" | "teams" | "4teams" | "dom" | "tag" | "mot" | "maze" | "sandbox";
const GamemodeToArenaClass: Record<DiepGamemodeID, (typeof ArenaEntity) | null> = {
    "ffa": FFAArena,
    "3v3": Team3v3Arena,
    "survival": SurvivalArena,
    "teams": Teams2Arena,
    "4teams": Teams4Arena,
    "dom": DominationArena,
    "tag": TagArena,
    "mot": MothershipArena,
    "maze": MazeArena,
    "sandbox": SandboxArena
}

/**
 * Used for determining which endpoints go to the default.
 */
export default class GameServer {
    /** All statically registered game servers (used for static endpoint lookup). */
    public static games: GameServer[] = [];
    /** Every currently running room (static FFA plus router-managed dynamic 3v3 and private Sandbox rooms). */
    public static activeGames: Set<GameServer> = new Set();
    /** Stores total player count. */
    public static globalPlayerCount = 0;
    /** Whether or not the game server is running. */
    public running = true;
    /** The gamemode the game is running. */
    public gamemode: string;
    /** The arena's display name. */
    public name: string;
    /** Optional stable room identifier for multi-room modes (reported in ClientBound.ServerInfo host field). */
    public roomId: string = "";
    /** Optional 1-based room index for multi-room modes (e.g. 1..8 for 3v3). */
    public roomNumber: number | null = null;
    /** Optional hook invoked after a client terminates (used by RoomRouter for immediate empty-room cleanup). */
    public onClientRemoved: ((client: Client) => void) | null = null;
    /** Whether or not to put players on the map. */
    public playersOnMap: boolean = false;
    /** All clients connected. */
    public clients: Set<Client>;
    /** All clients and pending spawn requests waiting while a countdown is active. */
    public clientsAwaitingSpawn: Map<Client, PendingSpawn> = new Map();
    /** Entity manager of the game. */
    public entities: EntityManager;
    /** Dynamic CoreTank build ID registry for this room. */
    public buildRegistry: BuildRegistry = new BuildRegistry();
    public readonly chat = new RoomChat(this);
    /** Optional kill/assist attribution callback (used by M5 scoring and tests). */
    public onKillAttributed: ((attribution: KillAttribution) => void) | null = null;
    /** Active persistent beams (e.g. Leech Repulse tether), synced per viewer via S->C TetherState (0x11). */
    public activeTethers: ActiveTether[] = [];
    private nextTetherId = 1;
    /** The current game tick. */
    public tick: number;
    /** The game's arena entity. */
    public arena: ArenaEntity;
    /** The interval timer of the tick loop. */
    private _tickInterval: NodeJS.Timeout;
    /** The Arena instantiator */
    private _arenaClass: typeof ArenaEntity;

    public constructor(
        ArenaClass: DiepGamemodeID | typeof ArenaEntity,
        name: string,
        options: GameServerOptions = {}
    ) {
        if (typeof ArenaClass === "string") {
            this.gamemode = ArenaClass;
            ArenaClass = GamemodeToArenaClass[ArenaClass] ?? SandboxArena;
        } else if (!ArenaClass.GAMEMODE_ID) {
            const defaultArenaId = ArenaClass.name.toLowerCase().replace("arena", "");
            util.warn(`Missing gamemode ID for arena class, defaulting to '${defaultArenaId}'`);
            this.gamemode = defaultArenaId;
        } else {
            this.gamemode = ArenaClass.GAMEMODE_ID;
        }

        this.name = name;
        this.roomId = options.roomId ?? "";
        this.roomNumber = options.roomNumber ?? null;

        this.clients = new Set();
        // Keeps player count updating per addition/removal across all active rooms
        const _add = this.clients.add;
        this.clients.add = (client: Client) => {
            const had = this.clients.has(client);
            const result = _add.call(this.clients, client);
            if (!had) {
                GameServer.globalPlayerCount += 1;
                GameServer.broadcastPlayerCount();
            }
            return result;
        };
        const _delete = this.clients.delete;
        this.clients.delete = (client: Client) => {
            const success = _delete.call(this.clients, client);
            if (success) {
                GameServer.globalPlayerCount = Math.max(0, GameServer.globalPlayerCount - 1);
                this.clientsAwaitingSpawn.delete(client);
                GameServer.broadcastPlayerCount();
            }
            return success;
        };
        const _clear = this.clients.clear;
        this.clients.clear = () => {
            const prevSize = this.clients.size;
            this.clientsAwaitingSpawn.clear();
            const result = _clear.call(this.clients);
            if (prevSize > 0) {
                GameServer.globalPlayerCount = Math.max(0, GameServer.globalPlayerCount - prevSize);
                GameServer.broadcastPlayerCount();
            }
            return result;
        };

        this.entities = new EntityManager(this);
        this.buildRegistry.clear();
        this.activeTethers.length = 0;
        this.tick = 0;

        this._arenaClass = ArenaClass;
        this.arena = new ArenaClass(this);

        this._tickInterval = setInterval(() => {
            if (this.clients.size) this.tickLoop(); // Don't tick empty games
        }, config.mspt);

        GameServer.activeGames.add(this);
        if (options.registerInGlobalList !== false) {
            GameServer.games.push(this);
        }
    }

    /** Maximum concurrent clients allowed in this room. */
    public get maxPlayers(): number {
        return this.arena.maxPlayers;
    }

    /** Total occupied capacity slots (online clients + any active reconnect reservations). */
    public getOccupiedSlots(): number {
        return this.arena.getOccupiedSlots();
    }

    /** Whether this room has reached its client capacity limit. */
    public isFull(): boolean {
        return this.getOccupiedSlots() >= this.arena.maxPlayers;
    }

    /** Permanently stops and cleans up this room without restarting (used for dynamic rooms). */
    public shutdown(): void {
        if (!this.running) return;
        this.running = false;
        clearInterval(this._tickInterval);
        this.clientsAwaitingSpawn.clear();
        this.entities.clear();
        this.buildRegistry.clear();
        this.activeTethers.length = 0;
        const idx = GameServer.games.indexOf(this);
        if (idx !== -1) GameServer.games.splice(idx, 1);
        GameServer.activeGames.delete(this);
    }

    /** Whether a new client connection can join this room right now. */
    public canAcceptClient(): boolean {
        return !this.isFull() && (this.arena.arenaData.values.flags & ArenaFlags.noJoining) === 0;
    }

    /** Encode a localized-ID room_full notification packet for rejecting excess connections. */
    public static encodeRoomFullNotification(gamemode: string, maxPlayers: number): Uint8Array {
        const w = new Writer();
        w.u8(ClientBound.Notification)
            .stringNT(JSON.stringify({ gamemode, maxPlayers: Number.isFinite(maxPlayers) ? maxPlayers : 0 }))
            .u32(0xff4444)
            .float(6000)
            .stringNT(SERVER_NOTIFICATION_IDS.ROOM_FULL);
        return w.write();
    }

    /** Returns a WebSocketServer Writer Broadcast Stream. */
    public broadcast() {
        return new WSSWriterStream(this);
    }

    /** Broadcasts global online player count to every accepted client across all running rooms (static + dynamic). */
    public static broadcastPlayerCount() {
        const w = new Writer();
        w.u8(ClientBound.PlayerCount).vu(Math.max(0, GameServer.globalPlayerCount));
        const packet = w.write();
        for (const game of GameServer.activeGames) {
            if (game.clients.size === 0) continue;
            for (const client of game.clients) {
                if (client.camera && client.ws && !client.terminated) {
                    client.send(packet);
                }
            }
        }
    }

    /** Registers a loadout exterior in this room and broadcasts BuildInfo (0x0E) to accepted clients if new. */
    public registerBuild(core: CoreId, weapons: readonly LoadoutWeapon[]): BuildInfoRecord {
        const activeIds = collectActiveBuildIds(this);
        const { record, isNew } = this.buildRegistry.register(core, weapons, activeIds, this.tick);
        if (isNew) {
            const packet = encodeBuildInfoPacket(record);
            for (const client of this.clients) {
                if (client.camera && client.ws && !client.terminated) {
                    client.send(packet);
                }
            }
        }
        return record;
    }

    /** Sweeps expired builds and sends all currently tracked BuildInfo records to a newly accepted client. */
    public syncBuildsToClient(client: Client): void {
        if (!client.ws || client.terminated) return;
        this.buildRegistry.sweepUnused(collectActiveBuildIds(this), this.tick);
        for (const record of this.buildRegistry.values()) {
            client.send(encodeBuildInfoPacket(record));
        }
    }

    /** Sends a notification to all clients connected to this game server. */
    public broadcastMessage(text: string, color = 0x000000, time = 5000, id = "") {
        this.broadcast().u8(ClientBound.Notification).stringNT(text).u32(color).float(time).stringNT(id).send();
    }

    /** Register or update a persistent beam from `source` to `target` (synced per viewer via 0x11 TetherState). */
    public setTether(source: LivingEntity, target: LivingEntity, kind: TetherKindValue, color: number): ActiveTether {
        for (let i = 0; i < this.activeTethers.length; i++) {
            const existing = this.activeTethers[i];
            if (existing.source === source && existing.kind === kind) {
                if (existing.target === target && existing.color === (color >>> 0)) {
                    return existing;
                }
                const updated: ActiveTether = {
                    id: existing.id,
                    kind,
                    source,
                    target,
                    color: color >>> 0,
                };
                this.activeTethers[i] = updated;
                return updated;
            }
        }
        return this.addTether(source, target, kind, color);
    }

    /** One more beam, also from a source that has one of this kind. Whoever adds it removes it with `dropTether`. */
    public addTether(source: LivingEntity, target: LivingEntity, kind: TetherKindValue, color: number): ActiveTether {
        const created: ActiveTether = {
            id: this.nextTetherId++,
            kind,
            source,
            target,
            color: color >>> 0,
        };
        this.activeTethers.push(created);
        return created;
    }

    public dropTether(tether: ActiveTether): void {
        const at = this.activeTethers.indexOf(tether);
        if (at >= 0) this.activeTethers.splice(at, 1);
    }

    /** Remove a persistent beam owned by `source` (and optional `kind`). */
    public removeTether(source: LivingEntity, kind?: TetherKindValue): void {
        for (let i = this.activeTethers.length - 1; i >= 0; i--) {
            const t = this.activeTethers[i];
            if (t.source === source && (kind === undefined || t.kind === kind)) {
                this.activeTethers.splice(i, 1);
            }
        }
    }

    /**
     * Sends a one-shot VisualEvent (0x10) to every client whose camera viewport overlaps the effect radius.
     * `foes`: the colour in which everybody outside a team sees it.
     */
    public emitVisualEvent(event: VisualEventData, foes?: { readonly team: Entity | null; readonly color: number }, source?: ObjectEntity): void {
        const packets: Uint8Array[] = [];
        const pad = Math.max(0, event.radius) + 250;
        for (const client of this.clients) {
            const cam = client.camera;
            if (!cam || !client.ws || client.terminated) continue;
            const fov = Math.max(0.05, cam.cameraData.values.FOV);
            const halfW = (1920 / fov) / 1.5 + pad;
            const halfH = (1080 / fov) / 1.5 + pad;
            const dx = Math.abs(event.x - cam.cameraData.values.cameraX);
            const dy = Math.abs(event.y - cam.cameraData.values.cameraY);
            if (dx <= halfW && dy <= halfH) {
                if (source && !cam.sees(source)) continue;
                const { player } = cam.cameraData.values;
                const foe = foes && ((player as ObjectEntity | null)?.relationsData ?? cam.relationsData).values.team !== foes.team;
                // A copy: every Writer writes into the same buffer
                client.send(packets[Number(!!foe)] ??= Buffer.from(encodeVisualEventPacket(foe ? { ...event, color: foes.color } : event)));
            }
        }
    }

    /** Ends the game instance. */
    public end() {
        util.saveToLog("Game Instance Ending", "Game running " + this.gamemode + " at `" + this.gamemode + "` is now closing.", 0xEE4132);
        util.log("Ending Game instance");

        clearInterval(this._tickInterval);

        /*
        for (const client of this.clients) {
            client.terminate()
        }
        */

        this.tick = 0;
        //this.clients.clear();
        this.entities.clear();
        this.buildRegistry.clear();
        this.activeTethers.length = 0;

        this.running = false;
        this.onEnd();
    }

    /** Can be overwritten to call things when the game is over */
    public onEnd() {
        util.log("Game instance is now over");
        this.start();
    }

    /** Reinitializes a game instance */
    public start() {
        if (this.running) return;

        util.log("New game instance booting up")

        //this.clients.clear();

        this.entities = new EntityManager(this);
        this.buildRegistry.clear();
        this.activeTethers.length = 0;
        this.tick = 0;

        const ArenaClass = this._arenaClass;
        this.arena = new ArenaClass(this);

        for (const client of this.clients) {
            client.acceptClient();
        }

        this._tickInterval = setInterval(() => {
            if (this.clients.size) this.tickLoop();
        }, config.mspt);
    }

    /** Ticks the game. */
    public lastTickMs = 0;
    private tickLoop() {
        const start = performance.now();
        this.tick += 1;
        this.entities.preTick(this.tick);

        // process inputs before ticking entities for lower input latency
        for (const client of this.clients) client.tick(this.tick);

        this.entities.tick(this.tick);

        this.entities.postTick(this.tick);
        this.lastTickMs = +(performance.now() - start).toFixed(2);
    }
}
