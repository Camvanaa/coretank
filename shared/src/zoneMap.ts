import { EXPEDITION } from './catalog/expedition';

export type Zone = typeof EXPEDITION.zones[number];
export interface Cell { tile: string; x: number; y: number; col: number; row: number; depth: number }

function parse({tiles}: Zone) {
    const size = EXPEDITION.cellSize, cols = tiles[0].length;
    const width = cols * size, height = tiles.length * size;
    const grid: (Cell | undefined)[][] = tiles.map(() => []);
    const cells: Cell[] = [];
    const walls: {x:number; y:number; width:number; height:number}[] = [];
    const covered = tiles.map(() => new Set<number>());
    for (const [row,line] of tiles.entries()) for (let col = 0; col < cols; col++) {
        const tile = line[col];
        if (tile === 'E') visit(col, row, 0);
        if (tile !== '#' || covered[row].has(col)) continue;
        let end = col, bottom = row;
        while (line[end] === '#' && !covered[row].has(end)) end++;
        while (tiles[bottom]?.slice(col,end) === '#'.repeat(end-col) && !Array.from(covered[bottom]).some(x => x >= col && x < end)) {
            for (let x = col; x < end; x++) covered[bottom].add(x);
            bottom++;
        }
        walls.push({ x:(col+end)*size/2-width/2, y:(row+bottom)*size/2-height/2,
            width:(end-col)*size, height:(bottom-row)*size });
    }
    function visit(col: number, row: number, depth: number) {
        const tile = tiles[row]?.[col];
        if (!tile || tile === '#' || grid[row][col]) return;
        const x = (col+.5)*size-width/2, y = (row+.5)*size-height/2;
        cells.push(grid[row][col] = {col,row,tile,x,y,depth});
    }
    for (const {col,row,depth} of cells) {
        visit(col+1,row,depth+1); visit(col-1,row,depth+1);
        visit(col,row+1,depth+1); visit(col,row-1,depth+1);
    }
    const max = cells[cells.length-1].depth;
    for (const c of cells) c.depth = c.tile === 'B' ? 1 : c.depth/max;
    const checkpoints = cells.filter(c => c.tile === 'E' || c.tile === 'C');
    function at(x: number, y: number) {
        return grid[Math.floor((y+height/2)/size)]?.[Math.floor((x+width/2)/size)];
    }
    const boss = cells.filter(c => c.tile === 'B');
    const x = boss.map(c => c.x), y = boss.map(c => c.y);
    const hall = { x:(Math.min(...x)+Math.max(...x))/2, y:(Math.min(...y)+Math.max(...y))/2,
        w:(Math.max(...x)-Math.min(...x)+size)/2, h:(Math.max(...y)-Math.min(...y)+size)/2 };
    return {cells, hall, size, width, height, walls, checkpoints, at};
}

const maps = new Map<string, ReturnType<typeof parse>>();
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

export function rollRarity(zone: Zone, depth: number, random: () => number) {
    const [low,high] = zone.rarities;
    const {ultraStart, ultraChance} = EXPEDITION.citadel;
    if (zone.id === 'citadel' && depth >= ultraStart && random() < ultraChance) return high;
    const cap = zone.id === 'citadel' ? high-1 : high;
    return Math.max(low, Math.min(cap, Math.round(low + depth*(cap-low)) + rarityOffset(random)));
}
