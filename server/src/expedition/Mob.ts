import { EXPEDITION as catalog, type BossKind, type Species, type Trait } from "../../../shared/src/catalog/expedition";
import type { EffectId } from "../../../shared/src";
import type { ApplyEffectOptions, ApplyEffectResult } from "../coretank/effects";
import type { CombatActorRef } from "../coretank/damage";
import { NameGroup } from "../Native/FieldGroups";
import LivingEntity, { type ReceiveDamageOptions } from "../Entity/Live";
import { Color, NameFlags } from "../Const/Enums";
import type { Fields } from "./Fields";
import { WEAPON_BY_ID, type WeaponId } from "../../../shared/src/catalog/weapons";

const colors: Partial<Record<Species, Color>> = {
    fallenTank: Color.Fallen, fallenOverlord: Color.Fallen, fallenBooster: Color.Fallen,
    alphaPentagon: Color.EnemyPentagon, mirror: Color.Neutral, wraith: Color.Fallen,
    sentry: Color.Fallen, rogueTank: Color.Fallen, shieldBearer: Color.EnemyPentagon, defender: Color.EnemyTriangle,
    rocketNest: Color.Fallen, carrier: Color.Fallen, mine: Color.EnemyTriangle, shell: Color.EnemyTriangle,
    square: Color.EnemySquare, triangle: Color.EnemyTriangle, pentagon: Color.EnemyPentagon, hive: Color.EnemySquare,
    summoner: Color.EnemySquare, cube: Color.EnemySquare, ward: Color.EnemySquare, sandWyrm: Color.EnemyPentagon,
    frostCrystal: Color.TeamBlue, venomStar: Color.TeamGreen, venomShot: Color.TeamGreen,
};

export class Mob extends LivingEntity {
    public nameData: NameGroup = new NameGroup(this);
    public readonly hits = new Map<LivingEntity, { damage: number; tick: number }>();
    private readonly hardness: number;
    private charge = -Infinity;
    private direction = 0;
    private readonly label = `mob:${this.kind}:${this.rarity}`;
    public readonly isBoss = this.kind in catalog.bosses;
    private nextAttack = 0;
    private lastPhase = 0;
    private readonly summons = new Set<Mob>();
    private master?: Mob;
    private expires = Infinity;
    private straight = false;
    private previousPart?: Mob;
    private iceUntil = 0;
    private shieldRaised = false;
    private weapon?: WeaponId;
    private sweepStart = -Infinity;
    private recall = Infinity;
    private fallen?: typeof catalog.citadel.variants[number];
    private leg = 0;

    get phase() {
        const percent = this.healthData.health * 100 / this.healthData.maxHealth;
        if (!this.isBoss) return 0;
        const thresholds = this.rarity === 7 ? catalog.citadel.superThresholds : catalog.bosses[this.kind as BossKind].thresholds;
        return 1 + thresholds.filter(n => percent <= n).length;
    }

    constructor(private zone: Fields, public kind: Species, public rarity: number,
                private homeX: number, private homeY: number,
                private traits: readonly Trait[] = catalog.species[kind].traits) {
        super(zone.game);
        const spec = catalog.species[kind];
        this.relationsData.values.team = zone;
        this.nameData.values.name = this.label;
        this.nameData.values.flags = NameFlags.hiddenName;
        this.physicsData.values.size = spec.radius * catalog.size[rarity];
        this.physicsData.values.sides = spec.sides;
        this.physicsData.values.absorbtionFactor = traits.includes("heavy") ? .01 : .3;
        this.styleData.values.color = colors[kind] ?? Color.EnemyCrasher;
        this.healthData.values.health = this.healthData.values.maxHealth = spec.hp * catalog.hp[rarity];
        this.damagePerTick = spec.damage * catalog.damage[rarity];
        this.hardness = catalog.hardness[rarity] * (traits.includes("extraHard") ? catalog.extraHardMultiplier : Number(traits.includes("hard")));
        this.positionData.values.x = homeX;
        this.positionData.values.y = homeY;
        this.positionData.values.angle = zone.random() * Math.PI * 2;
        const [min,max] = catalog.spawn.spin;
        this.spin = (min + zone.random()*(max-min)) * (zone.random() < .5 ? -1 : 1);
        if (kind === "wraith") this.revealRange = catalog.citadel.reveal;
        if (kind === "fallenTank") {
            const variants = catalog.citadel.variants;
            this.fallen = variants[Math.floor(zone.random() * variants.length)];
            this.nameData.values.name = `${this.label}:${this.fallen}`;
            if (this.fallen === "spike") this.damagePerTick *= 2;
        }
        if (kind === "rogueTank") {
            const choices = catalog.ruins.weapons;
            this.weapon = choices[Math.floor(zone.random() * choices.length)];
            this.nameData.values.name = `${this.label}:${this.weapon}`;
        }
    }

    public override countsAsKill() { return !this.master; }
    public override getAutoAimPriority() { return 1; }
    public override isTankLikeTarget() { return true; }

    public override applyEffect(effectId: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        if (effectId === "freeze" && this.traits.includes("immuneFreeze") || effectId === "poison" && this.traits.includes("immunePoison")) {
            return { applied: false, effectId, reason: "immune" };
        }
        return super.applyEffect(effectId, options);
    }

    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        if (this.kind === "mirror" && source && options?.isWeapon && !options.isPoison && !options.isReflected &&
            (!source.isProjectileFlag || source.reflectsOffMirror) && Math.cos(this.aim(source)-this.positionData.angle) > 0) {
            const shooter = source.resolveCombatOwnerLiving();
            if (shooter && shooter.damageReduction > 0) shooter.receiveDamage(this, amount * catalog.citadel.reflect, {isReflected:true});
        }
        if (this.kind === "shieldBearer" && source && options?.isWeapon && !options.isPoison &&
            Math.cos(this.aim(source) - this.positionData.angle) >= Math.cos(catalog.ruins.halfArc)) return;
        if (this.kind === "defender" && !this.exposed) amount *= 1 - catalog.defender.reduction;
        if (this.kind === "summoner") {
            if (this.shieldRaised) {
                for (const ward of this.summons) if (ward.kind === "ward" && ward.healthData.health > 0) return;
            } else {
                const threshold = this.healthData.maxHealth * catalog.bosses.summoner.thresholds[0] / 100;
                if (this.healthData.health - amount <= threshold) {
                    amount = this.healthData.health - threshold;
                    this.shieldRaised = true;
                    const n = catalog.summoner.shieldCount;
                    for (let i = 0; i < n; ++i) this.summon(i*2*Math.PI/n, false, "ward").expires = Infinity;
                }
            }
        }
        if (!options?.isPoison && this.hardness) {
            const drill = options?.isWeapon ? source?.resolveCombatOwnerLiving()?.talents?.drill : null;
            amount -= this.hardness * (1 - (drill?.hardness ?? 0) / 100);
        }
        if (amount > 0) super.receiveDamage(source, amount, options);
    }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        const tank = actor?.ownerTank;
        if (!tank || !tank.hash || amount <= 0) return;
        const tick = this.game.tick;
        if (this.kind === "frostCrystal" && tick >= this.nextAttack) {
            this.nextAttack = tick + catalog.ice.cooldown;
            this.iceUntil = tick + catalog.ice.duration;
            this.nameData.name = this.label + ":ice";
            for (const player of this.zone.players.values()) {
                if (Math.hypot(player.positionData.x-this.positionData.x, player.positionData.y-this.positionData.y) <= catalog.ice.radius) {
                    player.applyEffect("slow", {amount: catalog.ice.slow, durationSec:catalog.ice.duration/25, sourceActor:this.toCombatActorRef()});
                }
            }
        }
        const hit = this.hits.get(tank);
        this.hits.set(tank, { damage: amount + (hit && tick - hit.tick < 1500 ? hit.damage : 0), tick });
        if (this.traits.includes("charge") && tick - this.charge >= catalog.charge.cooldown) {
            this.warn(tick, this.aim(tank));
        }
    }

    private aim(target: LivingEntity) {
        return Math.atan2(target.positionData.y - this.positionData.y, target.positionData.x - this.positionData.x);
    }

    private nearest(range: number) {
        let best: LivingEntity | undefined, distance = range * range;
        const {x,y} = this.positionData.values;
        for (const tank of this.zone.players.values()) {
            const pos = tank.positionData.values;
            const dx = pos.x - x;
            if (Math.abs(dx) > range) continue;
            const d = dx*dx + (pos.y-y)**2;
            if (d < distance) { best = tank; distance = d; }
        }
        return best;
    }

    private move(angle: number, speed: number) {
        this.velocity.x = speed * Math.cos(angle);
        this.velocity.y = speed * Math.sin(angle);
    }

    private warn(tick: number, angle: number) {
        this.charge = tick;
        this.positionData.angle = this.direction = angle;
        this.nameData.name = this.label + ":charge";
    }

    private summon(angle: number, straight = false, kind: Species = "drone") {
        const radius = this.physicsData.size + 45;
        const drone = this.zone.spawnMob(kind, this.rarity, this.positionData.x + radius * Math.cos(angle), this.positionData.y + radius * Math.sin(angle));
        drone.master = this;
        drone.expires = this.game.tick + catalog.swarm.lifetime;
        drone.straight = straight;
        drone.direction = drone.positionData.angle = angle;
        this.summons.add(drone);
        return drone;
    }

    private clearSummons() {
        for (const mob of this.summons) if (mob.hash) mob.destroy(false);
        this.summons.clear();
    }

    public growTail(points?: {x:number; y:number}[]) {
        const {min, max} = catalog.wyrm;
        const length = points ? points.length+1 : min + Math.floor(this.zone.random() * (max-min+1));
        let previous: Mob = this;
        for (let i = 1; i < length; ++i) {
            const part = this.summon(0, false, "sandWyrm");
            part.expires = this.expires;
            part.positionData.x = points?.[i-1].x ?? this.positionData.x + 2.2 * this.physicsData.size * i;
            part.positionData.y = points?.[i-1].y ?? this.positionData.y;
            part.previousPart = previous;
            previous = part;
        }
    }

    public override onCollisionHit(victim: LivingEntity) {
        if (this.kind === "venomShot" && victim.isTankLikeTarget()) {
            victim.applyEffect("poison", {amount:catalog.venom.poison * catalog.damage[this.rarity], durationSec:3, sourceActor:this.toCombatActorRef()});
        }
    }

    private wastes(tick: number) {
        if (this.kind === "ward" && this.master) {
            const angle = this.direction + tick*.025;
            this.positionData.x = this.master.positionData.x + Math.cos(angle)*catalog.summoner.radius;
            this.positionData.y = this.master.positionData.y + Math.sin(angle)*catalog.summoner.radius;
            return true;
        }
        if (this.kind === "venomShot") {
            this.move(this.direction, catalog.venom.speed);
            return true;
        }
        if (this.kind === "frostCrystal" && tick === this.iceUntil) this.nameData.name = this.label;
        if (this.kind === "venomStar" && tick >= this.nextAttack) {
            const target = this.nearest(catalog.swarm.range);
            if (target) {
                const { count, interval, life } = catalog.venom;
                if (!this.nextAttack) this.direction = this.aim(target);
                this.nextAttack = tick + interval;
                this.positionData.angle = this.direction;
                for (let i = 0; i < count; ++i) {
                    const shot = this.summon(this.direction+i*2*Math.PI/count, true, "venomShot");
                    shot.isProjectileFlag = true;
                    shot.expires = tick + life;
                }
                this.direction += Math.PI/count;
            }
        }
        if (this.kind === "sandWyrm" && this.previousPart) {
            while (this.previousPart && !this.previousPart.hash) this.previousPart = this.previousPart.previousPart;
            const head = this.previousPart ?? this.master!;
            const gap = Math.hypot(head.positionData.x-this.positionData.x, head.positionData.y-this.positionData.y);
            this.move(this.aim(head), Math.min(catalog.wyrm.speed*1.5, Math.max(0,gap-2*this.physicsData.size)));
            return true;
        }
        return false;
    }

    public resetBoss() {
        this.sweepStart = -Infinity;
        this.healthData.health = this.healthData.maxHealth;
        this.hits.clear();
        this.clearSummons();
        this.positionData.x = this.homeX;
        this.positionData.y = this.homeY;
        this.velocity.x = this.velocity.y = 0;
        this.charge = -Infinity;
        this.lastPhase = 0;
        this.shieldRaised = false;
        this.leg = 0;
        this.nameData.name = this.label;
    }

    private fight(tick: number, target: LivingEntity) {
        const phase = this.phase, angle = this.aim(target);
        if (this.lastPhase !== phase) {
            this.lastPhase = phase;
            this.nextAttack = tick;
        }
        if (tick < this.nextAttack) return;
        if (this.kind === "fallenOverlord") {
            const {wave, interval, recall} = catalog.citadel;
            const count = wave * phase;
            for (let i = 0; i < count; i++) this.summon(angle + i*2*Math.PI/count, phase === 4).recall = tick + recall;
            this.nextAttack = tick + interval;
            return;
        }
        if (this.kind === "fallenBooster") {
            const {dashGap, dashRest, turn} = catalog.citadel;
            this.warn(tick, angle + (this.leg % 2 ? turn : -turn));
            this.nextAttack = tick + dashGap;
            if (++this.leg >= phase + 1) { this.leg = 0; this.nextAttack += dashRest; }
            return;
        }
        if (this.kind === "defender") {
            const {warning,sweep,exposure,traps} = catalog.defender;
            this.sweepStart = tick;
            this.nextAttack = tick + warning + sweep + exposure;
            this.positionData.angle = this.direction = angle;
            this.nameData.name = this.label + ":sector";
            const count = traps * phase;
            for (let i = 0; i < count; ++i) this.shot(angle + 2*Math.PI*i/count, "mine");
            return;
        }
        if (this.kind === "summoner") {
            this.nextAttack = tick + catalog.summoner.interval;
            if (phase === 3) this.summon(angle, false, "sandWyrm").growTail();
            else for (let i = 0; i < catalog.summoner.swarm; ++i) this.summon(i*Math.PI*2/catalog.summoner.swarm, false, "cube");
            return;
        }
        this.nextAttack = tick + catalog.guardian.interval;
        if (phase === 1) {
            for (const offset of [-.8,0,.8]) this.summon(angle + offset);
        } else if (phase === 2) this.warn(tick, angle);
        else for (let i = 0; i < catalog.guardian.burst; i++) this.summon(angle + 2*Math.PI*i/catalog.guardian.burst, true);
    }

    private get exposed() {
        const {warning, sweep, exposure} = catalog.defender;
        const age = this.game.tick - this.sweepStart - warning - sweep;
        return age >= 0 && age < exposure;
    }

    private shot(angle: number, kind: "mine" | "missile" | "shell" | "minion") {
        const shot = this.summon(angle, false, kind);
        shot.isProjectileFlag = true;
        if (kind === "shell" || kind === "missile") shot.expires = this.game.tick + catalog.ruins.life;
        if (kind === "mine") shot.move(angle, 38);
        return shot;
    }

    private turn(angle: number) {
        const diff = angle - this.positionData.angle;
        const limit = catalog.ruins.turn;
        this.positionData.angle += Math.max(-limit, Math.min(limit, Math.atan2(Math.sin(diff), Math.cos(diff))));
    }

    private ruins(tick: number) {
        const r = catalog.ruins;
        switch (this.kind) {
            case "defender": {
                const {warning,sweep,halfArc} = catalog.defender;
                const dt = tick - this.sweepStart - warning;
                if (dt >= 0 && dt < sweep && dt % (4-this.phase) === 0) {
                    const angle = this.direction + halfArc * (2*dt/sweep - 1);
                    this.shot(angle, "shell");
                }
                if (dt >= sweep) this.nameData.name = this.exposed ? this.label + ":exposed" : this.label;
                return false;
            }
            case "shell": this.move(this.direction, r.speed); return true;
            case "mine": return true;
            case "missile": {
                const target = this.nearest(r.range);
                if (target) this.turn(this.aim(target));
                this.move(this.positionData.angle, r.missileSpeed);
                return true;
            }
            case "drone":
                if (this.master && tick >= this.recall) {
                    this.move(this.aim(this.master), catalog.swarm.droneSpeed * 1.6);
                    if (Math.hypot(this.master.positionData.x-this.positionData.x, this.master.positionData.y-this.positionData.y) <= this.master.physicsData.size + this.physicsData.size + 20) this.destroy(false);
                    return true;
                }
                return false;
            case "sentry": case "rocketNest": case "shieldBearer": case "rogueTank": case "carrier": case "minion": break;
            default: return false;
        }
        if (this.kind === "sentry" || this.kind === "rocketNest") {
            this.positionData.x = this.homeX;
            this.positionData.y = this.homeY;
        }
        const target = this.nearest(r.range);
        if (!target) return false;
        const angle = this.aim(target);
        if (this.kind === "shieldBearer") { this.turn(angle); return true; }
        this.positionData.angle = angle;
        if (this.weapon) this.move(angle + (tick % 150 < 75 ? 1 : -1)*Math.PI/2, r.strafe);
        if (this.kind === "carrier" || this.kind === "minion") this.move(angle, this.kind === "carrier" ? 2 : 5);
        if (tick < this.nextAttack) return true;
        this.nextAttack = tick + r.salvo;
        if (this.kind === "carrier") {
            for (let i = 0; i < r.drones; i++) this.summon(angle + 2*Math.PI*i/r.drones).recall = tick + r.recall;
            this.nextAttack = tick + r.carrierCycle;
        } else if (this.weapon) {
            const weapon = WEAPON_BY_ID[this.weapon].rarities[this.rarity];
            const spec = weapon.drone ?? weapon.barrels[0];
            const shot = this.shot(angle, this.weapon === "factory" ? "minion" : this.weapon === "trapper" ? "mine" : "missile");
            shot.damagePerTick *= spec.dmg;
            shot.healthData.health = shot.healthData.maxHealth *= spec.hp;
            this.nextAttack = tick + Math.round(r.reload * spec.reload);
        } else if (this.kind === "rocketNest") this.shot(angle, "missile");
        else for (const offset of this.kind === "sentry" ? [-.24,0,.24] : [0]) this.shot(angle+offset, "shell");
        return true;
    }

    private readonly spin: number;
    private turnAt = 0;
    private walking = false;
    private heading = 0;

    public override onSolidWallContact(wall: Parameters<LivingEntity["onSolidWallContact"]>[0]) {
        super.onSolidWallContact(wall);
        this.turnAt = 0;
        this.walking = false;
    }

    private wander(tick: number) {
        const speed = catalog.species[this.kind].drift;
        if (!speed || this.master) return;
        if (tick >= this.turnAt) {
            this.walking = !this.walking;
            const [min,max] = this.walking ? catalog.spawn.walk : catalog.spawn.pause;
            this.turnAt = tick + min + Math.floor(this.zone.random()*(max-min+1));
            if (this.walking) this.heading = this.zone.random()*2*Math.PI;
        }
        if (this.kind === "square" || this.kind === "pentagon" || this.kind === "alphaPentagon" || this.kind === "venomStar") this.positionData.angle += this.spin;
        else if (this.walking) this.positionData.angle = this.heading;
        this.move(this.heading,this.walking ? speed : 0);
    }

    public override tick(tick: number) {
        super.tick(tick);
        if (!this.hash || this.deletionAnimation) return;
        if (tick >= this.expires) { this.destroy(false); return; }
        if (this.wastes(tick)) return;
        let engaged = this.ruins(tick);
        if ((this.kind === "charger" || this.kind === "wraith") && tick - this.charge >= catalog.charge.cooldown) {
            const target = this.nearest(this.revealRange || catalog.swarm.range);
            if (target) this.warn(tick, this.aim(target));
        }
        if (this.fallen) {
            const target = this.nearest(catalog.ruins.range);
            if (target) {
                engaged = true;
                const angle = this.positionData.angle = this.aim(target);
                this.move(angle, this.fallen === "spike" ? catalog.swarm.speed : catalog.ruins.strafe);
                if (this.fallen !== "spike" && tick >= this.nextAttack) {
                    const shot = this.shot(angle, this.fallen === "ac" ? "shell" : "mine");
                    shot.physicsData.size *= 2;
                    shot.damagePerTick *= 2;
                    this.nextAttack = tick + catalog.ruins.salvo;
                }
            }
        }
        const swarm = catalog.swarm;
        if (this.isBoss) {
            const target = this.nearest(catalog.arena.radius);
            if (target) this.fight(tick, target);
        }
        const age = tick - this.charge;
        const { warn, ticks, speed } = this.isBoss ? catalog.guardian.dash : catalog.charge;
        if (age < warn + ticks) {
            const magnitude = age < warn ? 0 : speed;
            this.velocity.x = magnitude * Math.cos(this.direction);
            this.velocity.y = magnitude * Math.sin(this.direction);
            if (age === warn) this.nameData.name = this.label;
        } else {
            const dx = this.homeX - this.positionData.x, dy = this.homeY - this.positionData.y;
            if (this.straight) this.move(this.direction, swarm.droneSpeed);
            else if (this.kind === "hive") {
                this.positionData.x = this.homeX;
                this.positionData.y = this.homeY;
                if (tick >= this.nextAttack && this.summons.size < swarm.limit) {
                    const target = this.nearest(swarm.range);
                    if (target) { this.summon(this.aim(target)); this.nextAttack = tick + swarm.interval; }
                }
            } else if (dx*dx + dy*dy > catalog.spawn.leash ** 2) {
                const angle = Math.atan2(dy, dx);
                this.velocity.x = 6 * Math.cos(angle);
                this.velocity.y = 6 * Math.sin(angle);
            } else if (engaged) return;
            else if (this.traits.includes("swarm") || this.kind === "drone" || this.kind === "cube" || this.kind === "sandWyrm") {
                const target = this.nearest(swarm.range);
                if (target) this.move(this.positionData.angle = this.aim(target), this.kind === "sandWyrm" ? catalog.wyrm.speed : this.master ? swarm.droneSpeed : swarm.speed);
                else this.wander(tick);
            } else if (age === warn + ticks) this.velocity.x = this.velocity.y = 0;
            else this.wander(tick);
        }
    }

    public override onPassiveDeath() {
        this.clearSummons();
        if (!this.master) this.zone.reward(this);
    }
    public override delete() {
        this.clearSummons();
        this.master?.summons.delete(this);
        this.zone.mobs.delete(this);
        super.delete();
    }
}
