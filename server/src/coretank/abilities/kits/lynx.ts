import {
    AbilityActivePhase,
    AbilityPassiveStatus,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { Color, PhysicsFlags, Stat, StyleFlags } from "../../../Const/Enums";
import ObjectEntity from "../../../Entity/Object";
import type TankBody from "../../../Entity/Tank/TankBody";
import { Entity } from "../../../Native/Entity";
import type { ForcefieldProvider } from "../../damage";
import { SkillProjectile } from "../../deployables";
import { healTank } from "../../heal";
import type {
    ActiveAbilityContext,
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const LYNX_FEROCITY_SOURCE_KEY = "lynx_ferocity";
const LYNX_FEROCITY_FLASH_COLOR = 0xffd84d;
const LYNX_EXECUTE_FLASH_COLOR = 0xffb830;
const EXECUTE_MUZZLE_OFFSET = 94;
const EXECUTE_RECOIL_OFFSET = 8;
const EXECUTE_RECOIL_TICKS = 4;
const EXECUTE_SHELL_HEALTH = 15;
const EXECUTE_SHELL_RADIUS = 15;
const EXECUTE_SHELL_LIFE_TICKS = 50; // 2.0s flight lifetime

interface LynxKillRewardConfig {
    readonly cooldownTrimTicks: number;
    readonly forcefieldRatio: number;
    readonly icdTicks: number;
    readonly maxCycleTrimTicks: number;
}

const DEFAULT_LYNX_KILL_REWARD: LynxKillRewardConfig = {
    cooldownTrimTicks: Math.round(3 * SERVER_TPS),
    forcefieldRatio: 0.25,
    icdTicks: Math.round(1 * SERVER_TPS),
    maxCycleTrimTicks: Math.round(6 * SERVER_TPS),
};

/** Active -> Passive config bridge so kill rewards always reflect the active skill's catalog/talent values. */
const lynxKillRewardConfigBridge = new WeakMap<TankBody, LynxKillRewardConfig>();
/** Active -> Passive cycle reset bridge so each Ferocity cast resets the per-cycle cooldown trim cap. */
const lynxCycleResetBridge = new WeakMap<TankBody, () => void>();

/**
 * Lynx (`猞猁`) Forcefield provider (docs/plan/04-cores.md & 02-combat.md):
 * - Capacity `maxForcefield = 120` (starts full at spawn).
 * - While `value > 0`: reduction = `minReduction + bonusReduction * (value / maxForcefield)`
 *   (`50% + 40% * value / 120`, i.e. 90% at full 120, scaling linearly down to 50% near 0; 0% when 0).
 * - Pre-hit reduction applies to the entire incoming hit; absorbed damage is subtracted from
 *   `value` and clamped at 0.
 * - Recharges to full `120` after `2.5s` (`63` ticks) without non-poison damage:
 *   - Poison does not touch Forcefield and does NOT reset the recharge timer.
 *   - All other real damage (including Forcefield-reduced damage, Shieldbreaker hits, and damage
 *     taken while EMP'd) resets the recharge timer via `tank.lastNonPoisonDamageTick`.
 * - Executing or killing an enemy restores `25%` of `maxForcefield` (subject to 1s ICD).
 * - During EMP: active Forcefield remains up and continues reducing damage, but cannot recharge
 *   or trigger kill restores until EMP ends.
 */
export class LynxForcefield implements ForcefieldProvider {
    public maxForcefield: number;
    public readonly minReduction: number;
    public readonly bonusReduction: number;
    public readonly rechargeDelayTicks: number;

    private value: number;
    private lastAbsorbTick = -1;
    private readonly onChanged?: (nowTick: number) => void;

    public constructor(config: {
        maxForcefield: number;
        minReduction: number;
        bonusReduction: number;
        rechargeDelayTicks: number;
        onChanged?: (nowTick: number) => void;
    }) {
        this.maxForcefield = Math.max(1, config.maxForcefield);
        this.minReduction = config.minReduction;
        this.bonusReduction = config.bonusReduction;
        this.rechargeDelayTicks = Math.max(1, Math.round(config.rechargeDelayTicks));
        this.value = this.maxForcefield;
        this.onChanged = config.onChanged;
    }

    public scaleHealth(ratio: number) {
        this.maxForcefield *= ratio;
        this.value *= ratio;
    }

    public get currentValue(): number {
        return this.value;
    }

    public get isFull(): boolean {
        return this.value >= this.maxForcefield - 1e-6;
    }

    public getReduction(_nowTick: number, _empActive: boolean): number {
        // EMP keeps active Forcefield working; only recharge is blocked during EMP
        if (this.value <= 1e-6) return 0;
        const ratio = Math.max(0, Math.min(1, this.value / this.maxForcefield));
        return this.minReduction + this.bonusReduction * ratio;
    }

    public onAbsorb(absorbedDamage: number, nowTick: number): void {
        if (absorbedDamage <= 0 || !Number.isFinite(absorbedDamage)) return;
        this.value = Math.max(0, this.value - absorbedDamage);
        if (nowTick > this.lastAbsorbTick) {
            this.lastAbsorbTick = nowTick;
        }
        this.onChanged?.(nowTick);
    }

    /** Restore a fraction (`0..1`) of `maxForcefield` (used on execute/kill reward). */
    public restoreRatio(ratio: number, nowTick: number): number {
        if (ratio <= 0 || !Number.isFinite(ratio)) return 0;
        const before = this.value;
        this.value = Math.min(this.maxForcefield, this.value + this.maxForcefield * ratio);
        const gained = this.value - before;
        if (gained > 1e-6) {
            this.onChanged?.(nowTick);
        }
        return gained;
    }

    /** Most recent tick with any non-poison damage (including hits during EMP or Shieldbreaker). */
    public getLastDamageTick(tank: TankBody): number {
        return Math.max(this.lastAbsorbTick, tank.lastNonPoisonDamageTick);
    }

    /** Remaining ticks until full recharge (0 when already full or ready to refill once EMP ends). */
    public getRechargeRemainingTicks(tank: TankBody, nowTick: number): number {
        if (this.isFull) return 0;
        const lastHit = this.getLastDamageTick(tank);
        if (lastHit < 0) return 0;
        return Math.max(0, lastHit + this.rechargeDelayTicks - nowTick);
    }

    /** Advance recharge timer; returns true if Forcefield refilled to full on this tick. */
    public tick(tank: TankBody, nowTick: number, empSuppressed: boolean): boolean {
        if (this.isFull || empSuppressed) return false;
        const lastHit = this.getLastDamageTick(tank);
        if (lastHit < 0 || nowTick - lastHit >= this.rechargeDelayTicks) {
            this.value = this.maxForcefield;
            return true;
        }
        return false;
    }
}

interface ExecuteVisualPart {
    readonly entity: ObjectEntity;
    readonly baseX: number;
}

/**
 * Attach Lynx's dorsal nose-mounted Execute Cannon visual while Ferocity is active.
 * Drawn above the hull & any 0 deg conventional barrel (`StyleFlags.showsAboveParent`), in florr flat
 * style (uniform dark outlines, contrasting dark charcoal body + golden predator muzzle shroud
 * extending to x = 94 past a 0 deg Destroyer/Cannon muzzle, clear of the core emblem).
 * Uses plain `ObjectEntity` parts (no `BarrelGroup`) so mounted barrel counts stay exact.
 */
function attachExecuteCannonVisual(tank: TankBody): ExecuteVisualPart[] {
    const scale = tank.scaleFactor;
    const dorsalFlags = StyleFlags.showsAboveParent | StyleFlags.isDeployable | StyleFlags.isVisible;

    // 1. Golden dorsal receiver chevron anchored just forward of the Lynx emblem tip (x ~ 29)
    const anchor = new ObjectEntity(tank.game);
    anchor.setParent(tank);
    anchor.relationsData.values.owner = tank;
    anchor.relationsData.values.team = tank.relationsData.values.team;
    anchor.physicsData.values.sides = 3;
    anchor.physicsData.values.size = 10 * scale;
    anchor.positionData.values.x = 38 * scale;
    anchor.positionData.values.y = 0;
    anchor.positionData.values.angle = 0;
    anchor.styleData.values.color = Color.EmblemGold;
    anchor.styleData.values.borderWidth = 4.5;
    anchor.styleData.values.flags |= dorsalFlags;

    // 2. Sleek high-contrast charcoal dorsal rail (spans x = 32..88, clearly visible over 0 deg weapons)
    const rail = new ObjectEntity(tank.game);
    rail.setParent(tank);
    rail.relationsData.values.owner = tank;
    rail.relationsData.values.team = tank.relationsData.values.team;
    rail.physicsData.values.sides = 2;
    rail.physicsData.values.size = 56 * scale;
    rail.physicsData.values.width = 22 * scale;
    rail.positionData.values.x = 60 * scale;
    rail.positionData.values.y = 0;
    rail.positionData.values.angle = 0;
    rail.styleData.values.color = Color.EmblemDark;
    rail.styleData.values.borderWidth = 5;
    rail.styleData.values.flags |= dorsalFlags;

    // 3. Tapered golden predator muzzle shroud (spans x = 70..94, proud of 0 deg Destroyer/Cannon tip)
    const muzzle = new ObjectEntity(tank.game);
    muzzle.setParent(tank);
    muzzle.relationsData.values.owner = tank;
    muzzle.relationsData.values.team = tank.relationsData.values.team;
    muzzle.physicsData.values.sides = 2;
    muzzle.physicsData.values.flags |= PhysicsFlags.isTrapezoid;
    muzzle.physicsData.values.size = 24 * scale;
    muzzle.physicsData.values.width = 26 * scale;
    muzzle.positionData.values.x = 82 * scale;
    muzzle.positionData.values.y = 0;
    muzzle.positionData.values.angle = Math.PI;
    muzzle.styleData.values.color = Color.EmblemGold;
    muzzle.styleData.values.borderWidth = 5;
    muzzle.styleData.values.flags |= dorsalFlags;

    return [
        { entity: anchor, baseX: 38 },
        { entity: rail, baseX: 60 },
        { entity: muzzle, baseX: 82 },
    ];
}

/**
 * Lynx (`猞猁`) CoreKit (docs/plan/04-cores.md):
 * - Active · Ferocity (`凶猛`):
 *   - 6s (`150` ticks) +40% speed, +40% damage boost, and Stealth; conventional weapons stay active and
 *     fire simultaneously alongside the dorsal nose-mounted Execute Cannon.
 *   - Execute Cannon: 1s interval (`25` ticks), stat-scaled speed factor `2.0`, fixed `30` raw damage
 *     (`8x` vs mobs via `mobDamageFactor`, settled through 4-stage pipeline, blocked by enemy shields),
 *     executes enemy tanks/mobs below `25%` HP after damage (`12%` on Expedition Bosses & Super mobs,
 *     ignoring Revive).
 *   - Firing breaks Stealth once for `0.6s` (`15` ticks), after which Stealth resumes for the remainder
 *     of Ferocity. Simultaneous conventional + Execute fire shares one reveal timer, and Execute hits
 *     never re-trigger reveal.
 *   - Executing or killing a real enemy trims Ferocity cooldown by `3s` (capped at `6s` per Ferocity
 *     cycle so mob swarms cannot keep Ferocity permanent) and restores `25%` Forcefield, gated by a
 *     `1s` internal cooldown.
 *   - 12s (`300` ticks) base cooldown begins when Ferocity ends (`on_end`).
 * - Passive · Forcefield (`力场`):
 *   - `120` capacity, `50% + 40% * value / 120` damage reduction (90% full -> 50% near 0 -> 0% depleted).
 *   - Recharges to full after `2.5s` (`63` ticks) without non-poison damage; Poison neither consumes nor
 *     resets timer; EMP keeps existing Forcefield reducing damage while pausing recharge and kill restores.
 */
export const LynxKit: CoreKit = {
    coreId: "lynx",

    createActive(def: ActiveSkillDef, tank?: TankBody): ActiveAbilityHandler {
        const p = def.params;
        const durationSec = p.durationSec ?? 6;
        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));
        const speedBonus = p.speedBonus ?? 0.4;
        const damageBonus = p.damageBonus ?? 0.4;
        const baseExecInterval = p.executeFireIntervalSec ?? 1;
        const executeFireIntervalSec = tank && tank.coreTemper >= 2 ? tank.temperVal(baseExecInterval, 0.75, 2) : baseExecInterval;
        const executeIntervalTicks = Math.max(1, Math.round(executeFireIntervalSec * SERVER_TPS));
        const executeBulletSpeedFactor = p.executeBulletSpeedFactor ?? 2.0;
        const executeDamage = p.executeDamage ?? 30;
        const mobDamageFactor = p.mobDamageFactor ?? 8;
        const baseThresh = p.executeThresholdRatio ?? 0.25;
        const baseBossThresh = p.executeBossThresholdRatio ?? 0.12;
        const executeThresholdRatio = tank && tank.coreTemper >= 2 ? tank.temperVal(baseThresh, 0.28, 2) : baseThresh;
        const executeBossThresholdRatio = tank && tank.coreTemper >= 2 ? tank.temperVal(baseBossThresh, 0.14, 2) : baseBossThresh;
        const baseBreakSec = p.fireStealthBreakSec ?? 0.6;
        const fireStealthBreakSec = tank && tank.coreTemper >= 4 ? tank.temperVal(baseBreakSec, 0.9, 4) : baseBreakSec;
        const fireStealthBreakTicks = Math.max(1, Math.round(fireStealthBreakSec * SERVER_TPS));
        const baseMaxCycleTrim = p.maxCycleCooldownTrimSec ?? 6;
        const maxCycleTrimSec = tank && tank.coreTemper >= 4 ? tank.temperVal(baseMaxCycleTrim, 8, 4) : baseMaxCycleTrim;

        const killRewardConfig: LynxKillRewardConfig = {
            cooldownTrimTicks: Math.max(0, Math.round((p.killCooldownTrimSec ?? 3) * SERVER_TPS)),
            forcefieldRatio: Math.max(0, p.killForcefieldRatio ?? 0.25),
            icdTicks: Math.max(0, Math.round((p.killRewardIcdSec ?? 1) * SERVER_TPS)),
            maxCycleTrimTicks: Math.max(0, Math.round(maxCycleTrimSec * SERVER_TPS)),
        };

        let ferocityActive = false;
        let ferocityEndsTick = 0;
        let nextExecuteFireTick = 0;
        let revealUntilTick = 0;
        let ferocityStealthActive = false;
        let lastSeenFireSeq = -1;
        let executeParts: ExecuteVisualPart[] = [];
        let recoilTicksLeft = 0;

        const syncExecuteVisualRecoil = (tank: TankBody) => {
            if (executeParts.length === 0) return;
            const scale = tank.scaleFactor;
            const shift = recoilTicksLeft > 0 ? -EXECUTE_RECOIL_OFFSET * (recoilTicksLeft / EXECUTE_RECOIL_TICKS) : 0;
            for (let i = 0; i < executeParts.length; i++) {
                const part = executeParts[i];
                if (Entity.exists(part.entity)) {
                    part.entity.positionData.x = (part.baseX + shift) * scale;
                }
            }
        };

        const removeExecuteVisual = () => {
            for (let i = 0; i < executeParts.length; i++) {
                const part = executeParts[i].entity;
                if (Entity.exists(part)) {
                    part.delete();
                }
            }
            executeParts = [];
            recoilTicksLeft = 0;
        };

        const breakStealthForFire = (tank: TankBody, nowTick: number) => {
            const nextReveal = nowTick + fireStealthBreakTicks;
            if (nextReveal > revealUntilTick) {
                revealUntilTick = nextReveal;
            }
            if (ferocityStealthActive) {
                ferocityStealthActive = false;
                tank.effects.clearTimedStealth(nowTick);
            }
        };

        const fireExecuteCannon = (ctx: ActiveAbilityContext) => {
            const tank = ctx.tank;
            const angle = tank.positionData.values.angle;
            const muzzleDist = EXECUTE_MUZZLE_OFFSET * tank.scaleFactor;
            const spawnX = tank.positionData.values.x + Math.cos(angle) * muzzleDist;
            const spawnY = tank.positionData.values.y + Math.sin(angle) * muzzleDist;

            // Speed is a coefficient ("弹速系数 2.0") -> scales with BulletSpeed stat just like weapons
            const statLevels = tank.cameraEntity.cameraData?.values.statLevels.values;
            const bulletSpeedStat = statLevels ? statLevels[Stat.BulletSpeed] : 0;
            const speedPerTick = (20 + bulletSpeedStat * 3) * executeBulletSpeedFactor;

            new SkillProjectile({
                ownerTank: tank,
                x: spawnX,
                y: spawnY,
                angleRad: angle,
                speedPerTick,
                lifeTicks: EXECUTE_SHELL_LIFE_TICKS,
                health: EXECUTE_SHELL_HEALTH,
                radius: EXECUTE_SHELL_RADIUS,
                sides: 3,
                color: Color.EmblemGold,
                borderWidth: 5.5,
                hitDamage: executeDamage,
                mobDamageFactor,
                executeThreshold: executeThresholdRatio,
                executeBossThreshold: executeBossThresholdRatio,
                executeTanksOnly: true,
                passThroughShapes: false,
                hitTanksOnly: false,
                onExecute: (hitCtx) => {
                    tank.game.emitVisualEvent?.({
                        kind: VisualEventKind.BlinkFlash,
                        x: hitCtx.target.positionData.values.x,
                        y: hitCtx.target.positionData.values.y,
                        radius: 135,
                        color: LYNX_EXECUTE_FLASH_COLOR,
                        durationMs: 360,
                    });
                },
            });

            recoilTicksLeft = EXECUTE_RECOIL_TICKS;
            syncExecuteVisualRecoil(tank);

            nextExecuteFireTick = ctx.tick + executeIntervalTicks;
            // Conventional weapons may have already called onWeaponFired() on this exact tick; avoid double firing event.
            if (tank.lastWeaponFireTick !== ctx.tick) {
                tank.onWeaponFired();
            }
            lastSeenFireSeq = tank.weaponFireSeq;
            breakStealthForFire(tank, ctx.tick);
        };

        const endFerocity = (tank: TankBody, nowTick: number) => {
            ferocityActive = false;
            tank.effects.removeSpeedBySourceKey(LYNX_FEROCITY_SOURCE_KEY, nowTick);
            tank.effects.removeDamageBoostBySourceKey(LYNX_FEROCITY_SOURCE_KEY, nowTick);
            if (ferocityStealthActive) {
                ferocityStealthActive = false;
                tank.effects.clearTimedStealth(nowTick);
            }
            revealUntilTick = 0;
            removeExecuteVisual();
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onSetup(owner: TankBody) {
                ferocityActive = false;
                lynxKillRewardConfigBridge.set(owner, killRewardConfig);
                owner.activeKitHooks = {
                    bonusCritChance: () =>
                        ferocityActive && owner.coreTemper >= 6 ? owner.temperVal(0, 0.15, 6) : 0,
                    hardnessIgnoreAgainst: (_target, isWeapon) =>
                        ferocityActive && isWeapon && owner.coreTemper >= 6 ? owner.temperVal(0, 0.25, 6) : 0,
                };
            },

            onActivate(ctx) {
                const tank = ctx.tank;
                ferocityActive = true;
                ferocityEndsTick = ctx.tick + durationTicks;
                nextExecuteFireTick = ctx.tick;
                revealUntilTick = 0;
                lastSeenFireSeq = tank.weaponFireSeq;
                lynxCycleResetBridge.get(tank)?.();
                if (tank.coreTemper >= 1 && tank.forcefieldProvider instanceof LynxForcefield) {
                    tank.forcefieldProvider.restoreRatio(tank.temperVal(0, 0.4, 1), ctx.tick);
                }

                tank.applyEffect("speed", {
                    durationSec,
                    amount: speedBonus,
                    sourceKey: LYNX_FEROCITY_SOURCE_KEY,
                });
                if (damageBonus > 0) {
                    tank.applyEffect("damage_boost", {
                        durationSec,
                        amount: damageBonus,
                        sourceKey: LYNX_FEROCITY_SOURCE_KEY,
                    });
                }
                tank.applyEffect("stealth", { durationSec });
                ferocityStealthActive = true;

                removeExecuteVisual();
                executeParts = attachExecuteCannonVisual(tank);

                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: tank.positionData.values.x,
                    y: tank.positionData.values.y,
                    radius: 105,
                    color: LYNX_FEROCITY_FLASH_COLOR,
                    durationMs: 280,
                });

                // If player is already holding left-click / E on cast tick, fire Execute immediately
                if (tank.inputs.attemptingShot() && tank.effects.summary.canFire) {
                    fireExecuteCannon(ctx);
                }

                return { started: true, durationTicks };
            },

            onActiveTick(ctx) {
                const tank = ctx.tank;

                if (recoilTicksLeft > 0) {
                    recoilTicksLeft--;
                    syncExecuteVisualRecoil(tank);
                }

                // 1. Fire Execute Cannon when holding left-click / E and off 1s reload (simultaneous with weapons)
                if (
                    tank.inputs.attemptingShot() &&
                    tank.effects.summary.canFire &&
                    ctx.tick >= nextExecuteFireTick
                ) {
                    fireExecuteCannon(ctx);
                }

                // 2. Catch conventional weapon / auto-turret firing events on the tank (one shared reveal timer)
                if (tank.weaponFireSeq !== lastSeenFireSeq) {
                    lastSeenFireSeq = tank.weaponFireSeq;
                    breakStealthForFire(tank, ctx.tick);
                }

                // 3. Re-enter Stealth once the 0.6s post-fire reveal expires
                if (!ferocityStealthActive && revealUntilTick > 0 && ctx.tick >= revealUntilTick) {
                    revealUntilTick = 0;
                    const remTicks = ferocityEndsTick - ctx.tick;
                    if (remTicks > 0) {
                        tank.applyEffect("stealth", { durationSec: remTicks / SERVER_TPS });
                        ferocityStealthActive = true;
                    }
                }
            },

            onActiveEnd(ctx) {
                endFerocity(ctx.tank, ctx.tick);
            },

            onCleanup(tank) {
                lynxKillRewardConfigBridge.delete(tank);
                endFerocity(tank, tank.game.tick);
                tank.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler {
        const p = def.params;
        const maxForcefield = p.maxForcefield ?? 120;
        const minReduction = p.minReduction ?? 0.5;
        const bonusReduction = p.bonusReduction ?? 0.4;
        const baseRechargeSec = p.rechargeDelaySec ?? 2.5;
        const rechargeDelaySec =
            tank && tank.coreTemper >= 1 ? tank.temperVal(baseRechargeSec, 1.8, 1) : baseRechargeSec;
        const rechargeDelayTicks = Math.max(1, Math.round(rechargeDelaySec * SERVER_TPS));

        let provider: LynxForcefield | null = null;
        let ownerTank: TankBody | null = null;
        let killRewardReadyTick = 0;
        let cycleTrimmedTicks = 0;

        const syncHud = (view: PassiveControllerView) => {
            if (!provider) return;
            const cur = provider.currentValue;
            const max = Math.round(provider.maxForcefield);
            view.setCharges(cur <= 1e-6 ? 0 : Math.min(max, Math.ceil(cur)), max);

            if (provider.isFull) {
                view.setStatus(AbilityPassiveStatus.Active);
                view.setTimer(0, rechargeDelayTicks);
            } else {
                const remTicks = provider.getRechargeRemainingTicks(view.tank, view.tick);
                view.setStatus(cur > 1e-6 ? AbilityPassiveStatus.Active : AbilityPassiveStatus.Cooldown);
                view.setTimer(remTicks, rechargeDelayTicks);
            }
        };

        return {
            onSetup(view) {
                ownerTank = view.tank;
                killRewardReadyTick = 0;
                cycleTrimmedTicks = 0;
                lynxCycleResetBridge.set(view.tank, () => {
                    cycleTrimmedTicks = 0;
                });
                provider = new LynxForcefield({
                    maxForcefield: maxForcefield * view.tank.skillHealth,
                    minReduction,
                    bonusReduction,
                    rechargeDelayTicks,
                    onChanged: (nowTick) => {
                        if (!ownerTank) return;
                        syncHud(ownerTank.passiveController.createView(nowTick));
                    },
                });
                view.tank.forcefieldProvider = provider;
                view.tank.passiveKitHooks = {
                    moveSpeedDelta: () =>
                        view.tank.coreTemper >= 6 && provider && provider.currentValue > 1e-6
                            ? view.tank.temperVal(0, 0.1, 6)
                            : 0,
                };
                syncHud(view);
            },

            onTick(view) {
                if (!provider) return;
                const refilled = provider.tick(view.tank, view.tick, view.empSuppressed);
                if (refilled) {
                    view.markTriggered();
                }
                syncHud(view);
            },

            onKill(view, event) {
                if (!event.victim.countsAsKill() || event.victim.isUnkillable()) return;
                const cfg = lynxKillRewardConfigBridge.get(view.tank) ?? DEFAULT_LYNX_KILL_REWARD;
                if (view.tick < killRewardReadyTick) return;

                let triggered = false;
                const phase = view.activePhase;
                if (
                    cfg.cooldownTrimTicks > 0 &&
                    (phase === AbilityActivePhase.Active || phase === AbilityActivePhase.Cooldown)
                ) {
                    const remainingCap = Math.max(0, cfg.maxCycleTrimTicks - cycleTrimmedTicks);
                    const trim = Math.min(cfg.cooldownTrimTicks, remainingCap);
                    if (trim > 0) {
                        cycleTrimmedTicks += trim;
                        view.tank.abilityController.trimCooldown(view.tick, trim, true);
                        triggered = true;
                    }
                }

                if (provider && cfg.forcefieldRatio > 0) {
                    const gained = provider.restoreRatio(cfg.forcefieldRatio, view.tick);
                    if (gained > 1e-6) {
                        triggered = true;
                    }
                }

                if (view.tank.coreTemper >= 4) {
                    const healRatio = view.tank.temperVal(0, 0.08, 4);
                    const maxHp = view.tank.healthData.values.maxHealth;
                    if (healRatio > 0 && maxHp > 0 && healTank(view.tank, maxHp * healRatio) > 1e-6) {
                        triggered = true;
                    }
                }

                if (triggered) {
                    killRewardReadyTick = view.tick + cfg.icdTicks;
                    view.markTriggered();
                }
                syncHud(view);
            },

            onResetCooldown() {
                killRewardReadyTick = 0;
                cycleTrimmedTicks = 0;
            },

            onCleanup(tank) {
                lynxCycleResetBridge.delete(tank);
                tank.passiveKitHooks = null;
                if (provider && tank.forcefieldProvider === provider) {
                    tank.forcefieldProvider = null;
                }
                provider = null;
                ownerTank = null;
            },
        };
    },
};
