import {
    AbilityPassiveStatus,
    VisualEventKind,
    type ActiveSkillDef,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { BarrelFlags, Color, PhysicsFlags, Stat, StyleFlags } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import { BarrelGroup } from "../../../Native/FieldGroups";
import ObjectEntity from "../../../Entity/Object";
import type TankBody from "../../../Entity/Tank/TankBody";
import type { ForcefieldProvider } from "../../damage";
import { SkillProjectile } from "../../deployables";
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
const EXECUTE_BARREL_LENGTH = 96;
const EXECUTE_BARREL_WIDTH = 28;
const EXECUTE_SHELL_HEALTH = 15;
const EXECUTE_SHELL_RADIUS = 15;
const EXECUTE_SHELL_LIFE_TICKS = 50; // 2.0s flight lifetime

/**
 * Lynx (`猞猁`) Forcefield provider (docs/plan/04-cores.md & 02-combat.md):
 * - Capacity `maxForcefield = 60` (starts full at spawn).
 * - While `value > 0`: reduction = `minReduction + bonusReduction * (value / maxForcefield)`
 *   (`50% + 40% * value / 60`, i.e. 90% at full 60, scaling linearly down to 50% near 0; 0% when 0).
 * - Pre-hit reduction applies to the entire incoming hit; absorbed damage is subtracted from
 *   `value` and clamped at 0 (e.g. a 150-damage hit at 60 FF deals 15 to hull and zeroes FF).
 * - Recharges to full `60` after `4s` (`100` ticks) without non-poison damage:
 *   - Poison does not touch Forcefield and does NOT reset the 4s timer.
 *   - All other real damage (including Forcefield-reduced damage, Shieldbreaker hits, and damage
 *     taken while EMP'd) resets the 4s timer via `tank.lastNonPoisonDamageTick`.
 * - During EMP: active Forcefield remains up and continues reducing damage, but cannot recharge
 *   until EMP ends.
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

    /** Most recent tick with any non-poison damage (including hits during EMP or Shieldbreaker). */
    public getLastDamageTick(tank: TankBody): number {
        return Math.max(this.lastAbsorbTick, tank.lastNonPoisonDamageTick);
    }

    /** Remaining ticks until full 4s recharge (0 when already full or ready to refill once EMP ends). */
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

/**
 * Attach Lynx's sleek temporary built-in Execute Cannon barrel at 0° while conventional weapons are stowed.
 * Returns the created child entities (main recoiling barrel + golden muzzle shroud) for clean removal on end.
 */
function attachExecuteCannonVisual(tank: TankBody, reloadTicks: number): {
    barrel: ObjectEntity;
    parts: ObjectEntity[];
} {
    const scale = tank.scaleFactor;
    const len = EXECUTE_BARREL_LENGTH * scale;
    const width = EXECUTE_BARREL_WIDTH * scale;

    // Main dark-steel Execute barrel (below hull, recoils via BarrelGroup when firing)
    const barrel = new ObjectEntity(tank.game);
    barrel.barrelData = new BarrelGroup(barrel);
    barrel.barrelData.values.trapezoidDirection = 0;
    barrel.barrelData.values.reloadTime = reloadTicks;
    barrel.setParent(tank);
    barrel.relationsData.values.owner = tank;
    barrel.relationsData.values.team = tank.relationsData.values.team;
    barrel.physicsData.values.sides = 2;
    barrel.physicsData.values.size = len;
    barrel.physicsData.values.width = width;
    barrel.positionData.values.x = len * 0.5;
    barrel.positionData.values.y = 0;
    barrel.positionData.values.angle = 0;
    barrel.styleData.values.color = Color.EmblemDark;
    barrel.styleData.values.borderWidth = 6;

    // Golden tapered predator collar accent near the muzzle
    const collarLen = 30 * scale;
    const collarWidth = 22 * scale;
    const collar = new ObjectEntity(tank.game);
    collar.barrelData = new BarrelGroup(collar);
    collar.barrelData.values.trapezoidDirection = Math.PI;
    collar.barrelData.values.reloadTime = reloadTicks;
    collar.setParent(tank);
    collar.relationsData.values.owner = tank;
    collar.relationsData.values.team = tank.relationsData.values.team;
    collar.physicsData.values.sides = 2;
    collar.physicsData.values.flags |= PhysicsFlags.isTrapezoid;
    collar.physicsData.values.size = collarLen;
    collar.physicsData.values.width = collarWidth;
    collar.positionData.values.x = 64 * scale;
    collar.positionData.values.y = 0;
    collar.positionData.values.angle = Math.PI;
    collar.styleData.values.color = Color.EmblemGold;
    collar.styleData.values.borderWidth = 5;
    collar.styleData.values.flags |= StyleFlags.isVisible;

    return { barrel, parts: [barrel, collar] };
}

/**
 * Lynx (`猞猁`) CoreKit (docs/plan/04-cores.md):
 * - Active · Ferocity (`凶猛`):
 *   - 5s (`125` ticks) +40% speed and Stealth; stows all conventional mounted weapons (already-deployed
 *     drones continue fighting normally); left-click / E auto-fire fires the built-in Execute Cannon.
 *   - Execute Cannon: 1.5s interval (`38` ticks), stat-scaled speed factor `2.0`, fixed `30` raw damage
 *     (settled through 4-stage pipeline, blocked by enemy shields), executes enemy tanks below `18%` HP
 *     after damage (ignoring Revive).
 *   - Firing counts as `onWeaponFired()` and breaks Stealth for `0.6s` (`15` ticks), after which Stealth
 *     resumes for the remainder of Ferocity.
 *   - 12s (`300` ticks) cooldown begins when Ferocity ends (`on_end`) and conventional weapons restore.
 * - Passive · Forcefield (`力场`):
 *   - `60` capacity, `50% + 40% * value / 60` damage reduction (90% full -> 50% near 0 -> 0% depleted).
 *   - Recharges to full after 4s without non-poison damage; Poison neither consumes nor resets timer;
 *     EMP keeps existing Forcefield reducing damage while pausing full recharge.
 */
export const LynxKit: CoreKit = {
    coreId: "lynx",

    createActive(def: ActiveSkillDef): ActiveAbilityHandler {
        const p = def.params;
        const durationSec = p.durationSec ?? 5;
        const durationTicks = Math.max(1, Math.round(durationSec * SERVER_TPS));
        const speedBonus = p.speedBonus ?? 0.4;
        const hidesWeapons = (p.hidesWeapons ?? 1) > 0;
        const executeFireIntervalSec = p.executeFireIntervalSec ?? 1.5;
        const executeIntervalTicks = Math.max(1, Math.ceil(executeFireIntervalSec * SERVER_TPS));
        const executeBulletSpeedFactor = p.executeBulletSpeedFactor ?? 2.0;
        const executeDamage = p.executeDamage ?? 30;
        const executeThresholdRatio = p.executeThresholdRatio ?? 0.18;
        const executeBossThresholdRatio = p.executeBossThresholdRatio ?? executeThresholdRatio;
        const fireStealthBreakSec = p.fireStealthBreakSec ?? 0.6;
        const fireStealthBreakTicks = Math.max(1, Math.round(fireStealthBreakSec * SERVER_TPS));

        let ferocityEndsTick = 0;
        let nextExecuteFireTick = 0;
        let revealUntilTick = 0;
        let ferocityStealthActive = false;
        let lastSeenFireSeq = -1;
        let executeBarrel: ObjectEntity | null = null;
        let executeParts: ObjectEntity[] = [];

        const removeExecuteVisual = () => {
            for (let i = 0; i < executeParts.length; i++) {
                const part = executeParts[i];
                if (Entity.exists(part)) {
                    part.delete();
                }
            }
            executeParts = [];
            executeBarrel = null;
        };

        const breakStealthForFire = (tank: TankBody, nowTick: number) => {
            revealUntilTick = nowTick + fireStealthBreakTicks;
            if (ferocityStealthActive) {
                ferocityStealthActive = false;
                tank.effects.clearTimedStealth(nowTick);
            }
        };

        const fireExecuteCannon = (ctx: ActiveAbilityContext) => {
            const tank = ctx.tank;
            const angle = tank.positionData.values.angle;
            const muzzleDist = EXECUTE_BARREL_LENGTH * tank.scaleFactor;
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

            // Trigger recoil visual on temporary built-in Execute barrel
            if (executeBarrel && Entity.exists(executeBarrel) && executeBarrel.barrelData) {
                executeBarrel.barrelData.flags ^= BarrelFlags.hasShot;
            }
            for (let i = 0; i < executeParts.length; i++) {
                const part = executeParts[i];
                if (part !== executeBarrel && Entity.exists(part) && part.barrelData) {
                    part.barrelData.flags ^= BarrelFlags.hasShot;
                }
            }

            nextExecuteFireTick = ctx.tick + executeIntervalTicks;
            tank.onWeaponFired();
            lastSeenFireSeq = tank.weaponFireSeq;
            breakStealthForFire(tank, ctx.tick);
        };

        const endFerocity = (tank: TankBody, nowTick: number) => {
            tank.effects.removeSpeedBySourceKey(LYNX_FEROCITY_SOURCE_KEY, nowTick);
            if (ferocityStealthActive) {
                ferocityStealthActive = false;
                tank.effects.clearTimedStealth(nowTick);
            }
            revealUntilTick = 0;
            removeExecuteVisual();
            if (hidesWeapons && Entity.exists(tank)) {
                tank.setWeaponsStowed(false);
            }
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
            },

            onActivate(ctx) {
                const tank = ctx.tank;
                ferocityEndsTick = ctx.tick + durationTicks;
                nextExecuteFireTick = ctx.tick;
                revealUntilTick = 0;
                lastSeenFireSeq = tank.weaponFireSeq;

                tank.applyEffect("speed", {
                    durationSec,
                    amount: speedBonus,
                    sourceKey: LYNX_FEROCITY_SOURCE_KEY,
                });
                tank.applyEffect("stealth", { durationSec });
                ferocityStealthActive = true;

                if (hidesWeapons) {
                    tank.setWeaponsStowed(true);
                    const vis = attachExecuteCannonVisual(tank, executeIntervalTicks);
                    executeBarrel = vis.barrel;
                    executeParts = vis.parts;
                }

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

                // 1. Fire Execute Cannon when holding left-click / E and off 1.5s reload (respects Levitate)
                if (
                    tank.inputs.attemptingShot() &&
                    tank.effects.summary.canFire &&
                    ctx.tick >= nextExecuteFireTick
                ) {
                    fireExecuteCannon(ctx);
                }

                // 2. Catch any other firing event on the tank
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
                endFerocity(tank, tank.game.tick);
            },
        };
    },

    createPassive(def: PassiveSkillDef): PassiveAbilityHandler {
        const p = def.params;
        const maxForcefield = p.maxForcefield ?? 60;
        const minReduction = p.minReduction ?? 0.5;
        const bonusReduction = p.bonusReduction ?? 0.4;
        const rechargeDelaySec = p.rechargeDelaySec ?? 4;
        const rechargeDelayTicks = Math.max(1, Math.round(rechargeDelaySec * SERVER_TPS));

        let provider: LynxForcefield | null = null;
        let ownerTank: TankBody | null = null;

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

            onCleanup(tank) {
                if (provider && tank.forcefieldProvider === provider) {
                    tank.forcefieldProvider = null;
                }
                provider = null;
                ownerTank = null;
            },
        };
    },
};
