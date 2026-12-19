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
} from "../../shared/src";
import {
    RoomRouter,
    authenticateInit,
    encodeOutdatedClientPacket,
    encodeRoomNotFoundNotification,
    parseInitPacket,
} from "./coretank/modes/roomRouter";

import FFAArena from "./Gamemodes/FFA";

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

function clearPendingTimer(userData: ClientWrapper): void {
    if (userData.pendingTimeout) {
        clearTimeout(userData.pendingTimeout);
        userData.pendingTimeout = null;
    }
}

app.ws("/*", {
    compression: SHARED_COMPRESSOR,
    sendPingsAutomatically: true,
    maxPayloadLength: config.wssMaxMessageSize,
    idleTimeout: 10,
    upgrade: (res, req, context) => {
        const realIp = config.trustProxy ? req.getHeader("x-real-ip") : "";
        const rawPath = req.getUrl().slice(1);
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

        const mode = userData.gamemode;
        if (roomRouter.isDynamicMode(mode)) {
            connections.set(ipAddress, conns + 1);
            userData.ipAddress = ipAddress;
            userData.countedConnection = true;
            userData.pendingInit = true;
            userData.pendingTimeout = setTimeout(() => {
                userData.pendingTimeout = null;
                if (userData.pendingInit && !userData.client) {
                    ws.close();
                }
            }, PENDING_INIT_TIMEOUT_MS);
            return;
        }

        const game = roomRouter.getStaticRoom(mode) ?? GameServer.games.find(({ gamemode }) => gamemode === mode);
        if (!game) {
            return ws.close();
        }
        if (game.isFull()) {
            const packet = GameServer.encodeRoomFullNotification(game.gamemode, game.maxPlayers);
            ws.send(packet, true, false);
            ws.end(ROOM_FULL_WS_CLOSE_CODE, ROOM_FULL_WS_CLOSE_REASON);
            return;
        }
        connections.set(ipAddress, conns + 1);
        const client = new Client(ws, game);
        allClients.add(client);
        userData.ipAddress = ipAddress;
        userData.countedConnection = true;
        userData.client = client;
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
        const auth = authenticateInit(parsed);
        if (!auth.ok) {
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

        if (userData.gamemode === "3v3") {
            const alloc = roomRouter.acquire3v3Room(auth.sessionId);
            if (!alloc.ok) {
                const packet = GameServer.encodeRoomFullNotification(alloc.gamemode, alloc.maxPlayers);
                ws.send(packet, true, false);
                ws.end(ROOM_FULL_WS_CLOSE_CODE, ROOM_FULL_WS_CLOSE_REASON);
                return;
            }
            const client = new Client(ws, alloc.room.game);
            allClients.add(client);
            userData.client = client;
            client.completeHandshake(auth.accessLevel, alloc.effectiveSessionId);
            return;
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
            const client = new Client(ws, alloc.room.game);
            allClients.add(client);
            userData.client = client;
            client.completeHandshake(auth.accessLevel, auth.sessionId);
            return;
        }

        ws.close();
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
                res.writeStatus("200 OK").end(JSON.stringify(roomRouter.listServerEntries()));
                return;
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

    // RULES(0): No two game servers should share the same endpoint
    //
    // NOTES(0): As of now, all servers run on the same process (and thread) here
    const ffa = new GameServer(FFAArena, "FFA");
    roomRouter.registerStaticRoom(ffa, "FFA");
    roomRouter.registerDynamicMode("3v3", "3v3");
    roomRouter.registerDynamicMode("sandbox", "Sandbox");

    util.saveToLog("Servers up", "All servers booted up.", 0x37F554);
    util.log("Dumping endpoint -> gamemode routing table");
    for (const entry of roomRouter.listServerEntries()) console.log("> " + `${HOST}:${config.serverPort}/${entry.gamemode}`.padEnd(40, " ") + " -> " + entry.name);
});

process.on("uncaughtException", (error) => {
    util.saveToLog("Uncaught Exception", '```\n' + error.stack + '\n```', 0xFF0000);

    throw error;
});
