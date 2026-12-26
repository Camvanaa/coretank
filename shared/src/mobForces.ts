import { EXPEDITION, mobAuraRadius } from "./catalog/expedition";

/** What moves a tank from outside, as shares of its own drive. The server adds it to a tank and the client to its prediction. */
export interface Push { readonly x: number; readonly y: number }

/** A Sandstorm around the origin moves a tank at (x, y) round with it, clockwise on the screen. */
export function stormPush(x: number, y: number, curSize: number = EXPEDITION.species.sandstorm.radius): Push | null {
    const { push, pull } = EXPEDITION.sandstorm, radius = mobAuraRadius("sandstorm", curSize), distance = Math.hypot(x, y);
    if (distance > radius || distance < 1) return null;
    return { x: (-push * y - pull * x) / distance, y: (push * x - pull * y) / distance };
}

/** An Antlion in the origin: the sand of its funnel slides to the middle. */
export function funnelPull(x: number, y: number, curSize: number = EXPEDITION.species.antlion.radius): Push | null {
    const { pull } = EXPEDITION.antlion, radius = mobAuraRadius("antlion", curSize), distance = Math.hypot(x, y);
    if (distance > radius || distance < 1) return null;
    const share = pull * Math.min(1, distance / 40) / distance;
    return { x: -share * x, y: -share * y };
}

/** Only an active magnetic storm pulls hulls. */
export function magnetPull(x: number, y: number, curSize: number = EXPEDITION.species.magnet.radius): Push | null {
    const { pull } = EXPEDITION.mobMoves.magnet, reach = mobAuraRadius("magnetStorm", curSize), distance = Math.hypot(x, y);
    if (distance > reach || distance < 1) return null;
    return { x: -pull*x/distance, y: -pull*y/distance };
}

/** A Heat Sink draws nearby hulls towards itself. */
export function sinkPull(x: number, y: number, curSize: number = EXPEDITION.species.heatsink.radius): Push | null {
    const { pull } = EXPEDITION.mobMoves.heatsink, radius = mobAuraRadius("heatsink", curSize), distance = Math.hypot(x, y);
    if (distance > radius || distance < 1) return null;
    return { x: -pull*x/distance, y: -pull*y/distance };
}

/** Several of them at once, still less than a tank can drive against. */
export function limitPush({ x, y }: Push): Push {
    const share = Math.min(1, EXPEDITION.maxPush / (Math.hypot(x, y) || 1));
    return { x: share * x, y: share * y };
}
