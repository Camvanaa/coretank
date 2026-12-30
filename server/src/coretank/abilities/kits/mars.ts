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
import type { Affinity } from "../../../../../shared/src/catalog/affinities";
import { tps as SERVER_TPS } from "../../../config";
import { BarrelFlags, Color, EntityTags, PositionFlags, StyleFlags } from "../../../Const/Enums";
import { Entity } from "../../../Native/Entity";
import { BarrelGroup } from "../../../Native/FieldGroups";
import Vector from "../../../Physics/Vector";
import type LivingEntity from "../../../Entity/Live";
import ObjectEntity from "../../../Entity/Object";
import type TankBody from "../../../Entity/Tank/TankBody";
import {
    Deployable,
    SkillBullet,
    SkillProjectile,
    type DeployableEndReason,
} from "../../deployables";
import { evaluateElementHit, settleElementEvents } from "../../elementCombat";
import { findSpatialAutoAimTarget } from "../../vision";
import type {
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
} from "../types";

const MARS_TURRET_SPEED_SOURCE = "mars_remote_assault";
const MARS_CROSSFIRE_SOURCE = "mars_crossfire_t6";
const MARS_LAUNCH_COLOR = 0xff9f38;
const MARS_LAND_COLOR = 0xff9f38;
const MARS_ROCKET_WIDTH = 16;
const MARS_ROCKET_LIFE_FACTOR = 1.0; // Standard 75 ticks (3.0s) diep lifetime
const BACK_BARREL_REST_X = 24;
const BACK_BARREL_RECOIL_X = 16;

const MARS_PYRO_AFFINITY: Affinity = Object.freeze({
    element: "fire",
    units: 1,
    group: "skill:mars_pyro_mount",
    ticks: 25,
    hits: 1,
    blunt: false,
});

const marsFocusBridge = new WeakMap<
    TankBody,
    {
        backTarget: LivingEntity | null;
        backTick: number;
        remoteTarget: () => LivingEntity | null;
    }
>();

/**
 * Shared target priority tiering for Mars deployed turret, mounted back turret, and homing rockets
 * (docs/plan/04-cores.md — follows Tick Laser Pod rules):
 * - Tier 2: enemy TankBodies & priority decoys (Phantom Decoy)
 * - Tier 1: enemy drones/minions/swarm, deployables, skill projectiles, bosses/dominators
 * - -1 (excluded): arena shapes, plain bullets, traps
 */
export function marsTargetTier(candidate: LivingEntity): number {
    if (candidate.isTankLikeTarget() || candidate.getAutoAimPriority() > 0) {
        return 2;
    }
    if (
        candidate.isDeployable() ||
        candidate.isDrone() ||
        candidate instanceof SkillProjectile ||
        (candidate.entityTags & (EntityTags.isBoss | EntityTags.isDominator)) !== 0
    ) {
        return 1;
    }
    return -1;
}

interface MarsRocketParams {
    readonly damageFactor: number;
    readonly penetrationFactor: number;
    readonly speedFactor: number;
    readonly turnRadPerTick: number;
}

function spawnMarsHomingRocket(
    ownerTank: TankBody,
    sourceEntity: ObjectEntity,
    x: number,
    y: number,
    angleRad: number,
    lockRange: number,
    initialTarget: LivingEntity | null,
    rocket: MarsRocketParams,
    skillSlot: "active" | "passive",
    onHit?: (victim: LivingEntity, damageDealt: number) => void,
): SkillBullet {
    return new SkillBullet({
        ownerTank,
        sourceEntity,
        x,
        y,
        angleRad,
        width: MARS_ROCKET_WIDTH,
        sides: 3,
        borderWidth: 5,
        color: ownerTank.styleData.values.color,
        speedFactor: rocket.speedFactor,
        damageFactor: rocket.damageFactor,
        penetrationFactor: rocket.penetrationFactor,
        lifeFactor: MARS_ROCKET_LIFE_FACTOR,
        skillSlot,
        onHit,
        homing: {
            maxTurnRadPerTick: rocket.turnRadPerTick,
            lockRange,
            initialTarget,
            excludeShapes: true,
            tierFn: marsTargetTier,
        },
    });
}

function maybeApplyMarsCrossfire(ownerTank: TankBody, victim: LivingEntity, fromSlot: "active" | "passive"): void {
    if (ownerTank.coreTemper < 6 || !Entity.exists(victim) || victim.deletionAnimation) return;
    const focus = marsFocusBridge.get(ownerTank);
    if (!focus) return;
    const now = ownerTank.game.tick;
    const dualFocused =
        fromSlot === "active"
            ? focus.backTarget === victim && now - focus.backTick <= Math.round(2 * SERVER_TPS)
            : focus.remoteTarget() === victim;
    if (!dualFocused) return;
    victim.applyEffect("track", {
        durationSec: 3,
        amount: ownerTank.temperVal(0, 0.18, 6),
        sourceKey: MARS_CROSSFIRE_SOURCE,
        sourceActor: ownerTank.toCombatActorRef(),
        isSkill: true,
    });
}

export interface MarsTurretOptions {
    readonly ownerTank: TankBody;
    readonly spawnX: number;
    readonly spawnY: number;
    readonly targetX: number;
    readonly targetY: number;
    readonly flightTicks: number;
    readonly deployDurationTicks: number;
    readonly radius: number;
    readonly health: number;
    readonly fireRange: number;
    readonly fireIntervalTicksFloat: number;
    readonly rocket: MarsRocketParams;
    readonly onLanded: (turret: MarsTurret, tick: number) => void;
    readonly onDestroyed: (turret: MarsTurret, reason: DeployableEndReason) => void;
}

/**
 * Mars's Remote Assault Rocket Turret (`火箭炮台`, #19):
 * - Thrown from Mars to the hold-selected target point, landing after 0.5s (`flightTicks`).
 * - Radius 35, fixed 220 HP, 14s lifetime starting upon landing, counts toward 4-deployable cap,
 *   collides only with enemy projectiles (`collisionMode: "projectiles_only"`), 0 collision damage.
 * - Does not fire while flying; once landed, fires a stat-scaled homing small rocket every 0.32s
 *   at the nearest enemy within 1200 units (tanks > other enemy units; excludes shapes; respects stealth/blind).
 * - Turret firing never calls `ownerTank.onWeaponFired()`.
 */
export class MarsTurret extends Deployable {
    public readonly startX: number;
    public readonly startY: number;
    public targetX: number;
    public targetY: number;
    public readonly flightTicks: number;
    public readonly deployDurationTicks: number;
    public readonly fireRange: number;
    public readonly fireIntervalTicksFloat: number;
    public readonly rocket: MarsRocketParams;

    public turretState: "flying" | "deployed" = "flying";
    public landedTick = -1;
    public lockedTarget: LivingEntity | null = null;
    private flightTicksElapsed = 0;
    private nextFireTickFloat = 0;
    private barrelPart: ObjectEntity | null = null;
    private externalKnockback = new Vector();
    private readonly onLandedCallback: (turret: MarsTurret, tick: number) => void;

    public constructor(opts: MarsTurretOptions) {
        super({
            ownerTank: opts.ownerTank,
            x: opts.spawnX,
            y: opts.spawnY,
            angleRad: Math.atan2(opts.targetY - opts.spawnY, opts.targetX - opts.spawnX),
            radius: opts.radius,
            health: opts.health,
            lifeTicks: null, // 9s lifetime starts upon landing
            sides: 5,
            color: opts.ownerTank.styleData.values.color,
            borderWidth: 6.5,
            collisionMode: "projectiles_only",
            collisionDamage: 0,
            pushFactor: 0,
            absorbtionFactor: 0,
            targetableByAutoAim: true,
            autoAimPriority: 0,
            showHealthbar: true,
            countTowardCap: true,
            onDestroyed: (_d, reason) => opts.onDestroyed(this, reason),
        });

        this.startX = opts.spawnX;
        this.startY = opts.spawnY;
        this.targetX = opts.targetX;
        this.targetY = opts.targetY;
        this.flightTicks = Math.max(1, Math.round(opts.flightTicks));
        this.deployDurationTicks = Math.max(1, Math.round(opts.deployDurationTicks));
        this.fireRange = opts.fireRange;
        this.fireIntervalTicksFloat = Math.max(1, opts.fireIntervalTicksFloat);
        this.rocket = opts.rocket;
        this.onLandedCallback = opts.onLanded;

        if (opts.ownerTank.coreTemper >= 4) {
            this.applyEffect("defense", {
                durationSec: 999,
                amount: Math.round(opts.ownerTank.temperVal(0, 35, 4)),
                sourceKey: "mars_turret_t4_dp",
            });
        }

        this.attachVisualParts();
    }

    private attachVisualParts(): void {
        const r = this.physicsData.values.size;
        // Recoiling steel rocket launcher barrel under pentagon chassis (pentagon visual circumradius = r * sqrt(2))
        const barrel = new ObjectEntity(this.game);
        barrel.barrelData = new BarrelGroup(barrel);
        barrel.barrelData.values.trapezoidDirection = 0;
        barrel.barrelData.values.reloadTime = Math.round(this.fireIntervalTicksFloat);
        barrel.setParent(this);
        barrel.relationsData.values.owner = this;
        barrel.relationsData.values.team = this.relationsData.values.team;
        barrel.physicsData.values.sides = 2;
        barrel.physicsData.values.size = r * 2.15;
        barrel.physicsData.values.width = r * 0.62;
        barrel.positionData.values.x = r * 1.08;
        barrel.positionData.values.y = 0;
        barrel.positionData.values.angle = 0;
        barrel.styleData.values.color = Color.Barrel;
        barrel.styleData.values.borderWidth = 5.5;
        barrel.styleData.values.flags |= StyleFlags.isVisible;
        this.barrelPart = barrel;

        // Crisp amber rocket-turret dome cap above pentagon hull
        const cap = new ObjectEntity(this.game);
        cap.setParent(this);
        cap.relationsData.values.owner = this;
        cap.relationsData.values.team = this.relationsData.values.team;
        cap.physicsData.values.sides = 1;
        cap.physicsData.values.size = r * 0.44;
        cap.positionData.values.x = 0;
        cap.positionData.values.y = 0;
        cap.styleData.values.color = Color.EmblemAmber;
        cap.styleData.values.borderWidth = 5;
        cap.styleData.values.flags |= StyleFlags.showsAboveParent;
    }

    public override applyExternalKnockback(vx: number, vy: number): void {
        if (this.turretState === "deployed") {
            this.velocity.add({ x: vx, y: vy });
        } else {
            this.externalKnockback.add({ x: vx, y: vy });
            this.targetX += vx * 10;
            this.targetY += vy * 10;
        }
    }

    public override applyPhysics(): void {
        if (!this.deletionAnimation && !this.isEnded && this.turretState === "flying") {
            if (this.game.arena.domeGrid?.between(this.positionData.values, { x:this.targetX, y:this.targetY })) return this.destroy(false);
            this.flightTicksElapsed += 1;
            const remainingTicks = Math.max(1, this.flightTicks - (this.flightTicksElapsed - 1));
            if (this.flightTicksElapsed >= this.flightTicks) {
                this.velocity.set({ x: this.externalKnockback.x, y: this.externalKnockback.y });
                this.externalKnockback.set({ x: 0, y: 0 });
                this.positionData.x = this.targetX;
                this.positionData.y = this.targetY;
                this.turretState = "deployed";
                this.landedTick = this.game.tick;
                this.nextFireTickFloat = this.game.tick;
                this.startLifetime(this.deployDurationTicks);
                this.onLandedCallback(this, this.game.tick);
            } else {
                const dx = this.targetX - this.positionData.values.x;
                const dy = this.targetY - this.positionData.values.y;
                const stepX = dx / remainingTicks;
                const stepY = dy / remainingTicks;
                this.velocity.set({
                    x: stepX + this.externalKnockback.x,
                    y: stepY + this.externalKnockback.y,
                });
                if (this.externalKnockback.magnitude > 0.01) {
                    this.externalKnockback.x *= 0.9;
                    this.externalKnockback.y *= 0.9;
                } else {
                    this.externalKnockback.set({ x: 0, y: 0 });
                }
            }
        }
        super.applyPhysics();
    }

    protected override onDeployableTick(tick: number): void {
        if (this.turretState !== "deployed") return;

        const origin = this.positionData.values;
        const target = findSpatialAutoAimTarget(this, origin, this.fireRange, {
            excludeShapes: true,
            isNewTarget: true,
            tierFn: marsTargetTier,
        });

        this.lockedTarget = target;
        if (!target) return;

        const aimAngle = Math.atan2(
            target.positionData.values.y - origin.y,
            target.positionData.values.x - origin.x
        );
        this.positionData.angle = aimAngle;

        if (tick >= Math.round(this.nextFireTickFloat)) {
            const muzzleDist = this.physicsData.values.size * 2.15;
            const mx = origin.x + Math.cos(aimAngle) * muzzleDist;
            const my = origin.y + Math.sin(aimAngle) * muzzleDist;
            const onHit = (victim: LivingEntity) => maybeApplyMarsCrossfire(this.ownerTank, victim, "active");

            if (this.ownerTank.coreTemper >= 6) {
                const nx = -Math.sin(aimAngle) * 7;
                const ny = Math.cos(aimAngle) * 7;
                const secondScale = this.ownerTank.temperVal(0, 0.6, 6);
                spawnMarsHomingRocket(
                    this.ownerTank,
                    this,
                    mx + nx,
                    my + ny,
                    aimAngle,
                    this.fireRange,
                    target,
                    this.rocket,
                    "active",
                    onHit,
                );
                if (secondScale > 0) {
                    spawnMarsHomingRocket(
                        this.ownerTank,
                        this,
                        mx - nx,
                        my - ny,
                        aimAngle,
                        this.fireRange,
                        target,
                        { ...this.rocket, damageFactor: this.rocket.damageFactor * secondScale },
                        "active",
                        onHit,
                    );
                }
            } else {
                spawnMarsHomingRocket(
                    this.ownerTank,
                    this,
                    mx,
                    my,
                    aimAngle,
                    this.fireRange,
                    target,
                    this.rocket,
                    "active",
                    onHit,
                );
            }
            if (this.barrelPart && Entity.exists(this.barrelPart) && this.barrelPart.barrelData) {
                this.barrelPart.barrelData.flags ^= BarrelFlags.hasShot;
            }
            // Exact fractional cadence (e.g. +12.5 ticks = exact 0.5s average), without banking missed shots when idle
            const base = tick > Math.round(this.nextFireTickFloat) ? tick : this.nextFireTickFloat;
            this.nextFireTickFloat = base + this.fireIntervalTicksFloat;
        }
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
 * Mars (`火星`) CoreKit (docs/plan/04-cores.md):
 *
 * - Active · Remote Assault (`远程突击`, hold 200→1100 over 1s, auto-release at 1.5s, 15s CD from deploy):
 *   - Throws a 220-HP, 35-radius rocket turret that lands after 0.5s and stays for 14s.
 *   - Fires a stat-scaled homing rocket (dmg 0.65, pen 1.5, speed 1.3, 4°/tick) every 0.32s at the nearest
 *     enemy within 1200 units (tanks > other enemy units; excludes shapes; never counts as tank fire).
 *   - Grants +25% speed from landing until the turret is destroyed or expires.
 *
 * - Passive · Mounted Turret (`背载炮台`):
 *   - Permanently visible and active on Mars's back across Ready, Holding, Active, and Cooldown; throwing or
 *     losing the remote turret never hides or disables the mounted back turret.
 *   - Fires a stat-scaled homing rocket (dmg 0.65, pen 1.5, speed 1.3, 4°/tick) every 0.8s at the nearest
 *     enemy within 1000 units (gated only by EMP, Levitate, Pacified, transit, and spawn protection).
 *   - Counts as tank firing (`onWeaponFired()`) and ignores the R auto-turret toggle.
 */
export const MarsKit: CoreKit = {
    coreId: "mars",

    createActive(def: ActiveSkillDef, tank?: TankBody): ActiveAbilityHandler {
        const p = def.params;
        const spec = getHoldDeploySpec("mars", def, tank?.coreTemper ?? 0)!;
        const throwFlightSec = p.throwFlightSec ?? 0.5;
        const throwFlightTicks = Math.max(1, Math.round(throwFlightSec * SERVER_TPS));
        const turretRadius = p.turretRadius ?? 35;
        const turretHealth = p.turretHealth ?? 220;
        const baseDurationSec = p.turretDurationSec ?? 14;
        const turretDurationSec =
            tank && tank.coreTemper >= 4 ? tank.temperVal(baseDurationSec, 17, 4) : baseDurationSec;
        const turretDurationTicks = Math.max(1, Math.round(turretDurationSec * SERVER_TPS));
        const turretFireIntervalSec = p.turretFireIntervalSec ?? 0.32;
        const turretFireIntervalTicksFloat = Math.max(1, turretFireIntervalSec * SERVER_TPS);
        const turretRange = p.turretRange ?? 1200;
        const speedBonus = p.speedBonus ?? 0.25;
        const rocket: MarsRocketParams = {
            damageFactor: p.rocketDamageFactor ?? 0.65,
            penetrationFactor: p.rocketPenetrationFactor ?? 1.5,
            speedFactor: p.rocketSpeedFactor ?? 1.3,
            turnRadPerTick: ((p.rocketTurnDegPerTick ?? 4) * Math.PI) / 180,
        };

        let activeTurret: MarsTurret | null = null;

        const clearSpeedAndState = (tank: TankBody, nowTick: number) => {
            activeTurret = null;
            if (Entity.exists(tank)) {
                tank.effects.removeSpeedBySourceKey(MARS_TURRET_SPEED_SOURCE, nowTick);
            }
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
                holdMaxSec: spec.maxHoldSec,
            },

            onSetup(owner) {
                activeTurret = null;
                const existing = marsFocusBridge.get(owner);
                marsFocusBridge.set(owner, {
                    backTarget: existing?.backTarget ?? null,
                    backTick: existing?.backTick ?? -999,
                    remoteTarget: () =>
                        activeTurret && !activeTurret.isEnded && activeTurret.turretState === "deployed"
                            ? activeTurret.lockedTarget
                            : null,
                });
                owner.activeKitHooks = {
                    reloadBonus: () =>
                        owner.coreTemper >= 1 &&
                        activeTurret !== null &&
                        !activeTurret.isEnded &&
                        activeTurret.turretState === "deployed"
                            ? owner.temperVal(0, 0.14, 1)
                            : 0,
                };
            },

            onActivate(ctx) {
                const tank = ctx.tank;
                const holdSec = ctx.holdTicks / SERVER_TPS;
                const distance = computeHoldDeployDistance(spec, holdSec);
                const bounds = getArenaDeployBounds(tank, turretRadius + 4);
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
                // Clean up any previous remote turret without triggering endActive for the replacement
                const prevTurret = activeTurret;
                activeTurret = null;
                if (prevTurret && Entity.exists(prevTurret) && !prevTurret.isEnded) {
                    tank.effects.removeSpeedBySourceKey(MARS_TURRET_SPEED_SOURCE, ctx.tick);
                    prevTurret.expire("manual", false);
                }

                const turret = new MarsTurret({
                    ownerTank: tank,
                    spawnX: tank.positionData.values.x,
                    spawnY: tank.positionData.values.y,
                    targetX: landing.x,
                    targetY: landing.y,
                    flightTicks: throwFlightTicks,
                    deployDurationTicks: turretDurationTicks,
                    radius: turretRadius,
                    health: turretHealth * tank.skillHealth,
                    fireRange: turretRange,
                    fireIntervalTicksFloat: turretFireIntervalTicksFloat,
                    rocket,
                    onLanded: (landedTurret, tick) => {
                        if (landedTurret !== activeTurret) return;
                        if (!Entity.exists(tank) || tank.deletionAnimation || tank.healthData.values.health <= 0.0001) {
                            return;
                        }
                        // Speed +25% begins on landing; generous duration is explicitly removed on destroy/expiry
                        tank.applyEffect("speed", {
                            durationSec: turretDurationSec + 1,
                            amount: speedBonus,
                            sourceKey: MARS_TURRET_SPEED_SOURCE,
                        });
                        tank.game.emitVisualEvent?.({
                            kind: VisualEventKind.BlinkFlash,
                            x: landedTurret.positionData.values.x,
                            y: landedTurret.positionData.values.y,
                            radius: 85,
                            color: MARS_LAND_COLOR,
                            durationMs: 260,
                        });
                        void tick;
                    },
                    onDestroyed: (deadTurret) => {
                        if (deadTurret !== activeTurret) return;
                        clearSpeedAndState(tank, tank.game.tick);
                        ctx.endActive("destroyed");
                    },
                });
                activeTurret = turret;

                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: tank.positionData.values.x,
                    y: tank.positionData.values.y,
                    radius: 85,
                    color: MARS_LAUNCH_COLOR,
                    durationMs: 220,
                });

                // Indefinite active phase ended cleanly by MarsTurret onDestroyed (14s/17s expiry or shot down);
                // 15s cooldown already started on_deploy inside AbilityController!
                return { started: true, durationTicks: null };
            },

            onActiveEnd(ctx) {
                clearSpeedAndState(ctx.tank, ctx.tick);
            },

            onCleanup(tank) {
                const prevTurret = activeTurret;
                activeTurret = null;
                if (prevTurret && Entity.exists(prevTurret) && !prevTurret.isEnded) {
                    prevTurret.destroy(false);
                }
                clearSpeedAndState(tank, tank.game.tick);
                tank.activeKitHooks = null;
            },
        };
    },

    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler {
        const p = def.params;
        const baseIntervalSec = p.fireIntervalSec ?? 0.8;
        const fireIntervalSec =
            tank && tank.coreTemper >= 2 ? tank.temperVal(baseIntervalSec, 0.6, 2) : baseIntervalSec;
        const fireIntervalTicks = Math.max(1, Math.round(fireIntervalSec * SERVER_TPS));
        const range = p.range ?? 1000;
        const rocket: MarsRocketParams = {
            damageFactor: p.rocketDamageFactor ?? 0.65,
            penetrationFactor: p.rocketPenetrationFactor ?? 1.5,
            speedFactor: p.rocketSpeedFactor ?? 1.3,
            turnRadPerTick: ((p.rocketTurnDegPerTick ?? 4) * Math.PI) / 180,
        };

        let backBase: ObjectEntity | null = null;
        let backBarrel: ObjectEntity | null = null;
        let backCap: ObjectEntity | null = null;
        let nextFireTick = 0;
        let barrelRecoilUntilTick = 0;
        let backShotCount = 0;

        const destroyVisuals = () => {
            for (const part of [backCap, backBarrel, backBase]) {
                if (part && Entity.exists(part)) {
                    part.delete();
                }
            }
            backBase = null;
            backBarrel = null;
            backCap = null;
        };

        return {
            onSetup(view) {
                destroyVisuals();
                const tank = view.tank;
                const scale = tank.scaleFactor;
                backShotCount = 0;
                const existing = marsFocusBridge.get(tank);
                marsFocusBridge.set(tank, {
                    backTarget: null,
                    backTick: -999,
                    remoteTarget: existing?.remoteTarget ?? (() => null),
                });

                // Compact rotating pentagon turret dock nested cleanly over Mars's amber pentagon emblem.
                // Tagged with StyleFlags.isDeployable so tests/clients distinguish it from static core emblems.
                const base = new ObjectEntity(tank.game);
                base.setParent(tank);
                base.relationsData.values.owner = tank;
                base.relationsData.values.team = tank.relationsData.values.team;
                base.physicsData.values.sides = 5;
                base.physicsData.values.size = 20 * scale;
                base.positionData.values.x = 0;
                base.positionData.values.y = 0;
                base.positionData.values.angle = tank.positionData.values.angle;
                base.positionData.values.flags |= PositionFlags.absoluteRotation;
                base.styleData.values.color = Color.EmblemDark;
                base.styleData.values.borderWidth = 4.5;
                base.styleData.values.flags |= StyleFlags.showsAboveParent | StyleFlags.isDeployable | StyleFlags.isVisible;

                // Protruding rocket barrel (plain geometry, no BarrelGroup so never counted as a mounted weapon turret;
                // extends past backBase's 20*sqrt(2) ≈ 28.3 pentagon circumradius out to 48*scale near hull edge)
                const barrel = new ObjectEntity(tank.game);
                barrel.setParent(base);
                barrel.relationsData.values.owner = tank;
                barrel.relationsData.values.team = tank.relationsData.values.team;
                barrel.physicsData.values.sides = 2;
                barrel.physicsData.values.size = 48 * scale;
                barrel.physicsData.values.width = 16 * scale;
                barrel.positionData.values.x = BACK_BARREL_REST_X * scale;
                barrel.positionData.values.y = 0;
                barrel.positionData.values.angle = 0;
                barrel.styleData.values.color = Color.Barrel;
                barrel.styleData.values.borderWidth = 4.5;
                barrel.styleData.values.flags |= StyleFlags.isDeployable | StyleFlags.isVisible;

                // Bright amber top cap matching the deployed MarsTurret silhouette
                const cap = new ObjectEntity(tank.game);
                cap.setParent(base);
                cap.relationsData.values.owner = tank;
                cap.relationsData.values.team = tank.relationsData.values.team;
                cap.physicsData.values.sides = 1;
                cap.physicsData.values.size = 10 * scale;
                cap.positionData.values.x = 0;
                cap.positionData.values.y = 0;
                cap.styleData.values.color = Color.EmblemAmber;
                cap.styleData.values.borderWidth = 4;
                cap.styleData.values.flags |= StyleFlags.showsAboveParent | StyleFlags.isDeployable | StyleFlags.isVisible;

                backBase = base;
                backBarrel = barrel;
                backCap = cap;
                nextFireTick = view.tick;
                barrelRecoilUntilTick = 0;
                view.setStatus(AbilityPassiveStatus.Active);
            },

            onTick(view) {
                const tank = view.tank;

                // Restore brief visual recoil kickback on back barrel
                if (backBarrel && Entity.exists(backBarrel)) {
                    const desiredX = (view.tick < barrelRecoilUntilTick ? BACK_BARREL_RECOIL_X : BACK_BARREL_REST_X) * tank.scaleFactor;
                    if (Math.abs(backBarrel.positionData.values.x - desiredX) > 0.05) {
                        backBarrel.positionData.x = desiredX;
                    }
                }

                // Mounted back turret stays permanently visible & Active regardless of remote turret state/CD
                view.setStatus(AbilityPassiveStatus.Active);

                // EMP suppresses firing; Levitate/Pacified/transit block firing; hold fire during spawn protection;
                // intentionally ignores R (autoTurretOff) per docs/plan/04-cores.md.
                if (
                    view.empSuppressed ||
                    !tank.effects.summary.canFire ||
                    tank.effects.summary.isPacified ||
                    tank.inTransit ||
                    tank.isSpawnProtected()
                ) {
                    const rem = nextFireTick > view.tick ? nextFireTick - view.tick : 0;
                    view.setTimer(rem, fireIntervalTicks);
                    return;
                }

                const origin = tank.positionData.values;
                const target = findSpatialAutoAimTarget(tank, origin, range, {
                    excludeShapes: true,
                    isNewTarget: true,
                    tierFn: marsTargetTier,
                });

                if (!target) {
                    if (backBase && Entity.exists(backBase)) {
                        backBase.positionData.angle = tank.positionData.values.angle;
                    }
                    const rem = nextFireTick > view.tick ? nextFireTick - view.tick : 0;
                    view.setTimer(rem, fireIntervalTicks);
                    return;
                }

                const aimAngle = Math.atan2(
                    target.positionData.values.y - origin.y,
                    target.positionData.values.x - origin.x
                );
                if (backBase && Entity.exists(backBase)) {
                    backBase.positionData.angle = aimAngle;
                }

                if (view.tick >= nextFireTick) {
                    backShotCount += 1;
                    const isPyroShot = tank.coreTemper >= 2 && backShotCount % 3 === 0;
                    const focus = marsFocusBridge.get(tank);
                    if (focus) {
                        focus.backTarget = target;
                        focus.backTick = view.tick;
                    }
                    const muzzleDist = (BACK_BARREL_REST_X + 24) * tank.scaleFactor;
                    spawnMarsHomingRocket(
                        tank,
                        tank,
                        origin.x + Math.cos(aimAngle) * muzzleDist,
                        origin.y + Math.sin(aimAngle) * muzzleDist,
                        aimAngle,
                        range,
                        target,
                        rocket,
                        "passive",
                        (victim) => {
                            maybeApplyMarsCrossfire(tank, victim, "passive");
                            if (isPyroShot && Entity.exists(victim) && !victim.deletionAnimation && victim.canReceiveElements()) {
                                const now = tank.game.tick;
                                const elemHit = evaluateElementHit(tank, victim, now, {
                                    isSkill: true,
                                    isWeapon: false,
                                    skillSlot: "passive",
                                    sourceActor: tank.toCombatActorRef(),
                                    affinityOverride: MARS_PYRO_AFFINITY,
                                });
                                if (elemHit) {
                                    settleElementEvents(tank.game, victim, elemHit, now);
                                }
                            }
                        },
                    );
                    // Mounted back turret is an emitter on the tank hull -> counts as tank firing!
                    tank.onWeaponFired();
                    barrelRecoilUntilTick = view.tick + 3;
                    if (backBarrel && Entity.exists(backBarrel)) {
                        backBarrel.positionData.x = BACK_BARREL_RECOIL_X * tank.scaleFactor;
                    }
                    nextFireTick = view.tick + fireIntervalTicks;
                    view.markTriggered();
                }

                const rem = nextFireTick > view.tick ? nextFireTick - view.tick : 0;
                view.setTimer(rem, fireIntervalTicks);
            },

            onCleanup(owner) {
                destroyVisuals();
                marsFocusBridge.delete(owner);
            },
        };
    },
};
