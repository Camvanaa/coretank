import type { VisitLog } from "./VisitLog";
import type Client from "../Client";
import type TankBody from "../Entity/Tank/TankBody";
import { ClientBound } from "../Const/Enums";
import Writer from "../Coder/Writer";
import { EXPEDITION as catalog, dropRule, drawWeapons, dropWeight, exclusiveWeight, rollDrop, type pool } from "../../../shared/src/catalog/expedition";
import type { Drop, LootUpdate } from "../../../shared/src/expedition";
import type { Mob } from "./Mob";

interface GroundDrop extends Drop { born: number; reached: boolean }

const { groundLimit, spread, collectTicks } = catalog.loot;
const PICKUP_RANGE = 150;
const LIFETIME = 750;
/** Ticks before a new drop is saved, so that its card has unfolded when it flies to the player. */
const UNFOLD = 8;
const wire = ({ id, kind, rarity, x, y }: Drop): Drop => ({ id, kind, rarity, x: Math.round(x), y: Math.round(y) });

export class Loot {
    constructor(private log: VisitLog) {}
    private ground = new Map<Client, GroundDrop[]>();
    private nextCollect = 0;
    private lastId = 0;

    private send(client: Client, news: Omit<LootUpdate, "drops"> = {}) {
        const update: LootUpdate = { drops: (this.ground.get(client) ?? []).map(wire), ...news };
        client.send(new Writer().u8(ClientBound.Loot).stringNT(JSON.stringify(update)).write());
    }

    public clear(client: Client) {
        this.store([client]);
        if (this.ground.delete(client) && !client.terminated) this.send(client);
    }

    /**
     * Rolls what a mob gives to one player. The drops land around `spot`. A Boss or Super asks for its share of damage once
     * per member of the `squad`, and what they get goes straight to storage if they are not `near`.
     */
    public rollFor(client: Client, mob: Mob, { weapons, rule: base, exclusive }: NonNullable<ReturnType<typeof pool>>, group: TankBody[],
                   spot: { x: number; y: number }, roll: () => number, squad?: { damage: number; size: number; near: boolean }) {
        const tick = mob.game.tick, rule = dropRule(base, mob.rarity);
        let damage = squad?.damage ?? 0;
        for (const tank of group) {
            const hit = mob.hits.get(tank);
            if (hit && tick - hit.tick < 1500) damage += hit.damage;
        }
        if (damage < mob.healthData.maxHealth * rule.damageShare * (squad?.size ?? 1)) return false;
        const found: Pick<Drop, "kind" | "rarity">[] = [];
        for (const [i, kind] of drawWeapons(rule, weapons, roll).entries()) {
            for (let n = 0; n < rule.rolls; n++) {
                const rarity = rollDrop(dropWeight(rule, i), mob.rarity, roll());
                if (rarity < 0) continue;
                this.log.count(client,"drops",kind,rarity);
                found.push({ kind, rarity });
            }
        }
        if (exclusive?.length) {
            const p = exclusiveWeight(group[0].scoreData.score);
            for (const kind of exclusive) {
                const rarity = rollDrop(p, mob.rarity, roll());
                if (rarity < 0) continue;
                this.log.count(client, "drops", kind, rarity);
                found.push({ kind, rarity });
            }
        }
        if (squad && !squad.near) this.place(client, found, spot, spot, true);
        else this.place(client, found, spot, mob.positionData.values);
        return true; // A claim counts even if all rolls missed.
    }

    public place(client: Client, found: Pick<Drop, "kind" | "rarity">[], spot: { x: number; y: number }, from = spot, reached = false) {
        if (!found.length) return;
        const tick = client.game.tick;
        const drops = this.ground.get(client) ?? [];
        const { x, y } = spot;
        // Evenly on a circle around the spot, turned differently each time; a single drop lies in its middle.
        const radius = found.length > 1 ? spread * Math.max(1, found.length / 4) : 0;
        for (const [i, item] of found.entries()) {
            const angle = 2.4 * tick + 2 * Math.PI * i / found.length;
            const dropX = x + radius * Math.cos(angle), dropY = y + radius * Math.sin(angle);
            const edge = client.game.arena.shores?.contact(dropX, dropY, 0, x, y);
            drops.push({ id: ++this.lastId, ...item, x: edge?.x ?? dropX, y: edge?.y ?? dropY, born: tick, reached });
        }
        // Over the limit, the oldest drop of the lowest rarity goes first.
        while (drops.length > groundLimit) drops.splice(drops.indexOf(drops.reduce((a, b) => b.rarity < a.rarity ? b : a)), 1);
        this.ground.set(client, drops);
        this.send(client, { from: { x: Math.round(from.x), y: Math.round(from.y) } });
    }

    /** Whether a drop of any player lies so close to a point. */
    public within(x: number, y: number, radius: number) {
        for (const drops of this.ground.values()) if (drops.some(d => Math.hypot(d.x - x, d.y - y) < radius)) return true;
        return false;
    }

    /** Marks what the player has reached. The client shows it as collected only after `collect` has saved it. */
    public tick(client: Client, tank: TankBody, tick: number) {
        const drops = this.ground.get(client);
        if (!drops) return;
        let changed = false;
        const range = (PICKUP_RANGE + tank.pickupBonus) * (1 + (tank.talents?.pickup?.range ?? 0) / 100);
        for (let i = drops.length - 1; i >= 0; i--) {
            const drop = drops[i];
            if (drop.reached) continue;
            if (tick - drop.born >= LIFETIME) {
                drops.splice(i, 1);
                changed = true;
            } else {
                drop.reached = Math.hypot(tank.positionData.x - drop.x, tank.positionData.y - drop.y) <= range;
            }
        }
        if (changed) this.send(client);
        if (!drops.length) this.ground.delete(client);
    }

    /** Saves what the players have reached. Each commit waits for the disk, so all players share one, a few ticks apart. */
    public collect(tick: number) {
        if (tick < this.nextCollect) return;
        const saved = this.store([...this.ground.keys()], tick - UNFOLD);
        if (saved !== null) this.nextCollect = tick + (saved ? collectTicks : 25);
    }

    /**
     * One transaction for all reached drops that are not younger than `latest`; true when saved, false when it failed,
     * null when there was nothing.
     */
    private store(clients: Client[], latest = Infinity): boolean | null {
        const reached = clients.flatMap(client => (this.ground.get(client) ?? [])
            .filter(d => d.reached && d.born <= latest).map(drop => ({ client, drop })));
        if (!reached.length) return null;
        try {
            reached[0].client.accounts!.pickup(reached.map(({ client, drop }) => ({ owner: client.accountId, kind: drop.kind, rarity: drop.rarity })));
        } catch { return false; }
        for (const { client, drop } of reached) {
            const drops = this.ground.get(client)!;
            drops.splice(drops.indexOf(drop), 1);
            if (!drops.length) this.ground.delete(client);
            this.log.count(client,"pickups",drop.kind,drop.rarity);
            if (!client.terminated) this.send(client, { picked: wire(drop) });
        }
        return true;
    }
}
