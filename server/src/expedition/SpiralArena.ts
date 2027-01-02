import { SERVER_TPS, combatLevel, powerRating, type CompactLoadout } from "../../../shared/src";
import { EXPEDITION as catalog, isRoundSpecies, mobRadius, pool, type Species, type Trait } from "../../../shared/src/catalog/expedition";
import { SPIRAL_XP_RATE, isSpiralBossWave } from "../../../shared/src/catalog/spiral";
export { SPIRAL_XP_RATE };
import type { WeaponId } from "../../../shared/src/catalog/weapons";
import { DomeGrid } from "../../../shared/src/domes";
import type { Drop, SquadUpdate, ZoneBar, ZoneState } from "../../../shared/src/expedition";
import type { Area, Biome, LayeredMap, WallMaterial } from "../../../shared/src/layeredMap";
import type { SpiralAction, SpiralProgress, SpiralState } from "../../../shared/src/spiral";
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
import type { BankedDrop } from "./Loot";
import { Mob } from "./Mob";
import type { Group } from "./Population";
import {
    COLOSSEUM_EXCLUSIVE_IDS,
    rollSpiralBossGuns,
    waveAdvanceThreshold,
    waveBatchInterval,
    waveDeadlineTicks,
} from "./SpiralRules";

export const SPIRAL_ARENA_SIZE = 6000;
const SPIRAL_HALF = SPIRAL_ARENA_SIZE / 2;
const SPIRAL_CELL_SIZE = 500;
const SPIRAL_GRID_CELLS = SPIRAL_ARENA_SIZE / SPIRAL_CELL_SIZE;
// Pause spawns near the 8192-slot room limit so EntityManager.add() never throws OOEI and crashes Fields.
export const SPIRAL_ENTITY_SLOT_GUARD = 6000;
/** With so few slots left nothing more spawns whoever holds the others, as running out ends the process. */
const SPIRAL_ENTITY_SLOT_RESERVE = 256;
export const SPIRAL_MAX_TOP_BARS = 2;
export const SPIRAL_RADAR_MAX_TARGETS = 5;
const SPIRAL_RADAR_GRID = 50;
const SPIRAL_TICK_MS = Math.round(1000 / SERVER_TPS);
const SPIRAL_STATE_INTERVAL_TICKS = Math.max(1, Math.round(SERVER_TPS / 5));
const SPIRAL_REVIVE_CLEARANCE = 700;
const SPIRAL_CRASHER_PACK_GROUP_SIZE = 5;
const SPIRAL_SPOT_ATTEMPTS = 24;
const SPIRAL_SPOT_GRID_STEPS = 7;
const SPIRAL_SUPER_SEPARATION = 120;
const SPIRAL_BOSS_CENTER_LIMIT = 1350;
export const SPIRAL_ENTRY_TIMEOUT_MS = 15_000;
export const SPIRAL_PICK_TIMEOUT_MS = 20_000;
export const SPIRAL_OVER_TIMEOUT_MS = 60_000;
export const SPIRAL_DISCONNECT_GRACE_MS = 30_000;
export const SPIRAL_EMPTY_CLOSE_MS = 15_000;
export const SPIRAL_SETTLE_RETRY_MS = 250;
export const SPIRAL_SETTLE_MAX_BACKOFF_MS = 2_000;
export const SPIRAL_SETTLE_GIVEUP_MS = 15_000;
const SPIRAL_SETTLE_MIN_ATTEMPTS = 6;
const SPIRAL_XP_RETRY_MS = 1_000;

/** Integer XP granted for one Deep Spiral planned-mob kill at `rarity` and `xpMultiplier` (normal 1, elite 3, Boss 20). */
export function spiralMobXp(rarity: number, xpMultiplier: number): number {
    const base = catalog.xp[rarity];
    if (!base || base <= 0 || !Number.isFinite(xpMultiplier) || xpMultiplier <= 0) return 0;
    return Math.max(1, Math.round(base * xpMultiplier * SPIRAL_XP_RATE));
}

export interface SpiralWaveEntry {
    readonly kind: Species;
    readonly rarity: number;
    readonly hp: number;
    readonly delay: number;
    readonly loot?: number;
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
    killedBy: string;
    left: boolean;
    returned: boolean;
    disconnectedAt: number | null;
    picks: string[];
    pendingTurn: number;
    choices: string[] | null;
    readonly bankedLoot: Map<string, { kind: string; rarity: number; count: number }>;
    pendingXp: number;
    creditedXp: number;
}

interface PendingSpawnEntry {
    readonly kind: Species;
    readonly rarity: number;
    readonly hp: number;
    delay: number;
    readonly loot?: number;
}

interface PendingGrantItem {
    readonly kind: WeaponId;
    readonly rarity: number;
    readonly count: number;
}

/**
 * Frozen wave-clear settlement payload: captures remaining unbanked ground and offline drops
 * once per cleared wave and retains them intact until `AccountStore.recordSpiralWaveClear`
 * commits (or prolonged failure aborts the run cleanly).
 */
interface PendingClear {
    readonly wave: number;
    readonly carryOver: boolean;
    readonly allDeadOnClear: boolean;
    readonly grants: { owner: string; name: string; loot: PendingGrantItem[] }[];
    readonly sweptByClient: Map<Client, Drop[]>;
    attempts: number;
    nextRetryAt: number;
    firstFailedAt: number;
    notified: boolean;
}

type IslandPhase = "waiting" | "wave" | "pick" | "over";

const SPIRAL_AREA: Area = { biome: "meadow", difficulty: 6, density: 0 };
const SPIRAL_LAYERED_MAP: LayeredMap = {
    size: SPIRAL_GRID_CELLS,
    waves: 0,
    biomes: ["meadow"],
    walls: ["rock"],
    areas: [SPIRAL_AREA],
    mobs: {},
    lakes: [],
    entrance: [6, 6],
    checkpoints: [],
    portals: [],
    boss: { area: 0, col: 6, row: 6, radius: SPIRAL_HALF },
    shape: `.${SPIRAL_GRID_CELLS * SPIRAL_GRID_CELLS}`,
    biome: `a${SPIRAL_GRID_CELLS * SPIRAL_GRID_CELLS}`,
    wall: `a${SPIRAL_GRID_CELLS * SPIRAL_GRID_CELLS}`,
    area: `a${SPIRAL_GRID_CELLS * SPIRAL_GRID_CELLS}`,
};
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
        map: SPIRAL_LAYERED_MAP,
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

function mergeDropsToLoot(items: readonly Pick<Drop, "kind" | "rarity">[]): PendingGrantItem[] {
    const merged = new Map<string, { kind: WeaponId; rarity: number; count: number }>();
    for (const item of items) {
        if (!item || typeof item.kind !== "string" || !item.kind) continue;
        if (!Number.isInteger(item.rarity) || item.rarity < 0 || item.rarity > 6) continue;
        const key = `${item.kind}:${item.rarity}`;
        const prev = merged.get(key);
        if (prev) prev.count += 1;
        else merged.set(key, { kind: item.kind, rarity: item.rarity, count: 1 });
    }
    return [...merged.values()].sort(
        (a, b) => b.rarity - a.rarity || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0)
    );
}

export function validStartWaves(rules: Pick<SpiralRulesAdapter, "startWaves">, best: number): number[] {
    const safeBest = Number.isFinite(best) ? Math.max(0, Math.floor(best)) : 0;
    const raw = rules.startWaves(safeBest);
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
    private wavePlanTotal = 0;
    private waveFullClear = false;
    private waveDeadlineTick = Infinity;
    private waveAdvanceThreshold = 0;
    private waveSpawnCompleteTick: number | null = null;
    private hadAliveInWave = false;
    private pendingSpawns: PendingSpawnEntry[] = [];
    private readonly waveTargets = new Set<Mob>();
    private readonly rewardedMobs = new WeakSet<Mob>();
    private readonly mobLootShare = new WeakMap<Mob, number>();
    private waveRetryDelay = 150;
    private readonly spotPlayerBuf: { x: number; y: number }[] = [];
    private readonly spotMobCoords: number[] = [];
    private readonly spotSuperCoords: number[] = [];
    private waveGroup: Group = { members: [], cost: 0, ground: new Set(), persistent: true };
    private readonly crasherPackGroups: Group[] = [];
    private lastWaveStateTick = -SPIRAL_STATE_INTERVAL_TICKS;
    private lastSentLeft = -1;
    private lastSentSpawned = -1;
    private lastSentClearReady = false;
    private lastFieldSig = "";
    private lastRadarSig = "";
    private lastSpiralBars = "[]";
    private hasDeferredSpiralBars = false;
    private readonly spiralBarsSent = new WeakMap<Client, string>();
    private spiralNextReport = 0;
    private nextSweepLootRetryAt = 0;
    private nextXpRetryAt = 0;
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
        this.loot.neverDiscard = true;
        this.loot.onSaved = (items) => this.handleLootSaved(items);
    }

    public configure(config: SpiralRoomConfig): void {
        this.config = config;
        this.clock = config.clock ?? Date.now;
        this.random = config.random ?? Math.random;
        if (config.random) this.roll = config.random;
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
        this.nextSweepLootRetryAt = 0;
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
                killedBy: "",
                left: false,
                returned: false,
                disconnectedAt: null,
                picks: [],
                pendingTurn: 0,
                choices: null,
                bankedLoot: new Map(),
                pendingXp: 0,
                creditedXp: 0,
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

    /** Per-mob Super loot share (0..1, excluding squad HP scaling); defaults to 1 for non-scaled mobs. */
    public lootShareOf(mob: Mob): number {
        return this.mobLootShare.get(mob) ?? 1;
    }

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
        return this.phase === "waiting" || this.phase === "pick" || (this.pendingClear !== null && !this.pendingClear.carryOver);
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

    public override replaceMob(old: Mob, body: Mob) {
        super.replaceMob(old, body);
        if (this.waveTargets.delete(old)) this.waveTargets.add(body);
    }

    public override spawnMob(kind: Species, rarity: number, x: number, y: number, traits?: Trait[]): Mob {
        const mob = super.spawnMob(kind, rarity, x, y, traits);
        if (this.clearingArena && mob.hash) {
            mob.destroy(false);
        } else if (!isRoundSpecies(kind) && (rarity === 6 || rarity === 7)) {
            mob.scaleBodyHealth(1 / catalog.highRarityHp[rarity]);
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
    public override announce(): void {}

    private clampToIsland(spot: { x: number; y: number }): { x: number; y: number } {
        const limit = SPIRAL_HALF - 40;
        return {
            x: Math.max(-limit, Math.min(limit, spot.x)),
            y: Math.max(-limit, Math.min(limit, spot.y)),
        };
    }

    private handleLootSaved(items: readonly BankedDrop[]): void {
        let updatedOver = false;
        for (const item of items) {
            const member = this.roster.get(item.owner);
            if (!member) continue;
            this.recordBankedLoot(member, item.kind, item.rarity, 1);
            if (this.phase === "over") updatedOver = true;
        }
        if (updatedOver && !this.closed && !this.suppressingStateBroadcast) {
            this.broadcastSpiralState();
        }
    }

    private recordBankedLoot(member: MemberState, kind: string, rarity: number, count: number): void {
        if (!kind || !Number.isInteger(rarity) || rarity < 0 || rarity > 6 || !Number.isSafeInteger(count) || count <= 0) return;
        const key = `${kind}:${rarity}`;
        const prev = member.bankedLoot.get(key);
        if (prev) prev.count += count;
        else member.bankedLoot.set(key, { kind, rarity, count });
    }

    private serializeBankedLoot(member: MemberState): SpiralLootItem[] {
        return [...member.bankedLoot.values()]
            .map(item => ({ kind: item.kind, rarity: item.rarity, count: item.count }))
            .sort((a, b) => b.rarity - a.rarity || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
    }

    private hasPendingXp(): boolean {
        for (const m of this.orderedMembers) {
            if (m.pendingXp > 0) return true;
        }
        return false;
    }

    /**
     * Batches pending Spiral XP into SQLite via `AccountStore.saveRewards` (without bestiary kills or story counts).
     * Leaves `pendingXp` untouched on failure so retries never lose or duplicate earned XP.
     */
    private flushPendingXp(now = this.clock(), force = false): boolean {
        if (!force && now < this.nextXpRetryAt) return false;
        const membersWithXp: MemberState[] = [];
        const batch: [string, number][] = [];
        for (const m of this.orderedMembers) {
            if (m.pendingXp > 0) {
                membersWithXp.push(m);
                batch.push([m.locked.unitId, m.pendingXp]);
            }
        }
        if (!batch.length) {
            this.nextXpRetryAt = 0;
            return true;
        }
        try {
            const credited = this.config.accounts.saveRewards([], batch);
            let updatedOver = false;
            for (const m of membersWithXp) {
                m.pendingXp = 0;
                const gained = credited.get(m.locked.unitId) ?? 0;
                if (gained > 0) {
                    m.creditedXp += gained;
                    if (this.phase === "over") updatedOver = true;
                }
            }
            this.nextXpRetryAt = 0;
            if (updatedOver && !this.closed && !this.suppressingStateBroadcast) {
                this.broadcastSpiralState();
            }
            return true;
        } catch (err) {
            this.nextXpRetryAt = now + SPIRAL_XP_RETRY_MS;
            console.warn("Saving Spiral XP failed; retaining pending XP for retry", err);
            return false;
        }
    }

    /**
     * Rolls in-run ground drops and queues 30% overworld XP on each counted wave-target kill without kill-book,
     * story, or Super broadcasts. Reuses `Loot.rollFor` / `pool` / `dropRule` with no damage threshold;
     * rarity-7 mobs roll ONCE per member (`this.roll() < lootShareOf(mob) ? 7 : 6`) for both drops and XP;
     * dead and grace-period offline members receive both drops and XP on their locked core unit;
     * mobs whose filtered drop pool is empty still award XP; Boss bodies on Boss waves add phased Spiral guns at min(6, rarity).
     */
    public override reward(mob: Mob): void {
        if (this.closed || this.clearingArena || this.phase !== "wave" || (this.pendingClear !== null && !this.pendingClear.carryOver)) return;
        if (!mob.countsAsKill() || !this.waveTargets.has(mob) || this.rewardedMobs.has(mob)) return;
        const rawEntry = pool(mob.rewardBody.kind);
        if (!rawEntry) return;
        this.rewardedMobs.add(mob);

        const weapons = rawEntry.weapons.filter(w => !COLOSSEUM_EXCLUSIVE_IDS.has(w));
        const entry = weapons.length === rawEntry.weapons.length && !rawEntry.exclusive
            ? rawEntry
            : { rule: rawEntry.rule, weapons };
        const bossWave = mob.isBoss && isSpiralBossWave(this.currentWave);
        const canDrop = entry.weapons.length > 0 || bossWave;

        const bossGunRarity = Math.min(6, Math.max(0, mob.rarity));
        const isSuper = mob.rarity === 7;
        const superShare = isSuper ? this.lootShareOf(mob) : 0;
        const mobSpot = this.clampToIsland(mob.positionData.values);
        const xpMult = entry.rule.xpMultiplier;

        for (const member of this.activeMembers()) {
            const rewardRarity = isSuper ? (this.roll() < superShare ? 7 : 6) : bossGunRarity;
            const xpGain = spiralMobXp(rewardRarity, xpMult);
            if (xpGain > 0) member.pendingXp += xpGain;
            if (!canDrop) continue;

            const extra = bossWave ? rollSpiralBossGuns(this.currentWave, bossGunRarity, this.roll) : undefined;
            const client = member.client;
            if (client && !client.terminated) {
                const tank = member.alive ? this.activeTank(client) : undefined;
                if (tank) {
                    const spot = this.clampToIsland(mob.lootSpot(tank));
                    this.loot.rollFor(client, mob, entry, [], spot, this.roll, { damage: Infinity, size: 1, near: true }, extra, rewardRarity);
                } else {
                    this.loot.rollFor(client, mob, entry, [], mobSpot, this.roll, { damage: Infinity, size: 1, near: false }, extra, rewardRarity);
                }
            } else {
                this.loot.rollForOffline(member.accountId, mob, entry, this.roll, extra, rewardRarity);
            }
        }
    }
    protected override updateBoss(): void {}
    public override updateSquad(): void {}
    public override inviteToSquad(): void {}
    public override inviteToSquadByName(): void {}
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
        if (this.phase === "wave") {
            if (this.pendingClear) {
                if (this.pendingClear.carryOver) {
                    this.checkCarryOverRetryProgress();
                }
            } else {
                this.checkWaveProgress();
            }
            this.flushWaveStateIfDue(this.game.tick);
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
                    power: powerRating(member.locked.level, weapons),
                    ownedId: member.locked.loadoutId,
                    unitId: unit.id,
                    level: combatLevel(member.locked.level),
                    temper: unit.temper ?? 0,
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
                const level = combatLevel(member.locked.level);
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

    private choosePlayerReviveSpot(member: MemberState): { x: number; y: number } {
        const base = this.spawnSlotPosition(member);
        const hazards: { x: number; y: number; r: number }[] = [];
        for (const mob of this.mobs) {
            if (!isLivingMob(mob)) continue;
            const pos = mob.positionData.values;
            hazards.push({ x: pos.x, y: pos.y, r: mob.physicsData.values.size });
        }
        if (hazards.length === 0) return base;

        const limit = SPIRAL_HALF - 260;
        const clearance = (x: number, y: number): number => {
            let best = Infinity;
            for (let i = 0; i < hazards.length; i++) {
                const h = hazards[i];
                const d = Math.hypot(x - h.x, y - h.y) - h.r;
                if (d < best) best = d;
            }
            return best;
        };

        let bestSpot = base;
        let bestClear = clearance(base.x, base.y);
        if (bestClear >= SPIRAL_REVIVE_CLEARANCE) return base;

        const tryCandidate = (rawX: number, rawY: number): { x: number; y: number } | null => {
            const x = Math.max(-limit, Math.min(limit, rawX));
            const y = Math.max(-limit, Math.min(limit, rawY));
            const c = clearance(x, y);
            if (c > bestClear) {
                bestClear = c;
                bestSpot = { x, y };
            }
            return c >= SPIRAL_REVIVE_CLEARANCE ? { x, y } : null;
        };

        for (const tank of this.players.values()) {
            if (!tank.hash || tank.deletionAnimation || tank.healthData.values.health <= 0.0001) continue;
            const pos = tank.positionData.values;
            for (let i = 0; i < 6; i++) {
                const angle = this.random() * Math.PI * 2;
                const dist = 180 + this.random() * 240;
                const ok = tryCandidate(pos.x + Math.cos(angle) * dist, pos.y + Math.sin(angle) * dist);
                if (ok) return ok;
            }
        }

        for (const radius of [1200, 2100]) {
            for (let i = 0; i < 8; i++) {
                const angle = (i / 8) * Math.PI * 2;
                const ok = tryCandidate(Math.cos(angle) * radius, Math.sin(angle) * radius);
                if (ok) return ok;
            }
        }

        for (let i = 0; i < 40; i++) {
            const ok = tryCandidate((this.random() * 2 - 1) * limit, (this.random() * 2 - 1) * limit);
            if (ok) return ok;
        }
        return bestSpot;
    }

    public override spawnPlayer(tank: TankBody, client: Client): void {
        const member = this.roster.get(client.accountId);
        const pos = member ? this.choosePlayerReviveSpot(member) : { x: 0, y: 0 };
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
        client.camera.spectatee = null;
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
            this.loot.detachClient(old, this.config.accounts);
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
            if (replacedLivingTank && this.phase === "wave" && this.aliveMemberCount() === 0) {
                if (!this.pendingClear) this.checkWaveProgress();
                else if (this.pendingClear.carryOver && !this.pendingClear.allDeadOnClear) this.triggerWipe();
                if (this.isClosed() || this.currentPhase === "over") return;
            }
        }
        this.sendStateTo(member);
        for (const other of this.orderedMembers) {
            if (other !== member && !other.left && other.client && !other.client.terminated && other.client.ws) {
                this.sendStateTo(other);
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
        member.killedBy = "";
        if (client.camera) {
            client.camera.cameraData.flags &= ~(CameraFlags.gameWaitingStart | CameraFlags.usesCameraCoords | CameraFlags.showingDeathStats);
            client.camera.cameraData.deathTick = -1;
            client.camera.cameraData.killedBy = "";
            client.camera.spectatee = null;
        }
        this.config.rules.applyPicks(tank, member.picks);
        tank.healthData.health = tank.healthData.values.maxHealth;
        if (this.isIntermission()) tank.grantTempInvulnerability(2);

        const account = this.config.accounts.authenticatedSnapshot(client.accountId);
        const unit = account.cores.find(u => u.id === member.locked.unitId);
        const zoneState: ZoneState = {
            unit: unit
                ? {
                      ...unit,
                      level: member.locked.level,
                      xp: unit.level === member.locked.level ? unit.xp : 0,
                      talents: tank.loadout!.talents,
                  }
                : { id: member.locked.unitId, core: member.locked.core, level: member.locked.level, xp: 0, talents: member.locked.talents },
            loadout: member.locked.loadoutId,
            checkpoint: 0,
            atCheckpoint: false,
            respawn: 0,
        };
        this.visits.set(client, zoneState);
        this.publish(client);
        this.spiralBarsSent.set(client, this.lastSpiralBars);
        client.send(new Writer().u8(ClientBound.ZoneBoss).stringNT(this.lastSpiralBars).write());
        this.onBeaconChanged(tank);
        this.sendSpiralSquad(client);
        if (this.suppressingStateBroadcast) return;
        if (this.phase === "waiting") this.tryFinishWaiting();
        else this.broadcastSpiralState();
    }

    public override onPlayerTankDied(client: Client, tank?: TankBody): void {
        this.players.delete(client);
        this.beacons?.changed(client);
        this.loot.markReached(client);
        const rawKiller =
            client.camera?.cameraData.values.killedBy ||
            tank?.lastKillAttribution?.killer?.name ||
            "";
        const member = this.roster.get(client.accountId);
        if (member && member.client === client) {
            member.alive = false;
            member.tank = null;
            member.killedBy = rawKiller;
        }
        if (client.camera) {
            client.camera.cameraData.player = null;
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
        if (!this.closed) {
            this.flushPendingXp(this.clock(), true);
            this.loot.detachClient(client, this.config.accounts);
        }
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
        } else if (this.phase === "wave" && this.pendingClear?.carryOver) {
            if (this.game.clients.size === 0 || (this.aliveMemberCount() === 0 && !this.pendingClear.allDeadOnClear)) {
                this.triggerWipe();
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
                this.sendStateTo(member, this.pendingClear?.notified ? "failed" : undefined);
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
                this.loot.detachClient(client, this.config.accounts);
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
        this.flushPendingXp(this.clock(), true);
        this.config.accounts.flushWeaponKills(member.accountId);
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
            this.loot.detachClient(client, this.config.accounts);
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
        if (this.phase === "wave") {
            if (!this.pendingClear) {
                this.checkWaveProgress();
                return;
            }
            if (
                this.pendingClear.carryOver &&
                (this.game.clients.size === 0 || (this.aliveMemberCount() === 0 && !this.pendingClear.allDeadOnClear))
            ) {
                this.triggerWipe();
                return;
            }
        }
        if (this.phase === "pick") {
            if (!this.checkPickAdvance()) this.broadcastSpiralState();
            return;
        }
        this.broadcastSpiralState();
    }

    private releaseMember(member: MemberState, notifyFieldsTimeout: boolean): void {
        if (member.left) return;
        this.flushPendingXp(this.clock(), true);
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
        if (catchup > 0 && this.beginPickTurn(this.config.startWave, true)) return;
        this.startWave(this.config.startWave);
    }

    private beginPickTurn(displayWave: number, catchup = false): boolean {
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
        this.broadcastSpiralState();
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
        if (needMore && this.beginPickTurn(this.currentWave, this.pickCatchup)) return true;
        this.startWave(this.upcomingWave);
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
        if (needMore && this.beginPickTurn(this.currentWave, this.pickCatchup)) return;
        this.startWave(this.upcomingWave);
    }

    private startWave(
        wave: number,
        options?: { readonly carryOver?: boolean; readonly revivedTanks?: ReadonlySet<TankBody> }
    ): void {
        const carryOver = Boolean(options?.carryOver);
        this.pickCatchup = false;
        if (!carryOver) {
            this.clearArenaEntities();
        } else {
            this.pruneWaveTargets();
        }
        const newlyRevived = new Set<TankBody>(options?.revivedTanks);
        this.suppressingStateBroadcast = true;
        try {
            for (const m of this.connectedActiveMembers()) {
                const tank = m.client ? this.activeTank(m.client) : undefined;
                if (!tank) {
                    if (this.spawnMemberNow(m)) {
                        const fresh = m.client ? this.activeTank(m.client) : undefined;
                        if (fresh) newlyRevived.add(fresh);
                    }
                } else {
                    this.config.rules.applyPicks(tank, m.picks);
                }
            }
        } finally {
            this.suppressingStateBroadcast = false;
        }
        if (this.aliveMemberCount() === 0) {
            this.triggerWipe();
            return;
        }
        if (!carryOver) {
            // End intermission DoT/elemental immunity synchronously as combat begins; preserve spawn protection on newly revived tanks.
            for (const tank of this.players.values()) {
                if (tank.hash && !tank.deletionAnimation) {
                    tank.effects.clearPoison(this.game.tick);
                    tank.effects.consumeEmbers(this.game.tick);
                    clearElementDebuffsOnPhase(tank, this.game.tick);
                    if (!newlyRevived.has(tank)) {
                        tank.tempInvulnerableUntilTick = 0;
                        if (!tank.isInvulnerable) tank.setInvulnerability(false);
                    }
                }
            }
        }
        const participants = this.activeMembers();
        const playerCount = Math.max(1, Math.min(4, participants.length));
        this.waveRetryDelay = waveBatchInterval(wave);
        const nextTargetPicks = Math.max(this.targetPicks, Math.floor(this.config.rules.pickCount(wave) || 0));
        const willNeedPick = participants.some(m => m.picks.length < nextTargetPicks);
        this.waveFullClear = isSpiralBossWave(wave) || willNeedPick;
        const rawPlan = this.config.rules.planWave(wave, playerCount);
        this.pendingSpawns = rawPlan
            .filter(item => item && Object.prototype.hasOwnProperty.call(catalog.species, item.kind))
            .map(item => {
                const loot = typeof item.loot === "number" && Number.isFinite(item.loot)
                    ? Math.max(0, Math.min(1, item.loot))
                    : undefined;
                return {
                    kind: item.kind,
                    rarity: Math.max(0, Math.min(7, Math.floor(item.rarity))),
                    hp: Number.isFinite(item.hp) && item.hp > 0 ? item.hp : 1,
                    delay: Number.isFinite(item.delay) && item.delay > 0 ? Math.floor(item.delay) : 0,
                    ...(loot !== undefined && { loot }),
                };
            })
            .sort((a, b) => a.delay - b.delay);
        this.phase = "wave";
        this.currentWave = wave;
        this.upcomingWave = wave + 1;
        this.waveStartTick = this.game.tick;
        this.wavePlanTotal = this.pendingSpawns.length;
        this.waveAdvanceThreshold = this.waveFullClear ? 0 : waveAdvanceThreshold(this.wavePlanTotal);
        const lastPlannedDelay = this.pendingSpawns.length > 0 ? this.pendingSpawns[this.pendingSpawns.length - 1].delay : 0;
        this.waveDeadlineTick = this.waveFullClear ? Infinity : this.waveStartTick + waveDeadlineTicks(wave, lastPlannedDelay);
        this.waveSpawnCompleteTick = this.pendingSpawns.length === 0 ? this.waveStartTick : null;
        this.hadAliveInWave = true;
        this.stateDirty = false;
        if (!carryOver) {
            this.waveTargets.clear();
            this.waveGroup = { members: [], cost: 0, ground: new Set(), persistent: true };
            this.crasherPackGroups.length = 0;
        }
        this.lastSentLeft = -1;
        this.lastSentSpawned = -1;
        this.lastSentClearReady = false;
        this.lastFieldSig = "";
        this.lastRadarSig = "";
        this.spawnDueMobs(this.game.tick);
        this.syncBossBars();
        this.broadcastSpiralState();
        if (
            this.pendingSpawns.length === 0 &&
            (this.waveFullClear ? this.waveTargets.size === 0 : this.waveTargets.size <= this.waveAdvanceThreshold)
        ) {
            this.onWaveCleared();
        }
    }

    private chooseMobSpot(kind: Species, rarity: number, near?: { x: number; y: number }): { x: number; y: number } | null {
        const radius = mobRadius(kind, rarity);
        const margin = Math.min(SPIRAL_HALF - 200, Math.max(180, radius + 120));
        const limit = SPIRAL_HALF - margin;
        const playerPositions = this.spotPlayerBuf;
        playerPositions.length = 0;
        for (const tank of this.players.values()) {
            if (tank.hash && !tank.deletionAnimation && tank.healthData.values.health > 0.0001) {
                playerPositions.push(tank.positionData.values);
            }
        }
        const isBoss = kind in catalog.bosses;
        const mobCoords = this.spotMobCoords;
        mobCoords.length = 0;
        const superCoords = this.spotSuperCoords;
        superCoords.length = 0;
        for (const mob of this.waveTargets) {
            if (!isLivingMob(mob)) continue;
            const pos = mob.positionData.values;
            const r = mob.physicsData.values.size;
            mobCoords.push(pos.x, pos.y, r);
            if ((rarity === 7 || isBoss) && mob.rarity === 7) {
                superCoords.push(pos.x, pos.y, r);
            }
        }
        const minDistSq = (x: number, y: number): number => {
            if (!playerPositions.length) return Infinity;
            let best = Infinity;
            for (let i = 0; i < playerPositions.length; i++) {
                const p = playerPositions[i];
                const d2 = (x - p.x) ** 2 + (y - p.y) ** 2;
                if (d2 < best) best = d2;
            }
            return best;
        };
        const minSuperGap = (x: number, y: number): number => {
            let best = Infinity;
            for (let i = 0; i < superCoords.length; i += 3) {
                const gap = Math.hypot(x - superCoords[i], y - superCoords[i + 1]) - radius - superCoords[i + 2];
                if (gap < best) best = gap;
            }
            return best;
        };
        const overlapsMob = (x: number, y: number, pad = 36): boolean => {
            for (let i = 0; i < mobCoords.length; i += 3) {
                const sep = radius + mobCoords[i + 2] + pad;
                const dx = x - mobCoords[i];
                const dy = y - mobCoords[i + 1];
                if (dx * dx + dy * dy < sep * sep) return true;
            }
            return false;
        };
        if (isBoss) {
            const bossMinSafe = Math.max(950, radius + 700);
            const bossMinSafeSq = bossMinSafe * bossMinSafe;
            const bossLimit = Math.max(400, SPIRAL_HALF - Math.max(450, radius + 350));
            const centerLimit = Math.min(bossLimit, SPIRAL_BOSS_CENTER_LIMIT);
            let overlapX = 0;
            let overlapY = 0;
            let overlapCenterSq = Infinity;
            const checkBoss = (x: number, y: number): boolean => {
                if (minDistSq(x, y) < bossMinSafeSq) return false;
                if (minSuperGap(x, y) >= SPIRAL_SUPER_SEPARATION) return true;
                const centerSq = x * x + y * y;
                if (centerSq < overlapCenterSq) {
                    overlapCenterSq = centerSq;
                    overlapX = x;
                    overlapY = y;
                }
                return false;
            };
            if (checkBoss(0, 0)) return { x: 0, y: 0 };
            let cx = 0, cy = 0;
            for (let i = 0; i < playerPositions.length; i++) {
                cx += playerPositions[i].x;
                cy += playerPositions[i].y;
            }
            if (playerPositions.length) {
                cx /= playerPositions.length;
                cy /= playerPositions.length;
            }
            const awayAngle = Math.atan2(-cy, -cx);
            // Prefer central region first so Icebreaker's FrozenChannel lanes stay inside the 6000x6000 island.
            for (let i = 0; i < 16; i++) {
                const angle = awayAngle + (this.random() - 0.5) * Math.PI * 1.4;
                const dist = bossMinSafe + this.random() * Math.max(250, centerLimit - bossMinSafe);
                const x = Math.max(-centerLimit, Math.min(centerLimit, cx + Math.cos(angle) * dist));
                const y = Math.max(-centerLimit, Math.min(centerLimit, cy + Math.sin(angle) * dist));
                if (checkBoss(x, y)) return { x, y };
            }
            for (let i = 0; i < 16; i++) {
                const angle = awayAngle + (this.random() - 0.5) * Math.PI * 1.4;
                const dist = bossMinSafe + this.random() * Math.max(400, bossLimit - bossMinSafe);
                const x = Math.max(-bossLimit, Math.min(bossLimit, cx + Math.cos(angle) * dist));
                const y = Math.max(-bossLimit, Math.min(bossLimit, cy + Math.sin(angle) * dist));
                if (checkBoss(x, y)) return { x, y };
            }
            for (let i = 0; i < SPIRAL_SPOT_ATTEMPTS; i++) {
                const x = (this.random() * 2 - 1) * bossLimit;
                const y = (this.random() * 2 - 1) * bossLimit;
                if (checkBoss(x, y)) return { x, y };
            }
            if (overlapCenterSq < Infinity) return { x: overlapX, y: overlapY };
            let clearX = 0;
            let clearY = 0;
            let clearCenterSq = Infinity;
            const bossStep = (bossLimit * 2) / (SPIRAL_SPOT_GRID_STEPS - 1);
            for (let gy = 0; gy < SPIRAL_SPOT_GRID_STEPS; gy++) {
                const y = gy === SPIRAL_SPOT_GRID_STEPS - 1 ? bossLimit : -bossLimit + gy * bossStep;
                for (let gx = 0; gx < SPIRAL_SPOT_GRID_STEPS; gx++) {
                    const x = gx === SPIRAL_SPOT_GRID_STEPS - 1 ? bossLimit : -bossLimit + gx * bossStep;
                    if (minDistSq(x, y) < bossMinSafeSq) continue;
                    const centerSq = x * x + y * y;
                    if (minSuperGap(x, y) >= SPIRAL_SUPER_SEPARATION) {
                        if (centerSq < clearCenterSq) {
                            clearCenterSq = centerSq;
                            clearX = x;
                            clearY = y;
                        }
                    } else if (centerSq < overlapCenterSq) {
                        overlapCenterSq = centerSq;
                        overlapX = x;
                        overlapY = y;
                    }
                }
            }
            if (clearCenterSq < Infinity) return { x: clearX, y: clearY };
            if (overlapCenterSq < Infinity) return { x: overlapX, y: overlapY };
            return null;
        }
        const inner = rarity === 7 ? Math.max(950, radius + 700) : Math.max(850, radius + 600);
        const outer = Math.max(inner + 950, rarity === 7 ? 2100 : 1800);
        const minSafeSq = inner * inner;
        let hasFallback = false;
        let fallbackX = 0;
        let fallbackY = 0;
        let hasOverlap = false;
        let overlapX = 0;
        let overlapY = 0;
        let bestOverlapGap = -Infinity;
        const consider = (x: number, y: number): boolean => {
            if (minDistSq(x, y) < minSafeSq) return false;
            const superGap = minSuperGap(x, y);
            if (superGap >= SPIRAL_SUPER_SEPARATION) {
                if (!overlapsMob(x, y)) return true;
                if (!hasFallback) {
                    hasFallback = true;
                    fallbackX = x;
                    fallbackY = y;
                }
            } else if (superGap > bestOverlapGap) {
                hasOverlap = true;
                bestOverlapGap = superGap;
                overlapX = x;
                overlapY = y;
            }
            return false;
        };
        if (near) {
            for (let i = 0; i < 8; i++) {
                const angle = this.random() * Math.PI * 2;
                const dist = 180 + this.random() * 180;
                const x = Math.max(-limit, Math.min(limit, near.x + Math.cos(angle) * dist));
                const y = Math.max(-limit, Math.min(limit, near.y + Math.sin(angle) * dist));
                if (consider(x, y)) return { x, y };
            }
        }
        if (playerPositions.length > 0) {
            for (let i = 0; i < SPIRAL_SPOT_ATTEMPTS; i++) {
                const anchor = playerPositions[Math.floor(this.random() * playerPositions.length)];
                const angle = this.random() * Math.PI * 2;
                const dist = inner + this.random() * (outer - inner);
                const x = Math.max(-limit, Math.min(limit, anchor.x + Math.cos(angle) * dist));
                const y = Math.max(-limit, Math.min(limit, anchor.y + Math.sin(angle) * dist));
                if (consider(x, y)) return { x, y };
            }
        }
        for (let i = 0; i < SPIRAL_SPOT_ATTEMPTS; i++) {
            const x = (this.random() * 2 - 1) * limit;
            const y = (this.random() * 2 - 1) * limit;
            if (consider(x, y)) return { x, y };
        }
        if (hasFallback) return { x: fallbackX, y: fallbackY };
        if (hasOverlap) return { x: overlapX, y: overlapY };
        const step = (limit * 2) / (SPIRAL_SPOT_GRID_STEPS - 1);
        for (let gy = 0; gy < SPIRAL_SPOT_GRID_STEPS; gy++) {
            const y = gy === SPIRAL_SPOT_GRID_STEPS - 1 ? limit : -limit + gy * step;
            for (let gx = 0; gx < SPIRAL_SPOT_GRID_STEPS; gx++) {
                const x = gx === SPIRAL_SPOT_GRID_STEPS - 1 ? limit : -limit + gx * step;
                if (consider(x, y)) return { x, y };
            }
        }
        if (hasFallback) return { x: fallbackX, y: fallbackY };
        if (hasOverlap) return { x: overlapX, y: overlapY };
        return null;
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

    private entitySlotsShort(): boolean {
        const { nonProgramCount, freeSlots } = this.game.entities;
        return nonProgramCount >= SPIRAL_ENTITY_SLOT_GUARD || freeSlots < SPIRAL_ENTITY_SLOT_RESERVE;
    }

    private spawnDueMobs(tick: number): void {
        if (this.phase !== "wave" || this.pendingClear !== null || this.pendingSpawns.length === 0) return;
        if (!this.waveFullClear && tick >= this.waveDeadlineTick) return;
        const elapsed = tick - this.waveStartTick;
        for (const mob of this.waveTargets) {
            if (!isLivingMob(mob)) this.waveTargets.delete(mob);
        }
        if (this.entitySlotsShort() && this.waveTargets.size > 0) return;

        let spawnedAny = false;
        for (let i = 0; i < this.pendingSpawns.length; ) {
            const entry = this.pendingSpawns[i];
            if (entry.delay > elapsed) {
                i++;
                continue;
            }
            const packGroup = entry.kind === "crasherPack" ? this.pickCrasherPackGroup() : null;
            const near = packGroup && packGroup.members.length > 0 ? packGroup.members[0].positionData.values : undefined;
            const spot = this.chooseMobSpot(entry.kind, entry.rarity, near);
            if (!spot) {
                // Defer to the next batch interval rather than force-spawning beside a player.
                entry.delay = elapsed + this.waveRetryDelay;
                i++;
                continue;
            }
            this.pendingSpawns.splice(i, 1);
            const mob = this.spawnMob(entry.kind, entry.rarity, spot.x, spot.y);
            if (entry.hp !== 1) mob.scaleBodyHealth(entry.hp);
            if (entry.loot !== undefined) {
                this.mobLootShare.set(mob, entry.loot);
            }
            if (entry.kind === "sandWyrm") {
                const r = mob.physicsData.values.size;
                const angle = this.random() * Math.PI * 2;
                const len = catalog.wyrm.min + Math.floor(this.random() * (catalog.wyrm.max - catalog.wyrm.min + 1));
                const points: { x: number; y: number }[] = [];
                for (let k = 1; k < len; k++) {
                    const px = spot.x + k * 2.2 * r * Math.cos(angle);
                    const py = spot.y + k * 2.2 * r * Math.sin(angle);
                    if (Math.abs(px) >= SPIRAL_HALF - r - 40 || Math.abs(py) >= SPIRAL_HALF - r - 40) break;
                    points.push({ x: px, y: py });
                }
                if (points.length) mob.growTail(points);
            }
            const group = packGroup ?? this.waveGroup;
            mob.group = group;
            group.members.push(mob);
            this.waveTargets.add(mob);
            spawnedAny = true;
            if (this.entitySlotsShort() && this.waveTargets.size > 0) break;
        }
        if (this.pendingSpawns.length === 0 && this.waveSpawnCompleteTick === null) {
            this.waveSpawnCompleteTick = tick;
            this.stateDirty = true;
        } else if (spawnedAny) {
            this.stateDirty = true;
        }
    }

    private pruneWaveTargets(): number {
        for (const mob of this.waveTargets) {
            if (!isLivingMob(mob)) this.waveTargets.delete(mob);
        }
        this.pruneGroupList();
        return this.waveTargets.size + this.pendingSpawns.length;
    }

    private markWaveStateDirtyIfChanged(left: number): void {
        if (this.stateDirty) return;
        const spawned = Math.max(0, this.wavePlanTotal - this.pendingSpawns.length);
        const clearReady = this.waveSpawnCompleteTick !== null;
        if (
            left !== this.lastSentLeft ||
            spawned !== this.lastSentSpawned ||
            clearReady !== this.lastSentClearReady
        ) {
            this.stateDirty = true;
            return;
        }
        const fieldSig = this.fieldSignature(this.collectFieldSummary());
        if (fieldSig !== this.lastFieldSig) {
            this.stateDirty = true;
        }
    }

    private flushWaveStateIfDue(tick: number): void {
        if (this.phase !== "wave" || !this.stateDirty || this.closed) return;
        if (tick - this.lastWaveStateTick < SPIRAL_STATE_INTERVAL_TICKS) return;
        this.broadcastSpiralState();
    }

    /**
     * Evaluates wave clear vs wipe once per tick after all collisions, entity ticks, and DoT ticks have resolved.
     * If wave advance triggers on the same tick that the last alive solo or party member falls, the clear wins.
     */
    private checkWaveProgress(): void {
        if (this.phase !== "wave" || this.pendingClear !== null || this.closed) return;
        const left = this.pruneWaveTargets();
        const living = this.waveTargets.size;
        const pending = this.pendingSpawns.length;
        const connected = this.connectedActiveMembers();
        const alive = this.aliveMemberCount();
        const cleared = this.waveFullClear
            ? left === 0
            : (pending === 0 && living <= this.waveAdvanceThreshold) || this.game.tick >= this.waveDeadlineTick;
        if (cleared && connected.length > 0 && (alive > 0 || this.hadAliveInWave)) {
            this.onWaveCleared();
            return;
        }
        if (alive === 0) {
            this.triggerWipe();
            return;
        }
        this.hadAliveInWave = true;
        this.markWaveStateDirtyIfChanged(left);
    }

    /** Keeps live combat, wipe detection, and HUD state synced during a non-freezing carry-over DB retry. */
    private checkCarryOverRetryProgress(): void {
        const pending = this.pendingClear;
        if (!pending || !pending.carryOver || this.phase !== "wave" || this.closed) return;
        const left = this.pruneWaveTargets();
        if (this.game.clients.size === 0) {
            this.triggerWipe();
            return;
        }
        const alive = this.aliveMemberCount();
        if (alive === 0 && !pending.allDeadOnClear) {
            this.triggerWipe();
            return;
        }
        this.markWaveStateDirtyIfChanged(left);
    }

    private onWaveCleared(): void {
        if (this.pendingClear !== null || this.closed) return;
        const clearedWave = this.currentWave;
        this.pruneWaveTargets();
        this.pendingSpawns.length = 0;
        if (this.waveSpawnCompleteTick === null) {
            this.waveSpawnCompleteTick = this.game.tick;
        }
        const carryOver = !this.waveFullClear && this.waveTargets.size > 0;
        const allDeadOnClear = this.aliveMemberCount() === 0;
        if (!carryOver) {
            this.clearArenaEntities();
            this.protectIntermissionTanks(this.game.tick);
        }
        this.stateDirty = false;
        this.lastSentLeft = this.waveTargets.size;
        this.flushPendingXp(this.clock(), true);

        // Drain remaining unbanked ground and offline drops once into the idempotent wave-clear transaction.
        const participants = this.activeMembers();
        const ownerSet = new Set(participants.map(m => m.accountId));
        const drained = this.loot.drainForOwners(ownerSet);
        const grants: PendingClear["grants"] = participants.map(m => ({
            owner: m.accountId,
            name: m.name,
            loot: mergeDropsToLoot(drained.byOwner.get(m.accountId) ?? []),
        }));
        this.pendingClear = {
            wave: clearedWave,
            carryOver,
            allDeadOnClear,
            grants,
            sweptByClient: drained.byClient,
            attempts: 0,
            nextRetryAt: 0,
            firstFailedAt: 0,
            notified: false,
        };
        this.tryCommitWaveClear(this.clock());
    }

    /**
     * Returns drops from an abandoned wave-clear settlement to `Loot`'s pending queue,
     * excluding any owner whose `(runId, wave, owner)` claim already committed in SQLite.
     * Fails closed when claim verification itself throws so committed drops are never duplicated.
     */
    private requeueUncommittedGrants(pending: PendingClear): void {
        if (!pending.grants.some(g => g.loot.length > 0)) return;
        let claimed: Set<string>;
        try {
            claimed = this.config.accounts.spiralWaveClaimedOwners(this.config.runId, pending.wave);
        } catch (err) {
            console.warn("Unable to verify Spiral wave claim status before requeuing drops; skipping requeue", err);
            return;
        }
        const items: BankedDrop[] = [];
        for (const grant of pending.grants) {
            if (claimed.has(grant.owner)) continue;
            for (const item of grant.loot) {
                for (let i = 0; i < item.count; i++) {
                    items.push({ owner: grant.owner, kind: item.kind, rarity: item.rarity });
                }
            }
        }
        if (items.length > 0) this.loot.requeue(items);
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
                this.requeueUncommittedGrants(pending);
                for (const client of pending.sweptByClient.keys()) {
                    this.loot.syncClient(client);
                }
                this.triggerOver("failed");
                return;
            }
            if (!pending.notified) {
                pending.notified = true;
                this.broadcastSpiralState("failed");
            }
            return;
        }

        this.loot.confirmDrained(pending.sweptByClient);
        const lootByOwner = new Map(pending.grants.map(g => [g.owner, g.loot]));
        for (const m of this.orderedMembers) {
            const res = results.get(m.accountId);
            if (!res) continue;
            m.best = Math.max(m.best, res.best);
            const items = lootByOwner.get(m.accountId);
            if (items) {
                for (const item of items) this.recordBankedLoot(m, item.kind, item.rarity, item.count);
            }
        }
        this.recomputeMaxStart();
        this.pendingClear = null;
        if (this.phase === "over" || this.activeMembers().length === 0) return;

        // Keep post-commit wave transition isolated from the DB retry catch so an unexpected error
        // after settlement never re-enters DB backoff or stalls the room at left=0.
        try {
            this.finishWaveClear(pending.wave, pending.carryOver);
        } catch (err) {
            console.warn("Spiral post-commit wave transition failed; ending run cleanly", err);
            this.triggerOver("failed");
        }
    }

    private finishWaveClear(clearedWave: number, carryOver: boolean): void {
        // Auto-revive all dead connected members and reapply run perks cleanly.
        const revivedTanks = new Set<TankBody>();
        this.suppressingStateBroadcast = true;
        try {
            for (const m of this.connectedActiveMembers()) {
                const aliveTank = m.client ? this.activeTank(m.client) : undefined;
                if (!aliveTank) {
                    if (this.spawnMemberNow(m)) {
                        const fresh = m.client ? this.activeTank(m.client) : undefined;
                        if (fresh) revivedTanks.add(fresh);
                    }
                } else {
                    this.config.rules.applyPicks(aliveTank, m.picks);
                }
            }
        } finally {
            this.suppressingStateBroadcast = false;
        }

        const nextTargetPicks = Math.max(this.targetPicks, Math.floor(this.config.rules.pickCount(clearedWave) || 0));
        this.targetPicks = nextTargetPicks;
        this.upcomingWave = clearedWave + 1;
        const needPick = this.activeMembers().some(m => m.picks.length < this.targetPicks);
        if (needPick && this.beginPickTurn(clearedWave, false)) return;
        this.startWave(clearedWave + 1, { carryOver, revivedTanks });
    }

    private recomputeMaxStart(): void {
        const active = this.activeMembers();
        if (!active.length) return;
        const minBest = Math.min(...active.map(m => m.best));
        const options = validStartWaves(this.config.rules, minBest);
        this.maxStart = options[options.length - 1] ?? 1;
    }

    private triggerWipe(): void {
        this.triggerOver("wiped");
    }

    private triggerOver(reason: "wiped" | "failed"): void {
        if (this.phase === "over" || this.closed) return;
        if (this.pendingClear) {
            const pending = this.pendingClear;
            this.pendingClear = null;
            this.requeueUncommittedGrants(pending);
            for (const client of pending.sweptByClient.keys()) {
                this.loot.syncClient(client);
            }
        }
        this.pickCatchup = false;
        this.clearArenaEntities();
        this.flushPendingXp(this.clock(), true);
        this.config.accounts.flushWeaponKills(this.orderedMembers.map((m) => m.accountId));
        this.loot.bankAll(this.config.accounts);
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
        this.broadcastSpiralState(reason);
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

    private isHigherBarPriority(a: Mob, b: Mob): boolean {
        if (a.isBoss !== b.isBoss) return a.isBoss;
        const aMax = a.healthData.values.maxHealth;
        const bMax = b.healthData.values.maxHealth;
        const aRatio = aMax > 0 ? a.healthData.values.health / aMax : 1;
        const bRatio = bMax > 0 ? b.healthData.values.health / bMax : 1;
        if (Math.abs(aRatio - bRatio) > 1e-6) return aRatio < bRatio;
        if (a.lastHit !== b.lastHit) return a.lastHit > b.lastHit;
        return a.id < b.id;
    }

    private syncBossBars(): void {
        let top1: Mob | null = null;
        let top2: Mob | null = null;
        for (const mob of this.waveTargets) {
            if ((!mob.isBoss && mob.rarity !== 7) || !isLivingMob(mob)) continue;
            if (!top1 || this.isHigherBarPriority(mob, top1)) {
                top2 = top1;
                top1 = mob;
            } else if (!top2 || this.isHigherBarPriority(mob, top2)) {
                top2 = mob;
            }
        }
        let payload = "[]";
        if (top1) {
            const toBar = (mob: Mob): ZoneBar =>
                mob.isBoss
                    ? {
                          kind: mob.kind,
                          rarity: mob.rarity,
                          phase: mob.phase,
                          hp: mob.healthData.health,
                          max: mob.healthData.maxHealth,
                      }
                    : {
                          kind: mob.kind,
                          rarity: mob.rarity,
                          hp: Math.ceil(mob.healthData.health),
                          max: Math.round(mob.healthData.maxHealth),
                      };
            const bars: ZoneBar[] = top2 && SPIRAL_MAX_TOP_BARS >= 2 ? [toBar(top1), toBar(top2)] : [toBar(top1)];
            payload = JSON.stringify(bars);
        }
        if (payload === this.lastSpiralBars && !this.hasDeferredSpiralBars) return;
        this.lastSpiralBars = payload;
        let packet: Uint8Array | null = null;
        let anyDeferred = false;
        for (const client of this.game.clients) {
            if (client.terminated) continue;
            if (this.spiralBarsSent.get(client) === payload) continue;
            if (client.isBackpressured?.(16384) || client.camera?.congested) {
                anyDeferred = true;
                continue;
            }
            this.spiralBarsSent.set(client, payload);
            packet ??= new Writer().u8(ClientBound.ZoneBoss).stringNT(payload).write(true);
            client.send(packet);
        }
        this.hasDeferredSpiralBars = anyDeferred;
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
        if (this.phase !== "wave" || (this.pendingClear !== null && !this.pendingClear.carryOver)) return [];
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
        this.stateDirty = true;
    }

    private buildWaveProgress(): SpiralProgress {
        const spawned = Math.max(0, this.wavePlanTotal - this.pendingSpawns.length);
        const progress: SpiralProgress = {
            spawned,
            total: this.wavePlanTotal,
            full: this.waveFullClear,
        };
        if (!this.waveFullClear) {
            progress.endsMs = Math.max(0, (this.waveDeadlineTick - this.game.tick) * SPIRAL_TICK_MS);
            if (this.waveSpawnCompleteTick !== null) {
                progress.clearMs = Math.max(0, (this.waveDeadlineTick - this.waveSpawnCompleteTick) * SPIRAL_TICK_MS);
            }
        }
        return progress;
    }

    private collectFieldSummary(): { kind: string; rarity: number; n: number }[] {
        const counts = new Map<string, { kind: string; rarity: number; n: number }>();
        for (const mob of this.waveTargets) {
            if (!isLivingMob(mob) || !mob.countsAsKill()) continue;
            const key = `${mob.kind}:${mob.rarity}`;
            const prev = counts.get(key);
            if (prev) prev.n += 1;
            else counts.set(key, { kind: mob.kind, rarity: mob.rarity, n: 1 });
        }
        return [...counts.values()].sort(
            (a, b) => b.rarity - a.rarity || b.n - a.n || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0)
        );
    }

    private fieldSignature(field: readonly { kind: string; rarity: number; n: number }[]): string {
        if (!field.length) return "";
        return field.map(item => `${item.kind}:${item.rarity}:${item.n}`).join(";");
    }

    private buildStateFor(
        member: MemberState,
        reason?: SpiralState["reason"],
        waveSnapshot?: {
            readonly marks: readonly { x: number; y: number; boss?: boolean }[];
            readonly progress: SpiralProgress;
            readonly field: readonly { kind: string; rarity: number; n: number }[];
            readonly left: number;
        }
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
            const field = waveSnapshot ? waveSnapshot.field : this.collectFieldSummary();
            const living = field.reduce((sum, item) => sum + item.n, 0);
            state.left = waveSnapshot ? waveSnapshot.left : living + this.pendingSpawns.length;
            const progress = waveSnapshot ? waveSnapshot.progress : this.buildWaveProgress();
            state.progress = { ...progress };
            state.field = field.map(item => ({ kind: item.kind, rarity: item.rarity, n: item.n }));
            if (!reason && this.pendingClear?.notified) state.reason = "failed";
            if (!member.tank?._effects?.summary.isBlinded) {
                const marks = waveSnapshot ? waveSnapshot.marks : this.collectRadarMarks(this.game.tick);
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
            state.loot = this.serializeBankedLoot(member);
            state.xp = member.creditedXp;
        }
        if (!member.alive && member.killedBy && (this.phase === "wave" || this.phase === "pick" || this.phase === "over")) {
            state.killedBy = member.killedBy;
        }
        if (reason && !state.reason) state.reason = reason;
        return state;
    }

    private sendStateTo(
        member: MemberState,
        reason?: SpiralState["reason"],
        waveSnapshot?: {
            readonly marks: readonly { x: number; y: number; boss?: boolean }[];
            readonly progress: SpiralProgress;
            readonly field: readonly { kind: string; rarity: number; n: number }[];
            readonly left: number;
        }
    ): void {
        const client = member.client;
        if (!client || client.terminated || !client.ws) return;
        client.send(encodeSpiralPacket(this.buildStateFor(member, reason, waveSnapshot)));
    }

    private broadcastSpiralState(reason?: SpiralState["reason"]): void {
        let waveSnapshot:
            | {
                  readonly marks: readonly { x: number; y: number; boss?: boolean }[];
                  readonly progress: SpiralProgress;
                  readonly field: readonly { kind: string; rarity: number; n: number }[];
                  readonly left: number;
              }
            | undefined;
        if (this.phase === "wave") {
            const field = this.collectFieldSummary();
            const living = field.reduce((sum, item) => sum + item.n, 0);
            const left = living + this.pendingSpawns.length;
            const progress = this.buildWaveProgress();
            const marks = this.collectRadarMarks(this.game.tick);
            this.lastWaveStateTick = this.game.tick;
            this.stateDirty = false;
            this.lastSentLeft = left;
            this.lastSentSpawned = progress.spawned;
            this.lastSentClearReady = this.waveSpawnCompleteTick !== null;
            this.lastFieldSig = this.fieldSignature(field);
            this.lastRadarSig = this.radarSignature(marks);
            waveSnapshot = { marks, progress, field, left };
        }
        for (const m of this.orderedMembers) {
            if (m.left || !m.client || m.client.terminated || !m.client.ws) continue;
            this.sendStateTo(m, reason, waveSnapshot);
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
            const beacon = rawBeacon
                ? rawBeacon.flags ? { range: rawBeacon.range, flags: rawBeacon.flags } : { range: rawBeacon.range }
                : undefined;
            const maxHp = tank.healthData.maxHealth;
            const health = maxHp > 0 ? Math.max(0, Math.min(1, Math.round((tank.healthData.health / maxHp) * 1000) / 1000)) : 0;
            markers.push({
                id: peer.camera.id,
                name: tank.nameData.name,
                x: Math.round(tank.positionData.x),
                y: Math.round(tank.positionData.y),
                health,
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
            ...(ownBeacon && {
                beacon: ownBeacon.flags ? { range: ownBeacon.range, flags: ownBeacon.flags } : { range: ownBeacon.range },
            }),
            events: [],
        };
        const json = JSON.stringify(data);
        if (this.spiralSquadSent.get(client) === json) return;
        if (client.isBackpressured?.(16384) || client.camera?.congested) return;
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
        if (this.hasPendingXp() && now >= this.nextXpRetryAt) {
            this.flushPendingXp(now);
        }
        if (
            this.loot.hasPending() &&
            now >= this.nextSweepLootRetryAt &&
            (this.game.clients.size === 0 || this.phase === "over")
        ) {
            if (!this.loot.bankAll(this.config.accounts)) {
                this.nextSweepLootRetryAt = now + 1000;
            } else {
                this.nextSweepLootRetryAt = 0;
            }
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
            else if (this.phase === "wave" && this.pendingClear?.carryOver) this.checkCarryOverRetryProgress();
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
            const pending = this.pendingClear;
            this.pendingClear = null;
            try {
                this.config.accounts.recordSpiralWaveClear(this.config.runId, pending.wave, pending.grants);
            } catch (err) {
                console.warn("Final Spiral settlement attempt failed on room close", err);
                this.requeueUncommittedGrants(pending);
            }
        }
        this.clearArenaEntities();
        this.flushPendingXp(this.clock(), true);
        this.config.accounts.flushWeaponKills(this.orderedMembers.map((m) => m.accountId));
        this.loot.bankAll(this.config.accounts);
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
        if (this.programDecoys) for (const unit of this.programDecoys) this.targets.push(unit);
        for (const mob of this.friends) this.targets.push(mob);

        if (this.pendingClear) {
            if (!this.pendingClear.carryOver) {
                this.protectIntermissionTanks(tick);
            } else {
                for (const [client, tank] of this.players) {
                    if (tank.hash && !tank.deletionAnimation && tank.healthData.values.health > 0.0001) {
                        this.config.rules.tickPicks(tank, tick);
                        this.loot.tick(client, tank, tick);
                    }
                }
                this.syncBossBars();
            }
            this.tryCommitWaveClear(this.clock());
            if (this.closed) return;
        } else if (this.isIntermission()) {
            this.protectIntermissionTanks(tick);
        } else if (this.phase === "wave") {
            for (const [client, tank] of this.players) {
                if (tank.hash && !tank.deletionAnimation && tank.healthData.values.health > 0.0001) {
                    this.config.rules.tickPicks(tank, tick);
                    this.loot.tick(client, tank, tick);
                }
            }
            this.spawnDueMobs(tick);
            this.syncBossBars();
        }
        this.loot.collect(tick, this.config.accounts);

        if (tick % 5 === 0) {
            this.updateSpectators();
            this.beacons?.refresh();
            for (const client of this.game.clients) this.sendSpiralSquad(client);
            this.sweep(this.clock());
        }
        if (tick % 25 === 0) {
            this.flushPendingXp(this.clock());
            if (this.phase === "wave" && (!this.pendingClear || this.pendingClear.carryOver)) {
                this.syncRadarMarks(tick);
            }
            this.reportSpiralSquads(this.clock());
            for (const client of this.players.keys()) {
                if ((tick + (client.camera?.id ?? 0)) % 50 === 0) this.refreshGear(client);
            }
        }
    }
}
