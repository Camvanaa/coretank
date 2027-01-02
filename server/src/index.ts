import { AccountStore } from "./accounts/store";
import { registerAccounts } from "./accounts/http";
import { IssueStore, issuesFile } from "./accounts/issues";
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

import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib";
import { App, DEDICATED_COMPRESSOR_16KB, SHARED_DECOMPRESSOR, WebSocket, WebSocketBehavior } from "uWebSockets.js";
import Client, { ClientWrapper } from "./Client";
import * as config from "./config"
import * as util from "./util";
import GameServer, { bannedClients } from "./Game";
export { bannedClients };
import TankDefinitions from "./Const/TankDefinitions";
import { commandDefinitions } from "./Const/Commands";
import SandboxArena from "./Gamemodes/Sandbox";
import "./coretank/program/register";
import { SandboxTuning, tuningFile } from "./coretank/sandbox/Tuning";
import { ClientBound, ColorsHexCode, ServerBound } from "./Const/Enums";
import {
    ROOM_FULL_WS_CLOSE_CODE,
    FIRSTFORGE_LOCKED_WS_CLOSE_CODE,
    INSIDE_ONLY_WS_CLOSE_CODE,
    INSIDE_ONLY_WS_CLOSE_REASON,
    ROOM_FULL_WS_CLOSE_REASON,
    ROOM_NOT_FOUND_WS_CLOSE_CODE,
    ROOM_NOT_FOUND_WS_CLOSE_REASON,
    SANDBOX_ADMIN_WS_CLOSE_CODE,
    SANDBOX_ADMIN_WS_CLOSE_REASON,
    SIGNED_IN_ELSEWHERE_WS_CLOSE_CODE,
    SIGNED_IN_ELSEWHERE_WS_CLOSE_REASON,
    SERVER_NOTIFICATION_IDS,
} from "../../shared/src";
import {
    RoomRouter,
    authenticateInit,
    encodeOutdatedClientPacket,
    encodeSandboxRefusal,
    parseInitPacket,
} from "./coretank/modes/roomRouter";

import { watchZones } from "./expedition/counts";
import { connectSquadChat, supervise } from "./expedition/manager";
import { Fields } from "./expedition/Fields";
import { SpiralManager } from "./expedition/Spiral";
import { PASSAGE, PYRAMID_SHUFFLE } from "../../shared/src/expedition";
import { zoneClass } from "./expedition/Colosseum";
import { WorldEventBus } from "./coretank/worldBus";
import { getMatchLogWriter } from "./coretank/matchLog";

function flushMatchLog(timeoutMs = 500): Promise<void> {
    const writer = getMatchLogWriter();
    if (!writer) return Promise.resolve();
    return Promise.race([
        writer.flush().catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
}

if (process.argv[2] === "--expedition") supervise();
else serve(process.argv[2] === "--zone");

function serve(zone: boolean) {
const Area = zone ? zoneClass(process.argv[3]) : Fields;
const service = zone ? process.argv[3] : "pvp";
let exiting = false;
let shutdownAccounts: AccountStore | undefined;
const shutdownAndExit = () => {
    if (exiting) return;
    exiting = true;
    shutdownAccounts?.flushWeaponKills();
    void flushMatchLog(500).finally(() => {
        shutdownAccounts?.flushWeaponKills();
        process.exit(0);
    });
};
if (zone) process.once("disconnect", shutdownAndExit);
process.once("SIGTERM", shutdownAndExit);
process.once("SIGINT", shutdownAndExit);
const HOST = config.serverHost;
const PORT = config.serverPort;
const ENABLE_API = config.enableApi && config.apiLocation;
const PENDING_INIT_TIMEOUT_MS = 12_000;
const RAW_PING_PACKET = new Uint8Array([ClientBound.Ping]);

interface StaticJsonAsset {
    readonly raw: Buffer;
    readonly gz: Buffer;
    readonly br: Buffer;
    readonly etag: string;
}

function makeStaticJson(value: unknown): StaticJsonAsset {
    const raw = Buffer.from(JSON.stringify(value), "utf8");
    const etag = `"${createHash("sha256").update(raw).digest("hex").slice(0, 16)}"`;
    const gz = gzipSync(raw, { level: 9 });
    const br = brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9 } });
    return { raw, gz, br, etag };
}

function serveStaticJson(
    res: Parameters<Parameters<ReturnType<typeof App>["get"]>[1]>[0],
    req: Parameters<Parameters<ReturnType<typeof App>["get"]>[1]>[1],
    asset: StaticJsonAsset,
): void {
    const inm = req.getHeader("if-none-match");
    if (inm === asset.etag) {
        res.writeStatus("304 Not Modified")
            .writeHeader("ETag", asset.etag)
            .writeHeader("Cache-Control", "public, max-age=300")
            .writeHeader("Vary", "Accept-Encoding")
            .end();
        return;
    }
    const ae = req.getHeader("accept-encoding");
    let body = asset.raw;
    let encoding = "";
    if (ae && /(?:^|,)\s*br(?:\s*;|\s*,|\s*$)/i.test(ae) && asset.br.byteLength < body.byteLength) {
        body = asset.br;
        encoding = "br";
    } else if (ae && /(?:^|,)\s*gzip(?:\s*;|\s*,|\s*$)/i.test(ae) && asset.gz.byteLength < body.byteLength) {
        body = asset.gz;
        encoding = "gzip";
    }
    res.writeStatus("200 OK")
        .writeHeader("Content-Type", "application/json")
        .writeHeader("ETag", asset.etag)
        .writeHeader("Cache-Control", "public, max-age=300")
        .writeHeader("Vary", "Accept-Encoding");
    if (encoding) res.writeHeader("Content-Encoding", encoding);
    res.end(body);
}

const STATIC_TANKS = ENABLE_API ? makeStaticJson(TankDefinitions) : null;
const STATIC_COMMANDS = ENABLE_API ? makeStaticJson(config.enableCommands ? Object.values(commandDefinitions) : []) : null;
const STATIC_COLORS = ENABLE_API ? makeStaticJson(ColorsHexCode) : null;

if (ENABLE_API) util.log(`Rest API hosting is enabled and is now being hosted at /${config.apiLocation}`);

const connections = new Map<string, number>();
const pending = new Map<string, number>();
const openings = new Map<string, number>();
const reservations = new Set<string>();
const releases = new Set<number>();
const allClients = new Set<Client>();
const roomRouter = new RoomRouter({ autoSweep: true, sweepIntervalMs: 1000 });
const app = App({});
if (process.env.NODE_ENV === "production" && !process.env.CORETANK_DB) throw new Error("Set CORETANK_DB for production");
const dbPath = process.env.CORETANK_DB || ":memory:";
const accounts = new AccountStore(dbPath);
shutdownAccounts = accounts;
const worldEvents = new WorldEventBus(accounts, service);
worldEvents.install();
if (!zone) {
    registerAccounts(app, accounts, config.trustProxy, new IssueStore(issuesFile(dbPath)));
    const file = tuningFile(dbPath, process.env.CORETANK_TUNING);
    const tuning = SandboxArena.tuning = new SandboxTuning(file, (state, changed) => {
        const json = JSON.stringify(state);
        for (const { arena } of GameServer.activeGames) {
            if (arena instanceof SandboxArena) arena.updateTuning(json, changed);
        }
    });
    if (file) {
        process.once("exit", () => tuning.close());
    }
}
// The zones listen right after this server unless EXPEDITION_PORT says otherwise.
const zoneCounts = zone ? null : watchZones(Number(process.env.EXPEDITION_PORT || PORT + 1));

/** One login per account (docs/plan/10-progression.md): ends its connections from before the given login. */
function closeOlder(account: string, login: number): void {
    for (const client of allClients) {
        if (client.accountId === account && client.login < login) client.ws?.end(SIGNED_IN_ELSEWHERE_WS_CLOSE_CODE, SIGNED_IN_ELSEWHERE_WS_CLOSE_REASON);
    }
}
// Logins in the other processes: PvP and every zone have one each, on the same database.
let lastLogin = 0;
let statTrakTicks = 0;
let zoneArena: Fields | undefined, spiral: SpiralManager | undefined;
function release(login: number) {
    try { accounts.release(login); releases.delete(login); }
    catch { releases.add(login); }
}
setInterval(() => {
    openings.clear();
    for (const login of releases) release(login);
    try {
        for (const { id, owner } of accounts.loginsSince(lastLogin)) {
            lastLogin = id;
            closeOlder(owner, id);
        }
    } catch (err) { console.warn("Reading logins failed", err); }
    worldEvents.poll();
    if (++statTrakTicks >= 5) {
        statTrakTicks = 0;
        accounts.flushWeaponKills();
    }
    spiral?.sweep();
    zoneArena?.checkMazeShift();
}, 1000).unref();

// deploy/release-beta.sh puts this file into the running release while the next one waits, which starts without it.
const NOTICE_FILE = join(dirname(process.argv[1]), "../notice.json");
let noticedAt = 0;
const sendNotice = (client: Client): void => client.notify("{}", 0x2f80d8, 15000, SERVER_NOTIFICATION_IDS.UPDATE_PENDING);
setInterval(() => {
    const time = statSync(NOTICE_FILE, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (time === noticedAt) return;
    noticedAt = time;
    if (time) for (const client of allClients) sendNotice(client);
}, 2000).unref();

function clearPendingTimer(userData: ClientWrapper): void {
    if (userData.pendingTimeout) {
        clearTimeout(userData.pendingTimeout);
        userData.pendingTimeout = null;
    }
}

function decrement(counts: Map<string, number>, ip: string) {
    const n = counts.get(ip) ?? 0;
    if (n <= 1) counts.delete(ip);
    else counts.set(ip, n - 1);
}

function route(ws: WebSocket<ClientWrapper>, userData: ClientWrapper, accessLevel: config.AccessLevel, accountId: string, login: number) {
    const admit = (game: GameServer) => {
        const client = new Client(ws, game, accounts);
        allClients.add(client);
        userData.client = client;
        client.completeHandshake(accessLevel, accountId, login);
        if (noticedAt) sendNotice(client);
    };
    if (userData.gamemode === "sandbox") {
        if (accessLevel < config.AccessLevel.FullAccess) {
            ws.send(encodeSandboxRefusal(SERVER_NOTIFICATION_IDS.SANDBOX_ADMIN), true, false);
            return ws.end(SANDBOX_ADMIN_WS_CLOSE_CODE, SANDBOX_ADMIN_WS_CLOSE_REASON);
        }
        const alloc = roomRouter.acquireSandboxRoom(userData.roomCode ?? "");
        if (!alloc.ok) {
            if (alloc.reason === "room_not_found") {
                ws.send(encodeSandboxRefusal(SERVER_NOTIFICATION_IDS.ROOM_NOT_FOUND, alloc.code), true, false);
                return ws.end(ROOM_NOT_FOUND_WS_CLOSE_CODE, ROOM_NOT_FOUND_WS_CLOSE_REASON);
            }
            ws.send(GameServer.encodeRoomFullNotification(alloc.gamemode, alloc.maxPlayers), true, false);
            return ws.end(ROOM_FULL_WS_CLOSE_CODE, ROOM_FULL_WS_CLOSE_REASON);
        }
        return admit(alloc.room.game);
    }
    const spiralRoom = !userData.reserved && userData.gamemode === Fields.GAMEMODE_ID
        ? spiral?.routeAccount(accountId) ?? null
        : null;
    if (spiralRoom) return admit(spiralRoom);
    const game = roomRouter.getStaticRoom(userData.gamemode);
    if (!game) return ws.close();
    if (!userData.reserved && game.clients.size + reservations.size >= game.maxPlayers) {
        ws.send(GameServer.encodeRoomFullNotification(game.gamemode, game.maxPlayers), true, false);
        return ws.end(ROOM_FULL_WS_CLOSE_CODE, ROOM_FULL_WS_CLOSE_REASON);
    }
    admit(game);
}

function stripDemoMountPrefix(url: string): string {
    const match = /^\/demo\/[A-Za-z0-9_-]+(\/.*|$)/.exec(url);
    return match ? (match[1] || "/") : url;
}

app.ws("/*", {
    compression: DEDICATED_COMPRESSOR_16KB | SHARED_DECOMPRESSOR,
    maxBackpressure: 64 * 1024,
    closeOnBackpressureLimit: true,
    sendPingsAutomatically: true,
    maxPayloadLength: config.wssMaxMessageSize,
    idleTimeout: 10,
    upgrade: (res, req, context) => {
        const realIp = config.trustProxy ? req.getHeader("x-real-ip") : "";
        const rawPath = stripDemoMountPrefix(req.getUrl()).slice(1);
        if (zone ? rawPath !== Area.GAMEMODE_ID : rawPath !== "sandbox" && !rawPath.startsWith("sandbox/")) {
            return res.writeStatus("404 Not Found").end();
        }
        const query = req.getQuery();
        let gamemode = rawPath;
        let roomCode = "";
        if (rawPath.startsWith("sandbox/")) {
            gamemode = "sandbox";
            try { roomCode = decodeURIComponent(rawPath.slice("sandbox/".length)); }
            catch { return res.writeStatus("400 Bad Request").end(); }
        } else if (rawPath === "sandbox" && query) {
            const params = new URLSearchParams(query);
            roomCode = params.get("room") ?? "";
        }
        res.upgrade(
            {
                client: null,
                ipAddress: realIp,
                gamemode,
                roomCode,
                pendingInit: false,
                countedConnection: false,
                pendingTimeout: null,
            } as ClientWrapper,
            req.getHeader('sec-websocket-key'),
            req.getHeader('sec-websocket-protocol'),
            req.getHeader('sec-websocket-extensions'),
            context);
    },
    open: (ws: WebSocket<ClientWrapper>) => {
        const userData = ws.getUserData();
        const ipAddress = (config.trustProxy && userData.ipAddress) || Buffer.from(ws.getRemoteAddressAsText()).toString();
        let conns = 0;
        if (connections.has(ipAddress)) conns = connections.get(ipAddress) as number;
        const waiting = pending.get(ipAddress) ?? 0, opened = openings.get(ipAddress) ?? 0;
        if (conns >= config.connectionsPerIp || bannedClients.has(ipAddress) || zone && (waiting >= 32 || opened >= 64)) {
            return ws.close();
        }
        if (zone) {
            pending.set(ipAddress, waiting + 1);
            openings.set(ipAddress, opened + 1);
            userData.pendingIp = true;
        }
        connections.set(ipAddress, conns + 1);
        userData.ipAddress = ipAddress;
        userData.countedConnection = true;
        userData.pendingInit = true;
        userData.pendingTimeout = setTimeout(() => {
            userData.pendingTimeout = null;
            if (userData.pendingInit && !userData.client) ws.close();
        }, PENDING_INIT_TIMEOUT_MS);
    },
    message: (ws: WebSocket<ClientWrapper>, message, isBinary) => {
        const userData = ws.getUserData();
        if (userData.client) {
            userData.client.onMessage(message, isBinary);
            return;
        }
        if (!userData.pendingInit) {
            // Only these two packets can precede admission on a reserved connection.
            if (userData.reserved && isBinary) {
                const header = new Uint8Array(message)[0];
                if (header === ServerBound.Spawn) userData.reserved.spawn = message.slice(0);
                if (header === ServerBound.Input) userData.reserved.input = message.slice(0);
            }
            return;
        }
        if (!isBinary) {
            ws.close();
            return;
        }
        const data = new Uint8Array(message).slice();
        if (data.byteLength === 0 || (data[0] === 0x00 && data.byteLength === 1)) {
            ws.close();
            return;
        }
        if (data[0] === ServerBound.Ping) {
            ws.send(RAW_PING_PACKET, true, false);
            return;
        }
        if (data[0] !== ServerBound.Init) {
            return;
        }

        clearPendingTimer(userData);
        userData.pendingInit = false;

        if (zone && zoneArena?.isShifting()) {
            return ws.end(PYRAMID_SHUFFLE.closeCode, SERVER_NOTIFICATION_IDS.MAZE_SHIFT);
        }

        const parsed = parseInitPacket(data);
        const auth = authenticateInit(parsed, accounts, zone ? service : undefined);
        if (!auth.ok) {
            if (auth.reason === "firstforge_locked") return ws.end(FIRSTFORGE_LOCKED_WS_CLOSE_CODE, auth.reason);
            if (auth.reason === "inside_only") return ws.end(INSIDE_ONLY_WS_CLOSE_CODE, INSIDE_ONLY_WS_CLOSE_REASON);
            if (auth.reason === "invalid_key") return ws.end(4003, "invalid_key");
            if (auth.reason === "signed_in_elsewhere") return ws.end(SIGNED_IN_ELSEWHERE_WS_CLOSE_CODE, SIGNED_IN_ELSEWHERE_WS_CLOSE_REASON);
            if (auth.reason === "outdated") {
                ws.send(encodeOutdatedClientPacket(), true, false);
                userData.pendingTimeout = setTimeout(() => {
                    userData.pendingTimeout = null;
                    ws.close();
                }, 100);
            } else {
                ws.close();
            }
            return;
        }

        const transfer = parsed.ticket ? { ticket: parsed.ticket, page: parsed.pageId, attempt: parsed.attempt } : undefined;
        if (transfer) {
            const game = roomRouter.getStaticRoom(userData.gamemode);
            if (!game || reservations.has(transfer.ticket) || game.clients.size + reservations.size >= game.maxPlayers) {
                return ws.end(ROOM_FULL_WS_CLOSE_CODE, ROOM_FULL_WS_CLOSE_REASON);
            }
            userData.reserved = { ticket: transfer.ticket };
            reservations.add(transfer.ticket);
            ws.send(new Uint8Array([ClientBound.PassageReady]), true, false);
        } else closeOlder(auth.accountId, auth.login);

        const deadline = Date.now() + PASSAGE.timeoutMs + 500;
        const enter = () => {
            userData.pendingTimeout = null;
            const overdue = Date.now() >= deadline;
            if (overdue && transfer) return ws.close();
            if (zone && zoneArena?.isShifting()) {
                if (userData.reserved) {
                    reservations.delete(userData.reserved.ticket);
                    userData.reserved = undefined;
                }
                return ws.end(PYRAMID_SHUFFLE.closeCode, SERVER_NOTIFICATION_IDS.MAZE_SHIFT);
            }
            const reserved = userData.reserved;
            let login: ReturnType<AccountStore["admit"]>;
            try {
                login = reserved && !reserved.spawn ? "waiting" : accounts.admit(auth.accountId, auth.login, service, transfer, overdue);
            } catch { return ws.close(); }
            if (login === "waiting") {
                userData.pendingTimeout = setTimeout(enter, 20);
                return;
            }
            if (login === "locked") return ws.end(FIRSTFORGE_LOCKED_WS_CLOSE_CODE, SERVER_NOTIFICATION_IDS.FIRSTFORGE_LOCKED);
            if (login === "inside_only") return ws.end(INSIDE_ONLY_WS_CLOSE_CODE, INSIDE_ONLY_WS_CLOSE_REASON);
            if (login === null) return transfer ? ws.close() : ws.end(SIGNED_IN_ELSEWHERE_WS_CLOSE_CODE, SIGNED_IN_ELSEWHERE_WS_CLOSE_REASON);
            userData.admission = login;
            if (userData.pendingIp) decrement(pending, userData.ipAddress);
            userData.pendingIp = false;
            route(ws, userData, auth.accessLevel, auth.accountId, login);
            if (reserved) {
                reservations.delete(reserved.ticket);
                userData.reserved = undefined;
            }
            if (reserved?.spawn && userData.client) {
                userData.client.passageInput = !!reserved.input;
                userData.client.onMessage(reserved.spawn, true);
                if (reserved.input) userData.client.onMessage(reserved.input, true);
            }
        };
        enter();
    },
    close: (ws: WebSocket<ClientWrapper>, code, message) => {
        const userData = ws.getUserData();
        clearPendingTimer(userData);
        userData.pendingInit = false;
        if (userData.countedConnection) {
            decrement(connections, userData.ipAddress);
            userData.countedConnection = false;
        }
        if (userData.pendingIp) decrement(pending, userData.ipAddress);
        if (userData.reserved) reservations.delete(userData.reserved.ticket);
        if (userData.client) {
            userData.client.onClose(code, message);
            allClients.delete(userData.client);
            userData.client = null;
        }
        if (userData.admission) release(userData.admission);
    }
} as WebSocketBehavior<ClientWrapper>);

app.get("/*", (res, req) => {
    const reqUrl = stripDemoMountPrefix(req.getUrl());
    util.saveToVLog("Incoming request to " + reqUrl);
    res.onAborted(() => {});
    if (ENABLE_API && reqUrl.startsWith(`/${config.apiLocation}`)) {
        switch (reqUrl.slice(config.apiLocation.length + 1)) {
            case "/":
                res.writeStatus("200 OK").end();
                return;
            case "/tanks":
                serveStaticJson(res, req, STATIC_TANKS!);
                return;
            case "/servers":
                res.writeStatus("200 OK")
                    .writeHeader("Content-Type", "application/json")
                    .writeHeader("Cache-Control", "no-store")
                    .end(JSON.stringify(roomRouter.listServerEntries().map(entry => {
                        if (entry.gamemode !== Fields.GAMEMODE_ID) return entry;
                        const players = spiral ? (entry.players ?? 0) + spiral.playerCount : entry.players;
                        return zoneCounts ? { ...entry, players, zones: zoneCounts() } : { ...entry, players };
                    })));
                return;
            case "/online": {
                let playing = 0;
                for (const client of allClients) if (client.isPlaying) playing++;
                res.writeStatus("200 OK")
                    .writeHeader("Content-Type", "application/json")
                    .writeHeader("Cache-Control", "no-store")
                    .end(JSON.stringify({ playing }));
                return;
            }
            case "/commands":
                serveStaticJson(res, req, STATIC_COMMANDS!);
                return;
            case "/colors":
                serveStaticJson(res, req, STATIC_COLORS!);
                return;
        }
    }

    res.writeStatus("404 Not Found").end();
});

app.listen(HOST, PORT, (success) => {
    if (!success) throw new Error("Server failed");
    accounts.restartService(service);

    util.log(`Listening on ${HOST}:${PORT}`);

    if (zone) {
        const fields = new GameServer(Area, process.argv[3]);
        connectSquadChat(process.argv[3], fields.chat);
        const arena = fields.arena as Fields;
        zoneArena = arena;
        arena.attachWorldEvents(accounts, worldEvents);
        arena.reload();
        setInterval(() => arena.reload(), 60000).unref();
        if (process.argv[3] === "fields") {
            spiral = new SpiralManager(fields, accounts);
            arena.attachSpiral(spiral);
            process.once("exit", () => spiral?.shutdownAll());
        }
        if (process.argv[3] === "pyramid") {
            arena.onMazeShiftExit = (nextSeed) => {
                if (exiting) return;
                exiting = true;
                if (process.send) {
                    try { process.send({ type: "pyramid_shuffled", nextSeed }); } catch {}
                }
                fields.shutdown();
                accounts.flushWeaponKills();
                void Promise.all([
                    new Promise<void>((resolve) => setTimeout(resolve, 50)),
                    flushMatchLog(450),
                ]).finally(() => {
                    try {
                        accounts.flushWeaponKills();
                        accounts.restartService(service);
                        accounts.close();
                    } catch {}
                    process.exit(0);
                });
            };
        }
        roomRouter.registerStaticRoom(fields);
        return;
    }
    roomRouter.registerDynamicMode("sandbox", "Sandbox");
    roomRouter.registerDynamicMode(Fields.GAMEMODE_ID, "Expedition");
    util.saveToLog("Servers up", "All servers booted up.", 0x37F554);
    util.log("Dumping endpoint -> gamemode routing table");
    for (const entry of roomRouter.listServerEntries()) console.log("> " + `${HOST}:${config.serverPort}/${entry.gamemode}`.padEnd(40, " ") + " -> " + entry.name);
});

}

process.on("uncaughtException", (error) => {
    util.saveToLog("Uncaught Exception", '```\n' + error.stack + '\n```', 0xFF0000);

    throw error;
});
