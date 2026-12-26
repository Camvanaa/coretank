import type { TextLook } from "../../../shared/src/catalog/story";
import type { Biome, ZoneId } from "../../../shared/src/layeredMap";
import type { TextPlace } from "../../../shared/src/story";
import { hash } from "../../../shared/src/wavyOutline";
import { zoneMap } from "../../../shared/src/zoneMap";
import { cachedTextPlaces, hasReadText } from "../hud/storyState";

export type TerrainTone = "snow" | "sand" | "grass" | "stone" | "metal";

interface ObjectPalette {
    readonly plinth: string;
    readonly slab: string;
    readonly bevel: string;
    readonly stroke: string;
    readonly groove: string;
    readonly hull: string;
    readonly barrel: string;
    readonly hullStroke: string;
    readonly mound: string;
    readonly moundStroke: string;
    readonly crack: string;
    readonly mastBase: string;
    readonly mastPole: string;
    readonly mastStay: string;
    readonly mastStroke: string;
    readonly mastTip: string;
}

const PALETTES: Readonly<Record<TerrainTone, ObjectPalette>> = {
    snow: {
        plinth: "#95a8b8",
        slab: "#bfd0de",
        bevel: "#e3eff7",
        stroke: "#5c6f80",
        groove: "#697d8f",
        hull: "#7d93a8",
        barrel: "#677c91",
        hullStroke: "#465768",
        mound: "#e4eff6",
        moundStroke: "#94afc2",
        crack: "#3a4a59",
        mastBase: "#889db0",
        mastPole: "#c9daea",
        mastStay: "#63778a",
        mastStroke: "#465768",
        mastTip: "#e6f1f9",
    },
    sand: {
        plinth: "#b59d7a",
        slab: "#d4c09e",
        bevel: "#e5d6bb",
        stroke: "#78664d",
        groove: "#826e53",
        hull: "#a87654",
        barrel: "#876148",
        hullStroke: "#5e3e29",
        mound: "#d9bc80",
        moundStroke: "#997f4c",
        crack: "#4d3220",
        mastBase: "#9e896b",
        mastPole: "#c9b393",
        mastStay: "#6e5d47",
        mastStroke: "#524432",
        mastTip: "#dfd0b6",
    },
    grass: {
        plinth: "#969e8d",
        slab: "#c5c9bd",
        bevel: "#dadcd2",
        stroke: "#5e6459",
        groove: "#6b7066",
        hull: "#7a8579",
        barrel: "#636d62",
        hullStroke: "#424a42",
        mound: "#699c4d",
        moundStroke: "#476e33",
        crack: "#343b34",
        mastBase: "#8b9187",
        mastPole: "#c1c7bc",
        mastStay: "#595f56",
        mastStroke: "#424740",
        mastTip: "#d8ddd3",
    },
    stone: {
        plinth: "#9d978c",
        slab: "#d6d1c6",
        bevel: "#e7e3da",
        stroke: "#5f5a52",
        groove: "#6b655c",
        hull: "#917b72",
        barrel: "#74625b",
        hullStroke: "#4d3e39",
        mound: "#9b9387",
        moundStroke: "#5e5850",
        crack: "#3b2f2b",
        mastBase: "#8f8b84",
        mastPole: "#c7c2b9",
        mastStay: "#595550",
        mastStroke: "#45413d",
        mastTip: "#dedad2",
    },
    metal: {
        plinth: "#7d8899",
        slab: "#bac4d4",
        bevel: "#d4dce8",
        stroke: "#464e5c",
        groove: "#525b6b",
        hull: "#798799",
        barrel: "#606c7d",
        hullStroke: "#38404d",
        mound: "#6a7485",
        moundStroke: "#3d4452",
        crack: "#2b313d",
        mastBase: "#7f8a9c",
        mastPole: "#c6d0de",
        mastStay: "#545e6e",
        mastStroke: "#3a414f",
        mastTip: "#e1e7f0",
    },
};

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
};

export function terrainToneOf(biome: Biome): TerrainTone {
    return BIOME_TONE[biome];
}

interface CachedShapes {
    // Stone stele (~172 x 122)
    readonly stonePlinth: Path2D;
    readonly stoneSlab: Path2D;
    readonly stoneBevel: Path2D;
    readonly stoneGrooves: Path2D;
    // Half-buried derelict tank wreck (~204 span)
    readonly wreckBarrel: Path2D;
    readonly wreckFragment: Path2D;
    readonly wreckHull: Path2D;
    readonly wreckHatch: Path2D;
    readonly wreckCracks: Path2D;
    readonly wreckMound: Path2D;
    // Radio relay mast (~190 span)
    readonly mastStays: Path2D;
    readonly mastStakes: Path2D;
    readonly mastBase: Path2D;
    readonly mastBolts: Path2D;
    readonly mastAntenna: Path2D;
    readonly mastPole: Path2D;
    readonly mastTip: Path2D;
    // Unread marker ("!")
    readonly unreadMark: Path2D;
}

let cachedShapes: CachedShapes | null = null;

function poly(points: readonly (readonly [number, number])[]): Path2D {
    const p = new Path2D();
    p.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) p.lineTo(points[i][0], points[i][1]);
    p.closePath();
    return p;
}

function getShapes(): CachedShapes {
    if (cachedShapes) return cachedShapes;

    // 1. Stone: octagonal plinth, chipped upright slab, flat top bevel, carved grooves
    const stonePlinth = poly([
        [-66, -56], [66, -56], [84, -38], [84, 38],
        [66, 56], [-66, 56], [-84, 38], [-84, -38],
    ]);
    const stoneSlab = poly([
        [-60, -48], [44, -48], [52, -36], [62, -32], [62, 34], [-60, 34],
    ]);
    const stoneBevel = poly([
        [-58, -46], [43, -46], [50, -35], [-58, -35],
    ]);
    const stoneGrooves = new Path2D();
    for (const [x0, y0, x1, y1] of [
        [-42, -16, 36, -16],
        [-42, 0, 20, 0],
        [-42, 16, 40, 16],
        [44, -36, 31, -24],
        [31, -24, 36, -14],
    ] as const) {
        stoneGrooves.moveTo(x0, y0);
        stoneGrooves.lineTo(x1, y1);
    }

    // 2. Wreck: snapped barrel + detached fragment, circular hull with hatch & crack, burial mound
    const wreckBarrel = poly([
        [18, -21], [94, -21], [82, -7], [93, 6], [78, 21], [18, 21],
    ]);
    const wreckFragment = poly([
        [96, 20], [116, 28], [107, 48], [89, 40], [95, 30],
    ]);
    const wreckHull = new Path2D();
    wreckHull.arc(0, 0, 62, 0, Math.PI * 2);
    const wreckHatch = new Path2D();
    wreckHatch.arc(-6, -8, 24, 0, Math.PI * 2);
    const wreckCracks = new Path2D();
    wreckCracks.moveTo(16, -42);
    wreckCracks.lineTo(4, -18);
    wreckCracks.lineTo(18, 4);
    wreckCracks.lineTo(6, 28);
    wreckCracks.moveTo(4, -18);
    wreckCracks.lineTo(-22, -26);
    const wreckMound = new Path2D();
    wreckMound.moveTo(-84, 32);
    wreckMound.quadraticCurveTo(-76, 6, -46, 8);
    wreckMound.quadraticCurveTo(-24, -4, -2, 16);
    wreckMound.quadraticCurveTo(22, 12, 34, 38);
    wreckMound.quadraticCurveTo(20, 66, -18, 66);
    wreckMound.quadraticCurveTo(-68, 68, -84, 32);
    wreckMound.closePath();

    // 3. Mast: 3 diagonal guy stays + anchor stakes, octagonal pedestal, tilted spar & crossbars
    const mastStays = new Path2D();
    const mastStakes = new Path2D();
    for (const deg of [90, 210, 330]) {
        const rad = (deg * Math.PI) / 180;
        const sx = Math.cos(rad) * 104;
        const sy = Math.sin(rad) * 104;
        mastStays.moveTo(0, 0);
        mastStays.lineTo(sx, sy);
        mastStakes.moveTo(sx + 11, sy);
        mastStakes.arc(sx, sy, 11, 0, Math.PI * 2);
    }
    const mastBase = poly([
        [-30, -44], [30, -44], [44, -30], [44, 30],
        [30, 44], [-30, 44], [-44, 30], [-44, -30],
    ]);
    const mastBolts = new Path2D();
    for (const [bx, by] of [[-24, -24], [24, -24], [24, 24], [-24, 24]] as const) {
        mastBolts.moveTo(bx + 6.5, by);
        mastBolts.arc(bx, by, 6.5, 0, Math.PI * 2);
    }
    // Tilted spar from (0, 0) to (92, -58)
    const tipX = 92, tipY = -58;
    const len = Math.hypot(tipX, tipY);
    const ux = tipX / len, uy = tipY / len;
    const nx = -uy, ny = ux;
    const mastPole = new Path2D();
    mastPole.moveTo(0, 0);
    mastPole.lineTo(tipX, tipY);
    const mastAntenna = new Path2D();
    for (const [frac, half] of [[0.46, 34], [0.68, 27], [0.86, 19]] as const) {
        const cx = tipX * frac, cy = tipY * frac;
        mastAntenna.moveTo(cx - nx * half, cy - ny * half);
        mastAntenna.lineTo(cx + nx * half, cy + ny * half);
    }
    const mastTip = new Path2D();
    mastTip.arc(tipX, tipY, 13, 0, Math.PI * 2);

    // 4. Unread marker: crisp rounded "!" centered above object
    const unreadMark = new Path2D();
    unreadMark.roundRect(-7, -34, 14, 30, 7);
    unreadMark.moveTo(8, 12);
    unreadMark.arc(0, 12, 8, 0, Math.PI * 2);

    cachedShapes = {
        stonePlinth, stoneSlab, stoneBevel, stoneGrooves,
        wreckBarrel, wreckFragment, wreckHull, wreckHatch, wreckCracks, wreckMound,
        mastStays, mastStakes, mastBase, mastBolts, mastAntenna, mastPole, mastTip,
        unreadMark,
    };
    return cachedShapes;
}

/** Paints one story object at the local origin (0, 0) in world units. */
export function drawStoryObjectShape(
    ctx: CanvasRenderingContext2D,
    look: TextLook,
    tone: TerrainTone,
    angle: number
): void {
    const s = getShapes();
    const p = PALETTES[tone];
    ctx.save();
    ctx.rotate(angle);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    if (look === "stone") {
        ctx.fillStyle = p.plinth;
        ctx.strokeStyle = p.stroke;
        ctx.lineWidth = 10;
        ctx.fill(s.stonePlinth);
        ctx.stroke(s.stonePlinth);

        ctx.fillStyle = p.slab;
        ctx.fill(s.stoneSlab);
        ctx.fillStyle = p.bevel;
        ctx.fill(s.stoneBevel);
        ctx.strokeStyle = p.stroke;
        ctx.lineWidth = 10;
        ctx.stroke(s.stoneSlab);

        ctx.strokeStyle = p.groove;
        ctx.lineWidth = 7;
        ctx.stroke(s.stoneGrooves);
    } else if (look === "wreck") {
        ctx.fillStyle = p.barrel;
        ctx.strokeStyle = p.hullStroke;
        ctx.lineWidth = 11;
        ctx.fill(s.wreckBarrel);
        ctx.stroke(s.wreckBarrel);
        ctx.fill(s.wreckFragment);
        ctx.stroke(s.wreckFragment);

        ctx.fillStyle = p.hull;
        ctx.fill(s.wreckHull);
        ctx.stroke(s.wreckHull);

        ctx.fillStyle = p.hullStroke;
        ctx.lineWidth = 7;
        ctx.fill(s.wreckHatch);
        ctx.strokeStyle = p.crack;
        ctx.stroke(s.wreckHatch);

        ctx.strokeStyle = p.crack;
        ctx.lineWidth = 7;
        ctx.stroke(s.wreckCracks);

        ctx.fillStyle = p.mound;
        ctx.strokeStyle = p.moundStroke;
        ctx.lineWidth = 10;
        ctx.fill(s.wreckMound);
        ctx.stroke(s.wreckMound);
    } else {
        ctx.strokeStyle = p.mastStroke;
        ctx.lineWidth = 13;
        ctx.stroke(s.mastStays);
        ctx.strokeStyle = p.mastStay;
        ctx.lineWidth = 5;
        ctx.stroke(s.mastStays);

        ctx.fillStyle = p.mastBase;
        ctx.strokeStyle = p.mastStroke;
        ctx.lineWidth = 8;
        ctx.fill(s.mastStakes);
        ctx.stroke(s.mastStakes);

        ctx.lineWidth = 10;
        ctx.fill(s.mastBase);
        ctx.stroke(s.mastBase);

        ctx.fillStyle = p.mastStroke;
        ctx.fill(s.mastBolts);

        ctx.strokeStyle = p.mastStroke;
        ctx.lineWidth = 15;
        ctx.stroke(s.mastAntenna);
        ctx.strokeStyle = p.mastPole;
        ctx.lineWidth = 7;
        ctx.stroke(s.mastAntenna);

        ctx.strokeStyle = p.mastStroke;
        ctx.lineWidth = 18;
        ctx.stroke(s.mastPole);
        ctx.strokeStyle = p.mastPole;
        ctx.lineWidth = 9;
        ctx.stroke(s.mastPole);

        ctx.fillStyle = p.mastTip;
        ctx.strokeStyle = p.mastStroke;
        ctx.lineWidth = 8;
        ctx.fill(s.mastTip);
        ctx.stroke(s.mastTip);
    }
    ctx.restore();
}

/** Paints the crisp white-on-black unread marker upright above a story object. */
export function drawUnreadMarker(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    const { unreadMark } = getShapes();
    ctx.save();
    ctx.translate(x, y);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = "#161b22";
    ctx.lineWidth = 14;
    ctx.stroke(unreadMark);
    ctx.fillStyle = "#ffffff";
    ctx.fill(unreadMark);
    ctx.restore();
}

/** Draws a flat small quest pennant flag on the minimap or world map (anchored at pole foot x, y). */
export function drawStoryTargetMarker(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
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
    ctx.fillStyle = "#ffb830";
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
        isRead: (id: string) => boolean = hasReadText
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
                drawUnreadMarker(ctx, x, y + MARKER_OFFSET_Y);
            }
        }
        ctx.restore();
    }
}
