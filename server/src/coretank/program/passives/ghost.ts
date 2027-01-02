import { programLookFlags, SERVER_TPS } from "../../../../../shared/src";
import { releaseProjectile } from "../../../Entity/Tank/Barrel";
import Drone from "../../../Entity/Tank/Projectile/Drone";
import { CircuitEmitter } from "../emitter";
import { registerPassive } from "../passives";
import { canSpawnAt } from "../secondary";

class TinyGhost extends Drone {
    public lostAt?: number;

    public override destroy(animate = true) {
        // Travel removes a live drone without killing it. The death animation must not extend the delay.
        if (animate || this.healthData.values.health <= 0) this.lostAt ??= this.game.tick;
        super.destroy(animate);
    }
}

registerPassive("wingman-drone", caster => {
    const { tank } = caster;
    const emitter = new CircuitEmitter(caster.barrel, tank, caster.weaponIndex, "autodrone", caster.rarity);
    const barrel = emitter.asStateBarrel({ ...emitter.primaryDef!, look: programLookFlags("ghost") });
    let ghost: TinyGhost | undefined;
    return {
        tick(tick) {
            if (ghost?.hash || ghost?.lostAt !== undefined && tick - ghost.lostAt < 8 * SERVER_TPS) return;
            if (!emitter.hash || !tank.hash || tank.deletionAnimation || tank.healthData.values.health <= 0 || tank.inTransit) return;
            const at = caster.muzzle();
            if (!canSpawnAt(tank, at)) return;
            const { x, y } = tank.positionData.values;
            const radius = barrel.physicsData.values.width * barrel.definition.bullet.sizeRatio / 2;
            const grid = tank.game.arena.domeGrid;
            if (grid && grid.freeWay(x, y, at.x, at.y, radius) < 1) return;
            ghost = new TinyGhost(barrel, tank, tank.definition, at.angle, at);
            releaseProjectile(barrel, tank, ghost, tank);
        },
        destroy() {
            emitter.destroy();
            if (ghost?.hash) ghost.destroy(false);
            ghost = undefined;
        },
    };
});
