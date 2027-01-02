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

import ObjectEntity from "./Object";

import { FRENZY, SERVER_TPS, type EffectId, type Rarity } from "../../../shared/src";
import { weaponAffinity, type Element, type Reaction } from "../../../shared/src/catalog/affinities";
import { Entity } from "../Native/Entity";
import type { CameraEntity } from "../Native/Camera";
import { StyleFlags, EntityTags } from "../Const/Enums";
import { HealthGroup } from "../Native/FieldGroups";
import type TankBody from "./Tank/TankBody";
import {
    CombatDamageHistory,
    computeSettledDamage,
    type CombatActorRef,
    type ForcefieldProvider,
    type KillAttribution,
    type ReviveProvider,
    type ShieldProvider,
} from "../coretank/damage";
import { EffectSet, type ApplyEffectOptions, type ApplyEffectResult, type EmberMark } from "../coretank/effects";
import type { ProgramCurses } from "../coretank/program/effects/status";
import {
    clearElementState,
    computeHitReactionSplits,
    elementTargetResistance,
    evaluateCollisionElementHit,
    isPveCombatTarget,
    onEntityElementDestroyed,
    elementalVulnerabilityFactor,
    playerElementDamageFactor,
    playerElementResistanceFactor,
    rollPhysicalCrit,
    settleElementEvents,
    stepEntityElements,
    type DamageReactionSplit,
    type ElementCombatState,
} from "../coretank/elementCombat";
import type { ShieldEntity } from "../coretank/shields/ShieldBase";

export type DamageKind = "contact" | "skill" | "reflect" | "shield" | "strike";

/** Also used to price a round against a shield before it reaches the tank. */
export const TANK_MAX_DAMAGE_MULTIPLIER = 6;

export interface ReceiveDamageOptions {
    readonly fromAbove?: boolean;
    /** A wire can cross the same target as one of its slugs on the same tick. */
    readonly separateContact?: boolean;
    readonly isPoison?: boolean;
    readonly isSkill?: boolean;
    /** True when dealt by a mounted weapon projectile or weapon-applied poison (used by Leech Drain). */
    readonly isWeapon?: boolean;
    /** Damage after Steps 1–2 (attacker mult & target vulnerability), before Steps 3–4 (defense points & forcefield). */
    readonly preMitigationDamage?: number;
    /** DP multiplier already included in this hit; omitted for unmitigated or replayed damage. */
    readonly dpMul?: number;
    /** True when produced by damage reflection so Leech Repulse cannot loop infinitely. */
    readonly isReflected?: boolean;
    readonly sourceActor?: CombatActorRef | null;
    readonly executeThreshold?: number;
    /** Optional loadout weapon index for Sandbox DamageMeter attribution. */
    readonly weaponIndex?: number;
    /** Optional emitted shot ID for Sandbox DamageMeter hit-rate deduplication. */
    readonly meterShotId?: number;
    /** Optional skill slot ("active" | "passive") for Sandbox DamageMeter attribution. */
    readonly skillSlot?: "active" | "passive" | null;
    /** True when `amount` already went through the target's `reduceHit()`. */
    readonly isReduced?: boolean;
    /** Contact damage already includes incoming modifiers and the colliding hulls' Duel factors. */
    readonly isContact?: boolean;
    /** Written by receiveDamage before death/Revive; zero if the contact never reaches HP. */
    contactDamage?: number;
    /** Fraction of the hit reaching HP, for effects based on an earlier damage stage. */
    contactShare?: number;
    /** What a hit was multiplied with against a reinforced round. The attacker's gains leave it out. */
    roundScale?: number;
    /** True when dealt by a transformative elemental reaction (bypasses flat mob hardness and weapon-only procs). */
    readonly isReaction?: boolean;
    /** Transformative reaction type when `isReaction` is true (telemetry only). */
    readonly reactionKind?: Reaction | null;
    /** Proportional amplifying/additive reaction shares of a direct hit (telemetry only). */
    readonly reactionSplits?: readonly DamageReactionSplit[];
    /** True for periodic Burn / Charged ticks (skips 25Hz white hit-flash). */
    readonly isReactionPeriodic?: boolean;
    /** Elemental type of this incoming hit (used for 2.5x Crystal Shield matching efficiency). */
    readonly damageElement?: Element | null;
    /** True when dealt by Bandage Gun damage sharing (cannot re-share, trigger elements, or feed Hourglass). */
    readonly isBandageShare?: boolean;
    /** True when dealt by Hourglass Gun temporal replay (cannot re-record or share via Bandage). */
    readonly isHourglassReplay?: boolean;
    /** True when this hit landed a Critical strike (Critical talent, physical direct hits vs mobs/dummies). */
    readonly isCrit?: boolean;
}

interface ContactOptions extends ReceiveDamageOptions {
    isContact: true;
    isSkill: boolean;
    isWeapon: boolean;
    dpMul: number;
    weaponIndex: number;
    meterShotId: number;
    skillSlot: "active" | "passive" | null;
    contactDamage: number;
    contactShare: number;
    preMitigationDamage: number;
    isReduced: boolean;
    damageElement: Element | null;
    isCrit?: boolean;
    reactionSplits?: readonly DamageReactionSplit[];
}

function makeContactScratch(): ContactOptions {
    return {
        isContact: true,
        contactDamage: 0,
        contactShare: 0,
        preMitigationDamage: 0,
        dpMul: 1,
        isReduced: false,
        isSkill: false,
        isWeapon: false,
        weaponIndex: -1,
        meterShotId: 0,
        skillSlot: null,
        damageElement: null,
        roundScale: undefined,
        isCrit: false,
        reactionSplits: undefined,
    };
}

const CONTACT_SCRATCH_A = makeContactScratch();
const CONTACT_SCRATCH_B = makeContactScratch();
let contactScratchBusy = false;

/**
 * An Abstract class for all entities with health.
 */
export default class LivingEntity extends ObjectEntity {
    /** Registered by ForgeShots to detonate embers on damage-induced kills without circular imports. */
    public static onEmberDeath?: (victim: LivingEntity, embers: EmberMark[]) => void;
    /** Registered by PyramidShots to feed Bandage sharing and Hourglass recording without circular imports. */
    public static onWeaponDamageDealt?: (
        attackerTank: TankBody,
        victim: LivingEntity,
        amount: number,
        source: LivingEntity | null,
        options: ReceiveDamageOptions | undefined,
        isWeapon: boolean,
        isSkill: boolean,
        isDotLike: boolean
    ) => void;
    /** Registered by PyramidShots to clean up active Bandage/Hourglass/Scarab state on death, swap, or blink. */
    public static onClearWeaponGround?: (tank: TankBody) => void;

    /** Registered by AnthillShots for pheromone target marks, summon vulnerability, and brood ant lifecycle without circular imports. */
    public static anthillHooks?: {
        hasMarks(owner: LivingEntity, tick: number): boolean;
        isMarkedBy(owner: LivingEntity, target: ObjectEntity, tick: number): boolean;
        summonVulnFor(attackerOwner: LivingEntity, target: LivingEntity, tick: number): number;
        isPheromoneColor(color: number): boolean;
        canSeeMark(viewer: LivingEntity, marker: ObjectEntity, target: ObjectEntity, tick: number): boolean;
        clearOwner(owner: LivingEntity): void;
    };

    /** Always existant health field group, present on all entities with a healthbar. */
    public healthData: HealthGroup = new HealthGroup(this);

    /** Scaling at creation, independent of later changes of level or loadout. */
    public combatScale?: { weapon: Rarity; camera: CameraEntity } | { plate: Rarity } | { health: number; skill?: Rarity; fixed?: boolean };
    public weaponRarity?: Rarity;
    /** Clouds sample both sides before the AI runs. No scan or cleanup is needed on target changes. */
    public fog?: { tick: number; sight: number };
    /** Wind only changes the displacement of a shot, never the steering or friction that sets its next velocity. */
    private tailwind = 1;
    private headwind?: { tick: number; scale: number };
    public get windSpeed() { return this.tailwind * (this.headwind?.tick === this.game.tick ? this.headwind.scale : 1); }

    public slowShot(share: number) {
        if (!this.headwind) this.headwind = { tick: this.game.tick, scale: 1 - share };
        else if (this.headwind.tick !== this.game.tick) {
            this.headwind.tick = this.game.tick;
            this.headwind.scale = 1 - share;
        }
    }

    public boostShot(speed: number, range: number) {
        if (this.tailwind !== 1) return;
        this.tailwind += speed;
        this.extendFlight(1 + range, this.tailwind);
    }

    protected extendFlight(_range: number, _speed: number) {}
    protected inheritWind(from: LivingEntity) { this.tailwind = from.tailwind; }

    protected override travelFactor() { return this.windSpeed; }
    public get duelOwner(): LivingEntity { return this.resolveCombatOwnerLiving() ?? this; }

    /** Only opposing camera teams fight under mixed rules. Zone mobs and their attacks never enter the conversion. */
    public damageFactor(target: LivingEntity, kind: DamageKind = "contact"): number {
        const convert = this.game.arena?.playerDamage;
        if (!convert) return 1;
        // A shot can still be in flight after Bullet.tick clears a disconnected owner's network team.
        const a = this.relationsData.values.team ?? (this.combatScale && "weapon" in this.combatScale ? this.combatScale.camera : null);
        const b = target.relationsData.values.team ?? (target.combatScale && "weapon" in target.combatScale ? target.combatScale.camera : null);
        return a !== b && a?.cameraData && b?.cameraData ? convert(this, target, kind) : 1;
    }

    /** Lazy per-entity CoreTank status effects (null on unaffected bullets/shapes/drones to avoid 14 allocs/entity). */
    public _effects: EffectSet | null = null;
    declare public programCurses?: ProgramCurses;
    /** Lazy per-entity elemental gauge, Crystal Shield, and reaction state (null on unaffected entities). */
    public _elem: ElementCombatState | null = null;
    /** Lazy per-entity damage history for kill & 8-second assist credit (allocated on demand). */
    public _damageHistory: CombatDamageHistory | null = null;

    public get effects(): EffectSet {
        let eff = this._effects;
        if (eff === null) {
            eff = new EffectSet(this);
            this._effects = eff;
        }
        return eff;
    }

    public get damageHistory(): CombatDamageHistory {
        let hist = this._damageHistory;
        if (hist === null) {
            hist = new CombatDamageHistory();
            this._damageHistory = hist;
        }
        return hist;
    }
    /** Final kill & assist attribution recorded when this entity dies. */
    public lastKillAttribution: KillAttribution | null = null;
    /** A direct program hit can kill a minion that grants no kill credit. Consumed by the hit callback. */
    declare public lethalProgramHit?: LivingEntity;
    /** Optional Forcefield reduction provider (#17 Lynx; injectable in tests). */
    public forcefieldProvider: ForcefieldProvider | null = null;
    /** Optional Shield provider (#16 Typhon/Ammit/Shell). */
    public shieldProvider: ShieldProvider | null = null;
    /** The Shield Plates among its weapons. */
    public plates: ShieldProvider | null = null;
    /** Optional fatal-damage revival provider (ignored by execute). */
    public reviveProvider: ReviveProvider | null = null;

    /** The points a player is awarded when it kills this entity. */
    public scoreReward = 0;
    /** Amount of health gained per tick. */
    protected regenPerTick = 0;
    /** Some encounters restore health on their own schedule. */
    public naturalRegen = true;
    public talents: Readonly<Partial<TalentRules>> | null = null;
    protected talentRegen(): number { return this.regenPerTick; }
    /** The damage this entity can emit onto another per tick. */
    protected damagePerTick = 8;
    /** Entities who have went through damage cycles with this entity in the past tick. No repeats. */
    protected damagedEntities: LivingEntity[] = [];
    /** Last tick that damage was received. */
    protected lastDamageTick = -1;
    /** Last tick that non-poison damage was received (used by #17 Lynx Forcefield 4s recharge rule; updated even during EMP). */
    public lastNonPoisonDamageTick = -1;
    /** Last tick that damage style flag was changed. */
    protected lastDamageAnimationTick = -1;
    /** Optional keyed kill watchers (e.g. Pathfinder 6s Track kill-bounty), allocated lazily. */
    private killWatchers: Map<string, (victim: LivingEntity, attribution: KillAttribution, tick: number) => void> | null = null;
    /** Damage reduction (mathematical health increase). */
    public damageReduction = 1.0;
    /** Extra damage multipliers, needed for proper bullet penetration logic. */
    public minDamageMultiplier = 1.0;
    /** Extra damage multipliers, needed for proper bullet damage logic. */
    public maxDamageMultiplier = 4.0;
    /** Opacity gained on damage */
    public opacityGainOnDamage = 0.0;

    /** Extends ObjectEntity.destroy() - diminishes health as well. */
    public destroy(animate=true) {
        if (this.hash === 0) return; // already deleted;

        if (animate) this.healthData.health = 0;
        onEntityElementDestroyed(this, animate);

        super.destroy(animate);
    }

    /** Whether this entity can receive elemental gauge auras, reactions, and Crystal Shields. */
    public canReceiveElements(): boolean {
        return false;
    }

    /** Whether elemental Freeze hard-control currently immobilizes this entity (separate from Frost Cannon bar). */
    public isElementallyFrozen(tick: number = this.game.tick): boolean {
        return this._elem !== null && this._elem.isFrozenControlled(tick);
    }

    /** Overridden by freeze-immune Expedition mobs (Frost Crystal, Icebreaker, etc.). */
    public isElementFreezeImmune(): boolean {
        return false;
    }

    /** Overridden by Expedition Super mobs (rarity === 7). */
    public isSuperMob(): boolean {
        return false;
    }

    /** Overridden by weapon projectiles and TankBody (Spiked Armor) to expose WeaponId for weaponAffinity(). */
    public getElementWeaponId(): string | null {
        return null;
    }

    /** Overridden by Expedition Mob to expose species/move key for mobAffinity(). */
    public getElementMobKind(): string | null {
        return null;
    }

    /** Overridden by TankBody, Bullet, Mob, and SkillProjectile to provide scaling rarity [0..7] for reactions. */
    public getElementRarity(): number {
        return 0;
    }
    
    public static isLive(entity: Entity | null | undefined): entity is LivingEntity {
        if (!ObjectEntity.isObject(entity)) return false;

        return !!entity.healthData;
    }

    public override isPhased(): boolean {
        return this._effects !== null && this._effects.summary.isPhased;
    }

    /** A detonator ends a flying round here. Explosive rounds also run their impact at this point. */
    public detonateInPlace(): void { this.destroy(false); }

    /** Overridden on TankBody while spawn protection (StyleFlags.isFlashing) is active. */
    public isSpawnProtected(): boolean {
        return false;
    }

    /** Overridden on TankBody while Sandbox `ct_god` is active (takes 0 dmg & blocks debuffs, still pushed). */
    public isSandboxGodMode(): boolean {
        return false;
    }

    /** Overridden on TankBody to expose the equipped core's baseDefensePoints. */
    public getBaseDefensePoints(): number {
        return 0;
    }

    /** Collision damage emitted by this entity against `other` (Deployables/SkillProjectiles soak projectile penetration while dealing 0 to tanks). */
    public getCollisionDamageAgainst(_other: LivingEntity): number {
        return this.damagePerTick;
    }

    /** Extra projectile health only resists ordinary weapon fire. */
    public get roundThickness(): number { return 1; }
    public get cutsRounds(): boolean { return !this.isProjectileFlag; }

    /** Optional one-shot custom impact handler (used by SkillProjectile & ShieldEntity). Returns true if handled. */
    public tryCustomImpact(_other: LivingEntity): boolean {
        return false;
    }

    /**
     * Base shield threat against a neutral tank with bodyDamage = 5 (before Stage-1 attacker multipliers).
     * Standard DiepCustom projectiles (Bullet/Drone/Minion/Trap/Rocket/SkillBullet) deal `(hp / 5) * damagePerTick`.
     * Overridden by one-shot fixed-damage SkillProjectiles.
     */
    public getShieldThreatBase(): number {
        const hp = Math.max(0, this.healthData.values.health);
        const dpt = Math.max(0, this.damagePerTick);
        return (hp / 5) * dpt;
    }

    /**
     * Proportionally weaken this projectile after partial shield absorption so remaining damage scales by `remainingRatio`.
     * Scaling `health` linearly preserves exact remaining total damage `(hp * r / 5) * damagePerTick`.
     */
    public applyShieldPartialWeaken(remainingRatio: number): void {
        const clamped = Math.max(0, Math.min(1, remainingRatio));
        this.healthData.health = Math.max(0.001, this.healthData.values.health * clamped);
    }

    /**
     * Apply an explicit external knockback impulse (e.g. Shell Atom blast 45/tick outward).
     * Overridden by anchored/flying deployables (e.g. TickPod) that manage custom velocity.
     */
    public applyExternalKnockback(vx: number, vy: number): void {
        this.velocity.add({ x: vx, y: vy });
    }

    /** Whether a line between the two moves the tank and not this: for whatever is larger or cannot be pushed. */
    public outweighs(tank: LivingEntity): boolean {
        const { absorbtionFactor, size } = this.physicsData.values;
        return absorbtionFactor === 0 || size > tank.physicsData.values.size + 1;
    }

    /** Share of a Gravity Shell's pull. Heavy mobs take a reduced share. */
    public fieldPull(tank: LivingEntity, _heavy: number): number {
        return this.outweighs(tank) ? 0 : 1;
    }

    /** Adds to its speed whatever its knockback factor is, for a pull that lasts. */
    public drag(vx: number, vy: number): void {
        this.velocity.add({ x: vx, y: vy });
    }

    /** Turns the way it flies, as a Sandstorm does with shots. */
    public bend(angle: number): void {
        const { x, y } = this.velocity, cos = Math.cos(angle), sin = Math.sin(angle);
        this.velocity.x = x * cos - y * sin;
        this.velocity.y = x * sin + y * cos;
    }

    /** A horn also turns the heading that guided shots use on their next step. */
    public deflect(angle: number) { this.bend(angle); }

    /** The turn of at most `limit` radians that brings its flight closer to a direction. */
    public turnToward(dx: number, dy: number, limit: number): number {
        const { x, y } = this.velocity;
        if (x === 0 && y === 0 || dx === 0 && dy === 0) return 0;
        return Math.max(-limit, Math.min(limit, Math.atan2(x * dy - y * dx, x * dx + y * dy)));
    }

    /** Turn towards a direction by at most `limit` radians, keeping the speed of the shot. */
    public bendTowards(dx: number, dy: number, limit: number): void {
        const angle = this.turnToward(dx, dy, limit);
        if (angle) this.bend(angle);
    }

    /** Breaks a shot up into three: this one, and one at an `angle` to either side. Each keeps a `share` of its damage. Returns the new ones. */
    public refract(_angle: number, _share: number): LivingEntity[] {
        return [];
    }

    /**
     * Unified kill rule (docs/plan/02-combat.md "什么算击杀"):
     * Only destroying a player's tank (TankBody) counts as a kill and triggers
     * `lastKillAttribution`, `game.onKillAttributed` (including assists), and killer `onPassiveKill`.
     * Shapes still award shape score via `onKill`; deployables, drones, and projectiles grant neither.
     */
    public countsAsKill(): boolean {
        return (this.entityTags & EntityTags.isTank) !== 0;
    }

    /** Effective defense points: (base + active defense buffs) × max(0, 1 - crack reduction), uncapped. */
    public getEffectiveDefensePoints(): number {
        const eff = this._effects;
        const base = this.getBaseDefensePoints();
        return eff !== null ? eff.getTotalDefensePoints(base) : (Number.isFinite(base) ? Math.max(0, base) : 0);
    }

    /** Current Forcefield reduction in [0, 1] (0 when no ForcefieldProvider is attached). */
    public getForcefieldReduction(): number {
        if (!this.forcefieldProvider) return 0;
        const eff = this._effects;
        return this.forcefieldProvider.getReduction(this.game.tick, eff !== null && eff.summary.forceCancelToggleSkill);
    }

    /** Convenience helper applying a status effect respecting spawn protection, sandbox god mode, and immunity windows. */
    public applyEffect(effectId: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        const blockReason = this.isSpawnProtected()
            ? "spawn_protection"
            : this.isSandboxGodMode()
              ? "god_mode"
              : false;
        return this.effects.apply(effectId, this.game.tick, options, blockReason);
    }

    /**
     * Walk ownership chain (projectile / drone / turret / deployable -> owning tank) to find the
     * living combat owner whose active damage boost, suppression, phase, and shieldbreaker apply at hit time.
     */
    public resolveCombatOwnerLiving(): LivingEntity | null {
        let cur: ObjectEntity = this;
        for (let depth = 0; depth < 8; depth++) {
            const owner = cur.relationsData.values.owner;
            if (!ObjectEntity.isObject(owner)) break;
            cur = owner;
        }
        if (LivingEntity.isLive(cur) && cur.hash !== 0 && !cur.deletionAnimation) {
            return cur;
        }
        return null;
    }

    /** Build a stable CombatActorRef for kill & assist credit (survives owner tank death via cameraEntity). */
    public toCombatActorRef(): CombatActorRef {
        let cur: ObjectEntity = this;
        for (let depth = 0; depth < 8; depth++) {
            const owner = cur.relationsData.values.owner;
            if (!ObjectEntity.isObject(owner)) break;
            cur = owner;
        }
        const ownerTank = (cur.entityTags & EntityTags.isTank) !== 0 ? (cur as unknown as TankBody) : null;
        const ownerCamera: CameraEntity | null = ownerTank
            ? ownerTank.cameraEntity
            : cur.relationsData.values.owner?.cameraData
              ? (cur.relationsData.values.owner as CameraEntity)
              : null;

        const keyEntity = ownerCamera ?? cur;
        const actorKey = ((keyEntity.preservedHash & 0xffff) << 16) | (keyEntity.id & 0xffff);
        const name = cur.nameData?.values.name || this.nameData?.values.name || "";
        return {
            actorKey,
            ownerTank,
            ownerCamera,
            sourceEntity: this,
            team: cur.relationsData.values.team ?? this.relationsData.values.team,
            name,
        };
    }

    protected getSelfActorKey(): number {
        const tank = (this.entityTags & EntityTags.isTank) !== 0 ? (this as unknown as TankBody) : null;
        const keyEntity = tank?.cameraEntity ?? this;
        return ((keyEntity.preservedHash & 0xffff) << 16) | (keyEntity.id & 0xffff);
    }

    protected fireKillWatchers(attribution: KillAttribution): void {
        if (this.killWatchers && this.killWatchers.size > 0) {
            const watchers = Array.from(this.killWatchers.values());
            this.killWatchers.clear();
            for (let i = 0; i < watchers.length; i++) {
                watchers[i](this, attribution, this.game.tick);
            }
        }
    }

    /**
     * Applies damage to two entities after colliding with each other using the CoreTank 4-stage pipeline.
     * With a `cover`, a solid shield of one of them that the other touches, the shield takes what would hurt its owner.
     */
    public static handleCollision(entity1: LivingEntity, entity2: LivingEntity, hullContact = false, cover?: ShieldEntity,
        guard?: { health: number }, otherGuard?: { health: number }) {
        if (entity1.relationsData.values.team && entity1.relationsData.values.team === entity2.relationsData.values.team) return;

        if (entity1.healthData.values.health <= 0 || entity2.healthData.values.health <= 0) return;
        // A bite or eruption isn't a previous ram.
        if (!hullContact && (entity1.damagedEntities.includes(entity2) || entity2.damagedEntities.includes(entity1))) return;
        if (entity1.damageReduction === 0 && entity2.damageReduction === 0) return;
        const eff1 = entity1._effects;
        const eff2 = entity2._effects;
        if ((eff1 !== null && eff1.summary.isPhased) || (eff2 !== null && eff2.summary.isPhased)) return;

        // Custom one-shot skill projectile impact (fixed damage + status effects)
        if (!guard && (entity1.tryCustomImpact(entity2) || entity2.tryCustomImpact(entity1))) return;

        const dmg1 = entity1.getCollisionDamageAgainst(entity2);
        const dmg2 = entity2.getCollisionDamageAgainst(entity1);
        if (dmg1 === 0 && dmg2 === 0) return;

        let common = Math.max(entity2.minDamageMultiplier, entity1.minDamageMultiplier);
        common *= Math.min(entity2.maxDamageMultiplier, entity1.maxDamageMultiplier);
        const ram = entity1.countsAsKill() && entity2.countsAsKill() || hullContact && (entity1.isDummy() || entity2.isDummy());
        const bullets = entity1.isWeaponProjectile() && entity2.isWeaponProjectile();
        const raw1to2 = dmg1 * entity1.damageFactor(entity2) * common * entity2.collisionReduction(ram, bullets);
        const raw2to1 = dmg2 * entity2.damageFactor(entity1) * common * entity1.collisionReduction(ram, bullets);

        const owner1 = entity1.resolveCombatOwnerLiving();
        const owner2 = entity2.resolveCombatOwnerLiving();
        const atk1 = owner1 && owner1._effects !== null ? owner1._effects.summary : null;
        const atk2 = owner2 && owner2._effects !== null ? owner2._effects.summary : null;

        const settled1to2 = computeSettledDamage({
            rawDamage: raw1to2,
            attackerDamageBoost:
                (atk1?.damageBoost ?? 0) +
                entity1.collisionBonus(entity2, ram) +
                (owner1 ? owner1.getKitDamageBonusAgainst(entity2, entity1) : 0),
            attackerSuppression: atk1 ? atk1.suppression : 0,
            attackerPhased: atk1 ? atk1.isPhased : false,
            attackerShieldbreaker: atk1 ? atk1.hasShieldbreaker : false,
            targetVulnerability: eff2 !== null ? eff2.summary.vulnerability : 0,
            extraVulnerability:
                entity1.summonVulnerability(entity2) +
                (owner1 ? owner1.getKitExtraVulnAgainst(entity2, entity1) : 0) +
                entity2.getFieldExtraVuln(),
            targetDefensePoints:
                entity2.getEffectiveDefensePoints() *
                Math.max(0, 1 - (owner1 ? owner1.getKitArmorIgnoreAgainst(entity2, !entity1.isSkillDamageSource() && entity1.isWeaponProjectile()) : 0)),
            targetForcefieldReduction: entity2.getForcefieldReduction(),
            targetPhased: eff2 !== null ? eff2.summary.isPhased : false,
        });
        const settled2to1 = computeSettledDamage({
            rawDamage: raw2to1,
            attackerDamageBoost:
                (atk2?.damageBoost ?? 0) +
                entity2.collisionBonus(entity1, ram) +
                (owner2 ? owner2.getKitDamageBonusAgainst(entity1, entity2) : 0),
            attackerSuppression: atk2 ? atk2.suppression : 0,
            attackerPhased: atk2 ? atk2.isPhased : false,
            attackerShieldbreaker: atk2 ? atk2.hasShieldbreaker : false,
            targetVulnerability: eff1 !== null ? eff1.summary.vulnerability : 0,
            extraVulnerability:
                entity2.summonVulnerability(entity1) +
                (owner2 ? owner2.getKitExtraVulnAgainst(entity1, entity2) : 0) +
                entity1.getFieldExtraVuln(),
            targetDefensePoints:
                entity1.getEffectiveDefensePoints() *
                Math.max(0, 1 - (owner2 ? owner2.getKitArmorIgnoreAgainst(entity1, !entity2.isSkillDamageSource() && entity2.isWeaponProjectile()) : 0)),
            targetForcefieldReduction: entity1.getForcefieldReduction(),
            targetPhased: eff1 !== null ? eff1.summary.isPhased : false,
        });

        let dF1 = settled1to2.finalDamage * entity2.incomingFactor();
        let dF2 = settled2to1.finalDamage * entity1.incomingFactor();
        if (dF1 <= 0 && dF2 <= 0) return;

        const thickness1 = entity1.roundThickness;
        const thickness2 = entity2.roundThickness;
        if (thickness2 !== 1 && entity1.cutsRounds) dF1 *= thickness2;
        if (thickness1 !== 1 && entity2.cutsRounds) dF2 *= thickness1;

        let coverShare1 = 1;
        let coverShare2 = 1;
        if (cover?.ownerTank === entity1) {
            const bare2to1 = dmg2 * common * entity1.collisionReduction(ram, bullets) * settled2to1.attackMul;
            coverShare2 = cover.takeTouch(entity2, bare2to1, entity1.game.tick, true);
        } else if (cover?.ownerTank === entity2) {
            const bare1to2 = dmg1 * common * entity2.collisionReduction(ram, bullets) * settled1to2.attackMul;
            coverShare1 = cover.takeTouch(entity1, bare1to2, entity2.game.tick, true);
        }

        const claimScratch = !contactScratchBusy;
        if (claimScratch) contactScratchBusy = true;
        try {
            const options1to2 = entity1.contactOptions(settled1to2.preMitigationDamage, settled1to2.dpMul, claimScratch ? CONTACT_SCRATCH_A : undefined);
            const options2to1 = entity2.contactOptions(settled2to1.preMitigationDamage, settled2to1.dpMul, claimScratch ? CONTACT_SCRATCH_B : undefined);
            if (thickness2 !== 1 && entity1.cutsRounds) options1to2.roundScale = thickness2;
            if (thickness1 !== 1 && entity2.cutsRounds) options2to1.roundScale = thickness1;

            // Phase 1: Pre-damage elemental evaluation (zero-alloc fast path for physical hits onto unaffected targets)
            let ffAbs1 = settled1to2.forcefieldAbsorbed;
            let ffAbs2 = settled2to1.forcefieldAbsorbed;
            const blocked1to2 = entity2.reducesHits && entity2.blocksHit(entity1, options1to2) && entity1.plateDamageFactor === 1;
            const blocked2to1 = entity1.reducesHits && entity1.blocksHit(entity2, options2to1) && entity2.plateDamageFactor === 1;
            const elem1to2 = dF1 > 0 && coverShare1 > 0 && !blocked1to2 && entity2.canReceiveElements()
                ? evaluateCollisionElementHit(entity1, entity2, entity1.game.tick, hullContact, options1to2)
                : null;
            const elem2to1 = dF2 > 0 && coverShare2 > 0 && !blocked2to1 && entity1.canReceiveElements()
                ? evaluateCollisionElementHit(entity2, entity1, entity2.game.tick, hullContact, options2to1)
                : null;

            if (dF1 > 0 && coverShare1 > 0 && !blocked1to2) {
                const el1 = elem1to2 ? elem1to2.element : (
                    entity1.isPlayerCombatSource()
                        ? (() => { const wid = entity1.getElementWeaponId(); return wid ? weaponAffinity(wid).element : null; })()
                        : null
                );
                options1to2.damageElement = el1;
                const critMul1 = rollPhysicalCrit(entity1, entity2, options1to2.isWeapon, options1to2.isSkill);
                if (critMul1 > 1) options1to2.isCrit = true;
                const directRes1 = playerElementResistanceFactor(entity1, entity2, el1, null);
                const vuln1 = elementalVulnerabilityFactor(entity2, el1, entity1);
                const directElemMul1 = playerElementDamageFactor(entity1, entity2, el1) * vuln1;
                const directScale1 = (elem1to2 ? elem1to2.multiplier : 1) * critMul1 * directRes1 * directElemMul1;
                let addPre1 = 0;
                let addPostDp1 = 0;
                let addFinal1 = 0;
                if (elem1to2 && elem1to2.additiveRaw > 0) {
                    const addRes1 = playerElementResistanceFactor(entity1, entity2, el1, elem1to2.additiveReaction);
                    const addRaw1 = elem1to2.additiveRaw * entity2.damageReduction * addRes1 * vuln1;
                    addPre1 = addRaw1 * settled1to2.vulnMul;
                    addPostDp1 = addPre1 * settled1to2.dpMul;
                    addFinal1 = addPostDp1 * settled1to2.ffMul * entity2.incomingFactor();
                }
                const ampFinal1 = dF1 * directScale1;
                if (directScale1 !== 1 || addFinal1 > 0) {
                    dF1 = ampFinal1 + addFinal1;
                    options1to2.preMitigationDamage = options1to2.preMitigationDamage * directScale1 + addPre1;
                    ffAbs1 = ffAbs1 * directScale1 + addPostDp1 * (1 - settled1to2.ffMul);
                }
                if (elem1to2) options1to2.reactionSplits = computeHitReactionSplits(elem1to2, ampFinal1, addFinal1);
            }
            if (dF2 > 0 && coverShare2 > 0 && !blocked2to1) {
                const el2 = elem2to1 ? elem2to1.element : (
                    entity2.isPlayerCombatSource()
                        ? (() => { const wid = entity2.getElementWeaponId(); return wid ? weaponAffinity(wid).element : null; })()
                        : null
                );
                options2to1.damageElement = el2;
                const critMul2 = rollPhysicalCrit(entity2, entity1, options2to1.isWeapon, options2to1.isSkill);
                if (critMul2 > 1) options2to1.isCrit = true;
                const directRes2 = playerElementResistanceFactor(entity2, entity1, el2, null);
                const vuln2 = elementalVulnerabilityFactor(entity1, el2, entity2);
                const directElemMul2 = playerElementDamageFactor(entity2, entity1, el2) * vuln2;
                const directScale2 = (elem2to1 ? elem2to1.multiplier : 1) * critMul2 * directRes2 * directElemMul2;
                let addPre2 = 0;
                let addPostDp2 = 0;
                let addFinal2 = 0;
                if (elem2to1 && elem2to1.additiveRaw > 0) {
                    const addRes2 = playerElementResistanceFactor(entity2, entity1, el2, elem2to1.additiveReaction);
                    const addRaw2 = elem2to1.additiveRaw * entity1.damageReduction * addRes2 * vuln2;
                    addPre2 = addRaw2 * settled2to1.vulnMul;
                    addPostDp2 = addPre2 * settled2to1.dpMul;
                    addFinal2 = addPostDp2 * settled2to1.ffMul * entity1.incomingFactor();
                }
                const ampFinal2 = dF2 * directScale2;
                if (directScale2 !== 1 || addFinal2 > 0) {
                    dF2 = ampFinal2 + addFinal2;
                    options2to1.preMitigationDamage = options2to1.preMitigationDamage * directScale2 + addPre2;
                    ffAbs2 = ffAbs2 * directScale2 + addPostDp2 * (1 - settled2to1.ffMul);
                }
                if (elem2to1) options2to1.reactionSplits = computeHitReactionSplits(elem2to1, ampFinal2, addFinal2);
            }

            // Phase 2: Both sides hit in full. Snapshot Duel before either side dies and loses its opponent.
            // Only receiveDamage knows the HP actually lost after Crystal Shield and phase transitions.
            const net1 = entity2.prepareContact(entity1, dF1, coverShare1, ffAbs1, options1to2);
            const net2 = entity1.prepareContact(entity2, dF2, coverShare2, ffAbs2, options2to1);
            // A projectile's outer shield exchanges the same contact damage, without hitting its carrier.
            if (guard) {
                guard.health -= net2;
                if (otherGuard) {
                    otherGuard.health -= net1;
                    entity2.damagedEntities.push(entity1);
                } else {
                    entity2.receiveDamage(entity1, net1, options1to2);
                }
                return;
            }
            entity1.receiveDamage(entity2, net2, options2to1);
            entity2.receiveDamage(entity1, net1, options1to2);

            // Preserve on-touch status effects, but only propagate the portion that reached the hull.
            if (dF1 > 0 && coverShare1 > 0 && !(entity2.reducesHits && entity2.blocksHit(entity1, options1to2))) {
                entity1.onCollisionHit(entity2, options1to2.contactDamage, settled1to2.postAttackDamage * coverShare1 * options1to2.contactShare);
            }
            if (dF2 > 0 && coverShare2 > 0 && !(entity1.reducesHits && entity1.blocksHit(entity2, options2to1))) {
                entity2.onCollisionHit(entity1, options2to1.contactDamage, settled2to1.postAttackDamage * coverShare2 * options2to1.contactShare);
            }
            if (ram) {
                entity1.ramEffects(entity2, options2to1.contactDamage);
                entity2.ramEffects(entity1, options1to2.contactDamage);
            }

            // Phase 3: Post-damage secondary reaction & Dendro Core settlement
            if (elem1to2) {
                settleElementEvents(entity1.game, entity2, elem1to2, entity1.game.tick);
            }
            if (elem2to1) {
                settleElementEvents(entity2.game, entity1, elem2to1, entity2.game.tick);
            }
        } finally {
            if (claimScratch) contactScratchBusy = false;
        }
    }

    /** Set on units whose own rules change a settled hit (Expedition mobs); every other unit skips `blocksHit()` and `reduceHit()`. */
    protected reducesHits = false;

    /** Whether a hit is stopped outright, on-hit effects included (a Shield Bearer's front shield). */
    public blocksHit(_source: LivingEntity | null, _options?: ReceiveDamageOptions): boolean {
        return false;
    }

    /** Flat deduction shared by mob hulls and Expedition training dummies. Only physical hits pay it. */
    protected hitHardness(hardness: number, source: LivingEntity | null, options?: ReceiveDamageOptions): number {
        // An Hourglass replays health that was really lost, after hardness.
        if (options?.damageElement || options?.isPoison || options?.isReaction || options?.isHourglassReplay) return 0;
        const ownerLiving = source?.resolveCombatOwnerLiving() ?? null;
        const drill = options?.isWeapon ? ownerLiving?.talents?.drill : null;
        const kitHardIgnore = ownerLiving ? ownerLiving.getKitHardnessIgnoreAgainst(this, Boolean(options?.isWeapon)) : 0;
        const cracked = this._effects?.summary.hardnessReduction ?? 0;
        const effective = hardness * (1 - cracked) * (1 - (drill?.hardness ?? 0) / 100) * Math.max(0, 1 - kitHardIgnore);
        // Hardness counts before DP: D × dpMul − H × dpMul = (D − H) × dpMul.
        return effective * (options?.dpMul ?? 1) / this.pendingDuelFactor(source, options);
    }

    /** The Duel bonus that a physical hit still gets after `reduceHit()`. Hardness divided by it is paid after the bonus. */
    private pendingDuelFactor(source: LivingEntity | null, options?: ReceiveDamageOptions): number {
        if (options?.isBandageShare) return 1;
        const owner = options?.sourceActor?.ownerTank ?? source?.resolveCombatOwnerLiving();
        if (!owner || !(owner.entityTags & EntityTags.isTank)) return 1;
        const isSkill = options?.isSkill ?? source?.isSkillDamageSource();
        const isWeapon = options?.isWeapon ?? (!isSkill && Boolean(source?.isWeaponProjectile()));
        return (owner as unknown as TankBody).peekDuelFactor(this, isWeapon && !(options?.isContact && source === owner));
    }

    /** Damage left of a hit after this unit's own rules, such as hardness. */
    protected reduceHit(_source: LivingEntity | null, amount: number, _options?: ReceiveDamageOptions): number {
        return amount;
    }

    private contactOptions(preMitigationDamage: number, dpMul: number, out?: ContactOptions): ContactOptions {
        const isSkill = this.isSkillDamageSource();
        const isWeapon = !isSkill && this.isWeaponProjectile();
        const weaponIndex = this.getMeterWeaponIndex();
        const meterShotId = this.getMeterShotId();
        const skillSlot = this.getMeterSkillSlot();
        if (out) {
            out.isContact = true;
            out.contactDamage = 0;
            out.contactShare = 0;
            out.preMitigationDamage = preMitigationDamage;
            out.dpMul = dpMul;
            out.isReduced = false;
            out.isSkill = isSkill;
            out.isWeapon = isWeapon;
            out.weaponIndex = weaponIndex;
            out.meterShotId = meterShotId;
            out.skillSlot = skillSlot;
            out.damageElement = null;
            out.roundScale = undefined;
            out.isCrit = false;
            out.reactionSplits = undefined;
            return out;
        }
        return {
            isContact: true, contactDamage: 0, contactShare: 0, preMitigationDamage, dpMul, isReduced: false,
            isSkill, isWeapon,
            weaponIndex,
            meterShotId,
            skillSlot,
            damageElement: null,
        };
    }

    private prepareContact(
        source: LivingEntity, amount: number, passed: number, absorbed: number, options: ContactOptions
    ): number {
        if (this.reducesHits) {
            amount = Math.max(0, this.reduceHit(source, amount, options));
            options.isReduced = true;
        }
        if (absorbed > 0 && this.forcefieldProvider?.onAbsorb) {
            // The existing wear limit is for the forcefield alone. Never cap the incoming hit here.
            const wear = this.isUnkillable() || amount <= 0 ? 1 : Math.min(1, this.healthData.values.health / amount);
            this.forcefieldProvider.onAbsorb(absorbed * (wear * passed), this.game.tick);
        }
        options.preMitigationDamage *= passed;
        amount *= passed;
        if (amount <= 0) return 0;
        if (this.entityTags & EntityTags.isTank) amount *= (this as unknown as TankBody).duelDefenseFactor(source);
        // Only a colliding tank can lose its own Duel bonus in the return hit. A projectile's
        // owner still locks/refreshes Duel in receiveDamage, after the target accepts the hit.
        const rammer = source.entityTags & EntityTags.isTank ? source as TankBody : null;
        if (rammer?.duelShare) amount *= rammer.duelFactor(this, false);
        return amount;
    }

    private collisionReduction(ram: boolean, bullets: boolean) {
        if (ram) return this.damageReduction * this.ramFactor();
        const reduction = bullets ? this.talents?.hard?.resistance : 0;
        return this.damageReduction * (1 - (reduction ?? 0) / 100);
    }

    protected incomingFactor(): number { return 1; }

    protected ramFactor(): number {
        return 1 - (this.talents?.cushion?.reduction ?? 0) / 100;
    }

    /** True for independent summoned units (drones, Factory minions, Pit beasts, Brood ants, etc.) and their own shots. */
    public isSummonDamageSource(): boolean { return this.isDrone(); }

    /** Separate summon-only target vulnerability (e.g. Pheromone mark), never written into generic `vulnerability`. */
    public summonVulnerability(target: LivingEntity): number {
        if (!this.isSummonDamageSource() || !LivingEntity.anthillHooks) return 0;
        const owner = this.resolveCombatOwnerLiving();
        return owner ? LivingEntity.anthillHooks.summonVulnFor(owner, target, this.game.tick) : 0;
    }

    /** A missing target denotes an independent shield. */
    public projectileBonus(target?: LivingEntity): number { return 0; }
    public get plateDamageFactor() { return 1; }

    protected collisionBonus(target: LivingEntity, ram: boolean): number {
        return ram ? 0 : this.projectileBonus(target);
    }

    private ramEffects(target: LivingEntity, taken: number) {
        const thorns = this.talents?.thorns;
        if (thorns && taken > 0 && target.damageReduction > 0) {
            target.receiveDamage(this, taken * this.damageFactor(target, "reflect") * thorns.reflect / 100, { isReflected: true, weaponIndex: -1 });
        }
    }

    /** Called when the entity receives damage from another entity or status effect (e.g. Poison). */
    public receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        // If we are already dead, don't apply more damage
        if (this.healthData.values.health <= 0.0001) {
            this.healthData.health = 0;
            return;
        }

        // The other side already remembers the pair. Dummies never retain attackers,
        // and non-contact elemental reactions must never block same-tick hull collisions.
        if (source && !options?.separateContact && !options?.isReaction && !this.isDummy()) this.damagedEntities.push(source);

        if (amount <= 0 || !Number.isFinite(amount) || (this._effects !== null && this._effects.summary.isPhased)) {
            return;
        }

        const isDotLike = Boolean(options?.isPoison || options?.isReactionPeriodic);

        // Fast path for non-meter projectiles (bullets/traps/rockets): never count as kills, never award score,
        // and never trigger tank-only onDealDamage passives — skip CombatActorRef & damageHistory Map allocations.
        if (this.isProjectileFlag && !this.isDamageMeterUnit()) {
            // Intercepting a mob's shot also counts as combat, without building a damage history.
            if (this.entityTags & EntityTags.isMob) {
                const owner = options?.sourceActor?.ownerTank ?? source?.resolveCombatOwnerLiving();
                if (owner && owner.entityTags & EntityTags.isTank) (owner as TankBody).lastCombatTick = this.game.tick;
            }
            this.lastDamageTick = this.game.tick;
            if (!isDotLike) {
                this.lastNonPoisonDamageTick = this.game.tick;
            }
            if (options?.isContact) {
                options.contactDamage = Math.min(this.healthData.values.health, amount);
                options.contactShare = options.contactDamage / amount;
                amount = options.contactDamage;
            }
            const nextHealth = this.healthData.values.health - amount;
            this.healthData.health = nextHealth;
            if (nextHealth <= 0.0001) {
                this.healthData.health = 0;
                const emptyAttr: KillAttribution = {
                    victim: this,
                    killer: null,
                    weapon: source,
                    assists: [],
                    tick: this.game.tick,
                };
                this.onPassiveDeath(source, emptyAttr);
                if (this._effects !== null) {
                    const embers = this._effects.consumeEmbers(this.game.tick);
                    if (embers) LivingEntity.onEmberDeath?.(this, embers);
                }
                if (source) this.onDeath(source);
            }
            return;
        }

        const actor = options?.sourceActor !== undefined ? options.sourceActor : source ? source.toCombatActorRef() : null;
        const attackerTank: LivingEntity | null = actor?.ownerTank ?? null;
        if (actor && attackerTank !== this && !options?.isContact) amount *= this.incomingFactor();
        const isSkill = Boolean(options?.isSkill ?? source?.isSkillDamageSource());
        const isWeapon = options?.isWeapon !== undefined ? options.isWeapon : !options?.isReaction && !isSkill && Boolean(source?.isWeaponProjectile());
        const isSecondary = Boolean(options?.isBandageShare || options?.isHourglassReplay);
        if (actor?.ownerTank?.duelShare && !isSecondary && (!options?.isContact || source !== actor.ownerTank)) {
            amount *= actor.ownerTank.duelFactor(this, isWeapon && !options?.isPoison);
        }
        const beforeCrystal = amount;
        if (this._elem !== null && !options?.isPoison && !options?.isReflected && !this.isUnkillable()) {
            const hasSb = Boolean(
                actor?.ownerTank?._effects?.summary.hasShieldbreaker ??
                (source ?? actor?.sourceEntity)?.resolveCombatOwnerLiving()?._effects?.summary.hasShieldbreaker
            );
            if (!hasSb) {
                amount = this._elem.absorbCrystalShield(amount, options?.damageElement ?? null, this.game.tick);
                if (amount <= 0) {
                    // Full Crystal Shield block: keep block flash and mob alert without inflating hull damage,
                    // kill/assist history, DamageMeter, or Expedition loot hits.
                    if (
                        !options?.isReactionPeriodic &&
                        this.lastDamageAnimationTick !== this.game.tick &&
                        !(this.styleData.values.flags & StyleFlags.hasNoDmgIndicator)
                    ) {
                        this.styleData.flags ^= StyleFlags.hasBeenDamaged;
                        this.lastDamageAnimationTick = this.game.tick;
                    }
                    this.onCrystalShieldBlocked(beforeCrystal, source, actor);
                    return;
                }
            }
        }
        amount = this.beforeHullDamage(amount, source, actor, options);
        if (amount <= 0) return;

        if (!this.isProjectileFlag && !this.isDummy()) {
            this.damageHistory.recordDamage(this.getSelfActorKey(), this.relationsData.values.team, actor, this.game.tick);
        }

        // Plays the damage flash animation (skip per-tick poison / periodic reaction DoT so afflicted units stay readable)
        if (
            !isDotLike &&
            this.lastDamageAnimationTick !== this.game.tick &&
            !(this.styleData.values.flags & StyleFlags.hasNoDmgIndicator)
        ) {
            this.styleData.flags ^= StyleFlags.hasBeenDamaged;
            this.lastDamageAnimationTick = this.game.tick;
        }

        this.lastDamageTick = this.game.tick;
        if (!isDotLike) {
            this.lastNonPoisonDamageTick = this.game.tick;
        }
        const hpBefore = this.healthData.values.health;
        const unkillable = this.isUnkillable();
        const actualHpLost = unkillable ? amount : Math.max(0, Math.min(hpBefore, amount));
        if (options?.isContact) {
            options.contactDamage = actualHpLost;
            amount = actualHpLost;
        }
        let nextHealth = hpBefore - amount;

        // Execute threshold check (used by #17 Lynx active): lethal hit below threshold ignores Revive.
        // Training targets always keep at least 1 HP.
        const execThresh = options?.executeThreshold ?? 0;
        const maxHp = this.healthData.values.maxHealth;
        const executed = execThresh > 0 && maxHp > 0 && nextHealth / maxHp < execThresh;
        if (executed) {
            nextHealth = 0;
        }
        this.healthData.health = unkillable ? Math.max(1, nextHealth) : nextHealth;

        const isReflected = Boolean(options?.isReflected);
        const weaponIndex = options?.weaponIndex !== undefined ? options.weaponIndex : (source?.getMeterWeaponIndex() ?? -1);
        const meterShotId = options?.meterShotId !== undefined ? options.meterShotId : (source?.getMeterShotId() ?? 0);
        const skillSlot = options?.skillSlot !== undefined ? options.skillSlot : (source?.getMeterSkillSlot() ?? null);
        const rawPreMitigation =
            options?.preMitigationDamage !== undefined && Number.isFinite(options.preMitigationDamage)
                ? options.preMitigationDamage
                : amount;
        // Contact reflections exclude both overkill and the part absorbed before reaching the hull.
        const fullHit = options?.isContact ? beforeCrystal : amount;
        const hitShare = !unkillable && fullHit > actualHpLost ? actualHpLost / fullHit : 1;
        if (options?.isContact) options.contactShare = hitShare;
        const preMitigationDamage = rawPreMitigation * hitShare;

        // Active skill damage hook (NOT gated by EMP — ongoing active skills continue until completion)
        this.onActiveDamaged(actualHpLost, preMitigationDamage, source, actor, isDotLike, isSkill, isReflected);

        // Notify passive damage hooks (skipped during EMP inside PassiveController)
        this.onPassiveDamaged(actualHpLost, source, actor, isDotLike, Boolean(options?.isCrit));
        const credited = actualHpLost / (options?.roundScale ?? 1);
        if (attackerTank && attackerTank !== this && Entity.exists(attackerTank) && actualHpLost > 0) {
            if (!isSecondary) {
                attackerTank.onPassiveDealDamage(this, credited, source, isWeapon, isSkill, isDotLike);
                LivingEntity.onWeaponDamageDealt?.(
                    attackerTank as TankBody, this, credited, source, options, isWeapon, isSkill, isDotLike
                );
            }
            if (isWeapon && !isSecondary && actor?.ownerTank?.fangShare && source?.weaponRarity !== undefined) {
                actor.ownerTank.healFang(this, Math.min(credited, hpBefore), source.weaponRarity);
            }
        }
        if ((this.entityTags & EntityTags.isTank) !== 0 && actualHpLost > 0) {
            this.game.arena?.onTankDamaged?.(this, actualHpLost, actor);
        }
        if (actualHpLost > 0 && this.isDamageMeterUnit()) {
            this.game.arena?.onCombatDamageSettled?.({
                victim: this,
                source,
                sourceActor: actor,
                amount: credited,
                isWeapon,
                isSkill,
                isPoison: isDotLike,
                isReaction: Boolean(options?.isReaction),
                reactionKind: options?.reactionKind ?? null,
                reactionSplits: options?.reactionSplits,
                weaponIndex,
                meterShotId,
                skillSlot,
            });
        }

        if (unkillable) {
            return;
        }

        if (this.healthData.health <= 0.0001) {
            if (this.reviveProvider?.tryPreventDeath(this, amount, executed, this.game.tick)) {
                return;
            }

            this.healthData.health = 0;

            if (source?.isProgramShot && (this.entityTags & EntityTags.isMob) && !this.isProjectile() &&
                isWeapon && !isDotLike && !options?.isReaction && !isSecondary && !isReflected && nextHealth <= 0.0001) {
                this.lethalProgramHit = source;
            }
            const attribution = this._damageHistory !== null
                ? this._damageHistory.buildAttribution(
                    this,
                    this.getSelfActorKey(),
                    this.relationsData.values.team,
                    actor,
                    source,
                    this.game.tick
                )
                : {
                    victim: this,
                    killer: actor,
                    weapon: source,
                    assists: [],
                    tick: this.game.tick,
                };

            let killer: ObjectEntity | null = attribution.killer?.ownerTank ?? source ?? attribution.killer?.sourceEntity ?? null;
            if (killer && !(killer.entityTags & EntityTags.isTank)) {
                while (ObjectEntity.isObject(killer.relationsData.values.owner) && killer.relationsData.values.owner.hash !== 0) {
                    killer = killer.relationsData.values.owner;
                }
            }

            const isKill = this.countsAsKill();
            if (isKill) {
                this.lastKillAttribution = attribution;
                this.game.onKillAttributed?.(attribution);
                this.game.arena?.onKillAttributed?.(attribution);
                this.fireKillWatchers(attribution);

                const killerTank: LivingEntity | null = attribution.killer?.ownerTank ?? null;
                if (killerTank && killerTank !== this && Entity.exists(killerTank)) {
                    killerTank.onPassiveKill(this, attribution);
                }
            }

            this.onPassiveDeath(LivingEntity.isLive(killer) ? killer : null, attribution);
            if (this._effects !== null) {
                const embers = this._effects.consumeEmbers(this.game.tick);
                if (embers) LivingEntity.onEmberDeath?.(this, embers);
            }

            if (LivingEntity.isLive(killer)) {
                this.onDeath(killer);
            } else if ((this.entityTags & EntityTags.isTank) !== 0) {
                // Even without a live killer entity (e.g. source-less Burn/Charged DoT after the mob
                // source was destroyed or omitted), a dying player tank must enter onDeath ->
                // death screen / respawn in all modes (including Expedition and Deep Spiral).
                this.onDeath(this);
            }

            // Player tanks grant kill credit/toast/score; shapes (and bosses) still grant diep score via onKill.
            // Deployables, drones, and projectiles grant neither kill attribution nor score.
            if (isKill || (this.entityTags & (EntityTags.isShape | EntityTags.isBoss)) !== 0) {
                if (source) {
                    source.onKill(this, source);
                } else if (attribution.killer?.ownerTank) {
                    attribution.killer.ownerTank.onKill(this, attribution.killer.ownerTank);
                }
            }
        }
    }

    /** Register a keyed callback invoked if this entity dies as a real player-tank kill (`countsAsKill()`). */
    public setKillWatcher(
        key: string,
        watcher: (victim: LivingEntity, attribution: KillAttribution, tick: number) => void
    ): void {
        if (!this.killWatchers) this.killWatchers = new Map();
        this.killWatchers.set(key, watcher);
    }

    public removeKillWatcher(key: string): void {
        this.killWatchers?.delete(key);
    }

    /**
     * Optional hook invoked when this entity deals collision damage to `victim`
     * (e.g. Ammit Slowing Sight, Frost Cannon freeze buildup, Venom Sprayer poison).
     * `postAttackDamage` is Step-1 scaled damage before target vulnerability, DP, and Forcefield.
     */
    public onCollisionHit(_victim: LivingEntity, _damageDealt: number, _postAttackDamage: number = _damageDealt): void {}

    /** Called when the entity kills another via collision. */
    public onKill(entity: LivingEntity, weapon: LivingEntity) {}

    /** Called when the entity is killed via collision */
    public onDeath(killer: LivingEntity) {}

    /** Hook invoked right after Crystal Shield absorption and right before real hull HP deduction. */
    protected beforeHullDamage(
        amount: number,
        _source: LivingEntity | null,
        _actor: CombatActorRef | null,
        _options?: ReceiveDamageOptions
    ): number {
        return amount;
    }

    /** Hook invoked when a Crystal Shield absorbs 100% of an incoming hit (0 real hull HP lost). */
    protected onCrystalShieldBlocked(
        _absorbed: number,
        _source: LivingEntity | null,
        _actor: CombatActorRef | null
    ): void {}

    /** Active & passive skill hooks overridden by TankBody (keeps Live.ts free of circular runtime imports). */
    public onActiveDamaged(
        _amount: number,
        _preMitigationDamage: number,
        _source: LivingEntity | null,
        _sourceActor: CombatActorRef | null,
        _isPoison: boolean,
        _isSkill: boolean,
        _isReflected: boolean
    ): void {}
    /** Elemental resistance profile for mobs and world training dummies (null for player tanks and Sandbox dummies). */
    public getElementalResistanceTarget(): { readonly rarity: number; readonly kind: string | null } | null {
        return null;
    }

    /**
     * True for PvE armor targets (Expedition/Spiral/Colosseum non-projectile mobs and world training dummies)
     * whose effective Defense Points mitigate player Poison/Burn and transformative elemental reactions,
     * while preserving Defense Point exemption for player tanks (PvP) and Sandbox dummies.
     */
    public isPveDefenseTarget(): boolean {
        return false;
    }

    /** True for player tanks and player-owned projectiles/weapons (mob resistance & PvE talents apply only to these). */
    public isPlayerCombatSource(): boolean {
        return false;
    }

    /** Fractional ignored base elemental resistance (0..0.42) from the Elemental Pierce talent. */
    public getElementalPierce(): number {
        return 0;
    }

    /** Fractional PvE elemental damage bonus (0..0.28) from the Elemental Damage talent. */
    public getElementalDamageBonus(): number {
        return 0;
    }

    /** Level (0..7) in the Critical talent line. */
    public getCritLevel(): number {
        return 0;
    }

    /** Bonus physical crit chance (0..1+) from core kits / tempering / programmable barrels. */
    public getBonusCritChance(_target?: LivingEntity): number {
        return 0;
    }

    /** True on programmable-barrel hits where crit chance above 100% scales crit damage proportionally. */
    public allowsOvercrit(): boolean {
        return false;
    }

    /** Timed elemental resistance shred debuff applied by core skills (e.g. Typhon T4, Mauler Dark-Light Field). */
    public kitElemResShred = 0;
    public kitElemResShredUntil = 0;
    public applyElementalResistanceShred(amount: number, durationTicks: number, nowTick = this.game.tick): void {
        if (!Number.isFinite(amount) || amount <= 0 || durationTicks <= 0 || this.isSpawnProtected() || this.isSandboxGodMode()) return;
        const until = nowTick + Math.round(durationTicks);
        if (nowTick >= this.kitElemResShredUntil || amount >= this.kitElemResShred) {
            this.kitElemResShred = amount;
        }
        this.kitElemResShredUntil = Math.max(this.kitElemResShredUntil, until);
    }
    public getElementalResistanceShred(nowTick = this.game.tick): number {
        return nowTick < this.kitElemResShredUntil ? this.kitElemResShred : 0;
    }

    /** Timed independent field vulnerability debuff applied by core zones (e.g. Mauler Dark-Light Field, Siren T6 Blizzard). */
    public kitFieldVuln = 0;
    public kitFieldVulnUntil = 0;
    public applyFieldExtraVuln(amount: number, durationTicks: number, nowTick = this.game.tick): void {
        if (!Number.isFinite(amount) || amount <= 0 || durationTicks <= 0 || this.isSpawnProtected() || this.isSandboxGodMode()) return;
        const until = nowTick + Math.round(durationTicks);
        if (nowTick >= this.kitFieldVulnUntil || amount >= this.kitFieldVuln) {
            this.kitFieldVuln = amount;
        }
        this.kitFieldVulnUntil = Math.max(this.kitFieldVulnUntil, until);
    }
    public getFieldExtraVuln(nowTick = this.game.tick): number {
        return nowTick < this.kitFieldVulnUntil ? this.kitFieldVuln : 0;
    }

    /** Overridden on TankBody for core kit damage/armor/hardness modifiers. */
    public getKitDamageBonusAgainst(_target: LivingEntity, _source: LivingEntity): number { return 0; }
    public getKitExtraVulnAgainst(_target: LivingEntity, _source: LivingEntity): number { return 0; }
    public getKitArmorIgnoreAgainst(_target: LivingEntity, _isWeapon: boolean): number { return 0; }
    public getKitHardnessIgnoreAgainst(_target: LivingEntity, _isWeapon: boolean): number { return 0; }
    public onElementTriggered(_target: LivingEntity, _tick: number): void {}

    public onPassiveDamaged(_amount: number, _source: LivingEntity | null, _sourceActor: CombatActorRef | null, _isPoison: boolean, _isCrit = false): void {}
    public onPassiveDealDamage(
        _victim: LivingEntity,
        _amount: number,
        _source: LivingEntity | null,
        _isWeapon: boolean,
        _isSkill: boolean,
        _isPoison: boolean
    ): void {}
    public onPassiveKill(_victim: LivingEntity, _attribution: KillAttribution): void {}
    public onPassiveDeath(_killer: LivingEntity | null, _attribution: KillAttribution): void {}

    /** Runs at the end of each tick. Advances status effects, elemental gauges, physics, and regeneration. */
    public applyPhysics() {
        const eff = this._effects;
        const hVals = this.healthData.values;

        if (eff === null && this._elem === null) {
            // Fast path for unaffected bullets, traps, drones, and shapes (98%+ of living entities)
            super.applyPhysics();
            const hp = hVals.health;
            if (hp <= 0) {
                this.destroy(true);
                if (this.damagedEntities.length !== 0) this.damagedEntities.length = 0;
                return;
            }
            const maxHp = hVals.maxHealth;
            if (hp < maxHp) {
                let nextHp = hp + this.regenPerTick;
                if (this.naturalRegen && this.game.tick - this.lastDamageTick >= 750) {
                    nextHp += maxHp / 250;
                }
                this.healthData.health = nextHp > maxHp ? maxHp : nextHp;
            } else if (hp > maxHp) {
                this.healthData.health = maxHp;
            }
            if (this.damagedEntities.length !== 0) {
                this.damagedEntities.length = 0;
            }
            return;
        }

        if (eff !== null && eff.hasTimedOrDynamicState) {
            const poisonEvents = eff.tick(this.game.tick);
            const pLen = poisonEvents.length;
            if (pLen > 0) {
                for (let i = 0; i < pLen; i++) {
                    const ev = poisonEvents[i];
                    if (hVals.health <= 0.0001) break;
                    if (this.damageReduction === 0 || eff.summary.isPhased || ev.sourceActor?.ownerTank?.isPhased()) continue;
                    const applyPveDefense = ev.isPlayerSource && this.isPveDefenseTarget();
                    const settled = computeSettledDamage({
                        rawDamage: ev.rawDamage,
                        isPoison: true,
                        ignoreDefense: !applyPveDefense,
                        attackerDamageBoost: 0,
                        attackerSuppression: 0,
                        targetVulnerability: eff.summary.vulnerability,
                        targetDefensePoints: applyPveDefense ? this.getEffectiveDefensePoints() : 0,
                        targetForcefieldReduction: this.getForcefieldReduction(),
                        targetPhased: false,
                    });
                    let finalDamage = settled.finalDamage;
                    let preMitigationDamage = settled.preMitigationDamage;
                    if (ev.damageElement !== null) {
                        const elemVulnMul = elementalVulnerabilityFactor(this, ev.damageElement);
                        if (ev.isPlayerSource) {
                            const ownerTank = ev.sourceActor?.ownerTank;
                            const pierce = ownerTank && ownerTank.hash !== 0 ? ownerTank.getElementalPierce() : ev.elementalPierce;
                            const res = elementTargetResistance(this, ev.damageElement, pierce, null);
                            const elemBonus = ownerTank && ownerTank.hash !== 0 ? ownerTank.getElementalDamageBonus() : ev.elementalDamageBonus;
                            const elemMul = isPveCombatTarget(this) && Number.isFinite(elemBonus) && elemBonus > 0 ? 1 + elemBonus : 1;
                            const scale = res * elemMul * elemVulnMul;
                            finalDamage *= scale;
                            preMitigationDamage *= scale;
                        } else if (elemVulnMul !== 1) {
                            finalDamage *= elemVulnMul;
                            preMitigationDamage *= elemVulnMul;
                        }
                    }
                    this.receiveDamage(ev.sourceActor?.sourceEntity ?? null, finalDamage, {
                        isPoison: true,
                        isWeapon: ev.isWeapon,
                        isSkill: ev.isSkill,
                        weaponIndex: ev.weaponIndex,
                        skillSlot: ev.skillSlot,
                        preMitigationDamage,
                        sourceActor: ev.sourceActor,
                        damageElement: ev.damageElement,
                    });
                }
            }
        }

        if (this._elem !== null) {
            stepEntityElements(this, this.game.tick);
        }

        const sum = eff !== null ? eff.summary : null;
        const speedMul = sum !== null ? sum.speedMul : 1;
        if (speedMul !== 1 && (this.entityTags & EntityTags.isTank) === 0 && (this.velocity.x !== 0 || this.velocity.y !== 0)) {
            this.velocity.x *= speedMul;
            this.velocity.y *= speedMul;
            super.applyPhysics();
            if (speedMul > 0) {
                const inv = 1 / speedMul;
                this.velocity.x *= inv;
                this.velocity.y *= inv;
            }
        } else {
            super.applyPhysics();
        }

        const hp = hVals.health;
        if (hp <= 0) {
            this.destroy(true);

            if (this.damagedEntities.length !== 0) this.damagedEntities.length = 0;
            return;
        }

        // Regeneration (scaled by Rust effect: regenMul = 1 - min(1, rustSum))
        const maxHp = hVals.maxHealth;
        if (sum !== null && sum.frenzyStacks === FRENZY.stacks && this.talents?.edgerunner) {
            // Loss of control replaces both forms of natural regeneration. Healing and damage timers are independent.
            const floor = maxHp * FRENZY.floor / 100;
            if (hp > floor) this.healthData.health = Math.max(floor, hp - maxHp * FRENZY.loss / (100 * SERVER_TPS));
        } else if (hp < maxHp) {
            const regenMul = sum !== null ? 1 - sum.rustPenalty : 1;
            if (regenMul > 0) {
                let nextHp = hp + this.talentRegen() * regenMul;
                // Regen boost after 30s
                const delay = this.talents?.aid?.delay ?? 30;
                if (this.naturalRegen && this.game.tick - this.lastDamageTick >= delay * 25) {
                    nextHp += (maxHp / 250) * regenMul;
                }
                this.healthData.health = nextHp > maxHp ? maxHp : nextHp;
            }
        } else if (hp > maxHp) {
            this.healthData.health = maxHp;
        }

        if (this.damagedEntities.length !== 0) {
            this.damagedEntities.length = 0;
        }
    }

    /** Only drones and harpoons need cleanup when their owner travels. */
    protected static readonly travelProjectiles = new WeakMap<CameraEntity, Set<LivingEntity>>();
    private travelGroup?: Set<LivingEntity>;
    protected trackForTravel(owner: CameraEntity) {
        let shots = LivingEntity.travelProjectiles.get(owner);
        if (!shots) {
            shots = new Set<LivingEntity>();
            LivingEntity.travelProjectiles.set(owner, shots);
        }
        this.travelGroup = shots;
        shots.add(this);
    }

    public override delete() {
        this.travelGroup?.delete(this);
        clearElementState(this);
        super.delete();
    }

    public tick(tick: number) {
        super.tick(tick);
    }
}
import type { TalentRules } from "../../../shared/src/catalog/talentTree";
