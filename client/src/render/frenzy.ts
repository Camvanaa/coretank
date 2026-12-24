import { EFFECT_BIT_BY_ID } from "../../../shared/src";
import { FRENZY } from "../../../shared/src/catalog/effects";
import type { ClientEntity, WorldState } from "../protocol/state";

export const EDGE_RED = "#ff4a66";
export const EDGE_CYAN = "#4fe6fb";

/** Stacks and the share of time left of the own Frenzy; null without any. */
export function ownFrenzy(state: WorldState, now: number): { stacks: number; left: number } | null {
    const effect = state.selfEffects.find((e) => e.effectId === "frenzy");
    if (!effect?.stacks) return null;
    const left = (effect.remainingMs - (now - effect.receivedAtMs)) / (FRENZY.duration * 1000);
    return left > 0 ? { stacks: effect.stacks, left: Math.min(1, left) } : null;
}

/** How strongly a tank shows it. Of others only whether they have it is known, so they show the middle. */
export function frenzyStacks(state: WorldState, e: ClientEntity, now: number): number {
    if (state.selfEffects.length && e === state.getPlayer()) return ownFrenzy(state, now)?.stacks ?? 0;
    return (state.entityEffects.get(e.key) ?? 0) & EFFECT_BIT_BY_ID.frenzy ? 3 : 0;
}

const random = (n: number) => {
    const x = Math.sin(n * 127.1) * 43758.5453;
    return x - Math.floor(x);
};

/**
 * How far the red and the blue edge stand out, for a body of radius 34: steadily, and more in short bursts that come more
 * often with more stacks. `cuts`: where the body is cut into strips that slip sideways, from 3 stacks on.
 */
export function frenzyShift(stacks: number, now: number, seed: number, still: boolean): { edge: number; slip: number; cuts: readonly number[] | null } {
    const steady = 0.5 + 0.5 * stacks;
    if (still) return { edge: steady, slip: 0, cuts: null };
    const period = 1.5 - 0.2 * stacks, t = now / 1000 + random(seed) * period, slot = Math.floor(t / period);
    const since = t - (slot + random(slot) * 0.5) * period;
    if (since < 0 || since > 0.06 + 0.02 * stacks) return { edge: steady, slip: 0, cuts: null };
    return {
        edge: steady * 1.7, slip: (stacks - 1) * 0.9,
        cuts: stacks >= 3 ? [-90, -30 + 50 * random(slot + 3), 10 + 40 * random(slot + 5), 90] : null,
    };
}
