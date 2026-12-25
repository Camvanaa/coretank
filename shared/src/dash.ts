import { talentEffects } from "./catalog/talentTree";

const rules = talentEffects(["dash", "pursuit"]).rules;
const pursuit = rules.pursuit!;
export const DASH_COOLDOWN_MS = rules.dash!.cooldown * 1000;

/** Speed at the end of a dash as a share of its mean: close to driving, so that nothing brakes there. */
const LAST = .25;
/** Share of the way covered after the share `t` of the time: fast at once, then slower and slower. */
export function dashWay(t: number) {
    return t >= 1 ? 1 : t * (2 - LAST - (1 - LAST) * t);
}
/** What one tick covers, as a multiple of the mean. `step` counts from 0. */
export function dashPace(step: number, ticks: number) {
    return (dashWay((step + 1) / ticks) - dashWay(step / ticks)) * ticks;
}

/** Mean displacement per tick, before contact with terrain. Angles are in radians. */
export function dashVelocity(distance: number, ticks: number, chase: boolean, aim: number, move = aim) {
    const aligned = Math.cos(move - aim) >= Math.cos(pursuit.angle * Math.PI / 180) - 1e-7;
    const speed = distance / ticks * (chase && aligned ? 1 + pursuit.distance / 100 : 1);
    return { x: speed * Math.cos(move), y: speed * Math.sin(move) };
}

/** Terminal speed after friction, before adding the next movement input. */
export function dashExitScale(vx: number, vy: number, drive: number) {
    return Math.min(1, 9 * drive / (Math.hypot(vx, vy) || 1));
}
