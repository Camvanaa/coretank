import type { EffectFactory, FlyingShot, ShotEffect } from "../types";

const registry = new Map<string, EffectFactory>();

export function registerEffect(id: string, factory: EffectFactory): void {
    registry.set(id, factory);
}

export function buildShotEffects(shot: FlyingShot): ShotEffect[] {
    const effects: ShotEffect[] = [];
    for (const [id, count] of Object.entries(shot.group.effects)) {
        if (count <= 0) continue;
        const factory = registry.get(id);
        if (!factory) continue;
        const effect = factory(count, shot);
        if (!effect) continue;
        // Link all members before a start or landing effect can consume one of them.
        if (id === "triple-split") effects.unshift(effect);
        else effects.push(effect);
    }
    return effects;
}
