import { watchDomCanvas } from "../../render/canvasGuard";

const waiting = new WeakMap<Element, (size: number) => void>();

/** Made with the first picture, as Node tests load this module without a browser. */
let sight: IntersectionObserver | undefined;

function drawSeen(entries: IntersectionObserverEntry[], observer: IntersectionObserver): void {
    for (const { isIntersecting, target } of entries) {
        const draw = isIntersecting && waiting.get(target);
        if (!draw) continue;
        observer.unobserve(target);
        waiting.delete(target);
        // The size it is laid out with, even while it is still popping up; in steps, so that cells which differ by a pixel
        // share one cached picture
        const size = Math.max(24, Math.ceil((target as HTMLElement).offsetWidth / 8) * 8);
        const canvas = target as HTMLCanvasElement;
        watchDomCanvas(canvas, () => draw(size));
        draw(size);
    }
}

/** Calls `draw` with the size of the picture in CSS pixels when it first comes into view: a wall of 200 opens at once. */
export function drawWhenSeen(canvas: HTMLCanvasElement, draw: (size: number) => void): void {
    waiting.set(canvas, draw);
    (sight ??= new IntersectionObserver(drawSeen)).observe(canvas);
}
