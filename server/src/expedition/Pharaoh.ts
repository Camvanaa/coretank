import { EXPEDITION as catalog, mobRadius } from "../../../shared/src/catalog/expedition";
import { PYRAMID_MOVES } from "../../../shared/src/catalog/pyramidMobs";
import { hasActiveDendroCores, triggerDendroCoresInCircle, triggerDendroCoresOnSegment } from "../coretank/elementCombat";
import type LivingEntity from "../Entity/Live";
import { Move, quake, registerBossBook, type BossMoves } from "./BossMoves";
import { oneImpact } from "./FrozenMoves";
import type { Mark } from "./Ground";
import type { Mob } from "./Mob";
import { Pharaoh, Scarab, type SafeLightZone } from "./PyramidMobs";
import { BeamSweep, Dash, SuperSkill, alive, at, distance, inside, offset, type Lane, type Point } from "./SuperSkills";

export { Pharaoh, activeBlackout, type SafeLightZone } from "./PyramidMobs";

const rules = PYRAMID_MOVES.pharaoh;
const dynasty = PYRAMID_MOVES.superSkills.pharaoh;
const turn = 2 * Math.PI;
const rad = Math.PI / 180;
const toward = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);
const scarabs = (mob: Mob) => [...mob.followers].filter(m => m.kind === "scarab" && alive(m));

/**
 * Six-lane gap pairs that guarantee two empty corridors and ensure every occupied lane
 * sits directly adjacent to an empty lane or outside edge (max lateral dodge = 260 <= 343.2).
 */
const GAP_PAIRS: readonly (readonly [number, number])[] = [
    [1, 4],
    [1, 3],
    [2, 4],
];

interface ActiveCoffin {
    readonly unit: Mob;
    readonly dash: Dash;
    previous?: Point;
}

abstract class PharaohMove extends Move {
    protected get pharaoh() { return this.mob as Pharaoh; }
}

/** Light move: summons up to 4 lower-tier Scarabs (capped at 6 total, no drops/XP). */
class ScarabSwarm extends PharaohMove {
    public override get warn() { return rules.swarm.warn; }
    private spots: Point[] = [];
    private spawnRarity = 0;

    protected override begin() {
        const { count, limit, gap, rarity } = rules.swarm;
        const room = Math.min(count, limit - scarabs(this.mob).length);
        if (room <= 0) return;
        this.spawnRarity = Math.max(0, Math.min(this.mob.rarity - 1, rarity));
        const r = mobRadius("scarab", this.spawnRarity);
        const away = this.mob.physicsData.size + r + gap;
        const heading = this.angle;
        for (let i = 0; i < count && this.spots.length < room; i++) {
            const base = heading + turn * i / count;
            for (const shift of [0, 0.35, -0.35, 0.7, -0.7]) {
                const p = offset(this.origin, base + shift, away);
                if (this.blocked(p, r) || !this.mob.clearPath(this.origin, p) || this.spots.some(q => distance(p, q) < 2 * r)) continue;
                this.spots.push(p);
                this.circle(p, r, this.warn, "spawn");
                break;
            }
        }
    }

    protected override strike() {
        const { limit } = rules.swarm;
        const r = mobRadius("scarab", this.spawnRarity);
        for (const p of this.spots) {
            if (scarabs(this.mob).length >= limit) break;
            if (this.blocked(p, r) || !this.mob.clearPath(this.origin, p)) continue;
            const unit = this.zone.spawnMob("scarab", this.spawnRarity, p.x, p.y);
            this.mob.adopt(unit);
            if (unit instanceof Scarab) unit.wakeImmediate();
        }
        return false;
    }
}

/** Main move: 4 perpendicular solar beams rotating clockwise 90 deg, wall-clipped every tick. */
class SolarWheel extends PharaohMove {
    protected override get elementMove() { return "pharaoh:wheel"; }
    public override get warn() { return rules.wheel.warn; }
    private heading = 0;
    private beams: Mark[] = [];
    private sweeps = Array.from({length:rules.wheel.arms},()=>new BeamSweep());
    private struck = new WeakSet<LivingEntity>();

    protected override begin() {
        const { arms, width } = rules.wheel;
        const length = this.reachFor(rules.wheel.length);
        // Offset 45 deg from target so the nearest tank starts mid-quadrant.
        this.heading = this.mob.positionData.angle = this.angle + Math.PI / 4;
        this.brain.show("wheel");
        for (let i = 0; i < arms; i++) {
            const a = this.heading + i * turn / arms;
            const reach = this.mob.reach(length, width / 2, this.origin, a);
            if (reach > 0) this.mark(`lane:${width}`, this.origin, reach, a, this.warn);
            this.mark("sector:15", this.origin, length, a + 15 * rad, this.warn);
        }
    }

    protected override run(age: number) {
        const { arms, width, lasts, turn: sweep, hit } = rules.wheel;
        const length = this.reachFor(rules.wheel.length);
        if (age >= lasts) return false;
        const from = this.origin;
        const a = this.mob.positionData.angle = this.heading + (age / (lasts - 1)) * sweep * rad;
        for (let i = 0; i < arms; i++) {
            const angle = a + i * turn / arms;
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
                        { moveKind: "pharaoh:wheel" }
                    );
                }
            }
        }
        return true;
    }

    protected override end() {
        this.beams = [];
        this.brain.show();
    }
}

/** Main move: 4 quicksand pull circles (maxPush-respecting) that erupt after 25 ticks. */
class QuicksandArray extends PharaohMove {
    protected override get elementMove() { return "pharaoh:quicksand"; }
    public override get warn() { return rules.quicksand.warn; }
    private sites: Point[] = [];

    private tryPlace(p: Point): boolean {
        const { radius, pullRadius, minSep } = rules.quicksand;
        if (this.blocked(p, 0, true) || !this.mob.clearPath(this.origin, p)) return false;
        if (this.sites.some(q => distance(p, q) < minSep)) return false;
        this.sites.push(p);
        this.mark("ring:sand", p, pullRadius, 0, this.warn);
        this.circle(p, radius, this.warn);
        return true;
    }

    protected override begin() {
        const { count, spread } = rules.quicksand;
        const tanks = this.brain.nearest(count);
        for (const tank of tanks) {
            if (this.sites.length >= count) break;
            this.tryPlace(at(tank));
        }
        const centre = at(this.target);
        const base = this.angle;
        for (let i = 0; i < 8 && this.sites.length < count; i++) {
            const p = offset(centre, base + turn * i / 8, spread);
            this.tryPlace(p);
        }
    }

    protected override warning() {
        const { pullRadius, pull } = rules.quicksand;
        for (const site of this.sites) {
            for (const tank of this.zone.targets) {
                if (!alive(tank) || tank.isPhased()) continue;
                const p = at(tank);
                const d = distance(site, p);
                if (d <= 1 || d > pullRadius || !this.mob.clearPath(site, p)) continue;
                this.zone.push(tank, { x: (site.x - p.x) * pull / d, y: (site.y - p.y) * pull / d });
            }
        }
    }

    protected override strike() {
        const { radius, hit } = rules.quicksand;
        this.impact(this.sites.filter(p => this.mob.clearPath(this.origin, p)), radius, hit);
        return false;
    }
}

/** Main move (Phase 2+): parallel sliding sarcophagi from both sides, always leaving 2 empty lanes. */
class CoffinMarch extends PharaohMove {
    protected override get elementMove() { return "pharaoh:coffins"; }
    public override get warn() { return rules.coffins.warn; }
    private paths: Lane[] = [];
    private coffins: ActiveCoffin[] = [];
    private struck = new WeakSet<LivingEntity>();

    protected override begin() {
        const { lanes, laneWidth, spacing, length } = rules.coffins;
        const [gapA, gapB] = GAP_PAIRS[Math.floor(this.zone.random() * GAP_PAIRS.length)];
        const heading = this.mob.positionData.angle = this.angle;
        const perp = heading + Math.PI / 2;
        const centre = at(this.target);

        for (let i = 0; i < lanes; i++) {
            if (i === gapA || i === gapB) continue;
            const mid = offset(centre, perp, (i - (lanes - 1) / 2) * spacing);
            if (!this.mob.clearPath(this.origin, mid)) continue;
            const dir = i % 2 === 0 ? heading : heading + Math.PI;
            const before = this.mob.reach(length / 2, laneWidth / 2, mid, dir + Math.PI, true);
            const after = this.mob.reach(length / 2, laneWidth / 2, mid, dir, true);
            const span = Math.max(0, before + after - 2);
            if (span < laneWidth) continue;
            const start = offset(mid, dir, -Math.max(0, before - 1));
            if (this.blocked(start, laneWidth / 2)) continue;
            const line = this.lane(start, dir, span, laneWidth, this.warn, "dash", "coffin");
            if (line.length >= laneWidth) this.paths.push(line);
        }
    }

    protected override strike() {
        const { laneWidth } = rules.coffins;
        for (const line of this.paths) {
            if (this.blocked(line.from, laneWidth / 2)) continue;
            const coffin = this.zone.spawnMob("sarcophagus", this.mob.rarity, line.from.x, line.from.y);
            this.mob.adopt(coffin);
            coffin.nameData.name = `mob:sarcophagus:${this.mob.rarity}:slide`;
            coffin.physicsData.size = laneWidth / 2;
            coffin.orders = () => {};
            this.coffins.push({ unit: coffin, dash: new Dash(coffin, this.zone, line) });
        }
        return this.coffins.length > 0;
    }

    protected override run() {
        const { speed, hit } = rules.coffins;
        const next: ActiveCoffin[] = [];
        for (const entry of this.coffins) {
            const { unit, dash } = entry;
            if (!alive(unit)) {
                dash.stop();
                continue;
            }
            const p = at(unit);
            const stuck = entry.previous !== undefined && distance(entry.previous, p) < 0.001;
            const moving = !stuck && dash.step(speed, (tank, from) => {
                if (!this.struck.has(tank) && this.hit(tank, hit, from)) this.struck.add(tank);
            });
            entry.previous = p;
            if (moving) {
                next.push(entry);
            } else {
                dash.stop();
                if (unit.hash) unit.destroy(false);
            }
        }
        this.coffins = next;
        return this.coffins.length > 0;
    }

    protected override end() {
        for (const { unit, dash } of this.coffins) {
            dash.stop();
            if (unit.hash) unit.destroy(false);
        }
        this.coffins = [];
    }
}

/**
 * Heavy move (Ultimate): extinguishes all hall lights for 100 ticks while exposing 3 always-visible
 * safe light circles. Three shifting rounds (30-tick warning each, hit 8 outside safe circles),
 * shift distance strictly <= 350 (< 396 tank travel in 30 ticks). Followed by 60-tick Boss rest.
 */
class Blackout extends PharaohMove {
    protected override get elementMove() { return "pharaoh:blackout"; }
    public override get warn() { return rules.blackout.warn; }
    private zones: SafeLightZone[] = [];
    private roundMarks: Mark[] = [];

    private validSpot(p: Point): boolean {
        return (this.zone.isSpiral || this.zone.map.inBossArena(p.x, p.y)) && !this.blocked(p, 60);
    }

    private buildRound0(): SafeLightZone[] {
        const { safeCount, safeRadius, ringRadius, shiftDist, blastRadius } = rules.blackout;
        const picked: SafeLightZone[] = [];
        const tanks = this.brain.nearest(Infinity).filter(t => {
            const p = at(t);
            return distance(this.origin, p) <= blastRadius && this.mob.clearPath(this.origin, p);
        });

        // Guarantee every exposed player (up to 3 clusters) starts well within 30-tick travel range of a safe light circle.
        for (const tank of tanks) {
            if (picked.length >= safeCount) break;
            const tp = at(tank);
            if (picked.some(z => distance(z, tp) <= shiftDist + safeRadius)) continue;
            const toOrigin = toward(tp, this.origin);
            const distToOrigin = distance(tp, this.origin);
            const step = Math.min(distToOrigin, 240);
            let placed: Point | undefined;
            for (const off of [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5, Math.PI]) {
                const cand = offset(tp, toOrigin + off, step);
                if (this.validSpot(cand) && this.mob.clearPath(tp, cand)) {
                    placed = cand;
                    break;
                }
            }
            const spot = placed ?? (this.validSpot(tp) ? tp : this.origin);
            picked.push({ x: spot.x, y: spot.y, radius: safeRadius });
        }

        // Fill remaining safe circles around Pharaoh at ringRadius, separated from existing ones.
        const base = this.angle;
        for (let attempt = 0; attempt < 12 && picked.length < safeCount; attempt++) {
            const a = base + turn * attempt / 12;
            const reach = this.mob.reach(ringRadius, 60, this.origin, a, true);
            const cand = offset(this.origin, a, Math.max(0, reach));
            if (!this.validSpot(cand)) continue;
            if (picked.some(z => distance(z, cand) < 2 * safeRadius)) continue;
            picked.push({ x: cand.x, y: cand.y, radius: safeRadius });
        }
        // Fallback if cramped: relax inter-circle separation so 3 safe lights always exist.
        for (let attempt = 0; attempt < 12 && picked.length < safeCount; attempt++) {
            const a = base + turn * attempt / 12;
            const reach = this.mob.reach(ringRadius * 0.7, 60, this.origin, a, true);
            const cand = offset(this.origin, a, Math.max(0, reach));
            if (this.validSpot(cand)) picked.push({ x: cand.x, y: cand.y, radius: safeRadius });
        }
        while (picked.length < safeCount) {
            picked.push({ x: this.origin.x, y: this.origin.y, radius: safeRadius });
        }
        return picked;
    }

    private buildShift(prev: readonly SafeLightZone[], roundIndex: number): SafeLightZone[] {
        const { safeRadius, shiftDist, minShift } = rules.blackout;
        const next: SafeLightZone[] = [];
        const dirSign = roundIndex % 2 ? 1 : -1;

        for (const old of prev) {
            const fromOrigin = toward(this.origin, old);
            const toOrigin = fromOrigin + Math.PI;
            const tangent = fromOrigin + dirSign * (Math.PI / 2 + 0.25);
            const angles = [
                tangent,
                tangent + 0.45,
                tangent - 0.45,
                toOrigin,
                toOrigin + 0.6,
                toOrigin - 0.6,
                ...Array.from({ length: 12 }, (_, k) => tangent + turn * k / 12),
            ];
            let chosen: Point | undefined;
            // Pass 1: exact shiftDist (350 > 2*170 = 340 -> zero overlap, <= 396 reachable from any edge).
            for (const d of [shiftDist, 342, minShift]) {
                for (const a of angles) {
                    const cand = offset(old, a, d);
                    if (!this.validSpot(cand) || !this.mob.clearPath(old, cand)) continue;
                    if (next.some(c => distance(c, cand) < 2 * safeRadius)) continue;
                    chosen = cand;
                    break;
                }
                if (chosen) break;
            }
            // Pass 2: relax inter-circle separation if arena is tight, keeping shiftDist <= 350.
            if (!chosen) {
                for (const d of [shiftDist, minShift, 180]) {
                    for (const a of angles) {
                        const cand = offset(old, a, d);
                        if (this.validSpot(cand) && this.mob.clearPath(old, cand)) {
                            chosen = cand;
                            break;
                        }
                    }
                    if (chosen) break;
                }
            }
            const spot = chosen ?? old;
            next.push({ x: spot.x, y: spot.y, radius: safeRadius });
        }
        return next;
    }

    private clearRoundMarks() {
        for (const m of this.roundMarks) if (m.hash) m.destroy(false);
        this.roundMarks = [];
    }

    private showRound(ticks: number, showDanger = true) {
        this.clearRoundMarks();
        // Danger dark zone is marked FIRST so the 3 safe light circles always render on top.
        if (showDanger) {
            this.roundMarks.push(this.mark("circle:dark", this.origin, rules.blackout.blastRadius, 0, ticks));
        }
        for (const z of this.zones) {
            this.roundMarks.push(this.mark("circle:light", z, z.radius, 0, ticks));
        }
    }

    private detonate() {
        const { blastRadius, hit } = rules.blackout;
        for (const tank of this.zone.targets.slice()) {
            const p = at(tank);
            if (distance(this.origin, p) > blastRadius) continue;
            if (this.zones.some(z => distance(z, p) <= z.radius)) continue;
            this.hit(tank, hit, undefined, undefined, "explosion");
        }
        if (hasActiveDendroCores(this.zone.game)) {
            triggerDendroCoresInCircle(
                this.zone.game,
                this.mob,
                this.origin.x,
                this.origin.y,
                blastRadius,
                this.now,
                {
                    moveKind: "pharaoh:blackout",
                    exclude: (cx, cy) => this.zones.some(z => distance(z, { x: cx, y: cy }) <= z.radius),
                }
            );
        }
    }

    protected override begin() {
        this.brain.show("blackout");
        this.zones = this.buildRound0();
        this.pharaoh.setBlackout(this.zones);
        this.showRound(this.warn, true);
    }

    protected override strike() {
        // Tick 30 (age 0): Round 0 detonates -> shift to Round 1.
        this.detonate();
        this.zones = this.buildShift(this.zones, 1);
        this.pharaoh.setBlackout(this.zones);
        this.showRound(this.warn, true);
        return true;
    }

    protected override run(age: number) {
        const { totalTicks, warn } = rules.blackout;
        const tail = totalTicks - warn; // 70 ticks after first strike (total 100 ticks blackout)
        if (age === warn) {
            // Tick 60 (age 30): Round 1 detonates -> shift to Round 2.
            this.detonate();
            this.zones = this.buildShift(this.zones, 2);
            this.pharaoh.setBlackout(this.zones);
            this.showRound(warn, true);
        } else if (age === 2 * warn) {
            // Tick 90 (age 60): Round 2 detonates -> linger 10 ticks with safe lights before lights restore.
            this.detonate();
            this.showRound(Math.max(1, tail - 2 * warn), false);
        }
        return age < tail;
    }

    protected override end() {
        this.clearRoundMarks();
        this.zones = [];
        this.pharaoh.clearBlackout();
        this.brain.show();
    }
}

/**
 * Pharaoh Super-exclusive skill: Second Dynasty (第二王朝).
 * Raises 2 destructible Royal Obelisks and executes 3 acts:
 *   1. Sun Reign: 4-arm 50 deg solar sweep (four 40 deg blindspots) + Obelisk warned sun-disks.
 *   2. Tomb Reign: 6-lane Royal Coffin March with 2 guaranteed empty lanes.
 *   3. Dynasty Seal: surviving Royal Obelisks detonate (radius 320, 26-tick warn) -> 60-tick Boss rest
 *      (skipped immediately to rest if players destroyed both Obelisks).
 */
export class SecondDynasty extends SuperSkill {
    protected override get elementMove() { return "pharaoh:dynasty"; }
    protected readonly spec = dynasty;
    private heading = 0;
    private pillars: Mob[] = [];
    private rays: Mark[] = [];
    private sweeps: BeamSweep[] = [];
    private beamStruck = new WeakSet<LivingEntity>();
    private diskPreviews: { pillar: Mob; line: Lane; fireAt: number }[] = [];
    private act: "sun" | "coffinWarn" | "coffinRun" | "sealWarn" = "sun";
    private phaseTick = 0;
    private coffinPaths: Lane[] = [];
    private coffins: ActiveCoffin[] = [];
    private coffinStruck = new WeakSet<LivingEntity>();
    private sealSpots: { pillar: Mob; spot: Point }[] = [];

    protected override ready(target: LivingEntity) {
        const p = at(target);
        return (this.zone.isSpiral || this.zone.map.inBossArena(p.x, p.y)) && this.mob.clearPath(this.origin, p);
    }

    protected begin(target: LivingEntity) {
        const { pillarDist, pillarHpShare, arms, beamTurn, beamWidth } = dynasty;
        const length = this.reachFor(dynasty.beamLength);
        this.heading = this.mob.positionData.angle = this.mob.aim(target) + Math.PI / 4;
        this.act = "sun";
        this.phaseTick = 0;
        this.pillars = [];
        this.rays = [];
        this.sweeps = Array.from({length:arms},()=>new BeamSweep());
        this.beamStruck = new WeakSet();
        this.diskPreviews = [];
        this.coffinPaths = [];
        this.coffins = [];
        this.coffinStruck = new WeakSet();
        this.sealSpots = [];
        this.mob.brain?.show("dynasty");

        const pRadius = mobRadius("obelisk", this.mob.rarity);
        for (const side of [-1, 1]) {
            const a = this.heading + side * Math.PI / 2;
            const d = this.mob.reach(pillarDist, pRadius, this.origin, a, true);
            const p = offset(this.origin, a, Math.max(0, d));
            if (d < this.mob.physicsData.size + pRadius || this.blocked(p, pRadius)) continue;
            const pillar = this.zone.spawnMob("obelisk", this.mob.rarity, p.x, p.y);
            this.mob.adopt(pillar);
            pillar.nameData.name = `mob:obelisk:${this.mob.rarity}:dynasty`;
            pillar.healthData.health = pillar.healthData.maxHealth = Math.max(1, this.mob.healthData.maxHealth * pillarHpShare);
            pillar.orders = () => pillar.halt();
            this.pillars.push(pillar);
        }

        for (let i = 0; i < arms; i++) {
            const a = this.heading + i * turn / arms;
            this.mark(`sector:${beamTurn / 2}`, this.origin, length, a + (beamTurn / 2) * rad, this.warn);
            const reach = this.mob.reach(length, beamWidth / 2, this.origin, a);
            if (reach > 0) this.mark(`lane:${beamWidth}`, this.origin, reach, a, this.warn);
        }
    }

    protected override strike() { return true; }

    private queueObeliskDisks(age: number) {
        const { diskWarn, diskSpeed } = dynasty;
        const r = this.size("shell");
        const range = diskSpeed * catalog.ruins.life;
        for (const fireAt of dynasty.diskAt) {
            if (age !== fireAt - diskWarn) continue;
            for (const pillar of this.pillars) {
                if (!alive(pillar)) continue;
                const prey = this.mob.brain?.nearest(1, pillar)[0];
                if (!prey || !pillar.clearPath(at(pillar), at(prey))) continue;
                const angle = pillar.aim(prey);
                const from = offset(at(pillar), angle, pillar.physicsData.size + r + 4);
                if (this.blocked(from, r, true) || !pillar.clearPath(at(pillar), from)) continue;
                const len = pillar.reach(range, r, from, angle);
                if (!len) continue;
                this.mark(`shot:${2 * r}`, from, len, angle, diskWarn);
                this.diskPreviews.push({ pillar, line: { from, angle, length: len, width: 2 * r }, fireAt });
            }
        }
        const due = this.diskPreviews.filter(d => d.fireAt === age);
        if (!due.length) return;
        this.diskPreviews = this.diskPreviews.filter(d => d.fireAt !== age);
        const intercept = oneImpact();
        for (const { pillar, line } of due) {
            if (!alive(pillar)) continue;
            const shot = this.body("shell", line.from, line.angle, dynasty.diskHit, catalog.ruins.life, undefined, "sundisk");
            if (!shot) continue;
            shot.onHullHit = intercept;
            this.fly(shot, line.angle, dynasty.diskSpeed, line.length);
        }
    }

    private clearBeams() {
        for (const b of this.rays) if (b.hash) b.destroy(false);
        this.rays = [];
        this.sweeps = [];
    }

    private startCoffinWarn(age: number) {
        this.clearBeams();
        this.act = "coffinWarn";
        this.phaseTick = age;
        this.coffinPaths = [];
        const { coffinLanes, coffinWidth, coffinSpacing, coffinLength, coffinWarn } = dynasty;
        const [gapA, gapB] = GAP_PAIRS[Math.floor(this.zone.random() * GAP_PAIRS.length)];
        const prey = this.mob.brain?.nearest(1)[0];
        const centre = prey ? at(prey) : this.origin;
        const heading = prey ? this.mob.aim(prey) : this.heading;
        const perp = heading + Math.PI / 2;

        for (let i = 0; i < coffinLanes; i++) {
            if (i === gapA || i === gapB) continue;
            const mid = offset(centre, perp, (i - (coffinLanes - 1) / 2) * coffinSpacing);
            if (!this.mob.clearPath(this.origin, mid)) continue;
            const dir = i % 2 === 0 ? heading : heading + Math.PI;
            const before = this.mob.reach(coffinLength / 2, coffinWidth / 2, mid, dir + Math.PI, true);
            const after = this.mob.reach(coffinLength / 2, coffinWidth / 2, mid, dir, true);
            const span = Math.max(0, before + after - 2);
            if (span < coffinWidth) continue;
            const start = offset(mid, dir, -Math.max(0, before - 1));
            if (this.blocked(start, coffinWidth / 2)) continue;
            const line = this.lane(start, dir, span, coffinWidth, coffinWarn, "dash", "coffin");
            if (line.length >= coffinWidth) this.coffinPaths.push(line);
        }
    }

    private launchCoffins() {
        this.act = "coffinRun";
        const { coffinWidth } = dynasty;
        for (const line of this.coffinPaths) {
            if (this.blocked(line.from, coffinWidth / 2)) continue;
            const coffin = this.zone.spawnMob("sarcophagus", this.mob.rarity, line.from.x, line.from.y);
            this.mob.adopt(coffin);
            coffin.nameData.name = `mob:sarcophagus:${this.mob.rarity}:slide`;
            coffin.physicsData.size = coffinWidth / 2;
            coffin.orders = () => {};
            this.coffins.push({ unit: coffin, dash: new Dash(coffin, this.zone, line) });
        }
    }

    private startSeal(age: number): boolean {
        const living = this.pillars.filter(alive);
        if (!living.length) return false;
        this.act = "sealWarn";
        this.phaseTick = age;
        this.sealSpots = [];
        for (const pillar of living) {
            const spot = at(pillar);
            this.sealSpots.push({ pillar, spot });
            this.circle(spot, dynasty.sealRadius, dynasty.sealWarn);
        }
        return true;
    }

    protected override run(age: number) {
        if (this.act === "sun") {
            const { arms, beamWidth, beamLasts, beamTurn, beamHit } = dynasty;
            const length = this.reachFor(dynasty.beamLength);
            if (age < beamLasts) {
                const from = this.origin;
                const a = this.mob.positionData.angle = this.heading + (age / (beamLasts - 1)) * beamTurn * rad;
                for (let i = 0; i < arms; i++) {
                    const angle = a + i * turn / arms;
                    const reach = this.mob.reach(length, beamWidth / 2, from, angle);
                    const beam = this.rays[i] ??= this.mark(`lane:${beamWidth}:live`, from, reach, angle, beamLasts);
                    beam.positionData.x = from.x;
                    beam.positionData.y = from.y;
                    beam.positionData.angle = angle;
                    beam.physicsData.size = reach;
                    if (reach > 0) {
                        const line: Lane = { from, angle, length: reach, width: beamWidth };
                        const swept = this.sweeps[i].crossed(this.zone.targets,line);
                        for (const tank of this.zone.targets.slice()) {
                            if (!this.beamStruck.has(tank) && (inside(line, at(tank)) || swept.has(tank)) && this.hit(tank, beamHit, from)) {
                                this.beamStruck.add(tank);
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
                                beamWidth * 0.5,
                                this.now,
                                { moveKind: "pharaoh:dynasty" }
                            );
                        }
                    }
                }
                this.queueObeliskDisks(age);
                return true;
            }
            this.startCoffinWarn(age);
            return true;
        }

        if (this.act === "coffinWarn") {
            if (age - this.phaseTick < dynasty.coffinWarn) return true;
            this.launchCoffins();
            if (!this.coffins.length) return this.startSeal(age);
            return true;
        }

        if (this.act === "coffinRun") {
            const { coffinSpeed, coffinHit } = dynasty;
            const next: ActiveCoffin[] = [];
            for (const entry of this.coffins) {
                const { unit, dash } = entry;
                if (!alive(unit)) {
                    dash.stop();
                    continue;
                }
                const p = at(unit);
                const stuck = entry.previous !== undefined && distance(entry.previous, p) < 0.001;
                const moving = !stuck && dash.step(coffinSpeed, (tank, from) => {
                    if (!this.coffinStruck.has(tank) && this.hit(tank, coffinHit, from)) this.coffinStruck.add(tank);
                });
                entry.previous = p;
                if (moving) next.push(entry);
                else {
                    dash.stop();
                    if (unit.hash) unit.destroy(false);
                }
            }
            this.coffins = next;
            if (this.coffins.length) return true;
            return this.startSeal(age);
        }

        if (age - this.phaseTick < dynasty.sealWarn) return true;
        const activeSpots = this.sealSpots.filter(s => alive(s.pillar)).map(s => s.spot);
        if (activeSpots.length) {
            this.impact(activeSpots, dynasty.sealRadius, dynasty.sealHit);
        }
        return false;
    }

    protected override end(cut: boolean) {
        this.clearBeams();
        for (const { unit, dash } of this.coffins) {
            dash.stop();
            if (unit.hash) unit.destroy(false);
        }
        this.coffins = [];
        for (const pillar of this.pillars) {
            if (pillar.hash) pillar.destroy(false);
        }
        this.pillars = [];
        this.diskPreviews = [];
        this.sealSpots = [];
        if (cut) this.mob.brain?.show();
        else this.mob.brain?.rest();
    }
}

registerBossBook("pharaoh", [
    { move: ScarabSwarm, ...rules.swarm, role: "light", ranged: true, ready: (brain: BossMoves) => scarabs(brain.mob).length < rules.swarm.limit },
    { move: SolarWheel, ...rules.wheel, band: "mid-far", ranged: true },
    { move: QuicksandArray, ...rules.quicksand, ranged: true },
    { move: CoffinMarch, ...rules.coffins, phase: 2 },
    { move: Blackout, ...rules.blackout, role: "heavy" },
    quake,
]);
