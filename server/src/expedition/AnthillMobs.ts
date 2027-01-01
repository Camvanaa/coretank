import { SERVER_TPS } from "../../../shared/src";
import { ANTHILL_MOVES as rules, ANTHILL_SPECIES } from "../../../shared/src/catalog/anthillMobs";
import { EXPEDITION as catalog, mobRadius, mobWallRadius, type Species } from "../../../shared/src/catalog/expedition";
import { livingInCircle } from "../coretank/abilities/area";
import type { CombatActorRef } from "../coretank/damage";
import { hasActiveDendroCores, triggerDendroCoresInCircle } from "../coretank/elementCombat";
import type LivingEntity from "../Entity/Live";
import { solidContact } from "../Physics/SolidWalls";
import type { Fields } from "./Fields";
import { Ground, Mark } from "./Ground";
import { Mob } from "./Mob";
import type { Group } from "./Population";
import { alive, at, type Point } from "./SuperSkills";

/** Mobile ant species that participate in Worker Ant rally and pheromone speed buffs (excludes fixed eggs, holes, and Boss). */
export const ANT_SPECIES: ReadonlySet<string> = new Set(["workerant", "soldierant", "acidant", "leafcutter"]);

export function countLivingFollowers(owner: Mob, kind?: string): number {
    let count = 0;
    for (const unit of owner.followers) {
        if (alive(unit) && (!kind || unit.kind === kind)) count++;
    }
    return count;
}

export function countQueenBrood(queen: Mob, exclude?: Mob): number {
    let count = 0;
    for (const unit of queen.followers) {
        if (unit !== exclude && alive(unit) && (unit.kind === "antegg" || unit.kind === "soldierant")) count++;
    }
    return count;
}

export function findOpenSpotAround(zone: Fields, caster: Mob, radius: number, away: number, attempts = 12, startAngle = 0): Point | undefined {
    const origin = caster.positionData.values;
    const wr = mobWallRadius(radius);
    const step = (2 * Math.PI) / attempts;
    for (let i = 0; i < attempts; i++) {
        const a = startAngle + i * step;
        const x = origin.x + away * Math.cos(a);
        const y = origin.y + away * Math.sin(a);
        if (zone.map.mobWalls.contact(x, y, wr) || solidContact(zone.game, x, y, wr) || zone.domeGrid.at(x, y, radius)) continue;
        const spot = { x, y };
        if (caster.clearPath(origin, spot)) return spot;
    }
    return undefined;
}

/**
 * Water-element acid puddle left by Acid Ant and Ant Queen.
 * Ticks every `every` ticks for damage + vulnerability (`deathmark` with shared `antacid` sourceKey).
 * Overlapping puddles share a per-tank tick clock so only the strongest puddle hurts once per interval.
 */
export class AnthillAcidPool extends Ground {
    private static readonly next = new WeakMap<LivingEntity, number>();
    private static readonly pools = new WeakMap<Fields, Set<AnthillAcidPool>>();

    public readonly damage: number;

    constructor(
        zone: Fields,
        p: Point,
        public readonly owner: Mob,
        radius: number,
        private readonly duration: number,
        private readonly every: number,
        hit: number,
        public readonly vuln: number,
        damageShare = 1,
        group?: Group
    ) {
        super(zone, "pit:circle:acid", p, radius, duration + 1, group ?? owner.group);
        this.damage = hit * catalog.damage[owner.rarity] * damageShare;
        let set = AnthillAcidPool.pools.get(zone);
        if (!set) {
            set = new Set();
            AnthillAcidPool.pools.set(zone, set);
        }
        set.add(this);
    }

    protected act(age: number) {
        this.physicsData.width = Math.min(1, age / this.duration);
        if (age > 0 && age % this.every === 0) {
            const tick = this.game.tick;
            const pos = this.positionData.values;
            const r = this.physicsData.values.size;
            const rSq = r * r;
            const targets = this.zone.targets;
            const poolSet = AnthillAcidPool.pools.get(this.zone);
            for (let i = targets.length - 1; i >= 0; i--) {
                const tank = targets[i];
                if (!alive(tank) || tank.isPhased() || tick < (AnthillAcidPool.next.get(tank) ?? 0)) continue;
                const tp = tank.positionData.values;
                const dx = tp.x - pos.x;
                const dy = tp.y - pos.y;
                if (dx * dx + dy * dy > rSq) continue;
                let strongest: AnthillAcidPool | undefined;
                if (poolSet) {
                    for (const pool of poolSet) {
                        if (pool.deletionAnimation || tick - pool.since > pool.duration) continue;
                        if (strongest && pool.damage <= strongest.damage) continue;
                        const qp = pool.positionData.values;
                        const pr = pool.physicsData.values.size;
                        const pdx = tp.x - qp.x;
                        const pdy = tp.y - qp.y;
                        if (pdx * pdx + pdy * pdy <= pr * pr && pool.owner.clearPath(qp, tp)) strongest = pool;
                    }
                }
                if (strongest && strongest.owner.blow(tank, strongest.damage, strongest.positionData.values, 1, "ground:pit:circle:acid")) {
                    AnthillAcidPool.next.set(tank, tick + strongest.every);
                    tank.applyEffect("deathmark", {
                        amount: strongest.vuln,
                        durationSec: (strongest.every + 5) / SERVER_TPS,
                        sourceKey: "antacid",
                    });
                }
            }
            if (hasActiveDendroCores(this.game)) {
                triggerDendroCoresInCircle(this.game, this.owner, pos.x, pos.y, r, tick, {
                    moveKind: "ground:pit:circle:acid",
                });
            }
        }
        if (age >= this.duration) this.destroy(false);
    }

    public override delete() {
        AnthillAcidPool.pools.get(this.zone)?.delete(this);
        super.delete();
    }
}

export class AntMob extends Mob {
    private summoned = false;
    protected rallyTarget?: LivingEntity;
    protected rallyUntil = 0;

    /** Marks a hatched or summoned ant: no drops, no XP, no kill/story credit, no active move book. */
    public markSummoned() {
        this.summoned = true;
        this.isPiece = true;
        this.moves?.cancel();
        this.moves = undefined;
        this.aggressive = false;
        this.skill = undefined;
        this.brain = undefined;
    }

    public override countsAsKill() {
        return !this.summoned && super.countsAsKill();
    }

    protected override otherCollisionDamage(other: LivingEntity) {
        if (!this.damagePerTick && other.isProjectile()) return catalog.wear * catalog.damage[this.rarity];
        if (!other.isProjectile() && (this.moves?.charging || this.skill?.replacesContact)) return 0;
        return super.otherCollisionDamage(other);
    }

    /** Direct rally assignment from a hurt Worker Ant; never re-broadcasts to avoid infinite chains. */
    public receiveRally(tank: LivingEntity, untilTick: number) {
        this.rallyTarget = tank;
        if (untilTick > this.rallyUntil) this.rallyUntil = untilTick;
    }

    protected get activeRallyTarget(): LivingEntity | undefined {
        const target = this.rallyTarget;
        if (!target) return undefined;
        if (
            this.game.tick >= this.rallyUntil ||
            !alive(target) ||
            !this.zone.targets.includes(target) ||
            !this.visible(target)
        ) {
            this.rallyTarget = undefined;
            this.rallyUntil = 0;
            return undefined;
        }
        return target;
    }

    protected seekAnt(range: number): LivingEntity | undefined {
        return this.activeRallyTarget ?? this.seek(range);
    }

    protected override onReturn() {
        this.rallyTarget = undefined;
        this.rallyUntil = 0;
        this.clearSummons();
        super.onReturn();
    }

    public override healAfterRest(forceReset = false) {
        this.rallyTarget = undefined;
        this.rallyUntil = 0;
        this.clearSummons();
        super.healAfterRest(forceReset);
    }

    public override destroy(animate = true) {
        this.skill?.cancel();
        this.clearSummons();
        super.destroy(animate);
    }
}

export class WorkerAnt extends AntMob {
    private nextRally = 0;
    private nextPheromone = 0;

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.aggressive = false;
    }

    protected override get walkingSpeed() {
        return this.activeRallyTarget ? rules.workerant.chaseSpeed : ANTHILL_SPECIES.workerant.drift;
    }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount, source, actor);
        if (amount <= 0 || this.returning || !alive(this)) return;
        const tank = actor?.ownerTank;
        if (!tank || !alive(tank) || !this.zone.targets.includes(tank)) return;
        const tick = this.game.tick;
        const spec = rules.workerant;
        this.receiveRally(tank, tick + spec.chaseTicks);

        const from = this.positionData.values;
        if (tick >= this.nextRally) {
            this.nextRally = tick + spec.callCooldown;
            const callReach = this.reachFor(spec.callRange);
            const nearby = livingInCircle(
                this.game,
                from.x,
                from.y,
                callReach,
                unit => unit instanceof AntMob && unit !== this && !unit.isBoss && !unit.returning && !unit.isProjectile() && ANT_SPECIES.has(unit.kind)
            ) as AntMob[];
            for (let i = 0; i < nearby.length; i++) {
                const ally = nearby[i];
                const ap = ally.positionData.values;
                const limit = callReach + ally.sizeDelta;
                const dx = ap.x - from.x;
                const dy = ap.y - from.y;
                if (dx * dx + dy * dy > limit * limit) continue;
                if (!this.clearPath(from, ap) || !ally.visible(tank)) continue;
                ally.receiveRally(tank, tick + spec.chaseTicks);
            }
        }

        if (this.rarity >= catalog.mobMoves.epic && tick >= this.nextPheromone) {
            this.nextPheromone = tick + spec.pheromoneCooldown;
            const pheroReach = this.reachFor(spec.pheromoneRange);
            new Mark(this.zone, "circle:pheromone", at(this), pheroReach, 0, spec.pheromoneVisualTicks, this);
            const boostOpts = {
                amount: spec.pheromoneSpeed,
                durationSec: spec.pheromoneTicks / SERVER_TPS,
                sourceKey: "pheromone",
            };
            this.applyEffect("speed", boostOpts);
            const allies = livingInCircle(
                this.game,
                from.x,
                from.y,
                pheroReach,
                unit => unit instanceof AntMob && unit !== this && !unit.isBoss && !unit.returning && !unit.isProjectile() && ANT_SPECIES.has(unit.kind)
            ) as AntMob[];
            for (let i = 0; i < allies.length; i++) {
                const ally = allies[i];
                const ap = ally.positionData.values;
                const limit = pheroReach + ally.sizeDelta;
                const dx = ap.x - from.x;
                const dy = ap.y - from.y;
                if (dx * dx + dy * dy > limit * limit || !this.clearPath(from, ap)) continue;
                ally.applyEffect("speed", boostOpts);
            }
        }
    }

    public get alertedTank(): LivingEntity | undefined {
        return this.activeRallyTarget;
    }

    protected override act(tick: number) {
        const target = this.activeRallyTarget;
        if (target) {
            this.move((this.positionData.angle = this.aim(target)), rules.workerant.chaseSpeed);
            return;
        }
        this.wander(tick);
    }
}

export class SoldierAnt extends AntMob {
    private restUntil = 0;

    public override get isBusy() {
        return this.game.tick < this.restUntil || super.isBusy;
    }

    public override get hullAbsorption() {
        return this.game.tick < this.restUntil ? 0 : super.hullAbsorption;
    }

    protected override get tankContactDamage() {
        return this.game.tick < this.restUntil ? 0 : super.tankContactDamage;
    }

    protected override get walkingSpeed() {
        return rules.soldierant.chaseSpeed;
    }

    public showAction(action = "") {
        this.nameData.name = action ? `${this.label}:${action}` : this.label;
    }

    public restAfterPounce(ticks: number = rules.soldierant.rest) {
        this.restUntil = this.game.tick + ticks;
        this.nameData.name = `${this.label}:rest`;
        this.halt();
    }

    public override applyPhysics() {
        if (this.game.tick < this.restUntil) this.halt();
        super.applyPhysics();
    }

    protected override onReturn() {
        this.restUntil = 0;
        this.nameData.name = this.label;
        super.onReturn();
    }

    public override tick(tick: number) {
        if (this.restUntil && tick >= this.restUntil) {
            this.restUntil = 0;
            this.nameData.name = this.label;
        }
        super.tick(tick);
    }

    protected override act(tick: number) {
        if (tick < this.restUntil) return this.halt();
        const target = this.seekAnt(rules.soldierant.sight);
        if (!target) return this.wander(tick);
        if (this.moves && !this.held && tick >= this.retryAt) {
            const p = this.positionData.values;
            const q = target.positionData.values;
            const range = this.chargeRange(rules.soldierant.range);
            const dx = q.x - p.x;
            const dy = q.y - p.y;
            if (dx * dx + dy * dy <= range * range && this.moves.event(target)) return;
        }
        this.move((this.positionData.angle = this.aim(target)), rules.soldierant.chaseSpeed);
    }
}

export class AntEgg extends AntMob {
    private crack = 0;
    private stage: 0 | 1 | 2 = 0;
    private hatchLimit: number = rules.antegg.hatchTicks;
    private autoHatch = false;
    private childRarity: number = Math.max(0, this.rarity - 1);
    private broodCap: number = rules.antegg.maxHatched;
    private hatchCooldown = 0;
    private hatchRing?: Mark;

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.aggressive = false;
        if (this.rarity === 7) this.broodCap = rules.antegg.superCap;
    }

    /** Configures an egg laid by Ant Queen or Super Ant Egg (auto-cracks, no loot/XP/kill credit). */
    public configureBroodEgg(hatchTicks: number, childRarity: number, broodCap: number) {
        this.autoHatch = true;
        this.hatchLimit = hatchTicks;
        this.childRarity = childRarity;
        this.broodCap = broodCap;
        this.markSummoned();
    }

    private clearRing() {
        if (this.hatchRing?.hash) this.hatchRing.destroy(false);
        this.hatchRing = undefined;
    }

    private hasTankInTriggerRange(): boolean {
        const from = this.positionData.values;
        const range = this.reachFor(rules.antegg.triggerRange);
        const rSq = range * range;
        const targets = this.zone.targets;
        for (let i = 0; i < targets.length; i++) {
            const tank = targets[i];
            if (!alive(tank) || tank.isPhased()) continue;
            const q = tank.positionData.values;
            const dx = q.x - from.x;
            const dy = q.y - from.y;
            if (dx * dx + dy * dy <= rSq && this.visible(tank, range) && this.clearPath(from, q)) return true;
        }
        return false;
    }

    private countExistingHatched(): number {
        if (this.master) return countQueenBrood(this.master, this);
        if (this.rarity === 7) return countLivingFollowers(this);
        if (this.group) {
            let count = 0;
            const members = this.group.members;
            for (let i = 0; i < members.length; i++) {
                const m = members[i];
                if (m !== this && alive(m) && m.kind === "soldierant" && !m.countsAsKill()) count++;
            }
            return count;
        }
        const from = this.positionData.values;
        const nearby = livingInCircle(
            this.game,
            from.x,
            from.y,
            800,
            unit => unit instanceof SoldierAnt && !unit.countsAsKill()
        );
        return nearby.length;
    }

    private hatch() {
        this.clearRing();
        if (this.autoHatch && (!this.master || !alive(this.master))) {
            this.destroy(false);
            return;
        }
        const spec = rules.antegg;
        const desired = this.autoHatch ? 1 : this.rarity >= catalog.mobMoves.epic ? spec.epicCount : spec.count;
        const room = Math.max(0, this.broodCap - this.countExistingHatched());
        const toSpawn = Math.min(desired, room);
        const childSize = mobRadius("soldierant", this.childRarity);
        const away = this.physicsData.values.size + childSize + 8;
        const from = this.positionData.values;
        for (let i = 0; i < toSpawn; i++) {
            const spot =
                findOpenSpotAround(this.zone, this, childSize, away, 12, (i * Math.PI) / Math.max(1, toSpawn)) ??
                { x: from.x, y: from.y };
            const child = this.zone.spawnMob("soldierant", this.childRarity, spot.x, spot.y) as SoldierAnt;
            if (this.master && alive(this.master)) {
                this.master.adopt(child, false);
                child.markSummoned();
            } else if (this.rarity === 7) {
                this.adopt(child, false);
                child.markSummoned();
            } else {
                child.markSummoned();
                child.lasts(spec.hatchedLife);
                if (this.group) {
                    child.group = this.group;
                    this.group.members.push(child);
                }
            }
        }
        if (this.rarity === 7 && !this.autoHatch) {
            this.crack = 0;
            this.stage = 0;
            this.physicsData.width = 0;
            this.nameData.name = this.label;
            this.hatchCooldown = this.game.tick + spec.superCooldown;
        } else {
            this.destroy(false);
        }
    }

    protected override act(tick: number) {
        this.halt();
        if (this.jammed || tick < this.hatchCooldown) return;
        if (this.autoHatch && this.master && !alive(this.master)) {
            this.destroy(false);
            return;
        }
        if (!this.autoHatch && !this.hasTankInTriggerRange()) return;
        this.crack++;
        this.physicsData.width = Math.min(1, this.crack / this.hatchLimit);
        const warnAt = Math.max(1, this.hatchLimit - rules.antegg.warnFinalTicks);
        if (this.crack >= warnAt && this.stage < 2) {
            this.stage = 2;
            this.nameData.name = `${this.label}:hatch`;
            this.hatchRing = new Mark(
                this.zone,
                "ring:hatch",
                at(this),
                this.physicsData.values.size + 18,
                0,
                Math.max(1, this.hatchLimit - this.crack),
                this
            );
        } else if (this.stage === 0) {
            this.stage = 1;
            this.nameData.name = `${this.label}:crack`;
        }
        if (this.crack >= this.hatchLimit) this.hatch();
    }

    public override healAfterRest(forceReset = false) {
        this.clearRing();
        this.crack = 0;
        this.stage = 0;
        this.physicsData.width = 0;
        this.hatchCooldown = 0;
        this.nameData.name = this.label;
        super.healAfterRest(forceReset);
    }

    public override onPassiveDeath() {
        this.clearRing();
        // Breaking the egg early prevents hatching completely.
        super.onPassiveDeath();
    }

    public override destroy(animate = true) {
        this.clearRing();
        super.destroy(animate);
    }
}

export class AcidAnt extends AntMob {
    protected override get walkingSpeed() {
        return rules.acidant.speed;
    }

    public showAction(action = "") {
        this.nameData.name = action ? `${this.label}:${action}` : this.label;
    }

    protected override act(tick: number) {
        const target = this.seekAnt(catalog.aggression.range);
        if (!target) return this.wander(tick);
        const p = this.positionData.values;
        const q = target.positionData.values;
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const dSq = dx * dx + dy * dy;
        const near = this.reachFor(rules.acidant.near);
        const far = this.stopRange(rules.acidant.far);
        const angle = (this.positionData.angle = Math.atan2(dy, dx));
        if (dSq < near * near) this.move(angle + Math.PI, rules.acidant.speed);
        else if (dSq > far * far) this.move(angle, rules.acidant.speed);
        else this.strafe(tick, angle, rules.acidant.speed);
    }
}

export class Leafcutter extends AntMob {
    protected override get walkingSpeed() {
        return rules.leafcutter.chaseSpeed;
    }

    protected override act(tick: number) {
        const target = this.seekAnt(rules.leafcutter.sight);
        if (!target) return this.wander(tick);
        const angle = this.aim(target);
        this.turn(angle, rules.leafcutter.turn);
        this.move(angle, rules.leafcutter.chaseSpeed);
    }
}

export class NestHole extends AntMob {
    private triggeredMask = 0;

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.aggressive = false;
    }

    private spawnSoldiers(count: number, detached: boolean) {
        const spec = rules.nesthole;
        const childRarity = Math.max(0, this.rarity - 1);
        const childSize = mobRadius("soldierant", childRarity);
        const away = this.physicsData.values.size + childSize + 12;
        const live = detached ? 0 : countLivingFollowers(this, "soldierant");
        const room = Math.max(0, spec.maxSummons - live);
        const toSpawn = Math.min(count, room);
        if (toSpawn <= 0) return;
        if (!detached) {
            new Mark(this.zone, "ring:nest", at(this), this.physicsData.values.size + 42, 0, spec.pulseTicks, this);
        }
        const from = this.positionData.values;
        for (let i = 0; i < toSpawn; i++) {
            const spot =
                findOpenSpotAround(this.zone, this, childSize, away, 12, (i * 2 * Math.PI) / toSpawn) ??
                { x: from.x, y: from.y };
            const child = this.zone.spawnMob("soldierant", childRarity, spot.x, spot.y) as SoldierAnt;
            if (detached) {
                child.markSummoned();
                child.lasts(spec.deathLife);
                if (this.group) {
                    child.group = this.group;
                    this.group.members.push(child);
                }
            } else {
                this.adopt(child, false);
                child.markSummoned();
            }
        }
    }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount, source, actor);
        if (amount <= 0 || this.healthData.values.health <= 0.0001 || this.jammed) return;
        const spec = rules.nesthole;
        const ratio = this.healthData.values.health / this.healthData.values.maxHealth;
        const perWave = spec.releaseCount + (this.rarity >= catalog.mobMoves.epic ? spec.epicBonus : 0);
        for (let i = 0; i < spec.thresholds.length; i++) {
            if (!(this.triggeredMask & (1 << i)) && ratio <= spec.thresholds[i]) {
                this.triggeredMask |= 1 << i;
                this.spawnSoldiers(perWave, false);
            }
        }
    }

    public override onPassiveDeath() {
        const hadCombat = this.zone.players.size > 0 || this.zone.targets.length > 0;
        const spec = rules.nesthole;
        const finalCount = spec.deathCount + (this.rarity >= catalog.mobMoves.epic ? spec.epicBonus : 0);
        // Clear ongoing wave summons bound to this nest hole before awarding kill & releasing final death ant(s).
        super.onPassiveDeath();
        if (hadCombat && this.game.arena === this.zone) {
            this.spawnSoldiers(finalCount, true);
        }
    }

    public override healAfterRest(forceReset = false) {
        this.triggeredMask = 0;
        this.clearSummons();
        super.healAfterRest(forceReset);
    }

    protected override act() {
        this.halt();
    }
}

export class AntQueenMob extends Mob {
    public override destroy(animate = true) {
        this.skill?.cancel();
        this.brain?.reset();
        this.clearSummons();
        super.destroy(animate);
    }
}

export const ANTHILL_CLASSES: Partial<Record<Species, typeof Mob>> = {
    workerant: WorkerAnt,
    soldierant: SoldierAnt,
    antegg: AntEgg,
    acidant: AcidAnt,
    leafcutter: Leafcutter,
    nesthole: NestHole,
    antqueen: AntQueenMob,
};
