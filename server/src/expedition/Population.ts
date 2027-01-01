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
    groups:Group[]; last:number; next:number; replacements?:number;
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
        for (let by = 0; by < rows; by++) {
            const y = startY + by * side;
            for (let bx = 0; bx < cols; bx++) {
                const cells = buckets[by * cols + bx];
                if (!cells) continue;
                const x = startX + bx * side;
                // The part of the budget its areas allow, and less where the ground is too small to hold it all
                const share = cells.reduce((sum,c) => sum + c.area.density, 0) / Math.max(cells.length, rules.fullBlock);
                this.blocks.push({x,y,width:side,height:side,cells,share,groups:[],last:-Infinity,next:0});
            }
        }
        const separate = (cells:Cell[], options:Pick<Block,'lake'|'pure'>) => {
            const [xs,ys] = [cells.map(c => c.x), cells.map(c => c.y)], half = this.map.size/2;
            const x = Math.min(...xs)-half, y = Math.min(...ys)-half;
            this.blocks.push({x,y,width:Math.max(...xs)+half-x,height:Math.max(...ys)+half-y,cells,share:1,
                ...options,groups:[],last:-Infinity,next:0});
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
        for (const {mob,most,cells} of this.map.lakes) separate(cells,{lake:{mob:mob as Species,most}});
        for (const area of zone.map.areas) if (fillsAtOnce(area)) {
            const cells = this.map.cells.filter(c => ground(c) && c.area === area);
            if (cells.length) for (const part of splitPure(cells)) separate(part,{pure:true});
        }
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
        for (const block of this.blocks) {
            const {width,height,lake,pure} = block, spare = lake || pure ? 1 : this.spare;
            let active = false, count = 0;
            for (const {x,y} of players) {
                const dx = x-block.x, dy = y-block.y;
                if (dx >= -side && dx < 2*side && dy >= -side && dy < 2*side) count++;
                const gapX = Math.max(0,-dx,dx-width), gapY = Math.max(0,-dy,dy-height);
                if (withinSpawnRange(gapX,gapY,rules.exit)) block.last = tick;
                active ||= withinSpawnRange(gapX,gapY,rules.enter);
            }
            const retiring = tick-block.last >= rules.retire;
            let used = this.supers[0]?.berth === block ? 1 : 0;
            for (let i = block.groups.length-1; i >= 0; i--) {
                const group = block.groups[i];
                if (!retiring && !group.due && !group.members.some(m => m.hash && m.healthData.values.health > 0)) {
                    group.due = tick + this.between(pure ? rules.pure.respawn : rules.respawn);
                    group.members = [];
                }
                if (retiring) {
                    const {members,ground} = group;
                    // A chase can continue outside the block. Keep just that group while somebody is still near it.
                    if (members.some(m => m.hash && players.some(p => withinSpawnRange(
                        p.x-m.positionData.x, p.y-m.positionData.y, rules.exit)))) continue;
                    for (const it of [...members,...ground]) if (it.hash) it.destroy(false);
                    block.groups.splice(i,1);
                    continue;
                }
                if (group.due && tick >= group.due) {
                    block.groups.splice(i,1);
                    block.replacements = (block.replacements ?? 0) + 1;
                }
                else used += group.cost;
            }
            if (retiring) {
                if (!block.groups.length) block.next = block.replacements = 0;
                continue;
            }
            if (!active || tick < block.next) continue;
            const budget = pure ? density && Math.round(block.cells.length/rules.pure.cells) : lake ? density && lake.most : Math.floor(density * block.share * (rules.base + rules.perPlayer*Math.min(count,rules.cap)));
            if (budget-used < spare) continue;
            const target = block.next ? used+1 : pure ? budget : Math.ceil(budget*rules.initial);
            while (used < target && budget-used >= spare) {
                const group = this.place(block.cells,players,budget-used,block,lake?.mob);
                if (!group) break;
                if (group.persistent) {
                    // The Super still occupies a berth while it is outside the normal retirement clock.
                    if (lake?.mob === "torpedoboat") { this.supers[0].berth = block; used++; }
                    continue;
                }
                block.groups.push(group);
                used += group.cost;
            }
            block.next = tick + this.between(pure ? rules.pure.refill : rules.refill);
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
            if (!this.supers.length && tick >= this.quietUntil) this.pending ||= this.rollSuper(c,!!block?.replacements);
            if (block?.replacements) block.replacements--;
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
