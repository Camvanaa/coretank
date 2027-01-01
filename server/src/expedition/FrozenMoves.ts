import { SERVER_TPS } from "../../../shared/src";
import { mobAffinity } from "../../../shared/src/catalog/affinities";
import { EXPEDITION as catalog, type Species } from "../../../shared/src/catalog/expedition";
import { applyElementTouch } from "../coretank/elementCombat";
import type LivingEntity from "../Entity/Live";
import { fly as lob } from "../Entity/Tank/Projectile/lob";
import type { Fields } from "./Fields";
import type { IceDiver, IceSkiff, Torpedo } from "./FrozenMobs";
import { Mark, Trail, groundElementDue } from "./Ground";
import type { Mob } from "./Mob";
import { Move, type Book, type MobMoves } from "./MobMoves";
import { Dash, SuperSkill, Wave, alive, at, distance, inside, offset, type Lane, type Point } from "./SuperSkills";

const { mobMoves: rules, superSkills: skills } = catalog;
const turn = Math.PI*2, rad = Math.PI/180;
const toward = (p: Point,q: Point) => Math.atan2(q.y-p.y,q.x-p.x);

/** Closely spaced shots in one fan cannot shotgun the same hull at the muzzle. */
export function oneImpact(struck = new WeakSet<LivingEntity>()) {
    return (tank: LivingEntity) => {
        if (struck.has(tank)) return true;
        struck.add(tank);
        return false;
    };
}

export function raiseIce(zone: Fields, owner: Mob, p: Point, lasts: number, wall = false) {
    const ice = zone.spawnMob("icePillar",owner.rarity,p.x,p.y);
    owner.adopt(ice);
    if (wall) ice.nameData.name += ":wall";
    else ice.healthData.health = ice.healthData.maxHealth = owner.healthData.maxHealth/6;
    ice.lasts(lasts);
    return ice;
}

abstract class FrozenMove extends Move {
    public empowered = false;
}

/** Both versions share their footprint and hit rules. Only the Super owns the independent encounter clock. */
function skill(
    Type: new (owner: MobMoves,target: LivingEntity)=>FrozenMove,
    spec: { every: number; warn: number },
    range?: "own" | ((mob: Mob) => number)
) {
    return class extends SuperSkill {
        protected readonly spec = spec;
        private move?: FrozenMove;
        public override get warn() { return this.move?.warn ?? this.spec.warn; }
        protected override get selfCentred() { return range === "own"; }
        protected override get lockRange() {
            return typeof range !== "function" || this.mob.isBoss || this.zone.isSpiral ? super.lockRange : range(this.mob);
        }
        protected override get retaliationRange() {
            return typeof range === "function" ? Math.max(this.lockRange, this.reachFor(skills.retaliation)) : super.retaliationRange;
        }
        public override get holds() { return !!this.move?.holds; }
        public override get replacesContact() { return !!this.move?.charging; }
        public override wall(x: number,y: number) {
            this.move?.wall(x,y);
            if (!this.move?.active) this.cancel();
        }
        protected override ready(target: LivingEntity) {
            if (!this.mob.moves || !this.mob.clearPath(at(this.mob),at(target))) return false;
            const move = new Type(this.mob.moves,target);
            move.empowered = true;
            if (!move.ready()) return false;
            this.move = move;
            return true;
        }
        protected begin() { this.move!.start(); }
        protected override warning() {
            this.move?.step();
            if (!this.move?.active) this.cancel();
        }
        protected override strike() { return true; }
        protected override run() { this.move?.step(); return !!this.move?.active; }
        protected override end() { this.move?.cancel(); this.move = undefined; }
    };
}

class Spires extends FrozenMove {
    private get spec() { return this.empowered ? skills.iciclespire : rules.iciclespire; }
    public override get warn() { return this.spec.warn; }
    private steps: (Lane | undefined)[] = [];
    private struck = new WeakSet<LivingEntity>();
    protected override begin() {
        const { length: baseLength,count,angle,gap } = this.spec, { width } = rules.iciclespire;
        const heading = this.mob.positionData.angle = this.mob.aim(this.target);
        const forks = this.empowered ? [0,-1,1] : this.epic ? [0,1] : [0];
        const baseStart = this.delta;
        const totalLen = this.empowered && !this.zone.isSpiral
            ? Math.max(this.mob.attackRange(baseLength), this.mob.sightRange(skills.range))
            : this.mob.attackRange(baseLength);
        const length = totalLen - baseStart;
        const lines = forks.map(side=>{
            const a = heading+side*angle*rad;
            return { angle:a, reach:this.mob.reach(totalLen,width/2,this.origin,a,true) };
        });
        for (let i=0;i<count;i++) for (const line of lines) {
            const start = baseStart+length*i/count, size = Math.min(length/count,line.reach-start);
            const from = offset(this.origin,line.angle,start);
            this.steps.push(size<width ? undefined : this.lane(from,line.angle,size,width,this.warn+gap*this.steps.length));
        }
    }
    protected override run(age: number) {
        const { gap,hit,lasts } = this.spec, line = this.steps[age/gap];
        if (line && this.mob.clearPath(this.origin,line.from)) {
            const p = offset(line.from,line.angle,line.length/2);
            if (!this.blocked(p,line.width/2) && this.mob.clearPath(this.origin,p)) {
                raiseIce(this.zone,this.mob,p,lasts);
                for (const tank of this.zone.targets.slice()) {
                    if (this.struck.has(tank) || !inside(line,at(tank))) continue;
                    this.struck.add(tank);
                    if (this.hit(tank,hit,line.from)) tank.applyEffect("freeze",{amount:rules.iciclespire.freeze});
                }
            }
        }
        return age<gap*(this.steps.length-1);
    }
}

export class MineBurst extends Move {
    public scatter(p: Point, struck: WeakSet<LivingEntity>) {
        const { count,flight,shard,life } = rules.seamine, r = this.size("shell"), size = this.mob.physicsData.size;
        for (let i=0;i<count;i++) {
            const a = i*turn/count, d = this.mob.reach(size,Math.max(r,2),p,a);
            const from = offset(p,a,d<size ? Math.max(0,d-1) : size);
            const shot = this.shoot(a,{speed:flight,hit:shard,life},"icicle",from);
            if (shot) shot.onHullHit = oneImpact(struck);
        }
    }
}

class Minefield extends FrozenMove {
    protected override get elementMove() { return "seamine:mine"; }
    private airTime?: number;
    public override get warn() {
        return this.airTime ??= this.mob.lobTicks(skills.seamine.warn, skills.range, distance(this.origin, at(this.target)));
    }
    private sites = new Map<number,{p: Point; mine: Mob}>();
    protected override begin() {
        const { count,gap,radius,spread,hit } = skills.seamine, centre = at(this.target), from = this.origin, since = this.now;
        for (let i=0;i<count;i++) {
            const p = offset(centre,this.mob.aim(this.target)+turn*i/count,spread);
            const size = this.size("mine")/2, ticks = this.warn+i*gap;
            if (this.blocked(p,size) || !this.mob.clearPath(from,p)) continue;
            const mine = this.body("mine",from,toward(from,p),hit,ticks+2,size);
            if (!mine) continue;
            mine.sweep(true);
            mine.orders = ()=>{
                mine.halt();
                lob(mine,from,p,Math.min(1,(this.now-since)/this.warn),size);
            };
            const mark = this.circle(p,radius,ticks,"drop");
            this.sites.set(i*gap,{p,mine});
            mine.onRoundEnd = ()=>{ this.sites.delete(i*gap); mark.destroy(false); };
        }
    }
    protected override run(age: number) {
        const { count,gap,radius,hit } = skills.seamine, site = this.sites.get(age);
        if (site && alive(site.mine)) {
            site.mine.destroy(false);
            if (!this.blocked(site.p,0) && this.mob.clearPath(this.origin,site.p)) this.impact([site.p],radius,hit);
        }
        return age<(count-1)*gap;
    }
    protected override end() { for (const {mine} of this.sites.values()) mine.destroy(false); }
}

class Breach extends FrozenMove {
    private get diver() { return this.mob as IceDiver; }
    private get spec() { return this.empowered ? skills.icediver : rules.icediver; }
    private get breachRadius() { return this.reachFor(this.spec.radius); }
    public override get warn() { return this.spec.warn; }
    private left = 0;
    private chaseUntil = 0;
    private dueAt = Infinity;
    public override get moving() { return this.dueAt===Infinity; }
    public override ready() { return !this.mob.held; }
    private chase() {
        this.diver.dive(true);
        this.dueAt = Infinity;
        this.chaseUntil = this.now+(this.empowered ? rules.icediver.chase : this.diver.diveTicks);
    }
    protected override begin() {
        this.left = this.empowered ? skills.icediver.count : this.epic ? 2 : 1;
        this.chase();
    }
    private pursue() {
        const { speed,count,flight,life } = rules.icediver, near = this.reachFor(rules.icediver.near), d = distance(this.origin,at(this.target));
        if (!this.mob.visible(this.target,this.reachFor(skills.retaliation)) || this.mob.held) return this.cancel();
        if (this.now<this.chaseUntil && d>near) {
            this.mob.move(this.mob.positionData.angle = this.mob.aim(this.target),speed,d);
            return;
        }
        this.mob.halt();
        this.diver.cracking = true;
        const warn = this.mob.dodgeTicks(this.target,this.warn);
        this.dueAt = this.now+warn;
        this.circle(this.origin,this.breachRadius,warn);
        if (!this.empowered) for (let i=0;i<count;i++) {
            const a = turn*i/count, r = this.size("shell"), from = this.edge(a,r), len = this.mob.reach(flight*life,r,from,a);
            if (len) this.mark(`shot:${2*r}`,from,len,a,warn);
        }
    }
    protected override warning() { if (this.moving) this.pursue(); }
    protected override run() {
        if (this.moving) { this.pursue(); return this.active; }
        if (this.now<this.dueAt) return true;
        const { count,flight,shard,life } = rules.icediver;
        const struck = new WeakSet<LivingEntity>();
        this.impact([this.origin],this.breachRadius,this.spec.hit,t=>struck.add(t));
        if (!this.empowered) for (let i=0;i<count;i++) {
            const a = turn*i/count;
            const shot = this.shoot(a,{speed:flight,hit:shard,life},"icicle",this.edge(a,this.size("shell")));
            if (shot) shot.onHullHit = oneImpact(struck);
        }
        if (!this.active || !--this.left) return false;
        const prey = this.mob.moveTarget(this.empowered ? skills.range : this.diver.diveRange);
        if (!prey || !this.mob.startWarning(prey,Infinity,true)) return false;
        this.target = prey;
        this.chase();
        return true;
    }
    protected override end(cut: boolean) {
        this.diver.dive(false);
        if (!cut && this.empowered) this.mob.stunned(skills.icediver.down);
        else this.diver.until = this.now+rules.icediver.rest;
    }
}

class Smash extends FrozenMove {
    private get spec() { return this.empowered ? skills.hullcracker : rules.hullcracker; }
    private get length() { return this.reachFor(this.spec.length); }
    public override get warn() { return this.spec.warn; }
    private heading = 0;
    public override ready() { return !this.empowered || distance(this.origin,at(this.target))<=this.length; }
    private face(a: number, ticks: number) {
        this.heading = this.mob.positionData.angle = a;
        this.mark(`sector:${this.spec.half}`,this.origin,this.length,a,ticks);
    }
    protected override begin() {
        this.face(this.mob.aim(this.target),this.warn);
        if (this.epic && !this.empowered) this.flight(this.heading,{speed:rules.hullcracker.speed,life:rules.hullcracker.life,hit:rules.hullcracker.plate},this.edge(this.heading,this.size("shell")));
    }
    protected override run(age: number) {
        if (this.empowered && age && age<skills.hullcracker.again) return true;
        const { half,hit } = this.spec, length = this.length, { wear,push,speed,life,plate } = rules.hullcracker;
        const struck = new WeakSet<LivingEntity>();
        for (const tank of this.zone.targets.slice()) {
            const a = this.mob.aim(tank);
            if (distance(this.origin,at(tank))>length || Math.cos(a-this.heading)<Math.cos(half*rad)) continue;
            if (this.mob.blow(tank,hit*catalog.damage[this.mob.rarity],this.mob,wear)) {
                struck.add(tank);
                this.zone.push(tank,{x:push*Math.cos(a),y:push*Math.sin(a)});
            }
        }
        if (!this.active) return false;
        if (!this.empowered && this.epic) {
            const shot = this.shoot(this.heading,{speed,life,hit:plate},"scrap",this.edge(this.heading,this.size("shell")));
            if (shot) shot.onHullHit = tank=>struck.has(tank);
        }
        if (this.empowered && !age) { this.face(this.heading+Math.PI,skills.hullcracker.again); return true; }
        if (this.empowered) this.mob.stunned(skills.hullcracker.down);
        return false;
    }
}

class Horn extends FrozenMove {
    private get spec() { return this.empowered ? skills.foghorn : rules.foghorn; }
    private get radius() { return this.reachFor(this.spec.radius); }
    public override get warn() { return this.spec.warn; }
    private heading = 0;
    private front!: Wave;
    private next = new WeakMap<LivingEntity,number>();
    protected override begin() {
        this.heading = this.mob.positionData.angle = this.mob.aim(this.target)+Math.PI/4;
        this.mark(this.empowered ? "wave:warn" : "circle",this.origin,this.radius,this.heading,this.warn);
    }
    protected override run(age: number) {
        const { lasts,hit } = this.spec, radius = this.radius, { freeze,blind,grace } = rules.foghorn;
        const returning = age>=lasts && this.epic;
        const touch = (tank: LivingEntity) => {
            if (this.now<(this.next.get(tank) ?? 0) || !this.hit(tank,hit)) return;
            this.next.set(tank,this.now+grace);
            tank.applyEffect("blind",{durationSec:blind});
            tank.applyEffect("freeze",{amount:freeze});
        };
        if (age) this.front.advance(this.zone.targets,radius*(age>lasts ? 2-age/lasts : age/lasts),touch);
        if (!age || age===lasts && returning) {
            const kind = this.empowered ? "wave" : "wave:full";
            this.mark(kind+(returning ? ":in" : ""),this.origin,radius,this.heading,lasts);
            this.front = new Wave(this.origin,this.heading,this.empowered ? skills.waveGap : 0);
            this.front.advance(this.zone.targets,returning ? radius : 0,touch);
        }
        return age<lasts*(this.epic ? 2 : 1);
    }
}

class Salvo extends FrozenMove {
    private get spec() { return this.empowered ? skills.torpedoboat : rules.torpedoboat; }
    private get speedScale() { return this.empowered ? 1 : this.mob.shotSpeedScale; }
    public override get warn() { return this.spec.warn; }
    private paths: Lane[] = [];
    protected override begin() {
        const { spread } = this.spec, { length: baseLength,top } = rules.torpedo, r = this.size("torpedo");
        const length = !this.empowered ? Math.max(baseLength, this.mob.attackRange(rules.torpedoboat.range))
            : this.zone.isSpiral ? baseLength : Math.max(this.mob.attackRange(baseLength), this.mob.sightRange(skills.range));
        const count = this.epic && !this.empowered ? rules.torpedoboat.extra : this.spec.count;
        const heading = this.mob.positionData.angle = this.aim(top * this.speedScale);
        for (const angle of this.fan(heading,count,spread*(count-1)/2)) {
            const path = this.flightPath(this.edge(angle,r),angle,length,r);
            if (path) this.paths.push(path);
        }
    }
    protected override run() {
        const { hit,peak } = this.spec, intercept = oneImpact();
        for (const {from,angle,length} of this.paths) {
            const shot = this.empowered ? this.body("torpedo",from,angle,hit,1) : this.round("torpedo",from,angle,hit,1);
            if (shot) {
                shot.onHullHit = intercept;
                (shot as Torpedo).launch(peak/hit,length,this.speedScale);
            }
        }
        return false;
    }
}

class Glide extends Move {
    private line!: Lane;
    private dash?: Dash;
    private side: Lane[] = [];
    private fired = false;
    private struck = new WeakSet<LivingEntity>();
    private get dashLength() { return this.mob.chargeRange(rules.iceskiff.length); }
    public override get warn() { return this.mob.dodgeTicks(this.target,rules.iceskiff.warn); }
    public override get moving() { return !!this.dash; }
    public override get charging() { return this.moving; }
    public override ready() { return !this.mob.held; }
    protected override begin() {
        const { spread,life,speed } = rules.iceskiff, angle = this.mob.positionData.angle;
        this.line = this.lane(this.origin,angle,this.dashLength,2*this.mob.physicsData.size,this.warn,"dash");
        const p = offset(this.origin,angle,this.line.length/2);
        for (const sign of [-1,1]) for (const a of this.fan(angle+sign*Math.PI/2,2,spread)) {
            const r = this.size("shell"), reach = this.mob.reach(speed*life,r,p,a);
            if (!reach) continue;
            const ticks = this.warn+Math.ceil(this.line.length/(2*catalog.species.iceskiff.drift));
            this.mark(`shot:${2*r}`,p,reach,a,ticks);
            this.side.push({from:p,angle:a,length:reach,width:2*r});
        }
    }
    public override wall(x: number,y: number) {
        if (this.dash && x*Math.cos(this.line.angle)+y*Math.sin(this.line.angle)<0) this.cancel();
    }
    protected override run() {
        if (this.mob.held || this.age>=skills.iceskiff.limit) return false;
        const { speed,dart,width,lasts,slow } = rules.iceskiff;
        this.dash ??= new Dash(this.mob,this.zone,this.line);
        const moved = distance(this.line.from,this.origin), slide = catalog.species.iceskiff.drift;
        if (!this.fired && moved>=this.line.length/2) {
            this.fired = true;
            for (const path of this.side) {
                const shot = this.round("shell",path.from,path.angle,dart,1,"icicle");
                if (shot) {
                    shot.onHullHit = oneImpact(this.struck);
                    this.fly(shot,path.angle,speed,path.length);
                }
            }
        }
        if (this.dash.step(slide,(tank,p)=>{
            if (!this.struck.has(tank) && this.hit(tank,rules.iceskiff.hit,p)) this.struck.add(tank);
        })) return true;
        if (this.line.length<this.dashLength) (this.mob as IceSkiff).beach();
        if (this.epic && moved>0) {
            const trailWidth = 2*this.reachFor(width/2);
            const trail = new Trail(this.zone,this.line.from,this.line.angle,trailWidth,lasts,this.mob,(tank,p)=>{
                if (!this.mob.clearPath(p,at(tank))) return;
                tank.applyEffect("slow",{sourceKey:"ice",amount:slow,durationSec:rules.refresh/SERVER_TPS});
                if (groundElementDue(tank, "ground:ice", this.zone.game.tick)) {
                    applyElementTouch(this.mob, tank, mobAffinity("ground:ice"), this.zone.game.tick);
                }
            });
            trail.physicsData.size = moved;
        }
        return false;
    }
    protected override end() { this.dash?.stop(); this.dash = undefined; }
}

/** An arc has one lifetime per part of the run, and one damage clock per tank. */
class IceTrack extends Mark {
    private history: {tick: number; angle: number}[] = [];
    private next = new WeakMap<LivingEntity,number>();
    constructor(zone: Fields,mob: Mob,p: Point,private start: number,private orbit: number,private trackWidth: number) {
        super(zone,`wave:track:${Math.round(trackWidth)}`,p,orbit,start,Infinity,mob);
    }
    public extendTo(angle: number) { this.history.push({tick:this.game.tick,angle}); }
    protected override act() {
        const { slow,interval,burn,lasts } = skills.iceskiff, radius = this.orbit, width = this.trackWidth, tick = this.game.tick;
        while (this.history.length && this.history[0].tick+lasts<=tick) this.start = this.history.shift()!.angle;
        if (!this.history.length || !alive(this.caster)) return this.destroy(false);
        const span = this.history[this.history.length-1].angle-this.start, p = this.positionData.values;
        this.positionData.angle = this.start;
        this.physicsData.width = span;
        for (const tank of this.zone.targets.slice()) {
            const q = at(tank), a = toward(p,q);
            if (tank.isPhased() || Math.abs(distance(p,q)-radius)>width/2 || ((a-this.start)%turn+turn)%turn>span || !this.caster.clearPath(p,q)) continue;
            tank.applyEffect("slow",{sourceKey:"ice",amount:slow,durationSec:rules.refresh/SERVER_TPS});
            if (tick<(this.next.get(tank) ?? 0)) continue;
            if (this.caster.blow(tank,burn*catalog.damage[this.caster.rarity],offset(p,a,radius),1,"ground:ice")) this.next.set(tank,tick+interval);
        }
    }
}

class Carve extends FrozenMove {
    private centre = at(this.target);
    private initial = toward(this.centre,this.origin);
    private track?: IceTrack;
    private line?: Lane;
    private dash?: Dash;
    private dueAt = Infinity;
    private last = 0;
    private progress = 0;
    private plan?: Mark;
    private get orbit() { return this.reachFor(skills.iceskiff.radius); }
    private get trackWidth() { return 2*this.reachFor(skills.iceskiff.width/2); }
    public override get warn() { return skills.iceskiff.warn; }
    public override get moving() { return this.age>=0 && (!this.line || !!this.dash); }
    public override get charging() { return this.active; }
    public override ready() { return !this.mob.held && !this.blocked(offset(this.centre,this.initial,this.orbit),this.mob.physicsData.size); }
    protected override begin() {
        this.mob.sweep(true);
        this.plan = this.mark(`wave:course:${Math.round(this.trackWidth)}`,this.centre,this.orbit,this.initial,Infinity);
    }
    public override wall(x: number,y: number) {
        if (this.moving && this.mob.velocity.x*x+this.mob.velocity.y*y<0) this.cancel();
    }
    protected override run(age: number) {
        const { arc,dash,hit,speed } = skills.iceskiff, radius = this.orbit, slide = catalog.species.iceskiff.drift;
        if (this.mob.held || age>skills.iceskiff.limit) return false;
        if (this.line) {
            if (this.now<this.dueAt) return true;
            this.dash ??= new Dash(this.mob,this.zone,this.line);
            return this.dash.step(speed,(tank,p)=>this.hit(tank,hit,p));
        }
        const p = this.origin, heading = toward(this.centre,p);
        if (!this.mob.clearPath(this.centre,p)) return false;
        if (!this.track && Math.abs(distance(p,this.centre)-radius)<.1) {
            this.track = new IceTrack(this.zone,this.mob,this.centre,this.initial,radius,this.trackWidth);
            this.last = this.initial;
        }
        if (this.track) {
            this.progress += Math.max(0,Math.atan2(Math.sin(heading-this.last),Math.cos(heading-this.last)));
            this.last = heading;
            this.track.extendTo(this.initial+this.progress);
            if (this.progress>=arc*rad-1e-5) {
                this.plan?.destroy(false);
                this.plan = undefined;
                this.mob.halt();
                const dashWarn = this.mob.dodgeTicks(this.target,dash);
                this.line = this.lane(p,toward(p,this.centre),2*radius,2*this.mob.physicsData.size,dashWarn,"dash");
                this.dueAt = this.now+dashWarn;
                return true;
            }
        }
        const ahead = this.track ? Math.min(arc*rad,this.progress+slide/radius) : 0;
        const q = offset(this.centre,this.initial+ahead,radius);
        this.mob.move(this.mob.positionData.angle = toward(p,q),slide,distance(p,q));
        return true;
    }
    protected override end(cut: boolean) {
        if (cut) this.track?.destroy(false);
        this.dash?.stop();
        this.mob.sweep(false);
        this.mob.halt();
    }
}

export const frozenMoves: Partial<Record<Species,Book>> = {
    iciclespire: {timed:[{move:Spires,interval:rules.iciclespire.interval,range:rules.iciclespire.length,ranged:true}]},
    seamine: {}, icediver: {event:Breach},
    iceskiff: {timed:[{move:Glide,interval:rules.iceskiff.interval,target:mob=>mob.moveTarget(mob.chargeRange(catalog.aggression.range)-mob.sizeDelta)}]},
    hullcracker: {timed:[{move:Smash,interval:rules.hullcracker.interval,range:rules.hullcracker.range}]},
    foghorn: {timed:[{move:Horn,interval:rules.foghorn.interval,range:rules.foghorn.radius}]},
    torpedoboat: {event:Salvo},
};

export const frozenSkills: Partial<Record<Species,new (mob: Mob,zone: Fields)=>SuperSkill>> = {
    iciclespire: skill(Spires,skills.iciclespire), seamine: skill(Minefield,skills.seamine),
    icediver: skill(Breach,skills.icediver,"own"), iceskiff: skill(Carve,skills.iceskiff,mob=>mob.chargeRange(skills.range)),
    hullcracker: skill(Smash,skills.hullcracker,"own"), foghorn: skill(Horn,skills.foghorn,"own"),
    torpedoboat: skill(Salvo,skills.torpedoboat),
};
