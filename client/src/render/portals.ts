import { PORTAL } from "../../../shared/src/expedition";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { t, type MessageKey } from "../i18n";
import { GROUND } from "./groundLooks";
import type { TextCache } from "./textCache";

const PI2 = Math.PI * 2;
const ARMS = 5;
export const PORTAL_COLOR = "#8f63ee";
const DARK = "#4b2f8c", INNER = "#6a45bd", LIGHT = "#b79bff";

/** One arm of the swirl, from the rim to the middle. */
const makeArm = (): Path2D => {
    const path = new Path2D(), steps = 18, r = PORTAL.radius - 34;
    const at = (t: number, lead: number): [number, number] => {
        const radius = r * (1 - t) + 26 * t, angle = t * 2.5 + lead * (1 - t);
        return [radius * Math.cos(angle), radius * Math.sin(angle)];
    };
    path.moveTo(...at(0, 0));
    for (let i = 1; i <= steps; i++) path.lineTo(...at(i / steps, 0));
    for (let i = steps; i >= 0; i--) path.lineTo(...at(i / steps, .62));
    path.closePath();
    return path;
};

interface View {
    readonly camX: number;
    readonly camY: number;
    readonly scale: number;
    readonly width: number;
    readonly height: number;
    readonly dpr: number;
}

/** A turning swirl with the destination above it. Only solo zones need a squad warning. */
export class Portals {
    private arm: Path2D | undefined;
    /** Since when the own tank stands in one; it has to come from outside. */
    private entered: number | null = null;
    private outside = false;

    public draw(ctx: CanvasRenderingContext2D, { portals }: ZoneMap, tank: { x: number; y: number } | null, now: number, still: boolean, text: TextCache, view: View, hasSquad: boolean): void {
        const { camX, camY, scale, width, height, dpr } = view, { radius, holdMs } = PORTAL;
        const inside = tank !== null && portals.some((p) => Math.hypot(tank.x - p.x, tank.y - p.y) <= radius);
        if (!inside) {
            this.outside = tank !== null;
            this.entered = null;
        } else if (this.outside) this.entered ??= now;
        for (const { x, y, to } of portals) {
            const sx = (x - camX) * scale + width / 2, sy = (y - camY) * scale + height / 2, reach = (radius + 60) * scale;
            if (sx < -reach || sx > width + reach || sy < -reach - 40 || sy > height + reach) continue;
            this.arm ??= makeArm();
            ctx.save();
            ctx.setTransform(dpr * scale, 0, 0, dpr * scale, sx * dpr, sy * dpr);
            const disc = (r: number, color: string) => {
                ctx.beginPath();
                ctx.arc(0, 0, r, 0, PI2);
                ctx.fillStyle = color;
                ctx.fill();
            };
            disc(radius + 13, DARK);
            disc(radius, PORTAL_COLOR);
            disc(radius - 16, DARK);
            disc(radius - 28, INNER);
            const turn = still ? 0 : now / 2600;
            for (let i = 0; i < ARMS; i++) {
                ctx.save();
                ctx.rotate(turn + (i * PI2) / ARMS);
                ctx.fillStyle = i % 2 ? PORTAL_COLOR : LIGHT;
                ctx.fill(this.arm);
                ctx.restore();
            }
            disc(46, DARK);
            disc(34, GROUND[NEXT_GROUND[to]].base);
            const waited = this.entered === null || !tank || Math.hypot(tank.x - x, tank.y - y) > radius ? 0 : Math.min(1, (now - this.entered) / holdMs);
            if (waited) {
                ctx.beginPath();
                ctx.arc(0, 0, radius + 34, -Math.PI / 2, -Math.PI / 2 + waited * PI2);
                ctx.strokeStyle = "#ffffff";
                ctx.lineWidth = 14;
                ctx.lineCap = "round";
                ctx.stroke();
            }
            ctx.restore();
            text.drawOutlined(ctx, t(`mode.${to}` as MessageKey), sx, sy - (radius + 62) * scale, Math.max(13, 58 * scale), "#ffffff", "#2a1d4a", .24, "center");
            if (hasSquad && EXPEDITION.solo.includes(to)) text.drawOutlined(ctx, t("portal.leavesSquad"), sx, sy + (radius + 92) * scale, Math.max(12, 42 * scale), "#ffd34d", "#2a1d4a", .24, "center");
        }
    }
}

/** What one sees through a portal: the ground at the entrance of that map. */
const NEXT_GROUND = { fields: "meadow", wastes: "desert", ruins: "relic", citadel: "fort", colosseum: "pit",
    stormheights: "windridge", frozensea: "packice", firstforge: "ashkiln" } as const;
