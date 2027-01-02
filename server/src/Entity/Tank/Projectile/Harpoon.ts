import { TetherKind, linePull } from "../../../../../shared/src";
import type { ActiveTether } from "../../../coretank/abilities/types";
import { PositionFlags } from "../../../Const/Enums";
import type { TankDefinition } from "../../../Const/TankDefinitions";
import { wallsBetween } from "../../../Physics/SolidWalls";
import type LivingEntity from "../../Live";
import type Barrel from "../Barrel";
import type TankBody from "../TankBody";
import type { BarrelBase } from "../TankBody";
import type { Origin } from "../../../coretank/program/types";
import Bullet from "./Bullet";

const LINE = 0x8d949e;

/** Whoever a line moves right now. One line at a time: several would add up. */
const towed = new WeakSet<LivingEntity>();
/** The tick from which somebody can be pulled again. */
const spared = new WeakMap<LivingEntity, number>();

const alive = (unit: LivingEntity) => unit.hash !== 0 && !unit.deletionAnimation && unit.healthData.values.health > 0.0001 && !unit.isPhased();

/**
 * Hooks the first unit it hits and stays in it: until its damage is spent as any shot, and with its line for as long as
 * the line holds. The lighter one of the two is pulled to the other.
 */
export default class Harpoon extends Bullet {
    private readonly rules: NonNullable<Barrel["definition"]["bullet"]["hook"]>;
    private line: ActiveTether | null = null;
    private prey: LivingEntity | null = null;
    /** The one of the two that moves. */
    private moved: LivingEntity | null = null;
    private until = 0;
    /** Where it sticks, from the middle of its prey. */
    private stuckX = 0;
    private stuckY = 0;

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number, origin?: Origin) {
        super(barrel, tank, tankDefinition, shootAngle, origin);
        this.rules = barrel.definition.bullet.hook!;
        this.physicsData.values.sides = 3;
        if (this.shooter.healthData) this.line = this.game.addTether(this.shooter, this, TetherKind.HarpoonFlight, LINE);
    }

    private get shooter() { return this.tank.rootParent as TankBody; }
    public override get cutsRounds(): boolean { return this.prey !== null; }

    protected override extendFlight(range: number, speed: number) {
        if (!this.prey) super.extendFlight(range, speed);
    }

    public override onCollisionHit(victim: LivingEntity, dealt: number, postAttack: number) {
        super.onCollisionHit(victim, dealt, postAttack);
        const { shooter } = this;
        if (this.prey || !this.line || !alive(shooter) || !alive(victim)) return;
        if (victim.isProjectile() || victim.isShield() || victim.isDeployable()) return;
        const heavy = victim.outweighs(shooter), moved = heavy ? shooter : victim;
        if (towed.has(moved) || !heavy && this.game.tick < (spared.get(victim) ?? 0)) return;

        this.prey = victim;
        this.moved = moved;
        towed.add(moved);
        this.until = this.game.tick + this.rules.hold;
        this.game.dropTether(this.line);
        this.line = this.game.addTether(shooter, victim, heavy ? TetherKind.HarpoonHaul : TetherKind.HarpoonPull, LINE);

        const { x, y } = this.positionData.values, to = victim.positionData.values, r = victim.physicsData.values.size;
        const away = Math.atan2(y - to.y, x - to.x);
        this.stuckX = 0.8 * r * Math.cos(away);
        this.stuckY = 0.8 * r * Math.sin(away);
        // From here on clients draw it at the end of the line
        this.styleData.opacity = 0;
        this.lifeLength = Infinity;
        this.positionData.flags |= PositionFlags.canMoveThroughWalls;
        this.physicsData.pushFactor = this.physicsData.absorbtionFactor = 0;
        this.stick(victim);
    }

    private stick(prey: LivingEntity) {
        this.positionData.x = prey.positionData.values.x + this.stuckX;
        this.positionData.y = prey.positionData.values.y + this.stuckY;
        this.setVelocity(0, 0);
    }

    public override applyPhysics() {
        if (!this.prey) return super.applyPhysics();
        // Its damage is spent; the line holds on without it
        if (this.healthData.values.health <= 0) this.isPhysical = false;
        this.damagedEntities.length = 0;
    }

    public override tick(tick: number) {
        super.tick(tick);
        const { prey, shooter } = this;
        if (this.deletionAnimation || this.hash === 0) return;
        if (!prey) {
            if (this.line && shooter.isPhased()) this.cutLine();
            else if (this.line && this.game.arena.domeGrid?.between(shooter.positionData.values, this.positionData.values)) this.destroy(false);
            return;
        }
        const from = shooter.positionData.values, to = prey.positionData.values, { arena } = this.game;
        const dx = to.x - from.x, dy = to.y - from.y, distance = Math.hypot(dx, dy);
        if (tick >= this.until || !alive(shooter) || !alive(prey) || distance > this.rules.length || shooter.effects.summary.isPacified ||
            arena.shortcutAt(from.x, from.y) || arena.shortcutAt(to.x, to.y) || wallsBetween(this.game, from.x, from.y, to.x, to.y)) {
            this.destroy(false);
            return;
        }
        this.stick(prey);
        this.pull(prey, dx / (distance || 1), dy / (distance || 1), distance - prey.physicsData.values.size - shooter.physicsData.values.size);
    }

    /** (ux, uy) points from the tank to its prey, `between` is what lies free between them. */
    private pull(prey: LivingEntity, ux: number, uy: number, between: number) {
        const { rules, shooter } = this, moved = this.moved!, sign = moved === prey ? -1 : 1;
        const drive = (moved as TankBody).cameraEntity?.cameraData.values.movementSpeed;
        const strength = moved === shooter ? rules.self * drive!
            : drive === undefined ? rules.other : rules.tank * drive * moved.physicsData.values.absorbtionFactor;
        const speed = sign * (moved.velocity.x * ux + moved.velocity.y * uy);
        const pull = sign * linePull(between - rules.gap, speed, strength);
        moved.drag(pull * ux, pull * uy);
    }

    /** A flying shot keeps going, but can no longer hook anything. */
    public cutLine() {
        if (this.prey) this.destroy(false);
        else this.release();
    }

    private release() {
        if (this.line) this.game.dropTether(this.line);
        this.line = null;
        if (!this.moved) return;
        towed.delete(this.moved);
        if (this.moved === this.prey) spared.set(this.moved, this.game.tick + this.rules.rest);
        this.moved = null;
    }

    public override destroy(animate = true) {
        this.release();
        super.destroy(animate && !this.prey);
    }

    public override delete() {
        this.release();
        super.delete();
    }
}
