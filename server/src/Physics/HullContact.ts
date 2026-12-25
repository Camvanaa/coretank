import type LivingEntity from "../Entity/Live";
import type ObjectEntity from "../Entity/Object";
import type { Mob } from "../expedition/Mob";
import { EntityTags } from "../Const/Enums";
import { EXPEDITION as catalog } from "../../../shared/src/catalog/expedition";
import { resolveSolidWalls } from "./SolidWalls";

/** Only actual hulls and mob bodies, including Bosses and their body parts. */
export function hullMob(a: ObjectEntity, b: ObjectEntity): Mob | undefined {
    const mob = a.entityTags & EntityTags.isTank && b.entityTags & EntityTags.isMob ? b :
        b.entityTags & EntityTags.isTank && a.entityTags & EntityTags.isMob ? a : undefined;
    if (mob && !mob.isProjectile()) return mob as Mob;
}

const contacts = new WeakMap<LivingEntity, WeakMap<Mob, number>>();

/** Separation doesn't reset the clock. Neither a dead tank nor a retired mob is kept alive by it. */
export function contactDue(tank: LivingEntity, mob: Mob) {
    const tick = tank.game.tick;
    let last = contacts.get(tank);
    if (!last) contacts.set(tank, last = new WeakMap());
    if (tick - (last.get(mob) ?? -Infinity) < catalog.contact.every) return false;
    last.set(mob, tick);
    return true;
}

/** Move along the contact normal, returning the part a wall or shore prevented. */
function separate(body: LivingEntity, nx: number, ny: number, distance: number) {
    if (distance <= 1e-7) return 0;
    const pos = body.positionData.values, { x, y } = pos;
    body.positionData.moveBy(nx * distance, ny * distance);
    if (!resolveSolidWalls(body, x, y, true)) return 0;
    return Math.max(0, distance - (pos.x - x) * nx - (pos.y - y) * ny);
}

/** A closing pair shares its normal speed and sheds the overlap. Tangential motion is free. */
export function resolveHullContact(tank: LivingEntity, mob: Mob) {
    if (!tank.hash || !mob.hash || tank.deletionAnimation || mob.deletionAnimation) return;
    if (!mob.physicsData.values.pushFactor) return; // Sandstorm and Antlion
    const p = tank.positionData.values, q = mob.positionData.values;
    const dx = q.x - p.x, dy = q.y - p.y, distance = Math.hypot(dx, dy);
    const nx = distance ? dx / distance : 1, ny = distance ? dy / distance : 0;
    const depth = tank.physicsData.values.size + mob.physicsData.values.size - distance;
    if (depth < -catalog.contact.gap) return;
    const v = tank.velocity, w = mob.velocity;
    let a = tank.physicsData.values.absorbtionFactor;
    const b = mob.hullAbsorption;
    // A tank pinned against the shore cannot yield along this normal. Let the attacker
    // give way instead: resolving two oblique pushes in order would slide it sideways.
    if (b && v.x * nx + v.y * ny <= 0 && w.x * nx + w.y * ny < 0) {
        const wall = tank.game.arena.shores?.contact(p.x, p.y, tank.physicsData.values.size);
        if (wall && wall.nx * nx + wall.ny * ny > 0) a = 0;
    }
    if (a + b === 0) return;
    if (depth > 0) {
        const share = depth / (a + b);
        const blocked = separate(tank, -nx, -ny, share * a);
        const rest = separate(mob, nx, ny, b ? share * b + blocked : 0);
        if (a && rest) separate(tank, -nx, -ny, rest);
    }
    const closing = (v.x - w.x) * nx + (v.y - w.y) * ny;
    if (closing > 0) {
        const impulse = closing / (a + b);
        v.x -= nx * impulse * a;
        v.y -= ny * impulse * a;
        w.x += nx * impulse * b;
        w.y += ny * impulse * b;
        // A wall can stop either body from following the other. Remove that part of
        // the shared speed from its partner as well, before either of them moves.
        const speed = v.x * nx + v.y * ny;
        if (speed < 0 && b && resolveSolidWalls(tank, p.x, p.y, false)) {
            const stopped = Math.max(0, v.x * nx + v.y * ny - speed);
            w.x += nx * stopped;
            w.y += ny * stopped;
        } else if (speed > 0 && a && b && resolveSolidWalls(mob, q.x, q.y, false)) {
            const stopped = Math.max(0, speed - w.x * nx - w.y * ny);
            v.x -= nx * stopped;
            v.y -= ny * stopped;
        }
        mob.onHullPush(nx, ny, impulse * b);
    }
}
