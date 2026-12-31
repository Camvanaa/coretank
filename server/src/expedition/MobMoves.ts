import { SERVER_TPS, TetherKind } from "../../../shared/src";
import { MOB_MOVE_AFFINITIES, mobAffinity } from "../../../shared/src/catalog/affinities";
import { EXPEDITION as catalog, mobAuraRadius, type Species } from "../../../shared/src/catalog/expedition";
import type LivingEntity from "../Entity/Live";
import { PositionFlags } from "../Const/Enums";
import type { ActiveTether } from "../coretank/abilities/types";
import { applyElementTouch } from "../coretank/elementCombat";
import { fly as lob } from "../Entity/Tank/Projectile/lob";
import type { Mob } from "./Mob";
import type { Fields } from "./Fields";
import type { Harvester } from "./FieldsMobs";
import type { Antlion, Snowball } from "./WastesMobs";
import { Mark, Mud, Patch, groundElementDue } from "./Ground";
import { Dash, RoundAttack, alive, at, distance, offset, type Lane, type Point } from "./SuperSkills";

const { mobMoves: rules, aggression } = catalog;
const turn = Math.PI*2;
const toward = (p: Point,q: Point) => Math.atan2(q.y-p.y,q.x-p.x);
const rounds = new WeakMap<LivingEntity,number>();
export const room = (tank: LivingEntity) => rules.rounds-(rounds.get(tank) ?? 0);
type Payload = { speed: number; hit: number; life?: number };

export abstract class Move extends RoundAttack {
    constructor(protected owner: MobMoves, protected target: LivingEntity) { super(owner.mob,owner.zone); }
    public get warn(): number { return 0; }
    protected get epic() { return this.owner.epic; }
    public get charging(): boolean { return false; }
    public get moving(): boolean { return false; }
    public get alongside(): boolean { return false; }
    public override get holds() { return this.active && !this.moving; }
    public get warnedTanks() { return [this.target]; }
    public wall(_x: number,_y: number) {}
    public ready(): boolean { return true; }
    public start() { this.cast(this.target); }
    public step() {
        if (this.warn && (!alive(this.target) || !this.zone.targets.includes(this.target))) return this.cancel();
        this.advance(this.now);
    }
    protected begin() {}
    protected override strike() { return true; }
    protected aim(speed: number, p = this.origin) { return this.mob.lead(this.target,speed,this.warn,p); }
    protected flight(angle: number, spec: Payload, p = this.origin, kind: "shell" | "venomShot" = "shell") {
        return this.flightPath(p,angle,spec.speed*(spec.life ?? rules.life),this.size(kind));
    }
    protected full(count: number) {
        if (!this.owner.canReach(this.target)) { this.cancel(); return true; }
        if (room(this.target)>=count) return false;
        this.postpone(aggression.retry);
        return true;
    }
    protected round(kind: "shell" | "venomShot" | "mine" | "missile" | "bolt" | "torpedo", p: Point, angle: number, hit: number, life: number, look = "", tank = this.target, radius?: number) {
        if (!room(tank)) return;
        const shot = this.body(kind,p,angle,hit,life,radius,look);
        if (!shot) return;
        this.mob.setFree(shot);
        if (this.elementMove && (!look || !Object.prototype.hasOwnProperty.call(MOB_MOVE_AFFINITIES, `${kind}:${look}`))) {
            shot.elementMove = this.elementMove;
        }
        this.owner.track(shot,tank);
        return shot;
    }
    protected shoot(angle: number, spec: Payload, look = "", p = this.origin, kind: "shell" | "venomShot" = "shell", tank = this.target) {
        const { speed,hit,life = rules.life } = spec;
        const shot = this.round(kind,p,angle,hit,life,look,tank);
        if (shot) this.fly(shot,angle,speed,speed*life);
        return shot;
    }
    protected slow(kind: "oil" | "ice" | "stubble", p: Point, radius: number, amount: number, lasts: number, linger: number = rules.refresh) {
        const groundKey = `ground:mud:${kind}`;
        const aff = mobAffinity(groundKey);
        const actor = this.mob.toCombatActorRef();
        new Patch(this.zone,`mud:${kind}`,p,radius,lasts,this.mob,tank=>{
            tank.applyEffect("slow",{sourceKey:kind,amount,durationSec:linger/SERVER_TPS});
            if (groundElementDue(tank, groundKey, this.now)) {
                applyElementTouch(this.mob, tank, aff, this.now, actor);
            }
        });
    }
    protected fan(angle: number,count: number,half: number) {
        return Array.from({length:count},(_,i)=>angle+half*(2*i/(count-1)-1));
    }
    protected pentagon(spec: { count: number; length: number; width: number }) {
        const lines: Lane[] = [];
        for (let i=0;i<spec.count;i++) {
            const angle = this.mob.positionData.angle+turn*(i+.5)/spec.count, start = this.edge(angle, spec.width / 2);
            if (this.mob.clearPath(this.origin,start)) lines.push(this.lane(start,angle,spec.length,spec.width));
        }
        return lines;
    }
}

/** A burst uses fixed spacing. A full projectile budget delays the next shot without losing it. */
export abstract class Burst extends Move {
    protected abstract spec: { count: number; gap: number; speed: number; hit: number; life?: number };
    protected abstract look: string;
    private next = this.now;
    private fired = 0;
    public override get moving() { return this.mob.kind==="rogueTank"; }
    public override get alongside() { return this.moving; }
    protected heading() { return this.aim(this.spec.speed); }
    public override ready() { return room(this.target)>0; }
    protected inRange() { return this.owner.canReach(this.target); }
    protected releaseShot() {
        const a = this.mob.positionData.angle = this.heading();
        this.shoot(a, this.spec, this.look, this.edge(a, this.size("shell")));
    }
    protected prepareNext() {}
    protected delayedShot() {}
    protected override run() {
        if (this.now<this.next) return true;
        if (!this.inRange()) return false;
        if (!room(this.target)) {
            this.next = this.now+aggression.retry;
            this.delayedShot();
            return true;
        }
        this.releaseShot();
        this.next = this.now+this.spec.gap;
        if (++this.fired>=this.spec.count) return false;
        this.prepareNext();
        return true;
    }
}

/** A radial event keeps its launch site if other moves already occupy all the slots. */
export abstract class Ring extends Move {
    protected abstract spec: { count: number; speed: number; hit: number; life?: number };
    protected abstract look: string;
    protected scatter(partial = false) {
        const { count } = this.spec, r = this.size("shell");
        const starts = Array.from({ length: count }, (_, i) => {
            const a = turn * i / count;
            return { a, from: this.edge(a, r) };
        });
        this.owner.defer(() => {
            if (!partial && (!alive(this.target) || !this.zone.targets.includes(this.target))) return true;
            if (!partial && room(this.target) < count) return false;
            for (let i = 0; i < count && room(this.target); i++) this.shoot(starts[i].a, this.spec, this.look, starts[i].from);
            return true;
        });
    }
    protected override strike() { this.scatter(); return false; }
}

abstract class AimedFan extends Move {
    protected abstract spec: Payload & { count: number; half: number; warn: number; again: number; life: number };
    protected look = "";
    public override get warn() { return this.spec.warn; }
    private angles: number[] = [];
    private second = false;
    protected onShot(_shot: Mob) {}
    protected override begin() {
        const { count,half,speed } = this.spec, r = this.size("shell");
        const heading = this.mob.positionData.angle = this.aim(speed);
        this.angles = this.fan(heading,count,half);
        for (const a of this.angles) this.flight(a,this.spec,this.edge(a,r));
    }
    protected override run(age: number) {
        const { count,half,speed,again } = this.spec;
        if (this.second && age<again) return true;
        if (this.full(count)) return true;
        const r = this.size("shell");
        const angles = this.second ? this.fan(this.mob.positionData.angle = this.mob.lead(this.target,speed,0),count,half) : this.angles;
        for (const a of angles) {
            const shot = this.shoot(a,this.spec,this.look,this.edge(a,r));
            if (shot) this.onShot(shot);
        }
        if (!this.epic || this.second) return false;
        this.second = true;
        return true;
    }
}

class Corners extends Move {
    public override get warn() { return rules.square.warn; }
    private base = 0;
    private lines: { from: Point; angle: number }[] = [];
    private second = false;
    protected override begin() {
        const spec = rules.square, r = this.size("shell");
        this.base = this.mob.positionData.angle+Math.PI/spec.count;
        for (let i=0;i<spec.count;i++) {
            const from = this.edge(this.base+turn*i/spec.count,r);
            const angle = this.aim(spec.speed,from);
            if (this.mob.clearPath(this.origin,from) && this.flight(angle,spec,from)) this.lines.push({ from,angle });
        }
    }
    protected override run(age: number) {
        const spec = rules.square;
        if (this.second && age<spec.again) return true;
        if (this.full(this.second ? spec.count : this.lines.length)) return true;
        if (!this.second) {
            for (const { from,angle } of this.lines) this.shoot(angle,spec,"",from);
        } else {
            const r = this.size("shell");
            for (let i=0;i<spec.count;i++) {
                const from = this.edge(this.base+turn*i/spec.count,r);
                this.shoot(this.mob.lead(this.target,spec.speed,0,from),spec,"",from);
            }
        }
        if (!this.epic || this.second) return false;
        this.second = true;
        return true;
    }
}

class Needles extends AimedFan { protected spec = rules.hive; }

class Tremor extends Move {
    public override get warn() { return rules.pentagon.warn; }
    private lines: Lane[] = [];
    protected override begin() {
        this.lines = this.pentagon(rules.pentagon);
    }
    protected override strike() {
        const { hit,again,outer,length } = rules.pentagon;
        const inner = this.reachFor(length), outerR = this.reachFor(outer);
        this.lanes(this.lines.filter(l=>this.mob.clearPath(this.origin,l.from)),hit);
        if (this.epic) this.mark(`band:${100*inner/outerR}`,this.origin,outerR,0,again);
        return this.epic;
    }
    protected override run(age: number) {
        const { length,outer,again,hit } = rules.pentagon;
        if (age<again) return true;
        const inner = this.reachFor(length), outerR = this.reachFor(outer);
        for (const tank of this.zone.targets.slice()) {
            const d = distance(this.origin,at(tank));
            if (d>=inner && d<=outerR) this.hit(tank,hit);
        }
        return false;
    }
}

class Thorns extends Move {
    public override get warn() { return rules.thicket.warn; }
    private angles: number[] = [];
    protected override begin() {
        const spec = rules.thicket, count = this.epic ? spec.extra : spec.count, half = this.epic ? spec.wide : spec.half;
        const heading = this.aim(spec.speed), r = this.size("shell");
        for (let i=0;i<count;i++) {
            const angle = heading+half*(2*i/(count-1)-1);
            this.angles.push(angle);
            this.flight(angle,spec,this.edge(angle,r));
        }
    }
    protected override run() {
        if (this.full(this.angles.length)) return true;
        const r = this.size("shell");
        for (const angle of this.angles) this.shoot(angle,rules.thicket,"thorn",this.edge(angle,r));
        return false;
    }
}

class Fragments extends Move {
    public override get moving() { return true; }
    protected override strike() {
        const { count,speed } = rules.marble, r = this.size("shell");
        for (let i=0;i<count && room(this.target);i++) {
            const angle = this.mob.positionData.angle+i*turn/count;
            const shot = this.shoot(angle,rules.marble,"pearl",this.edge(angle,r));
            if (!shot) continue;
            shot.elasticity = 1;
            let bounced = false;
            shot.onWallHit = (x,y) => {
                if (shot.velocity.x*x+shot.velocity.y*y>=0) return true;
                if (bounced) return false;
                bounced = true;
                const reflected = shot.positionData.angle = 2*Math.atan2(y,x)+Math.PI-angle-shot.deflection;
                shot.deflection = 0;
                shot.orders = () => shot.move(reflected+shot.deflection,speed);
                return true;
            };
        }
        return false;
    }
}

class Roll extends Move {
    private heading = this.mob.aim(this.target);
    private previous = this.origin;
    private left: number = rules.marble.length;
    public override get warn() { return this.mob.dodgeTicks(this.target, rules.marble.warn); }
    public override get charging() { return this.age>=0; }
    public override get moving() { return this.charging; }
    protected override begin() {
        this.lane(this.origin,this.heading,this.left,2*this.mob.physicsData.size,this.warn,"dash");
    }
    public override wall(x: number,y: number) {
        if (this.charging && x*Math.cos(this.heading)+y*Math.sin(this.heading)<0) this.heading = 2*Math.atan2(y,x)+Math.PI-this.heading;
    }
    protected override run(age: number) {
        const moved = distance(this.previous,this.origin);
        this.left -= moved;
        this.previous = this.origin;
        if (this.left<1e-5 || age && moved<.001 || this.mob.held) return false;
        this.mob.move(this.mob.positionData.angle = this.heading,rules.marble.roll,this.left);
        return true;
    }
    protected override end() { this.mob.halt(); }
}

class Reap extends Move {
    private path!: Lane;
    private dash?: Dash;
    private previous = this.origin;
    private next = 0;
    private get sweepWidth() { return 2 * this.reachFor(rules.harvester.width / 2); }
    public override get warn() { return this.mob.dodgeTicks(this.target, rules.harvester.warn); }
    public override get charging() { return !!this.dash; }
    public override get moving() { return this.charging; }
    protected override begin() {
        const length = this.reachFor(rules.harvester.length), width = this.sweepWidth, a = this.mob.positionData.angle;
        const reach = this.mob.reach(Math.min(length,(this.mob as Harvester).drivingRoom()),this.mob.physicsData.size,this.origin,a,true);
        this.path = this.lane(this.origin,a,reach,Math.max(width,2*this.mob.physicsData.size),this.warn,"dash");
    }
    protected override strike() { this.dash = new Dash(this.mob,this.zone,this.path); return true; }
    protected override run(age: number) {
        const { speed,hit,slow,lasts } = rules.harvester, width = this.sweepWidth, step = Math.max(rules.harvester.step, width / 2);
        const moving = this.dash!.step(speed,(t,p)=>this.hit(t,hit,p));
        while (this.next<=distance(this.path.from,this.origin)) {
            this.slow("stubble",offset(this.path.from,this.path.angle,this.next),width/2,slow,lasts);
            this.next += step;
        }
        const stuck = age && distance(this.previous,this.origin)<.001;
        this.previous = this.origin;
        return moving && !stuck && !this.mob.held;
    }
    protected override end() { this.dash?.stop(); }
}

/** The first leg still uses the species' charge clock, including the Super Charger's trail. */
class FollowUp extends Move {
    private legs = this.mob.kind==="triangle" ? Number(this.epic) : (this.epic ? rules.charger.extra : rules.charger.count)-1;
    private legAt = this.now;
    private duration = 0;
    private heading = this.mob.positionData.angle;
    private running = false;
    private tail = this.mob.kind==="triangle";
    public override get warn() {
        const base = this.tail ? rules.triangle.warn : rules.charger.warn;
        return this.mob.dodgeTicks(this.target,base);
    }
    public override get charging() { return this.running; }
    public override get moving() { return this.running; }
    public override wall(x: number,y: number) {
        if (this.running && x*Math.cos(this.heading)+y*Math.sin(this.heading)<0) this.legAt = -Infinity;
    }
    private fireTail() { if (this.tail) this.owner.tail(this.target,this.heading); }
    protected override begin() {
        this.fireTail();
        this.legAt += this.tail ? rules.triangle.wait : 0;
    }
    public override step() {
        const { ticks,speed } = catalog.charge;
        if (this.mob.held) return this.cancel();
        if (this.running && this.now>=this.legAt+ticks) {
            this.running = false;
            this.mob.halt();
            this.fireTail();
            this.legAt = this.now;
            this.mob.endWarning();
        }
        if (!this.running) {
            if (!this.legs) return this.finish(false);
            this.mob.halt();
            if (this.now<this.legAt) return;
            if (this.now===this.legAt) {
                const next = this.mob.moveTarget();
                if (!next) return this.finish(false);
                const starts = this.zone.chargeStarts;
                if (!this.tail && this.now-(starts.get(next) ?? -Infinity)<catalog.charge.spacing) {
                    this.legAt = starts.get(next)!+catalog.charge.spacing;
                    return;
                }
                if (!this.mob.startWarning(next)) { this.legAt += aggression.retry; return; }
                if (!this.tail) starts.set(next,this.now);
                this.target = next;
                this.heading = this.mob.positionData.angle = this.mob.aim(next);
                this.duration = this.warn;
                this.lane(this.origin,this.heading,speed*ticks,2*this.mob.physicsData.size,this.duration,"dash");
            }
            if (this.now<this.legAt+this.duration) return;
            if (!this.owner.canReach(this.target)) return this.cancel();
            this.legAt = this.now;
            this.running = true;
            this.legs--;
        }
        this.mob.move(this.heading,speed);
    }
    protected override end() { this.mob.halt(); this.mob.endWarning(); }
}

class Spray extends Move {
    public override get moving() { return true; }
    protected override strike() {
        const a = this.aim(rules.snarevine.speed);
        this.shoot(a,rules.snarevine,"thorn",this.edge(a,this.size("shell")));
        return false;
    }
}

/** Share the first vine's hold clock. Each distinct tank owns a separate warning slot. */
export class SecondVine {
    private mark: Mark;
    private other?: LivingEntity;
    private tether?: ActiveTether;
    private angle: number;
    private baseLength: number;
    private length: number;
    constructor(private mob: Mob,zone: Fields,private primary: LivingEntity,second?: LivingEntity) {
        this.other = second;
        this.angle = this.other ? mob.aim(this.other) : mob.aim(primary)+Math.PI;
        this.baseLength = this.other ? catalog.snarevine.range : rules.snarevine.short;
        this.length = mob.reachFor(this.baseLength);
        const width = rules.snarevine.width;
        this.mark = new Mark(zone,`lane:${width}:hold`,at(mob),mob.reach(this.length,width/2,at(mob),this.angle),this.angle,catalog.snarevine.warn,mob);
    }
    public grab() {
        if (!this.other) {
            const second = this.mob.moveTarget(this.baseLength,this.primary);
            if (second) {
                const a = this.mob.aim(second)-this.angle;
                const off = distance(at(this.mob),at(second))*Math.sin(a);
                if (Math.cos(a)>0 && Math.abs(off)<=rules.snarevine.width/2 && this.mob.claimWarning(second)) this.other = second;
            }
        }
        if (!this.other || !this.mob.moves?.canReach(this.other)) return this.release();
        const a = this.mob.aim(this.other)-this.angle, d = distance(at(this.mob),at(this.other));
        if (d>this.length || Math.cos(a)<0 || Math.abs(d*Math.sin(a))>rules.snarevine.width/2) return this.release();
        this.tether = this.mob.game.addTether(this.mob,this.other,TetherKind.Vine,rules.snarevine.color);
        this.tether.onTargetTravel = ()=>this.release();
    }
    public get caught() { return this.tether?.target; }
    public release() {
        if (this.mark.hash) this.mark.destroy(false);
        if (this.other) this.mob.freeWarning(this.other);
        if (this.tether) this.mob.game.dropTether(this.tether);
        this.other = this.tether = undefined;
    }
}

class Oil extends Move {
    public override get moving() { return true; }
    protected override strike() {
        const {radius,slow,lasts,linger} = rules.courier;
        const p = this.edge(this.mob.positionData.angle + Math.PI);
        if (this.mob.clearPath(this.origin,p)) this.slow("oil",p,radius,slow,lasts,linger);
        return false;
    }
}

class Tail extends Move {
    public override get moving() { return true; }
    public fireBack(heading: number) {
        const { count,half } = rules.triangle, r = this.size("shell");
        for (let i=0;i<count;i++) {
            const a = heading+Math.PI+half*(2*i/(count-1)-1);
            this.shoot(a,rules.triangle,"",this.edge(a,r));
        }
    }
}

export abstract class Lob extends Move {
    protected abstract spec: { count: number; radius: number; hit: number; warn: number };
    protected abstract kind: "mine" | "shell" | "missile";
    protected abstract look: string;
    protected shotsAt: { p: Point; shot: Mob; mark: Mark }[] = [];
    protected sites: Point[] = [];
    public override get warn() { return this.spec.warn; }
    protected get radius() { return this.size(this.kind); }
    protected canLand(p: Point) {
        return !this.blocked(p,this.owner.overWalls ? 0 : this.radius,true) && this.owner.flightClear(this.origin,p);
    }
    public override ready() {
        this.sites = this.sites.filter(p=>this.canLand(p));
        return this.sites.length>0 && room(this.target)>=this.sites.length;
    }
    protected override begin() {
        const r = this.radius, from = this.origin, since = this.now, flight = this.warn;
        for (const p of this.sites) {
            const shot = this.round(this.kind,from,toward(from,p),this.spec.hit,this.warn+1,this.look,this.target,r);
            if (!shot) continue;
            shot.sweep(true);
            if (this.owner.overWalls) shot.positionData.flags |= PositionFlags.canMoveThroughWalls;
            // The round finishes flying even if the caster can no longer arm the landing.
            shot.orders = ()=>{
                shot.halt();
                const q = at(shot);
                lob(shot,from,p,Math.min(1,(this.now-since)/flight),r);
                if (!this.owner.flightClear(q,at(shot))) shot.destroy(false);
            };
            this.shotsAt.push({ p, shot, mark:this.circle(p,this.spec.radius,this.warn,"drop") });
        }
    }
    protected override warning(_left: number) {
        for (const {shot,mark} of this.shotsAt) if (!alive(shot) && mark.hash) mark.destroy(false);
    }
    protected abstract land(shot: Mob,p: Point): void;
    protected override strike() {
        for (const {p,shot} of this.shotsAt) {
            if (!alive(shot)) continue;
            if (!this.canLand(p)) { shot.destroy(false); continue; }
            lob(shot,this.origin,p,1,this.radius);
            this.land(shot,p);
        }
        return false;
    }
}

/** Each landing can be shot down separately. The payload follows any partial shield absorption. */
export abstract class Bombs extends Lob {
    protected land(shot: Mob,p: Point) {
        this.impact([p],this.spec.radius,shot.getShieldThreatBase()/catalog.damage[this.mob.rarity]);
        shot.destroy(false);
    }
}

class Mines extends Lob {
    protected spec = rules.gunboat;
    protected kind = "mine" as const;
    protected look = "drift";
    public override ready() {
        const { count,spacing } = rules.gunboat;
        const p = this.zone.map.banks ? this.mob.lootSpot(this.target) : at(this.target);
        const a = toward(this.origin,p)+Math.PI/2;
        for (let i=0;i<count;i++) {
            this.sites.push(offset(p,a,(i-(count-1)/2)*spacing));
        }
        return super.ready();
    }
    protected land(mine: Mob,p: Point) {
        const { radius,lasts } = this.spec;
        mine.lasts(lasts);
        mine.orders = () => {
            mine.halt();
            if (!this.zone.targets.some(t=>alive(t) && !t.isPhased() && distance(p,at(t))<=radius && mine.clearPath(p,at(t)))) return;
            this.impact([p],radius,mine.getShieldThreatBase()/catalog.damage[this.mob.rarity]);
            mine.destroy(false);
        };
        mine.orders();
    }
}

class Flank extends Move {
    public override get moving() { return true; }
    private side = 1;
    private rush = Infinity;
    private members: Flank[] = [];
    public override ready() {
        const pack = this.mob.group?.members.filter(m=>m.kind==="crasher" && m.moves && alive(m) && m.canTrigger && !m.isBusy &&
            this.owner.canReach(this.target,m));
        if (!pack || pack.length<2 || pack[0]!==this.mob) return false;
        this.members = pack.map((m,i)=>i ? new Flank(m.moves!,this.target) : this);
        return true;
    }
    protected override begin() {
        if (this.members[0]!==this) return;
        this.members.forEach((m,i)=>{
            m.side = i%2 ? -1 : 1;
            m.members = this.members;
            if (i) m.owner.join(m);
        });
    }
    protected override run() {
        const { side,boost,lasts } = rules.crasher, near = this.reachFor(rules.crasher.near);
        if (!this.owner.canReach(this.target) || this.mob.held || this.now>=this.rush+lasts || this.rush===Infinity && this.age>=rules.crasher.limit) return false;
        if (this.rush===Infinity && distance(this.origin,at(this.target))<=near) {
            for (const member of this.members) member.rush = this.now+1;
        }
        const angle = this.mob.aim(this.target)+(this.now<this.rush ? side*this.side : 0);
        this.mob.move(this.mob.positionData.angle = angle,catalog.swarm.speed*(this.now<this.rush ? 1 : boost));
        return true;
    }
    protected override end() { this.mob.halt(); }
}

class Pursue extends Move {
    public override get moving() { return true; }
    protected override strike() {
        this.mob.move(this.mob.aim(this.target),rules.boulder.speed);
        return false;
    }
}

class Toss extends Move {
    public override get warn() { return this.small ? this.small.dodgeTicks(this.target, rules.crasherPack.warn) : rules.crasherPack.warn; }
    private small?: Mob;
    private path!: Lane;
    private dash?: Dash;
    private previous?: Point;
    public override ready() {
        const pack = this.mob.group?.members;
        if (!pack || pack[0]!==this.mob) return false;
        const range = this.reachFor(rules.crasherPack.range);
        this.small = pack.find(m=>m!==this.mob && m.kind==="crasherPack" && m.moves && m.countsAsKill() && alive(m) && !m.orders &&
            !m.inFormation && !m.held && !m.isBusy && !m.returning && distance(this.origin,at(m))<=range + m.sizeDelta &&
            this.mob.clearPath(this.origin,at(m)) && m.clearPath(at(m),at(this.target)));
        return !!this.small;
    }
    protected override begin() {
        const unit = this.small!;
        unit.inFormation = true;
        unit.sweep(true);
        unit.halt();
        unit.orders = ()=>{ if (!this.dash) unit.halt(); };
        this.path = this.lane(at(unit),unit.aim(this.target),unit.reachFor(rules.crasherPack.length),unit.physicsData.size*2,this.warn,"dash");
    }
    protected override warning() { if (!alive(this.small!) || this.small!.jammed) this.cancel(); }
    protected override strike() {
        const unit = this.small!;
        unit.inFormation = false;
        if (!alive(unit) || unit.held || unit.jammed || distance(at(unit),this.path.from)>1) return false;
        this.dash = new Dash(unit,this.zone,this.path);
        return true;
    }
    protected override run() {
        const unit = this.small!;
        if (!alive(unit) || unit.held || this.previous && distance(this.previous,at(unit))<.001) return false;
        this.previous = at(unit);
        return this.dash!.step(rules.crasherPack.speed,(tank,p)=>this.hit(tank,rules.crasherPack.hit,p));
    }
    protected override end() {
        this.dash?.stop();
        if (this.small) { this.small.inFormation = false; this.small.sweep(false); this.small.orders = undefined; }
    }
}

class IceSpikes extends AimedFan {
    protected spec = rules.frostCrystal;
    protected override look = "icicle";
    protected override onShot(shot: Mob) {
        const { radius,slow,lasts } = rules.frostCrystal, release = shot.onRoundEnd;
        shot.onRoundEnd = () => {
            release?.();
            const p = at(shot);
            if (!this.blocked(p,0,true)) this.slow("ice",p,radius,slow,lasts);
        };
    }
}

class VenomFan extends Move {
    public override get warn() { return rules.venomStar.warn; }
    private angles: number[] = [];
    protected override begin() {
        const { speed,half,count } = rules.venomStar, a = this.aim(speed), r = this.size("venomShot");
        for (let i=0;i<count;i++) {
            const angle = a+half*(2*i/(count-1)-1);
            this.angles.push(angle);
            this.flight(angle,rules.venomStar,this.edge(angle,r),"venomShot");
        }
    }
    protected override run() {
        if (this.full(rules.venomStar.count)) return true;
        const r = this.size("venomShot");
        for (const angle of this.angles) this.shoot(angle,rules.venomStar,"",this.edge(angle,r),"venomShot");
        return false;
    }
}

class Spit extends Move {
    public override get warn() { return rules.sandWyrm.warn; }
    private angle = this.aim(rules.sandWyrm.speed);
    protected override begin() { this.flight(this.angle,rules.sandWyrm,this.edge(this.angle,this.size("shell"))); }
    protected override run() {
        if (this.full(1)) return true;
        this.shoot(this.angle,rules.sandWyrm,"sand",this.edge(this.angle,this.size("shell")));
        return false;
    }
}

class Coil extends Move {
    public override get warn() { return rules.coil.warn; }
    public override get moving() { return this.age>=0; }
    private get radius() { return this.reachFor(rules.coil.radius); }
    private centre = at(this.target);
    private heading = toward(this.centre,this.origin);
    private progress = 0;
    private circling = false;
    private next = 0;
    private index = 0;
    private previous?: Point;
    private tail: Mob[] = [];
    protected override begin() {
        const r = this.radius, half = this.mob.physicsData.size;
        this.mark(`band:${100*(r-half)/(r+half)}`,this.centre,r+half,0,this.warn);
    }
    private follow() {
        const { speed } = rules.coil, radius = this.radius;
        const pieces = this.mob.segments().slice(1).filter(alive);
        const spacing = 2*Math.asin(this.mob.physicsData.size/radius);
        // Even the longest Super leaves a tank-sized exit. A broken section opens another gap.
        const step = Math.min(spacing,(turn-rules.coil.gap)/Math.max(1,pieces.length));
        pieces.forEach((unit,i)=>{
            const angle = step*(i+1);
            unit.orders = ()=>{
                const p = at(unit), q = offset(this.centre,this.heading-angle,radius), direction = toward(p,q);
                const travel = unit.reach(Math.min(distance(p,q),speed*rules.coil.catchUp),unit.physicsData.size,p,direction,true);
                unit.move(unit.positionData.angle = direction,travel);
            };
            this.tail.push(unit);
        });
    }
    protected override run(age: number) {
        const { speed,every,hit } = rules.coil, radius = this.radius;
        const p = this.origin, a = toward(this.centre,p);
        if (this.mob.held || age>=rules.coil.limit || this.previous && distance(this.previous,p)<.001 || !this.mob.clearPath(p,this.centre)) return false;
        if (this.circling) {
            const delta = a-this.heading;
            this.progress += Math.atan2(Math.sin(delta),Math.cos(delta));
            if (this.progress>=turn-1e-5) return false;
            this.heading = a;
        } else if (Math.abs(distance(p,this.centre)-radius)<.1) {
            this.circling = true;
            this.next = age;
            this.follow();
        }
        if (this.circling && age>=this.next) {
            if (!this.owner.canReach(this.target)) return false;
            const units = this.mob.segments().filter(alive), source = units[this.index%units.length];
            if (room(this.target)) {
                const sp = at(source), dir = toward(sp,this.centre), sr = source.physicsData.size;
                const d = source.reach(sr,Math.max(this.size("shell"),2),sp,dir);
                const from = offset(sp,dir,d < sr ? Math.max(0,d - 1) : sr);
                this.shoot(dir,{speed:rules.sandWyrm.speed,life:rules.sandWyrm.life,hit},"sand",from);
                this.index++;
                this.next = age+every;
            } else this.next = age+aggression.retry;
        }
        const ahead = this.circling ? Math.min(speed/radius,turn-this.progress) : 0;
        const goal = offset(this.centre,this.heading+ahead,radius);
        this.previous = p;
        this.mob.move(this.mob.positionData.angle = toward(p,goal),speed,distance(p,goal));
        return true;
    }
    protected override end() {
        this.mob.halt();
        for (const unit of this.tail) if (alive(unit)) { unit.orders = undefined; unit.halt(); }
    }
}

class Sling extends Move {
    public override get moving() { return true; }
    public override ready() { return room(this.target)>=rules.sandstorm.count; }
    protected override strike() {
        const { count } = rules.sandstorm, radius = mobAuraRadius("sandstorm", this.mob.physicsData.size);
        const first = this.aim(rules.sandstorm.speed)-Math.acos(Math.min(1,radius/distance(this.origin,at(this.target))));
        for (let i=0;i<count;i++) {
            const a = first+i*turn/count;
            this.shoot(a+Math.PI/2,rules.sandstorm,"stone",offset(this.origin,a,radius));
        }
        return false;
    }
}

class Relocate extends Move {
    private get lion() { return this.mob as Antlion; }
    private get funnelRadius() { return mobAuraRadius("antlion", this.mob.physicsData.size); }
    public override get warn() { return rules.antlion.dive+rules.antlion.warn; }
    private site!: Point;
    public override ready() {
        const { attempts } = rules.antlion, near = this.reachFor(rules.antlion.near), far = this.reachFor(rules.antlion.far);
        const p = at(this.target), heading = this.mob.aim(this.target);
        for (let i=0;i<attempts;i++) {
            const q = offset(p,heading+i*turn/attempts,near+this.zone.random()*(far-near));
            if (!this.valid(q)) continue;
            this.site = q;
            return true;
        }
        return false;
    }
    private valid(p: Point) {
        return this.lion.withinLeash(p) && !this.blocked(p,this.funnelRadius) && this.mob.clearPath(this.origin,p);
    }
    protected override begin() { this.lion.dive(); }
    protected override warning(left: number) {
        if (left===rules.antlion.warn) this.circle(this.site,this.funnelRadius,left,"hold");
    }
    protected override strike() {
        if (!this.valid(this.site)) return false;
        this.mob.positionData.x = this.site.x;
        this.mob.positionData.y = this.site.y;
        return false;
    }
    protected override end(cut: boolean) { this.lion.emerge(cut); }
}

class SnowShots extends Move {
    private get ball() { return this.mob as Snowball; }
    public override get moving() { return true; }
    private get count() { return this.ball.isLarge ? rules.snowball.large : rules.snowball.count; }
    public override ready() { return this.ball.isRolling && room(this.target)>=this.count; }
    protected override strike() {
        const spec = rules.snowball, r = this.size("shell");
        const pairs = this.count/2;
        for (const side of [-1,1]) for (let i=0;i<pairs;i++) {
            const a = this.ball.headingAngle+side*Math.PI/2+(2*i-pairs+1)*spec.half;
            this.shoot(a,spec,"snow",this.edge(a,r));
        }
        return false;
    }
}

class Shards extends Move {
    public override get warn() { return rules.icewright.warn; }
    private lines: { from: Point; angle: number; tank: LivingEntity }[] = [];
    private targets = new Map<LivingEntity,number>();
    public override ready() {
        const { count,speed,half } = rules.icewright;
        const tanks = this.zone.targets.filter(t=>this.owner.canReach(t));
        for (const from of this.owner.melted) {
            if (!this.mob.clearPath(this.origin,from)) continue;
            const tank = tanks.filter(t=>this.mob.clearPath(from,at(t))).sort((a,b)=>distance(from,at(a))-distance(from,at(b)))[0];
            if (!tank) continue;
            this.targets.set(tank,(this.targets.get(tank) ?? 0)+count);
            const a = this.mob.lead(tank,speed,this.warn,from);
            for (let i=0;i<count;i++) this.lines.push({from,angle:a+half*(2*i/(count-1)-1),tank});
        }
        if (!this.lines.length) return false;
        this.target = this.lines[0].tank;
        return true;
    }
    public override get warnedTanks() { return [...this.targets.keys()]; }
    protected override begin() {
        this.owner.melted.length = 0;
        for (const {from,angle} of this.lines) this.flight(angle,rules.icewright,from);
    }
    protected override run() {
        for (const [tank,count] of this.targets) if (this.owner.canReach(tank) && room(tank)<count) { this.postpone(aggression.retry); return true; }
        for (const {from,angle,tank} of this.lines) if (this.owner.canReach(tank)) this.shoot(angle,rules.icewright,"icicle",from,"shell",tank);
        return false;
    }
}

/** Successive circles along the velocity recorded when the warning began. */
export abstract class LineOfCircles extends Move {
    protected abstract spec: { count: number; spacing: number; gap: number; radius: number; hit: number; warn: number };
    public override get warn() { return this.spec.warn; }
    protected get count() { return this.spec.count; }
    protected onImpact(_tank: LivingEntity) {}
    private centre = at(this.target);
    private points: (Point | undefined)[] = [];
    private heading = Math.atan2(this.target.velocity.y,this.target.velocity.x);
    protected override begin() {
        if (!this.target.velocity.x && !this.target.velocity.y) this.heading = this.mob.aim(this.target);
        this.announce(0);
    }
    private announce(age: number) {
        const { spacing,gap,radius } = this.spec;
        if (age%gap || age/gap>=this.count) return;
        const p = offset(this.centre,this.heading,spacing*age/gap);
        if (this.blocked(p,0,true) || !this.mob.clearPath(this.origin,p)) return;
        this.points[age/gap] = p;
        this.circle(p,radius);
    }
    protected override warning(left: number) { if (left<this.warn) this.announce(this.warn-left); }
    protected override run(age: number) {
        const { gap,radius,hit } = this.spec, point = this.points[age/gap];
        if (point && this.mob.clearPath(this.origin,point)) this.impact([point],radius,hit,tank=>this.onImpact(tank));
        return age<(this.count-1)*gap;
    }
}

class Pillars extends LineOfCircles {
    protected spec = rules.pillars;
    protected override get elementMove() { return "icewright:pillars"; }
}

class MudBalls extends Lob {
    private struck = new Set<LivingEntity>();
    protected spec = rules.mudling;
    protected kind = "shell" as const;
    protected look = "mud";
    public override ready() {
        const count = this.epic ? this.spec.count : 1;
        for (let i=0;i<count;i++) this.sites.push(offset(at(this.target),this.mob.aim(this.target),(i-(count-1)/2)*this.spec.spacing));
        return super.ready();
    }
    protected land(shot: Mob,p: Point) {
        for (const tank of this.zone.targets.slice()) {
            if (!this.struck.has(tank) && distance(at(tank),p)<=this.spec.radius && this.mob.blow(tank,shot.getShieldThreatBase(),p)) this.struck.add(tank);
        }
        new Mud(this.zone,p,this.spec.radius,this.mob.group,this.mob);
        shot.destroy(false);
    }
}

class Spore extends Move {
    public override get moving() { return true; }
    public override ready() { return room(this.target)>0; }
    protected override strike() {
        const { speed,life,hp,radius,lasts } = rules.sporecap;
        const threat = catalog.sporecap.poison*lasts/SERVER_TPS;
        const a = this.mob.aim(this.target);
        const spore = this.round("shell",this.edge(a,this.size("shell")),a,threat,life,"spore");
        if (!spore) return false;
        spore.setRoundHealth(hp);
        spore.orders = () => {
            if (this.owner.canReach(this.target,spore)) spore.positionData.angle = spore.aim(this.target);
            spore.move(spore.positionData.angle,speed);
        };
        spore.orders();
        spore.onHullHit = () => {
            const actor = this.mob.toCombatActorRef(), amount = spore.getShieldThreatBase()/lasts;
            new Patch(this.zone,"cloud:spore",at(spore),radius,lasts,this.mob,tank=>{
                tank.applyEffect("poison",{amount,durationSec:1/SERVER_TPS,sourceActor:actor,mergeKey:"floatingSpore",renews:true});
                if (groundElementDue(tank, "ground:cloud:spore", this.zone.game.tick)) {
                    applyElementTouch(this.mob, tank, mobAffinity("ground:cloud:spore"), this.zone.game.tick, actor);
                }
            });
            return true;
        };
        return false;
    }
}

export type MoveClass = new (owner: MobMoves,target: LivingEntity)=>Move;
interface Timed {
    move: MoveClass;
    interval: number;
    epic?: boolean;
    range?: number;
    minimum?: number;
    variant?: Mob["variant"];
    target?: (mob: Mob,zone: Fields)=>LivingEntity | undefined;
}
export interface Book {
    secondFrom?: number;
    timed?: Timed[];
    event?: MoveClass;
    volley?: (mob: Mob, index: number, epic: boolean)=>MoveClass | undefined;
    volleyRange?: number;
    overWalls?: boolean;
    death?: MoveClass;
}
const books: Partial<Record<Species,Book>> = {
    square: {timed:[{move:Corners,interval:rules.square.interval}]},
    triangle: {event:FollowUp},
    pentagon: {timed:[{move:Tremor,interval:rules.pentagon.interval}]},
    crasher: {event:Flank},
    hive: {event:Needles},
    thicket: {timed:[{move:Thorns,interval:rules.thicket.interval,range:rules.thicket.range}]},
    marble: {death:Fragments,timed:[{move:Roll,interval:rules.marble.interval,epic:true}]},
    harvester: {timed:[{move:Reap,interval:rules.harvester.interval}]},
    snarevine: {event:Spray}, gunboat: {timed:[{move:Mines,interval:rules.gunboat.interval}]},
    boulder: {event:Pursue}, courier: {event:Oil},
    crasherPack: {timed:[{move:Toss,interval:rules.crasherPack.interval}]},
    charger: {event:FollowUp},
    frostCrystal: {timed:[{move:IceSpikes,interval:rules.frostCrystal.interval}]},
    venomStar: {event:VenomFan},
    sandWyrm: {timed:[{move:Coil,interval:rules.coil.interval,epic:true},{move:Spit,interval:rules.sandWyrm.interval}]},
    sandstorm: {timed:[{move:Sling,interval:rules.sandstorm.interval}]},
    antlion: {event:Relocate},
    snowball: {timed:[{move:SnowShots,interval:rules.snowball.interval}]},
    icewright: {event:Shards,timed:[{move:Pillars,interval:rules.pillars.interval,epic:true}]},
    mudling: {timed:[{move:MudBalls,interval:rules.mudling.interval}]},
    sporecap: {timed:[{move:Spore,interval:rules.sporecap.interval}]},
};

export function makeMoves(mob: Mob,zone: Fields,book = books[mob.kind]) {
    if (!book || mob.kind==="mimic" && !mob.isAutoAimTargetable() || !zone.isSpiral && mob.rarity<aggression.fieldsFrom && mob.game.gamemode==="expedition/fields") return;
    return new MobMoves(mob,zone,book);
}

export class MobMoves {
    public readonly epic: boolean;
    private current?: Move;
    private activeClock?: Timed;
    private clocks: { spec: Timed; due?: number }[];
    private retry = 0;
    private lost = 0;
    private triggered = 0;
    private cooldown = 0;
    private fanNext = false;
    private salvo = 0;
    private delayed?: { due: number; launch: ()=>boolean }[];
    private charge?: number;
    private extraWarnings?: LivingEntity[];
    private blocks?: Point[];
    public get melted() { return this.blocks ??= []; }
    private flanked?: LivingEntity;
    private pending?: { target: LivingEntity; heading: number; retry: number }[];
    constructor(public readonly mob: Mob, public readonly zone: Fields, private book: Book) {
        this.epic = mob.rarity>=(book.secondFrom ?? rules.epic);
        this.clocks = (book.timed ?? []).filter(s=>(!s.epic || this.epic) && (!s.variant || s.variant===mob.variant)).map(spec=>({spec}));
    }
    private get now() { return this.zone.game.tick; }
    public get busy() { return !!this.current; }
    public get charging() { return !!this.current?.charging; }
    public get holds() { return !!this.current?.holds; }
    public get advanced() { return this.epic; }
    public get overWalls() { return !!this.book.overWalls; }
    public flightClear(from: Point,to: Point) {
        return this.overWalls ? !this.zone.domeGrid.between(from,to) : this.mob.clearPath(from,to);
    }
    public roomFor(tank: LivingEntity,count=1) { return room(tank)>=count; }
    public wall(x: number,y: number) { this.current?.wall(x,y); }
    public canReach(tank: LivingEntity, mob = this.mob) {
        return this.zone.targets.includes(tank) && mob.visible(tank,mob.reachFor(aggression.range)) && mob.clearPath(at(mob),at(tank));
    }
    public lostHealth(amount: number) {
        const threshold = this.mob.healthData.maxHealth*rules.hive.loss;
        this.lost += amount;
        if (this.lost<threshold) return;
        const n = Math.floor(this.lost/threshold);
        this.lost -= n*threshold;
        if (this.mob.moveTarget()) this.triggered += n;
    }
    public missed() {
        if (this.now>=this.cooldown && this.mob.canTrigger && this.mob.moveTarget()) this.triggered = 1;
    }
    public melt(p: Point) {
        if (!alive(this.mob) || this.mob.returning) return;
        this.melted.push(p);
        this.triggered = 1;
    }
    public fan() {
        if (!this.fanNext) { this.fanNext = true; return false; }
        if (!this.mob.canTrigger || this.mob.special?.active) return false;
        if (this.now<this.retry) return true;
        const target = this.mob.moveTarget();
        if (!target) return false;
        if (this.start(VenomFan,target)) {
            this.mob.halt();
            this.fanNext = false;
        }
        return true;
    }
    public chargeStarted(heading: number) { this.charge = heading; }
    public cancelCharge() { this.charge = undefined; }
    public charged() {
        if (this.charge===undefined) return;
        const heading = this.charge;
        this.cancelCharge();
        if (this.book.event!==FollowUp || !this.mob.canTrigger || this.mob.held || this.current) return;
        const target = this.mob.moveTarget();
        if (!target) return;
        this.mob.positionData.angle = heading;
        this.start(this.book.event,target);
    }
    public tail(target: LivingEntity, heading: number) {
        if (!this.canReach(target)) return;
        if (room(target)<rules.triangle.count) {
            (this.pending ??= []).push({target,heading,retry:this.now+aggression.retry});
        } else new Tail(this,target).fireBack(heading);
    }
    public spray(target: LivingEntity) {
        if (!this.mob.canTrigger || this.mob.special?.active || !this.canReach(target) || !room(target)) return false;
        this.instant(Spray,target);
        return true;
    }
    public react() {
        const target = this.mob.canTrigger && !this.mob.special?.active && this.mob.moveTarget();
        if (!target || !this.book.event) return false;
        this.instant(this.book.event,target);
        return true;
    }
    /** The original gun decides when to fire. An empty entry keeps its original shot. */
    public volley(tank: LivingEntity) {
        if (!this.book.volley) return;
        const type = this.book.volley(this.mob,this.salvo,this.epic);
        if (type) {
            const target = this.book.volleyRange ? this.mob.visible(tank,this.mob.reachFor(this.book.volleyRange)) && tank :
                this.canReach(tank) ? tank : this.mob.moveTarget();
            if (!target || !this.trigger(type,target)) return "retry";
            this.salvo++;
            return "fired";
        }
        if (room(tank)<(this.mob.kind==="sentry" ? 3 : 1)) return "retry";
        this.salvo++;
    }
    public track(shot: Mob,tank: LivingEntity) {
        if (!alive(shot)) return;
        rounds.set(tank,(rounds.get(tank) ?? 0)+1);
        shot.onRoundEnd = () => {
            const left = rounds.get(tank)!-1;
            if (left) rounds.set(tank,left);
            else rounds.delete(tank);
        };
    }
    public event(tank: LivingEntity,partner?: Mob) {
        return !!this.book.event && this.trigger(this.book.event,tank,partner);
    }
    /** A damage callback can run during collision resolution, before the caster ticks. */
    public requestEvent() {
        if (this.mob.canTrigger && !this.mob.special?.active && !this.current && alive(this.mob)) this.triggered = 1;
    }
    private trigger(type: MoveClass,tank: LivingEntity,partner?: Mob) {
        const sees = (m: Mob)=>m.visible(tank) && this.flightClear(at(m),at(tank));
        if (this.current || !this.mob.canTrigger || this.mob.special?.active || !this.zone.targets.includes(tank) ||
            !(sees(this.mob) || partner && sees(partner)) || !this.start(type,tank)) return false;
        this.advance();
        return true;
    }
    /** Event shots keep their original launch point while waiting for space. */
    public defer(launch: ()=>boolean) {
        if (!launch()) (this.delayed ??= []).push({due:this.now+aggression.retry,launch});
    }
    private instant(Type: MoveClass, target: LivingEntity) {
        const move = new Type(this,target);
        move.start();
        move.step();
    }
    public died() {
        if (this.book.death && !this.mob.returning && !this.mob.special?.active) {
            const tank = this.mob.moveTarget();
            if (tank) this.instant(this.book.death,tank);
        }
        this.cancel();
    }
    public join(move: Move) {
        this.current = move;
        move.start();
    }
    private start(Type: MoveClass, tank: LivingEntity, clock?: Timed) {
        const move = new Type(this,tank);
        if (!move.ready()) return false;
        if (move.warn && !(move instanceof FollowUp)) {
            const [primary,...others] = move.warnedTanks;
            if (!this.mob.startWarning(primary,Infinity,true)) {
                this.retry = this.now+aggression.retry;
                return false;
            }
            for (const other of others) {
                if (!this.mob.claimWarning(other)) {
                    this.releaseWarnings();
                    this.retry = this.now+aggression.retry;
                    return false;
                }
                (this.extraWarnings ??= []).push(other);
            }
        }
        if (Type===Relocate) this.cooldown = this.now+rules.antlion.interval;
        this.activeClock = clock;
        this.join(move);
        return true;
    }
    private releaseWarnings() {
        this.mob.endWarning();
        if (this.extraWarnings) for (const tank of this.extraWarnings) this.mob.freeWarning(tank);
        this.extraWarnings = undefined;
    }
    private finish() {
        if (!this.current) return;
        if (this.current instanceof Flank) this.flanked = this.mob.moveTarget();
        if (this.current instanceof VenomFan) this.mob.reloadVenom();
        if (this.current.warn) this.releaseWarnings();
        const clock = this.clocks.find(c=>c.spec===this.activeClock);
        if (clock) clock.due = this.now+this.mob.pace(clock.spec.interval,true);
        this.current = this.activeClock = undefined;
    }
    public interrupt() {
        this.cancelCharge();
        this.current?.cancel();
        this.finish();
        this.pending = undefined;
        this.delayed = undefined;
        if (this.mob.kind==="cluster") this.triggered = 0;
    }
    public cancel() {
        this.interrupt();
        this.flanked = undefined;
        this.blocks = undefined;
        this.fanNext = false;
        this.triggered = this.retry = 0;
    }
    public reset() {
        this.cancel();
        this.lost = this.cooldown = 0;
        for (const c of this.clocks) c.due = undefined;
    }
    private choose(tick: number) {
        if (tick<this.retry || this.mob.isBusy || !this.mob.canTrigger) return;
        const look = this.mob.looking(tick) || tick===this.retry;
        if (this.book.event===Flank && look && this.mob.group) {
            const tank = this.mob.moveTarget();
            if (!tank) this.flanked = undefined;
            else if (tank!==this.flanked) this.start(Flank,tank);
            return;
        }
        if (this.triggered && this.book.event) {
            const tank = this.mob.moveTarget();
            if (!tank) { this.triggered = 0; this.blocks = undefined; }
            else if (this.start(this.book.event,tank)) this.triggered--;
            else if (this.retry<=tick) { this.triggered = 0; this.blocks = undefined; }
            return;
        }
        if (!this.clocks.some(c=>c.due===undefined ? look : tick>=c.due)) return;
        const tank = this.mob.moveTarget();
        if (!tank) {
            this.retry = tick+aggression.look;
            return;
        }
        for (const clock of this.clocks) {
            const { spec } = clock;
            clock.due ??= tick+this.mob.id%6;
            if (tick<clock.due) continue;
            const target = spec.target ? spec.target(this.mob,this.zone) : spec.range ? this.mob.moveTarget(spec.range,undefined,spec.minimum) : tank;
            if (!target) { clock.due = tick+aggression.look; continue; }
            if (this.start(spec.move,target,spec)) return;
            this.retry = tick+aggression.retry;
        }
    }
    public tick(tick: number) {
        if (!this.current && this.mob.kind==="crasherPack" && this.mob.group?.members[0]!==this.mob) return false;
        if (this.mob.jammed) { this.interrupt(); return false; }
        while (this.delayed?.length && tick>=this.delayed[0].due) this.defer(this.delayed.shift()!.launch);
        while (this.pending?.length && tick>=this.pending[0].retry) {
            const {target,heading} = this.pending.shift()!;
            this.tail(target,heading);
        }
        if (!this.current && (this.clocks.length || this.triggered || this.book.event===Flank)) this.choose(tick);
        return this.advance();
    }
    private advance() {
        const move = this.current;
        if (!move) return false;
        move.step();
        if (!move.active) this.finish();
        return !move.alongside && (move.active || !move.moving);
    }
}
