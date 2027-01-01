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

import ObjectEntity from "../Entity/Object";
import GameServer from "../Game";
import CollisionManager from "./CollisionManager";
import PackedEntitySet from "./PackedEntitySet";
import { PhysicsFlags } from "../Const/Enums";

const CELL_SHIFT = 8;
const CELL_SIZE = 1 << CELL_SHIFT;
// Keep the dense triangular pair bitmap compact (~1.0 MiB per room instead of 16-64 MiB);
// 4096 covers full Expedition static entities + thousands of projectiles without falling back to `overflowPairs`.
const MAX_ENTITY_COUNT = 4096;
const SLOT_NO_OWN_TEAM = 1;
const SLOT_ZERO_SIDES = 2;
const HOT_CELL_THRESHOLD = 48;
// Scripted landings and recalls write body positions directly. A rebounding round can travel farther.
const MAX_CONTACT_STEP = 160;


export default class HashGrid implements CollisionManager {
    private game: GameServer;

    // Used to localize result value of HashGrid methods
    private resultSet: PackedEntitySet = new PackedEntitySet();
    // TODO: Might not need this alongside resultSet
    private lastQueryId = 0;
    private readonly queryIdMap: Uint16Array;
    private readonly pairMatrixCap: number;
    private overflowPairs = new Set<number>();

    // The following gets initialized by first .preTick() call
    private isLocked = true;
    private hashMul: number = 1;
    private hashRows: number = 1;
    // One chain per cell. Zero ends a chain; resetting the heads releases the entire frame.
    // Preserve both first-touch order of cells and insertion order within a cell.
    private heads = new Uint32Array(0);
    private tails = new Uint32Array(0);
    private wallCells = new Uint8Array(0);
    private ids = new Uint32Array(8192);
    private next = new Uint32Array(8192);
    private slotTeams = new Uint32Array(8192);
    private slotFlags = new Uint8Array(8192);
    private cellSlots = new Uint32Array(512);
    private cellNextNonDom = new Uint32Array(512);
    private readonly teamTags = new WeakMap<object, number>();
    private nextTeamTag = 1;
    private used = 0;
    private overflow = new Map<number, number>();
    private overflowWalls = new Set<number>();
    private activeCells: number[] = [];
    private activeCellCount = 0;
    private gameLeftX: number = 0;
    private gameTopY: number = 0;
    private readonly collisionPairsSeen: Uint32Array;
    private touchedCollisionWords: Int32Array;
    private touchedCollisionCount = 0;

    public constructor(game: GameServer, entityCapacity = 65536) {
        this.game = game;
        const cap = Number.isFinite(entityCapacity)
            ? Math.max(256, Math.min(65536, Math.floor(entityCapacity)))
            : 65536;
        this.queryIdMap = new Uint16Array(cap);
        this.pairMatrixCap = Math.min(MAX_ENTITY_COUNT, cap);
        const pairWords = Math.ceil((this.pairMatrixCap * (this.pairMatrixCap - 1)) / 2 / 32);
        this.collisionPairsSeen = new Uint32Array(Math.max(1, pairWords));
        this.touchedCollisionWords = new Int32Array(Math.min(16384, Math.max(256, cap)));
    }

    /**
     * Encodes an out-of-bounds 2D cell coordinate `(x, y)` into a collision-free
     * positive integer `>= this.heads.length` so sparse overflow head keys never
     * collide with in-bounds `[0, heads.length)` cells or negative `(-key - 1)` tail keys.
     */
    private overflowKey(x: number, y: number): number {
        const ux = (x + 32768) & 0xffff;
        const uy = (y + 32768) & 0xffff;
        return this.heads.length + uy * 65536 + ux;
    }

    public isActive(): boolean {
        return !this.isLocked;
    }

    private clearActiveCells(): void {
        const activeCount = this.activeCellCount;
        const heads = this.heads;
        const wallCells = this.wallCells;
        const headsLen = heads.length;
        if (activeCount > 0) {
            if (activeCount * 4 < headsLen) {
                const activeCells = this.activeCells;
                for (let i = 0; i < activeCount; ++i) {
                    const key = activeCells[i];
                    if (key < headsLen) {
                        heads[key] = 0;
                        wallCells[key] = 0;
                    }
                }
            } else {
                heads.fill(0);
                wallCells.fill(0);
            }
        }
        if (this.overflow.size) this.overflow.clear();
        if (this.overflowWalls.size) this.overflowWalls.clear();
        this.used = 0;
        this.activeCellCount = 0;
    }

    private clearCollisionPairsSeen(): void {
        const count = this.touchedCollisionCount;
        if (count === 0) return;
        const collisionsSeen = this.collisionPairsSeen;
        const touched = this.touchedCollisionWords;
        for (let i = 0; i < count; ++i) {
            collisionsSeen[touched[i]] = 0;
        }
        this.touchedCollisionCount = 0;
    }

    public preTick(tick: number): void {
        if (this.activeCellCount > 0 || this.used > 0) {
            this.clearActiveCells();
        }
        const widthInCells = Math.max(1, (this.game.arena.width + (CELL_SIZE - 1)) >> CELL_SHIFT);
        const heightInCells = Math.max(1, ((this.game.arena.height + CELL_SIZE - 1) >> CELL_SHIFT) + 4);
        const cells = widthInCells * heightInCells;
        if (cells > this.heads.length) {
            this.heads = new Uint32Array(cells);
            this.tails = new Uint32Array(cells);
            this.wallCells = new Uint8Array(cells);
        }
        this.hashMul = widthInCells;
        this.hashRows = heightInCells;
        this.gameLeftX = this.game.arena.arenaData.values.leftX;
        this.gameTopY = this.game.arena.arenaData.values.topY;
        this.isLocked = false;
    }

    public postTick(tick: number): void {
        this.isLocked = true;
        this.clearActiveCells();
    }

    private getTeamTag(team: unknown): number {
        if (!team || typeof team !== "object") return 0;
        let tag = this.teamTags.get(team);
        if (tag === undefined) {
            tag = this.nextTeamTag++;
            this.teamTags.set(team, tag);
        }
        return tag;
    }

    public insert(entity: ObjectEntity) {
        if (this.isLocked) throw new Error("HashGrid is locked! Cannot insert() entity outside of tick");
        const phys = entity.physicsData.values;
        const pos = entity.positionData.values;
        const sides = phys.sides;
        const size = phys.size;
        let halfWidth: number;
        let halfHeight: number;
        if (sides === 2) {
            const hx = size * 0.5;
            const hy = phys.width * 0.5;
            const angle = pos.angle;
            if (angle === 0) {
                halfWidth = hx;
                halfHeight = hy;
            } else {
                const absCos = Math.abs(Math.cos(angle));
                const absSin = Math.abs(Math.sin(angle));
                halfWidth = hx * absCos + hy * absSin;
                halfHeight = hx * absSin + hy * absCos;
            }
        } else {
            // Arc shields (sides === 1) carry an outer half-thickness beyond mean radius `size`.
            const radius = size + entity.broadphasePadding;
            halfWidth = radius;
            halfHeight = radius;
        }

        const x0 = pos.x - this.gameLeftX;
        const y0 = pos.y - this.gameTopY;
        let topX = (x0 - halfWidth) >> CELL_SHIFT;
        let topY = (y0 - halfHeight) >> CELL_SHIFT;
        let bottomX = (x0 + halfWidth) >> CELL_SHIFT;
        let bottomY = (y0 + halfHeight) >> CELL_SHIFT;
        if (entity.contactStartX !== undefined && entity.contactStartY !== undefined) {
            const dx = pos.x - entity.contactStartX, dy = pos.y - entity.contactStartY;
            if (dx * dx + dy * dy > MAX_CONTACT_STEP * MAX_CONTACT_STEP && !entity.isProjectile()) {
                entity.resetContactStart();
            } else {
                const x1 = entity.contactStartX - this.gameLeftX;
                const y1 = entity.contactStartY - this.gameTopY;
                if (x1 < x0) topX = (x1 - halfWidth) >> CELL_SHIFT;
                if (y1 < y0) topY = (y1 - halfHeight) >> CELL_SHIFT;
                if (x1 > x0) bottomX = (x1 + halfWidth) >> CELL_SHIFT;
                if (y1 > y0) bottomY = (y1 + halfHeight) >> CELL_SHIFT;
            }
        }

        const end = this.used + (bottomX - topX + 1) * (bottomY - topY + 1);
        if (end >= this.ids.length) {
            const capacity = Math.max(end + 1, this.ids.length * 2);
            const ids = new Uint32Array(capacity), next = new Uint32Array(capacity);
            const slotTeams = new Uint32Array(capacity), slotFlags = new Uint8Array(capacity);
            ids.set(this.ids);
            next.set(this.next);
            slotTeams.set(this.slotTeams);
            slotFlags.set(this.slotFlags);
            this.ids = ids;
            this.next = next;
            this.slotTeams = slotTeams;
            this.slotFlags = slotFlags;
        }
        const heads = this.heads, tails = this.tails, wallCells = this.wallCells;
        const ids = this.ids, next = this.next;
        const slotTeams = this.slotTeams, slotFlags = this.slotFlags;
        const activeCells = this.activeCells;
        const hashMul = this.hashMul;
        const hashRows = this.hashRows;
        const entityId = entity.id;
        const teamTag = this.getTeamTag(entity.relationsData?.values.team);
        const sFlags =
            ((phys.flags & PhysicsFlags.noOwnTeamCollision) !== 0 ? SLOT_NO_OWN_TEAM : 0) |
            (sides === 0 ? SLOT_ZERO_SIDES : 0);
        // Include ice during its warning: it can become solid midway through this tick.
        const wall = sides === 0 || (phys.flags & PhysicsFlags.isSolidWall) !== 0;
        let activeCount = this.activeCellCount;

        // Iterating over the y axis first is more cache friendly.
        for (let y = topY; y <= bottomY; ++y) {
            const inRow = y >= 0 && y < hashRows;
            const rowOffset = y * hashMul;
            for (let x = topX; x <= bottomX; ++x) {
                const slot = ++this.used;
                ids[slot] = entityId;
                next[slot] = 0;
                slotTeams[slot] = teamTag;
                slotFlags[slot] = sFlags;
                if (inRow && x >= 0 && x < hashMul) {
                    const key = x + rowOffset;
                    if (wall) wallCells[key] = 1;
                    const tail = heads[key] ? tails[key] : 0;
                    if (!tail) {
                        heads[key] = slot;
                        activeCells[activeCount++] = key;
                    } else next[tail] = slot;
                    tails[key] = slot;
                } else {
                    // A projectile or border wall can extend beyond the arena; keep out-of-bounds keys distinct.
                    const key = this.overflowKey(x, y);
                    if (wall) this.overflowWalls.add(key);
                    const tail = this.overflow.get(-key - 1);
                    if (!tail) {
                        this.overflow.set(key, slot);
                        activeCells[activeCount++] = key;
                    } else next[tail] = slot;
                    this.overflow.set(-key - 1, slot);
                }
            }
        }
        this.activeCellCount = activeCount;
    }

    public mayHitWall(ax: number, ay: number, bx: number, by: number, radius: number) {
        const x0 = (Math.min(ax, bx) - radius - this.gameLeftX) >> CELL_SHIFT;
        const y0 = (Math.min(ay, by) - radius - this.gameTopY) >> CELL_SHIFT;
        const x1 = (Math.max(ax, bx) + radius - this.gameLeftX) >> CELL_SHIFT;
        const y1 = (Math.max(ay, by) + radius - this.gameTopY) >> CELL_SHIFT;
        const wallCells = this.wallCells;
        const hashMul = this.hashMul;
        const hashRows = this.hashRows;
        const hasOverflowWalls = this.overflowWalls.size > 0;
        for (let y = y0; y <= y1; ++y) {
            const inRow = y >= 0 && y < hashRows;
            const rowOffset = y * hashMul;
            for (let x = x0; x <= x1; ++x) {
                if (inRow && x >= 0 && x < hashMul) {
                    if (wallCells[x + rowOffset] !== 0) return true;
                } else if (hasOverflowWalls && this.overflowWalls.has(this.overflowKey(x, y))) {
                    return true;
                }
            }
        }
        return false;
    }

    public retrieve(
        centerX: number,
        centerY: number,
        halfWidth: number,
        halfHeight: number
    ): PackedEntitySet {
        if (this.isLocked) throw new Error("HashGrid is locked! Cannot retrieve() entity outside of tick");
        const result = this.resultSet;
        result.clear();

        const startX = (centerX - halfWidth - this.gameLeftX) >> CELL_SHIFT;
        const startY = (centerY - halfHeight - this.gameTopY) >> CELL_SHIFT;
        const endX = (centerX + halfWidth - this.gameLeftX) >> CELL_SHIFT;
        const endY = (centerY + halfHeight - this.gameTopY) >> CELL_SHIFT;

        // Maintain within [1, 65535] range; clear map only on wraparound
        if (this.lastQueryId === 0xFFFF) {
            this.queryIdMap.fill(0);
            this.lastQueryId = 0;
        }
        const queryId = ++this.lastQueryId;

        const heads = this.heads, ids = this.ids, next = this.next;
        const queryIdMap = this.queryIdMap;
        const entitiesInner = this.game.entities.inner;
        const hashMul = this.hashMul;
        const hashRows = this.hashRows;
        const hasOverflow = this.overflow.size > 0;

        for (let y = startY; y <= endY; ++y) {
            const inRow = y >= 0 && y < hashRows;
            const rowOffset = y * hashMul;
            for (let x = startX; x <= endX; ++x) {
                const head = inRow && x >= 0 && x < hashMul
                    ? heads[x + rowOffset]
                    : (hasOverflow ? this.overflow.get(this.overflowKey(x, y)) : 0);
                for (let i = head; i; i = next[i]) {
                    const entityId = ids[i];
                    // Skip already added entities
                    if (queryIdMap[entityId] === queryId) continue;
                    queryIdMap[entityId] = queryId;
                    const entity = entitiesInner[entityId] as ObjectEntity;
                    // Skip deleted entities or non-physical children that reused a freed ID mid-tick
                    if (!entity || entity.hash === 0 || !entity.isPhysical) continue;
                    result.add(entityId);
                }
            }
        }

        return result;
    }

    public getFirstMatch(
        centerX: number,
        centerY: number,
        halfWidth: number,
        halfHeight: number,
        predicate: (entity: ObjectEntity) => boolean
    ): ObjectEntity | null {
        if (this.isLocked) throw new Error("HashGrid is locked! Cannot getFirstMatch() outside of tick");

        const startX = (centerX - halfWidth - this.gameLeftX) >> CELL_SHIFT;
        const startY = (centerY - halfHeight - this.gameTopY) >> CELL_SHIFT;
        const endX = (centerX + halfWidth - this.gameLeftX) >> CELL_SHIFT;
        const endY = (centerY + halfHeight - this.gameTopY) >> CELL_SHIFT;

        if (this.lastQueryId === 0xFFFF) {
            this.queryIdMap.fill(0);
            this.lastQueryId = 0;
        }
        const queryId = ++this.lastQueryId;

        const heads = this.heads, ids = this.ids, next = this.next;
        const queryIdMap = this.queryIdMap;
        const entitiesInner = this.game.entities.inner;
        const hashMul = this.hashMul;
        const hashRows = this.hashRows;
        const hasOverflow = this.overflow.size > 0;

        for (let y = startY; y <= endY; ++y) {
            const inRow = y >= 0 && y < hashRows;
            const rowOffset = y * hashMul;
            for (let x = startX; x <= endX; ++x) {
                const head = inRow && x >= 0 && x < hashMul
                    ? heads[x + rowOffset]
                    : (hasOverflow ? this.overflow.get(this.overflowKey(x, y)) : 0);
                for (let i = head; i; i = next[i]) {
                    const entityId = ids[i];
                    // Skip already added entities
                    if (queryIdMap[entityId] === queryId) continue;
                    queryIdMap[entityId] = queryId;

                    const entity = entitiesInner[entityId] as ObjectEntity;
                    // Skip deleted entities or non-physical children that reused a freed ID mid-tick
                    if (!entity || entity.hash === 0 || !entity.isPhysical) continue;

                    if (predicate(entity)) {
                        return entity;
                    }
                }
            }
        }

        return null;
    }

    // No longer used
    public retrieveEntitiesByEntity(entity: ObjectEntity): PackedEntitySet {
        if (this.isLocked) throw new Error("HashGrid is locked! Cannot retrieveEntitiesByEntity() outside of tick");
        const { sides, size, width } = entity.physicsData.values;
        const { x, y, angle } = entity.positionData.values;
        let halfWidth: number;
        let halfHeight: number;
        if (sides === 2) {
            const hx = size * 0.5;
            const hy = width * 0.5;
            if (angle === 0) {
                halfWidth = hx;
                halfHeight = hy;
            } else {
                const absCos = Math.abs(Math.cos(angle));
                const absSin = Math.abs(Math.sin(angle));
                halfWidth = hx * absCos + hy * absSin;
                halfHeight = hx * absSin + hy * absCos;
            }
        } else {
            // Arc shields (sides === 1) carry an outer half-thickness beyond mean radius `size`.
            const radius = size + entity.broadphasePadding;
            halfWidth = radius;
            halfHeight = radius;
        }
        return this.retrieve(x, y, halfWidth, halfHeight);
    }

    public forEachCollisionPair(
        callback: (entityA: ObjectEntity, entityB: ObjectEntity) => void,
        filterCompatible = false
    ): void {
        if (this.isLocked) throw new Error("HashGrid is locked! Cannot forEachCollisionPair() entity outside of tick");

        if (this.touchedCollisionCount > 0) {
            this.clearCollisionPairsSeen();
        }

        const collisionsSeen = this.collisionPairsSeen;
        const pairMatrixCap = this.pairMatrixCap;
        let touchedWords = this.touchedCollisionWords;
        let touchedCount = 0;
        if (this.overflowPairs.size > 0) this.overflowPairs.clear();
        const heads = this.heads, ids = this.ids, next = this.next;
        const slotTeams = this.slotTeams, slotFlags = this.slotFlags;
        const activeCells = this.activeCells;
        const activeCount = this.activeCellCount;
        const entitiesInner = this.game.entities.inner;

        const dispatchPair = (eidA: number, entityA: ObjectEntity, eidB: number, entityB: ObjectEntity): void => {
            let idA: number;
            let idB: number;
            let entA: ObjectEntity;
            let entB: ObjectEntity;
            if (eidA < eidB) {
                idA = eidA;
                idB = eidB;
                entA = entityA;
                entB = entityB;
            } else {
                idA = eidB;
                idB = eidA;
                entA = entityB;
                entB = entityA;
            }

            // Avoid a 256 MiB dense matrix for rarely used high IDs.
            if (idB >= pairMatrixCap) {
                const key = idB * 65536 + idA;
                if (!this.overflowPairs.has(key)) {
                    this.overflowPairs.add(key);
                    callback(entA, entB);
                }
                return;
            }
            // Triangular matrix index: row * (row - 1) / 2 + col, where row > col (fits in signed 32-bit for MAX_ENTITY_COUNT=16384)
            const triangularIndex = ((idB * (idB - 1)) >> 1) + idA;
            const arrayIndex = triangularIndex >>> 5;
            const bitMask = 1 << (triangularIndex & 31);

            const prevWord = collisionsSeen[arrayIndex];
            if ((prevWord & bitMask) !== 0) return;
            if (prevWord === 0) {
                if (touchedCount === touchedWords.length) {
                    const grown = new Int32Array(touchedWords.length * 2);
                    grown.set(touchedWords);
                    touchedWords = this.touchedCollisionWords = grown;
                }
                touchedWords[touchedCount++] = arrayIndex;
            }
            collisionsSeen[arrayIndex] = prevWord | bitMask;

            callback(entA, entB);
        };

        try {
            for (let c = 0; c < activeCount; ++c) {
                const key = activeCells[c];
                const head = key < heads.length ? heads[key] : this.overflow.get(key)!;
                if (!head || !next[head]) continue;

                // Fast check whether this cell is densely stacked (e.g. hundreds of overlapping projectiles).
                if (filterCompatible) {
                    let count = 0;
                    for (let s = head; s && count < HOT_CELL_THRESHOLD; s = next[s]) count++;
                    if (count >= HOT_CELL_THRESHOLD) {
                        let cellSlots = this.cellSlots;
                        let m = 0;
                        let majTeam = 0;
                        let majVotes = 0;
                        let noOwnCount = 0;
                        for (let s = head; s; s = next[s]) {
                            const f = slotFlags[s];
                            if ((f & SLOT_ZERO_SIDES) !== 0) continue;
                            const ent = entitiesInner[ids[s]] as ObjectEntity;
                            if (!ent || ent.hash === 0 || !ent.isPhysical || ent.deletionAnimation || ent.physicsData.values.sides === 0) {
                                continue;
                            }
                            if (m === cellSlots.length) {
                                const cap = cellSlots.length * 2;
                                const grownSlots = new Uint32Array(cap);
                                grownSlots.set(cellSlots);
                                cellSlots = this.cellSlots = grownSlots;
                                this.cellNextNonDom = new Uint32Array(cap);
                            }
                            cellSlots[m++] = s;
                            const t = slotTeams[s];
                            if ((f & SLOT_NO_OWN_TEAM) !== 0 && t !== 0) {
                                noOwnCount++;
                                if (majVotes === 0) {
                                    majTeam = t;
                                    majVotes = 1;
                                } else if (majTeam === t) {
                                    majVotes++;
                                } else {
                                    majVotes--;
                                }
                            }
                        }
                        if (m < 2) continue;

                        if (noOwnCount >= 32 && majTeam !== 0) {
                            const nextNonDom = this.cellNextNonDom;
                            let nextDiff = m;
                            for (let i = m - 1; i >= 0; --i) {
                                nextNonDom[i] = nextDiff;
                                if (slotTeams[cellSlots[i]] !== majTeam) nextDiff = i;
                            }
                            for (let i = 0; i < m - 1; ++i) {
                                const a = cellSlots[i];
                                const eidA = ids[a];
                                const entityA = entitiesInner[eidA] as ObjectEntity;
                                if (!entityA || entityA.hash === 0 || !entityA.isPhysical || entityA.deletionAnimation || entityA.physicsData.values.sides === 0) {
                                    continue;
                                }
                                const teamA = slotTeams[a];
                                const noOwnA = (slotFlags[a] & SLOT_NO_OWN_TEAM) !== 0;
                                if (noOwnA && teamA === majTeam) {
                                    for (let j = nextNonDom[i]; j < m; j = nextNonDom[j]) {
                                        const b = cellSlots[j];
                                        const eidB = ids[b];
                                        if (eidA === eidB) continue;
                                        const entityB = entitiesInner[eidB] as ObjectEntity;
                                        if (!entityB || entityB.hash === 0) continue;
                                        dispatchPair(eidA, entityA, eidB, entityB);
                                    }
                                } else {
                                    for (let j = i + 1; j < m; ++j) {
                                        const b = cellSlots[j];
                                        const eidB = ids[b];
                                        if (eidA === eidB) continue;
                                        if (teamA !== 0 && teamA === slotTeams[b] && (noOwnA || (slotFlags[b] & SLOT_NO_OWN_TEAM) !== 0)) {
                                            continue;
                                        }
                                        const entityB = entitiesInner[eidB] as ObjectEntity;
                                        if (!entityB || entityB.hash === 0) continue;
                                        dispatchPair(eidA, entityA, eidB, entityB);
                                    }
                                }
                            }
                            continue;
                        }
                    }
                }

                for (let a = head; next[a]; a = next[a]) {
                    const flagsA = slotFlags[a];
                    if (filterCompatible && (flagsA & SLOT_ZERO_SIDES) !== 0) continue;
                    const eidA = ids[a];
                    const entityA = entitiesInner[eidA] as ObjectEntity;
                    if (!entityA || entityA.hash === 0) continue;
                    if (filterCompatible && (!entityA.isPhysical || entityA.deletionAnimation || entityA.physicsData.values.sides === 0)) {
                        continue;
                    }
                    const teamA = slotTeams[a];
                    const noOwnA = (flagsA & SLOT_NO_OWN_TEAM) !== 0;

                    for (let b = next[a]; b; b = next[b]) {
                        const eidB = ids[b];
                        // Prevent inter-cell duplicates
                        if (eidA === eidB) continue;
                        if (filterCompatible) {
                            const flagsB = slotFlags[b];
                            if ((flagsB & SLOT_ZERO_SIDES) !== 0) continue;
                            if (teamA !== 0 && teamA === slotTeams[b] && (noOwnA || (flagsB & SLOT_NO_OWN_TEAM) !== 0)) {
                                continue;
                            }
                        }
                        const entityB = entitiesInner[eidB] as ObjectEntity;
                        if (!entityB || entityB.hash === 0) continue;

                        dispatchPair(eidA, entityA, eidB, entityB);
                    }
                }
            }
        } finally {
            this.touchedCollisionCount = touchedCount;
            this.clearCollisionPairsSeen();
            if (this.overflowPairs.size > 0) this.overflowPairs.clear();
        }
    }
}
