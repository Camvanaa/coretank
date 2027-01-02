import {
    barrelCircuitShape,
    barrelCircuitStats,
    barrelDamageFactor,
    SERVER_TPS,
    type CircuitShape,
    type ProgramShot,
    type Rarity,
    type ShotGroup,
    type WeaponId,
    type WeaponProfile,
} from "../../../../shared/src";
import { Stat } from "../../Const/Enums";
import type { BarrelDefinition, BulletDefinition } from "../../Const/TankDefinitions";
import type GameServer from "../../Game";
import { wallsBetween } from "../../Physics/SolidWalls";
import { findTriggerableDendroCoreEntity } from "../elementCombat";
import { buildCircuitBarrelDefs } from "../loadout";
import { AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ, isSeekerBlinded, isTargetTargetableByAutoAim } from "../vision";
import { livingInCircle } from "../abilities/area";
import type LivingEntity from "../../Entity/Live";
import type ObjectEntity from "../../Entity/Object";
import type Barrel from "../../Entity/Tank/Barrel";
import { launchProjectile, releaseProjectile } from "../../Entity/Tank/Barrel";
import { Recaster } from "../../Entity/Tank/Recaster";
import type TankBody from "../../Entity/Tank/TankBody";
import Bullet from "../../Entity/Tank/Projectile/Bullet";
import MortarShell from "../../Entity/Tank/Projectile/MortarShell";
import { Slab } from "../../Entity/Tank/Projectile/ForgeGround";
import { AcidShell } from "../../Entity/Tank/Projectile/AnthillShots";
import { clearFulminCharge, tickFulminCharge } from "../../Entity/Tank/Projectile/SpiralShots";
import { Beast, Blade } from "../../Entity/Tank/Projectile/PitCompanions";
import type { Caster, FlyingShot, Origin } from "./types";
import { CONCENTRATED_BLAST_RADIUS } from "./damage";
import { buildShotEffects } from "./effects";
import { FlyingShotRuntime, ShotPace } from "./flying";

const DEG = Math.PI / 180;
/** Shots that a tank whose passives are off cannot fire, as with the barrels themselves. */
const NEEDS_PASSIVES: ReadonlySet<BulletDefinition["type"]> = new Set<BulletDefinition["type"]>(
    ["wind", "pin", "drill", "mine", "fog", "anchor", "heat", "slab", "crucible"]);
let nextEmitterId = -1;

/** Per-circuit Capacitor Gun charge cell matching Capacitors.ts rules. */
class CapacitorCell {
    public cells = 0;
    private nextHit = -Infinity;
    private active: number;
    private next: number;

    constructor(private readonly rules: NonNullable<WeaponProfile["capacitor"]>, tick: number) {
        this.active = tick;
        this.next = tick + rules.selfSec * SERVER_TPS;
    }

    public isFull(): boolean {
        return this.cells >= this.rules.cells;
    }

    public consume(): boolean {
        if (this.cells < this.rules.cells) return false;
        this.cells = 0;
        return true;
    }

    public hit(source: LivingEntity, tick: number): void {
        if (!(source instanceof Bullet) || !source.chargesCapacitors) return;
        this.active = tick;
        if (tick < this.nextHit) return;
        const base = tick - this.nextHit < 1 ? this.nextHit : tick;
        this.nextHit = Math.max(tick + 1, base + this.rules.interval);
        this.next = tick + this.rules.selfSec * SERVER_TPS;
        if (this.cells < this.rules.cells) this.cells++;
    }

    public tick(tank: TankBody, tick: number): void {
        if (tank.inputs.attemptingShot() && tank.canFireWeapons()) this.active = tick;
        if (tick - Math.max(this.active, tank.lastCombatTick) >= this.rules.restSec * SERVER_TPS) {
            if (this.next !== Infinity) this.cells = 0;
            this.next = Infinity;
        } else if (this.next === Infinity) {
            this.next = tick + this.rules.selfSec * SERVER_TPS;
        } else if (tick >= this.next && tick >= this.nextHit) {
            this.nextHit = tick + this.rules.interval;
            this.next += this.rules.selfSec * SERVER_TPS;
            if (this.cells < this.rules.cells) this.cells++;
        }
    }
}

/** Per-circuit Orbit Blades host: spawns one blade per cast up to the cap and orbits live blades. */
class OrbitBladeHost {
    private readonly slots: ({ blade: Blade; spinMul: number; born: number; pace?: ShotPace } | null)[];
    private readonly hits = new WeakMap<LivingEntity, number>();
    private spread = 0;

    constructor(private readonly count: number, private readonly rules: NonNullable<WeaponProfile["blades"]>) {
        this.slots = Array(count).fill(null);
    }

    private prune(): void {
        for (let i = 0; i < this.slots.length; i++) {
            const entry = this.slots[i];
            if (entry && (!entry.blade.hash || entry.blade.deletionAnimation || entry.blade.healthData.values.health <= 0)) {
                this.slots[i] = null;
            }
        }
    }

    public hasOpenSlot(): boolean {
        this.prune();
        for (let i = 0; i < this.slots.length; i++) {
            if (this.slots[i] === null) return true;
        }
        return false;
    }

    public spawnOne(proxy: Barrel, tank: TankBody, spinMul: number): Blade | null {
        this.prune();
        let open = -1;
        for (let i = 0; i < this.slots.length; i++) {
            if (this.slots[i] === null) { open = i; break; }
        }
        if (open < 0) return null;
        const blade = new Blade(proxy, tank, this.hits);
        this.slots[open] = { blade, spinMul, born: tank.game.tick, pace: proxy.programPace };
        const angle = tank.game.tick * this.rules.spin * spinMul + (2 * Math.PI * open) / this.count;
        const dist = tank.physicsData.values.size * (this.rules.inner + ((this.rules.outer - this.rules.inner) * this.spread) / 8);
        blade.place(angle, dist, !tank.deletionAnimation && tank.canFireWeapons());
        return blade;
    }

    public tick(tank: TankBody, tick: number, enabled: boolean): void {
        if (!tank.hash || tank.deletionAnimation || tank.healthData.values.health <= 0) {
            this.clear();
            return;
        }
        this.spread = Math.max(0, Math.min(8, this.spread + (enabled && tank.inputs.attemptingShot() ? 1 : -1)));
        const { spin, inner, outer } = this.rules;
        const dist = tank.physicsData.values.size * (inner + ((outer - inner) * this.spread) / 8);
        for (let i = 0; i < this.slots.length; i++) {
            const entry = this.slots[i];
            if (!entry) continue;
            const { blade, spinMul } = entry;
            if (!blade.hash || blade.deletionAnimation || blade.healthData.values.health <= 0) {
                this.slots[i] = null;
                continue;
            }
            const elapsed = entry.pace ? entry.born + entry.pace.progress(tick - entry.born) : tick;
            const angle = elapsed * spin * spinMul + (2 * Math.PI * i) / this.count;
            blade.place(angle, dist, enabled);
        }
    }

    public clear(): void {
        for (let i = 0; i < this.slots.length; i++) {
            const entry = this.slots[i];
            if (entry?.blade.hash) entry.blade.destroy(false);
            this.slots[i] = null;
        }
    }
}

/** Find nearest visible enemy (or Dendro Core) within `reach` of `origin` for an inscribed Arc Coil. */
function seekArcPrey(tank: TankBody, origin: { readonly x: number; readonly y: number }, reach: number): ObjectEntity | null {
    if (tank.effects.summary.isPacified || isSeekerBlinded(tank)) return null;
    const { game } = tank;
    const team = tank.relationsData.values.team;
    const { x, y } = origin;
    const near = livingInCircle(game, x, y, reach, (u) => {
        if (u === tank || (team !== null && u.relationsData.values.team === team)) return false;
        if (u.isProjectileFlag || u.isShield() || u.isPhased() || u.damageReduction <= 0) return false;
        const d = Math.hypot(u.positionData.values.x - x, u.positionData.values.y - y);
        if (d > reach) return false;
        return isTargetTargetableByAutoAim(u, x, y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ);
    });
    near.sort((a, b) =>
        Number(a.isDummy()) - Number(b.isDummy()) ||
        Math.hypot(a.positionData.values.x - x, a.positionData.values.y - y) -
        Math.hypot(b.positionData.values.x - x, b.positionData.values.y - y),
    );
    const foe = near.find((u) => !wallsBetween(game, x, y, u.positionData.values.x, u.positionData.values.y)) ?? null;
    if (foe || tank.isPhased()) return foe;
    return findTriggerableDendroCoreEntity(game, tank, x, y, reach, game.tick, () => true, { element: "lightning" });
}

export function beamWidthFactor(group: ShotGroup): number {
    return 1 + 0.5 * (group.effects["wide-beam"] ?? 0);
}

/** Apply ShotGroup numeric modifiers onto a cloned BarrelDefinition without mutating the emitter's base template. */
function buildModifiedDefinition(
    base: BarrelDefinition,
    group: ShotGroup,
    shotValue: number,
): { def: BarrelDefinition; speedMul: number } {
    const damageMul = barrelDamageFactor(group.damage, shotValue);
    const speedMul = Math.max(0, group.speed);
    const bullet: BulletDefinition = { ...base.bullet };
    bullet.damage = base.bullet.damage * damageMul;

    const widen = beamWidthFactor(group);
    if (widen !== 1) {
        if (bullet.laser) bullet.laser = { ...bullet.laser, width: bullet.laser.width * widen };
        if (bullet.strip) bullet.strip = { ...bullet.strip, width: bullet.strip.width * widen };
        if (bullet.wind) bullet.wind = { ...bullet.wind, width: bullet.wind.width * widen };
        if (bullet.arc) bullet.arc = { ...bullet.arc, width: 28 * widen };
        if (bullet.flame) bullet.flame = { ...bullet.flame, halfArcDeg: bullet.flame.halfArcDeg * widen };
        if (bullet.sonic) bullet.sonic = { ...bullet.sonic, halfArcDeg: bullet.sonic.halfArcDeg * widen };
    }

    if ((group.effects["remove-bounce"] ?? 0) > 0 && bullet.bounce) {
        bullet.bounce = { ...bullet.bounce, times: 0 };
    }

    const addLife = group.lifetime;
    const setLife = group.setLifetime;
    const hasLifeMod = addLife !== 0 || setLife !== null;
    const removeBlast = (group.effects["remove-explosion"] ?? 0) > 0;
    const concentrated = (group.effects["focused-blast"] ?? 0) > 0;
    const blastRadius = (radius: number) => removeBlast ? 0 : concentrated ? CONCENTRATED_BLAST_RADIUS : Math.max(0, radius + group.blastRadius);

    // Scale range-based flight projectiles so speed changes travel distance while keeping flight time unchanged.
    if (speedMul !== 1) {
        const rangeFactor = speedMul;
        const minFactor = Math.min(1, speedMul);
        if (bullet.net) bullet.net = { ...bullet.net, range: bullet.net.range * rangeFactor };
        if (bullet.pin) bullet.pin = { ...bullet.pin, range: bullet.pin.range * rangeFactor };
        if (bullet.rail) bullet.rail = { ...bullet.rail, range: bullet.rail.range * rangeFactor };
        if (bullet.wire) bullet.wire = { ...bullet.wire, range: bullet.wire.range * rangeFactor };
        if (bullet.capacitor) bullet.capacitor = { ...bullet.capacitor, range: bullet.capacitor.range * rangeFactor };
        if (bullet.torpedo) bullet.torpedo = { ...bullet.torpedo, range: bullet.torpedo.range * rangeFactor, full: bullet.torpedo.full * rangeFactor };
        if (bullet.anchor) bullet.anchor = { ...bullet.anchor, range: bullet.anchor.range * rangeFactor };
        if (bullet.mine) bullet.mine = { ...bullet.mine, range: bullet.mine.range * rangeFactor };
        if (bullet.drill) bullet.drill = { ...bullet.drill, range: bullet.drill.range * rangeFactor };
        if (bullet.disc) bullet.disc = { ...bullet.disc, range: bullet.disc.range * rangeFactor };
        if (bullet.breaker) bullet.breaker = { ...bullet.breaker, range: bullet.breaker.range * rangeFactor };
        if (bullet.crucible) bullet.crucible = { ...bullet.crucible, range: bullet.crucible.range * rangeFactor, minRange: bullet.crucible.minRange * minFactor };
        if (bullet.split) bullet.split = { ...bullet.split, range: bullet.split.range * rangeFactor, minRange: bullet.split.minRange * minFactor, travel: bullet.split.travel * rangeFactor };
        if (bullet.slag) bullet.slag = { ...bullet.slag, range: bullet.slag.range * rangeFactor };
        if (bullet.cinder) bullet.cinder = { ...bullet.cinder, range: bullet.cinder.range * rangeFactor };
        if (bullet.heat) bullet.heat = { ...bullet.heat, range: bullet.heat.range * rangeFactor };
        if (bullet.recast) bullet.recast = { ...bullet.recast, range: bullet.recast.range * rangeFactor };
        if (bullet.tide) bullet.tide = { ...bullet.tide, range: bullet.tide.range * rangeFactor, minRange: bullet.tide.minRange * minFactor };
        if (bullet.briar) bullet.briar = { ...bullet.briar, range: bullet.briar.range * rangeFactor };
        if (bullet.fulmin) bullet.fulmin = { ...bullet.fulmin, range: bullet.fulmin.range * rangeFactor };
        if (bullet.rime) bullet.rime = { ...bullet.rime, range: bullet.rime.range * rangeFactor, minRange: bullet.rime.minRange * minFactor };
        if (bullet.flare) bullet.flare = { ...bullet.flare, range: bullet.flare.range * rangeFactor };
        if (bullet.leaf) bullet.leaf = { ...bullet.leaf, range: bullet.leaf.range * rangeFactor };
        if (bullet.pheromone) bullet.pheromone = { ...bullet.pheromone, range: bullet.pheromone.range * rangeFactor };
        if (bullet.brood) bullet.brood = { ...bullet.brood, range: bullet.brood.range * rangeFactor, minRange: bullet.brood.minRange * minFactor };
        if (bullet.sundial) bullet.sundial = { ...bullet.sundial, range: bullet.sundial.range * rangeFactor, minRange: bullet.sundial.minRange * minFactor };
        if (bullet.bandage) bullet.bandage = { ...bullet.bandage, range: bullet.bandage.range * rangeFactor };
        if (bullet.scarab) bullet.scarab = { ...bullet.scarab, range: bullet.scarab.range * rangeFactor };
        if (bullet.hourglass) bullet.hourglass = { ...bullet.hourglass, range: bullet.hourglass.range * rangeFactor };
        if (bullet.frostshard) bullet.frostshard = { ...bullet.frostshard, range: bullet.frostshard.range * rangeFactor };
        if (bullet.voltpulse) bullet.voltpulse = { ...bullet.voltpulse, range: bullet.voltpulse.range * rangeFactor };
        if (bullet.pyrocore) bullet.pyrocore = { ...bullet.pyrocore, range: bullet.pyrocore.range * rangeFactor };
        if (bullet.hydrojet) bullet.hydrojet = { ...bullet.hydrojet, range: bullet.hydrojet.range * rangeFactor };
        if (bullet.quakeround) bullet.quakeround = { ...bullet.quakeround, range: bullet.quakeround.range * rangeFactor };
        if (bullet.briarneedle) bullet.briarneedle = { ...bullet.briarneedle, range: bullet.briarneedle.range * rangeFactor };
        if (bullet.galereaver) bullet.galereaver = { ...bullet.galereaver, range: bullet.galereaver.range * rangeFactor };
        if (bullet.beast) bullet.beast = { ...bullet.beast, speed: bullet.beast.speed * speedMul, back: bullet.beast.back * speedMul };
        if (bullet.slab && speedMul > 0) bullet.slab = { ...bullet.slab, delaySec: Math.max(0.04, bullet.slab.delaySec / speedMul) };
    }

    // Apply lifetime modifier to lobbed areas, sustained instant beams (Wind), and deployed objects.
    if (hasLifeMod) {
        const modTicks = (baseTicks: number) => Math.max(1, Math.round(setLife !== null ? setLife : baseTicks + addLife));
        const modSec = (baseSec: number) => modTicks(Math.round(baseSec * SERVER_TPS)) / SERVER_TPS;
        if (bullet.fog) bullet.fog = { ...bullet.fog, ticks: modTicks(bullet.fog.ticks) };
        if (bullet.acid) bullet.acid = { ...bullet.acid, duration: modSec(bullet.acid.duration) };
        if (bullet.slab) bullet.slab = { ...bullet.slab, duration: modSec(bullet.slab.duration) };
        if (bullet.wind) bullet.wind = { ...bullet.wind, ticks: modTicks(bullet.wind.ticks) };
        if (bullet.anchor) bullet.anchor = { ...bullet.anchor, duration: modSec(bullet.anchor.duration) };
        if (bullet.mine) bullet.mine = { ...bullet.mine, duration: modSec(bullet.mine.duration) };
        if (bullet.brood) bullet.brood = { ...bullet.brood, antLifeSec: modSec(bullet.brood.antLifeSec) };
    }

    // The radius of an explosion that the barrel brings along itself.
    if (removeBlast || concentrated || group.blastRadius !== 0) {
        if (bullet.lob) {
            bullet.lob = {
                ...bullet.lob,
                radius: bullet.lob.radius.map(blastRadius) as typeof bullet.lob.radius,
            };
        }
        if (bullet.capacitor) bullet.capacitor = { ...bullet.capacitor, radius: blastRadius(bullet.capacitor.radius) };
        if (bullet.torpedo) bullet.torpedo = { ...bullet.torpedo, radius: blastRadius(bullet.torpedo.radius) };
        if (bullet.drill) bullet.drill = { ...bullet.drill, radius: blastRadius(bullet.drill.radius) };
        if (bullet.mine) bullet.mine = { ...bullet.mine, radius: blastRadius(bullet.mine.radius) };
        if (bullet.flare) bullet.flare = { ...bullet.flare, outerRadius: blastRadius(bullet.flare.outerRadius) };
        if (bullet.scarab) bullet.scarab = { ...bullet.scarab, blastRadius: blastRadius(bullet.scarab.blastRadius) };
        if (bullet.pyrocore) {
            bullet.pyrocore = {
                ...bullet.pyrocore,
                startRadius: blastRadius(bullet.pyrocore.startRadius),
                maxRadius: blastRadius(bullet.pyrocore.maxRadius),
            };
        }
    }

    const def: BarrelDefinition = {
        ...base,
        ...(base.secondaryGunScale !== undefined ? { secondaryGunScale: base.secondaryGunScale * damageMul } : {}),
        bullet,
    };
    return { def, speedMul };
}

/** What a group makes of the layers of one barrel. Evaluated groups never change, so that equal casts share it. */
interface PreparedGroup {
    readonly group: ShotGroup;
    readonly layers: readonly { readonly def: BarrelDefinition; readonly speedMul: number }[];
    /** The facades of one tick, as they keep the size and the speed of the tank. */
    tick: number;
    readonly mounted: (Barrel | undefined)[];
    readonly carried: (Barrel | undefined)[];
}

/**
 * Persistent non-entity emitter for one inscribed barrel circuit in a programmable barrel.
 * Holds per-circuit state (`droneCount`, `capacitor`, `recaster`, `blades`, `fulmin` identity)
 * while per-cast proxies carry modified ShotGroup definitions.
 */
export class CircuitEmitter {
    public readonly id: number = nextEmitterId--;
    public readonly game: GameServer;
    public readonly shape: CircuitShape;
    public readonly shotValue: number;
    public readonly layers: readonly BarrelDefinition[];
    public readonly perCircuitShots: number;

    public droneCount = 0;
    public charge = 0;
    public draw = 0;
    public readonly capacitor?: CapacitorCell;
    public readonly recaster?: Recaster;
    public readonly blades?: OrbitBladeHost;
    private alive = true;
    private prepared: PreparedGroup | null = null;

    constructor(
        public readonly hostBarrel: Barrel,
        public readonly tank: TankBody,
        public readonly weaponIndex: number,
        public readonly kind: WeaponId,
        public readonly rarity: Rarity,
        public readonly wear?: number,
    ) {
        this.game = tank.game;
        this.shape = barrelCircuitShape(kind);
        this.shotValue = barrelCircuitStats(kind, rarity).value;
        this.layers = buildCircuitBarrelDefs(
            kind,
            rarity,
            weaponIndex,
            {
                angle: hostBarrel.definition.angle,
                offset: hostBarrel.definition.offset,
                distance: hostBarrel.definition.distance,
            },
            tank.model,
            wear,
        );

        const primary = this.layers[0];
        if (this.layers.length > 1) this.perCircuitShots = this.layers.length;
        else if (primary?.volley) this.perCircuitShots = primary.volley.count;
        else if (primary?.bullet.type === "wire") this.perCircuitShots = 2;
        else this.perCircuitShots = 1;

        if (primary) {
            // Charged barrels fire at full draw/charge; their charge time is paid in cast delay.
            if (primary.bullet.draw) this.draw = primary.bullet.draw.ticks;
            else if (primary.bullet.crucible) this.draw = Math.ceil(primary.bullet.crucible.chargeSec * SERVER_TPS);

            if (primary.bullet.capacitor) {
                this.capacitor = new CapacitorCell(primary.bullet.capacitor, tank.game.tick);
            }
            if (primary.bullet.recast) {
                this.recaster = new Recaster(this.asStateBarrel(primary), tank, primary.bullet.recast);
            }
            if (primary.bullet.blades) {
                this.blades = new OrbitBladeHost(primary.bullet.blades.count, primary.bullet.blades);
            }
        }
    }

    public get hash(): number {
        return this.alive ? this.hostBarrel.hash : 0;
    }

    public get primaryDef(): BarrelDefinition | undefined {
        return this.layers[0];
    }

    /** Raw bullet acceleration for `layer` at current tank stats, before ShotGroup speed multiplier. */
    private computeBaseAccel(layer: BarrelDefinition): number {
        const speedStat = this.tank.cameraEntity.cameraData?.values.statLevels.values[Stat.BulletSpeed] || 0;
        const speedScale = this.tank.getBulletSpeedScale();
        return (20 + speedStat * 3) * layer.bullet.speed * speedScale;
    }

    /** Lightweight Barrel-compatible facade for Recaster, target checks, and Fulmin state ticking. */
    public asStateBarrel(layer: BarrelDefinition): Barrel {
        const emitter = this;
        const values = {
            get size() { return emitter.hostBarrel.physicsData.values.size; },
            get width() { return layer.width * emitter.tank.scaleFactor; },
        };
        const phys = {
            values,
            get size() { return values.size; },
            get width() { return values.width; },
        };
        return {
            game: this.game,
            tank: this.tank,
            rootParent: this.tank.rootParent,
            id: this.id,
            emitterKey: this,
            recaster: this.recaster,
            definition: layer,
            get bulletAccel() { return emitter.computeBaseAccel(layer); },
            physicsData: phys,
            get hash() { return emitter.hash; },
            get deletionAnimation() { return emitter.hostBarrel.deletionAnimation; },
            get droneCount() { return emitter.droneCount; },
            set droneCount(v: number) { emitter.droneCount = v; },
            get charge() { return emitter.charge; },
            set charge(v: number) { emitter.charge = v; },
            get draw() { return emitter.draw; },
            currentReloadTime: () => this.tank.reloadTime * layer.reload / this.tank.reloadRate(this.weaponIndex),
            holdBeam: (target: LivingEntity, kind: number, color: number) => {
                if (this.hostBarrel.hash !== 0) this.hostBarrel.holdBeam(target, kind as never, color);
            },
        } as unknown as Barrel;
    }

    /** Per-ShotGroup Barrel facade carrying the modified definition while forwarding live state to this emitter. */
    private makeShotProxy(def: BarrelDefinition, bulletAccel: number, isFromPayload: boolean, group: ShotGroup, key: object = this): Barrel {
        const emitter = this;
        const scaleFactor = this.tank.scaleFactor;
        const size = this.hostBarrel.physicsData.values.size;
        const width = def.width * scaleFactor;
        const phys = { values: { size, width }, size, width };
        return {
            game: this.game,
            tank: this.tank,
            rootParent: this.tank.rootParent,
            id: this.id,
            emitterKey: key,
            recaster: this.recaster,
            definition: def,
            bulletAccel,
            programPace: this.shape === "lob" || def.bullet.type === "blade" ? ShotPace.for(group.effects) : undefined,
            physicsData: phys,
            get hash() { return emitter.hash; },
            get deletionAnimation() { return emitter.hostBarrel.deletionAnimation; },
            get droneCount() { return emitter.droneCount; },
            set droneCount(v: number) { emitter.droneCount = v; },
            get charge() { return emitter.charge; },
            set charge(v: number) { emitter.charge = v; },
            get draw() { return emitter.draw; },
            currentReloadTime: () => this.tank.reloadTime * def.reload / this.tank.reloadRate(this.weaponIndex),
            holdBeam: (target: LivingEntity, kind: number, color: number) => {
                if (!isFromPayload && this.hostBarrel.hash !== 0) {
                    this.hostBarrel.holdBeam(target, kind as never, color);
                }
            },
        } as unknown as Barrel;
    }

    private prepare(group: ShotGroup): PreparedGroup {
        let prepared = this.prepared;
        if (prepared?.group !== group) {
            prepared = this.prepared = {
                group,
                layers: this.layers.map(layer => buildModifiedDefinition(layer, group, this.shotValue)),
                tick: -1,
                mounted: [],
                carried: [],
            };
        }
        if (prepared.tick !== this.game.tick) {
            prepared.tick = this.game.tick;
            prepared.mounted.length = prepared.carried.length = 0;
        }
        return prepared;
    }

    /** Whether this circuit can currently be drawn (false counts as 0 uses in evaluate.ts). */
    public isAvailable(muzzle: Origin): boolean {
        const primary = this.layers[0];
        if (!primary) return false;
        const b = primary.bullet;

        // Summon caps (Drone Bay, Auto Drone, Factory, Beast Cage, Orbit Blades).
        if (typeof primary.droneCount === "number" && this.droneCount >= primary.droneCount) return false;
        if (this.blades && !this.blades.hasOpenSlot()) return false;

        if (NEEDS_PASSIVES.has(b.type) && !this.tank.effects.summary.canTriggerPassives) return false;

        // Capacitor must have all cells full.
        if (this.capacitor && !this.capacitor.isFull()) return false;

        // Arc Coil requires a visible target within range.
        if (b.type === "arc") {
            return seekArcPrey(this.tank, muzzle, b.autoTargetRange ?? 520) !== null;
        }

        // Lobbed projectiles and Slab Caster require a legal landing spot.
        if (b.slab) {
            return Slab.target(this.asStateBarrel(primary), this.tank, muzzle) !== null;
        }
        if (b.acid) {
            return AcidShell.target(this.asStateBarrel(primary), this.tank, muzzle) !== null;
        }
        if (b.lob || b.fog) {
            return MortarShell.target(this.asStateBarrel(primary), this.tank, muzzle) !== null;
        }
        return true;
    }

    /** Spawn all projectiles of one activation of this barrel circuit (may be >1 for stacks, volley, or wire). */
    public spawn(
        caster: Caster,
        shot: ProgramShot & { landHere?: boolean },
        group: ShotGroup,
        origin: Origin,
        siblings: FlyingShot[],
        fromPayload: boolean,
        consumeCapacitor: boolean,
        fromMuzzle = false,
        repeatLayer?: number,
    ): FlyingShotRuntime[] {
        const created: FlyingShotRuntime[] = [];
        const primary = this.layers[0];
        if (!primary) return created;

        // Enforce summon caps even when duplicated by divide/copy circuits.
        if (typeof primary.droneCount === "number" && this.droneCount >= primary.droneCount) return created;
        if (this.blades && !this.blades.hasOpenSlot()) return created;
        if (consumeCapacitor && this.capacitor && !this.capacitor.consume()) return created;

        const { tank } = this;
        const tankDef = tank.definition;
        // Native ricochets and cursor-aimed rounds otherwise resolve terrain in the constructor or aim().
        if (this.shape === "flight" && (group.effects["drilling-shot"] || group.effects["hull-orbit"])) fromMuzzle = false;
        const prepared = this.prepare(group);
        const proxies = fromPayload ? prepared.carried : prepared.mounted;

        for (let lIdx = 0; lIdx < this.layers.length; lIdx++) {
            if (repeatLayer !== undefined && lIdx !== repeatLayer) continue;
            const baseLayer = this.layers[lIdx];
            if (!this.game.entities.canSpawnProgramShot()) break;

            const { def, speedMul } = prepared.layers[lIdx];
            // Copies are independent placements; retain the shared ground and valid-placement checks.
            const proxy = repeatLayer !== undefined && (def.bullet.wind || def.bullet.slab)
                ? this.makeShotProxy(def, this.computeBaseAccel(baseLayer) * speedMul, fromPayload, group, {})
                : proxies[lIdx] ??= this.makeShotProxy(def, this.computeBaseAccel(baseLayer) * speedMul, fromPayload, group);

            // Orbit Blades & Beast Cage spawn directly without PitCompanions auto-timers.
            if (def.bullet.type === "blade") {
                const blade = this.blades?.spawnOne(proxy, tank, speedMul);
                if (blade) {
                    const rt = this.finishBullet(caster, blade, shot, group, siblings, speedMul, fromPayload, proxy);
                    if (rt) created.push(rt);
                }
                continue;
            }
            if (def.bullet.type === "beast") {
                const halfSpreadDeg = Math.max(0, baseLayer.bullet.scatterRate * 5 + group.spread);
                const spreadRad = halfSpreadDeg > 0 ? (Math.random() * 2 - 1) * halfSpreadDeg * DEG : 0;
                const beast = new Beast(proxy, tank, origin.angle + spreadRad, fromMuzzle ? undefined : origin);
                const rt = this.finishBullet(caster, beast, shot, group, siblings, speedMul, fromPayload, proxy);
                if (rt) created.push(rt);
                continue;
            }

            const { count, spreadDeg } = repeatLayer === undefined && def.volley ? def.volley : { count: 1, spreadDeg: 0 };
            const step = (spreadDeg * DEG) / Math.max(1, count - 1);
            const halfSpreadDeg = Math.max(0, baseLayer.bullet.scatterRate * 5 + group.spread);
            const baseSpread = halfSpreadDeg > 0 ? (Math.random() * 2 - 1) * halfSpreadDeg * DEG : 0;

            for (let i = 0; i < count; i++) {
                if (!this.game.entities.canSpawnProgramShot()) break;
                const aside = count > 1 ? (i - (count - 1) / 2 + (Math.random() - 0.5) * 0.5) * step : 0;
                const shootAngle = origin.angle + baseSpread + aside;
                const shotOrigin: Origin = { x: origin.x, y: origin.y, angle: shootAngle };

                // Resolve per-shot landing or target for lob, slab, and arc circuits.
                let landing: { x: number; y: number } | null = null;
                let slabLanding: { x: number; y: number; angle: number } | null = null;
                let prey: ObjectEntity | null = null;

                if (shot.landHere) {
                    landing = shotOrigin;
                } else if (def.bullet.acid) {
                    landing = AcidShell.target(proxy, tank, shotOrigin, fromPayload);
                    if (!landing) continue;
                } else if (def.bullet.lob || def.bullet.fog) {
                    if (def.bullet.fog && !tank.effects.summary.canTriggerPassives) continue;
                    landing = MortarShell.target(proxy, tank, shotOrigin, fromPayload);
                    if (!landing) continue;
                } else if (def.bullet.slab) {
                    if (!tank.effects.summary.canTriggerPassives) continue;
                    slabLanding = Slab.target(proxy, tank, shotOrigin, fromPayload);
                    if (!slabLanding) continue;
                } else if (def.bullet.type === "arc") {
                    prey = seekArcPrey(tank, shotOrigin, def.bullet.autoTargetRange ?? 520);
                    if (!prey) continue;
                }

                launchProjectile(
                    proxy,
                    tank,
                    tankDef,
                    shootAngle,
                    tank,
                    landing,
                    prey,
                    slabLanding,
                    (projectile) => {
                        if (!(projectile instanceof Bullet)) return;
                        const rt = this.finishBullet(caster, projectile, shot, group, siblings, speedMul, fromPayload, proxy, lIdx);
                        if (rt) created.push(rt);
                    },
                    fromMuzzle ? undefined : shotOrigin,
                    repeatLayer !== undefined,
                );
            }
        }

        return created;
    }

    private finishBullet(
        caster: Caster,
        bullet: Bullet,
        shot: ProgramShot,
        group: ShotGroup,
        siblings: FlyingShot[],
        speedMul: number,
        fromPayload: boolean,
        proxy: Barrel,
        layer = 0,
    ): FlyingShotRuntime | null {
        // Paired slugs and orbit blades position themselves after construction.
        if (group.effects["center-cast"] && (proxy.definition.bullet.wire || proxy.definition.bullet.type === "blade")) {
            const { x, y } = this.tank.getWorldPosition();
            bullet.positionData.x = bullet.prevX = x;
            bullet.positionData.y = bullet.prevY = y;
        }
        const deployImmediate = proxy.definition.bullet.type === "trap";
        let runtime: FlyingShotRuntime | null = null;
        const instantSync = proxy.definition.bullet.type === "lance" || proxy.definition.bullet.type === "sonic";

        const ok = releaseProjectile(proxy, this.tank, bullet, this.tank, fromPayload, (b) => {
            b.applyProgramSpeed(speedMul);
            b.applyProgramLifetime(group.lifetime, group.setLifetime);
            runtime = new FlyingShotRuntime(
                b,
                caster,
                shot,
                group,
                this.rarity,
                siblings,
                this.shape,
                this.perCircuitShots,
                deployImmediate,
                layer,
            );
            b.attachProgram(runtime);
            siblings.push(runtime);
            this.game.entities.markProgramShot(b);
            // Synchronous instant shots (Lance, Sonic) settle inside releaseProjectile, so attach effects before open/tick.
            if (instantSync && Object.keys(group.effects).length > 0) {
                const effects = buildShotEffects(runtime);
                if (effects.length > 0) runtime.initEffects(effects);
            }
        });

        // Instant shots (Lance, Sonic) destroy themselves synchronously inside releaseProjectile;
        // still return their runtime if created so siblings/effects see them cleanly.
        return runtime && (ok || this.shape === "instant") ? runtime : null;
    }

    public tick(tick: number, canFire: boolean): void {
        if (this.capacitor) this.capacitor.tick(this.tank, tick);
        if (this.blades) this.blades.tick(this.tank, tick, canFire && !this.hostBarrel.isAutoFireHeldForSpawnProtection());
        const primary = this.layers[0];
        if (primary?.bullet.fulmin) {
            tickFulminCharge(this.asStateBarrel(primary), tick, this.tank.effects.summary.canTriggerPassives);
        }
    }

    public onTankDealDamage(source: LivingEntity, tick: number): void {
        this.capacitor?.hit(source, tick);
    }

    public interrupt(): void {
        this.recaster?.interrupt();
        this.blades?.clear();
        const primary = this.layers[0];
        if (primary?.bullet.fulmin) clearFulminCharge(this.asStateBarrel(primary));
    }

    public destroy(): void {
        this.alive = false;
        this.recaster?.destroy();
        this.blades?.clear();
        const primary = this.layers[0];
        if (primary?.bullet.fulmin) clearFulminCharge(this.asStateBarrel(primary));
    }
}
