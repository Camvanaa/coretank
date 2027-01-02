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

import Barrel from "../Barrel";
import Bullet from "./Bullet";

import { PhysicsFlags, StyleFlags } from "../../../Const/Enums";
import { TankDefinition } from "../../../Const/TankDefinitions";
import { Entity } from "../../../Native/Entity";
import type LivingEntity from "../../Live";
import { AI, AIState } from "../../AI";
import { BarrelBase } from "../TankBody";
import type { Origin } from "../../../coretank/program/types";
import { EXPEDITION } from "../../../../../shared/src/catalog/expedition";

/**
 * The drone class represents the drone (projectile) entity in diep.
 */
export default class Drone extends Bullet {
    /** The AI of the drone (for AI mode) */
    public ai: AI;

    /** The drone's radius of resting state */
    public static MAX_RESTING_RADIUS = 400 ** 2;

    /** Used let the drone go back to the player in time. */
    private restCycle = true;

    /** Cached prop of the definition. */
    protected canControlDrones: boolean;
    
    /** Percent of accel applied when dying. */
    public deathAccelFactor = 1.0;

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number, origin?: Origin) {
        super(barrel, tank, tankDefinition, shootAngle, origin);

        const bulletDefinition = barrel.definition.bullet;

        this.usePosAngle = true;
        
        this.ai = new AI(this);
        this.ai.viewRange = bulletDefinition.autoTargetRange ?? 900;
        this.ai.targetFilter = (targetPos) => (targetPos.x - this.tank.positionData.values.x) ** 2 + (targetPos.y - this.tank.positionData.values.y) ** 2 <= this.ai.viewRange ** 2; // (1000 ** 2) 1000 radius
        this.canControlDrones = typeof this.barrelEntity.definition.canControlDrones === 'boolean' && this.barrelEntity.definition.canControlDrones;
        this.physicsData.values.sides = 3;
        if (this.physicsData.values.flags & PhysicsFlags.noOwnTeamCollision) this.physicsData.values.flags ^= PhysicsFlags.noOwnTeamCollision;
        this.physicsData.values.flags |= PhysicsFlags.onlySameOwnerCollision;
        this.physicsData.values.flags ^= PhysicsFlags.canEscapeArena;
        this.styleData.values.flags &= ~StyleFlags.hasNoDmgIndicator;

        if (barrel.definition.bullet.lifeLength !== -1) {
            this.lifeLength = 88 * barrel.definition.bullet.lifeLength;
        } else {
            this.lifeLength = Infinity;
        }
        this.deathAccelFactor = 1;

        this.physicsData.values.pushFactor = 4;
        this.physicsData.values.absorbtionFactor = bulletDefinition.absorbtionFactor;

        this.baseSpeed /= 3;

        barrel.droneCount += 1;

        this.ai.movementSpeed = this.ai.aimSpeed = this.baseAccel;

        this.minDamageMultiplier = 1;
        this.maxDamageMultiplier = 1;
    }

    /** Extends LivingEntity.destroy - so that the drone count decreases for the barrel. */
    public destroy(animate=true) {
        if (!animate) this.barrelEntity.droneCount -= 1;

        super.destroy(animate);
    }

    public override get cutsRounds(): boolean { return true; }

    public override isDrone(): boolean {
        return true;
    }

    public override isDamageMeterUnit(): boolean {
        return true;
    }

    /** Drones and minions slide like tanks, but still count as projectiles against shields. */
    public override onSolidWallContact(): void {}

    protected get jammed() { return !!(this.tank.rootParent as LivingEntity)._effects?.jammed; }

    public override applyPhysics() {
        if (!this.jammed) return super.applyPhysics();
        // Scale displacement once, preserving the normal inertia when the field ends.
        const { speed } = EXPEDITION.mobMoves.jammer;
        this.velocity.x *= speed;
        this.velocity.y *= speed;
        super.applyPhysics();
        this.velocity.x /= speed;
        this.velocity.y /= speed;
    }

    protected dampTurn(from: number) {
        const delta = this.positionData.angle - from;
        this.positionData.angle = from + EXPEDITION.mobMoves.jammer.speed * Math.atan2(Math.sin(delta), Math.cos(delta));
    }
    
    /** This allows for factory to hook in before the entity moves. */
    protected tickMixin(tick: number) {
        super.tick(tick);
    }

    /** While the tank is in a shortcut, its drones neither fight nor leave it (#105). */
    public get resting(): boolean {
        return !!(this.tank.rootParent as LivingEntity)._effects?.summary.isPacified ||
            !!this.game.arena.domeGrid?.between(this.positionData.values, this.tank.rootParent.positionData.values);
    }

    public tick(tick: number) {
        const from = this.positionData.angle, jammed = this.jammed;
        if (jammed) {
            this.ai.target = null;
            this.ai.state = AIState.idle;
            this.ai.inputs.flags = 0;
        }
        if (this.game.arena.domeGrid?.between(this.positionData.values, this.tank.rootParent.positionData.values)) {
            // A gate leaves its owner's drones idle outside, without steering them into it.
            this.ai.target = null;
            this.ai.state = AIState.idle;
            this.tickMixin(tick);
            this.setVelocity(0, 0);
            if (!Entity.exists(this.barrelEntity)) this.destroy();
            return;
        }
        const usingAI = this.resting || !this.canControlDrones || this.tank.inputs.deleted || (!this.tank.inputs.attemptingShot() && !this.tank.inputs.attemptingRepel());
        const inputs = !usingAI ? this.tank.inputs : this.ai.inputs;

        if (usingAI && (this.resting || this.ai.state === AIState.idle)) {
            const delta = {
                x: this.positionData.values.x - this.tank.positionData.values.x,
                y: this.positionData.values.y - this.tank.positionData.values.y
            }
            const base = this.baseAccel;

            // still a bit inaccurate, works though
            let unitDist = (delta.x ** 2 + delta.y ** 2) / Drone.MAX_RESTING_RADIUS;
            if (unitDist <= 1 && this.restCycle) {
                this.baseAccel /= 6;
                this.positionData.angle += 0.01 + 0.012 * unitDist;
            } else {
                const offset = Math.atan2(delta.y, delta.x) + Math.PI / 2
                delta.x = this.tank.positionData.values.x + Math.cos(offset) * this.tank.physicsData.values.size * 1.2 - this.positionData.values.x;
                delta.y = this.tank.positionData.values.y + Math.sin(offset) * this.tank.physicsData.values.size * 1.2 - this.positionData.values.y;
                this.positionData.angle = Math.atan2(delta.y, delta.x);
                if (unitDist < 0.5) this.baseAccel /= 3;
                this.restCycle = (delta.x ** 2 + delta.y ** 2) <= 4 * (this.tank.physicsData.values.size ** 2);
            }

            if (!Entity.exists(this.barrelEntity)) this.destroy();

            if (jammed) this.dampTurn(from);
            this.tickMixin(tick);

            this.baseAccel = base;

            return;
        } else {
            this.positionData.angle = Math.atan2(inputs.mouse.y - this.positionData.values.y, inputs.mouse.x - this.positionData.values.x);
            this.restCycle = false
        }


        
        if (this.canControlDrones && inputs.attemptingRepel()) {
            this.positionData.angle += Math.PI; 
        }

        // So that switch tank works, as well as on death
        if (!Entity.exists(this.barrelEntity)) this.destroy();

        if (jammed) this.dampTurn(from);
        this.tickMixin(tick);
    }
}
