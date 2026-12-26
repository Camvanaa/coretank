import { combatLevel, powerRating, type CompactLoadout } from "../../../shared/src";
import { EXPEDITION as catalog, mobRadius, type Species, type Trait } from "../../../shared/src/catalog/expedition";
import type { WeaponId } from "../../../shared/src/catalog/weapons";
import { DomeGrid } from "../../../shared/src/domes";
import type { SquadUpdate, ZoneBar, ZoneState } from "../../../shared/src/expedition";
import type { Area, Biome, WallMaterial } from "../../../shared/src/layeredMap";
import type { SpiralAction, SpiralState } from "../../../shared/src/spiral";
import { WallOutline } from "../../../shared/src/wallOutline";
import type { Cell, ZoneMap } from "../../../shared/src/zoneMap";
import type Client from "../Client";
import Writer from "../Coder/Writer";
import { ArenaFlags, CameraFlags, ClientBound, EntityTags } from "../Const/Enums";
import LivingEntity from "../Entity/Live";
import ObjectEntity from "../Entity/Object";
import type TankBody from "../Entity/Tank/TankBody";
import type GameServer from "../Game";
import { Entity } from "../Native/Entity";
import { hasAnyStealthEffect } from "../coretank/vision";
import { SIGN_MS } from "../accounts/squads";
import { ownedWeapons, type AccountStore } from "../accounts/store";
import { clearElementDebuffsOnPhase, clearElementWorld } from "../coretank/elementCombat";
import { Fields } from "./Fields";
import { Ground } from "./Ground";
import { Mob } from "./Mob";
import type { Group } from "./Population";

export const SPIRAL_ARENA_SIZE = 6000;
const SPIRAL_HALF = SPIRAL_ARENA_SIZE / 2;
const SPIRAL_CELL_SIZE = 500;
const SPIRAL_GRID_CELLS = SPIRAL_ARENA_SIZE / SPIRAL_CELL_SIZE;
export const SPIRAL_MAX_CONCURRENT_MOBS = 48;
export const SPIRAL_MAX_WAVE_TARGETS = 36;
export const SPIRAL_RADAR_MAX_TARGETS = 5;
const SPIRAL_RADAR_GRID = 50;
const SPIRAL_CRASHER_PACK_GROUP_SIZE = 5;
export const SPIRAL_ENTRY_TIMEOUT_MS = 15_000;
export const SPIRAL_PICK_TIMEOUT_MS = 20_000;
export const SPIRAL_OVER_TIMEOUT_MS = 60_000;
export const SPIRAL_DISCONNECT_GRACE_MS = 30_000;
export const SPIRAL_EMPTY_CLOSE_MS = 15_000;
export const SPIRAL_SETTLE_RETRY_MS = 250;
export const SPIRAL_SETTLE_MAX_BACKOFF_MS = 2_000;
export const SPIRAL_SETTLE_GIVEUP_MS = 15_000;
const SPIRAL_SETTLE_MIN_ATTEMPTS = 6;

export interface SpiralWaveEntry {
    readonly kind: Species;
    readonly rarity: number;
    readonly hp: number;
    readonly delay: number;
}

export interface SpiralLootItem {
    readonly kind: string;
    readonly rarity: number;
    readonly count: number;
}

export interface SpiralRulesAdapter {
    startWaves(best: number): number[];
    pickCount(cleared: number): number;
    planWave(wave: number, players: number): SpiralWaveEntry[];
    rollWave(wave: number, players: number, random: () => number): { kind: WeaponId; rarity: number; count: number }[];
    offer(picks: readonly string[], random: () => number): string[];
    applyPicks(tank: TankBody, picks: readonly string[]): void;
    tickPicks(tank: TankBody, tick: number): void;
}

export interface SpiralLockedMember {
    readonly accountId: string;
    readonly name: string;
    readonly best: number;
    readonly loadoutId: string;
    readonly loadoutName: string;
    readonly unitId: string;
    readonly core: CompactLoadout["core"];
    readonly weapons: CompactLoadout["weapons"];
    readonly talents: string[];
    readonly level: number;
    readonly power: number;
}

export interface SpiralTimings {
    readonly entryTimeoutMs?: number;
    readonly pickTimeoutMs?: number;
    readonly overTimeoutMs?: number;
    readonly disconnectGraceMs?: number;
    readonly emptyCloseMs?: number;
    readonly settleRetryMs?: number;
    readonly settleGiveUpMs?: number;
}

export interface SpiralRoomConfig {
    readonly runId: string;
    readonly leaderId: string;
    readonly startWave: number;
    readonly maxStart: number;
    readonly roster: readonly SpiralLockedMember[];
    readonly rules: SpiralRulesAdapter;
    readonly accounts: AccountStore;
    readonly clock?: () => number;
    readonly random?: () => number;
    readonly timings?: SpiralTimings;
    readonly onReleaseAccount: (accountId: string) => void;
    readonly onEntryTimedOut?: (accountId: string) => void;
    readonly onClosed: () => void;
}

interface MemberState {
    readonly accountId: string;
    readonly name: string;
    best: number;
    readonly locked: SpiralLockedMember;
    client: Client | null;
    tank: TankBody | null;
    arrived: boolean;
    spawned: boolean;
    alive: boolean;
    left: boolean;
    returned: boolean;
    disconnectedAt: number | null;
    picks: string[];
    pendingTurn: number;
    choices: string[] | null;
    pendingLoot: SpiralLootItem[] | null;
}

interface PendingSpawnEntry {
    readonly kind: Species;
    readonly rarity: number;
    readonly hp: number;
    readonly delay: number;
}

/**
 * Frozen wave-clear settlement payload: rolled once per cleared wave and retained intact until
 * `AccountStore.recordSpiralWaveClear` commits (or prolonged failure aborts the run cleanly).
 */
interface PendingClear {
    readonly wave: number;
    readonly grants: { owner: string; loot: SpiralLootItem[] }[];
    attempts: number;
    nextRetryAt: number;
    firstFailedAt: number;
    notified: boolean;
}

type IslandPhase = "waiting" | "wave" | "pick" | "over";

const SPIRAL_AREA: Area = { biome: "meadow", difficulty: 6, density: 0 };
let cachedSpiralMap: ZoneMap | null = null;

/** Shared lightweight 6000x6000 open island map: outer border walls only, zero domes/checkpoints/portals/lakes. */
export function getSpiralMap(): ZoneMap {
    if (cachedSpiralMap) return cachedSpiralMap;
    const h = SPIRAL_HALF;
    const walls = new WallOutline([[{ x: -h, y: -h }, { x: -h, y: h }, { x: h, y: h }, { x: h, y: -h }]], SPIRAL_ARENA_SIZE, SPIRAL_ARENA_SIZE);
    const domeGrid = new DomeGrid([], SPIRAL_ARENA_SIZE, SPIRAL_ARENA_SIZE, SPIRAL_CELL_SIZE);
    const tiles = Array.from({ length: SPIRAL_GRID_CELLS }, () => ".".repeat(SPIRAL_GRID_CELLS));
    const grid: Cell[][] = [];
    const cells: Cell[] = [];
    for (let row = 0; row < SPIRAL_GRID_CELLS; row++) {
        const line: Cell[] = [];
        for (let col = 0; col < SPIRAL_GRID_CELLS; col++) {
            const cell: Cell = {
                tile: ".",
                x: (col + 0.5) * SPIRAL_CELL_SIZE - h,
                y: (row + 0.5) * SPIRAL_CELL_SIZE - h,
                col,
                row,
                depth: 1,
                area: SPIRAL_AREA,
            };
            line.push(cell);
            cells.push(cell);
        }
        grid.push(line);
    }
    const biomes: readonly Biome[] = ["meadow"];
    const layers = {
        tiles,
        area: (_col: number, _row: number): Area => SPIRAL_AREA,
        biome: (_col: number, _row: number): Biome => "meadow",
        wall: (_col: number, _row: number): WallMaterial => "rock",
        mobs: {},
        biomes,
    };
    cachedSpiralMap = {
        tiles,
        layers,
        waves: 0,
        planCenter: { x: 0, y: 0 },
        fromPlan: (col: number, row: number) => [-h + col * SPIRAL_CELL_SIZE, -h + row * SPIRAL_CELL_SIZE] as const,
        toPlan: (x: number, y: number) => [(x + h) / SPIRAL_CELL_SIZE, (y + h) / SPIRAL_CELL_SIZE] as const,
        outline: () => walls,
        cells,
        lakes: [],
        boss: { x: 0, y: 0, radius: h },
        inBossArena: (x: number, y: number, margin = 0) => Math.abs(x) <= h + margin && Math.abs(y) <= h + margin,
        inShortcut: () => false,
        size: SPIRAL_CELL_SIZE,
        width: SPIRAL_ARENA_SIZE,
        height: SPIRAL_ARENA_SIZE,
        walls,
        shores: walls,
        mobWalls: walls,
        banks: null,
        checkpoints: [],
        domes: [],
        domeGrid,
        domeAt: () => undefined,
        portals: [],
        at: (x: number, y: number) => grid[Math.floor((y + h) / SPIRAL_CELL_SIZE)]?.[Math.floor((x + h) / SPIRAL_CELL_SIZE)],
    };
    return cachedSpiralMap;
}

export function encodeSpiralPacket(state: SpiralState): Uint8Array {
    return new Writer().u8(ClientBound.Spiral).stringNT(JSON.stringify(state)).write();
}

export function parseSpiralAction(raw: string): SpiralAction | null {
    if (!raw || raw.length > 512) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    switch (obj.action) {
        case "inspect":
        case "ready":
        case "cancel":
        case "leave":
        case "return":
            return { action: obj.action };
        case "start": {
            const wave = obj.wave;
            if (typeof wave !== "number" || !Number.isSafeInteger(wave) || wave < 1) return null;
            return { action: "start", wave };
        }
        case "pick": {
            const index = obj.index;
            const turn = obj.turn;
            if (
                typeof index !== "number" || !Number.isSafeInteger(index) || index < 0 ||
                typeof turn !== "number" || !Number.isSafeInteger(turn) || turn < 1
            ) {
                return null;
            }
            return { action: "pick", index, turn };
        }
        default:
            return null;
    }
}

function normalizeLoot(items: readonly { kind: string; rarity: number; count: number }[]): SpiralLootItem[] {
    const merged = new Map<string, { kind: string; rarity: number; count: number }>();
    for (const item of items) {
        if (!item || typeof item.kind !== "string" || !item.kind) continue;
        if (!Number.isInteger(item.rarity) || item.rarity < 0 || item.rarity > 7) continue;
        if (!Number.isSafeInteger(item.count) || item.count <= 0) continue;
        const key = `${item.kind}:${item.rarity}`;
        const prev = merged.get(key);
        if (prev) prev.count += item.count;
        else merged.set(key, { kind: item.kind, rarity: item.rarity, count: item.count });
    }
    return [...merged.values()];
}

export function validStartWaves(rules: Pick<SpiralRulesAdapter, "startWaves">, best: number): number[] {
    const raw = rules.startWaves(Math.max(0, Math.floor(best)));
    const valid = [...new Set(raw.filter(w => Number.isSafeInteger(w) && w >= 1))].sort((a, b) => a - b);
    return valid.length ? valid : [1];
}

function isLivingMob(mob: Mob): boolean {
    return mob.hash !== 0 && !mob.deletionAnimation && mob.healthData.values.health > 0.0001;
}

function isTankEntity(entity: Entity | null | undefined): entity is TankBody {
    return ObjectEntity.isObject(entity) && (entity.entityTags & EntityTags.isTank) !== 0;
}

/**
 * Isolated 6000x6000 Deep Spiral battle instance. Runs inside the Fields process without loading the Fields map,
 * population, checkpoints, world story, world drops, or global Super announcements.
 */
export class SpiralArena extends Fields {
    public static override GAMEMODE_ID = "expedition/fields";
    public override readonly isSpiral = true;
    public override readonly rewardsSquads = false;

    private config!: SpiralRoomConfig;
    private readonly roster = new Map<string, MemberState>();
    private readonly orderedMembers: MemberState[] = [];
    private readonly spiralSquadSent = new WeakMap<Client, string>();

    private phase: IslandPhase = "waiting";
    private overReason: SpiralState["reason"] = "wiped";
    private currentWave = 1;
    private upcomingWave = 1;
    private maxStart = 1;
    private waitingDeadline = 0;
    private pickDeadline = 0;
    private overDeadline = 0;
    private emptySince: number | null = null;
    private closed = false;
    private clearingArena = false;
    private suppressingStateBroadcast = false;

    private targetPicks = 0;
    private pickTurn = 0;
    private pickCatchup = false;
    private waveStartTick = 0;
    private hadAliveInWave = false;
    private pendingSpawns: PendingSpawnEntry[] = [];
    private readonly waveTargets = new Set<Mob>();
    private waveGroup: Group = { members: [], cost: 0, ground: new Set(), persistent: true };
    private readonly crasherPackGroups: Group[] = [];
    private lastSentLeft = -1;
    private lastRadarSig = "";
    private lastSpiralBars = "[]";
    private spiralNextReport = 0;
    private stateDirty = false;
    private pendingClear: PendingClear | null = null;

    private entryTimeoutMs = SPIRAL_ENTRY_TIMEOUT_MS;
    private pickTimeoutMs = SPIRAL_PICK_TIMEOUT_MS;
    private overTimeoutMs = SPIRAL_OVER_TIMEOUT_MS;
    private disconnectGraceMs = SPIRAL_DISCONNECT_GRACE_MS;
    private emptyCloseMs = SPIRAL_EMPTY_CLOSE_MS;
    private settleRetryMs = SPIRAL_SETTLE_RETRY_MS;
    private settleGiveUpMs = SPIRAL_SETTLE_GIVEUP_MS;

    constructor(game: GameServer) {
        super(game, getSpiralMap());
        this.ARENA_PADDING = 0;
        this.maxPlayers = 4;
        this.arenaData.values.flags = ArenaFlags.hiddenScores;
    }

    public configure(config: SpiralRoomConfig): void {
        this.config = config;
        this.clock = config.clock ?? Date.now;
        this.random = config.random ?? Math.random;
        this.game.chat.clock = this.clock;
        this.entryTimeoutMs = config.timings?.entryTimeoutMs ?? SPIRAL_ENTRY_TIMEOUT_MS;
        this.pickTimeoutMs = config.timings?.pickTimeoutMs ?? SPIRAL_PICK_TIMEOUT_MS;
        this.overTimeoutMs = config.timings?.overTimeoutMs ?? SPIRAL_OVER_TIMEOUT_MS;
        this.disconnectGraceMs = config.timings?.disconnectGraceMs ?? SPIRAL_DISCONNECT_GRACE_MS;
        this.emptyCloseMs = config.timings?.emptyCloseMs ?? SPIRAL_EMPTY_CLOSE_MS;
        this.settleRetryMs = config.timings?.settleRetryMs ?? SPIRAL_SETTLE_RETRY_MS;
        this.settleGiveUpMs = config.timings?.settleGiveUpMs ?? SPIRAL_SETTLE_GIVEUP_MS;

        this.currentWave = config.startWave;
        this.upcomingWave = config.startWave;
        this.maxStart = config.maxStart;
        this.pickCatchup = false;
        this.clearingArena = false;
        const now = this.clock();
        this.waitingDeadline = now + this.entryTimeoutMs;
        this.emptySince = now;
        this.maxPlayers = Math.max(1, config.roster.length);

        this.roster.clear();
        this.orderedMembers.length = 0;
        for (const item of config.roster) {
            const member: MemberState = {
                accountId: item.accountId,
                name: item.name,
                best: item.best,
                locked: item,
                client: null,
                tank: null,
                arrived: false,
                spawned: false,
                alive: false,
                left: false,
                returned: false,
                disconnectedAt: null,
                picks: [],
                pendingTurn: 0,
                choices: null,
                pendingLoot: null,
            };
            this.roster.set(item.accountId, member);
            this.orderedMembers.push(member);
        }
    }

    public get runId(): string { return this.config?.runId ?? ""; }
    public get currentPhase(): IslandPhase { return this.phase; }
    public get waveNumber(): number { return this.currentWave; }
    public override isClosed(): boolean { return this.closed; }
    public get hasPendingSettlement(): boolean { return this.pendingClear !== null; }

    public canRouteAccount(accountId: string): boolean {
        if (this.closed || !this.game.running) return false;
        const member = this.roster.get(accountId);
        if (!member || member.left || member.returned) return false;
        if (this.phase === "over" && member.disconnectedAt !== null) return false;
        return true;
    }

    private activeMembers(): MemberState[] {
        return this.orderedMembers.filter(m => !m.left);
    }

    private connectedActiveMembers(): MemberState[] {
        return this.orderedMembers.filter(m => !m.left && m.client !== null && !m.client.terminated);
    }

    private aliveMemberCount(): number {
        let count = 0;
        for (const m of this.orderedMembers) {
            if (!m.left && m.alive && m.client && !m.client.terminated && this.activeTank(m.client)) count++;
        }
        return count;
    }

    private isIntermission(): boolean {
        return this.phase === "waiting" || this.phase === "pick" || this.pendingClear !== null;
    }

    /** Keeps alive tanks immune to residual poison, ember marks, or elemental DoTs while waiting, settling, or picking perks. */
    private protectIntermissionTanks(tick: number): void {
        for (const tank of this.players.values()) {
            if (!tank.hash || tank.deletionAnimation) continue;
            tank.effects.clearPoison(tick);
            tank.effects.consumeEmbers(tick);
            clearElementDebuffsOnPhase(tank, tick);
            tank.grantTempInvulnerability(2);
        }
    }

    public override spawnMob(kind: Species, rarity: number, x: number, y: number, traits?: Trait[]): Mob {
        const mob = super.spawnMob(kind, rarity, x, y, traits);
        if (this.clearingArena && mob.hash) {
            mob.destroy(false);
        }
        return mob;
    }

    /** Catches tanks killed by source-less DoT or lethal zero-HP state where `LivingEntity.receiveDamage` skipped `onDeath`. */
    private reconcilePlayerDeaths(): void {
        for (const m of this.orderedMembers) {
            if (m.left || !m.alive || !m.client) continue;
            const tank = m.tank ?? this.players.get(m.client) ?? null;
            if (!tank || !tank.hash || tank.deletionAnimation || tank.healthData.values.health <= 0.0001) {
                this.onPlayerTankDied(m.client);
            }
        }
    }

    public override inSquad(client: Client): boolean {
        const member = this.roster.get(client.accountId);
        return !!member && !member.left && member.client === client && this.activeMembers().length > 1;
    }

    public override group(client: Client): Client[] {
        const member = this.roster.get(client.accountId);
        if (!member || member.left || member.client !== client) return [];
        const out = [client];
        for (const other of this.orderedMembers) {
            if (other !== member && !other.left && other.client && !other.client.terminated) out.push(other.client);
        }
        return out;
    }

    public override departing(_client: Client): boolean { return false; }
    public override nearTraining(): boolean { return false; }
    public override lootWithin(): boolean { return false; }
    public override announce(): void {}
    public override reward(): void {}
    protected override updateBoss(): void {}
    public override updateSquad(): void {}
    public override inviteToSquad(): void {}
    public override answerSquadInvite(): void {}
    public override travel(): void {}
    public override commitPassage(): void {}
    public override respawnAtCheckpoint(): boolean { return false; }
    public override respawnAtMate(): void {}
    public override canClientDismissDeathScreen(): boolean { return false; }
    public override canClientSpawnNow(): boolean { return false; }
    public override tryLiveLoadout(): boolean { return true; }

    public override afterCamerasTick(): void {
        if (this.closed) return;
        this.reconcilePlayerDeaths();
        if (this.phase === "wave" && !this.pendingClear) {
            this.checkWaveProgress();
        }
    }

    public override updateShelter(unit: LivingEntity, _tick: number, collect = false): void {
        if (this.interference.size && !collect) {
            for (const update of this.interference) update(unit, false);
        }
        if (collect) this.targets.push(unit);
    }

    public override resolveSpawnLoadout(client: Client, _id: string): ReturnType<AccountStore["resolveLoadout"]> | null {
        const member = this.roster.get(client.accountId);
        if (!member || member.left || member.returned) return null;
        try {
            const account = this.config.accounts.authenticatedSnapshot(client.accountId);
            const unit = account.cores.find(u => u.id === member.locked.unitId);
            if (!unit) return { error: { code: "MISSING_UNIT" as const, params: {} } };
            const weapons = ownedWeapons(account, member.locked.weapons);
            return {
                build: {
                    name: member.locked.loadoutName,
                    core: unit.core,
                    weapons,
                    power: powerRating(unit.level, weapons),
                    ownedId: member.locked.loadoutId,
                    unitId: unit.id,
                    level: combatLevel(unit.level),
                    talents: member.locked.talents,
                },
            };
        } catch {
            return { error: { code: "INVALID_LOADOUT_SHAPE" as const, params: {} } };
        }
    }

    public override refreshGear(client: Client): void {
        const member = this.roster.get(client.accountId);
        const tank = this.players.get(client);
        if (!member || !tank || !tank.hash || tank.deletionAnimation) return;
        try {
            const account = this.config.accounts.authenticatedSnapshot(client.accountId);
            const mounted = tank.loadout!;
            const weapons = ownedWeapons(account, mounted.weapons);
            if (weapons.length < mounted.weapons.length) {
                const build = this.game.registerBuild(mounted.core, weapons);
                const level = combatLevel(account.cores.find(u => u.id === member.locked.unitId)?.level ?? member.locked.level);
                tank.expeditionSwap({ ...mounted, weapons }, build.buildId, level, true);
                this.config.rules.applyPicks(tank, member.picks);
            }
        } catch (err) {
            console.warn("Spiral gear check failed", err);
        }
    }

    private spawnSlotPosition(member: MemberState): { x: number; y: number } {
        const index = Math.max(0, this.orderedMembers.indexOf(member));
        const total = Math.max(1, this.orderedMembers.length);
        if (total === 1) return { x: 0, y: 0 };
        const angle = (index / total) * Math.PI * 2;
        const radius = 240;
        return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
    }

    public override spawnPlayer(tank: TankBody, client: Client): void {
        const member = this.roster.get(client.accountId);
        const pos = member ? this.spawnSlotPosition(member) : { x: 0, y: 0 };
        tank.positionData.x = pos.x;
        tank.positionData.y = pos.y;
    }

    private queueMemberSpawn(member: MemberState): void {
        const client = member.client;
        if (!client || client.terminated || !client.camera) return;
        const old = client.camera.cameraData.values.player;
        if (Entity.exists(old) && ObjectEntity.isObject(old)) {
            const hp = old.healthData?.values.health ?? 0;
            if (old.deletionAnimation || !this.activeTank(client) || hp <= 0.0001) {
                old.destroy(false);
                client.camera.cameraData.player = null;
            } else {
                return;
            }
        }
        const resolved = this.resolveSpawnLoadout(client, member.locked.loadoutId);
        if (!resolved || !("build" in resolved) || !resolved.build) return;
        client.nextLoadout = resolved.build;
        client.lastSpawnName = member.name;
        this.game.clientsAwaitingSpawn.set(client, { name: member.name, loadout: resolved.build });
    }

    private spawnMemberNow(member: MemberState): boolean {
        const client = member.client;
        if (!client || client.terminated || !client.camera) return false;
        // Cancel any queued countdown spawn so Arena.manageCountdown cannot spawn a duplicate orphan tank next tick.
        this.game.clientsAwaitingSpawn.delete(client);
        const old = client.camera.cameraData.values.player;
        if (Entity.exists(old) && ObjectEntity.isObject(old)) {
            const hp = old.healthData?.values.health ?? 0;
            if (old.deletionAnimation || !this.activeTank(client) || hp <= 0.0001) {
                old.destroy(false);
                client.camera.cameraData.player = null;
            } else {
                return true;
            }
        }
        const resolved = this.resolveSpawnLoadout(client, member.locked.loadoutId);
        if (!resolved || !("build" in resolved) || !resolved.build) return false;
        client.nextLoadout = resolved.build;
        client.lastSpawnName = member.name;
        client.createAndSpawnPlayer(member.name, resolved.build);
        return !!this.activeTank(client);
    }

    public override onClientAccepted(client: Client): void {
        const member = this.roster.get(client.accountId);
        if (this.closed || !member || member.left || member.returned) {
            client.ws?.close();
            return;
        }
        let replacedLivingTank = false;
        if (member.client && member.client !== client) {
            const old = member.client;
            const oldTank = member.tank ?? this.players.get(old) ?? null;
            // Rebind member to the replacement socket BEFORE closing `old` so closing `old` cannot
            // erroneously trigger waiting-abort, pick auto-advance, or room-empty teardown.
            member.client = client;
            member.disconnectedAt = null;
            this.game.clientsAwaitingSpawn.delete(old);
            if (oldTank && oldTank.hash && !oldTank.deletionAnimation) {
                replacedLivingTank = true;
                oldTank.destroy(false);
            }
            this.players.delete(old);
            this.visits.delete(old);
            this.beacons?.changed(old);
            member.tank = null;
            member.alive = false;
            old.ws?.close();
        }
        if (this.closed || member.left || member.returned) {
            client.ws?.close();
            return;
        }
        this.emptySince = null;
        member.client = client;
        member.disconnectedAt = null;
        member.arrived = true;
        client.lastSpawnName = member.name;
        if (client.camera) {
            client.camera.cameraData.flags &= ~CameraFlags.showingDeathStats;
            client.camera.cameraData.flags |= CameraFlags.gameWaitingStart;
        }
        // Only spawn on connect during initial waiting or post-clear perk pick; never bypass death during wave or settlement.
        if (this.phase === "waiting" || this.phase === "pick") {
            this.queueMemberSpawn(member);
        } else {
            member.alive = false;
            member.tank = null;
            if (client.camera) client.camera.spectatee = this.pickSpectatee(client);
            if (replacedLivingTank && this.phase === "wave" && !this.pendingClear && this.aliveMemberCount() === 0) {
                this.checkWaveProgress();
                if (this.isClosed() || this.currentPhase === "over") return;
            }
        }
        this.sendStateTo(member, true);
        for (const other of this.orderedMembers) {
            if (other !== member && !other.left && other.client && !other.client.terminated && other.client.ws) {
                this.sendStateTo(other, false);
            }
        }
    }

    public override onPlayerTankSpawned(client: Client, tank: TankBody): void {
        const member = this.roster.get(client.accountId);
        if (!member || member.left || member.returned) {
            tank.destroy(false);
            return;
        }
        this.players.set(client, tank);
        tank.nameData.values.name = member.name;
        member.tank = tank;
        member.spawned = true;
        member.alive = true;
        if (client.camera) {
            client.camera.cameraData.flags &= ~(CameraFlags.gameWaitingStart | CameraFlags.usesCameraCoords | CameraFlags.showingDeathStats);
            client.camera.spectatee = null;
        }
        this.config.rules.applyPicks(tank, member.picks);
        tank.healthData.health = tank.healthData.values.maxHealth;
        if (this.isIntermission()) tank.grantTempInvulnerability(2);

        const account = this.config.accounts.authenticatedSnapshot(client.accountId);
        const unit = account.cores.find(u => u.id === member.locked.unitId);
        const zoneState: ZoneState = {
            unit: unit
                ? { ...unit, talents: tank.loadout!.talents }
                : { id: member.locked.unitId, core: member.locked.core, level: member.locked.level, xp: 0, talents: member.locked.talents },
            loadout: member.locked.loadoutId,
            checkpoint: 0,
            atCheckpoint: false,
            respawn: 0,
        };
        this.visits.set(client, zoneState);
        this.publish(client);
        client.send(new Writer().u8(ClientBound.ZoneBoss).stringNT(this.lastSpiralBars).write());
        this.onBeaconChanged(tank);
        this.sendSpiralSquad(client);
        if (this.suppressingStateBroadcast) return;
        if (this.phase === "waiting") this.tryFinishWaiting();
        else this.broadcastSpiralState();
    }

    public override onPlayerTankDied(client: Client): void {
        this.players.delete(client);
        this.beacons?.changed(client);
        const member = this.roster.get(client.accountId);
        if (member && member.client === client) {
            member.alive = false;
            member.tank = null;
        }
        if (client.camera) {
            client.camera.cameraData.flags &= ~CameraFlags.showingDeathStats;
            client.camera.cameraData.flags |= CameraFlags.gameWaitingStart;
            client.camera.spectatee = this.pickSpectatee(client);
        }
        this.stateDirty = true;
    }

    public override onPlayerDisconnectedAlive(_client: Client, _tank: TankBody): void {
        // Do not persist a Fields passage when disconnecting inside Spiral.
    }

    public override onClientDisconnected(client: Client): void {
        this.players.delete(client);
        this.visits.delete(client);
        this.beacons?.changed(client);
        const member = this.roster.get(client.accountId);
        if (member && member.client === client) {
            member.client = null;
            member.tank = null;
            member.alive = false;
            if (member.returned) {
                try { client.accounts?.squads.transferring(client.accountId, "fields"); }
                catch (err) { console.warn("Preserving squad on Spiral return failed", err); }
            } else if (!member.left) {
                member.disconnectedAt = this.clock();
                if (this.phase === "over") {
                    this.releaseMember(member, false);
                }
            }
        }
        if (this.closed) return;
        if (this.game.clients.size === 0) this.emptySince = this.clock();
        if (this.phase === "wave" && !this.pendingClear) {
            if (this.game.clients.size === 0) {
                this.triggerWipe();
                return;
            }
            if (this.aliveMemberCount() === 0) {
                this.checkWaveProgress();
                return;
            }
        } else if (this.phase === "pick") {
            if (this.checkPickAdvance()) return;
        } else if (this.phase === "waiting") {
            this.tryFinishWaiting();
            return;
        }
        if (this.game.clients.size === 0 && (this.phase === "over" || this.activeMembers().length === 0)) {
            this.closeRoom();
            return;
        }
        this.broadcastSpiralState();
    }

    public override handleSpiral(client: Client, payload: string): void {
        if (this.closed) return;
        const action = parseSpiralAction(payload);
        if (!action) return;
        const member = this.roster.get(client.accountId);
        if (!member || member.client !== client) return;

        switch (action.action) {
            case "inspect":
                this.sendStateTo(member, false, this.pendingClear?.notified ? "failed" : undefined);
                return;
            case "pick":
                this.handlePick(member, action.index, action.turn);
                return;
            case "leave":
                this.handleLeaveOrReturn(member, "left");
                return;
            case "return":
                if (this.phase === "over") {
                    const returnReason = this.overReason === "failed" || this.overReason === "cancelled"
                        ? this.overReason
                        : undefined;
                    this.handleLeaveOrReturn(member, returnReason);
                }
                return;
            default:
                return;
        }
    }

    private handlePick(member: MemberState, index: number, turn: number): void {
        if (this.phase !== "pick" || member.left) return;
        if (member.pendingTurn !== turn || !member.choices) return;
        if (index < 0 || index >= member.choices.length) return;
        const chosen = member.choices[index];
        member.picks.push(chosen);
        member.choices = null;
        member.pendingTurn = 0;
        const tank = member.client ? this.activeTank(member.client) : undefined;
        if (tank) this.config.rules.applyPicks(tank, member.picks);
        if (!this.checkPickAdvance()) {
            this.broadcastSpiralState();
        }
    }

    private abortWaiting(reason: "cancelled"): void {
        if (this.closed) return;
        this.pickCatchup = false;
        const views = new Map<MemberState, SpiralState["members"]>();
        for (const m of this.orderedMembers) {
            if (!m.left) views.set(m, this.buildMembersView(m));
        }
        for (const m of this.orderedMembers) {
            if (m.left) continue;
            const client = m.client;
            m.left = true;
            m.returned = true;
            m.alive = false;
            m.choices = null;
            m.pendingTurn = 0;
            const tank = m.tank ?? (client ? this.players.get(client) ?? null : null);
            if (tank && tank.hash && !tank.deletionAnimation) tank.destroy(false);
            m.tank = null;
            if (client) {
                this.players.delete(client);
                this.game.clientsAwaitingSpawn.delete(client);
                this.beacons?.changed(client);
            }
            this.config.onReleaseAccount(m.accountId);
            if (client && !client.terminated && client.ws) {
                const packet: SpiralState = {
                    phase: "return",
                    best: m.best,
                    maxStart: this.maxStart,
                    wave: this.currentWave,
                    leader: m.accountId === this.config.leaderId,
                    unlocked: true,
                    members: views.get(m) ?? this.buildMembersView(m),
                    picks: [...m.picks],
                    reason,
                };
                client.send(encodeSpiralPacket(packet));
            } else {
                this.config.onEntryTimedOut?.(m.accountId);
            }
        }
        this.clearArenaEntities();
        if (this.game.clients.size === 0) {
            this.closeRoom();
        } else {
            // Keep sockets open briefly so clients receive the return packet, then force-close if idle.
            this.phase = "over";
            this.overReason = reason;
            this.overDeadline = this.clock() + 5_000;
        }
    }

    private handleLeaveOrReturn(member: MemberState, reason: "left" | "failed" | "cancelled" | undefined): void {
        if (member.returned) return;
        const client = member.client;
        member.left = true;
        member.returned = true;
        member.alive = false;
        member.choices = null;
        member.pendingTurn = 0;
        const tank = member.tank ?? (client ? this.players.get(client) ?? null : null);
        if (tank && tank.hash && !tank.deletionAnimation) {
            tank.destroy(false);
        }
        member.tank = null;
        if (client) {
            this.players.delete(client);
            this.game.clientsAwaitingSpawn.delete(client);
            this.beacons?.changed(client);
        }
        this.config.onReleaseAccount(member.accountId);
        if (client && !client.terminated && client.ws) {
            const packet: SpiralState = {
                phase: "return",
                best: member.best,
                maxStart: this.maxStart,
                wave: this.currentWave,
                leader: member.accountId === this.config.leaderId,
                unlocked: true,
                members: this.buildMembersView(member),
                picks: [...member.picks],
                ...(reason && { reason }),
            };
            client.send(encodeSpiralPacket(packet));
        }
        if (this.activeMembers().length === 0) {
            this.clearArenaEntities();
            if (this.game.clients.size === 0) {
                this.closeRoom();
            } else {
                this.phase = "over";
                this.overReason = reason ?? this.overReason;
                this.overDeadline = this.clock() + 5_000;
            }
            return;
        }
        if (this.phase === "waiting") {
            // A confirmed teammate left before kickoff; abort waiting so remaining teammates are not started shorthanded.
            this.abortWaiting("cancelled");
            return;
        }
        if (this.phase === "wave" && !this.pendingClear) {
            this.checkWaveProgress();
            return;
        }
        if (this.phase === "pick") {
            if (!this.checkPickAdvance()) this.broadcastSpiralState();
            return;
        }
        this.broadcastSpiralState();
    }

    private releaseMember(member: MemberState, notifyFieldsTimeout: boolean): void {
        if (member.left) return;
        member.left = true;
        member.alive = false;
        member.choices = null;
        member.pendingTurn = 0;
        this.config.onReleaseAccount(member.accountId);
        if (notifyFieldsTimeout) this.config.onEntryTimedOut?.(member.accountId);
        try {
            this.config.accounts.squads.goHome(member.accountId, "fields");
        } catch {
            // Squad may already be gone or updated elsewhere.
        }
    }

    private tryFinishWaiting(): void {
        if (this.phase !== "waiting" || this.closed) return;
        const active = this.activeMembers();
        if (!active.length) {
            this.closeRoom();
            return;
        }
        // Require every confirmed member to be connected, spawned, and alive before starting the run.
        const allConnected = active.every(m => m.client !== null && !m.client.terminated && m.arrived);
        const allConnectedAndSpawned = allConnected && active.every(m => m.spawned && m.alive);
        const timedOut = this.clock() >= this.waitingDeadline;
        if (!allConnectedAndSpawned && !timedOut) {
            this.broadcastSpiralState();
            return;
        }
        if (!allConnected) {
            // Not all confirmed teammates connected before the entry deadline: cancel launch and return everyone cleanly.
            this.abortWaiting("cancelled");
            return;
        }
        if (!allConnectedAndSpawned) {
            this.suppressingStateBroadcast = true;
            try {
                for (const m of active) {
                    if (!m.alive) this.spawnMemberNow(m);
                }
            } finally {
                this.suppressingStateBroadcast = false;
            }
            if (!active.every(m => m.client !== null && !m.client.terminated && m.spawned && m.alive)) {
                this.abortWaiting("cancelled");
                return;
            }
        }
        const catchup = Math.max(0, Math.floor(this.config.rules.pickCount(this.config.startWave - 1) || 0));
        this.targetPicks = catchup;
        this.upcomingWave = this.config.startWave;
        if (catchup > 0 && this.beginPickTurn(this.config.startWave, false, true)) return;
        this.startWave(this.config.startWave, false);
    }

    private beginPickTurn(displayWave: number, includeLoot: boolean, catchup = false): boolean {
        const active = this.activeMembers();
        if (!active.length) {
            this.closeRoom();
            return true;
        }
        let anyChoice = false;
        const nextTurn = this.pickTurn + 1;
        for (const m of active) {
            if (m.picks.length >= this.targetPicks) {
                m.choices = null;
                m.pendingTurn = 0;
                continue;
            }
            const raw = this.config.rules.offer(m.picks, this.random);
            const clean = raw.filter((id): id is string => typeof id === "string" && id.length > 0);
            if (clean.length > 0) {
                m.choices = clean;
                m.pendingTurn = nextTurn;
                anyChoice = true;
            } else {
                m.choices = null;
                m.pendingTurn = 0;
            }
        }
        if (!anyChoice) return false;
        this.phase = "pick";
        this.currentWave = displayWave;
        this.pickTurn = nextTurn;
        this.pickCatchup = catchup;
        this.pickDeadline = this.clock() + this.pickTimeoutMs;
        this.protectIntermissionTanks(this.game.tick);
        this.broadcastSpiralState(includeLoot);
        return true;
    }

    private checkPickAdvance(): boolean {
        if (this.phase !== "pick" || this.closed) return false;
        const connected = this.connectedActiveMembers();
        if (!connected.length) return false;
        const stillWaiting = connected.some(m => m.choices !== null && m.choices.length > 0);
        if (stillWaiting) return false;
        for (const m of this.activeMembers()) {
            if (m.choices && m.choices.length > 0) {
                m.picks.push(m.choices[0]);
                m.choices = null;
                m.pendingTurn = 0;
            }
        }
        const needMore = this.activeMembers().some(m => m.picks.length < this.targetPicks);
        if (needMore && this.beginPickTurn(this.currentWave, false, this.pickCatchup)) return true;
        this.startWave(this.upcomingWave, false);
        return true;
    }

    private finishPickTimeout(): void {
        if (this.phase !== "pick" || this.closed) return;
        for (const m of this.activeMembers()) {
            if (m.choices && m.choices.length > 0) {
                m.picks.push(m.choices[0]);
                m.choices = null;
                m.pendingTurn = 0;
                const tank = m.client ? this.activeTank(m.client) : undefined;
                if (tank) this.config.rules.applyPicks(tank, m.picks);
            }
        }
        const needMore = this.activeMembers().some(m => m.picks.length < this.targetPicks);
        if (needMore && this.beginPickTurn(this.currentWave, false, this.pickCatchup)) return;
        this.startWave(this.upcomingWave, false);
    }

    private startWave(wave: number, includeLoot: boolean): void {
        this.pickCatchup = false;
        this.clearArenaEntities();
        this.suppressingStateBroadcast = true;
        try {
            for (const m of this.connectedActiveMembers()) {
                const tank = m.client ? this.activeTank(m.client) : undefined;
                if (!tank) this.spawnMemberNow(m);
                else this.config.rules.applyPicks(tank, m.picks);
            }
        } finally {
            this.suppressingStateBroadcast = false;
        }
        if (this.aliveMemberCount() === 0) {
            this.triggerWipe();
            return;
        }
        // End intermission DoT/elemental immunity and spawn protection synchronously as combat begins.
        for (const tank of this.players.values()) {
            if (tank.hash && !tank.deletionAnimation) {
                tank.effects.clearPoison(this.game.tick);
                tank.effects.consumeEmbers(this.game.tick);
                clearElementDebuffsOnPhase(tank, this.game.tick);
                tank.tempInvulnerableUntilTick = 0;
                if (!tank.isInvulnerable) tank.setInvulnerability(false);
            }
        }
        const participants = this.activeMembers();
        const playerCount = Math.max(1, Math.min(4, participants.length));
        const rawPlan = this.config.rules.planWave(wave, playerCount);
        this.pendingSpawns = rawPlan
            .filter(item => item && Object.prototype.hasOwnProperty.call(catalog.species, item.kind))
            .map(item => ({
                kind: item.kind,
                rarity: Math.max(0, Math.min(7, Math.floor(item.rarity))),
                hp: Number.isFinite(item.hp) && item.hp > 0 ? item.hp : 1,
                delay: Number.isFinite(item.delay) && item.delay > 0 ? Math.floor(item.delay) : 0,
            }))
            .sort((a, b) => a.delay - b.delay);
        this.phase = "wave";
        this.currentWave = wave;
        this.upcomingWave = wave + 1;
        this.waveStartTick = this.game.tick;
        this.hadAliveInWave = true;
        this.stateDirty = false;
        this.waveTargets.clear();
        this.waveGroup = { members: [], cost: 0, ground: new Set(), persistent: true };
        this.crasherPackGroups.length = 0;
        this.lastSentLeft = this.pendingSpawns.length;
        this.lastRadarSig = "";
        this.spawnDueMobs(this.game.tick);
        this.syncBossBars();
        this.broadcastSpiralState(includeLoot);
        if (this.pendingSpawns.length === 0 && this.waveTargets.size === 0) {
            this.onWaveCleared();
        }
    }

    private chooseMobSpot(kind: Species, rarity: number, near?: { x: number; y: number }): { x: number; y: number } {
        const radius = mobRadius(kind, rarity);
        const margin = Math.min(SPIRAL_HALF - 200, Math.max(180, radius + 120));
        const limit = SPIRAL_HALF - margin;
        const playerPositions: { x: number; y: number }[] = [];
        for (const tank of this.players.values()) {
            if (tank.hash && !tank.deletionAnimation && tank.healthData.values.health > 0.0001) {
                playerPositions.push(tank.positionData.values);
            }
        }
        const isBoss = kind in catalog.bosses;
        const minDistSq = (x: number, y: number) => {
            if (!playerPositions.length) return Infinity;
            let best = Infinity;
            for (const p of playerPositions) {
                const d2 = (x - p.x) ** 2 + (y - p.y) ** 2;
                if (d2 < best) best = d2;
            }
            return best;
        };
        if (isBoss) {
            const bossMinSafe = Math.max(950, radius + 700);
            const bossMinSafeSq = bossMinSafe * bossMinSafe;
            const bossLimit = Math.max(400, SPIRAL_HALF - Math.max(450, radius + 350));
            if (minDistSq(0, 0) >= bossMinSafeSq) return { x: 0, y: 0 };
            let best = { x: 0, y: 0 }, bestScore = minDistSq(0, 0);
            let cx = 0, cy = 0;
            for (const p of playerPositions) { cx += p.x; cy += p.y; }
            if (playerPositions.length) { cx /= playerPositions.length; cy /= playerPositions.length; }
            const awayAngle = Math.atan2(-cy, -cx);
            const trySpot = (x: number, y: number): { x: number; y: number } | null => {
                const clx = Math.max(-bossLimit, Math.min(bossLimit, x));
                const cly = Math.max(-bossLimit, Math.min(bossLimit, y));
                const score = minDistSq(clx, cly);
                if (score > bestScore) { bestScore = score; best = { x: clx, y: cly }; }
                return score >= bossMinSafeSq ? { x: clx, y: cly } : null;
            };
            for (let i = 0; i < 16; i++) {
                const angle = awayAngle + (this.random() - 0.5) * Math.PI * 1.4;
                const dist = bossMinSafe + this.random() * Math.max(400, bossLimit - bossMinSafe);
                const ok = trySpot(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist);
                if (ok) return ok;
            }
            for (let i = 0; i < 24; i++) {
                const ok = trySpot((this.random() * 2 - 1) * bossLimit, (this.random() * 2 - 1) * bossLimit);
                if (ok) return ok;
            }
            return best;
        }
        const inner = Math.max(850, radius + 600);
        const outer = Math.max(inner + 950, 1800);
        const minSafeSq = inner * inner;
        let best = { x: 0, y: 0 }, bestScore = -1;
        if (near) {
            for (let i = 0; i < 8; i++) {
                const angle = this.random() * Math.PI * 2;
                const dist = 180 + this.random() * 180;
                const x = Math.max(-limit, Math.min(limit, near.x + Math.cos(angle) * dist));
                const y = Math.max(-limit, Math.min(limit, near.y + Math.sin(angle) * dist));
                const score = minDistSq(x, y);
                if (score >= minSafeSq) return { x, y };
                if (score > bestScore) { bestScore = score; best = { x, y }; }
            }
        }
        if (playerPositions.length > 0) {
            for (let i = 0; i < 24; i++) {
                const anchor = playerPositions[Math.floor(this.random() * playerPositions.length)];
                const angle = this.random() * Math.PI * 2;
                const dist = inner + this.random() * (outer - inner);
                const x = Math.max(-limit, Math.min(limit, anchor.x + Math.cos(angle) * dist));
                const y = Math.max(-limit, Math.min(limit, anchor.y + Math.sin(angle) * dist));
                const score = minDistSq(x, y);
                if (score >= minSafeSq) return { x, y };
                if (score > bestScore) { bestScore = score; best = { x, y }; }
            }
        }
        for (let i = 0; i < 24; i++) {
            const x = (this.random() * 2 - 1) * limit;
            const y = (this.random() * 2 - 1) * limit;
            const score = minDistSq(x, y);
            if (score >= minSafeSq) return { x, y };
            if (score > bestScore) { bestScore = score; best = { x, y }; }
        }
        return best;
    }

    private pickCrasherPackGroup(): Group {
        this.pruneGroupList();
        for (const group of this.crasherPackGroups) {
            if (group.members.length < SPIRAL_CRASHER_PACK_GROUP_SIZE) return group;
        }
        const created: Group = { members: [], cost: 0, ground: new Set(), persistent: true };
        this.crasherPackGroups.push(created);
        return created;
    }

    private pruneGroupList(): void {
        if (this.waveGroup.members.length) {
            this.waveGroup.members = this.waveGroup.members.filter(isLivingMob);
        }
        for (let i = this.crasherPackGroups.length - 1; i >= 0; i--) {
            const group = this.crasherPackGroups[i];
            group.members = group.members.filter(isLivingMob);
            if (group.members.length === 0) this.crasherPackGroups.splice(i, 1);
        }
    }

    private spawnDueMobs(tick: number): void {
        if (this.phase !== "wave" || this.pendingClear !== null || !this.pendingSpawns.length) return;
        const elapsed = tick - this.waveStartTick;
        while (
            this.pendingSpawns.length > 0 &&
            this.pendingSpawns[0].delay <= elapsed &&
            this.waveTargets.size < SPIRAL_MAX_WAVE_TARGETS &&
            this.mobs.size < SPIRAL_MAX_CONCURRENT_MOBS
        ) {
            const entry = this.pendingSpawns.shift()!;
            const packGroup = entry.kind === "crasherPack" ? this.pickCrasherPackGroup() : null;
            const near = packGroup && packGroup.members.length > 0 ? packGroup.members[0].positionData.values : undefined;
            const spot = this.chooseMobSpot(entry.kind, entry.rarity, near);
            const mob = this.spawnMob(entry.kind, entry.rarity, spot.x, spot.y);
            if (entry.hp !== 1) {
                const maxHp = Math.max(1, mob.healthData.values.maxHealth * entry.hp);
                mob.healthData.values.maxHealth = maxHp;
                mob.healthData.values.health = maxHp;
            }
            if (entry.kind === "sandWyrm") {
                const r = mob.physicsData.values.size;
                const angle = this.random() * Math.PI * 2;
                const len = catalog.wyrm.min + Math.floor(this.random() * (catalog.wyrm.max - catalog.wyrm.min + 1));
                const points: { x: number; y: number }[] = [];
                for (let i = 1; i < len; i++) {
                    const px = spot.x + i * 2.2 * r * Math.cos(angle);
                    const py = spot.y + i * 2.2 * r * Math.sin(angle);
                    if (Math.abs(px) >= SPIRAL_HALF - r - 40 || Math.abs(py) >= SPIRAL_HALF - r - 40) break;
                    points.push({ x: px, y: py });
                }
                if (points.length) mob.growTail(points);
            }
            const group = packGroup ?? this.waveGroup;
            mob.group = group;
            group.members.push(mob);
            this.waveTargets.add(mob);
        }
    }

    private pruneWaveTargets(): number {
        for (const mob of this.waveTargets) {
            if (!isLivingMob(mob)) this.waveTargets.delete(mob);
        }
        this.pruneGroupList();
        return this.waveTargets.size + this.pendingSpawns.length;
    }

    /**
     * Evaluates wave clear vs wipe once per tick after all collisions, entity ticks, and DoT ticks have resolved.
     * If all planned mobs die on the same tick that the last alive solo or party member falls, the clear wins.
     */
    private checkWaveProgress(): void {
        if (this.phase !== "wave" || this.pendingClear !== null || this.closed) return;
        const left = this.pruneWaveTargets();
        const connected = this.connectedActiveMembers();
        const alive = this.aliveMemberCount();
        if (left === 0 && connected.length > 0 && (alive > 0 || this.hadAliveInWave)) {
            this.onWaveCleared();
            return;
        }
        if (alive === 0) {
            this.triggerWipe();
            return;
        }
        this.hadAliveInWave = true;
        if (left !== this.lastSentLeft || this.stateDirty) {
            this.lastSentLeft = left;
            this.stateDirty = false;
            this.broadcastSpiralState();
        }
    }

    private onWaveCleared(): void {
        if (this.pendingClear !== null || this.closed) return;
        const clearedWave = this.currentWave;
        this.clearArenaEntities();
        this.stateDirty = false;
        this.lastSentLeft = 0;
        this.protectIntermissionTanks(this.game.tick);

        // Roll personal drops ONCE and freeze wave progression until DB settlement commits.
        const participants = this.activeMembers();
        const playerCount = Math.max(1, Math.min(4, participants.length));
        const grants: { owner: string; loot: SpiralLootItem[] }[] = participants.map(m => ({
            owner: m.accountId,
            loot: normalizeLoot(this.config.rules.rollWave(clearedWave, playerCount, this.random)),
        }));
        this.pendingClear = {
            wave: clearedWave,
            grants,
            attempts: 0,
            nextRetryAt: 0,
            firstFailedAt: 0,
            notified: false,
        };
        this.tryCommitWaveClear(this.clock());
    }

    private tryCommitWaveClear(now: number): void {
        const pending = this.pendingClear;
        if (!pending || this.closed || now < pending.nextRetryAt) return;
        let results: Map<string, { best: number }>;
        try {
            results = this.config.accounts.recordSpiralWaveClear(this.config.runId, pending.wave, pending.grants);
        } catch (err) {
            pending.attempts++;
            if (!pending.firstFailedAt) pending.firstFailedAt = now;
            const backoff = Math.min(
                SPIRAL_SETTLE_MAX_BACKOFF_MS,
                this.settleRetryMs * (1 << Math.min(4, pending.attempts - 1))
            );
            pending.nextRetryAt = now + backoff;
            console.warn("Spiral wave reward settlement failed; freezing wave progression for throttled retry", err);

            if (pending.attempts >= SPIRAL_SETTLE_MIN_ATTEMPTS && now - pending.firstFailedAt >= this.settleGiveUpMs) {
                this.pendingClear = null;
                this.triggerOver("failed", false);
                return;
            }
            if (!pending.notified) {
                pending.notified = true;
                this.broadcastSpiralState(false, "failed");
            }
            return;
        }

        const lootByOwner = new Map(pending.grants.map(g => [g.owner, g.loot]));
        for (const m of this.orderedMembers) {
            const res = results.get(m.accountId);
            if (!res) continue;
            m.best = Math.max(m.best, res.best);
            m.pendingLoot = lootByOwner.get(m.accountId) ?? [];
        }
        this.recomputeMaxStart();
        this.pendingClear = null;
        if (this.phase === "over" || this.activeMembers().length === 0) return;

        // Keep post-commit wave transition isolated from the DB retry catch so an unexpected error
        // after settlement never re-enters DB backoff or stalls the room at left=0.
        try {
            this.finishWaveClear(pending.wave);
        } catch (err) {
            console.warn("Spiral post-commit wave transition failed; ending run cleanly", err);
            this.triggerOver("failed", true);
        }
    }

    private finishWaveClear(clearedWave: number): void {
        // Auto-revive all dead connected members and reapply run perks cleanly.
        this.suppressingStateBroadcast = true;
        try {
            for (const m of this.connectedActiveMembers()) {
                const aliveTank = m.client ? this.activeTank(m.client) : undefined;
                if (!aliveTank) {
                    this.spawnMemberNow(m);
                } else {
                    this.config.rules.applyPicks(aliveTank, m.picks);
                }
            }
        } finally {
            this.suppressingStateBroadcast = false;
        }
        this.protectIntermissionTanks(this.game.tick);

        const nextTargetPicks = Math.max(this.targetPicks, Math.floor(this.config.rules.pickCount(clearedWave) || 0));
        this.targetPicks = nextTargetPicks;
        this.upcomingWave = clearedWave + 1;
        const needPick = this.activeMembers().some(m => m.picks.length < this.targetPicks);
        if (needPick && this.beginPickTurn(clearedWave, true, false)) return;
        this.startWave(clearedWave + 1, true);
    }

    private recomputeMaxStart(): void {
        const active = this.activeMembers();
        if (!active.length) return;
        const minBest = Math.min(...active.map(m => m.best));
        const options = validStartWaves(this.config.rules, minBest);
        this.maxStart = options[options.length - 1] ?? 1;
    }

    private triggerWipe(): void {
        this.triggerOver("wiped", false);
    }

    private triggerOver(reason: "wiped" | "failed", includeLoot = false): void {
        if (this.phase === "over" || this.closed) return;
        this.pickCatchup = false;
        this.clearArenaEntities();
        this.game.clientsAwaitingSpawn.clear();
        this.phase = "over";
        this.overReason = reason;
        this.stateDirty = false;
        this.overDeadline = this.clock() + this.overTimeoutMs;
        for (const m of this.orderedMembers) {
            const client = m.client;
            const tank = m.tank ?? (client ? this.players.get(client) ?? null : null);
            if (tank && tank.hash && !tank.deletionAnimation) {
                tank.destroy(false);
            }
            m.tank = null;
            m.alive = false;
            m.choices = null;
            m.pendingTurn = 0;
            if (client) {
                this.players.delete(client);
                this.beacons?.changed(client);
                if (client.camera) {
                    client.camera.cameraData.flags &= ~CameraFlags.showingDeathStats;
                    client.camera.cameraData.flags |= CameraFlags.gameWaitingStart;
                    client.camera.spectatee = null;
                }
            }
            if (!client && !m.left) {
                this.releaseMember(m, false);
            }
        }
        if (this.connectedActiveMembers().length === 0) {
            this.closeRoom();
            return;
        }
        this.broadcastSpiralState(includeLoot, reason);
    }

    private clearArenaEntities(): void {
        this.clearingArena = true;
        try {
            this.pendingSpawns.length = 0;
            this.waveTargets.clear();
            this.tombstones.clear();
            for (let pass = 0; pass < 6 && (this.mobs.size > 0 || this.ground.size > 0); pass++) {
                for (const mob of [...this.mobs]) {
                    if (mob.hash) mob.destroy(false);
                }
                for (const g of [...this.ground]) {
                    if (g.hash) g.destroy(false);
                }
            }
            this.mobs.clear();
            this.ground.clear();
            this.tombstones.clear();
            this.interference.clear();

            // Sweep entity table for stray summons, ground hazards, thrown shields, and enemy projectiles.
            const inner = this.game.entities.inner;
            for (let id = 0, lastId = this.game.entities.lastId; id <= lastId; id++) {
                const ent = inner[id];
                if (!ent || ent.hash === 0) continue;
                if (
                    ent instanceof Mob ||
                    ent instanceof Ground ||
                    (LivingEntity.isLive(ent) && ent.isProjectile() && ent.relationsData.values.team !== this.team) ||
                    (ObjectEntity.isObject(ent) && ent.relationsData.values.team === this)
                ) {
                    ent.destroy(false);
                }
            }

            // Remove all residual Dendro Cores so delayed Bloom/Burgeon/Hyperbloom ruptures never spill into intermission.
            clearElementWorld(this.game);

            for (let i = this.game.activeTethers.length - 1; i >= 0; i--) {
                const t = this.game.activeTethers[i];
                const sourceIsMob = Entity.exists(t.source) && ((t.source.entityTags & EntityTags.isMob) !== 0);
                const targetIsMob = Entity.exists(t.target) && ((t.target.entityTags & EntityTags.isMob) !== 0);
                if (
                    !Entity.exists(t.source) ||
                    t.source.deletionAnimation ||
                    !isTankEntity(t.source) ||
                    sourceIsMob ||
                    !Entity.exists(t.target) ||
                    t.target.deletionAnimation ||
                    targetIsMob
                ) {
                    this.game.activeTethers.splice(i, 1);
                }
            }
            this.waveGroup = { members: [], cost: 0, ground: new Set(), persistent: true };
            this.crasherPackGroups.length = 0;
            this.lastRadarSig = "";
            this.syncBossBars();
        } finally {
            this.clearingArena = false;
        }
    }

    private syncBossBars(): void {
        const bars: ZoneBar[] = [];
        for (const mob of this.waveTargets) {
            if (mob.isBoss && isLivingMob(mob)) {
                bars.push({
                    kind: mob.kind,
                    rarity: mob.rarity,
                    phase: mob.phase,
                    hp: mob.healthData.health,
                    max: mob.healthData.maxHealth,
                });
            }
        }
        const payload = JSON.stringify(bars);
        if (payload === this.lastSpiralBars) return;
        this.lastSpiralBars = payload;
        this.game.broadcast().u8(ClientBound.ZoneBoss).stringNT(payload).send();
    }

    private pickSpectatee(viewer: Client): TankBody | null {
        for (const m of this.orderedMembers) {
            if (m.left || !m.client || m.client === viewer || m.client.terminated) continue;
            const tank = this.activeTank(m.client);
            if (tank) return tank;
        }
        return null;
    }

    private updateSpectators(): void {
        for (const m of this.orderedMembers) {
            if (m.left || m.alive || !m.client || m.client.terminated || !m.client.camera) continue;
            const current = m.client.camera.spectatee;
            if (current && isTankEntity(current) && current.hash && !current.deletionAnimation && current.healthData.values.health > 0.0001) {
                continue;
            }
            m.client.camera.spectatee = this.pickSpectatee(m.client);
        }
    }

    private buildMembersView(viewer: MemberState): SpiralState["members"] {
        const list = this.activeMembers();
        const source = list.includes(viewer) ? list : [...list, viewer];
        return source.map(m => ({
            name: m.name,
            ready: this.phase === "waiting"
                ? m.client !== null && !m.client.terminated && m.arrived && m.spawned && m.alive
                : this.phase === "pick"
                    ? m.choices === null
                    : this.phase === "wave",
            alive: m.alive,
            self: m.accountId === viewer.accountId,
        }));
    }

    private isRadarVisibleMob(mob: Mob, tick: number): boolean {
        if (!isLivingMob(mob) || !mob.countsAsKill() || mob.isPhased()) return false;
        if (!mob.isAutoAimTargetable() || hasAnyStealthEffect(mob) || mob.styleData.values.opacity <= 0.5) return false;
        if (mob.fog?.tick === tick) return false;
        return true;
    }

    private collectRadarMarks(tick: number): { x: number; y: number; boss?: boolean }[] {
        if (this.phase !== "wave" || this.pendingClear !== null) return [];
        const totalLeft = this.waveTargets.size + this.pendingSpawns.length;
        if (totalLeft <= 0 || totalLeft > SPIRAL_RADAR_MAX_TARGETS || this.waveTargets.size === 0) return [];
        const marks: { x: number; y: number; boss?: boolean }[] = [];
        for (const mob of this.waveTargets) {
            if (!this.isRadarVisibleMob(mob, tick)) continue;
            const x = Math.round(mob.positionData.values.x / SPIRAL_RADAR_GRID) * SPIRAL_RADAR_GRID;
            const y = Math.round(mob.positionData.values.y / SPIRAL_RADAR_GRID) * SPIRAL_RADAR_GRID;
            marks.push(mob.isBoss ? { x, y, boss: true } : { x, y });
        }
        marks.sort((a, b) => a.x - b.x || a.y - b.y || Number(!!b.boss) - Number(!!a.boss));
        return marks;
    }

    private radarSignature(marks: readonly { x: number; y: number; boss?: boolean }[]): string {
        if (!marks.length) return "";
        let blindMask = 0;
        for (let i = 0; i < this.orderedMembers.length; i++) {
            const m = this.orderedMembers[i];
            if (!m.left && m.tank?._effects?.summary.isBlinded) blindMask |= 1 << i;
        }
        return `${blindMask}|${marks.map(m => `${m.x},${m.y},${m.boss ? 1 : 0}`).join(";")}`;
    }

    private syncRadarMarks(tick: number): void {
        const marks = this.collectRadarMarks(tick);
        const sig = this.radarSignature(marks);
        if (sig === this.lastRadarSig) return;
        this.lastRadarSig = sig;
        this.broadcastSpiralState();
    }

    private buildStateFor(
        member: MemberState,
        includeLoot: boolean,
        reason?: SpiralState["reason"],
        marksOverride?: readonly { x: number; y: number; boss?: boolean }[]
    ): SpiralState {
        const now = this.clock();
        const state: SpiralState = {
            phase: this.phase,
            best: member.best,
            maxStart: this.maxStart,
            wave: this.currentWave,
            leader: member.accountId === this.config.leaderId,
            unlocked: true,
            members: this.buildMembersView(member),
            picks: [...member.picks],
        };
        if (this.phase === "waiting") {
            state.ms = Math.max(0, this.waitingDeadline - now);
        } else if (this.phase === "wave") {
            state.left = this.waveTargets.size + this.pendingSpawns.length;
            if (!reason && this.pendingClear?.notified) state.reason = "failed";
            if (!member.tank?._effects?.summary.isBlinded) {
                const marks = marksOverride ?? this.collectRadarMarks(this.game.tick);
                if (marks.length > 0) {
                    state.marks = marks.map(m => (m.boss ? { x: m.x, y: m.y, boss: true } : { x: m.x, y: m.y }));
                }
            }
        } else if (this.phase === "pick") {
            state.ms = Math.max(0, this.pickDeadline - now);
            state.turn = member.pendingTurn || this.pickTurn;
            state.catchup = this.pickCatchup;
            if (member.choices && member.choices.length > 0) state.choices = [...member.choices];
        } else if (this.phase === "over") {
            state.ms = Math.max(0, this.overDeadline - now);
            state.reason = reason ?? this.overReason;
        }
        if (includeLoot && member.pendingLoot && member.pendingLoot.length > 0) {
            state.loot = member.pendingLoot.map(item => ({ ...item }));
            member.pendingLoot = null;
        }
        if (reason && !state.reason) state.reason = reason;
        return state;
    }

    private sendStateTo(
        member: MemberState,
        includeLoot = false,
        reason?: SpiralState["reason"],
        marksOverride?: readonly { x: number; y: number; boss?: boolean }[]
    ): void {
        const client = member.client;
        if (!client || client.terminated || !client.ws) return;
        client.send(encodeSpiralPacket(this.buildStateFor(member, includeLoot, reason, marksOverride)));
    }

    private broadcastSpiralState(includeLoot = false, reason?: SpiralState["reason"]): void {
        const marks = this.phase === "wave" ? this.collectRadarMarks(this.game.tick) : undefined;
        if (marks !== undefined) this.lastRadarSig = this.radarSignature(marks);
        for (const m of this.orderedMembers) {
            if (m.left || !m.client || m.client.terminated || !m.client.ws) continue;
            this.sendStateTo(m, includeLoot, reason, marks);
        }
    }

    private sendSpiralSquad(client: Client): void {
        if (client.terminated || !client.ws) return;
        const active = this.inSquad(client);
        const markers: SquadUpdate["markers"] = [];
        for (const peer of this.group(client)) {
            if (peer === client) continue;
            const tank = this.activeTank(peer);
            if (!tank || !peer.camera) continue;
            const rawBeacon = this.beacons?.state(peer);
            // Omit `ready` (Homecoming respawn) inside Spiral so no client beacon-respawn bypass is advertised.
            const beacon = rawBeacon ? { range: rawBeacon.range } : undefined;
            markers.push({
                id: peer.camera.id,
                name: tank.nameData.name,
                x: Math.round(tank.positionData.x),
                y: Math.round(tank.positionData.y),
                health: tank.healthData.health / tank.healthData.maxHealth,
                build: tank.currentTank,
                ...(beacon && { beacon }),
            });
        }
        const ownBeacon = active ? this.beacons?.state(client) : undefined;
        const data: SquadUpdate = {
            active,
            size: this.activeMembers().length,
            away: [],
            markers,
            ...(ownBeacon && { beacon: { range: ownBeacon.range } }),
            events: [],
        };
        const json = JSON.stringify(data);
        if (this.spiralSquadSent.get(client) === json) return;
        this.spiralSquadSent.set(client, json);
        client.send(new Writer().u8(ClientBound.Squad).stringNT(json).write());
    }

    private reportSpiralSquads(now: number): void {
        if (now < this.spiralNextReport) return;
        this.spiralNextReport = now + SIGN_MS;
        const playing = this.connectedActiveMembers().map(m => m.accountId);
        if (!playing.length) return;
        try {
            this.config.accounts.squads.report("fields", playing, []);
        } catch (err) {
            console.warn("Spiral squad heartbeat failed", err);
        }
    }

    /** Called both by tick() and by SpiralManager.sweep() so empty rooms never leak or stall. */
    public sweep(now = this.clock()): void {
        if (this.closed) return;
        if (this.pendingClear) {
            this.tryCommitWaveClear(now);
            if (this.closed) return;
        }

        // Expire members who disconnected for longer than disconnectGraceMs.
        let expiredAny = false;
        for (const m of this.orderedMembers) {
            if (m.left || m.client || m.disconnectedAt === null) continue;
            if (now - m.disconnectedAt >= this.disconnectGraceMs) {
                this.releaseMember(m, false);
                expiredAny = true;
            }
        }
        if (expiredAny) {
            if (this.activeMembers().length === 0) {
                this.closeRoom();
                return;
            }
            if (this.phase === "pick") this.checkPickAdvance();
            else if (this.phase === "wave" && !this.pendingClear) this.checkWaveProgress();
            else this.broadcastSpiralState();
        }

        if (this.phase === "waiting" && now >= this.waitingDeadline) {
            this.tryFinishWaiting();
            if (this.closed) return;
        }
        if (this.phase === "pick" && now >= this.pickDeadline) {
            this.finishPickTimeout();
            if (this.closed) return;
        }
        if (this.phase === "over" && now >= this.overDeadline) {
            const returnReason = this.overReason === "failed" || this.overReason === "cancelled"
                ? this.overReason
                : undefined;
            let sentReturn = false;
            for (const m of this.orderedMembers) {
                if (!m.returned && m.client && !m.client.terminated && m.client.ws) {
                    this.handleLeaveOrReturn(m, returnReason);
                    sentReturn = true;
                } else if (!m.left) {
                    this.releaseMember(m, false);
                }
            }
            if (sentReturn && !this.closed && this.game.clients.size > 0) {
                this.overDeadline = Math.max(this.overDeadline, now + 5_000);
                return;
            }
            this.closeRoom();
            return;
        }

        if (this.game.clients.size === 0) {
            if (this.emptySince === null) this.emptySince = now;
            if (this.phase === "over" || this.activeMembers().length === 0 || (this.phase !== "waiting" && now - this.emptySince >= this.emptyCloseMs)) {
                this.closeRoom();
            }
        } else {
            this.emptySince = null;
        }
    }

    public closeRoom(): void {
        if (this.closed) return;
        this.closed = true;
        if (this.pendingClear) {
            try {
                this.config.accounts.recordSpiralWaveClear(this.config.runId, this.pendingClear.wave, this.pendingClear.grants);
            } catch (err) {
                console.warn("Final Spiral settlement attempt failed on room close", err);
            }
            this.pendingClear = null;
        }
        this.clearArenaEntities();
        for (const m of this.orderedMembers) {
            if (!m.left) {
                m.left = true;
                this.config.onReleaseAccount(m.accountId);
            }
        }
        for (const client of [...this.game.clients]) {
            const ws = client.ws;
            client.ws = null;
            client.terminate();
            try {
                if (ws?.end) ws.end(1000, "spiral_closed");
                else ws?.close();
            } catch { /* Socket may already be closed. */ }
        }
        this.game.clients.clear();
        this.game.onClientRemoved = null;
        this.game.onKillAttributed = null;
        this.game.shutdown();
        this.players.clear();
        this.visits.clear();
        this.targets.length = 0;
        this.roster.clear();
        this.orderedMembers.length = 0;
        this.beacons = undefined;
        this.config.onClosed();
    }

    public override tick(tick: number): void {
        if (this.closed) return;
        this.manageCountdown();
        this.reconcilePlayerDeaths();

        this.targets = [];
        for (const tank of this.players.values()) {
            if (!tank.hash || tank.deletionAnimation) continue;
            this.targets.push(tank);
            for (const unit of tank.activeDeployables) {
                if (unit.isPhantomDecoy) this.targets.push(unit as unknown as LivingEntity);
            }
        }

        if (this.pendingClear) {
            this.protectIntermissionTanks(tick);
            this.tryCommitWaveClear(this.clock());
            if (this.closed) return;
        } else if (this.isIntermission()) {
            this.protectIntermissionTanks(tick);
        } else if (this.phase === "wave") {
            for (const tank of this.players.values()) {
                if (tank.hash && !tank.deletionAnimation && tank.healthData.values.health > 0.0001) {
                    this.config.rules.tickPicks(tank, tick);
                }
            }
            this.spawnDueMobs(tick);
            this.syncBossBars();
        }

        if (tick % 5 === 0) {
            this.updateSpectators();
            this.beacons?.refresh();
            for (const client of this.game.clients) this.sendSpiralSquad(client);
            this.sweep(this.clock());
        }
        if (tick % 25 === 0) {
            if (this.phase === "wave" && !this.pendingClear) this.syncRadarMarks(tick);
            this.reportSpiralSquads(this.clock());
            for (const client of this.players.keys()) {
                if ((tick + (client.camera?.id ?? 0)) % 50 === 0) this.refreshGear(client);
            }
        }
    }
}
