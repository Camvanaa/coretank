import { talentEffects } from "./catalog/talentTree";

const rules = talentEffects(["dash", "pursuit"]).rules;
const pursuit = rules.pursuit!;
export const DASH_COOLDOWN_MS = rules.dash!.cooldown * 1000;

/** Displacement per tick, before contact with terrain. Angles are in radians. */
export function dashVelocity(distance: number, ticks: number, chase: boolean, aim: number, move = aim) {
    const aligned = Math.cos(move - aim) >= Math.cos(pursuit.angle * Math.PI / 180) - 1e-7;
    const speed = distance / ticks * (chase && aligned ? 1 + pursuit.distance / 100 : 1);
    return { x: speed * Math.cos(move), y: speed * Math.sin(move) };
}

/** Terminal speed after friction, before adding the next movement input. */
export function dashExitScale(vx: number, vy: number, drive: number) {
    return Math.min(1, 9 * drive / (Math.hypot(vx, vy) || 1));
}
