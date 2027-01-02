import { VisualEventKind, type EffectId } from "../../../shared/src";
import { EXPEDITION as catalog, mobChargeScale, mobRadius, type Species } from "../../../shared/src/catalog/expedition";
import { HealthFlags, PhysicsFlags, StyleFlags } from "../Const/Enums";
import { alongLine, livingInCircle } from "../coretank/abilities/area";
import { computeSettledDamage } from "../coretank/damage";
import type { ApplyEffectOptions, ApplyEffectResult } from "../coretank/effects";
import { sweptCircleIntersectsOBB } from "../coretank/shields/geometry";
import type LivingEntity from "../Entity/Live";
import type { ReceiveDamageOptions } from "../Entity/Live";
import type ObjectEntity from "../Entity/Object";
import { Gunboat } from "./FieldsMobs";
import { MineBurst } from "./FrozenMoves";
import { Mark } from "./Ground";
import { Mob } from "./Mob";
import { alive, at, distance, offset, type Point } from "./SuperSkills";

const { mobMoves: rules, species } = catalog;

class FrozenMob extends Mob {
    public override shouldCollideWith(other: ObjectEntity) {
        // A moving plate must not steer a swept hit off its marked line.
        return !other.isShield() && super.shouldCollideWith(other);
    }
    protected override otherCollisionDamage(other: LivingEntity): number {
        if (!other.isProjectile() && (this.moves?.busy || this.skill?.active || this.kind==="icediver" && this.isBusy)) return 0;
        return super.otherCollisionDamage(other);
    }
}

/** Neutral cover spends a shot's penetration but never displaces a hull. */
export class ProjectileCover extends Mob {
    private box?: { length: number; width: number };
    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.hasCustomCollision = true;
        this.relationsData.values.team = null;
        this.physicsData.values.pushFactor = 0;
        this.naturalRegen = false;
    }
    public override countsAsKill() { return false; }
    public override applyPhysics() { this.halt(); super.applyPhysics(); }
    public override isAutoAimTargetable() { return false; }
    public override isCover() { return true; }
    public rectangle(length: number, width: number, angle: number) {
        this.hasCustomNarrowPhase = true;
        this.positionData.angle = angle;
        this.physicsData.size = Math.hypot(length,width)/2;
        this.box = {length,width};
    }
    public blocksSegment(ax: number, ay: number, bx: number, by: number, radius: number) {
        const q = this.positionData.values;
        if (this.box) return sweptCircleIntersectsOBB(bx,by,ax,ay,radius,q.x,q.y,q.angle,this.box.length/2,this.box.width/2);
        return alongLine(ax,ay,bx,by,q.x,q.y).away <= radius+this.physicsData.size;
    }
    public override customIsCollidingWith(other: ObjectEntity) {
        if (!this.box) return null;
        const p = other.positionData.values, q = this.positionData.values;
        return sweptCircleIntersectsOBB(p.x,p.y,p.x-other.velocity.x,p.y-other.velocity.y,other.physicsData.size,
            q.x,q.y,q.angle,this.box.length/2,this.box.width/2);
    }
    public override onPassiveDamaged() {}
    public override shouldCollideWith(other: ObjectEntity) { return other.isProjectileFlag && !other.isDrone(); }
    public override onCollisionHit(shot: LivingEntity) { if (alive(this)) shot.setVelocity(0,0); }
    protected override act() { this.halt(); }
}

export class Torpedo extends Mob {
    public launch(peakRatio: number, length: number, speedScale = 1) {
        const { speed, top, ramp } = rules.torpedo;
        const start = speed * speedScale, max = top * speedScale;
        let last = at(this), previous = 1, travelled = 0;
        this.lasts(Math.ceil(length/start)+2);
        this.orders = () => {
            const p = at(this);
            travelled += distance(last,p);
            last = p;
            const t = Math.min(1,travelled/ramp);
            // Carry any partial shield interception forward through the acceleration.
            const ratio = 1+(peakRatio-1)*t;
            this.singleHit = this.singleHit!*ratio/previous;
            previous = ratio;
            if (travelled >= length-1e-5) {
                this.halt();
                this.lasts(1);
                return;
            }
            this.move(this.positionData.angle,start+(max-start)*t,length-travelled);
        };
        this.orders();
    }
}

class TorpedoBoat extends Gunboat {
    protected override act(tick: number) {
        if (!this.zone.map.banks) return this.halt();
        const { range,interval } = rules.torpedoboat, tank = this.moveTarget(range, undefined, 0, true);
        if (!tank) return this.cruise(tick,species.torpedoboat.drift);
        this.halt();
        if (this.held || this.turn(this.aim(tank),catalog.gunboat.turn)>.05 || tick<this.nextAttack || tick<this.retryAt) return;
        if (this.moves?.event(tank)) this.nextAttack = tick+rules.torpedoboat.warn+this.pace(interval);
    }
}

/** Shooting an unarmed mine leaves the warning and one explosion at the wreck. */
class MineLight extends Mark {
    private rays = new Set<Mark>();
    constructor(mine: SeaMine,private until: number,private wreck = false) {
        super(mine.sea,"circle",at(mine),mine.reachFor(rules.seamine.radius),0,until-mine.game.tick,mine);
        const { count,flight,life } = rules.seamine, r = mobRadius("shell", mine.rarity), p = at(mine), size = mine.physicsData.size;
        if (mine.moves?.epic) for (let i=0;i<count;i++) {
            const angle = i*2*Math.PI/count, d = mine.reach(size,Math.max(r,2),p,angle);
            const from = offset(p,angle,d<size ? Math.max(0,d-1) : size);
            const length = mine.reach(flight*life,r,from,angle);
            const ray = new Mark(mine.sea,`shot:${r*2}`,from,length,angle,until-mine.game.tick,mine);
            this.rays.add(ray);
            ray.onRemoved = ()=>this.rays.delete(ray);
        }
    }
    public follow(p: Point) {
        this.positionData.x = p.x;
        this.positionData.y = p.y;
        const { flight,life } = rules.seamine, r = mobRadius("shell", this.caster.rarity), size = this.caster.physicsData.size;
        for (const ray of this.rays) {
            const angle = ray.positionData.angle, d = this.caster.reach(size,Math.max(r,2),p,angle);
            const from = offset(p,angle,d<size ? Math.max(0,d-1) : size);
            ray.positionData.x = from.x;
            ray.positionData.y = from.y;
            ray.physicsData.size = this.caster.reach(flight*life,r,from,angle);
        }
    }
    protected override act(age: number) {
        if (this.wreck && this.game.tick>=this.until) (this.caster as SeaMine).burst(this.positionData.values);
        super.act(age);
    }
    public override delete() {
        for (const ray of this.rays) ray.destroy(false);
        super.delete();
    }
}

class SeaMine extends FrozenMob {
    private lit?: MineLight;
    private since = 0;
    public get sea() { return this.zone; }
    public override get isBusy() { return !!this.lit || super.isBusy; }
    // Arming enables a separate blast. A grazing hull can leave its radius before act().
    protected override otherCollisionDamage(other: LivingEntity): number { return other.isProjectile() ? this.damagePerTick : 0; }
    protected override onReturn() { this.interruptWarning(); }
    protected override interruptWarning() {
        this.lit?.destroy(false);
        this.lit = undefined;
        this.styleData.flags &= ~StyleFlags.isFlashing;
        this.nameData.name = this.label;
        this.halt();
    }
    public override applyEffect(id: EffectId, options: ApplyEffectOptions = {}) {
        const result = super.applyEffect(id,options);
        if (this.jammed && this.lit) this.interruptWarning();
        return result;
    }
    protected override act(tick: number) {
        const { range,speed,warn,fuse,reload } = rules.seamine;
        if (!this.lit) {
            const tank = this.canTrigger && tick>=this.nextAttack && tick>=this.retryAt && this.moveTarget(range);
            if (!tank || !this.startWarning(tank)) return this.wander(tick);
            this.since = tick;
            this.nameData.name = this.label+":armed";
            this.styleData.flags |= StyleFlags.isFlashing;
            this.lit = new MineLight(this,tick+fuse+1);
        }
        const p = at(this), age = tick-this.since;
        if (this.warned && (!alive(this.warned) || !this.foes.includes(this.warned))) this.endWarning();
        this.lit.follow(p);
        const touch = this.foes.some(t=>alive(t) && !t.isPhased() && distance(p,at(t))<=this.physicsData.size+t.physicsData.size+catalog.contact.gap && this.clearPath(p,at(t)));
        if (age>=fuse || age>=warn && touch) {
            if (!this.skill) {
                this.clearRepairShield();
                return this.receiveDamage(null, this.healthData.health, { isReduced: true });
            }
            this.interruptWarning();
            this.nextAttack = tick+this.pace(reload);
            return this.burst(p);
        }
        const prey = this.moveTarget(range+speed*fuse);
        if (prey && this.warned!==prey && !this.startWarning(prey)) return this.halt();
        if (prey) this.move(this.positionData.angle = this.aim(prey),speed);
        else this.halt();
    }
    public burst(p: Point) {
        const { hit,mobs } = rules.seamine, radius = this.reachFor(rules.seamine.radius), scale = catalog.damage[this.rarity];
        this.game.emitVisualEvent({ kind:VisualEventKind.ShellBurst,x:p.x,y:p.y,radius,color:0x89d8ff,durationMs:360 });
        const struck = new WeakSet<LivingEntity>();
        for (const tank of this.foes.slice()) {
            if (distance(p,at(tank))<=radius && this.blow(tank,hit*scale,p,1,undefined,"explosion")) struck.add(tank);
        }
        for (const unit of livingInCircle(this.game,p.x,p.y,radius,u=>u instanceof Mob && u!==this && !u.isProjectile())) {
            if (!alive(unit) || !this.clearPath(p,at(unit))) continue;
            const { finalDamage,preMitigationDamage } = computeSettledDamage({
                rawDamage:mobs*scale,attackerDamageBoost:0,attackerSuppression:this._effects?.summary.suppression ?? 0,
                targetVulnerability:unit._effects?.summary.vulnerability ?? 0,targetDefensePoints:0,targetForcefieldReduction:0,
                extraVulnerability:unit.programCurses?.bonus("explosion"),
            });
            unit.receiveDamage(this,finalDamage,{preMitigationDamage});
        }
        // A distant shot or a lethal blast may leave no tank to charge the fragments to.
        if (this.moves?.epic) new MineBurst(this.moves,this.moveTarget() ?? this).scatter(p,struck);
    }
    public override onPassiveDeath() {
        const due = (this.lit ? this.since : this.game.tick)+rules.seamine.warn;
        this.interruptWarning();
        super.onPassiveDeath();
        if (due>this.game.tick) new MineLight(this,due,true);
        else this.burst(at(this));
    }
    public override destroy(animate = true) { this.interruptWarning(); super.destroy(animate); }
}

export class IceDiver extends FrozenMob {
    private below = false;
    public cracking = false;
    public until = 0;
    public dive(on: boolean) {
        this.halt();
        this.below = this.hasCustomCollision = on;
        this.cracking = false;
        this.styleData.opacity = on ? .3 : 1;
        this.healthData.flags = on ? HealthFlags.hiddenHealthbar : 0;
        this.nameData.name = this.label+(on ? ":dig" : "");
    }
    public override get isBusy() { return this.game.tick<this.until || super.isBusy; }
    protected override get tankContactDamage(): number {
        return this.game.tick < this.until ? 0 : super.tankContactDamage;
    }
    public override shouldCollideWith(other: ObjectEntity) { return !this.below || !!(other.physicsData.flags & PhysicsFlags.isSolidWall); }
    public override isAutoAimTargetable() { return !this.below; }
    public override canReceiveElements() { return !this.below && super.canReceiveElements(); }
    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        if (!this.below) super.receiveDamage(source,amount,options);
    }
    public override applyEffect(id: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        const interrupt = (this.cracking || this.skill?.active) && (id==="emp" || id==="levitate");
        if (this.below && !interrupt) return {applied:false,effectId:id,reason:"immune"};
        return super.applyEffect(id,options);
    }
    public override applyExternalKnockback(x: number,y: number) { if (!this.below) super.applyExternalKnockback(x,y); }
    public override drag(x: number,y: number) { if (!this.below) super.drag(x,y); }
    public get diveRange() {
        return this.scalesRange ? catalog.aggression.range * mobChargeScale(this.rarity) : catalog.aggression.range;
    }
    public get diveTicks() {
        const base = rules.icediver.chase;
        return this.scalesRange ? Math.round(base * mobChargeScale(this.rarity)) : base;
    }
    protected override act(tick: number) {
        if (tick<this.until) return this.halt();
        const target = !this.held && tick>=this.retryAt && this.moveTarget(this.diveRange);
        if (target && this.moves?.event(target)) return;
        if (!this.held && this.scalesRange && this.rarity > catalog.aggression.far.from) {
            const prey = this.seek(catalog.aggression.range);
            if (prey) return this.move(this.positionData.angle = this.aim(prey), species.icediver.drift);
        }
        this.wander(tick);
    }
}

export class IceSkiff extends FrozenMob {
    private stopped = 0;
    public override get isBusy() { return this.game.tick<this.stopped || super.isBusy; }
    public beach() {
        if (this.game.tick<this.stopped) return;
        this.halt();
        this.stopped = this.game.tick+rules.iceskiff.stop;
        this.positionData.angle += Math.PI;
    }
    public override onSolidWallContact(...[team,x=0,y=0]: Parameters<Mob["onSolidWallContact"]>) {
        const into = this.velocity.x*x+this.velocity.y*y<0;
        super.onSolidWallContact(team,x,y);
        if (into && !this.returning) this.beach();
    }
    /** An ice cable stops it like a wall, also on its ordinary course. */
    public override stopAtCable() {
        super.stopAtCable();
        this.beach();
    }
    protected override act(tick: number) {
        if (tick<this.stopped) return this.halt();
        const speed = species.iceskiff.drift, tank = this.seek(catalog.aggression.range) ?? this.spiralPursuitTarget(tick);
        const factor = this._effects?.summary.speedMul ?? 1;
        if (tank && !this.held) this.turn(this.aim(tank),speed*factor/rules.iceskiff.radius);
        this.move(this.positionData.angle,speed);
    }
}

class HullCracker extends FrozenMob {
    protected override act(tick: number) {
        const tank = this.seek(catalog.aggression.range);
        if (!tank) return this.wander(tick);
        this.move(this.positionData.angle = this.aim(tank),species.hullcracker.drift);
    }
}

export const FROZEN_CLASSES: Partial<Record<Species, typeof Mob>> = {
    iciclespire: FrozenMob, seamine: SeaMine, icediver: IceDiver, iceskiff: IceSkiff, hullcracker: HullCracker,
    foghorn: FrozenMob, torpedoboat: TorpedoBoat, icebreaker: FrozenMob, icePillar: ProjectileCover, torpedo: Torpedo,
};
