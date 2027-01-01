import { EXPEDITION as catalog, mobChargeScale, mobRadius, type Species } from "../../../shared/src/catalog/expedition";
import type LivingEntity from "../Entity/Live";
import { Mob } from "./Mob";
import { alive, at, distance, offset } from "./SuperSkills";

const { mobMoves: rules, aggression } = catalog;

class StormMob extends Mob {
    protected override otherCollisionDamage(other: LivingEntity) {
        if (!this.damagePerTick && other.isProjectile()) return catalog.wear*catalog.damage[this.rarity];
        return super.otherCollisionDamage(other);
    }
    public override destroy(animate = true) {
        this.skill?.cancel();
        this.brain?.reset();
        this.clearSummons();
        super.destroy(animate);
    }
}

export class Capacitor extends StormMob {
    private dischargeAt = Infinity;
    public override onActiveDamaged(...[amount,,source,,poison]: Parameters<Mob["onActiveDamaged"]>) {
        if (poison || !source?.isProjectile() || !source.isPhysical || !this.moves || this.moves.busy || this.staggered || this.returning || this.jammed) return;
        const { loss,wait } = rules.capacitor;
        this.physicsData.width = Math.min(1,this.physicsData.width+amount/(this.healthData.maxHealth*loss));
        this.dischargeAt = Math.min(this.dischargeAt,this.game.tick+(this.physicsData.width>=1 ? 0 : wait));
    }
    public drain() {
        this.physicsData.width = 0;
        this.dischargeAt = Infinity;
    }
    public override healAfterRest() { this.drain(); super.healAfterRest(); }
    protected override onReturn() { this.drain(); }
    protected override act(tick: number) {
        if (this.jammed) this.drain();
        if (tick>=this.dischargeAt && tick>=this.retryAt) {
            const target = this.moveTarget(aggression.range);
            if (target && this.moves?.event(target)) return;
            this.retryAt = tick+aggression.retry;
        }
        super.act(tick);
    }
}

export class Railgunner extends StormMob {
    private track = this.positionData.angle;
    private braking = false;
    private previous = at(this);
    private left = 0;
    public override get isBusy() { return this.left>0 || super.isBusy; }
    public reverse() {
        this.track += Math.PI;
        this.positionData.angle = this.track;
        this.left = 0;
        this.braking = false;
        this.halt();
    }
    protected override onReturn() { this.reverse(); }
    public override onSolidWallContact(...args: Parameters<Mob["onSolidWallContact"]>) {
        super.onSolidWallContact(...args);
        if (this.left) this.stop();
    }
    private stop() {
        this.left = 0;
        this.braking = true;
        this.halt();
    }
    protected override act(tick: number) {
        const { length,minimum,speed } = rules.railgunner;
        if (this.jammed || this.held) { this.stop(); return; }
        const p = at(this);
        if (this.left) {
            const step = distance(this.previous,p);
            this.left -= step;
            if (step<.001 || this.left<.01) this.stop();
        }
        if (!this.left) {
            if (tick<this.retryAt) return;
            const target = this.moveTarget();
            if (!target || !this.moves) {
                if (this.braking) return this.reverse();
                this.wander(tick);
                this.track = this.positionData.angle;
                return;
            }
            if (this.braking) {
                if (!this.moves.event(target)) this.retryAt = tick+aggression.retry;
                return;
            }
            this.track = this.positionData.angle;
            for (const turn of [0,Math.PI,Math.PI/2,-Math.PI/2]) {
                const a = this.track+turn, open = this.reach(length,this.physicsData.size,p,a,true);
                if (open<minimum) continue;
                this.left = open;
                this.track = a;
                break;
            }
            if (!this.left) {
                this.track = this.positionData.angle = this.aim(target);
                this.retryAt = tick+aggression.look;
                return this.move(this.track,this.walkingSpeed);
            }
        }
        this.previous = p;
        this.move(this.positionData.angle = this.track,speed,this.left);
    }
}

export class SparkMoth extends StormMob {
    private slot?: number;
    private pair = 0;
    public breakWeb?: () => void;
    private numberFlock(): SparkMoth[] {
        const flock = this.group?.members.filter((m): m is SparkMoth => m instanceof SparkMoth) ?? [this];
        flock.forEach((m,i)=>m.slot ??= i);
        return flock;
    }
    private get flock() { return this.numberFlock().filter(alive); }
    public get mate(): SparkMoth | undefined {
        return this.flock.find(m=>m.slot===(this.slot!^1));
    }
    public override applyEffect(...args: Parameters<Mob["applyEffect"]>) {
        const result = super.applyEffect(...args);
        if (this.jammed) this.breakWeb?.();
        return result;
    }
    public override onPassiveDeath() { this.breakWeb?.(); super.onPassiveDeath(); }
    public override destroy(animate = true) { this.breakWeb?.(); super.destroy(animate); }
    public override delete() {
        this.breakWeb?.();
        if (this.group) {
            this.numberFlock();
            this.group.members = this.group.members.filter(m=>m!==this);
        }
        super.delete();
    }
    public get swoopTicks() {
        const base = rules.sparkmoth.lasts;
        return this.scalesRange ? Math.round(base * mobChargeScale(this.rarity)) : base;
    }
    private startPairs(tick: number, flock: SparkMoth[], target: LivingEntity) {
        const pairs = flock.filter(m=>!(m.slot!%2) && m.mate && m.moves && m.canTrigger && !m.isBusy);
        if (!pairs.length) { this.nextAttack = tick+aggression.look; return; }
        const both = !!this.moves?.epic;
        let started = false;
        for (let i=0;i<pairs.length;i++) {
            const leader = pairs[(this.pair+i)%pairs.length];
            if (!leader.moves!.event(target)) continue;
            started = true;
            if (!both) break;
        }
        if (started) this.pair++;
        const { warn,interval } = rules.sparkmoth;
        const due = tick+(started ? warn+this.swoopTicks+this.pace(interval,true) : aggression.retry);
        for (const m of flock) m.nextAttack = due;
    }
    protected override act(tick: number) {
        const flock = this.flock, target = this.seek(aggression.range);
        if (!target) return this.wander(tick);
        const orbit = this.reachFor(rules.sparkmoth.orbit);
        if (flock[0]===this && this.moves && this.canTrigger) {
            if (!this.nextAttack) this.nextAttack = tick+this.id%6;
            if (tick>=this.nextAttack) {
                const prey = this.moveTarget(this.scalesRange ? aggression.range * mobChargeScale(this.rarity) : aggression.range);
                if (prey) this.startPairs(tick,flock,prey);
                else this.nextAttack = tick+aggression.look;
                if (this.moves.busy) return;
            }
        }
        const speed = catalog.species.sparkmoth.drift;
        if (!this.mate) return this.move(this.positionData.angle = this.aim(target),speed);
        const p = offset(at(target),tick*speed/orbit+this.slot!*Math.PI/2,orbit);
        this.move(this.positionData.angle = Math.atan2(p.y-this.positionData.y,p.x-this.positionData.x),speed,distance(p,at(this)));
    }
}

export class Herald extends StormMob {
    private relays = new Map<number,Mob>();
    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.rebuild(catalog.bossMoves.herald.relays.count);
    }
    public override resetBoss() {
        super.resetBoss();
        this.rebuild(catalog.bossMoves.herald.relays.count);
    }
    public cooldown(index: number,ticks: number) {
        const unit = this.relays.get(index);
        return unit && alive(unit) && !unit.jammed ? Math.ceil(ticks*catalog.bossMoves.herald.relays.cooldown) : ticks;
    }
    public rebuild(limit: number) {
        const { count,attempts } = catalog.bossMoves.herald.relays, radius = this.reachFor(catalog.bossMoves.herald.relays.radius), size = mobRadius("relay", this.rarity);
        const minOrbit = this.physicsData.values.size + size + 40;
        const spawnRelay = (i: number, a: number, dist: number) => {
            const p = offset(at(this), a, dist);
            const unit = this.zone.spawnMob("relay", this.rarity, p.x, p.y);
            unit.nameData.name += `:relay${i}`;
            this.adopt(unit);
            this.relays.set(i, unit);
            unit.onRoundEnd = () => this.relays.delete(i);
            let previous = at(this);
            let relAngle = a;
            unit.orders = () => {
                unit.halt();
                const centre = at(this);
                if (centre.x === previous.x && centre.y === previous.y) return;
                let d = this.reach(radius, size, centre, relAngle, true);
                if (this.zone.isSpiral && d < radius) {
                    const inward = Math.atan2(-centre.y, -centre.x);
                    for (let k = 0; k < 24; k++) {
                        const sign = k % 2 ? -1 : 1;
                        const cand = inward + sign * Math.ceil(k / 2) * (Math.PI / 18);
                        const cd = this.reach(radius, size, centre, cand, true);
                        if (cd < Math.max(minOrbit, radius * 0.7)) continue;
                        const cp = offset(centre, cand, cd);
                        if ([...this.relays.values()].some(m => m !== unit && alive(m) && distance(at(m), cp) < 2 * size)) continue;
                        relAngle = cand;
                        d = cd;
                        break;
                    }
                }
                const q = offset(centre, relAngle, d);
                if (unit.clearPath(at(unit), q)) {
                    unit.positionData.x = q.x;
                    unit.positionData.y = q.y;
                    previous = centre;
                }
            };
        };
        for (let i=0;i<count && limit;i++) {
            if (this.relays.has(i)) continue;
            let placed = false;
            for (let j=0;j<attempts;j++) {
                const a = Math.PI*2*(i/count+j/attempts), p = offset(at(this),a,radius);
                if (this.reach(radius,size,at(this),a,true)<radius || [...this.relays.values()].some(m=>alive(m) && distance(at(m),p)<2*size)) continue;
                spawnRelay(i, a, radius);
                limit--;
                placed = true;
                break;
            }
            if (!placed && this.zone.isSpiral) {
                const centre = at(this), inward = Math.atan2(-centre.y, -centre.x);
                for (let k = 0; k < 24; k++) {
                    const sign = k % 2 ? -1 : 1;
                    const a = inward + sign * Math.ceil(k / 2) * (Math.PI / 18);
                    const d = this.reach(radius, size, centre, a, true);
                    if (d < Math.max(minOrbit, radius * 0.7)) continue;
                    const p = offset(centre, a, d);
                    if ([...this.relays.values()].some(m => alive(m) && distance(at(m), p) < 2 * size)) continue;
                    spawnRelay(i, a, d);
                    limit--;
                    break;
                }
            }
        }
    }
}

export const STORM_CLASSES: Partial<Record<Species,typeof Mob>> = {
    rodder:StormMob, windvane:StormMob, capacitor:Capacitor, railgunner:Railgunner,
    sparkmoth:SparkMoth, thunderdrum:StormMob, jammer:StormMob, herald:Herald, relay:StormMob,
};
