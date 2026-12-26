import { VisualEventKind } from "../../../shared/src";
import { EXPEDITION as catalog, type Species } from "../../../shared/src/catalog/expedition";
import { EntityTags, PositionFlags } from "../Const/Enums";
import { alongLine, isShot, livingInCircle, livingOnLine } from "../coretank/abilities/area";
import { hasActiveDendroCores, MobPlayerHitBudget, triggerDendroCoresInCircle, triggerDendroCoresInSector, triggerDendroCoresOnSegment } from "../coretank/elementCombat";
import { sweptCircleIntersectsArc, sweptCircleIntersectsOBB } from "../coretank/shields/geometry";
import type { ShieldEntity } from "../coretank/shields/ShieldBase";
import type LivingEntity from "../Entity/Live";
import type { Slab } from "../Entity/Tank/Projectile/ForgeGround";
import Trap from "../Entity/Tank/Projectile/Trap";
import type { Fields } from "./Fields";
import type { CinderMite, ForgeHammer, SlagLadle, Uncast } from "./ForgeMobs";
import type { ProjectileCover } from "./FrozenMobs";
import { oneImpact, raiseIce } from "./FrozenMoves";
import { Mark, Trail } from "./Ground";
import type { Mob } from "./Mob";
import { Bombs, Move, room, type Book } from "./MobMoves";
import { Formation, SuperSkill, alive, at, distance, inside, offset, type Lane, type Point } from "./SuperSkills";

const { mobMoves: rules, superSkills: skills } = catalog;
const rad = Math.PI/180;
const toward = (a: Point, b: Point) => Math.atan2(b.y-a.y, b.x-a.x);

/** Only active enemy projectiles in flight shatter; drones, deployables, traps, grounded or wall-crossing objects stay intact. */
function shatterable(mob: Mob, u: LivingEntity) {
    if (!isShot(u) || !u.physicsData.sides || u.isDeployable() || u.isShield() || u.isPhased()) return false;
    if (u.relationsData.values.team === mob.relationsData.values.team) return false;
    if (u instanceof Trap || u.positionData.flags & PositionFlags.canMoveThroughWalls) return false;
    if (u.hasCustomCollision && !(u.isSkillDamageSource() ? u.collidesWithOutline() : u.shouldCollideWith(mob))) return false;
    return mob.clearPath(at(mob), at(u));
}

function shatterInSector(zone: Fields, mob: Mob, heading: number, radius: number, halfDeg: number) {
    const p = at(mob), cosHalf = Math.cos(halfDeg*rad);
    for (const u of livingInCircle(zone.game, p.x, p.y, radius, unit => shatterable(mob, unit))) {
        const q = at(u), d = distance(p, q);
        if (d <= radius && (d < 1e-6 || Math.cos(toward(p, q)-heading) >= cosHalf)) u.destroy(false);
    }
}

function shatterOnLine(zone: Fields, mob: Mob, from: Point, angle: number, length: number, width: number) {
    if (length <= 0) return;
    const c = Math.cos(angle), s = Math.sin(angle), end = offset(from, angle, length);
    for (const u of livingOnLine(zone.game, from.x, from.y, end.x, end.y, width/2, unit => shatterable(mob, unit))) {
        const q = at(u);
        if ((q.x-from.x)*c + (q.y-from.y)*s >= -u.physicsData.size) u.destroy(false);
    }
}

class Stamp extends Move {
    public override get warn() { return rules.moldpress.warn; }
    private lines: Lane[] = [];
    private struck = new WeakSet<LivingEntity>();
    protected override begin() {
        const { length,width,gap,turn } = rules.moldpress, range = this.reachFor(rules.moldpress.range);
        const angle = this.mob.positionData.angle = this.mob.aim(this.target);
        const start = Math.max(this.delta,Math.min(range-length,distance(this.origin,at(this.target))-length/2));
        let from = offset(this.origin,angle,start);
        for (const a of [angle,angle+turn*rad]) {
            if (this.mob.reach(length,width/2,from,a,true)<length) break;
            this.mark(`lane:${width}`,from,length,a,this.warn+gap*this.lines.length);
            this.lines.push({from,angle:a,length,width});
            from = offset(from,a,length);
        }
    }
    protected override run(age: number) {
        const { gap,hit,lasts,limit } = rules.moldpress, line = this.lines[age/gap];
        if (line) {
            const { from,angle,length,width } = line, p = offset(from,angle,length/2);
            if (!this.mob.clearPath(this.origin,from) || this.mob.reach(length,width/2,from,angle,true)<length) return false;
            if (!this.blocked(p,Math.hypot(length,width)/2)) {
                const slabs = [...this.mob.followers].filter(m=>m.isCover());
                if (slabs.length>=limit) slabs[0].destroy(false);
                const slab = raiseIce(this.zone,this.mob,p,lasts) as ProjectileCover;
                slab.rectangle(length,width,angle);
                slab.nameData.name += ":slab";
                slab.elementMove = "icePillar:slab";
            }
            for (const tank of this.zone.targets.slice()) {
                if (!this.struck.has(tank) && inside(line,at(tank)) && this.hit(tank,hit,from)) this.struck.add(tank);
            }
        }
        return age<gap*(this.lines.length-1);
    }
}

class CloseMold extends SuperSkill {
    protected readonly spec = skills.moldpress;
    private centre!: Point;
    private cells: Lane[] = [];
    private struck = new WeakSet<LivingEntity>();
    protected override ready(target: LivingEntity) { return this.mob.clearPath(this.origin,at(target)); }
    protected begin(target: LivingEntity) {
        this.centre = at(target);
        this.struck = new WeakSet();
        this.preview(0,this.warn);
    }
    private preview(parity: number, ticks: number) {
        const { side } = this.spec;
        this.cells = [];
        for (let i=-1;i<=1;i++) for (let j=-1;j<=1;j++) {
            if (((i+j)&1)!==parity) continue;
            const from = {x:this.centre.x+(i-.5)*side,y:this.centre.y+j*side};
            this.mark(`lane:${side}`,from,side,0,ticks);
            this.cells.push({from,angle:0,length:side,width:side});
        }
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        if (age && age<this.spec.again) return true;
        for (const tank of this.zone.targets.slice()) {
            if (!this.struck.has(tank) && this.cells.some(l=>inside(l,tank.positionData.values)) && this.hit(tank,this.spec.hit)) this.struck.add(tank);
        }
        if (!age && this.active) this.preview(1,this.spec.again);
        return !age;
    }
}

class Pour extends Move {
    public override get warn() { return rules.slagladle.warn; }
    private line!: Lane;
    protected override begin() {
        const { width } = rules.slagladle, length = this.reachFor(rules.slagladle.length);
        this.line = this.lane(this.origin,this.mob.positionData.angle = this.mob.aim(this.target),length,width);
    }
    protected override strike() {
        const { hit,lasts,every,burn } = rules.slagladle, { from,angle,width,length } = this.line;
        this.line.length = this.mob.reach(length,width/2,from,angle);
        if (!this.line.length) return false;
        const owner = this.mob, since = this.now;
        (owner as SlagLadle).pour();
        const trail = new Trail(this.zone,from,angle,width,lasts,owner,(tank,p)=>{
            const age = owner.game.tick-since;
            if (age && !(age%every) && owner.clearPath(from,p)) owner.blow(tank,burn*catalog.damage[owner.rarity],p);
        },"burn",every);
        trail.physicsData.size = this.line.length;
        this.lanes([this.line],hit);
        return false;
    }
}

class Droplet extends Bombs {
    protected override get elementMove() { return "slagladle:droplet"; }
    protected spec = rules.droplet;
    protected kind = "shell" as const;
    protected look = "droplet";
    public override ready() {
        this.sites = [at(this.target)];
        return super.ready();
    }
}

/** One mark keeps the swept angles, even if the stream stops partway through. */
class SlagFan extends Mark {
    public last = 0;
    private next = new WeakMap<LivingEntity,number>();
    constructor(zone: Fields, mob: Mob, private heading: number, radius: number) {
        super(zone,`sector:${skills.slagladle.half}:slag`,at(mob),radius,heading,Infinity,mob);
    }
    protected override act(age: number) {
        const { half,sweep,burn } = skills.slagladle, { lasts,every } = rules.slagladle;
        const first = Math.max(0,age-lasts+1), step = 2*half*rad/(sweep-1);
        if (first>this.last) return this.destroy(false);
        const start = this.heading-half*rad;
        this.positionData.angle = start+(first+this.last)*step/2;
        this.physicsData.width = (this.last-first)*step;
        const p = this.positionData.values;
        const canBurnCores = this.last >= first && age >= first + every - 1e-7;
        const budget = canBurnCores && hasActiveDendroCores(this.game) ? new MobPlayerHitBudget() : null;
        this.caster.withHitBudget(budget, () => {
            for (const tank of this.tanks()) {
                const q = tank.positionData.values, a = Math.atan2(q.y-p.y,q.x-p.x)-start;
                const crossed = Math.atan2(Math.sin(a),Math.cos(a))/step;
                if (crossed<first-1e-7 || crossed>this.last+1e-7 || age<crossed+every-1e-7 || age<(this.next.get(tank) ?? 0)) continue;
                if (this.caster.blow(tank,burn*catalog.damage[this.caster.rarity],p)) this.next.set(tank,age+every);
            }
        });
        if (budget) {
            triggerDendroCoresInSector(this.game, this.caster, p.x, p.y, this.positionData.angle, Math.max(0.05, this.physicsData.width * 0.5), this.physicsData.values.size, this.game.tick, {
                playerHitBudget: budget,
            });
        }
    }
}

class ReturnPour extends SuperSkill {
    protected readonly spec = skills.slagladle;
    private get radius() { return this.reachFor(this.spec.radius); }
    private heading = 0;
    private struck = new WeakSet<LivingEntity>();
    private fan?: SlagFan;
    protected override ready(target: LivingEntity) {
        return distance(this.origin,at(target))<=this.radius && this.mob.clearPath(this.origin,at(target));
    }
    protected begin(target: LivingEntity) {
        this.heading = this.mob.positionData.angle = this.mob.aim(target);
        this.struck = new WeakSet();
        this.mark(`sector:${this.spec.half}:pour`,this.origin,this.radius,this.heading,this.warn);
    }
    protected override strike() {
        const radius = this.radius;
        this.fan = new SlagFan(this.zone,this.mob,this.heading,radius);
        this.mark(`sector:${this.spec.half}:sweep`,this.origin,radius,this.heading,this.spec.sweep);
        return true;
    }
    protected override run(age: number) {
        const { half,sweep,hit } = this.spec, radius = this.radius;
        if (age>=sweep) return false;
        this.fan!.last = age;
        const progress = age/(sweep-1), angle = this.heading+(2*progress-1)*half*rad;
        const line = {from:this.fan!.positionData.values,angle,length:radius,width:rules.slagladle.width};
        for (const tank of this.zone.targets.slice()) {
            const p = at(tank);
            if (this.struck.has(tank) || distance(line.from,p)>radius || Math.cos(this.mob.aim(tank)-this.heading)<Math.cos(half*rad)) continue;
            if (inside(line,p) && this.hit(tank,hit,line.from)) this.struck.add(tank);
        }
        return true;
    }
    protected override end(cut: boolean) {
        this.fan = undefined;
        if (!cut) (this.mob as SlagLadle).cool(this.spec.cool);
    }
}

class Hop extends Move {
    public override get warn() { return rules.cindermite.warn; }
    private path!: Lane;
    protected override begin() {
        const angle = this.mob.positionData.angle = this.mob.aim(this.target);
        this.path = this.lane(this.origin,angle,this.reachFor(rules.cindermite.length),this.mob.physicsData.size*2,this.warn,"dash");
    }
    protected override strike() {
        const { from,angle,length,width } = this.path;
        if (!this.mob.held && this.mob.reach(length,width/2,from,angle,true)>=length) {
            this.mob.sweep(true);
            this.mob.advanceTo(offset(from,angle,length));
            this.mob.sweep(false);
        }
        return false;
    }
}

/** The warning itself owns the fuse. Removing it never runs the explosion. */
export class Husk extends Mark {
    private readonly blast: number;
    constructor(zone: Fields, mite: Mob, p: Point, private spec: { fuse: number; blast: number; hit: number },
                private struck?: WeakSet<LivingEntity>) {
        const blast = mite.reachFor(spec.blast);
        super(zone,"circle:husk",p,blast,0,spec.fuse,mite);
        this.blast = blast;
    }
    protected override act(age: number) {
        const { fuse,hit } = this.spec, p = this.positionData.values;
        if (this.game.arena!==this.zone || !this.zone.players.size || this.game.tick>=(this.caster.group?.due ?? Infinity)) return this.destroy(false);
        if (age<fuse) return super.act(age);
        this.game.emitVisualEvent({kind:VisualEventKind.ShellBurst,x:p.x,y:p.y,radius:this.blast,color:0xff9639,durationMs:320});
        const budget = hasActiveDendroCores(this.game) ? new MobPlayerHitBudget() : null;
        this.caster.withHitBudget(budget, () => {
            for (const tank of this.tanks()) {
                if (!(tank.entityTags & EntityTags.isTank) || this.struck?.has(tank)) continue;
                if (this.caster.blow(tank,hit*catalog.damage[this.caster.rarity],p)) this.struck?.add(tank);
            }
        });
        if (budget) {
            triggerDendroCoresInCircle(this.game, this.caster, p.x, p.y, this.blast, this.game.tick, { playerHitBudget: budget });
        }
        this.destroy(false);
    }
}

class IronFlow extends Formation {
    protected readonly spec = skills.cindermite;
    public override get warn() { return this.spec.form+this.spec.warn; }
    private struck = new WeakSet<LivingEntity>();
    private retry = 0;
    protected override ready(target: LivingEntity) {
        if (this.now<this.retry || !this.mob.clearPath(this.origin,at(target))) return false;
        this.retry = this.now+catalog.aggression.retry;
        const { count,attempts } = this.spec, radius = this.reachFor(this.spec.radius), sizes = this.members(), centre = at(target);
        if (!this.pack.some(m=>m.isBusy || m.held || m.jammed || m.returning || m.orders)) {
            for (let i=0;i<attempts;i++) {
                const heading = this.mob.aim(target)+Math.PI+i*2*Math.PI/attempts;
                this.slots = sizes.map((size,j)=>{
                    const a = heading+j*2*Math.PI/count;
                    return {from:offset(centre,a,radius),angle:a+Math.PI,size};
                });
                if (this.slots.every(({from,angle,size},j)=>this.open(from,size) && (!this.pack[j] || this.canJoin(this.pack[j],from)) &&
                    this.mob.reach(2*radius,size,from,angle,true)>=2*radius)) return true;
            }
        }
        this.pack = [];
        return false;
    }
    protected begin() {
        this.struck = new WeakSet();
        const radius = this.reachFor(this.spec.radius);
        this.assemble((from,angle,size)=>({from,angle,width:size*2,length:2*radius}));
        this.pack = [];
        for (const {unit} of this.rush) {
            (unit as CinderMite).breakFormation = ()=>this.cancel();
            if (this.children.has(unit)) {
                unit.group = this.mob.group;
                unit.onRoundEnd = ()=>this.children.delete(unit);
            }
        }
        if (this.rush.length!==this.spec.count) this.cancel();
    }
    private delay(i: number) { return i%(this.spec.count/2)*this.spec.gap; }
    private preview(elapsed: number) {
        this.rush.forEach(({line},i)=>{
            if (this.delay(i)===elapsed) this.mark(`dash:${line.width}`,line.from,line.length,line.angle,this.spec.warn);
        });
    }
    protected override warning(left: number) {
        if (this.rush.some(({unit,line})=>!alive(unit) || !this.canJoin(unit,line.from))) return this.cancel();
        super.warning(left);
        this.preview(this.spec.warn-left);
    }
    protected override run(age: number) {
        this.preview(age+this.spec.warn);
        const { speed,hit } = this.spec;
        let moving = false;
        for (let i=0;i<this.rush.length;i++) {
            const {unit,line} = this.rush[i], step = age-this.delay(i);
            if (step<0) { moving = true; continue; }
            if ((step-1)*speed>=line.length) continue;
            const a = at(unit), b = offset(line.from,line.angle,Math.min(step*speed,line.length));
            if (!alive(unit) || !this.canJoin(unit,b) || !unit.advanceTo(b)) return false;
            for (const tank of this.zone.targets.slice()) {
                const p = tank.positionData.values;
                if (this.struck.has(tank) || alongLine(a.x,a.y,b.x,b.y,p.x,p.y).away>line.width/2) continue;
                if (this.hit(tank,hit,a)) this.struck.add(tank);
                if (!this.active) return false;
            }
            if (step*speed<line.length) moving = true;
            else new Husk(this.zone,this.mob,b,this.spec,this.struck);
        }
        return moving;
    }
    protected override end() {
        for (const {unit} of this.rush) (unit as CinderMite).breakFormation = undefined;
        super.end();
    }
}

const moltenRange = rules.uncast.speed*rules.life;
const moltenRadius = (mob: Mob)=>rules.uncast.radius*catalog.shotSize[mob.rarity];

/** Overlap the aim lines so even the last shot gets a full warning. */
class MoltenBurst extends Move {
    public override get warn() { return rules.uncast.warn; }
    private intercept = oneImpact();
    private volleys: {from: Point; angle: number; radius: number; side: boolean; mark: Mark}[][] = [];
    public override ready() { return room(this.target)>0; }
    private aimNext() {
        const {count,gap,speed} = rules.uncast, i = this.volleys.length;
        if (i>=count || this.age+this.warn<i*gap) return;
        const heading = this.mob.positionData.angle = this.aim(speed);
        const paths = [];
        for (const side of i===count-1 ? [0,-1,1] : [0]) {
            const angle = heading+side*Math.PI/2, radius = side ? this.size("shell") : moltenRadius(this.mob);
            const from = this.edge(angle,radius), length = this.mob.reach(moltenRange,radius,from,angle);
            if (length) paths.push({ from,angle,radius,side:!!side,mark:this.mark(`dash:${2*radius}`,from,length,angle,this.warn+1) });
        }
        this.volleys.push(paths);
    }
    protected override warning() { this.aimNext(); }
    protected override run(age: number) {
        const { count,gap,hit,slag,speed } = rules.uncast;
        this.aimNext();
        const paths = this.volleys[age/gap];
        if (!paths) return true;
        if (room(this.target)<paths.length) {
            this.postpone(catalog.aggression.retry);
            return true;
        }
        for (const {from,angle,radius,side,mark} of paths) {
            const length = mark.physicsData.size;
            mark.destroy(false);
            const shot = this.round("shell",from,angle,side ? slag : hit,rules.life,side ? "slag" : "molten",this.target,radius);
            if (shot) {
                shot.onHullHit = this.intercept;
                this.fly(shot,angle,speed,length);
            }
        }
        return age<(count-1)*gap;
    }
    protected override end(cut: boolean) { if (!cut) (this.mob as Uncast).overheat(false); }
}

class Overdrive extends SuperSkill {
    protected readonly spec = skills.uncast;
    private paths: Lane[] = [];
    protected override ready(target: LivingEntity) {
        return distance(this.origin,at(target))<=this.reachFor(moltenRange) && this.mob.clearPath(this.origin,at(target));
    }
    protected begin(target: LivingEntity) {
        const { count,spread } = this.spec, r = moltenRadius(this.mob);
        const heading = this.mob.positionData.angle = this.mob.lead(target,rules.uncast.speed,this.warn,this.origin);
        this.paths = [];
        for (let i=0;i<count;i++) {
            const angle = heading+(i-(count-1)/2)*spread;
            const line = this.flightPath(this.edge(angle,r),angle,moltenRange,r);
            if (line) this.paths.push(line);
        }
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        if (age%this.warn) return true;
        const intercept = oneImpact();
        for (const {from,angle,length,width} of this.paths) {
            const shot = this.body("shell",from,angle,this.spec.hit,rules.life,width/2);
            if (shot) {
                this.mob.setFree(shot);
                shot.nameData.name += ":molten";
                shot.onHullHit = intercept;
                this.fly(shot,angle,rules.uncast.speed,length);
            }
        }
        if (age>=(this.spec.rounds-1)*this.warn) return false;
        const target = this.target();
        if (!target || !this.ready(target)) return false;
        this.begin(target);
        return true;
    }
    protected override end(cut: boolean) {
        this.paths = [];
        if (!cut) (this.mob as Uncast).overheat(true);
    }
}

class HammerSweep extends Move {
    public override get warn() { return rules.forgehammer.warn; }
    private heading = 0;
    protected override begin() {
        const { half } = rules.forgehammer, radius = this.reachFor(rules.forgehammer.radius);
        this.heading = this.mob.positionData.angle = this.mob.aim(this.target);
        this.mark(`sector:${half}`,this.origin,radius,this.heading,this.warn);
    }
    protected override strike() {
        const { half,hit,push } = rules.forgehammer, radius = this.reachFor(rules.forgehammer.radius), cosHalf = Math.cos(half*rad), p = this.origin;
        const budget = hasActiveDendroCores(this.zone.game) ? new MobPlayerHitBudget() : null;
        this.mob.withHitBudget(budget, () => {
            for (const tank of this.zone.targets.slice()) {
                const q = at(tank), d = distance(p,q), a = d>1e-6 ? toward(p,q) : this.heading;
                if (d>radius || d>1e-6 && Math.cos(a-this.heading)<cosHalf) continue;
                if (this.hit(tank,hit,p)) tank.applyExternalKnockback(push*Math.cos(a),push*Math.sin(a));
            }
        });
        if (budget) {
            triggerDendroCoresInSector(this.zone.game, this.mob, p.x, p.y, this.heading, half * rad, radius, this.now, { playerHitBudget: budget });
        }
        shatterInSector(this.zone,this.mob,this.heading,radius,half);
        return false;
    }
    protected override end(cut: boolean) {
        if (!cut) (this.mob as ForgeHammer).recoverSwing();
    }
}

class MoltenWave extends Move {
    protected override get elementMove() { return "forgehammer:moltenwave"; }
    public override get warn() { return rules.moltenwave.warn; }
    private line!: Lane;
    protected override begin() {
        const { width } = rules.moltenwave, length = this.reachFor(rules.moltenwave.length);
        this.line = this.lane(this.origin,this.mob.positionData.angle = this.mob.aim(this.target),length,width);
    }
    protected override strike() {
        const { hit,trail } = rules.moltenwave, { from,angle,width,length } = this.line;
        this.line.length = this.mob.reach(length,width/2,from,angle);
        if (!this.line.length) return false;
        const flash = new Trail(this.zone,from,angle,width,trail,this.mob,()=>{},"burn",Infinity);
        flash.physicsData.size = this.line.length;
        this.lanes([this.line],hit);
        return false;
    }
}

class WhirlHammer extends SuperSkill {
    protected readonly spec = skills.forgehammer;
    private get radius() { return this.reachFor(this.spec.radius); }
    private heading = 0;
    private arm?: Mark;
    private ring?: Mark;
    private next = new WeakMap<LivingEntity,number>();
    public override get holds() { return this.active && this.age<0; }
    public override get replacesContact() { return this.active; }
    protected begin(target: LivingEntity) {
        const { width } = this.spec, radius = this.radius;
        this.heading = this.mob.positionData.angle = this.mob.aim(target);
        this.next = new WeakMap();
        this.circle(this.origin,radius);
        this.lane(this.origin,this.heading,radius,width);
    }
    protected override strike() {
        const { width,lasts } = this.spec, radius = this.radius, from = this.origin;
        this.ring = this.mark("ring:whirl",from,radius,0,lasts);
        this.arm = this.mark(`lane:${width}:live`,from,this.mob.reach(radius,width/2,from,this.heading),this.heading,lasts);
        return true;
    }
    protected override run(age: number) {
        const { width,lasts,turns,hit,interval,speed } = this.spec, radius = this.radius;
        if (age>=lasts) return false;
        const from = this.origin, angle = this.mob.positionData.angle = this.heading+turns*Math.PI*2*age/lasts;
        const reach = this.mob.reach(radius,width/2,from,angle);
        if (this.ring?.hash) { this.ring.positionData.x = from.x; this.ring.positionData.y = from.y; }
        if (this.arm?.hash) {
            this.arm.positionData.x = from.x;
            this.arm.positionData.y = from.y;
            this.arm.positionData.angle = angle;
            this.arm.physicsData.size = reach;
        }
        if (reach>0) {
            const line = { from,angle,length:reach,width };
            const budget = hasActiveDendroCores(this.zone.game) ? new MobPlayerHitBudget() : null;
            let stopped = false;
            this.mob.withHitBudget(budget, () => {
                for (const tank of this.zone.targets.slice()) {
                    if (this.now<(this.next.get(tank) ?? -Infinity) || !inside(line,at(tank))) continue;
                    if (this.hit(tank,hit,from)) this.next.set(tank,this.now+interval);
                    if (!this.active) { stopped = true; break; }
                }
            });
            if (budget) {
                triggerDendroCoresOnSegment(this.zone.game, this.mob, from.x, from.y, from.x + reach * Math.cos(angle), from.y + reach * Math.sin(angle), width * 0.5, this.now, {
                    playerHitBudget: budget,
                });
            }
            if (stopped) return false;
            shatterOnLine(this.zone,this.mob,from,angle,reach,width);
        }
        const target = this.target();
        if (target && !this.mob.held) this.mob.move(this.mob.aim(target),speed);
        else this.mob.halt();
        return true;
    }
    protected override end(cut: boolean) {
        this.arm = this.ring = undefined;
        this.mob.halt();
        if (!cut) this.mob.stunned(this.spec.down);
    }
}

/** A shield, or the steel block of a Slab Caster, which has no owner behind it. */
type Barrier = ShieldEntity | Slab;
const isSlab = (barrier: Barrier): barrier is Slab => barrier.isCover();

function firstHit(barrier: Barrier, ax: number, ay: number, c: number, sAng: number, limit: number, radius: number) {
    if (isSlab(barrier) || barrier.geometry.kind === "plate") {
        const { x, y, angle } = barrier.positionData.values, hl = barrier.physicsData.values.size/2, ht = barrier.physicsData.values.width/2;
        const hit = (d: number) => sweptCircleIntersectsOBB(ax+d*c, ay+d*sAng, ax, ay, radius, x, y, angle, hl, ht);
        if (!hit(limit)) return null;
        let lo = 0, hi = limit;
        for (let i = 0; i < 12; i++) {
            const mid = (lo+hi)/2;
            if (hit(mid)) hi = mid; else lo = mid;
        }
        return lo;
    }
    const { geometry } = barrier, { x: ox, y: oy, angle: oAngle } = barrier.ownerTank.positionData.values;
    const arcR = barrier.physicsData.values.size, ht = geometry.thickness/2, maxR = arcR+ht+radius;
    const ux = ax-ox, uy = ay-oy, perp = Math.abs(ux*sAng - uy*c);
    if (perp > maxR) return null;
    const d0 = -(ux*c + uy*sAng), span = Math.sqrt(Math.max(0, maxR*maxR - perp*perp));
    const start = Math.max(0, d0-span), end = Math.min(limit, d0+span);
    if (start > end) return null;
    const midAngle = oAngle + geometry.angleOffsetRad, halfArc = geometry.halfArcRad;
    const touches = (a: number, b: number) => sweptCircleIntersectsArc(ax+b*c, ay+b*sAng, ax+a*c, ay+a*sAng, radius, ox, oy, midAngle, halfArc, arcR, ht);
    const step = Math.max(4, ht+radius);
    let prev = start;
    for (let cur = start; ; cur = Math.min(end, cur+step)) {
        if (touches(prev, cur)) {
            let lo = prev, hi = cur;
            for (let i = 0; i < 8; i++) {
                const mid = (lo+hi)/2;
                if (touches(prev, mid)) hi = mid; else lo = mid;
            }
            return lo;
        }
        if (cur >= end) return null;
        prev = cur;
    }
}

function jetCoverLimit(zone: Fields, mob: Mob, from: Point, angle: number, maxLen: number, half: number) {
    let limit = mob.reach(maxLen, half, from, angle);
    if (limit <= 0) return 0;
    const c = Math.cos(angle), s = Math.sin(angle);
    const covers = livingOnLine(zone.game, from.x, from.y, from.x+limit*c, from.y+limit*s, half, u => u.isCover() && !u.isShield()) as ProjectileCover[];
    for (const cover of covers) {
        if (!cover.blocksSegment(from.x, from.y, from.x+limit*c, from.y+limit*s, half)) continue;
        let lo = 0, hi = limit;
        for (let i = 0; i < 12; i++) {
            const mid = (lo+hi)/2;
            if (cover.blocksSegment(from.x, from.y, from.x+mid*c, from.y+mid*s, half)) hi = mid; else lo = mid;
        }
        limit = lo;
    }
    return limit;
}

interface JetState {
    canHit(tank: LivingEntity): boolean;
    markHit(tank: LivingEntity): void;
    canShield(barrier: Barrier): boolean;
    markShield(barrier: Barrier): void;
}

function stepFlameJet(zone: Fields, mob: Mob, mark: Mark, angle: number, maxLen: number, width: number, hit: number, state: JetState) {
    const from = at(mob), half = width/2, c = Math.cos(angle), s = Math.sin(angle), now = zone.game.tick;
    let limit = jetCoverLimit(zone, mob, from, angle, maxLen, half);
    const partial = new Map<LivingEntity, number>();
    const damage = hit*catalog.damage[mob.rarity];
    let through = 1;
    if (limit > 0) {
        const barriers = (livingOnLine(zone.game, from.x, from.y, from.x+limit*c, from.y+limit*s, half, u =>
            u.isShield() && u.relationsData.values.team !== mob.relationsData.values.team) as Barrier[]).filter(b =>
            isSlab(b) ? b.isBlocking : b.isActive && !b.ownerTank.isPhased() && zone.targets.includes(b.ownerTank));
        const hits = barriers.map(barrier => ({ barrier, d: firstHit(barrier, from.x, from.y, c, s, limit, half) }))
            .filter((x): x is { barrier: Barrier; d: number } => x.d !== null)
            .sort((a, b) => a.d - b.d);
        for (const { barrier, d } of hits) {
            if (!state.canShield(barrier)) { limit = d; break; }
            const owner = isSlab(barrier) ? null : barrier.ownerTank;
            const threat = owner ? Math.min(damage, catalog.maxBlow*owner.healthData.values.maxHealth)*(partial.get(owner) ?? 1) : damage;
            const passed = barrier.absorbBlast(mob, threat*through, now);
            const covers = !isSlab(barrier) && barrier.covers(from.x, from.y);
            if (passed === 0) {
                state.markShield(barrier);
                if (owner && covers) state.markHit(owner);
                limit = d;
                break;
            }
            if (!owner) through *= passed;
            else if (covers) partial.set(owner, (partial.get(owner) ?? 1)*passed);
        }
    }
    if (mark.hash) mark.physicsData.size = limit;
    if (limit <= 0) return;
    const budget = hasActiveDendroCores(zone.game) ? new MobPlayerHitBudget() : null;
    const line = { from, angle, length: limit, width };
    mob.withHitBudget(budget, () => {
        for (const tank of zone.targets.slice()) {
            if (!state.canHit(tank) || !inside(line, at(tank))) continue;
            const rem = partial.get(tank) ?? 1;
            if (mob.blow(tank, damage*rem*through, from)) state.markHit(tank);
        }
    });
    if (budget) {
        triggerDendroCoresOnSegment(zone.game, mob, from.x, from.y, from.x + limit * c, from.y + limit * s, half, now, { playerHitBudget: budget });
    }
}

class ValveJet extends Move {
    public override get warn() { return rules.conduitvalve.warn; }
    private base = 0;
    private jets: { angle: number; mark: Mark }[] = [];
    private next = new WeakMap<LivingEntity,number>();
    private shieldNext = new WeakMap<Barrier,number>();
    private sparkPaths: Lane[] = [];
    protected override begin() {
        const { width } = rules.conduitvalve, length = this.reachFor(rules.conduitvalve.length);
        this.base = this.mob.positionData.angle;
        for (const a of [this.base,this.base+Math.PI]) {
            const reach = jetCoverLimit(this.zone,this.mob,this.origin,a,length,width/2);
            if (reach>0) this.mark(`lane:${width}`,this.origin,reach,a,this.warn);
        }
    }
    protected override strike() {
        const { width,lasts } = rules.conduitvalve, length = this.reachFor(rules.conduitvalve.length);
        for (const angle of [this.base,this.base+Math.PI]) {
            const reach = jetCoverLimit(this.zone,this.mob,this.origin,angle,length,width/2);
            this.jets.push({ angle, mark: this.mark(`lane:${width}:flame`,this.origin,reach,angle,lasts) });
        }
        return true;
    }
    protected override run(age: number) {
        const { width,lasts,every,hit,sparkWarn,sparkSpeed,sparkHit } = rules.conduitvalve, length = this.reachFor(rules.conduitvalve.length);
        if (age===lasts-sparkWarn) {
            const r = this.size("shell"), range = sparkSpeed*rules.life;
            for (let i=0;i<4;i++) {
                const angle = this.base+(i+.5)*Math.PI/2, from = this.edge(angle,r);
                const reach = this.mob.reach(range,r,from,angle);
                if (reach>0) {
                    this.mark(`dash:${2*r}`,from,reach,angle,sparkWarn);
                    this.sparkPaths.push({ from,angle,length:reach,width:2*r });
                }
            }
        }
        if (age>=lasts) {
            const intercept = oneImpact();
            for (const { from,angle,length:span } of this.sparkPaths) {
                const shot = this.round("shell",from,angle,sparkHit,rules.life,"spark");
                if (shot) {
                    shot.onHullHit = intercept;
                    this.fly(shot,angle,sparkSpeed,span);
                }
            }
            return false;
        }
        const now = this.now;
        const state: JetState = {
            canHit: t => now>=(this.next.get(t) ?? -Infinity),
            markHit: t => this.next.set(t,now+every),
            canShield: s => now>=(this.shieldNext.get(s) ?? -Infinity),
            markShield: s => this.shieldNext.set(s,now+every),
        };
        for (const { angle,mark } of this.jets) {
            stepFlameJet(this.zone,this.mob,mark,angle,length,width,hit,state);
            if (!this.active) return false;
        }
        return true;
    }
    protected override end(cut: boolean) {
        this.jets = [];
        this.sparkPaths = [];
        if (!cut) this.mob.positionData.angle = this.base+Math.PI/2;
    }
}

class WheelJet extends SuperSkill {
    protected readonly spec = skills.conduitvalve;
    private heading = 0;
    private jets: { angle: number; mark: Mark }[] = [];
    private struck = new WeakSet<LivingEntity>();
    private shieldStruck = new WeakSet<Barrier>();
    private angles(round: number) {
        const off = this.heading+(round%2)*Math.PI/4;
        return Array.from({ length: this.spec.count }, (_, i) => off+i*Math.PI*2/this.spec.count);
    }
    private warnRound(round: number, ticks: number) {
        const { width } = this.spec, length = this.reachFor(this.spec.length);
        for (const a of this.angles(round)) {
            const reach = jetCoverLimit(this.zone,this.mob,this.origin,a,length,width/2);
            if (reach>0) this.mark(`lane:${width}`,this.origin,reach,a,ticks);
        }
    }
    private clearJets() {
        for (const { mark } of this.jets) if (mark.hash) mark.destroy(false);
        this.jets = [];
    }
    protected begin(target: LivingEntity) {
        this.heading = this.mob.positionData.angle = this.mob.aim(target);
        this.warnRound(0,this.warn);
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const { rounds,nextWarn,spray,width,hit } = this.spec, length = this.reachFor(this.spec.length), period = spray+nextWarn;
        if (age>=(rounds-1)*period+spray) return false;
        const round = Math.floor(age/period), phase = age%period;
        if (phase===0) {
            this.struck = new WeakSet();
            this.shieldStruck = new WeakSet();
            for (const angle of this.angles(round)) {
                const reach = jetCoverLimit(this.zone,this.mob,this.origin,angle,length,width/2);
                this.jets.push({ angle, mark: this.mark(`lane:${width}:flame`,this.origin,reach,angle,spray) });
            }
        }
        if (phase<spray) {
            const state: JetState = {
                canHit: t => !this.struck.has(t),
                markHit: t => this.struck.add(t),
                canShield: s => !this.shieldStruck.has(s),
                markShield: s => this.shieldStruck.add(s),
            };
            for (const { angle,mark } of this.jets) {
                stepFlameJet(this.zone,this.mob,mark,angle,length,width,hit,state);
                if (!this.active) return false;
            }
        } else if (phase===spray) {
            this.clearJets();
            if (round+1<rounds) this.warnRound(round+1,nextWarn);
        }
        return true;
    }
    protected override end() { this.clearJets(); }
}

const sparkRange = rules.heatsink.speed*rules.life;

class SparkBurst extends Move {
    public override get warn() { return rules.heatsink.warn; }
    private paths: Lane[] = [];
    public override ready() { return room(this.target)>=rules.heatsink.count; }
    protected override begin() {
        const { count } = rules.heatsink, base = this.mob.positionData.angle = this.mob.aim(this.target);
        const r = this.size("shell");
        for (let i=0;i<count;i++) {
            const a = base+i*Math.PI*2/count, line = this.flightPath(this.edge(a,r),a,sparkRange,r);
            if (line) this.paths.push(line);
        }
    }
    protected override run() {
        const { speed,hit } = rules.heatsink;
        if (this.full(this.paths.length)) return true;
        const intercept = oneImpact();
        for (const { from,angle,length } of this.paths) {
            const shot = this.round("shell",from,angle,hit,rules.life,"spark");
            if (shot) {
                shot.onHullHit = intercept;
                this.fly(shot,angle,speed,length);
            }
        }
        return false;
    }
}

class Reheat extends SuperSkill {
    protected readonly spec = skills.heatsink;
    private get pullReach() { return this.reachFor(this.spec.reach); }
    private get blastRadius() { return this.reachFor(this.spec.radius); }
    protected override ready(target: LivingEntity) {
        return distance(this.origin,at(target))<=this.pullReach && this.mob.clearPath(this.origin,at(target));
    }
    protected begin() {
        this.mark("ring:reheat",this.origin,this.pullReach,0,this.warn);
    }
    protected override strike() {
        this.mark("ring:reheat",this.origin,this.pullReach,0,this.spec.lasts);
        return true;
    }
    protected override run(age: number) {
        const { lasts,pull,markAt,hit } = this.spec, reach = this.pullReach, radius = this.blastRadius, from = this.origin;
        if (age===markAt) this.circle(from,radius,lasts-markAt);
        if (age>=lasts) {
            this.zone.game.emitVisualEvent({ kind:VisualEventKind.ShellBurst,x:from.x,y:from.y,radius,color:0xff8433,durationMs:360 });
            this.impact([from],radius,hit);
            return false;
        }
        for (const tank of this.zone.targets) {
            if (tank.isPhased()) continue;
            const p = at(tank), d = distance(p,from);
            if (d>=1 && d<=reach && this.mob.clearPath(from,p)) {
                this.zone.push(tank,{ x:(from.x-p.x)*pull/d, y:(from.y-p.y)*pull/d });
            }
        }
        return true;
    }
    protected override end(cut: boolean) {
        if (!cut) this.mob.stunned(this.spec.down);
    }
}

export const forgeMoves: Partial<Record<Species,Book>> = {
    moldpress: {timed:[{move:Stamp,interval:rules.moldpress.interval,range:rules.moldpress.range}]},
    slagladle: {timed:[{move:Pour,interval:rules.slagladle.interval,range:rules.slagladle.range}],event:Droplet,overWalls:true},
    cindermite: {event:Hop},
    forgehammer: {timed:[
        {move:HammerSweep,interval:rules.forgehammer.interval,range:rules.forgehammer.range},
        {move:MoltenWave,interval:rules.moltenwave.interval,range:rules.moltenwave.far,minimum:rules.moltenwave.near},
    ]},
    conduitvalve: {timed:[{move:ValveJet,interval:rules.conduitvalve.interval,range:rules.conduitvalve.range}]},
    uncast: {timed:[{move:MoltenBurst,interval:rules.uncast.interval,range:moltenRange}]},
    heatsink: {timed:[{move:SparkBurst,interval:rules.heatsink.interval,range:sparkRange}]},
};

export const forgeSkills: Partial<Record<Species,new (mob: Mob,zone: Fields)=>SuperSkill>> = {
    moldpress: CloseMold, slagladle: ReturnPour, cindermite: IronFlow, forgehammer: WhirlHammer,
    conduitvalve: WheelJet, uncast: Overdrive, heatsink: Reheat,
};
