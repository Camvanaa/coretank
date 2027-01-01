import { EXPEDITION, mobReach, mobSizeDelta, type Species } from "../../../shared/src/catalog/expedition";
import { wayToBox, type WallOutline } from "../../../shared/src/wallOutline";
import type { DomeGrid } from "../../../shared/src/domes";
import { WEAPON_BY_ID } from "../../../shared/src";
import { PhysicsFlags } from "../protocol/constants";
import type { ClientEntity } from "../protocol/state";
import type { ColorPalette } from "./colors";
import type { BodyColors } from "./mobParts";
import { drawLaserBeamEffect, drawLaserChargeEffect } from "./weaponEffects";

/** The world on a canvas: device pixels for a unit, and where its origin lies. */
interface View { readonly ctx: CanvasRenderingContext2D; readonly scale: number; readonly originX: number; readonly originY: number }
interface Point { readonly x: number; readonly y: number }

/** What stops beams and flames: the outline of a zone, and walls that are entities. */
export interface Walls { readonly outline: WallOutline | null; readonly boxes: readonly ClientEntity[]; readonly domes?: DomeGrid }

const EMPTY_WALL_BOXES: readonly ClientEntity[] = [];

export function solidWalls(roots: readonly ClientEntity[], outline: WallOutline | null, domes?: DomeGrid): Walls {
    let boxes: ClientEntity[] | null = null;
    for (let i = 0; i < roots.length; i++) {
        const e = roots[i];
        if (e.sides === 2 && (e.physFlags & PhysicsFlags.isSolidWall) !== 0) {
            (boxes ??= []).push(e);
        }
    }
    return { outline, domes, boxes: boxes ?? EMPTY_WALL_BOXES };
}

/** How far it is from a point to the next wall in a direction, at most `reach`. */
export function clear({ outline, boxes, domes }: Walls, x: number, y: number, angle: number, reach: number): number {
    const bx = x + reach * Math.cos(angle), by = y + reach * Math.sin(angle);
    let free = outline?.freeWay(x, y, bx, by) ?? 1;
    if (domes) free = Math.min(free, domes.freeWay(x,y,bx,by));
    for (const wall of boxes) free = Math.min(free, wayToBox(wall.worldX, wall.worldY, wall.renderSize, wall.renderWidth, x, y, bx, by));
    return free * reach;
}

/** Where a barrel ends, and the way it points. */
function muzzle(barrel: ClientEntity): Point & { readonly angle: number } {
    const angle = barrel.worldAngle, half = barrel.renderSize / 2;
    return { x: barrel.worldX + half * Math.cos(angle), y: barrel.worldY + half * Math.sin(angle), angle };
}

/** From here on one unit is one unit of the world, x along the line and y across it. */
function along({ ctx, scale, originX, originY }: View, { x, y }: Point, angle: number): void {
    const cos = Math.cos(angle) * scale, sin = Math.sin(angle) * scale;
    ctx.setTransform(cos, sin, -sin, cos, x * scale + originX, y * scale + originY);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalAlpha = 1;
}

function strokeLine(ctx: CanvasRenderingContext2D, from: number, to: number, y: number, color: string, width: number): void {
    ctx.beginPath();
    ctx.moveTo(from, y);
    ctx.lineTo(to, y);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
}

/** Where a Laser that charges is about to strike, in the colour of its team. */
export function drawLaserLine(view: View, barrel: ClientEntity, walls: Walls, reach: number, team: number, colors: BodyColors, now: number, calm: boolean): void {
    const from = muzzle(barrel);
    along(view, from, from.angle);
    drawLaserChargeEffect(view.ctx, clear(walls, from.x, from.y, from.angle, reach), now, colors, team, calm);
}

/** The beam of a Laser, which is there at once and fades; `t` runs from 0 to 1. */
export function drawLaserBeam(view: View, from: Point, to: Point, team: number, colors: BodyColors, t: number): void {
    along(view, from, Math.atan2(to.y - from.y, to.x - from.x));
    drawLaserBeamEffect(view.ctx, Math.hypot(to.x - from.x, to.y - from.y), t, colors, team);
}

const SPECTRUM = [0xf14e54, 0xffd84d, 0x5fdc5a, 0x35c9ee];
/** The beam of a Prism: four colours side by side. */
export function drawPrismBeam(view: View, from: Point, angle: number, start: number, length: number, palette: ColorPalette, alpha = 1): void {
    if (length <= start) return;
    const { ctx } = view, band = 6.5;
    along(view, from, angle);
    ctx.globalAlpha = alpha;
    strokeLine(ctx, start, length, 0, "#3a3468", band * 4 + 9);
    ctx.lineCap = "butt";
    SPECTRUM.forEach((color, i) => strokeLine(ctx, start, length, (i - 1.5) * band, palette.ofHex(color).fill, band + 0.5));
}

/** Where such a beam will be: a thin line, dashed so that nobody takes it for the beam. */
export function drawPrismLine(view: View, from: Point, angle: number, start: number, length: number, now: number): void {
    if (length <= start) return;
    const { ctx } = view;
    along(view, from, angle);
    ctx.lineCap = "butt";
    strokeLine(ctx, start, length, 0, "#3a3468", 10);
    ctx.setLineDash([30, 14]);
    ctx.lineDashOffset = -now * 0.12;
    strokeLine(ctx, start, length, 0, "#ffffff", 5);
    ctx.setLineDash([]);
}

const RAYS = 18;
/** The sector over which a Prism is about to sweep, from the line at which it begins. */
export function drawPrismSector(view: View, prism: ClientEntity, side: 1 | -1, walls: Walls, now: number, bodySize = prism.renderSize, baseReach: number = EXPEDITION.prism.reach): void {
    const { half } = EXPEDITION.prism, reach = mobReach("prism", bodySize, baseReach);
    const { ctx } = view, { worldX: x, worldY: y, worldAngle: from } = prism;
    along(view, { x, y }, 0);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    for (let i = 0; i <= RAYS; i++) {
        const angle = from + side * 2 * half * i / RAYS, d = clear(walls, x, y, angle, reach);
        ctx.lineTo(d * Math.cos(angle), d * Math.sin(angle));
    }
    ctx.closePath();
    ctx.fillStyle = `rgba(241, 78, 84, ${(0.2 + 0.05 * Math.sin(now * 0.012)).toFixed(3)})`;
    ctx.fill();
    // Arrows that show which way the beam will turn
    ctx.strokeStyle = "rgba(255, 220, 220, 0.8)";
    ctx.lineWidth = 7;
    const delta = mobSizeDelta("prism", bodySize);
    for (const d of [260 + delta, 520 + delta, 780 + delta]) for (const share of [0.3, 0.62]) {
        const angle = from + side * 2 * half * (share + 0.1 * ((now * 0.0016) % 1));
        if (clear(walls, x, y, angle, reach) < d) continue;
        const tip = 17, cos = Math.cos(angle), sin = Math.sin(angle);
        ctx.beginPath();
        ctx.moveTo((d - tip) * cos + side * tip * sin, (d - tip) * sin - side * tip * cos);
        ctx.lineTo(d * cos, d * sin);
        ctx.lineTo((d + tip) * cos + side * tip * sin, (d + tip) * sin - side * tip * cos);
        ctx.stroke();
    }
}

const FLAMES = [[1, 0xd9602b], [0.78, 0xf2752e], [0.52, 0xffb347], [0.26, 0xffe08a]] as const;
const TONGUES = 5;
const FLAME_RAY_COUNT = 2 * TONGUES + 1;
const FLAME_FREE = new Float64Array(FLAME_RAY_COUNT);
/** The flames in front of a Flamethrower, as far as the next wall in each direction. */
export function drawFlames(view: View, barrel: ClientEntity, walls: Walls, palette: ColorPalette, now: number): void {
    const from = muzzle(barrel), { ctx } = view, { reach, halfArcDeg } = WEAPON_BY_ID.flamethrower.flame!, half = halfArcDeg * Math.PI / 180;
    for (let i = 0; i < FLAME_RAY_COUNT; i++) {
        FLAME_FREE[i] = clear(walls, from.x, from.y, from.angle + half * (i / TONGUES - 1), reach);
    }
    along(view, from, from.angle);
    const seed = barrel.key % 97, nozzle = barrel.renderWidth * 0.5;
    for (let f = 0; f < FLAMES.length; f++) {
        const [share, color] = FLAMES[f];
        const narrow = 0.5 + 0.5 * share;
        ctx.beginPath();
        ctx.moveTo(0, -nozzle * narrow);
        for (let i = 0; i < FLAME_RAY_COUNT; i++) {
            const far = FLAME_FREE[i];
            // Every other point is a tip that licks to and fro
            const angle = half * (i / TONGUES - 1) * (0.72 + 0.28 * share), lick = Math.sin(now * 0.021 + i * 2.1 + seed + share * 5);
            const round = 1 - 0.16 * ((i - TONGUES) / TONGUES) ** 2, d = Math.min(far, reach * share * round * (i % 2 ? 0.93 + 0.07 * lick : 0.77 + 0.06 * lick));
            ctx.lineTo(d * Math.cos(angle), d * Math.sin(angle));
        }
        ctx.lineTo(0, nozzle * narrow);
        ctx.closePath();
        ctx.fillStyle = palette.ofHex(color).fill;
        ctx.fill();
        if (share < 1) continue;
        ctx.strokeStyle = palette.ofHex(0xb5481d).fill;
        ctx.lineWidth = 5;
        ctx.stroke();
    }
    // Sparks that fly on ahead
    ctx.fillStyle = palette.ofHex(0xf2752e).fill;
    for (let i = 0; i < 5; i++) {
        const way = (now * 0.0021 + i * 0.37 + seed) % 1, at = 1 + ((i * 7) % 9), angle = half * (at / TONGUES - 1), d = reach * (0.55 + 0.5 * way), s = 11 * (1 - way) + 3;
        if (d < FLAME_FREE[at]) ctx.fillRect(d * Math.cos(angle) - s / 2, d * Math.sin(angle) - s / 2, s, s);
    }
}

/** The species in `ground:grave:<species>`. */
export const graveOf = (name: string): Species | null => {
    const kind = name.startsWith("ground:grave:") ? name.slice(13) : "";
    return kind in EXPEDITION.species ? kind as Species : null;
};
