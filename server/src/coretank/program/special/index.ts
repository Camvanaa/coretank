import type { ProgramShot, ShotGroup } from "../../../../../shared/src";
import type { Caster, FlyingShot, Origin, SpecialFactory } from "../types";

export type SpecialAvailability = (caster: Caster, slot: number) => boolean;

const registry = new Map<string, SpecialFactory>();
const availability = new Map<string, SpecialAvailability>();

export function registerSpecial(id: string, factory: SpecialFactory, available?: SpecialAvailability): void {
    registry.set(id, factory);
    if (available) availability.set(id, available);
}

export function isSpecialAvailable(id: string, caster: Caster, slot: number): boolean {
    const check = availability.get(id);
    return check ? check(caster, slot) : true;
}

export function spawnSpecial(
    id: string,
    caster: Caster,
    shot: ProgramShot,
    group: ShotGroup,
    origin: Origin,
    siblings: FlyingShot[],
): readonly FlyingShot[] {
    const factory = registry.get(id);
    return factory ? factory(caster, shot, group, origin, siblings) : [];
}
