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

import type GameServer from "../Game";
import type Client from "../Client";
import Writer from "../Coder/Writer";
import TankBody from "../Entity/Tank/TankBody";
import LivingEntity from "../Entity/Live";
import ObjectEntity from "../Entity/Object";

import {
    AbilityActivePhase,
    AbilityPassiveStatus,
    EFFECT_HIDDEN_ON_ENEMIES_MASK,
    EFFECT_BIT_BY_ID,
    SERVER_TPS,
    TetherKind,
} from "../../../shared/src";
import {
    encodeEffectsPacket,
    type EntityMaskUpdate,
    type CrackUpdate,
    type EntityPendingPoisonUpdate,
    type WireImmuneEvent,
} from "../coretank/effectsPacket";
import type { SelfEffectWireDetail } from "../coretank/effects";
import { ElementSyncTracker } from "../coretank/elementPacket";
import { encodeAbilityStatePacket, encodeTetherStatePacket, type WireTetherEntry } from "../coretank/abilities/packets";
import {
    canViewerSeeTetherEndpoint,
    computeViewerOverrideBits,
    createViewerVisionContext,
    isAlliedToViewer,
    ViewerOverrideBits,
    isGlobalEntityVisibleToViewer,
    isOthersAllyShot,
    isRootVisibleToViewer,
    type ViewerVisionContext,
} from "../coretank/vision";

import { DirtyGroupFlags, Entity, EntityStateFlags } from "./Entity";
import { CameraGroup, RelationsGroup } from "./FieldGroups";
import { SnapVisFlags } from "./Manager";
import { CameraFlags, ClientBound, HealthFlags, levelToScore, levelToScoreTable, PhysicsFlags, Stat } from "../Const/Enums";
import { getTankById } from "../Const/TankDefinitions";

import { compileCreation, compileNonPosUpdate } from "./UpcreateCompiler";
import { maxPlayerLevel } from "../config";
import { combatLevel } from "../../../shared/src/catalog/multipliers";

const _f32 = new Float32Array(1);
const _i32 = new Int32Array(_f32.buffer);
const f32Bits = (v: number): number => {
    _f32[0] = v;
    return _i32[0];
};
const DEATH_OP_F32 = new Float32Array(6);
const DEATH_OP_I32 = new Int32Array(DEATH_OP_F32.buffer);
{
    let op = 1 - 1 / 6;
    for (let i = 0; i < 5; ++i) {
        op -= 1 / 6;
        if (op < 0) op = 0;
        DEATH_OP_F32[i] = op;
    }
    DEATH_OP_F32[5] = 0;
}
function matchDeathOpacity(v: number): number {
    const bits = f32Bits(v);
    for (let i = 0; i < 6; ++i) {
        if (DEATH_OP_I32[i] === bits) return i;
    }
    return -1;
}

const ACK_RING_SIZE = 128;
const ACK_RING_MASK = ACK_RING_SIZE - 1;
const ACK_BASELINE_WINDOW_MS = 15_000;
const ACK_BASELINE_CAP_MS = 500;
const ACK_CONGEST_ENTER_MS = 200;
const ACK_CONGEST_EXIT_MS = 80;

/**
 * Represents any entity with a camera field group.
 */
export class CameraEntity extends Entity {
    public prepareDash(tick: number) {
        const tank = this.cameraData.values.player;
        if (TankBody.isTank(tank) && tank.cameraEntity === this && tank.hash && !tank.deletionAnimation) tank.prepareDash(tick);
    }

    /** Always existant camera field group. Present in all GUI/camera entities. */
    public cameraData: CameraGroup = new CameraGroup(this);
    
    /** Always existant relations field group. Present in all GUI/camera entities. */
    public relationsData: RelationsGroup = new RelationsGroup(this);

    /** Entity being spectated if any (deathscreen). */
    public spectatee: ObjectEntity | null = null;

    /** Used to set the current camera's level. Should be the only way used to set level. */
    public setLevel(unitLevel: number) {
        const level = combatLevel(unitLevel);
        const previousLevel = this.cameraData.values.level;

        this.cameraData.level = level;
        this.cameraData.levelbarMax = level < maxPlayerLevel ? 1 : 0; // quick hack, not correct values
        
        const levelScore = levelToScore(level);
        const player = this.cameraData.values.player;
        const isCoreTankLoadout = TankBody.isTank(player) && player.coreId !== null;

        if (!isCoreTankLoadout) this.cameraData.score = levelScore;

        if (this.getClient()?.inputs.isPossessing) return; // TODO rework possession logic

        if (TankBody.isTank(player)) {
            const scaleFactor = Math.pow(1.01, level - previousLevel);
            player.scale(scaleFactor);
            player.calculateStatData();

            if (!isCoreTankLoadout) {
                player.scoreData.score = levelScore;
                player.scoreReward = levelScore;
            }
        }

        // Update stats available
        const statIncrease = ClientCamera.calculateStatCount(level) - ClientCamera.calculateStatCount(previousLevel);
        this.cameraData.statsAvailable += statIncrease;

        const fieldFactor = TankBody.isTank(player)
            ? player.definition.fieldFactor
            : (getTankById(this.cameraData.values.tank)?.fieldFactor ?? 1);
        this.setFieldFactor(fieldFactor);
        this.calculateLevelData();
    }

    /** Returns the camera's client if it exists */
    public getClient(): Client | null {
        return null;
    }

    /** Sets the current FOV by field factor. */
    public setFieldFactor(fieldFactor: number) {
        this.cameraData.FOV = (.55 * fieldFactor) / Math.pow(1.01, (this.cameraData.values.level - 1) / 2);
    }
    
    public addScore(score: number) {
        this.cameraData.score += score;
        
        const player = this.cameraData.values.player;
        if (player?.scoreData) player.scoreData.score += score;

        this.calculateLevelData();
    }

    public setScore(score: number) {
        this.cameraData.score = score;

        const player = this.cameraData.values.player;
        if (player?.scoreData) player.scoreData.score = score;

        this.calculateLevelData();
    }

    public addStat(statId: Stat, amount: number) {
        this.cameraData.statLevels[statId] += amount;
        
        const player = this.cameraData.values.player;
    
        if (TankBody.isTank(player)) player.calculateStatData();
    }

    public setStat(statId: Stat, amount: number) {
        this.cameraData.statLevels[statId] = amount;
        
        const player = this.cameraData.values.player;
    
        if (TankBody.isTank(player)) player.calculateStatData();
    }

    public calculateLevelData() {
        const player = this.cameraData.values.player;
        if (!TankBody.isTank(player) || player.coreId !== null) return;

        const score = this.cameraData.values.score;
        let newLevel = this.cameraData.values.level;
        while (newLevel < levelToScoreTable.length && score - levelToScore(newLevel + 1) >= 0) newLevel += 1

        if (newLevel !== this.cameraData.values.level) {
            this.setLevel(newLevel);
            this.cameraData.score = player.scoreData.score = score;
        }

        if (newLevel < levelToScoreTable.length) {
            const levelScore = levelToScore(this.cameraData.values.level)
            this.cameraData.levelbarMax = levelToScore(this.cameraData.values.level + 1) - levelScore;
            this.cameraData.levelbarProgress = score - levelScore;
        }
    }

    public tick(tick: number) {
        if (Entity.exists(this.cameraData.values.player)) {
            const focus = this.cameraData.values.player;
            if (!(this.cameraData.values.flags & CameraFlags.usesCameraCoords) && ObjectEntity.isObject(focus)) {
                // Keep server viewport coords current without dirtying wire state while the client tracks player.x/y directly.
                this.cameraData.values.cameraX = focus.rootParent.positionData.values.x;
                this.cameraData.values.cameraY = focus.rootParent.positionData.values.y;
            }
        } else {
            this.cameraData.flags |= CameraFlags.usesCameraCoords;
        }
    }
}

/**
 * This is the entity that controls stats and other gui data.
 * It is also the class that compiles entity data and sends it to the client.
 */
export default class ClientCamera extends CameraEntity {
    /** Client interface. */
    public client: Client;
    /** All entities in the view of the camera (kept in lockstep with flat typed arrays viewIds/viewHashes). */
    private view: Entity[] = [];
    private viewIds: Int32Array;
    private viewHashes: Uint8Array;
    // Last wire integers [x, y, a, vx, vy, va] and last float32 size per dense slot (lockstep with WorldState.entityList).
    private motion = new Int32Array(6 * 128);
    private lastSize = new Float32Array(128);
    // Only retain references from the last sent view. Never queue historical
    // positions, visibility overrides, or entities entering sight during a stall.
    private deferred: Map<Entity, number> | null = null;
    private blockedSince = 0;
    private bufCongested = false;
    private ackCongested = false;
    private hasAck = false;
    private readonly sentTicks = new Uint32Array(ACK_RING_SIZE);
    private readonly sentTimes = new Float64Array(ACK_RING_SIZE);
    private sentHead = 0;
    private sentCount = 0;
    private lastSentTick = 0;
    private lastAckedTick = -1;
    private ackMinPrev = Infinity;
    private ackMinCurr = Infinity;
    private ackWindowStart = -1;
    /** O(1) entity.id -> index in `this.view` (-1 when absent). */
    private viewIndex: Int32Array;
    /** O(1) stamp table for current tick's `entitiesInRange` membership. */
    private inRangeStamp: Uint32Array;
    private rangeStamp = 0;
    /** Reusable per-tick flat typed-array scratch buffers (zero GC, monomorphic V8 loops). */
    private entitiesInRangeIds: Int32Array;
    private deleteSlots: Int32Array;
    private updateSlots: Int32Array;
    private updateOverrides: Uint8Array;
    private updateChanged: Uint8Array;
    private updatePosMask: Uint8Array;
    private updateKind: Uint8Array;
    private creationsScratch: Entity[] = [];
    /** Last sent 0x0D effect mask indexed by entity.id (0 when not sent). */
    private sentEffectMasks: Int32Array;
    private readonly sentCracks = new Map<number, number>();
    /** Last sent 0x0D pending poison tenths indexed by entity.id (0 when not sent). */
    private sentPendingPoison: Uint32Array;
    /** Sparse list of entity IDs with non-zero sent 0x0D mask or pending poison (avoids scanning full view). */
    private sentEffectIds: number[] = [];
    private inSentEffects: Uint8Array;
    private effectVisitStamp: Uint32Array;
    private effectStampCounter = 0;
    /** Last sent per-viewer vision override bits indexed by entity.id (0 on the fast path). */
    private viewerOverrides: Uint8Array;
    /** Last sent self entity key and EffectSet.detailVersion for change-only 0x0D sync. */
    private lastSelfEffectKey = 0;
    private lastSelfEffectVersion = -1;
    private lastLockedHealth = 0;
    /** Last sent self player key and ability/passive state versions for change-only 0x0C sync. */
    private lastAbilityPlayerKey = 0;
    private lastAbilityActiveVersion = -1;
    private lastAbilityPassiveVersion = -1;
    private lastDashPlayerKey = 0;
    private lastDashVersion = -1;
    private lastProgramPacket: Uint8Array | null = null;
    private nextProgramTick = 0;
    /** Last wire-flushed camera player & flags so mutations after cameras tick (e.g. afterCamerasTick) are never lost to postTick wipeState(). */
    private lastSentPlayer: Entity | null = null;
    private lastSentCameraFlags = -1;
    /** Last sent 0x11 TetherState signature for change-only sync. */
    private lastSentTetherSig = "";
    /** Per-viewer change-only broadcaster for S->C ElementState (0x24). */
    private readonly elementSync = new ElementSyncTracker();

    /** Calculates the amount of stats available at a specific level. */
    public static calculateStatCount(level: number) {
        if (level <= 0) return 0;
        if (level <= 28) return level - 1;

        return Math.floor(level / 3) + 18;
    }

    public constructor(game: GameServer, client: Client) {
        super(game);

        const cap = game.entities.capacity;
        this.viewIds = new Int32Array(cap);
        this.viewHashes = new Uint8Array(cap);
        this.viewIndex = new Int32Array(cap).fill(-1);
        this.inRangeStamp = new Uint32Array(cap);
        this.entitiesInRangeIds = new Int32Array(cap);
        this.deleteSlots = new Int32Array(cap);
        this.updateSlots = new Int32Array(cap);
        this.updateOverrides = new Uint8Array(cap);
        this.updateChanged = new Uint8Array(cap);
        this.updatePosMask = new Uint8Array(cap);
        this.updateKind = new Uint8Array(cap);
        this.sentEffectMasks = new Int32Array(cap);
        this.sentPendingPoison = new Uint32Array(cap);
        this.inSentEffects = new Uint8Array(cap);
        this.effectVisitStamp = new Uint32Array(cap);
        this.viewerOverrides = new Uint8Array(cap);

        this.client = client;

        this.cameraData.values.respawnLevel = 0;
        this.cameraData.values.level = 1;
        this.cameraData.values.score = 0;

        this.cameraData.values.FOV = .35;
        this.relationsData.values.team = this;
    }

    public override delete() {
        this.elementSync.clear();
        this.sentCracks.clear();
        this.deferred = null;
        this.bufCongested = false;
        this.ackCongested = false;
        this.hasAck = false;
        this.sentHead = 0;
        this.sentCount = 0;
        this.lastSentTick = 0;
        this.lastAckedTick = -1;
        this.ackMinPrev = Infinity;
        this.ackMinCurr = Infinity;
        this.ackWindowStart = -1;
        this.view.length = 0;
        this.sentEffectIds.length = 0;
        this.creationsScratch.length = 0;
        this.spectatee = null;
        this.lastSentPlayer = null;
        this.lastSentCameraFlags = -1;
        super.delete();
    }
    
    /** Returns the camera's client. */
    public override getClient(): Client {
        return this.client;
    }

    /** Adds an entity to the camera's current view in O(1). */
    private addToView(entity: Entity) {
        const id = entity.id;
        if (id < 0 || id >= this.viewIndex.length) return;
        const existingIdx = this.viewIndex[id];
        if (existingIdx !== -1) {
            const existing = this.view[existingIdx];
            console.log(existing.toString(), entity.toString(), existing === entity);
            this.view[existingIdx] = entity;
            this.viewIds[existingIdx] = id;
            this.viewHashes[existingIdx] = entity.preservedHash;
            return;
        }
        const pos = this.view.length;
        if (6 * pos >= this.motion.length) {
            const next = new Int32Array(this.motion.length * 2);
            next.set(this.motion);
            this.motion = next;
        }
        if (pos >= this.lastSize.length) {
            const next = new Float32Array(this.lastSize.length * 2);
            next.set(this.lastSize);
            this.lastSize = next;
        }
        this.viewIndex[id] = pos;
        this.viewIds[pos] = id;
        this.viewHashes[pos] = entity.preservedHash;
        this.view.push(entity);
    }

    /** Removes an entity from the camera's current view in O(1). */
    private removeFromView(id: number) {
        if (id < 0 || id >= this.viewIndex.length) return;
        const index = this.viewIndex[id];
        if (index === -1) return;

        const lastIdx = this.view.length - 1;
        if (index !== lastIdx) {
            const moved = this.view[lastIdx];
            const movedId = this.viewIds[lastIdx];
            this.view[index] = moved;
            this.viewIds[index] = movedId;
            this.viewHashes[index] = this.viewHashes[lastIdx];
            this.motion.copyWithin(index * 6, lastIdx * 6, lastIdx * 6 + 6);
            this.lastSize[index] = this.lastSize[lastIdx];
            this.viewIndex[movedId] = index;
        }
        this.view.pop();
        this.viewIndex[id] = -1;
    }

    /** O(1) check whether a specific entity instance is currently in this camera's view. */
    private isInView(entity: Entity): boolean {
        const id = entity.id;
        if (id < 0 || id >= this.viewIndex.length) return false;
        const idx = this.viewIndex[id];
        return idx !== -1 && this.view[idx] === entity;
    }

    /** O(1) check whether entity ID is currently in this camera's sent view (used by ElementSyncTracker). */
    public hasEntityIdInView(id: number): boolean {
        return id >= 0 && id < this.viewIndex.length && this.viewIndex[id] !== -1;
    }

    public sees(entity: ObjectEntity): boolean {
        return !this.deferred && this.isInView(entity) && isRootVisibleToViewer(createViewerVisionContext(this), entity, true);
    }

    /** Require both membership in the last sent view and normal visibility right now. */
    public chatAnchor(player: Entity | null): number {
        if (this.deferred) return 0; // A stale viewport cannot establish current membership.
        if (!Entity.exists(player) || !TankBody.isTank(player) || player.deletionAnimation || !this.isInView(player)) return 0;
        const vision = createViewerVisionContext(this);
        if (!isRootVisibleToViewer(vision, player, true)) return 0;
        const hidden = ViewerOverrideBits.OpacityMask | ViewerOverrideBits.HideNameAndHealth;
        if ((this.viewerOverrides[player.id] | computeViewerOverrideBits(vision, this.game.arena, player)) & hidden) return 0;
        if (!isAlliedToViewer(vision, player) && player.activeDeployables.some(d => d.isPhantomDecoy)) return 0;
        return ((player.hash << 16) | player.id) >>> 0;
    }

    private recordSentFrame(tick: number, now: number): void {
        const u = tick >>> 0;
        const idx = (this.sentHead + this.sentCount) & ACK_RING_MASK;
        this.sentTicks[idx] = u;
        this.sentTimes[idx] = now;
        if (this.sentCount === ACK_RING_SIZE) {
            this.sentHead = (this.sentHead + 1) & ACK_RING_MASK;
        } else {
            this.sentCount++;
        }
        this.lastSentTick = u;
    }

    private recordRttSample(rttMs: number, now: number): void {
        const sample = rttMs < ACK_BASELINE_CAP_MS ? rttMs : ACK_BASELINE_CAP_MS;
        if (this.ackWindowStart < 0) {
            this.ackWindowStart = now;
            this.ackMinCurr = sample;
            return;
        }
        const elapsed = now - this.ackWindowStart;
        if (elapsed >= ACK_BASELINE_WINDOW_MS * 2) {
            this.ackMinPrev = Infinity;
            this.ackMinCurr = sample;
            this.ackWindowStart = now;
        } else if (elapsed >= ACK_BASELINE_WINDOW_MS) {
            this.ackMinPrev = this.ackMinCurr;
            this.ackMinCurr = sample;
            this.ackWindowStart += ACK_BASELINE_WINDOW_MS;
        } else if (sample < this.ackMinCurr) {
            this.ackMinCurr = sample;
        }
    }

    private getAckBaselineMs(now: number): number {
        if (this.ackWindowStart < 0) return ACK_BASELINE_CAP_MS;
        const elapsed = now - this.ackWindowStart;
        if (elapsed >= ACK_BASELINE_WINDOW_MS * 2) {
            this.ackMinPrev = Infinity;
            this.ackMinCurr = Infinity;
            this.ackWindowStart = -1;
            return ACK_BASELINE_CAP_MS;
        }
        if (elapsed >= ACK_BASELINE_WINDOW_MS) {
            this.ackMinPrev = this.ackMinCurr;
            this.ackMinCurr = Infinity;
            this.ackWindowStart += ACK_BASELINE_WINDOW_MS;
            if (this.ackMinPrev === Infinity) {
                this.ackWindowStart = -1;
                return ACK_BASELINE_CAP_MS;
            }
        }
        const min = this.ackMinPrev < this.ackMinCurr ? this.ackMinPrev : this.ackMinCurr;
        return min < ACK_BASELINE_CAP_MS ? min : ACK_BASELINE_CAP_MS;
    }

    public onAck(tick: number, now: number): void {
        const u = tick >>> 0;
        if (this.sentCount === 0 || u <= this.lastAckedTick || u > this.lastSentTick) return;
        let lo = 0;
        let hi = this.sentCount - 1;
        let found = -1;
        while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            const t = this.sentTicks[(this.sentHead + mid) & ACK_RING_MASK];
            if (t === u) {
                found = mid;
                break;
            }
            if (t < u) lo = mid + 1;
            else hi = mid - 1;
        }
        if (found < 0) return;
        const sentAt = this.sentTimes[(this.sentHead + found) & ACK_RING_MASK];
        const drop = found + 1;
        this.sentHead = (this.sentHead + drop) & ACK_RING_MASK;
        this.sentCount -= drop;
        this.lastAckedTick = u;
        this.hasAck = true;
        this.recordRttSample(Math.max(0, now - sentAt), now);
    }

    private updateAckCongestion(now: number): boolean {
        if (!this.hasAck) return false;
        if (this.sentCount === 0) {
            this.ackCongested = false;
            return false;
        }
        const waitMs = now - this.sentTimes[this.sentHead];
        const baseline = this.getAckBaselineMs(now);
        if (this.ackCongested) {
            if (waitMs <= baseline + ACK_CONGEST_EXIT_MS) this.ackCongested = false;
        } else if (waitMs > baseline + ACK_CONGEST_ENTER_MS) {
            this.ackCongested = true;
        }
        return this.ackCongested;
    }

    public get congested(): boolean {
        if (this.deferred !== null || this.bufCongested || this.ackCongested) return true;
        if (!this.hasAck || this.sentCount === 0) return false;
        const now = performance.now();
        return now - this.sentTimes[this.sentHead] > this.getAckBaselineMs(now) + ACK_CONGEST_ENTER_MS;
    }

    /** Updates the camera's current view. */
    private updateView(tick: number) {
        const hideAllyShots = this.client.hideAllyShots;
        const now = performance.now();
        const buffered = this.client.ws?.getBufferedAmount?.() ?? 0;
        const bufCongested = buffered >= 8192 || (this.bufCongested && buffered > 0);
        this.bufCongested = bufCongested;
        const ackCongested = this.updateAckCongestion(now);
        if (bufCongested || ackCongested) {
            if (!this.deferred) this.blockedSince = tick;
            if (tick - this.blockedSince >= 250) {
                this.client.ws?.close();
                return;
            }
            const changed = this.deferred ??= new Map<Entity, number>();
            for (const entity of this.view) {
                if (!entity.entityState) continue;
                const s = entity.positionData?.state;
                // Bit 3 requests a fresh component snapshot; the low bits can
                // be merged directly into a motion tag without resetting interpolation.
                const mask = s && !s[3] && entity.entityState === EntityStateFlags.needsUpdate &&
                    entity.dirtyGroups === DirtyGroupFlags.Position ? s[0] | s[1] << 1 | s[2] << 2 : 8;
                changed.set(entity, (changed.get(entity) ?? 0) | mask);
            }
            return;
        }
        const deferred = this.deferred;
        this.deferred = null;
        const entities = this.game.entities;
        entities.prepareCameraFrame(tick);

        const w = this.client.write().u8(ClientBound.Update).vu(tick);

        const deleteSlots = this.deleteSlots;
        const updateSlots = this.updateSlots;
        const updateOverrides = this.updateOverrides;
        const updateChanged = this.updateChanged;
        const updatePosMask = this.updatePosMask;
        const updateKind = this.updateKind;
        const creations = this.creationsScratch;
        const entitiesInRangeIds = this.entitiesInRangeIds;

        let delCount = 0;
        let updCount = 0;
        creations.length = 0;
        let inRangeCount = 0;

        if (this.rangeStamp === 0xFFFFFFFF) {
            this.inRangeStamp.fill(0);
            this.rangeStamp = 0;
        }
        const stamp = ++this.rangeStamp;
        const inRangeStamp = this.inRangeStamp;
        const viewIndex = this.viewIndex;
        const viewerOverrides = this.viewerOverrides;

        const vision = createViewerVisionContext(this);
        const viewerBlinded = vision.viewerBlinded;
        const arena = this.game.arena;
        const entitiesInner = entities.inner;
        const snapHash = entities.snapHash;
        const snapState = entities.snapState;
        const snapX = entities.snapX;
        const snapY = entities.snapY;
        const snapHalfX = entities.snapHalfX;
        const snapHalfY = entities.snapHalfY;
        const snapVisFlags = entities.snapVisFlags;
        const snapRootId = entities.snapRootId;
        const camVals = this.cameraData.values;

        const fov = camVals.FOV;
        const width = (1920 / fov) / 1.5;
        const height = (1080 / fov) / 1.5;

        const l = camVals.cameraX - width;
        const r = camVals.cameraX + width;
        const t = camVals.cameraY - height;
        const b = camVals.cameraY + height;
        const player = camVals.player;
        const playerId = player ? player.id : -1;

        // Coarse 1024x1024 viewport query reading flat typed arrays (zero PackedEntitySet/pointer chasing)
        const cols = entities.viewGridCols;
        const rows = entities.viewGridRows;
        const leftX = entities.viewGridLeftX;
        const topY = entities.viewGridTopY;
        const gridCells = entities.viewGridCells;

        let startX = (l - leftX) >> 10;
        let endX = (r - leftX) >> 10;
        let startY = (t - topY) >> 10;
        let endY = (b - topY) >> 10;
        if (startX < 0) startX = 0; else if (startX >= cols) startX = cols - 1;
        if (endX < 0) endX = 0; else if (endX >= cols) endX = cols - 1;
        if (startY < 0) startY = 0; else if (startY >= rows) startY = rows - 1;
        if (endY < 0) endY = 0; else if (endY >= rows) endY = rows - 1;

        for (let cy = startY; cy <= endY; ++cy) {
            const rowBase = cy * cols;
            for (let cx = startX; cx <= endX; ++cx) {
                const cell = gridCells[rowBase + cx];
                if (!cell || cell.length === 0) continue;
                const cellLen = cell.length;
                for (let i = 0; i < cellLen; ++i) {
                    const id = cell[i];
                    if (inRangeStamp[id] === stamp || id === playerId) continue;

                    const hx = snapHalfX[id];
                    const px = snapX[id];
                    if (px - hx >= r || px + hx <= l) continue;
                    const hy = snapHalfY[id];
                    const py = snapY[id];
                    if (py + hy <= t || py - hy >= b) continue;

                    const vf = snapVisFlags[id];
                    if ((vf & SnapVisFlags.OpacityZero) !== 0) continue;
                    if (hideAllyShots) {
                        const entity = entitiesInner[id];
                        if (!ObjectEntity.isObject(entity) || isOthersAllyShot(vision, entity)) continue;
                    }

                    if (!viewerBlinded && !vision.light && (vf & SnapVisFlags.OpticalOrShield) === 0) {
                        inRangeStamp[id] = stamp;
                        entitiesInRangeIds[inRangeCount++] = id;
                    } else {
                        const entity = entitiesInner[id] as ObjectEntity;
                        if (entity && entity.hash !== 0 && isRootVisibleToViewer(vision, entity, viewIndex[id] !== -1)) {
                            inRangeStamp[id] = stamp;
                            entitiesInRangeIds[inRangeCount++] = id;
                        }
                    }
                }
            }
        }

        const globalIds = entities.globalEntities;
        for (let i = 0; i < globalIds.length; ++i) {
            const gid = globalIds[i];
            if (inRangeStamp[gid] === stamp) continue;
            const entity = entitiesInner[gid] as ObjectEntity;
            if (!entity || !isGlobalEntityVisibleToViewer(vision, entity, viewIndex[gid] !== -1)) continue;
            if (hideAllyShots && isOthersAllyShot(vision, entity.rootParent)) continue;
            inRangeStamp[gid] = stamp;
            entitiesInRangeIds[inRangeCount++] = gid;
        }

        if (Entity.exists(player)) {
            if (inRangeStamp[player.id] !== stamp) {
                inRangeStamp[player.id] = stamp;
                entitiesInRangeIds[inRangeCount++] = player.id;
            }
        }

        // Keep an actively tethered Leech partner, or the Snarevine that holds the player, in range for the two linked players up to 1800u (e.g. vertical > height),
        // strictly obeying both stealth/blind privacy gates so hidden enemies are never revealed.
        // PathfinderLock intentionally does NOT pull an off-screen Pathfinder into the locked victim's view.
        // The arc of two Pylons hurts along its whole length, so whoever sees one of them sees both.
        const roomTethers = this.game.activeTethers;
        if (roomTethers && roomTethers.length > 0) {
            for (let i = 0; i < roomTethers.length; ++i) {
                const t = roomTethers[i];
                if (t.kind === TetherKind.PathfinderLock || t.kind === TetherKind.Duel) continue;
                if (!Entity.exists(t.source) || !Entity.exists(t.target) || t.source.deletionAnimation || t.target.deletionAnimation) {
                    continue;
                }
                let partner: ObjectEntity | null = null;
                if (vision.viewerPlayer && t.source === vision.viewerPlayer) partner = t.target;
                else if (vision.viewerPlayer && t.target === vision.viewerPlayer) partner = t.source;
                else if (t.kind === TetherKind.PylonArc || t.kind === TetherKind.PylonWarning || t.kind === TetherKind.Wire) {
                    partner = inRangeStamp[t.source.id] === stamp ? t.target : inRangeStamp[t.target.id] === stamp ? t.source : null;
                }
                if (
                    partner &&
                    inRangeStamp[partner.id] !== stamp &&
                    (!hideAllyShots || !isOthersAllyShot(vision, partner.rootParent)) &&
                    canViewerSeeTetherEndpoint(vision, partner) &&
                    isRootVisibleToViewer(vision, partner, viewIndex[partner.id] !== -1)
                ) {
                    inRangeStamp[partner.id] = stamp;
                    entitiesInRangeIds[inRangeCount++] = partner.id;
                }
            }
        }

        // Re-arm camera wire sync when cameraData.player or cameraData.flags changed after the previous tick's
        // updateView (for instance during arena.afterCamerasTick before EntityManager.postTick wiped dirty state).
        if (viewIndex[this.id] !== -1) {
            const curLivePlayer = Entity.exists(player) ? player : null;
            const prevLivePlayer = Entity.exists(this.lastSentPlayer) ? this.lastSentPlayer : null;
            if (curLivePlayer !== prevLivePlayer || player !== this.lastSentPlayer) {
                if (curLivePlayer !== null) {
                    this.entityState |= EntityStateFlags.needsCreate | EntityStateFlags.needsDelete;
                } else {
                    this.cameraData.state[2] |= 1;
                    this.cameraData.state[12] |= 1;
                    this.cameraData.state[13] |= 1;
                    this.entityState |= EntityStateFlags.needsUpdate;
                    this.dirtyGroups |= DirtyGroupFlags.Camera;
                }
            }
            if (this.lastSentCameraFlags !== camVals.flags && (this.entityState & EntityStateFlags.needsCreate) === 0) {
                this.cameraData.state[1] |= 1;
                if ((camVals.flags & CameraFlags.usesCameraCoords) !== 0) {
                    this.cameraData.state[12] |= 1;
                    this.cameraData.state[13] |= 1;
                }
                this.entityState |= EntityStateFlags.needsUpdate;
                this.dirtyGroups |= DirtyGroupFlags.Camera;
            }
        }

        const view = this.view;
        const viewIds = this.viewIds;
        const viewHashes = this.viewHashes;
        const viewLen = view.length;
        let motion = this.motion;
        let lastSize = this.lastSize;

        // Pass 1: collect deletes in ascending slot order (emitted descending so swap-with-last never shifts earlier slots).
        for (let i = 0; i < viewLen; ++i) {
            const id = viewIds[i];
            const vHash = viewHashes[i];
            if (snapHash[id] !== vHash || (deferred && entitiesInner[id] !== view[i])) {
                deleteSlots[delCount++] = i;
                continue;
            }
            const rootId = snapRootId[id];
            if (rootId >= 0) {
                if (inRangeStamp[rootId] !== stamp) {
                    deleteSlots[delCount++] = i;
                    continue;
                }
            } else if (rootId === -2) {
                deleteSlots[delCount++] = i;
                continue;
            }

            const state = id === this.id ? this.entityState : snapState[id];
            if ((state & (EntityStateFlags.needsCreate | EntityStateFlags.needsDelete)) === (EntityStateFlags.needsCreate | EntityStateFlags.needsDelete)) {
                deleteSlots[delCount++] = i;
                creations.push(view[i]);
            }
        }

        // Compile deletes by descending dense slot gap.
        w.vu(delCount);
        let prevDelSlot = view.length;
        for (let i = delCount - 1; i >= 0; --i) {
            const delSlot = deleteSlots[i];
            const delId = viewIds[delSlot];
            w.vu(prevDelSlot - 1 - delSlot);
            prevDelSlot = delSlot;
            this.removeFromView(delId);
            this.elementSync.onRemovedFromView(delId);
            // WorldState.deleteEntity() clears client effect, crack, and pending-poison maps
            // unconditionally even on a same-tick delete + create, so always reset baselines.
            this.sentEffectMasks[delId] = 0;
            this.sentCracks.delete(delId);
            this.sentPendingPoison[delId] = 0;
            viewerOverrides[delId] = 0;
        }

        // Pass 2: collect surviving updates in strictly ascending slot order and in-place overwrite creations.
        const survivingLen = view.length;
        for (let slot = 0; slot < survivingLen; ++slot) {
            const id = viewIds[slot];
            const entity = view[slot];
            const state = id === this.id ? this.entityState : snapState[id];
            const pending = deferred?.get(entity) ?? 0;
            if (pending && pending < 8 && !viewerBlinded && !viewerOverrides[id] &&
                !(snapVisFlags[id] & SnapVisFlags.OverridePossible) &&
                !(state & EntityStateFlags.needsCreate) &&
                !(entity.dirtyGroups & ~DirtyGroupFlags.Position) && !entity.positionData!.state[3]) {
                const pos = entity.positionData!;
                const s = pos.state, v = pos.values, at = slot * 6;
                let pm = pending | s[0] | (s[1] << 1) | (s[2] << 2);
                if ((pm & 1) && Math.round(v.x) === motion[at] && motion[at + 3] === 0) pm &= ~1;
                if ((pm & 2) && Math.round(v.y) === motion[at + 1] && motion[at + 4] === 0) pm &= ~2;
                if ((pm & 4) && Math.round(v.angle * 64) === motion[at + 2] && motion[at + 5] === 0) pm &= ~4;
                if (pm !== 0) {
                    updateSlots[updCount] = slot;
                    updateOverrides[updCount] = 0;
                    updateChanged[updCount] = 0;
                    updatePosMask[updCount] = pm;
                    updateKind[updCount] = 1;
                    updCount++;
                }
            } else if ((state & EntityStateFlags.needsCreate) !== 0 || pending) {
                creations.push(entity);
            } else {
                const prevBits = viewerOverrides[id];
                let ov = 0;
                let ch = 0;
                let dirty = false;
                if (!viewerBlinded && (snapVisFlags[id] & SnapVisFlags.OverridePossible) === 0 && prevBits === 0) {
                    dirty = (state & EntityStateFlags.needsUpdate) !== 0;
                } else {
                    ov = computeViewerOverrideBits(vision, arena, entity);
                    ch = ov ^ prevBits;
                    if (ch !== 0) viewerOverrides[id] = ov;
                    dirty = (state & EntityStateFlags.needsUpdate) !== 0 || ch !== 0;
                }
                if (!dirty) continue;
                const pos = entity.positionData;
                const rawDirty = entity.dirtyGroups;
                let pm = 0;
                let hasPosFlags = false;
                if (pos && (rawDirty & DirtyGroupFlags.Position) !== 0) {
                    const s = pos.state, v = pos.values, at = slot * 6;
                    hasPosFlags = s[3] !== 0;
                    pm = s[0] | (s[1] << 1) | (s[2] << 2);
                    if ((pm & 1) && Math.round(v.x) === motion[at] && motion[at + 3] === 0) pm &= ~1;
                    if ((pm & 2) && Math.round(v.y) === motion[at + 1] && motion[at + 4] === 0) pm &= ~2;
                    if ((pm & 4) && Math.round(v.angle * 64) === motion[at + 2] && motion[at + 5] === 0) pm &= ~4;
                }
                const hasNonPos = (rawDirty & ~DirtyGroupFlags.Position) !== 0 || hasPosFlags || ch !== 0;
                if (pm === 0 && !hasNonPos) continue;
                updateSlots[updCount] = slot;
                updateOverrides[updCount] = ov;
                updateChanged[updCount] = ch;
                updatePosMask[updCount] = pm;
                updateKind[updCount] = hasNonPos ? 0 : 1;
                updCount++;
            }
        }

        // A same-tick delete + create also swaps out the old slot on the client.
        // Restore these before appending newly visible entities, in wire order.
        for (const entity of creations) if (viewIndex[entity.id] === -1) this.addToView(entity);

        // Yeah.
        if (view.length === 0) {
            creations.push(arena, this);
            this.addToView(arena);
            this.addToView(this);
        }

        const otherIds = entities.otherEntities;
        for (let i = 0; i < otherIds.length; ++i) {
            const id = otherIds[i];
            if (viewIndex[id] === -1) {
                const entity = entitiesInner[id];
                if (!entity || entity.cameraData) continue;
                creations.push(entity);
                this.addToView(entity);
            }
        }

        for (let i = 0; i < inRangeCount; ++i) {
            const id = entitiesInRangeIds[i];
            const idx = viewIndex[id];
            if (idx === -1) {
                const entity = entitiesInner[id] as ObjectEntity;
                creations.push(entity);
                this.addToView(entity);

                if ((snapVisFlags[id] & SnapVisFlags.HasChildren) !== 0) {
                    const children = entity.children;
                    for (let c = 0; c < children.length; ++c) {
                        const child = children[c];
                        if (viewIndex[child.id] === -1) {
                            creations.push(child);
                            this.addToView(child);
                        }
                    }
                }
            } else if ((snapVisFlags[id] & SnapVisFlags.HasChildren) !== 0) {
                const entity = entitiesInner[id] as ObjectEntity;
                const children = entity.children;
                for (let c = 0; c < children.length; ++c) {
                    const child = children[c];
                    if (viewIndex[child.id] === -1) {
                        this.addToView(child);
                        creations.push(child);
                    }
                }
            }
        }

        // Entities entering the view can have made addToView() replace these arrays.
        motion = this.motion;
        lastSize = this.lastSize;

        // Updates section (coretank/21): strictly ascending slots with 2nd-order motion residuals.
        const creLen = creations.length;
        const cacheTickArr = entities.updateCacheTickArr;
        const cacheOffArr = entities.updateCacheOffArr;
        const cacheLenArr = entities.updateCacheLenArr;
        w.vu(updCount);
        let prevSlot = -1;
        for (let i = 0; i < updCount; ++i) {
            const slot = updateSlots[i];
            const gap = slot - prevSlot - 1;
            prevSlot = slot;
            const id = viewIds[slot];
            const entity = view[slot];
            const ov = updateOverrides[i];
            const ch = updateChanged[i];
            const pm = updatePosMask[i];
            const at = slot * 6;
            let dx = 0, dy = 0, da = 0;
            let rx = 0, ry = 0, ra = 0;
            let nx = 0, ny = 0, na = 0;
            if (pm !== 0) {
                const v = entity.positionData!.values;
                if (pm & 1) { nx = Math.round(v.x); dx = nx - motion[at]; rx = dx - motion[at + 3]; }
                if (pm & 2) { ny = Math.round(v.y); dy = ny - motion[at + 1]; ry = dy - motion[at + 4]; }
                if (pm & 4) { na = Math.round(v.angle * 64); da = na - motion[at + 2]; ra = da - motion[at + 5]; }
            }

            if (updateKind[i] === 1) {
                const tinyXY = (pm & 3) === 3 && rx >= -1 && rx <= 1 && ry >= -1 && ry <= 1;
                if (pm === 3 && tinyXY) {
                    const code = (rx + 1) * 3 + (ry + 1);
                    if (gap <= 13) w.u8(gap * 9 + code);
                    else w.u8(0x7e).vu((gap - 14) * 9 + code);
                } else if (pm === 7 && tinyXY) {
                    const code = ((rx + 1) * 3 + (ry + 1)) * 2 + (ra !== 0 ? 1 : 0);
                    w.u8(0x7f).vu(gap * 18 + code);
                    if (ra !== 0) w.vi(ra);
                } else if (pm === 4 && ra === 0) {
                    if (gap <= 10) w.u8(0x80 | (gap << 3));
                    else w.u8(0x80 | (11 << 3)).vu(gap - 11);
                } else {
                    if (gap <= 10) w.u8(0x80 | (gap << 3) | pm);
                    else w.u8(0x80 | (11 << 3) | pm).vu(gap - 11);
                    if (pm & 1) w.vi(rx);
                    if (pm & 2) w.vi(ry);
                    if (pm & 4) w.vi(ra);
                }
            } else {
                // Bit-exact DeletionAnimation shorthand (size *= 1.1, opacity step) when float32 bits match identically.
                let usedDeath = false;
                const rawDirty = entity.dirtyGroups;
                if (
                    ov === 0 && ch === 0 &&
                    (rawDirty & ~(DirtyGroupFlags.Position | DirtyGroupFlags.Physics | DirtyGroupFlags.Style)) === 0 &&
                    (rawDirty & (DirtyGroupFlags.Physics | DirtyGroupFlags.Style)) === (DirtyGroupFlags.Physics | DirtyGroupFlags.Style) &&
                    entity.physicsData && entity.styleData &&
                    (!entity.positionData || entity.positionData.state[3] === 0)
                ) {
                    const ps = entity.physicsData.state;
                    const ss = entity.styleData.state;
                    if (
                        ps[2] !== 0 && (ps[0] | ps[1] | ps[3] | ps[4] | ps[5]) === 0 &&
                        ss[3] !== 0 && (ss[0] | ss[1] | ss[2] | ss[4]) === 0
                    ) {
                        const nextSize = Math.fround(lastSize[slot] * 1.1);
                        if (f32Bits(nextSize) === f32Bits(entity.physicsData.values.size)) {
                            const opIdx = matchDeathOpacity(entity.styleData.values.opacity);
                            if (opIdx >= 0) {
                                usedDeath = true;
                                w.u8(0xfe).vu((gap << 3) | opIdx);
                                if (pm === 3 && rx >= -1 && rx <= 1 && ry >= -1 && ry <= 1) {
                                    w.u8((rx + 1) * 3 + (ry + 1));
                                } else {
                                    w.u8(9 + pm);
                                    if (pm & 1) w.vi(rx);
                                    if (pm & 2) w.vi(ry);
                                    if (pm & 4) w.vi(ra);
                                }
                                lastSize[slot] = nextSize;
                            }
                        }
                    }
                }
                if (!usedDeath) {
                    if (pm === 0) {
                        if (gap <= 13) w.u8(0xe0 + gap);
                        else w.u8(0xee).vu(gap - 14);
                    } else {
                        if (gap <= 13) w.u8(0xef + gap);
                        else w.u8(0xfd).vu(gap - 14);
                        w.u8(pm);
                        if (pm & 1) w.vi(rx);
                        if (pm & 2) w.vi(ry);
                        if (pm & 4) w.vi(ra);
                    }
                    if (ov === 0 && ch === 0 && cacheTickArr[id] === tick && entities.updateCacheTick === tick) {
                        const off = cacheOffArr[id];
                        w.bytesRange(entities.updateCacheBuf, off, off + cacheLenArr[id]);
                    } else {
                        compileNonPosUpdate(this, w, entity, ov, ch);
                    }
                    if (entity.physicsData && entity.physicsData.state[2]) {
                        lastSize[slot] = Math.fround(entity.physicsData.values.size);
                    }
                }
            }

            if (pm & 1) { motion[at] = nx; motion[at + 3] = dx; }
            if (pm & 2) { motion[at + 1] = ny; motion[at + 4] = dy; }
            if (pm & 4) { motion[at + 2] = na; motion[at + 5] = da; }
        }

        // Creations section (coretank/21).
        w.vu(creLen);
        for (let i = 0; i < creLen; ++i) {
            const entity = creations[i];
            const bits = computeViewerOverrideBits(vision, arena, entity);
            viewerOverrides[entity.id] = bits;
            compileCreation(this, w, entity, bits);
            const slot = viewIndex[entity.id];
            const at = slot * 6;
            if (entity.positionData) {
                const v = entity.positionData.values;
                motion[at] = Math.round(v.x);
                motion[at + 1] = Math.round(v.y);
                motion[at + 2] = Math.round(v.angle * 64);
            } else {
                motion[at] = motion[at + 1] = motion[at + 2] = 0;
            }
            motion[at + 3] = motion[at + 4] = motion[at + 5] = 0;
            lastSize[slot] = entity.physicsData ? Math.fround(entity.physicsData.values.size) : 0;
        }

        this.client.cork(() => {
            if (this.client.ws && !this.client.terminated) {
                // Record before send so synchronous mock transports can ack inline.
                this.recordSentFrame(tick, performance.now());
            }
            w.send();
            this.lastSentPlayer = player;
            this.lastSentCameraFlags = camVals.flags;
            // All auxiliary syncers track their own last-sent baselines; deferring them when the socket buffer
            // nears uWS 64 KiB maxBackpressure avoids closeOnBackpressureLimit drops and catches up next tick.
            if (!this.client.ws || this.client.terminated || this.client.isBackpressured(49152)) return;
            this.syncEffects(tick, vision);
            if (!this.client.ws || this.client.terminated || this.client.isBackpressured(57344)) return;
            this.elementSync.sync(this, tick);
            this.syncAbilityState(tick);
            this.syncOwnerState(tick);
            this.syncTethers(vision);
        });
    }

    private syncOwnerState(tick: number) {
        if (!this.client.ws || this.client.terminated) return;
        const tank = this.cameraData.values.player;
        if (!TankBody.isTank(tank) || !tank.hash || tank.deletionAnimation || tank.healthData.health <= .0001 ||
            tank.cameraEntity !== this || this.client.inputs.isPossessing) {
            this.lastDashPlayerKey = 0;
            this.lastProgramPacket = null;
            return;
        }
        const key = (tank.hash << 16) | tank.id;
        if (tank.programRunners || this.lastProgramPacket) {
            if (this.lastDashPlayerKey !== key) this.lastProgramPacket = null;
            if (tick >= this.nextProgramTick) this.syncProgramHud(tank, tick);
        }
        if (this.lastDashPlayerKey === key && this.lastDashVersion === tank.dashVersion) return;
        const dash = tank.dash;
        this.client.write().u8(ClientBound.DashState).u8(dash?.charges ?? 0).u8(dash?.max ?? 0)
            .vu(Math.max(0, (dash?.next ?? 0) - tick) * 40).vu(tank.talents?.dash?.distance ?? 0)
            .u8(dash?.ticks ?? 0).u8(tank.talents?.pursuit ? 1 : 0).send();
        this.lastDashPlayerKey = key;
        this.lastDashVersion = tank.dashVersion;
    }

    private syncProgramHud(tank: TankBody, tick: number): void {
        this.nextProgramTick = tick + SERVER_TPS / 5;
        const states = tank.getProgramStates();
        if (!states.length) {
            if (this.lastProgramPacket) this.client.write().u8(ClientBound.ProgramHud).u8(0).send();
            this.lastProgramPacket = null;
            return;
        }
        const w = new Writer().u8(ClientBound.ProgramHud);
        w.u8(states.length | (states.some(s => s.usesMerit) ? 0x80 : 0)).vu(Math.round(tank.merit));
        for (const s of states) {
            const running = s.waitTotal || s.mana < s.manaMax;
            w.u8(s.weaponIndex).u8(s.quality).vi(Math.round(s.mana)).vu(Math.round(s.manaMax))
                .vu(Math.round(s.manaRegen * 100)).vu(running ? Math.round(s.framesPerSecond * 100) : 0)
                .vu(Math.ceil(s.delay)).vu(Math.ceil(s.recharge)).vu(Math.ceil(s.waitTotal)).vu(s.limited.length);
            for (const { slot, circuitIndex } of s.limited) w.vu(circuitIndex).vu(s.uses[slot]!);
        }
        // Compare the quantized bytes. Writer's backing store is shared by subsequent packets.
        const packet = w.write();
        if (this.lastProgramPacket && packet.equals(this.lastProgramPacket)) return;
        this.lastProgramPacket = Uint8Array.from(packet);
        this.client.send(packet);
    }

    /** Sends S->C TetherState (0x11) strictly when the viewer's visible tether set changes. */
    private syncTethers(vision: ViewerVisionContext): void {
        if (!this.client.ws || this.client.terminated) return;

        const active = this.game.activeTethers;
        if (!active || (active.length === 0 && this.lastSentTetherSig === "")) {
            return;
        }

        const visible: WireTetherEntry[] = [];
        let sig = "";
        let seenPheromoneTargets: Set<number> | null = null;
        for (let i = 0; i < active.length; ++i) {
            const t = active[i];
            const isPheromone = t.kind === TetherKind.Duel && Boolean(LivingEntity.anthillHooks?.isPheromoneColor(t.color));
            if (t.kind === TetherKind.Duel) {
                if (isPheromone) {
                    if (!vision.viewerPlayer || !LivingEntity.anthillHooks!.canSeeMark(vision.viewerPlayer, t.source, t.target, this.game.tick)) {
                        continue;
                    }
                } else if (t.source !== vision.viewerPlayer) {
                    continue;
                }
            }
            if (!Entity.exists(t.source) || !Entity.exists(t.target)) continue;
            if (t.source.deletionAnimation || t.target.deletionAnimation) continue;
            if (t.source.hash === 0 || t.target.hash === 0) continue;
            if (!this.isInView(t.target) || !canViewerSeeTetherEndpoint(vision, t.target)) continue;

            const sourceVisible =
                this.isInView(t.source) && canViewerSeeTetherEndpoint(vision, t.source);
            if (isPheromone) {
                if (seenPheromoneTargets?.has(t.target.id)) continue;
                (seenPheromoneTargets ??= new Set()).add(t.target.id);
                const fallback = vision.viewerPlayer!;
                const srcRef = sourceVisible
                    ? { id: t.source.id, hash: t.source.hash }
                    : { id: fallback.id, hash: fallback.hash };
                visible.push({
                    kind: t.kind,
                    source: srcRef,
                    target: { id: t.target.id, hash: t.target.hash },
                    color: t.color,
                });
                sig += `${t.kind}:${srcRef.id}#${srcRef.hash}>${t.target.id}#${t.target.hash}@${t.color};`;
            } else if (t.kind === TetherKind.PathfinderLock) {
                // PathfinderLock warning must reach the locked victim even when Pathfinder is off-screen
                // or stealthed, without leaking Pathfinder's identity/position (source = 0/0 when hidden).
                const srcRef = sourceVisible
                    ? { id: t.source.id, hash: t.source.hash }
                    : { id: 0, hash: 0 };
                visible.push({
                    kind: t.kind,
                    source: srcRef,
                    target: { id: t.target.id, hash: t.target.hash },
                    color: t.color,
                });
                sig += `${t.kind}:${srcRef.id}#${srcRef.hash}>${t.target.id}#${t.target.hash}@${t.color};`;
            } else {
                if (!sourceVisible) continue;
                const color = t.kind === TetherKind.Draw ? (t.source as unknown as { draw: number }).draw : t.color;
                visible.push({
                    kind: t.kind,
                    source: { id: t.source.id, hash: t.source.hash },
                    target: { id: t.target.id, hash: t.target.hash },
                    color,
                });
                sig += `${t.kind}:${t.source.id}#${t.source.hash}>${t.target.id}#${t.target.hash}@${color};`;
            }
        }

        if (sig !== this.lastSentTetherSig) {
            this.lastSentTetherSig = sig;
            this.client.send(encodeTetherStatePacket(visible));
        }
    }

    /** Sends S->C AbilityState (0x0C) strictly when the controlled tank's active/passive state changes. */
    private syncAbilityState(tick: number): void {
        if (!this.client.ws || this.client.terminated) return;

        const selfPlayer = this.cameraData.values.player;
        if (Entity.exists(selfPlayer) && TankBody.isTank(selfPlayer) && !selfPlayer.deletionAnimation) {
            const key = ((selfPlayer.hash & 0xffff) << 16) | (selfPlayer.id & 0xffff);
            const activeVer = selfPlayer.abilityController.stateVersion;
            const passiveVer = selfPlayer.passiveController.stateVersion;
            if (
                key !== this.lastAbilityPlayerKey ||
                activeVer !== this.lastAbilityActiveVersion ||
                passiveVer !== this.lastAbilityPassiveVersion
            ) {
                const active = selfPlayer.abilityController.getWireFields(tick);
                const passive = selfPlayer.passiveController.getWireFields(tick);
                this.client.send(encodeAbilityStatePacket({ ...active, ...passive }));
                this.lastAbilityPlayerKey = key;
                this.lastAbilityActiveVersion = activeVer;
                this.lastAbilityPassiveVersion = passiveVer;
            }
        } else if (this.lastAbilityPlayerKey !== 0) {
            this.client.send(
                encodeAbilityStatePacket({
                    coreId: null,
                    activePhase: AbilityActivePhase.Unavailable,
                    activeFlags: 0,
                    cooldownRemainingMs: 0,
                    cooldownTotalMs: 0,
                    charges: 0,
                    maxCharges: 0,
                    activeRemainingMs: 0,
                    activeTotalMs: 0,
                    holdProgressPermille: 0,
                    holdMaxMs: 1500,
                    passiveStatus: AbilityPassiveStatus.Unavailable,
                    passiveFlags: 0,
                    passiveCooldownRemainingMs: 0,
                    passiveCooldownTotalMs: 0,
                    passiveCharges: 0,
                    passiveMaxCharges: 0,
                    passiveTriggerCount: 0,
                })
            );
            this.lastAbilityPlayerKey = 0;
            this.lastAbilityActiveVersion = -1;
            this.lastAbilityPassiveVersion = -1;
        }
    }

    /** Sends S->C Effects (0x0D) strictly when visible masks, pending poisons, self timers/stacks, or immune events changed. */
    private syncEffects(tick: number, vision: ViewerVisionContext): void {
        if (!this.client.ws || this.client.terminated) return;

        const selfPlayer = this.cameraData.values.player;
        const selfTeam = this.relationsData.values.team;
        const viewerBlinded = vision.viewerBlinded;
        const entities = this.game.entities;
        const entitiesInner = entities.inner;
        const viewIndex = this.viewIndex;
        const sentMasks = this.sentEffectMasks;
        const sentPoisons = this.sentPendingPoison;
        const sentEffectIds = this.sentEffectIds;
        const inSentEffects = this.inSentEffects;

        if (this.effectStampCounter === 0xFFFFFFFF) {
            this.effectVisitStamp.fill(0);
            this.effectStampCounter = 0;
        }
        const visitStamp = ++this.effectStampCounter;
        const effectVisitStamp = this.effectVisitStamp;

        let entityMasks: EntityMaskUpdate[] | null = null;
        let cracks: CrackUpdate[] | undefined;
        let immuneEvents: WireImmuneEvent[] | null = null;
        let pendingPoisons: EntityPendingPoisonUpdate[] | null = null;

        // Pass 1: only entities in the room with active effects, pending poison, or immune events (~10-25 vs ~600 in view)
        const activeIds = entities.activeEffectEntityIds;
        const activeCount = entities.activeEffectEntityCount;
        for (let i = 0; i < activeCount; ++i) {
            const id = activeIds[i];
            if (viewIndex[id] === -1) continue;
            effectVisitStamp[id] = visitStamp;

            const live = entitiesInner[id] as LivingEntity;
            if (!live || live.hash === 0) continue;
            const eff = live._effects;
            if (eff === null) continue;
            const rawMask = eff.summary.activeMask;
            const prevMask = sentMasks[id];
            const cachedPoison = eff.pendingPoisonTenths;
            const prevPending = sentPoisons[id];
            const immunes = eff.tickImmuneEvents;
            const immuneLen = immunes.length;

            const isSelf = live === selfPlayer;
            const isAlly = isSelf || (selfTeam !== null && live.relationsData.values.team === selfTeam);
            const visibleMask = isAlly ? rawMask : (rawMask & ~EFFECT_HIDDEN_ON_ENEMIES_MASK);
            if (eff.cracks && (visibleMask & EFFECT_BIT_BY_ID.cracked)) {
                const { stacks, until } = eff.cracks, key = until * 256 + stacks;
                if (this.sentCracks.get(id) !== key) {
                    (cracks ??= []).push({ entity: { id, hash: live.hash }, stacks, remainingMs: Math.max(0, until - tick) * 1000 / SERVER_TPS });
                    this.sentCracks.set(id, key);
                }
            } else if (prevMask & EFFECT_BIT_BY_ID.cracked) this.sentCracks.delete(id);

            if (visibleMask !== prevMask) {
                if (!entityMasks) entityMasks = [];
                entityMasks.push({
                    entity: { id, hash: live.hash },
                    mask: visibleMask,
                });
                sentMasks[id] = visibleMask;
            }

            const pendingTenths =
                cachedPoison === 0
                    ? 0
                    : (isSelf || (!viewerBlinded && (live.healthData.values.flags & HealthFlags.hiddenHealthbar) === 0))
                        ? cachedPoison
                        : 0;
            if (pendingTenths !== prevPending) {
                if (!pendingPoisons) pendingPoisons = [];
                pendingPoisons.push({
                    entity: { id, hash: live.hash },
                    pendingTenths,
                });
                sentPoisons[id] = pendingTenths;
            }

            if ((visibleMask !== 0 || pendingTenths !== 0) && inSentEffects[id] === 0) {
                inSentEffects[id] = 1;
                sentEffectIds.push(id);
            }

            if (immuneLen > 0) {
                if (!immuneEvents) immuneEvents = [];
                for (let j = 0; j < immuneLen; ++j) {
                    immuneEvents.push({
                        entity: { id, hash: live.hash },
                        effectId: immunes[j].effectId,
                    });
                }
            }
        }

        // Pass 2: previously affected entities whose effects/poisons expired or left view
        for (let i = sentEffectIds.length - 1; i >= 0; --i) {
            const id = sentEffectIds[i];
            if (effectVisitStamp[id] === visitStamp) {
                if (sentMasks[id] === 0 && sentPoisons[id] === 0) {
                    inSentEffects[id] = 0;
                    const last = sentEffectIds.pop()!;
                    if (i < sentEffectIds.length) sentEffectIds[i] = last;
                }
                continue;
            }

            if (viewIndex[id] === -1) {
                // Already removed from view (sentMasks/sentPoisons zeroed in deletes loop)
                inSentEffects[id] = 0;
                const last = sentEffectIds.pop()!;
                if (i < sentEffectIds.length) sentEffectIds[i] = last;
                continue;
            }

            const live = entitiesInner[id] as LivingEntity;
            const prevMask = sentMasks[id];
            const prevPending = sentPoisons[id];
            this.sentCracks.delete(id);
            if (live && live.hash !== 0) {
                if (prevMask !== 0) {
                    if (!entityMasks) entityMasks = [];
                    entityMasks.push({
                        entity: { id, hash: live.hash },
                        mask: 0,
                    });
                    sentMasks[id] = 0;
                }
                if (prevPending !== 0) {
                    if (!pendingPoisons) pendingPoisons = [];
                    pendingPoisons.push({
                        entity: { id, hash: live.hash },
                        pendingTenths: 0,
                    });
                    sentPoisons[id] = 0;
                }
            } else {
                sentMasks[id] = 0;
                sentPoisons[id] = 0;
            }

            inSentEffects[id] = 0;
            const last = sentEffectIds.pop()!;
            if (i < sentEffectIds.length) sentEffectIds[i] = last;
        }

        let selfDetails: SelfEffectWireDetail[] | undefined;
        if (Entity.exists(selfPlayer) && LivingEntity.isLive(selfPlayer)) {
            const selfKey = ((selfPlayer.hash & 0xffff) << 16) | (selfPlayer.id & 0xffff);
            const selfEff = selfPlayer._effects;
            const ver = selfEff !== null ? selfEff.detailVersion : 0;
            if (selfKey !== this.lastSelfEffectKey || ver !== this.lastSelfEffectVersion) {
                selfDetails = selfEff !== null ? selfEff.getSelfWireDetails(tick) : [];
                this.lastSelfEffectKey = selfKey;
                this.lastSelfEffectVersion = ver;
            }
        } else if (this.lastSelfEffectKey !== 0) {
            selfDetails = [];
            this.lastSelfEffectKey = 0;
            this.lastSelfEffectVersion = -1;
        }

        const locked = Entity.exists(selfPlayer) && TankBody.isTank(selfPlayer) && !selfPlayer.deletionAnimation ? selfPlayer.lockedHealth : 0;
        const lockedHealth = locked === this.lastLockedHealth ? undefined : locked;
        this.lastLockedHealth = locked;
        if (!entityMasks && !selfDetails && !immuneEvents && !pendingPoisons && !cracks && lockedHealth === undefined) {
            return;
        }

        const packet = encodeEffectsPacket({
            cracks,
            entityMasks: entityMasks ?? [],
            selfDetails,
            immuneEvents: immuneEvents ?? [],
            pendingPoisons: pendingPoisons ?? [],
            lockedHealth,
        });
        if (packet) {
            this.client.send(packet);
        }
    }

    /** Entity creation compiler function... Run! */
    private compileCreation(w: Writer, entity: Entity, overrideBits: number = 0) {
        compileCreation(this, w, entity, overrideBits);
    }

    /** Entity non-position update compiler function. */
    private compileNonPosUpdate(w: Writer, entity: Entity, overrideBits: number = 0, changedBits: number = 0) {
        compileNonPosUpdate(this, w, entity, overrideBits, changedBits);
    }

    public tick(tick: number) {
        super.tick(tick);

        if (!Entity.exists(this.cameraData.values.player)) {
            if (Entity.exists(this.spectatee)) {
                const pos = this.spectatee.rootParent.positionData.values;
                this.cameraData.cameraX = pos.x;
                this.cameraData.cameraY = pos.y;
                this.cameraData.flags |= CameraFlags.usesCameraCoords;
            }
        }
        // always last
        this.updateView(tick);
    }
}
