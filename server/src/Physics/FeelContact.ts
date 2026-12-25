/**
 * Adapted from gardn's on_collide and collision_velocity (Server/Process/{Collision,Motion}.cc).
 * https://github.com/trigonal-bacon/gardn/tree/09070c97167168e4eac15a05db5db49572c366b7
 * MIT (see NOTICE). Copyright (c) 2026 trigonal-bacon
 */
import { EntityTags } from "../Const/Enums";
import type ObjectEntity from "../Entity/Object";

/** Replace just the pair of diep knockbacks; the manager still settles damage once. */
export function feelContact(a: ObjectEntity, b: ObjectEntity): boolean {
    const tankA = a.entityTags & EntityTags.isTank, tankB = b.entityTags & EntityTags.isTank;
    if (!(tankA || tankB)) return false;
    const other = tankA ? b : a;
    if (!(other.entityTags & (EntityTags.isTank | EntityTags.isShape)) && !other.isDummy()) return false;
    const moveA = a.physicsData.values.absorbtionFactor !== 0, moveB = b.physicsData.values.absorbtionFactor !== 0;
    if (!moveA && !moveB) return true;
    const p = a.positionData.values, q = b.positionData.values;
    const dx = p.x - q.x, dy = p.y - q.y, distance = Math.hypot(dx, dy);
    const nx = distance ? dx / distance : 1, ny = distance ? dy / distance : 0;
    const overlap = a.physicsData.values.size + b.physicsData.values.size - distance;
    const m1 = a.physicsData.values.size ** 2, m2 = b.physicsData.values.size ** 2, total = m1 + m2;
    if (total === 0 || overlap < 0) return true;
    if (a.relationsData.values.team !== b.relationsData.values.team) {
        const v = a.velocity, w = b.velocity;
        const s = (v.x - w.x) * nx + (v.y - w.y) * ny;
        if (s < 0) {
            const dv = s * -2 * m2 / total, dw = s * 2 * m1 / total;
            if (moveA) { v.x += nx * dv; v.y += ny * dv; }
            if (moveB) { w.x += nx * dw; w.y += ny * dw; }
        }
    }
    const partA = !moveA ? 0 : !moveB ? overlap : overlap * m2 / total;
    a.contactX += nx * partA;
    a.contactY += ny * partA;
    b.contactX -= nx * (overlap - partA);
    b.contactY -= ny * (overlap - partA);
    return true;
}
