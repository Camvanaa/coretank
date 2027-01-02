import type { ZoneBar } from "../../../shared/src/expedition";

export const ZONE_BAR_RANGE = 2200;

export interface ZoneBarEntity {
    readonly name?: string;
    readonly renderOpacity: number;
    readonly worldX: number;
    readonly worldY: number;
}

export interface ZoneBarContext {
    readonly playerX: number;
    readonly playerY: number;
    readonly inBossArena: boolean;
    readonly entities: readonly ZoneBarEntity[];
    readonly superMarkers: ReadonlyMap<string, { readonly x: number; readonly y: number }>;
    /** Optional Boss relevance override (used by ExpeditionHud.isBossRelevantToPlayer). */
    readonly isBossRelevant?: (boss: ZoneBar) => boolean;
}

function hasVisibleEntityWithin(
    entities: readonly ZoneBarEntity[],
    prefix: string,
    playerX: number,
    playerY: number,
    range = ZONE_BAR_RANGE
): boolean {
    for (const ent of entities) {
        if (ent.name?.startsWith(prefix) && ent.renderOpacity > 0.02) {
            if (Math.hypot(ent.worldX - playerX, ent.worldY - playerY) <= range) return true;
        }
    }
    return false;
}

/** Whether the Boss health bar should show: near/inside its arena, or while the Boss entity is in view within 2200. */
export function isBossBarRelevant(
    boss: ZoneBar,
    ctx: Pick<ZoneBarContext, "playerX" | "playerY" | "inBossArena" | "entities">
): boolean {
    if (ctx.inBossArena) return true;
    return hasVisibleEntityWithin(ctx.entities, `mob:${boss.kind}:`, ctx.playerX, ctx.playerY);
}

/** Whether a non-Boss Super bar should show: matching Super entity in view within 2200, or its superMarker within 2200. */
export function isSuperBarRelevant(
    bar: ZoneBar,
    ctx: Pick<ZoneBarContext, "playerX" | "playerY" | "entities" | "superMarkers">
): boolean {
    if (hasVisibleEntityWithin(ctx.entities, `mob:${bar.kind}:7`, ctx.playerX, ctx.playerY)) return true;
    const marker = ctx.superMarkers.get(bar.kind);
    return Boolean(marker && Math.hypot(marker.x - ctx.playerX, marker.y - ctx.playerY) <= ZONE_BAR_RANGE);
}

const bossKindsScratch = new Set<string>();

/**
 * Selects which top health bars are visible right now: the Boss first (if relevant), then at most one non-Boss Super.
 * A Super Boss appears only once (as the Boss bar), even though `superMarkers` also tracks its kind.
 */
export function selectVisibleZoneBars<T extends ZoneBar>(bars: readonly T[], ctx: ZoneBarContext): T[] {
    if (bars.length === 0) return [];
    let boss: T | undefined;
    let superBar: T | undefined;
    bossKindsScratch.clear();
    for (let i = 0; i < bars.length; i++) {
        const bar = bars[i];
        if (bar.phase !== undefined) bossKindsScratch.add(bar.kind);
    }
    for (let i = 0; i < bars.length; i++) {
        const bar = bars[i];
        if (bar.phase !== undefined) {
            if (boss) continue;
            const relevant = ctx.isBossRelevant ? ctx.isBossRelevant(bar) : isBossBarRelevant(bar, ctx);
            if (relevant) boss = bar;
        } else {
            if (superBar || bossKindsScratch.has(bar.kind)) continue;
            if (isSuperBarRelevant(bar, ctx)) superBar = bar;
        }
    }
    const visible: T[] = [];
    if (boss) visible.push(boss);
    if (superBar) visible.push(superBar);
    return visible;
}
