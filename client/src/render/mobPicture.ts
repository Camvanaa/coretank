import { EXPEDITION, type Species } from "../../../shared/src/catalog/expedition";
import { ColorId } from "../protocol/constants";
import type { ColorPalette } from "./colors";
import { drawEntityShape } from "./geometry";
import { drawMobBody, mobBody, type BodyColors, type MobBody } from "./mobBodies";

/** As server/src/expedition/Mob.ts and FieldsMobs.ts colour them; the others are pink. */
const COLORS: Partial<Record<Species, ColorId>> = {
    square: ColorId.EnemySquare, hive: ColorId.EnemySquare, summoner: ColorId.EnemySquare,
    triangle: ColorId.EnemyTriangle, defender: ColorId.EnemyTriangle,
    pentagon: ColorId.EnemyPentagon, alphaPentagon: ColorId.EnemyPentagon, shieldBearer: ColorId.EnemyPentagon, sandWyrm: ColorId.EnemyPentagon,
    mirror: ColorId.Neutral, frostCrystal: ColorId.TeamBlue, venomStar: ColorId.TeamGreen,
    wraith: ColorId.Fallen, sentry: ColorId.Fallen, rogueTank: ColorId.Fallen, rocketNest: ColorId.Fallen, carrier: ColorId.Fallen,
    fallenTank: ColorId.Fallen, fallenOverlord: ColorId.Fallen, fallenBooster: ColorId.Fallen,
};
/** How many barrels WorldRenderer draws on them. */
const BARRELS: Partial<Record<Species, number>> = {
    sentry: 1, rogueTank: 1, fallenTank: 1, guardian: 1, defender: 3, summoner: 4, fallenOverlord: 4, fallenBooster: 5,
};
const TILT = -Math.PI / 6;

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
    return SMALLEST + (1 - SMALLEST) * Math.sqrt((radius - LOW) / (HIGH - LOW));
}

/** An Antlion shows its jaws, not only where it is buried. */
const pictured = (kind: Species): MobBody | undefined => mobBody(kind, kind === "antlion" ? "open" : "");

function paint(ctx: CanvasRenderingContext2D, kind: Species, palette: ColorPalette, radius: number): void {
    const { sides } = EXPEDITION.species[kind];
    const body = pictured(kind);
    const { fill, stroke } = palette.get(COLORS[kind] ?? ColorId.EnemyCrasher);
    const barrel = palette.get(ColorId.Barrel);
    // Borders keep their weight whatever the size of the mob, as in the world
    const border = Math.max(2, radius * 0.17);
    // Polygons are drawn by their corners, which stand further out than the edge of a circle
    const size = sides > 2 ? radius / Math.SQRT2 * 1.08 : radius;
    ctx.lineJoin = "round";
    if (!body?.isUpright) ctx.rotate(TILT);
    const barrels = BARRELS[kind] ?? 0;
    for (let i = 0; i < barrels; i++) {
        ctx.save();
        // The Guardian's sticks out of its flat side
        ctx.rotate(i * 2 * Math.PI / barrels + (kind === "guardian" ? Math.PI : 0));
        ctx.translate(radius * 0.92, 0);
        drawEntityShape(ctx, 2, radius * 0.95, radius * 0.48, false, false, barrel.fill, barrel.stroke, border);
        ctx.restore();
    }
    if (kind === "sandWyrm") {
        for (const back of [2, 1]) {
            ctx.save();
            ctx.translate(-back * radius * 0.95, 0);
            drawEntityShape(ctx, sides, size * (1 - back * 0.1), 0, false, false, fill, stroke, border);
            ctx.restore();
        }
    }
    if (body) {
        const colors: BodyColors = {
            fill: (color) => palette.ofHex(color).fill,
            outline: (color, outline) => (outline === "shade" ? palette.ofHex(color).stroke : palette.ofHex(outline).fill),
        };
        ctx.save();
        ctx.scale(radius, radius);
        ctx.lineCap = "round";
        if (body.around?.shown) body.around.draw(ctx, body.around.shown, 0, colors);
        drawMobBody(ctx, body, border / radius, colors);
        ctx.restore();
    } else drawEntityShape(ctx, sides, size, 0, false, false, fill, stroke, border);
    if (kind === "mirror" || kind === "shieldBearer") {
        const half = kind === "mirror" ? Math.PI / 2 : EXPEDITION.ruins.halfArc;
        for (const [color, width] of [["#155770", 1.7], ["#61dfff", 1]] as const) {
            ctx.beginPath();
            ctx.arc(0, 0, radius * 1.32, -half, half);
            ctx.strokeStyle = color;
            ctx.lineWidth = border * width;
            ctx.stroke();
        }
    }
}

/** What stands out of the body, in radii, and how far the whole is moved back to stay in the middle. */
function reach(kind: Species): { out: number; shift: number } {
    if (kind === "sandWyrm") return { out: 1.95, shift: 0.95 };
    if (kind === "mirror" || kind === "shieldBearer") return { out: 1.45, shift: 0 };
    const body = pictured(kind);
    if (body) return { out: Math.max(body.reach, body.around?.shown ?? 0), shift: 0 };
    const barrels = BARRELS[kind] ?? 0;
    return barrels === 1 ? { out: 1.28, shift: kind === "guardian" ? 0.2 : -0.24 } : barrels ? { out: 1.48, shift: 0 } : { out: 1.08, shift: 0 };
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
        const { out, shift } = reach(kind);
        const radius = px * 0.45 * Math.min(1 / out, share(kind));
        ctx.translate(px / 2 + shift * radius * Math.cos(TILT), px / 2 + shift * radius * Math.sin(TILT));
        paint(ctx, kind, palette, radius);
        if (cache.size >= 200) cache.clear();
        cache.set(key, picture);
    }
    canvas.width = canvas.height = px;
    canvas.getContext("2d")!.drawImage(picture, 0, 0);
}
