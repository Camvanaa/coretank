import { ColorId } from "../../protocol/constants";
import { canvasEpoch, watchDomCanvas } from "../../render/canvasGuard";
import type { ColorPalette } from "../../render/colors";
import { isBuildInfoRecord, type TankPreviewSource, type TankSpriteCache } from "../../render/geometry";

/** A small canvas that shows one tank preview, drawn with the same sprites as the reference HUD. */
export class TankCanvas {
    public readonly el = document.createElement("canvas");
    private readonly ctx = this.el.getContext("2d")!;
    private key = "";
    private lastSource: TankPreviewSource | null = null;
    private lastArgs:
        | readonly [TankPreviewSource | null, ColorPalette, number, number, number, number, number, boolean, number, number, number]
        | null = null;

    public constructor(private readonly sprites: TankSpriteCache) {
        this.el.setAttribute("aria-hidden", "true");
    }

    /** `zoom` is the preview scale per CSS pixel; `cy` is the vertical anchor in [0, 1]. */
    public draw(
        tank: TankPreviewSource | null,
        palette: ColorPalette,
        size: number,
        dpr: number,
        zoom: number,
        angle: number,
        cy = .5,
        centerCrop = true,
        w = size,
        bodyColorId: number = ColorId.Tank,
        maxRadius = 0
    ): void {
        const idKey = !tank ? "none" : isBuildInfoRecord(tank) ? `b:${tank.buildId}` : `t:${tank.id}`;
        const key = `${idKey}|${bodyColorId}|${palette.version}|${canvasEpoch()}|${size}|${w}|${dpr}|${zoom}|${angle}|${cy}|${centerCrop}|${maxRadius}`;
        if (tank === this.lastSource && key === this.key) return;
        this.lastSource = tank;
        this.key = key;
        this.lastArgs = [tank, palette, size, dpr, zoom, angle, cy, centerCrop, w, bodyColorId, maxRadius];
        watchDomCanvas(this.el, () => {
            if (!this.lastArgs) return;
            this.key = "";
            this.draw(...this.lastArgs);
        });
        const bw = Math.max(1, Math.round(w * dpr)), bh = Math.max(1, Math.round(size * dpr));
        if (this.el.width !== bw) this.el.width = bw;
        if (this.el.height !== bh) this.el.height = bh;
        const ctx = this.ctx;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, bw, bh);
        if (!tank) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const maxFit = centerCrop ? { w: Math.max(1, w - 2), h: Math.max(1, size - 2) } : undefined;
        this.sprites.draw(
            ctx,
            tank,
            palette,
            w / 2,
            size * cy,
            zoom * dpr,
            dpr,
            angle,
            centerCrop,
            bodyColorId,
            maxFit,
            maxRadius > 0 ? maxRadius : undefined
        );
    }
}
