import type GameServer from "../../Game";
import LivingEntity from "../../Entity/Live";
import type ObjectEntity from "../../Entity/Object";
import { Entity } from "../../Native/Entity";

/**
 * Resolve an entity's collision circle radius matching DiepCustom's `ObjectEntity.isColliding`.
 * Circular and polygonal entities (tanks, drones, deployables, shapes) use `physicsData.values.size`;
 * rectangular entities (`sides === 2`) fall back to their circumradius `hypot(size/2, width/2)`.
 */
export function getEntityCollisionRadius(entity: ObjectEntity): number {
    const { sides, size, width } = entity.physicsData.values;
    if (sides === 2) {
        return Math.hypot(size * 0.5, width * 0.5);
    }
    return Math.max(0, size);
}

/**
 * Shared circle area-of-effect inclusion check (docs/plan/04-cores.md "技能的通用规则 → 范围判定"):
 * For simultaneous area effects (blasts, pulses, etc.), a target is in range whenever its
 * collision circle touches the effect circle:
 *   centerDistance <= areaRadius + targetCollisionRadius
 *
 * The circle drawn on the client has radius `areaRadius`.
 *
 * NOT for single-target lock-on / link ranges ("nearest enemy within X") or vision/stealth/blind ranges,
 * which intentionally use center-to-center distance.
 */
export function isEntityInCircleArea(
    originX: number,
    originY: number,
    areaRadius: number,
    target: ObjectEntity
): boolean {
    if (areaRadius < 0) return false;
    const dx = target.positionData.values.x - originX;
    const dy = target.positionData.values.y - originY;
    const reach = areaRadius + getEntityCollisionRadius(target);
    return dx * dx + dy * dy <= reach * reach;
}

/** Every living unit whose collision circle touches a circle and that `accept` holds for. */
export function livingInCircle(game: GameServer, x: number, y: number, radius: number, accept: (unit: LivingEntity) => boolean): LivingEntity[] {
    const found: LivingEntity[] = [];
    const consider = (ent: Entity | null | undefined) => {
        if (!Entity.exists(ent) || !LivingEntity.isLive(ent) || !ent.isPhysical) return;
        if (ent.isChild || ent.deletionAnimation || ent.healthData.values.health <= 0.0001) return;
        if (accept(ent) && isEntityInCircleArea(x, y, radius, ent)) found.push(ent);
    };
    const { entities } = game;
    try {
        const nearby = entities.collisionManager.retrieve(x, y, radius, radius);
        for (let i = 0, last = Math.min(nearby.maxWord, entities.lastId >>> 5); i <= last; i++) {
            for (let chunk = nearby.data[i]; chunk; chunk &= chunk - 1) consider(entities.inner[(i << 5) + 31 - Math.clz32(chunk & -chunk)]);
        }
    } catch {
        // The grid only answers during a tick; unit tests also ask outside of one
        found.length = 0;
        for (let id = 0; id <= entities.lastId; id++) consider(entities.inner[id]);
    }
    return found;
}
