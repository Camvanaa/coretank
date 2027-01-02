import { accountKey, refreshAccount } from "../account";
import { getClientMountPrefix } from "../mountBase";
import { CROSSING } from "../../../shared/src/world";
import { PASSAGE, PYRAMID_SHUFFLE } from "../../../shared/src/expedition";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { zoneOpen } from "../../../shared/src/story";
import { EXPEDITION, parentZone } from "../../../shared/src/catalog/expedition";
import { layoutOf } from "../../../shared/src/zoneMap";
import type { SpiralAction } from "../../../shared/src/spiral";
import type { MazeShiftCalibration } from "../hud/dungeonHud";
import { recovery, signedInElsewhere } from "../ui/accountUi";
import {
    CATALOG_HASH,
    ChatChannel,
    ChatKind,
    CORE_BY_ID,
    DYNAMIC_BUILD_ID_START,
    PROTOCOL_VERSION,
    ROOM_FULL_WS_CLOSE_CODE,
    FIRSTFORGE_LOCKED_WS_CLOSE_CODE,
    INSIDE_ONLY_WS_CLOSE_CODE,
    INSIDE_ONLY_WS_CLOSE_REASON,
    ROOM_FULL_WS_CLOSE_REASON,
    ROOM_NOT_FOUND_WS_CLOSE_CODE,
    ROOM_NOT_FOUND_WS_CLOSE_REASON,
    SANDBOX_ADMIN_WS_CLOSE_CODE,
    SANDBOX_ADMIN_WS_CLOSE_REASON,
    SERVER_NOTIFICATION_IDS,
    SIGNED_IN_ELSEWHERE_WS_CLOSE_CODE,
    encodeCompactLoadout,
    normalizeSandboxRoomCode,
    templateToCompactLoadout,
    type Chat,
    type CompactLoadout,
    type Loadout,
} from "../../../shared/src";
import { formatLoadoutError, formatServerNotification, getCatalogLocale, localizeText, modeLabel, t } from "../i18n";
import { PacketWriter } from "../protocol/coder";
import { encodeChatPacket } from "../protocol/chat";
import {
    ClientBound,
    CommandDef,
    InputFlags,
    MAGIC_NUM,
    ServerBound,
    ServerEntry,
    TankDef,
} from "../protocol/constants";
import type { TankPreviewSource } from "../render/geometry";
import { decodePacket, type DecodeCallbacks } from "../protocol/decoder";
import { WorldState } from "../protocol/state";

export type ConnectionStatus = "idle" | "connecting" | "connected" | "disconnected";

export interface NetEvents {
    onStatusChange?: (status: ConnectionStatus, detail?: string) => void;
    onMetadataLoaded?: () => void;
    onAccept?: (permissionLevel: number) => void;
    onUpdate?: (tick: number, now: number) => void;
    onConsoleLog?: (line: string, color?: string) => void;
    onCommandReply?: DecodeCallbacks["onCommandReply"];
    onPortal?: DecodeCallbacks["onPortal"];
    onSpiral?: DecodeCallbacks["onSpiral"];
    passageInput?: () => { flags: number; x: number; y: number };
    onArrival?: () => void;
}

const PING_THROTTLE_MS = 500;
const WARM_LIFETIME_MS = 8000;
const PING_BYTES = new Uint8Array([ServerBound.Ping]);

function randomPageId(): string {
    const c = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
    if (c && typeof c.randomUUID === "function") {
        return c.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (c && typeof c.getRandomValues === "function") {
        c.getRandomValues(bytes);
    } else {
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export class DiepNetClient {
    public readonly state = new WorldState();
    public readonly writer = new PacketWriter(512);
    private readonly ackBuf = new Uint8Array(6);

    public servers: ServerEntry[] = [];
    public tanks: (TankDef | null)[] = [];
    private readonly standardTankMap = new Map<number, TankDef>();
    private readonly sandboxTankMap = new Map<number, TankDef>();
    public tankXor = 0;
    public commands: CommandDef[] = [];
    public colors: Record<string, number> = {};
    private commandsLoaded = false;
    private tanksLoaded = false;

    public currentGamemode = "";
    public homeGamemode = "expedition/fields";
    public sandboxError = "";
    public currentRoomCode = "";
    public status: ConnectionStatus = "idle";
    public statusDetail = t("app.loading");
    public pingMs = 0;
    public mazeShiftCalibration: MazeShiftCalibration | null = null;
    private lastInsideZone: ZoneId | null = null;

    public socket: WebSocket | null = null;
    private warm?: { mode: string; socket: WebSocket; since: number };
    private nextWarm = 0;
    private passage?: {
        ticket: string; mode: string; name: string; loadout: string; next?: WebSocket;
        retryTimer?: ReturnType<typeof setTimeout>;
        committed: boolean; joining: boolean; rollback?: boolean;
        locked?: "firstforge" | "inside_only"; mazeShift?: boolean;
        firstUpdate?: number; deadline: number;
    };

    private lastPingSentAt = 0;
    private awaitingPong = false;
    private pingTimer: ReturnType<typeof setInterval> | null = null;
    private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private reconnectDelay = 1000;
    private reconnects = 0;
    private intentionalClose = false;
    private outdated = false;
    private roomFull = false;
    /** This load of the page; a reload or a duplicated tab gets its own. */
    private readonly pageId = randomPageId();
    private attempts = 0;
    /** The server has let this page in, so it only comes back from now on and gives way to a page opened later. */
    private returning = false;
    private sampleClock: number | undefined;

    private events: NetEvents;
    private apiBase: string;
    private wsBase: string;
    private rxSocket: WebSocket | null = null;
    private rxNow = 0;
    private rxDecodingUpdate = false;
    private readonly decodeCallbacks: DecodeCallbacks;

    public constructor(events: NetEvents = {}) {
        this.events = events;
        this.decodeCallbacks = {
            onAccept: (perm) => {
                this.returning = true;
                const p = this.passage;
                if (p?.joining) {
                    if (!p.committed) this.sendSpawn(p.name, p.loadout);
                    return;
                }
                if (!this.commandsLoaded) this.reloadCommands().catch(() => {});
                this.events.onAccept?.(perm);
            },
            onUpdate: (tick) => {
                this.rxDecodingUpdate = false;
                const sourceSocket = this.rxSocket!;
                const arrival = this.rxNow;
                // Reply on the socket that delivered this Update so passage sockets never cross.
                this.sendAck(sourceSocket, tick);
                if (this.passage) {
                    if (!this.state.isAlive() || !this.state.zone || !this.state.arena) return;
                    if (this.passage.joining) {
                        // Effects, ability and the first dash state follow the creation in the same tick.
                        this.passage.firstUpdate = tick;
                        return;
                    }
                    if (!this.passage.rollback) return;
                    this.cancelPassage(this.passage.ticket);
                    this.events.onArrival?.();
                }
                if (this.state.isAlive() && this.state.lastLoadoutError) {
                    this.state.lastLoadoutError = "";
                }
                this.events.onUpdate?.(tick, arrival);
            },
            onOutdated: (expected) => {
                this.outdated = true;
                this.stopPingLoop();
                const msg = t("net.outdatedRefresh");
                this.setStatus("disconnected", msg);
                this.events.onConsoleLog?.(`${msg} (${expected})`, "#ff6666");
            },
            onLoadoutError: (err, _raw, color, durationMs, id) => {
                if (this.passage?.joining) this.cancelPassage();
                const msg = formatLoadoutError(err);
                if (this.currentGamemode === "sandbox" && !this.state.isAlive() && !this.state.isShowingDeathScreen()) {
                    return this.refuseRoom(msg);
                }
                this.state.lastLoadoutError = msg;
                this.state.pushNotification(msg, color, durationMs, id, this.rxNow);
                this.events.onConsoleLog?.(msg, "#ff6666");
            },
            onRoomNotFound: (_code, message) => this.refuseRoom(message),
            onRoomFull: (_payload, message) => this.refuseRoom(message),
            onSandboxAdmin: message => this.refuseRoom(message),
            onPing: () => {
                if (this.awaitingPong) {
                    this.pingMs = Math.round(this.rxNow - this.lastPingSentAt);
                    this.awaitingPong = false;
                }
            },
            onSystemMessage: (formattedText) => this.state.pushSystemLine(t("zone.system"), formattedText, 0, performance.now()),
            onCommandReply: this.events.onCommandReply,
            onPortal: this.events.onPortal,
            onSpiral: this.events.onSpiral,
            formatNotification: (id, raw) => {
                if (id === SERVER_NOTIFICATION_IDS.MAZE_SHIFT) {
                    try {
                        const parsed = JSON.parse(raw) as { minutes?: unknown };
                        if (typeof parsed.minutes === "number" && Number.isFinite(parsed.minutes)) {
                            this.mazeShiftCalibration = {
                                seed: layoutOf("pyramid"),
                                shiftAtEpochMs: Date.now() + Math.max(0, parsed.minutes) * 60_000,
                            };
                        }
                    } catch {}
                } else if (id === SERVER_NOTIFICATION_IDS.GIVE_RESULT && accountKey) {
                    try {
                        const parsed = JSON.parse(raw) as { result?: unknown; self?: unknown };
                        if (parsed.result === "received" || (parsed.result === "given" && parsed.self)) {
                            refreshAccount().catch(() => {});
                        }
                    } catch {}
                }
                return formatServerNotification(id, raw);
            },
        };
        const loc = typeof window !== "undefined" ? window.location : null;
        if (loc) {
            const prefix = getClientMountPrefix();
            this.apiBase = `${loc.origin}${prefix}/api/`;
            const wsProto = loc.protocol === "https:" ? "wss:" : "ws:";
            this.wsBase = `${wsProto}//${loc.host}${prefix}`;
        } else {
            this.apiBase = "http://127.0.0.1:8080/api/";
            this.wsBase = "ws://127.0.0.1:8080";
        }
    }

    public get isReconnectStopped(): boolean {
        return this.intentionalClose || this.outdated || this.roomFull;
    }

    public setEndpoints(apiBase: string, wsBase: string): void {
        this.apiBase = apiBase.endsWith("/") ? apiBase : apiBase + "/";
        this.wsBase = wsBase.replace(/\/$/, "");
    }

    public async loadAllMetadata(): Promise<void> {
        // Only /api/servers is dynamic and needed before connecting; default palette is bundled in DEFAULT_COLORS,
        // /api/commands and /api/tanks are fetched once in background.
        this.servers = await this.fetchJson<ServerEntry[]>("servers", [], true);
        this.events.onMetadataLoaded?.();
        if (!this.commandsLoaded) void this.reloadCommands();
        if (!this.tanksLoaded) void this.reloadTanks();
    }

    public async reloadServers(): Promise<ServerEntry[]> {
        const servers = await this.fetchJson<ServerEntry[]>("servers", this.servers, true);
        this.servers = servers;
        this.events.onMetadataLoaded?.();
        return this.servers;
    }

    public async reloadTanks(): Promise<(TankDef | null)[]> {
        const tanks = await this.fetchJson<(TankDef | null)[]>("tanks", this.tanks, false);
        this.tanksLoaded = tanks.length > 0;
        this.setTanks(tanks);
        this.events.onMetadataLoaded?.();
        return this.tanks;
    }

    public async reloadColors(): Promise<Record<string, number>> {
        this.colors = await this.fetchJson<Record<string, number>>("colors", this.colors, false);
        this.events.onMetadataLoaded?.();
        return this.colors;
    }

    public async reloadCommands(): Promise<CommandDef[]> {
        this.commands = await this.fetchJson<CommandDef[]>("commands", this.commands, false);
        this.commandsLoaded = this.commands.length > 0;
        this.events.onMetadataLoaded?.();
        return this.commands;
    }

    public setTanks(tanks: (TankDef | null)[]): void {
        this.tanks = tanks;
        this.standardTankMap.clear();
        this.sandboxTankMap.clear();
        let nonNullCount = 0;
        for (let i = 0; i < tanks.length; i++) {
            const t = tanks[i];
            if (t) {
                nonNullCount++;
                if (!t.sandboxOnly) this.standardTankMap.set(t.id, t);
                this.sandboxTankMap.set(t.id, t.sandboxUpgrades ? { ...t, upgrades: t.sandboxUpgrades } : t);
            }
        }
        // The wire ID encoding still uses the entire catalog in every room.
        this.tankXor = nonNullCount > 0 ? MAGIC_NUM % nonNullCount : 0;
    }

    public get tankMap(): ReadonlyMap<number, TankDef> {
        return this.currentGamemode === "sandbox" ? this.sandboxTankMap : this.standardTankMap;
    }

    public getTank(id: number): TankDef | null {
        return this.tankMap.get(id) ?? null;
    }

    public getTankPreview(id: number): TankPreviewSource | null {
        if (id >= DYNAMIC_BUILD_ID_START) {
            return this.state.builds.get(id) ?? null;
        }
        return this.state.builds.get(id) ?? this.getTank(id);
    }

    public getTankDisplayName(id: number, override?: string): string {
        if (override) return override;
        const build = this.state.builds.get(id);
        if (build) {
            const core = CORE_BY_ID[build.core];
            if (core) return localizeText(core.name);
        }
        return this.getTank(id)?.name || t("hud.tankFallback");
    }

    private async fetchJson<T>(endpoint: string, fallback: T, noStore = false): Promise<T> {
        try {
            const res = await fetch(`${this.apiBase}${endpoint}`, noStore ? { cache: "no-store" } : undefined);
            if (!res.ok) return fallback;
            return (await res.json()) as T;
        } catch {
            return fallback;
        }
    }

    public pickInitialGamemode(): string {
        if (typeof window === "undefined") return this.homeGamemode;
        const url = new URL(window.location.href);
        const known = (mode: string) => EXPEDITION.enabled.some(id => !parentZone(id) && mode === `expedition/${id}`);
        const requested = url.searchParams.get("mode") || url.searchParams.get("gamemode");
        for (const key of ["mode", "gamemode", "room"]) {
            if (url.searchParams.has(key) && (key === "room" || !known(url.searchParams.get(key)!))) url.searchParams.delete(key);
        }
        if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url.href);
        if (requested && known(requested)) return requested;
        try {
            const saved = window.localStorage.getItem("gamemode");
            if (saved && known(saved)) return saved;
        } catch {}
        return "expedition/fields";
    }

    private insideOnlyMessage(zone?: ZoneId | null): string {
        const formatted = formatServerNotification(SERVER_NOTIFICATION_IDS.INSIDE_ONLY, JSON.stringify(zone ? { zone } : {}));
        if (formatted) return formatted;
        return t("map.insideOnly");
    }

    private mazeShiftMessage(): string {
        const formatted = formatServerNotification(SERVER_NOTIFICATION_IDS.MAZE_SHIFT, JSON.stringify({ minutes: 0 }));
        if (formatted) return formatted;
        return t("notify.mazeShiftNow");
    }

    private safeHomeMode(): string {
        if (this.homeGamemode.startsWith("expedition/")) {
            const zone = this.homeGamemode.slice("expedition/".length) as ZoneId;
            const parent = parentZone(zone);
            return parent ? `expedition/${parent}` : this.homeGamemode;
        }
        return "expedition/fields";
    }

    public getSandboxRoomCode(): string {
        if (this.state.serverGamemode !== "sandbox") return "";
        return this.state.serverHost ? normalizeSandboxRoomCode(this.state.serverHost) : "";
    }

    public sandboxCommand(): string {
        const code = this.getSandboxRoomCode();
        return code ? `sandbox ${code}` : "";
    }

    private refuseRoom(message: string): void {
        this.events.onConsoleLog?.(message, "#ff6666");
        if (this.currentGamemode === "sandbox") {
            this.connect(this.homeGamemode);
            this.sandboxError = message;
        } else {
            this.roomFull = true;
            this.stopPingLoop();
            this.setStatus("disconnected", message);
        }
    }

    public connect(gamemode?: string, roomCode?: string): void {
        const mode = gamemode || this.currentGamemode || this.pickInitialGamemode();
        const code = mode === "sandbox" && roomCode ? normalizeSandboxRoomCode(roomCode) : "";
        if (mode === "sandbox" && !this.tanksLoaded) {
            void this.reloadTanks();
        }
        this.begin(mode, code);
    }

    /** No Init, login or slot. Replace the idle socket before either server timeout. */
    public warmZone(zone: ZoneId | undefined, distance: number, now: number): void {
        if (this.passage) return;
        const mode = zone && !parentZone(zone) && zoneOpen(zone, this.state.story?.steps) ? `expedition/${zone}` : undefined;
        if (this.warm && (mode !== this.warm.mode || distance > CROSSING.warm + 500 || !this.isOpen() ||
            now - this.warm.since >= WARM_LIFETIME_MS || this.warm.socket.readyState >= WebSocket.CLOSING)) {
            this.warm.socket.close();
            this.warm = undefined;
        }
        if (this.warm || !mode || distance > CROSSING.warm || !this.isOpen() || now < this.nextWarm) return;
        this.nextWarm = now + 1500;
        try {
            this.warm = { mode, socket: new WebSocket(`${this.wsBase}/${mode}`), since: now };
        } catch { /* A cold connection can still be tried at the line. */ }
    }

    public transfer(to: ZoneId, ticket: string, name: string, loadout: string): void {
        if (this.passage || !this.socket) return;
        const mode = `expedition/${to}`, now = performance.now();
        const pending: NonNullable<DiepNetClient["passage"]> = { ticket, mode, name, loadout,
            committed: false, joining: false, deadline: now + PASSAGE.timeoutMs + 2500 };
        this.passage = pending;
        this.state.crossing.active = true;
        const warm = this.warm;
        this.warm = undefined;
        if (warm && warm.mode === mode && warm.socket.readyState < WebSocket.CLOSING && now - warm.since < WARM_LIFETIME_MS) {
            pending.next = warm.socket;
        } else warm?.socket.close();

        let retriesLeft = 5;
        const open = (warmRetry: boolean) => {
            if (this.passage !== pending || pending.committed || pending.rollback) return;
            let ws: WebSocket;
            try { ws = pending.next ?? new WebSocket(`${this.wsBase}/${mode}`); }
            catch { return; } // The source sends a cancellation at three seconds.
            pending.next = ws;
            ws.binaryType = "arraybuffer";
            const input = () => {
                const sample = this.events.passageInput?.();
                if (sample) ws.send(this.writer.reset().u8(ServerBound.Input).vu(sample.flags).vf(sample.x).vf(sample.y).viewBytes());
            };
            const init = () => {
                if (pending.next !== ws) return;
                ws.send(this.initPacket(PROTOCOL_VERSION, CATALOG_HASH, ticket));
                input();
            };
            ws.onopen = init;
            ws.onclose = ev => {
                if (pending.next !== ws) return;
                pending.next = undefined;
                if (ev.code === INSIDE_ONLY_WS_CLOSE_CODE || ev.reason === INSIDE_ONLY_WS_CLOSE_REASON) {
                    pending.locked = "inside_only";
                    return;
                }
                if (ev.code === FIRSTFORGE_LOCKED_WS_CLOSE_CODE) {
                    pending.locked = "firstforge";
                    return;
                }
                if (ev.code === PYRAMID_SHUFFLE.closeCode || ev.reason === SERVER_NOTIFICATION_IDS.MAZE_SHIFT) {
                    pending.mazeShift = true;
                }
                if (warmRetry && !pending.committed && ev.code === 1006) {
                    open(false);
                    return;
                }
                const retryable = ev.code === 1006 || ev.code === PYRAMID_SHUFFLE.closeCode || ev.reason === SERVER_NOTIFICATION_IDS.MAZE_SHIFT;
                if (retryable && !pending.committed && !pending.rollback && retriesLeft > 0 && performance.now() < pending.deadline - 500) {
                    retriesLeft--;
                    pending.retryTimer = globalThis.setTimeout(() => {
                        pending.retryTimer = undefined;
                        open(false);
                    }, pending.mazeShift ? 350 : 250);
                }
            };
            ws.onmessage = ev => {
                if (pending.next !== ws || !(ev.data instanceof ArrayBuffer) || ws.readyState !== WebSocket.OPEN) return;
                const packet = new Uint8Array(ev.data);
                if (packet[0] === ClientBound.PassageReady && !pending.committed) {
                    // The destination has checked the build, version, account and capacity.
                    input();
                    ws.send(this.writer.reset().u8(ServerBound.Spawn).stringNT(name.slice(0, 16)).stringNT(loadout).viewBytes());
                    pending.committed = this.sendRaw(this.writer.reset().u8(ServerBound.PassageCommit).stringNT(ticket).viewBytes());
                } else if (pending.committed && packet[0] === ClientBound.ServerInfo) {
                    // The destination can win the race with the old socket's close event.
                    this.joinPassage();
                    this.receivePacket(packet, ws);
                } else ws.close();
            };
            if (ws.readyState === WebSocket.OPEN) init();
        };
        open(!!pending.next);
    }

    private joinPassage() {
        const p = this.passage!;
        if (p.retryTimer !== undefined) {
            clearTimeout(p.retryTimer);
            p.retryTimer = undefined;
        }
        const ws = p.committed && p.next?.readyState === WebSocket.OPEN ? p.next : undefined;
        if (!p.committed) p.mode = this.currentGamemode;
        if (!ws) {
            p.next?.close();
            p.committed = false;
        }
        p.next = undefined;
        p.joining = true;
        p.deadline = performance.now() + 12000;
        this.begin(p.mode, "", ws, true);
    }

    public rollback(ticket: string): void {
        const p = this.passage;
        if (!p) return this.cancelPassage(ticket);
        if (p.ticket !== ticket || p.joining) return;
        p.rollback = true;
        p.committed = false;
        if (p.retryTimer !== undefined) {
            clearTimeout(p.retryTimer);
            p.retryTimer = undefined;
        }
        p.next?.close();
        p.next = undefined;
        this.state.crossing.side = undefined;
    }

    private cancelPassage(ticket?: string): void {
        const p = this.passage;
        if (ticket && p && p.ticket !== ticket) return;
        this.passage = undefined;
        if (p?.retryTimer !== undefined) {
            clearTimeout(p.retryTimer);
            p.retryTimer = undefined;
        }
        if (p?.next) {
            p.next.onclose = p.next.onmessage = p.next.onopen = null;
            p.next.close();
        }
        this.state.crossing.active = false;
        if (ticket) {
            const now = performance.now();
            if (p?.mazeShift) {
                if (!this.state.notifications.some(n => n.id === SERVER_NOTIFICATION_IDS.MAZE_SHIFT && now - n.createdAt < 2000)) {
                    this.state.pushNotification(this.mazeShiftMessage(), 0xff9944, 4000, SERVER_NOTIFICATION_IDS.MAZE_SHIFT, now);
                }
            } else {
                const targetZone = p?.mode.startsWith("expedition/") ? (p.mode.slice("expedition/".length) as ZoneId) : null;
                const msg = p?.locked === "inside_only" ? this.insideOnlyMessage(targetZone)
                    : t(p?.locked ? "map.firstForgeRequirement" : "portal.closed");
                this.state.pushNotification(msg, 0xff4444, 3500, "portal", now);
            }
        }
    }

    public checkPassage(now: number): void {
        const p = this.passage;
        if (!p || now < p.deadline) return;
        if (!p.joining) {
            this.joinPassage();
        } else {
            // A broken stream cannot leave a permanent veil or a stale playable tank.
            this.cancelPassage(p.ticket);
            this.connect(p.mode);
        }
    }

    private begin(mode: string, code: string, open?: WebSocket, continuing = false): void {
        this.currentGamemode = mode;
        this.currentRoomCode = code;
        if (mode.startsWith("expedition/")) {
            const zone = mode.slice("expedition/".length) as ZoneId;
            const parent = parentZone(zone);
            this.lastInsideZone = parent ? zone : null;
            if (zone !== "pyramid") this.mazeShiftCalibration = null;
            const home = parent ? `expedition/${parent}` : mode;
            this.homeGamemode = home;
            try {
                window.localStorage.setItem("gamemode", home);
            } catch {}
        } else {
            this.lastInsideZone = null;
            this.mazeShiftCalibration = null;
        }

        this.disconnect(true, continuing);
        if (this.passage) this.passage.firstUpdate = undefined;
        this.state.clear(continuing);
        this.intentionalClose = false;
        this.outdated = false;
        this.roomFull = false;
        this.sandboxError = "";
        const displayMode = modeLabel(mode);
        this.setStatus("connecting", t("net.connectingMode", { mode: displayMode }));

        const url = code
            ? `${this.wsBase}/sandbox?room=${encodeURIComponent(code)}`
            : `${this.wsBase}/${mode}`;
        const ws = open ?? new WebSocket(url);
        ws.binaryType = "arraybuffer";
        this.socket = ws;

        const opened = () => {
            if (this.socket !== ws) return;
            this.reconnectDelay = 1000;
            this.setStatus("connected", t("net.connectedMode", { mode: displayMode }));
            if (!open) this.sendInit();
            this.startPingLoop();
        };
        ws.onopen = opened;

        ws.onmessage = (ev) => {
            if (this.socket !== ws) return;
            if (ev.data instanceof ArrayBuffer) this.receivePacket(new Uint8Array(ev.data), ws);
        };

        ws.onerror = () => {
            if (this.socket !== ws || this.roomFull) return;
            this.setStatus("disconnected", t("net.wsError"));
        };

        ws.onclose = (ev) => {
            if (this.socket !== ws) return;
            this.stopPingLoop();
            this.socket = null;
            const closedZone = this.currentGamemode.startsWith("expedition/")
                ? (this.currentGamemode.slice("expedition/".length) as ZoneId)
                : null;
            const closedInside = closedZone && parentZone(closedZone) ? closedZone : this.lastInsideZone;
            if (ev.code === INSIDE_ONLY_WS_CLOSE_CODE || ev.reason === INSIDE_ONLY_WS_CLOSE_REASON) {
                this.cancelPassage();
                this.state.clear();
                const home = this.safeHomeMode();
                this.currentGamemode = this.homeGamemode = home;
                this.lastInsideZone = null;
                this.mazeShiftCalibration = null;
                return this.refuseRoom(this.insideOnlyMessage(closedInside));
            }
            if (ev.code === FIRSTFORGE_LOCKED_WS_CLOSE_CODE) {
                this.cancelPassage();
                this.state.clear();
                return this.refuseRoom(t("map.firstForgeRequirement"));
            }
            const p = this.passage;
            if ((ev.code === PYRAMID_SHUFFLE.closeCode || ev.reason === SERVER_NOTIFICATION_IDS.MAZE_SHIFT) && !(p?.committed && p.next?.readyState === WebSocket.OPEN)) {
                this.cancelPassage();
                this.state.clear();
                const home = this.safeHomeMode();
                this.currentGamemode = this.homeGamemode = home;
                this.lastInsideZone = null;
                this.mazeShiftCalibration = null;
                return this.refuseRoom(this.mazeShiftMessage());
            }
            if (p && !p.joining && ev.code !== SIGNED_IN_ELSEWHERE_WS_CLOSE_CODE) {
                return this.joinPassage();
            }
            if (p && (this.outdated || this.roomFull || ev.code === 4003 || ev.code === SIGNED_IN_ELSEWHERE_WS_CLOSE_CODE ||
                ev.code === ROOM_FULL_WS_CLOSE_CODE)) this.cancelPassage(p.ticket);
            if (this.intentionalClose || this.outdated || this.roomFull) return;
            if (ev.code === 4003) {
                this.setStatus("disconnected", t("account.invalidKey"));
                recovery(t("account.invalidKey"));
                return;
            }
            if (ev.code === SIGNED_IN_ELSEWHERE_WS_CLOSE_CODE) {
                this.currentGamemode = this.homeGamemode;
                this.currentRoomCode = "";
                this.state.clear();
                this.setStatus("disconnected", t("account.elsewhere"));
                signedInElsewhere(() => {
                    this.returning = false;
                    this.connect(this.homeGamemode);
                });
                return;
            }
            if (ev.code === ROOM_NOT_FOUND_WS_CLOSE_CODE || ev.reason === ROOM_NOT_FOUND_WS_CLOSE_REASON) {
                return this.refuseRoom(t("net.roomNotFound"));
            }
            if (ev.code === ROOM_FULL_WS_CLOSE_CODE || ev.reason === ROOM_FULL_WS_CLOSE_REASON) {
                return this.refuseRoom(t("net.roomFullGeneric", { mode: modeLabel(this.currentGamemode) }));
            }
            if (ev.code === SANDBOX_ADMIN_WS_CLOSE_CODE || ev.reason === SANDBOX_ADMIN_WS_CLOSE_REASON) {
                return this.refuseRoom(t("net.sandboxAdmin"));
            }
            this.setStatus(
                "disconnected",
                ev.reason ? t("net.reconnectingReason", { reason: ev.reason }) : t("net.reconnecting")
            );
            this.scheduleReconnect();
        };
        if (open) opened();
    }

    public markFrame(now: number): void {
        this.sampleClock = now;
    }

    private sendAck(ws: WebSocket, tick: number): void {
        if (ws.readyState !== WebSocket.OPEN) return;
        const buf = this.ackBuf;
        buf[0] = ServerBound.Ack;
        let v = tick >>> 0;
        let i = 1;
        do {
            let part = v & 0x7f;
            v >>>= 7;
            if (v !== 0) part |= 0x80;
            buf[i++] = part;
        } while (v !== 0);
        try {
            ws.send(buf.subarray(0, i));
        } catch {}
    }

    private receivePacket(buf: Uint8Array, sourceSocket: WebSocket): void {
        if (buf.byteLength > 0 && buf[0] === ClientBound.Batch) {
            let at = 1;
            const end = buf.byteLength;
            while (at < end) {
                let len = 0;
                let shift = 0;
                let done = false;
                while (at < end) {
                    const b = buf[at++];
                    len |= (b & 0x7f) << shift;
                    if ((b & 0x80) === 0) {
                        done = true;
                        break;
                    }
                    shift += 7;
                    if (shift > 28) break;
                }
                if (!done || len <= 0 || at + len > end) {
                    if (this.socket === sourceSocket) {
                        sourceSocket.onmessage = null;
                        sourceSocket.close();
                    }
                    console.error("[coretank] malformed batch frame");
                    return;
                }
                this.receiveSinglePacket(buf.subarray(at, at + len), sourceSocket);
                if (this.socket !== sourceSocket || sourceSocket.onmessage === null) return;
                at += len;
            }
            return;
        }
        this.receiveSinglePacket(buf, sourceSocket);
    }

    private receiveSinglePacket(buf: Uint8Array, sourceSocket: WebSocket): void {
        const arrival = performance.now();
        this.rxSocket = sourceSocket;
        this.rxNow = arrival;
        this.rxDecodingUpdate = buf[0] === ClientBound.Update;
        // Refresh sampleClock on packet arrival so decode duration and InterpFloat baselines never use a stale frame clock.
        this.sampleClock = arrival;
        try {
            decodePacket(buf, this.state, arrival, this.decodeCallbacks);
            if (buf[0] === ClientBound.DashState && this.passage?.firstUpdate !== undefined) {
                const tick = this.passage.firstUpdate;
                this.cancelPassage();
                this.events.onArrival?.();
                this.events.onUpdate?.(tick, arrival);
            }
        } catch (err) {
            // An incomplete Update invalidates both the slot order and movement
            // baselines. Stop consuming this stream; onclose reconnects normally.
            if (this.rxDecodingUpdate && this.socket === sourceSocket) {
                sourceSocket.onmessage = null;
                sourceSocket.close();
            }
            console.error("[coretank] packet decode error:", err);
            this.events.onConsoleLog?.(`Decode error: ${String(err)}`, "#ff6666");
        } finally {
            this.rxSocket = null;
            this.rxDecodingUpdate = false;
            this.sampleClock = performance.now();
        }
    }

    public disconnect(intentional = true, continuing = false): void {
        if (!continuing) this.cancelPassage();
        this.warm?.socket.close();
        this.warm = undefined;
        this.intentionalClose = intentional;
        this.sampleClock = undefined;
        this.stopPingLoop();
        if (this.reconnectTimer !== null) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        if (this.socket) {
            const ws = this.socket;
            this.socket = null;
            ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
            try {
                ws.close();
            } catch {}
        }
    }

    public reconnect(): void {
        if (this.passage?.joining) {
            this.passage.committed = false;
            return this.begin(this.passage.mode, "", undefined, true);
        }
        console.warn(`[coretank] reconnect #${++this.reconnects} at tick ${this.state.tick}`);
        this.connect(this.currentGamemode, this.currentGamemode === "sandbox" ? this.getSandboxRoomCode() || this.currentRoomCode : undefined);
    }

    private scheduleReconnect(): void {
        if (this.reconnectTimer !== null) return;
        const delay = this.reconnectDelay;
        this.reconnectDelay = Math.min(8000, this.reconnectDelay * 1.5);
        this.reconnectTimer = globalThis.setTimeout(() => {
            this.reconnectTimer = null;
            this.reconnect();
        }, delay);
    }

    private startPingLoop(): void {
        this.stopPingLoop();
        const sendPing = () => {
            if (!this.isOpen()) return;
            const now = performance.now();
            if (now - this.lastPingSentAt >= PING_THROTTLE_MS) {
                this.lastPingSentAt = now;
                this.awaitingPong = true;
                this.sendRaw(PING_BYTES);
            }
        };
        sendPing();
        this.pingTimer = globalThis.setInterval(sendPing, PING_THROTTLE_MS);
    }

    private stopPingLoop(): void {
        if (this.pingTimer !== null) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
        }
        this.awaitingPong = false;
    }

    private setStatus(status: ConnectionStatus, detail: string): void {
        this.status = status;
        this.statusDetail = detail;
        this.events.onStatusChange?.(status, detail);
    }

    public isOpen(): boolean {
        return this.socket !== null && this.socket.readyState === WebSocket.OPEN;
    }

    public sendRaw(bytes: ReturnType<PacketWriter["viewBytes"]>): boolean {
        if (!this.isOpen()) return false;
        try {
            this.socket!.send(bytes);
            return true;
        } catch {
            return false;
        }
    }

    public sendInit(protocolVersion: string = PROTOCOL_VERSION, catalogHash: string = CATALOG_HASH): void {
        this.sendRaw(this.initPacket(protocolVersion, catalogHash));
    }

    private initPacket(protocolVersion: string, catalogHash: string, ticket?: string) {
        const pw = typeof window !== "undefined" ? window.localStorage.getItem("password") || "" : "";
        const w = this.writer.reset();
        w.u8(ServerBound.Init)
            .stringNT(protocolVersion)
            .stringNT(catalogHash)
            .stringNT(pw)
            .stringNT(this.pageId)
            .stringNT(accountKey)
            .vu(++this.attempts)
            .u8(this.returning ? 1 : 0);
        if (ticket) w.stringNT(ticket);
        return w.viewBytes();
    }

    public sendInput(flags: number, mouseWorldX: number, mouseWorldY: number, dashAngle?: number): void {
        if (this.passage || !this.isOpen() || !this.state.accepted) return;
        if (!Number.isFinite(mouseWorldX) || !Number.isFinite(mouseWorldY)) return;
        const w = this.writer.reset();
        if (dashAngle !== undefined) flags |= InputFlags.gamepad;
        w.u8(ServerBound.Input).vu(flags).vf(mouseWorldX).vf(mouseWorldY);
        if (dashAngle !== undefined) w.vf(dashAngle);
        this.sendRaw(w.viewBytes());
    }

    public sendSpawn(name: string, loadout?: CompactLoadout | Loadout | string): void {
        if (!this.isOpen()) return;
        this.state.lastLoadoutError = "";
        const loadoutJson =
            typeof loadout === "string"
                ? loadout
                : encodeCompactLoadout(loadout ?? templateToCompactLoadout(CORE_BY_ID.tick, getCatalogLocale()));
        const w = this.writer.reset();
        w.u8(ServerBound.Spawn).stringNT(name.slice(0, 16)).stringNT(loadoutJson);
        this.sendRaw(w.viewBytes());
    }

    public sendSetLoadout(loadout: CompactLoadout | Loadout | string): boolean {
        if (!this.isOpen()) return false;
        this.state.lastLoadoutError = "";
        const loadoutJson = typeof loadout === "string" ? loadout : encodeCompactLoadout(loadout);
        const w = this.writer.reset();
        w.u8(ServerBound.SetLoadout).stringNT(loadoutJson);
        return this.sendRaw(w.viewBytes());
    }

    public refreshGear() {
        if (this.state.zone && this.isOpen()) this.sendRaw(new Uint8Array([ServerBound.RefreshGear]));
    }

    /** Goes to an activated checkpoint. A dead tank respawns there as soon as the wait is over. */
    public travel(checkpoint: number): void {
        if (this.state.zone?.open?.includes(checkpoint) && this.isOpen()) this.sendRaw(new Uint8Array([ServerBound.Travel, checkpoint]));
    }

    public travelTo(zone: ZoneId, checkpoint: number): void {
        const { state } = this, here = state.zone;
        if (!here?.open || !state.isAlive() || here.busy || this.passage || EXPEDITION.solo.includes(zone) || parentZone(zone)) return;
        if (state.serverGamemode === `expedition/${zone}`) return this.travel(checkpoint);
        if (!zoneOpen(zone, state.story?.steps)) return;
        const index = EXPEDITION.enabled.indexOf(zone);
        if (index >= 0 && here.world?.[zone]?.includes(checkpoint)) this.sendRaw(new Uint8Array([ServerBound.Travel, checkpoint, index]));
    }

    /** Respawns beside a squad mate with Homecoming, as soon as the wait is over. `id` is that of its marker. */
    public respawnAtMate(id: number): void {
        const mate = this.state.squad?.markers.find(m => m.id === id);
        if (mate?.beacon?.ready === 0 && this.isOpen()) this.sendRaw(this.writer.reset().u8(ServerBound.BeaconRespawn).vu(id).viewBytes());
    }

    /** Invites the player whose tank this is; the answers arrive in `state.squadInviteResult`. */
    public inviteToSquad(entityId: number): void {
        if (this.state.zone) this.sendRaw(this.writer.reset().u8(ServerBound.SquadInvite).vu(entityId).viewBytes());
    }

    /** Invites a player by exact display name from chat; answers arrive in `state.squadInviteResult`. */
    public inviteToSquadByName(name: string): boolean {
        if (!this.state.zone || !this.isOpen() || !this.state.accepted) return false;
        return this.sendRaw(this.writer.reset().u8(ServerBound.SquadInviteByName).stringNT(name).viewBytes());
    }

    /** Answers `state.squadInvite`. */
    public answerSquadInvite(id: number, accept: boolean): void {
        if (this.state.zone) this.sendRaw(this.writer.reset().u8(ServerBound.SquadAnswer).vu(id).u8(accept ? 1 : 0).viewBytes());
    }

    public sendChat(chat: Chat): void {
        if (this.isOpen() && this.state.accepted) this.sendRaw(encodeChatPacket(chat));
    }

    public sendWhisper(target: string, text: string): boolean {
        if (!this.isOpen() || !this.state.accepted) return false;
        return this.sendRaw(encodeChatPacket({ channel: ChatChannel.Whisper, kind: ChatKind.Text, target, text }));
    }

    /** Requests online player names for chat slash-command Tab completion. */
    public requestChatPeers(): boolean {
        if (!this.isOpen() || !this.state.accepted) return false;
        return this.sendRaw(new Uint8Array([ServerBound.ChatPeers]));
    }

    public sendSpiral(action: SpiralAction): boolean {
        if (!this.isOpen() || !this.state.accepted) return false;
        const w = this.writer.reset();
        w.u8(ServerBound.Spiral).stringNT(JSON.stringify(action));
        return this.sendRaw(w.viewBytes());
    }

    public sendCommand(cmdId: string, args: string[] = []): void {
        if (!this.isOpen()) return;
        const w = this.writer.reset();
        w.u8(ServerBound.Command).stringNT(cmdId).u8(args.length);
        for (let i = 0; i < args.length; i++) {
            w.stringNT(args[i]);
        }
        this.sendRaw(w.viewBytes());
    }

    public sendToRespawn(): void {
        if (!this.isOpen()) return;
        this.sendRaw(new Uint8Array([ServerBound.ToRespawn]));
    }

    public sendTakeTank(): void {
        if (!this.isOpen()) return;
        this.sendRaw(new Uint8Array([ServerBound.TakeTank]));
    }
}
