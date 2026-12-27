import { canvasEpoch, createTrackedCanvas, releaseCanvasBacking } from "./canvasGuard";
import type { WorldRect } from "./groundShapes";

/** Relative zoom error below which cells are copied 1:1 (under half a pixel at the edge of a 4K view). */
const SETTLED_TOLERANCE = 0.0002;
/** Pixels repainted per frame (at least one cell) after the zoom changed; until its turn a cell is drawn scaled. */
const REBAKE_PIXELS = 120_000;
const POOL_LIMIT = 48;

interface Cell {
    readonly canvas: HTMLCanvasElement;
    readonly ctx: CanvasRenderingContext2D;
    col: number;
    row: number;
    /** Backing pixels per world unit this cell was painted for. */
    scale: number;
    state: number;
}

export interface CellView {
    readonly camX: number;
    readonly camY: number;
    /** Backing-store size in pixels. */
    readonly width: number;
    readonly height: number;
    /** Current backing pixels per world unit. */
    readonly scale: number;
    /** Backing pixels per world unit once the zoom animation has finished. */
    readonly targetScale: number;
}

/** One map cell to paint: its place on the map and in pixels, which is where the painter has to put the origin of its canvas. */
export interface CellArea {
    readonly col: number;
    readonly row: number;
    readonly area: WorldRect;
    readonly scale: number;
    readonly x0: number;
    readonly y0: number;
    readonly width: number;
    readonly height: number;
}

export interface CellPainter {
    readonly cellSize: number;
    readonly halfW: number;
    readonly halfH: number;
    /** Cells without anything to show are left out. */
    shows?(col: number, row: number): boolean;
    /** Stands for what may change in a cell, which is painted again when this does. */
    state(col: number, row: number): number;
    /** The canvas still holds what was painted there before. */
    paint(ctx: CanvasRenderingContext2D, cell: CellArea): void;
}

function cellKey(col: number, row: number): number {
    return (row + 1024) * 4096 + col + 1024;
}

/** Something that does not move, painted once per map cell at the exact backing scale and then copied 1:1. */
export class CellLayer {
    /** Transform of the last drawn frame, so moving parts can line up with the pixel-snapped cells. */
    public readonly transform = { scale: 1, x: 0, y: 0 };

    private readonly cells = new Map<number, Cell>();
    private readonly pool: Cell[] = [];
    private epoch = -1;
    private recovering = false;

    /** `alpha`: cells do not cover all of the ground below them. */
    public constructor(private readonly alpha: boolean) {}

    public get isRecovering(): boolean {
        return this.recovering;
    }

    public clear(): void {
        for (const cell of this.cells.values()) this.release(cell);
        this.cells.clear();
    }

    /** Discards every cached cell and pooled canvas, releasing their backing stores (used on context loss). */
    public discardAll(): void {
        for (const cell of this.cells.values()) releaseCanvasBacking(cell.canvas);
        this.cells.clear();
        for (const cell of this.pool) releaseCanvasBacking(cell.canvas);
        this.pool.length = 0;
    }

    public draw(ctx: CanvasRenderingContext2D, view: CellView, painter: CellPainter): void {
        const curEpoch = canvasEpoch();
        if (this.epoch === -1) {
            this.epoch = curEpoch;
        } else if (this.epoch !== curEpoch) {
            this.discardAll();
            this.epoch = curEpoch;
            this.recovering = true;
        }

        const { cellSize, halfW, halfH } = painter;
        const { camX, camY, width, height, targetScale } = view;
        const settled = Math.abs(view.scale / targetScale - 1) <= SETTLED_TOLERANCE;
        const scale = settled ? targetScale : view.scale;
        const ox = Math.round(width * 0.5 - camX * scale);
        const oy = Math.round(height * 0.5 - camY * scale);
        this.transform.scale = scale;
        this.transform.x = ox;
        this.transform.y = oy;

        const edgeX = (col: number) => Math.round((col * cellSize - halfW) * scale) + ox;
        const edgeY = (row: number) => Math.round((row * cellSize - halfH) * scale) + oy;
        // One extra pixel each way: snapped cell edges can sit up to a pixel beside the exact ones
        const colMin = Math.floor(((-1 - ox) / scale + halfW) / cellSize);
        const colMax = Math.floor(((width + 1 - ox) / scale + halfW) / cellSize);
        const rowMin = Math.floor(((-1 - oy) / scale + halfH) / cellSize);
        const rowMax = Math.floor(((height + 1 - oy) / scale + halfH) / cellSize);

        let painted = 0;
        let skippedRecovery = 0;
        const cellPixels = Math.max(1, (cellSize * targetScale) ** 2);
        let rebakes = Math.max(1, Math.floor(REBAKE_PIXELS / cellPixels));
        const recoveryLimit = this.recovering ? Math.max(2, Math.floor(REBAKE_PIXELS / cellPixels)) : Infinity;

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        for (let row = rowMin; row <= rowMax; row++) {
            const y = edgeY(row);
            const h = edgeY(row + 1) - y;
            for (let col = colMin; col <= colMax; col++) {
                if (painter.shows?.(col, row) === false) continue;
                let cell = this.cells.get(cellKey(col, row));
                if (!cell) {
                    if (painted >= recoveryLimit) {
                        skippedRecovery++;
                        continue;
                    }
                    cell = this.paint(painter, col, row, targetScale);
                    painted++;
                } else if (cell.state !== painter.state(col, row)) {
                    cell = this.paint(painter, col, row, targetScale);
                    painted++;
                } else if (cell.scale !== targetScale && rebakes > 0) {
                    cell = this.paint(painter, col, row, targetScale);
                    painted++;
                    rebakes--;
                }
                const x = edgeX(col);
                if (cell.scale === scale) {
                    ctx.drawImage(cell.canvas, x, y);
                } else {
                    ctx.imageSmoothingEnabled = true;
                    ctx.drawImage(cell.canvas, x, y, edgeX(col + 1) - x, h);
                }
            }
        }

        if (this.recovering && skippedRecovery === 0) {
            this.recovering = false;
        }

        // Prepare the ring just outside the view one cell at a time, so a new row or column never arrives all at once
        if (painted === 0 && !this.recovering) this.prefetch(painter, colMin - 1, colMax + 1, rowMin - 1, rowMax + 1, targetScale);
        for (const [key, cell] of this.cells) {
            if (cell.col < colMin - 2 || cell.col > colMax + 2 || cell.row < rowMin - 2 || cell.row > rowMax + 2) {
                this.cells.delete(key);
                this.release(cell);
            }
        }
    }

    private prefetch(painter: CellPainter, colMin: number, colMax: number, rowMin: number, rowMax: number, scale: number): void {
        for (let row = rowMin; row <= rowMax; row++) {
            const step = row === rowMin || row === rowMax ? 1 : colMax - colMin;
            for (let col = colMin; col <= colMax; col += step) {
                if (painter.shows?.(col, row) !== false && this.cells.get(cellKey(col, row))?.scale !== scale) {
                    this.paint(painter, col, row, scale);
                    return;
                }
            }
        }
    }

    private release(cell: Cell): void {
        if (this.pool.length < POOL_LIMIT) this.pool.push(cell);
        else releaseCanvasBacking(cell.canvas);
    }

    private paint(painter: CellPainter, col: number, row: number, scale: number): Cell {
        const { cellSize, halfW, halfH } = painter;
        const l = col * cellSize - halfW;
        const t = row * cellSize - halfH;
        const x0 = Math.round(l * scale);
        const y0 = Math.round(t * scale);
        const width = Math.max(1, Math.round(((col + 1) * cellSize - halfW) * scale) - x0);
        const height = Math.max(1, Math.round(((row + 1) * cellSize - halfH) * scale) - y0);

        const key = cellKey(col, row);
        let cell = this.cells.get(key) ?? this.pool.pop();
        if (!cell) {
            const canvas = createTrackedCanvas();
            cell = { canvas, ctx: canvas.getContext("2d", { alpha: this.alpha })!, col, row, scale, state: 0 };
        }
        cell.col = col;
        cell.row = row;
        cell.scale = scale;
        cell.state = painter.state(col, row);
        this.cells.set(key, cell);
        const { canvas, ctx } = cell;
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        painter.paint(ctx, { col, row, area: { l, t, r: l + cellSize, b: t + cellSize }, scale, x0, y0, width, height });
        return cell;
    }
}
