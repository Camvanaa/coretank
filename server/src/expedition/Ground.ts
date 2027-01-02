import { EXPEDITION as catalog, type Species, type Trait } from "../../../shared/src/catalog/expedition";
import { mobAffinity } from "../../../shared/src/catalog/affinities";
import { NameFlags, PhysicsFlags } from "../Const/Enums";
import { livingInCircle } from "../coretank/abilities/area";
import type { CombatActorRef } from "../coretank/damage";
import { applyElementTouch, hasActiveDendroCores, triggerDendroCoresInCircle, triggerDendroCoresOnSegment } from "../coretank/elementCombat";
import type LivingEntity from "../Entity/Live";
import ObjectEntity, { type EntityViewBounds } from "../Entity/Object";
import { NameGroup } from "../Native/FieldGroups";
import { freeWay, solidContact } from "../Physics/SolidWalls";
import type { Fields } from "./Fields";
import { Mob } from "./Mob";
import type { Group } from "./Population";

interface Spot { readonly x: number; readonly y: number }
export interface GroundSpot extends Spot { readonly groundKind?: string }

const GROUND_AFFINITY_SUBS: ReadonlySet<string> = new Set([
    "fire", "burn", "ice", "mud:ice", "mud", "mud:oil", "mud:stubble", "mud:caltrops",
    "thorns", "cloud", "cloud:spore", "cloud:acid", "twister", "smoke", "pit:net", "pit:circle:field:live",
]);

function resolveGroundKind(name: string): string | undefined {
    if (!name.startsWith("ground:")) return undefined;
    const sub = name.slice(7);
    if (GROUND_AFFINITY_SUBS.has(sub)) return name;
    const colon = sub.indexOf(":");
    if (colon > 0 && GROUND_AFFINITY_SUBS.has(sub.slice(0, colon))) return name;
    return undefined;
}

const groundTouchNext = new WeakMap<LivingEntity, Map<string, number>>();
const GROUND_ELEMENT_TOUCH_INTERVAL_TICKS = 12;

/** Throttles continuous non-damaging ground elemental touches per target per kind (first step-in immediate). */
export function groundElementDue(
    tank: LivingEntity,
    groundKey: string,
    tick: number,
    interval = GROUND_ELEMENT_TOUCH_INTERVAL_TICKS
): boolean {
    let byKind = groundTouchNext.get(tank);
    if (!byKind) {
        byKind = new Map();
        groundTouchNext.set(tank, byKind);
    }
    const next = byKind.get(groundKey) ?? -Infinity;
    if (tick < next) return false;
    byKind.set(groundKey, tick + interval);
    return true;
}

const PI2 = Math.PI * 2;
const HALF_PI = Math.PI * 0.5;

export function writeSegmentBounds(out: EntityViewBounds, x: number, y: number, angle: number, length: number, halfW: number): void {
    const x1 = x + Math.cos(angle) * length;
    const y1 = y + Math.sin(angle) * length;
    out.kind = 1;
    out.x0 = x;
    out.y0 = y;
    out.x1 = x1;
    out.y1 = y1;
    out.halfW = halfW;
    out.minX = (x < x1 ? x : x1) - halfW;
    out.maxX = (x > x1 ? x : x1) + halfW;
    out.minY = (y < y1 ? y : y1) - halfW;
    out.maxY = (y > y1 ? y : y1) + halfW;
}

export function writeSectorBounds(out: EntityViewBounds, x: number, y: number, from: number, span: number, radius: number, pad = 0): void {
    const a0 = span >= 0 ? from : from + span;
    const a1 = span >= 0 ? from + span : from;
    const d = a1 - a0;
    const ex0 = x + Math.cos(a0) * radius;
    const ey0 = y + Math.sin(a0) * radius;
    const ex1 = x + Math.cos(a1) * radius;
    const ey1 = y + Math.sin(a1) * radius;
    let minX = x < ex0 ? x : ex0;
    let maxX = x > ex0 ? x : ex0;
    let minY = y < ey0 ? y : ey0;
    let maxY = y > ey0 ? y : ey0;
    if (ex1 < minX) minX = ex1;
    if (ex1 > maxX) maxX = ex1;
    if (ey1 < minY) minY = ey1;
    if (ey1 > maxY) maxY = ey1;
    if (((-a0) % PI2 + PI2) % PI2 <= d) maxX = x + radius;
    if (((HALF_PI - a0) % PI2 + PI2) % PI2 <= d) maxY = y + radius;
    if (((Math.PI - a0) % PI2 + PI2) % PI2 <= d) minX = x - radius;
    if (((Math.PI + HALF_PI - a0) % PI2 + PI2) % PI2 <= d) minY = y - radius;
    out.kind = 0;
    out.x0 = x;
    out.y0 = y;
    out.x1 = x;
    out.y1 = y;
    out.halfW = pad;
    out.minX = minX - pad;
    out.maxX = maxX + pad;
    out.minY = minY - pad;
    out.maxY = maxY + pad;
}

/**
 * Something a mob leaves on the ground for a while. It has no health and nothing collides with it, so that shots pass it
 * for free. It ends with its time, or with the spawns that its mob belonged to.
 */
export abstract class Ground extends ObjectEntity {
    public onRemoved?: () => void;
    public readonly nameData: NameGroup = new NameGroup(this);
    protected readonly since = this.game.tick;

    /** Clients draw it by its name, `ground:<kind>`. */
    constructor(protected zone: Fields, kind: "mud" | "cloud" | "ice" | "fire" | PatchKind | `grave:${Species}` | `pit:${string}`, { x, y }: Spot, radius: number, private lasts: number, private group?: Group) {
        super(zone.game);
        this.inCollisionGrid = false;
        this.nameData.values.name = `ground:${kind}`;
        this.nameData.values.flags = NameFlags.hiddenName;
        this.relationsData.values.team = zone;
        this.positionData.values.x = x;
        this.positionData.values.y = y;
        this.physicsData.values.size = radius;
        this.physicsData.values.sides = 0;
        this.physicsData.values.absorbtionFactor = this.physicsData.values.pushFactor = 0;
        zone.ground.add(this);
        group?.ground.add(this);
    }

    public override applyPhysics() {}

    public override tick(tick: number) {
        super.tick(tick);
        if (!this.hash || this.deletionAnimation) return;
        if (tick - this.since >= this.lasts) this.destroy();
        else this.act(tick - this.since);
    }

    protected abstract act(age: number): void;

    /** The tanks whose middle is on it. */
    protected tanks(owner?: Mob) {
        const { x, y } = this.positionData.values, radius = this.physicsData.values.size;
        return (owner?.foes ?? this.zone.targets).filter(({ positionData: { values: p } }) => (p.x - x) ** 2 + (p.y - y) ** 2 <= radius ** 2);
    }

    public override delete() {
        this.onRemoved?.();
        this.onRemoved = undefined;
        this.zone.ground.delete(this);
        this.group?.ground.delete(this);
        super.delete();
    }
}

/** Size and angle are the full footprint. Width carries elapsed time, including for a player arriving mid-warning. */
export class Mark extends Ground {
    private readonly viewMode: 0 | 1 | 2 = 0;
    private readonly viewHalfW: number = 0;
    private readonly prismSide: 1 | -1 = 1;

    constructor(zone: Fields, kind: string, p: Spot, size: number, angle: number, private duration: number, public readonly caster: Mob) {
        super(zone, `pit:${kind}`, p, size, Infinity, caster.group);
        this.positionData.values.angle = angle;
        this.physicsData.values.width = 0;
        const sep = kind.indexOf(":");
        const head = sep < 0 ? kind : kind.slice(0, sep);
        if (head === "lane" || head === "shot" || head === "dash" || head === "spear" || head === "shadow") {
            const rest = sep < 0 ? "" : kind.slice(sep + 1);
            const nextSep = rest.indexOf(":");
            const w = Number(nextSep < 0 ? rest : rest.slice(0, nextSep));
            this.viewMode = 1;
            this.viewHalfW = w > 0 ? w * 0.5 : 32;
            this.hasCustomViewBounds = true;
        } else if (head === "aim" || head === "follow" || head === "bend" || head === "beam") {
            this.viewMode = 1;
            this.viewHalfW = 32;
            this.hasCustomViewBounds = true;
        } else if (head === "prism") {
            this.viewMode = 2;
            this.prismSide = kind.endsWith(":-1") ? -1 : 1;
            this.hasCustomViewBounds = true;
        }
    }

    public extend(ticks: number) { this.duration += ticks; }

    public override writeViewBounds(out: EntityViewBounds) {
        const { x, y, angle } = this.positionData.values;
        const len = this.physicsData.values.size;
        if (this.viewMode === 1 || this.nameData.values.name === "ground:pit:beam") {
            writeSegmentBounds(out, x, y, angle, len, this.viewHalfW || 32);
        } else if (this.viewMode === 2) {
            const reach = Math.max(len, this.caster.attackRange(catalog.prism.reach));
            writeSectorBounds(out, x, y, angle, this.prismSide * 2 * catalog.prism.half, reach, 32);
        }
    }

    protected act(age: number) {
        if (age >= this.duration) this.destroy(false);
        else this.physicsData.width = age / this.duration;
    }
}

type PatchKind = "thorns" | "smoke" | `crack:${number}` | `burn:${number}` | "twister" | "spear" | "fire" |
    "mud:stubble" | "mud:oil" | "mud:ice" | "cloud:spore" | "cloud:acid" | "pit:net" | "mud:caltrops" | "pit:circle:field:live";

/** Only the Champion checks these, against the segment travelled on a dash. */
export class Spear extends Ground {
    constructor(zone: Fields, p: Spot, owner: Mob) {
        super(zone,"spear",p,catalog.superSkills.champion.stake,Infinity,owner.group);
    }
    public get planted() { return !!this.hash && this.game.tick-this.since < catalog.superSkills.champion.lasts; }
    protected act() { if (!this.planted) this.destroy(false); }
}

/** One straight trail, extended as its owner moves. Its width is independent of its length. */
export class Trail extends Ground {
    private readonly groundKind?: string;
    constructor(zone: Fields, p: Spot, angle: number, private width: number, ticks: number, private owner: Mob,
                private touch: (tank: LivingEntity, from: GroundSpot) => void, private trailKind: "crack" | "burn" = "crack",
                private triggerAfter = 0) {
        super(zone, `${trailKind}:${width}`, p, 0, ticks, owner.group);
        this.groundKind = resolveGroundKind(this.nameData.values.name);
        this.positionData.values.angle = angle;
        this.hasCustomViewBounds = true;
    }
    public override writeViewBounds(out: EntityViewBounds) {
        const { x, y, angle } = this.positionData.values;
        writeSegmentBounds(out, x, y, angle, this.physicsData.values.size, this.width * 0.5);
    }
    protected act(age: number) {
        const {x,y,angle} = this.positionData.values, c = Math.cos(angle), s = Math.sin(angle);
        const len = this.physicsData.values.size;
        if (!len) return;
        for (const tank of this.owner.foes.slice()) {
            const p = tank.positionData.values, dx = p.x-x, dy = p.y-y, d = dx*c + dy*s;
            if (d < 0 || d > len || Math.abs(dy*c-dx*s) > this.width/2 || tank.isPhased()) continue;
            this.touch(tank,{x:x+d*c,y:y+d*s,groundKind:this.groundKind});
        }
        if (this.trailKind === "burn" && age >= this.triggerAfter && hasActiveDendroCores(this.game)) {
            triggerDendroCoresOnSegment(this.game, this.owner, x, y, x + len * c, y + len * s, this.width * 0.5, this.game.tick, {
                moveKind: this.groundKind,
            });
        }
    }
}

/** A released patch acts immediately, even when the entity manager has already passed its id. */
export class Patch extends Ground {
    private readonly groundKind?: string;
    constructor(zone: Fields, kind: PatchKind, p: Spot, size: number, ticks: number, private owner: Mob,
                private touch: (tank: LivingEntity, from: GroundSpot) => void, private course?: (age: number) => Spot) {
        super(zone, kind, p, size, ticks, owner.group);
        this.groundKind = resolveGroundKind(this.nameData.values.name);
        this.act();
    }
    protected act(age = 0) {
        const from = this.positionData.values;
        if (this.course) {
            const p = this.course(age), r = this.physicsData.size;
            if (!this.owner.clearPath(from,p) || this.zone.map.walls.contact(p.x,p.y,r) || solidContact(this.game,p.x,p.y,r) || this.zone.domeGrid.at(p.x,p.y,r)) return this.destroy(false);
            this.positionData.x = p.x;
            this.positionData.y = p.y;
        }
        const spot: GroundSpot = { x: from.x, y: from.y, groundKind: this.groundKind };
        for (const tank of this.tanks(this.owner)) if (!tank.isPhased() && this.owner.clearPath(from,tank.positionData.values)) this.touch(tank,spot);
        if (
            (this.groundKind === "ground:fire" ||
                (this.groundKind === "ground:pit:circle:field:live" && age >= catalog.bossMoves.fallenBooster.fire.interval)) &&
            hasActiveDendroCores(this.game)
        ) {
            triggerDendroCoresInCircle(this.game, this.owner, from.x, from.y, this.physicsData.values.size, this.game.tick, {
                moveKind: this.groundKind,
            });
        }
    }
}

/** Acid ticks after the landing. Overlapping patches share a clock and only the strongest burns. */
export class AcidPool extends Ground {
    private static next = new WeakMap<LivingEntity,number>();
    private static pools = new WeakMap<Fields,Set<AcidPool>>();
    constructor(zone: Fields, p: Spot, private owner: Mob) {
        const { radius,lasts } = catalog.mobMoves.sucker;
        super(zone,"cloud:acid",p,radius,lasts+1,owner.group);
        if (!AcidPool.pools.has(zone)) AcidPool.pools.set(zone,new Set());
        AcidPool.pools.get(zone)!.add(this);
    }
    protected act(age: number) {
        const { every,radius,burn,lasts } = catalog.mobMoves.sucker, tick = this.game.tick;
        if (!age || age%every) return;
        for (const tank of this.tanks(this.owner)) {
            if (tank.isPhased() || tick<(AcidPool.next.get(tank) ?? 0)) continue;
            const p = tank.positionData.values;
            let strongest: AcidPool | undefined;
            for (const pool of AcidPool.pools.get(this.zone)!) {
                const q = pool.positionData.values;
                if (tick-pool.since>lasts || pool.deletionAnimation || strongest && pool.owner.rarity<=strongest.owner.rarity) continue;
                if (Math.hypot(p.x-q.x,p.y-q.y)<=radius && pool.owner.clearPath(q,p)) strongest = pool;
            }
            if (strongest && strongest.owner.blow(tank,burn*catalog.damage[strongest.owner.rarity],strongest.positionData.values,1,"ground:cloud:acid")) AcidPool.next.set(tank,tick+every);
        }
        if (age===lasts) this.destroy(false);
    }
    public override delete() {
        AcidPool.pools.get(this.zone)?.delete(this);
        super.delete();
    }
}

/** Slows tanks, and for a while after they have left it. */
export class Mud extends Ground {
    constructor(zone: Fields, at: Spot, radius: number, group?: Group, public readonly owner?: Mob) {
        super(zone, "mud", at, radius, catalog.mudling.lasts, group);
    }

    protected act(age: number) {
        const { slow, slowSec } = catalog.mudling;
        if (age % 5 === 0) for (const tank of this.tanks(this.owner)) {
            if (tank.isPhased() || this.owner && !this.owner.clearPath(this.positionData.values,tank.positionData.values)) continue;
            tank.applyEffect("slow", { amount: slow, durationSec: slowSec, sourceKey: "mud" });
            if (this.owner) applyElementTouch(this.owner, tank, mobAffinity("ground:mud"), this.game.tick);
        }
    }
}

/** Something that a cloud or an explosion sets off instead of only hurting it. */
export interface Fused { light(by: CombatActorRef | null): void }
/** Not a Super: whoever wants what it drops has to destroy it himself. */
export const isFused = (mob: Mob): mob is Mob & Fused => "light" in mob && mob.rarity < 7;

/** Poisons the tanks and mobs in it. `spore`: what it came from; `by`: who burst that, and gets what the cloud destroys. */
export class PoisonCloud extends Ground {
    constructor(zone: Fields, at: Spot, private rarity: number, private spore: CombatActorRef, private by: CombatActorRef | null, group?: Group,
                private options?: { radius: number; lasts: number; hit: number; grow?: number; drift?: Spot },
                private baseRadius: number = catalog.sporecap.radius) {
        super(zone, "cloud", at, options?.radius ?? baseRadius, options?.lasts ?? catalog.sporecap.lasts, group);
    }

    private reaches(p: Spot) {
        if (!this.options) return true;
        const from = this.positionData.values;
        return freeWay(this.game,from.x,from.y,p.x,p.y) === 1;
    }

    protected act(age: number) {
        const { poison, mobs } = catalog.sporecap, step = 5;
        const cfg = this.options;
        if (cfg) {
            const { drift, grow } = cfg;
            if (drift && age > 0) {
                const p = { x: this.positionData.x + drift.x, y: this.positionData.y + drift.y };
                if (this.reaches(p)) { this.positionData.x = p.x; this.positionData.y = p.y; }
                else cfg.drift = undefined;
            }
            if (grow) this.physicsData.size = cfg.radius + (grow - cfg.radius) * age / cfg.lasts;
        } else if (age <= 8) this.physicsData.size = this.baseRadius * (.3 + .7 * age / 8);
        if (age % step) return;
        const amount = (cfg?.hit ?? poison) * catalog.damage[this.rarity] * step / 25, { x, y } = this.positionData.values;
        for (const tank of this.tanks(this.spore.sourceEntity as Mob | undefined)) if (this.reaches(tank.positionData.values)) {
            tank.applyEffect("poison", { amount, durationSec: step / 25, sourceActor: this.spore });
            if (this.spore.sourceEntity) {
                applyElementTouch(this.spore.sourceEntity, tank, mobAffinity("ground:cloud"), this.game.tick, this.spore);
            }
        }
        const near = livingInCircle(this.game, x, y, this.physicsData.values.size, unit => unit instanceof Mob && !unit.isProjectile()) as Mob[];
        for (const mob of near) {
            if (!this.reaches(mob.positionData.values)) continue;
            if (isFused(mob)) mob.light(this.by);
            else if (!(catalog.species[mob.kind].traits as readonly Trait[]).includes("immunePoison")) mob.applyEffect("poison", { amount: amount * mobs, durationSec: step / 25, sourceActor: this.by ?? this.spore });
        }
    }
}

/** Burns the tanks on it, once it has caught fire. Several fires hurt no more than one. */
export class Fire extends Ground {
    /** When each tank may be burnt again. */
    private static readonly spared = new WeakMap<LivingEntity, number>();

    constructor(zone: Fields, at: Spot, private burn: (tank: LivingEntity, from: GroundSpot) => void, group?: Group,
                private motion?: { from: Spot; velocity: Spot; radius: number; lasts: number },
                private fixed?: { radius: number; lasts: number; source: Mob },
                private owner?: Mob) {
        const { radius, lasts } = catalog.ember;
        // A moving patch includes the final step, then disappears immediately at its endpoint.
        super(zone, "fire", at, motion?.radius ?? fixed?.radius ?? .5 * radius, motion ? Infinity : fixed?.lasts ?? lasts, group);
    }

    public static burns(tank: LivingEntity, tick: number) {
        if (tank.isPhased() || tick < (Fire.spared.get(tank) ?? 0)) return false;
        Fire.spared.set(tank,tick+catalog.ember.every);
        return true;
    }
    protected act(age: number) {
        const { radius, kindle } = catalog.ember, { tick } = this.game;
        if (this.motion) {
            const { from,velocity,radius,lasts } = this.motion, t = Math.min(age,lasts);
            const x = from.x+t*velocity.x, y = from.y+t*velocity.y;
            if (this.zone.map.walls.contact(x,y,radius) || solidContact(this.game,x,y,radius) || this.zone.domeGrid.at(x,y,radius)) return this.destroy(false);
            this.positionData.x = x;
            this.positionData.y = y;
        } else if (this.fixed) {
            if (age<catalog.ember.every) return;
        } else if (age <= kindle) {
            this.physicsData.size = radius * (.5 + .5 * age / kindle);
            return;
        } else if ((tick + this.id) % 2) return;
        const pos = this.positionData.values;
        const fireSource = this.fixed?.source ?? this.owner;
        const spot: GroundSpot = { x: pos.x, y: pos.y, groundKind: "ground:fire" };
        for (const tank of this.tanks(this.owner ?? this.fixed?.source)) {
            if (this.fixed && !this.fixed.source.clearPath(pos,tank.positionData.values)) continue;
            if (Fire.burns(tank,tick)) this.burn(tank,spot);
        }
        if (fireSource && hasActiveDendroCores(this.game)) {
            triggerDendroCoresInCircle(this.game, fireSource, pos.x, pos.y, this.physicsData.values.size, tick, {
                moveKind: "ground:fire",
            });
        }
        if (this.motion && age>=this.motion.lasts) this.destroy(false);
    }
}

/** Where a mob has died that a Tombstone brings back. Without the stone nothing happens. */
export class Grave extends Ground {
    constructor(zone: Fields, dead: Mob | { kind: Species; at: Spot; size: number }, private stands: () => boolean, private rise: () => void,
                group?: Group, private due: number = catalog.tombstone.due) {
        super(zone, `grave:${dead.kind}`, "at" in dead ? dead.at : dead.positionData.values,
            "at" in dead ? dead.size : dead.physicsData.values.size, Infinity, group);
        if (!("at" in dead)) this.positionData.values.angle = dead.positionData.values.angle;
    }

    protected act(age: number) {
        if (!this.stands()) return this.destroy();
        if (age < this.due) return;
        this.rise();
        this.destroy(false);
    }
}

/**
 * A block of ice: first only its outline, then as solid as a wall for tanks, mobs and all shots until it melts. It does
 * not appear where somebody stands, so that nobody is ever inside one.
 */
export class IceBlock extends Ground {
    constructor(zone: Fields, at: Spot, group?: Group, private caster?: Mob) {
        const { block, warn, melt } = catalog.icewright;
        super(zone, "ice", at, block, warn + melt, group);
        this.inCollisionGrid = true;
        this.physicsData.values.width = block;
        // On nobody's side: a wall lets the shots of its own team live
        this.relationsData.values.team = null;
        this.styleData.values.opacity = .35;
    }

    protected act(age: number) {
        const { block, warn } = catalog.icewright, { x, y } = this.positionData.values;
        if (age !== warn) return;
        if (this.zone.domeGrid.at(x,y,block*Math.SQRT1_2)) return this.destroy(false);
        if (livingInCircle(this.game, x, y, block * Math.SQRT1_2 + 40, unit => !unit.isProjectile()).length) return this.destroy(false);
        this.physicsData.sides = 2;
        this.physicsData.flags |= PhysicsFlags.isSolidWall;
        this.styleData.opacity = 1;
    }

    public override destroy(animate = true) {
        // Open again at once, not only when it has faded
        if (animate) {
            if (this.physicsData.sides && this.game.tick-this.since>=catalog.icewright.warn+catalog.icewright.melt) {
                this.caster?.moves?.melt({x:this.positionData.x,y:this.positionData.y});
            }
            this.physicsData.sides = 0;
            this.physicsData.flags &= ~PhysicsFlags.isSolidWall;
        }
        super.destroy(animate);
    }
}
