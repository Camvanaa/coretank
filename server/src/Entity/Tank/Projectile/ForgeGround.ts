import { pvp, SERVER_TPS, WEAPON_BY_ID } from "../../../../../shared/src";
import { NameFlags, PhysicsFlags, PositionFlags, StyleFlags } from "../../../Const/Enums";
import type { TankDefinition } from "../../../Const/TankDefinitions";
import type GameServer from "../../../Game";
import { NameGroup } from "../../../Native/FieldGroups";
import { freeWay, wallsBetween } from "../../../Physics/SolidWalls";
import {
    computeProjectileAttackMultiplier,
    computeProjectileShieldThreat,
    doesProjectileBypassShield,
    settleBarrierProjectile,
    soakBarrierDamage,
} from "../../../coretank/shields/absorption";
import { obbIntersectsOBB, shortestAngleDiffRad, sweptCircleIntersectsOBB } from "../../../coretank/shields/geometry";
import LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type Barrel from "../Barrel";
import TankBody, { type BarrelBase } from "../TankBody";
import type { Origin } from "../../../coretank/program/types";
import type Bullet from "./Bullet";
import { Ranged, StormShot } from "./StormShots";
import { alongLine, getEntityCollisionRadius, isShot, livingInBox, livingOnLine } from "../../../coretank/abilities/area";
import { triggerDendroCoresOnSegment } from "../../../coretank/elementCombat";

const SLAB_PUSH = 32;
const activeSlabs = new WeakMap<GameServer, Set<Slab>>();

function slabsOf(game: GameServer): Set<Slab> {
    let set = activeSlabs.get(game);
    if (!set) activeSlabs.set(game, set = new Set());
    return set;
}

function obbValid(
    game: GameServer,
    tx: number,
    ty: number,
    mx: number,
    my: number,
    px: number,
    py: number,
    obbAngle: number,
    halfL: number,
    halfW: number,
): boolean {
    if (wallsBetween(game, mx, my, px, py) || wallsBetween(game, tx, ty, px, py)) return false;
    const { arena } = game;
    if (arena.domeGrid?.between({ x: mx, y: my }, { x: px, y: py })) return false;
    const ux = Math.cos(obbAngle), uy = Math.sin(obbAngle);
    const vx = -uy, vy = ux;
    const c0x = px + ux * halfL + vx * halfW, c0y = py + uy * halfL + vy * halfW;
    const c1x = px - ux * halfL + vx * halfW, c1y = py - uy * halfL + vy * halfW;
    const c2x = px - ux * halfL - vx * halfW, c2y = py - uy * halfL - vy * halfW;
    const c3x = px + ux * halfL - vx * halfW, c3y = py + uy * halfL - vy * halfW;

    if (arena.shortcutAt(px, py) ||
        arena.shortcutAt(c0x, c0y) || arena.shortcutAt(c1x, c1y) ||
        arena.shortcutAt(c2x, c2y) || arena.shortcutAt(c3x, c3y) ||
        arena.shortcutAt(px + ux * halfL * 0.5, py + uy * halfL * 0.5) ||
        arena.shortcutAt(px - ux * halfL * 0.5, py - uy * halfL * 0.5)) {
        return false;
    }

    const outline = arena.shores ?? arena.walls;
    if (outline) {
        if (outline.isWall(px, py) ||
            outline.isWall(c0x, c0y) || outline.isWall(c1x, c1y) ||
            outline.isWall(c2x, c2y) || outline.isWall(c3x, c3y)) {
            return false;
        }
        if (outline.crosses(c0x, c0y, c1x, c1y) || outline.crosses(c1x, c1y, c2x, c2y) ||
            outline.crosses(c2x, c2y, c3x, c3y) || outline.crosses(c3x, c3y, c0x, c0y)) {
            return false;
        }
        const span = Math.max(0, halfL - halfW);
        for (const s of [-span, 0, span]) {
            if (outline.contact(px + ux * s, py + uy * s, halfW)) return false;
        }
    }

    for (const wall of game.entities.solidWalls) {
        if (!wall.hash || !(wall.physicsData.values.flags & PhysicsFlags.isSolidWall)) continue;
        if (obbIntersectsOBB(
            px, py, obbAngle, halfL, halfW,
            wall.positionData.values.x, wall.positionData.values.y, 0,
            wall.physicsData.values.size * 0.5, wall.physicsData.values.width * 0.5,
        )) return false;
    }

    const domes = arena.domeGrid;
    if (domes) {
        const checked = new Set<object>();
        for (const [sx, sy] of [[px, py], [c0x, c0y], [c1x, c1y], [c2x, c2y], [c3x, c3y]]) {
            const near = domes.near(sx, sy);
            if (!near) continue;
            for (const d of near) {
                if (checked.has(d)) continue;
                checked.add(d);
                if (sweptCircleIntersectsOBB(d.x, d.y, d.x, d.y, d.radius, px, py, obbAngle, halfL, halfW)) return false;
            }
        }
    }

    const existing = activeSlabs.get(game);
    if (existing) {
        for (const other of existing) {
            if (!other.hash || other.deletionAnimation) continue;
            if (obbIntersectsOBB(
                px, py, obbAngle, halfL, halfW,
                other.positionData.values.x, other.positionData.values.y, other.positionData.values.angle,
                other.halfLength, other.halfWidth,
            )) return false;
        }
    }

    return true;
}

/** Share of a beam or ray that passes any enemy Steel Slabs between `source` and `target`. */
export function pastSlabs(source: LivingEntity, target: LivingEntity, threat: number): number {
    if (threat <= 0 || doesProjectileBypassShield(source)) return 1;
    const set = activeSlabs.get(source.game);
    if (!set || set.size === 0) return 1;
    const from = source.positionData.values, to = target.positionData.values;
    const team = source.relationsData.values.team;
    const hits: { slab: Slab; distSq: number }[] = [];
    for (const slab of set) {
        if (!slab.isBlocking || slab.relationsData.values.team === team) continue;
        if (sweptCircleIntersectsOBB(
            to.x, to.y, from.x, from.y, 1,
            slab.positionData.values.x, slab.positionData.values.y, slab.positionData.values.angle,
            slab.halfLength, slab.halfWidth,
        )) {
            const dx = slab.positionData.values.x - from.x, dy = slab.positionData.values.y - from.y;
            hits.push({ slab, distSq: dx * dx + dy * dy });
        }
    }
    if (!hits.length) return 1;
    if (hits.length > 1) hits.sort((a, b) => a.distSq - b.distSq);
    let passed = 1;
    for (const { slab } of hits) {
        if (passed <= 0) break;
        passed *= slab.absorbBlast(source, threat * passed, source.game.tick);
    }
    return passed;
}

export class Slab extends StormShot {
    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.slab!;
    private readonly shootAngle: number;
    private readonly to: { readonly x: number; readonly y: number };
    private landed = false;
    private onRemoved?: () => void;
    private due = 0;
    private expires = 0;

    public get halfLength() { return this.rules.length * 0.5; }
    public get halfWidth() { return this.rules.width * 0.5; }
    public get isBlocking() { return this.landed && this.hash !== 0 && !this.deletionAnimation && this.allowed && !this.owner.isPhased(); }

    /** Instant walls use the cursor itself, with no range projection, warning or landing hit. */
    public static summon(barrel: Barrel, tank: TankBody, parallel: boolean, onRemoved: () => void): boolean {
        const { game, inputs: { mouse: { x, y } } } = tank;
        const pos = tank.getWorldPosition();
        const aim = Math.atan2(y - pos.y, x - pos.x);
        const angle = parallel ? aim : aim + Math.PI / 2;
        const { length, width } = barrel.definition.bullet.slab!;
        const halfL = length / 2, halfW = width / 2;
        if (!obbValid(game, pos.x, pos.y, pos.x, pos.y, x, y, angle, halfL, halfW)) return false;
        const reach = Math.hypot(halfL, halfW);
        const overlaps = livingInBox(game, x, y, reach, reach, unit => unit.isTankLikeTarget() &&
            sweptCircleIntersectsOBB(unit.positionData.x, unit.positionData.y, unit.positionData.x, unit.positionData.y,
                getEntityCollisionRadius(unit), x, y, angle, halfL, halfW));
        if (overlaps.length) return false;

        const landing = { x, y, angle: angle - Math.PI / 2 };
        const slab = new Slab(barrel, tank, tank.definition, angle, landing, landing);
        if (!slab.place("slab", length, width, "forge")) {
            slab.destroy(false);
            return false;
        }
        slab.onRemoved = onRemoved;
        slab.build(game.tick);
        slabsOf(game).add(slab);
        game.entities.markProgramShot(slab);
        game.entities.weaponAreas.add(slab);
        return true;
    }

    public static target(barrel: Barrel, tank: BarrelBase, origin?: Origin, fromPayload = false): { x: number; y: number; angle: number } | null {
        const { definition, game } = barrel, rules = definition.bullet.slab!;
        const { mouse } = tank.inputs;
        const shootAngle = origin ? origin.angle : tank.getWorldAngle() + definition.angle;
        const obbAngle = shootAngle + Math.PI * 0.5;
        const c = Math.cos(shootAngle), s = Math.sin(shootAngle);
        let tx: number, ty: number, mx: number, my: number;
        if (fromPayload && origin) {
            tx = mx = origin.x;
            ty = my = origin.y;
        } else {
            const pos = tank.getWorldPosition();
            tx = pos.x;
            ty = pos.y;
            if (origin) {
                mx = origin.x;
                my = origin.y;
            } else {
                const scaleFactor = tank.scaleFactor;
                const muzzleAlong = barrel.physicsData.values.size + (definition.distance || 0) * scaleFactor;
                const muzzlePerp = definition.offset * scaleFactor;
                mx = tx + c * muzzleAlong - s * muzzlePerp;
                my = ty + s * muzzleAlong + c * muzzlePerp;
            }
            if (wallsBetween(game, tx, ty, mx, my) || game.arena.domeGrid?.between({ x: tx, y: ty }, { x: mx, y: my })) return null;
        }

        const lifetime = 1 + ((tank.rootParent as LivingEntity).talents?.range?.lifetime ?? 0) / 100;
        const maxRange = rules.range * lifetime;
        const desired = Math.min(maxRange, Math.hypot(mouse.x - tx, mouse.y - ty));
        const halfL = rules.length * 0.5, halfW = rules.width * 0.5;
        const validAt = (d: number) => obbValid(game, tx, ty, mx, my, tx + d * c, ty + d * s, obbAngle, halfL, halfW);

        if (validAt(desired)) return { x: tx + desired * c, y: ty + desired * s, angle: shootAngle };
        const free = freeWay(game, tx, ty, tx + desired * c, ty + desired * s);
        const top = Math.min(desired, desired * free);
        let prevBad = top;
        const step = 15;
        for (let d = top; d >= 0; d -= step) {
            if (validAt(d)) {
                let lo = d, hi = prevBad;
                for (let i = 0; i < 5 && hi - lo > 0.5; i++) {
                    const mid = (lo + hi) * 0.5;
                    if (validAt(mid)) lo = mid;
                    else hi = mid;
                }
                return { x: tx + lo * c, y: ty + lo * s, angle: shootAngle };
            }
            prevBad = d;
        }
        if (validAt(0)) return { x: tx, y: ty, angle: shootAngle };
        return null;
    }

    public constructor(
        barrel: Barrel,
        tank: BarrelBase,
        tankDefinition: TankDefinition | null,
        shootAngle: number,
        landing: { readonly x: number; readonly y: number; readonly angle: number },
        origin?: Origin,
    ) {
        super(barrel, tank, tankDefinition, shootAngle, origin);
        this.shootAngle = landing.angle;
        this.to = { x: landing.x, y: landing.y };
        this.isProjectileFlag = false;
        this.physicsData.values.size = 0;
        this.physicsData.values.pushFactor = 0;
        this.physicsData.values.absorbtionFactor = 0;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.nameData.flags = NameFlags.hiddenName;
        this.lifeLength = Infinity;
        this.baseSpeed = this.baseAccel = 0;
    }

    public open() {
        const { length, width, delaySec } = this.rules;
        if (!this.canPlaceAt(this.to.x, this.to.y)) return this.destroy(false);
        this.positionData.x = this.to.x;
        this.positionData.y = this.to.y;
        this.positionData.angle = this.shootAngle + Math.PI * 0.5;
        if (!this.place("slabWarn", length, width, "forge")) return this.destroy(false);
        const delay = Math.ceil(delaySec * SERVER_TPS);
        this.due = this.game.tick + (this.barrelEntity.programPace?.duration(delay) ?? delay);
        slabsOf(this.game).add(this);
        this.game.entities.weaponAreas.add(this);
    }

    public override isProjectile() { return false; }
    public override isShield() { return this.landed; }
    public override isCover() { return this.landed; }
    public override isAutoAimTargetable() { return false; }
    public override countsAsKill() { return false; }
    public override get chargesCapacitors() { return !this.landed; }
    public override getCollisionDamageAgainst() { return 0; }
    public override receiveDamage() {}
    public override applyPhysics() { if (this.deletionAnimation) super.applyPhysics(); }
    public override tick(tick: number) {
        if (!this.hash || !this.allowed) { this.destroy(false); return; }
        if (this.hasProgramTick && this.program) this.program.onTick(tick);
    }

    public override shouldCollideWith(other: ObjectEntity): boolean {
        if (!this.isBlocking) return false;
        if (!other.isProjectile()) return false;
        if (other.relationsData.values.team === this.relationsData.values.team) return false;
        if (this.game.arena.domeGrid?.between(this.positionData.values, other.positionData.values)) return false;
        if (LivingEntity.isLive(other) && doesProjectileBypassShield(other)) return false;
        return true;
    }

    public override customIsCollidingWith(other: ObjectEntity): boolean | null {
        if (!this.landed) return false;
        const curX = other.positionData.values.x, curY = other.positionData.values.y;
        const wf = LivingEntity.isLive(other) ? other.windSpeed : 1;
        const prevX = curX - other.velocity.x * wf, prevY = curY - other.velocity.y * wf;
        const radius = Math.max(1, other.physicsData.values.size);
        return sweptCircleIntersectsOBB(
            curX, curY, prevX, prevY, radius,
            this.positionData.values.x, this.positionData.values.y, this.positionData.values.angle,
            this.halfLength, this.halfWidth,
        );
    }

    public override tryCustomImpact(other: LivingEntity): boolean {
        if (!this.landed || !other.isProjectile()) return true;
        this.absorbProjectile(other, this.game.tick);
        return true;
    }

    public absorbProjectile(projectile: LivingEntity, nowTick: number): boolean {
        if (!this.isBlocking) return false;
        if (projectile.hash === 0 || projectile.deletionAnimation || projectile.healthData.values.health <= 0.0001) return false;
        if (projectile.relationsData.values.team === this.relationsData.values.team) return false;
        if (doesProjectileBypassShield(projectile)) return false;
        const threat = computeProjectileShieldThreat(projectile) * projectile.plateDamageFactor;
        if (threat <= 0) return false;
        const passed = this.soak(projectile, threat, nowTick);
        const blocked = settleBarrierProjectile(projectile, passed);
        if (this.healthData.values.health <= 1e-4) this.breakSlab();
        return blocked;
    }

    public absorbBlast(blast: LivingEntity, threat: number, nowTick: number): number {
        if (!this.isBlocking || threat <= 0 || doesProjectileBypassShield(blast)) return 1;
        const passed = this.soak(blast, threat * blast.plateDamageFactor, nowTick);
        if (this.healthData.values.health <= 1e-4) this.breakSlab();
        return passed;
    }

    private soak(source: LivingEntity, rawThreat: number, nowTick: number): number {
        if (this.lastDamageAnimationTick !== nowTick) {
            this.styleData.flags ^= StyleFlags.hasBeenDamaged;
            this.lastDamageAnimationTick = nowTick;
        }
        const { passed } = soakBarrierDamage(this, source, rawThreat, false, "shield");
        const maxHp = this.healthData.values.maxHealth;
        const ratio = maxHp > 0 ? Math.max(0, Math.min(1, this.healthData.values.health / maxHp)) : 0;
        this.styleData.opacity = 0.72 + 0.28 * ratio;
        return passed;
    }

    private breakSlab() {
        this.landed = false;
        activeSlabs.get(this.game)?.delete(this);
        this.healthData.health = 0;
        super.destroy(false);
    }

    public beforeContacts(tick: number) {
        if (!this.hash || this.deletionAnimation || !this.allowed) return this.destroy(false);
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y) || this.game.arena.shortcutAt(x, y)) return this.destroy(false);
        if (!this.landed) {
            if (tick < this.due) return;
            this.drop(tick);
            return;
        }
        if (tick >= this.expires) this.destroy(false);
    }

    private drop(tick: number) {
        const { x, y, angle } = this.positionData.values;
        const { length, width } = this.rules;
        const halfL = length * 0.5, halfW = width * 0.5;

        if (!this.owner.isPhased()) {
            const ac = Math.abs(Math.cos(angle)), as = Math.abs(Math.sin(angle));
            const bx = halfL * ac + halfW * as, by = halfL * as + halfW * ac;
            const nx = Math.cos(this.shootAngle), ny = Math.sin(this.shootAngle);
            const units = livingInBox(this.game, x, y, bx, by, u =>
                !isShot(u) && this.target(u) &&
                sweptCircleIntersectsOBB(u.positionData.x, u.positionData.y, u.positionData.x, u.positionData.y,
                    getEntityCollisionRadius(u), x, y, angle, halfL, halfW));
            for (const unit of units) {
                if (this.hit(unit, 1)) {
                    const side = (unit.positionData.x - x) * nx + (unit.positionData.y - y) * ny;
                    const pushAngle = side >= 0 ? this.shootAngle : this.shootAngle + Math.PI;
                    if (TankBody.isTank(unit)) unit.sonicPush(pushAngle, SLAB_PUSH);
                    else if (unit.isDrone()) unit.addVelocity(pushAngle, SLAB_PUSH);
                    else if (unit.fieldPull(this.owner, 0)) {
                        unit.applyExternalKnockback(SLAB_PUSH * Math.cos(pushAngle), SLAB_PUSH * Math.sin(pushAngle));
                    }
                }
            }
        }

        this.build(tick);
    }

    private build(tick: number) {
        const { length, width, duration, health } = this.rules;
        const mode = this.game.arena?.multipliers ?? pvp;
        const slabHp = WEAPON_BY_ID.shieldplate.rarities[this.rarity].health! * mode.plate[this.rarity] * health;
        this.landed = true;
        this.damagePerTick = 0;
        this.combatScale = { plate: this.rarity };
        this.healthData.maxHealth = slabHp;
        this.healthData.health = slabHp;
        this.healthData.flags = 0;
        this.nameData.name = "ground:forge:slab";
        this.physicsData.sides = 2;
        this.physicsData.size = length;
        this.physicsData.width = width;
        this.styleData.flags = StyleFlags.isVisible | StyleFlags.isShield;
        this.styleData.opacity = 1;
        this.hasCustomNarrowPhase = true;
        this.expires = tick + Math.ceil(duration * SERVER_TPS);
        this.program?.markLanded();
    }

    public override delete() {
        this.onRemoved?.();
        this.onRemoved = undefined;
        this.landed = false;
        activeSlabs.get(this.game)?.delete(this);
        this.game.entities.weaponAreas.delete(this);
        super.delete();
    }
}

const MAX_SLAG_SEGMENTS = 4;
const SLAG_BEND_RAD = 0.12;

interface SlagStep {
    readonly ax: number;
    readonly ay: number;
    readonly bx: number;
    readonly by: number;
    readonly expires: number;
}

interface SlagSegment {
    readonly angle: number;
    readonly steps: SlagStep[];
}

const slagTrails = new WeakMap<GameServer, { open: Set<SlagTrail>; lastTick: number }>();
const slagNext = new WeakMap<LivingEntity, number>();

export class SlagShot extends Ranged {
    private trail?: SlagTrail;
    private lastX = this.positionData.values.x;
    private lastY = this.positionData.values.y;
    private prevTick = this.spawnTick;

    public override tick(tick: number) {
        if (tick > this.prevTick && !this.deletionAnimation) {
            const { x, y } = this.positionData.values;
            if (Math.hypot(x - this.lastX, y - this.lastY) > 1e-3) {
                this.recordStep(this.lastX, this.lastY, x, y, tick);
            }
            this.lastX = x;
            this.lastY = y;
            this.prevTick = tick;
        }
        super.tick(tick);
    }

    private recordStep(ax: number, ay: number, bx: number, by: number, tick: number) {
        if (!this.allowed) return;
        const pieces = this.dryPieces(ax, ay, bx, by);
        if (!pieces.length) return;
        if (!this.trail) {
            const [px, py] = pieces[0];
            const trail = new SlagTrail(this, px, py, this.barrelEntity, this.tank, this.tankDefinition, this.movementAngle);
            if (!trail.open()) return;
            this.trail = trail;
        }
        if (!this.trail.hash || this.trail.deletionAnimation) return;
        for (const [px, py, qx, qy] of pieces) {
            this.trail.addStep(px, py, qx, qy, tick);
        }
    }

    /** Exclude water, shortcuts and domes from a single-tick flight segment. */
    private dryPieces(ax: number, ay: number, bx: number, by: number): [number, number, number, number][] {
        const { arena } = this.game;
        const wet = (x: number, y: number) =>
            !!arena.shores?.isWall(x, y) || arena.shortcutAt(x, y) || !!arena.domeGrid?.at(x, y);
        const aWet = wet(ax, ay), bWet = wet(bx, by);
        if (aWet && bWet) return [];
        const dx = bx - ax, dy = by - ay;
        const clip = (fx: number, fy: number, tx: number, ty: number) => {
            let t = arena.shores?.freeWay(fx, fy, tx, ty) ?? 1;
            if (arena.domeGrid) t = Math.min(t, arena.domeGrid.freeWay(fx, fy, tx, ty));
            return Math.max(0, Math.min(1, t));
        };
        if (!aWet && !bWet) {
            if (!arena.shores?.crosses(ax, ay, bx, by) && !arena.domeGrid?.between({ x: ax, y: ay }, { x: bx, y: by })) {
                const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5;
                return wet(mx, my) ? [] : [[ax, ay, bx, by]];
            }
            const t1 = clip(ax, ay, bx, by), t2 = clip(bx, by, ax, ay);
            const out: [number, number, number, number][] = [];
            if (t1 > 1e-3) out.push([ax, ay, ax + dx * t1, ay + dy * t1]);
            if (t2 > 1e-3) out.push([bx - dx * t2, by - dy * t2, bx, by]);
            return out;
        }
        if (!aWet && bWet) {
            const t = clip(ax, ay, bx, by);
            return t > 1e-3 ? [[ax, ay, ax + dx * t, ay + dy * t]] : [];
        }
        // Exited water/shortcut onto dry ground.
        const t = clip(bx, by, ax, ay);
        return t > 1e-3 ? [[bx - dx * t, by - dy * t, bx, by]] : [];
    }
}

export class SlagTrail extends StormShot {
    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.slag!;
    private readonly shotId: number;
    private readonly durationTicks: number;
    private readonly intervalTicks: number;
    private readonly pulseShare: number;
    private readonly segments: SlagSegment[] = [];
    private segmentsCreated = 0;

    constructor(shell: SlagShot, startX: number, startY: number, ...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.isProjectileFlag = false;
        this.shotId = shell.meterShotId;
        this.talents = shell.talents;
        this.damagePerTick = shell.getCollisionDamageAgainst(this);
        this.healthData.values.health = this.healthData.values.maxHealth = shell.healthData.values.maxHealth;
        this.styleData.values.color = shell.styleData.values.color;
        this.positionData.values.x = startX;
        this.positionData.values.y = startY;
        this.nameData.flags = NameFlags.hiddenName;
        this.lifeLength = Infinity;
        this.baseSpeed = this.baseAccel = 0;
        this.durationTicks = Math.max(1, Math.ceil(this.rules.duration * SERVER_TPS));
        this.intervalTicks = Math.max(1, Math.ceil(this.rules.intervalSec * SERVER_TPS));
        this.pulseShare = this.rules.damage / Math.ceil(this.durationTicks / this.intervalTicks);
    }

    public override getMeterShotId() { return this.shotId; }
    public override get chargesCapacitors() { return false; }
    public override isProjectile() { return false; }
    public get segmentCount() { return this.segments.length; }
    public get activeSegments(): readonly { readonly ax: number; readonly ay: number; readonly bx: number; readonly by: number }[] {
        return this.segments.map(seg => {
            const first = seg.steps[0], last = seg.steps[seg.steps.length - 1];
            return { ax: first.ax, ay: first.ay, bx: last.bx, by: last.by };
        });
    }

    public open(): boolean {
        if (!this.place("slag", 0, this.rules.width, "forge")) {
            this.destroy(false);
            return false;
        }
        let group = slagTrails.get(this.game);
        if (!group) slagTrails.set(this.game, group = { open: new Set(), lastTick: -1 });
        group.open.add(this);
        this.game.entities.weaponAreas.add(this);
        return true;
    }

    public addStep(ax: number, ay: number, bx: number, by: number, tick: number) {
        const stepAngle = Math.atan2(by - ay, bx - ax);
        const step: SlagStep = { ax, ay, bx, by, expires: tick + 1 + this.durationTicks };
        const current = this.segments[this.segments.length - 1];
        if (current) {
            const tail = current.steps[current.steps.length - 1];
            const continuous = Math.hypot(ax - tail.bx, ay - tail.by) <= 2;
            const straight = Math.abs(shortestAngleDiffRad(current.angle, stepAngle)) <= SLAG_BEND_RAD;
            if (continuous && straight) {
                current.steps.push(step);
                this.syncGeometry();
                return;
            }
        }
        if (this.segmentsCreated >= MAX_SLAG_SEGMENTS) return;
        this.segmentsCreated++;
        this.segments.push({ angle: stepAngle, steps: [step] });
        this.syncGeometry();
    }

    private prune(tick: number): boolean {
        let changed = false;
        for (let i = this.segments.length - 1; i >= 0; i--) {
            const steps = this.segments[i].steps;
            while (steps.length > 0 && tick >= steps[0].expires) {
                steps.shift();
                changed = true;
            }
            if (steps.length === 0) {
                this.segments.splice(i, 1);
                changed = true;
            }
        }
        if (changed && this.segments.length > 0) this.syncGeometry();
        return this.segments.length > 0;
    }

    /** A straight trail, which most are, moves like any line. Only one with bends spells out its ends in the name. */
    private syncGeometry() {
        const ends = this.activeSegments, [line] = ends;
        let x = (line.ax + line.bx) / 2, y = (line.ay + line.by) / 2, half = Math.hypot(line.bx - line.ax, line.by - line.ay) / 2;
        let name = "ground:forge:slag";
        if (ends.length > 1) {
            const xs = ends.flatMap(s => [s.ax, s.bx]), ys = ends.flatMap(s => [s.ay, s.by]);
            const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
            x = (minX + maxX) / 2;
            y = (minY + maxY) / 2;
            half = Math.hypot(maxX - minX, maxY - minY) / 2;
            name += ":" + ends.map(s => [s.ax, s.ay, s.bx, s.by].map(Math.round).join()).join(";");
        }
        this.positionData.x = x;
        this.positionData.y = y;
        this.positionData.angle = this.segments[0].angle;
        this.physicsData.size = half;
        if (this.nameData.values.name !== name) this.nameData.name = name;
    }

    private hitAt(unit: LivingEntity, share: number, cx: number, cy: number) {
        const pos = this.positionData.values, ox = pos.x, oy = pos.y;
        pos.x = cx;
        pos.y = cy;
        try {
            return this.hit(unit, share);
        } finally {
            pos.x = ox;
            pos.y = oy;
        }
    }

    public beforeContacts(tick: number) {
        const group = slagTrails.get(this.game);
        if (!group || group.lastTick === tick) return;
        group.lastTick = tick;
        const best = new Map<LivingEntity, { trail: SlagTrail; power: number; cx: number; cy: number }>();
        for (const trail of Array.from(group.open)) {
            if (!trail.hash || trail.deletionAnimation) { group.open.delete(trail); continue; }
            if (!trail.allowed || !trail.prune(tick)) {
                trail.destroy(false);
                continue;
            }
            if (trail.owner.isPhased()) continue;
            const half = trail.rules.width * 0.5;
            const mult = computeProjectileAttackMultiplier(trail);
            const { game } = trail, { team } = trail.relationsData.values;
            for (const seg of trail.segments) {
                const first = seg.steps[0], last = seg.steps[seg.steps.length - 1];
                const ax = first.ax, ay = first.ay, bx = last.bx, by = last.by;
                triggerDendroCoresOnSegment(game, trail, ax, ay, bx, by, half, tick, { element: "fire" });
                const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
                const units = livingOnLine(game, ax, ay, bx, by, half, u => {
                    if (isShot(u) || u.isShield() || u.isPhased() || u.damageReduction <= 0) return false;
                    if (u === trail.owner || u.relationsData.values.team === team && team !== null) return false;
                    if (game.arena.shortcutAt(u.positionData.values.x, u.positionData.values.y)) return false;
                    if (tick < (slagNext.get(u) ?? 0)) return false;
                    const { along } = alongLine(ax, ay, bx, by, u.positionData.values.x, u.positionData.values.y);
                    const cx = ax + along * dx / len, cy = ay + along * dy / len;
                    if (wallsBetween(game, cx, cy, u.positionData.values.x, u.positionData.values.y)) return false;
                    if (game.arena.domeGrid?.between({ x: cx, y: cy }, u.positionData.values)) return false;
                    return true;
                });
                for (const unit of units) {
                    const { along } = alongLine(ax, ay, bx, by, unit.positionData.values.x, unit.positionData.values.y);
                    const cx = ax + along * dx / len, cy = ay + along * dy / len;
                    const pos = trail.positionData.values, ox = pos.x, oy = pos.y;
                    pos.x = cx; pos.y = cy;
                    const blocked = unit.blocksHit(trail, { isWeapon: true });
                    pos.x = ox; pos.y = oy;
                    if (blocked) continue;
                    const power = trail.strikeDamage(unit, trail.pulseShare, trail.healthData.values.maxHealth) * mult;
                    const prev = best.get(unit);
                    if (!prev || power > prev.power) best.set(unit, { trail, power, cx, cy });
                }
            }
        }
        for (const [unit, { trail, cx, cy }] of best) {
            trail.hitAt(unit, trail.pulseShare, cx, cy);
            slagNext.set(unit, tick + trail.intervalTicks);
        }
    }

    public override tick() { if (!this.hash || !this.allowed) this.destroy(false); }

    public override delete() {
        slagTrails.get(this.game)?.open.delete(this);
        this.game.entities.weaponAreas.delete(this);
        super.delete();
    }
}
