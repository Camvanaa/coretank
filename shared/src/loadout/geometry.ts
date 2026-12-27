import type { CoreId } from "../catalog/cores";
import { WEAPON_BY_ID, atRarity, type BarrelLayerDef, type BarrelPartDef, type PlateParams, type WeaponDef, type WeaponRarityDef } from "../catalog/weapons";
import type { LoadoutWeapon } from "./schema";
import { expedition } from "../catalog/multipliers";

export const BASE_BODY_RADIUS = 50;
export const TURRET_RING_RATIO = 0.8;
export const LV45_BODY_SCALE = Math.pow(1.01, 44);

/**
 * Proportional geometry of Shell's 8-plate octagonal physical shield ring (multiples of hull radius R).
 * Inner apothem r_in = 1.14 R clears the hull outer stroke at both Lv1 and Lv45; exact inner-corner
 * miter length L = 2 * r_in * tan(22.5 deg) makes adjacent OBBs meet at a single shared inner vertex
 * with zero interior overlap and watertight 360 deg coverage.
 */
export const SHELL_PLATE_RADIAL_OFFSET_RATIO = 0.22;
export const SHELL_PLATE_THICKNESS_RATIO = 0.16;
export const SHELL_PLATE_INNER_RADIUS_RATIO = 1 + SHELL_PLATE_RADIAL_OFFSET_RATIO - SHELL_PLATE_THICKNESS_RATIO * 0.5;
export const SHELL_PLATE_LENGTH_RATIO = 2 * SHELL_PLATE_INNER_RADIUS_RATIO * (Math.SQRT2 - 1);

/** Effective Shield Plate weapon arc radius multiplier; pushes outside Shell's 8-plate ring + Spikes. */
export function effectivePlateRadius(plate: PlateParams, coreId?: CoreId | null): number {
    return coreId === "shell" ? Math.max(plate.radius, 1.62) : plate.radius;
}

/** Effective body-guard circumradius multiplier for Spike/Smasher addons; clears Shell's 8-plate ring. */
export function effectiveGuardScale(addon: "spike" | "smasher", coreId?: CoreId | null): number {
    if (coreId === "shell") return addon === "spike" ? 1.46 : 1.38;
    return addon === "spike" ? 1.3 : 1.15;
}

const DEG_TO_RAD = Math.PI / 180;

/** Normalize an angle in degrees into [0, 360). */
export function normalizeUnsignedAngleDeg(deg: number): number {
    const r = deg % 360;
    return r < 0 ? r + 360 : r === 0 ? 0 : r;
}

/** Normalize an angle in degrees into (-180, 180]. */
export function normalizeSignedAngleDeg(deg: number): number {
    const u = normalizeUnsignedAngleDeg(deg);
    return u > 180 ? u - 360 : u;
}

/** Shortest unsigned angular distance between two angles in degrees, in [0, 180]. */
export function angularDistanceDeg(a: number, b: number): number {
    const d = normalizeUnsignedAngleDeg(a - b);
    return Math.min(d, 360 - d);
}

/** Mounting circle radius R0 in base diep units (level-1 radius 50 body * core sizeMul). */
export function mountCircleRadius(coreSizeMul: number): number {
    return BASE_BODY_RADIUS * coreSizeMul;
}

/** Compute mount angular footprint in degrees from weapon geometry. */
export function computeFootprint(weapon: WeaponDef, rarity: WeaponRarityDef): number {
    if (weapon.kind === "body") return 0;
    if (weapon.kind === "turret" || weapon.kind === "shield") return 16;
    if (weapon.kind === "drone") return 13;
    const widest = Math.max(...rarity.barrels.map((b) => b.width));
    return Math.max(8, Math.round(widest * 0.3));
}

export interface BarrelPlacement {
    /** Aim angle in degrees normalized to (-180, 180]. */
    readonly angleDeg: number;
    /** Aim angle in radians (diep barrel `angle`). */
    readonly angleRad: number;
    /** Signed mount-minus-aim delta in degrees, normalized to (-180, 180]. */
    readonly deltaDeg: number;
    /** Mounting circle radius R0 = 50 * coreSizeMul. */
    readonly mountRadius: number;
    /** Perpendicular offset from tank center along the barrel axis (diep barrel `offset`). */
    readonly offset: number;
    /** Longitudinal shift along the barrel axis relative to radius-50 baseline (diep barrel `distance`). */
    readonly distance: number;
}

/**
 * Convert mount angle (theta) and aim angle (phi) into DiepCustom barrel geometry
 * in base radius-50 units:
 *   R0       = 50 * coreSizeMul
 *   delta    = normalizeSigned(theta - phi)
 *   angle    = phi
 *   offset   = R0 * sin(delta)
 *   distance = R0 * cos(delta) - 50
 */
export function computeBarrelPlacement(
    mountDeg: number,
    aimDeg: number,
    coreSizeMul: number = 1
): BarrelPlacement {
    const mountRadius = mountCircleRadius(coreSizeMul);
    const deltaDeg = normalizeSignedAngleDeg(mountDeg - aimDeg);
    const deltaRad = deltaDeg * DEG_TO_RAD;
    const angleDeg = normalizeSignedAngleDeg(aimDeg);
    const angleRad = angleDeg * DEG_TO_RAD;
    const offset = mountRadius * Math.sin(deltaRad);
    const distance = mountRadius * Math.cos(deltaRad) - BASE_BODY_RADIUS;
    return {
        angleDeg,
        angleRad,
        deltaDeg,
        mountRadius,
        offset,
        distance,
    };
}

export interface TurretPlacement {
    /** Mount angle normalized to [0, 360). */
    readonly angleDeg: number;
    /** Mount angle in radians. */
    readonly angleRad: number;
    /** Inner mounting ring radius = 0.8 * R0. */
    readonly radius: number;
    /** Local X coordinate in base units. */
    readonly x: number;
    /** Local Y coordinate in base units. */
    readonly y: number;
}

/** Compute inner-ring placement (theta, 0.8 * R0) for an auto turret. */
export function computeTurretPlacement(mountDeg: number, coreSizeMul: number = 1): TurretPlacement {
    const angleDeg = normalizeUnsignedAngleDeg(mountDeg);
    const angleRad = angleDeg * DEG_TO_RAD;
    const radius = TURRET_RING_RATIO * mountCircleRadius(coreSizeMul);
    return {
        angleDeg,
        angleRad,
        radius,
        x: radius * Math.cos(angleRad),
        y: radius * Math.sin(angleRad),
    };
}

/** The part of the circle around the tank that a Shield Plate covers, in degrees; `weaponIndex` counts in the loadout. */
export interface PlateSector {
    readonly weaponIndex: number;
    readonly centerDeg: number;
    readonly halfDeg: number;
}
/** Less than this is not worth a plate. */
const MIN_PLATE_DEG = 10;

/** Where the Shield Plates of a loadout stand. The strongest comes first, and each weaker one only covers what is left of its arc. */
export function computePlateSectors(weapons: readonly LoadoutWeapon[], mode = expedition): PlateSector[] {
    const plates = weapons.flatMap(({ kind, rarity, mount }, weaponIndex) => {
        const def = WEAPON_BY_ID[kind], health = def?.rarities[rarity]?.health;
        return def?.plate && health && mount !== undefined ? [{ weaponIndex, mount, health: health * mode.plate[rarity], half: def.plate.halfArcDeg }] : [];
    });
    const placed: PlateSector[] = [];
    for (const { weaponIndex, mount, half } of plates.sort((a, b) => b.health - a.health || a.weaponIndex - b.weaponIndex)) {
        let from = -half, to = half;
        for (const { centerDeg, halfDeg } of placed) {
            const middle = normalizeSignedAngleDeg(centerDeg - mount), start = middle - halfDeg, end = middle + halfDeg;
            if (end <= from || start >= to) continue;
            // Of the two parts that are left, the larger one
            if (start - from > to - end) to = start;
            else from = Math.min(to, end);
        }
        if (to - from >= MIN_PLATE_DEG) placed.push({ weaponIndex, centerDeg: mount + (from + to) / 2, halfDeg: (to - from) / 2 });
    }
    return placed;
}

/** The arm that carries a Shield Plate, straight outwards from the tank: how far away its middle is, its length and width. */
export function computePlateArm(
    plate: PlateParams,
    coreSizeMul: number,
    coreId?: CoreId | null
): { readonly middle: number; readonly size: number; readonly width: number } {
    const r0 = mountCircleRadius(coreSizeMul);
    const radius = effectivePlateRadius(plate, coreId);
    const size = (radius - 0.8) * r0;
    return { middle: 0.8 * r0 + size / 2, size, width: 20 };
}

export interface PlacedBarrelLayer {
    readonly placement: BarrelPlacement;
    readonly layer: BarrelLayerDef;
}

/** Expand a barrel-type loadout weapon into placed barrel layers (stacked layers share placement). */
export function computeWeaponBarrels(
    weapon: LoadoutWeapon,
    coreSizeMul: number = 1
): PlacedBarrelLayer[] {
    const def = WEAPON_BY_ID[weapon.kind];
    if (!def || def.mountType !== "barrel") return [];
    const rarityDef = atRarity(def, weapon.rarity).rarities[weapon.rarity];
    if (!rarityDef || weapon.mount === undefined || weapon.aim === undefined) return [];
    const placement = computeBarrelPlacement(weapon.mount, weapon.aim, coreSizeMul);
    if (def.kind === "drone" && rarityDef.drone) {
        const d = rarityDef.drone;
        return [
            {
                placement,
                layer: {
                    width: d.barrelWidth,
                    size: d.barrelSize,
                    reload: d.reload,
                    recoil: 1,
                    delay: 0,
                    dmg: d.dmg,
                    hp: d.hp,
                    speed: def.droneSpeed ?? 1,
                    scatter: 1,
                    life: -1,
                    sizeRatio: 1,
                },
            },
        ];
    }
    return rarityDef.barrels.map((layer) => ({ placement, layer }));
}

export interface PlacedBarrelPart {
    readonly def: BarrelPartDef;
    /** Along the barrel from its middle; the other measures as entities have them. */
    readonly x: number;
    readonly size: number;
    readonly width: number;
}

/** What is fixed to a barrel, in the units of the barrel. */
export function computeBarrelParts(parts: readonly BarrelPartDef[] | undefined, size: number, width: number): PlacedBarrelPart[] {
    return (parts ?? []).map((def) => ({
        def,
        x: size / 2 + def.x * width,
        // Polygons are drawn √2 times as large as their size
        size: def.size * width * (def.sides === 3 ? Math.SQRT1_2 : 1),
        width: (def.width ?? 0) * width,
    }));
}

/** How far a barrel's muzzle or whatever is fixed to it reaches, along the barrel from its root. */
export function computeBarrelReach({ barrelAddon, parts }: WeaponDef, { size, width }: BarrelLayerDef): number {
    const ends = (parts ?? []).map((p) => p.x + (p.sides === 2 ? p.size / 2 : p.size));
    return size + width * Math.max(barrelAddon === "trapLauncher" ? 20 / 42 : 0, ...ends);
}

/**
 * What a Harpoon's line adds per tick to the speed of whoever it pulls. It lets up as soon as friction alone would stop
 * them where they should end up, `way` units further on.
 */
export function linePull(way: number, speed: number, strength: number): number {
    return Math.max(0, Math.min(strength, way / 10 - speed));
}

/** Effective tank field factor = coreFieldFactor * min(1, ...weapon rarity scopes). */
export function computeEffectiveFieldFactor(
    coreFieldFactor: number,
    weapons: readonly LoadoutWeapon[]
): number {
    let bestScope = 1;
    for (const w of weapons) {
        const def = WEAPON_BY_ID[w.kind];
        const rarityDef = def?.rarities[w.rarity];
        if (rarityDef && rarityDef.scope < bestScope) {
            bestScope = rarityDef.scope;
        }
    }
    return coreFieldFactor * bestScope;
}
