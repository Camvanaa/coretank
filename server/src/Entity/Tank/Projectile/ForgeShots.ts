import { fullHits, SERVER_TPS, VisualEventKind } from "../../../../../shared/src";
import { NameFlags, StyleFlags } from "../../../Const/Enums";
import type GameServer from "../../../Game";
import { Entity } from "../../../Native/Entity";
import { NameGroup } from "../../../Native/FieldGroups";
import { resolveSolidWalls, solidContact, wallsBetween } from "../../../Physics/SolidWalls";
import { canHitInArea, isShot, livingInCircle } from "../../../coretank/abilities/area";
import { computeSettledDamage } from "../../../coretank/damage";
import { computeHitReactionSplits, elementalVulnerabilityFactor, evaluateElementHit, playerElementDamageFactor, playerElementResistanceFactor, settleElementEvents, triggerDendroCoresInCircle } from "../../../coretank/elementCombat";
import type { EmberMark } from "../../../coretank/effects";
import { computeProjectileAttackMultiplier, pastShields, SHIELD_REFERENCE_BODY_DAMAGE } from "../../../coretank/shields/absorption";
import LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type Bullet from "./Bullet";
import { Ranged } from "./StormShots";

const moltenPatches = new WeakMap<GameServer, { open: Set<CrucibleBall>; lastTick: number }>();
const moltenNext = new WeakMap<LivingEntity, number>();

export class CrucibleBall extends Ranged {
    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.crucible!;
    private opened = 0;
    private durationTicks = 0;
    private intervalTicks = 0;
    private pulseShare = 0;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.nameData.flags = NameFlags.hiddenName;
        const { minSec, chargeSec, minRange, range, size, power } = this.rules;
        const minTicks = Math.ceil(minSec * SERVER_TPS), fullTicks = Math.ceil(chargeSec * SERVER_TPS);
        const t = Math.max(0, Math.min(1, (this.barrelEntity.draw - minTicks) / Math.max(1, fullTicks - minTicks)));
        const strength = 1 + (power - 1) * t;
        this.remaining = minRange + (range - minRange) * t;
        this.physicsData.values.size *= 1 + (size - 1) * t;
        this.damagePerTick *= strength;
        this.healthData.values.health = this.healthData.values.maxHealth *= strength;
    }

    public override get chargesCapacitors() { return !this.grounded; }
    public override bend(angle: number) { if (!this.grounded) super.bend(angle); }

    public override onPassiveDeath(source: LivingEntity | null) {
        if (!this.grounded && source && !isShot(source)) this.leavePatch();
    }

    protected override end() {
        if (this.grounded) return;
        if (this.healthData.health <= 0 || !this.leavePatch()) this.destroy(false);
    }

    private leavePatch() {
        const { x, y } = this.positionData.values;
        if (!this.canPlaceAt(x, y) || solidContact(this.game, x, y, 0)) return false;
        const { radius, duration, intervalSec, burn } = this.rules;
        const total = Math.max(1, Math.ceil(duration * SERVER_TPS));
        const interval = Math.max(1, Math.ceil(intervalSec * SERVER_TPS));
        if (!this.place("molten", radius, total, "forge")) return false;
        this.healthData.health = this.healthData.values.maxHealth;
        this.opened = this.game.tick;
        this.durationTicks = total;
        this.intervalTicks = interval;
        this.pulseShare = burn / Math.ceil(total / interval);
        let group = moltenPatches.get(this.game);
        if (!group) moltenPatches.set(this.game, group = { open: new Set(), lastTick: -1 });
        group.open.add(this);
        this.game.entities.weaponAreas.add(this);
        return true;
    }

    public beforeContacts(tick: number) {
        const group = moltenPatches.get(this.game);
        if (!group || group.lastTick === tick) return;
        group.lastTick = tick;
        const best = new Map<LivingEntity, { patch: CrucibleBall; power: number }>();
        for (const patch of Array.from(group.open)) {
            if (!patch.hash || patch.deletionAnimation) { group.open.delete(patch); continue; }
            const age = tick - patch.opened - 1;
            const { x, y } = patch.positionData.values;
            if (!patch.allowed || age >= patch.durationTicks || patch.game.arena.domeGrid?.at(x, y) ||
                patch.game.arena.shortcutAt(x, y) || solidContact(patch.game, x, y, 0)) {
                patch.destroy(false);
                continue;
            }
            patch.physicsData.width = patch.durationTicks - age;
            if (patch.owner.isPhased()) continue;
            triggerDendroCoresInCircle(patch.game, patch, x, y, patch.rules.radius, tick, { element: "fire" });
            const mult = computeProjectileAttackMultiplier(patch);
            for (const unit of livingInCircle(patch.game, x, y, patch.rules.radius, u => patch.target(u) && !u.blocksHit(patch, { isWeapon: true }))) {
                if (tick < (moltenNext.get(unit) ?? 0)) continue;
                const power = patch.strikeDamage(unit, patch.pulseShare, patch.healthData.values.maxHealth) * mult;
                const prev = best.get(unit);
                if (!prev || power > prev.power) best.set(unit, { patch, power });
            }
        }
        for (const [unit, { patch }] of best) {
            patch.hit(unit, patch.pulseShare);
            moltenNext.set(unit, tick + patch.intervalTicks);
        }
    }

    public override tick(tick: number) {
        if (!this.grounded) return super.tick(tick);
        if (!this.hash || !this.allowed) { this.destroy(false); return; }
        if (this.hasProgramTick && this.program) this.program.onTick(tick);
    }

    public override delete() {
        if (this.grounded) {
            moltenPatches.get(this.game)?.open.delete(this);
            this.game.entities.weaponAreas.delete(this);
        }
        super.delete();
    }
}

export class SplitCore extends Ranged {
    private readonly rules = this.barrelEntity.definition.bullet.split!;
    private readonly normals: { x: number; y: number }[] = [];

    /** The shell itself carries the damage of a blunt hit from aim() on. */
    public get shardDamage() { return this.damagePerTick / (this.rules.count * this.rules.blunt); }

    public aim() {
        const { mouse } = this.owner.inputs;
        if (this.customOrigin) {
            const { x, y } = this.positionData.values;
            const radius = Math.min(this.remaining, Math.max(this.rules.minRange, Math.hypot(mouse.x - x, mouse.y - y)));
            this.remaining = Math.max(0, radius);
            this.damagePerTick *= this.rules.count * this.rules.blunt;
            return;
        }
        const { x, y } = this.owner.positionData.values;
        const radius = Math.min(this.remaining, Math.max(this.rules.minRange, Math.hypot(mouse.x - x, mouse.y - y)));
        // Intersect the barrel axis with the cursor circle, even for an offset mount.
        const dx = this.positionData.x - x, dy = this.positionData.y - y;
        const c = Math.cos(this.movementAngle), s = Math.sin(this.movementAngle);
        const side = dy * c - dx * s;
        const travel = Math.sqrt(Math.max(0, radius * radius - side * side)) - dx * c - dy * s;
        if (travel < 0) {
            this.positionData.x += travel * c;
            this.positionData.y += travel * s;
        }
        this.remaining = Math.max(0, travel);
        this.damagePerTick *= this.rules.count * this.rules.blunt;
        // A long muzzle can already be on the other side of a thin wall.
        resolveSolidWalls(this, x, y, true);
    }

    public override onSolidWallContact(team?: Entity | null, nx = 0, ny = 0) {
        if (nx || ny) this.normals.push({ x: nx, y: ny });
        super.onSolidWallContact(team, nx, ny);
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (!this.wall && this.remaining > 0 && !this.owner.isPhased() && this.target(unit)) {
            this.hit(unit, 1);
            this.destroy();
        }
        return true;
    }

    public override tick(tick: number) {
        super.tick(tick);
        if (this.remaining <= 0 && !this.wall) this.end();
    }

    protected override end() {
        if (!this.hash || this.deletionAnimation || this.healthData.health <= 0) return;
        if (!this.barrelEntity.hash || !this.owner.hash || this.owner.deletionAnimation || this.owner.inTransit) return this.destroy(false);
        const { frontDeg, rearDeg } = this.rules;
        const hits = new WeakMap<ObjectEntity, Set<Shard>>();
        for (const offset of [-frontDeg, frontDeg, -rearDeg, rearDeg]) {
            const angle = this.movementAngle + offset * Math.PI / 180;
            if (this.normals.some(n => n.x * Math.cos(angle) + n.y * Math.sin(angle) < -1e-7)) continue;
            const shard = new Shard(this, hits, this.barrelEntity, this.tank, this.tankDefinition, angle);
            this.program?.guideFragment?.(shard);
        }
        this.destroy();
    }
}

class Shard extends Ranged {
    private readonly shot: number;

    constructor(shell: SplitCore, private readonly hits: WeakMap<ObjectEntity, Set<Shard>>, ...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        const { speed, size, travel } = this.barrelEntity.definition.bullet.split!;
        this.shot = shell.meterShotId;
        this.talents = shell.talents;
        this.inheritWind(shell);
        this.remaining = travel;
        this.baseSpeed = this.baseAccel *= speed;
        this.positionData.values.x = shell.positionData.x;
        this.positionData.values.y = shell.positionData.y;
        this.physicsData.values.size = shell.physicsData.size * size;
        this.styleData.values.color = shell.styleData.color;
        this.styleData.values.flags |= StyleFlags.isFragment;
        this.healthData.values.maxHealth = shell.healthData.maxHealth;
        this.healthData.values.health = shell.healthData.health;
        this.damagePerTick = shell.shardDamage;
        this.hasCustomCollision = true;
    }

    public override getMeterShotId() { return this.shot; }

    public override shouldCollideWith(other: ObjectEntity) {
        const hits = this.hits.get(other);
        return !hits || hits.has(this) || hits.size < this.barrelEntity.definition.bullet.split!.limit;
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (!this.shouldCollideWith(unit)) return true;
        // Count distinct shards, not the successive contacts that spend their penetration.
        const hits = this.hits.get(unit);
        if (hits) hits.add(this);
        else this.hits.set(unit, new Set([this]));
        return false;
    }
}

const isEmberTarget = (unit: LivingEntity) =>
    !unit.isShield() && !unit.isDeployable() && !unit.isCover() && (unit.isTankLikeTarget() || unit.isDrone());

interface CinderChain {
    used: number;
    readonly limit: number;
    lastTick: number;
}

interface QueuedEmber {
    readonly due: number;
    readonly x: number;
    readonly y: number;
    readonly embers: EmberMark[];
    readonly chain: CinderChain;
}

class CinderQueue {
    private readonly items: QueuedEmber[] = [];
    constructor(private readonly game: GameServer) {}

    public push(item: QueuedEmber) {
        this.items.push(item);
        this.game.entities.weaponAreas.add(this);
    }

    public beforeContacts(tick: number) {
        let write = 0;
        const due: QueuedEmber[] = [];
        for (const item of this.items) {
            if (item.due <= tick) due.push(item);
            else this.items[write++] = item;
        }
        this.items.length = write;
        for (const item of due) runEmberList(this.game, item.x, item.y, item.embers, item.chain);
        if (this.items.length === 0) this.game.entities.weaponAreas.delete(this);
    }
}

const cinderQueues = new WeakMap<GameServer, CinderQueue>();
const emberDetonated = new WeakMap<LivingEntity, Set<number>>();
let activeChain: CinderChain | null = null;

class EmberBlast extends LivingEntity {
    public constructor(game: GameServer, x: number, y: number, private readonly ember: EmberMark) {
        super(game);
        this.isPhysical = false;
        this.positionData.values.x = x;
        this.positionData.values.y = y;
        this.relationsData.values.team = ember.team;
        const owner = ember.actor.ownerTank;
        if (owner && Entity.exists(owner) && !owner.deletionAnimation && !owner.inTransit) {
            this.relationsData.values.owner = owner;
        }
        this.weaponRarity = ember.rarity;
        if (game.arena?.playerDamage && ember.actor.ownerCamera) {
            this.combatScale = { weapon: ember.rarity, camera: ember.actor.ownerCamera };
        }
        this.talents = ember.talents;
        this.healthData.values.health = this.healthData.values.maxHealth = ember.baseHealth;
        this.damagePerTick = ember.baseDamage;
    }

    public override isWeaponProjectile() { return true; }
    public override getMeterWeaponIndex() { return this.ember.weaponIndex; }
    public override getMeterShotId() { return this.ember.meterShotId; }
    public override getElementWeaponId() {
        const kind = this.ember.actor.ownerTank?.loadout?.weapons[this.ember.weaponIndex]?.kind;
        return kind && kind !== "etched" ? kind : "cindershot";
    }
    public override getElementRarity() { return this.ember.rarity; }
    public override isPlayerCombatSource() { return Boolean(this.ember.actor.ownerTank || this.ember.actor.ownerCamera); }
    public override getElementalPierce() {
        const owner = this.ember.actor.ownerTank;
        return owner && owner.hash !== 0 ? owner.getElementalPierce() : this.ember.elementalPierce;
    }
    public override getElementalDamageBonus() {
        const owner = this.ember.actor.ownerTank;
        return owner && owner.hash !== 0 ? owner.getElementalDamageBonus() : this.ember.elementalDamageBonus;
    }
    public override toCombatActorRef() { return this.ember.actor; }
    public override projectileBonus(target?: LivingEntity) {
        const breaker = this.talents?.breaker;
        return breaker && (!target || target.getForcefieldReduction() > 0) ? breaker.damage / 100 : 0;
    }

    public detonate() {
        const { x, y } = this.positionData.values, { ember } = this;
        if (ember.actor.ownerCamera && !Entity.exists(ember.actor.ownerCamera)) return;
        const owner = ember.actor.ownerTank;
        if (owner && Entity.exists(owner) && (owner.isPhased() || owner.inTransit)) return;
        triggerDendroCoresInCircle(this.game, this, x, y, ember.radius, this.game.tick, { element: "fire", sourceActor: ember.actor });
        const targets = livingInCircle(this.game, x, y, ember.radius, u =>
            !isShot(u) && canHitInArea(this, u) && !wallsBetween(this.game, x, y, u.positionData.x, u.positionData.y));
        const attackMul = computeProjectileAttackMultiplier(this);
        for (const unit of targets) {
            if (!unit.hash || unit.deletionAnimation || unit.healthData.values.health <= 0.0001) continue;
            if (unit.blocksHit(this, { isWeapon: true })) continue;
            const threat = ember.damageMult * this.getShieldThreatBase() * attackMul;
            const share = ember.damageMult * pastShields(unit, this, threat, { x, y });
            if (share <= 0) continue;
            const factor = this.damageFactor(unit);
            const touches = this.healthData.values.health * this.damageFactor(unit, "strike") / factor /
                Math.max(SHIELD_REFERENCE_BODY_DAMAGE, unit.getCollisionDamageAgainst(this));
            let rawDamage = share * this.damagePerTick * factor * fullHits(touches) * unit.damageReduction;
            const elemHit = rawDamage > 0 && unit.canReceiveElements()
                ? evaluateElementHit(this, unit, this.game.tick, {
                    isWeapon: true,
                    isSkill: false,
                    weaponIndex: ember.weaponIndex,
                    sourceActor: ember.actor,
                })
                : null;
            if (elemHit && elemHit.multiplier !== 1) rawDamage *= elemHit.multiplier;
            const attacker = this.resolveCombatOwnerLiving()?._effects?.summary, state = unit._effects?.summary;
            const settled = computeSettledDamage({
                rawDamage,
                attackerDamageBoost: (attacker?.damageBoost ?? 0) + this.projectileBonus(unit),
                attackerSuppression: attacker?.suppression ?? 0,
                attackerPhased: attacker?.isPhased,
                attackerShieldbreaker: attacker?.hasShieldbreaker,
                targetVulnerability: state?.vulnerability ?? 0,
                targetDefensePoints: unit.getEffectiveDefensePoints(),
                targetForcefieldReduction: unit.getForcefieldReduction(),
                targetPhased: state?.isPhased,
            });
            const damageElement = elemHit ? elemHit.element : "fire";
            const directRes = settled.finalDamage > 0
                ? playerElementResistanceFactor(this, unit, damageElement, null)
                : 1;
            const vuln = elementalVulnerabilityFactor(unit, damageElement, "explosion");
            const directElemMul = settled.finalDamage > 0
                ? playerElementDamageFactor(this, unit, damageElement) * vuln
                : 1;
            const directScale = directRes * directElemMul;
            const directFinal = settled.finalDamage * directScale;
            let finalDamage = directFinal;
            let preMitigationDamage = settled.preMitigationDamage * directScale;
            let forcefieldAbsorbed = settled.forcefieldAbsorbed * directScale;
            let addFinal = 0;
            if (elemHit && elemHit.additiveRaw > 0 && !attacker?.isPhased && !state?.isPhased) {
                const addRes = playerElementResistanceFactor(this, unit, damageElement, elemHit.additiveReaction);
                const addPre = elemHit.additiveRaw * unit.damageReduction * settled.vulnMul * addRes * vuln;
                const addPostDp = addPre * settled.dpMul;
                addFinal = addPostDp * settled.ffMul;
                finalDamage += addFinal;
                preMitigationDamage += addPre;
                forcefieldAbsorbed += addPostDp * (1 - settled.ffMul);
            }
            if (finalDamage <= 0) {
                if (elemHit) settleElementEvents(this.game, unit, elemHit, this.game.tick);
                continue;
            }
            if (forcefieldAbsorbed > 0) unit.forcefieldProvider?.onAbsorb?.(forcefieldAbsorbed, this.game.tick);
            const hpBefore = unit.healthData.values.health;
            unit.receiveDamage(this, finalDamage, {
                isWeapon: true,
                isSkill: false,
                preMitigationDamage,
                sourceActor: ember.actor,
                damageElement,
                reactionSplits: computeHitReactionSplits(elemHit, directFinal, addFinal),
            });
            if (elemHit) settleElementEvents(this.game, unit, elemHit, this.game.tick);
            if (isEmberTarget(unit) && (unit.healthData.values.health < hpBefore || unit.isUnkillable())) {
                if (unit.healthData.values.health > 0.0001 && !unit.deletionAnimation) {
                    unit.applyEffect("ember", { durationSec: ember.durationSec, ember });
                } else if (!emberDetonated.get(unit)?.has(ember.ownerKey)) {
                    handleEmberDeath(unit, [{ ...ember, untilTick: this.game.tick + 1 }]);
                }
            }
        }
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius: ember.radius, color: 0xff6b2b, durationMs: 280 });
    }
}

function runEmberList(game: GameServer, x: number, y: number, embers: EmberMark[], chain: CinderChain) {
    const prev = activeChain;
    activeChain = chain;
    try {
        for (const ember of embers) {
            const blast = new EmberBlast(game, x, y, ember);
            try { blast.detonate(); } finally { blast.destroy(false); }
        }
    } finally {
        activeChain = prev;
    }
}

function handleEmberDeath(victim: LivingEntity, embers: EmberMark[]) {
    if (!embers.length) return;
    let seen = emberDetonated.get(victim);
    if (!seen) emberDetonated.set(victim, seen = new Set());
    for (const e of embers) seen.add(e.ownerKey);
    const { x, y } = victim.positionData.values, { game } = victim;
    if (!activeChain) {
        const limit = embers.reduce((m, e) => Math.max(m, e.limit), 0);
        runEmberList(game, x, y, embers, { used: 0, limit, lastTick: game.tick });
        return;
    }
    const room = activeChain.limit - activeChain.used;
    if (room <= 0) return;
    const chosen = embers.slice(0, room);
    activeChain.used += chosen.length;
    const due = Math.max(game.tick + 2, activeChain.lastTick + 2);
    activeChain.lastTick = due;
    let queue = cinderQueues.get(game);
    if (!queue) cinderQueues.set(game, queue = new CinderQueue(game));
    queue.push({ due, x, y, embers: chosen, chain: activeChain });
}

LivingEntity.onEmberDeath = handleEmberDeath;

export class CinderShot extends Ranged {
    private readonly rules = this.barrelEntity.definition.bullet.cinder!;
    private readonly mark: Omit<EmberMark, "untilTick">;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        const owner = this.owner;
        const ownerKey = ((owner.preservedHash & 0xffff) << 16) | (owner.id & 0xffff);
        this.mark = {
            ownerKey,
            actor: owner.toCombatActorRef(),
            team: this.relationsData.values.team,
            rarity: this.rarity,
            weaponIndex: this.weaponIndex,
            meterShotId: this.meterShotId,
            baseDamage: this.damagePerTick,
            baseHealth: this.healthData.values.maxHealth,
            damageMult: this.rules.damage,
            radius: this.rules.radius,
            durationSec: this.rules.duration,
            limit: this.rules.limit,
            talents: owner.talents,
            elementalPierce: owner.getElementalPierce(),
            elementalDamageBonus: owner.getElementalDamageBonus(),
        };
    }

    public override onCollisionHit(victim: LivingEntity, dealt: number, postAttack: number) {
        super.onCollisionHit(victim, dealt, postAttack);
        if (!isEmberTarget(victim)) return;
        if (victim.healthData.values.health > 0.0001 && !victim.deletionAnimation) {
            victim.applyEffect("ember", { durationSec: this.rules.duration, ember: this.mark });
        } else if (!emberDetonated.get(victim)?.has(this.mark.ownerKey)) {
            handleEmberDeath(victim, [{ ...this.mark, untilTick: this.game.tick + 1 }]);
        }
    }
}

export class RecastShot extends Ranged {
    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        const scrap = this.barrelEntity.recaster?.consume(this.game.tick)
            ?? this.owner.recasters[this.weaponIndex]?.consume(this.game.tick)
            ?? 0;
        if (scrap > 0) {
            const { bonus, size } = this.barrelEntity.definition.bullet.recast!;
            this.damagePerTick *= 1 + scrap * bonus;
            this.physicsData.values.size *= 1 + scrap * size;
        }
    }
}
