import { VisualEventKind } from "../../../shared/src";
import { EXPEDITION as catalog, type Species } from "../../../shared/src/catalog/expedition";
import { withinSpawnRange } from "../../../shared/src/expedition";
import { PositionFlags } from "../Const/Enums";
import { alongLine, livingInCircle } from "../coretank/abilities/area";
import { computeProjectileAttackMultiplier, pastShields } from "../coretank/shields";
import type LivingEntity from "../Entity/Live";
import type ObjectEntity from "../Entity/Object";
import { TOP, blastShare, fly, markLanding } from "../Entity/Tank/Projectile/lob";
import type { VectorAbstract } from "../Physics/Vector";
import { Fire, Grave } from "./Ground";
import { Mob } from "./Mob";

const alive = (unit: LivingEntity) => unit.hash !== 0 && !unit.deletionAnimation && unit.healthData.values.health > 0;
const apart = ({ positionData: { values: a } }: LivingEntity, { positionData: { values: b } }: LivingEntity) => Math.hypot(a.x - b.x, a.y - b.y);
/** The way from one angle to another, the shorter way round. */
const between = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** A mob whose touch does nothing to tanks. Shots wear off on it as on others. */
abstract class Gentle extends Mob {
    public override getCollisionDamageAgainst(other: LivingEntity) {
        return other.isProjectile() ? catalog.wear * catalog.damage[this.rarity] : 0;
    }

    /** Hits a tank from where `from` stands, past its shields. */
    protected blow(tank: LivingEntity, damage: number, from: LivingEntity = this) {
        const most = Math.min(damage, catalog.maxBlow * tank.healthData.values.maxHealth);
        this.hurt(tank, most * pastShields(tank, from, most));
    }

    /** Whether a tank is so near that it matters what happens here. */
    protected get isWatched() {
        const { x, y } = this.positionData.values, { enter } = catalog.spawn;
        return this.zone.targets.some(({ positionData: { values: p } }) => withinSpawnRange(p.x - x, p.y - y, enter));
    }

    /** Whether no wall is between this and a unit. */
    protected sees({ positionData: { values: to } }: LivingEntity) {
        const { x, y } = this.positionData.values;
        return !this.zone.map.walls.crosses(x, y, to.x, to.y);
    }
}

/** Throws stones over walls at tanks that are not too near, and backs away slowly from those that are. */
class Catapult extends Gentle {
    protected override act(tick: number) {
        const { range: [near, far], back, speed, reload } = catalog.catapult, target = this.nearest(far);
        if (tick === this.nextAttack) this.nameData.name = this.label;
        if (!target) return super.act(tick);
        const away = apart(this, target);
        this.turn(this.aim(target), .05);
        this.move(this.aim(target) + Math.PI, away < back ? speed : 0);
        if (tick < this.nextAttack || (tick + this.id) % 5) return;
        const prey = away >= near ? target : this.nearest(far, this.zone.targets.filter(tank => apart(this, tank) >= near));
        if (!prey) return;
        this.nextAttack = tick + reload;
        this.nameData.name = `${this.label}:empty`;
        const stone = this.shot(this.aim(prey), "stone") as Stone;
        this.setFree(stone);
        stone.throwTo(prey.positionData.values);
    }
}

/** The stone of a Catapult: like the shell of a Mortar it touches nothing before it comes down. */
class Stone extends Gentle {
    private way?: { from: VectorAbstract; to: VectorAbstract; since: number };
    private readonly radius = this.physicsData.values.size;

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.hasCustomCollision = true;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.styleData.values.zIndex = TOP;
    }

    public throwTo({ x, y }: VectorAbstract) {
        const { flight, radius } = catalog.catapult, { x: fromX, y: fromY } = this.positionData.values;
        this.way = { from: { x: fromX, y: fromY }, to: { x, y }, since: this.game.tick };
        markLanding(this, this.way.to, radius, flight);
    }

    public override shouldCollideWith(_other: ObjectEntity) { return false; }
    public override collidesWithOutline() { return false; }
    public override applyPhysics() {}

    protected override act(tick: number) {
        if (!this.way) return;
        const { flight, radius, falloff, harm } = catalog.catapult, { from, to, since } = this.way, t = Math.min(1, (tick - since) / flight);
        fly(this, from, to, t, this.radius);
        this.positionData.angle += .15;
        if (t < 1) return;
        this.game.emitVisualEvent({ kind: VisualEventKind.BlastRing, ...to, radius, color: 0xd9d4e6, durationMs: 360 });
        for (const tank of this.zone.targets.slice()) {
            if (apart(this, tank) <= radius + tank.physicsData.values.size) this.blow(tank, harm * this.damagePerTick * blastShare(this, radius, falloff, tank));
        }
        this.destroy(false);
    }
}

/** Rooted and harmless. Every shot that passes, whoever fired it, breaks up into three once, and wears it a little. */
class Cluster extends Gentle {
    /** What it has broken up and is still flying. */
    private readonly pieces = new Set<LivingEntity>();
    private readonly passed = new WeakSet<LivingEntity>();
    private watched = false;

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.hasCustomCollision = true;
        // It stands upright
        this.positionData.values.angle = 0;
    }

    public override shouldCollideWith(other: ObjectEntity) { return other.refraction === "never"; }

    /** The nearest tank that it has in sight. */
    public inSight(range: number) { return this.nearest(range, this.zone.targets.filter(tank => apart(this, tank) < range && this.sees(tank))); }

    protected override act(tick: number) {
        // Nobody near, nobody shoots
        if ((tick + this.id) % 10 === 0) this.watched = this.isWatched;
        if (!this.watched) return;
        const { x, y } = this.positionData.values, { size } = this.physicsData.values, { angle, share, wear, most } = catalog.cluster;
        for (const shot of livingInCircle(this.game, x, y, size, unit => unit.refraction !== "never" && !this.passed.has(unit))) {
            const { x: sx, y: sy } = shot.positionData.values, { x: vx, y: vy } = shot.velocity, speed = Math.hypot(vx, vy);
            // In the middle of the crystals, unless it is so fast that it would be through before the next tick
            if (speed < size && Math.hypot(sx - x, sy - y) > size / 3 && (x - sx) * vx + (y - sy) * vy > 0) continue;
            this.passed.add(shot);
            const worn = wear * shot.getShieldThreatBase() * computeProjectileAttackMultiplier(shot);
            for (const piece of this.pieces) if (!alive(piece)) this.pieces.delete(piece);
            if (shot.refraction === "once" && this.pieces.size <= most - 2) for (const piece of shot.refract(angle, share)) {
                this.pieces.add(piece);
                this.passed.add(piece);
            }
            this.receiveDamage(shot, worn, { isWeapon: true, preMitigationDamage: worn });
            if (!alive(this)) return;
        }
    }
}

/** What a Prism's beam does from one Crystal Cluster: where to, how far, and whether it has been shown. */
interface Bend { readonly cluster: Cluster; readonly angle: number; readonly length: number; readonly ticks: number; shown: boolean }

/**
 * Shows a line for a second and then turns a beam from there over the tank it aims at. Walls stop the beam, and a Crystal
 * Cluster bends it towards the nearest tank, as the warning shows. Then it rests. While it works, its angle is that of the
 * beam and its `width` the length, for everybody to see.
 */
class Prism extends Gentle {
    private state: "waits" | "warns" | "sweeps" = "waits";
    private due = 0;
    /** Where the beam begins, and which way it turns. */
    private from = 0;
    private side: 1 | -1 = 1;
    private clusters: Cluster[] = [];
    private bends: Bend[] = [];
    private readonly struck = new Set<LivingEntity>();

    protected override act(tick: number) {
        const { range, warn, sweep, half, near, speed, harm } = catalog.prism;
        if (this.state === "waits") {
            const target = this.nearest(range);
            if (!target) return super.act(tick);
            this.turn(this.aim(target), .04);
            this.move(this.aim(target), apart(this, target) > near ? speed : 0);
            if (tick >= this.nextAttack && !this.jammed && this.sees(target)) this.begin(this.aim(target), tick);
            return;
        }
        this.move(0, 0);
        if (this.jammed || this._effects?.summary.isLevitating) return this.end(tick);
        const age = this.state === "warns" ? 0 : tick - this.due + sweep;
        if (this.state === "warns" && tick >= this.due) {
            this.state = "sweeps";
            this.due = tick + sweep;
            this.nameData.name = `${this.label}:beam`;
        }
        const angle = this.positionData.angle = this.from + this.side * 2 * half * Math.max(0, age) / sweep, { length, cluster } = this.reach(angle);
        this.physicsData.width = length;
        if (this.state === "warns") return;
        this.strike(this, angle, length, harm);
        const bend = cluster && this.bends.find(b => b.cluster === cluster);
        if (bend) {
            // A little longer than it hurts, or nobody would see it
            if (!bend.shown) this.show(bend, VisualEventKind.PrismBeam, bend.ticks + 5);
            bend.shown = true;
            this.strike(cluster, bend.angle, bend.length, harm);
        }
        if (tick >= this.due) this.end(tick);
    }

    private begin(aim: number, tick: number) {
        const { warn, sweep, half, reach, bend: far } = catalog.prism, { x, y } = this.positionData.values;
        this.state = "warns";
        this.due = tick + warn;
        this.side = this.zone.random() < .5 ? 1 : -1;
        this.from = aim - this.side * half;
        this.struck.clear();
        this.nameData.name = `${this.label}:${this.side > 0 ? "right" : "left"}`;
        this.clusters = livingInCircle(this.game, x, y, reach, unit => unit instanceof Cluster) as Cluster[];
        this.bends = this.clusters.flatMap((cluster): Bend[] => {
            const angle = this.aim(cluster), turned = this.side * between(this.from, angle) / (2 * half);
            if (turned < 0 || turned > 1 || this.reach(angle).cluster !== cluster) return [];
            const tank = cluster.inSight(far);
            if (!tank) return [];
            const { x: cx, y: cy } = cluster.positionData.values, { x: tx, y: ty } = tank.positionData.values, bent = Math.atan2(ty - cy, tx - cx);
            const length = far * this.zone.map.walls.freeWay(cx, cy, cx + far * Math.cos(bent), cy + far * Math.sin(bent));
            const crossing = Math.asin(Math.min(1, cluster.physicsData.values.size / apart(this, cluster))) / half * sweep;
            const bend = { cluster, angle: bent, length, ticks: crossing, shown: false };
            this.show(bend, VisualEventKind.PrismWarning, Math.max(1, warn + turned * sweep - crossing / 2));
            return [bend];
        });
    }

    /** How far the beam gets in a direction, and the Crystal Cluster that it ends in. */
    private reach(angle: number): { length: number; cluster?: Cluster } {
        const { reach } = catalog.prism, { x, y } = this.positionData.values, dx = Math.cos(angle), dy = Math.sin(angle);
        let length = reach * this.zone.map.walls.freeWay(x, y, x + reach * dx, y + reach * dy), found: Cluster | undefined;
        for (const cluster of this.clusters) {
            if (!alive(cluster)) continue;
            const { x: cx, y: cy } = cluster.positionData.values, along = (cx - x) * dx + (cy - y) * dy;
            if (along <= 0 || along >= length || Math.abs((cx - x) * dy - (cy - y) * dx) > cluster.physicsData.values.size) continue;
            length = along;
            found = cluster;
        }
        return { length, cluster: found };
    }

    /** Hits the tanks on a line, each only once in a beam. */
    private strike(from: Mob, angle: number, length: number, harm: number) {
        const { x, y } = from.positionData.values;
        for (const tank of this.zone.targets.slice()) {
            const { x: tx, y: ty } = tank.positionData.values, reach = catalog.prism.width / 2 + tank.physicsData.values.size;
            if (this.struck.has(tank) || alongLine(x, y, x + length * Math.cos(angle), y + length * Math.sin(angle), tx, ty).away > reach) continue;
            this.struck.add(tank);
            this.blow(tank, harm * this.damagePerTick, from);
        }
    }

    private show({ cluster, angle, length }: Bend, kind: typeof VisualEventKind.PrismBeam | typeof VisualEventKind.PrismWarning, ticks: number) {
        const { x, y } = cluster.positionData.values, to = { x: x + length * Math.cos(angle), y: y + length * Math.sin(angle) };
        this.game.emitVisualEvent({ kind, x, y, to, radius: length, color: 0xffffff, durationMs: ticks * 40 });
    }

    private end(tick: number) {
        this.state = "waits";
        this.nextAttack = tick + catalog.prism.rest;
        this.nameData.name = this.label;
        this.physicsData.width = 0;
        this.clusters = [];
        this.bends = [];
    }
}

/** Runs round tanks and sets the ground on fire behind it. One side of the ring always stays open. */
class Ember extends Gentle {
    private side: 1 | -1 = this.zone.random() < .5 ? 1 : -1;
    private last = { x: this.homeX, y: this.homeY };
    /** It has just turned round at a wall. */
    private turned = 0;
    private readonly fires = new Set<Fire>();

    public override onSolidWallContact(...contact: Parameters<Mob["onSolidWallContact"]>) {
        super.onSolidWallContact(...contact);
        if (this.game.tick - this.turned < 12) return;
        this.turned = this.game.tick;
        this.side = -this.side as 1 | -1;
    }

    protected override act(tick: number) {
        const { range, ring, speed, step } = catalog.ember, target = this.nearest(range);
        if (!target) return super.act(tick);
        const out = this.aim(target) + Math.PI, off = (apart(this, target) - ring) / 140;
        // Along the ring, and back to it the sooner the further away it is
        this.move(out + this.side * (Math.PI / 2 + Math.max(-1.1, Math.min(1.1, off))), speed);
        this.positionData.angle = Math.atan2(this.velocity.y, this.velocity.x);
        const { x, y } = this.positionData.values;
        if (Math.hypot(x - this.last.x, y - this.last.y) < step) return;
        this.last = { x, y };
        if (!this.jammed && !this.leavesOpen(target, out)) this.lay();
    }

    /** The side of the ring around a tank that no Ember sets on fire. */
    private leavesOpen(tank: LivingEntity, out: number) { return Math.abs(between(out, tank.id * 2.4)) < catalog.ember.gap; }

    private lay() {
        for (const fire of this.fires) if (!fire.hash) this.fires.delete(fire);
        if (this.fires.size < catalog.ember.most) this.fires.add(new Fire(this.zone, this.last, tank => this.hurt(tank, this.damagePerTick), this.group));
    }
}

/** Rooted and harmless. Brings back what is destroyed near it, once and without any reward, while it stands itself. */
class Tombstone extends Gentle {
    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.positionData.values.angle = 0;
        this.zone.tombstones.add(this);
    }

    private waiting = 0;

    public claim(dead: Mob): boolean {
        if (!alive(this) || this.jammed || dead instanceof Tombstone || apart(this, dead) > catalog.tombstone.radius) return false;
        this.waiting = this.game.tick + catalog.tombstone.due;
        this.nameData.name = `${this.label}:call`;
        const { kind, rarity } = dead, { x, y, angle } = dead.positionData.values;
        new Grave(this.zone, dead, () => alive(this) && !this.jammed, () => {
            const mob = this.zone.spawnMob(kind, rarity, x, y);
            mob.positionData.values.angle = angle;
            mob.rise(catalog.tombstone.health);
            // It goes with the stone when everybody has left
            mob.group = this.group;
            this.group?.members.push(mob);
        }, this.group);
        return true;
    }

    protected override act(tick: number) {
        if (tick === this.waiting) this.nameData.name = this.label;
    }

    public override delete() {
        this.zone.tombstones.delete(this);
        super.delete();
    }
}

/** The mobs of the Citadel with a class of their own (#104). */
export const CITADEL_CLASSES: Partial<Record<Species, typeof Mob>> = {
    catapult: Catapult, stone: Stone, cluster: Cluster, prism: Prism, ember: Ember, tombstone: Tombstone,
};
