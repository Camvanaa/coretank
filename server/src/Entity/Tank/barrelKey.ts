import type Barrel from "./Barrel";

/** Stable identity key for per-barrel state maps and ground limits (maps per-cast proxies back to their emitter). */
export function barrelKey(barrel: Barrel): object {
    return barrel.emitterKey ?? barrel;
}
