import { EXPEDITION } from "./catalog/expedition";

/** What moves a tank from outside, as shares of its own drive. The server adds it to a tank and the client to its prediction. */
export interface Push { readonly x: number; readonly y: number }

/** A Sandstorm around the origin moves a tank at (x, y) round with it, clockwise on the screen. */
export function stormPush(x: number, y: number): Push | null {
    const { radius, push, pull } = EXPEDITION.sandstorm, distance = Math.hypot(x, y);
    if (distance > radius || distance < 1) return null;
    return { x: (-push * y - pull * x) / distance, y: (push * x - pull * y) / distance };
}

/** An Antlion in the origin: the sand of its funnel slides to the middle. */
export function funnelPull(x: number, y: number): Push | null {
    const { radius, pull } = EXPEDITION.antlion, distance = Math.hypot(x, y);
    if (distance > radius || distance < 1) return null;
    const share = pull * Math.min(1, distance / 40) / distance;
    return { x: -share * x, y: -share * y };
}

/** Only an active magnetic storm pulls hulls. */
export function magnetPull(x: number, y: number): Push | null {
    const { reach, pull } = EXPEDITION.mobMoves.magnet, distance = Math.hypot(x, y);
    if (distance > reach || distance < 1) return null;
    return { x: -pull*x/distance, y: -pull*y/distance };
}

/** A Heat Sink draws nearby hulls towards itself. */
export function sinkPull(x: number, y: number): Push | null {
    const { radius, pull } = EXPEDITION.mobMoves.heatsink, distance = Math.hypot(x, y);
    if (distance > radius || distance < 1) return null;
    return { x: -pull*x/distance, y: -pull*y/distance };
}

/** Several of them at once, still less than a tank can drive against. */
export function limitPush({ x, y }: Push): Push {
    const share = Math.min(1, EXPEDITION.maxPush / (Math.hypot(x, y) || 1));
    return { x: share * x, y: share * y };
}
