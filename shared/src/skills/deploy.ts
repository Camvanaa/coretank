import { CORE_BY_ID, type ActiveSkillDef, type CoreId } from "../catalog/cores";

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

/**
 * Resolve hold-to-deploy range and formation specification directly from the core catalog
 * (shared by both server skill deployment and client ground-plane preview).
 * `boosted` is the skill with the tank's talents.
 */
export function getHoldDeploySpec(coreId: CoreId | null | undefined, boosted?: ActiveSkillDef): HoldDeploySpec | null {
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
        return {
            coreId,
            minRange,
            maxRange,
            chargeSec,
            maxHoldSec,
            formation: {
                kind: "triangle",
                count: Math.max(1, Math.round(p.podCount)),
                spacing: p.podTriangleSpacing,
                podRadius: typeof p.podRadius === "number" ? p.podRadius : 22,
                actionRange: typeof p.laserRange === "number" ? p.laserRange : undefined,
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
 * Equilateral polygon/triangle hover formation centered at `(centerX, centerY)`.
 * For count = 3, pairwise distance between any two vertices equals `spacing` exactly
 * (`circumradius = spacing / sqrt(3)`).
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
        count === 3 ? spacing / Math.sqrt(3) : spacing / (2 * Math.sin(Math.PI / count));
    const step = (Math.PI * 2) / count;
    const points: FormationPoint[] = [];
    for (let i = 0; i < count; i++) {
        const a = aimAngleRad + i * step;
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
