import { hash } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { addEllipse, addLine, addPolygon, Region, type WorldRect } from "./groundShapes";
import type { LandmarkExtras } from "./landmarks";
import { closed, Drawing, frame, inDiscs, PI2, type At, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";
import { LINE_WIDTH } from "./wallLooks";

// Pyramid procedural landmarks: every lamp, wall niche, stone pillar, doorway sill, Tomb Gate vestibule feature and
// Pharaoh's Hall colonnade is derived from the active seed's LayeredMap and `pyramidLamps(layoutOf('pyramid'))`.
// All graphics are florr-style flat cel-shaded shapes with uniform dark outlines, zero shadows/gradients/glows, and
// kept compact or recessed into walls so 3x3 rooms remain open and readable.

const TOMB = {
    pale: "#dac18f",
    light: "#cbb07d",
    mid: "#b89c6a",
    dark: "#9a7f52",
    deep: "#6f5938",
    recess: "#3b2d1c",
    line: "#332515",
};
const SANC = {
    pale: "#a48e74",
    light: "#907b63",
    mid: "#7b6752",
    dark: "#5e4d3c",
    deep: "#423428",
    recess: "#231a12",
    line: "#1e160f",
};
const TRANS = {
    pale: "#bfaa86",
    light: "#ad9773",
    mid: "#a28d6b",
    dark: "#7f6c4f",
    deep: "#594833",
    recess: "#2d2217",
    line: "#2b2014",
};
const GOLD = {
    bright: "#e3bc58",
    mid: "#be9440",
    dark: "#8e6a27",
    line: "#3a270d",
};
const LAPIS = { light: "#5c8c8f", dark: "#3f6568" };
const FLAME = { outer: "#e8972b", inner: "#f8d358", core: "#fff2b0", bowl: "#382816" };

const quad = (own: (u: number, v: number) => Spot, l: number, t: number, r: number, b: number) =>
    closed([own(l, t), own(r, t), own(r, b), own(l, b)]);

/** Clips wall-top masonry (niches, stone pillar capitals, pylon buttresses) strictly inside the dark wall outline. */
function onWalls({ walls }: ZoneMap): (ctx: CanvasRenderingContext2D, area: WorldRect, paint: () => void) => void {
    const region = new Region(walls, LINE_WIDTH);
    return (ctx, area, paint) => {
        const part = region.innerPart(area);
        if (!part) return;
        ctx.save();
        if (!part.full) ctx.clip(part.path);
        paint();
        ctx.restore();
    };
}

/** Whether tile `(col, row)` is walkable floor (not wall `#` and in bounds). */
function isFloor(map: ZoneMap, col: number, row: number): boolean {
    const ch = map.tiles[row]?.[col];
    return ch !== undefined && ch !== "#";
}

/** Whether tile `(col, row)` belongs to the `sanctum` biome. */
function isSanctumTile(map: ZoneMap, col: number, row: number): boolean {
    return map.layers.biome(col, row) === "sanctum";
}

/** World coordinates of cell `(col, row)` center. */
function cellCenter(map: ZoneMap, col: number, row: number): Spot {
    return [(col + .5) * map.size - map.width / 2, (row + .5) * map.size - map.height / 2];
}

/** A compact flat-shaded Eternal Lamp / sunken bronze floor brazier (zero glow/gradient, clearly walkable over). */
function drawEternalLamp(drawing: Drawing, spot: Spot, sanctum: boolean, scale = 1): void {
    const [x, y] = spot, pal = sanctum ? SANC : TOMB, r = 78 * scale;
    // Octagonal inlaid stone collar
    drawing.add(pal.line, spot, r + 14, (path) => addPolygon(path, x, y, 8, Math.PI / 8, r + 8));
    drawing.add(pal.dark, spot, r + 4, (path) => addPolygon(path, x, y, 8, Math.PI / 8, r));
    // Four tiny cardinal bronze lugs
    drawing.add(GOLD.line, spot, r, (path) => {
        for (let k = 0; k < 4; k++) {
            const a = k * Math.PI / 2;
            addEllipse(path, x + r * .76 * Math.cos(a), y + r * .76 * Math.sin(a), 14 * scale, 14 * scale);
        }
    });
    // Antique bronze oil-basin rim
    drawing.add(GOLD.line, spot, r * .82, (path) => addEllipse(path, x, y, r * .74, r * .74));
    drawing.add(GOLD.mid, spot, r * .74, (path) => addEllipse(path, x, y, r * .64, r * .64));
    drawing.add(FLAME.bowl, spot, r * .52, (path) => addEllipse(path, x, y, r * .46, r * .46));
    // Stylized crisp flat 3-layer flame icon (no shadow, gradient or glow)
    const flame = (s: number) => (path: Path2D): void => {
        const w = 24 * scale * s, h = 34 * scale * s;
        path.moveTo(x, y - h);
        path.quadraticCurveTo(x + w, y - h * .15, x + w * .82, y + h * .42);
        path.quadraticCurveTo(x, y + h * .92, x - w * .82, y + h * .42);
        path.quadraticCurveTo(x - w, y - h * .15, x, y - h);
        path.closePath();
    };
    drawing.add(GOLD.line, spot, r * .55, flame(1.22));
    drawing.add(FLAME.outer, spot, r * .5, flame(1.0));
    drawing.add(FLAME.inner, spot, r * .4, flame(.66));
    drawing.add(FLAME.core, spot, r * .22, (path) => addEllipse(path, x, y + 4 * scale, 7 * scale, 8 * scale));
}

/** Framing quad-sconce sun ring used when a lamp coincides with the entrance checkpoint ring. */
function drawCheckpointLampCollar(drawing: Drawing, spot: Spot): void {
    const [x, y] = spot;
    drawing.add(TOMB.line, spot, 290, (path) => addPolygon(path, x, y, 8, Math.PI / 8, 266), 14);
    drawing.add(GOLD.mid, spot, 275, (path) => addPolygon(path, x, y, 8, Math.PI / 8, 256), 12);
    for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + k * Math.PI / 2;
        drawEternalLamp(drawing, [x + 258 * Math.cos(a), y + 258 * Math.sin(a)], false, .56);
    }
}

/**
 * A carved Wall Niche (壁龛) recessed into the wall (`top`) with a shallow flush stone sill on the floor (`floor`).
 * `spot` sits on the wall face; `intoWallAngle` points from the room into the solid wall.
 */
function drawWallNiche(
    floor: Drawing,
    top: Drawing,
    spot: Spot,
    intoWallAngle: number,
    sanctum: boolean,
    variant: number,
    grand = false
): void {
    const own = frame(spot, intoWallAngle), pal = sanctum ? SANC : TOMB;
    const hw = grand ? 148 : 112, depth = grand ? 155 : 128, reach = hw + depth + 40;
    // Shallow flush floor sill just inside the room edge (soft tone, no heavy barrier outline)
    floor.add(pal.dark, own(-18, 0), hw + 30, quad(own, -36, -hw, 4, hw));
    floor.add(pal.mid, own(-18, 0), hw + 24, quad(own, -28, -hw + 8, 4, hw - 8));
    // Recessed masonry niche frame inside the solid wall (drawn in paintTop)
    top.add(pal.line, own(depth * .5, 0), reach, quad(own, 14, -hw - 16, depth + 22, hw + 16));
    top.add(pal.light, own(depth * .5, 0), reach, quad(own, 22, -hw - 6, depth + 12, hw + 6));
    top.add(pal.recess, own(depth * .5, 0), reach, quad(own, 22, -hw + 18, depth - 14, hw - 18));
    // Carved relic inside the recessed wall alcove
    const mid = own(depth * .48, 0);
    if (variant === 0) {
        // Canopic vessel silhouette with banded collar
        top.add(GOLD.line, mid, 68, (path) => addEllipse(path, mid[0], mid[1], 44, 34, intoWallAngle));
        top.add(grand ? GOLD.mid : TOMB.pale, mid, 58, (path) => addEllipse(path, mid[0], mid[1], 36, 26, intoWallAngle));
        top.add(LAPIS.light, mid, 46, quad(own, depth * .48 - 10, -25, depth * .48 + 10, 25));
        top.add(GOLD.bright, mid, 30, (path) => addEllipse(path, ...own(depth * .68, 0), 14, 14));
    } else if (variant === 1) {
        // Stepped sun-tablet / carved stele
        top.add(GOLD.line, mid, 82, quad(own, depth * .24, -54, depth * .76, 54));
        top.add(sanctum ? GOLD.dark : GOLD.mid, mid, 72, quad(own, depth * .3, -46, depth * .7, 46));
        top.add(GOLD.bright, mid, 42, (path) => addEllipse(path, ...own(depth * .5, 0), 22, 22));
        top.add(pal.recess, mid, 54, (path) => {
            for (const s of [-1, 1]) addLine(path, [own(depth * .34, s * 32), own(depth * .66, s * 32)]);
        }, 6);
    } else {
        // Twin scarab-seal offering discs on a lapis runner
        top.add(LAPIS.dark, mid, 78, quad(own, depth * .32, -62, depth * .68, 62));
        for (const s of [-1, 1]) {
            const p = own(depth * .5, s * 34);
            top.add(GOLD.line, p, 32, (path) => addEllipse(path, p[0], p[1], 24, 20, intoWallAngle));
            top.add(GOLD.bright, p, 24, (path) => addEllipse(path, p[0], p[1], 16, 13, intoWallAngle));
        }
    }
}

/** A monumental flat fluted Stone Pillar Capital (石柱) painted on top of a solid 1x1 wall pier or hall jamb. */
function drawWallPillarCapital(top: Drawing, spot: Spot, sanctum: boolean, r = 156, octBase = false, mixed = false): void {
    const [x, y] = spot, pal = mixed ? TRANS : sanctum ? SANC : TOMB;
    // Abacus plate (octagonal on doorway jambs so it fits inside rounded wall corners without clipping)
    const abacus = (rad: number) => (path: Path2D): void => {
        if (octBase) addPolygon(path, x, y, 8, Math.PI / 8, rad);
        else path.rect(x - rad, y - rad, 2 * rad, 2 * rad);
    };
    top.add(pal.line, spot, r + 24, abacus(r + 12));
    top.add(pal.dark, spot, r + 10, abacus(r));
    // Octagonal lotus-fluted capital drum
    top.add(pal.line, spot, r, (path) => addPolygon(path, x, y, 8, Math.PI / 8, r * .84));
    top.add(pal.light, spot, r, (path) => addPolygon(path, x, y, 8, Math.PI / 8, r * .74));
    // Eight carved radial lotus petals
    top.add(pal.line, spot, r, (path) => {
        for (let k = 0; k < 8; k++) {
            const a = k * PI2 / 8;
            addLine(path, [[x + r * .28 * Math.cos(a), y + r * .28 * Math.sin(a)], [x + r * .72 * Math.cos(a), y + r * .72 * Math.sin(a)]]);
        }
    }, 7);
    // Central carved boss (antique gold in sanctum/transition piers, sandstone pale in tombway)
    top.add(pal.line, spot, r * .4, (path) => addEllipse(path, x, y, r * .33, r * .33));
    top.add(sanctum || mixed ? GOLD.mid : pal.pale, spot, r * .3, (path) => addEllipse(path, x, y, r * .23, r * .23));
}

/**
 * Carved stone doorway pier capping a Tombway/Sanctum transition jamb (`paintTop`, clipped inside `innerPart`).
 * Terminates both the sanctum gold cornice and tombway sandstone cornice cleanly into a wall-to-wall stone joint.
 */
function drawTransitionJambPier(top: Drawing, jambSpot: Spot, intoDoorAngle: number): void {
    const own = frame(jambSpot, intoDoorAngle);
    // Full wall-to-wall stone pier cap covering the entire rounded jamb nose (clipped cleanly by `innerPart`)
    top.add(TRANS.line, own(70, 0), 380, quad(own, -50, -320, 200, 320));
    top.add(TRANS.deep, own(70, 0), 380, quad(own, -36, -320, 200, 320));
    // Octagonal lotus pillar capital centered strictly inside `innerPart` on all 8 sides (zero clipping)
    drawWallPillarCapital(top, own(-18, 0), false, 108, true, true);
}

/** Compact flat corner stone pilaster plinth tucked cleanly into open hall corners. */
function drawCornerPilaster(floor: Drawing, spot: Spot, sanctum: boolean, r = 64): void {
    const [x, y] = spot, pal = sanctum ? SANC : TOMB;
    floor.add(pal.line, spot, r + 12, (path) => addPolygon(path, x, y, 8, Math.PI / 8, r + 7));
    floor.add(pal.dark, spot, r + 4, (path) => addPolygon(path, x, y, 8, Math.PI / 8, r));
    floor.add(pal.mid, spot, r * .7, (path) => addEllipse(path, x, y, r * .62, r * .62));
}

/** Flat recessed stone doorway threshold inlaid flush wall-to-wall across a 1-cell passage (clipped under walls). */
function drawDoorThreshold(
    floor: Drawing,
    spot: Spot,
    verticalPassage: boolean,
    sanctum: boolean,
    grand = false,
    transition = false
): void {
    const own = frame(spot, verticalPassage ? Math.PI / 2 : 0);
    const pal = transition ? TRANS : sanctum ? SANC : TOMB;
    const across = 420, along = grand ? 84 : transition ? 72 : 58;
    floor.add(pal.dark, spot, across + 20, quad(own, -along - 5, -across, along + 5, across));
    floor.add(pal.mid, spot, across + 14, quad(own, -along + 5, -across + 8, along - 5, across - 8));
    floor.add(pal.dark, spot, across, (path) => {
        addLine(path, [own(0, -across + 20), own(0, across - 20)]);
        if (grand || transition) {
            addLine(path, [own(-along * .52, -across + 24), own(-along * .52, across - 24)]);
            addLine(path, [own(along * .52, -across + 24), own(along * .52, across - 24)]);
        }
    }, 6);
    if (grand || transition) {
        floor.add(GOLD.mid, spot, 42, (path) => addPolygon(path, spot[0], spot[1], 4, 0, grand ? 22 : 16));
    }
}

/** Procedural maze landmarks across all 13x13 rooms, wall piers, doorways, and every eternal lamp from `pyramidLamps`. */
export function pyramidWays(_at: At, map: ZoneMap, extras?: LandmarkExtras): Landmark {
    const floor = new Drawing(), over = new Drawing(), top = new Drawing(), wall = onWalls(map);
    const discs: Disc[] = [];
    const lamps = extras?.lamps ?? [];
    const seed = extras?.layout ?? 0;
    const size = map.tiles.length;
    const rooms = Math.floor((size - 3) / 4);
    const halfCell = map.size * .5;

    // Index lamp cells so we know which regular rooms have lamps
    const lampSet = new Set<string>();
    for (const lamp of lamps) {
        const col = Math.floor((lamp.x + map.width / 2) / map.size);
        const row = Math.floor((lamp.y + map.height / 2) / map.size);
        lampSet.add(`${col},${row}`);
    }

    // 1. Inspect every regular 3x3 room dynamically from `map.tiles` and `map.layers`
    for (let ry = 0; ry < rooms; ry++) for (let rx = 0; rx < rooms; rx++) {
        const col = 3 + rx * 4, row = 3 + ry * 4;
        if (!isFloor(map, col, row)) continue;
        const area = map.layers.area(col, row);
        const placeName = area.name?.en;
        if (placeName === "Pharaoh's Hall" || placeName === "Tomb Gate") continue;

        const [cx, cy] = cellCenter(map, col, row);
        const sanctum = area.biome === "sanctum";
        const ultra = area.difficulty >= 6;
        const hasLamp = lampSet.has(`${col},${row}`);

        const openN = isFloor(map, col, row - 2);
        const openS = isFloor(map, col, row + 2);
        const openW = isFloor(map, col - 2, row);
        const openE = isFloor(map, col + 2, row);
        const doorMask = (openN ? 1 : 0) | (openE ? 2 : 0) | (openS ? 4 : 0) | (openW ? 8 : 0);

        // Flat wall-to-wall doorway threshold slabs (drawn on E and S doors once each) + transition jamb piers
        if (openE && rx + 1 < rooms) {
            const nbArea = map.layers.area(col + 4, row);
            const nbName = nbArea.name?.en;
            if (nbName !== "Pharaoh's Hall" && nbName !== "Tomb Gate") {
                const nbSanctum = nbArea.biome === "sanctum";
                const transition = sanctum !== nbSanctum;
                const dSpot = cellCenter(map, col + 2, row);
                drawDoorThreshold(floor, dSpot, false, sanctum && nbSanctum, false, transition);
                if (transition) {
                    if (!isFloor(map, col + 2, row - 1)) drawTransitionJambPier(top, cellCenter(map, col + 2, row - 1), Math.PI / 2);
                    if (!isFloor(map, col + 2, row + 1)) drawTransitionJambPier(top, cellCenter(map, col + 2, row + 1), -Math.PI / 2);
                }
                discs.push({ x: dSpot[0], y: dSpot[1], r: 165 });
            }
        }
        if (openS && ry + 1 < rooms) {
            const nbArea = map.layers.area(col, row + 4);
            const nbName = nbArea.name?.en;
            if (nbName !== "Pharaoh's Hall" && nbName !== "Tomb Gate") {
                const nbSanctum = nbArea.biome === "sanctum";
                const transition = sanctum !== nbSanctum;
                const dSpot = cellCenter(map, col, row + 2);
                drawDoorThreshold(floor, dSpot, true, sanctum && nbSanctum, false, transition);
                if (transition) {
                    if (!isFloor(map, col - 1, row + 2)) drawTransitionJambPier(top, cellCenter(map, col - 1, row + 2), 0);
                    if (!isFloor(map, col + 1, row + 2)) drawTransitionJambPier(top, cellCenter(map, col + 1, row + 2), Math.PI);
                }
                discs.push({ x: dSpot[0], y: dSpot[1], r: 165 });
            }
        }

        // Ultra dead-end vault floor seal (restrained octagonal bronze-trimmed medallion)
        if (ultra) {
            const pal = sanctum ? SANC : TOMB;
            floor.add(pal.line, [cx, cy], 270, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 250), 10);
            floor.add(pal.dark, [cx, cy], 255, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 242));
            floor.add(pal.mid, [cx, cy], 195, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 184));
            floor.add(GOLD.dark, [cx, cy], 210, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 206), 7);
            discs.push({ x: cx, y: cy, r: 280 });
        }

        // Wall Niches on closed cardinal walls (recessed cleanly into walls via paintTop!)
        const closedWalls: readonly { open: boolean; dir: number; spot: Spot; angle: number }[] = [
            { open: openN, dir: 0, spot: [cx, cy - 3 * halfCell], angle: -Math.PI / 2 },
            { open: openE, dir: 1, spot: [cx + 3 * halfCell, cy], angle: 0 },
            { open: openS, dir: 2, spot: [cx, cy + 3 * halfCell], angle: Math.PI / 2 },
            { open: openW, dir: 3, spot: [cx - 3 * halfCell, cy], angle: Math.PI },
        ];
        const closedList = closedWalls.filter((w) => !w.open);
        let placedNiche = false;
        for (const w of closedList) {
            const roll = hash(rx * 17 + ry, w.dir + doorMask * 7, 3101 + (seed & 0x7fff));
            if (ultra || roll < .56) {
                const variant = Math.floor(hash(rx + w.dir * 5, ry + doorMask, 3121) * 3);
                drawWallNiche(floor, top, w.spot, w.angle, sanctum, variant, ultra);
                placedNiche = true;
            }
        }
        // Guarantee unlit rooms with closed walls still show at least one carved wall niche
        if (!placedNiche && !hasLamp && closedList.length > 0) {
            const pick = closedList[Math.floor(hash(rx, ry, 3137 + (seed & 0x7fff)) * closedList.length)];
            const variant = Math.floor(hash(rx, ry, 3149) * 3);
            drawWallNiche(floor, top, pick.spot, pick.angle, sanctum, variant, false);
        }
    }

    // 2. Monumental Stone Pillar Capitals (`paintTop`) on solid 1x1 wall piers between rooms.
    // Every mixed Tombway/Sanctum corner pier receives a transitional stone pillar so material junctions land cleanly on a column.
    for (let py = 0; py < rooms - 1; py++) for (let px = 0; px < rooms - 1; px++) {
        const col = 5 + px * 4, row = 5 + py * 4;
        if (isFloor(map, col, row)) continue; // merged interior of Pharaoh's Hall
        let hallRooms = 0, hasSanctum = false, hasTombway = false;
        for (const ry of [py, py + 1]) for (const rx of [px, px + 1]) {
            const rArea = map.layers.area(3 + rx * 4, 3 + ry * 4);
            if (rArea.name?.en === "Pharaoh's Hall") hallRooms++;
            if (rArea.biome === "sanctum") hasSanctum = true;
            else hasTombway = true;
        }
        if (hallRooms === 1) continue; // Pharaoh's Hall crowns its 4 outer corner piers with larger royal pillars
        const openSides =
            (isFloor(map, col - 1, row) ? 1 : 0) +
            (isFloor(map, col + 1, row) ? 1 : 0) +
            (isFloor(map, col, row - 1) ? 1 : 0) +
            (isFloor(map, col, row + 1) ? 1 : 0);
        const mixed = hasSanctum && hasTombway;
        if (mixed || openSides >= 2 || hash(px, py, 3163 + (seed & 0x7fff)) < .45) {
            const spot = cellCenter(map, col, row);
            const sanctum = hasSanctum && !hasTombway;
            drawWallPillarCapital(top, spot, sanctum, mixed ? 172 : openSides >= 3 ? 162 : 148, !mixed && openSides >= 2, mixed);
        }
    }

    // 3. Eternal Lamps (长明灯) strictly at every coordinate from `pyramidLamps(layoutOf('pyramid'))`.
    // Painted in `paintOver` so lamps inside Tomb Gate and Pharaoh's Hall render cleanly above hall runners & dais.
    for (const lamp of lamps) {
        const spot: Spot = [lamp.x, lamp.y];
        const onCheckpoint = map.checkpoints.some((cp) => (cp.x - lamp.x) ** 2 + (cp.y - lamp.y) ** 2 < 220 * 220);
        if (onCheckpoint) {
            drawCheckpointLampCollar(over, spot);
            discs.push({ x: lamp.x, y: lamp.y, r: 300 });
            continue;
        }
        const sanctum = map.at(lamp.x, lamp.y)?.area?.biome === "sanctum";
        drawEternalLamp(over, spot, sanctum, 1);
        discs.push({ x: lamp.x, y: lamp.y, r: 108 });
    }

    return {
        x: 0,
        y: 0,
        reach: map.width * .6,
        covers: inDiscs(discs),
        paint: (ctx, area) => floor.paint(ctx, area),
        paintOver: (ctx, area) => over.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Tomb Gate (塔门前厅): 11x3 entry vestibule with ceremonial sandstone runner, arrival dais, dynamic doors/niches and south pylon crown. */
function tombGate(_middle: Spot, _at: At, map: ZoneMap): Landmark {
    const floor = new Drawing(), top = new Drawing(), wall = onWalls(map);
    const discs: Disc[] = [];
    // Anchor the 11x3 vestibule strictly on the entrance cell so protruding open doorway cells never skew alignment.
    const cp = map.checkpoints[0];
    const entryCol = cp ? cp.col : Math.floor(map.tiles[0].length / 2);
    const entryRow = cp ? cp.row : map.tiles.length - 4;
    const minCol = entryCol - 5, maxCol = entryCol + 5;
    const minRow = entryRow - 1, maxRow = entryRow + 1;
    const cx = ((minCol + maxCol + 1) * .5) * map.size - map.width / 2;
    const cy = ((minRow + maxRow + 1) * .5) * map.size - map.height / 2;
    const halfW = ((maxCol - minCol + 1) * map.size) * .5;
    const halfH = ((maxRow - minRow + 1) * map.size) * .5;

    // Flat sandstone ceremonial runner spanning the 11x3 vestibule
    const runnerW = halfW - 220, runnerH = halfH - 220;
    floor.add(TOMB.dark, [cx, cy], halfW, (path) => path.rect(cx - runnerW, cy - runnerH, 2 * runnerW, 2 * runnerH));
    floor.add(TOMB.light, [cx, cy], halfW, (path) => path.rect(cx - runnerW + 46, cy - runnerH + 46, 2 * runnerW - 92, 2 * runnerH - 92));
    // Muted lapis & ochre geometric fret border along top & bottom of runner
    floor.add(LAPIS.dark, [cx, cy], halfW, (path) => {
        for (const s of [-1, 1]) {
            const y = cy + s * (runnerH - 23);
            addLine(path, [[cx - runnerW + 40, y], [cx + runnerW - 40, y]]);
        }
    }, 14);
    floor.add(GOLD.mid, [cx, cy], halfW, (path) => {
        for (let x = cx - runnerW + 140; x <= cx + runnerW - 140; x += 280) {
            for (const s of [-1, 1]) addPolygon(path, x, cy + s * (runnerH - 23), 4, 0, 14);
        }
    });
    discs.push({ x: cx, y: cy, r: 900 });

    // Stepped octagonal arrival court framing the entrance dome at (cx, cy)
    const entry = map.checkpoints[0] ? ([map.checkpoints[0].x, map.checkpoints[0].y] as Spot) : ([cx, cy] as Spot);
    floor.add(TOMB.line, entry, 520, (path) => addPolygon(path, entry[0], entry[1], 8, Math.PI / 8, 490), 12);
    floor.add(TOMB.mid, entry, 490, (path) => addPolygon(path, entry[0], entry[1], 8, Math.PI / 8, 480));
    floor.add(TOMB.pale, entry, 360, (path) => addPolygon(path, entry[0], entry[1], 8, Math.PI / 8, 345));

    // Eastern sun-compass inlay balancing the western Wastes return portal
    const eastAlcove: Spot = [cx + 2000, cy];
    floor.add(TOMB.line, eastAlcove, 310, (path) => addPolygon(path, eastAlcove[0], eastAlcove[1], 8, Math.PI / 8, 286), 10);
    floor.add(TOMB.mid, eastAlcove, 290, (path) => addPolygon(path, eastAlcove[0], eastAlcove[1], 8, Math.PI / 8, 276));
    floor.add(GOLD.dark, eastAlcove, 260, (path) => {
        for (let k = 0; k < 8; k++) {
            const a = k * PI2 / 8;
            addLine(path, [[eastAlcove[0] + 108 * Math.cos(a), eastAlcove[1] + 108 * Math.sin(a)], [eastAlcove[0] + 245 * Math.cos(a), eastAlcove[1] + 245 * Math.sin(a)]]);
        }
    }, 10);
    discs.push({ x: eastAlcove[0], y: eastAlcove[1], r: 340 });

    // Dynamic north wall exits (cols minCol+1, minCol+5, minCol+9) & east/west exits derived from `map.tiles`
    const northCols = [minCol + 1, minCol + 5, minCol + 9];
    for (let i = 0; i < northCols.length; i++) {
        const dc = northCols[i];
        const doorRow = minRow - 1;
        const dSpot = cellCenter(map, dc, doorRow);
        if (isFloor(map, dc, doorRow)) {
            const transition = isSanctumTile(map, dc, doorRow - 1);
            drawDoorThreshold(floor, dSpot, true, false, true, transition);
            discs.push({ x: dSpot[0], y: dSpot[1], r: 165 });
            // Flanking jamb pillar capitals (or transition doorway piers if opening into Sanctum)
            for (const sc of [-1, 1]) {
                if (isFloor(map, dc + sc, doorRow)) continue;
                const jSpot = cellCenter(map, dc + sc, doorRow);
                if (transition) drawTransitionJambPier(top, jSpot, sc < 0 ? 0 : Math.PI);
                else drawWallPillarCapital(top, jSpot, false, 150, true);
            }
        } else {
            const wallFace: Spot = [dSpot[0], cy - halfH];
            drawWallNiche(floor, top, wallFace, -Math.PI / 2, false, i % 3, true);
        }
    }
    for (const [dc, side, angle] of [[minCol - 1, -1, Math.PI], [maxCol + 1, 1, 0]] as const) {
        const midRow = minRow + 1;
        if (isFloor(map, dc, midRow)) {
            const dSpot = cellCenter(map, dc, midRow);
            const transition = isSanctumTile(map, dc + side, midRow);
            drawDoorThreshold(floor, dSpot, false, false, true, transition);
            discs.push({ x: dSpot[0], y: dSpot[1], r: 165 });
            if (transition) {
                if (!isFloor(map, dc, midRow - 1)) drawTransitionJambPier(top, cellCenter(map, dc, midRow - 1), Math.PI / 2);
                if (!isFloor(map, dc, midRow + 1)) drawTransitionJambPier(top, cellCenter(map, dc, midRow + 1), -Math.PI / 2);
            }
        } else {
            drawWallNiche(floor, top, [cx + side * halfW, cy], angle, false, 1, false);
        }
    }

    // Monumental South Pylon Crown (`paintTop`) framing the southern vestibule wall
    const southFaceY = cy + halfH;
    for (const sx of [-1, 1]) {
        const pylonSpot: Spot = [cx + sx * 1650, southFaceY + 340];
        const own = frame(pylonSpot, 0);
        top.add(TOMB.line, pylonSpot, 960, quad(own, -860, -250, 860, 250));
        top.add(TOMB.deep, pylonSpot, 900, quad(own, -830, -220, 830, 220));
        top.add(TOMB.mid, pylonSpot, 780, quad(own, -720, -145, 720, 145));
        top.add(GOLD.mid, pylonSpot, 680, quad(own, -620, -42, 620, 42));
        for (const u of [-460, 460]) drawWallPillarCapital(top, own(u, 0), false, 140);
    }
    // Original flat winged-sun relief centerpiece on the south vestibule wall
    const crest: Spot = [cx, southFaceY + 260];
    const cOwn = frame(crest, 0);
    top.add(TOMB.line, crest, 560, closed([cOwn(-480, -35), cOwn(-140, -90), cOwn(140, -90), cOwn(480, -35), cOwn(360, 70), cOwn(-360, 70)]));
    top.add(LAPIS.light, crest, 520, closed([cOwn(-440, -24), cOwn(-130, -72), cOwn(130, -72), cOwn(440, -24), cOwn(335, 54), cOwn(-335, 54)]));
    top.add(GOLD.line, crest, 130, (path) => addEllipse(path, crest[0], crest[1], 92, 92));
    top.add(GOLD.bright, crest, 110, (path) => addEllipse(path, crest[0], crest[1], 76, 76));

    // Engaged corner pilasters in the 4 vestibule corners (clear of rounded corners)
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        drawCornerPilaster(floor, [cx + sx * (halfW - 210), cy + sy * (halfH - 210)], false, 72);
    }

    return {
        x: cx,
        y: cy,
        reach: halfW + 1200,
        covers: inDiscs(discs),
        paint: (ctx, area) => floor.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Pharaoh's Hall (法老大厅): 11x11 Boss sanctuary with central Sun-Disc Dais, corner lamp plinths, and dynamic doors/niches/pillars. */
function pharaohsHall(_middle: Spot, _at: At, map: ZoneMap): Landmark {
    const floor = new Drawing(), top = new Drawing(), wall = onWalls(map);
    const discs: Disc[] = [];
    const ownCells = map.cells.filter((c) => c.area.name?.en === "Pharaoh's Hall");
    const minCol = Math.min(...ownCells.map((c) => c.col));
    const maxCol = Math.max(...ownCells.map((c) => c.col));
    const minRow = Math.min(...ownCells.map((c) => c.row));
    const maxRow = Math.max(...ownCells.map((c) => c.row));
    const cx = map.boss.x, cy = map.boss.y;
    const halfW = ((maxCol - minCol + 1) * map.size) * .5;
    const halfH = ((maxRow - minRow + 1) * map.size) * .5;

    // 1. Processional square perimeter channels connecting the four corner brazier plinths
    const ring = 2000;
    floor.add(SANC.dark, [cx, cy], ring + 260, (path) => path.rect(cx - ring, cy - ring, ring * 2, ring * 2), 86);
    floor.add(SANC.mid, [cx, cy], ring + 240, (path) => path.rect(cx - ring, cy - ring, ring * 2, ring * 2), 52);
    floor.add(GOLD.dark, [cx, cy], ring + 220, (path) => path.rect(cx - ring, cy - ring, ring * 2, ring * 2), 10);

    // 2. Four corner octagonal brazier dais plinths at (+-2000, +-2000) framing the 4 corner eternal lamps
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        const p: Spot = [cx + sx * ring, cy + sy * ring];
        floor.add(SANC.line, p, 360, (path) => addPolygon(path, p[0], p[1], 8, Math.PI / 8, 340), 12);
        floor.add(SANC.dark, p, 340, (path) => addPolygon(path, p[0], p[1], 8, Math.PI / 8, 332));
        floor.add(SANC.mid, p, 260, (path) => addPolygon(path, p[0], p[1], 8, Math.PI / 8, 245));
        floor.add(GOLD.dark, p, 270, (path) => addPolygon(path, p[0], p[1], 8, Math.PI / 8, 265), 8);
        discs.push({ x: p[0], y: p[1], r: 380 });
    }

    // 3. Central Royal Sun-Disc Dais (restrained flat granite & antique gold so Boss warnings always dominate)
    floor.add(SANC.line, [cx, cy], 1320, (path) => addEllipse(path, cx, cy, 1280, 1280), 16);
    floor.add(SANC.dark, [cx, cy], 1280, (path) => addEllipse(path, cx, cy, 1272, 1272));
    floor.add(SANC.mid, [cx, cy], 1160, (path) => addEllipse(path, cx, cy, 1140, 1140));
    floor.add(GOLD.dark, [cx, cy], 1170, (path) => addEllipse(path, cx, cy, 1140, 1140), 12);
    // Twelve crisp flat radiating sun-rays between inner and outer rings
    for (let k = 0; k < 12; k++) {
        const a = k * PI2 / 12;
        const own = frame([cx, cy], a);
        const ray = closed([own(455, -48), own(1085, 0), own(455, 48)]);
        floor.add(k % 2 === 0 ? GOLD.mid : SANC.pale, [cx, cy], 1120, ray);
        floor.add(SANC.line, [cx, cy], 1120, ray, 8);
    }
    floor.add(SANC.line, [cx, cy], 480, (path) => addPolygon(path, cx, cy, 12, Math.PI / 12, 460));
    floor.add(SANC.light, [cx, cy], 455, (path) => addPolygon(path, cx, cy, 12, Math.PI / 12, 444));
    floor.add(GOLD.dark, [cx, cy], 320, (path) => addEllipse(path, cx, cy, 305, 305), 10);
    discs.push({ x: cx, y: cy, r: 1340 });

    // 4. Dynamic 4-side perimeter doors, royal shrine niches, and flanking wall-top lotus pillars
    const slots = [1, 5, 9];
    const sides: readonly {
        readonly horiz: boolean;
        readonly doorCoord: number;
        readonly wallFace: number;
        readonly angle: number;
    }[] = [
        { horiz: true, doorCoord: minRow - 1, wallFace: cy - halfH, angle: -Math.PI / 2 },
        { horiz: true, doorCoord: maxRow + 1, wallFace: cy + halfH, angle: Math.PI / 2 },
        { horiz: false, doorCoord: minCol - 1, wallFace: cx - halfW, angle: Math.PI },
        { horiz: false, doorCoord: maxCol + 1, wallFace: cx + halfW, angle: 0 },
    ];
    sides.forEach(({ horiz, doorCoord, wallFace, angle }, sideIdx) => {
        slots.forEach((off, idx) => {
            const dc = horiz ? minCol + off : doorCoord;
            const dr = horiz ? doorCoord : minRow + off;
            const dSpot = cellCenter(map, dc, dr);
            if (isFloor(map, dc, dr)) {
                const outCol = horiz ? dc : dc + Math.round(Math.cos(angle));
                const outRow = horiz ? dr + Math.round(Math.sin(angle)) : dr;
                const transition = !isSanctumTile(map, outCol, outRow);
                drawDoorThreshold(floor, dSpot, horiz, true, true, transition);
                discs.push({ x: dSpot[0], y: dSpot[1], r: 220 });
                // Twin monumental pillar capitals (or transition piers) framing every open Hall doorway
                for (const s of [-1, 1]) {
                    const jc = horiz ? dc + s : dc;
                    const jr = horiz ? dr : dr + s;
                    if (isFloor(map, jc, jr)) continue;
                    const jSpot = cellCenter(map, jc, jr);
                    if (transition) drawTransitionJambPier(top, jSpot, horiz ? (s < 0 ? 0 : Math.PI) : (s < 0 ? Math.PI / 2 : -Math.PI / 2));
                    else drawWallPillarCapital(top, jSpot, true, 162, true);
                }
            } else {
                const faceSpot: Spot = horiz ? [dSpot[0], wallFace] : [wallFace, dSpot[1]];
                drawWallNiche(floor, top, faceSpot, angle, true, (sideIdx + idx) % 3, true);
                // Engaged wall-side square pilaster plinth flanking each shrine niche
                for (const s of [-1, 1]) {
                    const p: Spot = horiz ? [dSpot[0] + s * 420, wallFace - Math.sign(Math.sin(angle)) * 95] : [wallFace - Math.sign(Math.cos(angle)) * 95, dSpot[1] + s * 420];
                    drawCornerPilaster(floor, p, true, 74);
                }
            }
        });
    });

    // Corner wall-top royal pillar capitals anchoring the 4 hall corners
    for (const sc of [minCol - 1, maxCol + 1]) for (const sr of [minRow - 1, maxRow + 1]) {
        if (!isFloor(map, sc, sr)) drawWallPillarCapital(top, cellCenter(map, sc, sr), true, 200);
    }

    return {
        x: cx,
        y: cy,
        reach: Math.max(halfW, halfH) + 1200,
        covers: inDiscs(discs),
        paint: (ctx, area) => floor.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

export const PYRAMID_LANDMARKS: LandmarkMakers = {
    "Tomb Gate": tombGate,
    "Pharaoh's Hall": pharaohsHall,
};
