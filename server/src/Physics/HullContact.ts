import type LivingEntity from "../Entity/Live";
import type ObjectEntity from "../Entity/Object";
import type TankBody from "../Entity/Tank/TankBody";
import type { Mob } from "../expedition/Mob";
import type { TargetDummy } from "../coretank/sandbox/TargetDummy";
import { EntityTags } from "../Const/Enums";
import { EXPEDITION as catalog } from "../../../shared/src/catalog/expedition";
import type { ShieldEntity } from "../coretank/shields/ShieldBase";
import type { RoundRebound } from "../coretank/shields/RoundPath";
import { resolveSolidWalls } from "./SolidWalls";
import { sweptCircleIntersectsOBB } from "../coretank/shields/geometry";

export type HullTarget = Mob | TargetDummy;

/** Only actual hulls, mob bodies and training dummies. */
export function hullMob(a: ObjectEntity, b: ObjectEntity): HullTarget | undefined {
    const other = a.entityTags & EntityTags.isTank ? b : b.entityTags & EntityTags.isTank ? a : undefined;
    if (other && (other.entityTags & EntityTags.isMob ? !other.isProjectile() : other.isDummy())) return other as HullTarget;
}

const SEPARATION_EPSILON = 1e-7;

/** Move along the contact normal, returning the part a wall or shore prevented. */
function separate(body: LivingEntity, nx: number, ny: number, distance: number, fromCable = false) {
    if (distance <= SEPARATION_EPSILON) return 0;
    const pos = body.positionData.values, { x, y } = pos;
    body.positionData.moveBy(nx * distance, ny * distance);
    const wall = resolveSolidWalls(body, x, y, true);
    const cable = !fromCable && body.game.entities.cables.size && body.game.entities.sweepCables(body, x, y);
    if (!wall && !cable) return 0;
    return Math.max(0, distance - (pos.x - x) * nx - (pos.y - y) * ny);
}

/** The normal points from the first body to the second. A wall can prevent one from yielding. */
function splitOverlap(first: LivingEntity, second: LivingEntity, nx: number, ny: number, depth: number, a: number, b: number) {
    const share = depth / (a + b);
    const blocked = separate(first, -nx, -ny, share * a);
    const rest = separate(second, nx, ny, b ? share * b + blocked : 0);
    if (a && rest) separate(first, -nx, -ny, rest);
}

/** Two bodies part at once, each by its share. Returns the direction from the first to the second if they overlapped. */
export function shedOverlap(first: LivingEntity, second: LivingEntity, a: number, b: number) {
    if (!first.hash || !second.hash || first.deletionAnimation || second.deletionAnimation || a + b === 0) return;
    const p = first.positionData.values, q = second.positionData.values;
    const dx = q.x - p.x, dy = q.y - p.y, distance = Math.sqrt(dx * dx + dy * dy);
    const depth = first.physicsData.values.size + second.physicsData.values.size - distance;
    if (depth <= 0) return;
    const nx = distance ? dx / distance : 1, ny = distance ? dy / distance : 0;
    splitOverlap(first, second, nx, ny, depth, a, b);
    return { nx, ny };
}

/** Redirect only this step. The next step still aims down the advertised lane. */
function pass(mob: Mob, nx: number, ny: number) {
    const v = mob.velocity;
    if (v.x * nx + v.y * ny <= 0) return;
    const speed = Math.sqrt(v.x * v.x + v.y * v.y);
    // Positive tangent is to the attacker's right (y increases downwards).
    const along = v.y * nx - v.x * ny;
    const signed = along <= -.3 * speed ? -speed : speed;
    v.x = -ny * signed;
    v.y = nx * signed;
}

/** Don't walk back into the space just recovered. Two mobs travelling together can keep going. */
function yieldStep(mob: Mob, nx: number, ny: number, other: number) {
    const v = mob.velocity;
    // Converging swarm members each yield half, so they can still advance as a group.
    const closing = (v.x * nx + v.y * ny - Math.max(0, other)) * (mob.inSwarm ? .5 : 1);
    if (closing > 0 && mob.kind !== "boulder") {
        v.x -= nx * closing;
        v.y -= ny * closing;
    }
}

/** Mob bodies yield in position: their next act() would discard a velocity impulse. */
export function resolveMobContact(first: Mob, second: Mob) {
    if (!first.hash || !second.hash || first.deletionAnimation || second.deletionAnimation) return;
    const a = first.hullAbsorption, b = second.hullAbsorption;
    if (!a && !b) return;
    const p = first.positionData.values, q = second.positionData.values;
    const dx = q.x - p.x, dy = q.y - p.y, distance = Math.sqrt(dx * dx + dy * dy);
    const depth = first.physicsData.values.size + second.physicsData.values.size - distance;
    if (depth < 0) return;
    const nx = distance ? dx / distance : 1, ny = distance ? dy / distance : 0;
    if (first.inSwarm && second.inSwarm) {
        first.crowd();
        second.crowd();
    }
    if (a && first.charging) pass(first, nx, ny);
    if (b && second.charging) pass(second, -nx, -ny);
    if (a) yieldStep(first, nx, ny, second.velocity.x * nx + second.velocity.y * ny);
    if (b) yieldStep(second, -nx, -ny, -first.velocity.x * nx - first.velocity.y * ny);
    // At rest a minimum step on tiny overlaps would keep jostling a packed swarm.
    if (depth > 2 + 1e-7) {
        const fraction = first.clearingCharge || second.clearingCharge ? .8 : .25;
        splitOverlap(first, second, nx, ny, Math.max(2, depth * fraction), a, b);
    }
}

export function resolveHullContact(tank: LivingEntity, mob: HullTarget) {
    if (!tank.hash || !mob.hash || tank.deletionAnimation || mob.deletionAnimation) return;
    if (!mob.physicsData.values.pushFactor) return; // Sandstorm and Antlion
    const give = "orders" in mob && mob.orders ? 0 : mob.hullAbsorption / catalog.contact.give;
    resolveContact(tank, mob, tank.physicsData.values.absorbtionFactor, give / mob.physicsData.values.size ** 2, "hull");
}

/** A bolt tests its flight segment after moving. Use the incoming side for its single hit. */
export function resolveRoundContact(tank: TankBody, round: Mob, from?: { x: number; y: number }) {
    const mass = (catalog.roundContact.mass * round.physicsData.values.size) ** 2;
    // applyPhysics replaces the tank's previous velocity with this tick's stride.
    const velocity = tank.dash?.running ? tank.dash.stride : tank.velocity;
    resolveContact(tank, round, tank.externalKnockbackFactor, 1 / mass, from || round.isSingleHit ? "single" : "round", velocity, from);
}

/** A plate passes the impulse to its owner. A surviving payload remains armed. */
export function resolvePlateRebound(hit: RoundRebound) {
    const { tank, round } = hit;
    if (!tank.hash || !round.hash || tank.deletionAnimation || round.deletionAnimation) return;
    const mass = (catalog.roundContact.mass * round.physicsData.values.size) ** 2;
    const velocity = tank.dash?.running ? tank.dash.stride : tank.velocity;
    resolveContact(tank, round, tank.externalKnockbackFactor, 1 / mass, "round", velocity, undefined, hit);
}

/** Inverse masses divide both the overlap and the rebound. The normal points towards the tank. */
function resolveContact(tank: LivingEntity, other: HullTarget, f: number, O: number, kind: "hull" | "round" | "single",
    v: { x: number; y: number } = tank.velocity, q: { x: number; y: number } = other.positionData.values, plate?: RoundRebound) {
    const R = tank.physicsData.values.size, T = f / R ** 2;
    if (!T && !O) return;
    const p = tank.positionData.values;
    const { x, y } = p, dx = x - q.x, dy = y - q.y, distance = Math.sqrt(dx * dx + dy * dy);
    const nx = plate ? -plate.nx : distance ? dx / distance : -1, ny = plate ? -plate.ny : distance ? dy / distance : 0;
    const depth = plate ? plate.separation - dx*nx - dy*ny : R + other.physicsData.values.size - distance;
    if (kind === "hull" && depth <= 0) return;
    let a = T / (T + O), b = 1 - a;
    const w = other.velocity;
    const normal = (w.x - v.x) * nx + (w.y - v.y) * ny;
    const closing = Math.max(0, normal);
    if (kind !== "single") {
        if (plate && depth > 0) splitOverlap(tank, other, -nx, -ny, depth, a, b);
        const separated = plate ? depth > 0 : shedOverlap(tank, other, a, b);
        if (separated && (p.x - x) * nx + (p.y - y) * ny < depth * a - SEPARATION_EPSILON) {
            f = a = 0;
            b = 1;
        }
        const rebound = 2 * closing * b;
        if (O && rebound) {
            // Dummies never yield. A rolling body carries the impulse in its own motion instead of pushX/Y.
            const mob = other as Mob;
            if (kind === "hull") {
                mob.drag(-nx * rebound, -ny * rebound, !mob.onHullPush);
                mob.onHullPush?.(-nx, -ny, rebound);
            } else if (mob.kind === "mine" || mob.isDrone()) mob.drag(-nx * rebound, -ny * rebound);
            else {
                const wx = w.x - nx * rebound, wy = w.y - ny * rebound;
                const stopped = Math.hypot(wx, wy) <= SEPARATION_EPSILON;
                const x = stopped ? -nx : wx, y = stopped ? -ny : wy;
                mob.deflect(Math.atan2(w.x * y - w.y * x, w.x * x + w.y * y));
                // deflect rotates w in place at its original speed. Only the difference decays.
                mob.drag(wx - w.x, wy - w.y);
            }
        }
    }
    const push = 2 * closing * a + (distance > 0 && normal >= 0 ? catalog.contact.kick * f : 0);
    tank.velocity.x += nx * push;
    tank.velocity.y += ny * push;
}

/** A stationary plate with two usable faces. Keep the arrival side even for a dash across the whole plate. */
export function cableContact(cable: ObjectEntity, body: LivingEntity, fromX: number, fromY: number) {
    const { x, y, angle } = cable.positionData.values, half = cable.physicsData.size;
    const p = body.positionData.values, radius = body.physicsData.size;
    if (!sweptCircleIntersectsOBB(p.x, p.y, fromX, fromY, radius, x, y, angle, half, 0)) return;
    const c = Math.cos(angle), s = Math.sin(angle);
    const along = Math.max(-half, Math.min(half, (fromX - x) * c + (fromY - y) * s));
    const ax = x + c * along, ay = y + s * along, dx = fromX - ax, dy = fromY - ay;
    const distance = Math.hypot(dx, dy);
    const nx = distance > 1e-6 ? dx / distance : -s, ny = distance > 1e-6 ? dy / distance : c;
    return { ax, ay, nx, ny, depth: radius - (p.x - ax) * nx - (p.y - ay) * ny };
}

/** Yield along the same wall-aware normal as a shield. Break the cable if there is no room. */
export function resolveCableContact(body: LivingEntity, nx: number, ny: number, depth: number) {
    const { x, y } = body.positionData.values;
    if (separate(body, nx, ny, depth, true) > 1e-5) {
        body.positionData.x = x;
        body.positionData.y = y;
        return false;
    }
    const v = body.velocity, closing = Math.min(0, v.x * nx + v.y * ny);
    v.x -= nx * closing;
    v.y -= ny * closing;
    return true;
}

/** The most a shield swung into a body moves it aside in a tick. */
const SWING = 48;

/** A solid shield shares its overlap and closing speed with the body it touches. */
export function resolveShieldContact(shield: ShieldEntity, body: LivingEntity) {
    const tank = shield.ownerTank;
    if (!shield.isActive || !tank.hash || !body.hash || tank.deletionAnimation || body.deletionAnimation) return;
    const { x, y } = body.positionData.values, hit = shield.contact(x, y, body.physicsData.values.size);
    if (hit) push(tank, body, "hullAbsorption" in body ? (body as HullTarget).hullAbsorption : body.physicsData.values.absorbtionFactor, hit.nx, hit.ny, Math.min(hit.depth, SWING));
}

function push(tank: LivingEntity, mob: LivingEntity, b: number, nx: number, ny: number, depth: number) {
    const p = tank.positionData.values, q = mob.positionData.values, v = tank.velocity, w = mob.velocity;
    let a = tank.physicsData.values.absorbtionFactor;
    // A tank pinned against the shore cannot yield along this normal. Let the attacker
    // give way instead: resolving two oblique pushes in order would slide it sideways.
    if (b && v.x * nx + v.y * ny <= 0 && w.x * nx + w.y * ny < 0) {
        const wall = tank.game.arena.shores?.contact(p.x, p.y, tank.physicsData.values.size);
        if (wall && wall.nx * nx + wall.ny * ny > 0) a = 0;
    }
    if (a + b === 0) return;
    if (depth > 0) splitOverlap(tank, mob, nx, ny, depth, a, b);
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
        if ("onHullPush" in mob) (mob as Mob).onHullPush?.(nx, ny, impulse * b);
    }
}
