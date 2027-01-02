import { EXPEDITION as catalog, isRoundSpecies, mobChargeScale, mobDefensePoints, mobFarRange, mobHardness, mobHealth, mobRadius, mobReach, mobShotSpeedScale, mobSizeDelta, mobStopRange, mobWallRadius, pool, roundFloor, roundThickness, shellLook, type BossKind, type Species, type Trait } from "../../../shared/src/catalog/expedition";
import { mobAffinity } from "../../../shared/src/catalog/affinities";
import type { EffectId } from "../../../shared/src";
import { withinSpawnRange } from "../../../shared/src/expedition";
import type { ApplyEffectOptions, ApplyEffectResult } from "../coretank/effects";
import { livingInCircle } from "../coretank/abilities/area";
import { computeSettledDamage, type CombatActorRef, type HitKind } from "../coretank/damage";
import { applyElementTouch, clearElementState, evaluateElementHit, hasActiveDendroCores, settleElementEvents, triggerDendroCoresOnSegment } from "../coretank/elementCombat";
import { recordMobCritPopup } from "../coretank/sandbox/TargetDummy";
import { computeProjectileAttackMultiplier, pastShields } from "../coretank/shields/absorption";
import { makeSkill, type SuperSkill, type Point } from "./SuperSkills";
import type { BossMoves } from "./BossMoves";
import type { MobMoves } from "./MobMoves";
import { freeWay, solidContact } from "../Physics/SolidWalls";
import { AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ, BLIND_VISION_RADIUS, isBetterAutoAimCandidate, isTargetTargetableByAutoAim } from "../coretank/vision";
import type { Entity } from "../Native/Entity";
import type ObjectEntity from "../Entity/Object";
import { NameGroup } from "../Native/FieldGroups";
import LivingEntity, { TANK_MAX_DAMAGE_MULTIPLIER, type ReceiveDamageOptions } from "../Entity/Live";
import type TankBody from "../Entity/Tank/TankBody";
import { Color, EntityTags, NameFlags, PhysicsFlags, PositionFlags, StyleFlags } from "../Const/Enums";
import type { Fields } from "./Fields";
import type { Group } from "./Population";
import type { MobChange, MobSide } from "./allegiance";
import { WEAPON_BY_ID, type WeaponId } from "../../../shared/src/catalog/weapons";

const colors: Partial<Record<Species, Color>> = {
    fallenTank: Color.Fallen, fallenOverlord: Color.Fallen, fallenBooster: Color.Fallen,
    alphaPentagon: Color.EnemyPentagon, mirror: Color.Neutral, wraith: Color.Fallen,
    sentry: Color.Fallen, rogueTank: Color.Fallen, shieldBearer: Color.EnemyPentagon, defender: Color.EnemyTriangle,
    rocketNest: Color.Fallen, carrier: Color.Fallen, mine: Color.EnemyTriangle, shell: Color.EnemyTriangle,
    square: Color.EnemySquare, triangle: Color.EnemyTriangle, pentagon: Color.EnemyPentagon, hive: Color.EnemySquare,
    summoner: Color.EnemySquare, cube: Color.EnemySquare, ward: Color.EnemySquare, sandWyrm: Color.EnemyPentagon,
    frostCrystal: Color.TeamBlue, venomStar: Color.TeamGreen, venomShot: Color.TeamGreen,
};

/** Shots of mobs that a Crystal Cluster breaks up. */
const REFRACTED: ReadonlySet<Species> = new Set<Species>(["shell", "missile", "venomShot"]);
const SHOTS: ReadonlySet<Species> = new Set([...REFRACTED, 'stone', 'mine', 'minion', 'bolt', 'torpedo']);
const MECHANISM_SPECIES: ReadonlySet<Species> = new Set<Species>(["rod", "egg", "relay", "vent", "blade", "ward", "icePillar", "cluster"]);
const { aggression } = catalog;
const exempt = new Set<Species>(["courier", "thicket", "cluster", "barrel", "sporecap", "tombstone", "repairer", "ward", "blade"]);
const huntSpeeds: Partial<Record<Species, number>> = { ...aggression.speed, shieldBearer: catalog.species.shieldBearer.drift };

export class Mob extends LivingEntity {
    public allegiance?: MobSide;
    private previousSide?: { owner: Entity | null; team: Entity | null; noCollision: number; aggressive: boolean };
    public change?: MobChange;
    public visitedFields?: WeakSet<object>;
    public get rewardBody(): Mob { return this.change?.original ?? this; }
    public get home(): { readonly x: number; readonly y: number } { return { x: this.homeX, y: this.homeY }; }
    /** An elite stays one while it has another shape. */
    public get isElite() { return pool(this.rewardBody.kind)?.rule.xpMultiplier === catalog.elite.xpMultiplier; }
    private foesAt = -1;
    private foesNow: LivingEntity[] = [];
    public get foes(): LivingEntity[] {
        if (!this.allegiance) return this.zone.targets;
        // Moves ask several times a tick, and each search covers the whole zone.
        if (this.foesAt !== this.game.tick) {
            this.foesAt = this.game.tick;
            this.foesNow = this.allegiance.targets(this, this.zone);
        }
        return this.foesNow;
    }

    /** Use the species' actual subclass and move book. Retiring a body never runs the kill path. */
    public replaceBody(change: MobChange, kind: Species, original: Mob, cube: boolean, restore = false) {
        const { x, y, angle } = this.positionData.values;
        const body = this.zone.spawnMob(kind, this.rarity, x, y, restore ? [...original.traits] : undefined);
        const hp = body.healthData;
        if (restore || cube) hp.maxHealth = original.healthData.maxHealth;
        hp.health = hp.maxHealth * (this.healthData.health / this.healthData.maxHealth);
        body.homeX = original.homeX;
        body.homeY = original.homeY;
        body.positionData.angle = angle;
        body.group = this.group;
        body.master = this.master;
        body.master?.summons.add(body);
        body.expires = this.expires;
        body.isPiece = this.isPiece;
        body.isRisen = this.isRisen;
        body.keepsMoves = this.keepsMoves;
        body.visitedFields = this.visitedFields;
        body.lastDamageTick = this.lastDamageTick;
        body.lastNonPoisonDamageTick = this.lastNonPoisonDamageTick;
        body._effects = this._effects;
        body._effects?.transferTo(body);
        body._elem = this._elem;
        body._damageHistory = this._damageHistory;
        this._effects = this._elem = this._damageHistory = null;
        for (const [player, hit] of this.hits) body.hits.set(player, hit);
        if (cube) {
            body.moves = undefined;
            body.nameData.name = "mob:cube:0";
            body.physicsData.size = catalog.species.cube.radius;
            body.orders = () => body.stroll(body.game.tick, catalog.species.square.drift, true);
        } else if (restore) {
            body.physicsData.size = original.physicsData.size;
            body.fallen = original.fallen;
            body.weapon = original.weapon;
            body.damagePerTick = original.damagePerTick;
            if (body.fallen || body.weapon) body.setLook(body.fallen ?? body.weapon!);
        }
        if (this.group) {
            const index = this.group.members.indexOf(this);
            if (index !== -1) this.group.members[index] = body;
        }
        this.zone.replaceMob(this, body);
        body.change = change;
        this.change = undefined;
        this.forgetFriend();
        this.destroy(false);
        return body;
    }

    public forgetFriend() {
        if (!this.zone.friends.delete(this)) return;
        const i = this.zone.targets.indexOf(this);
        if (i >= 0) this.zone.targets.splice(i, 1);
    }

    public switchSide(side?: MobSide) {
        if (this.allegiance === side) return;
        this.moves?.cancel();
        this.skill?.cancel();
        this.alerted = this.quarry = this.spiralQuarry = this.retryCharge = undefined;
        this.endWarning();
        this.charge = -Infinity;
        this.returnSince = undefined;
        this.halt();
        this.forgetFriend();
        this.takeSide(side);
        if (side?.owner) {
            this.zone.friends.add(this);
            this.zone.targets.push(this);
        }
        if (side) this.aggressive = !exempt.has(this.kind);
        for (const child of this.summons) if (!child.isProjectile() || child.isDrone()) child.takeSide(side);
    }

    private takeSide(side?: MobSide) {
        this.allegiance = side;
        this.foesAt = -1;
        if (!side) {
            const saved = this.previousSide;
            if (!saved) return;
            this.relationsData.owner = saved.owner;
            this.relationsData.team = saved.team;
            this.physicsData.flags = (this.physicsData.flags & ~PhysicsFlags.noOwnTeamCollision) | saved.noCollision;
            this.aggressive = saved.aggressive;
            this.previousSide = undefined;
            return;
        }
        this.previousSide ??= {
            owner: this.relationsData.values.owner, team: this.relationsData.values.team,
            noCollision: this.physicsData.values.flags & PhysicsFlags.noOwnTeamCollision, aggressive: this.aggressive,
        };
        this.relationsData.owner = side.owner;
        this.relationsData.team = side.owner?.relationsData.values.team ?? this.master ?? this;
        this.physicsData.flags |= PhysicsFlags.noOwnTeamCollision;
        if (side.egg) {
            this.zone.mobs.delete(this);
            this.game.entities.markProgramShot(this);
            this.weaponRarity = side.egg.rarity;
            if (this.game.arena.playerDamage) this.combatScale = { weapon: side.egg.rarity, camera: side.egg.caster.tank.cameraEntity };
        }
    }

    public inheritSide(parent: Mob) {
        if (parent.allegiance) this.takeSide(parent.allegiance);
    }

    public nameData: NameGroup = new NameGroup(this);
    public readonly hits = new Map<LivingEntity, { damage: number; tick: number }>();
    private hardness: number;
    private thickness: number;
    private charge = -Infinity;
    private chargeWarn: number = catalog.charge.warn;
    private crowdedUntil = -Infinity;
    private direction = 0;
    protected readonly label = `mob:${this.kind}:${this.rarity}`;
    public readonly isBoss = this.kind in catalog.bosses;
    protected aggressive: boolean;
    private quarry?: LivingEntity;
    private spiralQuarry?: LivingEntity;
    private spiralLookAt = 0;
    private alerted?: LivingEntity;
    private alertUntil = 0;
    private nextAlert = 0;
    protected get ordinary() { return this.rarity !== 7 && this.aggressive; }
    protected warned?: LivingEntity;
    private warningEnd = Infinity;
    protected retryAt = 0;
    private retryCharge?: LivingEntity;
    protected nextAttack = 0;
    protected nextSpawn = 0;
    private drumUntil = 0;
    private drumProgress = 0;
    public brain?: BossMoves;
    public moves?: MobMoves;
    protected readonly summons = new Set<Mob>();
    protected shotLimit = Infinity;
    private shellSpeed: number = catalog.ruins.speed;
    protected master?: Mob;
    private expires = Infinity;
    private previousPart?: Mob;
    /** What it spawned with; the pieces of a mob that splits join it. */
    public group?: Group;
    /** Left over from a mob that split. That one was worth everything, so that a piece gives and counts nothing. */
    protected isPiece = false;
    /** A Tombstone has brought it back. The first time was worth everything. */
    private isRisen = false;
    /** A summoned mob that fights on its own terms, such as an Uncast of the Heart of the Forge. */
    private keepsMoves = false;
    private iceUntil = 0;
    private shieldRaised = false;
    public weapon?: WeaponId;
    /** Optional move-specific elemental key (e.g. `"defender:cannon"`, `"icebreaker:wake"`) overriding species affinity. */
    public elementMove?: string;
    private reverseAt = 0;
    public thrownShield?: Mob;
    public repairShield = 0;
    private repairUntil = 0;
    private recall = Infinity;
    private fallen?: typeof catalog.citadel.variants[number];
    public get variant() { return this.fallen; }
    /** What is left of a skill's knockback; move() would otherwise overwrite it. */
    private pushX = 0;
    private pushY = 0;
    private returnSince?: number;
    private wallSide = 0;
    private wallTick = 0;
    private tangent = 0;
    protected skill?: SuperSkill;
    private downUntil = 0;
    private beforeDown = "";
    private elemPrevX = 0;
    private elemPrevY = 0;
    private elemPrevTick = -1;
    protected get staggered() { return this.game.tick < this.downUntil; }

    public stunned(ticks: number) {
        if (!this.downUntil) this.beforeDown = this.nameData.name;
        this.downUntil = Math.max(this.downUntil, this.game.tick + ticks);
        this.effects.stagger(this.game.tick, ticks, catalog.superSkills.vulnerable);
        this.nameData.name = this.fallen ? `${this.label}:${this.fallen}:down` : this.label + ":down";
        this.halt();
    }

    public halt() {
        this.pushX = this.pushY = this.contactKbX = this.contactKbY = this.velocity.x = this.velocity.y = 0;
    }

    public override cancelInwardVelocity(nx: number, ny: number, elasticity = 0): void {
        super.cancelInwardVelocity(nx, ny, elasticity);
        if (this.pushX !== 0 || this.pushY !== 0) {
            const inward = Math.min(0, this.pushX * nx + this.pushY * ny);
            if (inward < 0) {
                this.pushX -= inward * nx;
                this.pushY -= inward * ny;
            }
        }
    }
    public recover() {
        this.downUntil = 0;
        this._effects?.clearStagger(this.game.tick);
    }

    public override applyPhysics() {
        if (this.armedAt === this.game.tick) return;
        if (this.contactStartX === undefined && this.isProjectile()) this.resetContactStart();
        if (
            this.isProjectileFlag &&
            this.isPhysical &&
            this.physicsData.values.sides > 0 &&
            !(this.positionData.values.flags & PositionFlags.canMoveThroughWalls)
        ) {
            this.elemPrevX = this.positionData.values.x;
            this.elemPrevY = this.positionData.values.y;
            this.elemPrevTick = this.game.tick;
        }
        if (this.game.tick < this.downUntil || this.skill?.holds || this.brain?.holds || this.moves?.holds || this.inFormation) this.halt();
        super.applyPhysics();
        this.brain?.limitPosition();
    }

    /** A cast can stop movement without making the hull safe. A non-solid sweep owns its own hits. */
    protected get tankContactDamage(): number {
        if (this.staggered || this.inFormation || this.orbiting || (this.sweeping && !this.ramming) || this.brain?.replacesContact) return 0;
        return this.damagePerTick;
    }

    /** Projectile wear and contacts with deployables follow their own rules. */
    protected otherCollisionDamage(other: LivingEntity): number {
        if (!other.isProjectile() && (this.inFormation || this.staggered || this.skill?.replacesContact || this.brain?.replacesContact)) return 0;
        return super.getCollisionDamageAgainst(other);
    }

    public override getCollisionDamageAgainst(other: LivingEntity) {
        if (this.change?.cube && (!other.isProjectile() || other.isDrone())) return 0;
        if (this.allegiance && !other.isProjectile() && !this.allegiance.hostile(other)) return 0;
        const tank = (other.entityTags & EntityTags.isTank) !== 0 || (other.entityTags & EntityTags.isMob) !== 0 && !other.isProjectile();
        if (tank && !this.isProjectile()) {
            return this.tankContactDamage * (this.physicsData.values.pushFactor ? 1 : catalog.contact.hazardShare);
        }
        const base = this.otherCollisionDamage(other);
        return tank && isRoundSpecies(this.kind) ? base * catalog.roundHarm : base;
    }

    /** A swept charge owns its contacts until the last step. Projectiles can still stop the attacker. */
    private sweeping = false;
    /** A Boss that rams runs over other mobs, but not through tanks. */
    private ramming = false;
    /** The leader advances the whole formation on one clock. */
    public inFormation = false;
    public orders?: () => void;
    /** The Hive's diving drones only strike their marked target. Plates still intercept the flight. */
    public diveTarget?: LivingEntity;
    public orbiting = false;
    public onBroken?: () => void;
    public onLanding() {}
    public sweep(on: boolean, solid = false) {
        this.hasCustomCollision = this.sweeping = on;
        this.ramming = on && solid;
    }
    public override shouldCollideWith(other: ObjectEntity) {
        if (this.orbiting || this.leaving?.has(other)) return false;
        if (other === this.diveTarget) return this.foes.includes(this.diveTarget) && this.canStrike(this.diveTarget, this.positionData.values);
        if (this.sweeping && this.kind==="mine" && (this.master?.kind==="seamine" || this.master?.kind==="icebreaker")) {
            return other.isProjectile() || !!(other.physicsData.flags & PhysicsFlags.isSolidWall);
        }
        return !this.sweeping || other.isProjectileFlag || !(other.entityTags & (this.ramming ? EntityTags.isMob : EntityTags.isTank | EntityTags.isMob));
    }

    get phase() {
        const percent = this.healthData.health * 100 / this.healthData.maxHealth;
        if (!this.isBoss) return 0;
        const thresholds = this.rarity !== 7 ? catalog.bosses[this.kind as BossKind].thresholds :
            this.kind === "champion" ? catalog.champion.superThresholds : catalog.citadel.superThresholds;
        return 1 + thresholds.filter(n => percent <= n).length;
    }

    constructor(protected zone: Fields, public kind: Species, public rarity: number,
                protected homeX: number, protected homeY: number,
                private traits: readonly Trait[] = catalog.species[kind].traits,
                Skill?: new (mob: Mob, zone: Fields) => SuperSkill) {
        super(zone.game);
        this.entityTags |= EntityTags.isMob;
        this.isProjectileFlag = SHOTS.has(kind);
        this.aggressive = !this.isBoss && !this.isProjectile() && this.countsAsKill() && !exempt.has(kind) &&
            (rarity >= aggression.fieldsFrom || this.zone.isSpiral || this.game.gamemode !== "expedition/fields");
        const spec = catalog.species[kind];
        this.relationsData.values.team = zone;
        this.nameData.values.name = this.label;
        this.nameData.values.flags = NameFlags.hiddenName;
        this.physicsData.values.size = mobRadius(kind, rarity);
        this.physicsData.values.sides = spec.sides;
        this.physicsData.values.absorbtionFactor = traits.includes("rooted") ? 0 : traits.includes("heavy") ? .01 : catalog.contact.give;
        this.styleData.values.color = colors[kind] ?? Color.EnemyCrasher;
        this.thickness = roundThickness(kind, rarity);
        this.healthData.values.health = this.healthData.values.maxHealth = mobHealth(kind, rarity);
        this.damagePerTick = spec.damage * catalog.damage[rarity];
        this.hardness = mobHardness(kind, rarity, traits);
        this.reducesHits = this.hardness > 0 || traits.includes("frontShield") || kind === "defender" || kind === "summoner";
        // A Boss heals when everybody has given up (Fields.updateBoss), not when a fight has a pause
        if (this.isBoss) this.naturalRegen = false;
        this.positionData.values.x = homeX;
        this.positionData.values.y = homeY;
        this.positionData.values.angle = zone.random() * Math.PI * 2;
        const [min,max] = catalog.spawn.spin;
        this.spin = (min + zone.random()*(max-min)) * (zone.random() < .5 ? -1 : 1);
        if (kind === "venomShot") this.shellSpeed = catalog.venom.speed;
        else if (kind === "missile") this.shellSpeed = catalog.ruins.missileSpeed;
        if (REFRACTED.has(kind)) this.refraction = "once";
        if (kind === "fallenTank") {
            const variants = catalog.citadel.variants;
            this.fallen = variants[Math.floor(zone.random() * variants.length)];
            this.nameData.values.name = `${this.label}:${this.fallen}`;
            if (this.fallen === "spike") this.damagePerTick *= 2;
        }
        if (kind === "rogueTank") {
            const choices = catalog.ruins.weapons;
            this.weapon = choices[Math.floor(zone.random() * choices.length)];
            this.nameData.values.name = `${this.label}:${this.weapon}`;
        }
        if (rarity === 7) this.skill = Skill ? new Skill(this,zone) : makeSkill(this, zone);
    }

    public override get roundThickness(): number { return this.thickness; }

    /** Sets or replaces the visual look segment (`mob:<kind>:<rarity>:<look>`). */
    public setLook(look: string): void {
        this.nameData.name = look ? `${this.label}:${look}` : this.label;
    }

    /** Gives a new round another health of its own. What its rarity asks for stays the least it has. */
    public setRoundHealth(base: number): void {
        const health = catalog.roundBulk * Math.max(base, roundFloor(this.kind, this.rarity));
        this.thickness = health / base;
        this.healthData.health = this.healthData.maxHealth = health;
    }
    public scaleRoundHealth(factor: number): void {
        this.setRoundHealth(factor * this.healthData.values.maxHealth / this.thickness);
    }
    public scaleBodyHealth(factor: number): void {
        const maxHp = Math.max(1, this.healthData.values.maxHealth * factor);
        this.healthData.values.maxHealth = maxHp;
        this.healthData.values.health = maxHp;
    }

    public override countsAsKill(): boolean {
        if (this.change?.original && this.change.original !== this) return this.change.original.countsAsKill();
        return !this.allegiance?.egg && !this.master && !this.isPiece && !this.isRisen && this.kind !== "egg" && this.kind !== "rod" && this.kind !== "relay" && this.kind !== "vent";
    }
    public override isSummonDamageSource() { return !!this.allegiance?.owner || super.isSummonDamageSource(); }
    public override getMeterWeaponIndex() { return this.allegiance?.egg?.caster.weaponIndex ?? super.getMeterWeaponIndex(); }
    public get otherPylon(): Mob | undefined { return undefined; }
    public clearArc() {}
    public attracted(): LivingEntity[] { return []; }
    public override get duelOwner(): Mob { return this.master?.duelOwner ?? this; }
    /** A shot is credited under its launcher's name, but keeps its own key: element cooldowns are counted per shot. */
    public override toCombatActorRef(): CombatActorRef {
        const ref = super.toCombatActorRef();
        return !this.allegiance?.owner && this.master && this.isProjectile() ? { ...ref, name: this.duelOwner.nameData.values.name } : ref;
    }
    public get timedFragment() { return this.isPiece; }
    public override isExpeditionBoss() { return this.isBoss; }
    public override isPveDefenseTarget() { return !this.isProjectile(); }
    public override getBaseDefensePoints(): number {
        return this.isPveDefenseTarget() ? mobDefensePoints(this.rarity) : 0;
    }
    public override getElementalResistanceTarget(): { readonly rarity: number; readonly kind: string | null } | null {
        return this.isProjectileFlag || this.isProjectile() ? null : { rarity: this.rarity, kind: this.kind };
    }

    private hasLiveWard(): boolean {
        for (const ward of this.summons) {
            if (ward.kind === "ward" && ward.hash !== 0 && ward.healthData.values.health > 0.0001) return true;
        }
        return false;
    }

    public override canReceiveElements(): boolean {
        return (
            this.hash !== 0 &&
            !this.deletionAnimation &&
            this.isPhysical &&
            this.physicsData.values.sides > 0 &&
            this.healthData.values.health > 0.0001 &&
            !this.isProjectileFlag &&
            !this.isProjectile() &&
            !this.isCover() &&
            this.damageReduction > 0 &&
            !this.isPhased() &&
            this.master?.thrownShield !== this &&
            !MECHANISM_SPECIES.has(this.kind) &&
            !(this.shieldRaised && this.hasLiveWard())
        );
    }

    public override isElementFreezeImmune(): boolean {
        return this.traits.includes("immuneFreeze");
    }

    public override isSuperMob(): boolean {
        return this.rarity === 7;
    }

    public override getElementWeaponId(): string | null {
        if (this.kind === "rogueTank" && this.weapon) return this.weapon;
        if (this.isProjectile() && this.master?.kind === "rogueTank" && this.master.weapon) return this.master.weapon;
        return null;
    }

    public override getElementMobKind(): string | null {
        if (this.elementMove) return this.elementMove;
        const name = this.nameData.values.name;
        if (this.kind === "repairer" && name.endsWith(":weld")) return "repairer:sparks";
        if (this.isProjectile()) {
            const parts = name.split(":");
            if (parts.length >= 4) {
                const look = parts[3];
                if (look === "firestone") return "catapult:fireStone";
                if (look === "acid") return "cloud:acid";
                const lookKey = `${this.kind}:${look}`;
                const lookAff = mobAffinity(lookKey);
                if (lookAff.element !== null || lookAff.blunt) return lookKey;
            }
            if (this.master) {
                const masterKey = `${this.master.kind}:${this.kind}`;
                const masterAff = mobAffinity(masterKey);
                if (masterAff.element !== null || masterAff.blunt) return masterKey;
            }
            const ownAff = mobAffinity(this.kind);
            if (ownAff.element !== null || ownAff.blunt) return this.kind;
            if (this.master) return this.master.kind;
        }
        return this.kind;
    }

    public override getElementRarity(): number {
        return this.rarity;
    }

    // Shots and drones follow the PvP rules for bullets and drones; every other mob counts as an enemy tank.
    public override isDrone() { return this.kind === "drone" || this.kind === "cube" || this.kind === "minion"; }
    public override isProjectile() { return this.isProjectileFlag || this.isDrone(); }
    public override isTankLikeTarget() { return !this.isProjectile(); }
    public override stopsAtWater() { return !this.isProjectile(); }
    public override entersShortcuts() { return this.isProjectile(); }
    public override getAutoAimPriority() { return this.isProjectile() ? 0 : 1; }
    public override isAutoAimTargetable() { return !this.isProjectileFlag || this.singleHit !== undefined && this.isDrone(); }
    /** Suppressing the launcher also weakens what it already fired. */
    public override resolveCombatOwnerLiving() {
        const owner = this.isProjectile() && this.master || this;
        return owner.hash && !owner.deletionAnimation ? owner : null;
    }

    public override applyEffect(effectId: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        // Wards are part of their Boss.
        if (effectId === "freeze" && this.traits.includes("immuneFreeze") || effectId === "poison" && this.traits.includes("immunePoison") ||
            (this.isBoss || this.kind === "ward") && catalog.bossImmune.includes(effectId)) {
            if (effectId === "levitate" && this.isBoss) {
                this.skill?.liftSkill(options);
                this.brain?.interrupt(options);
            }
            this.effects.tickImmuneEvents.push({ tick: this.game.tick, effectId });
            return { applied: false, effectId, reason: "immune" };
        }
        if (effectId === "cracked") options = { ...options, crackTarget: this.isBoss || this.rarity === 7 ? "resistant" : "mob" };
        const result = super.applyEffect(effectId, options);
        if (this.jammed) {
            this.skill?.interrupt();
            this.brain?.interrupt();
            this.moves?.interrupt();
            if (this.warned && this.kind !== "catapult") {
                this.interruptWarning();
                this.endWarning();
            }
        }
        if (this.held || this.returning && this._effects?.summary.isFrozen) this.move(0, 0);
        return result;
    }

    /** Lockdown, levitate, or elemental Freeze: no movement of its own, but skills can still push it. */
    public get held() { return (this._effects !== null && !this._effects.summary.canMove) || this.isElementallyFrozen(this.game.tick); }
    /** EMP or levitate: no charge, summons or ice ring. Unwarned guns still fire under EMP. */
    public get jammed() { return this._effects !== null && !this._effects.summary.canUseActiveSkill; }

    public override applyExternalKnockback(vx: number, vy: number) {
        const factor = this.physicsData.values.absorbtionFactor;
        this.pushX += vx * factor;
        this.pushY += vy * factor;
        this.velocity.add({ x: vx * factor, y: vy * factor });
    }

    public override bend(angle: number) {
        super.bend(angle);
        this.direction += angle;
        this.positionData.angle += angle;
    }

    public deflection = 0;
    public override deflect(angle: number) {
        this.deflection += angle;
        this.bend(angle);
    }

    public override refract(angle: number, share: number): Mob[] {
        if (this.master && this.master.summons.size + 2 > this.master.shotLimit) return [];
        this.refraction = "done";
        this.damagePerTick *= share;
        const { x, y } = this.positionData.values;
        return [-angle, angle].map(off => {
            const piece = this.zone.spawnMob(this.kind, this.rarity, x, y);
            piece.refraction = "done";
            piece.isProjectileFlag = true;
            piece.master = this.master;
            piece.inheritSide(this);
            piece.master?.summons.add(piece);
            piece.expires = this.expires;
            piece.shellSpeed = this.shellSpeed;
            piece.nameData.values.name = this.nameData.values.name;
            piece.elementMove = this.elementMove;
            piece.direction = piece.positionData.angle = this.direction + off;
            piece.damagePerTick = this.damagePerTick;
            piece.physicsData.values.size = this.physicsData.values.size;
            piece.thickness = this.thickness;
            piece.healthData.values.health = piece.healthData.values.maxHealth = this.healthData.values.health;
            return piece;
        });
    }

    public override drag(vx: number, vy: number, carry = true) {
        if (carry) {
            this.pushX += vx;
            this.pushY += vy;
        }
        super.drag(vx, vy);
    }

    public get rooted() {
        return this.traits.includes("rooted") || (catalog.rooted as readonly Species[]).includes(this.kind);
    }

    /** A Boss or Super counts all that a squad has done to it since it last had full health, whoever has died meanwhile. */
    public get remembers() { return this.zone.rewardsSquads && (this.isBoss || this.rarity === 7); }

    /** Some fixtures return to their anchor in act() even though shots still push them. */
    public get hullAbsorption() { return this.ramming || this.rooted || this.skill?.holds || this.brain?.holds || this.moves?.holds || this.game.tick < this.downUntil ? 0 : this.physicsData.values.absorbtionFactor; }

    /** The head and its segments form one body. Wards orbit through their own summoner. */
    public sharesBody(other: Mob) {
        if (this.kind === "sandWyrm" && other.kind === "sandWyrm") {
            return this.wyrmHead === other.wyrmHead;
        }
        return this.kind === "ward" && this.master === other || other.kind === "ward" && other.master === this;
    }

    private get wyrmHead(): Mob { return this.master?.kind === "sandWyrm" ? this.master : this; }

    /** Body contact without the generic knockback, for rolling Boulders. */
    public onMobContact(_other: Mob) {}

    public onTankContact(_tank: LivingEntity) {}

    /** For bodies that carry a collision impulse over into their next movement. */
    public onHullPush?(nx: number, ny: number, speed: number): void;

    public override outweighs() {
        return this.isBoss || this.rooted || this.traits.includes("heavy");
    }

    public override fieldPull(_tank: LivingEntity, heavy: number) {
        if (this.isBoss || this.rooted) return 0;
        return this.traits.includes("heavy") ? heavy : 1;
    }

    public override blocksHit(source: LivingEntity | null, options?: ReceiveDamageOptions) {
        return this.traits.includes("frontShield") && !this.thrownShield && !this.skill?.shieldDown && source !== null && !!options?.isWeapon && !options.isPoison && !options.fromAbove &&
            Math.cos(this.aim(source) - this.positionData.angle) >= Math.cos(catalog.ruins.halfArc) &&
            !source.resolveCombatOwnerLiving()?._effects?.summary.hasShieldbreaker;
    }

    public grantShield(share: number) {
        if (this.isBoss || this.rarity===7 || this.isProjectile() || !this.countsAsKill() || !this.isAutoAimTargetable()) return;
        const amount = this.healthData.maxHealth*share;
        if (this.game.tick<this.repairUntil && this.repairShield>amount) return;
        this.repairShield = amount;
        this.repairUntil = this.game.tick+catalog.mobMoves.repairer.lasts;
        this.reducesHits = true;
        this.styleData.flags |= StyleFlags.repairShield;
    }

    protected clearRepairShield() {
        this.repairShield = this.repairUntil = 0;
        this.styleData.flags &= ~StyleFlags.repairShield;
    }

    protected get soft() { return !!this.skill?.soft; }

    protected override reduceHit(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        if (this.blocksHit(source, options)) {
            // A front shield has no separate HP pool. Only a Sunder can damage the hull through it.
            if (!source || source.plateDamageFactor === 1) return 0;
            amount *= source.plateDamageFactor;
        }
        if (this.shieldRaised) for (const ward of this.summons) if (ward.kind === "ward" && ward.healthData.health > 0) return 0;
        if (this.kind === "defender" && !this.brain?.resting) amount *= 1 - catalog.defender.reduction;
        if (this.hardness > 0 && !this.isProjectile() && !this.soft) {
            amount -= this.hitHardness(this.hardness, source, options);
        }
        if (this.game.tick < this.drumUntil) amount *= catalog.drummer.taken;
        // The contact path calls reduceHit before capping damage to remaining HP.
        if (this.repairShield && amount>0 && this.game.tick<this.repairUntil) {
            const absorbed = Math.min(this.repairShield,amount);
            amount -= absorbed;
            this.repairShield -= absorbed;
            if (!this.repairShield) this.clearRepairShield();
        }
        return amount;
    }

    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        if (this.allegiance?.owner && (options?.sourceActor?.team ?? source?.relationsData.values.team) === this.relationsData.values.team) return;
        if (this.master?.thrownShield===this) return;
        if (this.kind==="rogueTank" && this.moves && amount>0 && !options?.isPoison && this.game.tick>=this.reverseAt &&
            (options?.isWeapon || source?.isWeaponProjectile())) {
            this.strafeUntil = 0;
            this.reverseAt = this.game.tick+catalog.mobMoves.rogueTank.reverse;
        }
        if (!options?.isReduced) amount = this.reduceHit(source, amount, options);
        if (amount <= 0) return;
        super.receiveDamage(source, amount, options);
    }

    /** Phase transition triggers on real post-shield hull HP loss, never on damage absorbed by a Crystal Shield. */
    protected override beforeHullDamage(
        amount: number,
        _source: LivingEntity | null,
        _actor: CombatActorRef | null,
        _options?: ReceiveDamageOptions
    ): number {
        if (this.kind === "summoner" && !this.shieldRaised) {
            const threshold = this.healthData.maxHealth * catalog.bosses.summoner.thresholds[0] / 100;
            if (this.healthData.health - amount <= threshold) {
                amount = Math.max(0, this.healthData.health - threshold);
                this.shieldRaised = true;
                const n = catalog.summoner.shieldCount;
                for (let i = 0; i < n; ++i) this.summon(i*2*Math.PI/n, "ward").expires = Infinity;
            }
        }
        return amount;
    }

    /** Damage to a tank other than by touch. */
    protected hurt(tank: LivingEntity, rawDamage: number, wear = 1, moveKind?: string, kind: HitKind = "indirect") {
        if (this.allegiance ? !this.allegiance.hostile(tank) : tank.relationsData.values.team === this.relationsData.values.team) return;
        if (this.allegiance?.egg && this.allegiance.owner) rawDamage *= this.damageFactor(tank);
        if (rawDamage <= 0 || tank.damageReduction <= 0 || tank.isPhased()) return;
        const elemHit = tank.canReceiveElements()
            ? evaluateElementHit(this, tank, this.game.tick, {
                isWeapon: false,
                isSkill: false,
                affinityOverride: moveKind ? mobAffinity(moveKind) : undefined,
            })
            : null;
        const scaledRaw = elemHit && elemHit.multiplier !== 1 ? rawDamage * elemHit.multiplier : rawDamage;
        const settled = computeSettledDamage({
            rawDamage: scaledRaw, attackerDamageBoost: 0, attackerSuppression: (this.resolveCombatOwnerLiving() ?? this)._effects?.summary.suppression ?? 0,
            targetVulnerability: tank.effects.summary.vulnerability, targetDefensePoints: tank.getEffectiveDefensePoints(),
            extraVulnerability: tank.programCurses?.bonus(kind, elemHit?.element),
            targetForcefieldReduction: tank.getForcefieldReduction(),
        });
        let finalDamage = settled.finalDamage;
        let preMitigationDamage = settled.preMitigationDamage;
        let forcefieldAbsorbed = settled.forcefieldAbsorbed;
        if (elemHit && elemHit.additiveRaw > 0) {
            const addPre = elemHit.additiveRaw * tank.damageReduction * settled.vulnMul;
            const addPostDp = addPre * settled.dpMul;
            finalDamage += addPostDp * settled.ffMul;
            preMitigationDamage += addPre;
            forcefieldAbsorbed += addPostDp * (1 - settled.ffMul);
        }
        if (forcefieldAbsorbed > 0) {
            tank.forcefieldProvider?.onAbsorb?.(forcefieldAbsorbed * wear, this.game.tick);
        }
        if (finalDamage > 1e-6) {
            tank.receiveDamage(this, finalDamage, {
                preMitigationDamage,
                damageElement: elemHit?.element ?? null,
            });
            this.allegiance?.hit(tank, finalDamage);
        }
        if (elemHit) {
            settleElementEvents(this.game, tank, elemHit, this.game.tick);
        }
    }

    public clearPath(from: Point, to: Point) {
        return freeWay(this.game,from.x,from.y,to.x,to.y) === 1;
    }

    /** Stop the whole strip at the first obstruction, including one that only clips its side. */
    public reach(length: number, half: number, from: Point = this.positionData.values, angle = this.positionData.angle, body = false) {
        const { x, y } = from, cos = Math.cos(angle), sin = Math.sin(angle);
        const endX = x + cos * length, endY = y + sin * length;
        let limit = length * Math.min(freeWay(this.game, x, y, endX, endY), this.zone.domeGrid.freeWay(x, y, endX, endY, half - 1e-5));
        const walls = body ? this.zone.map.mobWalls : this.zone.map.walls;
        const wallHalf = body ? mobWallRadius(half) : half;
        if (limit <= 0 || wallHalf <= 0) return Math.max(0, limit);
        const limX = x + cos * limit, limY = y + sin * limit;
        const hasSolid = this.game.entities.solidWalls.length > 0;
        if (!hasSolid && !walls.mayTouch(Math.min(x, limX) - wallHalf, Math.min(y, limY) - wallHalf, Math.max(x, limX) + wallHalf, Math.max(y, limY) + wallHalf)) return limit;
        const blocked = (px: number, py: number) => walls.contact(px, py, wallHalf) || (hasSolid && solidContact(this.game, px, py, wallHalf));
        const step = wallHalf / 2;
        const grid = hasSolid ? this.game.entities.collisionManager : null;
        for (let d = 0; d < limit; ) {
            const skip = walls.openStep(x + cos * d, y + sin * d, cos, sin, wallHalf);
            if (skip > step) {
                const nextD = Math.min(d + skip + 1e-3, limit);
                if (!hasSolid || (grid!.isActive?.() && !grid!.mayHitWall(x + cos * d, y + sin * d, x + cos * nextD, y + sin * nextD, wallHalf))) {
                    d = nextD;
                    continue;
                }
            }
            const next = Math.min(d + step, limit);
            if (!blocked(x + cos * next, y + sin * next)) {
                d += step;
                continue;
            }
            let low = d, high = next;
            while (high - low > .1) {
                const mid = (low + high) / 2;
                if (blocked(x + cos * mid, y + sin * mid)) high = mid;
                else low = mid;
            }
            return Math.min(limit, low);
        }
        return limit;
    }

    public repel(radius: number, push: number) {
        const { x, y } = this.positionData.values;
        for (const unit of this.allegiance ? this.foes : [...this.zone.players.values(), ...this.zone.mobs]) {
            if (unit === this || unit.isProjectileFlag || unit.deletionAnimation || unit.isPhased()) continue;
            const dx = unit.positionData.values.x - x, dy = unit.positionData.values.y - y, distance = Math.hypot(dx, dy);
            if (distance > 0 && distance <= radius && this.clearPath(this.positionData.values,unit.positionData.values)) unit.applyExternalKnockback(push * dx / distance, push * dy / distance);
        }
    }

    public canStrike(tank: LivingEntity, at: Point) {
        return (this.allegiance ? this.allegiance.hostile(tank) : tank.relationsData.values.team !== this.relationsData.values.team) &&
            !!tank.hash && !tank.deletionAnimation && tank.healthData.health > 0 && !tank.isPhased() &&
            this.clearPath(at, tank.positionData.values);
    }

    /** A landed attack can originate somewhere other than the attacker's hull. */
    public blow(tank: LivingEntity, damage: number, from: LivingEntity | (Point & { readonly groundKind?: string }) = this, wear = 1, moveKind?: string, kind?: HitKind) {
        const source = "positionData" in from && "healthData" in from ? from : this;
        const at = "positionData" in from ? from.positionData.values : from;
        if (!this.canStrike(tank,at)) return false;
        const passed = pastShields(tank, source, damage * wear, at);
        // Frost effects require a hit on the hull, just as they do on a Frost round.
        if (!passed && (this.kind === "iciclespire" || this.kind === "foghorn" || this.kind === "icebreaker")) return false;
        let resolvedMove = moveKind;
        if (!resolvedMove && "groundKind" in from && from.groundKind) {
            resolvedMove = from.groundKind;
        } else if (!resolvedMove && "nameData" in from && from.nameData?.values.name.startsWith("ground:")) {
            resolvedMove = from.nameData.values.name;
        }
        this.hurt(tank, damage * passed, wear, resolvedMove, kind ?? ("ram" in from && from.ram === true ? "melee" : "indirect"));
        return true;
    }

    private alertFromTankHit(tank: TankBody, tick: number): void {
        tank.lastCombatTick = tick;
        if (this.allegiance && !this.allegiance.hostile(tank)) return;
        if (this.returning) {
            if (this.distanceHomeSq > catalog.spawn.turnBack ** 2) return;
            this.endReturn();
        }
        if (tick >= this.nextAlert && this.ordinary) this.alert(tank, tick);
        if (this.kind === "frostCrystal" && tick >= this.nextAttack && !this.jammed) this.iceRing(tick);
        if (this.kind !== "iceskiff" && this.traits.includes("charge") && this.canCharge(tick) && !this.zone.inShortcut(tank) && !this.zone.domeGrid.at(tank.positionData.x,tank.positionData.y) && this.nearest(Infinity, [tank])) {
            this.chargeAt(tick, tank, true);
        }
    }

    protected override onCrystalShieldBlocked(absorbed: number, _source: LivingEntity | null, actor: CombatActorRef | null): void {
        if (absorbed <= 0) return;
        const tank = actor?.ownerTank;
        if (!tank || !tank.hash) return;
        this.alertFromTankHit(tank, this.game.tick);
    }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null, _isPoison = false, isCrit = false) {
        // A mine finishing a wounded mob awards nobody the kill, even an earlier contributor.
        if (this.healthData.health <= .0001 && source instanceof Mob && source.kind === "seamine" && !source.allegiance) {
            this.hits.clear();
            this._damageHistory = null;
        }
        if (amount > 0) this.skill?.lostHealth(amount);
        if (amount > 0 && this.kind === "hive") this.moves?.lostHealth(amount);
        const tank = actor?.ownerTank;
        if (!tank || !tank.hash || amount <= 0) return;
        if (isCrit) {
            const key = ((this.preservedHash & 0xffff) << 16) | (this.id & 0xffff);
            recordMobCritPopup(this.game, actor, this, key, amount);
        }
        const tick = this.game.tick;
        this.skill?.damaged(tank, amount);
        if (this.kind === "sandWyrm" && this.master?.kind === "sandWyrm") this.master.skill?.damaged(tank,amount);
        const hit = this.hits.get(tank);
        if (this.change?.original) amount *= this.rewardBody.healthData.maxHealth / this.healthData.maxHealth;
        this.hits.set(tank, { damage: amount + (hit && (this.remembers || tick - hit.tick < 1500) ? hit.damage : 0), tick });
        this.alertFromTankHit(tank, tick);
    }

    private iceRing(tick: number) {
        const { duration, slow, cooldown } = catalog.ice, radius = this.reachFor(catalog.ice.radius), from = this.positionData.values;
        this.nextAttack = tick + cooldown;
        this.iceUntil = tick + duration;
        this.nameData.name = this.label + ":ice";
        for (const player of this.allegiance ? this.foes : this.zone.players.values()) {
            const to = player.positionData.values;
            if ((to.x-from.x)**2 + (to.y-from.y)**2 <= radius**2 && !this.zone.domeGrid.between(from, to)) {
                player.applyEffect("slow", {amount: slow, durationSec: duration/25, sourceActor: this.toCombatActorRef()});
                applyElementTouch(this, player, mobAffinity("frostCrystal"), tick, this.toCombatActorRef());
            }
        }
    }

    private alert(tank: LivingEntity, tick: number) {
        const { range, ticks, interval } = aggression.alert, from = this.positionData.values, ownReach = this.reachFor(range);
        this.nextAlert = tick + interval;
        const allies = livingInCircle(this.game, from.x, from.y, ownReach,
            unit => unit instanceof Mob && unit !== this && unit.ordinary && !unit.returning && unit.relationsData.values.team === this.relationsData.values.team) as Mob[];
        for (const mob of allies) {
            const to = mob.positionData.values, limit = ownReach + mob.sizeDelta;
            if ((to.x-from.x)**2 + (to.y-from.y)**2 > limit**2 || !this.clearPath(from, to) || !mob.visible(tank)) continue;
            mob.quarry = undefined;
            mob.alerted = tank;
            mob.alertUntil = tick + ticks;
        }
    }

    private fogRange(target: LivingEntity, range: number) {
        if (this.isBoss || this.rarity === 7) return range;
        const tick = this.game.tick;
        if (this.fog?.tick === tick) range = Math.min(range, this.fog.sight);
        if (target.fog?.tick === tick) range = Math.min(range, target.fog.sight);
        return range;
    }

    /** Check a remembered target without searching the player list. */
    public visible(target: LivingEntity, range = Infinity) {
        if (this.allegiance && !this.allegiance.hostile(target) || target.relationsData.values.team === this.relationsData.values.team) return false;
        const state = this._effects?.summary, { x, y } = this.positionData.values, to = target.positionData.values;
        if (state?.isBlinded) range = Math.min(range, BLIND_VISION_RADIUS);
        return !!target.hash && !target.deletionAnimation && target.healthData.health > 0 && !target.isPhased() && !state?.isLevitating &&
            (to.x-x)**2 + (to.y-y)**2 <= this.fogRange(target, range)**2 && !this.zone.inShortcut(target) &&
            isTargetTargetableByAutoAim(target, x, y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ);
    }

    protected get alertTarget() {
        if (this.alerted && this.game.tick < this.alertUntil && this.visible(this.alerted)) return this.alerted;
    }

    /** Alerts override notice distance, never the reach of a bite, tether or other hit. */
    protected seek(range: number, targets = this.foes) {
        const tank = this.alertTarget;
        if (tank && targets === this.zone.targets) return tank;
        return this.nearest(this.sightRange(this.ordinary ? Math.max(range, aggression.range) : range), targets, tank);
    }

    public looking(tick: number) { return (tick + this.id) % aggression.look === 0; }

    /** An alert can choose among reachable targets but cannot extend the range of a move. */
    public moveTarget(range?: number, except?: LivingEntity, minimum = 0, ranged = false) {
        const from = this.positionData.values;
        const maxR = range === undefined ? this.sightRange() : ranged ? this.attackRange(range) : this.reachFor(range);
        const minR = minimum ? this.reachFor(minimum) : 0;
        const targets = this.foes.filter(t => t !== except && this.visible(t, maxR) &&
            (!minR || (t.positionData.x - from.x) ** 2 + (t.positionData.y - from.y) ** 2 >= minR * minR) &&
            this.clearPath(from, t.positionData.values));
        if (!targets.length) return;
        return this.nearest(Infinity, targets, this.alertTarget);
    }

    public get sizeDelta() { return mobSizeDelta(this.kind, this.physicsData.values.size); }
    public reachFor(base: number) { return mobReach(this.kind, this.physicsData.values.size, base); }
    protected get scalesRange() { return !this.isBoss && !this.zone.isSpiral; }

    /** Sight distance after rarity curve and hull-edge compensation. Bosses and Spiral keep base reach. */
    public sightRange(base: number = aggression.range): number {
        return this.reachFor(this.scalesRange ? mobFarRange(base, this.rarity) : base);
    }
    /** Ranged attack trigger/beam/lane distance after rarity curve and hull-edge compensation. */
    public attackRange(base: number): number {
        return this.reachFor(this.scalesRange ? mobFarRange(base, this.rarity) : base);
    }
    /** Stand-off distance for ranged kiting mobs (capped at 1200 before edge compensation). */
    public stopRange(base: number): number {
        return this.reachFor(this.scalesRange ? mobStopRange(base, this.rarity) : base);
    }
    /** Charge or leap distance (up to 1.5x at Ultra/Super) with hull-edge compensation. */
    public chargeRange(base: number): number {
        return this.reachFor(this.scalesRange ? base * mobChargeScale(this.rarity) : base);
    }
    /** Projectile speed multiplier for ranged attacks (1 for Bosses and Spiral). */
    public get shotSpeedScale(): number {
        return this.scalesRange ? mobShotSpeedScale(this.rarity) : 1;
    }
    /** Extended projectile lifetime in ticks so a shot at scaled `speed` covers the scaled attack distance. */
    public shotLife(baseRange: number, speed: number, baseLife = 0): number {
        if (!this.scalesRange) return baseLife || Math.ceil(baseRange / speed);
        return Math.max(baseLife, Math.ceil(mobFarRange(baseRange, this.rarity) / speed));
    }
    /** Proportional flight time for lobbed attacks landing beyond their original range. */
    public lobTicks(baseTicks: number, baseRange: number, dist: number): number {
        if (!this.scalesRange) return baseTicks;
        const orig = this.reachFor(baseRange);
        return dist > orig && orig > 0 ? Math.ceil(baseTicks * dist / orig) : baseTicks;
    }

    public dodgeTicks(target: LivingEntity, minimum: number) {
        const clearance = this.physicsData.size+target.physicsData.size+catalog.contact.gap;
        return Math.max(minimum,Math.floor(clearance/catalog.mobMoves.dodgeSpeed)+1);
    }

    /** Island-wide movement pursuit for Spiral mobile mobs without bypassing stealth/fog/blind or expanding attack ranges. */
    protected spiralPursuitTarget(tick: number): LivingEntity | undefined {
        if (!this.zone.isSpiral || !this.countsAsKill() || this.isBoss || this.isProjectile() || this.rooted) return undefined;
        const alerted = this.alertTarget;
        if (alerted) return alerted;
        if (tick >= this.spiralLookAt) {
            this.spiralLookAt = tick + aggression.look;
            const found = this.nearest(Infinity);
            this.spiralQuarry = found && this.visible(found) ? found : undefined;
        } else if (this.spiralQuarry && !this.visible(this.spiralQuarry)) {
            this.spiralQuarry = undefined;
        }
        return this.spiralQuarry;
    }

    private spiralPursuitSpeed(): number {
        if (this.rooted || this.isBoss || this.isProjectile()) return 0;
        if (this.kind === "magnet") return catalog.magnet.speed;
        return this.walkingSpeed;
    }

    private huntTank(tick: number, speed: number) {
        const range = this.allegiance?.owner === null ? Infinity : this.allegiance?.egg ? 1400 : this.sightRange(this.kind === "mirror" ? aggression.mirror : aggression.range);
        let target = this.alertTarget;
        if (!target) {
            if (this.looking(tick)) this.quarry = this.nearest(range) ?? this.quarry;
            if (this.quarry && !this.visible(this.quarry, range * aggression.lose)) this.quarry = undefined;
            target = this.quarry;
        }
        let chaseSpeed = speed;
        if (!target && this.zone.isSpiral) {
            target = this.spiralPursuitTarget(tick);
            if (target) chaseSpeed = Math.max(speed, 3);
        }
        if (!target) return false;
        const angle = this.aim(target);
        if (this.kind === "mirror") this.turn(angle, catalog.mirror.turn);
        else if (this.kind === "shieldBearer") this.turn(angle);
        else this.positionData.angle += this.spin;
        this.move(angle, chaseSpeed);
        return true;
    }

    public aim(target: LivingEntity) {
        return Math.atan2(target.positionData.y - this.positionData.y, target.positionData.x - this.positionData.x);
    }

    /** Only ordinary attack clocks use this. Super skills have their own timing. */
    public pace(ticks: number, move = false) {
        // These attacks trigger the Super skill itself.
        if (!move && this.skill && (this.kind === "charger" || this.kind === "wraith" || this.kind === "prism")) return ticks;
        return Math.round(ticks * (move || this.aggressive ? aggression.pace[this.rarity] : 1));
    }

    public lead(target: LivingEntity, speed: number = catalog.ruins.speed, delay = 0, start?: Point, fromRarity: number = aggression.leadFrom) {
        const from = start ?? this.positionData.values, to = target.positionData.values;
        if (this.rarity < fromRarity || !this.ordinary && !start) return Math.atan2(to.y-from.y,to.x-from.x);
        const dx = to.x - from.x, dy = to.y - from.y, ahead = Math.min(aggression.lead, delay + Math.hypot(dx, dy) / speed);
        return Math.atan2(dy + target.velocity.y * ahead, dx + target.velocity.x * ahead);
    }

    private strafeSide = 0;
    private strafeUntil = 0;

    protected strafe(tick: number, angle: number, speed: number) {
        if (tick >= this.strafeUntil) {
            const [min, max] = aggression.strafe;
            this.strafeSide = this.strafeSide ? -this.strafeSide : this.zone.random() < .5 ? -1 : 1;
            this.strafeUntil = tick + min + Math.floor(this.zone.random() * (max-min+1));
        }
        this.move(angle + this.strafeSide * Math.PI/2, speed);
    }

    /** The closest target within range that an enemy tank's auto-aim could lock from here. */
    public nearest(range: number, targets = this.foes, preferred?: LivingEntity) {
        const state = this._effects?.summary;
        if (state?.isLevitating) return;
        if (state?.isBlinded) range = Math.min(range, BLIND_VISION_RADIUS);
        let best: LivingEntity | undefined, distance = Infinity, priority = 0;
        const {x,y} = this.positionData.values;
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i];
            if (this.allegiance && !this.allegiance.hostile(target)) continue;
            const pos = target.positionData.values;
            if (target === preferred && (pos.x - x) ** 2 + (pos.y - y) ** 2 <= this.fogRange(target, Infinity) ** 2) return target;
            const dx = pos.x - x;
            if (Math.abs(dx) > range) continue;
            const dy = pos.y - y;
            if (Math.abs(dy) > range) continue;
            const d = Math.sqrt(dx*dx + dy*dy), p = target.getAutoAimPriority();
            // Visibility is only worth checking for a target that would win.
            if ((d < range || d === range && this.aggressive) && d <= this.fogRange(target, range) && isBetterAutoAimCandidate(d, p, distance, priority) &&
                (!this.ordinary || target.hash && !target.deletionAnimation && target.healthData.health > 0 && !target.isPhased()) &&
                isTargetTargetableByAutoAim(target, x, y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ)) {
                best = target; distance = d; priority = p;
            }
        }
        return best;
    }

    public hearDrum(tick: number) {
        if (this.isBoss || this.kind === "drummer" || this.kind === "blade" || this.isProjectile()) return;
        this.drumUntil = tick + catalog.drummer.lasts;
        this.styleData.flags |= StyleFlags.underDrum;
        this.reducesHits = true;
    }

    /** Sets the mob's own movement; slows scale it in applyPhysics(). */
    public move(angle: number, speed: number, remaining = Infinity) {
        if (this.held) speed = 0;
        if (this.allegiance?.egg && !this.isProjectile()) speed *= this.allegiance.egg.group.speed;
        if (this.game.tick < this.drumUntil) speed *= catalog.drummer.movement;
        speed = Math.min(speed, remaining);
        this.velocity.x = speed * Math.cos(angle) + this.pushX;
        this.velocity.y = speed * Math.sin(angle) + this.pushY;
    }

    /** The tank stays the target until the attack finishes, including any movement after the warning. */
    public startWarning(target: LivingEntity, duration = Infinity, move = false) {
        if (this.rarity===7 || (!move && !this.ordinary) || this.warned === target) return true;
        const tick = this.game.tick;
        if (tick < this.retryAt || this.jammed || this.healthData.health <= 0) return false;
        this.warned = target;
        this.warningEnd = tick + duration;
        return true;
    }

    public endWarning() { this.warned = undefined; }

    protected interruptWarning() {
        if (this.kind === "charger" || this.kind === "triangle") this.cancelCharge();
    }

    private get chargeTicks() {
        return Math.round(catalog.charge.ticks * (this.scalesRange ? mobChargeScale(this.rarity) : 1));
    }

    private canCharge(tick: number) {
        return tick >= this.retryAt && !this.skill?.active && !this.moves?.busy && tick >= this.downUntil && tick - this.charge >= this.pace(catalog.charge.cooldown) &&
            !this.jammed && !this.held && !this.returning && (this.zone.isSpiral || this.distanceHomeSq <= catalog.spawn.chase ** 2);
    }

    public get canTrigger() { return (this.countsAsKill() || this.keepsMoves || !!this.change?.egg) && !this.returning && !this.jammed && this.game.tick >= this.downUntil; }

    public cancelCharge() {
        this.moves?.cancelCharge();
        this.endWarning();
        this.charge = this.game.tick - this.chargeWarn - this.chargeTicks;
        this.nameData.name = this.label;
        this.halt();
    }

    public stopAtCable() {
        if (this.isBoss || !(this.charging || this.sweeping || this.moves?.charging)) return;
        this.skill?.cancel();
        this.moves?.interrupt();
        this.stopDash();
        if (this.traits.includes("charge")) this.cancelCharge();
        this.halt();
    }

    /** Formations and track attacks write the next point themselves, outside applyPhysics. */
    public advanceTo(p: { x: number; y: number }) {
        const { x, y } = this.positionData.values;
        this.positionData.x = p.x;
        this.positionData.y = p.y;
        return !this.game.entities.cables.size || !this.game.entities.sweepCables(this, x, y, true);
    }

    /** From the start of the warning through the last step of the charge. */
    public get isBusy() {
        return !!this.skill?.active || !!this.brain?.busy || !!this.moves?.busy || !!this.thrownShield || this.game.tick - this.charge < this.chargeWarn + this.chargeTicks;
    }

    /** Collision resolution sees the step prepared by act() on the previous tick. */
    public get charging() {
        if (this.brain) return this.brain.charging;
        if (this.moves?.charging) return !this.held;
        const step = this.game.tick - this.charge - this.chargeWarn;
        return step > 0 && step <= this.chargeTicks && !this.held;
    }

    /** The hull can still be pushing two bodies together just after a dash ends. */
    public get clearingCharge() {
        const step = this.game.tick - this.charge - this.chargeWarn;
        return step > 0 && step <= this.chargeTicks + 10;
    }

    public get inSwarm() { return this.traits.includes("swarm"); }

    public crowd() { this.crowdedUntil = this.game.tick + 50; }

    private pursuitSpeed(target: LivingEntity) {
        if (this.kind === "sandWyrm") return catalog.wyrm.speed;
        if (this.master) return catalog.swarm.droneSpeed;
        if (this.game.tick > this.crowdedUntil) return catalog.swarm.speed;
        // Approach the hull instead of driving the whole pack into its centre. Keep the
        // approach smooth across brief gaps between neighbours, even at the back of the pack.
        const p = this.positionData.values, q = target.positionData.values;
        const gap = Math.hypot(q.x - p.x, q.y - p.y) - this.physicsData.size - target.physicsData.size;
        return Math.min(catalog.swarm.speed, Math.max(0, (gap + 1) / 2));
    }

    private chargeAt(tick: number, target: LivingEntity, retaliation = false) {
        // A single mob's own cooldown is longer than the gap between two attackers.
        const starts = this.zone.chargeStarts;
        if (this.kind === "charger") {
            if (tick - (starts.get(target) ?? -Infinity) < catalog.charge.spacing) return;
            if (this.skill && !this.skill.trigger(target)) return;
        }
        const warn = this.dodgeTicks(target, catalog.charge.warn);
        if (!this.startWarning(target, warn + this.chargeTicks)) {
            // A retaliation may start beyond notice range. Ordinary attempts look again on their usual clock.
            if (retaliation) this.retryCharge = target;
            return;
        }
        this.retryCharge = undefined;
        if (this.kind === "charger") starts.set(target, tick);
        this.warn(tick, this.aim(target), warn);
        this.moves?.chargeStarted(this.direction);
    }

    private warn(tick: number, angle: number, warn: number = catalog.charge.warn) {
        this.charge = tick;
        this.chargeWarn = warn;
        this.positionData.angle = this.direction = angle;
        this.nameData.name = this.label + ":charge";
    }

    private summon(angle: number, kind: Species = "drone") {
        const radius = this.physicsData.size + 45;
        const drone = this.zone.spawnMob(kind, this.rarity, this.positionData.x + radius * Math.cos(angle), this.positionData.y + radius * Math.sin(angle));
        this.adopt(drone);
        drone.expires = this.game.tick + catalog.swarm.lifetime;
        drone.direction = drone.positionData.angle = angle;
        if (drone.isProjectile() &&
            this.zone.domeGrid.freeWay(this.positionData.x, this.positionData.y, drone.positionData.x, drone.positionData.y, drone.physicsData.size + 1e-7) < 1) drone.destroy(false);
        return drone;
    }

    public adopt(child: Mob, keepMoves = false) {
        child.master = this;
        child.inheritSide(this);
        child.keepsMoves = keepMoves;
        if (!keepMoves) {
            child.moves?.cancel();
            child.moves = undefined;
            child.aggressive = false;
        }
        child.skill = undefined;
        child.brain = undefined;
        this.summons.add(child);
    }

    public makeSmall(angle: number) {
        this.moves?.cancel();
        this.moves = undefined;
        this.isPiece = true;
        this.aggressive = false;
        this.skill = undefined;
        this.nameData.name = `${this.label}:small`;
        this.positionData.angle = angle;
    }

    public disguise(_on: boolean) {}
    public focusGlass(_on: boolean) {}
    public stopDash() {}
    public stopSweep() {}

    /** Puts one of the pieces it breaks into beside it. They stay in its place among the spawns, and vanish after a while. */
    protected split(angle: number, life: number) {
        const { x, y } = this.positionData.values, away = this.physicsData.values.size / 2;
        const piece = this.zone.spawnMob(this.kind, this.rarity, x + away * Math.cos(angle), y + away * Math.sin(angle));
        piece.makeSmall(angle);
        piece.inheritSide(this);
        piece.group = this.group;
        this.group?.members.push(piece);
        piece.lasts(life);
        return piece;
    }

    /** Whether a Tombstone may bring it back once it is destroyed: no elites or Bosses, nothing that others made, and only once. */
    private get mayRise() {
        return this.rarity !== 7 && !this.allegiance?.egg && !this.master && !this.isPiece && !this.isRisen && !this.isBoss && pool(this.rewardBody.kind)?.rule.xpMultiplier === catalog.normal.xpMultiplier;
    }

    public get lastHit() {
        let tick = this.lastDamageTick;
        if (this.kind === 'sandWyrm') for (const part of this.summons) tick = Math.max(tick,part.lastDamageTick);
        return tick;
    }

    public waitForRest() {
        this.naturalRegen = false;
        if (this.kind === 'sandWyrm') for (const part of this.summons) part.naturalRegen = false;
    }

    protected isBossArenaOccupied(): boolean {
        const { margin } = catalog.arena;
        for (const tank of this.zone.players.values()) {
            if (!tank.hash || tank.deletionAnimation || tank.healthData.values.health <= 0 || tank.isPhased()) continue;
            const { x, y } = tank.positionData.values;
            if (this.zone.map.inBossArena(x, y, margin)) return true;
        }
        return false;
    }

    private isElementResetDisengaged(requireIdleSinceHit = false): boolean {
        if (this.hash === 0 || this.deletionAnimation) return false;
        if (this.healthData.values.health < this.healthData.values.maxHealth - 1e-6) return false;
        if (this.alertTarget || this.quarry || this.warned) return false;
        if (this.skill?.active || this.brain?.busy || this.moves?.busy) return false;
        if (this.isBoss) {
            if (this.hits.size > 0) return false;
            if (this.lastHit >= this.game.tick - 1) return false;
            return !this.isBossArenaOccupied();
        }
        if (requireIdleSinceHit && this.game.tick - this.lastHit < 125) return false;
        if (!requireIdleSinceHit && this.hits.size > 0) return false;
        const combatRange = this.sightRange();
        return !this.nearest(combatRange);
    }

    public healAfterRest(forceReset = false) {
        const hadReset = forceReset || this.healthData.values.health < this.healthData.values.maxHealth - 1e-6 ||
            this.hits.size > 0 || !!this.skill?.active || !!this.moves?.busy;
        this.skill?.reset();
        this.moves?.reset();
        this.healthData.health = this.healthData.maxHealth;
        this.hits.clear();
        this.alerted = this.quarry = this.spiralQuarry = this.retryCharge = undefined;
        this.endWarning();
        this.elementMove = undefined;
        if (hadReset && this.isElementResetDisengaged()) clearElementState(this);
        if (this.kind === 'sandWyrm') for (const part of this.summons) if (part.healthData.health > 0) part.healAfterRest(hadReset);
    }

    /** Makes this one that has come back, with a share of its health. It is pale, so that everybody sees what it is. */
    public rise(health: number) {
        this.moves?.cancel();
        this.moves = undefined;
        this.isRisen = true;
        this.aggressive = false;
        this.skill = undefined;
        this.healthData.values.health *= health;
        this.styleData.values.opacity = .55;
    }

    /** Lets something it threw go on without it. */
    public setFree(thrown: Mob) { this.summons.delete(thrown); }

    /** Lets it vanish after some ticks. */
    public lasts(ticks: number) { this.expires = this.game.tick + ticks; }

    public clearSummons(keepWards = false) {
        for (const mob of this.summons) if (mob.hash && (!keepWards || mob.kind !== "ward" && mob.kind !== "relay")) mob.destroy(false);
        if (!keepWards) this.summons.clear();
    }

    public segments() { return [this,...Array.from(this.summons).filter(m => m.kind === "sandWyrm")]; }

    public growTail(points?: {x:number; y:number}[]) {
        const {min, max} = catalog.wyrm;
        const length = points ? points.length+1 : min + Math.floor(this.zone.random() * (max-min+1));
        let previous: Mob = this;
        for (let i = 1; i < length; ++i) {
            const part = this.summon(0, "sandWyrm");
            part.expires = this.expires;
            const x = points?.[i-1].x ?? this.positionData.x + 2.2 * this.physicsData.size * i;
            const y = points?.[i-1].y ?? this.positionData.y;
            if (this.zone.domeGrid.at(x,y,part.physicsData.size) || this.zone.domeGrid.between(previous.positionData.values, {x,y})) {
                part.destroy(false);
                break;
            }
            part.positionData.x = x;
            part.positionData.y = y;
            part.previousPart = previous;
            part.nameData.name = part.label + (i === length - 1 ? ":tail" : ":body");
            part.positionData.angle = part.aim(previous);
            previous = part;
        }
    }

    /** The head owns every segment and takes them with it when it dies. It stays a head even if alone. */
    private shortenTail() {
        if (this.nameData.name !== this.label + ":tail") return;
        let last: Mob | undefined = this.previousPart;
        while (last && (!last.hash || last.healthData.health <= 0)) last = last.previousPart;
        if (last?.previousPart) last.nameData.name = last.label + ":tail";
    }

    protected singleHit?: number;
    public get isSingleHit() { return this.singleHit !== undefined; }
    private leaving?: Set<ObjectEntity>;
    private armedAt?: number;
    public onWallHit?: (nx: number, ny: number) => boolean | void;
    public onHullHit?: (tank: LivingEntity) => boolean | void;
    public onRoundEnd?: () => void;
    private endRound() {
        const finish = this.onRoundEnd;
        this.onRoundEnd = undefined;
        finish?.();
    }
    public arm(hit: number) {
        this.armedAt = this.game.tick;
        this.singleHit = hit * catalog.damage[this.rarity] * catalog.roundHarm;
        this.refraction = "never";
        this.isProjectileFlag = true;
        this.hardness = 0;
        this.reducesHits = this.traits.includes("frontShield") || this.kind === "defender" || this.kind === "summoner" || this.repairShield > 0 || this.game.tick < this.drumUntil;
    }
    /** The landing already hit these tanks. Only re-entering the mine can hurt them again. */
    public armAfterExit(tanks: LivingEntity[]) {
        if (tanks.length) {
            this.leaving = new Set(tanks);
            this.hasCustomCollision = true;
        }
    }
    /** Plates attack actual round HP. Don't apply cutsRounds or credit a weapon hit to the owner. */
    public takePlateDamage(damage: number, shatter: boolean) {
        if (!this.hash || this.deletionAnimation || this.healthData.health <= 0) return;
        this.lastDamageTick = this.lastNonPoisonDamageTick = this.game.tick;
        const left = this.healthData.health - damage;
        if (shatter || left <= .0001) {
            this.healthData.health = 0;
            this.destroy(true);
        } else this.healthData.health = left;
    }

    // Threat at full strength. Only a solid plate scales this by the round's current HP.
    public override getShieldThreatBase() {
        if (!this.isProjectile()) return super.getShieldThreatBase() / this.thickness;
        return this.singleHit ?? this.damagePerTick * catalog.roundHarm * Math.min(this.maxDamageMultiplier, TANK_MAX_DAMAGE_MULTIPLIER);
    }
    public override applyShieldPartialWeaken(share: number) {
        if (!this.isProjectile()) return super.applyShieldPartialWeaken(share);
        if (this.singleHit === undefined) this.damagePerTick *= share;
        else this.singleHit *= share;
    }
    public override tryCustomImpact(other: LivingEntity) {
        if (this.allegiance && this.isProjectile() && !other.isProjectile() && !this.allegiance.hostile(other)) return true;
        // Manager has already intercepted the shot with any plates and core shield in the way.
        if (this.diveTarget === other) {
            this.hurt(other, this.damagePerTick * Math.min(this.maxDamageMultiplier, other.maxDamageMultiplier), 1, undefined, "melee");
            this.destroy(false);
            return true;
        }
        if (this.singleHit === undefined || other.isProjectile() || other.isShield()) return false;
        if (this.hash && !this.deletionAnimation && this.clearPath(this.positionData.values,other.positionData.values)) {
            if (!this.onHullHit?.(other)) {
                if (this.kind==="venomShot") this.poison(other);
                this.hurt(other,this.singleHit,1,undefined,"projectile");
            }
            this.destroy(false);
        }
        return true;
    }

    /** Targets already poisoned by this venomShot (allocated only on first tank-like hit). */
    private poisoned?: WeakSet<LivingEntity>;

    public override onCollisionHit(victim: LivingEntity, damage = 0) {
        if (this.change?.cube) return;
        this.allegiance?.hit(victim, damage);
        if (this.kind === "venomShot" && victim.isTankLikeTarget() && !this.poisoned?.has(victim)) {
            (this.poisoned ??= new WeakSet()).add(victim);
            this.poison(victim);
        }
    }

    private poison(victim: LivingEntity) {
        if (!victim.isTankLikeTarget()) return;
        const amount = catalog.venom.poison * catalog.damage[this.rarity] * catalog.roundHarm * computeProjectileAttackMultiplier(this);
        victim.applyEffect("poison", {amount, durationSec:3, sourceActor:this.toCombatActorRef()});
    }

    public reloadVenom() { this.nextAttack = this.game.tick+this.pace(catalog.venom.interval); }

    private wastes(tick: number) {
        if (this.kind === "ward" && this.master) {
            const angle = this.direction + tick*.025;
            const orbit = Math.max(this.master.reachFor(catalog.summoner.radius), this.master.physicsData.values.size + this.physicsData.values.size + 40);
            this.positionData.x = this.master.positionData.x + Math.cos(angle)*orbit;
            this.positionData.y = this.master.positionData.y + Math.sin(angle)*orbit;
            return true;
        }
        if (this.kind === "venomShot") {
            this.move(this.direction, this.shellSpeed);
            return true;
        }
        if (this.kind === "venomStar" && tick >= this.nextAttack) {
            const target = this.seek(catalog.swarm.range);
            if (target) {
                if (this.moves?.fan()) return true;
                const { count, life } = catalog.venom, speed = catalog.venom.speed * this.shotSpeedScale;
                const shotLife = this.shotLife(catalog.venom.speed * life, speed, life);
                if (!this.nextAttack) this.direction = this.lead(target, speed);
                this.reloadVenom();
                this.positionData.angle = this.direction;
                for (let i = 0; i < count; ++i) {
                    const shot = this.summon(this.direction+i*2*Math.PI/count, "venomShot");
                    shot.shellSpeed = speed;
                    shot.expires = tick + shotLife;
                }
                this.direction += Math.PI/count;
            }
        }
        if (this.kind === "sandWyrm" && this.wyrmHead !== this) {
            while (this.previousPart && !this.previousPart.hash) this.previousPart = this.previousPart.previousPart;
            const head = this.previousPart ?? this.wyrmHead;
            const gap = Math.hypot(head.positionData.x-this.positionData.x, head.positionData.y-this.positionData.y);
            this.positionData.angle = this.aim(head);
            this.move(this.positionData.angle, Math.min(catalog.wyrm.speed*1.5, Math.max(0,gap-2*this.physicsData.size)));
            return true;
        }
        return false;
    }

    public resetBoss() {
        this.brain?.reset();
        this.skill?.reset();
        this.healthData.health = this.healthData.maxHealth;
        this.hits.clear();
        this.clearSummons();
        this.positionData.x = this.homeX;
        this.positionData.y = this.homeY;
        this.halt();
        this.charge = -Infinity;
        this.shieldRaised = false;
        this.alerted = this.quarry = this.spiralQuarry = this.retryCharge = undefined;
        this.endWarning();
        this.elementMove = undefined;
        this.nameData.name = this.label;
        if (this.isElementResetDisengaged()) clearElementState(this);
    }

    public get special() { return this.skill; }
    public get followers(): ReadonlySet<Mob> { return this.summons; }

    public traps() { return [...this.summons].filter(m=>m.kind === "mine" && m.hash && !m.deletionAnimation && m.healthData.health>0); }

    public recallDrones(drones: Mob[]) {
        if (this.kind==="carrier") {
            for (const unit of drones) {
                unit.halt();
                unit.orders = undefined;
                unit.recall = this.game.tick;
            }
            return;
        }
        let room = catalog.citadel.wave*this.phase;
        for (const unit of this.summons) if (unit.kind === "drone" && (!unit.orders || unit.singleHit!==undefined) && unit.healthData.health>0) room--;
        for (const drone of drones) if (drone.hash && drone.healthData.health>0) {
            drone.orders = undefined;
            if (room-- <= 0) drone.destroy(false);
            else {
                drone.recall = this.game.tick+catalog.citadel.recall;
                drone.lasts(catalog.swarm.lifetime);
            }
        }
    }

    public shot(angle: number, kind: "mine" | "missile" | "shell" | "minion" | "stone" | "venomShot", speed?: number, look = "") {
        const shot = this.summon(angle, kind);
        if (speed !== undefined) shot.shellSpeed = speed;
        if (kind === "shell") {
            shot.expires = this.game.tick + catalog.ruins.life;
            shot.setLook(look || shellLook(this.kind));
        }
        if (kind === "missile") shot.expires = this.game.tick + catalog.ruins.missileLife;
        if (kind === "venomShot") shot.lasts(catalog.venom.life);
        if (kind === "mine") shot.move(angle, catalog.ruins.mineSpeed);
        if (this.fallen && (kind === "shell" || kind === "mine")) {
            shot.physicsData.size *= 2;
            shot.damagePerTick *= 2;
        }
        return shot;
    }

    /** Turns towards an angle, `limit` a tick; returns how far off it still is. */
    protected turn(angle: number, limit: number = catalog.ruins.turn) {
        const diff = angle - this.positionData.angle, rest = Math.atan2(Math.sin(diff), Math.cos(diff));
        const step = Math.max(-limit, Math.min(limit, rest));
        this.positionData.angle += step;
        return Math.abs(rest - step);
    }

    private ruins(tick: number) {
        const r = catalog.ruins;
        switch (this.kind) {
            case "shell": this.move(this.direction, this.shellSpeed); return true;
            case "mine":
                if (this.leaving) {
                    for (const tank of this.leaving) {
                        const d = Math.hypot(tank.positionData.x-this.positionData.x,tank.positionData.y-this.positionData.y);
                        if (!tank.hash || d>this.physicsData.size+tank.physicsData.size) this.leaving.delete(tank);
                    }
                    if (!this.leaving.size) { this.leaving = undefined; this.hasCustomCollision = false; }
                }
                return true;
            case "missile": {
                const target = this.nearest(this.sightRange(r.range));
                if (target) this.turn(this.aim(target));
                this.move(this.positionData.angle, this.shellSpeed);
                return true;
            }
            case "drone":
                if (this.master && tick >= this.recall) {
                    this.move(this.aim(this.master), catalog.swarm.droneSpeed * 1.6);
                    if (Math.hypot(this.master.positionData.x-this.positionData.x, this.master.positionData.y-this.positionData.y) <= this.master.physicsData.size + this.physicsData.size + 20) this.destroy(false);
                    return true;
                }
                return false;
            case "sentry": case "rocketNest": case "shieldBearer": case "rogueTank": case "carrier": case "minion": break;
            default: return false;
        }
        if (this.kind === "sentry" || this.kind === "rocketNest") {
            this.positionData.x = this.homeX;
            this.positionData.y = this.homeY;
        }
        const target = this.seek(r.range);
        if (!target) return false;
        const angle = this.aim(target);
        if (this.kind === "shieldBearer") { this.turn(angle); return true; }
        this.positionData.angle = angle;
        if (this.weapon) {
            const stand = this.scalesRange && this.rarity > aggression.far.from ? this.stopRange(aggression.range) : Infinity;
            const farAway = stand < Infinity &&
                (target.positionData.x - this.positionData.x) ** 2 + (target.positionData.y - this.positionData.y) ** 2 > stand * stand;
            if (farAway) this.move(angle, r.strafe);
            else if (this.moves || this.ordinary) this.strafe(tick, angle, r.strafe);
            else this.move(angle + (tick % 150 < 75 ? 1 : -1)*Math.PI/2, r.strafe);
        }
        if (this.kind === "carrier" || this.kind === "minion") this.move(angle, this.kind === "carrier" ? 2 : 5);
        if (tick < this.nextAttack || this.moves?.busy || this.kind === "carrier" && this.jammed || this.kind === "sentry" && this.skill?.soft) return true;
        const shape = this.weapon && WEAPON_BY_ID[this.weapon].rarities[this.rarity];
        const reload = shape ? r.reload*(shape.drone ?? shape.barrels[0]).reload : this.kind==="carrier" ? r.carrierCycle : r.salvo;
        const burst = this.moves && (this.weapon==="machinegun" || this.weapon==="hunter") ? catalog.mobMoves[this.weapon] : undefined;
        this.nextAttack = tick + this.pace(reload) + (burst ? (burst.count-1)*burst.gap : 0);
        const volley = this.moves?.volley(target);
        if (volley==="retry") this.nextAttack = tick+aggression.retry;
        if (volley) return true;
        if (this.kind === "carrier") {
            for (let i = 0; i < r.drones; i++) this.summon(angle + 2*Math.PI*i/r.drones).recall = tick + r.recall;
        } else if (this.weapon) {
            // The mob curves already scale this shot. Only the reload follows the barrel's shape.
            const { rarities } = WEAPON_BY_ID[this.weapon];
            const weapon = rarities[0];
            const spec = weapon.drone ?? weapon.barrels[0];
            const kind = this.weapon === "factory" ? "minion" : this.weapon === "trapper" ? "mine" : "missile";
            const speed = kind === "missile" ? r.missileSpeed * this.shotSpeedScale : undefined;
            const shot = this.shot(kind === "minion" ? angle : this.lead(target, kind === "mine" ? r.mineSpeed : speed!,0,this.moves && this.positionData.values), kind, speed);
            if (kind === "missile" && this.rarity > aggression.far.from) shot.lasts(this.shotLife(r.range, speed!, r.missileLife));
            shot.damagePerTick *= spec.dmg;
            shot.scaleRoundHealth(spec.hp);
        } else if (this.kind === "rocketNest") {
            const speed = r.missileSpeed * this.shotSpeedScale;
            const shot = this.shot(this.lead(target,speed,0,this.moves && this.positionData.values),"missile",speed);
            if (this.rarity > aggression.far.from) shot.lasts(this.shotLife(r.range, speed, r.missileLife));
        } else if (this.kind === "sentry") {
            const speed = r.shellSpeed * this.shotSpeedScale;
            const centre = this.lead(target,speed,0,this.moves && this.positionData.values);
            const life = this.shotLife(r.range, speed, r.shellLife);
            for (const offset of [-.1,0,.1]) {
                const shot = this.shot(centre+offset,"shell",speed);
                shot.lasts(life);
            }
        } else {
            const speed = r.speed * this.shotSpeedScale;
            const shot = this.shot(angle, "shell", speed);
            shot.lasts(this.shotLife(r.range, speed, r.life));
        }
        return true;
    }

    private readonly spin: number;
    private turnAt = 0;
    private walking = false;
    private heading = 0;

    public override onSolidWallContact(wallTeam: Entity | null, nx = 0, ny = 0) {
        // The map outline belongs to the mob team, but still stops a fixed-damage round.
        if (this.singleHit!==undefined) {
            if (!this.deletionAnimation && this.onWallHit?.(nx,ny)) return;
            return super.onSolidWallContact(null,nx,ny);
        }
        super.onSolidWallContact(wallTeam, nx, ny);
        this.skill?.wall(nx, ny);
        this.moves?.wall(nx,ny);
        if (this.strafeSide && (!nx && !ny || this.velocity.x * nx + this.velocity.y * ny < 0)) this.strafeUntil = 0;
        if (this.returning && (nx || ny)) {
            if (!this.wallSide) {
                const along = nx * (this.homeY - this.positionData.y) - ny * (this.homeX - this.positionData.x);
                this.wallSide = Math.abs(along) < 1e-7 ? (this.zone.random() < .5 ? -1 : 1) : Math.sign(along);
            }
            this.wallTick = this.game.tick;
            this.tangent = Math.atan2(ny, nx) + this.wallSide * Math.PI / 2;
        }
        const ticks = this.chargeTicks, warn = this.chargeWarn;
        if (this.game.tick - this.charge < warn + ticks && Math.cos(this.direction)*nx + Math.sin(this.direction)*ny < 0) {
            if (!this.charging) this.moves?.cancelCharge();
            this.endWarning();
            this.charge = this.game.tick - warn - ticks;
            this.nameData.name = this.label;
        }
        this.turnAt = 0;
        this.walking = false;
    }

    protected wander(tick: number, faceHeading = true) {
        if (this.zone.isSpiral && !this.master) {
            const pursuitSpeed = this.spiralPursuitSpeed();
            if (pursuitSpeed > 0) {
                const target = this.spiralPursuitTarget(tick);
                if (target) {
                    const angle = this.aim(target);
                    if (this.kind === "square" || this.kind === "pentagon" || this.kind === "alphaPentagon" || this.kind === "venomStar") this.positionData.angle += this.spin;
                    else if (faceHeading) this.positionData.angle = angle;
                    const far = Math.hypot(target.positionData.x - this.positionData.x, target.positionData.y - this.positionData.y) > this.reachFor(aggression.range);
                    this.move(angle, far ? Math.max(pursuitSpeed, 3) : pursuitSpeed);
                    return;
                }
            }
        }
        const speed = catalog.species[this.kind].drift;
        if (!speed || this.master) {
            if (this.zone.isSpiral && this.kind === "magnet") this.move(0, 0);
            return;
        }
        this.stroll(tick, speed, faceHeading);
    }

    private stroll(tick: number, speed: number, faceHeading: boolean) {
        if (tick >= this.turnAt) {
            this.walking = !this.walking;
            const [min,max] = this.walking ? catalog.spawn.walk : catalog.spawn.pause;
            this.turnAt = tick + min + Math.floor(this.zone.random()*(max-min+1));
            if (this.walking) this.heading = this.zone.random()*2*Math.PI;
        }
        if (this.kind === "square" || this.kind === "pentagon" || this.kind === "alphaPentagon" || this.kind === "venomStar") this.positionData.angle += this.spin;
        else if (this.walking && faceHeading) this.positionData.angle = this.heading;
        this.move(this.heading,this.walking ? speed : 0);
    }

    public override tick(tick: number) {
        super.tick(tick);
        if (!this.hash || this.deletionAnimation) return;
        if (
            this.isProjectileFlag &&
            this.elemPrevTick === tick &&
            this.isPhysical &&
            this.physicsData.values.sides > 0 &&
            !(this.positionData.values.flags & PositionFlags.canMoveThroughWalls) &&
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
                tick
            );
        }
        if (this.alerted && tick >= this.alertUntil) this.alerted = undefined;
        if (this.warned && tick >= this.warningEnd) this.endWarning();
        if (this.repairShield && tick>=this.repairUntil) this.clearRepairShield();
        if (tick >= this.expires) { this.destroy(false); return; }
        if (this.drumUntil) {
            // Advance only the wait clocks. Warnings, recovery and flight keep real time.
            this.drumProgress += 1 - catalog.drummer.wait;
            if (this.drumProgress >= catalog.drummer.wait) {
                this.drumProgress -= catalog.drummer.wait;
                if (this.nextAttack > tick) this.nextAttack--;
                if (this.nextSpawn > tick) this.nextSpawn--;
            }
            if (tick >= this.drumUntil) {
                this.drumUntil = this.drumProgress = 0;
                this.styleData.flags &= ~StyleFlags.underDrum;
            }
        }
        if (this.inFormation) return this.halt();
        if ((this.pushX || this.pushY) && (!this.orders || this.isProjectile())) {
            // The same friction as applyPhysics(), so both fade together.
            this.pushX *= .9;
            this.pushY *= .9;
            if (this.pushX ** 2 + this.pushY ** 2 < .01) this.pushX = this.pushY = 0;
        }
        if (this.orders) return this.orders();
        if (this.kind === "frostCrystal" && tick === this.iceUntil) this.nameData.name = this.label;
        const skipSkill = this.brain?.prepare(tick);
        if (this.downUntil) {
            if (tick < this.downUntil) return this.halt();
            this.downUntil = 0;
            this.nameData.name = this.beforeDown;
        }
        if (this.returning) {
            if (this.distanceHomeSq > catalog.spawn.home ** 2) return this.walkHome(tick);
            this.endReturn();
        } else if (this.distanceHomeSq > catalog.spawn.chase ** 2 && this.canReturn && (!this.isBusy || this.moves?.busy)) {
            return this.walkHome(tick);
        }
        if (skipSkill) this.skill?.cancel();
        else if (this.skill?.tick(tick) || tick < this.downUntil) return this.brain?.pause();
        if (this.moves && !this.skill?.active) {
            if (tick - this.charge === this.chargeWarn + this.chargeTicks) this.moves.charged();
            if (this.moves.tick(tick)) return;
        }
        if (this.thrownShield) return this.halt();
        this.act(tick);
    }

    private get distanceHomeSq() {
        return (this.homeX - this.positionData.x) ** 2 + (this.homeY - this.positionData.y) ** 2;
    }

    private get canReturn() {
        if (this.allegiance || this.zone.isSpiral || this.master || this.isPiece || this.isProjectile() || this.rooted || this.isBoss) return false;
        switch (this.kind) {
            case "courier": case "gunboat": case "torpedoboat": case "harvester": case "mimic": case "boulder": case "chariot": case "blade": return false;
            default: return true;
        }
    }

    public get returning() { return this.returnSince !== undefined; }
    /** Drop work that must not be resumed when the mob gets home. */
    protected onReturn() {}

    private endReturn() {
        this.returnSince = undefined;
        this.wallSide = 0;
        this.move(0, 0);
        if (this.isElementResetDisengaged(true)) {
            this.hits.clear();
            clearElementState(this);
        }
    }

    protected get walkingSpeed(): number {
        if (huntSpeeds[this.kind] && this.aggressive) return huntSpeeds[this.kind]!;
        if (this.traits.includes("swarm") || this.fallen === "spike") return catalog.swarm.speed;
        if (this.kind === "sandWyrm") return catalog.wyrm.speed;
        if (this.kind === "sucker") return catalog.sucker.crawl;
        if (this.kind === "ember") return catalog.ember.speed;
        return catalog.species[this.kind].drift;
    }

    private get outOfSight() {
        const { x, y } = this.positionData.values, { exit } = catalog.spawn;
        for (const player of this.zone.players.values()) {
            const p = player.positionData.values;
            if (withinSpawnRange(p.x - x, p.y - y, exit) || withinSpawnRange(p.x - this.homeX, p.y - this.homeY, exit)) return false;
        }
        return true;
    }

    private walkHome(tick: number) {
        if (this.returnSince === undefined) {
            this.returnSince = tick;
            this.alerted = this.quarry = this.retryCharge = undefined;
            this.moves?.cancel();
            if (this.kind !== "catapult") this.endWarning(); // Its stone is already in flight.
            this.onReturn();
        }
        if (this.held || this._effects?.summary.isFrozen) return this.move(0, 0);
        const { homeSpeed, homeTicks, wallClearTicks } = catalog.spawn;
        if (tick - this.returnSince >= homeTicks && this.outOfSight) {
            this.positionData.x = this.homeX;
            this.positionData.y = this.homeY;
            return this.endReturn();
        }
        let angle = Math.atan2(this.homeY - this.positionData.y, this.homeX - this.positionData.x);
        if (this.wallSide) {
            const clear = tick - this.wallTick;
            if (clear >= wallClearTicks && Math.cos(angle - this.tangent) > 0) this.wallSide = 0;
            else {
                // Round a convex corner on the same side until we meet the next face or can leave.
                if (clear >= wallClearTicks) this.tangent += this.wallSide * Math.PI / (2 * wallClearTicks);
                angle = this.tangent;
            }
        }
        this.move(this.positionData.angle = angle, Math.max(homeSpeed, this.walkingSpeed));
    }

    /** What it does this tick, while it lives. */
    protected act(tick: number) {
        if (this.brain) return this.brain.tick(tick);
        const speedToTank = huntSpeeds[this.kind];
        if (speedToTank && this.aggressive) {
            if (!this.huntTank(tick, speedToTank)) this.wander(tick);
            return;
        }
        if (this.wastes(tick)) return;
        let engaged = this.ruins(tick);
        if (this.kind === "frostCrystal" && this.aggressive && tick >= this.nextAttack && !this.jammed && this.looking(tick) &&
            (this.alerted && this.visible(this.alerted, this.reachFor(catalog.ice.radius)) || this.nearest(this.reachFor(aggression.frostCrystal)))) this.iceRing(tick);
        if (this.retryCharge && this.canCharge(tick)) {
            if (this.visible(this.retryCharge)) this.chargeAt(tick, this.retryCharge, true);
            else this.retryCharge = undefined;
        } else if (this.kind === "charger" && this.canCharge(tick)) {
            const target = this.seek(catalog.swarm.range);
            if (target) this.chargeAt(tick, target);
        } else if (this.kind === "triangle" && this.aggressive && this.canCharge(tick) &&
            (this.looking(tick) || tick === this.retryAt || tick - this.charge === this.pace(catalog.charge.cooldown))) {
            const target = this.alertTarget ?? this.nearest(this.sightRange(aggression.triangle));
            if (target) this.chargeAt(tick, target);
        }
        if (this.fallen) {
            const target = this.seek(catalog.ruins.range);
            if (target) {
                engaged = true;
                const angle = this.positionData.angle = this.aim(target);
                const stand = this.fallen !== "spike" && this.ordinary && this.scalesRange && this.rarity > aggression.far.from
                    ? this.stopRange(aggression.range) : Infinity;
                const farAway = stand < Infinity &&
                    (target.positionData.x - this.positionData.x) ** 2 + (target.positionData.y - this.positionData.y) ** 2 > stand * stand;
                if (this.fallen !== "spike" && this.ordinary && !farAway) this.strafe(tick, angle, catalog.ruins.strafe);
                else this.move(angle, this.fallen === "spike" ? catalog.swarm.speed : catalog.ruins.strafe);
                if (this.fallen !== "spike" && tick >= this.nextAttack) {
                    if (this.moves && !this.clearPath(this.positionData.values,target.positionData.values)) this.nextAttack = tick+aggression.look;
                    else {
                        const speed = catalog.ruins.shellSpeed * this.shotSpeedScale;
                        const shot = this.fallen === "ac" ? this.shot(this.lead(target,speed),"shell",speed) : this.shot(angle,"mine");
                        if (this.fallen === "ac") shot.lasts(this.shotLife(catalog.ruins.range, speed, catalog.ruins.shellLife));
                        if (this.moves && shot.hash && !this.clearPath(this.positionData.values,shot.positionData.values)) shot.destroy(false);
                        this.nextAttack = tick + this.pace(catalog.ruins.salvo);
                    }
                }
            }
        }
        const swarm = catalog.swarm;
        const age = tick - this.charge;
        const ticks = this.chargeTicks, { speed } = catalog.charge, warn = this.chargeWarn;
        if (age < warn + ticks) {
            this.move(this.direction, age < warn ? 0 : speed);
            if (age === warn) this.nameData.name = this.label;
        } else {
            if (this.kind === "hive") {
                this.positionData.x = this.homeX;
                this.positionData.y = this.homeY;
                if (tick >= this.nextAttack && this.summons.size < swarm.limit && !this.jammed) {
                    const target = this.seek(swarm.range);
                    if (target) {
                        const drone = this.summon(this.aim(target));
                        drone.expires = tick + this.shotLife(aggression.range, swarm.droneSpeed, swarm.lifetime);
                        this.nextAttack = tick + this.pace(swarm.interval);
                    }
                }
            } else if (engaged) return;
            else if (this.traits.includes("swarm") || this.kind === "drone" || this.kind === "cube" || this.kind === "sandWyrm") {
                const target = this.seek(swarm.range);
                if (target) this.move(this.positionData.angle = this.aim(target), this.pursuitSpeed(target));
                else if (this.master) this.move(0, 0);
                else this.wander(tick);
            } else if (age === warn + ticks) this.move(0, 0);
            else this.wander(tick);
        }
    }

    /** Where the middle of what a tank gets for it lands. */
    public lootSpot(_tank: LivingEntity): { x: number; y: number } { return this.positionData.values; }

    public override onPassiveDeath() {
        this.thrownShield?.destroy(false);
        this.moves?.died();
        this.endRound();
        this.endWarning();
        this.onBroken?.();
        this.brain?.reset();
        this.skill?.cancel();
        if (this.previousPart) this.shortenTail();
        this.clearSummons();
        if (this.countsAsKill()) this.zone.reward(this);
        if (this.mayRise) for (const stone of this.zone.tombstones) if (stone.claim(this)) break;
        this.change?.finish();
    }
    public override destroy(animate = true) {
        this.change?.finish();
        this.thrownShield?.destroy(false);
        this.moves?.cancel();
        this.endRound();
        this.endWarning();
        super.destroy(animate);
    }

    public override delete() {
        this.change?.finish();
        this.thrownShield?.destroy(false);
        this.moves?.cancel();
        this.endRound();
        this.endWarning();
        this.brain?.reset();
        this.skill?.cancel();
        if (this.previousPart) this.shortenTail();
        this.clearSummons();
        this.master?.summons.delete(this);
        this.zone.mobs.delete(this);
        super.delete();
    }
}
