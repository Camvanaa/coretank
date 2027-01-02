import { CameraFlags, PhysicsFlags } from "../../../Const/Enums";
import type LivingEntity from "../../../Entity/Live";
import Bullet from "../../../Entity/Tank/Projectile/Bullet";
import Harpoon from "../../../Entity/Tank/Projectile/Harpoon";
import { DrillRound } from "../../../Entity/Tank/Projectile/FrozenGround";
import { Ranged, StormShot } from "../../../Entity/Tank/Projectile/StormShots";
import { Wind } from "../../../Entity/Tank/Projectile/StormDefense";
import { crossesShortcut, drillFraction, freeWay, solidContact, wallsBetween } from "../../../Physics/SolidWalls";
import { isTargetInTankScreen } from "../../abilities/kits/pathfinder";
import { canHitInArea, isShot, livingInCircle } from "../../abilities/area";
import { createViewerVisionContext, hasAnyStealthEffect, isRootVisibleToViewer } from "../../vision";
import { FlyingShotRuntime, ShotPace } from "../flying";
import type { Caster, FlyingShot, ShotEffect } from "../types";
import { registerEffect } from "./index";

const SEEK = 1050;
const NEAR = 350;
const BLINK = 220;
const THRUST = 4;
const NEAR_THRUST = 7;
const RETURN_THRUST = 5;
const REPEL = 4;
const RESTART_THRUST = 6;
const TURN = .18;
const AIM_TURN = .22;
const WEAVE = .72;
const WEAVE_PERIOD = 16;
const CHAOS = .65;
const REVERSE_PERIOD = 14;
const ORBIT_RADIUS = 6;
const SPIRAL_TURN = .36;
const PHASE_PERIOD = 12;
const PHASE_DISTANCE = 196;
const VERTICAL_TICK = 20;
const PROBE_ANGLE = Math.PI / 8;
const KNOCKBACK = 12;
const FIELD_RADIUS = 70;
const FIELD_DAMAGE = 3.5;
const ABSORB_RADIUS = 140;

type Point = { x: number; y: number };

function inWall(bullet: Bullet, { x, y }: Point) {
    return bullet.game.arena.walls?.isWall(x, y) || solidContact(bullet.game, x, y, 0);
}

function nearest(caster: Caster, bullet: Bullet, radius: number, visible?: (foe: LivingEntity) => boolean) {
    const p = bullet.positionData.values;
    if (inWall(bullet, p)) return;
    for (const foe of caster.enemies(p.x, p.y, radius)) {
        const q = foe.positionData.values;
        if (foe.isPhased() || hasAnyStealthEffect(foe)) continue;
        if (!visible && (q.x - p.x) ** 2 + (q.y - p.y) ** 2 > radius ** 2) continue;
        if ((!visible || visible(foe)) && !wallsBetween(bullet.game, p.x, p.y, q.x, q.y)) return q;
    }
}

function autoAim(caster: Caster, bullet: Bullet) {
    const { tank } = caster, camera = tank.cameraEntity;
    const view = createViewerVisionContext(camera), cam = camera.cameraData.values;
    const center = cam.flags & CameraFlags.usesCameraCoords ? { x: cam.cameraX, y: cam.cameraY } : tank.positionData.values;
    const p = bullet.positionData.values;
    const reach = Math.hypot(center.x - p.x, center.y - p.y) + Math.hypot(960, 540) / (cam.FOV || .442);
    const foe = nearest(caster, bullet, reach, unit => isTargetInTankScreen(tank, unit) && isRootVisibleToViewer(view, unit));
    if (foe) bullet.bend(Math.atan2(foe.y - p.y, foe.x - p.x) - bullet.getMovementAngle());
}

function jump(bullet: Bullet, to: Point) {
    const { arena } = bullet.game, p = bullet.positionData.values;
    if (inWall(bullet, p) || inWall(bullet, to) || crossesShortcut(bullet.game, p.x, p.y, to.x, to.y) ||
        wallsBetween(bullet.game, p.x, p.y, to.x, to.y) ||
        arena.domeGrid && arena.domeGrid.freeWay(p.x, p.y, to.x, to.y, bullet.physicsData.size) < 1) return false;
    bullet.prevX = p.x;
    bullet.prevY = p.y;
    bullet.positionData.x = to.x;
    bullet.positionData.y = to.y;
    return true;
}

/** A turn is a fraction of the signed angle still to go. Repeated circuits apply that turn successively. */
function turn(angle: number, at: number, fraction: number, count: number) {
    return Math.atan2(Math.sin(at - angle), Math.cos(at - angle)) * (1 - (1 - fraction) ** count);
}

/** Ignore terrain only. The normal swept dome and cable checks still see this projectile. */
function passWalls(bullet: Bullet) {
    const collide = bullet.shouldCollideWith;
    bullet.hasCustomCollision = true;
    bullet.collidesWithOutline = () => false;
    bullet.shouldCollideWith = other => !(other.physicsData.values.flags & PhysicsFlags.isSolidWall) && collide.call(bullet, other);
}

function openTurn(bullet: Bullet, angle: number, travel: number) {
    const { x, y } = bullet.positionData.values, probe = travel * 3 + bullet.physicsData.size;
    const clear = (a: number) => freeWay(bullet.game, x, y, x + probe * Math.cos(a), y + probe * Math.sin(a));
    let best = clear(angle), offset = 0;
    for (let d = PROBE_ANGLE; best < 1 && d <= Math.PI; d += PROBE_ANGLE) {
        for (const side of [d, -d]) {
            const room = clear(angle + side);
            if (room > best) { best = room; offset = side; }
        }
    }
    return offset;
}

/** Aim along a chord of the orbit, steering outwards inside the circle and inwards outside it. */
function orbit(p: Point, center: Point, radius: number, travel: number, heading: number) {
    const dx = p.x - center.x, dy = p.y - center.y, distance = Math.hypot(dx, dy);
    if (!distance) return 0;
    const tangent = Math.atan2(dy, dx) + Math.PI / 2;
    const correction = Math.atan2(distance - radius + travel * .5, radius * .4);
    return turn(heading, tangent + correction, 1, 1);
}

class Flight implements ShotEffect {
    private readonly pace?: ShotPace;
    private speedFactor = 1;
    private paused = false;
    private readonly seek: number;
    private readonly born: number;
    private readonly origin: Point;
    private readonly snap: number;
    private residual = 0;
    public tick?: ShotEffect["tick"];

    constructor(private readonly caster: Caster, private readonly bullet: Bullet, private readonly mods: ShotGroupEffects) {
        this.born = bullet.game.tick;
        this.pace = ShotPace.for(mods);
        this.origin = { x: bullet.positionData.x, y: bullet.positionData.y };
        this.snap = mods["horizontal-path"] ? Math.PI : mods["eight-way-path"] ? Math.PI / 4 : 0;
        this.seek = mods.homing || mods["turn-to-foes"] || mods["accelerative-homing"] || mods["anti-homing"]
            ? SEEK : mods["short-range-homing"] ? NEAR : 0;
        if (mods["phasing-arc"] || mods["target-blink"]) this.tick = this.blink;
    }

    public start(shot: FlyingShot) {
        const { bullet, caster, mods } = this;
        if (mods["auto-aim"]) autoAim(caster, bullet);
        if (this.snap) {
            const angle = bullet.getMovementAngle();
            bullet.bend(Math.round(angle / this.snap) * this.snap - angle);
        }
        if (bullet.program!.passesWalls) passWalls(bullet);
        if (mods["accelerative-homing"]) this.paused = true;
        if (controls.some(key => mods[key])) bullet.guideFlight(speed => this.steer(speed));
        // Native splinters get a fresh path, without making another copy of the parent's payload.
        bullet.program!.guideFragment = child => {
            const entry = { ...shot.shot, triggers: [] };
            const group = { ...shot.group, shots: [entry], elements: {}, blastDamage: 0, bounces: 0 };
            const runtime = new FlyingShotRuntime(child, caster, entry, group, shot.rarity, [], "flight", 1);
            child.attachProgram(runtime);
            runtime.initEffects([new Flight(caster, child, mods)]);
        };
    }

    private blink(_shot: FlyingShot, tick: number) {
        const { bullet, caster, mods } = this, age = tick - this.born;
        if (!bullet.isPhysical || bullet instanceof Harpoon && bullet.cutsRounds ||
            bullet instanceof StormShot && bullet.isGrounded && !(bullet instanceof DrillRound && bullet.burrowing)) return;
        if (mods["phasing-arc"] && age > 0 && age % PHASE_PERIOD === 0) {
            const a = bullet.getMovementAngle(), dx = Math.cos(a) * PHASE_DISTANCE, dy = Math.sin(a) * PHASE_DISTANCE;
            for (let i = 0; i < mods["phasing-arc"]; i++) {
                if (!jump(bullet, { x: bullet.positionData.x + dx, y: bullet.positionData.y + dy })) break;
            }
        }
        if (mods["target-blink"]) {
            const target = nearest(caster, bullet, BLINK);
            if (target) jump(bullet, target);
        }
    }

    private path(heading: number, angle: number, travel: number, age: number) {
        const { bullet, caster, mods } = this, p = bullet.positionData.values;
        if (mods["slithering-path"]) {
            const step = 2 * Math.PI / WEAVE_PERIOD;
            angle += WEAVE * mods["slithering-path"] * (Math.sin(age * step) - Math.sin((age - 1) * step));
        }
        for (let i = 0; i < mods["chaotic-path"]; i++) angle += (Math.random() * 2 - 1) * CHAOS;
        if (mods["ping-pong-path"]) {
            const frequency = mods["ping-pong-path"] / REVERSE_PERIOD;
            angle += Math.PI * (Math.floor(age * frequency) - Math.floor((age - 1) * frequency));
        }
        if (mods["spiral-arc"]) angle += mods["spiral-arc"] * SPIRAL_TURN / Math.sqrt(1 + age / 12);
        const radius = ORBIT_RADIUS * (bullet.getBaseAccel() || bullet.getBaseSpeed());
        if (mods["orbiting-arc"]) angle += orbit(p, this.origin, radius / mods["orbiting-arc"], travel, heading);
        if (mods["hull-orbit"]) angle += orbit(p, caster.tank.positionData.values, radius / mods["hull-orbit"], travel, heading);
        if (age === VERTICAL_TICK) {
            if (mods["fly-upwards"]) angle += turn(heading, -Math.PI / 2, 1, 1);
            if (mods["fly-downwards"]) angle += turn(heading, Math.PI / 2, 1, 1);
        }
        if (mods["wall-avoidance"]) angle += openTurn(bullet, angle, travel * mods["wall-avoidance"]);
        if (this.snap) {
            angle += this.residual;
            const snapped = Math.round(angle / this.snap) * this.snap;
            this.residual = angle - snapped;
            return snapped;
        }
        return angle;
    }

    private steer(nativeSpeed: number) {
        const { bullet, caster, mods } = this, p = bullet.positionData.values;
        const foe = this.seek ? nearest(caster, bullet, this.seek) : undefined;
        const heading = bullet.velocity.angle;
        let speed = nativeSpeed * this.speedFactor, angle = heading;
        const age = bullet.game.tick - this.born;
        if (this.paused) {
            this.paused = false;
            speed = 0;
            if (age === 1) {
                this.speedFactor = 0;
                bullet.setVelocity(0, 0);
                return;
            }
        }
        const accelerate = (to: Point, force: number) => {
            const dx = to.x - p.x, dy = to.y - p.y, distance = Math.hypot(dx, dy);
            if (!distance || !force) return;
            const x = speed * Math.cos(angle) + dx / distance * force;
            const y = speed * Math.sin(angle) + dy / distance * force;
            angle = Math.atan2(y, x);
            speed = Math.hypot(x, y);
        };
        if (foe) {
            const dx = foe.x - p.x, dy = foe.y - p.y;
            const near = dx * dx + dy * dy <= NEAR * NEAR ? mods["short-range-homing"] || 0 : 0;
            accelerate(foe, THRUST * (mods.homing || 0) + NEAR_THRUST * near +
                RESTART_THRUST * (mods["accelerative-homing"] || 0) - REPEL * (mods["anti-homing"] || 0));
            if (mods["turn-to-foes"]) angle += turn(angle, Math.atan2(dy, dx), TURN, mods["turn-to-foes"]);
        }
        if (mods.boomerang) accelerate(caster.tank.positionData.values, RETURN_THRUST * mods.boomerang);
        if (mods["aiming-arc"]) {
            const mouse = caster.tank.inputs.mouse;
            angle += turn(angle, Math.atan2(mouse.y - p.y, mouse.x - p.x), AIM_TURN, mods["aiming-arc"]);
        }
        this.speedFactor = .1 + .9 * speed / nativeSpeed;
        if (this.pace) speed *= this.pace.step(age);
        if (age >= VERTICAL_TICK) speed *= 2 ** ((mods["fly-upwards"] || 0) + (mods["fly-downwards"] || 0));
        const travel = speed * (bullet instanceof DrillRound ? 1 : bullet.windSpeed);
        angle = this.path(heading, angle, travel, age);
        if (bullet.program!.passesWalls) {
            const dx = travel * Math.cos(angle), dy = travel * Math.sin(angle);
            const part = mods["drilling-shot"] ? drillFraction(bullet.game, p.x, p.y, dx, dy) : 1;
            if (crossesShortcut(bullet.game, p.x, p.y, p.x + dx * part, p.y + dy * part)) {
                bullet.domeStopped = true;
                bullet.destroy(false);
                return;
            }
            speed *= part;
        }
        bullet.bend(angle - heading);
        bullet.velocity.magnitude = speed;
    }
}

type ShotGroupEffects = FlyingShot["group"]["effects"];

// One integrator per projectile, including when several modifiers steer it together.
const speedIds = ["accelerating-shot", "decelerating-shot"];
const controls = [
    ...speedIds,
    "homing", "short-range-homing", "turn-to-foes", "accelerative-homing", "aiming-arc", "boomerang", "anti-homing",
    "slithering-path", "chaotic-path", "ping-pong-path", "spiral-arc", "orbiting-arc", "hull-orbit", "eight-way-path",
    "horizontal-path", "fly-upwards", "fly-downwards", "wall-avoidance", "drilling-shot",
];
const flightIds = [...controls, "auto-aim", "target-blink", "phasing-arc"];
for (const id of flightIds) {
    registerEffect(id, (_, shot) => {
        const { bullet } = shot, shape = bullet.program?.shape;
        const mods = shot.group.effects;
        if (shape === "flight") return flightIds.find(key => mods[key]) === id ? new Flight(shot.caster, bullet, mods) : null;
        if (shape === "instant" || speedIds.find(key => mods[key]) !== id) return null;
        const pace = ShotPace.for(mods);
        if (!pace) return null;
        // Time-based lobs and orbit blades use the same curve in their own placement routines.
        return { start() {
            if (bullet instanceof Ranged) bullet.paceThrow(age => pace.step(age));
            else {
                const born = bullet.game.tick;
                bullet.guideFlight(speed => { bullet.velocity.magnitude = speed * pace.step(bullet.game.tick - born); });
            }
        } };
    });
}

registerEffect("piercing-shot", count => ({
    start({ bullet }) {
        const factor = 4 ** count;
        bullet.healthData.maxHealth *= factor;
        bullet.healthData.health *= factor;
    },
}));

registerEffect("knockback", count => ({
    hit({ bullet }, target) {
        const p = bullet.positionData.values, q = target.positionData.values;
        const angle = p.x === q.x && p.y === q.y ? bullet.getMovementAngle() : Math.atan2(q.y - p.y, q.x - p.x);
        target.applyExternalKnockback(KNOCKBACK * count * Math.cos(angle), KNOCKBACK * count * Math.sin(angle));
    },
}));

/** A flash settles without ticking; the sustained wind beam gets a real tick for every active frame. */
function eachFrame({ bullet }: FlyingShot, apply: () => void): ShotEffect {
    return bullet.program?.shape === "instant" && !(bullet instanceof Wind) ? { start: apply } : { tick: apply };
}

registerEffect("damage-field", (count, shot) => eachFrame(shot, () => {
    const { bullet, caster, rarity } = shot, p = bullet.positionData.values;
    const targets = livingInCircle(bullet.game, p.x, p.y, FIELD_RADIUS, unit => !isShot(unit) && canHitInArea(bullet, unit));
    for (const target of targets) caster.hurt(target, FIELD_DAMAGE * count, null, rarity, "indirect", p);
}));

function absorbable({ caster, bullet }: FlyingShot, other: LivingEntity) {
    if (other === bullet || !isShot(other) || other.isDeployable() || other.isShield()) return false;
    if (other instanceof Bullet && !other.canBeAbsorbed()) return false;
    if (other instanceof StormShot && other.isGrounded && !(other instanceof DrillRound && other.burrowing)) return false;
    if (other instanceof Harpoon && other.cutsRounds) return false;
    return other.relationsData.values.owner === caster.tank || other.toCombatActorRef().ownerTank === caster.tank;
}

registerEffect("shots-to-power", (count, shot) => eachFrame(shot, () => {
    const { bullet } = shot, { x, y } = bullet.positionData.values;
    const nearby = livingInCircle(bullet.game, x, y, ABSORB_RADIUS * count, other => absorbable(shot, other));
    for (const other of nearby) {
        if (!other.hash || other.deletionAnimation || other.healthData.health <= 0) continue;
        bullet.absorbDamage(other.getShieldThreatBase());
        other.destroy(false);
        if (!bullet.hash || bullet.deletionAnimation) break;
    }
}));
