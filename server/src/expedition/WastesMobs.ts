import { EXPEDITION as catalog, mobAuraRadius, type Species } from "../../../shared/src/catalog/expedition";
import { withinSpawnRange } from "../../../shared/src/expedition";
import { funnelPull, stormPush } from "../../../shared/src/mobForces";
import { livingInCircle } from "../coretank/abilities/area";
import type { CombatActorRef } from "../coretank/damage";
import type { ApplyEffectOptions, ApplyEffectResult } from "../coretank/effects";
import type { EffectId } from "../../../shared/src";
import type LivingEntity from "../Entity/Live";
import type { ReceiveDamageOptions } from "../Entity/Live";
import type ObjectEntity from "../Entity/Object";
import type { Entity } from "../Native/Entity";
import { type Fused, IceBlock, Mud, PoisonCloud } from "./Ground";
import { Mob } from "./Mob";

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** The way from one angle to another, the shorter way round. */
const between = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** A mob that tanks drive through: neither is thrown back, but they rub against each other. */
abstract class Passable extends Mob {
    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.physicsData.values.pushFactor = 0;
        this.hasCustomCollision = true;
    }

    public override shouldCollideWith(other: ObjectEntity) { return other.relationsData.values.team !== this.relationsData.values.team; }

    protected override receiveKnockback(entity: ObjectEntity) {
        if (entity.isProjectileFlag) super.receiveKnockback(entity);
    }

    protected override otherCollisionDamage(other: LivingEntity) {
        return other.isProjectile() ? this.damagePerTick : this.damagePerTick * catalog.contact.hazardShare;
    }
}

/**
 * Drifts about, through units but not through walls. Shots that fly through it are bent around its centre, whoever fired
 * them, and tanks are pushed round. Only its small core can be hit, and only the core hurts.
 */
class Sandstorm extends Passable {
    private course = this.positionData.values.angle;
    private next = 0;

    public override onSolidWallContact(wallTeam: Entity | null, nx = 0, ny = 0) {
        super.onSolidWallContact(wallTeam, nx, ny);
        const inward = Math.cos(this.course) * nx + Math.sin(this.course) * ny;
        if (inward < 0) this.course = Math.atan2(Math.sin(this.course) - 2 * inward * ny, Math.cos(this.course) - 2 * inward * nx);
    }

    protected override act(tick: number) {
        this.drift(tick);
        const { x, y } = this.positionData.values, size = this.physicsData.values.size, radius = mobAuraRadius("sandstorm", size);
        let watched = false;
        for (const tank of this.zone.targets) {
            const dx = tank.positionData.values.x - x, dy = tank.positionData.values.y - y;
            watched ||= withinSpawnRange(dx, dy, catalog.spawn.enter);
            const push = stormPush(dx, dy, size);
            if (push) this.zone.push(tank, push);
        }
        // Without a tank anywhere near nobody shoots
        if (watched) for (const shot of livingInCircle(this.game, x, y, radius, unit => unit.isProjectileFlag && !unit.isDrone())) this.turnShot(shot);
    }

    private turnShot(shot: LivingEntity) {
        const { x, y } = this.positionData.values, { values: at } = shot.positionData, { turn } = catalog.sandstorm;
        const radius = mobAuraRadius("sandstorm", this.physicsData.values.size);
        if (shot.velocity.x === 0 && shot.velocity.y === 0 || Math.hypot(at.x - x, at.y - y) > radius) return;
        const round = Math.atan2(at.y - y, at.x - x) + Math.PI / 2;
        shot.bend(Math.max(-turn, Math.min(turn, between(Math.atan2(shot.velocity.y, shot.velocity.x), round))));
    }

    /** Drifts in one direction for a while, steering away from checkpoints. */
    private drift(tick: number) {
        const far = this.spiralPursuitTarget(tick);
        if (far) {
            this.course = this.aim(far);
            return this.move(this.course, catalog.species.sandstorm.drift);
        }
        const { x, y } = this.positionData.values, { course: [min, max] } = catalog.sandstorm;
        const radius = mobAuraRadius("sandstorm", this.physicsData.values.size);
        const clear = catalog.spawn.clearance + radius;
        const camp = this.zone.map.checkpoints.find(c => Math.hypot(c.x - x, c.y - y) < clear);
        if (camp) this.course = Math.atan2(y - camp.y, x - camp.x);
        else if (tick >= this.next) {
            if (this.next) this.course += (this.zone.random() - .5) * Math.PI;
            this.next = tick + min + Math.floor(this.zone.random() * (max - min));
        }
        this.move(this.course, catalog.species.sandstorm.drift);
    }
}

/**
 * Lies buried in the middle of a funnel whose sand slides inwards. Its jaws open while a tank is in the funnel, and only
 * then can it be hurt. When a tank reaches the middle they snap, after a warning.
 */
export class Antlion extends Passable {
    private jaws: "shut" | "open" | "snap" | "rest" = "shut";
    /** When they do the next thing. */
    private due = 0;
    private diving = false;
    private emergedUntil = 0;

    public withinLeash(p: {x:number; y:number}) {
        return Math.hypot(p.x-this.homeX,p.y-this.homeY)<=catalog.mobMoves.antlion.leash;
    }
    public dive() {
        this.diving = true;
        this.styleData.opacity = 0;
    }
    public emerge(cut: boolean) {
        this.diving = false;
        this.styleData.opacity = 1;
        this.set(cut ? "rest" : "open",cut ? catalog.antlion.rest : catalog.antlion.open);
        this.emergedUntil = cut ? 0 : this.due;
    }

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.positionData.values.angle = 0;
    }

    private get exposed() { return !this.diving && this.jaws !== "shut"; }

    /** Open jaws can be driven over. The bite has its own warning and cooldown. */
    public override shouldCollideWith(other: ObjectEntity) {
        return this.exposed && super.shouldCollideWith(other);
    }
    public override isAutoAimTargetable() { return this.exposed; }
    public override canReceiveElements() { return this.exposed && super.canReceiveElements(); }
    protected override get tankContactDamage() { return this.exposed ? super.tankContactDamage : 0; }
    protected override otherCollisionDamage(other: LivingEntity) {
        return other.isProjectile() ? this.damagePerTick : 0;
    }

    protected override reduceHit(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        return !this.exposed && !options?.isPoison ? 0 : super.reduceHit(source, amount, options);
    }

    public override applyEffect(effectId: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        if (this.jaws === "shut") return { applied: false, effectId, reason: "immune" };
        return super.applyEffect(effectId, options);
    }

    private set(jaws: Antlion["jaws"], ticks: number) {
        if (jaws !== "open") this.skill?.cancel();
        this.jaws = jaws;
        this.due = this.game.tick + ticks;
        this.nameData.name = jaws === "shut" ? this.label : `${this.label}:${jaws === "rest" ? "open" : jaws}`;
    }

    protected override interruptWarning() { this.set("rest", catalog.antlion.rest); }

    protected override act(tick: number) {
        const { warn, harm, open, closed, rest } = catalog.antlion, { x, y } = this.positionData.values, size = this.physicsData.values.size;
        const radius = mobAuraRadius("antlion", size), bite = this.reachFor(catalog.antlion.bite);
        for (const tank of this.zone.targets) {
            const pull = funnelPull(tank.positionData.values.x - x, tank.positionData.values.y - y, size);
            if (pull) this.zone.push(tank, pull);
        }
        if (this.jaws === "snap") {
            if (tick < this.due) return;
            this.endWarning();
            let caught = false;
            for (const tank of this.zone.targets.slice()) {
                if (Math.hypot(tank.positionData.values.x - x, tank.positionData.values.y - y) <= bite && !tank.isPhased()) {
                    caught = true;
                    this.hurt(tank, harm * this.damagePerTick);
                }
            }
            if (!caught) this.moves?.missed();
            return this.set("rest", rest);
        }
        if (this.jaws === "rest" && tick < this.due) return;
        const isAble = !this.held && !this.jammed, prey = isAble && (this.alertTarget ?? this.nearest(this.skill ? this.attackRange(catalog.superSkills.antlion.range) : radius));
        if (this.jaws === "open") {
            if (prey) this.turn(this.aim(prey), .08);
            const target = prey && this.nearest(bite);
            if (target) {
                if (this.startWarning(target)) this.set("snap", warn);
            } else if (tick >= this.due || isAble && !prey && tick>=this.emergedUntil) this.set("shut", closed);
        } else if (prey && tick >= this.due) {
            this.positionData.angle = this.aim(prey);
            this.set("open", open);
            this.skill?.trigger(prey);
        } else if (this.jaws === "rest") this.set("shut", 0);
    }
}

/**
 * Rolls at tanks and grows on its way: larger, slower and harder. It breaks into small ones, which stay small, and does so
 * by itself when it is large and rolls into a wall, unless it is a Super.
 */
export class Snowball extends Mob {
    private readonly fresh = { size: this.physicsData.values.size, health: this.healthData.values.maxHealth };
    /** How much of its growth it has behind it, from 0 to 1. */
    private grown = 0;
    private course = this.positionData.values.angle;
    private rolling = 0;
    private last = { x: this.homeX, y: this.homeY };

    public get isLarge() { return this.grown >= catalog.snowball.large; }
    public get isRolling() { return this.rolling>0 && !this.held; }
    public get headingAngle() { return this.course; }

    public override scaleBodyHealth(factor: number): void {
        super.scaleBodyHealth(factor);
        this.fresh.health = this.healthData.values.maxHealth;
    }

    protected override get walkingSpeed() { return mix(catalog.snowball.speed[0], catalog.snowball.speed[1], this.grown); }
    protected override onReturn() { this.rolling = 0; }

    /** Makes this one of the pieces. */
    private shrink(course: number) {
        const { size, hp } = catalog.snowball.piece;
        this.course = course;
        this.physicsData.values.size *= size;
        this.healthData.values.health = this.healthData.values.maxHealth *= hp;
        return this;
    }

    private grow(way: number) {
        const { size, hp } = catalog.snowball, before = this.healthData.values.maxHealth;
        this.grown = Math.min(1, this.grown + way / catalog.snowball.way);
        // In steps that nobody sees, as each is news for every player around
        if (this.game.tick % 4 && this.grown < 1) return;
        this.physicsData.size = this.fresh.size * mix(1, size, this.grown);
        this.healthData.maxHealth = this.fresh.health * mix(1, hp, this.grown);
        this.healthData.health += this.healthData.values.maxHealth - before;
    }

    protected override act(tick: number) {
        const { range, turn, piece } = catalog.snowball, { x, y } = this.positionData.values;
        const target = this.seek(range);
        if (!target || this.held) {
            this.rolling = 0;
            const far = !this.held ? this.spiralPursuitTarget(tick) : undefined;
            if (far) {
                const a = this.aim(far);
                this.course = a;
                const speed = this.isPiece ? piece.speed : this.walkingSpeed;
                this.last = { x, y };
                this.move(a, speed);
                this.positionData.angle += speed / this.physicsData.values.size * (Math.cos(a) < 0 ? -1 : 1);
                return;
            }
            return this.move(0, 0);
        }
        const limit = this.isPiece ? piece.turn : turn;
        this.course += Math.max(-limit, Math.min(limit, between(this.course, this.aim(target))));
        this.rolling = this.isPiece ? piece.speed : this.walkingSpeed;
        this.move(this.course, this.rolling);
        // Not while something holds it up
        const rolled = Math.min(this.rolling, Math.hypot(x - this.last.x, y - this.last.y));
        this.last = { x, y };
        this.positionData.angle += rolled / this.physicsData.values.size * (Math.cos(this.course) < 0 ? -1 : 1);
        if (!this.isPiece && this.grown < 1) this.grow(rolled);
    }

    public override onSolidWallContact(wallTeam: Entity | null, nx = 0, ny = 0) {
        super.onSolidWallContact(wallTeam, nx, ny);
        const into = -(Math.cos(this.course) * nx + Math.sin(this.course) * ny);
        if (!this.rolling || !this.isLarge || into < .3 || this.healthData.values.health <= 0) return;
        if (this.rarity === 7) {
            if (!this.skill?.trigger()) return;
            const fraction = this.healthData.health / this.healthData.maxHealth;
            this.grown = this.rolling = 0;
            this.physicsData.size = this.fresh.size;
            this.healthData.maxHealth = this.fresh.health;
            this.healthData.health = fraction * this.fresh.health;
            this.last = {x:this.positionData.x,y:this.positionData.y};
            return;
        }
        this.healthData.health = 0;
        this.onPassiveDeath();
        this.destroy();
    }

    public override onPassiveDeath() {
        super.onPassiveDeath();
        if (this.isPiece) return;
        const { pieces, life } = catalog.snowball;
        for (let i = 0; i < pieces; i++) {
            const angle = this.course + (2 * i + 1) * Math.PI / pieces;
            this.split(angle, life);
        }
    }

    public override makeSmall(angle: number) {
        super.makeSmall(angle);
        this.shrink(angle);
        this.lasts(catalog.snowball.life);
    }
}

/** Keeps its distance, shoots now and then, and raises a row of ice between itself and its target. */
class Icewright extends Mob {
    private wall = this.game.tick + catalog.icewright.warn;
    private side = 1;
    /** Until when its own row is in the way. */
    private covered = 0;

    public override onSolidWallContact(wallTeam: Entity | null, nx = 0, ny = 0) {
        super.onSolidWallContact(wallTeam, nx, ny);
        // Along the wall on the side that leads away from it
        if (nx || ny) this.side = Math.sin(Math.atan2(ny, nx) - this.positionData.values.angle) < 0 ? -1 : 1;
    }

    protected override act(tick: number) {
        const { range, keep, speed, warn, melt, rest, reload, life } = catalog.icewright, target = this.seek(range);
        const near = this.reachFor(keep[0]), far = this.stopRange(keep[1]);
        if (!target) return super.act(tick);
        const { x, y } = this.positionData.values, to = target.positionData.values;
        const angle = this.aim(target), distance = Math.hypot(to.x - x, to.y - y);
        this.turn(angle, .12);
        if (distance < near) this.move(angle + Math.PI - this.side * .5, speed);
        else if (distance > far) this.move(angle, speed);
        else if (this.ordinary) this.strafe(tick, angle, speed);
        else this.move(angle + this.side * Math.PI / 2, speed / 3);
        if (tick >= this.wall && !this.held && !this.jammed) {
            const isRaised = this.raise(target, angle, distance);
            this.wall = tick + (isRaised ? this.pace(rest) : 25);
            if (isRaised) this.covered = tick + warn + melt;
        }
        if (tick < this.nextAttack || tick < this.covered || this.zone.map.walls.crosses(x, y, to.x, to.y)) return;
        this.nextAttack = tick + this.pace(reload);
        const shotSpeed = catalog.ruins.shellSpeed * this.shotSpeedScale;
        const shotLife = this.shotSpeedScale > 1 ? this.shotLife(range, shotSpeed, life) : life;
        this.shot(this.lead(target, shotSpeed), "shell", shotSpeed).lasts(shotLife);
    }

    /**
     * Marks the places of a row across the way to its target. Each block keeps so far from walls and other rows that the
     * widest tank fits between, so that a row can always be driven round.
     */
    private raise(target: LivingEntity, angle: number, distance: number) {
        const { count, block, gap } = catalog.icewright, { x, y } = this.positionData.values, { map, ground } = this.zone;
        const reach = this.physicsData.values.size + block, free = distance - target.physicsData.values.size - block - 100;
        if (free < reach) return false;
        const from = Math.max(reach, Math.min(free, distance * .5)), across = angle + Math.PI / 2;
        // Square to the axes, as walls are: along a slanted row the blocks touch at their sides or corners
        const step = (block + 2) / Math.max(Math.abs(Math.cos(across)), Math.abs(Math.sin(across)));
        const others = [...ground].filter(it => it instanceof IceBlock), wide = block * Math.SQRT1_2;
        const places = Array.from({ length: count }, (_, i) => {
            const off = (i - (count - 1) / 2) * step;
            return { x: x + from * Math.cos(angle) + off * Math.cos(across), y: y + from * Math.sin(angle) + off * Math.sin(across) };
        }).filter(p => map.at(p.x, p.y) && !map.mobWalls.contact(p.x, p.y, wide + gap) && !map.domeGrid.at(p.x,p.y,wide) &&
            others.every(({ positionData: { values: o } }) => Math.hypot(o.x - p.x, o.y - p.y) > 2 * wide + gap) &&
            map.checkpoints.every(c => Math.hypot(c.x - p.x, c.y - p.y) > catalog.spawn.clearance));
        if (places.length < 2) return false;
        for (const place of places) new IceBlock(this.zone, place, this.group, this);
        return true;
    }
}

/** Slow. It leaves mud on its way, and falls apart into two smaller ones, which do so once more. */
class Mudling extends Mob {
    private generation = 0;
    private last = { x: this.homeX, y: this.homeY };

    private shrink(generation: number) {
        const { sizes, hp } = catalog.mudling;
        this.generation = generation;
        this.physicsData.values.size *= sizes[generation];
        this.healthData.values.health = this.healthData.values.maxHealth *= hp[generation];
    }

    protected override act(tick: number) {
        const { range, speed, radius, step, sizes } = catalog.mudling, target = this.seek(range);
        if (!target) return super.act(tick);
        this.move(this.aim(target), speed);
        this.turn(this.aim(target), .08);
        const { x, y } = this.positionData.values;
        const gen = sizes[this.generation];
        const mudRadius = radius * gen + Math.max(0, this.physicsData.values.size - catalog.species.mudling.radius * gen);
        const stepDist = Math.max(step, mudRadius);
        if (this.generation === sizes.length - 1 || Math.hypot(x - this.last.x, y - this.last.y) < stepDist) return;
        this.last = { x, y };
        new Mud(this.zone, this.last, mudRadius, this.group, this);
    }

    public override onPassiveDeath() {
        super.onPassiveDeath();
        const { pieces, sizes, life } = catalog.mudling, next = this.generation + 1;
        if (next === sizes.length) return;
        for (let i = 0; i < pieces; i++) {
            const angle = this.positionData.values.angle + Math.PI / 2 + i * 2 * Math.PI / pieces;
            (this.split(angle, life) as Mudling).shrink(next);
        }
    }
}

/** Its death cloud lights the next Sporecap. */
class Sporecap extends Mob implements Fused {
    private due = 0;
    /** Who burst it, also by way of other Sporecaps. */
    private by: CombatActorRef | null = null;

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount, source, actor);
        if (actor?.ownerTank) this.by = actor;
    }

    public light(by: CombatActorRef | null) {
        if (this.due || this.rarity === 7) return;
        this.due = this.game.tick + catalog.sporecap.fuse;
        this.by = by;
        this.nameData.name = `${this.label}:fuse`;
    }

    protected override act(tick: number) {
        if (this.due && tick >= this.due) this.receiveDamage(null, this.healthData.values.health, { sourceActor: this.by, isReduced: true });
    }

    public override onPassiveDeath() {
        super.onPassiveDeath();
        const { death, lasts, hit } = catalog.superSkills.sporecap;
        new PoisonCloud(this.zone, this.positionData.values, this.rarity, this.toCombatActorRef(), this.by, this.group,
            this.skill ? { radius: this.reachFor(death), lasts, hit } : undefined, this.reachFor(catalog.sporecap.radius));
    }
}

/** The mobs of the Wastes with a class of their own (#102). */
export const WASTES_CLASSES: Partial<Record<Species, typeof Mob>> = {
    sandstorm: Sandstorm, antlion: Antlion, snowball: Snowball, icewright: Icewright, mudling: Mudling, sporecap: Sporecap,
};
