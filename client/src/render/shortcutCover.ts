import { zoneMap } from "../../../shared/src/zoneMap";
import { CellLayer } from "./cellLayer";
import { GROUND, type Cover } from "./groundLooks";
import { addBlade, addCurve, addEllipse, addLine, addLobes, addLoop, circle, scatter, type WorldRect } from "./groundShapes";
import { WALL } from "./wallLooks";
import type { ZoneId } from "./zoneTheme";

// What grows over a shortcut (#105): bushes, dry scrub or reeds, by the ground it starts from. From outside it looks like
// overgrown wall; around whoever walks in it the plants turn transparent.

/** A round plant: its outline, and what is drawn inside, as filled shapes or lines. */
interface Plant {
    readonly path: Path2D;
    readonly color: string;
    readonly line: string;
    readonly details: readonly { readonly path: Path2D; readonly color: string; readonly width?: number }[];
    /** How far it goes from its middle. */
    readonly reach: number;
}
interface Crown extends Plant { readonly x: number; readonly y: number; readonly order: number }

/** How far from the tank the plants are transparent, and where they are whole again. */
const CLEAR = 620, WHOLE = 1250;
/** They open while the tank comes this close to the shortcut. */
const NEAR = 420;
/** What is left of them right around the tank. */
const VEIL = .16;
const PI2 = Math.PI * 2;

/** Each of them hides everything within `r` of its middle. */
const PLANTS: Readonly<Record<Cover, (x: number, y: number, r: number, random: (n: number) => number) => Plant>> = {
    bushes(x, y, r, random) {
        const path = new Path2D(), [base, mark] = WALL.bush.plants!;
        addLobes(path, circle(x, y, r, x), 104);
        return { path, color: random(1) < .5 ? mark : base, line: WALL.bush.line, details: [], reach: r + 16 };
    },
    // Tumbleweed: a ball of dry twigs, some of which stick out
    scrub(x, y, r, random) {
        const path = new Path2D(), dark = new Path2D(), light = new Path2D(), loose = new Path2D(), turn = random(3) * PI2;
        const spot = (a: number, d: number): [number, number] => [x + r * d * Math.cos(a), y + r * d * Math.sin(a)];
        addLoop(path, Array.from({ length: 26 }, (_, i) => {
            const [px, py] = spot(turn + i * PI2 / 26, i % 2 ? 1.02 : 1.1 + .07 * random(4 + i));
            return { x: px, y: py };
        }));
        for (let k = 0; k < 13; k++) {
            const a = turn + (k + random(31 + k)) * PI2 / 13, b = a + 1.7 + 1.1 * random(45 + k), d = .1 + .5 * random(59 + k);
            addCurve(k % 3 ? dark : light, [spot(a, .94), spot(a + .5, .35 + d), spot((a + b) / 2, d), spot(b - .5, .35 + d), spot(b, .94)]);
        }
        for (let k = 0; k < 11; k++) {
            const a = turn + (k + .8 * random(73 + k)) * PI2 / 11, out = 1.2 + .16 * random(85 + k), side = random(97 + k) < .5 ? -1 : 1;
            addCurve(loose, [spot(a, .9), spot(a + .05 * side, 1.08), spot(a + .13 * side, out)]);
            addLine(loose, [spot(a + .045 * side, 1.09), spot(a - .06 * side, out - .02)]);
        }
        return {
            path, color: random(1) < .5 ? "#9d8049" : "#927642", line: "#5f4b28", reach: r * 1.4,
            details: [{ path: loose, color: "#5f4b28", width: 10 }, { path: dark, color: "#765d33", width: 12 }, { path: light, color: "#b99b61", width: 12 }],
        };
    },
    // Reeds that bend over from the middle
    reeds(x, y, r, random) {
        const path = new Path2D(), blades = new Path2D(), heads = new Path2D(), n = 21, turn = random(3) * PI2;
        const tips = Array.from({ length: n }, (_, k) => ({ a: turn + (k + .5 * random(4 + k)) * PI2 / n, d: r * (1.16 + .42 * random(26 + k) ** 1.4) }));
        tips.forEach(({ a, d }, k) => {
            const next = tips[(k + 1) % n], gap = a + ((next.a - a + PI2) % PI2) * .5;
            const at = (angle: number, away: number): [number, number] => [x + away * Math.cos(angle), y + away * Math.sin(angle)];
            if (k) path.quadraticCurveTo(...at(a - .05, r * 1.05), ...at(a, d));
            else path.moveTo(...at(a, d));
            path.quadraticCurveTo(...at(a + .07, r * 1.05), ...at(gap, r * .98));
            if (k % 2 === 0) addBlade(blades, ...at(a, r * .12), a, d * .8 - r * .12, r * .05, r * .16 * (random(48 + k) - .5));
            if (k % 5 === 0) addEllipse(heads, ...at(a, d * .86), r * .15, r * .05, a);
        });
        path.closePath();
        return {
            path, color: random(1) < .5 ? "#5e6c33" : "#67763a", line: "#39431e", reach: r * 1.65,
            details: [{ path: blades, color: "#86964a" }, { path: heads, color: "#7b5b35" }],
        };
    },
};

function paintCrowns(ctx: CanvasRenderingContext2D, crowns: readonly Crown[]): void {
    ctx.lineJoin = ctx.lineCap = "round";
    for (const { path, color, line, details } of crowns) {
        ctx.fillStyle = color;
        ctx.fill(path);
        ctx.strokeStyle = line;
        ctx.lineWidth = 12;
        ctx.stroke(path);
        for (const detail of details) {
            if (detail.width) {
                ctx.strokeStyle = detail.color;
                ctx.lineWidth = detail.width;
                ctx.stroke(detail.path);
            } else {
                ctx.fillStyle = detail.color;
                ctx.fill(detail.path);
            }
        }
    }
}
const touching = (crowns: readonly Crown[], { l, t, r, b }: WorldRect): readonly Crown[] =>
    crowns.filter((c) => c.x + c.reach + 20 > l && c.x - c.reach - 20 < r && c.y + c.reach + 20 > t && c.y - c.reach - 20 < b);

const covers = new Map<ZoneId, readonly Crown[]>();

function coverOf(zoneId: ZoneId): readonly Crown[] {
    let crowns = covers.get(zoneId);
    if (crowns) return crowns;
    const { cells, at, inShortcut } = zoneMap(zoneId), found: Crown[] = [], hidden = cells.filter((c) => c.tile === "=");
    if (hidden.length) {
        const xs = hidden.map((c) => c.x), ys = hidden.map((c) => c.y);
        const box: WorldRect = { l: Math.min(...xs) - 250, t: Math.min(...ys) - 250, r: Math.max(...xs) + 250, b: Math.max(...ys) + 250 };
        scatter(box, 235, 91, 0, (x, y, random) => {
            if (!inShortcut(x, y)) return;
            const { cover } = GROUND[at(x, y)!.area!.biome];
            found.push({ x, y, ...PLANTS[cover](x, y, 234 + 90 * random(0), random), order: random(2) });
        });
        // Row by row they would look like scales
        found.sort((a, b) => a.order - b.order);
    }
    covers.set(zoneId, crowns = found);
    return crowns;
}

export class ShortcutCover {
    private layer: HTMLCanvasElement | null = null;
    private cells: CellLayer | null = null;
    private zoneId: ZoneId | null = null;

    /**
     * Draws the plants in view over everything that stands on the ground. `scale` is backing pixels per unit, `targetScale`
     * the same once the zoom has settled.
     */
    public draw(ctx: CanvasRenderingContext2D, zoneId: ZoneId, view: WorldRect, scale: number, targetScale: number, tank: { x: number; y: number } | null): void {
        const { l, t, r, b } = view;
        const all = coverOf(zoneId), crowns = touching(all, view);
        // Nothing is kept of them while they are out of sight
        if (this.zoneId !== zoneId || !crowns.length) this.cells = null;
        this.zoneId = zoneId;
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
            // Plain bushes are drawn as quickly as copied; anything finer is painted once per map cell
            if (crowns.every(({ details }) => !details.length)) {
                to.setTransform(scale, 0, 0, scale, -l * scale, -t * scale);
                paintCrowns(to, crowns);
                return;
            }
            const { width: mapWidth, height: mapHeight } = zoneMap(zoneId), halfW = mapWidth / 2, halfH = mapHeight / 2;
            (this.cells ??= new CellLayer(true)).draw(to, { camX: (l + r) / 2, camY: (t + b) / 2, width, height, scale, targetScale }, {
                cellSize: size, halfW, halfH,
                shows: (col, row) => touching(all, { l: col * size - halfW, t: row * size - halfH, r: (col + 1) * size - halfW, b: (row + 1) * size - halfH }).length > 0,
                state: () => 0,
                paint(cellCtx, { area, scale: cellScale, x0, y0, width: w, height: h }) {
                    cellCtx.clearRect(0, 0, w, h);
                    cellCtx.setTransform(cellScale, 0, 0, cellScale, -x0, -y0);
                    paintCrowns(cellCtx, touching(all, area));
                },
            });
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
            off.setTransform(scale, 0, 0, scale, -l * scale, -t * scale);
            off.globalCompositeOperation = "destination-out";
            off.fillStyle = hole;
            off.fillRect(l, t, r - l, b - t);
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.drawImage(layer, 0, 0);
        }
        ctx.restore();
    }
}
