import { SERVER_TPS } from "../../../shared/src";
import { ANTHILL_MOVES as rules } from "../../../shared/src/catalog/anthillMobs";
import { EXPEDITION as catalog, mobRadius, type Species } from "../../../shared/src/catalog/expedition";
import { alongLine, livingInCircle } from "../coretank/abilities/area";
import { hasActiveDendroCores, triggerDendroCoresInCircle, triggerDendroCoresOnSegment } from "../coretank/elementCombat";
import type LivingEntity from "../Entity/Live";
import { fly as lob } from "../Entity/Tank/Projectile/lob";
import {
    ANT_SPECIES,
    AcidAnt,
    AntEgg,
    AntMob,
    AnthillAcidPool,
    SoldierAnt,
    WorkerAnt,
    countLivingFollowers,
    countQueenBrood,
    findOpenSpotAround,
} from "./AnthillMobs";
import { HiveResonance } from "./AntQueen";
import type { Fields } from "./Fields";
import { oneImpact } from "./FrozenMoves";
import { Mark } from "./Ground";
import type { Mob } from "./Mob";
import { Move, type Book } from "./MobMoves";
import { Dash, SuperSkill, alive, at, distance, offset, type Lane, type Point } from "./SuperSkills";

const superRules = rules.antSuper;
const rad = Math.PI / 180;
const turn = 2 * Math.PI;
const toward = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);

/** Soldier Ant pounce: warned dash for 14 ticks at 26 u/tick, double pounce at Epic+, then 35-tick rest. */
class Pounce extends Move {
    private warnTicks: number = this.mob.dodgeTicks(this.target, rules.soldierant.warn);
    public override get warn() { return this.warnTicks; }
    private left: number = this.epic ? rules.soldierant.epicCount : 1;
    private line!: Lane;
    private dash?: Dash;
    private legTicks = 0;
    private nextDue = Infinity;
    private hitWall = false;
    private didPounce = false;

    public override get moving() { return !!this.dash; }
    public override get charging() { return !!this.dash; }
    public override ready() { return !this.mob.held; }

    private lockLeg(target: LivingEntity, ticks: number) {
        const len = this.mob.chargeRange(rules.soldierant.pounceTicks * rules.soldierant.pounceSpeed) - this.mob.sizeDelta;
        const angle = (this.mob.positionData.angle = this.mob.aim(target));
        this.line = this.lane(this.origin, angle, len, 2 * this.mob.physicsData.values.size, ticks, "dash");
    }

    protected override begin() {
        (this.mob as SoldierAnt).showAction("pounce");
        this.lockLeg(this.target, this.warn);
    }

    protected override strike() {
        if (this.mob.held || this.line.length <= 0) return false;
        this.dash = new Dash(this.mob, this.zone, this.line);
        this.legTicks = 0;
        this.hitWall = false;
        this.didPounce = true;
        return true;
    }

    public override wall(x: number, y: number) {
        if (this.dash && x * Math.cos(this.line.angle) + y * Math.sin(this.line.angle) < 0) {
            this.hitWall = true;
        }
    }

    protected override run() {
        const { pounceTicks, pounceSpeed, hit, warn, sight } = rules.soldierant;
        if (this.dash) {
            const moving = this.dash.step(pounceSpeed, (tank, p) => this.hit(tank, hit, p));
            this.legTicks++;
            const maxTicks = Math.max(pounceTicks, Math.ceil(this.line.length / pounceSpeed));
            if (moving && this.legTicks <= maxTicks && !this.mob.held && !this.hitWall) return true;
            this.dash.stop();
            this.dash = undefined;
            if (--this.left <= 0 || this.mob.held) return false;
            const followRange = this.reachFor(sight);
            const prey =
                alive(this.target) &&
                this.zone.targets.includes(this.target) &&
                this.mob.visible(this.target, followRange) &&
                this.mob.clearPath(this.origin, at(this.target))
                    ? this.target
                    : this.mob.moveTarget(sight);
            if (!prey) return false;
            this.target = prey;
            const ticks = this.mob.dodgeTicks(prey, warn);
            this.lockLeg(prey, ticks);
            this.nextDue = this.now + ticks;
            return true;
        }
        if (this.mob.held) return false;
        if (this.now < this.nextDue) return true;
        if (this.line.length <= 0) return false;
        this.dash = new Dash(this.mob, this.zone, this.line);
        this.legTicks = 0;
        this.hitWall = false;
        return true;
    }

    protected override end(cut: boolean) {
        this.dash?.stop();
        this.dash = undefined;
        (this.mob as SoldierAnt).showAction();
        if (!cut || this.didPounce) (this.mob as SoldierAnt).restAfterPounce(rules.soldierant.rest);
    }
}

/** Acid Ant lob: 18-tick warn, 22-tick lobbed flight (3-glob fan at Epic+), leaves 75-tick acid puddle (+15% vuln). */
class AcidLob extends Move {
    protected override get elementMove() { return "acidant:acid"; }
    public override get warn() { return rules.acidant.warn; }
    private sites: Point[] = [];

    public override ready() {
        const spec = rules.acidant;
        const maxD = this.mob.attackRange(spec.maxLob);
        const d = Math.max(spec.minLob, Math.min(maxD, distance(this.origin, at(this.target))));
        const base = this.mob.aim(this.target);
        const offsets = this.epic ? [-spec.epicSpread, 0, spec.epicSpread] : [0];
        this.sites = [];
        for (let i = 0; i < offsets.length; i++) {
            const p = offset(this.origin, base + offsets[i], d);
            if (!this.blocked(p, 0, true) && this.mob.clearPath(this.origin, p)) this.sites.push(p);
        }
        return this.sites.length > 0;
    }

    protected override begin() {
        this.mob.positionData.angle = this.mob.aim(this.target);
        (this.mob as AcidAnt).showAction("spit");
        for (let i = 0; i < this.sites.length; i++) {
            this.circle(this.sites[i], rules.acidant.radius, this.warn, "drop");
        }
    }

    protected override run() {
        if (this.lost()) return true;
        const { flight, radius, hit, poolLasts, poolEvery, poolHit, vuln } = rules.acidant;
        const from = this.origin;
        const since = this.now;
        const r = this.size("shell");
        const struck = new WeakSet<LivingEntity>();
        for (let i = 0; i < this.sites.length; i++) {
            const p = this.sites[i];
            const air = this.mob.lobTicks(flight, rules.acidant.maxLob, distance(from, p));
            const shot = this.round("shell", from, toward(from, p), hit, air + 2, "acidglob", r);
            if (!shot) continue;
            shot.elementMove = "acidant:acid";
            shot.sweep(true);
            const mark = new Mark(this.zone, "circle:drop", p, radius, 0, air, this.mob);
            shot.onRoundEnd = () => {
                if (mark.hash) mark.destroy(false);
            };
            shot.orders = () => {
                const elapsed = this.zone.game.tick - since;
                shot.halt();
                lob(shot, from, p, Math.min(1, elapsed / air), r);
                if (!this.mob.clearPath(from, at(shot))) {
                    shot.destroy(false);
                    return;
                }
                if (elapsed >= air) {
                    if (mark.hash) mark.destroy(false);
                    if (!this.blocked(p, 0, true) && this.mob.clearPath(from, p)) {
                        const targets = this.zone.targets;
                        const dmg = shot.getShieldThreatBase();
                        for (let j = targets.length - 1; j >= 0; j--) {
                            const tank = targets[j];
                            if (!struck.has(tank) && alive(tank) && distance(p, at(tank)) <= radius) {
                                if (this.mob.blow(tank, dmg, p, 1, "acidant:acid")) struck.add(tank);
                            }
                        }
                        if (hasActiveDendroCores(this.zone.game)) {
                            triggerDendroCoresInCircle(this.zone.game, this.mob, p.x, p.y, radius, this.zone.game.tick, {
                                moveKind: "acidant:acid",
                            });
                        }
                        new AnthillAcidPool(this.zone, p, this.mob, radius, poolLasts, poolEvery, poolHit, vuln);
                    }
                    shot.destroy(false);
                }
            };
        }
        return false;
    }

    protected override end() {
        (this.mob as AcidAnt).showAction();
        this.sites = [];
    }
}

/** Leafcutter shield throw: 20-tick warn, throws leaf shield out 750 and back (unshielded while out), splits 4 leaves at Epic+. */
class ThrowLeaf extends Move {
    protected override get elementMove() { return "leafcutter:leaf"; }
    public override get warn() { return rules.leafcutter.warn; }
    private shard = this.rangedShot({
        speed: rules.leafcutter.shardSpeed,
        life: rules.leafcutter.shardLife,
        hit: rules.leafcutter.shardHit,
    });
    private path!: Lane;
    private thrown = false;
    private caught = false;
    private shardMarks: Mark[] = [];

    private get shieldWidth() {
        return Math.round(rules.leafcutter.width * catalog.shotSize[this.mob.rarity]);
    }

    public override ready() {
        return !this.mob.thrownShield && !this.mob.special?.shieldDown;
    }

    private clearShardMarks() {
        for (let i = 0; i < this.shardMarks.length; i++) {
            if (this.shardMarks[i].hash) this.shardMarks[i].destroy(false);
        }
        this.shardMarks = [];
    }

    protected override begin() {
        const w = this.shieldWidth;
        const length = this.mob.attackRange(rules.leafcutter.length);
        this.path = this.lane(this.origin, (this.mob.positionData.angle = this.mob.aim(this.target)), length, w);
    }

    private throwDisc(): boolean {
        const { hit, shardAngles, shardWarn } = rules.leafcutter;
        const speed = rules.leafcutter.speed * this.mob.shotSpeedScale;
        const { from, angle, length, width } = this.path;
        if (length <= 0) return false;
        const shield = this.round("shell", from, angle, hit, 2 * Math.ceil(length / speed) + 4, "leafshield", width / 2);
        if (!shield) return false;
        this.thrown = true;
        this.mob.thrownShield = shield;
        this.mob.nameData.name += ":unshielded";
        shield.orbiting = shield.hasCustomCollision = true;
        shield.damageReduction = 0;
        shield.elementMove = "leafcutter:leaf";
        shield.onRoundEnd = () => {
            this.mob.thrownShield = undefined;
            this.mob.nameData.name = this.mob.nameData.name.replace(/:unshielded$/, "");
            this.clearShardMarks();
        };

        let left = length;
        let back = false;
        let previewed = false;
        let struck = new WeakSet<LivingEntity>();
        const since = this.now;

        shield.orders = () => {
            if (!alive(this.mob)) return shield.destroy(false);
            if (this.zone.game.tick === since) return;
            const p = at(shield);
            const a = back ? angle + Math.PI : angle;
            const step = shield.reach(Math.min(speed, left), width / 2, p, a);
            const q = offset(p, a, step);
            shield.positionData.x = q.x;
            shield.positionData.y = q.y;
            shield.positionData.angle = a;

            const targets = this.zone.targets;
            for (let i = targets.length - 1; i >= 0; i--) {
                const tank = targets[i];
                if (struck.has(tank) || !alive(tank)) continue;
                const tp = tank.positionData.values;
                if (alongLine(p.x, p.y, q.x, q.y, tp.x, tp.y).away <= width / 2 && this.hit(tank, hit, p, "leafcutter:leaf")) {
                    struck.add(tank);
                }
            }
            if (step > 0 && hasActiveDendroCores(this.zone.game)) {
                triggerDendroCoresOnSegment(this.zone.game, this.mob, p.x, p.y, q.x, q.y, width / 2, this.zone.game.tick, {
                    moveKind: "leafcutter:leaf",
                });
            }

            left -= step;
            if (this.epic && back && !previewed && left <= shardWarn * speed) {
                previewed = true;
                const sr = this.size("shell");
                const range = this.shard.range;
                const ticks = Math.max(1, Math.ceil(left / speed));
                for (let i = 0; i < shardAngles.length; i++) {
                    const sa = angle + shardAngles[i] * rad;
                    const sf = this.edge(sa, sr);
                    const slen = this.mob.reach(range, sr, sf, sa);
                    if (slen > 0) this.shardMarks.push(new Mark(this.zone, `shot:${2 * sr}`, sf, slen, sa, ticks, this.mob));
                }
            }

            if (left > 1e-6 && step >= speed) return;
            if (!back && distance(from, q) > 0) {
                back = true;
                left = distance(from, q);
                struck = new WeakSet<LivingEntity>();
            } else {
                this.caught = left <= 1e-6 && back;
                shield.destroy(false);
            }
        };
        return true;
    }

    protected override run() {
        if (!this.thrown) {
            if (this.lost()) return true;
            return this.throwDisc();
        }
        if (this.mob.thrownShield) return true;
        if (this.epic && this.caught && alive(this.mob)) {
            const { shardAngles } = rules.leafcutter;
            const { speed, life, hit, range } = this.shard;
            const r = this.size("shell");
            const intercept = oneImpact();
            for (let i = 0; i < shardAngles.length; i++) {
                const a = this.path.angle + shardAngles[i] * rad;
                const shot = this.round("shell", this.edge(a, r), a, hit, life, "leafshard");
                if (shot) {
                    shot.elementMove = "leafcutter:shard";
                    shot.onHullHit = intercept;
                    this.fly(shot, a, speed, range);
                }
            }
        }
        return false;
    }

    protected override end() {
        this.clearShardMarks();
    }
}

/* =========================== Super Skills (7) =========================== */

/** Super Worker Ant: Pheromone Surge (信息素狂潮). Stays neutral until provoked or rallied. */
class ColonyRally extends SuperSkill {
    protected readonly spec = superRules.workerant;
    private lastFoe?: LivingEntity;
    private lastFoeTick = -Infinity;
    private warnTicks: number = superRules.workerant.warn;

    public override get warn() { return this.warnTicks; }

    public override damaged(tank: LivingEntity, amount: number) {
        super.damaged(tank, amount);
        this.lastFoe = tank;
        this.lastFoeTick = this.now;
    }

    public override reset() {
        this.lastFoe = undefined;
        this.lastFoeTick = -Infinity;
        super.reset();
    }

    protected override target() {
        const retal = this.reachFor(catalog.superSkills.retaliation);
        const rallied = (this.mob as WorkerAnt).alertedTank;
        if (rallied && alive(rallied) && this.zone.targets.includes(rallied)) {
            return this.mob.nearest(retal, [rallied]);
        }
        if (
            this.lastFoe &&
            alive(this.lastFoe) &&
            this.now - this.lastFoeTick <= catalog.superSkills.memory &&
            this.zone.targets.includes(this.lastFoe)
        ) {
            return this.mob.nearest(retal, [this.lastFoe]);
        }
        return undefined;
    }

    protected override ready() {
        const blastR = this.reachFor(this.spec.radius);
        let nearest = Infinity;
        const from = this.origin;
        const targets = this.zone.targets;
        for (let i = 0; i < targets.length; i++) {
            const d = distance(from, at(targets[i]));
            if (d < nearest) nearest = d;
        }
        this.warnTicks = Math.max(
            this.spec.warn,
            Number.isFinite(nearest) ? Math.floor((blastR - nearest) / catalog.mobMoves.dodgeSpeed) + 1 : this.spec.warn
        );
        return true;
    }

    protected begin() {
        this.circle(this.origin, this.reachFor(this.spec.radius), this.warn);
        this.mark("ring:pheromone", this.origin, this.reachFor(this.spec.boostRange), 0, this.warn);
    }

    protected override strike() {
        const { radius, hit, push, boostRange, boostSpeed, boostTicks, summonCount, summonLimit, summonSpread, attempts, down } = this.spec;
        const blastR = this.reachFor(radius);
        const from = this.origin;
        this.impact([from], blastR, hit, tank => {
            const a = this.mob.aim(tank);
            tank.applyExternalKnockback(push * Math.cos(a), push * Math.sin(a));
        });

        const pheroR = this.reachFor(boostRange);
        new Mark(this.zone, "circle:pheromone", from, pheroR, 0, rules.workerant.pheromoneVisualTicks, this.mob);
        const boostOpts = { amount: boostSpeed, durationSec: boostTicks / SERVER_TPS, sourceKey: "pheromone" };
        this.mob.applyEffect("speed", boostOpts);
        const allies = livingInCircle(
            this.zone.game,
            from.x,
            from.y,
            pheroR,
            unit => unit instanceof AntMob && unit !== this.mob && !unit.isBoss && !unit.isProjectile() && ANT_SPECIES.has(unit.kind)
        ) as AntMob[];
        for (let i = 0; i < allies.length; i++) {
            const ally = allies[i];
            const ap = ally.positionData.values;
            const limit = pheroR + ally.sizeDelta;
            const dx = ap.x - from.x;
            const dy = ap.y - from.y;
            if (dx * dx + dy * dy <= limit * limit && this.mob.clearPath(from, ap)) {
                ally.applyEffect("speed", boostOpts);
            }
        }

        const roomLeft = Math.max(0, summonLimit - countLivingFollowers(this.mob, "soldierant"));
        if (roomLeft > 0) {
            const childRarity = catalog.superSkills.rarity;
            const spots = this.places(from, this.reachFor(summonSpread), mobRadius("soldierant", childRarity), Math.min(summonCount, roomLeft), attempts);
            for (let i = 0; i < spots.length; i++) {
                const unit = this.summon("soldierant", spots[i], summonLimit, childRarity) as SoldierAnt | undefined;
                unit?.markSummoned();
            }
        }
        this.mob.stunned(down);
        return false;
    }
}

/** Super Soldier Ant: Mandible Blitz (锯颚连突). Three re-aimed dashes + warned mandible slam + 60-tick stagger. */
class MandibleBlitz extends SuperSkill {
    protected readonly spec = superRules.soldierant;
    private warnTicks: number = superRules.soldierant.warn;
    public override get warn() { return this.warnTicks; }
    private leg = 0;
    private line!: Lane;
    private dash?: Dash;
    private nextDue = Infinity;
    private clamping = false;
    private hitWall = false;

    public override get holds() { return this.active && !this.dash; }
    public override get replacesContact() { return !!this.dash; }

    protected override ready(target: LivingEntity) {
        if (this.mob.held || !this.mob.clearPath(this.origin, at(target))) return false;
        this.warnTicks = this.mob.dodgeTicks(target, this.spec.warn);
        return true;
    }

    private aimLeg(target: LivingEntity, ticks: number) {
        const angle = (this.mob.positionData.angle = this.mob.aim(target));
        const length = this.zone.isSpiral ? this.spec.length : this.mob.chargeRange(this.spec.length);
        this.line = this.lane(this.origin, angle, length, 2 * this.mob.physicsData.values.size, ticks, "dash");
    }

    protected begin(target: LivingEntity) {
        this.leg = 0;
        this.clamping = false;
        this.hitWall = false;
        this.nextDue = Infinity;
        (this.mob as SoldierAnt).showAction("pounce");
        this.aimLeg(target, this.warn);
    }

    protected override strike() {
        if (this.mob.held || this.line.length <= 0) return false;
        this.dash = new Dash(this.mob, this.zone, this.line);
        this.hitWall = false;
        return true;
    }

    public override wall(x: number, y: number) {
        if (this.dash && x * Math.cos(this.line.angle) + y * Math.sin(this.line.angle) < 0) {
            this.hitWall = true;
        }
    }

    protected override run() {
        const { count, speed, hit, warn, clampWarn, clampRadius, clampHit, down } = this.spec;
        if (this.clamping) {
            if (this.now < this.nextDue) return true;
            this.impact([this.origin], this.reachFor(clampRadius), clampHit);
            (this.mob as SoldierAnt).showAction();
            this.mob.stunned(down);
            return false;
        }
        if (this.dash) {
            const moving = this.dash.step(speed, (tank, p) => this.hit(tank, hit, p));
            if (moving && !this.mob.held && !this.hitWall) return true;
            this.dash.stop();
            this.dash = undefined;
            if (++this.leg < count && !this.mob.held) {
                const prey = this.target();
                if (prey && this.mob.clearPath(this.origin, at(prey))) {
                    const ticks = this.mob.dodgeTicks(prey, warn);
                    this.aimLeg(prey, ticks);
                    this.nextDue = this.now + ticks;
                    return true;
                }
            }
            const r = this.reachFor(clampRadius);
            let nearest = Infinity;
            const targets = this.zone.targets;
            for (let i = 0; i < targets.length; i++) {
                const d = distance(this.origin, at(targets[i]));
                if (d < nearest) nearest = d;
            }
            const cWarn = Math.max(clampWarn, Number.isFinite(nearest) ? Math.floor((r - nearest) / catalog.mobMoves.dodgeSpeed) + 1 : clampWarn);
            this.clamping = true;
            this.nextDue = this.now + cWarn;
            this.circle(this.origin, r, cWarn);
            return true;
        }
        if (this.mob.held) return false;
        if (this.now < this.nextDue) return true;
        if (this.line.length <= 0) return false;
        this.dash = new Dash(this.mob, this.zone, this.line);
        this.hitWall = false;
        return true;
    }

    protected override end(cut: boolean) {
        this.dash?.stop();
        this.dash = undefined;
        this.clamping = false;
        if (cut) (this.mob as SoldierAnt).showAction();
    }
}

/** Super Ant Egg: Brood Eruption (母卵爆裂). Warned blast + scatters up to 3 breakable Mythic brood eggs (cap 4). */
class BroodEruption extends SuperSkill {
    protected readonly spec = superRules.antegg;
    private lastFoe?: LivingEntity;
    private lastFoeTick = -Infinity;
    private warnTicks: number = superRules.antegg.warn;
    public override get warn() { return this.warnTicks; }

    public override damaged(tank: LivingEntity, amount: number) {
        super.damaged(tank, amount);
        this.lastFoe = tank;
        this.lastFoeTick = this.now;
    }

    public override reset() {
        this.lastFoe = undefined;
        this.lastFoeTick = -Infinity;
        super.reset();
    }

    protected override target() {
        const near = this.mob.nearest(this.reachFor(rules.antegg.triggerRange));
        if (near && alive(near)) return near;
        if (
            this.lastFoe &&
            alive(this.lastFoe) &&
            this.now - this.lastFoeTick <= catalog.superSkills.memory &&
            this.zone.targets.includes(this.lastFoe)
        ) {
            return this.mob.nearest(this.reachFor(catalog.superSkills.retaliation), [this.lastFoe]);
        }
        return undefined;
    }

    protected override ready() {
        const blastR = this.reachFor(this.spec.radius);
        let nearest = Infinity;
        const from = this.origin;
        const targets = this.zone.targets;
        for (let i = 0; i < targets.length; i++) {
            const d = distance(from, at(targets[i]));
            if (d < nearest) nearest = d;
        }
        this.warnTicks = Math.max(
            this.spec.warn,
            Number.isFinite(nearest) ? Math.floor((blastR - nearest) / catalog.mobMoves.dodgeSpeed) + 1 : this.spec.warn
        );
        return true;
    }

    protected begin() {
        this.circle(this.origin, this.reachFor(this.spec.radius), this.warn);
    }

    protected override strike() {
        const { radius, hit, push, eggCount, eggSpread, eggHatch, eggLimit, attempts } = this.spec;
        const from = this.origin;
        this.impact([from], this.reachFor(radius), hit, tank => {
            const a = this.mob.aim(tank);
            tank.applyExternalKnockback(push * Math.cos(a), push * Math.sin(a));
        });
        const roomLeft = Math.max(0, eggLimit - countQueenBrood(this.mob));
        if (roomLeft > 0) {
            const childRarity = catalog.superSkills.rarity;
            const eggR = mobRadius("antegg", childRarity);
            const spots = this.places(from, this.reachFor(eggSpread), eggR, Math.min(eggCount, roomLeft), attempts);
            for (let i = 0; i < spots.length; i++) {
                if (countQueenBrood(this.mob) >= eggLimit) break;
                const egg = this.zone.spawnMob("antegg", childRarity, spots[i].x, spots[i].y) as AntEgg;
                this.mob.adopt(egg, false);
                egg.configureBroodEgg(eggHatch, childRarity, eggLimit);
            }
        }
        return false;
    }
}

/** Super Acid Ant: Acid Deluge (酸液洪流). Two staggered 5-glob acid fans leaving 100-tick vulnerability puddles. */
class AcidDeluge extends SuperSkill {
    protected readonly spec = superRules.acidant;
    protected override get elementMove() { return "acidant:deluge"; }
    private waves: Point[][] = [];

    private planWave(waveIndex: number, target: LivingEntity) {
        const { count, spread, radius } = this.spec;
        const maxLob = this.zone.isSpiral ? this.reachFor(rules.acidant.maxLob) : this.skillLength(rules.acidant.maxLob);
        const d = Math.max(rules.acidant.minLob, Math.min(maxLob, distance(this.origin, at(target))));
        const base = this.mob.aim(target) + (waveIndex % 2 ? spread / 2 : 0);
        const sites: Point[] = [];
        for (let i = 0; i < count; i++) {
            const a = base + (i - (count - 1) / 2) * spread;
            const p = offset(this.origin, a, d);
            if (this.blocked(p, 0, true) || !this.mob.clearPath(this.origin, p)) continue;
            sites.push(p);
            this.circle(p, radius, this.warn, "drop");
        }
        this.waves[waveIndex] = sites;
    }

    private launchWave(sites: Point[]) {
        const { flight, radius, hit, poolLasts, poolEvery, poolHit, vuln } = this.spec;
        const from = this.origin;
        const since = this.now;
        const r = this.size("shell");
        const struck = new WeakSet<LivingEntity>();
        for (let i = 0; i < sites.length; i++) {
            const p = sites[i];
            const air = this.mob.lobTicks(flight, rules.acidant.maxLob, distance(from, p));
            const shot = this.body("shell", from, toward(from, p), hit, air + 2, r, "acidglob");
            if (!shot) continue;
            this.mob.setFree(shot);
            shot.elementMove = "acidant:deluge";
            shot.sweep(true);
            const mark = new Mark(this.zone, "circle:drop", p, radius, 0, air, this.mob);
            shot.onRoundEnd = () => {
                if (mark.hash) mark.destroy(false);
            };
            shot.orders = () => {
                const elapsed = this.zone.game.tick - since;
                shot.halt();
                lob(shot, from, p, Math.min(1, elapsed / air), r);
                if (!this.mob.clearPath(from, at(shot))) {
                    shot.destroy(false);
                    return;
                }
                if (elapsed >= air) {
                    if (mark.hash) mark.destroy(false);
                    if (!this.blocked(p, 0, true) && this.mob.clearPath(from, p)) {
                        const targets = this.zone.targets;
                        const dmg = shot.getShieldThreatBase();
                        for (let j = targets.length - 1; j >= 0; j--) {
                            const tank = targets[j];
                            if (!struck.has(tank) && alive(tank) && distance(p, at(tank)) <= radius) {
                                if (this.mob.blow(tank, dmg, p, 1, "acidant:deluge")) struck.add(tank);
                            }
                        }
                        if (hasActiveDendroCores(this.zone.game)) {
                            triggerDendroCoresInCircle(this.zone.game, this.mob, p.x, p.y, radius, this.zone.game.tick, {
                                moveKind: "acidant:deluge",
                            });
                        }
                        new AnthillAcidPool(this.zone, p, this.mob, radius, poolLasts, poolEvery, poolHit, vuln);
                    }
                    shot.destroy(false);
                }
            };
        }
    }

    protected override ready(target: LivingEntity) {
        return this.mob.clearPath(this.origin, at(target));
    }

    protected begin(target: LivingEntity) {
        this.waves = [];
        this.mob.positionData.angle = this.mob.aim(target);
        (this.mob as AcidAnt).showAction("spit");
        this.planWave(0, target);
    }

    protected override warning(left: number) {
        const elapsed = this.warn - left;
        if (elapsed === this.spec.waveGap && this.spec.waves > 1) {
            const prey = this.target();
            if (prey) this.planWave(1, prey);
        }
    }

    protected override strike() {
        return true;
    }

    protected override run(age: number) {
        const { waves, waveGap } = this.spec;
        if (age % waveGap === 0) {
            const idx = age / waveGap;
            if (idx < waves && this.waves[idx]?.length) this.launchWave(this.waves[idx]);
        }
        const previewAt = age + this.warn;
        if (previewAt > 0 && previewAt % waveGap === 0) {
            const idx = previewAt / waveGap;
            if (idx > 0 && idx < waves && !this.waves[idx]) {
                const prey = this.target();
                if (prey) this.planWave(idx, prey);
            }
        }
        return age < (waves - 1) * waveGap;
    }

    protected override end() {
        (this.mob as AcidAnt).showAction();
        this.waves = [];
    }
}

/** Super Leafcutter: Leaf Cyclone (旋叶风暴). Trident of 3 leaf shields out & back while unshielded, 8-way leaf burst, then 50-tick unshielded stagger. */
class LeafCyclone extends SuperSkill {
    protected readonly spec = superRules.leafcutter;
    protected override get elementMove() { return "leafcutter:leaf"; }
    private lanes3: Lane[] = [];
    private discs: Mob[] = [];
    private throwing = false;
    private downUntil = 0;

    public override get shieldDown() {
        return this.throwing || this.now < this.downUntil;
    }

    public override tick(tick: number) {
        if (this.downUntil && tick >= this.downUntil) this.downUntil = 0;
        return super.tick(tick);
    }

    public override reset() {
        this.throwing = false;
        this.downUntil = 0;
        super.reset();
    }

    private get discWidth() {
        return Math.round(rules.leafcutter.width * catalog.shotSize[this.mob.rarity]);
    }

    protected override ready(target: LivingEntity) {
        return !this.mob.thrownShield && this.mob.clearPath(this.origin, at(target));
    }

    protected begin(target: LivingEntity) {
        const { count, spread } = this.spec;
        const w = this.discWidth;
        const length = this.skillLength(this.spec.length);
        const heading = (this.mob.positionData.angle = this.mob.aim(target));
        this.lanes3 = [];
        for (let i = 0; i < count; i++) {
            const a = heading + (i - (count - 1) / 2) * spread * rad;
            const line = this.lane(this.origin, a, length, w);
            if (line.length > 0) this.lanes3.push(line);
        }
    }

    protected override strike() {
        const { hit } = this.spec;
        const speed = this.spec.speed * this.mob.shotSpeedScale;
        if (!this.lanes3.length) return false;
        this.throwing = true;
        this.mob.nameData.name += ":unshielded";
        this.discs = [];
        const struckOut = new WeakSet<LivingEntity>();
        const struckBack = new WeakSet<LivingEntity>();
        const since = this.now;

        for (let i = 0; i < this.lanes3.length; i++) {
            const { from, angle, length, width } = this.lanes3[i];
            const disc = this.body("shell", from, angle, hit, 2 * Math.ceil(length / speed) + 4, width / 2, "leafshield");
            if (!disc) continue;
            disc.elementMove = "leafcutter:leaf";
            disc.orbiting = disc.hasCustomCollision = true;
            disc.damageReduction = 0;
            this.discs.push(disc);

            let left = length;
            let back = false;
            disc.orders = () => {
                if (!alive(this.mob)) return disc.destroy(false);
                if (this.zone.game.tick === since) return;
                const p = at(disc);
                const a = back ? angle + Math.PI : angle;
                const step = disc.reach(Math.min(speed, left), width / 2, p, a);
                const q = offset(p, a, step);
                disc.positionData.x = q.x;
                disc.positionData.y = q.y;
                disc.positionData.angle = a;

                const hitSet = back ? struckBack : struckOut;
                const targets = this.zone.targets;
                for (let j = targets.length - 1; j >= 0; j--) {
                    const tank = targets[j];
                    if (hitSet.has(tank) || !alive(tank)) continue;
                    const tp = tank.positionData.values;
                    if (alongLine(p.x, p.y, q.x, q.y, tp.x, tp.y).away <= width / 2 && this.hit(tank, hit, p, "leafcutter:leaf")) {
                        hitSet.add(tank);
                    }
                }
                if (step > 0 && hasActiveDendroCores(this.zone.game)) {
                    triggerDendroCoresOnSegment(this.zone.game, this.mob, p.x, p.y, q.x, q.y, width / 2, this.zone.game.tick, {
                        moveKind: "leafcutter:leaf",
                    });
                }

                left -= step;
                if (left > 1e-6 && step >= speed) return;
                if (!back && distance(from, q) > 0) {
                    back = true;
                    left = distance(from, q);
                } else {
                    disc.destroy(false);
                }
            };
        }
        return this.discs.length > 0;
    }

    protected override run() {
        for (let i = 0; i < this.discs.length; i++) {
            if (alive(this.discs[i])) return true;
        }
        return false;
    }

    protected override end(cut: boolean) {
        const wasThrowing = this.throwing;
        this.throwing = false;
        this.mob.nameData.name = this.mob.nameData.name.replace(/:unshielded$/, "");
        for (let i = 0; i < this.discs.length; i++) {
            if (alive(this.discs[i])) this.discs[i].destroy(false);
        }
        this.discs = [];
        this.lanes3 = [];
        if (!cut && wasThrowing && alive(this.mob)) {
            const { shards, shardSpeed, shardLife, shardHit, down } = this.spec;
            const shard = this.skillShot(shardSpeed, shardLife);
            const r = this.size("shell");
            const base = this.mob.positionData.angle;
            const intercept = oneImpact();
            for (let i = 0; i < shards; i++) {
                const a = base + (i * turn) / shards;
                const shot = this.body("shell", this.edge(a, r), a, shardHit, shard.life, r, "leafshard");
                if (shot) {
                    this.mob.setFree(shot);
                    shot.elementMove = "leafcutter:shard";
                    shot.onHullHit = intercept;
                    this.fly(shot, a, shard.speed, shard.range);
                }
            }
            this.downUntil = this.now + down;
            this.mob.stunned(down);
        }
    }
}

/** Super Nest Hole: Subterranean Eruption (地底涌穴). Stays neutral until damaged; opens 3 warned fissure circles around target that blast and release Mythic soldier ants up to cap 6. */
class SubterraneanEruption extends SuperSkill {
    protected readonly spec = superRules.nesthole;
    protected override get elementMove() { return "nesthole:eruption"; }
    private lastFoe?: LivingEntity;
    private lastFoeTick = -Infinity;
    private sites: Point[] = [];

    public override damaged(tank: LivingEntity, amount: number) {
        super.damaged(tank, amount);
        this.lastFoe = tank;
        this.lastFoeTick = this.now;
    }

    public override reset() {
        this.lastFoe = undefined;
        this.lastFoeTick = -Infinity;
        super.reset();
    }

    protected override target() {
        if (
            this.lastFoe &&
            alive(this.lastFoe) &&
            this.now - this.lastFoeTick <= catalog.superSkills.memory &&
            this.zone.targets.includes(this.lastFoe)
        ) {
            return this.mob.nearest(this.retaliationRange, [this.lastFoe]);
        }
        return undefined;
    }

    protected override ready(target: LivingEntity) {
        return this.mob.clearPath(this.origin, at(target));
    }

    protected begin(target: LivingEntity) {
        const { count, spread, radius } = this.spec;
        const centre = at(target);
        const base = this.mob.aim(target) + Math.PI / 6;
        this.sites = [];
        for (let i = 0; i < count; i++) {
            const a = base + (i * turn) / count;
            const p = offset(centre, a, spread);
            if (this.blocked(p, 0, true) || !this.mob.clearPath(this.origin, p)) continue;
            this.sites.push(p);
            this.circle(p, radius);
        }
    }

    protected override strike() {
        const { radius, hit, push, maxSummons } = this.spec;
        const valid: Point[] = [];
        for (let i = 0; i < this.sites.length; i++) {
            const p = this.sites[i];
            if (this.mob.clearPath(this.origin, p)) valid.push(p);
        }
        if (valid.length) {
            this.impact(valid, radius, hit, tank => {
                const a = this.mob.aim(tank);
                tank.applyExternalKnockback(push * Math.cos(a), push * Math.sin(a));
            });
            const childRarity = catalog.superSkills.rarity;
            const childSize = mobRadius("soldierant", childRarity);
            for (let i = 0; i < valid.length; i++) {
                if (countLivingFollowers(this.mob, "soldierant") >= maxSummons) break;
                const p = valid[i];
                const spot = !this.blocked(p, childSize)
                    ? p
                    : findOpenSpotAround(this.zone, this.mob, childSize, this.mob.physicsData.values.size + childSize + 12);
                if (!spot) continue;
                const unit = this.zone.spawnMob("soldierant", childRarity, spot.x, spot.y) as SoldierAnt;
                this.mob.adopt(unit, false);
                unit.markSummoned();
            }
        }
        return false;
    }

    protected override end() {
        this.sites = [];
    }
}

export const anthillMoves: Partial<Record<Species, Book>> = {
    workerant: {},
    soldierant: { event: Pounce },
    antegg: {},
    acidant: { timed: [{ move: AcidLob, interval: rules.acidant.interval, range: rules.acidant.maxLob, ranged: true }] },
    leafcutter: { timed: [{ move: ThrowLeaf, interval: rules.leafcutter.interval, range: rules.leafcutter.range, ranged: true }] },
    nesthole: {},
};

export const anthillSkills: Partial<Record<Species, new (mob: Mob, zone: Fields) => SuperSkill>> = {
    workerant: ColonyRally,
    soldierant: MandibleBlitz,
    antegg: BroodEruption,
    acidant: AcidDeluge,
    leafcutter: LeafCyclone,
    nesthole: SubterraneanEruption,
    antqueen: HiveResonance,
};
