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

import LivingEntity from "../../Live";
import Barrel from "../Barrel";

import { EntityTags, HealthFlags, PositionFlags, PhysicsFlags, Stat, StyleFlags } from "../../../Const/Enums";
import { TankDefinition } from "../../../Const/TankDefinitions";
import { BarrelBase } from "../TankBody";
import { EntityStateFlags } from "../../../Native/Entity";

/**
 * The bullet class represents the bullet entity in diep.
 */
export default class Bullet extends LivingEntity {
    private static nextMeterShotId = 1;
    /** Index in owner's `loadout.weapons` for Sandbox DamageMeter attribution (-1 if unassociated). */
    public readonly weaponIndex: number;
    /** Unique emitted shot ID shared with child bullets (minion/rocket/skimmer) for DamageMeter hit-rate dedup. */
    public readonly meterShotId: number;
    /** The barrel that the bullet is being shot from. */
    protected barrelEntity: Barrel;
    /** The tick this entity was created in. */
    protected spawnTick = 0;
    /** Speed the bullet will accelerate at. */
    protected baseAccel = 0;
    /** Starting velocity of the bullet. */
    protected baseSpeed = 0;
    /** Percent of accel applied when dying. */
    public deathAccelFactor = 0.5;
    /** Life length in ticks before the bullet dies. */
    protected lifeLength = 0;
    private muzzleX = 0;
    private muzzleY = 0;
    private shotBonus = 0;
    private piercedId = -1;

    public applyTalents(t: NonNullable<LivingEntity["talents"]>, bonus: number) {
        this.talents = t;
        this.shotBonus = bonus;
        this.muzzleX = this.positionData.values.x;
        this.muzzleY = this.positionData.values.y;
        this.lifeLength *= 1 + (t.range?.lifetime ?? 0) / 100;
        this.physicsData.values.size *= 1 + (t.heavy?.size ?? 0) / 100;
        this.physicsData.values.pushFactor *= 1 + (t.impact?.push ?? 0) / 100;
        const speed = 1 + ((t.brawler?.velocity ?? 0) + (t.feather?.velocity ?? 0)) / 100;
        this.baseAccel *= speed;
        this.baseSpeed *= speed;
        this.healthData.values.maxHealth *= 1 + ((t.feather?.penetration ?? 0) + (t.pierce?.penetration ?? 0)) / 100;
        this.healthData.values.health = this.healthData.values.maxHealth;
        this.damagePerTick *= 1 + (t.pierce?.damage ?? 0) / 100;
    }

    public override projectileBonus(target?: LivingEntity): number {
        const t = this.talents;
        if (!t) return 0;
        let bonus = this.shotBonus + (t.balance?.damage ?? 0) + (t.brawler?.damage ?? 0);
        if (t.pointBlank && Math.hypot(this.positionData.values.x - this.muzzleX,
            this.positionData.values.y - this.muzzleY) <= t.pointBlank.range) bonus += t.pointBlank.damage;
        if (t.breaker && (!target || target.getForcefieldReduction() > 0)) bonus += t.breaker.damage;
        if (t.through && this.piercedId >= 0 && this.piercedId !== target?.id) bonus += t.through.damage;
        if (target) {
            const hp = target.healthData.values;
            if (t.initiative && hp.health > hp.maxHealth * t.initiative.above / 100) bonus += t.initiative.damage;
            if (t.finish && hp.health < hp.maxHealth * t.finish.below / 100) bonus += t.finish.damage;
        }
        return bonus / 100;
    }
    /** Angle the projectile is shot at. */
    protected movementAngle = 0;
    /** Definition of the tank (if existant) shooting the bullet. */
    protected tankDefinition: TankDefinition | null = null;
    /** Whether or not to use .shootAngle or .position.angle. */
    protected usePosAngle = false;
    /** The tank who shot the bullet. */
    protected tank: BarrelBase;
    /** Frost Cannon freeze buildup per enemy tank hit (0 for normal bullets). */
    private readonly freezePerHit: number;
    /** Venom Sprayer poison ratio relative to Step-1 post-attack direct damage (0 for normal bullets). */
    private readonly poisonDamageRatio: number;
    /** Venom Sprayer poison duration in seconds. */
    private readonly poisonDurationSec: number;
    /** Lazily allocated per-bullet dedup set so a penetrating Frost bullet applies freeze at most once per target. */
    private frostHitVictimIds: Set<number> | null = null;
    /** Unique merge key so a penetrating Venom bullet merges multi-tick hits on one target into a single stack. */
    private readonly poisonMergeKey: string;

    /** Cached maintainVelocity trig components so straight bullets skip Math.cos/sin every tick. */
    private cachedAccelAngle = Number.NaN;
    private cachedAccelX = 0;
    private cachedAccelY = 0;

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number) {
        super(barrel.game);

        this.tank = tank;
        this.countProjectile(tank.cameraEntity);
        if (barrel.definition.weaponIndex !== undefined && barrel.definition.weaponIndex >= 0) {
            this.weaponIndex = barrel.definition.weaponIndex;
            this.meterShotId = Bullet.nextMeterShotId++;
        } else if (tank instanceof Bullet) {
            this.weaponIndex = tank.weaponIndex;
            this.meterShotId = tank.meterShotId;
        } else {
            this.weaponIndex = -1;
            this.meterShotId = 0;
        }
        
        this.tankDefinition = tankDefinition;

        this.movementAngle = shootAngle;
        this.barrelEntity = barrel;
        this.spawnTick = barrel.game.tick;

        this.relationsData.values.owner = tank;

        tank.rootParent.styleData.zIndex = barrel.game.entities.zIndex++;

        const bulletDefinition = barrel.definition.bullet;
        this.reflectsOffMirror = bulletDefinition.type === "bullet";
        this.isProjectileFlag = true;
        this.freezePerHit = bulletDefinition.freezePerHit ?? 0;
        this.poisonDamageRatio = bulletDefinition.poisonDamageRatio ?? 0;
        this.poisonDurationSec = bulletDefinition.poisonDurationSec ?? 3;
        this.poisonMergeKey = this.poisonDamageRatio > 0 ? `bullet:${this.id}:${this.hash}` : "";
        const scaleFactor = tank.scaleFactor;
        const statLevels = tank.cameraEntity.cameraData?.values.statLevels.values;

        this.relationsData.values.team = tank.rootParent.relationsData.values.team;
        this.relationsData.values.owner = tank;

        this.physicsData.values.sides = 1;
        this.physicsData.values.flags |= PhysicsFlags.noOwnTeamCollision | PhysicsFlags.canEscapeArena;
        if (tank.positionData.values.flags & PositionFlags.canMoveThroughWalls) this.positionData.values.flags |= PositionFlags.canMoveThroughWalls
        this.physicsData.values.size = (barrel.physicsData.values.width / 2) * bulletDefinition.sizeRatio;
        this.styleData.values.color = tank.rootParent.styleData.values.color;
        this.styleData.values.flags |= StyleFlags.hasNoDmgIndicator;
        this.healthData.values.flags = HealthFlags.hiddenHealthbar;

        const bulletDamage = statLevels ? statLevels[Stat.BulletDamage] : 0;
        const bulletPenetration = statLevels ? statLevels[Stat.BulletPenetration] : 0;

        this.physicsData.values.absorbtionFactor = bulletDefinition.absorbtionFactor;
        this.physicsData.values.pushFactor = ((7 / 3) + bulletDamage) * bulletDefinition.damage * bulletDefinition.absorbtionFactor;

        this.baseAccel = barrel.bulletAccel;
        this.baseSpeed = barrel.bulletAccel + 30 - Math.random() * bulletDefinition.scatterRate;

        this.healthData.values.health = this.healthData.values.maxHealth = (1.5 * bulletPenetration + 2) * bulletDefinition.health;
        this.damagePerTick = (7 + bulletDamage * 3) * bulletDefinition.damage;
        this.minDamageMultiplier = 0.25;
        this.maxDamageMultiplier = 1;
		
        this.lifeLength = bulletDefinition.lifeLength * 75;

        const {x, y} = tank.getWorldPosition();
        const barrelAngle = tank.getWorldAngle() + barrel.definition.angle;
        const muzzleAlong = barrel.physicsData.values.size + (barrel.definition.distance || 0) * scaleFactor;
        const muzzlePerp = barrel.definition.offset * scaleFactor;

        this.positionData.values.x = x + Math.cos(barrelAngle) * muzzleAlong - Math.sin(barrelAngle) * muzzlePerp;
        this.positionData.values.y = y + Math.sin(barrelAngle) * muzzleAlong + Math.cos(barrelAngle) * muzzlePerp;
        this.positionData.values.angle = shootAngle;
    }

    /** Extends LivingEntity.onKill - passes kill to the owner. */
    public onKill(killedEntity: LivingEntity, weapon: LivingEntity) {
        (this.tank as unknown as LivingEntity)?.onKill?.(killedEntity, weapon);
    }

    public override isProjectile(): boolean {
        return true;
    }

    public override isWeaponProjectile(): boolean {
        return true;
    }

    public override getMeterWeaponIndex(): number {
        return this.weaponIndex;
    }

    public override getMeterShotId(): number {
        return this.meterShotId;
    }

    public override onCollisionHit(victim: LivingEntity, _damageDealt: number, postAttackDamage: number): void {
        if (this.talents?.through && this.piercedId < 0 && !victim.isWeaponProjectile()) this.piercedId = victim.id;
        if (this.freezePerHit <= 0 && this.poisonDamageRatio <= 0) return;
        // Frost & Venom status effects apply strictly to opposing player tanks & Sandbox TargetDummies (never decoys, deployables, drones, shields, or shapes)
        if (!victim.isTankLikeTarget()) return;
        if (victim.healthData.values.health <= 0.0001) return;
        if (this.relationsData.values.team && victim.relationsData.values.team === this.relationsData.values.team) return;

        if (this.freezePerHit > 0) {
            if (!this.frostHitVictimIds) this.frostHitVictimIds = new Set();
            if (!this.frostHitVictimIds.has(victim.id)) {
                this.frostHitVictimIds.add(victim.id);
                victim.applyEffect("freeze", { amount: this.freezePerHit });
            }
        }

        if (this.poisonDamageRatio > 0 && postAttackDamage > 0) {
            victim.applyEffect("poison", {
                amount: postAttackDamage * this.poisonDamageRatio,
                durationSec: this.poisonDurationSec,
                sourceActor: this.toCombatActorRef(),
                isWeapon: true,
                isSkill: false,
                weaponIndex: this.weaponIndex,
                mergeKey: this.poisonMergeKey,
            });
        }
    }

    /** Polymorphic fast-path physics for projectiles (avoids 15-class megamorphic LivingEntity.applyPhysics IC). */
    public override applyPhysics() {
        if (this._effects !== null) {
            super.applyPhysics();
            return;
        }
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
        super.tick(tick);

        if (tick === this.spawnTick + 1) {
            this.addVelocity(this.movementAngle, this.baseSpeed);
        } else {
            const angle = this.usePosAngle ? this.positionData.values.angle : this.movementAngle;
            if (angle !== this.cachedAccelAngle) {
                this.cachedAccelAngle = angle;
                const mag = this.baseAccel * 0.1;
                this.cachedAccelX = Math.cos(angle) * mag;
                this.cachedAccelY = Math.sin(angle) * mag;
            }
            this.velocity.x += this.cachedAccelX;
            this.velocity.y += this.cachedAccelY;
        }

        if (tick - this.spawnTick >= this.lifeLength) this.destroy(true);
        // TODO(ABC):
        // This code will be reimplemented in the update that allows for easy camera entity switches
        if ((this.relationsData.values.team?.entityState || 0) & EntityStateFlags.needsDelete) this.relationsData.values.team = null
    }
}
