import { expedition, programLookFlags, SERVER_TPS, VisualEventKind, WEAPON_BY_ID, type ShotGroup } from "../../../../../shared/src";
import { PhysicsFlags, PositionFlags } from "../../../Const/Enums";
import type LivingEntity from "../../../Entity/Live";
import type ObjectEntity from "../../../Entity/Object";
import type Barrel from "../../../Entity/Tank/Barrel";
import { broodPrey, sufferBroodRetaliation } from "../../../Entity/Tank/Projectile/AnthillShots";
import { fly, markLanding, TOP } from "../../../Entity/Tank/Projectile/lob";
import { StormShot } from "../../../Entity/Tank/Projectile/StormShots";
import { solidContact } from "../../../Physics/SolidWalls";
import { canHitInArea, isShot, livingInCircle } from "../../abilities/area";
import type { HitKind } from "../../damage";
import { isPveCombatTarget } from "../../elementCombat";
import { buildCircuitBarrelDefs } from "../../loadout";
import { computeProjectileAttackMultiplier, pastShields, SHIELD_REFERENCE_BODY_DAMAGE } from "../../shields/absorption";
import { CONCENTRATED_BLAST_RADIUS } from "../damage";
import { canSpawnAt, makeShotBarrel, projectileBarrel } from "../secondary";
import type { Caster, FlyingShot, Origin, SpecialFactory } from "../types";
import { registerSpecial } from "./index";
import { launchSpecial, specialAngle, specialBarrel, specialPoints, type SpecialShot } from "./launch";

const BROOD = WEAPON_BY_ID.broodcannon.brood!;
const SIGHT = 1400;

/** A cast at the muzzle turns about the tank. A payload turns about its carrier. */
function pivot(caster: Caster, at: Origin) {
    const muzzle = caster.muzzle();
    return at.x === muzzle.x && at.y === muzzle.y ? caster.tank.positionData.values : at;
}

function openOrigin(caster: Caster, at: Origin) {
    const domes = caster.tank.game.arena.domeGrid;
    return canSpawnAt(caster.tank, at) && !domes?.between(pivot(caster, at), at);
}

/** A bite spends a Cannon shot's penetration, independently of the summon's remaining health. */
class PointShot extends StormShot {
    private readonly strength = this.healthData.values.maxHealth;
    public readonly hasBlast: boolean = false;
    public leave?: () => void;

    constructor(barrel: Barrel, caster: Caster, origin: Origin) {
        super(barrel, caster.tank, caster.tank.definition, origin.angle, origin);
        this.hasCustomCollision = true;
        this.refraction = "never";
        this.reflectsOffMirror = false;
        this.baseSpeed = this.baseAccel;
    }

    protected impact(unit: LivingEntity, share = 1, kind: HitKind = "projectile"): void {
        const damage = this.impactPart(unit, share, kind);
        if (damage !== null) this.program?.onHit(unit, damage);
    }

    protected impactPart(unit: LivingEntity, share = 1, kind: HitKind = "projectile"): number | null {
        if (!unit.hash || unit.deletionAnimation || unit.healthData.values.health <= 0 || unit.blocksHit(this, { isWeapon: true })) return null;
        if (this.damagePerTick === 0) return 0;
        const threat = share * this.strength / SHIELD_REFERENCE_BODY_DAMAGE * this.damagePerTick * computeProjectileAttackMultiplier(this);
        const passed = pastShields(unit, this, threat);
        if (passed <= 0) return null;
        const mobHit = this.barrelEntity.definition.bullet.mobHit;
        if (mobHit && this.game.arena.multipliers === expedition && isPveCombatTarget(unit)) {
            return this.strike(unit, share * passed * mobHit.damage[this.rarity], 0, false, kind, false)?.finalDamage ?? null;
        }
        return this.strike(unit, share * passed, this.strength, false, kind, false)?.finalDamage ?? null;
    }

    protected burst(baseRadius: number, color: number, contact?: LivingEntity): void {
        const { x, y } = this.positionData.values;
        const { arena } = this.game;
        if (this.domeStopped || this.owner.isPhased() || arena.domeGrid?.at(x, y) || arena.shortcutAt(x, y)) return;
        const { group } = this.program!;
        const radius = group.effects["focused-blast"] ? CONCENTRATED_BLAST_RADIUS : baseRadius + group.blastRadius;
        if (group.effects["remove-explosion"] || radius <= 0) {
            if (contact) this.program?.onHit(contact, 0);
            return;
        }
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius, color, durationMs: 260 });
        for (const unit of livingInCircle(this.game, x, y, radius, u => !isShot(u) && canHitInArea(this, u))) {
            this.impact(unit, 1, "explosion");
        }
    }

    private finish() {
        const leave = this.leave;
        this.leave = undefined;
        leave?.();
    }

    public override destroy(animate = true) {
        this.finish();
        super.destroy(animate);
    }

    public override delete() {
        this.finish();
        super.delete();
    }
}

function occupy(caster: Caster, slot: number, bodies: readonly PointShot[]) {
    let left = bodies.length;
    if (!left) return;
    caster.occupy(slot);
    const leave = () => { if (--left === 0) caster.vacate(slot); };
    for (const body of bodies) body.leave = leave;
}

class ProgramSummon extends PointShot {
    private prey?: LivingEntity;
    protected readonly speed = this.baseAccel;
    protected readonly burrows: boolean = false;

    constructor(barrel: Barrel, caster: Caster, origin: Origin, durability?: number) {
        super(barrel, caster, origin);
        this.baseSpeed = this.baseAccel = 0;
        const phys = this.physicsData.values;
        phys.flags |= PhysicsFlags.noOwnTeamCollision;
        phys.flags &= ~(PhysicsFlags.onlySameOwnerCollision | PhysicsFlags.canEscapeArena);
        phys.pushFactor = 0.25;
        phys.absorbtionFactor = 0.5;
        const hp = this.healthData.values;
        if (durability !== undefined) hp.health = hp.maxHealth = hp.maxHealth * durability / 33;
    }

    public override isDrone() { return true; }
    public override get cutsRounds() { return true; }
    public override isDamageMeterUnit() { return true; }
    public override countsAsKill() { return false; }
    public override stopsAtWater() { return true; }
    public override onSolidWallContact() {}

    public override shouldCollideWith(other: ObjectEntity) {
        return !this.owner.deletionAnimation && !this.owner._effects?.summary.isPacified &&
            other.relationsData.values.team !== this.relationsData.values.team;
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (isShot(unit) || unit.isShield()) return false;
        if (!this.owner.isPhased() && this.shouldCollideWith(unit) && this.target(unit)) this.touch(unit);
        return true;
    }

    protected touch(unit: LivingEntity) { this.impact(unit); }

    public override tick(tick: number) {
        if (!this.hash) return;
        const { owner, game } = this;
        if (!owner.hash || owner.deletionAnimation || owner.healthData.values.health <= 0 || owner.inTransit ||
            owner.cameraEntity.getClient()?.terminated || game.arena.domeGrid?.between(this.positionData.values, owner.positionData.values)) {
            return this.destroy(false);
        }
        super.tick(tick);
        if (!this.hash || this.deletionAnimation) return;
        if (owner._effects?.summary.isPacified) {
            this.prey = undefined;
            return this.setVelocity(0, 0);
        }
        this.moveSummon(tick);
    }

    protected moveSummon(tick: number) {
        const jammed = this.owner._effects?.jammed;
        this.prey = jammed ? undefined : broodPrey(this, this.owner, this.prey, SIGHT, tick, this.burrows);
        if (this.prey) {
            const pos = this.positionData.values, to = this.prey.positionData.values;
            this.setMovementAngle(Math.atan2(to.y - pos.y, to.x - pos.x));
        }
        this.setVelocity(this.movementAngle, this.speed * (jammed ? 0.5 : 1) * (this.prey ? 1 : 0.35));
    }
}

class Biter extends ProgramSummon {
    private nextBite = 0;

    constructor(barrel: Barrel, caster: Caster, origin: Origin, private readonly interval: number, durability?: number) {
        super(barrel, caster, origin, durability);
    }

    protected override touch(unit: LivingEntity) {
        if (this.game.tick < this.nextBite) return;
        this.nextBite = this.game.tick + this.interval;
        this.impact(unit, this.barrelEntity.definition.bullet.brood?.biteShare);
        sufferBroodRetaliation(this, unit);
        if (this.healthData.values.health <= 0) this.destroy();
    }
}

/** Grubs keep the cannon's bite and hide, without an egg, an ant slot or a payload. */
export function spawnGrubs(shot: FlyingShot, target: LivingEntity, count: number) {
    const { tank, weaponIndex } = shot.caster;
    const { x, y } = target.positionData.values;
    const at = { x, y, angle: shot.bullet.getMovementAngle() };
    if (!canSpawnAt(tank, at) || tank.game.arena.domeGrid?.between(shot.bullet.positionData.values, at)) return;
    const [layer] = buildCircuitBarrelDefs("broodcannon", shot.rarity, weaponIndex, { angle: 0, offset: 0 }, tank.model);
    const rules = layer.bullet.brood!;
    layer.look = programLookFlags("grub");
    layer.width = 32;
    layer.bullet.sizeRatio = 1;
    const barrel = projectileBarrel(tank, layer, rules.antSpeed);
    for (let i = 0; i < count && tank.game.entities.canSpawnProgramShot(); i++) {
        const grub = new Biter(barrel, shot.caster, at, Math.ceil(rules.biteSec * SERVER_TPS));
        const hp = grub.healthData.values;
        hp.health = hp.maxHealth = hp.maxHealth * rules.antHide;
        if (tank.talents) grub.applyTalents(tank.talents);
        grub.setLifeLength(15 * SERVER_TPS);
        tank.game.entities.markProgramShot(grub);
    }
}

type CreateBody = (caster: Caster, group: ShotGroup, at: Origin) => PointShot;

function pack(count: number, create: CreateBody, limited: boolean, shape: "summon" | "flight" = "summon"): SpecialFactory {
    return (caster, shot, group, origin, siblings) => {
        if (!openOrigin(caster, origin)) return [];
        const swarm: FlyingShot[] = [];
        const bodies: PointShot[] = [];
        for (let i = 0; i < count && caster.tank.game.entities.canSpawnProgramShot(); i++) {
            const body = create(caster, group, { ...origin, angle: specialAngle(group, origin.angle) });
            const carrier = i === 0 ? shot : { ...shot, triggers: [] };
            // These explosions include the group's extra points and radius in the original blast.
            const mods = body.hasBlast && group.blastDamage ? { ...group, blastDamage: 0 } : group;
            swarm.push(launchSpecial(caster, carrier, mods, siblings, body, shape));
            bodies.push(body);
        }
        if (limited) occupy(caster, shot.slot, bodies);
        return swarm;
    };
}

interface Insect extends SpecialShot {
    readonly count: number;
    readonly durability: number;
    readonly interval: number;
}

function insects(spec: Insect): SpecialFactory {
    return pack(spec.count, (caster, group, at) =>
        new Biter(specialBarrel(caster, group, spec), caster, at, spec.interval, spec.durability), false);
}

registerSpecial("friendly-fly", insects({
    look: "fly", count: 1, size: 16, speed: BROOD.antSpeed, durability: 37.5, interval: 30, points: 10, element: null, life: 1800,
}));
registerSpecial("fly-swarm", insects({
    look: "smallfly", count: 5, size: 12, speed: BROOD.antSpeed, durability: 7.5, interval: 20, points: 3.5, element: null, life: 750,
}));
registerSpecial("firebug-swarm", insects({
    look: "firebug", count: 4, size: 14, speed: BROOD.antSpeed, durability: 12.5, interval: 20, points: 3.75, element: "fire", life: 850,
}));
registerSpecial("wasp-swarm", insects({
    look: "wasp", count: 6, size: 16, speed: BROOD.antSpeed, durability: 17.5, interval: 20, points: 7, element: null, life: 1100,
}));

class RockSpirit extends ProgramSummon {
    public override readonly hasBlast = true;

    protected override touch(unit: LivingEntity) {
        this.burst(100, 0x7be0f2, unit);
        this.destroy();
    }
}

class Fish extends ProgramSummon {
    private readonly armed: boolean;

    constructor(caster: Caster, group: ShotGroup, origin: Origin) {
        super(specialBarrel(caster, group, {
            look: "fish", size: 18, speed: BROOD.antSpeed, points: 0, element: null, life: Infinity,
        }), caster, origin, 20);
        this.armed = this.damagePerTick > 0 || Object.values(group.elements).some(points => points && points > 0);
    }

    public override shouldCollideWith(other: ObjectEntity) {
        return super.shouldCollideWith(other) && (this.armed || other.isProjectile() && !other.isDrone() ||
            other.isShield() || !!(other.physicsData.values.flags & PhysicsFlags.isSolidWall));
    }

    public override getCollisionDamageAgainst(other: LivingEntity) {
        return isShot(other) ? SHIELD_REFERENCE_BODY_DAMAGE : super.getCollisionDamageAgainst(other);
    }

    protected override touch(unit: LivingEntity) {
        this.impact(unit);
        sufferBroodRetaliation(this, unit);
        if (this.healthData.values.health <= 0) this.destroy();
    }

    protected override moveSummon(tick: number) {
        if (this.armed) super.moveSummon(tick);
        else this.setVelocity(this.movementAngle, this.speed * 0.35);
    }
}

class Worm extends ProgramSummon {
    protected override readonly burrows = true;

    constructor(barrel: Barrel, caster: Caster, origin: Origin) {
        super(barrel, caster, origin);
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
    }

    protected override target(unit: LivingEntity) { return !isShot(unit) && canHitInArea(this, unit); }

    public override applyPhysics() {
        super.applyPhysics();
        // Bypassing the wall resolver must not bypass checkpoint domes.
        const { x, y } = this.positionData.values;
        const grid = this.game.arena.domeGrid;
        if (grid && grid.freeWay(this.prevX, this.prevY, x, y, this.physicsData.values.size) < 1) {
            this.domeStopped = true;
            this.destroy(false);
        }
    }
}

/** A duck passes through units for this many ticks. Later a touch sets it off. */
const DUCK_PIERCE_TICKS = 11;

class Duck extends PointShot {
    public override readonly hasBlast = true;
    private readonly perPoint = this.damagePerTick;
    private readonly blast: number;
    private fire = false;
    private exploded = false;

    constructor(caster: Caster, group: ShotGroup, origin: Origin) {
        super(specialBarrel(caster, { ...group, damage: 0 }, {
            look: "duck", size: 18, speed: BROOD.antSpeed, points: 1, element: null, life: 180 + Math.floor(Math.random() * 241),
        }), caster, origin);
        this.damagePerTick = this.perPoint * specialPoints(group, 40);
        this.blast = this.perPoint * specialPoints(group, 60 + group.blastDamage);
    }

    public override tick(tick: number) {
        if (!this.deletionAnimation) this.bend((Math.random() - 0.5) * Math.PI / 2);
        super.tick(tick);
    }

    public override getElementWeaponId() { return this.fire ? "rocket" : super.getElementWeaponId(); }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || !this.target(unit)) return true;
        const physical = this.damagePerTick;
        const hit = this.impactPart(unit);
        this.fire = true;
        this.damagePerTick = 30 * this.perPoint;
        const burn = this.impactPart(unit);
        this.fire = false;
        this.damagePerTick = physical;
        if (hit !== null || burn !== null) this.program?.onHit(unit, (hit ?? 0) + (burn ?? 0));
        if (this.game.tick - this.spawnTick >= DUCK_PIERCE_TICKS) {
            this.explode();
            this.destroy();
        }
        return true;
    }

    public override detonateInPlace() {
        this.explode();
        this.destroy(false);
    }

    private explode() {
        if (this.exploded) return;
        this.exploded = true;
        this.damagePerTick = this.blast;
        this.burst(175, 0xf2762e);
    }

    public override destroy(animate = true) {
        if (animate && !this.domeStopped && this.game.tick - this.spawnTick >= this.lifeLength) this.explode();
        super.destroy(animate);
    }
}

registerSpecial("rock-spirit", pack(1, (caster, group, at) => new RockSpirit(specialBarrel(caster, group, {
    look: "rockspirit", size: 22, speed: BROOD.antSpeed, points: 125 + group.blastDamage, element: "ice", life: Infinity,
}), caster, at), true));
registerSpecial("summon-fish", pack(1, (caster, group, at) => new Fish(caster, group, at), true));
registerSpecial("giant-worm", pack(1, (caster, group, at) => new Worm(specialBarrel(caster, group, {
    look: "worm", size: 30, speed: BROOD.antSpeed, points: 3, element: null, life: 100,
}), caster, at), true));
registerSpecial("blast-ducks", pack(3, (caster, group, at) => new Duck(caster, group, at), true, "flight"));

class Deercoy extends ProgramSummon {
    public override readonly hasBlast = true;
    private readonly out = this.movementAngle;
    private exploded = false;

    constructor(barrel: Barrel, caster: Caster, origin: Origin) {
        super(barrel, caster, origin, 40);
        (this.game.arena.programDecoys ??= new Set()).add(this);
    }

    public override isAutoAimTargetable() {
        return !!this.hash && !this.deletionAnimation && this.healthData.values.health > 0 && !this.owner.inTransit;
    }
    public override getAutoAimPriority() { return 1; }

    protected override moveSummon(tick: number) {
        const stride = Math.cos((tick - this.spawnTick) * Math.PI / 50);
        this.setMovementAngle(stride < 0 ? this.out + Math.PI : this.out);
        this.setVelocity(this.movementAngle, this.speed * Math.abs(stride));
        this.game.arena.updateShelter?.(this, tick);
    }

    private explode(contact?: LivingEntity) {
        if (this.exploded) return;
        this.exploded = true;
        this.burst(210, 0xf2762e, contact);
    }

    protected override touch(unit: LivingEntity) {
        this.explode(unit);
        this.destroy();
    }

    public override onDeath() { this.explode(); }

    public override destroy(animate = true) {
        this.game.arena.programDecoys?.delete(this);
        if (animate && this.healthData.values.health <= 0 && !this.deletionAnimation) this.explode();
        super.destroy(animate);
    }

    public override delete() {
        this.game.arena.programDecoys?.delete(this);
        super.delete();
    }
}

registerSpecial("decoy-deer", pack(1, (caster, group, at) => new Deercoy(specialBarrel(caster, group, {
    look: "deer", size: 32, speed: BROOD.antSpeed * 0.35, points: 100 + group.blastDamage, element: null, life: Infinity,
}), caster, at), true));

function canLand(caster: Caster, from: Origin, point: { x: number; y: number }) {
    const { game } = caster.tank, { arena } = game;
    const { x, y } = point;
    const { leftX, rightX, topY, bottomY } = arena.arenaData.values;
    return x >= leftX && x <= rightX && y >= topY && y <= bottomY && !arena.shortcutAt(x, y) &&
        !arena.domeGrid?.at(x, y) && !arena.domeGrid?.between(from, point) &&
        !arena.walls?.isWall(x, y) && !solidContact(game, x, y, 0);
}

function eggLanding(caster: Caster, at: Origin) {
    const { tank } = caster, { mouse } = tank.inputs;
    const { x, y } = pivot(caster, at), dx = Math.cos(at.angle), dy = Math.sin(at.angle);
    const { leftX, rightX, topY, bottomY } = tank.game.arena.arenaData.values;
    // Skip the part of the ray outside the arena before walking back in lob-shell steps.
    let d = Math.hypot(mouse.x - x, mouse.y - y);
    if (dx) d = Math.min(d, ((dx > 0 ? rightX : leftX) - x) / dx);
    if (dy) d = Math.min(d, ((dy > 0 ? bottomY : topY) - y) / dy);
    if (!Number.isFinite(d)) return null;
    for (; d >= 0; d = Math.max(0, d - 25)) {
        const point = { x: x + d * dx, y: y + d * dy };
        if (canLand(caster, at, point)) return point;
        if (!d) break;
    }
    return null;
}

class HollowEgg extends PointShot {
    private readonly radius = this.physicsData.values.size;
    private readonly flight: number;

    constructor(barrel: Barrel, caster: Caster, private readonly from: Origin, private readonly to: { x: number; y: number }) {
        super(barrel, caster, from);
        this.flight = this.baseAccel ? Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / this.baseAccel) : 0;
        this.baseSpeed = this.baseAccel = 0;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.styleData.values.zIndex = TOP;
        if (this.flight) markLanding(this, to, this.radius, this.flight);
    }

    public override shouldCollideWith() { return false; }
    public override collidesWithOutline() { return false; }
    public override applyPhysics() {}

    public override tick(tick: number) {
        const age = tick - this.spawnTick;
        const landed = age >= this.flight;
        if (landed && !canLand(this.program!.caster, this.from, this.to)) {
            this.program!.suppress();
            return this.destroy(false);
        }
        fly(this, this.from, this.to, landed ? 1 : age / this.flight, this.radius);
        super.tick(tick);
        if (!landed || !this.hash || this.deletionAnimation) return;
        const { x, y } = this.to;
        this.program?.markLanded();
        if (!this.owner.isPhased()) {
            for (const unit of livingInCircle(this.game, x, y, this.radius, u => this.target(u))) this.impact(unit);
        }
        this.destroy(false);
    }
}

registerSpecial("hollow-egg", (caster, shot, group, origin, siblings) => {
    if (!openOrigin(caster, origin)) return [];
    const from = { ...origin, angle: specialAngle(group, origin.angle) };
    const to = group.speed ? eggLanding(caster, from) : from;
    if (!to) return [];
    const barrel = specialBarrel(caster, group, { look: "hollowegg", size: 18, speed: 32, points: 5, element: null, life: Infinity });
    const egg = new HollowEgg(barrel, caster, from, to);
    const runtime = launchSpecial(caster, shot, group, siblings, egg, "lob");
    runtime.setLobLanding(to);
    return [runtime];
}, caster => eggLanding(caster, caster.muzzle()) !== null);

class Portal extends PointShot {
    // The tank clears its grounds on relocation. An EMP does not end an already cast portal.
    protected override get allowed() {
        return !!this.owner.hash && !this.owner.deletionAnimation && this.owner.healthData.values.health > 0 && !this.owner.inTransit;
    }

    public open() { return this.place("portal", 420, 0, "program"); }

    public override tick(tick: number) {
        const { x, y } = this.positionData.values;
        const { arena } = this.game;
        if (!this.allowed || arena.domeGrid?.at(x, y) || arena.shortcutAt(x, y) || solidContact(this.game, x, y, 0)) {
            return this.destroy(false);
        }
        const age = tick - this.spawnTick;
        if (age > 0 && age % 20 === 0 && !this.owner.isPhased()) {
            for (const unit of this.program!.caster.enemies(x, y, 420)) {
                if (!this.target(unit)) continue;
                const to = unit.positionData.values;
                this.game.emitVisualEvent({
                    kind: VisualEventKind.ScorpionSting, x, y, to: { x: to.x, y: to.y },
                    radius: Math.hypot(to.x - x, to.y - y), color: 0xd0a0ff, durationMs: 220,
                });
                this.impact(unit);
            }
        }
        super.tick(tick);
    }
}

registerSpecial("eldritch-portal", (caster, shot, group, origin, siblings) => {
    if (!openOrigin(caster, origin)) return [];
    const barrel = makeShotBarrel(caster.tank, caster.weaponIndex, caster.rarity, 25, null, 420, 0, 800);
    const portal = new Portal(barrel, caster, origin);
    if (!portal.open()) {
        portal.destroy(false);
        return [];
    }
    const clean = {
        ...group, damage: 0, crit: 0, elements: {}, effects: {}, blastDamage: 0, blastRadius: 0, bounces: 0,
        lifetime: 0, setLifetime: 800, speed: 1, spread: 0, pattern: null,
    };
    const runtime = launchSpecial(caster, shot, clean, siblings, portal, "deploy");
    runtime.markDeployed(portal.game.tick);
    occupy(caster, shot.slot, [portal]);
    return [runtime];
});
