import {
    SANDBOX_DUMMY_BASE_HP,
    SANDBOX_DUMMY_BODY_DAMAGE,
    SANDBOX_DUMMY_DEFENSE_MAX,
    SANDBOX_DUMMY_DEFENSE_MIN,
    SANDBOX_DUMMY_DPS_WINDOW_SEC,
    SANDBOX_DUMMY_HP_MUL_MAX,
    SANDBOX_DUMMY_HP_MUL_MIN,
    SANDBOX_DUMMY_MOVE_RADIUS,
    SANDBOX_DUMMY_RADIUS,
    SANDBOX_DUMMY_REGEN_DELAY_SEC,
    SANDBOX_DUMMY_SPEED_PER_TICK,
    type DummyMoveMode,
    type EffectId,
} from "../../../../shared/src";
import { tps as SERVER_TPS } from "../../config";
import { Color, PhysicsFlags, StyleFlags } from "../../Const/Enums";
import LivingEntity, { type ReceiveDamageOptions } from "../../Entity/Live";
import ObjectEntity from "../../Entity/Object";
import type GameServer from "../../Game";
import { NameGroup } from "../../Native/FieldGroups";
import type { ApplyEffectOptions, ApplyEffectResult } from "../effects";
import { constrain } from "../../util";

export interface TargetDummyConfig {
    readonly hpMul?: number;
    readonly defensePoints?: number;
    readonly moveMode?: DummyMoveMode;
    readonly allowEffects?: boolean;
    readonly anchorX: number;
    readonly anchorY: number;
}

interface DpsSample {
    tick: number;
    amount: number;
}

/**
 * Sandbox Target Dummy (docs/plan/05-modes.md "木桩"):
 * - Tank-shaped target (Lv45 medium-core radius, concentric target emblem)
 * - Default HP = 278 (medium Lv45 with 7 MaxHealth points), scaled by `hpMul` in [0.1, 20]
 * - Body damage = 5, defense points in [0, 400] (default 0), optional `fx`/`nofx` status-effect toggle
 * - Movement modes: `static`, `strafe` (±300 horizontal), `orbit` (radius 300) at Lv45 medium 7-speed
 * - Hostile to all players in the room (neutral arena team), passes cleanly through shapes & other dummies
 * - Unkillable: HP floors at 1 (even under execute thresholds); refills to full HP 5s after last hit
 * - Accepts all weapon & skill targeting/effects (Freeze, Poison, Track, Execute, Repulse, Blackout, etc.)
 *   without counting as a kill, granting score, or triggering "on kill" passives
 * - Accumulates merged per-tick settled damage & 5-second rolling DPS (uncapped by remaining HP)
 */
export class TargetDummy extends LivingEntity {
    public nameData: NameGroup = new NameGroup(this);

    public readonly hpMul: number;
    public readonly defensePoints: number;
    public readonly moveMode: DummyMoveMode;
    public readonly allowEffects: boolean;
    public readonly anchorX: number;
    public readonly anchorY: number;

    private strafeDir: 1 | -1 = 1;
    private orbitAngleRad = 0;

    private tickDamageAccum = 0;
    private readonly dpsSamples: DpsSample[] = [];
    private dpsWindowSum = 0;
    /** Last DPS value broadcast in 0x12 (tenths precision) for change-only wire sync. */
    public lastBroadcastDpsTenths = -1;

    public constructor(game: GameServer, config: TargetDummyConfig) {
        super(game);

        this.hpMul = constrain(
            Number.isFinite(config.hpMul ?? 1) ? (config.hpMul ?? 1) : 1,
            SANDBOX_DUMMY_HP_MUL_MIN,
            SANDBOX_DUMMY_HP_MUL_MAX
        );
        this.defensePoints = constrain(
            Math.round(Number.isFinite(config.defensePoints ?? 0) ? (config.defensePoints ?? 0) : 0),
            SANDBOX_DUMMY_DEFENSE_MIN,
            SANDBOX_DUMMY_DEFENSE_MAX
        );
        this.moveMode = config.moveMode ?? "static";
        this.allowEffects = config.allowEffects !== false;

        const radius = SANDBOX_DUMMY_RADIUS;
        const arena = game.arena.arenaData.values;
        const minX = arena.leftX + radius;
        const maxX = arena.rightX - radius;
        const minY = arena.topY + radius;
        const maxY = arena.bottomY - radius;
        this.anchorX = constrain(config.anchorX, minX, maxX);
        this.anchorY = constrain(config.anchorY, minY, maxY);

        this.relationsData.values.team = game.arena;
        this.relationsData.values.owner = game.arena;

        this.physicsData.values.sides = 1;
        this.physicsData.values.size = radius;
        this.physicsData.values.pushFactor = 1;
        this.physicsData.values.absorbtionFactor = 0;
        this.physicsData.values.flags |= PhysicsFlags.noOwnTeamCollision;

        this.styleData.values.color = Color.EnemyTank;
        this.styleData.values.borderWidth = 7.5;

        const maxHp = SANDBOX_DUMMY_BASE_HP * this.hpMul;
        this.healthData.values.maxHealth = maxHp;
        this.healthData.values.health = maxHp;

        this.damagePerTick = SANDBOX_DUMMY_BODY_DAMAGE;
        this.minDamageMultiplier = 1.0;
        this.maxDamageMultiplier = 6;
        this.regenPerTick = 0;
        this.scoreReward = 0;

        const tags: string[] = [];
        if (this.defensePoints > 0) tags.push(`DP${this.defensePoints}`);
        if (!this.allowEffects) tags.push("No FX");
        this.nameData.values.name = tags.length > 0 ? `Dummy · ${tags.join(" · ")}` : "Dummy";

        if (this.moveMode === "orbit") {
            this.positionData.values.x = constrain(this.anchorX + SANDBOX_DUMMY_MOVE_RADIUS, minX, maxX);
            this.positionData.values.y = this.anchorY;
            this.positionData.values.angle = Math.PI / 2;
        } else {
            this.positionData.values.x = this.anchorX;
            this.positionData.values.y = this.anchorY;
            this.positionData.values.angle = 0;
        }

        this.attachTargetEmblem(radius);
    }

    private attachTargetEmblem(radius: number): void {
        const rings: Array<{ ratio: number; color: Color }> = [
            { ratio: 0.62, color: Color.EmblemWhite },
            { ratio: 0.30, color: Color.EnemyTank },
        ];
        for (let i = 0; i < rings.length; i++) {
            const ring = new ObjectEntity(this.game);
            ring.setParent(this);
            ring.relationsData.values.owner = this;
            ring.relationsData.values.team = this.relationsData.values.team;
            ring.physicsData.values.sides = 1;
            ring.physicsData.values.size = radius * rings[i].ratio;
            ring.styleData.values.color = rings[i].color;
            ring.styleData.values.borderWidth = 4;
            ring.styleData.values.flags |= StyleFlags.showsAboveParent | StyleFlags.hasNoDmgIndicator;
            ring.positionData.values.x = 0;
            ring.positionData.values.y = 0;
        }
    }

    public get entityKey(): number {
        return ((this.hash & 0xffff) << 16) | (this.id & 0xffff);
    }

    public get preservedEntityKey(): number {
        return ((this.preservedHash & 0xffff) << 16) | (this.id & 0xffff);
    }

    public override isDummy(): boolean {
        return true;
    }

    public override isUnkillable(): boolean {
        return true;
    }

    public override isDamageMeterUnit(): boolean {
        return true;
    }

    public override countsAsKill(): boolean {
        return false;
    }

    public override isAutoAimTargetable(): boolean {
        return !this.deletionAnimation;
    }

    public override getBaseDefensePoints(): number {
        return this.defensePoints;
    }

    /** Anchored target dummies stay strictly on their configured static/strafe/orbit track. */
    public override applyExternalKnockback(_vx: number, _vy: number): void {}

    public override applyEffect(effectId: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        if (!this.allowEffects) {
            return { applied: false, effectId, reason: "invalid" };
        }
        return super.applyEffect(effectId, options);
    }

    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions): void {
        if (amount > 0 && Number.isFinite(amount) && !this.effects.summary.isPhased) {
            const nowTick = this.game.tick;
            this.tickDamageAccum += amount;
            const last = this.dpsSamples.length > 0 ? this.dpsSamples[this.dpsSamples.length - 1] : null;
            if (last && last.tick === nowTick) {
                last.amount += amount;
            } else {
                this.dpsSamples.push({ tick: nowTick, amount });
            }
            this.dpsWindowSum += amount;
        }
        super.receiveDamage(source, amount, options);
    }

    /** Drain and reset accumulated settled damage from the current server tick (merged into one popup). */
    public drainTickDamage(): number {
        const dmg = this.tickDamageAccum;
        this.tickDamageAccum = 0;
        return dmg;
    }

    /** 5-second rolling DPS = (settled damage received in the last 125 ticks) / 5. */
    public getRollingDps(nowTick: number = this.game.tick): number {
        const windowTicks = SANDBOX_DUMMY_DPS_WINDOW_SEC * SERVER_TPS;
        const cutoff = nowTick - windowTicks;
        while (this.dpsSamples.length > 0 && this.dpsSamples[0].tick <= cutoff) {
            const removed = this.dpsSamples.shift()!;
            this.dpsWindowSum -= removed.amount;
        }
        if (this.dpsSamples.length === 0 || this.dpsWindowSum <= 1e-6) {
            this.dpsWindowSum = 0;
            return 0;
        }
        return this.dpsWindowSum / SANDBOX_DUMMY_DPS_WINDOW_SEC;
    }

    public override tick(tick: number): void {
        super.tick(tick);
        if (this.deletionAnimation) return;

        // Keep velocity zeroed so diep physics never introduces drift off the configured track
        this.velocity.set({ x: 0, y: 0 });

        // Refill to full HP after 5 seconds without taking damage (docs/plan/05-modes.md)
        const regenDelayTicks = SANDBOX_DUMMY_REGEN_DELAY_SEC * SERVER_TPS;
        if (
            this.healthData.values.health < this.healthData.values.maxHealth &&
            this.lastDamageTick >= 0 &&
            tick - this.lastDamageTick >= regenDelayTicks
        ) {
            this.healthData.health = this.healthData.values.maxHealth;
        }

        const speed = this.effects.summary.canMove
            ? SANDBOX_DUMMY_SPEED_PER_TICK * this.effects.summary.speedMul
            : 0;

        if (this.moveMode === "static" || speed <= 0) {
            return;
        }

        const radius = this.physicsData.values.size;
        const arena = this.game.arena.arenaData.values;
        const minArenaX = arena.leftX + radius;
        const maxArenaX = arena.rightX - radius;
        const minArenaY = arena.topY + radius;
        const maxArenaY = arena.bottomY - radius;

        if (this.moveMode === "strafe") {
            const leftBound = Math.max(minArenaX, this.anchorX - SANDBOX_DUMMY_MOVE_RADIUS);
            const rightBound = Math.min(maxArenaX, this.anchorX + SANDBOX_DUMMY_MOVE_RADIUS);
            if (rightBound <= leftBound + 1e-3) {
                this.positionData.x = leftBound;
                return;
            }
            let nextX = this.positionData.values.x + this.strafeDir * speed;
            while (nextX > rightBound || nextX < leftBound) {
                if (nextX > rightBound) {
                    nextX = rightBound - (nextX - rightBound);
                    this.strafeDir = -1;
                } else if (nextX < leftBound) {
                    nextX = leftBound + (leftBound - nextX);
                    this.strafeDir = 1;
                }
            }
            this.positionData.x = nextX;
            this.positionData.y = this.anchorY;
            this.positionData.angle = this.strafeDir >= 0 ? 0 : Math.PI;
        } else if (this.moveMode === "orbit") {
            const omega = speed / SANDBOX_DUMMY_MOVE_RADIUS;
            this.orbitAngleRad = (this.orbitAngleRad + omega) % (Math.PI * 2);
            const nextX = constrain(
                this.anchorX + Math.cos(this.orbitAngleRad) * SANDBOX_DUMMY_MOVE_RADIUS,
                minArenaX,
                maxArenaX
            );
            const nextY = constrain(
                this.anchorY + Math.sin(this.orbitAngleRad) * SANDBOX_DUMMY_MOVE_RADIUS,
                minArenaY,
                maxArenaY
            );
            this.positionData.x = nextX;
            this.positionData.y = nextY;
            this.positionData.angle = this.orbitAngleRad + Math.PI / 2;
        }
    }
}
