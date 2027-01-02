import {
    basePenetration,
    expedition,
    fullHits,
    pvp,
    VisualEventKind,
    WEAPON_BY_ID,
    type Rarity,
} from "../../../../shared/src";
import type { Affinity, Element } from "../../../../shared/src/catalog/affinities";
import { Stat } from "../../Const/Enums";
import type LivingEntity from "../../Entity/Live";
import type TankBody from "../../Entity/Tank/TankBody";
import { isShot, livingInCircle, livingOnLine } from "../abilities/area";
import { computeSettledDamage, type CombatActorRef } from "../damage";
import {
    computeHitReactionSplits,
    elementalVulnerabilityFactor,
    evaluateElementHit,
    isPveCombatTarget,
    playerElementDamageFactor,
    playerElementResistanceFactor,
    rollPhysicalCrit,
    settleElementEvents,
    triggerDendroCoresInCircle,
} from "../elementCombat";
import {
    computeProjectileAttackMultiplier,
    pastShields,
    SHIELD_REFERENCE_BODY_DAMAGE,
} from "../shields/absorption";
import { AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ, isTargetTargetableByAutoAim } from "../vision";
import type { ProgramHarm, ProgramImpact } from "./types";

/** World units that "focused-blast" makes of every blast radius. */
export const CONCENTRATED_BLAST_RADIUS = 35;

export const ELEMENT_AFFINITIES: Record<Element, Affinity> = {
    fire: Object.freeze({ element: "fire", units: 1, group: "program:fire", ticks: 25, hits: 1, blunt: false }),
    water: Object.freeze({ element: "water", units: 1, group: "program:water", ticks: 25, hits: 1, blunt: false }),
    ice: Object.freeze({ element: "ice", units: 1, group: "program:ice", ticks: 25, hits: 1, blunt: false }),
    lightning: Object.freeze({ element: "lightning", units: 1, group: "program:lightning", ticks: 25, hits: 1, blunt: false }),
    wind: Object.freeze({ element: "wind", units: 1, group: "program:wind", ticks: 25, hits: 1, blunt: false }),
    earth: Object.freeze({ element: "earth", units: 1, group: "program:earth", ticks: 25, hits: 1, blunt: true }),
    grass: Object.freeze({ element: "grass", units: 1, group: "program:grass", ticks: 25, hits: 1, blunt: false }),
};

export const BLAST_COLORS: Record<Element, number> = {
    fire: 0xf2762e,
    water: 0x26b4ff,
    ice: 0x7be0f2,
    lightning: 0x9b5de5,
    wind: 0x48c9a9,
    earth: 0xd9a438,
    grass: 0x6ab845,
};

export interface StrikeOwner {
    readonly tank: TankBody;
    /** A curse's host is immune to the shots it emits, including their splash. */
    readonly exclude?: LivingEntity;
    readonly weaponIndex: number;
    readonly actor: CombatActorRef;
    readonly spawnPierce: number;
    readonly spawnElemBonus: number;
    readonly spawnCritLevel: number;
}

/** Non-entity combat carrier used by Caster.hurt and Caster.blast without taking an entity slot. */
function makeStrikeCarrier(
    owner: StrikeOwner,
    x: number,
    y: number,
    element: Element | null,
    rarity: Rarity,
    bonusCritPct = 0,
): LivingEntity {
    const { tank, weaponIndex, actor } = owner;
    const { game } = tank;
    const team = tank.relationsData.values.team;
    const combatScale = game.arena?.playerDamage ? { weapon: rarity, camera: tank.cameraEntity } : undefined;
    const pos = { x, y, angle: 0 };

    const carrier = {
        game,
        id: tank.id,
        hash: tank.hash || 1,
        preservedHash: tank.preservedHash,
        entityTags: 0,
        isProjectileFlag: true,
        isPhysical: false,
        deletionAnimation: null,
        weaponRarity: rarity,
        combatScale,
        talents: tank.talents,
        plateDamageFactor: 1,
        nameData: tank.nameData,
        positionData: { values: pos, x, y, angle: 0 },
        relationsData: { values: { team, owner: tank } },
        duelOwner: tank,
        isWeaponProjectile: () => true,
        isSkillDamageSource: () => false,
        isPlayerCombatSource: () => true,
        isProjectile: () => true,
        isDrone: () => false,
        isSummonDamageSource: () => false,
        allowsOvercrit: () => true,
        getMeterWeaponIndex: () => weaponIndex,
        getMeterShotId: () => 0,
        getMeterSkillSlot: () => null,
        getElementWeaponId: () => (element === null ? "cannon" : null),
        getElementMobKind: () => null,
        getElementRarity: () => rarity,
        getElementalPierce: () => (tank.hash !== 0 ? tank.getElementalPierce() : owner.spawnPierce),
        getElementalDamageBonus: () => (tank.hash !== 0 ? tank.getElementalDamageBonus() : owner.spawnElemBonus),
        getCritLevel: () => (tank.hash !== 0 ? tank.getCritLevel() : owner.spawnCritLevel),
        getBonusCritChance: (target?: LivingEntity) =>
            (tank.hash !== 0 ? tank.getBonusCritChance(target) : 0) + bonusCritPct / 100,
        resolveCombatOwnerLiving: () => (tank.hash !== 0 && !tank.deletionAnimation ? tank : null),
        toCombatActorRef: () => actor,
        projectileBonus: (target?: LivingEntity) => {
            const breaker = tank.talents?.breaker;
            return breaker && (!target || target.getForcefieldReduction() > 0) ? breaker.damage / 100 : 0;
        },
        summonVulnerability: () => 0,
        damageFactor(target: LivingEntity, kind: "contact" | "skill" | "reflect" | "shield" | "strike" = "contact"): number {
            const convert = game.arena?.playerDamage;
            if (!convert) return 1;
            const a = team ?? (combatScale ? combatScale.camera : null);
            const b = target.relationsData.values.team ?? (target.combatScale && "weapon" in target.combatScale ? target.combatScale.camera : null);
            return a !== b && a?.cameraData && b?.cameraData ? convert(carrier as unknown as LivingEntity, target, kind) : 1;
        },
        onKill(killed: LivingEntity, weapon: LivingEntity) {
            tank.onKill(killed, weapon);
        },
    };
    return carrier as unknown as LivingEntity;
}

/** Settle damage in points (33 = one same-rarity Cannon shot) onto one enemy target. */
export function hurtTarget(
    owner: StrikeOwner,
    target: LivingEntity,
    points: number,
    element: Element | null,
    rarity: Rarity,
    origin?: { readonly x: number; readonly y: number },
    bonusCritPct = 0,
    kind: ProgramHarm = "projectile",
    /** The projectile behind a field or a blast: its own critical chance counts, and it hears of the hit. */
    impact?: ProgramImpact,
): number {
    if (!target.hash || target.deletionAnimation || target.healthData.values.health <= 0.0001 || points <= 0) return 0;
    const { tank } = owner;
    const { game } = tank;
    if (tank.hash !== 0 && !tank.deletionAnimation && tank.isPhased()) return 0;
    const team = tank.relationsData.values.team;
    if (target === tank || target === owner.exclude || (team !== null && target.relationsData.values.team === team)) return 0;
    if (target.isPhased() || target.damageReduction <= 0) return 0;
    const tPos = target.positionData.values;
    if (game.arena.shortcutAt(tPos.x, tPos.y) || game.arena.domeGrid?.at(tPos.x, tPos.y)) return 0;
    const fromX = origin ? origin.x : tank.positionData.values.x;
    const fromY = origin ? origin.y : tank.positionData.values.y;
    if (origin && game.arena.domeGrid?.between(origin, tPos)) return 0;

    const carrier = makeStrikeCarrier(owner, fromX, fromY, element, rarity, bonusCritPct + (impact?.bonusCritPct(target) ?? 0));
    const cannon = WEAPON_BY_ID.cannon;
    const layer = cannon.rarities[rarity].barrels[0];
    const mode = game.arena?.multipliers ?? pvp;
    const statLevels = tank.cameraEntity.cameraData?.values.statLevels.values;
    const bulletDamage = statLevels ? statLevels[Stat.BulletDamage] : 0;
    const bulletPen = statLevels ? statLevels[Stat.BulletPenetration] : 0;
    const dpt = (7 + bulletDamage * 3) * layer.dmg * mode.damage[rarity];
    const pen = basePenetration(bulletPen) * layer.hp * mode.penetration[rarity];
    const scale = points / 33;

    const shieldThreat = (pen / SHIELD_REFERENCE_BODY_DAMAGE) * dpt * scale * computeProjectileAttackMultiplier(carrier);
    const passed = pastShields(target, carrier, shieldThreat, { x: fromX, y: fromY });
    if (passed <= 0) return 0;

    const factor = carrier.damageFactor(target);
    let rawDamage: number;
    if (mode === expedition && isPveCombatTarget(target) && cannon.mobHit) {
        rawDamage = (cannon.mobHit.damage[rarity] ?? 1) * dpt * factor * scale * passed * target.damageReduction;
    } else {
        const touches = (pen * carrier.damageFactor(target, "strike")) / factor /
            Math.max(SHIELD_REFERENCE_BODY_DAMAGE, target.getCollisionDamageAgainst(carrier));
        rawDamage = dpt * factor * fullHits(touches) * scale * passed * target.damageReduction;
    }
    if (rawDamage <= 0) return 0;

    if (target.blocksHit(carrier, { isWeapon: true })) return 0;
    if (kind === "poison") {
        // Poison stores Step 1 damage and pays vulnerability and resistance as it ticks.
        target.applyEffect("poison", {
            amount: rawDamage * computeProjectileAttackMultiplier(carrier), sourceActor: owner.actor,
            isWeapon: true, weaponIndex: owner.weaponIndex, damageElement: element,
            elementalPierce: carrier.getElementalPierce(), elementalDamageBonus: carrier.getElementalDamageBonus(),
        });
        return 0;
    }
    const tick = game.tick;
    const elemHit = target.canReceiveElements()
        ? evaluateElementHit(carrier, target, tick, {
            isWeapon: true,
            isSkill: false,
            weaponIndex: owner.weaponIndex,
            sourceActor: owner.actor,
            ...(element !== null ? { affinityOverride: ELEMENT_AFFINITIES[element] } : {}),
        })
        : null;
    if (elemHit && elemHit.multiplier !== 1) rawDamage *= elemHit.multiplier;

    const ownerLiving = carrier.resolveCombatOwnerLiving();
    const attacker = ownerLiving?._effects?.summary;
    const state = target._effects?.summary;
    const settled = computeSettledDamage({
        rawDamage,
        attackerDamageBoost:
            (attacker?.damageBoost ?? 0) +
            carrier.projectileBonus(target) +
            (ownerLiving ? ownerLiving.getKitDamageBonusAgainst(target, carrier) : 0),
        attackerSuppression: attacker?.suppression ?? 0,
        attackerPhased: attacker?.isPhased,
        attackerShieldbreaker: attacker?.hasShieldbreaker,
        targetVulnerability: state?.vulnerability ?? 0,
        extraVulnerability:
            (ownerLiving ? ownerLiving.getKitExtraVulnAgainst(target, carrier) : 0) +
            target.getFieldExtraVuln(),
        targetDefensePoints:
            target.getEffectiveDefensePoints() *
            Math.max(0, 1 - (ownerLiving ? ownerLiving.getKitArmorIgnoreAgainst(target, true) : 0)),
        targetForcefieldReduction: target.getForcefieldReduction(),
        targetPhased: state?.isPhased,
    });

    const damageElement = elemHit ? elemHit.element : element;
    const critMul = (impact || kind !== "indirect") && settled.finalDamage > 0 ? rollPhysicalCrit(carrier, target, true, false) : 1;
    const directRes = settled.finalDamage > 0 ? playerElementResistanceFactor(carrier, target, damageElement, null) : 1;
    const vuln = elementalVulnerabilityFactor(target, damageElement, kind);
    const directElemMul = settled.finalDamage > 0
        ? playerElementDamageFactor(carrier, target, damageElement) * vuln
        : 1;
    const directScale = critMul * directRes * directElemMul;
    const directFinal = settled.finalDamage * directScale;
    let finalDamage = directFinal;
    let preMitigationDamage = settled.preMitigationDamage * directScale;
    let forcefieldAbsorbed = settled.forcefieldAbsorbed * directScale;
    let addFinal = 0;

    if (elemHit && elemHit.additiveRaw > 0 && !attacker?.isPhased && !state?.isPhased) {
        const addRes = playerElementResistanceFactor(carrier, target, damageElement, elemHit.additiveReaction);
        const addPre = elemHit.additiveRaw * target.damageReduction * settled.vulnMul * addRes * vuln;
        const addPostDp = addPre * settled.dpMul;
        addFinal = addPostDp * settled.ffMul;
        finalDamage += addFinal;
        preMitigationDamage += addPre;
        forcefieldAbsorbed += addPostDp * (1 - settled.ffMul);
    }

    if (finalDamage <= 0) {
        if (elemHit) settleElementEvents(game, target, elemHit, tick);
        return 0;
    }

    if (forcefieldAbsorbed > 0) target.forcefieldProvider?.onAbsorb?.(forcefieldAbsorbed, tick);
    target.receiveDamage(carrier, finalDamage, {
        isWeapon: true,
        isSkill: false,
        separateContact: true,
        weaponIndex: owner.weaponIndex,
        meterShotId: 0,
        preMitigationDamage,
        dpMul: settled.dpMul,
        sourceActor: owner.actor,
        damageElement,
        isCrit: critMul > 1,
        reactionSplits: computeHitReactionSplits(elemHit, directFinal, addFinal),
    });
    if (elemHit) settleElementEvents(game, target, elemHit, tick);
    impact?.onHit(target, finalDamage);
    return finalDamage;
}

type Point = { readonly x: number; readonly y: number };

/** An arc or strip hits from the closest point on it, even after its projectile is gone. */
export function touchLine(tank: TankBody, a: Point, b: Point, half: number, touch: (unit: LivingEntity, from: Point) => void) {
    const { game } = tank, { team } = tank.relationsData.values;
    if (tank.hash && !tank.deletionAnimation && tank.isPhased()) return;
    const dx = b.x - a.x, dy = b.y - a.y, lengthSq = dx * dx + dy * dy;
    for (const unit of livingOnLine(game, a.x, a.y, b.x, b.y, half, u =>
        u !== tank && !isShot(u) && !u.isShield() && !u.isPhased() && u.damageReduction > 0 &&
        (team === null || u.relationsData.values.team !== team))) {
        const p = unit.positionData.values;
        if (game.arena.shortcutAt(p.x, p.y) || game.arena.domeGrid?.at(p.x, p.y)) continue;
        const dot = (p.x - a.x) * dx + (p.y - a.y) * dy;
        const from = dot <= 0 ? a : dot >= lengthSq ? b : { x: a.x + dx * dot / lengthSq, y: a.y + dy * dot / lengthSq };
        if (!game.arena.domeGrid?.between(from, p)) touch(unit, from);
    }
}

/** Area blast in points (33 = one Cannon shot) to all enemies in `radius`, ignoring walls in between. */
export function blastArea(
    owner: StrikeOwner,
    x: number,
    y: number,
    radius: number,
    points: number,
    element: Element | null,
    rarity: Rarity,
    bonusCritPct = 0,
    impact?: ProgramImpact,
): void {
    if (radius <= 0) return;
    const { tank } = owner;
    const { game } = tank;
    if (tank.hash !== 0 && !tank.deletionAnimation && tank.isPhased()) return;
    if (game.arena.domeGrid?.at(x, y) || game.arena.shortcutAt(x, y)) return;

    const color = element ? BLAST_COLORS[element] : 0xf2762e;
    game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius, color, durationMs: 260 });

    if (element === "fire" || element === "lightning") {
        const carrier = makeStrikeCarrier(owner, x, y, element, rarity, bonusCritPct);
        triggerDendroCoresInCircle(game, carrier, x, y, radius, game.tick, { element, sourceActor: owner.actor });
    }

    if (points <= 0) return;
    const team = tank.relationsData.values.team;
    const targets = livingInCircle(game, x, y, radius, (u) => {
        if (u === tank || isShot(u) || u.isShield() || u.isPhased() || u.damageReduction <= 0) return false;
        if (team !== null && u.relationsData.values.team === team) return false;
        return !game.arena.shortcutAt(u.positionData.values.x, u.positionData.values.y);
    });
    const origin = { x, y };
    for (let i = 0; i < targets.length; i++) {
        hurtTarget(owner, targets[i], points, element, rarity, origin, bonusCritPct, "explosion", impact);
    }
}

/** Living enemies whose bodies reach into `(x, y, radius)` and that weapons may aim at, nearest first. */
export function findEnemies(tank: TankBody, x: number, y: number, radius: number): LivingEntity[] {
    if (radius <= 0) return [];
    const { game } = tank;
    const team = tank.relationsData.values.team;
    const found = livingInCircle(game, x, y, radius, (u) => {
        if (u === tank || u.isProjectile() || u.isShield() || u.isCover() || u.isPhased() || u.damageReduction <= 0) return false;
        if (team !== null && u.relationsData.values.team === team) return false;
        const pos = u.positionData.values;
        if (game.arena.shortcutAt(pos.x, pos.y) || game.arena.domeGrid?.at(pos.x, pos.y)) return false;
        return isTargetTargetableByAutoAim(u, x, y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ);
    });
    if (found.length > 1) {
        found.sort((a, b) => {
            const da = (a.positionData.values.x - x) ** 2 + (a.positionData.values.y - y) ** 2;
            const db = (b.positionData.values.x - x) ** 2 + (b.positionData.values.y - y) ** 2;
            return da - db;
        });
    }
    return found;
}
