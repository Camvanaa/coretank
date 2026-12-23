import type TankBody from "../Entity/Tank/TankBody";

/** Heals a living tank, less under Rust, and returns by how much. */
export function healTank(target: TankBody, health: number): number {
    if (target.deletionAnimation || target.healthData.values.health <= 0.0001) return 0;
    const { health: before, maxHealth } = target.healthData.values, amount = health * target.effects.summary.regenMul;
    if (amount <= 0) return 0;
    const after = Math.min(maxHealth, before + amount);
    target.healthData.health = after;
    return after - before;
}
