import { EXPEDITION } from './catalog/expedition';
import { readLayers, type Area } from './layeredMap';
import { tileOutline, WallOutline } from './wallOutline';
import { wavyOutline } from './wavyOutline';

export type Zone = typeof EXPEDITION.zones[number];
/** A cell of ground: `E` entrance, `C` checkpoint, `B` Boss arena, `=` shortcut, `.` anything else. The lakes list `~`, water. */
export interface Cell { tile: string; x: number; y: number; col: number; row: number; depth: number; area?: Area }

function parse(zone: Zone) {
    const layers = 'map' in zone ? readLayers(zone.map) : null;
    const tiles: readonly string[] = 'map' in zone ? layers!.tiles : zone.tiles;
    const size = EXPEDITION.cellSize, cols = tiles[0].length;
    const width = cols * size, height = tiles.length * size;
    const grid: (Cell | undefined)[][] = tiles.map(() => []);
    const cells: Cell[] = [];
    for (const [row,line] of tiles.entries()) for (let col = 0; col < cols; col++) if (line[col] === 'E') visit(col, row, 0);
    function visit(col: number, row: number, depth: number) {
        const tile = tiles[row]?.[col];
        if (!tile || tile === '#' || tile === '~' || grid[row][col]) return;
        const x = (col+.5)*size-width/2, y = (row+.5)*size-height/2;
        cells.push(grid[row][col] = {col,row,tile,x,y,depth,area:layers?.area(col,row)});
    }
    for (const {col,row,depth} of cells) {
        visit(col+1,row,depth+1); visit(col-1,row,depth+1);
        visit(col,row+1,depth+1); visit(col,row-1,depth+1);
    }
    const max = cells[cells.length-1].depth;
    const areaDepth = (area: Area) => Math.min(1, area.difficulty/zone.rarities[1]);
    for (const c of cells) {
        if (c.tile === 'B') c.depth = 1;
        else c.depth = c.area ? areaDepth(c.area) : c.depth/max;
    }
    const checkpoints = cells.filter(c => c.tile === 'E' || c.tile === 'C');
    function at(x: number, y: number) {
        return grid[Math.floor((y+height/2)/size)]?.[Math.floor((x+width/2)/size)];
    }
    /** The Boss appears in the centre, sees `radius` far, and resets when nobody is that close. */
    const boss = 'map' in zone
        ? { x: zone.map.boss.col*size-width/2, y: zone.map.boss.row*size-height/2, radius: zone.map.boss.radius }
        : { x: 18200, y: 0, radius: 1800 };
    const arena = cells.filter(c => c.tile === 'B');
    /** Whether a point is in the Boss arena, or at most `margin` away from it. */
    function inBossArena(x: number, y: number, margin = 0) {
        return arena.some(c => Math.max(0,Math.abs(x-c.x)-size/2)**2 + Math.max(0,Math.abs(y-c.y)-size/2)**2 <= margin**2);
    }
    /** Stops everything. */
    const walls = layers ? wavyOutline(tiles, size, '#') : tileOutline(tiles, size);
    /** Stops tanks and mobs on the ground: the walls and the water, in one outline. */
    const shores = layers ? wavyOutline(tiles, size, '#~') : walls;
    /** Stops mobs on the ground, which do not enter shortcuts either. */
    const mobWalls = tiles.some(line => line.includes('=')) ? wavyOutline(tiles, size, '#~=') : shores;
    /** The water that has a mob of its own, by lake. */
    const lakes = ('map' in zone ? zone.map.lakes : []).map(({at, mob, most}) => {
        const water = new Map<string, Cell>();
        const fill = (col: number, row: number) => {
            const key = `${col}:${row}`, area = layers!.area(col,row);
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
    return {tiles, layers, cells, lakes, boss, inBossArena, inShortcut, size, width, height, walls, shores, mobWalls, banks, checkpoints, at};
}

const maps = new Map<string, ReturnType<typeof parse>>();
export type ZoneMap = ReturnType<typeof parse>;
export function zoneMap(mode: string) {
    const id = mode.replace(/^expedition\//, '');
    if (!maps.has(id)) maps.set(id, parse(EXPEDITION.zones.find(zone => zone.id === id)!));
    return maps.get(id)!;
}

export function rarityOffset(random: () => number) {
    let roll = random()*100;
    for (const [i,weight] of EXPEDITION.spawn.offsets.entries()) if ((roll -= weight) < 0) return i-1;
    return 2;
}

/** The highest rarity that depth leads to. Ultra in the Citadel is an exception to it. */
const depthCap = ({id, rarities}: Zone) => id === 'citadel' ? rarities[1]-1 : rarities[1];
const depthRarity = (zone: Zone, depth: number) => Math.round(zone.rarities[0] + depth*(depthCap(zone)-zone.rarities[0]));

export function rollRarity(zone: Zone, depth: number, random: () => number) {
    const [low,high] = zone.rarities;
    if (zone.id === 'citadel' && depth >= EXPEDITION.citadel.ultraStart && random() < EXPEDITION.spawn.ultraChance) return high;
    return Math.max(low, Math.min(depthCap(zone), depthRarity(zone, depth) + rarityOffset(random)));
}

/** The rarity most mobs of a cell have: its difficulty on the map. */
export function usualRarity(zone: Zone, {area, depth}: Cell) {
    return area ? Math.round(area.difficulty) : depthRarity(zone, depth);
}

/** The rarity of a mob that spawns in a cell. */
export function rollCellRarity(zone: Zone, {area, depth}: Cell, random: () => number) {
    if (!area) return rollRarity(zone, depth, random);
    const [low,high] = zone.rarities;
    // Ultra is a matter of the place, never of the offset
    if (area.ultra && random() < EXPEDITION.spawn.ultraChance) return high;
    return Math.max(low, Math.min(high-1, Math.floor(area.difficulty + random()) + rarityOffset(random)));
}
