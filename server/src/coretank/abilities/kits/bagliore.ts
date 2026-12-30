import {
    AbilityPassiveStatus,
    VisualEventKind,
    computeHoldDeployDistance,
    computeHoldDeployTarget,
    getHoldDeploySpec,
    type ActiveSkillDef,
    type DeployBounds,
    type PassiveSkillDef,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { Color, HealthFlags, StyleFlags } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import type LivingEntity from "../../../Entity/Live";
import type { ReceiveDamageOptions } from "../../../Entity/Live";
import ObjectEntity from "../../../Entity/Object";
import type TankBody from "../../../Entity/Tank/TankBody";
import { Deployable, type DeployableEndReason } from "../../deployables";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const BAGLIORE_SPEED_SOURCE = "bagliore_groundwork";
const BAGLIORE_PRIMED_SOURCE = "bagliore_primed_shot";
const BAGLIORE_LAUNCH_COLOR = 0xffd84d;
const BAGLIORE_LAND_COLOR = 0xffd84d;
const BAGLIORE_BLINK_DEPART_COLOR = 0xffb830;
const BAGLIORE_BLINK_ARRIVE_COLOR = 0xffe869;
const BAGLIORE_BEACON_RADIUS = 28;
const FLYING_BEACON_OPACITY = 0.72;

const baglioreBlinkStacksBridge = new WeakMap<TankBody, (addStacks: number, tick: number) => void>();

export interface BaglioreBeaconOptions {
    readonly ownerTank: TankBody;
    readonly spawnX: number;
    readonly spawnY: number;
    readonly targetX: number;
    readonly targetY: number;
    readonly flightTicks: number;
    readonly deployDurationTicks: number;
    readonly radius: number;
    readonly health: number;
    readonly onLanded: (beacon: BaglioreBeacon, tick: number) => void;
    readonly onDestroyed: (beacon: BaglioreBeacon, reason: DeployableEndReason) => void;
}

/**
 * Bagliore's Groundwork Teleport Beacon (`传送灯塔`, #23):
 * - Thrown from Bagliore to the hold-selected target point (300–1400 units), landing after 0.4s (`flightTicks`).
 * - While flying (`beaconState === "flying"`): intangible (no collision, no damage, no knockback,
 *   untargetable by auto-aim, healthbar hidden, cannot be teleported to).
 * - Once landed (`beaconState === "landed"`): deployable with fixed 40 HP, 20s lifetime, targetable by
 *   enemy auto-aim, collides with enemy projectiles (`projectiles_only`), counts toward the 4-deployable cap,
 *   and vanishes within <= 0.5s if owner dies or disconnects.
 */
export class BaglioreBeacon extends Deployable {
    public readonly startX: number;
    public readonly startY: number;
    public readonly targetX: number;
    public readonly targetY: number;
    public readonly flightTicks: number;
    public readonly deployDurationTicks: number;

    public beaconState: "flying" | "landed" = "flying";
    public landedTick = -1;
    private flightTicksElapsed = 0;
    private readonly onLandedCallback: (beacon: BaglioreBeacon, tick: number) => void;

    public constructor(opts: BaglioreBeaconOptions) {
        super({
            ownerTank: opts.ownerTank,
            x: opts.spawnX,
            y: opts.spawnY,
            angleRad: 0,
            radius: opts.radius,
            health: opts.health,
            lifeTicks: null, // 20s lifetime starts upon landing
            sides: 1,
            color: opts.ownerTank.styleData.values.color,
            borderWidth: 6.5,
            collisionMode: "projectiles_only",
            collisionDamage: 0,
            pushFactor: 0,
            absorbtionFactor: 0,
            targetableByAutoAim: true,
            autoAimPriority: 0,
            showHealthbar: false, // Shown once landed
            countTowardCap: true,
            onDestroyed: (_d, reason) => opts.onDestroyed(this, reason),
        });

        this.startX = opts.spawnX;
        this.startY = opts.spawnY;
        this.targetX = opts.targetX;
        this.targetY = opts.targetY;
        this.flightTicks = Math.max(1, Math.round(opts.flightTicks));
        this.deployDurationTicks = Math.max(1, Math.round(opts.deployDurationTicks));
        this.onLandedCallback = opts.onLanded;

        this.styleData.opacity = FLYING_BEACON_OPACITY;
        this.attachVisualParts();
    }

    private attachVisualParts(): void {
        const r = this.physicsData.values.size;
        // Golden 4-point beacon flare echoing Bagliore's core emblem
        const flare = new ObjectEntity(this.game);
        flare.setParent(this);
        flare.relationsData.values.owner = this;
        flare.relationsData.values.team = this.relationsData.values.team;
        flare.physicsData.values.sides = 4;
        flare.physicsData.values.size = r * 0.72;
        flare.positionData.values.angle = 0;
        flare.styleData.values.color = Color.EmblemGold;
        flare.styleData.values.borderWidth = 4.5;
        flare.styleData.values.flags |= StyleFlags.isStar | StyleFlags.showsAboveParent;

        // Crisp white inner diamond core
        const core = new ObjectEntity(this.game);
        core.setParent(this);
        core.relationsData.values.owner = this;
        core.relationsData.values.team = this.relationsData.values.team;
        core.physicsData.values.sides = 4;
        core.physicsData.values.size = r * 0.36;
        core.positionData.values.angle = Math.PI / 4;
        core.styleData.values.color = Color.EmblemWhite;
        core.styleData.values.borderWidth = 4;
        core.styleData.values.flags |= StyleFlags.showsAboveParent;
    }

    public override shouldCollideWith(other: ObjectEntity): boolean {
        if (this.beaconState !== "landed") return false;
        return super.shouldCollideWith(other);
    }

    public override collidesWithOutline(): boolean {
        return this.beaconState === "landed" && super.collidesWithOutline();
    }

    public override isAutoAimTargetable(): boolean {
        if (this.beaconState !== "landed") return false;
        return super.isAutoAimTargetable();
    }

    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions): void {
        if (this.beaconState !== "landed") return;
        super.receiveDamage(source, amount, options);
    }

    public override applyExternalKnockback(vx: number, vy: number): void {
        if (this.beaconState !== "landed") return;
        super.applyExternalKnockback(vx, vy);
    }

    public override applyPhysics(): void {
        if (!this.deletionAnimation && !this.isEnded && this.beaconState === "flying") {
            this.flightTicksElapsed += 1;
            const remainingTicks = Math.max(1, this.flightTicks - (this.flightTicksElapsed - 1));
            if (this.flightTicksElapsed >= this.flightTicks) {
                this.velocity.set({ x: 0, y: 0 });
                this.positionData.x = this.targetX;
                this.positionData.y = this.targetY;
                this.beaconState = "landed";
                this.landedTick = this.game.tick;
                this.styleData.opacity = 1.0;
                this.healthData.flags &= ~HealthFlags.hiddenHealthbar;
                this.startLifetime(this.deployDurationTicks);
                this.onLandedCallback(this, this.game.tick);
            } else {
                const dx = this.targetX - this.positionData.values.x;
                const dy = this.targetY - this.positionData.values.y;
                this.velocity.set({
                    x: dx / remainingTicks,
                    y: dy / remainingTicks,
                });
            }
        }
        super.applyPhysics();
    }

    protected override onDeployableTick(): void {
        // Brisk spin in flight, steady beacon rotation once landed
        this.positionData.angle += this.beaconState === "flying" ? 0.18 : 0.05;
    }
}

function getArenaDeployBounds(tank: TankBody, pad: number): DeployBounds | null {
    const arenaData = tank.game.arena?.arenaData?.values;
    if (!arenaData) return null;
    if (arenaData.rightX <= arenaData.leftX + pad * 2 || arenaData.bottomY <= arenaData.topY + pad * 2) {
        return null;
    }
    return {
        leftX: arenaData.leftX + pad,
        rightX: arenaData.rightX - pad,
        topY: arenaData.topY + pad,
        bottomY: arenaData.bottomY - pad,
    };
}

/**
 * Bagliore (`闪光`) CoreKit (docs/plan/04-cores.md):
 *
 * - Active · Groundwork (`闪光遁走`, hold_recast, 15s CD on_recast_or_expire):
 *   - Hold F to charge throw range 300→1400 over 1.2s (auto-releases at 1.5s).
 *   - Throws a 40-HP teleport beacon that lands after 0.4s (intangible/untargetable/non-teleport while flying),
 *     stays for 20s, counts toward the 4-deployable cap, and grants +15% speed from landing until gone.
 *   - Press F again while landed to blink to the beacon center (zeroes velocity, works during Lockdown,
 *     blocked by EMP/Levitate, removes beacon & speed, starts 15s CD).
 *   - Beacon destroyed or 20s expired ends active & starts 15s CD. Throwing/blinking never counts as firing.
 *
 * - Passive · Primed Shot (`蓄势`):
 *   - Every 0.5s (12.5 ticks) without firing builds 1 stack (max 12; unconsumed stacks add no damage).
 *   - Firing (`TankBody.onWeaponFired`, including autonomous AutoTurrets) synchronously converts >0 stacks
 *     into a 4s damage_boost (+3% per stack, up to +36%; stacks additively with other boosts with no total cap),
 *     guaranteed to apply to the triggering shot itself.
 *   - Firing during the 4s window neither extends/alters the boost nor builds stacks; stacks reset to 0
 *     when the 4s window ends and resume building only while not firing afterward.
 *   - During EMP: no stacking, existing stacks preserved and firing does not convert them, active 4s boost
 *     runs to completion normally. Resets on death.
 */
export const BaglioreKit: CoreKit = {
    coreId: "bagliore",

    createActive(def: ActiveSkillDef, tank?: TankBody): ActiveAbilityHandler {
        const p = def.params;
        const spec = getHoldDeploySpec("bagliore", def)!;
        const throwFlightSec = p.throwFlightSec ?? 0.4;
        const throwFlightTicks = Math.max(1, Math.round(throwFlightSec * SERVER_TPS));
        const baseBeaconHealth = p.beaconHealth ?? 40;
        const beaconHealth = baseBeaconHealth * (tank && tank.coreTemper >= 4 ? tank.temperVal(1, 2, 4) : 1);
        const beaconDurationSec = p.beaconDurationSec ?? 20;
        const beaconDurationTicks = Math.max(1, Math.round(beaconDurationSec * SERVER_TPS));
        const speedBonus = p.speedBonus ?? 0.15;
        const beaconRadius = spec.formation.kind === "single" ? spec.formation.radius : BAGLIORE_BEACON_RADIUS;
        const effectiveCdSec = Math.max(1, def.cooldownSec - (tank && tank.coreTemper >= 4 ? tank.temperVal(0, 2, 4) : 0));

        let activeBeacon: BaglioreBeacon | null = null;
        let postBlinkBonusUntilTick = 0;

        const clearSpeedBuff = (tank: TankBody, nowTick: number) => {
            if (Entity.exists(tank)) {
                tank.effects.removeSpeedBySourceKey(BAGLIORE_SPEED_SOURCE, nowTick);
            }
        };

        const expireBeacon = (reason: DeployableEndReason, animate = true) => {
            const b = activeBeacon;
            activeBeacon = null;
            if (b && !b.isEnded) {
                b.expire(reason, animate);
            }
        };

        const isBeaconTelemetryActive = (owner: TankBody, tick: number): boolean => {
            if (owner.coreTemper < 2) return false;
            if (tick < postBlinkBonusUntilTick) return true;
            if (!activeBeacon || activeBeacon.isEnded || activeBeacon.beaconState !== "landed") return false;
            const dx = owner.positionData.values.x - activeBeacon.positionData.values.x;
            const dy = owner.positionData.values.y - activeBeacon.positionData.values.y;
            return dx * dx + dy * dy <= 450 * 450;
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: effectiveCdSec,
                cooldownStarts: def.cooldownStarts, // "on_recast_or_expire" -> CD on blink, destroy, or 20s expiry
                holdMaxSec: spec.maxHoldSec,
                maxRecasts: 1,
            },

            onSetup(owner) {
                activeBeacon = null;
                postBlinkBonusUntilTick = 0;
                clearSpeedBuff(owner, owner.game.tick);
                owner.activeKitHooks = {
                    reloadBonus: (_idx, tick) =>
                        isBeaconTelemetryActive(owner, tick) ? owner.temperVal(0, 0.15, 2) : 0,
                    bonusCritChance: (_target, tick) =>
                        isBeaconTelemetryActive(owner, tick) ? owner.temperVal(0, 0.15, 2) : 0,
                };
            },

            canRecast(): boolean {
                return activeBeacon !== null && !activeBeacon.isEnded && activeBeacon.beaconState === "landed";
            },

            onActivate(ctx) {
                const tank = ctx.tank;
                expireBeacon("manual", true);
                clearSpeedBuff(tank, ctx.tick);

                const holdSec = ctx.holdTicks / SERVER_TPS;
                const distance = computeHoldDeployDistance(spec, holdSec);
                const bounds = getArenaDeployBounds(tank, beaconRadius + 4);
                const landing = computeHoldDeployTarget(
                    tank.positionData.values.x,
                    tank.positionData.values.y,
                    ctx.aimX,
                    ctx.aimY,
                    distance,
                    tank.positionData.values.angle,
                    bounds
                );

                if (tank.game.arena.domeGrid?.between(tank.positionData.values, landing)) return { started: false };
                const beacon = new BaglioreBeacon({
                    ownerTank: tank,
                    spawnX: tank.positionData.values.x,
                    spawnY: tank.positionData.values.y,
                    targetX: landing.x,
                    targetY: landing.y,
                    flightTicks: throwFlightTicks,
                    deployDurationTicks: beaconDurationTicks,
                    radius: beaconRadius,
                    health: beaconHealth * tank.skillHealth,
                    onLanded: (landedBeacon) => {
                        if (landedBeacon !== activeBeacon) return;
                        if (!Entity.exists(tank) || tank.deletionAnimation || tank.healthData.values.health <= 0.0001) {
                            return;
                        }
                        // +15% speed matches the exact 20s beacon duration and is removed early on blink/destroy/death
                        tank.applyEffect("speed", {
                            durationSec: beaconDurationSec,
                            amount: speedBonus,
                            sourceKey: BAGLIORE_SPEED_SOURCE,
                        });
                        // Start authoritative 20s active timer on landing (syncs HUD countdown + CanRecast)
                        ctx.setActiveTimer(beaconDurationTicks, beaconDurationTicks);
                        tank.game.emitVisualEvent?.({
                            kind: VisualEventKind.BlinkFlash,
                            x: landedBeacon.positionData.values.x,
                            y: landedBeacon.positionData.values.y,
                            radius: 90,
                            color: BAGLIORE_LAND_COLOR,
                            durationMs: 280,
                        });
                    },
                    onDestroyed: (deadBeacon, reason) => {
                        if (deadBeacon !== activeBeacon) return;
                        activeBeacon = null;
                        clearSpeedBuff(tank, tank.game.tick);
                        if (reason !== "owner_died") {
                            ctx.endActive(reason === "killed" || reason === "cap_evicted" ? "destroyed" : "manual");
                        }
                    },
                });
                activeBeacon = beacon;

                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: tank.positionData.values.x,
                    y: tank.positionData.values.y,
                    radius: 85,
                    color: BAGLIORE_LAUNCH_COLOR,
                    durationMs: 220,
                });

                // Indefinite active phase while flying; 20s timer starts cleanly upon beacon landing
                return { started: true, durationTicks: null, allowRecast: true };
            },

            onRecast(ctx) {
                const tank = ctx.tank;
                const beacon = activeBeacon;
                if (!beacon || beacon.isEnded || beacon.beaconState !== "landed") {
                    return { consumed: false };
                }

                const departX = tank.positionData.values.x;
                const departY = tank.positionData.values.y;
                const { x, y } = beacon.positionData.values;

                expireBeacon("manual", true);
                clearSpeedBuff(tank, ctx.tick);

                // Teleport directly to beacon center and zero velocity (works during Lockdown; blocked by EMP/Levitate)
                const { x: destX, y: destY } = tank.blinkTo(x, y);
                tank.shieldProvider?.syncPositions();
                if (tank.coreTemper >= 2) {
                    postBlinkBonusUntilTick = ctx.tick + Math.round(4 * SERVER_TPS);
                    baglioreBlinkStacksBridge.get(tank)?.(6, ctx.tick);
                }

                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: departX,
                    y: departY,
                    radius: 120,
                    color: BAGLIORE_BLINK_DEPART_COLOR,
                    durationMs: 360,
                });
                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: destX,
                    y: destY,
                    radius: 135,
                    color: BAGLIORE_BLINK_ARRIVE_COLOR,
                    durationMs: 380,
                });

                return { consumed: true, endActive: true };
            },

            onActiveEnd(ctx, reason) {
                expireBeacon(reason === "death" ? "owner_died" : reason === "expired" ? "expired" : "manual", true);
                clearSpeedBuff(ctx.tank, ctx.tick);
            },

            onCleanup(tank) {
                expireBeacon("manual", false);
                postBlinkBonusUntilTick = 0;
                clearSpeedBuff(tank, tank.game.tick);
                tank.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler {
        const p = def.params;
        const chargeIntervalSec = p.chargeIntervalSec ?? 0.5;
        const chargeIntervalTicksFloat = Math.max(1, chargeIntervalSec * SERVER_TPS);
        const baseMaxStacks = Math.max(1, Math.round(p.maxStacks ?? 12));
        const maxStacks = (tank?.coreTemper ?? 0) >= 6 ? Math.max(15, baseMaxStacks) : baseMaxStacks;
        const baseBonusPerStack = p.damageBonusPerStack ?? 0.03;
        const damageBonusPerStack =
            tank && tank.coreTemper >= 6
                ? tank.temperVal(baseBonusPerStack, baseBonusPerStack * (0.035 / 0.03), 6)
                : baseBonusPerStack;
        const buffDurationSec = p.buffDurationSec ?? 4;
        const buffDurationTicks = Math.max(1, Math.round(buffDurationSec * SERVER_TPS));

        let stacks = 0;
        let chargeProgressTicks = 0;
        let buffActiveUntilTick = 0;
        let buffStacks = 0;
        let extendedTicksThisCycle = 0;
        let lastFiredTick = -1;

        const syncHud = (view: PassiveControllerView) => {
            if (buffActiveUntilTick > 0 && view.tick < buffActiveUntilTick) {
                view.setStatus(AbilityPassiveStatus.Active);
                view.setTimer(buffActiveUntilTick - view.tick, buffDurationTicks + extendedTicksThisCycle);
                view.setCharges(buffStacks, maxStacks);
            } else {
                view.setStatus(AbilityPassiveStatus.Ready);
                view.setTimer(0, 0);
                view.setCharges(stacks, maxStacks);
            }
        };

        return {
            onSetup(view) {
                stacks = 0;
                chargeProgressTicks = 0;
                buffActiveUntilTick = 0;
                buffStacks = 0;
                extendedTicksThisCycle = 0;
                lastFiredTick = view.tick;
                const owner = view.tank;
                owner.effects.removeDamageBoostBySourceKey(BAGLIORE_PRIMED_SOURCE, view.tick);
                baglioreBlinkStacksBridge.set(owner, (addStacks, nowTick) => {
                    if (buffActiveUntilTick > nowTick || !owner.effects.summary.canTriggerPassives) return;
                    stacks = Math.min(maxStacks, stacks + addStacks);
                    syncHud(owner.passiveController.createView(nowTick));
                });
                owner.passiveKitHooks = {
                    armorIgnoreAgainst: (_target, isWeapon, tick) =>
                        isWeapon && owner.coreTemper >= 6 && buffActiveUntilTick > tick && buffStacks >= maxStacks
                            ? owner.temperVal(0, 0.35, 6)
                            : 0,
                    onKillOrBodyCount: (tick) => {
                        if (owner.coreTemper < 1 || buffActiveUntilTick <= tick) return;
                        const maxExt = Math.round(owner.temperVal(0, 2.4, 1) * SERVER_TPS);
                        const step = Math.round(owner.temperVal(0, 0.8, 1) * SERVER_TPS);
                        const grant = Math.min(step, Math.max(0, maxExt - extendedTicksThisCycle));
                        if (grant <= 0) return;
                        extendedTicksThisCycle += grant;
                        buffActiveUntilTick += grant;
                        owner.applyEffect("damage_boost", {
                            durationSec: (buffActiveUntilTick - tick) / SERVER_TPS,
                            amount: buffStacks * damageBonusPerStack,
                            sourceKey: BAGLIORE_PRIMED_SOURCE,
                        });
                        syncHud(owner.passiveController.createView(tick));
                    },
                };
                syncHud(view);
            },

            onWeaponFired(view) {
                lastFiredTick = view.tick;

                // Firing during the active 4s damage boost window never extends, alters, or builds stacks
                if (buffActiveUntilTick > 0 && view.tick < buffActiveUntilTick) {
                    return;
                }

                // During EMP: existing stacks stay preserved and firing must NOT convert them into damage boost
                if (view.empSuppressed) {
                    chargeProgressTicks = 0;
                    return;
                }

                if (stacks > 0) {
                    const consumed = stacks;
                    stacks = 0;
                    chargeProgressTicks = 0;
                    buffStacks = consumed;
                    extendedTicksThisCycle = 0;
                    buffActiveUntilTick = view.tick + buffDurationTicks;

                    // Applied synchronously inside TankBody.onWeaponFired() before projectile spawns/collides
                    // so the triggering shot itself always benefits from this damage boost.
                    view.tank.applyEffect("damage_boost", {
                        durationSec: buffDurationSec,
                        amount: consumed * damageBonusPerStack,
                        sourceKey: BAGLIORE_PRIMED_SOURCE,
                    });
                    view.markTriggered();
                    syncHud(view);
                } else {
                    // 0 stacks -> no damage boost; restart the non-firing timer cleanly
                    chargeProgressTicks = 0;
                }
            },

            onTick(view) {
                // 1. Active 4s damage boost window (runs to completion even if EMP'd midway)
                if (buffActiveUntilTick > 0) {
                    if (view.tick < buffActiveUntilTick) {
                        syncHud(view);
                        return;
                    }
                    // 4s window finished -> reset stacks to 0; non-firing accumulation resumes starting next tick
                    buffActiveUntilTick = 0;
                    buffStacks = 0;
                    extendedTicksThisCycle = 0;
                    stacks = 0;
                    chargeProgressTicks = 0;
                    syncHud(view);
                    return;
                }

                // 2. EMP pauses stack building while preserving already-accumulated stacks
                if (view.empSuppressed) {
                    syncHud(view);
                    return;
                }

                // 3. Firing on this tick resets non-firing progress without gaining charge
                if (lastFiredTick === view.tick || view.tank.lastWeaponFireTick === view.tick) {
                    chargeProgressTicks = 0;
                    syncHud(view);
                    return;
                }

                // 4. Accumulate 1 stack per 0.5s (12.5 ticks) without firing, capped at maxStacks
                if (stacks < maxStacks) {
                    chargeProgressTicks += 1;
                    while (chargeProgressTicks + 1e-9 >= chargeIntervalTicksFloat && stacks < maxStacks) {
                        chargeProgressTicks -= chargeIntervalTicksFloat;
                        stacks += 1;
                    }
                    if (stacks >= maxStacks) {
                        chargeProgressTicks = 0;
                    }
                }
                syncHud(view);
            },

            onDeath(view) {
                stacks = 0;
                chargeProgressTicks = 0;
                buffActiveUntilTick = 0;
                buffStacks = 0;
                extendedTicksThisCycle = 0;
                syncHud(view);
            },

            onCleanup(tank) {
                stacks = 0;
                chargeProgressTicks = 0;
                buffActiveUntilTick = 0;
                buffStacks = 0;
                extendedTicksThisCycle = 0;
                baglioreBlinkStacksBridge.delete(tank);
                tank.passiveKitHooks = null;
                if (Entity.exists(tank)) {
                    tank.effects.removeDamageBoostBySourceKey(BAGLIORE_PRIMED_SOURCE, tank.game.tick);
                }
            },
        };
    },
};
