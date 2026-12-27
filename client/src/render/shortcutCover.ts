import type { WorldRect } from "./groundShapes";
import type { ZoneId } from "./zoneTheme";

export interface ShortcutCoverImpl {
    draw(
        ctx: CanvasRenderingContext2D,
        zoneId: ZoneId,
        view: WorldRect,
        scale: number,
        targetScale: number,
        tank: { x: number; y: number } | null
    ): void;
}

let makeCover: (() => ShortcutCoverImpl) | null = null;

/** Registers the shortcut canopy renderer once `zones.<hash>.js` has loaded. */
export function registerShortcutCover(factory: () => ShortcutCoverImpl): void {
    makeCover = factory;
}

/** Clears the registered shortcut cover factory (for isolated unit tests). */
export function clearShortcutCoverForTest(): void {
    makeCover = null;
}

/**
 * Facade in `app.<hash>.js`: a clean no-op until `zones.<hash>.js` finishes loading,
 * after which shortcut canopies render immediately on the next frame.
 */
export class ShortcutCover {
    private impl: ShortcutCoverImpl | null = null;

    public draw(
        ctx: CanvasRenderingContext2D,
        zoneId: ZoneId,
        view: WorldRect,
        scale: number,
        targetScale: number,
        tank: { x: number; y: number } | null
    ): void {
        if (!this.impl && makeCover) this.impl = makeCover();
        this.impl?.draw(ctx, zoneId, view, scale, targetScale, tank);
    }
}
