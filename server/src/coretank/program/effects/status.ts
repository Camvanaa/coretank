import { SERVER_TPS, VisualEventKind, type Rarity, type ShotGroup } from "../../../../../shared/src";
import type { Element } from "../../../../../shared/src/catalog/affinities";
import { EntityTags } from "../../../Const/Enums";
import LivingEntity from "../../../Entity/Live";
import type { Mob } from "../../../expedition/Mob";
import type GameServer from "../../../Game";
import type { HitKind } from "../../damage";
import { BLAST_COLORS, touchLine } from "../damage";
import type { Caster, FlyingShot } from "../types";
import { registerEffect } from "./index";

type Condition = (target: LivingEntity) => boolean;

const charged = (element: "fire" | "water" | "lightning"): Condition =>
    target => target._elem?.getCachedAuras(target.game.tick).includes(element) ?? false;

const chilled: Condition = target => {
    const status = target._effects?.summary;
    return !!status?.slowPenalty || !!status?.isFrozen || target.isElementallyFrozen();
};

function critical(id: string, matches: Condition) {
    registerEffect(id, count => ({ crit: (_, target) => matches(target) ? 100 * count : 0 }));
}

critical("crit-on-fire", charged("fire"));
critical("crit-on-water", charged("water"));
critical("crit-on-poison", target => !!target._effects?.summary.poisonStacks);
critical("crit-on-cracked", target => (target._effects?.cracks?.until ?? 0) > target.game.tick);

function detonation(condition: string, matches: Condition) {
    for (const [prefix, radius, points] of [["", 105, 69], ["mega-", 700, 125]] as const) {
        registerEffect(`${prefix}blast-on-${condition}`, count => {
            const triggered = new WeakSet<LivingEntity>();
            return {
                hit({ caster, rarity }, target) {
                    if (triggered.has(target) || !matches(target)) return;
                    triggered.add(target);
                    const { x, y } = target.positionData.values;
                    for (let i = 0; i < count; i++) caster.blast(x, y, radius, points, null, rarity);
                },
            };
        });
    }
}

detonation("frost", chilled);
detonation("lightning", charged("lightning"));

registerEffect("execute", () => ({
    execute({ bullet, caster }, target) {
        if (!(target.entityTags & EntityTags.isMob) || target.isProjectile() || target.isExpeditionBoss() || target.isSuperMob()) return;
        const { health, maxHealth } = target.healthData.values;
        if (health <= 0 || health >= maxHealth * 0.15) return;
        const threshold = (target as Mob).isElite ? 0.05 : 0.15;
        if (health >= maxHealth * threshold) return;
        // The hit already paid for armor. Keep the projectile as the killing weapon for loot and credit.
        target.receiveDamage(bullet, health, {
            isWeapon: true, isReduced: true, separateContact: true, executeThreshold: threshold,
            sourceActor: caster.tank.toCombatActorRef(), weaponIndex: caster.weaponIndex,
        });
    },
}));

const CURSE_TICKS = 5 * SERVER_TPS;
const VENOM_INTERVAL = 30;
const alive = (unit: LivingEntity) => !!unit.hash && !unit.deletionAnimation && unit.healthData.values.health > 0;

type GravityCast = { caster: Caster; marks: Map<LivingEntity, number> };
type GravityOwner = { casts: Map<ShotGroup, GravityCast>; targets: Set<LivingEntity> };

/** All marks of one cast share its use, even when several shots hit several targets. */
export class GravityFields {
    private readonly fields = new Map<LivingEntity, GravityOwner>();

    constructor(private readonly game: GameServer) {}

    public add({ caster, group }: FlyingShot, target: LivingEntity) {
        const owner = caster.tank;
        let field = this.fields.get(owner);
        if (!field) this.fields.set(owner, field = { casts: new Map(), targets: new Set() });
        let cast = field.casts.get(group);
        if (!cast) {
            field.casts.set(group, cast = { caster, marks: new Map() });
            if (group.gravitySlots) for (const slot of group.gravitySlots) caster.occupy(slot);
        }
        cast.marks.set(target, this.game.tick + 120 * SERVER_TPS);
        this.game.entities.weaponAreas.add(this);
    }

    public clear(unit?: LivingEntity) {
        this.prune(this.game.tick, unit ?? null);
    }

    private prune(tick: number, remove?: LivingEntity | null) {
        for (const [owner, { casts, targets }] of this.fields) {
            targets.clear();
            const gone = remove === null || owner === remove || !alive(owner) || owner.game !== this.game;
            for (const [group, { caster, marks }] of casts) {
                for (const [target, until] of marks) {
                    if (gone || target === remove || tick >= until || !alive(target) || target.game !== this.game) marks.delete(target);
                    else targets.add(target);
                }
                if (!marks.size) {
                    if (group.gravitySlots) for (const slot of group.gravitySlots) caster.vacate(slot);
                    casts.delete(group);
                }
            }
            if (!targets.size) this.fields.delete(owner);
        }
        if (!this.fields.size) {
            this.game.entities.weaponAreas.delete(this);
            this.game.entities.programGravity = undefined;
        }
    }

    public beforeContacts(tick: number) {
        this.prune(tick);
        if (!this.fields.size) return;
        const { entities } = this.game;
        for (let i = 0; i <= entities.lastId; i++) {
            const shot = entities.inner[i];
            if (!LivingEntity.isLive(shot) || !shot.isProjectile() || !alive(shot)) continue;
            const targets = this.fields.get(shot.duelOwner)?.targets;
            if (!targets) continue;
            const { x, y } = shot.positionData.values;
            let dx = 0, dy = 0;
            for (const target of targets) {
                const p = target.positionData.values;
                const distance = Math.hypot(p.x - x, p.y - y);
                if (!distance) continue;
                dx += (p.x - x) / distance;
                dy += (p.y - y) / distance;
            }
            const v = shot.velocity;
            if ((v.x || v.y) && (dx || dy)) {
                // Turn through a share of the angle without changing the speed of the shot.
                shot.bend(Math.atan2(v.x * dy - v.y * dx, v.x * dx + v.y * dy) / 10);
            }
        }
    }
}

registerEffect("gravity-curse", () => ({
    hit(shot, target) {
        if (!canCurse(target)) return;
        const { game } = shot.caster.tank;
        (game.entities.programGravity ??= new GravityFields(game)).add(shot, target);
    },
}));

type Weakness = "projectiles" | "explosives" | "electricity" | "melee";
type Layer = { caster: Caster; rarity: Rarity; count: number };

function canCurse(target: LivingEntity) {
    return alive(target) && !target.isPhased() && !target.isSpawnProtected() && !target.isSandboxGodMode();
}

/** One queue per afflicted target. Each layer keeps its own beat and damage source across refreshes. */
export class ProgramCurses {
    private readonly game: GameServer;
    private readonly until = { projectiles: 0, explosives: 0, electricity: 0, melee: 0 };
    private venomUntil = 0;
    private layers?: Map<number, Layer[]>;

    constructor(private readonly target: LivingEntity) {
        this.game = target.game;
        this.game.entities.weaponAreas.add(this);
    }

    public weaken(kind: Weakness) {
        this.until[kind] = this.game.tick + CURSE_TICKS;
    }

    public bonus(hit: HitKind | LivingEntity, element: Element | null = null): number {
        const tick = this.game.tick;
        const kind = typeof hit === "string" ? hit : hit.isProjectile() ? "projectile" : "melee";
        let bonus = element === "lightning" && tick < this.until.electricity ? 0.25 : 0;
        if (kind === "projectile" && !element && tick < this.until.projectiles ||
            kind === "explosion" && tick < this.until.explosives ||
            kind === "melee" && tick < this.until.melee) bonus += 0.25;
        return bonus;
    }

    public addVenom(layer: Layer) {
        const tick = this.game.tick;
        if (!this.layers || tick >= this.venomUntil) this.layers = new Map();
        this.venomUntil = tick + CURSE_TICKS;
        const beat = tick + VENOM_INTERVAL;
        let due = this.layers.get(beat);
        if (!due) this.layers.set(beat, due = []);
        due.push(layer);
    }

    public beforeContacts(tick: number) {
        const { target, until } = this;
        if (!alive(target) || target.game !== this.game) return this.clear();
        if (tick >= this.venomUntil) {
            this.layers = undefined;
            if (tick >= until.projectiles && tick >= until.explosives && tick >= until.electricity && tick >= until.melee) this.clear();
            return;
        }
        if (!this.layers) return;
        const due = this.layers.get(tick);
        if (!due) return;
        this.layers.delete(tick);
        const next = this.layers.get(tick + VENOM_INTERVAL);
        if (next) for (const layer of due) next.push(layer);
        else this.layers.set(tick + VENOM_INTERVAL, due);
        for (const { caster, rarity, count } of due) {
            for (let i = 0; i < count; i++) caster.hurt(target, 2, null, rarity, "indirect");
        }
    }

    public clear() {
        this.game.entities.weaponAreas.delete(this);
        this.target.programCurses = undefined;
    }
}

for (const [id, kind] of [
    ["weaken-direct", "projectiles"], ["weaken-explosives", "explosives"],
    ["weaken-lightning", "electricity"], ["weaken-ramming", "melee"],
] as const) {
    registerEffect(id, () => ({
        hit(_, target) {
            if (canCurse(target)) (target.programCurses ??= new ProgramCurses(target)).weaken(kind);
        },
    }));
}

registerEffect("venom-curse", count => ({
    hit({ caster, rarity }, target) {
        if (canCurse(target)) (target.programCurses ??= new ProgramCurses(target)).addVenom({ caster, rarity, count });
    },
}));

const ARCS = {
    "lightning-arc": "lightning", "fire-arc": "fire", "poison-arc": "grass", "blast-arc": null,
} as const;
type ArcId = keyof typeof ARCS;
const ARC_IDS = Object.keys(ARCS) as ArcId[];
const ARC_REFRESH = 2;

/** The first shot registers the whole release. Losing it does not cut other pairs. */
class ProgramArcs {
    private readonly arcs: ArcId[];
    private readonly pairs: number[] = [];
    private startTick?: number;

    constructor(private readonly shot: FlyingShot) {
        this.arcs = ARC_IDS.filter(id => shot.group.effects[id]);
    }

    public start() {
        this.shot.bullet.game.entities.weaponAreas.add(this);
    }

    public beforeContacts(tick: number) {
        const { bullet: { game }, siblings, group, caster } = this.shot;
        // Instant shots may start while the rest of the release is still being built.
        if (this.startTick === undefined) {
            this.startTick = tick;
            for (let i = 1; i < siblings.length; i++) this.pairs.push(i);
        }
        const age = tick - this.startTick;
        let kept = 0;
        for (const i of this.pairs) {
            const left = siblings[i - 1], right = siblings[i];
            if (!alive(left.bullet) || !alive(right.bullet)) continue;
            this.pairs[kept++] = i;
            const a = left.bullet.positionData.values, b = right.bullet.positionData.values;
            if (age % ARC_REFRESH === 0) {
                for (const id of this.arcs) {
                    const element = ARCS[id];
                    game.emitVisualEvent({
                        kind: VisualEventKind.ProgramArc, x: a.x, y: a.y, to: b, radius: Math.hypot(b.x - a.x, b.y - a.y),
                        color: element ? BLAST_COLORS[element] : 0xffb341, durationMs: (ARC_REFRESH + 1) * 1000 / SERVER_TPS,
                    });
                }
            }
            if (age % 5 !== 0) continue;
            touchLine(caster.tank, a, b, 14, (unit, from) => {
                for (const id of this.arcs) {
                    const element = ARCS[id];
                    if (!element && age % 10 !== 0) continue;
                    for (let n = 0; n < group.effects[id]; n++) {
                        if (element) {
                            caster.hurt(unit, 4, element, left.rarity, "indirect", from);
                            if (element === "grass") caster.hurt(unit, 2, element, left.rarity, "poison", from);
                        } else {
                            const { x, y } = unit.positionData.values;
                            caster.blast(x, y, 70, 10, null, left.rarity);
                        }
                    }
                }
            });
        }
        this.pairs.length = kept;
        if (!kept) game.entities.weaponAreas.delete(this);
    }
}

for (const id of ARC_IDS) {
    registerEffect(id, (_, shot) => shot.siblings[0] === shot && ARC_IDS.find(key => shot.group.effects[key]) === id
        ? new ProgramArcs(shot) : null);
}
