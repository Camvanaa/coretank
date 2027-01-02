import type { EtchedBarrel } from "../../../../shared/src";
import type Barrel from "../../Entity/Tank/Barrel";
import type { Caster } from "./types";

/** A circuit that works for as long as its barrel is mounted. */
export interface Passive {
    /** Each server tick while its tank is there. */
    tick(tick: number): void;
    /** Once, when the barrel is taken off. */
    destroy(): void;
}

/** The caster of a mounted barrel, with the barrel itself. */
export interface MountedCaster extends Caster {
    readonly barrel: Barrel;
    readonly etched: EtchedBarrel;
    readonly instanceId?: string;
}

export type PassiveFactory = (caster: MountedCaster, occurrence: number) => Passive;

const registry = new Map<string, PassiveFactory>();

export function registerPassive(id: string, factory: PassiveFactory): void {
    registry.set(id, factory);
}

export function mountPassives(caster: MountedCaster): Passive[] | null {
    let mounted: Passive[] | null = null;
    const counts = new Map<string, number>();
    for (const entry of caster.etched.program) {
        if (!("circuit" in entry)) continue;
        const factory = registry.get(entry.circuit);
        if (!factory) continue;
        const occurrence = counts.get(entry.circuit) ?? 0;
        counts.set(entry.circuit, occurrence + 1);
        (mounted ??= []).push(factory(caster, occurrence));
    }
    return mounted;
}
