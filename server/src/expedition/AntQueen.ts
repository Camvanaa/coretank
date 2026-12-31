import { ANTHILL_MOVES as rules } from "../../../shared/src/catalog/anthillMobs";
import { mobRadius } from "../../../shared/src/catalog/expedition";
import { hasActiveDendroCores, triggerDendroCoresInCircle } from "../coretank/elementCombat";
import type LivingEntity from "../Entity/Live";
import { AnthillAcidPool, type AntEgg, countQueenBrood } from "./AnthillMobs";
import { Charges, Move, quake, registerBossBook, type BossMoves } from "./BossMoves";
import { Mark } from "./Ground";
import type { Mob } from "./Mob";
import { SuperSkill, Wave, alive, at, distance, offset, type Lane, type Point } from "./SuperSkills";

const queen = rules.antqueen;
const superSpec = rules.antSuper.antqueen;
const rad = Math.PI / 180;

const LAY_SHIFTS = [-1.1, 1.1, 0, -2.0, 2.0, Math.PI, -0.55, 0.55, -1.6, 1.6, -2.5, 2.5];
const TIDE_PRIMARY_FWD: readonly (readonly [number, number])[] = [[0, 3], [1, 4], [2, 5]];
const TIDE_PRIMARY_REV: readonly (readonly [number, number])[] = [[2, 5], [1, 4], [0, 3]];
const TIDE_FALLBACK: readonly (readonly [number, number])[] = [
    [1, 4], [0, 3], [2, 5], [1, 3], [2, 4], [0, 4], [1, 5], [0, 5], [2, 3],
];

class LayEggs extends Move {
    public override get warn() { return queen.egg.warn; }
    private spots: Point[] = [];

    protected override begin() {
        const { count, eggRarity, maxBrood, gap } = queen.egg;
        const desired = count[Math.min(Math.max(0, this.mob.phase - 1), count.length - 1)];
        const room = Math.min(desired, maxBrood - countQueenBrood(this.mob));
        if (room <= 0) return;
        const eggR = mobRadius("antegg", eggRarity);
        const away = this.mob.physicsData.values.size + eggR + gap;
        const heading = this.angle;
        for (let i = 0; i < LAY_SHIFTS.length && this.spots.length < room; i++) {
            const p = offset(this.origin, heading + LAY_SHIFTS[i], away);
            if (this.blocked(p, eggR) || !this.mob.clearPath(this.origin, p)) continue;
            let overlaps = false;
            for (let j = 0; j < this.spots.length; j++) {
                if (distance(p, this.spots[j]) < 2 * eggR) { overlaps = true; break; }
            }
            if (overlaps) continue;
            this.spots.push(p);
            this.circle(p, eggR, this.warn, "spawn");
        }
    }

    protected override strike() {
        const { eggRarity, maxBrood, hatchTicks } = queen.egg;
        const eggR = mobRadius("antegg", eggRarity);
        for (let i = 0; i < this.spots.length; i++) {
            if (countQueenBrood(this.mob) >= maxBrood) break;
            const p = this.spots[i];
            if (this.blocked(p, eggR) || !this.mob.clearPath(this.origin, p)) continue;
            const egg = this.zone.spawnMob("antegg", eggRarity, p.x, p.y) as AntEgg;
            this.mob.adopt(egg, false);
            egg.configureBroodEgg(hatchTicks, eggRarity, maxBrood);
        }
        return false;
    }

    protected override end() {
        this.spots = [];
    }
}

class AcidRain extends Move {
    protected override get elementMove() { return "antqueen:rain"; }
    public override get warn() { return queen.rain.warn; }
    private sites: Point[] = [];
    private shells: Mob[] = [];

    private tryAddSite(p: Point, minGap: number): boolean {
        if (this.blocked(p, 0, true) || !this.mob.clearPath(this.origin, p)) return false;
        for (let i = 0; i < this.sites.length; i++) {
            if (distance(p, this.sites[i]) < minGap) return false;
        }
        this.sites.push(p);
        this.circle(p, queen.rain.radius, this.warn, "drop");
        const shell = this.lob(this.origin, p, this.warn);
        if (shell) {
            shell.nameData.name += ":acidglob";
            this.shells.push(shell);
        }
        return true;
    }

    protected override begin() {
        const { count, spread, minGap } = queen.rain;
        const tanks = this.brain.nearest(3);
        for (let i = 0; i < tanks.length && this.sites.length < count; i++) {
            this.tryAddSite(at(tanks[i]), minGap);
        }
        const centre = at(this.target);
        const base = this.angle + Math.PI / 6;
        for (let i = 0; i < 12 && this.sites.length < count; i++) {
            const a = base + (i * 2 * Math.PI) / 12;
            const r = i < 6 ? spread : spread * 1.45;
            this.tryAddSite(offset(centre, a, r), minGap);
        }
    }

    protected override strike() {
        const { radius, hit, poolLasts, poolEvery, poolHit, vuln } = queen.rain;
        const valid: Point[] = [];
        for (let i = 0; i < this.sites.length; i++) {
            const p = this.sites[i];
            if (this.mob.clearPath(this.origin, p)) valid.push(p);
        }
        if (valid.length) {
            this.impact(valid, radius, hit);
            for (let i = 0; i < valid.length; i++) {
                const pool = new AnthillAcidPool(
                    this.zone,
                    valid[i],
                    this.mob,
                    radius,
                    poolLasts,
                    poolEvery,
                    poolHit,
                    vuln,
                    this.brain.damageShare
                );
                this.brain.leave(pool);
            }
        }
        return false;
    }

    protected override end() {
        for (let i = 0; i < this.shells.length; i++) {
            if (this.shells[i].hash) this.shells[i].destroy(false);
        }
        this.shells = [];
        this.sites = [];
    }
}

class BurrowCharge extends Charges {
    protected override get dashElementMove() { return "antqueen:burrow"; }
    protected spec = queen.burrow;
    protected count = 1;
    protected override get pace() { return queen.burrow.speed; }

    protected override begin() {
        this.brain.show("burrow");
        super.begin();
    }

    protected override end() {
        super.end();
        this.brain.show();
    }
}

class Wingbeat extends Move {
    protected override get elementMove() { return "antqueen:wings"; }
    public override get warn() { return queen.wings.warn; }
    public override get aimDirect() { return true; }
    private heading = 0;
    private waves: { start: number; wave: Wave }[] = [];

    private previewWave(index: number) {
        const { opening, turn: shift } = queen.wings;
        const radius = this.reachFor(queen.wings.radius);
        this.mark(`wave:${opening}:warn`, this.origin, radius, this.heading + index * shift * rad, this.warn);
    }

    protected override begin() {
        this.heading = this.mob.positionData.angle = this.angle + Math.PI / 4;
        this.brain.show("wingbeat");
        this.previewWave(0);
    }

    protected override warning(left: number) {
        const elapsed = this.warn - left;
        const { count, gap } = queen.wings;
        if (elapsed > 0 && elapsed % gap === 0) {
            const idx = elapsed / gap;
            if (idx < count) this.previewWave(idx);
        }
    }

    protected override run(age: number) {
        const { count, gap, lasts, opening, turn: shift, hit, push } = queen.wings;
        const radius = this.reachFor(queen.wings.radius);
        const previewAt = age + this.warn;
        if (previewAt > 0 && previewAt % gap === 0) {
            const idx = previewAt / gap;
            if (idx < count) this.previewWave(idx);
        }
        if (age % gap === 0) {
            const idx = age / gap;
            if (idx < count) {
                const a = this.heading + idx * shift * rad;
                this.mark(`wave:${opening}`, this.origin, radius, a, lasts);
                const wave = new Wave(this.origin, a, opening * rad, false);
                this.waves.push({ start: age, wave });
            }
        }
        const from = this.origin;
        for (let i = 0; i < this.waves.length; i++) {
            const entry = this.waves[i];
            const step = age - entry.start;
            const r = (radius * step) / lasts;
            const prevR = step > 0 ? (radius * (step - 1)) / lasts : 0;
            entry.wave.advance(this.zone.targets, r, tank => {
                if (this.hit(tank, hit, from)) this.push(tank, push);
            });
            if (r > 0 && hasActiveDendroCores(this.zone.game)) {
                triggerDendroCoresInCircle(this.zone.game, this.mob, from.x, from.y, r, this.now, {
                    moveKind: "antqueen:wings",
                    minRadius: prevR,
                    exclude: (cx, cy) => entry.wave.inGap(cx, cy),
                });
            }
        }
        while (this.waves.length && age - this.waves[0].start >= lasts) this.waves.shift();
        return age < (count - 1) * gap + lasts;
    }

    protected override end() {
        this.waves = [];
        this.brain.show();
    }
}

/**
 * Ant Tide (heavy move): 3 rounds of 4 swarm lanes (width 160) bursting from edge burrow openings,
 * mathematically guaranteed to leave 2 open safe channels (200-unit clear gap each) every round.
 */
class AntTide extends Move {
    protected override get elementMove() { return "antqueen:tide"; }
    public override get warn() { return queen.tide.warn; }
    public override get aimDirect() { return true; }
    private heading = 0;
    private anchor!: Point;
    private reverseOrder = false;
    private lastSafe: readonly [number, number] | null = null;
    private roundLanes: Lane[][] = [];

    private slotMid(slot: number): Point {
        const { slots, spacing } = queen.tide;
        return offset(this.anchor, this.heading + Math.PI / 2, (slot - (slots - 1) / 2) * spacing);
    }

    private slotOpen(slot: number): boolean {
        return !this.blocked(this.slotMid(slot), 60);
    }

    private samePair(a: readonly [number, number], b: readonly [number, number] | null): boolean {
        return b !== null && a[0] === b[0] && a[1] === b[1];
    }

    private pickSafePair(roundIndex: number): readonly [number, number] {
        const seq = this.reverseOrder ? TIDE_PRIMARY_REV : TIDE_PRIMARY_FWD;
        const preferred = seq[roundIndex % seq.length];
        if (this.slotOpen(preferred[0]) && this.slotOpen(preferred[1])) return preferred;
        for (let i = 0; i < TIDE_FALLBACK.length; i++) {
            const cand = TIDE_FALLBACK[i];
            if (!this.samePair(cand, this.lastSafe) && this.slotOpen(cand[0]) && this.slotOpen(cand[1])) return cand;
        }
        for (let i = 0; i < TIDE_FALLBACK.length; i++) {
            const cand = TIDE_FALLBACK[i];
            if (this.slotOpen(cand[0]) && this.slotOpen(cand[1])) return cand;
        }
        return preferred;
    }

    private buildRound(roundIndex: number) {
        const { slots, width, length, warn, sweepVisual } = queen.tide;
        const safe = this.pickSafePair(roundIndex);
        this.lastSafe = safe;
        const halfLen = length / 2;
        const lanes: Lane[] = [];
        for (let slot = 0; slot < slots; slot++) {
            if (slot === safe[0] || slot === safe[1]) continue;
            const mid = this.slotMid(slot);
            const back = Math.max(0, this.mob.reach(halfLen, width / 2, mid, this.heading + Math.PI) - 1);
            const fwd = this.mob.reach(halfLen, width / 2, mid, this.heading);
            const span = back + fwd;
            if (span <= 0) continue;
            const start = offset(mid, this.heading + Math.PI, back);
            this.mark(`lane:${width}`, start, span, this.heading, warn);
            this.mark("circle:hole", start, width / 2, this.heading, warn + sweepVisual);
            lanes.push({ from: start, angle: this.heading, length: span, width });
        }
        this.roundLanes[roundIndex] = lanes;
    }

    protected override begin() {
        this.anchor = this.zone.isSpiral ? this.origin : this.brain.anchor;
        this.heading = this.mob.positionData.angle = this.angle;
        this.reverseOrder = this.zone.random() < 0.5;
        this.lastSafe = null;
        this.roundLanes = [];
        this.brain.show("tide");
        this.buildRound(0);
    }

    protected override run(age: number) {
        const { rounds, interval, width, sweepVisual, hit } = queen.tide;
        if (age % interval === 0) {
            const r = age / interval;
            const lanes = this.roundLanes[r];
            if (lanes && lanes.length) {
                for (let i = 0; i < lanes.length; i++) {
                    const l = lanes[i];
                    const sweep = new Mark(this.zone, `lane:${width}:tide`, l.from, l.length, l.angle, sweepVisual, this.mob);
                    this.brain.leave(sweep);
                }
                this.lanes(lanes, hit);
            }
            if (r + 1 < rounds) this.buildRound(r + 1);
        }
        return age < (rounds - 1) * interval;
    }

    protected override end() {
        this.roundLanes = [];
        this.brain.show();
    }
}

/**
 * Super Ant Queen exclusive skill: Hive Resonance (王巢共鸣).
 * Three alternating 60°-gap resonance shockwaves (out -> in -> out, rotating 30° per round so
 * consecutive gaps always share a 30° overlap corridor) paired with 3 breakable Resonance Brood Nodes
 * that pulse acid circles on Round 1 and hatch Mythic soldier ants on Round 2 unless destroyed first.
 */
export class HiveResonance extends SuperSkill {
    protected readonly spec = superSpec;
    private centre!: Point;
    private heading = 0;
    private wave?: Wave;
    private nodeSpots: Point[] = [];
    private nodes: AntEgg[] = [];
    private nodePulseMarks: Mark[] = [];

    protected override ready(target: LivingEntity) {
        const p = at(target);
        return this.zone.map.inBossArena(p.x, p.y) && this.mob.clearPath(this.origin, p);
    }

    protected begin(target: LivingEntity) {
        const { radius, gap, nodeCount, nodeDistance } = this.spec;
        this.centre = this.origin;
        this.heading = this.mob.positionData.angle = this.mob.aim(target) + Math.PI / 4;
        this.nodes = [];
        this.nodeSpots = [];
        this.nodePulseMarks = [];
        this.mob.brain?.show("resonance");
        this.mark(`wave:${gap}:warn`, this.centre, radius, this.heading, this.warn);

        const eggR = mobRadius("antegg", queen.egg.eggRarity);
        const minAway = this.mob.physicsData.values.size + eggR + 30;
        for (let i = 0; i < nodeCount; i++) {
            const a = this.heading + Math.PI / 2 + (i * 2 * Math.PI) / nodeCount;
            const d = this.mob.reach(nodeDistance, eggR, this.centre, a, true);
            if (d <= minAway) continue;
            const p = offset(this.centre, a, d);
            if (this.blocked(p, eggR) || !this.mob.clearPath(this.centre, p)) continue;
            this.nodeSpots.push(p);
            this.circle(p, eggR, this.warn, "spawn");
        }
    }

    protected override strike() {
        const { lasts, maxBrood } = this.spec;
        const eggRarity = queen.egg.eggRarity;
        const eggR = mobRadius("antegg", eggRarity);
        for (let i = 0; i < this.nodeSpots.length; i++) {
            if (countQueenBrood(this.mob) >= maxBrood) break;
            const p = this.nodeSpots[i];
            if (this.blocked(p, eggR) || !this.mob.clearPath(this.centre, p)) continue;
            const egg = this.zone.spawnMob("antegg", eggRarity, p.x, p.y) as AntEgg;
            this.mob.adopt(egg, false);
            egg.configureBroodEgg(lasts * 2, eggRarity, maxBrood);
            this.nodes.push(egg);
        }
        return true;
    }

    protected override run(age: number) {
        const { rounds, lasts, radius, gap, turn: shift, hit, nodeRadius, nodeHit, poolLasts, poolEvery, poolHit, vuln } = this.spec;
        if (age && this.wave) {
            const prev = Math.floor((age - 1) / lasts);
            const step = ((age - 1) % lasts) + 1;
            const inward = prev % 2 === 1;
            const prevR = radius * (inward ? 1 - (step - 1) / lasts : (step - 1) / lasts);
            const r = radius * (inward ? 1 - step / lasts : step / lasts);
            this.wave.advance(this.zone.targets, r, tank => this.hit(tank, hit, this.centre, "antqueen:resonance"));
            if (hasActiveDendroCores(this.zone.game)) {
                triggerDendroCoresInCircle(this.zone.game, this.mob, this.centre.x, this.centre.y, Math.max(prevR, r), this.now, {
                    moveKind: "antqueen:resonance",
                    minRadius: Math.min(prevR, r),
                    exclude: (cx, cy) => this.wave!.inGap(cx, cy),
                });
            }
        }
        if (age >= rounds * lasts) return false;

        const preview = age + this.warn;
        if (preview % lasts === 0) {
            const idx = preview / lasts;
            if (idx > 0 && idx < rounds) {
                this.mark(`wave:${gap}:warn`, this.centre, radius, this.heading + idx * shift * rad, this.warn);
                if (idx === 1) {
                    for (let i = 0; i < this.nodes.length; i++) {
                        const node = this.nodes[i];
                        if (!alive(node)) continue;
                        const mark = this.circle(at(node), nodeRadius, this.warn);
                        this.nodePulseMarks.push(mark);
                        node.onRoundEnd = () => {
                            if (mark.hash) mark.destroy(false);
                        };
                    }
                }
            }
        }

        if (age === lasts) {
            const aliveSpots: Point[] = [];
            for (let i = 0; i < this.nodes.length; i++) {
                const node = this.nodes[i];
                node.onRoundEnd = undefined;
                if (!alive(node)) continue;
                const p = at(node);
                if (this.mob.clearPath(this.centre, p)) aliveSpots.push(p);
            }
            if (aliveSpots.length) {
                this.impact(aliveSpots, nodeRadius, nodeHit);
                for (let i = 0; i < aliveSpots.length; i++) {
                    const pool = new AnthillAcidPool(
                        this.zone,
                        aliveSpots[i],
                        this.mob,
                        nodeRadius,
                        poolLasts,
                        poolEvery,
                        poolHit,
                        vuln
                    );
                    this.mob.brain?.leave(pool);
                }
            }
        }

        if (age % lasts === 0) {
            const idx = age / lasts;
            const inward = idx % 2 === 1;
            const angle = this.heading + idx * shift * rad;
            this.mark(`wave:${gap}${inward ? ":in" : ""}`, this.centre, radius, angle, lasts);
            this.wave = new Wave(this.centre, angle, gap * rad, false);
            this.wave.advance(this.zone.targets, inward ? radius : 0, tank => this.hit(tank, hit, this.centre, "antqueen:resonance"));
        }
        return true;
    }

    protected override end(cut: boolean) {
        this.wave = undefined;
        for (let i = 0; i < this.nodePulseMarks.length; i++) {
            if (this.nodePulseMarks[i].hash) this.nodePulseMarks[i].destroy(false);
        }
        this.nodePulseMarks = [];
        for (let i = 0; i < this.nodes.length; i++) {
            const node = this.nodes[i];
            node.onRoundEnd = undefined;
            if (cut && alive(node)) node.destroy(false);
        }
        this.nodes = [];
        this.nodeSpots = [];
        if (cut) this.mob.brain?.show();
        else this.mob.brain?.rest();
    }
}

registerBossBook("antqueen", [
    { move: LayEggs, ...queen.egg, role: "light", ranged: true, ready: (brain: BossMoves) => countQueenBrood(brain.mob) < queen.egg.maxBrood },
    { move: AcidRain, ...queen.rain, ranged: true },
    { move: BurrowCharge, ...queen.burrow, band: "mid-far" },
    { move: Wingbeat, ...queen.wings, phase: 2, ranged: true },
    { move: AntTide, ...queen.tide, role: "heavy" },
    quake,
]);
