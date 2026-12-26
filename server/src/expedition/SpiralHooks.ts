import type Barrel from "../Entity/Tank/Barrel";
import type Bullet from "../Entity/Tank/Projectile/Bullet";
import type LivingEntity from "../Entity/Live";
import type TankBody from "../Entity/Tank/TankBody";
import type { CombatActorRef, KillAttribution } from "../coretank/damage";

/** Maximum combined elemental reaction damage bonus (+150%) granted by Deep Spiral perks. */
export const SPIRAL_MAX_REACTION_BONUS = 1.5;

/**
 * Ephemeral per-run Deep Spiral perk hooks attached to a TankBody by SpiralRules.applyPicks().
 * Always `null` outside Deep Spiral, guaranteeing zero side effects on the main world or PvP.
 */
export interface SpiralTankHooks {
    readonly perkIds: readonly string[];
    maxHealthFactor?(): number;
    defensePoints?(tick: number): number;
    incomingFactor?(tick: number): number;
    regenFactor?(tick: number): number;
    speedFactor?(tick: number): number;
    reloadRate?(weaponIndex: number, tick: number): number;
    reactionBonus?(tick: number): number;
    onShot?(tick: number): void;
    onProjectileLaunched?(barrel: Barrel, projectile: Bullet, tick: number): void;
    onSkillUsed?(tick: number): void;
    onDealDamage?(
        victim: LivingEntity,
        amount: number,
        source: LivingEntity | null,
        isWeapon: boolean,
        isSkill: boolean,
        isPoison: boolean,
        tick: number
    ): void;
    onDamaged?(
        amount: number,
        source: LivingEntity | null,
        sourceActor: CombatActorRef | null,
        isPoison: boolean,
        tick: number
    ): void;
    onKill?(victim: LivingEntity, attribution: KillAttribution, tick: number): void;
    onTick?(tick: number): void;
    onDestroy?(tick: number): void;
}

/**
 * Non-negative extra elemental reaction damage ratio granted by Deep Spiral perks on `tank`.
 * Returns `0` outside Deep Spiral or when no reaction-boosting perks are active.
 *
 * Lives in this pure, type-only module (zero runtime imports) so `combat` can import it
 * without pulling `SpiralRules` / `SkillBullet` into `Live`'s initialization graph.
 */
export function spiralReactionBonus(tank: TankBody): number {
    if (!tank || !tank.spiral?.reactionBonus) return 0;
    const bonus = tank.spiral.reactionBonus(tank.game.tick);
    if (!Number.isFinite(bonus) || bonus <= 0) return 0;
    return Math.min(SPIRAL_MAX_REACTION_BONUS, bonus);
}
