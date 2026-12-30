import {
    AbilityPassiveStatus,
    VisualEventKind,
    computeHoldDeployDistance,
    computeHoldDeployTarget,
    getHoldDeploySpec,
    resolvePodFormationTargets,
    type ActiveSkillDef,
    type DeployBounds,
    type DeployWallContext,
    type PassiveSkillDef,
    type SolidWallBox,
} from "../../../../../shared/src";
import { tps as SERVER_TPS } from "../../../config";
import { Color, EntityTags, PhysicsFlags, StyleFlags } from "../../../Const/Enums";
import Vector from "../../../Physics/Vector";
import type LivingEntity from "../../../Entity/Live";
import ObjectEntity from "../../../Entity/Object";
import type TankBody from "../../../Entity/Tank/TankBody";
import type { Entity } from "../../../Native/Entity";
import {
    Deployable,
    SkillBullet,
    SkillProjectile,
    type DeployableEndReason,
} from "../../deployables";
import { healTank } from "../../heal";
import { findSpatialAutoAimTarget } from "../../vision";
import type {
    ActiveAbilityContext,
    ActiveAbilityHandler,
    CoreKit,
    PassiveAbilityHandler,
    PassiveControllerView,
} from "../types";

const TICK_SWARM_LAUNCH_COLOR = 0x00d4ff;
const TICK_ROCKET_COLOR = 0xff9f38;
const TICK_CLOAK_FLASH_COLOR = 0xb682ff;
const TICK_CLOAK_SPEED_SOURCE = "tick_emergency_cloak";
const TICK_OVERLORD_DP_SOURCE = "tick_hive_overlord_dp";

export interface TickPodOptions {
    readonly ownerTank: TankBody;
    readonly spawnX: number;
    readonly spawnY: number;
    readonly targetX: number;
    readonly targetY: number;
    readonly idleAngleRad: number;
    readonly flightSpeedPerTick: number;
    readonly hoverDurationTicks: number;
    readonly radius: number;
    readonly health: number;
    readonly laserRange: number;
    readonly laserIntervalTicks: number;
    readonly laserWidth: number;
    readonly laserSpeedFactor: number;
    readonly laserDamageFactor: number;
    readonly laserPenetrationFactor: number;
    readonly laserLifeFactor: number;
    readonly onDestroyed: (pod: TickPod, reason: DeployableEndReason) => void;
}

/**
 * Tick's Swarm Laser Pod (`机舱`):
 * - Flies at 45/tick to its assigned vertex of the 110-spacing 2x2 square formation, then hovers for 14s.
 * - Fixed 100 HP (ignores owner MaxHealth points), radius 22, 0 collision damage against tanks/shapes.
 * - Stops cleanly at solid walls during flight and never hovers inside walls.
 * - Fires stat-scaled lasers every 0.24s (6 ticks) within 750 units (prioritizing tanks, then enemy
 *   drones/deployables/skill projectiles; skips shapes and stealthed targets >150; respects Blind).
 * - Pod lasers never call `ownerTank.onWeaponFired()`.
 */
export class TickPod extends Deployable {
    public targetX: number;
    public targetY: number;
    public readonly flightSpeedPerTick: number;
    public readonly hoverDurationTicks: number;
    public readonly laserRange: number;
    public readonly laserIntervalTicks: number;
    public readonly laserWidth: number;
    public readonly laserSpeedFactor: number;
    public readonly laserDamageFactor: number;
    public readonly laserPenetrationFactor: number;
    public readonly laserLifeFactor: number;
    public readonly idleAngleRad: number;

    public podState: "flying" | "hovering" = "flying";
    public hoverStartTick = -1;
    public lockedTarget: LivingEntity | null = null;
    private nextLaserTick = 0;
    private externalKnockback = new Vector();

    public constructor(opts: TickPodOptions) {
        super({
            ownerTank: opts.ownerTank,
            x: opts.spawnX,
            y: opts.spawnY,
            angleRad: Math.atan2(opts.targetY - opts.spawnY, opts.targetX - opts.spawnX),
            radius: opts.radius,
            health: opts.health,
            lifeTicks: null, // 10s hover lifetime starts on arrival at target vertex
            sides: 6,
            color: opts.ownerTank.styleData.values.color,
            borderWidth: 6.5,
            collisionMode: "projectiles_only",
            collisionDamage: 0,
            pushFactor: 0,
            absorbtionFactor: 0,
            targetableByAutoAim: true,
            autoAimPriority: 0,
            showHealthbar: true,
            onDestroyed: (_d, reason) => opts.onDestroyed(this, reason),
        });

        this.targetX = opts.targetX;
        this.targetY = opts.targetY;
        this.flightSpeedPerTick = opts.flightSpeedPerTick;
        this.hoverDurationTicks = opts.hoverDurationTicks;
        this.laserRange = opts.laserRange;
        this.laserIntervalTicks = opts.laserIntervalTicks;
        this.laserWidth = opts.laserWidth;
        this.laserSpeedFactor = opts.laserSpeedFactor;
        this.laserDamageFactor = opts.laserDamageFactor;
        this.laserPenetrationFactor = opts.laserPenetrationFactor;
        this.laserLifeFactor = opts.laserLifeFactor;
        this.idleAngleRad = opts.idleAngleRad;

        this.attachVisualParts();
    }

    private attachVisualParts(): void {
        // Diep-style laser emitter barrel tucked under hexagon hull
        const emitter = new ObjectEntity(this.game);
        emitter.setParent(this);
        emitter.relationsData.values.owner = this;
        emitter.relationsData.values.team = this.relationsData.values.team;
        emitter.physicsData.values.sides = 2;
        emitter.physicsData.values.size = this.physicsData.values.size * 1.15;
        emitter.physicsData.values.width = this.laserWidth * 0.92;
        emitter.positionData.values.x = this.physicsData.values.size * 0.58;
        emitter.positionData.values.y = 0;
        emitter.positionData.values.angle = 0;
        emitter.styleData.values.color = Color.Barrel;
        emitter.styleData.values.borderWidth = 5.5;

        // Crisp white center sensor eye above the hexagonal chassis
        const eye = new ObjectEntity(this.game);
        eye.setParent(this);
        eye.relationsData.values.owner = this;
        eye.relationsData.values.team = this.relationsData.values.team;
        eye.physicsData.values.sides = 1;
        eye.physicsData.values.size = this.physicsData.values.size * 0.42;
        eye.positionData.values.x = 0;
        eye.positionData.values.y = 0;
        eye.styleData.values.color = Color.EmblemWhite;
        eye.styleData.values.borderWidth = 4.5;
        eye.styleData.values.flags |= StyleFlags.showsAboveParent;
    }

    /**
     * Handle explicit skill knockback (e.g. Shell Atom 45/tick outward):
     * - Hovering pod: adds directly to `this.velocity` so diep friction naturally slows it to rest at its displaced spot.
     * - Flying pod: records decaying external impulse and shifts landing target so it does not snap back into the blast.
     */
    public override applyExternalKnockback(vx: number, vy: number): void {
        if (this.podState === "hovering") {
            this.velocity.add({ x: vx, y: vy });
        } else {
            this.externalKnockback.add({ x: vx, y: vy });
            this.targetX += vx * 10;
            this.targetY += vy * 10;
        }
    }

    public override shouldCollideWith(other: ObjectEntity): boolean {
        if (this.isEnded) return false;
        if ((other.physicsData.values.flags & PhysicsFlags.isSolidWall) !== 0) return true;
        return super.shouldCollideWith(other);
    }

    public override collidesWithOutline(): boolean {
        return !this.isEnded;
    }

    public override onSolidWallContact(_wallTeam: Entity | null, _nx = 0, _ny = 0): void {
        if (this.isEnded || this.deletionAnimation) return;
        if (this.podState === "flying") {
            this.podState = "hovering";
            this.hoverStartTick = this.game.tick;
            this.nextLaserTick = this.game.tick;
            this.externalKnockback.set({ x: 0, y: 0 });
            this.velocity.set({ x: 0, y: 0 });
            this.positionData.angle = this.idleAngleRad;
            this.startLifetime(this.hoverDurationTicks);
        }
    }

    public override applyPhysics(): void {
        if (!this.deletionAnimation && !this.isEnded) {
            if (this.podState === "flying") {
                if (this.game.arena.domeGrid?.between(this.positionData.values, { x:this.targetX, y:this.targetY })) return this.destroy(false);
                const dx = this.targetX - this.positionData.values.x;
                const dy = this.targetY - this.positionData.values.y;
                const dist = Math.hypot(dx, dy);
                if (dist <= this.flightSpeedPerTick) {
                    this.velocity.set({ x: this.externalKnockback.x, y: this.externalKnockback.y });
                    this.externalKnockback.set({ x: 0, y: 0 });
                    this.positionData.x = this.targetX;
                    this.positionData.y = this.targetY;
                    this.podState = "hovering";
                    this.hoverStartTick = this.game.tick;
                    this.nextLaserTick = this.game.tick;
                    this.positionData.angle = this.idleAngleRad;
                    this.startLifetime(this.hoverDurationTicks);
                } else {
                    const angle = Math.atan2(dy, dx);
                    this.positionData.angle = angle;
                    const flight = Vector.fromPolar(angle, this.flightSpeedPerTick);
                    this.velocity.set({
                        x: flight.x + this.externalKnockback.x,
                        y: flight.y + this.externalKnockback.y,
                    });
                    if (this.externalKnockback.magnitude > 0.01) {
                        this.externalKnockback.x *= 0.9;
                        this.externalKnockback.y *= 0.9;
                    } else {
                        this.externalKnockback.set({ x: 0, y: 0 });
                    }
                }
            }
            // Hovering pods intentionally keep `this.velocity` untouched (absorbtionFactor=0 blocks normal
            // bullet push, while super.applyPhysics() moves & smoothly brakes explicit skill knockback like Atom).
        }
        super.applyPhysics();
    }

    protected override onDeployableTick(tick: number): void {
        if (this.podState !== "hovering") {
            // Failsafe if flight were ever obstructed
            if (tick - this.spawnTick > 150) {
                this.podState = "hovering";
                this.hoverStartTick = tick;
                this.nextLaserTick = tick;
                this.startLifetime(this.hoverDurationTicks);
            }
            return;
        }

        const origin = this.positionData.values;
        const target = findSpatialAutoAimTarget(this, origin, this.laserRange, {
            excludeShapes: true,
            isNewTarget: true,
            tierFn: (candidate) => {
                // Tier 2: enemy TankBodies, Sandbox TargetDummies, & priority decoys
                if (candidate.isTankLikeTarget() || candidate.getAutoAimPriority() > 0) {
                    return 2;
                }
                // Tier 1: enemy drones, minions, deployables, skill projectiles, bosses/dominators
                if (
                    candidate.isDeployable() ||
                    candidate.isDrone() ||
                    candidate instanceof SkillProjectile ||
                    (candidate.entityTags & (EntityTags.isBoss | EntityTags.isDominator)) !== 0
                ) {
                    return 1;
                }
                // Exclude plain bullets, traps, and arena shapes
                return -1;
            },
        });

        this.lockedTarget = target;
        if (!target) {
            this.positionData.angle = this.idleAngleRad;
            return;
        }

        const aimAngle = Math.atan2(
            target.positionData.values.y - origin.y,
            target.positionData.values.x - origin.x
        );
        this.positionData.angle = aimAngle;

        if (tick >= this.nextLaserTick) {
            const muzzleDist = this.physicsData.values.size + 10;
            new SkillBullet({
                ownerTank: this.ownerTank,
                sourceEntity: this,
                x: origin.x + Math.cos(aimAngle) * muzzleDist,
                y: origin.y + Math.sin(aimAngle) * muzzleDist,
                angleRad: aimAngle,
                width: this.laserWidth,
                speedFactor: this.laserSpeedFactor,
                damageFactor: this.laserDamageFactor,
                penetrationFactor: this.laserPenetrationFactor,
                lifeFactor: this.laserLifeFactor,
                color: this.styleData.values.color,
            });
            this.nextLaserTick = tick + this.laserIntervalTicks;
        }
    }
}

function attachLiftRocketVisuals(rocket: SkillProjectile): void {
    // Rear dark booster trapezoid
    const tail = new ObjectEntity(rocket.game);
    tail.setParent(rocket);
    tail.relationsData.values.owner = rocket;
    tail.relationsData.values.team = rocket.relationsData.values.team;
    tail.physicsData.values.sides = 2;
    tail.physicsData.values.flags |= PhysicsFlags.isTrapezoid;
    tail.physicsData.values.size = 18;
    tail.physicsData.values.width = 16;
    tail.positionData.values.x = -12;
    tail.positionData.values.y = 0;
    tail.positionData.values.angle = Math.PI;
    tail.styleData.values.color = Color.EmblemDark;
    tail.styleData.values.borderWidth = 4.5;

    // Bright cyan-white levitation warhead core
    const core = new ObjectEntity(rocket.game);
    core.setParent(rocket);
    core.relationsData.values.owner = rocket;
    core.relationsData.values.team = rocket.relationsData.values.team;
    core.physicsData.values.sides = 1;
    core.physicsData.values.size = 7.5;
    core.positionData.values.x = 3;
    core.positionData.values.y = 0;
    core.styleData.values.color = Color.EmblemWhite;
    core.styleData.values.borderWidth = 3.5;
    core.styleData.values.flags |= StyleFlags.showsAboveParent;
}

function resolveArenaDeployBounds(tank: TankBody, inset: number): DeployBounds | null {
    const arenaVals = tank.game.arena?.arenaData?.values;
    if (!arenaVals) return null;
    if (arenaVals.rightX <= arenaVals.leftX || arenaVals.bottomY <= arenaVals.topY) return null;
    return {
        leftX: arenaVals.leftX + inset,
        rightX: arenaVals.rightX - inset,
        topY: arenaVals.topY + inset,
        bottomY: arenaVals.bottomY - inset,
    };
}

function resolveServerDeployWalls(tank: TankBody): DeployWallContext | null {
    const outline = tank.game.arena?.walls ?? null;
    const solidBoxes: SolidWallBox[] = [];
    for (const wall of tank.game.entities.solidWalls) {
        if (!wall.hash || wall.deletionAnimation || !(wall.physicsData.values.flags & PhysicsFlags.isSolidWall)) {
            continue;
        }
        solidBoxes.push({
            x: wall.positionData.values.x,
            y: wall.positionData.values.y,
            width: wall.physicsData.values.size,
            height: wall.physicsData.values.width,
        });
    }
    if (!outline && solidBoxes.length === 0) return null;
    return { outline, solidBoxes };
}

/**
 * Tick (`蜱虫`) CoreKit (docs/plan/04-cores.md):
 * - Active · Swarm (`蜂群`): hold_recast, 18s CD starting on deploy (`on_deploy`).
 *   - Hold F: charges deploy distance 300 -> 1000 over 1s (auto-releases at 1.5s); launches 4 laser pods
 *     flying at 45/tick to a 110-spacing 2x2 square formation (wall-clamped), hovering 14s (radius 22, 100 HP,
 *     750 range, 0.26 laser dmg factor, 0 collision dmg).
 *   - Recast F (tap while pods exist): fires Lift Rocket (32/tick, 2s, 5 deg/tick homing in +-30 deg cone,
 *     15 HP, fixed 30 dmg, 8x vs Expedition mobs, + 1.2s Levitate + 3s Blind).
 *   - Hold F after cooldown expires while pods are still active: redeploys 4 fresh pods and removes old ones.
 * - Passive · Emergency Cloak (`紧急隐形`): 12s CD; triggers on damage when losing >=25% max HP within 1.5s
 *   OR post-hit HP < 30% max HP; restores 20% max HP and grants 3.5s Optical Invisibility + 35% Speed;
 *   firing cancels invisibility & speed after 0.3s.
 */
export const TickKit: CoreKit = {
    coreId: "tick",

    createActive(def: ActiveSkillDef, tank?: TankBody): ActiveAbilityHandler {
        const p = def.params;
        const maxHoldSec = p.maxHoldSec ?? 1.5;
        const basePodCount = Math.max(1, Math.round(p.podCount ?? 4));
        const podCount = (tank?.coreTemper ?? 0) >= 2 ? Math.max(5, basePodCount) : basePodCount;
        const baseFlightSpeed = p.podFlightSpeedPerTick ?? 45;
        const podFlightSpeedPerTick =
            tank && tank.coreTemper >= 1 ? tank.temperVal(baseFlightSpeed, baseFlightSpeed * 1.3, 1) : baseFlightSpeed;
        const podTriangleSpacing = p.podTriangleSpacing ?? 110;
        const podDurationSec = p.podDurationSec ?? 14;
        const podDurationTicks = Math.max(1, Math.round(podDurationSec * SERVER_TPS));
        const podRadius = p.podRadius ?? 22;
        const podHealth = p.podHealth ?? 100;
        const baseLaserRange = p.laserRange ?? 750;
        const laserRange =
            tank && tank.coreTemper >= 2 ? tank.temperVal(baseLaserRange, 850, 2) : baseLaserRange;
        const laserIntervalTicks = Math.max(1, Math.round((p.laserIntervalSec ?? 0.24) * SERVER_TPS));
        const laserWidth = p.laserWidth ?? 14;
        const laserSpeedFactor = p.laserSpeedFactor ?? 1.7;
        const laserDamageFactor = p.laserDamageFactor ?? 0.26;
        const laserPenetrationFactor = p.laserPenetrationFactor ?? 0.5;
        const laserLifeFactor = p.laserLifeFactor ?? 0.6;

        const rocketSpeedPerTick = p.rocketSpeedPerTick ?? 32;
        const rocketLifeTicks = Math.max(1, Math.round((p.rocketDurationSec ?? 2) * SERVER_TPS));
        const rocketTurnRadPerTick = ((p.rocketTurnDegPerTick ?? 5) * Math.PI) / 180;
        const rocketConeHalfRad = ((p.rocketLockHalfAngleDeg ?? 30) * Math.PI) / 180;
        const rocketHealth = p.rocketHealth ?? 15;
        const rocketDamage = p.rocketDamage ?? 30;
        const mobDamageFactor = p.mobDamageFactor ?? 8;
        const levitateSec = p.levitateSec ?? 1.2;
        const blindSec = p.blindSec ?? 3;

        const deploySpec = getHoldDeploySpec("tick", def, tank?.coreTemper ?? 0)!;
        const activePods = new Set<TickPod>();
        let endActiveCallback: ((reason?: "manual" | "destroyed" | "recast") => void) | null = null;
        let rocketLaunched = false;

        const clearOverlordDp = (owner: TankBody, nowTick: number) => {
            owner.effects.removeDefenseBySourceKey(TICK_OVERLORD_DP_SOURCE, nowTick);
        };

        const spawnLiftRocket = (
            ctx: ActiveAbilityContext,
            sx: number,
            sy: number,
            angle: number,
            damageScale = 1,
        ) => {
            const owner = ctx.tank;
            const rocket = new SkillProjectile({
                ownerTank: owner,
                x: sx,
                y: sy,
                angleRad: angle,
                speedPerTick: rocketSpeedPerTick,
                lifeTicks: rocketLifeTicks,
                health: rocketHealth,
                radius: damageScale < 1 ? 14 : 18,
                sides: 3,
                color: Color.EmblemAmber,
                borderWidth: 5.5,
                hitDamage: rocketDamage * damageScale,
                mobDamageFactor,
                passThroughShapes: true,
                hitTanksOnly: true,
                homing: {
                    maxTurnRadPerTick: rocketTurnRadPerTick,
                    coneHalfAngleRad: rocketConeHalfRad,
                    range: rocketSpeedPerTick * rocketLifeTicks,
                    tanksOnly: true,
                    excludeShapes: true,
                },
                onHit: ({ target, projectile }) => {
                    target.applyEffect("levitate", { durationSec: levitateSec });
                    target.applyEffect("blind", { durationSec: blindSec });
                    ctx.emitVisual({
                        kind: VisualEventKind.BlastRing,
                        x: projectile.positionData.values.x,
                        y: projectile.positionData.values.y,
                        radius: 135,
                        color: TICK_ROCKET_COLOR,
                        durationMs: 420,
                    });
                },
            });
            attachLiftRocketVisuals(rocket);
        };

        return {
            config: {
                trigger: def.trigger,
                cooldownSec: def.cooldownSec,
                cooldownStarts: def.cooldownStarts,
                holdMaxSec: maxHoldSec,
                maxRecasts: 1,
            },
            onSetup(owner) {
                owner.activeKitHooks = {
                    damageBonusAgainst: (_target, source) =>
                        owner.coreTemper >= 6 && activePods.size > 0 && !source.isSkillDamageSource()
                            ? owner.temperVal(0, 0.18, 6)
                            : 0,
                };
            },
            onActivate(ctx) {
                const tank = ctx.tank;
                const originX = tank.positionData.values.x;
                const originY = tank.positionData.values.y;
                const holdSec = ctx.holdTicks > 0 ? ctx.holdTicks / SERVER_TPS : ctx.holdProgress * maxHoldSec;
                const deployDist = computeHoldDeployDistance(deploySpec, holdSec);
                const bounds = resolveArenaDeployBounds(tank, podRadius + 4);
                const walls = resolveServerDeployWalls(tank);
                const center = computeHoldDeployTarget(
                    originX,
                    originY,
                    ctx.aimX,
                    ctx.aimY,
                    deployDist,
                    tank.positionData.values.angle,
                    bounds
                );
                const resolved = resolvePodFormationTargets(
                    originX,
                    originY,
                    center.x,
                    center.y,
                    center.angleRad,
                    podTriangleSpacing,
                    podCount,
                    podRadius,
                    bounds,
                    walls
                );
                const vertices = resolved.points;

                if (vertices.some(v => tank.game.arena.domeGrid?.between(tank.positionData.values, v))) return { started: false };

                // Remove any existing pods from a previous deployment before spawning fresh pods (avoids cap eviction).
                const oldPods = Array.from(activePods);
                activePods.clear();
                for (const oldPod of oldPods) {
                    if (!oldPod.isEnded) oldPod.expire("manual", false);
                }
                clearOverlordDp(tank, ctx.tick);

                rocketLaunched = false;
                endActiveCallback = ctx.endActive;

                for (let i = 0; i < vertices.length; i++) {
                    const v = vertices[i];
                    const outward = Math.atan2(v.y - resolved.center.y, v.x - resolved.center.x);
                    const pod = new TickPod({
                        ownerTank: tank,
                        spawnX: originX,
                        spawnY: originY,
                        targetX: v.x,
                        targetY: v.y,
                        idleAngleRad: Number.isFinite(outward) ? outward : center.angleRad,
                        flightSpeedPerTick: podFlightSpeedPerTick,
                        hoverDurationTicks: podDurationTicks,
                        radius: podRadius,
                        health: podHealth * tank.skillHealth,
                        laserRange,
                        laserIntervalTicks,
                        laserWidth,
                        laserSpeedFactor,
                        laserDamageFactor,
                        laserPenetrationFactor,
                        laserLifeFactor,
                        onDestroyed: (destroyedPod) => {
                            if (!activePods.delete(destroyedPod)) return;
                            if (activePods.size === 0) {
                                clearOverlordDp(tank, tank.game.tick);
                                const finish = endActiveCallback;
                                endActiveCallback = null;
                                finish?.("destroyed");
                            }
                        },
                    });
                    activePods.add(pod);
                }

                if (tank.coreTemper >= 6 && activePods.size > 0) {
                    tank.applyEffect("defense", {
                        durationSec: podDurationSec + 10,
                        amount: Math.round(tank.temperVal(0, 40, 6)),
                        sourceKey: TICK_OVERLORD_DP_SOURCE,
                    });
                }

                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: originX,
                    y: originY,
                    radius: 105,
                    color: TICK_SWARM_LAUNCH_COLOR,
                    durationMs: 320,
                });

                return {
                    started: true,
                    durationTicks: null, // Active lasts until all pods disappear; 18s CD starts on_deploy
                    allowRecast: true,
                };
            },
            onRecast(ctx) {
                if (rocketLaunched || activePods.size === 0) {
                    return { consumed: false };
                }
                rocketLaunched = true;

                const tank = ctx.tank;
                const tx = tank.positionData.values.x;
                const ty = tank.positionData.values.y;
                const dx = ctx.aimX - tx;
                const dy = ctx.aimY - ty;
                const angle = Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : tank.positionData.values.angle;
                const spawnOffset = tank.physicsData.values.size + 18;

                if (tank.coreTemper >= 6) {
                    const podScale = tank.temperVal(0.25, 0.45, 6);
                    for (const pod of activePods) {
                        if (pod.isEnded || pod.deletionAnimation) continue;
                        const px = pod.positionData.values.x;
                        const py = pod.positionData.values.y;
                        const pdx = ctx.aimX - px;
                        const pdy = ctx.aimY - py;
                        const pAngle = Math.hypot(pdx, pdy) > 1e-4 ? Math.atan2(pdy, pdx) : angle;
                        const off = pod.physicsData.values.size + 14;
                        spawnLiftRocket(ctx, px + Math.cos(pAngle) * off, py + Math.sin(pAngle) * off, pAngle, podScale);
                    }
                } else {
                    spawnLiftRocket(ctx, tx + Math.cos(angle) * spawnOffset, ty + Math.sin(angle) * spawnOffset, angle, 1);
                }

                ctx.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: tx + Math.cos(angle) * spawnOffset,
                    y: ty + Math.sin(angle) * spawnOffset,
                    radius: 85,
                    color: TICK_ROCKET_COLOR,
                    durationMs: 280,
                });

                // Consume the single recast without ending the active pods phase
                return { consumed: true };
            },
            onActiveEnd(ctx, reason) {
                endActiveCallback = null;
                clearOverlordDp(ctx.tank, ctx.tick);
                if (reason === "death" || reason === "manual") {
                    for (const pod of Array.from(activePods)) {
                        if (!pod.isEnded) pod.expire(reason === "death" ? "owner_died" : "manual");
                    }
                    activePods.clear();
                }
            },
            onCleanup(owner) {
                endActiveCallback = null;
                clearOverlordDp(owner, owner.game.tick);
                owner.activeKitHooks = null;
                for (const pod of Array.from(activePods)) {
                    if (!pod.isEnded) pod.expire("manual");
                }
                activePods.clear();
            },
        };
    },

    createPassive(def: PassiveSkillDef, tank?: TankBody): PassiveAbilityHandler {
        const p = def.params;
        const burstWindowTicks = Math.ceil((p.burstWindowSec ?? 1.5) * SERVER_TPS);
        const burstLossRatio = p.burstLossRatio ?? 0.25;
        const lowHpThresholdRatio = p.lowHpThresholdRatio ?? 0.3;
        const invisibilitySec = p.invisibilitySec ?? 3.5;
        const cloakDurationTicks = Math.ceil(invisibilitySec * SERVER_TPS);
        const speedBonus = p.speedBonus ?? 0.35;
        const baseHealRatio = p.healRatio ?? 0.2;
        const healRatio =
            tank && tank.coreTemper >= 4
                ? Math.min(0.8, tank.temperVal(baseHealRatio, baseHealRatio * (0.3 / 0.2), 4))
                : baseHealRatio;
        const cooldownTicks = Math.max(1, Math.round((def.cooldownSec ?? 12) * SERVER_TPS));
        // 0.3s at 25 tps = 7.5 ticks -> ceil = 8 ticks (0.32s): still active at 0.28s, cancelled at 0.32s
        const fireCancelDelayTicks = Math.max(1, Math.ceil((p.fireCancelDelaySec ?? 0.3) * SERVER_TPS));

        interface LossSample {
            tick: number;
            amount: number;
        }
        const recentLosses: LossSample[] = [];
        let cloakActive = false;
        let cloakStartFireSeq = 0;
        let cloakEndTick = 0;
        let fireCancelAtTick = 0;
        let cooldownEndsTick = 0;

        const pruneLosses = (nowTick: number) => {
            let cut = 0;
            while (cut < recentLosses.length && nowTick - recentLosses[cut].tick > burstWindowTicks) {
                cut++;
            }
            if (cut > 0) recentLosses.splice(0, cut);
        };

        return {
            onSetup(view: PassiveControllerView) {
                recentLosses.length = 0;
                cloakActive = false;
                cloakStartFireSeq = 0;
                cloakEndTick = 0;
                fireCancelAtTick = 0;
                cooldownEndsTick = 0;
                view.setStatus(AbilityPassiveStatus.Ready);
                view.setTimer(0, 0);
            },
            onDamaged(view: PassiveControllerView, event) {
                if (event.amount <= 0) return;
                const tank = view.tank;
                const hpAfter = tank.healthData.values.health;
                const maxHp = tank.healthData.values.maxHealth;
                if (maxHp <= 0 || hpAfter <= 0.0001) return;

                recentLosses.push({ tick: event.tick, amount: event.amount });
                pruneLosses(event.tick);

                if (cloakActive || view.empSuppressed || event.tick < cooldownEndsTick) return;

                let burstLoss = 0;
                for (let i = 0; i < recentLosses.length; i++) {
                    burstLoss += recentLosses[i].amount;
                }

                const triggeredByBurst = burstLoss >= maxHp * burstLossRatio - 1e-6;
                const triggeredByLowHp = hpAfter < maxHp * lowHpThresholdRatio;
                if (!triggeredByBurst && !triggeredByLowHp) return;

                recentLosses.length = 0;
                cloakActive = true;
                cloakStartFireSeq = tank.weaponFireSeq;
                cloakEndTick = event.tick + cloakDurationTicks;
                fireCancelAtTick = 0;
                // Cooldown begins when Emergency Cloak ends (3.5s expiry or 0.3s fire cancel) per 04-cores.md
                cooldownEndsTick = 0;

                if (tank.coreTemper >= 4) {
                    tank.effects.cleanseDebuffs(event.tick, "movement");
                }
                if (healRatio > 0) {
                    healTank(tank, maxHp * healRatio);
                }
                tank.applyEffect("invisibility", { durationSec: invisibilitySec });
                tank.applyEffect("speed", {
                    durationSec: invisibilitySec,
                    amount: speedBonus,
                    sourceKey: TICK_CLOAK_SPEED_SOURCE,
                });

                view.setStatus(AbilityPassiveStatus.Active);
                view.setTimer(cloakDurationTicks, cloakDurationTicks);
                view.markTriggered();
                view.emitVisual({
                    kind: VisualEventKind.BlinkFlash,
                    x: tank.positionData.values.x,
                    y: tank.positionData.values.y,
                    radius: 130,
                    color: TICK_CLOAK_FLASH_COLOR,
                    durationMs: 360,
                });
            },
            onTick(view: PassiveControllerView) {
                const now = view.tick;
                pruneLosses(now);

                if (cloakActive) {
                    const tank = view.tank;
                    // Only weapon firing (NOT skill casts and NOT deployed pod lasers/rockets) starts the 0.3s cancel timer
                    if (fireCancelAtTick === 0 && tank.weaponFireSeq > cloakStartFireSeq) {
                        fireCancelAtTick = tank.lastWeaponFireTick + fireCancelDelayTicks;
                    }

                    const expired = now >= cloakEndTick;
                    const cancelledByFire = fireCancelAtTick > 0 && now >= fireCancelAtTick;
                    if (expired || cancelledByFire) {
                        cloakActive = false;
                        fireCancelAtTick = 0;
                        tank.effects.clearInvisibility(now);
                        tank.effects.removeSpeedBySourceKey(TICK_CLOAK_SPEED_SOURCE, now);

                        if (view.noCooldown) {
                            cooldownEndsTick = 0;
                            view.setStatus(AbilityPassiveStatus.Ready);
                            view.setTimer(0, 0);
                        } else {
                            cooldownEndsTick = now + cooldownTicks;
                            view.setStatus(AbilityPassiveStatus.Cooldown);
                            view.setTimer(cooldownTicks, cooldownTicks);
                        }
                    }
                    return;
                }

                if (cooldownEndsTick > 0 && (view.noCooldown || now >= cooldownEndsTick)) {
                    cooldownEndsTick = 0;
                    view.setStatus(AbilityPassiveStatus.Ready);
                    view.setTimer(0, 0);
                }
            },
            onResetCooldown(view: PassiveControllerView) {
                if (!cloakActive && cooldownEndsTick > 0) {
                    cooldownEndsTick = 0;
                    view.setStatus(AbilityPassiveStatus.Ready);
                    view.setTimer(0, 0);
                }
            },
            onCleanup(tank: TankBody) {
                recentLosses.length = 0;
                if (cloakActive) {
                    cloakActive = false;
                    tank.effects.clearInvisibility(tank.game.tick);
                    tank.effects.removeSpeedBySourceKey(TICK_CLOAK_SPEED_SOURCE, tank.game.tick);
                }
            },
        };
    },
};
