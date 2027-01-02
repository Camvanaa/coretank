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
    let firstBlocked = separate(first, -nx, -ny, share * a);
    const rest = separate(second, nx, ny, b ? share * b + firstBlocked : 0);
    if (a && rest) firstBlocked += separate(first, -nx, -ny, rest);
    return { firstBlocked: firstBlocked > SEPARATION_EPSILON, secondBlocked: rest > SEPARATION_EPSILON };
}

/** Two bodies part at once, each by its share. Returns the direction from the first to the second if they overlapped. */
export function shedOverlap(first: LivingEntity, second: LivingEntity, a: number, b: number) {
    if (!first.hash || !second.hash || first.deletionAnimation || second.deletionAnimation || a + b === 0) return;
    const p = first.positionData.values, q = second.positionData.values;
    const dx = q.x - p.x, dy = q.y - p.y, distance = Math.sqrt(dx * dx + dy * dy);
    const depth = first.physicsData.values.size + second.physicsData.values.size - distance;
    if (depth <= 0) return;
    const nx = distance ? dx / distance : 1, ny = distance ? dy / distance : 0;
    const sep = splitOverlap(first, second, nx, ny, depth, a, b);
    return { nx, ny, ...sep };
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
    if (mob.kind === "boulder") return;
    const v = mob.velocity;
    // Converging swarm members each yield half, so they can still advance as a group.
    const closing = ((v.x + mob.contactKbX) * nx + (v.y + mob.contactKbY) * ny - Math.max(0, other)) * (mob.inSwarm ? .5 : 1);
    if (closing <= 0) return;
    const kbIn = Math.max(0, mob.contactKbX * nx + mob.contactKbY * ny);
    const dropKb = Math.min(kbIn, closing);
    if (dropKb > 0) {
        mob.contactKbX -= nx * dropKb;
        mob.contactKbY -= ny * dropKb;
    }
    const dropV = closing - dropKb;
    if (dropV > 0) {
        v.x -= nx * dropV;
        v.y -= ny * dropV;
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
    const firstAlong = (first.velocity.x + first.contactKbX) * nx + (first.velocity.y + first.contactKbY) * ny;
    const secondAlong = (second.velocity.x + second.contactKbX) * nx + (second.velocity.y + second.contactKbY) * ny;
    if (a) yieldStep(first, nx, ny, secondAlong);
    if (b) yieldStep(second, -nx, -ny, -firstAlong);
    // At rest a minimum step on tiny overlaps would keep jostling a packed swarm.
    if (depth > 2 + 1e-7) {
        const fraction = first.clearingCharge || second.clearingCharge ? .8 : .25;
        splitOverlap(first, second, nx, ny, Math.max(2, depth * fraction), a, b);
    }
}

/** Cancel inward driving velocity first, routing any remaining rebound into the fast-decaying contact channel. */
function applyHullImpulse(body: LivingEntity, nx: number, ny: number, impulse: number) {
    if (impulse <= 0) return;
    const v = body.velocity;
    const vn = v.x * nx + v.y * ny;
    const cancel = vn < 0 ? Math.min(-vn, impulse) : 0;
    if (cancel > 0) {
        v.x += nx * cancel;
        v.y += ny * cancel;
    }
    const kb = impulse - cancel;
    if (kb > 0) body.addContactKnockback(nx * kb, ny * kb);
}

export function resolveHullContact(tank: LivingEntity, mob: HullTarget) {
    if (!tank.hash || !mob.hash || tank.deletionAnimation || mob.deletionAnimation) return;
    if (!mob.physicsData.values.pushFactor) return; // Sandstorm and Antlion
    const f = tank.physicsData.values.absorbtionFactor;
    const R = tank.physicsData.values.size, T = f / R ** 2;
    const give = "orders" in mob && mob.orders ? 0 : mob.hullAbsorption / catalog.contact.give;
    const O = give / mob.physicsData.values.size ** 2;
    if (!T && !O) return;
    const p = tank.positionData.values, q = mob.positionData.values;
    const dx = p.x - q.x, dy = p.y - q.y, distance = Math.sqrt(dx * dx + dy * dy);
    const depth = R + mob.physicsData.values.size - distance;
    if (depth <= 0) return;
    const nx = distance ? dx / distance : -1, ny = distance ? dy / distance : 0;
    let a = T / (T + O), b = 1 - a;
    const sep = splitOverlap(tank, mob, -nx, -ny, depth, a, b);
    const tankFree = a > 0 && !sep.firstBlocked;
    const mobFree = b > 0 && !sep.secondBlocked;
    if (!tankFree && !mobFree) return;
    if (!mobFree) { a = 1; b = 0; }
    else if (!tankFree) { a = 0; b = 1; }
    const vx = tank.velocity.x + tank.contactKbX, vy = tank.velocity.y + tank.contactKbY;
    const wx = mob.velocity.x + mob.contactKbX, wy = mob.velocity.y + mob.contactKbY;
    const normal = (wx - vx) * nx + (wy - vy) * ny;
    const closing = Math.max(0, normal);
    const { restitution, kick } = catalog.contact;
    const opening = distance > 0 ? kick * (a * f + b) : 0;
    const impulse = Math.max(0, normal + closing * restitution + opening);
    if (impulse <= 0) return;
    if (a > 0) applyHullImpulse(tank, nx, ny, impulse * a);
    if (O > 0 && b > 0) {
        const mobImpulse = impulse * b;
        // Dummies never yield. A rolling body carries the impulse in its own motion instead of contact knockback.
        const m = mob as Mob;
        if (m.onHullPush) {
            m.velocity.x -= nx * mobImpulse;
            m.velocity.y -= ny * mobImpulse;
            m.onHullPush(-nx, -ny, mobImpulse);
        } else {
            m.addContactKnockback(-nx * mobImpulse, -ny * mobImpulse);
        }
    }
}

/** A bolt tests its flight segment after moving. Use the incoming side for its single hit. */
export function resolveRoundContact(tank: TankBody, round: Mob, from?: { x: number; y: number }) {
    const mass = (catalog.roundContact.mass * round.physicsData.values.size) ** 2;
    const stride = tank.dashStride;
    const vx = stride ? stride.x : tank.velocity.x + tank.contactKbX;
    const vy = stride ? stride.y : tank.velocity.y + tank.contactKbY;
    resolveRound(tank, round, tank.externalKnockbackFactor, 1 / mass, from || round.isSingleHit ? "single" : "round", vx, vy, from);
}

/** A plate passes the impulse to its owner. A surviving payload remains armed. */
export function resolvePlateRebound(hit: RoundRebound) {
    const { tank, round } = hit;
    if (!tank.hash || !round.hash || tank.deletionAnimation || round.deletionAnimation) return;
    const mass = (catalog.roundContact.mass * round.physicsData.values.size) ** 2;
    const stride = tank.dashStride;
    const vx = stride ? stride.x : tank.velocity.x + tank.contactKbX;
    const vy = stride ? stride.y : tank.velocity.y + tank.contactKbY;
    resolveRound(tank, round, tank.externalKnockbackFactor, 1 / mass, "round", vx, vy, undefined, hit);
}

/** Inverse masses divide both the overlap and the rebound. The normal points towards the tank. */
function resolveRound(tank: LivingEntity, round: Mob, f: number, O: number, kind: "round" | "single",
    vx: number, vy: number, q: { x: number; y: number } = round.positionData.values, plate?: RoundRebound) {
    const R = tank.physicsData.values.size, T = f / R ** 2;
    if (!T && !O) return;
    const p = tank.positionData.values;
    const dx = p.x - q.x, dy = p.y - q.y, distance = Math.sqrt(dx * dx + dy * dy);
    const nx = plate ? -plate.nx : distance ? dx / distance : -1, ny = plate ? -plate.ny : distance ? dy / distance : 0;
    const depth = plate ? plate.separation - dx * nx - dy * ny : R + round.physicsData.values.size - distance;
    let a = T / (T + O), b = 1 - a;
    const w = round.velocity;
    const normal = (w.x + round.contactKbX - vx) * nx + (w.y + round.contactKbY - vy) * ny;
    if (kind !== "single" && depth > 0) {
        const sep = splitOverlap(tank, round, -nx, -ny, depth, a, b);
        const tankFree = a > 0 && !sep.firstBlocked;
        const roundFree = b > 0 && !sep.secondBlocked;
        if (!tankFree && !roundFree) return;
        if (!tankFree) { a = 0; b = 1; }
        else if (!roundFree) { a = 1; b = 0; }
    }
    const { restitution, kick } = catalog.roundContact;
    const opening = distance > 0 ? kick * (a * f + b) : 0;
    const impulse = Math.max(0, normal + Math.max(0, normal) * restitution + opening);
    const rebound = impulse * b;
    if (kind !== "single" && O && rebound) {
        if (round.kind === "mine" || round.isDrone()) round.drag(-nx * rebound, -ny * rebound);
        else {
            const wx = w.x - nx * rebound, wy = w.y - ny * rebound;
            const stopped = Math.hypot(wx, wy) <= SEPARATION_EPSILON;
            const rx = stopped ? -nx : wx, ry = stopped ? -ny : wy;
            round.deflect(Math.atan2(w.x * ry - w.y * rx, w.x * rx + w.y * ry));
            // deflect rotates w in place at its original speed. Only the difference decays.
            round.drag(wx - w.x, wy - w.y);
        }
    }
    applyHullImpulse(tank, nx, ny, impulse * a);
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
    body.cancelInwardVelocity(nx, ny);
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
    const p = tank.positionData.values, q = mob.positionData.values;
    let a = tank.physicsData.values.absorbtionFactor;
    const vTotX = tank.velocity.x + tank.contactKbX, vTotY = tank.velocity.y + tank.contactKbY;
    const wTotX = mob.velocity.x + mob.contactKbX, wTotY = mob.velocity.y + mob.contactKbY;
    // A tank pinned against the shore cannot yield along this normal. Let the attacker
    // give way instead: resolving two oblique pushes in order would slide it sideways.
    if (b && vTotX * nx + vTotY * ny <= 0 && wTotX * nx + wTotY * ny < 0) {
        const wall = tank.game.arena.shores?.contact(p.x, p.y, tank.physicsData.values.size);
        if (wall && wall.nx * nx + wall.ny * ny > 0) a = 0;
    }
    if (a + b === 0) return;
    let tankFree = a > 0, mobFree = b > 0;
    if (depth > 0) {
        const sep = splitOverlap(tank, mob, nx, ny, depth, a, b);
        if (sep.firstBlocked) tankFree = false;
        if (sep.secondBlocked) mobFree = false;
    }
    if (!tankFree && !mobFree) return;
    if (!tankFree) a = 0;
    else if (!mobFree) b = 0;
    const closing = (vTotX - wTotX) * nx + (vTotY - wTotY) * ny;
    if (closing > 0) {
        const impulse = closing / (a + b);
        const isBoulder = "onHullPush" in mob && !!(mob as Mob).onHullPush;
        const applyPartner = (amount: number) => {
            if (isBoulder) {
                mob.velocity.x += nx * amount;
                mob.velocity.y += ny * amount;
            } else if (mob.entityTags & EntityTags.isTank) {
                applyHullImpulse(mob, nx, ny, amount);
            } else {
                mob.addContactKnockback(nx * amount, ny * amount);
            }
        };
        if (a > 0) applyHullImpulse(tank, -nx, -ny, impulse * a);
        if (b > 0) applyPartner(impulse * b);
        // A wall can stop either body from following the other. Remove that part of
        // the shared speed from its partner as well, before either of them moves.
        const speed = (tank.velocity.x + tank.contactKbX) * nx + (tank.velocity.y + tank.contactKbY) * ny;
        if (speed < 0 && b && resolveSolidWalls(tank, p.x, p.y, false)) {
            const stopped = Math.max(0, (tank.velocity.x + tank.contactKbX) * nx + (tank.velocity.y + tank.contactKbY) * ny - speed);
            if (stopped > 0) applyPartner(stopped);
        } else if (speed > 0 && a && b && resolveSolidWalls(mob, q.x, q.y, false)) {
            const stopped = Math.max(0, speed - (mob.velocity.x + mob.contactKbX) * nx - (mob.velocity.y + mob.contactKbY) * ny);
            if (stopped > 0) applyHullImpulse(tank, -nx, -ny, stopped);
        }
        if (isBoulder) (mob as Mob).onHullPush!(nx, ny, impulse * b);
    }
}
