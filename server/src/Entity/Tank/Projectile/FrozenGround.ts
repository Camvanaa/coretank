import { SERVER_TPS } from "../../../../../shared/src";
import { NameFlags, PhysicsFlags, PositionFlags } from "../../../Const/Enums";
import type { TankDefinition } from "../../../Const/TankDefinitions";
import { NameGroup } from "../../../Native/FieldGroups";
import { freeWay, solidContact, wallsBetween } from "../../../Physics/SolidWalls";
import { livingInCircle, livingOnLine } from "../../../coretank/abilities/area";
import type LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type Barrel from "../Barrel";
import type { BarrelBase } from "../TankBody";
import type { Origin } from "../../../coretank/program/types";
import type Bullet from "./Bullet";
import { FrozenShot } from "./FrozenShots";
import { Wind } from "./StormDefense";
import { fly, TOP } from "./lob";

export abstract class FrozenGround extends FrozenShot {
    public override nameData: NameGroup = new NameGroup(this);
    public open() {
        this.nameData.flags = NameFlags.hiddenName;
        this.hasCustomCollision = true;
    }
    protected abstract update(tick: number): void;

    protected clipMuzzle() {
        if (this.customOrigin) return;
        const { x, y } = this.owner.positionData.values, to = this.positionData.values;
        const t = Math.min(freeWay(this.game, x, y, to.x, to.y), this.game.arena.shores?.freeWay(x, y, to.x, to.y) ?? 1);
        if (t < 1) {
            this.positionData.x = x + (to.x - x) * t * .9999;
            this.positionData.y = y + (to.y - y) * t * .9999;
            this.remaining = 0;
        }
    }

    protected land(kind: string, radius: number, width = 0) {
        if (!this.place(kind, radius, width, "frozen")) {
            this.destroy(false);
            return false;
        }
        this.game.entities.weaponAreas.add(this);
        return true;
    }

    public beforeContacts(tick: number) {
        const { x, y } = this.positionData.values;
        if (!this.allowed || this.deletionAnimation || this.healthData.health <= 0 || this.game.arena.domeGrid?.at(x, y) ||
            this.game.arena.shortcutAt(x, y) || !this.program?.passesWalls && solidContact(this.game, x, y, 0)) return this.destroy(false);
        this.update(tick);
    }

    public override get chargesCapacitors() { return false; }
    public override bend(angle: number) { if (!this.grounded) super.bend(angle); }
    public override tick(tick: number) {
        if (!this.hash || !this.allowed) return this.destroy(false);
        if (!this.grounded) super.tick(tick);
        else if (this.hasProgramTick && this.program) this.program.onTick(tick);
    }
    public override delete() { this.game.entities.weaponAreas.delete(this); super.delete(); }
}

export class DrillRound extends FrozenGround {
    private readonly rules = this.barrelEntity.definition.bullet.drill!;
    private due = 0;
    private guide?: (speed: number) => void;

    public get burrowing() { return !this.due; }
    public override guideFlight(steer: (speed: number) => void) { this.guide = steer; }
    public override bend(angle: number) {
        if (!this.grounded) super.bend(angle);
        else if (!this.due && this.program) this.setMovementAngle(this.movementAngle + angle);
    }

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.clipMuzzle();
    }

    public override open() { this.land("drill", this.physicsData.size); }

    public override detonateInPlace() {
        this.burst(this.rules.radius);
        this.destroy(false);
    }

    protected update(tick: number) {
        if (this.due) {
            this.physicsData.width = Math.max(0, this.due - tick);
            if (tick >= this.due) this.detonateInPlace();
            return;
        }
        const { x, y } = this.positionData.values;
        let step = Math.min(this.remaining, this.baseAccel);
        if (this.guide && step > 0) {
            // Burrowing uses a line sweep in beforeContacts instead of normal physics.
            this.setVelocity(this.movementAngle, step);
            this.guide(step);
            if (!this.hash) return;
            step = this.velocity.magnitude;
            this.setVelocity(0, 0);
        }
        const c = Math.cos(this.movementAngle), s = Math.sin(this.movementAngle), bx = x + c * step, by = y + s * step;
        const clear = this.program?.passesWalls ? this.game.arena.domeGrid?.freeWay(x, y, bx, by, this.physicsData.size) ?? 1
            : Math.min(freeWay(this.game, x, y, bx, by), this.game.arena.shores?.freeWay(x, y, bx, by) ?? 1);
        if (this.program?.passesWalls && clear < 1) {
            this.domeStopped = true;
            return this.destroy(false);
        }
        let distance = clear < 1 ? Math.max(0, step * clear - .01) : step;
        // Pass under the leading edge of the hull before surfacing, so the blast can start behind its shield.
        const along = (p: { x: number; y: number }) => (p.x - x) * c + (p.y - y) * s;
        const [unit] = livingOnLine(this.game, x, y, x + c * distance, y + s * distance, 0, u =>
            !u.isProjectile() && !u.isCover() && along(u.positionData.values) <= distance && this.target(u));
        if (unit) distance = Math.max(0, Math.min(distance, along(unit.positionData.values) + .01));
        this.positionData.moveBy(distance * c, distance * s);
        this.remaining -= distance;
        if (unit || clear < 1 || this.remaining <= 0) {
            this.nameData.name = "ground:frozen:eruption";
            this.physicsData.size = this.rules.radius;
            this.physicsData.width = Math.ceil(this.rules.delaySec * SERVER_TPS);
            this.due = tick + this.physicsData.width;
        }
    }
}

export class FogCanister extends FrozenGround {
    private readonly rules = this.barrelEntity.definition.bullet.fog!;
    private readonly from = { x: this.positionData.x, y: this.positionData.y };
    private readonly size = this.physicsData.size;
    private readonly flight: number;
    private elapsed = 0;
    private opened = 0;

    constructor(barrel: Barrel, tank: BarrelBase, def: TankDefinition | null, angle: number, private readonly to: { x: number; y: number }, origin?: Origin) {
        super(barrel, tank, def, angle, origin);
        this.flight = Math.max(1, Math.ceil(Math.hypot(to.x - this.from.x, to.y - this.from.y) / Math.max(1, this.baseAccel)));
        this.positionData.flags |= PositionFlags.canMoveThroughWalls;
        this.styleData.zIndex = TOP;
    }

    public override shouldCollideWith(other: ObjectEntity) { return !this.grounded && other instanceof Wind; }
    public override collidesWithOutline() { return false; }
    public override applyPhysics() {}

    public override tick(tick: number) {
        if (!this.allowed || this.deletionAnimation) return this.destroy(false);
        if (this.hasProgramTick && this.program) {
            this.program.onTick(tick);
            if (!this.hash || this.deletionAnimation) return;
        }
        if (this.grounded) return;
        // The cursor fixes the landing point; wind changes arrival time without moving the target.
        if (tick > this.spawnTick) this.elapsed += this.windSpeed * (this.barrelEntity.programPace?.step(tick - this.spawnTick) ?? 1);
        const t = Math.min(1, this.elapsed / this.flight);
        fly(this, this.from, this.to, t, this.size);
        if (t < 1) return;
        this.impact();
    }

    public impact() {
        const { x, y } = this.to;
        if (this.game.arena.walls?.isWall(x, y) || solidContact(this.game, x, y, 0)) return this.destroy(false);
        this.opened = this.game.tick;
        this.program?.markLanded();
        if (!this.hash) return;
        this.land("fog", this.rules.radius, this.rules.ticks);
    }

    protected update(tick: number) {
        const age = tick - this.opened - 1, { ticks, radius, drift, interval, freeze, sight } = this.rules;
        if (age >= ticks) return this.destroy(false);
        const { x, y } = this.positionData.values;
        const dx = Math.cos(this.movementAngle) * drift / SERVER_TPS, dy = Math.sin(this.movementAngle) * drift / SERVER_TPS;
        const t = freeWay(this.game, x, y, x + dx, y + dy);
        if (t === 1 && !this.game.arena.shortcutAt(x + dx, y + dy)) this.positionData.moveBy(dx, dy);
        this.physicsData.width = ticks - age;
        if (this.owner.isPhased()) return;
        const p = this.positionData.values;
        for (const unit of livingInCircle(this.game, p.x, p.y, radius, u => u.isTankLikeTarget() && !u.isPhased() &&
            !wallsBetween(this.game, p.x, p.y, u.positionData.x, u.positionData.y))) {
            if (!unit.fog) unit.fog = { tick, sight };
            else {
                unit.fog.sight = unit.fog.tick === tick ? Math.min(sight, unit.fog.sight) : sight;
                unit.fog.tick = tick;
            }
            if (!(age % interval) && this.target(unit) && this.hit(unit, Math.min(interval, ticks - age) / ticks) && unit.healthData.health > 0) {
                unit.applyEffect("freeze", { amount: freeze });
            }
        }
    }
}

export class ProximityMine extends FrozenGround {
    public override detonateInPlace() {
        this.burst(this.rules.radius);
        this.destroy(false);
    }

    private readonly rules = this.barrelEntity.definition.bullet.mine!;
    private ready = 0;
    private expires = 0;
    private due = 0;
    private bonus = 0;

    public override shouldCollideWith(other: ObjectEntity) {
        if (other.barrelData) return true; // Interceptors check with the gun before the round exists.
        if (!this.grounded && other.physicsData.flags & PhysicsFlags.isSolidWall) return true;
        return other.isProjectile() && (!this.grounded || !!other.physicsData.sides) && !other.isDrone();
    }

    public override getCollisionDamageAgainst(_unit: LivingEntity) { return 0; }
    public override onPassiveDeath() { this.destroy(false); }

    protected override end() {
        if (!this.canPlaceAt()) return this.destroy(false);
        const { arm, duration } = this.rules;
        if (!this.land("mine", this.physicsData.size)) return;
        this.program?.markDeployed(this.game.tick);
        this.physicsData.sides = 1;
        this.physicsData.absorbtionFactor = this.physicsData.pushFactor = 0;
        this.ready = this.game.tick + Math.ceil(arm * SERVER_TPS);
        this.expires = this.game.tick + Math.ceil(duration * SERVER_TPS);
    }

    protected update(tick: number) {
        this.damagedEntities.length = 0;
        if (tick >= this.expires) return this.destroy(false);
        if (tick < this.ready) return;
        const { x, y } = this.positionData.values, { sense, delay, radius } = this.rules;
        if (!this.due && !this.owner.isPhased() && livingInCircle(this.game, x, y, sense, u => !u.isCover() && this.target(u)).length) {
            this.due = tick + Math.ceil(delay * SERVER_TPS);
        }
        if (!this.due) return;
        this.physicsData.width = Math.max(0, this.due - tick);
        if (tick < this.due) return;
        if (!this.owner.isPhased()) {
            if (!this.bonus) this.igniteChain(tick);
            this.burst(radius, 1 + this.bonus);
        }
        this.destroy(false);
    }

    /** Reserve one slot per connected mine. Branches share one clock even if their sensors fired together. */
    private igniteChain(tick: number) {
        const { chain, interval, bonus, cap } = this.rules, queue: ProximityMine[] = [this];
        for (const mine of queue) {
            const { x, y } = mine.positionData.values;
            const distance = (u: LivingEntity) => Math.hypot(u.positionData.x - x, u.positionData.y - y);
            const nearby = livingInCircle(this.game, x, y, chain, u => u instanceof ProximityMine && u !== this && u.grounded &&
                u.owner === this.owner && u.allowed && u.ready <= tick && !u.bonus && distance(u) <= chain &&
                !wallsBetween(this.game, x, y, u.positionData.x, u.positionData.y));
            nearby.sort((a, b) => distance(a) - distance(b) || a.id - b.id);
            for (const next of nearby) if (next instanceof ProximityMine) {
                next.due = tick + interval * queue.length;
                next.bonus = Math.min(cap, queue.length * bonus);
                next.physicsData.width = next.due - tick;
                queue.push(next);
            }
        }
    }
}
