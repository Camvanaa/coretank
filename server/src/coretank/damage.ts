import type { ShieldEntity } from "./shields/ShieldBase";
import type { CameraEntity } from "../Native/Camera";
import type { Entity } from "../Native/Entity";
import type LivingEntity from "../Entity/Live";
import type TankBody from "../Entity/Tank/TankBody";
import type { VectorAbstract } from "../Physics/Vector";

export const ATTACK_MULTIPLIER_MIN = 0.2;
/** 8 seconds at 25 tps (docs/plan/02-combat.md). */
export const ASSIST_WINDOW_TICKS = 8 * 25;

/** The impact and its element are independent: a discharge can be both a blast and lightning. */
export type HitKind = "projectile" | "explosion" | "melee" | "indirect";

/** Extension hook for Forcefield reduction (Lynx passive in #17; injectable in unit tests). */
export interface ForcefieldProvider {
    scaleHealth?(ratio: number): void;
    /** Return current fractional damage reduction in [0, 1]. */
    getReduction(nowTick: number, empActive: boolean): number;
    /** Optional notification of damage absorbed by the forcefield during settlement. */
    onAbsorb?(absorbedDamage: number, nowTick: number): void;
}

/** Extension hook for directional/segmented shields (Shell physical, Typhon energy, Ammit absorber). */
export interface ShieldProvider {
    getActiveShields?(): readonly ShieldEntity[];
    scaleHealth?(ratio: number): void;
    canBlockProjectile(hasShieldbreaker: boolean, isPoison: boolean): boolean;
    /**
     * Pre-hull interception hook invoked by EntityManager when an enemy projectile contacts the owner
     * tank on the same tick it overlaps an active shield. Returns true if fully absorbed & destroyed.
     */
    tryInterceptBeforeHull(projectile: LivingEntity, nowTick: number, start?: VectorAbstract): boolean;
    /** The share of an explosion that gets past the shields between it and the owner. `threat`: its damage to an unprotected tank. */
    absorbBlast?(blast: LivingEntity, threat: number, nowTick: number, origin?: { x: number; y: number }): number;
    /** A surface that ends the entire Laser beam at its point of impact. */
    stopLaser?(beam: LivingEntity, hit: VectorAbstract, angle: number, threat: number): boolean;
    /** The steel shield between its owner and a body that touches both, if there is one. */
    solidAgainst?(body: LivingEntity, point?: VectorAbstract): ShieldEntity | undefined;
    /** Snap all active shield entities to the owner tank's current position, size, and orientation. */
    syncPositions(): void;
    /** Destroy all active shield entities when the owner tank dies or replaces its loadout. */
    onOwnerDestroyed(): void;
}

/** Extension hook for fatal-damage revival effects (skipped by execute). */
export interface ReviveProvider {
    tryPreventDeath(victim: LivingEntity, incomingDamage: number, executed: boolean, nowTick: number): boolean;
}

export interface DamageSettlementContext {
    readonly rawDamage: number;
    readonly isPoison?: boolean;
    /** Defaults to isPoison. Player poison against armored mobs explicitly opts into DP. */
    readonly ignoreDefense?: boolean;
    readonly ignoreForcefield?: boolean;
    readonly attackerDamageBoost: number;
    readonly attackerSuppression: number;
    readonly attackerPhased?: boolean;
    readonly attackerShieldbreaker?: boolean;
    readonly targetVulnerability: number;
    /** Separate targeted vulnerability outside generic `targetVulnerability` (e.g. Pheromone summon vulnerability). */
    readonly extraVulnerability?: number;
    readonly targetDefensePoints: number;
    readonly targetForcefieldReduction: number;
    readonly targetPhased?: boolean;
}

export interface DamageSettlementResult {
    readonly finalDamage: number;
    readonly attackMul: number;
    readonly vulnMul: number;
    readonly dpMul: number;
    readonly ffMul: number;
    /** Damage after Step 1 (attacker boost/suppression) and BEFORE Step 2 (target vulnerability) & Steps 3–4 (DP/forcefield). */
    readonly postAttackDamage: number;
    /** Damage after Steps 1–2 (attacker multiplier & target vulnerability), before Steps 3–4 (defense points & forcefield). */
    readonly preMitigationDamage: number;
    readonly preForcefieldDamage: number;
    readonly forcefieldAbsorbed: number;
}

/** Fraction retained after effective DP. Physical hits use this factor for both damage and hardness. */
export function defenseMultiplier(points: number): number {
    return Number.isFinite(points) && points > 0 ? 100 / (100 + points) : 1;
}

/**
 * CoreTank 4-stage damage pipeline (docs/plan/02-combat.md):
 *   1. max(0.2, 1 + max(0, attackerDamageBoost) - attackerSuppression)  [skipped for fixed-damage Poison]
 *   2. 1 + max(0, targetVulnerability)
 *   3. 100 / (100 + max(0, targetDefensePoints))                            [skipped for Poison unless ignoreDefense === false]
 *   4. 1 - targetForcefieldReduction                                      [skipped for Poison or Shieldbreaker]
 */
export function computeSettledDamage(ctx: DamageSettlementContext): DamageSettlementResult {
    if (ctx.rawDamage <= 0 || !Number.isFinite(ctx.rawDamage) || ctx.attackerPhased || ctx.targetPhased) {
        return {
            finalDamage: 0,
            attackMul: 0,
            vulnMul: 1,
            dpMul: 1,
            ffMul: 1,
            postAttackDamage: 0,
            preMitigationDamage: 0,
            preForcefieldDamage: 0,
            forcefieldAbsorbed: 0,
        };
    }

    const isPoison = Boolean(ctx.isPoison);

    // Step 1: Attacker damage boost (additive, uncapped) minus suppression (min 0.2x)
    let attackMul = 1;
    if (!isPoison) {
        const boost = Number.isFinite(ctx.attackerDamageBoost) ? Math.max(0, ctx.attackerDamageBoost) : 0;
        const suppression = Number.isFinite(ctx.attackerSuppression) ? Math.max(0, ctx.attackerSuppression) : 0;
        attackMul = Math.max(ATTACK_MULTIPLIER_MIN, 1 + boost - suppression);
    }

    // Step 2: Target vulnerability (additive across categories, uncapped) plus independent targeted vulnerability
    const vuln = Number.isFinite(ctx.targetVulnerability) ? Math.max(0, ctx.targetVulnerability) : 0;
    const extraVuln = Number.isFinite(ctx.extraVulnerability) ? Math.max(0, ctx.extraVulnerability!) : 0;
    const vulnMul = (1 + vuln) * (1 + extraVuln);

    const postAttackDamage = ctx.rawDamage * attackMul;
    const preMitigationDamage = postAttackDamage * vulnMul;

    // Step 3: Target defense points (uncapped; 100 / (100 + DP)); skipped by Poison unless ignoreDefense === false
    const dpMul = (ctx.ignoreDefense ?? isPoison) ? 1 : defenseMultiplier(ctx.targetDefensePoints);

    const preForcefieldDamage = preMitigationDamage * dpMul;

    // Step 4: Target forcefield reduction; skipped by Poison or Shieldbreaker
    let ffMul = 1;
    if (!isPoison && !ctx.attackerShieldbreaker && !ctx.ignoreForcefield) {
        const ff = Math.min(1, Math.max(0, ctx.targetForcefieldReduction));
        ffMul = 1 - ff;
    }

    const finalDamage = preForcefieldDamage * ffMul;
    const forcefieldAbsorbed = Math.max(0, preForcefieldDamage - finalDamage);

    return {
        finalDamage,
        attackMul,
        vulnMul,
        dpMul,
        ffMul,
        postAttackDamage,
        preMitigationDamage,
        preForcefieldDamage,
        forcefieldAbsorbed,
    };
}

/** Stable identity for kill & assist credit (survives owner tank death via ownerCamera). */
export interface CombatActorRef {
    readonly actorKey: number;
    readonly ownerTank: TankBody | null;
    readonly ownerCamera: CameraEntity | null;
    readonly sourceEntity: LivingEntity | null;
    readonly team: Entity | null;
    readonly name: string;
}

export interface KillAttribution {
    readonly victim: LivingEntity;
    readonly killer: CombatActorRef | null;
    readonly assists: readonly CombatActorRef[];
    readonly weapon: LivingEntity | null;
    readonly tick: number;
}

interface DamageRecord {
    actor: CombatActorRef;
    lastTick: number;
}

/**
 * Per-entity damage history for kill & 8-second assist attribution (docs/plan/02-combat.md).
 * Tracks every opposing combat owner that dealt damage to this entity.
 */
export class CombatDamageHistory {
    private readonly records = new Map<number, DamageRecord>();
    public lastAttacker: CombatActorRef | null = null;
    public lastAttackerTick = -1;

    public recordDamage(
        victimActorKey: number,
        victimTeam: Entity | null,
        attacker: CombatActorRef | null,
        nowTick: number
    ): void {
        if (!attacker) return;
        if (attacker.actorKey === victimActorKey) return;
        if (victimTeam && attacker.team && victimTeam === attacker.team) return;

        this.records.set(attacker.actorKey, { actor: attacker, lastTick: nowTick });
        // What lives long meets many: a record that no longer counts would keep its attacker in memory.
        if (this.records.size > 32) for (const [key, { lastTick }] of this.records) if (nowTick - lastTick > ASSIST_WINDOW_TICKS) this.records.delete(key);
        this.lastAttacker = attacker;
        this.lastAttackerTick = nowTick;
    }

    public buildAttribution(
        victim: LivingEntity,
        victimActorKey: number,
        victimTeam: Entity | null,
        directKiller: CombatActorRef | null,
        weapon: LivingEntity | null,
        nowTick: number,
        assistWindowTicks: number = ASSIST_WINDOW_TICKS
    ): KillAttribution {
        // Resolve killer: direct killing blow's owner (if enemy), otherwise fall back to last enemy attacker within window
        let killer: CombatActorRef | null = null;
        if (
            directKiller &&
            directKiller.actorKey !== victimActorKey &&
            !(victimTeam && directKiller.team && victimTeam === directKiller.team)
        ) {
            killer = directKiller;
        } else if (this.lastAttacker && nowTick - this.lastAttackerTick <= assistWindowTicks) {
            killer = this.lastAttacker;
        } else if (directKiller) {
            // Self-kill / suicide attribution
            killer = directKiller;
        }

        const assists: CombatActorRef[] = [];
        for (const rec of this.records.values()) {
            if (nowTick - rec.lastTick > assistWindowTicks) continue;
            if (killer && rec.actor.actorKey === killer.actorKey) continue;
            if (rec.actor.actorKey === victimActorKey) continue;
            if (victimTeam && rec.actor.team && victimTeam === rec.actor.team) continue;
            assists.push(rec.actor);
        }

        return {
            victim,
            killer,
            assists,
            weapon,
            tick: nowTick,
        };
    }

    /**
     * Return the most recent opposing player combat actor who dealt damage within `windowTicks`
     * (inclusive: `nowTick - lastTick <= windowTicks`), ignoring non-player arena shapes.
     * Used by the common alive-disconnect death rule (docs/plan/05-modes.md).
     */
    public getLastPlayerAttackerWithin(
        victimActorKey: number,
        victimTeam: Entity | null,
        nowTick: number,
        windowTicks: number = ASSIST_WINDOW_TICKS
    ): CombatActorRef | null {
        let bestActor: CombatActorRef | null = null;
        let bestTick = -Infinity;
        for (const rec of this.records.values()) {
            if (nowTick - rec.lastTick > windowTicks) continue;
            if (rec.actor.actorKey === victimActorKey) continue;
            if (victimTeam && rec.actor.team && victimTeam === rec.actor.team) continue;
            // Only opposing player actors count (shapes have neither ownerTank nor ownerCamera)
            if (!rec.actor.ownerCamera && !rec.actor.ownerTank) continue;
            if (rec.lastTick >= bestTick) {
                bestTick = rec.lastTick;
                bestActor = rec.actor;
            }
        }
        return bestActor;
    }

    /** Return all opposing combat actors who dealt damage to this entity within `windowTicks`. */
    public getRecentAttackers(
        victimActorKey: number,
        victimTeam: Entity | null,
        nowTick: number,
        windowTicks: number
    ): CombatActorRef[] {
        const out: CombatActorRef[] = [];
        for (const rec of this.records.values()) {
            if (nowTick - rec.lastTick > windowTicks) continue;
            if (rec.actor.actorKey === victimActorKey) continue;
            if (victimTeam && rec.actor.team && victimTeam === rec.actor.team) continue;
            out.push(rec.actor);
        }
        return out;
    }

    public clear(): void {
        this.records.clear();
        this.lastAttacker = null;
        this.lastAttackerTick = -1;
    }
}
