import { CORE_BY_ID, type CoreId } from "../catalog/cores";
import { WEAPON_BY_ID, atRarity, torpedoRamp, type WeaponId, type Rarity } from "../catalog/weapons";
import { BASE_BODY_RADIUS, computeEffectiveFieldFactor, computeWeaponBarrels } from "./geometry";
import type { LoadoutWeapon, StatTuple } from "./schema";
import { HEALTH_GROWTH, VISION_PER_LEVEL, talentEffects, type TalentRules } from "../catalog/talentTree";
import { firePoints, loadoutFP } from "./cost";
import { modelFactor, projectileSpeedFactor, tankModel, type TankModel } from "../catalog/models";
import { combatLevel, damageRarity, DEFAULT_TANK_LEVEL, expedition, highestBarrel, pvp, type Multipliers } from "../catalog/multipliers";
import { EXPEDITION } from "../catalog/expedition";
import { temperBaseDpBonus, temperHpScale, temperPassiveScale } from "../catalog/temper";
import { wearStatMultipliers } from "../catalog/weaponCases";
import { programFP } from "../program/cost";

/** Server simulation tick rate (25 TPS, 40 ms per tick). */
export const SERVER_TPS = 25;

/** Server TankBody default base health before level and MaxHealth stat scaling. */
const BASE_TANK_HEALTH = 50;
/** Server LivingEntity/ObjectEntity friction factor per tick (`-0.1 * v`). */
const PHYSICS_FRICTION = 0.1;
/** The body damage of a tank without talents. */
const BODY_DAMAGE = 5;
/** Ticks between two moments of a Repair Beam at the basic reload. */
export const BEAM_BEAT = 7.5;

export interface TankComputedStats {
    readonly level: number;
    readonly lockedHealth: number;
    readonly maxHealth: number;
    readonly regenPerTick: number;
    readonly regenPerSec: number;
    readonly bodyDamage: number;
    readonly bodyDamageBonus: number;
    /** Exact `cameraData.movementSpeed` acceleration per tick. */
    readonly movementSpeed: number;
    /** Steady-state max velocity in world units per tick (`movementSpeed / 0.1`). */
    readonly maxSpeedPerTick: number;
    /** Steady-state max velocity in world units per second (`maxSpeedPerTick * 25`). */
    readonly maxSpeedPerSec: number;
    /** Tank base reload period in ticks (`15 * 0.914^reloadStat`). */
    readonly reloadTicks: number;
    /** Effective field factor (`core.fieldFactor * min weapon scope`). */
    readonly fieldFactor: number;
    /** Exact `cameraData.FOV` at `level`. */
    readonly fov: number;
    /** World body radius (`50 * core.sizeMul * 1.01^(level - 1)`). */
    readonly bodyRadius: number;
    readonly baseDefensePoints: number;
    readonly knockbackFactor: number;
}

export interface WeaponComputedStats {
    readonly kind: WeaponId;
    readonly rarity: Rarity;
    readonly mountType: "barrel" | "turret" | "body";
    readonly fp: number;
    readonly footprint: number;
    readonly scope: number;
    /** Number of coaxial barrel layers (e.g. 2/3 for Hunter, 3/5 for Streamliner, 0 for body). */
    readonly barrelLayers: number;
    /** Shots that leave a barrel at once, each with `damagePerShot`. */
    readonly volley: number;
    /** How often one shot hits the same target: twice when it comes back. */
    readonly passes: number;
    /** What the damage of a shot grows to on its way, as a multiple of `damagePerShot`. */
    readonly damageGrowth: number;
    /** Exact `projectile.damagePerTick` per shot / per drone, or null for body modules. */
    readonly damagePerShot: number | null;
    /** Exact `projectile.healthData.maxHealth` (penetration pool) per shot / drone, or null for body modules. */
    readonly penetration: number | null;
    /** Reload period per barrel layer in ticks (`tankReloadTicks * layer.reload`), or null for body modules. */
    readonly reloadTicks: number | null;
    /** Shots per second from a single barrel layer (`25 / reloadTicks`), or null for body modules. */
    readonly fireRatePerSec: number | null;
    /** Combined shots per second across all coaxial layers (`barrelLayers * fireRatePerSec`), or null for body modules. */
    readonly totalFireRatePerSec: number | null;
    /** Exact `barrel.bulletAccel` (`(20 + 3 * bulletSpeedStat) * layer.speed`), or null for body modules. */
    readonly bulletAccel: number | null;
    /** Expected initial speed (`baseSpeed` mean without random scatter) in units/tick, or null for body modules. */
    readonly bulletInitialSpeed: number | null;
    /** Representative travel speed in units/tick (cruise `bulletAccel`, or `bulletInitialSpeed` for traps), or null for body modules. */
    readonly bulletSpeedPerTick: number | null;
    /** Representative travel speed in units/sec (`bulletSpeedPerTick * 25`), or null for body modules. */
    readonly bulletSpeedPerSec: number | null;
    /** Projectile lifetime in ticks (`Infinity` for permanent drones, `null` for body modules). */
    readonly lifeTicks: number | null;
    /** Expected active flight distance in world units (or AI engage range for autonomous drones; `null` for controlled drones / body modules). */
    readonly range: number | null;
    /** AI detection radius in world units for auto turrets and drones, if applicable. */
    readonly autoTargetRange: number | null;
    /** Max concurrent drones/minions for drone-type weapons, or null otherwise. */
    readonly droneCount: number | null;
    /** Sum of per-layer recoil multipliers across all layers. */
    readonly recoil: number;
    /** Bonus tank body damage added by body modules (0 for non-body weapons). */
    readonly bodyDamageBonus: number;
    /** What a Repair Beam heals per second in PvP, or null for every other weapon. */
    readonly healPerSec: number | null;
    /** The share of its mate's maximum health that it restores per second in the Expedition, before the cap. */
    readonly healShare: number | null;
    /**
     * All that one shot, blast, bite or drone does to a Square of the weapon's rarity, whose touch wears it down. The training
     * dummies are such Squares. Without what its damage grows to in flight; at the full draw for an Arbalest.
     */
    readonly shotDamage: number;
    /** How many hits that is, each with the whole damage. 0 for body modules and Shield Plates. */
    readonly hits: number;
    /** The same per second while it fires without a pause and every shot hits, with poison, fire and the guns of all minions. */
    readonly damagePerSec: number;
    /** What the fire of a Flamethrower does per second after it, or null for every other weapon. */
    readonly burnPerSec: number | null;
    /** What one shot of a Venom Sprayer adds over `sec` seconds, or null for every other weapon. */
    readonly poison: { readonly damage: number; readonly sec: number } | null;
    /** The gun of a minion or the rear one of a rocket: what one of its shots does, and how many it fires per second. */
    readonly gun: { readonly shotDamage: number; readonly fireRatePerSec: number } | null;
    /** What a Shield Plate takes before it breaks, or null for every other weapon. */
    readonly plateHealth: number | null;
}

export interface LoadoutRecoil {
    /** Tank-local velocity in units per second: +x forward, +y right. */
    readonly x: number;
    readonly y: number;
    readonly strength: number;
    /** Distinguishes opposing barrels that cancel from a loadout with no sustained fire. */
    readonly hasBarrels: boolean;
}

/** Effective recoil multiplier from talents & tank model; recoil reductions never diminish Thrusters. */
export function recoilFactor(
    rules: Readonly<Partial<TalentRules>>,
    model: TankModel | null,
    isThruster = false,
): number {
    const raw =
        (1 + (rules.brace?.recoil ?? 0) / 100) *
        (1 - (rules.gimbal?.recoil ?? 0) / 100) *
        modelFactor(model, "recoil");
    return isThruster ? Math.max(1, raw) : raw;
}

/** Mean velocity from holding fire. At steady state friction balances the mean impulse per tick. */
export function loadoutRecoil(weapons: readonly LoadoutWeapon[], talents: readonly string[]): LoadoutRecoil {
    const { lines, rules } = talentEffects(talents);
    const tankReload = computeTankReloadTicks(lines.reload);
    const model = tankModel(weapons);
    const baseScale = 2 * SERVER_TPS / PHYSICS_FRICTION;
    let x = 0, y = 0, hasBarrels = false;
    for (const weapon of weapons) {
        const def = WEAPON_BY_ID[weapon.kind];
        // Bays and factories stop when full; programmable barrels fire from their program. Turrets and body modules have no placed barrel layers.
        if (def?.kind === "drone" || weapon.kind === "etched") continue;
        const scale = baseScale * recoilFactor(rules, model, def?.kind === "thruster");
        for (const { placement, layer } of computeWeaponBarrels(weapon)) {
            hasBarrels = true;
            // ShootCycle starts the Laser's reload at the start of its charge. A volley kicks only once.
            const speed = scale * layer.recoil / (tankReload * layer.reload + (def.draw?.ticks ?? 0));
            x -= Math.cos(placement.angleRad) * speed;
            y -= Math.sin(placement.angleRad) * speed;
        }
    }
    return { x, y, strength: Math.hypot(x, y), hasBarrels };
}

/** The eight stats the server's engine works with. Talents do not touch bullet damage: it depends on the barrel only. */
export function talentStats(talents: Iterable<string>): StatTuple {
    const { regeneration, health, ramming, bulletSpeed, penetration, reload, movement } = talentEffects(talents).lines;
    return [regeneration, health, ramming, bulletSpeed, penetration, 7, reload, movement];
}

/** How often a shot hits a unit when its penetration lasts for so many touches: the last one does its whole damage too. */
export function fullHits(touches: number): number {
    return Math.max(1, Math.ceil(touches - 1e-6));
}

/** A tank's penetration before the barrel's factor, by its level of penetration. */
export function basePenetration(level: number): number {
    return 7.8 + 0.67 * level;
}

/** Tank base reload period in ticks matching `TankBody.calculateStatData()`. */
export function computeTankReloadTicks(reloadStat: number): number {
    return 15 * Math.pow(0.914, reloadStat);
}

export function tankMaxHealth(level: number, stat: number, hpMul: number, healthScale: number, lockedHealth: number, base = BASE_TANK_HEALTH) {
    return (base + 2 * (level - 1)) * HEALTH_GROWTH ** stat * hpMul * healthScale * (1 - lockedHealth);
}

/** Ramming bonus added by a body module at `rammingStat` levels. */
export function bodyModuleRamBonus(
    baseBodyDamage: number,
    rarity: Rarity,
    rammingStat: number,
    mode: Multipliers = expedition,
): number {
    if (!baseBodyDamage) return 0;
    const base = baseBodyDamage * mode.damage[rarity];
    return mode.ram ? base * mode.ram.spikes * (BODY_DAMAGE + rammingStat) / BODY_DAMAGE : base;
}

/** A pure rammer's spikes count for its hull and core plates even without a gun. */
export function hullRarity(weapons: readonly Pick<LoadoutWeapon, "kind" | "rarity" | "etched">[]): Rarity {
    let rarity = highestBarrel(weapons);
    for (const w of weapons) if (w.kind === "spikes" && w.rarity > rarity) rarity = w.rarity;
    return rarity;
}

export function plateInterceptDamage(kind: keyof typeof EXPEDITION.plateDamage, rarity: Rarity, temper = 0): number {
    return EXPEDITION.plateDamage[kind] * expedition.damage[rarity] * (kind === "shieldplate" ? 1 : temperPassiveScale(temper));
}

/** Hull and Spiked Armor ramming damage against non-projectile targets, shared with `TankBody.calculateStatData`. */
export function tankRamDamage(
    level: number,
    rammingStat: number,
    weapons: readonly Pick<LoadoutWeapon, "kind" | "rarity" | "etched">[],
    mode: Multipliers = expedition,
): { readonly total: number; readonly bonus: number } {
    const rarity = hullRarity(weapons);
    let bonus = 0;
    for (const w of weapons) {
        const def = WEAPON_BY_ID[w.kind];
        if (!def || def.mountType !== "body") continue;
        const raw = def.rarities[w.rarity]?.bodyDamage ?? 0;
        if (raw) bonus += bodyModuleRamBonus(raw, w.rarity, rammingStat, mode);
    }
    const hullScale = mode.ram ? Math.max(mode.body(level), mode.ram.hull * mode.damage[rarity]) : mode.body(level);
    const hull = (BODY_DAMAGE + rammingStat) * hullScale;
    return { total: hull + bonus, bonus };
}

/**
 * Simulate discrete DiepCustom projectile flight distance (world units) from spawnTick to lifeLength,
 * matching `Bullet.tick` + `ObjectEntity.applyPhysics` (friction 0.1 per tick).
 */
export function simulateProjectileRange(
    initialSpeed: number,
    cruiseAccel: number,
    lifeTicks: number,
    rocketTankReloadTicks?: number
): number {
    if (!Number.isFinite(lifeTicks) || lifeTicks <= 0) return 0;
    const totalTicks = Math.ceil(lifeTicks);
    let dist = 0;
    let v = 0;

    // Rocket rear thruster state (mirrors Rocket.ts + ShootCycle)
    const isRocket = typeof rocketTankReloadTicks === "number" && rocketTankReloadTicks > 0;
    const thruster = WEAPON_BY_ID.rocket.gun!;
    const thrusterReload = isRocket ? rocketTankReloadTicks * thruster.reload : 0;
    let thrusterPos = thrusterReload;

    for (let k = 1; k <= totalTicks; k++) {
        // ObjectEntity.applyPhysics() runs at start of tick via super.tick()
        if (Math.abs(v) < 0.01) v = 0;
        dist += v;
        v *= 1 - PHYSICS_FRICTION;

        // Bullet.tick(): tick === spawnTick + 1 adds baseSpeed; subsequent ticks call maintainVelocity(baseAccel)
        if (k === 1) {
            v += initialSpeed;
        } else {
            v += cruiseAccel * PHYSICS_FRICTION;
        }

        // Rocket rear barrel begins firing once `tick - spawnTick >= tank.reloadTime`; like ShootCycle, the
        // fractional remainder of each reload carries into the next one.
        if (isRocket && k >= rocketTankReloadTicks) {
            if (thrusterPos >= thrusterReload) {
                v += thruster.recoil * 2;
                thrusterPos -= thrusterReload;
            }
            thrusterPos += 1;
        }
    }

    return dist;
}

/** Compute Lv45 (or custom level) tank stats matching server `TankBody` and `CameraEntity`. */
export function computeTankStats(
    coreId: CoreId,
    weapons: readonly LoadoutWeapon[],
    talents: readonly string[],
    unitLevel: number = DEFAULT_TANK_LEVEL,
    mode = expedition,
    atRest = false,
    temper = 0,
): TankComputedStats {
    const core = CORE_BY_ID[coreId];
    if (!core) {
        throw new Error(`Unknown core id: ${String(coreId)}`);
    }

    const [healthRegenStat, maxHealthStat, bodyDamageStat, , , , reloadStat, moveSpeedStat] = talentStats(talents);
    const { lines, rules: { eagle, armor, stable } } = talentEffects(talents);
    const model = tankModel(weapons);

    const isPvp = mode === pvp;
    const level = combatLevel(unitLevel);
    const { lockedHealth } = firePoints(core, level, talents, loadoutFP(weapons), temper, isPvp);
    const maxHealth = tankMaxHealth(
        level,
        maxHealthStat,
        core.hpMul * temperHpScale(temper, isPvp),
        mode.health(level) * mode.hull,
        lockedHealth,
    );
    const regenPerTick = (maxHealth * 4 * healthRegenStat + maxHealth) / 25000;
    const regenPerSec = regenPerTick * SERVER_TPS;
    const { total: bodyDamage, bonus: bodyDamageBonus } = tankRamDamage(level, bodyDamageStat, weapons, mode);
    const reloadTicks = computeTankReloadTicks(reloadStat);
    const movementSpeed =
        (core.speedMul * 2.55 * Math.pow(1.07, moveSpeedStat)) / Math.pow(1.015, level - 1) * modelFactor(model, "speed");
    const maxSpeedPerTick = movementSpeed / PHYSICS_FRICTION;
    const maxSpeedPerSec = maxSpeedPerTick * SERVER_TPS;
    const visionBonus = lines.vision * VISION_PER_LEVEL + (eagle?.vision ?? 0) / 100;
    const fieldFactor = computeEffectiveFieldFactor(core.fieldFactor, weapons) / (1 + visionBonus) /
        (atRest ? modelFactor(model, "stillVision") : 1);
    const fov = (0.55 * fieldFactor) / Math.pow(1.01, (level - 1) / 2);
    const bodyRadius = BASE_BODY_RADIUS * core.sizeMul * Math.pow(1.01, level - 1);

    return {
        level,
        lockedHealth,
        maxHealth,
        regenPerTick,
        regenPerSec,
        bodyDamage,
        bodyDamageBonus,
        movementSpeed,
        maxSpeedPerTick,
        maxSpeedPerSec,
        reloadTicks,
        fieldFactor,
        fov,
        bodyRadius,
        baseDefensePoints: core.baseDefensePoints + temperBaseDpBonus(core, temper, isPvp) + (armor?.dp ?? 0),
        knockbackFactor: core.knockbackFactor * (1 - (stable?.resistance ?? 0) / 100) * modelFactor(model, "knockback"),
    };
}

/**
 * Compute per-weapon combat stats given the current loadout's talents,
 * matching server `Barrel`, `AutoTurret`, `Bullet`, `Drone`, `Trap`, `Rocket`, and `Minion`.
 */
export function computeWeaponStats(
    weapon: Pick<LoadoutWeapon, "kind" | "rarity" | "wear" | "etched">,
    talents: readonly string[],
    mode = expedition,
    model: TankModel | null = null,
    hullRadius = BASE_BODY_RADIUS * 1.01 ** 44
): WeaponComputedStats {
    const base = WEAPON_BY_ID[weapon.kind];
    if (!base) {
        throw new Error(`Unknown weapon id: ${String(weapon.kind)}`);
    }
    const def = atRarity(base, weapon.rarity);
    const rarityDef = def.rarities[weapon.rarity];
    if (!rarityDef) {
        throw new Error(`Invalid rarity ${String(weapon.rarity)} for weapon ${def.id}`);
    }

    if (def.id === "etched") {
        return {
            kind: def.id,
            rarity: 0,
            mountType: def.mountType,
            fp: weapon.etched ? programFP(weapon.etched.program) : 0,
            footprint: rarityDef.footprint,
            scope: rarityDef.scope,
            barrelLayers: 1,
            volley: 0,
            passes: 0,
            damageGrowth: 1,
            damagePerShot: null,
            penetration: null,
            reloadTicks: null,
            fireRatePerSec: null,
            totalFireRatePerSec: null,
            bulletAccel: null,
            bulletInitialSpeed: null,
            bulletSpeedPerTick: null,
            bulletSpeedPerSec: null,
            lifeTicks: null,
            range: null,
            autoTargetRange: null,
            droneCount: null,
            recoil: 0,
            bodyDamageBonus: 0,
            healPerSec: null,
            healShare: null,
            shotDamage: 0,
            hits: 0,
            damagePerSec: 0,
            burnPerSec: null,
            poison: null,
            gun: null,
            plateHealth: null,
        };
    }

    if (def.mountType === "body" || def.plate) {
        const [, , rammingStat] = talentStats(talents);
        return {
            kind: def.id,
            rarity: rarityDef.rarity,
            mountType: def.mountType,
            fp: rarityDef.fp,
            footprint: rarityDef.footprint,
            scope: rarityDef.scope,
            barrelLayers: 0,
            volley: 0,
            passes: 0,
            damageGrowth: 1,
            damagePerShot: null,
            penetration: null,
            reloadTicks: null,
            fireRatePerSec: null,
            totalFireRatePerSec: null,
            bulletAccel: null,
            bulletInitialSpeed: null,
            bulletSpeedPerTick: null,
            bulletSpeedPerSec: null,
            lifeTicks: null,
            range: null,
            autoTargetRange: null,
            droneCount: null,
            recoil: 0,
            bodyDamageBonus: bodyModuleRamBonus(rarityDef.bodyDamage ?? 0, weapon.rarity, rammingStat, mode),
            healPerSec: null,
            healShare: null,
            shotDamage: 0,
            hits: 0,
            damagePerSec: 0,
            burnPerSec: null,
            poison: null,
            gun: null,
            plateHealth: rarityDef.health ? rarityDef.health * mode.plate[weapon.rarity] : null,
        };
    }

    const [, , , bulletSpeedStat, bulletPenStat, bulletDmgStat, reloadStat] = talentStats(talents);
    const rules = talentEffects(talents).rules;
    const { range: longShot } = rules;
    const lifetime = (1 + (longShot?.lifetime ?? 0) / 100) * (def.kind === "trap" ? modelFactor(model, "trapLife") : 1);
    const tankReloadTicks = computeTankReloadTicks(reloadStat);

    let layers;
    if (def.mountType === "turret") {
        layers = rarityDef.barrels;
    } else {
        layers = computeWeaponBarrels({ kind: def.id, rarity: rarityDef.rarity, mount: 0, aim: 0 }, 1).map(
            (entry) => entry.layer
        );
    }

    const primary = layers[0];
    const barrelLayers = layers.length;
    const totalRecoil = layers.reduce((sum, l) => sum + l.recoil, 0);

    const baseDamage = (7 + bulletDmgStat * 3) * primary.dmg;
    const baseHp = basePenetration(bulletPenStat) * primary.hp;
    const power = damageRarity(def.id, weapon.rarity);
    const bulletAccel = (20 + bulletSpeedStat * 3) * (primary.speed * projectileSpeedFactor(model, def.id));
    const torpedo = def.torpedo;
    const ramp = torpedo ? torpedoRamp(torpedo, torpedo.reference, bulletAccel * torpedo.start * torpedo.ignitionSec * SERVER_TPS) : 0;
    const scale = torpedo ? torpedo.start + ramp * (torpedo.power - torpedo.start) : def.crucible?.power ?? 1;
    const mobHit = mode === expedition ? def.mobHit : undefined;
    const wearMult = wearStatMultipliers(weapon.wear);
    const damagePerShot = baseDamage * mode.damage[power] * scale * (mobHit?.damage[power] ?? 1) * wearMult.damageMul;
    const penetration = baseHp * mode.penetration[power] * scale * wearMult.damageMul;

    // Compare fire rates at the same travel distance across rarities.
    const rimeCycle = base.rime ? base.rime.hoverSec * SERVER_TPS +
        ((base.rime.minRange + base.rime.range) * 0.5 / Math.max(1, bulletAccel)) * (1 + 1 / base.rime.returnSpeed) : 0;
    const reloadTicks = (def.blades ? def.blades.every : tankReloadTicks * primary.reload /
        (def.kind === "drone" ? 1 + (talentEffects(talents).rules.hive?.reload ?? 0) / 100 : 1)) / wearMult.reloadRateMul;
    const firingPeriod = def.capacitor ? Math.max(reloadTicks, def.capacitor.cells * def.capacitor.interval)
        : def.beast ? def.beast.bite
        : def.rime ? Math.max(reloadTicks, rimeCycle)
        : reloadTicks + (def.draw?.ticks ?? 0) + (def.crucible?.chargeSec ?? 0) * SERVER_TPS;
    let fireRatePerSec = SERVER_TPS / firingPeriod;
    if (def.heat) {
        const { start, peak, rampSec, fireSec, lockSec } = def.heat;
        // Area under the ramp and plateau, including a possible lock before the peak.
        const ramp = Math.min(rampSec, fireSec);
        fireRatePerSec *= (peak * fireSec - (peak - start) * ramp * (1 - .5 * ramp / rampSec)) / (fireSec + lockSec);
    }
    const totalFireRatePerSec = fireRatePerSec * (def.beast ? rarityDef.drone!.count : barrelLayers);

    let bulletInitialSpeed: number | null;
    let bulletSpeedPerTick: number | null;
    let lifeTicks: number | null;
    let range: number | null;
    let autoTargetRange: number | null = def.autoTargetRange ?? null;
    const droneCount = def.kind === "drone" ? (rarityDef.drone?.count ?? null) : null;

    const reach = def.pin?.range ?? def.rail?.range ?? def.wire?.range ?? def.capacitor?.range ?? torpedo?.range ?? def.anchor?.range ??
        def.mine?.range ?? def.drill?.range ?? def.disc?.range ?? def.breaker?.range ??
        def.crucible?.range ?? def.split?.range ?? def.slab?.range ?? def.slag?.range ?? def.cinder?.range ?? def.heat?.range ?? def.recast?.range ??
        def.tide?.range ?? def.briar?.range ?? def.fulmin?.range ?? def.rime?.range ?? def.flare?.range ??
        def.acid?.range ?? def.leaf?.range ?? def.pheromone?.range ?? def.brood?.range ??
        def.sundial?.range ?? def.bandage?.range ?? def.scarab?.range ?? def.hourglass?.range ??
        def.frostshard?.range ?? def.voltpulse?.range ?? def.pyrocore?.range ?? def.hydrojet?.range ??
        def.quakeround?.range ?? def.briarneedle?.range ?? def.galereaver?.range;
    if (reach !== undefined) {
        bulletInitialSpeed = bulletSpeedPerTick = bulletAccel * (def.rail?.cruise ?? 1);
        range = def.mine ? reach : reach * lifetime;
        if (torpedo) {
            bulletInitialSpeed = bulletAccel * torpedo.start;
            bulletSpeedPerTick = bulletAccel * (torpedo.start + ramp * (torpedo.speed - torpedo.start));
        }
        lifeTicks = torpedo ? null : range / bulletSpeedPerTick;
    } else if (def.fog) {
        bulletInitialSpeed = bulletSpeedPerTick = bulletAccel;
        lifeTicks = null;
        range = null;
    } else if (def.intercept) {
        bulletInitialSpeed = bulletSpeedPerTick = bulletAccel;
        lifeTicks = primary.life * 75 * lifetime;
        range = bulletSpeedPerTick * lifeTicks;
    } else if (def.sonic || def.wind) {
        bulletInitialSpeed = bulletSpeedPerTick = lifeTicks = null;
        range = def.sonic?.reach ?? def.wind!.reach;
    } else if (def.strip || def.blades) {
        bulletInitialSpeed = bulletSpeedPerTick = lifeTicks = null;
        range = def.strip ? def.strip.reach : def.blades!.outer * hullRadius;
    } else if (def.net || def.draw) {
        bulletInitialSpeed = bulletSpeedPerTick = bulletAccel * (def.draw?.speed ?? 1);
        lifeTicks = def.net ? def.net.range / bulletAccel : primary.life * 75 * lifetime;
        range = lifeTicks * bulletSpeedPerTick;
    } else if (def.kind === "drone") {
        // Drone.ts: baseSpeed = (bulletAccel + 30) / 3; ai.movementSpeed = baseAccel = bulletAccel
        bulletInitialSpeed = (bulletAccel + 30) / 3;
        bulletSpeedPerTick = bulletAccel;
        lifeTicks = primary.life === -1 ? Infinity : 88 * primary.life * lifetime;
        autoTargetRange = def.beast?.sight ?? def.autoTargetRange ?? 900;
        range = def.canControlDrones ? null : autoTargetRange;
        if (def.beast) bulletInitialSpeed = bulletSpeedPerTick = def.beast.speed;
    } else if (def.arc || def.beam || def.laser || def.flame) {
        // Ray.ts: there at once, and nothing flies
        bulletInitialSpeed = bulletSpeedPerTick = lifeTicks = null;
        range = def.laser?.reach ?? def.flame?.reach ?? autoTargetRange;
    } else if (def.kind === "trap") {
        // Trap.ts: baseSpeed = bulletAccel / 2 + 30; baseAccel = 0; lifeLength = (600 * life) >> 3
        bulletInitialSpeed = bulletAccel / 2 + 30;
        bulletSpeedPerTick = bulletInitialSpeed;
        lifeTicks = ((600 * primary.life) >> 3) * lifetime;
        range = simulateProjectileRange(bulletInitialSpeed, 0, lifeTicks);
    } else if (def.kind === "rocket") {
        // Rocket extends Bullet and ignites rear thruster at tick >= tank.reloadTime
        bulletInitialSpeed = bulletAccel + 30;
        bulletSpeedPerTick = bulletAccel;
        lifeTicks = primary.life * 75 * lifetime;
        range = simulateProjectileRange(bulletInitialSpeed, bulletAccel, lifeTicks, tankReloadTicks);
    } else if (def.kind === "lob") {
        // Mortar.ts: the same speed all the way to where it lands
        bulletInitialSpeed = bulletSpeedPerTick = bulletAccel;
        lifeTicks = primary.life * 75 * lifetime;
        range = bulletAccel * lifeTicks;
    } else if (def.returns) {
        // Boomerang.ts: slower and slower until it turns round
        bulletInitialSpeed = bulletSpeedPerTick = bulletAccel;
        lifeTicks = primary.life * 75 * lifetime;
        range = 2 / 3 * bulletAccel * lifeTicks;
    } else {
        // Bullet (cannon, gunner, sniper, machinegun, destroyer, hunter, streamliner, frost, venom, autoturret, thruster)
        bulletInitialSpeed = bulletAccel + 30;
        bulletSpeedPerTick = bulletAccel;
        lifeTicks = primary.life * 75 * lifetime;
        range = simulateProjectileRange(bulletInitialSpeed, bulletAccel, lifeTicks);
    }

    // Every hit costs a shot the body damage of the other from its penetration
    const square = EXPEDITION.species.square.damage * EXPEDITION.damage[weapon.rarity];
    // What strikes at once counts the touch of its target as at least that of a bare tank (Bullet.strike)
    const strikes = def.arc || def.beam || def.laser || def.flame || def.lob || def.returns || def.field || def.strip || def.blades || def.net || def.draw || def.beast ||
        def.pin || def.sonic || def.wind || def.capacitor || def.wire || def.torpedo || def.anchor || def.drill || def.mine || def.fog || def.slab ||
        def.tide || def.briar || def.fulmin || def.rime || def.flare ||
        def.acid || def.leaf || def.pheromone || def.brood ||
        def.sundial || def.bandage || def.scarab || def.hourglass ||
        def.frostshard || def.voltpulse || def.pyrocore || def.hydrojet || def.quakeround || def.briarneedle || def.galereaver;
    const wear = strikes ? Math.max(BODY_DAMAGE, square) : square;
    const hits = def.intercept ? 0 : mobHit?.targets ? 1 : def.disc ? Math.min(2, fullHits(penetration / wear)) : fullHits(penetration / wear);
    const shotDamage = damagePerShot * (def.draw?.damage ?? def.rail?.cruise ?? 1) * hits;
    const volley = def.volley?.count ?? def.split?.count ?? 1;
    const direct = shotDamage * volley * (def.returns ? 2 : 1) * totalFireRatePerSec;
    const { special, drone, rearDamage } = rarityDef;
    const poison = special?.poisonDamageRatio ? { damage: shotDamage * special.poisonDamageRatio, sec: special.poisonDurationSec ?? 3 } : null;
    const gun = def.gun ? {
        shotDamage: (7 + bulletDmgStat * 3) * def.gun.dmg * (drone?.gunScale ?? rearDamage ?? 1) * mode.damage[power] *
            fullHits(basePenetration(bulletPenStat) * def.gun.hp * mode.penetration[power] / square),
        fireRatePerSec: SERVER_TPS / (tankReloadTicks * def.gun.reload),
    } : null;
    const spiralFactor = def.tide ? 1 + def.tide.surge
        : def.briar ? def.briar.direct + def.briar.pulse + def.briar.burst + def.briar.thornShare * def.briar.thornLimit
        : def.fulmin ? (def.fulmin.charges + def.fulmin.overcharge + def.fulmin.blastShare) / (def.fulmin.charges + 1)
        : def.rime ? def.rime.outShare + Math.max(1, Math.floor(def.rime.hoverSec / def.rime.tickSec + 1e-9)) * def.rime.grindShare + def.rime.returnShare
        : def.flare ? 1 + def.flare.novaShare
        : def.acid ? def.acid.direct + def.acid.pool
        : def.leaf ? def.leaf.sliceShare * 2
        : def.brood ? def.brood.spawn * def.brood.maxBites * def.brood.biteShare
        : def.sundial ? def.sundial.direct + def.sundial.sweep
        : def.scarab ? def.scarab.direct + def.scarab.burst
        : def.frostshard ? 1 + def.frostshard.shardShare * 2 + def.frostshard.subShare * 3
        : def.voltpulse ? 1 + def.voltpulse.zapShare * 2
        : def.pyrocore ? def.pyrocore.directShare + def.pyrocore.tickShare * (2.4 / Math.max(0.04, def.pyrocore.intervalSec))
        : def.hydrojet ? 1 + def.hydrojet.splashShare + def.hydrojet.trailDamage * 0.5
        : def.briarneedle ? def.briarneedle.directShare + def.briarneedle.lashShare * 4
        : 1;
    // A Factory's minions stay alive and shoot. A rocket sprays backwards, away from what it hits
    const damagePerSec = def.id === "factory" ? gun!.shotDamage * gun!.fireRatePerSec * drone!.count
        : direct * (spiralFactor + (special?.poisonDamageRatio ?? 0) + (def.flame?.burn ?? 0) + (def.slag?.damage ?? 0));

    return {
        kind: def.id,
        rarity: rarityDef.rarity,
        mountType: def.mountType,
        fp: rarityDef.fp,
        footprint: rarityDef.footprint,
        scope: rarityDef.scope,
        barrelLayers,
        volley,
        passes: def.returns ? 2 : 1,
        damageGrowth: def.draw?.damage ?? def.growth?.damage ?? 1,
        damagePerShot,
        penetration,
        reloadTicks,
        fireRatePerSec,
        totalFireRatePerSec,
        bulletAccel,
        bulletInitialSpeed,
        bulletSpeedPerTick,
        bulletSpeedPerSec: bulletSpeedPerTick === null ? null : bulletSpeedPerTick * SERVER_TPS,
        lifeTicks,
        range,
        autoTargetRange,
        droneCount,
        recoil: totalRecoil * recoilFactor(rules, model, def.kind === "thruster"),
        bodyDamageBonus: 0,
        healPerSec: def.beam && mode.healing ? def.beam.heal * baseDamage * baseHp / BODY_DAMAGE * totalFireRatePerSec * mode.healing[weapon.rarity] : null,
        healShare: def.beam && !mode.healing ? def.beam.share[weapon.rarity] * totalFireRatePerSec * BEAM_BEAT / SERVER_TPS : null,
        shotDamage,
        hits,
        damagePerSec,
        burnPerSec: def.flame ? def.flame.burn * direct : null,
        poison,
        gun,
        plateHealth: null,
    };
}
