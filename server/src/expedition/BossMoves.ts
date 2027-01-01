import { ANTHILL_MOVES } from "../../../shared/src/catalog/anthillMobs";
import { EXPEDITION as catalog, mobRadius, mobWallRadius, type BossKind } from "../../../shared/src/catalog/expedition";
import { isChampionCell } from "../../../shared/src/raceTrack";
import { PYRAMID_MOVES } from "../../../shared/src/catalog/pyramidMobs";
import type LivingEntity from "../Entity/Live";
import { StyleFlags } from "../Const/Enums";
import { solidContact } from "../Physics/SolidWalls";
import type { ApplyEffectOptions } from "../coretank/effects";
import { hasActiveDendroCores, triggerDendroCoresInCircle, triggerDendroCoresOnSegment } from "../coretank/elementCombat";
import type { Fields } from "./Fields";
import { Mark, Patch, Spear, type Ground, type GroundSpot } from "./Ground";
import type { Mob } from "./Mob";
import type { Champion } from "./PitMobs";
import type { Herald } from "./StormMobs";
import { oneImpact, raiseIce } from "./FrozenMoves";
import type { Torpedo } from "./FrozenMobs";
import { BeamSweep, RoundAttack, Dash, SkillLock, SuperSkill, Wave, alive, at, distance, inside, offset, ring, type Lane, type Point } from "./SuperSkills";

const rules = catalog.bossMoves;
const { guardian, summoner, defender, fallenOverlord: overlord, fallenBooster: booster, champion, herald, icebreaker: fleet, forgeheart: heart } = rules;
/** Their rest and their mark under a standing tank end with an interruption or a Super skill. */
const northern: ReadonlySet<string> = new Set<BossKind>(["herald","icebreaker","forgeheart","antqueen","pharaoh"]);
const turn = 2*Math.PI;
const toward = (a: Point,b: Point) => Math.atan2(b.y-a.y,b.x-a.x);
const end = (l: Lane) => offset(l.from,l.angle,l.length);
const row = (count: number,i: number) => i-(count-1)/2;

export abstract class Move extends RoundAttack {
    constructor(protected brain: BossMoves, protected target: LivingEntity, protected side = false) {
        super(brain.mob,brain.zone);
    }
    public get warn(): number { return 0; }
    public get charging(): boolean { return false; }
    /** True while active if flat fire should aim directly without velocity lead so players can use safe gaps. */
    public get aimDirect(): boolean { return false; }
    /** Its own hits stand in for the touch of the hull, also where it stops on top of a tank. */
    public get replacesContact(): boolean { return false; }
    public override get holds() { return !this.side && this.active; }
    public start() { this.cast(this.target); }
    public step() { if (this.active) this.advance(this.now); }
    protected get angle() { return this.mob.aim(this.target); }
    protected get pit() { return this.mob as Champion; }
    protected begin() {}
    protected override strike() { return true; }
    protected override hit(tank: LivingEntity, hit: number, from: GroundSpot = at(this.mob), moveKind?: string) {
        return super.hit(tank,hit*this.brain.damageShare,from,moveKind);
    }
    protected override body(...[kind,p,angle,hit,life,radius,look]: Parameters<RoundAttack["body"]>) {
        return super.body(kind,p,angle,hit*this.brain.damageShare,life,radius,look);
    }
    protected push(tank: LivingEntity, force: number) {
        const angle = this.mob.aim(tank);
        tank.applyExternalKnockback(force*Math.cos(angle),force*Math.sin(angle));
    }
    protected muzzle(angle: number, centre = this.origin) { return offset(centre,angle,this.mob.physicsData.size+rules.muzzle); }
    protected bullet(angle: number, speed: number, hit: number, p = this.muzzle(angle), life: number = catalog.ruins.life, radius = this.size("shell"), look = "") {
        const shot = this.body("shell",p,angle,hit,life,radius,look);
        if (shot) this.fly(shot,angle,speed,speed*life);
        return shot;
    }
    protected volley(count: number, speed: number, hit: number, angle = this.angle) {
        for (let i=0;i<count;i++) this.bullet(angle+turn*i/count,speed,hit);
    }
    protected seek(kind: "drone" | "cube", angle: number, prey = this.target, source = this.mob, share = 1, recall = false) {
        const { speed,lifetime,health } = rules.seek, since = this.now;
        const hit = (kind === "drone" ? rules.seek.droneHit : rules.seek.cubeHit) * share;
        const shot = this.body(kind,this.muzzle(angle,at(source)),angle,hit,lifetime);
        if (!shot) return;
        shot.scaleRoundHealth(health);
        shot.orders = () => {
            if (!alive(source) || !this.brain.present(prey)) return shot.destroy(false);
            const back = recall && this.now-since >= catalog.citadel.recall;
            if (back && distance(at(shot),this.origin) <= this.mob.physicsData.size+shot.physicsData.size+rules.recallMargin) return shot.destroy(false);
            const straight = recall && this.mob.phase === 4 && !back;
            const heading = straight ? angle : shot.aim(back ? this.mob : prey);
            shot.move(shot.positionData.angle = heading,speed*(back ? rules.recallSpeed : 1));
        };
        shot.orders();
        return shot;
    }
    protected launchLine(kind: "drone" | "cube" | "shell", line: Lane, speed: number, hit: number) {
        const shot = this.body(kind,line.from,line.angle,hit,Math.ceil(line.length/speed));
        if (shot) this.fly(shot,line.angle,speed,line.length);
    }
}

interface FlatFireSpec {
    count: number;
    speed: number;
    life?: number;
    hit: number;
    gap?: number;
    spread?: number;
    kind: "drone" | "shell";
    aimEach?: boolean;
    /** Ticks for which its lines are marked first. */
    warn?: number;
    /** Barrels this far to either side of the middle fire in turn along parallel lines. */
    twin?: number;
}

class FlatFire extends RoundAttack {
    /** With a warning, the lines stay where they were marked while the hull moves on. */
    private paths: Lane[] = [];
    public get warn() { return this.spec.warn ?? 0; }
    public override get holds() { return !this.warn && super.holds; }
    private fired = 0;
    constructor(private brain: BossMoves, private target: LivingEntity, private spec: FlatFireSpec, private lead: boolean) {
        super(brain.mob,brain.zone);
    }
    protected begin() {
        if (!this.warn) return;
        const { count,speed,spread,twin,gap = 0 } = this.spec, life = this.spec.life ?? catalog.ruins.life, reach = speed*life, r = this.size("shell"), centre = this.heading();
        const muzzle = offset(this.origin,centre,this.mob.physicsData.size+rules.muzzle);
        for (let i=0;i<count;i++) {
            if (twin===undefined) {
                const lane = this.flightPath(this.origin,centre+row(count,i)*spread!,reach,r);
                if (lane) this.paths.push(lane);
                continue;
            }
            const from = offset(muzzle,centre+Math.PI/2,i%2 ? twin : -twin), length = this.mob.reach(reach,r,from,centre);
            this.mark(`shot:${2*r}`,from,length,centre,this.warn+i*gap);
            this.paths.push({from,angle:centre,length,width:2*r});
        }
    }
    private heading() {
        return this.lead ? this.mob.lead(this.target,this.spec.speed,this.warn,at(this.mob)) : this.mob.aim(this.target);
    }
    private shot(angle: number, line?: Lane) {
        const life = this.spec.life ?? catalog.ruins.life, p = line?.from ?? offset(at(this.mob),angle,this.mob.physicsData.size+rules.muzzle);
        const shot = this.body(this.spec.kind,p,angle,this.spec.hit*this.brain.damageShare,life);
        if (shot) this.fly(shot,angle,this.spec.speed,line?.length ?? this.spec.speed*life);
    }
    private fireVolley() {
        if (!this.brain.present(this.target)) return false;
        if (this.spec.spread !== undefined) {
            const angle = this.heading();
            for (let i=0;i<this.spec.count;i++) this.shot(angle+row(this.spec.count,i)*this.spec.spread);
            this.fired = this.spec.count;
        } else {
            const line = this.paths[this.fired++];
            this.shot(line?.angle ?? this.heading(),line);
        }
        return true;
    }
    protected override strike() {
        if (this.warn && this.spec.spread !== undefined) {
            const life = this.spec.life ?? catalog.ruins.life;
            if (this.brain.present(this.target)) signalShots(this.paths,this.spec.speed,this.spec.hit*this.brain.damageShare,
                (line,hit)=>this.body("shell",line.from,line.angle,hit,life), this.fly.bind(this),
                this.mob.kind==="herald" ? "signal" : this.mob.kind==="antqueen" ? "acidshot" : this.mob.kind==="pharaoh" ? "sundisk" : "");
            return false;
        }
        return this.fireVolley();
    }
    protected override run(age: number) {
        if (!this.brain.present(this.target)) return false;
        if (this.fired>=this.spec.count) return false;
        if (age && age%(this.spec.gap ?? 1)===0) this.fireVolley();
        return this.fired<this.spec.count;
    }
    public fireNow() {
        this.cast(this.target);
        this.advance(this.now);
    }
    public step() { if (this.active) this.advance(this.now); }
    public pause() { if (this.active) this.postpone(1); }
}

class Quake extends Move {
    protected override get elementMove() { return this.mob.kind === "guardian" ? "guardian:quake" : this.mob.kind === "champion" ? "champion:quake" : "quake"; }
    private get radius() { return this.mob.physicsData.size+rules.quake.reach; }
    public override get warn() {
        // A preceding dash can leave a tank inside the hull for a few ticks.
        const nearest = Math.min(...this.zone.targets.map(t=>distance(this.origin,at(t))));
        return Math.max(rules.quake.warn,Math.floor((this.radius-nearest)/rules.dodgeSpeed)+1);
    }
    protected override begin() { this.circle(this.origin,this.radius); }
    protected override strike() {
        this.impact([this.origin],this.radius,this.mob.kind==="champion" ? champion.quake.hit : rules.quake.hit,t=>this.push(t,rules.quake.push));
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
            const line = this.lane(p,angle,speed*life,spacing,this.warn,"shot","full");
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
            const path = this.flightPath(slot.from,slot.angle,2*radius,size,true);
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
    protected override get elementMove() { return "summoner:rain"; }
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
            const line = this.flightPath(start,angle,length,this.size("cube"),true);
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

class Rotation extends Move {
    private heading = this.angle;
    private direction = 1;
    public override get warn() { return summoner.rotation.warn; }
    protected override begin() {
        this.heading = this.angle;
        this.direction = this.zone.random()<.5 ? -1 : 1;
        const { arms,width } = summoner.rotation, length = this.reachFor(summoner.rotation.length);
        for (let i=0;i<(this.mob.phase>=2 ? arms : 1);i++) this.lane(this.origin,this.heading+i*Math.PI,length,width,this.warn,"shot","full");
    }
    protected override run(age: number) {
        const { lasts,interval,turn,arms,speed,life,hit } = summoner.rotation;
        if (age>=lasts) return false;
        if (!(age%interval)) {
            const count = this.mob.phase>=2 ? arms : 1;
            for (let i=0;i<count;i++) {
                const angle = this.heading + this.direction*age*turn + (i ? Math.PI : 0);
                const shot = this.body("shell",this.muzzle(angle),angle,hit,life);
                if (shot) this.fly(shot,angle,speed,speed*life);
            }
        }
        return true;
    }
}

abstract class Jump extends Move {
    private down = false;
    /** Nobody touches it before it lands. From then on its hull squeezes tanks out and hurts them as ever. */
    public override get replacesContact() { return !this.down; }
    protected land(p: Point, radius: number, hit: number, push = 0) {
        if (!this.brain.landing(p)) return false;
        this.mob.positionData.x = p.x;
        this.mob.positionData.y = p.y;
        this.down = true;
        this.mob.onLanding();
        this.impact([p],radius,hit,push ? t=>this.push(t,push) : undefined);
        return true;
    }
}

class Blink extends Jump {
    protected override get elementMove() { return "summoner:blink"; }
    public override get warn() { return summoner.blink.fade+summoner.blink.warn; }
    private get radius() { return this.reachFor(summoner.blink.radius); }
    private spot = offset(at(this.target),this.angle,this.reachFor(summoner.blink.beyond));
    protected override warning(left: number) {
        const { fade,warn } = summoner.blink;
        this.mob.styleData.opacity = Math.max(0,(left-warn)/fade);
        if (left===warn) this.circle(this.spot,this.radius,warn);
    }
    protected override strike() {
        this.land(this.spot,this.radius,summoner.blink.hit,rules.quake.push);
        return false;
    }
    protected override end() { this.mob.styleData.opacity = 1; }
}

function livingWyrms(boss: Mob): Mob[] {
    return [...boss.followers].filter(m => m.kind === "sandWyrm" && alive(m));
}

class Wyrm extends Move {
    public override get warn() { return summoner.wyrm.warn; }
    private spots: Point[] = [];
    private get childRarity() { return Math.max(0, this.mob.rarity - 1); }
    protected override begin() {
        const { attempts, count, limit } = summoner.wyrm;
        const existing = livingWyrms(this.mob);
        for (const head of existing) this.children.add(head);
        const want = Math.max(0, Math.min(count, limit - existing.length));
        if (!want) return;
        const r = mobRadius("sandWyrm", this.childRarity);
        this.spots = this.places(this.origin, this.mob.physicsData.size + r, r, want, attempts);
        for (const spot of this.spots) this.circle(spot, r, this.warn, "spawn");
    }
    protected override strike() {
        const { attempts, limit } = summoner.wyrm, rarity = this.childRarity;
        for (const spot of this.spots) {
            if (!this.mob.clearPath(this.origin, spot)) continue;
            const head = this.summon("sandWyrm", spot, limit, rarity);
            if (!head) continue;
            const { min, max } = catalog.wyrm, r = head.physicsData.size, n = min + Math.floor(this.zone.random() * (max - min + 1));
            const tail: Point[] = [];
            let p = spot;
            for (let i = 1; i < n; i++) {
                const next = this.places(p, r * rules.wyrmSpacing, r, 1, attempts)[0];
                if (!next) break;
                tail.push(next);
                p = next;
            }
            head.growTail(tail);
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
            this.circle(p,radius,this.warn,"drop");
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
    protected override get elementMove() { return "defender:cannon"; }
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
            if (age===follow) aim.mark = this.mark(`shot:${2*radius}:full`,this.origin,length,aim.angle,warn);
            if (age===this.warn && aim.mark) {
                const shot = this.bullet(aim.angle,speed,hit,this.origin,catalog.ruins.life,radius);
                if (shot) {
                    shot.elementMove = "defender:cannon";
                    shot.onWallHit = () => {
                        const from = offset(at(shot),aim.angle,-speed);
                        const to = offset(from,aim.angle,shot.reach(speed,radius,from,aim.angle));
                        this.impact([to],blast,splash);
                    };
                }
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
            if (this instanceof DoubleSweep) {
                if (!(age%defender.reverse.interval)) for (const side of [-1,1]) this.bullet(this.heading+side*delta,catalog.ruins.speed,defender.reverse.hit);
            } else if (!(age%defender.sweep.interval[this.mob.phase-1])) {
                this.bullet(this.heading+delta,catalog.ruins.speed,defender.sweep.hit);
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
        const count = overlord.tide.count[this.mob.phase-1] ?? overlord.tide.count[overlord.tide.count.length-1];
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
        if (prey) slot.path = this.flightPath(at(drone),drone.positionData.angle = drone.aim(prey),length,drone.physicsData.size,true);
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
        const { count,lasts } = overlord.escort, radius = this.reachFor(overlord.escort.radius);
        for (let i=0;i<count;i++) {
            const angle = this.angle+turn*i/count;
            const drone = this.body("drone",offset(this.origin,angle,radius),angle,catalog.species.drone.damage,lasts);
            if (!drone) continue;
            drone.orders = () => drone.halt();
            this.guards.push({drone,angle});
        }
    }
    protected override run(age: number) {
        const { spin,interval,speed,hit,lasts } = overlord.escort, radius = this.reachFor(overlord.escort.radius);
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
        const { attempts,count,hp,share,fade,lasts,drones } = overlord.copies, spacing = this.reachFor(overlord.copies.spacing);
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
                copy.move(copy.positionData.angle = copy.aim(target),rules.speed,Math.max(0,distance(at(copy),at(target))-copy.reachFor(rules.keep)));
            };
            launch(copy);
        }
        return false;
    }
}

/** A leg starts at its advertised origin. Only the part inside the leash is shown. Every touch counts, so its warning lets the whole hull of the target out of the lane. */
export abstract class Charges extends Move {
    protected get pace(): number { return rules.dashSpeed; }
    protected abstract readonly spec: { warn: number; length: number };
    protected abstract count: number;
    protected leg = 0;
    protected paths: Lane[] = [];
    protected dash?: Dash;
    protected wall = false;
    private next = 0;
    private previous?: Point;
    public override get charging() { return !!this.dash; }
    public override get holds() { return super.holds && !this.dash; }
    public override get warn() { return this.duration; }
    protected get duration(): number { return this.mob.dodgeTicks(this.target,this.spec.warn); }
    protected get heading() { return this.angle; }
    protected get delay(): number { return 0; }
    protected get dashElementMove(): string | undefined { return undefined; }
    private setDashElement(on: boolean) {
        const move = this.dashElementMove;
        if (!move) return;
        if (on) this.mob.elementMove = move;
        else if (this.mob.elementMove === move) this.mob.elementMove = undefined;
    }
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
            this.dash = new Dash(this.mob,this.zone,line,true);
            this.setDashElement(true);
            this.mob.halt();
            this.previous = undefined;
            if (this.mob.kind==="fallenBooster" && line.length) this.mob.special?.trigger(this.target);
        }
        const stuck = this.previous && distance(this.previous,this.origin)<.001;
        this.previous = this.origin;
        const moving = this.dash.step(this.pace);
        this.reached(line);
        if (moving && !stuck && !this.mob.held) return true;
        this.dash.stop();
        this.dash = undefined;
        this.setDashElement(false);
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
    protected override end() { this.dash?.stop(); this.dash = undefined; this.setDashElement(false); }
}

class ReturnDash extends Charges {
    protected spec = guardian.returnDash;
    protected count = this.spec.count;
    protected override get duration() { return this.mob.dodgeTicks(this.target,this.leg ? this.spec.again : this.spec.warn); }
    protected override get delay() { return this.spec.pause; }
}

class Chain extends Charges {
    protected spec = guardian.chain;
    protected count = this.mob.phase>=3 ? this.spec.last : this.spec.count;
    protected override stopped() {
        const { shells,speed,shellHit } = this.spec;
        this.volley(shells,speed,shellHit);
        return false;
    }
}

abstract class BurningDash extends Charges {
    protected override get elementMove() { return "fallenBooster:wave"; }
    private nextFire = 0;
    private wave?: Wave;
    private crash = 0;
    protected override reached(line: Lane) {
        const { spacing,radius,lasts,hit } = booster.fire;
        while (this.nextFire<=distance(line.from,this.origin)) {
            const p = offset(line.from,line.angle,this.nextFire);
            this.brain.leave(new Patch(this.zone,"fire",p,radius,lasts,this.mob,(tank,from)=>{
                if (this.brain.burn(tank)) this.hit(tank,hit,from,"fallenBooster:fire");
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
        const wave = this.wave;
        if (!wave) return super.run(age);
        const { radius,lasts,hit,stop } = booster.wave, dt = this.now-this.crash;
        if (dt<=lasts) {
            const waveR = radius*dt/lasts;
            wave.advance(this.zone.targets,waveR,tank=>this.hit(tank,hit));
            if (waveR > 0 && hasActiveDendroCores(this.zone.game)) {
                const prevR = Math.max(0, radius*(dt-1)/lasts);
                triggerDendroCoresInCircle(this.zone.game, this.mob, this.origin.x, this.origin.y, waveR, this.now, {
                    moveKind: "fallenBooster:wave",
                    minRadius: prevR,
                    exclude: (cx, cy) => wave.inGap(cx, cy),
                });
            }
        }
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
        const room = this.zone.isSpiral
            ? this.mob.reach(this.spec.length, this.mob.physicsData.size, p, angle, true)
            : this.brain.room(p, angle);
        if (room < this.spec.length) return;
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
    protected override get elementMove() { return "fallenBooster:jets"; }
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
            const shot = this.bullet(angle,speed,hit,this.muzzle(angle,this.side ? this.startPoint : this.origin));
            if (shot) shot.elementMove = "fallenBooster:jets";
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
    protected override begin() { this.circle(this.centre,catalog.champion.radius,this.warn,"hold"); }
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
        const length = this.reachFor(champion.spear.length), angle = this.mob.positionData.angle = this.angle;
        const reach = this.mob.reach(length,this.mob.physicsData.size,this.origin,angle,true);
        this.line = this.lane(this.origin,angle,reach,this.size("bolt")*2,this.warn,"shot","full");
    }
    protected override strike() {
        const { speed,hit } = champion.spear;
        const bolt = this.bolt = this.body("bolt",this.origin,this.line.angle,hit,Math.ceil(this.line.length/speed)+1);
        if (!bolt) return false;
        bolt.elementMove = "champion:spear";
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
        const elapsed = age-this.landed-pause, r = this.reachFor(radius);
        if (!elapsed) this.circle(p,r,land);
        if (elapsed<land) return true;
        this.land(p,r,impact);
        return false;
    }
    protected override end() {
        if (this.bolt?.hash) this.bolt.destroy(false);
        if (this.stake?.hash) this.stake.destroy(false);
    }
}

class Leap extends Jump {
    protected override get elementMove() { return "champion:leap"; }
    private spot = at(this.target);
    private lines: Lane[] = [];
    private get radius() { return this.reachFor(champion.leap.radius); }
    public override get warn() { return champion.leap.warn; }
    protected override begin() { this.circle(this.spot,this.radius); }
    protected override strike() {
        const { hit,count,length,width,crack } = champion.leap, len = this.reachFor(length);
        if (!this.land(this.spot,this.radius,hit,champion.leap.push)) return false;
        for (let i=0;i<count;i++) this.lines.push(this.lane(this.spot,i*turn/count,len,width,crack));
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
            const shard = this.bullet(angle,catalog.mirror.speed,catalog.species.shell.damage,p,catalog.mirror.life,undefined,"glass");
            if (!shard) return;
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

/** At point-blank range multiple barrels can cover the same hull. One fan hits it once. */
function signalShots(paths: Lane[],speed: number,hit: number,make: (path: Lane,hit: number)=>Mob | undefined,
                     fly: (shot: Mob,a: number,speed: number,length: number)=>void,look = "signal") {
    const intercept = oneImpact();
    for (const path of paths) {
        const shot = make(path,hit);
        if (!shot) continue;
        if (look) shot.setLook(look);
        shot.onHullHit = intercept;
        fly(shot,path.angle,speed,path.length);
    }
}

class Signal extends Move {
    public override get warn() { return herald.signal.warn; }
    private paths: Lane[] = [];
    protected override begin() {
        const { angles,speed } = herald.signal;
        for (const degrees of angles) {
            const a = this.angle+degrees*Math.PI/180;
            const line = this.flightPath(this.origin,a,speed*catalog.ruins.life,this.size("shell"));
            if (line) this.paths.push(line);
        }
    }
    protected override strike() {
        const { speed,hit } = herald.signal;
        if (this.brain.present(this.target)) signalShots(this.paths,speed,hit,
            (line,damage)=>this.body("shell",line.from,line.angle,damage,catalog.ruins.life),this.fly.bind(this));
        return false;
    }
}

/** The muzzle positions and angles stay fixed while the hull manoeuvres. */
class Broadside extends Move {
    protected override get elementMove() { return "icebreaker:broadside"; }
    private finishing = false;
    public override get warn() { return this.finishing ? fleet.ice.warn : fleet.broadside.warn; }
    private paths: Lane[] = [];
    protected override begin() {
        if (this.finishing) return;
        const { spread } = fleet.broadside, arm = this.reachFor(fleet.broadside.offset), heading = this.angle;
        for (const side of [-1,1]) {
            const p = offset(this.origin,heading+Math.PI/2,arm*side), angle = toward(p,at(this.target));
            for (const i of [-1,1]) this.aimTorpedo(p,angle+i*spread/2);
        }
    }
    public fan(angle: number) {
        this.finishing = true;
        this.start();
        const { shells,spread } = fleet.full;
        for (let i=0;i<shells;i++) this.aimTorpedo(this.origin,angle+row(shells,i)*spread);
    }
    private aimTorpedo(p: Point,angle: number) {
        if (!this.mob.clearPath(this.origin,p)) return;
        const line = this.flightPath(p,angle,fleet.broadside.length,this.size("torpedo"));
        if (line) this.paths.push(line);
    }
    public release() {
        const { hit,peak } = fleet.broadside, intercept = oneImpact();
        for (const {from,angle,length} of this.paths) {
            const shot = this.body("torpedo",from,angle,hit,1);
            if (!shot) continue;
            shot.elementMove = "icebreaker:broadside";
            shot.onHullHit = intercept;
            (shot as Torpedo).launch(peak/hit,length);
        }
    }
    protected override strike() { if (this.brain.present(this.target)) this.release(); return false; }
}

class DeckGuns extends Move {
    protected override get elementMove() { return "icebreaker:twin"; }
    public override get warn() { return fleet.twin.warn; }
    private sites: Point[] = [];
    protected override begin() {
        const { targets,offset:spread,radius } = fleet.twin;
        for (const tank of this.brain.nearest(targets)) for (const side of [-1,1]) {
            const p = offset(at(tank),this.mob.aim(tank),side*spread);
            if (this.blocked(p,0,true) || !this.mob.clearPath(this.origin,p)) continue;
            this.sites.push(p);
            this.circle(p,radius,this.warn,"drop");
            this.lob(this.origin,p,this.warn);
        }
    }
    protected override strike() {
        const { radius,hit,freeze } = fleet.twin;
        if (!this.brain.present(this.target)) return false;
        this.impact(this.sites.filter(p=>this.mob.clearPath(this.origin,p)),radius,hit,t=>t.applyEffect("freeze",{amount:freeze}));
        return false;
    }
}

class Curtain extends Move {
    protected override get elementMove() { return "herald:curtain"; }
    public override get warn() { return herald.curtain.warn; }
    private points: Point[] = [];
    protected override begin() {
        const { count,spacing,depth,radius,gap } = herald.curtain, centre = at(this.target);
        for (let i=0;i<count;i++) {
            const j = i-Math.floor(count/2), p = offset(offset(centre,this.angle+Math.PI/2,j*spacing),this.angle,(i+1)%2*depth);
            if (this.blocked(p,0,true) || !this.mob.clearPath(this.origin,p)) continue;
            this.points[i] = p;
            this.circle(p,radius,this.warn+i*gap);
        }
    }
    protected override run(age: number) {
        const { count,radius,gap,hit } = herald.curtain, p = this.points[age/gap];
        if (p && this.mob.clearPath(this.origin,p)) this.impact([p],radius,hit);
        return age<(count-1)*gap;
    }
}

class RelayLink extends Move {
    protected override get elementMove() { return "herald:link"; }
    public override get warn() { return herald.link.warn; }
    private pylons: Mob[] = [];
    private centre = at(this.target);
    private heading = this.angle+Math.PI/2;
    private line?: Mark;
    private sweep = new BeamSweep();
    private struck = new WeakSet<LivingEntity>();
    private sites(a: number) {
        const { spacing } = herald.link, size = mobRadius("relay",this.mob.rarity);
        const points = [-1,1].map(sign=>offset(this.centre,a,sign*spacing/2));
        if (points.some((p,i)=>this.blocked(p,size) || !this.mob.clearPath(this.pylons[i] ? at(this.pylons[i]) : this.origin,p))) return;
        if (this.mob.reach(spacing,herald.link.width/2,points[0],a)<spacing-.01) return;
        return points;
    }
    protected override begin() {
        const { spacing,width } = herald.link;
        if (this.zone.isSpiral) {
            const pad = spacing / 2 + mobWallRadius(mobRadius("relay", this.mob.rarity)) + 20;
            const maxX = Math.max(0, this.zone.map.width / 2 - pad);
            const maxY = Math.max(0, this.zone.map.height / 2 - pad);
            this.centre = {
                x: Math.max(-maxX, Math.min(maxX, this.centre.x)),
                y: Math.max(-maxY, Math.min(maxY, this.centre.y)),
            };
        }
        const points = this.sites(this.heading);
        if (!points) return;
        for (const p of points) {
            const unit = this.zone.spawnMob("relay",this.mob.rarity,p.x,p.y);
            this.mob.adopt(unit);
            unit.nameData.name += ":link";
            unit.sweep(true);
            unit.onRoundEnd = ()=>{
                this.pylons = this.pylons.filter(m=>m!==unit);
                this.cancel();
            };
            this.pylons.push(unit);
        }
        this.mark(`lane:${width}:wire`,points[0],spacing,this.heading,this.warn);
        const half = herald.link.turn/2;
        for (const a of [this.heading,this.heading+Math.PI]) this.mark(`sector:${half}`,this.centre,spacing/2,a+half*Math.PI/180,this.warn);
    }
    protected override warning() {
        if (!this.pylons.length || this.pylons.some(m=>!alive(m) || m.jammed) || !this.sites(this.heading)) this.cancel();
    }
    protected override run(age: number) {
        const { turn,lasts,spacing,width,hit,silence } = herald.link;
        if (age>=lasts || !this.pylons.length || this.pylons.some(m=>!alive(m) || m.jammed)) return false;
        const angle = this.heading+age/(lasts-1)*turn*Math.PI/180, points = this.sites(angle);
        if (!points) return false;
        this.pylons.forEach((m,i)=>{ m.positionData.x = points[i].x; m.positionData.y = points[i].y; });
        const from = points[0], line = this.line ??= this.mark(`lane:${width}:live`,from,spacing,angle,lasts);
        line.positionData.x = from.x;
        line.positionData.y = from.y;
        line.positionData.angle = angle;
        const lane: Lane = {from,angle,length:spacing,width}, swept = this.sweep.crossed(this.zone.targets,lane);
        for (const tank of this.zone.targets.slice()) {
            if (this.struck.has(tank) || (!inside(lane,at(tank)) && !swept.has(tank)) || !this.hit(tank,hit,from)) continue;
            this.struck.add(tank);
            tank.applyEffect("silence",{durationSec:silence/25});
        }
        if (hasActiveDendroCores(this.zone.game)) {
            triggerDendroCoresOnSegment(this.zone.game, this.mob, from.x, from.y, points[1].x, points[1].y, width * 0.5, this.now, {
                moveKind: "herald:link",
            });
        }
        return true;
    }
    protected override end() {
        for (const m of this.pylons) {
            m.onRoundEnd = undefined;
            if (alive(m)) m.destroy(false);
        }
        this.pylons = [];
        this.line = undefined;
    }
}

class BroadcastSweep extends Move {
    protected override get elementMove() { return "herald:sweep"; }
    public override get warn() { return herald.sweep.warn; }
    private heading = this.angle;
    private beams: Mark[] = [];
    private sweeps = [new BeamSweep(),new BeamSweep()];
    private struck = new WeakSet<LivingEntity>();
    protected override begin() {
        const { turn } = herald.sweep, length = this.reachFor(herald.sweep.length);
        for (const a of [this.heading,this.heading+Math.PI]) this.mark(`sector:${turn/2}`,this.origin,length,a,this.warn);
    }
    protected override run(age: number) {
        const { turn,width,lasts,hit } = herald.sweep, length = this.reachFor(herald.sweep.length);
        if (age>=lasts) return false;
        const from = this.origin, a = this.mob.positionData.angle = this.heading+(age/(lasts-1)-.5)*turn*Math.PI/180;
        for (let i=0;i<2;i++) {
            const angle = a+i*Math.PI, reach = this.mob.reach(length,width/2,from,angle);
            const beam = this.beams[i] ??= this.mark(`lane:${width}:live`,from,reach,angle,lasts);
            beam.positionData.angle = angle;
            beam.physicsData.size = reach;
            const line: Lane = {from,angle,length:reach,width}, swept = this.sweeps[i].crossed(this.zone.targets,line);
            for (const tank of this.zone.targets.slice()) {
                if (!this.struck.has(tank) && (inside(line,at(tank)) || swept.has(tank)) && this.hit(tank,hit)) this.struck.add(tank);
            }
            if (reach > 0 && hasActiveDendroCores(this.zone.game)) {
                triggerDendroCoresOnSegment(this.zone.game, this.mob, from.x, from.y, from.x + reach * Math.cos(angle), from.y + reach * Math.sin(angle), width * 0.5, this.now, {
                    moveKind: "herald:sweep",
                });
            }
        }
        return true;
    }
}

class RailRush extends Charges {
    protected override get dashElementMove() { return "herald:rush"; }
    protected spec = herald.rush;
    protected count = 1;
    private nextPatch = 0;
    protected override get pace() { return this.spec.speed; }
    protected override reached(line: Lane) {
        const { radius,spacing,lasts,residual } = this.spec;
        while (this.nextPatch<=distance(line.from,this.origin)) {
            const p = offset(line.from,line.angle,this.nextPatch), since = this.now;
            this.nextPatch += spacing;
            if (this.blocked(p,0,true) || !this.mob.clearPath(line.from,p)) continue;
            this.brain.leave(new Patch(this.zone,"pit:circle:field:live",p,radius,lasts,this.mob,(tank,from)=>{
                if (this.now-since>=booster.fire.interval && this.brain.burn(tank)) this.hit(tank,residual,from);
            }));
        }
    }
}

class FinalOrder extends Move {
    protected override get elementMove() { return "herald:order"; }
    public override get warn() { return herald.order.warn; }
    private groups: Lane[][] = [];
    private centre = at(this.target);
    private heading = this.angle;
    private count = this.mob.phase>=3 ? herald.order.last : herald.order.rounds;
    private signal?: Signal;
    private preview(elapsed: number) {
        const { interval,width,spacing,length } = herald.order, i = elapsed/interval;
        if (i>=this.count || !Number.isInteger(i)) return;
        const lanes: Lane[] = this.groups[i] = [];
        for (const j of [-1,0,1]) {
            const p = offset(this.centre,this.heading+Math.PI/2,(j+i%2/2)*spacing);
            if (!this.mob.clearPath(this.origin,p) || this.blocked(p,0,true)) continue;
            for (const a of [this.heading,this.heading+Math.PI]) lanes.push(this.lane(p,a,length,width));
        }
    }
    protected override begin() {
        if (this.mob.phase>=3) {
            this.signal = new Signal(this.brain,this.target,true);
            this.signal.start();
        }
    }
    protected override warning(left: number) {
        this.preview(this.warn-left);
        this.signal?.step();
    }
    protected override run(age: number) {
        this.preview(age+this.warn);
        const { interval,hit } = herald.order, lanes = this.groups[age/interval];
        if (lanes) this.lanes(lanes.filter(l=>l.length && this.mob.clearPath(this.origin,l.from)),hit);
        return age<(this.count-1)*interval;
    }
    protected override end() { this.signal?.cancel(); }
}

class Wake extends Move {
    protected override get elementMove() { return "icebreaker:wake"; }
    public override get warn() { return fleet.wake.warn; }
    public override get holds() { return this.active && this.age+this.warn>=(fleet.wake.count-1)*fleet.wake.gap; }
    private back = this.angle+Math.PI;
    private mines = new Map<number,Mob>();
    private struck = new WeakSet<LivingEntity>();
    protected override warning(left: number) {
        const { gap,count,radius,speed,hit } = fleet.wake, age = this.warn-left;
        if (age>(count-1)*gap) return;
        if (age<(count-1)*gap) this.mob.move(this.back,speed,this.brain.room(this.origin,this.back));
        if (age%gap) return;
        const p = this.muzzle(this.back+Math.PI), mine = this.body("mine",p,0,hit,this.warn+2);
        if (!mine) return;
        mine.elementMove = "icebreaker:wake";
        mine.sweep(true);
        mine.orders = ()=>mine.halt();
        const mark = this.circle(p,radius);
        this.mines.set(age,mine);
        mine.onRoundEnd = ()=>{ this.mines.delete(age); mark.destroy(false); };
    }
    protected override run(age: number) {
        const { gap,count,radius,hit } = fleet.wake, mine = this.mines.get(age);
        if (mine && alive(mine)) {
            const p = at(mine);
            mine.destroy(false);
            for (const tank of this.zone.targets.slice()) {
                if (!this.struck.has(tank) && distance(p,at(tank))<=radius && this.hit(tank,hit,p)) this.struck.add(tank);
            }
        }
        return age<(count-1)*gap;
    }
    protected override end() { for (const mine of this.mines.values()) mine.destroy(false); }
}

function hullLane(mob: Mob,from: Point,angle: number,length: number): Lane {
    const reach = Math.min(length,mob.brain!.room(from,angle));
    return {from,angle,width:2*mob.physicsData.size,length:mob.reach(reach,mob.physicsData.size,from,angle,true)};
}

function wallIce(mob: Mob) { return [...mob.followers].filter(m=>m.kind==="icePillar" && alive(m)); }

/** Both finishers flash only surviving blocks. Destroying one also removes its lines. */
class Fracture extends RoundAttack {
    public get warn() { return fleet.ice.warn; }
    private lines = new Map<Mob,Lane[]>();
    protected begin() {}
    public light(target: LivingEntity, sides: number) {
        this.cast(target);
        const { speed,life } = fleet.ice;
        for (const block of wallIce(this.mob)) {
            const paths: Lane[] = [], marks: Mark[] = [], p = at(block), r = this.size("shell");
            block.nameData.name = block.nameData.name.replace(/:wall$/,":shatter");
            block.styleData.flags |= StyleFlags.isFlashing;
            for (let i=0;i<sides;i++) {
                const angle = block.positionData.angle+Math.PI/2+i*turn/sides;
                const length = this.mob.reach(speed*life,r,p,angle);
                if (!length) continue;
                paths.push({from:p,angle,length,width:r*2});
                marks.push(this.mark(`shot:${r*2}`,p,length,angle,this.warn));
            }
            this.lines.set(block,paths);
            block.onRoundEnd = ()=>{
                this.lines.delete(block);
                for (const mark of marks) mark.destroy(false);
            };
        }
    }
    public release(share: number) {
        const intercept = oneImpact();
        for (const [block,paths] of this.lines) {
            if (!alive(block)) continue;
            block.destroy(false);
            for (const path of paths) {
                const shot = this.body("shell",path.from,path.angle,fleet.ice.hit*share,1,undefined,"icicle");
                if (!shot) continue;
                shot.onHullHit = intercept;
                this.fly(shot,path.angle,fleet.ice.speed,path.length);
            }
        }
        this.cancel();
    }
    protected override end() {
        for (const block of this.lines.keys()) {
            block.onRoundEnd = undefined;
            block.styleData.flags &= ~StyleFlags.isFlashing;
            block.nameData.name = block.nameData.name.replace(/:shatter$/,":wall");
        }
        this.lines.clear();
    }
}

abstract class BreakThrough extends Charges {
    protected count: number = 1;
    protected override get pace() { return fleet.ram.speed; }
    private pair = 0;
    private intercept = oneImpact();
    protected override draw(from: Point, angle: number) {
        const path = hullLane(this.mob,from,angle,this.spec.length);
        this.paths.push(path);
        this.mark(`dash:${path.width}`,from,path.length,angle,this.duration);
        this.pair = 0;
        this.intercept = oneImpact();
        if (this.spec!==fleet.ridges) for (let i=0;i<fleet.ram.pairs;i++) this.sides(path,i,true);
        return path;
    }
    private sides(path: Lane,i: number,preview: boolean) {
        const { pairs,flight,life,shard } = fleet.ram;
        const p = offset(path.from,path.angle,path.length*(i+1)/(pairs+1));
        for (const side of [-1,1]) {
            const angle = path.angle+side*Math.PI/2;
            if (preview) {
                const r = this.size("shell"), length = this.mob.reach(flight*life,r,p,angle);
                this.mark(`shot:${r*2}`,p,length,angle,this.duration);
            } else {
                const shot = this.bullet(angle,flight,shard,p,life,undefined,"icicle");
                if (shot) shot.onHullHit = this.intercept;
            }
        }
    }
    protected override reached(line: Lane) {
        if (this.spec===fleet.ridges || !line.length) return;
        const { pairs } = fleet.ram;
        while (this.pair<pairs && distance(line.from,this.origin)>=line.length*(this.pair+1)/(pairs+1)) this.sides(line,this.pair++,false);
    }
}

class IceRam extends BreakThrough {
    protected override get dashElementMove() { return "icebreaker:ram"; }
    protected spec = fleet.ram;
}

class Ridges extends BreakThrough {
    protected override get dashElementMove() { return "icebreaker:ridges"; }
    protected override get elementMove() { return "icebreaker:ridges"; }
    protected spec = fleet.ridges;
    private lands = 0;
    private sites: Point[] = [];
    protected override run(age: number): boolean {
        const { flight,radius,splash,lasts } = this.spec, side = this.reachFor(this.spec.offset);
        if (!this.lands) {
            if (super.run(age)) return true;
            const {from,angle} = this.paths[0], length = distance(from,this.origin);
            for (const sign of [-1,1]) {
                const row = offset(from,angle+Math.PI/2,side*sign);
                for (const f of this.spec.blocks) {
                    const p = offset(row,angle,length*f);
                    if (this.blocked(p,catalog.species.icePillar.radius) || !this.mob.clearPath(this.origin,p)) continue;
                    const walls = wallIce(this.mob);
                    if (walls.some(m=>distance(p,at(m))<2*m.physicsData.size)) continue;
                    if (walls.length>=fleet.ice.limit) walls[0].destroy(false);
                    raiseIce(this.zone,this.mob,p,lasts,true).positionData.angle = angle;
                }
                for (const f of this.spec.bombs) {
                    const p = offset(row,angle,length*f);
                    if (this.blocked(p,0,true) || !this.mob.clearPath(this.origin,p)) continue;
                    this.sites.push(p);
                    this.circle(p,radius,flight,"drop");
                    this.lob(this.origin,p,flight);
                }
            }
            this.lands = this.now+flight;
        }
        if (this.now<this.lands) return true;
        this.impact(this.sites.filter(p=>this.mob.clearPath(this.origin,p)),radius,splash);
        return false;
    }
}

class FullSteam extends BreakThrough {
    protected override get dashElementMove() { return "icebreaker:full"; }
    protected spec = fleet.full;
    protected override count = this.spec.count;
    private fracture?: Fracture;
    private volleyAt = 0;
    private torpedoes?: Broadside;
    protected override run(age: number): boolean {
        if (!this.fracture) {
            if (super.run(age)) return true;
            this.fracture = new Fracture(this.mob,this.zone);
            this.fracture.light(this.target,4);
            this.volleyAt = this.now+fleet.ice.warn;
            this.torpedoes = new Broadside(this.brain,this.target);
            this.torpedoes.fan(this.mob.positionData.angle = this.angle);
        }
        if (this.now<this.volleyAt) return true;
        this.fracture.release(this.brain.damageShare);
        this.torpedoes!.release();
        return false;
    }
    protected override end() {
        super.end();
        this.fracture?.cancel();
        this.torpedoes?.cancel();
    }
}

/** Reposition during the warning, with no hull hit on the connecting turns. */
export class FrozenChannel extends SuperSkill {
    protected readonly spec = catalog.superSkills.icebreaker;
    private leg = 0;
    private heading = 0;
    private line!: Lane;
    private dash?: Dash;
    private next = 0;
    private finishAt = 0;
    private ticks = 0;
    private laid = 0;
    private previous?: Point;
    private fracture?: Fracture;
    public override get holds() { return this.active && !!this.fracture; }
    public override get replacesContact() { return this.active && !this.dash && !this.fracture; }
    protected override ready(target: LivingEntity) {
        const p = at(target);
        return this.zone.map.inBossArena(p.x,p.y) && this.mob.clearPath(at(this.mob),p);
    }
    protected begin(target: LivingEntity) {
        this.leg = 0;
        this.ticks = this.mob.dodgeTicks(target,this.warn);
        this.heading = toward(this.mob.brain!.anchor,at(target));
        this.finishAt = 0;
        this.drawLane();
    }
    private drawLane() {
        const { spacing,length } = this.spec, brain = this.mob.brain!;
        const mid = offset(brain.anchor,this.heading+Math.PI/2,(this.leg-1)*spacing);
        const angle = this.heading+(this.leg%2)*Math.PI, from = offset(mid,angle,-length/2);
        this.line = hullLane(this.mob,from,angle,length);
        this.mob.sweep(true);
        this.mob.halt();
        this.laid = 0;
        this.previous = undefined;
        this.next = this.now+this.ticks;
        this.mark(`dash:${this.line.width}`,from,this.line.length,angle,this.ticks);
    }
    private approach() {
        const p = at(this.mob), to = this.line.from, d = distance(p,to);
        this.mob.move(this.mob.positionData.angle = d<.1 ? this.line.angle : toward(p,to),this.spec.speed,d);
    }
    protected override warning() { this.approach(); }
    protected override strike() { return true; }
    protected override run() {
        if (this.fracture) {
            if (this.now<this.finishAt) return true;
            this.fracture.release(1);
            return false;
        }
        const { from,angle,length } = this.line, p = at(this.mob), { speed,lasts } = this.spec;
        if (this.now<this.next) { this.approach(); return true; }
        if (!this.dash) {
            if (distance(p,from)>this.spec.speed || this.blocked(from,this.mob.physicsData.size) || !this.mob.advanceTo(from)) return false;
            this.mob.halt();
            this.dash = new Dash(this.mob,this.zone,this.line,true);
        }
        const moving = this.dash.step(speed);
        const pieces = fleet.ice.blocks;
        while (this.laid<pieces.length && length && distance(p,from)>=length*pieces[this.laid]) {
            const site = offset(from,angle,length*pieces[this.laid++]);
            if (this.blocked(site,catalog.species.icePillar.radius) || !this.mob.clearPath(p,site)) continue;
            const walls = wallIce(this.mob);
            if (walls.length>=fleet.ice.limit) walls[0].destroy(false);
            raiseIce(this.zone,this.mob,site,lasts,true).positionData.angle = angle;
        }
        const stuck = this.previous && distance(this.previous,p)<.001;
        this.previous = p;
        if (moving && !stuck) return true;
        this.dash.stop();
        this.dash = undefined;
        if (++this.leg<3) this.drawLane();
        else {
            this.fracture = new Fracture(this.mob,this.zone);
            this.fracture.light(this.mob,2);
            this.finishAt = this.now+fleet.ice.warn;
        }
        return true;
    }
    protected override end(cut: boolean) {
        this.dash?.stop();
        this.dash = undefined;
        this.fracture?.cancel();
        this.fracture = undefined;
        this.mob.sweep(false);
        this.mob.halt();
        if (!cut && this.finishAt) this.mob.brain!.rest();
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
    relay?: number;
    ready?: (brain: BossMoves, target: LivingEntity) => boolean;
}
interface Stillness {
    point: Point;
    ticks: number;
    next: number;
    due?: number;
    mark?: Mark;
}
interface FlatCatalogSpec {
    interval: readonly number[];
    superInterval?: readonly number[];
    count: number | readonly number[];
    speed: number;
    life?: number;
    hit: number;
    gap?: number;
    spread?: number;
    warn?: number;
    twin?: number;
}
export const quake: Choice = { move:Quake, cooldown:rules.quake.cooldown, band:"near" };
const championQuake: Choice = { move:Quake, cooldown:champion.quake.cooldown, band:"near" };
const books: Record<BossKind,Choice[]> = {
    forgeheart: [],
    antqueen: [],
    pharaoh: [],
    herald: [
        { move:Signal, ...herald.signal, relay:0, role:"light", ranged:true },
        { move:Curtain, ...herald.curtain, relay:1, band:"mid-far", ranged:true },
        { move:RelayLink, ...herald.link, relay:2, band:"near-mid" },
        { move:BroadcastSweep, ...herald.sweep, phase:2, band:"mid-far", ranged:true },
        { move:RailRush, ...herald.rush, phase:2, band:"near-mid" },
        { move:FinalOrder, ...herald.order, role:"heavy" }, quake,
    ],
    icebreaker: [
        { move:Broadside, ...fleet.broadside, role:"light", ranged:true },
        { move:IceRam, ...fleet.ram, band:"mid-far" },
        { move:Wake, ...fleet.wake, band:"near-mid" },
        { move:Ridges, ...fleet.ridges, phase:2, band:"mid-far" },
        { move:DeckGuns, ...fleet.twin, phase:2, role:"light", band:"mid-far", ranged:true },
        { move:FullSteam, ...fleet.full, role:"heavy" }, quake,
    ],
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
        { move:Wyrm, ...summoner.wyrm, role:"heavy" },
        { move:Rotation, ...summoner.rotation, role:"heavy" }, quake,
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
        { move:Carts, ...champion.carts, phase:3, ranged:true }, championQuake,
    ],
};

export function registerBossBook(kind: BossKind, book: Choice[]) { books[kind] = book; }

export class BossMoves {
    public readonly label: string;
    private readonly book: Choice[];
    private moves: Move[] = [];
    private background: Move[] = [];
    private previous?: MoveClass;
    private lastHeavy?: MoveClass;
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
    private stillness = new WeakMap<LivingEntity,Stillness>();
    private flatVolleys: FlatFire[] = [];
    private flatReady = Infinity;
    private strafeSide = 0;
    private strafeUntil = 0;
    public heavy = false;
    constructor(public readonly mob: Mob, public readonly zone: Fields, private home: Point) {
        this.book = books[mob.kind as BossKind];
        this.label = mob.nameData.name;
    }
    private get now() { return this.zone.game.tick; }
    private get pit() { return this.mob.kind==="champion" ? this.mob as Champion : undefined; }
    private get last() { return this.phase===(this.mob.rarity===7 ? 4 : 3); }
    public get anchor() { return this.home; }
    public get damageShare() { return this.mob.rarity===7 && this.mob.kind!=="champion" ? rules.superShare : 1; }
    public get resting() { return this.now<this.restingUntil; }
    public get busy() { return this.resting || this.moves.length>0; }
    public get holds() { return this.resting || !!this.moves[0]?.holds; }
    public get charging() { return !!this.moves[0]?.charging; }
    public get replacesContact() { return this.resting || !!this.moves[0]?.replacesContact; }
    public show(action = "") { this.mob.nameData.name = action ? `${this.label}:${action}` : this.label; }
    public leave(item: Ground) {
        this.ground.add(item);
        item.onRemoved = ()=>this.ground.delete(item);
    }
    public burn(tank: LivingEntity) {
        if (this.now<(this.burnt.get(tank) ?? 0)) return false;
        this.burnt.set(tank,this.now+booster.fire.interval);
        return true;
    }
    public makeRoom() {
        if (this.mob.followers.size<rules.maxShots) return;
        const shots = [...this.mob.followers].filter(m=>m.isProjectile() && alive(m));
        if (shots.length>=rules.maxShots) (shots.find(m=>m.kind!=="mine") ?? shots[0]).destroy(false);
    }
    private inside(p: Point) {
        if (!this.pit) return this.zone.map.inBossArena(p.x,p.y);
        return isChampionCell(this.zone.map.at(p.x,p.y));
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
    public get inward() { return toward(at(this.mob), this.zone.isSpiral ? { x: 0, y: 0 } : this.home); }
    /** Positive intersection of the ray with the leash. The Champion and Spiral Bosses pursue across their full arena walls. */
    public room(p: Point, angle: number) {
        if (this.pit || this.zone.isSpiral) return Infinity;
        const x = p.x-this.home.x, y = p.y-this.home.y, along = x*Math.cos(angle)+y*Math.sin(angle);
        return Math.max(0,Math.sqrt(Math.max(0,along*along+catalog.arena.leash**2-x*x-y*y))-along);
    }
    public limitPosition() {
        if (this.pit || this.zone.isSpiral) return;
        const p = at(this.mob);
        if (distance(p,this.home)<=catalog.arena.leash) return;
        const q = offset(this.home,toward(this.home,p),catalog.arena.leash);
        this.mob.positionData.x = q.x;
        this.mob.positionData.y = q.y;
    }
    public landing(p: Point) {
        const r = this.mob.physicsData.size, wr = mobWallRadius(r);
        return ((this.pit || this.zone.isSpiral) ? this.inside(p) : distance(p,this.home)<=catalog.arena.leash) &&
            this.mob.clearPath(at(this.mob),p) && !this.zone.map.mobWalls.contact(p.x,p.y,wr) &&
            !this.zone.domeGrid.at(p.x,p.y,r) && !solidContact(this.zone.game,p.x,p.y,wr);
    }
    private cancel() {
        for (const move of [...this.moves,...this.background]) move.cancel();
        for (const volley of this.flatVolleys) volley.cancel();
        this.moves = [];
        this.background = [];
        this.flatVolleys = [];
        this.current = undefined;
        this.target = undefined;
        this.heavy = false;
        this.mob.halt();
    }
    public interrupt(lift?: ApplyEffectOptions) {
        if (lift) { if (!this.lock.apply(this.now,lift)) return; }
        else this.lock.interrupt(this.now,this.mob);
        this.cancel();
        if (northern.has(this.mob.kind)) this.resetStillness();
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
        this.stillness = new WeakMap();
        this.engaged = this.inArena = this.detonationPending = false;
        this.flatReady = Infinity;
        this.restingUntil = 0;
        this.mob.recover();
        this.show();
    }
    public reset() {
        this.clear(true);
        this.ready = this.phase = this.remaining = 0;
        this.previous = undefined;
        this.lastHeavy = undefined;
        this.lock = new SkillLock();
        this.cooldown.clear();
        this.flatReady = Infinity;
    }
    /** Before the independent Super clock, including ticks on which it owns the body. */
    public prepare(tick: number) {
        this.lock.lifted(tick);
        if (this.mob.jammed) this.interrupt();
        if (this.restingUntil && !this.resting) { this.restingUntil = 0; this.show(); }
        const changing = this.phase!==0 && this.phase!==this.mob.phase;
        if (!this.phase) this.remaining = this.draw(rules.heavy);
        this.phase = this.mob.phase;
        if (changing) {
            this.cancel();
            if (this.mob.kind==="herald") (this.mob as Herald).rebuild(1);
            if (this.mob.kind==="antqueen") this.mob.clearSummons();
            this.resetStillness();
            this.pit?.endBasic(true);
            this.previous = undefined;
            this.ready = tick;
            this.flatReady = tick+10;
        }
        const wasEngaged = this.engaged;
        const present = this.zone.targets.some(t=>this.inRange(t));
        const inside = present && this.zone.targets.some(t=>alive(t) && this.inside(t.positionData.values));
        const lost = this.target && (!this.present(this.target) || this.targetedInside && !this.inside(at(this.target)));
        if (lost || this.mob.special?.preyLost || !present || this.inArena && !inside) {
            if (this.engaged || this.mob.special?.active) this.clear();
            return true;
        }
        this.inArena = inside;
        this.engaged = true;
        if (!wasEngaged) this.flatReady = tick+10;
        return changing;
    }
    public pause() {
        if (this.resting && northern.has(this.mob.kind)) return;
        if (this.ready>this.now) this.ready++;
        for (const [move,tick] of this.cooldown) if (tick>this.now) this.cooldown.set(move,tick+1);
        this.flatReady++;
        for (const volley of this.flatVolleys) volley.cancel();
        this.flatVolleys = [];
        for (const move of this.background) move.cancel();
        this.background = [];
        this.resetStillness();
    }
    private draw<T>(list: readonly T[]) { return list[Math.floor(this.zone.random()*list.length)]; }
    private flatSpec(): FlatCatalogSpec | undefined {
        switch (this.mob.kind) {
            case "herald": return rules.fire.herald;
            case "guardian": return rules.fire.guardian;
            case "summoner": return rules.fire.summoner;
            case "defender": return rules.fire.defender;
            case "fallenOverlord": return rules.fire.fallenOverlord;
            case "fallenBooster": return rules.fire.fallenBooster;
            case "icebreaker": return rules.fire.icebreaker;
            case "forgeheart": return rules.fire.forgeheart;
            case "antqueen": return ANTHILL_MOVES.antqueen.fire;
            case "pharaoh": return PYRAMID_MOVES.pharaoh.fire;
            default: return undefined;
        }
    }
    private flatTarget() {
        return this.nearest(Infinity).find(tank=>this.mob.clearPath(at(this.mob),at(tank)));
    }
    private gapShot() {
        const move = this.moves[0];
        return move instanceof Barrage || move instanceof Pincer || move instanceof Surround || move instanceof DoubleSweep ||
            this.mob.kind==="herald" && (move instanceof FinalOrder || this.background.some(m=>m instanceof Signal)) ||
            !!move?.aimDirect;
    }
    private pauseFlat() {
        this.flatReady++;
        for (const volley of this.flatVolleys) volley.pause();
    }
    private stepBackground() {
        for (const move of this.background) move.step();
        this.background = this.background.filter(move=>move.active);
    }
    private stepFlat() {
        for (const volley of this.flatVolleys) volley.step();
        this.flatVolleys = this.flatVolleys.filter(volley=>volley.active);
    }
    private fireFlat(tick: number) {
        const spec = this.flatSpec();
        const warn = spec?.warn ?? 0;
        if (!spec || tick+warn<this.flatReady) return;
        const target = this.flatTarget();
        if (!target) return;
        const intervals = this.mob.rarity===7 && spec.superInterval ? spec.superInterval : spec.interval;
        const index = Math.min(this.phase-1,intervals.length-1);
        const count = typeof spec.count === "number" ? spec.count : spec.count[Math.min(this.phase-1,spec.count.length-1)];
        const volley = new FlatFire(this,target,{
            count, speed:spec.speed, life:spec.life, hit:spec.hit, gap:spec.gap, spread:spec.spread, warn:spec.warn, twin:spec.twin,
            kind:this.mob.kind==="fallenOverlord" ? "drone" : "shell",
        },!this.gapShot());
        this.flatVolleys.push(volley);
        volley.fireNow();
        this.flatReady = tick+warn+intervals[index];
    }
    private pauseStillness() {
        for (const tank of this.zone.targets) {
            const state = this.stillness.get(tank);
            if (!state) continue;
            if (state.mark) state.mark.extend(1);
            if (state.due !== undefined) state.due++;
        }
    }
    private updateStillness() {
        const { distance: limit, wait, repeat, warn, radius, hit } = rules.stillness;
        for (const tank of this.zone.targets) {
            if (!this.inRange(tank) || !this.inside(at(tank))) {
                const old = this.stillness.get(tank);
                old?.mark?.destroy(false);
                this.stillness.delete(tank);
                continue;
            }
            const current = at(tank);
            let state = this.stillness.get(tank);
            if (!state || distance(state.point,current)>limit || this.mob.kind==="herald" && state.mark && !state.mark.hash && this.now>(state.due ?? 0)) {
                state?.mark?.destroy(false);
                state = { point:current, ticks:0, next:0 };
                this.stillness.set(tank,state);
            }
            state.ticks++;
            if (state.mark && state.due !== undefined && this.now>=state.due) {
                if (distance(state.point,current)<=radius) this.mob.blow(tank,hit*this.damageShare*catalog.damage[this.mob.rarity],state.point,1,"stillness");
                state.mark.destroy(false);
                state.mark = undefined;
                state.due = undefined;
                state.next = this.now+repeat-warn;
            }
            if (!state.mark && state.ticks>=wait && this.now>=state.next) {
                state.mark = new Mark(this.zone,"circle",state.point,radius,0,warn,this.mob);
                this.leave(state.mark);
                state.due = this.now+warn;
            }
        }
    }
    private resetStillness() {
        for (const tank of this.zone.targets) this.stillness.get(tank)?.mark?.destroy(false);
        this.stillness = new WeakMap();
    }
    private eligible(c: Choice, tank: LivingEntity) {
        const p = at(tank), d = distance(at(this.mob),p), outside = !this.inside(p);
        const near = this.mob.reachFor(rules.near), far = this.mob.reachFor(rules.far);
        if (this.phase<(c.phase ?? 1) || outside && !c.ranged) return false;
        if (c.relay!==undefined && this.background.some(m=>m.constructor===c.move)) return false;
        if (c.band==="near" && d>near || c.band==="mid-far" && d<=near || c.band==="near-mid" && d>far) return false;
        if (c.ready && !c.ready(this,tank)) return false;
        switch (c.move) {
            // Out of its reach it would only hold the Boss up
            case Quake: return d<=this.mob.physicsData.size+rules.quake.reach;
            case Basic: return this.last || d<=this.mob.reachFor(this.phase===1 ? catalog.champion.length : catalog.retiarius.range);
            case Reflect: return this.phase===1;
            case Leap: return this.landing(p);
            case Blink: return this.landing(offset(p,this.mob.aim(tank),this.mob.reachFor(summoner.blink.beyond)));
            case Traps: return this.mob.traps().length<defender.traps.limit;
            default: return true;
        }
    }
    private choose(tank: LivingEntity): Choice[] {
        const ready = this.book.filter(c=>this.eligible(c,tank) && this.now>=(this.cooldown.get(c.move) ?? 0));
        // Not the same one twice in a row, unless nothing else is left
        const fresh = (list: Choice[]) => {
            const others = list.filter(c=>c.move!==this.previous);
            return others.length ? others : list;
        };
        if (this.pit) {
            const primary = ready.filter(c=>c.move!==this.previous);
            if (!primary.length) return [];
            const main = primary.find(c=>c.move===Basic) ?? this.draw(primary);
            return this.last && this.remaining ? [main,{move:Net,cooldown:0}] : [main];
        }
        if (!this.remaining) {
            const heavy = ready.filter(c=>c.role==="heavy");
            if (heavy.length) {
                const alternate = heavy.filter(c=>c.move!==this.lastHeavy);
                return [this.draw(alternate.length ? alternate : heavy)];
            }
            // The others go on until one is ready
        }
        const regular = fresh(ready.filter(c=>!c.role));
        if (regular.length) {
            const main = this.draw(regular);
            // It takes the range of the main move. Only Cubes go with a Boss that is about to vanish
            const lights = this.book.filter(c=>(c.role==="light" || c.relay!==undefined && main.relay===undefined && this.eligible(c,tank)) && this.phase>=(c.phase ?? 1) &&
                (main.move!==Blink || c.move===Cubes) && this.now>=(this.cooldown.get(c.move) ?? 0) &&
                !this.background.some(move=>move.constructor===c.move) &&
                (c.move!==Traps || this.mob.traps().length<defender.traps.limit));
            if (!lights.length) return [main];
            return [main,this.draw(lights)];
        }
        const normal = fresh(ready.filter(c=>c.role==="light" && !this.background.some(move=>move.constructor===c.move)));
        return normal.length ? [this.draw(normal)] : [];
    }
    private start(tank: LivingEntity, choices: Choice[]) {
        const main = choices[0];
        this.current = main.move;
        this.target = tank;
        this.targetedInside = this.inside(at(tank));
        this.heavy = main.role==="heavy" || !!this.pit && !this.remaining;
        if (main.role==="heavy") this.lastHeavy = main.move;
        for (const c of choices) {
            const delay = c.relay===undefined ? c.cooldown : (this.mob as Herald).cooldown(c.relay,c.cooldown);
            this.cooldown.set(c.move,this.now+delay);
        }
        // A light one alone does not hold up what comes next. Jets move the hull itself
        const alone = main.role==="light" && main.move!==Jets;
        const attacks = main.move===Wyrm && livingWyrms(this.mob).length>=summoner.wyrm.limit ?
            [new Rain(this,tank),new Pincer(this,tank,true)] : choices.map((c,i)=>new c.move(this,tank,i>0 || alone));
        const beside = attacks.slice(alone ? 0 : 1);
        this.moves = alone ? [] : [attacks[0]];
        this.background.push(...beside);
        this.mob.halt();
        for (const move of attacks) move.start();
        for (const move of beside) move.step();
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
            this.rest();
        } else if (this.remaining) this.remaining--;
    }
    public rest() {
        const { kind } = this.mob;
        const rest = kind==="defender" ? defender.rest : kind==="herald" ? herald.rest : kind==="icebreaker" ? fleet.full.rest : kind==="forgeheart" ? heart.rest : kind==="antqueen" ? ANTHILL_MOVES.antqueen.rest : kind==="pharaoh" ? PYRAMID_MOVES.pharaoh.rest : rules.rest;
        if (kind==="herald") {
            for (const move of this.background) move.cancel();
            this.background = [];
        }
        this.restingUntil = this.ready = this.now+rest;
        this.flatReady = this.restingUntil+10;
        for (const volley of this.flatVolleys) volley.cancel();
        this.flatVolleys = [];
        this.mob.effects.stagger(this.now,rest,rules.vulnerable);
        this.detonationPending = kind==="defender" && !!this.mob.special;
        this.show(this.mob.kind==="defender" ? "exposed" : "rest");
        this.mob.halt();
    }
    private approach(tank: LivingEntity) {
        if (this.pit) return this.pit.pursue(tank);
        const angle = this.mob.positionData.angle = this.mob.aim(tank), p = at(this.mob), d = distance(p,at(tank));
        if (this.now>=this.strafeUntil) {
            this.strafeSide = this.strafeSide ? -this.strafeSide : this.zone.random()<.5 ? -1 : 1;
            this.strafeUntil = this.now+40+Math.floor(this.zone.random()*41);
        }
        const correction = Math.max(-rules.speed,Math.min(rules.speed,d-this.mob.reachFor(rules.keep)));
        const lateral = this.strafeSide*Math.sqrt(Math.max(0,rules.speed**2-correction**2));
        const vx = correction*Math.cos(angle)+lateral*Math.cos(angle+Math.PI/2);
        const vy = correction*Math.sin(angle)+lateral*Math.sin(angle+Math.PI/2);
        const heading = Math.atan2(vy,vx);
        this.mob.move(heading,Math.hypot(vx,vy),this.room(p,heading));
    }
    private advance() {
        this.moves[0]?.step();
        if (this.moves.some(m=>m.active)) return false;
        this.finish();
        return true;
    }
    private flatPausedByMove() {
        const move = this.moves[0];
        return move instanceof Blink || !!move?.charging;
    }
    public tick(tick: number) {
        if (!this.engaged) return this.mob.halt();
        if (this.resting) {
            this.mob.halt();
            this.stepBackground();
            this.pauseStillness();
            if (this.detonationPending && (tick+catalog.superSkills.defender.warn>this.restingUntil || !this.mob.traps().length || this.mob.special?.trigger())) {
                this.detonationPending = false;
            }
            return;
        }
        if (this.mob.jammed || tick<this.lock.resume || this.mob.held) {
            this.pauseFlat();
            this.pauseStillness();
            return this.mob.halt();
        }
        this.stepBackground();
        this.updateStillness();
        if (this.flatPausedByMove()) this.pauseFlat();
        else {
            this.stepFlat();
            this.fireFlat(tick);
        }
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
