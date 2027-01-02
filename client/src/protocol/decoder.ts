import {
    ABILITY_CORE_INDEX_NONE,
    ChatChannel,
    ChatFlags,
    ChatKind,
    CIRCUITS,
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
    type ProgramBarrelState,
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

const DEATH_OP_F32 = new Float32Array(6);
{
    let op = 1 - 1 / 6;
    for (let i = 0; i < 5; ++i) {
        op -= 1 / 6;
        if (op < 0) op = 0;
        DEATH_OP_F32[i] = op;
    }
    DEATH_OP_F32[5] = 0;
}

function applyMotionResiduals(ent: ClientEntity, pm: number, rx: number, ry: number, ra: number, now: number): void {
    if (pm & 1) {
        const dx = (ent.vx + rx) | 0;
        ent.vx = dx;
        ent.updateX((ent.x + dx) | 0, now);
    }
    if (pm & 2) {
        const dy = (ent.vy + ry) | 0;
        ent.vy = dy;
        ent.updateY((ent.y + dy) | 0, now);
    }
    if (pm & 4) {
        const da = (ent.va + ra) | 0;
        ent.va = da;
        const na = (ent.a + da) | 0;
        ent.a = na;
        ent.updateAngle(na / 64, now);
    }
}

function decodeCreation(r: PacketReader, key: number, state: WorldState, tick: number, now: number): void {
    // coretank/21 dense 11-bit component mask + 16-bit non-default presence mask.
    const denseMask = r.vu();
    const nonDef = r.vu();

    const hasRelations = (denseMask & (1 << 0)) !== 0;
    const hasBarrel = (denseMask & (1 << 1)) !== 0;
    const hasPhysics = (denseMask & (1 << 2)) !== 0;
    const hasHealth = (denseMask & (1 << 3)) !== 0;
    const hasArena = (denseMask & (1 << 4)) !== 0;
    const hasName = (denseMask & (1 << 5)) !== 0;
    const hasCamera = (denseMask & (1 << 6)) !== 0;
    const hasPosition = (denseMask & (1 << 7)) !== 0;
    const hasStyle = (denseMask & (1 << 8)) !== 0;
    const hasScore = (denseMask & (1 << 9)) !== 0;
    const hasTeam = (denseMask & (1 << 10)) !== 0;

    const mask =
        (hasRelations ? ComponentBit.Relations : 0) |
        (hasBarrel ? ComponentBit.Barrel : 0) |
        (hasPhysics ? ComponentBit.Physics : 0) |
        (hasHealth ? ComponentBit.Health : 0) |
        (hasArena ? ComponentBit.Arena : 0) |
        (hasName ? ComponentBit.Name : 0) |
        (hasCamera ? ComponentBit.Camera : 0) |
        (hasPosition ? ComponentBit.Position : 0) |
        (hasStyle ? ComponentBit.Style : 0) |
        (hasScore ? ComponentBit.Score : 0) |
        (hasTeam ? ComponentBit.Team : 0);

    const ent = state.acquireEntity(key, mask, tick, now);

    if (hasPosition) {
        ent.x = r.vi();
        ent.y = r.vi();
        const a = r.vi();
        ent.a = a;
        ent.angle = a / 64;
        if (nonDef & (1 << 0)) ent.posFlags = r.vu();
    }
    if (hasPhysics) {
        ent.size = r.float();
        ent.sides = r.vu();
        if (nonDef & (1 << 1)) ent.width = r.float();
        if (nonDef & (1 << 2)) ent.absorbtionFactor = r.float();
        if (nonDef & (1 << 3)) ent.pushFactor = r.float();
        if (nonDef & (1 << 4)) ent.physFlags = r.vu();
    }
    if (hasStyle) {
        ent.color = r.vu();
        ent.styleFlags = r.vu();
        ent.zIndex = r.vu();
        if (nonDef & (1 << 5)) ent.borderWidth = r.float64Precision();
        if (nonDef & (1 << 6)) ent.opacity = r.float();
    }
    if (hasHealth) {
        ent.maxHealth = r.float();
        ent.health = (nonDef & (1 << 7)) ? r.float() : ent.maxHealth;
        if (nonDef & (1 << 8)) ent.healthFlags = r.vu();
    }
    if (hasRelations) {
        if (nonDef & (1 << 9)) ent.parentKey = r.entid();
        if (nonDef & (1 << 10)) ent.ownerKey = r.entid();
        if (nonDef & (1 << 11)) ent.teamKey = r.entid();
    }
    if (hasBarrel) {
        ent.reloadTime = r.float();
        if (nonDef & (1 << 12)) ent.trapezoidDirection = r.float();
        if (nonDef & (1 << 13)) ent.barrelFlags = r.vu();
    }
    if (hasName) {
        if (nonDef & (1 << 14)) ent.nameFlags = r.vu();
        if (nonDef & (1 << 15)) ent.name = r.stringNT();
    }
    if (hasScore) {
        ent.score = r.float();
    }
    if (hasTeam) {
        ent.teamFlags = r.vu();
        ent.teamColor = r.vu();
        ent.mothershipX = r.float();
        ent.mothershipY = r.float();
    }
    if (hasArena) {
        ent.arenaFlags = r.vu();
        ent.playersNeeded = r.vi();
        ent.leftX = r.float();
        ent.topY = r.float();
        ent.rightX = r.float();
        ent.bottomY = r.float();
        ent.leaderX = r.float();
        ent.leaderY = r.float();
        ent.ticksUntilStart = r.float();
        ent.scoreboardAmount = r.vu();
        const sbMask = r.vu();
        for (let i = 0; i < 10; ++i) {
            if (sbMask & (1 << i)) {
                ent.scoreboardColors[i] = r.vu();
                ent.scoreboardTanks[i] = r.vi();
                ent.scoreboardNames[i] = r.stringNT();
                ent.scoreboardSuffixes[i] = r.stringNT();
                ent.scoreboardScores[i] = r.float();
            }
        }
    }
    if (hasCamera) {
        ent.playerKey = r.entid();
        ent.cameraFlags = r.vu();
        ent.fov = r.float();
        ent.level = r.vi();
        ent.tank = r.vi();
        ent.levelbarProgress = r.float();
        ent.levelbarMax = r.float();
        ent.statsAvailable = r.vi();
        ent.cameraX = r.float();
        ent.cameraY = r.float();
        ent.cameraScore = r.float();
        ent.respawnLevel = r.vi();
        ent.killedBy = r.stringNT();
        ent.spawnTick = r.vi();
        ent.deathTick = r.vi();
        ent.tankOverride = r.stringNT();
        ent.movementSpeed = r.float();
        ent.unusedClientId = r.vu();
        const statMask = r.u8();
        for (let i = 0; i < 8; ++i) {
            if (statMask & (1 << i)) {
                ent.statLimits[i] = r.vi();
                ent.statLevels[i] = r.vi();
                ent.statNames[i] = r.stringNT();
            }
        }
    }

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
            let prevDelSlot = state.entityList.length;
            for (let i = 0; i < deleteCount; ++i) {
                const delSlot = prevDelSlot - 1 - r.vu();
                prevDelSlot = delSlot;
                const ent = state.entityList[delSlot];
                if (!ent) throw new Error(`Invalid delete slot ${delSlot}`);
                state.deleteEntity(ent.key);
            }

            const updCount = r.vu();
            let slot = -1;
            for (let i = 0; i < updCount; ++i) {
                const tag = r.u8();
                if (tag < 0x7e) {
                    const gap = (tag / 9) | 0;
                    const rem = tag - gap * 9;
                    const rx = ((rem / 3) | 0) - 1;
                    const ry = (rem % 3) - 1;
                    slot += 1 + gap;
                    const ent = state.entityList[slot];
                    if (!ent) throw new Error(`Invalid motion slot ${slot}`);
                    ent.lastUpdatedTick = tick;
                    applyMotionResiduals(ent, 3, rx, ry, 0, now);
                } else if (tag === 0x7e) {
                    const packed = r.vu();
                    const gap = 14 + ((packed / 9) | 0);
                    const rem = packed % 9;
                    const rx = ((rem / 3) | 0) - 1;
                    const ry = (rem % 3) - 1;
                    slot += 1 + gap;
                    const ent = state.entityList[slot];
                    if (!ent) throw new Error(`Invalid motion slot ${slot}`);
                    ent.lastUpdatedTick = tick;
                    applyMotionResiduals(ent, 3, rx, ry, 0, now);
                } else if (tag === 0x7f) {
                    const packed = r.vu();
                    const gap = (packed / 18) | 0;
                    const rem = packed - gap * 18;
                    const hasRa = rem & 1;
                    const xy = rem >>> 1;
                    const rx = ((xy / 3) | 0) - 1;
                    const ry = (xy % 3) - 1;
                    const ra = hasRa ? r.vi() : 0;
                    slot += 1 + gap;
                    const ent = state.entityList[slot];
                    if (!ent) throw new Error(`Invalid motion slot ${slot}`);
                    ent.lastUpdatedTick = tick;
                    applyMotionResiduals(ent, 7, rx, ry, ra, now);
                } else if (tag < 0xe0) {
                    const sub = tag - 0x80;
                    const gapCode = sub >>> 3;
                    const mode = sub & 7;
                    const gap = gapCode < 11 ? gapCode : 11 + r.vu();
                    slot += 1 + gap;
                    const ent = state.entityList[slot];
                    if (!ent) throw new Error(`Invalid motion slot ${slot}`);
                    ent.lastUpdatedTick = tick;
                    if (mode === 0) {
                        applyMotionResiduals(ent, 4, 0, 0, 0, now);
                    } else {
                        const rx = (mode & 1) ? r.vi() : 0;
                        const ry = (mode & 2) ? r.vi() : 0;
                        const ra = (mode & 4) ? r.vi() : 0;
                        applyMotionResiduals(ent, mode, rx, ry, ra, now);
                    }
                } else if (tag < 0xef) {
                    const gap = tag < 0xee ? tag - 0xe0 : 14 + r.vu();
                    slot += 1 + gap;
                    const ent = state.entityList[slot];
                    if (!ent) throw new Error(`Invalid update slot ${slot}`);
                    decodeUpdate(r, ent, tick, now);
                } else if (tag < 0xfe) {
                    const gap = tag < 0xfd ? tag - 0xef : 14 + r.vu();
                    slot += 1 + gap;
                    const ent = state.entityList[slot];
                    if (!ent) throw new Error(`Invalid update slot ${slot}`);
                    const pm = r.u8();
                    const rx = (pm & 1) ? r.vi() : 0;
                    const ry = (pm & 2) ? r.vi() : 0;
                    const ra = (pm & 4) ? r.vi() : 0;
                    applyMotionResiduals(ent, pm, rx, ry, ra, now);
                    decodeUpdate(r, ent, tick, now);
                } else if (tag === 0xfe) {
                    const packed = r.vu();
                    const gap = packed >>> 3;
                    const opIdx = packed & 7;
                    if (opIdx >= DEATH_OP_F32.length) throw new Error(`Invalid fade step ${opIdx}`);
                    slot += 1 + gap;
                    const ent = state.entityList[slot];
                    if (!ent) throw new Error(`Invalid fade slot ${slot}`);
                    ent.lastUpdatedTick = tick;
                    const posCode = r.u8();
                    if (posCode < 9) {
                        const rx = ((posCode / 3) | 0) - 1;
                        const ry = (posCode % 3) - 1;
                        applyMotionResiduals(ent, 3, rx, ry, 0, now);
                    } else {
                        const pm = posCode - 9;
                        const rx = (pm & 1) ? r.vi() : 0;
                        const ry = (pm & 2) ? r.vi() : 0;
                        const ra = (pm & 4) ? r.vi() : 0;
                        if (pm !== 0) applyMotionResiduals(ent, pm, rx, ry, ra, now);
                    }
                    ent.updateSize(Math.fround(ent.size * 1.1), now);
                    ent.updateOpacity(DEATH_OP_F32[opIdx], now);
                } else {
                    throw new Error(`Invalid update tag 0x${tag.toString(16)}`);
                }
            }

            const createCount = r.vu();
            for (let i = 0; i < createCount; ++i) {
                const key = r.entid();
                if (key === 0) throw new Error("Invalid creation entity key 0");
                decodeCreation(r, key, state, tick, now);
            }

            if (typeof performance !== "undefined") {
                state.lastDecodeUs = (performance.now() - t0) * 1000;
            }
            if (previousPlayer !== state.camera?.playerKey || !state.isAlive()) {
                state.dash = null;
                state.programHud = null;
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
            } else if (id === SERVER_NOTIFICATION_IDS.WHISPER_RESULT) {
                const formatted = callbacks?.formatNotification?.(id, text) ?? text;
                if (formatted) state.pushLocalLine(formatted, "error", now);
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
        case ClientBound.ProgramHud: {
            const flags = r.u8(), count = flags & 0x7f;
            if (!count) {
                state.programHud = null;
                break;
            }
            const merit = r.vu(), barrels: ProgramBarrelState[] = [];
            for (let i = 0; i < count; i++) {
                const weaponIndex = r.u8(), quality = r.u8() as ProgramBarrelState["quality"];
                const mana = r.vi(), manaMax = r.vu(), manaRegen = r.vu() / 100, framesPerSecond = r.vu() / 100;
                const delay = r.vu(), recharge = r.vu(), waitTotal = r.vu();
                const uses = [];
                for (let j = r.vu(); j > 0; j--) uses.push({ circuit: CIRCUITS[r.vu()], remaining: r.vu() });
                barrels.push({ weaponIndex, quality, mana, manaMax, manaRegen, framesPerSecond, delay, recharge, waitTotal, uses });
            }
            state.programHud = { receivedAtMs: now, merit, usesMerit: !!(flags & 0x80), barrels };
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
                        ...(kindRaw === "etched" ? { etchCode: flags >>> 2 } : {}),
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
            let news: import("../../../shared/src/expedition").SuperEvent | { type: "eye"; marks: { x: number; y: number }[] };
            try {
                news = JSON.parse(r.stringNT());
            } catch {
                break;
            }
            if (!news || typeof news !== "object") break;
            if (news.type === "eye") {
                state.eyeMarkers = Array.isArray(news.marks) ? news.marks.filter(m => m && Number.isFinite(m.x) && Number.isFinite(m.y)) : [];
                state.eyeVersion++;
                break;
            }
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
            if (
                channel !== ChatChannel.Room &&
                channel !== ChatChannel.Squad &&
                channel !== ChatChannel.World &&
                channel !== ChatChannel.Whisper
            ) break;
            const name = r.stringNT();
            const flags = r.u8();
            const anchor = r.u32();
            const kind = r.u8();
            if (channel === ChatChannel.Whisper) {
                if (kind !== ChatKind.Text) break;
                const text = r.stringNT();
                const outgoing = (flags & ChatFlags.Outgoing) !== 0;
                state.chatMessages.push({
                    channel,
                    name,
                    anchor: 0,
                    flags,
                    kind,
                    text,
                    receivedAtMs: now,
                    ...(outgoing && { outgoing: true }),
                });
                if (state.chatMessages.length > 50) state.chatMessages.shift();
                break;
            }
            if (kind !== ChatKind.Text && kind !== ChatKind.Phrase) break;
            const content = kind === ChatKind.Text
                ? { kind, text: r.stringNT() } as const
                : { kind, phraseId: r.u8() } as const;
            state.chatMessages.push({ channel, name, anchor, flags, ...content, receivedAtMs: now });
            if (state.chatMessages.length > 50) state.chatMessages.shift();
            break;
        }
        case ClientBound.ChatPeers: {
            let parsed: unknown;
            try { parsed = JSON.parse(r.stringNT()); } catch { break; }
            if (!parsed || typeof parsed !== "object") break;
            const obj = parsed as { room?: unknown; other?: unknown };
            const room = Array.isArray(obj.room)
                ? obj.room.filter((n): n is string => typeof n === "string" && n.length > 0)
                : [];
            const other = Array.isArray(obj.other)
                ? obj.other
                    .filter((o): o is { name: string; zone: string } =>
                        Boolean(o) && typeof o === "object" &&
                        typeof (o as { name?: unknown }).name === "string" &&
                        (o as { name: string }).name.length > 0 &&
                        typeof (o as { zone?: unknown }).zone === "string"
                    )
                    .map((o) => ({ name: o.name, zone: o.zone }))
                : [];
            state.chatPeers = { room, other };
            state.chatPeersRevision++;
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
        case ClientBound.Batch: {
            let at = 1;
            const end = bytes.byteLength;
            while (at < end) {
                let len = 0;
                let shift = 0;
                let done = false;
                while (at < end) {
                    const b = bytes[at++];
                    len |= (b & 0x7f) << shift;
                    if ((b & 0x80) === 0) {
                        done = true;
                        break;
                    }
                    shift += 7;
                    if (shift > 28) break;
                }
                if (!done || len <= 0 || at + len > end) {
                    throw new Error("Malformed batch frame");
                }
                decodePacket(bytes.subarray(at, at + len), state, now, callbacks);
                at += len;
            }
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
