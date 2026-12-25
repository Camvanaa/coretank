import type { SquadUpdate } from "../../../shared/src/expedition";
import type { ClientEntity } from "../protocol/state";

export const BEACON_CIRCLE_COLOR = "#d9a21b";
export const BEACON_CIRCLE_ALPHA = 0.55;
export const BEACON_CIRCLE_WIDTH = 3;

const PI2 = Math.PI * 2;
const MATE_MATCH_RADIUS = 320;
const DASH_PATTERN = [18, 14];
const EMPTY_DASH: number[] = [];

export type MateMarker = Pick<SquadUpdate["markers"][number], "name" | "x" | "y">;
export type EntityPose = Pick<ClientEntity, "key" | "name" | "worldX" | "worldY" | "renderOpacity">;

/** Uses the visible entity's drawn position so the range circle moves smoothly without marker jitter. */
export function resolveMateBeaconPos(
    mate: MateMarker,
    roots: readonly EntityPose[],
    selfPlayerKey: number,
    out?: { x: number; y: number }
): { x: number; y: number } {
    let bestX = mate.x;
    let bestY = mate.y;
    let bestDist = MATE_MATCH_RADIUS;
    for (let i = 0; i < roots.length; i++) {
        const r = roots[i];
        if (r.key === selfPlayerKey || r.renderOpacity <= 0.02 || r.name !== mate.name || r.name.startsWith("mob:")) continue;
        const d = Math.hypot(r.worldX - mate.x, r.worldY - mate.y);
        if (d < bestDist) {
            bestDist = d;
            bestX = r.worldX;
            bestY = r.worldY;
        }
    }
    if (out) {
        out.x = bestX;
        out.y = bestY;
        return out;
    }
    return { x: bestX, y: bestY };
}

/** Draws a single flat, static dashed Beacon range circle on the ground (no fill, no animation, no glow). */
export function drawBeaconCircle(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    radiusPx: number,
    scalePx: number
): void {
    if (radiusPx <= 1) return;
    DASH_PATTERN[0] = Math.max(4, 18 * scalePx);
    DASH_PATTERN[1] = Math.max(3, 14 * scalePx);
    ctx.globalAlpha = BEACON_CIRCLE_ALPHA;
    ctx.strokeStyle = BEACON_CIRCLE_COLOR;
    ctx.lineWidth = Math.max(1.5, BEACON_CIRCLE_WIDTH * scalePx);
    ctx.lineCap = "butt";
    ctx.setLineDash(DASH_PATTERN);
    ctx.beginPath();
    ctx.arc(sx, sy, radiusPx, 0, PI2);
    ctx.stroke();
    ctx.setLineDash(EMPTY_DASH);
    ctx.globalAlpha = 1;
}

/** Draws a compact flat lighthouse mark beside a Homecoming squad mate on the big map and minimap. */
export function drawMapBeaconMark(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    ready: boolean
): void {
    const s = size * 0.5;
    const fill = ready ? "#ffffff" : "#b2bac4";
    const glow = ready ? "#ffe869" : "#9ba3ae";
    ctx.save();
    ctx.translate(cx, cy);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Flat lighthouse silhouette (base + tapered tower + top cap) with crisp dark outline
    ctx.beginPath();
    ctx.moveTo(-s * 0.62, s * 0.92);
    ctx.lineTo(s * 0.62, s * 0.92);
    ctx.lineTo(s * 0.62, s * 0.62);
    ctx.lineTo(s * 0.44, s * 0.62);
    ctx.lineTo(s * 0.3, -s * 0.25);
    ctx.lineTo(s * 0.44, -s * 0.25);
    ctx.lineTo(s * 0.44, -s * 0.45);
    ctx.lineTo(s * 0.32, -s * 0.45);
    ctx.lineTo(s * 0.32, -s * 0.68);
    ctx.lineTo(0, -s * 0.98);
    ctx.lineTo(-s * 0.32, -s * 0.68);
    ctx.lineTo(-s * 0.32, -s * 0.45);
    ctx.lineTo(-s * 0.44, -s * 0.45);
    ctx.lineTo(-s * 0.44, -s * 0.25);
    ctx.lineTo(-s * 0.3, -s * 0.25);
    ctx.lineTo(-s * 0.44, s * 0.62);
    ctx.lineTo(-s * 0.62, s * 0.62);
    ctx.closePath();

    ctx.lineWidth = Math.max(2.2, s * 0.46);
    ctx.strokeStyle = "#14181e";
    ctx.stroke();
    ctx.fillStyle = fill;
    ctx.fill();

    // Short flat horizontal light beams from the lantern
    ctx.beginPath();
    ctx.moveTo(-s * 1.0, -s * 0.56);
    ctx.lineTo(-s * 0.5, -s * 0.56);
    ctx.moveTo(s * 0.5, -s * 0.56);
    ctx.lineTo(s * 1.0, -s * 0.56);
    ctx.lineWidth = Math.max(2.4, s * 0.4);
    ctx.strokeStyle = "#14181e";
    ctx.stroke();
    ctx.lineWidth = Math.max(1.3, s * 0.22);
    ctx.strokeStyle = glow;
    ctx.stroke();

    ctx.restore();
}
