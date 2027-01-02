import { SERVER_TPS, VisualEventKind } from "../../../../../shared/src";
import { NameFlags, StyleFlags } from "../../../Const/Enums";
import type GameServer from "../../../Game";
import { NameGroup } from "../../../Native/FieldGroups";
import { solidContact, wallsBetween } from "../../../Physics/SolidWalls";
import { alongLine, isShot, livingInCircle, livingOnLine } from "../../../coretank/abilities/area";
import { clearElementFreezeImmunity, triggerDendroCoresInCircle } from "../../../coretank/elementCombat";
import { computeProjectileAttackMultiplier } from "../../../coretank/shields/absorption";
import { shortestAngleDiffRad } from "../../../coretank/shields/geometry";
import type LivingEntity from "../../Live";
import type Barrel from "../Barrel";
import TankBody from "../TankBody";
import type Bullet from "./Bullet";
import { Ranged, StormShot } from "./StormShots";

/** Distinct ShellBurst / Arc color tags routed to client/src/render/caseGear.ts without changing protocol enums. */
export const CASE_BURST_COLORS = {
    frostshard: 0x62e2ff,
    voltpulse: 0x22ebd4,
    pyrocore: 0xff6229,
    hydrojet: 0x26b4ff,
    quakeround: 0xdfb142,
    briarneedle: 0x56de6b,
    galereaver: 0x5de8c8,
} as const;

const DEG = Math.PI / 180;
const alive = (unit: LivingEntity) => !!unit.hash && !unit.deletionAnimation && unit.healthData.values.health > 0.0001;

interface SubSplitSpec {
    readonly count: number;
    readonly spreadDeg: number;
    readonly range: number;
    readonly speedMul: number;
    readonly share: number;
    readonly sizeScale: number;
    readonly freezeVal: number;
    readonly slowAmt: number;
    readonly slowSec: number;
    readonly frostbiteSec: number;
}

/** Piercing crystalline splinter for Cryo Prism (`frostshard`); Gen-1 shards shatter once more into Gen-2 sub-shards. */
class CaseSplinter extends Ranged {
    private readonly share: number;
    private readonly hitSet = new Set<LivingEntity>();
    private readonly freezeVal: number;
    private readonly slowAmt: number;
    private readonly slowSec: number;
    private readonly frostbiteSec: number;
    private readonly pierceAll: boolean;
    private readonly subSplit?: SubSplitSpec;
    private subShattered = false;

    public constructor(
        barrel: Barrel,
        owner: TankBody,
        parentPos: { readonly x: number; readonly y: number },
        parentSize: number,
        angle: number,
        range: number,
        speedMul: number,
        share: number,
        sizeScale: number,
        pierceAll: boolean,
        freezeVal = 0,
        slowAmt = 0,
        slowSec = 0,
        frostbiteSec = 0,
        subSplit?: SubSplitSpec,
    ) {
        super(barrel, owner, null, angle);
        this.positionData.x = parentPos.x;
        this.positionData.y = parentPos.y;
        this.physicsData.size = Math.max(10, parentSize * sizeScale);
        this.baseSpeed *= speedMul;
        this.baseAccel *= speedMul;
        this.remaining = range;
        this.setVelocity(this.movementAngle, Math.min(this.baseSpeed, range));
        this.share = share;
        this.pierceAll = pierceAll;
        this.freezeVal = freezeVal;
        this.slowAmt = slowAmt;
        this.slowSec = slowSec;
        this.frostbiteSec = frostbiteSec;
        this.subSplit = subSplit;
        this.styleData.flags |= StyleFlags.isFragment;
        this.hitSet.add(owner);
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || !this.target(unit)) return true;
        if (this.hitSet.has(unit)) return true;
        this.hitSet.add(unit);
        if (this.frostbiteSec > 0 && alive(unit) && !unit.blocksHit(this, { isWeapon: true })) {
            unit.applyEffect("frostbite", { durationSec: this.frostbiteSec });
            clearElementFreezeImmunity(unit);
        }
        const struck = this.hit(unit, this.share);
        if (struck && alive(unit)) {
            if (this.slowAmt > 0 && this.slowSec > 0) {
                unit.applyEffect("slow", { amount: this.slowAmt, durationSec: this.slowSec, sourceKey: "frostshard" });
            }
            if (this.freezeVal > 0 && unit.isTankLikeTarget()) {
                unit.applyEffect("freeze", { amount: this.freezeVal });
            }
        }
        if (this.subSplit && !this.subShattered) {
            this.subShattered = true;
            this.spawnSubShards();
            this.destroy(false);
            return true;
        }
        if (!this.pierceAll) this.destroy(false);
        return true;
    }

    protected override end() {
        if (this.subSplit && !this.subShattered && alive(this)) {
            this.subShattered = true;
            this.spawnSubShards();
        }
        this.destroy(false);
    }

    private spawnSubShards() {
        const spec = this.subSplit;
        if (!spec || !this.allowed || this.owner.isPhased()) return;
        const half = (spec.count - 1) * 0.5;
        const step = spec.count > 1 ? (spec.spreadDeg * 2 * DEG) / (spec.count - 1) : 0;
        const col = this.barrelEntity.definition.bullet.color;
        for (let i = 0; i < spec.count; i++) {
            const ang = this.movementAngle + (i - half) * step;
            const child = new CaseSplinter(
                this.barrelEntity,
                this.owner,
                this.positionData.values,
                this.physicsData.values.size,
                ang,
                spec.range,
                spec.speedMul,
                spec.share,
                spec.sizeScale,
                true,
                spec.freezeVal,
                spec.slowAmt,
                spec.slowSec,
                spec.frostbiteSec,
            );
            if (this.talents) child.applyTalents(this.talents);
            if (col) child.styleData.values.color = col;
            this.program?.guideFragment?.(child);
        }
        const { x, y } = this.positionData.values;
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius: 48, color: CASE_BURST_COLORS.frostshard, durationMs: 170 });
    }
}

// ============================================================================
// 1. Cryo Prism (`frostshard` · Ice) — Large crystal + recursive 2-stage shatter (shards hit same target) + Frostbite
// ============================================================================

export class FrostShardShot extends Ranged {
    private readonly rules = this.barrelEntity.definition.bullet.frostshard!;
    private shattered = false;

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.shattered || this.owner.isPhased() || !this.target(unit)) return true;
        this.shattered = true;
        if (this.rules.frostbiteSec > 0 && alive(unit) && !unit.blocksHit(this, { isWeapon: true })) {
            unit.applyEffect("frostbite", { durationSec: this.rules.frostbiteSec });
            clearElementFreezeImmunity(unit);
        }
        const struck = this.hit(unit, 1);
        if (struck && alive(unit)) {
            unit.applyEffect("slow", { amount: this.rules.slow, durationSec: this.rules.slowSec, sourceKey: "frostshard" });
            if (unit.isTankLikeTarget()) unit.applyEffect("freeze", { amount: this.rules.freeze });
        }
        this.spawnShards();
        this.destroy();
        return true;
    }

    protected override end() {
        if (!this.shattered && this.hash && !this.deletionAnimation && this.healthData.values.health > 0) {
            this.shattered = true;
            this.spawnShards();
        }
        this.destroy();
    }

    private spawnShards() {
        if (!this.allowed || this.owner.isPhased()) return;
        const { shards, spreadDeg, shardRange, shardSpeed, shardShare, subShards, subSpreadDeg, subRange, subShare, slow, slowSec, freeze, frostbiteSec } = this.rules;
        const half = (shards - 1) * 0.5;
        const step = shards > 1 ? (spreadDeg * 2 * DEG) / (shards - 1) : 0;
        const subSpec: SubSplitSpec = {
            count: subShards,
            spreadDeg: subSpreadDeg,
            range: subRange,
            speedMul: shardSpeed,
            share: subShare,
            sizeScale: 0.74,
            freezeVal: Math.round(freeze * 0.25),
            slowAmt: slow,
            slowSec,
            frostbiteSec,
        };
        for (let i = 0; i < shards; i++) {
            const ang = this.movementAngle + (i - half) * step;
            const s = new CaseSplinter(
                this.barrelEntity,
                this.owner,
                this.positionData.values,
                this.physicsData.values.size,
                ang,
                shardRange,
                shardSpeed,
                shardShare,
                0.68,
                true,
                Math.round(freeze * 0.4),
                slow,
                slowSec,
                frostbiteSec,
                subSpec,
            );
            this.inheritMeta(s);
        }
        const { x, y } = this.positionData.values;
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius: 78, color: CASE_BURST_COLORS.frostshard, durationMs: 220 });
    }

    public getBarrel(): Barrel {
        return this.barrelEntity;
    }

    protected inheritMeta(child: CaseSplinter) {
        if (this.talents) child.applyTalents(this.talents);
        if (this.definitionColor()) child.styleData.values.color = this.definitionColor()!;
        this.program?.guideFragment?.(child);
    }

    private definitionColor() {
        return this.barrelEntity.definition.bullet.color;
    }
}

// ============================================================================
// 2. Volt Orb (`voltpulse` · Lightning) — Teal-cyan electric orb, infinite pierce + continuous proximity zaps
// ============================================================================

export class VoltPulseShot extends Ranged {
    private readonly rules = this.barrelEntity.definition.bullet.voltpulse!;
    private readonly pierced = new Set<LivingEntity>();
    private readonly zapIntervalTicks: number;
    private nextZapTick: number;

    public constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.zapIntervalTicks = Math.max(1, Math.round(this.rules.zapIntervalSec * SERVER_TPS));
        this.nextZapTick = this.spawnTick + 1;
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || !this.target(unit)) return true;
        if (this.pierced.has(unit)) return true;
        this.pierced.add(unit);
        this.hit(unit, 1);
        return true;
    }

    public override tick(tick: number) {
        super.tick(tick);
        if (!alive(this) || !this.allowed || this.owner.isPhased()) return;
        if (tick < this.nextZapTick) return;
        this.nextZapTick = tick + this.zapIntervalTicks;

        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y)?.kind === "gate" || this.game.arena.shortcutAt(x, y)) return;

        const { zapRadius, zapShare, maxTargets } = this.rules;
        triggerDendroCoresInCircle(this.game, this, x, y, zapRadius, tick, { element: "lightning" });

        const candidates = livingInCircle(this.game, x, y, zapRadius, (u) => this.target(u));
        if (candidates.length === 0) return;

        const limit = Math.max(1, maxTargets);
        let picked = candidates;
        if (candidates.length > limit) {
            picked = candidates
                .map((u) => {
                    const dx = u.positionData.values.x - x;
                    const dy = u.positionData.values.y - y;
                    return { u, d2: dx * dx + dy * dy };
                })
                .sort((a, b) => a.d2 - b.d2)
                .slice(0, limit)
                .map((entry) => entry.u);
        }

        for (const u of picked) {
            const tx = u.positionData.values.x;
            const ty = u.positionData.values.y;
            const blocked = u.blocksHit(this, { isWeapon: true });
            this.hit(u, zapShare);
            if (!blocked) {
                this.game.emitVisualEvent({
                    kind: VisualEventKind.Arc,
                    x,
                    y,
                    to: { x: tx, y: ty },
                    radius: Math.hypot(tx - x, ty - y),
                    color: CASE_BURST_COLORS.voltpulse,
                    durationMs: 180,
                });
            }
        }
    }

    protected override end() {
        if (alive(this) && this.allowed && !this.owner.isPhased()) {
            const { x, y } = this.positionData.values;
            this.game.emitVisualEvent({
                kind: VisualEventKind.ShellBurst,
                x,
                y,
                radius: Math.max(58, this.rules.zapRadius * 0.45),
                color: CASE_BURST_COLORS.voltpulse,
                durationMs: 200,
            });
        }
        this.destroy();
    }
}

// ============================================================================
// 3. Thermonuclear Core (`pyrocore` · Fire) — Detonates into an expanding nuclear zone that ramps up on dwell
// ============================================================================

export class PyroCoreShot extends Ranged {
    public override detonateInPlace() { this.detonate(this.game.tick); }

    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.pyrocore!;
    private detonated = false;
    private opened = 0;
    private totalTicks = 0;
    private intervalTicks = 0;
    private nextPulse = 0;
    private readonly dwellStacks = new Map<LivingEntity, number>();

    public constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.nameData.flags = NameFlags.hiddenName;
    }

    public override get chargesCapacitors() { return !this.grounded; }
    public override bend(angle: number) { if (!this.grounded) super.bend(angle); }

    public override tryCustomImpact(unit: LivingEntity) {
        if (this.grounded) return true;
        if (isShot(unit)) return false;
        if (unit.isShield()) {
            if (unit.relationsData.values.team === this.relationsData.values.team) return false;
            if (!this.detonated && !this.owner.isPhased()) this.detonate(this.game.tick);
            return true;
        }
        if (this.detonated || this.owner.isPhased() || !this.target(unit)) return true;
        this.detonate(this.game.tick);
        return true;
    }

    protected override end() {
        if (this.grounded) return;
        if (!this.detonated && alive(this)) {
            this.detonate(this.game.tick);
            return;
        }
        this.destroy(false);
    }

    public override tick(tick: number) {
        if (this.grounded) {
            if (this.hasProgramTick && this.program) this.program.onTick(tick);
            return;
        }
        super.tick(tick);
    }

    private detonate(tick: number) {
        if (this.detonated) return;
        this.detonated = true;
        if (!this.allowed || this.owner.isPhased()) {
            this.destroy(false);
            return;
        }
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y)?.kind === "gate" || this.game.arena.shortcutAt(x, y)) {
            this.destroy(false);
            return;
        }

        const { startRadius, durationSec, intervalSec, directShare } = this.rules;
        triggerDendroCoresInCircle(this.game, this, x, y, startRadius, tick, { element: "fire" });
        for (const u of livingInCircle(this.game, x, y, startRadius, (t) => this.target(t))) {
            this.hit(u, directShare, "explosion");
        }
        this.game.emitVisualEvent({
            kind: VisualEventKind.ShellBurst,
            x,
            y,
            radius: Math.max(startRadius * 1.15, 110),
            color: CASE_BURST_COLORS.pyrocore,
            durationMs: 320,
        });

        if (!this.canPlaceAt(x, y) || solidContact(this.game, x, y, 0)) {
            this.destroy(false);
            return;
        }

        const total = Math.max(1, Math.ceil(durationSec * SERVER_TPS));
        const interval = Math.max(1, Math.round(intervalSec * SERVER_TPS));
        if (!this.place("nuke", startRadius, total, "case")) {
            this.destroy(false);
            return;
        }

        this.healthData.health = this.healthData.values.maxHealth;
        this.opened = tick;
        this.totalTicks = total;
        this.intervalTicks = interval;
        this.nextPulse = tick + interval;
        this.dwellStacks.clear();
        this.game.entities.weaponAreas.add(this);
    }

    public beforeContacts(tick: number): void {
        if (!this.hash || this.deletionAnimation || !this.allowed) {
            this.destroy(false);
            return;
        }
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y) || this.game.arena.shortcutAt(x, y) || solidContact(this.game, x, y, 0)) {
            this.destroy(false);
            return;
        }

        const elapsed = Math.max(0, tick - this.opened);
        const left = this.totalTicks - elapsed;
        if (left <= 0) {
            this.destroy(false);
            return;
        }

        const p = Math.min(1, elapsed / this.totalTicks);
        const ease = 0.65 * p + 0.35 * (1 - (1 - p) * (1 - p));
        const curRadius = this.rules.startRadius + (this.rules.maxRadius - this.rules.startRadius) * ease;
        this.physicsData.size = curRadius;
        this.physicsData.width = Math.max(0, left);

        if (this.owner.isPhased() || tick < this.nextPulse) return;
        this.nextPulse += this.intervalTicks;

        triggerDendroCoresInCircle(this.game, this, x, y, curRadius, tick, { element: "fire" });
        const inside = livingInCircle(this.game, x, y, curRadius, (u) => this.target(u));
        const insideSet = new Set(inside);
        for (const prev of Array.from(this.dwellStacks.keys())) {
            if (!insideSet.has(prev) || !alive(prev)) this.dwellStacks.delete(prev);
        }

        for (const unit of inside) {
            const stacks = this.dwellStacks.get(unit) ?? 0;
            const ramp = Math.min(this.rules.maxRamp, stacks * this.rules.rampPerTick);
            this.hit(unit, this.rules.tickShare * (1 + ramp));
            this.dwellStacks.set(unit, stacks + 1);
        }
    }

    public override delete() {
        this.dwellStacks.clear();
        this.game.entities.weaponAreas.delete(this);
        super.delete();
    }
}

// ============================================================================
// 4. Torrent Rail (`hydrojet` · Water) — High-speed 2-target pierce + hydro splash + segmented Water trail
// ============================================================================

const MAX_HYDRO_SEGMENTS = 4;
const HYDRO_BEND_RAD = 0.12;

interface HydroStep {
    readonly ax: number;
    readonly ay: number;
    readonly bx: number;
    readonly by: number;
    readonly expires: number;
}

interface HydroSegment {
    readonly angle: number;
    readonly steps: HydroStep[];
}

const hydroTrails = new WeakMap<GameServer, { open: Set<HydroTrail>; lastTick: number }>();
const hydroNext = new WeakMap<LivingEntity, number>();

export class HydroJetShot extends Ranged {
    public override detonateInPlace() {
        this.splash(null);
        this.destroy(false);
    }

    private readonly rules = this.barrelEntity.definition.bullet.hydrojet!;
    private readonly pierced = new Set<LivingEntity>();
    private splashed = false;
    private trail?: HydroTrail;
    private lastX = this.positionData.values.x;
    private lastY = this.positionData.values.y;
    private prevTick = this.spawnTick;

    public override tick(tick: number) {
        if (tick > this.prevTick && !this.deletionAnimation) {
            this.flushTrail(tick);
            this.prevTick = tick;
        }
        super.tick(tick);
    }

    private flushTrail(tick: number) {
        const { x, y } = this.positionData.values;
        if (Math.hypot(x - this.lastX, y - this.lastY) > 1e-3) {
            this.recordStep(this.lastX, this.lastY, x, y, tick);
        }
        this.lastX = x;
        this.lastY = y;
    }

    private recordStep(ax: number, ay: number, bx: number, by: number, tick: number) {
        if (!this.allowed) return;
        const pieces = this.validPieces(ax, ay, bx, by);
        if (!pieces.length) return;
        if (!this.trail) {
            const [px, py] = pieces[0];
            const trail = new HydroTrail(this, px, py, this.barrelEntity, this.tank, this.tankDefinition, this.movementAngle);
            if (!trail.open()) return;
            this.trail = trail;
        }
        if (!this.trail.hash || this.trail.deletionAnimation) return;
        for (const [px, py, qx, qy] of pieces) {
            this.trail.addStep(px, py, qx, qy, tick);
        }
    }

    /** Exclude shores, shortcuts and domes from a single-tick flight segment. */
    private validPieces(ax: number, ay: number, bx: number, by: number): [number, number, number, number][] {
        const { arena } = this.game;
        const blocked = (x: number, y: number) =>
            !!arena.shores?.isWall(x, y) || arena.shortcutAt(x, y) || !!arena.domeGrid?.at(x, y);
        const aBad = blocked(ax, ay), bBad = blocked(bx, by);
        if (aBad && bBad) return [];
        const dx = bx - ax, dy = by - ay;
        const clip = (fx: number, fy: number, tx: number, ty: number) => {
            let t = arena.shores?.freeWay(fx, fy, tx, ty) ?? 1;
            if (arena.domeGrid) t = Math.min(t, arena.domeGrid.freeWay(fx, fy, tx, ty));
            return Math.max(0, Math.min(1, t));
        };
        if (!aBad && !bBad) {
            if (!arena.shores?.crosses(ax, ay, bx, by) && !arena.domeGrid?.between({ x: ax, y: ay }, { x: bx, y: by })) {
                const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5;
                return blocked(mx, my) ? [] : [[ax, ay, bx, by]];
            }
            const t1 = clip(ax, ay, bx, by), t2 = clip(bx, by, ax, ay);
            const out: [number, number, number, number][] = [];
            if (t1 > 1e-3) out.push([ax, ay, ax + dx * t1, ay + dy * t1]);
            if (t2 > 1e-3) out.push([bx - dx * t2, by - dy * t2, bx, by]);
            return out;
        }
        if (!aBad && bBad) {
            const t = clip(ax, ay, bx, by);
            return t > 1e-3 ? [[ax, ay, ax + dx * t, ay + dy * t]] : [];
        }
        const t = clip(bx, by, ax, ay);
        return t > 1e-3 ? [[bx - dx * t, by - dy * t, bx, by]] : [];
    }

    private applyElemVuln(unit: LivingEntity) {
        if (this.rules.elemVuln > 0 && this.rules.elemVulnSec > 0 && alive(unit)) {
            unit.applyEffect("elem_vuln", {
                amount: this.rules.elemVuln,
                durationSec: this.rules.elemVulnSec,
                sourceKey: "hydrojet",
            });
        }
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || !this.target(unit)) return true;
        if (this.pierced.has(unit)) return true;
        this.pierced.add(unit);
        const struck = this.hit(unit, 1);
        if (struck) this.applyElemVuln(unit);
        if (this.pierced.size >= this.rules.pierce) {
            this.flushTrail(this.game.tick);
            this.splash(unit);
            this.destroy();
        }
        return true;
    }

    protected override end() {
        this.flushTrail(this.game.tick);
        if (!this.splashed && this.pierced.size > 0 && this.hash && !this.deletionAnimation && this.healthData.values.health > 0) {
            this.splash(null);
        }
        this.destroy();
    }

    private splash(skip: LivingEntity | null) {
        if (this.splashed || !this.allowed || this.owner.isPhased()) return;
        this.splashed = true;
        const { x, y } = this.positionData.values;
        const { splashRadius, splashShare } = this.rules;
        if (this.game.arena.domeGrid?.at(x, y)?.kind === "gate" || this.game.arena.shortcutAt(x, y)) return;
        for (const u of livingInCircle(this.game, x, y, splashRadius, (t) => this.target(t))) {
            if (u === skip && !alive(u)) continue;
            const struck = this.hit(u, splashShare, "explosion");
            if (struck) this.applyElemVuln(u);
        }
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius: splashRadius, color: CASE_BURST_COLORS.hydrojet, durationMs: 220 });
    }
}

export class HydroTrail extends StormShot {
    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.hydrojet!;
    private readonly shotId: number;
    private readonly durationTicks: number;
    private readonly intervalTicks: number;
    private readonly pulseShare: number;
    private readonly segments: HydroSegment[] = [];
    private segmentsCreated = 0;

    public constructor(shell: HydroJetShot, startX: number, startY: number, ...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.isProjectileFlag = false;
        this.shotId = shell.meterShotId;
        this.talents = shell.talents;
        this.damagePerTick = shell.getCollisionDamageAgainst(this);
        this.healthData.values.health = this.healthData.values.maxHealth = shell.healthData.values.maxHealth;
        this.styleData.values.color = shell.styleData.values.color;
        this.positionData.values.x = startX;
        this.positionData.values.y = startY;
        this.nameData.flags = NameFlags.hiddenName;
        this.lifeLength = Infinity;
        this.baseSpeed = this.baseAccel = 0;
        this.durationTicks = Math.max(1, Math.ceil(this.rules.trailDurationSec * SERVER_TPS));
        this.intervalTicks = Math.max(1, Math.ceil(this.rules.trailIntervalSec * SERVER_TPS));
        this.pulseShare = this.rules.trailDamage / Math.max(1, Math.ceil(this.durationTicks / this.intervalTicks));
    }

    public override getMeterShotId() { return this.shotId; }
    public override get chargesCapacitors() { return false; }
    public override isProjectile() { return false; }
    public get segmentCount() { return this.segments.length; }
    public get activeSegments(): readonly { readonly ax: number; readonly ay: number; readonly bx: number; readonly by: number }[] {
        return this.segments.map((seg) => {
            const first = seg.steps[0], last = seg.steps[seg.steps.length - 1];
            return { ax: first.ax, ay: first.ay, bx: last.bx, by: last.by };
        });
    }

    public open(): boolean {
        if (!this.place("hydro", 0, this.rules.trailWidth, "case")) {
            this.destroy(false);
            return false;
        }
        let group = hydroTrails.get(this.game);
        if (!group) hydroTrails.set(this.game, (group = { open: new Set(), lastTick: -1 }));
        group.open.add(this);
        this.game.entities.weaponAreas.add(this);
        return true;
    }

    public addStep(ax: number, ay: number, bx: number, by: number, tick: number) {
        const stepAngle = Math.atan2(by - ay, bx - ax);
        const step: HydroStep = { ax, ay, bx, by, expires: tick + 1 + this.durationTicks };
        const current = this.segments[this.segments.length - 1];
        if (current) {
            const tail = current.steps[current.steps.length - 1];
            const continuous = Math.hypot(ax - tail.bx, ay - tail.by) <= 2;
            const straight = Math.abs(shortestAngleDiffRad(current.angle, stepAngle)) <= HYDRO_BEND_RAD;
            if (continuous && straight) {
                current.steps.push(step);
                this.syncGeometry();
                return;
            }
        }
        if (this.segmentsCreated >= MAX_HYDRO_SEGMENTS) return;
        this.segmentsCreated++;
        this.segments.push({ angle: stepAngle, steps: [step] });
        this.syncGeometry();
    }

    private prune(tick: number): boolean {
        let changed = false;
        for (let i = this.segments.length - 1; i >= 0; i--) {
            const steps = this.segments[i].steps;
            while (steps.length > 0 && tick >= steps[0].expires) {
                steps.shift();
                changed = true;
            }
            if (steps.length === 0) {
                this.segments.splice(i, 1);
                changed = true;
            }
        }
        if (changed && this.segments.length > 0) this.syncGeometry();
        return this.segments.length > 0;
    }

    private syncGeometry() {
        const ends = this.activeSegments, [line] = ends;
        let x = (line.ax + line.bx) / 2, y = (line.ay + line.by) / 2;
        let half = Math.hypot(line.bx - line.ax, line.by - line.ay) / 2;
        let name = "ground:case:hydro";
        if (ends.length > 1) {
            const xs = ends.flatMap((s) => [s.ax, s.bx]), ys = ends.flatMap((s) => [s.ay, s.by]);
            const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
            x = (minX + maxX) / 2;
            y = (minY + maxY) / 2;
            half = Math.hypot(maxX - minX, maxY - minY) / 2;
            name += ":" + ends.map((s) => [s.ax, s.ay, s.bx, s.by].map(Math.round).join()).join(";");
        }
        this.positionData.x = x;
        this.positionData.y = y;
        this.positionData.angle = this.segments[0].angle;
        this.physicsData.size = half;
        if (this.nameData.values.name !== name) this.nameData.name = name;
    }

    private hitAt(unit: LivingEntity, share: number, cx: number, cy: number) {
        const pos = this.positionData.values, ox = pos.x, oy = pos.y;
        pos.x = cx;
        pos.y = cy;
        try {
            return this.hit(unit, share);
        } finally {
            pos.x = ox;
            pos.y = oy;
        }
    }

    public beforeContacts(tick: number) {
        const group = hydroTrails.get(this.game);
        if (!group || group.lastTick === tick) return;
        group.lastTick = tick;
        const best = new Map<LivingEntity, { trail: HydroTrail; power: number; cx: number; cy: number }>();
        for (const trail of Array.from(group.open)) {
            if (!trail.hash || trail.deletionAnimation) { group.open.delete(trail); continue; }
            if (!trail.allowed || !trail.prune(tick)) {
                trail.destroy(false);
                continue;
            }
            if (trail.owner.isPhased()) continue;
            const half = trail.rules.trailWidth * 0.5;
            const mult = computeProjectileAttackMultiplier(trail);
            const { game } = trail, { team } = trail.relationsData.values;
            for (const seg of trail.segments) {
                const first = seg.steps[0], last = seg.steps[seg.steps.length - 1];
                const ax = first.ax, ay = first.ay, bx = last.bx, by = last.by;
                const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
                const units = livingOnLine(game, ax, ay, bx, by, half, (u) => {
                    if (isShot(u) || u.isShield() || u.isPhased() || u.damageReduction <= 0) return false;
                    if (u === trail.owner || (u.relationsData.values.team === team && team !== null)) return false;
                    if (game.arena.shortcutAt(u.positionData.values.x, u.positionData.values.y)) return false;
                    if (tick < (hydroNext.get(u) ?? 0)) return false;
                    const { along } = alongLine(ax, ay, bx, by, u.positionData.values.x, u.positionData.values.y);
                    const cx = ax + (along * dx) / len, cy = ay + (along * dy) / len;
                    if (wallsBetween(game, cx, cy, u.positionData.values.x, u.positionData.values.y)) return false;
                    if (game.arena.domeGrid?.between({ x: cx, y: cy }, u.positionData.values)) return false;
                    return true;
                });
                for (const unit of units) {
                    const { along } = alongLine(ax, ay, bx, by, unit.positionData.values.x, unit.positionData.values.y);
                    const cx = ax + (along * dx) / len, cy = ay + (along * dy) / len;
                    const pos = trail.positionData.values, ox = pos.x, oy = pos.y;
                    pos.x = cx; pos.y = cy;
                    const blocked = unit.blocksHit(trail, { isWeapon: true });
                    pos.x = ox; pos.y = oy;
                    if (blocked) continue;
                    const power = trail.strikeDamage(unit, trail.pulseShare, trail.healthData.values.maxHealth) * mult;
                    const prev = best.get(unit);
                    if (!prev || power > prev.power) best.set(unit, { trail, power, cx, cy });
                }
            }
        }
        for (const [unit, { trail, cx, cy }] of best) {
            const struck = trail.hitAt(unit, trail.pulseShare, cx, cy);
            if (struck && alive(unit) && trail.rules.elemVuln > 0 && trail.rules.elemVulnSec > 0) {
                unit.applyEffect("elem_vuln", {
                    amount: trail.rules.elemVuln,
                    durationSec: trail.rules.elemVulnSec,
                    sourceKey: "hydrojet",
                });
            }
            hydroNext.set(unit, tick + trail.intervalTicks);
        }
    }

    public override tick() { if (!this.hash || !this.allowed) this.destroy(false); }

    public override delete() {
        hydroTrails.get(this.game)?.open.delete(this);
        this.game.entities.weaponAreas.delete(this);
        super.delete();
    }
}

// ============================================================================
// 5. Meteor Breaker (`quakeround` · Earth / Blunt) — Heavy shield & armor breaker round
// ============================================================================

export class QuakeRoundShot extends Ranged {
    private hitDone = false;

    public override tryCustomImpact(unit: LivingEntity) {
        if (isShot(unit)) return false;
        if (unit.isShield()) {
            // Bonus damage vs shields / plates handled cleanly in Bullet.strike()
            if (this.hitDone || this.owner.isPhased() || !this.target(unit)) return true;
            this.hitDone = true;
            this.hit(unit, 1);
            const { x, y } = this.positionData.values;
            this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius: 75, color: CASE_BURST_COLORS.quakeround, durationMs: 220 });
            this.destroy();
            return true;
        }
        if (this.hitDone || this.owner.isPhased() || !this.target(unit)) return true;
        this.hitDone = true;
        this.hit(unit, 1);
        const { x, y } = this.positionData.values;
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius: 68, color: CASE_BURST_COLORS.quakeround, durationMs: 200 });
        this.destroy();
        return true;
    }

    protected override end() {
        this.destroy();
    }
}

// ============================================================================
// 6. Vine Lasher (`briarneedle` · Grass) — Sprouts a rooted thorny vine at hit point that continuously lashes nearby enemies
// ============================================================================

export class BriarNeedleShot extends Ranged {
    public override nameData: NameGroup = new NameGroup(this);
    private readonly rules = this.barrelEntity.definition.bullet.briarneedle!;
    private sprouted = false;
    private opened = 0;
    private totalTicks = 0;
    private intervalTicks = 0;
    private nextPulse = 0;

    public constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.nameData.flags = NameFlags.hiddenName;
    }

    public override get chargesCapacitors() { return !this.grounded; }
    public override bend(angle: number) { if (!this.grounded) super.bend(angle); }
    public override isSummonDamageSource(): boolean { return this.grounded; }

    public override tryCustomImpact(unit: LivingEntity) {
        if (this.grounded) return true;
        if (isShot(unit)) return false;
        if (unit.isShield()) {
            if (unit.relationsData.values.team === this.relationsData.values.team) return false;
            if (!this.sprouted && !this.owner.isPhased()) {
                this.hit(unit, this.rules.directShare);
                this.sprout(this.game.tick);
            }
            return true;
        }
        if (this.sprouted || this.owner.isPhased() || !this.target(unit)) return true;
        this.hit(unit, this.rules.directShare);
        this.sprout(this.game.tick);
        return true;
    }

    protected override end() {
        if (this.grounded) return;
        this.destroy(false);
    }

    public override tick(tick: number) {
        if (this.grounded) {
            if (this.hasProgramTick && this.program) this.program.onTick(tick);
            return;
        }
        super.tick(tick);
    }

    private sprout(tick: number) {
        if (this.sprouted) return;
        this.sprouted = true;
        if (!this.allowed || this.owner.isPhased()) {
            this.destroy(false);
            return;
        }
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y)?.kind === "gate" || this.game.arena.shortcutAt(x, y)) {
            this.destroy(false);
            return;
        }
        this.game.emitVisualEvent({
            kind: VisualEventKind.ShellBurst,
            x,
            y,
            radius: 72,
            color: CASE_BURST_COLORS.briarneedle,
            durationMs: 220,
        });

        if (!this.canPlaceAt(x, y) || solidContact(this.game, x, y, 0)) {
            this.destroy(false);
            return;
        }

        const { attackRadius, durationSec, intervalSec } = this.rules;
        const total = Math.max(1, Math.ceil(durationSec * SERVER_TPS));
        const interval = Math.max(1, Math.round(intervalSec * SERVER_TPS));
        if (!this.place("vine", attackRadius, total, "case")) {
            this.destroy(false);
            return;
        }

        this.healthData.health = this.healthData.values.maxHealth;
        this.opened = tick;
        this.totalTicks = total;
        this.intervalTicks = interval;
        this.nextPulse = tick + Math.min(interval, 6);
        this.game.entities.weaponAreas.add(this);
    }

    public beforeContacts(tick: number): void {
        if (!this.hash || this.deletionAnimation || !this.allowed) {
            this.destroy(false);
            return;
        }
        const { x, y } = this.positionData.values;
        if (this.game.arena.domeGrid?.at(x, y) || this.game.arena.shortcutAt(x, y) || solidContact(this.game, x, y, 0)) {
            this.destroy(false);
            return;
        }

        const elapsed = Math.max(0, tick - this.opened);
        const left = this.totalTicks - elapsed;
        if (left <= 0) {
            this.destroy(false);
            return;
        }
        this.physicsData.width = Math.max(0, left);

        if (this.owner.isPhased() || tick < this.nextPulse) return;
        this.nextPulse = tick + this.intervalTicks;

        const { attackRadius, lashShare, maxTargets } = this.rules;
        const candidates = livingInCircle(this.game, x, y, attackRadius, (u) => this.target(u));
        if (candidates.length === 0) return;

        const cap = Math.max(1, maxTargets);
        const ranked = candidates
            .map((u) => {
                const dx = u.positionData.values.x - x;
                const dy = u.positionData.values.y - y;
                return { u, d2: dx * dx + dy * dy };
            })
            .sort((a, b) => a.d2 - b.d2)
            .slice(0, cap);

        const headTarget = ranked[0].u;
        this.positionData.angle = Math.atan2(
            headTarget.positionData.values.y - y,
            headTarget.positionData.values.x - x,
        );

        for (const { u } of ranked) {
            const tx = u.positionData.values.x;
            const ty = u.positionData.values.y;
            const blocked = u.blocksHit(this, { isWeapon: true });
            this.hit(u, lashShare);
            if (!blocked) {
                this.game.emitVisualEvent({
                    kind: VisualEventKind.ScorpionSting,
                    x,
                    y,
                    to: { x: tx, y: ty },
                    radius: 44,
                    color: CASE_BURST_COLORS.briarneedle,
                    durationMs: 220,
                });
            }
        }
    }

    public override delete() {
        this.game.entities.weaponAreas.delete(this);
        super.delete();
    }

    public getBarrel(): Barrel {
        return this.barrelEntity;
    }
}

// ============================================================================
// 7. Gale Cutter (`galereaver` · Wind) — Piercing crescent wind blade + gentle vortex pull
// ============================================================================

export class GaleReaverShot extends Ranged {
    private readonly rules = this.barrelEntity.definition.bullet.galereaver!;
    private readonly pierced = new Set<LivingEntity>();
    private pullTick = 0;

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || !this.target(unit)) return true;
        if (this.pierced.has(unit)) return true;
        this.pierced.add(unit);
        this.hit(unit, 1);
        return true;
    }

    public override tick(tick: number) {
        super.tick(tick);
        if (!this.hash || this.deletionAnimation || !this.allowed || this.owner.isPhased()) return;
        if (++this.pullTick % 2 !== 0) return;
        const { x, y } = this.positionData.values;
        const { pullRadius, pull, heavy } = this.rules;
        if (this.game.arena.domeGrid?.at(x, y)?.kind === "gate" || this.game.arena.shortcutAt(x, y)) return;
        for (const unit of livingInCircle(this.game, x, y, pullRadius, (u) => this.target(u))) {
            if (TankBody.isTank(unit) || unit.isDrone()) continue;
            const dx = x - unit.positionData.values.x, dy = y - unit.positionData.values.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 14) {
                const share = unit.fieldPull(this.owner, heavy);
                if (share > 0) {
                    const mag = Math.min(pull, dist * 0.22) * share;
                    unit.applyExternalKnockback((dx / dist) * mag, (dy / dist) * mag);
                }
            }
        }
    }

    protected override end() {
        const { x, y } = this.positionData.values;
        if (this.hash && !this.deletionAnimation && this.allowed) {
            this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius: this.rules.pullRadius * 0.72, color: CASE_BURST_COLORS.galereaver, durationMs: 210 });
        }
        this.destroy();
    }
}
