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

const CELL_SHIFT = 8;
const CELL_SIZE = 1 << CELL_SHIFT;
const MAX_ENTITY_COUNT = 16384;


export default class HashGrid implements CollisionManager {
    private game: GameServer;

    // Used to localize result value of HashGrid methods
    private resultSet: PackedEntitySet = new PackedEntitySet();
    // TODO: Might not need this alongside resultSet
    private lastQueryId = 0;
    private queryIdMap = new Uint16Array(65536);
    private overflowPairs = new Set<number>();

    // The following gets initialized by first .preTick() call
    private isLocked = true;
    private hashMul: number = 1;
    private hashMap: (number[] | undefined)[] = [];
    private activeCells: number[] = [];
    private activeCellCount = 0;
    private gameLeftX: number = 0;
    private gameTopY: number = 0;
    private collisionPairsSeen = new Uint32Array(MAX_ENTITY_COUNT * (MAX_ENTITY_COUNT - 1) / 2 / 32);
    private touchedCollisionWords = new Int32Array(16384);
    private touchedCollisionCount = 0;

    public constructor(game: GameServer) {
        this.game = game;
    }

    private clearActiveCells(): void {
        const hashMap = this.hashMap;
        const activeCells = this.activeCells;
        const count = this.activeCellCount;
        for (let i = 0; i < count; ++i) {
            hashMap[activeCells[i]]!.length = 0;
        }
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
        if (this.activeCellCount > 0) {
            this.clearActiveCells();
        }
        const widthInCells = (this.game.arena.width + (CELL_SIZE - 1)) >> CELL_SHIFT;
        this.hashMul = widthInCells;
        this.gameLeftX = this.game.arena.arenaData.values.leftX;
        this.gameTopY = this.game.arena.arenaData.values.topY;
        this.isLocked = false;
    }

    public postTick(tick: number): void {
        this.isLocked = true;
        this.clearActiveCells();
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
        const topX = (x0 - halfWidth) >> CELL_SHIFT;
        const topY = (y0 - halfHeight) >> CELL_SHIFT;
        const bottomX = (x0 + halfWidth) >> CELL_SHIFT;
        const bottomY = (y0 + halfHeight) >> CELL_SHIFT;

        const hashMap = this.hashMap;
        const activeCells = this.activeCells;
        const hashMul = this.hashMul;
        const entityId = entity.id;
        let activeCount = this.activeCellCount;

        // Iterating over the y axis first is more cache friendly.
        for (let y = topY; y <= bottomY; ++y) {
            const rowOffset = y * hashMul;
            for (let x = topX; x <= bottomX; ++x) {
                // TODO: Ensure non-negative keys
                const rawKey = x + rowOffset;
                const key = rawKey < 0 ? -rawKey : rawKey;
                let cell = hashMap[key];
                if (cell === undefined) {
                    cell = [entityId];
                    hashMap[key] = cell;
                    activeCells[activeCount++] = key;
                } else {
                    if (cell.length === 0) {
                        activeCells[activeCount++] = key;
                    }
                    cell.push(entityId);
                }
            }
        }
        this.activeCellCount = activeCount;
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

        const hashMap = this.hashMap;
        const queryIdMap = this.queryIdMap;
        const entitiesInner = this.game.entities.inner;
        const hashMul = this.hashMul;

        for (let y = startY; y <= endY; ++y) {
            const rowOffset = y * hashMul;
            for (let x = startX; x <= endX; ++x) {
                // TODO: Ensure non-negative keys
                const rawKey = x + rowOffset;
                const key = rawKey < 0 ? -rawKey : rawKey;
                const cell = hashMap[key];
                if (!cell || cell.length === 0) continue;
                const len = cell.length;
                for (let i = 0; i < len; ++i) {
                    const entityId = cell[i];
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

        const hashMap = this.hashMap;
        const queryIdMap = this.queryIdMap;
        const entitiesInner = this.game.entities.inner;
        const hashMul = this.hashMul;

        for (let y = startY; y <= endY; ++y) {
            const rowOffset = y * hashMul;
            for (let x = startX; x <= endX; ++x) {
                // TODO: Ensure non-negative keys
                const rawKey = x + rowOffset;
                const key = rawKey < 0 ? -rawKey : rawKey;
                const cell = hashMap[key];
                if (!cell || cell.length === 0) continue;
                const len = cell.length;
                for (let i = 0; i < len; ++i) {
                    const entityId = cell[i];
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
        callback: (entityA: ObjectEntity, entityB: ObjectEntity) => void
    ): void {
        if (this.isLocked) throw new Error("HashGrid is locked! Cannot forEachCollisionPair() entity outside of tick");

        if (this.touchedCollisionCount > 0) {
            this.clearCollisionPairsSeen();
        }

        const collisionsSeen = this.collisionPairsSeen;
        let touchedWords = this.touchedCollisionWords;
        let touchedCount = 0;
        this.overflowPairs.clear();
        const hashMap = this.hashMap;
        const activeCells = this.activeCells;
        const activeCount = this.activeCellCount;
        const entitiesInner = this.game.entities.inner;

        try {
            for (let c = 0; c < activeCount; ++c) {
                const cell = hashMap[activeCells[c]];
                if (!cell || cell.length < 2) continue;
                const cellLen = cell.length;

                for (let a = 0; a < cellLen - 1; ++a) {
                    const eidA = cell[a];
                    const entityA = entitiesInner[eidA] as ObjectEntity;
                    if (!entityA || entityA.hash === 0) continue;

                    for (let b = a + 1; b < cellLen; ++b) {
                        const eidB = cell[b];
                        // Prevent inter-cell duplicates
                        if (eidA === eidB) continue;
                        const entityB = entitiesInner[eidB] as ObjectEntity;
                        if (!entityB || entityB.hash === 0) continue;

                        // Ensure idA < idB for triangular matrix indexing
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
                        if (idB >= MAX_ENTITY_COUNT) {
                            const key = idB * 65536 + idA;
                            if (!this.overflowPairs.has(key)) {
                                this.overflowPairs.add(key);
                                callback(entA, entB);
                            }
                            continue;
                        }
                        // Triangular matrix index: row * (row - 1) / 2 + col, where row > col (fits in signed 32-bit for MAX_ENTITY_COUNT=16384)
                        const triangularIndex = ((idB * (idB - 1)) >> 1) + idA;
                        const arrayIndex = triangularIndex >>> 5;
                        const bitMask = 1 << (triangularIndex & 31);

                        const prevWord = collisionsSeen[arrayIndex];
                        if ((prevWord & bitMask) !== 0) continue;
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
                    }
                }
            }
        } finally {
            this.touchedCollisionCount = touchedCount;
            this.clearCollisionPairsSeen();
        }
    }
}
