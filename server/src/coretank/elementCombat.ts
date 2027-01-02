import {
    effectiveElementResistance,
    elementResistanceMultiplier,
    hasExclusiveElementResistance,
    mobAffinity,
    resistanceDamageMultiplier,
    weaponAffinity,
    type Affinity,
    type Element,
    type Reaction,
} from "../../../shared/src/catalog/affinities";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import {
    CRITICAL_CHANCE_PER_LEVEL,
    CRITICAL_DAMAGE_PER_LEVEL,
    expedition,
    pvp,
    SERVER_TPS,
    VisualEventKind,
} from "../../../shared/src";
import { Color, EntityTags, NameFlags, PhysicsFlags, PositionFlags, StyleFlags } from "../Const/Enums";
import { NameGroup } from "../Native/FieldGroups";
import type { Entity } from "../Native/Entity";
import { freeWay, wallsBetween } from "../Physics/SolidWalls";
import ObjectEntity from "../Entity/Object";
import type LivingEntity from "../Entity/Live";
import type TankBody from "../Entity/Tank/TankBody";
import type GameServer from "../Game";
import { spiralReactionBonus } from "../expedition/SpiralHooks";
import { computeSettledDamage, type CombatActorRef, type HitKind } from "./damage";
import {
    CORE_LIFETIME_TICKS,
    CORE_MAX_ACTIVE,
    CRYSTAL_COOLDOWN_TICKS,
    CRYSTAL_SHIELD_TICKS,
    Gauge,
    REACTION_FACTORS,
    swirlSecondaryUnits,
    type GaugeEvent,
    type GaugeResult,
} from "./Gauge";

/** Standard reaction base damage constants across game modes. */
const EXPEDITION_REACTION_BASE = 24;
const SANDBOX_DUMMY_REACTION_BASE = 14;
const PVP_REACTION_BASE = 12;
const MOB_VS_PLAYER_REACTION_BASE = 3;
const MOB_VS_MOB_REACTION_BASE = 6;

/** Player-vs-Mob/Dummy transformative reaction factors (PvP, mob-vs-player, mob-vs-mob keep REACTION_FACTORS). */
export const PVE_REACTION_FACTORS: Readonly<Partial<Record<Reaction, number>>> = Object.freeze({
    overload: 4.0,
    superconduct: 3.0,
    charged: 3.0,
    swirl: 1.5,
});

/** Player-vs-Mob/Dummy additive reaction base factor for Vaporize / Melt (both directions). */
export const PVE_AMP_ADDITIVE_FACTORS: Readonly<Partial<Record<Reaction, number>>> = Object.freeze({
    vaporize: 3.0,
    melt: 3.0,
});

/** Hard cap on any single transformative reaction hit against a player tank (prevents one-shots). */
const PLAYER_REACTION_MAX_HP_SHARE = 0.35;

/** Transformative reaction damage ICD: max 2 hits per 0.5s (13 ticks at 25 TPS) per target per attacker per reaction. */
const TRANSFORMATIVE_ICD_TICKS = 13;
// A squad of four with every capped reaction needs about 50; evicting a live key would lift its cap
const TRANSFORMATIVE_ICD_MAX_KEYS = 64;

/** Spatial AoE & chain radii (world units). */
const OVERLOAD_RADIUS = 220;
const SUPERCONDUCT_RADIUS = 220;
const SWIRL_RADIUS = 260;
const CHARGED_CHAIN_RADIUS = 260;
const BURN_AOE_RADIUS = 110;
const BLOOM_RADIUS = 220;
const BURGEON_RADIUS = 240;
const HYPERBLOOM_SEEK_RANGE = 650;
const HYPERBLOOM_SPLASH_RADIUS = 65;

/** Fan-out and recursion limits (prevents runaway O(N^2) or reaction loops). */
const MAX_REACTION_DEPTH = 1;
const MAX_SWIRL_NEIGHBORS = 8;
const MAX_CHARGED_CHAINS = 2;
const MAX_BURN_NEIGHBORS = 6;
const MAX_REACTIONS_PER_TICK_PER_ENTITY = 4;
const PERIODIC_POPUP_INTERVAL_TICKS = 10;

/** Crowd control, push, and shield constants. */
const OVERLOAD_PUSH = 22;
const SHATTER_PUSH = 10;
const FREEZE_DEFAULT_TICKS = 50; // 2.0s
const FREEZE_MOB_MAX_TICKS = 65; // 2.6s
const FREEZE_PLAYER_MAX_TICKS = 38; // 1.52s
const FREEZE_BOSS_SLOW_MAX_TICKS = 35; // 1.4s
const FREEZE_SUPER_SLOW_MAX_TICKS = 20; // 0.8s
const FREEZE_IMMUNITY_NORMAL_TICKS = 75; // 3.0s
const FREEZE_IMMUNITY_SUPER_TICKS = 125; // 5.0s
const FREEZE_IMMUNITY_BOSS_TICKS = 150; // 6.0s

const CRYSTAL_TARGET_COOLDOWN_TICKS = CRYSTAL_COOLDOWN_TICKS; // 1.0s global per target
const CRYSTAL_DEFAULT_TICKS = CRYSTAL_SHIELD_TICKS; // 15s
const CRYSTAL_MAX_TICKS = CRYSTAL_SHIELD_TICKS;
const CRYSTAL_PLAYER_BASE_SHARE = 0.14;
const CRYSTAL_PLAYER_MAX_SHARE = 0.28;
const CRYSTAL_MOB_MAX_SHARE = 0.10;
const CRYSTAL_BOSS_MAX_SHARE = 0.03;
const CRYSTAL_SAME_ELEMENT_EFFICIENCY = 2.5;

/** Dendro core (草原核) lifecycle & caps. */
const CORE_MAX_PER_OWNER = CORE_MAX_ACTIVE; // 5
const CORE_MAX_PER_ROOM = 48;
const CORE_DEFAULT_LIFETIME_TICKS = CORE_LIFETIME_TICKS; // 6.0s (150 ticks)
const CORE_ARM_DELAY_TICKS = 3;
const CORE_HIT_TRIGGER_RADIUS = 160;
const CORE_DIRECT_SHOT_RADIUS = 48;
const BLOOM_DEFAULT_FACTOR = REACTION_FACTORS.bloom;
const HYPERBLOOM_DEFAULT_FACTOR = REACTION_FACTORS.hyperbloom;
const BURGEON_DEFAULT_FACTOR = REACTION_FACTORS.burgeon;

const DRONE_CONTACT_RETRIGGER_TICKS = 10;

const PHYSICAL_BODY_AFFINITY: Affinity = Object.freeze({
    element: null,
    units: 0,
    group: "body",
    ticks: 25,
    hits: 1,
    blunt: false,
});

const PHYSICAL_SKILL_BLUNT_AFFINITY: Affinity = Object.freeze({
    element: null,
    units: 0,
    group: "skill:blunt",
    ticks: 25,
    hits: 1,
    blunt: true,
});

const PHYSICAL_SKILL_LIGHT_AFFINITY: Affinity = Object.freeze({
    element: null,
    units: 0,
    group: "skill:light",
    ticks: 25,
    hits: 1,
    blunt: false,
});

const EMPTY_AURAS: Element[] = Object.freeze([]) as unknown as Element[];
const EMPTY_EVENTS: GaugeEvent<ElementSourceRef>[] = Object.freeze([]) as unknown as GaugeEvent<ElementSourceRef>[];

/**
 * Combat source reference stored as `T` inside `Gauge<T>`.
 * Keeps kill/assist/loot/PvP attribution intact even if transient projectiles expire or the owner dies.
 */
export interface ElementSourceRef {
    readonly actorKey: number;
    readonly actor: CombatActorRef;
    /** Stable owner entity (TankBody or Mob, not a short-lived Bullet) to avoid retaining dead projectiles. */
    readonly sourceEntity: LivingEntity | null;
    readonly team: Entity | null;
    readonly isPlayer: boolean;
    readonly ownerTank: TankBody | null;
    readonly elementalPierce: number;
    readonly elementalDamageBonus: number;
    readonly rarity: number;
    readonly weaponId: string | null;
    readonly weaponIndex: number;
    readonly skillSlot: "active" | "passive" | null;
    readonly isWeapon: boolean;
    readonly isSkill: boolean;
}

export interface CrystalShieldState {
    element: Element;
    hp: number;
    maxHp: number;
    untilTick: number;
}

export interface DamageReactionSplit {
    readonly reaction: Reaction;
    /** Fraction of the final settled hit damage belonging to `reaction`, in (0, 1]. */
    readonly share: number;
}

export interface ElementHitEvaluation {
    readonly multiplier: number;
    readonly multiplierReaction: Reaction | null;
    readonly additiveRaw: number;
    readonly additiveReaction: Reaction | null;
    readonly element: Element | null;
    readonly windUnits: number;
    readonly auraBeforeSwirl: Partial<Record<Element, number>> | null;
    readonly source: ElementSourceRef | null;
    readonly events: readonly GaugeEvent<ElementSourceRef>[];
}

export interface EvaluateHitOptions {
    readonly isWeapon?: boolean;
    readonly isSkill?: boolean;
    readonly weaponIndex?: number;
    readonly skillSlot?: "active" | "passive" | null;
    readonly sourceActor?: CombatActorRef | null;
    readonly affinityOverride?: Affinity;
    readonly depth?: number;
}

/**
 * Per-LivingEntity lazy elemental state container (allocated ONLY when an entity receives elements,
 * reactions, or a Crystal Shield; reclaimed automatically to `null` once idle).
 */
export class ElementCombatState {
    public readonly gauge = new Gauge<ElementSourceRef>();
    public crystalShield: CrystalShieldState | null = null;

    /** Elemental Freeze hard-control deadline (separate from Frost Cannon's 0-100 EffectSet bar). */
    public frozenControlUntil = 0;
    /** Post-freeze / post-shatter immunity deadline preventing stunlock loops. */
    public frozenImmunityUntil = 0;
    /** Global per-target Crystallize cooldown deadline (1.0s). */
    public lastCrystalTargetTick = -1000;
    /** Set when entity starts death animation so auras clear immediately while killing-tick reactions still broadcast. */
    private dead = false;

    /** Deduplicated reactions triggered on this entity during the current tick (drained in Manager.postTick). */
    public readonly tickReactions: Reaction[] = [];
    /** Throttle map for periodic DoT reaction popups (burn / charged). */
    private periodicPopupTick: Map<string, number> | null = null;
    /** 0.5s / 2-hit transformative damage ICD keyed by `${actorKey}:${bucket}`. */
    private reactionDamageIcd: Map<string, [number, number]> | null = null;

    /** Per-tick cached auras & signature computed once per frame in Manager.prepareCameraFrame. */
    private cachedAuraTick = -1;
    private cachedAuras: Element[] = EMPTY_AURAS;
    public cachedAuraSig = "";

    public markDead(): void {
        this.dead = true;
        this.crystalShield = null;
        this.frozenControlUntil = 0;
        this.frozenImmunityUntil = 0;
        this.cachedAuraTick = -1;
        this.cachedAuras = EMPTY_AURAS;
        this.cachedAuraSig = "";
    }

    public getCachedAuras(tick: number): Element[] {
        if (this.dead) {
            this.cachedAuraTick = tick;
            this.cachedAuras = EMPTY_AURAS;
            this.cachedAuraSig = "";
            return EMPTY_AURAS;
        }
        if (this.cachedAuraTick !== tick) {
            this.cachedAuraTick = tick;
            const list = this.gauge.empty ? EMPTY_AURAS : this.gauge.auras(tick);
            this.cachedAuras = list;
            this.cachedAuraSig = list.length === 0 ? "" : list.join(",");
        }
        return this.cachedAuras;
    }

    public get isDead(): boolean {
        return this.dead;
    }

    public invalidateAuraCache(): void {
        this.cachedAuraTick = -1;
    }

    public hasVisibleAuras(tick: number): boolean {
        return this.getCachedAuras(tick).length > 0;
    }

    public recordTickReaction(reaction: Reaction, tick: number, periodic = false): void {
        if (periodic) {
            let map = this.periodicPopupTick;
            if (!map) {
                map = new Map();
                this.periodicPopupTick = map;
            }
            const last = map.get(reaction) ?? -1000;
            if (tick - last < PERIODIC_POPUP_INTERVAL_TICKS) return;
            map.set(reaction, tick);
        }
        if (this.tickReactions.includes(reaction)) return;
        if (this.tickReactions.length >= MAX_REACTIONS_PER_TICK_PER_ENTITY) return;
        this.tickReactions.push(reaction);
    }

    public clearTickReactions(): void {
        if (this.tickReactions.length !== 0) this.tickReactions.length = 0;
    }

    public isFrozenControlled(tick: number): boolean {
        return this.frozenControlUntil > tick;
    }

    public breakFreezeControl(tick: number, immunityTicks: number): void {
        if (this.frozenControlUntil > tick) {
            this.frozenControlUntil = 0;
            this.frozenImmunityUntil = Math.max(this.frozenImmunityUntil, tick + immunityTicks);
        }
    }

    public grantCrystalShield(element: Element, hp: number, durationTicks: number, tick: number): void {
        if (hp <= 0 || !Number.isFinite(hp)) return;
        const clampedDuration = Math.max(1, Math.min(CRYSTAL_MAX_TICKS, Math.round(durationTicks)));
        const untilTick = tick + clampedDuration;
        const cur = this.crystalShield;
        if (cur && cur.untilTick > tick && cur.hp > 1e-6) {
            if (cur.hp > hp) {
                if (cur.element === element) {
                    cur.untilTick = Math.max(cur.untilTick, untilTick);
                }
                return;
            }
            if (cur.element === element) {
                if (cur.hp >= hp) {
                    cur.untilTick = Math.max(cur.untilTick, untilTick);
                    return;
                }
                this.crystalShield = {
                    element,
                    hp,
                    maxHp: hp,
                    untilTick: Math.max(cur.untilTick, untilTick),
                };
                return;
            }
        }
        this.crystalShield = {
            element,
            hp,
            maxHp: hp,
            untilTick,
        };
    }

    /**
     * Absorbs incoming hull damage through the active Crystal Shield.
     * Matching element gains 2.5x absorption efficiency; returns leftover damage.
     */
    public absorbCrystalShield(amount: number, damageElement: Element | null, tick: number): number {
        const shield = this.crystalShield;
        if (!shield || amount <= 0) return amount;
        if (tick >= shield.untilTick || shield.hp <= 1e-6) {
            this.crystalShield = null;
            return amount;
        }
        const efficiency =
            damageElement !== null && damageElement === shield.element
                ? CRYSTAL_SAME_ELEMENT_EFFICIENCY
                : 1;
        const maxAbsorbable = shield.hp * efficiency;
        if (maxAbsorbable >= amount) {
            shield.hp -= amount / efficiency;
            if (shield.hp <= 1e-6) this.crystalShield = null;
            return 0;
        }
        const remaining = amount - maxAbsorbable;
        this.crystalShield = null;
        return remaining;
    }

    /**
     * Enforces Genshin's 0.5s / 2-hit transformative reaction damage cap per target per attacker.
     * Returns true if this damage instance is allowed, false if capped.
     */
    public allowTransformativeHit(actorKey: number, bucket: string, tick: number): boolean {
        let map = this.reactionDamageIcd;
        if (!map) {
            map = new Map();
            this.reactionDamageIcd = map;
        }
        const key = `${actorKey}:${bucket}`;
        const slot = map.get(key);
        if (!slot) {
            if (map.size >= TRANSFORMATIVE_ICD_MAX_KEYS) {
                for (const [k, pair] of map) {
                    if (tick - pair[1] >= TRANSFORMATIVE_ICD_TICKS) map.delete(k);
                }
                if (map.size >= TRANSFORMATIVE_ICD_MAX_KEYS) {
                    const oldest = map.keys().next().value;
                    if (oldest !== undefined) map.delete(oldest);
                }
            }
            map.set(key, [-1000, tick]);
            return true;
        }
        if (tick - slot[0] < TRANSFORMATIVE_ICD_TICKS) {
            return false;
        }
        slot[0] = slot[1];
        slot[1] = tick;
        return true;
    }

    public isIdle(tick: number): boolean {
        if (this.dead) return this.tickReactions.length === 0;
        if (!this.gauge.empty) return false;
        if (this.periodicPopupTick) this.periodicPopupTick = null;
        if (this.tickReactions.length > 0) return false;
        if (this.crystalShield && this.crystalShield.untilTick > tick && this.crystalShield.hp > 1e-6) return false;
        if (this.frozenControlUntil > tick || this.frozenImmunityUntil > tick) return false;
        if (tick - this.lastCrystalTargetTick < CRYSTAL_TARGET_COOLDOWN_TICKS) return false;
        if (this.reactionDamageIcd && this.reactionDamageIcd.size > 0) {
            for (const [k, pair] of this.reactionDamageIcd) {
                if (tick - pair[1] >= TRANSFORMATIVE_ICD_TICKS) this.reactionDamageIcd.delete(k);
            }
            if (this.reactionDamageIcd.size > 0) return false;
        }
        return true;
    }
}

// ---------------------------------------------------------------------------
// Active settling re-entrancy guard (per entity instance, safe across rooms)
// ---------------------------------------------------------------------------

const settlingEntities = new Set<LivingEntity>();

function safeSpiralReactionBonus(ownerTank: TankBody | null): number {
    if (!ownerTank || ownerTank.hash === 0 || ownerTank.deletionAnimation) return 0;
    const raw = spiralReactionBonus(ownerTank);
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/** True for Expedition/Boss/Spiral/Colosseum mobs (non-projectiles) and all training dummies (world & Sandbox). */
export function isPveCombatTarget(target: LivingEntity): boolean {
    if (target.isDummy()) return true;
    return (target.entityTags & EntityTags.isMob) !== 0 && !target.isProjectileFlag && !target.isProjectile();
}

/** Shared single-formula elemental resistance multiplier for a target with a resistance profile. */
export function elementTargetResistance(
    target: LivingEntity,
    damageElement: Element | null,
    elementalPierce = 0,
    reaction: Reaction | null = null,
): number {
    if (damageElement === null && reaction === null) return 1;
    const shred = target.getElementalResistanceShred();
    const resTarget = target.getElementalResistanceTarget();
    if (resTarget === null) {
        return shred > 0 ? resistanceDamageMultiplier(-shred) : 1;
    }
    const exclusive = hasExclusiveElementResistance(resTarget.kind, damageElement, reaction);
    if (damageElement === null && !exclusive) return 1;
    return resistanceDamageMultiplier(
        effectiveElementResistance(resTarget.rarity, exclusive, elementalPierce) - shred,
    );
}

/** Elemental resistance multiplier for a player combat source attacking a target (1 for non-player, PvP, Sandbox dummy, or physical). */
export function playerElementResistanceFactor(
    source: LivingEntity,
    target: LivingEntity,
    damageElement: Element | null,
    reaction: Reaction | null = null,
): number {
    if (damageElement === null && reaction === null) return 1;
    if (!source.isPlayerCombatSource()) return 1;
    return elementTargetResistance(target, damageElement, source.getElementalPierce(), reaction);
}

/** Apply targeted weakening alongside the elemental multiplier, once the hit's element is known. */
export function elementalVulnerabilityFactor(
    target: LivingEntity,
    damageElement: Element | null,
    hit: HitKind | LivingEntity = "indirect",
): number {
    const factor = 1 + (target.programCurses?.bonus(hit, damageElement) ?? 0);
    if (damageElement === null) return factor;
    const bonus = target._effects?.summary.elementalVulnerability ?? 0;
    return Number.isFinite(bonus) && bonus > 0 ? (1 + bonus) * factor : factor;
}

/** Immediately strips any lingering elemental freeze immunity window on `target` (used when Frostbite lands). */
export function clearElementFreezeImmunity(target: LivingEntity): void {
    if (target._elem !== null) {
        target._elem.frozenImmunityUntil = 0;
    }
}

/**
 * Elemental Damage talent multiplier (`1 + bonus`) for a player elemental attack hitting a mob or
 * training dummy (including no-resistance Sandbox dummies). Returns `1` for physical hits, PvP,
 * non-player sources, or 0 bonus.
 */
export function playerElementDamageFactor(
    source: LivingEntity,
    target: LivingEntity,
    damageElement: Element | null,
): number {
    if (damageElement === null) return 1;
    if (!source.isPlayerCombatSource()) return 1;
    if (!isPveCombatTarget(target)) return 1;
    const bonus = source.getElementalDamageBonus();
    return Number.isFinite(bonus) && bonus > 0 ? 1 + bonus : 1;
}

function resolveSourceElementalPierce(source: ElementSourceRef): number {
    return source.ownerTank && source.ownerTank.hash !== 0
        ? source.ownerTank.getElementalPierce()
        : source.elementalPierce;
}

function resolveSourceElementalDamageBonus(source: ElementSourceRef): number {
    const raw = source.ownerTank && source.ownerTank.hash !== 0
        ? source.ownerTank.getElementalDamageBonus()
        : source.elementalDamageBonus;
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/** True when a direct hit is eligible for the Critical talent (physical barrel, auto turret, or physical summon vs mob/dummy). */
export function isPhysicalCritEligible(
    source: LivingEntity,
    target: LivingEntity,
    isWeapon: boolean,
    isSkill: boolean,
): boolean {
    if (!isWeapon || isSkill || !source.isPlayerCombatSource()) return false;
    if (!isPveCombatTarget(target)) return false;
    const weaponId = source.getElementWeaponId();
    if (!weaponId) return false;
    const aff = weaponAffinity(weaponId);
    return aff.element === null && aff.group !== "aux";
}

/** Independent crit roll per direct-hit settlement; zero-overhead fast path when crit level & bonus are 0. */
export function rollPhysicalCrit(
    source: LivingEntity,
    target: LivingEntity,
    isWeapon: boolean,
    isSkill: boolean,
    rng: () => number = Math.random,
): number {
    const level = source.getCritLevel();
    const bonusChance = source.getBonusCritChance(target);
    if (level <= 0 && bonusChance <= 0) return 1;
    if (!isPhysicalCritEligible(source, target, isWeapon, isSkill)) return 1;
    const rawChance = Math.max(0, level * CRITICAL_CHANCE_PER_LEVEL + bonusChance);
    const critBonus = Math.max(0.32, level * CRITICAL_DAMAGE_PER_LEVEL);
    if (rawChance > 1 && source.allowsOvercrit()) {
        return 1 + critBonus * rawChance;
    }
    const chance = Math.min(1, rawChance);
    return rng() < chance ? 1 + critBonus : 1;
}

function clampRarity(rarity: number): number {
    if (!Number.isFinite(rarity)) return 0;
    return Math.max(0, Math.min(7, Math.floor(rarity)));
}

function isLiveEntity(ent: Entity | null | undefined): ent is LivingEntity {
    return Boolean(ent && ent.hash !== 0 && (ent as LivingEntity).healthData);
}

function isEntityAlive(ent: LivingEntity | null | undefined): ent is LivingEntity {
    return Boolean(
        ent &&
        ent.hash !== 0 &&
        !ent.deletionAnimation &&
        ent.healthData.values.health > 0.0001
    );
}

function isHostileToSource(source: ElementSourceRef, target: LivingEntity): boolean {
    if (source.ownerTank && target === source.ownerTank) return false;
    if (source.sourceEntity && target === source.sourceEntity) return false;
    const targetTeam = target.relationsData.values.team;
    if (source.team !== null && targetTeam === source.team) return false;
    if (source.actor.team !== null && targetTeam === source.actor.team) return false;
    return true;
}

function isHostileTeam(sourceTeam: Entity | null, target: LivingEntity): boolean {
    if (sourceTeam !== null && target.relationsData.values.team === sourceTeam) return false;
    return true;
}

function canLineReach(game: GameServer, ax: number, ay: number, bx: number, by: number): boolean {
    if (wallsBetween(game, ax, ay, bx, by)) return false;
    if (game.arena.domeGrid?.between({ x: ax, y: ay }, { x: bx, y: by })) return false;
    return true;
}

/** Spatial query returning eligible living entities touching circle `(x, y, radius)` without importing `area.ts`. */
function queryEligibleInCircle(
    game: GameServer,
    x: number,
    y: number,
    radius: number,
    accept: (unit: LivingEntity) => boolean
): LivingEntity[] {
    const found: LivingEntity[] = [];
    const { entities } = game;
    if (entities.lastId < 0) return found;
    const consider = (ent: Entity | null | undefined) => {
        if (!isLiveEntity(ent) || !ent.isPhysical || ent.isChild || ent.deletionAnimation) return;
        if (ent.healthData.values.health <= 0.0001) return;
        const pos = ent.positionData.values;
        const phys = ent.physicsData.values;
        const targetRadius = phys.sides === 2 ? Math.hypot(phys.size * 0.5, phys.width * 0.5) : Math.max(0, phys.size);
        const reach = radius + targetRadius;
        const dx = pos.x - x;
        const dy = pos.y - y;
        if (dx * dx + dy * dy > reach * reach) return;
        if (game.arena?.shortcutAt?.(pos.x, pos.y)) return;
        if (!canLineReach(game, x, y, pos.x, pos.y)) return;
        if (accept(ent)) found.push(ent);
    };

    try {
        const nearby = entities.collisionManager.retrieve(x, y, radius, radius);
        for (let i = 0, last = Math.min(nearby.maxWord, entities.lastId >>> 5); i <= last; i++) {
            for (let chunk = nearby.data[i]; chunk; chunk &= chunk - 1) {
                consider(entities.inner[(i << 5) + 31 - Math.clz32(chunk & -chunk)]);
            }
        }
    } catch {
        found.length = 0;
        for (let id = 0; id <= entities.lastId; id++) {
            consider(entities.inner[id]);
        }
    }
    return found;
}

// ---------------------------------------------------------------------------
// Affinity & Source Reference Resolution
// ---------------------------------------------------------------------------

/** Resolve the elemental Affinity for any combat source entity (weapons, mobs, bosses, skills, body ramming). */
export function resolveEntityAttackAffinity(source: LivingEntity, options?: EvaluateHitOptions): Affinity {
    if (options?.affinityOverride) return options.affinityOverride;

    const weaponId = source.getElementWeaponId();
    if (weaponId !== null) {
        return weaponAffinity(weaponId);
    }

    const mobKind = source.getElementMobKind();
    if (mobKind !== null) {
        return mobAffinity(mobKind);
    }

    if (options?.isSkill || source.isSkillDamageSource()) {
        return PHYSICAL_SKILL_LIGHT_AFFINITY;
    }

    return PHYSICAL_BODY_AFFINITY;
}

export function getPhysicalBluntSkillAffinity(): Affinity {
    return PHYSICAL_SKILL_BLUNT_AFFINITY;
}

function buildSourceRef(source: LivingEntity, options?: EvaluateHitOptions): ElementSourceRef {
    const rawActor = options?.sourceActor ?? source.toCombatActorRef();
    const ownerLiving = source.resolveCombatOwnerLiving();
    const ownerTank = rawActor.ownerTank ?? (
        ownerLiving && (ownerLiving.entityTags & EntityTags.isTank) !== 0
            ? (ownerLiving as unknown as TankBody)
            : null
    );
    const stableEntity = ownerTank ?? (ownerLiving && !ownerLiving.isProjectileFlag ? ownerLiving : (source.isProjectileFlag ? null : source));
    const actor: CombatActorRef = stableEntity && rawActor.sourceEntity !== stableEntity
        ? { ...rawActor, sourceEntity: stableEntity }
        : rawActor;

    const isPlayer = Boolean(actor.ownerTank || actor.ownerCamera);
    const team = source.relationsData.values.team ?? actor.team;
    const isSkill = Boolean(options?.isSkill ?? source.isSkillDamageSource());
    const isWeapon = options?.isWeapon !== undefined ? options.isWeapon : (!isSkill && source.isWeaponProjectile());
    const weaponIndex = options?.weaponIndex !== undefined ? options.weaponIndex : source.getMeterWeaponIndex();
    const skillSlot = options?.skillSlot !== undefined ? options.skillSlot : source.getMeterSkillSlot();
    const rarity = clampRarity(
        source.weaponRarity !== undefined
            ? source.weaponRarity
            : source.getElementRarity()
    );

    const elementalPierce = ownerTank && ownerTank.hash !== 0
        ? ownerTank.getElementalPierce()
        : source.getElementalPierce();
    const elementalDamageBonus = ownerTank && ownerTank.hash !== 0
        ? ownerTank.getElementalDamageBonus()
        : source.getElementalDamageBonus();

    return {
        actorKey: actor.actorKey,
        actor,
        sourceEntity: stableEntity,
        team,
        isPlayer,
        ownerTank,
        elementalPierce,
        elementalDamageBonus,
        rarity,
        weaponId: source.getElementWeaponId(),
        weaponIndex,
        skillSlot,
        isWeapon,
        isSkill,
    };
}

function computeReactionBaseDamage(game: GameServer, source: ElementSourceRef, target: LivingEntity): number {
    const mode = game.arena?.multipliers ?? pvp;
    const rarity = clampRarity(source.rarity);
    const targetIsPlayer = (target.entityTags & EntityTags.isTank) !== 0;

    if (source.isPlayer) {
        if (targetIsPlayer) {
            const hullScale = (target as unknown as TankBody).hullScale ?? 1;
            const pvpBase = PVP_REACTION_BASE * (0.5 + 0.5 * pvp.damage[rarity]);
            return pvpBase * hullScale;
        }
        if (mode === expedition) {
            return EXPEDITION_REACTION_BASE * expedition.damage[rarity];
        }
        return SANDBOX_DUMMY_REACTION_BASE * mode.damage[rarity];
    }

    if (targetIsPlayer) {
        return MOB_VS_PLAYER_REACTION_BASE * EXPEDITION.damage[rarity];
    }
    return MOB_VS_MOB_REACTION_BASE * EXPEDITION.damage[rarity];
}

function getOrCreateElem(target: LivingEntity): ElementCombatState {
    let elem = target._elem;
    if (elem === null) {
        elem = new ElementCombatState();
        target._elem = elem;
    }
    return elem;
}

// ---------------------------------------------------------------------------
// Multi-tick collision deduplication for penetrating bullets/drones
// ---------------------------------------------------------------------------

interface CachedProjectileContact {
    mul: number;
    mulReaction: Reaction | null;
    tick: number;
    element: Element | null;
}

const projectileContactCache = new WeakMap<LivingEntity, Map<number, CachedProjectileContact>>();

/**
 * Compute proportional reaction damage shares for a direct hit amplified by `multiplier > 1`
 * and/or boosted by an additive reaction (`addFinal > 0`).
 * `amplifiedBaseFinal` is the direct hit damage AFTER `multiplier` and BEFORE adding `addFinal`.
 * Returns `undefined` when no reaction contributed extra damage (zero allocation on normal hits).
 */
export function computeHitReactionSplits(
    elemHit: ElementHitEvaluation | null,
    amplifiedBaseFinal: number,
    addFinal = 0
): readonly DamageReactionSplit[] | undefined {
    if (!elemHit) return undefined;
    const hasMul = elemHit.multiplier > 1 && elemHit.multiplierReaction !== null && amplifiedBaseFinal > 0;
    const hasAdd = addFinal > 0 && elemHit.additiveReaction !== null;
    if (!hasMul && !hasAdd) return undefined;

    const basePart = hasMul ? amplifiedBaseFinal / elemHit.multiplier : Math.max(0, amplifiedBaseFinal);
    const mulBonus = hasMul ? amplifiedBaseFinal - basePart : 0;
    const addBonus = hasAdd ? addFinal : 0;
    const total = basePart + mulBonus + addBonus;
    if (total <= 0 || !Number.isFinite(total)) return undefined;

    if (hasMul && hasAdd) {
        if (elemHit.multiplierReaction === elemHit.additiveReaction) {
            return [{ reaction: elemHit.multiplierReaction!, share: (mulBonus + addBonus) / total }];
        }
        return [
            { reaction: elemHit.multiplierReaction!, share: mulBonus / total },
            { reaction: elemHit.additiveReaction!, share: addBonus / total },
        ];
    }
    if (hasMul) {
        return [{ reaction: elemHit.multiplierReaction!, share: mulBonus / total }];
    }
    return [{ reaction: elemHit.additiveReaction!, share: addBonus / total }];
}

type MutableElementHitEvaluation = {
    -readonly [K in keyof ElementHitEvaluation]: ElementHitEvaluation[K];
};

function makeThrottledHitScratch(): MutableElementHitEvaluation {
    return {
        multiplier: 1,
        multiplierReaction: null,
        additiveRaw: 0,
        additiveReaction: null,
        element: null,
        windUnits: 0,
        auraBeforeSwirl: null,
        source: null,
        events: EMPTY_EVENTS,
    };
}

// Two-slot ring so `elem1to2` and `elem2to1` in the same `handleCollision` pair never alias each other.
const THROTTLED_HIT_SCRATCH: [MutableElementHitEvaluation, MutableElementHitEvaluation] = [
    makeThrottledHitScratch(),
    makeThrottledHitScratch(),
];
let throttledHitCursor = 0;

/**
 * Evaluates elemental hit for `LivingEntity.handleCollision` while preserving full-hit penetration:
 * - Any projectile staying in continuous contact (`0 <= tick - prev.tick <= 2`) reuses its
 *   single-pass amplifying/superconduct `multiplier` without re-triggering reactions or spending ICD.
 * - Once separated (`tick - prev.tick > 2`), multi-hit/bouncing/lingering projectiles (IceDisc,
 *   Ricochet, Trap, etc.) never reuse stale first-hit multipliers and re-evaluate `Gauge.hit()` fresh.
 * - Persistent drones/minions throttle rapid re-hits under `DRONE_CONTACT_RETRIGGER_TICKS` (0.4s)
 *   with `multiplier = 1` (never reusing stale multiplier).
 * - Hull hits use their own application ICD. Without one, continuous contact counts as one hit.
 */
export function evaluateCollisionElementHit(
    source: LivingEntity,
    target: LivingEntity,
    tick: number,
    hullContact: boolean,
    options?: EvaluateHitOptions
): ElementHitEvaluation | null {
    if (!target.canReceiveElements()) return null;

    const hullAffinity = hullContact && resolveEntityAttackAffinity(source, options);
    if (source.isProjectileFlag || hullAffinity && hullAffinity.ticks === 0 && hullAffinity.hits === 1) {
        const targetKey = target.hash * 0x10000 + target.id;
        const map = projectileContactCache.get(source);
        const prev = map?.get(targetKey);
        if (prev) {
            const gap = tick - prev.tick;
            if (gap >= 0 && gap <= 2) {
                prev.tick = tick;
                const out = THROTTLED_HIT_SCRATCH[throttledHitCursor];
                throttledHitCursor ^= 1;
                out.multiplier = prev.mul;
                out.multiplierReaction = prev.mulReaction;
                out.element = prev.element;
                return out;
            }
            if (source.isDrone() && gap > 2 && gap < DRONE_CONTACT_RETRIGGER_TICKS) {
                const out = THROTTLED_HIT_SCRATCH[throttledHitCursor];
                throttledHitCursor ^= 1;
                out.multiplier = 1;
                out.multiplierReaction = null;
                out.element = prev.element;
                return out;
            }
        }

        const evaluated = evaluateElementHit(source, target, tick, options);
        if (!evaluated) {
            map?.delete(targetKey);
            return null;
        }

        let targetMap = map;
        if (!targetMap) {
            targetMap = new Map();
            projectileContactCache.set(source, targetMap);
        } else if (targetMap.size >= 64) {
            for (const [k, entry] of targetMap) {
                if (tick - entry.tick > DRONE_CONTACT_RETRIGGER_TICKS * 2) targetMap.delete(k);
            }
            if (targetMap.size >= 64) {
                const oldest = targetMap.keys().next().value;
                if (oldest !== undefined) targetMap.delete(oldest);
            }
        }
        targetMap.set(targetKey, {
            mul: evaluated.multiplier,
            mulReaction: evaluated.multiplierReaction,
            tick,
            element: evaluated.element,
        });
        return evaluated;
    }

    return evaluateElementHit(source, target, tick, options);
}

/**
 * Evaluates a single elemental hit against `target` via `Gauge.hit()`.
 * Short-circuits with ZERO allocations when a physical hit strikes an unaffected target.
 * Does NOT execute secondary AoE/CC/core events yet — call `settleElementEvents` after direct damage!
 */
export function evaluateElementHit(
    source: LivingEntity,
    target: LivingEntity,
    tick: number,
    options?: EvaluateHitOptions
): ElementHitEvaluation | null {
    if (!target.canReceiveElements()) return null;

    const affinity = resolveEntityAttackAffinity(source, options);

    // Zero-allocation fast path: physical hit onto an entity with no active elemental state
    if (affinity.element === null && target._elem === null) {
        return null;
    }

    const sourceRef = buildSourceRef(source, options);
    const elem = getOrCreateElem(target);

    // Snapshot pre-hit aura units when Wind strikes so Swirl secondary propagation uses exact KQM units.
    let auraBeforeSwirl: Partial<Record<Element, number>> | null = null;
    if (affinity.element === "wind" && !elem.gauge.empty) {
        auraBeforeSwirl = {
            fire: elem.gauge.auraUnits("fire", tick),
            water: elem.gauge.auraUnits("water", tick),
            ice: elem.gauge.auraUnits("ice", tick),
            lightning: elem.gauge.auraUnits("lightning", tick),
        };
    }

    const icdKey = `${sourceRef.actorKey}:${affinity.group}`;
    const wasFrozenControl = elem.frozenControlUntil > tick;
    const res: GaugeResult<ElementSourceRef> = elem.gauge.hit(tick, sourceRef, icdKey, affinity);
    elem.invalidateAuraCache();
    syncUnfreezeIfCleared(target, elem, wasFrozenControl, tick);

    const bonus = safeSpiralReactionBonus(sourceRef.ownerTank);
    const rawMul = Number.isFinite(res.multiplier) && res.multiplier > 0 ? res.multiplier : 1;
    let multiplier = rawMul;
    if (rawMul > 1 && bonus > 0) {
        // Boost reaction amplification portion cleanly (e.g. 1.5x with +20% -> 1.6x; 2.0x -> 2.2x)
        multiplier = 1 + (rawMul - 1) * (1 + bonus);
    }

    let multiplierReaction: Reaction | null = null;
    if (multiplier > 1) {
        if (affinity.element === null) {
            multiplierReaction = "superconduct";
        } else {
            // On Fire vs Frozen+Water, Melt (2.0x) beats Vaporize (1.5x) via Math.max in Gauge.
            for (let i = 0; i < res.events.length; i++) {
                const r = res.events[i].reaction;
                if (r === "melt") {
                    multiplierReaction = "melt";
                    break;
                }
                if (r === "vaporize") {
                    multiplierReaction = "vaporize";
                }
            }
        }
    }

    let additiveRaw = 0;
    let additiveReaction: Reaction | null = null;
    const events = res.events;
    const pveTarget = sourceRef.isPlayer && isPveCombatTarget(target);
    const elemDmgMul = pveTarget ? 1 + resolveSourceElementalDamageBonus(sourceRef) : 1;
    if (events.length > 0) {
        const base = computeReactionBaseDamage(target.game, sourceRef, target);
        for (let i = 0; i < events.length; i++) {
            const ev = events[i];
            if (ev.reaction === "aggravate" || ev.reaction === "spread") {
                const factor = Number.isFinite(ev.factor) && ev.factor > 0 ? ev.factor : 0;
                if (factor > 0) {
                    if (!pveTarget || elem.allowTransformativeHit(sourceRef.actorKey, `add:${ev.reaction}`, tick)) {
                        additiveRaw += factor * base * (1 + bonus) * elemDmgMul;
                        additiveReaction = ev.reaction;
                    }
                }
            }
        }
        if (pveTarget && (multiplierReaction === "vaporize" || multiplierReaction === "melt")) {
            const ampAddFactor = PVE_AMP_ADDITIVE_FACTORS[multiplierReaction] ?? 0;
            if (ampAddFactor > 0 && elem.allowTransformativeHit(sourceRef.actorKey, `amp:${multiplierReaction}`, tick)) {
                additiveRaw += ampAddFactor * base * (1 + bonus) * elemDmgMul;
                additiveReaction = multiplierReaction;
            }
        }
    }

    return {
        multiplier,
        multiplierReaction,
        additiveRaw,
        additiveReaction,
        element: affinity.element,
        windUnits: affinity.element === "wind" ? affinity.units : 0,
        auraBeforeSwirl,
        source: sourceRef,
        events,
    };
}

/**
 * Applies a pure elemental touch (0 direct damage) for non-damaging elemental auras
 * such as Frost Crystal's ice ring or Sporecap's poison cloud.
 */
export function applyElementTouch(
    source: LivingEntity,
    target: LivingEntity,
    affinity: Affinity,
    tick: number,
    sourceActor?: CombatActorRef | null
): void {
    if (affinity.element === null || !target.canReceiveElements()) return;
    if (!isHostileTeam(source.relationsData.values.team, target)) return;

    const evaluated = evaluateElementHit(source, target, tick, {
        affinityOverride: affinity,
        sourceActor,
        isWeapon: false,
        isSkill: false,
    });
    if (evaluated) {
        settleElementEvents(target.game, target, evaluated, tick);
    }
}

// ---------------------------------------------------------------------------
// Secondary Reaction Event Settlement (All 16 Reactions, Strict Anti-Recursion)
// ---------------------------------------------------------------------------

/** Settles all GaugeEvents emitted by an elemental hit AND triggers nearby Dendro Cores (post direct-damage). */
export function settleElementEvents(
    game: GameServer,
    target: LivingEntity,
    evaluation: ElementHitEvaluation,
    tick: number,
    depth = 0
): void {
    if (evaluation.events.length > 0) {
        settleGaugeEvents(
            game,
            target,
            evaluation.events,
            tick,
            depth,
            evaluation.windUnits,
            evaluation.auraBeforeSwirl
        );
    }
    if (
        depth <= MAX_REACTION_DEPTH &&
        evaluation.source &&
        (evaluation.element === "fire" || evaluation.element === "lightning")
    ) {
        const pos = target.positionData.values;
        triggerDendroCoresAt(game, evaluation.source, evaluation.element, pos.x, pos.y, tick);
    }
}

function settleGaugeEvents(
    game: GameServer,
    target: LivingEntity,
    events: readonly GaugeEvent<ElementSourceRef>[],
    tick: number,
    depth: number,
    windUnits = 0,
    auraBeforeSwirl: Partial<Record<Element, number>> | null = null
): void {
    if (events.length === 0) return;
    if (settlingEntities.has(target)) return;
    settlingEntities.add(target);

    try {
        const elem = target._elem;
        for (let i = 0; i < events.length; i++) {
            const ev = events[i];
            if (elem !== null && target.hash !== 0) {
                elem.recordTickReaction(ev.reaction, tick, Boolean(ev.periodic));
            }
            if (!ev.periodic && ev.source.ownerTank && ev.source.ownerTank.hash !== 0) {
                ev.source.ownerTank.onElementTriggered(target, tick);
            }
            handleSingleReactionEvent(game, target, ev, tick, depth, windUnits, auraBeforeSwirl);
        }
    } finally {
        settlingEntities.delete(target);
    }
}

function handleSingleReactionEvent(
    game: GameServer,
    target: LivingEntity,
    ev: GaugeEvent<ElementSourceRef>,
    tick: number,
    depth: number,
    windUnits = 0,
    auraBeforeSwirl: Partial<Record<Element, number>> | null = null
): void {
    const source = ev.source;
    const factor = Number.isFinite(ev.factor) && ev.factor > 0 ? ev.factor : 0;
    const pos = target.positionData.values;

    switch (ev.reaction) {
        case "vaporize":
        case "melt":
        case "quicken":
        case "aggravate":
        case "spread":
            // Direct multiplier / additive / aura state already settled on the triggering hit.
            return;

        case "overload": {
            // Fire AoE explosion + outward push (no recursive gauge application).
            // Primary target was already ICD-gated by Gauge; AoE neighbors are gated by combat's 0.5s/2-hit window.
            const units = queryEligibleInCircle(game, pos.x, pos.y, OVERLOAD_RADIUS, (u) =>
                u === target
                    ? isEntityAlive(u) && u.canReceiveElements()
                    : u.canReceiveElements() && isHostileToSource(source, u)
            );
            for (let i = 0; i < units.length; i++) {
                const u = units[i];
                if (factor > 0) {
                    dealTransformativeDamage(
                        game,
                        u,
                        source,
                        "overload",
                        u === target ? null : "overload",
                        "fire",
                        factor,
                        tick,
                        false
                    );
                }
                if (isEntityAlive(u)) {
                    applyReactionPush(u, pos.x, pos.y, OVERLOAD_PUSH);
                }
            }
            return;
        }

        case "superconduct": {
            // Cryo AoE damage (primary target's physical-amp mark is tracked inside Gauge)
            if (factor <= 0) return;
            const units = queryEligibleInCircle(game, pos.x, pos.y, SUPERCONDUCT_RADIUS, (u) =>
                u === target
                    ? isEntityAlive(u) && u.canReceiveElements()
                    : u.canReceiveElements() && isHostileToSource(source, u)
            );
            for (let i = 0; i < units.length; i++) {
                const u = units[i];
                dealTransformativeDamage(
                    game,
                    u,
                    source,
                    "superconduct",
                    u === target ? null : "superconduct",
                    "ice",
                    factor,
                    tick,
                    false
                );
            }
            return;
        }

        case "charged": {
            // Lightning DoT on afflicted target + chain to up to 2 nearby wet hostile targets.
            // Primary and neighbor chain share the same "charged" 0.5s/2-hit ICD bucket to prevent O(N^2) stacking.
            if (isEntityAlive(target) && target.canReceiveElements()) {
                let dealtPrimary = false;
                if (factor > 0) {
                    dealtPrimary = dealTransformativeDamage(
                        game,
                        target,
                        source,
                        "charged",
                        "charged",
                        "lightning",
                        factor,
                        tick,
                        true
                    );
                }
                if (dealtPrimary && isEntityAlive(target)) {
                    applyChargedMicroSlow(target);
                }
            }
            if (factor <= 0) return;
            const wetNeighbors = queryEligibleInCircle(game, pos.x, pos.y, CHARGED_CHAIN_RADIUS, (u) => {
                if (u === target || !u.canReceiveElements() || !isHostileToSource(source, u)) return false;
                const uElem = u._elem;
                return uElem !== null && uElem.getCachedAuras(tick).includes("water");
            });
            if (wetNeighbors.length > MAX_CHARGED_CHAINS) {
                wetNeighbors.sort((a, b) => distSq(a, pos.x, pos.y) - distSq(b, pos.x, pos.y));
                wetNeighbors.length = MAX_CHARGED_CHAINS;
            }
            for (let i = 0; i < wetNeighbors.length; i++) {
                const neighbor = wetNeighbors[i];
                const dealt = dealTransformativeDamage(
                    game,
                    neighbor,
                    source,
                    "charged",
                    "charged",
                    "lightning",
                    factor,
                    tick,
                    true
                );
                if (dealt && neighbor._elem && neighbor.hash !== 0) {
                    neighbor._elem.recordTickReaction("charged", tick, Boolean(ev.periodic));
                }
            }
            return;
        }

        case "freeze": {
            if (!isEntityAlive(target) || !target.canReceiveElements()) return;
            applyElementalFreezeControl(target, ev.duration ?? FREEZE_DEFAULT_TICKS, tick);
            return;
        }

        case "shatter": {
            if (!isEntityAlive(target)) return;
            const elem = target._elem;
            if (elem) {
                if (elem.gauge.isFrozen(tick)) {
                    elem.gauge.clearFrozen();
                    elem.invalidateAuraCache();
                }
                elem.breakFreezeControl(tick, getFreezeImmunityTicks(target));
            }
            target._effects?.removeSlowBySourceKey("elem:freeze", tick);
            if (factor > 0 && target.canReceiveElements()) {
                dealTransformativeDamage(game, target, source, "shatter", null, null, factor, tick, false);
            }
            if (isEntityAlive(target) && source.sourceEntity && source.sourceEntity.hash !== 0) {
                const sp = source.sourceEntity.positionData.values;
                applyReactionPush(target, sp.x, sp.y, SHATTER_PUSH);
            }
            return;
        }

        case "swirl": {
            const swirledEl = ev.element;
            if (!swirledEl || swirledEl === "wind" || swirledEl === "earth" || swirledEl === "grass") return;

            const bucket = `swirl:${swirledEl}`;
            // Primary target always takes Swirl damage (including Water Swirl; already ICD-gated by Gauge)
            if (factor > 0 && isEntityAlive(target) && target.canReceiveElements()) {
                dealTransformativeDamage(game, target, source, "swirl", null, swirledEl, factor, tick, false);
            }

            // Spread to nearby hostile targets (bounded count + strict depth <= 1 anti-recursion)
            const neighbors = queryEligibleInCircle(game, pos.x, pos.y, SWIRL_RADIUS, (u) =>
                u !== target && u.canReceiveElements() && isHostileToSource(source, u)
            );
            if (neighbors.length > MAX_SWIRL_NEIGHBORS) {
                neighbors.sort((a, b) => distSq(a, pos.x, pos.y) - distSq(b, pos.x, pos.y));
                neighbors.length = MAX_SWIRL_NEIGHBORS;
            }

            const prevAuraU = auraBeforeSwirl?.[swirledEl] ?? 0.8;
            const spreadUnits = swirlSecondaryUnits(prevAuraU > 0 ? prevAuraU : 0.8, windUnits > 0 ? windUnits : 1) || 1;
            const swirlSpreadAffinity: Affinity = {
                element: swirledEl,
                units: spreadUnits,
                group: `swirl:${swirledEl}`,
                ticks: 13,
                hits: 1,
            };

            const spiralBonus = safeSpiralReactionBonus(source.ownerTank);

            for (let i = 0; i < neighbors.length; i++) {
                const neighbor = neighbors[i];
                let spreadRes: GaugeResult<ElementSourceRef> | null = null;
                if (depth < MAX_REACTION_DEPTH && isEntityAlive(neighbor) && neighbor.canReceiveElements()) {
                    const nElem = getOrCreateElem(neighbor);
                    const nWasFrozen = nElem.frozenControlUntil > tick;
                    const spreadKey = `${source.actorKey}:swirl:${swirledEl}`;
                    spreadRes = nElem.gauge.hit(tick, source, spreadKey, swirlSpreadAffinity);
                    nElem.invalidateAuraCache();
                    syncUnfreezeIfCleared(neighbor, nElem, nWasFrozen, tick);
                }

                // Per Genshin EGT: Water Swirl deals Swirl damage ONLY to primary target; spreads Water aura to neighbors.
                // Non-water Swirl applies secondary Vaporize/Melt amplification and Aggravate additive bonus.
                let neighborSwirlDealt = false;
                const sourcePhased = Boolean(source.ownerTank && source.ownerTank.hash !== 0 && source.ownerTank.isPhased());
                const canDealSwirl =
                    swirledEl !== "water" &&
                    factor > 0 &&
                    !sourcePhased &&
                    isEntityAlive(neighbor) &&
                    neighbor.damageReduction > 0 &&
                    !neighbor.isPhased() &&
                    (bucket === null || getOrCreateElem(neighbor).allowTransformativeHit(source.actorKey, bucket, tick));
                if (canDealSwirl) {
                    const neighborPve = source.isPlayer && isPveCombatTarget(neighbor);
                    const baseSwirlFactor = neighborPve ? (PVE_REACTION_FACTORS.swirl ?? factor) : factor;
                    let effectiveFactor = baseSwirlFactor;
                    if (spreadRes !== null) {
                        const rawMul =
                            Number.isFinite(spreadRes.multiplier) && spreadRes.multiplier > 0
                                ? spreadRes.multiplier
                                : 1;
                        if (rawMul > 1) {
                            const ampMul = spiralBonus > 0 ? 1 + (rawMul - 1) * (1 + spiralBonus) : rawMul;
                            effectiveFactor *= ampMul;
                        }
                        let ampReaction: "vaporize" | "melt" | null = null;
                        const nElem = neighbor._elem;
                        const swirlPierce = resolveSourceElementalPierce(source);
                        const swirlRes = source.isPlayer
                            ? elementTargetResistance(neighbor, swirledEl, swirlPierce, "swirl")
                            : 1;
                        for (let j = 0; j < spreadRes.events.length; j++) {
                            const sev = spreadRes.events[j];
                            if (sev.reaction === "melt") {
                                ampReaction = "melt";
                            } else if (sev.reaction === "vaporize" && ampReaction === null) {
                                ampReaction = "vaporize";
                            } else if (sev.reaction === "aggravate" || sev.reaction === "spread") {
                                const addF = Number.isFinite(sev.factor) && sev.factor > 0 ? sev.factor : 0;
                                if (addF > 0 && (!neighborPve || !nElem || nElem.allowTransformativeHit(source.actorKey, `add:${sev.reaction}`, tick))) {
                                    let addScale = 1;
                                    if (source.isPlayer && swirlRes > 0) {
                                        const addRes = elementTargetResistance(neighbor, swirledEl, swirlPierce, sev.reaction);
                                        if (addRes < swirlRes) addScale = addRes / swirlRes;
                                    }
                                    effectiveFactor += addF * addScale;
                                }
                            }
                        }
                        if (neighborPve && ampReaction !== null && nElem) {
                            const ampAddFactor = PVE_AMP_ADDITIVE_FACTORS[ampReaction] ?? 0;
                            if (ampAddFactor > 0 && nElem.allowTransformativeHit(source.actorKey, `amp:${ampReaction}`, tick)) {
                                let ampScale = 1;
                                if (swirlRes > 0) {
                                    const ampRes = elementTargetResistance(neighbor, swirledEl, swirlPierce, ampReaction);
                                    if (ampRes < swirlRes) ampScale = ampRes / swirlRes;
                                }
                                effectiveFactor += ampAddFactor * ampScale;
                            }
                        }
                    }
                    neighborSwirlDealt = dealTransformativeDamage(
                        game,
                        neighbor,
                        source,
                        "swirl",
                        null,
                        swirledEl,
                        effectiveFactor,
                        tick,
                        false,
                        true
                    );
                }

                if (spreadRes !== null && spreadRes.events.length > 0) {
                    const eventsToSettle = neighborSwirlDealt
                        ? spreadRes.events
                        : spreadRes.events.filter(
                            (sev) =>
                                sev.reaction !== "vaporize" &&
                                sev.reaction !== "melt" &&
                                sev.reaction !== "aggravate" &&
                                sev.reaction !== "spread"
                        );
                    if (eventsToSettle.length > 0) {
                        settleGaugeEvents(game, neighbor, eventsToSettle, tick, depth + 1, 0, null);
                    }
                }
            }

            // Fire / Lightning Swirl can also detonate nearby Dendro Cores
            if (swirledEl === "fire" || swirledEl === "lightning") {
                triggerDendroCoresAt(game, source, swirledEl, pos.x, pos.y, tick);
            }
            return;
        }

        case "crystal": {
            const crystalEl = ev.element;
            if (!crystalEl || crystalEl === "wind" || crystalEl === "earth" || crystalEl === "grass") return;

            const tElem = target._elem;
            if (tElem) {
                if (tick - tElem.lastCrystalTargetTick < CRYSTAL_TARGET_COOLDOWN_TICKS) return;
                tElem.lastCrystalTargetTick = tick;
            }

            const recipient = source.ownerTank ?? source.sourceEntity;
            if (!isEntityAlive(recipient) || !recipient.canReceiveElements()) return;

            const maxHp = recipient.healthData.values.maxHealth;
            if (maxHp <= 0) return;

            const bonus = safeSpiralReactionBonus(source.ownerTank);
            const scaleFactor = factor > 0 ? Math.max(0.5, Math.min(2, factor)) : 1;
            let shieldHp: number;
            if ((recipient.entityTags & EntityTags.isTank) !== 0) {
                shieldHp = Math.min(
                    maxHp * CRYSTAL_PLAYER_MAX_SHARE,
                    maxHp * CRYSTAL_PLAYER_BASE_SHARE * scaleFactor * (1 + bonus)
                );
            } else {
                const capShare =
                    recipient.isExpeditionBoss() || recipient.isSuperMob()
                        ? CRYSTAL_BOSS_MAX_SHARE
                        : CRYSTAL_MOB_MAX_SHARE;
                shieldHp = maxHp * capShare * Math.min(1, scaleFactor);
            }

            const durationTicks = ev.duration ?? CRYSTAL_DEFAULT_TICKS;
            getOrCreateElem(recipient).grantCrystalShield(crystalEl, shieldHp, durationTicks, tick);
            return;
        }

        case "burn": {
            // Periodic 4Hz Fire DoT on afflicted target (uncapped self-burn matches Gauge [6,6,6,7])
            // + close-range fire splash to adjacent hostiles gated by 0.5s/2-hit "burn:aoe" ICD window.
            if (factor <= 0) return;
            if (isEntityAlive(target) && target.canReceiveElements()) {
                dealTransformativeDamage(game, target, source, "burn", null, "fire", factor, tick, true);
            }
            const nearby = queryEligibleInCircle(game, pos.x, pos.y, BURN_AOE_RADIUS, (u) =>
                u !== target && u.canReceiveElements() && isHostileToSource(source, u)
            );
            if (nearby.length > MAX_BURN_NEIGHBORS) {
                nearby.sort((a, b) => distSq(a, pos.x, pos.y) - distSq(b, pos.x, pos.y));
                nearby.length = MAX_BURN_NEIGHBORS;
            }
            for (let i = 0; i < nearby.length; i++) {
                dealTransformativeDamage(game, nearby[i], source, "burn", "burn:aoe", "fire", factor, tick, true);
            }
            return;
        }

        case "bloom": {
            // Gauge emits bloom spawn event (factor=0, duration=150); combat owns Dendro Core entity, lifetime, cap, and Hyperbloom/Burgeon!
            spawnDendroCore(
                game,
                source,
                pos.x,
                pos.y,
                factor > 0 ? factor : BLOOM_DEFAULT_FACTOR,
                ev.duration ?? CORE_DEFAULT_LIFETIME_TICKS,
                tick
            );
            return;
        }

        case "hyperbloom": {
            // Direct fallback if Gauge ever emits hyperbloom directly
            if (factor > 0 && isEntityAlive(target) && target.canReceiveElements()) {
                dealTransformativeDamage(game, target, source, "hyperbloom", hyperbloomBucket(source, target), "grass", factor, tick, false);
            }
            return;
        }

        case "burgeon": {
            if (factor <= 0) return;
            const units = queryEligibleInCircle(game, pos.x, pos.y, BURGEON_RADIUS, (u) =>
                u === target
                    ? isEntityAlive(u) && u.canReceiveElements()
                    : u.canReceiveElements() && isHostileToSource(source, u)
            );
            for (let i = 0; i < units.length; i++) {
                dealTransformativeDamage(game, units[i], source, "burgeon", "burgeon", "grass", factor, tick, false);
            }
            return;
        }
    }
}

/** Every core a player sets off strikes mobs and dummies. Tanks keep the limit, or a handful of cores would kill one at once. */
function hyperbloomBucket(source: ElementSourceRef, target: LivingEntity): string | null {
    return source.isPlayer && isPveCombatTarget(target) ? null : "hyperbloom";
}

function dealTransformativeDamage(
    game: GameServer,
    target: LivingEntity,
    source: ElementSourceRef,
    reaction: Reaction,
    icdBucket: string | null,
    damageElement: Element | null,
    factor: number,
    tick: number,
    periodic: boolean,
    preResolvedFactor = false
): boolean {
    if (!isEntityAlive(target) || target.damageReduction <= 0 || target.isPhased()) return false;
    if (source.ownerTank && source.ownerTank.hash !== 0 && source.ownerTank.isPhased()) return false;

    const targetIsTank = (target.entityTags & EntityTags.isTank) !== 0;

    if (icdBucket !== null) {
        const tElem = getOrCreateElem(target);
        if (!tElem.allowTransformativeHit(source.actorKey, icdBucket, tick)) return false;
    }

    const pveTarget = source.isPlayer && isPveCombatTarget(target);
    const effectiveFactor = preResolvedFactor
        ? factor
        : (pveTarget ? (PVE_REACTION_FACTORS[reaction] ?? factor) : factor);
    const resistElement: Element | null = reaction === "shatter" ? "ice" : damageElement;
    const pierce = resolveSourceElementalPierce(source);
    const resistFactor = source.isPlayer
        ? elementTargetResistance(target, resistElement, pierce, reaction)
        : 1;
    const elemDmgMul = pveTarget && resistElement !== null
        ? 1 + resolveSourceElementalDamageBonus(source)
        : 1;
    const blast = reaction === "overload" || reaction === "bloom" || reaction === "burgeon" || reaction === "hyperbloom";
    const elemVulnMul = elementalVulnerabilityFactor(target, damageElement, blast ? "explosion" : "indirect");
    const base = computeReactionBaseDamage(game, source, target);
    const bonus = safeSpiralReactionBonus(source.ownerTank);
    const rawDamage = base * effectiveFactor * (1 + bonus) * target.damageReduction * resistFactor * elemDmgMul * elemVulnMul;
    if (rawDamage <= 0 || !Number.isFinite(rawDamage)) return false;

    const isPeriodicReaction = periodic || reaction === "burn" || reaction === "charged";

    const ownerSummary = source.ownerTank && source.ownerTank.hash !== 0 && source.ownerTank._effects !== null
        ? source.ownerTank._effects.summary
        : null;
    const targetSummary = target._effects !== null ? target._effects.summary : null;

    // Transformative reactions ignore attacker ATK boost/suppression while respecting Phase, Vulnerability,
    // Crystal Shield, and (for non-periodic bursts) Forcefield. Player-triggered reactions onto mobs and
    // world training dummies apply effective Defense Points once; player tanks (PvP), Sandbox dummies,
    // and mob-triggered reactions retain Defense Point exemption.
    // Continuous Burn/Charged DoTs bypass Forcefield just like Poison so they never reset Lynx's 4s recharge.
    const applyPveDefense = source.isPlayer && target.isPveDefenseTarget();
    const settled = computeSettledDamage({
        rawDamage,
        isPoison: false,
        ignoreDefense: !applyPveDefense,
        ignoreForcefield: isPeriodicReaction,
        attackerDamageBoost: 0,
        attackerSuppression: 0,
        attackerPhased: ownerSummary?.isPhased ?? false,
        attackerShieldbreaker: ownerSummary?.hasShieldbreaker ?? false,
        targetVulnerability: targetSummary?.vulnerability ?? 0,
        targetDefensePoints: applyPveDefense ? target.getEffectiveDefensePoints() : 0,
        targetForcefieldReduction: isPeriodicReaction ? 0 : target.getForcefieldReduction(),
        targetPhased: targetSummary?.isPhased ?? false,
    });

    if (settled.finalDamage <= 0) return false;

    let amount = settled.finalDamage;
    if (targetIsTank) {
        const maxSingle = target.healthData.values.maxHealth * PLAYER_REACTION_MAX_HP_SHARE;
        if (amount > maxSingle) amount = maxSingle;
    }

    if (amount <= 1e-6) return false;

    const clampScale = amount < settled.finalDamage ? amount / settled.finalDamage : 1;
    const preMitigationDamage = settled.preMitigationDamage * clampScale;
    if (!isPeriodicReaction && settled.forcefieldAbsorbed > 0 && target.forcefieldProvider?.onAbsorb) {
        target.forcefieldProvider.onAbsorb(settled.forcefieldAbsorbed * clampScale, tick);
    }

    // Pass `source = null` + `separateContact: true` with `sourceActor: source.actor`:
    // preserves full kill/assist/loot/meter/colosseum attribution while never writing persistent
    // attacker entities into `damagedEntities` or Pathfinder's per-projectile `triggeredSources`.
    target.receiveDamage(null, amount, {
        separateContact: true,
        isReaction: true,
        reactionKind: reaction,
        isReactionPeriodic: isPeriodicReaction,
        damageElement,
        isPoison: false,
        isWeapon: false,
        isSkill: source.isSkill,
        weaponIndex: source.weaponIndex,
        meterShotId: 0,
        skillSlot: source.skillSlot,
        preMitigationDamage,
        sourceActor: source.actor,
    });
    return true;
}

function syncUnfreezeIfCleared(
    target: LivingEntity,
    elem: ElementCombatState,
    wasFrozenControl: boolean,
    tick: number
): void {
    if (!wasFrozenControl) return;
    if (!elem.gauge.isFrozen(tick)) {
        elem.breakFreezeControl(tick, getFreezeImmunityTicks(target));
        target._effects?.removeSlowBySourceKey("elem:freeze", tick);
    }
}

function getFreezeImmunityTicks(target: LivingEntity): number {
    if (target._effects?.summary.cannotImmuneFreeze) return 0;
    if (target.isExpeditionBoss()) return FREEZE_IMMUNITY_BOSS_TICKS;
    if (target.isSuperMob()) return FREEZE_IMMUNITY_SUPER_TICKS;
    return FREEZE_IMMUNITY_NORMAL_TICKS;
}

function applyElementalFreezeControl(target: LivingEntity, rawDurationTicks: number, tick: number): void {
    const elem = getOrCreateElem(target);
    const stripImmune = !!target._effects?.summary.cannotImmuneFreeze;

    // Freeze-immune mobs (Frost Crystal, Icebreaker, Snowball, etc.) reject elemental Freeze unless Frostbitten
    if (!stripImmune && target.isElementFreezeImmune()) {
        elem.gauge.clearFrozen();
        elem.invalidateAuraCache();
        return;
    }

    const requested = Math.max(1, Math.round(Number.isFinite(rawDurationTicks) ? rawDurationTicks : FREEZE_DEFAULT_TICKS));

    // Boss & Super Mob control resistance: bypassed when Frostbitten so Freeze genuinely freezes them
    if (!stripImmune && target.isExpeditionBoss()) {
        elem.gauge.clearFrozen();
        elem.invalidateAuraCache();
        if (elem.frozenImmunityUntil > tick) return;
        const slowTicks = Math.min(requested, FREEZE_BOSS_SLOW_MAX_TICKS);
        elem.frozenImmunityUntil = tick + slowTicks + FREEZE_IMMUNITY_BOSS_TICKS;
        target.applyEffect("slow", {
            amount: 0.25,
            durationSec: slowTicks / SERVER_TPS,
            sourceKey: "elem:freeze_resist",
        });
        return;
    }

    if (!stripImmune && target.isSuperMob()) {
        elem.gauge.clearFrozen();
        elem.invalidateAuraCache();
        if (elem.frozenImmunityUntil > tick) return;
        const slowTicks = Math.min(Math.max(8, Math.round(requested * 0.35)), FREEZE_SUPER_SLOW_MAX_TICKS);
        elem.frozenImmunityUntil = tick + slowTicks + FREEZE_IMMUNITY_SUPER_TICKS;
        target.applyEffect("slow", {
            amount: 0.45,
            durationSec: slowTicks / SERVER_TPS,
            sourceKey: "elem:freeze_resist",
        });
        return;
    }

    // Immunity window after previous freeze/shatter prevents stunlocks unless Frostbitten
    if (stripImmune) {
        elem.frozenImmunityUntil = 0;
    } else if (elem.frozenImmunityUntil > tick) {
        elem.gauge.clearFrozen();
        elem.invalidateAuraCache();
        target.applyEffect("slow", {
            amount: 0.15,
            durationSec: 0.5,
            sourceKey: "elem:chill",
        });
        return;
    }

    const isPlayer = (target.entityTags & EntityTags.isTank) !== 0;
    const capTicks = isPlayer || target.isExpeditionBoss() ? FREEZE_PLAYER_MAX_TICKS : FREEZE_MOB_MAX_TICKS;
    const dur = Math.min(requested, capTicks);

    // Do not infinitely extend an already-active freeze past its initial cap.
    // Elemental Freeze restricts movement and dash only (firing and skills remain allowed).
    if (elem.frozenControlUntil <= tick) {
        elem.frozenControlUntil = tick + dur;
        target.applyEffect("slow", {
            amount: isPlayer ? 0.35 : 0.5,
            durationSec: dur / SERVER_TPS,
            sourceKey: "elem:freeze",
        });
    }
}

function applyChargedMicroSlow(target: LivingEntity): void {
    const amount = target.isExpeditionBoss() || target.isSuperMob() ? 0.08 : 0.15;
    target.applyEffect("slow", {
        amount,
        durationSec: 0.3,
        sourceKey: "elem:charged",
    });
}

function applyReactionPush(
    target: LivingEntity,
    fromX: number,
    fromY: number,
    magnitude: number
): void {
    if (magnitude <= 0 || target.damageReduction <= 0 || target.isPhased() || target.isDummy()) return;
    if (target.isExpeditionBoss()) return;

    const pos = target.positionData.values;
    const dx = pos.x - fromX;
    const dy = pos.y - fromY;
    const dist = Math.hypot(dx, dy);
    const nx = dist > 1e-6 ? dx / dist : 1;
    const ny = dist > 1e-6 ? dy / dist : 0;

    if ((target.entityTags & EntityTags.isTank) !== 0) {
        target.applyExternalKnockback(nx * magnitude, ny * magnitude);
        return;
    }

    // Mobs: rooted/heavy mobs resist via fieldPull (0 for Boss/rooted, 0.25 for heavy, 1 for normal)
    const share = target.fieldPull(target, 0.25);
    if (share <= 0) return;
    target.applyExternalKnockback(nx * magnitude * share, ny * magnitude * share);
}

function distSq(entity: ObjectEntity, x: number, y: number): number {
    const p = entity.positionData.values;
    const dx = p.x - x;
    const dy = p.y - y;
    return dx * dx + dy * dy;
}

// ---------------------------------------------------------------------------
// Per-Tick Entity Progression & Cleanup
// ---------------------------------------------------------------------------

/** Advances `Gauge.step(tick)`, freeze immunity transitions, and Crystal Shield expiry for one entity. */
export function stepEntityElements(entity: LivingEntity, tick: number): void {
    const elem = entity._elem;
    if (elem === null) return;

    // Expire Crystal Shield cleanly
    if (elem.crystalShield && (tick >= elem.crystalShield.untilTick || elem.crystalShield.hp <= 1e-6)) {
        elem.crystalShield = null;
    }

    // Advance Gauge ongoing reactions (burn / charged / freeze / superconduct / quicken decay)
    if (!elem.gauge.empty) {
        const stepRes = elem.gauge.step(tick);
        elem.invalidateAuraCache();
        if (stepRes.events.length > 0 && entity.canReceiveElements()) {
            settleGaugeEvents(entity.game, entity, stepRes.events, tick, 0);
        }
    }

    // Transition completed (or melted/unfrozen) elemental freeze into its immunity window
    if (elem.frozenControlUntil > 0 && (tick >= elem.frozenControlUntil || !elem.gauge.isFrozen(tick))) {
        if (elem.gauge.isFrozen(tick)) {
            elem.gauge.clearFrozen();
            elem.invalidateAuraCache();
        }
        elem.frozenControlUntil = 0;
        const immTicks = getFreezeImmunityTicks(entity);
        if (immTicks > 0) {
            elem.frozenImmunityUntil = Math.max(elem.frozenImmunityUntil, tick + immTicks);
        } else {
            elem.frozenImmunityUntil = 0;
        }
        entity._effects?.removeSlowBySourceKey("elem:freeze", tick);
    }

    // Reclaim lazy container once completely idle so unaffected entities stay on zero-alloc fast path
    if (entity._elem === elem && elem.isIdle(tick)) {
        entity._elem = null;
    }
}

/** Fully clears elemental state on deletion or loadout hot-swap. */
export function clearElementState(entity: LivingEntity): void {
    if (entity._elem !== null && entity._elem.frozenControlUntil > 0) {
        entity._effects?.removeSlowBySourceKey("elem:freeze", entity.game.tick);
    }
    entity._elem = null;
}

/**
 * Transitions elemental state on entity destruction:
 * - Animated death (`animate === true`): clears auras/shield/CC immediately while keeping the
 *   killing tick's reaction popup so ClientCamera broadcasts `[key, [], [killingReaction]]`.
 * - Instant removal (`animate === false`): drops `_elem` immediately.
 */
export function onEntityElementDestroyed(entity: LivingEntity, animate: boolean): void {
    const elem = entity._elem;
    if (elem === null) return;
    if (!animate || elem.tickReactions.length === 0) {
        entity._elem = null;
        return;
    }
    elem.markDead();
}

/** Cleanses offensive elemental auras & freeze on entering Phase (preserves defensive Crystal Shield). */
export function clearElementDebuffsOnPhase(entity: LivingEntity, tick: number): void {
    const elem = entity._elem;
    if (elem === null) return;
    elem.gauge.clear();
    elem.frozenControlUntil = 0;
    elem.invalidateAuraCache();
    entity._effects?.removeSlowBySourceKey("elem:freeze", tick);
    if (!elem.crystalShield || elem.crystalShield.untilTick <= tick || elem.crystalShield.hp <= 1e-6) {
        entity._elem = null;
    }
}

// ---------------------------------------------------------------------------
// Dendro Core (草原核) World Manager (Bounded, Non-Colliding, Zero Recursion)
// ---------------------------------------------------------------------------

const CORE_BODY_RADIUS = 18;
const CORE_NEAR_DETONATE_SYNC_TICKS = 50;

export interface DendroCoreTriggerOptions {
    readonly element?: "fire" | "lightning";
    readonly moveKind?: string;
    readonly sourceActor?: CombatActorRef;
    readonly minRadius?: number;
    readonly exclude?: (cx: number, cy: number) => boolean;
}

/**
 * Lazily constructed ObjectEntity subclass so this module has ZERO top-level
 * `class extends ObjectEntity` evaluation (prevents any circular init/TDZ crash
 * regardless of module import order).
 */
let dendroCoreCtor: (new (game: GameServer, x: number, y: number, team: Entity | null, isPlayer: boolean, lifeTicks: number) => ObjectEntity) | null = null;

function createDendroCoreEntity(
    game: GameServer,
    x: number,
    y: number,
    team: Entity | null,
    isPlayer: boolean,
    lifeTicks: number
): ObjectEntity {
    if (dendroCoreCtor === null) {
        dendroCoreCtor = class DendroCoreEntity extends ObjectEntity {
            public override nameData: NameGroup = new NameGroup(this);

            public constructor(
                g: GameServer,
                cx: number,
                cy: number,
                ownerTeam: Entity | null,
                ownerIsPlayer: boolean,
                initialLifeTicks: number
            ) {
                super(g);
                this.hasCustomCollision = true;
                this.relationsData.values.team = ownerTeam;
                this.nameData.values.name = "elem:core";
                this.nameData.values.flags = NameFlags.hiddenName;
                this.positionData.values.x = cx;
                this.positionData.values.y = cy;
                this.positionData.values.angle = 0;
                this.physicsData.values.sides = 6;
                this.physicsData.values.size = CORE_BODY_RADIUS;
                this.physicsData.values.width = initialLifeTicks;
                this.physicsData.values.pushFactor = 0;
                this.physicsData.values.absorbtionFactor = 0;
                this.physicsData.values.flags |= PhysicsFlags.noOwnTeamCollision | PhysicsFlags.canEscapeArena;
                // Color.Tank is rewritten per viewer in UpcreateCompiler to Color.EnemyTank whenever teams differ.
                this.styleData.values.color = !ownerIsPlayer && ownerTeam === null ? Color.EnemyTank : Color.Tank;
                this.styleData.values.borderWidth = 5;
                this.styleData.values.flags |= StyleFlags.hasNoDmgIndicator;
            }

            public override shouldCollideWith(_other: ObjectEntity): boolean {
                return false;
            }

            public override collidesWithOutline(): boolean {
                return false;
            }

            public override isAutoAimTargetable(): boolean {
                return false;
            }

            public override applyPhysics(): void {
                if (this.deletionAnimation) {
                    super.applyPhysics();
                    return;
                }
                this.positionData.angle += 0.04;
            }
        };
    }
    return new dendroCoreCtor(game, x, y, team, isPlayer, lifeTicks);
}

interface ActiveDendroCore {
    readonly id: number;
    readonly source: ElementSourceRef;
    readonly factor: number;
    readonly x: number;
    readonly y: number;
    readonly armTick: number;
    readonly expireTick: number;
    readonly entity: ObjectEntity;
    detonated: boolean;
}

class DendroCoreWorld {
    public readonly cores: ActiveDendroCore[] = [];
    public nextSeq = 1;
}

const dendroWorlds = new WeakMap<GameServer, DendroCoreWorld>();

function getDendroWorld(game: GameServer, create = false): DendroCoreWorld | undefined {
    let world = dendroWorlds.get(game);
    if (!world && create) {
        world = new DendroCoreWorld();
        dendroWorlds.set(game, world);
    }
    return world;
}

/** O(1) room check so projectiles & hazards spend zero work when no Dendro Cores exist. */
export function hasActiveDendroCores(game: GameServer): boolean {
    const world = getDendroWorld(game);
    return !!world && world.cores.length > 0;
}

function spawnDendroCore(
    game: GameServer,
    source: ElementSourceRef,
    originX: number,
    originY: number,
    bloomFactor: number,
    lifetimeTicks: number,
    tick: number
): void {
    const world = getDendroWorld(game, true)!;

    // Enforce per-owner cap of 5: evict & immediately rupture the oldest core owned by this attacker
    let ownerCount = 0;
    let oldestOwnerIdx = -1;
    for (let i = 0; i < world.cores.length; i++) {
        const c = world.cores[i];
        if (!c.detonated && c.source.actorKey === source.actorKey) {
            if (oldestOwnerIdx === -1) oldestOwnerIdx = i;
            ownerCount++;
        }
    }
    if (ownerCount >= CORE_MAX_PER_OWNER && oldestOwnerIdx !== -1) {
        const evicted = world.cores.splice(oldestOwnerIdx, 1)[0];
        ruptureDendroCore(game, evicted, tick);
    }

    // Enforce global room cap to prevent unbounded entity counts in large crowds
    while (world.cores.length >= CORE_MAX_PER_ROOM) {
        const oldest = world.cores.shift()!;
        removeDendroCoreEntity(oldest);
    }

    const seq = world.nextSeq++;
    const angle = (seq * 2.399963229728653) % (Math.PI * 2); // golden angle spread
    const offset = 42;
    const rawX = originX + Math.cos(angle) * offset;
    const rawY = originY + Math.sin(angle) * offset;
    const clearShare = freeWay(game, originX, originY, rawX, rawY);
    const x = originX + (rawX - originX) * Math.min(1, clearShare * 0.9);
    const y = originY + (rawY - originY) * Math.min(1, clearShare * 0.9);

    if (game.arena?.shortcutAt?.(x, y) || game.arena?.domeGrid?.at(x, y)) return;

    const life = Math.max(CORE_ARM_DELAY_TICKS + 1, Math.round(Number.isFinite(lifetimeTicks) && lifetimeTicks > 0 ? lifetimeTicks : CORE_DEFAULT_LIFETIME_TICKS));
    const entity = createDendroCoreEntity(game, x, y, source.team, source.isPlayer, life);
    world.cores.push({
        id: seq,
        source,
        factor: bloomFactor,
        x,
        y,
        armTick: tick + CORE_ARM_DELAY_TICKS,
        expireTick: tick + life,
        entity,
        detonated: false,
    });
}

function removeDendroCoreEntity(core: ActiveDendroCore): void {
    core.detonated = true;
    if (core.entity.hash !== 0 && !core.entity.deletionAnimation) {
        core.entity.destroy(false);
    }
}

function isDetonatorInactive(detonator: ElementSourceRef): boolean {
    const owner = detonator.ownerTank;
    if (owner && owner.hash !== 0 && (owner.isPhased() || owner.inTransit)) return true;
    const src = detonator.sourceEntity;
    if (src && src.hash !== 0 && src.isPhased()) return true;
    return false;
}

function canDetonateDendroCore(core: ActiveDendroCore, detonator: ElementSourceRef): boolean {
    if (isDetonatorInactive(detonator)) return false;
    if (core.source.isPlayer) {
        // Player cores can be triggered by creator, same-team allies, or hostile players (PvP),
        // NEVER hijacked by mobs against players/teammates.
        return detonator.isPlayer || detonator.team === core.source.team;
    }
    // Mob cores can be triggered by mobs (hits players) or claimed by players (hits mobs, never teammates).
    return true;
}

function resolveCoreTriggerElement(
    source: LivingEntity,
    options?: DendroCoreTriggerOptions
): "fire" | "lightning" | null {
    if (options?.element) return options.element;
    const aff = options?.moveKind ? mobAffinity(options.moveKind) : resolveEntityAttackAffinity(source);
    return aff.element === "fire" || aff.element === "lightning" ? aff.element : null;
}

function detonateMatchedCores(
    game: GameServer,
    matched: ActiveDendroCore[],
    detonator: ElementSourceRef,
    element: "fire" | "lightning",
    tick: number
): number {
    for (let i = 0; i < matched.length; i++) {
        if (element === "fire") {
            detonateBurgeon(game, matched[i], detonator, tick);
        } else {
            detonateHyperbloom(game, matched[i], detonator, tick);
        }
    }
    return matched.length;
}

function ruptureDendroCore(
    game: GameServer,
    core: ActiveDendroCore,
    tick: number
): void {
    if (core.detonated) return;
    removeDendroCoreEntity(core);

    const targets = queryEligibleInCircle(game, core.x, core.y, BLOOM_RADIUS, (u) =>
        u.canReceiveElements() && isHostileToSource(core.source, u)
    );
    for (let i = 0; i < targets.length; i++) {
        const u = targets[i];
        const dealt = dealTransformativeDamage(game, u, core.source, "bloom", "bloom", "grass", core.factor, tick, false);
        if (dealt && u._elem && u.hash !== 0) {
            u._elem.recordTickReaction("bloom", tick, false);
        }
    }
    game.emitVisualEvent?.({
        kind: VisualEventKind.BlastRing,
        x: core.x,
        y: core.y,
        radius: BLOOM_RADIUS,
        color: 0x58d66b,
        durationMs: 260,
    });
}

function detonateBurgeon(
    game: GameServer,
    core: ActiveDendroCore,
    detonator: ElementSourceRef,
    tick: number
): void {
    if (core.detonated) return;
    removeDendroCoreEntity(core);

    const targets = queryEligibleInCircle(game, core.x, core.y, BURGEON_RADIUS, (u) =>
        u.canReceiveElements() && isHostileToSource(detonator, u)
    );
    for (let i = 0; i < targets.length; i++) {
        const u = targets[i];
        const dealt = dealTransformativeDamage(game, u, detonator, "burgeon", "burgeon", "grass", BURGEON_DEFAULT_FACTOR, tick, false);
        if (dealt && u._elem && u.hash !== 0) {
            u._elem.recordTickReaction("burgeon", tick, false);
        }
    }
    game.emitVisualEvent?.({
        kind: VisualEventKind.BlastRing,
        x: core.x,
        y: core.y,
        radius: BURGEON_RADIUS,
        color: 0xd8a828,
        durationMs: 280,
    });
}

function detonateHyperbloom(
    game: GameServer,
    core: ActiveDendroCore,
    detonator: ElementSourceRef,
    tick: number
): void {
    if (core.detonated) return;
    removeDendroCoreEntity(core);

    const candidates = queryEligibleInCircle(game, core.x, core.y, HYPERBLOOM_SEEK_RANGE, (u) => {
        if (!u.canReceiveElements() || !isHostileToSource(detonator, u)) return false;
        if (!u.isAutoAimTargetable()) return false;
        const eff = u._effects;
        if (eff && (eff.summary.isStealthed || eff.summary.isOpticallyInvisible)) {
            if (distSq(u, core.x, core.y) > 150 * 150) return false;
        }
        return true;
    });

    if (candidates.length === 0) return;

    // Prioritize real enemies over training dummies, then closest
    let best = candidates[0];
    let bestScore = (best.isDummy() ? 1e9 : 0) + distSq(best, core.x, core.y);
    for (let i = 1; i < candidates.length; i++) {
        const c = candidates[i];
        const score = (c.isDummy() ? 1e9 : 0) + distSq(c, core.x, core.y);
        if (score < bestScore) {
            best = c;
            bestScore = score;
        }
    }

    const hitPos = best.positionData.values;
    const hitUnits = queryEligibleInCircle(game, hitPos.x, hitPos.y, HYPERBLOOM_SPLASH_RADIUS, (u) =>
        u === best || (u.canReceiveElements() && isHostileToSource(detonator, u))
    );
    for (let i = 0; i < hitUnits.length; i++) {
        const u = hitUnits[i];
        const dealt = dealTransformativeDamage(game, u, detonator, "hyperbloom", hyperbloomBucket(detonator, u), "grass", HYPERBLOOM_DEFAULT_FACTOR, tick, false);
        if (dealt && u._elem && u.hash !== 0) {
            u._elem.recordTickReaction("hyperbloom", tick, false);
        }
    }

    game.emitVisualEvent?.({
        kind: VisualEventKind.Arc,
        x: core.x,
        y: core.y,
        to: { x: hitPos.x, y: hitPos.y },
        radius: Math.hypot(hitPos.x - core.x, hitPos.y - core.y),
        color: 0x6ce85e,
        durationMs: 240,
    }, undefined, undefined, undefined, best);
}

function triggerDendroCoresAt(
    game: GameServer,
    detonator: ElementSourceRef,
    element: "fire" | "lightning",
    x: number,
    y: number,
    tick: number
): void {
    const world = getDendroWorld(game);
    if (!world || world.cores.length === 0) return;
    if (isDetonatorInactive(detonator)) return;

    const rSq = CORE_HIT_TRIGGER_RADIUS * CORE_HIT_TRIGGER_RADIUS;
    const matched: ActiveDendroCore[] = [];

    for (let i = world.cores.length - 1; i >= 0; i--) {
        const core = world.cores[i];
        if (core.detonated || core.entity.hash === 0) {
            world.cores.splice(i, 1);
            continue;
        }
        if (tick < core.armTick) continue;
        if (!canDetonateDendroCore(core, detonator)) continue;
        const dx = core.x - x;
        const dy = core.y - y;
        if (dx * dx + dy * dy > rSq) continue;
        if (game.arena?.shortcutAt?.(core.x, core.y)) continue;
        if (!canLineReach(game, x, y, core.x, core.y)) continue;
        world.cores.splice(i, 1);
        matched.push(core);
    }

    detonateMatchedCores(game, matched, detonator, element, tick);
}

/**
 * Triggers armed Dendro Cores intersecting an active circular fire/lightning effect (explosions,
 * molten ground, discharge, sunflare nova/aura, pin strike, fire patches). Never call during warnings.
 */
export function triggerDendroCoresInCircle(
    game: GameServer,
    source: LivingEntity,
    x: number,
    y: number,
    radius: number,
    tick: number,
    options?: DendroCoreTriggerOptions
): number {
    const world = getDendroWorld(game);
    if (!world || world.cores.length === 0) return 0;
    if (radius < 0 || !Number.isFinite(radius)) return 0;
    if (game.arena?.shortcutAt?.(x, y)) return 0;

    const element = resolveCoreTriggerElement(source, options);
    if (!element) return 0;
    const detonator = buildSourceRef(source, options?.sourceActor ? { sourceActor: options.sourceActor } : undefined);
    if (isDetonatorInactive(detonator)) return 0;

    const reach = radius + CORE_BODY_RADIUS;
    const rSq = reach * reach;
    const minOuter = options?.minRadius !== undefined && options.minRadius > 0
        ? Math.max(0, options.minRadius - CORE_BODY_RADIUS)
        : 0;
    const minSq = minOuter * minOuter;
    const exclude = options?.exclude;
    const matched: ActiveDendroCore[] = [];

    for (let i = world.cores.length - 1; i >= 0; i--) {
        const core = world.cores[i];
        if (core.detonated || core.entity.hash === 0) {
            world.cores.splice(i, 1);
            continue;
        }
        if (tick < core.armTick) continue;
        if (!canDetonateDendroCore(core, detonator)) continue;
        const dx = core.x - x;
        const dy = core.y - y;
        const dSq = dx * dx + dy * dy;
        if (dSq > rSq || (minSq > 0 && dSq < minSq)) continue;
        if (exclude && exclude(core.x, core.y)) continue;
        if (game.arena?.shortcutAt?.(core.x, core.y)) continue;
        if (!canLineReach(game, x, y, core.x, core.y)) continue;
        world.cores.splice(i, 1);
        matched.push(core);
    }

    return detonateMatchedCores(game, matched, detonator, element, tick);
}

/**
 * Triggers armed Dendro Cores intersecting an active segment/capsule (lasers, arcs, wires, slag trails,
 * high-speed projectile swept motion). Checks line-of-sight along both (a -> closest) and (closest -> core).
 */
export function triggerDendroCoresOnSegment(
    game: GameServer,
    source: LivingEntity,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    halfWidth: number,
    tick: number,
    options?: DendroCoreTriggerOptions
): number {
    const world = getDendroWorld(game);
    if (!world || world.cores.length === 0) return 0;
    if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)) return 0;

    const element = resolveCoreTriggerElement(source, options);
    if (!element) return 0;
    const detonator = buildSourceRef(source, options?.sourceActor ? { sourceActor: options.sourceActor } : undefined);
    if (isDetonatorInactive(detonator)) return 0;

    const reach = Math.max(0, halfWidth) + CORE_BODY_RADIUS;
    const reachSq = reach * reach;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const matched: ActiveDendroCore[] = [];

    for (let i = world.cores.length - 1; i >= 0; i--) {
        const core = world.cores[i];
        if (core.detonated || core.entity.hash === 0) {
            world.cores.splice(i, 1);
            continue;
        }
        if (tick < core.armTick) continue;
        if (!canDetonateDendroCore(core, detonator)) continue;

        const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, ((core.x - ax) * dx + (core.y - ay) * dy) / lenSq)) : 0;
        const cx = ax + t * dx;
        const cy = ay + t * dy;
        const ox = core.x - cx;
        const oy = core.y - cy;
        if (ox * ox + oy * oy > reachSq) continue;
        if (game.arena?.shortcutAt?.(cx, cy) || game.arena?.shortcutAt?.(core.x, core.y)) continue;
        if (!canLineReach(game, ax, ay, cx, cy) || !canLineReach(game, cx, cy, core.x, core.y)) continue;
        world.cores.splice(i, 1);
        matched.push(core);
    }

    return detonateMatchedCores(game, matched, detonator, element, tick);
}

/**
 * Triggers armed Dendro Cores intersecting an active conical sector (flamethrower, flame cones/fans).
 */
export function triggerDendroCoresInSector(
    game: GameServer,
    source: LivingEntity,
    x: number,
    y: number,
    angle: number,
    halfArcRad: number,
    radius: number,
    tick: number,
    options?: DendroCoreTriggerOptions
): number {
    const world = getDendroWorld(game);
    if (!world || world.cores.length === 0) return 0;
    if (radius < 0 || !Number.isFinite(radius)) return 0;
    if (game.arena?.shortcutAt?.(x, y)) return 0;

    const element = resolveCoreTriggerElement(source, options);
    if (!element) return 0;
    const detonator = buildSourceRef(source, options?.sourceActor ? { sourceActor: options.sourceActor } : undefined);
    if (isDetonatorInactive(detonator)) return 0;

    const reach = radius + CORE_BODY_RADIUS;
    const reachSq = reach * reach;
    const matched: ActiveDendroCore[] = [];

    for (let i = world.cores.length - 1; i >= 0; i--) {
        const core = world.cores[i];
        if (core.detonated || core.entity.hash === 0) {
            world.cores.splice(i, 1);
            continue;
        }
        if (tick < core.armTick) continue;
        if (!canDetonateDendroCore(core, detonator)) continue;

        const dx = core.x - x;
        const dy = core.y - y;
        const dSq = dx * dx + dy * dy;
        if (dSq > reachSq) continue;
        if (dSq > 1e-6) {
            const dist = Math.sqrt(dSq);
            const off = Math.atan2(dy, dx) - angle;
            const diff = Math.abs(Math.atan2(Math.sin(off), Math.cos(off)));
            const edge = Math.asin(Math.min(1, CORE_BODY_RADIUS / dist));
            if (diff > halfArcRad + edge) continue;
        }
        if (game.arena?.shortcutAt?.(core.x, core.y)) continue;
        if (!canLineReach(game, x, y, core.x, core.y)) continue;
        world.cores.splice(i, 1);
        matched.push(core);
    }

    return detonateMatchedCores(game, matched, detonator, element, tick);
}

/**
 * Finds the nearest armed, unobstructed Dendro Core entity that `source` may trigger within `range`.
 * Used by lock-on lightning turrets (Arc Coil) when no enemy living unit is in range.
 */
export function findTriggerableDendroCoreEntity(
    game: GameServer,
    source: LivingEntity,
    x: number,
    y: number,
    range: number,
    tick: number,
    accept?: (cx: number, cy: number) => boolean,
    options?: DendroCoreTriggerOptions
): ObjectEntity | null {
    const world = getDendroWorld(game);
    if (!world || world.cores.length === 0) return null;
    if (range <= 0 || !Number.isFinite(range)) return null;

    const element = resolveCoreTriggerElement(source, options);
    if (!element) return null;
    const detonator = buildSourceRef(source, options?.sourceActor ? { sourceActor: options.sourceActor } : undefined);
    if (isDetonatorInactive(detonator)) return null;

    const rangeSq = range * range;
    let best: ActiveDendroCore | null = null;
    let bestDistSq = Infinity;

    for (let i = 0; i < world.cores.length; i++) {
        const core = world.cores[i];
        if (core.detonated || core.entity.hash === 0 || core.entity.deletionAnimation) continue;
        if (tick < core.armTick) continue;
        if (!canDetonateDendroCore(core, detonator)) continue;
        const dx = core.x - x;
        const dy = core.y - y;
        const dSq = dx * dx + dy * dy;
        if (dSq > rangeSq || dSq >= bestDistSq) continue;
        if (accept && !accept(core.x, core.y)) continue;
        if (game.arena?.shortcutAt?.(core.x, core.y)) continue;
        if (!canLineReach(game, x, y, core.x, core.y)) continue;
        best = core;
        bestDistSq = dSq;
    }

    return best ? best.entity : null;
}

/**
 * Triggers a specific targeted Dendro Core entity (e.g., direct Arc Coil zap).
 */
export function triggerDendroCoreEntity(
    game: GameServer,
    source: LivingEntity,
    target: ObjectEntity,
    tick: number,
    options?: DendroCoreTriggerOptions
): boolean {
    const world = getDendroWorld(game);
    if (!world || world.cores.length === 0) return false;

    const element = resolveCoreTriggerElement(source, options);
    if (!element) return false;
    const detonator = buildSourceRef(source, options?.sourceActor ? { sourceActor: options.sourceActor } : undefined);
    if (isDetonatorInactive(detonator)) return false;

    const sx = source.positionData.values.x;
    const sy = source.positionData.values.y;
    for (let i = world.cores.length - 1; i >= 0; i--) {
        const core = world.cores[i];
        if (core.entity !== target) continue;
        if (core.detonated || core.entity.hash === 0) {
            world.cores.splice(i, 1);
            return false;
        }
        if (tick < core.armTick) return false;
        if (!canDetonateDendroCore(core, detonator)) return false;
        if (game.arena?.shortcutAt?.(core.x, core.y)) return false;
        if (!canLineReach(game, sx, sy, core.x, core.y)) return false;
        world.cores.splice(i, 1);
        detonateMatchedCores(game, [core], detonator, element, tick);
        return true;
    }
    return false;
}

/**
 * Per-tick world progression for active Dendro Cores (called from EntityManager.tick before cameras).
 * Zero cost when no cores exist in the room.
 */
export function tickElementWorld(game: GameServer, tick: number): void {
    const world = getDendroWorld(game);
    if (!world || world.cores.length === 0) return;

    const { entities } = game;
    const inner = entities.inner;
    const lastId = entities.lastId;

    // 1. Check direct Fire/Lightning live physical projectiles overlapping armed Dendro Cores
    for (let i = world.cores.length - 1; i >= 0; i--) {
        const core = world.cores[i];
        if (core.detonated || core.entity.hash === 0) {
            world.cores.splice(i, 1);
            continue;
        }

        const left = Math.max(0, core.expireTick - tick);
        if (left <= CORE_NEAR_DETONATE_SYNC_TICKS || left % 5 === 0) {
            if (core.entity.physicsData.values.width !== left) {
                core.entity.physicsData.width = left;
            }
        }

        if (tick < core.armTick) continue;

        let triggerShot: LivingEntity | null = null;
        let triggerEl: "fire" | "lightning" | null = null;

        try {
            if (lastId >= 0) {
                const nearby = entities.collisionManager.retrieve(core.x, core.y, CORE_DIRECT_SHOT_RADIUS, CORE_DIRECT_SHOT_RADIUS);
                for (let w = 0, maxW = Math.min(nearby.maxWord, lastId >>> 5); w <= maxW && !triggerShot; w++) {
                    for (let chunk = nearby.data[w]; chunk; chunk &= chunk - 1) {
                        const ent = inner[(w << 5) + 31 - Math.clz32(chunk & -chunk)];
                        if (!isLiveEntity(ent) || !ent.isProjectileFlag || ent.deletionAnimation || !ent.isPhysical) continue;
                        if (ent.physicsData.values.sides <= 0 || ent.isShield() || ent.isCover()) continue;
                        if ((ent.positionData.values.flags & PositionFlags.canMoveThroughWalls) !== 0) continue;
                        if ("canDirectTriggerDendroCore" in ent && !(ent as { canDirectTriggerDendroCore(): boolean }).canDirectTriggerDendroCore()) continue;
                        const p = ent.positionData.values;
                        const reach = CORE_BODY_RADIUS + Math.max(0, ent.physicsData.values.size);
                        const dx = p.x - core.x;
                        const dy = p.y - core.y;
                        if (dx * dx + dy * dy > reach * reach) continue;
                        const aff = resolveEntityAttackAffinity(ent);
                        if (aff.element !== "fire" && aff.element !== "lightning") continue;
                        const src = buildSourceRef(ent);
                        if (!canDetonateDendroCore(core, src)) continue;
                        if (!canLineReach(game, p.x, p.y, core.x, core.y)) continue;
                        triggerShot = ent;
                        triggerEl = aff.element;
                        break;
                    }
                }
            }
        } catch {
            // Grid unavailable outside active tick
        }

        if (triggerShot && triggerEl) {
            world.cores.splice(i, 1);
            const detonator = buildSourceRef(triggerShot);
            if (triggerEl === "fire") {
                detonateBurgeon(game, core, detonator, tick);
            } else {
                detonateHyperbloom(game, core, detonator, tick);
            }
            continue;
        }

        // 2. Natural 6.0s expiration -> Bloom rupture
        if (tick >= core.expireTick) {
            world.cores.splice(i, 1);
            ruptureDendroCore(game, core, tick);
        }
    }
}

/** Silently removes all active Dendro Cores owned by `ownerTank` without rupturing them (e.g. Sandbox hot-swap). */
export function clearOwnerDendroCores(game: GameServer, ownerTank: LivingEntity): void {
    const world = getDendroWorld(game);
    if (!world || world.cores.length === 0) return;
    for (let i = world.cores.length - 1; i >= 0; i--) {
        const core = world.cores[i];
        if (core.source.ownerTank === ownerTank || core.source.sourceEntity === ownerTank) {
            removeDendroCoreEntity(core);
            world.cores.splice(i, 1);
        }
    }
}

/** Cleans up all active Dendro Cores when a GameServer resets or shuts down. */
export function clearElementWorld(game: GameServer): void {
    const world = getDendroWorld(game);
    if (!world) return;
    for (let i = 0; i < world.cores.length; i++) {
        removeDendroCoreEntity(world.cores[i]);
    }
    world.cores.length = 0;
    dendroWorlds.delete(game);
}

/** Inspection helper for tests: active Dendro Core count in a room (returns primitive count, never entities). */
export function getActiveDendroCoreCount(game: GameServer, ownerActorKey?: number): number {
    const world = getDendroWorld(game);
    if (!world) return 0;
    if (ownerActorKey === undefined) return world.cores.length;
    let count = 0;
    for (let i = 0; i < world.cores.length; i++) {
        if (!world.cores[i].detonated && world.cores[i].source.actorKey === ownerActorKey) count++;
    }
    return count;
}
