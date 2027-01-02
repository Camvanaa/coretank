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

import { basePenetration, fullHits } from "../../../../../shared/src/loadout/stats";
import { weaponAffinity } from "../../../../../shared/src/catalog/affinities";
import type { Rarity } from "../../../../../shared/src/catalog/rarity";
import { expedition, pvp } from "../../../../../shared/src/catalog/multipliers";
import { computeSettledDamage, type DamageSettlementResult, type HitKind } from "../../../coretank/damage";
import {
    computeHitReactionSplits,
    elementalVulnerabilityFactor,
    evaluateElementHit,
    hasActiveDendroCores,
    isPveCombatTarget,
    playerElementDamageFactor,
    playerElementResistanceFactor,
    rollPhysicalCrit,
    settleElementEvents,
    triggerDendroCoresOnSegment,
} from "../../../coretank/elementCombat";
import { SHIELD_REFERENCE_BODY_DAMAGE } from "../../../coretank/shields/absorption";
import LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import Barrel from "../Barrel";

import { EntityTags, HealthFlags, PositionFlags, PhysicsFlags, Stat, StyleFlags } from "../../../Const/Enums";
import type { projectileId, TankDefinition } from "../../../Const/TankDefinitions";
import { BarrelBase } from "../TankBody";
import { Entity, EntityStateFlags } from "../../../Native/Entity";
import type { FlyingShotRuntime } from "../../../coretank/program/flying";
import type { Origin } from "../../../coretank/program/types";

/** The shots of mounted barrels that a Crystal Cluster breaks up: whatever only flies and hits. */
const REFRACTED: ReadonlySet<projectileId> = new Set<projectileId>(["bullet", "ricochet", "snowball", "rocket"]);

/**
 * The bullet class represents the bullet entity in diep.
 */
export default class Bullet extends LivingEntity {
    private static nextMeterShotId = 1;
    /** Index in owner's `loadout.weapons` for Sandbox DamageMeter attribution (-1 if unassociated). */
    public readonly weaponIndex: number;
    /** WeaponId in owner's `loadout.weapons` for elemental affinity resolution (null for legacy/unmounted shots). */
    public readonly weaponId: string | null;
    protected readonly rarity: Rarity;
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
    private windRange?: number;

    public applyTalents(t: NonNullable<LivingEntity["talents"]>, lifeFactor = 1) {
        this.talents = t;
        this.lifeLength *= (1 + (t.range?.lifetime ?? 0) / 100) * lifeFactor;
    }

    public override isSummonDamageSource(): boolean {
        return this.isDrone() || (this.tank as unknown as { isDrone?(): boolean }).isDrone?.() === true;
    }

    public override projectileBonus(target?: LivingEntity): number {
        const breaker = this.talents?.breaker;
        return breaker && (!target || target.getForcefieldReduction() > 0) ? breaker.damage / 100 : 0;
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
    private freezePerHit: number;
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
    /** Cached fire/lightning element for zero-cost swept Dendro Core checks on non-trigger projectiles. */
    private coreTriggerElement: "fire" | "lightning" | null;
    private electrified = false;
    public prevX = 0;
    public prevY = 0;
    private readonly isPlayerSource: boolean;
    private readonly spawnPierce: number;
    private readonly spawnElementalDamageBonus: number;
    private readonly spawnCritLevel: number;
    /** Multiple of `damagePerTick` on mobs and dummies (`mobHit`). */
    private readonly mobDamage: number = 1;
    /** How many more of them that survive it a single-hit shot can strike, or 0 for a shot that wears off by touch. */
    private mobTargets = 0;
    private struckMobs: Set<ObjectEntity> | null = null;
    private elemPrevX = 0;
    private elemPrevY = 0;
    private elemPrevTick = -1;
    /** Program shot runtime attached only to programmable-barrel projectiles (null for normal bullets). */
    public program: FlyingShotRuntime | null = null;
    /** Fast gate checked in tick() so plain bullets and effectless program shots skip program tick hooks. */
    public hasProgramTick = false;
    /** Set when a checkpoint dome stops this projectile so payloads and blasts do not cross the dome boundary. */
    public domeStopped = false;
    /** True when constructed at an explicit origin (e.g. a payload release), skipping tank-to-muzzle checks. */
    protected readonly customOrigin: boolean;

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number, origin?: Origin) {
        super(barrel.game);

        this.tank = tank;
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
        const rootTank = tank.rootParent as { entityTags?: number; loadout?: { weapons?: { kind: string }[] } | null };
        const defWeaponId = barrel.definition.bullet.weaponId;
        if (defWeaponId) {
            this.weaponId = defWeaponId;
        } else if (this.weaponIndex >= 0 && rootTank && ((rootTank.entityTags ?? 0) & EntityTags.isTank) !== 0 && rootTank.loadout?.weapons?.[this.weaponIndex]) {
            this.weaponId = rootTank.loadout.weapons[this.weaponIndex].kind;
        } else if (tank instanceof Bullet) {
            this.weaponId = tank.weaponId;
        } else {
            this.weaponId = null;
        }
        const coreEl = this.weaponId ? weaponAffinity(this.weaponId).element : null;
        this.coreTriggerElement = coreEl === "fire" || coreEl === "lightning" ? coreEl : null;
        const rootLiving = LivingEntity.isLive(tank.rootParent) ? tank.rootParent : null;
        this.isPlayerSource = Boolean(rootLiving && rootLiving.isPlayerCombatSource());
        this.spawnPierce = rootLiving ? rootLiving.getElementalPierce() : 0;
        this.spawnElementalDamageBonus = rootLiving ? rootLiving.getElementalDamageBonus() : 0;
        this.spawnCritLevel = rootLiving ? rootLiving.getCritLevel() : 0;
        
        this.tankDefinition = tankDefinition;

        this.movementAngle = shootAngle;
        this.barrelEntity = barrel;
        this.spawnTick = barrel.game.tick;
        if (barrel.emitterKey !== undefined || (tank instanceof Bullet && tank.isProgramShot)) {
            this.game.entities.markProgramShot(this);
        }

        this.relationsData.values.owner = tank;

        tank.rootParent.styleData.zIndex = barrel.game.entities.zIndex++;

        const bulletDefinition = barrel.definition.bullet;
        this.rarity = bulletDefinition.rarity ?? (tank instanceof Bullet ? tank.rarity : 0);
        this.weaponRarity = this.rarity;
        if (this.game.arena?.playerDamage) this.combatScale = { weapon: this.rarity, camera: tank.cameraEntity };
        const mode = this.game.arena?.multipliers ?? pvp;
        if (mode === expedition && (this.isDrone() || bulletDefinition.type === "harpoon")) {
            this.trackForTravel(tank.cameraEntity);
        }
        if (bulletDefinition.mobHit && mode === expedition) {
            this.mobDamage = bulletDefinition.mobHit.damage[this.rarity] ?? 1;
            this.mobTargets = bulletDefinition.mobHit.targets ?? 0;
        }
        this.reflectsOffMirror = bulletDefinition.type === "bullet";
        if (barrel.definition.weaponIndex !== undefined && REFRACTED.has(bulletDefinition.type)) this.refraction = "once";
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
        this.styleData.values.flags |= StyleFlags.hasNoDmgIndicator | (barrel.definition.look ?? 0);
        this.healthData.values.flags = HealthFlags.hiddenHealthbar;

        const bulletDamage = statLevels ? statLevels[Stat.BulletDamage] : 0;

        this.physicsData.values.absorbtionFactor = bulletDefinition.absorbtionFactor;
        this.physicsData.values.pushFactor = ((7 / 3) + bulletDamage) * (bulletDefinition.push ?? bulletDefinition.damage) * bulletDefinition.absorbtionFactor;

        this.baseAccel = barrel.bulletAccel;
        this.baseSpeed = barrel.bulletAccel + 30 - Math.random() * bulletDefinition.scatterRate;

        this.healthData.values.health = this.healthData.values.maxHealth = (statLevels ? basePenetration(statLevels[Stat.BulletPenetration]) : 2) * bulletDefinition.health * mode.penetration[this.rarity];
        this.damagePerTick = (7 + bulletDamage * 3) * bulletDefinition.damage * mode.damage[this.rarity];
        this.minDamageMultiplier = 0.25;
        this.maxDamageMultiplier = 1;
		
        this.lifeLength = bulletDefinition.lifeLength * 75;

        this.customOrigin = origin !== undefined;
        if (origin) {
            this.positionData.values.x = origin.x;
            this.positionData.values.y = origin.y;
        } else {
            const {x, y} = tank.getWorldPosition();
            const barrelAngle = tank.getWorldAngle() + barrel.definition.angle;
            const muzzleAlong = barrel.physicsData.values.size + (barrel.definition.distance || 0) * scaleFactor;
            const muzzlePerp = barrel.definition.offset * scaleFactor;

            this.positionData.values.x = x + Math.cos(barrelAngle) * muzzleAlong - Math.sin(barrelAngle) * muzzlePerp;
            this.positionData.values.y = y + Math.sin(barrelAngle) * muzzleAlong + Math.cos(barrelAngle) * muzzlePerp;
        }
        this.positionData.values.angle = shootAngle;
        this.prevX = this.positionData.values.x;
        this.prevY = this.positionData.values.y;
    }

    public getMovementAngle(): number {
        return this.movementAngle;
    }

    public setMovementAngle(angle: number): void {
        this.movementAngle = angle;
        this.positionData.angle = angle;
    }

    public getBaseAccel(): number {
        return this.baseAccel;
    }

    public getBaseSpeed(): number {
        return this.baseSpeed;
    }

    /** Transfer the remaining neutral-body damage, even if the two shots have different penetration. */
    public absorbDamage(threat: number) {
        const hp = this.healthData.values.health;
        if (hp > 0) this.damagePerTick += threat * SHIELD_REFERENCE_BODY_DAMAGE / hp;
    }

    public canBeAbsorbed() {
        if (this.program) return this.program.shape === "flight" || this.program.shape === "lob";
        const type = this.barrelEntity.definition.bullet.type;
        return type !== "trap" && type !== "mine" && type !== "anchor" && type !== "blade" && type !== "wind";
    }

    /** Only guided shots wrap their movement. Keep the native kick, thrust and friction independent of the path. */
    public guideFlight(steer: (speed: number) => void): void {
        const move = this.applyPhysics;
        this.applyPhysics = () => {
            const speed = this.velocity.magnitude;
            if (!speed || this.deletionAnimation) return move.call(this);
            steer(speed);
            if (!this.hash || this.deletionAnimation) return;
            move.call(this);
            if (!this.hash || this.deletionAnimation) return;
            if (this.velocity.x || this.velocity.y) this.velocity.magnitude = speed * .9;
            else this.setVelocity(this.movementAngle, speed * .9);
        };
    }

    /** Ranged shots must keep spending their normal range even when their carrier sets their position. */
    public declare orbiting?: "copy" | "secondary";

    public leaveOrbit(): void {
        this.orbiting = undefined;
        this.setVelocity(this.movementAngle, this.game.tick === this.spawnTick ? 0 : this.baseAccel);
    }

    public getLifeLength(): number {
        return this.lifeLength;
    }

    public setLifeLength(ticks: number): void {
        this.lifeLength = ticks;
    }

    /** Scale the non-accel launch kick part of baseSpeed when a ShotGroup speed multiplier is not 1. */
    public applyProgramSpeed(speedMul: number): void {
        if (speedMul === 1) return;
        const kick = this.baseSpeed - this.baseAccel;
        if (kick !== 0) this.baseSpeed = Math.max(0, this.baseAccel + kick * speedMul);
    }

    /** Apply ShotGroup lifetime addition (server ticks) or override. Overridden by range-based shots. */
    public applyProgramLifetime(addTicks: number, setTicks: number | null): void {
        if (this.lifeLength === Infinity) return;
        if (setTicks !== null) this.lifeLength = Math.max(1, setTicks);
        else if (addTicks !== 0) this.lifeLength = Math.max(1, this.lifeLength + addTicks);
    }

    public attachProgram(shot: FlyingShotRuntime): void {
        this.program = shot;
        if (shot.bounces > 0) this.elasticity = 1;
        shot.syncTickFlag();
    }

    public tryProgramBounce(nx: number, ny: number): boolean {
        return this.program !== null && this.program.onWallContact(nx, ny);
    }

    public notifyProgramBounce(nx: number, ny: number): void {
        this.program?.onNativeBounce(nx, ny);
    }

    public override onSolidWallContact(wallTeam: Entity | null, nx = 0, ny = 0): void {
        if (this.program !== null && this.relationsData.values.team !== wallTeam && this.program.onWallContact(nx, ny)) {
            return;
        }
        super.onSolidWallContact(wallTeam, nx, ny);
    }

    public override destroy(animate = true): void {
        if (this.program !== null) this.program.onEnd();
        super.destroy(animate);
    }

    public override delete(): void {
        if (this.program !== null) this.program.onEnd();
        super.delete();
    }

    /** Extends LivingEntity.onKill - passes kill to the owner. */
    public onKill(killedEntity: LivingEntity, weapon: LivingEntity) {
        (this.tank as unknown as LivingEntity)?.onKill?.(killedEntity, weapon);
    }

    public override bend(angle: number) {
        super.bend(angle);
        this.movementAngle += angle;
        this.positionData.angle += angle;
    }

    /** Leaves it a share of its damage. */
    protected weaken(share: number) {
        this.damagePerTick *= share;
        this.freezePerHit *= share;
    }

    /** Takes over what a shot of the same kind has become on its way so far. */
    protected inherit(from: this) {
        this.inheritWind(from);
        this.windRange = from.windRange;
        this.damagePerTick = from.damagePerTick;
        this.freezePerHit = from.freezePerHit;
        this.spawnTick = from.spawnTick;
        this.lifeLength = from.lifeLength;
        this.talents = from.talents;
        this.healthData.values.maxHealth = from.healthData.values.maxHealth;
        this.healthData.values.health = from.healthData.values.health;
        this.physicsData.values.size = from.physicsData.values.size;
        this.mobTargets = from.mobTargets;
        this.prevX = from.prevX;
        this.prevY = from.prevY;
        if (from.electrified) {
            this.electrified = true;
            this.coreTriggerElement = "lightning";
            this.styleData.flags |= StyleFlags.isElectrified;
        }
    }

    public electrifyShot(): boolean {
        if (this.electrified || !this.isPhysical || this.physicsData.values.sides <= 0 || this.isDrone()) return false;
        const wid = this.getElementWeaponId();
        if (!wid) return false;
        const aff = weaponAffinity(wid);
        if (aff.element !== null || aff.group === "aux") return false;
        this.electrified = true;
        this.coreTriggerElement = "lightning";
        this.elemPrevX = this.positionData.values.x;
        this.elemPrevY = this.positionData.values.y;
        this.elemPrevTick = this.game.tick;
        this.styleData.flags |= StyleFlags.isElectrified;
        return true;
    }

    protected refractedPiece(angle: number): Bullet | null {
        const Kind = this.constructor as new (barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number) => Bullet;
        return new Kind(this.barrelEntity, this.tank, this.tankDefinition, angle);
    }

    public override refract(angle: number, share: number): Bullet[] {
        this.refraction = "done";
        const { tank, movementAngle, velocity: { x: vx, y: vy } } = this, { x, y } = this.positionData.values;
        // Without its tank there is nothing to make more shots from
        if (!Entity.exists(tank) || !Entity.exists(tank.rootParent)) return [];
        this.weaken(share);
        const pieces: Bullet[] = [];
        for (const off of [-angle, angle]) {
            const piece = this.refractedPiece(movementAngle + off);
            if (!piece) continue;
            const cos = Math.cos(off), sin = Math.sin(off);
            piece.inherit(this);
            piece.refraction = "done";
            piece.positionData.values.x = x;
            piece.positionData.values.y = y;
            piece.velocity.set({ x: vx * cos - vy * sin, y: vx * sin + vy * cos });
            this.program?.guideFragment?.(piece);
            pieces.push(piece);
        }
        return pieces;
    }

    public override isProjectile(): boolean {
        return true;
    }

    protected override extendFlight(range: number, speed: number) {
        const elapsed = Math.max(0, this.game.tick - this.spawnTick - 1);
        const type = this.barrelEntity.definition.bullet.type;
        if (type === "bullet" || type === "ricochet" || type === "snowball" || type === "bolt") {
            // The initial kick decays by .9 per step. Account for it before stretching the distance still to fly.
            const v = this.velocity.magnitude, cruise = this.baseAccel;
            const steps = Math.max(0, Math.ceil(this.lifeLength) - Math.max(1, elapsed));
            const first = elapsed ? v : .9 * v + this.baseSpeed;
            this.windRange = range * ((elapsed ? 0 : v) + steps * cruise + (first - cruise) * (1 - .9 ** steps) / .1);
        }
        this.lifeLength = elapsed + Math.max(0, this.lifeLength - elapsed) * range / speed;
    }

    public override isWeaponProjectile(): boolean {
        return true;
    }

    public get chargesCapacitors() {
        const { capacitor, wind } = this.barrelEntity.definition.bullet;
        return !capacitor && !wind;
    }

    public override getMeterWeaponIndex(): number {
        return this.weaponIndex;
    }

    public override getMeterShotId(): number {
        return this.meterShotId;
    }

    public override getElementWeaponId(): string | null {
        return this.electrified ? "wiregun:shot" : this.weaponId;
    }

    public override getElementRarity(): number {
        return this.rarity;
    }

    public override isPlayerCombatSource(): boolean {
        return this.isPlayerSource;
    }

    public override getElementalPierce(): number {
        const root = this.tank?.rootParent;
        return LivingEntity.isLive(root) && root.hash !== 0 ? root.getElementalPierce() : this.spawnPierce;
    }

    public override getElementalDamageBonus(): number {
        const root = this.tank?.rootParent;
        return LivingEntity.isLive(root) && root.hash !== 0 ? root.getElementalDamageBonus() : this.spawnElementalDamageBonus;
    }

    public override getCritLevel(): number {
        const root = this.tank?.rootParent;
        return LivingEntity.isLive(root) && root.hash !== 0 ? root.getCritLevel() : this.spawnCritLevel;
    }

    public override getBonusCritChance(target?: LivingEntity): number {
        const root = this.tank?.rootParent;
        let bonus = LivingEntity.isLive(root) && root.hash !== 0 ? root.getBonusCritChance(target) : 0;
        if (this.program !== null) bonus += this.program.bonusCritPct(target) / 100;
        return bonus;
    }

    public override allowsOvercrit(): boolean {
        return this.program !== null;
    }

    public override onCollisionHit(victim: LivingEntity, damageDealt: number, postAttackDamage: number): void {
        if (
            this.program !== null &&
            !victim.isShield() &&
            (!victim.isProjectile() || victim.isDrone()) &&
            (!this.relationsData.values.team || victim.relationsData.values.team !== this.relationsData.values.team)
        ) {
            this.program.onHit(victim, damageDealt);
        }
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
            const elemWid = this.getElementWeaponId();
            victim.applyEffect("poison", {
                amount: postAttackDamage * this.poisonDamageRatio,
                durationSec: this.poisonDurationSec,
                sourceActor: this.toCombatActorRef(),
                isWeapon: true,
                isSkill: false,
                weaponIndex: this.weaponIndex,
                mergeKey: this.poisonMergeKey,
                damageElement: elemWid ? weaponAffinity(elemWid).element : null,
                elementalPierce: this.getElementalPierce(),
                elementalDamageBonus: this.getElementalDamageBonus(),
            });
        }
    }

    public override getCollisionDamageAgainst(other: LivingEntity): number {
        return this.mobDamage !== 1 && isPveCombatTarget(other) ? this.damagePerTick * this.mobDamage : this.damagePerTick;
    }

    public override shouldCollideWith(other: ObjectEntity): boolean {
        return !this.struckMobs?.has(other) && super.shouldCollideWith(other);
    }

    public override tryCustomImpact(other: LivingEntity): boolean {
        if (this.mobTargets <= 0 || !isPveCombatTarget(other)) return false;
        if (this.deletionAnimation || this.struckMobs?.has(other)) return true;
        (this.struckMobs ??= new Set()).add(other);
        this.hasCustomCollision = true;
        this.strike(other, this.mobDamage, 0);
        let { health } = this.healthData.values;
        if (other.healthData.values.health <= 0.0001) {
            // A kill costs one touch, so that a strong shot still flies on through weak mobs
            health -= other.getCollisionDamageAgainst(this);
        } else {
            const moving = this.velocity.x !== 0 || this.velocity.y !== 0;
            other.onCollisionHit(this, 0);
            // A Thicket or an Ice Pillar holds a shot where it hit
            const held = moving && this.velocity.x === 0 && this.velocity.y === 0;
            if (--this.mobTargets <= 0 || held) health = 0;
        }
        this.healthData.health = Math.max(0, health);
        if (health <= 0) this.destroy();
        return true;
    }

    protected strikeDamage(target: LivingEntity, share: number, strength: number) {
        const factor = this.damageFactor(target);
        // A shot wears off sooner on a unit whose touch does more damage
        const touches = strength * this.damageFactor(target, "strike") / factor /
            Math.max(SHIELD_REFERENCE_BODY_DAMAGE, target.getCollisionDamageAgainst(this));
        return share * this.damagePerTick * factor * fullHits(touches) * target.damageReduction;
    }

    /** All the damage that a shot of this strength would do by touch, or a share of it, at once. Returns how much, if any. */
    protected strike(
        target: LivingEntity,
        share = 1,
        strength = this.healthData.values.health,
        fromAbove = false,
        kind: HitKind = "projectile",
        /** A hit in several parts tells its program once, at the end. */
        tellProgram = true,
    ): DamageSettlementResult | null {
        if (target.hash === 0 || target.deletionAnimation || target.healthData.values.health <= 0.0001) return null;
        let rawDamage = this.strikeDamage(target, share, strength);
        if (rawDamage <= 0) return null;
        const bDef = this.barrelEntity.definition.bullet;
        if (bDef.quakeround && target.isShield()) rawDamage *= 1 + bDef.quakeround.shieldBonus;
        const roundScale = this.cutsRounds ? target.roundThickness : 1;
        rawDamage *= roundScale;

        const blockedByFront = target.blocksHit(this, { isWeapon: true, fromAbove }) && this.plateDamageFactor === 1;
        const elemHit = !blockedByFront && target.canReceiveElements()
            ? evaluateElementHit(this, target, this.game.tick, { isWeapon: true, isSkill: false, weaponIndex: this.weaponIndex })
            : null;
        if (elemHit && elemHit.multiplier !== 1) rawDamage *= elemHit.multiplier;

        const ownerLiving = this.resolveCombatOwnerLiving();
        const attacker = ownerLiving?._effects?.summary, state = target._effects?.summary;
        const settled = computeSettledDamage({
            rawDamage,
            attackerDamageBoost:
                (attacker?.damageBoost ?? 0) +
                this.projectileBonus(target) +
                (ownerLiving ? ownerLiving.getKitDamageBonusAgainst(target, this) : 0),
            attackerSuppression: attacker?.suppression ?? 0,
            attackerPhased: attacker?.isPhased,
            attackerShieldbreaker: attacker?.hasShieldbreaker,
            targetVulnerability: state?.vulnerability ?? 0,
            extraVulnerability:
                this.summonVulnerability(target) +
                (ownerLiving ? ownerLiving.getKitExtraVulnAgainst(target, this) : 0) +
                target.getFieldExtraVuln(),
            targetDefensePoints:
                bDef.quakeround
                    ? 0
                    : target.getEffectiveDefensePoints() *
                      Math.max(0, 1 - (ownerLiving ? ownerLiving.getKitArmorIgnoreAgainst(target, true) : 0)),
            targetForcefieldReduction: target.getForcefieldReduction(),
            targetPhased: state?.isPhased,
        });
        const elemWid = this.getElementWeaponId();
        const damageElement = elemHit ? elemHit.element : (elemWid ? weaponAffinity(elemWid).element : null);
        const critMul = !blockedByFront && settled.finalDamage > 0 ? rollPhysicalCrit(this, target, true, false) : 1;
        const rawDirectRes = !blockedByFront && settled.finalDamage > 0
            ? playerElementResistanceFactor(this, target, damageElement, null)
            : 1;
        const directRes = bDef.quakeround ? Math.max(1, rawDirectRes) : rawDirectRes;
        const vuln = elementalVulnerabilityFactor(target, damageElement, kind);
        const directElemMul = !blockedByFront && settled.finalDamage > 0
            ? playerElementDamageFactor(this, target, damageElement) * vuln
            : 1;
        const directScale = critMul * directRes * directElemMul;
        const directFinal = settled.finalDamage * directScale;
        let finalDamage = directFinal;
        let preMitigationDamage = settled.preMitigationDamage * directScale;
        let forcefieldAbsorbed = settled.forcefieldAbsorbed * directScale;
        let addFinal = 0;
        if (elemHit && elemHit.additiveRaw > 0 && !attacker?.isPhased && !state?.isPhased) {
            const rawAddRes = playerElementResistanceFactor(this, target, damageElement, elemHit.additiveReaction);
            const addRes = bDef.quakeround ? Math.max(1, rawAddRes) : rawAddRes;
            const addPre = elemHit.additiveRaw * target.damageReduction * settled.vulnMul * addRes * vuln;
            const addPostDp = addPre * settled.dpMul;
            addFinal = addPostDp * settled.ffMul;
            finalDamage += addFinal;
            preMitigationDamage += addPre;
            forcefieldAbsorbed += addPostDp * (1 - settled.ffMul);
        }
        if (finalDamage <= 0) {
            if (elemHit) settleElementEvents(this.game, target, elemHit, this.game.tick);
            return null;
        }
        if (forcefieldAbsorbed > 0) target.forcefieldProvider?.onAbsorb?.(forcefieldAbsorbed, this.game.tick);
        const b = this.barrelEntity.definition.bullet;
        target.receiveDamage(this, finalDamage, {
            isWeapon: true,
            isSkill: false,
            fromAbove,
            separateContact: !!(b.wire || b.tide || b.briar || b.fulmin || b.rime || b.flare || b.acid || b.leaf || b.pheromone || b.brood || b.sundial || b.bandage || b.scarab || b.hourglass || b.frostshard || b.voltpulse || b.pyrocore || b.hydrojet || b.quakeround || b.briarneedle || b.galereaver),
            preMitigationDamage,
            dpMul: settled.dpMul,
            damageElement,
            isCrit: critMul > 1,
            roundScale,
            reactionSplits: computeHitReactionSplits(elemHit, directFinal, addFinal),
        });
        if (elemHit) settleElementEvents(this.game, target, elemHit, this.game.tick);
        if (tellProgram && this.program !== null && !blockedByFront && !target.isShield() && (!target.isProjectile() || target.isDrone())) {
            this.program.onHit(target, finalDamage);
        }
        return finalDamage === settled.finalDamage
            ? settled
            : { ...settled, finalDamage, preMitigationDamage, forcefieldAbsorbed };
    }

    /** False for mid-air lobbed shells or grounded zones whose real damage triggers cores explicitly. */
    public canDirectTriggerDendroCore(): boolean {
        return this.physicsData.values.sides > 0;
    }

    /** Polymorphic fast-path physics for projectiles (avoids 15-class megamorphic LivingEntity.applyPhysics IC). */
    public override applyPhysics() {
        if (this.orbiting) this.setVelocity(0, 0);
        this.prevX = this.positionData.values.x;
        this.prevY = this.positionData.values.y;
        if (this.coreTriggerElement !== null) {
            this.elemPrevX = this.prevX;
            this.elemPrevY = this.prevY;
            this.elemPrevTick = this.game.tick;
        }
        if (this._effects !== null) {
            super.applyPhysics();
            return;
        }
        const vx = this.velocity.x;
        const vy = this.velocity.y;
        if (vx * vx + vy * vy >= 0.0001) {
            let speed = this.windSpeed;
            if (this.windRange !== undefined) {
                const step = Math.hypot(vx, vy);
                speed = Math.min(speed, this.windRange / step);
                this.windRange = Math.max(0, this.windRange - step * speed);
            }
            this.positionData.moveBy(vx * speed, vy * speed);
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

        if (this.hasProgramTick && this.program !== null) {
            this.program.onTick(tick);
            if (!this.hash || this.deletionAnimation) return;
        }

        if (
            this.coreTriggerElement !== null &&
            this.elemPrevTick === tick &&
            !this.deletionAnimation &&
            this.isPhysical &&
            this.canDirectTriggerDendroCore() &&
            hasActiveDendroCores(this.game)
        ) {
            const pos = this.positionData.values;
            triggerDendroCoresOnSegment(
                this.game,
                this,
                this.elemPrevX,
                this.elemPrevY,
                pos.x,
                pos.y,
                Math.max(0, this.physicsData.values.size),
                tick,
                { element: this.coreTriggerElement }
            );
        }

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

        const elapsed = tick - this.spawnTick;
        if (this.orbiting !== "secondary" && (this.windRange === undefined ? elapsed >= this.lifeLength : this.windRange <= 1e-6 || elapsed >= this.lifeLength * 2 + 1)) this.destroy(true);
        // TODO(ABC):
        // This code will be reimplemented in the update that allows for easy camera entity switches
        if ((this.relationsData.values.team?.entityState || 0) & EntityStateFlags.needsDelete) this.relationsData.values.team = null
    }
}
