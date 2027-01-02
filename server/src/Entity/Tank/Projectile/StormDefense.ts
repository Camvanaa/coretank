import { VisualEventKind } from "../../../../../shared/src";
import { InputFlags, PhysicsFlags } from "../../../Const/Enums";
import { freeWay, wallsBetween } from "../../../Physics/SolidWalls";
import { canHitInArea, isShot, livingInBox, livingInCircle } from "../../../coretank/abilities/area";
import { isSeekerBlinded } from "../../../coretank/vision";
import LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type AutoTurret from "../AutoTurret";
import TankBody from "../TankBody";
import Bullet from "./Bullet";
import Trap from "./Trap";
import { StormShot } from "./StormShots";

const visible = (from: ObjectEntity, to: ObjectEntity) => !wallsBetween(from.game, from.positionData.x, from.positionData.y, to.positionData.x, to.positionData.y);

export class Sonic extends StormShot {
    public open() {
        this.isPhysical = false;
        if (this.owner.isPhased()) return this.destroy(false);
        const { reach, halfArcDeg, push, minTurn, maxTurn } = this.barrelEntity.definition.bullet.sonic!;
        const { x, y } = this.positionData.values, angle = this.movementAngle, half = halfArcDeg * Math.PI / 180;
        const c = Math.cos(angle), s = Math.sin(angle), edgeX = Math.cos(half), edgeY = Math.sin(half);
        const units = livingInCircle(this.game, x, y, reach, u => {
            if (!canHitInArea(this, u)) return false;
            const dx = u.positionData.x - x, dy = u.positionData.y - y;
            const ahead = dx * c + dy * s, side = Math.abs(dy * c - dx * s);
            if (half < Math.PI && side * edgeX > ahead * edgeY) {
                const d = Math.max(0, Math.min(reach, ahead * edgeX + side * edgeY));
                if ((ahead - d * edgeX) ** 2 + (side - d * edgeY) ** 2 > u.physicsData.size ** 2) return false;
            }
            return visible(this, u);
        });
        for (const unit of units) {
            const dx = unit.positionData.x - x, dy = unit.positionData.y - y;
            const normal = Math.atan2(dy, dx);
            if (isShot(unit)) {
                this.strike(unit);
                if (!unit.hash || unit.healthData.health <= 0 || unit.deletionAnimation) continue;
                const v = unit.velocity, cross = v.x * dy - v.y * dx;
                const offset = Math.abs(Math.atan2(dy * c - dx * s, dx * c + dy * s));
                const turn = maxTurn - (maxTurn - minTurn) * Math.min(1, offset / half);
                unit.deflect((cross < 0 ? -1 : 1) * turn * Math.PI / (unit.duelOwner.isExpeditionBoss() ? 360 : 180));
            } else if (this.hit(unit, 1)) {
                if (TankBody.isTank(unit)) unit.sonicPush(normal, push);
                else if (unit.isDrone()) unit.addVelocity(normal, push);
                else if (unit.fieldPull(this.owner, 0)) unit.applyExternalKnockback(push * Math.cos(normal), push * Math.sin(normal));
            }
        }
        const endLen = reach * freeWay(this.game, x, y, x + reach * c, y + reach * s);
        this.program?.setInstantEndpoint(x + endLen * c, y + endLen * s);
        this.game.emitVisualEvent({ kind: VisualEventKind.Sonic, x, y, to: { x: x + reach * c, y: y + reach * s },
            radius: reach, color: 0xffd36e, durationMs: 240 });
        this.destroy(false);
    }
}

const pushed = new WeakMap<LivingEntity, number>();
const BEAT = 5;

export class Wind extends StormShot {
    private readonly rules = this.barrelEntity.definition.bullet.wind!;
    private readonly c = Math.cos(this.movementAngle);
    private readonly s = Math.sin(this.movementAngle);

    public open() {
        const { x, y } = this.positionData.values, { reach, width } = this.rules;
        const half = width / 2, grid = this.game.arena.domeGrid;
        if (grid?.at(x, y, half)) return this.destroy(false);
        const length = this.length(reach);
        if (length < 1) return this.destroy(false);
        if (!this.place("wind", length, width)) return this.destroy(false);
        this.program?.setInstantEndpoint(x + this.c * length, y + this.s * length);
        this.game.entities.weaponAreas.add(this);
    }

    private length(reach: number) {
        const { x, y } = this.positionData.values, half = this.rules.width / 2, { c, s } = this;
        const dx = reach * c, dy = reach * s;
        let t = this.game.arena.domeGrid?.freeWay(x, y, x + dx, y + dy, half) ?? 1;
        for (const offset of [-half, 0, half]) {
            const ax = x - s * offset, ay = y + c * offset;
            t = Math.min(t, freeWay(this.game, ax, ay, ax + dx, ay + dy));
        }
        return reach * t;
    }

    public override tick() {}

    public beforeContacts(tick: number) {
        const age = tick - this.spawnTick - 1, { width, ticks, speed, range, slow, push } = this.rules;
        if (!this.allowed || age >= ticks || this.deletionAnimation) return this.destroy(false);
        if (this.owner.isPhased()) return;
        const { x, y } = this.positionData.values, { c, s, game } = this, half = width / 2;
        const length = this.game.entities.hasSolidWalls ? this.length(this.physicsData.size) : this.physicsData.size;
        if (length < 1) return this.destroy(false);
        this.physicsData.size = length;
        this.program?.setInstantEndpoint(x + c * length, y + s * length);
        if (this.hasProgramTick && this.program) {
            this.program.onTick(tick);
            if (!this.hash || this.deletionAnimation) return;
        }
        const dx = c * length / 2, dy = s * length / 2;
        const units = livingInBox(game, x + dx, y + dy, Math.abs(dx) + Math.abs(s) * half, Math.abs(dy) + Math.abs(c) * half, u => {
            if (u === this || u.isShield() || u.isDrone() || u instanceof Trap || !u.physicsData.sides || u.isPhased()) return false;
            const vx = u.positionData.x - x, vy = u.positionData.y - y, along = vx * c + vy * s;
            const off = Math.max(0, Math.abs(vy * c - vx * s) - half), end = Math.max(0, -along, along - length);
            if (off * off + end * end > u.physicsData.size ** 2) return false;
            if (!isShot(u)) return this.target(u);
            return (!u.hasCustomCollision || (u.isSkillDamageSource() ? u.collidesWithOutline() : u.shouldCollideWith(this))) &&
                visible(this, u) && !game.arena.shortcutAt(u.positionData.x, u.positionData.y);
        });
        let mates: TankBody[] | undefined;
        for (const unit of units) {
            if (isShot(unit)) {
                if (unit.relationsData.values.team !== this.relationsData.values.team) unit.slowShot(slow);
                else {
                    const shooter = unit.resolveCombatOwnerLiving();
                    if (shooter === this.owner || TankBody.isTank(shooter) && (mates ??= game.arena.matesOf(this.owner)).includes(shooter)) {
                        unit.boostShot(speed, range);
                    }
                }
                continue;
            }
            if (age % BEAT === 0) this.hit(unit, Math.min(BEAT, ticks - age) / ticks);
            if (pushed.get(unit) === tick || unit.blocksHit(this, { isWeapon: true })) continue;
            pushed.set(unit, tick);
            if (TankBody.isTank(unit)) game.arena.push(unit, { x: push * c, y: push * s });
            else if (unit.fieldPull(this.owner, 0)) unit.applyExternalKnockback(push * c, push * s);
        }
    }

    public override delete() {
        this.game.entities.weaponAreas.delete(this);
        super.delete();
    }
}

/** First contact of two moving circles, in ticks. Stationary mines count when the hull drives into them. */
function contact(x: number, y: number, vx: number, vy: number, radius: number) {
    const d = x * x + y * y - radius * radius;
    if (d <= 0) return 0;
    const dot = x * vx + y * vy, v2 = vx * vx + vy * vy, disc = dot * dot - v2 * d;
    return dot >= 0 || disc < 0 ? Infinity : d / (-dot + Math.sqrt(disc));
}

export function aimInterceptor(turret: AutoTurret, tank: TankBody, mount: number, tick: number) {
    const { ai, inputs, turret: gun } = turret;
    turret.reloadTime = tank.reloadTime;
    turret.relationsData.values.team = tank.relationsData.values.team;
    gun.calculateStatData();
    inputs.flags &= ~InputFlags.leftclick;
    if (tank.inputs.isAutoTurretOff() || tank.effects.jammed || !tank.effects.summary.canTriggerPassives || !tank.canFireWeapons() || tank.isPhased() ||
        gun.isAutoFireHeldForSpawnProtection() || isSeekerBlinded(turret)) {
        turret.positionData.angle = tank.positionData.angle + mount;
        return;
    }
    if ((tick + turret.id) % 5 !== 0 || gun.shootCycle.pos < gun.currentReloadTime()) return;
    const { x, y } = tank.positionData.values, radius = tank.physicsData.size, { viewRange } = ai;
    let earliest = gun.definition.bullet.intercept!.ticks, target: LivingEntity | undefined;
    const incoming = livingInCircle(tank.game, x, y, viewRange, unit => unit.isProjectile() && !!unit.physicsData.sides &&
        unit.relationsData.values.team !== tank.relationsData.values.team && !unit.isPhased() && ai.targetFilter(unit.positionData.values) &&
        (!unit.hasCustomCollision || (unit.isSkillDamageSource() ? unit.collidesWithOutline() : unit.shouldCollideWith(gun))));
    for (const u of incoming) {
        const dx = u.positionData.x - x, dy = u.positionData.y - y;
        if (dx * dx + dy * dy > viewRange * viewRange) continue;
        const t = contact(dx, dy, u.velocity.x * u.windSpeed - tank.velocity.x, u.velocity.y * u.windSpeed - tank.velocity.y, radius + u.physicsData.size);
        if (t <= earliest && visible(tank, u) && !tank.game.arena.shortcutAt(u.positionData.x, u.positionData.y)) { earliest = t; target = u; }
    }
    if (!target) { turret.positionData.angle = tank.positionData.angle + mount; return; }
    const origin = turret.getWorldPosition(), dx = target.positionData.x - origin.x, dy = target.positionData.y - origin.y;
    const vx = target.velocity.x * target.windSpeed, vy = target.velocity.y * target.windSpeed;
    let time = 0;
    for (let i = 0; i < 3; i++) time = Math.max(0, Math.min(earliest, (Math.hypot(dx + vx * time, dy + vy * time) - gun.physicsData.size) / gun.bulletAccel));
    turret.positionData.angle = Math.atan2(dy + vy * time, dx + vx * time);
    ai.target = target;
    inputs.flags |= InputFlags.leftclick;
}

export class Intercept extends StormShot {
    private readonly tracked?: { id: number; hash: number };

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        const target = (this.tank as AutoTurret).ai.target;
        if (target) this.tracked = { id: target.id, hash: target.hash };
        this.hasCustomCollision = true;
        this.baseSpeed = this.baseAccel;
        this.physicsData.values.pushFactor = this.physicsData.values.absorbtionFactor = 0;
        this.setVelocity(this.movementAngle, this.baseAccel);
        this.game.entities.weaponAreas.add(this);
    }

    public override shouldCollideWith(other: ObjectEntity) {
        return !!(other.physicsData.values.flags & PhysicsFlags.isSolidWall) || other.isProjectile() && !!other.physicsData.values.sides;
    }

    public override get cutsRounds(): boolean { return true; }
    public override getCollisionDamageAgainst(other: LivingEntity) { return other.isProjectile() ? this.damagePerTick : 0; }

    /** Two fast shots can pass each other entirely between collision passes. */
    public beforeContacts() {
        if (!this.tracked || this.deletionAnimation || !this.hash) return;
        const unit = this.game.entities.inner[this.tracked.id];
        if (!unit || unit.hash !== this.tracked.hash || !LivingEntity.isLive(unit) || unit.deletionAnimation || !unit.isProjectile() ||
            !unit.isPhysical || !unit.physicsData.sides || !canHitInArea(this, unit) || !visible(this, unit)) return;
        const dx = unit.positionData.x - this.positionData.x, dy = unit.positionData.y - this.positionData.y;
        const vx = unit.velocity.x * unit.windSpeed - this.velocity.x * this.windSpeed;
        const vy = unit.velocity.y * unit.windSpeed - this.velocity.y * this.windSpeed;
        if (contact(dx, dy, vx, vy, this.physicsData.size + unit.physicsData.size) <= 1) LivingEntity.handleCollision(this, unit);
    }

    public override applyPhysics() { if (this.game.tick > this.spawnTick) super.applyPhysics(); }
    public override tick(tick: number) {
        if (!this.barrelEntity.hash || this.owner.inTransit || this.owner.deletionAnimation) return this.destroy(false);
        super.tick(tick);
        if (this.hash && !this.deletionAnimation) this.setVelocity(this.movementAngle, this.baseAccel);
    }
    public override delete() { this.game.entities.weaponAreas.delete(this); super.delete(); }
}
