import { TetherKind } from "../../../shared/src";
import { EXPEDITION as catalog, type Species } from "../../../shared/src/catalog/expedition";
import type { Cell } from "../../../shared/src/zoneMap";
import { Color, EntityTags } from "../Const/Enums";
import { computeSettledDamage, type CombatActorRef } from "../coretank/damage";
import type LivingEntity from "../Entity/Live";
import type { ReceiveDamageOptions } from "../Entity/Live";
import type ObjectEntity from "../Entity/Object";
import type TankBody from "../Entity/Tank/TankBody";
import type { Entity } from "../Native/Entity";
import { cellAt, Courier } from "./Courier";
import { Mob } from "./Mob";

/** Never moves and never attacks. No shot gets past it, whoever fired it; drones do. */
class Thicket extends Mob {
    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.physicsData.values.absorbtionFactor = 0;
        this.styleData.values.color = Color.VenomBarrel;
    }

    /** The shots of other mobs are on its own team, so that only the contact itself can stop them. */
    protected override receiveKnockback(entity: ObjectEntity) {
        if (!entity.isProjectileFlag || entity.isDrone() || entity.relationsData.values.team !== this.relationsData.values.team) return;
        entity.setVelocity(0, 0);
        entity.destroy(true);
    }

    /** A player's shot stays where it hit until it is used up, or flies on once the Thicket is gone. */
    public override onCollisionHit(victim: LivingEntity) {
        if (victim.isProjectile() && !victim.isDrone() && this.healthData.values.health > 0) victim.setVelocity(0, 0);
    }
}

/** Rolls about and never attacks. When it is destroyed it throws back every tank and mob nearby, without damage. */
class Marble extends Mob {
    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.styleData.values.color = Color.FrostBarrel;
    }

    public override onPassiveDeath() {
        const { radius, push } = catalog.marble;
        const { x, y } = this.positionData.values;
        for (const unit of [...this.zone.players.values(), ...this.zone.mobs]) {
            if (unit === this || unit.isProjectileFlag || unit.deletionAnimation || unit.isPhased()) continue;
            const dx = unit.positionData.values.x - x, dy = unit.positionData.values.y - y, distance = Math.hypot(dx, dy);
            // The walls and the water stop what is thrown, as they stop every movement
            if (distance > 0 && distance <= radius && !this.zone.domeGrid.between(this.positionData.values, unit.positionData.values)) unit.applyExternalKnockback(push * dx / distance, push * dy / distance);
        }
        super.onPassiveDeath();
    }
}

/**
 * Drives to and fro in straight lines and rests at every wall. The blades at its front stop shots. It leaves tanks alone
 * until one hits it; at its next turn it then drives at that one.
 */
class Harvester extends Mob {
    /** The line it is on; between two of them it rests and turns. */
    private line?: { x: number; y: number; length: number; until: number };
    private rested = 0;
    private next?: { angle: number; length: number };
    private attacker?: LivingEntity;

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount, source, actor);
        if (amount > 0 && actor?.ownerTank) this.attacker = actor.ownerTank;
    }

    public override onSolidWallContact(wallTeam: Entity | null, nx?: number, ny?: number) {
        super.onSolidWallContact(wallTeam, nx, ny);
        // It may still touch the last wall when it sets off
        if (this.line && this.driven(this.line) > 30) this.rest();
    }

    private driven({ x, y }: { x: number; y: number }) {
        return Math.hypot(this.positionData.values.x - x, this.positionData.values.y - y);
    }

    private rest() {
        this.line = undefined;
        this.rested = this.game.tick + catalog.harvester.pause;
    }

    /** How far it can drive that way, and whether a wall ends the line or else its range, its biome, easier ground or a checkpoint. */
    private free(angle: number) {
        const { map } = this.zone, { x, y } = this.positionData.values, step = 50;
        const radius = this.physicsData.values.size + 5, { clearance } = catalog.spawn, home = cellAt(map, this.homeX, this.homeY);
        const range = Math.max(catalog.harvester.range, Math.hypot(x - this.homeX, y - this.homeY));
        const strange = (cell?: Cell) => !!home && !!cell &&
            (cell.tile === "B" || cell.area?.biome !== home.area?.biome || cell.depth < home.depth);
        // Something may have thrown it over the border: then it can drive back
        const outside = strange(map.at(x, y));
        for (let d = step; ; d += step) {
            const px = x + d * Math.cos(angle), py = y + d * Math.sin(angle), cell = map.at(px, py);
            // The line goes on into the wall, so that it is the wall that stops it
            if (map.mobWalls.contact(px, py, radius)) return { angle, wall: d > step, length: d > step ? d + 2 * radius : 0 };
            if (Math.hypot(px - this.homeX, py - this.homeY) > range || !outside && strange(cell) ||
                map.checkpoints.some(c => Math.hypot(px - c.x, py - c.y) < clearance)) {
                return { angle, wall: false, length: d - step };
            }
        }
    }

    private choose() {
        const target = this.attacker;
        this.attacker = undefined;
        if (target && this.zone.targets.includes(target) && this.nearest(catalog.harvester.range, [target])) {
            const way = this.free(this.aim(target));
            if (way.length > 150) return way;
        }
        // Mostly back to where it came from, and rather to a wall than to some place in the open
        const { angle } = this.positionData.values;
        let best = this.free(angle + Math.PI);
        const worth = (way: typeof best) => Math.min(way.length, 700) + (way.wall && way.length > 400 ? 1000 : 0);
        for (let i = 0; i < 12 && worth(best) < 1700; i++) {
            const way = this.free(angle + Math.PI + (this.zone.random() - .5) * (i < 6 ? 1.6 : 2 * Math.PI));
            if (worth(way) > worth(best)) best = way;
        }
        return best;
    }

    protected override act(tick: number) {
        const { speed, turn } = catalog.harvester;
        if (this.line && (this.driven(this.line) >= this.line.length || tick >= this.line.until)) this.rest();
        if (!this.line && tick >= this.rested) {
            this.next ??= this.choose();
            if (!this.held && this.turn(this.next.angle, turn) < .001) {
                const { x, y } = this.positionData.values, { length } = this.next;
                // Slowed or in the way of others it takes longer, but not for ever
                this.line = { x, y, length, until: tick + 2 * length / speed + 25 };
                this.next = undefined;
            }
        }
        this.move(this.positionData.values.angle, this.line ? speed : 0);
    }
}

/** Rooted. Throws a vine at a tank nearby, after a warning, and drags it onto its thorns; whoever drives away gets free. */
class Snarevine extends Mob {
    private prey?: LivingEntity;
    private holding = false;
    /** When the vine flies out, and then when it lets go. */
    private due = 0;

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.physicsData.values.absorbtionFactor = 0;
    }

    private reaches(target: LivingEntity, range: number) {
        const { x, y } = this.positionData.values, to = target.positionData.values;
        return this.zone.targets.includes(target) && !!this.nearest(range, [target]) && !this.zone.map.walls.crosses(x, y, to.x, to.y) && !this.zone.domeGrid.between(this.positionData.values, to);
    }

    /** One prick is enough: held against the thorns, a small tank would not survive the vine. */
    private touches({ positionData: { values: to }, physicsData }: LivingEntity) {
        const { x, y } = this.positionData.values;
        return Math.hypot(to.x - x, to.y - y) <= this.physicsData.values.size + physicsData.values.size;
    }

    private release(rest: number) {
        if (this.holding) this.game.removeTether(this, TetherKind.Vine);
        this.nameData.name = this.label;
        this.prey = undefined;
        this.holding = false;
        this.nextAttack = this.game.tick + rest;
    }

    protected override act(tick: number) {
        const { range, length, warn, hold, rest, pull } = catalog.snarevine;
        if (!this.prey) {
            if (tick < this.nextAttack || this.jammed) return;
            const target = this.nearest(range);
            if (!target || !this.reaches(target, range)) return;
            this.prey = target;
            this.due = tick + warn;
            this.nameData.name = `${this.label}:snare`;
            return;
        }
        const { prey } = this;
        if (!this.zone.targets.includes(prey)) return this.release(rest);
        if (!this.holding) {
            if (tick < this.due) return;
            if (!this.reaches(prey, range)) return this.release(warn);
            this.nameData.name = this.label;
            this.holding = true;
            this.due = tick + hold;
            this.game.setTether(this, prey, TetherKind.Vine, 0x8ad468);
        } else if (tick >= this.due || this.touches(prey) || !this.reaches(prey, length)) return this.release(rest);
        // Decoys do not drive
        const drive = (prey as TankBody).cameraEntity?.cameraData.values.movementSpeed ?? 1;
        const angle = this.aim(prey);
        prey.applyExternalKnockback(-pull * drive * Math.cos(angle), -pull * drive * Math.sin(angle));
    }

    public override destroy(animate = true) {
        this.release(0);
        super.destroy(animate);
    }
}

/** Cruises along the shore of its lake. It turns its side to a tank nearby and fires three shells across it, never ahead or astern. */
class Gunboat extends Mob {
    private salvo?: { due: number; angle: number };
    private steered = 0;
    private course = this.positionData.values.angle;

    public override staysInWater() { return true; }

    private get banks() { return this.zone.map.banks!; }

    protected override act(tick: number) {
        const { range, speed, turn, warn, reload } = catalog.gunboat;
        if (this.salvo) {
            this.move(0, 0);
            if (tick < this.salvo.due) return;
            this.nameData.name = this.label;
            this.fire(this.salvo.angle);
            this.salvo = undefined;
            return;
        }
        const target = this.nearest(range);
        if (!target) {
            if (tick >= this.steered) this.steer(tick);
            this.turn(this.course, turn);
            this.move(this.positionData.values.angle, speed);
            return;
        }
        const angle = this.aim(target), side = Math.sin(angle - this.positionData.values.angle) < 0 ? -1 : 1;
        const off = this.held ? Infinity : this.turn(angle - side * Math.PI / 2, turn);
        if (off < .05 && tick >= this.nextAttack) {
            this.salvo = { due: tick + warn, angle: this.positionData.values.angle + side * Math.PI / 2 };
            this.nextAttack = tick + warn + reload;
            this.nameData.name = `${this.label}:${side < 0 ? "port" : "starboard"}`;
        }
        // Slowly on, unless the shore is near
        const { x, y, angle: heading } = this.positionData.values, ahead = 2 * this.physicsData.values.size;
        const blocked = this.banks.contact(x + ahead * Math.cos(heading), y + ahead * Math.sin(heading), this.physicsData.values.size);
        this.move(heading, blocked ? 0 : speed / 2);
    }

    /** Along the shore, with the land on its right, and back to the right distance from it. */
    private steer(tick: number) {
        this.steered = tick + 5;
        const { x, y } = this.positionData.values, reach = 3500, shore = this.banks.contact(x, y, reach);
        if (!shore) return;
        const { nx, ny } = shore, distance = reach - shore.depth, wanted = catalog.gunboat.shore + this.physicsData.values.size;
        const out = Math.max(-1.5, Math.min(1.5, (wanted - distance) / 150));
        this.course = Math.atan2(nx + out * ny, -ny + out * nx);
    }

    private fire(angle: number) {
        const { guns, life } = catalog.gunboat, { x, y, angle: heading } = this.positionData.values, { size } = this.physicsData.values;
        for (const gun of guns) {
            const shell = this.shot(angle, "shell");
            shell.positionData.x = x + size * (Math.cos(angle) + gun * Math.cos(heading));
            shell.positionData.y = y + size * (Math.sin(angle) + gun * Math.sin(heading));
            if (shell.hash && this.zone.domeGrid.freeWay(x,y,shell.positionData.x,shell.positionData.y,shell.physicsData.size) < 1) shell.destroy(false);
            shell.lasts(life);
        }
    }

    /** On the shore nearest to the tank, a little inland: it cannot reach the water. */
    public override lootSpot(tank: LivingEntity) {
        const { x, y } = tank.positionData.values, shore = this.banks.contact(x, y, 0);
        return shore ? { x: shore.x - 100 * shore.nx, y: shore.y - 100 * shore.ny } : { x, y };
    }
}

/**
 * Lies still until something hits it, then rolls the way the hit went and bounces off walls. While it is fast it hurts the
 * tanks and mobs it runs into. Damage to mobs is uncredited.
 */
class Boulder extends Mob {
    private rollX = 0;
    private rollY = 0;
    /** When each shot last pushed it: one that stays in it does so only now and then. */
    private readonly pushed = new WeakMap<LivingEntity, number>();

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.physicsData.values.absorbtionFactor = .05;
    }

    private get isFast() { return !this.held && Math.hypot(this.rollX, this.rollY) >= catalog.boulder.fast; }

    public override getCollisionDamageAgainst(other: LivingEntity) {
        if (other.isProjectile()) return this.damagePerTick;
        if (!this.isFast) return 0;
        if (other.entityTags & EntityTags.isTank) {
            const p = other.positionData.values, q = this.positionData.values;
            if ((p.x - q.x) * this.rollX + (p.y - q.y) * this.rollY <= 0) return 0;
        }
        return this.damagePerTick;
    }

    /** The shared normal speed already accounts for how fast the tank can push. */
    public override onHullPush(nx: number, ny: number, speed: number) {
        // A wall may have stopped this step, or a shot may already have added to the next roll.
        const room = (this.velocity.x - this.rollX) * nx + (this.velocity.y - this.rollY) * ny;
        speed = Math.min(speed, Math.max(0, room));
        this.rollX += nx * speed;
        this.rollY += ny * speed;
        this.limitRoll();
    }

    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        super.receiveDamage(source, amount, options);
        if (!source || amount <= 0 || options?.isPoison || options?.isReflected) return;
        if (source.entityTags & EntityTags.isTank && !options?.isWeapon && !options?.isSkill) return;
        this.push(source);
    }

    private push(source: LivingEntity) {
        const { tick } = this.game;
        if (!source.toCombatActorRef().ownerTank) return;
        if (tick - (this.pushed.get(source) ?? -Infinity) < 10) return;
        this.pushed.set(source, tick);
        // A shot pushes the way it flies; a trap that lies still, away from itself
        const { x, y } = source.velocity, flies = source.isProjectile() && Math.hypot(x, y) > 4;
        const angle = flies ? Math.atan2(y, x) : this.aim(source) + Math.PI;
        this.rollX += catalog.boulder.push * Math.cos(angle);
        this.rollY += catalog.boulder.push * Math.sin(angle);
        this.limitRoll();
    }

    private limitRoll() {
        const excess = Math.hypot(this.rollX, this.rollY) / catalog.boulder.speed;
        if (excess > 1) { this.rollX /= excess; this.rollY /= excess; }
    }

    /**
     * Mobs are on its own team, so that only the contact itself can hurt them. Bosses are too heavy to mind.
     * The damage is nobody's: whoever wants the reward has to hurt the mob himself.
     */
    protected override receiveKnockback(entity: ObjectEntity) {
        super.receiveKnockback(entity);
        if (entity instanceof Mob && !entity.isProjectileFlag) this.onMobContact(entity);
    }

    public override onMobContact(entity: Mob) {
        if (entity.isBoss || !this.isFast || this.healthData.values.health <= 0) return;
        const { finalDamage, preMitigationDamage } = computeSettledDamage({
            rawDamage: this.damagePerTick * catalog.boulder.mobs, attackerDamageBoost: 0,
            attackerSuppression: this._effects?.summary.suppression ?? 0,
            targetVulnerability: entity._effects?.summary.vulnerability ?? 0, targetDefensePoints: 0, targetForcefieldReduction: 0,
        });
        entity.receiveDamage(this, finalDamage, { preMitigationDamage });
    }

    public override onSolidWallContact(wallTeam: Entity | null, nx = 0, ny = 0) {
        super.onSolidWallContact(wallTeam, nx, ny);
        const inward = this.rollX * nx + this.rollY * ny;
        if (inward >= 0) return;
        this.rollX -= (1 + catalog.boulder.bounce) * inward * nx;
        this.rollY -= (1 + catalog.boulder.bounce) * inward * ny;
    }

    protected override act() {
        const speed = Math.hypot(this.rollX, this.rollY) * catalog.boulder.friction;
        const angle = Math.atan2(this.rollY, this.rollX);
        this.rollX = speed < .3 ? 0 : speed * Math.cos(angle);
        this.rollY = speed < .3 ? 0 : speed * Math.sin(angle);
        this.move(angle, speed < .3 ? 0 : speed);
        if (speed >= .3) this.positionData.angle += speed / this.physicsData.values.size * (this.rollX < 0 ? -1 : 1);
    }
}

/** The mobs with a class of their own. */
export const MOB_CLASSES: Partial<Record<Species, typeof Mob>> = {
    thicket: Thicket, marble: Marble, harvester: Harvester, snarevine: Snarevine, gunboat: Gunboat, boulder: Boulder, courier: Courier,
};
