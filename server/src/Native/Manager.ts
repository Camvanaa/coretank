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

import GameServer from "../Game";

import ObjectEntity, { type ContactSweep, type EntityViewBounds } from "../Entity/Object";
import LivingEntity from "../Entity/Live";
import type TankBody from "../Entity/Tank/TankBody";
import type { GravityFields } from "../coretank/program/effects/status";

import CollisionManager from "../Physics/CollisionManager";
import HashGrid from "../Physics/HashGrid";
import { canHitWalls, resolveSolidWalls } from "../Physics/SolidWalls";
import { hullMob, resolveHullContact, resolveMobContact, resolveRoundContact, resolveShieldContact, resolvePlateRebound, type HullTarget } from "../Physics/HullContact";
import type { ShieldEntity } from "../coretank/shields/ShieldBase";
import { RoundPath, type RoundRebound } from "../coretank/shields/RoundPath";
import { clearElementWorld, tickElementWorld } from "../coretank/elementCombat";
import { hasElementSyncState } from "../coretank/elementPacket";
import { flushMobCritPopups } from "../coretank/sandbox/TargetDummy";
import type { Mob } from "../expedition/Mob";

import { CameraEntity } from "./Camera";
import { Entity } from "./Entity";
import { AI } from "../Entity/AI";
import { removeFast } from "../util";
import { EntityTags, PhysicsFlags } from "../Const/Enums";

/**
 * Per-tick visibility/hierarchy snapshot flags packed in EntityManager.snapVisFlags[id]
 * so all 30 ClientCameras read flat typed arrays instead of chasing entity object graphs.
 */
export const enum SnapVisFlags {
    None = 0,
    OpacityZero = 1 << 0,
    OpticalOrShield = 1 << 1,
    OverridePossible = 1 << 2,
    HasChildren = 1 << 3,
}

const VIEW_CELL_SHIFT = 10; // 1024x1024 coarse viewport cells (~15 cells per camera instead of ~209)
const VIEW_CELL_MASK_PAD = (1 << VIEW_CELL_SHIFT) - 1;
/** Slots kept free for mobs, players, and normal barrels when programmable barrels spawn many shots. */
export const PROGRAM_ENTITY_RESERVE = 2048;

/** A cable or field crossed between two collision passes. */
interface SweptBarrier {
    touch(unit: LivingEntity, x: number, y: number, scripted: boolean): boolean | void;
}

/**
 * Manages all entities in the game.
 */
export default class EntityManager {
    /** The current game. */
    public game: GameServer;
    /** Maximum entity ID slots in this room (normalized to [256, 65536]). */
    public readonly capacity: number;

    /** Quad tree or Spatial Hashing system. Used to organize ObjectEntitys. */
    public collisionManager: CollisionManager;
    /** Whether any wall entity (MazeWall) is in this tick's grid. */
    public hasSolidWalls = false;
    /** Those of this tick, blocks of ice included. */
    public readonly solidWalls: ObjectEntity[] = [];
    private readonly contactBodies: ObjectEntity[] = [];
    /** Sample both ends of a wire and shots in tunnels before any object moves or loses penetration. */
    public readonly weaponAreas = new Set<{ beforeContacts(tick: number): void }>();
    declare public programGravity?: GravityFields;
    public readonly cables = new Map<number, SweptBarrier>();

    /** Keeps a count of how many objects existed. */
    public zIndex = 0;

    /** Array of all camera entities. */
    public cameras: number[] = [];
    /** List of all not ObjectEntitys */
    public otherEntities: number[] = [];
    /** List of all global entities ids, such as maze walls and team bases. */
    public globalEntities: number[] = [];
    /** List of all Entitys. */
    public inner: (Entity | null)[];
    /** List of all AIs. */
    public AIs: AI[] = [];

    /** The current hash for each id.  */
    public hashTable: Uint8Array;
    /** The last used ID */
    public lastId = -1;
    /** Live entities currently in `inner`. */
    public count = 0;
    /** Live entities created by programmable barrels. */
    public programShotCount = 0;
    /** Lowest potentially free entity ID hint (preserves exact lowest-free-ID allocation in O(1) amortized). */
    private firstFreeId = 0;

    public get freeSlots(): number {
        return this.capacity - this.count;
    }

    public get nonProgramCount(): number {
        return this.count - this.programShotCount;
    }

    public canSpawnProgramShot(reserve = PROGRAM_ENTITY_RESERVE): boolean {
        return this.capacity - this.count >= reserve;
    }

    public markProgramShot(entity: Entity): void {
        if (entity.hash === 0) return;
        if (!entity.isProgramShot) {
            entity.isProgramShot = true;
            this.programShotCount++;
        }
        if (ObjectEntity.isObject(entity) && entity.children.length > 0) {
            for (let i = 0; i < entity.children.length; i++) {
                this.markProgramShot(entity.children[i]);
            }
        }
    }

    /** Per-tick reusable byte arena for caching default entity updates across overlapping viewers. */
    public updateCacheBuf: Uint8Array = new Uint8Array(65536);
    public updateCacheTick = -1;
    public updateCachePos = 0;
    public updateCacheTickArr: Int32Array;
    public updateCacheOffArr: Int32Array;
    public updateCacheLenArr: Int32Array;
    /** Per-tick reusable byte arena for caching viewer-independent entity creations across overlapping viewers. */
    public createCacheBuf: Uint8Array = new Uint8Array(65536);
    public createCacheTick = -1;
    public createCachePos = 0;
    public createCacheTickArr: Int32Array;
    public createCacheHashArr: Uint8Array;
    public createCacheOffArr: Int32Array;
    public createCacheLenArr: Int32Array;

    /** Per-tick SoA camera snapshot arrays + coarse 1024x1024 viewport grid (built once per tick before cameras run). */
    public cameraFrameTick = -1;
    private lastPreTick = -1;
    private preTickInsertedStamp: Int32Array;
    public snapHash: Uint8Array;
    public snapState: Uint8Array;
    public snapX: Float32Array;
    public snapY: Float32Array;
    public snapHalfX: Float32Array;
    public snapHalfY: Float32Array;
    private readonly viewBoundsScratch: EntityViewBounds = {
        kind: 0, x0: 0, y0: 0, x1: 0, y1: 0, halfW: 0, minX: 0, maxX: 0, minY: 0, maxY: 0,
    };
    public snapVisFlags: Uint8Array;
    public snapRootId: Int32Array;
    public activeEffectEntityIds: Int32Array;
    public activeEffectEntityCount = 0;
    public activeElementEntityIds: Int32Array;
    public activeElementEntityCount = 0;
    public viewGridCols = 1;
    public viewGridRows = 1;
    public viewGridLeftX = 0;
    public viewGridTopY = 0;
    public viewGridCells: (number[] | undefined)[] = [];
    private viewGridActiveCells: number[] = [];
    private viewGridActiveCount = 0;

    public constructor(game: GameServer, capacity?: number) {
        this.game = game;
        const defaultCap = game.gamemode?.startsWith("expedition/") ? 65536 : 16384;
        const raw = capacity ?? defaultCap;
        const cap = Number.isFinite(raw) ? Math.max(256, Math.min(65536, Math.floor(raw))) : defaultCap;
        this.capacity = cap;

        // Allocate capacity-sized tables explicitly after `this.capacity` is assigned
        // so initialization order is identical under both legacy TS and ES2022 class fields.
        this.inner = Array(cap);
        this.hashTable = new Uint8Array(cap);
        this.updateCacheTickArr = new Int32Array(cap).fill(-1);
        this.updateCacheOffArr = new Int32Array(cap);
        this.updateCacheLenArr = new Int32Array(cap);
        this.createCacheTickArr = new Int32Array(cap).fill(-1);
        this.createCacheHashArr = new Uint8Array(cap);
        this.createCacheOffArr = new Int32Array(cap);
        this.createCacheLenArr = new Int32Array(cap);
        this.preTickInsertedStamp = new Int32Array(cap).fill(-1);
        this.snapHash = new Uint8Array(cap);
        this.snapState = new Uint8Array(cap);
        this.snapX = new Float32Array(cap);
        this.snapY = new Float32Array(cap);
        this.snapHalfX = new Float32Array(cap);
        this.snapHalfY = new Float32Array(cap);
        this.snapVisFlags = new Uint8Array(cap);
        this.snapRootId = new Int32Array(cap);
        this.activeEffectEntityIds = new Int32Array(cap);
        this.activeElementEntityIds = new Int32Array(cap);
        this.collisionManager = new HashGrid(game, cap);
    }

    /** Adds an entity to the system. */
    public add(entity: Entity) {
        const lastId = this.lastId + 1;
        // Until it can find a free id, it goes up from firstFreeId.
        for (let id = this.firstFreeId; id <= lastId && id < this.capacity; ++id) {
            if (this.inner[id]) continue;

            // We found a free id
            entity.id = id;
            // From 1 to 255 and round again: 0 stands for no entity on the wire, and all tables of versions hold bytes
            const h = this.hashTable[id] = this.hashTable[id] % 255 + 1;
            entity.hash = entity.preservedHash = h;
            this.snapHash[id] = h;
            this.inner[id] = entity;
            this.count++;
            this.firstFreeId = id + 1;

            // Classify entity so that we know what to send to client
            if (this.collisionManager && entity instanceof ObjectEntity) {
                // ObjectEntitys need no special handling here
                // they added to collisionManager in preTick
            } else if (entity instanceof CameraEntity) {
                // CameraEntitys entities go into the camera list
                this.cameras.push(id);
            } else {
                // Anything else is stored in otherEntities
                // (this will be removed soon as it is practically unused)
                this.otherEntities.push(id);
            }

            if (this.lastId < id) this.lastId = entity.id;

            return entity;
        }

        throw new Error("OOEI: Out Of Entity IDs"); // joy
    }

    /** Removes an entity from the system. */
    public delete(id: number) {
        if (id < 0 || id >= this.capacity) throw new RangeError("Deleting entity with out-of-range id");
        const entity = this.inner[id];

        if (!entity) throw new RangeError("Deleting entity that isn't in the game?");
        entity.hash = 0;
        this.count--;
        if (entity.isProgramShot) {
            entity.isProgramShot = false;
            this.programShotCount--;
        }

        if (this.collisionManager && ObjectEntity.isObject(entity)) {
            // Nothing I guess
        } else if (entity.cameraData) removeFast(this.cameras, this.cameras.indexOf(id));
        else removeFast(this.otherEntities, this.otherEntities.indexOf(id));

        // TODO(speed)[not super important]:
        // possibly use removeFast instead of leaving these wholes in the entity array
        this.inner[id] = null;
        this.snapHash[id] = 0;
        this.updateCacheTickArr[id] = -1;
        this.createCacheTickArr[id] = -1;
        this.preTickInsertedStamp[id] = -1;
        if (id < this.firstFreeId) this.firstFreeId = id;
    }

    /** Wipes all entities from the game. */
    public clear() {
        this.programGravity?.clear();
        this.weaponAreas.clear();
        this.cables.clear();
        this.lastId = -1;
        this.count = 0;
        this.programShotCount = 0;
        this.firstFreeId = 0;
        this.cameraFrameTick = -1;
        this.lastPreTick = -1;
        this.preTickInsertedStamp.fill(-1);
        this.clearViewGrid();
        this.activeEffectEntityCount = 0;
        this.activeElementEntityCount = 0;
        this.collisionManager.postTick(this.game.tick);
        this.hashTable.fill(0);
        this.snapHash.fill(0);
        this.updateCacheTickArr.fill(-1);
        this.createCacheTickArr.fill(-1);
        this.AIs.length = 0;
        this.otherEntities.length = 0;
        this.cameras.length = 0;

        for (let i = 0; i < this.inner.length; ++i) {
            const entity = this.inner[i];
            if (entity) {
                entity.hash = 0
                this.inner[i] = null;
            }
        }
        clearElementWorld(this.game);
    }

    private clearViewGrid(): void {
        const count = this.viewGridActiveCount;
        if (count === 0) return;
        const cells = this.viewGridCells;
        const active = this.viewGridActiveCells;
        for (let i = 0; i < count; ++i) {
            cells[active[i]]!.length = 0;
        }
        this.viewGridActiveCount = 0;
    }

    /**
     * Build flat SoA visibility snapshots, coarse 1024x1024 viewport grid, and sparse active-effect list
     * ONCE per tick before any ClientCamera renders, eliminating repeated pointer-chasing across viewers.
     */
    public prepareCameraFrame(tick: number): void {
        if (this.cameraFrameTick === tick) return;
        this.cameraFrameTick = tick;

        this.clearViewGrid();

        const arena = this.game.arena;
        const arenaVals = arena?.arenaData?.values;
        const leftX = arenaVals ? arenaVals.leftX : -5000;
        const topY = arenaVals ? arenaVals.topY : -5000;
        const arenaW = arena ? arena.width : 10000;
        const arenaH = arena ? arena.height : 10000;
        const cols = Math.max(1, (arenaW + VIEW_CELL_MASK_PAD) >> VIEW_CELL_SHIFT);
        const rows = Math.max(1, (arenaH + VIEW_CELL_MASK_PAD) >> VIEW_CELL_SHIFT);
        this.viewGridCols = cols;
        this.viewGridRows = rows;
        this.viewGridLeftX = leftX;
        this.viewGridTopY = topY;

        const inner = this.inner;
        const lastId = this.lastId;
        const snapX = this.snapX;
        const snapY = this.snapY;
        const snapHalfX = this.snapHalfX;
        const snapHalfY = this.snapHalfY;
        const viewBoundsScratch = this.viewBoundsScratch;
        const viewCellSize = 1 << VIEW_CELL_SHIFT;
        const snapVisFlags = this.snapVisFlags;
        const snapRootId = this.snapRootId;
        const snapState = this.snapState;
        const activeEffectIds = this.activeEffectEntityIds;
        const activeElementIds = this.activeElementEntityIds;
        const viewGridCells = this.viewGridCells;
        const viewGridActive = this.viewGridActiveCells;
        const hasPreTick = this.lastPreTick === tick;
        const preTickStamp = this.preTickInsertedStamp;
        let activeEffectCount = 0;
        let activeElementCount = 0;
        let activeCellCount = 0;

        for (let id = 0; id <= lastId; ++id) {
            const entity = inner[id];
            if (!entity || entity.hash === 0) continue;

            snapState[id] = entity.entityState;

            if (!entity.physicsData) {
                snapRootId[id] = -1;
                snapVisFlags[id] = (entity === arena || entity.teamData) ? SnapVisFlags.OverridePossible : 0;
                continue;
            }

            const obj = entity as ObjectEntity;
            const root = obj.rootParent;
            if (root.hash === 0) {
                snapRootId[id] = -2;
                snapVisFlags[id] = 0;
                continue;
            }
            snapRootId[id] = root.id;

            let vFlags = 0;
            const isRootShield = root.hasCustomNarrowPhase && root.isShield() && !root.isCover();
            const stealthSubject = isRootShield ? root.relationsData.values.owner : root;
            const stealthEff = stealthSubject && stealthSubject.healthData ? (stealthSubject as LivingEntity)._effects : null;
            if (isRootShield) {
                vFlags |= SnapVisFlags.OpticalOrShield | SnapVisFlags.OverridePossible;
            } else if (stealthEff !== null) {
                const sum = stealthEff.summary;
                if (sum.isOpticallyInvisible) {
                    vFlags |= SnapVisFlags.OpticalOrShield | SnapVisFlags.OverridePossible;
                } else if (sum.isStealthed) {
                    vFlags |= SnapVisFlags.OverridePossible;
                }
            }

            if (!obj.isChild) {
                if (obj.children.length > 0) vFlags |= SnapVisFlags.HasChildren;
                if (obj.styleData.values.opacity === 0 && !obj.deletionAnimation) {
                    vFlags |= SnapVisFlags.OpacityZero;
                }
                if (obj.healthData) {
                    const eff = (obj as LivingEntity)._effects;
                    if (eff !== null && (eff.summary.activeMask !== 0 || eff.pendingPoisonTenths !== 0 || eff.tickImmuneEvents.length > 0)) {
                        activeEffectIds[activeEffectCount++] = id;
                    }
                    const elem = (obj as LivingEntity)._elem;
                    if (elem !== null && (hasElementSyncState(elem, tick) || elem.tickReactions.length > 0)) {
                        activeElementIds[activeElementCount++] = id;
                    }
                }
                if (obj.isPhysical && (!hasPreTick || preTickStamp[id] === tick)) {
                    if (!obj.hasCustomViewBounds) {
                        const pos = obj.positionData.values;
                        const phys = obj.physicsData.values;
                        const halfExt = phys.sides === 2
                            ? (phys.size > phys.width ? phys.size : phys.width) * 0.5
                            : phys.size;
                        const px = pos.x;
                        const py = pos.y;
                        snapX[id] = px;
                        snapY[id] = py;
                        snapHalfX[id] = halfExt;
                        snapHalfY[id] = halfExt;

                        let cx0 = (px - halfExt - leftX) >> VIEW_CELL_SHIFT;
                        let cx1 = (px + halfExt - leftX) >> VIEW_CELL_SHIFT;
                        let cy0 = (py - halfExt - topY) >> VIEW_CELL_SHIFT;
                        let cy1 = (py + halfExt - topY) >> VIEW_CELL_SHIFT;
                        if (cx0 < 0) cx0 = 0; else if (cx0 >= cols) cx0 = cols - 1;
                        if (cx1 < 0) cx1 = 0; else if (cx1 >= cols) cx1 = cols - 1;
                        if (cy0 < 0) cy0 = 0; else if (cy0 >= rows) cy0 = rows - 1;
                        if (cy1 < 0) cy1 = 0; else if (cy1 >= rows) cy1 = rows - 1;

                        for (let cy = cy0; cy <= cy1; ++cy) {
                            const rowBase = cy * cols;
                            for (let cx = cx0; cx <= cx1; ++cx) {
                                const key = rowBase + cx;
                                let cell = viewGridCells[key];
                                if (cell === undefined) {
                                    cell = [id];
                                    viewGridCells[key] = cell;
                                    viewGridActive[activeCellCount++] = key;
                                } else {
                                    if (cell.length === 0) {
                                        viewGridActive[activeCellCount++] = key;
                                    }
                                    cell.push(id);
                                }
                            }
                        }
                    } else {
                        obj.writeViewBounds(viewBoundsScratch);
                        const minX = viewBoundsScratch.minX;
                        const maxX = viewBoundsScratch.maxX;
                        const minY = viewBoundsScratch.minY;
                        const maxY = viewBoundsScratch.maxY;
                        snapX[id] = (minX + maxX) * 0.5;
                        snapY[id] = (minY + maxY) * 0.5;
                        snapHalfX[id] = (maxX - minX) * 0.5;
                        snapHalfY[id] = (maxY - minY) * 0.5;

                        let cy0 = (minY - topY) >> VIEW_CELL_SHIFT;
                        let cy1 = (maxY - topY) >> VIEW_CELL_SHIFT;
                        if (cy0 < 0) cy0 = 0; else if (cy0 >= rows) cy0 = rows - 1;
                        if (cy1 < 0) cy1 = 0; else if (cy1 >= rows) cy1 = rows - 1;

                        if (viewBoundsScratch.kind === 1) {
                            const sx0 = viewBoundsScratch.x0;
                            const sy0 = viewBoundsScratch.y0;
                            const sdx = viewBoundsScratch.x1 - sx0;
                            const sdy = viewBoundsScratch.y1 - sy0;
                            const shw = viewBoundsScratch.halfW;
                            for (let cy = cy0; cy <= cy1; ++cy) {
                                let rowMinX: number;
                                let rowMaxX: number;
                                if (sdy === 0 || cy0 === cy1) {
                                    rowMinX = minX;
                                    rowMaxX = maxX;
                                } else {
                                    const bandTop = cy === 0 ? -Infinity : topY + cy * viewCellSize - shw;
                                    const bandBot = cy === rows - 1 ? Infinity : topY + (cy + 1) * viewCellSize + shw;
                                    let t0 = (bandTop - sy0) / sdy;
                                    let t1 = (bandBot - sy0) / sdy;
                                    if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
                                    if (t0 < 0) t0 = 0; else if (t0 > 1) t0 = 1;
                                    if (t1 < 0) t1 = 0; else if (t1 > 1) t1 = 1;
                                    const xa = sx0 + sdx * t0;
                                    const xb = sx0 + sdx * t1;
                                    rowMinX = (xa < xb ? xa : xb) - shw;
                                    rowMaxX = (xa > xb ? xa : xb) + shw;
                                }
                                let cx0 = (rowMinX - leftX) >> VIEW_CELL_SHIFT;
                                let cx1 = (rowMaxX - leftX) >> VIEW_CELL_SHIFT;
                                if (cx0 < 0) cx0 = 0; else if (cx0 >= cols) cx0 = cols - 1;
                                if (cx1 < 0) cx1 = 0; else if (cx1 >= cols) cx1 = cols - 1;
                                const rowBase = cy * cols;
                                for (let cx = cx0; cx <= cx1; ++cx) {
                                    const key = rowBase + cx;
                                    let cell = viewGridCells[key];
                                    if (cell === undefined) {
                                        cell = [id];
                                        viewGridCells[key] = cell;
                                        viewGridActive[activeCellCount++] = key;
                                    } else {
                                        if (cell.length === 0) {
                                            viewGridActive[activeCellCount++] = key;
                                        }
                                        cell.push(id);
                                    }
                                }
                            }
                        } else {
                            let cx0 = (minX - leftX) >> VIEW_CELL_SHIFT;
                            let cx1 = (maxX - leftX) >> VIEW_CELL_SHIFT;
                            if (cx0 < 0) cx0 = 0; else if (cx0 >= cols) cx0 = cols - 1;
                            if (cx1 < 0) cx1 = 0; else if (cx1 >= cols) cx1 = cols - 1;
                            for (let cy = cy0; cy <= cy1; ++cy) {
                                const rowBase = cy * cols;
                                for (let cx = cx0; cx <= cx1; ++cx) {
                                    const key = rowBase + cx;
                                    let cell = viewGridCells[key];
                                    if (cell === undefined) {
                                        cell = [id];
                                        viewGridCells[key] = cell;
                                        viewGridActive[activeCellCount++] = key;
                                    } else {
                                        if (cell.length === 0) {
                                            viewGridActive[activeCellCount++] = key;
                                        }
                                        cell.push(id);
                                    }
                                }
                            }
                        }
                    }
                }
            }

            snapVisFlags[id] = vFlags;
        }

        this.activeEffectEntityCount = activeEffectCount;
        this.activeElementEntityCount = activeElementCount;
        this.viewGridActiveCount = activeCellCount;
    }

    private readonly hullContacts: { tank: LivingEntity; mob: HullTarget }[] = [];
    private readonly shieldContacts: { shield: ShieldEntity; body: LivingEntity }[] = [];
    /** A hull and its plates are one body: together they settle with a mob once a tick. */
    private readonly settledHulls = new Set<number>();
    /** HashGrid already deduplicates pairs. Keep the two references inline, without a pair object. */
    private readonly mobContacts: Mob[] = [];
    private readonly roundContacts: (TankBody | Mob)[] = [];
    private readonly paths = new Map<Mob, RoundPath>();
    private readonly rebounds: RoundRebound[] = [];
    private readonly contactSweep: ContactSweep = { hit: false, start: { x: 0, y: 0 }, closest: { x: 0, y: 0 } };

    private roundPath(round: Mob) {
        let path = this.paths.get(round);
        if (!path) this.paths.set(round, path = new RoundPath(round));
        return path;
    }

    private hitHull = (tank: LivingEntity, round: Mob, swept: boolean) => {
        LivingEntity.handleCollision(tank, round);
        // A single-hit payload is consumed only when the path to the hull is clear.
        if (!swept && !round.diveTarget && (!round.isSingleHit || !round.hash)) this.roundContacts.push(tank as TankBody, round);
    };

    private settleHull(tank: LivingEntity, mob: HullTarget, cover?: ShieldEntity) {
        const pair = tank.id * 0x10000 + mob.id;
        if (this.settledHulls.has(pair)) return;
        this.settledHulls.add(pair);
        LivingEntity.handleCollision(tank, mob, true, cover);
    }

    public handleCollision = (entityA: ObjectEntity, entityB: ObjectEntity) => {
        const mob = hullMob(entityA, entityB);
        const sweep = this.contactSweep;
        if (!ObjectEntity.isColliding(entityA, entityB, 0, sweep)) return;
        // A hull or plate can protrude through a dome even when neither centre crosses it.
        const grid = this.game.arena.domeGrid;
        if (grid) {
            const a = entityA.rootParent.positionData.values;
            if (grid.near(a.x,a.y) && grid.between(a, entityB.rootParent.positionData.values)) return;
        }
        if (mob) {
            const tank = (mob === entityA ? entityB : entityA) as TankBody;
            if (tank.isPhased()) return;
            // isColliding includes tangency. A hull hit needs overlap, including on a swept pass.
            const p = tank.positionData.values, q = sweep.hit ? sweep.closest : mob.positionData.values;
            if ((p.x - q.x) ** 2 + (p.y - q.y) ** 2 >= (tank.physicsData.values.size + mob.physicsData.values.size) ** 2) return;
            if (!sweep.hit && !tank.dash?.running && !tank.isKitDashing()) this.hullContacts.push({ tank, mob });
            if (!mob.isPhased()) {
                // Preserve a plate contact at the end too, regardless of grid pair order.
                const cover = (sweep.hit ? tank.solidAgainst(mob, sweep.closest) : undefined) ?? tank.solidAgainst(mob);
                if (!cover && "onTankContact" in mob) mob.onTankContact(tank);
                this.settleHull(tank, mob, cover);
            }
            return;
        }
        // A steel shield keeps bodies out as the hull does, and stands in for it
        if (entityA.hasCustomNarrowPhase || entityB.hasCustomNarrowPhase) {
            const shield = (entityA.hasCustomNarrowPhase ? entityA : entityB) as ShieldEntity, body = (entityA.hasCustomNarrowPhase ? entityB : entityA) as LivingEntity;
            if (sweep.shieldHit) {
                this.roundPath(body as Mob).addShield(shield, sweep.shieldHit);
                return;
            }
            if (shield.isShield() && !body.isProjectile()) {
                const { ownerTank } = shield, target = hullMob(ownerTank, body);
                this.shieldContacts.push({ shield, body });
                if (target) this.settleHull(ownerTank, target, shield);
                else LivingEntity.handleCollision(ownerTank, body, false, shield);
                return;
            }
        }
        if (entityA.entityTags & EntityTags.isMob && entityB.entityTags & EntityTags.isMob &&
            !entityA.isProjectile() && !entityB.isProjectile()) {
            const a = entityA as Mob, b = entityB as Mob;
            if ((a.allegiance || b.allegiance) && a.relationsData.values.team !== b.relationsData.values.team && !a.sharesBody(b)) {
                LivingEntity.handleCollision(a, b, true);
            }
            if (a.physicsData.values.pushFactor && b.physicsData.values.pushFactor && !a.isPhased() && !b.isPhased() && !a.sharesBody(b)) {
                a.onMobContact(b);
                b.onMobContact(a);
                this.mobContacts.push(a, b);
            }
            return;
        }

        // The grid reports each plate exactly once. Defer mob rounds until all contacts are known;
        // only player shots need the older pre-hull absorption pass.
        if (LivingEntity.isLive(entityA) && LivingEntity.isLive(entityB)) {
            const start = sweep.hit ? sweep.start : undefined;
            const tank = entityA.entityTags & EntityTags.isTank ? entityA : entityB.entityTags & EntityTags.isTank ? entityB : undefined;
            const other = tank === entityA ? entityB : entityA;
            const round = tank && (other.entityTags & EntityTags.isMob) && other.isProjectile() ? other as Mob : undefined;
            if (tank && round) {
                if (!tank.isPhased()) this.roundPath(round).addHull(tank, sweep.hit);
                return;
            }
            if ((entityB.isProjectileFlag || start && entityB.isProjectile()) &&
                (entityA.plates?.tryInterceptBeforeHull(entityB, entityA.game.tick, start) || entityA.shieldProvider?.tryInterceptBeforeHull(entityB, entityA.game.tick, start))) {
                return;
            }
            if ((entityA.isProjectileFlag || start && entityA.isProjectile()) &&
                (entityB.plates?.tryInterceptBeforeHull(entityA, entityB.game.tick, start) || entityB.shieldProvider?.tryInterceptBeforeHull(entityA, entityB.game.tick, start))) {
                return;
            }
        }

        // A grazing shot has no contact normal at its final position.
        if (!sweep.hit) ObjectEntity.handleCollision(entityA, entityB);

        if (
            LivingEntity.isLive(entityA) &&
            LivingEntity.isLive(entityB)
        ) {
            LivingEntity.handleCollision(entityA, entityB);
        }
    };
    
    /** Copy a compiled entity update slice into the per-tick arena and return its start offset. */
    public allocUpdateCacheSlice(tick: number, src: Uint8Array, start: number, end: number): number {
        if (this.updateCacheTick !== tick) {
            this.updateCacheTick = tick;
            this.updateCachePos = 0;
        }
        const len = end - start;
        const pos = this.updateCachePos;
        const needed = pos + len;
        if (needed > this.updateCacheBuf.length) {
            let newLen = this.updateCacheBuf.length;
            while (newLen < needed) newLen *= 2;
            const grown = new Uint8Array(newLen);
            grown.set(this.updateCacheBuf.subarray(0, pos), 0);
            this.updateCacheBuf = grown;
        }
        const dst = this.updateCacheBuf;
        if (len <= 32) {
            for (let i = 0; i < len; ++i) {
                dst[pos + i] = src[start + i];
            }
        } else {
            dst.set(src.subarray(start, end), pos);
        }
        this.updateCachePos = needed;
        return pos;
    }

    /** Copy a compiled entity creation slice into the per-tick arena and return its start offset. */
    public allocCreateCacheSlice(tick: number, src: Uint8Array, start: number, end: number): number {
        if (this.createCacheTick !== tick) {
            this.createCacheTick = tick;
            this.createCachePos = 0;
        }
        const len = end - start;
        const pos = this.createCachePos;
        const needed = pos + len;
        if (needed > this.createCacheBuf.length) {
            let newLen = this.createCacheBuf.length;
            while (newLen < needed) newLen *= 2;
            const grown = new Uint8Array(newLen);
            grown.set(this.createCacheBuf.subarray(0, pos), 0);
            this.createCacheBuf = grown;
        }
        const dst = this.createCacheBuf;
        if (len <= 32) {
            for (let i = 0; i < len; ++i) {
                dst[pos + i] = src[start + i];
            }
        } else {
            dst.set(src.subarray(start, end), pos);
        }
        this.createCachePos = needed;
        return pos;
    }

    public preTick(tick: number) {
        this.collisionManager.preTick(tick);
        this.hasSolidWalls = false;
        this.solidWalls.length = 0;
        this.contactBodies.length = 0;
        this.lastPreTick = tick;

        while (!this.inner[this.lastId] && this.lastId >= 0) {
            this.lastId -= 1;
        }

        const inner = this.inner;
        const lastId = this.lastId;
        const preTickStamp = this.preTickInsertedStamp;
        for (let id = 0; id <= lastId; ++id) {
            const entity = inner[id];

            if (!entity || entity.hash === 0) continue;

            if (entity.physicsData && (entity as ObjectEntity).isPhysical) {
                preTickStamp[id] = tick;
                if (entity.physicsData.values.flags & PhysicsFlags.isSolidWall) {
                    this.hasSolidWalls = true;
                    this.solidWalls.push(entity as ObjectEntity);
                }
                const body = entity as ObjectEntity;
                if (body.entityTags & (EntityTags.isTank | EntityTags.isMob)) this.contactBodies.push(body);
                if (body.inCollisionGrid) this.collisionManager.insert(body);
            }
        }
    }

    public postTick(tick: number) {
        this.collisionManager.postTick(tick);

        const hadCameraFrame = this.cameraFrameTick === tick;
        this.cameraFrameTick = -1;
        this.clearViewGrid();

        const inner = this.inner;
        const lastId = this.lastId;

        if (hadCameraFrame) {
            const activeIds = this.activeEffectEntityIds;
            const activeCount = this.activeEffectEntityCount;
            for (let i = 0; i < activeCount; ++i) {
                const entity = inner[activeIds[i]];
                if (entity && entity.healthData) {
                    const eff = (entity as LivingEntity)._effects;
                    if (eff !== null && eff.tickImmuneEvents.length > 0) {
                        eff.clearTickImmuneEvents();
                    }
                }
            }
            const activeElemIds = this.activeElementEntityIds;
            const activeElemCount = this.activeElementEntityCount;
            for (let i = 0; i < activeElemCount; ++i) {
                const entity = inner[activeElemIds[i]];
                if (entity && entity.healthData) {
                    const elem = (entity as LivingEntity)._elem;
                    if (elem !== null && elem.tickReactions.length > 0) {
                        elem.clearTickReactions();
                    }
                }
            }
            for (let id = 0; id <= lastId; ++id) {
                const entity = inner[id];
                if (entity && (entity.entityState !== 0 || entity.dirtyGroups !== 0)) {
                    entity.wipeState();
                }
            }
        } else {
            for (let id = 0; id <= lastId; ++id) {
                const entity = inner[id];
                if (!entity) continue;

                if (entity.healthData) {
                    const eff = (entity as LivingEntity)._effects;
                    if (eff !== null && eff.tickImmuneEvents.length > 0) {
                        eff.clearTickImmuneEvents();
                    }
                    const elem = (entity as LivingEntity)._elem;
                    if (elem !== null && elem.tickReactions.length > 0) {
                        elem.clearTickReactions();
                    }
                }
                if (entity.entityState !== 0 || entity.dirtyGroups !== 0) {
                    entity.wipeState();
                }
            }
        }
    }

    /** Zero-sided cables are already indexed in the terrain cells. Collect before separation reuses the grid scratch space. */
    public sweepCables(entity: ObjectEntity, ax: number, ay: number, scripted = false) {
        if (!LivingEntity.isLive(entity) || entity.deletionAnimation || entity.isPhased() || entity.isCover() || !entity.isProjectile() && !entity.isTankLikeTarget()) return;
        const { x, y } = entity.positionData.values, radius = entity.physicsData.size;
        if (!this.collisionManager.mayHitWall(ax, ay, x, y, radius)) return;
        const nearby = this.collisionManager.retrieve((ax + x) / 2, (ay + y) / 2, Math.abs(ax - x) / 2 + radius, Math.abs(ay - y) / 2 + radius);
        let found: SweptBarrier[] | undefined;
        for (let i = 0; i < nearby.touchedCount; i++) {
            const word = nearby.touchedWords[i];
            for (let bits = nearby.data[word]; bits; bits &= bits - 1) {
                const cable = this.cables.get((word << 5) + 31 - Math.clz32(bits & -bits));
                if (cable) (found ??= []).push(cable);
            }
        }
        let stopped = false;
        if (found) for (const cable of found) {
            if (!entity.hash || entity.deletionAnimation) break;
            if (cable.touch(entity, ax, ay, scripted)) stopped = true;
        }
        return stopped;
    }

    public tickObject(entity: ObjectEntity, tick: number): void {
        if (!this.cables.size && !this.hasSolidWalls && !this.game.arena.walls && !this.game.arena.domeGrid || entity.isChild || !canHitWalls(entity)) {
            if (entity.isPhysical) entity.applyPhysics();
            if (!entity.isChild) entity.tick(tick);
            return;
        }

        // Resolve movement before barrels, skills and shields use the hull position.
        const pos = entity.positionData.values;
        const { x, y } = pos;
        entity.applyPhysics();
        const touched = resolveSolidWalls(entity, x, y, true);
        if (this.cables.size && entity.hash) this.sweepCables(entity, x, y);
        if (!entity.hash) return;
        const { x: movedX, y: movedY } = pos;
        const sizeBeforeTick = entity.physicsData.values.size;
        entity.tick(tick);
        // Input can accelerate into a resting contact. Teleports only collide at their destination.
        if (touched || pos.x !== movedX || pos.y !== movedY || entity.physicsData.values.size !== sizeBeforeTick) {
            if (resolveSolidWalls(entity, movedX, movedY, false) && LivingEntity.isLive(entity)) {
                entity.plates?.syncPositions();
                entity.shieldProvider?.syncPositions();
            }
        }
    }

    /** Ticks all entities in the game. */
    public tick(tick: number) {
        // Whoever leaves the game within this tick still gets what was queued.
        const clients = [...this.game.clients];
        for (const client of clients) client.beginBatch();
        try {
            this.tickWorld(tick);
        } finally {
            for (const client of clients) client.endBatch();
        }
    }

    private tickWorld(tick: number) {
        for (const id of this.cameras) (this.inner[id] as CameraEntity).prepareDash(tick);
        for (const area of this.weaponAreas) area.beforeContacts(tick);
        this.collisionManager.forEachCollisionPair(this.handleCollision, true);
        for (const path of this.paths.values()) {
            const rebound = path.settle(this.hitHull);
            if (rebound) this.rebounds.push(rebound);
        }
        this.paths.clear();
        // Finish testing every pair at its original position before separating any hulls.
        // A hull can displace one attacker into another; settle the mob pairs last.
        for (const { tank, mob } of this.hullContacts) resolveHullContact(tank, mob);
        this.hullContacts.length = 0;
        this.settledHulls.clear();
        for (const hit of this.rebounds) resolvePlateRebound(hit);
        this.rebounds.length = 0;
        const rounds = this.roundContacts;
        for (let i = 0; i < rounds.length; i += 2) resolveRoundContact(rounds[i] as TankBody, rounds[i + 1] as Mob);
        rounds.length = 0;
        for (const { shield, body } of this.shieldContacts) resolveShieldContact(shield, body);
        this.shieldContacts.length = 0;
        const pairs = this.mobContacts;
        for (let i = 0; i < pairs.length; i += 2) resolveMobContact(pairs[i], pairs[i + 1]);
        pairs.length = 0;

        // Separation isn't travel. Snapshot everyone before any tick can move another body.
        for (const body of this.contactBodies) body.resetContactStart();

        for (let id = 0; id <= this.lastId; ++id) {
            const entity = this.inner[id];

            // Alternatively, Entity.exists(entity), though this is probably faster.
            if (!entity || entity.hash === 0) continue;
            
            if (entity.cameraData) { // Cameras are ticked later
                continue;
            } else if (ObjectEntity.isObject(entity)) {
                this.tickObject(entity, tick);
            } else {
                // Not an object entity (arena)
                entity.tick(tick);
            }
        }

        for (let i = this.AIs.length; --i >= 0;) {
            if (!Entity.exists(this.AIs[i].owner)) {
                removeFast(this.game.entities.AIs, i);
                continue;
            }
            this.AIs[i].tick(tick);
        }

        tickElementWorld(this.game, tick);

        for (let i = 0; i < this.cameras.length; ++i) {
            (this.inner[this.cameras[i]] as CameraEntity).tick(tick);
        }

        this.game.arena?.afterCamerasTick?.(tick);
        flushMobCritPopups(this.game);
    }
}
