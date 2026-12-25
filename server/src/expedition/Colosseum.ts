import { EXPEDITION as catalog } from "../../../shared/src/catalog/expedition";
import { ECONOMY, expedition, pvp, WEAPONS, SERVER_NOTIFICATION_IDS, SERVER_TPS } from "../../../shared/src";
import type { CombatActorRef, KillAttribution } from "../coretank/damage";
import type LivingEntity from "../Entity/Live";
import type { DamageKind } from "../Entity/Live";
import { ArenaFlags, EntityTags } from "../Const/Enums";
import type Client from "../Client";
import type GameServer from "../Game";
import type { Mob } from "./Mob";
import type TankBody from "../Entity/Tank/TankBody";
import { Fields } from "./Fields";

const { tiers } = catalog.colosseum;
type Hit = { tick: number; actor: CombatActorRef; amount: number };

export function rollBounty(tier: typeof tiers[number], random: () => number) {
    const choices = Object.entries(tier.rarities);
    return Array.from({ length: tier.count }, () => {
        const kind = WEAPONS[Math.floor(random() * WEAPONS.length)].id;
        let draw = random();
        const rarity = Number(choices.find(([, share]) => (draw -= share) < 0)![0]);
        return { kind, rarity };
    });
}

export function zoneClass(id: string): typeof Fields {
    if (!catalog.enabled.some(zone => zone === id)) throw Error(`Unknown zone ${id}`);
    if (id === "colosseum") return Colosseum;
    return class extends Fields { static override GAMEMODE_ID = `expedition/${id}`; };
}

/** Convert a raw hit once, before mitigation, penetration and remaining-HP caps. */
export function playerDamage(source: LivingEntity, target: LivingEntity, kind: DamageKind): number {
    const hull = (unit: LivingEntity): unit is TankBody => !!(unit.entityTags & EntityTags.isTank);
    const health = (unit: LivingEntity) => {
        const scale = unit.combatScale;
        if (scale && "weapon" in scale) return expedition.penetration[scale.weapon] / pvp.penetration[scale.weapon];
        if (scale && "plate" in scale) return expedition.plate[scale.plate] / pvp.plate[scale.plate];
        if (scale) return scale.health;
        if (hull(unit)) return unit.hullScale;
        // Core shields track their owner's level, even while recharging.
        const owner = unit.relationsData.values.owner as TankBody | null;
        return owner?.skillHealth ?? 1;
    };
    const attack = (unit: LivingEntity) => {
        const scale = unit.combatScale;
        if (scale && "weapon" in scale) return pvp.damage[scale.weapon] / expedition.damage[scale.weapon];
        if (scale && "skill" in scale && scale.skill !== undefined) {
            // A fixed-impact rocket's interception damage is a constant, independent of its payload.
            if (scale.fixed && (unit !== source || kind === "contact")) return 1;
            return pvp.skillDamage[scale.skill] / expedition.skillDamage[scale.skill];
        }
        if (!hull(unit)) return 1;
        if (unit === source && kind === "skill") return pvp.skillDamage[unit.skillRarity] / expedition.skillDamage[unit.skillRarity];
        const level = unit.cameraEntity.cameraData.values.level, body = pvp.body(level) / expedition.body(level);
        const spikes = unit.loadout?.weapons[unit.bodyModuleWeaponIndex];
        if (!spikes) return body;
        const total = unit.getCollisionDamageAgainst(target), extra = unit.definition.bodyDamage ?? 0;
        return ((total - extra) * body + extra * pvp.damage[spikes.rarity] / expedition.damage[spikes.rarity]) / total;
    };
    const hp = health(target);
    if (kind === "reflect") return hp / health(source);
    let factor = attack(source) * hp;
    // Total shot damage includes remaining penetration; a fixed-impact skill only consumes its payload.
    if (kind === "shield" || kind === "strike") {
        const scale = source.combatScale;
        if (!scale || !("fixed" in scale) || !scale.fixed) factor /= health(source);
        if (kind === "strike") {
            const wear = target.getCollisionDamageAgainst(source);
            factor *= Math.max(5, wear) / Math.max(5, wear * attack(target));
        }
    }
    return factor;
}

export class Colosseum extends Fields {
    public override readonly playerDamage = playerDamage;
    public override readonly rewardsSquads = false;
    public static override GAMEMODE_ID = "expedition/colosseum";

    private readonly scores = new Map<string, { score: number; until: number }>();
    private readonly paid = new Map<string, number>();
    private readonly hits = new WeakMap<TankBody, Hit[]>();
    private readonly fighting = new WeakMap<TankBody, number>();
    private readonly addresses = new WeakMap<Client, string>();

    constructor(game: GameServer) {
        super(game);
        this.arenaData.values.flags &= ~ArenaFlags.hiddenScores;
        this.suppressesPersonalKillToast = true; // The bounty says it
    }

    protected override onClaim(tank: TankBody, mob: Mob, elite: boolean) {
        if (tank.deletionAnimation || tank.healthData.health <= 0) return;
        const rule = catalog.colosseum;
        tank.cameraEntity.addScore(rule.score[mob.rarity] * (mob.isBoss ? rule.boss : elite ? rule.elite : 1));
    }

    public override onPlayerTankSpawned(client: Client, tank: TankBody) {
        const fresh = !this.visits.has(client);
        super.onPlayerTankSpawned(client, tank);
        if (!fresh) return;
        const address = client.ws?.getUserData().ipAddress;
        if (address) this.addresses.set(client, address);
        const saved = this.scores.get(client.accountId);
        this.scores.delete(client.accountId);
        if (saved && saved.until >= this.clock()) tank.cameraEntity.setScore(saved.score);
    }

    public override onPlayerTankDied(client: Client) {
        const victim = this.players.get(client);
        if (victim && !victim.lastKillAttribution) this.pay(victim, this.topAttacker(victim));
        client.camera?.setScore(0);
        this.scores.delete(client.accountId);
        super.onPlayerTankDied(client);
    }

    public override onTankDamaged(victim: LivingEntity, amount: number, actor: CombatActorRef | null) {
        if (!actor?.ownerTank || victim === actor.ownerTank || amount <= 0) return;
        const tank = victim as TankBody, tick = this.game.tick;
        this.fighting.set(tank, tick);
        this.fighting.set(actor.ownerTank, tick);
        const recent = this.hits.get(tank) ?? [];
        while (recent.length && recent[0].tick < tick - 10 * SERVER_TPS) recent.shift();
        const last = recent.at(-1);
        if (last && last.tick === tick && last.actor.ownerTank === actor.ownerTank) last.amount += amount;
        else recent.push({ tick, actor, amount });
        this.hits.set(tank, recent);
    }

    private topAttacker(victim: TankBody) {
        const totals = new Map<TankBody, number>();
        let best: CombatActorRef | null = null, most = 0;
        for (const hit of this.hits.get(victim) ?? []) {
            if (this.game.tick - hit.tick > 10 * SERVER_TPS) continue;
            const tank = hit.actor.ownerTank!, sum = (totals.get(tank) ?? 0) + hit.amount;
            totals.set(tank, sum);
            if (sum > most) { best = hit.actor; most = sum; }
        }
        return best;
    }

    public override closedGate(tank: TankBody) {
        return this.game.tick - (this.fighting.get(tank) ?? -Infinity) <= 5 * SERVER_TPS;
    }

    protected override publish(client: Client) {
        const state = this.visits.get(client)!, tank = this.players.get(client);
        if (tank && this.closedGate(tank)) state.closed = true;
        else delete state.closed;
        super.publish(client);
    }

    // A collision, a poison tick or a skill may have changed the flag. Reuse any state sent this tick.
    public override afterCamerasTick() {
        for (const [client, tank] of this.players) {
            if (this.closedGate(tank) !== !!this.visits.get(client)?.closed) this.publish(client);
        }
    }

    public override disconnectDeath(tank: TankBody) {
        if (!this.closedGate(tank)) return null;
        return { killer: this.topAttacker(tank) };
    }

    public override onKillAttributed({ victim, killer, weapon }: KillAttribution) {
        if (!(victim.entityTags & EntityTags.isTank)) return;
        const tank = victim as TankBody;
        // A null blow may have inherited the last attacker from the ordinary eight-second assist history.
        this.pay(tank, weapon && killer?.ownerTank && killer.ownerTank !== tank ? killer : this.topAttacker(tank));
        tank.cameraEntity.setScore(0);
    }

    private pay(victim: TankBody, actor: CombatActorRef | null) {
        const killer = actor?.ownerTank, client = killer?.cameraEntity.getClient(), dead = victim.cameraEntity.getClient();
        const { score } = victim.scoreData.values, tier = tiers.filter(t => t.from <= score).length;
        const lost = (count: number) => dead?.notify(JSON.stringify({ score, tier, count }), 0, 0, SERVER_NOTIFICATION_IDS.BOUNTY_LOST);
        if (!killer || !client || !dead || client.terminated || this.players.get(client) !== killer ||
            !killer.hash || killer.deletionAnimation || killer.healthData.health <= 0 || client.accountId === dead.accountId) return lost(0);
        const address = this.addresses.get(client), pair = `${client.accountId}:${dead.accountId}`, now = this.clock();
        const repeat = tier > 0 && now < (this.paid.get(pair) ?? 0);
        const paid = tier > 0 && !repeat && !(address && address === this.addresses.get(dead));
        const barrels = paid ? rollBounty(tiers[tier - 1], this.roll) : [];
        lost(barrels.length);
        client.notify(JSON.stringify({ victim: victim.nameData.values.name, tier, count: barrels.length, repeat }), 0, 6000, SERVER_NOTIFICATION_IDS.BOUNTY);
        this.log.playerKill(client, paid ? tier : 0);
        if (!paid) return;
        this.paid.set(pair, now + ECONOMY.pvp.repeatMinutes * 60_000);
        for (const { kind, rarity } of barrels) this.log.count(client, "bountyBarrels", kind, rarity);
        this.loot.place(client, barrels, victim.positionData.values);
        client.rewardPvp({ victim: dead.accountId, power: killer.power, opponent: victim.power });
    }

    public override onPlayerDisconnectedAlive(client: Client, tank: TankBody, countedAsDeath = false) {
        if (countedAsDeath) {
            tank.cameraEntity.setScore(0);
            this.scores.delete(client.accountId);
            return;
        }
        this.scores.set(client.accountId, { score: tank.scoreData.score, until: this.clock() + 120_000 });
        super.onPlayerDisconnectedAlive(client, tank);
    }

    public override tick(tick: number) {
        super.tick(tick);
        this.updateArenaState();
        this.updateLeader();
        if (tick % 25 === 0) {
            const now = this.clock();
            for (const [account, saved] of this.scores) if (saved.until < now) this.scores.delete(account);
            for (const [pair, until] of this.paid) if (until <= now) this.paid.delete(pair);
        }
    }

    // Keep the camera team assigned by TankBody, including for weapons attached later.
    public override assignTeamBeforeLoadout(tank: TankBody) { tank.broadphasePadding = catalog.contact.gap; }
    public override updateSquad() {}
    public override inviteToSquad() {}
    public override answerSquadInvite() {}
    protected override rememberCheckpoint() {}

    protected override spawnCheckpoint() {
        const weights = this.map.checkpoints.map(({ x, y }) => {
            let weight = 9000 ** 2;
            for (const tank of this.players.values()) {
                if (!tank.hash || tank.deletionAnimation || tank.healthData.health <= 0) continue;
                const p = tank.positionData.values;
                weight = Math.min(weight, (x - p.x) ** 2 + (y - p.y) ** 2);
            }
            return Math.max(1, weight);
        });
        let draw = this.random() * weights.reduce((a, b) => a + b, 0);
        for (let i = 0; i < weights.length - 1; i++) if ((draw -= weights[i]) < 0) return i;
        return weights.length - 1;
    }
}
