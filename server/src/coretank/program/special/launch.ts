import type { CircuitShape, ProgramLook, ProgramShot, ShotGroup } from "../../../../../shared/src";
import type { Element } from "../../../../../shared/src/catalog/affinities";
import type Barrel from "../../../Entity/Tank/Barrel";
import Bullet from "../../../Entity/Tank/Projectile/Bullet";
import type TankBody from "../../../Entity/Tank/TankBody";
import { FlyingShotRuntime } from "../flying";
import { makeShotBarrel } from "../secondary";
import type { Caster, FlyingShot } from "../types";

export interface SpecialShot {
    /** Damage points (33 is one Cannon shot) before the modifiers of its group, or 0. */
    readonly points: number;
    readonly element: Element | null;
    /** Radius in world units. */
    readonly size: number;
    /** World units per tick. */
    readonly speed: number;
    /** Server ticks. */
    readonly life: number;
    readonly look: ProgramLook;
}

/** Damage points of a special projectile with the modifiers of its group. */
export const specialPoints = (group: ShotGroup, points: number): number =>
    group.effects["null-shot"] ? 0 : Math.max(0, points + group.damage);

/** The direction of one shot after the spread of its group. */
export const specialAngle = (group: ShotGroup, angle: number): number =>
    angle + (Math.random() * 2 - 1) * Math.max(0, group.spread) * Math.PI / 180;

/** The barrel for a special projectile, with damage and speed of its group. Pass it to the constructor of its Bullet. */
export const specialBarrel = (caster: Caster, group: ShotGroup, { points, element, size, speed, life, look }: SpecialShot): Barrel =>
    makeShotBarrel(caster.tank, caster.weaponIndex, caster.rarity, specialPoints(group, points), element, size, speed * group.speed, life, look);

/** A bolt starts at cruise speed. Its first tick covers a full step, even with a very short lifetime. */
export class SpecialBolt extends Bullet {
    protected readonly owner = this.tank.rootParent as TankBody;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.baseSpeed = this.baseAccel;
        this.setVelocity(this.movementAngle, this.baseSpeed);
    }

    public override applyPhysics() {
        if (this.game.tick !== this.spawnTick) super.applyPhysics();
    }

    public override tick(tick: number) {
        if (tick === this.spawnTick) return;
        // Bullet adds a launch kick on tick one, but this bolt is already moving.
        if (tick === this.spawnTick + 1) this.baseSpeed = this.baseAccel * .1;
        super.tick(tick);
        this.baseSpeed = this.baseAccel;
    }
}

/** Puts a new Bullet under its program: talents, lifetime, triggers and, once the whole group is out, its effects. */
export function launchSpecial(
    caster: Caster,
    shot: ProgramShot,
    group: ShotGroup,
    siblings: FlyingShot[],
    bullet: Bullet,
    shape: CircuitShape,
): FlyingShotRuntime {
    const { tank } = caster;
    if (tank.talents) bullet.applyTalents(tank.talents);
    bullet.applyProgramLifetime(group.lifetime, group.setLifetime);
    const runtime = new FlyingShotRuntime(bullet, caster, shot, group, caster.rarity, siblings, shape, 1);
    bullet.attachProgram(runtime);
    siblings.push(runtime);
    tank.game.entities.markProgramShot(bullet);
    return runtime;
}
