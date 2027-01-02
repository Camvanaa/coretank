import { BEAST_RADIUS, BLADE_SIZE } from "../../../../../shared/src/catalog/weapons";
import { EntityTags, PositionFlags } from "../../../Const/Enums";
import { shedOverlap, type HullTarget } from "../../../Physics/HullContact";
import { wallsBetween } from "../../../Physics/SolidWalls";
import { isShot, livingInCircle } from "../../../coretank/abilities/area";
import { computeSettledDamage } from "../../../coretank/damage";
import { AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ, isSeekerBlinded, isTargetTargetableByAutoAim } from "../../../coretank/vision";
import LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type Barrel from "../Barrel";
import type TankBody from "../TankBody";
import type { Origin } from "../../../coretank/program/types";
import Bullet from "./Bullet";
import Drone from "./Drone";
import { pitShot } from "./PitShots";

export class PitCompanions {
    private readonly slots: (Blade | Beast | null)[];
    private readonly due: number[];
    /** Fraction of a reload left for each place in the cage. */
    private readonly hatch: number[];
    private spread = 0;
    private readonly hits = new WeakMap<LivingEntity, number>();
    private readonly offset: number;
    private readonly count: number;

    constructor(private barrel: Barrel, private owner: TankBody, private type: "blade" | "beast") {
        const own = type === "blade" ? barrel.definition.bullet.blades!.count : barrel.definition.droneCount!;
        const kind = type === "blade" ? "orbitblades" : "beastcage";
        this.slots = Array(own).fill(null);
        this.due = Array(own).fill(0);
        this.hatch = Array(own).fill(0);
        const mounts = owner.loadout!.weapons.map(w => w.kind === kind);
        this.offset = own * mounts.slice(0, barrel.definition.weaponIndex).filter(Boolean).length;
        this.count = own * mounts.filter(Boolean).length;
    }

    public clear() {
        for (const unit of this.slots) if (unit?.hash) unit.destroy(false);
        this.slots.fill(null);
    }

    public tick(tick: number, enabled: boolean) {
        const { owner, barrel, slots } = this;
        if (!owner.hash || owner.deletionAnimation || owner.healthData.health <= 0) return this.clear();
        this.spread = Math.max(0, Math.min(8, this.spread + (enabled && owner.inputs.attemptingShot() ? 1 : -1)));
        for (const [i, unit] of slots.entries()) {
            if (!unit || unit.hash && !unit.deletionAnimation && unit.healthData.health > 0) continue;
            slots[i] = null;
            const lost = unit.lostAt ?? tick;
            if (this.type === "blade") this.due[i] = lost + barrel.definition.bullet.blades!.rest;
            else this.hatch[i] = 1 - (tick - lost) / barrel.currentReloadTime();
        }
        for (let i = 0; i < slots.length; i++) {
            let unit = slots[i];
            if (!unit && enabled) {
                if (this.type === "beast") {
                    if (this.hatch[i] > 1e-8) continue;
                    unit = new Beast(barrel, owner, owner.positionData.angle + barrel.definition.angle + i - (slots.length - 1) / 2);
                } else {
                    if (tick < this.due[i]) continue;
                    unit = new Blade(barrel, owner, this.hits);
                }
                slots[i] = unit;
                if (owner.talents) unit.applyTalents(owner.talents);
                owner.onWeaponFired();
                owner.talentShot();
                owner.game.arena.onWeaponProjectileFired?.(owner, unit.weaponIndex, unit.meterShotId);
            }
            if (unit instanceof Blade) {
                const { spin, inner, outer } = barrel.definition.bullet.blades!;
                const angle = tick * spin + 2 * Math.PI * (i + this.offset) / this.count;
                unit.place(angle, owner.physicsData.size * (inner + (outer - inner) * this.spread / 8), enabled);
            }
        }
        if (enabled && this.type === "beast") for (const i of slots.keys()) this.hatch[i] -= 1 / barrel.currentReloadTime();
    }
}

export class Blade extends Bullet {
    private active = false;
    public lostAt?: number;
    public override destroy(animate = true) {
        this.lostAt ??= this.game.tick;
        super.destroy(animate);
    }

    constructor(barrel: Barrel, private owner: TankBody, private hits: WeakMap<LivingEntity, number>) {
        super(barrel, owner, owner.definition, 0);
        pitShot(this, "blade");
        this.physicsData.values.size = barrel.definition.bullet.blades!.radius * BLADE_SIZE[this.rarity];
        this.physicsData.values.absorbtionFactor = this.physicsData.values.pushFactor = 0;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.hasCustomCollision = true;
        this.lifeLength = Infinity;
        this.baseAccel = this.baseSpeed = 0;
    }

    public place(a: number, distance: number, enabled: boolean) {
        const { x, y } = this.owner.positionData.values;
        const dx = Math.cos(a) * distance, dy = Math.sin(a) * distance;
        const free = this.game.arena.domeGrid?.freeWay(x, y, x + dx, y + dy, this.physicsData.size) ?? 1;
        this.positionData.x = x + dx * free;
        this.positionData.y = y + dy * free;
        this.positionData.angle = a + Math.PI / 2;
        this.active = enabled && free === 1 && !wallsBetween(this.game, x, y, this.positionData.x, this.positionData.y);
    }

    public override get cutsRounds(): boolean { return true; }

    public override shouldCollideWith(other: ObjectEntity) {
        const { x, y } = this.owner.positionData.values;
        return this.active && this.owner.canFireWeapons() && !this.owner.deletionAnimation &&
            !wallsBetween(this.game, x, y, other.positionData.x, other.positionData.y);
    }

    public override tryCustomImpact(other: LivingEntity) {
        if (other.isShield() || isShot(other)) return false;
        if ((this.hits.get(other) ?? 0) <= this.game.tick) {
            this.hits.set(other, this.game.tick + this.barrelEntity.definition.bullet.blades!.every);
            this.strike(other);
        }
        return true;
    }
}

/**
 * What hatches from an egg in florr, at 25 ticks a second: `follow` and `leash` are distances to the tank, `sight` one to
 * the beast. `answer` is how fast its run turns to where it wants to go, `drag` what a tick leaves of a knock. Its body
 * has `hide` times the health from which its bite is worked out. With `push` an ordinary mob gives way like a beast of its
 * size, and with `slide` a knock carries it as far: its own fades more slowly.
 */
const beast = {
    look: 5, stroll: 5, pulse: 75,
    answer: .33, drag: .7253, pause: 8, push: 10 / 3, slide: .36,
};

/** A body of its own: it strolls near the tank, runs at its prey and is hurt by it. Its place in the cage stays taken until it dies. */
export class Beast extends Drone {
    private readonly rules = this.barrelEntity.definition.bullet.beast!;
    public lostAt?: number;
    public override destroy(animate = true) {
        this.lostAt ??= this.game.tick;
        super.destroy(animate);
    }
    private prey?: LivingEntity;
    private readonly bites = new WeakMap<LivingEntity, number>();
    private readonly touching: LivingEntity[] = [];
    private readonly run = { x: 0, y: 0 };
    private readonly knock = { x: 0, y: 0 };
    private readonly strength: number;
    private pulse = Math.floor(Math.random() * beast.pulse);
    private heading = 0;

    constructor(barrel: Barrel, private owner: TankBody, out: number, origin?: Origin) {
        super(barrel, owner, owner.definition, 0, origin);
        pitShot(this, "beast");
        this.ai.enabled = false;
        this.physicsData.values.sides = 1;
        this.physicsData.values.size = BEAST_RADIUS[this.rarity];
        this.physicsData.values.pushFactor = 0;
        this.hasCustomCollision = true;
        this.baseAccel = this.baseSpeed = 0;
        this.strength = this.healthData.values.maxHealth;
        this.healthData.values.health = this.healthData.values.maxHealth = this.rules.hide * this.strength;
        const x = Math.cos(out), y = Math.sin(out);
        if (!origin) {
            this.positionData.values.x = owner.positionData.x + x;
            this.positionData.values.y = owner.positionData.y + y;
        }
        this.positionData.values.angle = this.heading = out;
        this.knock = { x: this.rules.speed * x, y: this.rules.speed * y };
    }

    public override stopsAtWater() { return true; }
    public override shouldCollideWith(other: ObjectEntity) {
        if (!other.healthData || other instanceof Beast && other.owner === this.owner) return true;
        return !this.resting && !this.owner.deletionAnimation;
    }

    /** Beasts and mobs are solid to it, tanks are not. */
    protected override receiveKnockback(other: ObjectEntity) {
        if (other instanceof Beast) {
            if (this.id < other.id) this.touching.push(other);
        } else if (other.isDummy() || other.entityTags & EntityTags.isMob && !other.isProjectile()) {
            if (other.physicsData.values.pushFactor && !other.isPhased()) this.touching.push(other as HullTarget);
        } else if (!(other.entityTags & EntityTags.isTank)) super.receiveKnockback(other);
    }

    public override applyPhysics() {
        for (const other of this.touching) this.bump(other);
        this.touching.length = 0;
        super.applyPhysics();
    }

    /** Weighs as the square of its radius. A closing pair bounces apart. */
    private bump(other: LivingEntity) {
        const mate = other instanceof Beast ? other : undefined;
        const share = other.physicsData.values.size ** 2, rest = this.physicsData.values.size ** 2 * (mate ? 1 : beast.push * (other as HullTarget).hullAbsorption);
        const v = this.velocity, w = other.velocity, normal = shedOverlap(this, other, share, rest);
        if (!normal) return;
        const { nx, ny } = normal, closing = (v.x - w.x) * nx + (v.y - w.y) * ny;
        if (closing <= 0) return;
        const force = 2 * beast.drag * closing / (share + rest);
        this.recoil(-nx * force * share, -ny * force * share);
        if (mate) mate.recoil(nx * force * rest, ny * force * rest);
        else if (rest) other.drag(beast.slide * nx * force * rest, beast.slide * ny * force * rest);
    }

    private recoil(x: number, y: number) {
        this.velocity.add({ x, y });
        this.knock.x += x;
        this.knock.y += y;
    }

    public override cancelInwardVelocity(nx: number, ny: number, elasticity = 0): void {
        super.cancelInwardVelocity(nx, ny, elasticity);
        const inward = Math.min(0, this.knock.x * nx + this.knock.y * ny);
        if (inward < 0) {
            this.knock.x -= inward * nx;
            this.knock.y -= inward * ny;
        }
    }

    public override tryCustomImpact(other: LivingEntity) {
        if (other.isShield() || isShot(other)) return false;
        this.bite(other);
        if (other instanceof Beast) other.bite(this);
        return true;
    }

    /** A bite carries what has built up since the last one on this unit: one full strike in `bite` ticks, however often they touch. */
    private bite(other: LivingEntity) {
        const { tick } = this.game, built = Math.min(this.rules.bite / 2, tick - (this.bites.get(other) ?? -Infinity));
        const { x, y } = this.positionData.values, { health } = this.healthData.values;
        if (built < beast.pause || health <= 0 || wallsBetween(this.game, x, y, other.positionData.x, other.positionData.y)) return;
        this.bites.set(other, tick);
        this.strike(other, built / this.rules.bite, this.strength);
        if (!(other instanceof Beast)) this.suffer(other);
    }

    /** What the touch of its prey does to it. Another beast bites back by itself. */
    private suffer(prey: LivingEntity) {
        const source = (prey.resolveCombatOwnerLiving() ?? prey)._effects?.summary;
        const { finalDamage, preMitigationDamage } = computeSettledDamage({
            rawDamage: prey.getCollisionDamageAgainst(this) * prey.damageFactor(this) * this.damageReduction,
            attackerPhased: source?.isPhased,
            attackerDamageBoost: source?.damageBoost ?? 0, attackerSuppression: source?.suppression ?? 0,
            targetVulnerability: 0, targetDefensePoints: this.getEffectiveDefensePoints(), targetForcefieldReduction: 0,
        });
        if (finalDamage > 0) this.receiveDamage(prey, finalDamage, { preMitigationDamage });
    }

    private hunts(unit: LivingEntity) {
        const { owner } = this, { x, y } = this.positionData.values, { x: px, y: py } = unit.positionData.values, home = owner.positionData.values;
        return !!unit.hash && !unit.deletionAnimation && unit.healthData.values.health > 0 && !unit.isPhased() && unit.damageReduction > 0 &&
            unit.relationsData.values.team !== owner.relationsData.values.team && Math.hypot(px - home.x, py - home.y) <= this.rules.leash &&
            isTargetTargetableByAutoAim(unit, x, y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ) && !wallsBetween(this.game, x, y, px, py);
    }

    /** Marked prey come first, then mobs before tanks, then the nearest. */
    private seek() {
        const { x, y } = this.positionData.values;
        const anthill = LivingEntity.anthillHooks, tick = this.game.tick;
        const markedOwner = Boolean(anthill && anthill.hasMarks(this.owner, tick));
        let best = Infinity, prey: LivingEntity | undefined;
        for (const unit of livingInCircle(this.game, x, y, this.rules.sight, u => !u.isProjectile() && !u.isShield())) {
            const d = Math.hypot(unit.positionData.values.x - x, unit.positionData.values.y - y) +
                (markedOwner && anthill!.isMarkedBy(this.owner, unit, tick) ? -1e5 : 0) +
                (unit.isDummy() ? 2e4 : unit.entityTags & EntityTags.isTank ? 1e4 : 0);
            if (d < best && this.hunts(unit)) { best = d; prey = unit; }
        }
        return prey;
    }

    public override tick(tick: number) {
        this.tickMixin(tick);
        if (!this.hash || this.deletionAnimation) return;
        const { owner, run, knock } = this;
        if (!owner.hash || !this.barrelEntity.hash || owner.deletionAnimation) return this.destroy(false);
        if (this.resting) {
            this.prey = undefined;
            run.x = run.y = knock.x = knock.y = 0;
            return this.setVelocity(0, 0);
        }
        const pos = this.positionData.values, home = owner.positionData.values, away = Math.hypot(home.x - pos.x, home.y - pos.y);
        const { leash, follow, speed: chase, back } = this.rules;
        const jammed = this.jammed, angle = this.positionData.angle;
        if (this.prey && (jammed || away > leash || !this.hunts(this.prey))) this.prey = undefined;
        const markedSwitch = Boolean(this.prey && LivingEntity.anthillHooks?.hasMarks(owner, tick) && !LivingEntity.anthillHooks.isMarkedBy(owner, this.prey, tick));
        if (!jammed && (!this.prey || this.prey.isDummy() || markedSwitch) && away <= leash && (tick + this.id) % beast.look === 0 && !isSeekerBlinded(owner)) this.prey = this.seek();
        const to = this.prey?.positionData.values ?? (away > follow ? home : undefined);
        let speed: number;
        if (to) {
            this.heading = Math.atan2(to.y - pos.y, to.x - pos.x);
            speed = this.prey ? Math.min(chase, Math.hypot(to.x - pos.x, to.y - pos.y)) :
                Math.min(away > leash ? back : chase, away - follow);
        } else {
            // A stroll swells and fades, each time in another direction
            this.pulse = (this.pulse + 1) % beast.pulse;
            if (!this.pulse) this.heading = Math.random() * 2 * Math.PI;
            speed = beast.stroll * (.5 + .5 * Math.cos(2 * Math.PI * this.pulse / beast.pulse)) ** 2;
        }
        run.x += (speed * Math.cos(this.heading) - run.x) * beast.answer;
        run.y += (speed * Math.sin(this.heading) - run.y) * beast.answer;
        knock.x *= beast.drag;
        knock.y *= beast.drag;
        if (this.prey || run.x ** 2 + run.y ** 2 > .01) this.positionData.angle = this.prey ? this.heading : Math.atan2(run.y, run.x);
        if (jammed) this.dampTurn(angle);
        this.velocity.set({ x: run.x + knock.x, y: run.y + knock.y });
    }
}
