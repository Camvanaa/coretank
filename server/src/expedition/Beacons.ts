import type Client from "../Client";
import { SERVER_NOTIFICATION_IDS, SERVER_TPS, VisualEventKind } from "../../../shared/src";
import { BeaconFlags, checkpointRadius, PORTAL, type BeaconState, type ZoneState } from "../../../shared/src/expedition";
import { solidContact } from "../Physics/SolidWalls";
import type TankBody from "../Entity/Tank/TankBody";
import type { Passage } from "../accounts/store";
import type { Fields } from "./Fields";

type Light = NonNullable<TankBody["beacon"]>;
const GOLD = 0xffe28a;
const MS = 1000 / SERVER_TPS;

function range(tank: TankBody) {
    return tank.talents?.farlight?.range ?? tank.talents?.beacon?.range ?? 0;
}

/** Only bearers and their own squad mates take part in the five-tick update. */
export class Beacons {
    private readonly bearers = new Set<Client>();
    private lit = new Map<TankBody, Light>();
    private readonly readyAt = new Map<string, { tick: number; time: number }>();
    private readonly chosen = new WeakMap<Client, TankBody>();
    private readonly landed = new WeakSet<TankBody>();

    constructor(private readonly zone: Fields) {}

    public changed(client: Client) {
        if (this.zone.activeTank(client)?.talents?.beacon && this.zone.inSquad(client)) this.bearers.add(client);
        else this.bearers.delete(client);
        this.refresh();
    }

    public refresh() {
        for (const id of this.readyAt.keys()) if (!this.remaining(id)) this.readyAt.delete(id);
        if (!this.bearers.size && !this.lit.size) return;
        const next = new Map<TankBody, Light>();
        const light = (tank: TankBody) => {
            let grant = next.get(tank);
            if (!grant) next.set(tank, grant = { regen: 0, factor: 1, damage: 0 });
            return grant;
        };
        for (const client of this.bearers) {
            const tank = this.zone.activeTank(client), rules = tank?.talents;
            if (!tank || !rules?.beacon || !this.zone.inSquad(client)) continue;
            const { x, y } = tank.positionData.values, reach = range(tank);
            let count = 0;
            for (const peer of this.zone.group(client)) {
                if (peer === client) continue;
                const mate = this.zone.activeTank(peer);
                if (!mate || Math.hypot(mate.positionData.x - x, mate.positionData.y - y) > reach) continue;
                const grant = light(mate);
                grant.regen = Math.max(grant.regen, rules.beacon.regen / 100);
                if (rules.vigil) grant.factor = Math.min(grant.factor, 1 - rules.vigil.reduction / 100);
                count++;
            }
            const bonus = rules.fellowship;
            if (count && bonus) light(tank).damage = Math.min(count, bonus.mates) * bonus.damage / 100;
        }
        for (const tank of this.lit.keys()) if (!next.has(tank)) tank.setBeacon();
        for (const [tank, grant] of next) tank.setBeacon(grant);
        this.lit = next;
    }

    private remaining(owner: string) {
        const due = this.readyAt.get(owner);
        // Empty zones stop ticking. Time away still counts.
        return due ? Math.max(0, Math.min(due.tick - this.zone.game.tick, Math.ceil((due.time - this.zone.clock()) / MS))) : 0;
    }

    public save(client: Client, passage: Passage) {
        const ticks = this.remaining(client.accountId);
        if (ticks) passage.homecomingMs = ticks * MS;
    }

    public resume(client: Client, ms: number) {
        this.readyAt.set(client.accountId, { tick: this.zone.game.tick + Math.ceil(ms / MS), time: this.zone.clock() + ms });
    }

    /** A fallen bearer can change zones too, but takes no health or skill state along. */
    public leaveDead(client: Client, zone: string) {
        const ticks = this.remaining(client.accountId);
        if (!ticks) return;
        try {
            client.accounts!.leave(client.accountId, zone, { homecomingMs: ticks * MS });
        } catch (err) { console.warn("Saving Homecoming failed", err); }
    }

    private inPortal(tank: TankBody) {
        const { x, y } = tank.positionData.values;
        return this.zone.map.portals.some(p => (p.x - x) ** 2 + (p.y - y) ** 2 <= PORTAL.radius ** 2);
    }

    public state(client: Client): BeaconState | undefined {
        const tank = this.zone.activeTank(client);
        if (!tank?.talents?.beacon) return;
        const rules = tank.talents;
        const state: BeaconState = { range: range(tank) };
        if (rules.homecoming && !this.inPortal(tank)) state.ready = Math.ceil(this.remaining(client.accountId) / SERVER_TPS);
        let flags = 0;
        if (rules.farlight) flags |= BeaconFlags.Farlight;
        if (rules.vigil) flags |= BeaconFlags.Vigil;
        if (rules.fellowship) flags |= BeaconFlags.Fellowship;
        if (rules.homecoming) flags |= BeaconFlags.Homecoming;
        if (rules.everlight) flags |= BeaconFlags.Everlight;
        if (flags) state.flags = flags;
        return state;
    }

    public hasMate(client: Client) {
        return this.bearers.size > 0 && this.zone.group(client).some(peer => peer !== client && this.zone.activeTank(peer)?.talents?.homecoming);
    }

    private find(client: Client, id: number) {
        const peer = this.zone.group(client).find(other => other !== client && other.camera?.id === id);
        if (!peer || this.remaining(peer.accountId)) return;
        const tank = this.zone.activeTank(peer);
        if (!tank?.talents?.homecoming || this.inPortal(tank)) return;
        // A kick can precede the zone's next periodic account refresh.
        try {
            this.zone.updateSquad(client);
            this.zone.updateSquad(peer);
        } catch { return; }
        if (this.zone.inSquad(client) && this.zone.group(client).includes(peer)) return tank;
    }

    public choose(client: Client, state: ZoneState, id: number) {
        const tank = this.find(client, id);
        if (!tank) return false;
        state.mate = id;
        this.chosen.set(client, tank);
        return true;
    }

    public cancel(client: Client, state: ZoneState) {
        this.chosen.delete(client);
        delete state.mate;
    }

    /** Validate and construct one at a time: the previous spawn may have spent the only charge. */
    public respawn(client: Client, state: ZoneState) {
        const tank = this.chosen.get(client);
        if (tank && state.mate !== undefined && !client.camera?.cameraData.player?.hash && client.isPlaying && this.find(client, state.mate) === tank) {
            client.createAndSpawnPlayer(client.lastSpawnName);
        }
        this.cancel(client, state);
    }

    public place(client: Client, tank: TankBody) {
        const bearer = this.chosen.get(client);
        if (!bearer) return false;
        const { x, y } = this.landing(bearer, tank);
        tank.positionData.x = x;
        tank.positionData.y = y;
        this.landed.add(tank);
        const peer = bearer.cameraEntity.getClient()!, rules = bearer.talents!;
        const seconds = (rules.everlight ?? rules.homecoming!).every;
        this.resume(peer, seconds * 1000);
        peer.notify(JSON.stringify({ name: tank.nameData.name }), GOLD, 3500, SERVER_NOTIFICATION_IDS.BEACON_USED);
        this.zone.game.emitVisualEvent(
            { kind: VisualEventKind.BlinkFlash, x, y, radius: tank.physicsData.size * 2, color: GOLD, durationMs: 750 },
            undefined,
            undefined,
            this.zone.group(peer)
        );
        return true;
    }

    /** Falling back to the bearer's centre cannot activate a checkpoint under it. */
    public checkpoint(tank: TankBody, index: number) {
        if (!this.landed.has(tank)) return index;
        if (index < 0) this.landed.delete(tank);
        return -1;
    }

    private landing(bearer: TankBody, tank: TankBody) {
        const { map, game } = this.zone, from = bearer.positionData.values;
        const radius = tank.physicsData.size, near = radius + bearer.physicsData.size + 8;
        for (const distance of [near, Math.max(near + radius, checkpointRadius + 8)]) {
            for (let i = 0; i < 16; i++) {
                const angle = from.angle + Math.PI + i * Math.PI / 8;
                const x = from.x + distance * Math.cos(angle), y = from.y + distance * Math.sin(angle);
                if (map.shores.contact(x, y, radius) || solidContact(game, x, y, radius)) continue;
                if (map.checkpoints.some(p => (x - p.x) ** 2 + (y - p.y) ** 2 <= checkpointRadius ** 2)) continue;
                if (this.zone.closedGate(tank) && map.domeGrid.at(x, y, radius)?.kind === "gate") continue;
                return { x, y };
            }
        }
        return from;
    }
}
