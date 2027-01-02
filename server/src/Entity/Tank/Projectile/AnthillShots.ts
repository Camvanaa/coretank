import { pvp, SERVER_TPS, TetherKind, VisualEventKind, WEAPON_BY_ID, type WeaponProfile } from "../../../../../shared/src";
import { EntityTags, NameFlags, PhysicsFlags, PositionFlags, StyleFlags } from "../../../Const/Enums";
import type { TankDefinition } from "../../../Const/TankDefinitions";
import { Entity } from "../../../Native/Entity";
import { NameGroup } from "../../../Native/FieldGroups";
import { resolveSolidWalls, solidContact, wallsBetween } from "../../../Physics/SolidWalls";
import { isShot, livingInCircle } from "../../../coretank/abilities/area";
import type { ActiveTether } from "../../../coretank/abilities/types";
import { computeSettledDamage } from "../../../coretank/damage";
import { triggerDendroCoresInCircle } from "../../../coretank/elementCombat";
import {
    computeProjectileAttackMultiplier,
    computeProjectileShieldThreat,
    doesProjectileBypassShield,
    pastShields,
    settleBarrierProjectile,
} from "../../../coretank/shields/absorption";
import { obbIntersectsOBB, sweptCircleIntersectsOBB } from "../../../coretank/shields/geometry";
import { AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ, isSeekerBlinded, isTargetTargetableByAutoAim } from "../../../coretank/vision";
import LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type Barrel from "../Barrel";
import TankBody, { type BarrelBase } from "../TankBody";
import type { Origin } from "../../../coretank/program/types";
import type Bullet from "./Bullet";
import { fly, markLanding, TOP } from "./lob";
import { Wind } from "./StormDefense";
import { Ranged, StormShot } from "./StormShots";

/** Distinct ShellBurst & TetherKind.Duel color tags routed to client/src/render/anthillGear.ts without changing protocol enums. */
export const ACID_SPLASH_COLOR = 0x36dfd2;
export const LEAF_SHATTER_COLOR = 0x56c95e;
export const PHEROMONE_BURST_COLOR = 0x4ae0b5;
export const PHEROMONE_MARK_COLOR = 0x48c9a9;
export const BROOD_HATCH_COLOR = 0xdba046;

const ACID_MIN_FLIGHT = 10;
const LEAF_CORE_RADIUS = 26;
const MAX_BROOD_ANT_LIFE_TICKS = 6 * SERVER_TPS;

const alive = (unit: LivingEntity) => !!unit.hash && !unit.deletionAnimation && unit.healthData.values.health > 0.0001;

// ============================================================================
// Shared Pheromone Mark Registry (squad-shared summon vuln)
// ============================================================================

interface PheromoneMark {
    readonly target: LivingEntity;
    untilTick: number;
    vuln: number;
    tankVuln: number;
    readonly tether: ActiveTether;
}

const pheromoneStates = new WeakMap<TankBody, PheromoneTankState>();
const targetPheromoneStates = new WeakMap<LivingEntity, Set<PheromoneTankState>>();

function addTargetMark(target: LivingEntity, state: PheromoneTankState): void {
    let set = targetPheromoneStates.get(target);
    if (!set) targetPheromoneStates.set(target, set = new Set());
    set.add(state);
}

function removeTargetMark(target: LivingEntity, state: PheromoneTankState): void {
    const set = targetPheromoneStates.get(target);
    if (!set) return;
    set.delete(state);
    if (set.size === 0) targetPheromoneStates.delete(target);
}

class PheromoneTankState {
    public readonly marks: PheromoneMark[] = [];
    public registered = false;

    constructor(public readonly owner: TankBody) {}

    public prune(tick: number): void {
        const owner = this.owner;
        const ownerOk = alive(owner) && !owner.inTransit && !owner.cameraEntity.getClient()?.terminated;
        const ownerTeam = owner.relationsData.values.team;
        for (let i = this.marks.length - 1; i >= 0; i--) {
            const mark = this.marks[i];
            const target = mark.target;
            const invalid =
                !ownerOk ||
                tick >= mark.untilTick ||
                !alive(target) ||
                target.isPhased() ||
                (ownerTeam !== null && target.relationsData.values.team === ownerTeam) ||
                owner.game.arena.domeGrid?.at(target.positionData.values.x, target.positionData.values.y)?.kind === "gate" ||
                !!owner.game.arena.domeGrid?.between(owner.positionData.values, target.positionData.values);
            if (invalid) {
                owner.game.dropTether(mark.tether);
                removeTargetMark(target, this);
                this.marks.splice(i, 1);
            }
        }
        if (this.marks.length === 0 && this.registered) {
            this.registered = false;
            owner.game.entities.weaponAreas.delete(this);
        }
    }

    public beforeContacts(tick: number): void {
        this.prune(tick);
    }

    public clear(): void {
        for (let i = 0; i < this.marks.length; i++) {
            const mark = this.marks[i];
            this.owner.game.dropTether(mark.tether);
            removeTargetMark(mark.target, this);
        }
        this.marks.length = 0;
        if (this.registered) {
            this.registered = false;
            this.owner.game.entities.weaponAreas.delete(this);
        }
    }
}

function markPheromoneTarget(
    owner: TankBody,
    target: LivingEntity,
    rules: NonNullable<WeaponProfile["pheromone"]>,
    tick: number,
): void {
    if (!alive(owner) || owner.inTransit || owner.cameraEntity.getClient()?.terminated || !alive(target)) return;
    let state = pheromoneStates.get(owner);
    if (!state) pheromoneStates.set(owner, state = new PheromoneTankState(owner));
    state.prune(tick);

    const durTicks = Math.max(1, Math.ceil(rules.duration * SERVER_TPS));
    const untilTick = tick + durTicks;
    const vuln = Math.max(0, rules.vuln);
    const tankVuln = Math.max(0, rules.tankVuln);

    const existing = state.marks.find(m => m.target === target);
    if (existing) {
        existing.untilTick = Math.max(existing.untilTick, untilTick);
        existing.vuln = Math.max(existing.vuln, vuln);
        existing.tankVuln = Math.max(existing.tankVuln, tankVuln);
    } else {
        const tether = owner.game.addTether(owner, target, TetherKind.Duel, PHEROMONE_MARK_COLOR);
        state.marks.push({ target, untilTick, vuln, tankVuln, tether });
        addTargetMark(target, state);
    }

    if (!state.registered && state.marks.length > 0) {
        state.registered = true;
        owner.game.entities.weaponAreas.add(state);
    }
}

export function activePheromoneCount(owner: LivingEntity, tick: number): number {
    if (!TankBody.isTank(owner)) return 0;
    const state = pheromoneStates.get(owner);
    if (!state || state.marks.length === 0) return 0;
    state.prune(tick);
    return state.marks.length;
}

export function hasPheromoneMarks(owner: LivingEntity, tick: number): boolean {
    return activePheromoneCount(owner, tick) > 0;
}

export function isPheromoneMarkedBy(owner: LivingEntity, target: ObjectEntity, tick: number): boolean {
    if (!TankBody.isTank(owner)) return false;
    const state = pheromoneStates.get(owner);
    if (!state || state.marks.length === 0) return false;
    state.prune(tick);
    for (let i = 0; i < state.marks.length; i++) {
        if (state.marks[i].target === target) return true;
    }
    return false;
}

/**
 * Separate summon-only vulnerability (+30% vs non-tank targets, +15% vs player tanks) granted by the
 * attacker's own or a same-map squadmate's active pheromone mark. Never stacks across multiple markers.
 */
export function summonVulnerabilityFor(attackerOwner: LivingEntity, target: LivingEntity, tick: number): number {
    if (!TankBody.isTank(attackerOwner)) return 0;
    const states = targetPheromoneStates.get(target);
    if (!states || states.size === 0) return 0;
    if (!alive(target) || target.isPhased()) return 0;
    const attackerTeam = attackerOwner.relationsData.values.team;
    if (attackerTeam !== null && target.relationsData.values.team === attackerTeam) return 0;
    if (attackerOwner.game.arena.domeGrid?.between(attackerOwner.positionData.values, target.positionData.values)) return 0;

    const isPlayerTank = (target.entityTags & EntityTags.isTank) !== 0;
    let mates: TankBody[] | undefined;
    let best = 0;
    for (const state of Array.from(states)) {
        state.prune(tick);
        const mark = state.marks.find(m => m.target === target);
        if (!mark) continue;
        if (
            state.owner !== attackerOwner &&
            !(mates ??= attackerOwner.game.arena.matesOf(attackerOwner)).includes(state.owner)
        ) {
            continue;
        }
        const rate = isPlayerTank ? mark.tankVuln : mark.vuln;
        if (rate > best) best = rate;
    }
    return best;
}

/** Visible to the marker tank and its active same-map squad members; hidden from enemies and non-squad players. Read-only for safe Camera iteration. */
export function canSeePheromoneMark(
    viewer: LivingEntity,
    marker: ObjectEntity,
    target: ObjectEntity,
    tick: number,
): boolean {
    if (!TankBody.isTank(viewer) || !TankBody.isTank(marker) || !LivingEntity.isLive(target)) return false;
    if (!alive(marker) || marker.inTransit || marker.cameraEntity.getClient()?.terminated) return false;
    const state = pheromoneStates.get(marker);
    if (!state || state.marks.length === 0) return false;
    const mark = state.marks.find(m => m.target === target);
    if (!mark || tick >= mark.untilTick || !alive(target) || target.isPhased()) return false;
    const markerTeam = marker.relationsData.values.team;
    if (markerTeam !== null && target.relationsData.values.team === markerTeam) return false;
    if (marker.game.arena.domeGrid?.at(target.positionData.values.x, target.positionData.values.y)?.kind === "gate") return false;
    if (marker.game.arena.domeGrid?.between(marker.positionData.values, target.positionData.values)) return false;
    if (viewer.game.arena.domeGrid?.between(viewer.positionData.values, target.positionData.values)) return false;
    return marker === viewer || viewer.game.arena.matesOf(marker).includes(viewer);
}

// ============================================================================
// Shared Brood Ant Registry
// ============================================================================

const tankBroodAnts = new WeakMap<TankBody, BroodAnt[]>();

function pruneAnts(list: BroodAnt[]): void {
    for (let i = list.length - 1; i >= 0; i--) {
        if (!alive(list[i])) list.splice(i, 1);
    }
}

function registerBroodAnt(owner: TankBody, ant: BroodAnt): void {
    let list = tankBroodAnts.get(owner);
    if (!list) tankBroodAnts.set(owner, list = []);
    pruneAnts(list);
    list.push(ant);
}

function unregisterBroodAnt(owner: TankBody, ant: BroodAnt): void {
    const list = tankBroodAnts.get(owner);
    if (!list) return;
    const idx = list.indexOf(ant);
    if (idx >= 0) list.splice(idx, 1);
}

export function activeBroodAntCount(owner: LivingEntity): number {
    if (!TankBody.isTank(owner)) return 0;
    const list = tankBroodAnts.get(owner);
    if (!list) return 0;
    pruneAnts(list);
    return list.length;
}

export function clearAnthillOwnerState(owner: LivingEntity): void {
    if (!TankBody.isTank(owner)) return;
    const pState = pheromoneStates.get(owner);
    if (pState) {
        pState.clear();
        pheromoneStates.delete(owner);
    }
    const ants = tankBroodAnts.get(owner);
    if (ants) {
        const snap = ants.slice();
        ants.length = 0;
        tankBroodAnts.delete(owner);
        for (let i = 0; i < snap.length; i++) {
            if (snap[i].hash) snap[i].destroy(false);
        }
    }
}

LivingEntity.anthillHooks = {
    hasMarks: hasPheromoneMarks,
    isMarkedBy: isPheromoneMarkedBy,
    summonVulnFor: summonVulnerabilityFor,
    isPheromoneColor: (color: number) => color === PHEROMONE_MARK_COLOR,
    canSeeMark: canSeePheromoneMark,
    clearOwner: clearAnthillOwnerState,
};

// ============================================================================
// Shared base for ranged Ant Nest shots
// ============================================================================

abstract class AnthillShot extends Ranged {
    /** Snapshot cursor distance along the barrel axis, clamped to [minRange, this.remaining]. */
    protected lockCursorDistance(minRange: number): void {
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
// 1. Acid Sprayer (蚁酸炮 · Water) — Lobbed acid glob + non-stacking vuln pool
// ============================================================================

export class AcidShell extends StormShot {
    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.acid!;
    private readonly acidKey = `acidsprayer:${this.rules.vuln}`;
    private readonly from: { readonly x: number; readonly y: number };
    private readonly launchRadius: number;
    private readonly flight: number;
    private elapsed = 0;
    private opened = 0;
    private totalTicks = 0;
    private intervalTicks = 0;
    private nextPulse = 0;
    private pulseShare = 0;

    /** Target point along the barrel direction at cursor distance, walking back out of walls/shortcuts. */
    public static target(barrel: Barrel, tank: BarrelBase, origin?: Origin, fromPayload = false): { x: number; y: number } | null {
        const { definition, game } = barrel;
        const rules = definition.bullet.acid!;
        const basePos = fromPayload && origin ? origin : tank.getWorldPosition();
        const { x, y } = basePos, { mouse } = tank.inputs;
        const lifetime = 1 + ((tank.rootParent as LivingEntity).talents?.range?.lifetime ?? 0) / 100;
        const { leftX, rightX, topY, bottomY } = game.arena.arenaData.values;
        const minRange = rules.minRange;
        const maxRange = rules.range * lifetime;
        const angle = origin ? origin.angle : tank.getWorldAngle() + definition.angle;
        const desired = Math.max(minRange, Math.min(maxRange, Math.hypot(mouse.x - x, mouse.y - y)));

        for (let d = desired; d >= minRange; d -= 25) {
            const point = { x: x + d * Math.cos(angle), y: y + d * Math.sin(angle) };
            if (point.x < leftX || point.x > rightX || point.y < topY || point.y > bottomY) continue;
            if (game.arena.domeGrid?.between({ x, y }, point)) return null;
            if (game.arena.domeGrid?.at(point.x, point.y)?.kind === "gate") continue;
            if (game.arena.shortcutAt(point.x, point.y)) continue;
            if (game.arena.walls?.isWall(point.x, point.y) || solidContact(game, point.x, point.y, 0)) continue;
            return point;
        }
        return null;
    }

    public static poolAt(barrel: Barrel, tank: TankBody, origin: Origin): void {
        const shell = new AcidShell(barrel, tank, tank.definition, origin.angle, origin, origin, true);
        tank.game.entities.markProgramShot(shell);
        if (tank.talents) shell.applyTalents(tank.talents);
        shell.land(tank.game.tick, origin, true);
    }

    public constructor(
        barrel: Barrel,
        tank: BarrelBase,
        tankDefinition: TankDefinition | null,
        shootAngle: number,
        private readonly to: { readonly x: number; readonly y: number },
        origin?: Origin,
        poolOnly = false,
    ) {
        super(barrel, tank, tankDefinition, shootAngle, origin);
        this.nameData.flags = NameFlags.hiddenName;
        const { x, y } = this.positionData.values;
        this.from = { x, y };
        this.launchRadius = this.physicsData.values.size;
        this.flight = Math.max(ACID_MIN_FLIGHT, Math.ceil(Math.hypot(to.x - x, to.y - y) / Math.max(1, barrel.bulletAccel)));
        this.lifeLength = Infinity;
        this.baseSpeed = this.baseAccel = 0;
        this.hasCustomCollision = true;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.styleData.values.zIndex = TOP;
        if (!poolOnly && to !== origin) markLanding(this, to, this.rules.radius, barrel.programPace?.duration(this.flight) ?? this.flight);
    }

    public override get chargesCapacitors() { return !this.grounded; }
    public override bend(angle: number) { if (!this.grounded) super.bend(angle); }
    public override canDirectTriggerDendroCore() { return false; }
    public override shouldCollideWith(other: ObjectEntity) { return !this.grounded && other instanceof Wind; }
    public override collidesWithOutline() { return false; }
    public override applyPhysics() {}

    public override tick(tick: number) {
        if (!this.hash || !this.allowed || this.deletionAnimation) return this.destroy(false);
        if (this.hasProgramTick && this.program) {
            this.program.onTick(tick);
            if (!this.hash || this.deletionAnimation) return;
        }
        if (this.grounded) return;
        if (tick > this.spawnTick) this.elapsed += this.windSpeed * (this.barrelEntity.programPace?.step(tick - this.spawnTick) ?? 1);
        const t = Math.min(1, this.elapsed / this.flight);
        fly(this, this.from, this.to, t, this.launchRadius);
        if (t < 1) return;
        this.land(tick);
    }

    private applyAcidVulnerability(unit: LivingEntity, tick: number): void {
        if (!alive(unit) || unit.isPhased()) return;
        const durSec = Math.max(0.44, this.rules.intervalSec + 0.08);
        // Throttle only pools of the same strength, using their own expiry so cleansing also resets the throttle.
        const refreshTicks = Math.max(4, Math.floor(this.intervalTicks * 0.75));
        const left = (unit._effects?.deathmarkUntil(this.acidKey) ?? 0) - tick;
        if (left > Math.max(2, durSec * SERVER_TPS - refreshTicks)) return;
        unit.applyEffect("deathmark", { amount: this.rules.vuln, durationSec: durSec, sourceKey: this.acidKey });
    }

    public override detonateInPlace() { this.land(this.game.tick, this.positionData.values); }

    private land(tick: number, { x, y } = this.to, poolOnly = false): void {
        const { arena } = this.game;
        if (
            !this.allowed ||
            arena.walls?.isWall(x, y) ||
            solidContact(this.game, x, y, 0) ||
            arena.domeGrid?.at(x, y)?.kind === "gate" ||
            arena.shortcutAt(x, y)
        ) {
            this.destroy(false);
            return;
        }
        this.positionData.x = x;
        this.positionData.y = y;
        this.program?.markLanded();
        if (!this.hash) return;

        const { radius, direct, duration, intervalSec, pool } = this.rules;
        const total = Math.max(1, Math.ceil(duration * SERVER_TPS));
        const interval = Math.max(1, Math.ceil(intervalSec * SERVER_TPS));
        this.totalTicks = total;
        this.intervalTicks = interval;

        if (!poolOnly && !this.owner.isPhased()) {
            triggerDendroCoresInCircle(this.game, this, x, y, radius, tick);
            for (const unit of livingInCircle(this.game, x, y, radius, u => this.target(u))) {
                const hit = this.hit(unit, direct, "explosion");
                if (hit && alive(unit)) this.applyAcidVulnerability(unit, tick);
            }
            this.game.emitVisualEvent({
                kind: VisualEventKind.ShellBurst,
                x,
                y,
                radius,
                color: ACID_SPLASH_COLOR,
                durationMs: 260,
            });
        }

        if (!this.canPlaceAt(x, y)) {
            this.destroy(false);
            return;
        }
        if (!this.place("acid", radius, total, "anthill")) {
            this.destroy(false);
            return;
        }
        this.styleData.zIndex = 0;
        this.healthData.health = this.healthData.values.maxHealth;
        this.opened = tick;
        this.nextPulse = tick + interval;
        this.pulseShare = pool / Math.max(1, Math.ceil(total / interval));
        this.game.entities.weaponAreas.add(this);
    }

    public beforeContacts(tick: number): void {
        if (!this.hash || this.deletionAnimation || !this.allowed) return this.destroy(false);
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y) || this.game.arena.shortcutAt(x, y) || solidContact(this.game, x, y, 0)) {
            return this.destroy(false);
        }
        const left = this.opened + this.totalTicks - tick;
        this.physicsData.width = Math.max(0, left);
        if (left <= 0) {
            this.destroy(false);
            return;
        }
        if (this.owner.isPhased()) return;

        const doPulse = tick >= this.nextPulse;
        if (doPulse) this.nextPulse += this.intervalTicks;

        for (const unit of livingInCircle(this.game, x, y, this.rules.radius, u => this.target(u))) {
            this.applyAcidVulnerability(unit, tick);
            if (doPulse) this.hit(unit, this.pulseShare);
        }
    }

    public override delete() {
        this.game.entities.weaponAreas.delete(this);
        super.delete();
    }
}

// ============================================================================
// 2. Leafblade (切叶炮 · Grass) — Wide slow leaf slicing enemies & blocking enemy shots
// ============================================================================

export class LeafBlade extends AnthillShot {
    private readonly rules = this.barrelEntity.definition.bullet.leaf!;
    private readonly sliceIntervalTicks: number;
    private readonly sliceNext = new WeakMap<LivingEntity, number>();
    private readonly sliceCount = new WeakMap<LivingEntity, number>();
    private readonly maxGuardHealth: number;
    private guardHealth: number;
    private shattered = false;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.hasCustomCollision = true;
        this.hasCustomNarrowPhase = true;
        this.physicsData.values.size = LEAF_CORE_RADIUS;
        this.broadphasePadding = Math.max(0, this.rules.span * 0.5 - LEAF_CORE_RADIUS);
        this.physicsData.values.pushFactor = 0;
        this.physicsData.values.absorbtionFactor = 0;

        const mode = this.game.arena?.multipliers ?? pvp;
        const plateBase = WEAPON_BY_ID.shieldplate.rarities[this.rarity].health! * mode.plate[this.rarity];
        this.maxGuardHealth = Math.max(1, plateBase * this.rules.guard);
        this.guardHealth = this.maxGuardHealth;
        this.physicsData.values.width = 100;
        this.sliceIntervalTicks = Math.max(1, Math.ceil(this.rules.sliceIntervalSec * SERVER_TPS));
    }

    public get remainingGuard(): number { return this.guardHealth; }
    public get maxGuard(): number { return this.maxGuardHealth; }

    protected override receiveKnockback() {}

    public override shouldCollideWith(other: ObjectEntity): boolean {
        if (this.shattered) return false;
        if ((other.physicsData.values.flags & PhysicsFlags.isSolidWall) !== 0) return true;
        // Strictly ignore allies and friendly projectiles.
        if (other.relationsData.values.team === this.relationsData.values.team) return false;
        if (other.isProjectile()) {
            return LivingEntity.isLive(other) && other.physicsData.values.sides > 0 && !doesProjectileBypassShield(other);
        }
        return true;
    }

    public override customIsCollidingWith(other: ObjectEntity): boolean | null {
        if (this.shattered) return false;
        if ((other.physicsData.values.flags & PhysicsFlags.isSolidWall) !== 0) return null;
        const q = this.positionData.values;
        const ox = other.positionData.values.x, oy = other.positionData.values.y;
        if (wallsBetween(this.game, q.x, q.y, ox, oy)) return false;
        const obbAngle = this.movementAngle + Math.PI * 0.5;
        const halfL = this.rules.span * 0.5;
        const halfW = this.rules.thickness * 0.5;
        if (other instanceof LeafBlade) {
            return obbIntersectsOBB(
                q.x, q.y, obbAngle, halfL, halfW,
                ox, oy, other.movementAngle + Math.PI * 0.5, other.rules.span * 0.5, other.rules.thickness * 0.5,
            );
        }
        const owf = LivingEntity.isLive(other) ? other.windSpeed : 1;
        const relVx = other.velocity.x * owf - this.velocity.x * this.windSpeed;
        const relVy = other.velocity.y * owf - this.velocity.y * this.windSpeed;
        return sweptCircleIntersectsOBB(
            ox, oy, ox - relVx, oy - relVy, Math.max(1, other.physicsData.values.size),
            q.x, q.y, obbAngle, halfL, halfW,
        );
    }

    private soakEnemyShot(shot: LivingEntity, threatOverride?: number): void {
        if (this.shattered || !alive(this)) return;
        const rawThreat = threatOverride ?? computeProjectileShieldThreat(shot);
        const scaledThreat = rawThreat * shot.plateDamageFactor * shot.damageFactor(this, "shield");
        if (scaledThreat <= 0) return;

        const absorbed = Math.min(this.guardHealth, scaledThreat);
        this.guardHealth = Math.max(0, this.guardHealth - absorbed);
        const passed = absorbed >= scaledThreat - 1e-6 ? 0 : (scaledThreat - absorbed) / scaledThreat;

        if (!(shot instanceof LeafBlade)) {
            settleBarrierProjectile(shot, passed);
        }

        this.physicsData.width = Math.max(0, Math.ceil(100 * this.guardHealth / this.maxGuardHealth));
        if (this.lastDamageAnimationTick !== this.game.tick) {
            this.styleData.flags ^= StyleFlags.hasBeenDamaged;
            this.lastDamageAnimationTick = this.game.tick;
        }
        if (this.guardHealth <= 1e-4) {
            this.shatter();
        }
    }

    public override tryCustomImpact(unit: LivingEntity): boolean {
        if (this.shattered || !alive(this)) return true;
        if (unit.isShield()) return false;
        if (unit.relationsData.values.team === this.relationsData.values.team) return true;

        if (unit.isProjectile()) {
            if (doesProjectileBypassShield(unit)) return true;
            if (unit instanceof LeafBlade) {
                const threatA = computeProjectileShieldThreat(unit);
                const threatB = computeProjectileShieldThreat(this);
                this.soakEnemyShot(unit, threatA);
                if (alive(unit)) unit.soakEnemyShot(this, threatB);
            } else {
                this.soakEnemyShot(unit);
            }
            return true;
        }

        if (this.owner.isPhased() || !this.target(unit)) return true;
        const tick = this.game.tick;
        const count = this.sliceCount.get(unit) ?? 0;
        if (count >= this.rules.maxSlices || tick < (this.sliceNext.get(unit) ?? 0)) return true;

        this.sliceCount.set(unit, count + 1);
        this.sliceNext.set(unit, tick + this.sliceIntervalTicks);
        this.hit(unit, this.rules.sliceShare);
        return true;
    }

    private shatter(): void {
        if (this.shattered) return;
        this.shattered = true;
        const { x, y } = this.positionData.values;
        this.game.emitVisualEvent({
            kind: VisualEventKind.ShellBurst,
            x,
            y,
            radius: this.rules.span * 0.6,
            color: LEAF_SHATTER_COLOR,
            durationMs: 260,
        });
        this.destroy(true);
    }

    protected override end() {
        if (this.wall) this.shatter();
        else this.destroy(true);
    }
}

// ============================================================================
// 3. Pheromone Gun (信息素炮 · Wind) — Mark targets for own summons/turrets/homing
// ============================================================================

export class PheromoneDart extends AnthillShot {
    private readonly rules = this.barrelEntity.definition.bullet.pheromone!;

    public override tryCustomImpact(unit: LivingEntity): boolean {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || unit.damageReduction <= 0 || !this.target(unit)) return true;

        const struck = this.hit(unit, 1);
        if (
            struck &&
            alive(unit) &&
            this.allowed &&
            !unit.isProjectile() &&
            !unit.isShield() &&
            !unit.isCover() &&
            this.game.arena.domeGrid?.at(unit.positionData.values.x, unit.positionData.values.y)?.kind !== "gate"
        ) {
            markPheromoneTarget(this.owner, unit, this.rules, this.game.tick);
            const { x, y } = unit.positionData.values;
            this.game.emitVisualEvent({
                kind: VisualEventKind.ShellBurst,
                x,
                y,
                radius: unit.physicsData.values.size + 36,
                color: PHEROMONE_BURST_COLOR,
                durationMs: 240,
            });
        }
        this.destroy();
        return true;
    }
}

// ============================================================================
// 4. Brood Cannon (孵化炮 · Physical) — Cursor-locked egg -> 2 short-lived chasing ants
// ============================================================================

export class BroodEgg extends AnthillShot {
    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.brood!;
    public get baseDamage() { return this.damagePerTick; }
    public readonly baseHealth = this.healthData.values.maxHealth;
    private hatchAt = 0;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.nameData.flags = NameFlags.hiddenName;
    }

    public aim(): void {
        this.lockCursorDistance(this.rules.minRange);
    }

    public override get chargesCapacitors() { return !this.grounded; }
    public override bend(angle: number) { if (!this.grounded) super.bend(angle); }

    public override tryCustomImpact(unit: LivingEntity): boolean {
        if (this.grounded) return true;
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || unit.damageReduction <= 0 || !this.target(unit)) return true;
        this.hit(unit, this.rules.direct);
        if (!this.startIncubation()) this.destroy(false);
        return true;
    }

    public override tick(tick: number) {
        if (this.grounded) {
            if (!this.hash || !this.allowed) { this.destroy(false); return; }
            if (this.hasProgramTick && this.program) this.program.onTick(tick);
            return;
        }
        super.tick(tick);
        if (!this.grounded && this.remaining <= 0 && !this.wall && alive(this)) this.end();
    }

    protected override end() {
        if (this.grounded) return;
        if (this.healthData.values.health <= 0 || !this.startIncubation()) this.destroy(false);
    }

    public impact() {
        this.end();
    }

    private startIncubation(): boolean {
        const { x, y } = this.positionData.values;
        if (!this.allowed || solidContact(this.game, x, y, 0) || this.game.arena.walls?.isWall(x, y)) return false;
        const hatchTicks = Math.max(1, Math.ceil(this.rules.hatchSec * SERVER_TPS));
        const eggRadius = Math.max(18, this.physicsData.values.size * 1.1);
        if (!this.place("egg", eggRadius, hatchTicks, "anthill")) return false;
        this.healthData.health = this.healthData.values.maxHealth;
        this.hatchAt = this.game.tick + hatchTicks;
        this.program?.markLanded();
        if (!this.hash) return false;
        this.game.entities.weaponAreas.add(this);
        return true;
    }

    public beforeContacts(tick: number): void {
        if (!this.hash || this.deletionAnimation || !this.allowed) return this.destroy(false);
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y) || this.game.arena.shortcutAt(x, y) || solidContact(this.game, x, y, 0)) {
            return this.destroy(false);
        }
        const left = this.hatchAt - tick;
        this.physicsData.width = Math.max(0, left);
        if (left > 0) return;

        if (!this.owner.isPhased()) {
            const count = Math.max(1, Math.min(4, this.rules.spawn));
            const perp = this.movementAngle + Math.PI * 0.5;
            for (let i = 0; i < count; i++) {
                const offset = count > 1 ? (i - (count - 1) * 0.5) * 24 : 0;
                let sx = x + Math.cos(perp) * offset;
                let sy = y + Math.sin(perp) * offset;
                if (
                    wallsBetween(this.game, x, y, sx, sy) ||
                    solidContact(this.game, sx, sy, 14) ||
                    this.game.arena.walls?.isWall(sx, sy) ||
                    this.game.arena.domeGrid?.between({ x, y }, { x: sx, y: sy })
                ) {
                    sx = x;
                    sy = y;
                }
                const spread = count > 1 ? (i - (count - 1) * 0.5) * 0.55 : 0;
                new BroodAnt(this, sx, sy, this.barrelEntity, this.tank, this.tankDefinition, this.movementAngle + spread);
            }
            this.game.emitVisualEvent({
                kind: VisualEventKind.ShellBurst,
                x,
                y,
                radius: 48,
                color: BROOD_HATCH_COLOR,
                durationMs: 240,
            });
        }
        this.destroy(false);
    }

    public override delete() {
        this.game.entities.weaponAreas.delete(this);
        super.delete();
    }
}

/** Shared with program summons; the Brood Cannon alone owns the ant registry and bite budget. */
export function sufferBroodRetaliation(ant: LivingEntity, prey: LivingEntity): void {
    if (!alive(ant) || !alive(prey)) return;
    const source = (prey.resolveCombatOwnerLiving() ?? prey)._effects?.summary;
    const { finalDamage, preMitigationDamage } = computeSettledDamage({
        rawDamage: prey.getCollisionDamageAgainst(ant) * prey.damageFactor(ant) * ant.damageReduction,
        attackerPhased: source?.isPhased,
        attackerDamageBoost: source?.damageBoost ?? 0,
        attackerSuppression: source?.suppression ?? 0,
        targetVulnerability: 0,
        targetDefensePoints: ant.getEffectiveDefensePoints(),
        targetForcefieldReduction: 0,
    });
    if (finalDamage > 0) ant.receiveDamage(prey, finalDamage, { preMitigationDamage });
}

function canChase(ant: LivingEntity, owner: TankBody, unit: LivingEntity, sight: number, burrows: boolean): boolean {
    if (!alive(unit) || unit.isPhased() || unit.damageReduction <= 0) return false;
    if (unit.relationsData.values.team === owner.relationsData.values.team) return false;
    if (unit.isProjectile() || unit.isShield() || unit.isCover()) return false;
    const { x, y } = ant.positionData.values;
    const { x: ux, y: uy } = unit.positionData.values;
    if (Math.hypot(ux - x, uy - y) > sight) return false;
    if (!burrows && wallsBetween(ant.game, x, y, ux, uy)) return false;
    if (ant.game.arena.domeGrid?.between({ x, y }, { x: ux, y: uy })) return false;
    return isTargetTargetableByAutoAim(unit, x, y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ);
}

export function broodPrey(ant: LivingEntity, owner: TankBody, prey: LivingEntity | undefined, sight: number, tick: number, burrows = false): LivingEntity | undefined {
    if (prey && !canChase(ant, owner, prey, sight, burrows)) prey = undefined;
    if ((tick + ant.id) % 4 !== 0) return prey;
    const markedOwner = hasPheromoneMarks(owner, tick);
    if (prey && !prey.isDummy() && (!markedOwner || isPheromoneMarkedBy(owner, prey, tick))) return prey;
    if (isSeekerBlinded(owner)) return undefined;
    const { x, y } = ant.positionData.values;
    let bestScore = Infinity;
    let chosen: LivingEntity | undefined;
    for (const unit of livingInCircle(ant.game, x, y, sight, u => canChase(ant, owner, u, sight, burrows))) {
        const dist = Math.hypot(unit.positionData.values.x - x, unit.positionData.values.y - y);
        const markedBonus = markedOwner && isPheromoneMarkedBy(owner, unit, tick) ? -1e5 : 0;
        const dummyPenalty = unit.isDummy() ? 2e4 : (unit.entityTags & EntityTags.isTank) ? 1e3 : 0;
        const score = dist + markedBonus + dummyPenalty;
        if (score < bestScore) {
            bestScore = score;
            chosen = unit;
        }
    }
    return chosen;
}

export class BroodAnt extends StormShot {
    private readonly rules = this.barrelEntity.definition.bullet.brood!;
    private readonly shotId: number;
    private readonly biteStrength: number;
    private readonly biteIntervalTicks: number;
    private readonly expiresAt: number;
    private bitesLeft: number;
    private nextBiteTick = 0;
    private prey?: LivingEntity;
    private heading: number;

    constructor(
        egg: BroodEgg,
        x: number,
        y: number,
        ...args: ConstructorParameters<typeof Bullet>
    ) {
        super(...args);
        this.shotId = egg.meterShotId;
        this.talents = egg.talents;
        this.inheritWind(egg);
        this.heading = this.movementAngle;

        this.positionData.values.x = x;
        this.positionData.values.y = y;
        this.positionData.values.angle = this.heading;

        // Strictly never blocks or collides with own team / allies.
        this.physicsData.values.sides = 1;
        this.physicsData.values.size = 16;
        this.physicsData.values.flags |= PhysicsFlags.noOwnTeamCollision;
        this.physicsData.values.flags &= ~(PhysicsFlags.onlySameOwnerCollision | PhysicsFlags.canEscapeArena);
        this.physicsData.values.pushFactor = 0.25;
        this.physicsData.values.absorbtionFactor = 0.5;

        this.styleData.values.color = egg.styleData.values.color;
        this.styleData.values.flags |= StyleFlags.isFragment;

        this.hasCustomCollision = true;
        this.baseSpeed = 0;
        this.baseAccel = 0;

        this.biteStrength = egg.baseHealth;
        this.damagePerTick = egg.baseDamage;
        const maxHp = Math.max(1, egg.baseHealth * this.rules.antHide);
        this.healthData.values.health = this.healthData.values.maxHealth = maxHp;

        this.biteIntervalTicks = Math.max(1, Math.ceil(this.rules.biteSec * SERVER_TPS));
        this.bitesLeft = Math.max(1, this.rules.maxBites);

        // Strictly capped at <= 6 seconds lifetime for normal Brood Cannon; programmable barrel lifetime modifiers apply freely.
        const rawLifeTicks = Math.max(1, Math.ceil(this.rules.antLifeSec * SERVER_TPS));
        const lifeTicks = this.barrelEntity.emitterKey !== undefined ? rawLifeTicks : Math.min(MAX_BROOD_ANT_LIFE_TICKS, rawLifeTicks);
        this.lifeLength = lifeTicks;
        this.expiresAt = this.spawnTick + lifeTicks;

        registerBroodAnt(this.owner, this);
    }

    public override isDrone(): boolean { return true; }
    public override get cutsRounds(): boolean { return true; }
    public override isDamageMeterUnit(): boolean { return true; }
    public override countsAsKill(): boolean { return false; }
    public override getMeterShotId(): number { return this.shotId; }
    public override stopsAtWater(): boolean { return true; }
    public override onSolidWallContact(): void {}
    public override applyTalents(): void {}

    private get resting(): boolean {
        return !!this.owner._effects?.summary.isPacified;
    }

    public override shouldCollideWith(other: ObjectEntity): boolean {
        if (this.resting || this.owner.deletionAnimation) return false;
        if (other.relationsData.values.team === this.relationsData.values.team) return false;
        return true;
    }

    protected override receiveKnockback(other: ObjectEntity): void {
        if (other.relationsData.values.team === this.relationsData.values.team) return;
        super.receiveKnockback(other);
    }

    public override tryCustomImpact(unit: LivingEntity): boolean {
        if (unit.isShield() || isShot(unit)) return false;
        if (unit.relationsData.values.team === this.relationsData.values.team) return true;
        if (this.owner.isPhased() || this.resting || !this.target(unit)) return true;

        const tick = this.game.tick;
        if (tick < this.nextBiteTick || this.bitesLeft <= 0) return true;

        this.nextBiteTick = tick + this.biteIntervalTicks;
        this.bitesLeft--;

        if (!unit.blocksHit(this, { isWeapon: true })) {
            const threat = this.rules.biteShare * (this.biteStrength / 5) * this.damagePerTick * computeProjectileAttackMultiplier(this);
            const passed = pastShields(unit, this, threat);
            if (passed > 0) {
                this.strike(unit, this.rules.biteShare * passed, this.biteStrength);
            }
        }

        sufferBroodRetaliation(this, unit);
        if (this.bitesLeft <= 0 || this.healthData.values.health <= 0.0001) {
            this.destroy(true);
        }
        return true;
    }

    public override tick(tick: number) {
        if (
            !alive(this.owner) ||
            this.owner.inTransit ||
            this.owner.cameraEntity.getClient()?.terminated ||
            !Entity.exists(this.barrelEntity) ||
            tick >= this.expiresAt ||
            this.game.arena.domeGrid?.between(this.positionData.values, this.owner.positionData.values)
        ) {
            this.destroy(false);
            return;
        }
        super.tick(tick);
        if (!alive(this)) return;

        if (this.resting) {
            this.prey = undefined;
            this.setVelocity(0, 0);
            return;
        }

        const jammed = !!this.owner._effects?.jammed;
        this.prey = jammed ? undefined : broodPrey(this, this.owner, this.prey, this.rules.sight, tick);

        const pos = this.positionData.values;
        const speed = this.rules.antSpeed * (jammed ? 0.5 : 1);
        if (this.prey) {
            this.heading = Math.atan2(this.prey.positionData.values.y - pos.y, this.prey.positionData.values.x - pos.x);
            this.positionData.angle = this.heading;
            this.velocity.set({ x: Math.cos(this.heading) * speed, y: Math.sin(this.heading) * speed });
        } else {
            const wander = speed * 0.35;
            this.positionData.angle = this.heading;
            this.velocity.set({ x: Math.cos(this.heading) * wander, y: Math.sin(this.heading) * wander });
        }
    }

    public override delete() {
        unregisterBroodAnt(this.owner, this);
        super.delete();
    }
}
