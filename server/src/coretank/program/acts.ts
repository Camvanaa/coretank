import type { Caster, TankAct } from "./types";

const registry = new Map<string, TankAct>();

export function registerAct(id: string, act: TankAct): void {
    registry.set(id, act);
}

export function runTankAct(id: string, caster: Caster, slot = -1): void {
    registry.get(id)?.(caster, slot);
}
