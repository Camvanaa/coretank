import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { zoneMap } from "../../../shared/src/zoneMap";
import entranceSvg from "../../public/tiles/factory/factory_entrance.svg";
import exitSvg from "../../public/tiles/factory/factory_exit.svg";
import floor0Svg from "../../public/tiles/factory/factory_floor_c_0.svg";
import floor1Svg from "../../public/tiles/factory/factory_floor_c_1.svg";
import floor2Svg from "../../public/tiles/factory/factory_floor_c_2.svg";
import floor3Svg from "../../public/tiles/factory/factory_floor_c_3.svg";
import wallCSvg from "../../public/tiles/factory/factory_wall_c_0.svg";
import wallLSvg from "../../public/tiles/factory/factory_wall_l_0.svg";
import wallTlSvg from "../../public/tiles/factory/factory_wall_tl_0.svg";
import wallTriSvg from "../../public/tiles/factory/factory_wall_tri_0.svg";
import type { ZoneId } from "./zoneTheme";

/** Bake size of the 256-unit SVG tiles; phones show a cell at about 360 pixels, so 256 would be stretched and soft. */
const TILE_PX = 384;
const FLOOR_SVGS = [floor0Svg, floor1Svg, floor2Svg, floor3Svg] as const;

interface BiomeTilePalette {
    readonly floor: Readonly<Record<string, string>>;
    readonly wall: Readonly<Record<string, string>>;
    readonly prop: Readonly<Record<string, string>>;
    readonly wallShadowOpacity: string;
}

/**
 * Per-zone colour adaptation of florr's Factory SVG tiles (client/public/tiles/factory/).
 * Citadel stays closest to the original dark metallic factory look; Wastes and Ruins adapt floor plates, diamond
 * treads, gears and beveled walls to their distinct biome hues. Zones with a layered map have no tiles.
 */
const BIOME_TILE_PALETTES: Readonly<Partial<Record<ZoneId, BiomeTilePalette>>> = {
    wastes: {
        floor: {
            "#c6c6c6": "#dec07c",
            silver: "#ceae68",
            "#ccc": "#e7ca88",
            "#bababa": "#bd9d57",
        },
        wall: {
            "#999": "#96733b",
            "#8a8a8a": "#83622e",
            "#7a7a7a": "#63471c",
        },
        prop: {
            "#e5e5e5": "#ebd9ae",
            "#ccc": "#d9bf88",
            "#b7b7b7": "#c4a76e",
            "#a3a3a3": "#b09158",
            "#999": "#9a7c45",
            "#858585": "#826634",
            "#7a7a7a": "#664c21",
        },
        wallShadowOpacity: ".15",
    },
    ruins: {
        floor: {
            "#c6c6c6": "#b5bbc2",
            silver: "#a5acb4",
            "#ccc": "#c0c6cd",
            "#bababa": "#939ba4",
        },
        wall: {
            "#999": "#5f6873",
            "#8a8a8a": "#515964",
            "#7a7a7a": "#3a414a",
        },
        prop: {
            "#e5e5e5": "#d4dae0",
            "#ccc": "#bdc5ce",
            "#b7b7b7": "#a6b0ba",
            "#a3a3a3": "#8f99a5",
            "#999": "#7b8591",
            "#858585": "#66707c",
            "#7a7a7a": "#4c545f",
        },
        wallShadowOpacity: ".16",
    },
    citadel: {
        floor: {
            "#c6c6c6": "#736b82",
            silver: "#655d74",
            "#ccc": "#7d758c",
            "#bababa": "#585066",
        },
        wall: {
            "#999": "#433c54",
            "#8a8a8a": "#383247",
            "#7a7a7a": "#272233",
        },
        prop: {
            "#e5e5e5": "#aca5bd",
            "#ccc": "#948ca6",
            "#b7b7b7": "#7f7791",
            "#a3a3a3": "#6b637d",
            "#999": "#5a526b",
            "#858585": "#494259",
            "#7a7a7a": "#352f42",
        },
        wallShadowOpacity: ".2",
    },
};

function recolorSvg(svg: string, colors: Readonly<Record<string, string>>, shadowOpacity?: string): string {
    let out = svg.replace(/\b(fill|stroke)="([^"]+)"/g, (full, attr: string, val: string) => {
        const mapped = colors[val];
        return mapped ? `${attr}="${mapped}"` : full;
    });
    if (shadowOpacity) {
        out = out.replace(/stroke-opacity="\.1"/g, `stroke-opacity="${shadowOpacity}"`);
    }
    return out;
}

function loadSvgImage(svg: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.decoding = "async";
        img.onload = () => resolve(img);
        img.onerror = (err) => reject(err);
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });
}

function bakeRotated(img: HTMLImageElement, quarterTurns: number, size = TILE_PX): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d")!;
    if (quarterTurns === 0) {
        ctx.drawImage(img, 0, 0, size, size);
    } else {
        ctx.translate(size * 0.5, size * 0.5);
        ctx.rotate((quarterTurns * Math.PI) * 0.5);
        ctx.drawImage(img, -size * 0.5, -size * 0.5, size, size);
    }
    return c;
}

/**
 * Two walls that meet at a corner, joined as in `tileOutline` (shared/src/wallOutline.ts): on each side of the diagonal
 * through them, the inner-corner tile that is open there. `img` is open at the bottom right.
 */
function bakeDiagonalSaddle(img: HTMLImageElement, turnA: number, turnB: number, size = TILE_PX): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d")!;
    for (const turns of [turnA, turnB]) {
        ctx.save();
        ctx.translate(size * 0.5, size * 0.5);
        ctx.rotate((turns * Math.PI) * 0.5);
        ctx.beginPath();
        // One pixel over the diagonal, so that no seam shows.
        ctx.moveTo(size * 0.5, -size * 0.5 - 1);
        ctx.lineTo(size * 0.5, size * 0.5);
        ctx.lineTo(-size * 0.5 - 1, size * 0.5);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(img, -size * 0.5, -size * 0.5, size, size);
        ctx.restore();
    }
    return c;
}

function cellHash(c: number, r: number): number {
    let h = Math.imul(c + 37, 374761393) ^ Math.imul(r + 17, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
}

export interface ZoneLayoutGrid {
    readonly rows: number;
    readonly cols: number;
    readonly cellSize: number;
    readonly halfW: number;
    readonly halfH: number;
    /** Floor variant index (0..3) per (r * cols + c). */
    readonly floorVariants: Uint8Array;
    /** 1 if cell (c,r) is solid wall AND all 4 dual-grid corners are full mask 15 (skip floor draw). */
    readonly enclosedWalls: Uint8Array;
    /** Dual-grid marching-squares 4-bit mask per vertex (vr * (cols + 1) + vc), bits: TL=8, TR=4, BR=2, BL=1. */
    readonly wallMasks: Uint8Array;
    /** Center variant index (0..3) per vertex for mask === 15. */
    readonly wallCenterVariants: Uint8Array;
    /** World position for the Factory entrance building (gates open directly above player spawn E). */
    readonly entrance: { readonly x: number; readonly y: number; readonly size: number };
    /** The rectangle of the Boss hall: its centre and half its size. */
    readonly hall: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
    /** World position for the Boss hall exit/threshold gate. */
    readonly bossGate: { readonly x: number; readonly y: number; readonly topY: number; readonly bottomY: number };
}

export interface ZoneTileSet {
    readonly zoneId: ZoneId;
    ready: boolean;
    floors: HTMLCanvasElement[];
    wallsByMask: (HTMLCanvasElement | null)[];
    wallCenterVariants: HTMLCanvasElement[];
    entrance: HTMLCanvasElement | null;
    exitRight: HTMLCanvasElement | null;
    readonly grid: ZoneLayoutGrid;
}

const layoutCache = new Map<ZoneId, ZoneLayoutGrid>();
const tileSetCache = new Map<ZoneId, ZoneTileSet>();

export function getZoneLayoutGrid(zoneId: ZoneId): ZoneLayoutGrid {
    const cached = layoutCache.get(zoneId);
    if (cached) return cached;

    const map = zoneMap(zoneId);
    const { tiles } = map;
    const rows = tiles.length;
    const cols = tiles[0].length;
    const cellSize = EXPEDITION.cellSize;
    const halfW = (cols * cellSize) / 2;
    const halfH = (rows * cellSize) / 2;

    // Treat cells outside the playable map boundary as solid wall so map rims auto-tile seamlessly
    // into continuous Factory outer walls instead of leaving flat empty color bands.
    const isWall = (c: number, r: number): boolean => {
        if (c < 0 || c >= cols || r < 0 || r >= rows) return true;
        return tiles[r][c] === "#";
    };

    const vStride = cols + 1;
    const wallMasks = new Uint8Array((rows + 1) * vStride);
    const wallCenterVariants = new Uint8Array((rows + 1) * vStride);
    for (let vr = 0; vr <= rows; vr++) {
        for (let vc = 0; vc <= cols; vc++) {
            const tl = isWall(vc - 1, vr - 1) ? 8 : 0;
            const tr = isWall(vc, vr - 1) ? 4 : 0;
            const br = isWall(vc, vr) ? 2 : 0;
            const bl = isWall(vc - 1, vr) ? 1 : 0;
            const idx = vr * vStride + vc;
            wallMasks[idx] = tl | tr | br | bl;
            wallCenterVariants[idx] = cellHash(vc, vr) & 3;
        }
    }

    const floorVariants = new Uint8Array(rows * cols);
    const enclosedWalls = new Uint8Array(rows * cols);
    let spawnX = map.checkpoints[0]?.x ?? -halfW + cellSize * 1.5;
    let spawnY = map.checkpoints[0]?.y ?? 0;

    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const idx = r * cols + c;
            floorVariants[idx] = cellHash(c, r) & 3;
            const ch = tiles[r][c];
            if (ch === "E") {
                spawnX = (c + 0.5) * cellSize - halfW;
                spawnY = (r + 0.5) * cellSize - halfH;
            }
            if (
                ch === "#" &&
                wallMasks[r * vStride + c] === 15 &&
                wallMasks[r * vStride + c + 1] === 15 &&
                wallMasks[(r + 1) * vStride + c] === 15 &&
                wallMasks[(r + 1) * vStride + c + 1] === 15
            ) {
                enclosedWalls[idx] = 1;
            }
        }
    }

    const bossX = map.cells.filter((c) => c.tile === "B").map((c) => c.x);
    const bossY = map.cells.filter((c) => c.tile === "B").map((c) => c.y);
    const hall = {
        x: (Math.min(...bossX) + Math.max(...bossX)) / 2,
        y: (Math.min(...bossY) + Math.max(...bossY)) / 2,
        w: (Math.max(...bossX) - Math.min(...bossX) + cellSize) / 2,
        h: (Math.max(...bossY) - Math.min(...bossY) + cellSize) / 2,
    };

    // Locate the open doorway on the left edge of the Boss hall (`B` cells)
    const hallLeftCol = Math.round((hall.x - hall.w + halfW) / cellSize);
    const hallTopRow = Math.round((hall.y - hall.h + halfH) / cellSize);
    const hallBotRow = Math.round((hall.y + hall.h + halfH) / cellSize) - 1;
    const gateCol = Math.max(0, hallLeftCol - 1);
    let openStart = hallTopRow;
    let openEnd = hallBotRow;
    let foundOpen = false;
    for (let r = hallTopRow; r <= hallBotRow; r++) {
        if (tiles[r]?.[gateCol] !== "#") {
            if (!foundOpen) {
                openStart = r;
                foundOpen = true;
            }
            openEnd = r;
        }
    }
    const gateTopY = openStart * cellSize - halfH;
    const gateBotY = (openEnd + 1) * cellSize - halfH;
    const bossGateX = hallLeftCol * cellSize - halfW;
    const bossGateY = (gateTopY + gateBotY) * 0.5;

    // Anchor the factory entrance building right above Checkpoint 0 so twin gates open cleanly onto the spawn ring
    const entrance = {
        x: spawnX + 45,
        y: spawnY - 425,
        size: 500,
    };

    const grid: ZoneLayoutGrid = {
        rows,
        cols,
        cellSize,
        halfW,
        halfH,
        floorVariants,
        enclosedWalls,
        wallMasks,
        wallCenterVariants,
        entrance,
        hall,
        bossGate: { x: bossGateX, y: bossGateY, topY: gateTopY, bottomY: gateBotY },
    };
    layoutCache.set(zoneId, grid);
    return grid;
}

/** The Factory tiles in a zone's colours, or null for a zone that is painted without tiles. */
export function getZoneTileSet(zoneId: ZoneId): ZoneTileSet | null {
    const existing = tileSetCache.get(zoneId);
    if (existing) return existing;

    const palette = BIOME_TILE_PALETTES[zoneId];
    if (!palette) return null;
    const tileSet: ZoneTileSet = {
        zoneId,
        ready: false,
        floors: [],
        wallsByMask: new Array(16).fill(null),
        wallCenterVariants: [],
        entrance: null,
        exitRight: null,
        grid: getZoneLayoutGrid(zoneId),
    };
    tileSetCache.set(zoneId, tileSet);

    const floorPromises = FLOOR_SVGS.map((svg) => loadSvgImage(recolorSvg(svg, palette.floor)));
    const wallPromises = [wallCSvg, wallLSvg, wallTlSvg, wallTriSvg].map((svg) =>
        loadSvgImage(recolorSvg(svg, palette.wall, palette.wallShadowOpacity))
    );
    const propPromises = [entranceSvg, exitSvg].map((svg) => loadSvgImage(recolorSvg(svg, palette.prop)));

    void Promise.all([...floorPromises, ...wallPromises, ...propPromises])
        .then((imgs) => {
            const [f0, f1, f2, f3, wC, wL, wTl, wTri, entImg, exitImg] = imgs;
            tileSet.floors = [f0, f1, f2, f3].map((img) => bakeRotated(img, 0));

            // Pre-bake every marching-squares bitmask (0..15) once so painting a cell needs no transforms/rotations
            const wC0 = bakeRotated(wC, 0);
            const wC1 = bakeRotated(wC, 1);
            const wC2 = bakeRotated(wC, 2);
            const wC3 = bakeRotated(wC, 3);
            tileSet.wallCenterVariants = [wC0, wC1, wC2, wC3];

            const m = tileSet.wallsByMask;
            m[0] = null;
            m[1] = bakeRotated(wTl, 3); // BL
            m[2] = bakeRotated(wTl, 2); // BR
            m[3] = bakeRotated(wL, 3); // BL + BR (bottom wall)
            m[4] = bakeRotated(wTl, 1); // TR
            m[5] = bakeDiagonalSaddle(wTri, 0, 2); // TR + BL (open BR and TL)
            m[6] = bakeRotated(wL, 2); // TR + BR (right wall)
            m[7] = bakeRotated(wTri, 2); // TR + BR + BL (inner corner open TL)
            m[8] = bakeRotated(wTl, 0); // TL
            m[9] = bakeRotated(wL, 0); // TL + BL (left wall)
            m[10] = bakeDiagonalSaddle(wTri, 1, 3); // TL + BR (open BL and TR)
            m[11] = bakeRotated(wTri, 3); // TL + BR + BL (inner corner open TR)
            m[12] = bakeRotated(wL, 1); // TL + TR (top wall)
            m[13] = bakeRotated(wTri, 0); // TL + TR + BL (inner corner open BR)
            m[14] = bakeRotated(wTri, 1); // TL + TR + BR (inner corner open BL)
            m[15] = wC0;

            tileSet.entrance = bakeRotated(entImg, 0);
            // Rotate +90° CW so the hazard frame faces the approach corridor and the dark portal opens into the Boss hall
            tileSet.exitRight = bakeRotated(exitImg, 1);
            tileSet.ready = true;
        })
        .catch(() => {
            // Fallback polygon walls in world.ts remain active if image decoding ever fails
        });

    return tileSet;
}

export function isZoneTilesReady(zoneId: ZoneId): boolean {
    return !BIOME_TILE_PALETTES[zoneId] || tileSetCache.get(zoneId)?.ready === true;
}

/** Paint the floor plate of one map cell into its own `w` x `h` canvas. False if walls hide the whole cell. */
export function paintZoneCellFloor(
    ctx: CanvasRenderingContext2D,
    tileSet: ZoneTileSet,
    col: number,
    row: number,
    w: number,
    h: number
): boolean {
    const { rows, cols, floorVariants, enclosedWalls } = tileSet.grid;
    if (col < 0 || col >= cols || row < 0 || row >= rows) return false;
    const idx = row * cols + col;
    if (enclosedWalls[idx]) return false;
    ctx.drawImage(tileSet.floors[floorVariants[idx]], 0, 0, w, h);
    return true;
}

/**
 * Paint the auto-tiled Factory walls of one map cell: the four dual-grid tiles around it, shifted by half a cell. The
 * server collides with the edge they show (`tileOutline` in shared/src/wallOutline.ts). Outside the map everything
 * counts as solid wall, so the rim continues seamlessly.
 */
export function paintZoneCellWalls(
    ctx: CanvasRenderingContext2D,
    tileSet: ZoneTileSet,
    col: number,
    row: number,
    scale: number,
    originX: number,
    originY: number
): void {
    const { rows, cols, cellSize, halfW, halfH, wallMasks, wallCenterVariants } = tileSet.grid;
    for (let vr = row; vr <= row + 1; vr++) {
        const y0 = Math.round(((vr - 0.5) * cellSize - halfH) * scale) - originY;
        const y1 = Math.round(((vr + 0.5) * cellSize - halfH) * scale) - originY;
        for (let vc = col; vc <= col + 1; vc++) {
            const inBounds = vr >= 0 && vr <= rows && vc >= 0 && vc <= cols;
            const idx = vr * (cols + 1) + vc;
            const mask = inBounds ? wallMasks[idx] : 15;
            const sprite =
                mask === 15
                    ? tileSet.wallCenterVariants[inBounds ? wallCenterVariants[idx] : cellHash(vc, vr) & 3]
                    : tileSet.wallsByMask[mask];
            if (!sprite) continue;
            const x0 = Math.round(((vc - 0.5) * cellSize - halfW) * scale) - originX;
            const x1 = Math.round(((vc + 0.5) * cellSize - halfW) * scale) - originX;
            ctx.drawImage(sprite, x0, y0, x1 - x0, y1 - y0);
        }
    }
}
