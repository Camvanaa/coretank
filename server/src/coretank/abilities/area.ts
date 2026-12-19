import type ObjectEntity from "../../Entity/Object";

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
