import {
    baseRarity,
    canCast,
    castProgram,
    CIRCUITS,
    CIRCUIT_BY_ID,
    createProgram,
    modelFactor,
    resetDeck,
    restoreUses,
    SERVER_TPS,
    tickProgram,
    type CastCosts,
    type CastEnvironment,
    type EtchedBarrel,
    type ProgramEntry,
    type ProgramShot,
    type ProgramState,
    type Rarity,
    type ShotGroup,
} from "../../../../shared/src";
import type { Element } from "../../../../shared/src/catalog/affinities";
import { PLACEMENT_PROJECTILES } from "../../../../shared/src/program/evaluate";
import { BarrelFlags, EntityTags } from "../../Const/Enums";
import { crossesShortcut, drillFraction, freeWay, solidContact } from "../../Physics/SolidWalls";
import { livingInCircle } from "../abilities/area";
import type { CombatActorRef } from "../damage";
import type LivingEntity from "../../Entity/Live";
import type { Mob } from "../../expedition/Mob";
import type Barrel from "../../Entity/Tank/Barrel";
import type Bullet from "../../Entity/Tank/Projectile/Bullet";
import type TankBody from "../../Entity/Tank/TankBody";
import { runTankAct } from "./acts";
import { blastArea, findEnemies, hurtTarget, type StrikeOwner } from "./damage";
import { buildShotEffects } from "./effects";
import { beamWidthFactor, CircuitEmitter } from "./emitter";
import { FlyingShotRuntime } from "./flying";
import { mountPassives, type Passive } from "./passives";
import { spawnSecondary } from "./secondary";
import { isSpecialAvailable, spawnSpecial } from "./special";
import type { Caster, FlyingShot, Origin, ProgramHarm, ProgramImpact, SecondaryKind } from "./types";

/** Global program clock base multiplier D (docs/plan/45-programmable-barrel.md). */
export const PROGRAM_CLOCK_D = 1;

const DEG = Math.PI / 180;
const IDLE_DECK_RESET_TICKS = 3 * SERVER_TPS; // 3s
const RESTORE_USES_OUT_OF_COMBAT_TICKS = 8 * SERVER_TPS; // 8s
const CONDITION_QUERY_RADIUS = 1700;
const ESSENCE_QUERY_RADIUS = 1120;
const ESSENCE_DAMAGE_CAP = 3000;

const NEUTRAL_GROUP: ShotGroup = Object.freeze({
    shots: [],
    delay: 0,
    spread: 0,
    speed: 1,
    lifetime: 0,
    setLifetime: null,
    damage: 0,
    elements: {},
    crit: 0,
    blastDamage: 0,
    blastRadius: 0,
    bounces: 0,
    pattern: null,
    effects: {},
});

/** Read-only snapshot exposed for HUD sync. */
export interface ProgramHudSnapshot {
    readonly weaponIndex: number;
    readonly quality: EtchedBarrel["quality"];
    readonly mana: number;
    readonly manaMax: number;
    readonly manaRegen: number;
    readonly framesPerSecond: number;
    readonly delay: number;
    readonly recharge: number;
    readonly waitTotal: number;
    readonly usesMerit: boolean;
    readonly limited: readonly { slot: number; circuitIndex: number }[];
    readonly uses: readonly (number | null)[];
}

/** Carried across same-unit expeditionSwap when an etched barrel matches by instanceId. */
export interface PreservedProgramState {
    readonly etched: EtchedBarrel;
    readonly state: ProgramState;
    readonly usage: { readonly occupied: number[]; spent: boolean };
    readonly clockFrac: number;
    readonly waitTotal: number;
    readonly lastBusyTick: number;
    readonly deckDirty: boolean;
}

/** Per-tank shared program state (lazily allocated only when a tank equips at least one programmable barrel). */
export class TankProgramState {
    /** Shared "every other" switch across all programmable barrels of one tank. */
    public readonly every = { skip: false };

    private enemiesTick = -1;
    private enemiesCount = 0;
    private shotsTick = -1;
    private shotsCount = 0;
    private essenceTick = -1;
    private essenceValue = 0;

    public enemiesNear(tank: TankBody): number {
        const tick = tank.game.tick;
        if (this.enemiesTick === tick) return this.enemiesCount;
        this.enemiesTick = tick;
        const { x, y } = tank.positionData.values;
        const team = tank.relationsData.values.team;
        const { game } = tank;
        const list = livingInCircle(game, x, y, CONDITION_QUERY_RADIUS, (u) => {
            if (u === tank || u.isProjectile() || u.isShield() || u.isCover() || u.isPhased() || u.damageReduction <= 0) return false;
            if (team !== null && u.relationsData.values.team === team) return false;
            const pos = u.positionData.values;
            if (game.arena.shortcutAt(pos.x, pos.y) || game.arena.domeGrid?.at(pos.x, pos.y)) return false;
            return Math.hypot(pos.x - x, pos.y - y) <= CONDITION_QUERY_RADIUS;
        });
        this.enemiesCount = list.length;
        return this.enemiesCount;
    }

    public shotsNear(tank: TankBody): number {
        const tick = tank.game.tick;
        if (this.shotsTick === tick) return this.shotsCount;
        this.shotsTick = tick;
        const { x, y } = tank.positionData.values;
        const { game } = tank;
        const list = livingInCircle(game, x, y, CONDITION_QUERY_RADIUS, (u) => {
            if (!u.isProjectile() || u.isDrone()) return false;
            return Math.hypot(u.positionData.values.x - x, u.positionData.values.y - y) <= CONDITION_QUERY_RADIUS;
        });
        this.shotsCount = list.length;
        return this.shotsCount;
    }

    public essence(tank: TankBody): number {
        const tick = tank.game.tick;
        if (this.essenceTick === tick) return this.essenceValue;
        this.essenceTick = tick;
        const { x, y } = tank.positionData.values;
        const team = tank.relationsData.values.team;
        const { game } = tank;
        let sum = 0;
        const list = livingInCircle(game, x, y, ESSENCE_QUERY_RADIUS, (u) => {
            if (u === tank || u.isProjectile() || u.isShield() || u.isCover() || u.isPhased() || u.damageReduction <= 0) return false;
            if (team !== null && u.relationsData.values.team === team) return false;
            const pos = u.positionData.values;
            if (game.arena.shortcutAt(pos.x, pos.y) || game.arena.domeGrid?.at(pos.x, pos.y)) return false;
            return Math.hypot(pos.x - x, pos.y - y) <= ESSENCE_QUERY_RADIUS;
        });
        for (let i = 0; i < list.length; i++) {
            const u = list[i];
            if (u.isExpeditionBoss()) {
                sum += 30;
            } else if ((u.entityTags & EntityTags.isMob) !== 0) {
                sum += (u as Mob).isElite ? 10 : 3.125;
            } else {
                // Enemy player tanks and dummies count as normal mobs.
                sum += 3.125;
            }
            if (sum >= ESSENCE_DAMAGE_CAP) {
                sum = ESSENCE_DAMAGE_CAP;
                break;
            }
        }
        this.essenceValue = sum;
        return sum;
    }
}

export function sameEtchedProgram(a?: EtchedBarrel, b?: EtchedBarrel): boolean {
    if (!a || !b) return a === b;
    if (a.program.length !== b.program.length) return false;
    for (let i = 0; i < a.program.length; i++) {
        const ea = a.program[i], eb = b.program[i];
        if ("circuit" in ea) {
            if (!("circuit" in eb) || ea.circuit !== eb.circuit) return false;
        } else {
            if ("circuit" in eb) return false;
            if (ea.barrel !== eb.barrel || ea.rarity !== eb.rarity || ea.variant !== eb.variant ||
                ea.instance !== eb.instance || ea.wear !== eb.wear) return false;
        }
    }
    return true;
}

function patternOffsetRad(index: number, total: number, patternDeg: number | null): number {
    if (patternDeg === null || total <= 1) return 0;
    if (patternDeg > 179) {
        return (index * (360 / total)) * DEG;
    }
    return (-patternDeg + index * ((2 * patternDeg) / (total - 1))) * DEG;
}

/** One runner per mounted programmable barrel; owns its ProgramState, emitters, clock, and Caster implementation. */
export class ProgramRunner implements Caster {
    public readonly rarity: Rarity;
    public readonly state: ProgramState;

    private readonly emitters: (CircuitEmitter | null)[];
    private readonly ephemeralEmitters = new Map<string, CircuitEmitter>();
    private readonly usage: PreservedProgramState["usage"];
    private readonly limited: { slot: number; circuitIndex: number }[] = [];
    private readonly usesMerit: boolean;
    /** What `copy` fires, so that equal copies share their definitions. */
    private readonly cleanShots = new WeakMap<ProgramEntry, { readonly shot: ProgramShot; readonly group: ShotGroup }>();
    private readonly passives: readonly Passive[] | null;
    private readonly strikeOwner: StrikeOwner;
    private readonly env: CastEnvironment;

    private clockFrac = 0;
    private framesPerSecond = 0;
    private waitTotal = 0;
    /** The last tick at which it waited for a delay or a recharge, or wanted to fire. */
    private lastBusyTick: number;
    private deckDirty = false;
    private random: () => number = Math.random;

    constructor(
        public readonly barrel: Barrel,
        public readonly tank: TankBody,
        public readonly weaponIndex: number,
        public readonly etched: EtchedBarrel,
        public readonly instanceId?: string,
        preserved?: PreservedProgramState,
    ) {
        this.rarity = baseRarity(etched.program);
        this.lastBusyTick = tank.game.tick;

        if (preserved && sameEtchedProgram(preserved.etched, etched)) {
            this.state = preserved.state;
            this.clockFrac = preserved.clockFrac;
            this.lastBusyTick = preserved.lastBusyTick;
            this.deckDirty = preserved.deckDirty;
        } else {
            this.state = createProgram(etched, this.random);
            if (preserved) {
                // Edited in Expedition: mana does not refill, delay & recharge remain.
                this.state.mana = Math.min(etched.stats.manaMax, preserved.state.mana);
                this.state.delay = preserved.state.delay;
                this.state.recharge = preserved.state.recharge;
            }
        }

        // A surviving summon still calls vacate on its original caster after an unchanged remount.
        this.usage = preserved?.state === this.state ? preserved.usage : { occupied: Array(etched.program.length).fill(0), spent: true };
        this.waitTotal = preserved?.waitTotal ?? 0;
        this.usesMerit = etched.stats.always === "merit-to-power";
        for (let slot = 0; slot < etched.program.length; slot++) {
            const entry = etched.program[slot];
            if (!("circuit" in entry)) continue;
            if (entry.circuit === "merit-to-power") this.usesMerit = true;
            if (this.state.uses[slot] !== null) {
                this.limited.push({ slot, circuitIndex: CIRCUITS.indexOf(CIRCUIT_BY_ID[entry.circuit]) });
            }
        }
        this.emitters = etched.program.map((entry) =>
            "barrel" in entry
                ? new CircuitEmitter(barrel, tank, weaponIndex, entry.barrel, entry.rarity, entry.wear)
                : null,
        );

        const actor: CombatActorRef = tank.toCombatActorRef();
        this.strikeOwner = {
            tank,
            weaponIndex,
            actor,
            spawnPierce: tank.getElementalPierce(),
            spawnElemBonus: tank.getElementalDamageBonus(),
            spawnCritLevel: tank.getCritLevel(),
        };

        const shared = tank.getOrCreateProgramState();
        this.env = {
            random: () => this.random(),
            health: () => {
                const { health, maxHealth } = this.tank.healthData.values;
                return maxHealth > 0 ? health / maxHealth : 0;
            },
            enemiesNear: () => shared.enemiesNear(this.tank),
            shotsNear: () => shared.shotsNear(this.tank),
            merit: () => this.tank.merit,
            essence: () => shared.essence(this.tank),
            available: (entry, slot) => this.isEntryAvailable(entry, slot),
            neighbours: () => {
                const list = this.tank.programRunners;
                if (!list || list.length <= 1) return [];
                const out: (readonly ProgramEntry[])[] = [];
                for (let i = 0; i < list.length; i++) {
                    if (list[i] !== this) out.push(list[i].etched.program);
                }
                return out;
            },
            every: shared.every,
        };
        this.passives = mountPassives(this);
    }

    public hasRailCircuit(): boolean {
        for (let i = 0; i < this.emitters.length; i++) {
            if (this.emitters[i]?.kind === "railgun") return true;
        }
        return false;
    }

    public preserveState(): PreservedProgramState {
        return {
            etched: this.etched,
            state: this.state,
            usage: this.usage,
            clockFrac: this.clockFrac,
            waitTotal: this.waitTotal,
            lastBusyTick: this.lastBusyTick,
            deckDirty: this.deckDirty,
        };
    }

    public snapshot(): ProgramHudSnapshot {
        return {
            weaponIndex: this.weaponIndex,
            quality: this.etched.quality,
            mana: this.state.mana,
            manaMax: this.etched.stats.manaMax,
            manaRegen: this.etched.stats.manaRegen,
            framesPerSecond: this.framesPerSecond,
            delay: this.state.delay,
            recharge: this.state.recharge,
            waitTotal: canCast(this.state) ? 0 : this.waitTotal,
            usesMerit: this.usesMerit,
            limited: this.limited,
            uses: this.state.uses.slice(),
        };
    }

    public occupy(slot: number): void {
        const { occupied } = this.usage;
        if (slot >= 0 && slot < occupied.length) occupied[slot]++;
    }

    public vacate(slot: number): void {
        const { occupied } = this.usage;
        if (slot >= 0 && slot < occupied.length && occupied[slot] > 0) {
            occupied[slot]--;
            this.usage.spent = true;
        }
    }

    public muzzle(): Origin {
        const { tank, barrel } = this;
        const { x, y } = tank.getWorldPosition();
        const angle = tank.getWorldAngle() + barrel.definition.angle;
        const scaleFactor = tank.scaleFactor;
        const along = barrel.physicsData.values.size + (barrel.definition.distance || 0) * scaleFactor;
        const perp = barrel.definition.offset * scaleFactor;
        return {
            x: x + Math.cos(angle) * along - Math.sin(angle) * perp,
            y: y + Math.sin(angle) * along + Math.cos(angle) * perp,
            angle,
        };
    }

    private getEmitter(entry: Extract<ProgramEntry, { readonly barrel: unknown }>, slot: number): CircuitEmitter {
        if (slot >= 0 && slot < this.emitters.length) {
            const em = this.emitters[slot];
            if (em && em.kind === entry.barrel && em.rarity === entry.rarity) return em;
        }
        const key = `${entry.barrel}:${entry.rarity}:${entry.wear ?? ""}`;
        let em = this.ephemeralEmitters.get(key);
        if (!em) {
            em = new CircuitEmitter(this.barrel, this.tank, this.weaponIndex, entry.barrel, entry.rarity, entry.wear);
            this.ephemeralEmitters.set(key, em);
        }
        return em;
    }

    private isEntryAvailable(entry: ProgramEntry, slot: number): boolean {
        if ("circuit" in entry) {
            return isSpecialAvailable(entry.circuit, this, slot);
        }
        const em = this.getEmitter(entry, slot);
        return em.isAvailable(this.muzzle());
    }

    private isOriginValidForPayload(origin: Origin, from: FlyingShot | Origin): boolean {
        const { arena } = this.tank.game;
        if (arena.walls?.isWall(origin.x, origin.y)) return false;
        if (solidContact(this.tank.game, origin.x, origin.y, 0)) return false;
        if (arena.shortcutAt(origin.x, origin.y)) return false;
        const domes = arena.domeGrid;
        if (domes) {
            if (domes.at(origin.x, origin.y)) return false;
            const start = "bullet" in from ? { x: from.bullet.prevX, y: from.bullet.prevY } : from;
            if (domes.between(start, origin)) return false;
        }
        return true;
    }

    public release(group: ShotGroup, origin: Origin, from?: FlyingShot | Origin, repeatLayer?: number): void {
        this.releaseCollecting(group, origin, from, false, repeatLayer);
    }

    /** Secondary beams can be fired much later, after other groups have used this barrel. */
    private casterFor(group: ShotGroup): Caster {
        const widen = beamWidthFactor(group);
        if (widen === 1) return this;
        return {
            tank: this.tank, weaponIndex: this.weaponIndex, rarity: this.rarity,
            muzzle: this.muzzle.bind(this), release: this.release.bind(this), copy: this.copy.bind(this),
            secondary: (kind, origin, rarity, exclude) => this.secondary(kind, origin, rarity, exclude, widen),
            blast: this.blast.bind(this), hurt: this.hurt.bind(this), enemies: this.enemies.bind(this),
            occupy: this.occupy.bind(this), vacate: this.vacate.bind(this),
        };
    }

    private releaseCollecting(group: ShotGroup, origin: Origin, from?: FlyingShot | Origin, fromMuzzle = false, repeatLayer?: number): FlyingShotRuntime[] {
        const fromPayload = from !== undefined;
        if (from && !this.isOriginValidForPayload(origin, from)) return [];
        // Resolve the centre of the tank before constructors cache a launch point or an instant shot settles.
        const center = group.effects["center-cast"] ? this.tank.getWorldPosition() : null;
        const innerOrigin = center && { x: center.x, y: center.y, angle: origin.angle };
        const validCenter = !innerOrigin || this.isOriginValidForPayload(innerOrigin, from ? origin : innerOrigin);

        const { game } = this.tank;
        let totalShots = 0;
        for (let i = 0; i < group.shots.length; i++) totalShots += Math.max(0, group.shots[i].count);
        if (totalShots === 0) return [];

        const caster = this.casterFor(group);
        const siblings: FlyingShot[] = [];
        const createdRuntimes: FlyingShotRuntime[] = [];
        let shotIdx = 0;

        for (let s = 0; s < group.shots.length; s++) {
            const shot = group.shots[s];
            const placement = "circuit" in shot.entry && PLACEMENT_PROJECTILES.has(shot.entry.circuit);
            const inner = innerOrigin && !placement;
            const start = inner ? innerOrigin : origin;
            const reps = Math.max(0, shot.count);
            for (let rep = 0; rep < reps; rep++, shotIdx++) {
                if (!game.entities.canSpawnProgramShot()) break;
                const angle = placement ? origin.angle : origin.angle + patternOffsetRad(shotIdx, totalShots, group.pattern);
                const shotOrigin: Origin = { x: start.x, y: start.y, angle };
                if (inner && !validCenter) continue;
                if (fromMuzzle && !inner && "circuit" in shot.entry && game.arena.domeGrid?.between(this.tank.positionData.values, origin)) continue;

                if ("barrel" in shot.entry) {
                    const emitter = this.getEmitter(shot.entry, shot.slot);
                    const spawned = emitter.spawn(
                        caster,
                        shot,
                        group,
                        shotOrigin,
                        siblings,
                        fromPayload,
                        rep === 0 && repeatLayer === undefined,
                        fromMuzzle && !inner,
                        repeatLayer,
                    );
                    for (let k = 0; k < spawned.length; k++) createdRuntimes.push(spawned[k]);
                } else {
                    for (const special of spawnSpecial(shot.entry.circuit, caster, shot, group, shotOrigin, siblings)) {
                        if (special instanceof FlyingShotRuntime) createdRuntimes.push(special);
                    }
                }
            }
        }

        // Instantiate modifier ShotEffects after siblings list is complete and invoke `start`.
        const hasEffects = Object.keys(group.effects).length > 0;
        if (hasEffects) {
            for (let i = 0; i < createdRuntimes.length; i++) {
                const rt = createdRuntimes[i];
                if (rt.effects.length > 0 || !rt.bullet.hash || rt.bullet.deletionAnimation) continue;
                const effects = buildShotEffects(rt);
                if (effects.length > 0) rt.initEffects(effects);
            }
        }

        return createdRuntimes;
    }

    public copy(shot: FlyingShot, origin: Origin, speed = 1): FlyingShot | null {
        const { game } = this.tank;
        if (!game.entities.canSpawnProgramShot()) return null;
        if (game.arena.walls?.isWall(origin.x, origin.y) || solidContact(game, origin.x, origin.y, 0)) return null;
        if (game.arena.domeGrid?.at(origin.x, origin.y) || game.arena.shortcutAt(origin.x, origin.y)) return null;

        const { entry, slot } = shot.shot;
        let clean = this.cleanShots.get(entry);
        if (!clean) {
            const only: ProgramShot = { entry, slot, count: 1, triggers: [] };
            this.cleanShots.set(entry, clean = { shot: only, group: { ...NEUTRAL_GROUP, shots: [only] } });
        }
        const { shot: cleanShot } = clean;
        const cleanGroup = speed === 1 ? clean.group : { ...clean.group, speed };
        const siblings: FlyingShot[] = [];

        if ("barrel" in cleanShot.entry) {
            const emitter = this.getEmitter(cleanShot.entry, cleanShot.slot);
            const spawned = emitter.spawn(this, cleanShot, cleanGroup, origin, siblings, true, false, false, shot.bullet.program?.layer);
            return spawned[0] ?? null;
        }
        return spawnSpecial(cleanShot.entry.circuit, this, cleanShot, cleanGroup, origin, siblings)[0] ?? null;
    }

    public secondary(kind: SecondaryKind, origin: Origin, rarity: Rarity, exclude?: LivingEntity, beamWidth = 1): Bullet | null {
        const owner = exclude ? { ...this.strikeOwner, exclude } : this.strikeOwner;
        return spawnSecondary(this, owner, kind, origin, rarity, beamWidth);
    }

    public blast(x: number, y: number, radius: number, points: number, element: Element | null, rarity: Rarity, impact?: ProgramImpact): void {
        blastArea(this.strikeOwner, x, y, radius, points, element, rarity, 0, impact);
    }

    public hurt(
        target: LivingEntity, points: number, element: Element | null, rarity: Rarity,
        kind?: ProgramHarm, origin?: Pick<Origin, "x" | "y">, impact?: ProgramImpact,
    ): void {
        hurtTarget(this.strikeOwner, target, points, element, rarity, origin, 0, kind, impact);
    }

    public enemies(x: number, y: number, radius: number): LivingEntity[] {
        return findEnemies(this.tank, x, y, radius);
    }

    private applyCosts(costs: CastCosts): void {
        const { tank } = this;
        const hpVals = tank.healthData.values;
        let hp = hpVals.health;
        const minHp = Math.min(hp, 1);

        if (costs.maxHealth > 0 && hp > minHp) {
            hp = Math.max(minHp, hp - hpVals.maxHealth * costs.maxHealth);
        }
        for (let i = 0; i < costs.health.length; i++) {
            const share = costs.health[i];
            if (share > 0 && hp > minHp) {
                hp = Math.max(minHp, hp * (1 - Math.min(1, share)));
            }
        }
        if (hp !== hpVals.health) {
            tank.healthData.health = hp;
        }
        if (costs.merit > 0) {
            tank.merit = Math.max(0, tank.merit - costs.merit);
        }
        if (costs.exposed > 0) {
            tank.applyProgramExposed(costs.exposed);
        }
    }

    private computeGroupRecoil(group: ShotGroup, extraRecoil: number): number {
        let sum = extraRecoil;
        for (let i = 0; i < group.shots.length; i++) {
            const shot = group.shots[i];
            if ("barrel" in shot.entry) {
                const em = this.getEmitter(shot.entry, shot.slot);
                for (let l = 0; l < em.layers.length; l++) {
                    sum += em.layers[l].recoil * shot.count;
                }
            }
        }
        const talents = this.tank.talents;
        const scale =
            (1 + (talents?.brace?.recoil ?? 0) / 100) *
            (1 - (talents?.gimbal?.recoil ?? 0) / 100) *
            modelFactor(this.tank.model, "recoil") *
            this.tank.getRecoilScale();
        return Math.max(0, sum) * 2 * scale;
    }

    /** Advance earlier shots from a multi-cast server tick by `dt` ticks along their flight line. */
    private advanceLead(shots: readonly FlyingShotRuntime[], dt: number): void {
        if (dt <= 1e-6) return;
        const { game } = this.tank;
        for (let i = 0; i < shots.length; i++) {
            const rt = shots[i];
            if (rt.shape !== "flight" || rt.group.effects["accelerative-homing"]) continue;
            const b = rt.bullet;
            if (!b.hash || b.deletionAnimation || !b.isPhysical) continue;
            const speed = b.getBaseSpeed() || b.getBaseAccel();
            if (speed <= 0) continue;
            const angle = b.getMovementAngle();
            const dx = Math.cos(angle) * speed * dt;
            const dy = Math.sin(angle) * speed * dt;
            const { x, y } = b.positionData.values;
            if (rt.passesWalls) {
                const part = rt.group.effects["drilling-shot"] ? drillFraction(game, x, y, dx, dy) : 1;
                const bx = x + dx * part, by = y + dy * part;
                if (crossesShortcut(game, x, y, bx, by) || game.arena.domeGrid && game.arena.domeGrid.freeWay(x, y, bx, by, b.physicsData.size) < 1) {
                    b.domeStopped = true;
                    b.destroy(false);
                } else {
                    b.positionData.x = bx;
                    b.positionData.y = by;
                }
                continue;
            }
            const clear = freeWay(game, x, y, x + dx, y + dy);
            if (clear <= 0) continue;
            const step = Math.min(clear, 1) * 0.99;
            b.positionData.x = x + dx * step;
            b.positionData.y = y + dy * step;
        }
    }

    public tick(tick: number): void {
        const { tank } = this;
        const canFire =
            !tank.deletionAnimation &&
            tank.healthData.values.health > 0.0001 &&
            tank.canFireWeapons() &&
            !tank.effects.summary.isPacified &&
            !tank.isPhased() &&
            !(tank.weaponReady[this.weaponIndex] > tick);

        // Tick per-circuit persistent emitters (capacitors, orbit blades, fulmin charge).
        for (let i = 0; i < this.emitters.length; i++) {
            this.emitters[i]?.tick(tick, canFire);
        }
        if (this.passives !== null) {
            for (let i = 0; i < this.passives.length; i++) this.passives[i].tick(tick);
        }

        // Uses come back while the tank has been out of combat for 8s, except those of summons, fields and marks still there.
        if (this.usage.spent && this.limited.length &&
            tick - Math.max(tank.lastCombatTick, tank.lastProgramCombatTick) >= RESTORE_USES_OUT_OF_COMBAT_TICKS) {
            this.usage.spent = false;
            this.restoreAvailableUses();
        }

        // Reorder the deck after 3s in which it could have cast. A long delay does not count, or its program would never go on.
        if (!canCast(this.state) || canFire && tank.inputs.attemptingShot()) this.lastBusyTick = tick;
        if (this.deckDirty && tick - this.lastBusyTick >= IDLE_DECK_RESET_TICKS) {
            this.deckDirty = false;
            if (this.state.discard.length > 0) {
                resetDeck(this.etched, this.state, this.random);
            }
        }

        const reloadMul = tank.reloadTime > 0
            ? (15 / tank.reloadTime) * tank.reloadRate(this.weaponIndex)
            : 1;
        const step = PROGRAM_CLOCK_D * reloadMul;
        this.framesPerSecond = step * SERVER_TPS;
        this.clockFrac += step;
        const frames = Math.floor(this.clockFrac);
        this.clockFrac -= frames;

        const hasProgram = this.etched.program.length > 0;
        let castsThisTick: { frame: number; shots: FlyingShotRuntime[] }[] | null = null;

        for (let f = 0; f < frames; f++) {
            tickProgram(this.etched, this.state, this.random);
            const firing = canFire && hasProgram && tank.effects.summary.canFire && !tank.deletionAnimation && !tank.isPhased() && tank.inputs.attemptingShot();
            if (!firing || !canCast(this.state)) continue;

            const result = castProgram(this.etched, this.state, this.env);
            if (result === null) continue;

            // Both clocks run together. Preserve the original wait even if the first sample is mid-cast.
            this.waitTotal = Math.max(this.state.delay, this.state.recharge);
            this.deckDirty = this.usage.spent = true;
            this.applyCosts(result.costs);
            // Whatever lacked the Mana for a shot did not fire.
            if (result.group.shots.length === 0 && result.acts.length === 0) continue;

            this.barrel.barrelData.flags ^= BarrelFlags.hasShot;
            tank.onWeaponFired();
            tank.talentShot();

            const origin = this.muzzle();
            const kick = this.computeGroupRecoil(result.group, result.recoil);
            const hasRail = result.group.shots.some(s => "barrel" in s.entry && s.entry.barrel === "railgun");
            if (!hasRail && kick !== 0) tank.addVelocity(origin.angle + Math.PI, kick);

            const spawned = this.releaseCollecting(result.group, origin, undefined, true);
            if (hasRail && kick !== 0) tank.addVelocity(origin.angle + Math.PI, kick);

            for (let a = 0; a < result.acts.length; a++) {
                runTankAct(result.acts[a], this, result.actSlots?.[a]);
            }

            if (spawned.length > 0) {
                (castsThisTick ??= []).push({ frame: f, shots: spawned });
            }
        }

        // When multiple casts happen in one server tick, lead earlier casts proportionally so spacing stays uniform.
        if (castsThisTick !== null && castsThisTick.length >= 2 && step > 0) {
            const lastFrame = castsThisTick[castsThisTick.length - 1].frame;
            for (let i = 0; i < castsThisTick.length - 1; i++) {
                const dt = (lastFrame - castsThisTick[i].frame) / step;
                this.advanceLead(castsThisTick[i].shots, dt);
            }
        }
    }

    public restoreAvailableUses(): void {
        restoreUses(this.etched, this.state);
        for (let i = 0; i < this.usage.occupied.length; i++) {
            const occupied = this.usage.occupied[i];
            if (occupied > 0 && this.state.uses[i] !== null) {
                this.state.uses[i] = Math.max(0, this.state.uses[i]! - occupied);
            }
        }
    }

    public onTravel(): void {
        this.interrupt();
        resetDeck(this.etched, this.state, this.random);
        this.deckDirty = false;
        this.restoreAvailableUses();
    }

    public onTankDealDamage(source: LivingEntity, tick: number): void {
        for (let i = 0; i < this.emitters.length; i++) {
            this.emitters[i]?.onTankDealDamage(source, tick);
        }
    }

    public interrupt(): void {
        for (let i = 0; i < this.emitters.length; i++) this.emitters[i]?.interrupt();
        for (const em of this.ephemeralEmitters.values()) em.interrupt();
    }

    public destroy(): void {
        for (let i = 0; i < this.emitters.length; i++) this.emitters[i]?.destroy();
        if (this.passives !== null) {
            for (let i = 0; i < this.passives.length; i++) this.passives[i].destroy();
        }
        for (const em of this.ephemeralEmitters.values()) em.destroy();
    }
}
