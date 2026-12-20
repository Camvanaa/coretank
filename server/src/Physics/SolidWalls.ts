import { PhysicsFlags, PositionFlags } from "../Const/Enums";
import type ObjectEntity from "../Entity/Object";
import { constrain } from "../util";

// Count a resting contact even after roundoff in (wall edge + radius) - wall edge.
const CONTACT_EPSILON = 1e-7;

export function canHitWalls(entity: ObjectEntity): boolean {
    const phys = entity.physicsData.values;
    return entity.isPhysical && !entity.deletionAnimation && phys.size > 0 && phys.sides !== 0 && phys.sides !== 2 &&
        !(phys.flags & PhysicsFlags.isBase) && !(entity.positionData.values.flags & PositionFlags.canMoveThroughWalls);
}

function wallContact(wall: ObjectEntity, radius: number, x: number, y: number, fromX: number, fromY: number) {
    const center = wall.positionData.values;
    const halfX = wall.physicsData.values.size / 2;
    const halfY = wall.physicsData.values.width / 2;
    const localX = x - center.x;
    const localY = y - center.y;
    const dx = localX - constrain(localX, -halfX, halfX);
    const dy = localY - constrain(localY, -halfY, halfY);
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq > (radius + CONTACT_EPSILON) ** 2) return null;
    if (distanceSq > 0) {
        const distance = Math.sqrt(distanceSq);
        return { nx: dx / distance, ny: dy / distance, depth: Math.max(0, radius - distance) };
    }

    // Centre inside: the last slab entered determines the entry face. With no
    // outside point (e.g. spawned in a wall), use the shortest way out instead.
    const startX = fromX - center.x;
    const startY = fromY - center.y;
    const tx = Math.abs(startX) > halfX ? (Math.abs(startX) - halfX) / Math.abs(x - fromX) : -1;
    const ty = Math.abs(startY) > halfY ? (Math.abs(startY) - halfY) / Math.abs(y - fromY) : -1;
    const exitX = tx >= 0 || ty >= 0 ? tx >= ty : halfX - Math.abs(localX) <= halfY - Math.abs(localY);
    if (exitX) {
        const nx = Math.sign(tx >= 0 ? startX : localX) || 1;
        return { nx, ny: 0, depth: radius + halfX - nx * localX };
    }
    const ny = Math.sign(ty >= 0 ? startY : localY) || 1;
    return { nx: 0, ny, depth: radius + halfY - ny * localY };
}

/** Check each radius of travel against the static walls in the current grid cells. */
export function resolveSolidWalls(entity: ObjectEntity, fromX: number, fromY: number, sweep: boolean): boolean {
    if (entity.hash === 0 || !canHitWalls(entity)) return false;
    const { collisionManager, inner } = entity.game.entities;
    const radius = entity.physicsData.values.size;
    const pos = entity.positionData.values;
    let remainingX = pos.x - fromX;
    let remainingY = pos.y - fromY;
    if (!Number.isFinite(remainingX) || !Number.isFinite(remainingY)) return false;
    let x = fromX;
    let y = fromY;
    let touched = false;
    do {
        const prevX = x;
        const prevY = y;
        const distance = sweep ? Math.hypot(remainingX, remainingY) : 0;
        const fraction = distance > radius ? radius / distance : 1;
        x += remainingX * fraction;
        y += remainingY * fraction;
        remainingX *= 1 - fraction;
        remainingY *= 1 - fraction;
        const nearby = collisionManager.retrieve(x, y, radius, radius);
        for (let w = 0; w < nearby.touchedCount; ++w) {
            const word = nearby.touchedWords[w];
            for (let bits = nearby.data[word]; bits; bits &= bits - 1) {
                const id = (word << 5) + 31 - Math.clz32(bits & -bits);
                const wall = inner[id] as ObjectEntity;
                if (!(wall.physicsData.values.flags & PhysicsFlags.isSolidWall) || wall.deletionAnimation) continue;
                if (entity.hasCustomCollision && !entity.shouldCollideWith(wall)) continue;
                const contact = wallContact(wall, radius, x, y, prevX, prevY);
                if (!contact) continue;

                touched = true;
                const { nx, ny, depth } = contact;
                x += nx * depth;
                y += ny * depth;
                entity.onSolidWallContact(wall);
                if (entity.deletionAnimation) {
                    entity.positionData.x = x;
                    entity.positionData.y = y;
                    return true;
                }

                // Slide both the remaining travel this tick and the next tick's velocity.
                const inward = Math.min(0, remainingX * nx + remainingY * ny);
                remainingX -= inward * nx;
                remainingY -= inward * ny;
                const velocity = entity.velocity;
                const normalSpeed = Math.min(0, velocity.x * nx + velocity.y * ny);
                velocity.x -= normalSpeed * nx;
                velocity.y -= normalSpeed * ny;
            }
        }
        if (fraction === 1 || (remainingX === 0 && remainingY === 0)) break;

        // Never subdivide an arbitrarily long tail beyond the map. The entity
        // tick handles arena limits (some projectiles are allowed to escape).
        const bounds = entity.game.arena.arenaData.values;
        if ((x + radius < bounds.leftX && remainingX <= 0) || (x - radius > bounds.rightX && remainingX >= 0) ||
            (y + radius < bounds.topY && remainingY <= 0) || (y - radius > bounds.bottomY && remainingY >= 0)) {
            x += remainingX;
            y += remainingY;
            break;
        }
    } while (true);
    if (touched) {
        entity.positionData.x = x;
        entity.positionData.y = y;
    }
    return touched;
}
