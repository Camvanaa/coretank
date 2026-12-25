import { AccountStore } from "./accounts/store";
import { registerAccounts } from "./accounts/http";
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

import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import { App, SHARED_COMPRESSOR, WebSocket, WebSocketBehavior } from "uWebSockets.js";
import Client, { ClientWrapper } from "./Client";
import * as config from "./config"
import * as util from "./util";
import GameServer, { bannedClients } from "./Game";
export { bannedClients };
import TankDefinitions from "./Const/TankDefinitions";
import { commandDefinitions } from "./Const/Commands";
import { ClientBound, ColorsHexCode, ServerBound } from "./Const/Enums";
import {
    ROOM_FULL_WS_CLOSE_CODE,
    ROOM_FULL_WS_CLOSE_REASON,
    ROOM_NOT_FOUND_WS_CLOSE_CODE,
    ROOM_NOT_FOUND_WS_CLOSE_REASON,
    SIGNED_IN_ELSEWHERE_WS_CLOSE_CODE,
    SIGNED_IN_ELSEWHERE_WS_CLOSE_REASON,
    SERVER_NOTIFICATION_IDS,
} from "../../shared/src";
import {
    RoomRouter,
    authenticateInit,
    encodeOutdatedClientPacket,
    encodeRoomNotFoundNotification,
    parseInitPacket,
} from "./coretank/modes/roomRouter";

import FFAArena, { NoviceFFA } from "./Gamemodes/FFA";

import { watchZones } from "./expedition/counts";
import { supervise } from "./expedition/manager";
import { Fields } from "./expedition/Fields";
import { zoneClass } from "./expedition/Colosseum";

if (process.argv[2] === "--expedition") supervise();
else serve(process.argv[2] === "--zone");

function serve(zone: boolean) {
const Area = zone ? zoneClass(process.argv[3]) : Fields;
if (zone) process.once("disconnect", () => process.exit(0));
const HOST = config.serverHost;
const PORT = config.serverPort;
const ENABLE_API = config.enableApi && config.apiLocation;
const PENDING_INIT_TIMEOUT_MS = 12_000;
const RAW_PING_PACKET = new Uint8Array([ClientBound.Ping]);

if (ENABLE_API) util.log(`Rest API hosting is enabled and is now being hosted at /${config.apiLocation}`);

const connections = new Map<string, number>();
const allClients = new Set<Client>();
const roomRouter = new RoomRouter({ autoSweep: true, sweepIntervalMs: 1000 });
const app = App({});
if (process.env.NODE_ENV === "production" && !process.env.CORETANK_DB) throw new Error("Set CORETANK_DB for production");
const accounts = new AccountStore(process.env.CORETANK_DB || ":memory:");
if (!zone) registerAccounts(app, accounts, config.trustProxy);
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
let zoneArena: Fields | undefined, readSupers = false;
setInterval(() => {
    try {
        for (const { id, owner } of accounts.loginsSince(lastLogin)) {
            lastLogin = id;
            closeOlder(owner, id);
        }
    } catch (err) { console.warn("Reading logins failed", err); }
    readSupers = !readSupers;
    if (readSupers) zoneArena?.readSuperEvents();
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

app.ws("/*", {
    compression: SHARED_COMPRESSOR,
    maxBackpressure: 64 * 1024,
    closeOnBackpressureLimit: true,
    sendPingsAutomatically: true,
    maxPayloadLength: config.wssMaxMessageSize,
    idleTimeout: 10,
    upgrade: (res, req, context) => {
        const realIp = config.trustProxy ? req.getHeader("x-real-ip") : "";
        const rawPath = req.getUrl().slice(1);
        if (zone && rawPath !== Area.GAMEMODE_ID) return res.writeStatus("404 Not Found").end();
        const query = req.getQuery();
        let gamemode = rawPath;
        let roomCode = "";
        if (rawPath.startsWith("sandbox/")) {
            gamemode = "sandbox";
            roomCode = decodeURIComponent(rawPath.slice("sandbox/".length));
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
        if (conns >= config.connectionsPerIp || bannedClients.has(ipAddress)) {
            return ws.close();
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
        if (!userData.pendingInit) return;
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

        const parsed = parseInitPacket(data);
        const auth = authenticateInit(parsed, accounts);
        if (!auth.ok) {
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

        // Before the player gets a place, so that their old one is free or, in 3v3, reserved for them.
        closeOlder(auth.accountId, auth.login);
        const admit = (game: GameServer) => {
            const client = new Client(ws, game, accounts);
            allClients.add(client);
            userData.client = client;
            client.completeHandshake(auth.accessLevel, auth.accountId, auth.login);
            if (noticedAt) sendNotice(client);
        };

        if (userData.gamemode === "3v3") {
            const alloc = roomRouter.acquire3v3Room(auth.accountId);
            if (!alloc.ok) {
                const packet = GameServer.encodeRoomFullNotification(alloc.gamemode, alloc.maxPlayers);
                ws.send(packet, true, false);
                ws.end(ROOM_FULL_WS_CLOSE_CODE, ROOM_FULL_WS_CLOSE_REASON);
                return;
            }
            return admit(alloc.room.game);
        }

        if (userData.gamemode === "sandbox") {
            const alloc = roomRouter.acquireSandboxRoom(userData.roomCode ?? "");
            if (!alloc.ok) {
                if (alloc.reason === "room_not_found") {
                    ws.send(encodeRoomNotFoundNotification(alloc.code), true, false);
                    ws.end(ROOM_NOT_FOUND_WS_CLOSE_CODE, ROOM_NOT_FOUND_WS_CLOSE_REASON);
                } else {
                    const packet = GameServer.encodeRoomFullNotification(alloc.gamemode, alloc.maxPlayers);
                    ws.send(packet, true, false);
                    ws.end(ROOM_FULL_WS_CLOSE_CODE, ROOM_FULL_WS_CLOSE_REASON);
                }
                return;
            }
            return admit(alloc.room.game);
        }

        const game = roomRouter.getStaticRoom(userData.gamemode);
        if (!game) return ws.close();
        if (game.isFull()) {
            ws.send(GameServer.encodeRoomFullNotification(game.gamemode, game.maxPlayers), true, false);
            return ws.end(ROOM_FULL_WS_CLOSE_CODE, ROOM_FULL_WS_CLOSE_REASON);
        }
        admit(game);
    },
    close: (ws: WebSocket<ClientWrapper>, code, message) => {
        const userData = ws.getUserData();
        clearPendingTimer(userData);
        userData.pendingInit = false;
        if (userData.countedConnection) {
            const cur = connections.get(userData.ipAddress) ?? 0;
            connections.set(userData.ipAddress, Math.max(0, cur - 1));
            userData.countedConnection = false;
        }
        if (userData.client) {
            userData.client.onClose(code, message);
            allClients.delete(userData.client);
            userData.client = null;
        }
    }
} as WebSocketBehavior<ClientWrapper>);

app.get("/*", (res, req) => {
    util.saveToVLog("Incoming request to " + req.getUrl());
    res.onAborted(() => {});
    if (ENABLE_API && req.getUrl().startsWith(`/${config.apiLocation}`)) {
        switch (req.getUrl().slice(config.apiLocation.length + 1)) {
            case "/":
                res.writeStatus("200 OK").end();
                return;
            case "/tanks":
                res.writeStatus("200 OK").end(JSON.stringify(TankDefinitions));
                return;
            case "/servers":
                res.writeStatus("200 OK").end(JSON.stringify(roomRouter.listServerEntries().map(entry =>
                    zoneCounts && entry.gamemode === Fields.GAMEMODE_ID ? { ...entry, zones: zoneCounts() } : entry)));
                return;
            case "/online": {
                let playing = 0;
                for (const client of allClients) if (client.isPlaying) playing++;
                res.writeStatus("200 OK").end(JSON.stringify({ playing }));
                return;
            }
            case "/commands":
                res.writeStatus("200 OK").end(JSON.stringify(config.enableCommands ? Object.values(commandDefinitions) : []));
                return;
            case "/colors":
                res.writeStatus("200 OK").end(JSON.stringify(ColorsHexCode));
                return;
        }
    }

    res.writeStatus("404 Not Found").end();
});

app.listen(HOST, PORT, (success) => {
    if (!success) throw new Error("Server failed");

    util.log(`Listening on ${HOST}:${PORT}`);

    if (zone) {
        const fields = new GameServer(Area, process.argv[3]);
        const arena = fields.arena as Fields;
        zoneArena = arena;
        arena.listenForSupers(accounts);
        arena.reload();
        setInterval(() => arena.reload(), 60000).unref();
        roomRouter.registerStaticRoom(fields);
        return;
    }
    // RULES(0): No two game servers should share the same endpoint
    //
    // NOTES(0): As of now, all servers run on the same process (and thread) here
    const ffa = new GameServer(FFAArena, "FFA");
    roomRouter.registerStaticRoom(ffa, "FFA");
    roomRouter.registerStaticRoom(new GameServer(NoviceFFA, "ffa-novice"));
    roomRouter.registerDynamicMode("3v3", "3v3");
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
