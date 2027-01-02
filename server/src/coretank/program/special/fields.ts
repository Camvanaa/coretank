import { SERVER_TPS, WEAPON_BY_ID, type ProgramGround, type ShotGroup } from "../../../../../shared/src";
import { PositionFlags } from "../../../Const/Enums";
import type LivingEntity from "../../../Entity/Live";
import Bullet from "../../../Entity/Tank/Projectile/Bullet";
import { StormShot } from "../../../Entity/Tank/Projectile/StormShots";
import TankBody from "../../../Entity/Tank/TankBody";
import { Mob } from "../../../expedition/Mob";
import { freeWay, resolveSolidWalls, solidContact, wallsBetween } from "../../../Physics/SolidWalls";
import { constrain } from "../../../util";
import { canHitInArea, isEntityInCircleArea, livingInCircle } from "../../abilities/area";
import { LOCKDOWN_MAX_TICKS } from "../../effects";
import { applyElementTouch } from "../../elementCombat";
import {
    applyProjectileShieldWeaken, computeProjectileShieldThreat, doesProjectileBypassShield, soakBarrierDamage,
} from "../../shields/absorption";
import { CONCENTRATED_BLAST_RADIUS } from "../damage";
import { makeShotBarrel, SecondaryLightning } from "../secondary";
import type { Caster, Origin } from "../types";
import { registerSpecial } from "./index";
import { launchSpecial, specialAngle, specialPoints } from "./launch";

const FIELD_TICKS = 120 * SERVER_TPS;

export function fixedBody(unit: LivingEntity): boolean {
    return unit.isExpeditionBoss() || unit instanceof Mob && unit.rooted;
}

export function alive(unit: LivingEntity): boolean {
    return !!unit.hash && !unit.deletionAnimation && unit.healthData.health > .0001 && !(TankBody.isTank(unit) && unit.inTransit);
}

export function canRelocate(unit: LivingEntity): boolean {
    if (!alive(unit) || fixedBody(unit)) return false;
    const effects = unit._effects, now = unit.game.tick;
    return !effects || !effects.getRemainingTicks("emp", now) && !effects.getRemainingTicks("levitate", now);
}

function resetPath(unit: LivingEntity) {
    if (unit.contactStartX !== undefined) unit.resetContactStart();
    if (unit instanceof Bullet) {
        unit.prevX = unit.positionData.x;
        unit.prevY = unit.positionData.y;
    }
}

/** An open destination is its own anchor. Only a landing in solid terrain needs an approach. */
export function relocate(unit: LivingEntity, x: number, y: number) {
    const { game, positionData: pos } = unit, { arena } = game;
    const bounds = arena.arenaData.values, pad = arena.ARENA_PADDING;
    x = constrain(x, bounds.leftX - pad, bounds.rightX + pad);
    y = constrain(y, bounds.topY - pad, bounds.bottomY + pad);
    if (TankBody.isTank(unit) && arena.domeGrid && arena.closedGate(unit)) {
        const rim = arena.domeGrid.gateContact(pos.x, pos.y, x, y, true);
        if (rim) ({ x, y } = rim);
    }
    const blocked = (unit.stopsAtWater() ? arena.shores : arena.walls)?.isWall(x, y) || solidContact(game, x, y, 0);
    const ax = blocked ? pos.x : x, ay = blocked ? pos.y : y;
    if (TankBody.isTank(unit)) {
        unit.dash?.stop();
        unit.safeBlinkTo(x, y, ax, ay);
        unit.resetContactStart();
        return;
    }
    pos.x = x;
    pos.y = y;
    if (unit instanceof Mob) unit.halt();
    else unit.setVelocity(0, 0);
    resolveSolidWalls(unit, ax, ay, true);
    resetPath(unit);
}

export function alliesInCircle(owner: TankBody, x: number, y: number, radius: number) {
    const { arena } = owner.game;
    return [owner, ...arena.matesOf(owner)].filter(unit => alive(unit) && isEntityInCircleArea(x, y, radius, unit) &&
        !arena.domeGrid?.between({ x, y }, unit.positionData.values));
}

/** Only the muzzle needs a clear line from the tank. A payload has already travelled there. */
export function openOrigin(caster: Caster, origin: Origin): boolean {
    const { game, positionData } = caster.tank, { x, y } = origin;
    if (game.arena.walls?.isWall(x, y) || solidContact(game, x, y, 0) || game.arena.shortcutAt(x, y) || game.arena.domeGrid?.at(x, y)) return false;
    const muzzle = caster.muzzle();
    return x !== muzzle.x || y !== muzzle.y || !wallsBetween(game, positionData.x, positionData.y, x, y);
}

/** All fields settle on the same snapshot, before contacts, including on their final tick. */
export abstract class ProgramField extends StormShot {
    constructor(
        protected readonly caster: Caster, protected readonly group: ShotGroup, origin: Origin,
        protected readonly kind: ProgramGround, protected readonly radius: number, life: number,
    ) {
        const { tank, weaponIndex, rarity } = caster;
        const points = kind === "poison" ? specialPoints(group, 2) : 0;
        super(makeShotBarrel(tank, weaponIndex, rarity, points, null, radius, 0, life),
            tank, tank.definition, specialAngle(group, origin.angle), origin);
        this.lifeLength = life;
        this.baseSpeed = 0;
        this.refraction = "never";
        this.inCollisionGrid = false;
    }

    // Ground durations count server ticks, independently of the range talent.
    public override applyTalents(t: NonNullable<LivingEntity["talents"]>) { this.talents = t; }

    public override applyProgramLifetime(add: number, set: number | null) {
        const standard = this.lifeLength === FIELD_TICKS;
        super.applyProgramLifetime(add, set);
        if (standard) this.lifeLength = Math.min(FIELD_TICKS, this.lifeLength);
    }

    protected override canPlaceAt() {
        return !this.owner.inTransit && openOrigin(this.caster, this.positionData.values);
    }

    public deploy() {
        if (!this.place(this.kind, this.radius, 0, "program")) return false;
        this.game.entities.weaponAreas.add(this);
        return true;
    }

    public override tick() {}

    public beforeContacts(tick: number) {
        const age = tick - this.spawnTick;
        if (!age) return;
        if (this.hasProgramTick) this.program?.onTick(tick);
        if (!this.hash) return;
        this.step(age);
        if (age >= this.lifeLength && this.hash) this.destroy(false);
    }

    protected abstract step(age: number): void;

    public override delete() {
        if (this.game.entities.weaponAreas.delete(this) && this.program && this.kind !== "return") {
            this.caster.vacate(this.program.shot.slot);
        }
        super.delete();
    }

    protected enemies() {
        const { x, y } = this.positionData.values;
        return livingInCircle(this.game, x, y, this.radius, unit => unit !== this.owner && !unit.isProjectile() &&
            !unit.isCover() && canHitInArea(this, unit));
    }

    protected attachElement(unit: LivingEntity, element: "ice" | "lightning" | "water") {
        if (!unit.canReceiveElements()) return false;
        applyElementTouch(this, unit, { element, units: 1, group: `program:${element}`, ticks: 0, hits: 1 }, this.game.tick);
        return true;
    }

    protected lightning(origin: Origin, outward = false) {
        const bolt = this.caster.secondary("lightning", origin, this.rarity);
        if (bolt instanceof SecondaryLightning) {
            const target = bolt.discharge(outward);
            if (target) this.program?.onHit(target, 0);
        }
    }
}

type FieldClass = new (...args: ConstructorParameters<typeof ProgramField>) => ProgramField;

export function registerField(id: string, kind: ProgramGround, Field: FieldClass, radius = 250, life = FIELD_TICKS) {
    registerSpecial(id, (caster, shot, group, origin, siblings) => {
        const field = new Field(caster, group, origin, kind, radius, life);
        if (!field.deploy()) {
            field.destroy(false);
            return [];
        }
        if (kind !== "return") caster.occupy(shot.slot);
        const runtime = launchSpecial(caster, shot, group, siblings, field, "deploy");
        if (kind === "glitter") runtime.useNativeBlast();
        runtime.markDeployed(caster.tank.game.tick);
        return [runtime];
    });
}

class ControlField extends ProgramField {
    protected step(age: number) {
        const ice = this.kind === "stillness", tick = this.game.tick;
        if (ice && age % 15 !== 0) return;
        for (const unit of this.enemies()) {
            let controlled = false;
            if (!fixedBody(unit)) {
                if (ice) controlled = unit.applyEffect("freeze", { amount: 20 }).applied;
                // The expiry tick still belongs to the old lockdown until physics opens the immunity window.
                else if (!unit.effects.getRemainingTicks("lockdown", tick - 1) && !unit.effects.isImmuneTo("lockdown", tick)) {
                    controlled = unit.applyEffect("lockdown", {
                        durationSec: LOCKDOWN_MAX_TICKS / SERVER_TPS, sourceActor: this.toCombatActorRef(),
                    }).applied;
                }
            }
            if (this.attachElement(unit, ice ? "ice" : "lightning") || controlled) this.program?.onHit(unit, 0);
        }
    }
}

class Buoyancy extends ProgramField {
    protected step() {
        const { x, y } = this.positionData.values, { mouse } = this.owner.inputs;
        const dx = mouse.x - x, dy = mouse.y - y, distance = Math.hypot(dx, dy);
        if (distance) {
            const step = Math.min(1, 3 / distance);
            const tx = x + dx * step, ty = y + dy * step;
            if (freeWay(this.game, x, y, tx, ty) === 1 && !this.game.arena.shortcutAt(tx, ty)) {
                this.prevX = x;
                this.prevY = y;
                this.positionData.x = tx;
                this.positionData.y = ty;
            }
        }
        for (const mate of alliesInCircle(this.owner, this.positionData.x, this.positionData.y, this.radius)) {
            mate.applyEffect("speed", { amount: .2, durationSec: 10, sourceKey: "buoyancy-field" });
        }
    }
}

/** Mob rounds, drones, skill shots and barrel shots all expose isProjectile(). Ground areas have no sides. */
abstract class ProjectileField extends ProgramField {
    protected enemy(unit: LivingEntity) {
        const { team } = this.relationsData.values;
        return unit.duelOwner !== this.owner && (team === null || unit.relationsData.values.team !== team);
    }

    protected accepts(unit: LivingEntity) {
        return unit.isProjectile() && !!unit.physicsData.sides && !unit.isShield() && !unit.isPhased() &&
            (unit.duelOwner === this.owner || this.enemy(unit));
    }

    protected step() {
        const { x, y } = this.positionData.values;
        for (const unit of livingInCircle(this.game, x, y, this.radius, u => this.accepts(u))) {
            this.affect(unit);
            if (!this.hash) return;
        }
    }

    protected abstract affect(unit: LivingEntity): void;
}

class Gravity extends ProjectileField {
    protected affect(unit: LivingEntity) {
        const dx = this.positionData.x - unit.positionData.x, dy = this.positionData.y - unit.positionData.y;
        const distance = Math.hypot(dx, dy);
        if (!distance) return;
        const force = WEAPON_BY_ID.gravityshell.field!.pull / distance;
        const vx = unit.velocity.x, vy = unit.velocity.y;
        const x = vx + dx * force, y = vy + dy * force;
        // Aim along the sum, so the same pull turns a fast round less.
        if (vx || vy) unit.deflect(Math.atan2(vx * y - vy * x, vx * x + vy * y));
        unit.drag(x - unit.velocity.x, y - unit.velocity.y);
        if (this.enemy(unit)) this.program?.onHit(unit, 0);
    }
}

/** Reuse the terrain sweep for shots that cross the entire circle in one step. */
abstract class Barrier extends ProjectileField {
    public override deploy() {
        if (!super.deploy()) return false;
        this.inCollisionGrid = true;
        this.game.entities.cables.set(this.id, this);
        return true;
    }

    public override delete() {
        this.game.entities.cables.delete(this.id);
        super.delete();
    }

    public touch(unit: LivingEntity, ax: number, ay: number) {
        if (!this.hash || !alive(unit) || !this.accepts(unit)) return;
        const { x, y } = this.positionData.values, { x: bx, y: by } = unit.positionData.values;
        const dx = bx - ax, dy = by - ay, px = ax - x, py = ay - y;
        const dot = -(px * dx + py * dy), r = this.radius + unit.physicsData.size;
        const c = px * px + py * py - r * r;
        // Conversion includes shots born inside. Only a shield needs an inward crossing.
        if (this.kind === "shielding" && (dot <= 0 || px * px + py * py < this.radius ** 2)) return;
        if (c > 0 && dot <= 0) return;
        const det = dot * dot - (dx * dx + dy * dy) * c;
        if (det < 0) return;
        const t = c <= 0 ? 0 : c / (dot + Math.sqrt(det));
        if (t > 1 || this.game.arena.domeGrid?.between({ x, y }, { x: ax + dx * t, y: ay + dy * t })) return;
        const nx = px + dx * t, ny = py + dy * t;
        this.cross(unit, nx, ny);
    }

    protected abstract cross(unit: LivingEntity, dx: number, dy: number): void;
}

class Shielding extends Barrier {
    public override deploy() {
        this.healthData.health = this.healthData.maxHealth = this.owner.healthData.maxHealth;
        return super.deploy();
    }

    protected override accepts(unit: LivingEntity) {
        return super.accepts(unit) && this.enemy(unit) && !doesProjectileBypassShield(unit);
    }

    protected affect(unit: LivingEntity) {
        const p = unit.positionData.values;
        this.touch(unit, unit instanceof Bullet ? unit.prevX : unit.contactStartX ?? p.x - unit.velocity.x,
            unit instanceof Bullet ? unit.prevY : unit.contactStartY ?? p.y - unit.velocity.y);
    }

    protected cross(unit: LivingEntity, dx: number, dy: number) {
        const dist = Math.hypot(dx, dy), nx = dx / dist, ny = dy / dist;
        const { x, y } = unit.velocity, toward = -(nx * x + ny * y);
        if (toward <= 0) return;
        const { passed, broke } = soakBarrierDamage(this, unit, computeProjectileShieldThreat(unit));
        if (passed) applyProjectileShieldWeaken(unit, passed);
        else {
            const reach = this.radius + unit.physicsData.size;
            unit.positionData.x = this.positionData.x + nx * reach;
            unit.positionData.y = this.positionData.y + ny * reach;
            resetPath(unit);
            // The ground takes none of the displacement or recoil.
            const vx = x + 2 * toward * nx, vy = y + 2 * toward * ny;
            if (!unit.isDrone() && !(unit instanceof Mob && unit.kind === "mine")) {
                unit.deflect(Math.atan2(x * vy - y * vx, x * vx + y * vy));
            }
            unit.drag(vx - unit.velocity.x, vy - unit.velocity.y);
        }
        this.program?.onHit(unit, 0);
        if (broke) this.destroy(false);
    }
}

class Cube extends Bullet {
    constructor(caster: Caster, origin: Origin) {
        const { tank, weaponIndex, rarity } = caster;
        super(makeShotBarrel(tank, weaponIndex, rarity, 0, null, 10, 0, SERVER_TPS, "cube"), tank, tank.definition, origin.angle, origin);
        this.inCollisionGrid = false;
        this.refraction = "never";
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.game.entities.markProgramShot(this);
    }

    public override tick(tick: number) {
        if (tick - this.spawnTick >= SERVER_TPS) this.destroy(false);
    }
}

class Conversion extends Barrier {
    protected override accepts(unit: LivingEntity) {
        return super.accepts(unit) && !unit.duelOwner.isExpeditionBoss();
    }

    protected affect(unit: LivingEntity) {
        this.cross(unit, unit.positionData.x - this.positionData.x, unit.positionData.y - this.positionData.y);
    }

    protected cross(unit: LivingEntity, dx: number, dy: number) {
        const origin = { x: this.positionData.x + dx, y: this.positionData.y + dy, angle: Math.atan2(dy, dx) };
        if (this.enemy(unit)) this.program?.onHit(unit, 0);
        if (unit.hash) {
            unit.positionData.x = origin.x;
            unit.positionData.y = origin.y;
            // Drone barrels release their slot in destroy(false). Other rounds must not detonate on conversion.
            if (unit.isDrone()) unit.destroy(false);
            else unit.delete();
        }
        if (this.kind === "projectilethunder") this.lightning(origin, true);
        else if (this.game.entities.canSpawnProgramShot()) new Cube(this.caster, origin);
    }
}

class Vacuum extends ProjectileField {
    protected override step() {
        if (this.game.tick - this.spawnTick < this.lifeLength) return;
        super.step();
        const { x, y } = this.positionData.values;
        for (const unit of this.enemies()) {
            if (!(unit instanceof Mob || TankBody.isTank(unit)) || !canRelocate(unit)) continue;
            relocate(unit, x, y);
            this.program?.onHit(unit, 0);
        }
        if (canRelocate(this.owner) && isEntityInCircleArea(x, y, this.radius, this.owner) &&
            !this.game.arena.domeGrid?.between({ x, y }, this.owner.positionData.values)) relocate(this.owner, x, y);
    }

    protected affect(unit: LivingEntity) {
        unit.positionData.x = this.positionData.x;
        unit.positionData.y = this.positionData.y;
        resetPath(unit);
        if (this.enemy(unit)) this.program?.onHit(unit, 0);
    }
}

class Glitter extends ProgramField {
    protected step(age: number) {
        if (age % 5 !== 0 || this.group.effects["remove-explosion"]) return;
        const angle = Math.random() * 2 * Math.PI, distance = Math.sqrt(Math.random()) * this.radius;
        const x = this.positionData.x + Math.cos(angle) * distance, y = this.positionData.y + Math.sin(angle) * distance;
        if (this.game.arena.domeGrid?.between(this.positionData.values, { x, y })) return;
        const radius = this.group.effects["focused-blast"] ? CONCENTRATED_BLAST_RADIUS : 70 + this.group.blastRadius;
        const points = specialPoints(this.group, 10 + this.group.blastDamage);
        this.caster.blast(x, y, radius, points, null, this.rarity, this.program ?? undefined);
    }
}

registerField("shielding-field", "shielding", Shielding);
registerField("stillness-field", "stillness", ControlField, 500);
registerField("thunder-field", "thunder", ControlField);
registerField("buoyancy-field", "buoyancy", Buoyancy);
registerField("shot-gravity-field", "gravity", Gravity, 500);
registerField("lightning-shift-field", "projectilethunder", Conversion);
registerField("transmutation-field", "projectilecube", Conversion);
registerField("vacuum-field", "vacuum", Vacuum, 448, 8);
registerField("glittering-field", "glitter", Glitter, 700, 600);
