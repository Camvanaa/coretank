import { SERVER_TPS } from "../../../shared/src";
import { mobAffinity } from "../../../shared/src/catalog/affinities";
import { EXPEDITION as catalog, mobRadius, mobSizeDelta, mobWallRadius, type Species } from "../../../shared/src/catalog/expedition";
import type { Point } from "../../../shared/src/wallOutline";
import { alongLine, livingInCircle } from "../coretank/abilities/area";
import { applyElementTouch } from "../coretank/elementCombat";
import { pastShields } from "../coretank/shields";
import { RoundPath } from "../coretank/shields/RoundPath";
import type LivingEntity from "../Entity/Live";
import type { ReceiveDamageOptions } from "../Entity/Live";
import type { CombatActorRef } from "../coretank/damage";
import type ObjectEntity from "../Entity/Object";
import type TankBody from "../Entity/Tank/TankBody";
import { EntityTags } from "../Const/Enums";
import { resolvePlateRebound, resolveRoundContact } from "../Physics/HullContact";
import { freeWay, wallsBetween } from "../Physics/SolidWalls";
import type { Fields } from "./Fields";
import { Mark } from "./Ground";
import { Mob } from "./Mob";
import { Caltrops } from "./PitMoves";
import { glassFor } from "./CitadelMobs";
import { approach, raceTrack } from "./RaceTrack";
import { isChampionCell } from "../../../shared/src/raceTrack";
import { cellAt, ways } from "./Courier";
import type { Cell } from "../../../shared/src/zoneMap";
import { ramFrom } from "./SuperSkills";

const { gladiator, retiarius, ballista, drummer, chariot, beastmaster, beast, champion } = catalog;
const alive = (unit: LivingEntity) => !!unit.hash && !unit.deletionAnimation && unit.healthData.values.health > 0;
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
const toward = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);
const step = (p: Point, angle: number, length: number) => ({ x: p.x + Math.cos(angle)*length, y: p.y + Math.sin(angle)*length });

abstract class Fighter extends Mob {
    protected due = 0;
    protected marks: Mark[] = [];
    protected get at() { return this.positionData.values; }
    public get hunting() {
        const range = this.kind === "ballista" ? ballista.range : this.kind === "chariot" ? chariot.range :
            this.kind === "beast" ? beast.range : gladiator.range;
        return !this.returning && (this.isBusy || !!this.seek(range));
    }
    protected get fixed() { return this.marks.length > 0; }
    public override get isBusy() { return super.isBusy || this.fixed || this.game.tick < this.due; }
    public override get hullAbsorption() { return this.fixed ? 0 : super.hullAbsorption; }
    public override applyPhysics() {
        if (this.fixed) this.setVelocity(0, 0);
        super.applyPhysics();
    }

    protected override otherCollisionDamage(other: LivingEntity) {
        return other.isProjectile() || this.kind === "drummer" && !this.skill?.active ? this.damagePerTick : 0;
    }

    protected show(action = "") { this.nameData.name = action ? `${this.label}:${action}` : this.label; }
    protected sees(p: Point, from: Point = this.at) { return !wallsBetween(this.game, from.x, from.y, p.x, p.y); }
    protected inSight(range: number) {
        return this.seek(range, this.zone.targets.filter(t => this.sees(t.positionData.values)));
    }

    protected companion(kind: "gladiator" | "beast", rarity: number, angle: number, away: number) {
        const radius = mobRadius(kind, rarity);
        for (let i = 0; i < 12; i++) {
            const p = step(this.at, angle + i*Math.PI/6, away);
            if (!this.sees(p) || this.zone.map.mobWalls.contact(p.x,p.y,mobWallRadius(radius)) || this.zone.domeGrid.at(p.x,p.y,radius)) continue;
            if ([...this.summons].some(m => distance(p,m.positionData.values) < radius + m.physicsData.size)) continue;
            this.adopt(this.zone.spawnMob(kind,rarity,p.x,p.y));
            return;
        }
        this.adopt(this.zone.spawnMob(kind,rarity,this.at.x,this.at.y));
    }

    protected hit(tank: LivingEntity, harm: number) {
        if (!alive(tank) || tank.isPhased() || !this.sees(tank.positionData.values)) return;
        const damage = harm * this.damagePerTick;
        this.hurt(tank, damage * pastShields(tank, this, damage));
    }

    protected clearMarks() {
        for (const mark of this.marks) if (mark.hash) mark.destroy(false);
        this.marks.length = 0;
    }
    public override onPassiveDeath() { this.clearMarks(); super.onPassiveDeath(); }
    public override delete() { this.clearMarks(); super.delete(); }

    protected mark(kind: string, size: number, ticks: number, p: Point = this.at) {
        const mark = new Mark(this.zone, kind, p, size, this.at.angle, ticks, this);
        this.marks.push(mark);
        this.due = this.game.tick + ticks;
        this.move(0, 0);
        return mark;
    }

    protected thrust(spec: typeof gladiator | typeof champion) {
        const mark = this.marks[0], { x, y, angle } = mark.positionData.values, length = mark.physicsData.size;
        const dx = Math.cos(angle), dy = Math.sin(angle);
        this.clearMarks();
        new Mark(this.zone, `spear:${spec.width}`, { x,y }, length, angle, gladiator.retract, this);
        for (const tank of this.zone.targets.slice()) {
            const p = tank.positionData.values, u = p.x - x, v = p.y - y, along = u*dx + v*dy;
            const across = Math.abs(u*dy - v*dx) - spec.width / 2;
            if (Math.hypot(Math.max(0, -along, along-length), Math.max(0, across)) <= tank.physicsData.size) this.hit(tank, spec.harm[this.rarity]);
        }
    }

    protected net(p: Point, radius: number) {
        const angle = toward(this.at, p), length = distance(this.at, p);
        const t = freeWay(this.game, this.at.x, this.at.y, p.x, p.y);
        const centre = t === 1 ? p : step(this.at, angle, Math.max(0, t*length - 1));
        const warn = this.rarity > catalog.aggression.far.from ? this.lobTicks(retiarius.warn, retiarius.range, distance(this.at, centre)) : retiarius.warn;
        this.mark("circle:hold", radius, warn, centre);
    }

    protected land() {
        let caught: LivingEntity | undefined;
        for (const mark of this.marks) {
            const hit = this.landNet(mark.positionData.values,mark.physicsData.size);
            caught ??= hit;
        }
        this.clearMarks();
        return caught;
    }
    public landNet(centre: Point, r: number) {
        if (!this.sees(centre)) return;
        new Mark(this.zone, "net", centre, r, 0, retiarius.lasts, this);
        let caught: LivingEntity | undefined;
        for (const tank of this.zone.targets) {
            const p = tank.positionData.values;
            if (!alive(tank) || tank.isPhased() || distance(centre, p) > r || !this.sees(p, centre)) continue;
            tank.applyEffect("slow", { sourceKey: "net", amount: retiarius.slow, durationSec: retiarius.lasts / SERVER_TPS });
            if (!this.zone.domeGrid.between(centre, p)) {
                applyElementTouch(this, tank, mobAffinity("ground:pit:net"), this.game.tick);
            }
            caught ??= tank;
        }
        return caught;
    }
}

export class Gladiator extends Fighter {
    private open = false;
    private spearAt = 0;
    private thrustTarget?: LivingEntity;
    public override get isBusy() { return !!this.spearAt || super.isBusy; }
    public disarm() {
        this.spearAt = this.game.tick+catalog.mobMoves.gladiator.rearm;
        this.show("unarmed");
    }
    public override tick(tick: number) {
        if (this.spearAt && tick>=this.spearAt) { this.spearAt = 0; this.show(); }
        super.tick(tick);
    }
    protected override get walkingSpeed() { return gladiator.speed; }
    protected override get fixed() { return this.open || super.fixed; }
    protected override get tankContactDamage(): number {
        return this.open || this.skill?.shieldDown ? 0 : super.tankContactDamage;
    }
    public override blocksHit(source: LivingEntity | null, options?: ReceiveDamageOptions) {
        return !this.open && super.blocksHit(source, options);
    }
    protected override interruptWarning() {
        this.clearMarks();
        this.thrustTarget = undefined;
        this.lower();
    }
    public lower() {
        this.open = true;
        this.due = this.game.tick + gladiator.open;
        this.show("open");
    }
    protected override act(tick: number) {
        if (this.skill?.shieldDown) return this.move(0,0);
        if (tick < this.due) return;
        if (this.marks.length) {
            const target = this.thrustTarget;
            this.thrustTarget = undefined;
            if (this.jammed || this.held) this.clearMarks();
            else {
                this.thrust(gladiator);
                if (target && this.moves?.advanced && this.moves.event(target)) return;
            }
            this.endWarning();
            return this.lower();
        }
        if (this.open) {
            this.open = false;
            this.nextAttack = tick + this.pace(gladiator.rest);
            this.show();
        }
        const target = this.seek(gladiator.range);
        if (!target) return this.wander(tick, false);
        const angle = this.aim(target), off = this.turn(angle, gladiator.turn);
        if (this.spearAt) return this.move(angle,catalog.mobMoves.gladiator.chase);
        if (distance(this.at, target.positionData.values) > this.reachFor(gladiator.near)) return this.move(angle, gladiator.speed);
        this.move(0, 0);
        if (off || tick < this.nextAttack || this.jammed || this.held || !this.sees(target.positionData.values) || !this.startWarning(target)) return;
        this.show("aim");
        this.thrustTarget = target;
        this.mark(`lane:${gladiator.width}`, this.reach(this.reachFor(gladiator.length), gladiator.width/2), gladiator.warn);
    }
}

/** A charge sweeps the actual distance travelled, including the last partial step. */
export abstract class Runner extends Fighter {
    protected from?: Point;
    private left = 0;
    private struck = new Set<LivingEntity>();
    public override get charging() { return !!this.from && !this.held; }
    public override stopAtCable() {
        // Let run() finish its last swept hit and enter the runner's own recovery state.
        if (!this.from) return super.stopAtCable();
        this.left = 0;
        this.halt();
    }
    public override get isBusy() { return !!this.from || super.isBusy; }
    public override applyPhysics() {
        if (this.from) {
            const { angle } = this.at;
            const speed = Math.max(0, this.velocity.x*Math.cos(angle) + this.velocity.y*Math.sin(angle));
            this.setVelocity(angle, Math.min(this.left,speed));
        }
        super.applyPhysics();
    }
    /** The Champion rebounds tanks on each hull contact. Other runners pass through and strike each tank once. */
    protected get rams() { return !!this.from && this.isBoss; }
    protected override get tankContactDamage(): number {
        return this.from && !this.isBoss ? 0 : super.tankContactDamage;
    }
    public override get hullAbsorption() { return this.rams ? 0 : super.hullAbsorption; }
    public override shouldCollideWith(other: ObjectEntity) {
        return super.shouldCollideWith(other) && (!this.from || !(other instanceof Mob || !this.isBoss && this.zone.targets.includes(other as LivingEntity)));
    }
    protected aimDash(target: LivingEntity, length: number, warn: number) {
        this.positionData.angle = this.aim(target);
        const r = this.physicsData.size;
        this.mark(`dash:${r*2}`, this.reach(length, r), warn);
    }
    /** A Super order uses the ordinary crouch and swept movement, with a fixed warning and damage. */
    public windUp(angle: number, length: number, warn: number) {
        this.stop();
        this.halt();
        if (this.orders) this.sweep(true);
        this.positionData.angle = angle;
        this.show(this.kind === "beast" ? "crouch" : "aim");
        const r = this.physicsData.size;
        this.mark(`dash:${r*2}`,this.reach(length,r,this.at,angle,true),warn);
    }
    public rush(speed: number, damage: number) {
        if (this.jammed || this.held) return false;
        if (this.game.tick < this.due) return true;
        this.show(this.kind === "beast" ? "" : "dash");
        return this.run(speed,0,damage);
    }
    public stopRush() {
        this.stop();
        this.halt();
        this.due = 0;
        this.show();
    }
    protected stop() {
        this.from = undefined;
        this.hasCustomCollision = false;
        this.struck.clear();
        this.clearMarks();
        this.move(0, 0);
    }
    protected run(speed: number, harm = 0, damage?: number) {
        const { x,y,angle } = this.at;
        if (!this.from) {
            this.left = this.marks[0].physicsData.size;
            this.clearMarks();
            this.hasCustomCollision = true;
        } else {
            const moved = distance(this.from, this.at);
            this.left -= moved;
            if (moved < .001) this.left = 0;
            if (!this.isBoss) for (const tank of this.zone.targets.slice()) {
                if (this.struck.has(tank)) continue;
                const p = tank.positionData.values, reach = this.physicsData.size+tank.physicsData.size;
                if (damage === undefined) {
                    if (alongLine(this.from.x,this.from.y,x,y,p.x,p.y).away > reach || tank.isPhased() || !this.sees(p)) continue;
                    this.struck.add(tank);
                    this.hit(tank, harm);
                    continue;
                }
                const from = ramFrom(this,tank,this.from,this.at,reach);
                if (!from) continue;
                this.struck.add(tank);
                this.blow(tank,damage,from);
            }
        }
        if (this.left <= .001 || this.held || this.jammed) { this.stop(); return false; }
        this.from = { x,y };
        this.move(angle, speed, this.left);
        return true;
    }
}

class Retiarius extends Runner {
    private state: "ready" | "net" | "dash" | "empty" = "ready";
    private caught?: LivingEntity;
    public override applyEffect(...args: Parameters<Mob["applyEffect"]>) {
        const result = super.applyEffect(...args);
        if (this.held && this.moves?.busy) this.moves.interrupt();
        return result;
    }
    protected override get walkingSpeed() { return retiarius.speed; }
    protected override get fixed() { return this.state === "empty" || super.fixed; }
    protected override get tankContactDamage(): number {
        return this.state === "empty" ? 0 : super.tankContactDamage;
    }
    protected override interruptWarning() {
        this.stop();
        this.caught = undefined;
        this.miss();
    }
    private miss() {
        this.endWarning();
        this.state = "empty";
        this.due = this.game.tick + retiarius.empty;
        this.show("empty");
    }
    protected override act(tick: number) {
        if (tick < this.due) return;
        if (this.state === "net") {
            const target = !this.jammed && !this.held && (this.caught ?? this.land());
            this.clearMarks();
            this.caught = undefined;
            if (!target || this.ordinary && !this.visible(target)) return this.miss();
            if (!this.startWarning(target)) {
                this.endWarning();
                this.caught = target;
                this.due = this.retryAt;
                return this.show();
            }
            this.state = "dash";
            this.show("aim");
            return this.aimDash(target, this.chargeRange(retiarius.length), this.dodgeTicks(target, retiarius.aim));
        }
        if (this.state === "dash" && this.run(retiarius.dash, retiarius.harm[this.rarity])) return this.show("dash");
        this.endWarning();
        this.state = "ready";
        this.show();
        const target = this.inSight(retiarius.range);
        if (!target) return this.wander(tick);
        const p = target.positionData.values, angle = this.positionData.angle = this.aim(target);
        const d = distance(this.at, p), near = this.reachFor(retiarius.keep[0]), far = this.stopRange(retiarius.keep[1]);
        if (tick >= this.nextAttack && d <= this.attackRange(retiarius.range) && !this.jammed && !this.held && this.startWarning(target)) {
            this.state = "net";
            this.show("net");
            this.nextAttack = tick + this.pace(retiarius.cooldown);
            const { x,y } = target.velocity;
            return this.net(step(p, Math.atan2(y,x), Math.min(retiarius.ahead, Math.hypot(x,y)*retiarius.lead)), retiarius.radius);
        }
        this.move(angle, d < near ? -retiarius.speed : d > far ? retiarius.speed : 0);
    }
}

export class Bolt extends Fighter {
    private from: Point = { x: this.homeX, y: this.homeY };
    private struck: WeakSet<LivingEntity> = new WeakSet();
    private volley?: { length: number; angle: number };
    private left: number = ballista.length;
    private get boltSpeed() { return this.volley ? ballista.speed : ballista.speed * this.shotSpeedScale; }
    public override getShieldThreatBase() { return this.singleHit ?? (this.volley ? this.damagePerTick : this.damagePerTick * ballista.harm[this.rarity]) * catalog.roundHarm; }
    public override applyShieldPartialWeaken(remainingRatio: number) {
        if (this.singleHit!==undefined) super.applyShieldPartialWeaken(remainingRatio);
        else this.damagePerTick *= remainingRatio;
    }
    public launch(length: number, angle: number, volley?: WeakSet<LivingEntity>) {
        if (volley) {
            this.volley = {length,angle};
            this.struck = volley;
            this.physicsData.size = catalog.superSkills.ballista.width/2;
            this.damagePerTick = catalog.superSkills.ballista.hit*catalog.damage[this.rarity];
        }
        this.hasCustomCollision = true;
        this.physicsData.values.absorbtionFactor = this.physicsData.values.pushFactor = 0;
        this.positionData.angle = angle;
        this.left = length;
        this.move(angle, Math.min(length,this.boltSpeed));
    }
    public override shouldCollideWith(other: ObjectEntity) {
        if (this.isSingleHit) return super.shouldCollideWith(other);
        // Launched bolts settle the path in act(), including plates; slabs still use the grid.
        return !(other instanceof Mob || other.isShield() && !other.isCover() || this.zone.targets.includes(other as LivingEntity));
    }
    protected override act() {
        const { x,y,angle } = this.at;
        this.left -= distance(this.from, this.at);
        const path = new RoundPath(this);
        for (const tank of this.zone.targets.slice()) {
            if (!alive(tank) || tank.isPhased()) continue;
            if (tank.plates || tank.shieldProvider) path.addShields(tank, this.from);
            const p = tank.positionData.values;
            const width = this.physicsData.size + (this.volley ? 0 : tank.physicsData.size);
            if (this.struck.has(tank) || alongLine(this.from.x,this.from.y,x,y,p.x,p.y).away > width) continue;
            if (this.volley) {
                const {angle,length} = this.volley, c = Math.cos(angle), s = Math.sin(angle);
                const dx = p.x-this.homeX, dy = p.y-this.homeY, along = dx*c+dy*s;
                if (along<0 || along>length || Math.abs(dy*c-dx*s)>width || !this.clearPath(this.from,p)) continue;
            }
            if (!this.canStrike(tank,this.volley ? this.from : this.at)) continue;
            if (!this.volley && !this.sees(p)) continue;
            path.addHull(tank, true, this.from, this.volley ? 0 : tank.physicsData.size);
        }
        const rebound = path.settle(tank => {
            this.struck.add(tank);
            this.hurt(tank, this.getShieldThreatBase());
            if (tank.entityTags & EntityTags.isTank) resolveRoundContact(tank as TankBody, this, this.from);
        });
        if (!alive(this)) return;
        if (this.left <= .001) return this.destroy(false);
        if (rebound) {
            resolvePlateRebound(rebound);
            this.from = { x: this.at.x, y: this.at.y };
            return;
        }
        this.from = { x,y };
        this.move(angle, Math.min(this.left,this.boltSpeed));
    }
}

export class Ballista extends Fighter {
    private tracking = false;
    private prey?: LivingEntity;
    private get boltLength() { return Math.max(this.attackRange(ballista.length), this.sightRange(ballista.range)); }
    protected override get fixed() { return true; }
    public override get isBusy() { return !!this.skill?.active || !!this.moves?.busy || this.marks.length > 0; }
    public reload() {
        this.nextAttack = this.game.tick+this.pace(ballista.reload);
        this.show("empty");
    }
    protected override interruptWarning() {
        this.tracking = false;
        this.prey = undefined;
        this.clearMarks();
        this.show();
    }
    protected override act(tick: number) {
        if (this.skill?.soft) return this.show("empty");
        if (this.prey && this.moves && (!alive(this.prey) || !this.zone.targets.includes(this.prey))) {
            this.endWarning();
            this.interruptWarning();
        }
        if (tick < this.nextAttack) return this.show(tick < this.nextAttack - ballista.ready ? "empty" : "");
        if (tick < this.retryAt) return;
        const { x,y } = this.at;
        if (this.marks.length && !this.tracking) {
            if (tick < this.due) return;
            const length = this.marks[0].physicsData.size;
            this.prey = undefined;
            this.endWarning();
            this.clearMarks();
            if (length) {
                const bolt = this.zone.spawnMob("bolt",this.rarity,x,y) as Bolt;
                this.adopt(bolt);
                bolt.launch(length,this.at.angle);
                this.setFree(bolt);
            }
            return this.reload();
        }
        if (this.tracking && tick >= this.due) {
            this.tracking = false;
            this.clearMarks();
            this.mark("aim", this.reach(this.boltLength,catalog.species.bolt.radius), ballista.aim);
            return this.show("aim");
        }
        const target = this.inSight(ballista.range);
        if (this.moves && !this.tracking && target && distance(this.at,target.positionData.values)<=this.reachFor(catalog.mobMoves.ballista.range)) return this.show();
        if (!target || !this.startWarning(target)) {
            this.endWarning();
            this.tracking = false;
            this.prey = undefined;
            this.clearMarks();
            return;
        }
        this.prey = target;
        if (!this.tracking && this.moves) {
            const volley = this.moves.volley(target);
            if (volley==="retry") { this.endWarning(); this.retryAt = tick+catalog.aggression.retry; }
            if (volley) { this.prey = undefined; return; }
        }
        this.turn(this.aim(target),ballista.turn);
        const boltLength = this.boltLength;
        if (!this.tracking) {
            this.tracking = true;
            this.mark("follow", boltLength, ballista.follow);
        }
        this.marks[0].positionData.angle = this.at.angle;
        this.marks[0].physicsData.size = this.reach(boltLength,catalog.species.bolt.radius);
    }
}

class Drummer extends Fighter {
    protected override nextAttack = this.game.tick + this.pace(drummer.interval);
    protected override get walkingSpeed() { return drummer.speed; }
    protected override act(tick: number) {
        const { x,y } = this.at, target = this.seek(drummer.range);
        const allyRange = this.reachFor(drummer.ally), drumRadius = this.reachFor(drummer.radius);
        const beat = tick >= this.nextAttack && !this.jammed;
        let ally: Mob | undefined, best = Infinity;
        if (beat || target) for (const unit of livingInCircle(this.game,x,y,allyRange, u => u instanceof Mob)) {
            if (!(unit instanceof Mob) || unit.kind === "drummer" || unit.kind === "blade" || unit.isProjectile() || !alive(unit)) continue;
            const d = distance(this.at, unit.positionData.values);
            if (d > allyRange + unit.sizeDelta || !this.sees(unit.positionData.values)) continue;
            if (beat && d <= drumRadius + unit.sizeDelta) unit.hearDrum(tick);
            if (target && d < best && unit instanceof Fighter && unit.hunting) { best = d; ally = unit; }
        }
        if (beat) {
            new Mark(this.zone, "beat", this.at, drumRadius, 0, drummer.ring, this);
            if (this.moves?.advanced) this.moves.react();
            this.nextAttack = tick + this.pace(drummer.interval);
            this.due = tick + drummer.beat;
        }
        this.show(tick < this.due ? "beat" : "");
        if (this.moves?.holds) return this.halt();
        if (!target) return this.wander(tick);
        const p = target.positionData.values;
        this.positionData.angle = this.aim(target);
        if (distance(this.at,p) < this.reachFor(drummer.flee)) return this.move(this.at.angle + Math.PI, drummer.speed);
        if (!ally) return this.move(0,0);
        const q = ally.positionData.values, behind = step(q,toward(p,q),this.reachFor(drummer.behind) + ally.sizeDelta);
        this.move(toward(this.at,behind), Math.min(drummer.speed,distance(this.at,behind)));
    }
}

class Chariot extends Fighter {
    private readonly track = raceTrack(this.zone.map);
    private entry: Point[] = [];
    private index = 0;
    private safe = 0;
    private losses: { tick: number; amount: number }[] = [];
    private readonly struck = new WeakMap<LivingEntity,number>();
    private spikes?: Caltrops;
    public override onPassiveDeath() { this.spikes?.clear(); super.onPassiveDeath(); }
    public override destroy(animate = true) { this.spikes?.clear(); super.destroy(animate); }
    public override delete() { this.spikes?.clear(); super.delete(); }

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.reducesHits = true;
        if (!this.track.length) return;
        this.index = this.nearestPoint(this.at);
        const goal = this.track[this.index];
        if (distance(this.at,goal) > chariot.reach) {
            this.entry = this.clearRoad(goal) ? [goal] : approach(this.zone.map,this.at,goal,this.physicsData.size);
        }
        this.positionData.angle = toward(this.at,this.entry[0] ?? this.ahead);
    }

    public override get hullAbsorption() { return 0; }
    protected override get fixed() { return this.game.tick < this.due; }
    protected override reduceHit(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        return super.reduceHit(source,amount,options) * (this.fixed ? chariot.taken : 1);
    }
    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount,source,actor);
        const tick = this.game.tick;
        if (tick < this.safe || this.staggered) return;
        while (this.losses.length && tick - this.losses[0].tick >= chariot.window) this.losses.shift();
        const last = this.losses.at(-1);
        if (last?.tick === tick) last.amount += amount;
        else this.losses.push({tick,amount});
        if (this.losses.reduce((sum,hit) => sum + hit.amount,0) < chariot.loss*this.healthData.maxHealth) return;
        this.skill?.cancel();
        this.spikes?.drive(false);
        this.losses.length = 0;
        this.due = tick + chariot.down;
        this.safe = this.due + chariot.safe;
        this.setVelocity(0,0);
        this.show("down");
    }

    private nearestPoint(p: Point) {
        let best = Infinity, at = 0;
        for (let i = 0; i < this.track.length; i++) {
            const q = this.track[i], d = (p.x-q.x)**2 + (p.y-q.y)**2;
            if (d < best) { best = d; at = i; }
        }
        return at;
    }
    private get ahead() { return this.track[(this.index + 3) % this.track.length]; }
    private clearRoad(to: Point) {
        const angle = toward(this.at,to), length = distance(this.at,to), r = this.physicsData.size, wr = mobWallRadius(r);
        for (let d = 0; d < length; d += wr/2) {
            const p = step(this.at,angle,d);
            if (this.zone.map.mobWalls.contact(p.x,p.y,wr) || this.zone.domeGrid.at(p.x,p.y,r)) return false;
        }
        return true;
    }
    private pushAside(other: LivingEntity, push: number) {
        const angle = this.at.angle + (Math.sin(this.aim(other)-this.at.angle) < 0 ? -1 : 1)*Math.PI/2;
        other.applyExternalKnockback(push*Math.cos(angle),push*Math.sin(angle));
    }
    public override onMobContact(other: Mob) {
        if (!this.fixed && !this.staggered && !this.skill?.active && other.hullAbsorption) this.pushAside(other,chariot.speed);
    }

    /** The cart uses onTankContact's own damage and interval, including during the lane warning. */
    protected override get tankContactDamage(): number { return 0; }

    public override onTankContact(tank: LivingEntity) {
        const tick = this.game.tick;
        if (this.fixed || !super.tankContactDamage || tick < (this.struck.get(tank) ?? 0) || !alive(this) || !alive(tank) || !this.sees(tank.positionData.values)) return;
        this.struck.set(tank,tick+this.pace(chariot.every));
        this.hit(tank,chariot.harm[this.rarity]);
        if (!this.skill?.active) this.pushAside(tank,chariot.push);
    }

    protected override act() {
        if (this.fixed) return;
        this.show();
        if (!this.track.length) return;
        const tank = this.seek(chariot.range,this.zone.targets.filter(t => Math.cos(this.aim(t)-this.at.angle) >= Math.cos(chariot.half) && this.sees(t.positionData.values)));
        const speed = tank ? chariot.fast : chariot.speed;
        while (this.entry.length && distance(this.at,this.entry[0]) < this.zone.map.size/5) this.entry.shift();
        let goal = this.entry[0];
        if (!goal) {
            this.index = this.nearestPoint(this.at);
            goal = this.ahead;
            if (tank) {
                const p = tank.positionData.values;
                if (distance(p,this.track[this.nearestPoint(p)]) <= chariot.reach && this.clearRoad(p)) goal = p;
            }
        }
        const off = this.turn(toward(this.at,goal),chariot.turn);
        if (this.moves) {
            if (tank) this.spikes ??= new Caltrops(this,this.zone);
            this.spikes?.drive(!!tank && off<=Math.PI/3 && !this.held && !this.jammed);
        }
        this.move(this.at.angle, off > Math.PI/3 ? 0 : speed);
    }
}

export class Beastmaster extends Fighter {
    public get pack() { return [...this.summons].filter((m): m is Beast=>m instanceof Beast && alive(m)); }
    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        for (let i = 0; i < beastmaster.most; i++) this.addBeast(i);
    }
    protected override get walkingSpeed() { return beastmaster.speed; }
    protected override get fixed() { return false; }
    protected override interruptWarning() {
        this.clearMarks();
        this.due = 0;
        this.show();
        for (const pet of this.summons) if (pet instanceof Beast) pet.cancelCall();
    }
    private addBeast(slot: number) {
        this.companion("beast", this.rarity, this.at.angle + slot*2*Math.PI/beastmaster.most, this.reachFor(beast.circle[1]) + mobSizeDelta("beast", mobRadius("beast", this.rarity)));
    }
    public lost(pet: Beast) {
        this.setFree(pet);
        if (!this.nextSpawn) this.nextSpawn = this.game.tick + this.pace(beastmaster.replace);
    }
    public override onPassiveDeath() {
        this.skill?.cancel();
        this.moves?.interrupt();
        // Only the original companions rage. Mythic reinforcements leave with the master.
        for (const pet of this.pack) if (pet.rarity===this.rarity) {
            this.setFree(pet);
            pet.rage();
        }
        super.onPassiveDeath();
    }
    protected override act(tick: number) {
        if (this.marks.length && tick >= this.due) this.clearMarks();
        for (const pet of this.summons) if (!alive(pet)) this.setFree(pet);
        if (this.summons.size < beastmaster.most) {
            if (!this.nextSpawn) this.nextSpawn = tick + this.pace(beastmaster.replace);
            if (tick >= this.nextSpawn && !this.jammed) {
                this.addBeast(this.summons.size);
                this.nextSpawn = this.summons.size < beastmaster.most ? tick + this.pace(beastmaster.replace) : 0;
            }
        }
        this.show(tick < this.due ? "call" : "");
        const target = this.inSight(beastmaster.range);
        if (!target) return this.wander(tick);
        const angle = this.positionData.angle = this.aim(target), d = distance(this.at,target.positionData.values);
        const near = this.reachFor(beastmaster.keep);
        const stand = this.scalesRange && this.rarity > catalog.aggression.far.from ? this.stopRange(beastmaster.keep) : Infinity;
        this.move(d < near ? angle + Math.PI : angle, d < near || d > stand ? beastmaster.speed : 0);
        if (d > this.stopRange(beastmaster.range) || tick < this.nextAttack || this.jammed || this.held || !this.startWarning(target, beastmaster.call)) return;
        this.nextAttack = tick + this.pace(beastmaster.interval);
        this.due = tick + beastmaster.call;
        this.show("call");
        const call = new Mark(this.zone,"call",target.positionData.values,target.physicsData.size,0,beastmaster.call,this);
        if (this.warned) this.marks.push(call);
        for (const pet of this.summons) if (pet instanceof Beast) pet.crouch(target,pet.chargeRange(beast.length));
    }
}

export class Beast extends Runner {
    private angry = false;
    private leaping = false;
    public override countsAsKill() { return false; }
    public override get hunting() {
        return !this.returning && (this.isBusy || !!this.nearest(this.angry ? Infinity : this.chargeRange(beast.range), this.zone.targets, this.alertTarget));
    }
    public packRush() { return this.rush(beast.leap,this.damagePerTick*beast.harm[this.rarity]); }
    public override get hullAbsorption() { return this.orders ? 0 : super.hullAbsorption; }
    public override applyPhysics() {
        if (this.orders && !this.from) this.halt();
        super.applyPhysics();
    }
    public takePlace(p: Point, angle: number) {
        this.stopRush();
        this.leaping = false;
        this.positionData.x = p.x;
        this.positionData.y = p.y;
        this.positionData.angle = angle;
        this.sweep(true);
        this.orders = () => this.halt();
    }
    public leaveHunt() {
        this.stopRush();
        this.sweep(false);
        this.orders = undefined;
        this.nextAttack = this.game.tick+beast.interval;
    }
    public override applyEffect(...args: Parameters<Mob["applyEffect"]>) {
        const result = super.applyEffect(...args);
        if (this.orders && this.jammed) this.leaveHunt();
        return result;
    }
    public override onPassiveDeath() {
        if (!this.angry && this.master instanceof Beastmaster) this.master.lost(this);
        super.onPassiveDeath();
    }
    public rage() {
        this.stop();
        this.leaping = false;
        this.angry = true;
        this.nextAttack = this.due = 0;
        this.show("rage");
        this.lasts(beast.rage);
    }
    public cancelCall() {
        if (!this.leaping || this.from) return;
        this.leaping = false;
        this.stopRush();
    }
    public crouch(target: LivingEntity, length: number) {
        if (this.jammed || this.held || !this.nearest(Infinity,[target])) return;
        this.stop();
        this.leaping = true;
        this.nextAttack = this.game.tick + beast.interval;
        this.show(this.angry ? "rage" : "crouch");
        this.aimDash(target,length,beastmaster.call);
    }
    protected override act(tick: number) {
        if (tick < this.due) return;
        const pace = this.angry ? beast.faster : 1;
        if (this.leaping) {
            this.show(this.angry ? "rage" : "");
            this.leaping = this.run(beast.leap*pace,beast.harm[this.rarity]);
            if (this.leaping) return;
        }
        const target = this.nearest(this.angry ? Infinity : this.chargeRange(beast.range), this.zone.targets.filter(t => this.sees(t.positionData.values)), this.alertTarget);
        if (target && tick >= this.nextAttack && !this.held && !this.jammed) return this.crouch(target,this.chargeRange(this.angry ? beast.length : beast.short));
        if (this.angry) return this.move(target ? this.positionData.angle = this.aim(target) : 0, target ? beast.speed*pace : 0);
        if (!this.master) return this.wander(tick);
        const d = distance(this.at,this.master.positionData.values), delta = this.sizeDelta + this.master.sizeDelta;
        const inner = beast.circle[0] + delta, outer = beast.circle[1] + delta;
        const off = Math.max(-1,Math.min(1,(2*d-inner-outer)/(outer-inner)));
        this.move(this.positionData.angle = this.aim(this.master) - Math.acos(off),beast.speed);
    }
}

export function inCourtOrTrack(zone: Fields, tank: LivingEntity) {
    const { x,y } = tank.positionData.values;
    return isChampionCell(cellAt(zone.map,x,y)) && !zone.domeGrid.at(x,y);
}

class Blade extends Mob {
    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.hasCustomCollision = true;
        this.physicsData.values.pushFactor = this.physicsData.values.absorbtionFactor = 0;
        this.damageReduction = 0;
    }
    public override shouldCollideWith() { return false; }
    public override applyPhysics() {}
    public override isAutoAimTargetable() { return false; }
    public override countsAsKill() { return false; }
    public override receiveDamage() {}
    public override sharesBody() { return true; }
    protected override act() {}
}

export class Champion extends Runner {
    protected override isBossArenaOccupied(): boolean {
        for (const tank of this.zone.players.values()) {
            if (!tank.hash || tank.deletionAnimation || tank.healthData.values.health <= 0 || tank.isPhased()) continue;
            if (inCourtOrTrack(this.zone, tank)) return true;
        }
        return false;
    }
    private state: "walk" | "aim" | "gap" | "open" | "net" | "dash" | "rest" = "walk";
    private count = 0;
    private blades: Blade[] = [];
    private swept = new WeakMap<LivingEntity,number>();
    private cycle = 0;
    private path?: ReturnType<typeof ways>;
    private goal?: Cell;
    private squeezes = 0;

    protected override get tankContactDamage(): number {
        // A heavy landing can begin the Boss rest before the squeeze ends.
        if (this.rams || this.game.tick < this.squeezes) return this.damagePerTick;
        return this.state === "open" || this.state === "rest" ? 0 : super.tankContactDamage;
    }
    /** Against non-tank bodies the hull hurts only during a dash or the landing damage window. */
    protected override otherCollisionDamage(other: LivingEntity) {
        return this.rams || this.game.tick < this.squeezes ? this.damagePerTick : super.otherCollisionDamage(other);
    }
    public override onLanding() { this.squeezes = this.game.tick + champion.squeeze; }
    public prepareVolley() {
        this.state = "walk";
        this.show(this.last ? "blades" : this.phase===1 ? "" : "net");
        for (const blade of this.blades) blade.styleData.opacity = 0;
    }
    private clearArena() {
        // Retracted thrusts and nets on the floor have already left Fighter.marks.
        for (const g of this.zone.ground) if (g instanceof Mark && g.caster===this && g.hash) g.destroy(false);
    }
    protected override get fixed() { return this.blades.length === 0 && (this.state === "gap" || this.state === "open" || this.state === "rest" || super.fixed); }
    public override blocksHit(source: LivingEntity | null, options?: ReceiveDamageOptions) {
        if (this.glass && source && options?.isWeapon && !options.isPoison && !options.isSkill && !options.fromAbove && this.glass.covers(source)) return true;
        return this.phase === 1 && this.state !== "open" && !this.brain?.resting && super.blocksHit(source,options);
    }
    private glass?: ReturnType<typeof glassFor>;
    public reflect(shard: (p: Point, angle: number)=>void) {
        this.glass = glassFor(this,catalog.bossMoves.champion.reflect.half,()=>!!this.glass,()=>{},shard);
        this.shieldProvider = this.glass.provider;
    }
    public lowerShield() {
        this.glass = undefined;
        this.shieldProvider = null;
        this.clearMarks();
        this.due = 0;
        this.show();
    }
    public riposte(target: LivingEntity) {
        this.lowerShield();
        this.positionData.angle = this.aim(target);
        this.show("aim");
        this.mark(`lane:${champion.width}`,this.reach(this.reachFor(champion.length),champion.width/2),champion.warn);
    }
    public finishThrust() { this.thrust(champion); }
    private get last() { return this.phase === (this.rarity === 7 ? 4 : 3); }
    public leaveCourt() {
        this.endBasic(true);
        this.nextSpawn = 0;
        this.blades = [];
        this.swept = new WeakMap();
        this.goal = this.path = undefined;
    }

    public pursue(target: LivingEntity) {
        const { map } = this.zone, p = target.positionData.values;
        let to: Point = p;
        if (!this.sees(p) || this.zone.domeGrid.freeWay(this.at.x,this.at.y,p.x,p.y,this.physicsData.size) < 1) {
            const goal = cellAt(map,p.x,p.y), here = cellAt(map,this.at.x,this.at.y);
            if (goal && goal !== this.goal) {
                this.goal = goal;
                this.path = ways(map,[goal],Infinity,c => isChampionCell(c) &&
                    !map.domeGrid.at(c.x,c.y,this.physicsData.size) && !map.mobWalls.contact(c.x,c.y,mobWallRadius(this.physicsData.size)));
            }
            if (here) to = this.path?.get(here)?.before ?? p;
        }
        this.move(toward(this.at,to),champion.speed);
    }

    public startBasic() {
        this.cycle = this.game.tick;
        this.show(this.phase === 1 ? "" : this.last ? "blades" : "net");
    }
    public endBasic(cut: boolean) {
        this.stop();
        this.state = "walk";
        this.due = this.count = 0;
        for (const blade of this.blades) blade.styleData.opacity = 0;
        if (cut) this.clearArena();
        if (!this.staggered) this.show();
    }
    public basic(tick: number, age: number, heavy: boolean): boolean {
        if (this.last && age>=champion.interval) return false;
        const resting = () => this.state==="rest" || this.state==="open";
        if (resting() && tick>=this.due) return false;
        this.fightBasic(tick);
        return !this.staggered && !(heavy && resting()) && (this.last || this.state!=="walk" || this.inSight(champion.length)!==undefined);
    }
    private fightBasic(tick: number) {
        const phase = this.phase;
        const tanks = this.zone.targets.filter(t => inCourtOrTrack(this.zone,t) && alive(t));
        const target = this.nearest(Infinity,tanks);
        if (this.last) return this.spinBlades(tick,target);
        if (this.state === "gap" && target) this.turn(this.aim(target),champion.turn);
        if (tick < this.due) return;
        if (this.state === "aim") {
            this.thrust(champion);
            if (++this.count === champion.count) {
                this.state = "open";
                this.due = tick + champion.rest;
                this.count = 0;
                return this.show("open");
            }
            this.state = "gap";
            this.due = tick + champion.gap;
            return this.show();
        }
        if (this.state === "net") {
            this.land();
            this.state = "dash";
        } else if (this.state === "dash") {
            if (this.from && this.skill?.meetsSpear(this.from,this.at)) {
                this.stopRush();
                this.state = "walk";
                this.count = 0;
                this.show("net");
                this.stunned(catalog.superSkills.champion.down);
                return;
            }
            if (this.run(champion.dash)) return;
            if (++this.count === champion.count) {
                this.state = "rest";
                this.due = tick + champion.rest;
                this.count = 0;
                return;
            }
        }
        if (this.state === "dash" && target) return this.aimDash(target,this.reachFor(champion.distance),this.dodgeTicks(target,champion.warn));
        const repeat = this.state === "gap";
        this.state = "walk";
        this.show(phase === 1 ? "" : "net");
        if (!target) { this.count = 0; return this.move(0,0); }
        const p = target.positionData.values;
        if (!repeat) this.turn(this.aim(target),champion.turn);
        if (!this.sees(p) || (!repeat && distance(this.at,p) > this.reachFor(phase === 1 ? champion.length : retiarius.range))) return this.pursue(target);
        if (phase === 1) {
            if (!repeat && Math.cos(this.at.angle - this.aim(target)) < .999) return this.move(0,0);
            this.state = "aim";
            this.show("aim");
            this.mark(`lane:${champion.width}`,this.reach(this.reachFor(champion.length),champion.width/2),champion.warn);
        } else {
            this.count = 0;
            this.state = "net";
            const n = phase === 3 ? champion.extra : champion.nets;
            const nearby = tanks.filter(t => this.nearest(Infinity,[t]) && this.sees(t.positionData.values))
                .sort((a,b) => distance(this.at,a.positionData.values)-distance(this.at,b.positionData.values));
            const offsets = [Math.PI/2,-Math.PI/2,0];
            for (let i = 0; i < n; i++) {
                this.net(nearby[i]?.positionData.values ?? step(p,this.aim(target)+offsets[i-nearby.length],champion.offset),champion.radius);
            }
        }
    }

    private spinBlades(tick: number, target?: LivingEntity) {
        if (target) { this.turn(this.aim(target),champion.turn); this.pursue(target); }
        else this.move(0,0);
        const inner = this.reachFor(champion.inner), outer = this.reachFor(champion.outer);
        if (tick >= this.nextSpawn) {
            const living = [...this.summons].filter(m => m.kind === "gladiator" && alive(m)).length;
            for (let i = living; i < champion.summons; i++) this.companion("gladiator",Math.max(0,this.rarity-1),this.at.angle + (i+.5)*Math.PI,outer);
            this.nextSpawn = tick + champion.recall;
        }
        const age = Math.max(0,tick - this.cycle) % champion.interval;
        if (age < champion.warn && !this.marks.length) this.marks.push(new Mark(this.zone,"ring",this.at,outer,0,champion.warn-age,this));
        if (age < champion.warn) {
            this.marks[0].positionData.x = this.at.x;
            this.marks[0].positionData.y = this.at.y;
        } else if (this.marks.length) this.clearMarks();
        const t = Math.max(0,Math.min(1,(age-champion.warn)/champion.sweep));
        const reach = inner + (outer-inner)*(1-Math.abs(2*t-1));
        for (let i = 0; i < champion.blades; i++) {
            if (!this.blades[i]) {
                const blade = this.zone.spawnMob("blade",this.rarity,this.at.x,this.at.y) as Blade;
                this.adopt(blade);
                this.blades.push(blade);
            }
            const blade = this.blades[i], angle = (tick-this.cycle)*champion.spin + i*2*Math.PI/champion.blades;
            const p = step(this.at,angle,reach), radius = blade.physicsData.size;
            if (!this.sees(p) || this.zone.map.mobWalls.contact(p.x,p.y,radius) || this.zone.domeGrid.at(p.x,p.y,radius)) {
                blade.styleData.opacity = 0;
                continue;
            }
            blade.styleData.opacity = 1;
            blade.positionData.x = p.x;
            blade.positionData.y = p.y;
            blade.positionData.angle = angle + Math.PI/2;
            for (const tank of this.zone.targets.slice()) {
                if (tick < (this.swept.get(tank) ?? 0) || distance(p,tank.positionData.values) > radius+tank.physicsData.size || !this.sees(tank.positionData.values,p)) continue;
                this.swept.set(tank,tick+champion.every);
                this.hit(tank,champion.bladeHarm[this.rarity]);
            }
        }
    }
}

export const PIT_CLASSES: Partial<Record<Species, typeof Mob>> = {
    gladiator: Gladiator, retiarius: Retiarius, ballista: Ballista, bolt: Bolt, drummer: Drummer,
    chariot: Chariot, beastmaster: Beastmaster, beast: Beast,
    champion: Champion, blade: Blade,
};
