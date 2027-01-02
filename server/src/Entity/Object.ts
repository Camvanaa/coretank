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

import * as util from "../util";
import GameServer from "../Game";
import Vector, { type VectorAbstract } from "../Physics/Vector";

import { PhysicsGroup, PositionGroup, RelationsGroup, StyleGroup } from "../Native/FieldGroups";
import { Entity } from "../Native/Entity";
import { PositionFlags, PhysicsFlags, EntityTags } from "../Const/Enums";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import type { RoundImpact } from "../coretank/shields/geometry";

/** Mob positions in the tank's current frame, reused across collision pairs. */
export interface ContactSweep {
    hit: boolean;
    start: VectorAbstract;
    closest: VectorAbstract;
    shieldHit?: RoundImpact;
}

/** View-culling geometry for entities whose visual footprint is not a circle of radius `size` around `(x, y)`. */
export interface EntityViewBounds {
    /** 0 = axis-aligned box `[minX, maxX] × [minY, maxY]`, 1 = thickened line segment `(x0, y0) → (x1, y1)` with half-width `halfW`. */
    kind: 0 | 1;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    halfW: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}

/**
 * The animator for how entities delete (the opacity and size fade out).
 */
class DeletionAnimation {
    /** The entity being animated. */
    private entity: ObjectEntity;
    /** The current frame of the deletion animation. */
    public frame = 5;

    public constructor(entity: ObjectEntity) {
        this.entity = entity;
    }

    /** Animates the death animation. Called by the owner's internal tick. */
    public tick() {
        if (this.frame === -1) throw new Error("Animation failed. Entity should be gone by now");

        switch (this.frame) {
            case 0: {
                this.entity.destroy(false);
                this.frame = -1;
                return;
            }
            case 5:
                this.entity.styleData.opacity = 1 - (1 / 6);
            default:
                // when being deleted, entities slow down half speed
                this.entity.velocity.magnitude *= this.entity.deathAccelFactor;
                this.entity.scale(1.1);
                this.entity.styleData.opacity -= 1 / 6;
                if (this.entity.styleData.values.opacity < 0) this.entity.styleData.opacity = 0;
                break;
        }

        this.frame -= 1;
    }
}

/**
 * Object Entity is used for all entities with relations,
 * physics, position, and style field groups. All physics
 * are applied through this class. **This class represents
 * everything you can see in game.**
 */
export default class ObjectEntity extends Entity {
    /** Always existant relations field group. Present in all objects. */
    public relationsData: RelationsGroup = new RelationsGroup(this);

    /** Always existant physics field group. Present in all objects. */
    public physicsData: PhysicsGroup = new PhysicsGroup(this);

    /** Always existant position field group. Present in all objects. */
    public positionData: PositionGroup = new PositionGroup(this);

    /** Always existant style field group. Present in all objects. */
    public styleData: StyleGroup = new StyleGroup(this);

    /** Animator used for deletion animation */
    public deletionAnimation: DeletionAnimation | null = null;

    /** When set to true (the default), physics are applied to the entity. */
    public isPhysical: boolean = true;

    /** Set to true of the entity has a parent. */
    public isChild: boolean = false;

    /** All children of the object entity. */
    public children: ObjectEntity[] = [];

    /** Used to determine the parent of all parents. */
    public rootParent: ObjectEntity = this;

    /** Entity size multiplier */
    public scaleFactor: number = 1;

    /** Entity bit flag tags. */
    public entityTags: number = 0;

    // The collision grid includes travel by tanks, their shields and mobs.
    declare contactStartX?: number;
    declare contactStartY?: number;

    public resetContactStart(): void {
        const pos = this.positionData.values;
        this.contactStartX = pos.x;
        this.contactStartY = pos.y;
    }
    
    /** Entity type ID. */
    public arenaMobID: string | null = null;

    /** Velocity used for physics. */
    public velocity = new Vector();

    /** Contact-rebound velocity, decaying faster than driving inertia. */
    public contactKbX = 0;
    public contactKbY = 0;

    /** Percent of accel applied when dying. */
    public deathAccelFactor = 0.9;

    /** Fast-path broadphase/collision flags set by subclasses so normal entities skip virtual dispatch. */
    public inCollisionGrid = true;
    public hasCustomViewBounds = false;
    public broadphasePadding = 0;
    public hasCustomCollision = false;
    public hasCustomNarrowPhase = false;
    public isProjectileFlag = false;
    public reflectsOffMirror = false;
    public writeViewBounds(_out: EntityViewBounds): void {}
    /** Whether a Crystal Cluster (Expedition) lets this shot through and breaks it up: never, once, or not again. */
    public refraction: "never" | "once" | "done" = "never";
    /** How much of its speed into a wall it keeps on the way out: 0 slides along the wall, 1 bounces off it. */
    public elasticity = 0;

    /** For internal spatial hash grid */
    private _queryId: number = -1;

    public constructor(game: GameServer) {
        super(game);

        this.styleData.zIndex = game.entities.zIndex++;
    }
    
    public static isObject(entity: Entity | null | undefined): entity is ObjectEntity {
        if (!entity) return false;

        return !!entity.physicsData;
    }

    /** Overridden on LivingEntity when the Phase status effect is active. */
    public isPhased(): boolean {
        return false;
    }

    /** Overridden on Bullet and SkillProjectile so enemy projectiles pass through phased targets and collide with projectile-only deployables/shields. */
    public isProjectile(): boolean {
        return false;
    }

    /** True for drones and minions: shields stop them like projectiles, and skills that need a tank ignore them. */
    public isDrone(): boolean {
        return false;
    }

    public isAutoTurret(): boolean {
        return false;
    }

    /** True only for mounted weapon projectiles (Bullet & all subclasses: Drone, Minion, Swarm, Trap, Rocket, AutoTurret bullets). Excludes ramming and skills. */
    public isWeaponProjectile(): boolean {
        return false;
    }

    /** True for skill-spawned damage entities (Deployables, SkillBullets, SkillProjectiles). */
    public isSkillDamageSource(): boolean {
        return false;
    }

    /** Overridden on Deployable to identify deployable entities cleanly without circular imports. */
    public isDeployable(): boolean {
        return false;
    }

    /** Overridden on ShieldEntity to identify directional/segmented shield entities cleanly. */
    public isShield(): boolean {
        return false;
    }

    /** Training targets in the Fields and Sandbox. */
    public isDummy(): boolean {
        return false;
    }

    /** Survives at 1 HP without capping incoming damage. */
    public isUnkillable(): boolean {
        return false;
    }

    /** True for Expedition Bosses, which some skills treat differently from other mobs. */
    public isExpeditionBoss(): boolean {
        return false;
    }

    /** A thing that stops shots without being an enemy: blasts break it, but nothing goes off or stops because of it. */
    public isCover(): boolean { return false; }

    /** Tank-only weapon effects also apply to mobs and training targets. */
    public isTankLikeTarget(): boolean {
        return (this.entityTags & EntityTags.isTank) !== 0 || this.isDummy();
    }

    /** Core skills have their own factor against mobs. Dummies stand in for mobs, so that they show the same damage. */
    public takesMobDamage(): boolean {
        return (this.entityTags & EntityTags.isMob) !== 0 || this.isDummy();
    }

    /** True for enemy units counted by Sandbox DamageMeter (tanks, dummies, deployables, drones/minions; excludes shapes/bullets/shields). */
    public isDamageMeterUnit(): boolean {
        return (this.entityTags & EntityTags.isTank) !== 0;
    }

    /** Loadout weapon index (>= 0) for Sandbox DamageMeter attribution, or -1 if unassociated. */
    public getMeterWeaponIndex(): number {
        return -1;
    }

    /** Unique emitted projectile/drone/minion shot ID (> 0) for DamageMeter hit-rate dedup, or 0 if not projectile-tracked. */
    public getMeterShotId(): number {
        return 0;
    }

    /** Skill slot ("active" | "passive") for Sandbox DamageMeter attribution, or null for non-skill entities. */
    public getMeterSkillSlot(): "active" | "passive" | null {
        return null;
    }

    /** Optional extra broadphase radius padding (e.g. circular arc shield outer half-thickness). */
    public getBroadphasePadding(): number {
        return 0;
    }

    /** Optional narrow-phase collision override (used by rotated OBB / circular Arc shields). Return null for default geometry. */
    public customIsCollidingWith(_other: ObjectEntity, _sweep?: ContactSweep): boolean | null {
        return null;
    }

    /** Overridden by Deployables / SkillProjectiles to control which entity classes they physically collide with. */
    public shouldCollideWith(_other: ObjectEntity): boolean {
        return true;
    }

    /** The same choice for the arena's wall outline, which is not an entity. */
    public collidesWithOutline(): boolean {
        return true;
    }

    /** Whether water is as good as a wall: for tanks and mobs on the ground. Shots, drones and skills cross it. */
    public stopsAtWater(): boolean {
        return false;
    }

    /** Whether the ground is as good as a wall: for what swims. */
    public staysInWater(): boolean {
        return false;
    }

    /** Whether the hidden ways through the walls are open to it (#105). */
    public entersShortcuts(): boolean {
        return true;
    }

    /** Whether enemy auto-aim (turrets, drones, deployables, homing skills) may lock onto this entity. */
    public isAutoAimTargetable(): boolean {
        return !(this.relationsData.values.owner !== null && this.relationsData.values.owner.positionData);
    }

    /** Negative for fallback targets; otherwise breaks distance ties. */
    public getAutoAimPriority(): number {
        return 0;
    }

    /** Receives collision pairs from CollisionManager and applies kb */
    public static handleCollision(objA: ObjectEntity, objB: ObjectEntity) {
        objA.receiveKnockback(objB);
        objB.receiveKnockback(objA);
    }

    /** Both ends must be outside: leaving a resting contact isn't another hit. */
    private static sweptContact(a: ObjectEntity, b: ObjectEntity, dx: number, dy: number, radius: number, sweep?: ContactSweep): boolean {
        const p = a.positionData.values, q = b.positionData.values;
        const startX = (a.contactStartX ?? p.x) - (b.contactStartX ?? q.x);
        const startY = (a.contactStartY ?? p.y) - (b.contactStartY ?? q.y);
        const vx = dx - startX, vy = dy - startY;
        const reach = radius + Math.abs(vx) + Math.abs(vy);
        if (dx * dx + dy * dy > reach * reach) return false;
        if (startX * startX + startY * startY <= radius * radius) return false;

        // Project backwards from the end in the other body's frame.
        const lengthSq = vx * vx + vy * vy, projection = dx * vx + dy * vy;
        if (projection <= 0 || projection >= lengthSq) return false;
        const t = projection / lengthSq;
        const x = dx - t * vx, y = dy - t * vy;
        if (x * x + y * y > radius * radius) return false;
        if (sweep) {
            const tankFirst = a.entityTags & EntityTags.isTank;
            const tank = tankFirst ? p : q, sign = tankFirst ? -1 : 1;
            sweep.hit = true;
            sweep.start.x = tank.x + sign * startX;
            sweep.start.y = tank.y + sign * startY;
            sweep.closest.x = tank.x + sign * x;
            sweep.closest.y = tank.y + sign * y;
        }
        return true;
    }

    /** Whether or not two objects are touching */
    public static isColliding(objA: ObjectEntity, objB: ObjectEntity, gap = 0, sweep?: ContactSweep): boolean {
        if (sweep) {
            sweep.hit = false;
            sweep.shieldHit = undefined;
        }
        if (objA === objB) return false;
        if (objA.hash === 0 || objB.hash === 0) return false;
        if (!objA.isPhysical || !objB.isPhysical) return false;
        // Entities that are actively deleting do not collide
        if (objA.deletionAnimation || objB.deletionAnimation) return false;

        const physicsA = objA.physicsData.values;
        const physicsB = objB.physicsData.values;

        // Entities with 0 sides do not collide
        const sidesA = physicsA.sides;
        const sidesB = physicsB.sides;
        if (sidesA === 0 || sidesB === 0) return false;

        const relationsA = objA.relationsData.values;
        const relationsB = objB.relationsData.values;
        const sameTeam = relationsA.team === relationsB.team;

        // Team and owner based collision rules (rejects majority of same-team bullet pairs immediately)
        if (sameTeam) {
            if (
                (physicsA.flags & PhysicsFlags.noOwnTeamCollision) ||
                (physicsB.flags & PhysicsFlags.noOwnTeamCollision)
            ) {
                return false;
            }

            if (relationsA.owner !== relationsB.owner) {
                if (
                    (physicsA.flags & PhysicsFlags.onlySameOwnerCollision) ||
                    (physicsB.flags & PhysicsFlags.onlySameOwnerCollision)
                ) {
                    return false;
                }
            }
        }

        const positionA = objA.positionData.values;
        const positionB = objB.positionData.values;
        const hasCustomNarrow = objA.hasCustomNarrowPhase || objB.hasCustomNarrowPhase;
        const isARect = sidesA === 2;
        const isBRect = sidesB === 2;

        // Fast circle-circle rejection BEFORE virtual collision/phase checks for the 99% common case
        let circleOverlapConfirmed = false;
        if (!hasCustomNarrow && !isARect && !isBRect) {
            const dX = positionA.x - positionB.x;
            const dY = positionA.y - positionB.y;
            const rSum = physicsA.size + physicsB.size + gap;
            if (dX * dX + dY * dY > rSum * rSum) {
                const pair = EntityTags.isTank | EntityTags.isMob;
                if (((objA.entityTags | objB.entityTags) & pair) !== pair) return false;
                if (!ObjectEntity.sweptContact(objA, objB, dX, dY, rSum, sweep)) return false;
            }
            circleOverlapConfirmed = true;
        }

        // Entity-specific collision gates (e.g. hovering deployables only collide with projectiles; rockets pass through shapes)
        if (objA.hasCustomCollision && !objA.shouldCollideWith(objB)) return false;
        if (objB.hasCustomCollision && !objB.shouldCollideWith(objA)) return false;

        // Phase: enemy projectiles pass straight through phased targets
        if (!sameTeam) {
            if ((objB.isProjectileFlag && objA.isPhased()) || (objA.isProjectileFlag && objB.isPhased())) {
                return false;
            }
        }

        // Bases do not collide with shapes and arena entities (symmetric across objA/objB)
        if (
            (relationsB.team === objB.game.arena && (physicsA.flags & PhysicsFlags.isBase)) ||
            (relationsA.team === objA.game.arena && (physicsB.flags & PhysicsFlags.isBase))
        ) {
            return false;
        }

        if (circleOverlapConfirmed) {
            return true;
        }

        // Custom narrow-phase geometry (e.g. rotated OBB & circular Arc shields)
        if (objA.hasCustomNarrowPhase) {
            const customA = objA.customIsCollidingWith(objB, sweep);
            if (customA !== null) return customA;
        }
        if (objB.hasCustomNarrowPhase) {
            const customB = objB.customIsCollidingWith(objA, sweep);
            if (customB !== null) return customB;
        }

        if (isARect && isBRect) {
            // in Diep.io source code, rectangles do not support collisions with other rectangles
            // uncomment the following code to enable rect on rect collisions
            // TODO: Implement this properly for all rectangles
            return false;
        } else if (isARect && !isBRect) {
            // TODO: Check if this supports rotated rectangles properly
            const dX = util.constrain(positionB.x, positionA.x - physicsA.size / 2, positionA.x + physicsA.size / 2) - positionB.x;
            const dY = util.constrain(positionB.y, positionA.y - physicsA.width / 2, positionA.y + physicsA.width / 2) - positionB.y;

            return dX * dX + dY * dY <= physicsB.size * physicsB.size;
        } else if (isBRect && !isARect) {
            // TODO: Check if this supports rotated rectangles properly
            const dX = util.constrain(positionA.x, positionB.x - physicsB.size / 2, positionB.x + physicsB.size / 2) - positionA.x;
            const dY = util.constrain(positionA.y, positionB.y - physicsB.width / 2, positionB.y + physicsB.width / 2) - positionA.y;

            return dX * dX + dY * dY <= physicsA.size * physicsA.size;
        } else {
            const dX = positionA.x - positionB.x;
            const dY = positionA.y - positionB.y;
            const rSum = physicsA.size + physicsB.size;

            return dX * dX + dY * dY <= rSum * rSum;
        }
    }

    /** Calls the deletion animation, unless animate is set to false, in that case it instantly deletes. */
    public destroy(animate = true) {
        // Whoever keeps a reference may come after it has ended by itself
        if (!this.hash) return;
        if (!animate) {
            if (this.deletionAnimation) this.deletionAnimation = null;

            this.delete();
        } else if (!this.deletionAnimation) { // if we aren't already deleting
            this.deletionAnimation = new DeletionAnimation(this);
        }
    }

    /** Extends Entity.delete, but removes child from parent. */
    public delete() {
        if (!this.hash) return;
        if (this.isChild) {
            util.removeFast(this.rootParent.children, this.rootParent.children.indexOf(this))
        } else {
            for (const child of this.children) {
                child.isChild = false;
                child.delete();
            }

            this.children.length = 0;
        }
        
        if (this.physicsData.values.flags & PhysicsFlags.showsOnMap) {
            const globalEntities = this.game.entities.globalEntities;
            const id = this.id;

            if (globalEntities.includes(id)) {
                util.removeFast(globalEntities, globalEntities.indexOf(id));
            }
        }

        super.delete();
    }

    /**
     * DEPRECATED:
     * Please switch to calling `addVelocity()` instead.
     * 
     * > Applies acceleration to the object
     * @deprecated
     */
    public addAcceleration(angle: number, acceleration: number) {
        this.addVelocity(angle, acceleration);
    }

    /** Adds to the velocity of the object. */
    public addVelocity(angle: number, magnitude: number) {
        this.velocity.x += magnitude * Math.cos(angle);
        this.velocity.y += magnitude * Math.sin(angle);
    }

    /** Sets the velocity of the object. */
    public setVelocity(angle: number, magnitude: number) {
        this.velocity.x = magnitude * Math.cos(angle);
        this.velocity.y = magnitude * Math.sin(angle);
        this.contactKbX = 0;
        this.contactKbY = 0;
    }

    public clearContactKnockback(): void {
        this.contactKbX = 0;
        this.contactKbY = 0;
    }

    public addContactKnockback(vx: number, vy: number): void {
        this.contactKbX += vx;
        this.contactKbY += vy;
    }

    /** Removes velocity pointing into a surface whose outward normal is (nx, ny). */
    public cancelInwardVelocity(nx: number, ny: number, elasticity = 0): void {
        const turned = 1 + elasticity;
        const v = this.velocity;
        const normalSpeed = turned * Math.min(0, v.x * nx + v.y * ny);
        v.x -= normalSpeed * nx;
        v.y -= normalSpeed * ny;
        if (this.contactKbX !== 0 || this.contactKbY !== 0) {
            const kbInward = Math.min(0, this.contactKbX * nx + this.contactKbY * ny);
            if (kbInward < 0) {
                this.contactKbX -= kbInward * nx;
                this.contactKbY -= kbInward * ny;
            }
        }
    }

    /** Updates the acceleration. */
    public maintainVelocity(angle: number, maxSpeed: number) {
        // acceleration * 10 = max speed. this relationship is caused by friction
        this.addVelocity(angle, maxSpeed * 0.1);
    }

    protected travelFactor() { return 1; }

    /** Internal physics method used for calculating the current position of the object. */
    public applyPhysics() {
        const vx = this.velocity.x;
        const vy = this.velocity.y;
        const kx = this.contactKbX;
        const ky = this.contactKbY;
        const hasVel = vx * vx + vy * vy >= 0.0001;
        const hasKb = kx * kx + ky * ky >= 0.0001;
        if (!hasVel && !hasKb) {
            if (vx !== 0 || vy !== 0) {
                this.velocity.x = 0;
                this.velocity.y = 0;
            }
            if (kx !== 0 || ky !== 0) {
                this.contactKbX = 0;
                this.contactKbY = 0;
            }
            return;
        }

        let moveX = 0;
        let moveY = 0;
        if (hasVel) {
            const speed = this.travelFactor();
            moveX += vx * speed;
            moveY += vy * speed;
            // apply friction opposite of current velocity (equivalent to adding -0.1 * v)
            this.velocity.x = vx * 0.9;
            this.velocity.y = vy * 0.9;
        } else if (vx !== 0 || vy !== 0) {
            this.velocity.x = 0;
            this.velocity.y = 0;
        }
        if (hasKb) {
            moveX += kx;
            moveY += ky;
            const decay = EXPEDITION.contact.decay;
            this.contactKbX = kx * decay;
            this.contactKbY = ky * decay;
        } else if (kx !== 0 || ky !== 0) {
            this.contactKbX = 0;
            this.contactKbY = 0;
        }
        this.positionData.moveBy(moveX, moveY);
    }

    /** Both the initial collision pass and movement across a wall can hit a projectile. (nx, ny) points out of the wall, if known. */
    public onSolidWallContact(wallTeam: Entity | null, _nx = 0, _ny = 0): void {
        if (this.isProjectileFlag && this.relationsData.values.team !== wallTeam) {
            this.setVelocity(0, 0);
            this.destroy(true);
        }
    }

    /** Applies knockback after hitting `entity` */

    protected receiveKnockback(entity: ObjectEntity) {
        if (entity.physicsData.values.flags & PhysicsFlags.isSolidWall) {
            if (!(this.positionData.values.flags & PositionFlags.canMoveThroughWalls)) this.onSolidWallContact(entity.relationsData.values.team);
            return;
        }

        let kbMagnitude = this.physicsData.values.absorbtionFactor * entity.physicsData.values.pushFactor;
        let kbAngle: number;
        let diffY = this.positionData.values.y - entity.positionData.values.y;
        let diffX = this.positionData.values.x - entity.positionData.values.x;
        // Prevents drone stacking etc
        if (diffX === 0 && diffY === 0) kbAngle = Math.random() * util.PI2;
        else kbAngle = Math.atan2(diffY, diffX);

        if ((entity.physicsData.values.flags & PhysicsFlags.isBase) && !(this.positionData.values.flags & PositionFlags.canMoveThroughWalls)) {
            kbMagnitude /= 0.3;
        }
        if (entity.physicsData.values.sides === 2) {
            if (this.positionData.values.flags & PositionFlags.canMoveThroughWalls) {
                kbMagnitude = 0;
            } else {
                const relA = Math.cos(kbAngle + entity.positionData.values.angle) / entity.physicsData.values.size;
                const relB = Math.sin(kbAngle + entity.positionData.values.angle) / entity.physicsData.values.width;
                if (Math.abs(relA) <= Math.abs(relB)) {
                    if (relB < 0) {
                        this.addVelocity(Math.PI * 3 / 2, kbMagnitude);
                    } else {
                        this.addVelocity(Math.PI * 1 / 2, kbMagnitude);
                    }
                } else {
                    if (relA < 0) {
                        this.addVelocity(Math.PI, kbMagnitude);
                    } else {
                        this.addVelocity(0, kbMagnitude);
                    }
                }
            }
        } else {
            this.addVelocity(kbAngle, kbMagnitude);
        }
    }

    /** Sets the parent in align with everything else. */
    public setParent(parent: ObjectEntity) {
        this.relationsData.parent = parent;
        this.rootParent = parent.rootParent;
        this.rootParent.children.push(this);

        this.isChild = true;
        this.isPhysical = false;
    }

    /** Returns the true world angle (accounting for parent hierarchy and absoluteRotation). */
    public getWorldAngle(): number {
        const localAngle = this.positionData.values.angle;
        if (this.positionData.values.flags & PositionFlags.absoluteRotation) return localAngle;
        const parent = this.relationsData.values.parent;
        if (!ObjectEntity.isObject(parent)) return localAngle;
        return parent.getWorldAngle() + localAngle;
    }

    /** Returns the true world position (even for objects who have parents). */
    public getWorldPosition(): Vector {
        const lx = this.positionData.values.x;
        const ly = this.positionData.values.y;
        const parent = this.relationsData.values.parent;
        if (!ObjectEntity.isObject(parent)) {
            return new Vector(lx, ly);
        }
        const parentPos = parent.getWorldPosition();
        const parentAngle = parent.getWorldAngle();
        const cos = Math.cos(parentAngle);
        const sin = Math.sin(parentAngle);
        return new Vector(
            parentPos.x + lx * cos - ly * sin,
            parentPos.y + lx * sin + ly * cos
        );
    }
    
    public setGlobalEntity() {
        this.physicsData.flags |= PhysicsFlags.showsOnMap;
        
        this.game.entities.globalEntities.push(this.id);
    }

    /** Keeps the object within the arena bounds. */
    protected keepInArena() {
        const arena = this.game.arena.arenaData;
        const padding = this.game.arena.ARENA_PADDING;

        if (this.positionData.values.x < arena.values.leftX - padding) {
            this.positionData.x = arena.values.leftX - padding;
        } else if (this.positionData.values.x > arena.values.rightX + padding) {
            this.positionData.x = arena.values.rightX + padding;
        }
        
        if (this.positionData.values.y < arena.values.topY - padding) {
            this.positionData.y = arena.values.topY - padding;
        } else if (this.positionData.values.y > arena.values.bottomY + padding) {
            this.positionData.y = arena.values.bottomY + padding;
        }
    }

    public scale(value: number) {
        this.scaleFactor *= value;

        this.physicsData.size *= value;
        this.physicsData.width *= value;

        if (this.isChild) {
            this.positionData.x *= value;
            this.positionData.y *= value;
        }
        
        for (const entity of this.children) {
            entity.scale(value);
        }
    }

    public tick(tick: number) {
        if (this.deletionAnimation !== null) this.deletionAnimation.tick();

        const children = this.children;
        const childLen = children.length;
        if (childLen > 0) {
            for (let i = 0; i < childLen; ++i) children[i].tick(tick);
        }

        // Keep things in the arena
        if (
            this.isPhysical &&
            !(this.physicsData.values.flags & PhysicsFlags.canEscapeArena)
        ) {
            this.keepInArena();
        }
    }
}
