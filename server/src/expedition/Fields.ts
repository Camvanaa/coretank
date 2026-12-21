import type Client from "../Client";
import type { Squad } from "../../../shared/src/account";
import type { SquadUpdate } from "../../../shared/src/expedition";
import { Loot } from "./Loot";
import { Mob } from "./Mob";
import { EXPEDITION as catalog, pool, type Species, type Trait } from "../../../shared/src/catalog/expedition";
import Writer from "../Coder/Writer";
import MazeWall from "../Entity/Misc/MazeWall";
import { ClientBound } from "../Const/Enums";
import { type CompactLoadout, TALENTS, TALENT_NODES, type Talent } from "../../../shared/src";
import { CHECKPOINTS, checkpointRadius, type ZoneState } from "../../../shared/src/expedition";
import { readFileSync } from "node:fs";
import type GameServer from "../Game";
import type TankBody from "../Entity/Tank/TankBody";
import ArenaEntity, { ArenaState } from "../Native/Arena";
import { TeamEntity } from "../Entity/Misc/TeamEntity";
import { Color, ArenaFlags } from "../Const/Enums";

const defaults = { playerCap: 0, density: 1, cpuPercent: 150, memoryMB: 1536, backupDays: 14 };

export function zoneClass(id: string): typeof Fields {
    if (!catalog.enabled.some(zone => zone === id)) throw Error(`Unknown zone ${id}`);
    return class extends Fields { static override GAMEMODE_ID = `expedition/${id}`; };
}

export class Fields extends ArenaEntity {
    public static override GAMEMODE_ID = "expedition/fields";
    private readonly team = new TeamEntity(this.game, Color.TeamBlue);
    public settings = defaults;
    private readonly area = catalog.zones.find(z => this.game.gamemode === `expedition/${z.id}`)!;

    constructor(game: GameServer) {
        super(game);
        this.state = ArenaState.OPEN;
        this.updateBounds(40000, 12000);
        this.arenaData.values.flags = ArenaFlags.hiddenScores;
        this.shapeManager.enabled = false;
        for (const x of CHECKPOINTS) {
            if (this.area.id === "citadel") {
                for (const sign of [-1,1]) {
                    new MazeWall(this, x + 3400, sign * 2600, 400, 3500);
                    new MazeWall(this, x + 5400, sign * 4300, 3800, 300);
                    new MazeWall(this, x + 8800, sign * 1500, 2200, 400);
                }
                new MazeWall(this, x + 6600, 0, 400, 2400);
                continue;
            }
            if (this.area.id === "ruins") {
                for (const sign of [-1,1]) {
                    new MazeWall(this, x + 3800, sign * 2700, 3000, 400);
                    new MazeWall(this, x + 5500, sign * 1900, 400, 2000);
                    new MazeWall(this, x + 8400, sign * 3400, 400, 3200);
                }
                continue;
            }
            if (this.area.id === "wastes") {
                for (const sign of [-1,1]) {
                    new MazeWall(this, x + 2900, sign * 2600, 300, 3200);
                    new MazeWall(this, x + 7400, sign * 3800, 3400, 300);
                }
                new MazeWall(this, x + 5500, 0, 1800, 450);
                continue;
            }
            for (const sign of [-1, 1]) {
                new MazeWall(this, x + 3600, sign * 1800, 4400, 300);
                new MazeWall(this, x + 5800, sign * 3100, 300, 2900);
                new MazeWall(this, x + 8300, sign * 2800, 300, 4000);
            }
            new MazeWall(this, x + 6800, 0, 600, 1500);
        }
    }

    public reload(path = process.env.EXPEDITION_CONFIG || (process.env.NODE_ENV === "production" ? "/etc/coretank/expedition.json" : "")) {
        if (!path) return;
        try {
            const input = JSON.parse(readFileSync(path, "utf8"));
            const next = { ...defaults };
            for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
                if (!(key in input)) continue;
                const n = input[key];
                if (!Number.isFinite(n) || n < 0 || (key !== "density" && !Number.isSafeInteger(n)) ||
                    (!n && key !== "density" && key !== "playerCap")) throw Error(`Invalid ${key}`);
                next[key] = n;
            }
            this.settings = next;
            this.maxPlayers = next.playerCap || Infinity;
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.warn("Keeping previous zone settings", err);
        }
    }

    public status() {
        return JSON.stringify({ zone: this.game.gamemode, ...this.settings, players: this.game.clients.size,
            entities: this.game.entities.inner.filter(Boolean).length, mobs: this.mobs.size, tickMs: this.game.lastTickMs });
    }

    public override assignTeamBeforeLoadout(tank: TankBody) { TeamEntity.setTeam(this.team, tank); }
    private visits = new Map<Client, ZoneState>();
    private squads = new Map<Client, Squad>();

    private group(client: Client) {
        const squad = this.squads.get(client);
        const group = [client];
        if (squad) for (const [peer, other] of this.squads) {
            if (peer !== client && squad.code === other.code && squad.members.some(m => m.id === peer.accountId)
                && other.members.some(m => m.id === client.accountId)) group.push(peer);
        }
        return group;
    }

    private syncSquad(client: Client, next?: Squad) {
        const previous = this.squads.get(client);
        if (!previous && !next) return;
        const events: SquadUpdate["events"] = [];
        for (const member of previous?.members ?? []) {
            if (!next?.members.some(m => m.id === member.id)) events.push({type:"left",name:member.name});
        }
        for (const member of next?.members ?? []) {
            if (!previous?.members.some(m => m.id === member.id)) events.push({type:"joined",name:member.name});
        }
        if (next) this.squads.set(client, next);
        else this.squads.delete(client);
        if (events.length) this.sendSquad(client, events);
    }

    private sendSquad(client: Client, events: SquadUpdate["events"] = []) {
        const markers: SquadUpdate["markers"] = [];
        for (const peer of this.group(client)) {
            const tank = this.players.get(peer);
            if (!tank || peer === client) continue;
            markers.push({name:tank.nameData.name, x:Math.round(tank.positionData.x), y:Math.round(tank.positionData.y),
                health:tank.healthData.health/tank.healthData.maxHealth});
        }
        const update: SquadUpdate = {active:this.squads.has(client), markers, events};
        client.send(new Writer().u8(ClientBound.Squad).stringNT(JSON.stringify(update)).write());
    }
    private respawning = new Map<Client, number>();
    public readonly players = new Map<Client, TankBody>();
    public readonly mobs = new Set<Mob>();
    private readonly xp = new Map<string, { client: Client; amount: number }>();
    private readonly kills = new Map<string, { client: Client; counts: Map<Species, number[]> }>();
    private readonly sites = Array.from({ length: 35 * 11 }, (_, i) => {
        const x = -18900 + Math.floor(i / 11) * 1000, y = (i % 11 - 5) * 1000;
        const rarity = this.area.rarities[0] + (x < CHECKPOINTS[1] ? 0 : x < CHECKPOINTS[2] ? 1 : 2);
        return { x, y, rarity, last: 0, refill: 0, pack: [] as Mob[] };
    });

    public spawnMob(kind: Species, rarity: number, x: number, y: number, traits?: Trait[]) {
        const mob = new Mob(this, kind, rarity, x, y, traits);
        this.mobs.add(mob);
        return mob;
    }

    private populate(tick: number) {
        const { enter, exit, retire, refill } = catalog.spawn;
        for (const [i, site] of this.sites.entries()) {
            let distance = Infinity;
            for (const tank of this.players.values()) {
                const { x, y } = tank.positionData.values;
                distance = Math.min(distance, (x - site.x) ** 2 + (y - site.y) ** 2);
            }
            if (distance <= exit ** 2) site.last = tick;
            if (site.pack.length && tick - site.last >= retire) {
                for (const mob of site.pack) if (mob.hash) mob.destroy(false);
                site.pack.length = 0;
            }
            if (distance > enter ** 2 || tick < site.refill) continue;
            site.pack = site.pack.filter(m => m.hash);
            const count = Math.min(12, Math.floor(this.settings.density + (i * .618 % 1)));
            while (site.pack.length < count) {
                const j = site.pack.length;
                const kinds = this.area.mobs;
                const kind = kinds[(i+j)%kinds.length].id as Species;
                const { min, max } = catalog.swarm;
                const group = kind === "crasher" || kind === "crasherPack" ? min + Math.floor(this.random() * (max - min + 1)) : 1;
                for (let k = j; k < j + group; ++k) {
                    const ultra = this.area.id === "citadel" && site.x >= catalog.citadel.ultraStart && this.random() < catalog.citadel.ultraChance;
                    const mob = this.spawnMob(kind, ultra ? 6 : site.rarity, site.x + k%3*180, site.y + Math.floor(k/3)*180);
                    if (kind === "crasherPack" && k === j) mob.physicsData.size *= 1.6;
                    if (kind === "sandWyrm") mob.growTail();
                    site.pack.push(mob);
                }
            }
            site.refill = tick + refill;
        }
    }

    private readonly loot = new Loot();
    public clock = Date.now;
    public random = Math.random;
    private encounter?: Mob;
    private nextBooster = false;
    private due = 0;
    private vacant?: number;
    private lastBoss = "";

    private updateBoss() {
        const now = this.clock();
        const { x, y, radius, resetMs } = catalog.arena;
        if (!this.encounter && now >= this.due) {
            if (this.area.id === "citadel") {
                const special = this.random() < catalog.citadel.superChance;
                this.encounter = this.spawnMob(this.nextBooster && !special ? "fallenBooster" : "fallenOverlord", special ? 7 : 6, x, y);
                this.nextBooster = !this.nextBooster;
            } else {
                const kind = this.area.id === "ruins" ? "defender" : this.area.id === "wastes" ? "summoner" : "guardian";
                this.encounter = this.spawnMob(kind, this.area.rarities[1], x, y);
            }
            this.vacant = undefined;
        }
        const m = this.encounter;
        if (m) {
            let occupied = false;
            for (const tank of this.players.values()) {
                if ((tank.positionData.x-x)**2 + (tank.positionData.y-y)**2 <= radius**2) { occupied = true; break; }
            }
            if (occupied) this.vacant = undefined;
            else if (now - (this.vacant ??= now) >= resetMs) { m.resetBoss(); this.vacant = now; }
        }
        const payload = JSON.stringify(m ? {kind:m.kind, rarity:m.rarity, phase:m.phase, hp:m.healthData.health, max:m.healthData.maxHealth} : null);
        if (payload === this.lastBoss) return;
        this.lastBoss = payload;
        this.game.broadcast().u8(ClientBound.ZoneBoss).stringNT(payload).send();
    }
    public roll = process.env.NODE_ENV !== "production" && process.env.CORETANK_TEST_DROP === "1" ? () => 0 : Math.random;

    public reward(mob: Mob) {
        if (mob === this.encounter) {
            const { minMs, maxMs } = catalog.arena;
            this.encounter = undefined;
            this.due = this.clock() + minMs + this.random() * (maxMs - minMs);
        }
        const entry = pool(mob.kind);
        if (!entry) return;
        const credited = new Set<string>();
        for (const [client, tank] of this.players) {
            if (Math.hypot(tank.positionData.x - mob.positionData.x, tank.positionData.y - mob.positionData.y) > 2000) continue;
            const contributors = this.group(client).map(peer => this.players.get(peer)).filter((p): p is TankBody => !!p && mob.hits.has(p));
            if (!contributors.length) continue;
            this.loot.rollFor(client, mob, contributors, this.roll);
            const id = this.visits.get(client)!.unit.id;
            this.xp.set(id, { client, amount: (this.xp.get(id)?.amount ?? 0) + catalog.xp[mob.rarity] * entry.rule.xpMultiplier });
            if (credited.has(client.accountId)) continue;
            credited.add(client.accountId);
            let batch = this.kills.get(client.accountId);
            if (!batch) this.kills.set(client.accountId, batch = {client, counts:new Map()});
            let counts = batch.counts.get(mob.kind);
            if (!counts) batch.counts.set(mob.kind, counts = catalog.hp.map(() => 0));
            ++counts[mob.rarity];
        }
    }

    private flushRewards() {
        for (const [owner, {client, counts}] of this.kills) {
            try { client.accounts!.recordKills(owner, counts); this.kills.delete(owner); }
            catch (err) { console.warn("Bestiary batch failed", err); }
        }
        for (const [id, { client, amount }] of this.xp) {
            try { client.accounts!.grantXp(id, amount); this.xp.delete(id); }
            catch (err) { console.warn("XP award failed", err); }
        }
    }

    public override spawnPlayer(tank: TankBody, client: Client) {
        tank.positionData.x = CHECKPOINTS[this.visits.get(client)?.checkpoint ?? 0];
        tank.positionData.y = 0;
    }

    public override onPlayerTankSpawned(client: Client, tank: TankBody) {
        const { ownedId, unitId } = client.nextLoadout as unknown as { ownedId: string; unitId: string };
        const account = client.accounts!.authenticatedSnapshot(client.accountId);
        const unit = account.cores.find(u => u.id === unitId)!;
        this.players.set(client, tank);
        this.syncSquad(client, account.squad);
        if (this.lastBoss) client.send(new Writer().u8(ClientBound.ZoneBoss).stringNT(this.lastBoss).write());
        this.visits.set(client, { unit, loadout: ownedId, checkpoint: this.visits.get(client)?.checkpoint ?? 0,
            choices: [], respawn: 0 });
        this.publish(client);
    }

    private publish(client: Client) {
        const state = this.visits.get(client)!;
        const { stats, talents } = state.unit;
        state.choices = TALENT_NODES.find(n => stats[n.stat] >= n.points && !n.choices.some(id => talents.includes(id)))?.choices ?? [];
        state.respawn = Math.max(0, (this.respawning.get(client) ?? 0) - this.game.tick) * 40;
        client.send(new Writer().u8(ClientBound.ZoneState).stringNT(JSON.stringify(state)).write());
    }

    public override onClientDisconnected(client: Client) {
        this.squads.delete(client);
        this.flushRewards();
        this.players.delete(client);
        this.loot.clear(client);
        this.visits.delete(client);
        this.respawning.delete(client);
    }
    public override onPlayerTankDied(client: Client) {
        this.players.delete(client);
        this.loot.clear(client);
        this.respawning.set(client, this.game.tick + 75);
        this.publish(client);
    }
    public override canClientSpawnNow(client: Client) { return !this.respawning.has(client); }
    public override canClientDismissDeathScreen(client: Client) { return !this.respawning.has(client); }

    public override tryLiveLoadout(client: Client, loadout: CompactLoadout & { unitId?: string; ownedId?: string; level?: number }) {
        const tank = this.players.get(client);
        if (!tank || tank.deletionAnimation) return false;
        if (!loadout.unitId || !loadout.ownedId || !loadout.level) return true;
        const state = this.visits.get(client)!;
        const sameUnit = loadout.unitId === state.unit.id;
        const { x, y } = tank.positionData.values;
        if (!sameUnit && !CHECKPOINTS.some(cx => (x-cx)**2 + y**2 <= checkpointRadius**2)) return true;
        const build = this.game.registerBuild(loadout.core, loadout.weapons);
        tank.expeditionSwap(loadout, build.buildId, loadout.level, sameUnit);
        client.nextLoadout = loadout;
        this.onPlayerTankSpawned(client, tank);
        return true;
    }

    public override refreshGear(client: Client) {
        const tank = this.players.get(client);
        if (!tank) return;
        try { this.refresh(client, tank, this.visits.get(client)!); }
        catch (err) { console.warn("Zone refresh failed", err); }
    }

    private refresh(client: Client, tank: TankBody, state: ZoneState) {
        const account = client.accounts!.authenticatedSnapshot(client.accountId);
        this.syncSquad(client, account.squad);
        const unit = account.cores.find(u => u.id === state.unit.id);
        const mounted = tank.loadout!;
        const remaining = account.barrels.map(b => b.count);
        const weapons = mounted.weapons.filter(w => {
            const index = account.barrels.findIndex(b => b.kind === w.kind && b.rarity === w.rarity);
            return index >= 0 && remaining[index]-- > 0;
        });
        if (weapons.length < mounted.weapons.length) {
            const build = this.game.registerBuild(mounted.core, weapons);
            tank.expeditionSwap({ ...mounted, weapons }, build.buildId, state.unit.level, true);
        }
        if (!unit || JSON.stringify(unit) === JSON.stringify(state.unit)) return;
        if (state.unit.level !== unit.level) {
            tank.cameraEntity.setLevel(unit.level);
            for (const peer of this.group(client)) if (peer !== client) {
                this.sendSquad(peer, [{type:"levelUp",name:tank.nameData.name,level:unit.level}]);
            }
        }
        tank.talents = Object.fromEntries(unit.talents.map(id => [id, TALENTS[id as Talent]]));
        tank.applyStatTuple(unit.stats);
        state.unit = unit;
        this.publish(client);
    }

    public override tick(tick: number) {
        for (const [client, deadline] of this.respawning) {
            if (tick < deadline) continue;
            this.respawning.delete(client);
            client.queueSavedRespawn();
        }
        this.manageCountdown();
        if (tick % 25 === 1) this.populate(tick);
        this.updateBoss();
        if (tick % 5 === 0) for (const client of this.squads.keys()) this.sendSquad(client);
        if (tick % 25 === 0) this.flushRewards();
        for (const [client, tank] of this.players) {
            const state = this.visits.get(client)!;
            const { x, y } = tank.positionData.values;
            this.loot.tick(client, tank, tick);
            const checkpoint = CHECKPOINTS.findIndex(cx => (x - cx) ** 2 + y ** 2 <= checkpointRadius ** 2);
            if (checkpoint >= 0 && state.checkpoint !== checkpoint) {
                state.checkpoint = checkpoint;
                this.publish(client);
            }
            if ((tick + tank.id) % 25 === 0) {
                try { this.refresh(client, tank, state); }
                catch (err) { console.warn("Zone refresh failed", err); }
            }
        }
    }
}
