import { VisualEventKind } from "../../../shared/src";
import { weaponAffinity } from "../../../shared/src/catalog/affinities";
import { EXPEDITION as catalog, mobChargeScale, type Species } from "../../../shared/src/catalog/expedition";
import { withinSpawnRange } from "../../../shared/src/expedition";
import { HealthFlags, PositionFlags } from "../Const/Enums";
import { alongLine, livingInCircle } from "../coretank/abilities/area";
import { elementalVulnerabilityFactor, hasActiveDendroCores, playerElementDamageFactor, playerElementResistanceFactor, rollPhysicalCrit, triggerDendroCoresOnSegment } from "../coretank/elementCombat";
import { defenseMultiplier, type CombatActorRef, type ShieldProvider } from "../coretank/damage";
import { computeProjectileAttackMultiplier, computeProjectileShieldThreat, doesProjectileBypassShield } from "../coretank/shields";
import type LivingEntity from "../Entity/Live";
import type { ReceiveDamageOptions } from "../Entity/Live";
import type ObjectEntity from "../Entity/Object";
import type { EntityViewBounds } from "../Entity/Object";
import Trap from "../Entity/Tank/Projectile/Trap";
import { TOP, blastShare, fly, markLanding } from "../Entity/Tank/Projectile/lob";
import type { VectorAbstract } from "../Physics/Vector";
import { freeWay, solidContact } from "../Physics/SolidWalls";
import { Fire, Grave, Mark, writeSectorBounds, writeSegmentBounds } from "./Ground";
import { Mob } from "./Mob";

const alive = (unit: LivingEntity) => unit.hash !== 0 && !unit.deletionAnimation && unit.healthData.values.health > 0;
const apart = ({ positionData: { values: a } }: LivingEntity, { positionData: { values: b } }: LivingEntity) => Math.hypot(a.x - b.x, a.y - b.y);
/** The way from one angle to another, the shorter way round. */
const between = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Shared sight helpers and standard projectile wear for Citadel mobs whose non-tank collisions deal no body damage. */
abstract class CitadelMob extends Mob {
    protected override otherCollisionDamage(other: LivingEntity): number {
        return other.isProjectile() ? catalog.wear * catalog.damage[this.rarity] : 0;
    }

    /** Whether a tank is so near that it matters what happens here. */
    protected get isWatched() {
        const { x, y } = this.positionData.values, { enter } = catalog.spawn;
        return this.zone.targets.some(({ positionData: { values: p } }) => withinSpawnRange(p.x - x, p.y - y, enter));
    }

    /** Whether no wall is between this and a unit. */
    protected sees({ positionData: { values: to } }: LivingEntity) {
        return this.clearPath(this.positionData.values,to);
    }
}

/** The Champion borrows this surface, without the Mirror's wear and repair cycle. */
export function glassFor(unit: Mob, half: number, intact: () => boolean,
                         wear: (source: LivingEntity, damage: number, hits?: number) => void,
                         reflect: (at: VectorAbstract, angle: number) => void) {
    let next = 0;
    const covers = (source: LivingEntity, hit: VectorAbstract = source.positionData.values) => {
        const { x, y, angle } = unit.positionData.values;
        return intact() && alive(unit) && !source.isDrone() && !(source instanceof Trap) && !source.isSkillDamageSource() &&
            Math.abs(between(angle, Math.atan2(hit.y - y, hit.x - x))) <= half && !doesProjectileBypassShield(source);
    };
    const scatter = (p: VectorAbstract, incoming: number, laser: boolean) => {
        const { fan, gap } = catalog.mirror, centre = unit.positionData.values;
        const normal = Math.atan2(p.y - centre.y, p.x - centre.x), out = 2 * normal - incoming + Math.PI;
        for (const offset of laser ? [0, -fan, fan] : [0]) reflect(p,out + offset);
        next = unit.game.tick + gap;
    };
    const provider: ShieldProvider = {
        // The glass is part of the body; there are no separate plates to move or destroy.
        syncPositions() {},
        onOwnerDestroyed() {},
        canBlockProjectile: (breaker, poison) => intact() && !breaker && !poison,
        tryInterceptBeforeHull: shot => {
            if (!shot.isWeaponProjectile() || !alive(shot) || !covers(shot)) return false;
            const damage = computeProjectileShieldThreat(shot);
            if (damage <= 0) return false;
            wear(shot, damage);
            if (shot.reflectsOffMirror && unit.game.tick >= next) {
                const { x, y } = shot.velocity;
                scatter(shot.positionData.values, x || y ? Math.atan2(y, x) : shot.positionData.values.angle, false);
            }
            shot.destroy();
            return true;
        },
        absorbBlast: (blast, damage) => {
            if (!blast.isWeaponProjectile() || !covers(blast)) return 1;
            wear(blast, damage);
            return 0;
        },
        stopLaser: (beam, hit, angle, damage) => {
            if (!covers(beam, hit)) return false;
            wear(beam, damage, 3);
            if (damage > 0) scatter(hit, angle, true);
            return true;
        },
    };
    return { covers, provider };
}

/** Its glass takes a whole shot before the two bodies can push or damage each other. */
export class Mirror extends Mob {
    protected override shotLimit = catalog.mirror.most;
    private worn = 0;
    private repairs = 0;
    private attacker?: LivingEntity;
    private forgets = 0;
    private glass = glassFor(this,catalog.mirror.half,()=>this.hasGlass,this.wear.bind(this),this.scatter.bind(this));
    public override shieldProvider = this.glass.provider;

    /** Collisions run before act(), including on the tick the glass comes back. */
    public get hasGlass() {
        if (this.repairs && this.game.tick >= this.repairs) {
            this.repairs = this.worn = 0;
            this.nameData.name = this.label;
        }
        return !this.repairs;
    }

    private remember(tank?: LivingEntity | null) {
        if (!tank || this.aggressive) return;
        this.attacker = tank;
        this.forgets = this.game.tick + catalog.mirror.forget;
    }

    public override focusGlass(on: boolean) {
        if (!this.hasGlass) return;
        const {glass,cracked} = catalog.mirror;
        this.nameData.name = this.label + (on ? ":focus" : this.worn > glass*this.healthData.maxHealth*(1-cracked) ? ":cracked" : "");
    }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount, source, actor);
        this.remember(actor?.ownerTank);
    }

    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        // Projectiles, beams and blasts have already met the glass at their point of impact.
        if (source && options?.isWeapon && !source.isWeaponProjectile() && !options.isPoison && !options.isSkill && this.glass.covers(source)) return this.wear(source, amount);
        super.receiveDamage(source, amount, options);
    }

    /** `hits`: for how many shots this counts. However strong, a shot takes at most a share `bite` of the glass. */
    private wear(source: LivingEntity, damage: number, hits = 1) {
        if (damage <= 0) return;
        const tank = source.toCombatActorRef().ownerTank;
        this.remember(tank);
        if (tank) this.skill?.damaged(tank,damage);
        const { glass, bite, cracked, brokenTicks } = catalog.mirror, full = glass * this.healthData.values.maxHealth;
        this.worn += Math.min(damage, hits * bite * full);
        if (this.worn >= full * (1 - 1e-9)) {
            this.repairs = this.game.tick + brokenTicks;
            this.nameData.name = `${this.label}:broken`;
            this.move(0, 0);
        } else if (full - this.worn < cracked * full && !this.skill?.active) this.nameData.name = `${this.label}:cracked`;
        this.skill?.glass(hits,!!this.repairs);
        if (this.repairs && this.moves) {
            this.moves.interrupt();
            if (this.moves.epic) this.moves.react();
        }
    }

    private scatter({ x, y }: VectorAbstract, angle: number) {
        if (this.jammed || this.returning) return;
        for (const shot of this.summons) if (!alive(shot)) this.setFree(shot);
        if (this.summons.size >= this.shotLimit) return;
        const shard = this.shot(angle, "shell", catalog.mirror.speed, "glass");
        shard.positionData.x = x;
        shard.positionData.y = y;
        shard.lasts(catalog.mirror.life);
    }

    public override get hullAbsorption() { return this.hasGlass ? super.hullAbsorption : 0; }

    public override applyPhysics() {
        if (!this.hasGlass) this.setVelocity(0, 0);
        super.applyPhysics();
    }

    protected override act(tick: number) {
        if (!this.hasGlass) return;
        if (!this.attacker || !alive(this.attacker) || tick >= this.forgets || !this.zone.targets.includes(this.attacker)) {
            this.attacker = undefined;
            return super.act(tick);
        }
        this.wander(tick, false);
        this.turn(this.aim(this.attacker), catalog.mirror.turn);
    }
}

/** A faint shadow until it shows its lane. It dashes straight through tanks, then rests in plain sight. */
export class Wraith extends CitadelMob {
    public dashStart = { x:this.homeX, y:this.homeY };
    private returningDash = false;
    private target?: LivingEntity;
    private since = -Infinity;
    private shownUntil = 0;
    private restingUntil = 0;
    /** Start of the last step of the dash. */
    private from?: VectorAbstract;
    private readonly struck = new Set<LivingEntity>();

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.hasCustomCollision = true;
        this.show(false);
    }

    private show(shown: boolean) {
        this.styleData.opacity = shown ? 1 : catalog.wraith.shade;
        this.healthData.flags = shown ? 0 : HealthFlags.hiddenHealthbar;
    }

    public override isAutoAimTargetable() { return this.styleData.values.opacity === 1; }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount, source, actor);
        this.shownUntil = this.game.tick + catalog.wraith.shownTicks;
        this.show(true);
    }

    public override shouldCollideWith(other: ObjectEntity) {
        return !this.from && !this.moves?.charging || !this.zone.targets.includes(other as LivingEntity);
    }

    protected override get tankContactDamage(): number {
        return this.from || this.moves?.charging || this.game.tick < this.restingUntil ? 0 : super.tankContactDamage;
    }

    public override collidesWithOutline() { return true; }

    private get stationary() { return !this.from && !!(this.target || this.restingUntil); }
    public override get isBusy() { return !!this.target || this.returningDash || !!this.moves?.busy || this.game.tick < this.restingUntil; }
    public override get charging() { return (!!this.from || !!this.moves?.charging) && !this.held; }
    protected override interruptWarning() { this.stopDash(); }
    public override stopAtCable() {
        if (!this.charging) return;
        super.stopAtCable();
        this.rest();
    }
    public override stopDash() {
        this.returningDash = false;
        if (!this.target && !this.from) return; // The last shadow can outlive the dash into its rest.
        this.release();
        this.from = undefined;
        this.struck.clear();
        this.nameData.name = this.label;
        this.halt();
    }
    protected override onReturn() {
        this.returningDash = false;
        this.restingUntil = 0;
        this.nameData.name = this.label;
    }

    public get dashTicks() { return Math.round(catalog.wraith.dash * (this.scalesRange ? mobChargeScale(this.rarity) : 1)); }

    public override onSolidWallContact(...contact: Parameters<Mob['onSolidWallContact']>) {
        super.onSolidWallContact(...contact);
        if (this.from) this.since = this.game.tick - catalog.wraith.warn - this.dashTicks;
    }
    public override get hullAbsorption() { return this.stationary ? 0 : super.hullAbsorption; }

    public override applyPhysics() {
        // A ram can hurt it during the warning and rest, but cannot move the advertised lane.
        if (this.stationary) this.setVelocity(0, 0);
        super.applyPhysics();
    }

    protected override act(tick: number) {
        const { sight, near, warn, dash, speed, cooldown } = catalog.wraith;
        if (this.returningDash) {
            if (this.skill?.active || tick<this.retryAt) return this.halt();
            if (this.followUp()) return;
            return this.rest();
        }
        if (this.target) {
            if (!alive(this.target) || !this.zone.targets.includes(this.target)) {
                this.skill?.cancel();
                return this.stopDash();
            }
            const age = tick - this.since;
            if (age < warn) return;
            if (this.from) this.strike(this.from);
            if (age < warn + this.dashTicks) {
                const { x, y, angle } = this.positionData.values;
                this.from = { x, y };
                this.nameData.name = this.label;
                return this.move(angle, speed);
            }
            this.release();
            this.from = undefined;
            this.struck.clear();
            if (this.moves && this.followUp()) return;
            return this.rest();
        }
        if (tick < this.restingUntil) return;
        if (this.restingUntil) {
            this.restingUntil = 0;
            this.nameData.name = this.label;
        }
        const target = this.seek(sight);
        const dashRange = Math.max(this.chargeRange(dash * speed), this.reachFor(catalog.aggression.range));
        if (target && apart(this, target) <= dashRange && tick >= this.nextAttack && tick >= this.retryAt && !this.held && !this.jammed && (!this.moves || this.sees(target))) {
            if ((!this.skill || this.skill.trigger(target)) && this.startWarning(target)) {
                this.target = target;
                this.dashStart = { x:this.positionData.x,y:this.positionData.y };
                this.since = tick;
                this.nextAttack = tick + this.pace(cooldown);
                this.show(true);
                this.nameData.name = `${this.label}:charge`;
                this.positionData.angle = this.aim(target);
                return this.move(0, 0);
            }
        }
        this.show(tick < this.shownUntil || this.zone.targets.some(tank => apart(this, tank) <= this.reachFor(near)));
        if (target && apart(this, target) > dashRange) {
            this.move(this.positionData.angle = this.aim(target), catalog.species.wraith.drift);
            return;
        }
        super.act(tick);
    }

    private followUp() {
        this.halt();
        if (!this.moves || this.jammed || this.held) return false;
        if (this.skill?.active) { this.returningDash = true; return true; }
        const target = this.moveTarget(Math.max(this.dashTicks * catalog.wraith.speed, catalog.aggression.range));
        if (!target) return false;
        this.returningDash = false;
        if (this.moves.event(target)) return true;
        this.returningDash = this.retryAt>this.game.tick;
        return this.returningDash;
    }
    public rest() {
        this.hasCustomCollision = true;
        this.returningDash = false;
        this.restingUntil = this.game.tick+catalog.wraith.rest;
        this.nameData.name = `${this.label}:spent`;
        this.halt();
    }

    /** Test the path actually travelled, after slows and walls, including its last step. */
    private strike(from: VectorAbstract) {
        const { x, y } = this.positionData.values;
        for (const tank of this.zone.targets) {
            if (this.struck.has(tank) || tank.isPhased() || !alive(tank)) continue;
            const pos = tank.positionData.values, reach = this.physicsData.values.size + tank.physicsData.values.size;
            if (alongLine(from.x, from.y, x, y, pos.x, pos.y).away > reach) continue;
            if (!this.canStrike(tank,from)) continue;
            this.struck.add(tank);
            this.blow(tank, this.skill ? catalog.superSkills.wraith.hit * catalog.damage[this.rarity] : catalog.wraith.harm * this.damagePerTick);
        }
    }

    private release() {
        this.endWarning();
        this.target = undefined;
    }

    public override onPassiveDeath() {
        this.release();
        super.onPassiveDeath();
    }

    public override delete() {
        this.release();
        super.delete();
    }
}

/** Changes ammunition on the original reload clock, backing away from tanks that get too close. */
class Catapult extends CitadelMob {
    protected override act(tick: number) {
        const { speed, reload } = catalog.catapult, target = this.seek(catalog.catapult.range[1]);
        const near = this.reachFor(catalog.catapult.range[0]), far = this.attackRange(catalog.catapult.range[1]), back = this.reachFor(catalog.catapult.back);
        if (tick >= this.nextAttack) this.nameData.name = this.label;
        if (!target) return super.act(tick);
        const away = apart(this, target);
        const angle = this.aim(target);
        this.turn(angle, .05);
        const stand = this.scalesRange && this.rarity > catalog.aggression.far.from ? this.stopRange(catalog.catapult.back) : Infinity;
        if (away > stand) this.move(angle, speed);
        else if (away >= back && this.ordinary) this.strafe(tick, angle, speed);
        else this.move(angle + Math.PI, away < back ? speed : 0);
        if (tick < this.nextAttack || tick < this.retryAt) return;
        if (!this.looking(tick) && !(this.ordinary && (tick === this.nextAttack || tick === this.retryAt))) return;
        if (this.moves) {
            const prey = this.nearest(far,this.zone.targets.filter(t=>this.visible(t,far) && apart(this,t)>=near &&
                !this.zone.domeGrid.between(this.positionData.values,t.positionData.values)));
            if (!prey || this.jammed) return;
            if (this.moves.volley(prey)==="retry") { this.retryAt = tick+catalog.aggression.retry; return; }
            this.nextAttack = tick+this.pace(reload);
            this.nameData.name = `${this.label}:empty`;
            return;
        }
        if (away>far) return;
        const prey = away >= near ? target : this.nearest(far, this.zone.targets.filter(tank => apart(this, tank) >= near));
        if (!prey) return;
        const flight = this.lobTicks(catalog.catapult.flight, catalog.catapult.range[1], apart(this, prey));
        if (!this.startWarning(prey, flight)) return;
        this.nextAttack = tick + this.pace(reload);
        this.nameData.name = `${this.label}:empty`;
        const stone = this.shot(this.aim(prey), "stone") as Stone;
        this.setFree(stone);
        stone.throwTo(prey.positionData.values, false, flight);
        if (!stone.hash) this.endWarning();
    }
}

/** The stone of a Catapult: like the shell of a Mortar it touches nothing before it comes down. */
export class Stone extends CitadelMob {
    private way?: { from: VectorAbstract; to: VectorAbstract; since: number; flight: number };
    private harmless = false;
    private landing?: Mark;
    public disarm() {
        this.harmless = true;
        if (this.landing?.hash) this.landing.destroy(false);
    }
    public override delete() { this.disarm(); super.delete(); }
    private readonly radius = this.physicsData.values.size;

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.hasCustomCollision = true;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.styleData.values.zIndex = TOP;
    }

    public throwTo({ x, y }: VectorAbstract, cancellable = false, flight: number = catalog.catapult.flight) {
        const { radius } = catalog.catapult, { x: fromX, y: fromY } = this.positionData.values;
        if (!this.hash) return;
        if (this.zone.domeGrid.freeWay(fromX,fromY,x,y) < 1 || this.zone.map.walls.isWall(x,y) || solidContact(this.game,x,y,0)) return this.destroy(false);
        this.lasts(Math.max(catalog.swarm.lifetime, flight + 2));
        this.way = { from: { x: fromX, y: fromY }, to: { x, y }, since: this.game.tick, flight };
        if (cancellable && this.master) this.landing = new Mark(this.zone,"circle:drop",this.way.to,radius,0,flight,this.master);
        else markLanding(this, this.way.to, radius, flight);
    }

    public override shouldCollideWith(_other: ObjectEntity) { return false; }
    public override collidesWithOutline() { return false; }
    public override applyPhysics() {}

    protected override act(tick: number) {
        if (!this.way) return;
        const { radius, falloff, harm } = catalog.catapult, { from, to, since, flight } = this.way, t = Math.min(1, (tick - since) / flight);
        fly(this, from, to, t, this.radius);
        this.positionData.angle += .15;
        if (t < 1) return;
        if (this.harmless || this.zone.map.walls.isWall(to.x,to.y) || solidContact(this.game,to.x,to.y,0)) return this.destroy(false);
        this.game.emitVisualEvent({ kind: VisualEventKind.BlastRing, ...to, radius, color: 0xd9d4e6, durationMs: 360 });
        for (const tank of this.zone.targets.slice()) {
            if (apart(this, tank) <= radius + tank.physicsData.values.size) this.blow(tank, harm * this.damagePerTick * catalog.roundHarm * blastShare(this, radius, falloff, tank));
        }
        this.destroy(false);
    }
}

/** Refraction works for both teams. Only player damage can provoke an aimed ray. */
export class Cluster extends CitadelMob {
    /** What it has broken up and is still flying. */
    private readonly pieces = new Set<LivingEntity>();
    private readonly passed = new WeakSet<LivingEntity>();
    private watched = false;
    public rayAt = 0;
    public override onPassiveDamaged(amount: number,source: LivingEntity | null,actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount,source,actor);
        if (!this.moves || !actor?.ownerTank || amount<=0 || this.game.tick<this.rayAt || !this.canTrigger || this.skill?.active) return;
        if (!this.moveTarget(catalog.mobMoves.cluster.range, undefined, 0, true)) return;
        this.moves.requestEvent();
    }

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.hasCustomCollision = true;
        // It stands upright
        this.positionData.values.angle = 0;
    }

    public override shouldCollideWith(other: ObjectEntity) { return other.refraction === "never"; }

    /** The nearest tank that it has in sight. */
    public inSight(range: number) { return this.nearest(range, this.zone.targets.filter(tank => apart(this, tank) < range && this.sees(tank))); }

    protected override act(tick: number) {
        // Nobody near, nobody shoots
        if ((tick + this.id) % 10 === 0) this.watched = this.isWatched;
        if (!this.watched) return;
        const { x, y } = this.positionData.values, { size } = this.physicsData.values, { angle, share, wear, most } = catalog.cluster;
        for (const shot of livingInCircle(this.game, x, y, size, unit => unit.refraction !== "never" && !this.passed.has(unit))) {
            const { x: sx, y: sy } = shot.positionData.values, { x: vx, y: vy } = shot.velocity, speed = Math.hypot(vx, vy);
            // In the middle of the crystals, unless it is so fast that it would be through before the next tick
            if (speed < size && Math.hypot(sx - x, sy - y) > size / 3 && (x - sx) * vx + (y - sy) * vy > 0) continue;
            this.passed.add(shot);
            const shotWid = shot.getElementWeaponId();
            const shotEl = shotWid ? weaponAffinity(shotWid).element : null;
            const vuln = this._effects !== null ? Math.max(0, this._effects.summary.vulnerability) : 0;
            const extraVuln = Math.max(0, shot.summonVulnerability(this));
            const vulnMul = (1 + vuln) * (1 + extraVuln);
            const critMul = rollPhysicalCrit(shot, this, true, false);
            const worn = wear * shot.getShieldThreatBase() * computeProjectileAttackMultiplier(shot) *
                vulnMul * critMul *
                playerElementResistanceFactor(shot, this, shotEl, null) *
                playerElementDamageFactor(shot, this, shotEl) *
                elementalVulnerabilityFactor(this, shotEl);
            for (const piece of this.pieces) if (!alive(piece)) this.pieces.delete(piece);
            if (shot.refraction === "once" && this.pieces.size <= most - 2) for (const piece of shot.refract(angle, share)) {
                this.pieces.add(piece);
                this.passed.add(piece);
            }
            // Refraction replaces the normal weapon hit, so it hasn't passed through the DP stage yet.
            const dpMul = shot.isPlayerCombatSource() ? defenseMultiplier(this.getEffectiveDefensePoints()) : 1;
            this.receiveDamage(shot, worn * dpMul, {
                isWeapon: true,
                preMitigationDamage: worn,
                dpMul,
                damageElement: shotEl,
                isCrit: critMul > 1,
            });
            if (!alive(this)) return;
        }
    }
}

/** What a Prism's beam does from one Crystal Cluster: where to, how far, and whether it has been shown. */
interface Bend {
    readonly cluster: Cluster; readonly offset: number; readonly angle: number; readonly length: number; readonly ticks: number;
    shown: boolean; warning?: Mark;
}

/**
 * Shows a line for a second and then turns a beam from there over the tank it aims at. Walls stop the beam, and a Crystal
 * Cluster bends it towards the nearest tank, as the warning shows. Then it rests. While it works, its angle is that of the
 * beam and its `width` the length, for everybody to see.
 */
class Prism extends CitadelMob {
    private colours = 0;
    private state: "waits" | "warns" | "sweeps" = "waits";
    public override get isBusy() { return this.state !== "waits"; }
    private due = 0;
    /** Where the beam begins, and which way it turns. */
    private from = 0;
    private side: 1 | -1 = 1;
    private clusters: Cluster[] = [];
    private bends: Bend[] = [];
    private extra = new Map<number,Mark>();
    private readonly struck = new Set<LivingEntity>();

    protected override act(tick: number) {
        const { range, sweep, half, speed, harm } = catalog.prism, near = this.reachFor(catalog.prism.near);
        if (this.state === "waits") {
            if (this.colours && tick>=this.colours) {
                this.colours = 0;
                if (tick<this.nextAttack) this.moves?.react();
            }
            const target = this.seek(range);
            if (!target) return super.act(tick);
            const angle = this.aim(target);
            this.turn(angle, .04);
            const far = apart(this, target) > near;
            if (!far && this.ordinary) this.strafe(tick, angle, speed);
            else this.move(angle, far ? speed : 0);
            if (tick >= this.nextAttack && tick >= this.retryAt && !this.jammed && this.sees(target) &&
                (!this.skill || this.skill.trigger(target)) && this.startWarning(target)) this.begin(angle, tick);
            return;
        }
        this.move(0, 0);
        if (this.jammed || this._effects?.summary.isLevitating) return this.end(tick);
        const age = this.state === "warns" ? 0 : tick - this.due + sweep;
        if (this.state === "warns" && tick >= this.due) {
            this.state = "sweeps";
            this.due = tick + sweep;
            this.nameData.name = `${this.label}:beam`;
        }
        const centre = this.positionData.angle = this.from + this.side * 2 * half * Math.max(0, age) / sweep;
        for (const bend of this.bends) if (bend.warning?.hash && !alive(bend.cluster)) bend.warning.destroy(false);
        for (const off of this.skill?.beams ?? [0]) this.ray(centre+off,off,harm);
        if (this.state !== "sweeps" || tick < this.due) return;
        const reverse = this.skill?.reverseSweep();
        if (reverse) this.begin(centre-this.side*half,tick,reverse);
        else if (!this.skill) this.end(tick);
    }

    private ray(angle: number, offset: number, harm: number) {
        const { length,cluster } = this.beamReach(angle);
        const mark = this.extra.get(offset);
        if (mark) {
            mark.positionData.x = this.positionData.x;
            mark.positionData.y = this.positionData.y;
            mark.positionData.angle = angle;
            mark.physicsData.size = length;
            if (this.state === "sweeps") mark.nameData.name = "ground:pit:beam";
        } else this.physicsData.width = length;
        if (this.state === "warns") return;
        this.strike(this, angle, length, harm);
        const bend = cluster && this.bends.find(b => b.cluster === cluster && b.offset === offset);
        if (bend) {
            // A little longer than it hurts, or nobody would see it
            if (!bend.shown) {
                if (bend.warning?.hash) bend.warning.destroy(false);
                this.show(bend, VisualEventKind.PrismBeam, bend.ticks + 5);
            }
            bend.shown = true;
            this.strike(cluster, bend.angle, bend.length, harm);
        }
    }

    private begin(aim: number, tick: number, reverse = 0) {
        const { sweep, half } = catalog.prism, reach = this.attackRange(catalog.prism.reach), far = this.attackRange(catalog.prism.bend), { x, y } = this.positionData.values;
        const warn = reverse || catalog.prism.warn;
        this.state = "warns";
        this.hasCustomViewBounds = true;
        if (this.ordinary) this.move(0, 0);
        this.due = tick + warn;
        this.side = reverse ? (this.side === 1 ? -1 : 1) : this.zone.random() < .5 ? 1 : -1;
        this.from = aim - this.side * half;
        this.struck.clear();
        this.nameData.name = `${this.label}:${this.side > 0 ? "right" : "left"}`;
        this.clusters = livingInCircle(this.game, x, y, reach, unit => unit instanceof Cluster) as Cluster[];
        this.clearExtra();
        this.bends = [];
        if (this.skill) {
            this.halt();
            this.positionData.angle = this.from;
            this.physicsData.width = this.beamReach(this.from).length;
        }
        for (const offset of this.skill?.beams ?? [0]) {
            if (offset) this.extra.set(offset,new Mark(this.zone,`prism:${this.side}`,{x,y},this.beamReach(this.from+offset).length,this.from+offset,warn+sweep+1,this));
            this.bends.push(...this.clusters.flatMap((cluster): Bend[] => {
                const angle = this.aim(cluster), turned = this.side * between(this.from+offset, angle) / (2 * half);
                if (turned < 0 || turned > 1 || this.beamReach(angle).cluster !== cluster) return [];
                const tank = cluster.inSight(far);
                if (!tank) return [];
                const { x: cx, y: cy } = cluster.positionData.values, { x: tx, y: ty } = tank.positionData.values, bent = Math.atan2(ty - cy, tx - cx);
                const length = this.beamLength(cx, cy, bent, far);
                const crossing = Math.asin(Math.min(1, cluster.physicsData.values.size / apart(this, cluster))) / half * sweep;
                const bend: Bend = { cluster, offset, angle: bent, length, ticks: crossing, shown: false };
                const ticks = Math.max(1, warn + turned * sweep - crossing / 2);
                if (this.skill) bend.warning = new Mark(this.zone,"bend",{x:cx,y:cy},length,bent,ticks,this);
                else this.show(bend, VisualEventKind.PrismWarning, ticks);
                return [bend];
            }));
        }
    }

    private beamLength(x: number, y: number, angle: number, range: number) {
        const bx = x + range*Math.cos(angle), by = y + range*Math.sin(angle);
        return range * freeWay(this.game,x,y,bx,by);
    }

    /** How far the beam gets in a direction, and the Crystal Cluster that it ends in. */
    private beamReach(angle: number): { length: number; cluster?: Cluster } {
        const reach = this.attackRange(catalog.prism.reach), { x, y } = this.positionData.values, dx = Math.cos(angle), dy = Math.sin(angle);
        let length = this.beamLength(x, y, angle, reach), found: Cluster | undefined;
        for (const cluster of this.clusters) {
            if (!alive(cluster)) continue;
            const { x: cx, y: cy } = cluster.positionData.values, along = (cx - x) * dx + (cy - y) * dy;
            if (along <= 0 || along >= length || Math.abs((cx - x) * dy - (cy - y) * dx) > cluster.physicsData.values.size) continue;
            length = along;
            found = cluster;
        }
        return { length, cluster: found };
    }

    /** Hits the tanks on a line, each only once in a beam. */
    private strike(from: Mob, angle: number, length: number, harm: number) {
        const { x, y } = from.positionData.values;
        for (const tank of this.zone.targets.slice()) {
            const { x: tx, y: ty } = tank.positionData.values, reach = catalog.prism.width / 2 + tank.physicsData.values.size;
            if (this.struck.has(tank) || alongLine(x, y, x + length * Math.cos(angle), y + length * Math.sin(angle), tx, ty).away > reach) continue;
            if (!this.canStrike(tank,from.positionData.values)) continue;
            this.struck.add(tank);
            this.blow(tank, harm * this.damagePerTick, from);
        }
        if (hasActiveDendroCores(this.game)) {
            triggerDendroCoresOnSegment(this.game, this, x, y, x + length * Math.cos(angle), y + length * Math.sin(angle), catalog.prism.width * 0.5, this.game.tick);
        }
    }

    private show({ cluster, angle, length }: Bend, kind: typeof VisualEventKind.PrismBeam | typeof VisualEventKind.PrismWarning, ticks: number) {
        const { x, y } = cluster.positionData.values, to = { x: x + length * Math.cos(angle), y: y + length * Math.sin(angle) };
        this.game.emitVisualEvent({ kind, x, y, to, radius: length, color: 0xffffff, durationMs: ticks * 40 });
    }

    private clearExtra() {
        for (const mark of this.extra.values()) if (mark.hash) mark.destroy(false);
        for (const bend of this.bends) if (bend.warning?.hash) bend.warning.destroy(false);
        this.extra.clear();
    }
    public override stopSweep() { this.end(this.game.tick); }
    protected override interruptWarning() { this.stopSweep(); }
    public override writeViewBounds(out: EntityViewBounds) {
        const { x, y, angle } = this.positionData.values;
        const body = this.physicsData.values.size;
        if (this.state === "sweeps") {
            writeSegmentBounds(out, x, y, angle, this.physicsData.values.width, Math.max(body, 32));
        } else {
            const reach = Math.max(this.attackRange(catalog.prism.reach), this.physicsData.values.width);
            writeSectorBounds(out, x, y, this.from, this.side * 2 * catalog.prism.half, reach, body);
        }
    }

    private end(tick: number) {
        this.endWarning();
        this.clearExtra();
        this.state = "waits";
        this.hasCustomViewBounds = false;
        this.nextAttack = tick + this.pace(catalog.prism.rest);
        this.colours = this.jammed ? 0 : tick+Math.ceil((this.nextAttack-tick)/2);
        this.nameData.name = this.label;
        this.physicsData.width = 0;
        this.clusters = [];
        this.bends = [];
    }
}

/** Runs round tanks and sets the ground on fire behind it. One side of the ring always stays open. */
class Ember extends CitadelMob {
    private side: 1 | -1 = this.zone.random() < .5 ? 1 : -1;
    private last = { x: this.homeX, y: this.homeY };
    /** It has just turned round at a wall. */
    private turned = 0;
    private readonly fires = new Set<Fire>();

    public override onSolidWallContact(...contact: Parameters<Mob["onSolidWallContact"]>) {
        super.onSolidWallContact(...contact);
        if (this.game.tick - this.turned < 12) return;
        this.turned = this.game.tick;
        this.side = -this.side as 1 | -1;
    }

    protected override act(tick: number) {
        const { range, speed, step } = catalog.ember, ring = this.reachFor(catalog.ember.ring), target = this.seek(range);
        if (!target) return super.act(tick);
        const out = this.aim(target) + Math.PI, off = (apart(this, target) - ring) / 140;
        // Along the ring, and back to it the sooner the further away it is
        this.move(out + this.side * (Math.PI / 2 + Math.max(-1.1, Math.min(1.1, off))), speed);
        this.positionData.angle = Math.atan2(this.velocity.y, this.velocity.x);
        const { x, y } = this.positionData.values;
        if (Math.hypot(x - this.last.x, y - this.last.y) < step) return;
        this.last = { x, y };
        if (!this.jammed && !this.leavesOpen(target, out)) this.lay();
    }

    /** The side of the ring around a tank that no Ember sets on fire. */
    private leavesOpen(tank: LivingEntity, out: number) { return Math.abs(between(out, tank.id * 2.4)) < catalog.ember.gap; }

    private lay() {
        for (const fire of this.fires) if (!fire.hash) this.fires.delete(fire);
        if (this.fires.size < catalog.ember.most) {
            this.fires.add(new Fire(this.zone, this.last, (tank, from) => this.hurt(tank, this.damagePerTick, 1, from.groundKind), this.group, undefined, undefined, this));
        }
    }
}

/** Rooted and harmless. Brings back what is destroyed near it, once and without any reward, while it stands itself. */
class Tombstone extends CitadelMob {
    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.positionData.values.angle = 0;
        this.zone.tombstones.add(this);
    }

    private waiting = 0;

    public claim(dead: Mob): boolean {
        if (!alive(this) || this.jammed || dead instanceof Tombstone || apart(this, dead) > this.reachFor(catalog.tombstone.radius) + dead.sizeDelta) return false;
        this.waiting = this.game.tick + catalog.tombstone.due;
        this.nameData.name = `${this.label}:call`;
        const { kind, rarity } = dead, { x, y, angle } = dead.positionData.values;
        new Grave(this.zone, dead, () => alive(this) && !this.jammed, () => {
            const mob = this.zone.spawnMob(kind, rarity, x, y);
            mob.positionData.values.angle = angle;
            mob.rise(catalog.tombstone.health);
            // It goes with the stone when everybody has left
            mob.group = this.group;
            if (this.group) this.group.members = [...this.group.members.filter(m => m.hash), mob];
        }, this.group);
        return true;
    }

    protected override act(tick: number) {
        if (this.waiting && tick>=this.waiting) { this.waiting = 0; this.nameData.name = this.label; }
    }

    public override delete() {
        this.zone.tombstones.delete(this);
        super.delete();
    }
}

/** The mobs of the Citadel with a class of their own (#104). */
export const CITADEL_CLASSES: Partial<Record<Species, typeof Mob>> = {
    mirror: Mirror, wraith: Wraith,
    catapult: Catapult, stone: Stone, cluster: Cluster, prism: Prism, ember: Ember, tombstone: Tombstone,
};
