import {
    programLookFlags,
    VisualEventKind,
    WEAPON_BY_ID,
    type ProgramLook,
    type Rarity,
    type WeaponId,
} from "../../../../shared/src";
import type { Element } from "../../../../shared/src/catalog/affinities";
import { PositionFlags, StyleFlags } from "../../Const/Enums";
import type { BarrelDefinition } from "../../Const/TankDefinitions";
import type { Entity } from "../../Native/Entity";
import { freeWay, solidContact, wallsBetween } from "../../Physics/SolidWalls";
import { canHitInArea, isShot, livingInCircle, livingOnLine } from "../abilities/area";
import { triggerDendroCoresOnSegment } from "../elementCombat";
import LivingEntity from "../../Entity/Live";
import type ObjectEntity from "../../Entity/Object";
import type Barrel from "../../Entity/Tank/Barrel";
import type TankBody from "../../Entity/Tank/TankBody";
import Bullet from "../../Entity/Tank/Projectile/Bullet";
import { applyGravity } from "../../Entity/Tank/Projectile/GravityShell";
import Trap from "../../Entity/Tank/Projectile/Trap";
import type { Caster, Origin, SecondaryKind } from "./types";
import { blastArea, findEnemies, hurtTarget, type StrikeOwner } from "./damage";

function elementWeaponId(element: Element | null): WeaponId {
    switch (element) {
        case "fire": return "rocket";
        case "water": return "streamliner";
        case "lightning": return "arccoil";
        case "wind": return "gravityshell";
        case "ice": return "frost";
        case "earth": return "ricochet";
        case "grass": return "trapper";
        default: return "cannon";
    }
}

/** What a Bullet reads of its barrel, for shots that no barrel has. `speed` is in world units per tick. The shot has the colour of its tank. */
export function makeShotBarrel(
    tank: TankBody,
    weaponIndex: number,
    rarity: Rarity,
    points: number,
    element: Element | null,
    size: number,
    speed: number,
    lifeTicks: number,
    look?: ProgramLook,
): Barrel {
    const cannon = WEAPON_BY_ID.cannon;
    const layer = cannon.rarities[rarity].barrels[0];
    const scale = points / 33;
    const def: BarrelDefinition = {
        angle: 0,
        offset: 0,
        distance: 0,
        size: 0,
        width: size * 2,
        delay: 0,
        reload: 1,
        recoil: 0,
        isTrapezoid: false,
        trapezoidDirection: 0,
        addon: null,
        weaponIndex,
        look: look && programLookFlags(look),
        bullet: {
            type: "bullet",
            weaponId: elementWeaponId(element),
            sizeRatio: 1,
            health: layer.hp,
            damage: layer.dmg * scale,
            rarity,
            push: layer.dmg * scale * 0.5,
            speed: 1,
            scatterRate: 0,
            lifeLength: lifeTicks / 75,
            absorbtionFactor: 0.4,
            mobHit: cannon.mobHit,
        },
    };
    return projectileBarrel(tank, def, speed);
}

/** A free-standing projectile can also use a layer from a catalog weapon. */
export function projectileBarrel(tank: TankBody, def: BarrelDefinition, speed: number): Barrel {
    const width = def.width;
    return {
        game: tank.game,
        tank,
        rootParent: tank,
        id: tank.id,
        hash: tank.hash || 1,
        deletionAnimation: null,
        definition: def,
        bulletAccel: speed,
        droneCount: 0,
        charge: 0,
        draw: 0,
        physicsData: { values: { size: 0, width }, size: 0, width },
        currentReloadTime: () => tank.reloadTime,
        holdBeam: () => {},
    } as unknown as Barrel;
}

/** Secondary constructors take their own strike data, unlike ordinary barrel projectiles. */
class SecondaryBullet extends Bullet {
    public kind!: SecondaryKind;
    public caster!: Caster;
    public source!: StrikeOwner;
    protected share = 1;

    protected override weaken(share: number): void {
        super.weaken(share);
        this.share *= share;
    }

    protected override refractedPiece(angle: number): Bullet | null {
        const { x, y } = this.positionData.values;
        const piece = spawnSecondary(this.caster, this.source, this.kind, { x, y, angle }, this.rarity);
        if (piece) piece.share = this.share;
        return piece;
    }
}

/** Explodes on first enemy hit, wall contact, or expiry. */
class SecondaryBlastBullet extends SecondaryBullet {
    private exploded = false;

    constructor(
        barrel: Barrel,
        tank: TankBody,
        angle: number,
        origin: Origin,
        private readonly strikeOwner: StrikeOwner,
        private readonly blastRadius: number,
        private readonly blastPoints: number,
        private readonly blastElement: Element | null,
        private readonly blastRarity: Rarity,
        private readonly extraOnExplode?: (x: number, y: number) => void,
    ) {
        super(barrel, tank, tank.definition, angle, origin);
        this.baseSpeed = this.baseAccel;
        this.hasCustomCollision = true;
    }

    public override shouldCollideWith(other: ObjectEntity): boolean {
        return other !== this.strikeOwner.exclude && super.shouldCollideWith(other);
    }

    public override tryCustomImpact(other: LivingEntity): boolean {
        if (other === this.strikeOwner.exclude) return true;
        if (other.isShield() || isShot(other)) return false;
        if (other === this.strikeOwner.tank || (other.relationsData.values.team === this.relationsData.values.team && this.relationsData.values.team !== null)) return true;
        this.detonate();
        this.destroy(false);
        return true;
    }

    public override onSolidWallContact(wallTeam: Entity | null, nx = 0, ny = 0): void {
        if (this.relationsData.values.team !== wallTeam) {
            this.detonate();
        }
        super.onSolidWallContact(wallTeam, nx, ny);
    }

    public override destroy(animate = true): void {
        if (!this.domeStopped) this.detonate();
        super.destroy(animate);
    }

    private detonate(): void {
        if (this.exploded) return;
        this.exploded = true;
        const { x, y } = this.positionData.values;
        blastArea(this.strikeOwner, x, y, this.blastRadius, this.blastPoints * this.share, this.blastElement, this.blastRarity);
        this.extraOnExplode?.(x, y);
    }
}

/** Bouncing water bubble secondary bullet. */
class SecondaryBubble extends SecondaryBullet {
    constructor(barrel: Barrel, tank: TankBody, angle: number, origin: Origin) {
        super(barrel, tank, tank.definition, angle, origin);
        this.baseSpeed = this.baseAccel;
        this.elasticity = 1;
    }

    public override onSolidWallContact(wallTeam: Entity | null, nx = 0, ny = 0): void {
        if (this.relationsData.values.team !== wallTeam && (nx !== 0 || ny !== 0)) {
            const dx = Math.cos(this.movementAngle), dy = Math.sin(this.movementAngle);
            if (this.velocity.x * nx + this.velocity.y * ny < 0 || dx * nx + dy * ny < 0) {
                const into = 2 * Math.min(0, dx * nx + dy * ny);
                this.setMovementAngle(Math.atan2(dy - into * ny, dx - into * nx));
                return;
            }
        }
        super.onSolidWallContact(wallTeam, nx, ny);
    }
}

/** Piercing sawblade hitting enemies every 5 ticks during contact. */
class SecondarySaw extends SecondaryBullet {
    private readonly nextHit = new WeakMap<LivingEntity, number>();

    constructor(
        barrel: Barrel,
        tank: TankBody,
        angle: number,
        origin: Origin,
        private readonly strikeOwner: StrikeOwner,
        private readonly sawPoints: number,
        private readonly sawRarity: Rarity,
    ) {
        super(barrel, tank, tank.definition, angle, origin);
        this.baseSpeed = this.baseAccel;
        this.physicsData.values.sides = 3;
        this.styleData.values.flags |= StyleFlags.isStar;
        this.hasCustomCollision = true;
    }

    public override tryCustomImpact(other: LivingEntity): boolean {
        if (other.isShield() || isShot(other)) return false;
        if (other === this.strikeOwner.tank || (other.relationsData.values.team === this.relationsData.values.team && this.relationsData.values.team !== null)) return true;
        const tick = this.game.tick;
        if (tick < (this.nextHit.get(other) ?? 0)) return true;
        this.nextHit.set(other, tick + 5);
        hurtTarget(this.strikeOwner, other, this.sawPoints * this.share, null, this.sawRarity, this.positionData.values);
        return true;
    }
}

/** Instant lightning bolt striking one enemy within 300 and chaining once within 300. */
export class SecondaryLightning extends SecondaryBullet {
    private acted = false;

    constructor(
        barrel: Barrel,
        tank: TankBody,
        angle: number,
        origin: Origin,
        private readonly strikeOwner: StrikeOwner,
        private readonly points: number,
        private readonly shotRarity: Rarity,
    ) {
        super(barrel, tank, tank.definition, angle, origin);
        this.isPhysical = false;
        this.baseSpeed = this.baseAccel = 0;
        this.lifeLength = 1;
    }

    public override tick(): void {
        this.discharge();
    }

    /** A field can discharge immediately and report the hit before its last tick ends. */
    public discharge(outward = false): LivingEntity | undefined {
        if (this.acted) return;
        this.acted = true;
        const first = this.strikeChain(outward);
        this.destroy(false);
        return first;
    }

    private strikeChain(outward: boolean): LivingEntity | undefined {
        const { x, y } = this.positionData.values;
        const { tank, exclude } = this.strikeOwner;
        const first = findEnemies(tank, x, y, 300).find(u => {
            if (u === exclude) return false;
            const p = u.positionData.values;
            if (outward && (p.x - x) * Math.cos(this.movementAngle) + (p.y - y) * Math.sin(this.movementAngle) < 0) return false;
            return !wallsBetween(this.game, x, y, p.x, p.y);
        });
        if (!first) return;
        const p1 = first.positionData.values;
        this.game.emitVisualEvent({
            kind: VisualEventKind.Arc,
            x, y,
            to: { x: p1.x, y: p1.y },
            radius: Math.hypot(p1.x - x, p1.y - y),
            color: 0x9b5de5,
            durationMs: 200,
        }, undefined, undefined, undefined, first);
        const hit = hurtTarget(this.strikeOwner, first, this.points * this.share, "lightning", this.shotRarity, { x, y }) > 0 ? first : undefined;
        triggerDendroCoresOnSegment(this.game, this, x, y, p1.x, p1.y, 14, this.game.tick, { element: "lightning" });

        const second = findEnemies(tank, p1.x, p1.y, 300).find(
            u => u !== first && u !== exclude && !wallsBetween(this.game, p1.x, p1.y, u.positionData.values.x, u.positionData.values.y),
        );
        if (!second) return hit;
        const p2 = second.positionData.values;
        this.game.emitVisualEvent({
            kind: VisualEventKind.Arc,
            x: p1.x, y: p1.y,
            to: { x: p2.x, y: p2.y },
            radius: Math.hypot(p2.x - p1.x, p2.y - p1.y),
            color: 0x9b5de5,
            durationMs: 200,
        }, undefined, undefined, undefined, second);
        const chained = hurtTarget(this.strikeOwner, second, this.points * this.share, "lightning", this.shotRarity, { x: p1.x, y: p1.y });
        triggerDendroCoresOnSegment(this.game, this, p1.x, p1.y, p2.x, p2.y, 14, this.game.tick, { element: "lightning" });
        return hit ?? (chained > 0 ? second : undefined);
    }
}

/** Instant 350-unit tentacle hitting every enemy on its line once. */
class SecondaryTentacle extends SecondaryBullet {
    private acted = false;

    constructor(
        barrel: Barrel,
        tank: TankBody,
        angle: number,
        origin: Origin,
        private readonly strikeOwner: StrikeOwner,
        private readonly points: number,
        private readonly shotRarity: Rarity,
    ) {
        super(barrel, tank, tank.definition, angle, origin);
        this.isPhysical = false;
        this.baseSpeed = this.baseAccel = 0;
        this.lifeLength = 1;
    }

    public override tick(): void {
        if (!this.acted) {
            this.acted = true;
            const { x, y } = this.positionData.values;
            const dx = Math.cos(this.movementAngle), dy = Math.sin(this.movementAngle);
            const len = 350 * freeWay(this.game, x, y, x + dx * 350, y + dy * 350);
            const ex = x + dx * len, ey = y + dy * len;
            const team = this.relationsData.values.team;
            const targets = livingOnLine(this.game, x, y, ex, ey, 16, u =>
                u !== this.strikeOwner.tank && u !== this.strikeOwner.exclude && !isShot(u) && !u.isShield() && !u.isPhased() && u.damageReduction > 0 &&
                (team === null || u.relationsData.values.team !== team) &&
                !wallsBetween(this.game, x, y, u.positionData.values.x, u.positionData.values.y),
            );
            for (let i = 0; i < targets.length; i++) {
                hurtTarget(this.strikeOwner, targets[i], this.points * this.share, null, this.shotRarity, { x, y });
            }
            this.game.emitVisualEvent({
                kind: VisualEventKind.ScorpionSting,
                x, y,
                to: { x: ex, y: ey },
                radius: Math.max(32, len),
                color: 0xd0a0ff,
                durationMs: 220,
            });
        }
        this.destroy(false);
    }
}

/** 500-unit fire plasma beam settling every 5 ticks. */
class SecondaryBeam extends SecondaryBullet {
    private nextBeat = 0;

    constructor(
        barrel: Barrel,
        tank: TankBody,
        angle: number,
        origin: Origin,
        private readonly strikeOwner: StrikeOwner,
        private readonly points: number,
        private readonly shotRarity: Rarity,
        private readonly halfWidth: number,
    ) {
        super(barrel, tank, tank.definition, angle, origin);
        this.isPhysical = false;
        this.baseSpeed = this.baseAccel = 0;
        this.lifeLength = 25;
        this.nextBeat = this.spawnTick + 1;
    }

    public pulseIfUnfired(): void {
        if (this.nextBeat !== this.spawnTick + 1) return;
        this.nextBeat = this.game.tick;
        this.tick(this.game.tick);
    }

    public override tick(tick: number): void {
        if (tick >= this.nextBeat && !this.deletionAnimation && this.hash !== 0) {
            this.nextBeat = tick + 5;
            const { x, y } = this.positionData.values;
            const dx = Math.cos(this.movementAngle), dy = Math.sin(this.movementAngle);
            const len = 500 * freeWay(this.game, x, y, x + dx * 500, y + dy * 500);
            const ex = x + dx * len, ey = y + dy * len;
            const team = this.relationsData.values.team;
            const targets = livingOnLine(this.game, x, y, ex, ey, this.halfWidth, u =>
                u !== this.strikeOwner.tank && !isShot(u) && !u.isShield() && !u.isPhased() && u.damageReduction > 0 &&
                (team === null || u.relationsData.values.team !== team),
            );
            for (let i = 0; i < targets.length; i++) {
                hurtTarget(this.strikeOwner, targets[i], this.points * this.share, "fire", this.shotRarity, { x, y });
            }
            triggerDendroCoresOnSegment(this.game, this, x, y, ex, ey, this.halfWidth, tick, { element: "fire" });
            this.game.emitVisualEvent({
                kind: VisualEventKind.LaserBeam,
                x, y,
                to: { x: ex, y: ey },
                radius: len,
                color: 0xf2762e,
                durationMs: 220,
            });
        }
        super.tick(tick);
    }
}

/** Shots in flight, as distinct from traps, companions and fields already on the ground. */
export function looseShot(unit: LivingEntity): boolean {
    if (!isShot(unit) || unit.isDeployable() || unit instanceof Trap) return false;
    if (!(unit instanceof Bullet)) return true;
    if (unit.weaponId === "orbitblades" || unit.program?.shape === "summon") return false;
    // A flying mine or anchor is still a shot. The drill travels underground.
    if ("isGrounded" in unit) return !unit.isGrounded || unit.weaponId === "burrower";
    return unit.program?.shape !== "deploy";
}

export const HOLE_FIELD = { ...WEAPON_BY_ID.gravityshell.field!, radius: 420, ticks: 120, pull: 4.2, slow: .3 };

export function holeField(source: Bullet, owner: LivingEntity, tick: number, rules: typeof HOLE_FIELD, push: boolean,
    shotsOnly: boolean, affect?: (unit: LivingEntity, moved: boolean) => void): void {
    const { game } = source, { x, y } = source.positionData.values, { team } = source.relationsData.values;
    const caught = livingInCircle(game, x, y, rules.radius, unit => {
        if (unit === owner || unit === source || (team !== null && unit.relationsData.values.team === team)) return false;
        if (unit.isShield() || unit.isDeployable() || unit.isPhased() || unit.damageReduction <= 0) return false;
        const p = unit.positionData.values;
        if (game.arena.shortcutAt(p.x, p.y) || game.arena.domeGrid?.at(p.x, p.y)) return false;
        if (!unit.isProjectile()) return !shotsOnly;
        return looseShot(unit) && (unit.velocity.x !== 0 || unit.velocity.y !== 0);
    });
    for (const unit of caught) {
        const moved = applyGravity(unit, owner, x, y, tick, rules, push);
        affect?.(unit, moved);
    }
}

export class FlyingHole extends SecondaryBullet {
    private nextVisualTick = 0;

    constructor(barrel: Barrel, tank: TankBody, angle: number, origin: Origin, private readonly push = false,
        private readonly rules = HOLE_FIELD) {
        super(barrel, tank, tank.definition, angle, origin);
        this.baseSpeed = this.baseAccel;
        this.lifeLength = rules.ticks;
        this.refraction = "never";
        this.hasCustomCollision = true;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.physicsData.values.absorbtionFactor = 0;
        this.physicsData.values.pushFactor = 0;
        this.nextVisualTick = this.spawnTick;
    }

    public override shouldCollideWith(_other: ObjectEntity): boolean { return false; }
    public override collidesWithOutline(): boolean { return false; }

    public override tick(tick: number): void {
        if (this.deletionAnimation) return super.tick(tick);
        if (tick <= this.spawnTick || !this.hash) return;
        const { x, y } = this.positionData.values;
        const domes = this.game.arena.domeGrid;
        if (domes?.at(x, y) || this.game.arena.shortcutAt(x, y)) {
            this.domeStopped = true;
            this.destroy(false);
            return;
        }
        if (tick >= this.nextVisualTick) {
            this.nextVisualTick = tick + 10;
            this.game.emitVisualEvent({
                kind: VisualEventKind.GravityField,
                x,
                y,
                radius: this.rules.radius,
                color: this.push ? 0xe4faff : 0x3b2c52,
                durationMs: 440,
            });
        }
        holeField(this, this.tank.rootParent as LivingEntity, tick, this.rules, this.push, this.push,
            this.program ? (unit, moved) => { if (moved) this.program?.onHit(unit, 0); } : undefined);
        super.tick(tick);
    }
}

/** Check whether an origin is safe for a program projectile (not inside a wall, shortcut, or checkpoint dome). */
export function canSpawnAt(tank: TankBody, origin: Origin): boolean {
    const { game } = tank;
    if (!game.entities.canSpawnProgramShot()) return false;
    if (game.arena.walls?.isWall(origin.x, origin.y)) return false;
    if (solidContact(game, origin.x, origin.y, 0)) return false;
    if (game.arena.domeGrid?.at(origin.x, origin.y)) return false;
    if (game.arena.shortcutAt(origin.x, origin.y)) return false;
    return true;
}

/** A single-frame carrier can disappear before its satellites ever enter the collision grid. */
export function settleBriefOrbit(bullet: Bullet): void {
    if (bullet instanceof SecondaryBeam) bullet.pulseIfUnfired();
    if (bullet instanceof SecondarySaw) {
        const { x, y } = bullet.positionData.values;
        for (const target of livingInCircle(bullet.game, x, y, bullet.physicsData.size, u => !isShot(u) && canHitInArea(bullet, u))) {
            bullet.tryCustomImpact(target);
        }
    }
}

export function isSecondaryCross(bullet: Bullet): boolean {
    return bullet instanceof SecondaryBullet && bullet.kind === "cross";
}

/** Spawns one of the 12 secondary projectiles defined in docs/plan/46-circuits.md section 4. */
export function spawnSecondary(
    caster: Caster,
    strikeOwner: StrikeOwner,
    kind: SecondaryKind,
    origin: Origin,
    rarity: Rarity,
    beamWidth = 1,
): SecondaryBullet | null {
    const { tank, weaponIndex } = caster;
    if (!canSpawnAt(tank, origin)) return null;

    let bullet: SecondaryBullet;
    switch (kind) {
        case "fireball": {
            const barrel = makeShotBarrel(tank, weaponIndex, rarity, 15, "fire", 14, 18, 50, "fireball");
            bullet = new SecondaryBlastBullet(barrel, tank, origin.angle, origin, strikeOwner, 70, 15, "fire", rarity);
            break;
        }
        case "lightning": {
            const barrel = makeShotBarrel(tank, weaponIndex, rarity, 25, "lightning", 10, 0, 1);
            bullet = new SecondaryLightning(barrel, tank, origin.angle, origin, strikeOwner, 25, rarity);
            break;
        }
        case "tentacle": {
            const barrel = makeShotBarrel(tank, weaponIndex, rarity, 10, null, 10, 0, 1);
            bullet = new SecondaryTentacle(barrel, tank, origin.angle, origin, strikeOwner, 10, rarity);
            break;
        }
        case "beam": {
            const barrel = makeShotBarrel(tank, weaponIndex, rarity, 5, "fire", 10, 0, 25);
            bullet = new SecondaryBeam(barrel, tank, origin.angle, origin, strikeOwner, 5, rarity, 14 * beamWidth);
            break;
        }
        case "light": {
            const barrel = makeShotBarrel(tank, weaponIndex, rarity, 10, null, 10, 38, 40, "light");
            bullet = new SecondaryBullet(barrel, tank, tank.definition, origin.angle, origin);
            break;
        }
        case "bubble": {
            const barrel = makeShotBarrel(tank, weaponIndex, rarity, 5, "water", 12, 10, 75, "bubble");
            bullet = new SecondaryBubble(barrel, tank, origin.angle, origin);
            break;
        }
        case "saw": {
            const barrel = makeShotBarrel(tank, weaponIndex, rarity, 20, null, 16, 16, 75, "saw");
            bullet = new SecondarySaw(barrel, tank, origin.angle, origin, strikeOwner, 20, rarity);
            break;
        }
        case "bolt": {
            const barrel = makeShotBarrel(tank, weaponIndex, rarity, 35, "fire", 14, 22, 45, "bolt");
            bullet = new SecondaryBlastBullet(barrel, tank, origin.angle, origin, strikeOwner, 85, 35, "fire", rarity);
            break;
        }
        case "rocket": {
            const barrel = makeShotBarrel(tank, weaponIndex, rarity, 90, "fire", 18, 24, 60, "rocket");
            bullet = new SecondaryBlastBullet(barrel, tank, origin.angle, origin, strikeOwner, 105, 90, "fire", rarity);
            break;
        }
        case "cross": {
            const barrel = makeShotBarrel(tank, weaponIndex, rarity, 75, null, 18, 0, 12, "cross");
            const cross = new SecondaryBlastBullet(barrel, tank, origin.angle, origin, strikeOwner, 175, 75, null, rarity, (x, y) => {
                for (let k = 0; k < 4; k++) {
                    caster.secondary("light", { x, y, angle: origin.angle + k * (Math.PI / 2) }, rarity);
                }
            });
            cross.physicsData.values.sides = 4;
            cross.styleData.values.flags |= StyleFlags.isStar;
            bullet = cross;
            break;
        }
        case "nuke": {
            const barrel = makeShotBarrel(tank, weaponIndex, rarity, 250, "fire", 26, 14, 75, "nuke");
            bullet = new SecondaryBlastBullet(barrel, tank, origin.angle, origin, strikeOwner, 700, 250, "fire", rarity);
            break;
        }
        case "blackhole": {
            const barrel = makeShotBarrel(tank, weaponIndex, rarity, 0, "wind", 20, 6, HOLE_FIELD.ticks, "blackhole");
            bullet = new FlyingHole(barrel, tank, origin.angle, origin);
            break;
        }
    }

    bullet.kind = kind;
    bullet.caster = caster;
    bullet.source = strikeOwner;
    if (tank.talents) bullet.applyTalents(tank.talents);
    tank.game.entities.markProgramShot(bullet);
    return bullet;
}
