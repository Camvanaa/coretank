import type LivingEntity from "../../Entity/Live";
import { ATTACK_MULTIPLIER_MIN, DAMAGE_BOOST_MAX } from "../damage";

/** Reference tank BodyDamage value (0 BodyDamage stat points -> 5 damage/tick in DiepCustom). */
export const SHIELD_REFERENCE_BODY_DAMAGE = 5;

/**
 * Compute ONLY Stage 1 of CoreTank's damage pipeline for a projectile hitting a shield
 * (docs/plan/02-combat.md "护盾与力场"):
 *   attackMul = max(0.2, 1 + min(0.8, attackerDamageBoost) - attackerSuppression)
 * Target-side modifiers (vulnerability, defense points, forcefield) are intentionally excluded.
 * Returns 0 if the projectile's combat owner is currently Phased.
 */
export function computeProjectileAttackMultiplier(projectile: LivingEntity): number {
    const owner = projectile.resolveCombatOwnerLiving();
    const summary = owner && owner._effects !== null ? owner._effects.summary : null;
    if (!summary) return 1;
    if (summary.isPhased) return 0;
    const cappedBoost = Math.min(DAMAGE_BOOST_MAX, Math.max(0, summary.damageBoost + projectile.projectileBonus()));
    const suppression = Math.max(0, summary.suppression);
    return Math.max(ATTACK_MULTIPLIER_MIN, 1 + cappedBoost - suppression);
}

/**
 * The share of a blow without a shot, such as an explosion, that gets past the shields of a tank: first the plates among
 * its weapons, then those of its core. `blow` stands where it comes from; `threat` is its damage to an unprotected tank.
 */
export function pastShields(target: LivingEntity, blow: LivingEntity, threat: number, origin?: { x: number; y: number }): number {
    const passed = target.plates?.absorbBlast?.(blow, threat, blow.game.tick, origin) ?? 1;
    return passed > 0 ? passed * (target.shieldProvider?.absorbBlast?.(blow, threat * passed, blow.game.tick, origin) ?? 1) : 0;
}

/** Whether the projectile's combat owner currently has Shieldbreaker (`破盾`) and bypasses shields. */
export function doesProjectileBypassShield(projectile: LivingEntity): boolean {
    const owner = projectile.resolveCombatOwnerLiving();
    return Boolean(owner && owner._effects !== null && owner._effects.summary.hasShieldbreaker);
}

/**
 * Exact total damage a projectile would deal to a neutral tank with bodyDamage = 5 (0 BodyDamage stat pts),
 * including only Stage 1 attacker modifiers (damage boost & suppression).
 *
 * Mathematical proof for standard DiepCustom projectiles (Bullet, Drone, Minion, Trap, Rocket, SkillBullet):
 *   On every tick against a bodyDamage=5 tank, tank deals dT = 5 * common to projectile and projectile deals
 *   dP = damagePerTick * common * attackMul to tank, clamped on the final tick by scale = remHp / dT.
 *   Summing over all ticks until projectile HP reaches 0:
 *     TotalDamage = (projectile.health / dT) * dP = (projectile.health / 5) * projectile.damagePerTick * attackMul
 *   (`common` cancels identically).
 *
 * For fixed-damage one-shot SkillProjectiles (e.g. Tick Lift Rocket, Typhon Energy Orb):
 *   TotalDamage = projectile.remainingHitDamage * attackMul.
 */
export function computeProjectileShieldThreat(projectile: LivingEntity): number {
    const base = projectile.getShieldThreatBase();
    if (base <= 0 || !Number.isFinite(base)) return 0;
    const attackMul = computeProjectileAttackMultiplier(projectile);
    if (attackMul <= 0) return 0;
    return base * attackMul;
}

/**
 * Proportionally weaken a projectile after partial shield absorption so its remaining total damage
 * against a bodyDamage=5 tank equals `(threat - absorbed) = threat * remainingRatio`.
 */
export function applyProjectileShieldWeaken(projectile: LivingEntity, remainingRatio: number): void {
    const clamped = Math.max(0, Math.min(1, remainingRatio));
    projectile.applyShieldPartialWeaken(clamped);
}

/**
 * Shared barrier absorption math used by directional shields and steel slabs.
 * Consumes barrier HP up to `threat * damageFactor`, returning absorbed amount, remaining share, and break state.
 */
export function soakBarrierDamage(
    barrier: LivingEntity,
    source: LivingEntity,
    rawThreat: number,
    infiniteHealth = false,
    kind: "shield" | "contact" = "shield"
): { readonly threat: number; readonly absorbed: number; readonly passed: number; readonly broke: boolean } {
    const threat = rawThreat * source.damageFactor(barrier, kind);
    const curHp = barrier.healthData.values.health;
    const absorbed = infiniteHealth || curHp >= threat - 1e-6 ? threat : Math.max(0, curHp);
    let broke = false;
    if (!infiniteHealth) {
        const newHp = Math.max(0, curHp - absorbed);
        barrier.healthData.health = newHp;
        broke = newHp <= 1e-4;
    }
    const passed = absorbed === threat ? 0 : (threat - absorbed) / threat;
    return { threat, absorbed, passed, broke };
}

/**
 * Apply the outcome of barrier absorption to an incoming projectile: destroy it when fully absorbed,
 * or proportionally weaken it when it breaks through.
 */
export function settleBarrierProjectile(projectile: LivingEntity, passed: number): boolean {
    if (passed === 0) {
        projectile.healthData.health = 0;
        projectile.destroy(true);
        return true;
    }
    applyProjectileShieldWeaken(projectile, passed);
    return false;
}
