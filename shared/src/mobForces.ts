import { EXPEDITION } from "./catalog/expedition";

/** What moves a tank from outside, as shares of its own drive. The server adds it to a tank and the client to its prediction. */
export interface Push { readonly x: number; readonly y: number }
type Output = { x: number; y: number };

/** A Sandstorm around the origin moves a tank at (x, y) round with it, clockwise on the screen. */
export function stormPush(x: number, y: number, out?: Output): Push | null {
    const { radius, push, pull } = EXPEDITION.sandstorm, distance = Math.hypot(x, y);
    if (distance > radius || distance < 1) return null;
    out ??= { x: 0, y: 0 };
    out.x = (-push * y - pull * x) / distance;
    out.y = (push * x - pull * y) / distance;
    return out;
}

/** An Antlion in the origin: the sand of its funnel slides to the middle. */
export function funnelPull(x: number, y: number, out?: Output): Push | null {
    const { radius, pull } = EXPEDITION.antlion, distance = Math.hypot(x, y);
    if (distance > radius || distance < 1) return null;
    const share = pull * Math.min(1, distance / 40) / distance;
    out ??= { x: 0, y: 0 };
    out.x = -share * x;
    out.y = -share * y;
    return out;
}

/** Several of them at once, still less than a tank can drive against. */
export function limitPush({ x, y }: Push, out: Output = { x: 0, y: 0 }): Push {
    const share = Math.min(1, EXPEDITION.maxPush / (Math.hypot(x, y) || 1));
    out.x = share * x;
    out.y = share * y;
    return out;
}
