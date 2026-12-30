import type { Element, Reaction } from "../../../shared/src/catalog/affinities";
import Writer from "../Coder/Writer";
import type ClientCamera from "../Native/Camera";
import type LivingEntity from "../Entity/Live";
import type { ElementCombatState } from "./elementCombat";

/**
 * S->C ElementState packet opcode (0x24):
 *   u8 0x24 + stringNT JSON of `[entityId, auras, reactions, statusFlags?, shield?][]`.
 * Trailing `statusFlags` and `shield` are omitted when inactive so aura-only and clear entries stay minimal.
 */
export const ELEMENT_STATE_PACKET_ID = 0x24;

/** Maximum entity entries emitted in a single 0x24 packet per viewer per tick. */
export const MAX_ELEMENT_SYNC_ENTRIES = 64;

/** Compact persistent elemental status bitmask transmitted in optional entry[3]. */
export const ELEMENT_STATUS_FROZEN = 1 << 0;
export const ELEMENT_STATUS_SUPERCONDUCT = 1 << 1;
export const ELEMENT_STATUS_QUICKEN = 1 << 2;
export const ELEMENT_STATUS_BURNING = 1 << 3;
export const ELEMENT_STATUS_MASK = 0x0f;

/** Quantized Crystal Shield rough remaining strength steps (1..8, i.e. ceil(hp / maxHp * 8)). */
export const CRYSTAL_SHIELD_STEPS = 8;

/** Packed entity identifier matching `WorldState.entityEffects` keys (`hash * 0x10000 + id`). */
export function packElementEntityId(entity: { readonly id: number; readonly hash: number }): number {
    if (entity.hash === 0) return 0;
    return entity.hash * 0x10000 + entity.id;
}

export type ElementShieldWire = [element: Element, level: number];

export type ElementWireEntry =
    | [entityId: number, auras: Element[], reactions: Reaction[]]
    | [entityId: number, auras: Element[], reactions: Reaction[], statusFlags: number]
    | [entityId: number, auras: Element[], reactions: Reaction[], statusFlags: number, shield: ElementShieldWire];

/** Computes the persistent elemental status bitmask for an entity at `tick` from existing ElementCombatState fields. */
export function computeElementStatusFlags(elem: ElementCombatState, tick: number): number {
    if (elem.isDead) return 0;
    let flags = 0;
    if (!elem.gauge.empty) {
        if (elem.isFrozenControlled(tick) && elem.gauge.isFrozen(tick)) flags |= ELEMENT_STATUS_FROZEN;
        if (elem.gauge.isSuperconducted(tick)) flags |= ELEMENT_STATUS_SUPERCONDUCT;
        if (elem.gauge.isQuickened(tick)) flags |= ELEMENT_STATUS_QUICKEN;
        if (elem.gauge.isBurning(tick)) flags |= ELEMENT_STATUS_BURNING;
    }
    return flags;
}

/** Computes quantized Crystal Shield `[element, 1..8]` for wire sync, or `null` when absent/expired. */
export function computeCrystalShieldWire(elem: ElementCombatState, tick: number): ElementShieldWire | null {
    if (elem.isDead) return null;
    const shield = elem.crystalShield;
    if (!shield || tick >= shield.untilTick || shield.hp <= 1e-6 || shield.maxHp <= 0) return null;
    const ratio = shield.hp / shield.maxHp;
    const level = Math.max(1, Math.min(CRYSTAL_SHIELD_STEPS, Math.ceil(ratio * CRYSTAL_SHIELD_STEPS)));
    return [shield.element, level];
}

/**
 * True when an entity has any visible elemental aura, persistent combat status (e.g. Superconduct / Frozen /
 * Quicken / Burning), or active Crystal Shield that must be tracked by `ElementSyncTracker`.
 */
export function hasElementSyncState(elem: ElementCombatState, tick: number): boolean {
    if (elem.isDead) return false;
    if (elem.hasVisibleAuras(tick)) return true;
    if (computeElementStatusFlags(elem, tick) !== 0) return true;
    const shield = elem.crystalShield;
    return Boolean(shield && tick < shield.untilTick && shield.hp > 1e-6 && shield.maxHp > 0);
}

function buildSyncSig(auraSig: string, flags: number, shield: ElementShieldWire | null): string {
    if (flags === 0 && shield === null) return auraSig;
    if (shield === null) return `${auraSig}|${flags}`;
    return `${auraSig}|${flags}|${shield[0]}:${shield[1]}`;
}

function buildWireEntry(
    key: number,
    auras: Element[],
    reactions: Reaction[],
    flags: number,
    shield: ElementShieldWire | null
): ElementWireEntry {
    if (shield !== null) return [key, auras, reactions, flags, shield];
    if (flags !== 0) return [key, auras, reactions, flags];
    return [key, auras, reactions];
}

const EMPTY_AURAS: Element[] = [];
const EMPTY_REACTIONS: Reaction[] = [];

interface CachedTickElementSnapshot {
    tick: number;
    key: number;
    auras: Element[];
    flags: number;
    shield: ElementShieldWire | null;
    sig: string;
    reactions: Reaction[];
    entry: ElementWireEntry;
}

const tickSnapshotCache = new WeakMap<ElementCombatState, CachedTickElementSnapshot>();

function getTickElementSnapshot(live: LivingEntity, elem: ElementCombatState, tick: number): CachedTickElementSnapshot {
    const key = packElementEntityId(live);
    let cached = tickSnapshotCache.get(elem);
    if (cached && cached.tick === tick && cached.key === key) {
        return cached;
    }
    const rawAuras = elem.getCachedAuras(tick);
    const auras = rawAuras.length > 0 ? rawAuras.slice() : EMPTY_AURAS;
    const flags = computeElementStatusFlags(elem, tick);
    const shield = computeCrystalShieldWire(elem, tick);
    const sig = buildSyncSig(elem.cachedAuraSig, flags, shield);
    const rawReactions = elem.tickReactions;
    const reactions = rawReactions.length > 0 ? rawReactions.slice() : EMPTY_REACTIONS;
    const entry = buildWireEntry(key, auras, reactions, flags, shield);
    if (!cached) {
        cached = { tick, key, auras, flags, shield, sig, reactions, entry };
        tickSnapshotCache.set(elem, cached);
    } else {
        cached.tick = tick;
        cached.key = key;
        cached.auras = auras;
        cached.flags = flags;
        cached.shield = shield;
        cached.sig = sig;
        cached.reactions = reactions;
        cached.entry = entry;
    }
    return cached;
}

/**
 * Encodes S->C ElementState (0x24):
 *   u8 0x24
 *   stringNT JSON array of `[entityId, auras, reactions, statusFlags?, shield?]`
 * Returns `null` when `entries` is empty so callers never emit empty packets.
 */
export function encodeElementPacket(entries: readonly ElementWireEntry[]): Uint8Array | null {
    if (entries.length === 0) return null;
    return new Writer().u8(ELEMENT_STATE_PACKET_ID).stringNT(JSON.stringify(entries)).write();
}

interface SentElementRecord {
    key: number;
    sig: string;
}

interface SyncCandidate {
    id: number;
    key: number;
    sig: string;
    entry: ElementWireEntry;
    priority: number;
    distSq: number;
}

/**
 * Per-camera change-only broadcaster for S->C ElementState (0x24).
 *
 * Guarantees:
 * - Only emits entries for entities currently in this viewer's sent viewport (`viewIndex[id] !== -1`),
 *   automatically obeying server-side blind (450u) and optical-invisibility (>350u) culling.
 * - Handles new connections, entities entering view with active auras/statuses/shields (including aura-less
 *   Crystal Shield or Superconduct), mutations, expiry clears while still in view, instantaneous reaction
 *   popups, leaving view, and entity slot ID recycling via packed `hash * 0x10000 + id` keys.
 * - Bounds per-tick broadcast volume (`MAX_ELEMENT_SYNC_ENTRIES`) and defers unsent updates
 *   to the next tick without dropping state consistency.
 */
export class ElementSyncTracker {
    private readonly sent = new Map<number, SentElementRecord>();
    private readonly visited = new Set<number>();
    private readonly candidatesScratch: SyncCandidate[] = [];
    private readonly entriesScratch: ElementWireEntry[] = [];

    public onRemovedFromView(entityId: number): void {
        this.sent.delete(entityId);
    }

    public clear(): void {
        this.sent.clear();
        this.visited.clear();
        this.candidatesScratch.length = 0;
        this.entriesScratch.length = 0;
    }

    public sync(camera: ClientCamera, tick: number): void {
        const client = camera.client;
        if (!client.ws || client.terminated) return;

        const entities = camera.game.entities;
        const activeCount = entities.activeElementEntityCount;
        if (activeCount === 0 && this.sent.size === 0) return;

        const activeIds = entities.activeElementEntityIds;
        const inner = entities.inner;
        const camVals = camera.cameraData.values;
        const selfPlayer = camVals.player;
        const selfId = selfPlayer && selfPlayer.hash !== 0 ? selfPlayer.id : -1;
        const camX = camVals.cameraX;
        const camY = camVals.cameraY;

        const candidates = this.candidatesScratch;
        let candidateCount = 0;
        const visited = this.visited;
        if (visited.size > 0) visited.clear();

        // Pass 1: entities in the room with active auras, persistent statuses/shields, or instant reactions this tick
        for (let i = 0; i < activeCount; ++i) {
            const id = activeIds[i];
            if (!camera.hasEntityIdInView(id)) continue;

            const live = inner[id] as LivingEntity | null;
            if (!live || live.hash === 0) continue;
            const elem = live._elem;
            if (elem === null) continue;

            const snap = getTickElementSnapshot(live, elem, tick);
            const { key, sig, reactions, entry } = snap;
            const hasReactions = reactions.length > 0;

            visited.add(id);

            const prev = this.sent.get(id);
            const isFreshOrRecycled = prev === undefined || prev.key !== key;

            if (isFreshOrRecycled) {
                if (sig === "" && !hasReactions) continue;
            } else if (prev.sig === sig && !hasReactions) {
                continue;
            }

            const pos = live.positionData.values;
            const dx = pos.x - camX;
            const dy = pos.y - camY;
            const priority =
                id === selfId ? 3 : hasReactions ? 2 : sig === "" ? 1 : 0;

            const slot = candidates[candidateCount];
            if (slot) {
                slot.id = id;
                slot.key = key;
                slot.sig = sig;
                slot.entry = entry;
                slot.priority = priority;
                slot.distSq = dx * dx + dy * dy;
            } else {
                candidates[candidateCount] = { id, key, sig, entry, priority, distSq: dx * dx + dy * dy };
            }
            candidateCount++;
        }

        // Pass 2: previously synced entities whose auras/statuses/shields expired cleanly or that left view / recycled
        for (const [id, prev] of this.sent) {
            if (visited.has(id)) continue;

            if (!camera.hasEntityIdInView(id)) {
                this.sent.delete(id);
                continue;
            }

            const live = inner[id] as LivingEntity | null;
            if (!live || live.hash === 0 || packElementEntityId(live) !== prev.key) {
                this.sent.delete(id);
                continue;
            }

            if (prev.sig !== "") {
                const pos = live.positionData.values;
                const dx = pos.x - camX;
                const dy = pos.y - camY;
                const clearEntry: ElementWireEntry = [prev.key, EMPTY_AURAS, EMPTY_REACTIONS];
                const priority = id === selfId ? 3 : 1;
                const slot = candidates[candidateCount];
                if (slot) {
                    slot.id = id;
                    slot.key = prev.key;
                    slot.sig = "";
                    slot.entry = clearEntry;
                    slot.priority = priority;
                    slot.distSq = dx * dx + dy * dy;
                } else {
                    candidates[candidateCount] = { id, key: prev.key, sig: "", entry: clearEntry, priority, distSq: dx * dx + dy * dy };
                }
                candidateCount++;
            } else {
                this.sent.delete(id);
            }
        }

        if (candidateCount === 0) return;

        let count = candidateCount;
        if (count > MAX_ELEMENT_SYNC_ENTRIES) {
            candidates.length = candidateCount;
            candidates.sort((a, b) => b.priority - a.priority || a.distSq - b.distSq);
            count = MAX_ELEMENT_SYNC_ENTRIES;
        }

        const entries = this.entriesScratch;
        entries.length = count;
        for (let i = 0; i < count; ++i) {
            const c = candidates[i];
            entries[i] = c.entry;
            if (c.sig === "") {
                this.sent.delete(c.id);
            } else {
                const existing = this.sent.get(c.id);
                if (existing) {
                    existing.key = c.key;
                    existing.sig = c.sig;
                } else {
                    this.sent.set(c.id, { key: c.key, sig: c.sig });
                }
            }
        }

        const packet = encodeElementPacket(entries);
        entries.length = 0;
        if (packet) {
            client.send(packet);
        }
    }
}
