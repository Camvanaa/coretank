import type { TankDefinition } from "../../../Const/TankDefinitions";
import { Entity } from "../../../Native/Entity";
import type LivingEntity from "../../Live";
import type Barrel from "../Barrel";
import type { BarrelBase } from "../TankBody";
import type { Origin } from "../../../coretank/program/types";
import Bullet from "./Bullet";

/** How far to the side it leaves its turning point at most, in radians. */
const WIDEST = 1.35;
/** It is lost when it takes so many times as long to come back as it flew out. */
const PATIENCE = 3;

/**
 * Flies out straight, slower and slower, and back to the tank in an arc, wherever that is by then. It passes through
 * everything and strikes each unit once in either direction. Only shots and shields can destroy it; a wall sends it back.
 */
export default class Boomerang extends Bullet {
    private readonly swing: number;
    /** Which way round it comes back: a barrel on the left of the tank throws to the left. */
    private readonly side: 1 | -1;
    /** Ticks from the muzzle to the turning point, with the talents of the tank. */
    private flight = 0;
    /** The way back: since when, and how far to the side it starts. */
    private back: { readonly since: number; readonly lean: number } | null = null;
    private readonly struck = new Set<LivingEntity>();

    protected override extendFlight(range: number, speed: number) {
        if (!this.flight) return super.extendFlight(range, speed);
        if (this.back) return;
        const elapsed = this.game.tick - this.spawnTick - 1;
        this.flight = elapsed + (this.flight - elapsed) * range / speed;
    }

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number, origin?: Origin) {
        super(barrel, tank, tankDefinition, shootAngle, origin);
        this.swing = barrel.definition.bullet.returns!.swing;
        this.side = Math.sin(barrel.definition.angle) < -1e-6 ? -1 : 1;
        this.physicsData.values.absorbtionFactor = 0;
        this.reflectsOffMirror = true;
        barrel.droneCount++;
    }

    /** Units take its whole damage at once; with other shots it collides as any shot. */
    public override tryCustomImpact(other: LivingEntity) {
        if (other.isShield() || other.isProjectile() && !other.isDrone()) return false;
        if (this.struck.has(other)) return true;
        this.struck.add(other);
        this.strike(other);
        return true;
    }

    public override onSolidWallContact(_team?: Entity | null, nx = 0, ny = 0) {
        if (this.tryProgramBounce(nx, ny)) return;
        this.turnBack();
    }

    private get way() {
        const { x, y } = this.positionData.values, to = this.tank.rootParent.positionData.values;
        return { angle: Math.atan2(to.y - y, to.x - x), distance: Math.hypot(to.x - x, to.y - y) };
    }

    private turnBack() {
        if (this.back) return;
        // The arc is as wide for a short way as for a long one
        const wide = this.swing * this.tank.rootParent.physicsData.values.size / Math.max(1, this.way.distance);
        this.back = { since: this.game.tick, lean: Math.min(WIDEST, 9 * wide) };
        this.struck.clear();
    }

    public override tick(tick: number) {
        if (!this.flight) {
            this.flight = Math.max(4, this.lifeLength);
            this.lifeLength = Infinity;
        }
        super.tick(tick);
        if (this.deletionAnimation || this.hash === 0) return;
        const tank = this.tank.rootParent, flown = (tick - this.spawnTick) / this.flight;
        if (!Entity.exists(this.barrelEntity) || !Entity.exists(tank) || tank.deletionAnimation) return this.destroy();
        if (!this.back && flown < 1) return this.setVelocity(this.movementAngle, this.baseAccel * (1 - flown * flown));

        this.turnBack();
        const { since, lean } = this.back!, t = (tick - since) / this.flight, { angle, distance } = this.way;
        if (t > PATIENCE) return this.destroy();
        const aside = t < 1 ? lean * (1 - t) ** 2 : 0, fastest = 1.5 * this.baseAccel;
        // Such that a tank that stands still has it back after as long as it flew out
        const closing = t < 1 ? 2 * t / (1 - t * t) / this.flight * distance : fastest;
        const speed = Math.min(fastest, closing / Math.cos(aside) + 1);
        if (distance <= tank.physicsData.values.size + speed) return this.destroy(false);
        this.setVelocity(angle + this.side * aside, speed);
    }

    public override delete() {
        this.barrelEntity.droneCount--;
        super.delete();
    }
}
