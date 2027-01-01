import { EXPEDITION as catalog, mobAuraRadius, mobRadius, mobReach, mobSizeDelta, mobWallRadius, shellLook, type Species } from "../../../shared/src/catalog/expedition";
import { mobAffinity } from "../../../shared/src/catalog/affinities";
import type LivingEntity from "../Entity/Live";
import { alongLine } from "../coretank/abilities/area";
import { applyElementTouch, hasActiveDendroCores, triggerDendroCoresInCircle, triggerDendroCoresOnSegment } from "../coretank/elementCombat";
import { EffectSet, type ApplyEffectOptions } from "../coretank/effects";
import { fly } from "../Entity/Tank/Projectile/lob";
import { PhysicsFlags, PositionFlags, StyleFlags } from "../Const/Enums";
import { solidContact } from "../Physics/SolidWalls";
import type { Fields } from "./Fields";
import { Fire, Grave, IceBlock, Mark, Mud, Patch, PoisonCloud, Spear, Trail, groundElementDue, type GroundSpot } from "./Ground";
import { SERVER_TPS, TetherKind } from "../../../shared/src";
import type { ActiveTether } from "../coretank/abilities/types";
import type { Mob } from "./Mob";
import type { Beast, Beastmaster as PackLeader, Bolt, Champion as PitChampion, Runner } from "./PitMobs";
import { raceLane, inTrackStep, isCenterCourtCell, isChampionCell, type TrackSection } from "../../../shared/src/raceTrack";

const rules = catalog.superSkills;
const passive = new Set<Species>(rules.passive);
export interface Point { x: number; y: number }
export const at = (unit: LivingEntity): Point => ({ x: unit.positionData.x, y: unit.positionData.y });
export const offset = (p: Point, angle: number, distance: number) => ({ x: p.x + distance * Math.cos(angle), y: p.y + distance * Math.sin(angle) });
export const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
export const alive = (m: LivingEntity) => !!m.hash && !m.deletionAnimation && m.healthData.health > 0;
export interface Lane { from: Point; angle: number; length: number; width: number }
export function inside(lane: Lane, p: Point, start = 0, end = lane.length, half = lane.width / 2) {
    const dx = p.x - lane.from.x, dy = p.y - lane.from.y, c = Math.cos(lane.angle), s = Math.sin(lane.angle);
    const along = dx * c + dy * s;
    return along >= start && along <= end && Math.abs(dy * c - dx * s) <= half;
}

/** Where a body rolling from `a` to `b` strikes a tank from, if it does. One already behind it is spared. */
export function ramFrom(unit: Mob, tank: LivingEntity, a: Point, b: Point, half: number): Point | undefined {
    const dx = b.x-a.x, dy = b.y-a.y, length = Math.hypot(dx,dy);
    if (!length) return;
    const along = ((tank.positionData.x-a.x)*dx+(tank.positionData.y-a.y)*dy)/length;
    if (along < 0 || alongLine(a.x,a.y,b.x,b.y,tank.positionData.x,tank.positionData.y).away > half) return;
    if (unit.canStrike(tank,a)) return a;
    const d = Math.max(0,Math.min(length,along));
    const closest = { x:a.x+dx/length*d, y:a.y+dy/length*d };
    return unit.canStrike(tank,closest) ? closest : undefined;
}

/** Bosses stay grounded. Their skills observe the normal lift immunity and recovery windows. */
export class SkillLock {
    public resume = 0;
    private lift?: EffectSet;
    public interrupt(now: number, source: Mob) {
        const effects = source.effects;
        this.resume = Math.max(this.resume,now + rules.recovery + Math.max(1, effects.getRemainingTicks("emp", now), effects.getRemainingTicks("levitate", now)));
    }
    public lifted(now: number) {
        this.lift?.tick(now);
        return this.lift?.summary.isLevitating;
    }
    public apply(now: number, options: ApplyEffectOptions) {
        const lift = this.lift ??= new EffectSet();
        if (lift.isImmuneTo("levitate",now) || !lift.apply("levitate",now,options).applied) return false;
        this.resume = Math.max(this.resume,now+lift.getRemainingTicks("levitate",now)+rules.recovery);
        return true;
    }
}

export abstract class Attack {
    public abstract get warn(): number;
    private due = Infinity;
    private started = false;
    private marks = new Set<Mark>();
    protected readonly children = new Set<Mob>();

    constructor(protected mob: Mob, protected readonly zone: Fields) {}
    protected get now() { return this.zone.game.tick; }
    protected get age() { return this.now-this.due; }
    public get active() { return this.due !== Infinity; }
    public get holds() { return this.active; }
    protected get delta() { return mobSizeDelta(this.mob.kind, this.mob.physicsData.size); }
    protected reachFor(base: number) { return mobReach(this.mob.kind, this.mob.physicsData.size, base); }
    /** Hull-edge point along `angle`, clamped safely before walls/domes (min radius 2 prevents Mob.reach infinite loop). */
    protected edge(angle: number, radius = 0): Point {
        const from = at(this.mob), size = this.mob.physicsData.size;
        const d = this.mob.reach(size, Math.max(radius, 2), from, angle);
        return offset(from, angle, d < size ? Math.max(0, d - 1) : size);
    }
    protected abstract begin(target: LivingEntity): void;
    /** Return true to continue into run(age), starting with age zero this tick. */
    protected strike(): boolean { return false; }
    protected run(_age: number): boolean { return false; }
    protected warning(_left: number) {}
    protected end(_cut: boolean) {}

    protected cast(target: LivingEntity) {
        this.due = this.now + Math.ceil(this.warn);
        this.begin(target);
    }

    protected postpone(ticks: number) {
        this.due += ticks;
        for (const mark of this.marks) if (mark.hash) mark.extend(ticks);
    }

    protected advance(tick: number) {
        if (this.holds) this.mob.halt();
        const age = tick - this.due;
        if (age < 0) this.warning(-age);
        else {
            if (!this.started) {
                this.started = true;
                if (!this.strike()) return this.finish(false);
            }
            if (!this.run(age) && this.active) this.finish(false);
        }
    }

    protected finish(cut: boolean) {
        this.due = Infinity;
        if (!cut || this.started) this.spent();
        this.started = false;
        for (const mark of this.marks) if (mark.hash) mark.destroy(false);
        this.marks.clear();
        this.end(cut);
    }

    public cancel() { if (this.active) this.finish(true); }
    protected spent() {}

    protected mark(kind: string, point: Point, size: number, angle: number, ticks: number) {
        const mark = new Mark(this.zone, kind, point, size, angle, ticks, this.mob);
        this.marks.add(mark);
        mark.onRemoved = () => this.marks.delete(mark);
        return mark;
    }

    protected circle(p: Point, radius: number, ticks = this.warn, state?: string) {
        return this.mark(state ? `circle:${state}` : "circle", p, radius, 0, ticks);
    }

    protected lane(from: Point, angle: number, length: number, width: number, ticks = this.warn, kind = "lane", tag?: string): Lane {
        length = this.mob.reach(length, width / 2, from, angle, kind === "dash");
        this.mark(tag ? `${kind}:${width}:${tag}` : `${kind}:${width}`, from, length, angle, ticks);
        return { from, angle, length, width };
    }

    /** A moving disc sweeps a capsule. Unlike a charging body it can pass over water. */
    protected flightPath(from: Point, angle: number, range: number, radius: number, full = false): Lane | undefined {
        const length = this.mob.reach(range,radius,from,angle), width = radius*2;
        if (!length) return;
        if (full) {
            this.mark(`shot:${width}:full`,from,length,angle,this.warn);
        } else {
            const hidden = Math.max(0,this.mob.physicsData.size - distance(from,at(this.mob)));
            if (length > hidden) this.mark(`shot:${width}`,offset(from,angle,hidden),length - hidden,angle,this.warn);
        }
        return {from,angle,length,width};
    }

    protected get elementMove(): string | undefined { return undefined; }

    protected hit(tank: LivingEntity, hit: number, from: GroundSpot = at(this.mob), moveKind?: string) {
        return this.mob.blow(tank, hit * catalog.damage[this.mob.rarity], from, 1, moveKind ?? from.groundKind ?? this.elementMove);
    }

    protected lanes(lines: Lane[], hit: number, push = 0) {
        for (const tank of this.zone.targets.slice()) {
            const line = lines.find(l => inside(l, tank.positionData.values));
            if (line && this.hit(tank, hit, line.from) && push) tank.applyExternalKnockback(push * Math.cos(line.angle), push * Math.sin(line.angle));
        }
        if (hasActiveDendroCores(this.zone.game)) {
            const opts = this.elementMove ? { moveKind: this.elementMove } : undefined;
            for (const line of lines) {
                if (line.length <= 0) continue;
                triggerDendroCoresOnSegment(
                    this.zone.game,
                    this.mob,
                    line.from.x,
                    line.from.y,
                    line.from.x + Math.cos(line.angle) * line.length,
                    line.from.y + Math.sin(line.angle) * line.length,
                    line.width * 0.5,
                    this.now,
                    opts
                );
            }
        }
    }

    protected impact(points: Point[], radius: number, hit: number, effect?: (tank: LivingEntity) => void) {
        for (const tank of this.zone.targets.slice()) {
            const p = tank.positionData.values;
            const centre = points.find(c => distance(c,p) <= radius && this.mob.clearPath(c,p));
            if (centre && this.hit(tank, hit, centre)) effect?.(tank);
        }
        if (hasActiveDendroCores(this.zone.game)) {
            const opts = this.elementMove ? { moveKind: this.elementMove } : undefined;
            for (const point of points) {
                triggerDendroCoresInCircle(this.zone.game, this.mob, point.x, point.y, radius, this.now, opts);
            }
        }
    }

    protected fire(kind: Parameters<Mob["shot"]>[1], angle: number, source = this.mob) {
        const shot = source.shot(angle,kind);
        if (shot.hash && !source.clearPath(at(source),at(shot))) shot.destroy(false);
        return shot.hash ? shot : undefined;
    }

    protected lob(from: Point, to: Point, flight: number, land?: () => void) {
        if (!this.mob.clearPath(from,to)) return;
        const shell = this.zone.spawnMob("stone",this.mob.rarity,from.x,from.y), since = this.now, size = shell.physicsData.size;
        this.mob.adopt(shell);
        shell.orders = () => {
            const age = this.now - since;
            fly(shell,from,to,Math.min(1,age/flight),size);
            if (age < flight) return;
            land?.();
            shell.destroy(false);
        };
        return shell;
    }

    /** A released shell has its own clock and mark. Neither is cancelled with the launcher. */
    protected launch(from: Point, to: Point, flight: number, radius: number, hit: number, effect?: (tank: LivingEntity) => void) {
        const shell = this.lob(from,to,flight,()=>this.impact([to],radius,hit,effect));
        if (!shell) return;
        this.mob.setFree(shell);
        new Mark(this.zone,"circle:drop",to,radius,0,flight,this.mob);
    }

    protected blocked(p: Point, radius: number, flying = false) {
        const walls = flying ? this.zone.map.walls : this.zone.map.mobWalls;
        const wallR = flying ? radius : mobWallRadius(radius);
        return !!(walls.contact(p.x,p.y,wallR) || solidContact(this.zone.game,p.x,p.y,wallR) || this.zone.domeGrid.at(p.x,p.y,radius));
    }

    protected open(p: Point, radius: number) {
        if (this.blocked(p,radius) || this.zone.nearTraining(p.x,p.y,radius)) return false;
        for (const tank of this.zone.players.values()) if (alive(tank) && distance(p, tank.positionData.values) < rules.safe) return false;
        return true;
    }

    protected places(centre: Point, away: number, radius: number, count: number, attempts: number) {
        const spots: Point[] = [];
        for (let i=0; i<attempts && spots.length<count; i++) {
            const a = 2*Math.PI*((i%count)/count + Math.floor(i/count)/attempts);
            const p = offset(centre,a,away);
            if (!this.open(p,radius) || !this.mob.clearPath(centre,p) || spots.some(q=>distance(p,q)<2*radius)) continue;
            if ([...this.children].some(m=>alive(m) && distance(p,at(m)) < radius+m.physicsData.size)) continue;
            spots.push(p);
        }
        return spots;
    }

    protected summon(kind: Species, p: Point, limit: number, rarity: number = rules.rarity) {
        for (const child of this.children) if (!alive(child)) this.children.delete(child);
        const size = mobRadius(kind, rarity);
        if (this.children.size >= limit || !this.open(p, size)) return;
        const unit = this.zone.spawnMob(kind, rarity, p.x, p.y);
        this.mob.adopt(unit);
        this.children.add(unit);
        return unit;
    }
}

type Shot = "drone" | "cube" | "shell" | "mine" | "bolt" | "venomShot" | "missile" | "torpedo";

/** A shootable round carries a fixed payload, independent of its remaining penetration. */
export abstract class RoundAttack extends Attack {
    protected get origin() { return at(this.mob); }
    protected size(kind: Shot) { return mobRadius(kind, this.mob.rarity); }
    protected body(kind: Shot, p: Point, angle: number, hit: number, life: number, radius = this.size(kind), look = "") {
        if (this.blocked(p,radius,true) || !this.mob.clearPath(this.origin,p)) return;
        const shot = this.zone.spawnMob(kind,this.mob.rarity,p.x,p.y);
        this.mob.adopt(shot);
        shot.arm(hit);
        const suffix = look || (kind === "shell" ? shellLook(this.mob.kind) : "");
        if (suffix) shot.setLook(suffix);
        shot.positionData.angle = angle;
        shot.physicsData.size = radius;
        shot.physicsData.flags |= PhysicsFlags.noOwnTeamCollision;
        shot.physicsData.values.absorbtionFactor = shot.physicsData.values.pushFactor = 0;
        shot.lasts(life);
        return shot;
    }
    protected fly(shot: Mob, angle: number, speed: number, length: number) {
        const p = at(shot);
        shot.positionData.angle = angle;
        shot.sweep(false);
        shot.lasts(Math.ceil(length/speed)+1);
        shot.orders = () => {
            const left = length-distance(p,at(shot));
            if (left <= 1e-6) return shot.halt();
            shot.move(angle+shot.deflection,speed,left);
        };
        shot.orders();
    }
}

/** One clock per encounter root. Released entities have their own clocks. */
export abstract class SuperSkill extends RoundAttack {
    protected abstract readonly spec: { every: number; warn: number };
    public get warn() { return this.spec.warn; }
    private first?: number;
    private last = -Infinity;
    private lock = new SkillLock();
    private bossTarget?: LivingEntity;
    public get preyLost(): boolean { return this.active && !!this.bossTarget && !this.mob.brain?.present(this.bossTarget); }
    private attacker?: LivingEntity;
    private struckAt = -Infinity;
    public moveTo(other: Mob) { this.cancel(); this.mob = other; }
    public get replacesContact(): boolean { return false; }
    public get bladeOut(): boolean { return false; }
    public get soft(): boolean { return false; }
    public get shieldDown(): boolean { return false; }
    protected get triggered(): boolean { return false; }
    protected get accompaniesAct(): boolean { return false; }
    public wall(_nx: number, _ny: number) {}
    public lostHealth(_amount: number) {}
    public glass(_hits: number, _broken: boolean) {}
    public get beams(): readonly number[] { return [0]; }
    public reverseSweep(): number { return 0; }
    public meetsSpear(_from: Point, _to: Point) { return false; }
    protected get minimumInterval(): number { return 0; }

    public damaged(tank: LivingEntity, _amount: number) {
        this.attacker = tank;
        this.struckAt = this.now;
    }

    /** A skill around its own hull keeps its original trigger distance: it would miss from afar. */
    protected get selfCentred() { return false; }
    private get keepsRange() { return this.mob.isBoss || this.zone.isSpiral || this.selfCentred; }
    protected get lockRange(): number {
        return this.keepsRange ? this.reachFor(rules.range) : this.mob.sightRange(rules.range);
    }
    protected get retaliationRange(): number {
        return Math.max(this.lockRange, this.keepsRange ? this.reachFor(rules.retaliation) : this.mob.sightRange(rules.retaliation));
    }
    protected skillLength(base: number): number {
        const len = this.mob.attackRange(base);
        return this.mob.isBoss || this.zone.isSpiral ? len : Math.max(len, this.lockRange);
    }
    protected skillShot(speed: number, life: number, baseRange = speed * life) {
        if (this.mob.isBoss || this.zone.isSpiral) return { speed, life, range: speed * life };
        const scaledSpeed = speed * this.mob.shotSpeedScale;
        const scaledLife = Math.max(
            life,
            this.mob.shotLife(baseRange, scaledSpeed, life),
            Math.ceil((this.lockRange - this.delta) / scaledSpeed)
        );
        return { speed: scaledSpeed, life: scaledLife, range: scaledSpeed * scaledLife };
    }
    protected fireScaled(kind: "shell" | "venomShot" | "missile", angle: number, source = this.mob) {
        const baseSpeed = kind === "venomShot" ? catalog.venom.speed : kind === "missile" ? catalog.ruins.missileSpeed : catalog.ruins.speed;
        const baseLife = kind === "venomShot" ? catalog.venom.life : kind === "missile" ? catalog.ruins.missileLife : catalog.ruins.life;
        const { speed, life } = this.skillShot(baseSpeed, baseLife);
        const shot = source.shot(angle, kind, kind === "shell" ? speed : undefined);
        if (shot.hash && !source.clearPath(at(source), at(shot))) { shot.destroy(false); return; }
        if (!shot.hash) return;
        if (!this.mob.isBoss && !this.zone.isSpiral) {
            shot.lasts(life);
            if (kind === "venomShot") {
                shot.orders = () => shot.move(angle + shot.deflection, speed);
            } else if (kind === "missile") {
                const seekRange = this.mob.sightRange(catalog.ruins.range);
                shot.orders = () => {
                    const target = shot.nearest(seekRange);
                    if (target) {
                        const diff = shot.aim(target) - shot.positionData.angle;
                        const rest = Math.atan2(Math.sin(diff), Math.cos(diff));
                        shot.positionData.angle += Math.max(-catalog.ruins.turn, Math.min(catalog.ruins.turn, rest));
                    }
                    shot.move(shot.positionData.angle, speed);
                };
            }
        }
        return shot;
    }

    protected target() {
        const nearby = !passive.has(this.mob.kind) && this.mob.nearest(this.lockRange);
        if (nearby) {
            if (alive(nearby)) return nearby;
            // Fields builds the list once per tick. An earlier attack this tick may have killed the closest tank.
            const next = this.mob.nearest(this.lockRange,this.zone.targets.filter(alive));
            if (next) return next;
        }
        const last = this.attacker;
        if (last && alive(last) && this.now - this.struckAt <= rules.memory && this.zone.targets.includes(last)) {
            return this.mob.nearest(this.retaliationRange, [last]);
        }
    }

    protected ready(_target: LivingEntity) { return true; }
    private start(target: LivingEntity) {
        const hp = this.mob.healthData.values;
        const interval = Math.max(this.minimumInterval,this.spec.every * (hp.health * 2 < hp.maxHealth ? rules.haste : 1));
        if (!alive(target) || this.first === undefined || this.now < this.first + rules.first || this.now < this.last + interval || this.now < this.lock.resume ||
            this.mob.isBusy && !(this.mob.brain && this.accompaniesAct) || !this.ready(target)) return false;
        if (this.mob.brain) {
            if (!this.mob.brain.present(target)) return false;
            this.bossTarget = target;
        }
        this.cast(target);
        return true;
    }

    /** An opening, emergence or impact has its own cadence, but shares the engagement and interruption clocks. */
    public trigger(target = this.target()) {
        if (!this.triggered || !target || this.active || !this.mob.canTrigger || !this.start(target)) return false;
        this.advance(this.now);
        return true;
    }

    public tick(tick: number): boolean {
        if (!this.mob.countsAsKill()) return false;
        const lifted = this.lock.lifted(tick);
        if (this.mob.jammed) { this.interrupt(); return false; }
        if (lifted) return false;
        if (!this.active) {
            const target = this.target();
            if (!target || !alive(target)) return false;
            this.first ??= tick;
            if (this.triggered || !this.start(target)) return false;
        }
        this.advance(tick);
        return !this.accompaniesAct;
    }

    public interrupt(source = this.mob) { this.lock.interrupt(this.now,source); this.cancel(); }
    public liftSkill(options: ApplyEffectOptions) { if (this.lock.apply(this.now,options)) this.cancel(); }
    protected override spent() { this.last = this.now; }
    protected abort() { if (this.active) { this.last = this.now; this.finish(true); } }
    public clearArena() {
        this.cancel();
        if (this.mob.isBoss) this.children.clear(); // resetBoss removes them; resting alone does not.
        this.bossTarget = undefined;
    }
    public reset() {
        this.clearArena();
        this.lock = new SkillLock();
        this.first = undefined;
        this.attacker = undefined;
        this.last = -Infinity;
    }
}

class Sporecap extends SuperSkill {
    // The two-second minimum is between releases, including the next warning.
    protected readonly spec = { ...rules.sporecap, every: rules.sporecap.every - rules.sporecap.warn };
    private lost = 0;
    private released = -Infinity;
    private direction = 0;
    private clouds: PoisonCloud[] = [];

    public override damaged(tank: LivingEntity, amount: number) {
        super.damaged(tank, amount);
        this.lost += amount;
    }
    public override reset() { super.reset(); this.lost = 0; }

    protected override ready() {
        this.clouds = this.clouds.filter(c => c.hash && !c.deletionAnimation);
        return this.lost >= this.mob.healthData.maxHealth * this.spec.loss && this.clouds.length < this.spec.limit &&
            this.now + this.warn >= this.released + rules.sporecap.every;
    }
    protected begin(target: LivingEntity) {
        this.direction = this.mob.aim(target);
        this.circle(at(this.mob), this.reachFor(this.spec.radius));
    }
    protected override strike() {
        const { speed, lasts, hit, loss } = this.spec;
        const radius = this.reachFor(this.spec.radius), grow = this.reachFor(this.spec.grow);
        const cloud = this.skillShot(speed, lasts);
        this.released = this.now;
        this.lost -= this.mob.healthData.maxHealth * loss;
        const drift = offset({ x: 0, y: 0 }, this.direction, cloud.speed);
        this.clouds.push(new PoisonCloud(this.zone, at(this.mob), this.mob.rarity, this.mob.toCombatActorRef(),
            null, this.mob.group, { radius, grow, drift, lasts: cloud.life, hit }));
        return false;
    }
}

class Square extends SuperSkill {
    protected readonly spec = rules.square;
    private lines: Lane[] = [];
    protected begin(target: LivingEntity) {
        const { count, width } = this.spec, length = this.zone.isSpiral ? this.spec.length : this.skillLength(this.spec.length);
        const heading = this.mob.positionData.angle = this.mob.aim(target);
        this.lines = Array.from({ length: count }, (_, i) => {
            const angle = heading + i * 2 * Math.PI / count;
            return this.lane(this.edge(angle, width / 2), angle, length, width);
        });
    }
    protected override strike() { this.lanes(this.lines, this.spec.hit, this.spec.push); return false; }
}

/** A `solid` body shoves tanks along and hurts them like any touch of it. Others run through them and strike each once per leg, including the last partial step. */
export class Dash {
    private previous: Point;
    private struck = new Set<LivingEntity>();
    private left: number;
    private lastHit?: (tank: LivingEntity, from: Point) => void;
    constructor(private unit: Mob, private zone: Fields, readonly line: Lane, solid = false) {
        this.previous = at(unit);
        this.left = line.length;
        unit.positionData.angle = line.angle;
        unit.sweep(true, solid);
    }
    private strike(a: Point, b: Point, hit: (tank: LivingEntity, from: Point) => void) {
        for (const tank of this.zone.targets.slice()) {
            const reach = Math.max(this.line.width / 2, this.unit.physicsData.size + tank.physicsData.size);
            if (this.struck.has(tank)) continue;
            const from = ramFrom(this.unit,tank,a,b,reach);
            if (!from) continue;
            this.struck.add(tank);
            hit(tank,from);
        }
    }
    public step(speed: number, hit?: (tank: LivingEntity, from: Point) => void) {
        const a = this.previous, b = at(this.unit), moved = distance(a,b);
        this.lastHit = hit;
        if (moved) {
            this.left -= moved;
            if (hit) this.strike(a,b,hit);
        }
        this.previous = b;
        if (this.left < 1e-6) return false;
        this.unit.move(this.line.angle, speed, this.left);
        return true;
    }
    public stop() {
        const hit = this.lastHit;
        this.lastHit = undefined;
        if (hit && alive(this.unit)) {
            const a = this.previous, b = at(this.unit), moved = distance(a,b);
            if (moved) this.strike(a,b,hit);
        }
        this.unit.sweep(false);
        this.unit.halt();
    }
}

abstract class Dashes extends SuperSkill {
    protected dash?: Dash;
    public override get holds() { return this.active && !this.dash; }
    public override get replacesContact() { return this.active; }
    protected override ready(_target: LivingEntity) { return !this.mob.held; }
    protected stopDash() { this.dash?.stop(); this.dash = undefined; }
    protected override end(_cut: boolean) { this.stopDash(); }
}

class Triangle extends Dashes {
    protected readonly spec = rules.triangle;
    private warnTicks: number = rules.triangle.warn;
    public override get warn() { return this.warnTicks; }
    private lines: Lane[] = [];
    private index = 0;
    private get legLength() {
        const base = catalog.charge.speed * catalog.charge.ticks;
        return this.zone.isSpiral ? base : this.mob.chargeRange(base);
    }
    private get legTicks() { return Math.ceil(this.legLength / catalog.charge.speed); }
    protected override ready(target: LivingEntity) {
        if (!super.ready(target)) return false;
        this.warnTicks = this.mob.dodgeTicks(target, this.spec.warn);
        return true;
    }
    private aim(from: Point, target: LivingEntity) {
        const p = at(target);
        return this.lane(from, Math.atan2(p.y-from.y,p.x-from.x), this.legLength, this.mob.physicsData.size*2, this.warn, "dash");
    }
    protected begin(target: LivingEntity) {
        this.lines = [this.aim(at(this.mob), target)];
        this.index = 0;
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const { speed } = catalog.charge, ticks = this.legTicks, { count, gap, down } = this.spec;
        const step = Math.max(ticks + gap, this.warn), start = (leg: number) => Math.ceil(leg * step);
        const line = this.lines[this.index];
        if (age === start(this.index)) this.dash = new Dash(this.mob, this.zone, line);
        // The next preview starts during this charge: the gap alone is shorter than the minimum warning.
        if (this.index + 1 < count && age === start(this.index + 1) - this.warn) {
            const target = this.target();
            if (target) this.lines.push(this.aim(offset(line.from,line.angle,line.length), target));
        }
        if (!this.dash) return true;
        const moving = this.dash.step(speed, (tank, from) => {
            const damage = catalog.species.triangle.damage * catalog.damage[this.mob.rarity] * Math.min(this.mob.maxDamageMultiplier, tank.maxDamageMultiplier);
            this.mob.blow(tank, damage, from);
        });
        if (age - start(this.index) < ticks) {
            if (!moving) this.mob.halt();
            return true;
        }
        this.stopDash();
        if (++this.index < this.lines.length) return true;
        if (this.index === count) this.mob.stunned(down);
        return false;
    }
}

class Pentagon extends SuperSkill {
    protected readonly spec = rules.pentagon;
    protected override get selfCentred() { return true; }
    protected begin() {
        const reach = this.reachFor(this.spec.reach), radius = this.reachFor(this.spec.radius);
        this.mark("ring:hold", at(this.mob), reach, 0, this.warn);
        this.circle(at(this.mob), radius);
    }
    protected override warning() {
        const from = at(this.mob), { pull } = this.spec, reach = this.reachFor(this.spec.reach);
        for (const tank of this.zone.targets) {
            const p = at(tank), d = distance(p,from);
            if (d && d <= reach && this.mob.clearPath(from,p)) this.zone.push(tank, { x: (from.x-p.x)*pull/d, y: (from.y-p.y)*pull/d });
        }
    }
    protected override strike() { this.impact([at(this.mob)], this.reachFor(this.spec.radius), this.spec.hit); return false; }
}

/** Leave the requested gap between the edges of the outer two bodies. */
export function ring(centre: Point, radius: number, sizes: number[], gap: number, heading: number) {
    const first = gap / 2 + Math.asin(sizes[0] / radius), last = 2*Math.PI - gap / 2 - Math.asin(sizes[sizes.length-1] / radius);
    return sizes.map((size,i) => {
        const angle = heading + first + (last-first)*i/(sizes.length-1);
        return { from: offset(centre,angle,radius), angle: angle + Math.PI, size };
    });
}

export abstract class Formation extends SuperSkill {
    protected abstract readonly spec: { count: number; form: number; every: number; warn: number };
    protected slots: ReturnType<typeof ring> = [];
    protected pack: Mob[] = [];
    protected rush: { unit: Mob; start: Point; line: Lane; struck: Set<LivingEntity> }[] = [];
    public override get replacesContact() { return this.active; }
    protected members() {
        this.pack = [this.mob, ...(this.mob.group?.members ?? []), ...this.children]
            .filter((m,i,all) => m.kind === this.mob.kind && alive(m) && all.indexOf(m) === i).slice(0,this.spec.count);
        return Array.from({length:this.spec.count},(_,i) => this.pack[i]?.physicsData.size ?? this.recruitSize);
    }
    protected get recruitSize() { return mobRadius(this.mob.kind, rules.rarity); }
    protected canJoin(unit: Mob, p: Point) {
        const a = at(unit), d = distance(a,p);
        return !unit.held && unit.reach(d,unit.physicsData.size,a,Math.atan2(p.y-a.y,p.x-a.x),true) >= d;
    }
    protected assemble(path: (from: Point, angle: number, size: number) => Lane) {
        this.rush = [];
        this.slots.forEach(({ from, angle }, i) => {
            const member = this.pack[i];
            const unit = member && this.canJoin(member,from) ? member : this.summon(this.mob.kind,from,this.spec.count);
            if (!unit) return;
            if (this.children.has(unit)) unit.lasts(catalog.swarm.lifetime);
            unit.inFormation = unit !== this.mob;
            unit.sweep(true);
            unit.halt();
            this.rush.push({ unit, start: at(unit), line: path(from,angle,unit.physicsData.size), struck: new Set() });
        });
    }
    protected override warning(left: number) {
        const t = Math.min(1,(this.warn-left)/this.spec.form);
        for (const { unit,start,line:{from,angle} } of this.rush) {
            if (!alive(unit)) continue;
            const dx = from.x-start.x, dy = from.y-start.y;
            if (!unit.advanceTo({ x: start.x + t*dx, y: start.y + t*dy })) return this.cancel();
            unit.positionData.angle = t < 1 && (dx || dy) ? Math.atan2(dy,dx) : angle;
        }
    }
    protected override strike() { return true; }
    protected override end(_cut?: boolean) {
        for (const { unit } of this.rush) {
            unit.inFormation = false;
            unit.sweep(false);
        }
        this.rush = [];
    }
}

class Crasher extends Formation {
    protected readonly spec = rules.crasher;
    protected override ready(target: LivingEntity) {
        const { gap, attempts } = this.spec, radius = this.reachFor(this.spec.radius);
        if (this.mob.held || !this.mob.clearPath(at(this.mob),at(target))) return false;
        const sizes = this.members();
        for (let i = 0; i < attempts; i++) {
            const heading = this.mob.aim(target) + i*2*Math.PI/attempts;
            this.slots = ring(at(target),radius,sizes,gap,heading);
            const actual = this.slots.map((s,j) => this.pack[j] && this.canJoin(this.pack[j],s.from) ? s.size : this.recruitSize);
            this.slots = ring(at(target),radius,actual,gap,heading);
            if (this.slots.every((s,j) => this.open(s.from,s.size) && this.mob.reach(radius,s.size,s.from,s.angle,true) === radius &&
                (s.size === this.recruitSize || this.canJoin(this.pack[j],s.from)))) return true;
        }
        return false;
    }
    protected begin() {
        const radius = this.reachFor(this.spec.radius), through = this.reachFor(this.spec.through);
        this.assemble((from,angle,size) => this.lane(from,angle,radius + through,size*2,this.warn,"dash"));
    }
    protected override run(age: number) {
        const { speed, hit } = this.spec, radius = this.reachFor(this.spec.radius), through = this.reachFor(this.spec.through);
        for (const { unit, line, struck } of this.rush) {
            if (!alive(unit) || unit.held) continue;
            const a = at(unit), b = offset(line.from,line.angle,Math.min(line.length, age*speed));
            if (!unit.clearPath(a,b)) continue;
            if (!unit.advanceTo(b)) return false;
            for (const tank of this.zone.targets.slice()) {
                const reach = Math.max(line.width/2,unit.physicsData.size+tank.physicsData.size);
                if (struck.has(tank)) continue;
                const from = ramFrom(unit,tank,a,b,reach);
                if (!from) continue;
                struck.add(tank);
                this.hit(tank,hit,from);
            }
        }
        return age*speed < radius + through;
    }
}

class Hive extends SuperSkill {
    protected readonly spec = rules.hive;
    private history: { tank: LivingEntity; tick: number; amount: number }[] = [];
    private prey!: LivingEntity;
    private marker!: Mark;

    public override damaged(tank: LivingEntity, amount: number) {
        super.damaged(tank,amount);
        const previous = this.history[this.history.length-1];
        if (previous?.tank === tank && previous.tick === this.now) previous.amount += amount;
        else this.history.push({ tank, amount, tick: this.now });
    }
    protected override target() {
        while (this.history.length && this.now-this.history[0].tick > rules.memory) this.history.shift();
        const totals = new Map<LivingEntity,number>();
        for (const { tank, amount } of this.history) totals.set(tank, (totals.get(tank) ?? 0) + amount);
        let best: LivingEntity | undefined;
        for (const [tank, amount] of totals) if ((!best || amount > totals.get(best)!) && alive(tank) && this.zone.targets.includes(tank) &&
            this.mob.nearest(this.retaliationRange,[tank])) best = tank;
        return best ?? super.target();
    }
    protected begin(target: LivingEntity) {
        this.prey = target;
        this.marker = this.mark("ring",at(target),target.physicsData.size,0,this.warn);
    }
    protected override warning() {
        this.marker.positionData.x = this.prey.positionData.x;
        this.marker.positionData.y = this.prey.positionData.y;
    }
    protected override strike() {
        const { count, multiplier, lasts, attempts } = this.spec, launch = this.reachFor(this.spec.launch), from = at(this.mob), target = this.prey;
        const heading = this.mob.aim(target), flight = this.skillShot(catalog.swarm.droneSpeed * multiplier, lasts);
        const speed = flight.speed, life = flight.life;
        const spots: Point[] = [];
        for (let i = 0; i < attempts && spots.length < count; i++) {
            const angle = heading + 2*Math.PI*((i%count)/count + Math.floor(i/count)/attempts);
            const p = offset(from,angle,launch);
            if (!this.mob.clearPath(from,p) || spots.some(q => distance(p,q) < mobRadius("drone",rules.rarity)*2)) continue;
            const drone = this.summon("drone",p,count);
            if (!drone) continue;
            spots.push(p);
            drone.lasts(life);
            drone.sweep(true);
            drone.orders = () => {
                if (!alive(target) || !this.zone.targets.includes(target) || !drone.clearPath(at(drone),at(target))) return drone.halt();
                if (distance(at(drone),at(target)) <= drone.physicsData.size + target.physicsData.size) {
                    const damage = catalog.species.drone.damage * catalog.damage[drone.rarity] * Math.min(drone.maxDamageMultiplier,target.maxDamageMultiplier);
                    drone.blow(target,damage);
                    return drone.destroy(false);
                }
                drone.move(drone.positionData.angle = drone.aim(target),speed);
            };
            drone.orders();
        }
        return false;
    }
}

class Thicket extends SuperSkill {
    protected readonly spec = rules.thicket;
    protected override get selfCentred() { return true; }
    private row: Point[] = [];
    private next = new WeakMap<LivingEntity, number>();
    protected begin(target: LivingEntity) {
        const { count, radius, spacing } = this.spec, angle = this.mob.aim(target), from = at(this.mob), start = this.reachFor(radius);
        this.row = [];
        for (let i = 0; i < count; i++) {
            const p = offset(from,angle,start + i*spacing);
            if (!this.mob.clearPath(from,p)) break;
            this.row.push(p);
            this.circle(p,radius);
        }
    }
    protected override strike() {
        const { radius, lasts, interval, slow, hit } = this.spec;
        for (const p of this.row) new Patch(this.zone,"thorns",p,radius,lasts,this.mob,(tank,from) => {
            tank.applyEffect("slow",{ sourceKey: "thorns", amount: slow, durationSec: 1/SERVER_TPS });
            if (this.now < (this.next.get(tank) ?? 0)) return;
            this.next.set(tank,this.now+interval);
            this.hit(tank,hit,from);
        });
        return false;
    }
}

abstract class Roll extends Dashes {
    protected line!: Lane;
    protected normal?: Point;
    protected remaining = 0;
    private warnTicks = 0;
    protected abstract readonly spec: { every: number; warn: number; speed: number; hit: number; down: number; path: number };
    public override get warn() { return this.warnTicks || this.spec.warn; }
    protected override ready(target: LivingEntity) {
        if (!super.ready(target)) return false;
        this.warnTicks = this.mob.dodgeTicks(target, this.spec.warn);
        return true;
    }
    protected begin(target: LivingEntity) {
        this.remaining = this.zone.isSpiral || this.spec.path >= 3600 ? this.spec.path : this.mob.chargeRange(this.spec.path);
        this.normal = undefined;
        this.line = this.lane(at(this.mob),this.mob.aim(target),this.remaining,this.mob.physicsData.size*2,this.warn,"dash");
    }
    protected override strike() {
        this.dash = new Dash(this.mob,this.zone,this.line);
        return true;
    }
    public override wall(x: number, y: number) {
        if (this.dash && x*Math.cos(this.line.angle) + y*Math.sin(this.line.angle) < 0) this.normal = { x,y };
    }
    protected roll() {
        const moving = this.dash!.step(this.spec.speed,(tank,from) => this.hit(tank,this.spec.hit,from));
        if (moving && !this.normal) return true;
        // reach() ends just short of contact. Probe the last fraction for the surface normal.
        this.remaining -= distance(this.line.from,at(this.mob));
        if (!this.normal && this.remaining > 1e-6) {
            const p = offset(at(this.mob),this.line.angle,1), r = this.mob.physicsData.size, wr = mobWallRadius(r);
            const contact = this.zone.map.mobWalls.contact(p.x,p.y,wr) ?? solidContact(this.zone.game,p.x,p.y,wr), dome = this.zone.domeGrid.at(p.x,p.y,r);
            if (contact) this.normal = { x: contact.nx, y: contact.ny };
            else if (dome) this.normal = offset({x:0,y:0},Math.atan2(p.y-dome.y,p.x-dome.x),1);
        }
        this.stopDash();
        return false;
    }
}

class Marble extends Roll {
    protected readonly spec = rules.marble;
    private bounces = 0;
    protected override begin(target: LivingEntity) {
        this.bounces = 0;
        this.mob.repel(this.reachFor(this.spec.pushRadius),catalog.marble.push);
        super.begin(target);
    }
    protected override run() {
        if (this.roll()) return true;
        if (!this.normal || this.remaining <= 1e-6 || this.bounces++ >= this.spec.bounces) {
            this.mob.stunned(this.spec.down);
            return false;
        }
        const { x,y } = this.normal;
        const angle = 2*Math.atan2(y,x) + Math.PI - this.line.angle, from = at(this.mob);
        const length = this.mob.reach(this.remaining,this.mob.physicsData.size,from,angle,true);
        this.line = { ...this.line, from, angle, length };
        this.normal = undefined;
        this.dash = new Dash(this.mob,this.zone,this.line);
        if (this.roll()) return true;
        this.mob.stunned(this.spec.down);
        return false;
    }
}

class Harvester extends SuperSkill {
    protected readonly spec = rules.harvester;
    private line!: Lane;
    private blade?: Mark;
    private flightTicks: number = rules.harvester.flight;
    private struck = new Set<LivingEntity>();
    private sweep = new ForwardSweep();
    public override get bladeOut() { return !!this.blade; }
    protected begin() {
        const angle = this.mob.positionData.angle, width = 2 * this.reachFor(this.spec.width / 2);
        const probe = mobWallRadius(width / 2), from = this.edge(angle, probe);
        const maxLen = this.zone.isSpiral ? this.spec.length : this.skillLength(this.spec.length);
        const length = this.mob.reach(maxLen, probe, from, angle);
        const baseSpeed = this.spec.length / this.spec.flight;
        this.flightTicks = this.zone.isSpiral ? this.spec.flight : Math.max(this.spec.flight, Math.ceil(length / (baseSpeed * this.mob.shotSpeedScale)));
        this.mark(`lane:${width}`, from, length, angle, this.warn);
        this.line = { from, angle, length, width };
        this.struck.clear();
        this.sweep.reset();
    }
    protected override strike() {
        const { from, angle, width } = this.line;
        this.blade = this.mark("blade",from,width/2,angle,this.flightTicks*2);
        this.mob.nameData.name += ":empty";
        return true;
    }
    protected override run(age: number) {
        const { hit } = this.spec, flight = this.flightTicks, { from, angle, length } = this.line;
        if (!age) return true;
        if (age === flight+1) this.struck.clear();
        const progress = (tick: number) => length * (flight - Math.abs(tick-flight)) / flight;
        const a = progress(age-1), b = progress(age), p = offset(from,angle,b);
        const swept = this.sweep.crossed(this.zone.targets,this.line,a,b,this.line.width/2);
        this.blade!.positionData.x = p.x;
        this.blade!.positionData.y = p.y;
        for (const tank of this.zone.targets.slice()) {
            if (this.struck.has(tank) || (!inside(this.line,at(tank),Math.min(a,b),Math.max(a,b)) && !swept.has(tank))) continue;
            const source = offset(from,angle,a);
            if (!this.mob.canStrike(tank,source)) continue;
            this.struck.add(tank);
            this.hit(tank,hit,source);
        }
        return age < flight*2;
    }
    protected override end() {
        this.blade = undefined;
        this.mob.nameData.name = this.mob.nameData.name.replace(/:empty$/, "");
    }
}

class Snarevine extends SuperSkill {
    protected readonly spec = rules.snarevine;
    private points: Point[] = [];
    protected begin(target: LivingEntity) {
        const { count, radius } = this.spec, others = this.zone.targets.filter(t => t !== target && alive(t));
        this.points = [at(target)];
        while (this.points.length < count) {
            const next = this.mob.nearest(this.lockRange,others);
            if (!next) break;
            this.points.push(at(next));
            others.splice(others.indexOf(next),1);
        }
        this.points = this.points.filter(p => this.mob.clearPath(at(this.mob),p));
        for (const p of this.points) this.circle(p,radius);
    }
    protected override strike() {
        const { radius, hit, root } = this.spec;
        this.impact(this.points,radius,hit,tank => tank.applyEffect("lockdown",{durationSec:root/SERVER_TPS,sourceActor:this.mob.toCombatActorRef()}));
        return false;
    }
}

class Gunboat extends SuperSkill {
    protected readonly spec = rules.gunboat;
    private centres: Point[] = [];
    private fired = 0;
    private endAt = 0;
    protected begin(target: LivingEntity) {
        const { count, spacing } = this.spec, angle = this.mob.aim(target), centre = at(target);
        this.centres = Array.from({ length: count }, (_,i) => offset(centre,angle,(i-Math.floor(count/2))*spacing));
        this.fired = 0;
        this.endAt = 0;
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const { count, interval, flight, radius, hit } = this.spec;
        if (this.fired < count && age >= this.fired*interval) {
            const to = this.centres[this.fired++];
            const ticks = this.mob.lobTicks(flight, rules.range, distance(at(this.mob), to));
            this.launch(at(this.mob),to,ticks,radius,hit);
            this.endAt = Math.max(this.endAt, age + ticks);
        }
        return this.fired < count || age < this.endAt;
    }
}

class Boulder extends Roll {
    protected readonly spec = rules.boulder;
    protected override run() {
        if (this.roll()) return true;
        const { count, flight, radius, stoneHit, down } = this.spec, spread = this.reachFor(this.spec.spread), from = at(this.mob);
        if (!this.normal) { this.mob.stunned(down); return false; }
        const direction = Math.atan2(this.normal.y,this.normal.x);
        // Fall on the open side of the wall. The marks, like the stones, survive the stun and a subsequent EMP.
        for (let i = 0; i < count; i++) {
            const angle = direction + Math.PI*((i+.5)/count-.5);
            const reach = this.mob.reach(spread,radius,from,angle);
            this.launch(from,offset(from,angle,reach),flight,radius,stoneHit);
        }
        this.mob.stunned(down);
        return false;
    }
}

class Courier extends SuperSkill {
    protected readonly spec = rules.courier;
    protected override get selfCentred() { return true; }
    public override get holds() { return false; }
    protected begin() {
        const { lasts, refresh, count, radius, arm, hit, spacing } = this.spec, from = at(this.mob);
        const smoke = this.reachFor(this.spec.smoke), behind = this.reachFor(this.spec.behind);
        const actor = this.mob.toCombatActorRef();
        new Patch(this.zone,"smoke",from,smoke,lasts,this.mob,tank => {
            tank.applyEffect("blind",{durationSec:refresh/SERVER_TPS,sourceActor:actor});
            if (groundElementDue(tank, "ground:smoke", this.now)) {
                applyElementTouch(this.mob, tank, mobAffinity("ground:smoke"), this.now, actor);
            }
        });
        const angle = this.mob.positionData.angle + Math.PI, middle = offset(from,angle,behind);
        for (let i=0; i<count; i++) {
            const p = offset(middle,angle + Math.PI/2,(i-(count-1)/2)*spacing);
            if (!this.mob.clearPath(from,p) || this.blocked(p,mobRadius("mine",this.mob.rarity),true)) continue;
            const mine = this.zone.spawnMob("mine",this.mob.rarity,p.x,p.y), due = this.now + arm;
            this.mob.adopt(mine);
            this.mob.setFree(mine);
            mine.sweep(true);
            mine.lasts(lasts);
            new Mark(this.zone,"circle",p,radius,0,arm,this.mob);
            mine.orders = () => {
                mine.halt();
                if (this.now < due || !this.zone.targets.some(t => !t.isPhased() && distance(at(t),p) <= radius && mine.clearPath(p,at(t)))) return;
                this.impact([p],radius,hit);
                mine.destroy(false);
            };
        }
    }
}

class CrasherPack extends Formation {
    protected readonly spec = rules.crasherPack;
    private warnTicks: number = rules.crasherPack.warn;
    public override get warn() { return this.warnTicks; }
    private get chargeLength() { return this.zone.isSpiral ? this.reachFor(this.spec.length) : this.mob.chargeRange(this.spec.length); }
    protected override get lockRange() { return this.zone.isSpiral ? super.lockRange : this.chargeLength; }
    protected override get retaliationRange() { return Math.max(this.lockRange, this.reachFor(rules.retaliation)); }
    private strip!: Lane;
    private struck = new Set<LivingEntity>();
    private sweep = new ForwardSweep();
    protected override ready(target: LivingEntity) {
        if (this.mob.held) return false;
        this.warnTicks = this.mob.dodgeTicks(target, this.spec.warn);
        const angle = this.mob.aim(target), origin = at(this.mob), step = Math.max(this.spec.step, Math.ceil(this.mob.physicsData.size * 0.6));
        this.slots = this.members().map((size,i) => {
            const row = Math.ceil(i/2)*step;
            const from = offset(offset(origin,angle,-row),angle+Math.PI/2,i%2 ? row : -row);
            return { from, angle, size };
        });
        return this.slots.slice(1).every(s => this.open(s.from,Math.max(s.size,this.recruitSize)));
    }
    protected begin() {
        const width = Math.max(this.spec.width, 2 * this.mob.physicsData.size);
        const length = this.chargeLength, from = at(this.mob), angle = this.slots[0].angle;
        const reach = this.mob.reach(length, this.mob.physicsData.size, from, angle, true);
        this.mark(`dash:${width}`, from, reach, angle, this.warn);
        this.strip = { from, angle, length: reach, width };
        this.struck.clear();
        this.sweep.reset();
        this.assemble((from,angle,size) => ({ from,angle,width:size*2,length:this.mob.reach(this.strip.length,size,from,angle,true) }));
    }
    protected override run(age: number) {
        const { speed,hit } = this.spec, d = age*speed;
        for (const {unit,line} of this.rush) if (alive(unit) && !unit.held) {
            const p = offset(line.from,line.angle,Math.min(d,line.length));
            if (!unit.advanceTo(p)) return false;
        }
        const start = Math.max(0,d-speed), end = Math.min(d,this.strip.length);
        const swept = this.sweep.crossed(this.zone.targets,this.strip,start,end,this.strip.width/2);
        for (const tank of this.zone.targets.slice()) {
            if (this.struck.has(tank) || (!inside(this.strip,at(tank),start,end) && !swept.has(tank))) continue;
            if (!this.mob.canStrike(tank,this.strip.from)) continue;
            this.struck.add(tank);
            this.hit(tank,hit,this.strip.from);
        }
        return d < this.strip.length;
    }
}

class Charger extends SuperSkill {
    protected readonly spec = rules.charger;
    private warnTicks: number = rules.charger.warn;
    public override get warn() { return this.warnTicks; }
    protected override get triggered() { return true; }
    protected override get accompaniesAct() { return true; }
    public override get holds() { return false; }
    private trail?: Trail;
    private stopped = false;
    protected override ready(target: LivingEntity) {
        this.warnTicks = this.mob.dodgeTicks(target, this.spec.warn);
        return true;
    }
    protected begin() { this.stopped = false; }
    protected override strike() {
        const {lasts,interval,hit,slow} = this.spec, width = 2 * this.reachFor(this.spec.width / 2), next = new WeakMap<LivingEntity,number>();
        this.trail = new Trail(this.zone,at(this.mob),this.mob.positionData.angle,width,lasts,this.mob,(tank,from) => {
            if (!this.mob.clearPath(from,at(tank))) return;
            tank.applyEffect("slow",{amount:slow,durationSec:2/SERVER_TPS,sourceKey:"crack"});
            if (this.now < (next.get(tank) ?? 0)) return;
            next.set(tank,this.now+interval);
            this.hit(tank,hit,from);
        });
        return true;
    }
    public override wall(nx: number,ny: number) {
        const a = this.mob.positionData.angle;
        if (this.trail && nx*Math.cos(a)+ny*Math.sin(a)<0) this.stopped = true;
    }
    protected override run(age: number) {
        const trail = this.trail!;
        trail.physicsData.size = distance(trail.positionData.values,at(this.mob));
        if (this.stopped) this.mob.stunned(this.spec.down);
        return !this.stopped && age < catalog.charge.ticks;
    }
    protected override end(cut: boolean) {
        this.trail = undefined;
        if (cut) this.mob.cancelCharge();
    }
}

class Sandstorm extends SuperSkill {
    protected readonly spec = rules.sandstorm;
    protected override get selfCentred() { return true; }
    private heading = 0;
    protected begin(target: LivingEntity) {
        const { turn, speed, radius } = this.spec;
        this.heading = this.mob.aim(target) - turn*Math.max(0,distance(at(this.mob),at(target))-this.delta)/speed;
        this.circle(at(this.mob),this.reachFor(radius));
    }
    protected override strike() {
        const { radius, count, lasts, interval, hit, push, turn, speed } = this.spec;
        const next = new WeakMap<LivingEntity,number>(), eye = at(this.mob), start = this.delta;
        for (let i=0;i<count;i++) {
            const angle = this.heading + i*2*Math.PI/count;
            new Patch(this.zone,"twister",eye,radius,lasts,this.mob,(tank,from) => {
                if (this.now < (next.get(tank) ?? 0) || !this.hit(tank,hit,from)) return;
                next.set(tank,this.now+interval);
                const a = Math.atan2(tank.positionData.y-from.y,tank.positionData.x-from.x);
                tank.applyExternalKnockback(push*Math.cos(a),push*Math.sin(a));
            },age => offset(eye,angle+turn*age,start+speed*age));
        }
        return false;
    }
}

class Antlion extends SuperSkill {
    protected readonly spec = rules.antlion;
    protected override get triggered() { return true; }
    protected override get accompaniesAct() { return true; }
    public override get holds() { return false; }
    private get lobRange() { return this.skillLength(this.spec.range); }
    protected override target() { return this.mob.nearest(this.lobRange); }
    private outside() {
        const funnel = mobAuraRadius("antlion", this.mob.physicsData.size);
        return this.mob.nearest(this.lobRange,this.zone.targets.filter(t => alive(t) && distance(at(t),at(this.mob)) > funnel));
    }
    protected override ready() { return !!this.outside(); }
    protected begin() {}
    protected override strike() { return true; }
    protected override run(age: number) {
        const { interval, count, radius, hit, slow, lasts, flight } = this.spec;
        if (age % interval === 0) {
            const target = this.outside();
            if (target) {
                const ticks = this.mob.lobTicks(flight, this.spec.range, distance(at(this.mob), at(target)));
                this.launch(at(this.mob),at(target),ticks,radius,hit,tank =>
                    tank.applyEffect("slow",{amount:slow,durationSec:lasts/SERVER_TPS,sourceKey:"sand"}));
            }
        }
        return age < (count-1)*interval;
    }
}

class SandWyrm extends SuperSkill {
    protected readonly spec = rules.sandWyrm;
    private segments: Mob[] = [];
    protected begin() {
        this.segments = this.mob.segments();
        this.mark("ring",at(this.mob),this.mob.physicsData.size,0,this.warn);
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const i = age / this.spec.interval;
        if (Number.isInteger(i)) {
            const part = this.segments[i];
            if (alive(part)) for (const side of [-1,1]) this.fireScaled("shell",part.positionData.angle + side*Math.PI/2,part);
        }
        return i < this.segments.length-1;
    }
}

/** Compare signed distances on successive ticks, so a moving tank can cross between frames. */
export class Wave {
    private previous = new Map<LivingEntity,number>();
    private crossed = new WeakSet<LivingEntity>();
    /** `gap` is the angle of an opening, 0 for none. There are two opposite ones, or a single one. */
    constructor(private centre: Point, private heading: number, private gap: number = rules.waveGap, private single = false) {}
    public inGap(cx: number, cy: number): boolean {
        if (!this.gap) return false;
        const side = Math.cos(Math.atan2(cy - this.centre.y, cx - this.centre.x) - this.heading);
        return (this.single ? side : Math.abs(side)) >= Math.cos(this.gap / 2);
    }

    public advance(targets: LivingEntity[], radius: number, hit: (tank: LivingEntity) => void) {
        // A vehicle entering the zone or leaving a dome behind the front has not crossed it.
        for (const tank of this.previous.keys()) if (!targets.includes(tank)) this.previous.delete(tank);
        for (const tank of targets.slice()) {
            const p = at(tank), d = distance(p,this.centre)-radius, before = this.previous.get(tank) ?? d;
            this.previous.set(tank,d);
            if (this.crossed.has(tank) || d*before > 0) continue;
            this.crossed.add(tank);
            const a = Math.atan2(p.y-this.centre.y,p.x-this.centre.x)-this.heading;
            const side = Math.cos(a);
            if (!this.gap || (this.single ? side : Math.abs(side)) < Math.cos(this.gap/2)) hit(tank);
        }
    }
}

/** Remember which side of a moving beam a tank occupied on the previous tick. */
export class BeamSweep {
    private previous = new Map<LivingEntity,{ x: number; y: number; side: boolean }>();
    public reset() { this.previous.clear(); }
    public crossed(targets: LivingEntity[], line: Lane): Set<LivingEntity> {
        const hit = new Set<LivingEntity>();
        for (const tank of this.previous.keys()) if (!targets.includes(tank)) this.previous.delete(tank);
        const c = Math.cos(line.angle), s = Math.sin(line.angle);
        for (const tank of targets.slice()) {
            const p = at(tank), dx = p.x-line.from.x, dy = p.y-line.from.y;
            const along = dx*c+dy*s;
            if (along < 0 || along > line.length) {
                this.previous.delete(tank);
                continue;
            }
            const old = this.previous.get(tank), side = dy*c-dx*s >= 0;
            if (old && Math.hypot(p.x-old.x,p.y-old.y) <= 160 && old.side !== side) hit.add(tank);
            this.previous.set(tank,{x:p.x,y:p.y,side});
        }
        return hit;
    }
}

/** Remember a tank ahead of an advancing front. Driving against it, one can step past the part covered in a tick. */
export class ForwardSweep {
    private previous = new Map<LivingEntity,{ x: number; y: number; along: number }>();
    public reset() { this.previous.clear(); }
    public crossed(targets: LivingEntity[], line: Lane, from: number, to: number, half: number | ((tank: LivingEntity) => number)): Set<LivingEntity> {
        const hit = new Set<LivingEntity>();
        for (const tank of this.previous.keys()) if (!targets.includes(tank)) this.previous.delete(tank);
        const c = Math.cos(line.angle), s = Math.sin(line.angle);
        const dir = Math.sign(to - from);
        for (const tank of targets.slice()) {
            const p = at(tank), dx = p.x-line.from.x, dy = p.y-line.from.y;
            const along = dx*c+dy*s, away = Math.abs(dy*c-dx*s);
            if (along < 0 || along > line.length) {
                this.previous.delete(tank);
                continue;
            }
            const old = this.previous.get(tank);
            const reach = typeof half === "function" ? half(tank) : half;
            if (old && dir && Math.hypot(p.x-old.x,p.y-old.y) <= 160 && away <= reach &&
                (old.along - from) * dir > 0 && (along - to) * dir <= 0) hit.add(tank);
            this.previous.set(tank,{x:p.x,y:p.y,along});
        }
        return hit;
    }
}

class FrostCrystal extends SuperSkill {
    protected readonly spec = rules.frostCrystal;
    protected override get selfCentred() { return true; }
    private heading = 0;
    private wave!: Wave;
    protected begin(target: LivingEntity) {
        this.heading = this.mob.aim(target)+Math.PI/2;
        this.wave = new Wave(at(this.mob),this.heading);
        this.mark("wave:warn",at(this.mob),this.reachFor(this.spec.radius),this.heading,this.warn);
    }
    protected override strike() {
        this.mark("wave",at(this.mob),this.reachFor(this.spec.radius),this.heading,this.spec.lasts);
        return true;
    }
    protected override run(age: number) {
        const { lasts, hit, slow, slowTicks } = this.spec, radius = this.reachFor(this.spec.radius);
        this.wave.advance(this.zone.targets,radius*age/lasts,tank => {
            if (this.hit(tank,hit)) tank.applyEffect("slow",{amount:slow,durationSec:slowTicks/SERVER_TPS,sourceKey:"nova"});
        });
        return age < lasts;
    }
}

class Snowball extends SuperSkill {
    protected readonly spec = rules.snowball;
    protected override get triggered() { return true; }
    protected begin() {
        const { count, attempts, down } = this.spec, spread = this.reachFor(this.spec.spread), centre = at(this.mob);
        const size = mobRadius("snowball",rules.rarity);
        for (const p of this.places(centre,spread,size,count,attempts)) {
            const child = this.summon("snowball",p,Infinity);
            child?.makeSmall(Math.atan2(p.y-centre.y,p.x-centre.x));
        }
        this.mob.stunned(down);
    }
}

class Icewright extends SuperSkill {
    protected readonly spec = rules.icewright;
    private centre!: Point;
    private blocks: IceBlock[] = [];
    protected override ready(target: LivingEntity) { return this.mob.clearPath(at(this.mob),at(target)); }
    protected begin(target: LivingEntity) {
        const { cage, exit, perArc, radius } = this.spec, { block } = catalog.icewright;
        const centre = this.centre = at(target);
        this.circle(centre,radius);
        // Axis-aligned blocks: the inside edge of each end block is exit/2 from the horizontal diameter.
        const first = Math.asin((exit+block)/(2*cage));
        for (const side of [0,Math.PI]) for (let i=0;i<perArc;i++) {
            const p = offset(centre,side+first+i*(Math.PI-2*first)/(perArc-1),cage);
            if (this.blocked(p,block*Math.SQRT1_2)) continue;
            this.blocks.push(new IceBlock(this.zone,p,this.mob.group));
        }
    }
    protected override strike() { this.impact([this.centre],this.spec.radius,this.spec.hit); return false; }
    protected override end(cut: boolean) {
        if (cut) for (const block of this.blocks) if (block.hash && !block.physicsData.sides) block.destroy(false);
        this.blocks = [];
    }
}

abstract class RotatingVolley extends SuperSkill {
    protected abstract readonly spec: {every:number; warn:number; lasts:number; streams:number; volleys:number; turn:number};
    protected abstract readonly shot: "shell" | "venomShot";
    private initial = 0;
    private fired = 0;
    protected begin(target: LivingEntity) {
        this.initial = this.mob.aim(target);
        this.fired = 0;
        const baseSpeed = this.shot === "shell" ? catalog.ruins.speed : catalog.venom.speed;
        const baseLife = this.shot === "shell" ? catalog.ruins.life : catalog.venom.life;
        const range = this.zone.isSpiral
            ? baseSpeed * baseLife
            : this.skillShot(baseSpeed, baseLife).range + this.mob.physicsData.size + 45;
        for (let i=0;i<this.spec.streams;i++) this.lane(at(this.mob),this.initial+i*2*Math.PI/this.spec.streams,
            range,2*mobRadius(this.shot,this.mob.rarity),this.warn,"shot");
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const { lasts, turn, streams, volleys } = this.spec;
        const angle = this.mob.positionData.angle = this.initial + turn*age/lasts;
        if (this.fired < volleys && age*volleys >= this.fired*lasts) {
            for (let i=0;i<streams;i++) this.fireScaled(this.shot,angle + i*2*Math.PI/streams);
            this.fired++;
        }
        return age < lasts;
    }
}

class VenomStar extends RotatingVolley {
    protected readonly spec = rules.venomStar;
    protected readonly shot = "venomShot";
}

class Mudling extends SuperSkill {
    protected readonly spec = rules.mudling;
    protected override get selfCentred() { return true; }
    private mud: { p: Point; r: number }[] = [];
    protected override ready() {
        this.mud = [];
        const range = this.reachFor(this.spec.range);
        for (const g of this.zone.ground) {
            if (!(g instanceof Mud) || g.owner !== this.mob || g.deletionAnimation) continue;
            const {x,y} = g.positionData.values;
            if (distance(at(this.mob),{x,y}) <= range) this.mud.push({ p: { x, y }, r: g.physicsData.values.size });
        }
        return !!this.mud.length;
    }
    protected begin() { for (const { p, r } of this.mud) this.circle(p, r); }
    protected override strike() {
        for (const tank of this.zone.targets.slice()) {
            const t = at(tank);
            const patch = this.mud.find(({ p, r }) => distance(p, t) <= r && this.mob.clearPath(p, t));
            if (patch) this.hit(tank, this.spec.hit, patch.p);
        }
        return false;
    }
}

class Sentry extends RotatingVolley {
    protected readonly spec = rules.sentry;
    protected readonly shot = "shell";
    private until = 0;
    public override get soft() { return this.now < this.until; }
    protected override end(cut: boolean) { if (!cut) this.until = this.now + this.spec.overheat; }
}

class ShieldBearer extends SuperSkill {
    protected readonly spec = rules.shieldBearer;
    protected override get selfCentred() { return true; }
    protected override get elementMove() { return "bash"; }
    private until = 0;
    public override get shieldDown() { return this.now < this.until; }
    public override tick(tick: number) {
        if (this.until && !this.shieldDown) {
            this.until = 0;
            this.mob.nameData.name = this.mob.nameData.name.replace(/:lowered$/,"");
        }
        return super.tick(tick);
    }
    protected begin(target: LivingEntity) {
        const angle = this.mob.positionData.angle = this.mob.aim(target);
        this.mark("bash",at(this.mob),this.reachFor(this.spec.length),angle,this.warn);
    }
    protected override strike() {
        const { half, hit, push, lowered } = this.spec, length = this.reachFor(this.spec.length);
        for (const tank of this.zone.targets.slice()) {
            const a = this.mob.aim(tank);
            if (distance(at(tank),at(this.mob)) > length || Math.cos(a-this.mob.positionData.angle)<Math.cos(half)) continue;
            if (this.hit(tank,hit)) tank.applyExternalKnockback(push*Math.cos(a),push*Math.sin(a));
        }
        this.until = this.now+lowered;
        this.mob.nameData.name += ":lowered";
        return false;
    }
}

class RogueTank extends Dashes {
    protected readonly spec = rules.rogueTank;
    private heading = 0;
    private line!: Lane;
    protected begin(target: LivingEntity) {
        const dist = this.reachFor(this.spec.distance), p = at(this.mob), size = this.mob.physicsData.size;
        this.heading = this.mob.aim(target);
        const sides = [this.heading+Math.PI/2,this.heading-Math.PI/2];
        const [angle] = sides.sort((a,b) => this.mob.reach(dist,size,p,b,true)-this.mob.reach(dist,size,p,a,true));
        this.line = this.lane(p,angle,dist,size*2,this.warn,"dash");
    }
    protected override strike() {
        const { missiles,mines,minions,spread } = this.spec;
        for (const [kind,count] of [["missile",missiles],["mine",mines],["minion",minions]] as const) {
            for (let i=0;i<count;i++) {
                const a = this.heading+(i-(count-1)/2)*spread;
                if (kind === "missile") this.fireScaled(kind, a);
                else this.fire(kind, a);
            }
        }
        this.dash = new Dash(this.mob,this.zone,this.line);
        return true;
    }
    protected override run() { return this.dash!.step(this.spec.speed,()=>{}); }
}

class Mimic extends SuperSkill {
    protected readonly spec = rules.mimic;
    protected override get selfCentred() { return true; }
    private fakes: Mob[] = [];
    private placesToHide: Point[] = [];
    private drop = "";
    private get blastRadius() { return this.reachFor(this.spec.radius); }
    private get triggerRadius() { return this.reachFor(this.spec.trigger); }
    private get hideSpread() { return Math.max(this.reachFor(this.spec.spread), Math.ceil(2 * this.blastRadius) + 10); }
    protected override ready(target: LivingEntity) {
        const { count, attempts } = this.spec, origin = at(this.mob), heading = this.mob.aim(target);
        this.placesToHide = [origin];
        for (let i=0;i<attempts && this.placesToHide.length<=count;i++) {
            const p = offset(origin,heading+i*2*Math.PI/attempts,this.hideSpread);
            if (!this.mob.clearPath(origin,p) || this.blocked(p,this.mob.physicsData.size) ||
                this.placesToHide.some(q=>distance(p,q)<2*this.blastRadius)) continue;
            this.placesToHide.push(p);
        }
        return this.placesToHide.length === count+1;
    }
    protected begin() {
        const { count, arm } = this.spec;
        this.mob.disguise(true);
        this.drop = this.mob.nameData.name;
        const angle = this.mob.positionData.angle;
        const [real] = this.placesToHide.splice(1+Math.floor(this.zone.random()*count),1);
        this.mob.positionData.x = real.x;
        this.mob.positionData.y = real.y;
        this.fakes = this.placesToHide.map(p => {
            const fake = this.zone.spawnMob("mimic",this.mob.rarity,p.x,p.y);
            this.mob.adopt(fake);
            fake.makeSmall(angle);
            fake.nameData.name = this.drop;
            fake.orders = () => fake.halt();
            return fake;
        });
        // All five locations get the same warning so the drawing cannot give away the real drop.
        for (const p of [real,...this.placesToHide]) this.circle(p,this.blastRadius,arm);
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const { period, slit, arm, hit, lasts } = this.spec;
        this.mob.nameData.name = age%period >= period-slit ? `mob:mimic:${this.mob.rarity}:slit` : this.drop;
        if (age >= arm) for (const fake of this.fakes) {
            if (!alive(fake)) continue;
            const p = at(fake);
            if (!this.zone.targets.some(t=>!t.isPhased() && distance(p,at(t))<=this.triggerRadius && fake.clearPath(p,at(t)))) continue;
            this.impact([p],this.blastRadius,hit);
            fake.destroy(false);
        }
        return age < lasts;
    }
    protected override end() {
        for (const fake of this.fakes) if (fake.hash) fake.destroy(false);
        this.fakes = [];
        this.mob.disguise(false);
    }
}

class Pylon extends SuperSkill {
    protected readonly spec = rules.pylon;
    private spot!: Point;
    private rod?: Mob;
    private links: ActiveTether[] = [];
    private next = new WeakMap<LivingEntity,number>();
    private towers() {
        const other = this.mob.otherPylon;
        return other && alive(other) ? [this.mob,other] : [this.mob];
    }
    protected override ready(target: LivingEntity) {
        if (this.towers().some(m=>m.jammed)) return false;
        const { attempts,offset:away } = this.spec;
        for (let i=0;i<attempts;i++) {
            const p = offset(at(target),this.mob.aim(target)+i*2*Math.PI/attempts,away);
            if (!this.open(p,catalog.species.rod.radius) || !this.towers().every(m=>m.clearPath(at(m),p))) continue;
            this.spot = p;
            return true;
        }
        return false;
    }
    protected begin() {
        this.mob.clearArc();
        this.circle(this.spot,catalog.species.rod.radius,this.warn,"spawn");
        const towers = this.towers();
        const warn = (a: Point,b: Point) => this.mark(`lane:${catalog.pylon.width}`,a,distance(a,b),Math.atan2(b.y-a.y,b.x-a.x),this.warn);
        for (const tower of towers) warn(at(tower),this.spot);
        if (towers.length > 1) warn(at(towers[0]),at(towers[1]));
    }
    protected override strike() {
        const rod = this.rod = this.summon("rod",this.spot,1);
        if (!rod) return false;
        rod.onBroken = () => this.cancel();
        const towers = this.towers();
        const link = (a: Mob,b: Mob) => {
            if (a.clearPath(at(a),at(b))) this.links.push(this.zone.game.addTether(a,b,TetherKind.PylonArc,this.spec.color));
        };
        for (const tower of towers) link(tower,rod);
        if (towers.length > 1) link(towers[0],towers[1]);
        return true;
    }
    protected override run(age: number) {
        if (!this.rod || !alive(this.rod) || age >= this.spec.lasts) return false;
        const { width, every, harm, silenceSec } = catalog.pylon;
        for (const link of this.links.slice()) {
            const {source,target} = link;
            if (!alive(source) || !alive(target)) {
                this.zone.game.dropTether(link);
                this.links.splice(this.links.indexOf(link),1);
                continue;
            }
            const a = at(source), b = at(target);
            for (const tank of this.zone.targets.slice()) {
                const p = at(tank);
                if (this.now < (this.next.get(tank) ?? 0) || alongLine(a.x,a.y,b.x,b.y,p.x,p.y).away > width/2+tank.physicsData.size) continue;
                if (!this.hit(tank,catalog.species.pylon.damage*harm,a)) continue;
                this.next.set(tank,this.now+every);
                tank.applyEffect("emp",{durationSec:silenceSec,sourceActor:this.mob.toCombatActorRef()});
            }
            if (hasActiveDendroCores(this.zone.game)) {
                triggerDendroCoresOnSegment(this.zone.game, this.mob, a.x, a.y, b.x, b.y, width * 0.5, this.now);
            }
        }
        return true;
    }
    protected override end() {
        for (const link of this.links) this.zone.game.dropTether(link);
        this.links = [];
        if (this.rod?.hash && this.rod.healthData.health > 0) this.rod.destroy(false);
        this.rod = undefined;
    }
}

class RocketNest extends SuperSkill {
    protected readonly spec = rules.rocketNest;
    private fired = 0;
    public override get soft() { return this.active; }
    protected begin(target: LivingEntity) {
        this.fired = 0;
        this.mob.positionData.angle = this.mob.aim(target);
        this.mob.nameData.name += ":open";
        this.mark("ring",at(this.mob),this.mob.physicsData.size,0,this.warn);
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const { count, lasts, spread } = this.spec;
        if (this.fired < count && age*(count-1) >= this.fired*lasts) {
            this.fireScaled("missile",this.mob.positionData.angle+(this.fired-(count-1)/2)*spread);
            this.fired++;
        }
        return age < lasts;
    }
    protected override end() { this.mob.nameData.name = this.mob.nameData.name.replace(/:open$/,""); }
}

class Carrier extends SuperSkill {
    protected readonly spec = rules.carrier;
    private columns: { drone: Mob; start: Point; angle: number; dropped: number }[] = [];
    protected begin(target: LivingEntity) {
        const { count, spacing, length } = this.spec, angle = this.mob.aim(target);
        const centre = offset(at(target),angle,-length/2);
        this.columns = [];
        for (let i=0;i<count;i++) {
            const start = offset(centre,angle+Math.PI/2,(i-(count-1)/2)*spacing);
            if (!this.mob.clearPath(at(this.mob),start)) continue;
            const drone = this.summon("drone",start,count);
            if (!drone) continue;
            drone.orders = () => drone.halt();
            drone.sweep(true);
            drone.positionData.angle = angle;
            this.columns.push({ drone,start,angle,dropped:0 });
        }
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const { length,speed,bombs,flight,radius,hit } = this.spec, d = Math.min(length,age*speed);
        for (const column of this.columns) {
            const { drone,start,angle,dropped } = column;
            if (!alive(drone)) continue;
            const p = offset(start,angle,d);
            if (!drone.clearPath(at(drone),p) || this.blocked(p,drone.physicsData.size,true)) { drone.destroy(false); continue; }
            drone.positionData.x = p.x;
            drone.positionData.y = p.y;
            const along = dropped*length/(bombs-1);
            if (dropped < bombs && d >= along) {
                this.launch(p,offset(start,angle,along),flight,radius,hit);
                column.dropped++;
            }
        }
        return d < length && this.columns.some(c=>alive(c.drone));
    }
    protected override end(cut: boolean) {
        for (const {drone} of this.columns) if (alive(drone)) {
            if (!cut) drone.destroy(false);
            else { this.mob.recallDrones([drone]); drone.lasts(catalog.swarm.lifetime); }
        }
        this.columns = [];
    }
}

class Barrel extends SuperSkill {
    protected readonly spec = rules.barrel;
    private points: Point[] = [];
    protected begin(target: LivingEntity) {
        const { count, spacing, radius } = this.spec, heading = this.mob.aim(target)+Math.PI/2;
        this.points = Array.from({length:count},(_,i)=>offset(at(target),heading,(i-(count-1)/2)*spacing))
            .filter(p=>this.mob.clearPath(at(this.mob),p) && !this.zone.domeGrid.at(p.x,p.y,catalog.species.barrel.radius));
        for (const p of this.points) this.circle(p,radius,this.warn,"drop");
    }
    protected override strike() {
        const { flight, fuse, radius, hit, size } = this.spec, since = this.now, from = at(this.mob);
        for (const p of this.points) {
            const air = this.mob.lobTicks(flight, rules.range, distance(from, p));
            const keg = this.zone.spawnMob("barrel",rules.rarity,from.x,from.y);
            this.mob.adopt(keg);
            this.mob.setFree(keg);
            keg.makeSmall(0);
            keg.nameData.name = `mob:barrel:${keg.rarity}`;
            keg.positionData.flags |= PositionFlags.canMoveThroughWalls;
            const body = keg.physicsData.size *= size;
            const mark = new Mark(this.zone,"circle:drop",p,radius,0,air+fuse,this.mob);
            const burst = () => {
                if (mark.hash) mark.destroy(false);
                this.impact([p],radius,hit);
            };
            keg.onBroken = () => {
                if (this.now-since >= air) burst();
                else if (mark.hash) mark.destroy(false);
            };
            keg.orders = () => {
                const age = this.now-since;
                keg.halt();
                fly(keg,from,p,Math.min(1,age/air),body);
                if (age === air) keg.nameData.name += ":hiss";
                if (age >= air+fuse) { burst(); keg.destroy(false); }
            };
        }
        return false;
    }
}

class Magnet extends SuperSkill {
    protected readonly spec = rules.magnet;
    private orbit: Mob[] = [];
    private heading = 0;
    protected begin(target: LivingEntity) {
        this.heading = this.mob.aim(target);
        this.mark("ring",at(this.mob),mobAuraRadius("magnet",this.mob.physicsData.size),0,this.warn);
    }
    protected override warning(left: number) {
        const { limit,turn } = this.spec, orbit = this.reachFor(this.spec.orbit), centre = at(this.mob);
        for (const bullet of this.mob.attracted()) {
            if (this.orbit.length >= limit) break;
            if (!this.mob.clearPath(centre,at(bullet))) continue;
            bullet.destroy(false);
            const captured = this.zone.spawnMob("shell",this.mob.rarity,centre.x,centre.y);
            captured.setLook(shellLook(this.mob.kind));
            this.mob.adopt(captured);
            captured.orders = () => captured.halt();
            captured.orbiting = captured.hasCustomCollision = true;
            captured.positionData.flags |= PositionFlags.canMoveThroughWalls;
            this.orbit.push(captured);
        }
        this.orbit.forEach((shot,i) => {
            const a = this.heading + (this.warn-left)*turn + i*2*Math.PI/this.orbit.length;
            const p = offset(centre,a,this.mob.reach(orbit,shot.physicsData.size,centre,a));
            shot.positionData.x = p.x;
            shot.positionData.y = p.y;
        });
    }
    protected override strike() {
        const count = this.orbit.filter(alive).length;
        for (let i=0;i<count;i++) this.fireScaled("shell",this.heading+i*2*Math.PI/count);
        return false;
    }
    protected override end() {
        for (const shot of this.orbit) if (shot.hash) shot.destroy(false);
        this.orbit = [];
    }
}

class Repairer extends SuperSkill {
    protected readonly spec = rules.repairer;
    private lost = 0;
    private kind: "shieldBearer" | "sentry" = "shieldBearer";
    private site!: Point;
    protected override ready() {
        if ([...this.children].filter(alive).length >= this.spec.limit) return false;
        this.kind = this.zone.random() < .5 ? "shieldBearer" : "sentry";
        const radius = mobRadius(this.kind,rules.rarity);
        const dist = this.reachFor(this.spec.distance) + mobSizeDelta(this.kind, radius);
        const [p] = this.places(at(this.mob),dist,radius,1,this.spec.attempts);
        if (!p) return false;
        this.site = p;
        return true;
    }
    protected begin() {
        this.lost = 0;
        this.circle(this.site,mobRadius(this.kind,rules.rarity),this.warn,"spawn");
    }
    public override lostHealth(amount: number) {
        if (this.active && (this.lost += amount) >= this.mob.healthData.maxHealth*this.spec.loss) this.abort();
    }
    protected override strike() {
        this.summon(this.kind,this.site,this.spec.limit);
        return false;
    }
}

class Burrower extends SuperSkill {
    protected readonly spec = rules.burrower;
    protected override get triggered() { return true; }
    private cracks: Lane[] = [];
    protected begin(target: LivingEntity) {
        const { count, width } = this.spec, length = this.reachFor(this.spec.length), heading = this.mob.aim(target);
        this.cracks = Array.from({length:count},(_,i)=>this.lane(at(this.mob),heading+i*2*Math.PI/count,length,width));
    }
    protected override strike() { this.lanes(this.cracks,this.spec.hit); return false; }
}

class Sucker extends SuperSkill {
    protected readonly spec = rules.sucker;
    protected begin() {
        const { count, attempts, hatch, crack, limit } = this.spec, spread = this.reachFor(this.spec.spread), due = this.now+Math.ceil(hatch);
        const sites = this.places(at(this.mob),spread,mobRadius("sucker",rules.rarity),count,attempts);
        for (const p of sites) {
            const egg = this.summon("egg",p,limit+count);
            if (!egg) continue;
            egg.orders = () => {
                if (this.now === due-crack) egg.nameData.name += ":crack";
                if (this.now < due) return;
                egg.destroy(false);
                const living = [...this.children].filter(m=>m.kind==="sucker" && alive(m));
                if (living.length < limit) this.summon("sucker",p,limit+count);
            };
        }
    }
}

class FallenTank extends SuperSkill {
    protected readonly spec = rules.fallenTank;
    private warnTicks: number = rules.fallenTank.warn;
    public override get warn() { return this.warnTicks; }
    protected override get lockRange() { return this.zone.isSpiral ? super.lockRange : this.mob.chargeRange(rules.range); }
    protected override get retaliationRange() { return Math.max(this.lockRange, this.reachFor(rules.retaliation)); }
    private get landingRadius() { return this.reachFor(this.spec.radius); }
    private landing!: Point;
    protected override ready(target: LivingEntity) {
        if (!this.canLand(at(target))) return false;
        this.warnTicks = this.mob.dodgeTicks(target, this.spec.warn);
        return true;
    }
    private canLand(p: Point) {
        const r = this.mob.physicsData.size;
        return !this.mob.held && !this.blocked(p,r) && this.mob.clearPath(at(this.mob),p);
    }
    protected begin(target: LivingEntity) { this.jump(target); }
    private jump(target: LivingEntity) {
        this.landing = at(target);
        this.circle(this.landing,this.landingRadius);
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        if (age && age < this.warn) return true;
        const { hit, push, shells, mines, down } = this.spec, p = this.landing;
        if (!this.canLand(p)) return false;
        const incoming = Math.atan2(p.y-this.mob.positionData.y,p.x-this.mob.positionData.x);
        this.mob.positionData.x = p.x;
        this.mob.positionData.y = p.y;
        this.impact([p],this.landingRadius,hit,tank => {
            const a = distance(p,at(tank)) ? this.mob.aim(tank) : incoming;
            tank.applyExternalKnockback(push*Math.cos(a),push*Math.sin(a));
        });
        if (this.mob.variant === "spike") {
            const target = !age && this.target();
            if (target && this.ready(target)) { this.jump(target); return true; }
        } else {
            const ac = this.mob.variant === "ac", count = ac ? shells : mines;
            for (let i=0;i<count;i++) {
                const a = incoming+i*2*Math.PI/count;
                if (ac) this.fireScaled("shell", a);
                else this.fire("mine", a);
            }
        }
        this.mob.stunned(down);
        return false;
    }
}

class AlphaPentagon extends SuperSkill {
    protected readonly spec = rules.alphaPentagon;
    private guards: { unit: Mob; angle: number; mark?: Mark; line?: Lane; sweep: ForwardSweep }[] = [];
    private struck = new Set<LivingEntity>();
    private get launchLength() { return this.zone.isSpiral ? this.spec.length : this.skillLength(this.spec.length); }
    private get launchSpeed() { return this.spec.speed * this.mob.shotSpeedScale; }
    // Guards released by an interruption are still alive, no longer orbiting and still count against the limit.
    protected override ready() { return ![...this.children].some(alive); }
    protected begin(target: LivingEntity) {
        const { count, turns } = this.spec, orbit = this.reachFor(this.spec.orbit), heading = this.mob.aim(target);
        this.struck.clear();
        for (let i=0;i<count;i++) {
            const angle = heading + i*2*Math.PI/count, p = offset(at(this.mob),angle-turns*2*Math.PI,orbit);
            if (!this.mob.clearPath(at(this.mob),p)) continue;
            const unit = this.summon("pentagon",p,count);
            if (!unit) continue;
            unit.inFormation = true;
            unit.sweep(true);
            this.guards.push({unit,angle,sweep:new ForwardSweep()});
        }
    }
    protected override warning(left: number) {
        const { turns } = this.spec, orbit = this.reachFor(this.spec.orbit);
        for (const {unit,angle} of this.guards) if (alive(unit)) {
            const a = angle - turns*2*Math.PI*left/this.warn;
            const p = offset(at(this.mob),a,orbit);
            if (this.blocked(p,unit.physicsData.size) || !unit.clearPath(at(unit),p)) {
                unit.destroy(false); continue;
            }
            if (!unit.advanceTo(p)) return this.cancel();
            unit.positionData.angle = a;
        }
    }
    protected override strike() {
        this.warning(0);
        const maxLen = this.launchLength;
        for (const guard of this.guards) {
            const { unit,angle } = guard;
            if (!alive(unit)) continue;
            const from = at(unit), width = unit.physicsData.size*2;
            const length = unit.reach(maxLen,width/2,from,angle,true);
            guard.line = { from,angle,length,width };
            guard.mark = this.mark(`dash:${width}`,from,length,angle,this.spec.aim);
        }
        return true;
    }
    protected override run(age: number) {
        const { aim,hit } = this.spec, speed = this.launchSpeed, length = this.launchLength, d = (age-aim)*speed;
        for (const {unit,line,mark,sweep} of this.guards) {
            if (!alive(unit)) { if (mark?.hash) mark.destroy(false); continue; }
            if (!line || d < 0) { sweep.reset(); continue; }
            const p = offset(line.from,line.angle,Math.min(line.length,d));
            if (this.blocked(p,unit.physicsData.size) || !unit.clearPath(at(unit),p)) { unit.destroy(false); continue; }
            if (!unit.advanceTo(p)) { unit.destroy(false); continue; }
            const start = Math.max(0,d-speed), end = Math.min(d,line.length);
            const swept = sweep.crossed(this.zone.targets,line,start,end,
                tank => unit.physicsData.size+tank.physicsData.size);
            for (const tank of this.zone.targets.slice()) {
                const half = unit.physicsData.size+tank.physicsData.size;
                if (this.struck.has(tank) || (!inside(line,at(tank),start,end,half) && !swept.has(tank))) continue;
                if (!this.mob.canStrike(tank,line.from)) continue;
                this.struck.add(tank);
                this.hit(tank,hit,line.from);
            }
            if (d >= line.length) unit.destroy(false);
        }
        return d < length;
    }
    protected override end(cut: boolean) {
        for (const {unit} of this.guards) if (alive(unit)) {
            unit.inFormation = false;
            unit.sweep(false);
            if (cut) unit.lasts(catalog.swarm.lifetime);
            else unit.destroy(false);
        }
        this.guards = [];
    }
}

class Mirror extends SuperSkill {
    protected readonly spec = rules.mirror;
    private blocks = 0;
    private line!: Lane;
    protected override get minimumInterval() { return this.spec.every; }
    public override glass(hits: number, broken: boolean) {
        if (broken) { this.blocks = 0; this.cancel(); }
        else this.blocks += hits;
    }
    protected override ready() { return this.blocks >= this.spec.blocks; }
    protected begin() {
        this.blocks = 0;
        this.mob.focusGlass(true);
        this.line = this.lane(at(this.mob),this.mob.positionData.angle,this.skillLength(this.spec.length),this.spec.width);
    }
    protected override strike() { this.lanes([this.line],this.spec.hit); return false; }
    protected override end() { this.mob.focusGlass(false); }
    public override reset() { super.reset(); this.blocks = 0; }
}

class Wraith extends SuperSkill {
    protected readonly spec = rules.wraith;
    private warnTicks: number = rules.wraith.warn;
    public override get warn() { return this.warnTicks; }
    protected override get triggered() { return true; }
    protected override get accompaniesAct() { return true; }
    public override get holds() { return false; }
    private shadows: { line: Lane; delay: number; struck: Set<LivingEntity>; sweep: ForwardSweep }[] = [];
    protected override ready(target: LivingEntity) {
        if (!this.mob.clearPath(at(this.mob),at(target))) return false;
        this.warnTicks = this.mob.dodgeTicks(target,this.spec.warn);
        return true;
    }
    private dashLength() {
        const { dash,speed } = catalog.wraith;
        return this.zone.isSpiral ? dash*speed : this.mob.chargeRange(dash*speed);
    }
    protected begin(target: LivingEntity) {
        const aim = this.mob.aim(target), centre = at(target);
        const width = this.mob.physicsData.size*2, length = this.dashLength();
        this.shadows = Array.from({length:this.spec.shadows},(_,i)=>{
            const angle = aim+(i ? -1 : 1)*this.spec.turn;
            const approach = this.mob.reach(distance(at(this.mob),centre),width/2,centre,angle+Math.PI,true);
            const from = offset(centre,angle,-approach);
            const line = {from,angle,width,length:this.mob.reach(length,width/2,from,angle,true)};
            return { line, delay:Math.ceil((i+1)*this.spec.gap), struck:new Set<LivingEntity>(), sweep:new ForwardSweep() };
        });
    }
    protected override warning(left: number) {
        for (const {line,delay} of this.shadows) if (line.length && this.warn-left===delay) {
            this.mark(`dash:${line.width}`,line.from,line.length,line.angle,this.warn);
        }
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const {speed} = catalog.wraith, dash = Math.ceil(this.dashLength()/speed);
        for (const shadow of this.shadows) {
            const {line,delay,struck} = shadow, tick = age-delay;
            if (tick<0 || tick>dash || !line.length) continue;
            if (!tick) this.mark(`shadow:${line.width}`,line.from,line.length,line.angle,line.length/speed);
            const d = tick*speed;
            const start = Math.max(0,d-speed), end = Math.min(line.length,d);
            const swept = shadow.sweep.crossed(this.zone.targets,line,start,end,
                tank => this.mob.physicsData.size+tank.physicsData.size);
            for (const tank of this.zone.targets.slice()) {
                const half = this.mob.physicsData.size+tank.physicsData.size;
                if (struck.has(tank) || (!inside(line,at(tank),start,end,half) && !swept.has(tank))) continue;
                if (!this.mob.canStrike(tank,line.from)) continue;
                struck.add(tank);
                this.hit(tank,this.spec.hit,line.from);
            }
        }
        return age < dash + Math.ceil(this.spec.shadows*this.spec.gap);
    }
    protected override end(cut: boolean) {
        this.shadows = [];
        if (cut) this.mob.stopDash();
    }
}

class Catapult extends SuperSkill {
    protected readonly spec = rules.catapult;
    private prey: LivingEntity[] = [];
    private fired = 0;
    protected override ready(target: LivingEntity) {
        const centre = at(this.mob), away = (t: LivingEntity) => distance(centre,at(t));
        const near = this.reachFor(this.spec.near), range = this.lockRange;
        this.prey = this.zone.targets.filter(t => alive(t) && away(t)>=near && this.mob.clearPath(centre,at(t)) &&
            (target===t || this.mob.nearest(range,[t]))).sort((a,b)=>away(a)-away(b)).slice(0,this.spec.targets);
        return this.prey.length>0;
    }
    protected begin() { this.fired = 0; }
    protected override strike() { return true; }
    protected override run(age: number) {
        const { count,gap,radius,hit } = this.spec, near = this.reachFor(this.spec.near), retaliation = this.retaliationRange;
        if (age >= this.fired*gap) {
            for (const tank of this.prey) {
                if (!alive(tank) || !this.zone.targets.includes(tank) || distance(at(tank),at(this.mob))<near || !this.mob.nearest(retaliation,[tank])) continue;
                const ticks = this.mob.lobTicks(catalog.catapult.flight, catalog.catapult.range[1], distance(at(this.mob), at(tank)));
                this.launch(at(this.mob),at(tank),ticks,radius,hit);
            }
            this.fired++;
        }
        return this.fired<count;
    }
    protected override end() { this.prey = []; }
}

class Cluster extends SuperSkill {
    protected readonly spec = rules.cluster;
    private rays: Lane[] = [];
    private heading = 0;
    // The body keeps refracting while the two volleys are being telegraphed.
    protected override get accompaniesAct() { return true; }
    public override get holds() { return false; }
    private fan(angle: number, ticks: number) {
        const { count,width } = this.spec, length = this.skillLength(this.spec.length);
        this.rays = Array.from({length:count},(_,i)=>this.lane(at(this.mob),angle+i*2*Math.PI/count,length,width,ticks));
    }
    protected begin(target: LivingEntity) { this.fan(this.heading=this.mob.aim(target),this.warn); }
    protected override strike() {
        this.lanes(this.rays,this.spec.hit);
        this.fan(this.heading+this.spec.turn,this.spec.gap);
        return true;
    }
    protected override run(age: number) {
        if (age<this.spec.gap) return true;
        this.lanes(this.rays,this.spec.hit);
        return false;
    }
}

class Prism extends SuperSkill {
    protected readonly spec = rules.prism;
    protected override get triggered() { return true; }
    protected override get accompaniesAct() { return true; }
    public override get holds() { return false; }
    private readonly offsets = [-this.spec.spread,0,this.spec.spread];
    private reversed = false;
    public override get beams() { return this.offsets; }
    protected begin() { this.reversed = false; }
    protected override strike() { return true; }
    protected override run() { return true; } // The existing beam clock ends both passes.
    public override reverseSweep() {
        if (this.reversed) { this.finish(false); return 0; }
        this.reversed = true;
        return this.spec.reverse;
    }
    protected override end() { this.mob.stopSweep(); }
}

class Ember extends SuperSkill {
    protected readonly spec = rules.ember;
    private sites: {from:Point; lasts:number}[] = [];
    private angle = 0;
    private get wallSpeed() { return this.spec.speed * this.mob.shotSpeedScale; }
    protected begin(target: LivingEntity) {
        const { width, gap, radius, count, beforeGap, lasts } = this.spec, speed = this.wallSpeed;
        const range = this.zone.isSpiral ? lasts*this.spec.speed : this.skillLength(lasts*this.spec.speed);
        this.angle = this.mob.aim(target);
        this.sites = [];
        let edge = -width/2;
        for (const n of [beforeGap,count-beforeGap]) {
            const span = (width-gap)*n/count;
            const across = (d: number) => offset(at(this.mob),this.angle+Math.PI/2,edge+d);
            for (let i=0;i<n;i++) {
                const from = across(radius+i*(span-2*radius)/(n-1));
                if (!this.mob.clearPath(at(this.mob),from)) continue;
                const path = this.flightPath(from,this.angle,range,radius,true);
                if (path) this.sites.push({from,lasts:path.length/speed});
            }
            edge += span+gap;
        }
    }
    protected override strike() {
        const { radius } = this.spec, velocity = offset({x:0,y:0},this.angle,this.wallSpeed);
        for (const {from,lasts} of this.sites) if (this.mob.clearPath(at(this.mob),from)) {
            new Fire(this.zone,from,(tank,p)=>this.hit(tank,catalog.species.ember.damage,p),this.mob.group,{from,velocity,radius,lasts},undefined,this.mob);
        }
        return false;
    }
}

class Tombstone extends SuperSkill {
    protected readonly spec = rules.tombstone;
    private centre!: Point;
    private graves: { marker: Grave; kind: Species; point: Point; size: number }[] = [];
    protected override ready() { return [...this.children].filter(alive).length < this.spec.limit; }
    protected begin(target: LivingEntity) {
        const { count, attempts, blocked } = this.spec, spread = this.reachFor(this.spec.spread);
        const area = catalog.zones.find(z=>`expedition/${z.id}`===this.zone.game.gamemode)!;
        const roster = area.mobs.filter(m=>!m.elite && m.id!=="tombstone" && m.id!=="gunboat" && m.id!=="torpedoboat");
        const centre = this.centre = at(target), origin = at(this.mob);
        const heading = this.zone.random()*2*Math.PI;
        for (let i=0;i<attempts && this.graves.length<count;i++) {
            const kind = roster[Math.floor(this.zone.random()*roster.length)].id as Species;
            const size = mobRadius(kind,rules.rarity);
            const angle = heading + 2*Math.PI*((i%count)/count+Math.floor(i/count)/attempts);
            const point = offset(centre,angle,rules.safe+(spread-rules.safe)*this.zone.random());
            if (distance(point,origin)<size+this.mob.physicsData.size || !this.open(point,size) || !this.mob.clearPath(origin,point) ||
                this.graves.some(g=>distance(point,g.point)<Math.max(rules.safe,g.size+size))) continue;
            const marker = new Grave(this.zone,{kind,at:point,size},()=>this.active,()=>{},this.mob.group,Infinity);
            this.graves.push({marker,kind,point,size});
            this.circle(point,blocked,this.warn,"spawn");
        }
    }
    protected override strike() {
        const {blocked,limit,health,attempts} = this.spec, spread = this.reachFor(this.spec.spread);
        for (const {kind,point,size} of this.graves) {
            if (!this.mob.clearPath(at(this.mob),point) || [...this.zone.players.values()].some(t=>alive(t) && distance(point,at(t))<=blocked)) continue;
            // Only a centre within 90 cancels the grave. Respect the 200-unit safety margin at emergence too.
            const site = this.open(point,size) ? point : this.places(point,rules.safe,size,attempts,attempts)
                .find(p=>distance(p,this.centre)<=spread && this.mob.clearPath(at(this.mob),p) &&
                    !this.graves.some(g=>g.point!==point && distance(p,g.point)<size+g.size));
            if (!site) continue;
            const unit = this.summon(kind,site,limit);
            if (unit) unit.healthData.health = unit.healthData.maxHealth *= health;
        }
        return false;
    }
    protected override end() {
        for (const {marker} of this.graves) if (marker.hash) marker.destroy(false);
        this.graves = [];
    }
}

class Guardian extends SuperSkill {
    protected readonly spec = rules.guardian;
    private fronts: { wave: Wave; centre: Point; angle: number; delay: number }[] = [];
    protected begin(target: LivingEntity) {
        const { radius, gap, turn } = this.spec, p = at(this.mob), first = this.mob.aim(target)+Math.PI/2;
        this.fronts = [0,gap].map((delay,i)=>{
            const angle = first+i*turn;
            this.mark("wave:warn",p,radius,angle,this.warn+delay);
            return { wave:new Wave(p,angle),centre:p,angle,delay };
        });
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const {radius,lasts,gap,hit} = this.spec;
        for (const {wave,centre,angle,delay} of this.fronts) {
            const t = age-delay;
            if (t<0 || t>lasts) continue;
            if (!t) this.mark("wave",centre,radius,angle,lasts);
            wave.advance(this.zone.targets,radius*t/lasts,tank=>this.hit(tank,hit,centre));
        }
        return age<gap+lasts;
    }
    protected override end() { this.fronts = []; }
}

class Summoner extends SuperSkill {
    protected readonly spec = rules.summoner;
    private paths: Lane[] = [];
    protected begin(target: LivingEntity) {
        const { count,width,gap,distance } = this.spec, half = count/2, angle = this.mob.aim(target);
        const radius = mobRadius("cube",rules.rarity), across = angle+Math.PI/2;
        const inner = gap/2+radius, outer = width/2-radius;
        // Aim the innermost cube at the tank, so it must move into the opening.
        const centre = offset(at(this.mob),across,-inner);
        this.paths = [];
        for (const side of [-1,1]) for (let i=0;i<half;i++) {
            const p = offset(centre,across,side*(inner+(outer-inner)*i/(half-1)));
            if (!this.open(p,radius) || !this.mob.clearPath(at(this.mob),p)) continue;
            const path = this.flightPath(p,angle,distance,radius,true);
            if (path) this.paths.push(path);
        }
    }
    protected override strike() {
        const {speed,count} = this.spec, start = this.now;
        for (const line of this.paths) {
            const cube = this.summon("cube",line.from,count);
            if (!cube) continue;
            cube.physicsData.flags |= PhysicsFlags.noOwnTeamCollision;
            cube.positionData.angle = line.angle;
            cube.orders = () => {
                const d = Math.min((this.now-start)*speed,line.length);
                const p = offset(line.from,line.angle,d), r = cube.physicsData.size;
                if (!cube.clearPath(at(cube),p) || this.blocked(p,r,true)) return cube.destroy(false);
                cube.halt();
                cube.positionData.x = p.x;
                cube.positionData.y = p.y;
                if (d>=line.length) cube.destroy(false);
            };
        }
        return false;
    }
}

class Defender extends SuperSkill {
    protected readonly spec = rules.defender;
    protected override get triggered() { return true; }
    protected override get accompaniesAct() { return true; }
    private traps: { mine: Mob; p: Point; mark: Mark }[] = [];
    protected override ready() { return !!this.mob.traps().length; }
    protected begin() {
        this.traps = this.mob.traps().map(mine=>{
            mine.halt();
            const p = at(mine);
            mine.orders = () => {
                mine.halt();
                mine.positionData.x = p.x;
                mine.positionData.y = p.y;
            };
            mine.styleData.flags |= StyleFlags.isFlashing;
            return {mine,p,mark:this.circle(p,this.spec.radius)};
        });
    }
    protected override warning() {
        for (const {mine,mark} of this.traps) if (!alive(mine) && mark.hash) mark.destroy(false);
    }
    protected override strike() {
        const live = this.traps.filter(({mine})=>alive(mine));
        this.impact(live.map(({p})=>p),this.spec.radius,this.spec.hit);
        for (const {mine} of live) mine.destroy(false);
        return false;
    }
    protected override end() {
        for (const {mine} of this.traps) if (alive(mine)) {
            mine.styleData.flags &= ~StyleFlags.isFlashing;
            mine.orders = undefined;
        }
        this.traps = [];
    }
}

class FallenOverlord extends SuperSkill {
    protected readonly spec = rules.fallenOverlord;
    private centre!: Point;
    private heading = 0;
    private drones: Mob[] = [];
    private starts = new Map<number,Point>();
    private readonly sizes = Array<number>(this.spec.count).fill(mobRadius("drone",rules.rarity));
    private slots(radius: number) { return ring(this.centre,radius,this.sizes,this.spec.gap,this.heading); }
    protected begin(target: LivingEntity) {
        const {radius,inner} = this.spec;
        this.centre = at(target);
        this.heading = this.mob.aim(target);
        const ends = this.slots(inner);
        this.slots(radius).forEach(({from,size},i)=>{
            if (!this.mob.clearPath(at(this.mob),from) || !this.open(from,size)) return;
            const to = ends[i].from, angle = Math.atan2(to.y-from.y,to.x-from.x);
            if (this.flightPath(from,angle,distance(from,to),size,true)) this.starts.set(i,from);
        });
    }
    protected override strike() {
        const { count } = this.spec;
        this.starts.forEach((from,i)=>{
            if (!this.mob.clearPath(at(this.mob),from)) return;
            const drone = this.summon("drone",from,count);
            if (!drone) return;
            drone.physicsData.flags |= PhysicsFlags.noOwnTeamCollision;
            drone.orders = () => drone.halt();
            this.drones[i] = drone;
        });
        return true;
    }
    protected override run(age: number) {
        const { radius,inner,close } = this.spec;
        const slots = this.slots(radius+(inner-radius)*Math.min(1,age/close));
        this.drones.forEach((drone,i)=>{
            if (!alive(drone)) return;
            const {from:p,angle,size} = slots[i];
            if (!drone.clearPath(at(drone),p) || this.blocked(p,size,true)) {
                drone.destroy(false); return;
            }
            drone.halt();
            drone.positionData.x = p.x;
            drone.positionData.y = p.y;
            drone.positionData.angle = angle;
        });
        return age < close;
    }
    protected override end() {
        const survivors = this.drones.filter(alive);
        for (const drone of survivors) {
            drone.physicsData.flags &= ~PhysicsFlags.noOwnTeamCollision;
            this.children.delete(drone);
        }
        this.mob.recallDrones(survivors);
        this.starts.clear();
        this.drones = [];
    }
}

class FallenBooster extends SuperSkill {
    protected readonly spec = rules.fallenBooster;
    // The later legs of a Z were all previewed with the first.
    public override get warn() { return this.mob.charging ? 0 : this.spec.warn; }
    protected override get triggered() { return true; }
    protected override get accompaniesAct() { return true; }
    public override get holds() { return false; }
    private trail?: Trail;
    private trails = new Set<Trail>();
    protected begin() {
        for (const trail of this.trails) if (!trail.hash) this.trails.delete(trail);
    }
    protected override strike() {
        const { width,lasts } = this.spec;
        this.trail = new Trail(this.zone,at(this.mob),this.mob.positionData.angle,width,lasts,this.mob,(tank,from)=>{
            if (this.mob.clearPath(from,at(tank)) && Fire.burns(tank,this.now)) this.hit(tank,catalog.species.ember.damage,from);
        },"burn");
        this.trails.add(this.trail);
        return true;
    }
    protected override run(age: number) {
        const trail = this.trail!;
        trail.physicsData.size = distance(trail.positionData.values,at(this.mob));
        return !age || this.mob.charging;
    }
    protected override end() {
        this.trail = undefined;
    }
    public override clearArena() {
        super.clearArena();
        for (const trail of this.trails) if (trail.hash) trail.destroy(false);
        this.trails.clear();
    }
}

/** A fixed warning survives a sidestep, but has no work left when the fight empties. */
abstract class PitSkill extends SuperSkill {
    protected present(tank: LivingEntity) {
        return alive(tank) && !this.zone.domeGrid.at(tank.positionData.x,tank.positionData.y);
    }
    protected override target() {
        const target = super.target();
        if (target && this.present(target) && this.mob.clearPath(at(this.mob),at(target))) return target;
        return this.mob.nearest(this.lockRange,this.zone.targets.filter(t=>this.present(t) && this.mob.clearPath(at(this.mob),at(t))));
    }
    public override tick(tick: number) {
        if (this.active && !this.zone.targets.some(t=>this.present(t))) this.cancel();
        return super.tick(tick);
    }
    protected override hit(tank: LivingEntity, hit: number, from: GroundSpot = at(this.mob), moveKind?: string) {
        return this.mob.blow(tank,hit*catalog.damage[this.mob.rarity],from,1,moveKind ?? from.groundKind ?? this.elementMove);
    }
    protected show(action = "") {
        this.mob.nameData.name = `mob:${this.mob.kind}:${this.mob.rarity}` + (action ? `:${action}` : "");
    }
    protected band(centre: Point, inner: number, outer: number) {
        this.mark(`band:${100*inner/outer}`,centre,outer,0,Math.ceil(this.warn));
    }
}

class Gladiator extends PitSkill {
    protected readonly spec = rules.gladiator;
    protected override get selfCentred() { return true; }
    private centre!: Point;
    private until = 0;
    private heading = 0;
    public override get shieldDown() { return this.now < this.until; }
    public override tick(tick: number) {
        // Sweep with the existing spear, then hold the shield open for the rest of recovery.
        const age = tick-this.until+this.spec.open;
        if (this.until && age<=catalog.gladiator.retract) this.mob.positionData.angle = this.heading+age*2*Math.PI/catalog.gladiator.retract;
        if (this.until && !this.shieldDown) { this.until = 0; this.show(); }
        return super.tick(tick);
    }
    protected begin() {
        this.centre = at(this.mob);
        // Large hulls must be able to drive their centre into the advertised safe hole.
        this.mob.sweep(true);
        this.show("aim");
        this.band(this.centre,this.reachFor(this.spec.inner),this.reachFor(this.spec.outer));
    }
    protected override strike() {
        const {hit,push,open} = this.spec, inner = this.reachFor(this.spec.inner), outer = this.reachFor(this.spec.outer);
        for (const tank of this.zone.targets.slice()) {
            const p = at(tank), d = distance(p,this.centre);
            if (d<inner || d>outer || !this.hit(tank,hit,this.centre)) continue;
            tank.applyExternalKnockback(push*(p.x-this.centre.x)/d,push*(p.y-this.centre.y)/d);
        }
        this.heading = this.mob.positionData.angle;
        this.until = this.now+open;
        return false;
    }
    protected override end() {
        this.mob.sweep(false);
        this.show(this.shieldDown ? "open" : "");
    }
    public override reset() { super.reset(); if (this.until) this.show(); this.until = 0; }
}

class Retiarius extends PitSkill {
    protected readonly spec = rules.retiarius;
    protected override get selfCentred() { return true; }
    private sites: Point[] = [];
    private queue: LivingEntity[] = [];
    private nets: Mark[] = [];
    private prey?: LivingEntity;
    private get runner() { return this.mob as Runner; }
    public override get holds() { return this.active && !this.mob.charging; }
    protected override ready(_target: LivingEntity) { return !this.mob.held; }
    protected begin(target: LivingEntity) {
        this.show("net");
        const centre = at(target), {count,spread,radius} = this.spec;
        this.sites = [centre];
        for (let i=0;i<count-1;i++) this.sites.push(offset(centre,i*2*Math.PI/(count-1),spread));
        this.sites = this.sites.filter(p=>this.mob.clearPath(at(this.mob),p));
        for (const p of this.sites) this.circle(p,radius,this.warn,"hold");
    }
    protected override strike() {
        const {radius,slow,lasts,targets,down} = this.spec;
        const caught = new Set<LivingEntity>();
        for (const p of this.sites) {
            if (!this.mob.clearPath(at(this.mob),p)) continue;
            this.nets.push(new Mark(this.zone,"net",p,radius,0,lasts,this.mob));
            for (const tank of this.zone.targets) {
                if (!this.present(tank) || tank.isPhased() || caught.has(tank) || distance(p,at(tank))>radius || !this.mob.clearPath(p,at(tank))) continue;
                tank.applyEffect("slow",{sourceKey:"net",amount:slow,durationSec:lasts/SERVER_TPS});
                applyElementTouch(this.mob, tank, mobAffinity("ground:pit:net"), this.now);
                caught.add(tank);
            }
        }
        this.queue = [...caught].slice(0,targets);
        if (this.queue.length) return true;
        this.show();
        this.mob.stunned(down);
        return false;
    }
    private valid(tank: LivingEntity) {
        return this.present(tank) && this.zone.targets.includes(tank) && !tank.isPhased();
    }
    protected override run() {
        if (this.prey) {
            if (this.valid(this.prey) && this.runner.rush(catalog.retiarius.dash,this.spec.hit*catalog.damage[this.mob.rarity])) return true;
            this.runner.stopRush();
            this.prey = undefined;
        }
        while (this.queue.length && !this.mob.held) {
            const next = this.queue.shift()!;
            if (!this.valid(next) || !this.mob.clearPath(at(this.mob),at(next))) continue;
            this.prey = next;
            const dashLen = this.zone.isSpiral ? this.reachFor(catalog.retiarius.length) : this.mob.chargeRange(catalog.retiarius.length);
            this.runner.windUp(this.mob.aim(next),dashLen,this.mob.dodgeTicks(next,this.spec.aim));
            return true;
        }
        return false;
    }
    protected override end(cut: boolean) {
        if (cut) for (const net of this.nets) if (net.hash) net.destroy(false);
        this.nets = [];
        if (this.prey) this.runner.stopRush();
        else if (!this.mob.nameData.name.endsWith(":down")) this.show();
        this.prey = undefined;
        this.queue = [];
    }
}

class Drummer extends PitSkill {
    protected readonly spec = rules.drummer;
    protected override get selfCentred() { return true; }
    private centre!: Point;
    private bands(beat: number) {
        const [a,b,c,d] = this.spec.radii;
        const rb = this.reachFor(b), rc = this.reachFor(c), rd = this.reachFor(d);
        return beat%2 ? [[rb,rc]] : [[a,rb],[rc,rd]];
    }
    private announce(beat: number) {
        for (const [inner,outer] of this.bands(beat)) this.band(this.centre,inner,outer);
    }
    protected begin() {
        this.centre = at(this.mob);
        this.show("beat");
        this.announce(0);
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const {gap,beats,hit} = this.spec, next = (age+Math.ceil(this.warn))/gap;
        if (Number.isInteger(next) && next<beats) this.announce(next);
        if (age%gap===0) {
            const bands = this.bands(age/gap);
            for (const tank of this.zone.targets.slice()) {
                const d = distance(at(tank),this.centre);
                if (bands.some(([inner,outer])=>d>=inner && d<=outer)) this.hit(tank,hit,this.centre);
            }
        }
        return age<(beats-1)*gap;
    }
    protected override end() { this.show(); }
}

class Ballista extends PitSkill {
    protected readonly spec = rules.ballista;
    private lines: Lane[] = [];
    private heading = 0;
    private until = 0;
    public override get soft() { return this.now<this.until; }
    public override tick(tick: number) {
        if (this.until && !this.soft) { this.until = 0; this.show(); }
        return super.tick(tick);
    }
    private fan(angle: number, ticks: number) {
        const {count,width,step} = this.spec, length = this.zone.isSpiral ? this.spec.length : this.skillLength(this.spec.length);
        this.lines = Array.from({length:count},(_,i)=>{
            const a = angle+(i-(count-1)/2)*step;
            return this.lane(this.edge(a,width/2),a,length,width,ticks,"shot","full");
        });
    }
    protected begin(target: LivingEntity) {
        this.show("aim");
        this.mob.positionData.angle = this.heading = this.mob.aim(target);
        this.fan(this.heading,this.warn);
    }
    private fireFan() {
        const struck = new WeakSet<LivingEntity>();
        for (const {from,angle,length} of this.lines) {
            if (!length) continue;
            const bolt = this.zone.spawnMob("bolt",this.mob.rarity,from.x,from.y) as Bolt;
            this.mob.adopt(bolt);
            bolt.launch(length,angle,struck);
            this.mob.setFree(bolt);
        }
    }
    protected override strike() {
        this.fireFan();
        this.fan(this.heading+this.spec.turn,this.spec.gap);
        return true;
    }
    protected override run(age: number) {
        if (age<this.spec.gap) return true;
        this.fireFan();
        this.until = this.now+this.spec.empty;
        return false;
    }
    protected override end() { this.show(this.soft ? "empty" : ""); }
    public override reset() { super.reset(); if (this.until) this.show(); this.until = 0; }
}

class Chariot extends PitSkill {
    protected readonly spec = rules.chariot;
    protected override get selfCentred() { return true; }
    private path: TrackSection[] = [];
    private struck = new Set<LivingEntity>();
    private get trackWidth() { return Math.max(this.spec.width, 2 * this.mob.physicsData.size); }
    private openStep(i: number) {
        const {centre:p} = this.path[i], r = this.trackWidth/2;
        return !this.blocked(p,r) && (!i || this.mob.clearPath(this.path[i-1].centre,p));
    }
    protected override ready() {
        if (this.mob.held) return false;
        this.path = raceLane(this.zone.map,at(this.mob),this.trackWidth);
        return !!this.path.length && this.path.every((_,i)=>this.openStep(i));
    }
    protected begin() {
        this.struck.clear();
        const origin = at(this.mob);
        this.mark(`curve:${origin.x}:${origin.y}:${Math.round(this.trackWidth)}`,origin,this.spec.length,0,this.warn);
        this.mob.positionData.angle = this.path[0].angle+Math.PI/2;
    }
    protected override strike() { this.mob.sweep(true); return true; }
    protected override run(age: number) {
        if (!age) return true;
        if (this.mob.held || !this.openStep(age)) return false;
        const a = this.path[age-1], b = this.path[age], {hit,push,down} = this.spec;
        const dx = b.centre.x-a.centre.x, dy = b.centre.y-a.centre.y;
        if (!this.mob.advanceTo(b.centre)) return false;
        this.mob.positionData.angle = Math.atan2(dy,dx);
        for (const tank of this.zone.targets.slice()) {
            const p = at(tank);
            if (this.struck.has(tank) || !inTrackStep(a,b,p) || !this.hit(tank,hit,a.centre)) continue;
            this.struck.add(tank);
            const side = dx*(p.y-a.centre.y)-dy*(p.x-a.centre.x) < 0 ? -1 : 1;
            tank.applyExternalKnockback(-dy*side*push/this.spec.speed,dx*side*push/this.spec.speed);
        }
        if (age<this.path.length-1) return true;
        this.mob.stunned(down);
        return false;
    }
    protected override end() {
        this.mob.sweep(false);
        this.mob.halt();
        this.struck.clear();
        this.path = [];
    }
}

class Beastmaster extends PitSkill {
    protected readonly spec = rules.beastmaster;
    private warnTicks: number = rules.beastmaster.warn;
    public override get warn() { return this.warnTicks; }
    private ringRadius: number = rules.beastmaster.radius;
    private hunt: {pet: Beast; angle: number; start: number; done: boolean}[] = [];
    private slots: {pet?: Beast; p: Point; angle: number}[] = [];
    private prey?: LivingEntity;
    private hasPrey() { return !!this.prey && this.present(this.prey) && this.zone.targets.includes(this.prey); }
    protected override ready(target: LivingEntity) {
        const {count,attempts} = this.spec, centre = at(target), origin = at(this.mob);
        const pack = (this.mob as PackLeader).pack;
        if (pack.some(p=>p.held || p.jammed)) return false;
        const radius = this.ringRadius = this.spec.radius + Math.max(...pack.map(p => p.sizeDelta), 0);
        const gap = 2*Math.PI/count, heading = this.mob.aim(target)+gap/2;
        for (let attempt=0;attempt<attempts;attempt++) {
            this.slots = [];
            for (let i=0;i<count;i++) {
                const angle = heading+gap*(i+attempt/attempts), p = offset(centre,angle,radius);
                const pet = pack[i], size = pet?.physicsData.size ?? mobRadius("beast",rules.rarity);
                if (!this.open(p,size) || !this.mob.clearPath(origin,p) || !this.mob.clearPath(p,centre)) break;
                const from = pet ? at(pet) : origin, d = distance(from,p);
                if (this.mob.reach(d,size,from,Math.atan2(p.y-from.y,p.x-from.x),true)<d) break;
                this.slots.push({pet,p,angle:angle+Math.PI});
            }
            if (this.slots.length===count) {
                const widest = Math.max(...this.slots.map(({pet}) => pet?.physicsData.size ?? mobRadius("beast",rules.rarity)));
                this.warnTicks = Math.max(this.spec.warn,Math.floor((widest+target.physicsData.size+catalog.contact.gap)/catalog.mobMoves.dodgeSpeed)+1);
                return true;
            }
        }
        this.slots = [];
        return false;
    }
    protected begin(target: LivingEntity) {
        const {count,gap} = this.spec;
        this.prey = target;
        this.show("call");
        for (const [i,{pet,p,angle}] of this.slots.entries()) {
            const unit = pet ?? this.summon("beast",p,count) as Beast | undefined;
            if (!unit) continue;
            unit.takePlace(p,angle);
            this.hunt.push({pet:unit,angle,start:i*gap,done:false});
        }
        this.slots = [];
    }
    private order(elapsed: number) {
        for (const entry of this.hunt) {
            const {pet,angle,start} = entry;
            if (elapsed!==start || !alive(pet) || !pet.orders) continue;
            // The pet's tick follows its own physics, so even its final partial step is swept once.
            pet.windUp(angle,2*this.ringRadius,this.warn);
            pet.orders = () => {
                if (this.hasPrey() && !this.mob.jammed && pet.rush(catalog.beast.leap,this.spec.hit*catalog.damage[this.mob.rarity])) return;
                pet.stopRush();
                pet.sweep(true);
                pet.orders = () => pet.halt();
                entry.done = true;
                if (this.active && !this.pending()) this.finish(false);
            };
        }
    }
    protected override warning(left: number) { this.order(this.warn-left); }
    protected override strike() { return true; }
    private pending() { return this.hunt.some(e=>!e.done && alive(e.pet) && !!e.pet.orders); }
    protected override run(age: number) {
        this.order(age+this.warn);
        return this.pending();
    }
    public override tick(tick: number) {
        if (this.prey && !this.hasPrey()) this.abort();
        return super.tick(tick);
    }
    protected override end() {
        for (const {pet} of this.hunt) if (alive(pet) && pet.orders) pet.leaveHunt();
        this.hunt = [];
        this.prey = undefined;
        this.show();
    }
}

class Champion extends PitSkill {
    protected readonly spec = rules.champion;
    private waves: Point[][] = [];
    private spears: Spear[] = [];
    private get boss() { return this.mob as PitChampion; }
    private court(p: Point) { return isCenterCourtCell(this.zone.map.at(p.x,p.y)); }
    protected override present(tank: LivingEntity) {
        return super.present(tank) && isChampionCell(this.zone.map.at(at(tank).x,at(tank).y));
    }
    private legal(p: Point) {
        return this.court(p) && !this.blocked(p,this.spec.stake) && this.mob.clearPath(at(this.mob),p);
    }
    private announce() {
        const {count,targets,attempts,radius} = this.spec, from = at(this.mob);
        const points = [...this.zone.players.values()].filter(t=>this.zone.targets.includes(t) && this.present(t) &&
            !t.isPhased() && this.legal(at(t)) && this.mob.nearest(Infinity,[t]))
            .map(at).sort((a,b)=>distance(a,from)-distance(b,from)).slice(0,targets);
        const {map,random} = this.zone;
        const cells = map.cells.filter(c=>this.court(c) && this.legal(c));
        for (let i=0;cells.length && i<attempts && points.length<count;i++) {
            const cell = cells[Math.floor(random()*cells.length)];
            const p = {x:cell.x+(random()-.5)*map.size,y:cell.y+(random()-.5)*map.size};
            if (this.legal(p) && points.every(q=>distance(p,q)>=2*radius)) points.push(p);
        }
        // A narrow court or repeated random draws must not remove a shot if a clear cell remains.
        for (const cell of cells) {
            if (points.length>=count) break;
            if (points.every(q=>distance(cell,q)>=2*radius)) points.push({x:cell.x,y:cell.y});
        }
        for (const p of points) this.circle(p,radius,this.warn,"drop");
        this.waves.push(points);
    }
    protected begin() {
        this.boss.prepareVolley();
        this.spears = this.spears.filter(s=>s.planted);
        this.announce();
    }
    protected override warning(left: number) {
        if (this.warn-left===this.spec.gap) this.announce();
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const {gap,rounds,radius,hit} = this.spec;
        if (this.waves.length<rounds && (age+this.warn)%gap===0) this.announce();
        if (age%gap===0) {
            const sites = this.waves[age/gap].filter(p=>this.legal(p));
            this.impact(sites,radius,hit);
            for (const p of sites) this.spears.push(new Spear(this.zone,p,this.mob));
        }
        return age<(rounds-1)*gap;
    }
    public override meetsSpear(from: Point,to: Point) {
        for (const spear of this.spears) {
            if (!spear.planted) continue;
            const p = spear.positionData.values;
            if (alongLine(from.x,from.y,to.x,to.y,p.x,p.y).away<=this.mob.physicsData.size+this.spec.stake &&
                this.mob.clearPath(to,p)) return true;
        }
        return false;
    }
    protected override end() {
        this.waves = [];
    }
    public override clearArena() {
        super.clearArena();
        for (const spear of this.spears) if (spear.hash) spear.destroy(false);
        this.spears = [];
    }
}

const skills: Partial<Record<Species, new (mob: Mob, zone: Fields) => SuperSkill>> = {
    champion: Champion,
    beastmaster: Beastmaster,
    chariot: Chariot,
    gladiator: Gladiator, retiarius: Retiarius, drummer: Drummer, ballista: Ballista,
    fallenBooster: FallenBooster,
    fallenOverlord: FallenOverlord,
    defender: Defender,
    summoner: Summoner,
    guardian: Guardian,
    tombstone: Tombstone,
    ember: Ember,
    prism: Prism,
    cluster: Cluster,
    catapult: Catapult,
    wraith: Wraith,
    mirror: Mirror,
    alphaPentagon: AlphaPentagon,
    fallenTank: FallenTank,
    sucker: Sucker,
    burrower: Burrower,
    repairer: Repairer,
    magnet: Magnet,
    barrel: Barrel,
    carrier: Carrier,
    rocketNest: RocketNest,
    pylon: Pylon,
    mimic: Mimic,
    rogueTank: RogueTank,
    shieldBearer: ShieldBearer,
    sentry: Sentry,
    mudling: Mudling,
    venomStar: VenomStar,
    icewright: Icewright,
    snowball: Snowball,
    charger: Charger,
    sandstorm: Sandstorm,
    antlion: Antlion,
    sandWyrm: SandWyrm,
    frostCrystal: FrostCrystal,
    crasherPack: CrasherPack,
    courier: Courier,
    boulder: Boulder,
    gunboat: Gunboat,
    snarevine: Snarevine,
    harvester: Harvester,
    marble: Marble,
    thicket: Thicket,
    hive: Hive,
    crasher: Crasher,
    pentagon: Pentagon,
    triangle: Triangle,
    square: Square,
    sporecap: Sporecap,
};

export function makeSkill(mob: Mob, zone: Fields) {
    const Skill = skills[mob.kind];
    return Skill && new Skill(mob, zone);
}
