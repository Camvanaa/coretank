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
import { wallsBetween } from "../../Physics/SolidWalls";
import type LivingEntity from "../Live";
import type { ActiveTether } from "../../coretank/abilities/types";
import { modelFactor, SERVER_TPS, TetherKind, type TetherKindValue } from "../../../../shared/src";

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
        let projectile: ObjectEntity | null = null;

        switch (this.definition.bullet.type) {
            case "tide":
                projectile = new TideLance(this, this.tank, tankDefinition, angle);
                break;
            case "briar":
                projectile = new BriarSeed(this, this.tank, tankDefinition, angle);
                break;
            case "fulmin":
                projectile = new FulminBolt(this, this.tank, tankDefinition, angle);
                break;
            case "rime":
                projectile = new RimeWheel(this, this.tank, tankDefinition, angle);
                break;
            case "flare":
                projectile = new SunflareCore(this, this.tank, tankDefinition, angle);
                break;
            case "acid":
                projectile = new AcidShell(this, this.tank, tankDefinition, angle, landing!);
                break;
            case "leaf":
                projectile = new LeafBlade(this, this.tank, tankDefinition, angle);
                break;
            case "pheromone":
                projectile = new PheromoneDart(this, this.tank, tankDefinition, angle);
                break;
            case "brood":
                projectile = new BroodEgg(this, this.tank, tankDefinition, angle);
                break;
            case "sundial":
                projectile = new SundialShot(this, this.tank, tankDefinition, angle);
                break;
            case "bandage":
                projectile = new BandageShot(this, this.tank, tankDefinition, angle);
                break;
            case "scarab":
                projectile = new ScarabShot(this, this.tank, tankDefinition, angle);
                break;
            case "hourglass":
                projectile = new HourglassShot(this, this.tank, tankDefinition, angle);
                break;
            case "split":
                projectile = new SplitCore(this, this.tank, tankDefinition, angle);
                break;
            case "crucible":
                projectile = new CrucibleBall(this, this.tank, tankDefinition, angle);
                break;
            case "cinder":
                projectile = new CinderShot(this, this.tank, tankDefinition, angle);
                break;
            case "recast":
                projectile = new RecastShot(this, this.tank, tankDefinition, angle);
                break;
            case "slab":
                projectile = new Slab(this, this.tank, tankDefinition, angle, slabLanding!);
                break;
            case "slag":
                projectile = new SlagShot(this, this.tank, tankDefinition, angle);
                break;
            case "heat":
                projectile = new Ranged(this, this.tank, tankDefinition, angle);
                break;
            case "torpedo":
                projectile = new Torpedo(this, this.tank, tankDefinition, angle);
                break;
            case "disc":
                projectile = new IceDisc(this, this.tank, tankDefinition, angle);
                break;
            case "breaker":
                projectile = new SunderRound(this, this.tank, tankDefinition, angle);
                break;
            case "drill":
                projectile = new DrillRound(this, this.tank, tankDefinition, angle);
                break;
            case "mine":
                projectile = new ProximityMine(this, this.tank, tankDefinition, angle);
                break;
            case "fog":
                projectile = new FogCanister(this, this.tank, tankDefinition, angle, landing!);
                break;
            case "anchor":
                projectile = new FrostAnchor(this, this.tank, tankDefinition, angle);
                break;
            case "sonic":
                projectile = new Sonic(this, this.tank, tankDefinition, angle);
                break;
            case "wind":
                projectile = new Wind(this, this.tank, tankDefinition, angle);
                break;
            case "intercept":
                projectile = new Intercept(this, this.tank, tankDefinition, angle);
                break;
            case "rail":
                projectile = new Rail(this, this.tank, tankDefinition, angle);
                break;
            case "pin":
                projectile = new Pin(this, this.tank, tankDefinition, angle);
                break;
            case "capacitor":
                projectile = new CapacitorBall(this, this.tank, tankDefinition, angle);
                break;
            case "wire": {
                const left = new WireSlug(this, this.tank, tankDefinition, angle);
                const right = new WireSlug(this, this.tank, tankDefinition, angle);
                left.pair(right);
                this.release(left, emitterTank);
                projectile = right;
                break;
            }
            case "lance":
                projectile = new Lance(this, this.tank, tankDefinition, angle);
                break;
            case "net":
                projectile = new Net(this, this.tank, tankDefinition, angle);
                break;
            case "bolt":
                projectile = new Bolt(this, this.tank, tankDefinition, angle);
                break;
            case "skimmer":
                projectile = new Skimmer(this, this.tank, tankDefinition, angle, this.tank.inputs.attemptingRepel() ? -Skimmer.BASE_ROTATION : Skimmer.BASE_ROTATION);
                break;
            case "rocket":
                projectile = new Rocket(this, this.tank, tankDefinition, angle);
                break;
            case "bullet": {
                projectile = new Bullet(this, this.tank, tankDefinition, angle);

                if (tankDefinition && (tankDefinition.id === Tank.ArenaCloser || tankDefinition.id === DevTank.Squirrel)) projectile.positionData.flags |= PositionFlags.canMoveThroughWalls;
                break;
            }
            case "ricochet":
                projectile = new Ricochet(this, this.tank, tankDefinition, angle);
                break;
            case "harpoon":
                projectile = new Harpoon(this, this.tank, tankDefinition, angle);
                break;
            case "mortar":
                projectile = new MortarShell(this, this.tank, tankDefinition, angle, landing!);
                break;
            case "boomerang":
                projectile = new Boomerang(this, this.tank, tankDefinition, angle);
                break;
            case "snowball":
                projectile = new Snowball(this, this.tank, tankDefinition, angle);
                break;
            case "gravity":
                projectile = new GravityShell(this, this.tank, tankDefinition, angle);
                break;
            case "arc":
                projectile = new Arc(this, this.tank, tankDefinition, angle, prey!);
                break;
            case "beam":
                projectile = new Beam(this, this.tank, tankDefinition, angle, prey!);
                break;
            case "laser":
                projectile = new LaserBeam(this, this.tank, tankDefinition, angle);
                break;
            case "flames":
                projectile = new Flames(this, this.tank, tankDefinition, angle);
                break;
            case "trap":
                projectile = new Trap(this, this.tank, tankDefinition, angle);
                break;
            case "drone":
                projectile = new Drone(this, this.tank, tankDefinition, angle);
                break;
            case "necrodrone":
                projectile = new NecromancerSquare(this, this.tank, tankDefinition, angle);
                break;
            case "swarm":
                projectile = new Swarm(this, this.tank, tankDefinition, angle);
                break;
            case "minion":
                projectile = new Minion(this, this.tank, tankDefinition, angle);
                break;
            case "flame":
                projectile = new Flame(this, this.tank, tankDefinition, angle);
                break;
            case "wall": {
                const w = projectile = new MazeWall(this.game.arena, Math.round(this.tank.inputs.mouse.x / 50) * 50, Math.round(this.tank.inputs.mouse.y / 50) * 50, 250, 250);
                setTimeout(() => {
                    w.delete();
                }, 60 * 1000);
                break;
            }
            case "croc": 
                projectile = new CrocSkimmer(this, this.tank, tankDefinition, angle);
                break;
            case "frostshard":
                projectile = new FrostShardShot(this, this.tank, tankDefinition, angle);
                break;
            case "voltpulse":
                projectile = new VoltPulseShot(this, this.tank, tankDefinition, angle);
                break;
            case "pyrocore":
                projectile = new PyroCoreShot(this, this.tank, tankDefinition, angle);
                break;
            case "hydrojet":
                projectile = new HydroJetShot(this, this.tank, tankDefinition, angle);
                break;
            case "quakeround":
                projectile = new QuakeRoundShot(this, this.tank, tankDefinition, angle);
                break;
            case "briarneedle":
                projectile = new BriarNeedleShot(this, this.tank, tankDefinition, angle);
                break;
            case "galereaver":
                projectile = new GaleReaverShot(this, this.tank, tankDefinition, angle);
                break;
            default:
                util.log("Ignoring attempt to spawn projectile of type " + this.definition.bullet.type);
                break;
        }

        if (projectile) this.release(projectile, emitterTank);
    }

    private release(projectile: ObjectEntity, emitterTank: TankBody | null) {
        const talents = emitterTank?.talents;
        if (projectile instanceof Bullet && projectile.weaponIndex >= 0) {
            if (talents) projectile.applyTalents(talents, projectile instanceof Trap ? modelFactor(emitterTank!.model, "trapLife") : 1);
            else if (this.tank instanceof Bullet && this.tank.talents) projectile.applyTalents(this.tank.talents);
        }
        if (emitterTank && projectile instanceof Bullet) {
            emitterTank.spiral?.onProjectileLaunched?.(this, projectile, this.game.tick);
        }
        if (projectile instanceof SplitCore || projectile instanceof TideLance || projectile instanceof RimeWheel || projectile instanceof BroodEgg || projectile instanceof SundialShot) projectile.aim();
        if (projectile instanceof Bolt || projectile instanceof Net || projectile instanceof StormShot && !(projectile instanceof FogCanister) && !(projectile instanceof Slab) && !(projectile instanceof AcidShell)) {
            const from = this.rootParent.positionData.values, to = projectile.positionData.values;
            if (wallsBetween(this.game, from.x, from.y, to.x, to.y)) return projectile.destroy(false);
        }
        if (this.game.arena.domeGrid) {
            const from = this.tank.rootParent.positionData.values, to = projectile.positionData.values;
            if (!projectile.hash) return;
            if (this.game.arena.domeGrid.freeWay(from.x, from.y, to.x, to.y, projectile.isPhysical ? projectile.physicsData.values.size : 0) < 1) {
                projectile.destroy(false);
                return;
            }
        }
        if (this.definition.bullet.sides) projectile.physicsData.values.sides = this.definition.bullet.sides;
        if (this.definition.bullet.color) projectile.styleData.values.color = this.definition.bullet.color;
        if (emitterTank && projectile instanceof Bullet && projectile.weaponIndex >= 0 && projectile.meterShotId > 0) {
            this.game.arena?.onWeaponProjectileFired?.(emitterTank, projectile.weaponIndex, projectile.meterShotId);
        }
        if (projectile instanceof Lance) projectile.tick();
        if (projectile instanceof Sonic || projectile instanceof Wind || projectile instanceof FrozenGround || projectile instanceof Slab) projectile.open();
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
        return !!this.definition.bullet.beam && tank.weaponsEnabled && !tank.effects.summary.isLevitating && this.game.arena.domeGrid?.at(x,y)?.kind === 'gate';
    }

    public tick(tick: number) {
        this.relationsData.values.team = this.tank.relationsData.values.team;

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
