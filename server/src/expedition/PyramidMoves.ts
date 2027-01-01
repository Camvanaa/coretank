import { SERVER_TPS } from "../../../shared/src";
import { EXPEDITION as catalog, mobWallRadius, type Species } from "../../../shared/src/catalog/expedition";
import { PYRAMID_MOVES } from "../../../shared/src/catalog/pyramidMobs";
import { PositionFlags } from "../Const/Enums";
import { livingInCircle } from "../coretank/abilities/area";
import { hasActiveDendroCores, triggerDendroCoresInCircle, triggerDendroCoresInSector, triggerDendroCoresOnSegment } from "../coretank/elementCombat";
import type LivingEntity from "../Entity/Live";
import { solidContact } from "../Physics/SolidWalls";
import type { Fields } from "./Fields";
import { oneImpact } from "./FrozenMoves";
import type { Mark } from "./Ground";
import type { Mob } from "./Mob";
import { Move, type Book } from "./MobMoves";
import { SecondDynasty } from "./Pharaoh";
import { Jackal, Obelisk, Sandglass, Sarcophagus, Scarab } from "./PyramidMobs";
import { BeamSweep, Dash, Formation, SuperSkill, alive, at, distance, inside, offset, ramFrom, type Lane, type Point } from "./SuperSkills";

const rules = PYRAMID_MOVES;
const skills = PYRAMID_MOVES.superSkills;
const turn = 2 * Math.PI;
const rad = Math.PI / 180;
const toward = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);

/**
 * Shared landing validation for Jackal Guard ambushes.
 * Guarantees the spot is walkable, outside walls/domes, inside the same room as both
 * Jackal and target (never across a wall), and has a clear lunge line.
 */
interface AmbushSpot {
    readonly spot: Point;
    readonly angle: number;
    readonly length: number;
}

function isWalkableSameRoom(mob: Mob, zone: Fields, from: Point, targetPos: Point, p: Point): boolean {
    const r = mob.physicsData.size;
    const wr = mobWallRadius(r);
    if (zone.map.walls.isWall(p.x, p.y) || zone.map.shores.isWall(p.x, p.y)) return false;
    if (zone.map.mobWalls.contact(p.x, p.y, wr) || solidContact(zone.game, p.x, p.y, wr)) return false;
    if (zone.domeGrid.at(p.x, p.y, r)) return false;
    const cell = zone.map.at(p.x, p.y);
    if (cell && (cell.tile === "#" || cell.tile === "~" || cell.tile === "=")) return false;
    return mob.clearPath(targetPos, p) && mob.clearPath(from, p);
}

function pickAmbushSpot(
    mob: Mob,
    zone: Fields,
    target: LivingEntity,
    awayBase: number,
    lungeBase: number,
    width: number,
    preferOffsets: readonly number[] = [0.785, -0.785, 1.309, -1.309]
): AmbushSpot | undefined {
    const from = at(mob);
    const tp = at(target);
    if (!mob.clearPath(from, tp)) return undefined;
    const vx = target.velocity.x;
    const vy = target.velocity.y;
    const forward = Math.hypot(vx, vy) > 0.5 ? Math.atan2(vy, vx) : toward(from, tp);
    const rear = forward + Math.PI;
    const r = mob.physicsData.size;
    const distances = [mob.reachFor(awayBase), awayBase, Math.min(awayBase, 260)].filter(
        (d, i, arr) => d > 0 && arr.indexOf(d) === i
    );
    const offsets = [
        ...preferOffsets,
        0.785, -0.785, 1.309, -1.309, 0.35, -0.35, 0, 1.83, -1.83, 2.36, -2.36, Math.PI,
    ];
    for (const d of distances) {
        for (const off of offsets) {
            const a = rear + off;
            const p = offset(tp, a, d);
            if (!isWalkableSameRoom(mob, zone, from, tp, p)) continue;
            // Ensure no wall sliver clips the body along the approach from target to landing spot.
            if (mob.reach(d, r, tp, a, true) < d - 1) continue;
            const lungeAngle = toward(p, tp);
            const lungeLen = mob.reach(mob.reachFor(lungeBase), width / 2, p, lungeAngle);
            if (lungeLen < 80) continue;
            return { spot: p, angle: lungeAngle, length: lungeLen };
        }
    }
    return undefined;
}

// ---------------------------------------------------------------------------
// 1. Scarab (圣甲虫): wall-clipped charge + Epic shell tuck + Super Wheel
// ---------------------------------------------------------------------------

class ScarabCharge extends Move {
    private line!: Lane;
    private dash?: Dash;
    private previous?: Point;
    private struck = new WeakSet<LivingEntity>();

    public override get warn() { return this.mob.dodgeTicks(this.target, rules.scarab.warn); }
    public override get moving() { return !!this.dash; }
    public override get charging() { return !!this.dash; }
    public override ready() { return !this.mob.held && (this.mob as Scarab).isAwake; }

    protected override begin() {
        const heading = this.mob.positionData.angle = this.mob.aim(this.target);
        this.line = this.lane(
            this.origin,
            heading,
            this.mob.chargeRange(rules.scarab.length),
            2 * this.mob.physicsData.size,
            this.warn,
            "dash"
        );
    }

    public override wall(nx: number, ny: number) {
        if (this.dash && nx * Math.cos(this.line.angle) + ny * Math.sin(this.line.angle) < 0) {
            this.cancel();
        }
    }

    protected override strike() {
        if (!this.line.length || this.mob.held) return false;
        this.dash = new Dash(this.mob, this.zone, this.line);
        return true;
    }

    protected override run() {
        if (this.mob.held) return false;
        const p = this.origin;
        const stuck = this.previous !== undefined && distance(this.previous, p) < 0.001;
        this.previous = p;
        if (stuck) return false;
        return this.dash!.step(rules.scarab.speed, (tank, from) => {
            if (!this.struck.has(tank) && this.hit(tank, rules.scarab.hit, from)) this.struck.add(tank);
        });
    }

    protected override end(cut: boolean) {
        const dashed = !!this.dash;
        this.dash?.stop();
        this.dash = undefined;
        if (!cut && dashed && this.epic && alive(this.mob)) {
            (this.mob as Scarab).tuckShell(rules.scarab.shellTicks);
        }
    }
}

/** Super Scarab: Sequential Ring Rush (甲虫环冲). Launches up to 4 scarabs sequentially across the center. */
class ScarabWheel extends Formation {
    protected readonly spec = skills.scarab;
    private warnTicks: number = skills.scarab.warn;
    public override get warn() { return this.spec.form + this.warnTicks; }
    private retry = 0;

    protected override ready(target: LivingEntity) {
        if (!(this.mob as Scarab).isAwake || this.mob.held || this.now < this.retry || !this.mob.clearPath(this.origin, at(target))) {
            return false;
        }
        this.retry = this.now + catalog.aggression.retry;
        this.warnTicks = this.mob.dodgeTicks(target, this.spec.warn);
        const { count, attempts } = this.spec;
        const radius = this.reachFor(this.spec.radius);
        this.members();
        if (this.pack.some(m => m.isBusy || m.held || m.jammed || m.returning || m.orders)) {
            this.pack = [];
            return false;
        }
        const centre = at(target);
        const existing = this.pack.slice();
        for (let i = 0; i < attempts; i++) {
            const base = this.mob.aim(target) + Math.PI + turn * i / attempts;
            const openSlots: { from: Point; angle: number }[] = [];
            for (let j = 0; j < count; j++) {
                const a = base + turn * j / count;
                const from = offset(centre, a, radius);
                const angle = a + Math.PI;
                if (this.mob.clearPath(centre, from)) openSlots.push({ from, angle });
            }
            const mobSlotIdx = openSlots.findIndex(
                s =>
                    this.open(s.from, this.mob.physicsData.size) &&
                    this.canJoin(this.mob, s.from) &&
                    this.mob.reach(2 * radius, this.mob.physicsData.size, s.from, s.angle, true) >= radius
            );
            if (mobSlotIdx < 0) continue;
            const mobSlot = openSlots.splice(mobSlotIdx, 1)[0];
            const orderedSlots: { from: Point; angle: number; size: number }[] = [
                { ...mobSlot, size: this.mob.physicsData.size },
            ];
            const orderedPack: Mob[] = [this.mob];
            const unusedSlots: { from: Point; angle: number }[] = [];
            const extras = existing.slice(1);
            for (const slot of openSlots) {
                const idx = extras.findIndex(
                    m =>
                        this.open(slot.from, m.physicsData.size) &&
                        this.canJoin(m, slot.from) &&
                        this.mob.reach(2 * radius, m.physicsData.size, slot.from, slot.angle, true) >= radius
                );
                if (idx >= 0) {
                    const m = extras.splice(idx, 1)[0];
                    orderedPack.push(m);
                    orderedSlots.push({ ...slot, size: m.physicsData.size });
                } else {
                    unusedSlots.push(slot);
                }
            }
            for (const slot of unusedSlots) {
                if (
                    orderedSlots.length < count &&
                    this.open(slot.from, this.recruitSize) &&
                    this.mob.reach(2 * radius, this.recruitSize, slot.from, slot.angle, true) >= radius
                ) {
                    orderedSlots.push({ ...slot, size: this.recruitSize });
                }
            }
            if (orderedSlots.length >= 2) {
                this.slots = orderedSlots;
                this.pack = orderedPack;
                return true;
            }
        }
        // Cramped room fallback: launch Super Scarab solo from its current position.
        const selfLen = this.mob.reach(2 * radius, this.mob.physicsData.size, this.origin, this.mob.aim(target), true);
        if (selfLen >= 120 && (this.zone.isSpiral || distance(this.origin, centre) <= 2 * radius)) {
            this.slots = [{ from: this.origin, angle: this.mob.aim(target), size: this.mob.physicsData.size }];
            this.pack = [this.mob];
            return true;
        }
        this.pack = [];
        return false;
    }

    protected begin() {
        const radius = this.reachFor(this.spec.radius);
        this.assemble((from, angle, size) => {
            const len = this.mob.reach(2 * radius, size, from, angle, true);
            return { from, angle, width: size * 2, length: len };
        });
        this.pack = [];
        for (const { unit } of this.rush) {
            if (unit instanceof Scarab) {
                unit.wakeImmediate();
                unit.breakFormation = () => this.cancel();
            }
            if (this.children.has(unit)) {
                unit.group = this.mob.group;
                unit.onRoundEnd = () => this.children.delete(unit);
            }
        }
        if (!this.rush.length) this.cancel();
    }

    private preview(elapsed: number) {
        this.rush.forEach(({ line }, i) => {
            if (i * this.spec.gap === elapsed && line.length > 0) {
                this.mark(`dash:${line.width}`, line.from, line.length, line.angle, this.warnTicks);
            }
        });
    }

    protected override warning(left: number) {
        if (this.rush.some(({ unit, line }) => !alive(unit) || !this.canJoin(unit, line.from))) return this.cancel();
        super.warning(left);
        this.preview(this.warnTicks - left);
    }

    protected override run(age: number) {
        this.preview(age + this.warnTicks);
        const { speed, hit, gap } = this.spec;
        let moving = false;
        for (let i = 0; i < this.rush.length; i++) {
            const { unit, line, struck } = this.rush[i];
            const step = age - i * gap;
            if (step < 0) {
                moving = true;
                continue;
            }
            if ((step - 1) * speed >= line.length) continue;
            if (!alive(unit) || unit.held) continue;
            const a = at(unit);
            const b = offset(line.from, line.angle, Math.min(step * speed, line.length));
            if (!unit.clearPath(a, b) || !unit.advanceTo(b)) continue;
            for (const tank of this.zone.targets.slice()) {
                const reach = Math.max(line.width/2,unit.physicsData.size+tank.physicsData.size);
                if (struck.has(tank)) continue;
                const from = ramFrom(unit,tank,a,b,reach);
                if (!from) continue;
                struck.add(tank);
                this.hit(tank,hit,from);
                if (!this.active) return false;
            }
            if (step * speed < line.length) moving = true;
        }
        return moving;
    }

    protected override end(cut: boolean) {
        for (const { unit } of this.rush) {
            if (unit instanceof Scarab) unit.breakFormation = undefined;
        }
        super.end();
        if (!cut && alive(this.mob)) this.mob.stunned(this.spec.down);
    }
}

// ---------------------------------------------------------------------------
// 2. Mummy (裹尸车): Epic bandage shot + Super Bandage Bind
// ---------------------------------------------------------------------------

class BandageShot extends Move {
    public override get warn() { return rules.mummy.warn; }
    private shot = this.rangedShot(rules.mummy);
    private line?: Lane;

    protected override begin() {
        const { speed, range } = this.shot;
        const angle = this.mob.positionData.angle = this.aim(speed);
        const r = this.size("shell");
        this.line = this.flightPath(this.edge(angle, r), angle, range, r);
    }

    protected override run() {
        if (!this.line) return false;
        if (this.lost()) return true;
        const { slow, slowTicks } = rules.mummy;
        const { speed, life, hit } = this.shot;
        const shot = this.round("shell", this.line.from, this.line.angle, hit, life, "bandage");
        if (shot) {
            shot.onHullHit = tank => {
                tank.applyEffect("slow", { amount: slow, durationSec: slowTicks / SERVER_TPS, sourceKey: "mummy:bandage" });
                return false;
            };
            this.fly(shot, this.line.angle, speed, this.line.length);
        }
        return false;
    }
}

/** Super Mummy: Entombing Wraps (缠缚葬礼). 5-bandage fan -> pull -> free-dodge warned slam -> stagger. */
class BandageBind extends SuperSkill {
    protected readonly spec = skills.mummy;
    private paths: Lane[] = [];

    protected override ready(target: LivingEntity) {
        return this.mob.clearPath(this.origin, at(target));
    }

    protected begin(target: LivingEntity) {
        const { count, half, speed, life, pullTicks } = this.spec;
        const shot = this.skillShot(speed, life);
        const heading = this.mob.positionData.angle = this.mob.lead(target, shot.speed, this.warn, this.origin);
        const r = this.size("shell");
        this.paths = [];
        for (let i = 0; i < count; i++) {
            const angle = heading + half * (2 * i / (count - 1) - 1);
            const line = this.flightPath(this.edge(angle, r), angle, shot.range, r);
            if (line) this.paths.push(line);
        }
        this.mark("ring:hold", this.origin, this.reachFor(this.spec.pullRadius), 0, this.warn + pullTicks);
    }

    protected override strike() {
        const { speed, life, hit, slow, slowTicks } = this.spec;
        const scaled = this.skillShot(speed, life);
        const intercept = oneImpact();
        for (const line of this.paths) {
            const shot = this.body("shell", line.from, line.angle, hit, scaled.life, undefined, "bandage");
            if (!shot) continue;
            shot.onHullHit = tank => {
                if (intercept(tank)) return true;
                tank.applyEffect("slow", { amount: slow, durationSec: slowTicks / SERVER_TPS, sourceKey: "mummy:bandage" });
                return false;
            };
            this.fly(shot, line.angle, scaled.speed, line.length);
        }
        return true;
    }

    protected override run(age: number) {
        const { pullTicks, pull, slamWarn, slamHit } = this.spec;
        const pullRadius = this.reachFor(this.spec.pullRadius);
        const slamRadius = this.reachFor(this.spec.slamRadius);
        if (age < pullTicks) {
            const from = this.origin;
            for (const tank of this.zone.targets) {
                if (!alive(tank) || tank.isPhased()) continue;
                const p = at(tank);
                const d = distance(from, p);
                if (d <= 1 || d > pullRadius || !this.mob.clearPath(from, p)) continue;
                this.zone.push(tank, { x: (from.x - p.x) * pull / d, y: (from.y - p.y) * pull / d });
            }
            return true;
        }
        if (age === pullTicks) {
            this.circle(this.origin, slamRadius, slamWarn);
        }
        if (age < pullTicks + slamWarn) return true;
        this.impact([this.origin], slamRadius, slamHit);
        return false;
    }

    protected override end(cut: boolean) {
        this.paths = [];
        if (!cut && alive(this.mob)) this.mob.stunned(this.spec.down);
    }
}

// ---------------------------------------------------------------------------
// 3. Sarcophagus (石棺): Sector pull + Epic lid slam + Super Tomb Devour
// ---------------------------------------------------------------------------

class CoffinPull extends Move {
    protected override get elementMove() { return "sarcophagus:slam"; }
    public override get warn() { return rules.sarcophagus.warn; }
    private heading = 0;

    protected override begin() {
        const { half } = rules.sarcophagus;
        this.heading = this.mob.positionData.angle = this.mob.aim(this.target);
        this.mark(`sector:${half}:hold`, this.origin, this.reachFor(rules.sarcophagus.length), this.heading, this.warn);
    }

    protected override strike() {
        const { half, lasts } = rules.sarcophagus;
        (this.mob as Sarcophagus).setAction("open");
        this.mark(`sector:${half}:live`, this.origin, this.reachFor(rules.sarcophagus.length), this.heading, lasts);
        return true;
    }

    protected override run(age: number) {
        const { half, lasts, pull, slamWarn, slamHit } = rules.sarcophagus;
        const length = this.reachFor(rules.sarcophagus.length);
        const cosHalf = Math.cos(half * rad);
        const from = this.origin;

        if (this.epic && age === lasts - slamWarn) {
            this.mark(`sector:${half}`, from, length, this.heading, slamWarn);
        }

        if (age < lasts) {
            for (const tank of this.zone.targets) {
                if (!alive(tank) || tank.isPhased()) continue;
                const p = at(tank);
                const d = distance(from, p);
                if (d <= 1 || d > length || Math.cos(toward(from, p) - this.heading) < cosHalf) continue;
                if (!this.mob.clearPath(from, p)) continue;
                this.zone.push(tank, { x: (from.x - p.x) * pull / d, y: (from.y - p.y) * pull / d });
            }
            return true;
        }

        if (this.epic) {
            for (const tank of this.zone.targets.slice()) {
                const p = at(tank);
                const d = distance(from, p);
                if (d > length || (d > 1e-6 && Math.cos(toward(from, p) - this.heading) < cosHalf)) continue;
                this.hit(tank, slamHit, from, "sarcophagus:slam");
            }
            if (hasActiveDendroCores(this.zone.game)) {
                triggerDendroCoresInSector(this.zone.game, this.mob, from.x, from.y, this.heading, half * rad, length, this.now, {
                    moveKind: "sarcophagus:slam",
                });
            }
        }
        return false;
    }

    protected override end() {
        (this.mob as Sarcophagus).setAction();
    }
}

/** Super Sarcophagus: Tomb Devour (冥棺吞噬). Pull ring -> free-dodge slam -> summon up to 2 Mythic mummies -> stagger. */
class TombDevour extends SuperSkill {
    protected override get elementMove() { return "sarcophagus:slam"; }
    protected readonly spec = skills.sarcophagus;
    protected override get selfCentred() { return true; }

    protected begin() {
        (this.mob as Sarcophagus).setAction("open");
        this.mark("ring:hold", this.origin, this.reachFor(this.spec.reach), 0, this.warn + this.spec.pullTicks);
    }

    protected override strike() { return true; }

    protected override run(age: number) {
        const { pullTicks, pull, slamWarn, hit, count } = this.spec;
        const reach = this.reachFor(this.spec.reach);
        const slamRadius = this.reachFor(this.spec.slamRadius);
        const from = this.origin;

        if (age < pullTicks) {
            for (const tank of this.zone.targets) {
                if (!alive(tank) || tank.isPhased()) continue;
                const p = at(tank);
                const d = distance(from, p);
                if (d <= 1 || d > reach || !this.mob.clearPath(from, p)) continue;
                this.zone.push(tank, { x: (from.x - p.x) * pull / d, y: (from.y - p.y) * pull / d });
            }
            return true;
        }
        if (age === pullTicks) {
            this.circle(from, slamRadius, slamWarn);
        }
        if (age < pullTicks + slamWarn) return true;

        this.impact([from], slamRadius, hit);
        const spots = this.places(from, this.mob.physicsData.size + 120, 100, count, 12);
        for (const p of spots) this.summon("mummy", p, count);
        return false;
    }

    protected override end(cut: boolean) {
        (this.mob as Sarcophagus).setAction();
        if (!cut && alive(this.mob)) this.mob.stunned(this.spec.down);
    }
}

// ---------------------------------------------------------------------------
// 4. Obelisk (方尖碑): Sweeping Sunbeam (Epic opposite pair) + Super Solar Cross
// ---------------------------------------------------------------------------

class SunBeam extends Move {
    protected override get elementMove() { return "obelisk:beam"; }
    public override get warn() { return rules.obelisk.warn; }
    private heading = 0;
    private beams: Mark[] = [];
    private sweeps = [new BeamSweep(),new BeamSweep()];
    private struck = new WeakSet<LivingEntity>();

    protected override begin() {
        const { turn: sweep, width } = rules.obelisk;
        const length = this.mob.attackRange(rules.obelisk.length);
        this.heading = this.mob.positionData.angle = this.mob.aim(this.target);
        const arms = this.epic ? 2 : 1;
        for (let i = 0; i < arms; i++) {
            const a = this.heading + i * Math.PI;
            this.mark(`sector:${sweep / 2}`, this.origin, length, a, this.warn);
            const startAngle = a - (sweep / 2) * rad;
            const reach = this.mob.reach(length, width / 2, this.origin, startAngle);
            if (reach > 0) this.mark(`lane:${width}`, this.origin, reach, startAngle, this.warn);
        }
    }

    protected override strike() {
        (this.mob as Obelisk).setAction("beam");
        return true;
    }

    protected override run(age: number) {
        const { turn: sweep, width, lasts, hit } = rules.obelisk;
        const length = this.mob.attackRange(rules.obelisk.length);
        const arms = this.epic ? 2 : 1;
        if (age >= lasts) return false;
        const from = this.origin;
        const a = this.mob.positionData.angle = this.heading + (age / (lasts - 1) - 0.5) * sweep * rad;
        for (let i = 0; i < arms; i++) {
            const angle = a + i * Math.PI;
            const reach = this.mob.reach(length, width / 2, from, angle);
            const beam = this.beams[i] ??= this.mark(`lane:${width}:live`, from, reach, angle, lasts);
            beam.positionData.x = from.x;
            beam.positionData.y = from.y;
            beam.positionData.angle = angle;
            beam.physicsData.size = reach;
            if (reach > 0) {
                const line: Lane = { from, angle, length: reach, width };
                const swept = this.sweeps[i].crossed(this.zone.targets,line);
                for (const tank of this.zone.targets.slice()) {
                    if (!this.struck.has(tank) && (inside(line, at(tank)) || swept.has(tank)) && this.hit(tank, hit, from)) {
                        this.struck.add(tank);
                    }
                }
                if (hasActiveDendroCores(this.zone.game)) {
                    triggerDendroCoresOnSegment(
                        this.zone.game,
                        this.mob,
                        from.x,
                        from.y,
                        from.x + reach * Math.cos(angle),
                        from.y + reach * Math.sin(angle),
                        width * 0.5,
                        this.now,
                        { moveKind: "obelisk:beam" }
                    );
                }
            }
        }
        return true;
    }

    protected override end() {
        this.beams = [];
        (this.mob as Obelisk).setAction();
    }
}

/** Super Obelisk: Solar Cross (烈日十字). 4 perpendicular 60 deg sweeping sunbeams leaving four 30 deg blindspots. */
class SolarCross extends SuperSkill {
    protected override get elementMove() { return "obelisk:beam"; }
    protected readonly spec = skills.obelisk;
    private heading = 0;
    private rays: Mark[] = [];
    private sweeps: BeamSweep[] = [];
    private struck = new WeakSet<LivingEntity>();

    protected begin(target: LivingEntity) {
        const { arms, turn: sweep, width } = this.spec;
        const length = this.skillLength(this.spec.length);
        this.heading = this.mob.positionData.angle = this.mob.aim(target);
        this.rays = [];
        this.struck = new WeakSet();
        this.sweeps = Array.from({length:arms},()=>new BeamSweep());
        for (let i = 0; i < arms; i++) {
            const a = this.heading + i * turn / arms;
            this.mark(`sector:${sweep / 2}`, this.origin, length, a, this.warn);
            const startAngle = a - (sweep / 2) * rad;
            const reach = this.mob.reach(length, width / 2, this.origin, startAngle);
            if (reach > 0) this.mark(`lane:${width}`, this.origin, reach, startAngle, this.warn);
        }
    }

    protected override strike() {
        (this.mob as Obelisk).setAction("beam");
        return true;
    }

    protected override run(age: number) {
        const { arms, turn: sweep, width, lasts, hit } = this.spec;
        const length = this.skillLength(this.spec.length);
        if (age >= lasts) return false;
        const from = this.origin;
        const a = this.mob.positionData.angle = this.heading + (age / (lasts - 1) - 0.5) * sweep * rad;
        for (let i = 0; i < arms; i++) {
            const angle = a + i * turn / arms;
            const reach = this.mob.reach(length, width / 2, from, angle);
            const beam = this.rays[i] ??= this.mark(`lane:${width}:live`, from, reach, angle, lasts);
            beam.positionData.x = from.x;
            beam.positionData.y = from.y;
            beam.positionData.angle = angle;
            beam.physicsData.size = reach;
            if (reach > 0) {
                const line: Lane = { from, angle, length: reach, width };
                const swept = this.sweeps[i].crossed(this.zone.targets,line);
                for (const tank of this.zone.targets.slice()) {
                    if (!this.struck.has(tank) && (inside(line, at(tank)) || swept.has(tank)) && this.hit(tank, hit, from)) {
                        this.struck.add(tank);
                    }
                }
                if (hasActiveDendroCores(this.zone.game)) {
                    triggerDendroCoresOnSegment(
                        this.zone.game,
                        this.mob,
                        from.x,
                        from.y,
                        from.x + reach * Math.cos(angle),
                        from.y + reach * Math.sin(angle),
                        width * 0.5,
                        this.now,
                        { moveKind: "obelisk:beam" }
                    );
                }
            }
        }
        return true;
    }

    protected override end(cut: boolean) {
        this.rays = [];
        this.sweeps = [];
        (this.mob as Obelisk).setAction();
        if (!cut && alive(this.mob)) this.mob.stunned(this.spec.down);
    }
}

// ---------------------------------------------------------------------------
// 5. Jackal (胡狼卫): Vanish -> Mark -> Ambush Lunge (Epic x2) -> Rest + Super x3
// ---------------------------------------------------------------------------

class AmbushLunge extends Move {
    protected override get elementMove() { return "jackal:lunge"; }
    public override get warn() { return rules.jackal.fade + rules.jackal.warn; }
    private get jackal() { return this.mob as Jackal; }
    private vanishOrigin: Point = this.origin;
    private landing?: AmbushSpot;
    private secondLine?: Lane;
    private completed = false;

    public override ready() {
        return !this.mob.held && this.mob.clearPath(this.origin, at(this.target));
    }

    protected override begin() {
        this.vanishOrigin = this.origin;
        this.landing = undefined;
        this.secondLine = undefined;
        this.completed = false;
        this.jackal.vanish(true);
    }

    protected override warning(left: number) {
        if (left !== rules.jackal.warn) return;
        const { away, length, width, warn } = rules.jackal;
        const picked = pickAmbushSpot(this.mob, this.zone, this.target, away, length, width);
        if (!picked) {
            this.cancel();
            return;
        }
        this.landing = picked;
        // Landing marker and wall-clipped lunge lane appear 20 ticks BEFORE Jackal materializes.
        this.mark("circle:landing", picked.spot, this.mob.physicsData.size, picked.angle, warn);
        this.mark(`lane:${width}`, picked.spot, picked.length, picked.angle, warn);
    }

    private thrust(from: Point, angle: number, maxLen: number, width: number, hit: number) {
        const reach = this.mob.reach(maxLen, width / 2, from, angle);
        if (reach <= 0) return;
        this.mark(`lane:${width}:live`, from, reach, angle, rules.jackal.liveTicks);
        this.lanes([{ from, angle, length: reach, width }], hit);
    }

    protected override strike() {
        const { length, width, hit, secondWarn } = rules.jackal;
        const picked = this.landing;
        if (!picked || !isWalkableSameRoom(this.mob, this.zone, this.vanishOrigin, at(this.target), picked.spot)) {
            return false;
        }
        this.jackal.vanish(false);
        this.mob.positionData.x = picked.spot.x;
        this.mob.positionData.y = picked.spot.y;
        this.mob.positionData.angle = picked.angle;
        this.thrust(picked.spot, picked.angle, this.reachFor(length), width, hit);
        if (!this.active) return false;
        if (this.epic) {
            const angle2 = alive(this.target) && this.mob.clearPath(picked.spot, at(this.target))
                ? this.mob.aim(this.target)
                : picked.angle;
            this.mob.positionData.angle = angle2;
            this.secondLine = this.lane(picked.spot, angle2, this.reachFor(length), width, secondWarn);
            return true;
        }
        this.completed = true;
        return false;
    }

    protected override run(age: number) {
        const { length, width, hit, secondWarn } = rules.jackal;
        if (age < secondWarn) return true;
        if (this.secondLine) {
            this.thrust(this.origin, this.secondLine.angle, this.reachFor(length), width, hit);
        }
        this.completed = true;
        return false;
    }

    protected override end(cut: boolean) {
        this.jackal.vanish(false);
        if (!cut && this.completed && alive(this.mob)) {
            this.jackal.restAfterLunge(rules.jackal.rest);
        }
    }
}

/** Super Jackal: Anubis Triple Ambush (冥犬三袭). Three consecutive rear-flank ambushes -> stagger. */
class JackalTriple extends SuperSkill {
    protected override get elementMove() { return "jackal:lunge"; }
    protected readonly spec = skills.jackal;
    public override get warn() { return this.spec.fade + this.spec.warn; }
    protected override get lockRange() { return this.zone.isSpiral ? super.lockRange : this.mob.chargeRange(catalog.superSkills.range); }
    protected override get retaliationRange() { return Math.max(this.lockRange, this.reachFor(catalog.superSkills.retaliation)); }
    private get jackal() { return this.mob as Jackal; }
    private prey!: LivingEntity;
    private vanishOrigin: Point = { x: 0, y: 0 };
    private landing?: AmbushSpot;
    private strikeIndex = 0;
    private cycleStart = 0;
    private stage: "fade" | "mark" = "fade";

    private static readonly FLANKS: readonly (readonly number[])[] = [
        [1.047, -1.047, 0.52, -0.52],
        [-1.047, 1.047, -0.52, 0.52],
        [0, 0.785, -0.785, 1.309],
    ];

    protected override ready(target: LivingEntity) {
        return !this.mob.held && this.mob.clearPath(this.origin, at(target));
    }

    protected begin(target: LivingEntity) {
        this.prey = target;
        this.strikeIndex = 0;
        this.vanishOrigin = this.origin;
        this.landing = undefined;
        this.jackal.vanish(true);
    }

    private showMark(index: number): boolean {
        if (!alive(this.prey) || !this.zone.targets.includes(this.prey)) return false;
        const { away, length, width, warn } = this.spec;
        const picked = pickAmbushSpot(
            this.mob,
            this.zone,
            this.prey,
            away,
            length,
            width,
            JackalTriple.FLANKS[index % JackalTriple.FLANKS.length]
        );
        if (!picked) return false;
        this.landing = picked;
        this.mark("circle:landing", picked.spot, this.mob.physicsData.size, picked.angle, warn);
        this.mark(`lane:${width}`, picked.spot, picked.length, picked.angle, warn);
        return true;
    }

    private executeStrike(): boolean {
        const { length, width, hit } = this.spec;
        const picked = this.landing;
        this.landing = undefined;
        if (!picked || !alive(this.prey) || !isWalkableSameRoom(this.mob, this.zone, this.vanishOrigin, at(this.prey), picked.spot)) {
            return false;
        }
        this.jackal.vanish(false);
        this.mob.positionData.x = picked.spot.x;
        this.mob.positionData.y = picked.spot.y;
        this.mob.positionData.angle = picked.angle;
        const reach = this.mob.reach(this.reachFor(length), width / 2, picked.spot, picked.angle);
        if (reach > 0) {
            this.mark(`lane:${width}:live`, picked.spot, reach, picked.angle, rules.jackal.liveTicks);
            this.lanes([{ from: picked.spot, angle: picked.angle, length: reach, width }], hit);
        }
        return true;
    }

    protected override warning(left: number) {
        if (left === this.spec.warn && !this.showMark(0)) this.cancel();
    }

    protected override strike() {
        if (!this.executeStrike() || !this.active) return false;
        this.strikeIndex = 1;
        if (this.strikeIndex >= this.spec.strikes) return false;
        const nextPrey = this.target();
        if (!nextPrey) return false;
        this.prey = nextPrey;
        this.vanishOrigin = this.origin;
        this.stage = "fade";
        this.cycleStart = 0;
        this.jackal.vanish(true);
        return true;
    }

    protected override run(age: number) {
        const elapsed = age - this.cycleStart;
        if (this.stage === "fade") {
            if (elapsed < this.spec.fade) return true;
            if (!this.showMark(this.strikeIndex)) return false;
            this.stage = "mark";
            this.cycleStart = age;
            return true;
        }
        if (elapsed < this.spec.warn) return true;
        if (!this.executeStrike() || !this.active) return false;
        this.strikeIndex++;
        if (this.strikeIndex >= this.spec.strikes) return false;
        const nextPrey = this.target();
        if (!nextPrey) return false;
        this.prey = nextPrey;
        this.vanishOrigin = this.origin;
        this.stage = "fade";
        this.cycleStart = age;
        this.jackal.vanish(true);
        return true;
    }

    protected override end(cut: boolean) {
        this.landing = undefined;
        this.jackal.vanish(false);
        if (!cut && alive(this.mob)) this.mob.stunned(this.spec.down);
    }
}

// ---------------------------------------------------------------------------
// 6. Sandglass (沙漏): Dual-side projectile slow field + Burst + Super Reversal
// ---------------------------------------------------------------------------

/**
 * Registers on EntityManager.weaponAreas so beforeContacts(tick) runs BEFORE every entity's
 * applyPhysics(). Uses LivingEntity.slowShot(share) which scales displacement for the current
 * tick ONLY — leaving projectile velocity, acceleration, and lifetime completely untouched so
 * projectiles recover their full speed on the very first tick after exiting the circle.
 */
class TimeField {
    private attached = false;
    private lastTick = -1;

    constructor(
        private readonly zone: Fields,
        private readonly mob: Mob,
        public readonly centre: Point,
        public readonly radius: number,
        private readonly shotSlow: number,
        private readonly until: number
    ) {}

    public attach() {
        if (this.attached) return;
        this.attached = true;
        this.zone.game.entities.weaponAreas.add(this);
    }

    public detach() {
        if (!this.attached) return;
        this.attached = false;
        this.zone.game.entities.weaponAreas.delete(this);
    }

    public beforeContacts(tick: number) {
        if (!this.attached || this.lastTick === tick) return;
        if (!alive(this.mob) || tick >= this.until) {
            this.detach();
            return;
        }
        this.lastTick = tick;
        const { x, y } = this.centre;
        const shots = livingInCircle(
            this.zone.game,
            x,
            y,
            this.radius,
            u =>
                u.isProjectile() &&
                !!u.physicsData.sides &&
                !u.isShield() &&
                !u.isPhased() &&
                !(u.positionData.flags & PositionFlags.canMoveThroughWalls)
        );
        for (const shot of shots) {
            if (this.mob.clearPath(this.centre, shot.positionData.values)) {
                shot.slowShot(this.shotSlow);
            }
        }
    }
}

class TimeDilation extends Move {
    protected override get elementMove() { return "sandglass:burst"; }
    public override get warn() { return rules.sandglass.warn; }
    private centre: Point = this.origin;
    private radius = 0;
    private field?: TimeField;

    protected override begin() {
        this.centre = this.origin;
        this.radius = this.reachFor(rules.sandglass.radius);
        this.mark("circle:time", this.centre, this.radius, 0, this.warn);
    }

    protected override strike() {
        const { lasts, shotSlow } = rules.sandglass;
        (this.mob as Sandglass).setAction("slow");
        this.mark("circle:time:live", this.centre, this.radius, 0, lasts);
        this.field = new TimeField(this.zone, this.mob, this.centre, this.radius, shotSlow, this.now + lasts + 1);
        this.field.attach();
        return true;
    }

    protected override run(age: number) {
        const { lasts, tankSlow, pull, burstWarn, hit } = rules.sandglass;
        if (age === lasts - burstWarn) {
            this.circle(this.centre, this.radius, burstWarn);
        }
        if (age < lasts) {
            const p = this.centre;
            const r = this.radius;
            for (const tank of this.zone.targets) {
                if (!alive(tank) || tank.isPhased()) continue;
                const q = at(tank);
                const d = distance(p, q);
                if (d > r || !this.mob.clearPath(p, q)) continue;
                tank.applyEffect("slow", {
                    sourceKey: `sandglass:${this.mob.id}`,
                    amount: tankSlow,
                    durationSec: catalog.mobMoves.refresh / SERVER_TPS,
                });
                // Epic+ gentle inward pull stops during the final 15-tick burst cue.
                if (this.epic && age < lasts - burstWarn && d > 1) {
                    this.zone.push(tank, { x: (p.x - q.x) * pull / d, y: (p.y - q.y) * pull / d });
                }
            }
            return true;
        }
        this.field?.detach();
        this.impact([this.centre], this.radius, hit);
        return false;
    }

    protected override end() {
        this.field?.detach();
        this.field = undefined;
        (this.mob as Sandglass).setAction();
    }
}

/** Super Sandglass: Chrono Reversal (逆时沙瀑). Wider slow field -> inner burst -> outer band burst -> stagger. */
class HourglassCollapse extends SuperSkill {
    protected override get elementMove() { return "sandglass:burst"; }
    protected readonly spec = skills.sandglass;
    protected override get selfCentred() { return true; }
    private centre: Point = { x: 0, y: 0 };
    private radius = 0;
    private innerRadius = 0;
    private field?: TimeField;

    protected begin() {
        this.centre = this.origin;
        this.radius = this.reachFor(this.spec.radius);
        this.innerRadius = this.reachFor(this.spec.innerRadius);
        this.mark("circle:time", this.centre, this.radius, 0, this.warn);
    }

    protected override strike() {
        const { lasts, shotSlow } = this.spec;
        (this.mob as Sandglass).setAction("slow");
        this.mark("circle:time:live", this.centre, this.radius, 0, lasts);
        this.field = new TimeField(this.zone, this.mob, this.centre, this.radius, shotSlow, this.now + lasts + 1);
        this.field.attach();
        return true;
    }

    protected override run(age: number) {
        const { lasts, tankSlow, pull, burstWarn, outerWarn, hit, outerHit } = this.spec;
        if (age === lasts - burstWarn) {
            this.circle(this.centre, this.innerRadius, burstWarn);
        }
        if (age < lasts) {
            const p = this.centre;
            const r = this.radius;
            for (const tank of this.zone.targets) {
                if (!alive(tank) || tank.isPhased()) continue;
                const q = at(tank);
                const d = distance(p, q);
                if (d > r || !this.mob.clearPath(p, q)) continue;
                tank.applyEffect("slow", {
                    sourceKey: `sandglass:${this.mob.id}`,
                    amount: tankSlow,
                    durationSec: catalog.mobMoves.refresh / SERVER_TPS,
                });
                if (age < lasts - burstWarn && d > 1) {
                    this.zone.push(tank, { x: (p.x - q.x) * pull / d, y: (p.y - q.y) * pull / d });
                }
            }
            return true;
        }
        if (age === lasts) {
            this.field?.detach();
            this.impact([this.centre], this.innerRadius, hit);
            const pct = Math.round(100 * this.innerRadius / this.radius);
            this.mark(`band:${pct}`, this.centre, this.radius, 0, outerWarn);
            return true;
        }
        if (age < lasts + outerWarn) return true;
        for (const tank of this.zone.targets.slice()) {
            const q = at(tank);
            const d = distance(this.centre, q);
            if (d >= this.innerRadius && d <= this.radius) {
                this.hit(tank, outerHit, this.centre);
            }
        }
        if (hasActiveDendroCores(this.zone.game)) {
            triggerDendroCoresInCircle(this.zone.game, this.mob, this.centre.x, this.centre.y, this.radius, this.now, {
                minRadius: this.innerRadius,
                moveKind: "sandglass:burst",
            });
        }
        return false;
    }

    protected override end(cut: boolean) {
        this.field?.detach();
        this.field = undefined;
        (this.mob as Sandglass).setAction();
        if (!cut && alive(this.mob)) this.mob.stunned(this.spec.down);
    }
}

// ---------------------------------------------------------------------------
// Exports (matching FrozenMoves.ts / ForgeMoves.ts signatures)
// ---------------------------------------------------------------------------

export const pyramidMoves: Partial<Record<Species, Book>> = {
    scarab: { event: ScarabCharge },
    mummy: { timed: [{ move: BandageShot, interval: rules.mummy.interval, epic: true, range: rules.mummy.range, ranged: true }] },
    sarcophagus: { timed: [{ move: CoffinPull, interval: rules.sarcophagus.interval, range: rules.sarcophagus.range }] },
    obelisk: { timed: [{ move: SunBeam, interval: rules.obelisk.interval, range: rules.obelisk.range, ranged: true }] },
    jackal: { timed: [{ move: AmbushLunge, interval: rules.jackal.interval, target: mob => mob.moveTarget(mob.chargeRange(rules.jackal.range) - mob.sizeDelta) }] },
    sandglass: { timed: [{ move: TimeDilation, interval: rules.sandglass.interval, range: rules.sandglass.range }] },
};

export const pyramidSkills: Partial<Record<Species, new (mob: Mob, zone: Fields) => SuperSkill>> = {
    scarab: ScarabWheel,
    mummy: BandageBind,
    sarcophagus: TombDevour,
    obelisk: SolarCross,
    jackal: JackalTriple,
    sandglass: HourglassCollapse,
    pharaoh: SecondDynasty,
};
