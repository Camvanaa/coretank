import type { TextLook } from "../../../shared/src/catalog/story";
import type { Biome, ZoneId } from "../../../shared/src/layeredMap";
import type { TextPlace } from "../../../shared/src/story";
import { hash } from "../../../shared/src/wavyOutline";
import { zoneMap } from "../../../shared/src/zoneMap";
import { cachedTextPlaces, getTrackedText, hasReadText } from "../hud/storyState";

export const STORY_TARGET_COLOR = "#ffb830";
export const TRACKED_TEXT_COLOR = "#5fd8ff";

export type TerrainTone = "snow" | "sand" | "grass" | "stone" | "metal";
export type StoryObjectShapePainter = (
    ctx: CanvasRenderingContext2D,
    look: TextLook,
    tone: TerrainTone,
    angle: number
) => void;

const BIOME_TONE: Readonly<Record<Biome, TerrainTone>> = {
    ice: "snow",
    desert: "sand",
    shore: "sand",
    pit: "sand",
    track: "sand",
    meadow: "grass",
    grove: "grass",
    bog: "grass",
    stone: "stone",
    relic: "stone",
    sewer: "stone",
    court: "stone",
    gate: "stone",
    under: "stone",
    factory: "metal",
    fort: "metal",
    crystal: "metal",
    windridge: "stone",
    copperfield: "metal",
    stormbasin: "stone",
    packice: "snow",
    wreckbay: "metal",
    abyssshelf: "snow",
    ashkiln: "stone",
    slagway: "metal",
    corering: "metal",
    nestsoil: "sand",
    fungus: "grass",
    royal: "stone",
    tombway: "sand",
    sanctum: "stone",
};

export function terrainToneOf(biome: Biome): TerrainTone {
    return BIOME_TONE[biome];
}

let paintShape: StoryObjectShapePainter | null = null;
let cachedUnreadMark: Path2D | null = null;

/** Registers the stone/wreck/mast shape painter once `zones.<hash>.js` has loaded. */
export function registerStoryObjectPainter(painter: StoryObjectShapePainter): void {
    paintShape = painter;
}

/** Clears the registered story object painter (for isolated unit tests). */
export function clearStoryObjectPainterForTest(): void {
    paintShape = null;
}

function getUnreadMark(): Path2D {
    if (cachedUnreadMark) return cachedUnreadMark;
    const mark = new Path2D();
    mark.roundRect(-7, -34, 14, 30, 7);
    mark.moveTo(8, 12);
    mark.arc(0, 12, 8, 0, Math.PI * 2);
    cachedUnreadMark = mark;
    return mark;
}

/** Paints one story object at the local origin (0, 0) in world units (no-op until `zones.<hash>.js` loads). */
export function drawStoryObjectShape(
    ctx: CanvasRenderingContext2D,
    look: TextLook,
    tone: TerrainTone,
    angle: number
): void {
    paintShape?.(ctx, look, tone, angle);
}

/** Paints the crisp unread marker upright above a story object. */
export function drawUnreadMarker(ctx: CanvasRenderingContext2D, x: number, y: number, color = "#ffffff"): void {
    const unreadMark = getUnreadMark();
    ctx.save();
    ctx.translate(x, y);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = "#161b22";
    ctx.lineWidth = 14;
    ctx.stroke(unreadMark);
    ctx.fillStyle = color;
    ctx.fill(unreadMark);
    ctx.restore();
}

/** Draws a flat small quest pennant flag on the minimap or world map (anchored at pole foot x, y). */
export function drawStoryTargetMarker(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    color = STORY_TARGET_COLOR
): void {
    const top = y - size * 1.15;
    const mid = y - size * 0.68;
    const bot = y - size * 0.22;
    const tip = x + size * 0.98;
    const foot = y + size * 0.35;
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    // Flag outline + pole outline
    ctx.beginPath();
    ctx.moveTo(x, foot);
    ctx.lineTo(x, top);
    ctx.lineTo(tip, mid);
    ctx.lineTo(x, bot);
    ctx.strokeStyle = "#161b22";
    ctx.lineWidth = Math.max(3, size * 0.42);
    ctx.stroke();
    // Pennant fill
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(tip, mid);
    ctx.lineTo(x, bot);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    // Crisp white pole highlight
    ctx.beginPath();
    ctx.moveTo(x, foot);
    ctx.lineTo(x, top);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1.5, size * 0.18);
    ctx.stroke();
    ctx.restore();
}

/**
 * Draws an upright quest flag centered at `(cx, cy)` paired with an outward directional chevron pointing along
 * `angle` toward an off-screen target (used along Medium and Large map edges).
 */
export function drawStoryEdgeMarker(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    angle: number,
    color = STORY_TARGET_COLOR
): void {
    drawStoryTargetMarker(ctx, cx - size * 0.48, cy + size * 0.40, size, color);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(size * 1.82, 0);
    ctx.lineTo(size * 1.18, -size * 0.42);
    ctx.lineTo(size * 1.34, 0);
    ctx.lineTo(size * 1.18, size * 0.42);
    ctx.closePath();
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(2.2, size * 0.26);
    ctx.strokeStyle = "#161b22";
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
}

interface PlacedStoryObject {
    readonly place: TextPlace;
    readonly tone: TerrainTone;
    readonly angle: number;
}

export interface StoryView {
    readonly camX: number;
    readonly camY: number;
    readonly scale: number;
    readonly width: number;
    readonly height: number;
    readonly dpr: number;
}

const OBJECT_REACH = 145;
const MARKER_OFFSET_Y = -104;

/** Renders the story text-point objects in the visible viewport, above ground and below tanks. */
export class StoryObjects {
    private readonly byZone = new Map<ZoneId, readonly PlacedStoryObject[]>();

    private objectsOf(zoneId: ZoneId): readonly PlacedStoryObject[] {
        let list = this.byZone.get(zoneId);
        if (list) return list;
        const map = zoneMap(zoneId);
        list = cachedTextPlaces(zoneId).map((place) => {
            const [col, row] = place.at;
            const tone = terrainToneOf(map.layers.biome(col, row));
            const r = hash(col, row, 419);
            const angle = place.look === "wreck" ? r * Math.PI * 2 : place.look === "stone" ? (r - 0.5) * 0.34 : (r - 0.5) * 0.45;
            return { place, tone, angle };
        });
        this.byZone.set(zoneId, list);
        return list;
    }

    public draw(
        ctx: CanvasRenderingContext2D,
        zoneId: ZoneId,
        view: StoryView,
        isRead: (id: string) => boolean = hasReadText,
        trackedId: string | null = getTrackedText()?.place.id ?? null
    ): void {
        const { camX, camY, scale, width, height, dpr } = view;
        const halfW = (width * 0.5) / scale + OBJECT_REACH;
        const halfH = (height * 0.5) / scale + OBJECT_REACH;
        const minX = camX - halfW, maxX = camX + halfW;
        const minY = camY - halfH, maxY = camY + halfH;
        const list = this.objectsOf(zoneId);

        ctx.save();
        const devScale = scale * dpr;
        const ox = (width * 0.5 - camX * scale) * dpr;
        const oy = (height * 0.5 - camY * scale) * dpr;
        ctx.setTransform(devScale, 0, 0, devScale, ox, oy);

        for (let i = 0; i < list.length; i++) {
            const { place, tone, angle } = list[i];
            const { x, y, look, id } = place;
            if (x < minX || x > maxX || y < minY || y > maxY) continue;
            ctx.save();
            ctx.translate(x, y);
            drawStoryObjectShape(ctx, look, tone, angle);
            ctx.restore();
            if (!isRead(id)) {
                drawUnreadMarker(ctx, x, y + MARKER_OFFSET_Y, id === trackedId ? TRACKED_TEXT_COLOR : "#ffffff");
            }
        }
        ctx.restore();
    }
}
