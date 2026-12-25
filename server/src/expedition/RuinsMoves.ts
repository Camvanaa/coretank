import { EXPEDITION as catalog, type Species } from "../../../shared/src/catalog/expedition";
import { magnetPull } from "../../../shared/src/mobForces";
import { alongLine, livingInCircle } from "../coretank/abilities/area";
import { PhysicsFlags } from "../Const/Enums";
import type LivingEntity from "../Entity/Live";
import type { Mob } from "./Mob";
import type { Barrel, Sucker } from "./RuinsMobs";
import { Lob, Move, room, type Book } from "./MobMoves";
import { Dash, alive, at, distance, offset, type Lane, type Point } from "./SuperSkills";
import { AcidPool, type Mark } from "./Ground";

const { mobMoves: rules, ruins, aggression } = catalog;
const turn = Math.PI*2;
const toward = (a: Point,b: Point)=>Math.atan2(b.y-a.y,b.x-a.x);

/** The first round uses the existing reload clock. Pausing on the projectile limit never skips a round. */
abstract class Burst extends Move {
    protected abstract spec: { count: number; gap: number; speed: number; hit: number };
    protected abstract look: string;
    private next = this.now;
    private fired = 0;
    public override get moving() { return this.mob.kind==="rogueTank"; }
    public override get alongside() { return this.moving; }
    protected heading() { return this.aim(this.spec.speed); }
    public override ready() { return room(this.target)>0; }
    protected override run() {
        if (this.now<this.next) return true;
        if (!this.owner.canReach(this.target)) return false;
        if (!room(this.target)) { this.next = this.now+aggression.retry; return true; }
        this.shoot(this.mob.positionData.angle = this.heading(),this.spec,this.look);
        this.next = this.now+this.spec.gap;
        return ++this.fired<this.spec.count;
    }
}

class Rapid extends Burst { protected spec = rules.sentry; protected look = ""; }
class Machinegun extends Burst {
    protected spec = rules.machinegun;
    protected look = "machinegun";
    protected override heading() { return super.heading()+(2*this.zone.random()-1)*this.spec.half; }
}
class Hunter extends Burst {
    protected spec = rules.hunter;
    protected look = "hunter";
    private angle = this.aim(this.spec.speed);
    protected override heading() { return this.angle; }
}

abstract class Cannon extends Move {
    protected abstract spec: { speed: number; hit: number; radius: number };
    protected abstract look: string;
    protected angle = 0;
    public override ready() { return room(this.target)>0; }
    protected lock() {
        const { speed,radius } = this.spec;
        this.mob.positionData.angle = this.angle;
        this.mark(`dash:${2*radius}`,this.origin,this.mob.reach(speed*rules.life,radius,this.origin,this.angle),this.angle,-this.age);
    }
    protected override run() {
        if (!room(this.target)) { this.postpone(aggression.retry); return true; }
        const { speed,hit,radius } = this.spec;
        const shot = this.round("shell",this.origin,this.angle,hit,rules.life,this.look,this.target,radius);
        if (shot) this.fly(shot,this.angle,speed,speed*rules.life);
        return false;
    }
}

class Heavy extends Cannon {
    protected spec = rules.heavy;
    protected look = "heavy";
    private line!: Mark;
    public override get warn() { return this.spec.follow+this.spec.fixed; }
    protected override begin() { this.line = this.mark("follow",this.origin,0,0,this.spec.follow); }
    protected override warning(left: number) {
        if (left<this.spec.fixed) return;
        this.angle = this.mob.positionData.angle = this.mob.lead(this.target,this.spec.speed,left,this.origin);
        if (left===this.spec.fixed) return this.lock();
        this.line.positionData.angle = this.angle;
        this.line.physicsData.size = this.mob.reach(this.spec.speed*rules.life,this.spec.radius,this.origin,this.angle);
    }
}

class Destroyer extends Cannon {
    protected spec = rules.destroyer;
    protected look = "destroyer";
    public override get warn() { return this.spec.warn; }
    protected override begin() { this.angle = this.aim(this.spec.speed); this.lock(); }
}

class Frost extends Move {
    public override ready() { return room(this.target)>=rules.frost.count; }
    protected override strike() {
        const spec = rules.frost, a = this.aim(spec.speed);
        for (let i=0;i<spec.count;i++) {
            const shot = this.shoot(a+spec.half*(i-1),spec,"frost");
            if (shot) shot.onHullHit = tank=>{
                if (!tank.isPhased()) tank.applyEffect("slow",{amount:spec.slow,durationSec:spec.seconds,sourceKey:"rogueFrost"});
            };
        }
        return false;
    }
}

/** Each landing can be shot down separately. The payload follows any partial shield absorption. */
abstract class Bombs extends Lob {
    protected land(shot: Mob,p: Point) {
        this.impact([p],this.spec.radius,shot.getShieldThreatBase()/catalog.damage[this.mob.rarity]);
        shot.destroy(false);
    }
}
class Mortar extends Bombs {
    protected kind = "shell" as const;
    protected look = "mortar";
    protected spec = rules.mortar;
    public override ready() { this.sites = [at(this.target)]; return super.ready(); }
}
class Vertical extends Bombs {
    protected kind = "missile" as const;
    protected look = "vertical";
    protected spec = rules.vertical;
    public override ready() {
        const v = this.target.velocity, a = v.x || v.y ? Math.atan2(v.y,v.x) : this.mob.aim(this.target);
        for (let i=0;i<this.spec.count;i++) this.sites.push(offset(at(this.target),a,(i-1)*this.spec.spacing));
        return super.ready();
    }
}

class SplitRocket extends Move {
    public override ready() { return room(this.target)>0; }
    protected override strike() {
        const spec = rules.rocketNest, angle = this.aim(spec.speed), since = this.now;
        const missile = this.round("missile",this.origin,angle,catalog.species.missile.damage,ruins.life,"big");
        if (!missile) return false;
        missile.healthData.health = missile.healthData.maxHealth *= spec.hp;
        let split = since+spec.split;
        missile.orders = ()=>{
            if (!alive(missile)) return;
            if (this.now>=split) {
                // The parent frees its own slot before the four children are counted.
                if (room(this.target)+1>=spec.count) {
                    const p = at(missile), heading = missile.positionData.angle;
                    missile.destroy(false);
                    for (let i=0;i<spec.count;i++) {
                        const a = heading+spec.half*(2*i/(spec.count-1)-1);
                        const child = this.round("missile",p,a,spec.hit,rules.life,"split");
                        if (child) this.fly(child,a,spec.speed,spec.speed*rules.life);
                    }
                    return;
                }
                split = this.now+aggression.retry;
            }
            if (this.zone.targets.includes(this.target) && missile.visible(this.target,ruins.range)) {
                const delta = missile.aim(this.target)-missile.positionData.angle;
                missile.positionData.angle += Math.max(-ruins.turn,Math.min(ruins.turn,Math.atan2(Math.sin(delta),Math.cos(delta))));
            }
            missile.move(missile.positionData.angle,spec.speed);
        };
        missile.move(angle,spec.speed);
        return false;
    }
}

class ThrowShield extends Move {
    public override get warn() { return rules.shieldBearer.warn; }
    private path!: Lane;
    private thrown = false;
    private caught = false;
    private dash?: Dash;
    private dashAt = Infinity;
    private retry = 0;
    public override get moving() { return !!this.dash; }
    public override get charging() { return this.moving; }
    public override ready() { return !this.mob.thrownShield && !this.mob.special?.shieldDown && room(this.target)>0; }
    protected override begin() {
        const { length,width } = rules.shieldBearer;
        this.path = this.lane(this.origin,this.mob.positionData.angle = this.mob.aim(this.target),length,width);
    }
    private throwDisc() {
        const { speed,hit,width } = rules.shieldBearer, { from,angle,length } = this.path;
        if (!length) return false;
        const shield = this.round("shell",from,angle,hit,2*Math.ceil(length/speed)+2,"shield",this.target,width/2);
        if (!shield) return false;
        this.thrown = true;
        this.mob.thrownShield = shield;
        this.mob.nameData.name += ":lowered";
        // The disc has no projectile contacts; it sweeps the marked strip once in each direction.
        shield.orbiting = shield.hasCustomCollision = true;
        shield.damageReduction = 0;
        const release = shield.onRoundEnd!;
        shield.onRoundEnd = ()=>{
            release();
            this.mob.thrownShield = undefined;
            this.mob.nameData.name = this.mob.nameData.name.replace(/:lowered$/,"");
        };
        let left = length, back = false;
        const struck = new Set<LivingEntity>();
        const since = this.now;
        shield.orders = ()=>{
            if (!alive(this.mob)) return shield.destroy(false);
            if (this.now===since) return;
            const p = at(shield), a = back ? angle+Math.PI : angle;
            const step = shield.reach(Math.min(speed,left),width/2,p,a), q = offset(p,a,step);
            shield.positionData.x = q.x; shield.positionData.y = q.y;
            for (const tank of this.zone.targets.slice()) {
                const t = at(tank);
                if (!struck.has(tank) && alongLine(p.x,p.y,q.x,q.y,t.x,t.y).away<=width/2 && this.hit(tank,hit,p)) struck.add(tank);
            }
            left -= step;
            if (left>1e-6 && step>=speed) return;
            if (!back && distance(from,q)>0) {
                back = true; left = distance(from,q); struck.clear();
            } else {
                this.caught = left<1e-6 && back;
                shield.destroy(false);
            }
        };
        return true;
    }
    protected override run() {
        if (!this.thrown) {
            if (this.full(1)) return true;
            return this.throwDisc();
        }
        if (this.mob.thrownShield) return true;
        if (!this.epic || !this.caught || this.mob.held) return false;
        const { length,speed,hit,warn } = rules.bash;
        if (this.dashAt===Infinity) {
            if (this.now<this.retry) return true;
            const tank = this.mob.moveTarget();
            if (!tank) return false;
            if (!this.mob.startWarning(tank,Infinity,true)) {
                this.mob.endWarning();
                this.retry = this.now+aggression.retry;
                return true;
            }
            this.target = tank;
            const ticks = this.mob.dodgeTicks(tank,warn);
            this.dashAt = this.now+ticks;
            this.path = this.lane(this.origin,this.mob.positionData.angle = this.mob.aim(tank),length,2*this.mob.physicsData.size,ticks,"dash");
        }
        if (this.now<this.dashAt) return true;
        this.dash ??= new Dash(this.mob,this.zone,this.path);
        return this.dash.step(speed,(tank,p)=>this.hit(tank,hit,p));
    }
    public override wall() { if (this.dash) this.cancel(); }
    protected override end() { this.dash?.stop(); }
}

interface Wing {
    unit: Mob;
    angle: number;
    next: number;
    due?: number;
    mark?: Mark;
    line?: Lane;
    dash?: Dash;
    recalled?: boolean;
}

/** One warning slot for the whole formation. The Super's bombing columns have their own orders. */
class Sortie extends Move {
    private wings: Wing[] = [];
    private startTick = this.now;
    private next = 0;
    public override get warn() { return rules.carrier.warn; }
    public override get moving() { return true; }
    public override get alongside() { return true; }
    public override ready() { return room(this.target)>=ruins.drones; }
    protected override begin() {
        const { orbit } = rules.carrier;
        for (let i=0;i<ruins.drones;i++) {
            const angle = this.mob.aim(this.target)+(this.epic ? Math.PI/2 : 0)+turn*i/ruins.drones;
            const r = this.size("drone"), p = offset(this.origin,angle,this.mob.reach(orbit,r,this.origin,angle));
            if (this.blocked(p,r,true)) continue;
            const unit = this.zone.spawnMob("drone",this.mob.rarity,p.x,p.y);
            this.mob.adopt(unit);
            this.owner.track(unit,this.target);
            unit.physicsData.flags |= PhysicsFlags.noOwnTeamCollision;
            unit.sweep(true);
            unit.orders = ()=>{};
            unit.lasts(catalog.swarm.lifetime);
            const wing: Wing = {unit,angle,next:this.now};
            this.wings.push(wing);
            const release = unit.onRoundEnd!;
            unit.onRoundEnd = ()=>{
                release();
                if (wing.mark?.hash) wing.mark.destroy(false);
                wing.recalled = true;
                if (this.active && this.wings.every(w=>w.recalled)) this.owner.interrupt();
            };
        }
    }
    private warnDive(wing: Wing) {
        const { unit } = wing, p = at(unit), a = unit.aim(this.target), r = unit.physicsData.size;
        const length = unit.reach(rules.carrier.length,r,p,a);
        if (!length || !unit.clearPath(p,at(this.target))) return;
        wing.mark = this.mark(`dash:${2*r}`,p,length,a,this.warn);
        wing.line = {from:p,angle:a,length,width:2*r};
        wing.due = this.now+this.warn;
        unit.positionData.angle = a;
        unit.halt();
    }
    private orbit(wing: Wing,age: number) {
        const { unit } = wing, spec = rules.carrier, a = wing.angle+age*spec.turn;
        const p = offset(this.origin,a,this.mob.reach(spec.orbit,unit.physicsData.size,this.origin,a)), from = at(unit);
        const d = distance(from,p), angle = toward(from,p);
        if (d>spec.dive || !unit.clearPath(from,p)) {
            unit.move(angle,spec.dive,d);
            return;
        }
        unit.halt();
        unit.positionData.x = p.x; unit.positionData.y = p.y;
        unit.positionData.angle = this.mob.lead(this.target,spec.speed,0,p);
        if (this.now<wing.next || !unit.visible(this.target) || !unit.clearPath(p,at(this.target))) return;
        if (!room(this.target)) { wing.next = this.now+aggression.retry; return; }
        this.shoot(unit.positionData.angle,spec,"",p);
        wing.next = this.now+spec.every;
    }
    private flyWings() {
        const age = this.now-this.startTick, spec = rules.carrier;
        for (const wing of this.wings) {
            const { unit,line,due,mark } = wing;
            if (!alive(unit)) { if (mark?.hash) mark.destroy(false); continue; }
            if (wing.recalled) continue;
            if (!line || due===undefined) {
                if (age>=ruins.recall) this.recall(wing);
                else this.orbit(wing,age);
                continue;
            }
            if (this.now<due) { unit.halt(); continue; }
            wing.dash ??= new Dash(unit,this.zone,line);
            if (!wing.dash.step(spec.dive,(tank,p)=>this.hit(tank,spec.ram,p)) || this.now-due>Math.ceil(spec.length/spec.dive)) {
                this.recall(wing);
            }
        }
        if (age>=this.next && age+this.warn<=ruins.recall && this.owner.canReach(this.target)) {
            this.next = age+spec.gap;
            const ready = this.wings.filter(w=>alive(w.unit) && !w.line && !w.recalled);
            const first = ready[0];
            if (first) {
                this.warnDive(first);
                const opposite = this.epic && ready.find(w=>Math.cos(w.angle-first.angle)<-.999);
                if (opposite) this.warnDive(opposite);
            }
        }
    }
    protected override warning() { this.flyWings(); }
    protected override run() {
        this.flyWings();
        return this.wings.some(w=>!w.recalled && alive(w.unit));
    }
    private recall(wing: Wing) {
        wing.recalled = true;
        this.mob.recallDrones([wing.unit]);
    }
    protected override end() {
        for (const wing of this.wings) if (!wing.recalled && alive(wing.unit)) this.recall(wing);
    }
}

class DisguisedGun extends Move {
    private angles: number[] = [];
    public override get warn() { return rules.mimic.warn; }
    protected override begin() {
        const spec = rules.mimic, angle = this.mob.positionData.angle = this.aim(spec.speed);
        for (let i=0;i<spec.count;i++) {
            const a = angle+(i-1)*spec.half;
            this.angles.push(a);
            this.flight(a,spec);
        }
    }
    protected override run() {
        if (this.full(this.angles.length)) return true;
        for (const a of this.angles) this.shoot(a,rules.mimic,this.mob.weapon);
        return false;
    }
}

/** A radial event keeps its launch site if other moves already occupy all the slots. */
abstract class Ring extends Move {
    protected abstract spec: { count: number; speed: number; hit: number; life?: number };
    protected abstract look: string;
    protected scatter(partial = false) {
        const p = this.origin, { count } = this.spec;
        this.owner.defer(()=>{
            if (!partial && (!alive(this.target) || !this.zone.targets.includes(this.target))) return true;
            if (!partial && room(this.target)<count) return false;
            for (let i=0;i<count && room(this.target);i++) this.shoot(turn*i/count,this.spec,this.look,p);
            return true;
        });
    }
    protected override strike() { this.scatter(); return false; }
}
class Landing extends Ring { protected spec = rules.landing; protected look = ""; }
export class Rubble extends Ring {
    protected spec = rules.rubble;
    protected look = "stone";
    public release() { this.scatter(); }
}
class Shrapnel extends Ring {
    protected spec = rules.barrel;
    protected look = "scrap";
    protected override strike() { if (this.epic) this.scatter(true); return false; }
}

class Lightning extends Move {
    public override get warn() { return rules.pylon.warn; }
    public override get alongside() { return true; }
    private points: Point[] = [];
    private get count() { return this.epic ? rules.pylon.count : 1; }
    public override step() {
        const other = this.mob.otherPylon;
        if (!other || !alive(other) || other.jammed || !this.mob.clearPath(this.origin,at(other))) return this.cancel();
        super.step();
    }
    protected override warning(left: number) {
        const { gap,radius } = rules.pylon, index = (this.warn-left)/gap;
        if (!Number.isInteger(index) || index>=this.count || this.target.isPhased() || !this.clear(at(this.target))) return;
        this.circle(this.points[index] = at(this.target),radius);
    }
    protected override run(age: number) {
        const { gap,radius,hit } = rules.pylon, p = this.points[age/gap];
        if (p && this.clear(p)) this.impact([p],radius,hit);
        return age<(this.count-1)*gap;
    }
    private clear(p: Point) { return this.mob.clearPath(this.origin,p) || this.mob.clearPath(at(this.mob.otherPylon!),p); }
}

class RollBarrel extends Move {
    public override get warn() { return rules.barrel.warn; }
    private angle = this.mob.aim(this.target);
    private rolling = false;
    private stopped = false;
    public override get moving() { return this.rolling; }
    public override wall() { if (this.rolling) this.stopped = true; }
    protected override begin() {
        this.mob.nameData.name += ":wobble";
        this.mob.positionData.angle = this.angle;
        this.mark("ring",this.origin,this.mob.physicsData.size,0,this.warn);
    }
    protected override strike() {
        this.rolling = true;
        this.mob.nameData.name = this.mob.nameData.name.replace(/:wobble$/,":roll");
        return true;
    }
    protected override run(age: number) {
        if (this.stopped || this.mob.held || age>=rules.barrel.ticks) return false;
        this.mob.move(this.angle,rules.barrel.roll);
        return true;
    }
    protected override end() {
        this.mob.halt();
        this.mob.nameData.name = this.mob.nameData.name.replace(/:(wobble|roll)$/,"");
        if (this.rolling && alive(this.mob)) (this.mob as Barrel).stopped();
    }
}

class Storm extends Ring {
    protected spec = rules.scrap;
    protected look = "scrap";
    public override get warn() {
        const { warn,radius,pull } = rules.magnet;
        return Math.max(warn,Math.floor((radius-this.mob.physicsData.size)/(rules.dodgeSpeed*(1-pull)))+1);
    }
    protected override begin() {
        this.mob.nameData.name += ":storm";
        this.circle(this.origin,rules.magnet.radius);
    }
    protected override warning() {
        const p = this.origin;
        for (const tank of this.zone.targets) {
            if (tank.isPhased()) continue;
            const push = magnetPull(tank.positionData.x-p.x,tank.positionData.y-p.y);
            if (push) this.zone.push(tank,push);
        }
    }
    protected override strike() {
        this.impact([this.origin],rules.magnet.radius,rules.magnet.hit);
        if (this.epic) this.scatter();
        return false;
    }
    protected override end() { this.mob.nameData.name = this.mob.nameData.name.replace(/:storm$/,""); }
}

class Reinforce extends Move {
    public override get moving() { return true; }
    protected override strike() {
        const { range,count,extra,share,strong } = rules.repairer, p = this.origin;
        const near = livingInCircle(this.zone.game,p.x,p.y,range,unit=>unit!==this.mob && !unit.isProjectile() &&
            "grantShield" in unit && alive(unit) && unit.isAutoAimTargetable()) as Mob[];
        const ratio = (m: Mob)=>m.healthData.health/m.healthData.maxHealth;
        const patients = near.filter(m=>m.countsAsKill() && !m.isBoss && m.rarity!==7 && distance(p,at(m))<=range && this.mob.clearPath(p,at(m)));
        patients.sort((a,b)=>ratio(a)-ratio(b) || a.id-b.id);
        for (const m of patients.slice(0,this.epic ? extra : count)) m.grantShield(this.epic ? strong : share);
        return false;
    }
}

class Sparks extends Move {
    public override get warn() { return rules.sparks.warn; }
    private angle = this.mob.aim(this.target);
    protected override begin() {
        const { half,length } = rules.sparks;
        this.mob.positionData.angle = this.angle;
        for (const a of [this.angle-half,this.angle,this.angle+half]) this.lane(this.origin,a,length,4);
    }
    protected override run(age: number) {
        const { every,half,length,lasts,hit } = rules.sparks;
        if (!age) this.mob.nameData.name += ":weld";
        if (age%every===0) for (const tank of this.zone.targets.slice()) {
            if (distance(this.origin,at(tank))<=length && Math.cos(this.mob.aim(tank)-this.angle)>=Math.cos(half)) this.hit(tank,hit);
        }
        return age+1<lasts;
    }
    protected override end() { this.mob.nameData.name = this.mob.nameData.name.replace(/:weld$/,""); }
}

class Emerge extends Move {
    private point = at(this.target);
    // Let the original state machine trigger cracks and start the rest on the very tick it surfaces.
    public override get alongside() { return !this.active; }
    public override get warn() { return this.mob.dodgeTicks(this.target,rules.burrower.warn); }
    public override ready() { return !this.blocked(this.point,this.mob.physicsData.size); }
    protected override begin() { this.circle(this.point,rules.burrower.radius); }
    protected override strike() {
        if (this.blocked(this.point,this.mob.physicsData.size) || !this.mob.clearPath(this.origin,this.point)) return false;
        this.mob.positionData.x = this.point.x;
        this.mob.positionData.y = this.point.y;
        this.impact([this.point],rules.burrower.radius,rules.burrower.hit);
        new Rubble(this.owner,this.target).release();
        return false;
    }
}

class Acid extends Bombs {
    protected kind = "shell" as const;
    protected look = "acid";
    protected spec = rules.sucker;
    public override ready() {
        if (!(this.mob as Sucker).canSpit) return false;
        const count = this.epic ? this.spec.count : 1;
        for (let i=0;i<count;i++) this.sites.push(offset(at(this.target),this.mob.aim(this.target),(i-(count-1)/2)*this.spec.spacing));
        return super.ready();
    }
    protected override land(shot: Mob,p: Point) {
        super.land(shot,p);
        new AcidPool(this.zone,p,this.mob);
    }
}

const guns = { machinegun:Machinegun, hunter:Hunter, destroyer:Destroyer, mortar:Mortar, frost:Frost };
export const ruinsMoves: Partial<Record<Species,Book>> = {
    sentry: {volley:(_,i,epic)=>[undefined,Rapid,Heavy][i%(epic ? 3 : 2)]},
    shieldBearer: {timed:[{move:ThrowShield,interval:rules.shieldBearer.interval,range:rules.shieldBearer.range}]},
    rogueTank: {volley:m=>m.weapon && m.weapon in guns ? guns[m.weapon as keyof typeof guns] : undefined},
    rocketNest: {volley:(_,i)=>(i+1)%rules.rocketNest.every===0 ? SplitRocket : undefined,
        timed:[{move:Vertical,interval:rules.vertical.interval,epic:true}]},
    carrier: {volley:()=>Sortie},
    mimic: {event:Landing,timed:[{move:DisguisedGun,interval:rules.mimic.interval}]},
    pylon: {event:Lightning},
    barrel: {event:RollBarrel,death:Shrapnel},
    magnet: {timed:[{move:Storm,interval:rules.magnet.interval}]},
    repairer: {timed:[{move:Reinforce,interval:rules.repairer.interval},{move:Sparks,interval:rules.sparks.interval,range:rules.sparks.range}]},
    burrower: {event:Emerge},
    sucker: {timed:[{move:Acid,interval:rules.sucker.interval,range:rules.sucker.far,minimum:rules.sucker.near}]},
};
