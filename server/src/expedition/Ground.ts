import { EXPEDITION as catalog, type Species, type Trait } from "../../../shared/src/catalog/expedition";
import { NameFlags, PhysicsFlags } from "../Const/Enums";
import { livingInCircle } from "../coretank/abilities/area";
import type { CombatActorRef } from "../coretank/damage";
import type LivingEntity from "../Entity/Live";
import ObjectEntity from "../Entity/Object";
import { NameGroup } from "../Native/FieldGroups";
import type { Fields } from "./Fields";
import { Mob } from "./Mob";
import type { Group } from "./Population";

interface Spot { readonly x: number; readonly y: number }

/**
 * Something a mob leaves on the ground for a while. It has no health and nothing collides with it, so that shots pass it
 * for free. It ends with its time, or with the spawns that its mob belonged to.
 */
export abstract class Ground extends ObjectEntity {
    public readonly nameData: NameGroup = new NameGroup(this);
    protected readonly since = this.game.tick;

    /** Clients draw it by its name, `ground:<kind>`. */
    constructor(protected zone: Fields, kind: "mud" | "cloud" | "ice" | "fire" | `grave:${Species}` | `pit:${string}`, { x, y }: Spot, radius: number, private lasts: number, private group?: Group) {
        super(zone.game);
        this.nameData.values.name = `ground:${kind}`;
        this.nameData.values.flags = NameFlags.hiddenName;
        this.relationsData.values.team = zone;
        this.positionData.values.x = x;
        this.positionData.values.y = y;
        this.physicsData.values.size = radius;
        this.physicsData.values.sides = 0;
        this.physicsData.values.absorbtionFactor = this.physicsData.values.pushFactor = 0;
        zone.ground.add(this);
        group?.ground.add(this);
    }

    public override applyPhysics() {}

    public override tick(tick: number) {
        super.tick(tick);
        if (!this.hash || this.deletionAnimation) return;
        if (tick - this.since >= this.lasts) this.destroy();
        else this.act(tick - this.since);
    }

    protected abstract act(age: number): void;

    /** The tanks whose middle is on it. */
    protected tanks() {
        const { x, y } = this.positionData.values, radius = this.physicsData.values.size;
        return this.zone.targets.filter(({ positionData: { values: p } }) => (p.x - x) ** 2 + (p.y - y) ** 2 <= radius ** 2);
    }

    public override delete() {
        this.zone.ground.delete(this);
        this.group?.ground.delete(this);
        super.delete();
    }
}

/** Slows tanks, and for a while after they have left it. */
export class Mud extends Ground {
    constructor(zone: Fields, at: Spot, radius: number, group?: Group) {
        super(zone, "mud", at, radius, catalog.mudling.lasts, group);
    }

    protected act(age: number) {
        const { slow, slowSec } = catalog.mudling;
        if (age % 5 === 0) for (const tank of this.tanks()) tank.applyEffect("slow", { amount: slow, durationSec: slowSec, sourceKey: "mud" });
    }
}

/** Something that a cloud or an explosion sets off instead of only hurting it. */
export interface Fused { light(by: CombatActorRef | null): void }
/** Not a Super: whoever wants what it drops has to destroy it himself. */
export const isFused = (mob: Mob): mob is Mob & Fused => "light" in mob && mob.rarity < 7;

/** Poisons the tanks and mobs in it. `spore`: what it came from; `by`: who burst that, and gets what the cloud destroys. */
export class PoisonCloud extends Ground {
    constructor(zone: Fields, at: Spot, private rarity: number, private spore: CombatActorRef, private by: CombatActorRef | null, group?: Group) {
        super(zone, "cloud", at, catalog.sporecap.radius, catalog.sporecap.lasts, group);
    }

    protected act(age: number) {
        const { poison, mobs, radius } = catalog.sporecap, step = 5;
        if (age <= 8) this.physicsData.size = radius * (.3 + .7 * age / 8);
        if (age % step) return;
        const amount = poison * catalog.damage[this.rarity] * step / 25, { x, y } = this.positionData.values;
        for (const tank of this.tanks()) tank.applyEffect("poison", { amount, durationSec: step / 25, sourceActor: this.spore });
        const near = livingInCircle(this.game, x, y, this.physicsData.values.size, unit => unit instanceof Mob && !unit.isProjectile()) as Mob[];
        for (const mob of near) {
            if (isFused(mob)) mob.light(this.by);
            else if (!(catalog.species[mob.kind].traits as readonly Trait[]).includes("immunePoison")) mob.applyEffect("poison", { amount: amount * mobs, durationSec: step / 25, sourceActor: this.by ?? this.spore });
        }
    }
}

/** Burns the tanks on it, once it has caught fire. Several fires hurt no more than one. */
export class Fire extends Ground {
    /** When each tank may be burnt again. */
    private static readonly spared = new WeakMap<LivingEntity, number>();

    constructor(zone: Fields, at: Spot, private burn: (tank: LivingEntity) => void, group?: Group) {
        const { radius, lasts } = catalog.ember;
        super(zone, "fire", at, .5 * radius, lasts, group);
    }

    protected act(age: number) {
        const { radius, kindle, every } = catalog.ember, { tick } = this.game;
        if (age <= kindle) this.physicsData.size = radius * (.5 + .5 * age / kindle);
        else if ((tick + this.id) % 2 === 0) for (const tank of this.tanks()) {
            if (tick < (Fire.spared.get(tank) ?? 0)) continue;
            Fire.spared.set(tank, tick + every);
            this.burn(tank);
        }
    }
}

/** Where a mob has died that a Tombstone brings back. Without the stone nothing happens. */
export class Grave extends Ground {
    constructor(zone: Fields, dead: Mob, private stands: () => boolean, private rise: () => void, group?: Group) {
        super(zone, `grave:${dead.kind}`, dead.positionData.values, dead.physicsData.values.size, Infinity, group);
        this.positionData.values.angle = dead.positionData.values.angle;
    }

    protected act(age: number) {
        if (!this.stands()) return this.destroy();
        if (age < catalog.tombstone.due) return;
        this.rise();
        this.destroy(false);
    }
}

/**
 * A block of ice: first only its outline, then as solid as a wall for tanks, mobs and all shots until it melts. It does
 * not appear where somebody stands, so that nobody is ever inside one.
 */
export class IceBlock extends Ground {
    constructor(zone: Fields, at: Spot, group?: Group) {
        const { block, warn, melt } = catalog.icewright;
        super(zone, "ice", at, block, warn + melt, group);
        this.physicsData.values.width = block;
        // On nobody's side: a wall lets the shots of its own team live
        this.relationsData.values.team = null;
        this.styleData.values.opacity = .35;
    }

    protected act(age: number) {
        const { block, warn } = catalog.icewright, { x, y } = this.positionData.values;
        if (age !== warn) return;
        if (this.zone.domeGrid.at(x,y,block*Math.SQRT1_2)) return this.destroy(false);
        if (livingInCircle(this.game, x, y, block * Math.SQRT1_2 + 40, unit => !unit.isProjectile()).length) return this.destroy(false);
        this.physicsData.sides = 2;
        this.physicsData.flags |= PhysicsFlags.isSolidWall;
        this.styleData.opacity = 1;
    }

    public override destroy(animate = true) {
        // Open again at once, not only when it has faded
        if (animate) {
            this.physicsData.sides = 0;
            this.physicsData.flags &= ~PhysicsFlags.isSolidWall;
        }
        super.destroy(animate);
    }
}
