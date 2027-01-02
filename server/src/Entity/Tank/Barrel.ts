/*
    DiepCustom - custom tank game server that shares diep.io's WebSocket protocol
    Copyright (C) 2022 ABCxFF (github.com/ABCxFF)

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program. If not, see <https://www.gnu.org/licenses/>
*/

import * as util from "../../util";

import Bullet from "./Projectile/Bullet";
import Trap from "./Projectile/Trap";
import Drone from "./Projectile/Drone";
import Rocket from "./Projectile/Rocket";
import Skimmer from "./Projectile/Skimmer";
import Minion from "./Projectile/Minion";
import ObjectEntity from "../Object";
import { Entity } from "../../Native/Entity";
import TankBody, { BarrelBase } from "./TankBody";

import { Color, InputFlags, PositionFlags, PhysicsFlags, BarrelFlags, Stat, StyleFlags, Tank } from "../../Const/Enums";
import { BarrelGroup } from "../../Native/FieldGroups";
import { BarrelDefinition, TankDefinition } from "../../Const/TankDefinitions";
import { DevTank } from "../../Const/DevTankDefinitions";
import Flame from "./Projectile/Flame";
import MazeWall from "../Misc/MazeWall";
import CrocSkimmer from "./Projectile/CrocSkimmer";
import { BarrelAddon, BarrelAddonById, attachBarrelParts } from "./BarrelAddons";
import { Swarm } from "./Projectile/Swarm";
import NecromancerSquare from "./Projectile/NecromancerSquare";
import Ricochet from "./Projectile/Ricochet";
import Harpoon from "./Projectile/Harpoon";
import MortarShell from "./Projectile/MortarShell";
import Boomerang from "./Projectile/Boomerang";
import Snowball from "./Projectile/Snowball";
import GravityShell from "./Projectile/GravityShell";
import { Arc, Beam, Flames, LaserBeam, Lance } from "./Projectile/Ray";
import { Bolt, Net } from "./Projectile/PitShots";
import { PitCompanions } from "./Projectile/PitCompanions";
import { CapacitorBall, Pin, Rail, Ranged, StormShot, WireSlug } from "./Projectile/StormShots";
import { Intercept, Sonic, Wind } from "./Projectile/StormDefense";
import { IceDisc, SunderRound, Torpedo } from "./Projectile/FrozenShots";
import { DrillRound, FogCanister, FrozenGround, ProximityMine } from "./Projectile/FrozenGround";
import { FrostAnchor } from "./Projectile/IceAnchor";
import { CinderShot, CrucibleBall, RecastShot, SplitCore } from "./Projectile/ForgeShots";
import { Slab, SlagShot } from "./Projectile/ForgeGround";
import { BriarSeed, FulminBolt, RimeWheel, SunflareCore, TideLance, clearFulminCharge, fulminCharge, tickFulminCharge } from "./Projectile/SpiralShots";
import { AcidShell, BroodEgg, LeafBlade, PheromoneDart, activeBroodAntCount, activePheromoneCount } from "./Projectile/AnthillShots";
import { BandageShot, HourglassShot, ScarabShot, SundialShot } from "./Projectile/PyramidShots";
import { BriarNeedleShot, FrostShardShot, GaleReaverShot, HydroJetShot, PyroCoreShot, QuakeRoundShot, VoltPulseShot } from "./Projectile/CaseShots";
import { crossesShortcut, wallsBetween } from "../../Physics/SolidWalls";
import type LivingEntity from "../Live";
import type { ActiveTether } from "../../coretank/abilities/types";
import type { Origin } from "../../coretank/program/types";
import type { ProgramRunner } from "../../coretank/program/runner";
import type { ShotPace } from "../../coretank/program/flying";
import type { Recaster } from "./Recaster";
import { modelFactor, SERVER_TPS, TetherKind, type TetherKindValue } from "../../../../shared/src";

/** Shared projectile constructor dispatch used by both mounted Barrels and programmable-barrel emitters. */
export function launchProjectile(
    barrel: Barrel,
    tank: BarrelBase,
    tankDefinition: TankDefinition | null,
    angle: number,
    emitterTank: TankBody | null,
    landing: { x: number; y: number } | null,
    prey: ObjectEntity | null,
    slabLanding: { x: number; y: number; angle: number } | null,
    onProjectile: (projectile: ObjectEntity) => void,
    origin?: Origin,
    single = false,
): void {
    let projectile: ObjectEntity | null = null;

    switch (barrel.definition.bullet.type) {
        case "tide":
            projectile = new TideLance(barrel, tank, tankDefinition, angle, origin);
            break;
        case "briar":
            projectile = new BriarSeed(barrel, tank, tankDefinition, angle, origin);
            break;
        case "fulmin":
            projectile = new FulminBolt(barrel, tank, tankDefinition, angle, origin);
            break;
        case "rime":
            projectile = new RimeWheel(barrel, tank, tankDefinition, angle, origin);
            break;
        case "flare":
            projectile = new SunflareCore(barrel, tank, tankDefinition, angle, origin);
            break;
        case "acid":
            projectile = new AcidShell(barrel, tank, tankDefinition, angle, landing!, origin);
            break;
        case "leaf":
            projectile = new LeafBlade(barrel, tank, tankDefinition, angle, origin);
            break;
        case "pheromone":
            projectile = new PheromoneDart(barrel, tank, tankDefinition, angle, origin);
            break;
        case "brood":
            projectile = new BroodEgg(barrel, tank, tankDefinition, angle, origin);
            break;
        case "sundial":
            projectile = new SundialShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "bandage":
            projectile = new BandageShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "scarab":
            projectile = new ScarabShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "hourglass":
            projectile = new HourglassShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "split":
            projectile = new SplitCore(barrel, tank, tankDefinition, angle, origin);
            break;
        case "crucible":
            projectile = new CrucibleBall(barrel, tank, tankDefinition, angle, origin);
            break;
        case "cinder":
            projectile = new CinderShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "recast":
            projectile = new RecastShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "slab":
            projectile = new Slab(barrel, tank, tankDefinition, angle, slabLanding!, origin);
            break;
        case "slag":
            projectile = new SlagShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "heat":
            projectile = new Ranged(barrel, tank, tankDefinition, angle, origin);
            break;
        case "torpedo":
            projectile = new Torpedo(barrel, tank, tankDefinition, angle, origin);
            break;
        case "disc":
            projectile = new IceDisc(barrel, tank, tankDefinition, angle, origin);
            break;
        case "breaker":
            projectile = new SunderRound(barrel, tank, tankDefinition, angle, origin);
            break;
        case "drill":
            projectile = new DrillRound(barrel, tank, tankDefinition, angle, origin);
            break;
        case "mine":
            projectile = new ProximityMine(barrel, tank, tankDefinition, angle, origin);
            break;
        case "fog":
            projectile = new FogCanister(barrel, tank, tankDefinition, angle, landing!, origin);
            break;
        case "anchor":
            projectile = new FrostAnchor(barrel, tank, tankDefinition, angle, origin);
            break;
        case "sonic":
            projectile = new Sonic(barrel, tank, tankDefinition, angle, origin);
            break;
        case "wind":
            projectile = new Wind(barrel, tank, tankDefinition, angle, origin);
            break;
        case "intercept":
            projectile = new Intercept(barrel, tank, tankDefinition, angle, origin);
            break;
        case "rail":
            projectile = new Rail(barrel, tank, tankDefinition, angle, origin);
            break;
        case "pin":
            projectile = new Pin(barrel, tank, tankDefinition, angle, origin);
            break;
        case "capacitor":
            projectile = new CapacitorBall(barrel, tank, tankDefinition, angle, origin);
            break;
        case "wire": {
            const left = new WireSlug(barrel, tank, tankDefinition, angle, origin);
            if (single) {
                projectile = left;
                break;
            }
            const right = new WireSlug(barrel, tank, tankDefinition, angle, origin);
            left.pair(right);
            onProjectile(left);
            projectile = right;
            break;
        }
        case "lance":
            projectile = new Lance(barrel, tank, tankDefinition, angle, origin);
            break;
        case "net":
            projectile = new Net(barrel, tank, tankDefinition, angle, origin);
            break;
        case "bolt":
            projectile = new Bolt(barrel, tank, tankDefinition, angle, origin);
            break;
        case "skimmer":
            projectile = new Skimmer(barrel, tank, tankDefinition, angle, tank.inputs.attemptingRepel() ? -Skimmer.BASE_ROTATION : Skimmer.BASE_ROTATION);
            break;
        case "rocket":
            projectile = new Rocket(barrel, tank, tankDefinition, angle, origin);
            break;
        case "bullet": {
            projectile = new Bullet(barrel, tank, tankDefinition, angle, origin);

            if (tankDefinition && (tankDefinition.id === Tank.ArenaCloser || tankDefinition.id === DevTank.Squirrel)) projectile.positionData.flags |= PositionFlags.canMoveThroughWalls;
            break;
        }
        case "ricochet":
            projectile = new Ricochet(barrel, tank, tankDefinition, angle, origin);
            break;
        case "harpoon":
            projectile = new Harpoon(barrel, tank, tankDefinition, angle, origin);
            break;
        case "mortar":
            projectile = new MortarShell(barrel, tank, tankDefinition, angle, landing!, origin);
            break;
        case "boomerang":
            projectile = new Boomerang(barrel, tank, tankDefinition, angle, origin);
            break;
        case "snowball":
            projectile = new Snowball(barrel, tank, tankDefinition, angle, origin);
            break;
        case "gravity":
            projectile = new GravityShell(barrel, tank, tankDefinition, angle, origin);
            break;
        case "arc":
            projectile = new Arc(barrel, tank, tankDefinition, angle, prey!, origin);
            break;
        case "beam":
            projectile = new Beam(barrel, tank, tankDefinition, angle, prey!, origin);
            break;
        case "laser":
            projectile = new LaserBeam(barrel, tank, tankDefinition, angle, origin);
            break;
        case "flames":
            projectile = new Flames(barrel, tank, tankDefinition, angle, origin);
            break;
        case "trap":
            projectile = new Trap(barrel, tank, tankDefinition, angle, origin);
            break;
        case "drone":
            projectile = new Drone(barrel, tank, tankDefinition, angle, origin);
            break;
        case "necrodrone":
            projectile = new NecromancerSquare(barrel, tank, tankDefinition, angle);
            break;
        case "swarm":
            projectile = new Swarm(barrel, tank, tankDefinition, angle);
            break;
        case "minion":
            projectile = new Minion(barrel, tank, tankDefinition, angle, origin);
            break;
        case "flame":
            projectile = new Flame(barrel, tank, tankDefinition, angle);
            break;
        case "wall": {
            const w = projectile = new MazeWall(barrel.game.arena, Math.round(tank.inputs.mouse.x / 50) * 50, Math.round(tank.inputs.mouse.y / 50) * 50, 250, 250);
            setTimeout(() => {
                w.delete();
            }, 60 * 1000);
            break;
        }
        case "croc":
            projectile = new CrocSkimmer(barrel, tank, tankDefinition, angle);
            break;
        case "frostshard":
            projectile = new FrostShardShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "voltpulse":
            projectile = new VoltPulseShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "pyrocore":
            projectile = new PyroCoreShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "hydrojet":
            projectile = new HydroJetShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "quakeround":
            projectile = new QuakeRoundShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "briarneedle":
            projectile = new BriarNeedleShot(barrel, tank, tankDefinition, angle, origin);
            break;
        case "galereaver":
            projectile = new GaleReaverShot(barrel, tank, tankDefinition, angle, origin);
            break;
        default:
            util.log("Ignoring attempt to spawn projectile of type " + barrel.definition.bullet.type);
            break;
    }

    if (projectile) onProjectile(projectile);
    void emitterTank;
}

/** Shared post-construct release flow for both mounted Barrels and programmable-barrel emitters. */
export function releaseProjectile(
    barrel: Barrel,
    tank: BarrelBase,
    projectile: ObjectEntity,
    emitterTank: TankBody | null,
    fromPayload = false,
    onBeforeAim?: (bullet: Bullet) => void,
): boolean {
    const talents = emitterTank?.talents;
    if (projectile instanceof Bullet && projectile.weaponIndex >= 0) {
        if (talents) projectile.applyTalents(talents, projectile instanceof Trap ? modelFactor(emitterTank!.model, "trapLife") : 1);
        else if (tank instanceof Bullet && tank.talents) projectile.applyTalents(tank.talents);
    }
    if (emitterTank && projectile instanceof Bullet) {
        emitterTank.spiral?.onProjectileLaunched?.(barrel, projectile, barrel.game.tick);
    }
    // Do not let a blocked instant shot deal damage or fire copies before its own muzzle checks.
    if (onBeforeAim && (projectile instanceof Lance || projectile instanceof LaserBeam || projectile instanceof Flames) && projectile.isBlocked) {
        projectile.destroy(false);
        return false;
    }
    const synchronous = projectile instanceof Lance || projectile instanceof Sonic;
    if (projectile instanceof Bullet && onBeforeAim && !synchronous) {
        onBeforeAim(projectile);
        if (!projectile.hash) return false;
    }
    if (projectile instanceof SplitCore || projectile instanceof TideLance || projectile instanceof RimeWheel || projectile instanceof BroodEgg || projectile instanceof SundialShot) projectile.aim();
    if (!fromPayload && projectile instanceof Bullet && projectile.program?.passesWalls) {
        const from = barrel.rootParent.positionData.values, to = projectile.positionData.values;
        if (crossesShortcut(barrel.game, from.x, from.y, to.x, to.y)) {
            projectile.program.suppress();
            projectile.destroy(false);
            return false;
        }
    } else if (!fromPayload && (projectile instanceof Bolt || projectile instanceof Net || projectile instanceof StormShot && !(projectile instanceof FogCanister) && !(projectile instanceof Slab) && !(projectile instanceof AcidShell))) {
        const from = barrel.rootParent.positionData.values, to = projectile.positionData.values;
        if (wallsBetween(barrel.game, from.x, from.y, to.x, to.y)) {
            if (projectile instanceof Bullet) projectile.program?.suppress();
            projectile.destroy(false);
            return false;
        }
    }
    if (!fromPayload && barrel.game.arena.domeGrid) {
        const from = tank.rootParent.positionData.values, to = projectile.positionData.values;
        if (!projectile.hash) return false;
        if (barrel.game.arena.domeGrid.freeWay(from.x, from.y, to.x, to.y, projectile.isPhysical ? projectile.physicsData.values.size : 0) < 1) {
            if (projectile instanceof Bullet) projectile.program?.suppress();
            projectile.destroy(false);
            return false;
        }
    }
    if (synchronous && onBeforeAim) {
        onBeforeAim(projectile);
        if (!projectile.hash) return false;
    }
    if (barrel.definition.bullet.sides) projectile.physicsData.values.sides = barrel.definition.bullet.sides;
    if (barrel.definition.bullet.color) projectile.styleData.values.color = barrel.definition.bullet.color;
    if (emitterTank && projectile instanceof Bullet && projectile.weaponIndex >= 0 && projectile.meterShotId > 0) {
        barrel.game.arena?.onWeaponProjectileFired?.(emitterTank, projectile.weaponIndex, projectile.meterShotId);
    }
    if (projectile instanceof Lance) projectile.tick();
    if (projectile instanceof Sonic || projectile instanceof Wind || projectile instanceof FrozenGround || projectile instanceof Slab) projectile.open();
    return projectile.hash !== 0;
}

/**
 * Class that determines when barrels can shoot, and when they can't.
 */
export class ShootCycle {
    /** The barrel this cycle is keeping track of. */
    public barrelEntity: Barrel;
    /** The current position in the cycle. */
    public pos: number;
    /** The last known reload time of the barrel. */
    public reloadTime: number;

    public constructor(barrel: Barrel) {
        this.barrelEntity = barrel;
        this.barrelEntity.barrelData.reloadTime = this.barrelEntity.tank.reloadTime * this.barrelEntity.definition.reload;
        this.reloadTime = this.pos = barrel.barrelData.values.reloadTime;
    }

    public tick() {
        const reloadTime = this.barrelEntity.currentReloadTime();
        const rawAlwaysShoot =
            this.barrelEntity.definition.forceFire ||
            this.barrelEntity.definition.bullet.type === "drone" ||
            this.barrelEntity.definition.bullet.type === "minion";
        // Self-firing emitters (drone bays, auto drone bays, factories, forceFire) hold fire during
        // spawn protection so automatic fire never prematurely cancels spawn protection (docs/plan/02-combat.md).
        const alwaysShoot = rawAlwaysShoot && !this.barrelEntity.isAutoFireHeldForSpawnProtection();

        if (this.pos >= reloadTime) {
            // When its not shooting dont shoot, unless its a drone
            if (!this.barrelEntity.attemptingShot && !alwaysShoot) {
                this.pos = reloadTime;
                return;
            }
            // When it runs out of drones, dont shoot
            if (typeof this.barrelEntity.definition.droneCount === "number" && this.barrelEntity.droneCount >= this.barrelEntity.definition.droneCount) {
                this.pos = reloadTime;
                return;
            }
        }

        if (this.pos >= reloadTime * (1 + this.barrelEntity.definition.delay)) {
            // Without a shot that flies it waits for somebody within its reach, or a legal slab spot
            if (this.barrelEntity.seek && !this.barrelEntity.seek() ||
                this.barrelEntity.definition.bullet.slab && !Slab.target(this.barrelEntity, this.barrelEntity.tank)) {
                this.pos = reloadTime * (1 + this.barrelEntity.definition.delay);
                return;
            }
            this.barrelEntity.barrelData.reloadTime = reloadTime;
            this.barrelEntity.shoot();
            // Carry the fractional overshoot into the next cycle so the average fire rate is exactly
            // 1 / reloadTime; resetting to `reloadTime * delay` rounded every period up to whole ticks.
            this.pos -= reloadTime;
        }

        this.pos += 1;
    }
}

/**
 * The barrel class containing all barrel related data.
 * - Converts barrel definitions to diep objects
 * - Will contain shooting logic (or interact with it)
 */
export default class Barrel extends ObjectEntity {
    /** The raw data defining the barrel. */
    public definition: BarrelDefinition;
    /** The owner / tank / parent of the barrel.  */
    public tank: BarrelBase;
    /** The cycle at which the barrel can shoot. */
    public shootCycle: ShootCycle;
    /** Whether or not the barrel is cycling the shoot cycle. */
    public attemptingShot = false;
    /** Bullet base accel. Used for AI and bullet speed determination. */
    public bulletAccel = 20;
    /** Number of drones that this barrel shot that are still alive, or of boomerangs on their way. */
    public droneCount = 0;

    /** The barrel's addons */
    public addons: BarrelAddon[] = [];
    /** Whom it would hit now, for a weapon that strikes without a shot. */
    public seek: (() => ObjectEntity | null) | null = null;
    /** The beam that it holds on somebody, from one moment of fire to the next. */
    private beam: { readonly line: ActiveTether; until: number } | null = null;
    /** When a Laser that charges goes off, or 0. */
    private discharge = 0;
    public draw = 0;
    private released = false;
    private companions?: PitCompanions;
    /** Optional per-emitter identity and Recaster hook (unused on ordinary mounted barrels). */
    public readonly emitterKey?: object;
    public readonly programPace?: ShotPace;
    public recaster?: Recaster;
    /** Program clock & caster when this barrel is an "etched" programmable barrel (null otherwise). */
    public program: ProgramRunner | null = null;

    /** What shows that a shot is loaded. */
    private readonly loaded: ObjectEntity[];
    /** The same for a barrel with a picture of its own. */
    private readonly showsShot: boolean;

    /** Always existant barrel field group, present on all barrels. */
    public barrelData: BarrelGroup = new BarrelGroup(this);

    // Bit zero toggles recoil independently of the charge lights.
    public get charge() { return this.barrelData.values.flags >>> 1; }
    public set charge(cells: number) { this.barrelData.flags = (this.barrelData.values.flags & BarrelFlags.hasShot) | cells << 1; }

    public constructor(owner: BarrelBase, barrelDefinition: BarrelDefinition) {
        super(owner.game);

        this.tank = owner;
        this.definition = barrelDefinition;

        // Begin Loading Definition
        this.styleData.values.color = this.definition.color ?? Color.Barrel;
        this.physicsData.values.sides = 2;
        if (barrelDefinition.isTrapezoid) this.physicsData.values.flags |= PhysicsFlags.isTrapezoid;

        this.setParent(owner);
        this.relationsData.values.owner = owner;
        this.relationsData.values.team = owner.relationsData.values.team;

        const scaleFactor = this.tank.scaleFactor;
        const size = this.physicsData.values.size = this.definition.size * scaleFactor;

        this.physicsData.values.width = this.definition.width * scaleFactor;
        this.positionData.values.angle = this.definition.angle + (this.definition.trapezoidDirection);
        this.positionData.values.x = Math.cos(this.definition.angle) * (size / 2 + ((this.definition.distance ?? 0) * scaleFactor)) - Math.sin(this.definition.angle) * this.definition.offset * scaleFactor;
        this.positionData.values.y = Math.sin(this.definition.angle) * (size / 2 + ((this.definition.distance ?? 0) * scaleFactor)) + Math.cos(this.definition.angle) * this.definition.offset * scaleFactor;

        // addons are below barrel, use StyleFlags.aboveParent to go above parent
        if (barrelDefinition.addon) {
            const AddonConstructor = BarrelAddonById[barrelDefinition.addon];
            if (AddonConstructor) this.addons.push(new AddonConstructor(this));
        }

        this.loaded = attachBarrelParts(this, barrelDefinition, scaleFactor);
        this.showsShot = !!barrelDefinition.look && (!!barrelDefinition.parts?.some(part => part.shot) ||
            Boolean(barrelDefinition.bullet.tide || barrelDefinition.bullet.briar || barrelDefinition.bullet.rime ||
                barrelDefinition.bullet.acid || barrelDefinition.bullet.leaf || barrelDefinition.bullet.pheromone || barrelDefinition.bullet.brood ||
                barrelDefinition.bullet.sundial || barrelDefinition.bullet.bandage || barrelDefinition.bullet.scarab));

        this.barrelData.values.trapezoidDirection = barrelDefinition.trapezoidDirection;
        this.shootCycle = new ShootCycle(this);

        this.calculateStatData();
    }

    /**
     * Walk the parent chain from `this.tank` to find the hosting TankBody for emitters mounted
     * directly on a tank (main/secondary barrels, thrusters, drone/factory spawners) or nested
     * inside a tank-mounted attachment (e.g. AutoTurret).
     *
     * Returns `null` for detached entities such as spawned Factory Minions, Rockets, and Skimmers
     * (whose `relationsData.parent` is null), so their autonomous fire does NOT count as tank firing.
     */
    private resolveEmitterTank(): TankBody | null {
        let current: Entity | null = this.tank;
        while (ObjectEntity.isObject(current)) {
            if (TankBody.isTank(current)) return current;
            current = current.relationsData.values.parent;
        }
        return null;
    }

    /** Shoots a bullet from the barrel. */
    public shoot() {
        const emitterTank = this.resolveEmitterTank();
        if (emitterTank?.effects.phasedOut(this.game.tick)) return;
        if (emitterTank?.effects.summary.isPacified && !this.canRepairInside(emitterTank)) return;
        if (emitterTank && emitterTank.weaponReady[this.definition.weaponIndex ?? -1] > this.game.tick) return;
        if (this.definition.bullet.heat && (!emitterTank?.effects.summary.canTriggerPassives || emitterTank.overheaters[this.definition.weaponIndex!]?.locked)) return;
        if (this.definition.bullet.crucible && (this.draw < Math.ceil(this.definition.bullet.crucible.minSec * SERVER_TPS) ||
            !emitterTank?.effects.summary.canTriggerPassives || emitterTank.isPhased())) return;
        const thrown = this.definition.bullet.lob || this.definition.bullet.fog || this.definition.bullet.acid;
        const landing = this.definition.bullet.acid ? AcidShell.target(this, this.tank)
            : thrown ? MortarShell.target(this, this.tank) : null;
        if (thrown && !landing) return;
        const slabLanding = this.definition.bullet.slab ? Slab.target(this, this.tank) : null;
        if (this.definition.bullet.slab && (!slabLanding || !emitterTank?.effects.summary.canTriggerPassives)) return;
        if (this.definition.bullet.laser && !this.isCharged(emitterTank)) return;
        const prey = this.seek?.() ?? null;
        if (this.seek && !prey) return;
        if (emitterTank?.effects.summary.isPacified && prey?.relationsData.values.team !== emitterTank.relationsData.values.team) return;
        if (this.definition.bullet.capacitor) {
            if (!emitterTank?.capacitors?.consume(this.definition.weaponIndex!)) return;
            this.charge = 0;
        }
        this.barrelData.flags ^= BarrelFlags.hasShot;
        if (emitterTank) {
            emitterTank.onWeaponFired();
        }

        const talents = emitterTank?.talents;
        emitterTank?.talentShot();
        const scatterAngle = (Math.PI / 180) * this.definition.bullet.scatterRate * (Math.random() - .5) * 10;
        const angle = this.definition.angle + scatterAngle + this.tank.getWorldAngle();

        const rawRecoil = (1 + (talents?.brace?.recoil ?? 0) / 100)
            * (1 - (talents?.gimbal?.recoil ?? 0) / 100)
            * modelFactor(emitterTank?.model ?? null, "recoil")
            * (emitterTank?.getRecoilScale() ?? 1);
        const recoil = this.definition.isThruster ? Math.max(1, rawRecoil) : rawRecoil;
        const kick = this.definition.recoil * 2 * recoil;
        if (!this.definition.bullet.rail) this.rootParent.addVelocity(angle + Math.PI, kick);

        let tankDefinition: TankDefinition | null = null;

        if (TankBody.isTank(this.rootParent)) tankDefinition = this.rootParent.definition;

        const { count, spreadDeg } = this.definition.volley ?? { count: 1, spreadDeg: 0 }, step = spreadDeg * Math.PI / 180 / Math.max(1, count - 1);
        for (let i = 0; i < count; i++) {
            const aside = count > 1 ? (i - (count - 1) / 2 + (Math.random() - .5) * .5) * step : 0;
            this.launch(angle + aside, tankDefinition, emitterTank, landing, prey, slabLanding);
        }
        if (this.definition.bullet.rail) this.rootParent.addVelocity(angle + Math.PI, kick);
    }

    private launch(
        angle: number,
        tankDefinition: TankDefinition | null,
        emitterTank: TankBody | null,
        landing: { x: number; y: number } | null,
        prey: ObjectEntity | null,
        slabLanding: { x: number; y: number; angle: number } | null,
    ) {
        launchProjectile(this, this.tank, tankDefinition, angle, emitterTank, landing, prey, slabLanding, (projectile) => {
            this.release(projectile, emitterTank);
        });
    }

    private release(projectile: ObjectEntity, emitterTank: TankBody | null) {
        releaseProjectile(this, this.tank, projectile, emitterTank);
    }
    
    /** Whether the time of a Laser has come. Until then its trigger only makes it charge, which slows its tank and shows everybody its line. */
    private isCharged(tank: TankBody | null) {
        const { tick } = this.game, { charge, slow, reach } = this.definition.bullet.laser!;
        if (this.discharge) {
            if (tick < this.discharge) return false;
            this.uncharge();
            return true;
        }
        this.discharge = tick + charge;
        // The client gets the colour from the team; send this barrel's reach to observers.
        this.holdBeam(this.rootParent as LivingEntity, TetherKind.LaserCharge, reach);
        tank?.onWeaponFired();
        tank?.applyEffect("slow", { amount: slow, durationSec: charge / 25, sourceKey: "laser" });
        return false;
    }

    private uncharge() {
        this.discharge = 0;
        this.dropBeam();
    }

    /** Shows a beam to somebody until the next moment of fire is overdue. */
    public holdBeam(target: LivingEntity, kind: TetherKindValue, color: number) {
        if (this.beam && (this.beam.line.target !== target || this.beam.line.kind !== kind)) this.dropBeam();
        // Clients find this barrel by its key and draw the beam from its muzzle
        if (!this.beam) {
            const line = this.game.addTether(this as unknown as LivingEntity, target, kind, color);
            if (kind === TetherKind.Repair) line.onTargetTravel = () => this.dropBeam();
            this.beam = { line, until: 0 };
        }
        this.beam.until = this.game.tick + Math.ceil(this.currentReloadTime()) + 2;
    }

    private dropBeam() {
        if (this.beam) this.game.dropTether(this.beam.line);
        this.beam = null;
    }

    public interrupt() {
        if (this.program !== null) {
            this.program.interrupt();
            this.dropBeam();
            return;
        }
        this.draw = 0;
        if (this.definition.bullet.crucible) this.resetCrucible();
        if (this.definition.bullet.recast && TankBody.isTank(this.tank.rootParent)) {
            this.tank.rootParent.recasters[this.definition.weaponIndex!]?.interrupt();
        }
        if (this.definition.bullet.fulmin) clearFulminCharge(this);
        this.uncharge();
        this.companions?.clear();
    }

    public override delete() {
        if (this.program !== null) {
            this.program.destroy();
            this.dropBeam();
        }
        this.interrupt();
        super.delete();
    }

    private drawBolt(ready: boolean) {
        const cycle = this.shootCycle, startAt = cycle.reloadTime * (1 + this.definition.delay);
        if (ready && cycle.pos < cycle.reloadTime) { cycle.pos++; return; }
        if (ready && this.attemptingShot) {
            if (!this.draw && cycle.pos < startAt) { cycle.pos++; return; }
            const { ticks } = this.definition.bullet.draw!;
            this.draw = Math.min(ticks, this.draw + 1);
            if (this.draw < ticks || !(this.tank.inputs.flags & InputFlags.autoFire)) {
                this.holdBeam(this.rootParent as LivingEntity, TetherKind.Draw, this.draw);
                return;
            }
        } else if (!this.draw && cycle.pos > cycle.reloadTime) {
            cycle.pos = cycle.reloadTime;
        }
        if (ready && this.draw >= 4) {
            this.shoot();
            cycle.pos = this.attemptingShot && (this.tank.inputs.flags & InputFlags.autoFire) ? startAt - cycle.reloadTime : 0;
        }
        this.draw = 0;
        this.dropBeam();
    }

    public resetCrucible() {
        this.draw = this.charge = 0;
        this.released = false;
    }

    private drawCrucible(ready: boolean) {
        const cycle = this.shootCycle, startAt = cycle.reloadTime * (1 + this.definition.delay);
        if (cycle.pos < cycle.reloadTime) { cycle.pos++; return; }
        if (!ready) return this.resetCrucible();
        if (!this.attemptingShot) {
            if (!this.draw) { cycle.pos = cycle.reloadTime; return; }
            this.released = true;
        } else if (!this.draw && cycle.pos < startAt) {
            cycle.pos++;
            return;
        }
        const { minSec, chargeSec } = this.definition.bullet.crucible!;
        const minTicks = Math.ceil(minSec * SERVER_TPS), fullTicks = Math.ceil(chargeSec * SERVER_TPS);
        const until = this.released ? minTicks : fullTicks;
        if (this.draw < until) this.draw++;
        if (this.draw < until) {
            this.charge = Math.round(100 * this.draw / fullTicks);
            return;
        }
        this.shoot();
        cycle.pos -= cycle.reloadTime;
        this.resetCrucible();
    }

    public currentReloadTime(): number {
        const root = this.tank.rootParent;
        const index = this.definition.weaponIndex ?? -1;
        const rate = TankBody.isTank(root) ? root.reloadRate(index) * (root.overheaters[index]?.rate ?? this.definition.bullet.heat?.start ?? 1) : 1;
        return this.tank.reloadTime * this.definition.reload / rate;
    }

    public calculateStatData() {
        const reloadTime = this.currentReloadTime();

        if (reloadTime !== this.shootCycle.reloadTime) {
            this.shootCycle.pos *= reloadTime / this.shootCycle.reloadTime;
            this.shootCycle.reloadTime = this.barrelData.reloadTime = reloadTime;
        }
        
        const root = this.tank.rootParent;
        const speedScale = TankBody.isTank(root) ? root.getBulletSpeedScale() : 1;
        this.bulletAccel = (20 + (this.tank.cameraEntity.cameraData?.values.statLevels.values[Stat.BulletSpeed] || 0) * 3)
            * this.definition.bullet.speed
            * speedScale;
    }

    /**
     * True when the hosting TankBody is currently spawn-protected and the player is NOT manually
     * pressing fire. Self-firing weapons (auto-turrets, drone bays, auto-drone bays, factories)
     * hold fire under this condition so automatic fire never ends spawn protection (docs/plan/02-combat.md).
     */
    public isAutoFireHeldForSpawnProtection(): boolean {
        const root = this.tank.rootParent;
        return TankBody.isTank(root) && root.isSpawnProtected() && !root.inputs.attemptingShot();
    }

    private canRepairInside(tank: TankBody) {
        const { x, y } = tank.positionData.values;
        return !!this.definition.bullet.beam && tank.weaponsEnabled && !tank.polymorphed && !tank.effects.summary.isLevitating &&
            !tank.effects.phasedOut(this.game.tick) && this.game.arena.domeGrid?.at(x,y)?.kind === 'gate';
    }

    public tick(tick: number) {
        this.relationsData.values.team = this.tank.relationsData.values.team;

        if (this.program !== null) {
            this.program.tick(tick);
            if (this.beam && (tick >= this.beam.until || !this.tank.rootParent.hash || this.tank.rootParent.deletionAnimation)) {
                this.dropBeam();
            }
            super.tick(tick);
            return;
        }
        if (this.definition.isEtched) {
            super.tick(tick);
            return;
        }

        const root = this.tank.rootParent;
        const canFire = TankBody.isTank(root) ? (root.canFireWeapons() || this.canRepairInside(root)) && !(root.weaponReady[this.definition.weaponIndex ?? -1] > tick) :
            !(root instanceof Drone && root.resting);
        const holdMountedAutoFire = this.tank !== root && this.isAutoFireHeldForSpawnProtection();
        const ready = !root.deletionAnimation && canFire, type = this.definition.bullet.type;
        const cells = this.definition.bullet.capacitor?.cells;
        if (cells && TankBody.isTank(root)) this.charge = root.capacitors?.charge(this.definition.weaponIndex!) ?? 0;
        const stopped = (type === "wind" || type === "pin" || type === "intercept" || type === "drill" || type === "mine" || type === "fog" || type === "anchor" || type === "heat" || type === "slab") &&
            TankBody.isTank(root) && !root.effects.summary.canTriggerPassives;
        this.attemptingShot = ready && !stopped && !holdMountedAutoFire && (!cells || this.charge >= cells) && this.tank.inputs.attemptingShot();
        if (type === "heat" && TankBody.isTank(root)) {
            const heat = root.overheaters[this.definition.weaponIndex!];
            const pastDelay = this.shootCycle.pos >= this.shootCycle.reloadTime * (1 + this.definition.delay) || (heat?.meter ?? 0) > 0;
            heat?.tick(tick, this.attemptingShot && pastDelay);
            this.charge = heat?.meter ?? 0;
            if (!heat || heat.locked) this.attemptingShot = false;
        }
        if (type === "fulmin" && TankBody.isTank(root)) {
            tickFulminCharge(this, tick, root.effects.summary.canTriggerPassives);
            this.charge = fulminCharge(this);
        } else if (type === "pheromone" && TankBody.isTank(root)) {
            this.charge = activePheromoneCount(root, tick);
        } else if (type === "brood" && TankBody.isTank(root)) {
            this.charge = activeBroodAntCount(root);
        } else if ((type === "flare" || type === "tide" || type === "acid" || type === "sundial" || type === "hourglass") && TankBody.isTank(root)) {
            this.charge = Math.round(Math.min(1, this.shootCycle.pos / Math.max(1, this.shootCycle.reloadTime)) * 100);
        }
        if (TankBody.isTank(root) && (root.talents || root.spiral)) this.calculateStatData();
        if (type === "bolt") this.drawBolt(ready);
        else if (type === "crucible" && TankBody.isTank(root)) this.drawCrucible(ready && root.effects.summary.canTriggerPassives && !root.isPhased());
        else if ((type === "blade" || type === "beast") && TankBody.isTank(root)) {
            this.companions ??= new PitCompanions(this, root, type);
            this.companions.tick(tick, ready && !this.isAutoFireHeldForSpawnProtection());
        } else if (ready) this.shootCycle.tick();
        if (this.discharge && (!canFire || root.deletionAnimation)) this.uncharge();
        else if (this.discharge && tick >= this.discharge) this.shoot();
        if (this.beam && (tick >= this.beam.until || !canFire || this.definition.bullet.beam && TankBody.isTank(root) && root.effects.jammed &&
            (this.beam.line.kind===TetherKind.Repair || !root.inputs.attemptingShot()) ||
            this.game.arena.domeGrid?.between(root.positionData.values, this.beam.line.target.positionData.values))) this.dropBeam();
        if ((this.loaded.length || this.showsShot) && (!TankBody.isTank(root) || root.weaponsEnabled)) {
            const isOut = (this.definition.bullet.returns !== undefined || this.definition.bullet.rime !== undefined) && this.droneCount > 0;
            const ready = !isOut && this.shootCycle.pos >= this.shootCycle.reloadTime * .6;
            if (this.showsShot) {
                if (ready) this.styleData.flags &= ~StyleFlags.isUnloaded;
                else this.styleData.flags |= StyleFlags.isUnloaded;
            }
            for (const part of this.loaded) {
                if (type === "bolt") part.positionData.x = this.physicsData.size / 2 + (.2 - .5 * this.draw / this.definition.bullet.draw!.ticks) * this.physicsData.width;
                if (ready) part.styleData.flags |= StyleFlags.isVisible;
                else part.styleData.flags &= ~StyleFlags.isVisible;
            }
        }

        super.tick(tick);
    }
}
