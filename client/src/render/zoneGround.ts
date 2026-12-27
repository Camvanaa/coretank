import { checkpointRadius } from "../../../shared/src/expedition";
import { layoutOf, zoneMap } from "../../../shared/src/zoneMap";
import { isSoloZone } from "../hud/colosseum";
import { CHECKPOINT_COLOR_LOCKED, CHECKPOINT_COLOR_OPEN, checkpointVisualState } from "../hud/waypoints";
import { CellLayer, type CellView } from "./cellLayer";
import type { WorldRect } from "./groundShapes";
import { landmarksRevision } from "./landmarks";
import { paintLayeredGround } from "./layeredGround";
import type { ZoneTheme } from "./zoneTheme";

const PI2 = Math.PI * 2;

function touches(a: WorldRect, l: number, t: number, r: number, b: number): boolean {
    return a.l < r && a.r > l && a.t < b && a.b > t;
}

/** Checkpoints: a ring of stones around a flag, all flat. */
function paintCampSigns(
    ctx: CanvasRenderingContext2D,
    theme: ZoneTheme,
    activeCheckpoint: number,
    open: readonly number[] | undefined,
    area: WorldRect
): void {
    const solo = isSoloZone(theme.id);
    zoneMap(theme.id).checkpoints.forEach(({ x, y }, i) => {
        const reach = checkpointRadius + 60;
        if (!touches(area, x - reach, y - reach, x + reach, y + reach)) return;
        const st = checkpointVisualState(i, { checkpoint: activeCheckpoint, open }, solo);
        const locked = st === "locked";
        const main = solo ? "#3ddc84" : locked ? CHECKPOINT_COLOR_LOCKED : CHECKPOINT_COLOR_OPEN;
        const dark = solo ? "#1f8a4f" : locked ? "#616770" : "#009e4d";

        ctx.beginPath();
        ctx.arc(x, y, checkpointRadius, 0, PI2);
        ctx.fillStyle = locked ? "#c4c8ce" : "#a9d58c";
        ctx.fill();
        ctx.strokeStyle = dark;
        ctx.lineWidth = 26;
        ctx.stroke();
        ctx.strokeStyle = main;
        ctx.lineWidth = 13;
        ctx.stroke();

        if (st === "current") {
            ctx.beginPath();
            ctx.arc(x, y, checkpointRadius + 22, 0, PI2);
            ctx.strokeStyle = "#181d24";
            ctx.lineWidth = 16;
            ctx.stroke();
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 8;
            ctx.stroke();
        }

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
 * The static ground of an Expedition zone (ground, water, checkpoints, walls), painted once per 500-unit map cell at the
 * exact backing scale and then copied 1:1, which costs about 1 ms per frame without a GPU.
 */
export class ZoneGroundLayer {
    private readonly cells = new CellLayer(false);
    private theme: ZoneTheme | null = null;
    private landmarksRev = -1;
    private layout = -1;

    /** Transform of the last drawn frame, so moving parts can line up with the pixel-snapped ground. */
    public get transform(): CellLayer["transform"] { return this.cells.transform; }

    public get isRecovering(): boolean { return this.cells.isRecovering; }

    public draw(
        ctx: CanvasRenderingContext2D,
        theme: ZoneTheme,
        view: CellView,
        activeCheckpoint: number,
        open?: readonly number[]
    ): void {
        const rev = landmarksRevision();
        const layout = layoutOf(theme.id);
        if (this.theme !== theme || this.landmarksRev !== rev || this.layout !== layout) {
            this.cells.clear();
            this.theme = theme;
            this.landmarksRev = rev;
            this.layout = layout;
        }
        const { size, width, height } = zoneMap(theme.id);
        this.cells.draw(ctx, view, {
            cellSize: size,
            halfW: width / 2,
            halfH: height / 2,
            state: (col, row) => checkpointCellState(theme, col, row, activeCheckpoint, open),
            paint: (cellCtx, { area, scale, x0, y0 }) => {
                cellCtx.setTransform(scale, 0, 0, scale, -x0, -y0);
                paintLayeredGround(cellCtx, theme.id, area, () => paintCampSigns(cellCtx, theme, activeCheckpoint, open, area));
            },
        });
    }
}

/** Per-cell checkpoint state (0 none, 1 locked, 2 open, 3 current) so only cells whose state changes repaint. */
function checkpointCellState(
    theme: ZoneTheme,
    col: number,
    row: number,
    active: number,
    open?: readonly number[]
): number {
    if (isSoloZone(theme.id)) return 0;
    const cps = zoneMap(theme.id).checkpoints;
    for (let i = 0; i < cps.length; i++) {
        const cp = cps[i];
        if (cp.col === col && cp.row === row) {
            const st = checkpointVisualState(i, { checkpoint: active, open }, false);
            return st === "current" ? 3 : st === "open" ? 2 : 1;
        }
    }
    return 0;
}
