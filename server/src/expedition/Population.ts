import { EXPEDITION as catalog, mobAuraRadius, mobHealth, mobRadius, mobSizeDelta, mobWallRadius, type Species } from '../../../shared/src/catalog/expedition';
import { PYRAMID_MOVES } from '../../../shared/src/catalog/pyramidMobs';
import { withinSpawnRange, type ZoneBar } from '../../../shared/src/expedition';
import type { Area } from '../../../shared/src/layeredMap';
import { type Cell, rollCellRarity, type Zone, zoneMap } from '../../../shared/src/zoneMap';
import { cellAt, isRoad, ways } from './Courier';
import type { Fields } from './Fields';
import type { Ground } from './Ground';
import type { Mob } from './Mob';

const rules = catalog.spawn;
const side = rules.block * catalog.cellSize;
const ground = (c?: Cell) => c && (c.tile === '.' || (c.tile === 'B' && c.area.density > 0));
const quiet = (c?: Cell) => c?.area.density === 0 && c.area.biome !== 'gate';
const fillsAtOnce = (area?: Area) => area?.difficulty === 6 && !area.wide;
type Point = {x:number; y:number};
/** What spawned together. With it goes what its mobs left on the ground. */
export type Group = { cost:number; members:Mob[]; ground:Set<Ground>; due?:number; persistent?:boolean };
const group = (cost:number, members:Mob[]): Group => {
    const made: Group = {cost,members,ground:new Set()};
    for (const mob of members) mob.group = made;
    return made;
};
/** A square of ground, a lake or part of an Ultra dead end. */
interface Block {
    x:number; y:number; width:number; height:number; cells:Cell[];
    /** The part of the budget that its spawn areas allow. */
    share:number;
    /** A lake: its mob, and how many it holds, whoever is there. */
    lake?: { mob:Species; most:number };
    pure?: boolean;
    groups:Group[]; last:number; next:number;
    owed:number; rolled:number; lastBudget:number; replacements?:number;
}
/** A pool of blocks that share one quota ceiling; replacements re-draw across the whole pool. */
interface Region {
    blocks:Block[];
    pure:boolean;
    initialized:boolean;
    last:number;
    respawns:{ block:Block; group:Group }[];
    cursor:number;
}

function draw<T>(items: readonly T[], weight: (item:T) => number, random: () => number) {
    let roll = random()*items.reduce((n,item) => n+weight(item),0);
    return items.find(item => (roll -= weight(item)) < 0)!;
}

/** Mobs of any map: around a portal live those of the next one. */
const entries = new Map<string, typeof catalog.zones[number]['mobs'][number]>(catalog.zones.flatMap(zone => zone.mobs.map(m => [m.id,m] as const)));

export class Population {
    private readonly map;
    private readonly blocks: Block[] = [];
    private readonly lakes: Block[] = [];
    private readonly regions: Region[] = [];
    private pending = false;
    private quietUntil = 0;
    private readonly supers: {group:Group; born:number; roots:Mob[]; claims:Map<string,{name:string;damage:number}>; berth?:Block}[] = [];
    /**
     * What must be left of a block's budget before it places the next group. There is always room for a
     * swarm: single mobs would otherwise take the place of every swarm that dies, until none is left.
     */
    private readonly spare = rules.cost.swarm;

    constructor(private room: Fields, private zone: Zone) {
        this.map = zoneMap(zone.id);
        // Keep blocks aligned to the original plan even where the padding is not a whole number of blocks.
        const [left, top] = this.map.fromPlan(0, 0);
        const start = (origin: number, span: number) => origin - Math.ceil((origin + span/2)/side) * side;
        const startX = start(left, this.map.width), startY = start(top, this.map.height);
        const cols = Math.ceil((this.map.width/2 - startX) / side), rows = Math.ceil((this.map.height/2 - startY) / side);
        const buckets: (Cell[] | undefined)[] = new Array(rows * cols);
        for (const c of this.map.cells) {
            if (!ground(c) || fillsAtOnce(c.area)) continue;
            const bx = Math.floor((c.x - startX) / side), by = Math.floor((c.y - startY) / side);
            if (bx >= 0 && bx < cols && by >= 0 && by < rows) (buckets[by * cols + bx] ??= []).push(c);
        }
        type GridBlock = { bx:number; by:number; block:Block; area:Area };
        const gridBlocks: (GridBlock | undefined)[] = new Array(rows * cols);
        const ordinary: GridBlock[] = [];
        for (let by = 0; by < rows; by++) {
            const y = startY + by * side;
            for (let bx = 0; bx < cols; bx++) {
                const cells = buckets[by * cols + bx];
                if (!cells) continue;
                const x = startX + bx * side;
                // The part of the budget its areas allow, and less where the ground is too small to hold it all
                const share = cells.reduce((sum,c) => sum + c.area.density, 0) / Math.max(cells.length, rules.fullBlock);
                const block: Block = {x,y,width:side,height:side,cells,share,groups:[],last:-Infinity,next:0,owed:0,rolled:0,lastBudget:0};
                this.blocks.push(block);
                if (!share) continue;
                const counts = new Map<Area, number>();
                for (const c of cells) if (c.area.density > 0) counts.set(c.area, (counts.get(c.area) ?? 0) + 1);
                let area = cells[0].area, best = -1;
                for (const [candidate, count] of counts) if (count > best) { best = count; area = candidate; }
                const entry: GridBlock = {bx,by,block,area};
                gridBlocks[by * cols + bx] = entry;
                ordinary.push(entry);
            }
        }
        const { maxBlocks, minBlocks, maxDiff, pureMinCells } = rules.region;
        const makeRegion = (blocks: Block[], pure: boolean): Region =>
            ({blocks,pure,initialized:false,last:-Infinity,respawns:[],cursor:0});
        const visited = new Set<GridBlock>();
        const grouped: { list: GridBlock[]; diff: number }[] = [];
        for (const startBlock of ordinary) {
            if (visited.has(startBlock)) continue;
            const list = [startBlock];
            visited.add(startBlock);
            for (let i = 0; i < list.length; i++) {
                const { bx, by } = list[i];
                for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]] as const) {
                    const nx = bx + dx, ny = by + dy;
                    if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
                    const next = gridBlocks[ny * cols + nx];
                    if (next && !visited.has(next) && next.area === startBlock.area) {
                        visited.add(next);
                        list.push(next);
                    }
                }
            }
            grouped.push({list, diff: startBlock.area.difficulty});
        }
        const adjacent = (a: GridBlock[], b: GridBlock[]) =>
            a.some(u => b.some(v => Math.abs(u.bx - v.bx) + Math.abs(u.by - v.by) === 1));
        let merged = true;
        while (merged) {
            merged = false;
            grouped.sort((a, b) => a.list.length - b.list.length);
            for (let i = 0; i < grouped.length; i++) {
                const small = grouped[i];
                if (small.list.length >= minBlocks) break;
                let best = -1, bestDiff = Infinity, bestOver = true, bestSize = Infinity;
                for (let j = 0; j < grouped.length; j++) {
                    if (i === j || !adjacent(small.list, grouped[j].list)) continue;
                    const dd = Math.abs(grouped[j].diff - small.diff);
                    if (dd > maxDiff + 1e-9) continue;
                    const over = grouped[j].list.length + small.list.length > maxBlocks;
                    if (dd < bestDiff - 1e-9 || (Math.abs(dd - bestDiff) <= 1e-9 && ((!over && bestOver) || (over === bestOver && grouped[j].list.length < bestSize)))) {
                        best = j; bestDiff = dd; bestOver = over; bestSize = grouped[j].list.length;
                    }
                }
                if (best >= 0) {
                    grouped[best].list.push(...small.list);
                    grouped.splice(i, 1);
                    merged = true;
                    break;
                }
            }
        }
        const splitRegion = (list: GridBlock[]): GridBlock[][] => {
            const count = Math.ceil(list.length / maxBlocks);
            if (count <= 1) return [list];
            const divide = (items: GridBlock[], parts: number): GridBlock[][] => {
                if (parts <= 1) return [items];
                let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                for (const { bx, by } of items) {
                    if (bx < minX) minX = bx;
                    if (bx > maxX) maxX = bx;
                    if (by < minY) minY = by;
                    if (by > maxY) maxY = by;
                }
                const byX = maxX - minX >= maxY - minY;
                const sorted = [...items].sort((a, b) => byX ? a.bx - b.bx || a.by - b.by : a.by - b.by || a.bx - b.bx);
                const first = Math.floor(parts / 2), cut = Math.floor(items.length * first / parts);
                return [...divide(sorted.slice(0, cut), first), ...divide(sorted.slice(cut), parts - first)];
            };
            return divide(list, count);
        };
        for (const entry of grouped) {
            for (const part of splitRegion(entry.list)) this.regions.push(makeRegion(part.map(g => g.block), false));
        }
        const separate = (cells:Cell[], options:Pick<Block,'lake'|'pure'>) => {
            const [xs,ys] = [cells.map(c => c.x), cells.map(c => c.y)], half = this.map.size/2;
            const x = Math.min(...xs)-half, y = Math.min(...ys)-half;
            const block: Block = {x,y,width:Math.max(...xs)+half-x,height:Math.max(...ys)+half-y,cells,share:1,
                ...options,groups:[],last:-Infinity,next:0,owed:0,rolled:0,lastBudget:0};
            this.blocks.push(block);
            return block;
        };
        // Split large Ultra areas on the ordinary block grid and fold tiny fragments into a neighbour of the same area.
        const splitPure = (cells:Cell[]) => {
            if (cells.length <= rules.pure.whole) return [cells];
            const parts: Cell[][] = [], grid: (Cell[] | undefined)[] = new Array(rows * cols);
            for (const c of cells) {
                const bx = Math.floor((c.x - startX) / side), by = Math.floor((c.y - startY) / side);
                if (bx >= 0 && bx < cols && by >= 0 && by < rows) (grid[by * cols + bx] ??= []).push(c);
            }
            for (let i = 0; i < grid.length; i++) if (grid[i]) parts.push(grid[i]!);
            const center = (list:Cell[]) => ({
                x: list.reduce((sum,c) => sum + c.x, 0) / list.length,
                y: list.reduce((sum,c) => sum + c.y, 0) / list.length,
            });
            const shared = (a:Cell[], b:Cell[]) => {
                let edges = 0;
                for (const u of a) for (const v of b) if (Math.abs(u.col - v.col) + Math.abs(u.row - v.row) === 1) edges++;
                return edges;
            };
            while (parts.length > 1) {
                let small = -1;
                for (let i = 0; i < parts.length; i++) {
                    if (parts[i].length < rules.pure.scrap && (small < 0 || parts[i].length < parts[small].length)) small = i;
                }
                if (small < 0) break;
                const scrap = parts.splice(small, 1)[0], from = center(scrap);
                let best = 0, bestEdges = -1, bestDist = Infinity;
                for (let i = 0; i < parts.length; i++) {
                    const edges = shared(scrap, parts[i]);
                    const to = center(parts[i]), dist = (to.x - from.x)**2 + (to.y - from.y)**2;
                    if (edges > bestEdges || (edges === bestEdges && dist < bestDist)) {
                        best = i; bestEdges = edges; bestDist = dist;
                    }
                }
                parts[best].push(...scrap);
            }
            return parts;
        };
        for (const {mob,most,cells} of this.map.lakes) this.lakes.push(separate(cells,{lake:{mob:mob as Species,most}}));
        const pureByKey = new Map<number, Cell>();
        const mapCols = this.map.tiles[0].length;
        for (const c of this.map.cells) if (ground(c) && fillsAtOnce(c.area)) pureByKey.set(c.row * mapCols + c.col, c);
        const pureVisited = new Set<number>();
        const pureRegions: { blocks: Block[]; cells: number }[] = [];
        for (const [key, startCell] of pureByKey) {
            if (pureVisited.has(key)) continue;
            const comp = [startCell];
            pureVisited.add(key);
            for (let i = 0; i < comp.length; i++) {
                const { col, row } = comp[i];
                for (const [dc, dr] of [[1,0],[-1,0],[0,1],[0,-1]] as const) {
                    const nc = col + dc, nr = row + dr;
                    if (nc < 0 || nc >= mapCols || nr < 0) continue;
                    const nKey = nr * mapCols + nc;
                    if (pureVisited.has(nKey)) continue;
                    const next = pureByKey.get(nKey);
                    if (next) {
                        pureVisited.add(nKey);
                        comp.push(next);
                    }
                }
            }
            pureRegions.push({blocks: splitPure(comp).map(part => separate(part, {pure: true})), cells: comp.length});
        }
        const regionCenter = (blocks: Block[]): Point => {
            let sx = 0, sy = 0, n = 0;
            for (const b of blocks) for (const c of b.cells) { sx += c.x; sy += c.y; n++; }
            return {x: sx / n, y: sy / n};
        };
        while (pureRegions.length > 1) {
            let small = -1, minCells = Infinity;
            for (let i = 0; i < pureRegions.length; i++) {
                if (pureRegions[i].cells < pureMinCells && pureRegions[i].cells < minCells) {
                    minCells = pureRegions[i].cells;
                    small = i;
                }
            }
            if (small < 0) break;
            const src = pureRegions.splice(small, 1)[0], from = regionCenter(src.blocks);
            let best = 0, bestDist = Infinity;
            for (let i = 0; i < pureRegions.length; i++) {
                const to = regionCenter(pureRegions[i].blocks);
                const dist = (to.x - from.x)**2 + (to.y - from.y)**2;
                if (dist < bestDist) { bestDist = dist; best = i; }
            }
            pureRegions[best].blocks.push(...src.blocks);
            pureRegions[best].cells += src.cells;
        }
        for (const { blocks } of pureRegions) this.regions.push(makeRegion(blocks, true));
    }

    private between([min,max]: readonly number[]) {
        return min + Math.floor(this.room.random() * (max-min+1));
    }

    public get current() {
        return this.supers[0]?.roots.find(m => m.hash && m.healthData.health > 0);
    }

    /** The living root of the Super nearest to a point: each of two Pylons is judged on its own. */
    public near({x,y}: {x:number; y:number}) {
        const away = ({positionData:p}: Mob) => (p.x-x)**2 + (p.y-y)**2;
        return this.supers[0]?.roots.filter(m => m.hash && m.healthData.health > 0).sort((a,b) => away(a)-away(b))[0];
    }

    /** Both Pylons share one bar. The one that fell counts as empty. */
    public get bar(): ZoneBar | undefined {
        const {current} = this;
        if (!current) return;
        const {kind,rarity} = current;
        let hp = 0, max = 0;
        for (const {hash,healthData:{health,maxHealth}} of this.supers[0].roots) {
            hp += hash ? Math.max(0,health) : 0;
            max += hash ? maxHealth : mobHealth(kind,rarity);
        }
        return {kind,rarity,hp:Math.ceil(hp),max:Math.round(max)};
    }

    public destroyed(mob:Mob, players:{id:string; name:string; damage:number}[]) {
        const encounter = this.supers[0];
        if (!encounter?.roots.includes(mob)) return;
        for (const {id,name,damage} of players) {
            encounter.claims.set(id,{name,damage:damage+(encounter.claims.get(id)?.damage ?? 0)});
        }
        if (this.current) return; // The other Pylon still stands.
        const names = [...encounter.claims.values()].sort((a,b) => b.damage-a.damage).slice(0,4).map(c => c.name);
        this.room.announce(mob,'destroyed',names);
    }

    private maintain(tick:number) {
        const {group,roots,born} = this.supers[0], {restMs,stayMs} = catalog.supers;
        const active = this.current;
        if (active) {
            if (tick - Math.max(born,...roots.map(m => m.lastHit)) < restMs/40) return;
            if (tick - born < stayMs/40) {
                for (const m of roots) if (m.hash && m.healthData.health > 0) m.healAfterRest();
                return;
            }
        }
        if (active) this.room.announce(active,'left');
        this.supers.pop();
        if (active) for (const it of [...group.members,...group.ground]) { if (it.hash) it.destroy(false); }
        // The rest of a swarm fights on for a while; pieces and what lies on the ground run out by themselves.
        else for (const it of group.members) if (it.hash && !it.deletionAnimation && !it.timedFragment) it.lasts(catalog.supers.escortMs/40);
    }

    public tick(tick:number) {
        if (this.supers.length) this.maintain(tick);
        const players = Array.from(this.room.players.values(), p => p.positionData.values);
        const density = Math.min(rules.maxDensity,this.room.settings.density);
        if (density && players.length && this.zone.mobs.length) this.sendCourier(players);
        for (const block of this.lakes) this.tickLake(block, tick, players, density);
        for (const region of this.regions) this.tickRegion(region, tick, players, density);
    }

    private tickLake(block:Block, tick:number, players:Point[], density:number) {
        const {width,height,lake} = block;
        let active = false;
        for (const {x,y} of players) {
            const dx = x-block.x, dy = y-block.y;
            const gapX = Math.max(0,-dx,dx-width), gapY = Math.max(0,-dy,dy-height);
            if (withinSpawnRange(gapX,gapY,rules.exit)) block.last = tick;
            active ||= withinSpawnRange(gapX,gapY,rules.enter);
        }
        const retiring = tick-block.last >= rules.retire;
        let used = this.supers[0]?.berth === block ? 1 : 0;
        for (let i = block.groups.length-1; i >= 0; i--) {
            const grp = block.groups[i];
            if (!retiring && !grp.due && !grp.members.some(m => m.hash && m.healthData.values.health > 0)) {
                grp.due = tick + this.between(rules.respawn);
                grp.members = [];
            }
            if (retiring) {
                const {members,ground} = grp;
                if (members.some(m => m.hash && players.some(p => withinSpawnRange(
                    p.x-m.positionData.x, p.y-m.positionData.y, rules.exit)))) continue;
                for (const it of [...members,...ground]) if (it.hash) it.destroy(false);
                block.groups.splice(i,1);
                continue;
            }
            if (grp.due && tick >= grp.due) {
                block.groups.splice(i,1);
                block.replacements = (block.replacements ?? 0) + 1;
            }
            else used += grp.cost;
        }
        if (retiring) {
            if (!block.groups.length) block.next = block.replacements = 0;
            return;
        }
        if (!active || tick < block.next) return;
        const budget = density ? lake!.most : 0;
        if (budget-used < 1) return;
        const target = block.next ? used+1 : budget;
        while (used < target && budget-used >= 1) {
            const grp = this.place(block.cells,players,budget-used,block,lake!.mob);
            if (!grp) break;
            if (grp.persistent) {
                // The Super still occupies a berth while it is outside the normal retirement clock.
                if (lake!.mob === "torpedoboat") { this.supers[0].berth = block; used++; }
                continue;
            }
            block.groups.push(grp);
            used += grp.cost;
        }
        block.next = tick + this.between(rules.refill);
    }

    private drawBlock(region:Region, budgets:number[]): Block | undefined {
        let total = 0;
        for (let i = 0; i < budgets.length; i++) total += budgets[i];
        if (total <= 0) return;
        let roll = this.room.random() * total;
        let fallback: Block | undefined;
        for (let i = 0; i < region.blocks.length; i++) {
            const weight = budgets[i];
            if (weight <= 0) continue;
            fallback = region.blocks[i];
            if ((roll -= weight) < 0) return fallback;
        }
        return fallback;
    }

    private tickRegion(region:Region, tick:number, players:Point[], density:number) {
        if (!region.initialized && !players.length) return;
        const {blocks,pure} = region, n = blocks.length;
        const budgets = new Array<number>(n);
        const actives = new Array<boolean>(n);
        let anyActive = false, regionCap = 0, cells = 0;
        for (let i = 0; i < n; i++) {
            const block = blocks[i], {width,height} = block;
            let active = false, count = 0;
            for (const {x,y} of players) {
                const dx = x-block.x, dy = y-block.y;
                if (!pure && dx >= -side && dx < 2*side && dy >= -side && dy < 2*side) count++;
                const gapX = Math.max(0,-dx,dx-width), gapY = Math.max(0,-dy,dy-height);
                if (withinSpawnRange(gapX,gapY,rules.exit)) block.last = region.last = tick;
                active ||= withinSpawnRange(gapX,gapY,rules.enter);
            }
            cells += block.cells.length;
            // Round over the whole pool: many small chambers would otherwise each round up.
            const budget = pure
                ? (density ? Math.round(cells/rules.pure.cells) - regionCap : 0)
                : Math.floor(density * block.share * (rules.base + rules.perPlayer*Math.min(count,rules.cap)));
            budgets[i] = budget;
            actives[i] = active;
            anyActive ||= active;
            regionCap += budget;
        }
        if (!region.initialized) {
            if (!anyActive || !regionCap) return;
            region.initialized = true;
            region.last = tick;
            for (let i = 0; i < n; i++) {
                const block = blocks[i];
                block.owed = budgets[i];
                block.rolled = 0;
                block.lastBudget = budgets[i];
                block.next = 0;
            }
        }
        for (let i = 0; i < n; i++) {
            const block = blocks[i];
            const retiring = tick - block.last >= rules.retire;
            for (let j = block.groups.length-1; j >= 0; j--) {
                const grp = block.groups[j];
                if (!grp.members.some(m => m.hash && m.healthData.values.health > 0)) {
                    grp.due = tick + this.between(pure ? rules.pure.respawn : rules.respawn);
                    grp.members = [];
                    if (retiring) {
                        for (const it of grp.ground) if (it.hash) it.destroy(false);
                        grp.ground.clear();
                    }
                    region.respawns.push({block, group: grp});
                    block.groups.splice(j,1);
                    continue;
                }
                if (retiring) {
                    const {members,ground} = grp;
                    // A chase can continue outside the block. Keep just that group while somebody is still near it.
                    if (members.some(m => m.hash && players.some(p => withinSpawnRange(
                        p.x-m.positionData.x, p.y-m.positionData.y, rules.exit)))) continue;
                    for (const it of [...members,...ground]) if (it.hash) it.destroy(false);
                    block.groups.splice(j,1);
                    block.owed += grp.cost;
                }
            }
            if (retiring) {
                for (const entry of region.respawns) {
                    if (entry.block === block && entry.group.ground.size) {
                        for (const it of entry.group.ground) if (it.hash) it.destroy(false);
                        entry.group.ground.clear();
                    }
                }
                if (!block.groups.length) block.next = 0;
            }
        }
        if (tick - region.last >= rules.region.reset && !blocks.some(b => b.groups.length)) {
            region.initialized = false;
            region.respawns.length = 0;
            region.cursor = 0;
            for (const block of blocks) block.owed = block.rolled = block.lastBudget = block.next = 0;
            return;
        }
        let allocated = 0;
        for (const block of blocks) {
            allocated += block.owed;
            for (const grp of block.groups) allocated += grp.cost;
        }
        for (const entry of region.respawns) allocated += entry.group.cost;
        for (let i = region.respawns.length-1; i >= 0; i--) {
            const entry = region.respawns[i];
            if (tick < entry.group.due!) continue;
            region.respawns.splice(i,1);
            const cost = entry.group.cost;
            allocated -= cost;
            const grant = Math.min(cost, Math.max(0, regionCap - allocated));
            if (grant <= 0) continue;
            const dest = this.drawBlock(region, budgets);
            if (!dest) continue;
            dest.owed += grant;
            allocated += grant;
            if (!this.supers.length && tick >= this.quietUntil && !this.pending) {
                const cell = pure
                    ? dest.cells[Math.floor(this.room.random()*dest.cells.length)]
                    : draw(dest.cells, c => c.area.density, this.room.random);
                if (cell) this.pending ||= this.rollSuper(cell, true);
            }
            dest.rolled++;
        }
        let surplus = regionCap - allocated;
        if (surplus > 0) {
            for (let i = 0; i < n && surplus > 0; i++) {
                const gain = budgets[i] - blocks[i].lastBudget;
                if (gain > 0) {
                    const add = Math.min(surplus, gain);
                    blocks[i].owed += add;
                    surplus -= add;
                }
            }
            while (surplus > 0) {
                const dest = this.drawBlock(region, budgets);
                if (!dest) break;
                dest.owed += 1;
                surplus -= 1;
            }
        }
        for (let i = 0; i < n; i++) blocks[i].lastBudget = budgets[i];
        if (!anyActive || !density) return;
        const spare = pure ? 1 : this.spare;
        let placedCount = 0, idle = 0;
        while (placedCount < rules.region.perTick && idle < n) {
            const idx = region.cursor % n;
            region.cursor = (idx + 1) % n;
            const block = blocks[idx];
            if (!actives[idx] || tick < block.next || block.owed < spare) { idle++; continue; }
            const grp = this.place(block.cells, players, block.owed, block);
            if (!grp) {
                block.next = tick + this.between(pure ? rules.pure.refill : rules.refill);
                idle++;
                continue;
            }
            placedCount++;
            idle = 0;
            if (grp.persistent) continue;
            block.groups.push(grp);
            block.owed -= grp.cost;
            if (block.rolled > 0) block.rolled--;
            if (block.rolled > block.owed) block.rolled = block.owed;
        }
    }

    /** `apart`: how far from entrance and checkpoints, if not as far as usual. */
    private safe({x,y}:Point, radius:number, players:Point[], apart:number = rules.clearance) {
        const {map} = this, {clearance} = rules, cell = map.at(x,y);
        const safe = fillsAtOnce(cell?.area) ? rules.pure.safe : rules.safe;
        // A swarm, a pair or a tail can reach the quiet strip from a neighbouring cell.
        if (!ground(cell) || quiet(cell) || players.some(p => (x-p.x)**2+(y-p.y)**2 < safe**2)) return false;
        if (map.checkpoints.some(p => (x-p.x)**2+(y-p.y)**2 < apart**2) || map.portals.some(p => (x-p.x)**2+(y-p.y)**2 < clearance**2)) return false;
        if (this.room.nearTraining(x,y,radius)) return false;
        const plan = this.zone.map;
        return !map.domeGrid.at(x,y,radius) && (plan.areas[plan.boss.area].density > 0 || !map.inBossArena(x,y,clearance))
            && !map.mobWalls.contact(x,y,mobWallRadius(radius));
    }

    /** Whether the funnel of a new Antlion would reach into another. */
    private nearFunnel({x,y}:Point, radius:number) {
        const own = mobAuraRadius('antlion', radius);
        for (const m of this.room.mobs) {
            if (m.kind !== 'antlion') continue;
            const p = m.positionData.values ?? m.positionData;
            const size = m.physicsData.values?.size ?? m.physicsData.size;
            if ((x-p.x)**2+(y-p.y)**2 < (own + mobAuraRadius('antlion', size))**2) return true;
        }
        return false;
    }

    /** Whether nothing stands between two points: no wall, no pillar and no water, on a way as wide as a tank. */
    private open(a:Point, b:Point) {
        for (let way=0, step=1/12; way<=1; way+=step) if (this.map.mobWalls.contact(a.x+way*(b.x-a.x),a.y+way*(b.y-a.y),60)) return false;
        return true;
    }

    private courier?: Mob;
    public replaceBody(old: Mob, body: Mob) {
        if (this.courier === old) this.courier = body;
    }
    /** Ticks with a player in the zone until the next Courier may come. */
    private wait?: number;

    /** One Courier for the whole zone now and then, by road not far from a player and outside every budget. */
    private sendCourier(players:Point[]) {
        const {random} = this.room, {map} = this, {interval,distance:[near,far]} = catalog.courier;
        this.wait ??= this.between(interval);
        if (--this.wait > 0 || this.courier?.hash) return;
        const player = players[Math.floor(random()*players.length)];
        const cells = [...ways(map,[cellAt(map,player.x,player.y)],10,isRoad).keys()].filter(c => {
            const away = Math.hypot(c.x-player.x,c.y-player.y);
            return !quiet(c) && away >= near && away <= far;
        });
        this.wait = 25;
        const placed = this.place(cells,players,1,undefined,'courier');
        if (placed) {
            this.courier = placed.members[0];
            this.wait = this.between(interval);
        }
    }

    /** What spawns in a cell, by its spawn area. */
    private choose(cell:Cell) {
        const {random} = this.room, {area} = cell;
        let id = area.special;
        if (!id || random() < .5) {
            let near = cell;
            for (let i=0; i<rules.mixing; i++) {
                const angle = Math.floor(random()*4)*Math.PI/2;
                near = this.map.at(near.x+this.map.size*Math.cos(angle), near.y+this.map.size*Math.sin(angle)) ?? near;
            }
            const common = Object.entries(near.area.common ?? this.map.layers.mobs[near.area.biome] ?? area.common ?? this.map.layers.mobs[area.biome]!);
            [id] = draw(common, ([,weight]) => weight, random);
        }
        return entries.get(id)!;
    }

    private rollSuper(cell:Cell, replacing:boolean) {
        const { chance, firstforgeMul } = catalog.supers;
        const mul = this.zone.id === 'firstforge' ? firstforgeMul : 1;
        return this.room.random() < chance[Math.round(cell.area.difficulty)] * mul * (replacing ? 1 : catalog.firstFill);
    }

    private place(cells:Cell[], players:Point[], available:number, block?:Block, fixed?:Species): Group | undefined {
        if (!cells.length) return;
        const {random} = this.room;
        for (let attempt = 0; attempt < rules.attempts; attempt++) {
            const c = cells[Math.floor(random()*cells.length)];
            if (!fixed && !block?.pure && random() >= c.area.density) continue;
            const entry = fixed ? undefined : this.choose(c);
            const kind = fixed ?? entry!.id as Species;
            const pack = kind === 'crasher' || kind === 'crasherPack';
            const pair = kind === 'pylon';
            // Four Cinder Mites share one normal slot even outside a dead end.
            const cost = block?.pure ? 1 : entry?.elite ? rules.cost.elite
                : pack || kind === 'sparkmoth' || kind === 'scarab' ? rules.cost.swarm : pair ? 2*rules.cost.normal : rules.cost.normal;
            if (cost > available || entry?.elite && c.area.difficulty < 1) continue;
            const tick = this.room.game.tick;
            if (!block?.rolled) {
                if (!this.supers.length && tick >= this.quietUntil) this.pending ||= this.rollSuper(c,!!block?.replacements);
                if (block?.replacements) block.replacements--;
            }
            const count = kind === 'sparkmoth' || kind === 'cindermite' ? catalog.mobMoves[kind].count
                : kind === 'scarab' ? PYRAMID_MOVES.scarab.count
                : pack ? this.between([catalog.swarm.min,catalog.swarm.max]) : pair ? 2 : 1;
            const placed = this.search(c,cells,players,kind,count,cost,!!entry?.elite,!!fixed && kind !== 'courier');
            if (placed && this.pending) {
                this.pending = false;
                const quietMs = this.zone.id === 'firstforge' ? catalog.supers.firstforgeQuietMs : catalog.supers.quietMs;
                this.quietUntil = tick + quietMs/40;
                placed.persistent = true;
                const roots = placed.members.filter(m => m.rarity === 7);
                for (const m of roots) m.waitForRest();
                this.supers.push({group:placed,born:tick,roots,claims:new Map()});
                this.room.announce(placed.members[0],'appeared');
            }
            return placed;
        }
    }

    private search(first:Cell, cells:Cell[], players:Point[], kind:Species, count:number, cost:number, elite:boolean, lake:boolean) {
        const {random} = this.room, pair = kind === 'pylon', swarm = count > 1 && !pair;
        const choices = cells.filter(c => c.area === first.area);
        for (let attempt = 0; attempt < rules.attempts; attempt++) {
            const c = attempt ? choices[Math.floor(random()*choices.length)] : first;
            const size = kind === 'courier' ? 0 : this.map.size;
            const x = c.x + (random()-.5)*size, y = c.y + (random()-.5)*size;
            const scatter = this.between(rules.scatter);
            const points: (Point & {rarity:number; radius:number})[] = [];
            for (let i=0; i<count; i++) {
                const angle = random()*2*Math.PI, d = swarm ? Math.sqrt(random())*scatter : i ? this.between(catalog.pylon.apart) + 2*mobSizeDelta('pylon', points[0].radius) : 0;
                const p = {x:x+d*Math.cos(angle),y:y+d*Math.sin(angle)};
                const cell = lake ? c : this.map.at(p.x,p.y);
                if (!cell || elite && cell.area.difficulty < 1) break;
                // Swarms and pairs must not take a place across the Ultra boundary.
                if (cell.area !== first.area && (cell.area.difficulty === 6 || first.area.difficulty === 6)) break;
                const rarity = pair && i ? points[0].rarity : this.pending && !i ? 7 : rollCellRarity(this.zone,cell,random);
                const radius = mobRadius(kind, rarity) * (kind === 'crasherPack' && !i ? 1.6 : 1);
                if (lake) {
                    if (this.room.nearTraining(x,y,radius)) break;
                    if (this.map.domeGrid.at(x,y,radius) || this.map.banks!.contact(x,y,mobWallRadius(radius)) || players.some(p => (x-p.x)**2+(y-p.y)**2 < rules.safe**2)) break;
                    return group(1,[this.room.spawnMob(kind,rarity,x,y)]);
                }
                if (!this.safe(p,kind === 'antlion' ? mobAuraRadius('antlion', radius) : radius,players,kind === 'mimic' ? catalog.mimic.clearance : undefined)) break;
                if (kind === 'antlion' && this.nearFunnel(p, radius) || kind === 'mimic' && this.room.lootWithin(p.x,p.y,catalog.mimic.drops)) break;
                if (pair && i && !this.open(points[0],p)) break;
                if (kind === 'sparkmoth' && i%2 && (Math.hypot(p.x-points[i-1].x,p.y-points[i-1].y)>catalog.mobMoves.sparkmoth.limit+mobSizeDelta('sparkmoth',radius)+mobSizeDelta('sparkmoth',points[i-1].radius) || !this.open(points[i-1],p))) break;
                points.push({...p,rarity,radius});
            }
            if (points.length !== count) continue;
            const tail: Point[] = [];
            if (kind === 'sandWyrm') {
                const length = this.between([catalog.wyrm.min,catalog.wyrm.max]);
                const a = random()*2*Math.PI, r = points[0].radius;
                for (let i=1; i<length; i++) {
                    const part = {x:x+i*2.2*r*Math.cos(a), y:y+i*2.2*r*Math.sin(a)};
                    if (!this.safe(part,r,players)) break;
                    if ((this.map.at(part.x,part.y)?.area.difficulty === 6) !== (first.area.difficulty === 6)) break;
                    tail.push(part);
                }
                if (tail.length !== length-1) continue;
            }
            const members = points.map(p => this.room.spawnMob(kind,p.rarity,p.x,p.y));
            if (tail.length) members[0].growTail(tail);
            if (kind === 'crasherPack') members[0].physicsData.size *= 1.6;
            return group(cost,members);
        }
    }
}
