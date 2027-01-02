import { SERVER_TPS } from "../../../shared/src";
import { EXPEDITION as catalog, type Species } from "../../../shared/src/catalog/expedition";
import { PositionFlags } from "../Const/Enums";
import { isShot, livingInCircle } from "../coretank/abilities/area";
import { hasActiveDendroCores, triggerDendroCoresInCircle, triggerDendroCoresOnSegment } from "../coretank/elementCombat";
import type LivingEntity from "../Entity/Live";
import Trap from "../Entity/Tank/Projectile/Trap";
import type { Fields } from "./Fields";
import type { Mark } from "./Ground";
import type { Mob } from "./Mob";
import { Move, type Book } from "./MobMoves";
import type { Capacitor, Railgunner, SparkMoth } from "./StormMobs";
import { BeamSweep, Formation, SuperSkill, Wave, alive, at, distance, inside, offset, type Lane, type Point } from "./SuperSkills";

const { mobMoves: rules, superSkills: skills, aggression } = catalog;
const rad = Math.PI/180;
const toward = (a: Point,b: Point) => Math.atan2(b.y-a.y,b.x-a.x);

class Lightning extends Move {
    private points: (Point | undefined)[] = [];
    private arc?: { lane: Lane; other: Mob; mark: Mark };
    public override get warn() { return rules.rodder.charge+rules.rodder.warn; }
    protected override warning(left: number) {
        const { charge,warn,range,gap,chain,width,radius } = rules.rodder;
        const p = this.origin, elapsed = this.warn-left;
        this.mob.physicsData.width = Math.min(1,elapsed/charge);
        if (left===warn || this.epic && left===warn-gap) {
            const q = at(this.target);
            if (distance(p,q)>this.mob.attackRange(range) || !this.owner.canReach(this.target)) return;
            this.circle(this.points[(warn-left)/gap] = q,radius,warn);
            if (left!==warn) return;
            const chainReach = this.reachFor(chain);
            const others = livingInCircle(this.zone.game,p.x,p.y,chainReach,u=>u!==this.mob && "kind" in u && u.kind==="rodder") as Mob[];
            const other = others.filter(m=>!m.jammed && distance(p,at(m))<=chainReach+m.sizeDelta && this.mob.clearPath(p,at(m)))
                .sort((a,b)=>distance(p,at(a))-distance(p,at(b)))[0];
            if (!other) return;
            const angle = toward(p,at(other)), length = distance(p,at(other));
            this.arc = { other,lane:{from:p,angle,length,width},mark:this.mark(`lane:${width}:wire`,p,length,angle,warn) };
        }
        if (this.arc && (!alive(this.arc.other) || this.arc.other.jammed || !this.mob.clearPath(p,at(this.arc.other)))) this.clearArc();
    }
    private clearArc() {
        if (this.arc?.mark.hash) this.arc.mark.destroy(false);
        this.arc = undefined;
    }
    protected override run(age: number) {
        const { gap,radius,hit } = rules.rodder, point = this.points[age/gap];
        if (point && this.mob.clearPath(this.origin,point)) {
            for (const tank of this.mob.foes.slice()) {
                if (distance(point,at(tank))<=radius && this.hit(tank,hit,point)) continue;
                if (!age && this.arc && alive(this.arc.other) && !this.arc.other.jammed && inside(this.arc.lane,at(tank)) &&
                    this.mob.clearPath(this.origin,at(this.arc.other))) this.hit(tank,hit/2);
            }
            if (hasActiveDendroCores(this.zone.game)) {
                triggerDendroCoresInCircle(this.zone.game, this.mob, point.x, point.y, radius, this.now);
                if (!age && this.arc && alive(this.arc.other) && !this.arc.other.jammed && this.mob.clearPath(this.origin, at(this.arc.other))) {
                    const to = at(this.arc.other);
                    triggerDendroCoresOnSegment(this.zone.game, this.mob, this.origin.x, this.origin.y, to.x, to.y, this.arc.lane.width * 0.5, this.now);
                }
            }
        }
        if (!age) this.clearArc();
        return this.epic && age<gap;
    }
    protected override end() { this.clearArc(); this.mob.physicsData.width = 0; }
}

class Thunderstorm extends SuperSkill {
    protected readonly spec = skills.rodder;
    private points: (Point | undefined)[] = [];
    protected begin(target: LivingEntity) {
        const { count,spacing } = this.spec, centre = at(target);
        this.points = Array.from({length:count},(_,i)=>offset(centre,(i-1)*Math.PI/2,Math.ceil(i/4)*spacing));
    }
    private preview(elapsed: number) {
        const { gap,radius } = this.spec, p = this.points[elapsed/gap];
        if (!p) return;
        if (this.blocked(p,0,true) || !this.mob.clearPath(this.origin,p)) this.points[elapsed/gap] = undefined;
        else this.circle(p,radius);
    }
    protected override warning(left: number) { this.preview(this.warn-left); }
    protected override strike() { return true; }
    protected override run(age: number) {
        this.preview(this.warn+age);
        const { count,gap,radius,hit } = this.spec, p = this.points[age/gap];
        if (p && this.mob.clearPath(this.origin,p)) this.impact([p],radius,hit);
        return age<(count-1)*gap;
    }
}

type Wind = typeof rules.windvane | typeof skills.windvane;
function blowWind(zone: Fields, mob: Mob, sectors: Mark[], spec: Wind) {
    const p = at(mob), { half,force } = spec, length = mob.reachFor(spec.length), limit = Math.cos(half*rad);
    const direction = (unit: LivingEntity) => {
        const q = unit.positionData.values;
        if (distance(p,q)>length) return;
        const angle = toward(p,q), found = sectors.find(s=>Math.cos(angle-s.positionData.angle)>=limit);
        if (found && mob.clearPath(p,q)) return found.positionData.angle;
    };
    for (const tank of mob.foes) {
        if (tank.isPhased() || !alive(tank)) continue;
        const a = direction(tank);
        if (a!==undefined) zone.push(tank,{x:Math.cos(a)*force,y:Math.sin(a)*force});
    }
    const shots = livingInCircle(zone.game,p.x,p.y,length,u=>isShot(u) && !u.isSkillDamageSource() && !(u instanceof Trap) &&
        !(u.positionData.flags & PositionFlags.canMoveThroughWalls) && !u.duelOwner.isExpeditionBoss() &&
        (!u.hasCustomCollision || u.shouldCollideWith(mob)) && !!(u.velocity.x || u.velocity.y));
    for (const shot of shots) {
        const a = direction(shot);
        if (a===undefined) continue;
        shot.deflect(shot.turnToward(Math.cos(a),Math.sin(a),rules.windvane.bend));
    }
}

class Crosswind extends Move {
    public override get warn() { return rules.windvane.warn; }
    private angle = this.mob.aim(this.target);
    private gusts: Mark[] = [];
    /** Only the blades fly farther at high rarities. The gust stays as long as it was. */
    private get length() { return this.mob.attackRange(rules.windvane.length); }
    private get gust() { return this.reachFor(rules.windvane.length); }
    protected override begin() {
        const { half,radius,blades } = rules.windvane, length = this.length;
        this.mob.positionData.angle = this.angle;
        this.mark(`sector:${half}:hold`,this.origin,this.gust,this.angle,this.warn);
        if (this.epic) for (const a of this.fan(this.angle,blades,half*rad)) this.flightPath(this.edge(a,radius),a,length,radius);
    }
    protected override run(age: number) {
        const { half,lasts,blades,hit,speed,radius } = rules.windvane, length = this.length;
        if (age>=lasts) return false;
        if (!age) {
            if (this.epic && this.lost()) return true;
            this.gusts.push(this.mark(`sector:${half}:live`,this.origin,this.gust,this.angle,lasts));
            const struck = new WeakSet<LivingEntity>();
            const bladeSpeed = speed * this.mob.shotSpeedScale;
            if (this.epic) for (const a of this.fan(this.angle,blades,half*rad)) {
                const shot = this.round("shell",this.edge(a,radius),a,hit,Math.ceil(length/bladeSpeed),"windblade",radius);
                if (!shot) continue;
                shot.onHullHit = tank=>{
                    if (struck.has(tank)) return true;
                    struck.add(tank);
                };
                this.fly(shot,a,bladeSpeed,length);
            }
        }
        blowWind(this.zone,this.mob,this.gusts,rules.windvane);
        return true;
    }
    protected override end() { this.gusts = []; }
}

class Cyclone extends SuperSkill {
    protected readonly spec = skills.windvane;
    private angle = 0;
    private gusts: Mark[] = [];
    private heading(i: number, age: number) {
        return this.angle+i*2*Math.PI/this.spec.count+this.spec.turn*rad*age/(this.spec.lasts-1);
    }
    private get bladeLength() {
        return this.zone.isSpiral ? this.reachFor(this.spec.length) : this.skillLength(this.spec.length);
    }
    private get bladeSpeed() { return rules.windvane.speed * this.mob.shotSpeedScale; }
    protected begin(target: LivingEntity) {
        this.angle = this.mob.aim(target);
        const { count,half } = this.spec, length = this.reachFor(this.spec.length);
        for (let i=0;i<count;i++) this.mark(`sector:${half}:hold`,this.origin,length,this.heading(i,0),this.warn);
    }
    private preview(age: number) {
        const { count,interval,lasts } = this.spec, length = this.bladeLength, r = rules.windvane.radius;
        if (age%interval || age>=lasts) return;
        for (let i=0;i<count;i++) {
            const a = this.heading(i,age);
            this.flightPath(this.edge(a,r),a,length,r);
        }
    }
    protected override warning(left: number) { this.preview(this.warn-left); }
    protected override strike() {
        const { count,half,lasts } = this.spec, length = this.reachFor(this.spec.length);
        for (let i=0;i<count;i++) this.gusts.push(this.mark(`sector:${half}:live`,this.origin,length,this.heading(i,0),lasts));
        return true;
    }
    protected override run(age: number) {
        this.preview(age+this.warn);
        const { hit,interval,lasts } = this.spec, { radius } = rules.windvane, speed = this.bladeSpeed, length = this.bladeLength;
        if (age>=lasts) return false;
        this.gusts.forEach((mark,i)=>{
            const a = mark.positionData.angle = this.heading(i,age);
            if (age%interval) return;
            const shot = this.body("shell",this.edge(a,radius),a,hit,Math.ceil(length/speed),radius,"windblade");
            if (!shot) return;
            this.fly(shot,a,speed,length);
        });
        blowWind(this.zone,this.mob,this.gusts,this.spec);
        return true;
    }
    protected override end() { this.gusts = []; }
}

class Discharge extends Move {
    private get radius() { return this.reachFor(rules.capacitor.radius); }
    private duration = Math.max(rules.capacitor.warn,Math.floor((this.radius-
        Math.min(...this.mob.foes.map(t=>distance(this.origin,at(t)))))/rules.dodgeSpeed)+1);
    public override get warn() { return this.duration; }
    protected override begin() { this.circle(this.origin,this.radius); }
    protected override strike() {
        const { hit,lasts } = rules.capacitor, radius = this.radius;
        this.impact([this.origin],radius,hit);
        (this.mob as Capacitor).drain();
        if (this.epic) this.mark("circle:field:live",this.origin,radius,0,lasts+1);
        return this.epic;
    }
    protected override run(age: number) {
        const { lasts,every,residual } = rules.capacitor;
        if (age && !(age%every)) this.impact([this.origin],this.radius,residual,undefined,false);
        return age<lasts;
    }
    protected override end() { (this.mob as Capacitor).drain(); }
}

class TripleDischarge extends SuperSkill {
    protected readonly spec = skills.capacitor;
    protected override get selfCentred() { return true; }
    protected begin() {
        const { width,gap } = this.spec, radii = this.spec.radii.map(r=>this.reachFor(r));
        radii.forEach((r,i)=>this.mark(`band:${100*(r-width/2)/(r+width/2)}`,this.origin,r+width/2,0,this.warn+i*gap));
    }
    protected override strike() { (this.mob as Capacitor).drain(); return true; }
    protected override run(age: number) {
        const { width,gap,hit } = this.spec, radii = this.spec.radii.map(r=>this.reachFor(r)), radius = radii[age/gap];
        if (radius) {
            for (const tank of this.mob.foes.slice()) {
                if (Math.abs(distance(this.origin,at(tank))-radius)<=width/2) this.hit(tank,hit);
            }
            if (hasActiveDendroCores(this.zone.game)) {
                triggerDendroCoresInCircle(this.zone.game, this.mob, this.origin.x, this.origin.y, radius + width * 0.5, this.now, {
                    minRadius: Math.max(0, radius - width * 0.5),
                });
            }
        }
        return age<(radii.length-1)*gap;
    }
    protected override end(cut: boolean) {
        (this.mob as Capacitor).drain();
        if (!cut) this.mob.stunned(this.spec.down);
    }
}

class RailShot extends Move {
    private shot = this.rangedShot({ speed: rules.railgunner.shot, hit: rules.railgunner.hit, life: Math.ceil(rules.railgunner.range / rules.railgunner.shot) }, aggression.range);
    private angle = this.aim(this.shot.speed);
    private from = this.origin;
    private length = 0;
    public override get warn() { return rules.railgunner.warn; }
    protected override begin() {
        const { radius,gap } = rules.railgunner;
        this.mob.positionData.angle = this.angle;
        this.from = this.edge(this.angle,radius);
        this.length = this.mob.reach(this.shot.range,radius,this.from,this.angle);
        this.mark(`shot:${2*radius}:full`,this.from,this.length,this.angle,this.warn+(this.epic ? gap : 0));
    }
    protected override run(age: number) {
        const { radius,gap } = rules.railgunner, { speed,hit } = this.shot;
        if (age%gap) return true;
        if (!this.length) return false;
        const shot = this.round("shell",this.from,this.angle,hit,Math.ceil(this.length/speed),"railbolt",radius);
        if (shot) this.fly(shot,this.angle,speed,this.length);
        return !age && this.epic;
    }
    protected override end() { (this.mob as Railgunner).reverse(); }
}

class Rails extends SuperSkill {
    protected readonly spec = skills.railgunner;
    private paths: (Lane | undefined)[] = [];
    protected begin(target: LivingEntity) {
        const { radius } = rules.railgunner, range = this.zone.isSpiral ? rules.railgunner.range : this.skillLength(rules.railgunner.range);
        const a = this.mob.positionData.angle = this.mob.aim(target);
        this.paths = this.spec.offsets.map((d,i)=>{
            const p = d ? offset(this.origin,a+Math.PI/2,Math.sign(d)*this.reachFor(Math.abs(d))) : this.edge(a,radius);
            if (this.blocked(p,radius,true) || !this.mob.clearPath(this.origin,p)) return;
            const length = this.mob.reach(range,radius,p,a);
            if (!length) return;
            this.mark(`shot:${2*radius}:full`,p,length,a,this.warn+i*this.spec.gap);
            return {from:p,angle:a,length,width:2*radius};
        });
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const { gap,hit } = this.spec, path = this.paths[age/gap];
        if (path) {
            const { radius } = rules.railgunner, speed = rules.railgunner.shot * this.mob.shotSpeedScale;
            const shot = this.body("shell",path.from,path.angle,hit,Math.ceil(path.length/speed),radius,"railbolt");
            if (shot) this.fly(shot,path.angle,speed,path.length);
        }
        return age<(this.paths.length-1)*gap;
    }
}

type MarkAt = (name:string,p:Point,size:number,angle:number,ticks:number)=>Mark;
class Pulse {
    private until = 0;
    private readonly key = `field:${this.mob.id}`;
    private readonly effect: "silence" | "jammed" = this.superSkill ? "silence" : "jammed";
    private readonly spec = this.superSkill ? skills.jammer : rules.jammer;
    private get radius() { return this.mob.reachFor(this.spec.radius); }
    constructor(private mob: Mob, private zone: Fields, private superSkill: boolean, private charged: boolean) {}
    public show(mark: MarkAt, ticks: number, live = false) {
        const { width } = this.spec, radius = this.radius, suffix = live ? ":live" : "";
        mark(`circle:pulse${suffix}`,at(this.mob),radius,0,ticks);
        if (this.charged) mark(`band:${100*(radius-width)/radius}${suffix}`,at(this.mob),radius,0,ticks);
        if (live) {
            this.until = this.zone.game.tick+ticks;
            this.zone.interference.add(this.update);
        }
    }
    private update = (tank: LivingEntity,sheltered: boolean) => {
        const tick = this.zone.game.tick, p = this.mob.positionData.values, q = tank.positionData.values, d = distance(p,q);
        if (sheltered || tick>=this.until || !alive(tank) || d>this.radius || tank.isPhased() ||
            (this.mob.allegiance && !this.mob.allegiance.hostile(tank)) || !this.mob.clearPath(p,q)) {
            tank._effects?.leaveField(this.effect,this.key,tick);
            return Infinity;
        }
        tank.applyEffect(this.effect,{sourceKey:this.key,durationSec:(this.until-tick)/SERVER_TPS});
        return d;
    };
    public step(age: number) {
        const { width,lasts,hit } = this.spec, radius = this.radius, p = at(this.mob);
        if (age>=lasts) return false;
        for (const tank of this.mob.foes.slice()) {
            const d = this.update(tank,false);
            if (this.charged && d<=radius && d>=radius-width && age%rules.jammer.every===0) this.mob.blow(tank,hit*catalog.damage[this.mob.rarity],p);
        }
        return true;
    }
    public clear() {
        if (!this.zone.interference.delete(this.update)) return;
        for (const tank of this.mob.foes) this.update(tank,true);
        for (const tank of this.zone.players.values()) this.update(tank,true);
    }
}

class Jam extends Move {
    private field = new Pulse(this.mob,this.zone,false,this.epic);
    public override get warn() { return rules.jammer.warn; }
    protected override begin() { this.field.show(this.mark.bind(this),this.warn); }
    protected override strike() { this.field.show(this.mark.bind(this),rules.jammer.lasts,true); return true; }
    protected override run(age: number) { return this.field.step(age); }
    protected override end() { this.field.clear(); }
}

class Silence extends SuperSkill {
    protected readonly spec = skills.jammer;
    protected override get selfCentred() { return true; }
    private field = new Pulse(this.mob,this.zone,true,true);
    protected begin() { this.field.show(this.mark.bind(this),this.warn); }
    protected override strike() { this.field.show(this.mark.bind(this),this.spec.lasts,true); return true; }
    protected override run(age: number) { return this.field.step(age); }
    protected override end() { this.field.clear(); }
}

class Drums {
    private waves: { start: number; wave: Wave }[] = [];
    constructor(private mob: Mob, private zone: Fields, private heading: number, private count: number, private turn: number,
                private gap: number, private hit: number, private warn: number) {}
    public step(age: number,mark: MarkAt) {
        const { opening,lasts,force } = rules.thunderdrum, radius = this.mob.reachFor(rules.thunderdrum.radius), p = at(this.mob);
        const preview = (age+this.warn)/this.gap;
        if (Number.isInteger(preview) && preview<this.count) mark("wave:drum:warn",p,radius,this.heading+preview*this.turn*rad,this.warn);
        if (age>=0 && !(age%this.gap) && age/this.gap<this.count) {
            const angle = this.heading+age/this.gap*this.turn*rad;
            mark("wave:drum",p,radius,angle,lasts);
            this.waves.push({start:age,wave:new Wave(p,angle,opening*rad,true)});
        }
        for (const {start,wave} of this.waves) {
            wave.advance(this.mob.foes,radius*(age-start)/lasts,tank=>{
                if (!this.mob.blow(tank,this.hit*catalog.damage[this.mob.rarity],p)) return;
                const a = this.mob.aim(tank);
                this.zone.push(tank,{x:force*Math.cos(a),y:force*Math.sin(a)});
            });
        }
        if (this.waves.length && age-this.waves[0].start>=lasts) this.waves.shift();
        return age<(this.count-1)*this.gap+lasts;
    }
}

class Rumble extends Move {
    public override get warn() { return rules.thunderdrum.warn; }
    private drums = new Drums(this.mob,this.zone,this.mob.aim(this.target),2,this.epic ? rules.thunderdrum.turn : 0,
        rules.thunderdrum.gap,rules.thunderdrum.hit,this.warn);
    protected override warning(left: number) { this.drums.step(-left,this.mark.bind(this)); }
    protected override run(age: number) { return this.drums.step(age,this.mark.bind(this)); }
}

class Roll extends SuperSkill {
    protected readonly spec = skills.thunderdrum;
    protected override get selfCentred() { return true; }
    private drums?: Drums;
    protected begin(target: LivingEntity) {
        const { count,turn,gap,hit } = this.spec;
        this.drums = new Drums(this.mob,this.zone,this.mob.aim(target),count,turn,gap,hit,this.warn);
    }
    protected override warning(left: number) { this.drums!.step(-left,this.mark.bind(this)); }
    protected override strike() { return true; }
    protected override run(age: number) { return this.drums!.step(age,this.mark.bind(this)); }
    protected override end() { this.drums = undefined; }
}

const webHits = new WeakMap<object,WeakMap<LivingEntity,number>>();
class Wire {
    private line?: Mark;
    private hits: WeakMap<LivingEntity,number>;
    private sweep = new BeamSweep();
    constructor(private a: Mob,private b: Mob,private source: Mob,private zone: Fields,private hit: number) {
        const key = source.group ?? source;
        this.hits = webHits.get(key) ?? new WeakMap();
        webHits.set(key,this.hits);
    }
    public get connected() {
        const a = at(this.a), b = at(this.b);
        const limit = rules.sparkmoth.limit+Math.max(this.a.sizeDelta+this.b.sizeDelta,2*this.source.sizeDelta);
        return alive(this.a) && alive(this.b) && !this.a.jammed && !this.b.jammed && distance(a,b)<=limit && this.source.clearPath(a,b);
    }
    public show(mark: MarkAt,ticks: number,live = false) {
        const a = at(this.a), b = at(this.b);
        this.clear();
        this.line = mark(`lane:${rules.sparkmoth.width}:${live ? "live" : "wire"}`,a,distance(a,b),toward(a,b),ticks);
    }
    public step() {
        if (!this.line?.hash || !this.connected) { this.sweep.reset(); return false; }
        const { width,every,slow } = rules.sparkmoth, from = at(this.a), to = at(this.b), tick = this.zone.game.tick;
        const length = this.line.physicsData.size = distance(from,to), angle = this.line.positionData.angle = toward(from,to);
        this.line.positionData.x = from.x;
        this.line.positionData.y = from.y;
        const lane: Lane = {from,angle,length,width}, swept = this.sweep.crossed(this.source.foes,lane);
        for (const tank of this.source.foes.slice()) {
            if (tick<(this.hits.get(tank) ?? 0) || (!inside(lane,at(tank)) && !swept.has(tank))) continue;
            if (!this.source.blow(tank,this.hit*catalog.damage[this.source.rarity],from)) continue;
            this.hits.set(tank,tick+every);
            tank.applyEffect("slow",{amount:slow,sourceKey:"sparkmoth",durationSec:every/SERVER_TPS});
        }
        if (hasActiveDendroCores(this.zone.game)) {
            triggerDendroCoresOnSegment(this.zone.game, this.source, from.x, from.y, to.x, to.y, width * 0.5, tick);
        }
        return true;
    }
    public clear() {
        if (this.line?.hash) this.line.destroy(false);
        this.line = undefined;
    }
}

class Net extends Move {
    private leader = this.mob as SparkMoth;
    private partner = this.leader.mate;
    private wire?: Wire;
    private angle = 0;
    private previous = this.origin;
    public override get warn() { return rules.sparkmoth.warn; }
    public override get moving() { return this.age>=0; }
    public override ready() {
        const mate = this.partner;
        if (!mate || !mate.canTrigger || mate.held || this.mob.held || mate.isBusy || mate.orders || !this.owner.canReach(this.target,mate)) return false;
        this.wire = new Wire(this.mob,mate,this.mob,this.zone,rules.sparkmoth.hit);
        return this.wire.connected;
    }
    protected override begin() {
        const mate = this.partner!, p = this.origin, q = at(mate);
        this.angle = toward({x:(p.x+q.x)/2,y:(p.y+q.y)/2},at(this.target));
        mate.halt();
        mate.inFormation = true;
        this.leader.breakWeb = mate.breakWeb = ()=>this.owner.interrupt();
        for (const m of [this.mob,mate]) { m.sweep(true); m.positionData.angle = this.angle; }
        this.wire!.show(this.mark.bind(this),this.warn);
    }
    protected override warning() {
        if (!this.wire?.connected) return this.cancel();
        this.partner!.halt();
    }
    protected override strike() {
        if (!this.wire?.connected) return false;
        this.wire.show(this.mark.bind(this),this.leader.swoopTicks,true);
        return true;
    }
    protected override run(age: number) {
        const { speed } = rules.sparkmoth, lasts = this.leader.swoopTicks;
        const mate = this.partner!, p = at(mate), step = distance(this.previous,this.origin);
        if (age>=lasts || this.mob.held || mate.held || !alive(mate) || mate.jammed) return false;
        // The partner can tick on either side of its leader; move both ends on the same clock.
        if (step) {
            const d = mate.reach(step,mate.physicsData.size,p,this.angle,true), q = offset(p,this.angle,d);
            if (!mate.advanceTo(q)) return false;
        }
        this.previous = this.origin;
        if (!this.wire!.step()) return false;
        this.mob.move(this.angle,speed);
        return true;
    }
    protected override end() {
        this.wire?.clear();
        const mate = this.partner!;
        this.leader.breakWeb = mate.breakWeb = undefined;
        mate.inFormation = false;
        for (const m of [this.mob,mate]) { m.sweep(false); m.halt(); }
    }
}

class Weave extends Formation {
    protected readonly spec = skills.sparkmoth;
    private wires: Wire[] = [];
    protected override ready(target: LivingEntity) {
        const { attempts } = this.spec, radius = this.reachFor(this.spec.radius);
        if (this.mob.held || !this.mob.clearPath(this.origin,at(target))) return false;
        const sizes = this.members();
        if (this.pack.some(m=>m.jammed || m.isBusy || m.orders || m.returning)) { this.pack = []; return false; }
        for (let i=0;i<attempts;i++) {
            this.slots = sizes.map((size,j)=>{
                const a = this.mob.aim(target)+i*Math.PI*2/attempts+j*Math.PI/2;
                return {from:offset(at(target),a,radius),angle:a+Math.PI,size};
            });
            if (this.slots.every(({from,size},j)=>this.open(from,size) && this.mob.clearPath(at(target),from) &&
                (!j || this.mob.clearPath(this.slots[j-1].from,from)) && (!this.pack[j] || this.canJoin(this.pack[j],from)))) return true;
        }
        this.pack = [];
        return false;
    }
    protected begin() {
        this.assemble((from,angle)=>({from,angle,width:0,length:0}));
        this.pack = [];
        for (const {unit} of this.rush) {
            (unit as SparkMoth).breakWeb = ()=>this.cancel();
            if (this.children.has(unit)) unit.onRoundEnd = ()=>this.children.delete(unit);
        }
        if (this.rush.length!==this.spec.count) this.cancel();
    }
    protected override warning(left: number) {
        if (this.rush.some(({unit,line})=>!alive(unit) || !this.canJoin(unit,line.from))) return this.cancel();
        super.warning(left);
        if (left!==this.warn-this.spec.form) return;
        for (let i=1;i<this.rush.length;i++) {
            const wire = new Wire(this.rush[i-1].unit,this.rush[i].unit,this.mob,this.zone,this.spec.hit);
            if (!wire.connected) return this.cancel();
            wire.show(this.mark.bind(this),this.warn);
            this.wires.push(wire);
        }
    }
    protected override run(age: number) {
        if (age<this.spec.form) return this.wires.every(w=>w.connected);
        if (age===this.spec.form) for (const wire of this.wires) wire.show(this.mark.bind(this),this.spec.lasts,true);
        return age<this.spec.form+this.spec.lasts && this.wires.every(w=>w.step());
    }
    protected override end() {
        for (const wire of this.wires) wire.clear();
        this.wires = [];
        for (const {unit} of this.rush) (unit as SparkMoth).breakWeb = undefined;
        super.end();
    }
}

class Broadcast extends SuperSkill {
    protected readonly spec = skills.herald;
    private angle = 0;
    private lines: Lane[] = [];
    private struck = new WeakSet<LivingEntity>();
    private get period() { return this.warn+(this.spec.count-1)*this.spec.gap; }
    protected begin(target: LivingEntity) {
        this.angle = this.mob.aim(target);
        this.mob.brain!.show("broadcast");
    }
    private preview(elapsed: number) {
        const { count,width,turn,gap,rounds } = this.spec, length = this.reachFor(this.spec.length), round = Math.floor(elapsed/this.period), i = (elapsed%this.period)/gap;
        if (!Number.isInteger(i) || i>=count || round>=rounds) return;
        const a = this.angle+turn*rad*round+i*2*Math.PI/count;
        this.lines[round*count+i] = this.lane(this.origin,a,length,width);
    }
    protected override warning(left: number) { this.preview(this.warn-left); }
    protected override strike() { return true; }
    protected override run(age: number) {
        this.preview(age+this.warn);
        const { count,gap,rounds,hit } = this.spec, round = Math.floor(age/this.period), i = (age%this.period)/gap;
        if (!i) this.struck = new WeakSet();
        const line = Number.isInteger(i) && i<count && this.lines[round*count+i];
        if (line) {
            for (const tank of this.mob.foes.slice()) {
                if (inside(line,at(tank)) && !this.struck.has(tank) && this.hit(tank,hit)) this.struck.add(tank);
            }
            if (line.length > 0 && hasActiveDendroCores(this.zone.game)) {
                triggerDendroCoresOnSegment(
                    this.zone.game,
                    this.mob,
                    line.from.x,
                    line.from.y,
                    line.from.x + Math.cos(line.angle) * line.length,
                    line.from.y + Math.sin(line.angle) * line.length,
                    line.width * 0.5,
                    this.now
                );
            }
        }
        return age<(rounds-1)*this.period+(count-1)*gap;
    }
    protected override end(cut: boolean) {
        this.lines = [];
        if (cut) this.mob.brain?.show();
        else this.mob.brain!.rest();
    }
}

export const stormMoves: Partial<Record<Species,Book>> = {
    rodder:{timed:[{move:Lightning,interval:rules.rodder.interval,range:rules.rodder.range,ranged:true}]},
    windvane:{timed:[{move:Crosswind,interval:rules.windvane.interval,range:rules.windvane.length,ranged:true}]},
    capacitor:{event:Discharge}, railgunner:{event:RailShot}, sparkmoth:{event:Net},
    thunderdrum:{timed:[{move:Rumble,interval:rules.thunderdrum.interval,range:rules.thunderdrum.radius}]},
    jammer:{timed:[{move:Jam,interval:rules.jammer.interval,range:rules.jammer.radius}]},
};

export const stormSkills: Partial<Record<Species,new (mob: Mob,zone: Fields)=>SuperSkill>> = {
    rodder:Thunderstorm, windvane:Cyclone, capacitor:TripleDischarge, railgunner:Rails,
    sparkmoth:Weave, thunderdrum:Roll, jammer:Silence, herald:Broadcast,
};
