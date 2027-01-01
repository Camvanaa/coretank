import { EXPEDITION } from './catalog/expedition';
import { buildPyramid } from './catalog/pyramidMap';
import { DOMES } from './expedition';
import { DomeGrid, type Dome } from './domes';
import { readLayers, type Area, type LayeredMap, type ZoneId } from './layeredMap';
import { WallOutline } from './wallOutline';
import { wavyOutline } from './wavyOutline';
import { seamsOf, type SeamSide } from './world';

export type Zone = typeof EXPEDITION.zones[number];
/** A cell of ground: `E` entrance, `C` checkpoint, `B` Boss arena, `=` shortcut, `.` anything else. The lakes list `~`, water. `depth` is how far into the map it is: from 0 to 1 by difficulty, and 1 in the arena. */
export interface Cell { tile: string; x: number; y: number; col: number; row: number; depth: number; area: Area }

const layouts = new Map<ZoneId, number>();

export function layoutOf(zone: ZoneId): number {
    return layouts.get(zone) ?? 0;
}

export function setLayout(zone: ZoneId, seed: number): void {
    const next = Number.isFinite(seed) ? Math.trunc(seed) : 0;
    if (layoutOf(zone) === next) return;
    layouts.set(zone, next);
    maps.delete(zone);
    overviews.delete(zone);
    checkpoints.delete(zone);
}

function mapOf(zone: Zone): LayeredMap {
    if (zone.id === 'pyramid') {
        const seed = layoutOf('pyramid');
        return seed === 0 ? zone.map : buildPyramid(seed);
    }
    return zone.map;
}

/** The ground from the entrance on. The order of the cells numbers the checkpoints. */
function groundOf(zone: Zone, map: LayeredMap = mapOf(zone)) {
    const layers = readLayers(map), {tiles} = layers;
    const size = EXPEDITION.cellSize, cols = tiles[0].length, width = cols * size, height = tiles.length * size;
    const areaDepth = (area: Area) => Math.min(1, area.difficulty/zone.rarities[1]);
    const grid: (Cell | undefined)[][] = tiles.map(() => []);
    const cells: Cell[] = [];
    for (const [row,line] of tiles.entries()) for (let col = 0; col < cols; col++) if (line[col] === 'E') visit(col, row);
    function visit(col: number, row: number) {
        const tile = tiles[row]?.[col];
        if (!tile || tile === '#' || tile === '~' || grid[row][col]) return;
        const x = (col+.5)*size-width/2, y = (row+.5)*size-height/2;
        const area = layers.area(col,row);
        cells.push(grid[row][col] = {col,row,tile,x,y,depth:tile === 'B' ? 1 : areaDepth(area),area});
    }
    for (const {col,row} of cells) { visit(col+1,row); visit(col-1,row); visit(col,row+1); visit(col,row-1); }
    return {layers, grid, cells, areaDepth, checkpoints: cells.filter(c => c.tile === 'E' || c.tile === 'C')};
}

const checkpoints = new Map<string, readonly Cell[]>();
/** For a process that does not run this map: without its walls, which take far longer and much more memory. */
export function checkpointsOf(id: Zone["id"]): readonly Cell[] {
    let list = maps.get(id)?.checkpoints ?? overviews.get(id)?.checkpoints ?? checkpoints.get(id);
    if (!list) checkpoints.set(id, list = groundOf(EXPEDITION.zones.find(zone => zone.id === id)!).checkpoints);
    return list;
}

export function parseZoneMap(zone: Zone) {
    const map: LayeredMap = mapOf(zone), {layers, grid, cells, areaDepth, checkpoints} = groundOf(zone, map), {tiles} = layers;
    const size = EXPEDITION.cellSize, cols = tiles[0].length;
    const width = cols * size, height = tiles.length * size;
    const {left, top, original} = map.pad ?? {left: 0, top: 0, original: cols};
    const planOrigin = {x: left*size-width/2, y: top*size-height/2};
    const planCenter = {x: planOrigin.x+original*size/2, y: planOrigin.y+original*size/2};
    const fromPlan = (col: number, row: number) => [planOrigin.x+col*size, planOrigin.y+row*size] as const;
    const toPlan = (x: number, y: number) => [(x-planOrigin.x)/size, (y-planOrigin.y)/size] as const;
    const domes: Dome[] = checkpoints.map(({x,y}) => ({x,y,kind:'gate',...DOMES.gate}));
    if (map.stage) domes.push({x:map.stage[0]*size-width/2, y:map.stage[1]*size-height/2, kind:'stage', ...DOMES.stage});
    const domeGrid = new DomeGrid(domes, width, height, size);
    const domeAt = (x: number, y: number) => domeGrid.at(x, y);
    const portals = map.portals.map(({to,at:[col,row]}) => ({to, x:(col+.5)*size-width/2, y:(row+.5)*size-height/2}));
    function at(x: number, y: number) {
        return grid[Math.floor((y+height/2)/size)]?.[Math.floor((x+width/2)/size)];
    }
    /** The Boss appears in the centre, sees `radius` far, and resets when nobody is that close. */
    const boss = { x: map.boss.col*size-width/2, y: map.boss.row*size-height/2, radius: map.boss.radius };
    const arena = cells.filter(c => c.tile === 'B');
    /** Whether a point is in the Boss arena, or at most `margin` away from it. */
    function inBossArena(x: number, y: number, margin = 0) {
        return arena.some(c => Math.max(0,Math.abs(x-c.x)-size/2)**2 + Math.max(0,Math.abs(y-c.y)-size/2)**2 <= margin**2);
    }
    const {waves = 1} = map, seams = seamsOf(zone.id, width);
    const outline = (solid: string) => wavyOutline(tiles, size, solid, waves, true, planCenter, seams);
    /** Stops everything. */
    const walls = outline('#');
    /** Stops tanks and mobs on the ground: the walls and the water, in one outline. */
    const shores = tiles.some(line => line.includes('~')) ? outline('#~') : walls;
    /** Stops mobs on the ground, which do not enter shortcuts either. */
    const mobWalls = tiles.some(line => line.includes('=')) ? outline('#~=') : shores;
    /** The water that has a mob of its own, by lake. */
    const lakes = map.lakes.map(({at, mob, most}) => {
        const water = new Map<string, Cell>();
        const fill = (col: number, row: number) => {
            const key = `${col}:${row}`, area = layers.area(col,row);
            if (tiles[row]?.[col] !== '~' || water.has(key)) return;
            water.set(key, {col,row,tile:'~',x:(col+.5)*size-width/2,y:(row+.5)*size-height/2,depth:areaDepth(area),area});
        };
        fill(at[0], at[1]);
        for (const {col,row} of water.values()) { fill(col+1,row); fill(col-1,row); fill(col,row+1); fill(col,row-1); }
        return {mob, most, cells: [...water.values()]};
    });
    /** Keeps in the water what swims there: the shores of the lakes, seen from the other side. */
    const banks = lakes.length ? new WallOutline(shores.loops.filter(([p]) => !walls.near(p.x,p.y,1)).map(loop => [...loop].reverse()), width, height) : null;
    /** Whether a point is in a shortcut: no weapons, no skills, and mobs leave whoever is there alone. */
    function inShortcut(x: number, y: number) { return at(x,y)?.tile === '='; }
    return {map, tiles, layers, waves, planCenter, fromPlan, toPlan, outline, cells, lakes, boss, inBossArena, inShortcut, size, width, height,
        walls, shores, mobWalls, banks, checkpoints, domes, domeGrid, domeAt, portals, at};
}

const maps = new Map<string, ZoneMap>();
export type ZoneMap = ReturnType<typeof parseZoneMap>;
export function zoneMap(mode: string) {
    const id = mode.replace(/^expedition\//, '');
    if (!maps.has(id)) maps.set(id, parseZoneMap(EXPEDITION.zones.find(zone => zone.id === id)!));
    return maps.get(id)!;
}

export interface ZoneOverview {
    readonly map: LayeredMap;
    readonly tiles: readonly string[];
    readonly layers: ReturnType<typeof readLayers>;
    readonly waves: number;
    readonly planCenter: { readonly x: number; readonly y: number };
    readonly seams: readonly SeamSide[];
    readonly size: number;
    readonly width: number;
    readonly height: number;
    readonly cells: readonly Cell[];
    readonly checkpoints: readonly Cell[];
    readonly domes: readonly Dome[];
    readonly portals: readonly { readonly to: ZoneId; readonly x: number; readonly y: number }[];
    readonly boss: { readonly x: number; readonly y: number; readonly radius: number };
}

const overviews = new Map<string, ZoneOverview>();
/** Map layers, cells, portals and boss metadata without building collision outlines (`walls`/`shores`/`mobWalls`/`banks`). */
export function zoneOverview(mode: string): ZoneOverview {
    const id = mode.replace(/^expedition\//, '');
    const cached = overviews.get(id);
    if (cached) return cached;
    const full = maps.get(id);
    if (full) {
        const view: ZoneOverview = {
            map: full.map, tiles: full.tiles, layers: full.layers, waves: full.waves, planCenter: full.planCenter,
            seams: seamsOf(id as ZoneId, full.width), size: full.size, width: full.width, height: full.height,
            cells: full.cells, checkpoints: full.checkpoints, domes: full.domes, portals: full.portals, boss: full.boss,
        };
        overviews.set(id, view);
        return view;
    }
    const zone = EXPEDITION.zones.find(z => z.id === id)!;
    const map: LayeredMap = mapOf(zone), { layers, cells, checkpoints } = groundOf(zone, map), { tiles } = layers;
    const size = EXPEDITION.cellSize, cols = tiles[0].length;
    const width = cols * size, height = tiles.length * size;
    const { left, top, original } = map.pad ?? { left: 0, top: 0, original: cols };
    const planCenter = { x: left * size - width / 2 + original * size / 2, y: top * size - height / 2 + original * size / 2 };
    const domes: Dome[] = checkpoints.map(({ x, y }) => ({ x, y, kind: 'gate', ...DOMES.gate }));
    if (map.stage) domes.push({ x: map.stage[0] * size - width / 2, y: map.stage[1] * size - height / 2, kind: 'stage', ...DOMES.stage });
    const portals = map.portals.map(({ to, at: [col, row] }) => ({ to, x: (col + .5) * size - width / 2, y: (row + .5) * size - height / 2 }));
    const boss = { x: map.boss.col * size - width / 2, y: map.boss.row * size - height / 2, radius: map.boss.radius };
    const { waves = 1 } = map, seams = seamsOf(zone.id, width);
    const view: ZoneOverview = { map, tiles, layers, waves, planCenter, seams, size, width, height, cells, checkpoints, domes, portals, boss };
    overviews.set(id, view);
    return view;
}

export function rarityOffset(random: () => number) {
    let roll = random()*100;
    for (const [i,weight] of EXPEDITION.spawn.offsets.entries()) if ((roll -= weight) < 0) return i-1;
    return 2;
}

/** The rarity most mobs of a cell have: its difficulty on the map. */
export function usualRarity({area}: Pick<Cell, 'area'>) {
    return Math.round(area.difficulty);
}

/** Now and then on the deepest ground, always in the dead ends of the peaks. */
function ultraChance(area: Area) {
    return area.difficulty >= 6 ? 1 : area.ultra ? EXPEDITION.spawn.ultraChance : 0;
}

// Ultra is a matter of the place, never of the offset.
function shifted(zone: Zone, middle: number, offset: number) {
    const [low,high] = zone.rarities;
    return Math.max(low, Math.min(high-1, middle + offset));
}

/** Exact probabilities of rollCellRarity, including both possible centres of a fractional difficulty. */
export function rarityShares(zone: Zone, area: Area): number[] {
    const high = zone.rarities[1], shares = Array(high+1).fill(0);
    const low = Math.floor(area.difficulty), fraction = area.difficulty-low;
    shares[high] = ultraChance(area);
    for (const [middle,part] of [[low,1-fraction],[low+1,fraction]]) {
        for (const [i,percent] of EXPEDITION.spawn.offsets.entries()) {
            shares[shifted(zone,middle,i-1)] += (1-shares[high])*part*percent/100;
        }
    }
    return shares;
}

/** The rarity of a mob that spawns in a cell. */
export function rollCellRarity(zone: Zone, {area}: Cell, random: () => number) {
    const chance = ultraChance(area);
    if (chance && random() < chance) return zone.rarities[1];
    return shifted(zone, Math.floor(area.difficulty + random()), rarityOffset(random));
}
