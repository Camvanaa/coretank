import { EXPEDITION as catalog, type Species } from '../../../shared/src/catalog/expedition';
import { type Cell, rollCellRarity, type Zone, zoneMap } from '../../../shared/src/zoneMap';
import type { Fields } from './Fields';
import type { Mob } from './Mob';

const rules = catalog.spawn;
const side = rules.block * catalog.cellSize;
type Point = {x:number; y:number};
type Group = { cost:number; members:Mob[]; due?:number };

function draw<T>(items: readonly T[], weight: (item:T) => number, random: () => number) {
    let roll = random()*items.reduce((n,item) => n+weight(item),0);
    return items.find(item => (roll -= weight(item)) < 0)!;
}

export class Population {
    private readonly map;
    private readonly blocks;
    /**
     * What must be left of a block's budget before it places the next group. With spawn areas there is always room for a
     * swarm: single mobs would otherwise take the place of every swarm that dies, until none is left.
     */
    private readonly spare;

    constructor(private room: Fields, private zone: Zone) {
        this.map = zoneMap(zone.id);
        this.spare = this.map.layers ? rules.cost.swarm : 1;
        const blocks = [];
        for (let y = -this.map.height/2; y < this.map.height/2; y += side) {
            for (let x = -this.map.width/2; x < this.map.width/2; x += side) {
                const cells = this.map.cells.filter(c => c.tile === '.' && c.x >= x && c.x < x+side && c.y >= y && c.y < y+side);
                // The part of the budget its areas allow, and less where the ground is too small to hold it all
                const share = this.map.layers
                    ? cells.reduce((sum,c) => sum + c.area!.density, 0) / Math.max(cells.length, rules.fullBlock) : 1;
                if (cells.length) blocks.push({x,y,cells,share,groups:[] as Group[],last:-Infinity,next:0});
            }
        }
        this.blocks = blocks;
    }

    private between([min,max]: readonly number[]) {
        return min + Math.floor(this.room.random() * (max-min+1));
    }

    public tick(tick:number) {
        const players = Array.from(this.room.players.values(), p => p.positionData.values);
        for (const block of this.blocks) {
            let nearest = Infinity, count = 0;
            for (const {x,y} of players) {
                const dx = x-block.x, dy = y-block.y;
                if (dx >= -side && dx < 2*side && dy >= -side && dy < 2*side) count++;
                nearest = Math.min(nearest, Math.max(0,-dx,dx-side)**2 + Math.max(0,-dy,dy-side)**2);
            }
            if (nearest <= rules.exit**2) block.last = tick;
            if (tick-block.last >= rules.retire) {
                for (const group of block.groups) for (const mob of group.members) if (mob.hash) mob.destroy(false);
                block.groups.length = block.next = 0;
                continue;
            }
            let used = 0;
            for (let i = block.groups.length-1; i >= 0; i--) {
                const group = block.groups[i];
                if (!group.due && !group.members.some(m => m.hash && m.healthData.values.health > 0)) {
                    group.due = tick + this.between(rules.respawn);
                    group.members = [];
                }
                if (group.due && tick >= group.due) block.groups.splice(i,1);
                else used += group.cost;
            }
            if (nearest > rules.enter**2 || tick < block.next) continue;
            const budget = Math.floor(Math.min(rules.maxDensity,this.room.settings.density) * block.share * (rules.base + rules.perPlayer*Math.min(count,rules.cap)));
            if (budget-used < this.spare) continue;
            const target = block.next ? used+1 : Math.ceil(budget*rules.initial);
            while (used < target && budget-used >= this.spare) {
                const group = this.place(block.cells,players,budget-used);
                if (!group) break;
                block.groups.push(group);
                used += group.cost;
            }
            block.next = tick + this.between(rules.refill);
        }
    }

    private safe({x,y}:Point, radius:number, players:Point[]) {
        const {map} = this, {clearance,safe} = rules;
        if (map.at(x,y)?.tile !== '.' || players.some(p => (x-p.x)**2+(y-p.y)**2 < safe**2)) return false;
        if (map.checkpoints.some(p => (x-p.x)**2+(y-p.y)**2 < clearance**2)) return false;
        return !map.inBossArena(x,y,clearance) && !map.mobWalls.contact(x,y,radius);
    }

    /** What spawns in a cell: by the zone and its depth, or by its spawn area. */
    private choose(cell:Cell) {
        const {random} = this.room, {mobs} = this.zone, {area} = cell;
        if (!area) return draw(mobs.filter(m => m.minDepth <= cell.depth), m => m.weight, random);
        let id = area.special;
        if (!id || random() < .5) {
            let near = cell;
            for (let i=0; i<rules.mixing; i++) {
                const angle = Math.floor(random()*4)*Math.PI/2;
                near = this.map.at(near.x+this.map.size*Math.cos(angle), near.y+this.map.size*Math.sin(angle)) ?? near;
            }
            const common = Object.entries(this.map.layers!.mobs[near.area!.biome]);
            [id] = draw(common, ([,weight]) => weight, random);
        }
        return mobs.find(m => m.id === id)!;
    }

    private place(cells:Cell[], players:Point[], available:number): Group | undefined {
        const {random} = this.room;
        for (let attempt = 0; attempt < rules.attempts; attempt++) {
            const c = cells[Math.floor(random()*cells.length)];
            if (c.area && random() >= c.area.density) continue;
            const x = c.x + (random()-.5)*this.map.size, y = c.y + (random()-.5)*this.map.size;
            const entry = this.choose(c);
            const kind = entry.id as Species;
            const swarm = kind === 'crasher' || kind === 'crasherPack';
            const cost = entry.elite ? rules.cost.elite : swarm ? rules.cost.swarm : rules.cost.normal;
            if (cost > available) continue;
            const count = swarm ? this.between([catalog.swarm.min,catalog.swarm.max]) : 1;
            const scatter = this.between(rules.scatter);
            const points = [];
            for (let i=0; i<count; i++) {
                const angle = random()*2*Math.PI, d = swarm ? Math.sqrt(random())*scatter : 0;
                const p = {x:x+d*Math.cos(angle),y:y+d*Math.sin(angle)};
                const cell = this.map.at(p.x,p.y);
                if (!cell || !cell.area && cell.depth < entry.minDepth) break;
                const rarity = rollCellRarity(this.zone,cell,random);
                const radius = catalog.species[kind].radius * catalog.size[rarity] * (kind === 'crasherPack' && !i ? 1.6 : 1);
                if (!this.safe(p,radius,players)) break;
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
                    tail.push(part);
                }
                if (tail.length !== length-1) continue;
            }
            const members = points.map(p => this.room.spawnMob(kind,p.rarity,p.x,p.y));
            if (tail.length) members[0].growTail(tail);
            if (kind === 'crasherPack') members[0].physicsData.size *= 1.6;
            return {cost,members};
        }
    }
}
