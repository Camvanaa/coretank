import { EFFECT_BIT_BY_ID, MAX_WALL_CONTACTS, TetherKind, WEAPON_BY_ID, funnelPull, limitPush, linePull, stormPush, zoneMap, type WallOutline } from "../../../shared/src";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { tankMotion, TELEPORT_DISTANCE, TICK_MS } from "../../../shared/src/feel";
import { CameraFlags, ComponentBit, InputFlags, PhysicsFlags, PositionFlags } from "../protocol/constants";
import { ClientEntity, WorldState } from "../protocol/state";

const ARENA_PADDING = 200; // Exact WASM Func 55 ops 685 / 748

/**
 * 1:1 clean-room replica of diep.io WASM's `net_predict_movement` engine
 * (Func 982 ops 880..1019, Func 470, Func 980 ops 4326..4540, Func 55 ops 682..806):
 *
 * 1. Continuous closed-form exponential-friction integration every animation frame:
 *      dtTicks = dtMs / 40.0
 *      decay   = 0.9 ^ dtTicks
 *      integ   = (1 - decay) / 0.1
 *      accel   = camera.movementSpeed * dtTicks * (diagonal ? SQRT1_2 : 1)
 *      v      += dir * accel
 *      if |v| < 0.01 -> v = 0; else { pos += v * integ; v *= decay }
 * 2. Smooth reconciliation toward the 100ms server-interpolated position:
 *      blend = clamp(dtMs / 300.0, 0, 1)
 *      pos   = pos * (1 - blend) + interpPos * blend
 * 3. Arena boundary padding clamp: [arenaMin - 200, arenaMax + 200]
 *
 * CoreTank adds a solid-wall push-out after these steps, matching the server.
 */
export class PlayerPredictor {
    public enabled = true;
    public active = false;
    public x = 0;
    public y = 0;
    public vx = 0;
    public vy = 0;

    private trackedKey = 0;
    private readonly force = { x: 0, y: 0 };

    public reset(): void {
        this.active = false;
        this.trackedKey = 0;
        this.vx = 0;
        this.vy = 0;
    }

    public step(
        state: WorldState,
        player: ClientEntity | null,
        inputFlags: number,
        _pingMs: number,
        now: number,
        dtSec: number,
        analogMove?: { readonly x: number; readonly y: number }
    ): boolean {
        const cam = state.camera;
        const feel = state.serverGamemode === "sandbox" ? state.sandboxState?.feel ?? "diep" : "diep";
        if (
            feel === "florr" ||
            !this.enabled ||
            !player ||
            !cam ||
            cam.movementSpeed <= 0.01 ||
            player.opacity <= 0.01 ||
            (cam.cameraFlags & CameraFlags.usesCameraCoords) !== 0
        ) {
            this.active = false;
            this.trackedKey = 0;
            return false;
        }

        const interpX = player.evalX(now);
        const interpY = player.evalY(now);

        // First frame tracking this player entity -> initialize cleanly at interpolated position
        if (!this.active || this.trackedKey !== player.key) {
            this.active = true;
            this.trackedKey = player.key;
            this.x = interpX;
            this.y = interpY;
            this.vx = 0;
            this.vy = 0;
            return true;
        }

        // Guard against teleports / respawn jumps (> 400 world units)
        const dxJump = interpX - this.x;
        const dyJump = interpY - this.y;
        if (player.history?.cut || dxJump * dxJump + dyJump * dyJump > TELEPORT_DISTANCE * TELEPORT_DISTANCE) {
            this.x = interpX;
            this.y = interpY;
            this.vx = 0;
            this.vy = 0;
            return true;
        }

        const fromX = this.x;
        const fromY = this.y;
        const dtMs = Math.min(1000.0, Math.max(0.0, dtSec * 1000.0));
        const dtTicks = dtMs / TICK_MS;
        const motion = tankMotion(feel);
        const forceTicks = dtTicks * motion.gain;

        // 1. WASD acceleration (Func 982 ops 880..961), suppressed when locked down or levitating
        const moveBlocked =
            (state.selfEffectMask & (EFFECT_BIT_BY_ID.lockdown | EFFECT_BIT_BY_ID.levitate)) !== 0;
        if (!moveBlocked) {
            const up = (inputFlags & InputFlags.up) !== 0 ? 1 : 0;
            const left = (inputFlags & InputFlags.left) !== 0 ? 1 : 0;
            const down = (inputFlags & InputFlags.down) !== 0 ? 1 : 0;
            const right = (inputFlags & InputFlags.right) !== 0 ? 1 : 0;

            const accel = cam.movementSpeed * forceTicks;
            if (analogMove) {
                this.vx += analogMove.x * accel;
                this.vy += analogMove.y * accel;
            } else {
                // Official diep.io diagonal scaling: if net horizontal & vertical inputs are both active.
                const directionScale = (up ^ down) !== 0 && (left ^ right) !== 0 ? Math.SQRT1_2 : 1;
                this.vx += (right - left) * accel * directionScale;
                this.vy += (down - up) * accel * directionScale;
            }
        }

        // The pull of a Snarevine, as the server adds it (server/src/expedition/FieldsMobs.ts)
        for (const { kind, sourceKey, targetKey } of state.tethers) {
            const vine = kind === TetherKind.Vine && targetKey === player.key ? state.entities.get(sourceKey) : undefined;
            if (!vine) continue;
            const dx = vine.x - this.x, dy = vine.y - this.y, distance = Math.hypot(dx, dy) || 1;
            const pull = EXPEDITION.snarevine.pull * cam.movementSpeed * player.absorbtionFactor * forceTicks;
            this.vx += dx / distance * pull;
            this.vy += dy / distance * pull;
        }

        // The storms and funnels of the Wastes, as the server adds them (server/src/expedition/WastesMobs.ts)
        let pushX = 0, pushY = 0;
        for (const e of state.entityList) {
            const storm = e.name.startsWith("mob:sandstorm:");
            if (!storm && !e.name.startsWith("mob:antlion:") || e.health <= 0) continue;
            const push = (storm ? stormPush : funnelPull)(this.x - e.x, this.y - e.y, this.force);
            if (push) { pushX += push.x; pushY += push.y; }
        }
        if ((pushX || pushY) && !zoneMap(state.serverGamemode).inShortcut(this.x, this.y)) {
            this.force.x = pushX;
            this.force.y = pushY;
            const push = limitPush(this.force, this.force), drive = cam.movementSpeed * player.absorbtionFactor * forceTicks;
            this.vx += push.x * drive;
            this.vy += push.y * drive;
        }

        // The line of a Harpoon, likewise (server/src/Entity/Tank/Projectile/Harpoon.ts)
        const hook = WEAPON_BY_ID.harpoon.hook!;
        for (const { kind, sourceKey, targetKey } of state.tethers) {
            const pulled = kind === TetherKind.HarpoonPull && targetKey === player.key;
            const other = pulled ? state.entities.get(sourceKey)
                : kind === TetherKind.HarpoonHaul && sourceKey === player.key ? state.entities.get(targetKey) : undefined;
            if (!other) continue;
            const dx = other.x - this.x, dy = other.y - this.y, distance = Math.hypot(dx, dy) || 1;
            const strength = cam.movementSpeed * (pulled ? hook.tank * player.absorbtionFactor : hook.self);
            const speed = (this.vx * dx + this.vy * dy) / distance;
            const pull = linePull(distance - player.size - other.size - hook.gap, speed / motion.gain, strength) * forceTicks;
            this.vx += dx / distance * pull;
            this.vy += dy / distance * pull;
        }

        // 2. Closed-form exponential friction integration (Func 982 ops 968..980 + Func 470)
        const decay = Math.pow(motion.decay, dtTicks);
        const integ = (1.0 - decay) / motion.friction;

        if (Math.abs(this.vx) < 0.01) {
            this.vx = 0;
        } else {
            this.x += this.vx * integ;
            this.vx *= decay;
        }

        if (Math.abs(this.vy) < 0.01) {
            this.vy = 0;
        } else {
            this.y += this.vy * integ;
            this.vy *= decay;
        }

        // Resolve the actual travel before blending: the interpolated position can be on the near side of a fast chord.
        const gates = state.zone?.closed ? zoneMap(state.serverGamemode).domeGrid : undefined;
        if (gates) this.resolveGate(gates, fromX, fromY);
        const movedX = this.x, movedY = this.y;

        // 3. Smooth reconciliation toward 100ms server-interpolated position (Func 980 ops 4326..4540)
        const blend = Math.min(1.0, Math.max(0.0, dtMs / 300.0));
        this.x = this.x * (1.0 - blend) + interpX * blend;
        this.y = this.y * (1.0 - blend) + interpY * blend;
        if (gates) this.resolveGate(gates, movedX, movedY);
        if (feel === "florrPredicted") this.resolveBodies(state, player, now);

        // 4. Arena boundary margin clamp (Func 55 ops 682..806)
        const arena = state.arena;
        if (arena) {
            const minX = arena.leftX - ARENA_PADDING;
            const maxX = arena.rightX + ARENA_PADDING;
            const minY = arena.topY - ARENA_PADDING;
            const maxY = arena.bottomY + ARENA_PADDING;
            if (this.x < minX) {
                this.x = minX;
                if (this.vx < 0) this.vx = 0;
            } else if (this.x > maxX) {
                this.x = maxX;
                if (this.vx > 0) this.vx = 0;
            }
            if (this.y < minY) {
                this.y = minY;
                if (this.vy < 0) this.vy = 0;
            } else if (this.y > maxY) {
                this.y = maxY;
                if (this.vy > 0) this.vy = 0;
            }
        }

        // 5. Solid walls (not in diep): the server stops the tank flush against them
        // (server/src/Physics/SolidWalls.ts), so the prediction must stop there too.
        if ((player.posFlags & PositionFlags.canMoveThroughWalls) === 0 && player.size > 0) {
            if (state.serverGamemode.startsWith("expedition/")) this.resolveOutline(zoneMap(state.serverGamemode).shores, player.size, fromX, fromY);
            this.resolveWalls(state, player.size, fromX, fromY);
        }

        return true;
    }

    private resolveGate(grid: import("../../../shared/src/domes").DomeGrid, fromX: number, fromY: number) {
        const hit = grid.gateContact(fromX, fromY, this.x, this.y);
        if (!hit) return;
        this.x = hit.x;
        this.y = hit.y;
        const inward = Math.min(0, this.vx * hit.nx + this.vy * hit.ny);
        this.vx -= inward * hit.nx;
        this.vy -= inward * hit.ny;
    }

    /** Other tanks and dummies where they are drawn: florr's contact leaves no overlap (server/src/Physics/FeelContact.ts). */
    private resolveBodies(state: WorldState, player: ClientEntity, now: number): void {
        const body = ComponentBit.Name | ComponentBit.Physics | ComponentBit.Health;
        for (const e of state.entityList) {
            if (e === player || (e.mask & body) !== body || e.health <= 0) continue;
            const dx = this.x - e.evalX(now), dy = this.y - e.evalY(now), distance = Math.hypot(dx, dy);
            const depth = player.size + e.size - distance;
            if (depth <= 0 || distance === 0) continue;
            const nx = dx / distance, ny = dy / distance;
            this.x += nx * depth;
            this.y += ny * depth;
            const inward = Math.min(0, this.vx * nx + this.vy * ny);
            this.vx -= inward * nx;
            this.vy -= inward * ny;
        }
    }

    /** An Expedition map's walls and water, with the same steps as the server. */
    private resolveOutline(walls: WallOutline, radius: number, fromX: number, fromY: number): void {
        for (let i = 0; i < MAX_WALL_CONTACTS; i++) {
            const contact = walls.contact(this.x, this.y, radius, fromX, fromY);
            if (!contact) return;
            const { nx, ny } = contact;
            this.x = contact.x;
            this.y = contact.y;
            const inward = Math.min(0, this.vx * nx + this.vy * ny);
            this.vx -= inward * nx;
            this.vy -= inward * ny;
            if (contact.depth === 0) return;
        }
    }

    /** Push the predicted circle out of each axis-aligned wall and drop the velocity into it. */
    private resolveWalls(state: WorldState, radius: number, fromX: number, fromY: number): void {
        for (const wall of state.entityList) {
            if (wall.sides !== 2 || (wall.physFlags & PhysicsFlags.isSolidWall) === 0) continue;
            const halfX = wall.size / 2;
            const halfY = wall.width / 2;
            const localX = this.x - wall.x;
            const localY = this.y - wall.y;
            const dx = localX - Math.min(halfX, Math.max(-halfX, localX));
            const dy = localY - Math.min(halfY, Math.max(-halfY, localY));
            const distanceSq = dx * dx + dy * dy;
            if (distanceSq >= radius * radius) continue;

            let nx: number, ny: number, depth: number;
            if (distanceSq > 0) {
                const distance = Math.sqrt(distanceSq);
                nx = dx / distance;
                ny = dy / distance;
                depth = radius - distance;
            } else {
                // Centre inside: leave through the face it came in by, else the nearest face.
                const startX = fromX - wall.x;
                const startY = fromY - wall.y;
                const outX = Math.abs(startX) > halfX;
                const outY = Math.abs(startY) > halfY;
                const exitX = outX !== outY ? outX : halfX - Math.abs(localX) <= halfY - Math.abs(localY);
                if (exitX) {
                    nx = Math.sign(outX ? startX : localX) || 1;
                    ny = 0;
                    depth = radius + halfX - nx * localX;
                } else {
                    nx = 0;
                    ny = Math.sign(outY ? startY : localY) || 1;
                    depth = radius + halfY - ny * localY;
                }
            }
            this.x += nx * depth;
            this.y += ny * depth;
            const inward = Math.min(0, this.vx * nx + this.vy * ny);
            this.vx -= inward * nx;
            this.vy -= inward * ny;
        }
    }
}
