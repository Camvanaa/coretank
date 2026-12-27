import { EXPEDITION, type Species } from "../../../shared/src/catalog/expedition";
import type { ColorPalette } from "./colors";
import { drawAnthillStaticUnderlay } from "./anthillMobs";
import { drawMobBody, mobBody, type BodyColors } from "./mobBodies";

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

/** How much of its cell the body of a mob fills. */
function share(kind: Species): number {
    const { radius } = EXPEDITION.species[kind];
    return SMALLEST + (1 - SMALLEST) * Math.sqrt(Math.max(0, radius - LOW) / (HIGH - LOW));
}

function paint(ctx: CanvasRenderingContext2D, kind: Species, palette: ColorPalette, px: number): void {
    const body = mobBody(kind, kind === "antlion" ? "open" : "");
    const train = kind === "sandWyrm" ? (WYRM.length - 1) * SPACING : 0;
    const reach = Math.max(body.reach, body.around?.shown ?? 0) + train / 2;
    const radius = (px * 0.45 - 1) * share(kind) / reach;
    const border = Math.max(0.17, Math.min(0.28, 2 / radius));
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
        drawAnthillStaticUnderlay(ctx, kind, border, colors);
        drawMobBody(ctx, body, border, colors);
        body.overlay?.(ctx, border, 0, colors, true);
    }
}

/** A mob as it looks in the world, in the middle of `canvas`, relative to the others in size. */
export function drawMobPicture(canvas: HTMLCanvasElement, kind: Species, palette: ColorPalette, size: number, dpr = window.devicePixelRatio || 1): void {
    if (cachedFor !== palette.version) {
        cache.clear();
        cachedFor = palette.version;
    }
    const px = Math.round(size * dpr);
    const key = `${kind}:${px}`;
    let picture = cache.get(key);
    if (!picture) {
        picture = document.createElement("canvas");
        picture.width = picture.height = px;
        const ctx = picture.getContext("2d")!;
        paint(ctx, kind, palette, px);
        if (cache.size >= 200) cache.clear();
        cache.set(key, picture);
    }
    canvas.width = canvas.height = px;
    canvas.getContext("2d")!.drawImage(picture, 0, 0);
}
