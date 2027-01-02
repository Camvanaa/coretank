import type { VisitLog } from "./VisitLog";
import type Client from "../Client";
import type TankBody from "../Entity/Tank/TankBody";
import type { AccountStore } from "../accounts/store";
import { ClientBound } from "../Const/Enums";
import Writer from "../Coder/Writer";
import { EXPEDITION as catalog, dropRule, drawWeapons, dropWeight, exclusiveWeight, rollDrop, type pool } from "../../../shared/src/catalog/expedition";
import type { Drop, LootUpdate } from "../../../shared/src/expedition";
import type { WeaponId } from "../../../shared/src/catalog/weapons";
import type { Mob } from "./Mob";

interface GroundDrop extends Drop { born: number; reached: boolean }
export interface BankedDrop { readonly owner: string; readonly kind: WeaponId; readonly rarity: number }
export interface LootPool {
    readonly rule: NonNullable<ReturnType<typeof pool>>["rule"];
    readonly weapons: readonly WeaponId[];
    readonly exclusive?: readonly WeaponId[];
}

const { groundLimit, spread, collectTicks } = catalog.loot;
const PICKUP_RANGE = 150;
const LIFETIME = 750;
/** Ticks before a new drop is saved, so that its card has unfolded when it flies to the player. */
const UNFOLD = 8;
const wire = ({ id, kind, rarity, x, y }: Drop): Drop => ({ id, kind, rarity, x: Math.round(x), y: Math.round(y) });

export class Loot {
    constructor(private log: VisitLog) {}
    private ground = new Map<Client, GroundDrop[]>();
    private pending: BankedDrop[] = [];
    private nextCollect = 0;
    private lastId = 0;
    /** When true (e.g. Deep Spiral), expired and over-limit drops are banked instead of discarded. */
    public neverDiscard = false;
    /** Optional hook invoked after each committed `AccountStore.pickup` batch. */
    public onSaved?: (items: readonly BankedDrop[]) => void;

    private send(client: Client, news: Omit<LootUpdate, "drops"> = {}) {
        const update: LootUpdate = { drops: (this.ground.get(client) ?? []).map(wire), ...news };
        client.send(new Writer().u8(ClientBound.Loot).stringNT(JSON.stringify(update)).write());
    }

    public clear(client: Client) {
        this.store([client]);
        if (this.ground.delete(client) && !client.terminated) this.send(client);
    }

    /** Rolls the weapons a mob produces for one player using the shared catalog drop rules. */
    public rollItems(
        mob: Mob,
        { weapons, rule: base, exclusive }: LootPool,
        roll: () => number,
        score?: number,
        dropRarity = mob.rarity
    ): Pick<Drop, "kind" | "rarity">[] {
        const rule = dropRule(base, dropRarity);
        const found: Pick<Drop, "kind" | "rarity">[] = [];
        for (const [i, kind] of drawWeapons(rule, weapons, roll).entries()) {
            for (let n = 0; n < rule.rolls; n++) {
                const rarity = rollDrop(dropWeight(rule, i), dropRarity, roll());
                if (rarity < 0) continue;
                found.push({ kind, rarity });
            }
        }
        if (exclusive?.length && score !== undefined) {
            const p = exclusiveWeight(score);
            for (const kind of exclusive) {
                const rarity = rollDrop(p, dropRarity, roll());
                if (rarity < 0) continue;
                found.push({ kind, rarity });
            }
        }
        return found;
    }

    /**
     * Rolls what a mob gives to one player. The drops land around `spot`. A Boss or Super asks for its share of damage once
     * per member of the `squad`, and what they get goes straight to storage if they are not `near`.
     */
    public rollFor(
        client: Client,
        mob: Mob,
        entry: LootPool,
        group: TankBody[],
        spot: { x: number; y: number },
        roll: () => number,
        squad?: { damage: number; size: number; near: boolean },
        extra?: readonly Pick<Drop, "kind" | "rarity">[],
        dropRarity = mob.rarity
    ) {
        const tick = mob.game.tick, rule = dropRule(entry.rule, mob.rarity);
        let damage = squad?.damage ?? 0;
        for (const tank of group) {
            const hit = mob.hits.get(tank);
            if (hit && tick - hit.tick < 1500) damage += hit.damage;
        }
        if (damage < mob.rewardBody.healthData.maxHealth * rule.damageShare * (squad?.size ?? 1)) return false;
        const found = this.rollItems(mob, entry, roll, group[0]?.scoreData.score, dropRarity);
        if (extra?.length) found.push(...extra);
        for (const { kind, rarity } of found) this.log.count(client, "drops", kind, rarity);
        if (squad && !squad.near) this.place(client, found, spot, spot, true);
        else this.place(client, found, spot, mob.positionData.values);
        return true; // A claim counts even if all rolls missed.
    }

    /** Rolls drops for a disconnected member and queues them for batched storage. */
    public rollForOffline(
        owner: string,
        mob: Mob,
        entry: LootPool,
        roll: () => number,
        extra?: readonly Pick<Drop, "kind" | "rarity">[],
        dropRarity = mob.rarity
    ): boolean {
        const found = this.rollItems(mob, entry, roll, undefined, dropRarity);
        if (extra?.length) found.push(...extra);
        for (const { kind, rarity } of found) this.pending.push({ owner, kind, rarity });
        return found.length > 0;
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
        if (this.neverDiscard) {
            // Over the limit, mark the oldest unreached drop of the lowest rarity for banking instead of dropping it.
            let unreached = drops.filter(d => !d.reached);
            while (unreached.length > groundLimit) {
                const victim = unreached.reduce((a, b) => b.rarity < a.rarity ? b : a);
                victim.reached = true;
                victim.born = Math.min(victim.born, tick - UNFOLD);
                unreached = unreached.filter(d => d !== victim);
            }
        } else {
            // Over the limit, the oldest drop of the lowest rarity goes first.
            while (drops.length > groundLimit) drops.splice(drops.indexOf(drops.reduce((a, b) => b.rarity < a.rarity ? b : a)), 1);
        }
        this.ground.set(client, drops);
        this.send(client, { from: { x: Math.round(from.x), y: Math.round(from.y) } });
    }

    /** Whether a drop of any player lies so close to a point. */
    public within(x: number, y: number, radius: number) {
        for (const drops of this.ground.values()) if (drops.some(d => Math.hypot(d.x - x, d.y - y) < radius)) return true;
        return false;
    }

    /** Marks all ground drops of `client` as reached so the next collect batch banks them. */
    public markReached(client: Client) {
        const drops = this.ground.get(client);
        if (!drops) return;
        for (const drop of drops) drop.reached = true;
    }

    /** Banks every ground drop (and any queued offline drop) of `client` in one transaction. */
    public bankClient(client: Client, accounts?: AccountStore): boolean {
        this.markReached(client);
        const owners = client.accountId ? new Set([client.accountId]) : undefined;
        return this.store([client], Infinity, accounts, owners) !== false;
    }

    /**
     * Banks all drops of a disconnecting/leaving client. If storage fails transiently, retains unsaved ground
     * drops in the account-keyed pending queue so later collect/sweep calls retry without loss.
     */
    public detachClient(client: Client, accounts?: AccountStore): boolean {
        const ok = this.bankClient(client, accounts);
        const leftover = this.ground.get(client);
        if (leftover?.length) {
            if (client.accountId) {
                for (const drop of leftover) {
                    this.pending.push({ owner: client.accountId, kind: drop.kind, rarity: drop.rarity });
                }
            }
            this.ground.delete(client);
            if (!client.terminated) this.send(client);
        }
        return ok;
    }

    /** Banks every ground drop of all players (plus any offline queued drops) in one shared transaction. */
    public bankAll(accounts?: AccountStore): boolean {
        for (const drops of this.ground.values()) {
            for (const drop of drops) drop.reached = true;
        }
        return this.store([...this.ground.keys()], Infinity, accounts, "all") !== false;
    }

    /**
     * Moves all unbanked ground drops and queued items for `owners` out of Loot without sending client updates yet,
     * allowing an atomic caller (such as Spiral wave settlement) to commit them once and call `confirmDrained`.
     */
    public drainForOwners(owners: ReadonlySet<string>): {
        byOwner: Map<string, Pick<Drop, "kind" | "rarity">[]>;
        byClient: Map<Client, Drop[]>;
    } {
        const byOwner = new Map<string, Pick<Drop, "kind" | "rarity">[]>();
        const byClient = new Map<Client, Drop[]>();
        const add = (owner: string, kind: WeaponId, rarity: number) => {
            let list = byOwner.get(owner);
            if (!list) byOwner.set(owner, list = []);
            list.push({ kind, rarity });
        };
        for (const [client, drops] of [...this.ground.entries()]) {
            if (!owners.has(client.accountId)) continue;
            this.ground.delete(client);
            if (!drops.length) continue;
            const snap: Drop[] = [];
            for (const drop of drops) {
                add(client.accountId, drop.kind, drop.rarity);
                snap.push(wire(drop));
            }
            byClient.set(client, snap);
        }
        if (this.pending.length) {
            const keep: BankedDrop[] = [];
            for (const item of this.pending) {
                if (owners.has(item.owner)) add(item.owner, item.kind, item.rarity);
                else keep.push(item);
            }
            this.pending = keep;
        }
        return { byOwner, byClient };
    }

    /** Sends pickup flight packets and logs pickups for drops previously drained via `drainForOwners`. */
    public confirmDrained(byClient: ReadonlyMap<Client, readonly Drop[]>) {
        for (const [client, drained] of byClient) {
            if (!drained.length) continue;
            for (const drop of drained) this.log.count(client, "pickups", drop.kind, drop.rarity);
            if (client.terminated) continue;
            const remaining = [...(this.ground.get(client) ?? []).map(wire), ...drained.map(wire)];
            for (const drop of drained) {
                const idx = remaining.findIndex(d => d.id === drop.id);
                if (idx >= 0) remaining.splice(idx, 1);
                const update: LootUpdate = { drops: [...remaining], picked: wire(drop) };
                client.send(new Writer().u8(ClientBound.Loot).stringNT(JSON.stringify(update)).write());
            }
        }
    }

    /** Re-queues uncommitted drops into the account-keyed pending queue for later `bankAll`/`collect` retry. */
    public requeue(items: readonly BankedDrop[]) {
        for (const item of items) {
            if (!item.owner || !item.kind || !Number.isInteger(item.rarity) || item.rarity < 0 || item.rarity > 6) continue;
            this.pending.push({ owner: item.owner, kind: item.kind, rarity: item.rarity });
        }
    }

    /** Re-sends the current ground drop list to `client` (e.g. clearing cards after permanent settlement abort). */
    public syncClient(client: Client) {
        if (!client.terminated) this.send(client);
    }

    /** Whether any unbanked ground or offline-queued drops remain. */
    public hasPending(): boolean {
        if (this.pending.length > 0) return true;
        for (const drops of this.ground.values()) if (drops.length > 0) return true;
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
                if (this.neverDiscard) {
                    drop.reached = true;
                } else {
                    drops.splice(i, 1);
                    changed = true;
                }
            } else {
                drop.reached = Math.hypot(tank.positionData.x - drop.x, tank.positionData.y - drop.y) <= range;
            }
        }
        if (changed) this.send(client);
        if (!drops.length) this.ground.delete(client);
    }

    /** Saves what the players have reached. Each commit waits for the disk, so all players share one, a few ticks apart. */
    public collect(tick: number, accounts?: AccountStore) {
        if (tick < this.nextCollect) return;
        const saved = this.store([...this.ground.keys()], tick - UNFOLD, accounts, "all");
        if (saved !== null) this.nextCollect = tick + (saved ? collectTicks : 25);
    }

    /**
     * One transaction for all reached drops that are not younger than `latest`; true when saved, false when it failed,
     * null when there was nothing.
     */
    private store(
        clients: Client[],
        latest = Infinity,
        accounts?: AccountStore,
        includePendingOwners?: ReadonlySet<string> | "all"
    ): boolean | null {
        const reached = clients.flatMap(client => (this.ground.get(client) ?? [])
            .filter(d => d.reached && d.born <= latest).map(drop => ({ client, drop })));
        const queued = includePendingOwners === "all"
            ? [...this.pending]
            : includePendingOwners
                ? this.pending.filter(item => includePendingOwners.has(item.owner))
                : [];
        if (!reached.length && !queued.length) return null;
        const store = accounts ?? reached[0]?.client.accounts;
        if (!store) return false;
        const batch: BankedDrop[] = [
            ...reached.map(({ client, drop }) => ({ owner: client.accountId, kind: drop.kind, rarity: drop.rarity })),
            ...queued,
        ];
        try {
            store.pickup(batch);
        } catch {
            return false;
        }
        if (queued.length) {
            if (includePendingOwners === "all") {
                this.pending.length = 0;
            } else {
                const removed = new Set(queued);
                this.pending = this.pending.filter(item => !removed.has(item));
            }
        }
        for (const { client, drop } of reached) {
            const drops = this.ground.get(client)!;
            const idx = drops.indexOf(drop);
            if (idx >= 0) drops.splice(idx, 1);
            if (!drops.length) this.ground.delete(client);
            this.log.count(client, "pickups", drop.kind, drop.rarity);
            if (!client.terminated) this.send(client, { picked: wire(drop) });
        }
        this.onSaved?.(batch);
        return true;
    }
}
