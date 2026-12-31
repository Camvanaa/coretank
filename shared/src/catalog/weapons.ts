import { RARITIES, generateWeapon, type Rarity } from "./rarity";
import type { LocalizedText } from "./i18n";
import { RELEASED } from "./released";
import { cleanTuning, tuned, type Tuning } from "./tuning";

export type WeaponId =
    | "cannon"
    | "gunner"
    | "sniper"
    | "machinegun"
    | "destroyer"
    | "hunter"
    | "streamliner"
    | "frost"
    | "venom"
    | "scattergun"
    | "ricochet"
    | "harpoon"
    | "mortar"
    | "boomerang"
    | "snowcannon"
    | "gravityshell"
    | "laser"
    | "flamethrower"
    | "dronebay"
    | "autodrone"
    | "factory"
    | "trapper"
    | "rocket"
    | "autoturret"
    | "arccoil"
    | "repairbeam"
    | "shieldplate"
    | "thruster"
    | "spikes"
    | "magnet"
    | "nanobots"
    | "lance" | "orbitblades" | "netgun" | "arbalest" | "beastcage" | "wardrum" | "crest" | "fang"
    | "lightningrod" | "sonichorn" | "windtunnel" | "capacitorgun" | "railgun" | "wiregun" | "interceptor"
    | "torpedotube" | "frostanchor" | "minelayer" | "burrower" | "skimmer" | "sunder" | "fogcannon"
    | "cruciblecannon" | "splitcore" | "slabcaster" | "slagpourer" | "cindershot" | "overheater" | "recaster"
    | "tidelance" | "briarburst" | "fulminator" | "rimewheel" | "sunflare"
    | "acidsprayer" | "leafblade" | "pheromone" | "broodcannon"
    | "sundial" | "bandage" | "scarabgun" | "hourglass"
    | "frostshard" | "voltpulse" | "pyrocore" | "hydrojet" | "quakeround" | "briarneedle" | "galereaver";

export type { Rarity } from "./rarity";

export type WeaponFormulaKind = "bullet" | "drone" | "trap" | "rocket" | "turret" | "thruster" | "body" | "lob" | "shield";

export type WeaponMountType = "barrel" | "turret" | "body";

export type BulletEntityKind = "bullet" | "drone" | "minion" | "trap" | "rocket" | "ricochet" | "harpoon" | "mortar" | "boomerang" | "snowball" | "gravity" | "arc" | "beam" | "laser" | "flames"
    | "lance" | "blade" | "net" | "bolt" | "beast"
    | "pin" | "sonic" | "wind" | "capacitor" | "rail" | "wire" | "intercept"
    | "torpedo" | "anchor" | "mine" | "drill" | "disc" | "breaker" | "fog"
    | "crucible" | "split" | "slab" | "slag" | "cinder" | "heat" | "recast"
    | "tide" | "briar" | "fulmin" | "rime" | "flare"
    | "acid" | "leaf" | "pheromone" | "brood"
    | "sundial" | "bandage" | "scarab" | "hourglass"
    | "frostshard" | "voltpulse" | "pyrocore" | "hydrojet" | "quakeround" | "briarneedle" | "galereaver";

export type BarrelAddonKind = "trapLauncher" | "launcher";

/** Colours of barrels and their parts, by the id under which the server sends them. */
export const BARREL_COLOR_PALETTE = {
    27: 0x8ed6ea, // frost
    28: 0x76b864, // venom
    29: 0xc7a02e, // brass
    30: 0x7d6a55, // wood
    31: 0xdfe3e8, // steel
    32: 0x7f858c, // iron
    33: 0x4a4f57, // dark iron
    34: 0xffffff, // snow
    35: 0xe8a33d, // copper
    36: 0xf2f4f6, // white
    37: 0x3fbf5f, // green
    38: 0x7a4fc9, // violet
    39: 0xc9d3e0, // plate
    40: 0xc7455a, // ruby
    41: 0xd9483b, // red
} as const;

export type BarrelColorId = keyof typeof BARREL_COLOR_PALETTE;

/** Something fixed to the muzzle that does not fire, such as a band around it. Measured in widths of the barrel. */
export interface BarrelPartDef {
    /** 1 = circle, 2 = rectangle, 3 = triangle that points outwards. */
    readonly sides: 1 | 2 | 3;
    /** Its middle, outwards from the muzzle. */
    readonly x: number;
    /** Radius, or the length of a rectangle along the barrel. */
    readonly size: number;
    /** Across the barrel, for a rectangle. */
    readonly width?: number;
    readonly color: BarrelColorId;
    /** Behind the barrel instead of on it. */
    readonly behind?: boolean;
    /** The shot itself: gone while the barrel reloads. */
    readonly shot?: boolean;
}

export interface BarrelLayerDef {
    readonly width: number;
    readonly size: number;
    readonly reload: number;
    readonly recoil: number;
    readonly delay: number;
    readonly dmg: number;
    /** Original impact impulse, independent of combat multipliers. */
    readonly push?: number;
    readonly hp: number;
    readonly speed: number;
    readonly scatter: number;
    readonly life: number;
    readonly sizeRatio: number;
}

export interface DroneBayParams {
    readonly count: number;
    readonly reload: number;
    readonly dmg: number;
    readonly hp: number;
    readonly gunScale?: number;
    readonly gunPush?: number;
    readonly barrelSize: number;
    readonly barrelWidth: number;
}

export interface WeaponSpecial {
    readonly freezePerHit?: number;
    readonly poisonDamageRatio?: number;
    readonly poisonDurationSec?: number;
    readonly shellVisual?: "smasher" | "spike";
}

export interface WeaponParams {
    /** Fire points by kind. Anchor records retain their v1 labels. */
    readonly fp: number;
    readonly fpOverrideReason?: LocalizedText;
    /** Mount angular footprint in degrees (0 for body modules). */
    readonly footprint: number;
    /** View field factor (<= 1; lower sees farther). */
    readonly scope: number;
    readonly barrels: readonly BarrelLayerDef[];
    readonly drone?: DroneBayParams;
    readonly bodyDamage?: number;
    /** What a Shield Plate takes before it breaks, as damage to an unprotected tank. */
    readonly health?: number;
    readonly special?: WeaponSpecial;
}

/**
 * Pricing of drone-type weapons (docs/plan/03-weapons.md "定价公式"). A rammed drone dies, so a bay's sustained
 * damage is set by how fast it refills; the stocked drones add one burst.
 */
export interface DronePricingParams {
    /** Bays: FV of one stocked drone per unit of its `dmg × hp` (the full stock dealt as one burst over 5 s). */
    readonly burstPerUnit?: number;
    /** Factory: FV of one minion's gun. */
    readonly minionGun?: number;
    /** Factory: multiplier for a minion's body screening its owner from shots. */
    readonly screen?: number;
}

/** A line to the first target hit. It pulls the target to the tank, or the tank to a target that outweighs it. */
export interface HookParams {
    /** Ticks that the line holds, and for which its target cannot be hooked again. */
    readonly hold: number;
    readonly rest: number;
    /** The line tears when the two are further apart. */
    readonly length: number;
    /** The pull, per tick: on a tank as a share of its own drive, on anything else as a speed. */
    readonly tank: number;
    readonly other: number;
    /** The pull on the firing tank, as a share of its own drive. */
    readonly self: number;
    /** What stays free between the two. */
    readonly gap: number;
}

/** A shell that flies over everything and explodes at the cursor. */
export interface LobParams {
    readonly minRange: number;
    /** By rarity: mobs grow with it, and a blast should still reach more than one. */
    readonly radius: readonly number[];
    /** The share of the damage that is lost at the edge of the explosion. */
    readonly falloff: number;
}

/** A blade that flies out and comes back. It hits everything on its way once in each direction, and never two at a time. */
export interface ReturnParams {
    /** How far to the side its way back swings, in radii of the tank. */
    readonly swing: number;
}

/** A shot that grows in flight, evenly from the muzzle to its full range. */
export interface GrowthParams {
    /** How many times its size and its damage it has at full range. */
    readonly size: number;
    readonly damage: number;
    /** It slows whom it hits, by a share and for so long. */
    readonly slow: number;
    readonly slowSec: number;
}

/** A Gravity Shell's field draws mobs, bends enemy shots and slows enemy tanks. */
export interface FieldParams {
    readonly radius: number;
    readonly ticks: number;
    /** The pull on a mob, as a speed per tick. */
    readonly pull: number;
    /** Share of the pull that a heavy mob takes. */
    readonly heavy: number;
    /** Maximum turn of a shot in one field, in radians per tick. */
    readonly turn: number;
    readonly slow: number;
}

/** Strikes at once, without a shot, and jumps on from each unit to the nearest one within `reach`, for `loss` less each time. */
export interface ArcParams {
    readonly jumps: number;
    readonly reach: number;
    readonly loss: number;
}

/** Holds a beam on the nearest wounded squad mate, or on an enemy when there is nobody to heal. */
export interface BeamParams {
    /** PvP: what it heals, as a share of the damage it would do. */
    readonly heal: number;
    /** Expedition: the share of its mate's health that it restores per second at the basic reload, by rarity. */
    readonly share: readonly number[];
    /** The most that all beams together restore to one tank per second. */
    readonly cap: number;
}

/** Charges for a while, then strikes everything on its line at once, as far as the first wall. */
export interface LaserParams {
    /** Ticks from the trigger to the beam, in which the tank is slower by the share `slow`. */
    readonly charge: number;
    readonly slow: number;
    readonly reach: number;
    readonly width: number;
    /** The share of its strength that it loses in every target it goes through. */
    readonly loss: number;
}

/** A cone of flames that reaches everybody in it, and sets them on fire. */
export interface FlameParams {
    readonly reach: number;
    readonly halfArcDeg: number;
    /** What the fire does for `burnSec` after the last touch, as a share of the damage of the flames in the same time. */
    readonly burn: number;
    readonly burnSec: number;
}

/** An arc of steel on the side of the tank where it is mounted. It stops shots, drones and explosions. */
export interface PlateParams {
    readonly halfArcDeg: number;
    /** Where it stands, in radii of the tank. */
    readonly radius: number;
    /** How long it is gone once broken. Not hit for `delaySec`, it recovers a share `regen` of its health every second. */
    readonly restSec: number;
    readonly delaySec: number;
    readonly regen: number;
}

/** The gun that a Factory's minion or, pointing backwards, a Rocket carries. `drone.gunScale` and `rearDamage` go on top of its damage. */
export interface GunParams {
    readonly reload: number;
    readonly recoil: number;
    readonly dmg: number;
    /** Original impact impulse, independent of `dmg`. */
    readonly push: number;
    readonly hp: number;
    readonly speed: number;
    readonly scatter: number;
    readonly life: number;
}

/** How a shot of a player hits mobs and dummies in the Expedition and the Sandbox. PvP keeps the values of `barrels`. */
export interface MobHitParams {
    /** Multiple of the damage of `barrels`, by rarity. */
    readonly damage: readonly number[];
    /** With it, a shot hits each target only once, at full damage whatever its touch does, and ends in the last of so many that survive. */
    readonly targets?: number;
}

/** The thrust of a Lance strikes everything in a strip at once. */
export interface StripParams {
    readonly reach: number;
    readonly width: number;
}

/** An Arbalest is drawn before it fires. */
export interface DrawParams {
    /** Ticks to the full draw, at which the damage and the speed have grown to these multiples. */
    readonly ticks: number;
    readonly damage: number;
    readonly speed: number;
    /** The most targets that a bolt goes through. Each costs it an equal part of its first penetration. */
    readonly pierce: number;
}

/** A Net Gun's shot opens where it hits or ends. */
export interface NetParams {
    readonly range: number;
    readonly radius: number;
    readonly slow: number;
    readonly slowSec: number;
}

/** Blades that circle the tank. */
export interface BladeParams {
    readonly count: number;
    /** At Common; it grows with the rarity like a mob. */
    readonly radius: number;
    /** The ring at rest and with the trigger held, in radii of the hull. */
    readonly inner: number;
    readonly outer: number;
    /** Radians per tick. */
    readonly spin: number;
    /** Ticks between two hits of one mount on the same target. */
    readonly every: number;
    /** Ticks until a broken blade is back. */
    readonly rest: number;
}

/**
 * What hatches from an egg in florr, at 25 ticks a second: `follow` and `leash` are distances to the tank, `sight` one to the
 * beast. `speed` is that of its run and `back` that of its way home from beyond the leash, per tick. A full strike takes `bite`
 * ticks to build up, and its body has `hide` times the health from which its bite is worked out.
 */
export interface BeastParams {
    readonly follow: number;
    readonly leash: number;
    readonly sight: number;
    readonly speed: number;
    readonly back: number;
    readonly bite: number;
    readonly hide: number;
}

export interface WeaponProfile {
    readonly id: WeaponId;
    /** Multipliers at Super, applied after balance and Sandbox tuning. */
    readonly rise?: { readonly range?: number; readonly area?: number; readonly vuln?: number; readonly dp?: number; readonly tankDp?: number; readonly hardness?: number };
    /** Region of origin. Excludes a weapon from shops and general drops. */
    readonly exclusive?: "colosseum" | "stormheights" | "frozensea" | "firstforge" | "spiral" | "anthill" | "pyramid" | "case";
    readonly name: LocalizedText;
    readonly description: LocalizedText;
    /** Diep / War Robots prototype label shown in balance tables. */
    readonly prototype: string;
    readonly kind: WeaponFormulaKind;
    readonly mountType: WeaponMountType;
    readonly bulletType?: BulletEntityKind;
    readonly trapezoid?: boolean;
    readonly trapezoidDirection?: number;
    readonly barrelAddon?: BarrelAddonKind;
    readonly knockbackFactor?: number;
    readonly canControlDrones?: boolean;
    readonly droneSpeed?: number;
    readonly autoTargetRange?: number;
    readonly autoTargetHalfArcDeg?: number;
    readonly effectValue?: number;
    readonly dronePricing?: DronePricingParams;
    /** Palette id of the barrel, grey by default. */
    readonly color?: BarrelColorId;
    readonly parts?: readonly BarrelPartDef[];
    /** Fires several shots at once, spread evenly over an angle. Each has the damage of `barrels`. */
    readonly volley?: { readonly count: number; readonly spreadDeg: number };
    /** Its shots bounce off walls so many times, each time with that much more damage. */
    readonly bounce?: { readonly times: number; readonly damage: number };
    readonly hook?: HookParams;
    readonly lob?: LobParams;
    readonly returns?: ReturnParams;
    readonly growth?: GrowthParams;
    readonly field?: FieldParams;
    readonly arc?: ArcParams;
    readonly beam?: BeamParams;
    readonly laser?: LaserParams;
    readonly flame?: FlameParams;
    readonly plate?: PlateParams;
    readonly gun?: GunParams;
    readonly mobHit?: MobHitParams;
    readonly strip?: StripParams;
    readonly draw?: DrawParams;
    readonly net?: NetParams;
    readonly blades?: BladeParams;
    readonly beast?: BeastParams;
    readonly pin?: { readonly range: number; readonly delaySec: number; readonly direct: number; readonly radius: number; readonly link: number; readonly arc: number };
    readonly sonic?: { readonly reach: number; readonly halfArcDeg: number; readonly push: number; readonly minTurn: number; readonly maxTurn: number };
    readonly wind?: { readonly reach: number; readonly width: number; readonly ticks: number; readonly speed: number; readonly range: number; readonly slow: number; readonly push: number };
    readonly capacitor?: { readonly range: number; readonly radius: number; readonly cells: number; readonly interval: number; readonly selfSec: number; readonly restSec: number };
    readonly rail?: { readonly range: number; readonly idle: number; readonly cruise: number; readonly dash: number };
    readonly wire?: { readonly range: number; readonly gap: number; readonly spread: number; readonly open: number; readonly share: number };
    readonly intercept?: { readonly ticks: number };
    readonly torpedo?: Readonly<{ range: number; ignitionSec: number; start: number; full: number; speed: number; power: number; radius: number; splash: number; reference: number }>;
    readonly anchor?: Readonly<{ range: number; duration: number; limit: number; radius: number; slow: number; min: number; max: number; wireSlow: number; slowSec: number; durability: number }>;
    readonly mine?: Readonly<{ range: number; arm: number; duration: number; limit: number; sense: number; delay: number; radius: number; chain: number; interval: number; bonus: number; cap: number }>;
    readonly drill?: Readonly<{ range: number; delaySec: number; radius: number }>;
    readonly disc?: Readonly<{ range: number; boost: number; intervalSec: number }>;
    readonly breaker?: Readonly<{ range: number; stacks: number; duration: number; dp: number; tankDp: number; hardness: number; shield: number; resist: number }>;
    readonly fog?: Readonly<{ radius: number; ticks: number; interval: number; freeze: number; drift: number; sight: number }>;
    readonly crucible?: Readonly<{ range: number; minRange: number; chargeSec: number; minSec: number; size: number; power: number; radius: number; duration: number; intervalSec: number; burn: number }>;
    readonly split?: Readonly<{ range: number; minRange: number; blunt: number; count: 4; frontDeg: number; rearDeg: number; travel: number; speed: number; size: number; limit: number }>;
    readonly slab?: Readonly<{ range: number; delaySec: number; length: number; width: number; duration: number; health: number; limit: number }>;
    readonly slag?: Readonly<{ range: number; width: number; duration: number; intervalSec: number; damage: number }>;
    readonly cinder?: Readonly<{ range: number; duration: number; radius: number; damage: number; limit: number }>;
    readonly heat?: Readonly<{ range: number; start: number; peak: number; rampSec: number; fireSec: number; lockSec: number; coolSec: number }>;
    readonly recast?: Readonly<{ range: number; delaySec: number; halfArcDeg: number; reach: number; limit: number; power: number; bonus: number; size: number; lockSec: number }>;
    readonly tide?: Readonly<{ range: number; minRange: number; radius: number; surge: number; pull: number; heavy: number; slow: number; slowSec: number }>;
    readonly briar?: Readonly<{ range: number; direct: number; radius: number; duration: number; intervalSec: number; pulse: number; burst: number; thorns: number; thornRange: number; thornSpeed: number; thornShare: number; thornLimit: number; limit: number }>;
    readonly fulmin?: Readonly<{ range: number; charges: number; decaySec: number; jumps: number; arcReach: number; arcShare: number; overcharge: number; overJumps: number; overReach: number; overArc: number; blastRadius: number; blastShare: number }>;
    readonly rime?: Readonly<{ range: number; minRange: number; hoverSec: number; tickSec: number; grindRadius: number; outShare: number; grindShare: number; returnShare: number; returnSpeed: number; freeze: number; slow: number; slowSec: number }>;
    readonly flare?: Readonly<{ range: number; auraRadius: number; auraIntervalSec: number; auraShare: number; delaySec: number; innerRadius: number; outerRadius: number; novaShare: number; ringBonus: number; limit: number }>;
    readonly acid?: Readonly<{ range: number; minRange: number; radius: number; direct: number; duration: number; intervalSec: number; pool: number; vuln: number; limit: number }>;
    readonly leaf?: Readonly<{ range: number; span: number; thickness: number; sliceIntervalSec: number; sliceShare: number; maxSlices: number; guard: number }>;
    readonly pheromone?: Readonly<{ range: number; duration: number; limit: number; vuln: number; tankVuln: number }>;
    readonly brood?: Readonly<{ range: number; minRange: number; direct: number; hatchSec: number; spawn: number; limit: number; antLifeSec: number; antSpeed: number; sight: number; biteSec: number; biteShare: number; maxBites: number; antHide: number }>;
    readonly sundial?: Readonly<{ range: number; minRange: number; direct: number; radius: number; beamWidth: number; sweepSec: number; sweep: number; limit: number }>;
    readonly bandage?: Readonly<{ range: number; linkRadius: number; breakRange: number; duration: number; share: number; maxTargets: number }>;
    readonly scarab?: Readonly<{ range: number; direct: number; fuseSec: number; blastRadius: number; burst: number; hops: number; hopRange: number; hopShare: number; hopSpeed: number; limit: number }>;
    readonly hourglass?: Readonly<{ range: number; windowSec: number; replay: number; cap: number; limit: number }>;
    readonly frostshard?: Readonly<{ range: number; shards: number; spreadDeg: number; shardRange: number; shardSpeed: number; shardShare: number; subShards: number; subSpreadDeg: number; subRange: number; subShare: number; slow: number; slowSec: number; freeze: number; frostbiteSec: number }>;
    readonly voltpulse?: Readonly<{ range: number; zapRadius: number; zapIntervalSec: number; zapShare: number; maxTargets: number }>;
    readonly pyrocore?: Readonly<{ range: number; startRadius: number; maxRadius: number; durationSec: number; intervalSec: number; directShare: number; tickShare: number; rampPerTick: number; maxRamp: number }>;
    readonly hydrojet?: Readonly<{ range: number; pierce: number; splashRadius: number; splashShare: number; trailWidth: number; trailDurationSec: number; trailIntervalSec: number; trailDamage: number; elemVuln: number; elemVulnSec: number }>;
    readonly quakeround?: Readonly<{ range: number; shieldBonus: number }>;
    readonly briarneedle?: Readonly<{ range: number; attackRadius: number; durationSec: number; intervalSec: number; directShare: number; lashShare: number; maxTargets: number }>;
    readonly galereaver?: Readonly<{ range: number; pullRadius: number; pull: number; heavy: number }>;
    /** Why rarities sit outside the damage test's ±15% line or are not priced on damage (docs/plan/08-balance.md). */
    readonly balanceNote?: LocalizedText;
    readonly anchors: readonly WeaponParams[];
}

export interface WeaponDef extends Omit<WeaponProfile, "anchors"> {
    readonly rarities: readonly WeaponRarityDef[];
}

export interface WeaponRarityDef extends WeaponParams {
    readonly rarity: Rarity;
    readonly pickupRange?: number;
    /** Percent of maximum health restored each second, before Rust. */
    readonly healPercent?: number;
    readonly drumPercent?: number;
    readonly duelPercent?: number;
    readonly fangPercent?: number;
    readonly rearDamage?: number;
    readonly rearPush?: number;
}

function barrel(overrides: Partial<BarrelLayerDef> = {}): BarrelLayerDef {
    return {
        width: 42,
        size: 95,
        reload: 1,
        recoil: 1,
        delay: 0,
        dmg: 1,
        hp: 1,
        speed: 1,
        scatter: 1,
        life: 1,
        sizeRatio: 1,
        ...overrides,
    };
}

function hunterLayers(n: 2 | 3, reload: number, dmg: number, hp: number): readonly BarrelLayerDef[] {
    const geo: readonly [number, number][] = [
        [110, 42],
        [95, 56.7],
        [80, 71.4],
    ];
    return geo.slice(0, n).map(([size, width], i) =>
        barrel({ size, width, reload, recoil: 0.3, delay: 0.2 * i, dmg, hp, speed: 1.4, scatter: 0.3, sizeRatio: 0.7 })
    );
}

function streamLayers(n: 3 | 5, dmg: number, hp: number): readonly BarrelLayerDef[] {
    const sizes = n === 3 ? [110, 95, 80] : [110, 100, 90, 80, 70];
    return sizes.map((size, i) =>
        barrel({ size, reload: 1, recoil: 0.2, delay: (0.2 * i * 5) / n, dmg, hp, speed: 1.1, scatter: 0.3, life: 0.8, sizeRatio: 0.7 })
    );
}

const profiles: readonly WeaponProfile[] = [
    {
        id: "cannon",
        name: { zh: "主炮", en: "Cannon" },
        description: {
            zh: "射速、伤害和射程均衡的炮管。打怪时每发对同一目标只命中一次，不受目标体伤影响。",
            en: "An all-round barrel. Each shot hits a mob only once, for the same damage whatever the mob's body damage.",
        },
        prototype: "Basic / Twin / Octo",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        mobHit: { damage: [5, 5, 4, 3, 3, 2, 2, 2], targets: 1 },
        anchors: [
            { fp: 6, footprint: 11, scope: 1, barrels: [barrel({ width: 36, recoil: 0.75, dmg: 0.78, hp: 0.78 })] },
            { fp: 10, footprint: 13, scope: 1, barrels: [barrel()] },
            { fp: 15, footprint: 14, scope: 1, barrels: [barrel({ width: 47, recoil: 1.2, dmg: 1.2, hp: 1.2 })] },
            { fp: 22, footprint: 16, scope: 1, barrels: [barrel({ width: 52, recoil: 1.4, dmg: 1.4, hp: 1.4 })] },
            { fp: 30, footprint: 17, scope: 1, barrels: [barrel({ width: 57, recoil: 1.6, dmg: 1.6, hp: 1.6 })] },
        ],
    },
    {
        id: "gunner",
        name: { zh: "副炮", en: "Gunner" },
        description: {
            zh: "细小的炮管，每发伤害低，占用的火力点和位置都很少，适合装很多根。",
            en: "A slim barrel with weak shots. It takes few fire points and little space, so a tank can carry many.",
        },
        prototype: "Gunner(I)",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        anchors: [
            { fp: 2, footprint: 8, scope: 1, barrels: [barrel({ width: 25.2, size: 75, recoil: 0.2, dmg: 0.5, hp: 0.45, speed: 1.1 })] },
            { fp: 3, footprint: 8, scope: 1, barrels: [barrel({ width: 28, size: 80, recoil: 0.25, dmg: 0.6, hp: 0.55, speed: 1.1 })] },
            { fp: 4, footprint: 9, scope: 1, barrels: [barrel({ width: 31, size: 85, recoil: 0.3, dmg: 0.7, hp: 0.65, speed: 1.1 })] },
            { fp: 6, footprint: 10, scope: 1, barrels: [barrel({ width: 34, size: 90, recoil: 0.35, dmg: 0.8, hp: 0.75, speed: 1.1 })] },
            { fp: 7, footprint: 11, scope: 1, barrels: [barrel({ width: 37, size: 95, recoil: 0.4, dmg: 0.9, hp: 0.85, speed: 1.1 })] },
        ],
    },
    {
        id: "sniper",
        name: { zh: "狙击炮", en: "Sniper" },
        description: {
            zh: "子弹快而准，装填慢，并扩大视野。装多根时，视野只取加成最高的一根。打怪时每发对同一目标只命中一次，最多贯穿 {mobHit.targets} 个目标。",
            en: "Fast, accurate shots with a slow reload, and a wider view. With several of them only the best view counts. Each shot hits a mob only once and goes through up to {mobHit.targets} of them.",
        },
        prototype: "Sniper / Assassin / Ranger",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        mobHit: { damage: [7, 7, 7, 7, 7, 7, 6.61, 5.82], targets: 3 },
        anchors: [
            { fp: 6, footprint: 12, scope: 0.95, barrels: [barrel({ size: 105, width: 40, reload: 1.5, recoil: 2.5, dmg: 0.85, hp: 0.85, speed: 1.45, scatter: 0.3 })] },
            { fp: 9, footprint: 13, scope: 0.92, barrels: [barrel({ size: 110, reload: 1.5, recoil: 3, speed: 1.5, scatter: 0.3 })] },
            { fp: 12, footprint: 13, scope: 0.88, barrels: [barrel({ size: 115, width: 44, reload: 1.6, recoil: 3, dmg: 1.15, hp: 1.15, speed: 1.55, scatter: 0.3 })] },
            { fp: 15, footprint: 14, scope: 0.84, barrels: [barrel({ size: 120, width: 46, reload: 1.7, recoil: 3.5, dmg: 1.47, hp: 1.15, speed: 1.6, scatter: 0.25 })] },
            { fp: 18, footprint: 14, scope: 0.8, barrels: [barrel({ size: 125, width: 48, reload: 1.8, recoil: 3.5, dmg: 1.83, hp: 1.15, speed: 1.65, scatter: 0.2 })] },
        ],
    },
    {
        id: "machinegun",
        name: { zh: "机枪", en: "Machine Gun" },
        description: {
            zh: "射速快，散布大，适合近距离使用。",
            en: "Rapid fire with a wide spread, best at close range.",
        },
        prototype: "Machine Gun / Sprayer",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        trapezoid: true,
        trapezoidDirection: 0,
        anchors: [
            { fp: 8, footprint: 11, scope: 1, barrels: [barrel({ width: 38, reload: 0.6, recoil: 0.9, dmg: 0.6, hp: 0.9, scatter: 3 })] },
            { fp: 13, footprint: 13, scope: 1, barrels: [barrel({ reload: 0.5, dmg: 0.7, scatter: 3 })] },
            { fp: 17, footprint: 14, scope: 1, barrels: [barrel({ width: 45, reload: 0.45, dmg: 0.75, hp: 1.05, scatter: 3 })] },
            { fp: 22, footprint: 14, scope: 1, barrels: [barrel({ width: 48, reload: 0.4, recoil: 1.1, dmg: 0.8, hp: 1.1, scatter: 3 })] },
            { fp: 28, footprint: 15, scope: 1, barrels: [barrel({ width: 51, reload: 0.36, recoil: 1.2, dmg: 0.85, hp: 1.15, scatter: 3 })] },
        ],
    },
    {
        id: "destroyer", rise: { range: 1.5 },
        name: { zh: "重炮", en: "Destroyer" },
        description: {
            zh: "巨大的慢速炮弹，每发伤害很高。装填慢，后坐力大。打怪时每发对同一目标只命中一次，最多贯穿 {mobHit.targets} 个目标。",
            en: "Huge, slow shells that do a lot of damage each. Slow reload and strong recoil. Each shell hits a mob only once and goes through up to {mobHit.targets} of them.",
        },
        prototype: "Destroyer / Annihilator",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        mobHit: { damage: [11, 9, 8, 7.12, 7.12, 7.12, 7.12, 7.12], targets: 3 },
        knockbackFactor: 0.1,
        anchors: [
            { fp: 12, footprint: 19, scope: 1, barrels: [barrel({ width: 62, reload: 4, recoil: 12, dmg: 2.55, hp: 1.7, speed: 0.7 })] },
            { fp: 18, footprint: 21, scope: 1, barrels: [barrel({ width: 71.4, reload: 4, recoil: 15, dmg: 3, hp: 2, speed: 0.7 })] },
            { fp: 23, footprint: 24, scope: 1, barrels: [barrel({ width: 80, reload: 4, recoil: 16, dmg: 3.2, hp: 2.15, speed: 0.7 })] },
            { fp: 28, footprint: 26, scope: 1, barrels: [barrel({ width: 88, reload: 4, recoil: 17, dmg: 3.4, hp: 2.3, speed: 0.7 })] },
            { fp: 32, footprint: 29, scope: 1, barrels: [barrel({ width: 96.6, reload: 4, recoil: 17, dmg: 3.6, hp: 2.4, speed: 0.7 })] },
        ],
    },
    {
        id: "hunter",
        name: { zh: "猎手叠管", en: "Hunter Stack" },
        description: {
            zh: "几根炮管依次开火，一次连射 {barrels} 发，并扩大视野。",
            en: "Its barrels fire one after another, {barrels} shots in a row, and widen the view.",
        },
        prototype: "Hunter / Predator",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        anchors: [
            { fp: 5, footprint: 17, scope: 0.95, barrels: hunterLayers(2, 2.5, 0.6, 0.9) },
            { fp: 7, footprint: 17, scope: 0.92, barrels: hunterLayers(2, 2.5, 0.75, 1) },
            { fp: 10, footprint: 21, scope: 0.88, barrels: hunterLayers(3, 3, 0.75, 1) },
            { fp: 13, footprint: 21, scope: 0.86, barrels: hunterLayers(3, 3, 0.9, 1.1) },
            { fp: 16, footprint: 21, scope: 0.84, barrels: hunterLayers(3, 3, 1.05, 1.2) },
        ],
    },
    {
        id: "streamliner",
        name: { zh: "流线叠管", en: "Streamliner" },
        description: {
            zh: "{barrels} 层炮管轮流开火，连续射出小子弹。",
            en: "{barrels} stacked barrels fire in turn and send out a steady stream of small shots.",
        },
        prototype: "Streamliner",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        anchors: [
            { fp: 5, footprint: 13, scope: 1, barrels: streamLayers(3, 0.2, 1) },
            { fp: 9, footprint: 13, scope: 0.95, barrels: streamLayers(5, 0.2, 1) },
            { fp: 12, footprint: 13, scope: 0.92, barrels: streamLayers(5, 0.25, 1.05) },
            { fp: 15, footprint: 13, scope: 0.9, barrels: streamLayers(5, 0.3, 1.1) },
            { fp: 18, footprint: 13, scope: 0.88, barrels: streamLayers(5, 0.35, 1.15) },
        ],
    },
    {
        id: "frost",
        name: { zh: "冰霜炮", en: "Frost Cannon" },
        description: {
            zh: "命中后累积冰冻值，每发对同一目标只算一次。",
            en: "Hits build up Freeze, once per shot and target.",
        },
        prototype: "War Robots Cryo/Glacier + live Glacier",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        effectValue: 0.25,
        color: 27,
        anchors: [
            { fp: 6, footprint: 12, scope: 1, barrels: [barrel({ width: 40, dmg: 0.55, hp: 0.8, speed: 1.1 })], special: { freezePerHit: 12 } },
            { fp: 8, footprint: 13, scope: 1, barrels: [barrel({ width: 44, dmg: 0.65, hp: 0.9, speed: 1.1 })], special: { freezePerHit: 15 } },
            { fp: 10, footprint: 14, scope: 1, barrels: [barrel({ width: 48, dmg: 0.75, hp: 1, speed: 1.1 })], special: { freezePerHit: 18 } },
            { fp: 13, footprint: 16, scope: 1, barrels: [barrel({ width: 52, dmg: 0.85, hp: 1.1, speed: 1.1 })], special: { freezePerHit: 21 } },
            { fp: 17, footprint: 17, scope: 1, barrels: [barrel({ width: 56, dmg: 0.95, hp: 1.2, speed: 1.1 })], special: { freezePerHit: 25 } },
        ],
    },
    {
        id: "venom", rise: { range: 1.75 },
        name: { zh: "毒刺炮", en: "Venom Sprayer" },
        description: {
            zh: "近距离快速射击。命中后附加中毒，总量为直接伤害的 {special.poisonDamageRatio}%（持续 {special.poisonDurationSec} 秒），不同子弹可叠加。",
            en: "Rapid fire at close range. Hits apply Poison worth {special.poisonDamageRatio}% of direct damage over {special.poisonDurationSec}s; stacks across shots.",
        },
        prototype: "War Robots Venom/Toxin + live poison dart",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        trapezoid: true,
        trapezoidDirection: 0,
        effectValue: 0.8,
        color: 28,
        anchors: [
            { fp: 5, footprint: 13, scope: 1, barrels: [barrel({ size: 85, width: 44, reload: 0.5, recoil: 0.5, dmg: 0.1, hp: 1.6, life: 0.4 })], special: { poisonDamageRatio: 1, poisonDurationSec: 3 } },
            { fp: 8, footprint: 15, scope: 1, barrels: [barrel({ size: 85, width: 50.4, reload: 0.5, recoil: 0.5, dmg: 0.15, hp: 1.6, life: 0.4 })], special: { poisonDamageRatio: 1, poisonDurationSec: 3 } },
            { fp: 12, footprint: 16, scope: 1, barrels: [barrel({ size: 85, width: 54, reload: 0.45, recoil: 0.5, dmg: 0.19, hp: 1.6, life: 0.45 })], special: { poisonDamageRatio: 1, poisonDurationSec: 3 } },
            { fp: 17, footprint: 17, scope: 1, barrels: [barrel({ size: 85, width: 58, reload: 0.42, recoil: 0.6, dmg: 0.24, hp: 1.6, life: 0.5 })], special: { poisonDamageRatio: 1, poisonDurationSec: 3 } },
            { fp: 22, footprint: 19, scope: 1, barrels: [barrel({ size: 85, width: 62, reload: 0.4, recoil: 0.6, dmg: 0.29, hp: 1.6, life: 0.5 })], special: { poisonDamageRatio: 1, poisonDurationSec: 3 } },
        ],
    },
    {
        id: "scattergun", rise: { range: 1.65 },
        name: { zh: "霰弹炮", en: "Scatter Gun" },
        description: {
            zh: "一次射出 {volley.count} 发弹丸。射程短，后坐力大，贴近目标时才能全部命中。",
            en: "Fires {volley.count} pellets at once. Short range and strong recoil; only up close do all of them hit.",
        },
        prototype: "—",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        trapezoid: true,
        trapezoidDirection: 0,
        volley: { count: 7, spreadDeg: 28 },
        mobHit: { damage: [1.15, 1.15, 1.15, 1.15, 1.15, 1.15, 1.15, 1.15] },
        effectValue: -0.1,
        balanceNote: {
            zh: "按七发全中定价，再减一成：只有贴近目标才能全中，靶子在 350–450 处，两侧的弹丸会打偏。",
            en: "Priced on all seven pellets hitting, less a tenth: that takes point-blank range, and at the test's 350–450 units the outer pellets miss.",
        },
        anchors: [
            { fp: 9, footprint: 12, scope: 1, barrels: [barrel({ size: 72, width: 40, reload: 1.6, recoil: 5, dmg: 0.58, hp: 0.6, speed: 1.2, life: 0.22, sizeRatio: 0.6 })] },
            { fp: 13, footprint: 13, scope: 1, barrels: [barrel({ size: 73, width: 42, reload: 1.6, recoil: 5.5, dmg: 0.85, hp: 0.6, speed: 1.2, life: 0.22, sizeRatio: 0.6 })] },
            { fp: 17, footprint: 13, scope: 1, barrels: [barrel({ size: 74, width: 44, reload: 1.6, recoil: 6, dmg: 1.1, hp: 0.6, speed: 1.2, life: 0.22, sizeRatio: 0.6 })] },
            { fp: 22, footprint: 14, scope: 1, barrels: [barrel({ size: 75, width: 46, reload: 1.6, recoil: 6.5, dmg: 1.38, hp: 0.6, speed: 1.2, life: 0.22, sizeRatio: 0.6 })] },
            { fp: 26, footprint: 14, scope: 1, barrels: [barrel({ size: 76, width: 48, reload: 1.6, recoil: 7, dmg: 1.61, hp: 0.6, speed: 1.2, life: 0.22, sizeRatio: 0.6 })] },
        ],
    },
    {
        id: "ricochet",
        name: { zh: "跳弹炮", en: "Ricochet" },
        description: {
            zh: "子弹碰到墙会反弹，最多 {bounce.times} 次，每次反弹伤害增加 {bounce.damage}%。",
            en: "Shots bounce off walls up to {bounce.times} times, each time with {bounce.damage}% more damage.",
        },
        prototype: "—",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "ricochet",
        parts: [{ sides: 2, x: -0.2, size: 0.46, width: 1.4, color: 29 }],
        bounce: { times: 3, damage: 0.1 },
        effectValue: 0.1,
        anchors: [
            { fp: 6, footprint: 11, scope: 1, barrels: [barrel({ size: 90, width: 36, reload: 1.1, dmg: 0.8, hp: 0.8, speed: 1.2 })] },
            { fp: 10, footprint: 12, scope: 1, barrels: [barrel({ size: 90, width: 40, reload: 1.1, recoil: 1.1, hp: 1, speed: 1.2 })] },
            { fp: 15, footprint: 13, scope: 1, barrels: [barrel({ size: 90, width: 43, reload: 1.1, recoil: 1.2, dmg: 1.2, hp: 1.2, speed: 1.2 })] },
            { fp: 20, footprint: 14, scope: 1, barrels: [barrel({ size: 90, width: 46, reload: 1.1, recoil: 1.3, dmg: 1.35, hp: 1.35, speed: 1.2 })] },
            { fp: 25, footprint: 15, scope: 1, barrels: [barrel({ size: 90, width: 50, reload: 1.1, recoil: 1.4, dmg: 1.5, hp: 1.45, speed: 1.2 })] },
        ],
    },
    {
        id: "harpoon",
        name: { zh: "鱼叉", en: "Harpoon" },
        description: {
            zh: "钩住命中的第一个目标，把它拉向自己，最多 {hook.hold} 秒。目标比自己重时，改为把自己拉过去。",
            en: "Hooks the first target it hits and pulls it to you for up to {hook.hold}s. A heavier target pulls you to it instead.",
        },
        prototype: "—",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "harpoon",
        color: 30,
        parts: [{ sides: 3, x: 0.12, size: 0.62, color: 31, behind: true, shot: true }],
        hook: { hold: 25, rest: 75, length: 2000, tank: 0.9, other: 3, self: 1.8, gap: 40 },
        effectValue: 1.2,
        anchors: [
            { fp: 3, footprint: 12, scope: 1, barrels: [barrel({ size: 78, width: 40, reload: 6, recoil: 2, dmg: 0.9, hp: 1.1, speed: 1.8, scatter: 0.2, life: 0.3, sizeRatio: 0.8 })] },
            { fp: 5, footprint: 12, scope: 1, barrels: [barrel({ size: 79, width: 41, reload: 6, recoil: 2, dmg: 1.4, hp: 1.1, speed: 1.8, scatter: 0.2, life: 0.3, sizeRatio: 0.8 })] },
            { fp: 8, footprint: 13, scope: 1, barrels: [barrel({ size: 80, width: 42, reload: 6, recoil: 2, dmg: 2, hp: 1.2, speed: 1.8, scatter: 0.2, life: 0.3, sizeRatio: 0.8 })] },
            { fp: 10, footprint: 13, scope: 1, barrels: [barrel({ size: 81, width: 43, reload: 6, recoil: 2, dmg: 2.6, hp: 1.2, speed: 1.8, scatter: 0.2, life: 0.3, sizeRatio: 0.8 })] },
            { fp: 14, footprint: 13, scope: 1, barrels: [barrel({ size: 82, width: 44, reload: 6, recoil: 2, dmg: 3.55, hp: 1.2, speed: 1.8, scatter: 0.2, life: 0.3, sizeRatio: 0.8 })] },
        ],
    },
    {
        id: "mortar",
        name: { zh: "迫击炮", en: "Mortar" },
        description: {
            zh: "炮弹越过墙和单位，落在光标处爆炸，半径 {lob.radius}，边缘的伤害减少 {lob.falloff}%。爆炸也会损伤敌方弹体。打不到 {lob.minRange} 以内的目标。",
            en: "Lobs a shell over walls and units that explodes at the cursor in a radius of {lob.radius}, with {lob.falloff}% less damage at the edge. The blast damages enemy shots too. It cannot reach closer than {lob.minRange} units.",
        },
        prototype: "—",
        kind: "lob",
        mountType: "barrel",
        bulletType: "mortar",
        color: 32,
        parts: [{ sides: 1, x: -0.28, size: 0.68, color: 32 }, { sides: 1, x: -0.28, size: 0.4, color: 33 }],
        lob: { minRange: 300, radius: [260, 270, 285, 300, 320, 345, 370, 400], falloff: 1 / 3 },
        anchors: [
            { fp: 9, footprint: 16, scope: 1, barrels: [barrel({ size: 58, width: 52, reload: 5, recoil: 4, dmg: 2.4, hp: 2.2, speed: 1.6, life: 0.75, sizeRatio: 0.6 })] },
            { fp: 13, footprint: 17, scope: 1, barrels: [barrel({ size: 59, width: 55, reload: 5, recoil: 4.5, dmg: 3.3, hp: 2.3, speed: 1.6, life: 0.75, sizeRatio: 0.6 })] },
            { fp: 17, footprint: 17, scope: 1, barrels: [barrel({ size: 60, width: 58, reload: 5, recoil: 5, dmg: 4.05, hp: 2.4, speed: 1.6, life: 0.75, sizeRatio: 0.6 })] },
            { fp: 21, footprint: 18, scope: 1, barrels: [barrel({ size: 61, width: 61, reload: 5, recoil: 5.5, dmg: 4.8, hp: 2.5, speed: 1.6, life: 0.75, sizeRatio: 0.6 })] },
            { fp: 26, footprint: 19, scope: 1, barrels: [barrel({ size: 62, width: 64, reload: 5, recoil: 6, dmg: 5.79, hp: 2.5, speed: 1.6, life: 0.75, sizeRatio: 0.6 })] },
        ],
    },
    {
        id: "boomerang",
        name: { zh: "回旋刃", en: "Boomerang" },
        description: {
            zh: "飞出后沿弧线返回，穿透所有目标，去和回各造成一次伤害。收回之前不能再次发射。",
            en: "Flies out and returns on an arc, goes through every target and hits it once each way. It must come back before the next throw.",
        },
        prototype: "—",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "boomerang",
        parts: [{ sides: 2, x: 0.2, size: 0.44, width: 1.7, color: 31, shot: true }],
        returns: { swing: 1.5 },
        effectValue: 0.1,
        anchors: [
            { fp: 9, footprint: 10, scope: 1, barrels: [barrel({ size: 76, width: 34, reload: 5, recoil: 2, dmg: 1.069, hp: 1.5, speed: 2.1, scatter: 0.2, life: 0.27, sizeRatio: 1.8 })] },
            { fp: 13, footprint: 11, scope: 1, barrels: [barrel({ size: 76, width: 35.5, reload: 5, recoil: 2, dmg: 1.456, hp: 1.55, speed: 2.1, scatter: 0.2, life: 0.27, sizeRatio: 1.8 })] },
            { fp: 17, footprint: 11, scope: 1, barrels: [barrel({ size: 76, width: 37, reload: 5, recoil: 2, dmg: 1.798, hp: 1.6, speed: 2.1, scatter: 0.2, life: 0.27, sizeRatio: 1.8 })] },
            { fp: 21, footprint: 12, scope: 1, barrels: [barrel({ size: 76, width: 38.5, reload: 5, recoil: 2, dmg: 2.102, hp: 1.65, speed: 2.1, scatter: 0.2, life: 0.27, sizeRatio: 1.8 })] },
            { fp: 25, footprint: 12, scope: 1, barrels: [barrel({ size: 76, width: 40, reload: 5, recoil: 2, dmg: 2.371, hp: 1.7, speed: 2.1, scatter: 0.2, life: 0.27, sizeRatio: 1.8 })] },
        ],
    },
    {
        id: "snowcannon",
        name: { zh: "雪球炮", en: "Snowball Cannon" },
        description: {
            zh: "雪球越飞越大，飞满射程时伤害是出膛时的 {growth.damage} 倍。命中后减速 {growth.slow}%，持续 {growth.slowSec} 秒。",
            en: "The ball grows in flight and does {growth.damage} times its damage at full range. It slows its target by {growth.slow}% for {growth.slowSec}s.",
        },
        prototype: "—",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "snowball",
        trapezoid: true,
        trapezoidDirection: 0,
        color: 27,
        growth: { size: 2.6, damage: 3, slow: 0.3, slowSec: 2 },
        effectValue: 0.8,
        anchors: [
            { fp: 8, footprint: 13, scope: 1, barrels: [barrel({ size: 78, width: 42, reload: 2, recoil: 2, dmg: 0.943, hp: 1.4, speed: 0.85, scatter: 0.6, life: 0.8, sizeRatio: 0.5 })] },
            { fp: 12, footprint: 13, scope: 1, barrels: [barrel({ size: 78, width: 44, reload: 2, recoil: 2, dmg: 1.3, hp: 1.5, speed: 0.85, scatter: 0.6, life: 0.8, sizeRatio: 0.5 })] },
            { fp: 16, footprint: 14, scope: 1, barrels: [barrel({ size: 78, width: 46, reload: 2, recoil: 2, dmg: 1.6, hp: 1.6, speed: 0.85, scatter: 0.6, life: 0.8, sizeRatio: 0.5 })] },
            { fp: 20, footprint: 14, scope: 1, barrels: [barrel({ size: 78, width: 48, reload: 2, recoil: 2, dmg: 1.853, hp: 1.7, speed: 0.85, scatter: 0.6, life: 0.8, sizeRatio: 0.5 })] },
            { fp: 24, footprint: 15, scope: 1, barrels: [barrel({ size: 78, width: 51, reload: 2, recoil: 2, dmg: 2.054, hp: 1.8, speed: 0.85, scatter: 0.6, life: 0.8, sizeRatio: 0.5 })] },
        ],
    },
    {
        id: "gravityshell", rise: { range: 2.6, area: 1.5 },
        name: { zh: "引力弹", en: "Gravity Shell" },
        description: {
            zh: "慢速炮弹，在命中、碰墙、被击毁或飞到尽头时张开半径 {field.radius} 的引力场，在 {field.ticks} 秒内把怪物吸向中心，并拉弯敌方子弹。Boss 和固定的怪物不受影响，厚重的怪物只受四分之一的吸力，坦克改为减速 {field.slow}%。",
            en: "A slow shell. When it hits, meets a wall, is shot down or ends its flight, it opens a field with a radius of {field.radius} that draws mobs to its middle for {field.ticks}s and bends enemy shots. Bosses and rooted mobs stay put, heavy mobs take a quarter of the pull, and tanks are slowed by {field.slow}% instead.",
        },
        prototype: "—",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "gravity",
        parts: [{ sides: 1, x: -0.06, size: 0.36, color: 38, shot: true }],
        field: { radius: 260, ticks: 38, pull: 2.4, heavy: 0.25, turn: 0.15, slow: 0.2 },
        effectValue: 2.2,
        anchors: [
            { fp: 7, footprint: 14, scope: 1, barrels: [barrel({ size: 80, width: 46, reload: 5, recoil: 3, dmg: 0.851, hp: 1.8, speed: 0.55, scatter: 0.3, life: 0.6, sizeRatio: 0.8 })] },
            { fp: 10, footprint: 14, scope: 1, barrels: [barrel({ size: 81, width: 48, reload: 5, recoil: 3, dmg: 1.129, hp: 1.9, speed: 0.55, scatter: 0.3, life: 0.6, sizeRatio: 0.8 })] },
            { fp: 13, footprint: 15, scope: 1, barrels: [barrel({ size: 82, width: 50, reload: 5, recoil: 3.5, dmg: 1.367, hp: 2, speed: 0.55, scatter: 0.3, life: 0.6, sizeRatio: 0.8 })] },
            { fp: 16, footprint: 16, scope: 1, barrels: [barrel({ size: 83, width: 52, reload: 5, recoil: 3.5, dmg: 1.571, hp: 2.1, speed: 0.55, scatter: 0.3, life: 0.6, sizeRatio: 0.8 })] },
            { fp: 20, footprint: 16, scope: 1, barrels: [barrel({ size: 84, width: 54, reload: 5, recoil: 4, dmg: 1.84, hp: 2.2, speed: 0.55, scatter: 0.3, life: 0.6, sizeRatio: 0.8 })] },
        ],
    },
    {
        id: "laser", rise: { range: 1.5 },
        name: { zh: "激光炮", en: "Laser" },
        description: {
            zh: "蓄力 {laser.charge} 秒，期间自己减速 {laser.slow}%，然后光束瞬间贯穿直线上的所有目标，每穿过一个伤害减少 {laser.loss}%。光束也会损伤敌方弹体，不能穿墙，会被镜面反射。",
            en: "Charges for {laser.charge}s, in which you are {laser.slow}% slower. Then a beam strikes everything on its line at once, {laser.loss}% weaker after each target. It damages enemy shots too. Walls stop it and mirrors send it back.",
        },
        prototype: "—",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "laser",
        color: 40,
        parts: [{ sides: 2, x: -1, size: 0.4, width: 1.45, color: 33 }, { sides: 2, x: -0.12, size: 0.36, width: 1.3, color: 32 },
            { sides: 1, x: 0.02, size: 0.32, color: 36, shot: true }],
        laser: { charge: 15, slow: 0.4, reach: 1400, width: 26, loss: 0.25 },
        effectValue: 0.6,
        anchors: [
            { fp: 9, footprint: 11, scope: 1, barrels: [barrel({ size: 84, width: 36, reload: 4, recoil: 1.5, dmg: 1.731, hp: 1.4, scatter: 0 })] },
            { fp: 13, footprint: 11, scope: 1, barrels: [barrel({ size: 85, width: 37.5, reload: 4, recoil: 1.7, dmg: 2.453, hp: 1.4, scatter: 0 })] },
            { fp: 17, footprint: 12, scope: 1, barrels: [barrel({ size: 86, width: 39, reload: 4, recoil: 1.9, dmg: 3.04, hp: 1.45, scatter: 0 })] },
            { fp: 21, footprint: 12, scope: 1, barrels: [barrel({ size: 87, width: 40.5, reload: 4, recoil: 2.1, dmg: 3.564, hp: 1.5, scatter: 0 })] },
            { fp: 25, footprint: 13, scope: 1, barrels: [barrel({ size: 88, width: 42, reload: 4, recoil: 2.3, dmg: 4.17, hp: 1.5, scatter: 0 })] },
        ],
    },
    {
        id: "flamethrower",
        name: { zh: "喷火器", en: "Flamethrower" },
        description: {
            zh: "喷出扇形火焰，穿透所有目标，并点燃 {flame.burnSec} 秒。同一具喷火器再次命中只会重新计时，多具的点燃可以叠加。火焰也会损伤敌方弹体，不能穿墙。",
            en: "Sprays a cone of flames that goes through every target and sets it on fire for {flame.burnSec}s. Another hit of the same Flamethrower only restarts the time, the fires of several add up. It damages enemy shots too. Walls stop the flames.",
        },
        prototype: "—",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "flames",
        trapezoid: true,
        trapezoidDirection: 0,
        color: 41,
        parts: [{ sides: 2, x: -1.02, size: 0.4, width: 1.12, color: 33 }],
        flame: { reach: 420, halfArcDeg: 15, burn: 0.35, burnSec: 3 },
        effectValue: 0.5,
        anchors: [
            { fp: 9, footprint: 11, scope: 1, barrels: [barrel({ size: 66, width: 36, reload: 0.8, recoil: 0.15, dmg: 0.606, hp: 1.1, scatter: 0, life: 0.25 })] },
            { fp: 12, footprint: 11, scope: 1, barrels: [barrel({ size: 67, width: 37.5, reload: 0.8, recoil: 0.15, dmg: 0.793, hp: 1.1, scatter: 0, life: 0.25 })] },
            { fp: 16, footprint: 12, scope: 1, barrels: [barrel({ size: 68, width: 39, reload: 0.8, recoil: 0.15, dmg: 0.993, hp: 1.15, scatter: 0, life: 0.25 })] },
            { fp: 20, footprint: 12, scope: 1, barrels: [barrel({ size: 69, width: 40.5, reload: 0.8, recoil: 0.15, dmg: 1.168, hp: 1.2, scatter: 0, life: 0.25 })] },
            { fp: 24, footprint: 13, scope: 1, barrels: [barrel({ size: 70, width: 42, reload: 0.8, recoil: 0.15, dmg: 1.376, hp: 1.2, scatter: 0, life: 0.25 })] },
        ],
    },
    {
        id: "dronebay",
        name: { zh: "无人机舱", en: "Drone Bay" },
        description: {
            zh: "无人机由你控制：开火时飞向光标，按右键或 Shift 时远离光标，空闲时自动撞击 {autoTargetRange} 以内的敌人，没有敌人时绕车身飞行。撞击目标造成伤害，损毁后自动补充。",
            en: "You control the drones: they fly to the cursor while you fire and away from it with right click or Shift. When idle they ram enemies within {autoTargetRange} units, or circle the tank. They do damage by ramming, and lost ones are replaced.",
        },
        prototype: "Overlord(I) / Overseer(III) / Manager(V)",
        kind: "drone",
        mountType: "barrel",
        bulletType: "drone",
        trapezoid: true,
        trapezoidDirection: 0,
        canControlDrones: true,
        droneSpeed: 0.8,
        autoTargetRange: 1800,
        dronePricing: { burstPerUnit: 0.064 },
        anchors: [
            { fp: 4, footprint: 13, scope: 1, barrels: [], drone: { count: 2, reload: 6, dmg: 0.7, hp: 2, barrelSize: 70, barrelWidth: 42 } },
            { fp: 5, footprint: 13, scope: 1, barrels: [], drone: { count: 3, reload: 6, dmg: 0.7, hp: 2, barrelSize: 70, barrelWidth: 42 } },
            { fp: 6, footprint: 13, scope: 1, barrels: [], drone: { count: 4, reload: 6, dmg: 0.7, hp: 2, barrelSize: 70, barrelWidth: 42 } },
            { fp: 8, footprint: 13, scope: 1, barrels: [], drone: { count: 6, reload: 5, dmg: 0.7, hp: 2, barrelSize: 70, barrelWidth: 42 } },
            { fp: 11, footprint: 13, scope: 1, barrels: [], drone: { count: 8, reload: 4, dmg: 0.7, hp: 2, barrelSize: 70, barrelWidth: 42 } },
        ],
    },
    {
        id: "autodrone",
        name: { zh: "自律无人机舱", en: "Auto Drone Bay" },
        description: {
            zh: "无人机自动撞击 {autoTargetRange} 以内的敌人，其余时间跟随车身，不受你控制。损毁后自动补充。",
            en: "The drones ram enemies within {autoTargetRange} units by themselves and follow the tank otherwise. You cannot steer them. Lost ones are replaced.",
        },
        prototype: "Overtrapper(I) / Hybrid(II)",
        kind: "drone",
        mountType: "barrel",
        bulletType: "drone",
        trapezoid: true,
        trapezoidDirection: 0,
        canControlDrones: false,
        droneSpeed: 1,
        autoTargetRange: 1800,
        dronePricing: { burstPerUnit: 0.064 },
        balanceNote: {
            zh: "普通至神话只有 1 架，自动索敌前先绕回车身，开打前 5 秒比公式少约 16%。",
            en: "Common through Mythic have a single drone that circles back to the hull before engaging, so its first 5 s fall about 16% short of the formula.",
        },
        anchors: [
            { fp: 2, footprint: 13, scope: 1, barrels: [], drone: { count: 1, reload: 6, dmg: 0.7, hp: 1.4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 3, footprint: 13, scope: 1, barrels: [], drone: { count: 2, reload: 6, dmg: 0.7, hp: 1.4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 4, footprint: 13, scope: 1, barrels: [], drone: { count: 3, reload: 6, dmg: 0.7, hp: 1.4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 4, footprint: 13, scope: 1, barrels: [], drone: { count: 4, reload: 5, dmg: 0.7, hp: 1.4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 5, footprint: 13, scope: 1, barrels: [], drone: { count: 5, reload: 4.5, dmg: 0.7, hp: 1.4, barrelSize: 70, barrelWidth: 42 } },
        ],
    },
    {
        id: "factory",
        name: { zh: "兵工厂", en: "Factory" },
        description: {
            zh: "生产会开炮的小坦克，控制方式与无人机舱相同。伤害主要来自小坦克的炮弹，撞击目标也有伤害。损毁后自动补充。",
            en: "Builds small tanks with a gun of their own, controlled like the drones of a Drone Bay. Most of the damage comes from their shots; ramming does some too. Lost ones are replaced.",
        },
        prototype: "Factory",
        kind: "drone",
        mountType: "barrel",
        bulletType: "minion",
        trapezoid: true,
        trapezoidDirection: 0,
        canControlDrones: true,
        droneSpeed: 0.56,
        autoTargetRange: 1800,
        dronePricing: { minionGun: 0.165, screen: 1.5 },
        gun: { reload: 1, recoil: 1, dmg: 0.4, push: 0.4, hp: 0.4, speed: 0.8, scatter: 1, life: 1 },
        anchors: [
            { fp: 2, footprint: 13, scope: 1, barrels: [], drone: { count: 1, reload: 4, dmg: 0.7, hp: 4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 5, footprint: 13, scope: 1, barrels: [], drone: { count: 2, reload: 3.5, dmg: 0.7, hp: 4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 7, footprint: 13, scope: 1, barrels: [], drone: { count: 3, reload: 3, dmg: 0.7, hp: 4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 10, footprint: 13, scope: 1, barrels: [], drone: { count: 4, reload: 3, dmg: 0.7, hp: 4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 15, footprint: 13, scope: 1, barrels: [], drone: { count: 6, reload: 3, dmg: 0.7, hp: 4, barrelSize: 70, barrelWidth: 42 } },
        ],
    },
    {
        id: "trapper",
        name: { zh: "陷阱发射器", en: "Trap Launcher" },
        description: {
            zh: "陷阱飞出后停在原地，伤害碰到它的敌人，也能挡住敌方子弹，直到损毁或 {life} 秒后消失。清除敌弹远比普通子弹有效。",
            en: "The traps come to rest, hurt every enemy that touches them and stop enemy shots, until they break or {life}s are over. They clear enemy shots far better than bullets do.",
        },
        prototype: "Tri-Trapper(I) / Trapper(II) / Mega Trapper(IV)",
        kind: "trap",
        mountType: "barrel",
        bulletType: "trap",
        barrelAddon: "trapLauncher",
        anchors: [
            { fp: 8, footprint: 13, scope: 1, barrels: [barrel({ size: 60, reload: 1.5, dmg: 0.9, hp: 1.8, speed: 2, life: 3.2, sizeRatio: 0.8 })] },
            { fp: 10, footprint: 13, scope: 1, barrels: [barrel({ size: 60, reload: 1.5, dmg: 1, hp: 2, speed: 2, life: 8, sizeRatio: 0.8 })] },
            { fp: 13, footprint: 14, scope: 1, barrels: [barrel({ size: 60, width: 48, reload: 2.2, dmg: 1.57, hp: 2, speed: 2, life: 8, sizeRatio: 1 })] },
            { fp: 17, footprint: 16, scope: 1, barrels: [barrel({ size: 60, width: 54.6, reload: 3.3, dmg: 2.56, hp: 2, speed: 2, life: 8, sizeRatio: 1.28 })] },
            { fp: 21, footprint: 17, scope: 1, barrels: [barrel({ size: 60, width: 58, reload: 3.6, dmg: 3.24, hp: 2, speed: 2, life: 8, sizeRatio: 1.32 })] },
        ],
    },
    {
        id: "rocket",
        name: { zh: "火箭发射器", en: "Rocket Launcher" },
        description: {
            zh: "火箭在飞行中向后喷射小子弹，不断加速。小子弹也会造成伤害。",
            en: "The rocket sprays small shots backwards in flight, which speeds it up. They do damage too.",
        },
        prototype: "Rocketeer",
        kind: "rocket",
        mountType: "barrel",
        bulletType: "rocket",
        trapezoid: true,
        trapezoidDirection: Math.PI,
        barrelAddon: "launcher",
        knockbackFactor: 0.1,
        gun: { reload: 0.15, recoil: 3.3, dmg: 0.6, push: 0.6, hp: 0.3, speed: 1.5, scatter: 5, life: 0.1 },
        anchors: [
            { fp: 9, footprint: 16, scope: 1, barrels: [barrel({ size: 80, width: 52.5, reload: 4, recoil: 3, dmg: 0.85, hp: 4.25, speed: 0.3 })] },
            { fp: 13, footprint: 16, scope: 1, barrels: [barrel({ size: 80, width: 52.5, reload: 4, recoil: 3, dmg: 1.18, hp: 4.25, speed: 0.3 })] },
            { fp: 16, footprint: 16, scope: 1, barrels: [barrel({ size: 80, width: 52.5, reload: 4, recoil: 3, dmg: 1.48, hp: 4.25, speed: 0.3 })] },
            { fp: 20, footprint: 16, scope: 1, barrels: [barrel({ size: 80, width: 52.5, reload: 4, recoil: 3, dmg: 1.8, hp: 4.25, speed: 0.3 })] },
            { fp: 24, footprint: 16, scope: 1, barrels: [barrel({ size: 80, width: 52.5, reload: 4, recoil: 3, dmg: 2.18, hp: 4.25, speed: 0.3 })] },
        ],
    },
    {
        id: "autoturret",
        name: { zh: "自动炮塔", en: "Auto Turret" },
        description: {
            zh: "自动瞄准挂点两侧各 {autoTargetHalfArcDeg}° 以内的敌人。开火时，如果光标在这个范围内，改为瞄准光标。",
            en: "Aims by itself at enemies within {autoTargetHalfArcDeg} deg to either side of its mount. While you fire it follows the cursor if that is within its reach.",
        },
        prototype: "Auto 3 / Auto 5 / Auto Gunner",
        kind: "turret",
        mountType: "turret",
        bulletType: "bullet",
        autoTargetRange: 900,
        autoTargetHalfArcDeg: 90,
        anchors: [
            { fp: 2, footprint: 16, scope: 1, barrels: [barrel({ size: 55, width: 29.4, recoil: 0.3, dmg: 0.3, hp: 0.9, speed: 1.2 })] },
            { fp: 3, footprint: 16, scope: 1, barrels: [barrel({ size: 55, width: 29.4, recoil: 0.3, dmg: 0.4, hp: 1, speed: 1.2 })] },
            { fp: 5, footprint: 16, scope: 1, barrels: [barrel({ size: 58, width: 33, recoil: 0.3, dmg: 0.5, hp: 1.1, speed: 1.2 })] },
            { fp: 6, footprint: 16, scope: 1, barrels: [barrel({ size: 61, width: 36, recoil: 0.3, dmg: 0.6, hp: 1.2, speed: 1.2 })] },
            { fp: 8, footprint: 16, scope: 1, barrels: [barrel({ size: 64, width: 40, recoil: 0.3, dmg: 0.7, hp: 1.3, speed: 1.2 })] },
        ],
    },
    {
        id: "arccoil", rise: { range: 2 },
        name: { zh: "电弧炮", en: "Arc Coil" },
        description: {
            zh: "自动电击挂点两侧各 {autoTargetHalfArcDeg}° 以内最近的敌人，再跳到 {arc.reach} 以内的另外 {arc.jumps} 个敌人，每跳一次伤害减少 {arc.loss}%。开火时，如果光标在这个范围内，改为瞄准光标。电弧不能穿墙。",
            en: "Shocks the nearest enemy within {autoTargetHalfArcDeg} deg to either side of its mount by itself and jumps on to {arc.jumps} more within {arc.reach} units, each time for {arc.loss}% less. While you fire it follows the cursor if that is within its reach. Walls stop it.",
        },
        prototype: "—",
        kind: "turret",
        mountType: "turret",
        bulletType: "arc",
        parts: [{ sides: 1, x: 0.1, size: 0.62, color: 35 }],
        autoTargetRange: 520,
        autoTargetHalfArcDeg: 90,
        arc: { jumps: 2, reach: 450, loss: 0.3 },
        effectValue: 1.5,
        anchors: [
            { fp: 8, footprint: 16, scope: 1, barrels: [barrel({ size: 48, width: 22, reload: 2, recoil: 0, dmg: 0.926, hp: 1.3, speed: 1, scatter: 0, life: 0.25 })] },
            { fp: 11, footprint: 16, scope: 1, barrels: [barrel({ size: 49, width: 23, reload: 2, recoil: 0, dmg: 1.254, hp: 1.3, speed: 1, scatter: 0, life: 0.25 })] },
            { fp: 14, footprint: 16, scope: 1, barrels: [barrel({ size: 50, width: 24, reload: 2, recoil: 0, dmg: 1.514, hp: 1.35, speed: 1, scatter: 0, life: 0.25 })] },
            { fp: 18, footprint: 16, scope: 1, barrels: [barrel({ size: 51, width: 25, reload: 2, recoil: 0, dmg: 1.849, hp: 1.4, speed: 1, scatter: 0, life: 0.25 })] },
            { fp: 22, footprint: 16, scope: 1, barrels: [barrel({ size: 52, width: 26, reload: 2, recoil: 0, dmg: 2.226, hp: 1.4, speed: 1, scatter: 0, life: 0.25 })] },
        ],
    },
    {
        id: "repairbeam",
        name: { zh: "修复光束", en: "Repair Beam" },
        description: {
            zh: "自动连住挂点两侧各 {autoTargetHalfArcDeg}° 以内最近的受伤小队队友，按最大生命的百分比持续治疗，开火时也一样，不能治疗自己。所有光束合计每秒最多恢复 {beam.cap}%。没有可治疗的队友时攻击敌人，伤害很低。光束不能穿墙。",
            en: "Holds on to the nearest wounded squad mate within {autoTargetHalfArcDeg} deg to either side of its mount and restores a share of their maximum health, also while you fire, never yours. All beams together restore at most {beam.cap}% per second. With nobody to heal it attacks enemies for little damage. Walls stop it.",
        },
        prototype: "—",
        kind: "turret",
        mountType: "turret",
        bulletType: "beam",
        color: 36,
        parts: [{ sides: 2, x: -0.42, size: 0.66, width: 0.24, color: 37 }, { sides: 2, x: -0.42, size: 0.24, width: 0.66, color: 37 }],
        autoTargetRange: 650,
        autoTargetHalfArcDeg: 90,
        beam: { heal: 0.4, share: [0.01, 0.012, 0.015, 0.019, 0.024, 0.03, 0.038, 0.048], cap: 0.12 },
        effectValue: 4.5,
        anchors: [
            { fp: 5, footprint: 16, scope: 1, barrels: [barrel({ size: 44, width: 29, reload: 0.5, recoil: 0, dmg: 0.077, hp: 1, speed: 1, scatter: 0, life: 0.25 })] },
            { fp: 7, footprint: 16, scope: 1, barrels: [barrel({ size: 45, width: 30, reload: 0.5, recoil: 0, dmg: 0.106, hp: 1, speed: 1, scatter: 0, life: 0.25 })] },
            { fp: 9, footprint: 16, scope: 1, barrels: [barrel({ size: 46, width: 31, reload: 0.5, recoil: 0, dmg: 0.135, hp: 1, speed: 1, scatter: 0, life: 0.25 })] },
            { fp: 12, footprint: 16, scope: 1, barrels: [barrel({ size: 47, width: 32, reload: 0.5, recoil: 0, dmg: 0.178, hp: 1, speed: 1, scatter: 0, life: 0.25 })] },
            { fp: 16, footprint: 16, scope: 1, barrels: [barrel({ size: 48, width: 33, reload: 0.5, recoil: 0, dmg: 0.234, hp: 1, speed: 1, scatter: 0, life: 0.25 })] },
        ],
    },
    {
        id: "shieldplate",
        name: { zh: "盾牌", en: "Shield Plate" },
        description: {
            zh: "不攻击。在挂点方向张开弧形钢板，挡住子弹、无人机和爆炸，也能挡住并推开敌人。损毁后停用 {plate.restSec} 秒；{plate.delaySec} 秒没有受击后，每秒恢复 {plate.regen}% 耐久。两块盾牌重叠的部分只有较强的一块有效。",
            en: "Does not shoot. An arc of steel on the side of its mount stops shots, drones and explosions, and keeps enemies out and pushes them away. Broken, it is gone for {plate.restSec}s; not hit for {plate.delaySec}s, it recovers {plate.regen}% of its health every second. Where two overlap, only the stronger one stands.",
        },
        prototype: "—",
        kind: "shield",
        mountType: "turret",
        color: 39,
        plate: { halfArcDeg: 40, radius: 1.42, restSec: 6, delaySec: 3, regen: 0.1 },
        balanceNote: {
            zh: "盾牌不开火，按耐久定价：等于同价武器两秒的伤害，不参与伤害测试。",
            en: "A plate that does not fire; priced on its health, which is two seconds of the damage of a weapon of the same price, so it is not part of the damage test.",
        },
        anchors: [
            { fp: 5, footprint: 16, scope: 1, barrels: [], health: 217 },
            { fp: 7, footprint: 16, scope: 1, barrels: [], health: 304 },
            { fp: 9, footprint: 16, scope: 1, barrels: [], health: 391 },
            { fp: 11, footprint: 16, scope: 1, barrels: [], health: 477 },
            { fp: 14, footprint: 16, scope: 1, barrels: [], health: 608 },
        ],
    },
    {
        id: "thruster",
        name: { zh: "推进器", en: "Thruster" },
        description: {
            zh: "几乎没有伤害，靠后坐力推动车身，一般朝后安装。稀有度越高，推力越大。",
            en: "Its shots barely do damage. The recoil pushes the tank, so it usually points backwards. Higher rarities push harder.",
        },
        prototype: "Tri-Angle / Booster rear barrels",
        kind: "thruster",
        balanceNote: {
            zh: "推进器按后坐定价（推动车身），子弹几乎没有伤害，不参与伤害测试。",
            en: "Priced on recoil that propels the hull; its bullets barely deal damage, so it is not part of the damage test.",
        },
        mountType: "barrel",
        bulletType: "bullet",
        anchors: [
            { fp: 5, footprint: 13, scope: 1, barrels: [barrel({ size: 80, recoil: 1.6, dmg: 0.2, life: 0.5 })] },
            { fp: 7, footprint: 13, scope: 1, barrels: [barrel({ size: 80, recoil: 2.5, dmg: 0.2, life: 0.5 })] },
            { fp: 8, footprint: 13, scope: 1, barrels: [barrel({ size: 80, recoil: 3.2, dmg: 0.2, life: 0.5 })] },
            { fp: 10, footprint: 13, scope: 1, barrels: [barrel({ size: 80, recoil: 3.9, dmg: 0.2, life: 0.5 })] },
            { fp: 11, footprint: 13, scope: 1, barrels: [barrel({ size: 80, recoil: 4.6, dmg: 0.2, life: 0.5 })] },
        ],
    },
    {
        id: "spikes",
        name: { zh: "尖刺装甲", en: "Spiked Armor" },
        description: {
            zh: "增加车身撞击敌人时的伤害，不占挂点。加成随撞击天赋提高。",
            en: "Adds damage when your tank rams an enemy. Takes no mount. The bonus scales with the Ramming talent.",
        },
        prototype: "Smasher(I) / Spike(II)",
        kind: "body",
        balanceNote: {
            zh: "车体模块不开火，按撞击伤害加成定价，不参与伤害测试。",
            en: "A body module that does not fire; priced on bonus ramming damage, so it is not part of the damage test.",
        },
        mountType: "body",
        anchors: [
            { fp: 4, footprint: 0, scope: 1, barrels: [], bodyDamage: 1, special: { shellVisual: "smasher" } },
            { fp: 7, footprint: 0, scope: 1, barrels: [], bodyDamage: 2, special: { shellVisual: "spike" } },
            { fp: 10, footprint: 0, scope: 1, barrels: [], bodyDamage: 3, special: { shellVisual: "spike" } },
            { fp: 14, footprint: 0, scope: 1, barrels: [], bodyDamage: 4, special: { shellVisual: "spike" } },
            { fp: 18, footprint: 0, scope: 1, barrels: [], bodyDamage: 5, special: { shellVisual: "spike" } },
        ],
    },
] as const;

const interpolated = profiles.map(profile => {
    const { anchors, ...weapon } = profile;
    return { ...weapon, rarities: RARITIES.map(r => generateWeapon(profile, r.id)) };
});

// These modules have no v1 profile or damage curve. Store the displayed units directly.
const moduleBase = { fp: 0, footprint: 0, scope: 1, barrels: [] } as const;
const pit = { exclusive: "colosseum", prototype: "—" } as const;
const moduleNote = { zh: "功能件不直接造成伤害，不参与伤害测试。", en: "No direct damage; excluded from damage tests." };
/** The radius of a beast from the Beast Cage. A Super one still fits through the narrowest way of a map (CLEAR in wavyOutline.ts). */
export const BEAST_RADIUS = [28, 33, 40, 48, 58, 70, 84, 100] as const;
/** Scale of Orbit Blades by rarity, kept independent of mob body size scaling. */
export const BLADE_SIZE = [1, 1.1, 1.2, 1.3, 1.45, 1.65, 1.9, 2.3] as const;
const pitSize = [1, 1.02, 1.04, 1.06, 1.1, 1.15, 1.2, 1.25];
function pitBarrels(fp: number, size: number, width: number, layer: Partial<BarrelLayerDef>, turret = false) {
    return RARITIES.map(({ id: rarity }) => {
        const w = width * pitSize[rarity];
        return { rarity, fp, footprint: turret ? 16 : Math.max(8, Math.round(w * .3)), scope: 1,
            barrels: [barrel({ size: size * pitSize[rarity], width: w, scatter: 0, ...layer })] };
    });
}

const storm = { exclusive: "stormheights", prototype: "—" } as const;
const frozen = { exclusive: "frozensea", prototype: "—", kind: "bullet", mountType: "barrel" } as const;
const forge = { exclusive: "firstforge", prototype: "—", kind: "bullet", mountType: "barrel" } as const;
const spiral = { exclusive: "spiral", prototype: "—", kind: "bullet", mountType: "barrel" } as const;
const anthill = { exclusive: "anthill", prototype: "—", kind: "bullet", mountType: "barrel" } as const;
const pyramid = { exclusive: "pyramid", prototype: "—", kind: "bullet", mountType: "barrel" } as const;

export function torpedoRamp(rules: NonNullable<WeaponProfile["torpedo"]>, distance: number, ignition: number) {
    return Math.max(0, Math.min(1, (distance - ignition) / Math.max(1, rules.full - ignition)));
}
// Limit the width separately: the largest horns must still fit a 16° mount.
function stormBarrels(fp: number, size: number, width: number, seconds: number, dmg: number, layer: Partial<BarrelLayerDef>, maxWidth = 1.2) {
    return RARITIES.map(({ id: rarity }) => {
        const scale = pitSize[rarity], w = Math.round(width * Math.min(scale, maxWidth) * 100) / 100;
        return { rarity, fp, footprint: fp ? Math.round(w * .3) : 16, scope: 1,
            barrels: [barrel({ size: Math.round(size * scale * 100) / 100, width: w, scatter: 0, reload: seconds * 25 / 15,
                dmg, hp: .1282, ...layer })] };
    });
}

/** The values as they are written above, before anything was tuned. */
const written: readonly WeaponDef[] = [
    ...interpolated,
    {
        id: "magnet", kind: "body", mountType: "body", prototype: "—",
        name: { zh: "磁铁", en: "Magnet" },
        description: {
            zh: "拾取距离增加 {pickupRange}。",
            en: "Adds {pickupRange} to the pickup range.",
        },
        balanceNote: { zh: "只影响拾取距离，不参与伤害测试。", en: "Affects only pickup range; excluded from damage tests." },
        rarities: RARITIES.map(({ id }) => ({ ...moduleBase, rarity: id,
            pickupRange: [150, 225, 325, 450, 600, 800, 1000, 1250][id] })),
    },
    {
        id: "nanobots", kind: "body", mountType: "body", prototype: "—",
        name: { zh: "纳米机器人", en: "Nanobots" },
        description: {
            zh: "每秒恢复 {healPercent}% 最大生命，战斗中也有效。",
            en: "Restores {healPercent}% of maximum health per second, also in a fight.",
        },
        balanceNote: { zh: "只治疗自己，不参与伤害测试。", en: "Self-healing only; excluded from damage tests." },
        rarities: RARITIES.map(({ id }) => ({ ...moduleBase, rarity: id,
            healPercent: [0.2, 0.3, 0.45, 0.65, 0.95, 1.4, 2, 2.8][id] })),
    },
    {
        ...pit, id: "lance", kind: "bullet", mountType: "barrel", bulletType: "lance", color: 30,
        name: { zh: "刺枪", en: "Lance" },
        description: {
            zh: "瞬间刺穿前方长 {strip.reach}、宽 {strip.width} 范围内的所有目标。子弹和无人机挡不住刺枪，墙和护盾可以。",
            en: "Instantly strikes every target in a strip {strip.reach} long and {strip.width} wide. Shots and drones do not stop it, walls and shields do.",
        },
        parts: [{ sides: 3, x: .62, size: .72, color: 31, behind: true, shot: true }, { sides: 2, x: -.7, size: .5, width: 1.9, color: 40 }],
        strip: { reach: 300, width: 46 },
        effectValue: .35,
        rarities: pitBarrels(6, 92, 24, { reload: 2.2, recoil: .75, dmg: .16335, sizeRatio: 46 / 24, life: .2 }),
    },
    {
        ...pit, id: "orbitblades", kind: "turret", mountType: "turret", bulletType: "blade", color: 32,
        balanceNote: { zh: "按贴身持续接触定价，350–450 单位的固定靶可能在环刃轨道之外。",
            en: "Priced on sustained contact. Static targets at 350–450 units can lie outside the blade ring." },
        name: { zh: "环刃", en: "Orbit Blades" },
        description: {
            zh: "{blades.count} 片刀刃绕车身旋转，命中敌人，也会拦截子弹。清除敌弹远比普通子弹有效。开火时，刀刃向外展开到车身半径的 {blades.outer} 倍。每件对同一目标每 {blades.every} 秒最多命中一次。刀刃损毁后 {blades.rest} 秒恢复。",
            en: "{blades.count} blades circle the tank, hit enemies and intercept shots. They clear enemy shots far better than bullets do. While you fire they spread out to {blades.outer} times the radius of the hull. Each mount hits a target at most once per {blades.every}s. A broken blade is back after {blades.rest}s.",
        },
        parts: [{ sides: 1, x: -.5, size: .72, color: 40 }, { sides: 1, x: -.5, size: .3, color: 31 }],
        blades: { count: 3, radius: 20, inner: 1.5, outer: 3.2, spin: .21, every: 10, rest: 62 },
        effectValue: .25,
        rarities: pitBarrels(6, 34, 34, { reload: 10 / 8, recoil: 0, dmg: .0928125, sizeRatio: 40 / 34 }, true),
    },
    {
        ...pit, id: "netgun", rise: { range: 2, area: 1.5 }, kind: "bullet", mountType: "barrel", bulletType: "net", color: 30, trapezoid: true,
        name: { zh: "网炮", en: "Net Gun" },
        description: {
            zh: "网弹在命中、碰墙或飞到尽头时张开半径 {net.radius} 的网，造成少量伤害，并减速 {net.slow}%，持续 {net.slowSec} 秒，不叠加。",
            en: "When it hits, meets a wall or ends its flight, the shot opens a net with a radius of {net.radius}, for light damage and a {net.slow}% slow for {net.slowSec}s. The slow does not stack.",
        },
        parts: [{ sides: 2, x: -.42, size: .24, width: 1.62, color: 33 }, { sides: 1, x: .18, size: .6, color: 36, behind: true, shot: true }],
        net: { range: 900, radius: 120, slow: .35, slowSec: 1.52 },
        effectValue: 5.5,
        rarities: pitBarrels(4, 70, 40, { reload: 4, dmg: .03825, speed: .8, life: .75 }),
    },
    {
        ...pit, id: "arbalest", kind: "bullet", mountType: "barrel", bulletType: "bolt", color: 30,
        name: { zh: "重弩", en: "Arbalest" },
        description: {
            zh: "按住蓄力，松开发射，{draw.ticks} 秒蓄满，此时伤害为 {draw.damage} 倍，弹速为 {draw.speed} 倍。蓄力不到 0.16 秒则取消。自动开火时，蓄满后立即发射。一发最多命中 {draw.pierce} 个目标，每个一次。",
            en: "Hold to draw, release to fire. Fully drawn after {draw.ticks}s, a bolt does {draw.damage} times the damage and flies {draw.speed} times as fast. Under 0.16s nothing is fired. Auto fire releases at full draw. A bolt hits up to {draw.pierce} targets, once each.",
        },
        parts: [{ sides: 2, x: -.55, size: .34, width: 3.3, color: 31 }, { sides: 2, x: -.55, size: .5, width: 1.25, color: 40 },
            { sides: 3, x: .2, size: .42, color: 31, behind: true, shot: true }],
        draw: { ticks: 38, damage: 3, speed: 1.5, pierce: 5 },
        effectValue: .05,
        rarities: pitBarrels(7, 84, 30, { reload: 2, recoil: 1.5, dmg: .1425, hp: 1.5 }),
    },
    {
        ...pit, id: "beastcage", kind: "drone", mountType: "barrel", bulletType: "beast", color: 29,
        name: { zh: "兽笼", en: "Beast Cage" },
        description: {
            zh: "孵出 {drone.count} 只斗兽，自动追咬 {beast.sight} 以内的敌人，先怪物后坦克，离自己不超过 {beast.leash}。斗兽会推开怪物，只会被敌人打伤，死亡后重新孵化。稀有度越高，体型越大。",
            en: "Hatches {drone.count} beasts that chase and bite enemies within {beast.sight} units, mobs before tanks, and stay within {beast.leash} of you. They push mobs away, only enemies hurt them, and a dead one hatches again. Higher rarities are larger.",
        },
        parts: [{ sides: 2, x: -.44, size: .2, width: 1.16, color: 33 }, { sides: 2, x: -.12, size: .24, width: 1.3, color: 33 }, { sides: 1, x: -.12, size: .17, color: 40 }],
        beast: { follow: 220, leash: 1400, sight: 1200, speed: 14, back: 32, bite: 30, hide: 4 },
        effectValue: .45,
        rarities: RARITIES.map(({ id }) => ({ ...moduleBase, rarity: id, fp: 4, footprint: 13,
            drone: { count: 2, reload: 5, dmg: .07171875, hp: 2, barrelSize: 82 * pitSize[id], barrelWidth: 54 * pitSize[id] } })),
    },
    {
        ...pit, id: "wardrum", kind: "body", mountType: "body", balanceNote: moduleNote,
        name: { zh: "战鼓", en: "War Drum" },
        description: {
            zh: "击毁坦克或怪物后，装填速度提高 {drumPercent}%，持续 6 秒，最多叠加 5 层，再次击毁时重新计时。召唤物不算。两件的加成相加，再与狂热相乘。",
            en: "Destroying a tank or a mob makes you reload {drumPercent}% faster for 6s, up to 5 times over. Another kill restarts the time. Summons do not count. Two drums add up, then multiply with Frenzy.",
        },
        rarities: RARITIES.map(({ id }) => ({ ...moduleBase, rarity: id, drumPercent: [1, 1.4, 1.9, 2.5, 3.2, 4, 4.7, 5.5][id] })),
    },
    {
        ...pit, id: "crest", kind: "body", mountType: "body", balanceNote: moduleNote,
        name: { zh: "决斗徽章", en: "Duelist's Crest" },
        description: {
            zh: "武器命中的第一个坦克或怪物成为对手，持续 5 秒，再次命中时重新计时。对它的伤害增加 {duelPercent}%，受到它和它的召唤物的伤害减少 {duelPercent}%。召唤物不能成为对手。限装 1 件。",
            en: "The first tank or mob that your weapons hit becomes your opponent for 5s, and every hit restarts the time. You do {duelPercent}% more damage to it and take {duelPercent}% less from it and its summons. Summons cannot be opponents. Limit 1.",
        },
        rarities: RARITIES.map(({ id }) => ({ ...moduleBase, rarity: id, duelPercent: [3, 4, 5.5, 7, 9, 11, 13, 15][id] })),
    },
    {
        ...pit, id: "fang", kind: "body", mountType: "body", balanceNote: moduleNote,
        name: { zh: "獠牙", en: "Fang" },
        description: {
            zh: "武器造成伤害时恢复生命，数值为伤害的 {fangPercent}%，伤害先折算成坦克对战的倍率。两件相加，每秒最多恢复最大生命的 2%。锈蚀会降低恢复量。",
            en: "Weapon damage restores {fangPercent}% of itself as health, counted at the rates of tank against tank. Two add up, to at most 2% of maximum health per second. Rust reduces it.",
        },
        rarities: RARITIES.map(({ id }) => ({ ...moduleBase, rarity: id, fangPercent: [.4, .6, .85, 1.15, 1.5, 2, 2.5, 3][id] })),
    },
    {
        ...storm, id: "lightningrod", rise: { range: 2, area: 1.5 }, kind: "bullet", mountType: "barrel", bulletType: "pin", color: 35,
        name: { zh: "引雷杖", en: "Lightning Rod" },
        description: {
            zh: "标针造成 {pin.direct}% 直伤，钉在目标、墙边或射程尽头。{pin.delaySec} 秒后落雷，半径 {pin.radius}，绕过正面护盾。{pin.link} 内还有己方标针时，电弧沿线造成落雷伤害的 {pin.arc}%。",
            en: "A pin deals {pin.direct}% on impact and sticks to its target, a wall or the ground at full range. After {pin.delaySec}s lightning strikes within {pin.radius}, bypassing front shields. An arc to a friendly pin within {pin.link} deals {pin.arc}% of the strike along the line.",
        },
        pin: { range: 950, delaySec: .7, direct: .15, radius: 120, link: 350, arc: .4 },
        rarities: stormBarrels(6, 102, 40, 1.6, .658436, { speed: 1.6, sizeRatio: .36, recoil: .75, push: .1 }),
    },
    {
        ...storm, id: "sonichorn", rise: { area: 1.4 }, kind: "bullet", mountType: "barrel", bulletType: "sonic", color: 29, trapezoid: true,
        name: { zh: "震波喇叭", en: "Sonic Horn" },
        description: {
            zh: "瞬间震击前方 ±{sonic.halfArcDeg}°，推退坦克、无人机和轻型怪物。敌弹受损，存活的偏转 {sonic.minTurn}°–{sonic.maxTurn}°，Boss 弹体角度减半。墙能挡住声波。",
            en: "An instant wave within ±{sonic.halfArcDeg}° pushes back tanks, drones and lighter mobs. It damages enemy shots and turns survivors by {sonic.minTurn}°–{sonic.maxTurn}°, halved for boss shots. Walls stop the wave.",
        },
        sonic: { reach: 360, halfArcDeg: 38, push: 32, minTurn: 90, maxTurn: 140 },
        rarities: stormBarrels(5, 78, 45, 1.5, .293945, { recoil: 2 }),
    },
    {
        ...storm, id: "windtunnel", rise: { area: 1.4 }, kind: "bullet", mountType: "barrel", bulletType: "wind", color: 27,
        name: { zh: "风道炮", en: "Wind Tunnel" },
        description: {
            zh: "铺设长 {wind.reach}、宽 {wind.width} 的风道，持续 {wind.ticks} 秒，顺风推移并伤害敌人。自己和小队的子弹首次进入时弹速提高 {wind.speed}%，剩余射程增加 {wind.range}%。敌弹在风道内减速 {wind.slow}%。同类效果不叠加。",
            en: "Lays a tunnel {wind.reach} long and {wind.width} wide for {wind.ticks}s, pushing and damaging enemies. Your shots and squad shots gain {wind.speed}% speed and {wind.range}% remaining range on first entry. Enemy shots slow by {wind.slow}% inside. Effects do not stack.",
        },
        wind: { reach: 700, width: 120, ticks: 75, speed: .4, range: .25, slow: .3, push: .4 },
        rarities: stormBarrels(5, 84, 45, 3.2, .360572, { recoil: .6 }),
    },
    {
        ...storm, id: "capacitorgun", rise: { range: 2, area: 1.5 }, kind: "bullet", mountType: "barrel", bulletType: "capacitor", color: 38,
        name: { zh: "电容炮", en: "Capacitor Gun" },
        description: {
            zh: "其他武器直接命中时充电，全车间隔 {capacitor.interval} 秒。没有命中时每 {capacitor.selfSec} 秒自充一格。按住开火，充满 {capacitor.cells} 格后发射电球，命中或撞墙时放电，半径 {capacitor.radius}。停火脱战 {capacitor.restSec} 秒后清空。",
            en: "Direct hits with other weapons charge all capacitors every {capacitor.interval}s at most. Without hits a cell charges every {capacitor.selfSec}s. Hold fire to launch at {capacitor.cells} cells. The orb discharges within {capacitor.radius} on impact with a unit or wall. Idle charge clears after {capacitor.restSec}s out of combat.",
        },
        capacitor: { range: 900, radius: 200, cells: 10, interval: 2.5, selfSec: 1.5, restSec: 10 },
        rarities: stormBarrels(6, 90, 45, 2.5, 1.249265, { speed: 1.1, recoil: 3, sizeRatio: .8, push: .2 }),
    },
    {
        ...storm, id: "railgun", rise: { range: 1.5 }, kind: "bullet", mountType: "barrel", bulletType: "rail", color: 31,
        name: { zh: "磁轨炮", en: "Railgun" },
        description: {
            zh: "开火时的车速决定钢锭的伤害和弹速：静止 {rail.idle} 倍，满速 {rail.cruise} 倍，冲刺或加速时最高 {rail.dash} 倍。机库按满速计算。",
            en: "Hull speed at launch scales both damage and shot speed: ×{rail.idle} at rest, ×{rail.cruise} at full speed and up to ×{rail.dash} with a dash or boost. Hangar numbers assume full speed.",
        },
        rail: { range: 1200, idle: .7, cruise: 1.2, dash: 1.5 },
        rarities: stormBarrels(7, 120, 36, 1.8, .257202, { hp: 2, speed: 2, recoil: 2.5, sizeRatio: .62 }),
    },
    {
        ...storm, id: "wiregun", rise: { range: 2, area: 1.6 }, kind: "bullet", mountType: "barrel", bulletType: "wire", color: 35,
        name: { zh: "连线炮", en: "Wire Gun" },
        description: {
            zh: "两枚铜锭从间距 {wire.gap} 张开，飞到 {wire.open} 时间距为 {wire.spread}。电线扫过时造成 {wire.share}% 伤害，每个目标只算一次，铜锭命中另算；穿过电线的友方物理子弹会带电。碰墙或失去任一枚铜锭就断线。",
            en: "Two slugs spread from {wire.gap} apart to {wire.spread} after travelling {wire.open}. The wire deals {wire.share}% damage once per target, plus any direct hits; allied physical shots passing through the wire become electrified. Walls and the loss of either slug break the wire.",
        },
        wire: { range: 900, gap: 40, spread: 260, open: 500, share: .7 },
        rarities: stormBarrels(6, 86, 46, 1.7, .649618, { speed: 1.2, recoil: 1.5, sizeRatio: .44, push: .2 }),
    },
    {
        ...storm, id: "interceptor", kind: "turret", mountType: "turret", bulletType: "intercept", color: 32,
        name: { zh: "拦截塔", en: "Interceptor" }, balanceNote: moduleNote,
        description: {
            zh: "拦截挂点 ±{autoTargetHalfArcDeg}°、{autoTargetRange} 内将在 {intercept.ticks} 秒内最先撞上自己的敌方弹体或无人机。清除敌弹远比普通子弹有效。不能拦截光束、落雷和空中迫击炮弹。电磁脉冲期间停用。",
            en: "Fires at the first enemy shot or drone due to hit you within {intercept.ticks}s, within {autoTargetRange} and ±{autoTargetHalfArcDeg}° of the mount. Clears enemy shots far better than bullets do. Cannot stop beams, lightning or airborne mortar shells. Disabled by EMP.",
        },
        autoTargetRange: 420, autoTargetHalfArcDeg: 90, intercept: { ticks: 15 },
        rarities: stormBarrels(0, 52, 28, .8, .18, { speed: 3.5, recoil: .2, sizeRatio: .8, life: .12, push: 0 }),
    },
    {
        ...frozen, id: "torpedotube", rise: { range: 1.5, area: 1.5 }, bulletType: "torpedo", color: 27,
        name: { zh: "鱼雷管", en: "Torpedo Tube" },
        description: {
            zh: "前 {torpedo.ignitionSec} 秒弹速、伤害和穿透均为 {torpedo.start} 倍，随后随距离增长，到 {torpedo.full} 时弹速达 {torpedo.speed} 倍，伤害和穿透达 {torpedo.power} 倍。命中、撞墙或到达终点时，对半径 {torpedo.radius} 内的其他敌人造成 {torpedo.splash}% 伤害。机库按距离 {torpedo.reference} 计算。",
            en: "Speed, damage and penetration start at ×{torpedo.start} for {torpedo.ignitionSec}s. By {torpedo.full} distance, speed reaches ×{torpedo.speed} and damage and penetration reach ×{torpedo.power}. Impact or expiry deals {torpedo.splash}% to other enemies within {torpedo.radius}. Hangar stats assume {torpedo.reference} distance.",
        },
        torpedo: { range: 1350, ignitionSec: .25, start: .45, full: 1300, speed: 1.8, power: 2.2, radius: 95, splash: .3, reference: 900 },
        rarities: stormBarrels(7, 106, 44, 2.6, .112813, { hp: 3.205128, speed: 1, recoil: 3, sizeRatio: .85, push: .3 }),
    },
    {
        ...frozen, id: "frostanchor", rise: { range: 2, area: 1.5 }, bulletType: "anchor", color: 27,
        name: { zh: "冰锚枪", en: "Frost Anchor" },
        description: {
            zh: "锚桩落地时伤害半径 {anchor.radius} 内的敌人并减速 {anchor.slow}%。每件保留 {anchor.limit} 枚，持续 {anchor.duration} 秒。间距 {anchor.min}–{anchor.max} 时拉起冰索，挡住敌人并打断冲锋，减速 {anchor.wireSlow}%，持续 {anchor.slowSec} 秒。对 Boss 只减速。冰索耐久为穿透的 {anchor.durability} 倍。",
            en: "Anchors damage and slow enemies within {anchor.radius} by {anchor.slow}% on landing. Each gun holds {anchor.limit} anchors for {anchor.duration}s. At {anchor.min}–{anchor.max} apart a cable blocks enemies, stops charges and slows by {anchor.wireSlow}% for {anchor.slowSec}s. Bosses only slow. Cable health is ×{anchor.durability} penetration.",
        },
        anchor: { range: 650, duration: 5, limit: 2, radius: 90, slow: .25, min: 100, max: 450, wireSlow: .35, slowSec: 1.5, durability: 3 },
        rarities: stormBarrels(5, 86, 40, 2, .171468, { speed: 1.25, recoil: 1, sizeRatio: .6, push: 0 }),
    },
    {
        ...frozen, id: "minelayer", rise: { area: 1.5 }, bulletType: "mine", color: 31,
        name: { zh: "布雷器", en: "Minelayer" },
        description: {
            zh: "地雷在炮口前 {mine.range} 落地，{mine.arm} 秒后启动，存在 {mine.duration} 秒，每件最多 {mine.limit} 颗。敌人进入 {mine.sense} 内时闪烁 {mine.delay} 秒后爆炸，半径 {mine.radius}。每隔 {mine.interval} 秒引爆 {mine.chain} 内自己的下一颗，每次增伤 {mine.bonus}%，最多 {mine.cap}%。敌弹可击毁地雷。",
            en: "Drops a mine {mine.range} ahead. It arms in {mine.arm}s and lasts {mine.duration}s, up to {mine.limit} per mount. Enemies within {mine.sense} trigger a {mine.delay}s warning and a blast of radius {mine.radius}. Chains to your next mine within {mine.chain} every {mine.interval}s, adding {mine.bonus}% damage up to {mine.cap}%. Enemy shots can destroy mines.",
        },
        mine: { range: 150, arm: 1, duration: 20, limit: 4, sense: 130, delay: .4, radius: 190, chain: 260, interval: 3, bonus: .2, cap: .6 },
        rarities: stormBarrels(6, 74, 44, 2.4, .881834, { speed: .75, recoil: .6, sizeRatio: .7, push: 0 }, 1.25),
    },
    {
        ...frozen, id: "burrower", rise: { range: 2, area: 1.5 }, bulletType: "drill", color: 31,
        name: { zh: "钻地炮", en: "Burrow Cannon" },
        description: {
            zh: "沿直线钻地，无法拦截。在首个敌人脚下、墙边、水边或射程尽头停下，{drill.delaySec} 秒后破土，爆炸半径 {drill.radius}。护盾按爆心方向判定。",
            en: "Travels underground and cannot be intercepted. Stops beneath the first enemy, at a wall, at water or at full range. Erupts after {drill.delaySec}s within {drill.radius}. Shields face the blast centre.",
        },
        drill: { range: 1000, delaySec: .25, radius: 110 },
        rarities: stormBarrels(7, 96, 46, 1.7, .757888, { speed: .8, recoil: 2, sizeRatio: .45, push: 0 }),
    },
    {
        ...frozen, id: "skimmer", rise: { range: 1.5 }, bulletType: "disc", color: 27,
        name: { zh: "冰盘炮", en: "Ice Skimmer" },
        description: {
            zh: "冰盘贴墙滑行时提速 {disc.boost}%，沿内角转弯，从外角沿切线飞出。对同一目标每 {disc.intervalSec} 秒最多命中一次。",
            en: "Discs slide along walls at {disc.boost}% extra speed, turn inside corners and leave outside corners on a tangent. Hits the same target at most once every {disc.intervalSec}s.",
        },
        disc: { range: 1400, boost: .15, intervalSec: .5 },
        rarities: stormBarrels(6, 88, 41, 1.3, .248383, { hp: 1.282051, speed: .85, recoil: 1.2, sizeRatio: .8, push: .12 }),
    },
    {
        ...frozen, id: "sunder", rise: { range: 2, dp: 13 / 6, tankDp: 13 / 6, hardness: 13 / 6 }, bulletType: "breaker", color: 35,
        name: { zh: "破甲炮", en: "Sunder" },
        description: {
            zh: "命中叠加裂纹，所有人共享，最多 {breaker.stacks} 层，刷新至 {breaker.duration} 秒。每层使怪物的有效防御点降低 {breaker.dp}%、硬度降低 {breaker.hardness}%；Boss 和超级怪物仅受 {breaker.resist}% 效果。坦克每层降低 {breaker.tankDp}%。对盾牌和正面护盾造成 {breaker.shield} 倍伤害。",
            en: "Hits refresh shared cracks for {breaker.duration}s, up to {breaker.stacks} stacks. Each reduces a mob's effective Defense Points by {breaker.dp}% and its hardness by {breaker.hardness}%. Bosses and Super mobs take {breaker.resist}% of the effect. Tanks lose {breaker.tankDp}% per stack. Deals ×{breaker.shield} damage to plates and front shields.",
        },
        breaker: { range: 750, stacks: 5, duration: 4, dp: .06, tankDp: .03, hardness: .03, shield: 1.5, resist: .5 },
        rarities: stormBarrels(5, 98, 42, 1.1, .127988, { hp: 1.282051, speed: 1.2, recoil: 1.5, sizeRatio: .55, push: .15 }),
    },
    {
        ...frozen, id: "fogcannon", rise: { area: 1.5 }, bulletType: "fog", color: 27,
        name: { zh: "雾炮", en: "Fog Cannon" },
        description: {
            zh: "向光标抛出雾罐。冷雾半径 {fog.radius}，持续 {fog.ticks} 秒，每秒向前漂移 {fog.drift}。每 {fog.interval} 秒伤害敌人并累积 {fog.freeze} 冰冻值。怪物或目标在雾里时，索敌距离上限为 {fog.sight}。Boss、超级怪物和玩家的视野不变。",
            en: "Lob a canister at the cursor. Fog of radius {fog.radius} drifts forward {fog.drift} per second for {fog.ticks}s. Every {fog.interval}s it deals damage and adds {fog.freeze} freeze. Mobs can only lock within {fog.sight} if they or their target are in fog. Boss, Super and player vision is unchanged.",
        },
        fog: { radius: 240, ticks: 100, interval: 10, freeze: 12, drift: 40, sight: 300 },
        rarities: stormBarrels(5, 78, 45, 4, .489908, { speed: 1.1, recoil: .8, sizeRatio: .65, push: 0 }),
    },
    {
        ...forge, id: "cruciblecannon", rise: { range: 2, area: 1.5 }, bulletType: "crucible", color: 31,
        name: { zh: "蓄熔炮", en: "Crucible Cannon" },
        description: {
            zh: "按住开火蓄力，{crucible.chargeSec} 秒后自动发射，冷却 {reload} 秒。提前松开可发射小熔球，至少蓄力 {crucible.minSec} 秒。射程由 {crucible.minRange} 增至 {crucible.range}。满蓄时半径为 {crucible.size} 倍，伤害和穿透为 {crucible.power} 倍，能碾碎小弹。命中留下半径 {crucible.radius} 的熔斑，持续 {crucible.duration} 秒，每 {crucible.intervalSec} 秒灼烧一次，共造成直击伤害的 {crucible.burn}%。",
            en: "Hold to charge. Fires after {crucible.chargeSec}s, then cools for {reload}s. Release early for a smaller ball after at least {crucible.minSec}s. Range grows from {crucible.minRange} to {crucible.range}. At full charge, radius is ×{crucible.size}, damage and penetration are ×{crucible.power}, and the ball crushes small shots. Impact leaves a patch of radius {crucible.radius} for {crucible.duration}s. It burns every {crucible.intervalSec}s for a total of {crucible.burn}% of direct damage.",
        },
        crucible: { range: 1050, minRange: 650, chargeSec: 2, minSec: .3, size: 2.6, power: 3.2, radius: 100, duration: 2, intervalSec: .4, burn: .25 },
        rarities: stormBarrels(8, 102, 58, 1.2, .101901, { hp: 1.001603, speed: .7, recoil: 3.2, sizeRatio: .55, push: .3 }, 1.25),
    },
    {
        ...forge, id: "splitcore", rise: { range: 2 }, bulletType: "split", color: 31,
        name: { zh: "裂炉炮", en: "Splitcore" },
        description: {
            zh: "发射时记下光标距离，限 {split.minRange}–{split.range}。炮弹飞到该处或撞墙时裂成 {split.count} 枚熔片，沿 ±{split.frontDeg}° 和 ±{split.rearDeg}° 以 {split.speed} 倍弹速各飞 {split.travel}。同一目标最多受 {split.limit} 枚伤害。裂开前直击只造成合计伤害的 {split.blunt}%，直击或被击毁后不再裂开。",
            en: "Locks cursor distance at launch ({split.minRange}–{split.range}). At that distance or a wall the shell splits into {split.count} shards at ±{split.frontDeg}° and ±{split.rearDeg}°. Each travels {split.travel} at ×{split.speed} speed. Up to {split.limit} shards can hit each target. A direct hit deals {split.blunt}% of their combined damage. A shell that hits directly or is destroyed cannot split.",
        },
        split: { range: 900, minRange: 160, blunt: .35, count: 4, frontDeg: 38, rearDeg: 105, travel: 320, speed: 2, size: .5, limit: 2 },
        rarities: stormBarrels(7, 84, 47, 1.9, .149048, { hp: 1.282051, speed: .72, recoil: 2, sizeRatio: .8, push: .16 }),
    },
    {
        ...forge, id: "slabcaster", bulletType: "slab", color: 35,
        name: { zh: "铸墙炮", en: "Slab Caster" },
        description: {
            zh: "在 {slab.range} 内标记光标位置，{slab.delaySec} 秒后落下 {slab.length} × {slab.width} 的钢坯，伤害并推开敌人。钢坯挡敌弹 {slab.duration} 秒，耐久为同档盾牌的 {slab.health}%。单位和友方炮弹可穿过。每件只留最新一块，全车最多 {slab.limit} 块。墙、水面、检查点和钢坯上不能放置。",
            en: "Marks the cursor within {slab.range}. After {slab.delaySec}s a {slab.length} × {slab.width} slab drops, damaging and pushing enemies. It blocks enemy shots for {slab.duration}s with {slab.health}% of a shield plate’s health at this rarity. Units and friendly shots pass through. Only the latest slab per mount remains, up to {slab.limit} per tank. Cannot land on walls, water, checkpoints or slabs.",
        },
        slab: { range: 500, delaySec: .5, length: 220, width: 60, duration: 5, health: .5, limit: 2 },
        rarities: stormBarrels(6, 80, 53, 3, .617284, { speed: 1, recoil: 1.5, sizeRatio: .65, push: .6 }),
    },
    {
        ...forge, id: "slagpourer", rise: { range: 2, area: 1.4 }, bulletType: "slag", color: 31,
        name: { zh: "浇流炮", en: "Slag Pourer" },
        description: {
            zh: "炮弹沿途留下宽 {slag.width} 的熔渣带，持续 {slag.duration} 秒，每 {slag.intervalSec} 秒伤害一次，全程伤害为直击的 {slag.damage} 倍。重叠时只取最强的一条。水面不留熔渣。对免疫中毒的怪物也有效。",
            en: "Leaves a trail of molten slag {slag.width} wide for {slag.duration}s. It deals damage every {slag.intervalSec}s for a total of ×{slag.damage} direct damage. Only the strongest overlapping trail applies. Skips water. Affects poison-immune mobs.",
        },
        slag: { range: 900, width: 70, duration: 2.5, intervalSec: .4, damage: 1.454545 },
        rarities: stormBarrels(7, 88, 47, 1.8, .339506, { speed: .9, recoil: 1, sizeRatio: .65, push: .12 }),
    },
    {
        ...forge, id: "cindershot", rise: { range: 2, area: 1.5 }, bulletType: "cinder", color: 31,
        name: { zh: "余爆炮", en: "Cinder Shot" },
        description: {
            zh: "命中附加余烬，持续 {cinder.duration} 秒。同车再次命中只刷新时间。目标被击毁时爆炸，对半径 {cinder.radius} 内的敌人造成直击伤害的 {cinder.damage} 倍，并传递余烬。每次击毁最多连锁 {cinder.limit} 次。",
            en: "Hits leave embers for {cinder.duration}s. Further hits from the same tank refresh the duration. If the target dies, it explodes for ×{cinder.damage} direct damage and spreads embers to enemies within {cinder.radius}. Up to {cinder.limit} chain reactions per kill.",
        },
        cinder: { range: 800, duration: 3, radius: 200, damage: 2.5, limit: 6 },
        rarities: stormBarrels(6, 92, 40, 1, .31893, { speed: 1.15, recoil: 1, sizeRatio: .65, push: .12 }, 1.25),
    },
    {
        ...forge, id: "overheater", rise: { range: 2 }, bulletType: "heat", color: 31,
        name: { zh: "过热炮", en: "Overheater" },
        description: {
            zh: "持续开火时，射速在 {heat.rampSec} 秒内从基础射速的 {heat.start} 倍升至 {heat.peak} 倍。开火 {heat.fireSec} 秒后过热，停火 {heat.lockSec} 秒。提前松手时，温度和射速在 {heat.coolSec} 秒内回落。炮管随温度变红，过热时变暗。自动开火会打到过热。",
            en: "Hold fire to ramp from ×{heat.start} to ×{heat.peak} the base fire rate in {heat.rampSec}s. Overheats after {heat.fireSec}s, locking for {heat.lockSec}s. Release early to cool and slow down within {heat.coolSec}s. The barrel turns red with heat and darkens when locked. Auto-fire runs until overheat.",
        },
        heat: { range: 800, start: .7, peak: 2.2, rampSec: 3, fireSec: 4.5, lockSec: 2.5, coolSec: 1.5 },
        // Use the Ultra Machine Gun's period at every rarity, keeping damage per shot on the regional curve.
        rarities: stormBarrels(8, 95, 48, .266346, .124174, { speed: 1, recoil: .9, sizeRatio: .55, push: .1 }, 1.25),
    },
    {
        ...forge, id: "recaster", rise: { range: 2 }, bulletType: "recast", color: 35,
        name: { zh: "回炉炮", en: "Recaster" },
        description: {
            zh: "松手 {recast.delaySec} 秒后吸入前方 ±{recast.halfArcDeg}°、{recast.reach} 内的敌弹，开火后 {recast.lockSec} 秒内和自动开火时不吸。每发最多吸收自身穿透的 {recast.power} 倍，超出部分继续飞行。每发积存一颗余料，最多 {recast.limit} 颗。下次射击每颗增伤 {recast.bonus}%，半径增加 {recast.size}%。无法吸入无人机、光束、落雷、空中炮弹和地面招式。",
            en: "Release for {recast.delaySec}s to absorb enemy shots within {recast.reach} and ±{recast.halfArcDeg}°. Disabled for {recast.lockSec}s after firing and during auto-fire. Absorbs up to ×{recast.power} its own penetration per shot. Excess passes through. Each shot adds scrap, up to {recast.limit}. Each piece adds {recast.bonus}% damage and {recast.size}% radius to the next round. Excludes drones, beams, lightning, lobbed shots and ground attacks.",
        },
        recast: { range: 900, delaySec: .3, halfArcDeg: 35, reach: 170, limit: 6, power: 6, bonus: .3, size: .1, lockSec: 1.2 },
        rarities: stormBarrels(6, 86, 49, 1.2, .335097, { speed: 1, recoil: 1.2, sizeRatio: .65, push: .18 }, 1.16),
    },
    {
        ...spiral, id: "tidelance", rise: { range: 2, area: 1.5 }, bulletType: "tide", color: 27,
        name: { zh: "潮汐炮", en: "Tidelance" },
        description: {
            zh: "发射高速潮汐长枪，穿透沿途所有敌人，距离锁定在 {tide.minRange}–{tide.range}。抵达落点或撞墙时激起半径 {tide.radius} 的回涌浪潮，造成直击 {tide.surge}% 伤害，将敌人向浪心拉拢并减速 {tide.slow}%，持续 {tide.slowSec} 秒。",
            en: "Fires a piercing tidal spear to a cursor-locked distance ({tide.minRange}–{tide.range}). At the crest or a wall, an undertow of radius {tide.radius} deals {tide.surge}% of direct damage, draws enemies inward and slows them by {tide.slow}% for {tide.slowSec}s.",
        },
        tide: { range: 1080, minRange: 300, radius: 165, surge: .75, pull: 18, heavy: .25, slow: .25, slowSec: 1.5 },
        rarities: stormBarrels(8, 106, 42, 1.5, .235, { hp: 1.282051, speed: 1.45, recoil: 1.8, sizeRatio: .52, push: .14 }),
    },
    {
        ...spiral, id: "briarburst", rise: { range: 2, area: 1.5 }, bulletType: "briar", color: 37,
        name: { zh: "棘爆炮", en: "Briarburst" },
        description: {
            zh: "发射荆棘种弹，命中造成 {briar.direct}% 直伤并在目标或落点扎根棘囊，每件最多 {briar.limit} 枚，持续 {briar.duration} 秒。棘囊每 {briar.intervalSec} 秒脉冲伤害半径 {briar.radius} 内的敌人，累计 {briar.pulse}%。到期、超限、宿主阵亡或再被己方种弹命中范围内时爆裂，造成 {briar.burst}% 范围伤害并向四周射出 {briar.thorns} 枚飞棘，各飞 {briar.thornRange}、造成 {briar.thornShare}% 伤害，同目标最多中 {briar.thornLimit} 枚。",
            en: "Launches a bramble seed for {briar.direct}% impact damage, rooting a pod on the target or ground for {briar.duration}s (up to {briar.limit} per mount). It pulses enemies within {briar.radius} every {briar.intervalSec}s for {briar.pulse}% total. On expiry, cap, host death or a friendly seed impact nearby, it bursts for {briar.burst}% area damage and fires {briar.thorns} thorns ({briar.thornRange} range, {briar.thornShare}% each, max {briar.thornLimit} hits per target).",
        },
        briar: { range: 820, direct: .3, radius: 140, duration: 3.5, intervalSec: .7, pulse: .4, burst: .45, thorns: 6, thornRange: 280, thornSpeed: 1.75, thornShare: .35, thornLimit: 2, limit: 3 },
        rarities: stormBarrels(7, 88, 46, 1.8, .48, { hp: .641026, speed: 1.05, recoil: 1.2, sizeRatio: .68, push: .1 }),
    },
    {
        ...spiral, id: "fulminator", rise: { range: 2, area: 1.5 }, bulletType: "fulmin", color: 38,
        name: { zh: "霆击炮", en: "Fulminator" },
        description: {
            zh: "高速雷矢命中时向 {fulmin.arcReach} 内至多 {fulmin.jumps} 个敌人传导链电，各造成 {fulmin.arcShare}% 伤害，并为本炮积累一层蓄霆，脱战 {fulmin.decaySec} 秒后清空。满 {fulmin.charges} 层后下一发强化发射：直伤变为 {fulmin.overcharge} 倍，额外触发半径 {fulmin.blastRadius} 的雷震（{fulmin.blastShare}% 伤害），链电增至 {fulmin.overJumps} 跳、距离 {fulmin.overReach}、每跳 {fulmin.overArc}% 伤害。",
            en: "High-speed lightning bolts chain to up to {fulmin.jumps} enemies within {fulmin.arcReach} for {fulmin.arcShare}% damage, building a Resonance stack (clears after {fulmin.decaySec}s without hits). At {fulmin.charges} stacks, the next shot overcharges for ×{fulmin.overcharge} direct damage, a {fulmin.blastRadius}-radius shockwave ({fulmin.blastShare}%), and {fulmin.overJumps} chains reaching {fulmin.overReach} for {fulmin.overArc}% each.",
        },
        fulmin: { range: 960, charges: 3, decaySec: 6, jumps: 2, arcReach: 240, arcShare: .5, overcharge: 1.65, overJumps: 4, overReach: 300, overArc: .65, blastRadius: 150, blastShare: .55 },
        rarities: stormBarrels(8, 100, 42, 1.4, .55, { hp: .641026, speed: 1.55, recoil: 1.6, sizeRatio: .54, push: .14 }),
    },
    {
        ...spiral, id: "rimewheel", rise: { range: 2, area: 1.5 }, bulletType: "rime", color: 27,
        name: { zh: "霜轮炮", en: "Rimewheel" },
        description: {
            zh: "掷出霜刃飞轮，距离锁定在 {rime.minRange}–{rime.range}，去程穿透敌人造成 {rime.outShare}% 伤害。抵达落点或撞墙后悬停 {rime.hoverSec} 秒，每 {rime.tickSec} 秒切割半径 {rime.grindRadius} 内的敌人，造成 {rime.grindShare}% 伤害、附加 {rime.freeze} 冰冻值并减速 {rime.slow}%（持续 {rime.slowSec} 秒）。随后高速飞回，返程再造成 {rime.returnShare}% 伤害；收回前不可再发射。",
            en: "Throws a frost chakram to a locked distance ({rime.minRange}–{rime.range}), piercing enemies for {rime.outShare}% damage. At the apex or a wall it hovers for {rime.hoverSec}s, slicing within {rime.grindRadius} every {rime.tickSec}s for {rime.grindShare}% damage, {rime.freeze} freeze and a {rime.slow}% slow ({rime.slowSec}s), then snaps back for {rime.returnShare}% damage. Cannot refire until caught.",
        },
        rime: { range: 640, minRange: 200, hoverSec: 1.4, tickSec: .28, grindRadius: 115, outShare: .55, grindShare: .32, returnShare: .65, returnSpeed: 1.6, freeze: 14, slow: .3, slowSec: 1.2 },
        rarities: stormBarrels(7, 86, 48, 1.2, .155, { hp: 2, speed: 1.15, recoil: .8, sizeRatio: .78, push: .08 }),
    },
    {
        ...spiral, id: "sunflare", rise: { range: 2, area: 1.5 }, bulletType: "flare", color: 35,
        name: { zh: "日冕炮", en: "Sunflare" },
        description: {
            zh: "发射炽热日冕核心，飞行中每 {flare.auraIntervalSec} 秒灼伤周围半径 {flare.auraRadius} 内的敌人（{flare.auraShare}% 直伤）。命中目标、撞墙或飞满射程后留下日冕环，每件最多 {flare.limit} 个，{flare.delaySec} 秒后爆发，对半径 {flare.outerRadius} 内的敌人造成 {flare.novaShare}% 伤害；处于 {flare.innerRadius}–{flare.outerRadius} 外环带的目标额外受到 {flare.ringBonus}% 伤害。",
            en: "Fires an incandescent corona core that sears enemies within {flare.auraRadius} every {flare.auraIntervalSec}s ({flare.auraShare}% direct damage). On impact, a wall or max range it leaves a corona ring (max {flare.limit} per mount) that erupts after {flare.delaySec}s within {flare.outerRadius} for {flare.novaShare}% damage, plus {flare.ringBonus}% bonus damage in the {flare.innerRadius}–{flare.outerRadius} outer band.",
        },
        flare: { range: 1020, auraRadius: 115, auraIntervalSec: .24, auraShare: .18, delaySec: .45, innerRadius: 115, outerRadius: 230, novaShare: .85, ringBonus: .35, limit: 2 },
        rarities: stormBarrels(9, 110, 52, 2.2, .25, { hp: 2, speed: 1.1, recoil: 2.8, sizeRatio: .72, push: .24 }),
    },
    {
        ...anthill, id: "acidsprayer", rise: { range: 2, area: 1.5, vuln: 1.7777778 }, bulletType: "acid", color: 27,
        name: { zh: "蚁酸炮", en: "Acid Sprayer" },
        description: {
            zh: "向光标抛射蚁酸团（射程 {acid.minRange}–{acid.range}），落点造成 {acid.direct}% 溅射伤害并留下半径 {acid.radius} 的酸洼，每件最多 {acid.limit} 处，持续 {acid.duration} 秒。酸洼每 {acid.intervalSec} 秒伤害洼内敌人，累计造成 {acid.pool}% 伤害，并施加 {acid.vuln}% 易伤（不叠加）。",
            en: "Lobs an acid glob to the cursor ({acid.minRange}–{acid.range}), dealing {acid.direct}% splash damage and leaving a pool of radius {acid.radius} for {acid.duration}s (up to {acid.limit} per mount). Enemies inside take damage every {acid.intervalSec}s for {acid.pool}% total and suffer {acid.vuln}% Vulnerability (does not stack).",
        },
        acid: { range: 920, minRange: 160, radius: 135, direct: .35, duration: 3.2, intervalSec: .4, pool: 1, vuln: .18, limit: 3 },
        rarities: stormBarrels(7, 86, 48, 1.8, .525835, { speed: 1.15, recoil: 1.2, sizeRatio: .72, push: .08 }),
    },
    {
        ...anthill, id: "leafblade", rise: { range: 2 }, bulletType: "leaf", color: 37,
        name: { zh: "切叶炮", en: "Leafblade" },
        description: {
            zh: "发射宽 {leaf.span} 的缓慢锯齿叶片，飞行途中每 {leaf.sliceIntervalSec} 秒切割触及的敌人，每次造成 {leaf.sliceShare}% 伤害，同目标最多切割 {leaf.maxSlices} 次。叶片仅挡下敌方弹体，耐久为同档盾牌的 {leaf.guard}%，耗尽后碎裂。",
            en: "Fires a slow, serrated leaf {leaf.span} wide that slices enemies every {leaf.sliceIntervalSec}s for {leaf.sliceShare}% damage (up to {leaf.maxSlices} hits per target). Blocks enemy shots only, with {leaf.guard}% of a shield plate's health at this rarity, shattering when spent.",
        },
        leaf: { range: 760, span: 108, thickness: 38, sliceIntervalSec: .36, sliceShare: .65, maxSlices: 3, guard: .35 },
        rarities: stormBarrels(7, 88, 50, 1.9, .576395, { speed: .52, recoil: 1.1, sizeRatio: .9, push: .08 }),
    },
    {
        ...anthill, id: "pheromone", rise: { range: 2 }, bulletType: "pheromone", color: 28,
        name: { zh: "信息素炮", en: "Pheromone Gun" },
        description: {
            zh: "射出信息素针，命中标记目标 {pheromone.duration} 秒，全车最多标记 {pheromone.limit} 个目标（超限淘汰最早）。本车的无人机、自动炮塔与追踪弹优先攻击被标记者；被标记者对召唤物易伤，受到本车及同图小队成员召唤物（无人机、兵工厂小兵及小兵子弹、斗兽、小蚁等）的伤害提高 {pheromone.vuln}%，对玩家坦克为 {pheromone.tankVuln}%（多人标记不叠加）。",
            en: "Fires a pheromone dart that marks hit enemies for {pheromone.duration}s (up to {pheromone.limit} targets per tank, replacing the oldest). Your own drones, auto-turrets and homing shots prioritize marked targets. Marked targets gain summon vulnerability, taking {pheromone.vuln}% more damage from your and same-map squadmates' summons (drones, Factory minions and their shots, beasts, brood ants, etc.), or {pheromone.tankVuln}% against player tanks (does not stack across markers).",
        },
        pheromone: { range: 940, duration: 4, limit: 3, vuln: .3, tankVuln: .15 },
        rarities: stormBarrels(6, 90, 38, .8, .246914, { speed: 1.45, recoil: .8, sizeRatio: .56, push: .08 }),
    },
    {
        ...anthill, id: "broodcannon", rise: { range: 2 }, bulletType: "brood", color: 30,
        name: { zh: "孵化炮", en: "Brood Cannon" },
        description: {
            zh: "发射虫卵（距离锁定 {brood.minRange}–{brood.range}），直击造成 {brood.direct}% 伤害；落地后经 {brood.hatchSec} 秒孵出 {brood.spawn} 只小蚁，自动追咬 {brood.sight} 内敌人。每只小蚁最多存活 {brood.antLifeSec} 秒、撕咬 {brood.maxBites} 次（每次 {brood.biteShare}% 伤害），不挡友军，全车最多同时存在 {brood.limit} 只。",
            en: "Fires a brood egg to a locked distance ({brood.minRange}–{brood.range}), dealing {brood.direct}% on direct impact. After {brood.hatchSec}s on the ground it hatches {brood.spawn} short-lived ants that chase enemies within {brood.sight} without blocking allies. Each ant lasts up to {brood.antLifeSec}s and bites up to {brood.maxBites} times ({brood.biteShare}% each), capped at {brood.limit} ants per tank.",
        },
        brood: { range: 860, minRange: 180, direct: .2, hatchSec: .32, spawn: 2, limit: 8, antLifeSec: 5.5, antSpeed: 16, sight: 780, biteSec: .4, biteShare: .25, maxBites: 3, antHide: 2.5 },
        rarities: stormBarrels(8, 94, 52, 2, .705467, { hp: .641026, speed: 1.05, recoil: 1.6, sizeRatio: .68, push: .1 }),
    },
    {
        ...pyramid, id: "sundial", rise: { range: 2, area: 1.5 }, bulletType: "sundial", color: 35,
        name: { zh: "日晷炮", en: "Sundial" },
        description: {
            zh: "发射日晷针弹，锁定距离 {sundial.minRange}–{sundial.range}。命中敌人造成 {sundial.direct}% 伤害，在落点、命中处或墙边立起日晷，每件最多 {sundial.limit} 座。长 {sundial.radius} 的光针在 {sundial.sweepSec} 秒内绕行一周，按墙裁切，依次对范围内敌人造成 {sundial.sweep}% 伤害，每座对同一目标最多命中一次。",
            en: "Fires a gnomon bolt to a locked distance ({sundial.minRange}–{sundial.range}). Direct hits deal {sundial.direct}% damage and raise a sundial on impact, at the target point or against a wall (max {sundial.limit} per mount). Its {sundial.radius}-unit light needle sweeps one full turn over {sundial.sweepSec}s, clipped by walls, dealing {sundial.sweep}% damage at most once per target.",
        },
        sundial: { range: 960, minRange: 220, direct: .25, radius: 230, beamWidth: 28, sweepSec: 1.6, sweep: 1, limit: 2 },
        rarities: stormBarrels(8, 102, 46, 1.8, .395062, { hp: 1.282051, speed: 1.35, recoil: 1.6, sizeRatio: .58, push: .14 }),
    },
    {
        ...pyramid, id: "bandage", rise: { range: 2, area: 1.5 }, bulletType: "bandage", color: 36,
        name: { zh: "缠带炮", en: "Bandage Gun" },
        description: {
            zh: "射出缠带卷命中敌人，并将周围 {bandage.linkRadius} 内未隔墙的敌人一同缠住，每车最多连接 {bandage.maxTargets} 个目标，持续 {bandage.duration} 秒；超出 {bandage.breakRange}、隔墙或阵亡即断开。其中任意目标受到本车直接武器伤害时，按 {bandage.share}% 均分给其余相连目标；分摊伤害不再分摊，也不触发元素附着。",
            en: "Fires a bandage roll that binds the struck enemy with nearby unblocked foes within {bandage.linkRadius}, linking up to {bandage.maxTargets} targets per tank for {bandage.duration}s. Links break beyond {bandage.breakRange}, behind walls or on death. Direct weapon damage from your tank to a bound target splits {bandage.share}% evenly across the rest; shared damage cannot re-share or apply elements.",
        },
        bandage: { range: 880, linkRadius: 300, breakRange: 520, duration: 4.5, share: .36, maxTargets: 3 },
        rarities: stormBarrels(7, 92, 44, 1.2, .390946, { hp: .641026, speed: 1.35, recoil: 1, sizeRatio: .54, push: .1 }),
    },
    {
        ...pyramid, id: "scarabgun", rise: { range: 2, area: 1.5 }, bulletType: "scarab", color: 29,
        name: { zh: "圣甲炮", en: "Scarab Gun" },
        description: {
            zh: "射出机械圣甲虫，命中造成 {scarab.direct}% 伤害并附着目标；{scarab.fuseSec} 秒后或在宿主阵亡时立即爆开，对半径 {scarab.blastRadius} 内敌人造成 {scarab.burst}% 伤害，并跳向 {scarab.hopRange} 内最近的另一名未命中敌人。最多跳转 {scarab.hops} 次，每次跳转伤害为初始的 {scarab.hopShare}%，同一只圣甲虫不重复命中同一目标。",
            en: "Launches a mechanical scarab that deals {scarab.direct}% damage on impact and latches onto the target. After {scarab.fuseSec}s or on host death it bursts within {scarab.blastRadius} for {scarab.burst}% damage and leaps to the nearest unhit enemy within {scarab.hopRange}. Hops up to {scarab.hops} times at {scarab.hopShare}% damage; each scarab hits any target at most once.",
        },
        scarab: { range: 900, direct: .3, fuseSec: .55, blastRadius: 110, burst: .7, hops: 3, hopRange: 320, hopShare: .8, hopSpeed: 1.5, limit: 4 },
        rarities: stormBarrels(7, 88, 46, 1.5, .668724, { hp: .641026, speed: 1.2, recoil: 1.1, sizeRatio: .62, push: .12 }),
    },
    {
        ...pyramid, id: "hourglass", rise: { range: 2 }, bulletType: "hourglass", color: 27,
        name: { zh: "沙漏炮", en: "Hourglass Gun" },
        description: {
            zh: "发射时沙印记，命中造成直接伤害并标记目标 {hourglass.windowSec} 秒，每车同时最多标记 {hourglass.limit} 个目标。期间记录本车炮管对该目标造成的直接伤害（重放、缠带分摊、反伤、持续伤害与元素反应不计入），到期后按 {hourglass.replay}% 重放一次，上限为本炮单发伤害的 {hourglass.cap} 倍。",
            en: "Fires a temporal seal that deals direct damage and marks the target for {hourglass.windowSec}s (up to {hourglass.limit} marked targets per tank). Records direct barrel damage from your tank (excluding replay, bandage share, reflection, damage over time and elemental reactions), then replays {hourglass.replay}% once on expiry, capped at ×{hourglass.cap} this gun's shot damage.",
        },
        hourglass: { range: 920, windowSec: 2.5, replay: .35, cap: 1.4, limit: 2 },
        rarities: stormBarrels(9, 108, 50, 2, .330688, { hp: 1.282051, speed: 1.25, recoil: 2.2, sizeRatio: .64, push: .18 }),
    },
    {
        ...pyramid, exclusive: "case", id: "frostshard", rise: { range: 2 }, bulletType: "frostshard", color: 27,
        name: { zh: "凛晶散射炮", en: "Cryo Prism" },
        description: {
            zh: "发射大型高速冰晶弹（射程 {frostshard.range}），命中目标或抵达尽头后向前方 ±{frostshard.spreadDeg}° 迸裂 {frostshard.shards} 枚穿透冰片（每枚 {frostshard.shardShare}% 伤害，射程 {frostshard.shardRange}）；每枚冰片命中或抵达尽头时还会再次向 ±{frostshard.subSpreadDeg}° 迸裂 {frostshard.subShards} 枚次级穿透冰片（每枚 {frostshard.subShare}% 伤害，射程 {frostshard.subRange}），各级碎片均可对同一目标造成伤害，并附加 {frostshard.freeze} 冰冻值、{frostshard.slow}% 减速（持续 {frostshard.slowSec} 秒）与 {frostshard.frostbiteSec} 秒彻骨（目标无法免疫冰冻）。受磨损度加成。",
            en: "Fires a large high-speed cryo crystal (range {frostshard.range}) that shatters forward across ±{frostshard.spreadDeg}° into {frostshard.shards} piercing ice shards ({frostshard.shardShare}% each, range {frostshard.shardRange}). Each shard shatters once more across ±{frostshard.subSpreadDeg}° into {frostshard.subShards} piercing sub-shards ({frostshard.subShare}% each, range {frostshard.subRange}); shards can damage the same target and inflict {frostshard.freeze} Freeze, {frostshard.slow}% Slow for {frostshard.slowSec}s, and {frostshard.frostbiteSec}s Frostbite (disables Freeze immunity). Scaled by Wear Float.",
        },
        frostshard: { range: 860, shards: 3, spreadDeg: 22, shardRange: 240, shardSpeed: 1.45, shardShare: .22, subShards: 3, subSpreadDeg: 24, subRange: 190, subShare: .12, slow: .25, slowSec: 1.8, freeze: 16, frostbiteSec: 6 },
        rarities: stormBarrels(7, 94, 48, 1.35, .32, { hp: .96, speed: 1.42, recoil: 1.1, sizeRatio: .84, push: .12 }),
    },
    {
        ...pyramid, exclusive: "case", id: "voltpulse", rise: { range: 2, area: 1.5 }, bulletType: "voltpulse", color: 27,
        name: { zh: "电球磁炮", en: "Volt Orb" },
        description: {
            zh: "发射匀速推进的蓝绿色闪电球（射程 {voltpulse.range}），无限穿透沿途所有敌人造成直击雷伤；飞行期间每 {voltpulse.zapIntervalSec} 秒持续电击半径 {voltpulse.zapRadius} 内至多 {voltpulse.maxTargets} 名附近敌人（每次 {voltpulse.zapShare}% 雷伤）。受磨损度加成。",
            en: "Launches a steady teal-cyan lightning orb (range {voltpulse.range}) with infinite pierce through every enemy in its path. In flight, it zaps up to {voltpulse.maxTargets} nearby enemies within {voltpulse.zapRadius} every {voltpulse.zapIntervalSec}s ({voltpulse.zapShare}% Lightning damage each). Scaled by Wear Float.",
        },
        voltpulse: { range: 920, zapRadius: 155, zapIntervalSec: .24, zapShare: .28, maxTargets: 4 },
        rarities: stormBarrels(7, 94, 46, 1.38, .25, { hp: 1.282051, speed: .84, recoil: .85, sizeRatio: .78, push: .06 }),
    },
    {
        ...pyramid, exclusive: "case", id: "pyrocore", rise: { range: 2, area: 1.5 }, bulletType: "pyrocore", color: 41,
        name: { zh: "热核重炮", en: "Nuke Core" },
        description: {
            zh: "发射热核重弹（射程 {pyrocore.range}），命中目标、撞墙或抵达射程尽头时引爆半径 {pyrocore.startRadius} 的初始核爆（{pyrocore.directShare}% 火伤），并在原地展开持续 {pyrocore.durationSec} 秒、半径逐渐扩散至 {pyrocore.maxRadius} 的辐射火环；每 {pyrocore.intervalSec} 秒造成 {pyrocore.tickShare}% 持续火伤，敌人在范围内停留越久伤害越高（每跳 +{pyrocore.rampPerTick}%，最高 +{pyrocore.maxRamp}%）。受磨损度加成。",
            en: "Fires a thermonuclear warhead (range {pyrocore.range}) that detonates on hit, wall, or max range for {pyrocore.directShare}% Fire blast damage in {pyrocore.startRadius} radius, leaving an expanding nuclear zone for {pyrocore.durationSec}s growing to {pyrocore.maxRadius}. Pulses every {pyrocore.intervalSec}s for {pyrocore.tickShare}% Fire damage, ramping +{pyrocore.rampPerTick}% per consecutive pulse stayed inside (up to +{pyrocore.maxRamp}%). Scaled by Wear Float.",
        },
        pyrocore: { range: 920, startRadius: 95, maxRadius: 255, durationSec: 8, intervalSec: .08, directShare: .55, tickShare: .04, rampPerTick: .06, maxRamp: 3.0 },
        rarities: stormBarrels(8, 106, 52, 2.05, .12, { hp: 1.282051, speed: 1.05, recoil: 2.3, sizeRatio: .78, push: .24 }),
    },
    {
        ...pyramid, exclusive: "case", id: "hydrojet", rise: { range: 2, area: 1.5 }, bulletType: "hydrojet", color: 27,
        name: { zh: "急流穿刺炮", en: "Torrent Rail" },
        description: {
            zh: "发射高压水矢（射程 {hydrojet.range}），笔直贯穿至多 {hydrojet.pierce} 个目标并在末段爆开半径 {hydrojet.splashRadius} 的水压激溅（{hydrojet.splashShare}% 伤害）；飞行沿途留下宽 {hydrojet.trailWidth}、持续 {hydrojet.trailDurationSec} 秒的激流水带，每 {hydrojet.trailIntervalSec} 秒造成一次水伤（全程共 {hydrojet.trailDamage}% 直击伤害，重叠取最强）；所有水击命中均附加 {hydrojet.elemVulnSec} 秒 {hydrojet.elemVuln}% 元素易伤（仅对元素伤害生效，不加成物理伤害）。受磨损度加成。",
            en: "Fires a pressurized hydro spear (range {hydrojet.range}) piercing up to {hydrojet.pierce} targets and bursting in an {hydrojet.splashRadius}-radius splash ({hydrojet.splashShare}% damage), while leaving a {hydrojet.trailWidth}-wide rushing water trail for {hydrojet.trailDurationSec}s dealing Water damage every {hydrojet.trailIntervalSec}s ({hydrojet.trailDamage}% total direct damage; strongest overlap applies). Every hydro hit inflicts {hydrojet.elemVuln}% Elemental Vulnerability (non-physical) for {hydrojet.elemVulnSec}s. Scaled by Wear Float.",
        },
        hydrojet: { range: 980, pierce: 2, splashRadius: 95, splashShare: .35, trailWidth: 66, trailDurationSec: 2.6, trailIntervalSec: .32, trailDamage: 1.1, elemVuln: .30, elemVulnSec: 4 },
        rarities: stormBarrels(7, 102, 48, 1.25, .34, { hp: .96, speed: 1.55, recoil: 1.1, sizeRatio: .84, push: .14 }),
    },
    {
        ...pyramid, exclusive: "case", id: "quakeround", rise: { range: 2 }, bulletType: "quakeround", color: 29,
        name: { zh: "碎星重锤炮", en: "Meteor Breaker" },
        description: {
            zh: "发射岩核重击炮弹（射程 {quakeround.range}），造成重击岩伤，完全无视目标防御点与元素抗性，并对护盾与甲片额外造成 +{quakeround.shieldBonus}% 伤害。受磨损度加成。",
            en: "Fires a Heavy Blow earth core (range {quakeround.range}) that completely ignores target Defense Points and elemental resistance, while dealing +{quakeround.shieldBonus}% bonus damage to Shields and plates. Scaled by Wear Float.",
        },
        quakeround: { range: 860, shieldBonus: .45 },
        rarities: stormBarrels(8, 100, 52, 1.65, .22, { hp: 1.282051, speed: 1.18, recoil: 2.2, sizeRatio: .74, push: .28 }),
    },
    {
        ...pyramid, exclusive: "case", id: "briarneedle", rise: { range: 2, area: 1.5 }, bulletType: "briarneedle", color: 37,
        name: { zh: "唤藤炮", en: "Vine Lasher" },
        description: {
            zh: "发射藤种草矢（射程 {briarneedle.range}），命中目标造成 {briarneedle.directShare}% 直击草伤，并在命中处召唤一株持续 {briarneedle.durationSec} 秒的荆棘藤蔓，每 {briarneedle.intervalSec} 秒同时抽击半径 {briarneedle.attackRadius} 内至多 {briarneedle.maxTargets} 名附近敌人（每次 {briarneedle.lashShare}% 草伤）。受磨损度加成。",
            en: "Fires a vine seed dart (range {briarneedle.range}) dealing {briarneedle.directShare}% direct Grass damage on hit and sprouting a thorny vine at the impact point for {briarneedle.durationSec}s that simultaneously lashes up to {briarneedle.maxTargets} nearby enemies within {briarneedle.attackRadius} every {briarneedle.intervalSec}s ({briarneedle.lashShare}% Grass damage each). Scaled by Wear Float.",
        },
        briarneedle: { range: 880, attackRadius: 210, durationSec: 6, intervalSec: .48, directShare: .55, lashShare: .34, maxTargets: 3 },
        rarities: stormBarrels(6, 92, 48, 1.32, .24, { hp: .96, speed: 1.42, recoil: .85, sizeRatio: .84, push: .1 }),
    },
    {
        ...pyramid, exclusive: "case", id: "galereaver", rise: { range: 2, area: 1.5 }, bulletType: "galereaver", color: 36,
        name: { zh: "罡风刃炮", en: "Gale Cutter" },
        description: {
            zh: "发射高速月牙风刃（射程 {galereaver.range}），贯穿沿途敌人各造成全额风伤，并以半径 {galereaver.pullRadius} 的尾流轻度牵引周围可推动怪物聚拢，高效触发扩散。受磨损度加成。",
            en: "Launches a high-speed crescent gale blade (range {galereaver.range}) piercing every enemy once for full Wind damage while gently pulling nearby movable mobs within {galereaver.pullRadius} to cluster Swirls. Scaled by Wear Float.",
        },
        galereaver: { range: 880, pullRadius: 125, pull: 14, heavy: .25 },
        rarities: stormBarrels(7, 90, 48, 1.30, .24, { hp: 1.282051, speed: 1.42, recoil: 1.0, sizeRatio: .76, push: .1 }),
    },
];

export const WEAPONS: readonly WeaponDef[] = written.map(w => tuned(w, RELEASED[w.id]));

export const writtenWeapon = (id: WeaponId) => written.find(w => w.id === id);
export const usableTuning = (input: unknown): Tuning => cleanTuning(input, writtenWeapon);

export let tuningRevision = 0;

/** Puts other factors in force, for the Sandbox. The definitions stay the same objects, so that whoever looks a weapon up finds them. */
export function retune(tuning: Tuning): void {
    for (const [i, w] of written.entries()) Object.assign(WEAPONS[i], tuned(w, tuning[w.id]));
    tuningRevision++;
}

export const STANDARD_WEAPONS = WEAPONS.filter(w => !w.exclusive);
export const BOUNTY_WEAPONS = WEAPONS.filter(w => !w.exclusive || w.exclusive === "colosseum");

export const WEAPON_BY_ID: Readonly<Record<WeaponId, WeaponDef>> = Object.fromEntries(
    WEAPONS.map((w) => [w.id, w])
) as Readonly<Record<WeaponId, WeaponDef>>;

const rangedParams = [
    "pin", "capacitor", "wire", "rail", "torpedo", "anchor", "drill", "disc", "breaker", "crucible",
    "split", "slag", "cinder", "heat", "recast", "tide", "briar", "fulmin", "rime", "flare", "acid", "leaf",
    "pheromone", "brood", "sundial", "bandage", "scarab", "hourglass", "net",
    "frostshard", "voltpulse", "pyrocore", "hydrojet", "quakeround", "briarneedle", "galereaver",
] as const;

/** Resolve a single rarity from the current, possibly retuned, catalogue. */
export function atRarity(def: WeaponDef, rarity: Rarity): WeaponDef {
    const { rise } = def;
    if (!rise || rarity === 0) return def;
    const at = (top: number) => 1 + (top - 1) * rarity / 7;
    const scale = (base: number, top?: number) => top === undefined ? base : Math.round(base * at(top) * 1e5) / 1e5;
    if (def.acid && rise.vuln !== undefined) {
        def = { ...def, acid: { ...def.acid, vuln: scale(def.acid.vuln, rise.vuln) } };
    }
    if (def.breaker) {
        const { dp, tankDp, hardness } = def.breaker;
        def = { ...def, breaker: { ...def.breaker, dp: scale(dp, rise.dp), tankDp: scale(tankDp, rise.tankDp), hardness: scale(hardness, rise.hardness) } };
    }
    if (rise.area !== undefined) {
        const area = (base: number) => Math.round(base * at(rise.area!));
        if (def.field) def = { ...def, field: { ...def.field, radius: area(def.field.radius) } };
        if (def.net) def = { ...def, net: { ...def.net, radius: area(def.net.radius) } };
        if (def.pin) def = { ...def, pin: { ...def.pin, radius: area(def.pin.radius), link: area(def.pin.link) } };
        if (def.sonic) def = { ...def, sonic: { ...def.sonic, reach: area(def.sonic.reach) } };
        if (def.wind) def = { ...def, wind: { ...def.wind, width: area(def.wind.width), reach: area(def.wind.reach) } };
        if (def.capacitor) def = { ...def, capacitor: { ...def.capacitor, radius: area(def.capacitor.radius) } };
        if (def.wire) def = { ...def, wire: { ...def.wire, gap: area(def.wire.gap), spread: area(def.wire.spread) } };
        if (def.torpedo) def = { ...def, torpedo: { ...def.torpedo, radius: area(def.torpedo.radius) } };
        if (def.anchor) def = { ...def, anchor: { ...def.anchor, radius: area(def.anchor.radius), max: area(def.anchor.max) } };
        if (def.mine) def = { ...def, mine: { ...def.mine, radius: area(def.mine.radius), sense: area(def.mine.sense), chain: area(def.mine.chain) } };
        if (def.drill) def = { ...def, drill: { ...def.drill, radius: area(def.drill.radius) } };
        if (def.fog) def = { ...def, fog: { ...def.fog, radius: area(def.fog.radius) } };
        if (def.crucible) def = { ...def, crucible: { ...def.crucible, radius: area(def.crucible.radius) } };
        if (def.slag) def = { ...def, slag: { ...def.slag, width: area(def.slag.width) } };
        if (def.cinder) def = { ...def, cinder: { ...def.cinder, radius: area(def.cinder.radius) } };
        if (def.tide) def = { ...def, tide: { ...def.tide, radius: area(def.tide.radius) } };
        if (def.briar) def = { ...def, briar: { ...def.briar, radius: area(def.briar.radius), thornRange: area(def.briar.thornRange) } };
        if (def.fulmin) def = { ...def, fulmin: { ...def.fulmin, blastRadius: area(def.fulmin.blastRadius), arcReach: area(def.fulmin.arcReach), overReach: area(def.fulmin.overReach) } };
        if (def.rime) def = { ...def, rime: { ...def.rime, grindRadius: area(def.rime.grindRadius) } };
        if (def.flare) def = { ...def, flare: { ...def.flare, auraRadius: area(def.flare.auraRadius), innerRadius: area(def.flare.innerRadius), outerRadius: area(def.flare.outerRadius) } };
        if (def.acid) def = { ...def, acid: { ...def.acid, radius: area(def.acid.radius) } };
        if (def.sundial) def = { ...def, sundial: { ...def.sundial, radius: area(def.sundial.radius) } };
        if (def.bandage) def = { ...def, bandage: { ...def.bandage, linkRadius: area(def.bandage.linkRadius), breakRange: area(def.bandage.breakRange) } };
        if (def.scarab) def = { ...def, scarab: { ...def.scarab, blastRadius: area(def.scarab.blastRadius), hopRange: area(def.scarab.hopRange) } };
        if (def.voltpulse) def = { ...def, voltpulse: { ...def.voltpulse, zapRadius: area(def.voltpulse.zapRadius) } };
        if (def.pyrocore) def = { ...def, pyrocore: { ...def.pyrocore, startRadius: area(def.pyrocore.startRadius), maxRadius: area(def.pyrocore.maxRadius) } };
        if (def.hydrojet) def = { ...def, hydrojet: { ...def.hydrojet, splashRadius: area(def.hydrojet.splashRadius), trailWidth: area(def.hydrojet.trailWidth) } };
        if (def.briarneedle) def = { ...def, briarneedle: { ...def.briarneedle, attackRadius: area(def.briarneedle.attackRadius) } };
        if (def.galereaver) def = { ...def, galereaver: { ...def.galereaver, pullRadius: area(def.galereaver.pullRadius) } };
    }
    if (rise.range === undefined) return def;
    const factor = at(rise.range);
    for (const key of rangedParams) {
        const params = def[key];
        if (params) return { ...def, [key]: { ...params, range: Math.round(params.range * factor) } };
    }
    if (def.laser) return { ...def, laser: { ...def.laser, reach: Math.round(def.laser.reach * factor) } };
    if (def.arc && def.autoTargetRange !== undefined) {
        return { ...def, autoTargetRange: Math.round(def.autoTargetRange * factor), arc: { ...def.arc, reach: Math.round(def.arc.reach * factor) } };
    }
    // Life is a time multiplier. Rounding it would discard fractional ticks.
    const row = def.rarities[rarity];
    if (!row) return def;
    const rarities = def.rarities.slice();
    rarities[rarity] = { ...row, barrels: row.barrels.map(b => ({ ...b, life: b.life * factor })) };
    return { ...def, rarities };
}
