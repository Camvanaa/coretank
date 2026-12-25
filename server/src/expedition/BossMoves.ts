import { EXPEDITION as catalog, type BossKind } from "../../../shared/src/catalog/expedition";
import type LivingEntity from "../Entity/Live";
import { PhysicsFlags } from "../Const/Enums";
import { solidContact } from "../Physics/SolidWalls";
import type { ApplyEffectOptions } from "../coretank/effects";
import type { Fields } from "./Fields";
import { Patch, Spear, type Ground, type Mark } from "./Ground";
import type { Mob } from "./Mob";
import type { Champion } from "./PitMobs";
import { Attack, Dash, SkillLock, Wave, alive, at, distance, offset, ring, type Lane, type Point } from "./SuperSkills";

const rules = catalog.bossMoves;
const { guardian, summoner, defender, fallenOverlord: overlord, fallenBooster: booster, champion } = rules;
const turn = 2*Math.PI;
const toward = (a: Point,b: Point) => Math.atan2(b.y-a.y,b.x-a.x);
const end = (l: Lane) => offset(l.from,l.angle,l.length);
const row = (count: number,i: number) => i-(count-1)/2;
type Shot = "drone" | "cube" | "shell" | "mine" | "bolt";

abstract class Move extends Attack {
    constructor(protected brain: BossMoves, protected target: LivingEntity, protected side = false) {
        super(brain.mob,brain.zone);
    }
    public get warn(): number { return 0; }
    public get charging(): boolean { return false; }
    /** Its own hits stand in for the touch of the hull, also where it stops on top of a tank. */
    public get replacesContact(): boolean { return false; }
    public override get holds() { return !this.side && this.active; }
    public start() { this.cast(this.target); }
    public step() { if (this.active) this.advance(this.now); }
    protected get origin() { return at(this.mob); }
    protected get angle() { return this.mob.aim(this.target); }
    protected get pit() { return this.mob as Champion; }
    protected begin() {}
    protected override strike() { return true; }
    protected push(tank: LivingEntity, force: number) {
        const angle = this.mob.aim(tank);
        tank.applyExternalKnockback(force*Math.cos(angle),force*Math.sin(angle));
    }
    protected body(kind: Shot, p: Point, angle: number, hit: number, life: number, radius = this.size(kind)) {
        if (this.blocked(p,radius,true) || !this.mob.clearPath(this.origin,p)) return;
        const shot = this.zone.spawnMob(kind,this.mob.rarity,p.x,p.y);
        this.mob.adopt(shot);
        shot.arm(hit);
        shot.positionData.angle = angle;
        shot.physicsData.size = radius;
        shot.physicsData.flags |= PhysicsFlags.noOwnTeamCollision;
        shot.physicsData.values.absorbtionFactor = shot.physicsData.values.pushFactor = 0;
        shot.lasts(life);
        return shot;
    }
    protected size(kind: Shot) { return catalog.species[kind].radius*(kind === "bolt" ? 1 : catalog.size[this.mob.rarity]); }
    protected muzzle(angle: number, centre = this.origin) { return offset(centre,angle,this.mob.physicsData.size+rules.muzzle); }
    protected fly(shot: Mob, angle: number, speed: number, length: number) {
        const p = at(shot);
        shot.positionData.angle = angle;
        shot.sweep(false);
        shot.lasts(Math.ceil(length/speed)+1);
        shot.orders = () => {
            const left = length-distance(p,at(shot));
            if (left <= 1e-6) return shot.halt();
            shot.move(angle,speed,left);
        };
        shot.orders();
    }
    protected bullet(angle: number, speed: number, hit: number, p = this.muzzle(angle), life: number = catalog.ruins.life, radius = this.size("shell")) {
        const shot = this.body("shell",p,angle,hit,life,radius);
        if (shot) this.fly(shot,angle,speed,speed*life);
        return shot;
    }
    protected volley(count: number, speed: number, hit: number, angle = this.angle) {
        for (let i=0;i<count;i++) this.bullet(angle+turn*i/count,speed,hit);
    }
    protected seek(kind: "drone" | "cube", angle: number, prey = this.target, source = this.mob, share = 1, recall = false) {
        const { droneSpeed, lifetime } = catalog.swarm, since = this.now;
        const shot = this.body(kind,this.muzzle(angle,at(source)),angle,catalog.species[kind].damage*share,lifetime);
        if (!shot) return;
        shot.orders = () => {
            if (!alive(source) || !this.brain.present(prey)) return shot.destroy(false);
            const back = recall && this.now-since >= catalog.citadel.recall;
            if (back && distance(at(shot),this.origin) <= this.mob.physicsData.size+shot.physicsData.size+rules.recallMargin) return shot.destroy(false);
            const straight = recall && this.mob.phase === 4 && !back;
            const heading = straight ? angle : shot.aim(back ? this.mob : prey);
            shot.move(shot.positionData.angle = heading,droneSpeed*(back ? rules.recallSpeed : 1));
        };
        shot.orders();
        return shot;
    }
    protected launchLine(kind: "drone" | "cube" | "shell", line: Lane, speed: number, hit: number) {
        const shot = this.body(kind,line.from,line.angle,hit,Math.ceil(line.length/speed));
        if (shot) this.fly(shot,line.angle,speed,line.length);
    }
}

class Quake extends Move {
    private get radius() { return this.mob.physicsData.size+rules.quake.reach; }
    public override get warn() {
        // A preceding dash can leave a tank inside the hull for a few ticks.
        const nearest = Math.min(...this.zone.targets.map(t=>distance(this.origin,at(t))));
        return Math.max(rules.quake.warn,Math.floor((this.radius-nearest)/rules.dodgeSpeed)+1);
    }
    protected override begin() { this.circle(this.origin,this.radius); }
    protected override strike() {
        this.impact([this.origin],this.radius,rules.quake.hit,t=>this.push(t,rules.quake.push));
        return false;
    }
}

class Drones extends Move {
    protected override strike() {
        const { count,targets,spread } = guardian.drones;
        for (const tank of this.brain.nearest(targets)) for (let i=0;i<count;i++) {
            this.seek("drone",this.mob.aim(tank)+row(count,i)*spread,tank);
        }
        return false;
    }
}

class Burst extends Move {
    protected override strike() {
        const { count,speed,hit } = guardian.burst;
        this.volley(count,speed,hit);
        return false;
    }
}

class Barrage extends Move {
    public override get warn() { return guardian.barrage.warn; }
    private paths: Lane[] = [];
    protected override begin() {
        const { count,spacing,gap,speed,life } = guardian.barrage, angle = this.angle;
        const side = this.zone.random()<.5 ? -1 : 1;
        const clearance = this.target.physicsData.size+this.size("shell");
        const travel = distance(this.origin,at(this.target))-this.mob.physicsData.size-rules.muzzle-clearance;
        const reach = rules.dodgeSpeed*(this.warn+Math.max(0,Math.floor(travel/speed)));
        const choices = Math.min((count-1)/2-gap,Math.floor((reach-clearance)/spacing)+1);
        const first = 1+Math.floor(this.zone.random()*Math.max(1,choices));
        for (let i=0;i<count;i++) {
            const d = row(count,i);
            if (d*side>=first && d*side<first+gap) continue;
            const p = offset(this.muzzle(angle),angle+Math.PI/2,d*spacing);
            if (!this.mob.clearPath(this.origin,p)) continue;
            const line = this.lane(p,angle,speed*life,spacing);
            if (line.length) this.paths.push(line);
        }
    }
    protected override strike() {
        for (const line of this.paths) this.launchLine("shell",line,guardian.barrage.speed,guardian.barrage.hit);
        return false;
    }
}

class Surround extends Move {
    public override get warn() { return guardian.surround.warn; }
    private paths: Lane[] = [];
    protected override begin() {
        const { count,radius,gap } = guardian.surround, size = this.size("drone");
        for (const slot of ring(at(this.target),radius,Array(count).fill(size),gap,this.angle)) {
            if (!this.mob.clearPath(this.origin,slot.from) || this.blocked(slot.from,size,true)) continue;
            const path = this.flightPath(slot.from,slot.angle,2*radius,size);
            if (path) this.paths.push(path);
        }
    }
    protected override strike() {
        for (const line of this.paths) this.launchLine("drone",line,guardian.surround.speed,guardian.surround.hit);
        return false;
    }
}

class Cubes extends Move {
    protected override strike() {
        const { count } = summoner.cubes;
        for (let i=0;i<count;i++) this.seek("cube",this.angle+i*turn/count);
        return false;
    }
}

class Rain extends Move {
    public override get warn() { return summoner.rain.warn; }
    private centre = at(this.target);
    private cells: Lane[] = [];
    private board(parity: number, ticks: number) {
        const { size,cells } = summoner.rain;
        this.cells = [];
        for (let i=0;i<cells;i++) for (let j=0;j<cells;j++) {
            if ((i+j)%2 !== parity) continue;
            const p = { x:this.centre.x+row(cells,i)*size, y:this.centre.y+row(cells,j)*size };
            if (!this.mob.clearPath(this.origin,p)) continue;
            this.cells.push(this.lane(offset(p,0,-size/2),0,size,size,ticks));
        }
    }
    protected override begin() { this.board(0,this.warn); }
    protected override run(age: number) {
        const { again,hit } = summoner.rain;
        if (age!==0 && age<again) return true;
        this.lanes(this.cells.filter(l=>this.mob.clearPath(this.origin,l.from)),hit);
        if (age) return false;
        this.board(1,again);
        return true;
    }
}

class Pincer extends Move {
    public override get warn() { return summoner.pincer.warn; }
    private paths: Lane[] = [];
    protected override begin() {
        const { count,spacing,gap,offset:away,length } = summoner.pincer, p = at(this.target);
        for (const side of [-1,1]) for (let i=0;i<count;i++) {
            const d = row(count,i);
            if (d*side>0 && d*side<=gap) continue;
            const angle = this.angle+side*Math.PI/2, start = offset(offset(p,angle,-away),this.angle,d*spacing);
            if (!this.mob.clearPath(this.origin,start)) continue;
            const line = this.flightPath(start,angle,length,this.size("cube"));
            if (line) this.paths.push(line);
        }
    }
    protected override strike() {
        for (const line of this.paths) this.launchLine("cube",line,summoner.pincer.speed,summoner.pincer.hit);
        return false;
    }
}

class Cross extends Move {
    private heading = this.angle;
    protected override run(age: number) {
        const { count,interval,lasts,turn,speed,hit } = summoner.cross;
        if (age>=lasts) return false;
        if (!(age%interval)) this.volley(count,speed,hit,this.heading+age*turn);
        return true;
    }
}

abstract class Jump extends Move {
    public override get replacesContact() { return true; }
    protected land(p: Point, radius: number, hit: number, push = 0) {
        if (!this.brain.landing(p)) return false;
        this.mob.positionData.x = p.x;
        this.mob.positionData.y = p.y;
        this.impact([p],radius,hit,push ? t=>this.push(t,push) : undefined);
        return true;
    }
}

class Blink extends Jump {
    public override get warn() { return summoner.blink.fade+summoner.blink.warn; }
    private spot = offset(at(this.target),this.angle,summoner.blink.beyond);
    protected override warning(left: number) {
        const { fade,warn,radius } = summoner.blink;
        this.mob.styleData.opacity = Math.max(0,(left-warn)/fade);
        if (left===warn) this.circle(this.spot,radius,warn);
    }
    protected override strike() {
        this.land(this.spot,summoner.blink.radius,summoner.blink.hit,rules.quake.push);
        return false;
    }
    protected override end() { this.mob.styleData.opacity = 1; }
}

class Wyrm extends Move {
    public override get warn() { return summoner.wyrm.warn; }
    private spot?: Point;
    protected override begin() {
        const { attempts,limit } = summoner.wyrm, r = catalog.species.sandWyrm.radius*catalog.size[this.mob.rarity];
        this.spot = this.places(this.origin,this.mob.physicsData.size+r,r,limit,attempts)[0];
        if (this.spot) this.circle(this.spot,r);
    }
    protected override strike() {
        if (this.spot && this.mob.clearPath(this.origin,this.spot)) {
            const head = this.summon("sandWyrm",this.spot,summoner.wyrm.limit,this.mob.rarity);
            if (head) {
                const { min,max } = catalog.wyrm, r = head.physicsData.size, n = min+Math.floor(this.zone.random()*(max-min+1));
                const tail: Point[] = [];
                let p = this.spot;
                for (let i=1;i<n;i++) {
                    const next = this.places(p,r*rules.wyrmSpacing,r,1,summoner.wyrm.attempts)[0];
                    if (!next) break;
                    tail.push(next);
                    p = next;
                }
                head.growTail(tail);
            }
        }
        return false;
    }
}

class Traps extends Move {
    public override get warn() { return defender.traps.warn; }
    private shells: Mob[] = [];
    private sites: Point[] = [];
    protected override begin() {
        const { count,min,max,radius,limit } = defender.traps, heading = this.zone.random()*turn;
        const room = limit-this.mob.traps().length;
        for (let i=0;i<count && this.sites.length<room;i++) {
            const p = offset(at(this.target),heading+i*turn/count,min+this.zone.random()*(max-min));
            if (!this.mob.clearPath(this.origin,p) || this.blocked(p,this.size("mine"),true)) continue;
            const shell = this.lob(this.origin,p,this.warn);
            if (!shell) continue;
            this.shells.push(shell);
            this.sites.push(p);
            this.circle(p,radius);
        }
    }
    protected override strike() {
        const { radius,hit,lasts } = defender.traps;
        const landed = this.sites.filter(p=>{
            const mine = this.body("mine",p,0,hit,lasts);
            if (!mine) return false;
            mine.armAfterExit(this.zone.targets.filter(t=>distance(at(t),p)<=Math.max(radius,mine.physicsData.size+t.physicsData.size)));
            return true;
        });
        this.impact(landed,radius,hit);
        return false;
    }
    protected override end() { for (const shell of this.shells) if (shell.hash) shell.destroy(false); }
}

class Cannon extends Move {
    private aims = this.brain.nearest(this.mob.phase===1 ? 1 : defender.cannon.targets).map(tank=>({ tank, angle:this.mob.aim(tank), mark:undefined as Mark | undefined }));
    public override get warn() { return defender.cannon.follow+defender.cannon.warn; }
    private track(elapsed: number) {
        const { follow,warn,interval,radius,speed,hit,blast,splash } = defender.cannon;
        this.aims.forEach((aim,i)=>{
            const age = elapsed-i*interval;
            if (age<0 || age>this.warn) return;
            if (!this.brain.present(aim.tank)) {
                if (aim.mark?.hash) aim.mark.destroy(false);
                return;
            }
            if (age<follow) aim.angle = this.mob.aim(aim.tank);
            const length = this.mob.reach(catalog.ruins.life*speed,radius,this.origin,aim.angle);
            if (!age) aim.mark = this.mark("follow",this.origin,length,aim.angle,follow);
            if (age<follow && aim.mark) {
                aim.mark.positionData.angle = aim.angle;
                aim.mark.physicsData.size = length;
            }
            if (age===follow) aim.mark = this.mark(`dash:${2*radius}`,this.origin,length,aim.angle,warn);
            if (age===this.warn && aim.mark) {
                const shot = this.bullet(aim.angle,speed,hit,this.origin,catalog.ruins.life,radius);
                if (shot) shot.onWallHit = () => {
                    const from = offset(at(shot),aim.angle,-speed);
                    const to = offset(from,aim.angle,shot.reach(speed,radius,from,aim.angle));
                    this.impact([to],blast,splash);
                };
            }
        });
    }
    protected override warning(left: number) { this.track(this.warn-left); }
    protected override run(age: number) {
        this.track(this.warn+age);
        return age<(this.aims.length-1)*defender.cannon.interval;
    }
}

abstract class Sweep extends Move {
    protected abstract spec: typeof defender.sweep | typeof defender.reverse;
    public override get warn() { return this.spec.warn; }
    private heading = this.angle;
    protected override begin() {
        this.brain.show("sector");
        this.mob.positionData.angle = this.heading;
        const count = Math.min(defender.sweep.traps*this.mob.phase,defender.traps.limit-this.mob.traps().length);
        for (let i=0;i<count;i++) {
            const angle = this.heading+i*turn/count;
            const mine = this.body("mine",this.muzzle(angle),angle,catalog.species.mine.damage,defender.traps.lasts);
            mine?.move(angle,defender.sweep.throw);
        }
    }
    protected override run(age: number) {
        const { lasts } = this.spec, rings = defender.rings;
        if (age<lasts) {
            const delta = catalog.defender.halfArc*(2*age/lasts-1);
            if ("hit" in this.spec) {
                if (!(age%this.spec.interval)) for (const side of [-1,1]) this.bullet(this.heading+side*delta,catalog.ruins.speed,this.spec.hit);
            } else if (!(age%this.spec.interval[this.mob.phase-1])) {
                this.bullet(this.heading+delta,catalog.ruins.speed,catalog.species.shell.damage);
            }
            return true;
        }
        if (age===lasts) {
            this.brain.show();
            this.volley(rings.count,rings.speed,rings.hit,this.heading);
        }
        if (age<lasts+rings.interval) return true;
        this.volley(rings.count,rings.speed,rings.hit,this.heading+Math.PI/rings.count);
        return false;
    }
    protected override end() { this.brain.show(); }
}
class SingleSweep extends Sweep { protected spec = defender.sweep; }
class DoubleSweep extends Sweep { protected spec = defender.reverse; }

class Tide extends Move {
    private drones: Mob[] = [];
    protected override begin() {
        const count = catalog.citadel.wave*this.mob.phase;
        for (let i=0;i<count;i++) {
            const drone = this.seek("drone",this.angle+i*turn/count,this.target,this.mob,1,true);
            if (drone) this.drones.push(drone);
        }
    }
    protected override run() { return this.drones.some(alive); }
}

class Spiral extends Move {
    private heading = this.angle;
    protected override run(age: number) {
        const { count,interval,turn,speed,life,hit } = overlord.spiral;
        if (age>=count*interval) return false;
        if (age%interval) return true;
        const angle = this.heading+age/interval*turn;
        const drone = this.body("drone",this.muzzle(angle),angle,hit,life);
        if (drone) this.fly(drone,angle,speed,life*speed);
        return true;
    }
}

class Skewer extends Move {
    private row: { drone?: Mob; path?: Lane }[] = [];
    public override get warn() { return overlord.skewer.warn; }
    protected override begin() {
        const { count,spacing,interval,hit } = overlord.skewer;
        for (let i=0;i<count;i++) {
            const p = offset(this.muzzle(this.angle),this.angle+Math.PI/2,row(count,i)*spacing);
            const drone = this.body("drone",p,this.angle,hit,this.warn+count*interval);
            if (drone) { drone.sweep(true); drone.orders = () => drone.halt(); }
            this.row.push({drone});
        }
    }
    private aim(elapsed: number) {
        const { interval,length } = overlord.skewer;
        const slot = this.row[elapsed/interval], drone = slot?.drone;
        if (!drone || !alive(drone)) return;
        const prey = this.brain.nearest(1,drone)[0];
        if (prey) slot.path = this.flightPath(at(drone),drone.positionData.angle = drone.aim(prey),length,drone.physicsData.size);
    }
    protected override warning(left: number) { this.aim(this.warn-left); }
    protected override run(age: number) {
        const { count,interval,speed } = overlord.skewer;
        this.aim(age+this.warn);
        const slot = this.row[age/interval];
        if (slot?.drone && alive(slot.drone)) {
            if (slot.path) this.fly(slot.drone,slot.path.angle,speed,slot.path.length);
            else slot.drone.destroy(false);
            slot.drone = undefined;
        }
        return age<(count-1)*interval;
    }
    protected override end() {
        for (const {drone} of this.row) if (drone?.hash) drone.destroy(false);
    }
}

class Escort extends Move {
    private guards: { drone: Mob; angle: number }[] = [];
    protected override begin() {
        const { count,radius,lasts } = overlord.escort;
        for (let i=0;i<count;i++) {
            const angle = this.angle+turn*i/count;
            const drone = this.body("drone",offset(this.origin,angle,radius),angle,catalog.species.drone.damage,lasts);
            if (!drone) continue;
            drone.orders = () => drone.halt();
            this.guards.push({drone,angle});
        }
    }
    protected override run(age: number) {
        const { radius,spin,interval,speed,hit,lasts } = overlord.escort;
        if (age>=lasts) return false;
        this.guards = this.guards.filter(({drone,angle})=>{
            if (!alive(drone)) return false;
            const p = offset(this.origin,angle+age*spin,radius);
            if (!drone.clearPath(at(drone),p) || this.blocked(p,drone.physicsData.size,true)) {
                drone.destroy(false);
                return false;
            }
            drone.positionData.x = p.x;
            drone.positionData.y = p.y;
            drone.positionData.angle = angle+age*spin;
            return true;
        });
        if (!this.guards.length) return false;
        if (!(age%interval)) {
            const {drone} = this.guards[age/interval%this.guards.length], tank = this.brain.nearest(1,drone)[0];
            if (tank) this.bullet(drone.aim(tank),speed,hit,at(drone));
        }
        return true;
    }
    protected override end() { for (const {drone} of this.guards) if (drone.hash) drone.destroy(false); }
}

class Copies extends Move {
    protected override strike() {
        const { spacing,attempts,count,hp,share,fade,lasts,drones } = overlord.copies;
        const launch = (source: Mob) => {
            for (let i=0;i<drones;i++) this.seek("drone",source.aim(this.target)+turn*i/drones,this.target,source,source===this.mob ? 1 : share);
        };
        launch(this.mob);
        for (const p of this.places(this.origin,spacing,this.mob.physicsData.size,count,attempts)) {
            const copy = this.summon("fallenOverlord",p,count,this.mob.rarity);
            if (!copy) continue;
            copy.healthData.health = copy.healthData.maxHealth = this.mob.healthData.maxHealth*hp;
            copy.lasts(lasts);
            copy.orders = () => {
                if (copy.healthData.health<copy.healthData.maxHealth) {
                    copy.nameData.name = `${this.brain.label}:faded`;
                    copy.styleData.opacity = fade;
                }
                const target = this.brain.nearest(1,copy)[0];
                if (!target) return copy.halt();
                copy.move(copy.positionData.angle = copy.aim(target),rules.speed,Math.max(0,distance(at(copy),at(target))-rules.keep));
            };
            launch(copy);
        }
        return false;
    }
}

/** A leg starts at its advertised origin. Only the part inside the leash is shown. */
abstract class Charges extends Move {
    protected abstract readonly spec: { warn: number; length: number; hit: number };
    protected abstract count: number;
    protected leg = 0;
    protected paths: Lane[] = [];
    protected dash?: Dash;
    protected wall = false;
    private next = 0;
    private previous?: Point;
    public override get charging() { return !!this.dash; }
    public override get replacesContact() { return true; }
    public override get holds() { return super.holds && !this.dash; }
    public override get warn() { return this.duration; }
    protected get duration(): number { return this.spec.warn; }
    protected get heading() { return this.angle; }
    protected get delay(): number { return 0; }
    protected draw(from: Point,angle: number) {
        const length = Math.min(this.spec.length,this.brain.room(from,angle));
        const line = this.lane(from,angle,length,2*this.mob.physicsData.size,this.duration,"dash");
        if (this.mob.kind==="fallenBooster" && this.mob.phase>=2 && line.length+.1<length) {
            this.mark("wave:warn",end(line),booster.wave.radius,angle,this.duration);
        }
        this.paths.push(line);
        return line;
    }
    protected aim() {
        this.mob.positionData.angle = this.heading;
        this.draw(this.origin,this.heading);
        this.next = this.now+this.duration;
        if (this.mob.kind==="fallenBooster" && this.paths[this.leg].length) this.mob.special?.trigger(this.target);
    }
    protected override begin() { this.aim(); }
    protected reached(_line: Lane) {}
    protected stopped(): boolean { return false; }
    protected override run(_age: number): boolean {
        if (this.now<this.next) return true;
        const line = this.paths[this.leg];
        if (!line) { this.aim(); return true; }
        if (!this.dash) {
            this.wall = line.length+.1<Math.min(this.spec.length,this.brain.room(line.from,line.angle));
            this.dash = new Dash(this.mob,this.zone,line);
            this.mob.halt();
            this.previous = undefined;
            if (this.mob.kind==="fallenBooster" && line.length) this.mob.special?.trigger(this.target);
        }
        const stuck = this.previous && distance(this.previous,this.origin)<.001;
        this.previous = this.origin;
        const moving = this.dash.step(rules.dashSpeed,(tank,p)=>this.hit(tank,this.spec.hit,p));
        this.reached(line);
        if (moving && !stuck && !this.mob.held) return true;
        this.dash.stop();
        this.dash = undefined;
        if (this.mob.kind==="fallenBooster") this.mob.special?.cancel();
        if (stuck && moving) this.wall = this.brain.room(this.origin,line.angle)>.1;
        if (this.stopped()) return true;
        if (++this.leg>=this.count) return false;
        const delay = this.delay;
        if (this.paths[this.leg]) return this.run(0);
        if (delay) this.next = this.now+delay;
        else this.aim();
        return true;
    }
    protected override end() { this.dash?.stop(); this.dash = undefined; }
}

class ReturnDash extends Charges {
    protected spec = guardian.returnDash;
    protected count = this.spec.count;
    protected override get duration() {
        const ticks = this.leg ? this.spec.again : this.spec.warn;
        return Math.max(ticks,Math.floor(this.mob.physicsData.size/rules.dodgeSpeed)+1);
    }
    protected override get delay() { return this.spec.pause; }
}

class Chain extends Charges {
    protected spec = guardian.chain;
    protected count = this.mob.phase>=3 ? this.spec.last : this.spec.count;
    protected override get duration() { return Math.max(this.spec.warn,Math.floor(this.mob.physicsData.size/rules.dodgeSpeed)+1); }
    protected override stopped() {
        const { shells,speed,shellHit } = this.spec;
        this.volley(shells,speed,shellHit);
        return false;
    }
}

abstract class BurningDash extends Charges {
    private nextFire = 0;
    private wave?: Wave;
    private crash = 0;
    protected override reached(line: Lane) {
        const { spacing,radius,lasts,hit } = booster.fire;
        while (this.nextFire<=distance(line.from,this.origin)) {
            const p = offset(line.from,line.angle,this.nextFire);
            this.brain.leave(new Patch(this.zone,"fire",p,radius,lasts,this.mob,(tank,from)=>{
                if (this.brain.burn(tank)) this.hit(tank,hit,from);
            }));
            this.nextFire += spacing;
        }
    }
    protected override stopped() {
        this.nextFire = 0;
        if (!this.wall || this.mob.phase<2) return false;
        const { radius,lasts } = booster.wave, angle = this.mob.positionData.angle;
        this.wave = new Wave(this.origin,angle);
        this.crash = this.now;
        this.mark("wave",this.origin,radius,angle,lasts);
        this.wave.advance(this.zone.targets,0,()=>{});
        return true;
    }
    protected override run(age: number): boolean {
        if (!this.wave) return super.run(age);
        const { radius,lasts,hit,stop } = booster.wave, dt = this.now-this.crash;
        if (dt<=lasts) this.wave.advance(this.zone.targets,radius*dt/lasts,tank=>this.hit(tank,hit));
        return dt<stop;
    }
}

class Zigzag extends BurningDash {
    protected spec = booster.zigzag;
    protected count = this.mob.phase+1;
    protected override get heading() { return this.angle+(this.leg%2 ? this.spec.turn : -this.spec.turn); }
    protected override get delay() { return this.spec.interval-this.spec.warn-Math.ceil(this.spec.length/rules.dashSpeed); }
}

class ZDash extends BurningDash {
    protected spec = booster.zDash;
    protected count: number = this.spec.count;
    protected override warning(left: number) {
        if (left===catalog.superSkills.fallenBooster.warn) this.mob.special?.trigger(this.target);
    }
    // Prefer alternating turns. Near the leash, fold back into the arena before shortening a leg.
    private route(p: Point, angle: number, change: number, left: number): number[] | undefined {
        if (!left) return [];
        if (this.brain.room(p,angle)<this.spec.length) return;
        const q = offset(p,angle,this.spec.length);
        for (const delta of [change,-change]) {
            const rest = this.route(q,angle+delta,-delta,left-1);
            if (rest) return [angle,...rest];
        }
    }
    protected override aim() {
        const { count,turn } = this.spec;
        let p = this.origin;
        const angles = this.route(p,this.angle-turn/2,turn,count) ?? this.route(p,this.angle+turn/2,-turn,count) ??
            this.route(p,this.brain.inward,turn,count) ?? Array.from({length:count},(_,i)=>this.angle+(i%2 ? turn/2 : -turn/2));
        for (const angle of angles) {
            const line = this.draw(p,angle);
            p = end(line);
            if (line.length+.1<this.spec.length) { this.count = this.paths.length; break; }
        }
        this.mob.positionData.angle = this.paths[0].angle;
    }
}

class Jets extends Move {
    private startPoint = this.origin;
    private facing = this.mob.positionData.angle;
    private back = this.angle+Math.PI;
    private retreating = false;
    public override get warn() { return booster.jets.warn; }
    public override get holds() { return super.holds && !this.retreating; }
    protected override begin() {
        const { count,half,speed } = booster.jets;
        for (let i=0;i<count;i++) this.flightPath(this.origin,this.back+Math.PI+half*(2*i/(count-1)-1),speed*catalog.ruins.life,this.size("shell"));
    }
    protected override warning(left: number) {
        if (this.side) return;
        const d = this.back-this.facing;
        this.mob.positionData.angle = this.facing+Math.atan2(Math.sin(d),Math.cos(d))*(1-left/this.warn);
    }
    protected override run(age: number) {
        const { count,half,interval,speed,hit,lasts,retreat } = booster.jets;
        if (age>=lasts) return false;
        if (!this.side) {
            this.retreating = true;
            this.mob.move(this.mob.positionData.angle = this.back,retreat,this.brain.room(this.origin,this.back));
        }
        if (!(age%interval)) for (let i=0;i<count;i++) {
            const angle = this.back+Math.PI+half*(2*i/(count-1)-1);
            this.bullet(angle,speed,hit,this.muzzle(angle,this.side ? this.startPoint : this.origin));
        }
        return true;
    }
    protected override end() { if (!this.side) this.mob.halt(); }
}

class Basic extends Move {
    public override get holds() { return false; }
    protected override begin() { this.pit.startBasic(); }
    protected override run(age: number) { return this.pit.basic(this.now,age,this.brain.heavy); }
    protected override end(cut: boolean) { this.pit.endBasic(cut); }
}

class Net extends Move {
    private centre = at(this.target);
    public override get warn() { return catalog.retiarius.warn; }
    protected override begin() { this.circle(this.centre,catalog.champion.radius); }
    protected override strike() { this.pit.landNet(this.centre,catalog.champion.radius); return false; }
}

class SpearThrow extends Jump {
    private line!: Lane;
    private bolt?: Mob;
    private stake?: Spear;
    private endpoint?: Point;
    private landed = Infinity;
    public override get warn() { return champion.spear.warn; }
    protected override begin() {
        const { length } = champion.spear, angle = this.mob.positionData.angle = this.angle;
        const reach = this.mob.reach(length,this.mob.physicsData.size,this.origin,angle,true);
        this.line = this.lane(this.origin,angle,reach,this.size("bolt")*2);
    }
    protected override strike() {
        const { speed,hit } = champion.spear;
        const bolt = this.bolt = this.body("bolt",this.origin,this.line.angle,hit,Math.ceil(this.line.length/speed)+1);
        if (!bolt) return false;
        bolt.onHullHit = () => { this.endpoint = at(bolt); };
        this.fly(bolt,this.line.angle,speed,this.line.length);
        return true;
    }
    protected override run(age: number) {
        const { speed,pause,land,radius,impact } = champion.spear, p = this.endpoint ?? end(this.line);
        if (!this.stake) {
            if (!this.endpoint) {
                if (!this.bolt || !alive(this.bolt)) return false;
                if (age*speed<this.line.length) return true;
                this.bolt.destroy(false);
            }
            if (!this.brain.landing(p)) return false;
            this.stake = new Spear(this.zone,p,this.mob);
            this.landed = age;
        }
        const elapsed = age-this.landed-pause;
        if (!elapsed) this.circle(p,radius,land);
        if (elapsed<land) return true;
        this.land(p,radius,impact);
        return false;
    }
    protected override end() {
        if (this.bolt?.hash) this.bolt.destroy(false);
        if (this.stake?.hash) this.stake.destroy(false);
    }
}

class Leap extends Jump {
    private spot = at(this.target);
    private lines: Lane[] = [];
    public override get warn() { return champion.leap.warn; }
    protected override begin() { this.circle(this.spot,champion.leap.radius); }
    protected override strike() {
        const { radius,hit,count,length,width,crack } = champion.leap;
        if (!this.land(this.spot,radius,hit,champion.leap.push)) return false;
        for (let i=0;i<count;i++) this.lines.push(this.lane(this.spot,i*turn/count,length,width,crack));
        return true;
    }
    protected override run(age: number) {
        if (age<champion.leap.crack) return true;
        this.lanes(this.lines,champion.leap.split);
        return false;
    }
}

class Reflect extends Move {
    public override get warn() { return champion.reflect.lasts; }
    protected override begin() {
        this.mob.positionData.angle = this.angle;
        this.brain.show("reflect");
        const shards = new Set<Mob>();
        this.pit.reflect((p,angle)=>{
            for (const shot of shards) if (!alive(shot)) shards.delete(shot);
            if (shards.size>=catalog.mirror.most) return;
            const shard = this.bullet(angle,catalog.mirror.speed,catalog.species.shell.damage,p,catalog.mirror.life);
            if (!shard) return;
            shard.nameData.name += ":glass";
            shards.add(shard);
        });
    }
    protected override strike() { this.pit.riposte(this.target); return true; }
    protected override run(age: number) {
        if (age<catalog.champion.warn) return true;
        this.pit.finishThrust();
        return false;
    }
    protected override end() { this.pit.lowerShield(); }
}

class Carts extends Move {
    public override get warn() { return champion.carts.warn; }
    private lines: Lane[] = [];
    private cart?: Mob;
    private dash?: Dash;
    private previous?: Point;
    protected override begin() {
        const { width } = champion.carts, p = this.zone.map.boss, angle = toward(p,at(this.target));
        for (const a of [angle,angle+Math.PI/2]) {
            const before = this.mob.reach(p.radius,width/2,p,a+Math.PI,true);
            const after = this.mob.reach(p.radius,width/2,p,a,true);
            const start = offset(p,a,-Math.max(0,before-1));
            this.lines.push(this.lane(start,a,Math.max(0,before+after-2),width,this.warn,"dash"));
        }
    }
    protected override run() {
        const { speed,hit,width } = champion.carts;
        if (!this.cart) {
            const line = this.lines.shift();
            if (!line) return false;
            if (!line.length || this.blocked(line.from,width/2)) return !!this.lines.length;
            const cart = this.cart = this.zone.spawnMob("chariot",this.mob.rarity,line.from.x,line.from.y);
            this.mob.adopt(cart);
            cart.physicsData.size = width/2;
            cart.orders = () => {};
            this.dash = new Dash(cart,this.zone,line);
        }
        const p = at(this.cart);
        if (alive(this.cart) && (!this.previous || distance(this.previous,p)>.001) &&
            this.dash!.step(speed,(tank,from)=>this.hit(tank,hit,from))) {
            this.previous = p;
            return true;
        }
        this.end();
        return !!this.lines.length;
    }
    protected override end() {
        this.dash?.stop();
        if (this.cart?.hash) this.cart.destroy(false);
        this.previous = this.cart = this.dash = undefined;
    }
}

type MoveClass = new (brain: BossMoves,target: LivingEntity,side?: boolean) => Move;
interface Choice {
    move: MoveClass;
    cooldown: number;
    band?: "near" | "near-mid" | "mid-far";
    phase?: number;
    role?: "light" | "heavy";
    ranged?: boolean;
}
const quake: Choice = { move:Quake, cooldown:rules.quake.cooldown, band:"near" };
const books: Record<BossKind,Choice[]> = {
    guardian: [
        { move:Drones, ...guardian.drones, role:"light", ranged:true },
        { move:Barrage, ...guardian.barrage, band:"mid-far", ranged:true },
        { move:ReturnDash, ...guardian.returnDash, band:"mid-far" },
        { move:Surround, ...guardian.surround, band:"near-mid", phase:2, ranged:true },
        { move:Burst, ...guardian.burst, phase:3, role:"light", ranged:true },
        { move:Chain, ...guardian.chain, role:"heavy" }, quake,
    ],
    summoner: [
        { move:Cubes, ...summoner.cubes, role:"light", ranged:true },
        { move:Rain, ...summoner.rain, band:"mid-far", ranged:true },
        { move:Pincer, ...summoner.pincer, band:"mid-far", ranged:true },
        { move:Cross, ...summoner.cross, phase:2, role:"light", ranged:true },
        { move:Blink, ...summoner.blink, phase:2, band:"mid-far" },
        { move:Wyrm, ...summoner.wyrm, role:"heavy" }, quake,
    ],
    defender: [
        { move:SingleSweep, ...defender.sweep, role:"heavy", ranged:true },
        { move:DoubleSweep, ...defender.reverse, role:"heavy", phase:2, ranged:true },
        { move:Traps, ...defender.traps, band:"mid-far", role:"light", ranged:true },
        { move:Cannon, ...defender.cannon, band:"mid-far", ranged:true }, quake,
    ],
    fallenOverlord: [
        { move:Tide, ...overlord.tide, role:"heavy", ranged:true },
        { move:Spiral, ...overlord.spiral, ranged:true },
        { move:Skewer, ...overlord.skewer, band:"mid-far", ranged:true },
        { move:Escort, ...overlord.escort, phase:2, role:"light", band:"near-mid", ranged:true },
        { move:Copies, ...overlord.copies, phase:2, ranged:true }, quake,
    ],
    fallenBooster: [
        { move:Zigzag, ...booster.zigzag, band:"mid-far" },
        { move:ZDash, ...booster.zDash, role:"heavy" },
        { move:Jets, ...booster.jets, role:"light", band:"near-mid", ranged:true },
    ],
    champion: [
        { move:Basic, cooldown:0 },
        { move:SpearThrow, ...champion.spear, band:"mid-far", ranged:true },
        { move:Leap, ...champion.leap, band:"near-mid" },
        { move:Reflect, ...champion.reflect, band:"near-mid" },
        { move:Carts, ...champion.carts, phase:3, ranged:true }, quake,
    ],
};

export class BossMoves {
    public readonly label: string;
    private readonly book: Choice[];
    private moves: Move[] = [];
    private previous?: MoveClass;
    private current?: MoveClass;
    private target?: LivingEntity;
    private ready = 0;
    private restingUntil = 0;
    private detonationPending = false;
    private cooldown = new Map<MoveClass,number>();
    private lock = new SkillLock();
    private phase = 0;
    private remaining = 0;
    private engaged = false;
    private inArena = false;
    private targetedInside = false;
    private ground = new Set<Ground>();
    private burnt = new WeakMap<LivingEntity,number>();
    public heavy = false;
    constructor(public readonly mob: Mob, public readonly zone: Fields, private home: Point) {
        this.book = books[mob.kind as BossKind];
        this.label = mob.nameData.name;
    }
    private get now() { return this.zone.game.tick; }
    private get pit() { return this.mob.kind==="champion" ? this.mob as Champion : undefined; }
    private get last() { return this.phase===(this.mob.rarity===7 ? 4 : 3); }
    public get resting() { return this.now<this.restingUntil; }
    public get busy() { return this.resting || this.moves.length>0; }
    public get holds() { return this.resting || !!this.moves[0]?.holds; }
    public get charging() { return !!this.moves[0]?.charging; }
    public get replacesContact() { return this.resting || !!this.moves[0]?.replacesContact; }
    public show(action = "") { this.mob.nameData.name = action ? `${this.label}:${action}` : this.label; }
    public leave(item: Ground) {
        for (const g of this.ground) if (!g.hash) this.ground.delete(g);
        this.ground.add(item);
    }
    public burn(tank: LivingEntity) {
        if (this.now<(this.burnt.get(tank) ?? 0)) return false;
        this.burnt.set(tank,this.now+booster.fire.interval);
        return true;
    }
    public makeRoom() {
        if (this.mob.followers.size<catalog.superSkills.maxShots) return;
        const shots = [...this.mob.followers].filter(m=>m.isProjectile() && alive(m));
        if (shots.length>=catalog.superSkills.maxShots) (shots.find(m=>m.kind!=="mine") ?? shots[0]).destroy(false);
    }
    private inside(p: Point) {
        if (!this.pit) return this.zone.map.inBossArena(p.x,p.y);
        const biome = this.zone.map.at(p.x,p.y)?.area.biome;
        return biome==="track" || biome==="court";
    }
    private inRange(tank: LivingEntity) {
        if (!alive(tank)) return false;
        const p = at(tank);
        if (this.zone.domeGrid.at(p.x,p.y)) return false;
        return this.pit ? this.inside(p) : this.zone.map.inBossArena(p.x,p.y,catalog.arena.margin);
    }
    public present(tank: LivingEntity) { return this.zone.targets.includes(tank) && this.inRange(tank); }
    public nearest(count: number, from = this.mob) {
        const tanks = this.zone.targets.filter(t=>this.inRange(t) && from.nearest(Infinity,[t]));
        return tanks.sort((a,b)=>distance(at(from),at(a))-distance(at(from),at(b))).slice(0,count);
    }
    public get inward() { return toward(at(this.mob),this.home); }
    /** Positive intersection of the ray with the leash. The Champion pursues across the court and track. */
    public room(p: Point, angle: number) {
        if (this.pit) return Infinity;
        const x = p.x-this.home.x, y = p.y-this.home.y, along = x*Math.cos(angle)+y*Math.sin(angle);
        return Math.max(0,Math.sqrt(Math.max(0,along*along+catalog.arena.leash**2-x*x-y*y))-along);
    }
    public limitPosition() {
        if (this.pit) return;
        const p = at(this.mob);
        if (distance(p,this.home)<=catalog.arena.leash) return;
        const q = offset(this.home,toward(this.home,p),catalog.arena.leash);
        this.mob.positionData.x = q.x;
        this.mob.positionData.y = q.y;
    }
    public landing(p: Point) {
        const r = this.mob.physicsData.size;
        return (this.pit ? this.inside(p) : distance(p,this.home)<=catalog.arena.leash) &&
            this.mob.clearPath(at(this.mob),p) && !this.zone.map.mobWalls.contact(p.x,p.y,r) &&
            !this.zone.domeGrid.at(p.x,p.y,r) && !solidContact(this.zone.game,p.x,p.y,r);
    }
    private cancel() {
        for (const move of this.moves) move.cancel();
        this.moves = [];
        this.current = undefined;
        this.target = undefined;
        this.heavy = false;
        this.mob.halt();
    }
    public interrupt(lift?: ApplyEffectOptions) {
        if (lift) { if (!this.lock.apply(this.now,lift)) return; }
        else this.lock.interrupt(this.now,this.mob);
        this.cancel();
    }
    private clear(reset = false) {
        this.cancel();
        if (reset) this.mob.special?.reset();
        else this.mob.special?.clearArena();
        this.pit?.leaveCourt();
        this.mob.clearSummons(true);
        for (const g of this.ground) if (g.hash) g.destroy(false);
        this.ground.clear();
        this.burnt = new WeakMap();
        this.engaged = this.inArena = this.detonationPending = false;
        this.restingUntil = 0;
        this.mob.recover();
        this.show();
    }
    public reset() {
        this.clear(true);
        this.ready = this.phase = this.remaining = 0;
        this.previous = undefined;
        this.lock = new SkillLock();
        this.cooldown.clear();
    }
    /** Before the independent Super clock, including ticks on which it owns the body. */
    public prepare(tick: number) {
        this.lock.lifted(tick);
        if (this.mob.jammed) this.interrupt();
        if (this.restingUntil && !this.resting) { this.restingUntil = 0; this.show(); }
        const changing = this.phase!==0 && this.phase!==this.mob.phase;
        if (!this.phase) this.remaining = this.draw(rules.heavy);
        this.phase = this.mob.phase;
        if (changing && this.pit) {
            this.cancel();
            this.pit.endBasic(true);
            this.previous = undefined;
            this.ready = tick;
        }
        const present = this.zone.targets.some(t=>this.inRange(t));
        const inside = present && this.zone.targets.some(t=>alive(t) && this.inside(t.positionData.values));
        const lost = this.target && (!this.present(this.target) || this.targetedInside && !this.inside(at(this.target)));
        if (lost || this.mob.special?.preyLost || !present || this.inArena && !inside) {
            if (this.engaged || this.mob.special?.active) this.clear();
            return true;
        }
        this.inArena = inside;
        this.engaged = true;
        return changing;
    }
    public pause() {
        if (this.ready>this.now) this.ready++;
        for (const [move,tick] of this.cooldown) if (tick>this.now) this.cooldown.set(move,tick+1);
    }
    private draw<T>(list: readonly T[]) { return list[Math.floor(this.zone.random()*list.length)]; }
    private eligible(c: Choice, tank: LivingEntity) {
        const p = at(tank), d = distance(at(this.mob),p), outside = !this.inside(p);
        if (this.phase<(c.phase ?? 1) || outside && !c.ranged) return false;
        if (c.band==="near" && d>rules.near || c.band==="mid-far" && d<=rules.near || c.band==="near-mid" && d>rules.far) return false;
        switch (c.move) {
            case Basic: return this.last || d<=(this.phase===1 ? catalog.champion.length : catalog.retiarius.range);
            case Reflect: return this.phase===1;
            case Leap: return this.landing(p);
            case Blink: return this.landing(offset(p,this.mob.aim(tank),summoner.blink.beyond));
            case Traps: return this.mob.traps().length<defender.traps.limit;
            default: return true;
        }
    }
    private choose(tank: LivingEntity): Choice[] {
        const allowed = this.book.filter(c=>this.eligible(c,tank));
        const ready = allowed.filter(c=>this.now>=(this.cooldown.get(c.move) ?? 0));
        const primary = ready.filter(c=>c.move!==this.previous);
        if (this.pit) {
            if (!primary.length) return [];
            const main = primary.find(c=>c.move===Basic) ?? this.draw(primary);
            return this.last && this.remaining ? [main,{move:Net,cooldown:0}] : [main];
        }
        if (!this.remaining) {
            const heavy = primary.filter(c=>c.role==="heavy");
            if (heavy.length) return [this.draw(heavy)];
            if (allowed.some(c=>c.role==="heavy")) return [];
        }
        const regular = primary.filter(c=>!c.role);
        if (this.last && regular.length) {
            // A compulsory accompaniment shares its cooldown but takes the main move's range.
            const lights = this.book.filter(c=>c.role==="light" && this.now>=(this.cooldown.get(c.move) ?? 0) &&
                (c.move!==Traps || this.mob.traps().length<defender.traps.limit));
            if (!lights.length) return [];
            const cubes = lights.find(c=>c.move===Cubes);
            const available = cubes ? regular : regular.filter(c=>c.move!==Blink);
            if (!available.length) return [];
            const main = this.draw(available);
            return [main,main.move===Blink && cubes ? cubes : this.draw(lights)];
        }
        const normal = primary.filter(c=>c.role!=="heavy");
        return normal.length ? [this.draw(normal)] : [];
    }
    private start(tank: LivingEntity, choices: Choice[]) {
        const main = choices[0];
        this.current = main.move;
        this.target = tank;
        this.targetedInside = this.inside(at(tank));
        this.heavy = main.role==="heavy" || !!this.pit && !this.remaining;
        for (const c of choices) this.cooldown.set(c.move,this.now+c.cooldown);
        if (main.move===Wyrm && [...this.mob.followers].some(m=>m.kind==="sandWyrm" && alive(m))) {
            this.moves = [new Rain(this,tank),new Pincer(this,tank,true)];
        } else this.moves = choices.map((c,i)=>new c.move(this,tank,i>0));
        this.mob.halt();
        for (const move of this.moves) move.start();
    }
    private finish() {
        this.moves = [];
        this.previous = this.current;
        this.current = undefined;
        this.target = undefined;
        const gap = rules.gap[this.phase===1 ? 0 : this.last ? 2 : 1];
        this.ready = this.now+(this.previous===Blink ? 0 : gap);
        if (this.heavy) {
            this.heavy = false;
            this.remaining = this.draw(rules.heavy);
            this.restingUntil = this.ready = this.now+rules.rest;
            this.mob.effects.stagger(this.now,rules.rest,rules.vulnerable);
            this.detonationPending = this.mob.kind==="defender" && !!this.mob.special;
            this.show(this.mob.kind==="defender" ? "exposed" : "rest");
            this.mob.halt();
        } else if (this.remaining) this.remaining--;
    }
    private approach(tank: LivingEntity) {
        if (this.pit) return this.pit.pursue(tank);
        const angle = this.mob.positionData.angle = this.mob.aim(tank), p = at(this.mob), d = distance(p,at(tank));
        const stepBack = this.mob.kind==="defender" && (this.previous===Quake || this.last) || this.previous===Jets || this.last && this.mob.kind==="fallenBooster";
        const delta = d-(stepBack ? rules.near+rules.speed : rules.keep), heading = delta<0 ? angle+Math.PI : angle;
        this.mob.move(heading,rules.speed,Math.min(Math.abs(delta),this.room(p,heading)));
    }
    private advance() {
        for (const move of this.moves) move.step();
        if (this.moves.some(m=>m.active)) return false;
        this.finish();
        return true;
    }
    public tick(tick: number) {
        if (!this.engaged) return this.mob.halt();
        if (this.resting) {
            this.mob.halt();
            if (this.detonationPending && (tick+catalog.superSkills.defender.warn>this.restingUntil || !this.mob.traps().length || this.mob.special?.trigger())) {
                this.detonationPending = false;
            }
            return;
        }
        if (this.mob.jammed || tick<this.lock.resume || this.mob.held) return this.mob.halt();
        if (this.moves.length && (!this.advance() || this.previous!==Blink)) return;
        const tank = this.nearest(1)[0];
        if (!tank) return this.mob.halt();
        if (tick<this.ready || !this.mob.clearPath(at(this.mob),at(tank))) return this.approach(tank);
        const choices = this.choose(tank);
        if (!choices.length) return this.approach(tank);
        this.start(tank,choices);
        this.advance();
    }
}
