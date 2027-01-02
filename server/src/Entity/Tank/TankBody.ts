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

import type GameServer from "../../Game";
import type { CameraEntity } from "../../Native/Camera";

import AbstractShape from "../Shape/AbstractShape";
import AbstractBoss from "../Boss/AbstractBoss";
import NecromancerSquare from "./Projectile/NecromancerSquare";
import Harpoon from "./Projectile/Harpoon";
import { Capacitors } from "./Capacitors";
import { Overheater } from "./Overheater";
import { Recaster } from "./Recaster";
import LivingEntity, { TANK_MAX_DAMAGE_MULTIPLIER, type ReceiveDamageOptions } from "../Live";
import ObjectEntity from "../Object";
import Barrel from "./Barrel";

import { Color, StyleFlags, StatCount, Tank, CameraFlags, Stat, InputFlags, PhysicsFlags, PositionFlags, NameFlags, HealthFlags, EntityTags } from "../../Const/Enums";
import { Entity } from "../../Native/Entity";
import { NameGroup, ScoreGroup } from "../../Native/FieldGroups";
import { Addon, AddonById } from "./Addons";
import { getTankById, TankDefinition, visibilityRateDamage } from "../../Const/TankDefinitions";
import { DevTank } from "../../Const/DevTankDefinitions";
import { Inputs } from "../AI";
import { ArenaState } from "../../Native/Arena";
import { AccessLevel } from "../../config";
import {
    DEFAULT_TANK_LEVEL, SERVER_NOTIFICATION_IDS, SERVER_TPS, clampCoreTemper, dashExitScale, dashPace, firePoints, highestBarrel, hullRarity, loadoutFP, modelFactor, pvp, tankMaxHealth, tankRamDamage,
    temperBaseDpBonus, temperBonus, temperCombatScale, temperCooldownScale, temperHpScale, temperPassiveScale, temperPlateSkill,
    WEAPON_BY_ID, TetherKind, VisualEventKind, type ActiveSkillDef, type CompactLoadout, type CoreDef, type CoreId, type CoreTemperLevel, type PassiveSkillDef, type Rarity, type TankModel,
} from "../../../../shared/src";
import type { Mob } from "../../expedition/Mob";
import { dashEndpoint, resolveSolidWalls } from "../../Physics/SolidWalls";
import { attachCoreEmblem, attachCoreTankAutoTurret, buildTankFromLoadout, createPlateArm, createRocketLauncherBase } from "../../coretank/loadout";
import { PlateShields, type ProgramShield } from "../../coretank/shields/PlateShields";
import type { ShieldEntity } from "../../coretank/shields/ShieldBase";
import { healTank } from "../../coretank/heal";
import { Dash, type DashCharges } from "../../coretank/dash";
import { EXPEDITION } from "../../../../shared/src/catalog/expedition";
import { AbilityController } from "../../coretank/abilities/AbilityController";
import { PassiveController } from "../../coretank/abilities/PassiveController";
import type { ActiveTether, KitCombatHooks } from "../../coretank/abilities/types";
import { getCoreKit } from "../../coretank/abilities/kits";
import { ASSIST_WINDOW_TICKS, type CombatActorRef, type KillAttribution } from "../../coretank/damage";
import { clearElementDebuffsOnPhase, clearElementState, clearOwnerDendroCores } from "../../coretank/elementCombat";
import type AutoTurret from "./AutoTurret";
import type { SpiralTankHooks } from "../../expedition/SpiralHooks";
import {
    ProgramRunner,
    sameEtchedProgram,
    TankProgramState,
    type PreservedProgramState,
    type ProgramHudSnapshot,
} from "../../coretank/program/runner";

/** Minimal deployable lifecycle handle stored on TankBody (avoids circular runtime imports). */
export interface TankDeployableHandle {
    readonly isPhantomDecoy?: boolean;
    onOwnerGone(): void;
    expire?(reason?: "killed" | "expired" | "owner_died" | "cap_evicted" | "manual", animate?: boolean): void;
    readonly isEnded: boolean;
}

/**
 * Abstract type of entity which barrels can connect to.
 * - `cameraEntity` is required and must be a `Camera`
 */
export type BarrelBase = ObjectEntity & { cameraEntity: CameraEntity, reloadTime: number, inputs: Inputs };

/**
 * The Tank Body, which could also be called the Player class, converts defined
 * tank data into diep entities. Controls speeds, barrels, addons, and names.
 * Created for each spawn.
 */
export default class TankBody extends LivingEntity implements BarrelBase {
    public power = 0;
    /** Always existant name field group, present on all tanks. */
    public nameData: NameGroup = new NameGroup(this);
    /** Always existant score field group, present on all tanks. */
    public scoreData: ScoreGroup = new ScoreGroup(this);

    /** The camera entity which stores stats and level data about the tank. */
    public cameraEntity: CameraEntity;
    /** The inputs of the client, lets the barrels know when to shoot etc. */
    public inputs: Inputs;

    /** The tank's barrels, if any. */
    public barrels: Barrel[] = [];
    /** The tank's CoreTank inner-ring auto turrets, if any. */
    public autoTurrets: AutoTurret[] = [];
    public override plates: PlateShields | null = null;
    public programShields?: Set<ProgramShield>;
    /** The tank's addons, if any. */
    private addons: Addon[] = [];
    /** Mounted conventional weapon visual entities (barrels, trapper tips, launchers, auto-turrets) hidden when stowed. */
    private weaponVisuals: ObjectEntity[] = [];

    /** Size of the tank at level 1. Defined by tank loader.  */
    public baseSize = 50;
    /** The definition of the currentTank */
    public definition: TankDefinition = getTankById(Tank.Basic) as TankDefinition;
    /** Reload time base, used for barrel's reloads. */
    public reloadTime = 15;
    /** Base movement acceleration before status effect speed/slow multipliers. */
    public baseMovementSpeed = 0;
    private firingSpeed?: number;
    private hasRail = false;

    public get launchSpeed() {
        const limit = this.cameraEntity.cameraData.values.movementSpeed * 10;
        return limit > 0 ? (this.firingSpeed ?? this.velocity.magnitude) / limit : 0;
    }
    /** Whether conventional weapons may fire (can be stowed by abilities in #12/#17). */
    public weaponsEnabled = true;
    private cubeUntil = 0;
    /** Base defense points granted by the equipped CoreTank core (used in #11 damage pipeline). */
    public baseDefensePoints = 0;
    /** Equipped CoreTank core id, if spawned via applyLoadout. */
    public coreId: CoreId | null = null;
    /** Core Tempering tier (`0..6`), controlling universal T3/T5 and bespoke T1/T2/T4/T6 mechanics. */
    public coreTemper: CoreTemperLevel = 0;
    /** Active & passive kit combat hook slots (cleared on detach / loadout swap / destroy). */
    public activeKitHooks: KitCombatHooks | null = null;
    public passiveKitHooks: KitCombatHooks | null = null;
    /** Equipped CoreTank loadout, if spawned via applyLoadout. */
    public loadout: CompactLoadout | null = null;
    /** Level in the Critical talent line (0..7). */
    public critLevel = 0;
    /** Fractional ignored mob base elemental resistance (0..0.42) from the Elemental Pierce talent line. */
    public elementalPierce = 0;
    /** Fractional PvE elemental damage bonus (0..0.28) from the Elemental Damage talent line. */
    public elementalDamageBonus = 0;
    public lockedHealth = 0;
    public model: TankModel | null = null;
    private baseFieldFactor = 1;
    public pickupBonus = 0;
    private healingShare = 0;
    private drumShare = 0;
    private drumStacks = 0;
    private drumUntil = 0;
    public duelShare = 0;
    private opponent: LivingEntity | null = null;
    private duelLine: ActiveTether | null = null;
    private duelUntil = 0;
    public fangShare = 0;
    private readonly healed: { tick: number; share: number }[] = [];
    /** The share of its health that Repair Beams may still restore, as of `mendedAt`. */
    private mendLeft = 0;
    private mendedAt = -Infinity;
    /** Index of Spiked Armor for attributing ramming damage, or -1 if none. */
    public bodyModuleWeaponIndex: number = -1;
    /** The current tank definition / tank id (or dynamic CoreTank build ID >= 1000). */
    private _currentTank: number = Tank.Basic;
    /** Sets tanks to be invulnerable - example, godmode, or AC */
    public isInvulnerable: boolean = false;
    /** Sandbox `ct_god` mode: takes 0 damage and blocks debuffs, still pushed by collisions/knockback, shows overhead marker. */
    public sandboxGodMode: boolean = false;
    /** Sandbox `ct_nocd` mode: active & passive cooldowns/charges immediately ready (active durations unchanged). */
    public sandboxNoCooldown: boolean = false;
    /** Dedicated spawn-protection flag (distinct from temporary Revive invulnerability). */
    private spawnProtected: boolean = true;
    /** Exclusive tick until which temporary skill/passive invulnerability (e.g. Mender Revive 2.5s) is active. */
    public tempInvulnerableUntilTick: number = 0;
    /** Active skill direct-damage reduction fraction in [0, 1) (e.g. Shell Atom 0.4 during charge; skips DoT). */
    public activeDirectDamageReduction: number = 0;
    private suppressActiveDirectDr: boolean = false;
    /**
     * Last server tick this tank "fired" under the shared CoreTank firing rule (docs/plan/04-cores.md):
     * - COUNTS: any emitter mounted on this tank emitting a projectile/unit (main/secondary cannons,
     *   stacked barrels, traps, rockets, thrusters, mounted auto-turrets firing on their own or manually,
     *   drone bays, auto-drone bays, factory spawners), as well as holding manual fire / E auto-fire.
     * - DOES NOT COUNT: already-deployed drones/minions attacking or firing their own detached barrels,
     *   detached rocket/skimmer exhaust barrels, or body ramming collisions.
     *
     * Sole source of truth for stealth-break rules (Crisis Prowl, future Tick Emergency Cloak, etc.).
     */
    public lastWeaponFireTick: number = -1;
    /** Last damage taken from or dealt to another combatant, including damage over time. */
    public lastCombatTick = -Infinity;
    /** Last combat damage taken or dealt (including PvP dealt), used by programmable barrel 8s use restoration. */
    public lastProgramCombatTick = -Infinity;
    /** Session-only merit for programmable barrel circuits; cleared on death or leaving the zone. */
    public merit = 0;
    /** Exclusive tick until which Bloodlust exposure adds +15% incoming damage (non-stacking). */
    private programExposedUntil = 0;
    /** Mounted programmable barrel runners (null for tanks without programmable barrels). */
    public programRunners: ProgramRunner[] | null = null;
    /** Shared per-tank programmable barrel state (lazily allocated only when needed). */
    private programState: TankProgramState | null = null;
    private static readonly EMPTY_PROGRAM_HUD: readonly ProgramHudSnapshot[] = Object.freeze([]);
    public capacitors?: Capacitors;
    public readonly overheaters: (Overheater | undefined)[] = [];
    public readonly recasters: (Recaster | undefined)[] = [];

    private clearRecasters() {
        for (const r of this.recasters) r?.destroy();
        this.recasters.length = 0;
    }

    public getOrCreateProgramState(): TankProgramState {
        return (this.programState ??= new TankProgramState());
    }

    public applyProgramExposed(ticks: number): void {
        if (ticks > 0) {
            this.programExposedUntil = Math.max(this.programExposedUntil, this.game.tick + Math.ceil(ticks));
        }
    }

    /** Read-only HUD snapshots (mana, delay, recharge, remaining uses) of mounted programmable barrels. */
    public getProgramStates(): readonly ProgramHudSnapshot[] {
        const runners = this.programRunners;
        if (!runners || runners.length === 0) return TankBody.EMPTY_PROGRAM_HUD;
        return runners.map((r) => r.snapshot());
    }

    private clearProgramRunners(): void {
        if (this.programRunners) {
            for (let i = 0; i < this.programRunners.length; i++) {
                this.programRunners[i].destroy();
            }
            this.programRunners = null;
        }
    }
    /** A shot fired before a blink cannot leave a new object behind afterwards. */
    public relocation = 0;
    /** Unlike relocation, this does not change on an ordinary blink. */
    public travelVersion = 0;
    private weaponGround?: Set<ObjectEntity>;

    public placeWeaponGround(item: ObjectEntity) {
        (this.weaponGround ??= new Set()).add(item);
    }

    public removeWeaponGround(item: ObjectEntity) {
        this.weaponGround?.delete(item);
    }

    public clearWeaponGround(blink = false) {
        this.relocation++;
        if (this.inTransit) this.travelVersion++;
        LivingEntity.onClearWeaponGround?.(this);
        for (const barrel of this.barrels) if (barrel.definition.bullet.crucible) barrel.resetCrucible();
        if (this.weaponGround) {
            for (const item of Array.from(this.weaponGround)) {
                if (blink && item.nameData?.values.name.startsWith("ground:program:")) continue;
                this.weaponGround.delete(item);
                item.destroy(false);
            }
            if (!this.weaponGround.size) this.weaponGround = undefined;
        }
    }
    /** Held off the field until the destination accepts the connection or the crossing times out. */
    public inTransit = false;
    public override isPhased() { return this.inTransit || super.isPhased(); }
    public stillSince = 0;
    public dash: Dash | null = null;
    public dashVersion = 0;
    public beacon?: { regen: number; factor: number; damage: number };
    /** Ephemeral per-run Deep Spiral perk hooks (always null outside Deep Spiral). */
    public spiral: SpiralTankHooks | null = null;
    private refundedDash?: DashCharges;
    private equippedTick = 0;
    private lastStandUntil = -1;
    private lastShot = 0;
    private burstShots = 0;
    private hotUntil = 0;
    private bodyCountDamage = 0;
    private bodyCountNextTick = -Infinity;
    /** Monotonic counter incremented every time onWeaponFired() runs (distinguishes same-tick ordering). */
    public weaponFireSeq: number = 0;
    /** Last tick this tank activated a skill (used by Crisis Prowl / stealth-break passives). */
    public lastSkillUseTick: number = -1;

    /** CoreTank active skill controller (trigger state machine, cooldown, EMP gating). */
    public readonly abilityController: AbilityController = new AbilityController(this);
    /** CoreTank passive skill controller (tick/damage/kill/death event hooks). */
    public readonly passiveController: PassiveController = new PassiveController(this);
    /** Active CoreTank deployables owned by this tank, oldest first (capped at 4 per player). */
    public readonly activeDeployables: TankDeployableHandle[] = [];
    /** Normalized last movement unit vector (used by Phantom Afterimage decoy glide direction). */
    public lastMoveDirX: number = 1;
    public lastMoveDirY: number = 0;
    public hasMovedSinceSpawn: boolean = false;

    public constructor(game: GameServer, camera: CameraEntity, inputs: Inputs, skipInitialTank = false) {
        super(game);
        this.cameraEntity = camera;
        this.inputs = inputs;

        this.effects.hooks.onEmpApplied = (tick) => {
            this.abilityController.onEmpApplied(tick);
        };
        this.effects.hooks.onPhaseEntered = (tick) => {
            clearElementDebuffsOnPhase(this, tick);
        };

        this.physicsData.values.size = 50;
        this.physicsData.values.sides = 1;
        this.styleData.values.color = Color.Tank;

        this.relationsData.values.team = camera;
        this.relationsData.values.owner = camera;

        this.cameraEntity.cameraData.spawnTick = game.tick;
        this.cameraEntity.cameraData.flags |= CameraFlags.showingDeathStats;
        this.cameraEntity.cameraData.killedBy = "";

        // spawn protection
        this.spawnProtected = true;
        this.styleData.values.flags |= StyleFlags.isFlashing;
        this.damageReduction = 0;
        if (this.game.playersOnMap) this.setGlobalEntity();

        this.damagePerTick = 5;
        this.maxDamageMultiplier = TANK_MAX_DAMAGE_MULTIPLIER;
        if (!skipInitialTank) this.setTank(Tank.Basic);

        this.entityTags |= EntityTags.isTank;
    }

    public static isTank(entity: Entity | null | undefined): entity is TankBody {
        if (!ObjectEntity.isObject(entity)) return false;

        return !!(entity.entityTags & EntityTags.isTank);
    }

    /** The current tank type / tank id. */
    public get currentTank() {
        return this._currentTank;
    }

    /** This method allows for changing the current tank. */
    public setTank(id: Tank | DevTank) {
        this.clearWeaponGround();
        LivingEntity.anthillHooks?.clearOwner(this);
        this.capacitors = undefined;
        this.overheaters.length = 0;
        this.clearRecasters();
        this.clearProgramRunners();
        this.programState = null;
        this.programExposedUntil = 0;
        this.hasRail = false;
        // Delete old barrels and addons
        for (let i = 0; i < this.children.length; ++i) {
            this.children[i].isChild = false;
            this.children[i].delete();
        }

        this.children = [];
        this.barrels = [];
        this.autoTurrets = [];
        this.addons = [];
        this.weaponVisuals = [];
        this.weaponsEnabled = true;
        this.activeDirectDamageReduction = 0;
        this.suppressActiveDirectDr = false;
        this.forcefieldProvider = null;
        this.dropPlates();
        if (this.shieldProvider) {
            this.shieldProvider.onOwnerDestroyed();
            this.shieldProvider = null;
        }

        // Get the new tank data
        const tank = getTankById(id);
        const camera = this.cameraEntity;

        if (!tank) throw new TypeError(`Invalid tank ID: ${tank}`);

        this.definition = tank;
        this.coreId = null;
        this.coreTemper = 0;
        this.activeKitHooks = null;
        this.passiveKitHooks = null;
        this.loadout = null;
        this.critLevel = 0;
        this.elementalPierce = 0;
        this.elementalDamageBonus = 0;
        this.resetDash();
        this.talents = null;
        this.model = null;
        this.bodyModuleWeaponIndex = -1;
        this.pickupBonus = this.healingShare = 0;
        this.resetPitModules();
        this.resetBodyCount();
        this.baseDefensePoints = tank.baseDefensePoints ?? 0;
        this.abilityController.attach(null, null);
        this.passiveController.attach(null);
        if (!Entity.exists(camera)) throw new Error("No camera");

        this.physicsData.sides = tank.sides;
        this.styleData.opacity = 1.0;

        for (let i: Stat = 0; i < StatCount; ++i) {
            const { name, max } = tank.stats[i];

            camera.cameraData.statLimits[i] = max;
            camera.cameraData.statNames[i] = name;
            if (camera.cameraData.statLevels[i] > max) {
                camera.cameraData.statsAvailable += (camera.cameraData.statLevels[i] - (camera.cameraData.statLevels[i] = max));
            }
        }

        // Size ratios
        this.baseSize = tank.baseSizeOverride ?? (tank.sides === 4 ? Math.SQRT2 * 32.5 : tank.sides === 16 ? Math.SQRT2 * 25 : 50);
        this.physicsData.size = this.baseSize * this.scaleFactor;
        this.physicsData.absorbtionFactor = this.isInvulnerable ? 0 : tank.absorbtionFactor;

        if (tank.absorbtionFactor === 0) this.positionData.flags |= PositionFlags.canMoveThroughWalls;
        else if (this.positionData.flags & PositionFlags.canMoveThroughWalls) this.positionData.flags ^= PositionFlags.canMoveThroughWalls;

        camera.cameraData.tank = this._currentTank = id;

        // Build addons, then tanks, then addons.
        const preAddon = tank.preAddon;
        if (preAddon) {
            const AddonConstructor = AddonById[preAddon];
            if (AddonConstructor) this.addons.push(new AddonConstructor(this));
        }

        for (const barrel of tank.barrels) {
            this.barrels.push(new Barrel(this, barrel));
        }

        const postAddon = tank.postAddon;
        if (postAddon) {
            const AddonConstructor = AddonById[postAddon];
            if (AddonConstructor) this.addons.push(new AddonConstructor(this));
        }

        // Yeah, yeah why not
        this.cameraEntity.cameraData.tankOverride = tank.name;
        camera.setFieldFactor(tank.fieldFactor);

        this.scale(1); // Update addons and etc
        this.calculateStatData(); // Re-calculate everything once this is done

        const client = camera.getClient();
        if (client) {
            if (tank.upgradeMessage) client.notify(tank.upgradeMessage, 0x000000, 10000);
        }
    }

    /** Apply a validated CoreTank loadout, constructing its synthetic TankDefinition, barrels, turrets, addons, and core emblem. */
    public applyLoadout(loadout: CompactLoadout, buildId: number = Tank.Basic, remount = false) {
        this.clearWeaponGround();
        LivingEntity.anthillHooks?.clearOwner(this);
        this.capacitors = undefined;
        this.overheaters.length = 0;
        this.clearRecasters();
        let preservedPrograms: Map<string, PreservedProgramState> | null = null;
        if (remount && this.programRunners) {
            preservedPrograms = new Map();
            for (let i = 0; i < this.programRunners.length; i++) {
                const r = this.programRunners[i];
                preservedPrograms.set(r.instanceId ?? String(r.weaponIndex), r.preserveState());
            }
        }
        this.clearProgramRunners();
        if (!remount) {
            this.programState = null;
            this.programExposedUntil = 0;
        }
        if (this.coreId !== loadout.core) this.resetDash();
        const previous = this.mountedParts;
        const stowed = !this.weaponsEnabled;
        if (remount) {
            this.children = this.children.filter(c => !previous.includes(c));
            for (const part of previous) {
                part.isChild = false;
                if (part.hash) part.delete();
            }
        } else {
            for (let i = 0; i < this.children.length; ++i) {
                this.children[i].isChild = false;
                this.children[i].delete();
            }

            this.children = [];
        }
        const first = this.children.length;
        this.barrels = [];
        this.autoTurrets = [];
        this.addons = [];
        this.weaponVisuals = [];
        if (!remount) {
            this.weaponsEnabled = true;
            this.forcefieldProvider = null;
            this.dropPlates();
            if (this.shieldProvider) {
                this.shieldProvider.onOwnerDestroyed();
                this.shieldProvider = null;
            }

        }
        const built = buildTankFromLoadout(loadout, this.multipliers);
        this.skillRarity = highestBarrel(loadout.weapons);
        this.plateRarity = hullRarity(loadout.weapons);
        this.skillDamage = this.multipliers.skillDamage[this.skillRarity];
        if (!remount) {
            this.stillSince = this.equippedTick = this.game.tick;
            this.lastShot = this.game.tick;
            this.burstShots = this.hotUntil = 0;
            this.lastStandUntil = -1;
        }
        const tank = built.definition;
        const camera = this.cameraEntity;
        if (!Entity.exists(camera)) throw new Error("No camera");

        this.definition = tank;
        this.coreId = built.core.id;
        this.loadout = built.loadout;
        this.model = built.model;
        this.bodyModuleWeaponIndex = built.bodyModuleWeaponIndex;
        this.pickupBonus = built.pickupBonus;
        this.healingShare = built.healingShare;
        this.resetPitModules();
        this.resetBodyCount();
        for (const { kind, rarity } of loadout.weapons) {
            const r = WEAPON_BY_ID[kind].rarities[rarity];
            this.drumShare += (r.drumPercent ?? 0) / 100;
            this.duelShare += (r.duelPercent ?? 0) / 100;
            this.fangShare += (r.fangPercent ?? 0) / 100;
        }
        this.baseDefensePoints = built.core.baseDefensePoints;
        const talents = talentEffects(loadout.talents);
        this.applyTalentRules(talents);

        this.physicsData.sides = tank.sides;
        if (!remount) this.styleData.opacity = 1.0;

        for (let i: Stat = 0; i < StatCount; ++i) {
            const { name, max } = tank.stats[i];
            camera.cameraData.statLimits[i] = max;
            camera.cameraData.statNames[i] = name;
        }

        this.baseSize = tank.baseSizeOverride ?? 50;
        this.physicsData.size = this.baseSize * this.scaleFactor;
        this.physicsData.absorbtionFactor = this.isInvulnerable ? 0 : tank.absorbtionFactor;

        if (tank.absorbtionFactor === 0) this.positionData.flags |= PositionFlags.canMoveThroughWalls;
        else if (this.positionData.flags & PositionFlags.canMoveThroughWalls) this.positionData.flags ^= PositionFlags.canMoveThroughWalls;

        camera.cameraData.tank = this._currentTank = buildId;

        for (const attachment of built.barrelAttachments) {
            if (attachment.kind === "launcher") {
                createRocketLauncherBase(this, attachment.placement);
            } else if (attachment.kind === "turret") {
                this.autoTurrets.push(attachCoreTankAutoTurret(this, attachment.turret));
            } else if (attachment.kind === "plateArm") {
                createPlateArm(this, attachment.angleRad, attachment.arm);
            } else {
                this.barrels.push(new Barrel(this, attachment.barrelDef));
            }
        }
        const cells = this.barrels.filter(b => b.definition.bullet.capacitor);
        if (cells.length) this.capacitors = new Capacitors(cells, this.game.tick);
        for (const barrel of this.barrels) {
            const { definition } = barrel;
            if (definition.bullet.heat) this.overheaters[definition.weaponIndex!] = new Overheater(definition.bullet.heat);
            if (definition.bullet.recast) this.recasters[definition.weaponIndex!] = new Recaster(barrel, this, definition.bullet.recast);
            if (definition.isEtched && definition.etched) {
                const key = definition.instanceId ?? String(definition.weaponIndex);
                const preserved = preservedPrograms?.get(key);
                const runner = new ProgramRunner(barrel, this, definition.weaponIndex!, definition.etched, definition.instanceId, preserved);
                barrel.program = runner;
                (this.programRunners ??= []).push(runner);
            }
        }
        this.hasRail = this.barrels.some(b => b.definition.bullet.rail) ||
            (this.programRunners?.some(r => r.hasRailCircuit()) ?? false);

        // Snapshot all conventional weapon children before postAddon (Spikes) & Core Emblem so stowing
        // hides only conventional weapons while keeping hull spikes & emblem visible.
        this.weaponVisuals = this.children.slice(first);

        if (built.plates.length || this.plates || this.programShields?.size) this.plates = new PlateShields(this, built.plates, remount, this.plates);

        if (tank.postAddon) {
            const AddonConstructor = AddonById[tank.postAddon];
            if (AddonConstructor) this.addons.push(new AddonConstructor(this));
        }

        attachCoreEmblem(this, built.core);
        this.mountedParts = this.children.slice(first);
        if (remount && stowed) this.setWeaponsStowed(true);
        if (this.cubeUntil) this.setCube(true);

        camera.cameraData.tankOverride = tank.name;
        camera.setFieldFactor(tank.fieldFactor);

        this.scale(1);
        this.applyStatTuple(talentStats(loadout.talents));

        const kit = getCoreKit(built.core.id);
        const boosts = JSON.stringify([talents.active, talents.passive, this.coreTemper]);
        if (remount) {
            if (boosts !== this.skillBoosts && kit) {
                this.skillBoosts = boosts;
                const scaledActive = this.scaleActiveForTemper(built.core, boostSkill(built.core.activeSkill, talents.active));
                const scaledPassive = this.scalePassiveForTemper(built.core, boostSkill(built.core.passiveSkill, talents.passive));
                this.abilityController.replace(kit.createActive(scaledActive, this));
                this.passiveKitHooks = null;
                this.passiveController.attach(kit.createPassive(scaledPassive, this));
            }
            return;
        }
        this.activeKitHooks = null;
        this.passiveKitHooks = null;
        this.skillBoosts = boosts;
        const scaledActive = this.scaleActiveForTemper(built.core, boostSkill(built.core.activeSkill, talents.active));
        const scaledPassive = this.scalePassiveForTemper(built.core, boostSkill(built.core.passiveSkill, talents.passive));
        this.abilityController.attach(built.core.id, kit ? kit.createActive(scaledActive, this) : null);
        this.passiveController.attach(kit ? kit.createPassive(scaledPassive, this) : null);
    }

    public isPvpMode(): boolean {
        return this.multipliers === pvp;
    }

    public temperScale(): number {
        return temperCombatScale(this.isPvpMode());
    }

    public temperVal(base: number, upgraded: number, minTier: number): number {
        return temperBonus(base, upgraded, this.coreTemper >= minTier, this.isPvpMode());
    }

    private scaleActiveForTemper(core: CoreDef, skill: ActiveSkillDef): ActiveSkillDef {
        const cdScale = temperCooldownScale(core, this.coreTemper, this.isPvpMode());
        if (cdScale === 1) return skill;
        return { ...skill, cooldownSec: Math.max(0.2, skill.cooldownSec * cdScale) };
    }

    private scalePassiveForTemper(core: CoreDef, skill: PassiveSkillDef): PassiveSkillDef {
        if (core.id === "shell" || core.id === "condor") return temperPlateSkill(core.id, skill, this.coreTemper, this.isPvpMode());
        const scale = temperPassiveScale(this.coreTemper, this.isPvpMode());
        if (scale === 1) return skill;
        const params = { ...skill.params };
        const mul = (key: string, maxCap?: number) => {
            if (typeof params[key] === "number") {
                const v = params[key] * scale;
                params[key] = maxCap !== undefined ? Math.min(maxCap, v) : v;
            }
        };
        switch (core.id) {
            case "phantom": mul("decoyHealthRatio", 1.5); mul("decoyBlastDamage"); break;
            case "lynx": mul("maxForcefield"); break;
            case "crisis": mul("ambushDamageBonus"); mul("prowlSpeedBonus"); break;
            case "tick": mul("healRatio", 0.8); mul("speedBonus"); break;
            case "leech": mul("lifestealRatio"); mul("maxHealPerSecRatio"); mul("repulseMaxHealPerSecRatio"); break;
            case "mars": mul("rocketDamageFactor"); break;
            case "typhon": mul("maxShield"); mul("regenPerSec"); break;
            case "pathfinder": mul("suppressionRatio", 0.75); break;
            case "mender": mul("reviveHealthRatio", 1); break;
            case "ammit": mul("bulletDamageFactor"); mul("slowPerStack", 0.3); break;
            case "bagliore": mul("damageBonusPerStack"); break;
            case "ravana": mul("cooldownTrimSec"); break;
            case "behemoth": mul("maxStackBonus"); break;
            case "siren": mul("damagePerStack"); mul("elemPiercePerStack"); break;
            case "scorpion": mul("exposeDamageBonus"); mul("exposeCritChance"); break;
            case "nuo": mul("reloadBonus"); mul("summonHarmonyShare", 1); break;
            case "mauler":
                params.delayShare = this.temperVal(skill.params.delayShare ?? 0.6, 0.68, 5);
                mul("eraseRatio", 0.9);
                break;
        }
        return { ...skill, params };
    }

    public setCoreTemper(temper: number): void {
        const next = clampCoreTemper(temper);
        if (next === this.coreTemper) return;
        this.coreTemper = next;
        this.calculateStatData();
        if (this.coreId && this.loadout) {
            this.setTalents(this.loadout.talents);
        }
    }

    private dropPlates() {
        this.plates?.onOwnerDestroyed();
        this.plates = null;
    }

    public skillDamage = 1;
    public skillRarity: Rarity = 0;
    public plateRarity: Rarity = 0;
    public skillHealth = 1;
    /** Ramming damage against non-projectile targets; `damagePerTick` keeps projectile wear unchanged. */
    public ramDamage = 5;
    /** Current hull HP per HP of this same build at the PvP reference level. */
    public hullScale = 1;
    private get multipliers() { return this.game.arena?.multipliers ?? pvp; }
    private skillBoosts = "";

    public override isPlayerCombatSource(): boolean { return true; }
    public override getElementalPierce(): number {
        const tick = this.game.tick;
        const extra = (this.activeKitHooks?.elementalPierceBonus?.(tick) ?? 0) +
            (this.passiveKitHooks?.elementalPierceBonus?.(tick) ?? 0);
        return Math.max(0, Math.min(1, this.elementalPierce + extra));
    }
    public override getElementalDamageBonus(): number { return this.elementalDamageBonus; }
    public override getCritLevel(): number { return this.critLevel; }
    public override getBonusCritChance(target?: LivingEntity): number {
        const tick = this.game.tick;
        return (this.activeKitHooks?.bonusCritChance?.(target, tick) ?? 0) +
            (this.passiveKitHooks?.bonusCritChance?.(target, tick) ?? 0);
    }
    public getRecoilScale(): number {
        const tick = this.game.tick;
        return Math.max(0, (this.activeKitHooks?.recoilScale?.(tick) ?? 1) * (this.passiveKitHooks?.recoilScale?.(tick) ?? 1));
    }
    public getBulletSpeedScale(): number {
        const tick = this.game.tick;
        return Math.max(0.2, (this.activeKitHooks?.bulletSpeedScale?.(tick) ?? 1) * (this.passiveKitHooks?.bulletSpeedScale?.(tick) ?? 1));
    }
    public override getKitDamageBonusAgainst(target: LivingEntity, source: LivingEntity): number {
        const tick = this.game.tick;
        const overdrive = (this.talents?.maulerOverdrive?.damage ?? 0) / 100;
        return overdrive +
            (this.activeKitHooks?.damageBonusAgainst?.(target, source, tick) ?? 0) +
            (this.passiveKitHooks?.damageBonusAgainst?.(target, source, tick) ?? 0);
    }
    public override getKitExtraVulnAgainst(target: LivingEntity, source: LivingEntity): number {
        const tick = this.game.tick;
        return (this.activeKitHooks?.extraVulnAgainst?.(target, source, tick) ?? 0) +
            (this.passiveKitHooks?.extraVulnAgainst?.(target, source, tick) ?? 0);
    }
    public override getKitArmorIgnoreAgainst(target: LivingEntity, isWeapon: boolean): number {
        const tick = this.game.tick;
        const raw = (this.activeKitHooks?.armorIgnoreAgainst?.(target, isWeapon, tick) ?? 0) +
            (this.passiveKitHooks?.armorIgnoreAgainst?.(target, isWeapon, tick) ?? 0);
        return Math.max(0, Math.min(0.9, raw));
    }
    public override getKitHardnessIgnoreAgainst(target: LivingEntity, isWeapon: boolean): number {
        const tick = this.game.tick;
        const raw = (this.activeKitHooks?.hardnessIgnoreAgainst?.(target, isWeapon, tick) ?? 0) +
            (this.passiveKitHooks?.hardnessIgnoreAgainst?.(target, isWeapon, tick) ?? 0);
        return Math.max(0, Math.min(0.9, raw));
    }
    public override onElementTriggered(target: LivingEntity, tick: number): void {
        this.activeKitHooks?.onElementTriggered?.(target, tick);
        this.passiveKitHooks?.onElementTriggered?.(target, tick);
    }
    protected override beforeHullDamage(
        amount: number,
        source: LivingEntity | null,
        actor: CombatActorRef | null,
        options?: ReceiveDamageOptions,
    ): number {
        let next = amount;
        const tick = this.game.tick;
        const isDotLike = Boolean(options?.isPoison || options?.isReactionPeriodic);
        const execThresh = options?.executeThreshold ?? 0;
        const maxHp = this.healthData.values.maxHealth;
        const executed = execThresh > 0 && maxHp > 0 && (this.healthData.values.health - next) / maxHp < execThresh;
        if (this.activeKitHooks?.beforeHullDamage) {
            next = this.activeKitHooks.beforeHullDamage(next, source, actor, isDotLike, executed, tick);
        }
        if (next > 0 && this.passiveKitHooks?.beforeHullDamage) {
            next = this.passiveKitHooks.beforeHullDamage(next, source, actor, isDotLike, executed, tick);
        }
        return next;
    }

    /** The rules that change the definition instead of being looked up when they matter. */
    private applyTalentRules({ lines, rules }: TalentEffects) {
        this.critLevel = lines.critical;
        this.elementalPierce = elementalPierceAt(lines.elementalPierce);
        this.elementalDamageBonus = Math.max(0, lines.elementalDamage ?? 0) * ELEMENTAL_DAMAGE_PER_LEVEL;
        const old = this.talents;
        if (old?.phase && old.phase !== rules.phase) this.dash?.trimPhase(this.game.tick, rules.phase?.duration ?? 0);
        if (!rules.dash && this.dash) {
            const { charges, next } = this.dash;
            this.resetDash();
            this.refundedDash = { charges, next };
        }
        this.talents = rules;
        if (!rules.bodycount) this.resetBodyCount();
        if (old?.beacon || rules.beacon) this.game.arena?.onBeaconChanged?.(this);
        if (rules.dash) {
            this.dash ??= new Dash(this, this.refundedDash);
            this.refundedDash = undefined;
            this.dash.resize(this.game.tick);
            if (this.sandboxNoCooldown) this.dash.refill();
            if (!old || old.dash !== rules.dash || old.twin !== rules.twin || old.pursuit !== rules.pursuit ||
                old.phase !== rules.phase || old.evasion !== rules.evasion || old.momentum !== rules.momentum) this.dashVersion++;
        }
        const core = CORE_BY_ID[this.coreId!];
        this.definition.absorbtionFactor = core.knockbackFactor * (1 - (rules.stable?.resistance ?? 0) / 100) * modelFactor(this.model, "knockback");
        const visionBonus = Math.max(0, lines.vision ?? 0) * VISION_PER_LEVEL + (rules.eagle?.vision ?? 0) / 100;
        this.baseFieldFactor = computeEffectiveFieldFactor(core.fieldFactor, this.loadout!.weapons) /
            (1 + visionBonus);
        this.definition.fieldFactor = this.viewAt(this.game.tick);
    }

    private resetDash() {
        if (this.dash?.running) this.setVelocity(0, 0);
        this.dash = null;
        this.refundedDash = undefined;
        this.dashVersion++;
    }

    private viewAt(tick: number) {
        return tick - this.stillSince >= SERVER_TPS ? this.baseFieldFactor / modelFactor(this.model, "stillVision") : this.baseFieldFactor;
    }

    public override getCollisionDamageAgainst(other: LivingEntity): number {
        if (!this.multipliers.ram || other.isProjectile() || other.isWeaponProjectile()) {
            return this.damagePerTick;
        }
        return this.ramDamage;
    }

    protected override ramFactor(): number {
        return super.ramFactor() * modelFactor(this.model, "contact") * modelFactor(this.model, "ramming");
    }

    protected override incomingFactor() {
        const directDr = this.suppressActiveDirectDr ? 1 : Math.max(0, 1 - this.activeDirectDamageReduction);
        const exposed = this.game.tick < this.programExposedUntil ? 1.15 : 1;
        return directDr * exposed * (this.dash?.damageFactor ?? 1) * (this.beacon?.factor ?? 1) * (this.spiral?.incomingFactor?.(this.game.tick) ?? 1);
    }

    public setBeacon(light?: TankBody["beacon"]) {
        this.beacon = light;
        this.effects.setFellowship(light?.damage ?? 0, this.game.tick);
    }

    /** Other talents on the same living tank. A skill takes its new values when it is ready next. */
    public setTalents(ids: readonly string[]) {
        const talents = talentEffects(ids);
        this.loadout!.talents = [...ids];
        this.applyTalentRules(talents);
        this.physicsData.absorbtionFactor = this.isInvulnerable ? 0 : this.definition.absorbtionFactor;
        this.cameraEntity.setFieldFactor(this.definition.fieldFactor);
        this.applyStatTuple(talentStats(ids));
        const boosts = JSON.stringify([talents.active, talents.passive, this.coreTemper]), kit = getCoreKit(this.coreId!);
        if (boosts === this.skillBoosts || !kit) return;
        this.skillBoosts = boosts;
        const core = CORE_BY_ID[this.coreId!];
        const scaledActive = this.scaleActiveForTemper(core, boostSkill(core.activeSkill, talents.active));
        const scaledPassive = this.scalePassiveForTemper(core, boostSkill(core.passiveSkill, talents.passive));
        this.abilityController.replace(kit.createActive(scaledActive, this));
        this.passiveKitHooks = null;
        this.passiveController.attach(kit.createPassive(scaledPassive, this));
    }

    private mountedParts: ObjectEntity[] = [];
    public weaponReady: number[] = [];

    /** The steel plate, of its weapons or its core, between its hull and a body. */
    public solidAgainst(body: LivingEntity, point?: { x: number; y: number }): ShieldEntity | undefined {
        return this.plates?.solidAgainst(body, point) ?? this.shieldProvider?.solidAgainst?.(body, point);
    }

    /** Instant relocation ignores the intervening terrain. A closed gate only blocks landing inside it. */
    public blinkTo(x: number, y: number, travelling = false) {
        this.stopKitDash();
        this.clearWeaponGround(!travelling);
        this.wave = undefined;
        const { arena } = this.game, from = this.positionData.values;
        const grid = arena.domeGrid;
        const rim = grid && arena.closedGate(this) && grid.gateContact(from.x, from.y, x, y, true);
        this.positionData.x = rim ? rim.x : x;
        this.positionData.y = rim ? rim.y : y;
        this.resetContactStart();
        this.setVelocity(0, 0);
        arena.onBeaconChanged?.(this);
        return this.positionData.values;
    }

    /** Blink clamped inside arena bounds and swept from `(anchorX, anchorY)` against solid walls, water shores, and closed gates. */
    public safeBlinkTo(x: number, y: number, anchorX = this.positionData.values.x, anchorY = this.positionData.values.y) {
        const { arena } = this.game;
        const bounds = arena.arenaData.values;
        const pad = arena.ARENA_PADDING;
        const clampedX = util.constrain(x, bounds.leftX - pad, bounds.rightX + pad);
        const clampedY = util.constrain(y, bounds.topY - pad, bounds.bottomY + pad);
        this.blinkTo(clampedX, clampedY);
        resolveSolidWalls(this, anchorX, anchorY, true);
        this.positionData.x = util.constrain(this.positionData.values.x, bounds.leftX - pad, bounds.rightX + pad);
        this.positionData.y = util.constrain(this.positionData.values.y, bounds.topY - pad, bounds.bottomY + pad);
        this.plates?.syncPositions();
        this.shieldProvider?.syncPositions();
        return this.positionData.values;
    }

    private kitDash: { start: number; ticks: number; vx: number; vy: number } | null = null;

    public isKitDashing(tick = this.game.tick): boolean {
        const d = this.kitDash;
        return d !== null && tick >= d.start && tick < d.start + d.ticks;
    }

    private isKitDashLastStep(tick = this.game.tick): boolean {
        const d = this.kitDash;
        return d !== null && tick === d.start + d.ticks - 1;
    }

    /** Start a core-skill lunge using the exact wall-safe `dashPace` stride physics, returning the terrain-clamped endpoint. */
    public startKitDash(dirX: number, dirY: number, distance: number, durationTicks: number): { x: number; y: number } {
        const ticks = Math.max(2, Math.round(durationTicks));
        const len = Math.hypot(dirX, dirY);
        const ux = len > 1e-6 ? dirX / len : Math.cos(this.positionData.values.angle);
        const uy = len > 1e-6 ? dirY / len : Math.sin(this.positionData.values.angle);
        const meanSpeed = Math.max(0, distance) / ticks;
        const tick = this.game.tick;
        this.dash?.stop();
        this.wave = undefined;
        this.kitDash = { start: tick + 1, ticks, vx: ux * meanSpeed, vy: uy * meanSpeed };
        this.stillSince = tick;
        this.hasMovedSinceSpawn = true;
        this.lastMoveDirX = ux;
        this.lastMoveDirY = uy;
        return dashEndpoint(this, { x: ux * meanSpeed, y: uy * meanSpeed }, ticks);
    }

    public stopKitDash(): void {
        if (!this.kitDash) return;
        const active = this.isKitDashing();
        this.kitDash = null;
        if (active) this.setVelocity(0, 0);
    }

    public travelTo(x: number, y: number) {
        this.game.entities.programGravity?.clear(this);
        this.programCurses?.clear();
        this.travelVersion++;
        this.blinkTo(x, y, true);
        this.inputs.movement.set({ x: 0, y: 0 });
        this.game.arena.updateShelter?.(this, this.game.tick);
        this.plates?.syncPositions();
        this.shieldProvider?.syncPositions();
        this.abilityController.onTravel(this.game.tick);
        this.clearDuel();
        LivingEntity.anthillHooks?.clearOwner(this);
        for (const part of this.children) if (part instanceof Barrel) part.interrupt();
        // Clearing the cages first frees their slots without starting the death timers.
        for (const shot of TankBody.travelProjectiles.get(this.cameraEntity) ?? []) {
            if (shot.isDrone()) shot.destroy(false);
            else if (shot instanceof Harpoon) shot.cutLine();
        }
        // Restore program uses after the departing summons have vacated their slots.
        if (this.programRunners) {
            for (let i = 0; i < this.programRunners.length; i++) this.programRunners[i].onTravel();
        }
        this.game.removeTether(this);
        for (const line of this.game.activeTethers.slice()) if (line.target === this) line.onTargetTravel?.();
    }

    public expeditionSwap(loadout: CompactLoadout & { temper?: number }, build: number, level: number, sameUnit: boolean) {
        const old = this.loadout!.weapons;
        const ready = loadout.weapons.map(weapon => {
            if (!sameUnit) return this.game.tick + 63;
            if (weapon.kind === "etched" && weapon.instanceId) {
                const i = old.findIndex(w => w.kind === "etched" && w.instanceId === weapon.instanceId);
                if (i < 0) return this.game.tick + 63;
                const unchanged = old[i].mount === weapon.mount && old[i].aim === weapon.aim && sameEtchedProgram(old[i].etched, weapon.etched);
                return unchanged ? (this.weaponReady[i] ?? 0) : this.game.tick + 63;
            }
            const i = old.findIndex(w => w.kind === weapon.kind && w.rarity === weapon.rarity &&
                w.mount === weapon.mount && w.aim === weapon.aim);
            return i < 0 ? this.game.tick + 63 : this.weaponReady[i] ?? 0;
        });
        const ratio = this.healthData.health / this.healthData.maxHealth;
        this.cameraEntity.setLevel(level);
        if (sameUnit) {
            this.applyLoadout(loadout, build, true);
        } else {
            if (loadout.temper !== undefined) this.coreTemper = clampCoreTemper(loadout.temper);
            this.resetDash(); // Another unit can have the same core type.
            this.hotSwapLoadout(loadout, build);
        }
        this.healthData.health = this.healthData.maxHealth * ratio;
        this.weaponReady = ready;
    }

    /**
     * Apply 8 stat points in diep key 1..8 order (shared StatTuple order) immediately,
     * scaling current HP proportionally to any maxHealth change.
     */
    public applyStatTuple(stats: readonly number[]): void {
        const camera = this.cameraEntity;
        if (!Entity.exists(camera)) return;
        for (let sharedIdx = 0; sharedIdx < StatCount; ++sharedIdx) {
            const serverStat = (StatCount - 1 - sharedIdx) as Stat;
            camera.cameraData.statLevels[serverStat] = stats[sharedIdx] ?? 0;
        }
        camera.cameraData.statsAvailable = 0;
        this.calculateStatData();
    }

    /**
     * Sandbox live hot-swap loadout (docs/plan/05-modes.md):
     * - Preserves exact world position (x, y) and facing angle
     * - Restores full HP unless the locked share changes
     * - Clears effects, immunities, and passive accumulators except continuing Frenzy
     * - Removes all skill products (deployables, decoys, shields, forcefield, tethers, drones/minions/traps/skill projectiles)
     * - Resets active cooldowns/charges and passive state cleanly
     * - Applies the new loadout's talents
     * - Does NOT re-grant spawn protection
     */
    public hotSwapLoadout(loadout: CompactLoadout, buildId: number): void {
        const savedX = this.positionData.values.x;
        const savedY = this.positionData.values.y;
        const savedAngle = this.positionData.values.angle;
        const locked = this.lockedHealth, ratio = this.healthData.health / this.healthData.maxHealth;
        const nowTick = this.game.tick;

        // 1. Clean up old active & passive controllers (removes tethers, shields, beacons, mounted turret, etc.)
        this.abilityController.detach();
        this.passiveController.detach();

        // 2. Immediately remove any remaining deployables owned by this tank
        if (this.activeDeployables.length > 0) {
            const snapshot = this.activeDeployables.slice();
            this.activeDeployables.length = 0;
            for (let i = 0; i < snapshot.length; i++) {
                const dep = snapshot[i];
                if (dep.expire) dep.expire("manual", false);
                else dep.onOwnerGone();
            }
        }

        // 3. Immediately remove owned detached entities (drones, minions, traps, bullets, skill projectiles, decoys)
        for (let id = 0; id <= this.game.entities.lastId; ++id) {
            const ent = this.game.entities.inner[id];
            if (!Entity.exists(ent) || ent === this || !ObjectEntity.isObject(ent) || ent.isChild) continue;
            if (ent.relationsData.values.owner !== this) continue;
            if (ent.isDeployable() || ent.isSkillDamageSource() || ent.isWeaponProjectile()) {
                ent.destroy(false);
            }
        }

        // 4. Reset status effects, passive accumulators, timers, and combat hooks (no spawn protection granted)
        LivingEntity.anthillHooks?.clearOwner(this);
        clearOwnerDendroCores(this.game, this);
        const phase = this.dash && this.coreId === loadout.core ? Math.min(this.dash.phaseEnd - nowTick, this.effects.getRemainingTicks("phase", nowTick)) : 0;
        this.game.entities.programGravity?.clear(this);
        this.programCurses?.clear();
        this.effects.clearAll(nowTick, true);
        clearElementState(this);
        if (phase > 0) this.applyEffect("phase", { durationSec: phase / SERVER_TPS });
        this.tempInvulnerableUntilTick = 0;
        this.stopKitDash();
        this.activeDirectDamageReduction = 0;
        this.suppressActiveDirectDr = false;
        this.reviveProvider = null;
        this.forcefieldProvider = null;
        this.spawnProtected = false;
        this.lastWeaponFireTick = -1;
        this.lastSkillUseTick = -1;
        this.lastNonPoisonDamageTick = -1;
        this.inputs.resetAbilityEdges();

        // 5. Rebuild tank body, weapons, emblem, and fresh active/passive kits
        this.applyLoadout(loadout, buildId);
        this.healthData.health = this.healthData.values.maxHealth * (locked === this.lockedHealth ? 1 : ratio);

        // 6. Restore exact world position & facing and resync shields/sandbox toggles
        this.positionData.x = savedX;
        this.positionData.y = savedY;
        this.positionData.angle = savedAngle;
        this.shieldProvider?.syncPositions();
        this.syncFlashAndDamageReduction();
        if (this.sandboxNoCooldown) {
            this.abilityController.resetCooldowns(nowTick);
            this.passiveController.resetCooldowns(nowTick);
        }
    }

    /**
     * Whether this specific TankBody life is still alive and owns its camera so it may receive score.
     * Prevents posthumous kills or shape kills (after death or after respawning into a new life)
     * from adding score to a dead life or leaking into the next life (docs/plan/05-modes.md).
     */
    public isAliveForScoring(): boolean {
        return (
            this.hash !== 0 &&
            !this.deletionAnimation &&
            this.healthData.values.health > 0.0001 &&
            Entity.exists(this.cameraEntity) &&
            this.cameraEntity.cameraData.values.player === this
        );
    }

    /** See LivingEntity.onKill */
    public onKill(entity: LivingEntity, weapon: LivingEntity) {
        if (this.isAliveForScoring() && entity !== this) {
            const reward = this.game.arena?.getKillScoreReward
                ? this.game.arena.getKillScoreReward(entity)
                : entity.scoreReward;
            if (reward > 0) {
                this.cameraEntity.addScore(reward);
            }
        }

        const client = this.cameraEntity.getClient();
        if (client && entity !== this && !this.game.arena?.suppressesPersonalKillToast) {
            if (entity.nameData && !(entity.nameData.values.flags & NameFlags.hiddenName)) {
                client.notify(
                    JSON.stringify({ victim: entity.nameData.values.name || "" }),
                    0x000000,
                    5000,
                    SERVER_NOTIFICATION_IDS.KILL
                );
            }
        }

        // TODO(ABC):
        // This is actually not how necromancers claim squares.
        if (entity.arenaMobID === "square" && this.definition.flags.canClaimSquares && this.barrels.length) {
            // If can claim, pick a random barrel that has drones it can still shoot, then shoot
            const MAX_DRONES_PER_BARREL = 11 + this.cameraEntity.cameraData.values.statLevels.values[Stat.Reload];
            const barrelsToShoot = this.barrels.filter((e) => e.definition.bullet.type === "necrodrone" && e.droneCount < MAX_DRONES_PER_BARREL);

            if (barrelsToShoot.length) {
                const barrelToShoot = util.randomFrom(barrelsToShoot);

                // No destroy it on the next tick to make it look more like the way diep does it.
                entity.destroy(true);
                if (entity.deletionAnimation) {
                    entity.deletionAnimation.frame = 0;
                    entity.styleData.opacity = 1;
                    entity.healthData.flags = HealthFlags.hiddenHealthbar
                }

                const sunchip = NecromancerSquare.fromShape(barrelToShoot, this, this.definition, entity as AbstractShape);
            }
        }
    }

    /** Synchronize flashing style flag and damageReduction from spawnProtected, tempInvulnerability, godmode, and sandboxGodMode. */
    private syncFlashAndDamageReduction(): void {
        const flashing = this.spawnProtected || this.isTempInvulnerable();
        if (flashing) this.styleData.flags |= StyleFlags.isFlashing;
        else this.styleData.flags &= ~StyleFlags.isFlashing;
        this.damageReduction = this.isInvulnerable || this.sandboxGodMode || flashing ? 0.0 : 1.0;
    }

    /** Toggle Sandbox `ct_god`: takes 0 damage & blocks debuffs, still pushed by knockback, visible overhead marker. */
    public setSandboxGodMode(enabled: boolean): void {
        this.sandboxGodMode = enabled;
        if (enabled) {
            this.nameData.flags |= NameFlags.godMode;
        } else {
            this.nameData.flags &= ~NameFlags.godMode;
        }
        this.syncFlashAndDamageReduction();
    }

    public override isSandboxGodMode(): boolean {
        return this.sandboxGodMode;
    }

    /** Toggle Sandbox `ct_nocd`: immediately clears active/passive cooldowns & refills charges without altering active durations. */
    public setSandboxNoCooldown(enabled: boolean): void {
        this.sandboxNoCooldown = enabled;
        if (enabled) {
            const now = this.game.tick;
            this.abilityController.resetCooldowns(now);
            this.passiveController.resetCooldowns(now);
            this.dash?.refill();
        }
    }

    /** See TankBody.isInvulnerable */
    public setInvulnerability(invulnerable: boolean) {
        this.spawnProtected = false;

        if (this.isInvulnerable === invulnerable) {
            this.syncFlashAndDamageReduction();
            return;
        }

        this.isInvulnerable = invulnerable;
        this.physicsData.absorbtionFactor = invulnerable ? 0.0 : this.definition.absorbtionFactor;
        this.syncFlashAndDamageReduction();
    }

    /** Whether spawn protection (flashing invulnerability) is currently active. */
    public override stopsAtWater(): boolean { return true; }

    public override isSpawnProtected(): boolean {
        return this.spawnProtected;
    }

    /** Whether temporary skill/passive invulnerability (e.g. Mender Revive) is active. */
    public isTempInvulnerable(): boolean {
        return this.tempInvulnerableUntilTick > 0 && this.game.tick < this.tempInvulnerableUntilTick;
    }

    /** Grant temporary flashing invulnerability that does not break on movement or firing. */
    public grantTempInvulnerability(durationTicks: number): void {
        if (durationTicks <= 0) return;
        this.tempInvulnerableUntilTick = Math.max(this.tempInvulnerableUntilTick, this.game.tick + Math.round(durationTicks));
        this.syncFlashAndDamageReduction();
    }

    /** Ends spawn protection immediately (called on move, fire, skill use, or after 15s). */
    public breakSpawnProtection(): void {
        if (this.spawnProtected) {
            this.spawnProtected = false;
            this.syncFlashAndDamageReduction();
        }
    }

    /** Hook for #12 AbilityController: using a skill ends spawn protection and resets stealth timers. */
    public onSkillUsed(): void {
        this.lastSkillUseTick = this.game.tick;
        this.breakSpawnProtection();
        this.spiral?.onSkillUsed?.(this.game.tick);
    }

    /**
     * Sole public firing hook for stealth-break rules (Crisis Prowl, future Tick Emergency Cloak, etc.).
     *
     * What counts as firing (docs/plan/04-cores.md):
     * - Any emitter attached to this TankBody emitting a projectile or unit: main/secondary cannons,
     *   thrusters, mounted auto-turrets (both autonomous and manual shots), drone bays, auto-drone bays,
     *   and factory minion spawners.
     * - Holding the fire button (left-click / Space / E auto-fire) while weapons can fire.
     *
     * What does NOT count:
     * - Already-deployed drones or factory minions attacking or firing their own detached barrels.
     * - Detached projectile sub-barrels (rocket exhaust, skimmer sub-barrels).
     * - Body ramming / collision damage.
     */
    public onWeaponFired(): void {
        this.lastWeaponFireTick = this.game.tick;
        this.weaponFireSeq++;
        this.breakSpawnProtection();
        this.passiveController.onWeaponFired(this.game.tick);
    }

    /** Counts actual launches, not held inputs. All mounted emitters share the same sequence. */
    public talentShot(): void {
        const tick = this.game.tick, burst = this.talents?.burst;
        const pause = tick - this.lastShot;
        this.lastShot = tick;
        if (burst && pause >= burst.delay * 25) this.burstShots = burst.shots;
        else this.burstShots = Math.max(0, this.burstShots - 1);
        this.spiral?.onShot?.(tick);
    }

    public reloadRate(index: number): number {
        const tick = this.game.tick;
        const spiral = this.spiral?.reloadRate?.(index, tick) ?? 1;
        const kitReload = (this.activeKitHooks?.reloadBonus?.(index, tick) ?? 0) +
            (this.passiveKitHooks?.reloadBonus?.(index, tick) ?? 0);
        const t = this.talents;
        if (!t) return Math.max(0.2, 1 + kitReload) * spiral;
        let rate = this.burstShots && t.burst ? t.burst.reload : 0;
        if (t.hot && tick < this.hotUntil) rate += t.hot.reload;
        if (t.edgerunner) rate += this.effects.summary.frenzyStacks * t.edgerunner.reload;
        if (t.mount && tick - this.stillSince >= t.mount.delay * 25) rate += t.mount.reload;
        const kind = this.loadout?.weapons[index]?.kind;
        if (t.hive && (kind === "dronebay" || kind === "autodrone" || kind === "factory" || kind === "beastcage")) rate += t.hive.reload;
        return Math.max(0.2, 1 + rate / 100 + kitReload) * (tick < this.drumUntil ? 1 + this.drumStacks * this.drumShare : 1) * spiral;
    }

    private get moduleActive() {
        const state = this.effects.summary;
        return this.hash && !this.deletionAnimation && this.healthData.health > 0 && state.canTriggerPassives && !state.isPacified;
    }

    private clearDuel() {
        if (this.duelLine) {
            this.game.dropTether(this.duelLine);
            this.duelLine = null;
        }
        this.opponent = null;
    }

    private resetPitModules() {
        this.clearDuel();
        this.drumShare = this.drumStacks = this.drumUntil = this.fangShare = this.duelShare = 0;
        this.healed.length = 0;
    }

    private resetBodyCount() {
        this.bodyCountDamage = 0;
        this.bodyCountNextTick = -Infinity;
    }

    private get dueling() {
        const other = this.opponent;
        return other && this.game.tick < this.duelUntil && other.hash && !other.deletionAnimation && other.healthData.health > 0;
    }

    public duelDefenseFactor(source: LivingEntity | null, options?: ReceiveDamageOptions) {
        return this.dueling && this.moduleActive && (options?.sourceActor?.ownerTank ?? source?.duelOwner) === this.opponent
            ? 1 - this.duelShare : 1;
    }

    private canDuel(unit: LivingEntity) {
        return this.moduleActive && unit !== this && !unit.isProjectile() &&
            (unit.isDummy() || unit.countsAsKill() && !!(unit.entityTags & (EntityTags.isTank | EntityTags.isMob)));
    }

    /** What `duelFactor()` is about to return, without choosing an opponent. */
    public peekDuelFactor(unit: LivingEntity, hit: boolean) {
        return this.duelShare && this.canDuel(unit) && (this.dueling ? this.opponent === unit : hit) ? 1 + this.duelShare : 1;
    }

    public duelFactor(unit: LivingEntity, hit: boolean) {
        if (!this.canDuel(unit)) return 1;
        if (!this.dueling) this.clearDuel();
        if (hit && (!this.opponent || this.opponent === unit)) {
            if (!this.opponent) this.duelLine = this.game.addTether(this, unit, TetherKind.Duel, 0xc7455a);
            this.opponent = unit;
            this.duelUntil = this.game.tick + 125;
        }
        return this.opponent === unit ? 1 + this.duelShare : 1;
    }

    /** Restores a share of its health, but all Repair Beams together no more than `cap` a second. */
    public mend(share: number, cap: number) {
        const { tick } = this.game;
        this.mendLeft = Math.min(cap, this.mendLeft + cap * (tick - this.mendedAt) / SERVER_TPS);
        this.mendedAt = tick;
        const given = Math.min(share, this.mendLeft);
        if (healTank(this, given * this.healthData.values.maxHealth) > 0) this.mendLeft -= given;
    }

    public healFang(victim: LivingEntity, amount: number, rarity: Rarity) {
        const { health, maxHealth } = this.healthData.values, tick = this.game.tick;
        if (!this.moduleActive || health >= maxHealth || victim.isDummy() || victim.isProjectile() && !victim.isDrone()) return;
        const pvpHit = this.game.arena.playerDamage && victim.relationsData.values.team?.cameraData, drone = victim.combatScale;
        const scale = pvpHit ? 1 / (TankBody.isTank(victim) ? victim.hullScale : this.multipliers.penetration[drone && "weapon" in drone ? drone.weapon : rarity])
            : pvp.damage[rarity] / this.multipliers.damage[rarity];
        while (this.healed.length && this.healed[0].tick <= tick - SERVER_TPS) this.healed.shift();
        const left = .02 - this.healed.reduce((sum, h) => sum + h.share, 0);
        const share = Math.min(left, amount * scale * this.hullScale * this.fangShare / maxHealth, 1 - health / maxHealth);
        if (share <= 0) return;
        healTank(this, share * maxHealth);
        const last = this.healed[this.healed.length - 1];
        if (last?.tick === tick) last.share += share;
        else this.healed.push({ tick, share });
    }

    public override getBaseDefensePoints(): number {
        const t = this.talents;
        const temperDp = this.coreId ? temperBaseDpBonus(CORE_BY_ID[this.coreId], this.coreTemper, this.isPvpMode()) : 0;
        return this.baseDefensePoints + temperDp + (t?.armor?.dp ?? 0)
            + (t?.hold && this.game.tick - this.stillSince >= t.hold.delay * 25 ? t.hold.dp : 0)
            + (this.game.tick < this.lastStandUntil ? t?.lastStand?.dp ?? 0 : 0)
            + (this.spiral?.defensePoints?.(this.game.tick) ?? 0);
    }

    protected override talentRegen(): number {
        const extra = this.beacon && this.naturalRegen ? this.healthData.maxHealth * this.beacon.regen / SERVER_TPS : 0;
        const spiralMul = this.spiral?.regenFactor?.(this.game.tick) ?? 1;
        return this.regenPerTick * this.repairBoost() * spiralMul + extra;
    }

    private repairBoost(): number {
        const team = this.relationsData.values.team;
        if (!team || team === this) return 1;
        for (const client of this.game.clients) {
            const other = client.camera?.cameraData.values.player;
            if (!TankBody.isTank(other) || other === this || other.relationsData.values.team !== team ||
                other.healthData.values.health <= 0 || other.deletionAnimation) continue;
            const repair = this.talents?.repair ?? other.talents?.repair;
            if (repair && Math.hypot(this.positionData.values.x - other.positionData.values.x,
                this.positionData.values.y - other.positionData.values.y) <= repair.range) return 1 + repair.regen / 100;
        }
        return 1;
    }

    private talentSpeed(tick: number): number {
        const t = this.talents, summary = this.effects.summary;
        const spiral = this.spiral?.speedFactor?.(tick) ?? 1;
        const ignoreSlow = Boolean(this.activeKitHooks?.ignoreSlow?.(tick) || this.passiveKitHooks?.ignoreSlow?.(tick));
        const kitDelta = (this.activeKitHooks?.moveSpeedDelta?.(tick) ?? 0) + (this.passiveKitHooks?.moveSpeedDelta?.(tick) ?? 0);
        const kitMul = Math.max(0.15, 1 + kitDelta);
        if (!t) {
            const baseSlow = ignoreSlow ? 0 : summary.slowPenalty;
            return (1 + summary.speedBonus) * (1 - baseSlow) * kitMul * spiral;
        }
        let bonus = 0;
        if (t.edgerunner) bonus += summary.frenzyStacks * t.edgerunner.speed;
        if (t.sprint && tick - Math.max(this.equippedTick, this.lastWeaponFireTick) >= t.sprint.delay * 25) bonus += t.sprint.speed;
        if (t.dodge && this.lastDamageTick >= this.equippedTick && tick - this.lastDamageTick < t.dodge.duration * 25) bonus += t.dodge.speed;
        if (t.lunge && this.lastSkillUseTick >= this.equippedTick && tick - this.lastSkillUseTick < t.lunge.duration * 25) bonus += t.lunge.speed;
        const slow = ignoreSlow ? 0 : summary.slowPenalty * (1 - (t.winter?.resistance ?? 0) / 100);
        return (1 + bonus / 100) * (1 + summary.speedBonus) * (1 - slow) * modelFactor(this.model, "speed") * kitMul * spiral;
    }

    public override getMeterWeaponIndex(): number {
        return this.bodyModuleWeaponIndex;
    }

    public override canReceiveElements(): boolean {
        return (
            !this.inTransit &&
            !this.deletionAnimation &&
            this.hash !== 0 &&
            this.healthData.values.health > 0.0001 &&
            this.damageReduction > 0 &&
            !this.isPhased() &&
            !this.isSpawnProtected() &&
            !this.isTempInvulnerable() &&
            !this.sandboxGodMode &&
            !(this._effects !== null && this._effects.summary.isPacified)
        );
    }

    public override getElementWeaponId(): string | null {
        return this.bodyModuleWeaponIndex >= 0
            ? (this.loadout?.weapons[this.bodyModuleWeaponIndex]?.kind ?? null)
            : null;
    }

    public override getElementRarity(): number {
        return this.bodyModuleWeaponIndex >= 0
            ? (this.loadout?.weapons[this.bodyModuleWeaponIndex]?.rarity ?? this.skillRarity)
            : this.skillRarity;
    }

    /**
     * Skill knockback on tanks scales by the target core's knockback factor (`absorbtionFactor`:
     * Shell 0.6, Ammit 0.5, Bagliore 0.7, light/medium 1.0; 0 during invulnerability/spawn protection).
     * Drones and deployables inherit LivingEntity's unscaled impulse (docs/plan/04-cores.md).
     */
    public get externalKnockbackFactor() {
        if (this.dash?.running || this.isKitDashing() || this.isSpawnProtected() || this.isTempInvulnerable() || this.isInvulnerable) return 0;
        return this.physicsData.values.absorbtionFactor;
    }

    public override applyExternalKnockback(vx: number, vy: number): void {
        const factor = this.externalKnockbackFactor;
        if (factor <= 0) return;
        this.velocity.add({ x: vx * factor, y: vy * factor });
    }

    private wave?: { x: number; y: number; left: number };
    private waveTick = -1;

    /** A single impact spends its impulse over several frames, sharing the drive limit with other forces. */
    public sonicPush(angle: number, strength: number) {
        this.wave = { x: Math.cos(angle), y: Math.sin(angle), left: strength };
        this.pushWave();
    }

    private pushWave() {
        const wave = this.wave;
        if (!wave || this.waveTick === this.game.tick) return;
        this.waveTick = this.game.tick;
        const drive = this.cameraEntity.cameraData.values.movementSpeed;
        if (drive <= 0 || this.isPhased() || this.effects.summary.isPacified || this.dash?.running) {
            this.wave = undefined;
            return;
        }
        const part = Math.min(wave.left / drive, EXPEDITION.maxPush);
        const x = part * wave.x, y = part * wave.y;
        this.game.arena.push(this, { x, y });
        wave.left -= drive * part;
        if (wave.left <= .0001) this.wave = undefined;
    }

    public override drag(vx: number, vy: number) {
        if (!this.dash?.running && !this.isKitDashing()) super.drag(vx, vy);
    }

    public override addVelocity(angle: number, magnitude: number) {
        if (!this.dash?.running && !this.isKitDashing()) super.addVelocity(angle, magnitude);
    }

    public override addContactKnockback(vx: number, vy: number): void {
        if (!this.dash?.running && !this.isKitDashing()) super.addContactKnockback(vx, vy);
    }

    /** Stride velocity during a talent dash or core kit dash. */
    public get dashStride(): { x: number; y: number } | undefined {
        const tick = this.game.tick;
        if (this.isKitDashing(tick)) {
            const d = this.kitDash!;
            const pace = dashPace(tick - d.start, d.ticks);
            return { x: d.vx * pace, y: d.vy * pace };
        }
        return this.dash?.running ? this.dash.stride : undefined;
    }

    public polymorph(until: number) {
        this.cubeUntil = until;
        this.setCube(true);
    }

    private setCube(on: boolean) {
        this.effects.setPolymorphed(on, this.game.tick);
        this.physicsData.sides = on ? 4 : this.definition!.sides;
        this.physicsData.size = on ? 29 : this.baseSize * this.scaleFactor;
        this.setWeaponsStowed(!this.weaponsEnabled);
    }

    public get polymorphed() { return !!this.cubeUntil; }

    /** Whether barrels/turrets may fire this tick (blocked by Levitate or stowed weapons). */
    public canFireWeapons(): boolean {
        return !this.inTransit && this.weaponsEnabled && this.effects.summary.canFire;
    }

    /**
     * Stow or restore all conventional mounted weapons (used by #17 Lynx Ferocity and future Loki).
     * Disables conventional barrel/turret firing (`weaponsEnabled = !stowed`) and hides conventional
     * weapon visuals (`StyleFlags.isVisible`), while keeping hull spikes, core emblem, and
     * already-deployed drones/minions active.
     */
    public setWeaponsStowed(stowed: boolean): void {
        this.weaponsEnabled = !stowed;
        for (let i = 0; i < this.weaponVisuals.length; i++) {
            const part = this.weaponVisuals[i];
            if (!Entity.exists(part)) continue;
            if (stowed || this.cubeUntil) {
                part.styleData.flags &= ~StyleFlags.isVisible;
            } else {
                part.styleData.flags |= StyleFlags.isVisible;
            }
        }
    }

    public override onActiveDamaged(
        amount: number,
        preMitigationDamage: number,
        source: LivingEntity | null,
        sourceActor: CombatActorRef | null,
        isPoison: boolean,
        isSkill: boolean,
        isReflected: boolean
    ): void {
        this.abilityController.onDamaged({
            amount,
            preMitigationDamage,
            source,
            sourceActor,
            isPoison,
            isSkill,
            isReflected,
            tick: this.game.tick,
        });
    }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, sourceActor: CombatActorRef | null, isPoison: boolean): void {
        if (amount > 0 && sourceActor && sourceActor.ownerTank !== this) {
            this.lastCombatTick = this.game.tick;
            this.lastProgramCombatTick = this.game.tick;
        }
        this.passiveController.onDamaged({ amount, source, sourceActor, isPoison, tick: this.game.tick });
        this.spiral?.onDamaged?.(amount, source, sourceActor, isPoison, this.game.tick);
    }

    private applyKillBonuses(combatTarget: boolean): void {
        const tick = this.game.tick;
        if (combatTarget && this.drumShare && this.moduleActive) {
            this.drumStacks = tick < this.drumUntil ? Math.min(5, this.drumStacks + 1) : 1;
            this.drumUntil = tick + 150;
        }
        if (this.talents?.hot) this.hotUntil = tick + this.talents.hot.duration * 25;
        if (combatTarget && this.dash) this.dash.onKill(tick);
        const recycle = this.talents?.recycle;
        const hp = this.healthData.values;
        if (this.talents?.edgerunner && this.lockedHealth > 0 && hp.health > 0 && !this.deletionAnimation) this.applyEffect("frenzy");
        if (recycle && hp.health > 0) this.healthData.health = Math.min(hp.maxHealth, hp.health + hp.maxHealth * recycle.heal / 100);
        if (combatTarget) {
            this.activeKitHooks?.onKillOrBodyCount?.(tick);
            this.passiveKitHooks?.onKillOrBodyCount?.(tick);
        }
    }

    private recordBodyCountDamage(victim: LivingEntity, amount: number, rule: { readonly units: number; readonly cooldown: number }): void {
        if (amount <= 0 || !this.hash || this.deletionAnimation || this.healthData.values.health <= 0.0001) return;
        if (victim === this || victim.isProjectile() || victim.isShield() || victim.isDeployable()) return;
        const myTeam = this.relationsData.values.team;
        if (myTeam && victim.relationsData.values.team === myTeam) return;
        if (!victim.isDummy() && !(victim.countsAsKill() && (victim.entityTags & (EntityTags.isTank | EntityTags.isMob)))) return;
        const threshold = rule.units * this.multipliers.damage[this.skillRarity];
        if (threshold <= 0) return;
        const tick = this.game.tick;
        this.bodyCountDamage += amount;
        if (tick < this.bodyCountNextTick) {
            if (this.bodyCountDamage > threshold) this.bodyCountDamage = threshold;
            return;
        }
        if (this.bodyCountDamage < threshold) return;
        this.bodyCountDamage = Math.min(threshold, this.bodyCountDamage - threshold);
        this.bodyCountNextTick = tick + Math.round(rule.cooldown * SERVER_TPS);
        this.applyKillBonuses(true);
        const client = this.cameraEntity.getClient();
        if (client) {
            this.game.emitVisualEvent(
                {
                    kind: VisualEventKind.BlinkFlash,
                    x: this.positionData.values.x,
                    y: this.positionData.values.y,
                    radius: this.physicsData.values.size * 1.45,
                    color: 0xff2b75,
                    durationMs: 260,
                },
                undefined,
                this,
                [client],
            );
        }
    }

    public override onPassiveDealDamage(
        victim: LivingEntity,
        amount: number,
        source: LivingEntity | null,
        isWeapon: boolean,
        isSkill: boolean,
        isPoison: boolean
    ): void {
        if (this.capacitors && isWeapon && !isSkill && !isPoison && source && source.getMeterWeaponIndex() >= 0 &&
            !victim.isShield() && (!victim.isProjectile() || victim.isDrone())) this.capacitors.hit(source, this.game.tick);
        if (this.programRunners !== null) {
            if (amount > 0 && victim !== this && !victim.isShield() && (!victim.isProjectile() || victim.isDrone())) {
                this.lastProgramCombatTick = this.game.tick;
            }
            if (isWeapon && !isSkill && !isPoison && source && source.getMeterWeaponIndex() >= 0 &&
                !victim.isShield() && (!victim.isProjectile() || victim.isDrone())) {
                for (let i = 0; i < this.programRunners.length; i++) {
                    this.programRunners[i].onTankDealDamage(source, this.game.tick);
                }
            }
        }
        const bodyCount = this.talents?.bodycount;
        if (bodyCount) this.recordBodyCountDamage(victim, amount, bodyCount);
        this.passiveController.onDealDamage({ victim, amount, source, isWeapon, isSkill, isPoison, tick: this.game.tick });
        this.spiral?.onDealDamage?.(victim, amount, source, isWeapon, isSkill, isPoison, this.game.tick);
    }

    public override onPassiveKill(victim: LivingEntity, attribution: KillAttribution): void {
        const combatTarget = Boolean(victim.countsAsKill() && (victim.entityTags & (EntityTags.isTank | EntityTags.isMob)));
        if (combatTarget) {
            if ((victim.entityTags & EntityTags.isTank) !== 0) {
                this.merit += 200;
            } else if ((victim.entityTags & EntityTags.isMob) !== 0) {
                if (victim.isExpeditionBoss()) {
                    this.merit += 1000;
                } else {
                    this.merit += (victim as Mob).isElite ? 100 : 20;
                }
            }
        }
        this.applyKillBonuses(combatTarget);
        this.passiveController.onKill({ victim, attribution, tick: this.game.tick });
        this.spiral?.onKill?.(victim, attribution, this.game.tick);
        if (combatTarget && this.loadout?.weapons.length) {
            const client = this.cameraEntity?.getClient();
            if (client) {
                const weaponIdx = attribution.weapon?.getMeterWeaponIndex?.() ?? -1;
                const directInst = weaponIdx >= 0 ? this.loadout.weapons[weaponIdx]?.instanceId : undefined;
                const targetInst = directInst ?? this.loadout.weapons.find((w) => !!w.instanceId)?.instanceId;
                if (targetInst) client.creditStatTrakKill(targetInst);
            }
        }
    }

    public override onPassiveDeath(killer: LivingEntity | null, attribution: KillAttribution): void {
        this.travelVersion++;
        this.clearWeaponGround();
        LivingEntity.anthillHooks?.clearOwner(this);
        this.capacitors = undefined;
        this.overheaters.length = 0;
        this.clearRecasters();
        this.merit = 0;
        this.programExposedUntil = 0;
        this.wave = undefined;
        this.stopKitDash();
        this.resetBodyCount();
        this.effects.clearFrenzy(this.game.tick);
        this.passiveController.onDeath({ killer, attribution, tick: this.game.tick });
    }

    /** See LivingEntity.receiveDamage */
    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions): void {
        if (this.inTransit || this.isTempInvulnerable() || this.sandboxGodMode) return;

        if (amount > 0 && this.damageReduction !== 0 && !this.effects.summary.isPhased) {
            if (this.game.tick !== this.lastDamageTick && this.styleData.values.opacity < 1) {
                this.styleData.opacity += visibilityRateDamage;
            }

            if (this.styleData.values.opacity > 1) this.styleData.opacity = 1;
        }

        if (!options?.isContact) amount *= this.duelDefenseFactor(source, options);
        const suppressDirectDr = Boolean(options?.isPoison || options?.isReactionPeriodic);
        if (suppressDirectDr) this.suppressActiveDirectDr = true;
        try {
            super.receiveDamage(source, amount, options);
        } finally {
            if (suppressDirectDr) this.suppressActiveDirectDr = false;
        }
        const stand = this.talents?.lastStand;
        const hp = this.healthData.values;
        if (stand && this.lastStandUntil < 0 && hp.health < hp.maxHealth * stand.below / 100) {
            this.lastStandUntil = this.game.tick + stand.duration * 25;
        }

    }

    public calculateStatData() {
        // Body damage
        const { level } = this.cameraEntity.cameraData.values, mode = this.multipliers;
        const health = mode.health(level);
        if (this.skillHealth !== health) {
            const ratio = health / this.skillHealth;
            this.skillHealth = health;
            // A level gain preserves broken shields, recharge progress and the fraction remaining.
            this.shieldProvider?.scaleHealth?.(ratio);
            this.forcefieldProvider?.scaleHealth?.(ratio);
        }
        const rammingStat = this.cameraEntity.cameraData.statLevels[Stat.BodyDamage];
        this.damagePerTick = (rammingStat + 5) * mode.body(level) + (this.definition.bodyDamage ?? 0);
        this.ramDamage = this.loadout
            ? tankRamDamage(level, rammingStat, this.loadout.weapons, mode).total
            : this.damagePerTick;

        // Max health
        const maxHealthCache = this.healthData.values.maxHealth;
        const isPvp = mode === pvp;
        const hpMul = (this.definition.healthMultiplier ?? 1)
            * temperHpScale(this.coreTemper, isPvp)
            * (this.spiral?.maxHealthFactor?.() ?? 1);
        const build = this.loadout;
        this.lockedHealth = build
            ? firePoints(CORE_BY_ID[build.core], level, build.talents, loadoutFP(build.weapons), this.coreTemper, isPvp).lockedHealth
            : 0;
        if (!this.lockedHealth || !this.talents?.edgerunner) this.effects.clearFrenzy(this.game.tick);
        this.healthData.maxHealth = tankMaxHealth(level, this.cameraEntity.cameraData.values.statLevels.values[Stat.MaxHealth],
            hpMul, health * mode.hull, this.lockedHealth, this.definition.maxHealth);
        this.hullScale = this.healthData.maxHealth / tankMaxHealth(DEFAULT_TANK_LEVEL,
            this.cameraEntity.cameraData.values.statLevels.values[Stat.MaxHealth], hpMul, pvp.health(DEFAULT_TANK_LEVEL),
            this.lockedHealth, this.definition.maxHealth);
        if (this.healthData.values.health === maxHealthCache) this.healthData.health = this.healthData.maxHealth; // just in case
        else if (maxHealthCache > 0 && this.healthData.values.maxHealth !== maxHealthCache) {
            this.healthData.health *= this.healthData.values.maxHealth / maxHealthCache
        }

        // Regen
        this.regenPerTick = (this.healthData.values.maxHealth * 4 * this.cameraEntity.cameraData.values.statLevels.values[Stat.HealthRegen] + this.healthData.values.maxHealth) / 25000;

        // Reload
        this.reloadTime = 15 * Math.pow(0.914, this.cameraEntity.cameraData.values.statLevels.values[Stat.Reload]);

        // Movement speed (base saved before status effect speed/slow multipliers)
        this.baseMovementSpeed =
            this.definition.speed * 2.55 * Math.pow(1.07, this.cameraEntity.cameraData.values.statLevels.values[Stat.MovementSpeed]) / Math.pow(1.015, this.cameraEntity.cameraData.values.level - 1);
        this.cameraEntity.cameraData.movementSpeed = this.baseMovementSpeed * this.talentSpeed(this.game.tick);

        for (const barrel of this.barrels) barrel.calculateStatData();
        for (const turret of this.autoTurrets) {
            turret.reloadTime = this.reloadTime;
            turret.turret.calculateStatData();
        }
        this.plates?.syncPositions();
        this.shieldProvider?.syncPositions();
    }

    /** See LivingEntity.onDeath */
    public onDeath(killer: LivingEntity) {
        const client = this.cameraEntity.getClient();
        if (!client) return this.cameraEntity.delete();
        if (!(this.cameraEntity.cameraData.player === this)) return;
        this.cameraEntity.spectatee = Entity.exists(killer) ? killer : null;
        const credit = killer !== this && killer.isProjectile() ? killer.duelOwner : killer;
        this.cameraEntity.cameraData.killedBy =
            (killer !== this ? credit.nameData?.values.name : "") ||
            this.lastKillAttribution?.killer?.name ||
            (credit.nameData && credit.nameData.values.name) ||
            "";
        this.game.arena?.onPlayerTankDied(client, this);
    }

    /**
     * Default alive-disconnect rule (docs/plan/05-modes.md):
     * - Tank disappears immediately (`destroy(false)`), cleaning up deployables/shields/skills.
     * - If damaged by an opposing player within the last 8 seconds (`ASSIST_WINDOW_TICKS`),
     *   counts as a death: attributes kill to the most recent opposing player attacker, awards
     *   assists, fires kill watchers & killer passives, and grants kill score as usual.
     * - Otherwise does NOT count as a death (no kill attribution or score awarded).
     */
    public handleOwnerDisconnect(windowTicks: number = ASSIST_WINDOW_TICKS): {
        countedAsDeath: boolean;
        attribution: KillAttribution | null;
    } {
        if (this.hash === 0 || this.deletionAnimation || this.healthData.values.health <= 0.0001) {
            return { countedAsDeath: false, attribution: null };
        }

        const selfActorKey = this.getSelfActorKey();
        const team = this.relationsData.values.team;
        const nowTick = this.game.tick;
        const rule = this.game.arena?.disconnectDeath?.(this);
        const lastEnemyPlayer = rule !== undefined ? rule?.killer : this.damageHistory.getLastPlayerAttackerWithin(
            selfActorKey,
            team,
            nowTick,
            windowTicks
        );

        let attribution: KillAttribution | null = null;
        if (lastEnemyPlayer) {
            const rawAttr = this.damageHistory.buildAttribution(
                this,
                selfActorKey,
                team,
                lastEnemyPlayer,
                lastEnemyPlayer.sourceEntity,
                nowTick,
                windowTicks
            );
            attribution = {
                ...rawAttr,
                assists: rawAttr.assists.filter((a) => Boolean(a.ownerCamera || a.ownerTank)),
            };

            this.lastKillAttribution = attribution;
            this.game.onKillAttributed?.(attribution);
            this.game.arena?.onKillAttributed?.(attribution);
            this.fireKillWatchers(attribution);

            const killerTank = attribution.killer?.ownerTank ?? null;
            if (killerTank && killerTank !== this) {
                if (Entity.exists(killerTank)) {
                    killerTank.onPassiveKill(this, attribution);
                }
                // `onKill` gates score on `isAliveForScoring()`, so dead/respawned killers get 0 score.
                killerTank.onKill(this, attribution.weapon ?? killerTank);
            }

            this.onPassiveDeath(LivingEntity.isLive(killerTank) ? killerTank : null, attribution);
        }

        this.destroy(false);
        return { countedAsDeath: !!rule || attribution !== null, attribution };
    }

    /** Destroys the tank body. Extends LivivingEntity.destroy(animate); */
    public destroy(animate=true) {
        this.travelVersion++;
        this.spiral?.onDestroy?.(this.game.tick);
        this.spiral = null;
        this.clearWeaponGround();
        LivingEntity.anthillHooks?.clearOwner(this);
        this.capacitors = undefined;
        this.overheaters.length = 0;
        this.clearRecasters();
        this.clearProgramRunners();
        this.merit = 0;
        this.programExposedUntil = 0;
        this.resetDash();
        this.resetPitModules();
        this.resetBodyCount();
        this.effects.clearFrenzy(this.game.tick);
        this.abilityController.onOwnerDeath(this.game.tick);
        this.passiveController.onOwnerDestroy();
        this.activeKitHooks = null;
        this.passiveKitHooks = null;
        this.forcefieldProvider = null;
        this.dropPlates();
        if (this.shieldProvider) {
            this.shieldProvider.onOwnerDestroyed();
            this.shieldProvider = null;
        }
        if (this.activeDeployables.length > 0) {
            const snapshot = this.activeDeployables.slice();
            this.activeDeployables.length = 0;
            for (let i = 0; i < snapshot.length; i++) {
                snapshot[i].onOwnerGone();
            }
        }
        // Stats etc
        if (!animate && Entity.exists(this.cameraEntity)) {
            if (this.cameraEntity.cameraData.player === this) {
                this.cameraEntity.cameraData.deathTick = this.game.tick;
                this.cameraEntity.cameraData.respawnLevel = 0;
            }

            // Wipe this nonsense
            this.barrels = [];
            this.autoTurrets = [];
            this.addons = [];
            this.weaponVisuals = [];
        }
        super.destroy(animate);
    }

    public delete() {
        this.travelVersion++;
        this.clearWeaponGround();
        LivingEntity.anthillHooks?.clearOwner(this);
        this.capacitors = undefined;
        this.overheaters.length = 0;
        this.clearRecasters();
        this.clearProgramRunners();
        this.merit = 0;
        this.programExposedUntil = 0;
        this.clearDuel();
        if (this.cameraEntity.cameraData.values.player === this) this.cameraEntity.cameraData.FOV = 0.4;
        super.delete();
    }

    public prepareDash(tick: number) {
        if (this.inTransit) return;
        this.effects.expirePhase(tick);
        const press = this.inputs.consumeDash();
        this.dash?.tick(tick, this.isElementallyFrozen(tick) ? undefined : press);
        if (this.dash?.running) {
            const { x, y } = this.dash.velocity, speed = Math.hypot(x, y);
            this.stillSince = tick;
            this.hasMovedSinceSpawn = true;
            this.lastMoveDirX = x / speed;
            this.lastMoveDirY = y / speed;
        }
    }

    public override applyPhysics() {
        if (this.inTransit) return;
        if (this.healthData.health > .0001) {
            const stride = this.dashStride;
            if (stride) {
                this.velocity.set(stride);
                this.clearContactKnockback();
            }
        }
        super.applyPhysics();
    }

    public tick(tick: number) {
        if (this.cubeUntil && tick >= this.cubeUntil) {
            this.cubeUntil = 0;
            this.setCube(false);
        }
        if (this.inTransit) return;
        if (this.opponent && !this.dueling) this.clearDuel();
        this.game.arena.updateShelter?.(this, tick);
        this.positionData.angle = Math.atan2(this.inputs.mouse.y - this.positionData.values.y, this.inputs.mouse.x - this.positionData.values.x);

        if (this.isInvulnerable) {
            if (this.game.clients.size !== 1 || this.game.arena.isOpen() === false) {
                // not for ACs
                const client = this.cameraEntity.getClient();
                if (client && client.accessLevel < AccessLevel.FullAccess) this.setInvulnerability(false);
            }
        }

        if (this.tempInvulnerableUntilTick > 0 && tick >= this.tempInvulnerableUntilTick) {
            this.tempInvulnerableUntilTick = 0;
            this.syncFlashAndDamageReduction();
        }

        if (this.deletionAnimation || this.inputs.deleted) this.regenPerTick = 0;
        this.capacitors?.tick(this, tick);

        const kitDashing = this.isKitDashing(tick);
        const kitLastStep = this.isKitDashLastStep(tick);
        const dashing = this.dash?.running || kitDashing;
        if (this.inputs.movement.magnitude > 0.01 || this.velocity.magnitude > 0.01 || this.contactKbX * this.contactKbX + this.contactKbY * this.contactKbY > 0.0001) this.stillSince = tick;
        if (this.dash?.lastStep || kitLastStep) {
            const v = this.velocity, scale = dashExitScale(v.x, v.y, this.baseMovementSpeed * this.talentSpeed(tick));
            v.x *= scale;
            v.y *= scale;
        }
        if (this.kitDash && tick >= this.kitDash.start + this.kitDash.ticks - 1) {
            this.kitDash = null;
        }
        if (this.model?.rule === "stillVision") {
            const field = this.viewAt(tick);
            if (field !== this.definition.fieldFactor) this.cameraEntity.setFieldFactor(this.definition.fieldFactor = field);
        }
        if (this.wave) this.pushWave();
        // The wall solver has removed blocked motion. Sample once before any mount adds recoil.
        if (this.hasRail) this.firingSpeed = this.velocity.magnitude / .9;
        super.tick(tick);
        this.firingSpeed = undefined;

        // If we're currently in a deletion animation
        if (this.deletionAnimation) return;

        if (this.inputs.deleted) {
            if (this.cameraEntity.cameraData.values.level <= 5) return this.destroy();
            this.lastDamageTick = tick;
            this.healthData.health -= 2 + this.healthData.values.maxHealth / 500;

            if (this.isInvulnerable) this.setInvulnerability(false);
            this.breakSpawnProtection();
            return;
            // return this.destroy();
        }

        if (this.healingShare && tick % SERVER_TPS === 0) {
            const { health, maxHealth } = this.healthData.values;
            if (health > 0 && health < maxHealth) healTank(this, this.healingShare * maxHealth);
        }

        if (this.definition.flags.zoomAbility && (this.inputs.flags & InputFlags.rightclick)) {
            if (!(this.cameraEntity.cameraData.values.flags & CameraFlags.usesCameraCoords)) {
                const angle = Math.atan2(this.inputs.mouse.y - this.positionData.values.y, this.inputs.mouse.x - this.positionData.values.x)
                this.cameraEntity.cameraData.cameraX = Math.cos(angle) * 1500 + this.positionData.values.x;
                this.cameraEntity.cameraData.cameraY = Math.sin(angle) * 1500 + this.positionData.values.y;
                this.cameraEntity.cameraData.flags |= CameraFlags.usesCameraCoords;
            }
        } else if (this.cameraEntity.cameraData.values.flags & CameraFlags.usesCameraCoords) this.cameraEntity.cameraData.flags ^= CameraFlags.usesCameraCoords;

        if (this.definition.flags.invisibility) {
            if (this.inputs.flags & InputFlags.leftclick) this.styleData.opacity += this.definition.visibilityRateShooting;

            if (dashing || this.inputs.flags & (InputFlags.up | InputFlags.down | InputFlags.left | InputFlags.right) || this.inputs.movement.x || this.inputs.movement.y) this.styleData.opacity += this.definition.visibilityRateMoving;

            this.styleData.opacity -= this.definition.invisibilityRate;

            this.styleData.opacity = util.constrain(this.styleData.values.opacity, 0, 1);
        }

        if (
            this.isSpawnProtected() &&
            (this.game.tick >= this.cameraEntity.cameraData.values.spawnTick + 375 ||
                this.inputs.attemptingShot() ||
                (!dashing && this.inputs.movement.magnitude > 0))
        ) {
            this.breakSpawnProtection();
        }

        if (this.inputs.attemptingShot() && this.canFireWeapons()) {
            this.onWeaponFired();
        }

        const abilityEdges = this.inputs.consumeAbilityEdges();
        const { x: beforeSkillX, y: beforeSkillY } = this.positionData.values;
        this.abilityController.tick(tick, {
            pressed: abilityEdges.pressed,
            released: abilityEdges.released,
            held: abilityEdges.held,
            aimX: this.inputs.mouse.x,
            aimY: this.inputs.mouse.y,
        });
        if (this.positionData.values.x !== beforeSkillX || this.positionData.values.y !== beforeSkillY) {
            this.game.arena.updateShelter?.(this, tick); // a recast can teleport
        }
        this.passiveController.onTick(tick);

        if (this.definition.sides === 2) {
            this.physicsData.width = this.physicsData.size * (this.definition.widthRatio ?? 1);
            if (this.definition.flags.displayAsTrapezoid === true) this.physicsData.flags |= PhysicsFlags.isTrapezoid;
        } else if (this.definition.flags.displayAsStar === true) this.styleData.flags |= StyleFlags.isStar;

        const effectiveSpeed = this.baseMovementSpeed * this.talentSpeed(tick);
        this.cameraEntity.cameraData.movementSpeed = effectiveSpeed;

        const canMoveNow = this.effects.summary.canMove || (
            !this.effects.summary.isLevitating &&
            Boolean(this.activeKitHooks?.ignoreLockdown?.(tick) || this.passiveKitHooks?.ignoreLockdown?.(tick))
        );
        if (canMoveNow && !this.isElementallyFrozen(tick) && (!dashing || this.dash?.lastStep || kitLastStep)) {
            if (this.inputs.movement.magnitude > 0.01) {
                const m = this.inputs.movement.magnitude;
                this.lastMoveDirX = this.inputs.movement.x / m;
                this.lastMoveDirY = this.inputs.movement.y / m;
                this.hasMovedSinceSpawn = true;
            } else if (this.velocity.magnitude > 0.5) {
                const v = this.velocity.magnitude;
                this.lastMoveDirX = this.velocity.x / v;
                this.lastMoveDirY = this.velocity.y / v;
                this.hasMovedSinceSpawn = true;
            }
            const extra = effectiveSpeed * (this.talents?.agile?.acceleration ?? 0) / 100;
            const acceleration = effectiveSpeed + Math.min(extra, Math.max(0, effectiveSpeed * 9 - this.velocity.magnitude));
            this.velocity.add({
                x: this.inputs.movement.x * acceleration,
                y: this.inputs.movement.y * acceleration
            });
        }

        this.inputs.movement.set({
            x: 0,
            y: 0
        });
        if ((this.dash?.lastStep || kitLastStep) && this.velocity.magnitude > effectiveSpeed * 10) this.velocity.magnitude = effectiveSpeed * 10;

        this.plates?.tick(tick, !this.effects.summary.canRegenShieldOrForcefield);
        this.plates?.syncPositions();
        this.shieldProvider?.syncPositions();
    }
}
import { boostSkill, ELEMENTAL_DAMAGE_PER_LEVEL, elementalPierceAt, talentEffects, VISION_PER_LEVEL, type TalentEffects } from "../../../../shared/src/catalog/talentTree";
import { talentStats } from "../../../../shared/src/loadout/stats";
import { CORE_BY_ID } from "../../../../shared/src/catalog/cores";
import { computeEffectiveFieldFactor } from "../../../../shared/src/loadout/geometry";
