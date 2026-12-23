/*
    CoreTank - 3v3 Team Deathmatch arena (docs/plan/05-modes.md)
    Based on DiepCustom (Copyright (C) 2022 ABCxFF), licensed under AGPL-3.0-or-later.
*/

import {
    AFK_KICK_WS_CLOSE_CODE,
    AFK_KICK_WS_CLOSE_REASON,
    CORE_BY_ID,
    ECONOMY,
    MatchEndReason,
    MatchPhase,
    MatchTeam,
    MatchWinner,
    SERVER_NOTIFICATION_IDS,
    TDM3V3_ACTIVE_DURATION_SEC,
    TDM3V3_AFK_TIMEOUT_SEC,
    TDM3V3_COUNTDOWN_SEC,
    TDM3V3_FORFEIT_DELAY_SEC,
    TDM3V3_MAX_PLAYERS_PER_ROOM,
    TDM3V3_OVERTIME_DURATION_SEC,
    TDM3V3_RECONNECT_WINDOW_MS,
    TDM3V3_RESPAWN_DELAY_SEC,
    TDM3V3_RESULT_DURATION_SEC,
    TDM3V3_SPAWN_PROTECTION_SEC,
    TDM3V3_TARGET_KILLS,
    templateToCompactLoadout,
    type CompactLoadout,
    type MatchEndReasonValue,
    type MatchPhaseValue,
    type MatchPlayerEntry,
    type MatchStateSnapshot,
    type MatchTeamValue,
    type MatchWinnerValue,
} from "../../../shared/src";
import type Client from "../Client";
import {
    ClientBound,
    ArenaFlags,
    CameraFlags,
    Color,
    InputFlags,
    PhysicsFlags,
    Tank,
    type ValidScoreboardIndex,
} from "../Const/Enums";
import { mspt, tps } from "../config";
import type GameServer from "../Game";
import type LivingEntity from "../Entity/Live";
import ObjectEntity from "../Entity/Object";
import MazeWall from "../Entity/Misc/MazeWall";
import TeamBase from "../Entity/Misc/TeamBase";
import { TeamEntity } from "../Entity/Misc/TeamEntity";
import TankBody from "../Entity/Tank/TankBody";
import ShapeManager, { computeAreaScaledShapeCount } from "../Misc/ShapeManager";
import ArenaEntity, { ArenaState } from "../Native/Arena";
import type ClientCamera from "../Native/Camera";
import { Entity } from "../Native/Entity";
import type { VectorAbstract } from "../Physics/Vector";
import type { CombatActorRef, KillAttribution } from "../coretank/damage";
import { Deployable } from "../coretank/deployables/Deployable";
import {
    LifeLog,
    getMatchLogWriter,
    matchLogHeader,
    type CombatDamageEvent,
    type LifeRecord,
} from "../coretank/matchLog";
import {
    compareMvpCandidates,
    encodeAfkKickNotification,
    encodeMatchStatePacket,
    pickMvpIndex,
} from "../coretank/modes/matchPacket";

function powerOf(loadout: (CompactLoadout & {power?:number}) | null) {
    return loadout?.power ?? 0;
}

export type TeamSide = "blue" | "red";

/** 3v3 arena dimensions (docs/plan/05-modes.md): x in [-3400, 3400], y in [-2200, 2200]. */
export const TDM3V3_WIDTH = 6800;
export const TDM3V3_HEIGHT = 4400;
export const TDM3V3_HALF_WIDTH = TDM3V3_WIDTH / 2; // 3400
export const TDM3V3_HALF_HEIGHT = TDM3V3_HEIGHT / 2; // 2200

/** Team bases on left (blue: x <= -2600) and right (red: x >= +2600), each 800 wide. */
export const TDM3V3_BASE_WIDTH = 800;
export const TDM3V3_BASE_INNER_EDGE_X = TDM3V3_HALF_WIDTH - TDM3V3_BASE_WIDTH; // 2600
export const TDM3V3_BLUE_BASE_CENTER_X = -TDM3V3_HALF_WIDTH + TDM3V3_BASE_WIDTH / 2; // -3000
export const TDM3V3_RED_BASE_CENTER_X = TDM3V3_HALF_WIDTH - TDM3V3_BASE_WIDTH / 2; // +3000

/** Base guard drone configuration: 5 spawners x 2 drones per base (full coverage across y in [-2200, 2200]). */
export const TDM3V3_BASE_DRONE_SPAWNERS = 5;
export const TDM3V3_BASE_DRONES_PER_SPAWNER = 2;

/** 3v3 shape density multiplier relative to FFA (docs/plan/05-modes.md: 40%). */
export const TDM3V3_SHAPE_DENSITY_MULTIPLIER = 0.4;

/** Periodic MatchState sync cadence while timers are ticking (5 ticks = 200ms). */
const MATCH_STATE_SYNC_INTERVAL_TICKS = 5;

/** Interior margin from base borders when spawning tanks (heavy tank Lv45 radius ~= 93). */
const BASE_SPAWN_MARGIN = 120;
/** Preferred minimum distance between newly spawned tank and existing tanks in base. */
const BASE_SPAWN_TANK_CLEARANCE = 300;
/** Margin keeping shapes cleanly outside bases and cover walls. */
const SHAPE_BASE_MARGIN = 60;
const SHAPE_WALL_MARGIN = 100;

export interface Team3v3MatchTiming {
    targetKills: number;
    countdownTicks: number;
    activeTicks: number;
    overtimeTicks: number;
    resultTicks: number;
    respawnTicks: number;
    spawnProtectionTicks: number;
    forfeitTicks: number;
    afkTicks: number;
}

export const DEFAULT_TDM3V3_TIMING: Readonly<Team3v3MatchTiming> = {
    targetKills: TDM3V3_TARGET_KILLS,
    countdownTicks: TDM3V3_COUNTDOWN_SEC * tps,
    activeTicks: TDM3V3_ACTIVE_DURATION_SEC * tps,
    overtimeTicks: TDM3V3_OVERTIME_DURATION_SEC * tps,
    resultTicks: TDM3V3_RESULT_DURATION_SEC * tps,
    respawnTicks: TDM3V3_RESPAWN_DELAY_SEC * tps,
    spawnProtectionTicks: TDM3V3_SPAWN_PROTECTION_SEC * tps,
    forfeitTicks: TDM3V3_FORFEIT_DELAY_SEC * tps,
    afkTicks: TDM3V3_AFK_TIMEOUT_SEC * tps,
};

/**
 * Test-only environment override (`CORETANK_TEST_3V3_TIMING`) allowing live protocol & Playwright
 * tests to run shortened Countdown/Active/Overtime/Result/Respawn timers deterministically.
 * Never set in production.
 */
function loadTimingWithTestOverride(): Team3v3MatchTiming {
    const out: Team3v3MatchTiming = { ...DEFAULT_TDM3V3_TIMING };
    const raw = process.env.CORETANK_TEST_3V3_TIMING;
    if (!raw) return out;
    try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const readPosInt = (v: unknown): number | null =>
            typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
        const readSecToTicks = (v: unknown): number | null =>
            typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.max(1, Math.round(v * tps)) : null;

        const tk = readPosInt(parsed.targetKills);
        if (tk !== null && tk >= 1) out.targetKills = tk;

        const cdTicks = readPosInt(parsed.countdownTicks) ?? readSecToTicks(parsed.countdownSec);
        if (cdTicks !== null) out.countdownTicks = Math.max(1, cdTicks);

        const actTicks = readPosInt(parsed.activeTicks) ?? readSecToTicks(parsed.activeSec);
        if (actTicks !== null) out.activeTicks = Math.max(1, actTicks);

        const otTicks = readPosInt(parsed.overtimeTicks) ?? readSecToTicks(parsed.overtimeSec);
        if (otTicks !== null) out.overtimeTicks = Math.max(1, otTicks);

        const resTicks = readPosInt(parsed.resultTicks) ?? readSecToTicks(parsed.resultSec);
        if (resTicks !== null) out.resultTicks = Math.max(1, resTicks);

        const rspTicks = readPosInt(parsed.respawnTicks) ?? readSecToTicks(parsed.respawnSec);
        if (rspTicks !== null) out.respawnTicks = Math.max(1, rspTicks);

        const spTicks = readPosInt(parsed.spawnProtectionTicks) ?? readSecToTicks(parsed.spawnProtectionSec);
        if (spTicks !== null) out.spawnProtectionTicks = Math.max(1, spTicks);

        const ffTicks = readPosInt(parsed.forfeitTicks) ?? readSecToTicks(parsed.forfeitSec);
        if (ffTicks !== null) out.forfeitTicks = Math.max(1, ffTicks);

        const afkT = readPosInt(parsed.afkTicks) ?? readSecToTicks(parsed.afkSec);
        if (afkT !== null) out.afkTicks = Math.max(1, afkT);
    } catch {
        // Ignore malformed test override
    }
    return out;
}

function getDefaultFallbackLoadout(): CompactLoadout {
    return templateToCompactLoadout(CORE_BY_ID.tick, "en");
}

function teamSideToWire(side: TeamSide): MatchTeamValue {
    return side === "blue" ? MatchTeam.Blue : MatchTeam.Red;
}

export interface CoverWallSpec {
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
}

function makeWallSpec(id: string, x: number, y: number, width: number, height: number): CoverWallSpec {
    return {
        id,
        x,
        y,
        width,
        height,
        minX: x - width / 2,
        maxX: x + width / 2,
        minY: y - height / 2,
        maxY: y + height / 2,
    };
}

/**
 * 4 symmetric cover walls (symmetric across both x = 0 and y = 0):
 * - Each wall: 320 (X) x 720 (Y), centered at (±1100, ±840).
 * - Base exit clearance: 2600 - 1260 = 1340 units (well clear of bases & base drones).
 * - Center horizontal gap across x = 0: 1880 units.
 * - Center vertical gap across y = 0: 960 units.
 * - Top/bottom map-edge gap: 2200 - 1200 = 1000 units.
 * All gaps comfortably exceed heavy-tank diameter (~186 units).
 */
export const TDM3V3_WALL_SPECS: readonly CoverWallSpec[] = [
    makeWallSpec("top-left", -1100, -840, 320, 720),
    makeWallSpec("bottom-left", -1100, 840, 320, 720),
    makeWallSpec("top-right", 1100, -840, 320, 720),
    makeWallSpec("bottom-right", 1100, 840, 320, 720),
];

export interface PlayerMatchStats {
    kills: number;
    assists: number;
    deaths: number;
    damageDealt: number;
}

export interface Team3v3PlayerRecord {
    teamSide: TeamSide;
    /** Monotonic room-join sequence (preserved across disconnect/reconnect; used for restart auto-balance & MVP tie-break). */
    readonly joinedSeq: number;
    stats: PlayerMatchStats;
    hadSpawned: boolean;
    lastLoadout: CompactLoadout | null;
    lastBuildId: number;
    lastTankOverride: string;
    lastName: string;
    /** Game tick when an Active/Overtime 5s respawn finishes (`null` when not waiting to respawn). */
    respawnAtTick: number | null;
    /** Game tick of this client's most recent changed input or loadout selection (for 120s AFK check). */
    lastActivityTick: number;
    /** Set true when kicked for AFK so `onClientDisconnected` frees the slot without a 30s reservation. */
    afkKicked: boolean;
}

export interface Team3v3ReconnectSlot {
    readonly accountId: string;
    teamSide: TeamSide;
    readonly joinedSeq: number;
    readonly stats: PlayerMatchStats;
    readonly hadSpawned: boolean;
    readonly countedAsDeath: boolean;
    readonly disconnectedAtMs: number;
    readonly expiresAtMs: number;
    /** Wall-clock ms timestamp when a pending 5s respawn completes (0 if instant spawn allowed on reconnect). */
    respawnAtMs: number;
    readonly lastLevel: number;
    readonly lastScore: number;
    readonly spawnTick: number;
    readonly deathTick: number;
    readonly killedBy: string;
    readonly lastLoadout: CompactLoadout | null;
    readonly lastBuildId: number;
    readonly lastSpawnName: string;
    readonly lastTankOverride: string;
    cameraX: number;
    cameraY: number;
}

interface FrozenResultPlayer {
    readonly client: Client | null;
    readonly accountId: string;
    readonly teamSide: TeamSide;
    readonly name: string;
    readonly kills: number;
    readonly assists: number;
    readonly deaths: number;
    readonly damage: number;
    readonly buildId: number;
    readonly joinedSeq: number;
    readonly isMvp: boolean;
    readonly isDisconnected: boolean;
}

/** Match log names for the result fields (docs/plan/07-delivery.md "对局记录"). */
const MATCH_LOG_WINNER: Readonly<Record<number, string>> = {
    [MatchWinner.Blue]: "blue",
    [MatchWinner.Red]: "red",
    [MatchWinner.Draw]: "draw",
};
const MATCH_LOG_END_REASON: Readonly<Record<number, string>> = {
    [MatchEndReason.TargetKills]: "target_kills",
    [MatchEndReason.TimeUp]: "time_up",
    [MatchEndReason.OvertimeKill]: "overtime_kill",
    [MatchEndReason.OvertimeDraw]: "overtime_draw",
    [MatchEndReason.Forfeit]: "forfeit",
};

/** Scales 3v3 shape count proportionally to arena area at 40% of FFA density. */
export class Team3v3ShapeManager extends ShapeManager {
    protected override get wantedShapes(): number {
        return computeAreaScaledShapeCount(
            this.arena.width,
            this.arena.height,
            TDM3V3_SHAPE_DENSITY_MULTIPLIER
        );
    }
}

/**
 * 3v3 Team Deathmatch Arena (docs/plan/05-modes.md).
 * Manages room teams, reconnect reservations, map/bases/walls, match lifecycle phases,
 * scoring, 5s respawn with loadout swap, 3s fire-broken spawn protection, forfeit,
 * restart auto-balance, AFK kick, and S->C MatchState (0x0F) sync.
 */
export default class Team3v3Arena extends ArenaEntity {
    static override GAMEMODE_ID: string = "3v3";

    public override maxPlayers: number = TDM3V3_MAX_PLAYERS_PER_ROOM;
    protected override shapes: ShapeManager = new Team3v3ShapeManager(this);

    public readonly blueTeamEntity: TeamEntity;
    public readonly redTeamEntity: TeamEntity;
    public readonly blueBase: TeamBase;
    public readonly redBase: TeamBase;
    public readonly coverWalls: MazeWall[] = [];

    /** Active timing settings (defaults to `DEFAULT_TDM3V3_TIMING`; test env override supported). */
    public readonly timing: Team3v3MatchTiming;

    /** Current match phase & timers (tick-driven). */
    public phase: MatchPhaseValue = MatchPhase.Waiting;
    public phaseTicksRemaining: number = 0;
    public winner: MatchWinnerValue = MatchWinner.None;
    public endReason: MatchEndReasonValue = MatchEndReason.None;
    public forfeitTeam: MatchTeamValue = MatchTeam.None;
    public forfeitTicksRemaining: number = 0;

    /** Per-team match kill scores (reset at Countdown start and Restart). */
    public readonly teamKills: { blue: number; red: number } = { blue: 0, red: 0 };

    /** Active online players in this room. */
    private readonly playerRecords = new Map<Client, Team3v3PlayerRecord>();
    /** Pending 30-second reconnect reservations keyed by account. */
    private readonly reservations = new Map<string, Team3v3ReconnectSlot>();
    /** Monotonic counter assigning room join sequence numbers. */
    private nextJoinedSeq = 0;
    /** Frozen per-player summary computed when entering Result phase. */
    private resultPlayersSnapshot: FrozenResultPlayer[] | null = null;
    /** Dirty flag triggering immediate MatchState (0x0F) broadcast to all room clients. */
    private matchStateDirty = false;
    private lastMatchStateSyncTick = -1;

    /** Match log: lives of the current match, written as one line when it ends (docs/plan/07-delivery.md). */
    public readonly lifeLog: LifeLog;
    private matchLives: Array<{ readonly client: Client; readonly accountId: string; readonly name: string; readonly side: string; readonly record: LifeRecord }> = [];
    private matchStartTick = 0;

    /** Injectable wall-clock function for deterministic unit testing of the 30s reconnect window. */
    public clock: () => number = () => Date.now();
    /** Optional hook invoked by RoomRouter when reservations expire so an empty room closes immediately. */
    public onReservationsExpired: (() => void) | null = null;
    /** Injected by RoomRouter: true iff all 8 3v3 rooms are currently full (enables 120s AFK kick). */
    public isQueueFull: () => boolean = () => false;

    public constructor(game: GameServer) {
        super(game);

        this.timing = loadTimingWithTestOverride();
        this.spawnProtectionTicks = this.timing.spawnProtectionTicks;
        this.spawnProtectionBreaksOnMove = false;
        this.suppressesPersonalKillToast = true;

        this.bossManager = null;
        this.state = ArenaState.OPEN;
        this.arenaData.values.ticksUntilStart = 0;
        this.updateBounds(TDM3V3_WIDTH, TDM3V3_HEIGHT);

        this.blueTeamEntity = new TeamEntity(game, Color.TeamBlue);
        this.redTeamEntity = new TeamEntity(game, Color.TeamRed);

        // TeamBase constructor takes (width = Y height, height = X width) matching DiepCustom Team2.ts
        this.blueBase = new TeamBase(
            game,
            this.blueTeamEntity,
            TDM3V3_BLUE_BASE_CENTER_X,
            0,
            TDM3V3_HEIGHT,
            TDM3V3_BASE_WIDTH,
            true,
            TDM3V3_BASE_DRONE_SPAWNERS,
            TDM3V3_BASE_DRONES_PER_SPAWNER
        );
        this.redBase = new TeamBase(
            game,
            this.redTeamEntity,
            TDM3V3_RED_BASE_CENTER_X,
            0,
            TDM3V3_HEIGHT,
            TDM3V3_BASE_WIDTH,
            true,
            TDM3V3_BASE_DRONE_SPAWNERS,
            TDM3V3_BASE_DRONES_PER_SPAWNER
        );

        for (const spec of TDM3V3_WALL_SPECS) {
            this.coverWalls.push(new MazeWall(this, spec.x, spec.y, spec.width, spec.height));
        }

        this.lifeLog = new LifeLog(game, {
            graceTicks: null,
            onFlush: (life, record) => {
                this.matchLives.push({ client: life.client, accountId: life.client.accountId, name: life.name, side: life.tag, record });
            },
        });
    }

    /** Test-only helper to customize match durations/thresholds deterministically in unit tests. */
    public configureTimingForTest(partial: Partial<Team3v3MatchTiming>): void {
        Object.assign(this.timing, partial);
        this.spawnProtectionTicks = this.timing.spawnProtectionTicks;
    }

    /** Test-only helper to fast-forward the active phase timer without spinning thousands of ticks. */
    public fastForwardPhaseTicksForTest(ticks: number): void {
        if (ticks <= 0) return;
        this.phaseTicksRemaining = Math.max(0, this.phaseTicksRemaining - Math.round(ticks));
        this.matchStateDirty = true;
    }

    public getTeamEntity(side: TeamSide): TeamEntity {
        return side === "blue" ? this.blueTeamEntity : this.redTeamEntity;
    }

    public getTeamSideOfEntity(team: unknown): TeamSide | null {
        if (team === this.blueTeamEntity) return "blue";
        if (team === this.redTeamEntity) return "red";
        return null;
    }

    public getPlayerRecord(client: Client): Team3v3PlayerRecord | null {
        return this.playerRecords.get(client) ?? null;
    }

    public getPlayerTeamSide(client: Client): TeamSide | null {
        return this.playerRecords.get(client)?.teamSide ?? null;
    }

    public getReservation(accountId: string): Team3v3ReconnectSlot | null {
        this.pruneExpiredReservations();
        return this.reservations.get(accountId) ?? null;
    }

    public get activeReservationCount(): number {
        this.pruneExpiredReservations();
        return this.reservations.size;
    }

    public hasReservation(accountId: string, nowMs: number = this.clock()): boolean {
        this.pruneExpiredReservations(nowMs);
        return Boolean(accountId) && this.reservations.has(accountId);
    }

    /** Prunes reservations whose 30s window has elapsed; returns how many were removed. */
    public pruneExpiredReservations(nowMs: number = this.clock()): number {
        let removed = 0;
        for (const [accountId, slot] of this.reservations) {
            if (nowMs >= slot.expiresAtMs) {
                this.reservations.delete(accountId);
                removed++;
            }
        }
        if (removed > 0) {
            this.matchStateDirty = true;
            this.onReservationsExpired?.();
        }
        return removed;
    }

    /** Online (currently connected, non-terminated) player counts per team; reservations are NOT counted. */
    public getOnlineTeamCounts(): { blue: number; red: number } {
        let blue = 0;
        let red = 0;
        for (const [client, rec] of this.playerRecords) {
            if (client.terminated) continue;
            if (rec.teamSide === "blue") blue++;
            else red++;
        }
        return { blue, red };
    }

    private hasBothTeamsOnline(): boolean {
        const counts = this.getOnlineTeamCounts();
        return counts.blue >= 1 && counts.red >= 1;
    }

    /** A match begins only when each side has somebody who can take the field: a guest without a starter core has no loadout (#121). */
    private hasBothTeamsReady(): boolean {
        const ready = new Set<TeamSide>();
        for (const [client, rec] of this.playerRecords) {
            if (!client.terminated && (!client.accountId || client.nextLoadout || rec.lastLoadout)) ready.add(rec.teamSide);
        }
        return ready.size === 2;
    }

    /** Total occupied slots on `side` (online clients + unexpired 30s reconnect reservations). */
    public getTeamOccupiedCount(side: TeamSide, nowMs: number = this.clock()): number {
        this.pruneExpiredReservations(nowMs);
        let count = 0;
        for (const rec of this.playerRecords.values()) {
            if (rec.teamSide === side) count++;
        }
        for (const slot of this.reservations.values()) {
            if (slot.teamSide === side) count++;
        }
        return count;
    }

    /** Total occupied slots in the room (online clients + unexpired 30s reconnect reservations). */
    public override getOccupiedSlots(): number {
        this.pruneExpiredReservations();
        return Math.max(this.game.clients.size, this.playerRecords.size) + this.reservations.size;
    }

    /** True when the room has 0 online clients AND 0 unexpired reconnect reservations. */
    public isCompletelyEmpty(nowMs: number = this.clock()): boolean {
        this.pruneExpiredReservations(nowMs);
        return this.game.clients.size === 0 && this.playerRecords.size === 0 && this.reservations.size === 0;
    }

    /**
     * Team assignment rule (docs/plan/05-modes.md):
     *   1. Join the team with fewer occupied slots (online + reserved);
     *   2. On equal count, prefer lower total power, then fewer kills;
     *   3. On equal kills, join blue.
     */
    public chooseTeamForNewPlayer(nowMs: number = this.clock()): TeamSide {
        const blueCount = this.getTeamOccupiedCount("blue", nowMs);
        const redCount = this.getTeamOccupiedCount("red", nowMs);
        if (blueCount < redCount) return "blue";
        if (redCount < blueCount) return "red";
        const {blue,red} = this.teamPower();
        if (blue !== red) return blue < red ? "blue" : "red";
        if (this.teamKills.blue < this.teamKills.red) return "blue";
        if (this.teamKills.red < this.teamKills.blue) return "red";
        return "blue";
    }

    private teamPower() {
        const totals = {blue:0,red:0};
        for (const [client,rec] of this.playerRecords) if (!client.terminated) totals[rec.teamSide] += powerOf(rec.lastLoadout);
        for (const slot of this.reservations.values()) totals[slot.teamSide] += powerOf(slot.lastLoadout);
        return totals;
    }

    private getBaseCenterX(side: TeamSide): number {
        return side === "blue" ? TDM3V3_BLUE_BASE_CENTER_X : TDM3V3_RED_BASE_CENTER_X;
    }

    private isBaseOwnedEntity(ent: ObjectEntity): boolean {
        if ((ent.physicsData.values.flags & PhysicsFlags.isBase) !== 0) return true;
        const owner = ent.relationsData.values.owner;
        if (owner && ObjectEntity.isObject(owner) && (owner.physicsData.values.flags & PhysicsFlags.isBase) !== 0) {
            return true;
        }
        return false;
    }

    /**
     * Immediately removes all player tanks, deployables, and player-owned projectiles WITHOUT counting as deaths
     * (docs/plan/05-modes.md: invoked on entering Countdown and Result). Keeps bases, base drones, walls, and shapes.
     */
    private clearArenaCombatEntities(): void {
        this.game.clientsAwaitingSpawn.clear();
        this.game.activeTethers.length = 0;

        const tanks: TankBody[] = [];
        const deployables: Deployable[] = [];
        const projectiles: ObjectEntity[] = [];

        const lastId = this.game.entities.lastId;
        for (let id = 0; id <= lastId; ++id) {
            const ent = this.game.entities.inner[id];
            if (!ent || ent.hash === 0) continue;
            if (TankBody.isTank(ent)) {
                tanks.push(ent);
            } else if (ent instanceof Deployable) {
                deployables.push(ent);
            } else if (ObjectEntity.isObject(ent) && ent.isProjectile() && !this.isBaseOwnedEntity(ent)) {
                projectiles.push(ent);
            }
        }

        // Destroy tanks first (triggers onOwnerGone on deployables and cleans shields/abilities cleanly).
        for (let i = 0; i < tanks.length; ++i) {
            if (tanks[i].hash !== 0) {
                tanks[i].destroy(false);
            }
        }

        // Immediately purge every remaining deployable (including any 5-tick fade animation).
        for (let i = 0; i < deployables.length; ++i) {
            const dep = deployables[i];
            if (!dep.isEnded) dep.expire("manual", false);
            if (dep.hash !== 0) dep.destroy(false);
        }

        // Immediately purge any stray deployables created after snapshot or still alive, plus all player projectiles.
        for (let i = 0; i < projectiles.length; ++i) {
            if (projectiles[i].hash !== 0) {
                projectiles[i].destroy(false);
            }
        }
        const postLastId = this.game.entities.lastId;
        for (let id = 0; id <= postLastId; ++id) {
            const ent = this.game.entities.inner[id];
            if (!ent || ent.hash === 0) continue;
            if (ent instanceof Deployable) {
                if (!ent.isEnded) ent.expire("manual", false);
                if (ent.hash !== 0) ent.destroy(false);
            }
        }

        // Reset every client's camera to clean non-death spectator view over their own team base.
        for (const [client, rec] of this.playerRecords) {
            rec.respawnAtTick = null;
            const cam = client.camera;
            if (Entity.exists(cam)) {
                cam.spectatee = null;
                cam.cameraData.player = null;
                cam.cameraData.flags &= ~CameraFlags.showingDeathStats;
                cam.cameraData.flags |= CameraFlags.usesCameraCoords;
                cam.cameraData.cameraX = this.getBaseCenterX(rec.teamSide);
                cam.cameraData.cameraY = 0;
            }
            client.inputs.movement.magnitude = 0;
            client.inputs.cachedFlags &= ~InputFlags.ability;
            client.inputs.resetAbilityEdges();
        }
    }

    private resetMatchScoresAndStats(): void {
        this.teamKills.blue = 0;
        this.teamKills.red = 0;
        for (const rec of this.playerRecords.values()) {
            rec.stats.kills = 0;
            rec.stats.assists = 0;
            rec.stats.deaths = 0;
            rec.stats.damageDealt = 0;
            rec.respawnAtTick = null;
        }
        for (const slot of this.reservations.values()) {
            slot.stats.kills = 0;
            slot.stats.assists = 0;
            slot.stats.deaths = 0;
            slot.stats.damageDealt = 0;
            slot.respawnAtMs = 0;
        }
    }

    /** Transitions into 10-second Countdown preparation phase. */
    private startCountdown(): void {
        this.phase = MatchPhase.Countdown;
        this.phaseTicksRemaining = this.timing.countdownTicks;
        this.winner = MatchWinner.None;
        this.endReason = MatchEndReason.None;
        this.forfeitTeam = MatchTeam.None;
        this.forfeitTicksRemaining = 0;
        this.resultPlayersSnapshot = null;

        this.clearArenaCombatEntities();
        this.resetMatchScoresAndStats();
        this.refreshScoreboard();
        this.matchStateDirty = true;
    }

    /** Transitions from Countdown into Active match and simultaneously spawns all connected players. */
    private startActiveMatch(): void {
        this.phase = MatchPhase.Active;
        this.phaseTicksRemaining = this.timing.activeTicks;
        this.winner = MatchWinner.None;
        this.endReason = MatchEndReason.None;
        this.forfeitTeam = MatchTeam.None;
        this.forfeitTicksRemaining = 0;
        this.resultPlayersSnapshot = null;
        this.lifeLog.clear();
        this.matchLives = [];
        this.attendance.clear();
        this.matchStartTick = this.game.tick;

        this.game.clientsAwaitingSpawn.clear();

        for (const [client, rec] of this.playerRecords) {
            if (client.terminated || !Entity.exists(client.camera)) continue;
            rec.respawnAtTick = null;
            this.spawnClientNow(client, rec);
        }

        this.refreshScoreboard();
        this.matchStateDirty = true;
    }

    /** Spawns `client` immediately inside their own team base using their chosen loadout (or Tick fallback). */
    private spawnClientNow(client: Client, rec: Team3v3PlayerRecord): void {
        const cam = client.camera;
        if (!Entity.exists(cam)) return;

        const existing = cam.cameraData.values.player;
        if (Entity.exists(existing) && TankBody.isTank(existing)) {
            if (existing.deletionAnimation) {
                existing.destroy(false);
            } else {
                return;
            }
        }

        cam.cameraData.flags &= ~CameraFlags.showingDeathStats;
        const loadout = client.nextLoadout ?? rec.lastLoadout ?? getDefaultFallbackLoadout();
        const name = (client.lastSpawnName || rec.lastName || "").slice(0, 16);
        client.createAndSpawnPlayer(name, loadout);
    }

    private enterOvertime(): void {
        this.phase = MatchPhase.Overtime;
        this.phaseTicksRemaining = this.timing.overtimeTicks;
        this.matchStateDirty = true;
    }

    private buildFrozenResultSnapshot(): FrozenResultPlayer[] {
        const raw: Array<Omit<FrozenResultPlayer, "isMvp">> = [];
        for (const [client, rec] of this.playerRecords) {
            if (client.terminated) continue;
            const player = client.camera?.cameraData.values.player;
            const activeName =
                Entity.exists(player) && TankBody.isTank(player) ? player.nameData.values.name : "";
            raw.push({
                client,
                accountId: client.accountId,
                teamSide: rec.teamSide,
                name: activeName || client.lastSpawnName || rec.lastName || "",
                kills: rec.stats.kills,
                assists: rec.stats.assists,
                deaths: rec.stats.deaths,
                damage: Math.round(rec.stats.damageDealt),
                buildId: rec.lastBuildId,
                joinedSeq: rec.joinedSeq,
                isDisconnected: false,
            });
        }
        for (const slot of this.reservations.values()) {
            raw.push({
                client: null,
                accountId: slot.accountId,
                teamSide: slot.teamSide,
                name: slot.lastSpawnName || "",
                kills: slot.stats.kills,
                assists: slot.stats.assists,
                deaths: slot.stats.deaths,
                damage: Math.round(slot.stats.damageDealt),
                buildId: slot.lastBuildId,
                joinedSeq: slot.joinedSeq,
                isDisconnected: true,
            });
        }

        raw.sort((a, b) => compareMvpCandidates(a, b));
        const mvpIdx = pickMvpIndex(raw);
        return raw.map((entry, idx) => ({
            ...entry,
            isMvp: idx === mvpIdx,
        }));
    }

    // Joined sequence survives a reconnect. Death/respawn time counts, offline time does not.
    private readonly attendance = new Map<number,number>();

    private readonly rewards = new Map<number,number>();

    private payWinners() {
        this.rewards.clear();
        if (this.endReason === MatchEndReason.Forfeit || this.winner === MatchWinner.Draw) return;
        const minimum = (this.game.tick-this.matchStartTick)*ECONOMY.pvp.minMatchShare;
        const paid = new Set<string>();
        for (const [client,rec] of this.playerRecords) {
            if (client.terminated || !client.accounts || paid.has(client.accountId)) continue;
            if (this.winner !== (rec.teamSide === "blue" ? MatchWinner.Blue : MatchWinner.Red)) continue;
            const played = this.attendance.get(rec.joinedSeq) ?? 0;
            if (!played || played < minimum) continue;
            this.rewards.set(rec.joinedSeq, client.rewardPvp("win"));
            paid.add(client.accountId);
        }
    }

    /** Transitions immediately into 10-second Result phase with frozen stats & MVP. */
    private enterResult(winner: MatchWinnerValue, endReason: MatchEndReasonValue): void {
        if (this.phase === MatchPhase.Result) return;

        this.phase = MatchPhase.Result;
        this.phaseTicksRemaining = this.timing.resultTicks;
        this.winner = winner;
        this.endReason = endReason;
        this.forfeitTeam = MatchTeam.None;
        this.forfeitTicksRemaining = 0;

        this.payWinners();
        this.resultPlayersSnapshot = this.buildFrozenResultSnapshot();
        this.lifeLog.endAll("match_end");
        this.lifeLog.flushAll();
        this.writeMatchLog(this.resultPlayersSnapshot);
        this.clearArenaCombatEntities();
        this.refreshScoreboard();
        this.matchStateDirty = true;
    }

    /**
     * One JSONL line for the finished match: result, and per player the scoreboard totals plus every life.
     * Players who left the room for good keep their lives; their totals are summed from those lives.
     */
    private writeMatchLog(snapshot: readonly FrozenResultPlayer[]): void {
        const lives = this.matchLives;
        this.matchLives = [];
        const writer = getMatchLogWriter();
        if (!writer) return;

        const used = new Set<(typeof lives)[number]>();
        const players: Array<Record<string, unknown>> = [];
        for (const p of snapshot) {
            const mine = lives.filter(
                (l) => !used.has(l) && ((p.client !== null && l.client === p.client) || (p.accountId !== "" && l.accountId === p.accountId))
            );
            for (const l of mine) used.add(l);
            players.push({
                name: p.name,
                team: p.teamSide,
                power: mine.at(-1)?.record.power ?? 0,
                alloyReward: this.rewards.get(p.joinedSeq) ?? 0,
                mvp: p.isMvp,
                left: p.isDisconnected,
                kills: p.kills,
                assists: p.assists,
                deaths: p.deaths,
                damage: p.damage,
                lives: mine.map((l) => l.record),
            });
        }
        const gone = new Map<unknown, Array<(typeof lives)[number]>>();
        for (const l of lives) {
            if (used.has(l)) continue;
            const key = l.accountId || l.client;
            const list = gone.get(key) ?? [];
            list.push(l);
            gone.set(key, list);
        }
        for (const list of gone.values()) {
            const sum = (pick: (r: LifeRecord) => number) => list.reduce((s, l) => s + pick(l.record), 0);
            const damage = sum((r) => r.damage.weapons.reduce((a, b) => a + b, 0) + r.damage.active + r.damage.passive + r.damage.other);
            players.push({
                name: list[list.length - 1].name,
                team: list[list.length - 1].side,
                power: list[list.length-1].record.power,
                alloyReward: 0,
                mvp: false,
                left: true,
                kills: sum((r) => r.kills),
                assists: sum((r) => r.assists),
                deaths: sum((r) => r.deaths),
                damage: Math.round(damage),
                lives: list.map((l) => l.record),
            });
        }

        writer.append({
            ...matchLogHeader(this.game, "3v3", writer.now()),
            durationSec: Math.round(((this.game.tick - this.matchStartTick) / tps) * 10) / 10,
            winner: MATCH_LOG_WINNER[this.winner] ?? "none",
            endReason: MATCH_LOG_END_REASON[this.endReason] ?? "none",
            score: { blue: this.teamKills.blue, red: this.teamKills.red },
            players,
        });
    }

    /** At most six members: enumerate all splits, breaking ties by preserving older assignments. */
    public balanceTeamsForRestart(): number {
        this.pruneExpiredReservations();

        type MemberHandle =
            | { kind: "online"; client: Client; rec: Team3v3PlayerRecord; joinedSeq: number; getSide: () => TeamSide; moveTo: (s: TeamSide) => void }
            | { kind: "reserved"; slot: Team3v3ReconnectSlot; joinedSeq: number; getSide: () => TeamSide; moveTo: (s: TeamSide) => void };

        const members: MemberHandle[] = [];
        for (const [client, rec] of this.playerRecords) {
            if (client.terminated) continue;
            members.push({
                kind: "online",
                client,
                rec,
                joinedSeq: rec.joinedSeq,
                getSide: () => rec.teamSide,
                moveTo: (side: TeamSide) => {
                    rec.teamSide = side;
                    if (Entity.exists(client.camera)) {
                        client.camera.relationsData.team = this.getTeamEntity(side);
                        client.camera.cameraData.cameraX = this.getBaseCenterX(side);
                        client.camera.cameraData.cameraY = 0;
                    }
                },
            });
        }
        for (const slot of this.reservations.values()) {
            members.push({
                kind: "reserved",
                slot,
                joinedSeq: slot.joinedSeq,
                getSide: () => slot.teamSide,
                moveTo: (side: TeamSide) => {
                    slot.teamSide = side;
                    slot.cameraX = this.getBaseCenterX(side);
                    slot.cameraY = 0;
                },
            });
        }

        members.sort((a,b) => b.joinedSeq-a.joinedSeq);
        const powers = members.map(m => powerOf((m.kind === "online" ? m.rec : m.slot).lastLoadout));
        let best = 0, gap = Infinity, changes = Infinity;
        for (let mask=0; mask < 1 << members.length; mask++) {
            let count = 0, delta = 0, moves = 0;
            for (const [i,m] of members.entries()) {
                const blue = !!(mask & (1 << i));
                count += blue ? 1 : -1;
                delta += blue ? powers[i] : -powers[i];
                if (blue !== (m.getSide() === "blue")) moves += 1 << i;
            }
            if (Math.abs(count) > 1) continue;
            if (Math.abs(delta) < gap || (Math.abs(delta) === gap && moves < changes)) {
                best = mask;
                gap = Math.abs(delta);
                changes = moves;
            }
        }
        let moved = 0;
        for (const [i,m] of members.entries()) {
            const side = best & (1 << i) ? "blue" : "red";
            if (side !== m.getSide()) { m.moveTo(side); moved++; }
        }
        return moved;
    }

    /** Ends Result phase: balances teams, resets scores/stats, and enters Countdown or Waiting. */
    private restartAfterResult(): void {
        this.balanceTeamsForRestart();
        this.resetMatchScoresAndStats();
        this.winner = MatchWinner.None;
        this.endReason = MatchEndReason.None;
        this.forfeitTeam = MatchTeam.None;
        this.forfeitTicksRemaining = 0;
        this.resultPlayersSnapshot = null;

        if (this.hasBothTeamsReady()) {
            this.startCountdown();
        } else {
            this.phase = MatchPhase.Waiting;
            this.phaseTicksRemaining = 0;
            this.refreshScoreboard();
            this.matchStateDirty = true;
        }
    }

    public override canClientSpawnNow(client: Client): boolean {
        if (this.phase === MatchPhase.Countdown || this.phase === MatchPhase.Result) return false;
        const rec = this.playerRecords.get(client);
        if (rec && rec.respawnAtTick !== null && this.game.tick < rec.respawnAtTick) {
            return false;
        }
        return true;
    }

    public override canClientDismissDeathScreen(client: Client): boolean {
        if (this.phase === MatchPhase.Countdown || this.phase === MatchPhase.Result) return false;
        const rec = this.playerRecords.get(client);
        if (rec && rec.respawnAtTick !== null && this.game.tick < rec.respawnAtTick) {
            return false;
        }
        return true;
    }

    public override onClientActivity(client: Client): void {
        const rec = this.playerRecords.get(client);
        if (rec) {
            rec.lastActivityTick = this.game.tick;
        }
    }

    public override onClientLoadoutUpdated(client: Client, loadout: CompactLoadout): void {
        const rec = this.playerRecords.get(client);
        if (!rec) return;
        rec.lastLoadout = loadout;
        this.refreshScoreboard();
        const build = this.game.registerBuild(loadout.core, loadout.weapons);
        rec.lastBuildId = build.buildId;
        rec.lastTankOverride = loadout.name;
        if (client.lastSpawnName) {
            rec.lastName = client.lastSpawnName;
        }
        this.matchStateDirty = true;
    }

    public override onPlayerTankSpawned(client: Client, tank: TankBody): void {
        if (this.phase !== MatchPhase.Active && this.phase !== MatchPhase.Overtime) return;
        const rec = this.playerRecords.get(client);
        if (rec && !this.attendance.has(rec.joinedSeq)) this.attendance.set(rec.joinedSeq,0);
        this.lifeLog.begin(client, tank, rec?.teamSide ?? "");
    }

    public override onCombatDamageSettled(event: CombatDamageEvent): void {
        this.lifeLog.recordDamage(event);
    }

    public override onPlayerTankDied(client: Client, tank: TankBody): void {
        this.lifeLog.end(tank, "killed");
        if (this.phase !== MatchPhase.Active && this.phase !== MatchPhase.Overtime) return;
        const rec = this.playerRecords.get(client);
        if (!rec) return;
        if (rec.respawnAtTick === null) {
            rec.respawnAtTick = this.game.tick + this.timing.respawnTicks;
            this.matchStateDirty = true;
        }
    }

    /**
     * Assigns team and restores reconnect state right after `client.camera` is created.
     * Reconnecting players keep their original team, join sequence, stats, and any remaining respawn wait.
     */
    public override onClientAccepted(client: Client): void {
        const nowMs = this.clock();
        this.pruneExpiredReservations(nowMs);

        const { accountId } = client;
        const reserved = this.reservations.get(accountId);

        if (reserved) {
            this.reservations.delete(accountId);

            let respawnAtTick: number | null = null;
            if (
                (this.phase === MatchPhase.Active || this.phase === MatchPhase.Overtime) &&
                reserved.respawnAtMs > nowMs
            ) {
                const remainMs = reserved.respawnAtMs - nowMs;
                respawnAtTick = this.game.tick + Math.max(1, Math.ceil(remainMs / mspt));
            }

            let buildId = reserved.lastBuildId || Tank.Basic;
            if (reserved.lastLoadout) {
                const reg = this.game.registerBuild(reserved.lastLoadout.core, reserved.lastLoadout.weapons);
                buildId = reg.buildId;
            }

            const record: Team3v3PlayerRecord = {
                teamSide: reserved.teamSide,
                joinedSeq: reserved.joinedSeq,
                stats: { ...reserved.stats },
                hadSpawned: reserved.hadSpawned,
                lastLoadout: reserved.lastLoadout,
                lastBuildId: buildId,
                lastTankOverride: reserved.lastTankOverride,
                lastName: reserved.lastSpawnName,
                respawnAtTick,
                lastActivityTick: this.game.tick,
                afkKicked: false,
            };
            this.playerRecords.set(client, record);

            const team = this.getTeamEntity(reserved.teamSide);
            if (reserved.lastLoadout) client.nextLoadout = reserved.lastLoadout;
            if (reserved.lastSpawnName) client.lastSpawnName = reserved.lastSpawnName;

            const cam = client.camera;
            if (cam) {
                cam.relationsData.team = team;
                const inOverlayPhase =
                    this.phase === MatchPhase.Countdown || this.phase === MatchPhase.Result;
                if (!inOverlayPhase && (reserved.hadSpawned || respawnAtTick !== null)) {
                    cam.cameraData.flags |= CameraFlags.showingDeathStats | CameraFlags.usesCameraCoords;
                    cam.cameraData.level = reserved.lastLevel;
                    cam.cameraData.score = reserved.lastScore;
                    cam.cameraData.spawnTick = reserved.spawnTick;
                    cam.cameraData.deathTick = reserved.deathTick;
                    cam.cameraData.killedBy = reserved.killedBy;
                    cam.cameraData.tank = buildId;
                    cam.cameraData.tankOverride = reserved.lastTankOverride;
                    cam.cameraData.cameraX = reserved.cameraX;
                    cam.cameraData.cameraY = reserved.cameraY;
                } else {
                    cam.cameraData.flags &= ~CameraFlags.showingDeathStats;
                    cam.cameraData.flags |= CameraFlags.usesCameraCoords;
                    cam.cameraData.cameraX = this.getBaseCenterX(reserved.teamSide);
                    cam.cameraData.cameraY = 0;
                }
            }
        } else {
            const teamSide = this.chooseTeamForNewPlayer(nowMs);
            this.playerRecords.set(client, {
                teamSide,
                joinedSeq: ++this.nextJoinedSeq,
                stats: { kills: 0, assists: 0, deaths: 0, damageDealt: 0 },
                hadSpawned: false,
                lastLoadout: null,
                lastBuildId: Tank.Basic,
                lastTankOverride: "",
                lastName: "",
                respawnAtTick: null,
                lastActivityTick: this.game.tick,
                afkKicked: false,
            });
            if (client.camera) {
                client.camera.relationsData.team = this.getTeamEntity(teamSide);
                client.camera.cameraData.cameraX = this.getBaseCenterX(teamSide);
                client.camera.cameraData.cameraY = 0;
            }
        }

        // Phase reactions on join / reconnect
        if (this.phase === MatchPhase.Waiting && this.hasBothTeamsReady()) {
            this.startCountdown();
        } else if (
            (this.phase === MatchPhase.Active || this.phase === MatchPhase.Overtime) &&
            this.forfeitTeam !== MatchTeam.None &&
            this.hasBothTeamsOnline()
        ) {
            this.forfeitTeam = MatchTeam.None;
            this.forfeitTicksRemaining = 0;
        }

        this.refreshScoreboard();
        this.matchStateDirty = true;
        this.flushMatchStateToClients();
    }

    /** Ensure team is set on TankBody BEFORE `applyLoadout()` constructs turrets, barrels, and shields. */
    public override assignTeamBeforeLoadout(tank: TankBody, client: Client): void {
        let record = this.playerRecords.get(client);
        if (!record) {
            const teamSide = this.chooseTeamForNewPlayer();
            record = {
                teamSide,
                joinedSeq: ++this.nextJoinedSeq,
                stats: { kills: 0, assists: 0, deaths: 0, damageDealt: 0 },
                hadSpawned: false,
                lastLoadout: null,
                lastBuildId: Tank.Basic,
                lastTankOverride: "",
                lastName: client.lastSpawnName,
                respawnAtTick: null,
                lastActivityTick: this.game.tick,
                afkKicked: false,
            };
            this.playerRecords.set(client, record);
        }
        TeamEntity.setTeam(this.getTeamEntity(record.teamSide), tank);
    }

    /** Spawns player inside their own team's base, avoiding other tanks. */
    public override spawnPlayer(tank: TankBody, client: Client): void {
        let record = this.playerRecords.get(client);
        if (!record) {
            this.assignTeamBeforeLoadout(tank, client);
            record = this.playerRecords.get(client)!;
        }
        const team = this.getTeamEntity(record.teamSide);
        TeamEntity.setTeam(team, tank);

        record.hadSpawned = true;
        record.respawnAtTick = null;
        record.lastLoadout = client.nextLoadout ?? tank.loadout;
        record.lastBuildId = tank.cameraEntity.cameraData.values.tank;
        record.lastTankOverride = tank.cameraEntity.cameraData.values.tankOverride;
        if (tank.nameData.values.name) {
            record.lastName = tank.nameData.values.name;
        }

        const pos = this.findBaseSpawnPosition(record.teamSide, tank);
        tank.positionData.x = pos.x;
        tank.positionData.y = pos.y;
        tank.shieldProvider?.syncPositions();

        this.matchStateDirty = true;
    }

    /** Finds a spawn coordinate inside `side`'s base that maximizes distance from other tanks. */
    public findBaseSpawnPosition(side: TeamSide, excludeTank?: TankBody): VectorAbstract {
        const minX =
            side === "blue"
                ? -TDM3V3_HALF_WIDTH + BASE_SPAWN_MARGIN
                : TDM3V3_BASE_INNER_EDGE_X + BASE_SPAWN_MARGIN;
        const maxX =
            side === "blue"
                ? -TDM3V3_BASE_INNER_EDGE_X - BASE_SPAWN_MARGIN
                : TDM3V3_HALF_WIDTH - BASE_SPAWN_MARGIN;
        const minY = -TDM3V3_HALF_HEIGHT + BASE_SPAWN_MARGIN;
        const maxY = TDM3V3_HALF_HEIGHT - BASE_SPAWN_MARGIN;

        const otherTanks: TankBody[] = [];
        for (const c of this.game.clients) {
            const p = c.camera?.cameraData.values.player;
            if (p && p !== excludeTank && TankBody.isTank(p) && p.hash !== 0 && !p.deletionAnimation) {
                otherTanks.push(p);
            }
        }

        let bestX = (minX + maxX) / 2;
        let bestY = 0;
        let bestMinDistSq = -1;
        const targetDistSq = BASE_SPAWN_TANK_CLEARANCE * BASE_SPAWN_TANK_CLEARANCE;

        for (let attempt = 0; attempt < 32; attempt++) {
            const x = minX + Math.random() * (maxX - minX);
            const y = minY + Math.random() * (maxY - minY);
            if (otherTanks.length === 0) return { x, y };

            let nearestSq = Infinity;
            for (let i = 0; i < otherTanks.length; i++) {
                const dx = otherTanks[i].positionData.values.x - x;
                const dy = otherTanks[i].positionData.values.y - y;
                const dSq = dx * dx + dy * dy;
                if (dSq < nearestSq) nearestSq = dSq;
            }
            if (nearestSq >= targetDistSq) return { x, y };
            if (nearestSq > bestMinDistSq) {
                bestMinDistSq = nearestSq;
                bestX = x;
                bestY = y;
            }
        }

        return { x: bestX, y: bestY };
    }

    /** Excludes both team bases and all 4 cover walls from shape spawns. */
    public override isValidSpawnLocation(x: number, y: number): boolean {
        if (Math.abs(x) >= TDM3V3_BASE_INNER_EDGE_X - SHAPE_BASE_MARGIN) return false;
        if (Math.abs(y) >= TDM3V3_HALF_HEIGHT - SHAPE_BASE_MARGIN) return false;
        for (let i = 0; i < TDM3V3_WALL_SPECS.length; i++) {
            const w = TDM3V3_WALL_SPECS[i];
            if (
                x >= w.minX - SHAPE_WALL_MARGIN &&
                x <= w.maxX + SHAPE_WALL_MARGIN &&
                y >= w.minY - SHAPE_WALL_MARGIN &&
                y <= w.maxY + SHAPE_WALL_MARGIN
            ) {
                return false;
            }
        }
        return true;
    }

    /** Guarantees shapes always spawn strictly in the playable midfield outside bases and cover walls. */
    public override findSpawnLocation(): VectorAbstract {
        const minX = -(TDM3V3_BASE_INNER_EDGE_X - SHAPE_BASE_MARGIN);
        const maxX = TDM3V3_BASE_INNER_EDGE_X - SHAPE_BASE_MARGIN;
        const minY = -(TDM3V3_HALF_HEIGHT - SHAPE_BASE_MARGIN);
        const maxY = TDM3V3_HALF_HEIGHT - SHAPE_BASE_MARGIN;

        for (let i = 0; i < 64; i++) {
            const x = Math.trunc(minX + Math.random() * (maxX - minX));
            const y = Math.trunc(minY + Math.random() * (maxY - minY));
            if (!this.isValidSpawnLocation(x, y)) continue;

            const nearbyTank = this.game.entities.collisionManager.getFirstMatch(x, y, 600, 600, (ent) => {
                if (!TankBody.isTank(ent)) return false;
                const dx = ent.positionData.values.x - x;
                const dy = ent.positionData.values.y - y;
                return dx * dx + dy * dy < 360_000;
            });
            if (!nearbyTank) return { x, y };
        }

        return { x: 0, y: 0 };
    }

    private findClientByCamera(camera: unknown): Client | null {
        if (!camera || typeof (camera as ClientCamera).getClient !== "function") return null;
        return (camera as ClientCamera).getClient();
    }

    private findStatsTarget(
        actor: CombatActorRef | null
    ): { client: Client | null; side: TeamSide | null; stats: PlayerMatchStats | null } {
        if (!actor) return { client: null, side: null, stats: null };
        const client = this.findClientByCamera(actor.ownerCamera);
        if (client) {
            const rec = this.playerRecords.get(client);
            if (rec) return { client, side: rec.teamSide, stats: rec.stats };
            if (client.accountId) {
                const slot = this.reservations.get(client.accountId);
                if (slot) return { client, side: slot.teamSide, stats: slot.stats };
            }
        }
        const teamSide = this.getTeamSideOfEntity(actor.team);
        return { client, side: teamSide, stats: null };
    }

    public override onKillAttributed(attribution: KillAttribution): void {
        // Before the scoring below, which may end the match and write the match log.
        this.lifeLog.recordKill(attribution);
        if (this.phase !== MatchPhase.Active && this.phase !== MatchPhase.Overtime) return;

        const victimTank = attribution.victim;
        if (!TankBody.isTank(victimTank)) return;

        const victimSide = this.getTeamSideOfEntity(victimTank.relationsData.values.team);
        const victimClient = this.findClientByCamera(victimTank.cameraEntity);
        const victimRec = victimClient ? this.playerRecords.get(victimClient) : null;
        if (victimRec) {
            victimRec.stats.deaths += 1;
            if (victimClient && !victimClient.terminated) {
                victimRec.respawnAtTick = this.game.tick + this.timing.respawnTicks;
            }
        }

        const killerTarget = this.findStatsTarget(attribution.killer);
        const validOpposingKill =
            killerTarget.side !== null && victimSide !== null && killerTarget.side !== victimSide;

        if (validOpposingKill && killerTarget.side) {
            this.teamKills[killerTarget.side] += 1;
            if (killerTarget.stats) {
                killerTarget.stats.kills += 1;
            }

            const killerName =
                attribution.killer?.name ||
                killerTarget.client?.lastSpawnName ||
                (killerTarget.client ? this.playerRecords.get(killerTarget.client)?.lastName : "") ||
                "";
            const victimName =
                victimTank.nameData.values.name || victimClient?.lastSpawnName || victimRec?.lastName || "";
            const color = killerTarget.side === "blue" ? 0x00b2e1 : 0xf14e54;
            this.game.broadcastMessage(
                JSON.stringify({ killer: killerName, victim: victimName }),
                color,
                4500,
                SERVER_NOTIFICATION_IDS.MATCH_KILL
            );
        }

        for (let i = 0; i < attribution.assists.length; i++) {
            const assistTarget = this.findStatsTarget(attribution.assists[i]);
            if (assistTarget.client && assistTarget.client === killerTarget.client) continue;
            if (assistTarget.side !== null && assistTarget.side !== victimSide && assistTarget.stats) {
                assistTarget.stats.assists += 1;
            }
        }

        this.refreshScoreboard();
        this.matchStateDirty = true;

        // Check immediate win conditions
        if (validOpposingKill && killerTarget.side) {
            if (this.phase === MatchPhase.Active) {
                if (killerTarget.side === "blue" && this.teamKills.blue >= this.timing.targetKills) {
                    this.enterResult(MatchWinner.Blue, MatchEndReason.TargetKills);
                } else if (killerTarget.side === "red" && this.teamKills.red >= this.timing.targetKills) {
                    this.enterResult(MatchWinner.Red, MatchEndReason.TargetKills);
                }
            } else if (this.phase === MatchPhase.Overtime) {
                this.enterResult(
                    killerTarget.side === "blue" ? MatchWinner.Blue : MatchWinner.Red,
                    MatchEndReason.OvertimeKill
                );
            }
        }
    }

    /** Counts ONLY settled damage dealt to opposing player tanks during Active/Overtime (never shapes, decoys, deployables, drones, shields). */
    public override onTankDamaged(
        victim: LivingEntity,
        amount: number,
        sourceActor: CombatActorRef | null
    ): void {
        if (this.phase !== MatchPhase.Active && this.phase !== MatchPhase.Overtime) return;
        if (amount <= 0 || !sourceActor?.ownerCamera) return;
        if (!TankBody.isTank(victim) || !victim.countsAsKill()) return;

        const victimSide = this.getTeamSideOfEntity(victim.relationsData.values.team);
        const attacker = this.findStatsTarget(sourceActor);
        if (attacker.side !== null && victimSide !== null && attacker.side !== victimSide && attacker.stats) {
            attacker.stats.damageDealt += amount;
        }
    }

    public override onClientDisconnected(
        client: Client,
        aliveDisconnect: { tank: TankBody; countedAsDeath: boolean; attribution: KillAttribution | null } | null
    ): void {
        if (aliveDisconnect) this.lifeLog.end(aliveDisconnect.tank, "left");
        const record = this.playerRecords.get(client);
        this.playerRecords.delete(client);
        if (!record) return;

        const nowMs = this.clock();
        const { accountId } = client;

        // AFK-kicked players release their slot immediately with NO 30s reconnect reservation.
        if (!record.afkKicked && accountId) {
            const cam = client.camera;
            const camVals = cam?.cameraData.values;
            const spawnTick = camVals ? Math.max(0, camVals.spawnTick) : 0;
            const deathTick = Math.max(spawnTick, this.game.tick);
            const killerName =
                aliveDisconnect?.countedAsDeath && aliveDisconnect.attribution?.killer?.name
                    ? aliveDisconnect.attribution.killer.name
                    : camVals?.killedBy || "";

            let respawnAtMs = 0;
            if (this.phase === MatchPhase.Active || this.phase === MatchPhase.Overtime) {
                if (aliveDisconnect?.countedAsDeath) {
                    respawnAtMs = nowMs + this.timing.respawnTicks * mspt;
                } else if (record.respawnAtTick !== null && record.respawnAtTick > this.game.tick) {
                    respawnAtMs = nowMs + (record.respawnAtTick - this.game.tick) * mspt;
                }
            }

            this.reservations.set(accountId, {
                accountId,
                teamSide: record.teamSide,
                joinedSeq: record.joinedSeq,
                stats: { ...record.stats },
                hadSpawned: record.hadSpawned,
                countedAsDeath: Boolean(aliveDisconnect?.countedAsDeath),
                disconnectedAtMs: nowMs,
                expiresAtMs: nowMs + TDM3V3_RECONNECT_WINDOW_MS,
                respawnAtMs,
                lastLevel: camVals?.level ?? 1,
                lastScore: camVals?.score ?? 0,
                spawnTick,
                deathTick,
                killedBy: killerName,
                lastLoadout: client.nextLoadout ?? record.lastLoadout,
                lastBuildId: record.lastBuildId,
                lastSpawnName: client.lastSpawnName || record.lastName,
                lastTankOverride: camVals?.tankOverride || record.lastTankOverride,
                cameraX: camVals?.cameraX ?? this.getBaseCenterX(record.teamSide),
                cameraY: camVals?.cameraY ?? 0,
            });
        }

        // Phase reactions on disconnect
        if (this.phase === MatchPhase.Countdown && !this.hasBothTeamsReady()) {
            this.phase = MatchPhase.Waiting;
            this.phaseTicksRemaining = 0;
        } else if (this.phase === MatchPhase.Active || this.phase === MatchPhase.Overtime) {
            this.syncForfeitStateAfterRosterChange();
        }

        this.refreshScoreboard();
        this.matchStateDirty = true;
        this.flushMatchStateToClients();
    }

    private syncForfeitStateAfterRosterChange(): void {
        const online = this.getOnlineTeamCounts();
        if (online.blue === 0 && online.red > 0) {
            if (this.forfeitTeam !== MatchTeam.Blue) {
                this.forfeitTeam = MatchTeam.Blue;
                this.forfeitTicksRemaining = this.timing.forfeitTicks;
                this.matchStateDirty = true;
            }
        } else if (online.red === 0 && online.blue > 0) {
            if (this.forfeitTeam !== MatchTeam.Red) {
                this.forfeitTeam = MatchTeam.Red;
                this.forfeitTicksRemaining = this.timing.forfeitTicks;
                this.matchStateDirty = true;
            }
        } else if (this.forfeitTeam !== MatchTeam.None) {
            this.forfeitTeam = MatchTeam.None;
            this.forfeitTicksRemaining = 0;
            this.matchStateDirty = true;
        }
    }

    /** Steps forfeit detection & countdown during Active/Overtime; returns true if match ended by forfeit. */
    private tickForfeit(): boolean {
        const online = this.getOnlineTeamCounts();
        if (online.blue === 0 && online.red > 0) {
            if (this.forfeitTeam !== MatchTeam.Blue) {
                this.forfeitTeam = MatchTeam.Blue;
                this.forfeitTicksRemaining = this.timing.forfeitTicks;
                this.matchStateDirty = true;
            }
            this.forfeitTicksRemaining -= 1;
            if (this.forfeitTicksRemaining <= 0) {
                this.enterResult(MatchWinner.Red, MatchEndReason.Forfeit);
                return true;
            }
        } else if (online.red === 0 && online.blue > 0) {
            if (this.forfeitTeam !== MatchTeam.Red) {
                this.forfeitTeam = MatchTeam.Red;
                this.forfeitTicksRemaining = this.timing.forfeitTicks;
                this.matchStateDirty = true;
            }
            this.forfeitTicksRemaining -= 1;
            if (this.forfeitTicksRemaining <= 0) {
                this.enterResult(MatchWinner.Blue, MatchEndReason.Forfeit);
                return true;
            }
        } else if (this.forfeitTeam !== MatchTeam.None) {
            this.forfeitTeam = MatchTeam.None;
            this.forfeitTicksRemaining = 0;
            this.matchStateDirty = true;
        }
        return false;
    }

    /** Processes 5-second automatic respawns in own team base during Active/Overtime. */
    private tickAutoRespawns(tick: number): void {
        for (const [client, rec] of this.playerRecords) {
            if (client.terminated || rec.respawnAtTick === null) continue;
            if (tick >= rec.respawnAtTick) {
                rec.respawnAtTick = null;
                this.spawnClientNow(client, rec);
                this.matchStateDirty = true;
            }
        }
    }

    /** Kicks players who have had 0 input changes for >= 120s when all 8 3v3 rooms are full. */
    private tickAfkCheck(tick: number): void {
        if (!this.isQueueFull()) return;

        const toKick: Client[] = [];
        for (const [client, rec] of this.playerRecords) {
            if (client.terminated || rec.afkKicked) continue;
            if (tick - rec.lastActivityTick >= this.timing.afkTicks) {
                toKick.push(client);
            }
        }

        if (toKick.length === 0) return;

        const kickNotice = encodeAfkKickNotification();
        for (let i = 0; i < toKick.length; i++) {
            const client = toKick[i];
            const rec = this.playerRecords.get(client);
            if (rec) rec.afkKicked = true;

            const ws = client.ws;
            if (ws) {
                try {
                    ws.send(kickNotice, true, true);
                } catch {
                    // Socket may already be closing
                }
                if (typeof ws.end === "function") {
                    try {
                        ws.end(AFK_KICK_WS_CLOSE_CODE, AFK_KICK_WS_CLOSE_REASON);
                    } catch {
                        client.terminate();
                    }
                } else {
                    client.terminate();
                }
            } else {
                client.terminate();
            }
        }
    }

    /** Team-colored kill leaderboard (no leader arrow in 3v3). */
    protected override updateScoreboard(_scoreboardPlayers: TankBody[]): void {
        this.refreshScoreboard();
    }

    private refreshScoreboard(): void {
        this.leader = null;
        if (this.arenaData.values.flags & ArenaFlags.showsLeaderArrow) {
            this.arenaData.flags &= ~ArenaFlags.showsLeaderArrow;
        }
        this.arenaData.leaderX = 0;
        this.arenaData.leaderY = 0;

        if (this.arenaData.values.flags & ArenaFlags.hiddenScores) {
            this.arenaData.scoreboardAmount = 0;
            return;
        }

        const rows: Array<{
            power: number;
            teamSide: TeamSide;
            name: string;
            kills: number;
            damage: number;
            assists: number;
            joinedSeq: number;
            buildId: number;
        }> = [];

        for (const [client, rec] of this.playerRecords) {
            if (client.terminated) continue;
            const player = client.camera?.cameraData.values.player;
            const aliveTank = Entity.exists(player) && TankBody.isTank(player) ? player : null;
            rows.push({
                power: aliveTank?.power ?? powerOf(rec.lastLoadout),
                teamSide: rec.teamSide,
                name: aliveTank?.nameData.values.name || client.lastSpawnName || rec.lastName || "",
                kills: rec.stats.kills,
                damage: Math.round(rec.stats.damageDealt),
                assists: rec.stats.assists,
                joinedSeq: rec.joinedSeq,
                buildId: aliveTank ? aliveTank.currentTank : rec.lastBuildId,
            });
        }

        rows.sort((a, b) => compareMvpCandidates(a, b));
        this.game.broadcast().u8(ClientBound.PvpPower).stringNT(JSON.stringify({
            ...this.teamPower(), rows: rows.map(r => r.power),
        })).send();
        const count = (this.arenaData.scoreboardAmount = Math.min(rows.length, 10));
        for (let i: ValidScoreboardIndex = 0; i < count; i = (i + 1) as ValidScoreboardIndex) {
            const row = rows[i];
            this.arenaData.values.scoreboardColors[i] =
                row.teamSide === "blue" ? Color.TeamBlue : Color.TeamRed;
            this.arenaData.values.scoreboardNames[i] = row.name;
            this.arenaData.values.scoreboardScores[i] = row.kills;
            this.arenaData.values.scoreboardTanks[i] = row.buildId;
        }
    }

    /** Builds a viewer-tailored `MatchStateSnapshot` for encoding S->C `0x0F`. */
    public buildMatchStateSnapshotForClient(viewerClient: Client): MatchStateSnapshot {
        const viewerRec = this.playerRecords.get(viewerClient) ?? null;
        const selfTeam: MatchTeamValue = viewerRec ? teamSideToWire(viewerRec.teamSide) : MatchTeam.None;
        const selfRespawnRemainingMs =
            viewerRec && viewerRec.respawnAtTick !== null
                ? Math.max(0, (viewerRec.respawnAtTick - this.game.tick) * mspt)
                : 0;

        let onlineCount = 0;
        for (const c of this.playerRecords.keys()) {
            if (!c.terminated) onlineCount++;
        }

        let players: MatchPlayerEntry[];
        if (this.phase === MatchPhase.Result && this.resultPlayersSnapshot) {
            players = this.resultPlayersSnapshot.map((p) => ({
                team: teamSideToWire(p.teamSide),
                isSelf:
                    p.client === viewerClient ||
                    (p.accountId.length > 0 && p.accountId === viewerClient.accountId),
                isMvp: p.isMvp,
                isAlive: false,
                isDisconnected: p.isDisconnected,
                name: p.name,
                kills: p.kills,
                assists: p.assists,
                deaths: p.deaths,
                damage: p.damage,
                buildId: p.buildId,
            }));
        } else {
            const liveRows: Array<{
                teamSide: TeamSide;
                isSelf: boolean;
                isAlive: boolean;
                isDisconnected: boolean;
                name: string;
                kills: number;
                assists: number;
                deaths: number;
                damage: number;
                buildId: number;
                joinedSeq: number;
            }> = [];

            for (const [client, rec] of this.playerRecords) {
                if (client.terminated) continue;
                const player = client.camera?.cameraData.values.player;
                const aliveTank =
                    Entity.exists(player) && TankBody.isTank(player) && !player.deletionAnimation
                        ? player
                        : null;
                liveRows.push({
                    teamSide: rec.teamSide,
                    isSelf: client === viewerClient,
                    isAlive: aliveTank !== null,
                    isDisconnected: false,
                    name: aliveTank?.nameData.values.name || client.lastSpawnName || rec.lastName || "",
                    kills: rec.stats.kills,
                    assists: rec.stats.assists,
                    deaths: rec.stats.deaths,
                    damage: Math.round(rec.stats.damageDealt),
                    buildId: aliveTank ? aliveTank.currentTank : rec.lastBuildId,
                    joinedSeq: rec.joinedSeq,
                });
            }

            for (const slot of this.reservations.values()) {
                liveRows.push({
                    teamSide: slot.teamSide,
                    isSelf: false,
                    isAlive: false,
                    isDisconnected: true,
                    name: slot.lastSpawnName || "",
                    kills: slot.stats.kills,
                    assists: slot.stats.assists,
                    deaths: slot.stats.deaths,
                    damage: Math.round(slot.stats.damageDealt),
                    buildId: slot.lastBuildId,
                    joinedSeq: slot.joinedSeq,
                });
            }

            liveRows.sort((a, b) => compareMvpCandidates(a, b));
            players = liveRows.map((row) => ({
                team: teamSideToWire(row.teamSide),
                isSelf: row.isSelf,
                isMvp: false,
                isAlive: row.isAlive,
                isDisconnected: row.isDisconnected,
                name: row.name,
                kills: row.kills,
                assists: row.assists,
                deaths: row.deaths,
                damage: row.damage,
                buildId: row.buildId,
            }));
        }

        return {
            phase: this.phase,
            remainingMs: Math.max(0, this.phaseTicksRemaining * mspt),
            blueScore: this.teamKills.blue,
            redScore: this.teamKills.red,
            targetKills: this.timing.targetKills,
            winner: this.winner,
            endReason: this.endReason,
            onlineCount,
            maxPlayers: this.maxPlayers,
            selfTeam,
            selfRespawnRemainingMs,
            forfeitTeam: this.forfeitTeam,
            forfeitRemainingMs: Math.max(0, this.forfeitTicksRemaining * mspt),
            players,
        };
    }

    private hasLiveMatchTimer(): boolean {
        if (this.phase !== MatchPhase.Waiting) return true;
        if (this.forfeitTicksRemaining > 0) return true;
        for (const rec of this.playerRecords.values()) {
            if (rec.respawnAtTick !== null) return true;
        }
        return false;
    }

    private flushMatchStateToClients(): void {
        this.matchStateDirty = false;
        this.lastMatchStateSyncTick = this.game.tick;
        for (const client of this.playerRecords.keys()) {
            if (client.terminated || !client.ws || !client.camera) continue;
            const snapshot = this.buildMatchStateSnapshotForClient(client);
            client.send(encodeMatchStatePacket(snapshot));
        }
    }

    public override tick(tick: number): void {
        this.pruneExpiredReservations();
        this.tickAfkCheck(tick);
        this.lifeLog.tick(tick);
        if (this.phase === MatchPhase.Active || this.phase === MatchPhase.Overtime) {
            for (const [client,rec] of this.playerRecords) {
                const ticks = this.attendance.get(rec.joinedSeq);
                if (ticks !== undefined && !client.terminated) this.attendance.set(rec.joinedSeq,ticks+1);
            }
        }

        switch (this.phase) {
            case MatchPhase.Waiting: {
                if (this.hasBothTeamsReady()) {
                    this.startCountdown();
                }
                break;
            }
            case MatchPhase.Countdown: {
                if (!this.hasBothTeamsReady()) {
                    this.phase = MatchPhase.Waiting;
                    this.phaseTicksRemaining = 0;
                    this.matchStateDirty = true;
                } else {
                    this.phaseTicksRemaining -= 1;
                    if (this.phaseTicksRemaining <= 0) {
                        this.startActiveMatch();
                    }
                }
                break;
            }
            case MatchPhase.Active: {
                if (this.tickForfeit()) break;
                this.phaseTicksRemaining -= 1;
                if (this.phaseTicksRemaining <= 0) {
                    if (this.teamKills.blue > this.teamKills.red) {
                        this.enterResult(MatchWinner.Blue, MatchEndReason.TimeUp);
                    } else if (this.teamKills.red > this.teamKills.blue) {
                        this.enterResult(MatchWinner.Red, MatchEndReason.TimeUp);
                    } else {
                        this.enterOvertime();
                    }
                    break;
                }
                this.tickAutoRespawns(tick);
                break;
            }
            case MatchPhase.Overtime: {
                if (this.tickForfeit()) break;
                this.phaseTicksRemaining -= 1;
                if (this.phaseTicksRemaining <= 0) {
                    this.enterResult(MatchWinner.Draw, MatchEndReason.OvertimeDraw);
                    break;
                }
                this.tickAutoRespawns(tick);
                break;
            }
            case MatchPhase.Result: {
                this.phaseTicksRemaining -= 1;
                if (this.phaseTicksRemaining <= 0) {
                    this.restartAfterResult();
                }
                break;
            }
        }

        super.tick(tick);

        if (
            this.matchStateDirty ||
            (this.hasLiveMatchTimer() && tick - this.lastMatchStateSyncTick >= MATCH_STATE_SYNC_INTERVAL_TICKS)
        ) {
            this.flushMatchStateToClients();
        }
    }
}
