import type { Entity } from "../../../Native/Entity";
import type { TankDefinition } from "../../../Const/TankDefinitions";
import { resolveSolidWalls } from "../../../Physics/SolidWalls";
import type Barrel from "../Barrel";
import type { BarrelBase } from "../TankBody";
import type { Origin } from "../../../coretank/program/types";
import Bullet from "./Bullet";

/** Bounces off walls a few times and gains damage each time. It lives no longer than if it had flown straight on. */
export default class Ricochet extends Bullet {
    public bounces = 0;
    private readonly rules: { readonly times: number; readonly damage: number };

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number, origin?: Origin) {
        super(barrel, tank, tankDefinition, shootAngle, origin);
        this.rules = barrel.definition.bullet.bounce ?? { times: 0, damage: 0 };
        this.reflectsOffMirror = true;
        this.elasticity = 1;
        if (!origin) {
            // Beside a wall the muzzle is in it or beyond it: the shot turns round on its way through the barrel
            const { x, y } = tank.getWorldPosition();
            this.setVelocity(shootAngle, 1);
            resolveSolidWalls(this, x, y, true);
            this.setVelocity(0, 0);
        }
    }

    protected override inherit(from: this) {
        super.inherit(from);
        this.bounces = from.bounces;
    }

    public override onSolidWallContact(wallTeam: Entity | null, nx = 0, ny = 0) {
        // It also rests against the wall that it is just leaving; the walls of a maze report that without a normal
        const inward = this.velocity.x * nx + this.velocity.y * ny;
        if (inward >= 0) return;
        if (this.bounces >= this.rules.times) return super.onSolidWallContact(wallTeam, nx, ny);
        this.bounces++;
        this.damagePerTick *= 1 + this.rules.damage;
        const dx = Math.cos(this.movementAngle), dy = Math.sin(this.movementAngle);
        const into = 2 * Math.min(0, dx * nx + dy * ny);
        this.movementAngle = Math.atan2(dy - into * ny, dx - into * nx);
        this.positionData.angle = this.movementAngle;
        this.notifyProgramBounce(nx, ny);
    }
}
