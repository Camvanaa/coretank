import type { CoreId } from "../../../../../shared/src";
import type { CoreKit } from "../types";
import { AmmitKit } from "./ammit";
import { BaglioreKit } from "./bagliore";
import { BehemothKit } from "./behemoth";
import { CondorKit } from "./condor";
import { CrisisKit } from "./crisis";
import { LeechKit } from "./leech";
import { LynxKit } from "./lynx";
import { MarsKit } from "./mars";
import { MaulerKit } from "./mauler";
import { MenderKit } from "./mender";
import { NuoKit } from "./nuo";
import { PathfinderKit } from "./pathfinder";
import { PhantomKit } from "./phantom";
import { RavanaKit } from "./ravana";
import { ScorpionKit } from "./scorpion";
import { ShellKit } from "./shell";
import { SirenKit } from "./siren";
import { TickKit } from "./tick";
import { TyphonKit } from "./typhon";

/**
 * Registry of implemented per-core CoreKits (all 19 cores: 12 basic 4★, 5 standard 5★, 2 limited 5★).
 * Unlisted cores (e.g. test overrides) return null so AbilityController marks their active/passive as Unavailable.
 */
const CORE_KIT_REGISTRY: Partial<Record<CoreId, CoreKit>> = {
    ammit: AmmitKit,
    bagliore: BaglioreKit,
    behemoth: BehemothKit,
    condor: CondorKit,
    crisis: CrisisKit,
    leech: LeechKit,
    lynx: LynxKit,
    mars: MarsKit,
    mauler: MaulerKit,
    mender: MenderKit,
    nuo: NuoKit,
    pathfinder: PathfinderKit,
    phantom: PhantomKit,
    ravana: RavanaKit,
    scorpion: ScorpionKit,
    shell: ShellKit,
    siren: SirenKit,
    tick: TickKit,
    typhon: TyphonKit,
};

export function getCoreKit(coreId: CoreId | null): CoreKit | null {
    if (!coreId) return null;
    return CORE_KIT_REGISTRY[coreId] ?? null;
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
