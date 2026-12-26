import { isElement, isReaction, type Element, type Reaction } from "./catalog";

/** Compact persistent elemental status bitmask matching server 0x24 optional entry[3]. */
export const ELEMENT_STATUS_FROZEN = 1 << 0;
export const ELEMENT_STATUS_SUPERCONDUCT = 1 << 1;
export const ELEMENT_STATUS_QUICKEN = 1 << 2;
export const ELEMENT_STATUS_BURNING = 1 << 3;
export const ELEMENT_STATUS_MASK = 0x0f;

/** Quantized Crystal Shield rough remaining strength steps (1..8). */
export const CRYSTAL_SHIELD_STEPS = 8;

export interface ElementShieldState {
    readonly element: Element;
    /** Quantized rough remaining strength in 1..CRYSTAL_SHIELD_STEPS (1..8). */
    readonly level: number;
}

export type ElementStatusItem =
    | { readonly kind: "shield"; readonly element: Element; readonly level: number }
    | { readonly kind: "frozen" }
    | { readonly kind: "superconduct" }
    | { readonly kind: "aura"; readonly element: Element; readonly accent?: "burn" | "quicken" };

/**
 * Builds the compact deduplicated icon list for an entity's elemental state:
 * - Frozen replaces the redundant plain Ice badge.
 * - Burning upgrades Fire with an ember accent instead of stacking a second icon.
 * - Quicken upgrades Grass with a corner spark mark instead of stacking a second icon.
 * - Superconduct and Crystal Shield each occupy one compact icon slot (including aura-less states).
 */
export function collectElementStatusItems(
    auras: readonly Element[] | undefined,
    flags: number,
    shield: ElementShieldState | undefined
): ElementStatusItem[] {
    const out: ElementStatusItem[] = [];
    const isFrozen = (flags & ELEMENT_STATUS_FROZEN) !== 0;
    const isSuperconduct = (flags & ELEMENT_STATUS_SUPERCONDUCT) !== 0;
    const isQuicken = (flags & ELEMENT_STATUS_QUICKEN) !== 0;
    const isBurning = (flags & ELEMENT_STATUS_BURNING) !== 0;

    if (shield) out.push({ kind: "shield", element: shield.element, level: shield.level });
    if (isFrozen) out.push({ kind: "frozen" });
    if (isSuperconduct) out.push({ kind: "superconduct" });

    let sawFire = false;
    let sawGrass = false;
    if (auras) {
        for (let i = 0; i < auras.length; i++) {
            const el = auras[i];
            if (el === "ice" && isFrozen) continue;
            if (el === "fire") {
                sawFire = true;
                out.push(isBurning ? { kind: "aura", element: "fire", accent: "burn" } : { kind: "aura", element: "fire" });
            } else if (el === "grass") {
                sawGrass = true;
                out.push(isQuicken ? { kind: "aura", element: "grass", accent: "quicken" } : { kind: "aura", element: "grass" });
            } else {
                out.push({ kind: "aura", element: el });
            }
        }
    }
    if (isBurning && !sawFire) out.push({ kind: "aura", element: "fire", accent: "burn" });
    if (isQuicken && !sawGrass) out.push({ kind: "aura", element: "grass", accent: "quicken" });
    return out;
}

export interface ReactionPopup {
    readonly seq: number;
    readonly entityKey: number;
    readonly reaction: Reaction;
    x: number;
    y: number;
    radius: number;
    hasPos: boolean;
    /** True once the entity leaves view or dies: finishes fading in place and never re-attaches on re-entry. */
    detached: boolean;
    count: number;
    readonly createdAt: number;
    updatedAt: number;
    expiresAt: number;
}

export interface ReactionBurst {
    readonly seq: number;
    readonly entityKey: number;
    readonly reaction: Reaction;
    x: number;
    y: number;
    radius: number;
    hasPos: boolean;
    detached: boolean;
    readonly createdAt: number;
    readonly expiresAt: number;
}

export interface EntityPosSnapshot {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
}

export const REACTION_POPUP_MS = 780;
export const REACTION_COALESCE_MS = 650;
export const REACTION_MAX_COALESCED_MS = 1450;
export const REACTION_BURST_MS = 300;
export const REACTION_BURST_THROTTLE_MS = 420;
export const REENTER_GRACE_MS = 80;
export const ORPHAN_AURA_MS = 600;
export const RECENT_DELETE_MS = 200;

export const MAX_AURAS_PER_ENTITY = 4;
export const MAX_POPUPS_PER_ENTITY = 2;
export const MAX_REACTION_POPUPS = 12;
export const MAX_REACTION_POPUPS_CALM = 6;
export const MAX_REACTION_BURSTS = 8;
const MAX_RECENT_DELETED = 32;

function sameAuras(prev: readonly Element[] | undefined, next: readonly Element[]): boolean {
    if (!prev || prev.length !== next.length) return false;
    for (let i = 0; i < prev.length; i++) {
        if (prev[i] !== next[i]) return false;
    }
    return true;
}

function sameShield(prev: ElementShieldState | undefined, next: ElementShieldState | null): boolean {
    if (!prev && !next) return true;
    if (!prev || !next) return false;
    return prev.element === next.element && prev.level === next.level;
}

/**
 * Client-side authoritative elemental aura, persistent combat status, Crystal Shield,
 * and transient reaction feedback state.
 * Keyed by entityKey (hash * 0x10000 + id), matching WorldState.entityEffects.
 */
export class ElementWorldState {
    public readonly auras = new Map<number, readonly Element[]>();
    public readonly statuses = new Map<number, number>();
    public readonly shields = new Map<number, ElementShieldState>();
    private readonly stateUpdatedAt = new Map<number, number>();
    private readonly recentDeleted = new Map<number, EntityPosSnapshot & { readonly at: number }>();
    public auraRevision = 0;
    public readonly popups: ReactionPopup[] = [];
    public readonly bursts: ReactionBurst[] = [];
    private nextSeq = 1;

    public get hasAnyPersistent(): boolean {
        return this.auras.size > 0 || this.statuses.size > 0 || this.shields.size > 0;
    }

    public getAuras(entityKey: number): readonly Element[] | undefined {
        return entityKey ? this.auras.get(entityKey) : undefined;
    }

    public getStatusFlags(entityKey: number): number {
        return entityKey ? (this.statuses.get(entityKey) ?? 0) : 0;
    }

    public getShield(entityKey: number): ElementShieldState | undefined {
        return entityKey ? this.shields.get(entityKey) : undefined;
    }

    /** Fast check for whether an entity currently owns any elemental aura, status, shield, or attached feedback. */
    public hasEntity(entityKey: number): boolean {
        if (!entityKey) return false;
        if (this.auras.has(entityKey) || this.statuses.has(entityKey) || this.shields.has(entityKey)) return true;
        for (let i = 0; i < this.popups.length; i++) {
            const p = this.popups[i];
            if (!p.detached && p.entityKey === entityKey) return true;
        }
        for (let i = 0; i < this.bursts.length; i++) {
            const b = this.bursts[i];
            if (!b.detached && b.entityKey === entityKey) return true;
        }
        return false;
    }

    public getRecentDeletedPos(entityKey: number, now: number): EntityPosSnapshot | null {
        const entry = this.recentDeleted.get(entityKey);
        if (!entry) return null;
        if (now - entry.at > RECENT_DELETE_MS) {
            this.recentDeleted.delete(entityKey);
            return null;
        }
        return entry;
    }

    public setAuras(entityKey: number, rawAuras: readonly unknown[], now = 0): void {
        if (!Number.isFinite(entityKey) || entityKey <= 0) return;
        const clean: Element[] = [];
        for (let i = 0; i < rawAuras.length && clean.length < MAX_AURAS_PER_ENTITY; i++) {
            const candidate = rawAuras[i];
            if (isElement(candidate) && !clean.includes(candidate)) {
                clean.push(candidate);
            }
        }
        if (clean.length === 0) {
            if (!this.statuses.has(entityKey) && !this.shields.has(entityKey)) {
                this.stateUpdatedAt.delete(entityKey);
            }
            if (this.auras.delete(entityKey)) this.auraRevision++;
            return;
        }
        this.stateUpdatedAt.set(entityKey, now);
        const prev = this.auras.get(entityKey);
        if (sameAuras(prev, clean)) return;
        this.auras.set(entityKey, clean);
        this.auraRevision++;
    }

    public setEntityState(
        entityKey: number,
        rawAuras: readonly unknown[],
        rawFlags: number,
        shield: ElementShieldState | null,
        now = 0
    ): void {
        if (!Number.isFinite(entityKey) || entityKey <= 0) return;
        const clean: Element[] = [];
        for (let i = 0; i < rawAuras.length && clean.length < MAX_AURAS_PER_ENTITY; i++) {
            const candidate = rawAuras[i];
            if (isElement(candidate) && !clean.includes(candidate)) {
                clean.push(candidate);
            }
        }
        const flags = Number.isFinite(rawFlags) ? (rawFlags | 0) & ELEMENT_STATUS_MASK : 0;
        let cleanShield: ElementShieldState | null = null;
        if (shield && isElement(shield.element) && Number.isFinite(shield.level)) {
            const level = Math.max(0, Math.min(CRYSTAL_SHIELD_STEPS, Math.round(shield.level)));
            if (level > 0) cleanShield = { element: shield.element, level };
        }

        let changed = false;
        if (clean.length === 0) {
            if (this.auras.delete(entityKey)) changed = true;
        } else if (!sameAuras(this.auras.get(entityKey), clean)) {
            this.auras.set(entityKey, clean);
            changed = true;
        }

        if (flags === 0) {
            if (this.statuses.delete(entityKey)) changed = true;
        } else if (this.statuses.get(entityKey) !== flags) {
            this.statuses.set(entityKey, flags);
            changed = true;
        }

        if (cleanShield === null) {
            if (this.shields.delete(entityKey)) changed = true;
        } else if (!sameShield(this.shields.get(entityKey), cleanShield)) {
            this.shields.set(entityKey, cleanShield);
            changed = true;
        }

        if (clean.length === 0 && flags === 0 && cleanShield === null) {
            this.stateUpdatedAt.delete(entityKey);
        } else {
            this.stateUpdatedAt.set(entityKey, now);
        }

        if (changed) this.auraRevision++;
    }

    private clearPersistentEntity(entityKey: number): boolean {
        this.stateUpdatedAt.delete(entityKey);
        const removedAuras = this.auras.delete(entityKey);
        const removedStatus = this.statuses.delete(entityKey);
        const removedShield = this.shields.delete(entityKey);
        return removedAuras || removedStatus || removedShield;
    }

    public pushReaction(
        entityKey: number,
        reaction: Reaction,
        now: number,
        pos?: EntityPosSnapshot | null,
        calm = false,
        detached = false,
        isSelf = false
    ): void {
        if (!Number.isFinite(entityKey) || entityKey <= 0 || !isReaction(reaction)) return;

        // 1. Coalesce rapid repeated reactions on the same live entity into a single counter ("×2", "×3")
        if (!detached) {
            for (let i = this.popups.length - 1; i >= 0; i--) {
                const p = this.popups[i];
                if (
                    !p.detached &&
                    p.entityKey === entityKey &&
                    p.reaction === reaction &&
                    now - p.updatedAt <= REACTION_COALESCE_MS
                ) {
                    p.count = Math.min(99, p.count + 1);
                    p.updatedAt = now;
                    p.expiresAt = Math.min(p.createdAt + REACTION_MAX_COALESCED_MS, now + REACTION_POPUP_MS);
                    if (pos) {
                        p.x = pos.x;
                        p.y = pos.y;
                        p.radius = pos.radius;
                        p.hasPos = true;
                    }
                    if (!calm) this.pushBurst(entityKey, reaction, now, pos, detached);
                    return;
                }
            }
        }

        // 2. Enforce per-entity popup cap (1 on own tank or calm mode, 2 on enemies/bosses)
        const perEntityLimit = calm || isSelf ? 1 : MAX_POPUPS_PER_ENTITY;
        let perEntity = 0;
        let oldestIdx = -1;
        for (let i = 0; i < this.popups.length; i++) {
            const p = this.popups[i];
            if (!p.detached && p.entityKey === entityKey) {
                perEntity++;
                if (oldestIdx === -1) oldestIdx = i;
            }
        }
        if (perEntity >= perEntityLimit && oldestIdx !== -1) {
            this.popups.splice(oldestIdx, 1);
        }

        const seq = this.nextSeq++;
        this.popups.push({
            seq,
            entityKey,
            reaction,
            x: pos?.x ?? 0,
            y: pos?.y ?? 0,
            radius: pos?.radius ?? 50,
            hasPos: Boolean(pos),
            detached,
            count: 1,
            createdAt: now,
            updatedAt: now,
            expiresAt: now + REACTION_POPUP_MS,
        });

        const maxPopups = calm ? MAX_REACTION_POPUPS_CALM : MAX_REACTION_POPUPS;
        if (this.popups.length > maxPopups) {
            this.popups.splice(0, this.popups.length - maxPopups);
        }

        if (!calm) this.pushBurst(entityKey, reaction, now, pos, detached);
    }

    private pushBurst(
        entityKey: number,
        reaction: Reaction,
        now: number,
        pos?: EntityPosSnapshot | null,
        detached = false
    ): void {
        // Throttle bursts per entity (any reaction) to prevent strobe flashing under fast fire rates
        for (let i = this.bursts.length - 1; i >= 0; i--) {
            const b = this.bursts[i];
            if (b.entityKey === entityKey && now - b.createdAt < REACTION_BURST_THROTTLE_MS) {
                return;
            }
        }
        this.bursts.push({
            seq: this.nextSeq++,
            entityKey,
            reaction,
            x: pos?.x ?? 0,
            y: pos?.y ?? 0,
            radius: pos?.radius ?? 50,
            hasPos: Boolean(pos),
            detached,
            createdAt: now,
            expiresAt: now + REACTION_BURST_MS,
        });
        if (this.bursts.length > MAX_REACTION_BURSTS) {
            this.bursts.splice(0, this.bursts.length - MAX_REACTION_BURSTS);
        }
    }

    public prune(now: number, liveEntities?: ReadonlyMap<number, unknown>): void {
        let p = 0;
        for (let i = 0; i < this.popups.length; i++) {
            if (now < this.popups[i].expiresAt) this.popups[p++] = this.popups[i];
        }
        this.popups.length = p;

        let b = 0;
        for (let i = 0; i < this.bursts.length; i++) {
            if (now < this.bursts[i].expiresAt) this.bursts[b++] = this.bursts[i];
        }
        this.bursts.length = b;

        if (this.recentDeleted.size > 0) {
            for (const [k, v] of this.recentDeleted) {
                if (now - v.at > RECENT_DELETE_MS) this.recentDeleted.delete(k);
            }
        }

        // Sweep any orphan aura/status/shield whose entity never appeared or left view without a trailing clear
        if (liveEntities && this.stateUpdatedAt.size > 0) {
            let removed = false;
            for (const [key, updatedAt] of this.stateUpdatedAt) {
                if (liveEntities.has(key)) continue;
                if (now - updatedAt > ORPHAN_AURA_MS) {
                    if (this.clearPersistentEntity(key)) removed = true;
                }
            }
            if (removed) this.auraRevision++;
        }
    }

    private detachEntityFeedback(entityKey: number, cutoffNow?: number, pos?: EntityPosSnapshot | null): void {
        for (let i = 0; i < this.popups.length; i++) {
            const p = this.popups[i];
            if (p.entityKey !== entityKey || p.detached) continue;
            if (cutoffNow !== undefined && cutoffNow - p.createdAt <= REENTER_GRACE_MS) continue;
            p.detached = true;
            if (!p.hasPos && pos) {
                p.x = pos.x;
                p.y = pos.y;
                p.radius = pos.radius;
                p.hasPos = true;
            }
        }
        for (let i = 0; i < this.bursts.length; i++) {
            const b = this.bursts[i];
            if (b.entityKey !== entityKey || b.detached) continue;
            if (cutoffNow !== undefined && cutoffNow - b.createdAt <= REENTER_GRACE_MS) continue;
            b.detached = true;
            if (!b.hasPos && pos) {
                b.x = pos.x;
                b.y = pos.y;
                b.radius = pos.radius;
                b.hasPos = true;
            }
        }
    }

    /**
     * Called when an eligible entity leaves view or dies (`WorldState.deleteEntity`).
     * Clears active auras, statuses, and shields immediately, detaches in-flight popups,
     * and caches death position for killing-blow 0x24.
     */
    public deleteEntityAt(entityKey: number, x: number, y: number, radius: number, now = 0): void {
        const pos = { x, y, radius, at: now };
        if (this.clearPersistentEntity(entityKey)) this.auraRevision++;
        this.detachEntityFeedback(entityKey, undefined, pos);
        this.recentDeleted.set(entityKey, pos);
        if (this.recentDeleted.size > MAX_RECENT_DELETED) {
            const firstKey = this.recentDeleted.keys().next().value;
            if (firstKey !== undefined) this.recentDeleted.delete(firstKey);
        }
    }

    /**
     * Called when an entity leaves view or dies (`WorldState.deleteEntity`).
     * Clears active auras, statuses, and shields immediately and detaches in-flight popups
     * so re-entering the same entity never inherits them.
     */
    public deleteEntity(entityKey: number, pos?: EntityPosSnapshot | null, now = 0): void {
        if (pos) {
            this.deleteEntityAt(entityKey, pos.x, pos.y, pos.radius, now);
            return;
        }
        if (this.clearPersistentEntity(entityKey)) this.auraRevision++;
        this.detachEntityFeedback(entityKey, undefined, null);
    }

    /**
     * Called when an entity is created, re-enters view, or reuses an existing slot (`WorldState.acquireEntity`).
     * Preserves same-tick 0x24 enter-view snapshots (<= 80ms) when the entity was not already live, while wiping any stale state.
     */
    public resetEntity(entityKey: number, wasAlreadyLive = false, now = 0): void {
        this.recentDeleted.delete(entityKey);
        this.detachEntityFeedback(entityKey, wasAlreadyLive ? undefined : now);
        if (!this.stateUpdatedAt.has(entityKey)) return;
        const updatedAt = this.stateUpdatedAt.get(entityKey) ?? 0;
        if (wasAlreadyLive || now - updatedAt > REENTER_GRACE_MS) {
            if (this.clearPersistentEntity(entityKey)) this.auraRevision++;
        }
    }

    public clear(): void {
        const hadState = this.hasAnyPersistent;
        this.auras.clear();
        this.statuses.clear();
        this.shields.clear();
        this.stateUpdatedAt.clear();
        this.recentDeleted.clear();
        this.popups.length = 0;
        this.bursts.length = 0;
        if (hadState) this.auraRevision++;
    }
}
