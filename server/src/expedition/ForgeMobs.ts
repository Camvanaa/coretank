import { SERVER_TPS } from "../../../shared/src";
import { EXPEDITION as catalog, type Species } from "../../../shared/src/catalog/expedition";
import { sinkPull } from "../../../shared/src/mobForces";
import { livingInCircle } from "../coretank/abilities/area";
import type LivingEntity from "../Entity/Live";
import { Husk } from "./ForgeMoves";
import { Mark } from "./Ground";
import { Mob } from "./Mob";
import { alive, at, distance } from "./SuperSkills";

const { mobMoves: rules } = catalog;

class ForgeMob extends Mob {
    protected override otherCollisionDamage(other: LivingEntity): number {
        if (!this.damagePerTick && other.isProjectile()) return catalog.wear*catalog.damage[this.rarity];
        if (!other.isProjectile() && this.isBusy) return 0;
        return super.otherCollisionDamage(other);
    }
    protected override act(tick: number) {
        const tank = this.seek(catalog.aggression.range);
        if (!tank) return this.wander(tick);
        this.move(this.positionData.angle = this.aim(tank),catalog.species[this.kind].drift);
    }
}

/** Recovery outlasts the target and cannot be skipped by interrupting the cast. */
abstract class RestingMob extends ForgeMob {
    private until = 0;
    protected get resting() { return this.game.tick<this.until; }
    public override get isBusy() { return this.resting || super.isBusy; }
    public override get hullAbsorption() { return this.resting ? 0 : super.hullAbsorption; }
    public override applyPhysics() {
        if (this.resting) this.halt();
        super.applyPhysics();
    }
    protected rest(action: string, ticks: number) {
        this.until = this.game.tick+ticks;
        this.nameData.name = `${this.label}:${action}`;
        this.halt();
    }
    public override tick(tick: number) {
        if (this.until && tick>=this.until) {
            this.nameData.name = this.label;
            this.until = 0;
        }
        super.tick(tick);
    }
}

export class SlagLadle extends RestingMob {
    private followUp = false;
    private pouring = false;
    private retry = 0;
    public override get isBusy() { return this.followUp || super.isBusy; }
    protected override get tankContactDamage(): number {
        return this.resting && !this.pouring ? 0 : super.tankContactDamage;
    }
    public pour() {
        this.pouring = this.followUp = true;
        this.rest("pour",rules.slagladle.lasts);
    }
    public cool(ticks: number) { this.rest("cool",ticks); }
    protected override act(tick: number) {
        if (this.resting) return this.halt();
        if (this.followUp) {
            if (tick<this.retry) return this.halt();
            const range = this.attackRange(rules.droplet.range);
            const target = this.canTrigger && this.nearest(range,this.zone.targets.filter(t=>this.visible(t,range) && !this.zone.domeGrid.between(at(this),at(t))));
            this.followUp = false;
            if (target && this.moves) {
                if (this.moves.event(target)) return;
                this.followUp = true;
                this.retry = tick+catalog.aggression.retry;
                return this.halt();
            }
        }
        const tank = this.seek(catalog.aggression.range);
        if (!tank) return this.wander(tick);
        this.positionData.angle = this.aim(tank);
        if (distance(at(this),at(tank))<=this.stopRange(rules.slagladle.range)) return this.halt();
        this.move(this.positionData.angle,catalog.species.slagladle.drift);
    }
    public override tick(tick: number) {
        if (this.pouring && !this.resting) {
            this.pouring = false;
            this.cool(rules.slagladle.cool);
        }
        super.tick(tick);
    }
}

export class CinderMite extends ForgeMob {
    public breakFormation?: () => void;
    protected override get walkingSpeed() { return catalog.species.cindermite.drift; }
    protected override act(tick: number) {
        const {range,warn,interval} = rules.cindermite;
        const tank = this.seek(catalog.aggression.range);
        if (!tank) return this.wander(tick);
        if (this.moves && !this.held && tick>=this.nextAttack && tick>=this.retryAt &&
            distance(this.positionData.values,tank.positionData.values)<=this.chargeRange(range) && this.moves.event(tank)) {
            this.nextAttack = tick+warn+this.pace(interval,true);
            return;
        }
        this.move(this.positionData.angle = this.aim(tank),this.walkingSpeed);
    }
    public override applyEffect(...args: Parameters<Mob["applyEffect"]>) {
        const result = super.applyEffect(...args);
        if (this.jammed || this.held) this.breakFormation?.();
        return result;
    }
    public override onPassiveDeath() {
        this.breakFormation?.();
        new Husk(this.zone,this,at(this),rules.cindermite);
        super.onPassiveDeath();
    }
    public override destroy(animate = true) { this.breakFormation?.(); super.destroy(animate); }
}

export class Uncast extends RestingMob {
    protected override get soft() { return this.resting || super.soft; }
    protected override get tankContactDamage(): number {
        return this.resting ? 0 : super.tankContactDamage;
    }
    public overheat(empowered: boolean) {
        const ticks = empowered ? catalog.superSkills.uncast.overheat : rules.uncast.overheat;
        this.rest("overheat",ticks);
        if (empowered) this.effects.stagger(this.game.tick,ticks,catalog.superSkills.vulnerable);
    }
    protected override act(tick: number) {
        if (this.resting) return this.halt();
        const tank = this.seek(catalog.aggression.range);
        if (!tank) return this.wander(tick);
        const near = this.reachFor(rules.uncast.near), far = this.stopRange(rules.uncast.far), speed = catalog.species.uncast.drift;
        const d = distance(at(this),at(tank)), a = this.positionData.angle = this.aim(tank);
        if (d<near || d>far) this.move(d<near ? a+Math.PI : a,speed);
        else this.strafe(tick,a,speed);
    }
}

export class ForgeHammer extends RestingMob {
    protected override get tankContactDamage(): number {
        return this.resting ? 0 : super.tankContactDamage;
    }
    public recoverSwing() { this.rest("recover",rules.forgehammer.recover); }
    protected override act(tick: number) {
        if (this.resting) return this.halt();
        super.act(tick);
    }
}

export class ConduitValve extends ForgeMob {
    protected override act() { this.halt(); }
}

export class HeatSink extends ForgeMob {
    public override tick(tick: number) {
        super.tick(tick);
        if (!alive(this) || this.jammed || this.staggered || this.returning || this.skill?.active || this.inFormation || this.orders) return;
        const p = at(this), size = this.physicsData.values.size;
        for (const tank of this.zone.targets) {
            const pull = sinkPull(tank.positionData.x-p.x,tank.positionData.y-p.y,size);
            if (pull && !tank.isPhased() && this.clearPath(p,at(tank))) this.zone.push(tank,pull);
        }
    }
    public override onPassiveDeath() {
        const { quench } = rules.heatsink, quenchRadius = this.reachFor(rules.heatsink.quenchRadius), p = at(this);
        if (this.game.arena===this.zone) {
            new Mark(this.zone,"circle:quench",p,quenchRadius,0,quench,this);
            for (const unit of livingInCircle(this.game,p.x,p.y,quenchRadius,
                u=>u instanceof Mob && u!==this && !u.isProjectile() && !u.isCover() && !u.duelOwner.isExpeditionBoss())) {
                if (distance(p,at(unit))>quenchRadius || !this.clearPath(p,at(unit))) continue;
                unit.applyEffect("lockdown",{durationSec:quench/SERVER_TPS});
                unit.applyEffect("silence",{sourceKey:"quench",durationSec:quench/SERVER_TPS});
            }
        }
        super.onPassiveDeath();
    }
}

class ForgeBoss extends Mob {
    public override destroy(animate = true) {
        this.skill?.cancel();
        this.brain?.reset();
        this.clearSummons();
        super.destroy(animate);
    }
}

export const FORGE_CLASSES: Partial<Record<Species,typeof Mob>> = {
    moldpress: ForgeMob, slagladle: SlagLadle, cindermite: CinderMite, forgehammer: ForgeHammer,
    conduitvalve: ConduitValve, uncast: Uncast, heatsink: HeatSink,
    forgeheart: ForgeBoss, vent: ForgeMob,
};
