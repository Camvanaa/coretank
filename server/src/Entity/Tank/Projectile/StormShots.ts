import { SERVER_TPS, TetherKind, VisualEventKind } from "../../../../../shared/src";
import { NameFlags } from "../../../Const/Enums";
import { NameGroup } from "../../../Native/FieldGroups";
import type { Entity } from "../../../Native/Entity";
import { wallsBetween } from "../../../Physics/SolidWalls";
import { alongLine, canHitInArea, isShot, livingInBox, livingInCircle, livingOnLine } from "../../../coretank/abilities/area";
import type { HitKind } from "../../../coretank/damage";
import { triggerDendroCoresInCircle, triggerDendroCoresOnSegment } from "../../../coretank/elementCombat";
import type { ActiveTether } from "../../../coretank/abilities/types";
import { computeProjectileAttackMultiplier, pastShields } from "../../../coretank/shields/absorption";
import type LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import TankBody from "../TankBody";
import Bullet from "./Bullet";

const alive = (unit: LivingEntity) => !!unit.hash && !unit.deletionAnimation && unit.healthData.health > .0001;
const clear = (from: ObjectEntity, to: ObjectEntity) => !wallsBetween(from.game, from.positionData.x, from.positionData.y, to.positionData.x, to.positionData.y);

export abstract class StormShot extends Bullet {
    protected readonly owner = this.tank.rootParent as TankBody;
    private readonly launched = this.owner.relocation;
    protected grounded = false;
    public get isGrounded() { return this.grounded; }

    protected get allowed() {
        return alive(this.owner) && !this.owner.inTransit && this.launched === this.owner.relocation && !!this.barrelEntity.hash &&
            this.owner.effects.summary.canTriggerPassives;
    }

    protected canPlaceAt(x = this.positionData.values.x, y = this.positionData.values.y): boolean {
        return this.allowed && !this.game.arena.domeGrid?.at(x, y) && !this.game.arena.shortcutAt(x, y);
    }

    protected place(kind: string, size: number, width = 0, region = "storm") {
        if (!this.canPlaceAt()) return false;
        this.grounded = true;
        this.setVelocity(0, 0);
        this.nameData ??= new NameGroup(this);
        this.nameData.name = `ground:${region}:${kind}`;
        this.nameData.flags = NameFlags.hiddenName;
        this.physicsData.sides = 0;
        this.physicsData.size = size;
        this.physicsData.width = width;
        this.hasCustomCollision = true;
        this.owner.placeWeaponGround(this);
        return true;
    }

    public override canDirectTriggerDendroCore(): boolean { return !this.grounded && this.physicsData.values.sides > 0; }
    public override shouldCollideWith(_other: ObjectEntity) { return !this.grounded; }
    public override destroy(animate = true) { super.destroy(animate && !this.grounded); }
    public override applyPhysics() { if (!this.grounded) super.applyPhysics(); }
    public override delete() {
        if (this.grounded) this.owner.removeWeaponGround(this);
        super.delete();
    }

    protected target(unit: LivingEntity) { return !isShot(unit) && canHitInArea(this, unit) && clear(this, unit); }

    protected hit(unit: LivingEntity, share: number, kind: HitKind = "projectile") {
        if (unit.blocksHit(this, { isWeapon: true })) return null;
        const threat = share * this.getShieldThreatBase() * computeProjectileAttackMultiplier(this);
        return this.strike(unit, share * pastShields(unit, this, threat), undefined, false, kind);
    }
}

/** Distance is paid on movement so a turn or wind during flight cannot change the end by a whole tick. */
export class Ranged extends StormShot {
    protected remaining: number;
    protected flown = 0;
    protected wall = false;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        const { pin, rail, wire, capacitor, torpedo, anchor, mine, drill, disc, breaker,
            crucible, split, slab, slag, cinder, heat, recast, tide, briar, fulmin, rime, flare,
            acid, leaf, pheromone, brood, sundial, bandage, scarab, hourglass,
            frostshard, voltpulse, pyrocore, hydrojet, quakeround, briarneedle, galereaver } = this.barrelEntity.definition.bullet;
        this.remaining = (pin ?? rail ?? wire ?? capacitor ?? torpedo ?? anchor ?? mine ?? drill ?? disc ?? breaker ??
            crucible ?? split ?? slab ?? slag ?? cinder ?? heat ?? recast ?? tide ?? briar ?? fulmin ?? rime ?? flare ??
            acid ?? leaf ?? pheromone ?? brood ?? sundial ?? bandage ?? scarab ?? hourglass ??
            frostshard ?? voltpulse ?? pyrocore ?? hydrojet ?? quakeround ?? briarneedle ?? galereaver)?.range ?? 0;
        this.baseSpeed = this.baseAccel;
        this.lifeLength = Infinity;
    }

    public override applyTalents(...args: Parameters<Bullet["applyTalents"]>) {
        super.applyTalents(...args);
        if (!this.barrelEntity.definition.bullet.mine) this.remaining *= 1 + (args[0].range?.lifetime ?? 0) / 100;
    }

    protected override extendFlight(range: number) { this.remaining *= range; }

    public override applyProgramLifetime(addTicks: number, setTicks: number | null): void {
        if (this.baseAccel > 0) {
            if (setTicks !== null) this.remaining = Math.max(1, setTicks) * this.baseAccel;
            else if (addTicks !== 0) this.remaining = Math.max(this.baseAccel, this.remaining + addTicks * this.baseAccel);
        } else if (setTicks !== null) {
            this.lifeLength = Math.max(1, setTicks);
        } else if (addTicks !== 0) {
            this.lifeLength = Math.max(1, addTicks);
        }
    }

    protected step(distance: number) {
        this.setVelocity(this.movementAngle, distance / this.windSpeed);
    }

    /** A throw has a fixed destination: pay actual distance, keeping the landing point unchanged. */
    public paceThrow(step: (age: number) => number) {
        const move = this.applyPhysics;
        this.applyPhysics = () => {
            if (this.grounded) return move.call(this);
            const speed = this.baseAccel;
            this.baseAccel *= step(this.game.tick - this.spawnTick);
            move.call(this);
            this.baseAccel = speed;
        };
    }

    /** Range pays for the native step. Guide the actual velocity after thrust, lateral spread or return steering. */
    public override guideFlight(steer: (speed: number) => void): void {
        const step = this.step;
        this.step = distance => {
            step.call(this, distance);
            if (distance && (this.velocity.x || this.velocity.y)) steer(this.velocity.magnitude);
        };
    }

    public override applyPhysics() {
        if (this.grounded || this.game.tick === this.spawnTick) return;
        if (this.healthData.health <= 0) return super.applyPhysics();
        if (this.remaining <= 0 && !this.deletionAnimation) return this.end();
        if (!this.wall && !this.deletionAnimation) {
            const distance = Math.min(this.remaining, this.baseAccel * this.windSpeed);
            this.step(distance);
            if (!this.hash) return;
            this.flown += distance;
            this.remaining -= distance;
        }
        super.applyPhysics();
    }

    public override tick(tick: number) {
        super.tick(tick);
        if (!alive(this)) return;
        if (this.wall) this.end();
        else this.setVelocity(this.movementAngle, Math.min(this.baseAccel, this.remaining));
    }

    // The wall resolver writes the corrected contact position after this callback.
    public override onSolidWallContact(_team?: Entity | null, nx = 0, ny = 0) {
        if (this.tryProgramBounce(nx, ny)) return;
        this.wall = true;
        this.setVelocity(0, 0);
    }
    protected end() { this.destroy(); }
}

export class Rail extends Ranged {
    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        const { idle, cruise, dash } = this.barrelEntity.definition.bullet.rail!;
        const ratio = this.owner.launchSpeed;
        const scale = this.owner.dash?.running ? dash : Math.min(dash, idle + (cruise - idle) * ratio);
        this.damagePerTick *= scale;
        this.baseSpeed = this.baseAccel *= scale;
        this.reflectsOffMirror = true;
    }
}

export class CapacitorBall extends Ranged {
    public override detonateInPlace() { this.discharge(); }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        this.discharge();
        return true;
    }

    protected override end() {
        if (this.wall) this.discharge();
        else super.end();
    }

    private discharge() {
        if (!alive(this)) return;
        if (this.owner.isPhased()) return this.destroy(false);
        const { x, y } = this.positionData.values, { radius } = this.barrelEntity.definition.bullet.capacitor!;
        triggerDendroCoresInCircle(this.game, this, x, y, radius, this.game.tick, { element: "lightning" });
        for (const unit of livingInCircle(this.game, x, y, radius, u => this.target(u))) this.hit(unit, 1, "explosion");
        this.game.emitVisualEvent({ kind: VisualEventKind.Discharge, x, y, radius, color: 0x80d9ff, durationMs: 320 });
        this.destroy();
    }
}

export class Pin extends Ranged {
    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.pin!;
    private prey?: LivingEntity;
    private relocation = 0;
    private due = 0;
    public override get chargesCapacitors() { return !this.grounded; }

    public override getCollisionDamageAgainst(other: LivingEntity) {
        return super.getCollisionDamageAgainst(other) * this.rules.direct;
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (this.grounded) return true;
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || unit.damageReduction <= 0) return false;
        if (!this.target(unit)) return true;
        this.strike(unit, this.rules.direct);
        if (alive(unit)) this.prey = unit;
        if (TankBody.isTank(unit)) this.relocation = unit.relocation;
        this.positionData.x = unit.positionData.x;
        this.positionData.y = unit.positionData.y;
        this.end();
        return true;
    }

    protected override end() {
        if (this.grounded) return;
        if (!this.place("pin", this.rules.radius)) return this.destroy(false);
        this.due = this.game.tick + Math.ceil(this.rules.delaySec * SERVER_TPS);
        this.physicsData.width = this.due - this.game.tick;
    }

    public override tick(tick: number) {
        if (!this.grounded) return super.tick(tick);
        if (!this.allowed || this.deletionAnimation) return this.destroy(false);
        if (this.hasProgramTick && this.program) {
            this.program.onTick(tick);
            if (!this.hash || this.deletionAnimation) return;
        }
        const prey = this.prey;
        if (prey) {
            if (!alive(prey) || TankBody.isTank(prey) && prey.relocation !== this.relocation) this.prey = undefined;
            else {
                this.positionData.x = prey.positionData.x;
                this.positionData.y = prey.positionData.y;
            }
        }
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y) || this.game.arena.shortcutAt(x, y)) return this.destroy(false);
        this.physicsData.width = Math.max(0, this.due - tick);
        if (tick < this.due) return;
        if (!this.owner.isPhased()) this.strikeMark(x, y);
        this.destroy(false);
    }

    private strikeMark(x: number, y: number) {
        const { radius, direct, link, arc } = this.rules, color = 0xffdb53;
        this.game.emitVisualEvent({ kind: VisualEventKind.Thunderbolt, x, y, radius, color, durationMs: 280 });
        triggerDendroCoresInCircle(this.game, this, x, y, radius, this.game.tick, { element: "lightning" });
        for (const unit of livingInCircle(this.game, x, y, radius, u => this.target(u))) {
            this.strike(unit, 1 - direct, this.healthData.health, true, "explosion");
        }
        let next: Pin | undefined, closest = link;
        for (const other of livingInCircle(this.game, x, y, link, u => u !== this && u instanceof Pin && u.grounded && u.allowed &&
            u.relationsData.values.team === this.relationsData.values.team)) {
            const distance = Math.hypot(other.positionData.x - x, other.positionData.y - y);
            if (other instanceof Pin && distance <= closest && clear(this, other)) { next = other; closest = distance; }
        }
        if (!next) return;
        const to = { x: next.positionData.x, y: next.positionData.y };
        this.game.emitVisualEvent({ kind: VisualEventKind.Arc, x, y, to, radius: closest, color, durationMs: 200 });
        triggerDendroCoresOnSegment(this.game, this, x, y, to.x, to.y, 14, this.game.tick, { element: "lightning" });
        for (const unit of livingOnLine(this.game, x, y, to.x, to.y, 0, u => this.target(u))) this.hit(unit, (1 - direct) * arc);
    }
}

function segmentsTouch(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number, reach: number): boolean {
    const cross = (ux: number, uy: number, vx: number, vy: number) => ux * vy - uy * vx;
    const abx = bx - ax, aby = by - ay, cdx = dx - cx, cdy = dy - cy;
    const d1 = cross(abx, aby, cx - ax, cy - ay), d2 = cross(abx, aby, dx - ax, dy - ay);
    const d3 = cross(cdx, cdy, ax - cx, ay - cy), d4 = cross(cdx, cdy, bx - cx, by - cy);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
    return alongLine(ax, ay, bx, by, cx, cy).away <= reach ||
        alongLine(ax, ay, bx, by, dx, dy).away <= reach ||
        alongLine(cx, cy, dx, dy, ax, ay).away <= reach ||
        alongLine(cx, cy, dx, dy, bx, by).away <= reach;
}

export class WireSlug extends Ranged {
    private readonly rules = this.barrelEntity.definition.bullet.wire!;
    private link?: ActiveTether;
    private side = 1;
    private struck?: WeakSet<LivingEntity>;
    private lastWireX = 0;
    private lastWireY = 0;

    public pair(other: WireSlug) {
        const { gap, share } = this.rules;
        this.struck = new WeakSet();
        other.side = -1;
        for (const slug of [this, other]) {
            slug.positionData.x -= slug.side * Math.sin(this.movementAngle) * gap / 2;
            slug.positionData.y += slug.side * Math.cos(this.movementAngle) * gap / 2;
            slug.lastWireX = slug.positionData.x;
            slug.lastWireY = slug.positionData.y;
            slug.damagePerTick *= 1 - share;
        }
        if (!clear(this, other) || !this.allowed) return;
        this.link = other.link = this.game.addTether(this, other, TetherKind.Wire, 0xffbf4e);
        this.game.entities.weaponAreas.add(this);
    }

    protected override step(distance: number) {
        const { gap, spread, open } = this.rules;
        const lateral = this.side * (spread - gap) / 2 * Math.max(0, Math.min(distance, open - this.flown)) / open;
        this.setVelocity(this.movementAngle + Math.atan2(lateral, distance), Math.hypot(distance, lateral) / this.windSpeed);
    }

    public beforeContacts() {
        const other = this.link?.target as WireSlug | undefined;
        if (!other || !this.allowed || !alive(other) || !alive(this) || !clear(this, other)) return this.cut();
        if (this.owner.isPhased()) return;
        const { x, y } = this.positionData.values, to = other.positionData.values, { share } = this.rules;
        triggerDendroCoresOnSegment(this.game, this, x, y, to.x, to.y, 8, this.game.tick, { element: "lightning" });
        for (const target of livingOnLine(this.game, x, y, to.x, to.y, 0, u => !this.struck!.has(u) && this.target(u))) {
            this.struck!.add(target);
            // The wire arrives from the muzzle side, even when both tips are already beside the hull.
            const origin = this.positionData.values, reach = target.physicsData.size * 2;
            try {
                origin.x = target.positionData.x - reach * Math.cos(this.movementAngle);
                origin.y = target.positionData.y - reach * Math.sin(this.movementAngle);
                this.hit(target, share / (1 - share));
            } finally {
                origin.x = x;
                origin.y = y;
            }
        }
        const dmx = ((x + to.x) - (this.lastWireX + other.lastWireX)) * 0.5;
        const dmy = ((y + to.y) - (this.lastWireY + other.lastWireY)) * 0.5;
        const minX = Math.min(x, to.x, this.lastWireX, other.lastWireX) - 120;
        const maxX = Math.max(x, to.x, this.lastWireX, other.lastWireX) + 120;
        const minY = Math.min(y, to.y, this.lastWireY, other.lastWireY) - 120;
        const maxY = Math.max(y, to.y, this.lastWireY, other.lastWireY) + 120;
        const team = this.relationsData.values.team;
        let mates: TankBody[] | undefined;
        const shots = livingInBox(this.game, (minX + maxX) * 0.5, (minY + maxY) * 0.5, (maxX - minX) * 0.5, (maxY - minY) * 0.5, u =>
            u instanceof Bullet && !(u instanceof WireSlug) && isShot(u) && !u.isShield() && !u.isPhased() &&
            u.physicsData.values.sides > 0 && u.relationsData.values.team === team &&
            !this.game.arena.shortcutAt(u.positionData.values.x, u.positionData.values.y)
        ) as Bullet[];
        const wdx = to.x - x, wdy = to.y - y, wlen = Math.hypot(wdx, wdy) || 1;
        for (const shot of shots) {
            const shooter = shot.resolveCombatOwnerLiving();
            if (shooter !== this.owner && !(TankBody.isTank(shooter) && (mates ??= this.game.arena.matesOf(this.owner)).includes(shooter))) continue;
            const sx = shot.positionData.values.x, sy = shot.positionData.values.y;
            const q0x = shot.prevX + dmx, q0y = shot.prevY + dmy;
            if (!segmentsTouch(x, y, to.x, to.y, q0x, q0y, sx, sy, shot.physicsData.values.size + 6)) continue;
            if (wallsBetween(this.game, x, y, sx, sy) && wallsBetween(this.game, to.x, to.y, sx, sy)) continue;
            if (shot.electrifyShot()) {
                const { along } = alongLine(x, y, to.x, to.y, sx, sy);
                const off = Math.min(along + 18, wlen);
                const wx = x + (wdx / wlen) * off, wy = y + (wdy / wlen) * off;
                this.game.emitVisualEvent({
                    kind: VisualEventKind.Arc,
                    x: wx,
                    y: wy,
                    to: { x: sx, y: sy },
                    radius: Math.max(24, Math.hypot(sx - wx, sy - wy)),
                    color: 0xffd36e,
                    durationMs: 140,
                });
            }
        }
        this.lastWireX = x;
        this.lastWireY = y;
        other.lastWireX = to.x;
        other.lastWireY = to.y;
    }

    private cut() {
        if (!this.link) return;
        const { source, target } = this.link;
        this.game.dropTether(this.link);
        this.game.entities.weaponAreas.delete(source as WireSlug);
        (source as WireSlug).link = (target as WireSlug).link = undefined;
    }

    public override onSolidWallContact(team?: Entity | null, nx = 0, ny = 0) {
        super.onSolidWallContact(team, nx, ny);
        if (this.wall) this.cut();
    }
    public override onPassiveDeath() { this.cut(); }
    public override destroy(animate = true) { this.cut(); super.destroy(animate); }
    public override delete() { this.cut(); super.delete(); }
}
