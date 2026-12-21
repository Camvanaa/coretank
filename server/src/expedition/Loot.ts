import type Client from "../Client";
import type TankBody from "../Entity/Tank/TankBody";
import { ClientBound } from "../Const/Enums";
import Writer from "../Coder/Writer";
import { EXPEDITION as catalog } from "../../../shared/src/catalog/expedition";
import type { Drop } from "../../../shared/src/expedition";
import type { Mob } from "./Mob";

interface GroundDrop extends Drop { expires: number; retry: number }

export class Loot {
    private ground = new Map<Client, GroundDrop[]>();

    private send(client: Client, picked?: Drop) {
        const drops = this.ground.get(client) ?? [];
        client.send(new Writer().u8(ClientBound.Loot).stringNT(JSON.stringify({ drops, picked })).write());
    }

    public clear(client: Client) {
        if (this.ground.delete(client) && !client.terminated) this.send(client);
    }

    public rollFor(client: Client, mob: Mob, group: TankBody[], roll: () => number) {
        const tick = mob.game.tick;
        const { weapons, elite } = catalog.zones[0].mobs.find(m => m.id === mob.kind)!;
        const rule = elite ? catalog.elite : catalog.normal;
        let damage = 0;
        for (const tank of group) {
            const hit = mob.hits.get(tank);
            if (hit && tick - hit.tick < 1500) damage += hit.damage;
        }
        if (damage < mob.healthData.maxHealth * rule.damageShare) return;
        const chance = typeof rule.chance === "number" ? rule.chance : rule.chance[mob.rarity];
        for (let i = 0; i < rule.rolls; i++) {
            if (roll() * 100 >= chance) continue;
            const kind = weapons[Math.floor(roll() * weapons.length)];
            let value = roll() * 100;
            const rarity = catalog.drops[mob.rarity].findIndex(weight => (value -= weight) < 0);
            const { x, y } = mob.positionData.values;
            const drops = this.ground.get(client) ?? [];
            drops.push({ kind, rarity, x, y, expires: tick + 750, retry: 0 });
            this.ground.set(client, drops);
            this.send(client);
        }
    }

    public tick(client: Client, tank: TankBody, tick: number) {
        const drops = this.ground.get(client);
        if (!drops) return;
        for (let i = drops.length - 1; i >= 0; i--) {
            const drop = drops[i];
            if (tick >= drop.expires) {
                drops.splice(i, 1);
                this.send(client);
                continue;
            }
            const dx = tank.positionData.x - drop.x, dy = tank.positionData.y - drop.y;
            const distance = Math.hypot(dx, dy);
            if (distance > 150 || tick < drop.retry) continue;
            if (distance > 35) {
                drop.x += 30 * dx / distance;
                drop.y += 30 * dy / distance;
                this.send(client);
                continue;
            }
            try { client.accounts!.pickup(client.accountId, drop.kind, drop.rarity); }
            catch { drop.retry = tick + 25; continue; }
            drops.splice(i, 1);
            this.send(client, drop);
        }
        if (!drops.length) this.ground.delete(client);
    }
}
