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
import { WebSocket } from "uWebSockets.js";
import Reader from "./Coder/Reader";
import Writer from "./Coder/Writer";
import GameServer, { bannedClients } from "./Game";
import type { AccountStore } from "./accounts/store";
import ClientCamera from "./Native/Camera";
import ObjectEntity from "./Entity/Object";
import TankDefinitions, { TankCount } from "./Const/TankDefinitions";
import DevTankDefinitions, { DevTank } from "./Const/DevTankDefinitions";
import TankBody from "./Entity/Tank/TankBody";
import type { VectorAbstract } from "./Physics/Vector";
import { Entity, EntityStateFlags } from "./Native/Entity";
import { CameraFlags, ClientBound, ArenaFlags, InputFlags, NameFlags, ServerBound, Stat, StatCount, Tank, Color } from "./Const/Enums";
import { AI, AIState, Inputs } from "./Entity/AI";
import AbstractBoss from "./Entity/Boss/AbstractBoss";
import { executeCommand } from "./Const/Commands";
import { TUNE_RATE } from "./coretank/sandbox/Tuning";
import SandboxArena from "./Gamemodes/Sandbox";
import {
    CATALOG_HASH,
    CodecError,
    LOADOUT_ERROR_NOTIFICATION_ID,
    PROTOCOL_VERSION,
    SANDBOX_CMD_RATE_LIMIT_PER_SEC,
    SERVER_NOTIFICATION_IDS,
    clampCoreTemper,
    decodeCompactLoadout,
    movementAngle,
    validateLoadout,
    type CompactLoadout,
} from "../../shared/src";
import { toWireLoadoutError } from "./coretank/loadout";
import { EXPEDITION, parentZone } from "../../shared/src/catalog/expedition";

/** XORed onto the tank id in the Tank Upgrade packet. */
const TANK_XOR = config.magicNum % TankCount;
/** XORed onto the stat id in the Stat Upgrade packet. */
const STAT_XOR = config.magicNum % StatCount;
/** The keys K, `;`, `\` and O. Only rooms with cheats take them, also from administrators. */
const CHEAT_FLAGS = InputFlags.levelup | InputFlags.godmode | InputFlags.switchtank | InputFlags.suicide;
/** Cached ping packet */
const PING_PACKET = new Uint8Array([ClientBound.Ping]);
const EMPTY_U8 = new Uint8Array(0);
/** S->C batched frame header (coretank/21): 0x26 followed by repeated (vu len, payload). */
const CLIENT_BOUND_BATCH = 0x26;
/** Flush a batch before a single WS frame could approach uWS 64 KiB maxBackpressure. */
const BATCH_FLUSH_THRESHOLD = 48 * 1024;

/** Used to write data in Writer class form to the socket. */
class WSWriterStream extends Writer {
    private client: Client;

    public constructor(client: Client) {
        super();

        this.client = client;
    }

    public send() {
        this.client.send(this.write());
    }
}

/** Used to store flags and apply once a tick. */
export class ClientInputs extends Inputs {
    /** Used to store flags and apply once a tick. */
    public cachedFlags = 0;

    /** Just a place to store whether or not the client is possessing an AI. */
    public isPossessing = false;

    /** The Client owner */
    public client: Client;

    public constructor(client: Client) {
        super();
        this.client = client;
    }
}

export interface ClientWrapper {
    client: Client | null;
    ipAddress: string;
    gamemode: string;
    roomCode?: string;
    pendingInit?: boolean;
    countedConnection?: boolean;
    pendingTimeout?: NodeJS.Timeout | null;
    admission?: number;
    reserved?: { ticket: string; spawn?: ArrayBuffer; input?: ArrayBuffer };
    pendingIp?: boolean;
}

export default class Client {
    /** Set to true if the client socket has been terminated. */
    public terminated = false;
    /** The game tick at which the client connected. */
    private connectTick: number;
    /** The last tick that the client received a ping. */
    private lastPingTick: number;
    /** The client's access level. */
    public accessLevel: config.AccessLevel = config.AccessLevel.NoAccess;

    /** Cache of all incoming packets of the current tick. */
    private incomingCache: Uint8Array[][] = [];
    private readonly travelTicks: number[] = [];
    private readonly spiralTicks: number[] = [];
    /** The parsed input data from the socket. */
    public inputs: ClientInputs = new ClientInputs(this);
    /** Viewer preference persists when death or possession replaces the inputs. */
    public hideAllyShots = false;

    /** Current game server. */
    public game: GameServer;
    /** Inner websocket connection. */
    public ws: WebSocket<ClientWrapper> | null;
    /** Client's camera entity. */
    public camera: ClientCamera | null = null;

    /** Whether or not the player has used in game dev cheats before (such as level up or godmode). */
    private devCheatsUsed: boolean = false;
    /** Wether or not the player is in godmode. */
    public isInvulnerable: boolean = false;
    /** Validated loadout remembered by the server for this client's next spawn / server-initiated respawn. */
    public nextLoadout: CompactLoadout | null = null;
    /** Most recent player display name used on spawn (reused by server-initiated respawn). */
    public lastSpawnName: string = "";
    public accountId: string = "";
    /** Grows with every connection of the account; only the newest stays. */
    public login = 0;
    /** The first Input on a reserved connection aims relative to the arriving tank. */
    public passageInput = false;
    private batchDepth = 0;
    private batchBuf: Uint8Array = new Uint8Array(2048);
    private batchPos = 0;
    private batchCount = 0;
    private batchFirstStart = 0;
    private readonly writerStream = new WSWriterStream(this);
    private readonly reader = new Reader(EMPTY_U8);

    /** Returns the reusable writer stream connected to the socket. */
    public write() {
        return this.writerStream.reset();
    }

    public constructor(ws: WebSocket<ClientWrapper>, game: GameServer, public readonly accounts?: AccountStore) {
        this.game = game;
        this.game.clients.add(this);
        this.ws = ws;
        this.lastPingTick = this.connectTick = game.tick;
    }

    /** Accepts the client and creates a camera for it. */
    public acceptClient() {
        this.cork(() => {
            this.write().u8(ClientBound.ServerInfo).stringNT(this.game.gamemode).stringNT(this.game.roomId || config.host).stringNT(this.game.layout).send();
            this.write().u8(ClientBound.PlayerCount).vu(GameServer.globalPlayerCount).send();
            this.write().u8(ClientBound.Accept).vi(this.accessLevel).send();
            this.camera = new ClientCamera(this.game, this);
            this.game.arena.onClientAccepted(this);
            this.game.syncBuildsToClient(this);
        });
    }

    /** Completes handshake for a socket whose Init (0x00) was already authenticated by RoomRouter. */
    public completeHandshake(accessLevel: config.AccessLevel, accountId: string = "", login = 0) {
        if (this.terminated || this.camera) return;
        this.accessLevel = accessLevel;
        this.accountId = accountId;
        this.login = login;
        this.acceptClient();
    }

    /** Coalesces multiple packets sent in the same tick into a single uWS cork buffer when supported. */
    public cork(fn: () => void): void {
        const ws = this.ws;
        if (ws && typeof ws.cork === "function") ws.cork(fn);
        else fn();
    }

    /** Begins per-tick S->C packet batching; nested calls are ref-counted and flushed at depth 0. */
    public beginBatch(): void {
        if (this.batchDepth === 0) {
            this.batchPos = 1;
            this.batchBuf[0] = CLIENT_BOUND_BATCH;
            this.batchCount = 0;
            this.batchFirstStart = 0;
        }
        this.batchDepth++;
    }

    /** Ends per-tick S->C packet batching and flushes any queued packets as one WebSocket message. */
    public endBatch(): void {
        if (this.batchDepth === 0) return;
        this.batchDepth--;
        if (this.batchDepth === 0) this.flushBatch();
    }

    private flushBatch(): void {
        const count = this.batchCount;
        const pos = this.batchPos;
        const firstStart = this.batchFirstStart;
        this.batchCount = 0;
        this.batchPos = 0;
        this.batchFirstStart = 0;
        if (count === 0 || !this.ws || this.terminated) return;
        const payload = count === 1 ? this.batchBuf.subarray(firstStart, pos) : this.batchBuf.subarray(0, pos);
        this.sendRaw(payload);
    }

    /** True when queued WebSocket bytes (plus any in-flight batch) have reached `limitBytes`. */
    public isBackpressured(limitBytes = 49152): boolean {
        const queued = this.batchCount > 0 ? this.batchPos : 0;
        return ((this.ws?.getBufferedAmount?.() ?? 0) + queued) >= limitBytes;
    }

    private sendRaw(data: Uint8Array): void {
        const ws = this.ws;
        if (!ws) return;
        // 0 means queued successfully. A dropped packet breaks the delta chain;
        // reconnect with a new camera instead of sending any more differences.
        // With DEDICATED_COMPRESSOR_16KB, keep tiny pings/empty ticks uncompressed while letting real packets share the sliding window.
        if (ws.send(data, true, data.byteLength >= 24) === 2 && this.ws === ws) ws.close();
    }

    /** Sends data to client. */
    public send(data: Uint8Array) {
        const ws = this.ws;
        if (!ws) throw new Error("Can't write to a closed websocket - shouldn't be referencing a closed client");
        if (this.batchDepth > 0) {
            const len = data.byteLength;
            if (len === 0) return;
            if (this.batchCount > 0 && this.batchPos + 5 + len > BATCH_FLUSH_THRESHOLD) {
                this.flushBatch();
                if (!this.ws || this.terminated) return;
                this.batchPos = 1;
                this.batchBuf[0] = CLIENT_BOUND_BATCH;
            }
            const needed = this.batchPos + 5 + len;
            if (needed > this.batchBuf.length) {
                let nextLen = this.batchBuf.length;
                while (nextLen < needed) nextLen *= 2;
                const grown = new Uint8Array(nextLen);
                grown.set(this.batchBuf.subarray(0, this.batchPos), 0);
                this.batchBuf = grown;
            }
            const buf = this.batchBuf;
            let at = this.batchPos;
            let v = len >>> 0;
            do {
                let part = v & 0x7f;
                v >>>= 7;
                if (v !== 0) part |= 0x80;
                buf[at++] = part;
            } while (v !== 0);
            if (this.batchCount === 0) this.batchFirstStart = at;
            buf.set(data, at);
            this.batchPos = at + len;
            this.batchCount++;
            return;
        }
        this.sendRaw(data);
    }

    /** Handles close event. */
    public onClose(code: number, message: ArrayBuffer) {
        this.ws = null;
        this.batchDepth = 0;
        this.batchCount = 0;
        this.batchPos = 0;

        this.terminate();
    }

    /** Terminates the connection and related things. */
    public terminate() {
        // if there's still a ws connected, close it - onclose handler will then terminate for us
        if (this.terminated) return;
        // What this tick has queued for the client goes out before the socket closes.
        this.batchDepth = 0;
        this.flushBatch();
        if (this.terminated) return;
        if (this.ws) return this.ws.close();

        this.terminated = true;
        this.game.clients.delete(this);

        this.inputs.deleted = true;
        this.inputs.movement.magnitude = 0;

        const player = this.camera?.cameraData.values.player;
        if (
            Entity.exists(player) &&
            TankBody.isTank(player) &&
            player.cameraEntity === this.camera &&
            !player.deletionAnimation &&
            player.hash !== 0
        ) {
            const res = player.handleOwnerDisconnect();
            this.game.arena.onPlayerDisconnectedAlive(this, player, res.countedAsDeath);
        }

        this.game.arena.onClientDisconnected(this);
        if (this.accountId) this.accounts?.flushWeaponKills(this.accountId);
        this.game.onClientRemoved?.(this);

        if (Entity.exists(this.camera)) this.camera.delete();
    }

    /** Handles to incoming messages. */
    public onMessage(buffer: ArrayBuffer, isBinary: boolean) {
        if (!isBinary) return this.terminate();
        const raw = new Uint8Array(buffer);
        if (raw[0] === ServerBound.Ack) {
            this.handleAck(raw);
            return;
        }
        if (raw[0] === 0x00 && raw.byteLength === 1) return this.terminate(); // We do not host ping servers.
        const header = raw[0];
        if (header === ServerBound.Ping) {
            this.lastPingTick = this.game.tick;
            this.send(PING_PACKET);
            return;
        }
        const data = raw.slice();
        if (header === ServerBound.PassageCommit) {
            const reader = this.reader.reset(data);
            reader.at = 1;
            return this.game.arena.commitPassage(this, reader.stringNT());
        }
        if (header === ServerBound.Travel && data.byteLength !== 2) {
            const to = EXPEDITION.enabled[data[2]];
            if (data.byteLength !== 3 || !to || EXPEDITION.solo.includes(to) || parentZone(to) || this.game.gamemode === `expedition/${to}`) return;
        }
        const player = this.camera?.cameraData.values.player;
        if (TankBody.isTank(player) && player.inTransit) return;
        if (header === ServerBound.BeaconRespawn) {
            // Exactly one canonical vu for a camera id, no trailing or truncated bytes.
            if (data.length < 2 || data.length > 4 || !data[data.length - 1]) return;
            const reader = this.reader.reset(data);
            reader.at = 1;
            if (reader.vu() > 0xffff || reader.at !== data.length) return;
        }
        // A mate and a checkpoint are two choices for the same respawn. Last packet wins.
        if (header === ServerBound.Travel) this.incomingCache[ServerBound.BeaconRespawn] = [];
        if (header === ServerBound.BeaconRespawn) this.incomingCache[ServerBound.Travel] = [];
        if (header === ServerBound.Input) {
            // Track rising/falling ability edges and latest autoTurretOff level across EVERY
            // Input packet in the tick so short F taps are never dropped and R toggles apply immediately.
            const r = this.reader.reset(data);
            r.at = 1;
            const flags = r.vu();
            this.inputs.recordAbilityFlag((flags & InputFlags.ability) !== 0);
            // Keep the cursor and direction from the press, even when a different packet supplies WASD.
            if (this.inputs.recordDashFlag(!!(flags & InputFlags.dash)) && !this.inputs.dashPress && !this.inputs.isPossessing) {
                const x = r.vf(), y = r.vf();
                const move = flags & InputFlags.gamepad && r.at < data.length ? r.vf() : movementAngle(flags);
                if (r.at <= data.length && Number.isFinite(x) && Number.isFinite(y) && (move === undefined || Number.isFinite(move))) {
                    this.inputs.dashPress = { x, y, move };
                }
            }
            this.inputs.recordAutoTurretOff((flags & InputFlags.autoTurretOff) !== 0);
            this.hideAllyShots = (flags & InputFlags.hideAllyShots) !== 0;
            if (!this.incomingCache[header]) this.incomingCache[header] = [];
            if (this.incomingCache[header].length) {
                this.inputs.cachedFlags |= flags & 0b110111100001; // WASD, gamepad, level-state autoTurretOff, and edge-tracked ability are not OR-latched.
                return;
            }
            this.incomingCache[header][0] = data;
            return;
        }
        if (!this.incomingCache[header]) this.incomingCache[header] = [];
        if (this.incomingCache[header].length) {
            if (header === ServerBound.SetLoadout || header === ServerBound.Travel || header === ServerBound.BeaconRespawn) {
                // Latest selection within the same tick wins.
                this.incomingCache[header][0] = data;
            } else if (header === ServerBound.TCPInit || header === ServerBound.Chat || header === ServerBound.Spiral) {
                // Separate bounded queues: each packet counts toward its own rate limit.
                const limit = header === ServerBound.TCPInit && this.game.gamemode === "sandbox"
                    ? TUNE_RATE + SANDBOX_CMD_RATE_LIMIT_PER_SEC
                    : header === ServerBound.Spiral ? 4 : 16;
                if (this.incomingCache[header].length < limit) this.incomingCache[header].push(data);
            }
            return;
        }
        this.incomingCache[header][0] = data;
    }

    /** Validates and processes ServerBound.Ack without entering incomingCache or rate limits. */
    private handleAck(data: Uint8Array): void {
        const len = data.byteLength;
        if (len < 2 || len > 6 || !this.camera || this.terminated) return;
        const last = data[len - 1];
        if ((last & 0x80) !== 0) return;
        if (len > 2 && last === 0) return;
        if (len === 6 && last > 0x0f) return;
        let tick = 0;
        let shift = 0;
        for (let i = 1; i < len - 1; ++i) {
            const b = data[i];
            if ((b & 0x80) === 0) return;
            tick |= (b & 0x7f) << shift;
            shift += 7;
        }
        tick = (tick | (last << shift)) >>> 0;
        this.camera.onAck(tick, performance.now());
    }

    /** Parses incoming packets. */
    private handleIncoming(header: number, data: Uint8Array): void {
        if (this.terminated) return;

        const r = this.reader.reset(data);
        r.at = 1;

        const camera = this.camera;

        if (header === ServerBound.Init) {
            if (camera) return this.terminate(); // only one connection;

            const protocolVersion = r.stringNT();
            const catalogHash = r.stringNT();
            if (protocolVersion !== PROTOCOL_VERSION || catalogHash !== CATALOG_HASH) {
                util.log(
                    `Kicking client. Handshake mismatch: version=${JSON.stringify(protocolVersion)} catalog=${JSON.stringify(catalogHash)}`
                );
                util.saveToVLog(
                    `${this.toString()} being kicked, protocol/catalog mismatch (${JSON.stringify(protocolVersion)} / ${JSON.stringify(catalogHash)})`
                );

                this.write().u8(ClientBound.OutdatedClient).stringNT(`${PROTOCOL_VERSION}:${CATALOG_HASH}`).send();
                setTimeout(() => this.terminate(), 100);
                return;
            }

            // Only the socket router can admit a player with a verified account.
            return this.terminate();
        }

        if (!Entity.exists(camera)) return;

        switch (header) {
            case ServerBound.Input: {
                // Beware, this code gets less readable as you scroll
                const previousFlags = this.inputs.flags;
                let flags = (r.vu() & ~InputFlags.hideAllyShots) | this.inputs.cachedFlags;
                if (this.inputs.autoTurretOffRecordedFromWire) {
                    if (this.inputs.autoTurretOffLatest) flags |= InputFlags.autoTurretOff;
                    else flags &= ~InputFlags.autoTurretOff;
                }
                if (this.inputs.abilityHeld) flags |= InputFlags.ability;
                else flags &= ~InputFlags.ability;
                if (this.inputs.dashHeld) flags |= InputFlags.dash;
                else flags &= ~InputFlags.dash;
                if (!this.allowsCheats) flags &= ~CHEAT_FLAGS;
                this.inputs.flags = flags;
                this.inputs.cachedFlags = 0;

                const fov = camera.cameraData.values.FOV;
                const width = (1920 / fov) / 2;
                const height = (1080 / fov) / 2;

                const cx = this.passageInput ? 0 : camera.cameraData.values.cameraX;
                const cy = this.passageInput ? 0 : camera.cameraData.values.cameraY;
                const minX = cx - width;
                const maxX = cx + width;
                const minY = cy - height;
                const maxY = cy + height;

                const mouseX = r.vf();
                const mouseY = r.vf();

                if (!Number.isFinite(mouseX) || !Number.isFinite(mouseY)) break; // Fix NaN recoil exploit

                this.inputs.mouse.x = util.constrain(mouseX, minX, maxX);
                this.inputs.mouse.y = util.constrain(mouseY, minY, maxY);

                const player = camera.cameraData.values.player;
                if (!Entity.exists(player) || !TankBody.isTank(player)) return;
                // No AI
                if (this.inputs.isPossessing && this.accessLevel !== config.AccessLevel.FullAccess) return;
                
                if ((flags & InputFlags.godmode)) {
                    // Legacy DiepCustom `;` dev-tank / godmode hotkey is restricted to FullAccess administrators.
                    if (this.accessLevel === config.AccessLevel.FullAccess) {
                        this.setHasCheated(true);
                        player.setTank(player.currentTank < 0 ? Tank.Basic : DevTank.Developer);
                    }
                }

                if ((flags & InputFlags.rightclick) && !(previousFlags & InputFlags.rightclick) && (player.currentTank === DevTank.Developer || player.currentTank === DevTank.Spectator)) {
                    player.blinkTo(this.inputs.mouse.x, this.inputs.mouse.y);
                    player.entityState |= EntityStateFlags.needsCreate | EntityStateFlags.needsDelete;
                }

                if ((flags & InputFlags.switchtank) && !(previousFlags & InputFlags.switchtank)) {
                    if (this.accessLevel === config.AccessLevel.FullAccess) {
                        this.setHasCheated(true);
                        
                        let tank = player.currentTank;
                        if (tank >= 0) {
                            tank = (tank + TankDefinitions.length - 1) % TankDefinitions.length;

                            while (!TankDefinitions[tank] || (TankDefinitions[tank]?.flags.devOnly && this.accessLevel < config.AccessLevel.FullAccess)) {
                                tank = (tank + TankDefinitions.length - 1) % TankDefinitions.length;
                            }
                        } else {
                            const isDeveloper = this.accessLevel === config.AccessLevel.FullAccess;
                            tank = ~tank;
                            
                            tank = (tank + 1) % DevTankDefinitions.length;
                            while (!DevTankDefinitions[tank] || DevTankDefinitions[tank].flags.devOnly === true && !isDeveloper) {
                                tank = (tank + 1) % DevTankDefinitions.length;
                            }
                            tank = ~tank;
                        }

                        player.setTank(tank);
                    }
                }

                if (flags & InputFlags.levelup) {
                    // Legacy DiepCustom `K` levelup hotkey is restricted to FullAccess administrators.
                    if (this.accessLevel === config.AccessLevel.FullAccess) {
                        this.setHasCheated(true);
                        camera.setLevel(camera.cameraData.values.level + 1);
                    }
                }

                if ((flags & InputFlags.suicide) && (!player.deletionAnimation)) {
                    this.setHasCheated(true);

                    player.destroy();
                    player.onDeath(player);
                    player.onKill(player, player);
                    this.game.arena.onPlayerTankDied(this, player);
                }

                return;
            }
            case ServerBound.Spawn: {
                util.log("Client wants to spawn");
                if (this.game.arena.arenaData.values.flags & ArenaFlags.noJoining) return;
                if (Entity.exists(camera.cameraData.values.player)) return;

                const name = r.stringNT().slice(0, 16);
                const loadoutJson = r.stringNT();

                let loadout: CompactLoadout | null;
                if (loadoutJson.length > 0) {
                    loadout = this.parseAndValidateLoadout(loadoutJson, true);
                    if (!loadout) return;
                    this.nextLoadout = loadout;
                } else {
                    loadout = this.nextLoadout;
                    if (!loadout) {
                        this.notify(
                            JSON.stringify({ code: "INVALID_LOADOUT_SHAPE", params: {} }),
                            0xff4444,
                            6000,
                            LOADOUT_ERROR_NOTIFICATION_ID
                        );
                        return;
                    }
                }

                this.lastSpawnName = name;
                if (this.game.arena.canClientSpawnNow(this)) {
                    this.game.clientsAwaitingSpawn.set(this, { name, loadout });
                } else this.game.arena.respawnAtCheckpoint(this);

                return;
            }
            case ServerBound.SetLoadout: {
                const loadoutJson = r.stringNT();
                const loadout = this.parseAndValidateLoadout(loadoutJson);
                if (!loadout) return;

                if (this.game.arena.tryLiveLoadout(this, loadout)) return;
                // Sandbox live hot-swap while alive (rate-limited to 5/sec alongside ct_* commands)
                if (this.game.arena instanceof SandboxArena) {
                    const livePlayer = camera.cameraData.values.player;
                    if (Entity.exists(livePlayer) && TankBody.isTank(livePlayer) && !livePlayer.deletionAnimation) {
                        this.game.arena.hotSwapClientLoadout(this, loadout);
                        return;
                    }
                }

                this.nextLoadout = loadout;
                const pending = this.game.clientsAwaitingSpawn.get(this);
                if (pending) {
                    pending.loadout = loadout;
                }

                return;
            }
            case ServerBound.StatUpgrade: {
                // Deprecated in CoreTank (ADR-0004): talents come with the loadout.
                return;
            }
            case ServerBound.TankUpgrade: {
                // Deprecated in CoreTank (ADR-0004): vanilla class upgrades are disabled.
                return;
            }
            case ServerBound.ExtensionFound: {
                util.log("Someone is cheating");
                this.ban();

                return;
            }
            case ServerBound.ToRespawn: {
                if (!this.game.arena.canClientDismissDeathScreen(this)) return;
                if (this.game.arena.respawnAtCheckpoint(this)) return;
                // Doesn't matter if the player is alive or not in real diep.
                camera.cameraData.flags &= ~CameraFlags.showingDeathStats;
                if (!Entity.exists(camera.cameraData.values.player)) {
                    camera.setScore(0);
                }

                return;
            }
            case ServerBound.TakeTank: {
                if (!this.allowsCheats || !Entity.exists(camera.cameraData.player)) return;
                if (!this.game.entities.AIs.length) return this.notify("{}", 0x000000, 5000, SERVER_NOTIFICATION_IDS.CANT_CLAIM);
                if (!this.inputs.isPossessing) {
                    const x = camera.cameraData.player.positionData?.values.x || 0;
                    const y = camera.cameraData.player.positionData?.values.y || 0;
                    const AIs = Array.from(this.game.entities.AIs);
                    AIs.sort((a: AI, b: AI) => {
                        const {x: x1, y: y1} = a.owner.getWorldPosition();
                        const {x: x2, y: y2} = b.owner.getWorldPosition();

                        return ((x1 - x) ** 2 + (y1 - y) ** 2) - ((x2 - x) ** 2 + (y2 - y) ** 2);
                    });

                    for (let i = 0; i < AIs.length; ++i) {
                        if ((AIs[i].state !== AIState.possessed) && ((AIs[i].owner.relationsData.values.team === camera.relationsData.values.team && AIs[i].isClaimable) || this.accessLevel === config.AccessLevel.FullAccess)) {
                            if(!this.possess(AIs[i])) continue;
                            return;
                        }
                    }

                    this.notify("{}", 0x000000, 5000, SERVER_NOTIFICATION_IDS.CANT_CLAIM);
                } else {
                    camera.cameraData.FOV = 0.35;
                    this.inputs.deleted = true;
                }

                return;
            }
            case ServerBound.RefreshGear:
                this.game.arena.refreshGear(this);
                return;
            case ServerBound.BeaconRespawn:
            case ServerBound.Travel: {
                const { tick } = this.game, recent = this.travelTicks;
                while (recent.length && tick - recent[0] >= config.tps) recent.shift();
                if (recent.length >= 4) return;
                recent.push(tick);
                if (header === ServerBound.BeaconRespawn) this.game.arena.respawnAtMate(this, r.vu());
                else this.game.arena.travel(this, r.u8(), data.length === 3 ? r.u8() : undefined);
                return;
            }
            case ServerBound.SquadInvite:
                this.game.arena.inviteToSquad(this, r.vu());
                return;
            case ServerBound.SquadInviteByName: {
                if (data.byteLength < 3 || data.byteLength > 68 || data[data.byteLength - 1] !== 0) return;
                this.game.arena.inviteToSquadByName(this, r.string(data.byteLength - r.at - 1));
                return;
            }
            case ServerBound.SquadAnswer:
                this.game.arena.answerSquadInvite(this, r.vu(), r.u8() === 1);
                return;
            case ServerBound.ChatPeers:
                if (data.byteLength !== 1) return;
                this.game.chat.sendPeers(this);
                return;
            case ServerBound.Spiral: {
                if (data.byteLength < 2 || data.byteLength > 514 || data[data.byteLength - 1] !== 0) return;
                const { tick } = this.game, recent = this.spiralTicks;
                while (recent.length && tick - recent[0] >= config.tps) recent.shift();
                if (recent.length >= 8) return;
                recent.push(tick);
                this.game.arena.handleSpiral(this, r.stringNT());
                return;
            }
            case ServerBound.Chat:
                this.game.chat.receive(this, data);
                return;
            case ServerBound.TCPInit:
                if(!config.enableCommands) return;
                const cmd = r.stringNT();
                const argsLength = r.u8();
                const args: string[] = [];
                for(let i = 0; i < argsLength; ++i) {
                    args.push(r.stringNT());
                }
                executeCommand(this, cmd, args);
                return;
            default:
                util.log("Suspicious activies have been evaded")
                return this.ban();
        }
    }

    private get allowsCheats() { return (this.game.arena.arenaData.values.flags & ArenaFlags.canUseCheats) !== 0; }

    /** Defines whether the player used cheats or not. This also defines whether the name is highlighted or not. */
    public setHasCheated(value: boolean) {
        const player = this.camera?.cameraData.values.player;
        if (player && player.nameData) {
            if (value) player.nameData.flags |= NameFlags.highlightedName;
            else player.nameData.flags &= ~NameFlags.highlightedName;
        }

        this.devCheatsUsed = value;
    }

    /** Exposes devCheatsUsed */
    public hasCheated(): boolean {
        return this.devCheatsUsed;
    }

    /** Attempts possession of an AI */
    public possess(ai: AI) {
        if (!this.camera?.cameraData || ai.state === AIState.possessed) return false;

        this.inputs.deleted = true;
        ai.inputs = this.inputs = new ClientInputs(this);
        this.inputs.isPossessing = true;
        ai.state = AIState.possessed;

        // Silly workaround to change color of player when needed
        if (ObjectEntity.isObject(this.camera?.cameraData.values.player)) {
            const color = this.camera.cameraData.values.player.styleData.values.color;
            this.camera.cameraData.values.player.styleData.values.color = -1 as Color;
            this.camera.cameraData.values.player.styleData.color = color;
        }

        this.camera.cameraData.tankOverride = ai.owner.nameData?.values.name || "";
        
        this.camera.cameraData.tank = 53 as Tank;
        
        // AI stats, confirmed by Mounted Turret videos
        for (let i = 0; i < StatCount; ++i) this.camera.cameraData.statLevels[i as Stat] = 0;
        for (let i = 0; i < StatCount; ++i) this.camera.cameraData.statLimits[i as Stat] = 7;
        for (let i = 0; i < StatCount; ++i) this.camera.cameraData.statNames[i as Stat] = "";


        this.camera.cameraData.killedBy = "";
        this.camera.cameraData.player = ai.owner;
        this.camera.cameraData.movementSpeed = ai.movementSpeed;

        if (TankBody.isTank(ai.owner)) {
            // If its a TankBody, set the stats, level, and tank to that of the TankBody
            this.camera.cameraData.tank = ai.owner.cameraEntity.cameraData.values.tank;
            this.camera.setLevel(ai.owner.cameraEntity.cameraData.values.level);
            
            for (let i = 0; i < StatCount; ++i) this.camera.cameraData.statLevels[i as Stat] = ai.owner.cameraEntity.cameraData.statLevels.values[i];
            for (let i = 0; i < StatCount; ++i) this.camera.cameraData.statLimits[i as Stat] = ai.owner.cameraEntity.cameraData.statLimits.values[i];
            for (let i = 0; i < StatCount; ++i) this.camera.cameraData.statNames[i as Stat] = ai.owner.cameraEntity.cameraData.statNames.values[i];

            this.camera.cameraData.FOV = ai.owner.cameraEntity.cameraData.FOV;
        } else if (AbstractBoss.isBoss(ai.owner)) {
            this.camera.setLevel(75);
            this.camera.cameraData.FOV = 0.35;
        } else {
            this.camera.setLevel(30);
            this.camera.cameraData.FOV = 0.35;
        }

        this.camera.cameraData.statsAvailable = 0;
        this.camera.cameraData.score = 0;
        this.camera.entityState = EntityStateFlags.needsCreate | EntityStateFlags.needsDelete;
        this.notify("{}", 0x000000, 15000, SERVER_NOTIFICATION_IDS.SURRENDER_CONTROL);
        return true;
    }

    /** Sends a notification packet to the client. */
    public rewardPvp(event: Parameters<AccountStore["pvpReward"]>[1]): number {
        if (!this.accounts || !this.accountId || this.game.arena instanceof SandboxArena) return 0;
        try {
            const reward = this.accounts.pvpReward(this.accountId,event);
            if (!reward) return 0;
            if (!this.terminated) this.write().u8(ClientBound.PvpReward).stringNT(JSON.stringify(reward)).send();
            return reward.amount;
        } catch (error) {
            console.warn("Failed to credit PvP reward",error);
            return 0;
        }
    }

    public creditStatTrakKill(instanceId: string): void {
        if (!this.accounts || !this.accountId || !instanceId || this.game.arena instanceof SandboxArena) return;
        this.accounts.queueWeaponKills(this.accountId, instanceId, 1);
    }

    /** In a tank or waiting for the next one (including Spiral waiting/spectating/summary), not on the home page. */
    public get isPlaying(): boolean {
        if (this.terminated || !this.camera) return false;
        const { player, flags } = this.camera.cameraData.values;
        return Entity.exists(player) || (flags & (CameraFlags.showingDeathStats | CameraFlags.gameWaitingStart)) !== 0;
    }

    public notify(text: string, color = 0x000000, time = 5000, id = "") {
        const ws = this.ws;
        if(!ws) return; // Prevent server crash due to disconnected players    
        this.write().u8(ClientBound.Notification).stringNT(text).u32(color).float(time).stringNT(id).send();
    }

    /** Bans the ip from all servers until restart. */
    public ban() {
        const ws = this.ws;
        if(!ws) return;

        util.saveToLog("IP Banned", "Banned " + ws.getUserData().ipAddress + this.toString(true), 0xEE326A);
        if (this.accessLevel >= config.unbannableLevelMinimum) {
            util.saveToLog("IP Ban Cancelled", "Cancelled ban on " + ws.getUserData().ipAddress + this.toString(true), 0x6A32EE);
            return;
        }

        bannedClients.add(ws.getUserData().ipAddress)

        for (const client of this.game.clients) {
            if(client.ws?.getUserData().ipAddress === ws.getUserData().ipAddress) client.terminate();
        }
    }
    
    /** Decodes and validates a wire loadout JSON string; sends structured loadout_error notification on failure. */
    private parseAndValidateLoadout(loadoutJson: string, spawning = false): CompactLoadout | null {
        if (this.accounts && !(this.game.arena instanceof SandboxArena)) {
            const result = spawning ? this.game.arena.resolveSpawnLoadout(this, loadoutJson) : this.accounts.resolveLoadout(this.accountId, loadoutJson);
            if (!result) return null;
            if (result.build) return result.build;
            this.notify(JSON.stringify(result.error), 0xff4444, 6000, LOADOUT_ERROR_NOTIFICATION_ID);
            return null;
        }
        let loadout: CompactLoadout;
        try {
            loadout = decodeCompactLoadout(loadoutJson);
        } catch (err) {
            const wireErr = err instanceof CodecError
                ? toWireLoadoutError(err)
                : { code: "INVALID_JSON", params: {} };
            this.notify(JSON.stringify(wireErr), 0xff4444, 6000, LOADOUT_ERROR_NOTIFICATION_ID);
            return null;
        }

        const validation = validateLoadout(loadout);
        if (!validation.valid) {
            const wireErr = toWireLoadoutError(validation.errors[0]);
            this.notify(JSON.stringify(wireErr), 0xff4444, 6000, LOADOUT_ERROR_NOTIFICATION_ID);
            return null;
        }

        return loadout;
    }

    /** Queues a server-initiated respawn using this client's saved `nextLoadout` (Sandbox and Expedition). */
    public queueSavedRespawn(name: string = this.lastSpawnName): boolean {
        const camera = this.camera;
        if (!Entity.exists(camera) || Entity.exists(camera.cameraData.values.player)) return false;
        if (!this.nextLoadout) return false;
        this.game.clientsAwaitingSpawn.set(this, { name: name.slice(0, 16), loadout: this.nextLoadout });
        return true;
    }

    public createAndSpawnPlayer(name: string, loadout: (CompactLoadout & { ownedId?: string; level?: number; power?: number; temper?: number }) | null = this.nextLoadout) {
        const camera = this.camera;
        if (!Entity.exists(camera) || !loadout) return;
        if (this.accounts && !(this.game.arena instanceof SandboxArena)) {
            loadout = this.parseAndValidateLoadout(loadout.ownedId ?? "", true);
            if (!loadout) return;
        }
        this.nextLoadout = loadout;
        this.lastSpawnName = name;
        try { this.accounts?.squads.enter(this.accountId, this.game.gamemode); }
        catch (err) { console.warn("Entering with the squad failed", err); }

        camera.cameraData.values.statsAvailable = 0;
        camera.cameraData.values.level = 1;
        camera.cameraData.values.respawnLevel = 0;

        for (let i = 0; i < StatCount; ++i) {
            camera.cameraData.values.statLevels.values[i] = 0;
        }

        const buildRecord = this.game.registerBuild(loadout.core, loadout.weapons);
        const tank = camera.cameraData.player = camera.relationsData.owner = camera.relationsData.parent = new TankBody(this.game, camera, this.inputs, true);
        tank.power = loadout.power ?? 0;
        tank.coreTemper = clampCoreTemper(loadout.temper ?? 0);
        this.game.arena.assignTeamBeforeLoadout(tank, this);
        tank.applyLoadout(loadout, buildRecord.buildId);
        tank.nameData.values.name = name;

        camera.setLevel(loadout.level ?? config.maxPlayerLevel);
        camera.setScore(0);
        tank.scoreReward = 0;
        camera.cameraData.statsAvailable = 0;
        tank.calculateStatData();
        tank.healthData.health = tank.healthData.values.maxHealth;
        camera.setFieldFactor(tank.definition.fieldFactor);

        if (this.hasCheated()) this.setHasCheated(true);

        // Force-send a creation to the client - Only if it is not new
        camera.entityState = EntityStateFlags.needsCreate | EntityStateFlags.needsDelete;
        camera.spectatee = null;
        this.inputs.isPossessing = false;
        this.inputs.movement.magnitude = 0;
        this.inputs.cachedFlags &= ~InputFlags.ability;
        this.inputs.resetAbilityEdges();

        this.game.arena.spawnPlayer(tank, this); // Should be last
        if (this.passageInput) {
            this.passageInput = false;
            this.inputs.mouse.add(tank.positionData.values);
            this.applyMovement();
        }
        this.game.arena.onPlayerTankSpawned(this, tank);
        this.game.chat.onSpawn(this);
    }

    private applyMovement() {
        const movement: VectorAbstract = { x: 0, y: 0 };

        if (this.inputs.flags & InputFlags.up) movement.y -= 1;
        if (this.inputs.flags & InputFlags.down) movement.y += 1;
        if (this.inputs.flags & InputFlags.right) movement.x += 1;
        if (this.inputs.flags & InputFlags.left) movement.x -= 1;
        if (movement.x || movement.y) {
            const angle = Math.atan2(movement.y, movement.x);

            const magnitude = util.constrain(Math.sqrt(movement.x ** 2 + movement.y ** 2), -1, 1);

            this.inputs.movement.magnitude = magnitude;
            this.inputs.movement.angle = angle;
        }
    }

    public tick(tick: number) {
        this.applyMovement();
        for (let header = 0; header <= this.incomingCache.length; ++header) {
            if (header === ServerBound.Ping) continue;

            if (this.incomingCache[header]?.length === 1) this.handleIncoming(header, this.incomingCache[header][0]);
            else if (this.incomingCache[header]?.length > 1) {
                for (let i = 0, len = this.incomingCache[header].length; i < len; ++i) this.handleIncoming(header, this.incomingCache[header][i]);
            } else continue;
            this.incomingCache[header] = [];
        }
        if (!this.camera) {
            if (tick === this.connectTick + 300) {
                return this.terminate();
            }
        } else if (this.inputs.deleted) {
            this.inputs = new ClientInputs(this);
            this.camera.cameraData.player = null;
            this.camera.cameraData.respawnLevel = 0;
            this.camera.cameraData.cameraX = this.camera.cameraData.cameraY = 0;
            this.camera.cameraData.flags &= ~CameraFlags.showingDeathStats;
        }

        if (tick >= this.lastPingTick + 60 * config.tps) {
            return this.terminate();
        }
    }
    /** toString override from base Object. Adds debug info */
    public toString(verbose: boolean = false): string {
        const tokens: string[] = [];

        if (this.camera?.cameraData?.player?.nameData?.name) tokens.push("name=" + JSON.stringify(this.camera?.cameraData?.player?.nameData?.name));
        if (verbose) {
            if (this.ws) tokens.push("ip=" + this.ws.getUserData().ipAddress);
            if (this.game.gamemode) tokens.push("game.gamemode=" + this.game.gamemode);
        }
        if (this.terminated) tokens.push("(terminated)");
        if (!tokens.length) return `Client(${this.accessLevel}) {}`

        return `Client(${this.accessLevel}) { ${tokens.join(', ')} }`
    }
}
