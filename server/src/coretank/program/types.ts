import type { CircuitShape, ProgramShot, Rarity, ShotGroup } from "../../../../shared/src";
import type { Element } from "../../../../shared/src/catalog/affinities";
import type LivingEntity from "../../Entity/Live";
import type Bullet from "../../Entity/Tank/Projectile/Bullet";
import type TankBody from "../../Entity/Tank/TankBody";

/** Where something comes out, and which way it goes. */
export interface Origin {
    x: number;
    y: number;
    angle: number;
}

export type SecondaryKind = "fireball" | "lightning" | "tentacle" | "beam" | "light" | "bubble" | "saw" | "bolt" | "rocket" |
    "cross" | "nuke" | "blackhole";

export type ProgramHarm = "projectile" | "explosion" | "indirect" | "poison";

/** Direct hits from a field or a blast use the same critical chance and hit hooks as a contact. */
export interface ProgramImpact {
    bonusCritPct(target: LivingEntity): number;
    onHit(target: LivingEntity, damage: number): void;
}

/** What circuits may do in the world. One per mounted programmable barrel, and it outlives its shots. */
export interface Caster {
    readonly tank: TankBody;
    /** Index in `loadout.weapons`. */
    readonly weaponIndex: number;
    /** Of whatever has no rarity of its own. */
    readonly rarity: Rarity;
    /** The muzzle and the aim now. */
    muzzle(): Origin;
    /** A payload passes its carrier, or the cast position for a release without a carrier. A repeat keeps to one layer of its barrel. */
    release(group: ShotGroup, origin: Origin, from?: FlyingShot | Origin, repeatLayer?: number): void;
    /** Another shot like this one without any modifier or trigger. Null if it cannot come out there. */
    copy(shot: FlyingShot, origin: Origin, speed?: number): FlyingShot | null;
    secondary(kind: SecondaryKind, origin: Origin, rarity: Rarity, exclude?: LivingEntity): Bullet | null;
    /** Damage in points (33 is one Cannon shot) to every enemy within a radius, walls in between not counting. */
    blast(x: number, y: number, radius: number, points: number, element: Element | null, rarity: Rarity, impact?: ProgramImpact): void;
    /** Damage in points to one enemy, through resistances, shields and the damage meter like any weapon hit. */
    hurt(
        target: LivingEntity, points: number, element: Element | null, rarity: Rarity,
        kind?: ProgramHarm, origin?: Pick<Origin, "x" | "y">, impact?: ProgramImpact,
    ): void;
    /** A summon, a field or a mark of this slot is there: its use stays spent until `vacate`. */
    occupy(slot: number): void;
    vacate(slot: number): void;
    /** Living enemies whose bodies reach into a circle and that its weapons may aim at. */
    enemies(x: number, y: number, radius: number): LivingEntity[];
}

/** A shot of a program on its way. `Bullet.program` refers to it. */
export interface FlyingShot {
    readonly bullet: Bullet;
    readonly shape: CircuitShape;
    readonly caster: Caster;
    readonly shot: ProgramShot;
    readonly group: ShotGroup;
    readonly rarity: Rarity;
    /** All shots of the same release, itself included. */
    readonly siblings: readonly FlyingShot[];
    readonly effects: ShotEffect[];
    /** Wall contacts left that turn it round. */
    bounces: number;
}

/** What one modifier does to one shot while it flies. State of its own goes into the closure or the object. */
export interface ShotEffect {
    /** After the shot has its place, speed and lifetime. */
    start?(shot: FlyingShot): void;
    /** At the landing point of a lobbed shot. */
    land?(shot: FlyingShot): void;
    /** Each server tick, before the shot moves. */
    tick?(shot: FlyingShot, tick: number): void;
    /** After a hit was settled. `damage` is what the target lost. */
    hit?(shot: FlyingShot, target: LivingEntity, damage: number): void;
    /** After the hit's bonus elements and explosion have settled: may finish off the target. */
    execute?(shot: FlyingShot, target: LivingEntity): void;
    /** At the very end of a hit, when it is known whether the target died. */
    afterHit?(shot: FlyingShot, target: LivingEntity): void;
    /** Percent of crit chance on top, against this target. */
    crit?(shot: FlyingShot, target: LivingEntity): number;
    /** At a wall, with its normal, after the shot has turned round. */
    bounce?(shot: FlyingShot, nx: number, ny: number): void;
    /** At a wall that did not reflect the shot. */
    wall?(shot: FlyingShot, nx: number, ny: number): void;
    /** Once, when it is gone for whatever reason. */
    end?(shot: FlyingShot): void;
    /** Unregister resources without triggering expiry effects on conversion. */
    cancel?(shot: FlyingShot): void;
}

/** `count` is how often the circuit ran for this group. Null if it has nothing to do for such a shot. */
export type EffectFactory = (count: number, shot: FlyingShot) => ShotEffect | null;

/**
 * Fires one special projectile circuit. `siblings` are the shots of this release so far; `launchSpecial` adds to them.
 * Returns what flies, if anything does. `group` and `shot` belong to the evaluator and must not change.
 */
export type SpecialFactory = (caster: Caster, shot: ProgramShot, group: ShotGroup, origin: Origin, siblings: FlyingShot[]) => readonly FlyingShot[];

/** A circuit that acts on the tank itself. */
export type TankAct = (caster: Caster, slot: number) => void;
