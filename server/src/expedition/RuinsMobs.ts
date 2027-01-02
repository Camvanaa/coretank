import { TetherKind, VisualEventKind, type EffectId } from "../../../shared/src";
import { EXPEDITION as catalog, mobAuraRadius, mobChargeScale, pool, type Species } from "../../../shared/src/catalog/expedition";
import { withinSpawnRange } from "../../../shared/src/expedition";
import { livingInCircle } from "../coretank/abilities/area";
import type { ActiveTether } from "../coretank/abilities/types";
import { computeSettledDamage, type CombatActorRef } from "../coretank/damage";
import { clearElementState, hasActiveDendroCores, triggerDendroCoresInCircle, triggerDendroCoresOnSegment } from "../coretank/elementCombat";
import type { ApplyEffectOptions, ApplyEffectResult } from "../coretank/effects";
import { pastShields } from "../coretank/shields";
import type LivingEntity from "../Entity/Live";
import type { ReceiveDamageOptions } from "../Entity/Live";
import type ObjectEntity from "../Entity/Object";
import Trap from "../Entity/Tank/Projectile/Trap";
import type TankBody from "../Entity/Tank/TankBody";
import type { Entity } from "../Native/Entity";
import { isFused, type Fused } from "./Ground";
import { Mob } from "./Mob";
import { makeMoves } from "./MobMoves";
import { Rubble, ruinsMoves } from "./RuinsMoves";

const alive = (unit: LivingEntity) => unit.hash !== 0 && !unit.deletionAnimation && unit.healthData.values.health > 0;
const apart = ({ positionData: { values: a } }: LivingEntity, { positionData: { values: b } }: LivingEntity) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Lies there as a dropped barrel until a tank comes to pick it up. After a warning it bites and holds whoever is near, and
 * then fights in the open, in hops. A shot wakes it, and so does whatever else happens to it.
 */
class Mimic extends Mob {
    public override get isBusy() { return this.state !== "hunts" || this.airborne || super.isBusy; }
    private airborne = false;
    private landings = 0;
    public override disguise(on: boolean) { if (on) this.lieDown(); else this.hunt(); }
    private state: "lies" | "opens" | "holds" | "backs" | "hunts" = "lies";
    /** When it does the next thing. */
    private due = 0;
    private course = 0;
    private quiet = 0;

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.hasCustomCollision = true;
        this.lieDown();
    }

    /** As some weapon that really drops here, and tilted a little like every drop. */
    private lieDown() {
        const { weapons } = pool("courier", this.game.gamemode.replace("expedition/", ""))!;
        this.state = "lies";
        this.moves?.cancel();
        this.moves = undefined;
        this.airborne = false;
        this.landings = 0;
        this.clearRepairShield();
        clearElementState(this);
        this.positionData.angle = .1 * Math.sin(this.zone.random() * 2 * Math.PI);
        this.weapon = weapons[Math.floor(this.zone.random() * weapons.length)];
        this.nameData.name = `${this.label}:${this.weapon}`;
    }

    private wake() {
        if (this.state !== "lies" || this.isPiece || this.skill?.active) return;
        this.hunt();
    }

    protected override interruptWarning() { this.hunt(); }

    private hunt() {
        this.state = "hunts";
        if (this.countsAsKill()) this.moves ??= makeMoves(this,this.zone,ruinsMoves.mimic);
        this.due = this.game.tick + this.pace(catalog.mimic.hop[1]);
        this.quiet = 0;
        this.nameData.name = this.label;
    }

    public override onSolidWallContact(...contact: Parameters<Mob['onSolidWallContact']>) {
        super.onSolidWallContact(...contact);
        if (this.state === 'backs' || this.state === 'hunts' && this.game.tick < this.due - this.pace(catalog.mimic.hop[1])) this.hunt();
    }

    /** Nothing but shots touches it on the ground, nor while it holds somebody. */
    public override shouldCollideWith(other: ObjectEntity) {
        return this.state === "hunts" || other.isProjectile() && other.relationsData.values.team !== this.relationsData.values.team;
    }
    public override isAutoAimTargetable() { return this.state !== "lies"; }
    public override canReceiveElements() { return this.state !== "lies" && super.canReceiveElements(); }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount, source, actor);
        if (amount > 0 && this.isPiece) { this.destroy(false); return; }
        if (amount > 0 && this.skill?.active) this.skill.cancel();
        this.wake();
    }
    public override applyEffect(effectId: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        this.wake();
        const result = super.applyEffect(effectId, options);
        if (this.jammed && this.state==="opens") this.hunt();
        return result;
    }
    public override drag(vx: number, vy: number) {
        this.wake();
        super.drag(vx, vy);
    }
    public override addContactKnockback(vx: number, vy: number) {
        this.wake();
        super.addContactKnockback(vx, vy);
    }

    protected override act(tick: number) {
        const { warn, drops, hop: [air], speed } = catalog.mimic, { x, y } = this.positionData.values;
        const near = this.reachFor(catalog.mimic.near), biteR = this.reachFor(catalog.mimic.bite), sight = this.reachFor(catalog.mimic.range);
        switch (this.state) {
            case "lies": {
                if (tick < this.retryAt || !this.nearest(sight)) return;
                const target = this.nearest(near);
                if (target && this.startWarning(target)) {
                    this.state = "opens";
                    const clearance = biteR-apart(this,target);
                    this.due = tick + Math.max(warn,Math.floor(clearance/catalog.mobMoves.dodgeSpeed)+1);
                    this.nameData.name = `${this.label}:bite`;
                } else if (tick % 10 === this.id % 10 && this.zone.lootWithin(x, y, drops)) this.wake();
                return;
            }
            case "opens":
                if (tick >= this.due) {
                    this.endWarning();
                    this.bite(tick);
                }
                return;
            case "holds":
                if (tick < this.due) return;
                this.state = "backs";
                this.due = tick + air;
                return;
            case "backs":
                this.move(this.course, speed);
                if (tick >= this.due) this.hunt();
                return;
            case "hunts": return this.chase(tick);
        }
    }

    private bite(tick: number) {
        const { harm, holdSec } = catalog.mimic, bite = this.reachFor(catalog.mimic.bite);
        let bitten: LivingEntity | undefined;
        for (const tank of this.foes.slice()) {
            if (tank.isPhased() || apart(this, tank) > bite) continue;
            bitten = tank;
            this.hurt(tank, harm * this.damagePerTick);
            if (tank.applyEffect("lockdown", { durationSec: holdSec, sourceActor: this.toCombatActorRef() }).applied) tank.velocity.set({ x: 0, y: 0 });
        }
        if (!bitten) return this.hunt();
        this.state = "holds";
        this.nameData.name = `${this.label}:hold`;
        this.due = tick + holdSec * 25;
        this.course = this.aim(bitten) + Math.PI;
        this.positionData.angle = this.aim(bitten);
    }

    private chase(tick: number) {
        const { range, hop: [air, ground], speed, calm } = catalog.mimic, { x, y } = this.positionData.values;
        const target = this.seek(range), pause = this.pace(ground), flies = tick < this.due - pause;
        if (this.airborne && !flies) {
            this.airborne = false;
            if (this.moves?.epic && ++this.landings%catalog.mobMoves.landing.every===0) {
                const tank = this.moveTarget(catalog.aggression.range);
                if (tank) this.moves.event(tank);
            }
        }
        if (target) this.quiet = 0;
        else if (++this.quiet > calm) {
            const way = Math.hypot(this.homeX - x, this.homeY - y);
            if (way < 40) return this.lieDown();
            this.positionData.angle = Math.atan2(this.homeY - y, this.homeX - x);
            return this.move(this.positionData.values.angle, 6);
        }
        if (tick >= this.due && target && !this.held) {
            this.due = tick + air + pause;
            this.airborne = true;
            this.course = this.positionData.angle = this.aim(target);
            this.nameData.name = `${this.label}:hop`;
        } else if (!flies && this.nameData.values.name !== this.label) this.nameData.name = this.label;
        this.move(this.course, flies ? speed : 0);
    }
}

/**
 * Stands in a pair. The arc between the two hurts tanks and silences their active skills. It rests for a part of every few
 * seconds and shows itself before it comes back. With one of them the arc is gone for good.
 */
class Pylon extends Mob {
    public override get otherPylon() { return this.partner; }
    public override clearArc() { this.show(null); }
    private partner?: Pylon;
    /** Of the two this one makes the arc. */
    private leads = false;
    private line: ActiveTether | null = null;
    private since = this.game.tick;
    private retryBolt = 0;
    /** When each tank may be hit again. */
    private readonly spared = new WeakMap<LivingEntity, number>();

    public override applyEffect(effectId: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        const result = super.applyEffect(effectId,options);
        if (this.jammed) {
            this.partner?.skill?.interrupt(this);
            this.partner?.moves?.interrupt();
            this.clearArc(); this.partner?.clearArc();
            this.retryBolt = 0;
            if (this.partner) this.partner.retryBolt = 0;
        }
        return result;
    }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount,source,actor);
        if (actor?.ownerTank && amount>0) this.partner?.skill?.damaged(actor.ownerTank,amount);
    }

    protected override otherCollisionDamage(other: LivingEntity): number { return other.isProjectile() ? this.damagePerTick : 0; }

    /** The other one of its spawn; what an admin summons takes the nearest that is alone. */
    private pair() {
        const others = this.group?.members ?? [...this.zone.mobs];
        const alone = others.filter((m): m is Pylon => m instanceof Pylon && m !== this && !m.partner && alive(m) && apart(this, m) <= this.reachFor(catalog.pylon.apart[1]) + m.sizeDelta);
        const [partner] = alone.sort((a, b) => apart(this, a) - apart(this, b));
        if (!partner) return;
        this.partner = partner;
        partner.partner = this;
        partner.skill = undefined;
        this.leads = true;
    }

    protected override act(tick: number) {
        if (!this.partner && (tick - this.since) % 25 === 1) this.pair();
        if (!this.leads) return;
        const partner = this.partner!, { cycle, rest, warn } = catalog.pylon;
        const pause = this.pace(rest - warn), age = (tick - this.since) % (cycle - rest + pause + warn);
        const works = alive(partner) && !this.jammed && !partner.jammed && this.watched(partner) &&
            !this.zone.domeGrid.between(this.positionData.values, partner.positionData.values);
        this.show(!works || age < pause ? null : age < pause + warn ? TetherKind.PylonWarning : TetherKind.PylonArc);
        if (this.line?.kind === TetherKind.PylonArc) this.strike(partner, tick);
        if (!works || !this.moves || !partner.moves) { this.retryBolt = 0; return; }
        if (!age || tick===this.since+1 || tick===this.retryBolt) {
            this.retryBolt = 0;
            let target: LivingEntity | undefined, nearest: number = Infinity;
            for (const tower of [this,partner]) {
                const range = tower.attackRange(catalog.mobMoves.pylon.range);
                for (const tank of this.foes) {
                    const d = apart(tower,tank);
                    if (d<nearest && tower.visible(tank,range) && tower.clearPath(tower.positionData.values,tank.positionData.values)) {
                        target = tank; nearest = d;
                    }
                }
            }
            if (target && !this.moves.event(target,partner)) this.retryBolt = tick+catalog.aggression.retry;
        }
    }

    private watched({ positionData: { values: to } }: Pylon) {
        const { x, y } = this.positionData.values, mx = (x + to.x) / 2, my = (y + to.y) / 2, { enter } = catalog.spawn;
        return this.foes.some(({ positionData: { values: p } }) => withinSpawnRange(p.x - mx, p.y - my, enter));
    }

    private show(kind: typeof TetherKind.PylonArc | typeof TetherKind.PylonWarning | null) {
        if ((this.line?.kind ?? null) === kind) return;
        if (this.line) this.game.dropTether(this.line);
        this.line = kind && this.game.addTether(this, this.partner!, kind, 0x6ad1ff);
    }

    private strike({ positionData: { values: to } }: Pylon, tick: number) {
        const { width, every, harm, silenceSec } = catalog.pylon, { x, y } = this.positionData.values, dx = to.x - x, dy = to.y - y;
        for (const tank of this.foes.slice()) {
            const p = tank.positionData.values, t = Math.max(0, Math.min(1, ((p.x - x) * dx + (p.y - y) * dy) / (dx * dx + dy * dy)));
            if (tank.isPhased() || Math.hypot(p.x - x - t * dx, p.y - y - t * dy) > width / 2 + tank.physicsData.values.size || tick < (this.spared.get(tank) ?? 0)) continue;
            this.spared.set(tank, tick + this.pace(every));
            this.hurt(tank, harm * this.damagePerTick);
            tank.applyEffect("emp", { durationSec: silenceSec, sourceActor: this.toCombatActorRef() });
        }
        if (hasActiveDendroCores(this.game)) {
            triggerDendroCoresOnSegment(this.game, this, x, y, to.x, to.y, width * 0.5, tick);
        }
    }

    public override destroy(animate = true) {
        this.partner?.moves?.interrupt();
        this.partner?.clearArc();
        this.clearArc();
        super.destroy(animate);
    }

    public override delete() {
        this.passSkill();
        super.delete();
    }

    public override onPassiveDeath() {
        this.passSkill();
        super.onPassiveDeath();
    }

    private passSkill() {
        const other = this.partner;
        other?.moves?.interrupt();
        other?.clearArc();
        this.clearArc();
        if (!this.skill || !other || !alive(other) || other.rarity !== 7) return;
        this.skill.moveTo(other);
        other.skill = this.skill;
        this.skill = undefined;
    }
}

/**
 * An untouched Barrel rolls once. It hisses and then explodes, for tanks and even more for mobs, and sets off other
 * Barrels. The player gets the Barrel he shot. Damage from the blast and any chain it starts counts for nobody.
 */
export class Barrel extends Mob implements Fused {
    public override get isBusy() { return !!this.due || super.isBusy; }
    private due = 0;
    private by: CombatActorRef | null = null;
    private rolled = false;

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.hasCustomCollision = true;
        // The sign on its lid stands upright
        this.positionData.angle = .16 * Math.sin(this.zone.random() * 2 * Math.PI);
        this.reviveProvider = { tryPreventDeath: () => {
            if (this.due || this.isPiece) return false;
            this.healthData.health = 1;
            this.light(this.by);
            return true;
        } };
    }

    protected override otherCollisionDamage(other: LivingEntity): number { return other.isProjectile() ? this.damagePerTick : 0; }
    /** A lit barrel still touches hulls. Thrown kegs only interact with shots after landing. */
    public override shouldCollideWith(other: ObjectEntity) { return this.isPiece ? this.nameData.name.endsWith(":hiss") && other.isProjectile() : !this.due || !other.isProjectile(); }
    public override isAutoAimTargetable() { return !this.due; }
    public override canReceiveElements() { return !this.due && super.canReceiveElements(); }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount, source, actor);
        if (actor?.ownerTank) {
            this.by = actor;
            if (this.moves?.holds) this.moves.interrupt();
        }
    }

    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        if (!this.due && !options?.isPoison && (options?.isWeapon || source?.isWeaponProjectile())) {
            this.rolled = true;
            if (this.moves?.holds) this.moves.interrupt();
        }
        if (!this.due || this.game.tick >= this.due) super.receiveDamage(source, amount, options);
    }

    public stopped() { this.light(this.by); }

    public light(by: CombatActorRef | null) {
        if (this.due || this.isPiece) return;
        this.due = this.game.tick + catalog.barrel.fuse;
        this.moves?.interrupt();
        this.skill?.cancel();
        this.clearRepairShield();
        this.by = by;
        this.nameData.name = `${this.label}:fuse`;
    }

    protected override act(tick: number) {
        // A spent fuse must consume the last HP even when hardness exceeds it.
        if (this.due && tick >= this.due) this.receiveDamage(null, this.healthData.values.health, { sourceActor: this.by, isReduced: true });
        if (this.due || this.rolled || this.by || !this.moves || this.jammed || this.held || tick<this.retryAt || !this.looking(tick) && tick!==this.retryAt) return;
        const target = this.moveTarget(catalog.mobMoves.barrel.range);
        if (target && this.moves.event(target)) this.rolled = true;
    }

    public override onPassiveDeath() {
        super.onPassiveDeath();
        if (this.isPiece) return;
        const { harm, mobs } = catalog.barrel, radius = this.reachFor(catalog.barrel.radius), { x, y } = this.positionData.values, damage = harm * this.damagePerTick;
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius, color: 0xf2762e, durationMs: 420 });
        for (const tank of this.foes.slice()) {
            if (tank.isPhased() || apart(this, tank) > radius + tank.physicsData.values.size) continue;
            this.hurt(tank, damage * pastShields(tank, this, damage), 1, undefined, "explosion");
        }
        if (hasActiveDendroCores(this.game)) {
            triggerDendroCoresInCircle(this.game, this, x, y, radius, this.game.tick);
        }
        for (const mob of livingInCircle(this.game, x, y, radius, unit => unit instanceof Mob && unit !== this && !unit.isProjectileFlag) as Mob[]) {
            if (isFused(mob)) mob.light(null);
            else if (alive(mob)) {
                const { finalDamage, preMitigationDamage } = computeSettledDamage({
                    rawDamage: damage * mobs, attackerDamageBoost: 0, attackerSuppression: this._effects?.summary.suppression ?? 0,
                    targetVulnerability: mob._effects?.summary.vulnerability ?? 0, targetDefensePoints: 0, targetForcefieldReduction: 0,
                    extraVulnerability: mob.programCurses?.bonus("explosion"),
                });
                mob.receiveDamage(this, finalDamage, { preMitigationDamage });
            }
        }
    }
}

/** Slow and tough. It draws the shots of players to itself, away from the mobs behind it; drones and traps do not mind. */
class Magnet extends Mob {
    public override attracted() {
        if (this.moves?.busy) return [];
        const { x,y } = this.positionData.values, radius = mobAuraRadius("magnet", this.physicsData.values.size);
        return livingInCircle(this.game,x,y,radius,unit=>unit.isWeaponProjectile() && !!unit.physicsData.sides && !unit.isDrone() && !(unit instanceof Trap) &&
            unit.relationsData.values.team !== this.relationsData.values.team);
    }
    protected override act(tick: number) {
        const { turn, range, speed } = catalog.magnet, { x, y } = this.positionData.values, target = this.seek(range);
        if (target) {
            this.turn(this.aim(target), .06);
            this.move(this.aim(target), speed);
        } else super.act(tick);
        const { enter } = catalog.spawn;
        if (this.jammed || !this.foes.some(({ positionData: { values: p } }) => withinSpawnRange(p.x - x, p.y - y, enter))) return;
        for (const shot of this.attracted()) {
            const { x: sx, y: sy } = shot.positionData.values;
            shot.bendTowards(x - sx, y - sy, turn);
        }
    }
}

/** Stays behind other mobs and heals the most wounded one near it, never a Boss nor one of its own kind. It runs from tanks. */
class Repairer extends Mob {
    private patient?: Mob;
    /** Whom it hides behind while nobody is wounded. */
    private shelter?: Mob;
    private line: ActiveTether | null = null;
    private side = 1;

    public override onSolidWallContact(wallTeam: Entity | null, nx = 0, ny = 0) {
        super.onSolidWallContact(wallTeam, nx, ny);
        // Along the wall on the side that leads away from it
        if (nx || ny) this.side = Math.sin(Math.atan2(ny, nx) - this.positionData.values.angle) < 0 ? -1 : 1;
    }

    /** Two of them never heal the same mob. */
    private accepts(mob: Mob) {
        const { x, y } = this.positionData.values, { values: to } = mob.positionData, { health, maxHealth } = mob.healthData.values;
        return alive(mob) && health < maxHealth && apart(this, mob) <= this.reachFor(catalog.repairer.reach) + mob.sizeDelta && !this.zone.map.walls.crosses(x, y, to.x, to.y) &&
            !this.zone.domeGrid.between(this.positionData.values, to) &&
            !this.game.activeTethers.some(({ kind, source, target }) => kind === TetherKind.Repair && target === mob && source !== this);
    }

    private look() {
        const { x, y } = this.positionData.values;
        const near = livingInCircle(this.game, x, y, this.reachFor(catalog.repairer.reach), unit => unit instanceof Mob && !unit.isProjectile() &&
            !(unit instanceof Repairer) && !unit.isBoss) as Mob[];
        const share = ({ healthData: { values: { health, maxHealth } } }: Mob) => health / maxHealth;
        [this.patient] = near.filter(mob => this.accepts(mob)).sort((a, b) => share(a) - share(b));
        [this.shelter] = near.sort((a, b) => apart(this, a) - apart(this, b));
    }

    private hold(mob?: Mob) {
        if (this.line?.target === mob) return;
        if (this.line) this.game.dropTether(this.line);
        this.line = mob ? this.game.addTether(this, mob, TetherKind.Repair, 0x86e08a) : null;
    }

    protected override onReturn() {
        this.hold();
        this.patient = this.shelter = undefined;
    }

    protected override act(tick: number) {
        const { heal, range, behind, flee, speed: [walk, run] } = catalog.repairer, tank = this.nearest(this.sightRange(range));
        if (!tank) {
            this.hold();
            return super.act(tick);
        }
        if (tick % 10 === this.id % 10) this.look();
        const patient = this.patient && !this.jammed && this.accepts(this.patient) ? this.patient : undefined;
        this.hold(patient);
        if (patient) {
            const { health, maxHealth } = patient.healthData.values;
            patient.healthData.health = Math.min(maxHealth, health + maxHealth * heal / 25 * (patient._effects?.summary.regenMul ?? 1));
        }
        const away = this.aim(tank) + Math.PI, cover = patient ?? this.shelter;
        if (apart(this, tank) < this.reachFor(flee)) {
            this.turn(away, .2);
            return this.move(away + this.side * .4, run);
        }
        if (!cover || !alive(cover)) return this.move(0, 0);
        const { x, y } = this.positionData.values, { x: cx, y: cy } = cover.positionData.values, { x: tx, y: ty } = tank.positionData.values;
        const line = Math.atan2(cy - ty, cx - tx), far = cover.physicsData.values.size + this.reachFor(behind);
        const gx = cx + far * Math.cos(line) - x, gy = cy + far * Math.sin(line) - y, way = Math.hypot(gx, gy);
        this.turn(patient ? this.aim(patient) : this.aim(tank), .12);
        this.move(Math.atan2(gy, gx), way > 30 ? Math.min(walk, way / 10) : 0);
    }

    public override delete() {
        this.hold();
        super.delete();
    }
}

/**
 * Dives and follows a tank as a mound. There it stops, so that everybody sees where it will burst out, and afterwards lies
 * still for a while. Nothing reaches it below the ground.
 */
class Burrower extends Mob {
    private state: "up" | "dives" | "below" | "stops" | "lies" = "up";
    private due = 0;

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.reducesHits = this.hasCustomCollision = true;
    }

    private get isBelow() { return this.state === "below" || this.state === "stops"; }
    public override get isBusy() { return this.isBelow || super.isBusy; }
    protected override onReturn() { this.set("up", 0); }
    protected override interruptWarning() { this.set("up", 0); }

    private set(state: Burrower["state"], ticks: number) {
        const { label } = this;
        this.state = state;
        this.due = this.game.tick + ticks;
        this.nameData.name = state === "below" ? `${label}:dig` : state === "stops" ? `${label}:burst` : state === "dives" ? `${label}:dive` : label;
    }

    public override shouldCollideWith(_other: ObjectEntity) { return !this.isBelow; }
    protected override get tankContactDamage(): number {
        // The Super's fissure warning uses the same state as the recovery that follows it.
        return this.state === "lies" && !this.skill?.active ? 0 : super.tankContactDamage;
    }
    public override isAutoAimTargetable() { return !this.isBelow; }
    protected override reduceHit(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        return this.isBelow && !options?.isPoison ? 0 : super.reduceHit(source, amount, options);
    }
    public override canReceiveElements() { return !this.isBelow && super.canReceiveElements(); }
    public override applyEffect(effectId: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        const interrupt = this.moves && this.state!=="below" && (effectId==="emp" || effectId==="levitate");
        if (this.isBelow && !interrupt) return { applied: false, effectId, reason: "immune" };
        const result = super.applyEffect(effectId,options);
        if (this.jammed && (this.state==="stops" || this.state==="dives")) this.interruptWarning();
        return result;
    }
    public override applyExternalKnockback(vx: number, vy: number) { if (!this.isBelow) super.applyExternalKnockback(vx, vy); }
    public override drag(vx: number, vy: number) { if (!this.isBelow) super.drag(vx, vy); }

    protected override act(tick: number) {
        const { range, dive, speed, chase: [least, most], near, stop, lie } = catalog.burrower;
        switch (this.state) {
            case "up": {
                const target = !this.held && !this.jammed && tick >= this.retryAt && this.seek(range);
                if (!target || !this.startWarning(target)) return super.act(tick);
                return this.set("dives", dive);
            }
            case "dives":
                this.move(0, 0);
                // `due` is when it has to come up again
                if (tick >= this.due) this.set("below", most);
                return;
            case "below": {
                const lose = this.sightRange(range) * catalog.aggression.lose;
                const target = this.warned ? (this.alertTarget === this.warned || this.visible(this.warned, lose)) && this.warned : this.seek(1.5 * range);
                const isUnder = !!target && apart(this, target) < this.reachFor(near);
                if (target && !isUnder) this.positionData.angle = this.aim(target);
                this.move(this.positionData.values.angle, target && !isUnder ? speed : 0);
                if (!target || tick >= this.due || isUnder && tick >= this.due - most + least) {
                    this.move(0, 0);
                    this.set("stops", this.moves && target ? this.dodgeTicks(target,stop) : stop);
                }
                return;
            }
            case "stops": {
                this.move(0, 0);
                if (tick < this.due) return;
                this.burst();
                const rubbleRange = this.reachFor(catalog.aggression.range);
                const target = this.moves && (this.warned && this.foes.includes(this.warned) && this.visible(this.warned, rubbleRange) && this.clearPath(this.positionData.values, this.warned.positionData.values) ? this.warned : this.moveTarget(catalog.aggression.range));
                if (target && this.moves && this.canTrigger) new Rubble(this.moves,target).release();
                return this.rest(lie);
            }
            case "lies":
                this.move(0, 0);
                if (tick >= this.due) this.set("up", 0);
        }
    }

    private rest(lie: number) {
        this.endWarning();
        this.set("lies",lie);
        if (this.skill?.trigger()) this.due += Math.ceil(this.skill.warn);
    }

    private burst() {
        const { harm } = catalog.burrower, radius = this.reachFor(catalog.burrower.radius), { x, y } = this.positionData.values;
        this.game.emitVisualEvent({ kind: VisualEventKind.BlastRing, x, y, radius, color: 0x94612c, durationMs: 360 });
        for (const tank of this.foes.slice()) {
            if (tank.isPhased() || apart(this, tank) > radius || !this.clearPath(this.positionData.values,tank.positionData.values)) continue;
            const angle = this.aim(tank);
            this.hurt(tank, harm * this.damagePerTick, 1, undefined, "explosion");
            tank.applyExternalKnockback(16 * Math.cos(angle), 16 * Math.sin(angle));
        }
    }
}

/**
 * Leaps at a tank and clings to it, bites and slows it. A hard turn, a wall or a blink throws it off, and so does a shot of
 * somebody else; the shots of the tank itself pass it.
 */
export class Sucker extends Mob {
    private static readonly guests = new WeakMap<LivingEntity, Set<Sucker>>();
    private state: "crawls" | "crouches" | "flies" | "clings" | "lies" = "crawls";
    private due = 0;
    private course = 0;
    private host?: LivingEntity;
    /** Where on the hull it sits, as an angle in the world. */
    private seat = 0;
    private nextBite = 0;
    /** The velocities of its host in the last ticks, and where that was in the last one. */
    private readonly past: { x: number; y: number }[] = [];
    private last = { x: 0, y: 0 };

    public override get isBusy() { return this.state === "crouches" || this.state === "flies" || this.state === "clings" || super.isBusy; }
    public get canSpit() { return this.state === "crawls"; }
    public override applyEffect(effectId: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        const result = super.applyEffect(effectId,options);
        if (this.jammed && this.state==="crouches") this.interruptWarning();
        return result;
    }
    protected override onReturn() {
        this.state = "crawls";
        this.nameData.name = this.label;
    }

    protected override interruptWarning() {
        this.onReturn();
        this.halt();
        this.nextAttack = this.game.tick + this.pace(catalog.sucker.rest);
    }

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.hasCustomCollision = true;
    }

    public override shouldCollideWith(other: ObjectEntity) {
        if (this.state !== "clings" && this.state !== "flies") return true;
        // On the front of its host it would be in the way of every shot
        return other.isProjectile() && (other as LivingEntity).resolveCombatOwnerLiving() !== this.host;
    }
    /** The turrets of its host would aim at nothing else. */
    public override isAutoAimTargetable() { return this.state !== "clings"; }
    protected override get tankContactDamage(): number {
        return this.state === "lies" ? 0 : super.tankContactDamage;
    }
    protected override otherCollisionDamage(other: LivingEntity): number { return other.isProjectile() ? this.damagePerTick : 0; }
    public override applyExternalKnockback(vx: number, vy: number) { if (this.state !== "clings") super.applyExternalKnockback(vx, vy); }
    public override drag(vx: number, vy: number) { if (this.state !== "clings") super.drag(vx, vy); }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount, source, actor);
        if (this.host && actor?.ownerTank && actor.ownerTank !== this.host) this.fall();
    }

    private guests(tank: LivingEntity) {
        let guests = Sucker.guests.get(tank);
        if (!guests) Sucker.guests.set(tank, guests = new Set());
        return guests;
    }

    public override onSolidWallContact(...contact: Parameters<Mob['onSolidWallContact']>) {
        super.onSolidWallContact(...contact);
        if (this.state === 'flies' || this.state === 'clings') this.fall();
    }

    protected override act(tick: number) {
        const { warn, speed, fly, rest, most, range } = catalog.sucker, baseLeap = this.reachFor(catalog.sucker.leap), leap = this.chargeRange(catalog.sucker.leap), { x, y } = this.positionData.values;
        if (this.state === "clings") return this.cling(tick);
        if (this.state === "lies") {
            if (tick >= this.due) this.state = "crawls";
            return this.move(0, 0);
        }
        if (this.state === "flies") {
            this.move(this.course, speed);
            const tank = this.foes.find(t => apart(this, t) <= this.physicsData.values.size + t.physicsData.values.size && !t.isPhased());
            if (tank && this.guests(tank).size < most) this.seize(tank, tick);
            else if (tick >= this.due) {
                this.endWarning();
                this.state = "crawls";
                this.nextAttack = tick + this.pace(rest);
            }
            return;
        }
        const target = this.seek(range);
        if (this.state === "crouches") {
            this.move(0, 0);
            if (tick < this.due) return;
            this.nameData.name = this.label;
            this.state = this.held || !target ? "crawls" : "flies";
            if (this.state === "crawls") this.endWarning();
            this.due = tick + Math.round(fly * (this.scalesRange ? mobChargeScale(this.rarity) : 1));
            return;
        }
        if (!target) return super.act(tick);
        const away = apart(this, target), angle = this.positionData.angle = this.aim(target), { x: tx, y: ty } = target.positionData.values;
        this.move(angle, away > .6 * baseLeap ? catalog.sucker.crawl : 0);
        if (tick < this.nextAttack || away > leap || this.held || this.jammed || this.guests(target).size >= most || this.zone.map.walls.crosses(x, y, tx, ty) || !this.startWarning(target)) return;
        this.state = "crouches";
        this.course = angle;
        this.due = tick + (this.moves ? this.dodgeTicks(target,warn) : warn);
        this.nameData.name = `${this.label}:leap`;
    }

    private seize(tank: LivingEntity, tick: number) {
        this.endWarning();
        const { x, y } = tank.positionData.values, own = this.positionData.values;
        this.host = tank;
        this.guests(tank).add(this);
        this.state = "clings";
        this.seat = Math.atan2(own.y - y, own.x - x);
        this.nextBite = tick + this.pace(catalog.sucker.bite);
        this.past.length = 0;
        this.last = { x, y };
        this.nameData.name = `${this.label}:cling`;
        this.cling(tick);
    }

    /** What it cannot hold on to. */
    private loses(tank: LivingEntity) {
        const { x, y } = tank.positionData.values, { velocity } = tank, { turn } = catalog.sucker;
        if (!alive(tank) || !this.foes.includes(tank) || tank.isPhased() || Math.hypot(x - this.last.x, y - this.last.y) > 120) return true;
        this.past.push({ x: velocity.x, y: velocity.y });
        const before = this.past.length > 10 ? this.past.shift()! : this.past[0], top = 10 * ((tank as TankBody).cameraEntity?.cameraData.values.movementSpeed ?? 1);
        return Math.hypot(velocity.x - before.x, velocity.y - before.y) > turn * top || !!this.zone.map.walls.contact(x, y, tank.physicsData.values.size + 5);
    }

    private cling(tick: number) {
        const host = this.host!, { bite, harm, slow } = catalog.sucker;
        if (this.loses(host)) return this.fall();
        const { x, y } = host.positionData.values, away = host.physicsData.values.size + .55 * this.physicsData.values.size;
        this.last = { x, y };
        this.move(0, 0);
        this.positionData.x = x + away * Math.cos(this.seat);
        this.positionData.y = y + away * Math.sin(this.seat);
        this.positionData.angle = this.seat + Math.PI;
        if (tick % 5 === 0) host.applyEffect("slow", { amount: slow, durationSec: .5, sourceKey: `sucker:${this.id}` });
        if (tick < this.nextBite) return;
        this.nextBite = tick + this.pace(bite);
        this.hurt(host, harm * this.damagePerTick);
    }

    private fall() {
        this.endWarning();
        this.letGo();
        this.state = "lies";
        this.due = this.game.tick + catalog.sucker.dizzy;
        this.nameData.name = this.label;
        super.applyExternalKnockback(40 * Math.cos(this.seat), 40 * Math.sin(this.seat));
    }

    private letGo() {
        if (this.host) this.guests(this.host).delete(this);
        this.host = undefined;
    }

    public override delete() {
        this.letGo();
        super.delete();
    }
}

/** The mobs of the Ruins with a class of their own (#103). */
export const RUINS_CLASSES: Partial<Record<Species, typeof Mob>> = {
    mimic: Mimic, pylon: Pylon, barrel: Barrel, magnet: Magnet, repairer: Repairer, burrower: Burrower, sucker: Sucker,
};
