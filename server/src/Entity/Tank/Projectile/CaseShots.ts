import { SERVER_TPS, VisualEventKind } from "../../../../../shared/src";
import { StyleFlags } from "../../../Const/Enums";
import { livingInCircle } from "../../../coretank/abilities/area";
import { isShot } from "../../../coretank/abilities/area";
import type LivingEntity from "../../Live";
import type Barrel from "../Barrel";
import TankBody from "../TankBody";
import { Ranged } from "./StormShots";

/** Distinct ShellBurst color tags routed to client/src/render/caseGear.ts without changing protocol enums. */
export const CASE_BURST_COLORS = {
    frostshard: 0x62e2ff,
    voltpulse: 0xb47aff,
    pyrocore: 0xff6229,
    hydrojet: 0x26b4ff,
    quakeround: 0xdfb142,
    briarneedle: 0x56de6b,
    galereaver: 0x5de8c8,
} as const;

const DEG = Math.PI / 180;
const alive = (unit: LivingEntity) => !!unit.hash && !unit.deletionAnimation && unit.healthData.values.health > 0.0001;

// Shared per-owner Static Charge table for Volt Repeater (multi-mounted Volt Repeaters stack together!).
interface StaticState {
    stacks: number;
    expireTick: number;
}
const voltCharges = new WeakMap<TankBody, WeakMap<LivingEntity, StaticState>>();

function addVoltCharge(owner: TankBody, target: LivingEntity, tick: number, decayTicks: number, maxStacks: number): boolean {
    let byTarget = voltCharges.get(owner);
    if (!byTarget) {
        byTarget = new WeakMap();
        voltCharges.set(owner, byTarget);
    }
    const prev = byTarget.get(target);
    const nextStacks = prev && prev.expireTick > tick ? prev.stacks + 1 : 1;
    if (nextStacks >= maxStacks) {
        byTarget.delete(target);
        return true;
    }
    byTarget.set(target, { stacks: nextStacks, expireTick: tick + decayTicks });
    return false;
}

/** Short-range secondary splinter shared by Cryo Prism (`frostshard`) and Thorn Volley (`briarneedle`). */
class CaseSplinter extends Ranged {
    private readonly share: number;
    private readonly hitSet = new Set<LivingEntity>();
    private readonly freezeVal: number;
    private readonly slowAmt: number;
    private readonly slowSec: number;
    private readonly pierceAll: boolean;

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
    ) {
        super(barrel, owner, null, angle);
        this.positionData.x = parentPos.x;
        this.positionData.y = parentPos.y;
        this.physicsData.size = Math.max(8, parentSize * sizeScale);
        this.baseSpeed *= speedMul;
        this.baseAccel *= speedMul;
        this.remaining = range;
        this.setVelocity(this.movementAngle, Math.min(this.baseSpeed, range));
        this.share = share;
        this.pierceAll = pierceAll;
        this.freezeVal = freezeVal;
        this.slowAmt = slowAmt;
        this.slowSec = slowSec;
        this.styleData.flags |= StyleFlags.isFragment;
        this.hitSet.add(owner);
    }

    public skipUnit(u: LivingEntity) {
        this.hitSet.add(u);
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || !this.target(unit)) return true;
        if (this.hitSet.has(unit)) return true;
        this.hitSet.add(unit);
        const struck = this.hit(unit, this.share);
        if (struck && alive(unit)) {
            if (this.slowAmt > 0 && this.slowSec > 0) {
                unit.applyEffect("slow", { amount: this.slowAmt, durationSec: this.slowSec, sourceKey: "frostshard" });
            }
            if (this.freezeVal > 0 && unit.isTankLikeTarget()) {
                unit.applyEffect("freeze", { amount: this.freezeVal });
            }
        }
        if (!this.pierceAll) this.destroy(false);
        return true;
    }

    protected override end() {
        this.destroy(false);
    }
}

// ============================================================================
// 1. Cryo Prism (`frostshard` · Ice) — High-speed crystal + 3-shard forward shatter cone
// ============================================================================

export class FrostShardShot extends Ranged {
    private readonly rules = this.barrelEntity.definition.bullet.frostshard!;
    private shattered = false;

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.shattered || this.owner.isPhased() || !this.target(unit)) return true;
        this.shattered = true;
        const struck = this.hit(unit, 1);
        if (struck && alive(unit)) {
            unit.applyEffect("slow", { amount: this.rules.slow, durationSec: this.rules.slowSec, sourceKey: "frostshard" });
            if (unit.isTankLikeTarget()) unit.applyEffect("freeze", { amount: this.rules.freeze });
        }
        this.spawnShards(unit);
        this.destroy();
        return true;
    }

    protected override end() {
        if (!this.shattered && this.hash && !this.deletionAnimation && this.healthData.values.health > 0) {
            this.shattered = true;
            this.spawnShards(null);
        }
        this.destroy();
    }

    private spawnShards(primary: LivingEntity | null) {
        if (!this.allowed || this.owner.isPhased()) return;
        const { shards, spreadDeg, shardRange, shardSpeed, shardShare, slow, slowSec, freeze } = this.rules;
        const half = Math.floor(shards / 2);
        const step = shards > 1 ? (spreadDeg * 2 * DEG) / (shards - 1) : 0;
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
                0.56,
                true,
                Math.round(freeze * 0.5),
                slow,
                slowSec,
            );
            if (primary) s.skipUnit(primary);
            this.inheritMeta(s);
        }
        const { x, y } = this.positionData.values;
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius: 75, color: CASE_BURST_COLORS.frostshard, durationMs: 220 });
    }

    public getBarrel(): Barrel {
        return this.barrelEntity;
    }

    protected inheritMeta(child: CaseSplinter) {
        if (this.talents) child.applyTalents(this.talents);
        if (this.definitionColor()) child.styleData.values.color = this.definitionColor()!;
    }

    private definitionColor() {
        return this.barrelEntity.definition.bullet.color;
    }
}

// ============================================================================
// 2. Volt Repeater (`voltpulse` · Lightning) — Twin-tempo bolt + shared 3-stack thunder strike
// ============================================================================

export class VoltPulseShot extends Ranged {
    private readonly rules = this.barrelEntity.definition.bullet.voltpulse!;
    private hitDone = false;

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.hitDone || this.owner.isPhased() || !this.target(unit)) return true;
        this.hitDone = true;
        const struck = this.hit(unit, 1);
        if (struck) {
            const decayTicks = Math.max(1, Math.round(this.rules.decaySec * SERVER_TPS));
            const triggered = addVoltCharge(this.owner, unit, this.game.tick, decayTicks, this.rules.stacks);
            if (triggered) {
                const { x, y } = unit.positionData.values;
                if (alive(unit)) {
                    this.hit(unit, this.rules.boltShare);
                }
                // Secondary lightning arc to nearest unhit enemy within arcReach
                const nearby = livingInCircle(this.game, x, y, this.rules.arcReach, (u) => u !== unit && this.target(u));
                let best: LivingEntity | null = null;
                let bestD2 = Infinity;
                for (const u of nearby) {
                    const dx = u.positionData.values.x - x, dy = u.positionData.values.y - y;
                    const d2 = dx * dx + dy * dy;
                    if (d2 < bestD2) { bestD2 = d2; best = u; }
                }
                if (best) this.hit(best, this.rules.arcShare);
                this.game.emitVisualEvent({
                    kind: VisualEventKind.ShellBurst,
                    x,
                    y,
                    radius: Math.max(70, this.rules.arcReach * 0.72),
                    color: CASE_BURST_COLORS.voltpulse,
                    durationMs: 240,
                });
            }
        }
        this.destroy();
        return true;
    }

    protected override end() {
        this.destroy();
    }
}

// ============================================================================
// 3. Inferno Heavy (`pyrocore` · Fire) — Heavy molten core + crisp 145u thermal blast
// ============================================================================

export class PyroCoreShot extends Ranged {
    private readonly rules = this.barrelEntity.definition.bullet.pyrocore!;
    private detonated = false;

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.detonated || this.owner.isPhased() || !this.target(unit)) return true;
        this.detonated = true;
        this.hit(unit, 1);
        this.explode(unit);
        this.destroy();
        return true;
    }

    protected override end() {
        if (!this.detonated && this.hash && !this.deletionAnimation && this.healthData.values.health > 0) {
            this.detonated = true;
            this.explode(null);
        }
        this.destroy();
    }

    private explode(directTarget: LivingEntity | null) {
        if (!this.allowed || this.owner.isPhased()) return;
        const { x, y } = this.positionData.values;
        const { blastRadius, blastShare } = this.rules;
        if (this.game.arena.domeGrid?.at(x, y)?.kind === "gate" || this.game.arena.shortcutAt(x, y)) return;
        const units = livingInCircle(this.game, x, y, blastRadius, (u) => this.target(u));
        for (const u of units) {
            if (u === directTarget && !alive(u)) continue;
            this.hit(u, blastShare);
        }
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius: blastRadius, color: CASE_BURST_COLORS.pyrocore, durationMs: 260 });
    }
}

// ============================================================================
// 4. Torrent Rail (`hydrojet` · Water) — High-speed 2-target full pierce + hydro splash
// ============================================================================

export class HydroJetShot extends Ranged {
    private readonly rules = this.barrelEntity.definition.bullet.hydrojet!;
    private readonly pierced = new Set<LivingEntity>();
    private splashed = false;

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.owner.isPhased() || !this.target(unit)) return true;
        if (this.pierced.has(unit)) return true;
        this.pierced.add(unit);
        this.hit(unit, 1);
        if (this.pierced.size >= this.rules.pierce) {
            this.splash(unit);
            this.destroy();
        }
        return true;
    }

    protected override end() {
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
            this.hit(u, splashShare);
        }
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius: splashRadius, color: CASE_BURST_COLORS.hydrojet, durationMs: 220 });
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
// 6. Thorn Volley (`briarneedle` · Grass) — Low-FP swift grass needle + twin thorn split
// ============================================================================

export class BriarNeedleShot extends Ranged {
    private readonly rules = this.barrelEntity.definition.bullet.briarneedle!;
    private splitDone = false;

    public override tryCustomImpact(unit: LivingEntity) {
        if (unit.isShield() || isShot(unit)) return false;
        if (this.splitDone || this.owner.isPhased() || !this.target(unit)) return true;
        this.splitDone = true;
        this.hit(unit, 1);
        if (this.allowed) {
            const { splinters, spreadDeg, splinterRange, splinterSpeed, splinterShare } = this.rules;
            const spread = spreadDeg * DEG;
            for (let i = 0; i < splinters; i++) {
                const sign = splinters === 2 ? (i === 0 ? -1 : 1) : (i - (splinters - 1) * 0.5);
                const s = new CaseSplinter(
                    this.barrelEntity,
                    this.owner,
                    this.positionData.values,
                    this.physicsData.values.size,
                    this.movementAngle + sign * spread,
                    splinterRange,
                    splinterSpeed,
                    splinterShare,
                    0.52,
                    false,
                );
                s.skipUnit(unit);
                if (this.talents) s.applyTalents(this.talents);
                const col = this.barrelEntity.definition.bullet.color;
                if (col) s.styleData.values.color = col;
            }
            const { x, y } = this.positionData.values;
            this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius: 62, color: CASE_BURST_COLORS.briarneedle, durationMs: 200 });
        }
        this.destroy();
        return true;
    }

    protected override end() {
        this.destroy();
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
