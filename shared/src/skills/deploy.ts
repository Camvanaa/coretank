import { CORE_BY_ID, type ActiveSkillDef, type CoreId } from "../catalog/cores";
import { MAX_WALL_CONTACTS, wayToBox, type WallOutline } from "../wallOutline";

const DEFAULT_HOLD_MAX_SEC = 1.5;

export interface TriangleFormationPreview {
    readonly kind: "triangle";
    readonly count: number;
    readonly spacing: number;
    readonly podRadius: number;
    readonly actionRange?: number;
}

export interface SingleFormationPreview {
    readonly kind: "single";
    readonly radius: number;
    readonly actionRange?: number;
}

export type DeployFormationPreview = TriangleFormationPreview | SingleFormationPreview;

export interface HoldDeploySpec {
    readonly coreId: CoreId;
    readonly minRange: number;
    readonly maxRange: number;
    readonly chargeSec: number;
    readonly maxHoldSec: number;
    readonly formation: DeployFormationPreview;
}

export interface DeployBounds {
    readonly leftX: number;
    readonly rightX: number;
    readonly topY: number;
    readonly bottomY: number;
}

export interface HoldDeployTarget {
    readonly x: number;
    readonly y: number;
    readonly angleRad: number;
    readonly distance: number;
}

export interface FormationPoint {
    readonly x: number;
    readonly y: number;
}

export interface SolidWallBox {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

export interface DeployWallContext {
    readonly outline?: WallOutline | null;
    readonly solidBoxes?: readonly SolidWallBox[] | null;
}

export interface ResolvedPodFormation {
    readonly center: FormationPoint;
    readonly points: readonly FormationPoint[];
}

/**
 * Resolve hold-to-deploy range and formation specification directly from the core catalog
 * (shared by both server skill deployment and client ground-plane preview).
 * `boosted` is the skill with the tank's talents.
 */
export function getHoldDeploySpec(
    coreId: CoreId | null | undefined,
    boosted?: ActiveSkillDef,
    temper = 0,
): HoldDeploySpec | null {
    if (!coreId) return null;
    const core = CORE_BY_ID[coreId];
    if (!core) return null;
    const skill = boosted ?? core.activeSkill;
    if (skill.trigger !== "hold" && skill.trigger !== "hold_recast") return null;

    const p = skill.params;
    const minRange = p.minDeployRange;
    const maxRange = p.maxDeployRange;
    if (typeof minRange !== "number" || typeof maxRange !== "number") return null;

    const chargeSec = typeof p.chargeSec === "number" && p.chargeSec > 0 ? p.chargeSec : 1;
    const maxHoldSec = typeof p.maxHoldSec === "number" && p.maxHoldSec > 0 ? p.maxHoldSec : DEFAULT_HOLD_MAX_SEC;

    if (typeof p.podCount === "number" && typeof p.podTriangleSpacing === "number") {
        const baseCount = Math.max(1, Math.round(p.podCount));
        const count = coreId === "tick" && temper >= 2 ? Math.max(5, baseCount) : baseCount;
        const baseLaserRange = typeof p.laserRange === "number" ? p.laserRange : undefined;
        const actionRange =
            coreId === "tick" && temper >= 2 && baseLaserRange !== undefined
                ? Math.max(850, baseLaserRange)
                : baseLaserRange;
        return {
            coreId,
            minRange,
            maxRange,
            chargeSec,
            maxHoldSec,
            formation: {
                kind: "triangle",
                count,
                spacing: p.podTriangleSpacing,
                podRadius: typeof p.podRadius === "number" ? p.podRadius : 22,
                actionRange,
            },
        };
    }

    const defaultSingleRadius = coreId === "bagliore" ? 28 : 35;
    return {
        coreId,
        minRange,
        maxRange,
        chargeSec,
        maxHoldSec,
        formation: {
            kind: "single",
            radius: typeof p.turretRadius === "number" ? p.turretRadius : defaultSingleRadius,
            actionRange: typeof p.turretRange === "number" ? p.turretRange : undefined,
        },
    };
}

/**
 * Shared hold-charge distance formula: linearly ramps from `minRange` to `maxRange` over
 * `chargeSec` seconds, then stays clamped at `maxRange` until `maxHoldSec` auto-release.
 */
export function computeHoldDeployDistance(spec: HoldDeploySpec, holdElapsedSec: number): number {
    if (!Number.isFinite(holdElapsedSec) || holdElapsedSec <= 0) return spec.minRange;
    const t = spec.chargeSec > 0 ? Math.min(1, holdElapsedSec / spec.chargeSec) : 1;
    return spec.minRange + (spec.maxRange - spec.minRange) * t;
}

/**
 * Shared landing point calculation from tank origin, aim coordinates, and hold-charged distance.
 * Optionally clamps inside arena bounds so server and client agree at map edges.
 */
export function computeHoldDeployTarget(
    originX: number,
    originY: number,
    aimX: number,
    aimY: number,
    distance: number,
    fallbackAngleRad = 0,
    bounds?: DeployBounds | null
): HoldDeployTarget {
    const dx = aimX - originX;
    const dy = aimY - originY;
    const distToAim = Math.hypot(dx, dy);
    const angleRad = distToAim > 1e-4 ? Math.atan2(dy, dx) : fallbackAngleRad;

    let x = originX + Math.cos(angleRad) * distance;
    let y = originY + Math.sin(angleRad) * distance;

    if (bounds) {
        x = Math.max(bounds.leftX, Math.min(bounds.rightX, x));
        y = Math.max(bounds.topY, Math.min(bounds.bottomY, y));
    }

    return { x, y, angleRad, distance };
}

/**
 * Regular hover formation centered at `(centerX, centerY)`.
 * - For `count === 3`: equilateral triangle aligned with `aimAngleRad` (`circumradius = spacing / sqrt(3)`).
 * - For `count === 4`: 2x2 square rotated by 45 deg from `aimAngleRad` so adjacent pods are `spacing`
 *   apart (`circumradius = spacing / sqrt(2)`) and the formation stays compact in narrow corridors.
 */
export function computeTriangleFormationOffsets(
    centerX: number,
    centerY: number,
    aimAngleRad: number,
    spacing: number,
    count = 3,
    bounds?: DeployBounds | null
): FormationPoint[] {
    if (count <= 1) {
        return [{ x: centerX, y: centerY }];
    }
    const circumradius =
        count === 3
            ? spacing / Math.sqrt(3)
            : count === 4
              ? spacing / Math.SQRT2
              : spacing / (2 * Math.sin(Math.PI / count));
    const step = (Math.PI * 2) / count;
    const angleOffset = count === 4 ? Math.PI / 4 : 0;
    const points: FormationPoint[] = [];
    for (let i = 0; i < count; i++) {
        const a = aimAngleRad + angleOffset + i * step;
        let x = centerX + Math.cos(a) * circumradius;
        let y = centerY + Math.sin(a) * circumradius;
        if (bounds) {
            x = Math.max(bounds.leftX, Math.min(bounds.rightX, x));
            y = Math.max(bounds.topY, Math.min(bounds.bottomY, y));
        }
        points.push({ x, y });
    }
    return points;
}

const WALL_CONTACT_EPS = 1e-7;

function clampPoint(x: number, y: number, bounds?: DeployBounds | null): FormationPoint {
    if (!bounds) return { x, y };
    return {
        x: Math.max(bounds.leftX, Math.min(bounds.rightX, x)),
        y: Math.max(bounds.topY, Math.min(bounds.bottomY, y)),
    };
}

function solidBoxContact(
    box: SolidWallBox,
    radius: number,
    x: number,
    y: number,
    fromX: number,
    fromY: number
): { nx: number; ny: number; depth: number } | null {
    const halfX = box.width * 0.5;
    const halfY = box.height * 0.5;
    const localX = x - box.x;
    const localY = y - box.y;
    const clampedX = Math.max(-halfX, Math.min(halfX, localX));
    const clampedY = Math.max(-halfY, Math.min(halfY, localY));
    const dx = localX - clampedX;
    const dy = localY - clampedY;
    const distSq = dx * dx + dy * dy;
    if (distSq > (radius + WALL_CONTACT_EPS) ** 2) return null;
    if (distSq > 0) {
        const dist = Math.sqrt(distSq);
        return { nx: dx / dist, ny: dy / dist, depth: Math.max(0, radius - dist) };
    }
    const startX = fromX - box.x;
    const startY = fromY - box.y;
    const stepX = x - fromX;
    const stepY = y - fromY;
    const tx = Math.abs(startX) > halfX && Math.abs(stepX) > 1e-9 ? (Math.abs(startX) - halfX) / Math.abs(stepX) : -1;
    const ty = Math.abs(startY) > halfY && Math.abs(stepY) > 1e-9 ? (Math.abs(startY) - halfY) / Math.abs(stepY) : -1;
    const exitX = tx >= 0 || ty >= 0 ? tx >= ty : halfX - Math.abs(localX) <= halfY - Math.abs(localY);
    if (exitX) {
        const nx = Math.sign(tx >= 0 ? startX : localX) || 1;
        return { nx, ny: 0, depth: radius + halfX - nx * localX };
    }
    const ny = Math.sign(ty >= 0 ? startY : localY) || 1;
    return { nx: 0, ny, depth: radius + halfY - ny * localY };
}

function freeWayAcrossWalls(
    walls: DeployWallContext,
    ax: number,
    ay: number,
    bx: number,
    by: number
): number {
    let free = walls.outline?.freeWay(ax, ay, bx, by) ?? 1;
    const boxes = walls.solidBoxes;
    if (boxes) {
        for (let i = 0; i < boxes.length; i++) {
            const b = boxes[i];
            free = Math.min(free, wayToBox(b.x, b.y, b.width, b.height, ax, ay, bx, by));
        }
    }
    return free;
}

function pushPointOutOfWalls(
    x: number,
    y: number,
    radius: number,
    fromX: number,
    fromY: number,
    walls: DeployWallContext,
    bounds?: DeployBounds | null
): FormationPoint {
    let px = x;
    let py = y;
    const outline = walls.outline ?? null;
    const boxes = walls.solidBoxes ?? null;
    for (let pass = 0; pass < MAX_WALL_CONTACTS; pass++) {
        let moved = false;
        if (outline) {
            const c = outline.contact(px, py, radius, fromX, fromY);
            if (c && c.depth > WALL_CONTACT_EPS) {
                px = c.x;
                py = c.y;
                moved = true;
            }
        }
        if (boxes) {
            for (let i = 0; i < boxes.length; i++) {
                const c = solidBoxContact(boxes[i], radius, px, py, fromX, fromY);
                if (c && c.depth > WALL_CONTACT_EPS) {
                    px += c.nx * c.depth;
                    py += c.ny * c.depth;
                    moved = true;
                }
            }
        }
        if (!moved) break;
    }
    return clampPoint(px, py, bounds);
}

function clampSegmentBeforeWalls(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    radius: number,
    walls: DeployWallContext,
    bounds?: DeployBounds | null
): FormationPoint {
    let px = toX;
    let py = toY;
    const free = freeWayAcrossWalls(walls, fromX, fromY, toX, toY);
    if (free < 1) {
        const dx = toX - fromX;
        const dy = toY - fromY;
        const dist = Math.hypot(dx, dy);
        if (dist > 1e-6) {
            const stopDist = Math.max(0, free * dist - radius);
            px = fromX + (dx / dist) * stopDist;
            py = fromY + (dy / dist) * stopDist;
        } else {
            px = fromX;
            py = fromY;
        }
    }
    return pushPointOutOfWalls(px, py, radius, fromX, fromY, walls, bounds);
}

/**
 * Shared wall-aware formation solver used by both server deployment and client ground preview.
 * 1. Pulls the formation center back along `origin -> center` if blocked by a wall or inside a wall.
 * 2. Places the formation vertices around the resolved center, pushing any inside-wall vertex out
 *    toward the open center and stopping any flight path that crosses a wall.
 * 3. Runs a brief pairwise de-overlap pass (`minSep = podRadius * 2 + 2`) when walls or arena edges
 *    compress vertices together so pods never stack on top of one another.
 */
export function resolvePodFormationTargets(
    originX: number,
    originY: number,
    centerX: number,
    centerY: number,
    aimAngleRad: number,
    spacing: number,
    count: number,
    podRadius: number,
    bounds?: DeployBounds | null,
    walls?: DeployWallContext | null
): ResolvedPodFormation {
    const hasWalls = !!(walls && (walls.outline || (walls.solidBoxes && walls.solidBoxes.length > 0)));
    const resolvedCenter = hasWalls
        ? clampSegmentBeforeWalls(originX, originY, centerX, centerY, podRadius, walls!, bounds)
        : clampPoint(centerX, centerY, bounds);

    const rawPoints = computeTriangleFormationOffsets(
        resolvedCenter.x,
        resolvedCenter.y,
        aimAngleRad,
        spacing,
        count,
        bounds
    );

    const points: { x: number; y: number }[] = rawPoints.map((pt) => {
        if (!hasWalls) return { x: pt.x, y: pt.y };
        let resolved = pushPointOutOfWalls(
            pt.x,
            pt.y,
            podRadius,
            resolvedCenter.x,
            resolvedCenter.y,
            walls!,
            bounds
        );
        if (freeWayAcrossWalls(walls!, resolvedCenter.x, resolvedCenter.y, resolved.x, resolved.y) < 1) {
            resolved = clampSegmentBeforeWalls(
                resolvedCenter.x,
                resolvedCenter.y,
                resolved.x,
                resolved.y,
                podRadius,
                walls!,
                bounds
            );
        }
        if (freeWayAcrossWalls(walls!, originX, originY, resolved.x, resolved.y) < 1) {
            resolved = clampSegmentBeforeWalls(
                originX,
                originY,
                resolved.x,
                resolved.y,
                podRadius,
                walls!,
                bounds
            );
        }
        return { x: resolved.x, y: resolved.y };
    });

    const minSep = podRadius * 2 + 2;
    const minSepSq = minSep * minSep;
    for (let iter = 0; iter < 4; iter++) {
        let adjusted = false;
        for (let i = 0; i < points.length; i++) {
            for (let j = i + 1; j < points.length; j++) {
                const dx = points[j].x - points[i].x;
                const dy = points[j].y - points[i].y;
                const distSq = dx * dx + dy * dy;
                if (distSq >= minSepSq) continue;
                adjusted = true;
                const dist = Math.sqrt(distSq);
                let nx: number;
                let ny: number;
                if (dist > 1e-4) {
                    nx = dx / dist;
                    ny = dy / dist;
                } else {
                    const fallback = aimAngleRad + Math.PI / 2 + (i + j) * 0.7;
                    nx = Math.cos(fallback);
                    ny = Math.sin(fallback);
                }
                const push = (minSep - dist) * 0.5;
                const candIx = points[i].x - nx * push;
                const candIy = points[i].y - ny * push;
                const candJx = points[j].x + nx * push;
                const candJy = points[j].y + ny * push;
                const nextI = hasWalls
                    ? clampSegmentBeforeWalls(originX, originY, candIx, candIy, podRadius, walls!, bounds)
                    : clampPoint(candIx, candIy, bounds);
                const nextJ = hasWalls
                    ? clampSegmentBeforeWalls(originX, originY, candJx, candJy, podRadius, walls!, bounds)
                    : clampPoint(candJx, candJy, bounds);
                points[i].x = nextI.x;
                points[i].y = nextI.y;
                points[j].x = nextJ.x;
                points[j].y = nextJ.y;
            }
        }
        if (!adjusted) break;
    }

    return { center: resolvedCenter, points };
}
