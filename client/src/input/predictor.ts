import { AbilityActiveFlags, AbilityActivePhase, CORE_BY_ID, DASH_COOLDOWN_MS, EFFECT_BIT_BY_ID, MAX_WALL_CONTACTS, TetherKind, WEAPON_BY_ID, dashExitScale, dashPace, dashVelocity, dashWay, funnelPull, limitPush, linePull, magnetPull, movementAngle, sinkPull, stormPush, zoneMap, type WallOutline } from "../../../shared/src";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { account } from "../account";
import { ELEMENT_STATUS_FROZEN } from "../elements/state";
import { CameraFlags, InputFlags, PhysicsFlags, PositionFlags } from "../protocol/constants";
import { ClientEntity, WorldState, isSpiralRoom } from "../protocol/state";

const ARENA_PADDING = 200; // Exact WASM Func 55 ops 685 / 748
/** Time constant of the pull towards the server's position, as in diep.io. */
const BLEND_MS = 300;
/** After a dash the own position is ahead by a round trip. It falls back over this time, slowly at first. */
const SETTLE_MS = 900, SETTLE_BLEND_MS = 1500;
/** A dash that ended further than this from where the server saw it was predicted wrongly. */
const SETTLE_ERROR = 40;
/** The server's picture moves on for this long after an update, as in protocol/state.ts. */
const INTERP_MS = 100;
/** How long the server may take beyond a round trip to confirm a dash. */
const CONFIRM_MS = 400;
/** A step this long of the server's picture is a teleport, unless the tank was already that fast. */
const TELEPORT = 400;
/** What the client does not predict, such as recoil, leaves the own tank at most this far behind the server's picture of it. */
const LEASH = 120;
/** The camera stays behind by this share of a dash, and catches up with this time constant. */
const TRAIL_SHARE = 0.5, TRAIL_MS = 120;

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
    private dashHeld = false;
    private abilityHeld = false;
    /** `x`, `y`: the mean per tick. */
    private dash?: { x: number; y: number; ticks: number; left: number; kit?: boolean };
    private pending?: { before: WorldState["dash"]; local: WorldState["dash"]; deadline: number; tick: number };
    private kitDashAb: WorldState["ability"] = null;
    private kitDashUntil = 0;
    private reconcileAt = 0;
    private settleAt = 0;
    /** Where the prediction was since the dash began. */
    private path: { at: number; x: number; y: number }[] = [];
    /** Monotonic elapsed clock and short predicted-velocity history for delayed server reconciliation. */
    private clockMs = 0;
    private velHistory: { at: number; vx: number; vy: number }[] = [];
    /** The server's picture of the tank in the last frame, and its speed per millisecond. */
    private seen?: { x: number; y: number; speed: number };
    /** How far the camera is behind the tank. */
    public trailX = 0;
    public trailY = 0;

    public reset(): void {
        this.active = false;
        this.trackedKey = 0;
        this.vx = 0;
        this.vy = 0;
        this.dashHeld = false;
        this.abilityHeld = false;
        this.dash = this.pending = this.seen = undefined;
        this.kitDashAb = null;
        this.kitDashUntil = 0;
        this.reconcileAt = this.settleAt = this.trailX = this.trailY = this.clockMs = 0;
        this.path = [];
        this.velHistory = [];
    }

    public arrive(player: ClientEntity, moving: boolean, dashHeld: boolean) {
        const { vx, vy } = this;
        this.reset();
        this.active = true;
        this.trackedKey = player.key;
        this.x = player.x;
        this.y = player.y;
        this.dashHeld = dashHeld;
        if (moving) {
            this.vx = vx;
            this.vy = vy;
        }
    }

    public step(
        state: WorldState,
        player: ClientEntity | null,
        inputFlags: number,
        pingMs: number,
        now: number,
        dtSec: number,
        analogMove?: { readonly x: number; readonly y: number }
    ): boolean {
        const cam = state.camera;
        if (
            !this.enabled ||
            !player ||
            !cam ||
            cam.movementSpeed <= 0.01 ||
            player.opacity <= 0.01 ||
            (cam.cameraFlags & CameraFlags.usesCameraCoords) !== 0
        ) {
            if (this.pending && state.dash === this.pending.local) state.dash = this.pending.before;
            state.dashPress = undefined;
            state.kitDashPress = undefined;
            this.reset();
            return false;
        }

        const interpX = player.evalX(now);
        const interpY = player.evalY(now);

        // First frame tracking this player entity -> initialize cleanly at interpolated position
        if (!this.active || this.trackedKey !== player.key) {
            this.reset();
            this.active = true;
            this.trackedKey = player.key;
            this.x = interpX;
            this.y = interpY;
            if (!state.dashPress && !state.kitDashPress && !(inputFlags & (InputFlags.dash | InputFlags.ability))) return true;
        }

        let dtMs = Math.min(1000.0, Math.max(0.0, dtSec * 1000.0));
        const elementFrozen =
            (state.elements.getStatusFlags(player.key) & ELEMENT_STATUS_FROZEN) !== 0 &&
            (state.selfEffectMask & EFFECT_BIT_BY_ID.phase) === 0;
        const moveBlocked = elementFrozen || (state.selfEffectMask & (EFFECT_BIT_BY_ID.lockdown | EFFECT_BIT_BY_ID.levitate)) !== 0;
        const held = !!(inputFlags & InputFlags.dash), press = state.dashPress;
        state.dashPress = undefined;
        const pressed = !!press || held && !this.dashHeld;
        this.dashHeld = held;
        if (this.pending) {
            const { before, local, tick, deadline } = this.pending;
            if (state.dash !== local) this.pending = undefined;
            else if (now >= deadline && (state.tick !== tick || now >= this.reconcileAt)) {
                // A denied press produces no DashState. Undo only our own unconfirmed charge.
                state.dash = before;
                if (this.dash) this.vx = this.vy = 0;
                this.dash = this.pending = undefined;
                this.reconcileAt = now;
            }
        }
        if (!state.dash && this.dash && !this.dash.kit) {
            this.dash = undefined;
            this.vx = this.vy = this.reconcileAt = 0;
        }
        const before = press?.before ?? state.dash;
        if (pressed && before?.charges && !this.dash && (player.health ?? 1) > 0 && !moveBlocked && !(state.selfEffectMask & (EFFECT_BIT_BY_ID.emp | EFFECT_BIT_BY_ID.silence))) {
            const move = press ? press.move : analogMove && (analogMove.x || analogMove.y) ? Math.atan2(analogMove.y, analogMove.x) : movementAngle(inputFlags);
            const aim = press?.aim ?? player.worldAngle ?? player.angle ?? 0;
            const velocity = dashVelocity(before.distance, before.ticks, before.pursuit, aim, move);
            this.dash = { ...velocity, ticks: before.ticks, left: before.ticks * 40 };
            this.path = [];
            this.velHistory = [];
            this.settleAt = 0;
            this.reconcileAt = now + this.dash.left + pingMs + 100;
            if (state.dash === before) {
                const local = state.sandboxState?.nocd ? before : { ...before, charges: before.charges - 1 };
                if (local !== before && before.charges === before.max) {
                    local.received = now;
                    local.nextMs = DASH_COOLDOWN_MS;
                }
                state.dash = local;
                this.pending = { before, local, tick: state.tick, deadline: now + pingMs + CONFIRM_MS };
            }
        }
        const abHeld = !!(inputFlags & InputFlags.ability), kitPress = state.kitDashPress;
        state.kitDashPress = undefined;
        const kitPressed = !!kitPress || (abHeld && !this.abilityHeld);
        this.abilityHeld = abHeld;
        const ab = state.ability;
        if (
            kitPressed &&
            !this.dash &&
            ab?.coreId === "mauler" &&
            (ab.charges > 0 || state.sandboxState?.nocd) &&
            ab.activePhase !== AbilityActivePhase.Active &&
            (ab.activeFlags & AbilityActiveFlags.Blocked) === 0 &&
            !(ab === this.kitDashAb && ab.charges <= 1 && !state.sandboxState?.nocd && now < this.kitDashUntil) &&
            (player.health ?? 1) > 0 &&
            !elementFrozen &&
            !(state.selfEffectMask & (EFFECT_BIT_BY_ID.emp | EFFECT_BIT_BY_ID.silence | EFFECT_BIT_BY_ID.levitate))
        ) {
            const move = kitPress ? kitPress.move : analogMove && (analogMove.x || analogMove.y) ? Math.atan2(analogMove.y, analogMove.x) : movementAngle(inputFlags);
            const angle = move !== undefined ? move : (kitPress?.aim ?? player.worldAngle ?? player.angle ?? 0);
            const p = CORE_BY_ID.mauler.activeSkill.params;
            const temper = account?.cores.find((u) => u.core === "mauler")?.temper ?? 0;
            const dist = temper >= 1 ? 560 : (p.dashDistance ?? 480);
            const ticks = Math.max(2, Math.round((p.dashDurationSec ?? 0.28) * 25));
            const mean = dist / ticks;
            this.dash = { x: Math.cos(angle) * mean, y: Math.sin(angle) * mean, ticks, left: ticks * 40, kit: true };
            this.path = [];
            this.velHistory = [];
            this.settleAt = 0;
            this.reconcileAt = now + this.dash.left + pingMs + 100;
            this.kitDashAb = ab;
            this.kitDashUntil = now + pingMs + CONFIRM_MS;
        }

        // Guard against teleports / respawn jumps. Falling behind a strong recoil is none: the leash below takes care of it.
        const dxJump = interpX - this.x;
        const dyJump = interpY - this.y;
        const prevSeen = this.seen, moved = prevSeen ? Math.hypot(interpX - prevSeen.x, interpY - prevSeen.y) : 0;
        const teleported = !this.reconcileAt && moved > TELEPORT && moved > 3 * prevSeen!.speed * dtMs;
        this.seen = { x: interpX, y: interpY, speed: dtMs > 0 ? Math.max(moved / dtMs, .8 * (prevSeen?.speed ?? 0)) : prevSeen?.speed ?? 0 };
        if (Math.hypot(dxJump, dyJump) > (teleported ? TELEPORT : 1200)) {
            this.seen.speed = 0;
            this.dash = undefined;
            this.velHistory = [];
            this.reconcileAt = this.trailX = this.trailY = 0;
            this.x = interpX;
            this.y = interpY;
            this.vx = 0;
            this.vy = 0;
            return true;
        }

        this.clockMs += dtMs;

        const caughtUp = Math.exp(-dtMs / TRAIL_MS);
        this.trailX *= caughtUp;
        this.trailY *= caughtUp;
        if (this.reconcileAt) this.path.push({ at: now, x: this.x, y: this.y });

        // Integrate only the part of this frame inside the six steps.
        if (this.dash) {
            dtMs = this.stepDash(state, player, cam.movementSpeed, dtMs);
            if (dtMs < 1e-6) return true;
        }

        const fromX = this.x;
        const fromY = this.y;
        const dtTicks = dtMs / 40.0;

        // 1. WASD acceleration (Func 982 ops 880..961), suppressed when locked down or levitating
        if (!moveBlocked) {
            const up = (inputFlags & InputFlags.up) !== 0 ? 1 : 0;
            const left = (inputFlags & InputFlags.left) !== 0 ? 1 : 0;
            const down = (inputFlags & InputFlags.down) !== 0 ? 1 : 0;
            const right = (inputFlags & InputFlags.right) !== 0 ? 1 : 0;

            const accel = cam.movementSpeed * dtTicks;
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
            const pull = EXPEDITION.snarevine.pull * cam.movementSpeed * player.absorbtionFactor * dtTicks;
            this.vx += dx / distance * pull;
            this.vy += dy / distance * pull;
        }

        // Sum the same forces as Fields.push before limiting the combined drive.
        let pushX = 0, pushY = 0;
        for (let i = 0, list = state.entityList, len = list.length; i < len; i++) {
            const e = list[i];
            if (e.health <= 0 || e.name.length < 12 || !e.name.startsWith("mob:")) continue;
            const force = e.name.startsWith("mob:sandstorm:") ? stormPush : e.name.startsWith("mob:antlion:") ? funnelPull :
                e.name.startsWith("mob:magnet:") && e.name.endsWith(":storm") && !(state.selfEffectMask & EFFECT_BIT_BY_ID.phase) ? magnetPull :
                e.name.startsWith("mob:heatsink:") && !e.name.endsWith(":down") && !(state.selfEffectMask & EFFECT_BIT_BY_ID.phase) ? sinkPull : null;
            if (!force) continue;
            const push = force(this.x - e.x, this.y - e.y, e.size);
            if (push) { pushX += push.x; pushY += push.y; }
        }
        if ((pushX || pushY) && (isSpiralRoom(state) || !zoneMap(state.serverGamemode).inShortcut(this.x, this.y))) {
            const push = limitPush({ x: pushX, y: pushY }), drive = cam.movementSpeed * player.absorbtionFactor * dtTicks;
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
            const pull = linePull(distance - player.size - other.size - hook.gap, (this.vx * dx + this.vy * dy) / distance, strength) * dtTicks;
            this.vx += dx / distance * pull;
            this.vy += dy / distance * pull;
        }

        // 2. Closed-form exponential friction integration (Func 982 ops 968..980 + Func 470)
        const decay = Math.pow(0.9, dtTicks);
        const integ = (1.0 - decay) / 0.1;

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
        const gates = state.zone?.closed && !isSpiralRoom(state) ? zoneMap(state.serverGamemode).domeGrid : undefined;
        if (gates) this.resolveGate(gates, fromX, fromY);
        const movedX = this.x, movedY = this.y;

        // 3. Smooth reconciliation toward 100ms server-interpolated position (Func 980 ops 4326..4540)
        if (this.reconcileAt && now >= this.reconcileAt && Math.hypot(dxJump, dyJump) < 400) {
            // Compare like with like: the server's picture is a round trip and its interpolation old
            let then: { x: number; y: number } | undefined;
            for (const point of this.path) if (point.at <= now - pingMs - 100) then = point;
            this.settleAt = then && Math.hypot(interpX - then.x, interpY - then.y) < SETTLE_ERROR ? now : 0;
            this.reconcileAt = 0;
            this.path = [];
        }
        const settled = this.settleAt ? Math.min(1, (now - this.settleAt) / SETTLE_MS) : 1;
        if (settled === 1) this.settleAt = 0;
        const blend = now < this.reconcileAt ? 0 : Math.min(1.0, dtMs / (BLEND_MS + (SETTLE_BLEND_MS - BLEND_MS) * (1 - settled)));
        this.x = this.x * (1.0 - blend) + interpX * blend;
        this.y = this.y * (1.0 - blend) + interpY * blend;
        if (!this.reconcileAt) {
            const dx = interpX - this.x, dy = interpY - this.y, off = Math.hypot(dx, dy);
            // Damp stale predicted velocity along the overshoot axis when the server stopped or bounced us at the matching time.
            // Between late updates the server's picture stands still as well, which says nothing about the tank.
            if (dtTicks > 0 && prevSeen && off > 15 && now - state.lastUpdateTime < INTERP_MS) {
                const targetAt = this.clockMs - pingMs - 100;
                let then: { at: number; vx: number; vy: number } | undefined;
                for (let i = this.velHistory.length - 1; i >= 0; i--) {
                    if (this.velHistory[i].at <= targetAt) {
                        then = this.velHistory[i];
                        break;
                    }
                }
                if (then) {
                    const ux = -dx / off, uy = -dy / off;
                    const curAlong = this.vx * ux + this.vy * uy;
                    const predictedAlong = then.vx * ux + then.vy * uy;
                    const serverAlong = ((interpX - prevSeen.x) * ux + (interpY - prevSeen.y) * uy) / dtTicks;
                    if (curAlong > 0.5 && predictedAlong > 1 && serverAlong < predictedAlong * 0.4) {
                        const target = Math.max(0, serverAlong);
                        if (curAlong > target) {
                            const drop = (curAlong - target) * Math.min(1, dtMs / 120);
                            this.vx -= ux * drop;
                            this.vy -= uy * drop;
                        }
                    }
                }
            }
            // Ahead of the server's picture it may be by its age, behind it only by the leash
            const lead = dx * this.vx + dy * this.vy < 0 ? Math.hypot(this.vx, this.vy) / 40 * (pingMs + 100) : 0;
            const limit = this.settleAt ? TELEPORT : LEASH + lead;
            if (off > limit) {
                this.x = interpX - dx / off * limit;
                this.y = interpY - dy / off * limit;
            }
        }
        if (gates) this.resolveGate(gates, movedX, movedY);

        this.resolveTerrain(state, player, fromX, fromY);
        if (!this.reconcileAt) {
            const trimAt = this.clockMs - pingMs - 150;
            while (this.velHistory.length > 2 && this.velHistory[1].at <= trimAt) this.velHistory.shift();
            this.velHistory.push({ at: this.clockMs, vx: this.vx, vy: this.vy });
        }
        return true;
    }

    private stepDash(state: WorldState, player: ClientEntity, drive: number, dtMs: number) {
        const step = this.dash!, total = step.ticks * 40, speed = Math.hypot(step.x, step.y) * dashPace(0, step.ticks);
        const maxStep = player.size > 0 ? Math.min(40, 40 * player.size / speed) : 40;
        const startX = this.x, startY = this.y;
        const gates = state.zone?.closed && !isSpiralRoom(state) ? zoneMap(state.serverGamemode).domeGrid : undefined;
        while (step.left > 0 && dtMs > 0) {
            const slice = Math.min(step.left, dtMs, maxStep);
            const x = this.x, y = this.y, t = 1 - step.left / total;
            const covered = (dashWay(t + slice / total) - dashWay(t)) * step.ticks;
            // The velocity of the server's step, which decides how the dash ends
            const pace = dashPace(Math.min(step.ticks - 1, Math.floor(t * step.ticks + 1e-6)), step.ticks);
            this.vx = step.x * pace;
            this.vy = step.y * pace;
            this.x += step.x * covered;
            this.y += step.y * covered;
            this.resolveTerrain(state, player, x, y);
            if (gates) this.resolveGate(gates, x, y);
            step.left -= slice;
            dtMs -= slice;
        }
        this.trailX += (this.x - startX) * TRAIL_SHARE;
        this.trailY += (this.y - startY) * TRAIL_SHARE;
        if (step.left < 1e-6) {
            const scale = dashExitScale(this.vx * .9, this.vy * .9, drive) * .9;
            this.vx *= scale;
            this.vy *= scale;
            this.dash = undefined;
        }
        return dtMs;
    }

    private resolveTerrain(state: WorldState, player: ClientEntity, fromX: number, fromY: number) {
        // 4. Arena boundary margin clamp (Func 55 ops 682..806); Spiral island stops flush at outer walls with zero padding.
        const arena = state.arena;
        const spiral = isSpiralRoom(state);
        if (arena) {
            const inset = spiral
                ? ((player.posFlags & PositionFlags.canMoveThroughWalls) === 0 && player.size > 0 ? player.size : 0)
                : -ARENA_PADDING;
            const minX = arena.leftX + inset;
            const maxX = arena.rightX - inset;
            const minY = arena.topY + inset;
            const maxY = arena.bottomY - inset;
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
            if (state.serverGamemode.startsWith("expedition/") && !spiral) this.resolveOutline(zoneMap(state.serverGamemode).shores, player.size, fromX, fromY);
            this.resolveWalls(state, player.size, fromX, fromY);
        }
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
            if (distanceSq > (radius + 1e-7) ** 2) continue;

            let nx: number, ny: number, depth: number;
            if (distanceSq > 0) {
                const distance = Math.sqrt(distanceSq);
                nx = dx / distance;
                ny = dy / distance;
                depth = Math.max(0, radius - distance);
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
