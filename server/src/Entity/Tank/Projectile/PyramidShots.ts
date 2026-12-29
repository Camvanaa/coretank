import { SERVER_TPS, TetherKind, VisualEventKind, type Rarity } from "../../../../../shared/src";
import { NameFlags, StyleFlags } from "../../../Const/Enums";
import type { BulletDefinition } from "../../../Const/TankDefinitions";
import type GameServer from "../../../Game";
import { Entity } from "../../../Native/Entity";
import { NameGroup } from "../../../Native/FieldGroups";
import { freeWay, resolveSolidWalls, solidContact, wallsBetween } from "../../../Physics/SolidWalls";
import { canHitInArea, getEntityCollisionRadius, isShot, livingInCircle } from "../../../coretank/abilities/area";
import type { ActiveTether } from "../../../coretank/abilities/types";
import { computeSettledDamage } from "../../../coretank/damage";
import { computeHitReactionSplits, evaluateElementHit, settleElementEvents, triggerDendroCoresOnSegment } from "../../../coretank/elementCombat";
import {
    AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ,
    hasAnyStealthEffect,
    isTargetTargetableByAutoAim,
} from "../../../coretank/vision";
import LivingEntity, { type ReceiveDamageOptions } from "../../Live";
import type ObjectEntity from "../../Object";
import type Barrel from "../Barrel";
import TankBody from "../TankBody";
import Bullet from "./Bullet";
import { Ranged, StormShot } from "./StormShots";

/** Distinct visual & tether color tags routed to client/src/render/pyramidGear.ts without changing protocol enums. */
export const PYRAMID_BANDAGE_TETHER_COLOR = 0xe8d9b5;
export const PYRAMID_BANDAGE_BURST_COLOR = 0xe8d9b5;
export const PYRAMID_SCARAB_BURST_COLOR = 0xd9a438;
export const PYRAMID_HOURGLASS_BURST_COLOR = 0x48c9a9;

const PI2 = Math.PI * 2;

const GROUND_SINGLE_STRIKE = new Set([
    "ground:storm:pin",
    "ground:frozen:drill",
    "ground:frozen:eruption",
    "ground:frozen:mine",
    "ground:spiral:corona",
    "ground:pyramid:sundial",
]);

const alive = (unit: LivingEntity | null | undefined): unit is LivingEntity =>
    Boolean(unit && Entity.exists(unit) && unit.hash !== 0 && !unit.deletionAnimation && unit.healthData.values.health > 0.0001);

const isBindableEnemy = (owner: TankBody, unit: LivingEntity): boolean => {
    if (!alive(unit) || unit === owner) return false;
    if (unit.isShield() || unit.isDeployable() || unit.isCover() || unit.isProjectile()) return false;
    return unit.isTankLikeTarget();
};

const isPlayerDomain = (game: GameServer, unit: LivingEntity): boolean =>
    Boolean(game.arena?.playerDamage && unit.relationsData.values.team?.cameraData);

/** Honor Pyramid Light filtering when merged without requiring a compile-time dependency on Light.ts. */
function isLitForOwner(owner: TankBody, target: LivingEntity): boolean {
    const light = (owner.game.arena as { readonly light?: { lit(x: number, y: number, viewer?: unknown): boolean } | null } | null | undefined)?.light;
    if (!light) return true;
    const client = owner.cameraEntity?.getClient?.();
    return light.lit(target.positionData.values.x, target.positionData.values.y, client ?? undefined);
}

/** Excludes grounded periodic area DoTs (wind, fog, molten patch, slag, briar pod, acid puddle) from Hourglass recording. */
function isPeriodicGroundDot(source: LivingEntity): boolean {
    if (!(source instanceof StormShot) || !source.isGrounded) return false;
    const name = source.nameData?.values.name ?? "";
    return !GROUND_SINGLE_STRIKE.has(name);
}

/** Shared base for Pyramid exclusive projectiles, preserving exact hit, cursor lock, and owner attribution. */
abstract class PyramidShot extends Ranged {
    protected lockCursorDistance(minRange: number) {
        const { x, y } = this.owner.positionData.values, { mouse } = this.owner.inputs;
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
// 1. Sundial (日晷炮 · Fire · 8 FP) — Max 2 dials/mount, 360° wall-clipped needle
// ============================================================================

function inAngularSweep(
    x: number,
    y: number,
    ux: number,
    uy: number,
    targetRadius: number,
    halfBeamWidth: number,
    prevAngle: number,
    stepAngle: number
): { hit: boolean; dist: number; dx: number; dy: number } {
    const dx = ux - x, dy = uy - y;
    const dist = Math.hypot(dx, dy);
    if (dist <= targetRadius + halfBeamWidth) return { hit: true, dist, dx, dy };
    const ang = Math.atan2(dy, dx);
    const delta = ((ang - prevAngle) % PI2 + PI2) % PI2;
    const pad = Math.asin(Math.min(1, (targetRadius + halfBeamWidth) / dist));
    const hit = delta <= stepAngle + pad || PI2 - delta <= pad;
    return { hit, dist, dx, dy };
}

export class SundialShot extends PyramidShot {
    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.sundial!;
    private readonly struck = new Set<LivingEntity>();
    private startAngle = 0;
    private stepAngle = 0;
    private swept = 0;
    private totalTicks = 0;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.nameData.flags = NameFlags.hiddenName;
    }

    public aim() {
        this.lockCursorDistance(this.rules.minRange);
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
        this.hit(unit, this.rules.direct);
        if (!this.standUp()) this.destroy(false);
        return true;
    }

    protected override end() {
        if (this.grounded) return;
        if (this.healthData.values.health <= 0 || !this.standUp()) this.destroy(false);
    }

    private standUp(): boolean {
        const { x, y } = this.positionData.values;
        if (!this.canPlaceAt(x, y) || solidContact(this.game, x, y, 0)) return false;
        const { radius, sweepSec, limit } = this.rules;
        this.owner.reserveGround(limit, (u): u is SundialShot => u instanceof SundialShot && u.grounded && u.barrelEntity === this.barrelEntity);
        const total = Math.max(1, Math.ceil(sweepSec * SERVER_TPS));
        if (!this.place("sundial", radius, total, "pyramid")) return false;
        this.healthData.health = this.healthData.values.maxHealth;
        this.startAngle = this.movementAngle;
        this.totalTicks = total;
        this.stepAngle = PI2 / total;
        this.swept = 0;
        this.positionData.angle = this.startAngle;
        this.struck.clear();
        this.game.entities.weaponAreas.add(this);
        return true;
    }

    public beforeContacts(tick: number) {
        if (!this.hash || this.deletionAnimation || !this.allowed) return this.destroy(false);
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y) || this.game.arena.shortcutAt(x, y) || solidContact(this.game, x, y, 0)) {
            return this.destroy(false);
        }
        if (this.swept >= this.totalTicks) return this.destroy(false);

        const prevAngle = this.startAngle + this.swept * this.stepAngle;
        this.swept++;
        const curAngle = this.startAngle + this.swept * this.stepAngle;
        this.positionData.angle = curAngle;
        this.physicsData.width = Math.max(0, this.totalTicks - this.swept);

        if (!this.owner.isPhased()) {
            const { radius, beamWidth, sweep } = this.rules;
            const halfW = beamWidth * 0.5;
            const cx = Math.cos(curAngle), sy = Math.sin(curAngle);
            const clippedLen = radius * freeWay(this.game, x, y, x + cx * radius, y + sy * radius);
            triggerDendroCoresOnSegment(this.game, this, x, y, x + cx * clippedLen, y + sy * clippedLen, halfW, tick, { element: "fire" });

            for (const unit of livingInCircle(this.game, x, y, radius, u => !this.struck.has(u) && this.target(u))) {
                const targetR = getEntityCollisionRadius(unit);
                const check = inAngularSweep(x, y, unit.positionData.values.x, unit.positionData.values.y, targetR, halfW, prevAngle, this.stepAngle);
                if (!check.hit) continue;
                if (check.dist > 1e-4) {
                    const ux = check.dx / check.dist, uy = check.dy / check.dist;
                    const rayReach = radius * freeWay(this.game, x, y, x + ux * radius, y + uy * radius);
                    if (check.dist - targetR > rayReach + 1e-4) continue;
                }
                this.struck.add(unit);
                this.hit(unit, sweep);
            }
        }

        if (this.swept >= this.totalTicks) this.destroy(false);
    }

    public override tick(tick: number) {
        if (this.grounded) {
            if (!this.hash || !this.allowed) this.destroy(false);
            return;
        }
        super.tick(tick);
        if (!this.grounded && this.remaining <= 0 && !this.wall && alive(this)) this.end();
    }

    public override delete() {
        this.game.entities.weaponAreas.delete(this);
        super.delete();
    }
}

// ============================================================================
// 2. Bandage Gun (缠带炮 · Physical · 7 FP) — Max 3 linked targets, non-recursive split
// ============================================================================

interface BoundMember {
    readonly unit: LivingEntity;
    readonly relocation: number;
}

function canBandageEdge(game: GameServer, a: LivingEntity, b: LivingEntity, breakRange: number): boolean {
    const ax = a.positionData.values.x, ay = a.positionData.values.y;
    const bx = b.positionData.values.x, by = b.positionData.values.y;
    const dx = bx - ax, dy = by - ay;
    if (dx * dx + dy * dy > breakRange * breakRange) return false;
    if (wallsBetween(game, ax, ay, bx, by)) return false;
    if (game.arena.domeGrid?.between({ x: ax, y: ay }, { x: bx, y: by })) return false;
    return true;
}

class BandageGroup {
    public readonly game: GameServer;
    public readonly relocation: number;
    public members: BoundMember[] = [];
    public tethers: ActiveTether[] = [];
    public expiresTick = 0;
    private readonly lastBurstTick = new WeakMap<LivingEntity, number>();

    constructor(
        public readonly owner: TankBody,
        public weaponIndex: number,
        public rarity: Rarity,
        public rules: NonNullable<BulletDefinition["bandage"]>
    ) {
        this.game = owner.game;
        this.relocation = owner.relocation;
    }

    public isMemberValid(member: BoundMember): boolean {
        const { unit } = member;
        if (!isBindableEnemy(this.owner, unit)) return false;
        if (unit.isPhased() || unit.damageReduction <= 0) return false;
        if (TankBody.isTank(unit) && unit.relocation !== member.relocation) return false;
        const team = this.owner.relationsData.values.team;
        if (team !== null && unit.relationsData.values.team === team) return false;
        const { x, y } = unit.positionData.values;
        if (this.game.arena.shortcutAt(x, y)) return false;
        if (this.game.arena.domeGrid?.at(x, y)?.kind === "gate") return false;
        if (this.game.arena.domeGrid?.between(this.owner.positionData.values, { x, y })) return false;
        return true;
    }

    public pruneAndSync(tick: number): boolean {
        if (
            !alive(this.owner) ||
            this.owner.inTransit ||
            this.owner.relocation !== this.relocation ||
            tick >= this.expiresTick ||
            this.owner.effects.summary.isPacified
        ) {
            this.clear();
            return false;
        }

        const valid: BoundMember[] = [];
        for (let i = 0; i < this.members.length; i++) {
            const m = this.members[i];
            if (this.isMemberValid(m)) valid.push(m);
        }
        if (valid.length === 0) {
            this.clear();
            return false;
        }

        const edges: [LivingEntity, LivingEntity][] = [];
        const reach = this.rules.breakRange;
        if (valid.length === 2) {
            if (canBandageEdge(this.game, valid[0].unit, valid[1].unit, reach)) {
                edges.push([valid[0].unit, valid[1].unit]);
            } else {
                valid.length = 1;
            }
        } else if (valid.length >= 3) {
            valid.length = 3;
            const e01 = canBandageEdge(this.game, valid[0].unit, valid[1].unit, reach);
            const e02 = canBandageEdge(this.game, valid[0].unit, valid[2].unit, reach);
            const e12 = canBandageEdge(this.game, valid[1].unit, valid[2].unit, reach);
            if (e01 && e02) {
                edges.push([valid[0].unit, valid[1].unit], [valid[0].unit, valid[2].unit]);
            } else if (e01 && e12) {
                edges.push([valid[0].unit, valid[1].unit], [valid[1].unit, valid[2].unit]);
            } else if (e02 && e12) {
                edges.push([valid[0].unit, valid[2].unit], [valid[2].unit, valid[1].unit]);
            } else if (e01) {
                valid.splice(2, 1);
                edges.push([valid[0].unit, valid[1].unit]);
            } else if (e02) {
                valid.splice(1, 1);
                edges.push([valid[0].unit, valid[1].unit]);
            } else if (e12) {
                valid.splice(0, 1);
                edges.push([valid[0].unit, valid[1].unit]);
            } else {
                valid.length = 1;
            }
        }

        this.members = valid;
        this.syncTethers(edges);
        return true;
    }

    private syncTethers(edges: readonly [LivingEntity, LivingEntity][]) {
        const sameEdge = (t: ActiveTether, a: LivingEntity, b: LivingEntity) =>
            (t.source === a && t.target === b) || (t.source === b && t.target === a);

        for (let i = this.tethers.length - 1; i >= 0; i--) {
            const t = this.tethers[i];
            if (!edges.some(([a, b]) => sameEdge(t, a, b))) {
                this.game.dropTether(t);
                this.tethers.splice(i, 1);
            }
        }
        for (let i = 0; i < edges.length; i++) {
            const [a, b] = edges[i];
            if (!this.tethers.some(t => sameEdge(t, a, b))) {
                this.tethers.push(this.game.addTether(a, b, TetherKind.WeakBeam, PYRAMID_BANDAGE_TETHER_COLOR));
            }
        }
    }

    public canEmitSnap(unit: LivingEntity, tick: number): boolean {
        const prev = this.lastBurstTick.get(unit) ?? -100;
        if (tick - prev < 6) return false;
        this.lastBurstTick.set(unit, tick);
        return true;
    }

    public beforeContacts(tick: number) {
        this.pruneAndSync(tick);
    }

    public clear() {
        for (let i = 0; i < this.tethers.length; i++) {
            this.game.dropTether(this.tethers[i]);
        }
        this.tethers.length = 0;
        this.members.length = 0;
        this.game.entities.weaponAreas.delete(this);
        if (bandageGroups.get(this.owner) === this) bandageGroups.delete(this.owner);
    }
}

const bandageGroups = new WeakMap<TankBody, BandageGroup>();
let inBandageShare = false;

function snagNearbyForBandage(group: BandageGroup, anchor: LivingEntity, domain: boolean) {
    const { game, owner, rules } = group;
    const { x, y } = anchor.positionData.values;
    const radius = rules.linkRadius;
    const candidates = livingInCircle(game, x, y, radius, u => {
        if (u === anchor || group.members.some(m => m.unit === u)) return false;
        if (!isBindableEnemy(owner, u) || isPlayerDomain(game, u) !== domain) return false;
        if (!canHitInArea(owner, u)) return false;
        const d = Math.hypot(u.positionData.values.x - x, u.positionData.values.y - y);
        if (d > radius) return false;
        if (!canBandageEdge(game, anchor, u, Math.min(radius, rules.breakRange))) return false;
        if (!isTargetTargetableByAutoAim(u, x, y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ)) return false;
        return isLitForOwner(owner, u);
    });
    candidates.sort((a, b) =>
        Math.hypot(a.positionData.values.x - x, a.positionData.values.y - y) -
        Math.hypot(b.positionData.values.x - x, b.positionData.values.y - y) || a.id - b.id);
    for (let i = 0; i < candidates.length && group.members.length < rules.maxTargets; i++) {
        const unit = candidates[i];
        group.members.push({ unit, relocation: TankBody.isTank(unit) ? unit.relocation : 0 });
    }
}

function bindBandageTarget(
    owner: TankBody,
    unit: LivingEntity,
    weaponIndex: number,
    rarity: Rarity,
    rules: NonNullable<BulletDefinition["bandage"]>,
    tick: number
) {
    const game = owner.game;
    const durationTicks = Math.max(1, Math.ceil(rules.duration * SERVER_TPS));
    const domain = isPlayerDomain(game, unit);
    let group = bandageGroups.get(owner);
    if (group && !group.pruneAndSync(tick)) group = undefined;

    if (group && group.members.some(m => m.unit === unit)) {
        group.weaponIndex = weaponIndex;
        group.rarity = rarity;
        group.rules = rules;
        group.expiresTick = tick + durationTicks;
        snagNearbyForBandage(group, unit, domain);
        group.pruneAndSync(tick);
        return;
    }

    if (
        group &&
        group.members.length < rules.maxTargets &&
        group.members.length > 0 &&
        isPlayerDomain(game, group.members[0].unit) === domain &&
        group.members.some(m => canBandageEdge(game, m.unit, unit, rules.breakRange))
    ) {
        group.weaponIndex = weaponIndex;
        group.rarity = rarity;
        group.rules = rules;
        group.expiresTick = tick + durationTicks;
        group.members.push({ unit, relocation: TankBody.isTank(unit) ? unit.relocation : 0 });
        snagNearbyForBandage(group, unit, domain);
        group.pruneAndSync(tick);
        return;
    }

    group?.clear();
    group = new BandageGroup(owner, weaponIndex, rarity, rules);
    group.expiresTick = tick + durationTicks;
    group.members.push({ unit, relocation: TankBody.isTank(unit) ? unit.relocation : 0 });
    bandageGroups.set(owner, group);
    game.entities.weaponAreas.add(group);
    snagNearbyForBandage(group, unit, domain);
    group.pruneAndSync(tick);
}

function shareBandageDamage(
    owner: TankBody,
    victim: LivingEntity,
    amount: number,
    tick: number
) {
    if (inBandageShare || amount <= 0) return;
    const group = bandageGroups.get(owner);
    if (!group || !group.pruneAndSync(tick)) return;
    if (group.members.length < 2 || !group.members.some(m => m.unit === victim)) return;

    const others = group.members.filter(m => m.unit !== victim && alive(m.unit));
    if (others.length === 0) return;

    const sharePerTarget = group.rules.share / others.length;
    const { game } = group;
    const victimPvp = isPlayerDomain(game, victim);
    const actor = owner.toCombatActorRef();
    const ownerPhased = owner.isPhased();
    const hasShieldbreaker = owner.effects.summary.hasShieldbreaker;

    inBandageShare = true;
    try {
        for (let i = 0; i < others.length; i++) {
            const other = others[i].unit;
            if (!alive(other) || other.isPhased() || other.damageReduction <= 0) continue;
            const ox = other.positionData.values.x, oy = other.positionData.values.y;
            if (game.arena.shortcutAt(ox, oy) || game.arena.domeGrid?.at(ox, oy)?.kind === "gate") continue;
            if (game.arena.domeGrid?.between(owner.positionData.values, { x: ox, y: oy })) continue;

            const pvpScale = victimPvp && isPlayerDomain(game, other) ? victim.damageFactor(other, "reflect") : 1;
            const rawShared = amount * pvpScale * sharePerTarget * other.damageReduction;
            if (rawShared <= 0) continue;

            const settled = computeSettledDamage({
                rawDamage: rawShared,
                attackerDamageBoost: 0,
                attackerSuppression: 0,
                attackerPhased: ownerPhased,
                attackerShieldbreaker: hasShieldbreaker,
                targetVulnerability: 0,
                targetDefensePoints: other.getEffectiveDefensePoints(),
                targetForcefieldReduction: other.getForcefieldReduction(),
                targetPhased: other.isPhased(),
            });
            if (settled.forcefieldAbsorbed > 0) {
                other.forcefieldProvider?.onAbsorb?.(settled.forcefieldAbsorbed, tick);
            }
            if (settled.finalDamage <= 0) continue;

            // Bandage shared damage never triggers element attachment and never re-shares or feeds Hourglass.
            other.receiveDamage(owner, settled.finalDamage, {
                isWeapon: true,
                isSkill: false,
                isBandageShare: true,
                fromAbove: true,
                separateContact: true,
                weaponIndex: group.weaponIndex,
                meterShotId: 0,
                preMitigationDamage: settled.preMitigationDamage,
                sourceActor: actor,
                damageElement: null,
                dpMul: settled.dpMul,
            });

            if (group.canEmitSnap(other, tick)) {
                game.emitVisualEvent({
                    kind: VisualEventKind.ShellBurst,
                    x: ox,
                    y: oy,
                    radius: getEntityCollisionRadius(other) + 24,
                    color: PYRAMID_BANDAGE_BURST_COLOR,
                    durationMs: 180,
                }, undefined, undefined, undefined, other);
            }
        }
    } finally {
        inBandageShare = false;
    }

    group.pruneAndSync(tick);
}

export function activeBandageGroup(owner: TankBody): { readonly members: readonly LivingEntity[]; readonly tethers: number } | null {
    const group = bandageGroups.get(owner);
    if (!group) return null;
    return { members: group.members.map(m => m.unit), tethers: group.tethers.length };
}

export class BandageShot extends PyramidShot {
    private readonly rules = this.barrelEntity.definition.bullet.bandage!;

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || unit.damageReduction <= 0 || !this.target(unit)) return true;
        const struck = this.hit(unit, 1);
        if (struck && isBindableEnemy(this.owner, unit)) {
            bindBandageTarget(this.owner, unit, this.weaponIndex, this.rarity, this.rules, this.game.tick);
        }
        this.destroy();
        return true;
    }
}

// ============================================================================
// 3. Scarab Gun (圣甲炮 · Earth · 7 FP) — Latch, burst, and leap up to 3 hops
// ============================================================================

const SCARAB_HOP_TIMEOUT_TICKS = 25;
const scarabsByBarrel = new WeakMap<Barrel, Set<ScarabShot>>();
const scarabsByOwner = new WeakMap<TankBody, Set<ScarabShot>>();

function trackScarab(scarab: ScarabShot, barrel: Barrel, owner: TankBody, limit: number) {
    let barrelSet = scarabsByBarrel.get(barrel);
    if (!barrelSet) scarabsByBarrel.set(barrel, barrelSet = new Set());
    while (barrelSet.size >= limit) {
        const oldest = barrelSet.values().next().value;
        if (!oldest) break;
        oldest.destroy(false);
    }
    barrelSet.add(scarab);
    let ownerSet = scarabsByOwner.get(owner);
    if (!ownerSet) scarabsByOwner.set(owner, ownerSet = new Set());
    ownerSet.add(scarab);
}

export class ScarabShot extends PyramidShot {
    private readonly rules = this.barrelEntity.definition.bullet.scarab!;
    private readonly visited = new Set<LivingEntity>();
    private readonly initialSize = this.physicsData.values.size;
    public phase: "fly" | "latch" | "hop" = "fly";
    private host: LivingEntity | null = null;
    private hostReloc = 0;
    private hopTarget: LivingEntity | null = null;
    private hopTargetReloc = 0;
    public hopsDone = 0;
    private fuseEnd = 0;
    private hopEnd = 0;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        trackScarab(this, this.barrelEntity, this.owner, this.rules.limit);
    }

    private get hopMul(): number {
        return this.hopsDone === 0 ? 1 : this.rules.hopShare;
    }

    public override get chargesCapacitors() { return this.phase === "fly"; }
    public override bend(angle: number) { if (this.phase === "fly") super.bend(angle); }
    public override shouldCollideWith(_other: ObjectEntity) { return this.phase === "fly"; }
    public override canDirectTriggerDendroCore() { return this.phase === "fly"; }

    public override getCollisionDamageAgainst(other: LivingEntity) {
        return super.getCollisionDamageAgainst(other) * this.rules.direct;
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (this.phase !== "fly") return true;
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || unit.damageReduction <= 0 || !this.target(unit)) return true;
        const struck = this.hit(unit, this.rules.direct);
        if (!struck) {
            this.destroy();
            return true;
        }
        this.visited.add(unit);
        this.positionData.x = unit.positionData.values.x;
        this.positionData.y = unit.positionData.values.y;
        if (!alive(unit)) {
            this.burstAndHop(this.game.tick, null);
        } else {
            this.enterLatch(unit, this.game.tick);
        }
        return true;
    }

    protected override end() {
        if (this.phase !== "fly") return;
        if (this.healthData.values.health <= 0) return this.destroy(false);
        const { x, y } = this.positionData.values;
        if (this.allowed && !this.owner.isPhased() && this.game.arena.domeGrid?.at(x, y)?.kind !== "gate" && !this.game.arena.shortcutAt(x, y)) {
            for (const unit of livingInCircle(this.game, x, y, this.rules.blastRadius, u => !this.visited.has(u) && this.target(u))) {
                this.visited.add(unit);
                this.hit(unit, this.rules.burst);
            }
            this.game.emitVisualEvent({
                kind: VisualEventKind.ShellBurst,
                x,
                y,
                radius: this.rules.blastRadius,
                color: PYRAMID_SCARAB_BURST_COLOR,
                durationMs: 260,
            });
        }
        this.destroy(false);
    }

    private enterLatch(unit: LivingEntity, tick: number) {
        this.phase = "latch";
        this.host = unit;
        this.hostReloc = TankBody.isTank(unit) ? unit.relocation : 0;
        this.hopTarget = null;
        this.remaining = Infinity;
        this.setVelocity(0, 0);
        this.hasCustomCollision = true;
        this.physicsData.absorbtionFactor = 0;
        this.physicsData.pushFactor = 0;
        this.styleData.flags &= ~StyleFlags.isFragment;
        this.positionData.x = unit.positionData.values.x;
        this.positionData.y = unit.positionData.values.y;
        const fuseTicks = Math.max(1, Math.ceil(this.rules.fuseSec * SERVER_TPS));
        this.fuseEnd = tick + fuseTicks;
        this.physicsData.width = fuseTicks;
        this.healthData.health = this.healthData.values.maxHealth;
        this.game.entities.weaponAreas.add(this);
    }

    private enterHop(target: LivingEntity, tick: number) {
        this.phase = "hop";
        this.host = null;
        this.hopTarget = target;
        this.hopTargetReloc = TankBody.isTank(target) ? target.relocation : 0;
        this.physicsData.width = 0;
        this.styleData.flags |= StyleFlags.isVisible | StyleFlags.isFragment;
        this.hopEnd = tick + SCARAB_HOP_TIMEOUT_TICKS;
        this.game.entities.weaponAreas.add(this);
    }

    private findNextHopTarget(x: number, y: number): LivingEntity | null {
        const reach = this.rules.hopRange;
        const candidates = livingInCircle(this.game, x, y, reach, u => {
            if (this.visited.has(u) || isShot(u) || u.isShield() || u.isCover()) return false;
            if (!canHitInArea(this, u)) return false;
            const d = Math.hypot(u.positionData.values.x - x, u.positionData.values.y - y);
            if (d > reach) return false;
            if (wallsBetween(this.game, x, y, u.positionData.values.x, u.positionData.values.y)) return false;
            if (this.game.arena.domeGrid?.between({ x, y }, u.positionData.values)) return false;
            if (!isTargetTargetableByAutoAim(u, x, y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ)) return false;
            return isLitForOwner(this.owner, u);
        });
        if (!candidates.length) return null;
        candidates.sort((a, b) =>
            Math.hypot(a.positionData.values.x - x, a.positionData.values.y - y) -
            Math.hypot(b.positionData.values.x - x, b.positionData.values.y - y) || a.id - b.id);
        return candidates[0];
    }

    private burstAndHop(tick: number, liveHost: LivingEntity | null) {
        if (!this.hash || this.deletionAnimation) return;
        const { x, y } = this.positionData.values;
        const mul = this.hopMul;
        const nextTarget = this.hopsDone < this.rules.hops ? this.findNextHopTarget(x, y) : null;

        if (this.allowed && !this.owner.isPhased() && this.game.arena.domeGrid?.at(x, y)?.kind !== "gate" && !this.game.arena.shortcutAt(x, y)) {
            if (liveHost && alive(liveHost) && canHitInArea(this, liveHost)) {
                this.strike(liveHost, this.rules.burst * mul, this.healthData.values.health, true);
            }
            for (const unit of livingInCircle(this.game, x, y, this.rules.blastRadius, u =>
                u !== liveHost && u !== nextTarget && !this.visited.has(u) && this.target(u))) {
                this.visited.add(unit);
                this.hit(unit, this.rules.burst * mul);
            }
            const visualTarget =
                liveHost ??
                (this.host && (!TankBody.isTank(this.host) || this.host.relocation === this.hostReloc) ? this.host : undefined);
            this.game.emitVisualEvent({
                kind: VisualEventKind.ShellBurst,
                x,
                y,
                radius: this.rules.blastRadius,
                color: PYRAMID_SCARAB_BURST_COLOR,
                durationMs: 260,
            }, undefined, undefined, undefined, visualTarget);
        }

        if (nextTarget && alive(nextTarget)) {
            this.hopsDone++;
            this.enterHop(nextTarget, tick);
        } else {
            this.destroy(false);
        }
    }

    public beforeContacts(tick: number) {
        if (!this.hash || this.deletionAnimation || !this.allowed) return this.destroy(false);
        if (this.phase === "latch") {
            const host = this.host;
            if (!alive(host)) {
                this.burstAndHop(tick, null);
                return;
            }
            if (TankBody.isTank(host) && host.relocation !== this.hostReloc) {
                this.burstAndHop(tick, null);
                return;
            }
            const hx = host.positionData.values.x, hy = host.positionData.values.y;
            this.positionData.x = hx;
            this.positionData.y = hy;
            if (hasAnyStealthEffect(host)) this.styleData.flags &= ~StyleFlags.isVisible;
            else this.styleData.flags |= StyleFlags.isVisible;
            if (this.game.arena.domeGrid?.at(hx, hy)?.kind === "gate" || this.game.arena.shortcutAt(hx, hy)) {
                return this.destroy(false);
            }
            const left = this.fuseEnd - tick;
            this.physicsData.width = Math.max(0, left);
            if (left <= 0) this.burstAndHop(tick, host);
            return;
        }

        if (this.phase === "hop") {
            const target = this.hopTarget;
            if (tick >= this.hopEnd || !alive(target) || target.isPhased() || target.damageReduction <= 0) {
                return this.destroy(false);
            }
            if (TankBody.isTank(target) && target.relocation !== this.hopTargetReloc) {
                return this.destroy(false);
            }
            const { x, y } = this.positionData.values;
            const tx = target.positionData.values.x, ty = target.positionData.values.y;
            if (wallsBetween(this.game, x, y, tx, ty) || this.game.arena.domeGrid?.between({ x, y }, { x: tx, y: ty })) {
                return this.destroy(false);
            }
            const dx = tx - x, dy = ty - y, dist = Math.hypot(dx, dy);
            const step = this.baseAccel * this.rules.hopSpeed * this.windSpeed;
            if (dist > 1e-4) this.movementAngle = this.positionData.angle = Math.atan2(dy, dx);
            const arrive = getEntityCollisionRadius(target) + this.initialSize + step;
            if (dist <= arrive) {
                this.hopTarget = null;
                this.positionData.x = tx;
                this.positionData.y = ty;
                this.visited.add(target);
                const struck = !this.owner.isPhased() && this.target(target) ? this.hit(target, this.rules.direct * this.hopMul) : null;
                if (!struck) return this.destroy(false);
                if (!alive(target)) this.burstAndHop(tick, null);
                else this.enterLatch(target, tick);
                return;
            }
            this.positionData.moveBy((dx / dist) * step, (dy / dist) * step);
            this.setVelocity(0, 0);
        }
    }

    public override applyPhysics() {
        if (this.phase === "fly") super.applyPhysics();
    }

    public override tick(tick: number) {
        if (this.phase === "fly") return super.tick(tick);
        if (!this.hash || !this.allowed) this.destroy(false);
    }

    public override delete() {
        scarabsByBarrel.get(this.barrelEntity)?.delete(this);
        scarabsByOwner.get(this.owner)?.delete(this);
        this.game.entities.weaponAreas.delete(this);
        super.delete();
    }
}

// ============================================================================
// 4. Hourglass Gun (沙漏炮 · Wind · 9 FP) — Record direct barrel damage 2.5s, replay capped
// ============================================================================

const hourglassMarks = new WeakMap<TankBody, HourglassShot[]>();
let inHourglassReplay = false;

function marksOf(owner: TankBody): HourglassShot[] {
    let list = hourglassMarks.get(owner);
    if (!list) hourglassMarks.set(owner, list = []);
    return list;
}

function removeMarkFromOwner(owner: TankBody, mark: HourglassShot) {
    const list = hourglassMarks.get(owner);
    if (!list) return;
    const idx = list.indexOf(mark);
    if (idx >= 0) list.splice(idx, 1);
    if (list.length === 0) hourglassMarks.delete(owner);
}

export function activeHourglassMarks(owner: TankBody): readonly { readonly target: LivingEntity; readonly recorded: number; readonly cap: number }[] {
    const list = hourglassMarks.get(owner);
    if (!list) return [];
    return list.filter(m => m.isMarked && m.host).map(m => ({ target: m.host!, recorded: m.recorded, cap: m.replayCap }));
}

export class HourglassShot extends PyramidShot {
    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.hourglass!;
    public host: LivingEntity | null = null;
    private hostReloc = 0;
    public recorded = 0;
    public replayCap = 0;
    private markReduction = 1;
    private dueTick = 0;
    private settled = false;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.nameData.flags = NameFlags.hiddenName;
    }

    public get isMarked(): boolean {
        return this.grounded && !this.settled && this.hash !== 0 && !this.deletionAnimation && this.host !== null;
    }

    public override get chargesCapacitors() { return !this.grounded; }
    public override bend(angle: number) { if (!this.grounded) super.bend(angle); }

    public override tryCustomImpact(unit: LivingEntity) {
        if (this.grounded) return true;
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || unit.damageReduction <= 0 || !this.target(unit)) return true;

        // Direct shot settles first: if target is already marked, this follow-up shot records normally.
        const struck = this.hit(unit, 1);
        if (!struck || !isBindableEnemy(this.owner, unit)) {
            this.destroy();
            return true;
        }

        const list = marksOf(this.owner);
        for (let i = list.length - 1; i >= 0; i--) {
            if (!list[i].isMarked || !alive(list[i].host)) list[i].cancelWithoutReplay();
        }

        // Do not stack or reset an active Hourglass window on the same target.
        if (list.some(m => m.host === unit)) {
            this.destroy();
            return true;
        }

        // Enforce per-tank target cap (2) by cleanly cancelling the oldest mark without early burst.
        while (list.length >= this.rules.limit) {
            list[0].cancelWithoutReplay();
        }

        this.attachMark(unit);
        return true;
    }

    private attachMark(unit: LivingEntity) {
        this.positionData.x = unit.positionData.values.x;
        this.positionData.y = unit.positionData.values.y;
        const totalTicks = Math.max(1, Math.ceil(this.rules.windowSec * SERVER_TPS));
        const ringRadius = getEntityCollisionRadius(unit) + 24;
        if (!this.place("hourglass", ringRadius, totalTicks, "pyramid")) {
            this.destroy(false);
            return;
        }
        this.healthData.health = this.healthData.values.maxHealth;
        this.host = unit;
        this.hostReloc = TankBody.isTank(unit) ? unit.relocation : 0;
        this.recorded = 0;
        this.markReduction = Math.max(0.01, unit.damageReduction);
        this.replayCap = this.strikeDamage(unit, 1, this.healthData.values.maxHealth) * this.rules.cap;
        this.dueTick = this.game.tick + totalTicks;
        marksOf(this.owner).push(this);
        this.game.entities.weaponAreas.add(this);
    }

    public recordDamage(amount: number) {
        if (!this.isMarked || amount <= 0) return;
        const maxRecordable = this.replayCap / Math.max(0.01, this.rules.replay);
        this.recorded = Math.min(maxRecordable, this.recorded + amount);
    }

    public cancelWithoutReplay() {
        if (this.settled) return;
        this.settled = true;
        this.host = null;
        removeMarkFromOwner(this.owner, this);
        this.destroy(false);
    }

    public beforeContacts(tick: number) {
        if (!this.isMarked || !this.allowed) return this.cancelWithoutReplay();
        const host = this.host!;
        if (!alive(host) || (TankBody.isTank(host) && host.relocation !== this.hostReloc)) {
            return this.cancelWithoutReplay();
        }

        const hx = host.positionData.values.x, hy = host.positionData.values.y;
        this.positionData.x = hx;
        this.positionData.y = hy;
        this.physicsData.size = getEntityCollisionRadius(host) + 24;
        if (hasAnyStealthEffect(host)) this.styleData.flags &= ~StyleFlags.isVisible;
        else this.styleData.flags |= StyleFlags.isVisible;

        if (
            this.game.arena.domeGrid?.at(hx, hy)?.kind === "gate" ||
            this.game.arena.shortcutAt(hx, hy) ||
            this.game.arena.domeGrid?.between(this.owner.positionData.values, { x: hx, y: hy })
        ) {
            return this.cancelWithoutReplay();
        }

        const left = this.dueTick - tick;
        this.physicsData.width = Math.max(0, left);
        if (left > 0) return;

        this.triggerReplay(tick);
    }

    private triggerReplay(tick: number) {
        if (this.settled) return;
        this.settled = true;
        const target = this.host;
        this.host = null;
        removeMarkFromOwner(this.owner, this);

        if (
            alive(target) &&
            !this.owner.isPhased() &&
            !target.isPhased() &&
            target.damageReduction > 0 &&
            this.recorded > 0 &&
            this.replayCap > 0
        ) {
            const drScale = Math.min(1, target.damageReduction / this.markReduction);
            const rawReplay = Math.min(this.recorded * this.rules.replay, this.replayCap) * drScale;
            const elemHit = target.canReceiveElements()
                ? evaluateElementHit(this, target, tick, { isWeapon: true, isSkill: false, weaponIndex: this.weaponIndex })
                : null;
            const settled = computeSettledDamage({
                rawDamage: rawReplay * (elemHit?.multiplier ?? 1),
                ignoreDefense: true,
                attackerDamageBoost: 0,
                attackerSuppression: 0,
                attackerPhased: this.owner.isPhased(),
                attackerShieldbreaker: this.owner.effects.summary.hasShieldbreaker,
                targetVulnerability: 0,
                targetDefensePoints: 0,
                targetForcefieldReduction: target.getForcefieldReduction(),
                targetPhased: target.isPhased(),
            });
            if (settled.forcefieldAbsorbed > 0) {
                target.forcefieldProvider?.onAbsorb?.(settled.forcefieldAbsorbed, tick);
            }

            inHourglassReplay = true;
            try {
                if (settled.finalDamage > 0) {
                    target.receiveDamage(this, settled.finalDamage, {
                        isWeapon: true,
                        isSkill: false,
                        isHourglassReplay: true,
                        fromAbove: true,
                        separateContact: true,
                        weaponIndex: this.weaponIndex,
                        meterShotId: 0,
                        preMitigationDamage: settled.preMitigationDamage,
                        sourceActor: this.owner.toCombatActorRef(),
                        damageElement: elemHit?.element ?? null,
                        reactionSplits: computeHitReactionSplits(elemHit, settled.finalDamage, 0),
                    });
                }
                if (elemHit) settleElementEvents(this.game, target, elemHit, tick);
            } finally {
                inHourglassReplay = false;
            }

            this.game.emitVisualEvent({
                kind: VisualEventKind.ShellBurst,
                x: target.positionData.values.x,
                y: target.positionData.values.y,
                radius: getEntityCollisionRadius(target) + 64,
                color: PYRAMID_HOURGLASS_BURST_COLOR,
                durationMs: 320,
            }, undefined, undefined, undefined, target);
        }

        this.destroy(false);
    }

    public override tick(tick: number) {
        if (!this.grounded) return super.tick(tick);
        if (!this.hash || !this.allowed) this.cancelWithoutReplay();
    }

    public override delete() {
        removeMarkFromOwner(this.owner, this);
        this.game.entities.weaponAreas.delete(this);
        super.delete();
    }
}

// ============================================================================
// Shared Direct-Damage Hook & Owner Cleanup (Bandage + Hourglass + Scarab)
// ============================================================================

function onPyramidWeaponDamage(
    attackerTank: TankBody,
    victim: LivingEntity,
    amount: number,
    source: LivingEntity | null,
    options: ReceiveDamageOptions | undefined,
    isWeapon: boolean,
    isSkill: boolean,
    isDotLike: boolean
) {
    if (amount <= 0 || !isWeapon || isSkill || isDotLike) return;
    if (
        options?.isPoison ||
        options?.isReaction ||
        options?.isReflected ||
        options?.isBandageShare ||
        options?.isHourglassReplay
    ) {
        return;
    }
    if (!(source instanceof Bullet) || source.getMeterWeaponIndex() < 0) return;
    const tick = attackerTank.game.tick;

    // Hourglass records strictly direct barrel hits (excludes grounded periodic DoTs).
    if (!inHourglassReplay && !isPeriodicGroundDot(source)) {
        const marks = hourglassMarks.get(attackerTank);
        if (marks && marks.length > 0) {
            for (let i = 0; i < marks.length; i++) {
                if (marks[i].host === victim && marks[i].isMarked) {
                    marks[i].recordDamage(amount);
                    break;
                }
            }
        }
    }

    // Bandage splits direct barrel hits across other linked targets (never re-shares, never triggers elements).
    if (!inBandageShare) {
        shareBandageDamage(attackerTank, victim, amount, tick);
    }
}

export function clearPyramidState(owner: TankBody) {
    const group = bandageGroups.get(owner);
    if (group) group.clear();

    const marks = hourglassMarks.get(owner);
    if (marks) {
        for (const mark of marks.slice()) mark.cancelWithoutReplay();
        hourglassMarks.delete(owner);
    }

    const scarabs = scarabsByOwner.get(owner);
    if (scarabs) {
        for (const scarab of Array.from(scarabs)) {
            if (scarab.hash && !scarab.deletionAnimation) scarab.destroy(false);
        }
        scarabsByOwner.delete(owner);
    }
}

LivingEntity.onWeaponDamageDealt = onPyramidWeaponDamage;
LivingEntity.onClearWeaponGround = clearPyramidState;
