import { zoneMap } from "../../../shared/src/zoneMap";
import { addLobes, circle, scatter, type WorldRect } from "./groundShapes";
import { WALL } from "./layeredGround";
import type { ZoneId } from "./zoneTheme";

// The bushes over a shortcut (#105). From outside it looks like overgrown wall; around whoever walks in it they turn
// transparent.

interface Crown { readonly x: number; readonly y: number; readonly r: number; readonly path: Path2D; readonly color: string; readonly order: number }

/** How far from the tank the bushes are transparent, and where they are whole again. */
const CLEAR = 620, WHOLE = 1250;
/** The bushes open while the tank comes this close to the shortcut. */
const NEAR = 420;
/** What is left of the bushes right around the tank. */
const VEIL = .16;

const covers = new Map<ZoneId, readonly Crown[]>();

function coverOf(zoneId: ZoneId): readonly Crown[] {
    let crowns = covers.get(zoneId);
    if (crowns) return crowns;
    const { cells, inShortcut } = zoneMap(zoneId), found: Crown[] = [], hidden = cells.filter((c) => c.tile === "=");
    if (hidden.length) {
        const xs = hidden.map((c) => c.x), ys = hidden.map((c) => c.y);
        const box: WorldRect = { l: Math.min(...xs) - 250, t: Math.min(...ys) - 250, r: Math.max(...xs) + 250, b: Math.max(...ys) + 250 };
        scatter(box, 235, 91, 0, (x, y, random) => {
            if (!inShortcut(x, y)) return;
            const r = 250 + 90 * random(0), path = new Path2D();
            addLobes(path, circle(x, y, r - 16, x), 104);
            found.push({ x, y, r, path, color: random(1) < .5 ? WALL.bush.mark : WALL.bush.base, order: random(2) });
        });
        // Row by row they would look like scales
        found.sort((a, b) => a.order - b.order);
    }
    covers.set(zoneId, crowns = found);
    return crowns;
}

export class ShortcutCover {
    private layer: HTMLCanvasElement | null = null;

    /** Draws the bushes in view over everything that stands on the ground. `scale` is backing pixels per unit. */
    public draw(ctx: CanvasRenderingContext2D, zoneId: ZoneId, view: WorldRect, scale: number, tank: { x: number; y: number } | null): void {
        const { l, t, r, b } = view;
        const crowns = coverOf(zoneId).filter((c) => c.x + c.r + 20 > l && c.x - c.r - 20 < r && c.y + c.r + 20 > t && c.y - c.r - 20 < b);
        if (!crowns.length) return;
        const { size, inShortcut, cells } = zoneMap(zoneId);
        let open = 0;
        if (tank && inShortcut(tank.x, tank.y)) open = 1;
        else if (tank) {
            let nearest = Infinity;
            for (const c of cells) if (c.tile === "=") {
                const dx = Math.max(0, Math.abs(tank.x - c.x) - size / 2), dy = Math.max(0, Math.abs(tank.y - c.y) - size / 2);
                nearest = Math.min(nearest, Math.hypot(dx, dy));
            }
            open = Math.max(0, 1 - nearest / NEAR);
        }
        const width = ctx.canvas.width, height = ctx.canvas.height;
        const paint = (to: CanvasRenderingContext2D): void => {
            to.setTransform(scale, 0, 0, scale, -l * scale, -t * scale);
            to.lineJoin = "round";
            to.lineWidth = 12;
            to.strokeStyle = WALL.bush.line;
            for (const { path, color } of crowns) {
                to.fillStyle = color;
                to.fill(path);
                to.stroke(path);
            }
        };
        ctx.save();
        ctx.globalAlpha = 1;
        if (!open || !tank) paint(ctx);
        else {
            const layer = this.layer ??= document.createElement("canvas");
            if (layer.width !== width || layer.height !== height) [layer.width, layer.height] = [width, height];
            const off = layer.getContext("2d")!;
            off.setTransform(1, 0, 0, 1, 0, 0);
            off.globalCompositeOperation = "source-over";
            off.clearRect(0, 0, width, height);
            paint(off);
            const hole = off.createRadialGradient(tank.x, tank.y, CLEAR, tank.x, tank.y, WHOLE);
            hole.addColorStop(0, `rgba(0, 0, 0, ${(1 - VEIL) * open})`);
            hole.addColorStop(1, "rgba(0, 0, 0, 0)");
            off.globalCompositeOperation = "destination-out";
            off.fillStyle = hole;
            off.fillRect(l, t, r - l, b - t);
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.drawImage(layer, 0, 0);
        }
        ctx.restore();
    }
}
