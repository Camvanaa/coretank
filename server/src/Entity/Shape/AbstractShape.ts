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

import GameServer from "../../Game";
import ObjectEntity from "../Object";
import LivingEntity from "../Live";

import { Entity } from "../../Native/Entity";
import { Color, PositionFlags, NameFlags, EntityTags } from "../../Const/Enums";
import { NameGroup } from "../../Native/FieldGroups";
import { AI } from "../AI";
import { normalizeAngle, PI2 } from "../../util";

/**
 * Ticks between turns
 */
const TURN_TIMEOUT = 300;
/**
 * Abstract class which all shapes are subclasses of.
 * 
 * Used to calculate tick speed from `BASE_ROTATION`, `BASE_ORBIT`, and `BASE_VELOCITY`,
 * all of which are defined staticly, and can be defined a subclass statically as well.
 */
export default class AbstractShape extends LivingEntity {
    /** Used to calculate the speed at which the shape turns. Radians Per Tick. */
    protected static BASE_ROTATION = AI.PASSIVE_ROTATION;
    /** Used to calculate the speed at which the shape orbits. Radians Per Tick. */
    protected static BASE_ORBIT = 0.005;
    /** The velocity of the shape's orbits. */
    protected static BASE_VELOCITY = 1;

    /** Always existant name field group, present in all shapes. */
    public nameData: NameGroup = new NameGroup(this);
    /** If the shape is shiny or not */
    public isShiny: boolean = false;

    /** Wether or not to do idle movements */
    protected doIdleRotate: boolean = true;
    /** The current direction of the shape's orbit. */
    protected orbitAngle: number;
    /** The decided orbit rate, based on the constructor's BASE_ORBIT. *//* @ts-ignore */
    protected orbitRate = (Math.random() < .5 ? -1 : 1) * this.constructor.BASE_ORBIT
    /** The decided rotation rate, based on the constructor's BASE_ROTATION. *//* @ts-ignore */
    protected rotationRate = (Math.random() < .5 ? -1 : 1) * this.constructor.BASE_ROTATION
    /** The decided velocity of the shape, based on the constructor's BASE_VELOCITY. *//* @ts-ignore */
    protected shapeVelocity = this.constructor.BASE_VELOCITY;

    /** Whether or not the tank is turning */
    protected isTurning: number = 0;
    /** The destination for the angle of the shape's orbit - it slowly becomes this */
    protected targetTurningAngle: number = 0;

    public constructor(game: GameServer) {
        super(game);

        this.relationsData.values.team = game.arena;

        // shape names are by default hidden
        this.nameData.values.flags = NameFlags.hiddenName;
        this.positionData.values.flags |= PositionFlags.absoluteRotation;
        this.orbitAngle = this.positionData.values.angle = (Math.random() * PI2);
        
        this.maxDamageMultiplier = 4.0;

        this.entityTags |= EntityTags.isShape;
    }
    
    public static isShape(entity: Entity | null | undefined): entity is AbstractShape {
        if (!ObjectEntity.isObject(entity)) return false;

        return !!(entity.entityTags & EntityTags.isShape);
    }

    /**
     * Test-only helper: disable random idle orbit/rotation drift and fix shape pose
     * so unit tests placing shapes at exact coordinates are deterministic.
     */
    public freezeMotionForTest(angleRad = 0): this {
        this.doIdleRotate = false;
        this.orbitRate = 0;
        this.rotationRate = 0;
        this.shapeVelocity = 0;
        this.orbitAngle = angleRad;
        this.positionData.angle = angleRad;
        this.velocity.set({ x: 0, y: 0 });
        return this;
    }

    protected turnTo(angle: number) {
        if (normalizeAngle(this.orbitAngle - angle) < 0.20) return;
        this.targetTurningAngle = angle;
        this.isTurning = TURN_TIMEOUT;
    }

    /** Polymorphic fast-path physics for shapes (avoids 15-class megamorphic LivingEntity.applyPhysics IC). */
    public override applyPhysics() {
        if (this._effects !== null) {
            super.applyPhysics();
            return;
        }
        this.moveContact();
        const vx = this.velocity.x;
        const vy = this.velocity.y;
        if (vx * vx + vy * vy >= 0.0001) {
            this.positionData.moveBy(vx, vy);
            this.velocity.x = vx * 0.9;
            this.velocity.y = vy * 0.9;
        } else if (vx !== 0 || vy !== 0) {
            this.velocity.x = 0;
            this.velocity.y = 0;
        }
        const hVals = this.healthData.values;
        const hp = hVals.health;
        if (hp <= 0) {
            this.destroy(true);
            if (this.damagedEntities.length !== 0) this.damagedEntities.length = 0;
            return;
        }
        const maxHp = hVals.maxHealth;
        if (hp < maxHp) {
            let nextHp = hp + this.regenPerTick;
            if (this.game.tick - this.lastDamageTick >= 750) {
                nextHp += maxHp / 250;
            }
            this.healthData.health = nextHp > maxHp ? maxHp : nextHp;
        } else if (hp > maxHp) {
            this.healthData.health = maxHp;
        }
        if (this.damagedEntities.length !== 0) this.damagedEntities.length = 0;
    }

    public tick(tick: number) {
        if (!this.doIdleRotate) {
            return super.tick(tick);
        }
        
        const y = this.positionData.values.y;
        const x = this.positionData.values.x;

        // goes down too much
        if (this.isTurning === 0) {
            if (x > this.game.arena.arenaData.values.rightX - 400
                || x < this.game.arena.arenaData.values.leftX + 400
                || y < this.game.arena.arenaData.values.topY + 400
                || y > this.game.arena.arenaData.values.bottomY - 400) {
                this.turnTo(Math.PI + Math.atan2(y, x));
            } else if (x > this.game.arena.arenaData.values.rightX - 500) {
                this.turnTo(Math.sign(this.orbitRate) * Math.PI / 2);
            } else if (x < this.game.arena.arenaData.values.leftX + 500) {
                this.turnTo(-1 * Math.sign(this.orbitRate) * Math.PI / 2);
            } else if (y < this.game.arena.arenaData.values.topY + 500) {
                this.turnTo(this.orbitRate > 0 ? 0 : Math.PI);
            } else if (y > this.game.arena.arenaData.values.bottomY - 500) {
                this.turnTo(this.orbitRate > 0 ? Math.PI : 0);
            }
        }
        this.positionData.angle += this.rotationRate;
        this.orbitAngle += this.orbitRate + (this.isTurning === TURN_TIMEOUT ? this.orbitRate * 10 : 0);
        if (this.isTurning === TURN_TIMEOUT && (((this.orbitAngle - this.targetTurningAngle) % (PI2)) + (PI2)) % (PI2) < 0.20) {
            this.isTurning -= 1;
        } else if (this.isTurning !== TURN_TIMEOUT && this.isTurning !== 0) this.isTurning -= 1;

        // convert from angle to orbit angle: angle / (10 / 3)
        // convert from orbit angle to angle: orbitAngle * (10 / 3)
        this.maintainVelocity(this.orbitAngle, this.shapeVelocity);

        super.tick(tick);
    }
}
