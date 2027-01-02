import type Client from "../Client";
import type { Squad } from "../../../shared/src/account";
import type { SquadUpdate, SuperMobEvent, ZoneBar, ZoneStake } from "../../../shared/src/expedition";
import type {
    WorldSquadInviteCancelEvent,
    WorldSquadInviteEvent,
    WorldSquadInviteReplyEvent,
} from "../accounts/worldEvents";
import type { WorldEventBus } from "../coretank/worldBus";
import { VisitLog } from "./VisitLog";
import { Story } from "./Story";
import { Loot } from "./Loot";
import { Mob } from "./Mob";
import { BossMoves, FrozenChannel } from "./BossMoves";
import { TripleTide } from "./ForgeHeart";
import "./AntQueen";
import "./Pharaoh";
import { makeMoves } from "./MobMoves";
import { ruinsMoves } from "./RuinsMoves";
import { citadelMoves } from "./CitadelMoves";
import { stormMoves, stormSkills } from "./StormMoves";
import { pitMoves } from "./PitMoves";
import { frozenMoves, frozenSkills } from "./FrozenMoves";
import { FROZEN_CLASSES } from "./FrozenMobs";
import { forgeMoves, forgeSkills } from "./ForgeMoves";
import { FORGE_CLASSES } from "./ForgeMobs";
import { anthillMoves, anthillSkills } from "./AnthillMoves";
import { ANTHILL_CLASSES } from "./AnthillMobs";
import { pyramidMoves, pyramidSkills } from "./PyramidMoves";
import { PYRAMID_CLASSES } from "./PyramidMobs";
import type { Ground } from "./Ground";
import { MOB_CLASSES } from "./FieldsMobs";
import { WASTES_CLASSES } from "./WastesMobs";
import { RUINS_CLASSES } from "./RuinsMobs";
import { CITADEL_CLASSES } from "./CitadelMobs";
import { STORM_CLASSES } from "./StormMobs";
import { PIT_CLASSES, inCourtOrTrack } from "./PitMobs";
import { Invitations } from "./Invitations";
import { Beacons } from "./Beacons";
import { Light } from "./Light";
import { SIGN_MS } from "../accounts/squads";
import { EXPEDITION as catalog, mobRadius, parentZone, pool, type Species, type Trait } from "../../../shared/src/catalog/expedition";
import Writer from "../Coder/Writer";
import { ClientBound } from "../Const/Enums";
import { CORE_BY_ID, angularDistanceDeg, expedition, firePoints, FIRSTFORGE_LOCKED_WS_CLOSE_CODE, functionPlaces, INSIDE_ONLY_WS_CLOSE_CODE, INSIDE_ONLY_WS_CLOSE_REASON, isFunctionPiece, loadoutFP, maxAimDeviationDeg, SERVER_NOTIFICATION_IDS, SERVER_TPS, zoneOpen, type CompactLoadout } from "../../../shared/src";
import { Population } from "./Population";
import { HOUR_MS, pyramidSeed } from "./manager";
import { TargetDummy } from "../coretank/sandbox/TargetDummy";
import { DamageMeter } from "../coretank/sandbox/DamageMeter";
import { encodeDamageMeterPacket } from "../coretank/sandbox/packets";
import type { CameraEntity } from "../Native/Camera";
import { type Cell, type Zone, type ZoneMap, setLayout, zoneMap } from "../../../shared/src/zoneMap";
import type { ChapterId } from "../../../shared/src/catalog/story";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { behindSeam, CROSSING, seamGap, seamsOf, type SeamSide } from "../../../shared/src/world";
import { checkpointRadius, PASSAGE, PORTAL, PYRAMID_SHUFFLE, TRAVEL, type ZoneState } from "../../../shared/src/expedition";
import { ownedWeapons, type AccountStore, type Passage } from "../accounts/store";
import { readFileSync } from "node:fs";
import type GameServer from "../Game";
import type LivingEntity from "../Entity/Live";
import TankBody from "../Entity/Tank/TankBody";
import ArenaEntity, { ArenaState, type CombatDamageSettledEvent } from "../Native/Arena";
import { TeamEntity } from "../Entity/Misc/TeamEntity";
import { Color, ArenaFlags } from "../Const/Enums";

const defaults = { playerCap: 0, density: 1, cpuPercent: 150, memoryMB: 1536, backupDays: 14 };
const SHIFT_WARN_5_MS = 5 * 60_000;
const SHIFT_WARN_1_MS = 60_000;
const SHIFT_LOOT_RETRY_MS = 1000;
const SHIFT_LOOT_GRACE_MS = 10_000;
const PYRAMID_DOOR_SHIFT_WINDOW_MS = 15_000;
const TRAINING_METER_FREEZE_TICKS = 2 * SERVER_TPS;
const TRAINING_METER_RESTART_TICKS = 5 * SERVER_TPS;
const TRAINING_METER_OUT_OF_SIGHT_TICKS = 3 * SERVER_TPS;
const TRAINING_METER_UPDATE_INTERVAL_TICKS = 5;
const TRAINING_METER_CMD_RATE_LIMIT_PER_SEC = 5;

interface TrainingMeterSession {
    readonly meter: DamageMeter;
    boundDummy: TargetDummy | null;
    hasHit: boolean;
    lastHitTick: number;
    frozen: boolean;
    outOfSightSince: number;
    lastSentTick: number;
}

export interface LightMask {
    addProgramLight?(source: LivingEntity, kind: "torch" | "light"): () => void;
    lit(x: number, y: number, viewer?: Client, allowHysteresis?: boolean): boolean;
    update?(tick: number): void;
    seesMob?(entity: import("../Entity/Object").default, viewer?: Client, allowHysteresis?: boolean): boolean;
    clientAtOrigin?(x: number, y: number): Client | undefined;
    canMobTarget?(originX: number, originY: number, target: LivingEntity): boolean;
}

export interface SpiralDockHost {
    handleAction(client: Client, payload: string): void;
    onClientDisconnected(client: Client): void;
    onPlayerDied(client: Client): void;
    tick(): void;
}

export class Fields extends ArenaEntity {
    public override readonly multipliers = expedition;
    public static override GAMEMODE_ID = "expedition/fields";
    public readonly isSpiral: boolean = false;
    protected readonly team = new TeamEntity(this.game, Color.TeamBlue);
    public settings = defaults;
    private readonly area = catalog.zones.find(z => this.game.gamemode === `expedition/${z.id}`)!;

    public readonly map: ZoneMap;
    public readonly light: LightMask | null = null;
    private readonly seams: readonly SeamSide[];
    private readonly gatedSeams: readonly SeamSide[];
    public override get domeGrid() { return this.map.domeGrid; }
    private readonly population: Population | null;
    public readonly training: readonly TargetDummy[];
    private readonly trainingMeters = new Map<CameraEntity, TrainingMeterSession>();
    private readonly trainingMeterDismissed = new Set<CameraEntity>();
    private readonly trainingMeterCmdTimes = new WeakMap<Client, number[]>();
    private spiral?: SpiralDockHost;
    private readonly spiralDepartures = new Set<Client>();
    private layoutSeed = 0;
    private nextShuffleAt = Infinity;
    private warned5 = false;
    private warned1 = false;
    private shifting = false;
    private shiftDeadline = 0;
    private lastShiftLootRetryAt = -Infinity;
    private shiftLootGraceDeadline = 0;
    private shiftDone = false;
    public onMazeShiftExit?: (nextSeed: number) => void;

    constructor(game: GameServer, customMap?: ZoneMap) {
        super(game);
        this.state = ArenaState.OPEN;
        const lightweight = customMap !== undefined;
        if (game.initialClock) this.clock = game.initialClock;
        if (!lightweight && this.area.id === "pyramid") {
            const now = this.clock();
            const minSeed = game.minLayoutSeed ?? Number(process.env.PYRAMID_MIN_SEED || 0);
            this.layoutSeed = pyramidSeed(now, minSeed);
            this.nextShuffleAt = (this.layoutSeed + 1) * HOUR_MS;
            this.warned5 = now >= this.nextShuffleAt - SHIFT_WARN_5_MS;
            this.warned1 = now >= this.nextShuffleAt - SHIFT_WARN_1_MS;
            this.game.layout = String(this.layoutSeed);
            setLayout("pyramid", this.layoutSeed);
        } else {
            this.game.layout = "";
        }
        this.map = customMap ?? zoneMap(this.area.id);
        this.light = this.area.id === "pyramid" ? new Light(this) : null;
        this.seams = lightweight ? [] : seamsOf(this.area.id, this.map.width);
        this.gatedSeams = lightweight ? [] : this.seams.filter(side => !zoneOpen(side.to));
        this.population = lightweight ? null : new Population(this, { ...this.area, map: this.map.map } as Zone);
        this.story = lightweight ? null : new Story(this.area.id, this.map, this.log);
        this.invitations = lightweight ? null : new Invitations(this, this.area.id);
        this.updateBounds(this.map.width, this.map.height);
        this.arenaData.values.flags = ArenaFlags.hiddenScores;
        this.shapeManager.enabled = false;
        this.walls = this.map.walls;
        this.shores = this.map.shores;
        this.mobWalls = this.map.mobWalls;
        this.banks = this.map.banks;
        this.training = !lightweight && this.area.id === "fields" ? TargetDummy.training(this, this.map.checkpoints[0]) : [];
        if (!lightweight && process.env.NODE_ENV !== "production" && process.env.CORETANK_TEST_DROP === "1" && this.area.id === "fields") {
            const {x,y} = this.map.checkpoints[0];
            this.spawnMob("square",0,x+1050,y);
        }
    }

    public attachSpiral(spiral: SpiralDockHost) {
        this.spiral = spiral;
    }

    public override handleSpiral(client: Client, payload: string) {
        this.spiral?.handleAction(client, payload);
    }

    public isInCombat(tank: TankBody) {
        return this.busy(tank);
    }

    public flushPendingRewards() {
        this.flushRewards();
    }

    public findClientByAccount(accountId: string): Client | undefined {
        for (const client of this.visits.keys()) {
            if (client.accountId === accountId && !client.terminated) return client;
        }
        return undefined;
    }

    /** Freezes a Fields tank while its client reconnects into an isolated Spiral room, keeping its squad active. */
    public markSpiralDeparture(client: Client) {
        this.spiralDepartures.add(client);
        client.accounts?.flushWeaponKills(client.accountId);
        const tank = this.players.get(client);
        if (tank && tank.hash && !tank.deletionAnimation) {
            tank.inTransit = true;
            tank.clearWeaponGround();
            this.resetDps(client);
            this.closeTrainingMeter(client, true);
            tank.isPhysical = false;
            tank.inputs.movement.set({ x: 0, y: 0 });
            tank.inputs.flags = 0;
            tank.inputs.resetAbilityEdges();
            this.beacons?.changed(client);
        }
    }

    /** Restores a Fields tank if a Spiral redirect expired before the client disconnected. */
    public clearSpiralDeparture(client: Client) {
        if (!this.spiralDepartures.delete(client)) return;
        const tank = this.players.get(client);
        if (tank && tank.hash && !tank.deletionAnimation && !this.crossings.get(client)?.gone) {
            tank.inTransit = false;
            tank.isPhysical = true;
            this.beacons?.changed(client);
        }
    }

    public nearTraining(x: number, y: number, radius: number) {
        for (const dummy of this.training) {
            const gap = Math.max(200, radius + dummy.physicsData.size);
            if ((x - dummy.anchorX) ** 2 + (y - dummy.anchorY) ** 2 <= gap ** 2) return true;
        }
        return false;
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
        return JSON.stringify({ zone: this.game.gamemode, ...(this.game.layout && { layout: this.game.layout }), ...this.settings, players: this.game.clients.size,
            entities: this.game.entities.inner.filter(Boolean).length, mobs: this.mobs.size, tickMs: this.game.lastTickMs });
    }

    public get layout(): string { return this.game.layout; }
    public get shuffleAt(): number { return this.nextShuffleAt; }
    public isShifting(): boolean { return this.shifting; }

    public override assignTeamBeforeLoadout(tank: TankBody) {
        TeamEntity.setTeam(this.team, tank);
        tank.broadphasePadding = catalog.contact.gap;
    }
    /** Everyone who has entered and is still connected, also while waiting to respawn. */
    public readonly visits = new Map<Client, ZoneState>();
    private squads = new Map<Client, Squad>();
    private readonly members = new Map<string, Client>();
    protected beacons?: Beacons;

    public inSquad(client: Client) { return this.members.get(client.accountId) === client; }

    /** A transfer has been committed, but the old socket may still be open. */
    public departing(client: Client) { return !!this.crossings.get(client)?.gone || this.spiralDepartures.has(client); }

    public group(client: Client) {
        if (this.departing(client)) return [];
        const squad = this.squads.get(client);
        const group = [client];
        if (squad) for (const { id } of squad.members) {
            const peer = this.members.get(id);
            if (!peer || id === client.accountId || this.departing(peer)) continue;
            const other = this.squads.get(peer);
            if (other?.code === squad.code && other.members.some(m => m.id === client.accountId)) group.push(peer);
        }
        return group;
    }

    public activeTank(client: Client) {
        const tank = this.players.get(client);
        if (tank?.hash && !tank.deletionAnimation && tank.healthData.health > .0001 && !client.terminated && !tank.inTransit) return tank;
    }

    public override onBeaconChanged(tank: TankBody) {
        const client = tank.cameraEntity.getClient();
        if (!client || !this.inSquad(client) || this.players.get(client) !== tank) return;
        if (tank.talents?.beacon) this.beacons ??= new Beacons(this);
        this.beacons?.changed(client);
    }

    /** Only the squad, though the whole zone is one team. */
    public override matesOf(tank: TankBody) {
        const client = tank.cameraEntity.getClient();
        return client ? this.group(client).flatMap(peer => peer === client ? [] : this.players.get(peer) ?? []) : [];
    }

    private readonly invitations: Invitations | null;
    private nextReport = 0;

    /** Tells the squads who is here; without it they take a player for gone. */
    protected reportSquads() {
        const now = this.clock(), clients = [...this.game.clients].filter(c => c.accountId);
        if (now < this.nextReport || !clients.length) return;
        this.nextReport = now + SIGN_MS;
        const ids = (inside: boolean) => clients.filter(c => (this.visits.has(c) && !this.departing(c)) === inside).map(c => c.accountId);
        try { clients[0].accounts!.squads.report(this.area.id, ids(true), ids(false)); }
        catch (err) { console.warn("Reporting to the squads failed", err); }
    }

    public override inviteToSquad(client: Client, entity: number) {
        try { this.invitations?.invite(client, entity); }
        catch (err) { console.warn("Squad invitation failed", err); }
    }

    public override inviteToSquadByName(client: Client, name: string) {
        try { this.invitations?.inviteByName(client, name); }
        catch (err) { console.warn("Squad invitation failed", err); }
    }

    public publishSquadInvite(event: Omit<WorldSquadInviteEvent, "type" | "origin">): boolean {
        return this.worldEvents?.publishSquadInvite(event) ?? false;
    }

    public publishSquadInviteReply(event: Omit<WorldSquadInviteReplyEvent, "type" | "origin">): void {
        this.worldEvents?.publishSquadInviteReply(event);
    }

    public publishSquadInviteCancel(event: Omit<WorldSquadInviteCancelEvent, "type" | "origin">): void {
        this.worldEvents?.publishSquadInviteCancel(event);
    }

    public receiveRemoteSquadInvite(event: WorldSquadInviteEvent, inSpiral: boolean): void {
        try { this.invitations?.receiveRemoteInvite(event, inSpiral); }
        catch (err) { console.warn("Remote squad invitation failed", err); }
    }

    public receiveRemoteSquadInviteReply(event: WorldSquadInviteReplyEvent): void {
        try { this.invitations?.receiveRemoteReply(event); }
        catch (err) { console.warn("Remote squad invite reply failed", err); }
    }

    public receiveRemoteSquadInviteCancel(event: WorldSquadInviteCancelEvent): void {
        try { this.invitations?.receiveRemoteCancel(event); }
        catch (err) { console.warn("Remote squad invite cancel failed", err); }
    }

    public override answerSquadInvite(client: Client, id: number, accept: boolean) {
        try { this.invitations?.answer(client, id, accept); }
        catch (err) { console.warn("Squad answer failed", err); }
    }

    public updateSquad(client: Client) { this.syncSquad(client, client.accounts!.squads.members(client.accountId)); }

    private syncSquad(client: Client, next?: Squad) {
        const previous = this.squads.get(client);
        if (!previous && !next) return;
        // Joining a squad via HTTP while already in a co-op zone stamps current_zone immediately.
        if (!previous && next && this.visits.has(client) && !this.departing(client)) {
            const me = next.members.find(m => m.id === client.accountId);
            if (me && me.inZone !== this.area.id) {
                try { client.accounts!.squads.enter(client.accountId, this.game.gamemode); }
                catch { /* reportSquads() will retry shortly. */ }
            }
        }
        const events: SquadUpdate["events"] = [];
        // The first snapshot on arrival is a baseline, including after a transfer.
        if (this.visits.has(client)) {
            if (previous && next && previous.code === next.code) {
                for (const member of previous.members) {
                    if (!next.members.some(m => m.id === member.id)) events.push({type:"left",name:member.name});
                }
                for (const member of next.members) {
                    if (!previous.members.some(m => m.id === member.id)) events.push({type:"joined",name:member.name});
                }
            } else {
                const me = (squad: Squad) => squad.members.find(m => m.id === client.accountId)!.name;
                if (previous) events.push({type:"left",name:me(previous)});
                if (next) events.push({type:"joined",name:me(next)});
            }
        }
        if (next) {
            this.squads.set(client, next);
            this.members.set(client.accountId, client);
        } else this.dropMember(client);
        if (events.length || previous?.code !== next?.code) {
            const tank = this.activeTank(client);
            if (next && tank) this.onBeaconChanged(tank);
            else this.beacons?.changed(client);
            this.sendSquad(client, events);
        }
    }

    private dropMember(client: Client) {
        this.squads.delete(client);
        if (this.members.get(client.accountId) === client) this.members.delete(client.accountId);
    }

    /** What each member was told last. It is not told the same again. */
    private readonly squadSent = new WeakMap<Client, string>();

    private sendSquad(client: Client, events: SquadUpdate["events"] = []) {
        const members = this.squads.get(client)?.members ?? [];
        const away: SquadUpdate["away"] = [];
        for (const { id, name, inZone } of members) {
            if (id === client.accountId || !inZone || inZone === this.area.id) continue;
            const peer = this.members.get(id);
            if (!peer || this.departing(peer)) away.push({ name, zone: inZone });
        }
        const markers: SquadUpdate["markers"] = [];
        for (const peer of this.group(client)) {
            const tank = this.activeTank(peer);
            if (!tank || peer === client) continue;
            const maxHp = tank.healthData.maxHealth;
            const health = maxHp > 0 ? Math.max(0, Math.min(1, Math.round((tank.healthData.health / maxHp) * 1000) / 1000)) : 0;
            markers.push({id:peer.camera!.id, name:tank.nameData.name, x:Math.round(tank.positionData.x), y:Math.round(tank.positionData.y),
                health, build:tank.currentTank, beacon:this.beacons?.state(peer)});
        }
        const active = this.inSquad(client), beacon = active ? this.beacons?.state(client) : undefined;
        const data: SquadUpdate = { active, size: members.length, away, markers, beacon, events: [] };
        const update = JSON.stringify(data);
        if (!events.length && this.squadSent.get(client) === update) return;
        if (!events.length && (client.isBackpressured?.(16384) || client.camera?.congested)) return;
        this.squadSent.set(client, update);
        const packet = events.length ? JSON.stringify({ ...data, events }) : update;
        client.send(new Writer().u8(ClientBound.Squad).stringNT(packet).write());
    }
    private respawning = new Map<Client, { until: number; requested: boolean; auto: boolean; checkpoint: number }>();
    public readonly players = new Map<Client, TankBody>();
    public inShortcut(tank: LivingEntity) { return this.shortcutAt(tank.positionData.values.x, tank.positionData.values.y); }
    public override shortcutAt(x: number, y: number) { return this.map.inShortcut(x, y); }
    /** What mobs may attack: tanks and decoys outside shortcuts and both kinds of dome. */
    public targets: LivingEntity[] = [];
    public readonly friends = new Set<Mob>();
    public readonly interference = new Set<(unit: LivingEntity, sheltered: boolean)=>void>();
    /** Last warning by a Charger, including one provoked by damage. */
    public readonly chargeStarts = new WeakMap<LivingEntity, number>();

    /** A tank may drive or blink across the boundary after the arena has already ticked. */
    public override updateShelter(unit: LivingEntity, tick: number, collect = false) {
        if (this.gatedSeams.length && !collect && TankBody.isTank(unit)) {
            const client = unit.cameraEntity.getClient();
            if (client && this.players.get(client) === unit) this.holdAtBorder(client, unit, tick);
        }
        const { x, y } = unit.positionData.values, dome = this.map.domeAt(x, y), shortcut = this.shortcutAt(x, y);
        if (!unit.isDeployable()) unit.effects.setPacified(shortcut || dome?.kind === 'gate', tick);
        if (this.interference.size && !collect) for (const update of this.interference) update(unit,!!dome || shortcut);
        if (!dome && !shortcut) {
            if (collect) this.targets.push(unit);
        } else if (!collect) {
            const idx = this.targets.indexOf(unit);
            if (idx >= 0) this.targets.splice(idx, 1);
        }
    }
    public readonly mobs = new Set<Mob>();
    /** Those that bring back what dies near them. */
    public readonly tombstones = new Set<{ claim(mob: Mob): boolean }>();
    /** Mud, poison, ice and fire that mobs have left. */
    public readonly ground = new Set<Ground>();

    /** Bosses and Supers reward a squad as a whole, wherever on the map its members are. */
    public readonly rewardsSquads: boolean = true;
    private readonly xp = new Map<string, { client: Client; amount: number }>();
    private readonly kills = new Map<string, Map<Species, number[]>>();
    public replaceMob(old: Mob, body: Mob) {
        this.population?.replaceBody(old, body);
    }
    public spawnMob(kind: Species, rarity: number, x: number, y: number, traits?: Trait[]): Mob {
        // Summons, fragments and revivals bypass the population's placement checks.
        const radius = mobRadius(kind, rarity), d = this.domeGrid.at(x, y, radius);
        if (d) {
            const angle = Math.atan2(y-d.y, x-d.x);
            x = d.x + Math.cos(angle)*(d.radius+radius);
            y = d.y + Math.sin(angle)*(d.radius+radius);
        }
        const Type: typeof Mob = MOB_CLASSES[kind] ?? WASTES_CLASSES[kind] ?? RUINS_CLASSES[kind] ?? CITADEL_CLASSES[kind] ?? PIT_CLASSES[kind] ??
            STORM_CLASSES[kind] ?? FROZEN_CLASSES[kind] ?? FORGE_CLASSES[kind] ?? ANTHILL_CLASSES[kind] ?? PYRAMID_CLASSES[kind] ?? Mob;
        const mob: Mob = new Type(this, kind, rarity, x, y, traits,
            kind === "icebreaker" ? FrozenChannel : kind === "forgeheart" ? TripleTide :
            stormSkills[kind] ?? frozenSkills[kind] ?? forgeSkills[kind] ?? anthillSkills[kind] ?? pyramidSkills[kind]);
        if (mob.isBoss) mob.brain = new BossMoves(mob,this,{x,y});
        else mob.moves = makeMoves(mob,this,ruinsMoves[kind] ?? citadelMoves[kind] ?? pitMoves[kind] ?? stormMoves[kind] ?? frozenMoves[kind] ?? forgeMoves[kind] ?? anthillMoves[kind] ?? pyramidMoves[kind]);
        this.mobs.add(mob);
        return mob;
    }

    protected readonly log = new VisitLog();
    private readonly story: Story | null;
    protected readonly loot = new Loot(this.log);
    public lootWithin(x: number, y: number, radius: number) { return this.loot.within(x, y, radius); }
    public clock = Date.now;
    public random = Math.random;
    private encounter?: Mob;
    private nextBoss = 0;
    private due = 0;
    private vacant?: number;
    private lastBars = "[]";
    private hasDeferredBars = false;
    private readonly barsSent = new WeakMap<Client, string>();

    private canViewerSeeMob(mob: Mob, client: Client): boolean {
        if (!this.light || mob.isBoss) return true;
        if (this.light.seesMob) return this.light.seesMob(mob, client);
        const { x, y } = mob.positionData.values;
        return this.light.lit(x, y, client);
    }

    private accounts?: AccountStore;
    private worldEvents?: WorldEventBus;
    private lastEvent = 0;

    public attachWorldEvents(accounts: AccountStore, bus: WorldEventBus) {
        this.accounts = accounts;
        this.worldEvents = bus;
    }

    public listenForSupers(accounts: AccountStore) {
        this.accounts = accounts;
        this.lastEvent = accounts.latestSuperEvent();
    }

    public readSuperEvents() {
        try {
            const batch = this.accounts?.readWorldEventsSince(this.lastEvent);
            if (!batch) return;
            this.lastEvent = batch.lastId;
            for (const { event } of batch.events) {
                if (event.type === "super" && event.zone !== this.area.id) {
                    const wire: SuperMobEvent = {
                        event: event.event,
                        kind: event.kind,
                        rarity: event.rarity,
                        zone: event.zone,
                        ...(event.names !== undefined && { names: event.names }),
                    };
                    this.sendSuper(wire);
                }
            }
        } catch (err) { console.warn('Reading Super events failed',err); }
    }

    private sendSuper(event: SuperMobEvent, to?: Client) {
        const packet = new Writer().u8(ClientBound.SuperEvent).stringNT(JSON.stringify(event)).write(true);
        if (to) {
            if (to.camera && to.ws && !to.terminated) to.send(packet);
        } else {
            for (const visitor of this.visits.keys()) {
                if (visitor.camera && visitor.ws && !visitor.terminated) visitor.send(packet);
            }
        }
    }

    private position({kind,rarity,positionData:{x,y}}: Mob): SuperMobEvent {
        return {event:'appeared',kind,rarity,zone:this.area.id,x:Math.round(x),y:Math.round(y)};
    }

    public announce(mob: Mob, event: SuperMobEvent['event'], names?: string[]) {
        if (event === "destroyed") {
            const news: SuperMobEvent = {
                event,
                kind: mob.kind,
                rarity: mob.rarity,
                zone: this.area.id,
                ...(names !== undefined && { names }),
            };
            if (this.worldEvents) {
                this.worldEvents.publishSuperDestroyed(news);
                return;
            }
            this.sendSuper(news);
            try { this.accounts?.recordSuperEvent(news); }
            catch (err) { console.warn('Recording Super event failed',err); }
            return;
        }
        if (this.light && !mob.isBoss) {
            const news: SuperMobEvent = {
                event,
                kind: mob.kind,
                rarity: mob.rarity,
                zone: this.area.id,
                ...(names !== undefined && { names }),
            };
            for (const visitor of this.visits.keys()) {
                if (this.canViewerSeeMob(mob, visitor)) this.sendSuper(news, visitor);
            }
            if (this.worldEvents) this.worldEvents.recordSuperZoneEvent(news);
            else {
                try { this.accounts?.recordSuperEvent(news); }
                catch (err) { console.warn('Recording Super event failed',err); }
            }
            return;
        }
        const news: SuperMobEvent = { ...this.position(mob), event, ...(names !== undefined && { names }) };
        this.sendSuper(news);
        if (this.worldEvents) this.worldEvents.recordSuperZoneEvent(news);
        else {
            try { this.accounts?.recordSuperEvent(news); }
            catch (err) { console.warn('Recording Super event failed',err); }
        }
    }

    private sendMarkers(to?: Client) {
        const list = this.light ? [this.encounter] : [this.encounter, this.population?.current];
        for (const mob of list) {
            if (mob?.rarity === 7) this.sendSuper(this.position(mob),to);
        }
    }

    protected updateBoss() {
        const now = this.clock();
        const { x, y } = this.map.boss, { resetMs, margin } = catalog.arena;
        if (!this.encounter && now >= this.due) {
            const superChance = this.area.id === 'firstforge' ? catalog.arena.firstforgeSuperChance : catalog.arena.superChance;
            const isSuper = this.random() < superChance, { bosses } = this.area;
            // A Super takes the first form but still advances the rotation.
            const kind = bosses[isSuper ? 0 : this.nextBoss];
            this.nextBoss = (this.nextBoss + 1) % bosses.length;
            const { rarity } = catalog.bosses[kind];
            this.encounter = this.spawnMob(kind, rarity === 6 && isSuper ? 7 : rarity, x, y);
            if (this.encounter.rarity === 7) this.announce(this.encounter,'appeared');
            this.vacant = undefined;
        }
        const m = this.encounter;
        if (m) {
            let occupied = m.lastHit >= this.game.tick - 1;
            for (const tank of this.players.values()) {
                const { x, y } = tank.positionData.values;
                occupied ||= m.kind === "champion" ? inCourtOrTrack(this, tank) : this.map.inBossArena(x, y, margin);
            }
            if (occupied) this.vacant = undefined;
            else if (now - (this.vacant ??= now) >= resetMs) { m.resetBoss(); this.vacant = now; }
        }
        if (this.light) {
            for (const client of this.visits.keys()) {
                if (client.terminated || !client.ws) continue;
                const payload = this.barPayload(client);
                if (payload === this.barsSent.get(client)) continue;
                if (client.isBackpressured?.(16384) || client.camera?.congested) continue;
                this.barsSent.set(client, payload);
                client.send(new Writer().u8(ClientBound.ZoneBoss).stringNT(payload).write());
            }
            return;
        }
        const payload = this.barPayload();
        if (payload === this.lastBars && !this.hasDeferredBars) return;
        this.lastBars = payload;
        let packet: Uint8Array | null = null;
        let anyDeferred = false;
        for (const client of this.game.clients) {
            if (client.terminated) continue;
            if (this.barsSent.get(client) === payload) continue;
            if (client.isBackpressured?.(16384) || client.camera?.congested) {
                anyDeferred = true;
                continue;
            }
            this.barsSent.set(client, payload);
            packet ??= new Writer().u8(ClientBound.ZoneBoss).stringNT(payload).write(true);
            client.send(packet);
        }
        this.hasDeferredBars = anyDeferred;
    }

    /** A spawn may fall between a change in health and the next zone broadcast. */
    private barPayload(viewer?: Client) {
        const m = this.encounter;
        const bars: ZoneBar[] = m
            ? [{ kind: m.kind, rarity: m.rarity, phase: m.phase, hp: Math.ceil(Math.max(0, m.healthData.health)), max: Math.round(m.healthData.maxHealth) }]
            : [];
        const other = this.population?.bar;
        const current = this.population?.current;
        if (other && (!this.light || !viewer || !current || this.canViewerSeeMob(current, viewer))) bars.push(other);
        return JSON.stringify(bars);
    }

    /** By account, so that what a tank did before it was destroyed still counts. */
    private dealtTo(mob: Mob) {
        const dealt = new Map<string, number>();
        if (mob.remembers) for (const [tank, {damage}] of mob.hits) {
            const id = (tank as TankBody).cameraEntity.getClient()?.accountId;
            if (id) dealt.set(id, (dealt.get(id) ?? 0) + damage);
        }
        return dealt;
    }

    /** What each player was told last about the claims below. */
    private readonly stakesSent = new WeakMap<Client, string>();
    private hadActiveStakeTargets = false;

    /** Shows what reward() and Loot.rollFor() will go by when the Boss or Super falls. */
    private sendStakes() {
        const hasTargets = Boolean(this.encounter || this.population?.current);
        if (!hasTargets) {
            if (!this.hadActiveStakeTargets) return;
            let anyDeferred = false;
            for (const client of this.visits.keys()) {
                if (this.departing(client)) continue;
                if ((this.stakesSent.get(client) ?? "[]") === "[]") continue;
                if (client.isBackpressured?.(16384) || client.camera?.congested) {
                    anyDeferred = true;
                    continue;
                }
                this.stakesSent.set(client, "[]");
                client.send(new Writer().u8(ClientBound.ZoneStake).stringNT("[]").write());
            }
            this.hadActiveStakeTargets = anyDeferred;
            return;
        }
        this.hadActiveStakeTargets = true;
        let dealt: Map<Mob, Map<string, number>> | null = null;
        const { tick } = this.game;
        for (const client of this.visits.keys()) {
            if (this.departing(client)) continue;
            const tank = this.players.get(client), stakes: ZoneStake[] = [], {cameraX,cameraY} = client.camera!.cameraData.values;
            const other = this.population?.near(tank?.positionData.values ?? {x:cameraX,y:cameraY});
            const visibleOther = other && (!this.light || this.canViewerSeeMob(other, client)) ? other : undefined;
            for (const mob of [this.encounter, visibleOther]) {
                if (!mob) continue;
                let damage = 0, size = 1;
                if (mob.remembers) {
                    dealt ??= new Map();
                    let byAccount = dealt.get(mob);
                    if (!byAccount) {
                        byAccount = this.dealtTo(mob);
                        dealt.set(mob, byAccount);
                    }
                    const peers = this.group(client);
                    if (peers.length <= 1) {
                        damage = byAccount.get(client.accountId) ?? 0;
                    } else {
                        const squad = new Set<string>();
                        for (let i = 0; i < peers.length; ++i) squad.add(peers[i].accountId);
                        for (const id of squad) damage += byAccount.get(id) ?? 0;
                        size = squad.size;
                    }
                } else {
                    const hit = tank && mob.hits.get(tank);
                    if (hit && tick - hit.tick < 1500) damage = hit.damage;
                }
                stakes.push({ kind: mob.kind, dealt: Math.min(1000, Math.floor(1000 * damage / mob.healthData.maxHealth)),
                    need: Math.round(1000 * catalog.boss.damageShare * size), ...(size > 1 && { squad: true as const }) });
            }
            const payload = stakes.length === 0 ? "[]" : JSON.stringify(stakes);
            if (payload === (this.stakesSent.get(client) ?? "[]")) continue;
            if (client.isBackpressured?.(16384) || client.camera?.congested) continue;
            this.stakesSent.set(client, payload);
            client.send(new Writer().u8(ClientBound.ZoneStake).stringNT(payload).write());
        }
    }

    public roll = process.env.NODE_ENV !== "production" && process.env.CORETANK_TEST_DROP === "1" ? () => .75 : Math.random;

    protected onClaim(_tank: TankBody, _mob: Mob, _elite: boolean) {}

    public reward(mob: Mob) {
        if (!mob.countsAsKill()) return;
        const boss = mob === this.encounter;
        if (boss) {
            const { minMs, maxMs } = catalog.arena;
            this.encounter = undefined;
            this.due = this.clock() + minMs + this.random() * (maxMs - minMs);
        }
        const kind = mob.rewardBody.kind;
        const entry = pool(kind, this.area.id);
        if (!entry) return;
        const credited = new Set<string>();
        const claims: {id:string; name:string; damage:number}[] = [];
        const dealt = this.dealtTo(mob);
        for (const client of this.visits.keys()) {
            if (this.departing(client)) continue;
            const tank = this.players.get(client), {accountId} = client;
            if (tank?.inTransit) continue;
            // What a Boss or Super gives to somebody further away goes straight to storage
            const reach = mob.remembers ? 2000 : catalog.loot.near;
            const near = !!tank && Math.hypot(tank.positionData.x - mob.positionData.x, tank.positionData.y - mob.positionData.y) <= reach;
            if (credited.has(accountId)) continue;
            let claimed: boolean;
            if (mob.remembers) {
                const squad = new Set(this.group(client).map(peer => peer.accountId));
                const damage = [...squad].reduce((sum,id) => sum + (dealt.get(id) ?? 0), 0);
                if (!damage) continue;
                const {cameraX,cameraY} = client.camera!.cameraData.values;
                const spot = near ? mob.lootSpot(tank) : tank?.positionData.values ?? {x:cameraX,y:cameraY};
                claimed = this.loot.rollFor(client, mob, entry, [], spot, this.roll, {damage,size:squad.size,near});
            } else {
                if (!near) continue;
                const contributors = this.group(client).map(peer => this.players.get(peer)).filter((p): p is TankBody => !!p && mob.hits.has(p));
                if (!contributors.length) continue;
                claimed = this.loot.rollFor(client, mob, entry, contributors, mob.lootSpot(tank), this.roll);
            }
            credited.add(accountId);
            if (!claimed && (mob.isBoss || mob.rarity === 7)) continue;
            if (claimed && tank) this.onClaim(tank, mob, entry.rule.xpMultiplier === catalog.elite.xpMultiplier);
            if (mob.rarity === 7) {
                const hit = tank && mob.hits.get(tank);
                claims.push({id:accountId,name:tank?.nameData.name ?? client.lastSpawnName,
                    damage:dealt.get(accountId) ?? (hit && this.game.tick-hit.tick < 1500 ? hit.damage : 0)});
            }
            const id = this.visits.get(client)!.unit.id;
            this.xp.set(id, { client, amount: (this.xp.get(id)?.amount ?? 0) + catalog.xp[mob.rarity] * entry.rule.xpMultiplier });
            let batch = this.kills.get(client.accountId);
            if (!batch) this.kills.set(client.accountId, batch = new Map());
            let counts = batch.get(kind);
            if (!counts) batch.set(kind, counts = catalog.hp.map(() => 0));
            ++counts[mob.rarity];
            this.story?.kill(client, mob);
            this.log.count(client,"kills",kind,mob.rarity);
        }
        if (mob.rarity === 7) {
            if (boss) this.announce(mob,'destroyed',claims.sort((a,b) => b.damage-a.damage).slice(0,4).map(c => c.name));
            else this.population?.destroyed(mob,claims);
        }
    }

    private flushRewards() {
        const [first] = this.xp.values();
        if (!first) return;
        try {
            const credited = first.client.accounts!.saveRewards(this.kills, Array.from(this.xp, ([id, { amount }]) => [id, amount] as const),
                this.story?.counts);
            this.story?.counts.clear();
            for (const [id, { client }] of this.xp) this.log.credit(client, credited.get(id) ?? 0);
            this.kills.clear();
            this.xp.clear();
        } catch (err) { console.warn("Saving rewards failed", err); }
    }

    /**
     * Where a visit begins: at the checkpoint used last on this map (#137), unless arriving from the home lobby with a
     * core unit below the checkpoint's level requirement (#195). Rare ground asks for level 10, and every rarity after
     * it for ten more.
     */
    private firstCheckpoint(client: Client): number {
        if (parentZone(this.area.id)) return 0;
        try {
            const cell = client.accounts!.checkpoint(client.accountId, this.area.id);
            const index = cell ? this.map.checkpoints.findIndex(c => `${c.col},${c.row}` === cell) : -1;
            if (index < 0) return 0;
            if (this.inRunArrivals.has(client)) return index;
            const difficulty = this.map.checkpoints[index]?.area?.difficulty;
            const { level = 1 } = client.nextLoadout as { level?: number };
            return difficulty !== undefined && level >= 10 * (difficulty - 1) ? index : 0;
        } catch (err) {
            console.warn("Reading the last checkpoint failed", err);
            return 0;
        }
    }

    protected rememberCheckpoint(client: Client, { col, row }: Cell) {
        if (parentZone(this.area.id)) return;
        try { client.accounts!.rememberCheckpoint(client.accountId, this.area.id, `${col},${row}`); }
        catch (err) { console.warn("Saving the checkpoint failed", err); }
    }

    private openCheckpoints(client: Client) {
        if (parentZone(this.area.id)) return [0];
        try {
            const cells = client.accounts!.waypoints(client.accountId, this.area.id);
            return this.map.checkpoints.flatMap(({ col, row }, i) => !i || cells.includes(`${col},${row}`) ? [i] : []);
        } catch (err) {
            console.warn("Reading activated checkpoints failed", err);
            return [0];
        }
    }

    private readonly worldSent = new WeakMap<Client, string>();

    private updateWorld(client: Client, state: ZoneState) {
        try {
            const world = client.accounts!.worldWaypoints(client.accountId, this.area.id, this.story?.steps(client) ?? {}), key = JSON.stringify(world);
            if (this.worldSent.get(client) !== key) {
                this.worldSent.set(client, key);
                state.world = world;
            }
        } catch (err) { console.warn("Reading world checkpoints failed", err); }
    }

    protected spawnCheckpoint(client: Client): number {
        return this.visits.get(client)?.checkpoint ?? this.firstCheckpoint(client);
    }

    protected portalArrival(from: string): { x: number; y: number; to?: ZoneId } | undefined {
        return this.map.portals.find(p => p.to === from);
    }

    /** arrive() consumes the passage. Keep it across both spawn checks until placement. */
    private readonly arrivals = new WeakMap<Client, NonNullable<ReturnType<AccountStore["arrive"]>>["passage"]>();
    /** Marks arrivals from an ongoing expedition run (border seam, portal, world-map travel, or reconnect) vs lobby starts. */
    private readonly inRunArrivals = new WeakSet<Client>();

    private refuseEntry(client: Client) {
        if (parentZone(this.area.id)) {
            client.ws?.end(INSIDE_ONLY_WS_CLOSE_CODE, INSIDE_ONLY_WS_CLOSE_REASON);
        } else {
            client.ws?.end(FIRSTFORGE_LOCKED_WS_CLOSE_CODE, SERVER_NOTIFICATION_IDS.FIRSTFORGE_LOCKED);
        }
        return null;
    }

    public override resolveSpawnLoadout(client: Client, id: string) {
        if (this.visits.has(client)) return super.resolveSpawnLoadout(client, id);
        if (!this.arrivals.has(client)) {
            try {
                const result = client.accounts!.arrive(client.accountId, this.area.id, id);
                if (!result) return this.refuseEntry(client);
                if (result.build) {
                    this.arrivals.set(client, result.passage);
                    if (result.passage || result.homecomingMs) this.inRunArrivals.add(client);
                    else this.inRunArrivals.delete(client);
                    if (result.homecomingMs) (this.beacons ??= new Beacons(this)).resume(client, result.homecomingMs);
                }
                return result;
            } catch {
                console.warn("Reading the passage failed");
                if (!zoneOpen(this.area.id) || parentZone(this.area.id)) return this.refuseEntry(client);
                this.arrivals.set(client, undefined);
            }
        }
        if (!zoneOpen(this.area.id) && !client.accounts!.canEnter(client.accountId, this.area.id)) return this.refuseEntry(client);
        const passage = this.arrivals.get(client);
        return client.accounts!.resolveLoadout(client.accountId, id, passage?.from ? passage.mounted : undefined);
    }

    public override spawnPlayer(tank: TankBody, client: Client) {
        if (this.beacons?.place(client, tank)) return;
        const passage = this.arrivals.get(client);
        this.arrivals.delete(client);
        const { ownedId, unitId } = client.nextLoadout as { ownedId?: string; unitId?: string };
        const from = passage && (!passage.mounted || passage.mounted.loadout === ownedId) ? passage.from : undefined;
        const crossing = passage?.seam;
        const seam = from && crossing ? this.seams.find(s => s.to === from && s.seam.id === crossing.id) : undefined;
        const checkpoint = from && passage?.checkpoint !== undefined ? this.map.checkpoints[passage.checkpoint] : undefined;
        const portal = from && !checkpoint && !seam && this.portalArrival(from);
        const {x,y} = seam && crossing ? behindSeam(seam, crossing.offset) : checkpoint || portal || this.map.checkpoints[this.spawnCheckpoint(client)];
        tank.positionData.x = x;
        tank.positionData.y = y;
        if (portal && portal.to) this.crossings.set(client, { to: portal.to, since: -Infinity });
        if (!passage) return;
        if (seam && crossing) {
            const { vx, vy, angle } = crossing;
            tank.velocity.set({ x: vx, y: vy });
            tank.positionData.angle = angle;
            if (!client.passageInput) tank.inputs.mouse.set({ x: x + Math.cos(angle) * 300, y: y + Math.sin(angle) * 300 });
        }
        if (seam || checkpoint || portal) this.protectedUntil.set(client, this.game.tick + SERVER_TPS);
        if (passage.combatMs && passage.combatMs > passage.away) {
            tank.lastCombatTick = this.game.tick - Math.floor((TRAVEL.restMs - passage.combatMs + passage.away) * SERVER_TPS / 1000);
        }
        tank.healthData.health = tank.healthData.values.maxHealth * Math.max(.01, Math.min(1, passage.health));
        tank.abilityController.resume(passage.ability, passage.away, this.game.tick);
        if ((seam || checkpoint || portal) && passage.dash && passage.mounted?.unit === unitId) {
            tank.dash?.resume(passage.dash, passage.away, this.game.tick);
        }
    }

    private readonly protectedUntil = new WeakMap<Client, number>();
    private readonly crossings = new Map<Client, { to: ZoneId; since: number; gone?: {
        ticket: string; deadline: number; back?: { x: number; y: number };
    } }>();

    public override commitPassage(client: Client, ticket: string) {
        const gone = this.crossings.get(client)?.gone;
        if (gone && gone.ticket === ticket && this.clock() < gone.deadline) client.ws?.end(PASSAGE.closeCode, "crossed");
    }

    private nearPyramidShuffle(): boolean {
        const mod = ((this.clock() % HOUR_MS) + HOUR_MS) % HOUR_MS;
        return mod < PYRAMID_DOOR_SHIFT_WINDOW_MS || mod >= HOUR_MS - 5000;
    }

    private cancel(client: Client, tank?: TankBody) {
        const crossing = this.crossings.get(client)!, gone = crossing.gone!;
        try { client.accounts!.cancelPassage(client.accountId, gone.ticket); }
        catch (err) { console.warn("Cancelling a passage failed", err); }
        this.crossings.delete(client);
        if (tank) {
            tank.inTransit = false;
            tank.isPhysical = true;
            if (gone.back) tank.blinkTo(gone.back.x, gone.back.y);
            else if (this.map.portals.some(p => p.to === crossing.to)) this.crossings.set(client, { to: crossing.to, since: -Infinity });
        }
        this.protectedUntil.set(client, this.game.tick + SERVER_TPS);
        this.beacons?.changed(client);
        if (!client.terminated) {
            client.send(new Writer().u8(ClientBound.Portal).stringNT("").stringNT(gone.ticket).write());
            if (crossing.to === "pyramid" && this.nearPyramidShuffle()) {
                client.notify(JSON.stringify({ minutes: 0 }), 0xff9944, 4000, SERVER_NOTIFICATION_IDS.MAZE_SHIFT);
            }
        }
    }

    private depart(client: Client, tank: TankBody, to: ZoneId, side?: SeamSide, checkpoint?: number) {
        if (!zoneOpen(to, this.story?.steps(client))) return this.lockedNotice(client);
        const { x, y, angle } = tank.positionData.values, since = this.game.tick;
        const seam = side && { id: side.seam.id, offset: (side.seam.axis === "h" ? x : y) - side.from,
            vx: tank.velocity.x, vy: tank.velocity.y, angle };
        const ticket = `${client.login}:${since}`;
        this.flushRewards();
        client.accounts?.flushWeaponKills(client.accountId);
        const saved = this.leave(client, tank, to, { ticket, seam, checkpoint });
        this.crossings.set(client, { to, since, gone: { ticket, deadline: saved ? this.clock() + PASSAGE.timeoutMs : 0,
            back: side && seam ? behindSeam(side, seam.offset) : undefined } });
        tank.inTransit = true;
        tank.clearWeaponGround();
        this.resetDps(client);
        this.closeTrainingMeter(client, true);
        tank.isPhysical = false;
        tank.inputs.movement.set({ x: 0, y: 0 });
        tank.inputs.flags = 0;
        tank.inputs.resetAbilityEdges();
        this.beacons?.changed(client);
        if (saved) client.send(new Writer().u8(ClientBound.Portal).stringNT(to).stringNT(ticket).stringNT(seam?.id ?? "").write());
    }

    private lockedNotice(client: Client) {
        client.notify("{}", 0xffcc66, 3500, SERVER_NOTIFICATION_IDS.FIRSTFORGE_LOCKED);
    }

    private readonly warnedAt = new WeakMap<TankBody, number>();

    /** Clamp after movement and blinks, then remove any remaining outward impulse before departure. */
    private holdAtBorder(client: Client, tank: TankBody, tick: number) {
        for (const side of this.gatedSeams) {
            const gap = seamGap(side, tank.positionData.x, tank.positionData.y);
            if (gap > CROSSING.leave || zoneOpen(side.to, this.story?.steps(client))) continue;
            const axis = side.seam.axis === "h" ? "y" : "x";
            tank.positionData[axis] = side.line - side.beyond * CROSSING.leave;
            if (tank.velocity[axis] * side.beyond > 0) tank.velocity[axis] = 0;
            if (tick - (this.warnedAt.get(tank) ?? -Infinity) >= 5 * SERVER_TPS) {
                this.warnedAt.set(tank, tick);
                this.lockedNotice(client);
            }
            return true;
        }
        this.warnedAt.delete(tank);
        return false;
    }

    private cross(client: Client, tank: TankBody, tick: number) {
        const { x, y } = tank.positionData.values, crossing = this.crossings.get(client);
        if (this.shifting || crossing?.gone || !this.activeTank(client)) return;
        if (this.gatedSeams.length && this.holdAtBorder(client, tank, tick)) return;
        if (tick >= (this.protectedUntil.get(client) ?? 0)) for (const side of this.seams) {
            const gap = seamGap(side, x, y);
            if (gap >= 0 && gap <= CROSSING.leave) return this.depart(client, tank, side.to, side);
        }
        const portal = this.map.portals.find(p => (x - p.x) ** 2 + (y - p.y) ** 2 <= PORTAL.radius ** 2);
        if (!portal) this.crossings.delete(client);
        else if (crossing?.to !== portal.to) this.crossings.set(client, { to: portal.to, since: tick });
        else if (tick === crossing.since + PORTAL.holdMs / 40) this.depart(client, tank, portal.to);
    }

    /** Remembers how the tank is, for `zone` if it goes there through a portal, else for whoever comes back soon. */
    private leave(client: Client, tank: TankBody, zone?: string, route?: Pick<Passage, "ticket" | "seam" | "checkpoint">) {
        const { health, maxHealth } = tank.healthData.values;
        const passage: Passage = { ...route, health: health / maxHealth, ability: tank.abilityController.rest(this.game.tick) };
        if (this.busy(tank)) passage.combatMs = TRAVEL.restMs - (this.game.tick - tank.lastCombatTick) * 1000 / SERVER_TPS;
        this.beacons?.save(client, passage);
        if (zone) {
            const { loadout, unit } = this.visits.get(client)!;
            const { weapons, talents } = tank.loadout!;
            passage.from = this.area.id;
            if (tank.dash) passage.dash = tank.dash.rest(this.game.tick);
            passage.mounted = { loadout, unit: unit.id, weapons, talents };
        }
        try { client.accounts!.leave(client.accountId, zone ?? this.area.id, passage); }
        catch (err) {
            console.warn("Saving the passage failed", err);
            return false;
        }
        return true;
    }

    public override onPlayerDisconnectedAlive(client: Client, tank: TankBody, _countedAsDeath = false) {
        if (this.players.get(client) === tank && !this.departing(client) && !this.shifting) this.leave(client, tank);
    }

    /** Index of the checkpoint beside the tank, or -1. */
    private checkpointAt(tank: TankBody) {
        const { x, y } = tank.positionData.values;
        const index = this.map.checkpoints.findIndex(c => (x - c.x) ** 2 + (y - c.y) ** 2 <= checkpointRadius ** 2);
        return this.beacons?.checkpoint(tank, index) ?? index;
    }

    private reach(client: Client, state: ZoneState, checkpoint: number, remember = false) {
        let changed = state.atCheckpoint !== (checkpoint >= 0);
        state.atCheckpoint = checkpoint >= 0;
        if (checkpoint < 0) return changed;
        const cell = this.map.checkpoints[checkpoint];
        if (state.open && !state.open.includes(checkpoint)) {
            state.open.push(checkpoint);
            changed = true;
            let first = true;
            try { first = client.accounts!.openWaypoint(client.accountId, this.area.id, `${cell.col},${cell.row}`); }
            catch (err) { console.warn("Activating the checkpoint failed", err); }
            if (first) client.notify(JSON.stringify({ checkpoint }), 0x00a86b, 3000, SERVER_NOTIFICATION_IDS.CHECKPOINT_OPENED);
        }
        if (!remember && state.checkpoint === checkpoint) return changed;
        state.checkpoint = checkpoint;
        this.rememberCheckpoint(client, cell);
        return true;
    }

    private busy(tank: TankBody) {
        return (this.game.tick - tank.lastCombatTick) * 1000 < TRAVEL.restMs * SERVER_TPS;
    }

    public override travel(client: Client, checkpoint: number, zone?: number) {
        const state = this.visits.get(client);
        if (!state?.open || !Number.isInteger(checkpoint)) return;
        if (zone !== undefined) {
            const to = catalog.enabled[zone], tank = this.activeTank(client);
            if (!to || to === this.area.id || parentZone(to) || !tank || this.busy(tank) || this.game.tick < (this.protectedUntil.get(client) ?? 0)) return;
            if (!zoneOpen(to, this.story?.steps(client))) return this.lockedNotice(client);
            try { if (!client.accounts!.activeCheckpoint(client.accountId, to, checkpoint)) return; }
            catch (err) { console.warn("Checking destination failed", err); return; }
            return this.depart(client, tank, to, undefined, checkpoint);
        }
        if (!this.map.checkpoints[checkpoint] || !state.open.includes(checkpoint)) return;
        const tank = this.players.get(client);
        if (!tank) {
            this.beacons?.cancel(client, state);
            state.checkpoint = checkpoint;
            this.publish(client);
            this.respawnAtCheckpoint(client);
            return;
        }
        if (!tank.hash || tank.deletionAnimation || tank.healthData.health <= .0001 || this.crossings.get(client)?.gone ||
            this.busy(tank) || this.checkpointAt(tank) === checkpoint) return;
        const { x, y } = this.map.checkpoints[checkpoint];
        this.crossings.delete(client);
        this.pushes.delete(tank);
        tank.travelTo(x, y);
        this.reach(client, state, checkpoint, true);
        this.publish(client);
    }

    /**
     * Talents are stored per loadout. Away from a checkpoint, manual removals on the same loadout wait for the
     * next checkpoint, while switching to another saved loadout on the same core automatically applies its talents.
     */
    private usableTalents(state: ZoneState, talents: string[], loadout: CompactLoadout, level: number, allowSwitch = false) {
        const { atCheckpoint, unit } = state;
        const next = allowSwitch || atCheckpoint || unit.talents.every(id => talents.includes(id)) ? talents : unit.talents;
        // The zone runs separately from the account service. Recheck against the weapons actually on this tank.
        const used = loadoutFP(loadout.weapons);
        const funcs = loadout.weapons.filter(w => isFunctionPiece(w.kind)).length;
        const maxAim = maxAimDeviationDeg(next);
        const aimOk = loadout.weapons.every(w => w.mount === undefined || w.aim === undefined || angularDistanceDeg(w.mount, w.aim) <= maxAim);
        return used <= firePoints(CORE_BY_ID[unit.core], level, next, used, unit.temper ?? 0).fpLimit && funcs <= functionPlaces(level, next) && aimOk ? next : null;
    }

    public override onPlayerTankSpawned(client: Client, tank: TankBody) {
        const { ownedId, unitId } = client.nextLoadout as unknown as { ownedId: string; unitId: string };
        const account = client.accounts!.authenticatedSnapshot(client.accountId);
        const unit = account.cores.find(u => u.id === unitId)!;
        try { this.log.spawn(client,unit); }
        catch (err) { console.warn("Visit log start failed",err); }
        const previous = this.visits.get(client), respawn = previous && !this.players.has(client);
        this.players.set(client, tank);
        this.updateSquad(client);
        this.onBeaconChanged(tank);
        const initialBars = this.barPayload(client);
        this.barsSent.set(client, initialBars);
        client.send(new Writer().u8(ClientBound.ZoneBoss).stringNT(initialBars).write());
        this.sendMarkers(client);
        const here = this.checkpointAt(tank);
        const state: ZoneState = { unit: { ...unit, talents: tank.loadout!.talents }, loadout: ownedId,
            checkpoint: previous?.checkpoint ?? (here >= 0 ? here : this.spawnCheckpoint(client)), atCheckpoint: here >= 0, respawn: 0 };
        this.inRunArrivals.delete(client);
        if (!previous) this.story?.enter(client, this.kills.get(client.accountId));
        if (this.area.id !== "colosseum") {
            state.open = previous?.open ?? this.openCheckpoints(client);
            if (!previous) this.updateWorld(client, state);
            this.reach(client, state, here, respawn || !previous && this.protectedUntil.has(client));
        }
        this.visits.set(client, state);
        this.story?.setUnitAvailable(client, !!unit);
        this.publish(client);
        if (!previous) this.story?.tick(client, state, this.activeTank(client), this.game.tick);
    }

    protected publish(client: Client) {
        const state = this.visits.get(client)!, tank = this.players.get(client);
        if (state.open && tank && this.busy(tank)) state.busy = true;
        else delete state.busy;
        state.respawn = Math.max(0, (this.respawning.get(client)?.until ?? 0) - this.game.tick) * 40;
        client.send(new Writer().u8(ClientBound.ZoneState).stringNT(JSON.stringify(state)).write());
        delete state.world;
    }

    /** Read-only inspection helper for tests (never creates a meter object). */
    public getTrainingMeterForCamera(camera: CameraEntity): DamageMeter | null {
        return this.trainingMeters.get(camera)?.meter ?? null;
    }

    private consumeTrainingMeterQuota(client: Client): boolean {
        let times = this.trainingMeterCmdTimes.get(client);
        const now = this.clock();
        const cutoff = now - 1000;
        if (!times) {
            times = [now];
            this.trainingMeterCmdTimes.set(client, times);
            return true;
        }
        while (times.length > 0 && times[0] <= cutoff) times.shift();
        if (times.length >= TRAINING_METER_CMD_RATE_LIMIT_PER_SEC) return false;
        times.push(now);
        return true;
    }

    private sendTrainingMeter(client: Client, session: TrainingMeterSession, tick: number): void {
        if (client.terminated || !client.ws) return;
        const elapsedTick = session.hasHit ? (session.frozen ? session.lastHitTick : tick) : session.meter.startTick;
        const snap = session.meter.buildSnapshot(tick, {
            elapsedTick,
            targetRarity: session.boundDummy ? session.boundDummy.rarity : -1,
            frozen: session.frozen || !session.hasHit,
        });
        client.send(encodeDamageMeterPacket(snap));
        session.lastSentTick = tick;
        session.meter.dirty = false;
    }

    private closeTrainingMeter(client: Client, sendOff: boolean, keepDismissed = false): void {
        const camera = client.camera;
        if (!camera) return;
        if (!keepDismissed) this.trainingMeterDismissed.delete(camera);
        if (!this.trainingMeters.delete(camera)) return;
        if (sendOff && !client.terminated && client.ws) {
            client.send(encodeDamageMeterPacket({
                active: false,
                elapsedMs: 0,
                rows: [],
                targetRarity: -1,
                frozen: false,
                showHitRate: false,
            }));
        }
    }

    private zeroTrainingMeter(client: Client, loadout: CompactLoadout | null): void {
        const camera = client.camera;
        if (!camera) return;
        const session = this.trainingMeters.get(camera);
        if (!session) return;
        const tick = this.game.tick;
        session.boundDummy = null;
        session.hasHit = false;
        session.frozen = true;
        session.lastHitTick = tick;
        session.outOfSightSince = -1;
        session.meter.start(loadout, tick);
        this.sendTrainingMeter(client, session, tick);
    }

    public override handleTrainingMeterCommand(client: Client, action: "reset" | "close"): void {
        if (this.training.length === 0) return;
        if (!this.consumeTrainingMeterQuota(client)) return;
        const camera = client.camera;
        if (!camera) return;
        if (action === "close") {
            this.trainingMeterDismissed.add(camera);
            this.closeTrainingMeter(client, true, true);
            return;
        }
        // "reset": immediately clear counters if an active training meter session exists
        if (!this.trainingMeters.has(camera)) return;
        this.resetDps(client);
        const tank = this.activeTank(client) ?? (TankBody.isTank(camera.cameraData.values.player) ? camera.cameraData.values.player : null);
        this.zeroTrainingMeter(client, tank?.loadout ?? client.nextLoadout ?? null);
    }

    public override onCombatDamageSettled(event: CombatDamageSettledEvent): void {
        if (this.training.length === 0 || !event.victim.isDummy()) return;
        const dummy = event.victim as TargetDummy;
        if (!this.training.includes(dummy)) return;
        const camera = event.sourceActor?.ownerCamera ?? null;
        const tank = event.sourceActor?.ownerTank ?? null;
        if (!camera?.hash || !tank?.hash || camera.cameraData.values.player !== tank) return;
        if (tank.inTransit || tank.deletionAnimation || tank.healthData.values.health <= 0.0001) return;
        if (this.trainingMeterDismissed.has(camera)) return;

        const tick = this.game.tick;
        let session = this.trainingMeters.get(camera);
        if (!session) {
            const meter = new DamageMeter(false);
            meter.start(tank.loadout, tick);
            session = {
                meter,
                boundDummy: dummy,
                hasHit: true,
                lastHitTick: tick,
                frozen: false,
                outOfSightSince: -1,
                lastSentTick: tick - TRAINING_METER_UPDATE_INTERVAL_TICKS,
            };
            this.trainingMeters.set(camera, session);
        } else if (!session.hasHit || tick - session.lastHitTick >= TRAINING_METER_RESTART_TICKS) {
            session.boundDummy = dummy;
            session.hasHit = true;
            session.lastHitTick = tick;
            session.frozen = false;
            session.outOfSightSince = -1;
            session.meter.start(tank.loadout, tick);
        } else {
            if (session.boundDummy !== dummy) return;
            session.lastHitTick = tick;
            session.frozen = false;
        }

        session.meter.recordDamage({
            amount: event.amount,
            isWeapon: event.isWeapon,
            isSkill: event.isSkill,
            isPoison: event.isPoison,
            isReaction: event.isReaction,
            reactionKind: event.reactionKind,
            reactionSplits: event.reactionSplits,
            weaponIndex: event.weaponIndex,
            meterShotId: 0,
            skillSlot: event.skillSlot,
        });
    }

    private tickTrainingMeters(tick: number): void {
        if (this.trainingMeters.size > 0) {
            for (const [camera, session] of this.trainingMeters) {
                const client = camera.getClient();
                if (!camera.hash || !client || client.terminated) {
                    this.trainingMeters.delete(camera);
                    continue;
                }
                const sees = (d: TargetDummy) => d.hash !== 0 && client.camera !== null && client.camera.sees(d);
                const visible = session.boundDummy !== null ? sees(session.boundDummy) : this.training.some(sees);
                if (visible) {
                    session.outOfSightSince = -1;
                } else {
                    if (session.outOfSightSince < 0) {
                        session.outOfSightSince = tick;
                    } else if (tick - session.outOfSightSince >= TRAINING_METER_OUT_OF_SIGHT_TICKS) {
                        this.closeTrainingMeter(client, true);
                        continue;
                    }
                }
                if (session.hasHit && !session.frozen && tick - session.lastHitTick >= TRAINING_METER_FREEZE_TICKS) {
                    session.frozen = true;
                    session.meter.dirty = true;
                }
                if (
                    tick - session.lastSentTick >= TRAINING_METER_UPDATE_INTERVAL_TICKS &&
                    (session.meter.dirty || (session.hasHit && !session.frozen)) &&
                    !client.isBackpressured?.(16384) && !client.camera?.congested
                ) {
                    this.sendTrainingMeter(client, session, tick);
                }
            }
        }
        if (this.trainingMeterDismissed.size > 0) {
            for (const camera of this.trainingMeterDismissed) {
                const client = camera.getClient();
                if (!camera.hash || !client || client.terminated) {
                    this.trainingMeterDismissed.delete(camera);
                    continue;
                }
                if (!this.training.some((d) => d.hash !== 0 && client.camera?.sees(d))) {
                    this.trainingMeterDismissed.delete(camera);
                }
            }
        }
    }

    /** Movement, blinks and damage over time can all happen after the arena tick. */
    public override afterCamerasTick() {
        if (this.training.length) {
            for (const client of this.game.clients) TargetDummy.sendDamage(client, this.training, this.game.tick);
            this.tickTrainingMeters(this.game.tick);
        }
        for (const [client, tank] of this.players) {
            if (tank.inTransit) continue;
            const state = this.visits.get(client)!;
            if (this.reach(client, state, this.checkpointAt(tank)) || this.busy(tank) !== !!state.busy) this.publish(client);
            this.cross(client, tank, this.game.tick);
        }
    }

    private resetDps(client: Client) {
        if (client.camera) for (const dummy of this.training) dummy.resetDps(client.camera);
    }

    public override onClientDisconnected(client: Client) {
        this.resetDps(client);
        this.closeTrainingMeter(client, false);
        const transferring = this.departing(client);
        this.spiralDepartures.delete(client);
        this.spiral?.onClientDisconnected(client);
        if (!transferring && !this.shifting && this.visits.has(client) && !this.players.has(client)) {
            if (parentZone(this.area.id)) {
                try { client.accounts!.leave(client.accountId, this.area.id, { homecomingMs: 0 }); }
                catch (err) { console.warn("Saving inside return failed", err); }
            }
            this.beacons?.leaveDead(client, this.area.id);
        }
        this.dropMember(client);
        this.flushRewards();
        this.players.delete(client);
        this.beacons?.changed(client);
        this.crossings.delete(client);
        if (this.shifting) this.loot.detachClient(client, this.accounts);
        else this.loot.clear(client);
        try { this.log.close(client,this.game,this.area.id); }
        catch (err) { console.warn("Visit log close failed",err); }
        this.invitations?.drop(client);
        if (this.visits.delete(client) && ![...this.visits.keys()].some(c => c.accountId === client.accountId)) {
            try {
                const { squads } = client.accounts!;
                if (transferring) squads.transferring(client.accountId, this.area.id);
                else squads.goHome(client.accountId, this.area.id);
            } catch (err) { console.warn("Leaving the zone failed for the squad", err); }
        }
        this.respawning.delete(client);
    }
    public override onPlayerTankDied(client: Client) {
        this.resetDps(client);
        this.closeTrainingMeter(client, true);
        this.players.delete(client);
        this.beacons?.changed(client);
        this.crossings.delete(client);
        if (this.shifting) this.loot.detachClient(client, this.accounts);
        else this.loot.clear(client);
        this.spiral?.onPlayerDied(client);
        const state = this.visits.get(client)!;
        if (!this.shifting) {
            const auto = (state.open?.length ?? 0) <= 1 && !this.beacons?.hasMate(client);
            this.respawning.set(client, { until: this.game.tick + 3 * SERVER_TPS, requested: false, auto, checkpoint: state.checkpoint });
        }
        this.publish(client);
    }
    public override canClientSpawnNow(client: Client) { return !this.shifting && !this.respawning.has(client); }
    public override canClientDismissDeathScreen(client: Client) {
        const wait = this.respawning.get(client);
        return !wait || !!this.visits.get(client)?.open && this.game.tick >= wait.until;
    }

    public override respawnAtCheckpoint(client: Client) {
        const state = this.visits.get(client);
        if (!state?.open) return false;
        if (state.mate !== undefined) {
            this.beacons?.cancel(client, state);
            this.publish(client);
        }
        const wait = this.respawning.get(client);
        if (wait) wait.requested = true;
        else if (!this.players.has(client)) client.queueSavedRespawn();
        return true;
    }

    public override respawnAtMate(client: Client, id: number) {
        const state = this.visits.get(client), wait = this.respawning.get(client);
        if (!state?.open || this.players.has(client) || client.inputs.isPossessing) return;
        if (!wait && (!client.isPlaying || client.camera?.cameraData.player?.hash)) return;
        if (!this.beacons?.choose(client, state, id)) return;
        this.game.clientsAwaitingSpawn.delete(client);
        if (wait) state.checkpoint = wait.checkpoint;
        else this.respawning.set(client, { until: this.game.tick, requested: false, auto: false, checkpoint: state.checkpoint });
        this.publish(client);
    }

    public override tryLiveLoadout(client: Client, loadout: CompactLoadout & { unitId?: string; ownedId?: string; level?: number }) {
        const tank = this.players.get(client);
        if (!tank || tank.deletionAnimation) return false;
        if (!loadout.unitId || !loadout.ownedId || !loadout.level) return true;
        const state = this.visits.get(client)!;
        const sameUnit = loadout.unitId === state.unit.id;
        state.atCheckpoint = this.checkpointAt(tank) >= 0;
        if (!sameUnit && !state.atCheckpoint) return true;
        if (sameUnit) {
            const isLoadoutSwitch = loadout.ownedId !== state.loadout;
            const talents = this.usableTalents(state, loadout.talents, loadout, loadout.level, isLoadoutSwitch);
            if (!talents) return true;
            loadout.talents = talents;
        }
        const build = this.game.registerBuild(loadout.core, loadout.weapons);
        tank.expeditionSwap(loadout, build.buildId, loadout.level, sameUnit);
        this.resetDps(client);
        this.zeroTrainingMeter(client, loadout);
        client.nextLoadout = loadout;
        this.onPlayerTankSpawned(client, tank);
        return true;
    }

    public setStorySteps(client: Client, chapter: ChapterId, steps: number) {
        if (!this.story || !this.visits.has(client) || this.departing(client) || !this.story.adjust(client, chapter, steps)) return false;
        this.refreshGear(client);
        return true;
    }

    public override refreshGear(client: Client) {
        const tank = this.players.get(client);
        if (!tank) return;
        try { this.refresh(client, tank, this.visits.get(client)!); }
        catch (err) { console.warn("Zone refresh failed", err); }
    }

    private refresh(client: Client, tank: TankBody, state: ZoneState) {
        const account = client.accounts!.authenticatedSnapshot(client.accountId, state.loadout);
        this.updateSquad(client);
        const unit = account.cores.find(u => u.id === state.unit.id);
        this.story?.setUnitAvailable(client, !!unit);
        const mounted = tank.loadout!;
        const weapons = ownedWeapons(account, mounted.weapons);
        if (weapons.length < mounted.weapons.length) {
            const build = this.game.registerBuild(mounted.core, weapons);
            tank.expeditionSwap({ ...mounted, weapons }, build.buildId, state.unit.level, true);
            this.resetDps(client);
            this.zeroTrainingMeter(client, tank.loadout);
        }
        if (unit) {
            const saved = account.loadout;
            const talents = saved?.unit === unit.id && Array.isArray(saved.talents) ? saved.talents : unit.talents;
            unit.talents = this.usableTalents(state, talents, tank.loadout!, unit.level) ?? state.unit.talents;
        }
        if (state.open) this.updateWorld(client, state);
        if (!unit || JSON.stringify(unit) === JSON.stringify(state.unit)) {
            if (state.world) this.publish(client);
            return;
        }
        if (state.unit.level !== unit.level) {
            tank.cameraEntity.setLevel(unit.level);
            for (const peer of this.group(client)) if (peer !== client) {
                this.sendSquad(peer, [{type:"levelUp",name:tank.nameData.name,level:unit.level}]);
            }
        }
        if (this.training.length && (unit.level !== state.unit.level || JSON.stringify(unit.talents) !== JSON.stringify(state.unit.talents))) {
            this.resetDps(client);
            this.zeroTrainingMeter(client, tank.loadout);
        }
        if ((unit.temper ?? 0) !== (state.unit.temper ?? 0)) {
            tank.setCoreTemper(unit.temper ?? 0);
        }
        tank.setTalents(unit.talents);
        state.unit = unit;
        this.publish(client);
    }

    private departDead(client: Client, to: ZoneId) {
        const state = this.visits.get(client);
        if (!state || client.terminated) return;
        this.respawning.delete(client);
        this.game.clientsAwaitingSpawn.delete(client);
        this.beacons?.cancel(client, state);
        const since = this.game.tick;
        const ticket = `${client.login}:${since}`;
        this.flushRewards();
        client.accounts?.flushWeaponKills(client.accountId);
        const mounted = client.nextLoadout
            ? { loadout: state.loadout, unit: state.unit.id, weapons: client.nextLoadout.weapons, talents: state.unit.talents }
            : undefined;
        const passage: Passage = {
            ticket,
            from: this.area.id,
            health: 1,
            ability: { core: null, ms: 0, charges: 0 },
            ...(mounted && { mounted }),
        };
        this.beacons?.save(client, passage);
        let saved = false;
        try {
            client.accounts!.leave(client.accountId, to, passage);
            saved = true;
        } catch (err) {
            console.warn("Saving dead evacuation passage failed", err);
        }
        this.crossings.set(client, { to, since, gone: { ticket, deadline: saved ? this.clock() + PASSAGE.timeoutMs : 0 } });
        if (saved) client.send(new Writer().u8(ClientBound.Portal).stringNT(to).stringNT(ticket).stringNT("").write());
    }

    private beginMazeShift(now: number) {
        this.shifting = true;
        this.warned5 = true;
        this.warned1 = true;
        this.shiftDeadline = now + PYRAMID_SHUFFLE.evacuateTimeoutMs;
        this.shiftLootGraceDeadline = 0;
        this.arenaData.flags |= ArenaFlags.noJoining;
        this.game.broadcastMessage(JSON.stringify({ minutes: 0 }), 0xff6644, 8000, SERVER_NOTIFICATION_IDS.MAZE_SHIFT);
        // Settle all uncollected ground loot and pending kill/XP rewards before evacuating anyone.
        this.loot.bankAll(this.accounts);
        this.lastShiftLootRetryAt = now;
        this.flushRewards();
        this.respawning.clear();
        for (const client of [...this.game.clientsAwaitingSpawn.keys()]) {
            if (this.visits.has(client)) this.game.clientsAwaitingSpawn.delete(client);
        }
        for (const client of [...this.game.clients]) {
            if (client.terminated || this.visits.has(client)) continue;
            const ws = client.ws;
            client.ws = null;
            try { ws?.end(PYRAMID_SHUFFLE.closeCode, SERVER_NOTIFICATION_IDS.MAZE_SHIFT); } catch {}
            client.terminate();
        }
    }

    private closeRemainingClientsForShift() {
        for (const client of [...this.game.clients]) {
            if (client.terminated) continue;
            const crossing = this.crossings.get(client);
            if (crossing?.gone) {
                try { client.accounts?.cancelPassage(client.accountId, crossing.gone.ticket); } catch {}
            }
            this.crossings.delete(client);
            const ws = client.ws;
            client.ws = null;
            try { ws?.end(PYRAMID_SHUFFLE.closeCode, SERVER_NOTIFICATION_IDS.MAZE_SHIFT); } catch {}
            client.terminate();
        }
    }

    private stepMazeShift(now: number) {
        if (!this.shifting || this.shiftDone) return;
        for (const client of [...this.visits.keys()]) {
            if (client.terminated || this.departing(client)) continue;
            const tank = this.players.get(client);
            if (tank && tank.hash && !tank.deletionAnimation) {
                // Let a tank spawned on this exact tick deliver its arrival Update+DashState before Portal.
                const spawnTick = client.camera?.cameraData.values.spawnTick ?? -1;
                if (spawnTick === this.game.tick) continue;
                this.loot.bankClient(client, this.accounts);
                this.depart(client, tank, "wastes");
            } else {
                this.departDead(client, "wastes");
            }
        }
        if (this.loot.hasPending() && now - this.lastShiftLootRetryAt >= SHIFT_LOOT_RETRY_MS) {
            this.loot.bankAll(this.accounts);
            this.lastShiftLootRetryAt = now;
        }
        const hasWaiting = [...this.game.clients].some(c => !c.terminated);
        if (!hasWaiting || now >= this.shiftDeadline) {
            this.finalizeMazeShift(now);
        }
    }

    private finalizeMazeShift(now: number) {
        if (this.shiftDone) return;
        if (now >= this.shiftDeadline) this.closeRemainingClientsForShift();
        if (this.loot.hasPending()) {
            if (this.shiftLootGraceDeadline === 0) {
                this.loot.bankAll(this.accounts);
                this.lastShiftLootRetryAt = now;
                if (this.loot.hasPending()) {
                    // Reject new joins (`this.shifting` + `ArenaFlags.noJoining`) while retrying failed writes for a bounded window.
                    this.shiftLootGraceDeadline = now + SHIFT_LOOT_GRACE_MS;
                    return;
                }
            } else if (now < this.shiftLootGraceDeadline) {
                return;
            } else {
                if (now > this.lastShiftLootRetryAt) {
                    this.loot.bankAll(this.accounts);
                    this.lastShiftLootRetryAt = now;
                }
                if (this.loot.hasPending()) {
                    console.error("[pyramid] Maze shift loot banking failed after retry grace window; exiting with unbanked drops");
                }
            }
        }
        this.shiftDone = true;
        this.flushRewards();
        if (this.encounter?.rarity === 7) this.announce(this.encounter, "left");
        if (this.population?.current?.rarity === 7) this.announce(this.population.current, "left");
        this.encounter = undefined;
        this.vacant = undefined;
        for (const mob of [...this.mobs]) {
            if (mob.hash) mob.destroy(false);
        }
        for (const item of [...this.ground]) {
            if (item.hash) item.destroy(false);
        }
        this.closeRemainingClientsForShift();
        this.onMazeShiftExit?.(this.layoutSeed + 1);
    }

    public checkMazeShift(): void {
        if (this.area.id !== "pyramid" || this.shiftDone || !Number.isFinite(this.nextShuffleAt)) return;
        const now = this.clock();
        if (!this.shifting) {
            if (!this.warned5 && now >= this.nextShuffleAt - SHIFT_WARN_5_MS && now < this.nextShuffleAt) {
                this.warned5 = true;
                this.game.broadcastMessage(JSON.stringify({ minutes: 5 }), 0xffcc66, 8000, SERVER_NOTIFICATION_IDS.MAZE_SHIFT);
            }
            if (!this.warned1 && now >= this.nextShuffleAt - SHIFT_WARN_1_MS && now < this.nextShuffleAt) {
                this.warned1 = true;
                this.game.broadcastMessage(JSON.stringify({ minutes: 1 }), 0xff9944, 8000, SERVER_NOTIFICATION_IDS.MAZE_SHIFT);
            }
            if (now < this.nextShuffleAt) return;
            this.beginMazeShift(now);
        }
        this.stepMazeShift(now);
    }

    public override tick(tick: number) {
        let due: Client[] | undefined;
        if (!this.shifting) {
            for (const [client, wait] of this.respawning) {
                if (tick < wait.until) continue;
                this.respawning.delete(client);
                const state = this.visits.get(client)!;
                if (state.mate !== undefined) this.beacons?.respawn(client, state);
                else if (wait.requested || wait.auto && !this.beacons?.hasMate(client)) client.queueSavedRespawn();
                if (state.open) (due ??= []).push(client);
            }
        }
        this.manageCountdown();
        // Also end the countdown if the selected loadout failed revalidation.
        if (due) for (const client of due) if (!this.players.has(client)) this.publish(client);
        this.targets = [];
        // Restore before cameras run so the rollback position is in this tick's update.
        for (const [client, { to, gone }] of this.crossings) {
            if (!gone || this.clock() < gone.deadline) continue;
            if (this.shifting && to === "wastes") {
                try { client.accounts?.cancelPassage(client.accountId, gone.ticket); } catch {}
                this.crossings.delete(client);
                if (!client.terminated) {
                    const ws = client.ws;
                    client.ws = null;
                    try { ws?.end(PYRAMID_SHUFFLE.closeCode, SERVER_NOTIFICATION_IDS.MAZE_SHIFT); } catch {}
                    client.terminate();
                }
                continue;
            }
            this.cancel(client, this.players.get(client));
        }
        for (const tank of this.players.values()) {
            if (tank.inTransit) continue;
            this.updateShelter(tank, tick, true);
            for (const unit of tank.activeDeployables) if (unit.isPhantomDecoy) this.updateShelter(unit as unknown as LivingEntity, tick, true);
        }
        if (this.programDecoys) for (const unit of this.programDecoys) this.updateShelter(unit, tick, true);
        for (const mob of this.friends) this.targets.push(mob);
        if (this.light) this.light.update?.(tick);
        if (!this.shifting) {
            this.population?.tick(tick);
            this.updateBoss();
        }
        if (tick % 5 === 0) {
            for (const [client, state] of this.visits) {
                if (!this.departing(client) && this.story?.tick(client, state, this.activeTank(client), tick)) {
                    this.refreshGear(client);
                }
            }
            if (this.visits.size > this.players.size && this.area.id !== "colosseum") {
                for (const client of this.visits.keys()) {
                    if (this.players.has(client) || (tick / 5 + client.camera!.id) % 5) continue;
                    try { this.updateSquad(client); }
                    catch (err) { console.warn("Squad refresh failed", err); }
                }
            }
            this.beacons?.refresh();
            for (const client of this.squads.keys()) this.sendSquad(client);
            this.sendStakes();
            this.spiral?.tick();
        }
        if (tick % 25 === 0) {
            this.sendMarkers();
            this.flushRewards();
            this.invitations?.expire();
            this.reportSquads();
        }
        for (const [client, tank] of this.players) {
            if (tank.inTransit) continue;
            const state = this.visits.get(client)!;
            this.loot.tick(client, tank, tick);
            if (!state.open && this.reach(client, state, this.checkpointAt(tank))) this.publish(client);
            if ((tick + tank.id) % 25 === 0) {
                try { this.refresh(client, tank, state); }
                catch (err) { console.warn("Zone refresh failed", err); }
            }
        }
        this.loot.collect(tick);
        this.checkMazeShift();
    }
}
