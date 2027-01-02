import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import {
    BASE_BODY_RADIUS,
    CORE_BY_ID,
    CodecError,
    WEAPON_BY_ID,
    atRarity,
    modelFactor,
    projectileSpeedFactor,
    tankModel,
    type TankModel,
    damageRarity,
    pvp,
    computeEffectiveFieldFactor,
    computePlateArm,
    computePlateSectors,
    computeTurretPlacement,
    computeWeaponBarrels,
    effectiveGuardScale,
    effectivePlateRadius,
    lookFlags,
    wearFlags,
    wearStatMultipliers,
    type BarrelPlacement,
    type CompactLoadout,
    type CoreDef,
    type Rarity,
    type TurretPlacement,
    type ValidationError,
    type WeaponId,
    type WireLoadoutError,
} from "../../../shared/src";
import { Color, PhysicsFlags, PositionFlags, StatCount, StyleFlags, Tank } from "../Const/Enums";
import type { BarrelDefinition, StatDefinition, TankDefinition, addonId } from "../Const/TankDefinitions";
import { AIState } from "../Entity/AI";
import ObjectEntity from "../Entity/Object";
import AutoTurret from "../Entity/Tank/AutoTurret";
import { attachBarrelParts } from "../Entity/Tank/BarrelAddons";
import type TankBody from "../Entity/Tank/TankBody";
import { seek, woundedMate } from "../Entity/Tank/Projectile/Ray";
import { aimInterceptor } from "../Entity/Tank/Projectile/StormDefense";
import { Entity } from "../Native/Entity";
import { BarrelGroup } from "../Native/FieldGroups";
import { PI2, normalizeAngle } from "../util";
import type { PlateSpec } from "./shields";

/** Stat names in DiepCustom server Stat enum order (0 = MovementSpeed .. 7 = HealthRegen). */
/** Shell's ramming, with its speciality. */
const MAX_STAT_LEVEL = 10;
const DEG = Math.PI / 180;

export const SERVER_STAT_NAMES: readonly string[] = [
    "Movement Speed",
    "Reload",
    "Bullet Damage",
    "Bullet Penetration",
    "Bullet Speed",
    "Body Damage",
    "Max Health",
    "Health Regen",
];

/** Vanilla Rocketeer LauncherAddon dimensions in base (level-1, radius-50) units. */
export const ROCKET_LAUNCHER_BASE_SIZE = 65.5 * Math.SQRT2;
export const ROCKET_LAUNCHER_BASE_WIDTH = 33.6;

export interface BuiltAutoTurretSpec {
    readonly placement: TurretPlacement;
    readonly barrelDef: BarrelDefinition;
    readonly autoTargetRange: number;
    readonly autoTargetHalfArcRad: number;
}

/** Weapon visuals in `loadout.weapons` order; creation order is draw order (later entries draw on top). */
export type BarrelAttachmentSpec =
    | { readonly kind: "launcher"; readonly placement: BarrelPlacement }
    | { readonly kind: "barrel"; readonly barrelDef: BarrelDefinition }
    | { readonly kind: "turret"; readonly turret: BuiltAutoTurretSpec }
    | { readonly kind: "plateArm"; readonly angleRad: number; readonly arm: ReturnType<typeof computePlateArm> };

export interface BuiltLoadoutTank {
    readonly model: TankModel | null;
    readonly core: CoreDef;
    readonly loadout: CompactLoadout;
    readonly definition: TankDefinition;
    readonly barrelAttachments: readonly BarrelAttachmentSpec[];
    readonly autoTurrets: readonly BuiltAutoTurretSpec[];
    readonly plates: readonly PlateSpec[];
    readonly pickupBonus: number;
    readonly healingShare: number;
    /** Index of Spiked Armor for attributing ramming damage, or -1 if none. */
    readonly bodyModuleWeaponIndex: number;
}

export function buildTankFromLoadout(loadout: CompactLoadout, mode = pvp): BuiltLoadoutTank {
    const core = CORE_BY_ID[loadout.core];
    if (!core) {
        throw new Error(`Unknown core id: ${String(loadout.core)}`);
    }

    const barrels: BarrelDefinition[] = [];
    const model = tankModel(loadout.weapons);
    const spread = modelFactor(model, "scatter");
    const barrelAttachments: BarrelAttachmentSpec[] = [];
    const autoTurrets: BuiltAutoTurretSpec[] = [];
    let bodyDamage = 0;
    let pickupBonus = 0, healPercent = 0;
    let postAddon: addonId | null = null;
    let bodyModuleWeaponIndex = -1;

    for (let weaponIndex = 0; weaponIndex < loadout.weapons.length; weaponIndex++) {
        const weapon = loadout.weapons[weaponIndex];
        const base = WEAPON_BY_ID[weapon.kind];
        if (!base) continue;
        const def = atRarity(base, weapon.rarity);
        const rarityDef = def.rarities[weapon.rarity];
        if (!rarityDef) continue;

        if (def.mountType === "body") {
            pickupBonus += rarityDef.pickupRange ?? 0;
            healPercent += rarityDef.healPercent ?? 0;
            if (rarityDef.special?.shellVisual) {
                bodyDamage += (rarityDef.bodyDamage ?? 0) * mode.damage[weapon.rarity];
                postAddon = rarityDef.special.shellVisual;
                bodyModuleWeaponIndex = weaponIndex;
            }
            continue;
        }

        if (def.plate) {
            if (weapon.mount !== undefined) barrelAttachments.push({ kind: "plateArm", angleRad: weapon.mount * DEG, arm: computePlateArm(def.plate, core.sizeMul, core.id) });
            continue;
        }

        if (def.mountType === "turret") {
            const layer = rarityDef.barrels[0];
            if (!layer || weapon.mount === undefined) continue;
            const placement = computeTurretPlacement(weapon.mount, core.sizeMul);
            const barrelDef: BarrelDefinition = {
                angle: 0,
                offset: 0,
                distance: 0,
                size: layer.size,
                width: layer.width,
                delay: def.intercept ? 0 : 0.01,
                reload: layer.reload,
                recoil: layer.recoil,
                isTrapezoid: false,
                trapezoidDirection: 0,
                addon: null,
                weaponIndex,
                ...(weapon.kind === "etched"
                    ? { isEtched: true, etched: weapon.etched, instanceId: weapon.instanceId }
                    : {}),
                ...(def.color !== undefined ? { color: def.color as Color } : {}),
                parts: def.parts,
                look: lookFlags(def.id),
                bullet: {
                    type: def.bulletType ?? "bullet",
                    sizeRatio: layer.sizeRatio,
                    health: layer.hp,
                    damage: layer.dmg,
                    rarity: damageRarity(def.id, weapon.rarity),
                    push: layer.push,
                    speed: layer.speed,
                    scatterRate: layer.scatter,
                    lifeLength: layer.life,
                    absorbtionFactor: def.knockbackFactor ?? 1,
                    arc: def.arc,
                    beam: def.beam,
                    blades: def.blades,
                    intercept: def.intercept,
                },
            };
            const turret: BuiltAutoTurretSpec = {
                placement,
                barrelDef,
                autoTargetRange: def.autoTargetRange ?? 900,
                autoTargetHalfArcRad: ((def.autoTargetHalfArcDeg ?? 90) * Math.PI) / 180,
            };
            autoTurrets.push(turret);
            barrelAttachments.push({ kind: "turret", turret });
            continue;
        }

        const placedLayers = computeWeaponBarrels(weapon, core.sizeMul);
        if (placedLayers.length === 0) continue;

        if (def.barrelAddon === "launcher") {
            barrelAttachments.push({ kind: "launcher", placement: placedLayers[0].placement });
        }

        const fireDelay = def.kind !== "drone" && weapon.delay ? Math.max(0, Math.min(100, weapon.delay)) / 100 : 0;
        const wearMult = wearStatMultipliers(weapon.wear);
        for (const { placement, layer } of placedLayers) {
            const barrelDef: BarrelDefinition = {
                angle: placement.angleRad,
                offset: placement.offset,
                distance: placement.distance,
                size: layer.size,
                width: layer.width,
                delay: layer.delay + fireDelay,
                reload: layer.reload / wearMult.reloadRateMul,
                recoil: layer.recoil,
                ...(def.kind === "thruster" ? { isThruster: true } : {}),
                isTrapezoid: Boolean(def.trapezoid),
                trapezoidDirection: def.trapezoidDirection ?? 0,
                addon: null,
                weaponIndex,
                ...(weapon.kind === "etched"
                    ? { isEtched: true, etched: weapon.etched, instanceId: weapon.instanceId }
                    : {}),
                ...(def.color !== undefined ? { color: def.color as Color } : {}),
                parts: def.parts,
                look: lookFlags(def.id) | wearFlags(weapon.wear),
                volley: def.volley && { ...def.volley, spreadDeg: def.volley.spreadDeg * spread },
                bullet: {
                    type: def.bulletType ?? "bullet",
                    sizeRatio: layer.sizeRatio,
                    health: layer.hp * wearMult.damageMul,
                    damage: layer.dmg * wearMult.damageMul,
                    rarity: damageRarity(def.id, weapon.rarity),
                    push: (layer.push ?? layer.dmg) * (def.id === "destroyer" ? modelFactor(model, "destroyerPush") : 1),
                    speed: layer.speed * projectileSpeedFactor(model, def.id),
                    scatterRate: layer.scatter * spread,
                    lifeLength: layer.life,
                    absorbtionFactor: def.knockbackFactor ?? 1,
                    bounce: def.bounce,
                    hook: def.hook,
                    lob: def.lob,
                    returns: def.returns,
                    growth: def.growth,
                    field: def.field,
                    laser: def.laser,
                    flame: def.flame,
                    gun: def.gun,
                    mobHit: def.mobHit,
                    strip: def.strip,
                    draw: def.draw,
                    net: def.net,
                    beast: def.beast,
                    pin: def.pin,
                    sonic: def.sonic,
                    wind: def.wind,
                    capacitor: def.capacitor,
                    rail: def.rail,
                    wire: def.wire,
                    torpedo: def.torpedo,
                    anchor: def.anchor,
                    mine: def.mine,
                    drill: def.drill,
                    disc: def.disc,
                    breaker: def.breaker,
                    fog: def.fog,
                    crucible: def.crucible,
                    split: def.split,
                    slab: def.slab,
                    slag: def.slag,
                    cinder: def.cinder,
                    heat: def.heat,
                    recast: def.recast,
                    tide: def.tide,
                    briar: def.briar,
                    fulmin: def.fulmin,
                    rime: def.rime,
                    flare: def.flare,
                    acid: def.acid,
                    leaf: def.leaf,
                    pheromone: def.pheromone,
                    brood: def.brood,
                    sundial: def.sundial,
                    bandage: def.bandage,
                    scarab: def.scarab,
                    hourglass: def.hourglass,
                    frostshard: def.frostshard,
                    voltpulse: def.voltpulse,
                    pyrocore: def.pyrocore,
                    hydrojet: def.hydrojet,
                    quakeround: def.quakeround,
                    briarneedle: def.briarneedle,
                    galereaver: def.galereaver,
                    autoTargetRange: def.autoTargetRange,
                    ...(rarityDef.special?.freezePerHit !== undefined ? { freezePerHit: rarityDef.special.freezePerHit } : {}),
                    ...(rarityDef.special?.poisonDamageRatio !== undefined
                        ? {
                              poisonDamageRatio: rarityDef.special.poisonDamageRatio,
                              poisonDurationSec: rarityDef.special.poisonDurationSec ?? 3,
                          }
                        : {}),
                },
            };
            // As with drones, no new one while it is out
            if (def.returns || def.rime) barrelDef.droneCount = 1;
            if (def.kind === "drone" && rarityDef.drone) {
                barrelDef.droneCount = rarityDef.drone.count;
                barrelDef.secondaryGunScale = rarityDef.drone.gunScale;
                barrelDef.secondaryGunPush = rarityDef.drone.gunPush;
                barrelDef.canControlDrones = Boolean(def.canControlDrones);
            }
            if (def.kind === "rocket") {
                barrelDef.secondaryGunScale = rarityDef.rearDamage;
                barrelDef.secondaryGunPush = rarityDef.rearPush;
            }
            barrels.push(barrelDef);
            barrelAttachments.push({ kind: "barrel", barrelDef });
        }
    }

    const plates = computePlateSectors(loadout.weapons).map(({ weaponIndex, centerDeg, halfDeg }): PlateSpec => {
        const { kind, rarity, mount } = loadout.weapons[weaponIndex], def = WEAPON_BY_ID[kind];
        const rules = { ...def.plate!, radius: effectivePlateRadius(def.plate!, core.id) };
        return { key: `${rarity}:${mount}`, rarity, angleRad: centerDeg * DEG, halfArcRad: halfDeg * DEG, health: def.rarities[rarity].health! * mode.plate[rarity], rules, color: def.color as Color };
    });

    const stats: StatDefinition[] = [];
    for (let serverStat = 0; serverStat < StatCount; serverStat++) {
        stats.push({
            name: SERVER_STAT_NAMES[serverStat],
            max: MAX_STAT_LEVEL,
        });
    }

    const definition: TankDefinition = {
        id: Tank.Basic,
        name: loadout.name,
        upgradeMessage: "",
        levelRequirement: 0,
        upgrades: [],
        flags: {
            invisibility: false,
            zoomAbility: false,
            canClaimSquares: false,
            devOnly: false,
        },
        visibilityRateShooting: 0,
        visibilityRateMoving: 0,
        invisibilityRate: 0,
        fieldFactor: computeEffectiveFieldFactor(core.fieldFactor, loadout.weapons),
        speed: core.speedMul,
        absorbtionFactor: core.knockbackFactor,
        maxHealth: 50,
        healthMultiplier: core.hpMul,
        baseDefensePoints: core.baseDefensePoints,
        bodyDamage,
        preAddon: null,
        postAddon,
        sides: 1,
        borderWidth: 7.5,
        baseSizeOverride: BASE_BODY_RADIUS * core.sizeMul,
        barrels,
        stats,
    };

    return {
        core,
        model,
        loadout,
        definition,
        barrelAttachments,
        autoTurrets,
        plates,
        pickupBonus,
        healingShare: healPercent / 100,
        bodyModuleWeaponIndex,
    };
}

/**
 * Build emitter BarrelDefinitions for one barrel circuit inscribed inside a programmable barrel.
 * Preserves the original weapon's caliber (`width`), projectile mechanics, and rarity while mounting at `hostMount`.
 */
export function buildCircuitBarrelDefs(
    kind: WeaponId,
    rarity: Rarity,
    weaponIndex: number,
    hostMount: { readonly angle: number; readonly offset: number; readonly distance?: number },
    model: TankModel | null,
    wear?: number,
): readonly BarrelDefinition[] {
    const base = WEAPON_BY_ID[kind];
    if (!base) return [];
    const def = atRarity(base, rarity);
    const rarityDef = def.rarities[rarity];
    if (!rarityDef) return [];

    const spread = modelFactor(model, "scatter");
    const wearMult = wearStatMultipliers(wear);
    // Case barrels fold their wear fire-rate bonus into damage when inscribed.
    const wearDamageMul = wearMult.damageMul * wearMult.reloadRateMul;

    const layers = def.kind === "drone" && rarityDef.drone
        ? [{
            width: rarityDef.drone.barrelWidth,
            size: rarityDef.drone.barrelSize,
            reload: rarityDef.drone.reload,
            recoil: 1,
            delay: 0,
            dmg: rarityDef.drone.dmg,
            hp: rarityDef.drone.hp,
            speed: def.droneSpeed ?? 1,
            scatter: 1,
            life: -1,
            sizeRatio: 1,
        }]
        : rarityDef.barrels;

    const result: BarrelDefinition[] = [];
    for (const layer of layers) {
        const barrelDef: BarrelDefinition = {
            angle: hostMount.angle,
            offset: hostMount.offset,
            distance: hostMount.distance,
            size: layer.size,
            width: layer.width,
            delay: 0,
            reload: layer.reload,
            recoil: layer.recoil,
            isTrapezoid: Boolean(def.trapezoid),
            trapezoidDirection: def.trapezoidDirection ?? 0,
            addon: null,
            weaponIndex,
            ...(def.color !== undefined ? { color: def.color as Color } : {}),
            parts: def.parts,
            look: lookFlags(def.id) | wearFlags(wear),
            volley: def.volley && { ...def.volley, spreadDeg: def.volley.spreadDeg * spread },
            bullet: {
                type: def.bulletType ?? "bullet",
                weaponId: def.id,
                sizeRatio: layer.sizeRatio,
                health: layer.hp * wearMult.damageMul,
                damage: layer.dmg * wearDamageMul,
                rarity: damageRarity(def.id, rarity),
                push: (layer.push ?? layer.dmg) * (def.id === "destroyer" ? modelFactor(model, "destroyerPush") : 1),
                speed: layer.speed * projectileSpeedFactor(model, def.id),
                scatterRate: layer.scatter * spread,
                lifeLength: layer.life,
                absorbtionFactor: def.knockbackFactor ?? 1,
                arc: def.arc,
                beam: def.beam,
                blades: def.blades,
                bounce: def.bounce,
                hook: def.hook,
                lob: def.lob,
                returns: def.returns,
                growth: def.growth,
                field: def.field,
                laser: def.laser,
                flame: def.flame,
                gun: def.gun,
                mobHit: def.mobHit,
                strip: def.strip,
                draw: def.draw,
                net: def.net,
                beast: def.beast,
                pin: def.pin,
                sonic: def.sonic,
                wind: def.wind,
                capacitor: def.capacitor,
                rail: def.rail,
                wire: def.wire,
                torpedo: def.torpedo,
                anchor: def.anchor,
                mine: def.mine,
                drill: def.drill,
                disc: def.disc,
                breaker: def.breaker,
                fog: def.fog,
                crucible: def.crucible,
                split: def.split,
                slab: def.slab,
                slag: def.slag,
                cinder: def.cinder,
                heat: def.heat,
                recast: def.recast,
                tide: def.tide,
                briar: def.briar,
                fulmin: def.fulmin,
                rime: def.rime,
                flare: def.flare,
                acid: def.acid,
                leaf: def.leaf,
                pheromone: def.pheromone,
                brood: def.brood,
                sundial: def.sundial,
                bandage: def.bandage,
                scarab: def.scarab,
                hourglass: def.hourglass,
                frostshard: def.frostshard,
                voltpulse: def.voltpulse,
                pyrocore: def.pyrocore,
                hydrojet: def.hydrojet,
                quakeround: def.quakeround,
                briarneedle: def.briarneedle,
                galereaver: def.galereaver,
                autoTargetRange: def.autoTargetRange,
                ...(rarityDef.special?.freezePerHit !== undefined ? { freezePerHit: rarityDef.special.freezePerHit } : {}),
                ...(rarityDef.special?.poisonDamageRatio !== undefined
                    ? {
                          poisonDamageRatio: rarityDef.special.poisonDamageRatio,
                          poisonDurationSec: rarityDef.special.poisonDurationSec ?? 3,
                      }
                    : {}),
            },
        };
        // Boomerang and Rimewheel no longer limit active count to 1 when inscribed.
        if (def.kind === "drone" && rarityDef.drone) {
            barrelDef.droneCount = rarityDef.drone.count;
            barrelDef.secondaryGunScale = rarityDef.drone.gunScale;
            barrelDef.secondaryGunPush = rarityDef.drone.gunPush;
            barrelDef.canControlDrones = Boolean(def.canControlDrones);
        }
        if (def.kind === "rocket") {
            barrelDef.secondaryGunScale = rarityDef.rearDamage;
            barrelDef.secondaryGunPush = rarityDef.rearPush;
        }
        result.push(barrelDef);
    }
    return result;
}

/**
 * Create a rocket launcher trapezoid base positioned along a specific weapon's (angle, offset, distance).
 * Sized by level scaleFactor only (NOT core.sizeMul), matching vanilla Rocketeer's LauncherAddon proportions.
 */
export function createRocketLauncherBase(owner: ObjectEntity, placement: BarrelPlacement): ObjectEntity {
    const launcher = new ObjectEntity(owner.game);
    const scaleFactor = owner.scaleFactor;
    const size = ROCKET_LAUNCHER_BASE_SIZE * scaleFactor;
    const width = ROCKET_LAUNCHER_BASE_WIDTH * scaleFactor;

    launcher.setParent(owner);
    launcher.relationsData.values.owner = owner;
    launcher.relationsData.values.team = owner.relationsData.values.team;

    launcher.physicsData.values.sides = 2;
    launcher.physicsData.values.flags |= PhysicsFlags.isTrapezoid;
    launcher.physicsData.values.size = size;
    launcher.physicsData.values.width = width;
    launcher.styleData.values.color = Color.Barrel;

    launcher.positionData.values.angle = placement.angleRad;
    launcher.positionData.values.x =
        Math.cos(placement.angleRad) * (size / 2 + placement.distance * scaleFactor) -
        Math.sin(placement.angleRad) * placement.offset * scaleFactor;
    launcher.positionData.values.y =
        Math.sin(placement.angleRad) * (size / 2 + placement.distance * scaleFactor) +
        Math.cos(placement.angleRad) * placement.offset * scaleFactor;

    return launcher;
}

/** The arm of a Shield Plate. It stays while the plate is broken. */
export function createPlateArm(owner: ObjectEntity, angleRad: number, arm: ReturnType<typeof computePlateArm>): ObjectEntity {
    const entity = new ObjectEntity(owner.game), { scaleFactor } = owner;
    entity.setParent(owner);
    entity.relationsData.values.owner = owner;
    entity.relationsData.values.team = owner.relationsData.values.team;
    entity.physicsData.values.sides = 2;
    entity.physicsData.values.size = arm.size * scaleFactor;
    entity.physicsData.values.width = arm.width * scaleFactor;
    entity.styleData.values.color = Color.Barrel;
    entity.styleData.values.flags |= lookFlags("shieldplate");
    entity.positionData.values.angle = angleRad;
    entity.positionData.values.x = Math.cos(angleRad) * arm.middle * scaleFactor;
    entity.positionData.values.y = Math.sin(angleRad) * arm.middle * scaleFactor;
    return entity;
}

/**
 * Mount a CoreTank auto turret on the tank's inner ring (theta, 0.8 * R0).
 * Auto-targets enemies within +-90 deg and 900 units; follows cursor inside that arc while firing.
 */
export function attachCoreTankAutoTurret(tank: TankBody, spec: BuiltAutoTurretSpec): AutoTurret {
    const turret = new AutoTurret(tank, spec.barrelDef);
    const mountRad = spec.placement.angleRad;
    const maxHalfArc = spec.autoTargetHalfArcRad;

    turret.influencedByOwnerInputs = true;
    turret.ai.viewRange = spec.autoTargetRange;
    turret.ai.passiveRotation = 0;

    // Position on inner hull ring (0.8 * R0) scaled by level scaleFactor
    turret.positionData.values.x = spec.placement.x * tank.scaleFactor;
    turret.positionData.values.y = spec.placement.y * tank.scaleFactor;
    turret.positionData.values.angle = mountRad + tank.positionData.values.angle;
    if (spec.barrelDef.bullet.type === "blade") {
        turret.ai.enabled = false;
        turret.tick = () => { turret.positionData.angle = mountRad + tank.positionData.values.angle; };
    }

    // Match Diep Auto 3/5 rim placement (base dome tucked under hull edge)
    if (turret.styleData.values.flags & StyleFlags.showsAboveParent) {
        turret.styleData.values.flags ^= StyleFlags.showsAboveParent;
    }

    turret.ai.targetFilter = (targetPos) => {
        const pos = turret.getWorldPosition();
        const angleToTarget = Math.atan2(targetPos.y - pos.y, targetPos.x - pos.x);
        const deltaAngle = normalizeAngle(angleToTarget - (mountRad + tank.positionData.values.angle));
        return deltaAngle <= maxHalfArc || deltaAngle >= PI2 - maxHalfArc;
    };

    if (spec.barrelDef.bullet.intercept) {
        turret.ai.enabled = false;
        turret.tick = tick => aimInterceptor(turret, tank, mountRad, tick);
        return turret;
    }

    // An Arc Coil and a Repair Beam choose for themselves, and nothing of theirs flies ahead of a moving target
    const { arc, beam } = spec.barrelDef.bullet;
    if (arc || beam) {
        const find = turret.turret.seek = () => seek(turret, spec.autoTargetRange, !!beam);
        if (beam) turret.ownTarget = () => !!woundedMate(turret, spec.autoTargetRange);
        turret.ai.doAimPrediction = false;
        turret.ai.findTarget = (tick) => {
            if (tank.effects.jammed) return turret.ai.target = null;
            const { target } = turret.ai;
            return turret.ai.target = (tick + turret.id) % 3 === 0 ? find() : Entity.exists(target) && !target.deletionAnimation ? target : null;
        };
    }

    const tickBase = turret.tick;
    turret.tick = (tick: number) => {
        const prior = turret.positionData.angle;
        tickBase.call(turret, tick);
        if (turret.ai.state === AIState.idle) {
            const parked = mountRad + tank.positionData.values.angle, delta = parked - prior;
            turret.positionData.angle = tank.effects.jammed && spec.barrelDef.bullet.type !== "blade"
                ? prior + EXPEDITION.mobMoves.jammer.speed * Math.atan2(Math.sin(delta), Math.cos(delta)) : parked;
        }
    };

    return turret;
}

/**
 * Attach non-colliding geometric emblem child entities at the tank hull center.
 * Rendered above the hull (`StyleFlags.showsAboveParent`) in catalog layer order.
 */
export function attachCoreEmblem(host: ObjectEntity, core: CoreDef): ObjectEntity[] {
    const parts: ObjectEntity[] = [];
    const radius = BASE_BODY_RADIUS * core.sizeMul * host.scaleFactor;

    for (const shape of core.emblem.shapes) {
        const part = new ObjectEntity(host.game);
        part.setParent(host);
        part.relationsData.values.owner = host.relationsData.values.owner;
        part.relationsData.values.team = host.relationsData.values.team;

        part.physicsData.values.sides = shape.sides;
        if (shape.isTrapezoid) {
            part.physicsData.values.flags |= PhysicsFlags.isTrapezoid;
        }
        part.physicsData.values.size = shape.size * radius;
        part.physicsData.values.width = (shape.width ?? 0) * radius;

        part.positionData.values.x = (shape.x ?? 0) * radius;
        part.positionData.values.y = (shape.y ?? 0) * radius;
        part.positionData.values.angle = ((shape.angleDeg ?? 0) * Math.PI) / 180;

        part.styleData.values.color = shape.colorId as Color;
        part.styleData.values.borderWidth = shape.borderWidth ?? 5;
        part.styleData.values.flags |= StyleFlags.showsAboveParent;
        if (shape.isStar) {
            part.styleData.values.flags |= StyleFlags.isStar;
        }

        parts.push(part);
    }

    return parts;
}

function attachDecorativeTurret(host: ObjectEntity, turretSpec: BuiltAutoTurretSpec): void {
    const scaleFactor = host.scaleFactor;
    const dome = new ObjectEntity(host.game);
    dome.setParent(host);
    dome.relationsData.values.owner = host;
    dome.relationsData.values.team = host.relationsData.values.team;
    dome.physicsData.values.sides = 1;
    dome.physicsData.values.size = 25 * scaleFactor;
    dome.styleData.values.color = Color.Barrel;
    dome.positionData.values.x = turretSpec.placement.x * scaleFactor;
    dome.positionData.values.y = turretSpec.placement.y * scaleFactor;
    dome.positionData.values.angle = turretSpec.placement.angleRad;

    const barrel = new ObjectEntity(host.game);
    barrel.barrelData = new BarrelGroup(barrel);
    barrel.barrelData.values.trapezoidDirection = turretSpec.barrelDef.trapezoidDirection;
    barrel.setParent(dome);
    barrel.relationsData.values.owner = dome;
    barrel.relationsData.values.team = host.relationsData.values.team;
    barrel.styleData.values.color = turretSpec.barrelDef.color ?? Color.Barrel;
    barrel.physicsData.values.sides = 2;
    const bSize = (barrel.physicsData.values.size = turretSpec.barrelDef.size * scaleFactor);
    barrel.physicsData.values.width = turretSpec.barrelDef.width * scaleFactor;
    barrel.positionData.values.x = bSize / 2;
    barrel.positionData.values.y = 0;
    barrel.positionData.values.angle = 0;
    attachBarrelParts(barrel, turretSpec.barrelDef, scaleFactor);
}

/** The arc of a Shield Plate on a decoy, which stops nothing. */
function attachDecorativePlate(host: ObjectEntity, { angleRad, halfArcRad, rules, color }: PlateSpec): void {
    const plate = new ObjectEntity(host.game);
    plate.setParent(host);
    plate.relationsData.values.owner = host;
    plate.relationsData.values.team = host.relationsData.values.team;
    plate.physicsData.values.sides = 1;
    plate.physicsData.values.size = host.physicsData.values.size * rules.radius;
    plate.physicsData.values.width = halfArcRad;
    plate.styleData.values.color = color;
    plate.styleData.values.flags |= StyleFlags.isShield | StyleFlags.showsAboveParent | lookFlags("shieldplate");
    plate.positionData.values.angle = angleRad;
}

export interface DecorativeGuardSpin {
    readonly entity: ObjectEntity;
    readonly radiansPerTick: number;
}

/**
 * Attach non-firing, non-colliding decorative loadout visuals (barrels, trapper tips,
 * rocket launchers, inner-ring auto-turrets, spike/smasher guards, and core emblem) to any
 * host ObjectEntity so decoys (e.g. #15 Phantom Afterimage) look 1:1 identical to the real tank.
 */
export function attachDecorativeLoadoutAppearance(
    host: ObjectEntity,
    loadout: CompactLoadout
): DecorativeGuardSpin[] {
    const built = buildTankFromLoadout(loadout, host.game.arena?.multipliers);
    const scaleFactor = host.scaleFactor;
    const guards: DecorativeGuardSpin[] = [];

    for (const attachment of built.barrelAttachments) {
        if (attachment.kind === "launcher") {
            createRocketLauncherBase(host, attachment.placement);
            continue;
        }
        if (attachment.kind === "turret") {
            attachDecorativeTurret(host, attachment.turret);
            continue;
        }
        if (attachment.kind === "plateArm") {
            createPlateArm(host, attachment.angleRad, attachment.arm);
            continue;
        }

        const def = attachment.barrelDef;
        const part = new ObjectEntity(host.game);
        part.barrelData = new BarrelGroup(part);
        part.barrelData.values.trapezoidDirection = def.trapezoidDirection;
        part.barrelData.values.reloadTime = 15 * def.reload;

        part.styleData.values.color = def.color ?? Color.Barrel;
        part.physicsData.values.sides = 2;
        if (def.isTrapezoid) {
            part.physicsData.values.flags |= PhysicsFlags.isTrapezoid;
        }

        part.setParent(host);
        part.relationsData.values.owner = host;
        part.relationsData.values.team = host.relationsData.values.team;

        const size = (part.physicsData.values.size = def.size * scaleFactor);
        part.physicsData.values.width = def.width * scaleFactor;
        part.positionData.values.angle = def.angle + def.trapezoidDirection;
        part.positionData.values.x =
            Math.cos(def.angle) * (size / 2 + (def.distance ?? 0) * scaleFactor) -
            Math.sin(def.angle) * def.offset * scaleFactor;
        part.positionData.values.y =
            Math.sin(def.angle) * (size / 2 + (def.distance ?? 0) * scaleFactor) +
            Math.cos(def.angle) * def.offset * scaleFactor;

        attachBarrelParts(part, def, scaleFactor);
    }

    for (const plate of built.plates) attachDecorativePlate(host, plate);

    const addGuard = (sides: number, sizeRatio: number, offsetAngle: number, radiansPerTick: number) => {
        const g = new ObjectEntity(host.game);
        g.setParent(host);
        g.relationsData.values.owner = host;
        g.relationsData.values.team = host.relationsData.values.team;
        g.styleData.values.color = Color.Border;
        g.positionData.values.flags |= PositionFlags.absoluteRotation;
        g.positionData.values.angle = offsetAngle;
        g.physicsData.values.sides = sides;
        g.physicsData.values.size = host.physicsData.values.size * sizeRatio;
        guards.push({ entity: g, radiansPerTick });
    };

    if (built.definition.postAddon === "spike") {
        const spikeScale = effectiveGuardScale("spike", built.core.id);
        addGuard(3, spikeScale, 0, 0.17);
        addGuard(3, spikeScale, Math.PI / 3, 0.17);
        addGuard(3, spikeScale, Math.PI / 6, 0.17);
        addGuard(3, spikeScale, Math.PI / 2, 0.17);
    } else if (built.definition.postAddon === "smasher") {
        addGuard(6, effectiveGuardScale("smasher", built.core.id), 0, 0.1);
    }

    attachCoreEmblem(host, built.core);
    return guards;
}

export function toWireLoadoutError(err: ValidationError | CodecError): WireLoadoutError {
    if (err instanceof CodecError) {
        return {
            code: err.code,
            params: err.params,
        };
    }
    return {
        code: err.code,
        ...(err.weaponIndex !== undefined ? { weaponIndex: err.weaponIndex } : {}),
        ...(err.otherWeaponIndex !== undefined ? { otherWeaponIndex: err.otherWeaponIndex } : {}),
        params: err.params,
    };
}
