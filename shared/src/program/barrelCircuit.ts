import type { CircuitShape } from "../catalog/circuits";
import { FIRE_POINTS, isFunctionPiece } from "../catalog/multipliers";
import type { Rarity } from "../catalog/rarity";
import { WEAPON_BY_ID, WEAPONS, type WeaponId } from "../catalog/weapons";
import { SERVER_TPS } from "../loadout/stats";
import type { CircuitVariant, TriggerKind } from "./types";

/** Base reload period of a Cannon without reload talents, in server ticks. */
const BASE_PERIOD = 15;

/** Factory minions have a long reload; cap their circuit Mana and cast delay per docs/plan/46-circuits.md. */
const FACTORY_MAX_MANA = 120;
const FACTORY_MAX_DELAY = 20;

const SHAPE_OVERRIDES: Readonly<Partial<Record<WeaponId, CircuitShape>>> = {
    // Lobbed projectiles
    mortar: "lob",
    fogcannon: "lob",
    slabcaster: "lob",
    acidsprayer: "lob",
    broodcannon: "lob",
    // Instant beams, cones and waves
    laser: "instant",
    flamethrower: "instant",
    arccoil: "instant",
    lance: "instant",
    sonichorn: "instant",
    windtunnel: "instant",
    // Deployed traps, anchors and mines
    trapper: "deploy",
    frostanchor: "deploy",
    minelayer: "deploy",
    // Summons and orbiting blades
    dronebay: "summon",
    autodrone: "summon",
    factory: "summon",
    orbitblades: "summon",
    beastcage: "summon",
};

/** All 69 barrels that can be inscribed into projectile circuits (every non-function weapon). */
export const INSCRIBABLE_BARRELS: readonly WeaponId[] = Object.freeze(
    WEAPONS.filter(w => !isFunctionPiece(w.id)).map(w => w.id),
);

const INSCRIBABLE_SET: ReadonlySet<WeaponId> = new Set(INSCRIBABLE_BARRELS);

export const isInscribableBarrel = (kind: WeaponId): boolean => INSCRIBABLE_SET.has(kind);

export const barrelCircuitShape = (kind: WeaponId): CircuitShape => SHAPE_OVERRIDES[kind] ?? "flight";

/** Deployed barrels count as "static" for copy, random and trigger circuits; all others count as "projectile". */
export const barrelCircuitClass = (kind: WeaponId): "projectile" | "static" =>
    barrelCircuitShape(kind) === "deploy" ? "static" : "projectile";

export interface BarrelCircuitStats {
    readonly kind: WeaponId;
    readonly rarity: Rarity;
    readonly variant?: CircuitVariant;
    readonly shape: CircuitShape;
    readonly class: "projectile" | "static";
    readonly fp: number;
    /** Base firing period in ticks at 0 reload stat (including draw/charge time). */
    readonly period: number;
    /** Per-shot value E = original FP * period / 15. */
    readonly value: number;
    readonly mana: number;
    /** Cast delay in program frames. */
    readonly delay: number;
    /** Inscribed barrels have no use limit; unavailability is handled via CastEnvironment.available. */
    readonly uses: number | null;
}

export interface VariantTriggerSpec {
    readonly kind: TriggerKind;
    readonly ticks?: number;
    readonly draws: number;
}

export function variantTriggerSpec(variant: CircuitVariant): VariantTriggerSpec {
    switch (variant) {
        case "hit": return { kind: "hit", draws: 1 };
        case "timer": return { kind: "timer", ticks: 10, draws: 1 };
        case "expire": return { kind: "expire", draws: 1 };
        case "double": return { kind: "hit", draws: 2 };
    }
}

/**
 * Mana, cast delay, shape, class and per-shot value E of a circuit inscribed from a barrel
 * (docs/plan/45-programmable-barrel.md and docs/plan/46-circuits.md section 1).
 */
export function barrelCircuitStats(kind: WeaponId, rarity: Rarity, variant?: CircuitVariant): BarrelCircuitStats {
    const def = WEAPON_BY_ID[kind];
    if (!def || !isInscribableBarrel(kind)) {
        throw new Error(`Barrel cannot be inscribed: ${String(kind)}`);
    }
    const row = def.rarities[rarity];
    if (!row) {
        throw new Error(`Invalid rarity ${String(rarity)} for barrel ${kind}`);
    }

    const baseFP = FIRE_POINTS[kind];
    const reload = row.drone ? row.drone.reload : row.barrels[0].reload;
    const chargeTicks = (def.draw?.ticks ?? 0) + (def.crucible ? def.crucible.chargeSec * SERVER_TPS : 0);
    const minDelay = Math.max(chargeTicks, def.laser?.charge ?? 0);

    const period = BASE_PERIOD * reload + chargeTicks;
    const value = baseFP * period / BASE_PERIOD;

    let baseMana = Math.round(2.5 * value);
    let delay = Math.max(minDelay, Math.round(0.55 * value));
    if (kind === "factory") {
        baseMana = Math.min(FACTORY_MAX_MANA, baseMana);
        delay = Math.min(FACTORY_MAX_DELAY, delay);
    }

    const manaFactor = variant === "double" ? 2 : variant ? 1.5 : 1;
    const mana = Math.round(baseMana * manaFactor);
    const shape = barrelCircuitShape(kind);
    const fp = Math.ceil(baseFP / 2) + (variant ? 1 : 0);

    return {
        kind,
        rarity,
        ...(variant ? { variant } : {}),
        shape,
        class: shape === "deploy" ? "static" : "projectile",
        fp,
        period,
        value,
        mana,
        delay,
        uses: null,
    };
}

/**
 * Damage multiplier that additive damage points apply to an inscribed barrel circuit.
 * Never drops below 0.
 */
export const barrelDamageFactor = (damagePoints: number, value: number): number =>
    value > 0 ? Math.max(0, 1 + 0.24 * damagePoints / value) : 1;
