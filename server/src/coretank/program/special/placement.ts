import Bullet from "../../../Entity/Tank/Projectile/Bullet";
import { freeWay, solidContact, wallsBetween } from "../../../Physics/SolidWalls";
import type { Caster, Origin, SpecialFactory } from "../types";
import { registerSpecial } from "./index";
import { launchSpecial, specialBarrel } from "./launch";

const DISTANCE = 460;
const WARP_RANGE = 840;
const ENEMY_RANGE = 670;
const DRIFT = 1.5;
const BEACON_LIFE = 100;

/** Leave a small clearance at contact: a payload exactly on a solid box is inside it. */
function ahead(game: Bullet["game"], from: Origin, distance: number): Origin {
    const { x, y, angle } = from, c = Math.cos(angle), s = Math.sin(angle);
    const bx = x + c * distance, by = y + s * distance;
    const clear = freeWay(game, x, y, bx, by);
    if (clear === 1 && !game.arena.walls?.isWall(bx, by) && !solidContact(game, bx, by, 0)) return { x: bx, y: by, angle };
    const travel = Math.max(0, distance * clear - .01);
    return { x: x + c * travel, y: y + s * travel, angle };
}

function atEnemy(caster: Caster, from: Origin): Origin {
    const { x, y, angle } = from;
    const targets = caster.enemies(x, y, ENEMY_RANGE).filter(unit => {
        const q = unit.positionData.values;
        return (q.x - x) ** 2 + (q.y - y) ** 2 <= ENEMY_RANGE ** 2 && !wallsBetween(caster.tank.game, x, y, q.x, q.y);
    });
    if (!targets.length) return from;
    const point = targets[Math.floor(Math.random() * targets.length)].positionData.values;
    return { x: point.x, y: point.y, angle };
}

function place(destination: (caster: Caster, origin: Origin) => Origin): SpecialFactory {
    return (caster, shot, _group, origin) => {
        const to = destination(caster, origin);
        for (const trigger of shot.triggers) {
            if (trigger.kind === "expire") caster.release(trigger.payload, to, origin);
        }
        return [];
    };
}

registerSpecial("long-distance-cast", place(({ tank }, origin) => ahead(tank.game, origin, DISTANCE)));
registerSpecial("warp-cast", place(({ tank }, origin) => {
    const dx = tank.inputs.mouse.x - origin.x, dy = tank.inputs.mouse.y - origin.y;
    const angle = dx || dy ? Math.atan2(dy, dx) : origin.angle;
    return ahead(tank.game, { ...origin, angle }, Math.min(WARP_RANGE, Math.hypot(dx, dy)));
}));
registerSpecial("teleporting-cast", place(atEnemy));

/** Drift up to a wall without taking part in contact damage or triggering an early wall hit. */
class Beacon extends Bullet {
    public override tick(tick: number) {
        if (tick > this.spawnTick) {
            const { x, y } = this.positionData.values;
            this.prevX = x;
            this.prevY = y;
            const to = ahead(this.game, { x, y, angle: this.movementAngle }, DRIFT);
            this.positionData.x = to.x;
            this.positionData.y = to.y;
        }
        // Bullet runs the payload timer before checking the lifetime on this same tick.
        super.tick(tick);
    }
}

registerSpecial("delayed-cast", (caster, shot, group, origin, siblings) => {
    const { tank } = caster;
    const carrier = { ...group, damage: 0, crit: 0, elements: {}, effects: {}, bounces: 0, blastDamage: 0,
        lifetime: 0, setLifetime: BEACON_LIFE, speed: 1 };
    const barrel = specialBarrel(caster, carrier, {
        points: 0, element: null, size: 12, speed: 0, life: BEACON_LIFE, look: "beacon",
    });
    const beacon = new Beacon(barrel, tank, tank.definition, origin.angle, origin);
    beacon.isPhysical = false;
    return [launchSpecial(caster, shot, carrier, siblings, beacon, "deploy")];
});
