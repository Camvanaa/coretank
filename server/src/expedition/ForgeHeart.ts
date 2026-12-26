import { EXPEDITION as catalog, mobRadius } from "../../../shared/src/catalog/expedition";
import { hasActiveDendroCores, MobPlayerHitBudget, triggerDendroCoresInCircle, triggerDendroCoresOnSegment } from "../coretank/elementCombat";
import type LivingEntity from "../Entity/Live";
import { Move, quake, registerBossBook, type BossMoves } from "./BossMoves";
import { oneImpact } from "./FrozenMoves";
import { Mark, Trail } from "./Ground";
import type { Mob } from "./Mob";
import { SuperSkill, Wave, alive, at, distance, inside, offset, type Lane, type Point } from "./SuperSkills";

const heart = catalog.bossMoves.forgeheart;
const turn = 2 * Math.PI;
const rad = Math.PI / 180;
const uncasts = (mob: Mob) => [...mob.followers].filter(m => m.kind === "uncast" && alive(m));

abstract class ForgeMove extends Move {
    protected aimRay(from: Point, angle: number, range: number, radius: number, ticks: number): Lane | undefined {
        if (this.blocked(from, radius, true) || !this.mob.clearPath(this.origin, from)) return;
        const length = this.mob.reach(range, radius, from, angle);
        if (!length) return;
        this.mark(`dash:${2 * radius}`, from, length, angle, ticks);
        return { from, angle, length, width: 2 * radius };
    }
    protected releaseRing(paths: Lane[], speed: number, hit: number, life: number) {
        const intercept = oneImpact();
        for (const line of paths) {
            const shot = this.body("shell", line.from, line.angle, hit, life);
            if (!shot) continue;
            if (this.elementMove) shot.elementMove = this.elementMove;
            shot.onHullHit = intercept;
            this.fly(shot, line.angle, speed, line.length);
        }
    }
    protected pullArena(share: number) {
        const from = this.origin;
        for (const tank of this.zone.targets) {
            if (!alive(tank) || tank.isPhased()) continue;
            const p = at(tank), d = distance(from, p);
            if (d <= 1 || !this.zone.map.inBossArena(p.x, p.y) || !this.mob.clearPath(from, p)) continue;
            this.zone.push(tank, { x: (from.x - p.x) * share / d, y: (from.y - p.y) * share / d });
        }
    }
}

class SparkVolley extends ForgeMove {
    protected override get elementMove() { return "forgeheart:sparks"; }
    public override get warn() { return heart.sparks.warn; }
    private readonly second = this.mob.phase >= 3;
    private heading = this.angle;
    private rings: Lane[][] = [];
    private preview(index: number) {
        const { count, speed, life } = heart.sparks, r = this.size("shell"), paths: Lane[] = [];
        const base = this.heading + (index ? Math.PI / count : 0);
        for (let i = 0; i < count; i++) {
            const a = base + turn * i / count;
            const lane = this.aimRay(this.muzzle(a), a, speed * life, r, this.warn);
            if (lane) paths.push(lane);
        }
        this.rings[index] = paths;
    }
    protected override begin() { this.preview(0); }
    protected override warning(left: number) {
        if (this.second && left === this.warn - heart.sparks.gap) this.preview(1);
    }
    protected override strike() {
        const { speed, hit, life } = heart.sparks;
        this.releaseRing(this.rings[0] ?? [], speed, hit, life);
        return this.second;
    }
    protected override run(age: number) {
        const { gap, speed, hit, life } = heart.sparks;
        if (age < gap) return true;
        this.releaseRing(this.rings[1] ?? [], speed, hit, life);
        return false;
    }
}

class PourCross extends ForgeMove {
    protected override get elementMove() { return "forgeheart:pour"; }
    public override get warn() { return heart.pour.warn; }
    private lines: Lane[] = [];
    protected override begin() {
        const { width } = heart.pour, length = this.reachFor(heart.pour.length), heading = this.mob.positionData.angle = this.angle;
        for (let i = 0; i < 4; i++) {
            const line = this.lane(this.origin, heading + i * Math.PI / 2, length, width);
            if (line.length) this.lines.push(line);
        }
    }
    protected override strike() {
        const { hit, width, lasts, every, burn } = heart.pour, since = this.now;
        const live: Lane[] = [];
        for (const line of this.lines) {
            const length = this.mob.reach(line.length, width / 2, line.from, line.angle);
            if (!length) continue;
            const next = { ...line, length };
            live.push(next);
            const trail = new Trail(this.zone, next.from, next.angle, width, lasts, this.mob, (tank, p) => {
                if (this.now - since >= every && this.mob.clearPath(next.from, p) && this.mob.clearPath(p, at(tank)) && this.brain.burn(tank)) {
                    this.hit(tank, burn, p);
                }
            }, "burn", every);
            trail.physicsData.size = length;
            this.brain.leave(trail);
        }
        this.lanes(live, hit);
        return false;
    }
}

class MoldStamp extends ForgeMove {
    protected override get elementMove() { return "forgeheart:stamp"; }
    public override get warn() { return heart.stamp.warn; }
    private picked = new Set<LivingEntity>();
    private spots: (Point | undefined)[] = [];
    private preview(elapsed: number) {
        const { count, gap, radius, lead } = heart.stamp, i = elapsed / gap;
        if (!Number.isInteger(i) || i < 0 || i >= count) return;
        const tanks = this.brain.nearest(Infinity);
        if (!tanks.length) return;
        const fresh = tanks.find(t => !this.picked.has(t));
        const tank = fresh ?? tanks[0];
        this.picked.add(tank);
        const p = at(tank);
        const raw = fresh ? p : { x: p.x + tank.velocity.x * lead, y: p.y + tank.velocity.y * lead };
        const spot = !this.blocked(raw, 0, true) && this.mob.clearPath(this.origin, raw) ? raw : p;
        if (this.blocked(spot, 0, true) || !this.mob.clearPath(this.origin, spot)) return;
        this.spots[i] = spot;
        this.circle(spot, radius);
    }
    protected override warning(left: number) { this.preview(this.warn - left); }
    protected override run(age: number) {
        const { count, gap, radius, hit } = heart.stamp, i = age / gap;
        if (Number.isInteger(i)) {
            const p = this.spots[i];
            if (p && this.mob.clearPath(this.origin, p)) this.impact([p], radius, hit);
        }
        return age < (count - 1) * gap;
    }
}

class CastOut extends ForgeMove {
    public override get warn() { return heart.cast.warn; }
    private spots: Point[] = [];
    protected override begin() {
        const { count, limit, gap, rarity } = heart.cast;
        const room = Math.min(count, limit - uncasts(this.mob).length);
        if (room <= 0) return;
        const r = mobRadius("uncast", rarity);
        const away = this.mob.physicsData.size + r + gap, heading = this.mob.positionData.angle = this.angle;
        for (const side of [-1, 1]) {
            if (this.spots.length >= room) break;
            for (const shift of [0, .3, -.3, .6, -.6]) {
                const p = offset(this.origin, heading + side * Math.PI / 2 + shift, away);
                if (this.blocked(p, r) || !this.mob.clearPath(this.origin, p) || this.spots.some(q => distance(p, q) < 2 * r)) continue;
                this.spots.push(p);
                this.circle(p, r);
                break;
            }
        }
    }
    protected override strike() {
        const { limit, rarity } = heart.cast;
        const r = mobRadius("uncast", rarity);
        for (const p of this.spots) {
            if (uncasts(this.mob).length >= limit) break;
            if (this.blocked(p, r) || !this.mob.clearPath(this.origin, p)) continue;
            const unit = this.zone.spawnMob("uncast", rarity, p.x, p.y);
            this.mob.adopt(unit, true);
        }
        return false;
    }
}

class Intake extends ForgeMove {
    public override get warn() { return heart.intake.warn; }
    private heading = this.angle;
    private vents: Mob[] = [];
    private rings: Lane[][] = [];
    private get scorchRadius() { return this.mob.physicsData.size + heart.intake.scorch; }
    protected override begin() {
        this.mob.positionData.angle = this.heading;
        this.brain.show("intake");
        this.circle(this.origin, this.scorchRadius);
        this.mark("ring", this.origin, heart.overload.radius, 0, this.warn);
    }
    private previewRing(index: number) {
        const { count, speed, life, gap, turn: shift, preview } = heart.intake;
        const r = this.size("shell"), opening = gap * rad, span = turn - opening;
        const start = this.heading + index * shift * rad + opening / 2, paths: Lane[] = [];
        for (let i = 0; i < count; i++) {
            const a = start + span * i / (count - 1);
            const lane = this.aimRay(this.muzzle(a), a, speed * life, r, preview);
            if (lane) paths.push(lane);
        }
        this.rings[index] = paths;
    }
    protected override strike() {
        const { lasts } = heart.intake, size = mobRadius("vent", this.mob.rarity);
        // Half of a vent sits in the shell, at every size of the Boss
        const away = this.mob.physicsData.size + size / 2;
        for (const side of [-1, 1]) {
            const a = this.heading + side * Math.PI / 2;
            const d = this.mob.reach(away, size, this.origin, a, true), p = offset(this.origin, a, d);
            if (this.blocked(p, size)) continue;
            const unit = this.zone.spawnMob("vent", this.mob.rarity, p.x, p.y);
            this.mob.adopt(unit);
            unit.positionData.angle = a;
            unit.sweep(true);
            unit.orders = () => unit.halt();
            unit.onRoundEnd = () => {
                this.vents = this.vents.filter(v => v !== unit);
                this.cancel();
            };
            this.vents.push(unit);
        }
        if (!this.vents.length) return false;
        this.mark("circle:field:live", this.origin, this.scorchRadius, 0, lasts);
        this.mark("ring", this.origin, heart.overload.radius, 0, lasts);
        return true;
    }
    protected override run(age: number) {
        const { lasts, pull, rings, preview, speed, hit, life, burn } = heart.intake;
        if (age >= lasts || !this.vents.length || this.vents.some(v => !alive(v))) return false;
        this.pullArena(pull);
        const from = this.origin, limit = this.scorchRadius;
        const budget = hasActiveDendroCores(this.zone.game) ? new MobPlayerHitBudget() : null;
        this.mob.withHitBudget(budget, () => {
            for (const tank of this.zone.targets.slice()) {
                const p = at(tank);
                if (!tank.isPhased() && distance(from, p) <= limit && this.mob.clearPath(from, p) && this.brain.burn(tank)) {
                    this.hit(tank, burn, from);
                }
            }
        });
        if (budget) {
            triggerDendroCoresInCircle(this.zone.game, this.mob, from.x, from.y, limit, this.now, { playerHitBudget: budget });
        }
        for (let i = 0; i < rings.length; i++) {
            if (age === rings[i] - preview) this.previewRing(i);
            if (age === rings[i]) this.releaseRing(this.rings[i] ?? [], speed, hit, life);
        }
        return true;
    }
    protected override end() {
        for (const vent of this.vents) {
            vent.onRoundEnd = undefined;
            if (alive(vent)) vent.destroy(false);
        }
        this.vents = [];
        this.brain.show();
    }
}

class QuadSweep extends ForgeMove {
    protected override get elementMove() { return "forgeheart:sweep"; }
    public override get warn() { return heart.sweep.warn; }
    private heading = this.angle;
    private beams: Mark[] = [];
    private struck = new WeakSet<LivingEntity>();
    protected override begin() {
        const { arms, turn: sweep } = heart.sweep, length = this.reachFor(heart.sweep.length);
        for (let i = 0; i < arms; i++) {
            this.mark(`sector:${sweep / 2}`, this.origin, length, this.heading + i * turn / arms, this.warn);
        }
    }
    protected override run(age: number) {
        const { arms, turn: sweep, width, lasts, hit } = heart.sweep, length = this.reachFor(heart.sweep.length);
        if (age >= lasts) return false;
        const from = this.origin, a = this.mob.positionData.angle = this.heading + (age / (lasts - 1) - .5) * sweep * rad;
        const budget = hasActiveDendroCores(this.zone.game) ? new MobPlayerHitBudget() : null;
        for (let i = 0; i < arms; i++) {
            const angle = a + i * turn / arms, reach = this.mob.reach(length, width / 2, from, angle);
            const beam = this.beams[i] ??= this.mark(`lane:${width}:live`, from, reach, angle, lasts);
            beam.positionData.angle = angle;
            beam.physicsData.size = reach;
            this.mob.withHitBudget(budget, () => {
                for (const tank of this.zone.targets.slice()) {
                    if (!this.struck.has(tank) && inside({ from, angle, length: reach, width }, at(tank)) && this.hit(tank, hit)) {
                        this.struck.add(tank);
                    }
                }
            });
            if (budget && reach > 0) {
                triggerDendroCoresOnSegment(this.zone.game, this.mob, from.x, from.y, from.x + reach * Math.cos(angle), from.y + reach * Math.sin(angle), width * 0.5, this.now, {
                    moveKind: "forgeheart:sweep",
                    playerHitBudget: budget,
                });
            }
        }
        return true;
    }
    protected override end() { this.beams = []; }
}

class Overload extends ForgeMove {
    protected override get elementMove() { return "forgeheart:overload"; }
    public override get warn() { return heart.overload.pullTicks + heart.overload.warn; }
    private cells: Point[] = [];
    protected override begin() {
        const { cells, cellRadius, cellOffset, radius, pullTicks } = heart.overload, cellDistance = this.reachFor(heart.overload.cellDistance);
        const base = this.angle + cellOffset * rad;
        this.brain.show("overload");
        const clear = this.zone.isSpiral ? 100 : 0;
        const minDist = this.zone.isSpiral ? this.mob.physicsData.size + 120 : this.mob.physicsData.size;
        const tryAdd = (a: number, checkSep: boolean): boolean => {
            let p = offset(this.origin, a, cellDistance);
            if (this.blocked(p, clear) || !this.mob.clearPath(this.origin, p)) {
                const d = this.mob.reach(cellDistance, Math.max(20, clear), this.origin, a, true);
                p = offset(this.origin, a, Math.max(0, d - (clear ? 1 : 0)));
                if (d <= minDist || this.blocked(p, clear)) return false;
            }
            if (checkSep && this.cells.some(c => distance(c, p) < cellRadius * 1.5)) return false;
            this.cells.push(p);
            this.mark("circle:cool", p, cellRadius, 0, pullTicks);
            return true;
        };
        for (let i = 0; i < cells; i++) {
            tryAdd(base + i * turn / cells, false);
        }
        if (this.zone.isSpiral && this.cells.length < cells) {
            const inward = this.brain.inward;
            for (let k = 0; k < 36 && this.cells.length < cells; k++) {
                const sign = k % 2 ? -1 : 1;
                tryAdd(inward + sign * Math.ceil(k / 2) * (Math.PI / 36), true);
            }
        }
        this.mark("ring", this.origin, radius, 0, pullTicks);
    }
    protected override warning(left: number) {
        const { warn, pull, radius, cellRadius } = heart.overload;
        if (left > warn) this.pullArena(pull);
        else if (left === warn) {
            this.circle(this.origin, radius, warn);
            // Marked anew, so that they lie on top of the red circle
            for (const p of this.cells) this.mark("circle:cool", p, cellRadius, 0, warn);
        }
    }
    protected override strike() {
        const { radius, cellRadius, hit } = heart.overload;
        const budget = hasActiveDendroCores(this.zone.game) ? new MobPlayerHitBudget() : null;
        this.mob.withHitBudget(budget, () => {
            for (const tank of this.zone.targets.slice()) {
                const p = at(tank);
                if (distance(this.origin, p) > radius) continue;
                if (this.cells.some(c => distance(c, p) <= cellRadius)) continue;
                this.hit(tank, hit);
            }
        });
        if (budget) {
            triggerDendroCoresInCircle(this.zone.game, this.mob, this.origin.x, this.origin.y, radius, this.now, {
                moveKind: "forgeheart:overload",
                exclude: (cx, cy) => this.cells.some(c => distance(c, { x: cx, y: cy }) <= cellRadius),
                playerHitBudget: budget,
            });
        }
        return false;
    }
    protected override end() { this.brain.show(); }
}

export class TripleTide extends SuperSkill {
    protected readonly spec = catalog.superSkills.forgeheart;
    private centre!: Point;
    private heading = 0;
    private wave?: Wave;
    protected override ready(target: LivingEntity) {
        const p = at(target);
        return this.zone.map.inBossArena(p.x, p.y) && this.mob.clearPath(this.origin, p);
    }
    protected begin(target: LivingEntity) {
        const { radius, gap } = this.spec;
        this.centre = this.origin;
        this.heading = this.mob.positionData.angle = this.mob.aim(target) + Math.PI / 4;
        this.mob.brain?.show("overload");
        this.mark(`wave:${gap}:warn`, this.centre, radius, this.heading, this.warn);
    }
    protected override strike() { return true; }
    protected override run(age: number) {
        const { rounds, lasts, radius, gap, turn: shift, hit } = this.spec;
        if (age && this.wave) {
            const prev = Math.floor((age - 1) / lasts), step = (age - 1) % lasts + 1;
            const inward = prev % 2 === 1;
            const prevR = radius * (inward ? 1 - (step - 1) / lasts : (step - 1) / lasts);
            const r = radius * (inward ? 1 - step / lasts : step / lasts);
            const budget = hasActiveDendroCores(this.zone.game) ? new MobPlayerHitBudget() : null;
            this.mob.withHitBudget(budget, () => {
                this.wave!.advance(this.zone.targets, r, tank => this.hit(tank, hit, this.centre));
            });
            if (budget) {
                triggerDendroCoresInCircle(this.zone.game, this.mob, this.centre.x, this.centre.y, Math.max(prevR, r), this.now, {
                    minRadius: Math.min(prevR, r),
                    exclude: (cx, cy) => this.wave!.inGap(cx, cy),
                    playerHitBudget: budget,
                });
            }
        }
        if (age >= rounds * lasts) return false;
        const preview = age + this.warn;
        if (preview % lasts === 0) {
            const idx = preview / lasts;
            if (idx > 0 && idx < rounds) {
                this.mark(`wave:${gap}:warn`, this.centre, radius, this.heading + idx * shift * rad, this.warn);
            }
        }
        if (age % lasts === 0) {
            const idx = age / lasts, inward = idx % 2 === 1;
            const angle = this.heading + idx * shift * rad;
            this.mark(`wave:${gap}${inward ? ":in" : ""}`, this.centre, radius, angle, lasts);
            this.wave = new Wave(this.centre, angle, gap * rad);
            this.wave.advance(this.zone.targets, inward ? radius : 0, tank => this.hit(tank, hit, this.centre));
        }
        return true;
    }
    protected override end(cut: boolean) {
        this.wave = undefined;
        if (cut) this.mob.brain?.show();
        else this.mob.brain?.rest();
    }
}

registerBossBook("forgeheart", [
    { move: SparkVolley, ...heart.sparks, role: "light", ranged: true },
    { move: PourCross, ...heart.pour, ranged: true },
    { move: MoldStamp, ...heart.stamp, band: "mid-far", ranged: true },
    { move: CastOut, ...heart.cast, ready: (brain: BossMoves) => uncasts(brain.mob).length < heart.cast.limit },
    { move: Intake, ...heart.intake, phase: 2 },
    { move: QuadSweep, ...heart.sweep, phase: 2, band: "mid-far", ranged: true },
    { move: Overload, ...heart.overload, role: "heavy" },
    quake,
]);
