import { checkpointRadius } from "../../../shared/src/expedition";
import { zoneMap } from "../../../shared/src/zoneMap";
import { CellLayer, type CellArea, type CellView } from "./cellLayer";
import type { WorldRect } from "./groundShapes";
import { paintLayeredGround } from "./layeredGround";
import type { ZoneTheme } from "./zoneTheme";
import { paintZoneCellFloor, paintZoneCellWalls, type ZoneTileSet } from "./zoneTiles";

const PI2 = Math.PI * 2;
const GRID_STEP = 50;
function touches(a: WorldRect, l: number, t: number, r: number, b: number): boolean {
    return a.l < r && a.r > l && a.t < b && a.b > t;
}

/** Boss arena and checkpoints of a zone with Factory tiles, in world units. Only parts touching `area` are drawn. */
export function paintZoneMarkings(
    ctx: CanvasRenderingContext2D,
    theme: ZoneTheme,
    tileSet: ZoneTileSet,
    activeCheckpoint: number,
    area: WorldRect
): void {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    paintFactoryMarkings(ctx, theme, tileSet, area);
    paintCheckpoints(ctx, theme, activeCheckpoint, area);
}

/** The circle in which the Boss fights and the sign in its middle, light enough to keep the fight readable. */
function paintBossEmblem(ctx: CanvasRenderingContext2D, theme: ZoneTheme): void {
    const { x: bx, y: by, radius: br } = zoneMap(theme.id).boss;
    ctx.fillStyle = "rgba(241, 78, 84, 0.035)";
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, PI2);
    ctx.fill();

    ctx.strokeStyle = "rgba(241, 78, 84, 0.36)";
    ctx.lineWidth = 18;
    ctx.setLineDash([70, 44]);
    ctx.beginPath();
    ctx.arc(bx, by, br - 40, 0, PI2);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(241, 78, 84, 0.18)";
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.arc(bx, by, 440, 0, PI2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bx - 520, by);
    ctx.lineTo(bx + 520, by);
    ctx.moveTo(bx, by - 520);
    ctx.lineTo(bx, by + 520);
    ctx.stroke();

    // Subtle diamond boss crest at arena center
    ctx.beginPath();
    ctx.moveTo(bx, by - 140);
    ctx.lineTo(bx + 140, by);
    ctx.lineTo(bx, by + 140);
    ctx.lineTo(bx - 140, by);
    ctx.closePath();
    ctx.fillStyle = "rgba(241, 78, 84, 0.10)";
    ctx.fill();
    ctx.strokeStyle = "rgba(241, 78, 84, 0.34)";
    ctx.lineWidth = 10;
    ctx.stroke();
}

/** Boss hall, exit gate and entrance building of a zone with Factory tiles. */
function paintFactoryMarkings(ctx: CanvasRenderingContext2D, theme: ZoneTheme, tileSet: ZoneTileSet, area: WorldRect): void {
    const { hall } = tileSet.grid;
    const hx = hall.x - hall.w;
    const hy = hall.y - hall.h;
    const hw = hall.w * 2;
    const hh = hall.h * 2;

    // 1. Boss hall floor tint, dashed danger perimeter and arena emblem
    if (touches(area, hx, hy, hx + hw, hy + hh)) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(hx, hy, hw, hh, 90);
        ctx.fillStyle = theme.bossFloor;
        ctx.fill();
        ctx.clip();

        paintBossEmblem(ctx, theme);
        ctx.restore();

        // Crisp hall outer frame
        ctx.beginPath();
        ctx.roundRect(hx + 10, hy + 10, hw - 20, hh - 20, 80);
        ctx.strokeStyle = "rgba(241, 78, 84, 0.34)";
        ctx.lineWidth = 16;
        ctx.stroke();
    }

    // 2. Exit blast gate with its caution line across the hall doorway
    if (tileSet.exitRight) {
        const { bossGate } = tileSet.grid;
        const half = 270;
        if (
            touches(
                area,
                bossGate.x - half,
                Math.min(bossGate.topY, bossGate.y - half),
                bossGate.x + half,
                Math.max(bossGate.bottomY, bossGate.y + half)
            )
        ) {
            ctx.save();
            ctx.strokeStyle = "rgba(38, 42, 48, 0.72)";
            ctx.lineWidth = 26;
            ctx.beginPath();
            ctx.moveTo(bossGate.x, bossGate.topY + 24);
            ctx.lineTo(bossGate.x, bossGate.bottomY - 24);
            ctx.stroke();
            ctx.strokeStyle = "rgba(245, 238, 34, 0.78)";
            ctx.lineWidth = 12;
            ctx.setLineDash([48, 38]);
            ctx.beginPath();
            ctx.moveTo(bossGate.x, bossGate.topY + 34);
            ctx.lineTo(bossGate.x, bossGate.bottomY - 34);
            ctx.stroke();
            ctx.restore();
            ctx.drawImage(tileSet.exitRight, bossGate.x - half, bossGate.y - half, half * 2, half * 2);
        }
    }

    // 3. Factory entrance building above the spawn
    if (tileSet.entrance) {
        const { x, y, size: es } = tileSet.grid.entrance;
        if (touches(area, x - es * 0.5, y - es * 0.5, x + es * 0.5, y + es * 0.5)) {
            ctx.drawImage(tileSet.entrance, x - es * 0.5, y - es * 0.5, es, es);
        }
    }
}

/** Glowing rings with crisp vector flags, clearly distinguishing active vs inactive. */
function paintCheckpoints(ctx: CanvasRenderingContext2D, theme: ZoneTheme, activeCheckpoint: number, area: WorldRect): void {
    zoneMap(theme.id).checkpoints.forEach(({ x, y }, i) => {
        const glow = checkpointRadius * 1.18;
        if (!touches(area, x - glow, y - glow, x + glow, y + glow)) return;
        const active = i === activeCheckpoint;
        const mainColor = active ? "#00e16e" : "#00b2e1";
        const darkColor = active ? "#008742" : "#006c8a";

        const grad = ctx.createRadialGradient(x, y, checkpointRadius * 0.25, x, y, glow);
        grad.addColorStop(0, active ? "rgba(0, 225, 110, 0.28)" : "rgba(0, 178, 225, 0.18)");
        grad.addColorStop(0.8, active ? "rgba(0, 225, 110, 0.12)" : "rgba(0, 178, 225, 0.07)");
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, glow, 0, PI2);
        ctx.fill();

        // Crisp ring border
        ctx.beginPath();
        ctx.arc(x, y, checkpointRadius, 0, PI2);
        ctx.strokeStyle = darkColor;
        ctx.lineWidth = 18;
        ctx.stroke();
        ctx.strokeStyle = mainColor;
        ctx.lineWidth = 10;
        ctx.stroke();

        // Inner dashed guide circle
        ctx.save();
        ctx.setLineDash([28, 20]);
        ctx.beginPath();
        ctx.arc(x, y, checkpointRadius - 24, 0, PI2);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.58)";
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.restore();

        // Vector flag marker anchored on the upper-right rim so it stays visible even when a player stands at center
        const poleX = x + 64;
        const poleTop = y - 134;
        const poleBot = y - 34;

        // Pedestal disc
        ctx.beginPath();
        ctx.ellipse(poleX, poleBot + 4, 24, 10, 0, 0, PI2);
        ctx.fillStyle = "rgba(20, 26, 32, 0.34)";
        ctx.fill();

        // Pennant flag
        ctx.beginPath();
        ctx.moveTo(poleX + 4, poleTop + 4);
        ctx.lineTo(poleX + 74, poleTop + 24);
        ctx.lineTo(poleX + 4, poleTop + 48);
        ctx.closePath();
        ctx.fillStyle = active ? "#00e16e" : "#ffffff";
        ctx.fill();
        ctx.strokeStyle = darkColor;
        ctx.lineWidth = 8;
        ctx.stroke();

        // Flag pole
        ctx.beginPath();
        ctx.moveTo(poleX, poleTop);
        ctx.lineTo(poleX, poleBot);
        ctx.strokeStyle = "#263038";
        ctx.lineWidth = 14;
        ctx.stroke();
        ctx.strokeStyle = "#f2f6fa";
        ctx.lineWidth = 7;
        ctx.stroke();
    });
}

/** Checkpoints of a zone with natural ground: a ring of stones around a flag, all flat. */
function paintCampSigns(ctx: CanvasRenderingContext2D, theme: ZoneTheme, activeCheckpoint: number, area: WorldRect): void {
    zoneMap(theme.id).checkpoints.forEach(({ x, y }, i) => {
        const reach = checkpointRadius + 60;
        if (!touches(area, x - reach, y - reach, x + reach, y + reach)) return;
        const active = i === activeCheckpoint;
        const main = active ? "#3ddc84" : "#4cb8e0";
        const dark = active ? "#1f8a4f" : "#2a7596";

        ctx.beginPath();
        ctx.arc(x, y, checkpointRadius, 0, PI2);
        ctx.fillStyle = active ? "#a9d58c" : "#b9d3cf";
        ctx.fill();
        ctx.strokeStyle = dark;
        ctx.lineWidth = 26;
        ctx.stroke();
        ctx.strokeStyle = main;
        ctx.lineWidth = 13;
        ctx.stroke();

        // Beside the middle, so that it stays visible while a tank stands there
        const poleX = x + 62;
        const poleTop = y - 132;
        ctx.beginPath();
        ctx.moveTo(poleX, poleTop + 4);
        ctx.lineTo(poleX + 88, poleTop + 32);
        ctx.lineTo(poleX, poleTop + 62);
        ctx.closePath();
        ctx.fillStyle = main;
        ctx.fill();
        ctx.strokeStyle = dark;
        ctx.lineWidth = 12;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(poleX, poleTop);
        ctx.lineTo(poleX, y - 24);
        ctx.strokeStyle = "#6f4a29";
        ctx.lineWidth = 20;
        ctx.stroke();
        ctx.strokeStyle = "#b98a50";
        ctx.lineWidth = 8;
        ctx.stroke();
    });
}

/**
 * The static ground of an Expedition zone (floor, grid, markings, walls), painted once per 500-unit map cell at the
 * exact backing scale and then copied 1:1. Rescaling the Factory tiles and blending the grid over them every frame
 * costs about 15 ms of rasterising without a GPU; copying the finished cells costs about 1 ms.
 */
export class ZoneGroundLayer {
    private readonly cells = new CellLayer(false);
    private theme: ZoneTheme | null = null;
    private tileSet: ZoneTileSet | null = null;
    private showGrid = true;

    /** Transform of the last drawn frame, so moving parts can line up with the pixel-snapped ground. */
    public get transform(): CellLayer["transform"] { return this.cells.transform; }

    public draw(
        ctx: CanvasRenderingContext2D,
        theme: ZoneTheme,
        tileSet: ZoneTileSet | null,
        view: CellView,
        showGrid: boolean,
        activeCheckpoint: number
    ): void {
        if (this.theme !== theme || this.tileSet !== tileSet || this.showGrid !== showGrid) {
            this.cells.clear();
            this.theme = theme;
            this.tileSet = tileSet;
            this.showGrid = showGrid;
        }
        const { size, width, height } = zoneMap(theme.id);
        this.cells.draw(ctx, view, {
            cellSize: size,
            halfW: width / 2,
            halfH: height / 2,
            state: (col, row) => checkpointIn(theme, col, row, activeCheckpoint),
            paint: (cellCtx, cell) => this.paint(cellCtx, theme, tileSet, cell, activeCheckpoint),
        });
    }

    private paint(ctx: CanvasRenderingContext2D, theme: ZoneTheme, tileSet: ZoneTileSet | null, cell: CellArea, activeCheckpoint: number): void {
        const { col, row, area, scale, x0, y0, width, height } = cell;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        if (!tileSet) {
            ctx.setTransform(scale, 0, 0, scale, -x0, -y0);
            paintLayeredGround(ctx, theme.id, area, () => paintCampSigns(ctx, theme, activeCheckpoint, area));
            return;
        }
        ctx.fillStyle = theme.ground;
        ctx.fillRect(0, 0, width, height);
        if (paintZoneCellFloor(ctx, tileSet, col, row, width, height)) {
            if (this.showGrid) {
                // One-pixel lines carrying the weight of diep's grid tile (its line is .5 + .5 / scale tile pixels wide)
                ctx.globalAlpha = Math.min(1, theme.gridAlpha * scale) * Math.min(1, 0.5 + 0.5 * scale);
                ctx.fillStyle = theme.gridColor;
                for (let d = 0; d < area.r - area.l; d += GRID_STEP) {
                    ctx.fillRect(Math.round((area.l + d) * scale) - x0, 0, 1, height);
                    ctx.fillRect(0, Math.round((area.t + d) * scale) - y0, width, 1);
                }
                ctx.globalAlpha = 1;
            }
            ctx.setTransform(scale, 0, 0, scale, -x0, -y0);
            paintZoneMarkings(ctx, theme, tileSet, activeCheckpoint, area);
            ctx.setTransform(1, 0, 0, 1, 0, 0);
        }
        paintZoneCellWalls(ctx, tileSet, col, row, scale, x0, y0);
    }
}

/** The active checkpoint if this cell shows it, else -1, so activating one repaints only the cells that change. */
function checkpointIn(theme: ZoneTheme, col: number, row: number, active: number): number {
    const cp = active >= 0 ? zoneMap(theme.id).checkpoints[active] : undefined;
    return cp?.col === col && cp.row === row ? active : -1;
}
