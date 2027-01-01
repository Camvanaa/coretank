import {
    ABILITY_CORE_INDEX_NONE,
    ChatChannel,
    ChatKind,
    CORE_BY_ID,
    CORE_ID_BY_INDEX,
    EFFECTS_PACKET_FLAG_ENTITY_MASKS,
    EFFECTS_PACKET_FLAG_IMMUNE_EVENTS,
    EFFECTS_PACKET_FLAG_POISON_PENDING,
    EFFECTS_PACKET_FLAG_LOCKED_HEALTH,
    EFFECTS_PACKET_FLAG_CRACKS,
    EFFECT_BIT_BY_ID,
    EFFECTS_PACKET_FLAG_SELF_DETAILS,
    EFFECT_DETAIL_FLAG_FROZEN,
    EFFECT_DETAIL_FLAG_PERMANENT,
    EFFECT_ID_BY_INDEX,
    LOADOUT_ERROR_NOTIFICATION_ID,
    SANDBOX_COMMAND_NOTIFICATION_IDS,
    SERVER_NOTIFICATION_IDS,
    WEAPON_BY_ID,
    retune,
    setLayout,
    usableTuning,
    type TuningState,
    type AbilityActivePhaseValue,
    type AbilityPassiveStatusValue,
    type BuildInfoRecord,
    type BuildInfoWeapon,
    type CoreId,
    type DamageMeterRow,
    type DamageMeterRowKindValue,
    TetherKind,
    type TetherKindValue,
    VISUAL_EVENTS_WITH_END,
    type VisualEventKindValue,
    type WeaponId,
    type Rarity,
    type WireLoadoutError,
} from "../../../shared/src";
import type { ZoneId } from "../../../shared/src/layeredMap";
import type { SpiralState } from "../../../shared/src/spiral";
import { CLIENT_BOUND_ELEMENTS, decodeElementPacket } from "../elements/protocol";
import { PacketReader } from "./coder";
import {
    BarrelFlags,
    ClientBound,
    ComponentBit,
    StyleFlags,
} from "./constants";
import {
    ClientEntity,
    DAMAGE_FLASH_MS,
    HealthRemainder,
    isSpiralRoom,
    type AbilityClientState,
    type DamageMeterClientState,
    type SelfEffectState,
    type TetherBeamState,
    type VisualEventItem,
    WorldState,
} from "./state";

export interface DecodeCallbacks {
    onAccept?: (permissionLevel: number) => void;
    onOutdated?: (expectedBuild: string) => void;
    onPing?: (now: number) => void;
    onServerInfo?: (gamemode: string, host: string, layout: string) => void;
    onUpdate?: (tick: number) => void;
    onCommandReply?: (text: string, color: number) => void;
    onLoadoutError?: (error: WireLoadoutError, rawText: string, color: number, durationMs: number, id: string) => void;
    onRoomFull?: (payload: { gamemode: string; maxPlayers: number }, formattedText: string, color: number, durationMs: number, id: string) => void;
    onRoomNotFound?: (code: string, formattedText: string, color: number, durationMs: number, id: string) => void;
    onPortal?: (zone: import("../../../shared/src/layeredMap").ZoneId | "", ticket: string, seam: string) => void;
    onSandboxAdmin?: (formattedText: string, color: number, durationMs: number, id: string) => void;
    /** A notification that also belongs into the chat log. */
    onSystemMessage?: (formattedText: string) => void;
    onAbilityState?: (ability: AbilityClientState) => void;
    onDamageMeter?: (meter: DamageMeterClientState) => void;
    onVisualEvent?: (event: VisualEventItem) => void;
    onTetherState?: (tethers: readonly TetherBeamState[]) => void;
    onEffects?: () => void;
    onBuildInfo?: (record: BuildInfoRecord) => void;
    onSpiral?: (spiral: SpiralState) => void;
    formatNotification?: (id: string, text: string) => string | null;
}

const sharedReader = new PacketReader();

function decodeCreation(r: PacketReader, key: number, state: WorldState, tick: number, now: number): void {
    // Read component jump table: (compId - at) ^ 1, terminated by byte 1 (delta = 0)
    let mask = 0;
    let at = -1;
    while (true) {
        const delta = r.vu() ^ 1;
        if (delta === 0) break;
        at += delta;
        mask |= 1 << at;
    }

    const ent = state.acquireEntity(key, mask, tick, now);

    const hasRelations = (mask & ComponentBit.Relations) !== 0;
    const hasBarrel = (mask & ComponentBit.Barrel) !== 0;
    const hasPhysics = (mask & ComponentBit.Physics) !== 0;
    const hasHealth = (mask & ComponentBit.Health) !== 0;
    const hasArena = (mask & ComponentBit.Arena) !== 0;
    const hasName = (mask & ComponentBit.Name) !== 0;
    const hasCamera = (mask & ComponentBit.Camera) !== 0;
    const hasPosition = (mask & ComponentBit.Position) !== 0;
    const hasStyle = (mask & ComponentBit.Style) !== 0;
    const hasScore = (mask & ComponentBit.Score) !== 0;
    const hasTeam = (mask & ComponentBit.Team) !== 0;

    // Exact field order matching diepcustom/src/Native/UpcreateCompiler.ts compileCreation
    if (hasPosition) ent.y = r.vi();
    if (hasPosition) ent.x = r.vi();
    if (hasPosition) ent.angle = r.float64Precision();
    if (hasPhysics) ent.size = r.float();
    if (hasCamera) ent.playerKey = r.entid();
    if (hasArena) ent.arenaFlags = r.vu();
    if (hasStyle) ent.color = r.vu();
    if (hasArena) for (let i = 0; i < 10; ++i) ent.scoreboardColors[i] = r.vu();
    if (hasCamera) ent.killedBy = r.stringNT();
    if (hasArena) ent.playersNeeded = r.vi();
    if (hasPhysics) ent.sides = r.vu();
    if (hasTeam) ent.teamFlags = r.vu();
    if (hasHealth) ent.healthFlags = r.vu();
    if (hasArena) for (let i = 0; i < 10; ++i) ent.scoreboardTanks[i] = r.vi();
    if (hasCamera) ent.respawnLevel = r.vi();
    if (hasCamera) ent.levelbarProgress = r.float();
    if (hasCamera) ent.spawnTick = r.vi();
    if (hasPhysics) ent.absorbtionFactor = r.float();
    if (hasArena) ent.leaderX = r.float();
    if (hasHealth) ent.maxHealth = r.float();
    if (hasStyle) ent.styleFlags = r.vu();
    if (hasBarrel) ent.trapezoidDirection = r.float();
    if (hasPosition) ent.posFlags = r.vu();
    if (hasArena) for (let i = 0; i < 10; ++i) ent.scoreboardNames[i] = r.stringNT();
    if (hasCamera) ent.cameraScore = r.float();
    if (hasTeam) ent.mothershipY = r.float();
    if (hasArena) for (let i = 0; i < 10; ++i) ent.scoreboardSuffixes[i] = r.stringNT();
    if (hasName) ent.nameFlags = r.vu();
    if (hasCamera) ent.movementSpeed = r.float();
    if (hasArena) ent.leaderY = r.float();
    if (hasArena) ent.bottomY = r.float();
    if (hasRelations) ent.teamKey = r.entid();
    if (hasCamera) ent.level = r.vi();
    if (hasTeam) ent.teamColor = r.vu();
    if (hasCamera) ent.fov = r.float();
    if (hasCamera) for (let i = 0; i < 8; ++i) ent.statLimits[i] = r.vi();
    if (hasArena) ent.leftX = r.float();
    if (hasArena) for (let i = 0; i < 10; ++i) ent.scoreboardScores[i] = r.float();
    if (hasCamera) for (let i = 0; i < 8; ++i) ent.statLevels[i] = r.vi();
    if (hasCamera) ent.tankOverride = r.stringNT();
    if (hasCamera) ent.tank = r.vi();
    if (hasStyle) ent.borderWidth = r.float64Precision();
    if (hasCamera) ent.deathTick = r.vi();
    if (hasPhysics) ent.width = r.float();
    if (hasCamera) ent.statsAvailable = r.vi();
    if (hasBarrel) ent.barrelFlags = r.vu();
    if (hasCamera) ent.levelbarMax = r.float();
    if (hasName) ent.name = r.stringNT();
    if (hasRelations) ent.ownerKey = r.entid();
    if (hasHealth) ent.health = r.float();
    if (hasCamera) ent.cameraY = r.float();
    if (hasStyle) ent.opacity = r.float();
    if (hasBarrel) ent.reloadTime = r.float();
    if (hasCamera) for (let i = 0; i < 8; ++i) ent.statNames[i] = r.stringNT();
    if (hasCamera) ent.cameraX = r.float();
    if (hasTeam) ent.mothershipX = r.float();
    if (hasCamera) ent.unusedClientId = r.vu();
    if (hasRelations) ent.parentKey = r.entid();
    if (hasStyle) ent.zIndex = r.vu();
    if (hasCamera) ent.cameraFlags = r.vu();
    if (hasArena) ent.rightX = r.float();
    if (hasPhysics) ent.pushFactor = r.float();
    if (hasPhysics) ent.physFlags = r.vu();
    if (hasArena) ent.scoreboardAmount = r.vu();
    if (hasArena) ent.ticksUntilStart = r.float();
    if (hasArena) ent.topY = r.float();
    if (hasScore) ent.score = r.float();

    ent.initInterp(now);
}

function decodeUpdate(r: PacketReader, ent: ClientEntity, tick: number, now: number): void {
    ent.lastUpdatedTick = tick;
    let hit = false;
    let at = -1;
    while (true) {
        const delta = r.vu() ^ 1;
        if (delta === 0) break;
        at += delta;

        switch (at) {
            case 0:
                ent.updateY(r.vi(), now);
                break;
            case 1:
                ent.updateX(r.vi(), now);
                break;
            case 2:
                ent.updateAngle(r.float64Precision(), now);
                break;
            case 3:
                ent.updateSize(r.float(), now);
                break;
            case 4:
                ent.playerKey = r.entid();
                break;
            case 5:
                ent.arenaFlags = r.vu();
                break;
            case 6:
                ent.color = r.vu();
                break;
            case 7: {
                let idx = -1;
                while (true) {
                    const d = r.vu() ^ 1;
                    if (d === 0) break;
                    idx += d;
                    const v = r.vu();
                    if (idx < 10) ent.scoreboardColors[idx] = v;
                }
                break;
            }
            case 8:
                ent.killedBy = r.stringNT();
                break;
            case 9:
                ent.playersNeeded = r.vi();
                break;
            case 10:
                ent.sides = r.vu();
                break;
            case 11:
                ent.teamFlags = r.vu();
                break;
            case 12:
                ent.healthFlags = r.vu();
                break;
            case 13: {
                let idx = -1;
                while (true) {
                    const d = r.vu() ^ 1;
                    if (d === 0) break;
                    idx += d;
                    const v = r.vi();
                    if (idx < 10) ent.scoreboardTanks[idx] = v;
                }
                break;
            }
            case 14:
                ent.respawnLevel = r.vi();
                break;
            case 15:
                ent.levelbarProgress = r.float();
                break;
            case 16:
                ent.spawnTick = r.vi();
                break;
            case 17:
                ent.absorbtionFactor = r.float();
                break;
            case 18:
                ent.leaderX = r.float();
                break;
            case 19:
                ent.updateMaxHealth(r.float(), now);
                break;
            case 20: {
                const nextFlags = r.vu();
                // Poison ticks do not toggle the damage bit, even when many stacks tick together.
                hit = ((nextFlags ^ ent.styleFlags) & StyleFlags.hasBeenDamaged) !== 0 && (nextFlags & StyleFlags.hasNoDmgIndicator) === 0;
                if (hit && now - ent.lastDamageMs > DAMAGE_FLASH_MS * 0.9) ent.lastDamageMs = now;
                if (
                    (ent.styleFlags & StyleFlags.isFlashing) === 0 &&
                    (nextFlags & StyleFlags.isFlashing) !== 0
                ) {
                    ent.flashStartMs = now;
                }
                ent.styleFlags = nextFlags;
                break;
            }
            case 21:
                // !Example:exampleTest (unused)
                r.vi();
                break;
            case 22:
                ent.trapezoidDirection = r.float();
                break;
            case 23:
                ent.posFlags = r.vu();
                break;
            case 24: {
                let idx = -1;
                while (true) {
                    const d = r.vu() ^ 1;
                    if (d === 0) break;
                    idx += d;
                    const v = r.stringNT();
                    if (idx < 10) ent.scoreboardNames[idx] = v;
                }
                break;
            }
            case 25:
                ent.cameraScore = r.float();
                break;
            case 26:
                ent.mothershipY = r.float();
                break;
            case 27: {
                let idx = -1;
                while (true) {
                    const d = r.vu() ^ 1;
                    if (d === 0) break;
                    idx += d;
                    const v = r.stringNT();
                    if (idx < 10) ent.scoreboardSuffixes[idx] = v;
                }
                break;
            }
            case 28:
                ent.nameFlags = r.vu();
                break;
            case 29:
                ent.movementSpeed = r.float();
                break;
            case 30:
                ent.leaderY = r.float();
                break;
            case 31:
                ent.bottomY = r.float();
                break;
            case 32:
                ent.teamKey = r.entid();
                break;
            case 33:
                ent.level = r.vi();
                break;
            case 34:
                ent.teamColor = r.vu();
                break;
            case 35:
                ent.fov = r.float();
                break;
            case 36: {
                let idx = -1;
                while (true) {
                    const d = r.vu() ^ 1;
                    if (d === 0) break;
                    idx += d;
                    const v = r.vi();
                    if (idx < 8) ent.statLimits[idx] = v;
                }
                break;
            }
            case 37:
                ent.leftX = r.float();
                break;
            case 38: {
                // Note: UpcreateCompiler.TEMPLATE encodes scoreboardScores as vi() on updates (float() on creation)
                let idx = -1;
                while (true) {
                    const d = r.vu() ^ 1;
                    if (d === 0) break;
                    idx += d;
                    const v = r.vi();
                    if (idx < 10) ent.scoreboardScores[idx] = v;
                }
                break;
            }
            case 39: {
                let idx = -1;
                while (true) {
                    const d = r.vu() ^ 1;
                    if (d === 0) break;
                    idx += d;
                    const v = r.vi();
                    if (idx < 8) ent.statLevels[idx] = v;
                }
                break;
            }
            case 40:
                ent.tankOverride = r.stringNT();
                break;
            case 41:
                ent.tank = r.vi();
                break;
            case 42:
                ent.updateBorderWidth(r.float64Precision(), now);
                break;
            case 43:
                ent.deathTick = r.vi();
                break;
            case 44:
                ent.updateWidth(r.float(), now);
                break;
            case 45:
                ent.statsAvailable = r.vi();
                break;
            case 46: {
                const nextFlags = r.vu();
                if (((nextFlags ^ ent.barrelFlags) & BarrelFlags.hasShot) !== 0) {
                    ent.lastShotMs = now;
                }
                ent.barrelFlags = nextFlags;
                break;
            }
            case 47:
                ent.levelbarMax = r.float();
                break;
            case 48: {
                const nextName = r.stringNT();
                if (nextName !== ent.name) {
                    ent.name = nextName;
                    ent.nameChangedMs = now;
                }
                break;
            }
            case 49:
                ent.ownerKey = r.entid();
                break;
            case 50:
                ent.updateHealth(r.float(), now, hit);
                break;
            case 51:
                ent.cameraY = r.float();
                break;
            case 52:
                ent.updateOpacity(r.float(), now);
                break;
            case 53:
                ent.reloadTime = r.float();
                break;
            case 54: {
                let idx = -1;
                while (true) {
                    const d = r.vu() ^ 1;
                    if (d === 0) break;
                    idx += d;
                    const v = r.stringNT();
                    if (idx < 8) ent.statNames[idx] = v;
                }
                break;
            }
            case 55:
                ent.cameraX = r.float();
                break;
            case 56:
                ent.mothershipX = r.float();
                break;
            case 57:
                ent.unusedClientId = r.vu();
                break;
            case 58:
                ent.parentKey = r.entid();
                break;
            case 59:
                ent.zIndex = r.vu();
                break;
            case 60:
                ent.cameraFlags = r.vu();
                break;
            case 61:
                ent.rightX = r.float();
                break;
            case 62:
                ent.pushFactor = r.float();
                break;
            case 63:
                ent.physFlags = r.vu();
                break;
            case 64:
                ent.scoreboardAmount = r.vu();
                break;
            case 65:
                ent.ticksUntilStart = r.float();
                break;
            case 66:
                ent.topY = r.float();
                break;
            case 67:
                ent.updateScore(r.float(), now);
                break;
            default:
                throw new Error(`Unknown update field index ${at} at byte ${r.at}`);
        }
    }
}

/**
 * Decodes a single clientbound WebSocket binary packet into WorldState.
 */
export function decodePacket(
    bytes: Uint8Array,
    state: WorldState,
    now: number,
    callbacks?: DecodeCallbacks
): number {
    if (bytes.byteLength === 0) return -1;
    const t0 = typeof performance !== "undefined" ? performance.now() : now;
    const r = sharedReader.reset(bytes);
    const header = r.u8();
    state.lastPacketBytes = bytes.byteLength;
    state.packetsReceived++;

    switch (header) {
        case ClientBound.Update: {
            const previousPlayer = state.camera?.playerKey;
            const tick = r.vu();
            const prevTick = state.tick;
            // Only sample jitter and tick cadence on consecutive ticks; skipped frames skew both estimators.
            if (state.lastUpdateTime > 0 && tick - prevTick === 1) {
                const dt = now - state.lastUpdateTime;
                const jitter = Math.abs(dt - 40);
                if (jitter < 150) {
                    state.arrivalJitterMs = state.arrivalJitterMs * 0.9 + jitter * 0.1;
                }
                if (dt >= 15 && dt <= 120) {
                    state.tickIntervalMs = state.tickIntervalMs * 0.85 + dt * 0.15;
                }
            }
            state.prevUpdateTime = state.lastUpdateTime || now - 40;
            state.lastUpdateTime = now;
            state.tick = tick;

            const deleteCount = r.vu();
            for (let i = 0; i < deleteCount; ++i) {
                const key = r.entid();
                if (key !== 0) state.deleteEntity(key);
            }

            const upcreateCount = r.vu();
            let tagged = 0, slot = -1;
            for (let i = 0; i < upcreateCount; ++i) {
                let key = i < tagged ? 0 : r.entid();
                if (!i && !key) {
                    tagged = r.vu();
                    if (!tagged || tagged > upcreateCount) throw Error('Invalid update prefix');
                }
                if (i < tagged) {
                    const tag = r.vu();
                    if (tag) {
                        slot += 1 + ((tag >>> 4) ^ -((tag >>> 3) & 1));
                        const ent = state.entityList[slot];
                        if (!ent || !(tag & 7)) throw Error(`Invalid motion slot ${slot}`);
                        ent.lastUpdatedTick = tick;
                        if (tag & 1) ent.updateX((ent.x + r.vi()) | 0, now);
                        if (tag & 2) ent.updateY((ent.y + r.vi()) | 0, now);
                        if (tag & 4) ent.updateAngle(((ent.angle * 64 + r.vi()) | 0) / 64, now);
                        continue;
                    }
                    key = r.entid();
                }
                const isCreate = r.u8();
                if (isCreate === 1) {
                    decodeCreation(r, key, state, tick, now);
                } else {
                    const isUpdate = r.u8();
                    if (isUpdate === 1) {
                        const ent = state.entities.get(key);
                        if (!ent) {
                            throw new Error(`Update for missing entity key=${key} (id=${key & 0xffff})`);
                        }
                        decodeUpdate(r, ent, tick, now);
                    }
                }
            }

            if (typeof performance !== "undefined") {
                state.lastDecodeUs = (performance.now() - t0) * 1000;
            }
            if (previousPlayer !== state.camera?.playerKey || !state.isAlive()) {
                state.dash = null;
                state.dashPress = undefined;
                state.kitDashPress = undefined;
            }
            callbacks?.onUpdate?.(tick);
            break;
        }
        case ClientBound.OutdatedClient: {
            const expected = r.stringNT();
            state.outdatedHash = expected;
            callbacks?.onOutdated?.(expected);
            break;
        }
        case ClientBound.Notification: {
            const text = r.stringNT();
            const color = r.u32();
            const durationMs = r.float();
            const id = r.stringNT();
            if (callbacks?.onCommandReply && id.startsWith("cmd-callback")) {
                callbacks.onCommandReply(text, color);
            } else if (SANDBOX_COMMAND_NOTIFICATION_IDS.has(id) || id === SERVER_NOTIFICATION_IDS.CHAT_MUTE_RESULT ||
                id === SERVER_NOTIFICATION_IDS.GIVE_RESULT || id === SERVER_NOTIFICATION_IDS.COMMAND_ERROR) {
                const formatted = callbacks?.formatNotification?.(id, text) ?? text;
                callbacks?.onCommandReply?.(formatted, color);
                state.pushNotification(formatted, color, durationMs, id, now);
            } else if (callbacks?.onLoadoutError && id === LOADOUT_ERROR_NOTIFICATION_ID) {
                let wireError: WireLoadoutError = { code: "UNKNOWN", params: {} };
                try {
                    const parsed = JSON.parse(text) as Partial<WireLoadoutError>;
                    if (parsed && typeof parsed.code === "string") {
                        wireError = {
                            code: parsed.code,
                            weaponIndex: typeof parsed.weaponIndex === "number" ? parsed.weaponIndex : undefined,
                            otherWeaponIndex: typeof parsed.otherWeaponIndex === "number" ? parsed.otherWeaponIndex : undefined,
                            params: parsed.params && typeof parsed.params === "object" ? parsed.params : {},
                        };
                    }
                } catch {}
                callbacks.onLoadoutError(wireError, text, color, durationMs, id);
            } else if (id === SERVER_NOTIFICATION_IDS.SANDBOX_STATE) {
                try {
                    const parsed = JSON.parse(text) as {
                        god?: unknown;
                        nocd?: unknown;
                        meter?: unknown;
                        hasDeathPos?: unknown;
                    };
                    state.sandboxState = {
                        god: Boolean(parsed.god),
                        nocd: Boolean(parsed.nocd),
                        meter: Boolean(parsed.meter),
                        hasDeathPos: Boolean(parsed.hasDeathPos),
                    };
                    state.sandboxStateRevision++;
                } catch {}
            } else if (callbacks?.onRoomNotFound && id === SERVER_NOTIFICATION_IDS.ROOM_NOT_FOUND) {
                let code = "";
                try {
                    const parsed = JSON.parse(text) as { code?: unknown };
                    if (typeof parsed.code === "string") code = parsed.code;
                } catch {}
                const formatted = callbacks.formatNotification?.(id, text) ?? text;
                callbacks.onRoomNotFound(code, formatted, color, durationMs, id);
            } else if (callbacks?.onRoomFull && id === SERVER_NOTIFICATION_IDS.ROOM_FULL) {
                let gamemode = "";
                let maxPlayers = 0;
                try {
                    const parsed = JSON.parse(text) as { gamemode?: unknown; maxPlayers?: unknown };
                    if (typeof parsed.gamemode === "string") gamemode = parsed.gamemode;
                    if (typeof parsed.maxPlayers === "number" && Number.isFinite(parsed.maxPlayers)) {
                        maxPlayers = Math.floor(parsed.maxPlayers);
                    }
                } catch {}
                const formatted = callbacks.formatNotification?.(id, text) ?? text;
                callbacks.onRoomFull({ gamemode, maxPlayers }, formatted, color, durationMs, id);
            } else if (callbacks?.onSandboxAdmin && id === SERVER_NOTIFICATION_IDS.SANDBOX_ADMIN) {
                const formatted = callbacks.formatNotification?.(id, text) ?? text;
                callbacks.onSandboxAdmin(formatted, color, durationMs, id);
            } else if (id === SERVER_NOTIFICATION_IDS.BOUNTY_LOST) {
                state.lostBounty = { ...JSON.parse(text), receivedAtMs: now };
            } else if (id === SERVER_NOTIFICATION_IDS.CHECKPOINT_OPENED) {
                try {
                    const parsed = JSON.parse(text) as { checkpoint?: unknown };
                    if (typeof parsed.checkpoint === "number" && Number.isInteger(parsed.checkpoint)) {
                        state.openedCheckpoints.push(parsed.checkpoint);
                    }
                } catch {}
            } else {
                const formatted = callbacks?.formatNotification?.(id, text) ?? text;
                state.pushNotification(formatted, color, durationMs, id, now);
                if (id === SERVER_NOTIFICATION_IDS.UPDATE_PENDING) callbacks?.onSystemMessage?.(formatted);
            }
            break;
        }
        case ClientBound.ServerInfo: {
            const gamemode = r.stringNT();
            const host = r.stringNT();
            const layout = r.at < r.length ? r.stringNT() : "";
            if (layout && gamemode.startsWith("expedition/")) {
                const seed = Number(layout);
                if (Number.isFinite(seed)) setLayout(gamemode.slice("expedition/".length) as ZoneId, seed);
            }
            state.serverGamemode = gamemode;
            state.serverHost = host;
            state.serverLayout = layout;
            callbacks?.onServerInfo?.(gamemode, host, layout);
            break;
        }
        case ClientBound.Ping: {
            callbacks?.onPing?.(now);
            break;
        }
        case ClientBound.Accept: {
            const level = r.vi();
            state.permissionLevel = level;
            state.accepted = true;
            callbacks?.onAccept?.(level);
            break;
        }
        case ClientBound.PlayerCount: {
            state.globalPlayerCount = r.vu();
            break;
        }
        case ClientBound.DashState: {
            const charges = r.u8(), max = r.u8(), nextMs = r.vu(), distance = r.vu(), ticks = r.u8(), pursuit = !!r.u8();
            state.dash = max && ticks ? { charges, max, nextMs, distance, ticks, pursuit, received: now } : null;
            if (!state.dash) state.dashPress = undefined;
            break;
        }
        case ClientBound.AbilityState: {
            const coreIdx = r.u8();
            const coreId =
                coreIdx !== ABILITY_CORE_INDEX_NONE && coreIdx < CORE_ID_BY_INDEX.length
                    ? CORE_ID_BY_INDEX[coreIdx]
                    : null;
            const activePhase = r.u8() as AbilityActivePhaseValue;
            const activeFlags = r.u8();
            const cooldownRemainingMs = r.vu();
            const cooldownTotalMs = r.vu();
            const charges = r.u8();
            const maxCharges = r.u8();
            const activeRemainingMs = r.vu();
            const activeTotalMs = r.vu();
            const holdProgressPermille = r.vu();
            const holdMaxMs = r.vu();
            const passiveStatus = r.u8() as AbilityPassiveStatusValue;
            const passiveFlags = r.u8();
            const passiveCooldownRemainingMs = r.vu();
            const passiveCooldownTotalMs = r.vu();
            const passiveCharges = r.vu();
            const passiveMaxCharges = r.vu();
            const passiveTriggerCount = r.u8();

            const next: AbilityClientState = {
                coreId,
                activePhase,
                activeFlags,
                cooldownRemainingMs,
                cooldownTotalMs,
                charges,
                maxCharges,
                activeRemainingMs,
                activeTotalMs,
                holdProgressPermille,
                holdMaxMs,
                passiveStatus,
                passiveFlags,
                passiveCooldownRemainingMs,
                passiveCooldownTotalMs,
                passiveCharges,
                passiveMaxCharges,
                passiveTriggerCount,
                receivedAtMs: now,
            };
            state.ability = next;
            state.abilityRevision++;
            callbacks?.onAbilityState?.(next);
            break;
        }
        case ClientBound.VisualEvent: {
            const kind = r.u8() as VisualEventKindValue;
            const x = r.float();
            const y = r.float();
            const radius = r.float();
            const color = r.u32();
            const durationMs = r.vu();
            const to = VISUAL_EVENTS_WITH_END.has(kind) ? { x: r.float(), y: r.float() } : undefined;
            const item = state.pushVisualEvent(kind, x, y, radius, color, durationMs, now, to);
            callbacks?.onVisualEvent?.(item);
            break;
        }
        case ClientBound.TetherState: {
            const count = r.vu();
            const next: TetherBeamState[] = [];
            for (let i = 0; i < count; i++) {
                const kind = r.u8() as TetherKindValue;
                const sourceKey = r.entid();
                const targetKey = r.entid();
                const color = r.u32();
                if (targetKey !== 0 && (sourceKey !== 0 || kind === TetherKind.PathfinderLock)) {
                    next.push({ kind, sourceKey, targetKey, color });
                }
            }
            state.setTethers(next);
            callbacks?.onTetherState?.(next);
            break;
        }
        case ClientBound.Effects: {
            const flags = r.u8();
            if ((flags & EFFECTS_PACKET_FLAG_ENTITY_MASKS) !== 0) {
                const count = r.vu();
                for (let i = 0; i < count; i++) {
                    const key = r.entid();
                    const mask = r.vu();
                    if (key !== 0) {
                        if (mask === 0) state.entityEffects.delete(key);
                        else state.entityEffects.set(key, mask);
                        if (!(mask & EFFECT_BIT_BY_ID.cracked)) state.entityCracks.delete(key);
                    }
                }
            }
            if ((flags & EFFECTS_PACKET_FLAG_SELF_DETAILS) !== 0) {
                const count = r.vu();
                const next: SelfEffectState[] = [];
                let selfMask = 0;
                for (let i = 0; i < count; i++) {
                    const idx = r.u8();
                    const remainingMs = r.vu();
                    const stacks = r.u8();
                    const detailFlags = r.u8();
                    const effectId = EFFECT_ID_BY_INDEX[idx];
                    if (effectId) {
                        selfMask |= 1 << idx;
                        next.push({
                            effectId,
                            remainingMs,
                            receivedAtMs: now,
                            stacks,
                            frozen: (detailFlags & EFFECT_DETAIL_FLAG_FROZEN) !== 0,
                            permanent: (detailFlags & EFFECT_DETAIL_FLAG_PERMANENT) !== 0,
                        });
                    }
                }
                state.selfEffects = next;
                state.selfEffectMask = selfMask;
                state.selfEffectsRevision++;
            }
            if ((flags & EFFECTS_PACKET_FLAG_IMMUNE_EVENTS) !== 0) {
                const count = r.vu();
                for (let i = 0; i < count; i++) {
                    const key = r.entid();
                    const idx = r.u8();
                    const effectId = EFFECT_ID_BY_INDEX[idx];
                    if (key !== 0 && effectId) {
                        state.pushImmunePopup(key, effectId, now);
                    }
                }
            }
            if ((flags & EFFECTS_PACKET_FLAG_POISON_PENDING) !== 0) {
                const count = r.vu();
                for (let i = 0; i < count; i++) {
                    const key = r.entid();
                    const tenths = r.vu();
                    if (key !== 0) {
                        if (tenths === 0) state.entityPendingPoison.delete(key);
                        else state.entityPendingPoison.set(key, tenths / 10);
                    }
                }
            }
            if (flags & EFFECTS_PACKET_FLAG_LOCKED_HEALTH) state.lockedHealth = r.float();
            if (flags & EFFECTS_PACKET_FLAG_CRACKS) {
                const count = r.vu();
                for (let i = 0; i < count; i++) {
                    const key = r.entid(), stacks = r.u8(), until = now + r.vu();
                    if (key) state.entityCracks.set(key, { stacks, until });
                }
            }
            callbacks?.onEffects?.();
            break;
        }
        case ClientBound.BuildInfo: {
            const buildId = r.vi();
            const coreRaw = r.stringNT();
            const weaponCount = r.vu();
            const weapons: BuildInfoWeapon[] = [];
            for (let i = 0; i < weaponCount; i++) {
                const kindRaw = r.stringNT();
                const rarity = r.u8() as Rarity;
                const flags = r.u8();
                const mount = (flags & 1) !== 0 ? r.vi() : undefined;
                const aim = (flags & 2) !== 0 ? r.vi() : undefined;
                if (Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, kindRaw) && rarity >= 0 && rarity <= 7) {
                    const w: { kind: WeaponId; rarity: Rarity; mount?: number; aim?: number } = {
                        kind: kindRaw as WeaponId,
                        rarity,
                    };
                    if (mount !== undefined) w.mount = mount;
                    if (aim !== undefined) w.aim = aim;
                    weapons.push(w);
                }
            }
            if (Object.prototype.hasOwnProperty.call(CORE_BY_ID, coreRaw)) {
                const record: BuildInfoRecord = {
                    buildId,
                    core: coreRaw as CoreId,
                    weapons,
                };
                state.builds.set(buildId, record);
                callbacks?.onBuildInfo?.(record);
            }
            break;
        }
        case ClientBound.DamageNumbers: {
            const hitCount = r.vu();
            for (let i = 0; i < hitCount; i++) {
                const entityKey = r.u32();
                const rawAmount = r.float();
                const x = r.float();
                const y = r.float();
                if (Number.isFinite(rawAmount) && rawAmount !== 0) {
                    const crit = rawAmount < 0;
                    const amount = crit ? -rawAmount : rawAmount;
                    state.pushDamagePopup(entityKey, amount, x, y, now, crit);
                }
            }
            const dpsCount = r.vu();
            for (let i = 0; i < dpsCount; i++) {
                const entityKey = r.u32();
                const dps = r.float();
                if (dps < 0 || !Number.isFinite(dps)) {
                    state.dummyDps.delete(entityKey);
                } else {
                    state.dummyDps.set(entityKey, dps);
                }
            }
            break;
        }
        case ClientBound.Loot: {
            state.groundDrops.receive(JSON.parse(r.stringNT()), now);
            break;
        }
        case ClientBound.Squad: {
            const update: NonNullable<typeof state.squad> = JSON.parse(r.stringNT());
            if (state.squad?.events.length) update.events.unshift(...state.squad.events);
            for (const [i, mate] of update.markers.entries()) {
                const old = state.squad?.markers[i];
                if (old && mate.name === old.name && mate.build === old.build) {
                    mate.remainder = old.remainder ?? new HealthRemainder();
                    mate.remainder.update(old.health, mate.health, now);
                }
            }
            state.squad = update;
            break;
        }
        case ClientBound.SquadInvite: {
            const message: import("../../../shared/src/squad").SquadInviteMessage = JSON.parse(r.stringNT());
            if ("result" in message) state.squadInviteResult = { ...message.result, receivedAtMs: now };
            else state.squadInvite = message.invite ? { ...message.invite, receivedAtMs: now } : undefined;
            break;
        }
        case ClientBound.Portal:
            callbacks?.onPortal?.(r.stringNT() as import("../../../shared/src/layeredMap").ZoneId | "", r.stringNT(), r.stringNT());
            break;
        case ClientBound.Tuning:
            state.tuning = JSON.parse(r.stringNT()) as TuningState;
            retune(usableTuning(state.tuning.tuning));
            break;
        case ClientBound.PvpReward:
            state.pvpRewards.push(JSON.parse(r.stringNT()));
            break;
        case ClientBound.SuperEvent: {
            let news: import("../../../shared/src/expedition").SuperEvent;
            try {
                news = JSON.parse(r.stringNT());
            } catch {
                break;
            }
            if (!news || typeof news !== "object") break;
            if (news.type === "craft") {
                if (
                    typeof news.name === "string" &&
                    typeof news.kind === "string" &&
                    Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, news.kind) &&
                    news.rarity === 7 &&
                    typeof news.count === "number" &&
                    Number.isSafeInteger(news.count) &&
                    news.count >= 1
                ) {
                    state.superEvents.push(news);
                }
                break;
            }
            if (!isSpiralRoom(state) && state.serverGamemode === `expedition/${news.zone}`) {
                const markers = state.superMarkers;
                if (news.event === 'appeared' && news.x !== undefined && news.y !== undefined) {
                    const known = markers.has(news.kind);
                    markers.set(news.kind, { x: news.x, y: news.y });
                    if (known) break;
                } else markers.delete(news.kind);
            }
            state.superEvents.push(news);
            break;
        }
        case ClientBound.ZoneBoss: {
            const bars: typeof state.zoneBars = JSON.parse(r.stringNT());
            for (const bar of bars) {
                const old = state.zoneBars.find(({ kind, rarity, max }) => kind === bar.kind && rarity === bar.rarity && max === bar.max);
                if (!old || bar.max <= 0) continue;
                bar.remainder = old.remainder ?? new HealthRemainder();
                bar.remainder.update(old.hp / old.max, bar.hp / bar.max, now);
            }
            state.zoneBars = bars;
            break;
        }
        case ClientBound.Story: {
            const story: import("../../../shared/src/story").StoryUpdate = JSON.parse(r.stringNT());
            state.storyEvents.push(...story.events ?? []);
            state.story = story;
            break;
        }
        case ClientBound.Spiral: {
            const spiral = JSON.parse(r.stringNT()) as SpiralState;
            if (spiral && typeof spiral === "object") {
                if (spiral.catchup !== undefined) {
                    spiral.catchup = Boolean(spiral.catchup);
                }
                if (spiral.marks !== undefined) {
                    if (Array.isArray(spiral.marks)) {
                        spiral.marks = spiral.marks
                            .filter((m): m is { x: number; y: number; boss?: boolean } =>
                                Boolean(m) && typeof m === "object" && Number.isFinite(m.x) && Number.isFinite(m.y)
                            )
                            .map((m) => (m.boss ? { x: m.x, y: m.y, boss: true } : { x: m.x, y: m.y }));
                    } else {
                        delete spiral.marks;
                    }
                }
                if (spiral.progress !== undefined) {
                    const p = spiral.progress;
                    if (
                        p &&
                        typeof p === "object" &&
                        Number.isFinite(p.spawned) &&
                        p.spawned >= 0 &&
                        Number.isFinite(p.total) &&
                        p.total >= 0
                    ) {
                        const clean: NonNullable<SpiralState["progress"]> = {
                            spawned: Math.floor(p.spawned),
                            total: Math.floor(p.total),
                            full: Boolean(p.full),
                        };
                        if (!clean.full) {
                            if (typeof p.endsMs === "number" && Number.isFinite(p.endsMs) && p.endsMs >= 0) {
                                clean.endsMs = p.endsMs;
                            }
                            if (typeof p.clearMs === "number" && Number.isFinite(p.clearMs) && p.clearMs > 0) {
                                clean.clearMs = p.clearMs;
                            }
                        }
                        spiral.progress = clean;
                    } else {
                        delete spiral.progress;
                    }
                }
                if (spiral.field !== undefined) {
                    if (Array.isArray(spiral.field)) {
                        spiral.field = spiral.field
                            .filter(
                                (f): f is { kind: string; rarity: number; n: number } =>
                                    Boolean(f) &&
                                    typeof f === "object" &&
                                    typeof f.kind === "string" &&
                                    f.kind.length > 0 &&
                                    Number.isFinite(f.rarity) &&
                                    Number.isFinite(f.n) &&
                                    f.n >= 1
                            )
                            .map((f) => ({
                                kind: f.kind,
                                rarity: Math.max(0, Math.min(7, Math.floor(f.rarity))),
                                n: Math.floor(f.n),
                            }));
                    } else {
                        delete spiral.field;
                    }
                }
                if (spiral.xp !== undefined) {
                    if (typeof spiral.xp === "number" && Number.isFinite(spiral.xp) && spiral.xp >= 0) {
                        spiral.xp = Math.floor(spiral.xp);
                    } else {
                        delete spiral.xp;
                    }
                }
            }
            state.spiral = spiral;
            state.spiralReceived = now;
            state.spiralRevision++;
            callbacks?.onSpiral?.(spiral);
            break;
        }
        case ClientBound.ZoneStake:
            state.zoneStakes = JSON.parse(r.stringNT());
            break;
        case ClientBound.ZoneState: {
            const zone: import("../../../shared/src/expedition").ZoneState = JSON.parse(r.stringNT());
            if (zone.open && !zone.world && state.zone?.world) zone.world = state.zone.world;
            state.zone = zone;
            state.zoneReceived = now;
            break;
        }
        case ClientBound.ChatMessage: {
            const channel = r.u8();
            if (channel !== ChatChannel.Room && channel !== ChatChannel.Squad && channel !== ChatChannel.World) break;
            const name = r.stringNT();
            r.u8(); // Reserved
            const anchor = r.u32();
            const kind = r.u8();
            if (kind !== ChatKind.Text && kind !== ChatKind.Phrase) break;
            const content = kind === ChatKind.Text
                ? { kind, text: r.stringNT() } as const
                : { kind, phraseId: r.u8() } as const;
            state.chatMessages.push({ channel, name, anchor, ...content, receivedAtMs: now });
            if (state.chatMessages.length > 50) state.chatMessages.shift();
            break;
        }
        case ClientBound.DamageMeter: {
            const active = r.u8() === 1;
            if (!active) {
                const next: DamageMeterClientState = {
                    active: false,
                    elapsedMs: 0,
                    rows: [],
                    targetRarity: -1,
                    frozen: false,
                    showHitRate: false,
                    receivedAtMs: now,
                };
                state.damageMeter = next;
                state.damageMeterRevision++;
                callbacks?.onDamageMeter?.(next);
                break;
            }
            const elapsedMs = r.vu();
            const flags = r.u8();
            const rawRarity = r.u8();
            const targetRarity = rawRarity <= 7 ? rawRarity : -1;
            const frozen = (flags & 1) !== 0;
            const showHitRate = (flags & 2) !== 0;
            const count = r.u8();
            const rows: DamageMeterRow[] = [];
            for (let i = 0; i < count; i++) {
                const rowKind = r.u8() as DamageMeterRowKindValue;
                const weaponIndex = r.u8();
                const refId = r.stringNT();
                const rarity = r.u8();
                const mountDeg = r.vi();
                const damage = r.float();
                const shotsFired = r.vu();
                const shotsHit = r.vu();
                const hasHitRate = r.u8() === 1;
                rows.push({
                    rowKind,
                    weaponIndex,
                    refId,
                    rarity,
                    mountDeg,
                    damage,
                    shotsFired,
                    shotsHit,
                    hasHitRate,
                });
            }
            const next: DamageMeterClientState = {
                active: true,
                elapsedMs,
                rows,
                targetRarity,
                frozen,
                showHitRate,
                receivedAtMs: now,
            };
            state.damageMeter = next;
            state.damageMeterRevision++;
            callbacks?.onDamageMeter?.(next);
            break;
        }
        case CLIENT_BOUND_ELEMENTS: {
            decodeElementPacket(r.stringNT(), state, now);
            break;
        }
        case ClientBound.InvalidParty:
        case ClientBound.PartyCode:
        case ClientBound.ProofOfWork:
        case ClientBound.Compressed:
            // Unused by diepcustom server
            break;
    }

    return header;
}
