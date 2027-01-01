import { EXPEDITION as catalog, type Species } from "../../../shared/src/catalog/expedition";
import { magnetPull } from "../../../shared/src/mobForces";
import { alongLine, livingInCircle } from "../coretank/abilities/area";
import { hasActiveDendroCores, triggerDendroCoresInSector } from "../coretank/elementCombat";
import { PhysicsFlags } from "../Const/Enums";
import type LivingEntity from "../Entity/Live";
import type { Mob } from "./Mob";
import type { Barrel, Sucker } from "./RuinsMobs";
import { Bombs, Burst, Move, Ring, type Book } from "./MobMoves";
import { Dash, alive, at, distance, offset, type Lane, type Point } from "./SuperSkills";
import { AcidPool, type Mark } from "./Ground";

const { mobMoves: rules, ruins, aggression } = catalog;
const turn = Math.PI*2;
const toward = (a: Point,b: Point)=>Math.atan2(b.y-a.y,b.x-a.x);

type ScaledShot = { speed: number; life: number; hit: number; range: number };

abstract class RangedBurst extends Burst {
    private scaled?: ScaledShot;
    protected payload() { return this.scaled ??= this.rangedShot(this.spec, aggression.range); }
    protected override heading() { return this.aim(this.payload().speed); }
    protected override releaseShot() {
        const a = this.mob.positionData.angle = this.heading();
        this.shoot(a, this.payload(), this.look, this.edge(a, this.size("shell")));
    }
}

class Rapid extends RangedBurst { protected spec = rules.sentry; protected look = ""; }
class Machinegun extends RangedBurst {
    protected spec = rules.machinegun;
    protected look = "machinegun";
    protected override heading() { return super.heading()+(2*this.zone.random()-1)*this.spec.half; }
}
class Hunter extends RangedBurst {
    protected spec = rules.hunter;
    protected look = "hunter";
    private angle?: number;
    protected override heading() { return this.angle ??= super.heading(); }
}

abstract class Cannon extends Move {
    protected abstract spec: { speed: number; life: number; hit: number; radius: number };
    protected abstract look: string;
    protected angle = 0;
    private scaled?: ScaledShot;
    protected payload() { return this.scaled ??= this.rangedShot(this.spec, aggression.range); }
    protected lock() {
        const { range } = this.payload(), { radius } = this.spec, from = this.edge(this.angle,radius);
        this.mob.positionData.angle = this.angle;
        this.mark(`shot:${2*radius}:full`,from,this.mob.reach(range,radius,from,this.angle),this.angle,-this.age);
    }
    protected override run() {
        const { speed,life,hit,range } = this.payload(), { radius } = this.spec, from = this.edge(this.angle,radius);
        const shot = this.round("shell",from,this.angle,hit,life,this.look,radius);
        if (shot) this.fly(shot,this.angle,speed,range);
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
        const { speed,range } = this.payload();
        this.angle = this.mob.positionData.angle = this.mob.lead(this.target,speed,left,this.origin);
        if (left===this.spec.fixed) return this.lock();
        const from = this.edge(this.angle,this.spec.radius);
        this.line.positionData.x = from.x;
        this.line.positionData.y = from.y;
        this.line.positionData.angle = this.angle;
        this.line.physicsData.size = this.mob.reach(range,this.spec.radius,from,this.angle);
    }
}

class Destroyer extends Cannon {
    protected spec = rules.destroyer;
    protected look = "destroyer";
    public override get warn() { return this.spec.warn; }
    protected override begin() { this.angle = this.aim(this.payload().speed); this.lock(); }
}

class Frost extends Move {
    protected override strike() {
        const spec = rules.frost, shot = this.rangedShot(spec, aggression.range), a = this.aim(shot.speed);
        for (let i=0;i<spec.count;i++) {
            const angle = a+spec.half*(i-1), round = this.shoot(angle,shot,"frost",this.edge(angle,this.size("shell")));
            if (round) round.onHullHit = tank=>{
                if (!tank.isPhased()) tank.applyEffect("slow",{amount:spec.slow,durationSec:spec.seconds,sourceKey:"rogueFrost"});
            };
        }
        return false;
    }
}

class Mortar extends Bombs {
    protected kind = "shell" as const;
    protected look = "mortar";
    protected spec = rules.mortar;
    protected override get baseRange() { return aggression.range; }
    public override ready() { this.sites = [at(this.target)]; return super.ready(); }
}
class Vertical extends Bombs {
    protected kind = "missile" as const;
    protected look = "vertical";
    protected spec = rules.vertical;
    protected override get baseRange() { return aggression.range; }
    public override ready() {
        const v = this.target.velocity, a = v.x || v.y ? Math.atan2(v.y,v.x) : this.mob.aim(this.target);
        for (let i=0;i<this.spec.count;i++) this.sites.push(offset(at(this.target),a,(i-1)*this.spec.spacing));
        return super.ready();
    }
}

class SplitRocket extends Move {
    protected override strike() {
        const spec = rules.rocketNest, speed = spec.speed * this.mob.shotSpeedScale;
        const totalLife = this.mob.shotLife(aggression.range, speed, spec.split + spec.life);
        const splitTicks = Math.round(spec.split * totalLife / (spec.split + spec.life));
        const childLife = totalLife - splitTicks;
        const parentLife = Math.max(ruins.missileLife, splitTicks + 24);
        const angle = this.aim(speed), since = this.now, sight = this.mob.sightRange(ruins.range);
        const missile = this.round("missile",this.edge(angle,this.size("missile")),angle,catalog.species.missile.damage,parentLife,"big");
        if (!missile) return false;
        missile.scaleRoundHealth(spec.hp);
        const split = since+splitTicks;
        missile.orders = ()=>{
            if (!alive(missile)) return;
            if (this.now>=split) {
                const p = at(missile), heading = missile.positionData.angle;
                missile.destroy(false);
                for (let i=0;i<spec.count;i++) {
                    const a = heading+spec.half*(2*i/(spec.count-1)-1);
                    const child = this.round("missile",p,a,spec.hit,childLife,"split");
                    if (child) this.fly(child,a,speed,speed*childLife);
                }
                return;
            }
            if (this.zone.targets.includes(this.target) && missile.visible(this.target,sight)) {
                const delta = missile.aim(this.target)-missile.positionData.angle;
                missile.positionData.angle += Math.max(-ruins.turn,Math.min(ruins.turn,Math.atan2(Math.sin(delta),Math.cos(delta))));
            }
            missile.move(missile.positionData.angle,speed);
        };
        missile.move(angle,speed);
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
    public override ready() { return !this.mob.thrownShield && !this.mob.special?.shieldDown; }
    protected override begin() {
        const { width } = rules.shieldBearer, length = this.mob.attackRange(rules.shieldBearer.length);
        this.path = this.lane(this.origin,this.mob.positionData.angle = this.mob.aim(this.target),length,width);
    }
    private throwDisc() {
        const { hit,width } = rules.shieldBearer, speed = rules.shieldBearer.speed * this.mob.shotSpeedScale, { from,angle,length } = this.path;
        if (!length) return false;
        const shield = this.round("shell",from,angle,hit,2*Math.ceil(length/speed)+2,"shield",width/2);
        if (!shield) return false;
        this.thrown = true;
        this.mob.thrownShield = shield;
        this.mob.nameData.name += ":lowered";
        // The disc has no projectile contacts; it sweeps the marked strip once in each direction.
        shield.orbiting = shield.hasCustomCollision = true;
        shield.damageReduction = 0;
        shield.onRoundEnd = ()=>{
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
            if (this.lost()) return true;
            return this.throwDisc();
        }
        if (this.mob.thrownShield) return true;
        if (!this.epic || !this.caught || this.mob.held) return false;
        const { length,speed,hit,warn } = rules.bash;
        if (this.dashAt===Infinity) {
            if (this.now<this.retry) return true;
            const tank = this.mob.moveTarget(aggression.range);
            if (!tank) return false;
            if (!this.mob.startWarning(tank,Infinity,true)) {
                this.mob.endWarning();
                this.retry = this.now+aggression.retry;
                return true;
            }
            this.target = tank;
            const ticks = this.mob.dodgeTicks(tank,warn);
            this.dashAt = this.now+ticks;
            this.path = this.lane(this.origin,this.mob.positionData.angle = this.mob.aim(tank),this.mob.chargeRange(length),2*this.mob.physicsData.size,ticks,"dash");
        }
        if (this.now<this.dashAt) return true;
        this.dash ??= new Dash(this.mob,this.zone,this.path);
        return this.dash.step(speed,(tank,p)=>this.hit(tank,hit,p,"bash"));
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
    private shot: ScaledShot = (() => {
        const base = this.rangedShot(rules.carrier, aggression.range);
        if (this.mob.shotSpeedScale <= 1) return base;
        const life = Math.max(base.life, Math.ceil(this.mob.sightRange() / base.speed));
        return { ...base, life, range: base.speed * life };
    })();
    private wings: Wing[] = [];
    private startTick = this.now;
    private next = 0;
    public override get warn() { return rules.carrier.warn; }
    public override get moving() { return true; }
    public override get alongside() { return true; }
    protected override begin() {
        const orbit = this.reachFor(rules.carrier.orbit);
        for (let i=0;i<ruins.drones;i++) {
            const angle = this.mob.aim(this.target)+(this.epic ? Math.PI/2 : 0)+turn*i/ruins.drones;
            const r = this.size("drone"), p = offset(this.origin,angle,this.mob.reach(orbit,r,this.origin,angle));
            if (this.blocked(p,r,true)) continue;
            const unit = this.zone.spawnMob("drone",this.mob.rarity,p.x,p.y);
            this.mob.adopt(unit);
            unit.physicsData.flags |= PhysicsFlags.noOwnTeamCollision;
            unit.sweep(true);
            unit.orders = ()=>{};
            unit.lasts(catalog.swarm.lifetime);
            const wing: Wing = {unit,angle,next:this.now};
            this.wings.push(wing);
            unit.onRoundEnd = ()=>{
                if (wing.mark?.hash) wing.mark.destroy(false);
                wing.recalled = true;
                if (this.active && this.wings.every(w=>w.recalled)) this.owner.interrupt();
            };
        }
    }
    private warnDive(wing: Wing) {
        const { unit } = wing, p = at(unit), a = unit.aim(this.target), r = unit.physicsData.size;
        const dive = this.mob.chargeRange(rules.carrier.length);
        if (distance(p,at(this.target))>Math.max(dive,this.reachFor(aggression.range))) return;
        const length = unit.reach(dive,r,p,a);
        if (!length || !unit.clearPath(p,at(this.target))) return;
        wing.mark = this.mark(`dash:${2*r}`,p,length,a,this.warn);
        wing.line = {from:p,angle:a,length,width:2*r};
        wing.due = this.now+this.warn;
        unit.positionData.angle = a;
        unit.halt();
    }
    private orbit(wing: Wing,age: number) {
        const { unit } = wing, spec = rules.carrier, a = wing.angle+age*spec.turn, orbit = this.reachFor(spec.orbit);
        const p = offset(this.origin,a,this.mob.reach(orbit,unit.physicsData.size,this.origin,a)), from = at(unit);
        const d = distance(from,p), angle = toward(from,p);
        if (d>spec.dive || !unit.clearPath(from,p)) {
            unit.move(angle,spec.dive,d);
            return;
        }
        unit.halt();
        unit.positionData.x = p.x; unit.positionData.y = p.y;
        unit.positionData.angle = this.mob.lead(this.target,this.shot.speed,0,p);
        if (this.now<wing.next || !unit.visible(this.target) || !unit.clearPath(p,at(this.target))) return;
        this.shoot(unit.positionData.angle,this.shot,"",p);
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
            if (!wing.dash.step(spec.dive,(tank,p)=>this.hit(tank,spec.ram,p)) || this.now-due>Math.ceil(line.length/spec.dive)) {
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
    private shot = this.rangedShot(rules.mimic, aggression.range);
    private angles: number[] = [];
    public override get warn() { return rules.mimic.warn; }
    protected override begin() {
        const spec = rules.mimic, angle = this.mob.positionData.angle = this.aim(this.shot.speed), r = this.size("shell");
        for (let i=0;i<spec.count;i++) {
            const a = angle+(i-1)*spec.half;
            this.angles.push(a);
            this.flight(a,this.shot,this.edge(a,r));
        }
    }
    protected override run() {
        if (this.lost()) return true;
        const r = this.size("shell");
        for (const a of this.angles) this.shoot(a,this.shot,this.mob.weapon,this.edge(a,r));
        return false;
    }
}

class Landing extends Ring { protected spec = rules.landing; protected look = ""; }
export class Rubble extends Ring {
    protected override get elementMove() { return "rubble"; }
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
    private get radius() { return this.reachFor(rules.magnet.radius); }
    public override get warn() {
        const { warn,pull } = rules.magnet;
        return Math.max(warn,Math.floor((this.radius-this.mob.physicsData.size)/(rules.dodgeSpeed*(1-pull)))+1);
    }
    protected override begin() {
        this.mob.nameData.name += ":storm";
        this.circle(this.origin,this.radius);
    }
    protected override warning() {
        const p = this.origin, size = this.mob.physicsData.size;
        for (const tank of this.zone.targets) {
            if (tank.isPhased()) continue;
            const push = magnetPull(tank.positionData.x-p.x,tank.positionData.y-p.y,size);
            if (push) this.zone.push(tank,push);
        }
    }
    protected override strike() {
        this.impact([this.origin],this.radius,rules.magnet.hit);
        if (this.epic) this.scatter();
        return false;
    }
    protected override end() { this.mob.nameData.name = this.mob.nameData.name.replace(/:storm$/,""); }
}

class Reinforce extends Move {
    public override get moving() { return true; }
    protected override strike() {
        const { range,count,extra,share,strong } = rules.repairer, p = this.origin, ownReach = this.reachFor(range);
        const near = livingInCircle(this.zone.game,p.x,p.y,ownReach,unit=>unit!==this.mob && !unit.isProjectile() &&
            "grantShield" in unit && alive(unit) && unit.isAutoAimTargetable()) as Mob[];
        const ratio = (m: Mob)=>m.healthData.health/m.healthData.maxHealth;
        const patients = near.filter(m=>m.countsAsKill() && !m.isBoss && m.rarity!==7 && distance(p,at(m))<=ownReach+m.sizeDelta && this.mob.clearPath(p,at(m)));
        patients.sort((a,b)=>ratio(a)-ratio(b) || a.id-b.id);
        for (const m of patients.slice(0,this.epic ? extra : count)) m.grantShield(this.epic ? strong : share);
        return false;
    }
}

class Sparks extends Move {
    public override get warn() { return rules.sparks.warn; }
    protected override get elementMove() { return "repairer:sparks"; }
    private angle = this.mob.aim(this.target);
    protected override begin() {
        const { half } = rules.sparks, length = this.reachFor(rules.sparks.length);
        this.mob.positionData.angle = this.angle;
        for (const a of [this.angle-half,this.angle,this.angle+half]) this.lane(this.origin,a,length,4);
    }
    protected override run(age: number) {
        const { every,half,lasts,hit } = rules.sparks, length = this.reachFor(rules.sparks.length);
        if (!age) this.mob.nameData.name += ":weld";
        if (age%every===0) {
            for (const tank of this.zone.targets.slice()) {
                if (distance(this.origin,at(tank))<=length && Math.cos(this.mob.aim(tank)-this.angle)>=Math.cos(half)) this.hit(tank,hit);
            }
            if (hasActiveDendroCores(this.zone.game)) {
                triggerDendroCoresInSector(this.zone.game, this.mob, this.origin.x, this.origin.y, this.angle, half, length, this.now, {
                    moveKind: "repairer:sparks",
                });
            }
        }
        return age+1<lasts;
    }
    protected override end() { this.mob.nameData.name = this.mob.nameData.name.replace(/:weld$/,""); }
}

class Acid extends Bombs {
    protected kind = "shell" as const;
    protected look = "acid";
    protected spec = rules.sucker;
    protected override get baseRange() { return rules.sucker.far; }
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
    shieldBearer: {timed:[{move:ThrowShield,interval:rules.shieldBearer.interval,range:rules.shieldBearer.range,ranged:true}]},
    rogueTank: {volley:m=>m.weapon && m.weapon in guns ? guns[m.weapon as keyof typeof guns] : undefined},
    rocketNest: {volley:(_,i)=>(i+1)%rules.rocketNest.every===0 ? SplitRocket : undefined,
        timed:[{move:Vertical,interval:rules.vertical.interval,epic:true}]},
    carrier: {volley:()=>Sortie},
    mimic: {event:Landing,timed:[{move:DisguisedGun,interval:rules.mimic.interval}]},
    pylon: {event:Lightning},
    barrel: {event:RollBarrel,death:Shrapnel},
    magnet: {timed:[{move:Storm,interval:rules.magnet.interval,range:aggression.range}]},
    repairer: {timed:[{move:Reinforce,interval:rules.repairer.interval},{move:Sparks,interval:rules.sparks.interval,range:rules.sparks.range}]},
    sucker: {timed:[{move:Acid,interval:rules.sucker.interval,range:rules.sucker.far,ranged:true,minimum:rules.sucker.near}]},
};
