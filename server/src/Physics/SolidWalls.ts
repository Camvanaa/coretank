import { EntityTags, PhysicsFlags, PositionFlags } from "../Const/Enums";
import type ObjectEntity from "../Entity/Object";
import type TankBody from "../Entity/Tank/TankBody";
import type GameServer from "../Game";
import type { Entity } from "../Native/Entity";
import { constrain } from "../util";
import { dashPace } from "../../../shared/src/dash";
import { EXPEDITION, mobWallRadius } from "../../../shared/src/catalog/expedition";
import { MAX_WALL_CONTACTS, wayToBox, type WallOutline } from "../../../shared/src/wallOutline";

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

/** The moving or temporary part of a zone's terrain, including only fully formed ice. */
export function solidContact(game: GameServer, x: number, y: number, radius: number) {
    for (const wall of game.entities.solidWalls) {
        if (!wall.hash || !(wall.physicsData.values.flags & PhysicsFlags.isSolidWall)) continue;
        const contact = wallContact(wall,radius,x,y,x,y);
        if (contact) return contact;
    }
    return null;
}

/** Visit every shortcut tile crossed by a step, even when both endpoints are outside it. */
export function crossesShortcut({ arena }: GameServer, x: number, y: number, bx: number, by: number) {
    if (arena.shortcutAt(x, y) || arena.shortcutAt(bx, by)) return true;
    if (arena.mobWalls === arena.shores) return false;
    const { leftX, topY, rightX, bottomY } = arena.arenaData.values, size = EXPEDITION.cellSize;
    const cols = (rightX - leftX) / size, rows = (bottomY - topY) / size;
    const dx = bx - x, dy = by - y, sx = Math.sign(dx), sy = Math.sign(dy);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    // A returning shot may start far beyond the arena. Enter the grid at its first boundary.
    let entry = 0;
    if (x < leftX || x > rightX) {
        if (x < leftX ? dx <= 0 : dx >= 0) return false;
        entry = ((x < leftX ? leftX : rightX) - x) / dx;
    }
    if (y < topY || y > bottomY) {
        if (y < topY ? dy <= 0 : dy >= 0) return false;
        const ty = ((y < topY ? topY : bottomY) - y) / dy;
        if (ty > entry) entry = ty;
    }
    if (entry > 1) return false;
    let col = Math.floor((x + dx * entry - leftX) / size), row = Math.floor((y + dy * entry - topY) / size);
    if (entry && arena.shortcutAt(leftX + (col + .5) * size, topY + (row + .5) * size)) return true;
    const endCol = Math.floor((bx - leftX) / size), endRow = Math.floor((by - topY) / size);
    while (col !== endCol || row !== endRow) {
        if (col < 0 && sx <= 0 || col >= cols && sx >= 0 || row < 0 && sy <= 0 || row >= rows && sy >= 0) break;
        const tx = col === endCol ? Infinity : (leftX + (col + (sx > 0 ? 1 : 0)) * size - x) / dx;
        const ty = row === endRow ? Infinity : (topY + (row + (sy > 0 ? 1 : 0)) * size - y) / dy;
        if (tx <= ty) col += sx;
        if (ty <= tx) row += sy;
        if (arena.shortcutAt(leftX + (col + .5) * size, topY + (row + .5) * size)) return true;
    }
    return false;
}

/** Pay four times as much time inside terrain. Split on every entry and exit so thin walls also count. */
export function drillFraction(game: GameServer, x: number, y: number, dx: number, dy: number): number {
    const map = game.arena.walls, cuts: number[] = [1];
    map?.appendCrossings(x, y, dx, dy, cuts);
    for (const wall of game.entities.solidWalls) {
        if (!wall.hash || !(wall.physicsData.values.flags & PhysicsFlags.isSolidWall)) continue;
        const p = wall.positionData.values, { size, width } = wall.physicsData.values;
        const enter = wayToBox(p.x, p.y, size, width, x, y, x + dx, y + dy);
        if (enter < 1) cuts.push(enter, 1 - wayToBox(p.x, p.y, size, width, x + dx, y + dy, x, y));
    }
    let from = 0, time = 1;
    for (const to of cuts.sort((a, b) => a - b)) {
        if (to <= from) continue;
        const mid = (from + to) / 2, mx = x + mid * dx, my = y + mid * dy;
        const cost = map?.isWall(mx, my) || solidContact(game, mx, my, 0) ? 4 : 1;
        if ((to - from) * cost >= time) return from + time / cost;
        time -= (to - from) * cost;
        from = to;
    }
    return 1;
}

/** The part of the way between two points, from 0 to 1, that is open: up to the first wall. */
export function freeWay(game: GameServer, ax: number, ay: number, bx: number, by: number): number {
    let free = game.arena.walls?.freeWay(ax, ay, bx, by) ?? 1;
    if (free <= 0) return 0;
    if (game.arena.domeGrid) {
        free = Math.min(free, game.arena.domeGrid.freeWay(ax, ay, bx, by));
        if (free <= 0) return 0;
    }
    const { solidWalls, collisionManager } = game.entities;
    if (solidWalls.length > 0 && (!collisionManager.isActive?.() || collisionManager.mayHitWall(ax, ay, bx, by, 0))) {
        for (let i = 0; i < solidWalls.length; ++i) {
            const wall = solidWalls[i];
            if (!wall.hash || !(wall.physicsData.values.flags & PhysicsFlags.isSolidWall)) continue;
            const { x, y } = wall.positionData.values, { size, width } = wall.physicsData.values;
            free = Math.min(free, wayToBox(x, y, size, width, ax, ay, bx, by));
            if (free <= 0) return 0;
        }
    }
    return free;
}

/** Whether a wall is in the way between two points in the open. */
export function wallsBetween(game: GameServer, ax: number, ay: number, bx: number, by: number): boolean {
    if ((game.arena.walls?.freeWay(ax, ay, bx, by) ?? 1) < 1) return true;
    if (game.arena.domeGrid && game.arena.domeGrid.freeWay(ax, ay, bx, by) < 1) return true;
    const { solidWalls, collisionManager } = game.entities;
    if (solidWalls.length > 0 && (!collisionManager.isActive?.() || collisionManager.mayHitWall(ax, ay, bx, by, 0))) {
        for (let i = 0; i < solidWalls.length; ++i) {
            const wall = solidWalls[i];
            if (!wall.hash || !(wall.physicsData.values.flags & PhysicsFlags.isSolidWall)) continue;
            const { x, y } = wall.positionData.values, { size, width } = wall.physicsData.values;
            if (wayToBox(x, y, size, width, ax, ay, bx, by) < 1) return true;
        }
    }
    return false;
}

/** Check each radius of travel against the arena's wall outline and the wall entities in the current grid cells. */
export function resolveSolidWalls(entity: ObjectEntity, fromX: number, fromY: number, sweep: boolean): boolean {
    if (entity.hash === 0 || !canHitWalls(entity)) return false;
    const { collisionManager, hasSolidWalls } = entity.game.entities;
    const radius = entity.physicsData.values.size;
    const isMobBody = !!(entity.entityTags & EntityTags.isMob) && !entity.isProjectile();
    const wallRadius = isMobBody ? mobWallRadius(radius) : radius;
    const pos = entity.positionData.values;
    const { arena } = entity.game;
    const grid = arena.domeGrid;
    const nearby = grid && (grid.near(fromX, fromY) || Math.abs(pos.x-fromX)+radius > grid.size || Math.abs(pos.y-fromY)+radius > grid.size);
    if (nearby && entity.isProjectile()) {
        const t = grid.freeWay(fromX, fromY, pos.x, pos.y, radius+CONTACT_EPSILON);
        if (t < 1) {
            entity.positionData.x = fromX + (pos.x-fromX)*t;
            entity.positionData.y = fromY + (pos.y-fromY)*t;
            (entity as { domeStopped?: boolean }).domeStopped = true;
            entity.destroy(false); // no ricochet, return leg, blast or secondary fire
            return true;
        }
    }
    const mob = !!nearby && isMobBody;
    const gate = !!nearby && sweep && !!(entity.entityTags & EntityTags.isTank) && arena.closedGate(entity as TankBody);
    const map = !entity.stopsAtWater() ? arena.walls : entity.entersShortcuts() ? arena.shores :
        entity.staysInWater() ? arena.banks : arena.mobWalls;
    const outline = map && (!entity.hasCustomCollision || entity.collidesWithOutline()) &&
        map.mayTouch(Math.min(fromX, pos.x) - wallRadius, Math.min(fromY, pos.y) - wallRadius,
            Math.max(fromX, pos.x) + wallRadius, Math.max(fromY, pos.y) + wallRadius) ? map : null;
    if (!gate && !mob && !outline && (!hasSolidWalls || !collisionManager.mayHitWall(fromX, fromY, pos.x, pos.y, wallRadius))) return false;
    return resolveContacts(entity, fromX, fromY, sweep, outline, hasSolidWalls, mob, gate, undefined, wallRadius);
}

/** Project a trail against the same terrain as the hull, without changing the hull or firing contact hooks. */
export function dashEndpoint(tank: TankBody, velocity: { x: number; y: number }, ticks: number) {
    const { arena, entities } = tank.game, { x, y } = tank.positionData.values;
    const end = { x, y }, gate = !!arena.domeGrid && arena.closedGate(tank);
    const bounds = arena.arenaData.values, pad = arena.ARENA_PADDING;
    for (let i = 0; i < ticks; i++) {
        const { x, y } = end;
        const pace = dashPace(i, ticks);
        end.x += velocity.x * pace;
        end.y += velocity.y * pace;
        if (canHitWalls(tank) && (arena.shores || entities.hasSolidWalls || gate)) {
            resolveContacts(tank, x, y, true, arena.shores, entities.hasSolidWalls, false, gate, end);
        }
        end.x = constrain(end.x, bounds.leftX - pad, bounds.rightX + pad);
        end.y = constrain(end.y, bounds.topY - pad, bounds.bottomY + pad);
    }
    return end;
}

/** Only create the contact handler and subdivide travel when there is nearby terrain. */
function resolveContacts(entity: ObjectEntity, fromX: number, fromY: number, sweep: boolean, outline: WallOutline | null, hasSolidWalls: boolean, mob: boolean, gate: boolean, preview?: { x: number; y: number }, wallRadius = entity.physicsData.values.size) {
    const { collisionManager, inner } = entity.game.entities;
    const radius = entity.physicsData.values.size;
    const pos = preview ?? entity.positionData.values;
    const { arena } = entity.game;
    let remainingX = pos.x - fromX;
    let remainingY = pos.y - fromY;
    if (!Number.isFinite(remainingX) || !Number.isFinite(remainingY)) return false;
    let x = fromX;
    let y = fromY;
    let touched = false;
    /** Slides along a wall; false once the contact has destroyed the entity. */
    const touch = (nx: number, ny: number, wallTeam: Entity | null) => {
        touched = true;
        if (!preview) {
            // A program can release a payload or blink to the impact during this callback.
            if (entity.isProgramShot) {
                entity.positionData.x = x;
                entity.positionData.y = y;
            }
            entity.onSolidWallContact(wallTeam, nx, ny);
        }
        if (entity.deletionAnimation) {
            entity.positionData.x = x;
            entity.positionData.y = y;
            return false;
        }

        // Slide or bounce both the remaining travel this tick and the next tick's velocity.
        const turned = 1 + entity.elasticity;
        const inward = turned * Math.min(0, remainingX * nx + remainingY * ny);
        remainingX -= inward * nx;
        remainingY -= inward * ny;
        if (preview) return true;
        entity.cancelInwardVelocity(nx, ny, entity.elasticity);
        return true;
    };
    do {
        const prevX = x;
        const prevY = y;
        const distance = sweep ? Math.hypot(remainingX, remainingY) : 0;
        const fraction = distance > wallRadius ? wallRadius / distance : 1;
        x += remainingX * fraction;
        y += remainingY * fraction;
        remainingX *= 1 - fraction;
        remainingY *= 1 - fraction;
        for (let i = 0; outline && i < MAX_WALL_CONTACTS; ++i) {
            const contact = outline.contact(x, y, wallRadius, prevX, prevY);
            if (!contact) break;
            x = contact.x;
            y = contact.y;
            if (!touch(contact.nx, contact.ny, arena)) return true;
            if (contact.depth === 0) break;
        }
        const nearby = hasSolidWalls ? collisionManager.retrieve(x, y, wallRadius, wallRadius) : null;
        for (let w = 0; nearby && w < nearby.touchedCount; ++w) {
            const word = nearby.touchedWords[w];
            for (let bits = nearby.data[word]; bits; bits &= bits - 1) {
                const id = (word << 5) + 31 - Math.clz32(bits & -bits);
                const wall = inner[id] as ObjectEntity;
                if (!(wall.physicsData.values.flags & PhysicsFlags.isSolidWall) || wall.deletionAnimation) continue;
                if (entity.hasCustomCollision && !entity.shouldCollideWith(wall)) continue;
                const contact = wallContact(wall, wallRadius, x, y, prevX, prevY);
                if (!contact) continue;

                const { nx, ny, depth } = contact;
                x += nx * depth;
                y += ny * depth;
                if (!touch(nx, ny, wall.relationsData.values.team)) return true;
            }
        }
        if (gate) {
            const contact = arena.domeGrid!.gateContact(prevX, prevY, x, y);
            if (contact) {
                x = contact.x;
                y = contact.y;
                if (!touch(contact.nx, contact.ny, arena)) return true;
            }
        }
        if (mob) {
            const dome = arena.domeGrid!.at(x, y, radius + CONTACT_EPSILON);
            if (dome) {
                const dx = x-dome.x, dy = y-dome.y, dist = Math.hypot(dx, dy);
                const nx = dist ? dx/dist : 1, ny = dist ? dy/dist : 0;
                x = dome.x + nx*(dome.radius+radius);
                y = dome.y + ny*(dome.radius+radius);
                if (!touch(nx, ny, arena)) return true;
            }
        }
        if (fraction === 1 || (remainingX === 0 && remainingY === 0)) break;

        // Never subdivide an arbitrarily long tail beyond the map. The entity
        // tick handles arena limits (some projectiles are allowed to escape).
        const bounds = arena.arenaData.values;
        if ((x + wallRadius < bounds.leftX && remainingX <= 0) || (x - wallRadius > bounds.rightX && remainingX >= 0) ||
            (y + wallRadius < bounds.topY && remainingY <= 0) || (y - wallRadius > bounds.bottomY && remainingY >= 0)) {
            x += remainingX;
            y += remainingY;
            break;
        }
    } while (true);
    if (touched) {
        const result = preview ?? entity.positionData;
        result.x = x;
        result.y = y;
    }
    return touched;
}
