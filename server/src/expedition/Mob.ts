import { EXPEDITION as catalog, mobHealth, pool, type BossKind, type Species, type Trait } from "../../../shared/src/catalog/expedition";
import type { EffectId } from "../../../shared/src";
import { withinSpawnRange } from "../../../shared/src/expedition";
import type { ApplyEffectOptions, ApplyEffectResult } from "../coretank/effects";
import { computeSettledDamage, type CombatActorRef } from "../coretank/damage";
import { computeProjectileAttackMultiplier, pastShields } from "../coretank/shields/absorption";
import { makeSkill, type SuperSkill, type Point } from "./SuperSkills";
import { freeWay, solidContact } from "../Physics/SolidWalls";
import { AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ, BLIND_VISION_RADIUS, isBetterAutoAimCandidate, isTargetTargetableByAutoAim } from "../coretank/vision";
import type { Entity } from "../Native/Entity";
import type ObjectEntity from "../Entity/Object";
import { NameGroup } from "../Native/FieldGroups";
import LivingEntity, { type ReceiveDamageOptions } from "../Entity/Live";
import { Color, EntityTags, NameFlags, StyleFlags } from "../Const/Enums";
import type { Fields } from "./Fields";
import type { Group } from "./Population";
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
const SHOTS: ReadonlySet<Species> = new Set([...REFRACTED, 'stone', 'mine', 'minion', 'bolt']);

export class Mob extends LivingEntity {
    public nameData: NameGroup = new NameGroup(this);
    public readonly hits = new Map<LivingEntity, { damage: number; tick: number }>();
    private readonly hardness: number;
    private charge = -Infinity;
    private crowdedUntil = -Infinity;
    private direction = 0;
    protected readonly label = `mob:${this.kind}:${this.rarity}`;
    public readonly isBoss = this.kind in catalog.bosses;
    protected nextAttack = 0;
    protected nextSpawn = 0;
    private drumUntil = 0;
    private drumProgress = 0;
    private lastPhase = 0;
    protected readonly summons = new Set<Mob>();
    protected shotLimit = Infinity;
    private shellSpeed: number = catalog.ruins.speed;
    protected master?: Mob;
    private expires = Infinity;
    private straight = false;
    private previousPart?: Mob;
    /** What it spawned with; the pieces of a mob that splits join it. */
    public group?: Group;
    /** Left over from a mob that split. That one was worth everything, so that a piece gives and counts nothing. */
    protected isPiece = false;
    /** A Tombstone has brought it back. The first time was worth everything. */
    private isRisen = false;
    private iceUntil = 0;
    private shieldRaised = false;
    private weapon?: WeaponId;
    private sweepStart = -Infinity;
    private detonationPending = false;
    private recall = Infinity;
    private fallen?: typeof catalog.citadel.variants[number];
    public get variant() { return this.fallen; }
    private leg = 0;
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
    protected get staggered() { return this.game.tick < this.downUntil; }

    public stunned(ticks: number) {
        if (!this.downUntil) this.beforeDown = this.nameData.name;
        this.downUntil = Math.max(this.downUntil, this.game.tick + ticks);
        this.effects.stagger(this.game.tick, ticks, catalog.superSkills.vulnerable);
        this.nameData.name = this.fallen ? `${this.label}:${this.fallen}:down` : this.label + ":down";
        this.halt();
    }

    public halt() {
        this.pushX = this.pushY = this.velocity.x = this.velocity.y = 0;
    }

    public override applyPhysics() {
        if (this.game.tick < this.downUntil || this.skill?.holds || this.inFormation) this.halt();
        super.applyPhysics();
    }

    public override getCollisionDamageAgainst(other: LivingEntity) {
        if (!other.isProjectile() && (this.inFormation || this.game.tick < this.downUntil || this.skill?.replacesContact)) return 0;
        return super.getCollisionDamageAgainst(other);
    }

    /** A swept charge owns its contacts until the last step. Projectiles can still stop the attacker. */
    private sweeping = false;
    /** The leader advances the whole formation on one clock. */
    public inFormation = false;
    public orders?: () => void;
    public orbiting = false;
    public onBroken?: () => void;
    public sweep(on: boolean) {
        this.hasCustomCollision = this.sweeping = on;
    }
    public override shouldCollideWith(other: ObjectEntity) {
        if (this.orbiting) return false;
        return !this.sweeping || other.isProjectileFlag || !(other.entityTags & (EntityTags.isTank | EntityTags.isMob));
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
                private traits: readonly Trait[] = catalog.species[kind].traits) {
        super(zone.game);
        this.entityTags |= EntityTags.isMob;
        this.isProjectileFlag = SHOTS.has(kind);
        const spec = catalog.species[kind];
        this.relationsData.values.team = zone;
        this.nameData.values.name = this.label;
        this.nameData.values.flags = NameFlags.hiddenName;
        this.physicsData.values.size = spec.radius * (kind === "bolt" || kind === "blade" || kind === "egg" || kind === "rod" ? 1 : catalog.size[rarity]);
        this.physicsData.values.sides = spec.sides;
        this.physicsData.values.absorbtionFactor = traits.includes("rooted") ? 0 : traits.includes("heavy") ? .01 : .3;
        this.styleData.values.color = colors[kind] ?? Color.EnemyCrasher;
        this.healthData.values.health = this.healthData.values.maxHealth = mobHealth(kind, rarity);
        this.damagePerTick = spec.damage * catalog.damage[rarity];
        this.hardness = catalog.hardness[rarity] * (traits.includes("extraHard") ? catalog.extraHardMultiplier : Number(traits.includes("hard")));
        this.reducesHits = this.hardness > 0 || traits.includes("frontShield") || kind === "defender" || kind === "summoner";
        // A Boss heals when everybody has given up (Fields.updateBoss), not when a fight has a pause
        if (this.isBoss) this.naturalRegen = false;
        this.positionData.values.x = homeX;
        this.positionData.values.y = homeY;
        this.positionData.values.angle = zone.random() * Math.PI * 2;
        const [min,max] = catalog.spawn.spin;
        this.spin = (min + zone.random()*(max-min)) * (zone.random() < .5 ? -1 : 1);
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
        if (rarity === 7) this.skill = makeSkill(this, zone);
    }

    public override countsAsKill() { return !this.master && !this.isPiece && !this.isRisen && this.kind !== "egg" && this.kind !== "rod"; }
    public get otherPylon(): Mob | undefined { return undefined; }
    public clearArc() {}
    public attracted(): LivingEntity[] { return []; }
    public override get duelOwner(): Mob { return this.master?.duelOwner ?? this; }
    public get timedFragment() { return this.isPiece; }
    public override isExpeditionBoss() { return this.isBoss; }

    // Shots and drones follow the PvP rules for bullets and drones; every other mob counts as an enemy tank.
    public override isDrone() { return this.kind === "drone" || this.kind === "cube" || this.kind === "minion"; }
    public override isProjectile() { return this.isProjectileFlag || this.isDrone(); }
    public override isTankLikeTarget() { return !this.isProjectile(); }
    public override stopsAtWater() { return !this.isProjectile(); }
    public override entersShortcuts() { return this.isProjectile(); }
    public override getAutoAimPriority() { return this.isProjectile() ? 0 : 1; }
    public override isAutoAimTargetable() { return !this.isProjectileFlag; }
    /** Suppressing the launcher also weakens what it already fired. */
    public override resolveCombatOwnerLiving() {
        const owner = this.isProjectile() && this.master || this;
        return owner.hash && !owner.deletionAnimation ? owner : null;
    }

    public override applyEffect(effectId: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        // Wards are part of their Boss.
        if (effectId === "freeze" && this.traits.includes("immuneFreeze") || effectId === "poison" && this.traits.includes("immunePoison") ||
            (this.isBoss || this.kind === "ward") && catalog.bossImmune.includes(effectId)) {
            if (effectId === "levitate" && this.isBoss) this.skill?.liftSkill(options);
            this.effects.tickImmuneEvents.push({ tick: this.game.tick, effectId });
            return { applied: false, effectId, reason: "immune" };
        }
        const result = super.applyEffect(effectId, options);
        if (this.jammed) this.skill?.interrupt();
        if (this.held || this.returning && this._effects?.summary.isFrozen) this.move(0, 0);
        return result;
    }

    /** Lockdown or levitate: no movement of its own, but skills can still push it. */
    public get held() { return this._effects !== null && !this._effects.summary.canMove; }
    /** EMP or levitate: no charge, summons or ice ring. Weapons still fire. */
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
            piece.master?.summons.add(piece);
            piece.expires = this.expires;
            piece.shellSpeed = this.shellSpeed;
            piece.nameData.values.name = this.nameData.values.name;
            piece.straight = this.straight;
            piece.direction = piece.positionData.angle = this.direction + off;
            piece.damagePerTick = this.damagePerTick;
            piece.physicsData.values.size = this.physicsData.values.size;
            piece.healthData.values.health = piece.healthData.values.maxHealth = this.healthData.values.health;
            return piece;
        });
    }

    public override drag(vx: number, vy: number) {
        this.pushX += vx;
        this.pushY += vy;
        super.drag(vx, vy);
    }

    private get rooted() {
        return this.traits.includes("rooted") || (catalog.rooted as readonly Species[]).includes(this.kind);
    }

    /** A Boss or Super counts all that a squad has done to it since it last had full health, whoever has died meanwhile. */
    public get remembers() { return this.zone.rewardsSquads && (this.isBoss || this.rarity === 7); }

    /** Some fixtures return to their anchor in act() even though shots still push them. */
    public get hullAbsorption() { return this.rooted || this.skill?.holds || this.game.tick < this.downUntil ? 0 : this.physicsData.values.absorbtionFactor; }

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
    public onHullPush(_nx: number, _ny: number, _speed: number) {}

    public override outweighs() {
        return this.isBoss || this.rooted || this.traits.includes("heavy");
    }

    public override fieldPull(_tank: LivingEntity, heavy: number) {
        if (this.isBoss || this.rooted) return 0;
        return this.traits.includes("heavy") ? heavy : 1;
    }

    public override blocksHit(source: LivingEntity | null, options?: ReceiveDamageOptions) {
        return this.traits.includes("frontShield") && !this.skill?.shieldDown && source !== null && !!options?.isWeapon && !options.isPoison &&
            Math.cos(this.aim(source) - this.positionData.angle) >= Math.cos(catalog.ruins.halfArc) &&
            !source.resolveCombatOwnerLiving()?._effects?.summary.hasShieldbreaker;
    }

    protected override reduceHit(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        if (this.blocksHit(source, options)) return 0;
        if (this.shieldRaised) for (const ward of this.summons) if (ward.kind === "ward" && ward.healthData.health > 0) return 0;
        if (this.kind === "defender" && !this.exposed) amount *= 1 - catalog.defender.reduction;
        if (this.hardness && !this.skill?.soft && !options?.isPoison) {
            const drill = options?.isWeapon ? source?.resolveCombatOwnerLiving()?.talents?.drill : null;
            amount -= this.hardness * (1 - (drill?.hardness ?? 0) / 100);
        }
        return this.game.tick < this.drumUntil ? amount * catalog.drummer.taken : amount;
    }

    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        if (!options?.isReduced) amount = this.reduceHit(source, amount, options);
        if (amount <= 0) return;
        if (this.kind === "summoner" && !this.shieldRaised) {
            const threshold = this.healthData.maxHealth * catalog.bosses.summoner.thresholds[0] / 100;
            if (this.healthData.health - amount <= threshold) {
                amount = this.healthData.health - threshold;
                this.shieldRaised = true;
                const n = catalog.summoner.shieldCount;
                for (let i = 0; i < n; ++i) this.summon(i*2*Math.PI/n, false, "ward").expires = Infinity;
            }
        }
        if (amount > 0) super.receiveDamage(source, amount, options);
    }

    /** Damage to a tank other than by touch. */
    protected hurt(tank: LivingEntity, rawDamage: number, cap = Infinity) {
        if (tank.damageReduction <= 0) return;
        const { finalDamage, preMitigationDamage, forcefieldAbsorbed } = computeSettledDamage({
            rawDamage, attackerDamageBoost: 0, attackerSuppression: (this.resolveCombatOwnerLiving() ?? this)._effects?.summary.suppression ?? 0,
            targetVulnerability: tank.effects.summary.vulnerability, targetDefensePoints: tank.getEffectiveDefensePoints(),
            targetForcefieldReduction: tank.getForcefieldReduction(),
        });
        if (forcefieldAbsorbed > 0) tank.forcefieldProvider?.onAbsorb?.(forcefieldAbsorbed, this.game.tick);
        tank.receiveDamage(this, Math.min(cap, finalDamage), { preMitigationDamage });
    }

    public clearPath(from: Point, to: Point) {
        return freeWay(this.game,from.x,from.y,to.x,to.y) === 1;
    }

    /** Stop the whole strip at the first obstruction, including one that only clips its side. */
    public reach(length: number, half: number, from: Point = this.positionData.values, angle = this.positionData.angle, body = false) {
        const { x, y } = from, step = (d: number) => ({ x: x + Math.cos(angle)*d, y: y + Math.sin(angle)*d }), end = step(length);
        let limit = length * Math.min(freeWay(this.game, x, y, end.x, end.y), this.zone.domeGrid.freeWay(x, y, end.x, end.y, half - 1e-5));
        const walls = body ? this.zone.map.mobWalls : this.zone.map.walls;
        if (!this.game.entities.solidWalls.length && !walls.mayTouch(Math.min(x,end.x)-half, Math.min(y,end.y)-half, Math.max(x,end.x)+half, Math.max(y,end.y)+half)) return limit;
        const blocked = (p: Point) => walls.contact(p.x,p.y,half) || solidContact(this.game,p.x,p.y,half);
        for (let d = 0; d < limit; d += half / 2) {
            const p = step(Math.min(d + half / 2, limit));
            if (!blocked(p)) continue;
            let low = d, high = d + half / 2;
            while (high - low > .1) {
                const mid = (low + high) / 2, q = step(mid);
                if (blocked(q)) high = mid;
                else low = mid;
            }
            limit = Math.min(limit, low);
        }
        return limit;
    }

    public repel(radius: number, push: number) {
        const { x, y } = this.positionData.values;
        for (const unit of [...this.zone.players.values(), ...this.zone.mobs]) {
            if (unit === this || unit.isProjectileFlag || unit.deletionAnimation || unit.isPhased()) continue;
            const dx = unit.positionData.values.x - x, dy = unit.positionData.values.y - y, distance = Math.hypot(dx, dy);
            if (distance > 0 && distance <= radius && this.clearPath(this.positionData.values,unit.positionData.values)) unit.applyExternalKnockback(push * dx / distance, push * dy / distance);
        }
    }

    /** A landed attack can originate somewhere other than the attacker's hull. */
    public blow(tank: LivingEntity, damage: number, from: LivingEntity | Point = this, ceiling = Infinity) {
        const source = "positionData" in from ? from : this;
        const at = "positionData" in from ? from.positionData.values : from;
        if (!tank.hash || tank.deletionAnimation || tank.healthData.health <= 0 || tank.isPhased() || !this.clearPath(at, tank.positionData.values)) return false;
        const cap = Math.min(ceiling,catalog.maxBlow * tank.healthData.values.maxHealth), most = Math.min(damage, cap);
        this.hurt(tank, most * pastShields(tank, source, most, at), cap);
        return true;
    }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        if (amount > 0) this.skill?.lostHealth(amount);
        const tank = actor?.ownerTank;
        if (!tank || !tank.hash || amount <= 0) return;
        const tick = this.game.tick;
        this.skill?.damaged(tank, amount);
        if (this.kind === "sandWyrm" && this.master?.kind === "sandWyrm") this.master.skill?.damaged(tank,amount);
        const hit = this.hits.get(tank);
        this.hits.set(tank, { damage: amount + (hit && (this.remembers || tick - hit.tick < 1500) ? hit.damage : 0), tick });
        if (this.returning) {
            if (this.distanceHomeSq > catalog.spawn.turnBack ** 2) return;
            this.endReturn();
        }
        if (this.kind === "frostCrystal" && tick >= this.nextAttack && !this.jammed) {
            this.nextAttack = tick + catalog.ice.cooldown;
            this.iceUntil = tick + catalog.ice.duration;
            this.nameData.name = this.label + ":ice";
            for (const player of this.zone.players.values()) {
                if (Math.hypot(player.positionData.x-this.positionData.x, player.positionData.y-this.positionData.y) <= catalog.ice.radius &&
                    !this.zone.domeGrid.between(this.positionData.values, player.positionData.values)) {
                    player.applyEffect("slow", {amount: catalog.ice.slow, durationSec:catalog.ice.duration/25, sourceActor:this.toCombatActorRef()});
                }
            }
        }
        if (this.traits.includes("charge") && this.canCharge(tick) && !this.zone.inShortcut(tank) && !this.zone.domeGrid.at(tank.positionData.x,tank.positionData.y) && this.nearest(Infinity, [tank])) {
            this.chargeAt(tick, tank);
        }
    }

    public aim(target: LivingEntity) {
        return Math.atan2(target.positionData.y - this.positionData.y, target.positionData.x - this.positionData.x);
    }

    /** The closest target within range that an enemy tank's auto-aim could lock from here. */
    public nearest(range: number, targets = this.zone.targets) {
        const state = this._effects?.summary;
        if (state?.isLevitating) return;
        if (state?.isBlinded) range = Math.min(range, BLIND_VISION_RADIUS);
        let best: LivingEntity | undefined, distance = Infinity, priority = 0;
        const {x,y} = this.positionData.values;
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i];
            const pos = target.positionData.values;
            const dx = pos.x - x;
            if (Math.abs(dx) > range) continue;
            const dy = pos.y - y;
            if (Math.abs(dy) > range) continue;
            const d = Math.sqrt(dx*dx + dy*dy), p = target.getAutoAimPriority();
            // Visibility is only worth checking for a target that would win.
            if (d < range && isBetterAutoAimCandidate(d, p, distance, priority) &&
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
        if (this.game.tick < this.drumUntil) speed *= catalog.drummer.movement;
        speed = Math.min(speed, remaining);
        this.velocity.x = speed * Math.cos(angle) + this.pushX;
        this.velocity.y = speed * Math.sin(angle) + this.pushY;
    }

    private canCharge(tick: number) {
        return !this.skill?.active && tick >= this.downUntil && tick - this.charge >= catalog.charge.cooldown && !this.jammed && !this.held && !this.returning && this.distanceHomeSq <= catalog.spawn.chase ** 2;
    }

    public get canTrigger() { return this.countsAsKill() && !this.returning && !this.jammed && this.game.tick >= this.downUntil; }

    public cancelCharge() {
        const {warn,ticks} = catalog.charge;
        this.charge = this.isBoss ? -Infinity : this.game.tick - warn - ticks;
        this.nameData.name = this.label;
        this.halt();
    }

    /** From the start of the warning through the last step of the charge. */
    public get isBusy() {
        const { warn, ticks } = this.isBoss ? catalog.guardian.dash : catalog.charge;
        if (this.isBoss && this.lastPhase && this.lastPhase !== this.phase) return true;
        if (this.kind === "defender" && this.game.tick-this.sweepStart < catalog.defender.warning+catalog.defender.sweep) return true;
        return !!this.skill?.active || this.game.tick - this.charge < warn + ticks || this.isBoss && this.charging;
    }

    /** Collision resolution sees the step prepared by act() on the previous tick. */
    public get charging() {
        const { warn, ticks } = this.isBoss ? catalog.guardian.dash : catalog.charge;
        const step = this.game.tick - this.charge - warn;
        return step > 0 && step <= ticks && !this.held;
    }

    /** The hull can still be pushing two bodies together just after a dash ends. */
    public get clearingCharge() {
        const { warn, ticks } = this.isBoss ? catalog.guardian.dash : catalog.charge;
        const step = this.game.tick - this.charge - warn;
        return step > 0 && step <= ticks + 10;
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

    private chargeAt(tick: number, target: LivingEntity) {
        // A single mob's own cooldown is longer than the gap between two attackers.
        if (this.kind === "charger") {
            const starts = this.zone.chargeStarts;
            if (tick - (starts.get(target) ?? -Infinity) < catalog.charge.spacing) return;
            if (this.skill && !this.skill.trigger(target)) return;
            starts.set(target, tick);
        }
        this.warn(tick, this.aim(target));
    }

    private warn(tick: number, angle: number) {
        this.charge = tick;
        this.positionData.angle = this.direction = angle;
        this.nameData.name = this.label + ":charge";
    }

    private summon(angle: number, straight = false, kind: Species = "drone") {
        const radius = this.physicsData.size + 45;
        const drone = this.zone.spawnMob(kind, this.rarity, this.positionData.x + radius * Math.cos(angle), this.positionData.y + radius * Math.sin(angle));
        this.adopt(drone);
        drone.expires = this.game.tick + catalog.swarm.lifetime;
        drone.straight = straight;
        drone.direction = drone.positionData.angle = angle;
        if (drone.isProjectile() &&
            this.zone.domeGrid.freeWay(this.positionData.x, this.positionData.y, drone.positionData.x, drone.positionData.y, drone.physicsData.size + 1e-7) < 1) drone.destroy(false);
        return drone;
    }

    public adopt(child: Mob) {
        child.master = this;
        child.skill = undefined;
        this.summons.add(child);
    }

    public makeSmall(angle: number) {
        this.isPiece = true;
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
        piece.group = this.group;
        this.group?.members.push(piece);
        piece.lasts(life);
        return piece;
    }

    /** Whether a Tombstone may bring it back once it is destroyed: no elites or Bosses, nothing that others made, and only once. */
    private get mayRise() {
        return this.rarity !== 7 && !this.master && !this.isPiece && !this.isRisen && !this.isBoss && pool(this.kind)?.rule.xpMultiplier === catalog.normal.xpMultiplier;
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

    public healAfterRest() {
        this.skill?.reset();
        this.healthData.health = this.healthData.maxHealth;
        this.hits.clear();
        if (this.kind === 'sandWyrm') for (const part of this.summons) if (part.healthData.health > 0) part.healAfterRest();
    }

    /** Makes this one that has come back, with a share of its health. It is pale, so that everybody sees what it is. */
    public rise(health: number) {
        this.isRisen = true;
        this.skill = undefined;
        this.healthData.values.health *= health;
        this.styleData.values.opacity = .55;
    }

    /** Lets something it threw go on without it. */
    public setFree(thrown: Mob) { this.summons.delete(thrown); }

    /** Lets it vanish after some ticks. */
    public lasts(ticks: number) { this.expires = this.game.tick + ticks; }

    private clearSummons() {
        for (const mob of this.summons) if (mob.hash) mob.destroy(false);
        this.summons.clear();
    }

    public segments() { return [this,...Array.from(this.summons).filter(m => m.kind === "sandWyrm")]; }

    public growTail(points?: {x:number; y:number}[]) {
        const {min, max} = catalog.wyrm;
        const length = points ? points.length+1 : min + Math.floor(this.zone.random() * (max-min+1));
        let previous: Mob = this;
        for (let i = 1; i < length; ++i) {
            const part = this.summon(0, false, "sandWyrm");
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

    /** Allocate only on the first damaging contact with a tank. Shields and other bodies spend nothing. */
    private dealt?: WeakMap<LivingEntity, number>;
    private get cappedShot() {
        // The Summoner formation and Overlord cage use Mythic units shot by a Super.
        return (this.rarity === 7 || this.master?.rarity === 7) && this.kind !== "bolt" && this.kind !== "blade" && this.isProjectile();
    }

    protected override limitContact(tank: LivingEntity, damage: number) {
        if (!this.cappedShot) return damage;
        const left = catalog.maxBlow*tank.healthData.maxHealth - (this.dealt?.get(tank) ?? 0);
        if (left <= 0) this.destroy();
        return Math.max(0,Math.min(left,damage));
    }

    public override onCollisionHit(victim: LivingEntity, damage = 0) {
        const capped = this.cappedShot && !!(victim.entityTags & EntityTags.isTank);
        const previous = capped ? this.dealt?.get(victim) ?? 0 : 0;
        if (this.kind === "venomShot" && !previous && victim.isTankLikeTarget()) {
            const amount = catalog.venom.poison * catalog.damage[this.rarity] * computeProjectileAttackMultiplier(this);
            victim.applyEffect("poison", {amount, durationSec:3, sourceActor:this.toCombatActorRef()});
        }
        if (capped && damage > 0) {
            const total = previous+damage;
            if (total >= catalog.maxBlow*victim.healthData.maxHealth) this.destroy();
            else (this.dealt ??= new WeakMap()).set(victim,total);
        }
    }

    private wastes(tick: number) {
        if (this.kind === "ward" && this.master) {
            const angle = this.direction + tick*.025;
            this.positionData.x = this.master.positionData.x + Math.cos(angle)*catalog.summoner.radius;
            this.positionData.y = this.master.positionData.y + Math.sin(angle)*catalog.summoner.radius;
            return true;
        }
        if (this.kind === "venomShot") {
            this.move(this.direction, catalog.venom.speed);
            return true;
        }
        if (this.kind === "venomStar" && tick >= this.nextAttack) {
            const target = this.nearest(catalog.swarm.range);
            if (target) {
                const { count, interval, life } = catalog.venom;
                if (!this.nextAttack) this.direction = this.aim(target);
                this.nextAttack = tick + interval;
                this.positionData.angle = this.direction;
                for (let i = 0; i < count; ++i) {
                    const shot = this.summon(this.direction+i*2*Math.PI/count, true, "venomShot");
                    shot.expires = tick + life;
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
        this.skill?.reset();
        this.downUntil = 0;
        this._effects?.clearStagger(this.game.tick);
        this.sweepStart = -Infinity;
        this.detonationPending = false;
        this.healthData.health = this.healthData.maxHealth;
        this.hits.clear();
        this.clearSummons();
        this.positionData.x = this.homeX;
        this.positionData.y = this.homeY;
        this.velocity.x = this.velocity.y = 0;
        this.charge = -Infinity;
        this.lastPhase = 0;
        this.shieldRaised = false;
        this.leg = 0;
        this.nameData.name = this.label;
    }

    private fight(tick: number, target: LivingEntity) {
        const phase = this.phase, angle = this.aim(target);
        if ((this.kind === "fallenBooster" || this.kind === "guardian" && phase === 2) &&
            this.distanceHomeSq > catalog.spawn.chase ** 2) return;
        const changing = !!this.lastPhase && this.lastPhase !== phase;
        if (this.lastPhase !== phase) {
            this.lastPhase = phase;
            this.nextAttack = tick;
        }
        // Only the Defender fights with weapons; the others charge and summon.
        if (tick < this.nextAttack || this.jammed && this.kind !== "defender") return;
        if (this.kind === "fallenOverlord") {
            const {wave, interval, recall} = catalog.citadel;
            const count = wave * phase;
            for (let i = 0; i < count; i++) this.summon(angle + i*2*Math.PI/count, phase === 4).recall = tick + recall;
            this.nextAttack = tick + interval;
            return;
        }
        if (this.kind === "fallenBooster") {
            const {dashGap, dashRest, turn} = catalog.citadel;
            if (this.skill && (changing || !this.skill.trigger())) return;
            this.warn(tick, angle + (this.leg % 2 ? turn : -turn));
            this.nextAttack = tick + dashGap;
            if (++this.leg >= phase + 1) { this.leg = 0; this.nextAttack += dashRest; }
            return;
        }
        if (this.kind === "defender") {
            if (this.skill?.active) return;
            const {warning,sweep,exposure,traps} = catalog.defender;
            this.sweepStart = tick;
            this.detonationPending = !!this.skill;
            this.nextAttack = tick + warning + sweep + exposure;
            this.positionData.angle = this.direction = angle;
            this.nameData.name = this.label + ":sector";
            const count = traps * phase;
            for (let i = 0; i < count; ++i) this.shot(angle + 2*Math.PI*i/count, "mine");
            return;
        }
        if (this.kind === "summoner") {
            this.nextAttack = tick + catalog.summoner.interval;
            if (phase === 3) this.summon(angle, false, "sandWyrm").growTail();
            else for (let i = 0; i < catalog.summoner.swarm; ++i) this.summon(i*Math.PI*2/catalog.summoner.swarm, false, "cube");
            return;
        }
        this.nextAttack = tick + catalog.guardian.interval;
        if (phase === 1) {
            for (const offset of [-.8,0,.8]) this.summon(angle + offset);
        } else if (phase === 2) this.warn(tick, angle);
        else for (let i = 0; i < catalog.guardian.burst; i++) this.summon(angle + 2*Math.PI*i/catalog.guardian.burst, true);
    }

    public traps() { return [...this.summons].filter(m=>m.kind === "mine" && m.hash && !m.deletionAnimation && m.healthData.health>0); }

    public recallDrones(drones: Mob[]) {
        let room = catalog.citadel.wave*this.phase;
        for (const unit of this.summons) if (unit.kind === "drone" && !unit.orders && unit.healthData.health>0) room--;
        for (const drone of drones) if (drone.hash && drone.healthData.health>0) {
            drone.orders = undefined;
            if (room-- <= 0) drone.destroy(false);
            else {
                drone.recall = this.game.tick+catalog.citadel.recall;
                drone.lasts(catalog.swarm.lifetime);
            }
        }
    }

    private get exposed() {
        const {warning, sweep, exposure} = catalog.defender;
        const age = this.game.tick - this.sweepStart - warning - sweep;
        return age >= 0 && age < exposure;
    }

    public shot(angle: number, kind: "mine" | "missile" | "shell" | "minion" | "stone" | "venomShot", speed: number = catalog.ruins.speed) {
        const shot = this.summon(angle, false, kind);
        shot.shellSpeed = speed;
        if (kind === "shell" || kind === "missile") shot.expires = this.game.tick + catalog.ruins.life;
        if (kind === "venomShot") shot.lasts(catalog.venom.life);
        if (kind === "mine") shot.move(angle, 38);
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
            case "defender": {
                const {warning,sweep,halfArc} = catalog.defender;
                const dt = tick - this.sweepStart - warning;
                if (dt >= 0 && dt < sweep && dt % Math.max(1, 4-this.phase) === 0) {
                    const angle = this.direction + halfArc * (2*dt/sweep - 1);
                    this.shot(angle, "shell");
                }
                if (dt >= sweep) this.nameData.name = this.exposed ? this.label + ":exposed" : this.label;
                if (this.detonationPending && this.exposed) {
                    // The first engagement or EMP recovery can end part-way through exposure. Never
                    // shorten a warning or push the next ordinary sweep back to fit a late detonation.
                    const tooLate = tick + catalog.superSkills.defender.warn > this.nextAttack;
                    if (tooLate || !this.traps().length || this.skill?.trigger()) this.detonationPending = false;
                }
                return false;
            }
            case "shell": this.move(this.direction, this.shellSpeed); return true;
            case "mine": return true;
            case "missile": {
                const target = this.nearest(r.range);
                if (target) this.turn(this.aim(target));
                this.move(this.positionData.angle, r.missileSpeed);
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
        const target = this.nearest(r.range);
        if (!target) return false;
        const angle = this.aim(target);
        if (this.kind === "shieldBearer") { this.turn(angle); return true; }
        this.positionData.angle = angle;
        if (this.weapon) this.move(angle + (tick % 150 < 75 ? 1 : -1)*Math.PI/2, r.strafe);
        if (this.kind === "carrier" || this.kind === "minion") this.move(angle, this.kind === "carrier" ? 2 : 5);
        if (tick < this.nextAttack || this.kind === "carrier" && this.jammed || this.kind === "sentry" && this.skill?.soft) return true;
        this.nextAttack = tick + r.salvo;
        if (this.kind === "carrier") {
            for (let i = 0; i < r.drones; i++) this.summon(angle + 2*Math.PI*i/r.drones).recall = tick + r.recall;
            this.nextAttack = tick + r.carrierCycle;
        } else if (this.weapon) {
            // The mob curves already scale this shot. Only the reload follows the barrel's shape.
            const { rarities } = WEAPON_BY_ID[this.weapon];
            const weapon = rarities[0], shape = rarities[this.rarity];
            const spec = weapon.drone ?? weapon.barrels[0];
            const shot = this.shot(angle, this.weapon === "factory" ? "minion" : this.weapon === "trapper" ? "mine" : "missile");
            shot.damagePerTick *= spec.dmg;
            shot.healthData.health = shot.healthData.maxHealth *= spec.hp;
            this.nextAttack = tick + Math.round(r.reload * (shape.drone ?? shape.barrels[0]).reload);
        } else if (this.kind === "rocketNest") this.shot(angle, "missile");
        else for (const offset of this.kind === "sentry" ? [-.24,0,.24] : [0]) this.shot(angle+offset, "shell");
        return true;
    }

    private readonly spin: number;
    private turnAt = 0;
    private walking = false;
    private heading = 0;

    public override onSolidWallContact(wallTeam: Entity | null, nx = 0, ny = 0) {
        super.onSolidWallContact(wallTeam, nx, ny);
        this.skill?.wall(nx, ny);
        if (this.returning && (nx || ny)) {
            if (!this.wallSide) {
                const along = nx * (this.homeY - this.positionData.y) - ny * (this.homeX - this.positionData.x);
                this.wallSide = Math.abs(along) < 1e-7 ? (this.zone.random() < .5 ? -1 : 1) : Math.sign(along);
            }
            this.wallTick = this.game.tick;
            this.tangent = Math.atan2(ny, nx) + this.wallSide * Math.PI / 2;
        }
        const {warn,ticks} = this.isBoss ? catalog.guardian.dash : catalog.charge;
        if (this.game.tick - this.charge < warn + ticks && Math.cos(this.direction)*nx + Math.sin(this.direction)*ny < 0) {
            if (this.kind === "fallenBooster" && this.skill?.active && this.game.tick-this.charge < warn) return this.skill.cancel();
            this.charge = this.game.tick - warn - ticks;
            this.nameData.name = this.label;
        }
        this.turnAt = 0;
        this.walking = false;
    }

    protected wander(tick: number, faceHeading = true) {
        const speed = catalog.species[this.kind].drift;
        if (!speed || this.master) return;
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

    protected get changingPhase() { return this.isBoss && this.lastPhase !== 0 && this.phase !== this.lastPhase; }

    public override tick(tick: number) {
        super.tick(tick);
        if (!this.hash || this.deletionAnimation) return;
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
        if (this.orders) return this.orders();
        if (this.pushX || this.pushY) {
            // The same friction as applyPhysics(), so both fade together.
            this.pushX *= .9;
            this.pushY *= .9;
            if (this.pushX ** 2 + this.pushY ** 2 < .01) this.pushX = this.pushY = 0;
        }
        if (this.kind === "frostCrystal" && tick === this.iceUntil) this.nameData.name = this.label;
        if (this.downUntil) {
            if (tick < this.downUntil) return this.halt();
            this.downUntil = 0;
            this.nameData.name = this.beforeDown;
        }
        if (this.returning) {
            if (this.distanceHomeSq > catalog.spawn.home ** 2) return this.walkHome(tick);
            this.endReturn();
        } else if (this.distanceHomeSq > catalog.spawn.chase ** 2 && this.canReturn && !this.isBusy) {
            return this.walkHome(tick);
        }
        if (this.skill && this.changingPhase) this.skill.cancel();
        else if (this.skill?.tick(tick) || tick < this.downUntil) return;
        this.act(tick);
    }

    private get distanceHomeSq() {
        return (this.homeX - this.positionData.x) ** 2 + (this.homeY - this.positionData.y) ** 2;
    }

    private get canReturn() {
        if (this.master || this.isPiece || this.isProjectile() || this.rooted || this.isBoss) return false;
        switch (this.kind) {
            case "courier": case "gunboat": case "harvester": case "mimic": case "boulder": case "chariot": case "blade": return false;
            default: return true;
        }
    }

    protected get returning() { return this.returnSince !== undefined; }
    /** Drop work that must not be resumed when the mob gets home. */
    protected onReturn() {}

    private endReturn() {
        this.returnSince = undefined;
        this.wallSide = 0;
        this.move(0, 0);
    }

    protected get walkingSpeed(): number {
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
        if (this.wastes(tick)) return;
        let engaged = this.ruins(tick);
        if (this.kind === "charger" && this.canCharge(tick)) {
            const target = this.nearest(catalog.swarm.range);
            if (target) this.chargeAt(tick, target);
        }
        if (this.fallen) {
            const target = this.nearest(catalog.ruins.range);
            if (target) {
                engaged = true;
                const angle = this.positionData.angle = this.aim(target);
                this.move(angle, this.fallen === "spike" ? catalog.swarm.speed : catalog.ruins.strafe);
                if (this.fallen !== "spike" && tick >= this.nextAttack) {
                    this.shot(angle, this.fallen === "ac" ? "shell" : "mine");
                    this.nextAttack = tick + catalog.ruins.salvo;
                }
            }
        }
        const swarm = catalog.swarm;
        if (this.isBoss) {
            const target = this.nearest(this.zone.map.boss.radius);
            if (target) this.fight(tick, target);
        }
        const age = tick - this.charge;
        const { warn, ticks, speed } = this.isBoss ? catalog.guardian.dash : catalog.charge;
        if (age < warn + ticks) {
            this.move(this.direction, age < warn ? 0 : speed);
            if (age === warn) this.nameData.name = this.label;
        } else {
            const dx = this.homeX - this.positionData.x, dy = this.homeY - this.positionData.y;
            if (this.straight) this.move(this.direction, swarm.droneSpeed);
            else if (this.kind === "hive") {
                this.positionData.x = this.homeX;
                this.positionData.y = this.homeY;
                if (tick >= this.nextAttack && this.summons.size < swarm.limit && !this.jammed) {
                    const target = this.nearest(swarm.range);
                    if (target) { this.summon(this.aim(target)); this.nextAttack = tick + swarm.interval; }
                }
            } else if (this.isBoss && dx*dx + dy*dy > catalog.arena.leash ** 2) {
                this.move(this.positionData.angle = Math.atan2(dy, dx), catalog.spawn.homeSpeed);
            } else if (engaged) return;
            else if (this.traits.includes("swarm") || this.kind === "drone" || this.kind === "cube" || this.kind === "sandWyrm") {
                const target = this.nearest(swarm.range);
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
        this.onBroken?.();
        this.skill?.cancel();
        if (this.previousPart) this.shortenTail();
        this.clearSummons();
        if (this.countsAsKill()) this.zone.reward(this);
        if (this.mayRise) for (const stone of this.zone.tombstones) if (stone.claim(this)) break;
    }
    public override delete() {
        this.skill?.cancel();
        if (this.previousPart) this.shortenTail();
        this.clearSummons();
        this.master?.summons.delete(this);
        this.zone.mobs.delete(this);
        super.delete();
    }
}
