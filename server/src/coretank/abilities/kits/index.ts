import type { CoreId } from "../../../../../shared/src";
import type { CoreKit } from "../types";
import { AmmitKit } from "./ammit";
import { BaglioreKit } from "./bagliore";
import { CrisisKit } from "./crisis";
import { LeechKit } from "./leech";
import { LynxKit } from "./lynx";
import { MarsKit } from "./mars";
import { MenderKit } from "./mender";
import { PathfinderKit } from "./pathfinder";
import { PhantomKit } from "./phantom";
import { ShellKit } from "./shell";
import { TickKit } from "./tick";
import { TyphonKit } from "./typhon";

/**
 * Registry of implemented per-core CoreKits (all 12 launch cores implemented as of #23).
 * Unlisted cores (e.g. future v1.1 cores or test overrides) return null so AbilityController
 * marks their active/passive as Unavailable.
 */
const CORE_KIT_REGISTRY: Partial<Record<CoreId, CoreKit>> = {
    ammit: AmmitKit,
    bagliore: BaglioreKit,
    crisis: CrisisKit,
    leech: LeechKit,
    lynx: LynxKit,
    mars: MarsKit,
    mender: MenderKit,
    pathfinder: PathfinderKit,
    phantom: PhantomKit,
    shell: ShellKit,
    tick: TickKit,
    typhon: TyphonKit,
};

export function getCoreKit(coreId: CoreId | null): CoreKit | null {
    if (!coreId) return null;
    return CORE_KIT_REGISTRY[coreId] ?? null;
}

export function getImplementedCoreIds(): readonly CoreId[] {
    return Object.keys(CORE_KIT_REGISTRY) as CoreId[];
}

/**
 * Test-only hook to temporarily override/unregister a CoreKit in-process so tests can verify
 * the "unimplemented core" Unavailable path without coupling to a permanently unimplemented core.
 */
export function overrideCoreKitForTest(coreId: CoreId, kit: CoreKit | null): () => void {
    const hadKey = Object.prototype.hasOwnProperty.call(CORE_KIT_REGISTRY, coreId);
    const prev = CORE_KIT_REGISTRY[coreId];
    if (kit === null) {
        delete CORE_KIT_REGISTRY[coreId];
    } else {
        CORE_KIT_REGISTRY[coreId] = kit;
    }
    return () => {
        if (hadKey && prev) {
            CORE_KIT_REGISTRY[coreId] = prev;
        } else {
            delete CORE_KIT_REGISTRY[coreId];
        }
    };
}
