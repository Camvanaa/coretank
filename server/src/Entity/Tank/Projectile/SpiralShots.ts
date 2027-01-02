import { SERVER_TPS, VisualEventKind } from "../../../../../shared/src";
import { NameFlags, StyleFlags } from "../../../Const/Enums";
import type GameServer from "../../../Game";
import { Entity } from "../../../Native/Entity";
import { NameGroup } from "../../../Native/FieldGroups";
import { resolveSolidWalls, solidContact, wallsBetween } from "../../../Physics/SolidWalls";
import { canHitInArea, isShot, livingInCircle } from "../../../coretank/abilities/area";
import { triggerDendroCoresInCircle, triggerDendroCoresOnSegment } from "../../../coretank/elementCombat";
import { AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ, isTargetTargetableByAutoAim } from "../../../coretank/vision";
import type LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type Barrel from "../Barrel";
import { barrelKey } from "../barrelKey";
import TankBody from "../TankBody";
import type Bullet from "./Bullet";
import { Ranged } from "./StormShots";

/** Distinct ShellBurst color tags routed to client/src/render/spiralGear.ts without changing protocol enums. */
export const TIDE_BURST_COLOR = 0x2cc8f5;
export const BRIAR_BURST_COLOR = 0x45d66b;
export const FULMIN_BURST_COLOR = 0xa46eff;
export const SUNFLARE_BURST_COLOR = 0xff8428;

const FULMIN_ARC_BASE_COLOR = 0xb985ff;
const FULMIN_ARC_OVER_COLOR = 0xffe97a;

const alive = (unit: LivingEntity) => !!unit.hash && !unit.deletionAnimation && unit.healthData.values.health > 0.0001;

/** Shared base for the five Deep Spiral exclusive projectiles, preserving exact hit and owner attribution. */
abstract class SpiralShot extends Ranged {
    protected hitAt(unit: LivingEntity, share: number, ox: number, oy: number, kind: "projectile" | "explosion" = "projectile") {
        const pos = this.positionData.values, prevX = pos.x, prevY = pos.y;
        pos.x = ox;
        pos.y = oy;
        try {
            return this.hit(unit, share, kind);
        } finally {
            pos.x = prevX;
            pos.y = prevY;
        }
    }

    /** Snapshot cursor distance along the barrel axis, clamped to [minRange, this.remaining], like Splitcore. */
    protected lockCursorDistance(minRange: number) {
        const { mouse } = this.owner.inputs;
        if (this.customOrigin) {
            const { x, y } = this.positionData.values;
            this.remaining = Math.max(0, Math.min(this.remaining, Math.max(minRange, Math.hypot(mouse.x - x, mouse.y - y))));
            return;
        }
        const { x, y } = this.owner.positionData.values;
        const radius = Math.min(this.remaining, Math.max(minRange, Math.hypot(mouse.x - x, mouse.y - y)));
        const dx = this.positionData.values.x - x, dy = this.positionData.values.y - y;
        const c = Math.cos(this.movementAngle), s = Math.sin(this.movementAngle);
        const side = dy * c - dx * s;
        const travel = Math.sqrt(Math.max(0, radius * radius - side * side)) - dx * c - dy * s;
        if (travel < 0) {
            this.positionData.x += travel * c;
            this.positionData.y += travel * s;
        }
        this.remaining = Math.max(0, travel);
        resolveSolidWalls(this, x, y, true);
    }
}

// ============================================================================
// 1. Tidelance (潮汐炮 · Water) — Piercing hydro-spear + undertow crest crash
// ============================================================================

export class TideLance extends SpiralShot {
    public override detonateInPlace() { this.end(); }

    private readonly rules = this.barrelEntity.definition.bullet.tide!;
    private readonly pierced = new Set<LivingEntity>();
    private crested = false;

    public aim() {
        this.lockCursorDistance(this.rules.minRange);
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.crested || this.owner.isPhased() || !this.target(unit)) return true;
        if (this.pierced.has(unit)) return true;
        this.pierced.add(unit);
        this.hit(unit, 1);
        return true;
    }

    public override tick(tick: number) {
        super.tick(tick);
        if (!this.crested && this.remaining <= 0 && !this.wall) this.end();
    }

    protected override end() {
        if (this.crested || !this.hash || this.deletionAnimation || this.healthData.values.health <= 0) return;
        this.crested = true;
        const { x, y } = this.positionData.values;
        const { radius, surge, pull, heavy, slow, slowSec } = this.rules;
        if (this.allowed && !this.owner.isPhased() && this.game.arena.domeGrid?.at(x, y)?.kind !== "gate" && !this.game.arena.shortcutAt(x, y)) {
            const units = livingInCircle(this.game, x, y, radius, u => this.target(u));
            for (const unit of units) {
                const hit = this.hit(unit, surge, "explosion");
                if (!hit) continue;
                if (alive(unit)) {
                    unit.applyEffect("slow", { amount: slow, durationSec: slowSec, sourceKey: "tidelance" });
                    const dx = x - unit.positionData.values.x, dy = y - unit.positionData.values.y;
                    const dist = Math.hypot(dx, dy);
                    if (dist > 12) {
                        const mag = Math.min(pull, dist * 0.25);
                        const inAngle = Math.atan2(dy, dx);
                        if (TankBody.isTank(unit)) {
                            unit.sonicPush(inAngle, mag * 0.65);
                        } else if (unit.isDrone()) {
                            unit.addVelocity(inAngle, mag);
                        } else {
                            const share = unit.fieldPull(this.owner, heavy);
                            if (share > 0) unit.applyExternalKnockback(Math.cos(inAngle) * mag * share, Math.sin(inAngle) * mag * share);
                        }
                    }
                }
            }
            this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius, color: TIDE_BURST_COLOR, durationMs: 300 });
        }
        this.destroy();
    }
}

// ============================================================================
// 2. Briarburst (棘爆炮 · Grass) — Rooting bramble pod + combo thorn burst
// ============================================================================

const briarPods = new WeakMap<GameServer, Set<BriarSeed>>();

function podsOf(game: GameServer): Set<BriarSeed> {
    let set = briarPods.get(game);
    if (!set) briarPods.set(game, set = new Set());
    return set;
}

export class BriarSeed extends SpiralShot {
    public override detonateInPlace() { this.detonate(); }

    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.briar!;
    public get baseDamage() { return this.damagePerTick; }
    public readonly initialSize = this.physicsData.values.size;
    private host?: LivingEntity;
    private hostReloc = 0;
    private opened = 0;
    private totalTicks = 0;
    private intervalTicks = 0;
    private nextPulse = 0;
    private pulseShare = 0;
    private detonated = false;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.nameData.flags = NameFlags.hiddenName;
    }

    public override get chargesCapacitors() { return !this.grounded; }
    public override bend(angle: number) { if (!this.grounded) super.bend(angle); }

    public override getCollisionDamageAgainst(other: LivingEntity) {
        return super.getCollisionDamageAgainst(other) * this.rules.direct;
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (this.grounded) return true;
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || unit.damageReduction <= 0 || !this.target(unit)) return true;
        const struck = this.hit(unit, this.rules.direct);
        const { x, y } = unit.positionData.values;
        this.triggerNearbyPods(x, y);
        this.positionData.x = x;
        this.positionData.y = y;
        if (struck && alive(unit)) {
            this.host = unit;
            if (TankBody.isTank(unit)) this.hostReloc = unit.relocation;
        }
        if (!this.rootPod()) this.destroy(false);
        return true;
    }

    protected override end() {
        if (this.grounded) return;
        if (this.healthData.values.health <= 0) return this.destroy(false);
        const { x, y } = this.positionData.values;
        this.triggerNearbyPods(x, y);
        if (!this.rootPod()) this.destroy(false);
    }

    private triggerNearbyPods(x: number, y: number) {
        const set = briarPods.get(this.game);
        if (!set || !set.size) return;
        const reachSq = this.rules.radius * this.rules.radius;
        for (const pod of Array.from(set)) {
            if (pod === this || !pod.grounded || !pod.hash || pod.deletionAnimation || pod.detonated) continue;
            if (pod.owner !== this.owner || !pod.allowed) continue;
            const px = pod.positionData.values.x, py = pod.positionData.values.y;
            const dx = px - x, dy = py - y;
            if (dx * dx + dy * dy > reachSq) continue;
            if (wallsBetween(this.game, x, y, px, py)) continue;
            if (this.game.arena.domeGrid?.between({ x, y }, { x: px, y: py })) continue;
            pod.detonate();
        }
    }

    private rootPod(): boolean {
        const { x, y } = this.positionData.values;
        if (!this.canPlaceAt(x, y) || solidContact(this.game, x, y, 0)) return false;
        const { radius, duration, intervalSec, pulse } = this.rules;
        const total = Math.max(1, Math.ceil(duration * SERVER_TPS));
        const interval = Math.max(1, Math.ceil(intervalSec * SERVER_TPS));
        if (!this.place("briar", radius, total, "spiral")) return false;
        this.healthData.health = this.healthData.values.maxHealth;
        this.opened = this.game.tick;
        this.totalTicks = total;
        this.intervalTicks = interval;
        this.nextPulse = this.game.tick + interval;
        this.pulseShare = pulse / Math.max(1, Math.ceil(total / interval));
        podsOf(this.game).add(this);
        this.game.entities.weaponAreas.add(this);
        return true;
    }

    public beforeContacts(tick: number) {
        if (!this.hash || this.deletionAnimation || !this.allowed) return this.destroy(false);
        const host = this.host;
        if (host) {
            if (!alive(host)) {
                this.host = undefined;
                this.detonate();
                return;
            }
            if (TankBody.isTank(host) && host.relocation !== this.hostReloc) {
                this.host = undefined;
            } else {
                this.positionData.x = host.positionData.values.x;
                this.positionData.y = host.positionData.values.y;
            }
        }
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y) || this.game.arena.shortcutAt(x, y) || solidContact(this.game, x, y, 0)) {
            return this.destroy(false);
        }
        const left = this.opened + this.totalTicks - tick;
        this.physicsData.width = Math.max(0, left);
        if (left <= 0) {
            this.detonate();
            return;
        }
        if (tick >= this.nextPulse) {
            this.nextPulse += this.intervalTicks;
            if (!this.owner.isPhased()) {
                for (const unit of livingInCircle(this.game, x, y, this.rules.radius, u => this.target(u))) {
                    this.hit(unit, this.pulseShare);
                }
            }
        }
    }

    public detonate() {
        if (this.detonated || !this.hash || this.deletionAnimation) return;
        this.detonated = true;
        const { x, y } = this.positionData.values;
        const { radius, burst, thorns } = this.rules;
        if (this.allowed && !this.owner.isPhased() && this.game.arena.domeGrid?.at(x, y)?.kind !== "gate" && !this.game.arena.shortcutAt(x, y)) {
            for (const unit of livingInCircle(this.game, x, y, radius, u => this.target(u))) {
                this.hit(unit, burst, "explosion");
            }
            const hits = new WeakMap<ObjectEntity, Set<BriarThorn>>();
            const step = (Math.PI * 2) / thorns;
            for (let i = 0; i < thorns; i++) {
                const angle = this.movementAngle + i * step;
                const nx = x + Math.cos(angle) * 16, ny = y + Math.sin(angle) * 16;
                if (wallsBetween(this.game, x, y, nx, ny)) continue;
                if ((this.game.arena.domeGrid?.freeWay(x, y, nx, ny) ?? 1) < 1) continue;
                const thorn = new BriarThorn(this, hits, this.barrelEntity, this.tank, this.tankDefinition, angle);
                this.program?.guideFragment?.(thorn);
            }
            this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius, color: BRIAR_BURST_COLOR, durationMs: 280 });
        }
        this.destroy(false);
    }

    public override tick(tick: number) {
        if (!this.grounded) return super.tick(tick);
        if (!this.hash || !this.allowed) { this.destroy(false); return; }
        if (this.hasProgramTick && this.program) this.program.onTick(tick);
    }

    public override delete() {
        briarPods.get(this.game)?.delete(this);
        this.game.entities.weaponAreas.delete(this);
        super.delete();
    }
}

class BriarThorn extends SpiralShot {
    private readonly shot: number;

    constructor(seed: BriarSeed, private readonly hits: WeakMap<ObjectEntity, Set<BriarThorn>>, ...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        const { thornSpeed, thornRange, thornShare } = this.barrelEntity.definition.bullet.briar!;
        this.shot = seed.meterShotId;
        this.talents = seed.talents;
        this.inheritWind(seed);
        this.remaining = thornRange * (1 + (seed.talents?.range?.lifetime ?? 0) / 100);
        this.baseSpeed = this.baseAccel *= thornSpeed;
        this.positionData.values.x = seed.positionData.values.x;
        this.positionData.values.y = seed.positionData.values.y;
        this.physicsData.values.size = seed.initialSize * 0.54;
        this.styleData.values.color = seed.styleData.values.color;
        this.styleData.values.flags |= StyleFlags.isFragment;
        this.healthData.values.maxHealth = seed.healthData.values.maxHealth;
        this.healthData.values.health = seed.healthData.values.maxHealth;
        this.damagePerTick = seed.baseDamage * thornShare;
        this.hasCustomCollision = true;
    }

    public override getMeterShotId() { return this.shot; }

    public override shouldCollideWith(other: ObjectEntity) {
        const seen = this.hits.get(other);
        return !seen || seen.has(this) || seen.size < this.barrelEntity.definition.bullet.briar!.thornLimit;
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (!this.shouldCollideWith(unit)) return true;
        if (this.owner.isPhased() || !this.target(unit)) return true;
        const struck = this.hit(unit, 1);
        if (struck) {
            const seen = this.hits.get(unit);
            if (seen) seen.add(this);
            else this.hits.set(unit, new Set([this]));
        }
        this.destroy();
        return true;
    }
}

// ============================================================================
// 3. Fulminator (霆击炮 · Lightning) — Resonance charge + chain lightning
// ============================================================================

interface FulminState {
    stacks: number;
    until: number;
}

const fulminStates = new WeakMap<object, FulminState>();

export function fulminCharge(barrel: Barrel): number {
    return fulminStates.get(barrelKey(barrel))?.stacks ?? 0;
}

export function clearFulminCharge(barrel: Barrel): void {
    fulminStates.delete(barrelKey(barrel));
    barrel.charge = 0;
}

export function tickFulminCharge(barrel: Barrel, tick: number, canTriggerPassives: boolean): void {
    const key = barrelKey(barrel);
    const state = fulminStates.get(key);
    if (!state) return;
    if (!canTriggerPassives || tick >= state.until) {
        fulminStates.delete(key);
        barrel.charge = 0;
    }
}

function addFulminCharge(barrel: Barrel, tick: number, maxCharges: number, decaySec: number): void {
    if (!barrel.hash || barrel.deletionAnimation) return;
    const key = barrelKey(barrel);
    let state = fulminStates.get(key);
    if (!state) fulminStates.set(key, state = { stacks: 0, until: 0 });
    state.stacks = Math.min(maxCharges, state.stacks + 1);
    state.until = tick + Math.max(1, Math.ceil(decaySec * SERVER_TPS));
    barrel.charge = state.stacks;
}

function consumeFulminCharge(barrel: Barrel, maxCharges: number): boolean {
    const key = barrelKey(barrel);
    const state = fulminStates.get(key);
    if (!state || state.stacks < maxCharges) return false;
    fulminStates.delete(key);
    barrel.charge = 0;
    return true;
}

export class FulminBolt extends SpiralShot {
    private readonly rules = this.barrelEntity.definition.bullet.fulmin!;
    public readonly overcharged: boolean;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.overcharged = consumeFulminCharge(this.barrelEntity, this.rules.charges);
        if (this.overcharged) {
            this.styleData.values.flags |= StyleFlags.isFragment;
            this.physicsData.values.size *= 1.42;
        }
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || unit.damageReduction <= 0 || !this.target(unit)) return true;
        const directShare = this.overcharged ? this.rules.overcharge : 1;
        const struck = this.hit(unit, directShare);
        if (!struck) {
            this.destroy();
            return true;
        }
        if (!this.overcharged && this.allowed) {
            addFulminCharge(this.barrelEntity, this.game.tick, this.rules.charges, this.rules.decaySec);
        }
        const ux = unit.positionData.values.x, uy = unit.positionData.values.y;
        if (this.overcharged && !this.owner.isPhased() && this.game.arena.domeGrid?.at(ux, uy)?.kind !== "gate" && !this.game.arena.shortcutAt(ux, uy)) {
            const { blastRadius, blastShare } = this.rules;
            triggerDendroCoresInCircle(this.game, this, ux, uy, blastRadius, this.game.tick, { element: "lightning" });
            for (const other of livingInCircle(this.game, ux, uy, blastRadius, u => this.target(u))) {
                this.hitAt(other, blastShare, ux, uy, "explosion");
            }
            this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x: ux, y: uy, radius: blastRadius, color: FULMIN_BURST_COLOR, durationMs: 280 }, undefined, undefined, undefined, unit);
        }
        this.chainFrom(unit);
        this.destroy();
        return true;
    }

    private chainFrom(first: LivingEntity) {
        const jumps = this.overcharged ? this.rules.overJumps : this.rules.jumps;
        const reach = this.overcharged ? this.rules.overReach : this.rules.arcReach;
        const share = this.overcharged ? this.rules.overArc : this.rules.arcShare;
        const color = this.overcharged ? FULMIN_ARC_OVER_COLOR : FULMIN_ARC_BASE_COLOR;
        const seen = new Set<LivingEntity>([first]);
        let cur = first;
        for (let i = 0; i < jumps; i++) {
            const cx = cur.positionData.values.x, cy = cur.positionData.values.y;
            const candidates = livingInCircle(this.game, cx, cy, reach, u => {
                if (seen.has(u) || isShot(u) || !canHitInArea(this, u)) return false;
                const d = Math.hypot(u.positionData.values.x - cx, u.positionData.values.y - cy);
                if (d > reach) return false;
                if (wallsBetween(this.game, cx, cy, u.positionData.values.x, u.positionData.values.y)) return false;
                if (this.game.arena.domeGrid?.between({ x: cx, y: cy }, u.positionData.values)) return false;
                return isTargetTargetableByAutoAim(u, cx, cy, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ);
            });
            if (!candidates.length) break;
            candidates.sort((a, b) =>
                Math.hypot(a.positionData.values.x - cx, a.positionData.values.y - cy) -
                Math.hypot(b.positionData.values.x - cx, b.positionData.values.y - cy) || a.id - b.id);
            const next = candidates[0];
            seen.add(next);
            const to = { x: next.positionData.values.x, y: next.positionData.values.y };
            this.game.emitVisualEvent({
                kind: VisualEventKind.Arc,
                x: cx,
                y: cy,
                to,
                radius: Math.hypot(to.x - cx, to.y - cy),
                color,
                durationMs: 220,
            }, undefined, undefined, undefined, next);
            triggerDendroCoresOnSegment(this.game, this, cx, cy, to.x, to.y, 14, this.game.tick, { element: "lightning" });
            this.hitAt(next, share, cx, cy);
            cur = next;
        }
    }
}

// ============================================================================
// 4. Rimewheel (霜轮炮 · Ice) — Outbound pierce + hovering frost-saw + return
// ============================================================================

const RIME_RETURN_PATIENCE_SEC = 2.5;

export class RimeWheel extends SpiralShot {
    private readonly rules = this.barrelEntity.definition.bullet.rime!;
    private readonly outStruck = new Set<LivingEntity>();
    private readonly returnStruck = new Set<LivingEntity>();
    public phase: "out" | "hover" | "return" = "out";
    private hoverEnd = 0;
    private tickInterval = 0;
    private nextGrind = 0;
    private grindCount = 0;
    private maxGrinds = 0;
    private returnEnd = 0;
    private countedDown = false;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.physicsData.values.absorbtionFactor = 0;
        this.barrelEntity.droneCount++;
    }

    public aim() {
        this.lockCursorDistance(this.rules.minRange);
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || !this.target(unit)) return true;
        if (this.phase === "out") {
            if (!this.outStruck.has(unit)) {
                this.outStruck.add(unit);
                this.hit(unit, this.rules.outShare);
            }
        } else if (this.phase === "return") {
            if (!this.returnStruck.has(unit)) {
                this.returnStruck.add(unit);
                this.hit(unit, this.rules.returnShare);
            }
        }
        return true;
    }

    public override onSolidWallContact(_team?: Entity | null, nx = 0, ny = 0) {
        if (this.phase === "hover") return;
        if (this.phase === "out" && this.tryProgramBounce(nx, ny)) return;
        this.wall = true;
        this.setVelocity(0, 0);
    }

    protected override step(distance: number) {
        if (this.phase === "out") {
            super.step(distance);
            return;
        }
        if (this.phase === "hover") {
            this.setVelocity(0, 0);
            return;
        }
        const { x, y } = this.positionData.values, to = this.owner.positionData.values;
        const dx = to.x - x, dy = to.y - y, dist = Math.hypot(dx, dy);
        if (dist <= 1e-4) {
            this.setVelocity(0, 0);
            return;
        }
        const maxStep = this.baseAccel * this.rules.returnSpeed * this.windSpeed;
        const travel = Math.min(dist, maxStep);
        this.movementAngle = Math.atan2(dy, dx);
        this.setVelocity(this.movementAngle, travel / this.windSpeed);
    }

    protected override end() {
        if (this.phase === "out") {
            if (!this.hash || this.deletionAnimation || this.healthData.values.health <= 0) return;
            this.enterHover(this.game.tick);
        }
    }

    private pulseGrind() {
        if (this.grindCount >= this.maxGrinds) return;
        this.grindCount++;
        if (this.owner.isPhased()) return;
        const { x, y } = this.positionData.values;
        const { grindRadius, grindShare, freeze, slow, slowSec } = this.rules;
        for (const unit of livingInCircle(this.game, x, y, grindRadius, u => this.target(u))) {
            const hit = this.hit(unit, grindShare);
            if (hit && alive(unit)) {
                if (unit.isTankLikeTarget()) unit.applyEffect("freeze", { amount: freeze });
                unit.applyEffect("slow", { amount: slow, durationSec: slowSec, sourceKey: "rimewheel" });
            }
        }
    }

    private enterHover(tick: number) {
        this.phase = "hover";
        this.wall = false;
        this.remaining = Infinity;
        this.setVelocity(0, 0);
        const total = Math.max(1, Math.ceil(this.rules.hoverSec * SERVER_TPS));
        this.tickInterval = Math.max(1, Math.ceil(this.rules.tickSec * SERVER_TPS));
        this.maxGrinds = Math.max(1, Math.floor(this.rules.hoverSec / this.rules.tickSec + 1e-9));
        this.hoverEnd = tick + total;
        this.grindCount = 0;
        this.styleData.flags |= StyleFlags.isFragment;
        this.physicsData.width = total;
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y)?.kind !== "gate" && !this.game.arena.shortcutAt(x, y)) {
            this.pulseGrind();
        }
        this.nextGrind = tick + this.tickInterval;
    }

    private enterReturn(tick: number) {
        this.phase = "return";
        this.wall = false;
        this.remaining = Infinity;
        this.styleData.flags &= ~StyleFlags.isFragment;
        this.physicsData.width = 0;
        this.returnStruck.clear();
        this.returnEnd = tick + Math.max(1, Math.ceil(RIME_RETURN_PATIENCE_SEC * SERVER_TPS));
        this.step(0);
    }

    public override tick(tick: number) {
        if (!Entity.exists(this.barrelEntity) || !this.allowed) {
            this.destroy(false);
            return;
        }
        if (this.phase === "out") {
            super.tick(tick);
            if (this.phase === "out" && this.remaining <= 0 && !this.wall && alive(this)) this.enterHover(tick);
            return;
        }

        // Keep LivingEntity housekeeping without Ranged's straight-line velocity override.
        super.tick(tick);
        if (!alive(this)) return;

        const { x, y } = this.positionData.values;
        const ownerPos = this.owner.positionData.values;
        const domes = this.game.arena.domeGrid;

        if (this.phase === "hover") {
            this.setVelocity(0, 0);
            if (domes?.at(x, y)?.kind === "gate" || domes?.between(ownerPos, { x, y }) || this.game.arena.shortcutAt(x, y)) {
                this.destroy(false);
                return;
            }
            this.physicsData.width = Math.max(0, this.hoverEnd - tick);
            if (tick >= this.nextGrind && this.grindCount < this.maxGrinds) {
                this.nextGrind += this.tickInterval;
                this.pulseGrind();
            }
            if (tick >= this.hoverEnd) this.enterReturn(tick);
            return;
        }

        // Return phase
        if (this.wall || tick >= this.returnEnd || domes?.between(ownerPos, { x, y })) {
            this.destroy(false);
            return;
        }
        const dist = Math.hypot(ownerPos.x - x, ownerPos.y - y);
        const speed = this.baseAccel * this.rules.returnSpeed * this.windSpeed;
        if (dist <= this.owner.physicsData.values.size + speed) {
            this.destroy(false);
            return;
        }
        this.movementAngle = Math.atan2(ownerPos.y - y, ownerPos.x - x);
        this.setVelocity(this.movementAngle, speed / this.windSpeed);
    }

    public override delete() {
        if (!this.countedDown) {
            this.countedDown = true;
            this.barrelEntity.droneCount = Math.max(0, this.barrelEntity.droneCount - 1);
        }
        super.delete();
    }
}

// ============================================================================
// 5. Sunflare (日冕炮 · Fire) — Scorching aura core + delayed corona nova ring
// ============================================================================

export class SunflareCore extends SpiralShot {
    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.flare!;
    private readonly auraIntervalTicks = Math.max(1, Math.ceil(this.rules.auraIntervalSec * SERVER_TPS));
    private nextAura = this.spawnTick + 1;
    private due = 0;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.nameData.flags = NameFlags.hiddenName;
    }

    public override get chargesCapacitors() { return !this.grounded; }
    public override bend(angle: number) { if (!this.grounded) super.bend(angle); }

    public override tryCustomImpact(unit: LivingEntity) {
        if (this.grounded) return true;
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || unit.damageReduction <= 0 || !this.target(unit)) return true;
        this.hit(unit, 1);
        if (!this.leaveCorona()) this.destroy(false);
        return true;
    }

    protected override end() {
        if (this.grounded) return;
        if (this.healthData.values.health <= 0 || !this.leaveCorona()) this.destroy(false);
    }

    private leaveCorona(): boolean {
        const { x, y } = this.positionData.values;
        if (!this.canPlaceAt(x, y) || solidContact(this.game, x, y, 0)) return false;
        const { outerRadius, delaySec } = this.rules;
        const delayTicks = Math.max(1, Math.ceil(delaySec * SERVER_TPS));
        if (!this.place("corona", outerRadius, delayTicks, "spiral")) return false;
        this.healthData.health = this.healthData.values.maxHealth;
        this.due = this.game.tick + delayTicks;
        this.game.entities.weaponAreas.add(this);
        return true;
    }

    public beforeContacts(tick: number) {
        if (!this.hash || this.deletionAnimation || !this.allowed) return this.destroy(false);
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y) || this.game.arena.shortcutAt(x, y) || solidContact(this.game, x, y, 0)) {
            return this.destroy(false);
        }
        const left = this.due - tick;
        this.physicsData.width = Math.max(0, left);
        if (left > 0) return;

        this.detonateInPlace();
    }

    public override detonateInPlace() {
        const { x, y } = this.positionData.values, { tick } = this.game;
        if (!this.owner.isPhased()) {
            const { innerRadius, outerRadius, novaShare, ringBonus } = this.rules;
            triggerDendroCoresInCircle(this.game, this, x, y, outerRadius, tick, { element: "fire" });
            for (const unit of livingInCircle(this.game, x, y, outerRadius, u => this.target(u))) {
                const dist = Math.hypot(unit.positionData.values.x - x, unit.positionData.values.y - y);
                const share = dist >= innerRadius ? novaShare * (1 + ringBonus) : novaShare;
                this.hit(unit, share, "explosion");
            }
            this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius: outerRadius, color: SUNFLARE_BURST_COLOR, durationMs: 320 });
        }
        this.destroy(false);
    }

    public override tick(tick: number) {
        if (this.grounded) {
            if (!this.hash || !this.allowed) { this.destroy(false); return; }
            if (this.hasProgramTick && this.program) this.program.onTick(tick);
            return;
        }
        super.tick(tick);
        if (!alive(this) || this.grounded || tick < this.nextAura) return;
        this.nextAura = tick + this.auraIntervalTicks;
        if (!this.allowed || this.owner.isPhased()) return;
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y)?.kind === "gate" || this.game.arena.shortcutAt(x, y)) return;
        triggerDendroCoresInCircle(this.game, this, x, y, this.rules.auraRadius, tick, { element: "fire" });
        for (const unit of livingInCircle(this.game, x, y, this.rules.auraRadius, u => this.target(u))) {
            this.hit(unit, this.rules.auraShare);
        }
    }

    public override delete() {
        if (this.grounded) this.game.entities.weaponAreas.delete(this);
        super.delete();
    }
}
