import type { VisitLog } from "./VisitLog";
import type Client from "../Client";
import type TankBody from "../Entity/Tank/TankBody";
import { ClientBound } from "../Const/Enums";
import Writer from "../Coder/Writer";
import { EXPEDITION as catalog, pool } from "../../../shared/src/catalog/expedition";
import type { Drop } from "../../../shared/src/expedition";
import type { Mob } from "./Mob";

interface GroundDrop extends Drop { expires: number; reached: boolean }

const { groundLimit, spread, collectTicks } = catalog.loot;
const wire = ({ kind, rarity, x, y }: Drop): Drop => ({ kind, rarity, x: Math.round(x), y: Math.round(y) });

export class Loot {
    constructor(private log: VisitLog) {}
    private ground = new Map<Client, GroundDrop[]>();
    private nextCollect = 0;

    private send(client: Client, picked?: Drop) {
        const drops = (this.ground.get(client) ?? []).map(wire);
        client.send(new Writer().u8(ClientBound.Loot).stringNT(JSON.stringify({ drops, picked: picked && wire(picked) })).write());
    }

    public clear(client: Client) {
        this.store([client]);
        if (this.ground.delete(client) && !client.terminated) this.send(client);
    }

    public rollFor(client: Client, mob: Mob, group: TankBody[], roll: () => number) {
        const tick = mob.game.tick;
        const { weapons, rule } = pool(mob.kind)!;
        let damage = 0;
        for (const tank of group) {
            const hit = mob.hits.get(tank);
            if (hit && tick - hit.tick < 1500) damage += hit.damage;
        }
        if (damage < mob.healthData.maxHealth * rule.damageShare) return;
        const chance = typeof rule.chance === "number" ? rule.chance : rule.chance[mob.rarity];
        const guaranteed = "guaranteed" in rule ? rule.guaranteed : 0;
        const drops = this.ground.get(client) ?? [];
        let dropped = 0;
        for (let i = -guaranteed; i < rule.rolls; i++) {
            if (i >= 0 && roll() * 100 >= chance) continue;
            const kind = weapons[Math.floor(roll() * weapons.length)];
            let value = roll() * 100;
            const rolled = catalog.drops[mob.rarity].findIndex(weight => (value -= weight) < 0);
            const rarity = i < 0 ? Math.max(rolled, mob.rarity - catalog.boss.maxRarityLoss) : rolled;
            const { x, y } = mob.positionData.values;
            this.log.count(client,"drops",kind,rarity);
            // The golden angle keeps the drops of one mob from covering each other.
            const angle = 2.4 * dropped, distance = spread * Math.sqrt(dropped++);
            const dropX = x + distance * Math.cos(angle), dropY = y + distance * Math.sin(angle);
            const spot = mob.game.arena.walls?.contact(dropX, dropY, 0, x, y);
            drops.push({ kind, rarity, x: spot?.x ?? dropX, y: spot?.y ?? dropY, expires: tick + 750, reached: false });
        }
        if (!dropped) return;
        // Over the limit, the oldest drop of the lowest rarity goes first.
        while (drops.length > groundLimit) drops.splice(drops.indexOf(drops.reduce((a, b) => b.rarity < a.rarity ? b : a)), 1);
        this.ground.set(client, drops);
        this.send(client);
    }

    public tick(client: Client, tank: TankBody, tick: number) {
        const drops = this.ground.get(client);
        if (!drops) return;
        let changed = false;
        for (let i = drops.length - 1; i >= 0; i--) {
            const drop = drops[i];
            if (drop.reached) continue;
            if (tick >= drop.expires) {
                drops.splice(i, 1);
                changed = true;
                continue;
            }
            const dx = tank.positionData.x - drop.x, dy = tank.positionData.y - drop.y;
            const distance = Math.hypot(dx, dy);
            if (distance > 150) continue;
            if (distance <= 35) {
                drop.reached = true;
                continue;
            }
            drop.x += 30 * dx / distance;
            drop.y += 30 * dy / distance;
            changed = true;
        }
        if (changed) this.send(client);
        if (!drops.length) this.ground.delete(client);
    }

    /** Saves what the players have reached. Each commit waits for the disk, so all players share one, a few ticks apart. */
    public collect(tick: number) {
        if (tick < this.nextCollect) return;
        const saved = this.store([...this.ground.keys()]);
        if (saved !== null) this.nextCollect = tick + (saved ? collectTicks : 25);
    }

    /** One transaction for all reached drops; true when saved, false when it failed, null when there was nothing. */
    private store(clients: Client[]): boolean | null {
        const reached = clients.flatMap(client => (this.ground.get(client) ?? []).filter(d => d.reached).map(drop => ({ client, drop })));
        if (!reached.length) return null;
        try {
            reached[0].client.accounts!.pickup(reached.map(({ client, drop }) => ({ owner: client.accountId, kind: drop.kind, rarity: drop.rarity })));
        } catch { return false; }
        for (const { client, drop } of reached) {
            const drops = this.ground.get(client)!;
            drops.splice(drops.indexOf(drop), 1);
            if (!drops.length) this.ground.delete(client);
            this.log.count(client,"pickups",drop.kind,drop.rarity);
            if (!client.terminated) this.send(client, drop);
        }
        return true;
    }
}
