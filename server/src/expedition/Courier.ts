import { EXPEDITION as catalog, mobWallRadius } from "../../../shared/src/catalog/expedition";
import { withinSpawnRange } from "../../../shared/src/expedition";
import type { Cell, ZoneMap } from "../../../shared/src/zoneMap";
import type { CombatActorRef } from "../coretank/damage";
import type LivingEntity from "../Entity/Live";
import type TankBody from "../Entity/Tank/TankBody";
import { Mob } from "./Mob";

interface Step { readonly steps: number; readonly before?: Cell }

/** The cell of ground that a point belongs to; the ground goes on a little past the edge of its cells. */
export function cellAt(map: ZoneMap, x: number, y: number): Cell | undefined {
    const own = map.at(x, y);
    if (own) return own;
    let best: Cell | undefined, nearest = Infinity;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const cell = map.at(x + dx * map.size, y + dy * map.size);
        const distance = cell ? Math.hypot(cell.x - x, cell.y - y) : Infinity;
        if (distance < nearest) { nearest = distance; best = cell; }
    }
    return best;
}

/** The shortest ways over the ground from any of some cells, at most `limit` steps far, through cells for which `open` holds. */
export function ways(map: ZoneMap, from: readonly (Cell | undefined)[], limit: number, open: (cell: Cell, steps: number) => boolean) {
    const found = new Map<Cell, Step>();
    for (const cell of from) if (cell) found.set(cell, { steps: 0 });
    for (const [cell, { steps }] of found) {
        if (steps === limit) break;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const next = map.at(cell.x + dx * map.size, cell.y + dy * map.size);
            if (next && !found.has(next) && open(next, steps + 1)) found.set(next, { steps: steps + 1, before: cell });
        }
    }
    return found;
}

/** Couriers use neither shortcuts nor the Boss arena. */
export const isRoad = ({ tile }: Cell) => tile !== "=" && tile !== "B";

/** How far it plans ahead, in cells, and how far it looks for the way of the tanks behind it. */
const AHEAD = 14, BEHIND = 24;
/** Ticks between two plans, and for how long it sticks to one that leads past a tank. */
const PLAN = 8, DASH = 45;

/**
 * Carries barrels through any zone and never attacks. Once a tank comes near or hits it, it flees by the ways that no tank
 * can cut off, and past the tank when it is cornered. It leaves the zone for good when it has lost everybody for a while.
 */
export class Courier extends Mob {
    private fleeing = false;
    private travelled = 0;
    private previous?: {x:number; y:number};
    /** When a tank was last near. */
    private seen = this.game.tick;
    private way: Cell[] = [];
    private planned = 0;

    /** Its touch does no damage, but shots wear off on it as on others. */
    public override getCollisionDamageAgainst(other: LivingEntity) {
        return other.isProjectile() ? catalog.courier.wear * catalog.damage[this.rarity] : 0;
    }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount, source, actor);
        if (actor?.ownerTank) this.fleeing = true;
    }

    protected override act(tick: number) {
        const { sight, lose, leave, speed, pace } = catalog.courier, { x, y } = this.positionData.values;
        const away = (t: LivingEntity) => Math.hypot(t.positionData.values.x - x, t.positionData.values.y - y);
        this.fleeing ||= !!this.nearest(sight);
        const tanks = this.zone.targets.filter(t => this.fleeing ? away(t) < lose :
            withinSpawnRange(t.positionData.x - x, t.positionData.y - y, catalog.spawn.exit)).sort((a, b) => away(a) - away(b));
        if (tanks.length) this.seen = tick;
        else if (tick - this.seen >= leave && !this.group?.persistent) return this.destroy();
        if (!this.fleeing) return super.act(tick);
        if (this.moves) {
            if (this.previous) this.travelled += Math.hypot(x-this.previous.x,y-this.previous.y);
            this.previous = {x,y};
            if (this.travelled>=catalog.mobMoves.courier.step) {
                this.travelled %= catalog.mobMoves.courier.step;
                this.moves.react();
            }
        }
        if (tick >= this.planned) {
            this.planned = tick + PLAN;
            if (tanks.length) this.plan(tick, tanks);
        }
        const next = this.next();
        if (!next) return this.move(0, 0);
        const off = this.turn(Math.atan2(next.y - y, next.x - x), .22);
        const chase = pace * 10 * ((tanks[0] as TankBody | undefined)?.baseMovementSpeed ?? 0);
        this.move(this.positionData.values.angle, Math.max(speed, chase) * (off > 1 ? .4 : 1));
    }

    private plan(tick: number, tanks: LivingEntity[]) {
        const { map } = this.zone, cellOf = ({ positionData: { values } }: LivingEntity) => cellAt(map, values.x, values.y);
        const here = cellOf(this), theirs = ways(map, tanks.map(cellOf), BEHIND, () => true);
        if (!here) return;
        const lead = (cell: Cell) => theirs.get(cell)?.steps ?? BEHIND;
        const last = this.way[this.way.length - 1];
        const choose = (found: Map<Cell, Step>) => {
            let best = here;
            for (const cell of found.keys()) if (lead(cell) > lead(best)) best = cell;
            // Two ways are often as good; changing its mind all the time would cost it the lead
            if (last && last !== here && found.has(last) && lead(last) >= lead(best) - 2) best = last;
            this.way = [];
            for (let cell: Cell | undefined = best; cell; cell = found.get(cell)!.before) this.way.unshift(cell);
        };
        choose(ways(map, [here], AHEAD, (cell, steps) => isRoad(cell) && steps < lead(cell)));
        if (this.way.length > 1) return;
        // Cornered
        choose(ways(map, [here], AHEAD, isRoad));
        this.planned = tick + DASH;
    }

    /** Where to drive now: the furthest cell of its way that nothing is in front of. */
    private next(): Cell | undefined {
        const { x, y } = this.positionData.values, { way } = this;
        let at = 0;
        for (const [i, cell] of way.entries()) if (Math.hypot(cell.x - x, cell.y - y) < Math.hypot(way[at].x - x, way[at].y - y)) at = i;
        if (at === way.length - 1 && way.length && Math.hypot(way[at].x - x, way[at].y - y) < 100) return;
        for (let i = Math.min(way.length - 1, at + 5); i > at; i--) if (this.isClear(way[i])) return way[i];
        return way[at];
    }

    private isClear(to: { x: number; y: number }) {
        const { x, y } = this.positionData.values, { mobWalls } = this.zone.map, distance = Math.hypot(to.x - x, to.y - y);
        for (let d = 60; d < distance; d += 60) {
            if (mobWalls.contact(x + (to.x - x) * d / distance, y + (to.y - y) * d / distance, mobWallRadius(this.physicsData.values.size))) return false;
        }
        return true;
    }
}
