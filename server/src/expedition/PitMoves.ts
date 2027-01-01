import { EXPEDITION as catalog, mobWallRadius, type Species } from "../../../shared/src/catalog/expedition";
import { mobAffinity } from "../../../shared/src/catalog/affinities";
import { SERVER_TPS } from "../../../shared/src";
import { applyElementTouch } from "../coretank/elementCombat";
import type LivingEntity from "../Entity/Live";
import type { Fields } from "./Fields";
import type { Mob } from "./Mob";
import type { Ballista, Beast, Beastmaster, Gladiator } from "./PitMobs";
import { Burst, Move, Ring, room, type Book } from "./MobMoves";
import { alive, at, distance, offset, type Lane, type Point } from "./SuperSkills";
import { Patch } from "./Ground";

const { mobMoves: rules, ballista } = catalog;
const secondFrom = rules.colosseumSecondFrom;
const toward = (a: Point,b: Point)=>Math.atan2(b.y-a.y,b.x-a.x);
const fits = (zone: Fields,p: Point,r: number)=>!!zone.map.at(p.x,p.y) &&
    !zone.map.mobWalls.contact(p.x,p.y,mobWallRadius(r)) && !zone.domeGrid.at(p.x,p.y,r);

class Javelin extends Move {
    private angle = this.aim(rules.gladiator.speed);
    public override get warn() { return rules.gladiator.warn; }
    public override ready() { return !this.mob.held && !this.mob.special?.shieldDown && room(this.target)>0; }
    protected override begin() {
        this.mob.positionData.angle = this.angle;
        const r = this.size("bolt"), from = this.edge(this.angle,r);
        this.flightPath(from,this.angle,rules.gladiator.speed*rules.life,r);
    }
    protected override run() {
        if (this.full(1)) return true;
        const { hit,speed } = rules.gladiator, from = this.edge(this.angle,this.size("bolt"));
        const spear = this.round("bolt",from,this.angle,hit,rules.life,"spear");
        if (spear) {
            this.fly(spear,this.angle,speed,speed*rules.life);
            (this.mob as Gladiator).disarm();
        }
        return false;
    }
}

abstract class Sector extends Move {
    protected angle = this.mob.aim(this.target);
    protected announce(radius: number,half: number) {
        this.mob.positionData.angle = this.angle;
        this.mark(`sector:${Math.round(half*180/Math.PI)}`,this.origin,radius,this.angle,this.warn);
    }
    protected sweepSector(radius: number,half: number,hit: number,push=0) {
        for (const tank of this.zone.targets.slice()) {
            const a = this.mob.aim(tank);
            if (distance(this.origin,at(tank))>radius || Math.cos(a-this.angle)<Math.cos(half)) continue;
            if (this.hit(tank,hit) && push) tank.applyExternalKnockback(push*Math.cos(a),push*Math.sin(a));
        }
    }
}

class ShieldPush extends Sector {
    protected override get elementMove() { return "shieldPush"; }
    public override get warn() { return rules.shieldPush.warn; }
    protected override begin() {
        this.angle = this.mob.positionData.angle;
        this.announce(this.reachFor(rules.shieldPush.radius),rules.shieldPush.half);
    }
    protected override strike() {
        const { half,hit,push } = rules.shieldPush, radius = this.reachFor(rules.shieldPush.radius);
        this.sweepSector(radius,half,hit,push);
        return false;
    }
    protected override end() { (this.mob as Gladiator).lower(); }
}

class Trident extends Move {
    private line!: Lane;
    private leap?: { from: Point; angle: number; length: number };
    public override get warn() { return rules.retiarius.warn; }
    public override get moving() { return !!this.leap; }
    public override ready() { return !this.mob.held; }
    protected override begin() {
        const { width } = rules.retiarius, length = this.reachFor(rules.retiarius.length);
        this.line = this.lane(this.origin,this.mob.positionData.angle = this.mob.aim(this.target),length,width);
    }
    protected override run(age: number) {
        const spec = rules.retiarius;
        if (this.mob.held) return false;
        if (this.leap) return this.stepBack(age-spec.gap);
        if (age && age<spec.gap) return true;
        this.lanes([this.line],spec.hit);
        if (!age) {
            if (!this.owner.canReach(this.target)) return false;
            this.begin();
            return true;
        }
        if (!this.epic) return false;
        this.withdraw();
        return this.stepBack(0);
    }
    private withdraw() {
        const { lasts,slow } = catalog.retiarius, netR = this.reachFor(catalog.retiarius.radius), retreat = this.reachFor(rules.retiarius.retreat), from = this.origin;
        const caught = new WeakSet<LivingEntity>();
        const net = new Patch(this.zone,"pit:net",from,netR,lasts,this.mob,tank=>{
            if (caught.has(tank)) return;
            caught.add(tank);
            tank.applyEffect("slow",{sourceKey:"net",amount:slow,durationSec:lasts/SERVER_TPS});
            applyElementTouch(this.mob, tank, mobAffinity("ground:pit:net"), this.zone.game.tick);
        });
        net.physicsData.width = 1; // It lies open at once; thrown nets unfold with this value
        const angle = this.line.angle+Math.PI;
        const length = this.mob.reach(retreat,this.mob.physicsData.size,from,angle,true);
        this.leap = {from,angle,length};
        this.mob.sweep(true);
    }
    private stepBack(elapsed: number) {
        const { leapTicks } = rules.retiarius, retreat = this.reachFor(rules.retiarius.retreat);
        if (elapsed>=leapTicks) return false;
        const { from,angle,length } = this.leap!, p = this.origin, r = this.mob.physicsData.size;
        const left = length-distance(from,p);
        if (left<1e-6) return false;
        const step = this.mob.reach(Math.min(retreat/leapTicks,left),r,p,angle,true);
        const to = offset(p,angle,step);
        if (step<1e-6 || !fits(this.zone,to,r) || this.blocked(to,r)) return false;
        // Keep the path fixed even if the tank crosses to the other side during the leap.
        this.mob.positionData.angle = this.mob.aim(this.target);
        this.mob.setVelocity(angle,step);
        return true;
    }
    protected override end() {
        if (!this.leap) return;
        this.leap = undefined;
        this.mob.sweep(false);
        this.mob.halt();
    }
}

class ShortBolts extends Move {
    public override get warn() { return rules.ballista.warn; }
    private angles: number[] = [];
    public override ready() { return !this.mob.special?.soft && room(this.target)>=rules.ballista.count; }
    protected override begin() {
        const spec = rules.ballista, a = this.mob.positionData.angle = this.aim(spec.speed), r = this.size("bolt");
        this.angles = this.fan(a,spec.count,spec.half);
        for (const angle of this.angles) this.flightPath(this.edge(angle,r),angle,spec.length,r);
    }
    protected override run() {
        const { count,length,hit,speed } = rules.ballista, r = this.size("bolt");
        if (this.full(count)) return true;
        for (const a of this.angles) {
            const bolt = this.round("bolt",this.edge(a,r),a,hit,rules.life,"short");
            if (bolt) this.fly(bolt,a,speed,length);
        }
        return false;
    }
}

class Triple extends Burst {
    protected spec = {...rules.triple,speed:ballista.speed};
    protected look = "triple";
    public override get warn() { return this.spec.warn; }
    protected override inRange() { return this.zone.targets.includes(this.target) && this.mob.visible(this.target,this.reachFor(ballista.range)) && this.mob.clearPath(this.origin,at(this.target)); }
    protected override begin() { this.prepareNext(); }
    protected override prepareNext() {
        const a = this.mob.positionData.angle = this.heading(), r = this.size("bolt"), from = this.edge(a,r);
        this.flightPath(from,a,ballista.length,r,true);
    }
    protected override delayedShot() {
        const a = this.mob.positionData.angle, radius = this.size("bolt"), from = this.edge(a,radius);
        this.mark(`shot:${2*radius}:full`,from,this.mob.reach(ballista.length,radius,from,a),a,catalog.aggression.retry);
    }
    protected override releaseShot() {
        const a = this.mob.positionData.angle, { speed,hit } = this.spec, from = this.edge(a,this.size("bolt"));
        const bolt = this.round("bolt",from,a,hit,rules.life,this.look);
        if (bolt) this.fly(bolt,a,speed,ballista.length);
    }
    protected override end(cut: boolean) { if (!cut) (this.mob as Ballista).reload(); }
}

class Wave extends Move {
    public override get alongside() { return true; } // Keep the original beat clock running.
    private get radius() { return this.reachFor(rules.drummer.radius); }
    private nearest = Math.min(this.mob.physicsData.size,distance(this.origin,at(this.target)));
    public override get warn() { return Math.max(rules.drummer.warn,Math.floor((this.radius-this.nearest)/rules.dodgeSpeed)+1); }
    protected override begin() { this.circle(this.origin,this.radius); }
    protected override strike() {
        const { hit,push } = rules.drummer;
        this.impact([this.origin],this.radius,hit,tank=>{
            const a = this.mob.aim(tank);
            tank.applyExternalKnockback(push*Math.cos(a),push*Math.sin(a));
        });
        return false;
    }
}
class Notes extends Ring {
    protected spec = rules.notes;
    protected look = "note";
    public override get moving() { return true; }
}

/** Count distance on consecutive chase steps only. A lap, a turn in place or a teleport earns no spikes. */
export class Caltrops {
    private patches: Patch[] = [];
    private previous?: Point;
    private left: number = rules.chariot.step;
    constructor(private mob: Mob,private zone: Fields) {}
    public drive(chasing: boolean) {
        const p = at(this.mob), from = this.previous;
        this.previous = chasing ? p : undefined;
        if (!from) return;
        const d = distance(from,p);
        if (!d || d>catalog.chariot.fast*catalog.drummer.movement+1) return;
        this.left -= d;
        if (this.left>0) return;
        const { step,limit,radius,lasts,hit,slow,seconds } = rules.chariot;
        const a = toward(from,p)+Math.PI, point = offset(p,a,this.mob.physicsData.size-this.left);
        this.left += step;
        if (!fits(this.zone,point,radius) || !this.mob.clearPath(p,point)) return;
        this.patches = this.patches.filter(g=>g.hash && !g.deletionAnimation);
        if (this.patches.length>=limit) this.patches.shift()!.destroy(false);
        const struck = new WeakSet<LivingEntity>();
        this.patches.push(new Patch(this.zone,"mud:caltrops",point,radius,lasts,this.mob,(tank,spot)=>{
            if (struck.has(tank) || !this.mob.blow(tank,hit*catalog.damage[this.mob.rarity],spot)) return;
            struck.add(tank);
            tank.applyEffect("slow",{sourceKey:"caltrops",amount:slow,durationSec:seconds});
        }));
    }
    public clear() {
        for (const patch of this.patches) if (patch.hash) patch.destroy(false);
        this.patches = [];
        this.previous = undefined;
    }
}

function broadside(mob: Mob,zone: Fields) {
    const { half } = rules.archer, range = mob.reachFor(rules.archer.range), p = at(mob);
    let nearest: LivingEntity | undefined, best: number = Infinity;
    for (const tank of zone.targets) {
        if (!mob.visible(tank,range) || Math.abs(Math.sin(mob.aim(tank)-mob.positionData.angle))<Math.cos(half)) continue;
        const d = distance(p,at(tank));
        if (d<best && mob.clearPath(p,at(tank))) { nearest = tank; best = d; }
    }
    return nearest;
}

class Archer extends Move {
    public override get moving() { return true; }
    public override ready() { return room(this.target)>=(this.epic ? 2 : 1); }
    protected override strike() {
        const spec = rules.archer, a = this.aim(spec.speed), r = this.size("bolt");
        for (const angle of this.epic ? this.fan(a,2,spec.spread/2) : [a]) {
            const arrow = this.round("bolt",this.edge(angle,r),angle,spec.hit,spec.life,"arrow");
            if (arrow) this.fly(arrow,angle,spec.speed,spec.life*spec.speed);
        }
        return false;
    }
}

class Whip extends Sector {
    public override get warn() { return rules.beastmaster.warn; }
    private pets: Beast[] = [];
    protected override begin() { this.announce(this.reachFor(rules.beastmaster.range),rules.beastmaster.half); }
    protected override strike() {
        const { half,hit } = rules.beastmaster, range = this.reachFor(rules.beastmaster.range);
        this.sweepSector(range,half,hit);
        if (!this.epic || !this.owner.canReach(this.target)) return false;
        const { count,warn,attempts } = rules.pack, centre = at(this.target);
        const pack = (this.mob as Beastmaster).pack.filter(p=>!p.jammed && !p.held && !p.orders).slice(0,count);
        if (!pack.length) return false;
        const radius = rules.pack.radius + Math.max(...pack.map(p => p.sizeDelta), 0);
        for (let i=0;i<attempts;i++) {
            const slots = pack.map((pet,j)=>{
                const a = this.angle+2*Math.PI*(j+i/attempts)/count, p = offset(centre,a,radius);
                const from = at(pet), r = pet.physicsData.size, d = distance(from,p);
                if (!fits(this.zone,p,r) || this.blocked(p,r) || !this.mob.clearPath(this.origin,p) || !pet.clearPath(p,centre) ||
                    pet.reach(d,r,from,toward(from,p),true)<d) return;
                return {pet,p,angle:a+Math.PI};
            });
            if (slots.some(s=>!s)) continue;
            for (const slot of slots) {
                const {pet,p,angle} = slot!;
                pet.takePlace(p,angle);
                pet.windUp(angle,pet.reachFor(catalog.beast.length),warn);
                pet.orders = ()=>{
                    if (!pet.packRush()) pet.leaveHunt();
                };
                this.pets.push(pet);
            }
            return true;
        }
        return false;
    }
    protected override run() { return this.pets.some(p=>alive(p) && !!p.orders); }
    protected override end() {
        for (const pet of this.pets) if (alive(pet) && pet.orders) pet.leaveHunt();
    }
}

export const pitMoves: Partial<Record<Species,Book>> = {
    gladiator: {secondFrom,event:ShieldPush,timed:[{move:Javelin,interval:rules.gladiator.interval,minimum:rules.gladiator.near,range:rules.gladiator.far}]},
    retiarius: {secondFrom,timed:[{move:Trident,interval:rules.retiarius.interval,range:rules.retiarius.range}]},
    ballista: {secondFrom,volley:(_,i,advanced)=>advanced && (i+1)%rules.triple.every===0 ? Triple : undefined,
        volleyRange:ballista.range,timed:[{move:ShortBolts,interval:rules.ballista.interval,range:rules.ballista.range}]},
    drummer: {secondFrom,event:Notes,timed:[{move:Wave,interval:rules.drummer.interval,range:rules.drummer.range}]},
    chariot: {secondFrom,timed:[{move:Archer,interval:rules.archer.interval,target:broadside}]},
    beastmaster: {secondFrom,timed:[{move:Whip,interval:rules.beastmaster.interval,range:rules.beastmaster.range}]},
};
