import { EXPEDITION as catalog, type Species } from "../../../shared/src/catalog/expedition";
import type LivingEntity from "../Entity/Live";
import type { Mob } from "./Mob";
import type { Cluster, Mirror, Stone, Wraith } from "./CitadelMobs";
import { Bombs, LineOfCircles, Lob, Move, room, type Book } from "./MobMoves";
import { Dash, alive, at, distance, offset, type Lane, type Point } from "./SuperSkills";
import { Fire, Trail, type Mark } from "./Ground";

const { mobMoves: rules, aggression } = catalog;
const turn = Math.PI*2;

class Wall extends Move {
    private angle = this.aim(rules.ac.speed);
    private side = this.zone.random()<.5 ? -1 : 1;
    private row: Point[] = [];
    private next = 0;
    private second = false;
    public override get warn() {
        // Four adjacent rounds form the longer solid side. Escape either end from its midpoint.
        const { count,spacing,warn } = rules.ac;
        const clearance = (count-1)/4*spacing+this.size("shell")+this.target.physicsData.size;
        return Math.max(warn,Math.floor(clearance/rules.dodgeSpeed)+1);
    }
    protected override begin() {
        const spec = rules.ac;
        this.mob.positionData.angle = this.angle;
        this.row = [];
        for (let i=0;i<spec.count;i++) {
            const d = i-(spec.count-1)/2;
            if (d*this.side>0 && d*this.side<=spec.gap) continue;
            const p = offset(this.edge(this.angle,this.size("shell")),this.angle+Math.PI/2,d*spec.spacing);
            if (this.mob.clearPath(this.origin,p) && this.flightPath(p,this.angle,spec.speed*spec.life,this.size("shell"),true)) this.row.push(p);
        }
    }
    protected override run() {
        if (!this.row.length) {
            if (!this.second || this.now<this.next-this.warn) return this.second;
            this.begin();
            if (!this.row.length) return false;
        }
        if (this.now<this.next) return true;
        if (room(this.target)<this.row.length) {
            this.next = this.now+aggression.retry;
            for (const p of this.row) this.mark(`shot:${2*this.size("shell")}:full`,p,this.mob.reach(rules.ac.speed*rules.ac.life,this.size("shell"),p,this.angle),this.angle,aggression.retry);
            return true;
        }
        for (const p of this.row) this.shoot(this.angle,rules.ac,"",p);
        if (this.second || !this.epic) return false;
        this.second = true;
        this.row = [];
        this.side *= -1;
        this.next = this.now+rules.ac.again;
        return true;
    }
}

class Rams extends Move {
    private dash?: Dash;
    private path!: Lane;
    private leg = 0;
    private dueAt = 0;
    private stopped = false;
    public override get warn() { return this.mob.dodgeTicks(this.target,rules.spike.warn); }
    public override get moving() { return !!this.dash; }
    public override get charging() { return this.moving; }
    public override ready() { return !this.mob.held; }
    public override wall() { if (this.dash) this.stopped = true; }
    protected override begin() {
        this.stopped = false;
        this.dueAt = this.now+this.warn;
        const a = this.mob.positionData.angle = this.mob.aim(this.target);
        this.path = this.lane(this.origin,a,this.reachFor(rules.spike.length),2*this.mob.physicsData.size,this.warn,"dash");
    }
    protected override run() {
        if (this.mob.held) return false;
        if (this.now<this.dueAt) return true;
        const { speed,hit,count,extra } = rules.spike;
        this.dash ??= new Dash(this.mob,this.zone,this.path);
        if (this.dash.step(speed,(tank,p)=>this.hit(tank,hit,p)) && !this.stopped) return true;
        this.dash.stop(); this.dash = undefined;
        if (++this.leg>=(this.epic ? extra : count) || !this.owner.canReach(this.target)) return false;
        this.begin();
        return true;
    }
    protected override end() { this.dash?.stop(); }
}

class Traps extends Lob {
    protected kind = "mine" as const;
    protected spec = rules.megaTrapper;
    protected look = "mega";
    protected override get radius() { return this.size(this.kind)*this.spec.scale; }
    public override ready() {
        const p = at(this.target), a = this.mob.aim(this.target);
        const count = this.epic ? this.spec.extra-1 : this.spec.count;
        if (this.epic) this.sites.push(p);
        for (let i=0;i<count;i++) this.sites.push(offset(p,a+i*turn/count,this.spec.spread));
        return super.ready();
    }
    protected land(shot: Mob,p: Point) {
        this.impact([p],this.spec.radius,shot.getShieldThreatBase()/catalog.damage[this.mob.rarity]);
        shot.sweep(false);
        shot.armAfterExit(this.zone.targets.filter(t=>distance(at(t),p)<=Math.max(this.spec.radius,shot.physicsData.size+t.physicsData.size)));
        shot.orders = undefined;
        shot.halt();
        shot.lasts(this.spec.lasts);
    }
}

class Spin extends Move {
    private angle = this.mob.positionData.angle;
    private next = 0;
    public override get warn() { return rules.alphaPentagon.warn; }
    protected override begin() {
        const spec = rules.alphaPentagon, r = this.size("shell");
        for (let i=0;i<spec.count;i++) {
            const a = this.angle+turn*i/spec.count;
            this.flight(a,spec,this.edge(a,r));
        }
    }
    protected override run(age: number) {
        const spec = rules.alphaPentagon;
        if (age>=spec.lasts) return false;
        if (this.now<this.next) return true;
        if (!this.owner.canReach(this.target)) return false;
        if (room(this.target)<spec.count) { this.next = this.now+aggression.retry; return true; }
        this.mob.positionData.angle = this.angle;
        const r = this.size("shell");
        for (let i=0;i<spec.count;i++) {
            const a = this.angle+turn*i/spec.count;
            this.shoot(a,spec,"",this.edge(a,r));
        }
        this.angle += spec.turn;
        this.next = this.now+spec.every;
        return true;
    }
}

class Quake extends Move {
    protected override get elementMove() { return "alphaPentagon:alphaQuake"; }
    private lines: Lane[] = [];
    public override get warn() { return rules.alphaQuake.warn; }
    protected override begin() { this.lines = this.pentagon(rules.alphaQuake); }
    protected override strike() {
        this.lanes(this.lines.filter(l=>this.mob.clearPath(this.origin,l.from)),rules.alphaQuake.hit);
        return false;
    }
}

class Splinters extends Move {
    private angles: number[] = [];
    public override get warn() { return rules.mirror.warn; }
    public override ready() { return (this.mob as Mirror).hasGlass; }
    protected override begin() {
        const spec = rules.mirror, r = this.size("shell");
        this.angles = this.fan(this.aim(spec.speed),spec.count,spec.half);
        for (const a of this.angles) this.flight(a,spec,this.edge(a,r));
    }
    protected override run() {
        if (!this.ready()) return false;
        if (this.full(this.angles.length)) return true;
        const r = this.size("shell");
        for (const a of this.angles) this.shoot(a,rules.mirror,"glass",this.edge(a,r));
        return false;
    }
}

class Shatter extends Move {
    protected override get elementMove() { return "shatter"; }
    protected override strike() {
        const spec = rules.shatter, r = this.size("shell");
        const angles = this.fan(this.mob.positionData.angle,spec.count,spec.half);
        const starts = angles.map(a => ({ a, from: this.edge(a,r) }));
        this.owner.defer(()=>{
            if (!this.owner.canReach(this.target)) return true;
            if (room(this.target)<starts.length) return false;
            for (const { a,from } of starts) this.shoot(a,spec,"glass",from);
            return true;
        });
        return false;
    }
}

/** The ordinary dash owns its first leg. The follow-up keeps the same warning slot until the last shadow. */
class ReturnDash extends Move {
    private get wraith() { return this.mob as Wraith; }
    private path?: Lane;
    private dash?: Dash;
    private stopped = false;
    private resting = false;
    private images: { p: Point; due: number; mark: Mark }[] = [];
    private aimTicks = this.mob.dodgeTicks(this.target,rules.wraith.warn);
    public override get warn() { return rules.wraith.wait+this.aimTicks; }
    public override get charging() { return !!this.dash; }
    public override get moving() { return this.charging; }
    public override wall() { if (this.dash) this.stopped = true; }
    private leave(from: Point) {
        if (!this.epic) return;
        const { shadows,delay,radius } = rules.wraith, end = this.origin;
        if (distance(from,end)<1) return;
        for (let i=1;i<=shadows;i++) {
            const t = i/(shadows+1), p = { x:from.x+(end.x-from.x)*t,y:from.y+(end.y-from.y)*t };
            this.images.push({p,due:this.now+delay,mark:this.mark("circle:echo",p,radius,0,delay)});
        }
    }
    protected override begin() { this.leave(this.wraith.dashStart); }
    private detonate() {
        while (this.images.length && this.images[0].due<=this.now) {
            const {p,mark} = this.images.shift()!;
            if (mark.hash) mark.destroy(false);
            this.impact([p],rules.wraith.radius,rules.wraith.blast);
        }
    }
    protected override warning(left: number) {
        this.detonate();
        if (left!==this.aimTicks) return;
        if (!this.owner.canReach(this.target) || this.mob.held) return this.cancel();
        const angle = this.mob.positionData.angle = this.mob.aim(this.target);
        const { dash,speed } = catalog.wraith;
        this.path = this.lane(this.origin,angle,dash*speed,this.mob.physicsData.size*2,left,"dash");
    }
    protected override run(age: number) {
        this.detonate();
        if (this.resting) return this.images.length>0;
        if (!this.path || this.mob.held) return false;
        this.dash ??= new Dash(this.mob,this.zone,this.path);
        if (this.dash.step(catalog.wraith.speed,(tank,p)=>this.hit(tank,rules.wraith.hit,p)) && !this.stopped && age<catalog.wraith.dash) return true;
        this.leave(this.path.from);
        this.rest();
        return this.images.length>0;
    }
    private rest() {
        this.dash?.stop(); this.dash = undefined;
        this.resting = true;
        this.wraith.rest();
    }
    protected override end() { if (!this.resting) this.rest(); }
}

/** A normal stone keeps its original flight, hull falloff and damage. New lobs share the shootable bomb path. */
abstract class Siege extends Bombs {
    protected kind = "shell" as const;
    protected look = "stone";
    private singles: Stone[] = [];
    private extra = false;
    private waiting = false;
    public override ready() { return this.sites.length ? super.ready() : room(this.target)>0 && this.canLand(at(this.target)); }
    private single(ahead: boolean) {
        const p = at(this.target), v = this.target.velocity;
        if (ahead) { p.x += v.x*this.warn; p.y += v.y*this.warn; }
        if (!this.canLand(p)) return;
        const stone = this.mob.shot(this.mob.aim(this.target),"stone") as Stone;
        this.mob.setFree(stone);
        if (!stone.hash) return;
        this.owner.track(stone,this.target);
        this.singles.push(stone);
        stone.throwTo(p,true);
    }
    protected override begin() {
        if (this.sites.length) super.begin();
        else this.single(false);
    }
    protected override warning(left: number) {
        super.warning(left);
        if (this.epic && !this.extra && this.warn-left===rules.catapult.again) {
            this.extra = true;
            this.waiting = true;
            this.owner.defer(()=>{
                const near = this.reachFor(catalog.catapult.range[0]), far = this.reachFor(catalog.catapult.range[1]);
                if (!this.active || !this.mob.visible(this.target,far) || distance(this.origin,at(this.target))<near || !this.owner.flightClear(this.origin,at(this.target))) {
                    this.waiting = false;
                    return true;
                }
                if (!room(this.target)) return false;
                this.waiting = false;
                this.single(true);
                return true;
            });
        }
    }
    protected override strike() { super.strike(); return true; }
    protected override run() { return this.waiting || this.singles.some(alive); }
    protected override end(cut: boolean) { if (cut) for (const stone of this.singles) stone.disarm(); }
}
class Single extends Siege { protected spec = rules.catapult; }
class Scatter extends Siege {
    protected spec = rules.catapult;
    public override ready() {
        const p = at(this.target);
        this.sites.push(p);
        for (let i=0;i<this.spec.count-1;i++) this.sites.push(offset(p,i*turn/(this.spec.count-1),this.spec.spread));
        return super.ready();
    }
}
class Incendiary extends Siege {
    protected spec = rules.fireStone;
    protected override look = "firestone";
    protected override get elementMove() { return "catapult:fireStone"; }
    public override ready() { this.sites = [at(this.target)]; return super.ready(); }
    protected override land(shot: Mob,p: Point) {
        super.land(shot,p);
        const { fire,lasts,burn } = this.spec;
        new Fire(this.zone,p,(tank,from)=>this.hit(tank,burn,from),this.mob.group,undefined,{radius:fire,lasts,source:this.mob});
    }
}

class Rays extends Move {
    private tanks: LivingEntity[] = [];
    private lines: Lane[] = [];
    public override get warn() { return rules.cluster.warn; }
    public override get warnedTanks() { return this.tanks; }
    public override get alongside() { return true; }
    public override ready() {
        const p = this.origin, range = this.reachFor(rules.cluster.range);
        this.tanks = this.zone.targets.filter(t=>this.mob.visible(t,range) && this.mob.clearPath(p,at(t)))
            .sort((a,b)=>distance(p,at(a))-distance(p,at(b))).slice(0,this.epic ? 2 : 1);
        if (!this.tanks.length) return false;
        this.target = this.tanks[0];
        return true;
    }
    protected override begin() {
        (this.mob as Cluster).rayAt = this.now+rules.cluster.interval;
        const { width,half } = rules.cluster, range = this.reachFor(rules.cluster.range), angles = this.tanks.map(t=>this.mob.aim(t));
        if (this.epic && angles.length===1) angles.push(angles[0]+half);
        this.lines = angles.map(a=>this.lane(this.origin,a,range,width));
    }
    protected override strike() {
        this.lanes(this.lines,rules.cluster.hit);
        return false;
    }
}

class Spectrum extends Move {
    private static readonly looks = ["prism10", "prism14", "prism18"] as const;
    public override get moving() { return true; }
    protected override strike() {
        const {speeds,life,sides,angle,hit} = rules.prism, count = this.epic ? sides : 1;
        const until = this.now+Math.floor(this.mob.pace(catalog.prism.rest)/2);
        this.owner.defer(()=>{
            if (this.now>=until || !this.owner.canReach(this.target)) return true;
            if (room(this.target)<count*speeds.length) return false;
            const heading = this.aim(speeds[1]), r = this.size("shell");
            for (let i=0;i<count;i++) {
                const a = heading+(i-(count-1)/2)*angle, from = this.edge(a,r);
                for (let k=0;k<speeds.length;k++) this.shoot(a,{speed:speeds[k],life,hit},Spectrum.looks[k],from);
            }
            return true;
        });
        return false;
    }
}

class Flame extends Move {
    public override get warn() { return rules.ember.warn; }
    private line!: Lane;
    protected override begin() {
        const { width } = rules.ember, length = this.reachFor(rules.ember.length);
        this.line = this.lane(this.origin,this.mob.positionData.angle = this.mob.aim(this.target),length,width);
    }
    protected override strike() {
        const { from,angle,length,width } = this.line;
        this.lanes([this.line],rules.ember.hit);
        if (this.epic) {
            const lit = this.now+catalog.ember.kindle;
            const trail = new Trail(this.zone,from,angle,width,rules.ember.lasts,this.mob,(tank,p)=>{
                if (this.now>lit && this.mob.clearPath(from,p) && this.mob.clearPath(p,at(tank)) && Fire.burns(tank,this.now)) this.hit(tank,catalog.species.ember.damage,p);
            },"burn",catalog.ember.kindle + 1);
            trail.physicsData.size = this.mob.reach(length,width/2,from,angle);
        }
        return false;
    }
}

class Hands extends LineOfCircles {
    protected spec = rules.tombstone;
    protected override get count() { return this.epic ? this.spec.count : 1; }
    protected override onImpact(tank: LivingEntity) {
        tank.applyEffect("lockdown",{durationSec:this.spec.seconds,sourceActor:this.mob.toCombatActorRef()});
    }
}

export const citadelMoves: Partial<Record<Species,Book>> = {
    fallenTank: {timed:[
        {move:Wall,variant:"ac",interval:rules.fallenTank.interval},
        {move:Rams,variant:"spike",interval:rules.fallenTank.interval},
        {move:Traps,variant:"megaTrapper",interval:rules.fallenTank.interval},
    ]},
    alphaPentagon: {timed:[{move:Spin,interval:rules.alphaPentagon.interval},{move:Quake,interval:rules.alphaQuake.interval,epic:true}]},
    mirror: {event:Shatter,timed:[{move:Splinters,interval:rules.mirror.interval}]},
    wraith: {event:ReturnDash},
    catapult: {volley:(_,i)=>[Single,Scatter,Incendiary][i%3],volleyRange:catalog.catapult.range[1],overWalls:true},
    cluster: {event:Rays},
    prism: {event:Spectrum},
    ember: {timed:[{move:Flame,interval:rules.ember.interval,range:catalog.ember.ring}]},
    tombstone: {timed:[{move:Hands,interval:rules.tombstone.interval,range:rules.tombstone.range}]},
};
