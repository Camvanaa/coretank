import { programGlow, SERVER_TPS, VisualEventKind, type ProgramGlow, type Rarity } from "../../../../../shared/src";
import { wayToBox, type Point } from "../../../../../shared/src/wallOutline";
import { NameFlags, PhysicsFlags } from "../../../Const/Enums";
import type LivingEntity from "../../../Entity/Live";
import type GameServer from "../../../Game";
import { NameGroup } from "../../../Native/FieldGroups";
import { applyElementTouch } from "../../elementCombat";
import { BLAST_COLORS, ELEMENT_AFFINITIES, touchLine } from "../damage";
import type { Caster, FlyingShot } from "../types";
import { registerEffect } from "./index";

const HALF = 14;
const LIFE = 2 * SERVER_TPS;
const BEAT = 10;
const COLORS = {
    "fire-trail": BLAST_COLORS.fire, "water-trail": BLAST_COLORS.water, "poison-trail": BLAST_COLORS.grass,
    "acid-trail": 0xbfea42, "oil-trail": 0x76523a, "gunpowder-trail": 0xffb341, "rainbow-trail": 0,
};
const RAINBOW = [0xff5353, 0xff9838, 0xffdb41, 0x5adc65, 0x469bff, 0xb465ff];
type TrailId = keyof typeof COLORS;
const TRAILS = Object.keys(COLORS) as TrailId[];

/** Cut out intervals where the full strip, including its round ends, overlaps an obstacle. */
function layStep(trail: Trail, a: Point, b: Point) {
    const { arena, entities } = trail.caster.tank.game;
    const dx = b.x - a.x, dy = b.y - a.y, lengthSq = dx * dx + dy * dy;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, reach = Math.sqrt(lengthSq) / 2 + HALF;
    const blocked: [number, number][] = [];
    const circle = (x: number, y: number, radius: number) => {
        const dot = (x - a.x) * dx + (y - a.y) * dy;
        const cross = (x - a.x) * dy - (y - a.y) * dx;
        const disc = radius * radius * lengthSq - cross * cross;
        if (disc <= 0) return;
        const root = Math.sqrt(disc);
        if (dot + root > 0 && dot - root < lengthSq) blocked.push([(dot - root) / lengthSq, (dot + root) / lengthSq]);
    };
    const rect = (x: number, y: number, w: number, h: number, p = a, q = b) => {
        const enter = wayToBox(x, y, w, h, p.x, p.y, q.x, q.y);
        if (enter < 1) blocked.push([enter, 1 - wayToBox(x, y, w, h, q.x, q.y, p.x, p.y)]);
    };
    const box = (x: number, y: number, w: number, h: number) => {
        if (Math.abs(x - mx) > w / 2 + reach || Math.abs(y - my) > h / 2 + reach) return;
        rect(x, y, w + 2 * HALF, h);
        rect(x, y, w, h + 2 * HALF);
        for (const px of [x - w / 2, x + w / 2]) for (const py of [y - h / 2, y + h / 2]) circle(px, py, HALF);
    };
    arena.walls?.forEachEdgeInBox(mx, my, reach, ({ ax, ay, bx, by, nx, ny }) => {
        // In edge coordinates the straight part of its margin is an upright box.
        const local = (p: Point) => ({ x: (p.y - ay) * nx - (p.x - ax) * ny, y: (p.x - ax) * nx + (p.y - ay) * ny });
        const length = Math.hypot(bx - ax, by - ay);
        rect(length / 2, 0, length, 2 * HALF, local(a), local(b));
        circle(ax, ay, HALF);
        circle(bx, by, HALF);
    });
    for (const wall of entities.solidWalls) {
        const { flags, size, width } = wall.physicsData.values;
        if (!wall.hash || !(flags & PhysicsFlags.isSolidWall)) continue;
        box(wall.positionData.values.x, wall.positionData.values.y, size, width);
    }
    const grid = arena.domeGrid;
    if (grid) {
        const nearby = grid.near(mx, my);
        if (nearby) for (const dome of nearby) circle(dome.x, dome.y, dome.radius + HALF);
        // Shortcuts follow whole map cells. Water alone is legal ground for a trail.
        const { leftX, topY } = arena.arenaData.values, { size } = grid;
        const firstX = leftX + (Math.floor((mx - reach - leftX) / size) + 0.5) * size;
        const firstY = topY + (Math.floor((my - reach - topY) / size) + 0.5) * size;
        for (let x = firstX; x <= mx + reach + size / 2; x += size) {
            for (let y = firstY; y <= my + reach + size / 2; y += size) {
                if (arena.shortcutAt(x, y)) box(x, y, size, size);
            }
        }
    }

    const point = (t: number) => ({ x: a.x + t * dx, y: a.y + t * dy });
    let start = 0;
    const emit = (end: number) => {
        const mid = point((start + end) / 2);
        if (!arena.walls?.isWall(mid.x, mid.y) && !arena.shortcutAt(mid.x, mid.y)) trail.lay(point(start), point(end));
    };
    blocked.sort((l, r) => l[0] - r[0]);
    for (const [lo, hi] of blocked) {
        if (lo > start) emit(lo);
        if (hi > start) start = hi;
        if (start >= 1) return;
    }
    emit(1);
}

type Strip = { trail: Trail; a: Point; b: Point; expires: number; powder: boolean };

/** Only inspect strips due for a pulse or a detonation on this tick. */
class TrailQueue {
    private readonly due = new Map<number, Strip[]>();

    constructor(private readonly game: GameServer) {}

    public schedule(strip: Strip, tick: number) {
        let bucket = this.due.get(tick);
        if (!bucket) this.due.set(tick, bucket = []);
        bucket.push(strip);
    }

    public beforeContacts(tick: number) {
        const bucket = this.due.get(tick);
        if (!bucket) return;
        this.due.delete(tick);
        for (const strip of bucket) {
            const { trail, a, b, expires } = strip;
            if (strip.powder) trail.explode(a, b);
            else {
                trail.pulse(a, b, tick);
                if (tick + BEAT <= expires) this.schedule(strip, tick + BEAT);
            }
        }
        if (!this.due.size) this.game.entities.weaponAreas.delete(this);
    }
}

const queues = new WeakMap<GameServer, TrailQueue>();

class Trail {
    private last: Point;
    private colorIndex = 0;
    private readonly hits = new WeakMap<LivingEntity, number>();
    private readonly detonated = new WeakSet<LivingEntity>();
    private readonly firstBeat: number;
    public readonly caster: Caster;
    private readonly rarity: Rarity;
    private readonly counts: Record<string, number>;
    private readonly colors: number[];
    private readonly periodic: TrailId[];
    private readonly oilKey: string;

    constructor({ bullet, caster, rarity, group }: FlyingShot) {
        this.caster = caster;
        this.rarity = rarity;
        this.counts = group.effects;
        const active = TRAILS.filter(id => group.effects[id]);
        this.periodic = active.filter(id => id !== "rainbow-trail" && id !== "gunpowder-trail");
        this.colors = active.map(id => COLORS[id]);
        this.oilKey = `oil:${bullet.id}:${bullet.hash}`;
        const origin = bullet.positionData.values;
        this.last = { x: origin.x, y: origin.y };
        this.firstBeat = caster.tank.game.tick + 1;
    }

    public tick({ bullet }: FlyingShot) {
        const { x, y } = bullet.positionData.values;
        const dx = x - this.last.x, dy = y - this.last.y;
        if (!dx && !dy) return;
        // Subdivide long steps so each visual and terrain query stays local.
        const steps = Math.ceil(Math.hypot(dx, dy) / (8 * HALF));
        let a = this.last;
        for (let i = 1; i <= steps; i++) {
            const b = i === steps ? { x, y } : { x: this.last.x + dx * i / steps, y: this.last.y + dy * i / steps };
            layStep(this, a, b);
            a = b;
        }
        this.last = a;
    }

    public bounce(shot: FlyingShot) { this.tick(shot); }
    public end(shot: FlyingShot) { this.tick(shot); }

    public lay(a: Point, b: Point) {
        const { game } = this.caster.tank, { tick } = game;
        for (const color of this.colors) game.emitVisualEvent({
            kind: VisualEventKind.ProgramTrail, x: a.x, y: a.y, to: b, radius: HALF,
            color: color || RAINBOW[this.colorIndex++ % RAINBOW.length], durationMs: 2000,
        });
        const powder = this.counts["gunpowder-trail"];
        if (!this.periodic.length && !powder) return;
        let queue = queues.get(game);
        if (!queue || !game.entities.weaponAreas.has(queue)) {
            queues.set(game, queue = new TrailQueue(game));
            game.entities.weaponAreas.add(queue);
        }
        // Synchronize all segments of a shot so crossing a join never doubles a pulse.
        const next = this.firstBeat + Math.ceil((tick + 1 - this.firstBeat) / BEAT) * BEAT;
        if (this.periodic.length) queue.schedule({ trail: this, a, b, expires: tick + LIFE, powder: false }, next);
        if (powder) queue.schedule({ trail: this, a, b, expires: tick + LIFE, powder: true }, tick + SERVER_TPS);
    }

    public pulse(a: Point, b: Point, tick: number) {
        const { caster, rarity } = this;
        touchLine(caster.tank, a, b, HALF, (unit, from) => {
            if (this.hits.get(unit) === tick) return;
            this.hits.set(unit, tick);
            for (const id of this.periodic) for (let i = 0; i < this.counts[id]; i++) {
                switch (id) {
                    case "fire-trail": caster.hurt(unit, 2, "fire", rarity, "indirect", from); break;
                    case "water-trail": applyElementTouch(caster.tank, unit, ELEMENT_AFFINITIES.water, tick); break;
                    case "poison-trail": caster.hurt(unit, 2, "grass", rarity, "poison", from); break;
                    case "acid-trail":
                        caster.hurt(unit, 2, null, rarity, "indirect", from);
                        if (unit.healthData.values.health > 0) unit.applyEffect("cracked");
                        break;
                    case "oil-trail": unit.applyEffect("slow", { amount: 0.2, sourceKey: `${this.oilKey}:${i}` }); break;
                }
            }
        });
    }

    public explode(a: Point, b: Point) {
        const { caster, rarity } = this, { game } = caster.tank;
        const bursts = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (2 * HALF));
        for (let i = 0; i < bursts; i++) {
            const t = (i + 0.5) / bursts;
            game.emitVisualEvent({
                kind: VisualEventKind.ShellBurst, x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y),
                radius: HALF, color: COLORS["gunpowder-trail"], durationMs: 260,
            });
        }
        touchLine(caster.tank, a, b, HALF, (unit, from) => {
            if (this.detonated.has(unit)) return;
            this.detonated.add(unit);
            caster.hurt(unit, 15 * this.counts["gunpowder-trail"], null, rarity, "explosion", from);
        });
    }
}

for (const id of TRAILS) {
    registerEffect(id, (_, shot) => shot.bullet.program?.shape === "flight" && TRAILS.find(key => shot.group.effects[key]) === id
        ? new Trail(shot) : null);
}

function glow(id: string, color: ProgramGlow) {
    registerEffect(id, () => ({
        start({ bullet }) {
            const name = bullet.nameData?.values.name;
            if (name && name !== programGlow("lamp")) return;
            bullet.nameData ??= new NameGroup(bullet);
            bullet.nameData.name = programGlow(color);
            bullet.nameData.flags |= NameFlags.hiddenName;
        },
    }));
}

for (const color of ["red", "orange", "yellow", "green", "blue", "purple", "rainbow"] as const) glow(`${color}-glimmer`, color);
glow("faded-shot", "faint");
