import type { VectorAbstract } from "../Physics/Vector";
import type Client from "../Client";
import type ArenaEntity from "../Native/Arena";
import type { CameraEntity } from "../Native/Camera";
import { Entity } from "../Native/Entity";
import ObjectEntity from "../Entity/Object";
import LivingEntity from "../Entity/Live";
import type TankBody from "../Entity/Tank/TankBody";
import { EntityTags, PhysicsFlags, StyleFlags } from "../Const/Enums";
import type { LightMask } from "../expedition/Fields";

/** Returns the active zone LightMask if this arena uses Pyramid lighting, or null on the hot path. */
export function arenaLightOf(arena: ArenaEntity | null | undefined): LightMask | null {
    if (!arena) return null;
    const light = (arena as { readonly light?: LightMask | null }).light;
    return light ?? null;
}

/** True iff `mob` (non-Boss mob or mob projectile) is illuminated for `viewer`. Bosses are always visible. */
function isMobLitForViewer(
    light: LightMask,
    mob: ObjectEntity,
    viewer?: Client,
    allowHysteresis = false
): boolean {
    const root = mob.rootParent;
    if (root.isExpeditionBoss()) return true;
    if (light.seesMob) return light.seesMob(root, viewer, allowHysteresis);
    const { x, y } = root.positionData.values;
    return light.lit(x, y, viewer, allowHysteresis);
}

/**
 * Resolves the owning player `Client` of any auto-aiming unit (auto-turret, drone, minion,
 * deployable, homing projectile, or tank).
 */
export function resolveSeekerClient(seeker: ObjectEntity): Client | undefined {
    const owner = resolveSeekerOwner(seeker);
    if (owner && (owner.entityTags & EntityTags.isTank) !== 0) {
        return (owner as unknown as TankBody).cameraEntity.getClient() ?? undefined;
    }
    return undefined;
}

/**
 * Synchronous single-tick hint set by `isSeekerBlinded(seeker)` only when `arena.light !== null`,
 * allowing hot-loop callers (`AI.ts`, `Ray.ts`) that invoke `isTargetTargetableByAutoAim` immediately
 * afterward without passing `seeker` to recover the exact owning `Client` when coordinates match.
 */
let lastSeekerHint: {
    game: object;
    tick: number;
    x: number;
    y: number;
    client: Client | undefined;
} | null = null;

/** Enemy-visible opacity for regular Stealth (`隐身`, 02-combat.md). */
export const STEALTH_ENEMY_OPACITY = 0.15;
/** Maximum distance at which enemies can see Optical Invisibility (`光学隐身`, 02-combat.md). */
export const OPTICAL_STEALTH_RANGE = 350;
export const OPTICAL_STEALTH_RANGE_SQ = OPTICAL_STEALTH_RANGE * OPTICAL_STEALTH_RANGE;
/** Enemy-visible opacity for Optical Invisibility within 350 units (`光学隐身`, 02-combat.md). */
export const OPTICAL_STEALTH_ENEMY_OPACITY = 0.2;
/** Maximum distance at which a Blinded player receives world entities (`致盲`, 02-combat.md). */
export const BLIND_VISION_RADIUS = 450;
export const BLIND_VISION_RADIUS_SQ = BLIND_VISION_RADIUS * BLIND_VISION_RADIUS;
/** Auto-aim proximity reveal radius for Stealth/Optical Invisibility (`02-combat.md`). */
export const AUTO_AIM_STEALTH_REVEAL_RADIUS = 150;
export const AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ = AUTO_AIM_STEALTH_REVEAL_RADIUS * AUTO_AIM_STEALTH_REVEAL_RADIUS;
/** Distance tie window (world units) within which auto-aim prefers higher priority targets (e.g. Phantom Decoy). */
export const AUTO_AIM_TIE_EPSILON = 1.0;

/**
 * Shared auto-aim candidate comparator (docs/plan/04-cores.md & #15):
 * - Negative priorities are fallback targets. Only they lose to a target at any distance.
 * - Otherwise closer distance wins whenever `|candDist - bestDist| > AUTO_AIM_TIE_EPSILON` (1 unit).
 * - Tie-breaker (`|candDist - bestDist| <= 1`): higher `getAutoAimPriority()` wins (Phantom Decoy > Tank).
 * - Equal priority within tie: strictly closer distance wins.
 */
export function isBetterAutoAimCandidate(
    candDist: number,
    candPri: number,
    bestDist: number,
    bestPri: number
): boolean {
    if ((candPri < 0) !== (bestPri < 0)) return candPri >= 0;
    if (candDist < bestDist - AUTO_AIM_TIE_EPSILON) return true;
    if (candDist > bestDist + AUTO_AIM_TIE_EPSILON) return false;
    if (candPri !== bestPri) return candPri > bestPri;
    return candDist < bestDist;
}

/**
 * Packed per-viewer serialization override bitmask (0 on the fast path for normal entities).
 */
export const enum ViewerOverrideBits {
    None = 0,
    /** Enemy sees 0.15 opacity (Stealth). */
    OpacityStealth = 1 << 0,
    /** Enemy sees 0.20 opacity (Optical Invisibility within 350). */
    OpacityOptical = 1 << 1,
    OpacityMask = 0b11,
    /** Strip PhysicsFlags.showsOnMap so entity does not appear on minimap. */
    StripShowsOnMap = 1 << 2,
    /** Force NameFlags.hiddenName + "" name + HealthFlags.hiddenHealthbar + maxHealth (Blinded viewer). */
    HideNameAndHealth = 1 << 3,
    /** Strip ArenaFlags.showsLeaderArrow + zero leaderX/Y on Arena entity. */
    HideLeaderArrow = 1 << 4,
    /** Strip TeamFlags.hasMothership on Team entity (Blinded viewer). */
    HideMothership = 1 << 5,
}

/** Resolve viewer context once per ClientCamera.updateView tick. */
export interface ViewerVisionContext {
    readonly camera: CameraEntity;
    readonly viewerClient: Client | null;
    readonly viewerPlayer: LivingEntity | null;
    readonly viewerTeam: Entity | null;
    readonly viewerX: number;
    readonly viewerY: number;
    readonly viewerBlinded: boolean;
    readonly light: LightMask | null;
}

export function createViewerVisionContext(camera: CameraEntity): ViewerVisionContext {
    const rawPlayer = camera.cameraData.values.player;
    const viewerPlayer = Entity.exists(rawPlayer) && LivingEntity.isLive(rawPlayer) ? rawPlayer : null;
    const viewerTeam = viewerPlayer
        ? viewerPlayer.relationsData.values.team
        : camera.relationsData.values.team;
    const viewerX = viewerPlayer ? viewerPlayer.positionData.values.x : camera.cameraData.values.cameraX;
    const viewerY = viewerPlayer ? viewerPlayer.positionData.values.y : camera.cameraData.values.cameraY;
    const viewerBlinded = viewerPlayer && viewerPlayer._effects !== null ? viewerPlayer._effects.summary.isBlinded : false;

    return {
        camera,
        viewerClient: camera.getClient(),
        viewerPlayer,
        viewerTeam,
        viewerX,
        viewerY,
        viewerBlinded,
        light: arenaLightOf(camera.game.arena),
    };
}

/** Whether `target` belongs to the viewer itself or the viewer's team. */
export function isAlliedToViewer(ctx: ViewerVisionContext, target: ObjectEntity): boolean {
    const root = target.rootParent;
    if (ctx.viewerPlayer && root === ctx.viewerPlayer) return true;
    const team = root.relationsData.values.team;
    return ctx.viewerTeam !== null && team === ctx.viewerTeam;
}

type ShotOwner = ObjectEntity & {
    readonly cameraEntity?: CameraEntity;
    readonly ownerCamera?: CameraEntity;
    readonly ownerTank?: TankBody;
};

/** Filter only allied shots attributable to another player, never cover or mob projectiles. */
export function isOthersAllyShot(ctx: ViewerVisionContext, entity: ObjectEntity): boolean {
    if (!entity.isProjectileFlag && !entity.isWeaponProjectile()) return false;
    if ((entity.entityTags & EntityTags.isMob) !== 0 || entity.isCover() || !isAlliedToViewer(ctx, entity)) return false;

    // Deleted launchers still identify their camera; the viewer's tank can change on respawn.
    let source: ShotOwner = entity;
    for (let depth = 0; depth < 8; depth++) {
        const owner = source.relationsData.values.owner;
        if (!ObjectEntity.isObject(owner)) break;
        source = owner;
        const camera = source.cameraEntity ?? source.ownerCamera ?? source.ownerTank?.cameraEntity;
        if (camera) return camera !== ctx.camera && camera.getClient() !== null;
    }
    return false;
}

/** Whether a living root entity currently has Stealth or Optical Invisibility. */
export function hasAnyStealthEffect(entity: Entity | null | undefined): boolean {
    if (!entity || !LivingEntity.isLive(entity) || entity._effects === null) return false;
    const s = entity._effects.summary;
    return s.isStealthed || s.isOpticallyInvisible;
}

/**
 * Server-side visibility inclusion gate for ClientCamera.updateView.
 * Runs only lightweight checks; non-stealthed entities viewed by non-blind viewers on non-Pyramid maps pass in O(1).
 * `wasVisible`: true when `entity` is already in this camera's view (enables boundary exit hysteresis).
 */
export function isRootVisibleToViewer(
    ctx: ViewerVisionContext,
    entity: ObjectEntity,
    wasVisible = false
): boolean {
    // Always send own controlled tank
    if (ctx.viewerPlayer && entity === ctx.viewerPlayer) return true;

    // Blinded viewer only receives entities within 450 units
    if (ctx.viewerBlinded) {
        const dx = entity.positionData.values.x - ctx.viewerX;
        const dy = entity.positionData.values.y - ctx.viewerY;
        if (dx * dx + dy * dy > BLIND_VISION_RADIUS_SQ) {
            return false;
        }
    }

    // Pyramid lighting filter: hide unlit non-Boss mobs and mob projectiles (Bosses & ground:pit:* always pass).
    if (ctx.light !== null && (entity.entityTags & EntityTags.isMob) !== 0 && !entity.isExpeditionBoss()) {
        if (!isMobLitForViewer(ctx.light, entity, ctx.viewerClient ?? undefined, wasVisible)) {
            return false;
        }
    }

    // Fast path for non-shield, non-optically-invisible entities (99%+ of calls):
    // avoids isAlliedToViewer() and distance math completely.
    let stealthSubject: Entity | null;
    if (entity.hasCustomNarrowPhase && entity.isShield() && !entity.isCover()) {
        stealthSubject = entity.relationsData.values.owner;
    } else {
        if (!entity.healthData) return true;
        const eff = (entity as LivingEntity)._effects;
        if (eff === null || !eff.summary.isOpticallyInvisible) {
            return true;
        }
        stealthSubject = entity;
    }

    // Optical invisibility: enemies beyond 350 units do not receive the tank body (or its attached shields) at all
    if (
        LivingEntity.isLive(stealthSubject) &&
        stealthSubject._effects !== null &&
        stealthSubject._effects.summary.isOpticallyInvisible &&
        !isAlliedToViewer(ctx, entity)
    ) {
        const sdx = stealthSubject.positionData.values.x - ctx.viewerX;
        const sdy = stealthSubject.positionData.values.y - ctx.viewerY;
        if (sdx * sdx + sdy * sdy > OPTICAL_STEALTH_RANGE_SQ) {
            return false;
        }
    }

    return true;
}

/**
 * Whether a global/minimap entity may be added unconditionally outside the camera's local query.
 * Blocks stealthed/optically-invisible enemies, unlit Pyramid mobs, and all global entities when viewer is blinded.
 */
export function isGlobalEntityVisibleToViewer(
    ctx: ViewerVisionContext,
    entity: ObjectEntity,
    wasVisible = false
): boolean {
    if (ctx.viewerPlayer && entity === ctx.viewerPlayer) return true;
    if (ctx.viewerBlinded) return false;
    if (ctx.light !== null && (entity.entityTags & EntityTags.isMob) !== 0 && !entity.isExpeditionBoss()) {
        if (!isMobLitForViewer(ctx.light, entity, ctx.viewerClient ?? undefined, wasVisible)) {
            return false;
        }
    }
    if (!isAlliedToViewer(ctx, entity) && hasAnyStealthEffect(entity)) return false;
    return true;
}

/**
 * Server-side privacy gate for persistent tether beam endpoints (e.g. Leech Repulse):
 * ensures a tether beam NEVER leaks the position of a hidden, blinded-out-of-range,
 * unlit Pyramid mob, or stealthed (> 150) enemy endpoint. Allies/self always see their own endpoint.
 */
export function canViewerSeeTetherEndpoint(ctx: ViewerVisionContext, endpoint: ObjectEntity): boolean {
    // The beam of a weapon starts at its barrel
    const root = endpoint.rootParent;
    if (isAlliedToViewer(ctx, root)) return true;

    if (ctx.light !== null && (root.entityTags & EntityTags.isMob) !== 0 && !root.isExpeditionBoss()) {
        if (!isMobLitForViewer(ctx.light, root, ctx.viewerClient ?? undefined, false)) {
            return false;
        }
    }

    const dx = root.positionData.values.x - ctx.viewerX;
    const dy = root.positionData.values.y - ctx.viewerY;
    const distSq = dx * dx + dy * dy;

    if (ctx.viewerBlinded && distSq > BLIND_VISION_RADIUS_SQ) {
        return false;
    }

    if (hasAnyStealthEffect(root) && distSq > AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ) {
        return false;
    }

    return true;
}

/**
 * Computes the packed ViewerOverrideBits for any entity in a camera's view.
 * Returns 0 on the fast path whenever neither viewer nor target has active vision effects.
 */
export function computeViewerOverrideBits(
    ctx: ViewerVisionContext,
    arena: ArenaEntity,
    entity: Entity
): number {
    // Fast path for non-ObjectEntity (Arena, Team, Camera)
    if (!entity.physicsData) {
        if (entity === arena) {
            if (ctx.viewerBlinded) return ViewerOverrideBits.HideLeaderArrow;
            const leader = arena.leader;
            if (Entity.exists(leader) && !isAlliedToViewer(ctx, leader) && hasAnyStealthEffect(leader)) {
                return ViewerOverrideBits.HideLeaderArrow;
            }
            return ViewerOverrideBits.None;
        }
        if (entity.teamData) {
            return ctx.viewerBlinded ? ViewerOverrideBits.HideMothership : ViewerOverrideBits.None;
        }
        return ViewerOverrideBits.None;
    }

    const obj = entity as ObjectEntity;
    const root = obj.rootParent;
    if (ctx.viewerPlayer !== null && root === ctx.viewerPlayer) {
        // Self tank never gets hidden/faded over the wire; only strip own minimap flag when blinded
        if (ctx.viewerBlinded && obj === root) {
            return ViewerOverrideBits.StripShowsOnMap;
        }
        return ViewerOverrideBits.None;
    }

    // Fast path: non-blind viewer AND target root (or shield owner) has no stealth effects -> 0
    const stealthRoot = root.hasCustomNarrowPhase && root.isShield() && !root.isCover() ? root.relationsData.values.owner : root;
    const stealthEff = stealthRoot && stealthRoot.healthData ? (stealthRoot as LivingEntity)._effects : null;
    const sum = stealthEff !== null ? stealthEff.summary : null;
    const rootStealthed = sum !== null && sum.isStealthed;
    const rootOptical = sum !== null && sum.isOpticallyInvisible;

    if (!ctx.viewerBlinded && !rootStealthed && !rootOptical) {
        return ViewerOverrideBits.None;
    }

    let bits = ViewerOverrideBits.None;

    if (ctx.viewerBlinded) {
        bits |= ViewerOverrideBits.HideNameAndHealth | ViewerOverrideBits.StripShowsOnMap;
    }

    if ((rootStealthed || rootOptical) && !isAlliedToViewer(ctx, root)) {
        bits |= ViewerOverrideBits.StripShowsOnMap;
        // Apply wire opacity reduction on the root AND on above-parent children (emblems, top turrets)
        // while keeping below-parent children (barrels) at 1.0 so the client's offscreen layer composites cleanly.
        const isRootOrAbove =
            obj === root || (obj.styleData.values.flags & StyleFlags.showsAboveParent) !== 0;
        if (isRootOrAbove) {
            // Regular stealth = 0.15; optical invisibility within 350 = 0.20 (stealth wins if both active)
            bits |= rootStealthed ? ViewerOverrideBits.OpacityStealth : ViewerOverrideBits.OpacityOptical;
        }
    }

    return bits;
}

/** Resolve wire opacity for an entity given per-viewer override bits. */
export function resolveViewerOpacity(rawOpacity: number, overrideBits: number): number {
    if (overrideBits & ViewerOverrideBits.OpacityStealth) {
        return Math.min(rawOpacity, STEALTH_ENEMY_OPACITY);
    }
    if (overrideBits & ViewerOverrideBits.OpacityOptical) {
        return Math.min(rawOpacity, OPTICAL_STEALTH_ENEMY_OPACITY);
    }
    return rawOpacity;
}

// ---------------------------------------------------------------------------
// Public Auto-Aim Target Visibility Filter (shared by AI, #14 Deployables, #14 Homing Projectiles)
// ---------------------------------------------------------------------------

export interface AutoAimFilterOptions {
    /** True when acquiring a new target (blocked if seeker's owner is blinded). Default true. */
    readonly isNewTarget?: boolean;
    /** Proximity distance within which stealthed units can still be locked (default 150). */
    readonly stealthRevealRadius?: number;
}

/**
 * Resolves the owning LivingEntity (usually a TankBody) for an auto-aiming unit:
 * works for AutoTurrets (child of TankBody), Drones/Minions/Swarm (relationsData.owner = TankBody),
 * Deployables (relationsData.owner = TankBody), and SkillProjectiles (direct or via Deployable).
 */
export function resolveSeekerOwner(seeker: ObjectEntity): LivingEntity | null {
    if (seeker.rootParent !== seeker && LivingEntity.isLive(seeker.rootParent)) {
        return seeker.rootParent;
    }
    let cur: Entity | null = seeker.relationsData.values.owner;
    let lastLive: LivingEntity | null = null;
    for (let depth = 0; depth < 6 && Entity.exists(cur); depth++) {
        if (ObjectEntity.isObject(cur)) {
            if ((cur.entityTags & EntityTags.isTank) !== 0 && LivingEntity.isLive(cur)) {
                return cur;
            }
            if (LivingEntity.isLive(cur)) lastLive = cur;
            cur = cur.relationsData.values.owner;
        } else {
            const camPlayer = (cur as CameraEntity).cameraData?.values.player;
            if (Entity.exists(camPlayer) && LivingEntity.isLive(camPlayer)) return camPlayer;
            break;
        }
    }
    if (lastLive) return lastLive;
    if (LivingEntity.isLive(seeker)) return seeker;
    return null;
}

/** True when the seeker's owning player is currently Blinded (cannot lock new auto-aim targets). */
export function isSeekerBlinded(seeker: ObjectEntity): boolean {
    const owner = resolveSeekerOwner(seeker);
    const light = arenaLightOf(seeker.game?.arena);
    if (light !== null) {
        const pos = seeker.rootParent.positionData.values;
        lastSeekerHint = {
            game: seeker.game,
            tick: seeker.game.tick,
            x: pos.x,
            y: pos.y,
            client:
                owner && (owner.entityTags & EntityTags.isTank) !== 0
                    ? (owner as unknown as TankBody).cameraEntity.getClient() ?? undefined
                    : undefined,
        };
    }
    return owner !== null && owner._effects !== null && owner._effects.summary.isBlinded;
}

/**
 * Common auto-aim visibility predicate shared by DiepCustom AI (auto-turrets & drones),
 * #14 Deployables, and #14 homing SkillProjectiles.
 *
 * Rules (docs/plan/02-combat.md & docs/plan/44-light.md):
 * 1. If acquiring a new target (`isNewTarget !== false`) and seeker's owner is Blinded -> false.
 * 2. If target has `stealth` or `invisibility`, it is hidden from auto-aim unless distance from
 *    `origin` to `target` is <= 150 units (`AUTO_AIM_STEALTH_REVEAL_RADIUS`).
 * 3. In Pyramid (`arena.light !== null`), non-Boss mobs outside the viewer's light cannot be
 *    acquired (`allowHysteresis = false`) and drop existing lock once leaving light (`allowHysteresis = true`),
 *    and mobs will not initiate new aggro on players outside light while keeping existing aggro.
 */
/**
 * Target-only auto-aim check (targetability + stealth/invisibility proximity + Pyramid light)
 * for hot loops that have already verified `!isSeekerBlinded(seeker)` once outside the loop.
 */
export function isTargetTargetableByAutoAim(
    target: ObjectEntity,
    originX: number,
    originY: number,
    revealRadiusSq: number,
    viewer?: Client,
    allowHysteresis = false
): boolean {
    const targetRoot = target.rootParent;
    if (targetRoot.isShield() || !targetRoot.isAutoAimTargetable()) {
        return false;
    }
    if (LivingEntity.isLive(targetRoot) && targetRoot._effects !== null) {
        const s = targetRoot._effects.summary;
        if (s.isStealthed || s.isOpticallyInvisible) {
            const dx = targetRoot.positionData.values.x - originX;
            const dy = targetRoot.positionData.values.y - originY;
            if (dx * dx + dy * dy > revealRadiusSq) {
                return false;
            }
        }
    }
    const arena = target.game.arena;
    const grid = arena.domeGrid;
    if (grid) {
        const { x, y } = targetRoot.positionData.values;
        if (grid.freeWay(originX, originY, x, y) !== 1) return false;
    }

    const light = arenaLightOf(arena);
    if (light !== null) {
        if ((targetRoot.entityTags & EntityTags.isMob) !== 0) {
            if (!targetRoot.isExpeditionBoss()) {
                let resolvedViewer = viewer;
                if (resolvedViewer === undefined) {
                    const hint = lastSeekerHint;
                    if (
                        hint !== null &&
                        hint.game === target.game &&
                        hint.tick === target.game.tick &&
                        hint.x === originX &&
                        hint.y === originY
                    ) {
                        resolvedViewer = hint.client;
                    } else if (light.clientAtOrigin) {
                        resolvedViewer = light.clientAtOrigin(originX, originY);
                    }
                }
                if (!isMobLitForViewer(light, targetRoot, resolvedViewer, allowHysteresis)) {
                    return false;
                }
            }
        } else if (LivingEntity.isLive(targetRoot) && light.canMobTarget) {
            if (!light.canMobTarget(originX, originY, targetRoot)) {
                return false;
            }
        }
    }

    return true;
}

export function canAutoAimTarget(
    seeker: ObjectEntity,
    target: ObjectEntity,
    origin: VectorAbstract,
    options?: AutoAimFilterOptions
): boolean {
    const isNewTarget = options?.isNewTarget !== false;
    if (isNewTarget && isSeekerBlinded(seeker)) {
        return false;
    }

    const reveal = options?.stealthRevealRadius ?? AUTO_AIM_STEALTH_REVEAL_RADIUS;
    const viewer = arenaLightOf(target.game.arena) !== null ? resolveSeekerClient(seeker) : undefined;
    return isTargetTargetableByAutoAim(target, origin.x, origin.y, reveal * reveal, viewer, !isNewTarget);
}

/**
 * Convenience selector for #14 Deployables & homing SkillProjectiles:
 * picks the closest hostile target within `maxRange` that passes `canAutoAimTarget`.
 */
export function findClosestAutoAimTarget(
    seeker: ObjectEntity,
    candidates: Iterable<ObjectEntity>,
    origin: VectorAbstract,
    maxRange: number,
    extraFilter?: (candidate: ObjectEntity) => boolean,
    options?: AutoAimFilterOptions
): ObjectEntity | null {
    if ((options?.isNewTarget !== false) && isSeekerBlinded(seeker)) {
        return null;
    }
    const seekerTeam = seeker.relationsData.values.team;
    const maxRangeSq = maxRange * maxRange;
    let best: ObjectEntity | null = null;
    let bestPriority = -Infinity;
    let bestDist = Infinity;

    for (const candidate of candidates) {
        if (!Entity.exists(candidate) || candidate.deletionAnimation || !candidate.isPhysical) continue;
        if (candidate.physicsData.values.sides === 0) continue;
        if (candidate.relationsData.values.team === seekerTeam) continue;
        if (extraFilter && !extraFilter(candidate)) continue;
        if (!canAutoAimTarget(seeker, candidate, origin, options)) continue;

        const dx = candidate.positionData.values.x - origin.x;
        const dy = candidate.positionData.values.y - origin.y;
        const distSq = dx * dx + dy * dy;
        if (distSq > maxRangeSq) continue;

        const dist = Math.sqrt(distSq);
        const pri = candidate.getAutoAimPriority();
        if (!best || isBetterAutoAimCandidate(dist, pri, bestDist, bestPriority)) {
            bestPriority = pri;
            bestDist = dist;
            best = candidate;
        }
    }
    return best;
}

export interface SpatialAutoAimOptions extends AutoAimFilterOptions {
    /** Optional forward cone center angle (radians) paired with `coneHalfAngleRad`. */
    readonly coneAngleRad?: number;
    /** Maximum angular deviation from `coneAngleRad` (radians). */
    readonly coneHalfAngleRad?: number;
    /** Optional distance-ranking origin (e.g. mouse cursor for Leech tether / Pathfinder lock); defaults to `origin`. */
    readonly sortOrigin?: VectorAbstract;
    /** If true, match only enemy TankBodies (plus priority decoys with getAutoAimPriority() > 0). */
    readonly tanksOnly?: boolean;
    /** If true, exclude Arena shapes (squares, triangles, pentagons, crashers). */
    readonly excludeShapes?: boolean;
    /** Optional custom tier priority function (higher tier always wins; negative excludes candidate). */
    readonly tierFn?: (candidate: LivingEntity) => number;
    /** Optional predicate to exclude specific candidates. */
    readonly extraFilter?: (candidate: LivingEntity) => boolean;
}

function shortestAngleDiffRad(from: number, to: number): number {
    let diff = (to - from) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    else if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
}

/**
 * Spatial-hash auto-aim target selector for Deployables (Tick Pods, Mars Turrets) and
 * homing SkillProjectiles (Lift Rocket, Typhon Energy Orb, Mars Rockets).
 * Queries only nearby cells via `collisionManager.retrieve` instead of scanning every entity.
 */
export function findSpatialAutoAimTarget(
    seeker: ObjectEntity,
    origin: VectorAbstract,
    maxRange: number,
    options?: SpatialAutoAimOptions
): LivingEntity | null {
    if (maxRange <= 0) return null;
    if ((options?.isNewTarget !== false) && isSeekerBlinded(seeker)) {
        return null;
    }

    const game = seeker.game;
    const seekerTeam = seeker.relationsData.values.team;
    const maxRangeSq = maxRange * maxRange;
    const hasCone =
        options?.coneAngleRad !== undefined &&
        options?.coneHalfAngleRad !== undefined &&
        options.coneHalfAngleRad < Math.PI;
    const coneAngle = options?.coneAngleRad ?? 0;
    const coneHalfLimit = (options?.coneHalfAngleRad ?? Math.PI) + 1e-6;
    const originX = origin.x;
    const originY = origin.y;
    const sortOrigin = options?.sortOrigin ?? origin;
    const sortSameAsOrigin = sortOrigin === origin;
    const sortX = sortOrigin.x;
    const sortY = sortOrigin.y;
    const excludeShapes = Boolean(options?.excludeShapes);
    const tanksOnly = Boolean(options?.tanksOnly);
    const extraFilter = options?.extraFilter;
    const tierFn = options?.tierFn;
    const reveal = options?.stealthRevealRadius ?? AUTO_AIM_STEALTH_REVEAL_RADIUS;
    const revealSq = reveal * reveal;
    const allowHysteresis = options?.isNewTarget === false;
    const viewer = arenaLightOf(game.arena) !== null ? resolveSeekerClient(seeker) : undefined;

    const seekerOwner = sortSameAsOrigin ? resolveSeekerOwner(seeker) : null;
    const anthill = LivingEntity.anthillHooks;
    const hasPheromone = Boolean(sortSameAsOrigin && anthill && seekerOwner && anthill.hasMarks(seekerOwner, game.tick));

    let best: LivingEntity | null = null;
    let bestTier = -Infinity;
    let bestPriority = -Infinity;
    let bestDist = Infinity;
    let distPruneSq = maxRangeSq;
    const canPruneByOriginDist = sortSameAsOrigin && !tierFn && !hasPheromone;

    const entitiesInner = game.entities.inner;
    const lastId = game.entities.lastId;

    let candidates: import("../Physics/PackedEntitySet").default | null = null;
    try {
        candidates = game.entities.collisionManager.retrieve(originX, originY, maxRange, maxRange);
    } catch {
        candidates = null;
    }

    if (candidates !== null) {
        const data = candidates.data;
        const maxWord = Math.min(candidates.maxWord, lastId >>> 5);
        for (let i = 0; i <= maxWord; ++i) {
            let chunk = data[i];
            while (chunk) {
                const bitValue = chunk & -chunk;
                const bitIdx = 31 - Math.clz32(bitValue);
                chunk ^= bitValue;
                const entity = entitiesInner[(i << 5) + bitIdx];
                if (!entity || entity.hash === 0 || entity === seeker) continue;
                if (!LivingEntity.isLive(entity) || entity.deletionAnimation || !entity.isPhysical) continue;
                const phys = entity.physicsData.values;
                if (phys.sides === 0 || (phys.flags & PhysicsFlags.isBase) !== 0) continue;
                if (seekerTeam !== null && entity.relationsData.values.team === seekerTeam) continue;
                if (excludeShapes && (entity.entityTags & EntityTags.isShape) !== 0) continue;
                if (tanksOnly && !entity.isTankLikeTarget() && entity.getAutoAimPriority() <= 0) continue;

                const pos = entity.positionData.values;
                const dx = pos.x - originX;
                const dy = pos.y - originY;
                const distSq = dx * dx + dy * dy;
                if (distSq > distPruneSq) continue;

                if (hasCone) {
                    const angleTo = Math.atan2(dy, dx);
                    if (Math.abs(shortestAngleDiffRad(coneAngle, angleTo)) > coneHalfLimit) continue;
                }

                if (extraFilter && !extraFilter(entity)) continue;
                if (!isTargetTargetableByAutoAim(entity, originX, originY, revealSq, viewer, allowHysteresis)) continue;

                let tier = tierFn ? tierFn(entity) : 0;
                if (tier < 0) continue;
                if (sortSameAsOrigin && entity.isDummy()) tier = -1;
                if (hasPheromone && anthill!.isMarkedBy(seekerOwner!, entity, game.tick)) tier += 100;
                const dist = sortSameAsOrigin
                    ? Math.sqrt(distSq)
                    : Math.hypot(pos.x - sortX, pos.y - sortY);
                const pri = sortSameAsOrigin ? entity.getAutoAimPriority() : Math.max(0, entity.getAutoAimPriority());

                if (
                    !best ||
                    tier > bestTier ||
                    (tier === bestTier && isBetterAutoAimCandidate(dist, pri, bestDist, bestPriority))
                ) {
                    best = entity;
                    bestTier = tier;
                    bestPriority = pri;
                    bestDist = dist;
                    if (canPruneByOriginDist && tier >= 0) {
                        const bound = dist + AUTO_AIM_TIE_EPSILON;
                        const boundSq = bound * bound;
                        if (boundSq < distPruneSq) distPruneSq = boundSq;
                    }
                }
            }
        }
    } else {
        for (let id = 0; id <= lastId; ++id) {
            const entity = entitiesInner[id];
            if (!entity || entity.hash === 0 || entity === seeker) continue;
            if (!LivingEntity.isLive(entity) || entity.deletionAnimation || !entity.isPhysical) continue;
            const phys = entity.physicsData.values;
            if (phys.sides === 0 || (phys.flags & PhysicsFlags.isBase) !== 0) continue;
            if (seekerTeam !== null && entity.relationsData.values.team === seekerTeam) continue;
            if (excludeShapes && (entity.entityTags & EntityTags.isShape) !== 0) continue;
            if (tanksOnly && !entity.isTankLikeTarget() && entity.getAutoAimPriority() <= 0) continue;

            const pos = entity.positionData.values;
            const dx = pos.x - originX;
            const dy = pos.y - originY;
            const distSq = dx * dx + dy * dy;
            if (distSq > distPruneSq) continue;

            if (hasCone) {
                const angleTo = Math.atan2(dy, dx);
                if (Math.abs(shortestAngleDiffRad(coneAngle, angleTo)) > coneHalfLimit) continue;
            }

            if (extraFilter && !extraFilter(entity)) continue;
            if (!isTargetTargetableByAutoAim(entity, originX, originY, revealSq, viewer, allowHysteresis)) continue;

            let tier = tierFn ? tierFn(entity) : 0;
            if (tier < 0) continue;
            if (sortSameAsOrigin && entity.isDummy()) tier = -1;
            if (hasPheromone && anthill!.isMarkedBy(seekerOwner!, entity, game.tick)) tier += 100;
            const dist = sortSameAsOrigin
                ? Math.sqrt(distSq)
                : Math.hypot(pos.x - sortX, pos.y - sortY);
            const pri = sortSameAsOrigin ? entity.getAutoAimPriority() : Math.max(0, entity.getAutoAimPriority());

            if (
                !best ||
                tier > bestTier ||
                (tier === bestTier && isBetterAutoAimCandidate(dist, pri, bestDist, bestPriority))
            ) {
                best = entity;
                bestTier = tier;
                bestPriority = pri;
                bestDist = dist;
                if (canPruneByOriginDist && tier >= 0) {
                    const bound = dist + AUTO_AIM_TIE_EPSILON;
                    const boundSq = bound * bound;
                    if (boundSq < distPruneSq) distPruneSq = boundSq;
                }
            }
        }
    }

    return best;
}
