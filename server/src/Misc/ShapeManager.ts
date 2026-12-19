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

import ArenaEntity from "../Native/Arena";
import GameServer from "../Game";

import Crasher from "../Entity/Shape/Crasher";
import Pentagon from "../Entity/Shape/Pentagon";
import Triangle from "../Entity/Shape/Triangle";
import Square from "../Entity/Shape/Square";
import AbstractShape from "../Entity/Shape/AbstractShape";
import { disableShapes } from "../config";

/** Vanilla DiepCustom reference FFA arena area (22300 x 22300) and shape count (1000). */
export const DIEP_REFERENCE_AREA = 22300 * 22300;
export const DIEP_REFERENCE_SHAPES = 1000;

/**
 * Compute target shape count matching diep's original area density (1000 shapes per 22300x22300).
 * Accepts an optional `densityMultiplier` (e.g. 0.4 for future 3v3).
 */
export function computeAreaScaledShapeCount(width: number, height: number, densityMultiplier: number = 1): number {
    const area = Math.max(0, width) * Math.max(0, height);
    return Math.max(0, Math.round((DIEP_REFERENCE_SHAPES * area * densityMultiplier) / DIEP_REFERENCE_AREA));
}

/**
 * Used to balance out shape count in the arena, as well
 * as determines where each type of shape spawns around the arena.
 */

export default class ShapeManager {
    /** Current game server */
    protected game: GameServer;
    /** Arena whose shapes are being managed */
    protected arena: ArenaEntity;
    /** Stores all shapes */
    protected shapes: AbstractShape[] = [];
    /** Per-instance toggle (defaults to `!disableShapes`; tests can override deterministically). */
    public enabled: boolean = !disableShapes;

    public constructor(arena: ArenaEntity) {
        this.arena = arena;
        this.game = arena.game;
    }

    /**
     * Spawns a shape in a random location on the map.
     * Determines shape type by the random position chosen.
     */
    protected spawnShape(): AbstractShape {
        let shape: AbstractShape;
        const {x, y} = this.arena.findSpawnLocation();
        const rightX = this.arena.arenaData.values.rightX;
        const leftX = this.arena.arenaData.values.leftX;
        if (Math.max(x, y) < rightX / 10 && Math.min(x, y) > leftX / 10) {
            // Pentagon Nest
            shape = new Pentagon(this.game, Math.random() <= 0.05);

            shape.positionData.values.x = x;
            shape.positionData.values.y = y;
            shape.relationsData.values.owner = shape.relationsData.values.team = this.arena;
        } else if (Math.max(x, y) < rightX / 5 && Math.min(x, y) > leftX / 5) {
            // Crasher Zone
            const isBig = Math.random() < .2;

            shape = new Crasher(this.game, isBig);
            
            shape.positionData.values.x = x;
            shape.positionData.values.y = y;
            shape.relationsData.values.owner = shape.relationsData.values.team = this.arena;
        } else {
            // Fields of Shapes
            const rand = Math.random();
            if (rand < .04) {
                shape = new Pentagon(this.game);

                shape.positionData.values.x = x;
                shape.positionData.values.y = y;
                shape.relationsData.values.owner = shape.relationsData.values.team = this.arena;
            } else if (rand < .20) { // < 16%
                shape = new Triangle(this.game);

                shape.positionData.values.x = x;
                shape.positionData.values.y = y;
                shape.relationsData.values.owner = shape.relationsData.values.team = this.arena;
            } else { // if rand < 80%
                shape = new Square(this.game);

                shape.positionData.values.x = x;
                shape.positionData.values.y = y;
                shape.relationsData.values.owner = shape.relationsData.values.team = this.arena;
            }
        }

        shape.scoreReward *= this.arena.shapeScoreRewardMultiplier;

        return shape;
    }

    /** Kills all shapes in the arena */
    public killAll() {
        for(let i = 0; i < this.shapes.length; ++i) {
            this.shapes[i]?.delete();
        }
    }

    protected get wantedShapes() {
        return 1000;
    }

    /** Public read-only target shape count for the current arena area/mode. */
    public get wantedShapeCount(): number {
        return Math.max(0, Math.floor(this.wantedShapes));
    }

    /** Number of currently live shapes managed by this ShapeManager. */
    public get activeShapeCount(): number {
        let count = 0;
        for (let i = 0; i < this.shapes.length; ++i) {
            const shape = this.shapes[i];
            if (shape && shape.hash !== 0) count++;
        }
        return count;
    }

    public tick() {
        if (!this.enabled) return;
        const wanted = this.wantedShapeCount;
        // Trim excess shapes when the arena shrinks (e.g. FFA online count decreases)
        while (this.shapes.length > wanted) {
            const extra = this.shapes.pop();
            if (extra && extra.hash !== 0) extra.delete();
        }
        for (let i = wanted; i --> 0;) {
            const shape = this.shapes[i];
            // Alternatively, Entity.exists(shape), though this is probably faster
            if (!shape || shape.hash === 0) this.shapes[i] = this.spawnShape();
        }
    }
}
