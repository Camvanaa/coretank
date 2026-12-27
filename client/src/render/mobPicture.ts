import { EXPEDITION, type Species } from "../../../shared/src/catalog/expedition";
import { canvasEpoch, createTrackedCanvas, releaseCanvasBacking, watchDomCanvas } from "./canvasGuard";
import type { ColorPalette } from "./colors";
import { drawMobBody, mobBody, type BodyColors } from "./mobBodies";
import { drawZoneAnthillStaticUnderlay, zoneMobsRevision } from "./zoneMobs";

const TILT = -Math.PI / 6;
const WYRM = ["tail", "body", "body", ""];
const SPACING = 1.65;

/** The smallest mob is a fifth as wide as the largest, which would leave a speck: the picture keeps the order, not the ratio. */
const SMALLEST = 0.42;
const radii = [
    ...EXPEDITION.zones.flatMap((zone) => zone.mobs.map(({ id }) => EXPEDITION.species[id as Species].radius)),
    ...Object.keys(EXPEDITION.bosses).map((kind) => EXPEDITION.species[kind as Species].radius),
];
const [LOW, HIGH] = [Math.min(...radii), Math.max(...radii)];

const cache = new Map<string, HTMLCanvasElement>();
let cachedFor = -1;
let cachedMobsRev = -1;
let cachedEpoch = -1;

/** How much of its cell the body of a mob fills. */
function share(kind: Species): number {
    const { radius } = EXPEDITION.species[kind];
    return SMALLEST + (1 - SMALLEST) * Math.sqrt(Math.max(0, radius - LOW) / (HIGH - LOW));
}

function paint(ctx: CanvasRenderingContext2D, kind: Species, palette: ColorPalette, px: number, sizeShare: number, borderScalePx = px): void {
    const body = mobBody(kind, kind === "antlion" ? "open" : "");
    const train = kind === "sandWyrm" ? (WYRM.length - 1) * SPACING : 0;
    const reach = Math.max(body.reach, body.around?.shown ?? 0) + train / 2;
    const radius = (px * 0.45 - 1) * sizeShare / reach;
    const refRadius = Math.max(1, (borderScalePx * 0.45 - 1) * sizeShare / reach);
    const border = Math.max(0.15, Math.min(0.28, 2 / refRadius));
    const colors: BodyColors = {
        fill: (color) => palette.ofHex(color).fill,
        outline: (color, outline) => (outline === "shade" ? palette.ofHex(color).stroke : palette.ofHex(outline).fill),
    };
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.translate(px / 2, px / 2);
    if (!body.isUpright) ctx.rotate(TILT);
    ctx.scale(radius, radius);
    if (body.around?.shown) body.around.draw(ctx, body.around.shown, 0, colors);
    if (train) {
        ctx.translate(-train / 2, 0);
        for (const action of WYRM) {
            drawMobBody(ctx, mobBody(kind, action), border, colors);
            ctx.translate(SPACING, 0);
        }
    } else {
        drawZoneAnthillStaticUnderlay(ctx, kind, border, colors);
        drawMobBody(ctx, body, border, colors);
        body.overlay?.(ctx, border, 0, colors, true);
    }
}

function paintFitted(ctx: CanvasRenderingContext2D, kind: Species, palette: ColorPalette, px: number, fillShare: number): void {
    const scratchSize = Math.max(96, px * 2);
    const scratch = document.createElement("canvas");
    scratch.width = scratch.height = scratchSize;
    const sctx = scratch.getContext("2d");
    if (!sctx) {
        paint(ctx, kind, palette, px, fillShare);
        return;
    }
    paint(sctx, kind, palette, scratchSize, 0.78, Math.round(px * 1.15));

    let minX = scratchSize;
    let minY = scratchSize;
    let maxX = -1;
    let maxY = -1;
    try {
        const data = sctx.getImageData(0, 0, scratchSize, scratchSize).data;
        for (let y = 0; y < scratchSize; y++) {
            const row = y * scratchSize * 4;
            for (let x = 0; x < scratchSize; x++) {
                if (data[row + x * 4 + 3] > 8) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
    } catch {
        maxX = -1;
    }

    if (maxX < minX || maxY < minY) {
        releaseCanvasBacking(scratch);
        paint(ctx, kind, palette, px, fillShare);
        return;
    }

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const scale = (px * fillShare) / Math.max(bw, bh);
    const dw = bw * scale;
    const dh = bh * scale;
    const dx = (px - dw) * 0.5;
    const dy = (px - dh) * 0.5;
    ctx.drawImage(scratch, minX, minY, bw, bh, dx, dy, dw, dh);
    releaseCanvasBacking(scratch);
}

function clearPictureCache(): void {
    for (const c of cache.values()) releaseCanvasBacking(c);
    cache.clear();
}

function invalidateCache(palette: ColorPalette): void {
    const rev = zoneMobsRevision();
    const ep = canvasEpoch();
    if (cachedFor !== palette.version || cachedMobsRev !== rev || cachedEpoch !== ep) {
        clearPictureCache();
        cachedFor = palette.version;
        cachedMobsRev = rev;
        cachedEpoch = ep;
    }
}

/** A mob as it looks in the world, in the middle of `canvas`, relative to the others in size. */
export function drawMobPicture(canvas: HTMLCanvasElement, kind: Species, palette: ColorPalette, size: number, dpr = window.devicePixelRatio || 1): void {
    invalidateCache(palette);
    const px = Math.round(size * dpr);
    const key = `${kind}:${px}`;
    let picture = cache.get(key);
    if (!picture) {
        picture = createTrackedCanvas(px, px);
        const ctx = picture.getContext("2d")!;
        paint(ctx, kind, palette, px, share(kind));
        if (cache.size >= 200) clearPictureCache();
        cache.set(key, picture);
    }
    canvas.width = canvas.height = px;
    canvas.getContext("2d")!.drawImage(picture, 0, 0);
    watchDomCanvas(canvas, (c) => drawMobPicture(c, kind, palette, size, dpr));
}

/**
 * Tight-bounds auto-fitted mob portrait for wave HUD cards: scales every species by its actual drawn
 * bounding box to occupy `fillShare` (~75%) of the card's inner square, cached offscreen once per size.
 */
export function drawMobCardPicture(
    canvas: HTMLCanvasElement,
    kind: Species,
    palette: ColorPalette,
    size: number,
    dpr = window.devicePixelRatio || 1,
    fillShare = 0.75
): void {
    invalidateCache(palette);
    const px = Math.max(1, Math.round(size * dpr));
    const key = `card:${kind}:${px}:${Math.round(fillShare * 100)}`;
    let picture = cache.get(key);
    if (!picture) {
        picture = createTrackedCanvas(px, px);
        const ctx = picture.getContext("2d")!;
        paintFitted(ctx, kind, palette, px, fillShare);
        if (cache.size >= 200) clearPictureCache();
        cache.set(key, picture);
    }
    canvas.width = canvas.height = px;
    canvas.getContext("2d")!.drawImage(picture, 0, 0);
    watchDomCanvas(canvas, (c) => drawMobCardPicture(c, kind, palette, size, dpr, fillShare));
}
